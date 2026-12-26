// Driven by tests/window.js. One Test Lab per data folder, and no test launch on the owner's data: launched from
// inside a running check, a second copy on the same (test) data folder must hand over to this one and quit, and a
// launch that sets part of a test setup without its own data folder must refuse to start. Every launch here also
// gets --user-data-dir on a throwaway folder, so even a broken guard could not reach the owner's real data.
const fs = require('node:fs'); const path = require('node:path'); const os = require('node:os');
const { spawn } = require('node:child_process');
module.exports = (win, app) => {
  // a copy this check started that did get running (the guard failed): it stops at once instead of checking again
  if (process.env.TEST_LAB_INSTANCE_CHILD && process.env.TEST_LAB_FAIL_START) { win.webContents.once('did-finish-load', async () => { console.log('[h] page:', String(await win.webContents.executeJavaScript('document.body.innerText')).replace(/\s+/g, ' ')); win.close(); }); return; } // (step 5: a start that breaks off)
  if (process.env.TEST_LAB_INSTANCE_CHILD) { console.log('[h] FAILED a second copy got running'); app.quit(); return; }
  const log = (...a) => console.log('[h]', ...a);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const launch = (env, ms = 30000) => new Promise((resolve) => {
    const safe = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-instance-'));
    const child = spawn(process.execPath, ['--use-mock-keychain', app.getAppPath(), `--user-data-dir=${safe}`], { env: { ...env, TEST_LAB_INSTANCE_CHILD: '1' } });
    let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), ms);
    child.on('exit', (code) => { clearTimeout(timer); resolve({ code, out, wrote: fs.readdirSync(safe).filter((f) => !/^(Singleton|Crashpad|DevToolsActivePort)/.test(f)) }); });
  });
  win.webContents.once('did-finish-load', async () => {
    try {
      // 1 a second launch on this check's own data folder: it hands over and quits; this one is told
      const second = await launch({ ...process.env });
      await wait(500);
      log('1 second launch, same data folder → exit', second.code, '| told the first:', global.testLabSecondLaunches ?? 0, '|', second.out.split('\n').find((l) => /already running/.test(l)) ?? '(no message)');
      if (second.code !== 0 || !/already running/.test(second.out) || (global.testLabSecondLaunches ?? 0) !== 1) throw new Error(`the second launch did not hand over: ${JSON.stringify(second)}`);
      // 2 part of a test setup, but no data folder of its own: refused before it touches any data
      const env = { ...process.env }; delete env.TEST_LAB_USERDATA;
      const partial = await launch(env);
      log('2 test setup without TEST_LAB_USERDATA → exit', partial.code, '| wrote:', JSON.stringify(partial.wrote), '|', partial.out.split('\n').find((l) => /did not start/.test(l))?.slice(0, 140) ?? '(no message)');
      if (partial.code !== 3 || !/TEST_LAB_USERDATA/.test(partial.out) || partial.wrote.some((f) => /projects|\.json$/.test(f))) throw new Error(`a partial test launch was not refused: ${JSON.stringify(partial)}`);
      // 3 the window checks' own copy of the app, with no test setup at all (the incident: a bare launch of a clone)
      if (process.platform === 'darwin' && /\.windowcheck$/.test(require(path.join(app.getAppPath(), 'src', 'guard.js')).bundleIdOf(process.execPath) ?? '')) {
        const bare = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('TEST_LAB_')));
        const r = await launch(bare);
        log('3 window-check copy, no test setup → exit', r.code, '|', r.out.split('\n').find((l) => /did not start/.test(l))?.slice(0, 120) ?? '(no message)');
        if (r.code !== 3) throw new Error(`the window-check copy started without a data folder: ${JSON.stringify(r)}`);
      }
      // 5 a start that breaks off: a window with the reason and the data folder, and closing it ends the app
      const own = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-fail-')); const broke = await launch({ ...process.env, TEST_LAB_USERDATA: own, TEST_LAB_FAIL_START: 'a record <b>of</b> nobody' }); const page = broke.out.split('\n').find((l) => /\[h\] page:/.test(l)) ?? '(no window)';
      log('5 a start that breaks off → exit', broke.code, '|', page); if (broke.code !== 0 || !/Test Lab could not start .*a record <b>of<\/b> nobody/.test(page) || !page.includes(path.basename(own))) throw new Error(`no window with the reason: ${JSON.stringify(broke)}`);
      // 4 and this copy is still the one running
      log('4 first window still open:', !win.isDestroyed());
    } catch (err) { log('FAILED', err.stack ?? err); }
    app.quit();
  });
};
