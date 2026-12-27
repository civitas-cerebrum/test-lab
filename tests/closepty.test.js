// Letting go of a terminal never makes the app wait (src/closepty.js). Before Windows 11 24H2 the plain way froze the
// app for good when the program in it kept printing, so CI runs this file on such a Windows too. Each real case is a
// process of its own, timed from outside: one that freezes cannot say so itself.
const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path'); const { spawn } = require('node:child_process');
const { closePty, guardPty, readPty, lives } = require('../src/closepty.js'); const WIN = process.platform === 'win32';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// a program that prints without a break and does not end when its console closes
const KID = "for (const s of ['SIGHUP','SIGINT','SIGBREAK','SIGTERM']) try { process.on(s, () => {}); } catch {} const l = ('z'.repeat(110)+'\\r\\n').repeat(200); const go = () => { while (process.stdout.write(l)); process.stdout.once('drain', go); }; go(); setInterval(() => {}, 1000);";
async function child() {
  const [when, quiet] = [process.argv[3], process.argv[4] === 'quiet']; const pty = require('node-pty');
  if (!WIN) for (const a of ['arm64', 'x64']) { try { fs.chmodSync(path.join(path.dirname(require.resolve('node-pty/package.json')), 'prebuilds', `darwin-${a}`, 'spawn-helper'), 0o755); } catch { /* another platform */ } }
  const kids = [1, 2].map(() => pty.spawn(process.execPath, ['-e', quiet ? 'setInterval(() => {}, 1000)' : KID], { cols: 120, rows: 30, cwd: __dirname, env: process.env })); let n = 0; if (when !== 'read') for (const k of kids) k.onData((d) => { n += d.length; });
  if (!['early', 'read'].includes(when)) { const t = Date.now(); while (n < (quiet ? 0 : 500_000) && Date.now() - t < 15_000) await wait(50); await wait(quiet ? 300 : 1500); }
  if (when === 'read') { // each piece takes a while, as looking up the secrets does: the clock must go on, and other work with it
    for (const k of kids) readPty(k, (d) => { n += d.length; for (const t = Date.now(); Date.now() - t < 15;); });
    let ticks = 0; let most = 0; let at = Date.now(); const c = setInterval(() => { ticks += 1; most = Math.max(most, Date.now() - at); at = Date.now(); }, 50); await wait(5000); clearInterval(c);
    const read = n; await Promise.all(kids.map((k) => closePty(k))); await wait(200); console.log(JSON.stringify({ took: 0, held: most, ticks, alive: kids.filter((k) => lives(k.pid)).length, read })); process.exit(0);
  }
  // how long this thread was held at most: a clock that should tick every 20 ms
  let held = 0; let last = Date.now(); const clock = setInterval(() => { held = Math.max(held, Date.now() - last); last = Date.now(); }, 20); const t0 = Date.now();
  await Promise.all(kids.map((k) => closePty(k))); const took = Date.now() - t0; const left = kids.filter((k) => lives(k.pid)).length; await wait(300); clearInterval(clock);
  console.log(JSON.stringify({ took, held, alive: left, read: n })); for (const k of kids) try { process.kill(k.pid, 'SIGKILL'); } catch { /* gone */ }
  process.exit(0);
}
const run = (when, how) => new Promise((done) => { const k = spawn(process.execPath, [__filename, 'child', when, how], { stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; let err = ''; k.stdout.on('data', (d) => { out += d; }); k.stderr.on('data', (d) => { err += d; });
  const dog = setTimeout(() => { k.kill('SIGKILL'); done({ frozen: true }); }, 40_000); k.on('exit', (code) => { clearTimeout(dog); try { done({ code, ...JSON.parse(out.trim().split('\n').at(-1)) }); } catch { done({ code, out, err: err.slice(-600) }); } }); });
if (process.argv[2] === 'child') child().catch((e) => { console.error(e); process.exit(1); }); else (async () => {
  { // the order on Windows, seen on a stand-in: the pipe the programs print into, then the console while another thread ends them, once, and one terminal after the other
    const seen = []; const make = (o = {}) => ({ pid: 41, _isReady: true, kill: () => seen.push('console'), _close: () => seen.push('shut'), _agent: { kill: () => seen.push('console, not ready'), _getConsoleProcessList: async () => [42, 41], _conoutSocketWorker: { _worker: { terminate: async () => { seen.push('pipe'); } } } }, ...o }); const o = { win: true, kill: (pid) => seen.push(`end ${pid}`), killSoon: (pids) => seen.push(`end soon ${pids}`), listMs: 60, graceMs: 60, alive: () => false };
    const p = make(); await Promise.all([closePty(p, o), closePty(p, o)]); assert.deepEqual(seen.splice(0), ['pipe', 'end soon 42,41', 'console']); assert.deepEqual(await p._agent._getConsoleProcessList(), [], 'node-pty asks again later: by then the numbers may be other programs');
    const q = make({ _isReady: false }); q._agent._getConsoleProcessList = () => new Promise(() => {}); await closePty(q, o); assert.deepEqual(seen.splice(0), ['pipe', 'end soon 41', 'shut', 'console, not ready'], 'no list in time, and nothing printed yet');
    { const asked = {}; const slow = { ...o, alive: (pid) => { if (pid > 2) return false; if (!(pid in asked)) return true; asked[pid] += 1; if (asked[pid] < 3) return true; if (asked[pid] === 3) seen.push(`gone ${pid}`); return false; } }; const shut = (pid) => make({ pid, kill: () => { asked[pid] = 0; seen.push('console'); } }); await Promise.all([closePty(shut(1), slow), closePty(shut(2), slow)]); assert.deepEqual(seen.splice(0).filter((x) => x !== 'pipe').map((x) => x.replace(/4[12],/g, '')), ['end soon 1', 'console', 'gone 1', 'end soon 2', 'console', 'gone 2'], 'one after the other'); }
    { // the second waits for its turn: a program of its console that ends meanwhile is not ended later by a number another program may have by then
      const there = new Set([1, 2, 41, 42]); const two = { ...o, listMs: 60, graceMs: 60, alive: (pid) => there.has(pid) }; const first = make({ pid: 1, kill: () => {} }); first._agent._getConsoleProcessList = async () => [1]; first._agent._conoutSocketWorker._worker.terminate = async () => { await wait(60); there.delete(42); await wait(80); there.add(42); there.delete(1); };
      const second = make({ pid: 41, kill: () => { there.delete(41); } }); await Promise.all([closePty(first, two), closePty(second, two)]); assert.deepEqual(seen.splice(0).filter((x) => x !== 'pipe'), ['end soon 1', 'end soon 41'], 'the number 42 is another program by then'); }
    await closePty(make(), { ...o, win: false }); assert.deepEqual(seen.splice(0), ['console'], 'elsewhere: as node-pty does it'); await closePty({ pid: 41, kill: () => seen.push('console') }, o); assert.deepEqual(seen.splice(0), ['console'], 'another node-pty: its own way');
    const lib = (f) => fs.readFileSync(path.join(path.dirname(require.resolve('node-pty/package.json')), 'lib', f), 'utf8'); for (const [f, names] of [['windowsPtyAgent.js', ['prototype._getConsoleProcessList = ', '_conoutSocketWorker', 'prototype.kill = ']], ['windowsConoutConnection.js', ['this._worker = ']], ['windowsTerminal.js', ['_isReady', '_this._agent = ']], ['terminal.js', ['prototype._close = ']]]) for (const n of names) assert(lib(f).includes(n), `node-pty changed: ${n} is not in ${f}; see src/closepty.js`);
    { let there = true; await closePty({ pid: 41, kill: () => seen.push('hang-up') }, { ...o, win: false, alive: () => there, kill: (pid) => { seen.push(`end ${pid}`); there = false; } }); assert.deepEqual(seen.splice(0), ['hang-up', 'end 41'], 'a program that ignores the hang-up is ended'); }
    console.log('p1 the order a terminal is let go in on Windows, once each, also before it printed anything; node-pty still has the parts it uses');
  }
  { // errors node-pty throws where nobody can catch them: the app would show a box and stand still behind it
    const { EventEmitter } = require('node:events'); const inp = new EventEmitter(); const out = new EventEmitter(); const agent = { _inSocket: inp, resize() { throw new Error('Cannot resize a pty that has already exited'); } }; const p = guardPty({ _agent: agent, on: (...a) => out.on(...a) });
    p._agent.resize(90, 30); inp.emit('error', new Error('write EPIPE')); out.emit('error', new Error('read EPIPE')); guardPty({ on() {} });
    const pty = require('node-pty'); const loose = []; const hear = (e) => loose.push(e.message); process.on('uncaughtException', hear);
    for (let i = 0; i < (WIN ? 40 : 5); i += 1) await new Promise((done) => /* one at a time: node-pty's list has no lock, and one that ends while another opens can spoil the opening */ { const k = guardPty(pty.spawn(process.execPath, ['-e', 'process.stdout.write("x")'], { cols: 80, rows: 30, cwd: __dirname, env: process.env })); try { k.resize(90, 30); } catch { /* the app catches this one */ } k.onExit(() => setTimeout(done, 50)); setTimeout(done, 5000).unref(); });
    process.off('uncaughtException', hear); assert.deepEqual(loose, [], 'errors nobody caught'); console.log('p3 a program that ends while a new size waits for its first output, and a broken pipe: no error that nobody catches');
  }
  { // what a terminal prints is handed over in a turn of its own: held meanwhile only when it is a lot, the last piece before the end, and let go of it runs on
    const { EventEmitter } = require('node:events'); const e = new EventEmitter(); const seen = []; const on = (name) => (f) => { e.on(name, f); return { dispose: () => e.off(name, f) }; };
    const make = () => ({ onData: on('data'), onExit: on('exit'), pause: () => seen.push('hold'), resume: () => seen.push('on') }); const sub = readPty(make(), (d) => seen.push(d)); e.emit('data', 'a'); e.emit('data', 'b'); assert.deepEqual(seen.splice(0), [], 'a piece is worked on in the turn it came in'); await wait(30); assert.deepEqual(seen.splice(0), ['ab'], 'a little is not held');
    const lot = 'x'.repeat(65536); e.emit('data', lot); assert.deepEqual(seen.splice(0), ['hold']); await wait(60); assert.deepEqual(seen.splice(0), [lot, 'on'], 'a lot is held while it is worked on');
    e.on('exit', () => seen.push('end')); e.emit('data', 'the last line'); e.emit('exit'); assert.deepEqual(seen.splice(0), ['the last line', 'end']); e.emit('data', lot); sub.dispose(); e.emit('data', 'd'); await wait(30); assert.deepEqual(seen.splice(0), ['hold', 'on'], 'let go of: nothing more is shown, and the program is not left held');
    const r = await run('read', 'loud'); assert(!r.frozen && r.code === 0 && r.held < 1000 && r.ticks > 20 && r.read > 100_000, `reading two terminals that print without a break: ${JSON.stringify(r)}`); console.log('p4 two terminals that print without a break leave the app its turns:', JSON.stringify(r));
  }
  { // the count the quit check rests on (tests/still-there.js): a number that another program got is no terminal left behind, a program that never ended is
    const { watch } = require('./still-there'); const there = new Set([1, 2, 3]); const w = watch({ alive: (pid) => there.has(pid), everyMs: 5 }); for (const pid of there) w.add(pid); assert.deepEqual(w.left(), [1, 2, 3]);
    there.delete(1); await wait(40); there.add(1); assert.deepEqual([w.left(), w.givenAway()], [[2, 3], [1]], 'seen ended between two questions, then its number given to another program'); w.add(1); assert.deepEqual(w.left(), [2, 3, 1], 'a later terminal of ours that got the number counts'); there.clear(); assert.deepEqual(w.left(), []); w.stop();
    console.log('p5 a terminal that ended is not counted again when another program gets its number');
  }
  for (const [when, how] of [...Array(Number(process.env.TEST_LAB_ROUNDS) || 2).fill([['late', 'loud'], ['early', 'loud']]).flat(), ['late', 'quiet'], ['early', 'quiet']]) { const r = await run(when, how); assert(!r.frozen && r.code === 0 && r.held < 1500 && r.took < 6000 && !r.alive, `letting go of two terminals (${when}, ${how}): ${JSON.stringify(r)}`); console.log(`p2 two terminals let go of (${when}, ${how}):`, JSON.stringify(r)); }
  console.log(`all terminal checks passed (${require('node:os').release()})`); process.exit(0);
})().catch((e) => { console.error('FAILED', e.stack ?? e); process.exit(1); });
