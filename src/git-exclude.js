// Test Lab's folder inside a project (.testlab: the runs' verdicts and evidence, the coordinator's exchange files) is
// kept out of git locally (info/exclude), never through a tracked .gitignore. In a worktree or a submodule .git is a file,
// and a project can be a folder further down in its repository: which file counts and where the folder lies in it is git's
// own answer. Where git cannot be asked, a plain checkout is still known by its .git folder.
'use strict';
const fs = require('node:fs'); const path = require('node:path'); const { execFileSync } = require('node:child_process');
const inGit = (dir) => { for (let d = path.resolve(dir); ; d = path.dirname(d)) { if (fs.existsSync(path.join(d, '.git'))) return true; if (d === path.dirname(d)) return false; } };
// (a hook that started Test Lab would name its own repository in GIT_DIR and the like)
const env = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|PREFIX)$/i.test(k)));
const known = new Map(); // folder -> { file, prefix }: git is asked once
function placeOf(dir) {
  const was = known.get(dir); if (was && fs.existsSync(path.dirname(path.dirname(was.file)))) return was;
  try {
    const [prefix, file] = execFileSync('git', ['-C', dir, 'rev-parse', '--show-prefix', '--git-path', 'info/exclude'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, env: env() }).split(/\r?\n/);
    if (file) { const x = { file: path.resolve(dir, file), prefix }; known.set(dir, x); return x; }
  } catch { /* no git, or not one it reads */ }
  const git = path.join(dir, '.git'); if (!fs.statSync(git, { throwIfNoEntry: false })?.isDirectory()) return null;
  const x = { file: path.join(git, 'info', 'exclude'), prefix: '' }; known.set(dir, x); return x;
}
function excludeLocally(dir, why = "Test Lab's own files") {
  try {
    if (!inGit(dir)) return; const at = placeOf(dir); if (!at) return;
    const mine = `/${at.prefix.replace(/[\\*?[\]]/g, '\\$&')}.testlab`; fs.mkdirSync(path.dirname(at.file), { recursive: true });
    const had = fs.existsSync(at.file) ? fs.readFileSync(at.file, 'utf8') : '';
    if (!had.split('\n').some((l) => [`${mine}/`, mine, '.testlab/', '.testlab'].includes(l.trim()))) fs.appendFileSync(at.file, `${had && !had.endsWith('\n') ? '\n' : ''}# ${why}\n${mine}/\n`);
  } catch { /* not a git checkout */ }
}
module.exports = { excludeLocally };
