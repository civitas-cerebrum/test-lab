// Driven by tests/window.js; fictional data only. Three things only the running app shows: a run request is taken within
// seconds when the coordinator already ran before Test Lab started, a draft that was posted before is posted again without
// what the ticket has already, and after a damaged file nothing goes on until the person says so.
const fs = require('node:fs'); const path = require('node:path');
let boxes = 0; { const every = global.setInterval; global.setInterval = (f, ms, ...a) => { if (/takeRunRequests/.test(String(f))) boxes += 1; return every(f, ms, ...a); }; }
module.exports = (win, app, product) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const js = (code) => win.webContents.executeJavaScript(code, true); const log = (...a) => console.log('[h]', ...a);
  const check = (ok, msg) => { if (!ok) throw new Error(msg); };
  const until = async (f, what, ms = 30_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await (typeof f === 'string' ? js(f) : f()); if (v) return v; await wait(100); } throw new Error(`timed out: ${what}`); };
  const shot = async (name) => { await wait(300); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `holds-${name}.png`), (await require('./capture')(win)).toPNG()); };
  const click = (sel) => js(`document.querySelector(${JSON.stringify(sel)}).click()`); const text = (sel) => js(`(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
  const writes = async () => (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json(); const KEY = 'SHOP-101';
  const jobs = path.join(process.env.TEST_LAB_SESSIONS_HOME, '.claude', 'jobs');
  const answer = () => { for (const j of fs.readdirSync(jobs)) { try { const st = JSON.parse(fs.readFileSync(path.join(jobs, j, 'state.json'), 'utf8')); if (st.tester && st.state === 'blocked' && !fs.existsSync(path.join(jobs, j, 'answer'))) fs.writeFileSync(path.join(jobs, j, 'answer'), '1'); } catch { /* being written */ } } };
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      const P = await until(() => product(), 'Test Lab is ready'); const co = await until(`window.lab.loopStatus().then((h) => h.coordinator?.job ?? null)`, 'the coordinator that already runs');
      check((await js(`window.lab.studio.jiraConnect({ site: 'shop.atlassian.net', email: 'qa@example.test', token: 'stub-token' })`)).ok !== false, 'Jira');
      const made = P.projects.save({ name: 'Web shop', repo: process.env.TEST_LAB_WORKSPACE, jira: { site: 'shop.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, environments: [{ name: 'staging', url: 'https://staging.shop.example.test' }], workflow: { trigger: ['Ready for QA'], types: ['Story', 'Bug'], onPass: 'Tested', onFail: 'Rework' } }); check(made.ok, JSON.stringify(made)); const pid = made.project.id;
      await js('location.reload()'); await wait(1500); await until(`!!studio.data?.projects?.length`, 'the project');
      const T = () => P.pipeline.status(pid).tickets.find((t) => t.key === KEY); const drafted = async () => { await until(() => { answer(); return T()?.state === 'awaiting-approval'; }, `a draft (${T()?.state})`, 60_000); };
      // 1 the look at the coordinator is a minute away here (tests/window.js), so only the short timer can take this
      const dir = path.join(fs.realpathSync(process.env.TEST_LAB_WORKSPACE), '.testlab', 'coordination', 'run-requests'); fs.mkdirSync(dir, { recursive: true }); const t0 = Date.now(); fs.writeFileSync(path.join(dir, `${KEY}-h.tmp`), JSON.stringify({ ticket: KEY, action: 'run' })); fs.renameSync(path.join(dir, `${KEY}-h.tmp`), path.join(dir, `${KEY}-h.json`));
      await until(() => fs.existsSync(path.join(dir, `${KEY}-h.result.json`)), 'the answer to a run request', 12_000); log('1 the coordinator', co, 'already ran; a run request answered after', Date.now() - t0, 'ms | timers for it begun since:', boxes); check(boxes <= 1, `${boxes} timers take the coordinator's requests`); check(fs.existsSync(path.join(dir, 'done')), 'it was not put away');
      // 2 posted, tested again, and the first draft brought back
      await drafted(); let r = await js(`window.lab.studio.approve(${JSON.stringify(pid)}, '${KEY}', ${JSON.stringify(T().draft.sha)})`); check(r.ok, `not posted: ${r.error}`); const n = (await writes()).length;
      r = await js(`window.lab.studio.run(${JSON.stringify(pid)}, '${KEY}', { again: true })`); check(r.ok, `not run again: ${r.error}`); await drafted();
      await js(`(async () => { studio.view = 'tickets'; studio.sel = '${KEY}'; await loadStatus(); renderStudio(); })()`); await until(`!!document.querySelector('[data-s=restore-draft]:not([disabled])')`, 'the way back'); const before = await text('#earlier-draft'); check(/^A new run started, .*\. The draft before it was posted: /.test(before), `a posted draft is called set aside: ${before}`); await click('[data-s=restore-draft]'); await until(() => T().earlier?.length === 1 && T().state === 'awaiting-approval', 'the first draft back'); await wait(600);
      const open = async () => { await click('#studio [data-s=approve]'); await until(`!!document.querySelector('#overlay [data-dlg=post]')`, 'the question before posting'); };
      await open(); const ids = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('#overlay [data-again]')].map((c) => [c.dataset.again, c.checked]))`)); const says = await text('#overlay .dialog'); await shot('2-has-already'); log('2 before posting again:', says, JSON.stringify(ids));
      check(/SHOP-101 has this already/.test(says) && ids.some(([id]) => id === 'comment') && ids.some(([id]) => id.startsWith('file:')) && ids.every(([, on]) => !on) && await text('#overlay [data-dlg=post]') === 'Post', 'the button promises more than is sent, or what the ticket has already is not listed, or is ticked');
      await js(`document.querySelector('#overlay [data-again="comment"]').click()`); await click('#overlay [data-dlg=post]');
      // the ticket is where the first run's move put it, outside the filter, and that is no move of the last run: said once, the
      // next press sends (a check of Jira in between has marked it already: then the first press does)
      let told = false; await until(async () => T().state === 'posted' || (told = await js(`/no longer in the pickup filter/.test(studio.note ?? '')`)), 'posted, or told that it left the filter'); log('2 told first that it left the filter:', told);
      if (told) { check((await writes()).length === n, 'sent before it was said'); await js(`(async () => { await loadStatus(); renderStudio(); })()`); await open(); await js(`document.querySelector('#overlay [data-again="comment"]').click()`); await click('#overlay [data-dlg=post]'); } await until(() => T().state === 'posted', 'posted again', 8000).catch(async (e) => { throw new Error(`${e.message}: ${T().error} | ${await js('studio.note')}`); }); const sent = (await writes()).slice(n).map((w) => w.kind); log('2 ticked the comment only; sent:', sent.join(', ')); check(sent.join() === 'comment', `sent again: ${sent.join(', ')}`);
      // 3 the list of tickets is damaged while Test Lab is open
      const f = path.join(app.getPath('userData'), 'projects', pid, 'state.json'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').slice(0, 200)); await js(`(async () => { await loadStatus(); renderStudio(); })()`); await until(`!!document.querySelector('#damage-ask')`, 'the question after a damaged file'); await shot('3-damaged'); log('3 damaged:', await text('#damage-ask')); { const x = await js(`Math.round(document.querySelector('#damage-ask').getBoundingClientRect().left - document.querySelector('#studio').getBoundingClientRect().left)`); check(x >= 12, `the banner touches the edge: ${x} px`); }
      check(P.pipeline.status(pid).doubtful && T().state === 'posted' && fs.readdirSync(path.dirname(f)).some((x) => x.startsWith('state.json.broken-')), 'not restored, or not kept aside'); check(!(await P.pipeline.request(pid, 'SHOP-102', { action: 'run' })).ok, 'a request starts before the person confirmed');
      await click('#damage-ask [data-s=confirm-damage]'); await until(`!document.querySelector('#damage-ask')`, 'the question gone'); check(!P.pipeline.status(pid).doubtful, 'still in doubt'); r = await P.pipeline.request(pid, 'SHOP-102', { action: 'run' }); log('3 confirmed; a request:', r.message ?? r.error); check(r.ok, 'nothing goes on after the click');
      await P.pipeline.stop(pid); await wait(300); log('done'); app.exit(0);
    } catch (err) { log('FAILED', err.stack); await shot('failed').catch(() => {}); app.exit(3); }
  });
};
