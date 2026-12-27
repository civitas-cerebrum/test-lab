// The device lease: one holder per phone, whoever asks and whenever they ask. Real processes race for it here. Everything
// is in throwaway folders with invented phones; no adb. Run: npm test (or: node tests/leases.test.js)
const assert = require('node:assert'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { spawn } = require('node:child_process');
const MODULE = path.join(__dirname, '..', 'src', 'device-leases.js');
const P = 'FAKE0PIXEL01';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// a racer: `node leases.test.js racer <dir> <log> <holder> <rounds>` takes the phone, checks nobody else is on it, lets go
if (process.argv[2] === 'racer') {
  const L = require(MODULE); const [, , , dir, log, holder, rounds] = process.argv;
  (async () => {
    let got = 0; let tries = 0; const end = Date.now() + 150_000; // (a slow Windows runner needs 40 s for all of it)
    while (got < Number(rounds)) {
      if (Date.now() > end) { fs.appendFileSync(log, `STARVED ${holder} ${got}\n`); process.exit(1); }
      tries += 1; const r = await L.take(dir, P, { holder, ticket: 'SHOP-1' });
      if (!r.ok) { await wait(1 + Math.random() * 6); continue; }
      const inside = path.join(dir, 'inside');
      try { fs.writeFileSync(inside, holder, { flag: 'wx' }); } catch { fs.appendFileSync(log, `TWO ${holder} beside ${(() => { try { return fs.readFileSync(inside, 'utf8'); } catch { return '?'; } })()}\n`); process.exit(1); }
      await wait(Math.random() * 3); const b = await L.beat(dir, P, { holder }); if (!b.ok) fs.appendFileSync(log, `LOST ${holder} ${b.why}\n`);
      fs.rmSync(inside); got += 1; fs.appendFileSync(log, `ok ${holder}\n`);
      const x = await L.release(dir, P, { holder }); if (!x.ok) fs.appendFileSync(log, `KEPT ${holder} ${x.why}\n`);
    }
    process.exit(0);
  })();
  return;
}
// one that dies while it holds the lock file: `… crasher <dir>`
if (process.argv[2] === 'crasher') { const L = require(MODULE); L.lockForTest(process.argv[3]); process.kill(process.pid, 'SIGKILL'); return; }

const L = require(MODULE);
const temp = require('./temp.js'); const T = fs.realpathSync(temp('t')); let n = 0;
const fresh = () => { const d = path.join(T, `d${++n}`); fs.mkdirSync(d); return d; };
const file = (d) => path.join(d, 'device-leases.json'); const lock = (d) => path.join(d, 'device-leases.json.lock');
const disk = (d) => JSON.parse(fs.readFileSync(file(d), 'utf8'));
const run = (args, o = {}) => new Promise((resolve) => { const c = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], ...o }); let out = ''; c.stdout.on('data', (x) => { out += x; }); c.stderr.on('data', (x) => { out += x; }); c.on('exit', (code, signal) => resolve({ code, signal, out })); if (o.child) o.child(c); });
const old = (min) => new Date(Date.now() - min * 60e3).toISOString();

(async () => {
  { // L1 the format, and who may do what
    const d = fresh(); const r = await L.take(d, P, { holder: 'SHOP-101-abc', ticket: 'SHOP-101' }); assert(r.ok, JSON.stringify(r));
    const e = disk(d)[P]; assert.deepEqual(Object.keys(disk(d)), [P], 'keyed by udid, nothing else in the file'); assert.deepEqual(Object.keys(e), ['holder', 'ticket', 'since', 'heartbeat']); assert.equal(e.holder, 'SHOP-101-abc'); assert.equal(e.ticket, 'SHOP-101'); assert(Date.now() - Date.parse(e.since) < 5000 && e.since === e.heartbeat);
    const c = await L.take(d, P, { holder: 'coordinator', ticket: 'SHOP-9' }); assert(!c.ok && c.why === 'held' && c.lease.holder === 'SHOP-101-abc'); assert.match(c.text, new RegExp(`${P}.*in use.*SHOP-101`));
    assert.equal((await L.beat(d, P, { holder: 'coordinator' })).why, 'not-yours'); assert.equal((await L.release(d, P, { holder: 'coordinator' })).why, 'not-yours'); assert.equal(disk(d)[P].holder, 'SHOP-101-abc', 'only the holder refreshes or releases');
    await wait(5); assert((await L.beat(d, P, { holder: 'SHOP-101-abc' })).ok); assert.equal(disk(d)[P].since, e.since); assert(disk(d)[P].heartbeat > e.heartbeat);
    assert((await L.take(d, 'OTHER', { holder: 'coordinator', ticket: null })).ok, 'another phone is free'); assert((await L.release(d, P, { holder: 'SHOP-101-abc' })).ok); assert.deepEqual(Object.keys(disk(d)), ['OTHER']);
    assert((await L.release(d, P, { holder: 'SHOP-101-abc' })).ok, 'releasing twice is fine'); assert.equal((await L.beat(d, P, { holder: 'SHOP-101-abc' })).why, 'gone'); assert(!fs.existsSync(lock(d)), 'no lock file is left');
    console.log('L1 one holder per phone; only the holder refreshes or releases; the file is keyed by udid');
  }
  { // L2 ten minutes without a heartbeat, and a clock that is wrong
    const d = fresh(); const put = (hb, o = {}) => fs.writeFileSync(file(d), JSON.stringify({ [P]: { holder: 'coordinator', ticket: 'SHOP-9', since: old(60), heartbeat: hb, ...o }, OTHER: { holder: 'x', ticket: null, since: old(1), heartbeat: old(1), more: 'kept' } }));
    put(old(9.9)); assert.equal((await L.take(d, P, { holder: 'r', ticket: 'S-1' })).why, 'held'); put(old(10.1)); assert((await L.take(d, P, { holder: 'r', ticket: 'S-1' })).ok, 'expired'); assert.equal(disk(d).OTHER.more, 'kept', "another phone's entry is left as it was");
    assert.equal((await L.beat(d, P, { holder: 'coordinator' })).why, 'not-yours', 'one that slept past its lease does not take it back');
    put(old(30)); assert((await L.beat(d, P, { holder: 'coordinator' })).ok, 'late, but nobody took it: still its own');
    put(new Date(Date.now() + 3600e3).toISOString()); { const r = await L.take(d, P, { holder: 'r', ticket: 'S-1' }); assert(!r.ok && r.why === 'unreadable', 'a heartbeat from the future is not trusted either way'); assert.match(r.text, /clock was set back/); }
    { // … and does not hold the phone for ever: the same one, ten minutes after it was first seen, is a dead holder's; one that lives writes a new one
      const e = disk(d)[P]; assert.equal(e.ahead.heartbeat, e.heartbeat); assert.equal(e.holder, 'coordinator'); const age = (min, x = {}) => fs.writeFileSync(file(d), JSON.stringify({ [P]: { ...e, ...x, ahead: { ...e.ahead, at: old(min) } } }));
      age(9.5); assert.equal((await L.take(d, P, { holder: 'r', ticket: 'S-1' })).why, 'unreadable'); assert(Date.now() - Date.parse(disk(d)[P].ahead.at) > 9 * 60e3, 'the first time counts'); assert(!L.look(d, P, 'r').free);
      age(10.1, { heartbeat: new Date(Date.now() + 1800e3).toISOString() }); assert.equal((await L.take(d, P, { holder: 'r', ticket: 'S-1' })).why, 'unreadable', 'another heartbeat since: it lives');
      age(10.1); assert((await L.beat(d, P, { holder: 'coordinator' })).ok); assert.equal((await L.take(d, P, { holder: 'r', ticket: 'S-1' })).why, 'held', 'its next heartbeat is a right one'); age(10.1); assert(L.look(d, P, 'r').free); assert((await L.take(d, P, { holder: 'r', ticket: 'S-1' })).ok); assert.equal(disk(d)[P].ahead, undefined);
      put(new Date(Date.now() + 3600e3).toISOString()); assert(!L.look(d, P).free); assert(disk(d)[P].ahead, 'a look notes it too: a run that waits in the queue only looks'); put(old(1), { heartbeat: new Date(Date.now() + 3600e3).toISOString() }); assert((await L.release(d, P, { holder: 'coordinator' })).ok); put(new Date(Date.now() + 3600e3).toISOString()); }
    console.log('L2 a lease ends after 10 minutes without a heartbeat, never before');
  }
  { // L3 a file nobody can read right: busy, said so, and left alone
    const d = fresh(); for (const bad of ['', '{', '[]', 'null', '"x"', '7', '{"FAKE0PIXEL01": tru']) { fs.writeFileSync(file(d), bad); for (const fn of [() => L.take(d, P, { holder: 'r', ticket: 'S-1' }), () => L.beat(d, P, { holder: 'r' }), () => L.release(d, P, { holder: 'r' })]) { const r = await fn(); assert(!r.ok && r.why === 'unreadable', `${bad}: ${JSON.stringify(r)}`); assert.match(r.text, /device-leases\.json/); } assert.equal(fs.readFileSync(file(d), 'utf8'), bad, 'never overwritten'); }
    for (const e of [null, 'coordinator', {}, { holder: '' }, { holder: 'c' }, { holder: 'c', heartbeat: 'soon' }, { holder: 7, heartbeat: old(1) }]) { fs.writeFileSync(file(d), JSON.stringify({ [P]: e })); const r = await L.take(d, P, { holder: 'r', ticket: 'S-1' }); assert(!r.ok && r.why === 'unreadable', JSON.stringify(e)); assert((await L.take(d, 'OTHER', { holder: 'r', ticket: 'S-1' })).ok, 'a broken entry holds only its own phone'); assert.deepEqual(disk(d)[P], e); }
    if (process.platform !== 'win32' && process.getuid?.() !== 0) { fs.writeFileSync(file(d), '{}'); fs.chmodSync(file(d), 0); assert.equal((await L.take(d, P, { holder: 'r', ticket: 'S-1' })).why, 'unreadable'); fs.chmodSync(file(d), 0o600); }
    fs.rmSync(file(d)); fs.mkdirSync(file(d)); assert.equal((await L.take(d, P, { holder: 'r', ticket: 'S-1' })).why, 'unreadable');
    console.log('L3 an unreadable file or entry is a busy phone, said so, never overwritten');
  }
  { // L4 a lock file left by a crash
    const d = fresh(); const c = await run([__filename, 'crasher', d]); assert.equal(c.signal ?? 'SIGKILL', 'SIGKILL'); assert(fs.existsSync(lock(d)), 'the crash left the lock file'); const t = Date.now(); assert((await L.take(d, P, { holder: 'r', ticket: 'S-1' })).ok, 'a dead process does not hold the lock'); assert(Date.now() - t < 2000); assert.deepEqual(fs.readdirSync(d), ['device-leases.json']);
    // one written by hand, without a process: young it counts, old it does not
    const e = fresh(); fs.writeFileSync(lock(e), ''); assert.equal((await L.take(e, P, { holder: 'r', ticket: 'S-1' }, { waitMs: 100 })).why, 'locked'); const x = new Date(Date.now() - 31_000); fs.utimesSync(lock(e), x, x); assert((await L.take(e, P, { holder: 'r', ticket: 'S-1' })).ok);
    // broken after a crash of the one that was breaking it
    const f = fresh(); fs.writeFileSync(lock(f), ''); fs.utimesSync(lock(f), x, x); const claim = L.claimForTest(f); fs.mkdirSync(claim); assert.equal((await L.take(f, P, { holder: 'r', ticket: 'S-1' }, { waitMs: 100 })).why, 'locked', 'somebody is breaking it'); fs.utimesSync(claim, x, x); assert((await L.take(f, P, { holder: 'r', ticket: 'S-1' })).ok, 'and died doing so');
    // a breaker that was held up: the leftover it had judged is gone, and a new lock stands in its place
    const g = fresh(); fs.writeFileSync(lock(g), ''); fs.utimesSync(lock(g), x, x); const judged = L.idForTest(g); fs.rmSync(lock(g)); const tok = L.lockForTest(g); L.breakForTest(g, judged); assert(tok && fs.existsSync(lock(g)), 'the new lock was removed as if it were the old one');
    console.log('L4 a lock file left by a crash is broken: at once when its process is gone, else after 30 seconds');
  }
  { // L5 processes racing, from a stale lock and an expired lease, with some that die holding the lock
    const d = fresh(); const log = path.join(T, 'race.log'); fs.writeFileSync(log, ''); fs.writeFileSync(file(d), JSON.stringify({ [P]: { holder: 'gone', ticket: null, since: old(60), heartbeat: old(11) } })); fs.writeFileSync(lock(d), ''); const x = new Date(Date.now() - 60_000); fs.utimesSync(lock(d), x, x);
    const N = 12; const R = 25; let over = false; const crashes = (async () => { let k = 0; while (!over && k < 15) { k += 1; await run([__filename, 'crasher', d]); await wait(40); } return k; })();
    const all = await Promise.all(Array.from({ length: N }, (_, i) => run([__filename, 'racer', d, log, i ? `SHOP-${i}-run` : 'coordinator', String(R)]))); over = true; const k = await crashes;
    const lines = fs.readFileSync(log, 'utf8').trim().split('\n'); const bad = lines.filter((l) => !l.startsWith('ok ')); assert.deepEqual(bad, [], `${bad.slice(0, 20).join(' | ')} after ${lines.length} lines ${all.map((r) => r.out).join('')}`); assert.equal(lines.length, N * R); assert.deepEqual(disk(d), {});
    console.log(`L5 ${N} processes took one phone ${N * R} times, ${k} others died holding the lock: never two at once`);
  }
  { // L6 many processes finding the same stale lock at the same moment, again and again
    for (let i = 0; i < 6; i += 1) { const d = fresh(); const log = path.join(T, `stale${i}.log`); fs.writeFileSync(log, ''); fs.writeFileSync(lock(d), ''); const x = new Date(Date.now() - 60_000); fs.utimesSync(lock(d), x, x); await Promise.all(Array.from({ length: 10 }, (_, j) => run([__filename, 'racer', d, log, `r${j}`, '2']))); const lines = fs.readFileSync(log, 'utf8').trim().split('\n'); assert(lines.length === 20 && lines.every((l) => l.startsWith('ok ')), lines.filter((l) => !l.startsWith('ok ')).join()); }
    console.log('L6 ten processes at one stale lock, six times: it is broken once, never under a new holder');
  }
  { // L7 the coordinator's command: the same code, copied beside the file, from any folder, also in an ES-module project
    const ws = fresh(); fs.writeFileSync(path.join(ws, 'package.json'), '{"type":"module"}'); const d = path.join(ws, '.testlab', 'coordination'); fs.mkdirSync(d, { recursive: true }); assert.equal(L.installCommand(d), path.join(d, 'device-lease.cjs')); const cmd = path.join(d, 'device-lease.cjs');
    const cli = (...a) => run([cmd, ...a], { cwd: os.tmpdir() });
    let r = await cli('take', P, 'SHOP-9'); assert.equal(r.code, 0, r.out); assert.match(disk(d)[P].holder, /^coordinator:\w{6,}$/); const tok = disk(d)[P].holder.split(':')[1]; assert(r.out.includes(`release ${P} ${tok}`) && r.out.includes(`beat ${P} ${tok}`), `it says how to go on: ${r.out}`); assert.equal(disk(d)[P].ticket, 'SHOP-9'); const t = await L.take(d, P, { holder: 'SHOP-1-r', ticket: 'SHOP-1' }); assert.equal(t.why, 'held'); assert.match(t.text, /QA coordinator/);
    r = await cli('beat', P, tok); assert.equal(r.code, 0, r.out); r = await cli('status'); assert(r.out.includes(P) && /in use by the QA coordinator \(SHOP-9\)/.test(r.out) && !r.out.includes(tok), r.out); r = await cli('release', P, tok); assert.equal(r.code, 0, r.out); assert.deepEqual(disk(d), {});
    await L.take(d, P, { holder: 'SHOP-1-r', ticket: 'SHOP-1' }); r = await cli('take', P, 'SHOP-9'); assert.equal(r.code, 1); assert.match(r.out, /SHOP-1/); r = await cli('release', P); assert.equal(r.code, 1); assert.equal(disk(d)[P].holder, 'SHOP-1-r', 'the command cannot let go of a run\'s phone'); r = await cli('hold', P, 'SHOP-9', '--', process.execPath, '-e', 'console.log("RAN")'); assert(r.code !== 0 && !/RAN/.test(r.out), 'the command after hold does not start without the phone'); await L.release(d, P, { holder: 'SHOP-1-r' });
    r = await cli('hold', P, 'SHOP-9', '--', process.execPath, '-e', `console.log(JSON.parse(require("fs").readFileSync(${JSON.stringify(file(d))}, "utf8")).${P}.holder); process.exit(7)`); assert.equal(r.code, 7, 'its own exit code'); assert(/^coordinator:\w+$/m.test(r.out), r.out); assert.deepEqual(disk(d), {}, 'and lets go after it');
    if (process.platform !== 'win32') { let kid; const p = run([cmd, 'hold', P, 'SHOP-9', '--', process.execPath, '-e', 'setTimeout(() => {}, 60000)'], { child: (c) => { kid = c; } }); for (let i = 0; i < 200 && !fs.readFileSync(file(d), 'utf8').includes(P); i += 1) await wait(20); kid.kill('SIGTERM'); await p; assert.deepEqual(disk(d), {}, 'stopped: the phone is let go'); }
    r = await cli('take'); assert.equal(r.code, 2); fs.writeFileSync(cmd, 'changed'); L.installCommand(d); assert.equal((await cli('status')).code, 0, 'put right when somebody changed it');
    // racing the app with the command
    const got = await Promise.all([...Array.from({ length: 6 }, () => cli('take', P, 'SHOP-9').then((x) => (x.code === 0 ? `coordinator:${/release \S+ (\w+)/.exec(x.out)[1]}` : null))), ...Array.from({ length: 6 }, (_, i) => L.take(d, P, { holder: `run${i}`, ticket: 'S-1' }).then((x) => (x.ok ? `run${i}` : null)))]); assert.equal(new Set(got.filter(Boolean)).size, 1, `one holder: ${got}`); assert.equal(disk(d)[P].holder, got.find(Boolean));
    console.log('L7 the coordinator\'s command takes, keeps, runs under and lets go of a phone, by the same rules');
  }
  { // L9 two workers of the coordinator are two holders; a lease that says only "coordinator" (an earlier version, or a hand) is kept to
    const d = fresh(); L.installCommand(d); const cmd = path.join(d, 'device-lease.cjs'); const cli = (...a) => run([cmd, ...a], { cwd: os.tmpdir() }); const tokOf = (r) => /release \S+ (\w+)/.exec(r.out)?.[1];
    for (let i = 0; i < 5; i += 1) { const all = await Promise.all(Array.from({ length: 8 }, (_, k) => cli('take', P, `SHOP-${k}`))); const won = all.filter((x) => x.code === 0); assert.equal(won.length, 1, `round ${i}: ${won.length} workers have the phone`); assert(all.filter((x) => x.code === 1).every((x) => /in use by the QA coordinator/.test(x.out)) , 'the others are told who has it'); const tok = tokOf(won[0]);
      for (const a of [['release', P], ['release', P, 'abcdef123456'], ['beat', P], ['beat', P, 'abcdef123456'], ['take', P, 'SHOP-9', 'abcdef123456'], ['hold', P, 'SHOP-9', '--', process.execPath, '-e', '0']]) { const x = await cli(...a); assert.equal(x.code, 1, `${a.join(' ')}: ${x.out}`); } assert.equal(disk(d)[P].holder, `coordinator:${tok}`, 'it is still its own');
      assert.equal((await cli('take', P, 'SHOP-9', tok)).code, 0, 'its own is taken again'); assert.equal((await cli('release', P, tok)).code, 0); }
    const plain = () => fs.writeFileSync(file(d), JSON.stringify({ [P]: { holder: 'coordinator', ticket: 'SHOP-9', since: old(1), heartbeat: old(1) } })); plain(); assert.match((await cli('status')).out, /in use by the QA coordinator \(SHOP-9\)/); const x = await cli('take', P, 'SHOP-8'); assert.equal(x.code, 1); assert.match(x.out, /QA coordinator \(SHOP-9\)/); assert.equal((await cli('release', P, 'abcdef123456')).code, 1); assert.equal((await cli('beat', P)).code, 0, 'the one that took it before the update keeps it'); assert.equal((await cli('release', P)).code, 0); assert.deepEqual(disk(d), {});
    for (const bad of ['a b', '../x', 'x'.repeat(80), '-']) assert.equal((await cli('take', P, 'SHOP-9', bad)).code, 2, bad); assert(L.isCoordinator('coordinator') && L.isCoordinator('coordinator:abc123') && !L.isCoordinator('coordinators') && !L.isCoordinator('SHOP-1-coordinator') && !L.isCoordinator(null));
    console.log('L9 two workers of the coordinator never share a phone; each lets go of its own only; the plain form still counts');
  }
  { // L10 a folder with the lock file's name: cleared like any leftover, by one, and nothing in it is lost
    const x = new Date(Date.now() - 60_000);
    for (const [name, fill] of [['empty', () => {}], ['with something in it', (l) => { fs.writeFileSync(path.join(l, 'notes.txt'), 'mine'); fs.mkdirSync(path.join(l, 'sub')); }]]) { const d = fresh(); fs.mkdirSync(lock(d)); fill(lock(d)); assert.equal((await L.take(d, P, { holder: 'r', ticket: 'S-1' }, { waitMs: 100 })).why, 'locked', 'young: it counts'); fs.utimesSync(lock(d), x, x); assert((await L.take(d, P, { holder: 'r', ticket: 'S-1' })).ok, name); const rest = fs.readdirSync(d).filter((n) => n !== 'device-leases.json'); if (name === 'empty') assert.deepEqual(rest, []); else { assert.equal(rest.length, 1); assert.equal(fs.readFileSync(path.join(d, rest[0], 'notes.txt'), 'utf8'), 'mine'); assert.match(rest[0], /^device-leases\.json\.lock\..*aside$/); } }
    for (let i = 0; i < 4; i += 1) { const d = fresh(); const log = path.join(T, `folder${i}.log`); fs.writeFileSync(log, ''); fs.mkdirSync(lock(d)); if (i % 2) fs.writeFileSync(path.join(lock(d), 'a'), ''); fs.utimesSync(lock(d), x, x); await Promise.all(Array.from({ length: 10 }, (_, j) => run([__filename, 'racer', d, log, `r${j}`, '2']))); const l = fs.readFileSync(log, 'utf8').trim().split('\n'); assert(l.length === 20 && l.every((y) => y.startsWith('ok ')), l.filter((y) => !y.startsWith('ok ')).join()); }
    console.log('L10 a folder named like the lock file is cleared once, whatever is in it is kept');
  }
  if (process.platform !== 'win32') { // L11 hold killed the hard way: its command, and what that started, stops, and only then the phone is let go
    const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } }; const until = async (fn, what, ms = 12_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await wait(20); } throw new Error(`timed out: ${what}`); };
    // a command that uses the phone over and over, through a child of its own; deaf: it does not listen to a polite stop
    const use = path.join(T, 'use.js'); fs.writeFileSync(use, `const fs = require('fs'); const [, , log, deaf, kid] = process.argv; if (deaf === '1') { process.on('SIGTERM', () => {}); process.on('SIGHUP', () => {}); process.on('SIGINT', () => {}); } fs.appendFileSync(log + '.pids', process.pid + '\\n'); if (!kid) require('child_process').spawn(process.execPath, [__filename, log, deaf, 'kid'], { stdio: 'ignore' }); setInterval(() => fs.appendFileSync(log, 'x'), 15);`);
    for (const who of ['hold', 'its guard']) for (const deaf of ['0', '1']) { const d = fresh(); L.installCommand(d); const log = path.join(T, `use-${who}-${deaf}`); let kid; const p = run([path.join(d, 'device-lease.cjs'), 'hold', P, 'SHOP-9', '--', process.execPath, use, log, deaf], { child: (c) => { kid = c; } });
      const pids = await until(() => { try { const l = fs.readFileSync(`${log}.pids`, 'utf8').trim().split('\n').map(Number); return l.length === 2 && l; } catch { return null; } }, 'the command to run'); const parent = Number(require('node:child_process').execFileSync('ps', ['-o', 'ppid=', '-p', String(pids[0])], { encoding: 'utf8' })); assert.notEqual(parent, kid.pid, 'something else than hold watches the command');
      process.kill(who === 'hold' ? kid.pid : parent, 'SIGKILL'); let both = null; await until(() => { const free = !disk(d)[P]; const on = pids.some(alive); if (free && on) both = true; return free && !on; }, `${who} killed: the command to stop and the phone to be let go`); assert(!both, 'the phone was let go while the command still used it'); const n = fs.statSync(log).size; await wait(80); assert.equal(fs.statSync(log).size, n, 'nothing uses the phone any more'); await p; }
    // the phone lost to somebody else (it slept past its lease): stopped soon, and the new holder keeps it
    { const d = fresh(); L.installCommand(d); const log = path.join(T, 'use-lost'); const p = run([path.join(d, 'device-lease.cjs'), 'hold', P, 'SHOP-9', '--', process.execPath, use, log, '0']); const pids = await until(() => { try { const l = fs.readFileSync(`${log}.pids`, 'utf8').trim().split('\n').map(Number); return l.length === 2 && l; } catch { return null; } }, 'it to run'); fs.writeFileSync(file(d), JSON.stringify({ [P]: { holder: 'SHOP-1-r', ticket: 'SHOP-1', since: old(0), heartbeat: old(0) } })); await until(() => !pids.some(alive), 'the command to stop'); const r = await p; assert(r.code !== 0 && /The phone was lost/.test(r.out), r.out); assert.equal(disk(d)[P].holder, 'SHOP-1-r'); }
    // input and output go through, and a command that cannot start says so
    { const d = fresh(); L.installCommand(d); const c = path.join(d, 'device-lease.cjs'); let kid; const p = run([c, 'hold', P, '--', 'cat'], { stdio: ['pipe', 'pipe', 'pipe'], child: (x) => { kid = x; } }); kid.stdin.end('through\n'); const r = await p; assert.equal(r.code, 0, r.out); assert.equal(r.out, 'through\n'); const q = await run([c, 'hold', P, '--', '/nowhere/adb']); assert.equal(q.code, 127); assert.match(q.out, /ENOENT/); assert.deepEqual(disk(d), {}); }
    // stopped at any moment around the taking, 200 times: never a phone left taken, never a command left running. The command
    // puts its pid there whole: one stopped while it writes would leave an empty file, and pid 0 always looks alive
    { const mark = path.join(T, 'ran'); let left = 0; let took = 0; const one = async (i) => { const d = fresh(); L.installCommand(d); let kid; const m = `${mark}${i}`; const p = run([path.join(d, 'device-lease.cjs'), i % 5 === 4 ? 'take' : 'hold', P, 'SHOP-9', ...(i % 5 === 4 ? [] : ['--', process.execPath, '-e', `const f = require('fs'); f.writeFileSync(${JSON.stringify(`${m}.new`)}, String(process.pid)); f.renameSync(${JSON.stringify(`${m}.new`)}, ${JSON.stringify(m)}); setTimeout(() => {}, 20000)`])], { child: (c) => { kid = c; } }); let over = false; p.then(() => { over = true; });
        for (let k = 0; k < 4000 && !over && !fs.existsSync(file(d)); k += 1) await new Promise((r) => setImmediate(r)); while (!over && !fs.existsSync(file(d))) await wait(1); if (fs.existsSync(file(d))) took += 1; if (i % 4) await wait(i % 4 === 1 ? 1 : i % 9); const kill = i % 5 !== 4 && i % 2; if (!over) kid.kill(kill ? 'SIGKILL' : ['SIGTERM', 'SIGINT', 'SIGHUP'][i % 3]); const r = await p; if (i % 5 === 4 && r.code === 0) return; // it had finished: the phone is its own, and it said the token
        const t = Date.now(); while (Date.now() - t < 6000 && disk(d)[P]) await wait(10); if (disk(d)[P]) { left += 1; return; } if (fs.existsSync(m)) assert(!alive(Number(fs.readFileSync(m, 'utf8'))), 'its command goes on'); };
      for (let i = 0; i < 200; i += 10) await Promise.all(Array.from({ length: 10 }, (_, k) => one(i + k))); assert(took > 150, `only ${took} rounds got to the taking`); assert.equal(left, 0, `${left} of 200 left the phone taken`); }
    console.log('L11 hold or its guard killed, or the phone lost: the command stops first, then the phone is let go');
  }
  { // L8 what a crash of Test Lab left behind, and letting go when the app closes (no waiting there)
    const d = fresh(); for (const [u, h] of [['A', 'SHOP-1-r1'], ['B', 'coordinator'], ['C', 'SHOP-9-other-lab']]) await L.take(d, u, { holder: h, ticket: null }); assert.deepEqual((await L.releaseMine(d, (h) => h.startsWith('SHOP-1-'))).map((x) => x.udid), ['A']); assert.deepEqual(Object.keys(disk(d)), ['B', 'C']);
    assert(L.releaseNow(d, 'C', { holder: 'SHOP-9-other-lab' }).ok); assert.deepEqual(Object.keys(disk(d)), ['B']); fs.writeFileSync(file(d), '{'); assert.deepEqual(await L.releaseMine(d, () => true), []); assert.deepEqual(await L.releaseMine(path.join(d, 'nowhere'), () => true), []);
    console.log('L8 leftovers of its own are let go at start-up; the coordinator\'s and another Test Lab\'s stay');
  }
  { // L12 the folder the reservations are in belongs to a workspace: with that one moved, nothing is made in its place, and the phone counts as in use
    const ws = path.join(fresh(), 'ws'); const d = path.join(ws, '.testlab', 'coordination'); let r = await L.take(d, 'A', { holder: 'SHOP-1-r1' }); assert(!r.ok && r.why === 'unreadable' && /does not exist/.test(r.text), JSON.stringify(r)); assert(!fs.existsSync(ws), 'the workspace was made'); assert(!L.releaseNow(d, 'A', { holder: 'SHOP-1-r1' }).ok); assert(!fs.existsSync(ws));
    fs.mkdirSync(ws); r = await L.take(d, 'A', { holder: 'SHOP-1-r1' }); assert(r.ok, JSON.stringify(r)); console.log('L12 a workspace that was moved is not made again for a reservation');
  }
  console.log('all lease checks passed');
})().catch((err) => { console.error(err); process.exit(1); });
