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
  // the values, through the real start hook and back out of Bash; a program started from there has them too, PowerShell included
  const values = { SHOPPER_PASSWORD: "it's-101", APP_URL: 'https://shop.example.test/a?b=1&c=2', ODD: 'p\'a$s`w\\o"rd %PATH% !', SHARE: 'C:\\work\\x' }; fs.writeFileSync(path.join(dir, 'secrets.json'), JSON.stringify(values)); const file = path.join(T, 'env.sh');
  const env = run(s.hooks.SessionStart[0].hooks[0].command, { env: { ...process.env, CLAUDE_ENV_FILE: file } }); assert.equal(env.status, 0, env.stderr); assert.match(env.stdout, /Bash tool only, .*APP_URL, ODD, SHARE\./);
  const lines = fs.readFileSync(file, 'utf8'); const js = path.join(T, 'show.js'); fs.writeFileSync(js, `const o = {}; for (const k of ${JSON.stringify(Object.keys(values))}) o[k] = process.env[k]; process.stdout.write(JSON.stringify(o));`); const slash = (p) => p.replace(/\\/g, '/');
  assert.deepEqual(JSON.parse(run(`${lines}\n"${slash(process.execPath)}" "${slash(js)}"`).stdout), values); assert.equal(run(`${lines}\n"${slash(PS)}" -NoProfile -Command 'Write-Output $env:APP_URL'`).stdout.trim(), values.APP_URL);
  // none on this computer: it does not start, with the reason
  const keep = { ...process.env }; try { for (const k of Object.keys(process.env)) if (/^(path|programfiles.*|programw6432|localappdata|claude_code_git_bash_path)$/i.test(k)) delete process.env[k]; const no = D.prepare({ dir: path.join(data, 's 2'), cwd: repo, roots: [repo], autonomy: 'auto' }); assert.equal(no.ok, false); assert.match(no.error, /Git for Windows was not found.*Install Git for Windows/); } finally { Object.assign(process.env, keep); }
});

(async () => {
  let failed = 0;
  for (const { id, name, fn } of parts) { try { await fn(); console.log(`ok   ${id}: ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${id}: ${name}\n${err.stack}`); } }
  console.log(failed ? `${failed} of ${parts.length} Windows checks failed` : `all ${parts.length} Windows checks passed`); process.exit(failed ? 1 : 0);
})();
