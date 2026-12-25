// Driven by tests/window.js; fictional data only. Started on the data the studio step left when it quit with a question
// of a run still open: the question is on its ticket, nothing resumed, and the person is told.
module.exports = (win, app, product) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const js = (code) => win.webContents.executeJavaScript(code, true); const log = (...a) => console.log('[h]', ...a); const check = (ok, msg) => { if (!ok) throw new Error(msg); };
  const until = async (fn, what, ms = 20_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await (typeof fn === 'string' ? js(fn) : fn()); if (v) return v; await wait(80); } throw new Error(`timed out: ${what}`); };
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      await until(`!!studio.data?.projects?.length`, 'the project'); const pipe = product().pipeline; const all = product().projects.all().projects;
      const open = all.flatMap((p) => pipe.status(p.id).tickets.filter((t) => t.parked?.restarted).map((t) => ({ pid: p.id, t }))); check(open.length === 1, `${open.length} tickets still asked`); const { pid, t } = open[0]; const runs = t.runs.length;
      await js(`(async () => { openStudio(); await loadStudio?.(); studio.pid = '${pid}'; studio.sel = '${t.key}'; studio.pane = 'overview'; await loadStatus(); renderStudio(); })()`); await until(`!!document.querySelector('#pin[data-pin=question]')`, 'the question on its ticket');
      const pin = await js(`document.querySelector('#pin').innerText.replace(/\\s+/g, ' ')`); check(/restarted while this was open/.test(pin) && pin.includes(t.parked.requests[0].text ?? t.parked.requests[0].questions[0].question), pin); await wait(1500); const now = pipe.status(pid).tickets.find((x) => x.key === t.key); check(now.state === 'needs-you' && now.runs.length === runs && !pipe.status(pid).active, 'it went on without the answer');
      log('1 after the restart:', t.key, '|', pin);
    } catch (err) { log('FAILED', err.stack ?? err); }
    app.quit();
  });
};
