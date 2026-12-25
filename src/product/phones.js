// The phones Test Lab's sessions hold. A desk is one session's place at the phones (a run, or the ticket assistant for
// one answer): it takes a phone's lease (src/device-leases.js, shared with the QA coordinator) before the session uses
// it, keeps it alive, checks it again before every command that uses a phone, and lets go at the end. The session itself
// never touches the lease file.
'use strict';
const L = require('../device-leases'); const D = require('./device');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const offText = (udid) => `The phone ${udid} is not connected: adb does not see it as a ready device.`;
const within = (p, ms, late) => { let t; return Promise.race([p, new Promise((r) => { t = setTimeout(() => r(late), ms); })]).finally(() => clearTimeout(t)); };

// dir(): the coordination folder, or null (no leases then). adb(): Map(serial → state) or null. onRelease({ udid, project, reason, ticket })
function createPhones({ dir = () => null, adb = async () => null, beatMs = 60e3, graceMs = 45e3, onRelease = () => {} } = {}) {
  const desks = new Set();
  // auto(): whether auto-run is on. onBlock({ cause: 'device' | 'adb', udid, reason, lost }): the session cannot use the phone it needs
  // place: the run's own adb (run-place.js), which goes by the phones marked here
  function open({ holder, ticket, project, repo, env = {}, place = null, auto = () => false, onBlock = () => {}, onHeld = () => {} }) {
    const held = new Map(); // udid → the folder its lease is in (the coordination folder can move while a run lives)
    let timer = null; let over = false; const who = { holder, ticket };
    const beat = async () => {
      for (const [udid, at] of [...held]) {
        let r = await L.beat(at, udid, who); if (over) return;
        if (r.ok) place?.hold(udid); if (r.ok || !['not-yours', 'gone'].includes(r.why)) continue; // a file that cannot be read now: tried again at the next beat, and every command checks
        if (r.why === 'gone') { r = await L.take(at, udid, who); if (r.ok) { if (over) await L.release(at, udid, who); else place?.hold(udid); continue; } }
        place?.drop(udid); if (held.delete(udid)) onBlock({ cause: 'device', udid, reason: `The phone was lost to somebody else while the run used it. ${r.text}`, lost: true });
      }
    };
    async function take(udid) {
      const at = held.get(udid) ?? dir(); if (!at) return { ok: true };
      const r = held.has(udid) ? await L.beat(at, udid, who) : await L.take(at, udid, who);
      const got = r.ok || (r.why === 'gone' && (await L.take(at, udid, who)).ok); if (!got) { if (held.has(udid) && r.why === 'not-yours') { held.delete(udid); place?.drop(udid); } return r; }
      if (over) { await L.release(at, udid, who); return { ok: false, why: 'over', text: 'The run has ended.' }; }
      place?.hold(udid); if (!held.has(udid)) { held.set(udid, at); onHeld(udid); } timer ??= setInterval(() => { beat().catch(() => {}); }, beatMs); timer.unref?.(); return { ok: true };
    }
    // before a run: any one of these phones. { ok, phone } or { ok: false, udid, reason }
    async function takeAny(phones) { let no = null; for (const p of phones) { const r = await take(p.udid); if (r.ok) return { ok: true, phone: p }; no ??= { ok: false, cause: 'device', udid: p.udid, reason: r.text }; } return no; }
    async function gone(udid, ios) { // off adb for longer than a restart takes
      if (ios) return false; const end = Date.now() + graceMs; let states = await adb();
      while (D.offAdb(states, udid) && Date.now() < end && !over) { await wait(Math.min(1500, Math.max(5, graceMs / 8))); states = await adb(); }
      return D.offAdb(states, udid);
    }
    // null: go ahead; { deny }: not now, and why
    async function check(command, { cwd } = {}) {
      if (!dir() && !held.size) return null;
      const use = D.deviceUse(command, { cwd: cwd ?? repo, repo, env }); if (!use) return null; if (over) return { deny: 'The run has ended.' };
      const phones = D.capabilities(repo, env); let w = D.which(use, { held: [...held.keys()], phones }); if (w.unknown && !use.unsure) w = D.which(use, { held: [...held.keys()], phones, states: await adb() });
      if (w.unknown) return { deny: 'Test Lab cannot tell which phone this command uses, so it did not run: every phone is shared, and one is used by one run at a time. Name the phone in the command itself: adb -s <udid>, or a capabilities file with its appium:udid (E2E_CAPABILITIES=tests/capabilities/<device>.json).' };
      for (const udid of w.udids) {
        const r = await take(udid); let block = r.ok ? null : { cause: 'device', udid, reason: r.text };
        if (!block && auto() && !use.recovers && await gone(udid, use.platform === 'ios' || phones.some((p) => p.udid === udid && p.platform === 'ios'))) block = { cause: 'adb', udid, reason: offText(udid) };
        if (block) { if (r.why !== 'over') setImmediate(() => onBlock(block)); return { deny: `${block.reason} The command did not run. Do not look for a way around it: Test Lab gives this run the phone when it is free${auto() ? ', and continues it then' : '; do what needs no phone, or say in the verdict that the phone was not free'}.` }; }
      }
      return null;
    }
    const gate = (command, x) => within(check(command, x), 100e3, { deny: 'Test Lab could not make sure of the phone in time, so the command did not run. Try it again.' });
    const end = () => { over = true; clearInterval(timer); timer = null; };
    const desk = {
      gate, takeAny, holds: () => [...held.keys()],
      async letGo(reason = 'the run ended') { end(); for (const udid of held.keys()) place?.drop(udid); await place?.end(); for (const [udid, at] of [...held]) { held.delete(udid); const r = await L.release(at, udid, who); if (r.ok) onRelease({ udid, project, ticket, reason }); } desks.delete(desk); }, // only now: the app may close while this waits
      letGoNow(reason = 'Test Lab was closed') { end(); desks.delete(desk); for (const udid of held.keys()) place?.drop(udid); place?.endNow(); for (const [udid, at] of [...held]) { held.delete(udid); try { if (L.releaseNow(at, udid, who).ok) onRelease({ udid, project, ticket, reason }); } catch { /* it runs out by itself */ } } },
    };
    desks.add(desk); return desk;
  }
  // why none of these phones can be had now, or null. mine(holder): a holder that is out of the way when the phone is needed
  function inUse(phones, mine = () => false) {
    const at = dir(); if (!at) return null; let no = null;
    for (const p of phones) { const s = L.look(at, p.udid); if (s.free || (s.why === 'held' && mine(s.lease.holder))) return null; no ??= { cause: 'device', udid: p.udid, reason: s.text }; }
    return no;
  }
  const off = (phones, states) => (phones.length && phones.every((p) => p.platform !== 'ios' && D.offAdb(states, p.udid)) ? { cause: 'adb', udid: phones[0].udid, reason: offText(phones[0].udid) } : null);
  return { open, inUse, off, adb, on: () => !!dir(), leftovers: async (isMine) => { const at = dir(); return at ? L.releaseMine(at, isMine).catch(() => []) : []; }, closeNow: () => { for (const d of [...desks]) d.letGoNow(); } };
}
module.exports = { createPhones };
