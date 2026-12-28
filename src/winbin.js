// On Windows a program installed with npm (Claude Code, for one) is a .cmd shim. Node will not start a .cmd without a
// shell, node-pty cannot start one either, and a shell would re-read the arguments, which may hold text a person typed.
// So a shim is resolved to what it runs: a native .exe, or a .js file run with Node. Elsewhere nothing changes.
// This file is also copied out alone, beside the phone command (device-leases.js): at its start it needs Node's own modules only.
const fs = require('node:fs');
const path = require('node:path');

function onPath(name, exts) {
  for (const d of (process.env.PATH ?? '').split(path.delimiter)) for (const e of exts) {
    const p = path.join(d, name + e);
    try { if (d && fs.statSync(p).isFile()) return p; } catch { /* next */ }
  }
  return null;
}

// The program a word names, as a terminal finds it: by its path (from the folder it runs in), or on the PATH. null: none
function program(name, cwd = process.cwd()) {
  if (path.isAbsolute(name) || /[\\/]/.test(name)) { const p = path.resolve(cwd, name); return fs.existsSync(p) ? p : null; }
  return onPath(name, process.platform === 'win32' ? ['.exe', '.cmd', '.bat', '.com', ''] : ['']);
}
// { file, pre, kind }: start `file` with `pre` before the program's own arguments.
//   kind 'direct': the program itself · 'node': a script run with Node · 'shell': cmd.exe as a last resort (`noNode`: only
//   because its script needs a Node that is not there)
function launcher(bin, { platform = process.platform } = {}) {
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(String(bin ?? ''))) return { file: bin, pre: [], kind: 'direct' };
  let text = '';
  try { text = fs.readFileSync(bin, 'utf8'); } catch { /* unreadable: fall through */ }
  // npm's cmd-shim names its target relative to the shim's folder: "%dp0%\node_modules\...\cli.js" or "%~dp0\...exe"
  // every path the shim names; the target is the last one that is not Node itself
  // npm's own two (npm.cmd, npx.cmd) keep theirs in a variable, SET "NPX_CLI_JS=%~dp0\...\npx-cli.js", and start "%NPX_CLI_JS%" %*
  const kept = /"%(\w+)%"[ \t]+%\*/.exec(text)?.[1];
  const targets = [...text.matchAll(/"(?:(\w+)=)?%~?dp0%?\\([^"%]+?\.(exe|js|cjs|mjs))"/gi)].filter((m) => !m[1] || m[1] === kept)
    .map((m) => path.join(path.dirname(bin), ...m[2].split(/[\\/]+/)))
    .filter((t) => !/(^|[\\/])node\.exe$/i.test(t) && fs.existsSync(t));
  const target = targets.at(-1);
  if (target) {
    if (/\.exe$/i.test(target)) return { file: target, pre: [], kind: 'direct' };
    const node = fs.existsSync(path.join(path.dirname(bin), 'node.exe')) ? path.join(path.dirname(bin), 'node.exe') : onPath('node', ['.exe']);
    if (node) return { file: node, pre: [target], kind: 'node', script: target };
  }
  // (call: a line that begins with a quote loses it there, and with it a folder whose name has a space)
  return { file: process.env.ComSpec || 'cmd.exe', pre: ['/d', '/s', '/c', 'call', bin], kind: 'shell', noNode: !!target };
}
// Whether cmd.exe would take this path apart. Node puts quotes around it only when it has a space, and "R&D\claude.cmd"
// without them starts "D\claude.cmd"; ^ and %NAME% are read inside quotes too.
const cmdSplits = (p) => /\^|%[^%]+%/.test(p) || (!/\s/.test(p) && /[&,;=]/.test(p));
// The same for a program that is given these arguments: cmd.exe reads them again. It ends at the first line break, and takes
// & | % and quotes as its own, so text from a ticket would be cut off or run. Fixed words may pass; for anything else this throws.
function launchWith(bin, args, opts) {
  const l = launcher(bin, opts); if (l.kind !== 'shell') return l;
  if (cmdSplits(bin)) throw new Error(`${bin} can only be started through cmd.exe, which would take a part of its folder's name as a command. So nothing was started. Install it in a folder without & , ; = ^ or % in its name, then try again.`);
  if (args.every((a) => /^[\w.:=@/\\+-]+$/.test(a))) return l;
  throw new Error(l.noNode ? `${bin} runs with Node.js, which was not found on this computer. Install Node.js, or put its folder on the PATH, then try again.`
    : `${bin} can only be started through cmd.exe, which would cut off what Test Lab says after its first line and could run parts of a ticket's text as commands. So nothing was started. Install the program itself (for Claude Code: claude.com/code), or put the folder of its own .exe first on the PATH, then try again.`);
}

// The bash.exe of Git for Windows, or null. Claude Code looks for it the same way: where it is told
// (CLAUDE_CODE_GIT_BASH_PATH, in the environment or a settings file's env), beside the git on the PATH, in the usual folders.
// Never the bash.exe of Windows itself, which is another system (WSL).
function gitBash({ env = process.env, files = [], exists = fs.existsSync } = {}) {
  const P = path.win32; const has = (p) => { try { return exists(p); } catch { return false; } }; const of = (k) => env[Object.keys(env).find((x) => x.toLowerCase() === k)];
  const told = [of('claude_code_git_bash_path'), ...files.map((f) => { try { return require('./text-file').readJsonFile(f).env?.CLAUDE_CODE_GIT_BASH_PATH; } catch { return null; } })].find((p) => typeof p === 'string' && /^(ba)?sh(\.exe)?$/i.test(P.basename(p)) && has(p));
  if (told) return told;
  const dirs = String(of('path') ?? '').split(';').map((d) => d.replace(/^"|"$/g, '')).filter(Boolean); const roots = [];
  for (const d of dirs) if (has(P.join(d, 'git.exe'))) { roots.push(P.dirname(d), P.dirname(P.dirname(d))); if (/[\\/]scoop[\\/]shims$/i.test(d)) roots.push(P.join(P.dirname(d), 'apps', 'git', 'current')); } // (…\Git\cmd, …\Git\bin, …\Git\mingw64\bin)
  for (const k of ['programfiles', 'programw6432', 'programfiles(x86)']) if (of(k)) roots.push(P.join(of(k), 'Git')); if (of('localappdata')) roots.push(P.join(of('localappdata'), 'Programs', 'Git'));
  return roots.flatMap((r) => [P.join(r, 'bin', 'bash.exe'), P.join(r, 'usr', 'bin', 'bash.exe')]).find(has) ?? null;
}

module.exports = { launcher, launchWith, cmdSplits, program, onPath, gitBash };
