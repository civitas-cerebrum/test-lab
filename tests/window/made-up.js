// A step that puts made-up state on the page (tickets, the coordinator, what Settings read) for longer than one script
// holds the page's own looks back meanwhile: an answer under way, or one asked for because something changed, came over
// what was put there, on a slow computer only, and the check then blamed the page. Use it as
//   const madeUp = require('./made-up')(js);   await madeUp(async () => { …put it there, look… })();
// Before the part, one look of each kind is waited for: they are answered in the order asked, so older ones are in. After
// it, everything is read and drawn afresh. madeUp.free() ends it early, without a draw, for a press that needs the real page.
// { settings: true } holds what Settings read too, for a part that begins with Settings open: opening it needs that look.
module.exports = (js) => {
  const hold = (settings) => js(`(async () => {
    const real = window.__looks = { loadStatus, loadStudio, refreshHealth, loadAppInfo }; loadStatus = loadStudio = refreshHealth = async () => {}; if (${settings}) loadAppInfo = async () => {};
    await real.refreshHealth(); if (${settings}) await real.loadAppInfo(); await real.loadStudio(); await real.loadStatus();
  })()`);
  const free = (draw) => js(`(async () => {
    const real = window.__looks; if (!real) return; delete window.__looks; ({ loadStatus, loadStudio, refreshHealth, loadAppInfo } = real); if (!${draw}) return;
    await loadStudio(); await refreshHealth(); if (studio.open) renderStudio(); else renderStatus(); renderPill(); if (sheet.mode === 'settings') { await loadAppInfo(); renderSheet(); }
  })()`);
  const madeUp = (fn, { settings = false } = {}) => async (...a) => { await hold(settings); try { return await fn(...a); } finally { await free(true); } };
  return Object.assign(madeUp, { free: () => free(false) });
};
