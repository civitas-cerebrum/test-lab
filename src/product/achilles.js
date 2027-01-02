// Keeps the Achilles method current. The app ships with a copy; at launch it asks the npm registry for the latest
// release and, when that is newer, downloads it, checks it against the registry's checksum and uses it for new runs.
// A release that needs different libraries than the app carries is not adopted: that needs a new Test Lab.
// If anything fails, the copy that shipped with the app is used.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { createChoices } = require('../choices');

const PACKAGE = '@civitas-cerebrum/achilles';
const REGISTRY = 'https://registry.npmjs.org';
const cmp = (a, b) => { const x = String(a).split('.').map((n) => parseInt(n, 10) || 0); const y = String(b).split('.').map((n) => parseInt(n, 10) || 0); for (let i = 0; i < 3; i += 1) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0); return 0; };
const json = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };

// A .tgz from npm, unpacked without leaving the target folder. Files and folders only; links are ignored.
function untar(buffer, dest) {
  const tar = zlib.gunzipSync(buffer, { maxOutputLength: 200 * 1024 * 1024 });
  let off = 0; let longName = null; let count = 0;
  const str = (b) => { const i = b.indexOf(0); return b.subarray(0, i < 0 ? b.length : i).toString('utf8'); };
  while (off + 512 <= tar.length) {
    const h = tar.subarray(off, off + 512); off += 512;
    if (h.every((x) => x === 0)) break;
    const size = parseInt(str(h.subarray(124, 136)).trim() || '0', 8) || 0;
    const type = String.fromCharCode(h[156] || 48);
    const body = tar.subarray(off, off + size); off += Math.ceil(size / 512) * 512;
    if (type === 'L') { longName = str(body); continue; }
    if (type === 'x') { const m = body.toString('utf8').match(/\d+ path=([^\n]+)\n/); if (m) longName = m[1]; continue; }
    if (type === 'g') continue;
    const prefix = str(h.subarray(345, 500));
    let name = longName ?? (prefix ? `${prefix}/${str(h.subarray(0, 100))}` : str(h.subarray(0, 100))); longName = null;
    name = name.replace(/^package\//, '');
    if (!name || name.startsWith('/') || name.split(/[\\/]/).includes('..') || /^[a-zA-Z]:/.test(name)) throw new Error('The download holds a path outside its folder');
    const target = path.join(dest, name);
    if (!target.startsWith(dest + path.sep)) throw new Error('The download holds a path outside its folder');
    if (type === '5') fs.mkdirSync(target, { recursive: true });
    else if (type === '0' || type === '\0') { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, body, { mode: (parseInt(str(h.subarray(100, 108)).trim() || '644', 8) & 0o111) ? 0o755 : 0o644 }); count += 1; }
    if (count > 20000) throw new Error('The download holds too many files');
  }
  return count;
}

function createAchilles({ bundledDir, dataDir, registry = REGISTRY, fetchImpl = (...a) => fetch(...a), inUse = () => [], restored }) {
  const bundled = json(path.join(bundledDir, 'package.json')) ?? { version: '0.0.0', dependencies: {} };
  const stateFile = path.join(dataDir, 'current.json');
  let last = { checkedAt: null, note: null };
  // Whether the registry is asked at the start. A choice that is lost or cannot be read now is not taken for a yes.
  const choices = createChoices({ file: path.join(dataDir, 'settings.json'), what: 'The Achilles settings', restored });
  const auto = () => { const j = choices.read(); return !choices.note() && j.auto !== false; };
  // Versions this Test Lab cannot run, with the reason, as found since it was started: asked for once, not at every try
  const cannot = new Map(); const libs = (x) => JSON.stringify(Object.entries(x ?? {}).sort());

  function current() {
    const st = json(stateFile);
    if (st?.version && st.dir && cmp(st.version, bundled.version) > 0) {
      const pkg = json(path.join(st.dir, 'package.json'));
      if (pkg?.name === PACKAGE && pkg.version === st.version && fs.existsSync(path.join(st.dir, '.claude-plugin', 'plugin.json'))) return { version: st.version, dir: st.dir, source: 'updated' };
    }
    return { version: bundled.version, dir: bundledDir, source: 'bundled' };
  }

  // Copies of earlier updates go once no run needs them: a session that works, or waits to be continued, reads its Achilles
  // from the folder it was started with. inUse: the versions such runs have, or null when that cannot be told (all stay).
  // What cannot be removed now goes at a later look; the update is done either way.
  function tidy() {
    let used; try { used = inUse(); } catch { used = null; } if (!used) return; const c = current();
    let names = []; try { names = fs.readdirSync(dataDir); } catch { return; }
    for (const n of names) if (/^\d+\.\d+\.\d+$/.test(n) && n !== c.version && !used.includes(n)) try { fs.rmSync(path.join(dataDir, n), { recursive: true, force: true }); } catch { /* another program holds it */ }
  }
  // One look at a time: who asks while one is under way gets its answer.
  let looking = null; const update = () => looking ??= look().finally(() => { looking = null; });
  async function look() {
    const now = current();
    const done = (note, extra = {}) => { last = { checkedAt: new Date().toISOString(), note, latest: extra.latest ?? null, needsApp: !!extra.needsApp }; return { ...current(), ...last, ...extra }; }; // (needsApp stays: Settings is opened long after the check)
    let meta;
    try {
      const res = await fetchImpl(`${registry}/${PACKAGE.replace('/', '%2f')}/latest`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
      if (!res.ok) return done(`The registry answered ${res.status}; using Achilles ${now.version}.`);
      meta = await res.json();
    } catch { return done(`The registry could not be reached; using Achilles ${now.version}.`); }
    if (meta?.name !== PACKAGE || !/^\d+\.\d+\.\d+$/.test(meta.version ?? '')) return done(`The registry's answer was not understood; using Achilles ${now.version}.`);
    if (cmp(meta.version, now.version) <= 0) { tidy(); return done(null, { latest: meta.version }); }
    // the app carries the libraries Achilles runs on; a release that changes them needs a new app
    if (libs(meta.dependencies) !== libs(bundled.dependencies)) return done(`Achilles ${meta.version} is out, but it needs a newer Test Lab. Using ${now.version}.`, { latest: meta.version, needsApp: true });
    const url = String(meta.dist?.tarball ?? ''); const integrity = String(meta.dist?.integrity ?? '');
    if (!url.startsWith(`${registry}/`) || !/^sha512-[A-Za-z0-9+/=]+$/.test(integrity)) return done(`Achilles ${meta.version} could not be verified; using ${now.version}.`, { latest: meta.version });
    const dir = path.join(dataDir, meta.version);
    try {
      await install(meta, dir);
      fs.writeFileSync(stateFile, JSON.stringify({ version: meta.version, dir, at: new Date().toISOString(), integrity }));
      tidy(); return done(`Updated Achilles ${now.version} → ${meta.version}.`, { latest: meta.version, updated: true });
    } catch (err) {
      return done(`Achilles ${meta.version} could not be installed (${err.message}); using ${now.version}.`, { latest: meta.version });
    }
  }

  // One release, downloaded, checked against the registry's checksum and put in `dir` as a whole or not at all
  async function install(meta, dir) {
    const tmp = `${dir}.${process.pid}.tmp`;
    try {
      const res = await fetchImpl(String(meta.dist.tarball), { signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error(`download answered ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 60 * 1024 * 1024) throw new Error('the download is too large');
      if (`sha512-${crypto.createHash('sha512').update(buf).digest('base64')}` !== String(meta.dist.integrity)) throw new Error('the checksum does not match');
      fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
      untar(buf, tmp);
      if (!whole(tmp, meta.version)) throw new Error('the download is not an Achilles release');
      withLibs(tmp);
      fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(tmp, dir);
    } catch (err) { fs.rmSync(tmp, { recursive: true, force: true }); throw err; }
  }
  const whole = (dir, version) => { const pkg = json(path.join(dir, 'package.json')); return pkg?.name === PACKAGE && pkg.version === version && fs.existsSync(path.join(dir, '.claude-plugin', 'plugin.json')); };
  // the copy uses the libraries that came with the app
  const withLibs = (dir) => { try { fs.symlinkSync(path.resolve(bundledDir, '..', '..'), path.join(dir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* it still loads; scripts needing a library fall back to the project's own */ } };

  // The copy a project asked for: { version, dir } or { error }, with `never` when no later try can change that. A pinned version has a folder of its own, which an update
  // never clears away; it is fetched once, the way an update is, and only when neither copy on this computer is it.
  const fetching = new Map();
  function choose({ follow = 'latest', version = '' } = {}) {
    if (follow === 'bundled') return Promise.resolve({ version: bundled.version, dir: bundledDir });
    if (follow !== 'pin') { const c = current(); return Promise.resolve({ version: c.version, dir: c.dir }); }
    if (version === bundled.version) return Promise.resolve({ version, dir: bundledDir });
    if (cannot.has(version)) return Promise.resolve({ error: cannot.get(version), never: true });
    const dir = path.join(dataDir, 'pinned', version); if (whole(dir, version)) return Promise.resolve(fits(dir) ? { version, dir } : never(version, OTHER_LIBS));
    if (!fetching.has(version)) fetching.set(version, pin(version, dir).finally(() => fetching.delete(version)));
    return fetching.get(version);
  }
  // (a copy fetched by an earlier Test Lab may be made for the libraries that one carried)
  const fits = (dir) => libs(json(path.join(dir, 'package.json'))?.dependencies) === libs(bundled.dependencies);
  const says = (version, why) => `Achilles ${version}, which this project always uses, ${why}`; const OTHER_LIBS = 'cannot run in this Test Lab: it was made for other libraries than this one carries';
  const never = (version, why) => { cannot.set(version, says(version, why)); return { error: cannot.get(version), never: true }; };
  // Whether a pinned version can run here, asked before a run needs it; nothing is downloaded. Answers as choose does; an
  // error without `never` only says that it is not known now (the registry could not be reached).
  async function check(version, { again = false, ask = true } = {}) {
    if (again) cannot.delete(version); if (cannot.has(version)) return { error: cannot.get(version), never: true }; if (version === bundled.version) return { version };
    const dir = path.join(dataDir, 'pinned', version); if (whole(dir, version)) return fits(dir) ? { version } : never(version, OTHER_LIBS);
    const c = current(); if (c.version === version && fits(c.dir)) return { version };
    if (!ask) return { error: says(version, 'was not looked up') }; const r = await lookUp(version); return r.error ? r : { version };
  }
  async function pin(version, dir) {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    const c = current(); if (c.version === version && fits(c.dir)) { const tmp = `${dir}.${process.pid}.tmp`; try { fs.rmSync(tmp, { recursive: true, force: true }); fs.cpSync(c.dir, tmp, { recursive: true, filter: (f) => path.basename(f) !== 'node_modules' }); withLibs(tmp); fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(tmp, dir); return { version, dir }; } catch { fs.rmSync(tmp, { recursive: true, force: true }); } }
    const r = await lookUp(version); if (r.error) return r;
    try { await install(r.meta, dir); return { version, dir }; } catch (err) { return { error: says(version, `could not be installed (${err.message})`) }; }
  }
  // what the registry says of one release: { meta } or { error }
  async function lookUp(version) {
    const not = (why) => ({ error: says(version, why) });
    let meta; try {
      const res = await fetchImpl(`${registry}/${PACKAGE.replace('/', '%2f')}/${version}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
      if (res.status === 404) return never(version, 'does not exist'); if (!res.ok) return not(`could not be fetched (the registry answered ${res.status})`); meta = await res.json();
    } catch { return not('is not on this computer and could not be fetched (the registry could not be reached)'); }
    if (meta?.name !== PACKAGE || meta.version !== version || !String(meta.dist?.tarball ?? '').startsWith(`${registry}/`) || !/^sha512-[A-Za-z0-9+/=]+$/.test(String(meta.dist?.integrity ?? ''))) return not('could not be verified');
    return libs(meta.dependencies) === libs(bundled.dependencies) ? { meta } : never(version, OTHER_LIBS);
  }

  fs.mkdirSync(dataDir, { recursive: true });
  return { current, update, choose, check, cannot: (version) => cannot.get(version) ?? null, auto, setAuto: (on) => { choices.write({ auto: !!on }); }, status: () => ({ ...current(), ...last, bundled: bundled.version, auto: auto(), unsure: choices.note(), cannot: Object.fromEntries(cannot) }) };
}
// The version a folder holds now, or null. The copy that came with Test Lab lies where the one before it lay, so after an
// update of Test Lab a run that goes on finds another version there than the one it started with
function versionIn(dir) { const pkg = dir ? json(path.join(dir, 'package.json')) : null; return pkg?.name === PACKAGE && pkg.version ? String(pkg.version) : null; }

module.exports = { createAchilles, versionIn, untar, PACKAGE };
