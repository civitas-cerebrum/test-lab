// Where Achilles keeps a project's records (.achilles). Its hooks write the defect confirmations to the checkout that owns
// the repository: the parent of `git rev-parse --path-format=absolute --git-common-dir`. For a git worktree that is the
// main checkout, for a folder inside a repository its top; outside git it is the session's own folder. Read from git's own
// files, so that no program is started for it.
'use strict';
const fs = require('node:fs'); const path = require('node:path');

// (native: Windows' short names, such as RUNNER~1, are the long ones for git)
const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
function checkoutRoot(dir) {
  for (let at = real(dir); ; at = path.dirname(at)) {
    const git = path.join(at, '.git'); let st = null; try { st = fs.statSync(git); } catch { /* one up */ }
    if (st?.isDirectory()) return at;
    if (st) { // a worktree (or a submodule, whose git folder is not called .git: it keeps its records itself)
      try {
        const own = path.resolve(at, /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(git, 'utf8'))[1]); let common = own;
        try { common = path.resolve(own, fs.readFileSync(path.join(own, 'commondir'), 'utf8').trim()); } catch { /* it has none */ }
        if (path.basename(common) === '.git') return real(path.dirname(common));
      } catch { /* not a git file */ }
      return real(dir);
    }
    if (path.dirname(at) === at) return real(dir);
  }
}
// The folders whose .achilles belongs to a project: its own first, then the checkout's when that is another one.
const recordRoots = (dir) => { const root = checkoutRoot(dir); return root === real(dir) ? [dir] : [dir, root]; };

module.exports = { checkoutRoot, recordRoots };
