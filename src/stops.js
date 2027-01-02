// Every `claude stop` Test Lab asks for (the coordinator in loop.js, a run in product/sessions.js), noted on disk while its
// process works: Claude Code can take half a minute, and that process goes on when Test Lab is closed. A stop that is still on
// its way would end the session that was started or continued since, so the next Test Lab has to know of it. It is not ended
// when Test Lab closes: the session would then go on, and use the plan, with nobody there.
//   asked   asks for one. When Claude Code says that the session has ended, older ones of it have nothing left to do: ended
//   settle  before a session is started, continued or restarted: waits for those on their way, as long as Test Lab waits for any
//           (LIMIT, loop.js and sessions.js), and then ends them. false: one is still there.
//           said(): called when there is one to wait for, so that the person can be told
// A process is known by its number and by when it started: the system gives a number to another program later, and that one is
// never touched. One nobody can tell about is waited for, and left alone: also one whose note cannot be read, known by the
// note's name (<session>-<number>.json). Its note stays until it is gone.
const fs = require('node:fs'); const path = require('node:path'); const { execFile, spawn } = require('node:child_process');
const WIN = process.platform === 'win32'; const LIMIT = 30000; const NEAR = 3000; // (ps tells whole seconds)
// Windows ends what a program started when that program ends, unless it was started apart from it: a stop on its way would be
// lost with Test Lab, and the session would go on. (Elsewhere it goes on by itself.) A program started apart has no console, so
// what it starts in its turn would open a window: this app's own Node goes in between, and gives it a hidden one. The number of
// that one is noted; it ends when the stop does, and takes the stop with it when it is ended.
const BETWEEN = "const e = { ...process.env }; delete e.ELECTRON_RUN_AS_NODE; const [file, ...args] = process.argv.slice(1); const c = require('node:child_process').spawn(file, args, { stdio: 'inherit', windowsHide: true, env: e }); c.on('error', (x) => { console.error(x.message); process.exit(1); }); c.on('exit', (code) => process.exit(code ?? 1));";
const apart = (file, args, opts, on = WIN) => (on ? spawn(process.execPath, ['-e', BETWEEN, '--', file, ...args], { ...opts, detached: true, windowsHide: true, env: { ...(opts.env ?? process.env), ELECTRON_RUN_AS_NODE: '1' } }) : spawn(file, args, opts));
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const lives = (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };
const ask = (file, args, env) => new Promise((r) => { execFile(file, args, { env, encoding: 'utf8', timeout: 8000, windowsHide: true }, (err, out) => r(err ? '' : String(out).trim())); });
// when a process started, in ms, or null when the system does not say
async function startOf(pid) {
  if (WIN) { const n = Number(await ask(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', `[Math]::Floor(((Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime() - [DateTime]'1970-01-01').TotalMilliseconds)`], process.env)); return n > 0 ? n : null; }
  const at = Date.parse(`${await ask('ps', ['-o', 'lstart=', '-p', String(pid)], { PATH: '/usr/bin:/bin', LC_ALL: 'C', TZ: 'UTC' })} UTC`); return at > 0 ? at : null;
}
const end = (pid, hard) => (WIN ? ask(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'], process.env) : (() => { try { process.kill(pid, hard ? 'SIGKILL' : 'SIGTERM'); } catch { /* gone */ } })());

function createStops(dir = null, { limit = LIMIT } = {}) {
  const mine = new Set(); const fileOf = (x) => path.join(dir, `${x.job}-${x.pid}.json`); const forget = (x) => { mine.delete(x.pid); try { fs.rmSync(fileOf(x), { force: true }); } catch { /* read again, and seen to be over, next time */ } try { fs.rmdirSync(dir); } catch { /* it holds another, or there is none */ } };
  const noted = (job) => { let all = []; try { all = dir ? fs.readdirSync(dir) : []; } catch { /* none yet */ } return all.map((f) => { const m = /^([a-f0-9]+)-(\d+)\.json$/.exec(f); if (m?.[1] !== job || !(Number(m[2]) > 1)) return null; const x = { job, pid: Number(m[2]) }; const file = path.join(dir, f);
    try { const { from, to } = JSON.parse(fs.readFileSync(file, 'utf8')); if (from > 0 && to >= from) return { ...x, from, to }; } catch { /* damaged */ } let from = Date.now(); try { from = fs.statSync(file).mtimeMs; } catch { /* it is gone by now, or cannot be looked at */ } return { ...x, from, to: null }; }).filter(Boolean); };
  // 'yes', 'no' (it is over, or its number is another program's now), or 'unsure'
  const still = async (x) => { if (!lives(x.pid)) return 'no'; if (mine.has(x.pid)) return 'yes'; if (x.to === null) return 'unsure'; const at = await startOf(x.pid); if (at === null) return lives(x.pid) ? 'unsure' : 'no'; return at >= x.from - NEAR && at <= x.to + NEAR ? 'yes' : 'no'; };
  async function over(x, waits, said) {
    if (await still(x) === 'no') { forget(x); return true; }
    if (waits) { const till = Math.min(x.from, Date.now()) + limit; if (Date.now() < till) said?.(); while (lives(x.pid) && Date.now() < till) await wait(100); }
    for (const hard of [false, true]) { const is = await still(x); if (is !== 'yes') break; await end(x.pid, hard); for (let i = 0; i < 20 && lives(x.pid); i += 1) await wait(100); }
    const is = await still(x); if (is === 'yes') return false; if (is === 'no') forget(x); return true;
  }
  return {
    // run(born): starts the process and gives its answer; born is told the process
    async asked(job, run) {
      const from = Date.now();
      const r = await run((child) => { if (!dir || !child.pid) return; const { pid } = child; mine.add(pid); try { fs.mkdirSync(dir, { recursive: true }); const f = fileOf({ job, pid }); fs.writeFileSync(`${f}.tmp`, JSON.stringify({ job, pid, from, to: Date.now() })); fs.renameSync(`${f}.tmp`, f); } catch { /* the disk is full: as before, it is known to this Test Lab only */ } child.once('exit', () => forget({ job, pid })); });
      if (r.code === 0) for (const x of noted(job)) if (!mine.has(x.pid)) await over(x, false);
      return r;
    },
    async settle(job, said) { let ok = true; for (const x of noted(job)) ok = await over(x, true, said) && ok; return ok; },
  };
}
module.exports = { createStops, startOf, apart };
