// The team's rules file: read from the project folder (or the coordinator's workspace), or fetched from an https
// address. Its text goes into every run's brief, so a run without it would test by other rules: whatever goes wrong
// here is a sentence, and the run does not start. A fetched copy is kept, and may stand in for a day when the address
// does not answer; the brief then says when it was fetched.
const fs = require('node:fs'); const path = require('node:path'); const crypto = require('node:crypto'); const { isFull } = require('../full-path');

const RULES_MAX = 20000; // characters used of it, said in the brief and in Settings
const BYTES_MAX = 1024 * 1024; const FETCH_MS = 10_000; const HOPS = 4; const DAY = 24 * 3600e3;
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const inside = (child, parent) => { const r = path.relative(parent, child); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
const isUrl = (s) => /^https:\/\//i.test(s);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

// The file a path names, or why it is not one this may read. A link that leads out of the folders is outside them.
function rulesFile(source, project, workspace = null) {
  if (!isFull(project.repo)) return { error: `The rules file "${source}" cannot be looked for: the project folder "${project.repo}" was saved without its full path` };
  const at = path.resolve(project.repo, source); const f = real(at);
  if (!f) return { error: `The rules file "${source}" was not found in ${project.repo}` };
  const roots = [project.repo, workspace].filter(Boolean).map(real).filter(Boolean);
  if (!roots.some((r) => inside(f, r))) return { error: `The rules file "${source}" is outside the project folder and the workspace` };
  if (/^\.env/i.test(path.basename(f))) return { error: 'A .env file cannot be the rules file: its text would be given to Claude' };
  const st = fs.statSync(f); if (!st.isFile()) return { error: `The rules file "${source}" is not a file` };
  if (st.size > BYTES_MAX) return { error: `The rules file "${source}" is larger than 1 MB` };
  return { file: f };
}
function readable(buf, what) {
  if (buf.includes(0)) return { error: `${what} is not a text file` };
  const text = buf.toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
  return text ? { text } : { error: `${what} is empty` };
}

// One address: https only, to the same host whatever it redirects to, within ten seconds and one megabyte
async function fetchRules(url, fetchImpl) {
  const host = new URL(url).host; const stop = AbortSignal.timeout(FETCH_MS); let at = url;
  for (let hop = 0; ; hop += 1) {
    let r; try { r = await fetchImpl(at, { redirect: 'manual', signal: stop, headers: { accept: 'text/markdown, text/plain, text/*' } }); } catch (err) { return { error: stop.aborted ? `${host} did not answer within ${FETCH_MS / 1000} seconds` : `${host} could not be reached (${String(err?.cause?.code ?? err?.message ?? err).slice(0, 80)})` }; }
    if (r.status >= 300 && r.status < 400) {
      const to = r.headers.get('location'); let next; try { next = new URL(to, at); } catch { return { error: `${host} sent this to an address that cannot be read` }; }
      if (next.protocol !== 'https:' || next.host !== host) return { error: `${host} sent this on to ${next.protocol === 'https:' ? next.host : next.protocol}. Only the address you gave is followed; give the final one` };
      if (hop >= HOPS) return { error: `${host} keeps sending this elsewhere` };
      at = next.href; continue;
    }
    if (r.status !== 200) return { error: `${host} answered ${r.status}${[401, 403, 404].includes(r.status) ? ' (Test Lab signs in nowhere for this: the address must be open to this computer)' : ''}` };
    const type = String(r.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (/html/.test(type)) return { error: `${host} sent a web page, not a text file. Give the address of the raw file` };
    if (type && !/^text\/|markdown|json|yaml|octet-stream/.test(type)) return { error: `${host} sent ${type}, not a text file` };
    const parts = []; let n = 0;
    try { for await (const part of r.body ?? []) { n += part.length; if (n > BYTES_MAX) return { error: `The file at ${host} is larger than 1 MB` }; parts.push(Buffer.from(part)); } } catch { return { error: stop.aborted ? `${host} did not finish within ${FETCH_MS / 1000} seconds` : `${host} broke off while sending the file` }; }
    return readable(Buffer.concat(parts), `What ${host} sent`);
  }
}

// { ok, text, source, sha, cut, chars, fetchedAt, cached } or { ok: false, error }
async function loadRules({ source, project, workspace = null, cacheFile, fetchImpl, now = Date.now }) {
  const done = (text, more = {}) => ({ ok: true, source, text: text.slice(0, RULES_MAX), sha: sha(text), chars: text.length, cut: text.length > RULES_MAX, ...more });
  if (!isUrl(source)) {
    const f = rulesFile(source, project, workspace); if (f.error) return { ok: false, error: f.error };
    let r; try { r = readable(fs.readFileSync(f.file), `The rules file "${source}"`); } catch (err) { return { ok: false, error: `The rules file "${source}" could not be read (${err.code ?? 'error'})` }; }
    return r.error ? { ok: false, error: r.error } : done(r.text, { file: f.file });
  }
  const r = await fetchRules(source, fetchImpl);
  if (r.text) { const at = new Date(now()).toISOString(); try { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify({ source, at, text: r.text })); } catch { /* no copy kept: the next failure blocks */ } return done(r.text, { fetchedAt: at }); }
  const c = cachedRules(cacheFile, source); const age = c ? now() - Date.parse(c.at) : NaN;
  if (c && age >= 0 && age <= DAY) return done(c.text, { fetchedAt: c.at, cached: true, why: r.error });
  return { ok: false, error: `The team's rules could not be fetched: ${r.error}${c ? `. The copy from ${c.at.slice(0, 16).replace('T', ' ')} UTC is older than a day` : ''}` };
}
function cachedRules(cacheFile, source) { try { const c = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); return c.source === source && typeof c.text === 'string' && !Number.isNaN(Date.parse(c.at)) ? c : null; } catch { return null; } }

module.exports = { loadRules, rulesFile, cachedRules, fetchRules, isUrl, RULES_MAX };
