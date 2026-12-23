// The extra permissions a team gives its unattended runs ("allow without asking"), in Claude Code's own rule syntax.
// Only shapes Test Lab can read back are taken, so that every use can be matched and logged, and none that would open
// what the deny rules close. A rule only answers Claude Code's question; the deny rules and the guard hook still decide.
//   Bash(npm run test:*)   commands that begin like this        Bash(npm run lint)   exactly this command
//   Read/Edit/Write(tests/**)   files inside the project folder    WebFetch(domain:docs.example.com)    mcp__server__tool
const SHAPES = 'Bash(npm run test:*), Bash(npm run lint), Write(tests/**), WebFetch(domain:docs.example.com) or mcp__server__tool';

function parseRule(rule) {
  const r = String(rule ?? '').trim();
  let m = /^Bash\(([\s\S]+)\)$/.exec(r);
  if (m) { const prefix = /:\*$/.test(m[1]); return { tool: 'Bash', kind: prefix ? 'prefix' : 'exact', text: prefix ? m[1].slice(0, -2) : m[1] }; }
  m = /^(Read|Edit|Write)\(([\s\S]+)\)$/.exec(r); if (m) return { tool: m[1], kind: 'path', text: m[2] };
  m = /^WebFetch\(domain:([\s\S]+)\)$/.exec(r); if (m) return { tool: 'WebFetch', kind: 'domain', text: m[1].toLowerCase() };
  if (/^mcp__[A-Za-z0-9-]+(_[A-Za-z0-9-]+)*__[A-Za-z0-9_-]+$/.test(r)) return { tool: r, kind: 'tool', text: r };
  return null;
}

const base = (w) => String(w).split(/[\\/]/).at(-1).toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '');
// programs that run whatever they are given, so allowing one allows everything
const RUNS_ANYTHING = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'cmd', 'powershell', 'pwsh', 'env', 'sudo', 'su', 'doas', 'xargs', 'eval', 'exec', 'source', '.', 'command', 'builtin', 'nohup', 'time', 'timeout', 'nice', 'watch', 'parallel', 'ssh', 'docker', 'podman', 'kubectl', 'osascript', 'open', 'start', 'awk', 'sed', 'find', 'make']);
// programs that write, move or delete at any path they are given
const WRITES_ANYWHERE = new Set(['rm', 'rmdir', 'mv', 'cp', 'tee', 'dd', 'ln', 'install', 'rsync', 'scp', 'sftp', 'tar', 'unzip', 'truncate', 'chmod', 'chown', 'touch', 'mkdir', 'del', 'move', 'copy', 'xcopy', 'robocopy', 'mklink']);
const INTERPRETERS = new Set(['node', 'python', 'python3', 'ruby', 'perl', 'php', 'deno', 'bun', 'tsx', 'ts-node', 'java']);
const RUNNERS = new Set(['npx', 'bunx', 'pnpx', 'uvx']);
const PACKAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun', 'cargo', 'gem', 'twine', 'poetry', 'dotnet', 'mvn', 'gradle']);
// what a run may never do, as the words a command begins with
const NEVER_WORDS = [['git', 'push'], ['git', 'send-email'], ['git', 'request-pull'], ['git', 'remote'], ['git', 'config'], ...['npm', 'pnpm', 'yarn', 'bun', 'cargo', 'poetry'].flatMap((p) => [[p, 'publish'], [p, 'unpublish'], [p, 'dist-tag'], [p, 'deprecate']]), ['npm', 'exec'], ['npm', 'x'], ['pnpm', 'dlx'], ['pnpm', 'exec'], ['yarn', 'dlx'], ['yarn', 'npm'], ['gem', 'push'], ['twine', 'upload'], ['dotnet', 'nuget'], ['mvn', 'deploy']];

function commandProblem(p) {
  const text = p.text; const words = text.trim().split(/\s+/).filter(Boolean); const first = base(words[0] ?? '');
  if (!words.length || words[0] === '*') return 'would allow every command';
  if (/[;&|<>(){}$`\\\n\r"'!#~]/.test(text)) return 'holds a sign a shell reads (such as | ; > $ or quotes). A rule names one plain command';
  if (text.includes('*')) return 'has a * in it. Put :* at the end for "commands that begin like this"';
  if (/=/.test(words[0])) return 'begins with a variable setting, which hides the real command';
  if (first === 'gh' || first === 'hub' || first === 'glab') return 'would allow writes to GitHub or GitLab. Runs never do that themselves; use the publish list instead';
  if (RUNS_ANYTHING.has(first)) return `would allow everything ${first} can start`;
  if (first === 'curl' || first === 'wget') {
    if (p.kind === 'prefix') return `would let a run send anything anywhere, or fetch a script and run it, with ${first}. Allow the one exact command instead`;
    if (words.slice(1).some((w) => /^(-[a-zA-Z]*[oOTdFXKJ]|--(output|remote-name|upload-file|data|form|request|config|post|body|method|directory-prefix|input-file))/.test(w)) || (first === 'wget' && !words.includes('--spider'))) return `writes a file or sends data with ${first}. Only a plain ${first === 'wget' ? '"wget --spider <address>"' : '"curl <address>"'} can be allowed`;
  }
  if (WRITES_ANYWHERE.has(first)) {
    if (p.kind === 'prefix') return `would let ${first} change files outside the project folder. Allow the one exact command instead`;
    if (words.slice(1).some((w) => !w.startsWith('-') && outOfProject(w))) return 'changes files outside the project folder';
  }
  const second = (words[1] ?? '').toLowerCase();
  if (INTERPRETERS.has(first) && (!second || second.startsWith('-'))) return `would allow any program written for ${first}. Name the script: Bash(${first} scripts/seed.js:*)`;
  if (INTERPRETERS.has(first) && first !== 'bun' && outOfProject(words[1])) return 'runs a script outside the project folder';
  if (RUNNERS.has(first) && (!second || second.startsWith('-'))) return `would download and run any package with ${first}. Name the package: Bash(${first} playwright test:*)`;
  if ((first === 'git' || PACKAGERS.has(first)) && (!second || second.startsWith('-'))) return `would also allow ${first === 'git' ? 'git push' : `${first} publish`}. Name what it may do: Bash(${first === 'git' ? 'git log' : `${first} run test`}:*)`;
  const said = [first, ...words.slice(1).map((w) => w.toLowerCase())].join(' ');
  for (const n of NEVER_WORDS) { const no = n.join(' '); if (said === no || said.startsWith(`${no} `) || no.startsWith(said)) return `would allow "${no}", which runs may never do`; }
  return null;
}
// a path that is not plainly inside the folder the session works in
function outOfProject(p) { const v = String(p).replace(/\\/g, '/'); return /^(\/|~|[A-Za-z]:)/.test(v) || v.split('/').includes('..'); }

// Why a rule is refused, or null. Each answer names the rule and what it would open.
function allowProblem(rule) {
  const r = String(rule ?? '').trim(); if (!r) return 'Allow without asking: give the rule';
  const no = (why) => `"${r}" is not taken: it ${why}`;
  if (/^(Bash|Read|Edit|Write|WebFetch|\*|mcp__\*?)$/.test(r) || /^\w+\(\*{0,2}\)$/.test(r) || /^Bash\(:?\*\)$/.test(r)) return no(`allows everything ${/^mcp|\*$/.test(r) ? 'of that kind' : `${r.replace(/\(.*$/, '')} can do`}. Say what exactly, such as ${SHAPES}`);
  if (/bypass|dangerously/i.test(r)) return no('switches the questions off altogether');
  const p = parseRule(r); if (!p) return no(`is not a rule Test Lab can read. It takes ${SHAPES}`);
  if (p.tool === 'Bash') { const why = commandProblem(p); return why ? no(why) : null; }
  if (p.kind === 'path') {
    if (outOfProject(p.text)) return no('reaches outside the project folder. Give a path from that folder, such as tests/**');
    if (/[{}!\\]/.test(p.text)) return no('has a sign in its path that Test Lab does not read. Use plain names, * and **');
    if (/(^|\/)(\.git|\.claude|\.testlab|\.husky|\.env[^/]*|\.mcp\.json)(\/|$)/i.test(p.text)) return no('reaches files that steer Claude Code, git or Test Lab itself, or hold secrets');
    return null;
  }
  if (p.kind === 'domain') return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(p.text) ? null : no('does not name one host. Write it as WebFetch(domain:docs.example.com)');
  if (/push|publish|release|merge|pull_?request|issue|comment|transition|deploy|send|delete/i.test(p.text.split('__').slice(2).join('__'))) return no('writes to an outside service, by its name. Runs never publish themselves');
  return null;
}

module.exports = { parseRule, allowProblem, outOfProject };
