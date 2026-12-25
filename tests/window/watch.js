// Stands between tests/window.js and a step (TEST_LAB_HARNESS is this file, TEST_LAB_STEP_FILE the step). It tells the
// runner what the app is doing, so a step that hangs says where: once a second the main process notes that it is
// alive, how far the app is, and whether the window answers. A main process that is stuck stops noting.
'use strict';
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app, product) => {
  const file = process.env.TEST_LAB_BEAT; let phase = 'the step runs'; let page = 'not asked yet'; let asked = 0;
  const beat = () => { try { fs.writeFileSync(file, JSON.stringify({ at: Date.now(), phase, page, pid: process.pid })); } catch { /* the next one */ } };
  const to = (p) => { phase = p; beat(); };
  const wc = win.webContents;
  const ask = async () => {
    if (asked || win.isDestroyed()) return; asked = Date.now();
    try { await wc.executeJavaScript('1'); page = 'the window answers'; } catch { page = 'the window is gone'; } asked = 0;
  };
  if (file) {
    beat(); setInterval(() => { if (asked && Date.now() - asked > 5000) page = `the window has not answered for ${Math.round((Date.now() - asked) / 1000)} s`; ask(); beat(); }, 1000).unref?.();
    app.on('before-quit', () => to('asked to quit')); app.on('will-quit', () => to('will quit')); app.on('quit', () => to('quitting: only the teardown is left')); process.on('exit', () => to('the process ends'));
  }
  // An error nobody caught in the main process: Electron shows it in a box and waits for a click. Nobody clicks here, so
  // the step stood still until its time was up, at whatever line it happened to be. It is said, and the step ends.
  process.on('uncaughtException', (err) => { console.log(`[h] FAILED an error nobody caught in the main process (a person gets a box with it): ${err?.stack ?? err}`); app.exit(1); });
  app.on('child-process-gone', (_e, d) => console.log('[h] a helper process ended:', d.type, d.reason, d.exitCode));
  wc.on('render-process-gone', (_e, d) => console.log('[h] the window\'s process ended:', d.reason, d.exitCode));
  // Two steps on Windows stood still where a picture of the window was asked for; why is not known (120,000 pictures in a
  // row all came). When one is late this says so and whether the window answers, asks it to draw, and fails by name.
  const capture = wc.capturePage.bind(wc);
  wc.capturePage = async (...a) => {
    const was = phase; to('taking a picture'); const t0 = Date.now(); let nudge; let late;
    try {
      return await Promise.race([capture(...a), new Promise((_, no) => {
        nudge = setInterval(() => { console.log(`[h] a picture has been out for ${Math.round((Date.now() - t0) / 1000)} s (${page}); the window is asked to draw`); try { wc.invalidate(); } catch { /* gone */ } }, 3000);
        late = setTimeout(() => no(new Error(`the window gave no picture within 30 s (${page})`)), 30_000);
      })]);
    } finally { clearInterval(nudge); clearTimeout(late); to(was); }
  };
  return require(path.resolve(process.env.TEST_LAB_STEP_FILE))(win, app, product);
};
