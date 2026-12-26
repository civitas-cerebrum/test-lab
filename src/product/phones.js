// The phones a run may use. One phone has one holder at a time (src/device-leases.js, shared with the QA coordinator).
// A run is a Claude Code session that goes on while Test Lab is closed, so two programs look after its phones by the
// same files:
//   guard()         inside the session's hook (run-phone.js), before every shell command: a command that uses a phone
//                   takes the phone first, under the run's id, or is refused
//   createPhones()  in Test Lab: which phone a run needs before it starts, the heartbeat while it lives, and letting go
//                   once its session has stopped
// What a run holds is read from the lease file itself, never kept twice. phones.json in the session's folder says who the
// run is; phone-wait.json there is the hook's word that a phone was not to be had.
'use strict';
const fs = require('node:fs'); const path = require('node:path');
// (copied beside each other into Test Lab's data folder for the hook; two folders in the app itself)
const L = (() => { try { return require('./device-leases'); } catch (err) { if (err.code !== 'MODULE_NOT_FOUND') throw err; return require('../device-leases'); } })(); const D = require('./device');

const CONF = 'phones.json'; const NOTE = 'phone-wait.json'; const GRACE_MS = 45e3; const GATE_MS = 100e3; // (the hook's own time in the settings file is longer)
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const json = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
// Windows refuses to replace a file while somebody reads it: tried again for a moment (this file runs beside a run too, on its own)
const settle = (fn) => { for (let i = 0; ; i += 1) { try { return fn(); } catch (err) { if (i >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) throw err; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15); } } };
const put = (f, v) => { const tmp = `${f}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(v, null, 1), { mode: 0o600 }); settle(() => fs.renameSync(tmp, f)); };
const offText = (udid) => `The phone ${udid} is not connected: adb does not see it as a ready device.`;
const NAME = /^[A-Za-z0-9_][A-Za-z0-9._:-]*$/;
// the phones this holder has by the lease file (one whose heartbeat ran out is still its own until somebody takes it)
const heldBy = (dir, holder) => Object.entries(dir ? L.read(dir).leases ?? {} : {}).filter(([, e]) => e?.holder === holder).map(([udid]) => udid);
// the mark a run's own adb goes by (run-place.js)
const mark = (held, udid, on) => { if (!held || !NAME.test(udid)) return; const f = path.join(held, udid); try { if (on) fs.writeFileSync(f, ''); else fs.rmSync(f, { force: true }); } catch { /* the place is gone: its adb refuses */ } };

// null: go ahead; { deny }: not now, and why. conf: phones.json; note(block): said to Test Lab
async function check(conf, command, { cwd, adb, note, graceMs }) {
  const { dir, holder, ticket = null, repo, env = {}, auto = false, held: marks = null } = conf; if (!dir) return null;
  const use = D.deviceUse(command, { cwd: cwd ?? repo, repo, env }); if (!use) return null;
  // a command that only may use a phone is no reason to stop a run that has nothing to do with one
  if (!use.sure && !use.udids.length && !conf.phone && !heldBy(dir, holder).length && !D.phonesIn(repo, env)) return null;
  if (conf.over) return { deny: 'This run has ended, so it has no phone any more. The command did not run.' };
  const phones = D.capabilities(repo, env); const has = heldBy(dir, holder);
  let w = D.which(use, { held: has, phones }); if (w.unknown && !use.unsure) w = D.which(use, { held: has, phones, states: await adb() });
  if (w.unknown) return { deny: 'Test Lab cannot tell which phone this command uses, so it did not run: every phone is shared, and one is used by one run at a time. Name the phone in the command itself: adb -s <udid>, or a capabilities file with its appium:udid (E2E_CAPABILITIES=tests/capabilities/<device>.json).' };
  for (const udid of w.udids) {
    const r = await L.take(dir, udid, { holder, ticket }); let block = r.ok ? null : { cause: 'device', udid, reason: r.text };
    if (r.ok) mark(marks, udid, true);
    if (!block && auto && !use.recovers && use.platform !== 'ios' && !phones.some((p) => p.udid === udid && p.platform === 'ios')) { // off adb for longer than a restart takes
      let states = await adb(); for (const end = Date.now() + graceMs; D.offAdb(states, udid) && Date.now() < end;) { await wait(Math.min(1500, Math.max(5, graceMs / 8))); states = await adb(); }
      if (D.offAdb(states, udid)) block = { cause: 'adb', udid, reason: offText(udid) };
    }
    if (block) { note(block); return { deny: `${block.reason} The command did not run. Do not look for a way around it: ${auto ? 'Test Lab stops this run now and continues it by itself when it can have the phone.' : 'do what needs no phone, try the command again later, or say in the verdict that the phone was not free.'}` }; }
  }
  return null;
}
// One command of a session, as its hook hands it over. Whatever goes wrong in here refuses a command that uses a phone.
async function guard(sdir, input, { graceMs = GRACE_MS, gateMs = GATE_MS } = {}) {
  const command = input?.tool_input?.command; const conf = json(path.join(sdir, CONF)); if (!conf || typeof command !== 'string') return null;
  const adb = D.createAdb(conf.adb ?? null); const late = { deny: 'Test Lab could not make sure of the phone in time, so the command did not run. Try it again.' }; let t;
  const note = (block) => { try { put(path.join(sdir, NOTE), { ...block, holder: conf.holder, at: new Date().toISOString() }); } catch { /* the command is refused all the same */ } };
  try { return await Promise.race([check(conf, command, { cwd: input.cwd, adb, note, graceMs: conf.graceMs ?? graceMs }), new Promise((r) => { t = setTimeout(() => r(late), gateMs); })]); }
  catch (err) { return { deny: `Test Lab could not check whether this command uses a phone (${String(err.message ?? err).slice(0, 160)}), so it did not run.` }; } finally { clearTimeout(t); }
}

// dir(): the folder the leases are in, or null (no leases then). adb(): Map(serial → state) or null. adbBin(): the adb the
// hook asks. places: run-place.js. onRelease({ udid, ticket, project, reason })
function createPhones({ dir = () => null, adb = async () => null, adbBin = () => null, places = null, graceMs = GRACE_MS, onRelease = () => {} } = {}) {
  // one run's place at the phones. ticket, project: for the words others read
  function desk(holder, { sdir = null, ticket = null, project = null } = {}) {
    let place = null; const known = new Set(heldBy(dir(), holder)); const beats = new Map(); let touched = false; const who = { holder, ticket };
    const drop = (udid) => { place?.drop(udid); mark(json(path.join(sdir ?? '', CONF))?.held, udid, false); };
    const release = async (udid, reason, seen = null) => {
      const at = dir(); if (seen) { drop(udid); const r = at ? await L.release(at, udid, { ...who, seen }) : null; if (r?.why === 'used') { place?.hold(udid); mark(json(path.join(sdir ?? '', CONF))?.held, udid, true); return false; } known.delete(udid); if (r?.ok) onRelease({ udid, ticket, project, reason }); return true; }
      drop(udid); known.delete(udid); if (at && (await L.release(at, udid, who)).ok) onRelease({ udid, ticket, project, reason }); return true;
    };
    return {
      holder, sdir, ticket, project,
      // before a start or a continue: who the run is, for its hook; and its own adb (not on Windows), whose lines its start hook hands to the session's shell. env: no secret
      open({ repo, env = {}, auto = false, phone = false }) {
        fs.mkdirSync(sdir, { recursive: true }); place = places?.open(holder, { env }) ?? null; fs.rmSync(path.join(sdir, NOTE), { force: true });
        if (place?.shell) fs.writeFileSync(path.join(sdir, 'place.sh'), place.shell); else fs.rmSync(path.join(sdir, 'place.sh'), { force: true }); for (const udid of heldBy(dir(), holder)) place?.hold?.(udid);
        put(path.join(sdir, CONF), { dir: dir(), holder, ticket, repo, env, auto, phone, adb: adbBin(), graceMs, ...(place?.held ? { held: place.held } : {}) }); 
      },
      find() { place = places?.at(holder) ?? null; }, // the place a run was given before Test Lab was started again
      auto(on) { const f = path.join(sdir, CONF); const c = json(f); if (c && !c.over && (!!c.auto !== on || c.dir !== dir())) put(f, { ...c, auto: on, dir: dir() }); }, // (the coordination folder can move while a run lives)
      // any one of these phones: { ok, phone } or { ok: false, cause, udid, reason }
      async takeAny(phones) { const at = dir(); if (!at) return { ok: true, phone: null }; let no = null; for (const p of phones) { const r = await L.take(at, p.udid, who); if (r.ok) { known.add(p.udid); place?.hold(p.udid); return { ok: true, phone: p }; } no ??= { ok: false, cause: 'device', udid: p.udid, reason: r.text }; } return no; },
      held: () => heldBy(dir(), holder),
      // what changed since the last look: { got: [udid], used, lost: { udid, reason } | null }. used: a command of the run took the
      // phone it had once more (its hook renews the heartbeat, and it was not this desk that did). A lease that is gone from the file is taken back
      async look() {
        const at = dir(); if (!at) return { got: [], used: false, lost: null }; const file = L.read(at); if (file.error) return { got: [], used: false, lost: null }; // cannot be read now: every command checks
        const now = heldBy(at, holder); const got = now.filter((u) => !known.has(u)); got.forEach((u) => known.add(u)); let lost = null; let used = touched; touched = false;
        for (const u of now) { const hb = file.leases?.[u]?.heartbeat ?? null; if (beats.has(u) && beats.get(u) !== hb) used = true; beats.set(u, hb); } for (const u of [...beats.keys()]) if (!now.includes(u)) beats.delete(u);
        for (const udid of [...known]) if (!now.includes(udid)) { const r = await L.take(at, udid, who); if (r.ok) continue; if (r.why !== 'held') continue; known.delete(udid); drop(udid); lost ??= { cause: 'device', udid, lost: true, reason: `The phone was lost to somebody else while the run used it. ${r.text}` }; }
        return { got, used, lost };
      },
      async beat() { const at = dir(); if (at) for (const udid of heldBy(at, holder)) { const r = await L.beat(at, udid, who); if (!r.ok) continue; if (beats.has(udid) && beats.get(udid) !== r.was) touched = true; beats.set(udid, r.lease.heartbeat); place?.hold(udid); } },
      // the hook's word that a phone was not to be had, once
      blocked() { const f = path.join(sdir ?? '', NOTE); const b = sdir && json(f); if (!b) return null; try { fs.rmSync(f, { force: true }); } catch { /* read once more at the next look */ } return b.holder === holder ? b : null; },
      letGo: async (reason) => { for (const udid of heldBy(dir(), holder)) await release(udid, reason); },
      // the same for a run at rest: only what no command of it has touched since the last look. false: one has
      async rest(reason) { let all = true; for (const udid of heldBy(dir(), holder)) if (!beats.has(udid) || !(await release(udid, reason, beats.get(udid)))) all = false; return all; },
      // the same for one that is only known by its name, after a crash
      async endFound(reason) { this.find(); await this.end(reason); },
      // the run is over: no phone for its last commands, what it left running is stopped, and only then its phones are let go
      async end(reason) { if (sdir) try { const f = path.join(sdir, CONF); const c = json(f); if (c?.holder === holder) put(f, { ...c, over: true }); } catch { /* its session is gone */ } for (const udid of heldBy(dir(), holder)) drop(udid); await place?.end(); for (const udid of heldBy(dir(), holder)) await release(udid, reason); },
    };
  }
  // why none of these phones can be had now, or null
  function inUse(phones, holder = null) { const at = dir(); if (!at) return null; let no = null; for (const p of phones) { const s = L.look(at, p.udid, holder); if (s.free) return null; no ??= { cause: 'device', udid: p.udid, reason: s.text }; } return no; }
  const off = (phones, states) => (phones.length && phones.every((p) => p.platform !== 'ios' && D.offAdb(states, p.udid)) ? { cause: 'adb', udid: phones[0].udid, reason: offText(phones[0].udid) } : null);
  const holders = () => [...new Set([...Object.values(dir() ? L.read(dir()).leases ?? {} : {}).map((e) => e?.holder).filter((h) => typeof h === 'string' && !L.isCoordinator(h)), ...(places?.names() ?? [])])];
  return { on: () => !!dir(), desk, inUse, off, adb, holders };
}
module.exports = { createPhones, guard, heldBy, CONF, NOTE };
