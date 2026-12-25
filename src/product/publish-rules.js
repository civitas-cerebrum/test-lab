// What a team may let its runs publish, as pure checks: names of remotes, repositories and branches, and whether a
// branch fits a listed pattern. Nothing here is a pattern over a command line: Test Lab builds the command itself from
// these parts (src/product/publish.js), so each part only has to be exactly what it claims to be.
const NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const MAIN = /^(main|master|head)$/i;

const remoteProblem = (r) => (!r ? 'Publishing: give the remote, such as origin' : NAME.test(r) && r.length <= 80 ? null : `Publishing: "${r}" is not the name of a remote. Give its name (origin), not its address`);
// "owner/name" is on github.com; another server is written before it: "git.example.com/owner/name"
function repoOf(v) {
  const p = String(v ?? '').split('/'); if (p.length !== 2 && p.length !== 3) return null;
  const [host, owner, name] = p.length === 3 ? p : ['github.com', ...p];
  if (!/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(host) || !NAME.test(owner) || !NAME.test(name) || /\.git$/i.test(name)) return null;
  return `${host}/${owner}/${name}`.toLowerCase();
}
const repoProblem = (v) => (!v ? 'Publishing: give the repository as owner/name' : repoOf(v) ? null : `Publishing: "${v}" is not a repository. Write it as owner/name, such as example-shop/web`);

// A plain branch name git accepts, and nothing that git would read as something else (an option, a tag, another ref,
// a "force" sign, a range). HEAD and refs/... are not names of branches here.
function branchProblem(b) {
  const v = String(b ?? '');
  if (!v) return 'the branch is missing';
  if (v.length > 200) return 'the branch name is too long';
  if (!/^[A-Za-z0-9_][A-Za-z0-9._/-]*$/.test(v)) return `"${v.slice(0, 80)}" is not a plain branch name`;
  if (/^refs\//i.test(v) || /^head$/i.test(v)) return `"${v}" is not a branch name`;
  if (/\.\.|\/\/|\/\.|\.\/|\.$|\/$|\.lock(\/|$)/i.test(v)) return `"${v}" is not a name git accepts for a branch`;
  return null;
}
// a listed pattern: a branch name in which * stands for any characters but "/", with something fixed before the first *
function branchGlobProblem(g) {
  const v = String(g ?? '');
  if (!v) return 'Publishing: give the branches, such as qa/*';
  if (/^\*/.test(v)) return `Publishing: "${v}" would allow every branch. Put a fixed beginning first, such as qa/*`;
  const why = branchProblem(v.replace(/\*+/g, 'x'));
  if (why) return `Publishing: ${why}`;
  // m*, mai* and the like would let the default branch through; it is refused again, by its real name, at every push
  if (MAIN.test(v) || ['main', 'master'].some((m) => fits(v, m))) return `Publishing: "${v}" includes the main branch. Runs never push there`;
  return null;
}
function fits(glob, branch) { return new RegExp(`^${String(glob).split(/\*+/).map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`).test(String(branch)); }

// The repository an address leads to, in the form repoOf gives, or null when it is not one this can read (a folder on
// disk, an ssh nickname, a server with a port): an address that is not understood is never pushed to.
function repoOfUrl(url) {
  const s = String(url ?? '').trim();
  const scp = /^(?:[A-Za-z0-9._-]+@)?([A-Za-z0-9.-]+):(?!\/\/)\/?([^\s?#]+)$/.exec(s);
  let host; let p;
  if (/^(https|ssh):\/\//i.test(s)) { let u; try { u = new URL(s); } catch { return null; } if (u.port || u.search || u.hash) return null; host = u.hostname; p = u.pathname; }
  else if (scp && !/^[A-Za-z]$/.test(scp[1])) { [, host, p] = scp; } else return null;
  const parts = p.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '').split('/');
  return parts.length === 2 ? repoOf(`${host}/${parts.join('/')}`) : null;
}

module.exports = { remoteProblem, repoProblem, branchProblem, branchGlobProblem, fits, repoOf, repoOfUrl, MAIN };
