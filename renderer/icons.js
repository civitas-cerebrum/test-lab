/* One icon set for every icon-only control: a 16px viewBox, 1.8 stroke, round caps, drawn in currentColor.
   An icon button always carries its name as aria-label and tooltip; the svg itself is hidden from assistive tech. */
'use strict';

const ICON = {
  play: '<path d="M5 3.2v9.6L12.8 8z" fill="currentColor"/>',
  pause: '<rect x="4" y="3.2" width="2.6" height="9.6" rx=".6" fill="currentColor" stroke="none"/><rect x="9.4" y="3.2" width="2.6" height="9.6" rx=".6" fill="currentColor" stroke="none"/>',
  stop: '<rect x="3.5" y="3.5" width="9" height="9" rx="1.2" fill="currentColor"/>',
  replay: '<path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9"/><path d="M3.5 1.8v2.8h2.8"/>',
  restart: '<path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9"/><path d="M12.5 1.8v2.8H9.7"/>',
  close: '<path d="M4 4l8 8M12 4l-8 8"/>',
  popout: '<path d="M9.5 2.5h4v4"/><path d="M13.5 2.5 7.5 8.5"/><path d="M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3"/>',
  gear: '<circle cx="8" cy="8" r="2.2"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"/>',
  help: '<circle cx="8" cy="8" r="6.2"/><path d="M6.3 6.2a1.8 1.8 0 1 1 2.4 1.7c-.5.2-.7.6-.7 1.1v.4"/><circle cx="8" cy="11.6" r=".4" fill="currentColor"/>',
  search: '<circle cx="6.8" cy="6.8" r="4.6"/><path d="M10.3 10.3 14 14"/>',
  chevron: '<path d="M4.5 6.2 8 9.8l3.5-3.6"/>',
  // a clock with a plus: add to the queue; the same clock filled: queued (removes it from the queue)
  queue: '<circle cx="7" cy="7.4" r="5.2"/><path d="M7 4.6v2.8l1.8 1.2"/><path d="M12.6 10.4v4.2M10.5 12.5h4.2"/>',
  queued: '<circle cx="7.6" cy="8" r="6" fill="currentColor"/><path d="M7.6 4.8v3.4l2.2 1.4" style="stroke: var(--bg, #0b0d10)"/>',
};
const icon = (name) => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON[name] ?? ''}</svg>`;
// attrs: the button's action attributes, already escaped
const ibtn = (name, label, attrs = '', cls = '') => `<button type="button" class="icon-btn ${cls}" ${attrs} title="${esc(label)}" aria-label="${esc(label)}">${icon(name)}</button>`;

// Two clicks at one place are one wish: when the page changed in between, the second does not press what has just
// appeared there. The same button may be pressed twice.
(() => {
  const what = (e) => { const c = e.target?.closest?.('button, a, input, select, textarea, summary, [role=button], [data-s]'); return c ? `${c.tagName}#${c.id}${[...c.attributes].filter((a) => a.name.startsWith('data-')).map((a) => `[${a.name}=${a.value}]`).join('')}` : null; };
  let last = null;
  document.addEventListener('click', (e) => {
    if (!e.isTrusted || !e.detail) return; // the keyboard's, or a script's
    const at = { x: e.clientX, y: e.clientY, t: e.timeStamp, what: what(e) }; const was = last; last = at;
    if (!was || !at.what || at.what === was.what || Math.hypot(at.x - was.x, at.y - was.y) > 6 || !(e.detail > 1 || at.t - was.t < 500)) return;
    last = { ...at, what: was.what }; e.preventDefault(); e.stopImmediatePropagation();
  }, true);
})();

// A confirmation over the window: a question, what it does, and the buttons (each with data-dlg). Resolves with the
// data-dlg of the button pressed, or null on Esc or a click outside. The second half of a double click does
// nothing: it neither closes the dialog nor presses what happens to be under it. One click on a button works at once.
const DIALOG_SETTLES = 500;
function confirmDialog(html, buttons) {
  const el = document.getElementById('overlay'); const opener = document.activeElement; const from = [document.getElementById('sheet'), document.getElementById('studio')].map((root) => [root, focusMark(root)]).find(([, m]) => m);
  return new Promise((resolve) => {
    const opened = performance.now(); let press = null;
    const done = (v) => { el.innerHTML = ''; el.onclick = null; el.onpointerdown = null; document.removeEventListener('keydown', key, true); if (from) refocus(from[0], from[1]); else if (opener?.isConnected && opener !== document.body) opener.focus({ preventScroll: true }); resolve(v); };
    const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); } else if (e.repeat && e.key === 'Enter') e.preventDefault(); };
    el.innerHTML = `<div class="scrim"><div class="dialog" role="dialog" aria-modal="true">${html}<div class="row">${buttons.map(([v, label, cls = '']) => `<button type="button" class="btn ${cls}" data-dlg="${esc(v)}">${esc(label)}</button>`).join('')}</div></div></div>`;
    // the keyboard starts on the safe choice (the first button), so Enter or Space never stops or discards by accident
    el.querySelector('[data-dlg]:not(.danger)')?.focus();
    el.onpointerdown = (e) => { press = { at: performance.now(), on: e.target }; };
    el.onclick = (e) => {
      if (e.detail > 1 || (e.detail > 0 && !press)) return; // the rest of a double click, or a press from before the dialog (detail 0: the keyboard)
      const b = e.target.closest('[data-dlg]'); if (b) return done(b.dataset.dlg);
      if (e.target.classList.contains('scrim') && (!press || (press.on === e.target && press.at - opened > DIALOG_SETTLES))) done(null);
    };
    document.addEventListener('keydown', key, true);
  });
}
