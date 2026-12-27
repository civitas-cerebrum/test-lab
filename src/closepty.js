// Lets go of a terminal without ever making the app wait for it, and makes sure that its program has ended.
//
// The second is for the quit. For each terminal node-pty keeps a thread that waits for the program's end, however long
// that takes, and an app that quits waits for that thread: with one program left alive (it ignored the hang-up, or the
// computer was too busy to deliver it) Test Lab never ended, and as it runs once only, it did not start again either.
// So a program gets a moment to end by itself, and is then ended. The promise is kept once it is gone.
//
// On Windows node-pty closes a console on the app's own thread, and before Windows 11 24H2 that system call returns
// only when every program in the console has ended and all it printed has been taken over by a reader. The reader
// passes it on to this same thread, which is waiting: with a program that keeps printing the app froze for good, with
// one that takes its time to end for five seconds. So there:
//   1. the pipe they print into is closed: what is still printed has nowhere to go and holds nobody up
//   2. the console is closed, and another thread ends its programs at that moment, so the call returns at once. As
//      node-pty would: those attached to it, not what they started elsewhere, such as Claude Code's background process
//   3. one terminal after the other. node-pty's list of terminals has no lock: a program that ends takes its entry out
//      while the app may be looking one up, which crashed it. That is also why they are not ended before the call.
// The names with an underscore are node-pty's own (1.1); without them its plain kill is used. tests/closepty.test.js
// checks that they are still there.
'use strict';
const WIN = process.platform === 'win32';
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const within = (p, ms, other) => { let t; return Promise.race([Promise.resolve(p).catch(() => other), new Promise((r) => { t = setTimeout(() => r(other), ms); })]).finally(() => clearTimeout(t)); };
const end = (pid) => { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } };
const lives = (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };
const gone = async (pid, ms, alive) => { for (const t = Date.now(); pid > 0 && alive(pid);) { if (Date.now() - t > ms) return false; await sleep(25); } return true; };
// (a thread of its own: this one may be inside the system call by then)
const endSoon = (pids) => { try { new (require('node:worker_threads').Worker)("const { workerData } = require('node:worker_threads'); setTimeout(() => { for (const p of workerData) { try { process.kill(p, 'SIGKILL'); } catch { /* gone */ } } }, 20);", { eval: true, workerData: pids }).on('error', () => pids.forEach(end)); } catch { pids.forEach(end); } };

let line = Promise.resolve(); // on Windows: the one being closed, and those after it
function closePty(pty, { win = WIN, kill = end, killSoon = endSoon, listMs = 1000, graceMs = 1000, alive = lives } = {}) {
  if (pty.closingNow) return pty.closingNow;
  const agent = pty._agent; const worker = agent?._conoutSocketWorker?._worker;
  if (!win || !worker || typeof agent.kill !== 'function' || typeof agent._getConsoleProcessList !== 'function') {
    try { pty.kill(); } catch { /* gone */ }
    pty.closingNow = gone(pty.pid, graceMs, alive).then((yes) => { if (yes) return; kill(pty.pid); return gone(pty.pid, graceMs, alive); }).then(() => {}); return pty.closingNow;
  }
  const asked = within(agent._getConsoleProcessList(), listMs, []);
  // (its turn can take seconds, and Windows gives the number of a program that ended to another one: those seen ended meanwhile are left out)
  const own = asked.then((list) => new Set([...(Array.isArray(list) ? list : []), pty.pid].filter((pid) => pid > 0 && pid !== process.pid))); const over = new Set();
  let clock = null; own.then((all) => { clock = setInterval(() => { for (const pid of all) if (!alive(pid)) over.add(pid); }, 25); });
  pty.closingNow = line.then(async () => {
    const all = await own; clearInterval(clock); const pids = [...all].filter((pid) => !over.has(pid));
    agent._getConsoleProcessList = () => Promise.resolve([]); // node-pty asks once more, later: the numbers may be other programs' by then
    await within(worker.terminate(), 1000);
    killSoon(pids);
    // (a terminal that has printed nothing yet would put its kill off until it does, which is never now)
    try { if (pty._isReady === false) { pty._close(); agent.kill(); } else pty.kill(); } catch { /* gone */ }
    if (!(await gone(pty.pid, 2000, alive))) { kill(pty.pid); await gone(pty.pid, 1000, alive); }
    await sleep(50); // its entry is taken out by a thread of node-pty's right after the end
  });
  line = pty.closingNow.catch(() => {}); return pty.closingNow;
}

// node-pty throws some errors where nobody can catch them: a new size that came before the first output is applied
// with that output, when the program may have ended ("Cannot resize a pty that has already exited"), and a broken pipe
// is an event nobody listens to. Electron shows such an error in a box, and Test Lab stands still until someone clicks
// it away. The end of the program is what counts, and onExit tells it. For every terminal, right after it is opened.
function guardPty(pty) {
  const none = () => {}; const agent = pty._agent;
  try { pty.on('error', none); } catch { /* another node-pty */ }
  agent?._inSocket?.on?.('error', none);
  if (typeof agent?.resize === 'function') { const resize = agent.resize; agent.resize = function (...a) { try { return resize.apply(this, a); } catch { /* it has ended */ } }; }
  return pty;
}

// What a terminal prints, in turns. Worked on in the very event it arrived with, a session that printed faster than
// its secrets were masked left the app no moment for anything else on Windows, also the newest: the window, the buttons
// and the quit stood still for good. So what arrives is only put down there, and worked on in a turn of its own. When
// it is a lot, the terminal is held meanwhile (its program waits with printing) and the window gets a short pause to
// draw. Only then: holding it for every piece moved ordinary output about. What came last is handed over before the
// end is told, so this comes before any onExit of the caller's.
const MUCH = 16384; const BREATH_MS = 8;
function readPty(pty, take) {
  let got = ''; let timer = null; let held = false; let off = false;
  const hold = (yes) => { if (held === yes) return; held = yes; try { if (yes) pty.pause(); else pty.resume(); } catch { /* gone */ } };
  const pass = () => { clearTimeout(timer); timer = null; const x = got; got = ''; try { if (x && !off) take(x); } finally { hold(false); } };
  const data = pty.onData((d) => { if (off) return; got += d; if (got.length >= MUCH) hold(true); if (!timer) timer = setTimeout(pass, got.length < MUCH ? 0 : BREATH_MS); });
  const exit = pty.onExit(pass);
  return { dispose() { off = true; pass(); data.dispose(); exit.dispose(); } };
}
module.exports = { closePty, guardPty, readPty, lives };
