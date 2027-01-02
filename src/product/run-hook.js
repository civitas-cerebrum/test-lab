#!/usr/bin/env node
// The guard of a tester session, run by Claude Code itself as a command hook (the run's settings file names it). It is
// one file without dependencies: Test Lab copies it into its own data folder, outside what a session may write, and
// Claude Code starts it with Node for every tool call. The product loads the same file for `publishes` and NEVER, so
// the rule a run is held to is written once.
//   node run-hook.js pre <session folder>   PreToolUse: refuses publishing and a change to Test Lab's own files; asks before
//                                           a read outside the run's folders that is not of its own making
//   node run-hook.js env <session folder>   SessionStart: hands the run's secrets to the session's shell, then removes them;
//                                           what an earlier start handed over and this one does not is taken out of it
// The session folder holds hook.json ({ roots: [folders a run reads without a question], protect: [see `own`], made: [see `its`],
// not for a supervised run }) and, for a moment at each
// start, secrets.json ({ NAME: value }), which only this script reads.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

// The tools of Claude Code that run a command, and the command of a call to one of them (null: another tool). Every guard of
// a run asks here, and so do the matchers in the session's settings (sessions.js), so that none knows fewer than another.
const SHELL_TOOLS = ['Bash', 'PowerShell', 'Monitor'];
const commandOf = (input) => (SHELL_TOOLS.includes(input?.tool_name) ? String(input.tool_input?.command ?? '') : null);

// Never available to a run, whatever the supervision: anything that publishes outside the machine. Posting is the
// app's job, after the approval gate. These are the session's deny rules; `publishes` below is the second line. Claude Code
// holds Monitor to the rules for Bash. There are none for PowerShell on purpose: on Windows with Git Bash, Claude Code turns
// its PowerShell tool off as long as only Bash has such rules, and one PowerShell(…) rule here would turn it on for every
// run. Where it is on all the same, `publishes` is what stops it.
const NEVER = ['Bash(git push *)', 'Bash(gh pr create *)', 'Bash(gh pr comment *)', 'Bash(gh pr merge *)', 'Bash(gh pr review *)', 'Bash(gh pr edit *)', 'Bash(gh pr close *)', 'Bash(gh pr reopen *)', 'Bash(gh pr ready *)', 'Bash(gh issue *)', 'Bash(gh release *)', 'Bash(gh api *)', 'Bash(npm publish *)'];
const PUBLISH_REFUSED = 'Publishing (push, pull requests, issues, releases, packages) is not available to a run. Test Lab posts results itself, as the person approved or allowed.';
const HIDDEN_REFUSED = `${PUBLISH_REFUSED} This command names its program in a way that cannot be read, and what follows are the words of one that publishes. If it does something else, write it plainly, with the program by its own name.`;

// A command line taken apart the way a shell does it: one list of words for each simple command, quotes and escapes
// resolved, what stands in $( ) or ` ` or in brackets as commands of its own.
function commandsIn(line, depth = 0) {
  const out = []; let words = []; let w = null; const s = String(line ?? ''); if (depth > 4) return out;
  const word = () => { if (w != null) words.push(w); w = null; }; const end = () => { word(); if (words.length) out.push(words); words = []; };
  const inner = (from) => { let n = 1; let i = from; for (; i < s.length && n; i += 1) { if (s[i] === '(') n += 1; else if (s[i] === ')') n -= 1; } out.push(...commandsIn(s.slice(from, n ? i : i - 1), depth + 1)); return i; }; // the place after the closing bracket
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === '\\') { i += 1; if (s[i] !== '\n' && i < s.length) w = (w ?? '') + (/[A-Za-z0-9_.]/.test(s[i]) && /[:\\/]|^[A-Za-z]:?/.test(w ?? '') && /^([A-Za-z]:|\.|.*[\\/])/.test(w ?? '') ? '/' : '') + s[i]; } // (C:\Git\git.exe keeps its folders)
    else if (ch === "'") { const e = s.indexOf("'", i + 1); w = (w ?? '') + s.slice(i + 1, e < 0 ? s.length : e); i = e < 0 ? s.length : e; }
    else if (ch === '"') {
      w ??= ''; for (i += 1; i < s.length && s[i] !== '"'; i += 1) {
        if (s[i] === '\\' && /["\\$`]/.test(s[i + 1] ?? '')) { i += 1; w += s[i]; } else if (s[i] === '$' && s[i + 1] === '(') { i = inner(i + 2) - 1; } else if (s[i] === '`') { const e = s.indexOf('`', i + 1); out.push(...commandsIn(s.slice(i + 1, e < 0 ? s.length : e), depth + 1)); i = e < 0 ? s.length : e; } else w += s[i];
      }
    } else if (/[;&|\n()`]/.test(ch)) end();
    else if (/[\s<>]/.test(ch)) word();
    else w = (w ?? '') + ch;
  }
  end(); return out;
}
// The same for PowerShell: a backtick escapes, a backslash is a plain character, quotes are doubled inside themselves, a comma
// joins a list, { } holds commands, @' '@ is a text. A list of texts in brackets, @('push','x'), is words where it stands.
const PS_LIST = /^@?\(\s*(?:'[^']*'|"[^"$`]*"|[\w./:-]+)(?:\s*,\s*(?:'[^']*'|"[^"$`]*"|[\w./:-]+))*\s*\)/;
function commandsInPs(line, depth = 0) {
  const out = []; let words = []; let w = null; let list = 0; const s = String(line ?? '').replace(/`\r?\n/g, ' '); if (depth > 4) return out;
  const word = () => { if (w != null) words.push(w); w = null; }; const end = () => { word(); if (words.length) out.push(words); words = []; };
  const inner = (from) => { let n = 1; let i = from; for (; i < s.length && n; i += 1) { if (s[i] === '(') n += 1; else if (s[i] === ')') n -= 1; } out.push(...commandsInPs(s.slice(from, n ? i : i - 1), depth + 1)); return i; };
  const escaped = (c) => ({ n: '\n', r: '\r', t: '\t', 0: '' }[c] ?? c ?? '');
  const text = (from, to) => { let t = ''; for (let i = from; i < to; i += 1) { if (s[i] === '`') { i += 1; t += escaped(s[i]); } else if (s[i] === '$' && s[i + 1] === '(') i = inner(i + 2) - 1; else if (s[i] === '"' && s[i + 1] === '"') { i += 1; t += '"'; } else t += s[i]; } return t; };
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]; const here = ch === '@' && /^@(['"])[ \t]*\r?\n/.exec(s.slice(i, i + 200));
    if (here) { const from = i + here[0].length; const e = s.indexOf(`\n${here[1]}@`, from - 1); const to = e < 0 ? s.length : e; w = (w ?? '') + (here[1] === '"' ? text(from, to) : s.slice(from, to)); i = to + 2; }
    else if (ch === '`') { i += 1; w = (w ?? '') + (s[i] ?? ''); }
    else if (ch === "'") { let k = i + 1; let t = ''; for (; k < s.length; k += 1) { if (s[k] !== "'") t += s[k]; else if (s[k + 1] === "'") { t += "'"; k += 1; } else break; } w = (w ?? '') + t; i = k; }
    else if (ch === '"') { let k = i + 1; for (let n = 0; k < s.length; k += 1) { if (s[k] === '`') k += 1; else if (s[k] === '$' && s[k + 1] === '(') { n += 1; k += 1; } else if (n && s[k] === ')') n -= 1; else if (!n && s[k] === '"') { if (s[k + 1] === '"') k += 1; else break; } } w = (w ?? '') + text(i + 1, Math.min(k, s.length)); i = k; }
    else if (ch === '<' && s[i + 1] === '#') { const e = s.indexOf('#>', i + 2); i = e < 0 ? s.length : e + 1; }
    else if (ch === '#' && w == null) { const e = s.indexOf('\n', i); i = (e < 0 ? s.length : e) - 1; }
    else if ((ch === '@' || ch === '(') && words.length && w == null && PS_LIST.test(s.slice(i, i + 4000))) { list += 1; if (ch === '@') i += 1; }
    else if (ch === ')' && list) { list -= 1; word(); }
    else if (/[;&|\n(){}]/.test(ch)) end();
    else if (/[\s<>,]/.test(ch)) word();
    else w = (w ?? '') + ch;
  }
  end(); return out;
}
const programOf = (w) => String(w).split(/[\\/]/).at(-1).toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '');
// the words after a program's own options, some of which take the next word as their value
function past(words, i, takes) { let k = i; while (k < words.length && words[k].startsWith('-')) k += takes.test(words[k]) ? 2 : 1; return k; }
const GIT_SENDS = /^(push|send-pack|send-email|request-pull|http-push|remote-(https?|ftps?|ext|fd))$/; const PACKAGE_SENDS = /^(publish|unpublish|dist-tag|deprecate)$/;
const LINE = new Set(['sh', 'bash', 'rbash', 'zsh', 'dash', 'ksh', 'fish', 'ash', 'csh', 'tcsh', 'cmd', 'powershell', 'pwsh', 'eval', 'ssh', 'su', 'watch', 'env', 'parallel', 'script', 'iex', 'invoke-expression']); // these read one of their words as a command line
const PS_READS = /^(powershell|pwsh|iex|invoke-expression)$/; // … and these as PowerShell
const PS_CODED = /^[-/]e(c|n|nc|nco\w*)?$/i; const plain = (v) => { try { return Buffer.from(String(v ?? ''), 'base64').toString('utf16le'); } catch { return ''; } }; // powershell -EncodedCommand
const PS_FETCH = /^(iwr|irm|invoke-webrequest|invoke-restmethod)$/; const JIRA_GITHUB = /(^|[/.@])(atlassian\.net|api\.github\.com|uploads\.github\.com)([/:?]|$)/i; const WRITES = /^(POST|PUT|PATCH|DELETE|MERGE)$/i;
// Does one simple command publish? Looked for at every word, so also behind env, xargs, npx or find -exec.
function sends(words) {
  for (let i = 0; i < words.length; i += 1) {
    const name = programOf(words[i]); const rest = words.slice(i + 1);
    const as = PS_READS.test(name) ? 'PowerShell' : 'Bash';
    if (LINE.has(name) && (rest.some((w) => /\s/.test(w) && publishes(w, as)) || (/^(eval|iex|invoke-expression)$/.test(name) && publishes(rest.join(' '), as)))) return true;
    if (/^(powershell|pwsh)$/.test(name) && rest.some((w, j) => PS_CODED.test(w) && publishes(plain(rest[j + 1]), 'PowerShell'))) return true;
    // Start-Process git -ArgumentList 'push origin x': the program and its words, however they are divided
    if (/^(start-process|saps|start)$/.test(name) && rest.some((w) => /\s/.test(w)) && sends(rest.filter((w) => !/^-(filepath|argumentlist|args)$/i.test(w)).flatMap((w, j) => (j ? w.split(/\s+/).map((x) => x.replace(/^["']|["']$/g, '')) : [w])).filter(Boolean))) return true;
    if (name === 'git') {
      const k = past(words, i + 1, /^(-C|-c|--git-dir|--work-tree|--namespace|--exec-path|--config-env|--super-prefix)$/); const sub = words[k] ?? ''; const more = words.slice(k + 1);
      if (GIT_SENDS.test(sub) || (/^(subtree|lfs)$/.test(sub) && more.includes('push')) || (sub === 'svn' && more.includes('dcommit')) || (sub === 'p4' && more.includes('submit'))) return true;
      // another name for one of these, given in the command itself (-c alias.x=push) or kept for later (git config alias.x push)
      const alias = (v) => GIT_SENDS.test(v.split(/\s/)[0]) || (/^(subtree|lfs)\b/.test(v) && /\bpush\b/.test(v)) || (v.startsWith('!') && publishes(v.slice(1)));
      if (words.slice(i + 1, k).some((w) => { const m = /^(?:-c)?alias\.[^=]+=([\s\S]*)$/i.exec(w); return m && alias(m[1]); })) return true;
      if (sub === 'config' && more.some((w, j) => /^alias\./i.test(w) && alias(more[j + 1] ?? ''))) return true;
      if (/^(submodule|bisect|rebase)$/.test(sub) && more.some((w) => /\s/.test(w) && publishes(w.replace(/^--exec=/, '')))) return true;
    }
    if (name === 'gh') {
      const opts = /^(-R|--repo|--hostname)$/; const k = past(words, i + 1, opts); const sub = words[k] ?? '';
      if (sub === 'pr' && !/^(view|diff|checks|list|status|checkout|--help|-h)$/.test(words[past(words, k + 1, opts)] ?? '')) return true;
      if (/^(issue|release|api|repo|gist|secret|variable|workflow|label|alias|project)$/.test(sub)) return true;
    }
    if (/^(npm|pnpm|yarn|bun|lerna|cargo|poetry|changeset)$/.test(name)) {
      const opts = /^(--prefix|-C|--dir|--cwd|-w|--workspace|--filter|-F|--registry|--userconfig|--otp|--tag|--manifest-path)$/; let k = past(words, i + 1, opts);
      if (name === 'yarn' && words[k] === 'workspace') k = past(words, k + 2, opts); else if (name === 'yarn' && words[k] === 'npm') k = past(words, k + 1, opts); else if (/^(pnpm|yarn)$/.test(name) && /^(recursive|multi)$/.test(words[k] ?? '')) k = past(words, k + 1, opts);
      if (PACKAGE_SENDS.test(words[k] ?? '')) return true;
    }
    if ((name === 'gem' && rest[0] === 'push') || (name === 'twine' && rest.includes('upload')) || (/^(docker|podman)$/.test(name) && (rest[0] === 'push' || (rest[0] === 'image' && rest[1] === 'push')))) return true;
    if ((name === 'curl' || PS_FETCH.test(name)) && rest.some((w) => JIRA_GITHUB.test(w)) && rest.some((w, j) => (/^-(me\w*|custommethod):?$/i.test(w) && WRITES.test(rest[j + 1] ?? '')) || /^-(me\w*|custommethod):(post|put|patch|delete|merge)$/i.test(w) || (PS_FETCH.test(name) && /^-(infile|form)\b/i.test(w)))) return true;
    if (name === 'curl' && rest.some((w) => JIRA_GITHUB.test(w)) && rest.some((w, j) => /^(-X|--request=?)(POST|PUT|PATCH|DELETE)$/i.test(w) || (/^(-X|--request)$/.test(w) && /^(POST|PUT|PATCH|DELETE)$/i.test(rest[j + 1] ?? '')) || /^(-[dFT]|--(data|form|json|upload-file))/.test(w))) return true;
  }
  return false;
}

// The command with the variables it sets itself to plain texts read as those texts: g=git; $g push · $g = 'git'; & $g push ·
// g=gi; g+=t · $p = @{ Method = 'Post' }; irm @p. What comes from elsewhere (the environment, a file, a program) stays as it
// is written; with `sure`, so does a variable that is also set to something that cannot be read.
function filled(command, tool, sure = false) {
  let c = command.replace(/\$\{(\w+)\}/g, (_m, n) => `$${n}`); const ps = tool === 'PowerShell'; const has = new Map(); const splat = new Map(); if (!/[$@]\w/.test(c)) return c;
  const text = String.raw`'[^'\n]*'|"[^"$\x60\n]*"`; const bare = (v) => v.replace(/^['"]|['"]$/g, '');
  const read = new Map(); const set = (n, plus, v) => { has.set(n, plus ? `${has.get(n) ?? ''}${v}` : v); read.set(n, (read.get(n) ?? 0) + 1); };
  if (!ps) for (const m of c.matchAll(new RegExp(String.raw`(?:^|[\s;&|(])(\w+)(\+?)=(${text}|[\w./:@-]+)(?=[\s;&|)]|$)`, 'g'))) set(m[1], m[2], bare(m[3]));
  else {
    for (const m of c.matchAll(new RegExp(String.raw`\$(?:\w+:)?(\w+)\s*(\+?)=\s*(@?\(?\s*(?:${text})(?:\s*,\s*(?:${text}))*\s*\)?)(\s*(?:[;\n)}|&#]|$))?`, 'g'))) { const all = m[3].match(new RegExp(text, 'g')); splat.set(m[1].toLowerCase(), all.join(' ')); if (all.length === 1) { set(m[1].toLowerCase(), m[2], bare(all[0])); if (m[4] == null) read.set(m[1].toLowerCase(), -1e9); } } // ('gi' + 't': only its first part was read)
    for (const m of c.matchAll(/\$(\w+)\s*=\s*(?:\[\w+\]\s*)?@\{([^{}]*)\}/g)) splat.set(m[1].toLowerCase(), m[2].split(/[;\n]/).map((x) => /^\s*["']?(\w+)["']?\s*=\s*(\S.*?)\s*$/.exec(x)).filter(Boolean).map((x) => `-${x[1]} ${x[2]}`).join(' '));
    c = c.replace(/(^|[\s;(])@(\w+)/g, (all, before, n) => (splat.has(n.toLowerCase()) ? `${before}${splat.get(n.toLowerCase())}` : all));
  }
  if (sure) for (const n of has.keys()) if ([...c.matchAll(new RegExp(ps ? String.raw`\$(?:\w+:)?${n}\s*[-+*/]?=(?!=)` : String.raw`(?:^|[\s;&|(])${n}\+?=`, ps ? 'gi' : 'g'))].length > read.get(n)) has.delete(n);
  return c.replace(/\$(?:(?:env|script|global|local):)?(\w+)(?!\w|\s*\+?=)/gi, (all, n, at) => {
    const v = has.get(ps ? n.toLowerCase() : n); if (v == null) return all; if (!/\s/.test(v)) return v;
    const before = c.slice(0, at); const part = before.split(/[;&|\n(]/).at(-1); const inText = (before.split('"').length - 1) % 2 === 1;
    return inText || !(ps || /^\s*(echo|printf)\b/.test(part)) ? v : `"${v}"`; // (sh parts it into words; PowerShell does not, and what is only printed is no command)
  });
}
// What stands for a program and only the shell can work out, each as one unreadable word: $(which git), `which git`, ${X#a} ·
// & (Get-Command git), & ('gi' + 't')
function veiled(command, tool) {
  let c = command.replace(/\$\{[^{}]*\}/g, '$_x'); const ps = tool === 'PowerShell'; if (!ps) c = c.replace(/`[^`]*`/g, '$_x');
  for (const open of ps ? [/\$\(/, /(?:^|[\s;{(|&])[&.]\s*\(/] : [/\$\(/]) for (let m; (m = open.exec(c));) {
    const from = m.index + m[0].length; let n = 1; let i = from; for (; i < c.length && n; i += 1) { if (c[i] === '(') n += 1; else if (c[i] === ')') n -= 1; }
    c = `${c.slice(0, from - (m[0].endsWith('$(') ? 2 : 1))}$_x${c.slice(i)}`;
  }
  return c;
}
// A program nobody can read here ($X push, $(which git) push, & $x pr create), and words after it that publish with git, gh or npm
const BEFORE = /^(sudo|env|command|time|nohup|exec|then|do|else|if|while|until|!|\.|\{|\w+=.*)$/;
function hidden(words) {
  let i = 0; while (i < words.length - 1 && (BEFORE.test(words[i]) || words[i] === 'xargs')) i = words[i] === 'xargs' ? past(words, i + 1, /^-[InLPEdsa]$/) : i + 1; if (!/\$[\w{]/.test(programOf(words[i] ?? ''))) return false;
  if (words.some((w, j) => j > i && /^-(\w*c|command)$/i.test(w) && /\s/.test(words[j + 1] ?? '') && publishes(words[j + 1]))) return true; // $BASH -c "…": a shell, and what it is given to run
  const k = past(words, i + 1, /^(-C|-c|--git-dir|--work-tree|-R|--repo|--prefix)$/); const [sub, act] = [words[k] ?? '', words[k + 1] ?? ''];
  return GIT_SENDS.test(sub) || PACKAGE_SENDS.test(sub) || (sub === 'pr' && /^(create|comment|merge|review|edit|close|reopen|ready)$/.test(act)) || (sub === 'issue' && /^(create|comment|edit|close|reopen|delete|transfer)$/.test(act)) || (sub === 'release' && /^(create|edit|upload|delete)$/.test(act));
}

// The patterns in NEVER miss `git -C dir push`, `/usr/bin/git push`, `cd x && git push`, an alias in a subshell and the
// like. Anything that looks like publishing is refused here as well, on every call that runs a command, whoever approved it.
const publishes = (command, tool = 'Bash') => !!publishing(command, tool);
// null, 'sends', or 'hidden': its program cannot be read, and the words after it are those of one that publishes
function publishing(command, tool) {
  const c = String(command ?? ''); const all = tool === 'PowerShell' ? commandsInPs(c) : commandsIn(c);
  const parts = tool === 'PowerShell' ? commandsInPs : commandsIn;
  if (all.some((words) => sends(words))) return 'sends';
  const f = filled(c, tool); if (f !== c && parts(f).some((words) => sends(words))) return 'sends';
  const sure = filled(c, tool, true); const v = veiled(sure, tool);
  for (const x of new Set([sure, v])) if ((tool !== 'PowerShell' || /(^|[\s;{(|&])[&.]\s*["']?\$\w/.test(x)) && parts(x).some(hidden)) return 'hidden'; // (in PowerShell only & and . start what a variable names)
  // (only read in PowerShell's own way: the rougher look below would take its here-strings and comments for commands)
  if (tool === 'PowerShell') return all.some((words) => words.length === 1 && /^(iex|invoke-expression)$/i.test(words[0])) && all.flat().some((w) => /\s/.test(w) && w !== c && publishes(w, tool)) ? 'sends' : null; // 'git …' | iex
  // each simple command on its own: split on ; && || | newlines and command substitutions
  for (const seg of c.split(/;|&&|\|\||\||\n|\$\(|\)|`/)) {
    const words = seg.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
    for (let i = 0; i < words.length; i += 1) {
      if (!/(^|[\\/])git(\.exe)?$/i.test(words[i])) continue;
      let k = i + 1; // skip git's own options to reach the subcommand
      while (k < words.length && words[k].startsWith('-')) k += /^(-C|-c|--git-dir|--work-tree|--namespace|--exec-path|--config-env)$/.test(words[k]) ? 2 : 1;
      if (/^(push|send-email|request-pull)$/.test(words[k] ?? '')) return 'sends';
    }
  }
  // gh: reading a pull request (view, diff, checks, list, status, checkout) is how a pre-merge stage finds the change
  return /\bgh\s+pr\s+(?!(view|diff|checks|list|status|checkout)\b)\S/.test(c) || /\bgh\s+pr\s*$/.test(c) || /\bgh\s+(issue|release|api|repo|gist|secret|workflow)\b/.test(c) || /\b(npm|pnpm|yarn)\s+publish\b/.test(c)
    || /\bcurl\b[^|;&]*-X\s*(POST|PUT|PATCH|DELETE)\b[^|;&]*atlassian\.net/i.test(c) ? 'sends' : null;
}

// A path's real form when only part of it exists (its nearest existing folder, real, and the rest as written), so a
// symlink inside a root that leads out of it counts as outside, and macOS /var is /private/var on both sides.
function realish(p, cwd = process.cwd(), real = fs.realpathSync) {
  let at = path.resolve(cwd, String(p)); const rest = [];
  for (;;) { try { return path.join(real(at), ...rest); } catch { const up = path.dirname(at); if (up === at) return path.resolve(cwd, String(p)); rest.unshift(path.basename(at)); at = up; } }
}
// Windows compares folders without regard to case
const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
function outside(file, roots, cwd) {
  const f = fold(realish(file, cwd));
  return !roots.some((r) => { const root = fold(realish(r, cwd)); return f === root || f.startsWith(root + path.sep); });
}

// What an unattended run reads outside its folders without a question, because it is its own or a program's public files.
// Asking would stop it until somebody looks, for a screenshot its own test has just made. made, as Test Lab wrote it when
// the session started (never taken from the session's environment, which the project can set):
//   since, temp   the system's temp folders, and when the session began: what was made or written there since, by this user
//   session       where Claude Code keeps the sessions of this folder: only the folder of this one (its saved tool output)
//   libraries     node_modules folders above the project and around Achilles: installed packages; and the copy of Achilles
//                 that Claude Code keeps when the person installed it too (its experts find that one when they search)
//   browsers      Playwright's browsers; not what else is kept beside them (a browser profile has sign-ins in it)
// Every path is judged where it really is, so a link that leads out of these is a question like before.
const BROWSER = /^(chromium|firefox|webkit|ffmpeg|winldd|android)[a-z0-9_.]*-\d+$/i; // (chromium_headless_shell-1260, webkit_mac14_special-2370)
const BROWSERS = /^(chromium|firefox|webkit|ffmpeg|winldd|android)/i; // (as a pattern begins that finds nothing else there; the names alone may always be listed)
const SESSION = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
// something in this folder was there before (its folder was moved in). Looked at as far as 3000 entries: a folder with more
// than that is one the run unpacked
function olderIn(dir, since) {
  const todo = [dir]; let left = 3000;
  while (todo.length) { const d = todo.pop(); let l; try { l = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; } for (const e of l) { if (--left < 0) return false; const f = path.join(d, e.name); try { if (fs.lstatSync(f).ctimeMs < since) return true; } catch { continue; } if (e.isDirectory()) todo.push(f); } }
  return false;
}
function its(file, made, { cwd, tool = 'Read', rest = [], sessionId = null, protect = null, uid = process.getuid?.() ?? null } = {}) {
  if (!made || own(file, protect, cwd)) return false;
  const real = (p) => realish(p, cwd, fs.realpathSync.native); const f = real(file); // (native: Windows' short names, TEMP is often one, as long ones)
  const under = (root) => { const r = real(root); const at = r.endsWith(path.sep) ? r : r + path.sep; return fold(f).startsWith(fold(at)) ? f.slice(at.length).split(path.sep) : null; };
  const id = SESSION.test(String(sessionId ?? '')) ? fold(sessionId) : null;
  if (made.session && id && fold(under(made.session)?.[0] ?? '') === id) return true;
  if ((made.libraries ?? []).some((d) => path.basename(real(d)) === path.basename(d) && (under(d) || fold(real(d)) === fold(f)))) return true;
  if (made.browsers && (BROWSER.test(under(made.browsers)?.[0] ?? '') || (tool === 'Glob' && fold(real(made.browsers)) === fold(f) && ((rest.length < 2 && !rest[0]?.includes('**')) || BROWSERS.test(rest[0]))))) return true;
  if (process.platform === 'win32' && /^[\\/]tmp([\\/]|$)/.test(String(file)) && !fs.existsSync(f)) return true; // (Git Bash's /tmp is another folder than the one a file tool finds under that name: not there, so Claude Code says so)
  return Number.isFinite(made.since) && (made.temp ?? []).some((dir) => {
    const parts = under(dir); if (!parts) return false;
    const mine = (st) => uid == null || st.uid === uid; // (Windows names no owner here; its temp folder is the user's own)
    // Claude Code's own temp folder holds every session's output: this session's only
    if (/^claude(-\d+)?$/i.test(parts[0]) && (!id || fold(parts[2] ?? '') !== id)) return false;
    let at = real(dir); let since = false; let st = null;
    for (const name of parts) {
      at = path.join(at, name);
      try { st = fs.lstatSync(at); } catch (err) { return err.code === 'ENOENT'; } // nothing there: nothing to read, and Claude Code says so
      if (st.isSymbolicLink()) return false; // (it leads nowhere now)
      if ((st.birthtimeMs >= made.since || (st.isFile() && st.mtimeMs >= made.since)) && mine(st)) since = true; // (written anew over an earlier run's file of that name: it keeps the date it was first made)
      if (since && st.ctimeMs < made.since) return false; // an older one, in a folder that was moved here: unpacked and copied files keep an old date too, but this one says when they came
    }
    if (since && st?.isDirectory() && tool !== 'Read' && olderIn(at, made.since)) return false;
    return since && mine(st) && !(st.isFile() && st.nlink > 1 && st.birthtimeMs < made.since); // (a second name of an older file is a link too)
  });
}

// UTF-16 text, which PowerShell and some editors write on Windows: 'le' or 'be', by its mark or, without one, because it reads
// as text that way: no NUL character, no half characters, no control characters. null: other text, or no text at all
const CONTROL = /[\0-\x06\x0e-\x1a\x1c-\x1f\ufffe\uffff]/;
function utf16(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return 'le'; if (buf[0] === 0xfe && buf[1] === 0xff) return 'be'; if (!buf.includes(0)) return null;
  const b = Buffer.from(buf.subarray(0, Math.min(buf.length, 8000) & ~1)); const zeros = [0, 0]; for (let i = 0; i < b.length; i += 1) if (!b[i]) zeros[i % 2] += 1;
  const kind = zeros[1] >= zeros[0] ? 'le' : 'be'; const t = (kind === 'be' ? b.swap16() : b).toString('utf16le').replace(/[\ud800-\udbff]$/, ''); // (the last character may be cut)
  return !CONTROL.test(t) && t.isWellFormed() ? kind : null;
}
const textOf = (buf) => { const k = utf16(buf); return k ? (k === 'be' ? Buffer.from(buf.subarray(0, buf.length & ~1)).swap16() : buf).toString('utf16le') : buf.toString('utf8'); };
// Git Bash on Windows writes C:\work as /c/work; a path a run took from a command may look like that.
const native = (p, platform = process.platform) => (platform === 'win32' && typeof p === 'string' ? p.replace(/^[\\/]([A-Za-z])(?=[\\/]|$)/, (_m, d) => `${d.toUpperCase()}:`).replace(/^[A-Z]:$/, '$&\\') : p);
// a pattern with each choice of its braces written out: "{a,b}/*" is "a/*" and "b/*". null: more than anybody means
function spread(p, max = 200) {
  const done = []; const todo = [p];
  while (todo.length) {
    if (done.length + todo.length > max) return null; const s = todo.pop(); let cut = null;
    for (let i = s.indexOf('{'); i >= 0 && !cut; i = s.indexOf('{', i + 1)) {
      const commas = []; let deep = 0; let k = i;
      for (; k < s.length; k += 1) { if (s[k] === '{') deep += 1; else if (s[k] === '}') { deep -= 1; if (!deep) break; } else if (s[k] === ',' && deep === 1) commas.push(k); }
      if (k < s.length && commas.length) cut = [i, ...commas, k];
    }
    if (!cut) { done.push(s); continue; }
    for (let n = 0; n + 1 < cut.length; n += 1) todo.push(s.slice(0, cut[0]) + s.slice(cut[n] + 1, cut[n + 1]) + s.slice(cut.at(-1) + 1));
  }
  return done;
}
// The places a Read, Glob or Grep looks in: [{ at, rest }], rest: what a Glob's pattern goes on with from there. A Glob can
// name its folder in the pattern itself. null: it cannot be told.
function placesOf(tool, t) {
  const at = native(String(t.file_path ?? t.path ?? '')) || null; const home = (p) => (p && /^~(?=[\\/]|$)/.test(p) ? path.join(require('node:os').homedir(), p.slice(1)) : p); // (Claude Code reads ~ as the home folder)
  const split = (p) => p.split(process.platform === 'win32' ? /[\\/]/ : '/'); const own = at ? [{ at: home(at), rest: [] }] : [];
  if (tool === 'Grep' && t.glob) { const all = spread(String(t.glob)); if (!all) return null; return [...own, ...all.map((g) => split(g).filter((x) => x === '..')).filter((x) => x.length).map((up) => ({ at: path.join(home(at) ?? '.', ...up), rest: [] }))]; }
  if (tool !== 'Glob') return own;
  const all = spread(String(t.pattern ?? '')); if (!all) return null;
  return [...own, ...all.map((p) => {
    // the pattern up to its first wildcard, and as far up as it goes after that
    const parts = split(home(native(p))); const wild = parts.findIndex((x) => /[*?[{]/.test(x)); const cut = wild < 0 ? parts.length : wild;
    const fixed = parts.slice(0, cut).join('/') + (cut === 1 && parts.length > 1 ? '/' : ''); const from = path.isAbsolute(fixed) ? fixed : path.join(home(at) ?? '.', cut === 1 && !parts[0] ? '' : fixed);
    return { at: path.join(from, ...parts.slice(cut).filter((x) => x === '..')), rest: parts.slice(cut) };
  })];
}

// protect: Test Lab's own files (its projects with their permissions, its vault, the tickets' records, the first verdicts,
// this guard and the sessions' settings). No session edits them; the permissions are sealed in the vault as well, for a
// write that goes another way (a command). An entry is a file, { tree: folder } for all that is in it, or
// { under: folder, name } for that file (or folder, with all that is in it) of each project's folder in it. A file's
// copies beside it ("….bak", "….broken-…", the one being written) are as much Test Lab's own.
const PROTECTED = 'That file is Test Lab\'s own. What Test Lab may do on its own is set by the owner in Settings → Permissions.';
function own(file, protect, cwd) {
  const low = (p) => (process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p); // both compare names without regard to case
  const f = low(realish(file, cwd));
  const is = (a, b) => a === b || a.startsWith(`${b}.`);
  return (protect ?? []).some((x) => {
    if (typeof x === 'string') return is(f, low(realish(x, cwd)));
    const at = low(realish(x.tree ?? x.under, cwd)); if (!f.startsWith(at + path.sep)) return x.tree != null && f === at;
    return x.tree != null || is(f.slice(at.length + 1).split(path.sep)[1] ?? '', low(x.name));
  });
}

// { tree, shut: true }: what no run reads, writes in or names in a command: the folder the coordinator asks for Jira writes
// in, and its session's record. It stops a run that tries, not a program that hides the name: a run has the person's rights
// on this computer. So it is the first wall only; what comes in by that folder is held against the coordinator's own calls
// (src/coordinator.js, calledBy). A run's ordinary searches are none of this: a pattern does not mean a folder whose name
// begins with a dot, for a shell as for most tools, and the project's own folder is searched as ever.
const SHUT = { named: 'Only the QA coordinator asks for things there. A run leaves its result and Test Lab posts it. Leave that folder out of the command.', parent: 'What the QA coordinator asks for, or the record of its session, is in that folder too. Name the folder you mean instead: this run\'s own (.testlab/runs/…), or one of the project\'s, such as src or tests.' };
const shutOf = (protect) => (protect ?? []).filter((x) => x?.shut);
const inShut = (file, protect, cwd) => own(native(file), shutOf(protect), cwd);
const low = (p) => p.toLowerCase(); const segs = (p) => p.split(/[\\/]/).map(low);
// a path with wildcards that can mean something in there
function mayMean(word, protect, cwd) {
  if (/\.(?!jsonl?$)[a-z0-9]+$/i.test(word)) return false; // (nothing with such an ending is there)
  const all = spread(word); if (!all) return true;
  const means = (from, to) => { const fits = (i, k) => {
    if (k >= to.length) return true; if (i >= from.length) return false; const hidden = to[k].startsWith('.') && !from[i].startsWith('.');
    if (from[i] === '**') return fits(i + 1, k) || (!hidden && fits(i, k + 1));
    const one = from[i] === to[k] || (/[*?[]/.test(from[i]) && !hidden && new RegExp(`^${from[i].replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.').replace(/\[!/g, '[^')}$`).test(to[k])); return one && fits(i + 1, k + 1);
  }; try { return fits(0, 0); } catch { return true; } };
  const trees = shutOf(protect).flatMap((x) => [x.tree, realish(x.tree, cwd)]).map((d) => segs(path.resolve(d)));
  return all.some((w) => [cwd, realish(cwd, cwd)].some((c) => { const from = segs(path.resolve(c, native(w))); return trees.some((to) => means(from, to)); }));
}
// A folder above what is shut: 'in' is one that has little else of interest to a run (from the hidden folder down:
// .testlab, .claude), 'above' one outside the run's own folders (the home folder, say). null: not above it, or the project's
// top: the folder Claude Code keeps all its files in, which is not hidden when CLAUDE_CONFIG_DIR moved it
function parentOf(dir, protect, cwd, roots) {
  const d = low(realish(dir, cwd)); const at = d.endsWith(path.sep) ? d : d + path.sep; let found = null;
  for (const x of shutOf(protect)) { const tree = low(realish(x.tree, cwd)); if (!tree.startsWith(at)) continue; const top = x.top ? low(realish(x.top, cwd)) : null; if (top && (d === top || d.startsWith(top + path.sep))) return 'in'; if (top?.startsWith(at)) found ??= 'above'; if (tree.slice(at.length - 1).split(path.sep).slice(1, -1).some((n) => n.startsWith('.'))) found ??= 'above'; else if (tree.split(path.sep).slice(0, -1).some((n) => n.startsWith('.'))) return 'in'; }
  return found === 'above' && (roots ?? []).length && !outside(dir, roots, cwd) ? null : found;
}
const LISTS = /^(ls|dir|cd|pushd|popd|test|\[|\[\[|mkdir|stat|du|echo|printf|pwd|dirname|basename|realpath|readlink|file|tree|git|for|export|set-location|get-location|test-path)$/;
const WALKS = /^(rg|ag|ack|tar|zip|7z|rsync|ditto|cpio|robocopy|xcopy|scp)$/;
// a program that goes through a folder's files, or copies a folder over it
function walks(name, words, line) {
  const flag = (re) => words.some((w) => re.test(w)); if (WALKS.test(name)) return true;
  if (/^([ef]?grep|cp|diff)$/.test(name)) return flag(/^-[a-z]*[ra]/i) || flag(/^--(recursive|archive|dereference-recursive)/);
  if (name === 'find') return flag(/^-(exec|execdir|ok|okdir|delete|fprint\w*)$/) || /\bxargs\b|\bcat\b|\bwhile\b|-files0-from/.test(line);
  return /^(copy-item|cpi|copy|move-item|get-childitem|gci|select-string|sls)$/.test(name) && (flag(/^-r/i) || /\bget-content\b|\bgc\b|\bselect-string\b/i.test(line));
}
const RUNS = /^(sh|bash|zsh|dash|ksh|source|\.|node|bun|deno|tsx|ts-node|python3?|ruby|perl|pwsh|powershell)$/; const SHELLS = /\.(sh|bash|zsh|command|ps1)$|^[^.]*$/;
const named = (text, protect, cwd) => { const c = low(text.replace(/\\+/g, '/').replace(/["']/g, '')); return /(?<![\w-])jira-requests\/|\/jira-requests(?![\w-])|\btlp_/.test(c) || low(text.replace(/["'\\]/g, '')).includes('/jira-requests')
  || shutOf(protect).some((x) => { const name = low(path.basename(x.tree).replace(/\.jsonl$/, '')); return [x.tree, realish(x.tree, cwd)].some((d) => c.includes(low(d.replace(/\\/g, '/')))) || (/^[a-f0-9]{8}(-|$)/.test(name) && c.includes(name)); }); };
// What a command does with what is shut: null, 'named' or 'parent'. since: when the run began; a script written after that is read too
function touches(command, protect, cwd, { roots = null, since = 0 } = {}, depth = 0) {
  if (!shutOf(protect).length || depth > 3) return null; if (inShut('.', protect, cwd)) return 'named'; const home = require('node:os').homedir();
  let line = String(command ?? ''); if (named(line, protect, cwd)) return 'named';
  line = line.replace(/\$(HOME\b|\{HOME\}|env:USERPROFILE\b|env:HOME\b)/gi, () => home); const top = shutOf(protect).find((x) => x.top)?.top; if (top) line = line.replace(/\$(CLAUDE_CONFIG_DIR\b|\{CLAUDE_CONFIG_DIR\}|env:CLAUDE_CONFIG_DIR\b)/gi, () => top); const vars = new Map();
  for (const m of line.matchAll(/(?:^|[\s;&(])\$?([A-Za-z_]\w*)\s?=\s?("[^"$`]*"|'[^']*'|[^\s;&|)$`"']+)/g)) vars.set(m[1], m[2].replace(/^["']|["']$/g, ''));
  for (let i = 0; i < 3 && vars.size; i += 1) line = line.replace(/\$\{(\w+)\}|\$(\w+)/g, (all, a, b) => vars.get(a ?? b) ?? all); if (named(line, protect, cwd)) return 'named';
  let out = null; const say = (x) => { if (x === 'named' || !out) out = x; };
  for (const text of line.includes('\\') ? [line, line.replace(/\\+(?=[\w.-])/g, '/')] : [line]) {
    let at = cwd;
    for (const all of commandsIn(text)) {
      let i = 0; while (i < all.length && (/^[A-Za-z_]\w*=/.test(all[i]) || /^(do|then|else|if|while|until|sudo|env|time|nohup|exec|command|xargs|!|\{)$/.test(all[i]))) i += 1; const words = all.slice(i); if (!words.length) continue;
      const name = programOf(words[0]); const args = words.slice(1).flatMap((w) => (/^-/.test(w) ? (w.includes('=') ? [w.slice(w.indexOf('=') + 1)] : []) : [w])).slice(0, 300).map((w) => w.replace(/^~(?=[\\/]|$)/, () => home));
      if (/^(cd|pushd|set-location|sl)$/.test(name)) { const to = args[0] ?? home; if (/[*?[{]/.test(to) && mayMean(to, protect, at)) return 'named'; at = path.resolve(at, native(to)); if (inShut('.', protect, at)) return 'named'; continue; }
      const goes = walks(name, words, text);
      for (const w of args) {
        if (!w || w.length > 2000) continue; if (/\s/.test(w)) { if (LINE.has(name)) { const x = touches(w, protect, at, { roots, since }, depth + 1); if (x) say(x); } if (!w.includes('/')) continue; }
        if (/[*?[{]/.test(w)) { if (mayMean(w, protect, at)) return 'named'; continue; }
        if (inShut(w, protect, at)) return 'named'; const p = parentOf(w, protect, at, roots); if (p === 'in' ? !LISTS.test(name) && (name !== 'find' || goes) : p === 'above' && goes) say('parent');
      }
      if (goes && !args.some((w) => /[\\/]/.test(w)) && parentOf('.', protect, at, roots)) say('parent');
      const file = RUNS.test(name) ? args.find((w) => /\.\w+$|\//.test(w)) : /[\\/]/.test(words[0]) ? words[0] : null;
      if (file) { let body = null; try { const f = path.resolve(at, native(file)); const st = fs.statSync(f); if (st.isFile() && st.size < 1e6 && Math.max(st.mtimeMs, st.ctimeMs) >= since) body = textOf(fs.readFileSync(f)); } catch { /* none */ } if (body != null && !body.includes('\0')) { if (named(body, protect, at)) return 'named'; if (SHELLS.test(path.basename(file))) { const x = touches(body, protect, at, { roots, since }, depth + 1); if (x) say(x); } } }
    }
  }
  return out;
}

// What the hook answers for one tool call: {} lets Claude Code decide as it would; a decision overrides it.
function decide(input, { roots = null, protect = null, made = null } = {}) {
  const tool = input?.tool_name; const t = input?.tool_input ?? {};
  const say = (permissionDecision, permissionDecisionReason) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason } });
  const command = commandOf(input); const sent = command == null ? null : publishing(command, tool); if (sent) return say('deny', sent === 'hidden' ? HIDDEN_REFUSED : PUBLISH_REFUSED);
  if (shutOf(protect).length) {
    const cwd = native(input?.cwd) || process.cwd();
    if (command != null) { const x = touches(command, protect, cwd, { roots, since: made?.since ?? 0 }); if (x) return say('deny', SHUT[x]); }
    if (/^(Read|Glob|Grep)$/.test(tool ?? '')) {
      const places = placesOf(tool, t) ?? []; if (places.some(({ at, rest }) => inShut(at, protect, cwd) || (rest.length && mayMean([at, ...rest].join('/'), protect, cwd)))) return say('deny', SHUT.named);
      if (tool === 'Grep' && (places.length ? places : [{ at: '.' }]).some(({ at }) => parentOf(at, protect, cwd, roots))) return say('deny', SHUT.parent);
    }
  }
  if (/^(Write|Edit|MultiEdit|NotebookEdit)$/.test(tool ?? '')) { const where = native(t.file_path ?? t.notebook_path ?? null); if (where && own(where, protect, native(input?.cwd) || process.cwd())) return say('deny', PROTECTED); }
  if (roots && /^(Read|Glob|Grep)$/.test(tool ?? '')) {
    const cwd = native(input?.cwd) || process.cwd();
    const places = placesOf(tool, t);
    if (!places || places.some(({ at, rest }) => outside(at, roots, cwd) && !its(at, made, { cwd, tool, rest, sessionId: input?.session_id, protect }))) return say('ask', 'Outside the ticket\'s folders');
  }
  return {};
}

// One line of a shell's env file. Single quotes keep every character as it is; a quote inside stands in double quotes between
// two such parts, never behind a backslash: Claude Code reads this file itself for its PowerShell commands, and one line it
// does not know (its hooks reference: "Persisted variables in PowerShell commands") keeps every value from them. A name
// that is not a plain variable name or a value with a line break is left out (never half-written).
function exportLine(name, value) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(name)) || typeof value !== 'string' || /[\r\n\0]/.test(value)) return null;
  return `export ${name}='${value.replace(/'/g, `'"'"'`)}'`;
}
// SessionStart: Claude Code names a file (CLAUDE_ENV_FILE) whose lines its later Bash commands start with. The run's
// secrets go there and nowhere else; the file Test Lab left them in is removed here, the moment it was read.
// place.sh: the run's own adb and the mark on what it starts (run-place.js). Never on Windows, where a line that is no
// plain NAME='value' would keep the whole file from Claude Code's PowerShell commands.
// What did not get there is told to the session (what is printed here is) by name, and to Test Lab in handed.json when that
// was none of its values. (Test Lab knows of a value no variable can hold, null in the file, before the start.)
// A continued session has the lines of its earlier starts: Claude Code keeps one file per hook in a folder of the session and
// runs them all before each command. So a name is taken out everywhere there before it is written anew, and one that is held
// back now is unset besides: gone.json (Test Lab's list of names, there at every continue) and given.json (the names of earlier starts, never a value).
// Only Test Lab's names are unset: another one (a property named PATH, deleted since) may be the system's own. On Windows an
// unset line would keep the whole file from PowerShell, so there the line is only gone.
const lineName = (l) => /^(?:export ([A-Za-z_][A-Za-z0-9_]*)='.*'|unset ([A-Za-z_][A-Za-z0-9_]*))\r?$/.exec(l);
function takeOut(file, names) {
  const t = fs.readFileSync(file, 'utf8'); const l = t.split('\n'); const left = l.filter((x) => { const m = lineName(x); return !m || !names.has(m[1] ?? m[2]); });
  if (left.length !== l.length) fs.writeFileSync(file, left.join('\n'));
}
function handEnv(dir, envFile, session = null) {
  if (envFile && process.platform !== 'win32') { let place = null; try { place = fs.readFileSync(path.join(dir, 'place.sh'), 'utf8'); } catch { /* none: a run without phones */ } if (place) fs.appendFileSync(envFile, place); }
  const file = path.join(dir, 'secrets.json');
  const namesIn = (f) => { try { const l = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); return Array.isArray(l) ? l.filter((n) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(String(n))) : []; } catch { return null; } };
  let j = null; try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* nothing is handed over */ }
  const out = namesIn('gone.json'); if (!j && !out) return { ok: false, why: 'none' }; // (no start of Test Lab's: Claude Code runs this also in the middle of a session, when it makes its conversation shorter)
  const given = namesIn('given.json') ?? []; const gone = [...new Set([...out ?? [], ...given])].filter((n) => !exportLine(n, j?.[n]));
  for (const f of [file, path.join(dir, 'gone.json')]) try { fs.rmSync(f, { force: true }); } catch { /* Test Lab removes it too */ }
  const tell = (missing) => { if (missing.length) process.stdout.write(`These environment variables could not be set in this session: ${missing.join(', ')}. What needs one of them is blocked; say so by its name.\n`); };
  if (!envFile) { const missing = Object.keys(j ?? {}); fs.writeFileSync(path.join(dir, 'handed.json'), JSON.stringify({ missing })); tell(missing); return { ok: false, why: 'no env file' }; }
  const lines = Object.entries(j ?? {}).map(([k, v]) => exportLine(k, v)).filter(Boolean); const now = Object.keys(j ?? {}).filter((k) => exportLine(k, j[k]));
  const own = path.dirname(envFile); let beside = []; if (session && path.basename(own) === session) try { beside = fs.readdirSync(own).filter((f) => /-hook-.*\.sh$/.test(f)).map((f) => path.join(own, f)); } catch { /* its own file alone */ }
  const stuck = []; for (const f of new Set([envFile, ...beside])) try { takeOut(f, new Set([...now, ...gone])); } catch (err) { if (err.code !== 'ENOENT') stuck.push(f); }
  const off = gone.length ? process.platform !== 'win32' ? gone.filter((n) => out?.includes(n)).map((n) => `unset ${n}`) : stuck.length ? gone.map((n) => `export ${n}=''`) : [] : []; // (what could not be taken out is at least empty)
  if (lines.length || off.length) fs.appendFileSync(envFile, `${[...lines, ...off].join('\n')}\n`);
  if (now.length || given.length) fs.writeFileSync(path.join(dir, 'given.json'), JSON.stringify([...new Set([...now, ...given])]), { mode: 0o600 });
  if (stuck.length && gone.length) fs.writeFileSync(path.join(dir, 'handed.json'), JSON.stringify({ missing: [], kept: gone }));
  tell(Object.entries(j ?? {}).filter(([k, v]) => !exportLine(k, v)).map(([k]) => k));
  const slashed = process.platform === 'win32' ? Object.entries(j ?? {}).filter(([k, v]) => exportLine(k, v) && /[\\/]/.test(v)).map(([k]) => k) : [];
  if (slashed.length) process.stdout.write(`These environment variables are set for the Bash tool only, a PowerShell tool would not have them: ${slashed.join(', ')}. Use Bash for what needs them; powershell started from Bash has them too.\n`);
  return { ok: true, count: lines.length };
}

// Which session this is, for Test Lab: Claude Code may answer a start too late, or while Test Lab is closed. The first one
// after a start counts (Test Lab removes the file before each).
let whoIs; const who = () => { if (whoIs === undefined) try { const id = JSON.parse(readStdin()).session_id; whoIs = /^[a-f0-9-]{36}$/.test(id) ? id : null; } catch { whoIs = null; } return whoIs; };
function sayWho(dir) { const id = who(); if (id) fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify({ sessionId: id, at: Date.now() }), { flag: 'wx' }); }

function readStdin() { try { return fs.readFileSync(0, 'utf8'); } catch { return ''; } }

// The run's rules (hook.json), or null when they cannot be read. A moment's patience: Windows refuses a file that is just
// being put in its place, and an earlier Test Lab wrote it where it stands.
function rulesOf(dir) {
  for (let i = 0; i < 5; i += 1) {
    try { const j = JSON.parse(fs.readFileSync(path.join(dir, 'hook.json'), 'utf8')); if (j && typeof j === 'object' && !Array.isArray(j) && Array.isArray(j.roots)) return j; } catch { /* once more */ }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
  }
  return null;
}
// (before the part below: run-custom.js, asked from there, takes from here which tools run commands)
module.exports = { SHELL_TOOLS, commandOf, NEVER, PUBLISH_REFUSED, publishes, decide, own, its, native, outside, realish, exportLine, handEnv, utf16, textOf };

if (require.main === module) {
  const [mode, dir] = process.argv.slice(2);
  if (mode === 'env') { try { handEnv(String(dir ?? ''), process.env.CLAUDE_ENV_FILE, who()); } catch { /* the run goes on without them and says so */ } try { sayWho(String(dir ?? '')); } catch { /* known already, or found by its job */ } process.exit(0); }
  if (mode === 'pre') {
    let input = null; try { input = JSON.parse(readStdin()); } catch { input = null; }
    const held = rulesOf(String(dir ?? ''));
    // a call the guard cannot read is not let through unseen: Bash is refused, anything else is left to Claude Code
    if (!input) { process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'Test Lab could not read this tool call' } })); process.exit(0); }
    // without its rules it cannot tell what the run may touch: nothing goes, whatever tool it is
    if (!held) { process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: "Test Lab's rules for this run could not be read, so this call is refused. Try it once more; if it is refused again, stop and report the run blocked with this reason." } })); process.exit(0); }
    let out = decide(input, { roots: held.roots ?? null, protect: held.protect ?? null, made: held.made ?? null });
    // the team made rules after this run had started without any: its settings do not name the second guard, so it is asked from here
    if (held.team === true && out.hookSpecificOutput?.permissionDecision !== 'deny') { try { const r = require('./run-custom').answer(input, String(dir)); if (r.hookSpecificOutput) out = r; } catch { out = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: "Test Lab could not check this call against the team's rules, so it is refused." } }; } }
    process.stdout.write(JSON.stringify(out));
    process.exit(0);
  }
  process.exit(2);
}
