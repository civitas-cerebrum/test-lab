// Driven by tests/window.js; fictional data only.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const shot = async (name) => { await require('./capture')(win); await wait(300); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `studio-${name}.png`), (await require('./capture')(win)).toPNG()); };
  const click = (sel) => js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return false; b.click(); return true; })()`);
  const fill = (sel, v, ev = 'input') => js(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); if (!i) return false; i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event(${JSON.stringify(ev)}, { bubbles: true })); return true; })()`);
  const until = async (code, ms = 30_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code); if (v) return v; await wait(120); } throw new Error(`timed out: ${code.slice(0, 80)}`); };
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      await wait(1500); await js(`openStudio()`); await until(`!!studio.status`);
      const check = (ok, msg) => { if (!ok) throw new Error(msg); };
      // a ticket of this step's own, in the queue by the built query and out of it by the own one below: what the steps before
      // left in the queue depends on which ticket ran there. Auto pick-up is off meanwhile, or it would run it
      const wasOn = await js(`!!studio.status.on`); if (wasOn) await js(`S().on(studio.pid, false)`); const stub = (p, o) => fetch(`${process.env.TEST_LAB_JIRA_BASE}${p}`, o).then((r) => r.json());
      const { key: OWN } = await stub('/rest/api/3/issue', { method: 'POST', headers: { authorization: `Basic ${Buffer.from('qa@example.test:stub-token').toString('base64')}` }, body: JSON.stringify({ fields: { summary: 'Order of the saved cards', issuetype: { name: 'Story' } } }) }); await stub(`/__status?key=${OWN}&name=Ready%20for%20QA`);
      await js(`S().poll(studio.pid)`); await until(`(async () => { await loadStatus(); return studio.status.tickets.some((t) => t.key === '${OWN}' && t.state === 'queued'); })()`);
      // step 11: the pickup query and the saved filters are edited in one place, Settings → Jira queries; the setup's
      // workflow step only shows the query and points there
      await js(`(() => { const s = document.querySelector('#top [data-s-change=project]'); s.value = '__edit'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await until(`!!studio.builder?.disc`);
      const inSetup = JSON.parse(await js(`JSON.stringify({ editor: !!document.querySelector('#studio textarea.s-jql, #studio [data-s=jql-custom], #studio [data-s=add-filter]'), link: !!document.querySelector('#studio [data-s=open-queries]') })`));
      log('0 the setup shows the query and points to Settings:', JSON.stringify(inSetup));
      check(!inSetup.editor && inSetup.link, `the setup still edits the query: ${JSON.stringify(inSetup)}`);
      await click('#studio [data-s=open-queries]'); await until(`sheet.mode === 'settings' && !!document.querySelector('#sheet textarea.qjql')`);
      const pid = await js(`studio.pid`);
      log('1 built query:', await js(`document.querySelector('#sheet textarea.qjql')?.placeholder`));
      await click('#sheet [data-sheet=q-test][data-k=jql]'); await until(`!!sheet.qedit[studio.pid]?.tests?.jql && !sheet.qedit[studio.pid].tests.jql.busy`);
      const t1 = await js(`JSON.stringify(sheet.qedit[studio.pid].tests.jql)`); log('  test of the built query:', t1.slice(0, 160)); check(JSON.parse(t1).ok, 'the built query does not test');
      const own = 'project = "SHOP" AND status in ("Ready for QA") AND issuetype in ("Bug")';
      await fill(`[data-q="${pid}:jql"]`, own); await click('#sheet [data-sheet=q-test][data-k=jql]'); await until(`!sheet.qedit[studio.pid].tests.jql.busy`);
      log('2 own query test:', (await js(`JSON.stringify(sheet.qedit[studio.pid].tests.jql)`)).slice(0, 160));
      // the answer was about the query as it stood: another word in the box, and it is gone; so is "saved"
      { const line = () => js(`document.querySelector('#sheet [data-sheet=q-save]').parentElement.innerText.replace(/\\s+/g, ' ')`); const before = await line(); await fill(`[data-q="${pid}:jql"]`, ''); await wait(100); const typed = await line(); await click('#sheet [data-sheet=q-save]'); await until(`sheet.qnote === 'saved'`); const saved_ = await line(); await fill(`[data-q="${pid}:jql"]`, own); await wait(100); const after = await line();
        log('2b the line of the query, tested / emptied / saved / typed again:', [before, typed, saved_, after].join(' | ')); check(/match/.test(before) && !/match/.test(typed + saved_ + after) && /saved/.test(saved_) && !/saved/.test(after), 'the answer to the old query stands beside the new one'); }
      await click('#sheet [data-sheet=q-add]'); await wait(150); await fill(`[data-q="${pid}:f0:name"]`, 'Epics'); await fill(`[data-q="${pid}:f0:jql"]`, 'project = "SHOP" AND issuetype in ("Epic")'); await js(`document.querySelector('[data-q="${pid}:f0:jql"]').dispatchEvent(new Event('change', { bubbles: true }))`); await until(`sheet.projects.find((p) => p.id === studio.pid).filters?.length === 1`); // saved once it is complete
      await click('#sheet [data-sheet=q-test][data-k="0"]'); await until(`sheet.qedit[studio.pid].tests[0] && !sheet.qedit[studio.pid].tests[0].busy`);
      log('3 saved filter test:', await js(`JSON.stringify(sheet.qedit[studio.pid].tests[0])`)); await shot('11-query');
      await click('#sheet [data-sheet=q-save]'); await until(`sheet.qnote === 'saved'`);
      const saved = await js(`(sheet.projects.find((p) => p.id === studio.pid) ?? {}).pickupJql`);
      log('4 Settings shows the saved own query:', saved); check(saved === own, `the own query was not saved: ${saved}`);
      const polledBefore = await js(`studio.status?.lastPoll ?? ''`);
      await js(`closeSheet()`); await js(`(async () => { studio.builder = null; BUILD_STEPS = LEGACY_STEPS; await loadStudio(); await S().poll(studio.pid); await loadStatus(); renderStudio(); })()`);
      // the poll's effect lands when the pipeline has written it: wait for the status to show it (no fixed sleep)
      // the poll's effect lands when the pipeline has written it: wait for this poll's record (no fixed sleep). What the
      // own query finds is in hand (not away); what it no longer finds is away. Which state each is in depends on the
      // checks before this one (the loop may have picked one up), so the check reads the query's effect, not a state.
      await until(`(async () => { await loadStatus(); return (studio.status.lastPoll ?? '') > ${JSON.stringify(polledBefore)} && studio.status.tickets.some(t => t.away && t.key === 'SHOP-102') && studio.status.tickets.some(t => !t.away); })()`).catch(async (err) => { log('5 DIAG tickets:', await js(`JSON.stringify({ active: studio.status.active?.key ?? null, lastPoll: studio.status.lastPoll, lastError: studio.status.lastError, t: studio.status.tickets.map((t) => [t.key, t.state, !!t.manual, !!t.away]) })`)); throw err; }); await js(`renderStudio()`);
      const q = JSON.parse(await js(`JSON.stringify({ queued: studio.status.tickets.filter(t => !t.away).map(t => t.key), left: studio.status.tickets.filter(t => t.away).map(t => t.key), out: studio.status.tickets.filter(t => t.state === 'skipped' && t.away).map(t => t.key) })`));
      log('5 after saving, pickup uses the own query; queue:', JSON.stringify(q.queued), '| left the query:', JSON.stringify(q.left));
      check(q.queued.length && q.left.length, `the own query did not change the queue: ${JSON.stringify(q)}`);
      // 5o a ticket the query no longer finds is "Out of scope" (the list's group, its status line, the Loop page), with
      // the tooltip saying what that means; "left the status" is gone everywhere
      { check(q.out.includes(OWN), `the own ticket did not leave the queue with the query: ${JSON.stringify(q)}`);
        const TIP = "Not in the pickup query (any more); Test Lab won't run it by itself. It is queued once Jira moves it there.";
        await js(`(async () => { studio.view = 'tickets'; studio.sel = ${JSON.stringify(OWN)}; studio.pane = 'overview'; await loadStatus(); renderStudio(); })()`); await wait(200);
        const out = JSON.parse(await js(`JSON.stringify((() => { const g = [...document.querySelectorAll('#studio .s-list .s-group')].find((x) => /OUT OF SCOPE/.test(x.innerText)); const st = document.querySelector('#studio .s-thead .dim [data-state]'); return { group: g?.innerText.trim() ?? null, groupTip: g?.title ?? null, state: st?.innerText.trim() ?? null, stateTip: st?.title ?? null, old: /left the status/i.test(document.body.innerText) }; })())`));
        await js(`(async () => { await showLoop(); })()`).catch(() => {}); await wait(300);
        const loopOld = await js(`/left the status/i.test(document.body.innerText)`);
        log('5o out of scope:', JSON.stringify(out), '| Loop page says "left the status":', loopOld);
        check(/^OUT OF SCOPE \d+$/.test(out.group) && out.groupTip === TIP && out.state === 'out of scope' && out.stateTip === TIP && !out.old && !loopOld, `the ticket that left the query is not "Out of scope": ${JSON.stringify(out)}`);
        await js(`(async () => { studio.view = 'tickets'; renderStudio(); })()`); }
      await stub(`/__status?key=${OWN}&name=Done`); if (wasOn) await js(`S().on(studio.pid, true)`);
      await click('[data-s=filter][data-i="0"]'); await until(`studio.filterResult?.ok`); await wait(200);
      log('6 filter on the board:', await js(`[...document.querySelectorAll('.s-list .jrow, .s-list .jknown')].map(d => d.innerText.replace(/\\s+/g, ' ').trim()).join(' | ')`)); await shot('12-filter');
      await click('[data-s=enqueue]'); await until(`studio.status.tickets.some(t => t.key === 'SHOP-107' && t.state === 'queued')`);
      await click('[data-s=filter][data-i=""]'); await wait(200); await click('[data-s=poll]'); await wait(900);
      log('7 hand-queued ticket stays queued after a Jira check:', await js(`studio.status.tickets.find(t => t.key === 'SHOP-107').state`));
    } catch (err) { log('FAILED', err.stack ?? err); await shot('failed').catch(() => {}); }
    app.quit();
  });
};
