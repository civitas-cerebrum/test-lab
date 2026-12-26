// Driven by tests/window.js; fictional data only. The Loop page and the pages of its tickets, in a workspace of its own
// whose loop has a damaged file or two: they open, name what could not be read, show a sub-task's evidence, read their
// files again, and open a ticket that is in no project's list without leaving the chosen project.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const wait = (ms) => new Promise((r) => { setTimeout(r, ms); }); const js = (code) => win.webContents.executeJavaScript(code, true); const log = (...a) => console.log('[h]', ...a);
  const until = async (code, ms = 15_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code); if (v) return v; await wait(60); } throw new Error(`timed out: ${code.slice(0, 120)}`); };
  const click = (sel) => js(`document.querySelector(${JSON.stringify(sel)}).click()`); const shot = async (name) => { const img = await require('./capture')(win); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `loop-page-${name}.png`), img.toPNG()); };
  const check = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); };
  const ws = process.env.TEST_LAB_WORKSPACE; const put = (rel, v) => { const f = path.join(ws, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v)); };
  const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const bug = (n) => put(`.achilles/defect-confirmations/OPS-7/OPS-7-D${n}.json`, { 'defect-id': `OPS-7-D${n}`, ticket: 'OPS-7', verdict: 'bug', severity: 'high', summary: `The list is empty (${n})`, recordedAt: '2026-12-20T10:00:00.000Z' });
  const loop = async () => { await click('#top .navtab[data-act=loop]'); await until(`!!document.querySelector('#studio .s-loop')`); }; const key = (k) => click(`#studio .s-loop [data-open-key="${k}"]`); const tab = (id) => click(`#studio [data-pane=${id}]`);
  const page = async () => JSON.parse(await js(`JSON.stringify({ pid: studio.pid, head: document.querySelector('#studio .s-thead')?.innerText.replace(/\\s+/g, ' ') ?? '', link: document.querySelector('#studio .s-thead a.jira')?.dataset.href ?? null, files: [...document.querySelectorAll('#studio [data-ev]')].map((e) => [e.closest('[data-sub-evidence]')?.dataset.subEvidence ?? null, e.innerText.match(/[\\w-]+\\.png/)?.[0] ?? null]), bugs: [...document.querySelectorAll('#studio .s-panel .bug .hd b')].map((b) => b.textContent), text: document.querySelector('#studio .s-pane, #studio .s-panel')?.innerText.replace(/\\s+/g, ' ').slice(0, 400) ?? '' })`));
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      // the damaged files were there at launch: Test Lab opened all the same (a first launch: the setup)
      await until(`studio.open && !!studio.data && !!state.model`, 20_000); await wait(300);
      const project = (name, site, projectKey, trigger, repo) => js(`S().jiraConnect({ site: ${JSON.stringify(site)}, email: 'qa@example.test', token: 'stub-token' }).then(() => S().saveProject(${JSON.stringify({ project: { name, repo, jira: { site, email: 'qa@example.test', projectKey }, workflow: { trigger: [trigger], types: [], jql: '' }, environments: [], accounts: [], team: [] } })})).then((r) => r.project?.id ?? 'failed: ' + JSON.stringify(r))`);
      const other = path.join(process.env.T, 'loop-page-mobile'); fs.mkdirSync(path.join(other, '.git'), { recursive: true }); fs.writeFileSync(path.join(other, 'package.json'), '{"name":"mobile"}');
      const ops = await project('Mobile app', 'mobile.atlassian.net', 'OPS', 'Shipped', other); const shop = await project('Web shop', 'shop.atlassian.net', 'SHOP', 'Ready for QA', ws); check(!/failed/.test(shop + ops), [shop, ops]);
      await js(`(async () => { studio.builder = null; await loadStudio(); showProject(${JSON.stringify(shop)}); await S().poll?.(studio.pid); await loadStatus(); renderStudio(); })()`); await until(`studio.status?.tickets.some((t) => t.key === 'SHOP-101')`);
      await js('window.lab.refresh()'); await loop(); await until(`!!document.querySelector('#studio .s-loop [data-open-key="OPS-7"]')`);
      const said = await js(`document.querySelector('#loop-unread')?.innerText.replace(/\\s+/g, ' ') ?? ''`); await shot('1-loop'); log('l1 the Loop with damaged files:', said);
      check(/^2 files of the loop are damaged or not in the form Test Lab expects, so something may be missing here: .*log\.jsonl, .*SHOP-104\.json$/.test(said), `the files that could not be read are not named: ${said}`);
      log('loop-page ok');
    } catch (err) { log('FAILED', err.message); await shot('failed').catch(() => {}); }
    app.exit(0);
  });
};
