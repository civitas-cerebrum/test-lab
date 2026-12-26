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

(async () => {
  let failed = 0;
  for (const { id, name, fn } of parts) { try { await fn(); console.log(`ok   ${id}: ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${id}: ${name}\n${err.stack}`); } }
  console.log(failed ? `${failed} of ${parts.length} Windows checks failed` : `all ${parts.length} Windows checks passed`); process.exit(failed ? 1 : 0);
})();
