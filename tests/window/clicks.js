// Driven by tests/window.js; fictional data only. The setup, a first run and Settings as a hand does them: real presses
// and keys (tests/window/real.js), so a click the page swallows, or a focus that falls to the page, is a failure here.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const T = process.env.T; const repo = `${T}/prod1/repo`; const h = require('./real.js')(win); const { wait, js, until, click, key, insert, type, pick, focus, text } = h;
  const log = (...a) => console.log('[h]', ...a); const check = (ok, msg) => { if (!ok) throw new Error(msg); };
  const shot = async (name) => { await wait(120); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `clicks-${name}.png`), (await win.webContents.capturePage()).toPNG()); };
  const stored = () => JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'projects.json'), 'utf8')).projects[0];
  const soon = async (f, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await wait(60); } return false; };
  const step = () => text('.s-steps .on');
  let done = false; app.on('will-quit', () => { if (!done) log('FAILED Test Lab quit before the checks were through'); });
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      await h.start(); await wait(900); await until(`!!studio.builder && /ready/.test(document.querySelector('#s-ready')?.innerText ?? '')`);
      // k0 a link to the outside is recorded under the checks, never opened (the openers are sealed here as well)
      await click('.s-step a[data-href*="id.atlassian.com"]'); await js(`window.lab.reveal?.('/nope')`); const opened = global.testLabOpened ?? [];
      log('k0 the token link:', JSON.stringify(opened), '| reached the desktop:', JSON.stringify(h.sealed)); check(opened.some((u) => /id\.atlassian\.com/.test(u)) && !h.sealed.length, 'a click on a link opens something on this computer');
    } catch (err) { log('FAILED', err.stack ?? err); await shot('failed').catch(() => {}); }
    done = true; app.quit();
  });
};
