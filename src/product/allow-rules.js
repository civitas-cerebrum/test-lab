// The extra permissions a team gives its unattended runs ("allow without asking"), in Claude Code's own rule syntax.
// Only shapes Test Lab can read back are taken, so that every use can be matched and logged, and none that would open
// what the deny rules close. A rule only answers Claude Code's question; the deny rules and the guard hook still decide.
//   Bash(npm run test:*)   commands that begin like this (few)  Bash(npm run lint)   exactly this command
//   Read/Edit/Write(tests/**)   files inside the project folder    WebFetch(domain:docs.example.com)    mcp__server__tool
const { codeIn, base } = require('./inline-code');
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

// A rule that ends in :* allows whatever follows, so only these beginnings are taken: a script the project itself defines
// or holds, and Playwright's own runner. Every other program can be allowed as one exact command.
const PREFIX = [/^(npm|pnpm|yarn) run [\w@][\w@.:/-]*( |$)/, /^npx playwright test( |$)/];
const PREFIX_SAID = 'npm, pnpm or yarn run <script>, npx playwright test, or a script of the project by its path, such as scripts/seed.sh';
// what a run may never do, wherever it stands in a command
const PUBLISHES = /^(push|publish|unpublish|dist-tag|deprecate|deploy|release|upload|semantic-release|release-it|np|twine)$/i;
const GIT_READS = new Set(['log', 'show', 'diff', 'status', 'blame', 'shortlog', 'describe', 'rev-parse', 'rev-list', 'ls-files', 'ls-tree', 'cat-file', 'merge-base', 'name-rev', 'diff-tree', 'count-objects', 'version']);
const GH_READS = new Set(['view', 'diff', 'checks', 'list', 'status']);
const CURL_SAFE = /^(-[sSfLIivkgq46]+|-m|--(silent|show-error|fail|location|head|include|verbose|insecure|max-time|connect-timeout|compressed|globoff|http1\.1|http2|ipv4|ipv6)|\d+)$/;
// a word that names a place outside the project, also as the value of an option (--to=/x, -C/x)
const leaves = (w) => [w, w.replace(/^--?[\w-]+=/, ''), w.replace(/^-[A-Za-z]/, '')].some((v) => outOfProject(v));

function commandProblem(p) {
  const text = p.text; const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length || words[0] === '*') return 'would allow every command';
  if (/[;&|<>(){}$`\\\n\r"'!#~]/.test(text)) return 'holds a sign a shell reads (such as | ; > $ or quotes). A rule names one plain command';
  if (/[*?[\]]/.test(text)) return 'has a wildcard in it. Put :* at the end for "commands that begin like this"';
  if (/=/.test(words[0])) return 'begins with a variable setting, which hides the real command';
  // wherever they stand, so also behind npx, env, xargs or find -exec
  for (const [i, w] of words.entries()) {
    const name = base(w); const next = (words[i + 1] ?? '').toLowerCase(); const rest = words.slice(i + 1);
    if (name === 'git' && GIT_READS.has(next) && rest.some((x) => /^(--output|--ext-diff|--textconv|-O|--open-files)/.test(x))) return `writes a file or starts a program through git ${next}`;
    if (name === 'git' && !GIT_READS.has(next)) return next ? `would allow "git ${next.startsWith('-') ? 'push' : next}", and a run never changes a repository's history, settings or remotes without a question. What only reads can be allowed, such as Bash(git log --oneline)` : 'would allow "git push", which runs may never do';
    if (['hub', 'glab'].includes(name) || (name === 'gh' && !(next === 'pr' && GH_READS.has((words[i + 2] ?? '').toLowerCase())))) return 'would allow writes to GitHub or GitLab. Runs never do that themselves; use the publish list instead';
    if (PUBLISHES.test(i ? w : name)) return i ? `would allow "${w}" with ${base(words[0])}, which runs may never do` : `would allow ${name}, which publishes; runs may never do that`;
  }
  const c = codeIn(words); const first = base(words[0]);
  if (c.code != null || ['sudo', 'su', 'doas', 'ssh'].includes(first)) return `would allow everything ${base(words[c.from ?? 0])} can start`;
  if (p.kind === 'prefix') {
    if (words.some((w) => outOfProject(w))) return 'runs a script outside the project folder';
    const own = /[/]/.test(words[0]) && words[0].replace(/^\.\//, '').split('/').every((x) => /^[\w@][\w@.+-]*$/.test(x));
    return own || PREFIX.some((r) => r.test(`${words.join(' ')} `)) ? null : `would allow more of ${first} than can be told from it. With :* it takes only ${PREFIX_SAID}. Any other command can be allowed as it is written, without :*`;
  }
  if (c.script === words.length) return `would allow any program written for ${base(words[c.from])}. Name the script, such as Bash(node scripts/seed.js)`;
  if (first === 'curl' && words.slice(1).some((w) => !CURL_SAFE.test(w) && !/^https?:\/\//.test(w))) return 'may write a file or send data with curl. Only a plain "curl <address>" can be allowed';
  if (first === 'wget' && !(words[1] === '--spider' && words.length === 3 && /^https?:\/\//.test(words[2]))) return 'writes a file or sends data with wget. Only a plain "wget --spider <address>" can be allowed';
  if (!['curl', 'wget'].includes(first) && words.some((w) => /:\/\//.test(w))) return 'fetches something and may run it. Only curl and wget can be allowed with an address';
  if (words.some((w) => !/^https?:/.test(w) && leaves(w))) return 'reaches outside the project folder';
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
    const [top, ...below] = p.text.split('/');
    if (!below.length || !/^[\w@][\w@ .+-]*$/.test(top)) return no('does not begin with the plain name of a folder of the project. Name one, such as tests/**; below it, * and ** are fine');
    if (/[^\w@ .+*?/-]/.test(p.text)) return no('has a sign in its path that Test Lab does not read. Use plain names, * and **');
    if (/(^|\/)(\.git|\.claude|\.testlab|\.husky|\.env[^/]*|\.mcp\.json)(\/|$)/i.test(p.text)) return no('reaches files that steer Claude Code, git or Test Lab itself, or hold secrets');
    return null;
  }
  if (p.kind === 'domain') return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(p.text) ? null : no('does not name one host. Write it as WebFetch(domain:docs.example.com)');
  if (/push|publish|release|merge|pull_?request|issue|comment|transition|deploy|send|delete/i.test(p.text.split('__').slice(2).join('__'))) return no('writes to an outside service, by its name. Runs never publish themselves');
  return null;
}

module.exports = { parseRule, allowProblem, outOfProject };
