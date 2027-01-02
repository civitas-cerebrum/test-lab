/* The page holds still while a hand is on it. A press starts with mousedown, which ends the typing in a box: its `change`
   used to redraw the page at once, so the button came up over a new element and the click was lost (the same for Tab: the
   box it was going to was gone). Redraws asked for during a press or a Tab wait until it is over; a click's own handlers
   draw right away. Also: which control has the focus, so a redraw can give it back. */
'use strict';

const steady = { by: null, waiting: new Map(), timer: null };
// first line of a redraw: true when it has to wait (it is then done, once, when the press is over)
function redrawLater(name, draw) {
  if (steady.by) { steady.waiting.set(name, draw); return true; }
  steady.waiting.delete(name); return false;
}
function letGo() { steady.by = null; clearTimeout(steady.timer); for (const [name, draw] of [...steady.waiting]) if (steady.waiting.delete(name)) draw(); }
function hold(by) { steady.by = by; clearTimeout(steady.timer); if (by !== 'tab') steady.timer = setTimeout(letGo, 5000); } // a release that never arrives must not freeze the page
window.addEventListener('pointerdown', (e) => { if (e.button === 0) hold('press'); }, true);
window.addEventListener('pointerup', () => { if (steady.by === 'press') setTimeout(letGo, 0); }, true); // the click comes right after this, before the timer
window.addEventListener('click', () => { if (steady.by) { steady.by = null; setTimeout(letGo, 0); } }, true); // what the click does draws at once
window.addEventListener('pointercancel', () => setTimeout(letGo, 0), true);
window.addEventListener('pointermove', (e) => { if (steady.by === 'press' && !e.buttons) letGo(); }, true);
// (another window that comes to the front during a press does not end it: the release still comes here, and a redraw before it
// took the button away under it. When it does not come, the page waits a second, no longer)
window.addEventListener('blur', () => { if (steady.by === 'press') { clearTimeout(steady.timer); steady.timer = setTimeout(letGo, 1000); } else if (steady.by) setTimeout(letGo, 0); });
// a dropdown keeps the release for itself: choosing in it, or any key, ends the press
window.addEventListener('change', (e) => { if (steady.by === 'press' && e.target?.tagName === 'SELECT') { steady.by = null; setTimeout(letGo, 0); } }, true);
// A closed dropdown changes with every letter typed at it, and on Windows with every arrow: on the way to "live2" it was
// "live" for a moment, and that was saved, and a run started there. So what keys choose is taken like typed text: when the
// box is left, or with Enter. Until then it is only shown, also over a redraw (focusMark, refocus). A choice made with the
// mouse counts at once. Not for the setup (data-b: nothing of it counts before Save) nor a choice with a button of its own.
const byKeys = { on: false, before: null, choice: null }; // choice: { el, was } shown and not taken yet
const TAKES_AT_ONCE = '[data-b], [data-env-pick]';
function takeChoice() {
  const c = byKeys.choice; byKeys.choice = null; if (!c?.el.isConnected || c.el.value === c.was) return;
  c.el.dispatchEvent(new Event('change', { bubbles: true }));
}
window.addEventListener('pointerdown', () => { byKeys.on = false; }, true);
window.addEventListener('keydown', (e) => {
  if (e.target?.tagName !== 'SELECT' || e.key === 'Tab') return; if (!byKeys.choice) byKeys.before = e.target.value;
  byKeys.on = e.key !== 'Enter'; if (e.key === 'Enter' && byKeys.choice?.el === e.target) { e.preventDefault(); takeChoice(); }
}, true);
window.addEventListener('change', (e) => {
  if (!e.isTrusted || e.target?.tagName !== 'SELECT' || e.target.matches(TAKES_AT_ONCE)) return; // (takeChoice's own is not trusted)
  if (!byKeys.on) { byKeys.choice = null; return; }
  e.stopImmediatePropagation(); if (byKeys.choice?.el !== e.target) byKeys.choice = { el: e.target, was: byKeys.before };
}, true);
// (a redraw takes the box away, and another window comes to the front: neither is leaving it)
window.addEventListener('focusout', (e) => { if (byKeys.choice?.el === e.target && !byKeys.redraw && !sheet.drawing && !studio.drawing && document.activeElement !== e.target) takeChoice(); }, true);
// One press of a key is one action. A key held past the keyboard's repeat delay sends keydown again and again, and
// Enter on a button is a click each time: "Run test" held a moment too long went on to press the Pause and Resume
// buttons that took its place. Enter (anywhere but in a text being written) and Space on a control count once, until
// the key has come up; this listener is the first to see a key, so no handler of the page gets the repeats.
const heldKeys = new Map(); // key → when it last went down (a keyup that never arrives must not mute the key: a second on, it counts again)
const writesText = (el) => !!el && (el.tagName === 'TEXTAREA' || el.isContentEditable); // a terminal's keys go to its textarea
window.addEventListener('keydown', (e) => {
  if ((e.key !== 'Enter' && e.key !== ' ') || !e.isTrusted) return; // a keyboard's keys; an event a script makes is one press
  const again = e.repeat || Date.now() - (heldKeys.get(e.key) ?? 0) < 1000; heldKeys.set(e.key, Date.now());
  if (!again || writesText(e.target)) return;
  if (e.key === ' ' && !e.target?.matches?.(PRESSED_BY_KEY)) return; // spaces held in a box are typed
  e.preventDefault(); e.stopImmediatePropagation();
}, true);
window.addEventListener('keyup', (e) => { heldKeys.delete(e.key); }, true);
window.addEventListener('blur', () => heldKeys.clear());
// Space (and Enter) held on a button is a press too: its click comes when the key goes up, on the button that had it down
const PRESSED_BY_KEY = 'button, summary, a, [role=button], [role=link], input[type=checkbox], input[type=radio]';
window.addEventListener('keyup', (e) => { if (steady.by === 'key' && (e.key === ' ' || e.key === 'Enter')) setTimeout(letGo, 0); }, true);
window.addEventListener('keydown', (e) => { if (e.key === 'Tab' && !e.isComposing) { hold('tab'); setTimeout(letGo, 0); } else if ((e.key === ' ' || e.key === 'Enter') && e.target?.matches?.(PRESSED_BY_KEY)) hold('key'); else if (steady.by === 'press') { steady.by = null; setTimeout(letGo, 0); } }, true);

// A word typed at a closed dropdown is one choice: a box drawn anew has forgotten its first letters, and "live2" stopped at
// "live". So a redraw waits as long as the browser waits for the next letter (a second), or until another key or a press.
window.addEventListener('keydown', (e) => {
  if (e.target?.tagName !== 'SELECT') return; const letter = e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey;
  if (letter && (!steady.by || steady.by === 'word')) { hold('word'); clearTimeout(steady.timer); steady.timer = setTimeout(letGo, 1000); } else if (!letter && steady.by === 'word') { steady.by = null; setTimeout(letGo, 0); }
}, true);

// Every key in a terminal is its session's. One that is attached to nothing (a stopped coordinator's, kept to be read) is a
// part of the page like any other: Tab and Esc leave it, and the page's shortcuts work.
const deadTerm = (e) => !!e?.closest?.('#chat-console') && !con.attached;
const inTerm = (e) => !!e?.closest?.('#chat-console, #session-console') && !deadTerm(e);
// A terminal takes the keyboard by itself only when the person has it nowhere else: not under Settings, a question or a
// preview, and not out of a box they are writing in (a session can come up long after it was asked for).
function termFocus(term) {
  if (document.querySelector('#overlay .dialog, #coord-dialog, #sheet:not([hidden])') || state.viewer) return;
  const a = document.activeElement; if (a?.matches?.('input, textarea, select') && !a.closest('#chat-console, #session-console')) return;
  term?.focus();
}

// Tab reaches what a click opens: a link without an address (Test Lab opens it itself) is no stop for the browser, so it is
// made one, wherever it is drawn, and Enter presses it.
const LINKS = 'a:not([href]), span.jira[data-ext]';
function reach(root) { for (const e of [...(root.matches?.(LINKS) ? [root] : []), ...root.querySelectorAll(LINKS)]) if (!e.hasAttribute('tabindex') && !e.parentElement?.closest('a, button')) { e.tabIndex = 0; e.setAttribute('role', 'link'); } }
new MutationObserver((l) => { for (const m of l) for (const n of m.addedNodes) if (n.nodeType === 1 && n.isConnected) reach(n); }).observe(document.documentElement, { childList: true, subtree: true });
document.addEventListener('keydown', (e) => { if (e.key !== 'Enter' || e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || !e.target.matches?.(LINKS)) return; e.preventDefault(); e.stopImmediatePropagation(); e.target.click(); }, true);

// The focused control of a part of the page, as something that can be found again after a redraw: its id, or its data
// attributes and which of those it is; the caret of a box goes with it. When the last redraw had to let the focus go
// (a button is disabled while it works), that one is still looked for.
const lost = { root: null, mark: null };
for (const kind of ['focusin', 'pointerdown']) window.addEventListener(kind, () => { lost.mark = null; }, true);
function focusMark(root) {
  const e = document.activeElement; if (!root) return null;
  if (!e || e === document.body) return lost.root === root ? lost.mark : null;
  if (!root.contains(e)) return null;
  const data = [...e.attributes].filter((a) => a.name.startsWith('data-')).map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join('');
  const sel = e.id ? `#${CSS.escape(e.id)}` : `${e.tagName.toLowerCase()}${data}${e.type === 'radio' ? `[value="${CSS.escape(e.value)}"]` : ''}`;
  const box = /^(INPUT|TEXTAREA)$/.test(e.tagName) && typeof e.selectionStart === 'number';
  // a number box tells nobody where its caret is: only whether all of it was selected, as after Tab, can be seen
  const blind = e.tagName === 'INPUT' && !box && ['number', 'email'].includes(e.type); const all = blind && !!e.value && String(document.getSelection()) === e.value;
  return { sel, blind: blind ? (all ? 'all' : 'end') : null, i: [...root.querySelectorAll(sel)].indexOf(e), text: data || e.id ? null : e.textContent, row: e.closest('.jkrow, .jrow')?.dataset.key ?? null, key: e.closest('[data-key]')?.dataset.key ?? null, group: e.closest('[data-group]')?.dataset.group ?? null, writes: writesText(e) || box || blind, part: e.closest('.runctl') ? 'run' : e.closest('#pin') ? 'pin' : null, caret: box ? [e.selectionStart, e.selectionEnd, e.selectionDirection] : null, top: e.scrollTop, choice: byKeys.choice?.el === e ? { of: byKeys.choice, value: e.value } : null };
}
// What moves by itself between the aim and the press: the list of tickets is sorted by what each is doing, so one that starts
// running goes to the top and the rows below it move down; in Settings the project's folder and Jira answer late, and what
// they say is drawn above the button a person is going to press. The press opened another ticket, or changed something else.
// So a press that comes too soon after such a move for a person to have seen it, where the pointer already was, counts only
// for the control that stood there before: when that is still there, as usual; when another stands there now, for nothing. A
// press can be lost so, but never changes, saves or sends what nobody aimed at. A row of the ticket list alone is still
// opened when it slid away: it only shows a ticket. The list and the page themselves stand as they would by themselves,
// wherever the pointer rests. What the person changed (typed in the search, a filter, a key) is no surprise: the next press
// counts at once for what stands there.
const SEEN_MS = 400; const NEAR_PX = 40; let moves = []; let meant = null; // moves: what stood where in which part, and when it changed; meant: { row } of a press that is not for what stands there now
const pointer = { x: 0, y: 0 }; for (const kind of ['pointermove', 'pointerdown', 'wheel']) window.addEventListener(kind, (e) => { pointer.x = e.clientX; pointer.y = e.clientY; }, { capture: true, passive: true });
const OWN_MS = 100; let acted = 0; for (const kind of ['keydown', 'input', 'change', 'click']) window.addEventListener(kind, (e) => { if (e.isTrusted) acted = Date.now(); }, true); // (a click may save what was typed before it draws; what Jira answers later is a surprise again)
const MOVING = { list: '#studio .s-list', sheet: '#sheet' }; const CONTROLS = 'button, a, input, select, textarea, summary, label';
// every control a person can see in a part (one in a shut fold has a place too, and is not drawn), with its name: what tells
// it from the others and what a press on it would do, so also its words, whether it is on, and the row it belongs to. Two of
// the same name are told apart by their order. A label is pressed for its box. A ticket's row is the ticket, whatever it says.
const ROW = '.s-ticket'; const valueIn = (e) => (e?.matches('input:not([type=password]):not([type=checkbox]):not([type=radio])') ? e.value : '');
function nameOf(e) {
  const data = `${e.tagName}#${e.id} ${[...e.attributes].filter((a) => a.name.startsWith('data-')).map((a) => `${a.name}=${a.value}`).join(' ')}`; if (e.matches(ROW)) return data;
  const near = e.closest('.s-row, .frow2, .perm, .jkrow, label'); return [data, /^(SELECT|TEXTAREA)$/.test(e.tagName) ? '' : e.textContent, e.ariaLabel, e.ariaPressed, e.ariaChecked, e.checked, near?.textContent, ...[...(near?.querySelectorAll('input') ?? [])].map(valueIn)].join('|');
}
function controlsOf(root) {
  const seen = new Map(); const names = new Map(); const all = [...root.querySelectorAll(CONTROLS)].filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => ({ e, own: e.control ?? e }));
  for (const { own } of all) if (!names.has(own)) { const n = nameOf(own); seen.set(n, (seen.get(n) ?? 0) + 1); names.set(own, `${n} ${seen.get(n)}`); }
  return all.map((c) => ({ ...c, row: c.own.matches(ROW), name: names.get(c.own) }));
}
function spotsOf(root) {
  const b = root.getBoundingClientRect(); const body = root.querySelector('.s-body'); const c = body?.getBoundingClientRect(); // (what is scrolled out of sight was not aimed at)
  return controlsOf(root).map(({ e, row, name }) => { const r = e.getBoundingClientRect(); const inner = c && body.contains(e); return { name, row, left: r.left, right: r.right, top: Math.max(r.top, b.top, inner ? c.top : r.top), end: Math.min(r.bottom, b.bottom, inner ? c.bottom : r.bottom) }; }).filter((s) => s.end > s.top && s.right > s.left);
}
const spotAt = (spots, x, y) => spots.findLast((s) => x >= s.left && x < s.right && y >= s.top && y < s.end) ?? null; // (the last: a button in a row, not the row)
// around a redraw of a part: const stood = standing(part); …draw…; partMoved(part, stood). `same`: it is still the same page
const standing = (part) => { const root = document.querySelector(MOVING[part]); return root ? Object.assign(spotsOf(root), { own: Date.now() - acted < OWN_MS }) : null; };
function partMoved(part, stood, same = true) {
  const now = same && stood ? standing(part) : null; const at = Date.now(); moves = moves.filter((m) => at - m.at < SEEN_MS && (now || m.part !== part)); if (!now) return; // another page: nobody aimed at it before it came
  if (now.length === stood.length && now.every((s, i) => s.name === stood[i].name && Math.abs(s.top - stood[i].top) < 1)) return;
  if (stood.own) moves = moves.filter((m) => m.part !== part); else moves.push({ part, at, spots: stood, x: pointer.x, y: pointer.y });
}
window.addEventListener('wheel', () => { moves = []; }, { capture: true, passive: true }); // (scrolled by the person: they look at where it stands now)
window.addEventListener('pointerdown', (e) => {
  meant = null; if (e.button !== 0) return; const root = (m) => e.target?.closest?.(MOVING[m.part]); // (not the rows that moved behind an open Settings or a question)
  const m = moves.find((x) => Date.now() - x.at < SEEN_MS && Math.hypot(x.x - e.clientX, x.y - e.clientY) <= NEAR_PX && root(x)); if (!m) return;
  const spot = spotAt(m.spots, e.clientX, e.clientY); const here = e.target.closest(CONTROLS); const name = here ? controlsOf(root(m)).find((c) => c.e === here)?.name ?? null : null;
  if (name !== (spot?.name ?? null)) meant = { row: spot?.row ? spot.name : null };
}, true);
window.addEventListener('mousedown', (e) => { if (meant) e.preventDefault(); }, true); // the keyboard does not go there, and no dropdown opens
window.addEventListener('click', (e) => {
  const m = meant; meant = null; if (!m || !e.isTrusted || !e.detail) return; e.preventDefault(); e.stopImmediatePropagation(); // (a key's click has no detail)
  const find = () => { const list = m.row && document.querySelector(MOVING.list); return list ? controlsOf(list).find((c) => c.row && c.name === m.row)?.own : null; };
  find()?.focus({ preventScroll: true }); find()?.click(); // (looked for again: the box that was left may be saved, and drawn again)
}, true);
// Where the keyboard goes when an action took its control away, so that it is never nowhere: to what came in its place,
// which is something to read or to choose (after a run control: the run control now in its place). Not out of a box that
// was written in: the next letters are not meant for anything else.
const land = (e) => { if (e && e.tabIndex < 0 && !e.hasAttribute('tabindex')) e.tabIndex = -1; return e; };
const seenOne = (root, ...sels) => { for (const s of sels) { const e = s && [...root.querySelectorAll(s)].find((x) => !x.disabled && x.checkVisibility()); if (e) return land(e); } return null; };
function nextPlace(root, m) {
  if (m.writes) return null;
  if (root.id === 'sheet') return seenOne(root, m.group && `[data-group="${CSS.escape(m.group)}"]`, '.s-body');
  if (m.sel.includes('[data-s="session-stop"]')) { const e = seenOne(root, '.ss-bar [data-s=session-continue]'); if (e) return e; } // (what is now in the place of Stop)
  // (a row of Jira's: the button that stands in the pressed one's place, else the row itself)
  if (m.row) { const row = CSS.escape(m.row); const e = [...root.querySelectorAll(`:is(.jkrow, .jrow)[data-key="${row}"] .acts button`)].at(-1) ?? seenOne(root, `.jknown[data-key="${row}"]`); if (e) return e; }
  return (m.part === 'run' ? seenOne(root, '.runctl button') : null) ?? seenOne(root, m.part && '#pin', '[data-s=session-reattach]', '[data-s=sessions-back]', m.key && `.s-ticket[data-key="${CSS.escape(m.key)}"]`, '#pin', '.s-ticket.on', '.ss-row.sel', '.s-ticket', '.ss-row', '#s-find');
}
// give the focus back: to the same control, else to its next place. Only when the redraw took it away.
function refocus(root, m) {
  if (!m || (document.activeElement && document.activeElement !== document.body && !root.contains(document.activeElement))) return;
  reach(root); const all = [...root.querySelectorAll(m.sel)]; let e = all[m.i] ?? all[0]; let same = true;
  if (!e || (m.text != null && e.textContent !== m.text)) { e = nextPlace(root, m); same = false; }
  if (m.choice && byKeys.choice === m.choice.of && m.choice.of.el !== e) { // chosen with keys and not taken yet: shown again, unless it is not on offer any more
    const on = same && [...e.options].some((o) => o.value === m.choice.value && !o.disabled); byKeys.choice = on ? { el: e, was: m.choice.of.was } : null; if (on) e.value = m.choice.value; m.choice = null;
  }
  if (!e || e.disabled) { lost.root = root; lost.mark = m; return; }
  if (document.activeElement !== e) e.focus({ preventScroll: true });
  if (same && m.caret) { try { e.setSelectionRange(...m.caret); } catch { /* not a text box */ } e.scrollTop = m.top; }
  if (same && m.blind) { if (m.blind === 'all') e.select?.(); else { const v = e.value; e.value = ''; e.value = v; } } // (written again, the caret stands after it; focus alone puts it in front, and what is typed next too)
  if (document.activeElement !== e) { lost.root = root; lost.mark = m; } else lost.mark = null;
}
