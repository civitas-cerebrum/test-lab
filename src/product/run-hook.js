#!/usr/bin/env node
// The guard of a tester session, run by Claude Code itself as a command hook (the run's settings file names it). It is
// one file without dependencies: Test Lab copies it into its own data folder, outside what a session may write, and
// Claude Code starts it with Node for every tool call. The product loads the same file for `publishes` and NEVER, so
// the rule a run is held to is written once.
//   node run-hook.js pre <session folder>   PreToolUse: refuses publishing and a change to Test Lab's own files; asks before
//                                           a read outside the run's folders
//   node run-hook.js env <session folder>   SessionStart: hands the run's secrets to the session's shell, then removes them
// The session folder holds hook.json ({ roots: [folders a run reads without a question], protect: [see `own`] }) and, for a moment at each
// start, secrets.json ({ NAME: value }), which only this script reads.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Never available to a run, whatever the supervision: anything that publishes outside the machine. Posting is the
// app's job, after the approval gate. These are the session's deny rules; `publishes` below is the second line.
const NEVER = ['Bash(git push *)', 'Bash(gh pr create *)', 'Bash(gh pr comment *)', 'Bash(gh pr merge *)', 'Bash(gh pr review *)', 'Bash(gh pr edit *)', 'Bash(gh pr close *)', 'Bash(gh pr reopen *)', 'Bash(gh pr ready *)', 'Bash(gh issue *)', 'Bash(gh release *)', 'Bash(gh api *)', 'Bash(npm publish *)'];
const PUBLISH_REFUSED = 'Publishing (push, pull requests, issues, releases, packages) is not available to a run. Test Lab posts results itself, as the person approved or allowed.';

// The patterns in NEVER miss `git -C dir push`, `/usr/bin/git push`, `cd x && git push`, an alias in a subshell and the
// like. Anything that looks like publishing is refused here as well, on every Bash call, whoever approved it.
function publishes(command) {
  const c = String(command ?? '');
  // each simple command on its own: split on ; && || | newlines and command substitutions
  for (const seg of c.split(/;|&&|\|\||\||\n|\$\(|\)|`/)) {
    const words = seg.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
    for (let i = 0; i < words.length; i += 1) {
      if (!/(^|[\\/])git(\.exe)?$/i.test(words[i])) continue;
      let k = i + 1; // skip git's own options to reach the subcommand
      while (k < words.length && words[k].startsWith('-')) k += /^(-C|-c|--git-dir|--work-tree|--namespace|--exec-path|--config-env)$/.test(words[k]) ? 2 : 1;
      if (/^(push|send-email|request-pull)$/.test(words[k] ?? '')) return true;
    }
  }
  // gh: reading a pull request (view, diff, checks, list, status, checkout) is how a pre-merge stage finds the change
  return /\bgh\s+pr\s+(?!(view|diff|checks|list|status|checkout)\b)\S/.test(c) || /\bgh\s+pr\s*$/.test(c) || /\bgh\s+(issue|release|api|repo|gist|secret|workflow)\b/.test(c) || /\b(npm|pnpm|yarn)\s+publish\b/.test(c)
    || /\bcurl\b[^|;&]*-X\s*(POST|PUT|PATCH|DELETE)\b[^|;&]*atlassian\.net/i.test(c);
}

// A path's real form when only part of it exists (its nearest existing folder, real, and the rest as written), so a
// symlink inside a root that leads out of it counts as outside, and macOS /var is /private/var on both sides.
function realish(p, cwd = process.cwd()) {
  let at = path.resolve(cwd, String(p)); const rest = [];
  for (;;) { try { return path.join(fs.realpathSync(at), ...rest); } catch { const up = path.dirname(at); if (up === at) return path.resolve(cwd, String(p)); rest.unshift(path.basename(at)); at = up; } }
}
// Windows compares folders without regard to case
const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
function outside(file, roots, cwd) {
  const f = fold(realish(file, cwd));
  return !roots.some((r) => { const root = fold(realish(r, cwd)); return f === root || f.startsWith(root + path.sep); });
}

// protect: Test Lab's own files (its projects with their permissions, its vault, the tickets' records, the first verdicts,
// this guard and the sessions' settings). No session edits them; the permissions are sealed in the vault as well, for a
// write that goes another way (a command). An entry is a file, { tree: folder } for all that is in it, or
// { under: folder, name } for that file (or folder, with all that is in it) of each project's folder in it.
const PROTECTED = 'That file is Test Lab\'s own. What Test Lab may do on its own is set by the owner in Settings → Permissions.';
function own(file, protect, cwd) {
  const low = (p) => (process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p); // both compare names without regard to case
  const f = low(realish(file, cwd));
  return (protect ?? []).some((x) => {
    if (typeof x === 'string') return low(realish(x, cwd)) === f;
    const at = low(realish(x.tree ?? x.under, cwd)); if (!f.startsWith(at + path.sep)) return x.tree != null && f === at;
    return x.tree != null || f.slice(at.length + 1).split(path.sep)[1] === low(x.name);
  });
}

// What the hook answers for one tool call: {} lets Claude Code decide as it would; a decision overrides it.
function decide(input, { roots = null, protect = null } = {}) {
  const tool = input?.tool_name; const t = input?.tool_input ?? {};
  const say = (permissionDecision, permissionDecisionReason) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason } });
  if (tool === 'Bash' && publishes(t.command)) return say('deny', PUBLISH_REFUSED);
  if (/^(Write|Edit|MultiEdit|NotebookEdit)$/.test(tool ?? '')) { const where = t.file_path ?? t.notebook_path ?? null; if (where && own(where, protect, input?.cwd || process.cwd())) return say('deny', PROTECTED); }
  if (roots && /^(Read|Glob|Grep)$/.test(tool ?? '')) {
    const where = t.file_path ?? t.path ?? null;
    if (where && outside(where, roots, input?.cwd || process.cwd())) return say('ask', 'Outside the ticket\'s folders');
  }
  return {};
}

// One line of a shell's env file. Single quotes keep every character as it is; a quote inside is closed, escaped and
// reopened. A name that is not a plain variable name or a value with a line break is left out (never half-written).
function exportLine(name, value) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(name)) || typeof value !== 'string' || /[\r\n\0]/.test(value)) return null;
  return `export ${name}='${value.replace(/'/g, `'\\''`)}'`;
}
// SessionStart: Claude Code names a file (CLAUDE_ENV_FILE) whose lines its later Bash commands start with. The run's
// secrets go there and nowhere else; the file Test Lab left them in is removed here, the moment it was read.
function handEnv(dir, envFile) {
  const file = path.join(dir, 'secrets.json');
  let j = null; try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { ok: false, why: 'none' }; }
  try { fs.rmSync(file, { force: true }); } catch { /* Test Lab removes it too */ }
  if (!envFile) return { ok: false, why: 'no env file' };
  const lines = Object.entries(j ?? {}).map(([k, v]) => exportLine(k, v)).filter(Boolean);
  if (lines.length) fs.appendFileSync(envFile, `${lines.join('\n')}\n`);
  return { ok: true, count: lines.length };
}

function readStdin() { try { return fs.readFileSync(0, 'utf8'); } catch { return ''; } }

if (require.main === module) {
  const [mode, dir] = process.argv.slice(2);
  if (mode === 'env') { try { handEnv(String(dir ?? ''), process.env.CLAUDE_ENV_FILE); } catch { /* the run goes on without them and says so */ } process.exit(0); }
  if (mode === 'pre') {
    let input = null; try { input = JSON.parse(readStdin()); } catch { input = null; }
    let held = {}; try { held = JSON.parse(fs.readFileSync(path.join(String(dir ?? ''), 'hook.json'), 'utf8')) ?? {}; } catch { held = {}; }
    // a call the guard cannot read is not let through unseen: Bash is refused, anything else is left to Claude Code
    if (!input) { process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'Test Lab could not read this tool call' } })); process.exit(0); }
    process.stdout.write(JSON.stringify(decide(input, { roots: held.roots ?? null, protect: held.protect ?? null })));
    process.exit(0);
  }
  process.exit(2);
}

module.exports = { NEVER, PUBLISH_REFUSED, publishes, decide, own, outside, realish, exportLine, handEnv };
