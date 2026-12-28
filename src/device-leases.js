// Who has the phone. One phone, one holder: a project run of Test Lab, or the QA coordinator (a separate Claude Code
// session). Both keep to device-leases.json in <workspace>/.testlab/coordination, keyed by the phone's udid:
//   { "<udid>": { "holder": "<project run id>" | "coordinator:<token>", "ticket", "since", "heartbeat" } }
// The coordinator works with several agents at a time: each "take" is a holder of its own, by the token it is given. Plain
// "coordinator" (an earlier version, or written by hand) is read as well, and is let go or refreshed without a token.
// Every change is made under device-leases.json.lock (created exclusively), on a fresh read, written beside the file and
// renamed over it. A lease ends after ten minutes without a heartbeat. What cannot be read right counts as busy and is
// never overwritten: a wrong guess here would put two runs on one phone.
// This file needs Node's own modules only, and on Windows winbin.js: Test Lab copies both next to the leases, this one as device-lease.cjs, the
// command the coordinator uses, so both sides run the same code.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const FILE = 'device-leases.json'; const COMMAND = 'device-lease.cjs'; const COORDINATOR = 'coordinator';
const isCoordinator = (h) => typeof h === 'string' && (h === COORDINATOR || h.startsWith(`${COORDINATOR}:`));
const TTL_MS = 10 * 60e3; // a lease without a heartbeat for this long is over
const LOCK_STALE_MS = 30e3; // a lock file whose process cannot be asked (written by hand) is a leftover after this long
const AHEAD_MS = 60e3; // a heartbeat further in the future than this is not one
const WAIT_MS = 3000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lockOf = (dir) => path.join(dir, `${FILE}.lock`);
const idOf = (p) => { try { const s = fs.statSync(p); return `${s.ino}-${Math.floor(s.mtimeMs)}`; } catch { return null; } };
const ageOf = (p) => { try { return Date.now() - fs.statSync(p).mtimeMs; } catch { return -1; } };

/* ---------- the lock ---------- */
function gone(lock) { // whether the lock is a leftover
  if (ageOf(lock) > LOCK_STALE_MS) return true;
  let pid = null; try { pid = JSON.parse(fs.readFileSync(lock, 'utf8')).pid; } catch { return false; }
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return false; } catch (err) { return err.code === 'ESRCH'; }
}
// A leftover is removed by exactly one process: the one that makes the folder named after that very lock file. It looks
// once more before it removes it, so a new lock made meanwhile is never the one that goes.
const claimOf = (lock, id, g = 0) => `${lock}.${id}${g ? `.${g}` : ''}.breaking`;
const breakLock = (lock) => { const id = idOf(lock); if (id && gone(lock)) removeLeftover(lock, id); };
// a folder with the lock's name was not made by this code: an empty one goes, one with something in it is put aside
function clearAway(lock, id) { if (!fs.lstatSync(lock).isDirectory()) { fs.unlinkSync(lock); return; } try { fs.rmdirSync(lock); } catch { fs.renameSync(lock, `${lock}.${id}.aside`); } }
function removeLeftover(lock, id) {
  for (let g = 0; g < 5; g += 1) {
    const claim = claimOf(lock, id, g);
    try { fs.mkdirSync(claim); } catch { if (ageOf(claim) > LOCK_STALE_MS) continue; return; } // its breaker died too: the next name
    try { if (idOf(lock) === id) clearAway(lock, id); } catch { /* gone already */ }
    for (let k = 0; k <= g; k += 1) { try { fs.rmdirSync(claimOf(lock, id, k)); } catch { /* not there */ } }
    return;
  }
}
function lockNow(dir) { // a token, or null when somebody else has it
  const lock = lockOf(dir); const token = crypto.randomBytes(8).toString('hex'); let fd;
  try { fd = fs.openSync(lock, 'wx'); } catch (err) { if (err.code !== 'EEXIST' && err.code !== 'EPERM' && err.code !== 'EBUSY') throw err; breakLock(lock); return null; }
  try { fs.writeSync(fd, JSON.stringify({ pid: process.pid, token, at: new Date().toISOString() })); } finally { fs.closeSync(fd); }
  return token;
}
const lockIsMine = (dir, token) => { try { return JSON.parse(fs.readFileSync(lockOf(dir), 'utf8')).token === token; } catch { return false; } };
function unlock(dir, token) { if (lockIsMine(dir, token)) { try { fs.unlinkSync(lockOf(dir)); } catch { /* gone */ } } }

/* ---------- the file ---------- */
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
function read(dir) { // { leases } or { error }
  const file = path.join(dir, FILE); let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (err) { return err.code === 'ENOENT' ? { leases: {} } : { error: `${file} cannot be read (${err.code ?? err.message})` }; }
  try { const j = JSON.parse(text.replace(/^\uFEFF/, '')); /* (this file is copied out alone) */ if (j && typeof j === 'object' && !Array.isArray(j)) return { leases: j }; } catch { /* below */ }
  return { error: `${file} is not valid JSON` };
}
// A heartbeat from the future: this computer's clock was set back since. Whoever lives writes a new one within a minute, so
// the same one, still there ten minutes after it was first seen like that (ahead, noted in the entry), is a dead holder's.
function stateOf(e, now = Date.now()) { // 'held' | 'expired' | 'unreadable' | 'ahead'
  const beat = e && typeof e === 'object' && typeof e.holder === 'string' && e.holder ? Date.parse(e.heartbeat) : NaN;
  if (Number.isNaN(beat)) return 'unreadable'; if (beat - now > AHEAD_MS) return seenAhead(e, now) && now - Date.parse(e.ahead.at) > TTL_MS ? 'expired' : 'ahead';
  return now - beat > TTL_MS ? 'expired' : 'held';
}
const seenAhead = (e, now = Date.now()) => e.ahead?.heartbeat === e.heartbeat && Date.parse(e.ahead?.at) <= now + AHEAD_MS;
const aheadText = (udid, e) => `The phone ${udid} counts as in use by ${isCoordinator(e.holder) ? 'the QA coordinator' : `the run ${e.holder}`}: its last sign of life lies in the future, as after this computer's clock was set back. If no new one comes, it is free ten minutes after that was first seen.`;
const noteAhead = (udid) => (leases) => { const e = has(leases, udid) ? leases[udid] : null; if (stateOf(e) !== 'ahead' || seenAhead(e)) return { result: null }; leases[udid] = { ...e, ahead: { heartbeat: e.heartbeat, at: new Date().toISOString() } }; return { result: null, changed: true }; };
const clock = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : ` since ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const heldText = (udid, e) => `The phone ${udid} is in use by ${isCoordinator(e.holder) ? 'the QA coordinator' : `the run ${e.holder}`}${e.ticket ? ` (${e.ticket})` : ''}${clock(e.since)}.`;
const badText = (udid, why) => `Who has the phone ${udid} cannot be told: ${why}. It counts as in use until the file is right again.`;
function write(dir, leases, token) {
  const file = path.join(dir, FILE); const tmp = `${file}.${process.pid}.${token}.tmp`;
  const fd = fs.openSync(tmp, 'w'); try { fs.writeSync(fd, `${JSON.stringify(leases, null, 2)}\n`); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  if (!lockIsMine(dir, token)) { fs.rmSync(tmp, { force: true }); return false; } // it took so long that the lock was taken for a leftover
  try { fs.renameSync(tmp, file); return true; } catch { fs.rmSync(tmp, { force: true }); return false; }
}
// One change under the lock, or null when it is not to be had right now. fn(leases) → { result, changed }
function once(dir, udid, fn) {
  let token; try { const home = path.dirname(path.dirname(dir)); if (!fs.existsSync(home)) throw new Error(`the folder ${home} does not exist`); fs.mkdirSync(dir, { recursive: true }); /* (a workspace that was moved is not made again, empty, in its place) */ token = lockNow(dir); } catch (err) { return { ok: false, why: 'unreadable', text: badText(udid, `${dir} cannot be written (${err.code ?? err.message})`) }; }
  if (!token) return null;
  try {
    const { leases, error } = read(dir); if (error) return { ok: false, why: 'unreadable', text: badText(udid, error) };
    const { result, changed } = fn(leases); if (changed && !write(dir, leases, token)) return null;
    return result;
  } catch (err) { return { ok: false, why: 'unreadable', text: badText(udid, String(err.message ?? err)) }; } finally { unlock(dir, token); }
}
const LOCKED = (dir, udid) => ({ ok: false, why: 'locked', text: `The phone ${udid} counts as in use: ${lockOf(dir)} is held by another program.` });
async function change(dir, udid, fn, waitMs = WAIT_MS) { for (const end = Date.now() + waitMs; ;) { const r = once(dir, udid, fn); if (r) return r; if (Date.now() >= end) return LOCKED(dir, udid); await sleep(3 + Math.random() * 12); } }

const taking = (udid, { holder, ticket = null }) => (leases) => {
  const at = new Date().toISOString(); const e = has(leases, udid) ? leases[udid] : null; const st = has(leases, udid) ? stateOf(e) : 'free';
  if (st === 'unreadable') return { result: { ok: false, why: 'unreadable', text: badText(udid, `its entry in ${FILE} is not a lease`) } };
  if (st === 'ahead' && e.holder !== holder) return { result: { ok: false, why: 'unreadable', text: aheadText(udid, e) }, changed: !!noteAhead(udid)(leases).changed };
  if (st === 'held' && e.holder !== holder) return { result: { ok: false, why: 'held', lease: e, text: heldText(udid, e) } };
  leases[udid] = st !== 'free' && e.holder === holder ? { ...e, ticket: ticket ?? e.ticket ?? null, heartbeat: at } : { holder, ticket, since: at, heartbeat: at };
  return { result: { ok: true, lease: leases[udid] }, changed: true };
};
const mine = (udid, holder, leases) => {
  if (!has(leases, udid)) return { ok: false, why: 'gone', text: `Nobody holds the phone ${udid}.` }; const e = leases[udid];
  if (!e || typeof e !== 'object' || typeof e.holder !== 'string') return { ok: false, why: 'unreadable', text: badText(udid, `its entry in ${FILE} is not a lease`) };
  return e.holder === holder ? null : { ok: false, why: 'not-yours', lease: e, text: heldText(udid, e) };
};
const beating = (udid, { holder }) => (leases) => { const no = mine(udid, holder, leases); if (no) return { result: no }; const was = leases[udid].heartbeat; leases[udid] = { ...leases[udid], heartbeat: new Date().toISOString() }; return { result: { ok: true, lease: leases[udid], was }, changed: true }; };
// seen: the heartbeat it had when it was found to be at rest; a command that took it again since then keeps it
const releasing = (udid, { holder, seen = null }) => (leases) => { const no = mine(udid, holder, leases); if (no) return { result: no.why === 'gone' ? { ok: true, already: true } : no }; if (seen && leases[udid].heartbeat !== seen) return { result: { ok: false, why: 'used', text: `The phone ${udid} is in use again.` } }; delete leases[udid]; return { result: { ok: true }, changed: true }; };

const take = (dir, udid, who, { waitMs } = {}) => change(dir, udid, taking(udid, who), waitMs);
const beat = (dir, udid, who, { waitMs } = {}) => change(dir, udid, beating(udid, who), waitMs);
const release = (dir, udid, who, { waitMs } = {}) => change(dir, udid, releasing(udid, who), waitMs);
// for the moment the app closes, when nothing waits any more: a few tries in a row, blocking
function releaseNow(dir, udid, who) { const nap = new Int32Array(new SharedArrayBuffer(4)); for (let i = 0; i < 25; i += 1) { const r = once(dir, udid, releasing(udid, who)); if (r) return r; Atomics.wait(nap, 0, 0, 20); } return LOCKED(dir, udid); }
// what an earlier Test Lab left when it crashed: the leases whose holder is one of its own runs
async function releaseMine(dir, isMine) {
  if (!fs.existsSync(path.join(dir, FILE))) return []; const { leases = {} } = read(dir); const out = [];
  for (const [udid, e] of Object.entries(leases)) if (typeof e?.holder === 'string' && isMine(e.holder) && (await release(dir, udid, { holder: e.holder })).ok) out.push({ udid, ...e });
  return out;
}
// Who holds a phone now, without the lock: { free } or { free: false, why, text, lease }
function look(dir, udid, holder = null) {
  const { leases, error } = read(dir); if (error) return { free: false, why: 'unreadable', text: badText(udid, error) }; if (!has(leases, udid)) return { free: true };
  const e = leases[udid]; const st = stateOf(e); if (st === 'unreadable') return { free: false, why: st, text: badText(udid, `its entry in ${FILE} is not a lease`) };
  if (st === 'ahead' && e.holder !== holder) { if (!seenAhead(e)) once(dir, udid, noteAhead(udid)); return { free: false, why: 'unreadable', text: aheadText(udid, e) }; }
  return st === 'expired' || e.holder === holder ? { free: true, lease: e } : { free: false, why: 'held', lease: e, text: heldText(udid, e) };
}
// Windows starts npx, npm or wdio only through what winbin.js knows. Beside this file, or beside the copy of it in a workspace
const STARTER = 'start-program.cjs'; const winbin = () => (process.platform !== 'win32' ? null : require(fs.existsSync(path.join(__dirname, STARTER)) ? `./${STARTER}` : './winbin'));
// The coordinator's command, kept the same as this file, and what it starts programs with.
function installCommand(dir) {
  for (const [from, name] of [[path.join(__dirname, fs.existsSync(path.join(__dirname, 'winbin.js')) ? 'winbin.js' : STARTER), STARTER], [__filename, COMMAND]]) put(from, path.join(dir, name));
  return path.join(dir, COMMAND);
}
function put(from, to) {
  const body = fs.readFileSync(from, 'utf8'); let was = null; try { was = fs.readFileSync(to, 'utf8'); } catch { /* not yet */ }
  if (was !== body) { fs.mkdirSync(path.dirname(to), { recursive: true }); const tmp = `${to}.${process.pid}.tmp`; fs.writeFileSync(tmp, body); fs.renameSync(tmp, to); }
}

module.exports = { FILE, COMMAND, COORDINATOR, isCoordinator, TTL_MS, LOCK_STALE_MS, take, beat, release, releaseNow, releaseMine, look, read, stateOf, installCommand, lockForTest: lockNow, breakForTest: (dir, id) => removeLeftover(lockOf(dir), id), idForTest: (dir) => idOf(lockOf(dir)), claimForTest: (dir) => claimOf(lockOf(dir), idOf(lockOf(dir))) };

/* ---------- the command ---------- */
const TOKEN = /^\w{6,40}$/; const LOOK_MS = 5e3; const BEAT_MS = 60e3; const PATIENCE_MS = 3e3;
async function command(argv) {
  const dir = __dirname; const at = argv.indexOf('--'); const [what, udid, ...rest] = at < 0 ? argv : argv.slice(0, at); const [cmd, ...args] = at < 0 ? [] : argv.slice(at + 1);
  const say = (r, ok) => { process.stdout.write(`${r.ok ? ok : r.text}\n`); return r.ok ? 0 : 1; };
  if (what === 'status') { const { leases, error } = read(dir); if (error) { process.stdout.write(`${error}\n`); return 1; } const l = Object.entries(leases); process.stdout.write(l.length ? `${l.map(([u, e]) => (stateOf(e) === 'expired' ? `${u}: free (the lease of ${isCoordinator(e.holder) ? 'the QA coordinator' : e.holder} ran out)` : stateOf(e) === 'held' ? heldText(u, e) : stateOf(e) === 'ahead' ? aheadText(u, e) : badText(u, 'its entry is not a lease'))).join('\n')}\n` : 'No phone is in use.\n'); return 0; }
  const given = what === 'take' ? rest[1] : ['beat', 'release', 'guard'].includes(what) ? rest[0] : undefined;
  if (!udid || !['take', 'beat', 'release', 'hold', 'guard'].includes(what) || (given !== undefined && !TOKEN.test(given))) { process.stdout.write(`Use: node ${COMMAND} take <udid> <ticket> | beat <udid> <token> | release <udid> <token> | hold <udid> <ticket> -- <command> | status\n"take" prints the token.\n`); return 2; }
  const token = given ?? (['take', 'hold'].includes(what) ? crypto.randomBytes(6).toString('hex') : null); const me = { holder: token ? `${COORDINATOR}:${token}` : COORDINATOR }; const ticket = rest[0] || null;
  const hint = (r) => (!token && r.why === 'not-yours' && isCoordinator(r.lease?.holder) ? { ...r, text: `${r.text} If that is you, add the token "take" printed.` } : r);
  process.stdout.on('error', () => {}); // nobody listens any more: go on, the phone must be let go
  if (what === 'take') { // stopped while it takes: whoever stopped it may never have read the token
    let stop = false; for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { stop = true; });
    const r = await take(dir, udid, { ...me, ticket }); await sleep(0); if (stop) { if (r.ok) await release(dir, udid, me); return 143; }
    return say(r, `Taken: ${udid} is yours, and nobody else's, another agent of yours included. Refresh it at least every 5 minutes with "beat ${udid} ${token}" and let go when you are done with "release ${udid} ${token}".`); }
  if (what === 'beat') return say(hint(await beat(dir, udid, me)), 'Refreshed.');
  if (what === 'release') return say(hint(await release(dir, udid, me)), 'Released.');
  if (!cmd) { process.stdout.write('hold needs a command after --\n'); return 2; }
  return what === 'guard' ? guard(dir, udid, { ...me, ticket: rest[1] || null }, cmd, args) : hold(dir, udid, me, token, ticket, [cmd, ...args]);
}
// hold → guard → the command. Neither can stop the command after it was killed itself (SIGKILL), so each watches the other:
// whoever is left stops the command, with all that command started, and only then lets go of the phone.
const spawn = (...a) => require('node:child_process').spawn(...a); const WIN = process.platform === 'win32';
const groupOn = (pid) => { try { process.kill(WIN ? pid : -pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };
const signal = (pid, s) => { try { if (WIN) spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); else process.kill(-pid, s); } catch { /* gone */ } };
async function stopGroup(pid) { if (!pid) return; signal(pid, 'SIGTERM'); for (const end = Date.now() + PATIENCE_MS; groupOn(pid) && Date.now() < end;) await sleep(25); if (groupOn(pid)) signal(pid, 'SIGKILL'); for (const end = Date.now() + PATIENCE_MS; groupOn(pid) && Date.now() < end;) await sleep(10); }
// The guard takes the phone, and only once it watches hold: stopped or killed at any moment, one of the two is there to let go.
async function hold(dir, udid, me, token, ticket, line) {
  // the guard is in a group of its own: what is sent to hold's group (Ctrl-C) reaches it through hold only
  const g = spawn(process.execPath, [__filename, 'guard', udid, token, ...(ticket ? [ticket] : []), '--', ...line], { stdio: ['inherit', 'inherit', 'inherit', 'ipc'], detached: true, windowsHide: true, env: process.env }); let child = null;
  g.on('message', (m) => { child = m?.pid ?? child; });
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { try { g.send({ signal: s }); } catch { /* it is gone, and so is hold in a moment */ } });
  const [code, killed] = await new Promise((resolve) => { g.on('error', (err) => { process.stdout.write(`${err.message}\n`); resolve([127, true]); }); g.on('exit', (c, s) => resolve([c ?? 143, !!s])); });
  if (killed) await stopGroup(child);
  await release(dir, udid, me); return code;
}
async function guard(dir, udid, me, cmd, args) {
  let stop = null; let child = null; const on = (s) => { stop ??= s; if (child?.pid) signal(child.pid, s); };
  process.on('message', (m) => { if (m?.signal) on(m.signal); }); for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => on(s));
  const orphan = new Promise((resolve) => { process.on('disconnect', resolve); if (!process.connected) resolve(); }); orphan.then(() => { stop ??= 'SIGTERM'; });
  await sleep(0); if (stop) return 143;
  const got = await take(dir, udid, me); if (!got.ok) { process.stdout.write(`${got.text}\n`); return 1; }
  await sleep(0); if (stop) { await release(dir, udid, me); return 143; }
  let to; try { const W = winbin(); const bin = W && W.program(cmd); to = bin ? W.launchWith(bin, args) : { file: cmd, pre: [] }; } catch (err) { process.stdout.write(`${err.message}\n`); await release(dir, udid, me); return 127; }
  child = spawn(to.file, [...to.pre, ...args], { stdio: 'inherit', shell: false, detached: true, windowsHide: true }); let over = false; let lost = null; let beatAt = Date.now();
  if (child.pid && process.connected) process.send({ pid: child.pid }, () => {});
  const ended = new Promise((resolve) => { child.on('error', (err) => { process.stdout.write(`${err.message}\n`); resolve(127); }); child.on('exit', (c, s) => resolve(c ?? (s ? 143 : 1))); });
  const timer = setInterval(async () => {
    if (over) return; const e = read(dir).leases?.[udid]; if (e && typeof e.holder === 'string' && e.holder !== me.holder) lost = heldText(udid, e);
    else if (Date.now() - beatAt >= BEAT_MS) { beatAt = Date.now(); let r = await beat(dir, udid, me); if (r.why === 'gone') r = await take(dir, udid, me); if (!r.ok && ['held', 'not-yours'].includes(r.why)) lost = r.text; }
    if (lost && !over) { over = true; process.stdout.write(`The phone was lost: ${lost} The command is stopped.\n`); await stopGroup(child.pid); }
  }, LOOK_MS);
  const code = await Promise.race([ended, orphan.then(() => 143)]); over = true; clearInterval(timer); await stopGroup(child.pid); await release(dir, udid, me); return lost ? 143 : code;
}
if (require.main === module) command(process.argv.slice(2)).then((code) => process.exit(code), (err) => { process.stdout.write(`${err.message}\n`); process.exit(1); });
