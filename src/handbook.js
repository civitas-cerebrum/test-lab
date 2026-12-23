// The coordinator's handbook: a small Claude Code plugin (src/coordinator-skill) with one skill that says what Test Lab
// can do and how to help somebody use it. Before the coordinator is started, continued or restarted it is copied into
// the folder it exchanges files in, <its folder>/.testlab/coordination/plugin: a path that stays the same when the app
// is updated or runs from another place (npx, a .dmg), inside the folder the session may already read.
// The copy is made equal to the app's own, every time. A plugin can carry hooks, which are programs, and that folder is
// one the session (and anything else in the project) can write in: whatever was added there is gone before Claude Code
// reads it, and a link is never followed, neither to write through nor to delete what it points to.
const fs = require('node:fs');
const path = require('node:path');

const SOURCE = path.join(__dirname, 'coordinator-skill');
const PLUGIN = 'test-lab'; const SKILL = 'test-lab-coordinator';
const kindOf = (p) => { let s; try { s = fs.lstatSync(p); } catch (err) { if (err.code === 'ENOENT') return null; throw err; } return s.isSymbolicLink() ? 'link' : s.isDirectory() ? 'folder' : s.isFile() ? 'file' : 'other'; };
// where it is (or will be) for a coordinator that runs in cwd: nothing is read or written for this
const handbookAt = (cwd) => { const dir = path.join(cwd, '.testlab', 'coordination', 'plugin'); return { dir, name: `${PLUGIN}:${SKILL}`, file: path.join(dir, 'skills', SKILL, 'SKILL.md') }; };

// Everything under a folder: name (with /) -> its bytes, or its kind when it is no file. A link counts as what it is.
function treeOf(root, at = '', out = new Map()) {
  for (const n of fs.readdirSync(path.join(root, at)).sort()) {
    const rel = at ? `${at}/${n}` : n; const full = path.join(root, rel); const kind = kindOf(full);
    out.set(rel, kind === 'file' ? fs.readFileSync(full) : kind); if (kind === 'folder') treeOf(root, rel, out);
  }
  return out;
}
const sameTree = (a, b) => a.size === b.size && [...a].every(([k, v]) => { const w = b.get(k); return Buffer.isBuffer(v) ? Buffer.isBuffer(w) && v.equals(w) : v === w; });
// Remove what is at p; of a link, the link (on Windows a link to a folder goes with rmdir). Read-only is no obstacle.
function remove(p) {
  const kind = kindOf(p); if (!kind) return;
  if (kind === 'folder') { try { fs.chmodSync(p, 0o700); } catch { /* tried all the same */ } for (const n of fs.readdirSync(p)) remove(path.join(p, n)); fs.rmdirSync(p); return; }
  try { fs.unlinkSync(p); } catch (err) { if (kind === 'link') { fs.rmdirSync(p); return; } if (kind !== 'file' || err.code === 'ENOENT') throw err; fs.chmodSync(p, 0o600); fs.unlinkSync(p); }
}

// { ok: true, dir, name, file } or { ok: false, error, left }: left says that something is still in its place that is not
// the handbook, so a session that was once started with it must not be continued.
function putHandbook(cwd, { source = SOURCE } = {}) {
  const at = handbookAt(cwd); const parents = [path.join(cwd, '.testlab'), path.join(cwd, '.testlab', 'coordination')];
  let own = false; // the folders on the way are real ones: only then is anything written or removed below them
  try {
    for (const p of parents) { const kind = kindOf(p); if (!kind) fs.mkdirSync(p); else if (kind !== 'folder') throw new Error(`${p} is ${kind === 'link' ? 'a link to another place' : 'not a folder'}`); }
    own = true;
    const want = treeOf(source); want.delete('.DS_Store'); for (const k of [...want.keys()]) if (k.endsWith('/.DS_Store')) want.delete(k); // Finder's own, in a checkout
    if (!Buffer.isBuffer(want.get('.claude-plugin/plugin.json')) || !Buffer.isBuffer(want.get(`skills/${SKILL}/SKILL.md`))) throw new Error('this copy of Test Lab has no handbook in it');
    if (kindOf(at.dir) !== 'folder' || !sameTree(want, treeOf(at.dir))) {
      remove(at.dir); fs.mkdirSync(at.dir);
      // (wx: a file that is there already, or a link, is an error, never written through)
      for (const [rel, v] of want) { const to = path.join(at.dir, ...rel.split('/')); if (Buffer.isBuffer(v)) fs.writeFileSync(to, v, { flag: 'wx' }); else if (v === 'folder') fs.mkdirSync(to); else throw new Error(`${rel} in Test Lab's own copy is not a file`); }
      if (!sameTree(want, treeOf(at.dir))) throw new Error('what was written is not what is there now');
    }
    return { ok: true, ...at };
  } catch (err) {
    let left = true; try { if (own) remove(at.dir); left = fs.existsSync(at.dir) || (own && kindOf(at.dir) !== null); } catch { left = true; }
    return { ok: false, error: String(err?.message ?? err).slice(0, 300), left, dir: at.dir };
  }
}

module.exports = { putHandbook, handbookAt, SOURCE, PLUGIN, SKILL };
