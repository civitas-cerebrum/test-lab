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
function holdScroll(root, draw) {
  const list = root?.querySelector('.s-list'); const stood = list ? spotsOf(list) : null; // (steady.js: a press right after the rows moved)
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
  if (stood) rowsMoved(stood, root.querySelector('.s-list'));
  return r;
}
