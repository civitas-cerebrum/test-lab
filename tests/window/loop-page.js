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
      // OPS is a project's, but OPS-7 is not in its list: its own page, in words that are true, and Web shop stays chosen
      await key('OPS-7'); await until(`!!document.querySelector('#studio .s-foreign')`, 5000).catch(() => {}); const p1 = await page(); await shot('2-not-in-list'); log('l2 a ticket in no list:', JSON.stringify(p1));
      check(p1.pid === shop && /OPS-7 Orders list/.test(p1.head) && /Not in the ticket list of Mobile app/.test(p1.head) && !/No project runs/.test(p1.head) && p1.link === 'https://mobile.atlassian.net/browse/OPS-7', `the page of a loop ticket that is not in its project's list: ${JSON.stringify(p1)}`);
      check(/Mobile app does not have it in its ticket list\. To run it there, search for its key in that list\./.test(p1.text), `what to do is not said: ${p1.text}`);
      // its sub-task's evidence is on its page, named as such
      await tab('evidence'); await until(`!!document.querySelector('#studio [data-ev]')`, 5000).catch(() => {}); const p2 = await page(); await shot('3-sub-task'); log('l3 evidence:', JSON.stringify(p2.files));
      check(JSON.stringify(p2.files) === JSON.stringify([[null, 'first.png'], ['OPS-9', 'retest-proof.png'], ['OPS-9', 'run-proof.png']]), `the evidence of the ticket and of its sub-task: ${JSON.stringify(p2.files)} ${p2.text}`);
      // files that came since: seen on the open page, and after going back and opening it again
      await tab('bugs'); check((await page()).bugs.length === 1, 'one bug to begin with'); bug(2); put('docs/evidence/OPS-7/second.png', picture); await js('window.lab.refresh()');
      await until(`document.querySelectorAll('#studio .s-panel .bug').length === 2`, 5000).catch(() => {}); const p3 = await page(); log('l4 a new bug while its page is open:', JSON.stringify(p3.bugs)); check(p3.bugs.length === 2, `the open page still shows ${p3.bugs}`);
      await loop(); bug(3); put('docs/evidence/OPS-7/third.png', picture); await js('window.lab.refresh()'); await wait(900); await key('OPS-7'); await wait(700); await js(`(() => { window.__fetch = fetchDet; fetchDet = async () => {}; })()`); await tab('evidence'); await wait(200); const p4 = await page(); await tab('bugs'); await wait(200); const p5 = await page(); await js(`fetchDet = window.__fetch; true`); // (what was read on opening it, not by the tab)
      log('l4 opened again:', JSON.stringify([p4.files, p5.bugs])); check(p4.files.length === 5 && p5.bugs.length === 3, `opened again it shows ${p4.files.length} files and ${p5.bugs.length} bugs`);
      // a key that is in a list opens there, also when that is another project's
      await loop(); await key('SHOP-101'); await until(`studio.sel === 'SHOP-101' && !studio.foreign && !!document.querySelector('#studio .s-thead')`); const p6 = await page(); check(p6.pid === shop && /SHOP-101/.test(p6.head), p6);
      await tab('evidence'); await until(`!!document.querySelector('#studio [data-sub-evidence]')`, 5000).catch(() => {}); const p7 = await page(); const n = await js(`document.querySelector('#studio [data-pane=evidence] .n')?.textContent ?? ''`); await shot('4-project-ticket'); log('l5 the project\'s own ticket:', JSON.stringify(p7.files), 'count', n); check(JSON.stringify(p7.files) === JSON.stringify([['SHOP-109', 'sub.png']]) && n === '1', `the evidence of a project ticket's sub-task: ${JSON.stringify(p7.files)}, count ${n}`);
      check(!(await js(`!!document.querySelector('#studio [data-sub-evidence] [data-s=attach-file]')`)), "a sub-task's file can be attached to the ticket's post");
      // one the loop has no record of, with a folder of evidence
      await js(`(() => { studio.view = 'tickets'; renderStudio(); document.querySelector('#studio .s-ticket[data-key="SHOP-102"]').click(); })()`); await until(`studio.sel === 'SHOP-102'`); await tab('evidence'); await until(`!!document.querySelector('#studio [data-ev]')`, 5000).catch(() => {}); const p8 = await page(); log('l7 no run, only a folder of evidence:', JSON.stringify(p8.files)); check(JSON.stringify(p8.files) === JSON.stringify([[null, 'proof.png']]), `its evidence is not shown: ${p8.text}`);
      await js(`(async () => { showProject(${JSON.stringify(ops)}); await loadStatus(); renderStudio(); })()`); await loop(); await key('SHOP-101'); await until(`studio.pid === ${JSON.stringify(shop)} && studio.sel === 'SHOP-101'`); log('l6 a ticket of the other project opens in it'); await wait(200); check(/SHOP-101/.test((await page()).head), 'its page is not shown');
      // l9 an attached session picks the tickets: a queued ticket names it, and promises no start of Test Lab's
      const q9 = await js(`(() => { const s = studio.status; studio.status = { ...s, on: true, auto: { by: 'coordinator', name: 'My loop', owned: false, up: true, on: true } }; renderStudio(); const t = document.querySelector('#queued-says')?.innerText ?? ''; studio.status = s; renderStudio(); return t; })()`); log('l9', q9); check(/My loop picks up this project's tickets/.test(q9) && !/starts by itself/.test(q9), `beside an attached session a queued ticket says: ${q9}`);
      log('loop-page ok');
    } catch (err) { log('FAILED', err.message); await shot('failed').catch(() => {}); }
    app.exit(0);
  });
};
