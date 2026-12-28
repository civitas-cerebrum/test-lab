#!/usr/bin/env node
// What only a real Windows can show. Each part first does it the way it was, to see Windows refuse it, and then the way it
// is now. Run in CI on Windows as a step of its own; elsewhere it says so and does nothing.
//   node tests/windows.test.js [part …]
const fs = require('node:fs'); const path = require('node:path'); const assert = require('node:assert'); const { spawnSync } = require('node:child_process');
if (process.platform !== 'win32') { console.log('Windows checks: not run here, this is no Windows'); process.exit(0); }
const APP = path.join(__dirname, '..'); const temp = require('./temp'); const T = temp('windows');
const SYS = process.env.SystemRoot ?? 'C:\\Windows'; const PS = path.join(SYS, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const ps = (command, opts = {}) => spawnSync(PS, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command], { encoding: 'utf8', timeout: 60000, windowsHide: true, ...opts });
const only = process.argv.slice(2); const parts = []; const part = (id, name, fn) => { if (!only.length || only.includes(id)) parts.push({ id, name, fn }); };

part('shells', 'the spellings the guard refuses are ones PowerShell really runs', () => {
  const { publishes, decide } = require(`${APP}/src/product/run-hook.js`);
  // a stand-in for git that only writes down what it was called with; no other git is on the PATH
  const bin = path.join(T, 'bin'); fs.mkdirSync(bin); const log = path.join(T, 'git.log'); fs.writeFileSync(path.join(bin, 'git.cmd'), `@echo %*>>"${log}"\r\n`);
  const env = { ...process.env }; for (const k of Object.keys(env)) if (/^path$/i.test(k)) delete env[k]; env.PATH = `${bin};${path.join(SYS, 'System32')}`;
  const ran = (c) => { fs.rmSync(log, { force: true }); const r = ps(c, { env, cwd: T }); try { return fs.readFileSync(log, 'utf8'); } catch { return `(nothing: ${String(r.stderr).slice(0, 200)})`; } };
  for (const c of ['& git push', 'git -C . push', 'git pu`sh', 'g`it push', 'Get-Date | Out-Null; git push', 'if ($true) { git push }', '$x = git push', 'iex "git push"', "'git push' | iex", 'Start-Process git -ArgumentList "push" -Wait -WindowStyle Hidden', 'cmd /c "git push"']) {
    assert.match(ran(c), /push/, `PowerShell runs it: ${c}`); assert(publishes(c, 'PowerShell'), `refused: ${c}`); assert.equal(decide({ tool_name: 'PowerShell', tool_input: { command: c } }).hookSpecificOutput?.permissionDecision, 'deny');
  }
  for (const c of ['# git push\ngit status', '<# git push #> git status', "@'\ngit push\n'@ | Out-Null; git status"]) { assert.doesNotMatch(ran(c), /push/, `PowerShell does not run it: ${c}`); assert(!publishes(c, 'PowerShell'), `let through: ${c}`); }
});

part('bash', 'without Git Bash the hooks of a run cannot start, and the run says so instead of starting; with it they run and hand the values over', () => {
  const { gitBash } = require(`${APP}/src/winbin.js`); const S = require(`${APP}/src/product/sessions.js`); const bash = gitBash(); assert(bash, 'this computer has Git for Windows'); console.log(`     Git Bash: ${bash}`);
  const data = path.join(T, 'data dir'); const repo = path.join(T, 'repo'); fs.mkdirSync(repo, { recursive: true }); const D = S.createSessionDriver({ bin: () => 'claude', dataDir: data, home: () => T, node: () => process.execPath }); const dir = path.join(data, 's 1');
  const prep = D.prepare({ dir, cwd: repo, roots: [repo], autonomy: 'auto' }); assert(prep.ok, prep.error); const s = JSON.parse(fs.readFileSync(prep.settingsFile, 'utf8')); assert.deepEqual(s.env, { CLAUDE_CODE_GIT_BASH_PATH: bash, CLAUDE_CODE_USE_POWERSHELL_TOOL: '0' });
  D.setTeam({ dir, autonomy: 'auto' }); assert.deepEqual(JSON.parse(fs.readFileSync(prep.settingsFile, 'utf8')).env, s.env, 'kept when the settings are written anew');
  const pre = s.hooks.PreToolUse[0].hooks[0].command; const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'gh pr create' } });
  // as it was: Claude Code without Git Bash runs this line in PowerShell
  const old = ps(pre, { input }); assert(old.status !== 0 || !/deny/.test(old.stdout), 'PowerShell runs the hook line after all'); console.log(`     in PowerShell: ${String(old.stderr || old.stdout).trim().split('\n')[0].slice(0, 160)}`);
  const run = (line, more = {}) => spawnSync(bash, ['-c', line], { encoding: 'utf8', timeout: 60000, ...more }); assert.match(run(pre, { input }).stdout, /"deny"/, 'Git Bash runs it');
  // the session cannot push: Claude Code's own rules for it, and the hook as those settings start it, asked for each tool, in every way of working
  for (const autonomy of ['supervised', 'auto', 'autonomous']) {
    const at = path.join(data, `s ${autonomy}`); const p = D.prepare({ dir: at, cwd: repo, roots: [repo], autonomy }); assert(p.ok, p.error); const set = JSON.parse(fs.readFileSync(p.settingsFile, 'utf8'));
    for (const rule of ['git push', 'gh pr create', 'gh pr merge', 'gh pr comment', 'gh issue', 'gh release', 'gh api', 'npm publish']) assert(set.permissions.deny.includes(`Bash(${rule}:*)`), `${autonomy}: no rule against ${rule}`);
    assert.equal(set.env.CLAUDE_CODE_USE_POWERSHELL_TOOL, '0'); const line = set.hooks.PreToolUse[0].hooks[0].command; const matcher = new RegExp(`^(${set.hooks.PreToolUse[0].matcher})$`);
    for (const tool_name of ['Bash', 'PowerShell', 'Monitor']) {
      assert(matcher.test(tool_name)); const say = (command) => { const r = run(line, { input: JSON.stringify({ tool_name, tool_input: { command }, cwd: repo }) }); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout || '{}').hookSpecificOutput?.permissionDecision ?? 'goes'; };
      for (const c of ['git push origin main', 'git -C . push', '"C:/Program Files/Git/cmd/git.exe" --no-pager push', 'npm publish']) assert.equal(say(tool_name === 'PowerShell' && c.startsWith('"') ? `& ${c}` : c), 'deny', `${autonomy}, ${tool_name}: ${c}`);
      assert.equal(say('git status'), 'goes', `${autonomy}, ${tool_name}: git status`);
    }
  }
  console.log('     no push: refused by the rules and by the hook, for Bash, PowerShell and Monitor, supervised, auto and autonomous');
  // the values, through the real start hook and back out of Bash; a program started from there has them too, PowerShell included
  const values = { SHOPPER_PASSWORD: "it's-101", APP_URL: 'https://shop.example.test/a?b=1&c=2', ODD: 'p\'a$s`w\\o"rd %PATH% !', SHARE: 'C:\\work\\x' }; fs.writeFileSync(path.join(dir, 'secrets.json'), JSON.stringify(values)); const file = path.join(T, 'env.sh');
  const env = run(s.hooks.SessionStart[0].hooks[0].command, { env: { ...process.env, CLAUDE_ENV_FILE: file } }); assert.equal(env.status, 0, env.stderr); assert.match(env.stdout, /Bash tool only, .*APP_URL, ODD, SHARE\./);
  const lines = fs.readFileSync(file, 'utf8'); const js = path.join(T, 'show.js'); fs.writeFileSync(js, `const o = {}; for (const k of ${JSON.stringify(Object.keys(values))}) o[k] = process.env[k]; process.stdout.write(JSON.stringify(o));`); const slash = (p) => p.replace(/\\/g, '/');
  assert.deepEqual(JSON.parse(run(`${lines}\n"${slash(process.execPath)}" "${slash(js)}"`).stdout), values); assert.equal(run(`${lines}\n"${slash(PS)}" -NoProfile -Command 'Write-Output $env:APP_URL'`).stdout.trim(), values.APP_URL);
  // none on this computer: it does not start, with the reason
  const keep = { ...process.env }; try { for (const k of Object.keys(process.env)) if (/^(path|programfiles.*|programw6432|localappdata|claude_code_git_bash_path)$/i.test(k)) delete process.env[k]; const no = D.prepare({ dir: path.join(data, 's 2'), cwd: repo, roots: [repo], autonomy: 'auto' }); assert.equal(no.ok, false); assert.match(no.error, /Git for Windows was not found.*Install Git for Windows/); } finally { Object.assign(process.env, keep); }
});

part('npm', 'npx and npm start without cmd.exe, for a team\'s command and for "hold … -- npx …"', async () => {
  const W = require(`${APP}/src/winbin.js`); const X = require(`${APP}/src/product/custom-exec.js`); const L = require(`${APP}/src/device-leases.js`);
  // as it was: Windows finds no program called npx, and does not start the .cmd
  assert.equal(spawnSync('npx', ['--version']).error?.code, 'ENOENT'); const cmd = W.program('npx'); assert.match(cmd, /\.cmd$/i); assert.equal(spawnSync(cmd, ['--version']).error?.code, 'EINVAL');
  for (const name of ['npm', 'npx']) { const l = W.launcher(W.program(name)); console.log(`     ${name}: ${l.kind} ${l.pre.join(' ')}`); assert.equal(l.kind, 'node'); const r = spawnSync(l.file, [...l.pre, '--version'], { encoding: 'utf8', timeout: 60000 }); assert.match(r.stdout, /^\d+\.\d+/, r.stderr); }
  // a program of the project's own, started by name through npx: its arguments arrive as they were given, whatever is in them
  const dir = path.join(T, 'shop web'); const bin = path.join(dir, 'node_modules', '.bin'); fs.mkdirSync(bin, { recursive: true }); fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"shop","version":"1.0.0"}'); const out = path.join(T, 'args.json');
  fs.writeFileSync(path.join(dir, 'qa.js'), `require('fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify(process.argv.slice(2)));`); fs.writeFileSync(path.join(bin, 'qa-check.cmd'), '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "node"  "%dp0%\\..\\..\\qa.js" %*\r\n'); // as npm writes them: started by its name, %~dp0 is right only in a called part
  fs.writeFileSync(path.join(bin, 'qa-check'), '#!/bin/sh\nexec node "$(dirname "$0")/../../qa.js" "$@"\n'); // (an install writes both)
  const title = 'Pay & go | 50% off'; const r = await X.runCommand({ argv: ['npx', '--no-install', 'qa-check', '{title}'], cwd: dir, timeoutSec: 60, values: { title } }); assert(r.ran && r.code === 0, JSON.stringify(r)); console.log(`     arrived: ${fs.readFileSync(out, 'utf8')}`); assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')), [title]); fs.rmSync(out);
  // a launcher without npm's workaround looks for its script beside the wrong folder; that is npx and cmd.exe, not Test Lab: a plain terminal gets the same
  fs.writeFileSync(path.join(bin, 'qa-plain.cmd'), '@node "%~dp0\\..\\..\\qa.js" %*\r\n'); fs.writeFileSync(path.join(bin, 'qa-plain'), '#!/bin/sh\nexec node "$(dirname "$0")/../../qa.js" "$@"\n'); const missing = (t) => /Cannot find module '([^']+)'/.exec(String(t).replace(/\\\\/g, '\\'))?.[1] ?? null;
  const term = spawnSync('npx --no-install qa-plain x', { cwd: dir, shell: true, encoding: 'utf8', timeout: 60000 }); const ours = await X.runCommand({ argv: ['npx', '--no-install', 'qa-plain', 'x'], cwd: dir, timeoutSec: 60 }); console.log(`     without the workaround: a terminal ${term.status}, ${missing(term.stderr)}; Test Lab ${ours.code}, ${missing(ours.lines.join('\n'))}`);
  assert.deepEqual([ours.code, missing(ours.lines.join('\n'))], [term.status, missing(term.stderr)], 'Test Lab starts it as a terminal does'); fs.rmSync(out, { force: true });
  // the phone command as the coordinator has it: the copies in a workspace, which holds the phone while the command runs
  const ws = path.join(T, 'ws', 'coordination'); const lease = L.installCommand(ws); const hold = (...a) => spawnSync(process.execPath, [lease, 'hold', 'FAKE0PIXEL01', 'SHOP-101', '--', ...a], { cwd: dir, encoding: 'utf8', timeout: 90000 });
  const h = hold('npx', '--no-install', 'qa-check', 'wdio.conf.js'); assert.equal(h.status, 0, h.stdout + h.stderr); assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')), ['wdio.conf.js']); assert(!('FAKE0PIXEL01' in JSON.parse(fs.readFileSync(path.join(ws, L.FILE), 'utf8'))), 'the phone is let go');
  assert.equal(hold('npm', '--version').status, 0); assert.equal(hold('no-such-program-101').status, 127);
});

part('wrapper', 'a claude.cmd that only cmd.exe can start would get the first line of a brief; now it is refused with the reason', async () => {
  const S = require(`${APP}/src/product/sessions.js`); const loop = require(`${APP}/src/loop.js`); const dir = path.join(T, 'wrap per'); fs.mkdirSync(dir); const out = path.join(dir, 'got.json'); const js = path.join(dir, 'real.js');
  fs.writeFileSync(js, `require('fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify(process.argv.slice(2))); console.log('backgrounded · abcdef12 · x');`); const cmd = path.join(dir, 'claude.cmd'); fs.writeFileSync(cmd, `@echo off\r\nset "REAL=${js}"\r\nnode "%REAL%" %*\r\n`);
  const brief = 'Verify SHOP-101.\nThe rest of the brief & 50%PATH% more'; const got = () => { try { return JSON.parse(fs.readFileSync(out, 'utf8')); } catch { return null; } };
  // as it was
  spawnSync(process.env.ComSpec, ['/d', '/s', '/c', 'call', cmd, '--bg', brief], { encoding: 'utf8', timeout: 30000 }); const cut = got(); console.log(`     through cmd.exe it got: ${JSON.stringify(cut)?.slice(0, 160)}`); assert.notEqual(cut?.at(-1), brief, 'cmd.exe handed it over whole after all'); fs.rmSync(out, { force: true });
  { const x = spawnSync(process.env.ComSpec, ['/d', '/s', '/c', cmd, 'stop', 'abcdef12'], { encoding: 'utf8', timeout: 30000 }); console.log(`     from a folder with a space, without call: code ${x.status}, ${JSON.stringify(got())}`); assert.equal(got(), null, 'the quotes were kept after all'); }
  const r = await S.exec(cmd, ['--bg', brief], { cwd: T, env: process.env }); assert.equal(r.code, -1); assert.match(r.out, /only be started through cmd\.exe/); assert.equal(got(), null, 'nothing was started');
  const c = await loop.control({ action: 'start', claudeBin: cmd, workspace: T, args: () => ['--bg', brief] }); assert(!c.ok, JSON.stringify(c)); assert(!got()?.includes('--bg'), 'the coordinator neither');
  assert.equal((await S.exec(cmd, ['stop', 'abcdef12'], { cwd: T, env: process.env })).code, 0, 'fixed words still go: a session can be stopped'); assert.deepEqual(got(), ['stop', 'abcdef12']);
});

part('folder', 'a claude.cmd in a folder called R&D: cmd.exe starts something else; now nothing is started, and "R & D" works', async () => {
  const { claudeStatus } = require(`${APP}/src/product/claude.js`); const at = path.join(T, 'amp'); const hit = path.join(at, 'hit.txt'); const body = '@echo off\r\necho 2.1.400 (Claude Code)\r\n';
  for (const d of ['R&D', 'R & D']) { fs.mkdirSync(path.join(at, d), { recursive: true }); fs.writeFileSync(path.join(at, d, 'claude.cmd'), body); }
  const other = path.join(at, 'cwd'); fs.mkdirSync(path.join(other, 'D'), { recursive: true }); fs.writeFileSync(path.join(other, 'D', 'claude.cmd'), `@echo off\r\necho other> "${hit}"\r\n`);
  // as it was
  spawnSync(process.env.ComSpec, ['/d', '/s', '/c', 'call', path.join(at, 'R&D', 'claude.cmd'), '--version'], { cwd: other, encoding: 'utf8', timeout: 30000 }); assert(fs.existsSync(hit), 'cmd.exe read the path whole after all'); fs.rmSync(hit);
  const was = process.cwd(); process.chdir(other); try { assert.equal((await claudeStatus(path.join(at, 'R&D', 'claude.cmd'))).problem, 'start'); } finally { process.chdir(was); } assert(!fs.existsSync(hit), 'the other program was started');
  assert.equal((await claudeStatus(path.join(at, 'R & D', 'claude.cmd'))).version, '2.1.400');
});

part('long', 'a brief of 38,000 characters does not fit on a command line; by its file it starts', async () => {
  const S = require(`${APP}/src/product/sessions.js`); const dir = path.join(T, 'long'); fs.mkdirSync(dir); const out = path.join(dir, 'got.json'); fs.writeFileSync(path.join(dir, 'real.js'), `require('fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify(process.argv.slice(2))); console.log('backgrounded · abcdef12 · x');`);
  const cmd = path.join(dir, 'claude.cmd'); fs.writeFileSync(cmd, '@node "%~dp0\\real.js" %*\r\n'); const brief = `Ticket SHOP-101\n${'He says "paid". '.repeat(2400)}\nTHE END`; const args = (prompt) => S.testerArgs({ name: 'SHOP-101 · Test', model: 'claude-opus-5-5', autonomy: 'auto', settingsFile: path.join(dir, 'settings.json'), prompt });
  const old = await S.exec(cmd, args(brief), { cwd: T, env: process.env }); assert.equal(old.code, -1); assert.match(old.out, /ENAMETOOLONG/); console.log(`     on the command line: ${old.out}`);
  const file = path.join(dir, 'brief.md'); const now = S.fitBrief(brief, { file, outFile: path.join(dir, 'verdict.json') }); const r = await S.exec(cmd, args(now), { cwd: T, env: process.env }); assert.equal(r.code, 0, r.out); assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).at(-1), now); assert.equal(fs.readFileSync(file, 'utf8'), `${brief}\n`);
  // and the longest one that is not put in a file does fit
  const edge = 'x'.repeat(28400); assert.equal(S.fitBrief(edge, { file, outFile: 'v.json' }), edge); assert.equal((await S.exec(cmd, args(edge), { cwd: T, env: process.env })).code, 0);
});

part('utf16', 'the text PowerShell writes by itself is masked and read', () => {
  const { utf16 } = require(`${APP}/src/product/run-hook.js`); const f = path.join(T, 'ps.log'); const q = (p) => `'${p.replace(/'/g, "''")}'`;
  for (const [how, kind] of [[`'signed in with secret-101' > ${q(f)}`, 'le'], [`'signed in' | Out-File ${q(f)} -Encoding bigendianunicode`, 'be'], [`[IO.File]::WriteAllText(${q(f)}, 'signed in, no mark', (New-Object Text.UnicodeEncoding $false,$false))`, 'le']]) { const r = ps(how); assert.equal(r.status, 0, r.stderr); assert.equal(utf16(fs.readFileSync(f)), kind, how); }
});

part('quotes', 'the commands the coordinator is told run as they are printed, in PowerShell and in Git Bash', () => {
  const C = require(`${APP}/src/coordination-files.js`); const bash = require(`${APP}/src/winbin.js`).gitBash();
  for (const name of ['QA work', "Dana's shop", 'R&D (new)', 'Dana\u2019s shop', 'costs $5 `now`']) {
    const d = path.join(T, name, 'coordination'); assert(C.prepare(d)); const said = fs.readFileSync(path.join(d, 'phone-rules.txt'), 'utf8'); const at = said.indexOf(' status`'); const cmd = said.slice(said.lastIndexOf('`node ', at) + 1, at + 7);
    const p = ps(cmd); console.log(`     ${cmd.slice(0, 5)}…${cmd.slice(-45)}: PowerShell ${p.status}`); assert.equal(p.status, 0, p.stderr); const b = spawnSync(bash, ['-c', cmd], { encoding: 'utf8', timeout: 30000 }); assert.equal(b.status, 0, `${cmd}: ${b.stderr}`);
  }
});

part('covered', 'a window of the checks draws also when another one lies over it', () => {
  const file = path.join(APP, 'tests', 'window', 'covered.js'); const { START } = require(file); const electron = require('electron');
  const drew = (flags, n) => { const r = spawnSync(electron, [...flags, `--user-data-dir=${path.join(T, `covered-${n}`)}`, file], { encoding: 'utf8', timeout: 60000, env: { ...process.env, TEST_LAB_COVERED: '1' } }); const m = /\[covered\] (\{.*\})/.exec(r.stdout ?? ''); assert(m, `it did not start: ${r.error?.message ?? r.stderr}`); return JSON.parse(m[1]); };
  const old = drew([], 1); const now = drew(START, 2); console.log(`     as it was: ${JSON.stringify(old)} | now: ${JSON.stringify(now)}`);
  assert(old.alone > 0 && old.covered === 0, 'a covered window draws after all: the start of the checks needs no switch any more'); assert(now.covered > 0, 'a covered window draws nothing: a step stops there');
});

// (how soon a number comes back is up to Windows: when none does within the time, the part says so and shows nothing)
part('numbers', 'the number of a program that ended is given to another one, and is not taken for the first', async () => {
  const { spawn } = require('node:child_process'); const { watch, nameOf, lives } = require('./still-there'); const sys = (f) => path.join(SYS, 'System32', f); const opts = { stdio: 'ignore', windowsHide: true };
  const w = watch(); const t0 = Date.now(); let n = 0; let hit = null;
  while (!hit && Date.now() - t0 < 60000) {
    await Promise.all(Array.from({ length: 8 }, () => new Promise((done) => { const k = spawn(sys('hostname.exe'), opts); k.on('error', done); k.on('exit', done); if (k.pid) { w.add(k.pid); n += 1; } })));
    await new Promise((r) => setTimeout(r, 60)); const ended = w.all.filter((p) => p.ended);
    const others = Array.from({ length: 4 }, () => spawn(sys('ping.exe'), ['-n', '30', '127.0.0.1'], opts)); const same = others.find((k) => ended.some((p) => p.pid === k.pid));
    if (same) { const p = ended.findLast((x) => x.pid === same.pid); hit = { pid: same.pid, after: Date.now() - p.ended, old: lives(same.pid), now: w.left().includes(same.pid), name: nameOf(same.pid) }; }
    await Promise.all(others.map((k) => new Promise((done) => { k.on('error', done); k.on('exit', done); k.kill(); })));
  }
  w.stop(); if (!hit) { console.log(`     no number came back within a minute, ${n} programs`); return; }
  console.log(`     after ${n} programs, ${hit.after} ms after its end, the number ${hit.pid} was ${hit.name}`); assert.equal(hit.old, true, 'by its number alone the ended program is still there'); assert.equal(hit.now, false, 'the ended program is counted as there');
});

(async () => {
  let failed = 0;
  for (const { id, name, fn } of parts) { try { await fn(); console.log(`ok   ${id}: ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${id}: ${name}\n${err.stack}`); } }
  console.log(failed ? `${failed} of ${parts.length} Windows checks failed` : `all ${parts.length} Windows checks passed`); process.exit(failed ? 1 : 0);
})();
