// On Windows a program installed with npm (Claude Code, for one) is a .cmd shim. Node will not start a .cmd without a
// shell, node-pty cannot start one either, and a shell would re-read the arguments, which may hold text a person typed.
// So a shim is resolved to what it runs: a native .exe, or a .js file run with Node. Elsewhere nothing changes.
const fs = require('node:fs');
const path = require('node:path');

function onPath(name, exts) {
  for (const d of (process.env.PATH ?? '').split(path.delimiter)) for (const e of exts) {
    const p = path.join(d, name + e);
    try { if (d && fs.statSync(p).isFile()) return p; } catch { /* next */ }
  }
  return null;
}

// { file, pre, kind }: start `file` with `pre` before the program's own arguments.
//   kind 'direct': the program itself · 'node': a script run with Node · 'shell': cmd.exe as a last resort
function launcher(bin, { platform = process.platform } = {}) {
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(String(bin ?? ''))) return { file: bin, pre: [], kind: 'direct' };
  let text = '';
  try { text = fs.readFileSync(bin, 'utf8'); } catch { /* unreadable: fall through */ }
  // npm's cmd-shim names its target relative to the shim's folder: "%dp0%\node_modules\...\cli.js" or "%~dp0\...exe"
  // every path the shim names; the target is the last one that is not Node itself
  const targets = [...text.matchAll(/"%~?dp0%?\\([^"%]+?\.(exe|js|cjs|mjs))"/gi)]
    .map((m) => path.join(path.dirname(bin), ...m[1].split(/[\\/]+/)))
    .filter((t) => !/(^|[\\/])node\.exe$/i.test(t) && fs.existsSync(t));
  const target = targets.at(-1);
  if (target) {
    if (/\.exe$/i.test(target)) return { file: target, pre: [], kind: 'direct' };
    const node = fs.existsSync(path.join(path.dirname(bin), 'node.exe')) ? path.join(path.dirname(bin), 'node.exe') : onPath('node', ['.exe']);
    if (node) return { file: node, pre: [target], kind: 'node', script: target };
  }
  return { file: process.env.ComSpec || 'cmd.exe', pre: ['/d', '/s', '/c', bin], kind: 'shell' };
}

// The bash.exe of Git for Windows, or null. Claude Code looks for it the same way: where it is told
// (CLAUDE_CODE_GIT_BASH_PATH, in the environment or a settings file's env), beside the git on the PATH, in the usual folders.
// Never the bash.exe of Windows itself, which is another system (WSL).
function gitBash({ env = process.env, files = [], exists = fs.existsSync } = {}) {
  const P = path.win32; const has = (p) => { try { return exists(p); } catch { return false; } }; const of = (k) => env[Object.keys(env).find((x) => x.toLowerCase() === k)];
  const told = [of('claude_code_git_bash_path'), ...files.map((f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')).env?.CLAUDE_CODE_GIT_BASH_PATH; } catch { return null; } })].find((p) => typeof p === 'string' && /^(ba)?sh(\.exe)?$/i.test(P.basename(p)) && has(p));
  if (told) return told;
  const dirs = String(of('path') ?? '').split(';').map((d) => d.replace(/^"|"$/g, '')).filter(Boolean); const roots = [];
  for (const d of dirs) if (has(P.join(d, 'git.exe'))) { roots.push(P.dirname(d), P.dirname(P.dirname(d))); if (/[\\/]scoop[\\/]shims$/i.test(d)) roots.push(P.join(P.dirname(d), 'apps', 'git', 'current')); } // (…\Git\cmd, …\Git\bin, …\Git\mingw64\bin)
  for (const k of ['programfiles', 'programw6432', 'programfiles(x86)']) if (of(k)) roots.push(P.join(of(k), 'Git')); if (of('localappdata')) roots.push(P.join(of('localappdata'), 'Programs', 'Git'));
  return roots.flatMap((r) => [P.join(r, 'bin', 'bash.exe'), P.join(r, 'usr', 'bin', 'bash.exe')]).find(has) ?? null;
}

module.exports = { launcher, onPath, gitBash };
