// The person's own Claude Code: where it is, which version, and whether it is signed in. Runs in Claude Code mode
// start this binary, so they use its sign-in (normally the person's Claude plan). Only "signed in", the sign-in kind
// and the plan type leave this module; the account's e-mail and organisation never do.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { launchWith } = require('../winbin');

const run = (bin, args, ms = 10000) => new Promise((resolve) => {
  // a file that is no program (a broken download, one for another processor, a script on Windows) makes execFile throw
  // instead of calling back: that is an answer too, "did not start"
  try {
    const l = launchWith(bin, args);
    execFile(l.file, [...l.pre, ...args], { timeout: ms, env: { ...process.env, NO_COLOR: '1' }, maxBuffer: 1024 * 1024 }, (err, out) => resolve({ ok: !err, out: String(out ?? '') }));
  } catch { resolve({ ok: false, out: '' }); }
});

// An app started from the Finder gets a short PATH. Take the login shell's PATH once, so Claude Code, Node.js, npm
// and git are found the way a terminal finds them, and every run inherits it.
async function widenPath() {
  const extra = [path.join(os.homedir(), '.local', 'bin'), path.join(os.homedir(), '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.npm-global', 'bin'), path.join(os.homedir(), '.volta', 'bin')];
  let shellPath = '';
  if (process.platform !== 'win32') {
    const shell = process.env.SHELL || '/bin/zsh';
    const r = await run(shell, ['-ilc', 'printf "__P__%s__P__" "$PATH"'], 8000);
    shellPath = r.out.match(/__P__(.*?)__P__/)?.[1] ?? '';
  }
  const parts = [...(process.env.PATH ?? '').split(path.delimiter), ...shellPath.split(path.delimiter), ...extra].filter(Boolean);
  process.env.PATH = [...new Set(parts)].join(path.delimiter);
}

function findClaude(override) {
  if (override) return fs.existsSync(override) ? override : null;
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', ''] : [''];
  for (const d of (process.env.PATH ?? '').split(path.delimiter)) for (const e of exts) {
    const p = path.join(d, `claude${e}`);
    try { if (d && fs.statSync(p).isFile()) return p; } catch { /* next */ }
  }
  return null;
}

// Always an answer: not found, or found and `problem` says what it did not tell ('start': it did not start or gave no
// version; 'signin': whether it is signed in), or its version and sign-in.
async function claudeStatus(override, ms) {
  const bin = findClaude(override);
  if (!bin) return { installed: false, path: null };
  const v = await run(bin, ['--version'], ms);
  const version = v.out.match(/\d+\.\d+\.\d+/)?.[0] ?? null;
  if (!version) return { installed: true, path: bin, version, old: false, signedIn: false, method: null, plan: null, problem: 'start' };
  const a = await run(bin, ['auth', 'status', '--json'], ms);
  let j = null; try { j = JSON.parse(a.out); } catch { /* older Claude Code or an error */ }
  const old = !!version && ((a, b) => { for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] < b[i]; return false; })(version.split('.').map(Number), [2, 1, 326]);
  return {
    installed: true, path: bin, version, old, problem: j || old ? null : 'signin',
    signedIn: !!j?.loggedIn,
    method: j?.authMethod === 'claude.ai' ? 'claude.ai' : j?.authMethod ? 'other' : null,
    plan: typeof j?.subscriptionType === 'string' ? j.subscriptionType.slice(0, 20) : null,
  };
}

// Whether a program answers as Claude Code: its version, or null when it is not there or does not start.
const versionOf = async (bin, ms) => (bin && fs.existsSync(bin) ? (await run(bin, ['--version'], ms)).out.match(/\d+\.\d+\.\d+/)?.[0] ?? null : null);

module.exports = { versionOf, widenPath, findClaude, claudeStatus };
