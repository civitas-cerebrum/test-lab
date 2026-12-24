// Driven by tests/window.js; fictional data only. A day with Test Lab, with real presses: what asks for the person leads
// to its question, what could not be posted says so, and the texts and buttons beside it. Every part is looked at, and
// what is wrong is listed together at the end.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const T = process.env.T; const repo = `${T}/prod1/repo`; const h = require('./real.js')(win); const { wait, js, until, click, key, type, text } = h;
  const log = (...a) => console.log('[h]', ...a); const wrong = [];
  const shot = async (name) => { await wait(150); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `daily-${name}.png`), (await win.webContents.capturePage()).toPNG()); };
  const part = async (name, f) => { const said = []; try { await f((ok, msg) => { if (!ok) said.push(msg); }); } catch (e) { said.push(e.message.slice(0, 300)); } log(said.length ? 'WRONG' : 'ok', name, ...said.map((x) => `| ${x.replace(/\s+/g, ' ')}`)); if (said.length) wrong.push(name.split(' ')[0]); await js(`document.querySelector('#overlay [data-dlg=no], #overlay [data-dlg=keep]')?.click()`).catch(() => {}); };
  const stored = () => JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'projects.json'), 'utf8')).projects[0];
  const jira = (q) => fetch(`${process.env.TEST_LAB_JIRA_BASE}${q}`).then((r) => r.json());
  const jobs = path.join(process.env.TEST_LAB_SESSIONS_HOME, '.claude', 'jobs');
  // the answer to a run's question, where the stand-in reads it
  const answer = () => { for (const j of fs.readdirSync(jobs)) { try { const st = JSON.parse(fs.readFileSync(path.join(jobs, j, 'state.json'), 'utf8')); if (st.tester && st.state === 'blocked' && !fs.existsSync(path.join(jobs, j, 'answer'))) fs.writeFileSync(path.join(jobs, j, 'answer'), '1'); } catch { /* not a session folder */ } } };
  let done = false; app.on('will-quit', () => { if (!done) log('FAILED Test Lab quit before the checks were through'); });
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      await h.start(); win.setContentSize(1400, 900); await until(`typeof studio !== 'undefined' && studio.open && !!studio.data`, 40000);
      const site = { site: 'shop.atlassian.net', email: 'qa@example.test' };
      if (!(await js(`(async () => (await S().jiraConnect(${JSON.stringify({ ...site, token: 'stub-token' })})).ok)()`))) throw new Error('the stand-in Jira did not take the token');
      const pid = await js(`(async () => { const r = await S().saveProject({ project: ${JSON.stringify({ name: 'Web shop', repo, jira: { ...site, projectKey: 'SHOP' }, workflow: { trigger: ['Ready for QA'], types: ['Story', 'Bug'], pollMinutes: 15, onFail: 'Rework', posts: { comment: true, defects: true, move: true } }, practices: { defects: { mode: 'subtask', issueType: 'Rework' } }, environments: [{ name: 'staging', url: 'https://staging.shop.example.test' }], accounts: [], agent: { autonomy: 'auto', budgetUsd: 15 }, notes: '[fake:fail] [fake:confirmed]' })} }); if (!r.ok) throw new Error(r.error); studio.builder = null; await S().poll(r.project.id); await openStudio(); return r.project.id; })()`);
      await until(`!studio.builder && studio.status?.tickets.length >= 2`, 15000); await wait(300);
      const state = (k) => js(`S().status(${JSON.stringify(pid)}).then((x) => x.tickets.find((t) => t.key === '${k}')?.state)`);
      const until2 = async (k, st, ms = 40000) => { const t = Date.now(); for (;;) { const s = await state(k); if (s === st) { await js(`loadStatus().then(renderStudio)`); await wait(200); return; } if (st !== 'needs-you') answer(); if (Date.now() - t > ms) throw new Error(`${k} is ${s}, not ${st}`); await wait(200); } };
      const header = () => text('#status'); const pane = () => js(`studio.pane`); const row = (k) => `.s-ticket[data-key="${k}"]`;
      const at = (sel) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e?.checkVisibility()) return false; const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 0.5 && r.top >= 0 && r.bottom <= innerHeight; })()`);
      const mayAll = (on) => js(`S().savePermission({ pid: ${JSON.stringify(pid)}, permissions: { defects: ${on}, comment: ${on}, move: ${on}, pr: false } }).then(loadStudio).then(loadStatus).then(() => { renderStudio(); renderStatus(); })`);

      await part('d1 no Loop tab without a pipeline; closing leads to the tickets', async (ok) => {
        ok(!(await js(`document.querySelector('#top [data-act=loop]').checkVisibility()`)), 'the Loop tab is there without a pipeline');
        await js('closeStudio()'); await wait(200); ok(await js(`studio.open && studio.view === 'tickets' && !!document.querySelector('.s-ticket')`), 'closing leads to a page that is not there');
        // a pipeline in the project's folder brings the tab by itself, and it goes with it
        const tab = (there) => until(`document.querySelector('#top [data-act=loop]').checkVisibility() === ${there}`, 15000).then(() => true, () => false); const dir = `${repo}/.achilles/pipeline`; fs.mkdirSync(dir, { recursive: true }); await js('window.lab.refresh()'); ok(await tab(true), 'with a pipeline in the folder there is no Loop tab'); await click('#top [data-act=loop]'); ok(await js(`studio.view === 'loop'`), 'the Loop tab does not open it'); await click('#top [data-act=studio]');
        fs.rmSync(dir, { recursive: true, force: true }); await js('window.lab.refresh()'); ok(await tab(false), 'the Loop tab stays without its pipeline');
      });
      await part('d2 Settings: links on top, Permissions first, "Tell every run", "Advanced"', async (ok) => {
        await click('#gear'); await until(`!!document.querySelector('#sheet [data-group=permissions]')`); await wait(300); await shot('settings');
        ok(await js(`document.querySelector('#sheet .sgroup')?.dataset.group`) === 'permissions', 'Permissions is not first');
        const links = await js(`[...document.querySelectorAll('#sheet .s-links button')].map((x) => x.textContent)`); ok(links.includes('Permissions') && links.includes('Tell every run') && links.includes('Advanced: plugins and checks'), `the links on top: ${links.join(', ') || 'none'}`);
        ok(await js(`[...document.querySelectorAll('#sheet h4')].some((x) => /^Advanced: plugins and checks$/i.test(x.textContent))`), 'no group "Advanced: plugins and checks"');
        const bad = []; for (let i = 0; i < links.length; i++) { await js(`document.querySelectorAll('#sheet .s-links button')[${i}].id = 'lk${i}'`); await click(`#lk${i}`); await wait(120); if (!(await js(`(() => { const to = document.querySelector('#sheet ' + document.querySelector('#lk${i}').dataset.to); const r = to?.getBoundingClientRect(); const e = document.activeElement; return !!to && r.top < innerHeight && r.bottom > 0 && e !== document.body && (to.contains(e) || to === e); })()`))) bad.push(links[i]); } ok(!bad.length, `links that lead nowhere: ${bad.join(', ')}`);
        await type('#sheet-notes', 'Staging resets every night. [fake:fail] [fake:confirmed]'); await key('Tab'); await wait(600); ok(/Staging resets every night/.test(stored().notes ?? ''), 'what every run should know is not saved from Settings');
        await click('#sheet [data-sheet=close]'); await until(`!sheet.mode`);
      });
      await part('d3 the empty list names the types and has a real button', async (ok) => {
        const html = await js(`(() => { const was = studio.status.tickets; const sel = studio.sel; studio.status.tickets = []; studio.sel = null; const e = document.createElement('div'); e.innerHTML = ticketPane(); studio.status.tickets = was; studio.sel = sel; return { t: e.innerText, b: [...e.querySelectorAll('.btn')].map((x) => x.dataset.s) }; })()`);
        ok(/No Story or Bug is waiting in "Ready for QA"/.test(html.t.replace(/\s+/g, ' ')), `it says: ${html.t.slice(0, 120)}`); ok(html.b.includes('poll'), '"check now" does not look like a button');
      });
      await part('d4 a stopped run: one instruction, Continue and Start over in words', async (ok) => {
        await js(`S().run(${JSON.stringify(pid)}, 'SHOP-102')`); await until2('SHOP-102', 'needs-you'); await js(`S().stop(${JSON.stringify(pid)})`); await until2('SHOP-102', 'stopped'); await js(`openProjectTicket(${JSON.stringify(pid)}, 'SHOP-102')`); await until(`!!document.querySelector('#pin')`); await wait(200); await shot('stopped');
        const b = await js(`[...document.querySelectorAll('#pin button')].map((x) => x.innerText.trim())`); ok(b.includes('Continue') && b.includes('Start over'), `its buttons: ${b.join(' | ')}`);
        const t = await text('#pin'); ok((t.match(/stopped by you/gi) ?? []).length <= 1 && !/[▶↻]/.test(t), `it says things twice, or by sign: ${t}`);
      });
      await part('d5 "1 needs you" leads to the question, from every page and tab', async (ok) => {
        await js(`S().run(${JSON.stringify(pid)}, 'SHOP-101')`); await until2('SHOP-101', 'needs-you');
        for (const from of ['sessions', 'loop', 'bugs']) {
          await js(from === 'bugs' ? `openProjectTicket(${JSON.stringify(pid)}, 'SHOP-101').then(() => setPane('bugs'))` : from === 'loop' ? 'showLoop()' : `document.querySelector('#top [data-act=sessions]').click()`); await wait(400);
          await click('#status [data-act=needs]'); await wait(500); ok(await js(`studio.view === 'tickets' && studio.sel === 'SHOP-101' && studio.pane === 'overview'`) && await at('#pin'), `from ${from} it does not lead to the question (${await js('studio.view')}, ${await pane()})`);
        }
        await click(row('SHOP-102')); await js(`setPane('bugs')`); await click(row('SHOP-101')); await wait(300); ok(await pane() === 'overview', `a waiting ticket opens on ${await pane()}`); await shot('needs-you');
      });
      await part('d6 nothing chosen: needs you, running and done, each a click away', async (ok) => {
        await js(`(() => { studio.sel = null; renderStudio(); })()`); await wait(200); await shot('now-needs'); ok(/SHOP-101/.test(await text('[data-now=needs]')), 'the ticket that needs the person is not on the empty page');
        await click('[data-now=needs] [data-key="SHOP-101"]'); await wait(300); ok(await js(`studio.sel`) === 'SHOP-101' && await at('#pin'), 'its row does not lead to it');
      });
      await until2('SHOP-101', 'awaiting-approval'); await js(`openProjectTicket(${JSON.stringify(pid)}, 'SHOP-101')`); await until(`!!document.querySelector('#studio [data-s=approve]')`);
      await part('d7 the draft is shown as Jira will show it, and can still be edited', async (ok) => {
        await shot('draft'); ok(await js(`!!document.querySelector('#s-preview strong')`) && !/\*\*/.test(await text('#s-preview')), 'the ** are shown as typed');
        ok(await js(`!!document.querySelector('.s-edit [data-draft]')`), 'the comment cannot be edited'); ok(await js(`(() => { document.querySelector('.s-edit > summary').click(); renderStudio(); return document.querySelector('.s-edit').open; })()`), 'news of a run right after the press shuts the box again'); await js(`document.querySelector('.s-edit > summary').click()`); await wait(100); await click('.s-edit > summary'); await type('.s-edit [data-draft]', '**Checked** on staging'); await wait(150); ok(await js(`document.querySelector('#s-preview').innerHTML`) === '<p><strong>Checked</strong> on staging</p>', 'the preview does not follow what is typed');
        await js(`renderStudio()`); await wait(100); ok(await js(`document.querySelector('.s-edit').open && document.querySelector('[data-draft]').value === '**Checked** on staging'`), 'a redraw closes the box or loses the text');
      });
      await part('d8 a finished session: its draft waits, and one press leads to it', async (ok) => {
        await click('#top [data-act=sessions]'); await wait(500); ok(/its draft waits for you/i.test(await text('.ss-page')), 'the list does not say it'); await js(`document.querySelector('.ss-row[data-s="session-open"], .ss-row:not(.co):not(.ro)').id = 'ss1'`);
        await js(`[...document.querySelectorAll('.ss-row')].find((x) => /SHOP-101/.test(x.innerText)).id = 'ss101'`); await click('#ss101'); await wait(500); await shot('session-done'); ok(/Its draft waits for you\./.test(await text('#ss-draft')), 'the session does not say it');
        await click('#studio [data-act=open-project].primary'); await wait(500); ok(await js(`studio.view === 'tickets' && studio.sel === 'SHOP-101' && !!document.querySelector('#studio [data-s=approve]')`), '"Review the draft" does not lead to it');
      });
      await part('d9 by hand: the comment refused, so the move waits, and the ticket says "Posting failed"', async (ok) => {
        await jira('/__fail?comment=1'); await js(`openProjectTicket(${JSON.stringify(pid)}, 'SHOP-101')`); await click('#studio [data-s=approve]'); await click('#overlay [data-dlg=post]'); await until2('SHOP-101', 'posted'); await shot('posting-failed');
        ok(!(await jira('/__writes')).some((w) => /transition|move/.test(w.kind)), 'the ticket was moved without its comment');
        ok(/POSTING FAILED[\s\S]*SHOP-101/i.test(await js(`document.querySelector('.s-list').innerText`)) && /1 posting failed/i.test(await header()), `neither the list nor the header says it: ${await header()}`);
        const t = await text('#post-failed'); ok(/^Posting failed: .+\. Sent: .*Not sent: .*comment.* Press "[^"]+" to try again\./.test(t), `on top it says: ${t || 'nothing'}`);
        const tops = await js(`JSON.stringify([...document.querySelectorAll('#studio .s-not')].map((x) => Math.round(x.getBoundingClientRect().left) + ':' + getComputedStyle(x).display))`); ok(JSON.parse(tops).length === 2 && JSON.parse(tops).every((x) => /block$/.test(x) && !/inline/.test(x)), `what was refused is not one line each: ${tops}`);
        // a flat refusal keeps it under "Posting failed"; without an answer it is not said to be unsent
        const again = async () => { const at = await js(`ticket().posted.at + JSON.stringify(ticket().posted.writes)`); await click('#studio [data-s=retry-post]'); await until(`studio.busy !== 'retry' && ticket().posted.at + JSON.stringify(ticket().posted.writes) !== ${JSON.stringify(at)}`, 15000); await wait(300); return text('#post-failed'); };
        await jira('/__fail?comment=1&code=400'); const flat = await again(); ok(/Jira answered 400/.test(flat) && /1 posting failed/i.test(await header()), `after a flat refusal: ${flat || 'nothing'}`);
        await jira('/__fail?lost=comment'); const gone = await again(); ok(/Not known: the comment\./.test(gone) && !/Not sent: [^.]*comment/.test(gone) && /1 posting failed/i.test(await header()), `without an answer: ${gone || 'nothing'}`);
        await click('#top [data-act=sessions]'); await wait(200); await click('#status [data-what=failed]'); await wait(400); ok(await js(`studio.view === 'tickets' && studio.sel === 'SHOP-101'`), 'the header does not lead to it');
        await click('#studio [data-s=retry-post]'); await until(`ticket()?.posted?.writes?.every((w) => w.ok) || !document.querySelector('#post-failed')`, 15000); await wait(400); const w = (await jira('/__writes')).map((x) => x.kind); ok(w.lastIndexOf('comment') >= 0 && w.findIndex((x) => /transition|move/.test(x)) > w.indexOf('comment'), `after trying again: ${w.join(' ')}`); ok(!/posting failed/i.test(await header()), 'it still counts as failed');
      });
      await part('d10 a posted row has its time; done since yesterday has it too', async (ok) => {
        ok(/ago|now|just|min/.test(await text(`${row('SHOP-101')} .s-when`)), 'no time on the posted row'); await js(`(() => { studio.sel = null; renderStudio(); })()`); await wait(150); await shot('now'); ok(/SHOP-101.*posted/.test(await text('[data-now=done]')), 'it is not under done since yesterday');
        const rest = await text('[data-now=didnt]'); ok(/^Didn't finish 1 SHOP-102 .*stopped by you/.test(rest), `the run that did not finish is not on the page: ${rest || 'nothing'}`); ok(/Nothing waits for you/.test(await text('[data-now=needs]')) && !/need/.test(await header()), 'it is counted as a question'); await click('[data-now=didnt] [data-key="SHOP-102"]'); await wait(200); ok(await js(`studio.sel`) === 'SHOP-102' && await at('#pin'), 'its row does not lead to it');
      });
      await part('d11 removing says everything that is in the way, before it asks', async (ok) => {
        await js(`S().run(${JSON.stringify(pid)}, 'SHOP-102', {}).then((r) => r.ok || S().resume(${JSON.stringify(pid)}, 'SHOP-102'))`); await until2('SHOP-102', 'needs-you');
        const id = await js(`window.lab.sessions.list().then((l) => (l.sessions ?? l).find((x) => x.key === 'SHOP-101').id)`); await js(`window.lab.sessions.continue(${JSON.stringify(id)})`); await wait(800);
        const asks = async () => { await js('openSettings()'); await until(`!!document.querySelector('#sheet [data-sheet=project-remove]')`); await click('#sheet [data-sheet=project-remove]'); await wait(700); return js(`!!document.querySelector('#project-remove')`); };
        const asked = await asks(); await shot('remove'); const t = await text('#remove-note'); ok(!asked, 'it asks first and refuses afterwards'); ok(/SHOP-101/.test(t) && /SHOP-102/.test(t), `it names: ${t || 'nothing'}`); await js(`document.querySelector('#overlay [data-dlg=no]')?.click()`);
        await js(`(async () => { await S().stop(${JSON.stringify(pid)}); await window.lab.sessions.stop(${JSON.stringify(id)}); })()`); await wait(1500); await js('closeSheet?.()').catch(() => {}); const again = await asks(); ok(again && stored()?.id === pid, 'with nothing in the way it does not ask, or it has removed the project already'); await click('#overlay [data-dlg=no]'); await wait(300); ok(stored()?.id === pid, '"Keep it" removed the project'); await js('closeSheet?.()').catch(() => {}); await js(`openStudio()`); await wait(300);
      });
      // the coordinator, as the main process reports it
      const { ipcMain } = require('electron'); let coord = { status: 'ready', mode: 'ready', label: 'ready', reason: 'ready' };
      ipcMain.removeHandler('loop-status'); ipcMain.handle('loop-status', () => ({ ...coord, coordinator: { name: 'QA Loop', job: 'abc12345' }, keepRunning: true, panelDefault: false, problem: null }));
      await part('d12 the coordinator asks: the open panel says so, and its pill only opens', async (ok) => {
        await js('refreshHealth()'); await click('#health'); await until(`chat.open`); await wait(300); const ready = await text('#chat'); await shot('panel'); ok(/Ask me how the testing is going, or why something waits\./.test(ready), 'the panel does not say what to ask');
        coord = { status: 'needs-you', label: 'needs your answer', reason: 'asked', questions: [{ question: 'Which market is this for?' }] }; await js('refreshHealth()'); await wait(300); const now = await text('#chat'); await shot('panel-asks'); ok(/Which market is this for/.test(now) && !/· ready/.test(now), `the open panel says: ${now.slice(0, 160)}`);
        await click('#health'); await wait(300); ok(await js('chat.open'), 'the orange pill closes the panel with the question'); await js('closeChat()'); await click('#health'); await until('chat.open', 10000).catch(() => {}); ok(await js('chat.open'), 'the pill does not open the panel');
        coord = { status: 'ready', mode: 'ready', label: 'ready', reason: 'ready' }; win.webContents.send('loop-health'); await wait(700); await click('#health'); await wait(300); ok(!(await js('chat.open')), 'with nothing asked the pill no longer closes the panel');
      });
      await part('d13 starting the coordinator is asked without a raw command', async (ok) => {
        js(`coordControl('start')`).catch(() => {}); await until(`!!document.querySelector('#overlay .dialog')`); await wait(150); await shot('start-asks'); const seen = await js(`document.querySelector('#overlay .dialog').innerText`); ok(!/--bg|QA Loop/.test(seen) && /(Start|Continue) the coordinator\?/.test(seen), `it says: ${seen.slice(0, 200)}`); await click('#overlay details summary'); ok(/claude /.test(await text('#overlay details')), 'the command is nowhere to be found'); await click('#overlay [data-dlg=no]');
      });
      await part('d14 help text is 4.5:1 or more in both themes', async (ok) => {
        await js(`(() => { closeSheet(); studio.builder = null; studio.view = 'tickets'; studio.sel = 'SHOP-101'; renderStudio(); })()`); await wait(300);
        const measure = () => js(`(() => { const rgb = (s) => (s.match(/[\\d.]+/g) ?? []).map(Number); const lum = (c) => { const [r, g, b] = c.slice(0, 3).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }; const back = (e) => { for (let x = e; x; x = x.parentElement) { const c = rgb(getComputedStyle(x).backgroundColor); if (c.length === 3 || c[3] === 1) return c; } return [0, 0, 0]; };
            const out = {}; for (const e of document.querySelectorAll('.dim, .faint')) { if (!e.checkVisibility() || !e.innerText?.trim()) continue; let o = 1; for (let x = e; x; x = x.parentElement) o *= Number(getComputedStyle(x).opacity); const a = rgb(getComputedStyle(e).color); const b = back(e); const m = a.slice(0, 3).map((v, i) => v * o + b[i] * (1 - o)); const [hi, lo] = [lum(m), lum(b)].sort((p, q) => q - p); const r = (hi + 0.05) / (lo + 0.05); if (r < 4.5) out[e.innerText.trim().slice(0, 30)] = r.toFixed(2); } return out; })()`);
        for (const theme of ['dark', 'light']) { await h.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] }); await wait(200);
          for (const where of ['ticket', 'settings', 'auto pick-up']) { if (where === 'settings') { await js('openSettings()'); await until(`!!document.querySelector('#sheet [data-group=permissions]')`); } if (where === 'auto pick-up') { await js(`(() => { closeSheet(); localStorage.removeItem('autoPickupAsked:' + studio.pid); confirmAutoPickup(studio.pid); })()`); await until(`!!document.querySelector('#ap-choice')`); } await wait(200); const low = await measure(); ok(!Object.keys(low).length, `${theme}, ${where}: ${JSON.stringify(low).slice(0, 300)}`); if (where === 'ticket') await shot(`theme-${theme}`); }
          await js(`document.querySelector('#overlay [data-dlg=no]').click()`); await wait(150); }
        await h.cdp('Emulation.setEmulatedMedia', { features: [] });
      });
      await part('d15 zoomed to 200% help and Settings stay in the window', async (ok) => {
        win.setContentSize(1280, 860); win.webContents.setZoomFactor(2); await js(`(() => { window.__st = studio.status; studio.status = { ...studio.status, tickets: studio.status.tickets.map((t, i) => (i ? t : { ...t, state: 'needs-you' })) }; document.querySelector('#status').dataset.html = ''; renderStatus(); })()`); await wait(600); await shot('zoom'); ok(await at('#status .need') && await js(`(() => { const s = document.querySelector('#status').getBoundingClientRect(); return document.querySelector('#status .need').getBoundingClientRect().right <= s.right + 0.5; })()`), '"1 needs you" is cut or gone'); await js(`(() => { studio.status = window.__st; renderStatus(); })()`); ok(await at('#gear') && await at('#help'), 'Settings or help is out of the window'); win.webContents.setZoomFactor(1); win.setContentSize(1400, 900); await wait(400);
      });
      await part('d16 auto pick-up: the full flow in view, changed there, saved only by "Switch on"', async (ok) => {
        await mayAll(false); await js(`localStorage.removeItem('autoPickupAsked:' + studio.pid)`); const on = () => js(`[...document.querySelectorAll('#overlay [data-ap]')].filter((x) => x.getAttribute('aria-pressed') === 'true').map((x) => x.dataset.ap).join()`); const perms = () => { const { since, ...may } = stored().workflow.permissions ?? {}; return may; };
        await click('[data-s=toggle]'); await until(`!!document.querySelector('#ap-choice')`); await wait(200); await shot('auto'); const first = await js(`document.querySelector('#overlay .dialog p, #overlay p')?.id`);
        ok(await on() === 'defects,comment,move', `ticked at first: ${await on() || 'nothing'}`); ok(first === 'ap-says', 'the summary is not on top'); ok(!(await js(`!!document.querySelector('#overlay [data-ap=pr]')`)), 'pull requests are offered though the project uses none');
        await click('#overlay input[value=hold]'); await wait(100); ok(await on() === '' && /Every draft waits for your approval/.test(await text('#ap-says')), 'holding each draft leaves something ticked'); await click('#overlay input[value=auto]'); await wait(100); ok(await on() === 'defects,comment,move', '"Post automatically" does not tick everything');
        await click('#overlay [data-dlg=no]'); await wait(300); ok(!Object.values(perms() ?? {}).some(Boolean) && !(await js('studio.status.on')), '"Not now" changed something');
        await click('[data-s=toggle]'); await until(`!!document.querySelector('#ap-choice')`); await click('#overlay [data-ap=move]'); await click('#overlay [data-ap=defects]'); await wait(100); ok(!Object.values(perms() ?? {}).some(Boolean), 'something was saved before "Switch on"');
        await js(`S().status(${JSON.stringify(pid)}).then(async (s) => { for (const t of s.tickets.filter((x) => x.state === 'queued')) await S().dequeue(${JSON.stringify(pid)}, t.key); })`); await click('#overlay [data-dlg=yes]'); await until(`studio.status.on`); await wait(300); const p = perms(); ok(p.comment && !p.move && !p.defects, `saved: ${JSON.stringify(p)}`); ok(/posts comments/.test(await header()), `the header says: ${await header()}`); await shot('auto-on');
        await mayAll(true); ok(/posts by itself/.test(await header()), `with all on: ${await header()}`); await mayAll(false); ok(/drafts wait for you/.test(await header()), `with none on: ${await header()}`);
        await click('[data-s=toggle]'); await until(`!studio.status.on`); await click('[data-s=toggle]'); await wait(400); ok(!(await js(`!!document.querySelector('#ap-choice')`)) && await js('studio.status.on') && !Object.values(perms()).some(Boolean), 'a project that was asked before is asked again, or its permissions changed');
      });
      await part('d17 posting by itself: no text says that nothing reaches Jira before you approve', async (ok) => {
        await mayAll(true); const s = await js(`emptyPaneHtml([])`); ok(!/Nothing reaches Jira until you approve/.test(s) && /As you allowed/.test(s), `it says: ${s.slice(0, 400)}`);
      });
      await part('d18 an automatic post that failed says why, what went and what to press', async (ok) => {
        await js(`S().savePart({ pid: ${JSON.stringify(pid)}, part: { notes: '' } })`); await jira('/__fail?comment=1'); await js(`(async () => { await S().requeue(${JSON.stringify(pid)}, 'SHOP-102'); await S().run(${JSON.stringify(pid)}, 'SHOP-102'); })()`); const t0 = Date.now(); while (Date.now() - t0 < 40000 && !(await js(`S().status(${JSON.stringify(pid)}).then((x) => { const t = x.tickets.find((y) => y.key === 'SHOP-102'); return ['awaiting-approval', 'posted', 'failed'].includes(t.state) ? t.state : ''; })`))) { answer(); await wait(200); }
        await js(`openProjectTicket(${JSON.stringify(pid)}, 'SHOP-102')`); await wait(900); await js('loadStatus().then(renderStudio)'); await wait(400); await shot('auto-failed'); const t = await text('#post-failed'); ok(/^Posting failed: .+ Not sent: .*comment.* Press "[^"]+" to try again\./.test(t), `on top it says: ${t || 'nothing'}`); ok(/POSTING FAILED[\s\S]*SHOP-102/i.test(await js(`document.querySelector('.s-list').innerText`)), 'the list shows an ordinary draft');
      });
      await part('d19 a damaged file: counted, listed, and one press leads to the question', async (ok) => {
        await mayAll(false); await js(`S().on(${JSON.stringify(pid)}, false)`); await until2('SHOP-102', await state('SHOP-102')); await js(`(() => { studio.sel = null; studio.view = 'tickets'; renderStudio(); })()`); const count = async () => Number(/(\d+) needs? you/.exec(await header())?.[1] ?? 0); const n0 = await count();
        const f = path.join(app.getPath('userData'), 'projects', pid, 'state.json'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').slice(0, 200)); await js(`loadStatus().then(() => { renderStudio(); renderStatus(); })`); await wait(300); await shot('damaged');
        ok(await count() === n0 + 1, `the header counts: ${await header()}`); const row_ = await text('[data-now=needs]'); ok(/A data file was damaged/.test(row_) && !/Nothing waits for you/.test(row_), `the page says: ${row_}`);
        for (const [from, go] of [['sessions', `document.querySelector('#top [data-act=sessions]').click()`], ['loop', 'showLoop()'], ['the setup', `(() => { studio.view = 'tickets'; studio.builder = newBuilder(); renderStudio(); })()`]]) { await js(go); await wait(300); await click('#status [data-act=needs]'); await wait(300); ok(await js(`document.activeElement?.dataset.s === 'confirm-damage'`) && await at('#damage-ask'), `from ${from} the header does not lead to it`); } await click('#damage-ask [data-s=confirm-damage]'); await until(`!document.querySelector('#damage-ask')`); await wait(200); ok(await count() === n0, 'it is still counted');
      });
      await part('d20 what could not be saved, a ticket another project posted, rules nobody confirmed: each is counted and listed', async (ok) => {
        const put = (key, more, st = {}) => js(`(() => { window.__st ??= studio.status; studio.status = { ...__st, ...${JSON.stringify(st)}, tickets: __st.tickets.map((t) => ({ ...t, ...(t.key === '${key}' ? ${JSON.stringify(more)} : t.state === 'awaiting-approval' ? { state: 'stopped' } : {}) })) }; studio.sel = null; renderStudio(); renderStatus(); })()`); await js('window.__st = null');
        for (const [key, more, says, pin] of [['SHOP-101', { notSaved: true, error: 'What went out is not on record yet: the disk may be full.' }, 'not saved yet', 'not-saved'], ['SHOP-104', { state: 'queued', decide: 'SHOP-104 was already tested and posted from the project "Other shop"' }, 'posted from another project', 'decide']]) {
          await put(key, more); await wait(100); const h_ = await header(); ok(/1 needs you/.test(h_) && !/posting failed/.test(h_), `${says}: the header says ${h_}`); const l = await text('[data-now=needs]'); ok(l.includes(key) && l.includes(says), `${says}: the page says ${l}`); ok(new RegExp(`NEEDS YOU[\\s\\S]*${key}`).test(await js(`document.querySelector('.s-list').innerText`)), `${says}: not under NEEDS YOU`);
          await js(`(() => { studio.sel = '${key}'; studio.pane = 'overview'; renderStudio(); })()`); await wait(100); await shot(pin); ok(await js(`document.querySelector('#pin')?.dataset.pin`) === pin && !(await js(`!!document.querySelector('#studio [data-s=retry-post], #queued-says')`)), `${says}: the ticket does not say it, or says something else too`);
        }
        await put('', {}, { notConfirmed: 'its rules were changed outside Test Lab' }); await wait(100); ok(/1 needs you/.test(await header()) && /its rules were changed outside/.test(await text('[data-now=needs]')), `the rules: ${await header()}`); await click('#status [data-act=needs]'); await wait(500); ok(await js(`!!sheet.mode && !!document.querySelector('#sheet-custom')`), 'it does not lead to the rules'); await js('closeSheet()'); await js(`(() => { studio.status = __st; renderStudio(); renderStatus(); })()`);
      });
      await part('d21 an empty list, or nothing run yet: what the project waits for is on the page too, and a look at the coordinator redraws nothing', async (ok) => {
        const put = (st) => js(`(() => { window.__st ??= studio.status; studio.status = { ...__st, lastError: null, ...${JSON.stringify(st)} }; studio.sel = null; renderStudio(); renderStatus(); })()`); await js('window.__st = null'); const fresh = await js(`studio.status.tickets.slice(0, 1).map((t) => ({ key: t.key, summary: t.summary, state: 'queued', status: t.status }))`);
        for (const tickets of [[], fresh]) {
          const now = tickets.length ? 'nothing run' : 'empty list'; await put({ tickets, notConfirmed: 'its rules were changed outside Test Lab' }); await wait(100); ok(/1 needs you/.test(await header()) && /its rules were changed outside/.test(await text('[data-now=needs]')) && await at('#studio .s-empty'), `${now}: rules: ${await text('[data-now=needs]')}`); if (!tickets.length) await shot('empty-rules');
          await put({ tickets, unreadable: 'state.json' }); await wait(100); ok(/cannot be read/.test(await text('[data-now=needs]')) && await at('#damage-ask'), `${now}: the unreadable list: ${await text('[data-now=needs]')}`); await click('#status [data-act=needs]'); await wait(200); ok(await at('#damage-ask'), `${now}: no way to the reason`);
          await put({ tickets }); ok(!(await js(`!!document.querySelector('[data-now]')`)) && await at('#studio .s-empty'), `${now}: nothing waits, and the page says something else than how to begin`);
          await js(`(() => { document.querySelector('#studio .s-empty').dataset.same = '1'; onCoordHealth(); onCoordHealth(); })()`); await wait(100); ok(await js(`!!document.querySelector('#studio .s-empty[data-same]')`), `${now}: a look at the coordinator draws the page again`);
        }
        await js(`(() => { studio.status = __st; renderStudio(); renderStatus(); })()`);
      });
      await part('d22 before Jira was ever checked the page says that, with the button; a locked keychain is not a missing token', async (ok) => {
        const put = (st) => js(`(() => { window.__st ??= studio.status; studio.status = { ...__st, lastError: null, lastErrorKind: null, tickets: [], ...${JSON.stringify(st)} }; studio.sel = null; renderStudio(); renderStatus(); })()`); await js('window.__st = null');
        await put({ lastPoll: null }); await wait(100); let t = await text('#studio .s-empty'); ok(/Jira was not checked yet for this project/.test(t) && !/is waiting in/.test(t) && await at('#studio .s-empty [data-s=poll]'), `never checked: ${t}`); await shot('never-checked');
        await put({ lastPoll: new Date().toISOString() }); await wait(100); t = await text('#studio .s-empty'); ok(/No Story or Bug is waiting in "Ready for QA" yet/.test(t), `checked: ${t}`);
        await put({ lastPoll: null, lastError: 'The saved Jira token cannot be read now', lastErrorKind: 'keychain' }); await wait(100); t = `${await header()} ${await text('#studio')}`; ok(/cannot be read/.test(await header()) && /keychain is locked/.test(t) && !/No (Jira )?token/i.test(t), `keychain: ${t.slice(0, 300)}`); await shot('keychain');
        await js(`(() => { studio.status = __st; renderStudio(); renderStatus(); })()`);
      });
      if (wrong.length) throw new Error(`${wrong.length} of the day's checks: ${wrong.join(', ')} (see WRONG above)`);
      done = true; log('all of the day\'s checks passed'); app.quit();
    } catch (e) { await shot('failed').catch(() => {}); done = true; log('FAILED', e.stack ?? String(e)); app.exit(1); }
  });
};
