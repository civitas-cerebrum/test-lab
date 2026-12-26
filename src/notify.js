// Notifications. Every event Test Lab tells the person about goes through here: one notification per event (an event
// has an id; the same id never notifies twice), each kind can be switched off in Settings (all on by default), and
// clicking one opens what it is about. A notification may wait (a question gets a minute to be answered in the app
// first) and is dropped if what it is about has gone by then.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { obj, parsed } = require('./shape');

const KINDS = [
  { id: 'needs-you', label: 'A run or the coordinator needs your answer', hint: 'after a minute without an answer' },
  { id: 'approval', label: 'A draft is ready for your approval', hint: 'a run finished, or the coordinator proposed a bug' },
  { id: 'alone', label: 'Test Lab filed, commented or moved on its own', hint: 'only what you allowed in Permissions' },
  { id: 'unfinished', label: "A run didn't finish", hint: 'it failed, was stopped at a limit, or its session ended without a result' },
  { id: 'post-failed', label: 'Posting to Jira or GitHub failed', hint: 'the draft waits again' },
  { id: 'coordinator', label: 'The coordinator stopped or needs your OK', hint: 'its panel says what to do' },
  { id: 'update', label: 'Achilles was updated', hint: '' },
];
const NEED_DELAY_MS = 60_000;

// Notification: Electron's class (or a stand-in in tests). onClick(target): open what the notification is about.
function createNotifier({ Notification, file, onClick = () => {}, setTimer = setTimeout, clearTimer = clearTimeout, log = () => {} }) {
  const told = new Set(); // event ids already shown (or dropped because their kind is off)
  const waiting = new Map(); // id -> timer
  const readPrefs = () => { try { return parsed(fs.readFileSync(file, 'utf8')) ?? {}; } catch { return {}; } };
  const prefs = () => { const j = readPrefs(); return Object.fromEntries(KINDS.map((k) => [k.id, j.kinds?.[k.id] !== false])); };
  const setKind = (kind, on) => {
    if (!KINDS.some((k) => k.id === kind)) return { ok: false, error: `No such kind: ${kind}` };
    // (one that is there and cannot be read now holds the other choices: it is not written over)
    try { fs.readFileSync(file); } catch (err) { if (err.code !== 'ENOENT') return { ok: false, error: `Your choices could not be read (${err.code ?? err.message}), so nothing was saved: ${file}` }; }
    const j = readPrefs(); j.kinds = { ...(obj(j.kinds) ?? {}), [kind]: !!on };
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(j, null, 2)); } catch (err) { return { ok: false, error: `${file} cannot be written (${err.code ?? err.message})` }; }
    return { ok: true, kinds: prefs() };
  };
  const supported = () => { try { return !!Notification && (typeof Notification.isSupported !== 'function' || Notification.isSupported()); } catch { return false; } };

  function show({ title, body = '', target = null }) {
    const n = new Notification({ title: String(title).slice(0, 120), body: String(body ?? '').slice(0, 220) });
    n.on?.('click', () => onClick(target));
    n.show();
    return n;
  }
  // { kind, id, title, body, target, delayMs, still, always } — always: said once although its kind is turned off; still(): whether it is still true when the delay is over
  function event(ev) {
    const id = `${ev.kind}:${ev.id}`;
    if (told.has(id) || waiting.has(id)) return { ok: false, why: 'already' };
    if (!KINDS.some((k) => k.id === ev.kind)) return { ok: false, why: 'kind' };
    const fire = () => {
      if (told.has(id)) return { ok: false, why: 'already' };
      waiting.delete(id);
      if (ev.still && !ev.still()) return { ok: false, why: 'gone' };
      told.add(id);
      if (!prefs()[ev.kind] && !ev.always) return { ok: false, why: 'off' };
      if (!supported()) return { ok: false, why: 'unsupported' };
      try { show(ev); log(ev); return { ok: true }; } catch { return { ok: false, why: 'error' }; }
    };
    if (ev.delayMs > 0) { waiting.set(id, setTimer(fire, ev.delayMs)); return { ok: true, waiting: true }; }
    return fire();
  }
  // a waiting notification whose subject has gone (answered, closed) is dropped
  function cancel(kind, id) { const k = `${kind}:${id}`; const t = waiting.get(k); if (t) { clearTimer(t); waiting.delete(k); } }

  // Settings' "send a test notification": macOS does not say whether Test Lab may notify, so Test Lab watches what the
  // notification reports: "failed" means it was refused; "show" means macOS took it (it may still be hidden when
  // notifications for Test Lab are off or Focus is on, which nothing tells an app).
  // the system that shows notifications, by name
  const OS = process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? 'Windows' : 'The system';
  function test({ waitMs = 3000 } = {}) {
    return new Promise((resolve) => {
      if (!supported()) { resolve({ ok: false, state: 'unsupported', text: 'This computer does not support notifications from Test Lab.' }); return; }
      let n; let done = false;
      const end = (r) => { if (done) return; done = true; clearTimer(timer); resolve(r); };
      const timer = setTimer(() => end({ ok: false, state: 'silent', text: `${OS} did not confirm the notification. Notifications for Test Lab are probably off.` }), waitMs);
      try {
        n = new Notification({ title: 'Test Lab', body: 'Notifications work: this is how Test Lab tells you a run needs you.' });
        n.on?.('show', () => end({ ok: true, state: 'shown', text: 'Sent. If you did not see it, notifications for Test Lab are off or a Focus mode is on.' }));
        n.on?.('failed', (_e, error) => end({ ok: false, state: 'failed', text: `${OS} refused it${error ? ` (${String(error).slice(0, 160)})` : ''}. Notifications for Test Lab are off.` }));
        n.on?.('click', () => onClick({ screen: 'settings' }));
        n.show();
      } catch (err) { end({ ok: false, state: 'failed', text: `It could not be sent: ${String(err.message ?? err).slice(0, 160)}` }); }
    });
  }
  return { event, cancel, test, prefs, setKind, kinds: KINDS };
}

module.exports = { createNotifier, KINDS, NEED_DELAY_MS };
