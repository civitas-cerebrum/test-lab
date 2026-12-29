// Activity logs keep their place through a redraw. Panels redraw whole (innerHTML) on run events and status
// refreshes; a replaced log starts scrolled to the top, its oldest line. `holdScroll(root, draw)` notes every log
// under root first: one that was at its end (or new) follows the newest line after the redraw, one the person
// scrolled up in stays where it was.
const LOG_SEL = '.s-log, .t-log, .c-log, #t-actlog, #run-con-log';
// A trackpad scrolls in small steps and a live run redraws every few hundred ms: "near the end" alone would read a
// small scroll up as still following and snap it back. A log the person scrolled up in (wheel up) is theirs until
// they scroll back down to its end.
// Which way a log moved is read from its last position, not from how far it is from the end: Chromium animates a
// wheel step (smooth scrolling), so the first frames of a scroll up are still within a few px of the end, and
// reading those as "back at the end" undid the scroll up the wheel had just marked. Only a scroll down that reaches
// the end gives the log back to following; a scroll up away from the end (the wheel, a scrollbar drag, keys) marks it.
const lastTop = new WeakMap();
const fromEnd = (l) => l.scrollHeight - l.scrollTop - l.clientHeight;
document.addEventListener('wheel', (e) => { const l = e.target?.closest?.(LOG_SEL); if (l && e.deltaY < 0) l.dataset.away = '1'; }, { capture: true, passive: true });
document.addEventListener('scroll', (e) => {
  const l = e.target; if (!l?.matches?.(LOG_SEL)) return;
  const was = lastTop.get(l) ?? l.scrollTop; lastTop.set(l, l.scrollTop);
  if (l.scrollTop < was - 0.25 && fromEnd(l) >= 4) l.dataset.away = '1';
  else if (l.scrollTop > was && fromEnd(l) < 4) delete l.dataset.away;
}, { capture: true, passive: true });
// The list of tickets is sorted by what each is doing: one that starts running goes to the top, and every row below it moved
// down between the aim and the press, which then opened another ticket. So the row under the pointer stays under it over a
// redraw (steady.js knows it), with room added at an end where the list has nothing to scroll. When the pointer has left the
// list, that goes, and the list stands where it stood, unless the person scrolled it meanwhile.
let rowKept = null; // { base: where the list stood before, set: where it was put }
function letRow() {
  const l = document.querySelector('#studio .s-list'); const k = rowKept; rowKept = null; if (!l || !k) return;
  const above = (parseFloat(l.style.paddingTop) || 0) - (l.style.paddingTop ? LIST_PAD : 0); const mine = Math.abs(l.scrollTop - k.set) < 1; const at = l.scrollTop;
  l.style.paddingTop = l.style.paddingBottom = ''; l.scrollTop = mine ? k.base : at - above;
}
const LIST_PAD = 6; // .s-list's own, in style.css
function keepRow(root, m, was) {
  const l = root?.querySelector('.s-list'); if (!l || !m) return letRow(); const e = l.querySelectorAll(m.sel)[m.i]; if (!e) return letRow();
  const box = l.getBoundingClientRect(); const r = e.getBoundingClientRect(); const by = r.top - m.top;
  if (Math.abs(by) < 1 || m.top < box.top - 1 || m.top + r.height > box.bottom + 1) return; // (no longer a place in the list: a banner came above it)
  rowKept ??= { base: was }; const to = l.scrollTop + by; const room = l.scrollHeight - l.clientHeight;
  if (to < 0) l.style.paddingTop = `${LIST_PAD - to}px`; else if (to > room) { const empty = Math.max(0, box.bottom - LIST_PAD - l.lastElementChild.getBoundingClientRect().bottom); l.style.paddingBottom = `${LIST_PAD + Math.ceil(empty + to - room)}px`; } // (empty: a short list does not fill its place)
  l.scrollTop = Math.max(0, to); rowKept.set = l.scrollTop;
}
window.addEventListener('pointermove', (e) => { if (rowKept && !e.target?.closest?.('.s-list')) letRow(); }, { capture: true, passive: true });
document.documentElement.addEventListener('pointerleave', () => letRow());
function holdScroll(root, draw) {
  const list = root?.querySelector('.s-list'); const under = list ? pointerMark(list) : null; const stood = list?.scrollTop ?? 0;
  const key = (x, i) => x.id || `${x.className}#${i}`;
  const before = new Map();
  // a scroll up whose scroll event has not been delivered yet (the redraw came first) counts as one
  const away = (x) => !!x.dataset.away || x.scrollTop < (lastTop.get(x) ?? x.scrollTop) - 0.25;
  if (root) [...root.querySelectorAll(LOG_SEL)].forEach((x, i) => before.set(key(x, i), { end: !away(x) && fromEnd(x) < 80, top: x.scrollTop, away: away(x) }));
  const r = draw();
  if (root) {
    [...root.querySelectorAll(LOG_SEL)].forEach((x, i) => {
      const was = before.get(key(x, i));
      if (was?.away) x.dataset.away = '1';
      x.scrollTop = !was || was.end ? x.scrollHeight : was.top; lastTop.set(x, x.scrollTop);
    });
  }
  if (list) keepRow(root, under, stood);
  return r;
}
