// A window with another one all over it, and how often it draws meanwhile: for tests/windows.test.js (part "covered").
// Loaded by tests/window.js for START, what every window of the checks is started with; run by Electron it is the app.
'use strict';
// Windows tells Chromium which windows are covered whole by others, and those draw nothing until they are seen again: no
// frame, no picture, no answer to a press. Nobody misses that, but a check's window is shown without coming to the front,
// and whatever lay over it stopped the step ("the window does not answer Input.dispatchMouseEvent … 0 frames in a second").
const START = process.platform === 'win32' ? ['--disable-features=CalculateNativeWinOcclusion'] : [];
module.exports = { START };
if (process.versions.electron && process.env.TEST_LAB_COVERED) {
  const { app, BrowserWindow } = require('electron'); const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  app.whenReady().then(async () => {
    const page = (c) => `data:text/html,<body style="background:${c}">x`; const at = { x: 40, y: 40, width: 500, height: 400, show: false, backgroundColor: '#123456' };
    const under = new BrowserWindow({ ...at, webPreferences: { backgroundThrottling: false } }); under.showInactive(); await under.loadURL(page('red'));
    const frames = () => under.webContents.executeJavaScript(`new Promise((ok) => { let n = 0; const f = () => { n += 1; requestAnimationFrame(f); }; requestAnimationFrame(f); setTimeout(() => ok(n), 1000); })`);
    const alone = await frames(); const over = new BrowserWindow({ ...at, x: 20, y: 20, width: 560, height: 460, alwaysOnTop: true }); await over.loadURL(page('blue')); over.showInactive();
    let covered = null; for (let i = 0; i < 8 && covered !== 0; i += 1) { await wait(500); covered = await frames(); } // (Windows says it a moment later)
    console.log(`[covered] ${JSON.stringify({ alone, covered })}`); app.exit(0);
  });
}
