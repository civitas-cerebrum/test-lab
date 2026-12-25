// Where a command line holds program code: `node -e …`, `python3 -Ic …`, `env sh -ce …`, `cmd /s/c …`, `powershell -Comm …`.
// Asked for two things: a value from Jira must never become part of such code (custom.js), and a rule that allows it
// allows everything (allow-rules.js). It reads the options the way each program does, shortened and joined ones too.
const base = (w) => String(w ?? '').split(/[\\/]/).at(-1).toLowerCase().replace(/\.(exe|cmd|bat|ps1|com)$/, '');
// each kind of program: `code`, an option that is followed by (or holds) code; `takes`, options whose value is the next word
const KINDS = [
  [/^(sh|bash|rbash|zsh|dash|ksh|mksh|fish|ash|csh|tcsh)$/, { code: (a) => /^[-+][a-z]*c/i.test(a) || /^--(c|co|com|comm|comma|comman|command)(=|$)/.test(a), takes: /^([-+][a-z]*o|--rcfile|--init-file)$/i }],
  [/^cmd$/, { code: (a) => /^\/.*[ckr]/i.test(a), takes: null, option: (a) => a.startsWith('/') }],
  [/^(powershell|pwsh)$/, { code: (a) => { const n = /^[-/–—]{1,2}(\w+)/.exec(a)?.[1].toLowerCase(); return !!n && (['command', 'encodedcommand', 'commandwithargs'].some((x) => x.startsWith(n)) || n === 'ec' || n === 'cwa'); }, takes: /^[-/–—](ex\w*|ep|w\w*|v\w*|i\w*f\w*|of|ou\w*|if|config\w*|psc\w*)$/i, option: (a) => /^[-/–—]/.test(a), file: /^[-/–—]{1,2}(f|fi|fil|file)$/i }],
  [/^(g|m|n)?awk$|^g?sed$/, { code: (a) => !a.startsWith('-') || /^(-e|--expression|--source)/.test(a), takes: /^-[vF]$/, file: /^(-f|--file)$/ }],
  [/^(node|nodejs|bun|tsx|ts-node|electron)[\d.]*$/, { code: (a) => /^-[a-z]*[ep]/i.test(a) || /^--(eval|print)\b/.test(a), takes: /^(-r|-C|--require|--import|--loader|--experimental-loader|--conditions|--preload|--env-file|-P|--project)$/ }],
  [/^deno$/, { code: (a) => a === 'eval' || a === 'repl', takes: null, skip: /^(run|test|serve)$/ }],
  [/^(python|pythonw|pypy|py)[\d.]*$/, { code: (a) => /^-[a-z]*c/i.test(a), takes: /^-[a-z]*[WX]$/ }],
  [/^(perl|ruby|julia|elixir|groovy|osascript|rscript|r|lua|luajit|raku)[\d.]*$/, { code: (a) => /^-[^-]*e/i.test(a) || /^--(eval|print|expression)\b/i.test(a), takes: /^(-I|-r|-l|-L)$/ }],
  [/^php[\d.]*$/, { code: (a) => /^-[a-z]*[rbe]/i.test(a) || /^--(run|process-begin|process-code|process-end)\b/.test(a), takes: /^-[cd]$/ }],
];
const kindOf = (w) => KINDS.find(([re]) => re.test(base(w)))?.[1] ?? null;
// programs that start another one given to them
const STARTS = new Set(['env', 'sudo', 'doas', 'nohup', 'time', 'timeout', 'gtimeout', 'nice', 'ionice', 'xargs', 'command', 'exec', 'builtin', 'setsid', 'stdbuf', 'caffeinate', 'arch', 'chroot', 'flock', 'busybox', 'find', 'gfind', 'fd', 'entr', 'npx', 'bunx', 'pnpx', 'uvx', 'npm', 'pnpm', 'yarn', 'uv', 'pipx', 'poetry', 'pipenv', 'docker', 'podman', 'kubectl', 'wsl', 'start', 'open', 'strace', 'script', 'expect', 'unshare', 'systemd-run']);
// programs that hand their words to a shell, here or elsewhere
const SHELL_LINE = new Set(['ssh', 'su', 'eval', 'watch', 'parallel', 'source', 'iex', 'invoke-expression']);

// { code: index } where code stands (it and all after it), { script: index } for the file an interpreter reads first,
// `from` the interpreter's own place; {} when the line starts no interpreter this file knows.
function codeIn(argv) {
  let j = 0;
  for (;;) {
    const name = base(argv[j]); if (j >= argv.length) return {};
    if (SHELL_LINE.has(name) || (!j && name === '.')) return { from: j, code: j + 1 };
    const k = kindOf(argv[j]);
    if (k) {
      const option = k.option ?? ((a) => /^[-+]/.test(a));
      for (let i = j + 1; i < argv.length; i += 1) {
        const a = argv[i]; if (k.file?.test(a)) return { from: j, script: i + 1 }; if (k.code(a)) return { from: j, code: i };
        if (k.takes?.test(a)) { i += 1; continue; }
        if (option(a) || k.skip?.test(a)) continue;
        return name === 'powershell' || name === 'cmd' ? { from: j, code: i } : { from: j, script: i }; // (these two read a plain word as a command)
      }
      return { from: j, script: argv.length };
    }
    if (!STARTS.has(name)) return {};
    const split = argv.findIndex((a, i) => i > j && name === 'env' && (/^-[a-z0-9]*S/.test(a) || /^--split/.test(a))); if (split > 0) return { from: j, code: split };
    const next = argv.findIndex((a, i) => i > j && (kindOf(a) || STARTS.has(base(a)) || SHELL_LINE.has(base(a)))); // whatever stands before it: the starter's own options
    if (next < 0) { const p = argv.findIndex((a, i) => i > j && !/^-/.test(a) && !/^\w+=/.test(a) && !/^\d+[a-z]?$/.test(a)); return p < 0 ? {} : { from: j, program: p }; }
    j = next;
  }
}
module.exports = { codeIn, base, STARTS };
