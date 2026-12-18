// Driven by tests/window.js; fictional data only.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app, getProduct = () => null) => {
  const T = process.env.T;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const shot = async (name) => { await win.webContents.capturePage(); await wait(300); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `studio-${name}.png`), (await win.webContents.capturePage()).toPNG()); };
  const click = (sel) => js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return false; b.click(); return true; })()`);
  const fill = (sel, v, ev = 'input') => js(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); if (!i) return false; i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event(${JSON.stringify(ev)}, { bubbles: true })); return true; })()`);
  const until = async (code, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code); if (v) return v; await wait(120); } throw new Error(`timed out: ${code.slice(0, 80)}`); };
  const stepName = () => js(`document.querySelector('.s-steps .on')?.textContent`);
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      await until(`studio.open && !!studio.builder`);
      log('1 first launch opens the builder at:', await stepName()); await shot('1-welcome');
      await click('[data-s=next]'); await wait(200);
      await click('[data-s=next]'); await wait(200); log('2 claude step without a key (demo engine lets it pass):', await stepName());
      await click('[data-s=back]'); await wait(150);
      log('  claude step offers:', await js(`[...document.querySelectorAll('.s-pick b')].map(b => b.textContent).join(' / ') + ' | default: ' + document.querySelector('[data-engine]:checked').dataset.engine`));
      await click('[data-engine=api-key]'); await until(`!!document.querySelector('[data-b="claude.key"]')`); await fill('[data-b="claude.key"]', 'not-a-key'); await click('[data-s=claude-check]'); await wait(400);
      log('  bad key:', await js(`document.querySelector('.s-step .g.fail')?.textContent`));
      await fill('[data-b="claude.key"]', 'sk-ant-fixture-key-000000000000000000'); await click('[data-s=claude-check]'); await until(`studio.data.claudeKeySet`); await click('[data-engine=claude-code]'); await wait(300);
      await shot('2-claude'); await click('[data-s=next]'); await wait(200);
      await click('[data-s=next]'); await wait(200); log('3 jira step blocks until connected:', await js(`document.querySelector('.s-step .g.fail')?.textContent`));
      await fill('[data-b="jira.site"]', 'shop.atlassian.net'); await fill('[data-b="jira.email"]', 'qa@example.test'); await fill('[data-b="jira.token"]', 'wrong'); await click('[data-s=jira-connect]'); await until(`!studio.builder.jira.busy && studio.builder.jira.error`);
      log('  wrong token:', await js(`studio.builder.jira.error`));
      await fill('[data-b="jira.token"]', 'stub-token'); await click('[data-s=jira-connect]'); await until(`!!studio.builder.jira.me`);
      log('  connected:', await js(`document.querySelector('.s-step .g.pass')?.textContent + ' | projects: ' + [...document.querySelectorAll('[data-b=projectKey] option')].map(o => o.textContent).join(', ')`));
      await fill('[data-b="projectKey"]', 'SHOP', 'change'); await shot('3-jira'); await click('[data-s=next]');
      await until(`!!studio.builder.disc`); await wait(200);
      log('4 workflow read from Jira:', await js(`JSON.stringify({ flow: [...document.querySelectorAll('.s-status')].map(b => (b.classList.contains('on') ? '[' : '') + b.textContent.trim() + (b.classList.contains('on') ? ']' : '')), types: [...document.querySelectorAll('.s-step .filters .on')].map(b => b.textContent), pass: document.querySelector('[data-b="wf.onPass"]').value, fail: document.querySelector('[data-b="wf.onFail"]').value, team: [...document.querySelectorAll('.s-team div')].map(d => d.querySelector('span').textContent + '=' + d.querySelector('select').value) })`));
      await shot('4-workflow'); await click('[data-s=next]'); await wait(200);
      await click('[data-s=next]'); await wait(200); log('5 application step blocks without a folder:', await js(`studio.note`));
      await fill('[data-b="repo"]', `${T}/prod1/repo`, 'change'); await until(`!!studio.builder.repoInfo`); await wait(200);
      log('  read from the repository:', await js(`JSON.stringify({ note: document.querySelector('.s-note')?.innerText.replace(/\\n/g, ' ').slice(0, 150), envs: studio.builder.environments, accounts: studio.builder.accounts.map(a => a.label + ':' + a.env) })`));
      await fill('[data-b="accounts.0.username"]', 'admin@example.test'); await fill('[data-b="accounts.0.password"]', 'hunter2-fixture'); await click('[data-s=add-prop]'); await wait(150); await fill('[data-b="properties.0.name"]', 'browserstack_access_key'); await fill('[data-b="properties.0.description"]', 'BrowserStack key for real devices'); await fill('[data-b="properties.0.value"]', 'bs-window-secret');
      log('  property row:', await js(`JSON.stringify({ secretByDefault: document.querySelector('[data-s-secret="0"]').checked, masked: document.querySelector('[data-b="properties.0.value"]').type })`)); await shot('5-application');
      await click('[data-s=next]'); await wait(300);
      // the "How you work" step, prefilled from Jira and the repository
      const pr = JSON.parse(await js(`JSON.stringify({ step: document.querySelector('.s-steps .on')?.textContent, defects: studio.builder.practices.defects, never: studio.builder.practices.moves.never, seed: studio.builder.practices.testData.seed, cred: studio.builder.practices.credentials.source, suggestions: [...document.querySelectorAll('[data-s=add-stage][data-tpl]')].filter(b => b.dataset.tpl).map(b => JSON.parse(b.dataset.tpl).name) })`));
      log('5b how you work, proposed:', JSON.stringify(pr));
      if (!/How you work/.test(pr.step) || pr.defects.mode !== 'subtask' || pr.defects.issueType !== 'Rework' || pr.never.join() !== 'Done' || pr.seed !== 'npm run db:seed' || pr.cred !== 'repo-env' || !pr.suggestions.includes('Before merge')) throw new Error('the practices step did not propose what Jira and the repository show');
      await wait(700); await shot('5b-practices');
      await click('[data-s=add-stage][data-tpl]:not([data-tpl=""])'); await wait(150);
      await js(`(() => { const s = document.querySelector('[data-b="stages.0.onPass"]'); s.value = 'Ready for QA'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await wait(150);
      await click('[data-s=never][data-name="Tested"]'); await wait(100);
      await click('[data-s=env-from-files]'); await wait(100);
      const envs = await js(`JSON.stringify(studio.builder.environments)`);
      log('  added the suggested stage, Tested as never-touch, environments from env files:', envs);
      await click('[data-s=next]'); await wait(200);
      const blocked = await js(`studio.note`); log('  a pass move into a never-touch status is refused:', blocked);
      await click('[data-s=never][data-name="Tested"]'); await wait(100);
      await js(`(() => { const s = document.querySelector('[data-bc="practices.github.prComments"]'); s.checked = true; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await wait(150);
      await fill('[data-b="githubToken"]', 'gh-window-secret');
      await click('[data-s=next]'); await wait(300); log('6 review:', await js(`document.querySelector('.s-note').innerText.replace(/\\n/g, ' ').slice(0, 900)`)); await shot('6-review');
      if (!(await js(`/Before merge/.test(document.querySelector('.s-note').innerText) && /sub-task/.test(document.querySelector('.s-note').innerText)`))) throw new Error('the review does not list the stages and their writes');
      const warnOff = await js(`document.querySelectorAll('.s-warn').length`);
      await js(`(() => { studio.builder.wf.posting = 'auto'; renderStudio(); })()`); await wait(150);
      const warnAuto = await js(`[...document.querySelectorAll('.s-warn')].map((w) => w.innerText).join(' | ')`); await shot('6b-review-warning');
      await js(`(() => { studio.builder.wf.posting = 'confirm'; renderStudio(); })()`); await wait(150);
      log('6b review warns about automatic posting:', warnAuto.slice(0, 120), '| warnings when approving:', warnOff);
      if (!/Automatic posting is on/.test(warnAuto)) throw new Error('the review does not warn about automatic posting');
      if (warnOff !== 0) throw new Error('the review warns although nothing is risky');
      await click('[data-s=create]'); await until(`!studio.builder && studio.status && studio.status.tickets.length > 0`);
      log('7 board after creation:', await js(`JSON.stringify({ bar: document.querySelector('.s-bar').innerText.replace(/\\n/g, ' ').slice(0, 110), tickets: [...document.querySelectorAll('.s-ticket')].map(b => b.querySelector('b').textContent) })`));
      await click('.s-ticket[data-key="SHOP-101"]'); await wait(400); await shot('7-board');
      await click('[data-s=run]'); await until(`studio.status.active?.requests.some(r => r.kind === 'permission')`); await wait(300);
      // 8g run controls: a running ticket shows pause (grey) and stop (red) as bare icons (no box), and no play
      const ctl = await js(`JSON.stringify([...document.querySelectorAll('.s-thead .runctl button')].map(b => b.className.replace('runbtn ', '') + ':' + getComputedStyle(b).color + ':' + getComputedStyle(b).backgroundColor + ':' + getComputedStyle(b).borderTopWidth))`);
      log('8g run controls:', ctl);
      const red = await js(`(() => { const d = document.createElement('span'); d.style.color = 'var(--red)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; })()`); // the theme's red: light and dark differ
      if (!new RegExp(`"pause:[^"]+","stop:${red.replace(/[()]/g, '\\$&')}:rgba\\(0, 0, 0, 0\\):0px"`).test(ctl) || /play|replay/.test(ctl) || await js(`[...document.querySelectorAll('.runctl button')].some(b => b.innerText.trim() || !b.querySelector('svg') || !b.getAttribute('aria-label'))`)) throw new Error(`a running ticket should show pause and a red stop only: ${ctl}`);
      // 8i the board's ticket pane has the same controls for the project that owns the ticket, aimed at that ticket
      // even when the Projects view has another one selected; a ticket no project owns gets none
      const board = await js(`(async () => { const keep = studio.sel; studio.sel = 'SHOP-102'; state.ticket = 'SHOP-101'; await refreshRunCtl('SHOP-101'); const own = runCtlHtml(); state.ticket = 'NOPE-1'; await refreshRunCtl('NOPE-1'); const none = runCtlHtml(); state.ticket = null; state.runCtl = null; studio.sel = keep; const d = document.createElement('div'); d.innerHTML = own; return JSON.stringify({ own: [...d.querySelectorAll('button')].map((b) => b.dataset.do + '@' + b.dataset.key + (b.dataset.s ? ' data-s' : '')), none }); })()`);
      log('8i board run controls:', board);
      if (board !== JSON.stringify({ own: ['pause@SHOP-101', 'stop@SHOP-101'], none: '' })) throw new Error(`the board's ticket pane does not carry the owning project's run controls: ${board}`);
      // ...and a click on the board's stop reaches the board's handler with that project and ticket (runCtl swapped for
      // a recorder so the demo run keeps going for the next steps)
      const clicked = await js(`(async () => { studio.sel = 'SHOP-102'; state.ticket = 'SHOP-101'; await refreshRunCtl('SHOP-101'); const real = runCtl; let got = null; runCtl = (el) => { got = { ...el.dataset }; }; const host = document.createElement('div'); host.innerHTML = runCtlHtml(); document.body.appendChild(host); host.querySelector('[data-do=stop]').dispatchEvent(new MouseEvent('click', { bubbles: true })); runCtl = real; host.remove(); state.ticket = null; state.runCtl = null; return JSON.stringify({ ...got, pid: got?.pid === studio.data.projects.find((p) => p.name === 'SHOP')?.id ? 'SHOP' : got?.pid, stillRunning: studio.status.active?.key ?? null }); })()`);
      log('8i board stop click:', clicked);
      if (clicked !== JSON.stringify({ act: 'runctl', do: 'stop', pid: 'SHOP', key: 'SHOP-101', stillRunning: 'SHOP-101' })) throw new Error(`a board stop click does not reach the board handler for SHOP-101: ${clicked}`);
      log('8 run asks permission:', await js(`document.querySelector('.s-req').innerText.replace(/\\n/g, ' ').slice(0, 130)`)); await shot('8-permission');
      // 8b the QA LOOP panel reports the project's run waiting for the person, not "loop not running"
      const lh = await js(`window.lab.loopStatus().then((h) => JSON.stringify({ status: h.status, key: h.product?.key, q: h.questions?.[0]?.question }))`);
      log('8b loop panel:', lh);
      if (!/"status":"needs-you","key":"SHOP-101"/.test(lh)) throw new Error(`the loop panel does not report the waiting project run: ${lh}`);
      const banner = await js(`(async () => { chat.health = await window.lab.loopStatus(); chat.open = true; renderChat(); const b = document.querySelector('[data-chat="open-project"]'); const t = document.querySelector('.c-banner')?.innerText.replace(/\\n/g, ' ').slice(0, 160); studio.sel = null; b?.click(); await new Promise((r) => setTimeout(r, 600)); chat.open = false; renderChat(); return JSON.stringify({ t, button: b?.innerText, sel: studio.sel }); })()`);
      log('8c loop panel banner:', banner);
      if (!/open SHOP-101/.test(banner) || !/"sel":"SHOP-101"/.test(banner)) throw new Error(`the loop panel banner does not lead to the ticket: ${banner}`);
      // 8d the sprint tab and the search box list tickets with + queue / run now
      await click('[data-s=filter][data-i=sprint]'); await until(`studio.filterResult && studio.filterResult.ok`);
      const sprint = await js(`JSON.stringify({ head: document.querySelector('.s-list .s-group')?.innerText, rows: document.querySelectorAll('.s-list [data-s="run-key"], .s-list .s-ticket').length })`);
      await js(`(() => { const i = document.querySelector('#s-find'); i.value = '102'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
      await until(`studio.filter === 'search' && studio.filterResult && studio.filterResult.ok`);
      const found = await js(`JSON.stringify(studio.filterResult.tickets.map((t) => t.key))`);
      await js(`(() => { const i = document.querySelector('#s-find'); i.value = '9453'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
      await until(`studio.filterResult && studio.filterResult.ok && /9453/.test(studio.filterResult.name)`);
      const missing = await js(`document.querySelector('.s-list').innerText.replace(/\\n/g, ' ').slice(0, 160)`);
      log('8d search for a missing number:', missing);
      if (!/SHOP-9453 does not exist/.test(missing)) throw new Error(`a missing ticket is not explained: ${missing}`);
      await shot('8d-search');
      // the search box collapses to a pill in a narrow list and opens over the tabs when clicked
      const fit = await js(`(async () => { const l = document.querySelector('.s-list'); l.style.width = '420px'; l.style.flex = '0 0 420px'; const i = document.querySelector('#s-find'); i.blur(); i.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); await new Promise((r) => setTimeout(r, 100)); const small = Math.round(i.getBoundingClientRect().width); i.focus(); i.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); await new Promise((r) => setTimeout(r, 100)); const open = Math.round(i.getBoundingClientRect().width); return JSON.stringify({ small, open }); })()`);
      await shot('8d-search-narrow-open');
      await js(`(() => { const f = document.querySelector('#s-find'); f.value = '3357'; f.blur(); f.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); })()`); await wait(150); await shot('8d-search-narrow-closed');
      const hidden = await js(`getComputedStyle(document.querySelector('#s-find')).color`);
      await js(`(() => { const f = document.querySelector('#s-find'); f.value = ''; const l = document.querySelector('.s-list'); l.style.width = ''; l.style.flex = ''; })()`);
      log('8d collapsed search text color:', hidden);
      if (!/rgba\(0, 0, 0, 0\)|transparent/.test(hidden)) throw new Error(`the collapsed search box shows its text over the icon: ${hidden}`);
      await js(`(() => { const f = document.querySelector('#s-find'); f.blur(); f.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); const l = document.querySelector('.s-list'); l.style.width = ''; l.style.flex = ''; })()`);
      log('8d narrow search box (collapsed, opened):', fit);
      if (!(JSON.parse(fit).small <= 40 && JSON.parse(fit).open >= 360)) throw new Error(`the search box does not collapse and open: ${fit}`);
      await click('[data-s=filter][data-i=""]'); await wait(200);
      log('8d sprint tab:', sprint, '| search "102":', found);
      if (!/SPRINT/.test(sprint) || found !== '["SHOP-102"]') throw new Error(`sprint or search did not list tickets: ${sprint} ${found}`);
      // 8d without a coordinator, the console follows the project's run: its live log, and text sent to its agent; the
      // top bar's button is now "console" and opens only that (no assistant, no activity tabs)
      const conTab = await js(`(async () => { const btn = document.querySelector('#top [data-act=console]'); const chatBtn = !!document.querySelector('#top [data-act=chat]'); btn.click(); await new Promise((r) => setTimeout(r, 1500)); const log = document.querySelector('#run-con-log')?.innerText ?? ''; const head = document.querySelector('#chat .c-head')?.innerText.replace(/\\n/g, ' ') ?? ''; const tabs = document.querySelectorAll('#chat [data-chat=mode]').length; document.querySelector('#run-con-in').value = 'Use the staging environment.'; await sendToRun(); await new Promise((r) => setTimeout(r, 300)); const note = runCon.note; return JSON.stringify({ button: btn.innerText.trim(), chatBtn, head: head.slice(0, 60), tabs, handed: /Handing SHOP-101/.test(log), waiting: /waiting for you/.test(log), note }); })()`);
      await js(`(() => { studio.open = false; renderStudio(); placeConsole(); })()`); await wait(300); await shot('8d-run-console'); await js(`(() => { studio.open = true; renderStudio(); })()`);
      await js(`(() => { closeChat(); })()`);
      log('8d console button and console:', conTab);
      if (!/"button":"▸_ console","chatBtn":false/.test(conTab) || !/"head":"CONSOLE/.test(conTab) || !/"tabs":0/.test(conTab) || !/"handed":true/.test(conTab) || !/"note":"Sent/.test(conTab)) throw new Error(`the console button does not open the run's console: ${conTab}`);
      // 8h the ticket's own Activity tab shows that ticket's project run (the agent's messages and its Achilles delegation)
      const actTab = await js(`(async () => { await openTicket('SHOP-101'); document.querySelector('#detail .tabs [data-tab=activity]').click(); await new Promise((r) => setTimeout(r, 1500)); const el = document.querySelector('#t-actlog'); const txt = el?.innerText ?? ''; return JSON.stringify({ tabs: [...document.querySelectorAll('#detail .tabs [data-tab]')].map((b) => b.dataset.tab).join(','), head: document.querySelector('.t-act > .faint')?.innerText, runs: document.querySelectorAll('.t-act [data-tc=run]').length, delegated: /delegated/i.test(txt), waiting: /asked you/.test(txt) }); })()`);
      await js(`(() => { studio.open = false; renderStudio(); })()`); await wait(300); await shot('8h-ticket-activity');
      await js(`(async () => { document.querySelector('#detail .tabs [data-tab=assistant]').click(); await askTicket('SHOP-101', 'Why is the run waiting?'); })()`); await wait(300); await shot('8h-board-assistant'); await js(`(() => { studio.open = true; renderStudio(); })()`);
      log('8h ticket activity follows its run:', actTab);
      if (!/assistant,activity"/.test(actTab) || !/SHOP · the runs of SHOP-101/.test(actTab) || !/"runs":1/.test(actTab) || !/"delegated":true/.test(actTab)) throw new Error(`the ticket's activity tab does not follow its run: ${actTab}`);
      await js(`closeDetail()`);
      // 8j the ticket's assistant (Projects pane): it answers from the ticket's context (here, the fixture Achilles
      // report, with the account password masked) through a claude without tools, and its message for the testing
      // agent goes to the running run only after a yes
      const asst = await js(`(async () => { document.querySelector('#studio [data-s=pane][data-pane=assistant]').click(); await new Promise((r) => setTimeout(r, 800)); const ctx = paneOf('SHOP-101')?.querySelector('.t-ctx')?.innerText.replace(/\\n/g, ' ') ?? ''; await askTicket('SHOP-101', 'What did the testing find?'); const box = paneOf('SHOP-101'); const text = box.querySelector('.t-log').innerText; const btn = box.querySelector('[data-tc=send-agent]'); return JSON.stringify({ ctx: ctx.slice(0, 220), report: /qa-fixture1\\/reports\\/repro-f1.md: The basket total drops the delivery fee/.test(text), masked: !text.includes('hunter2-fixture') && /signed in with ••••••/.test(text), tools: /Tools: none/.test(text), state: (/State: ([^.]*)/.exec(text) ?? [])[1], button: btn?.innerText }); })()`);
      await shot('8j-ticket-assistant');
      log('8j ticket assistant:', asst);
      if (!/"report":true,"masked":true,"tools":true/.test(asst) || !/"button":"send to the running agent →"/.test(asst) || !/Achilles run folder/.test(asst)) throw new Error(`the ticket assistant does not answer from the ticket's context: ${asst}`);
      const sent = await js(`(async () => { paneOf('SHOP-101').querySelector('[data-tc=send-agent]').click(); await new Promise((r) => setTimeout(r, 200)); const confirm = paneOf('SHOP-101').querySelector('.c-confirm')?.innerText.replace(/\\n/g, ' ').slice(0, 80); paneOf('SHOP-101').querySelector('[data-tc=yes]').click(); await new Promise((r) => setTimeout(r, 1200)); const ev = await window.lab.studio.events(studio.pid, studio.status.active.runId); return JSON.stringify({ confirm, note: chatOf('SHOP-101').msgs.at(-1).text, reached: ev.events.some((e) => e.kind === 'you' && /Re-test step 3/.test(e.text ?? '')) }); })()`);
      log('8j message for the running agent:', sent);
      if (!/"confirm":"Send this to the running agent\?/.test(sent) || !/"reached":true/.test(sent)) throw new Error(`the assistant's message does not reach the running agent after a yes: ${sent}`);
      // 8l typing in the assistant while the Projects view re-renders (a live run updates it every few seconds) and
      // while the assistant repaints: the cursor stays where it was, so the next letter lands there and not at the start
      const caret = await js(`(async () => {
        const box = () => document.querySelector('#studio .t-chat[data-key="SHOP-101"] #ticket-in');
        const type = (ch) => { const t = box(); const at = t.selectionStart; t.value = t.value.slice(0, at) + ch + t.value.slice(t.selectionEnd); t.selectionStart = t.selectionEnd = at + ch.length; t.dispatchEvent(new Event('input', { bubbles: true })); };
        const t = box(); t.focus(); t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true }));
        for (const ch of 'are you screen recording') type(ch);
        renderStudio(); type('?');
        const end = box().value;
        box().setSelectionRange(4, 7); renderStudio(); type('they');
        const mid = box().value;
        box().setSelectionRange(3, 3); paintAssistant('SHOP-101'); type(',');
        const paint = box().value;
        const r = { end, mid, paint, focused: document.activeElement === box() };
        box().value = ''; box().dispatchEvent(new Event('input', { bubbles: true }));
        return JSON.stringify(r);
      })()`);
      log('8l typing through re-renders:', caret);
      if (caret !== JSON.stringify({ end: 'are you screen recording?', mid: 'are they screen recording?', paint: 'are, they screen recording?', focused: true })) throw new Error(`re-renders move the cursor in the assistant box: ${caret}`);
      await js(`(() => { studio.pane = 'activity'; renderStudio(); })()`);
      await click('[data-s=allow]'); await until(`studio.status.active?.requests.some(r => r.kind === 'question')`); await wait(300);
      log('  then a question:', await js(`document.querySelector('#studio .s-req').innerText.replace(/\\n/g, ' ').slice(0, 110)`));
      // 8n several questions at once: a pick survives the redraw a run event causes, and the run gets nothing until all are answered
      const multi = await js(`(async () => {
        const fake = { id: 'fake-2q', kind: 'question', questions: [{ question: 'Q one?', options: [{ label: 'a', description: '' }, { label: 'b', description: '' }] }, { question: 'Q two?', options: [{ label: 'c', description: '' }] }] };
        studio.status.active.requests.push(fake); renderStudio();
        document.querySelector('#studio [data-s=choose][data-id="fake-2q"][data-label="a"]').click();
        await new Promise((r) => setTimeout(r, 200));
        await loadStatus(); studio.status.active.requests.push(fake); renderStudio();
        const btn = document.querySelector('#studio [data-s=choose][data-id="fake-2q"][data-label="a"]');
        const box = btn.closest('.s-req');
        const r = { kept: btn.classList.contains('primary'), progress: /1 of 2 answered/.test(box.innerText), open: !!document.querySelector('#studio [data-s=choose][data-id="fake-2q"][data-label="c"]') };
        delete studio.picks['fake-2q']; await loadStatus(); renderStudio();
        return JSON.stringify(r);
      })()`);
      log('8n a pick survives a redraw:', multi);
      if (multi !== JSON.stringify({ kept: true, progress: true, open: true })) throw new Error(`a partly answered question set is lost on redraw: ${multi}`);
      // 8o one at a time: type an answer, press its "answer", then pick the next; the first is kept (✓, 1 of 2) and the
      // second sends both. A fake request, so the send ends in "no longer open": proof it was attempted with both.
      const oneByOne = await js(`(async () => {
        const fake = { id: 'fake-1by1', kind: 'question', questions: [{ question: 'First?', options: [{ label: 'x', description: '' }] }, { question: 'Second?', options: [{ label: 'y', description: '' }] }] };
        const push = () => { if (!studio.status.active.requests.some((r) => r.id === fake.id)) studio.status.active.requests.push(fake); renderStudio(); };
        push();
        const box = document.querySelector('#studio [data-answer="fake-1by1:0"]'); box.value = 'typed first'; box.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('#studio [data-s=answer-text][data-id="fake-1by1"][data-q="0"]').click();
        await new Promise((r) => setTimeout(r, 200)); await loadStatus(); push();
        const blk = document.querySelector('#studio [data-answer="fake-1by1:0"]').closest('.s-req');
        const after1 = { kept: document.querySelector('#studio [data-answer="fake-1by1:0"]').value === 'typed first', count: /1 of 2 answered/.test(blk.innerText), sent: !!studio.note };
        document.querySelector('#studio [data-s=choose][data-id="fake-1by1"][data-label="y"]').click();
        await new Promise((r) => setTimeout(r, 400));
        const after2 = { sent: /no longer open/.test(studio.note ?? '') };
        delete studio.picks['fake-1by1']; for (const k of Object.keys(studio.drafts)) if (k.startsWith('fake-1by1')) delete studio.drafts[k]; studio.note = null; await loadStatus(); renderStudio();
        return JSON.stringify({ after1, after2 });
      })()`);
      log('8o answering one question at a time:', oneByOne);
      if (oneByOne !== JSON.stringify({ after1: { kept: true, count: true, sent: false }, after2: { sent: true } })) throw new Error(`answering one question at a time does not work: ${oneByOne}`);
      // 8p an activity log keeps its place through a redraw: at the end it follows the newest line; scrolled up it stays put
      const scroll = await js(`(async () => {
        studio.pane = 'activity';
        for (let i = 0; i < 120; i++) studio.events.push({ kind: 'say', agent: 'orchestrator', text: 'filler line ' + i, at: new Date().toISOString() });
        renderStudio();
        const log = () => document.querySelector('#studio .s-log');
        const scrollable = log().scrollHeight > log().clientHeight + 100;
        log().scrollTop = 40; renderStudio();
        const keptUp = log().scrollTop;
        log().scrollTop = log().scrollHeight; renderStudio();
        const followsEnd = log().scrollHeight - log().scrollTop - log().clientHeight < 80;
        studio.events.splice(-120); renderStudio();
        return JSON.stringify({ scrollable, keptUp, followsEnd });
      })()`);
      log('8p log scroll through a redraw:', scroll);
      if (scroll !== JSON.stringify({ scrollable: true, keptUp: 40, followsEnd: true })) throw new Error(`an activity log jumps on redraw: ${scroll}`);
      // 8r the wheel, as the trackpad sends it, on a window that is not focused (the harness window never is): a small
      // scroll up moves the log and a redraw (a live run redraws every few hundred ms) does not snap it back to the end.
      // It runs 5 times (TEST_LAB_REPEAT_8R=n for n): smooth scrolling once made it fail about 2 runs in 3; every run must pass.
      const reps8r = Math.max(1, Number(process.env.TEST_LAB_REPEAT_8R) || 5); const bad8r = [];
      for (let rep = 0; rep < reps8r; rep++) {
        const at = JSON.parse(await js(`(() => { const l = document.querySelector('#studio .s-log'); l.scrollTop = l.scrollHeight; const r = l.getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), top: l.scrollTop }); })()`));
        const focused = win.isFocused();
        for (let i = 0; i < 3; i++) { win.webContents.sendInputEvent({ type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: 10, canScroll: true }); await wait(80); }
        await wait(300);
        const moved = await js(`document.querySelector('#studio .s-log').scrollTop`);
        await js(`renderStudio()`); await wait(150);
        const kept = await js(`document.querySelector('#studio .s-log').scrollTop`);
        await js(`(() => { const l = document.querySelector('#studio .s-log'); l.scrollTop = l.scrollHeight; l.dispatchEvent(new Event('scroll')); })()`); await wait(100);
        await js(`(() => { studio.events.push({ kind: 'say', agent: 'orchestrator', text: 'one more line', at: new Date().toISOString() }); renderStudio(); const l = document.querySelector('#studio .s-log'); return null; })()`);
        const follows = await js(`(() => { const l = document.querySelector('#studio .s-log'); return l.scrollHeight - l.scrollTop - l.clientHeight < 4; })()`);
        const res = { focused, wheelMoved: moved < at.top, small: at.top - moved < 80, keptAfterRedraw: Math.abs(kept - moved) < 2, followsAgainAtEnd: follows };
        log('8r wheel on an unfocused window, then a redraw:', JSON.stringify(res));
        if (JSON.stringify(res) !== JSON.stringify({ focused: false, wheelMoved: true, small: true, keptAfterRedraw: true, followsAgainAtEnd: true })) bad8r.push(`${JSON.stringify(res)} (top ${at.top} -> ${moved} -> ${kept})`);
      }
      log(`8r ${reps8r} run(s), ${bad8r.length} failed`);
      if (bad8r.length) throw new Error(`a small wheel scroll is undone by a redraw in ${bad8r.length} of ${reps8r} runs: ${bad8r.join(' | ')}`);
      // 8m the same question on the board's ticket page, answerable there: a question is never reachable from one view only
      const boardAsk = await js(`(async () => { const was = state.ticket; state.ticket = 'SHOP-101'; await refreshRunCtl('SHOP-101'); const h = askHtml(); state.ticket = was; state.runCtl = null; return JSON.stringify({ waiting: h.includes('The run is waiting for you'), option: /data-act="ask-choose"[^>]*data-label="staging"/.test(h) }); })()`);
      log('8m board shows the question:', boardAsk);
      if (boardAsk !== JSON.stringify({ waiting: true, option: true })) throw new Error(`the board ticket page does not show the run's question: ${boardAsk}`);
      await click('[data-s=choose][data-label=staging]'); await until(`!!document.querySelector('[data-draft]')`); await wait(300);
      log('9 draft waits:', await js(`document.querySelector('.s-draft').innerText.replace(/\\n/g, ' ').slice(0, 170)`), '| Jira writes so far:', JSON.stringify(await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()));
      await shot('9-draft');
      // 9a the same for the draft: a re-render while editing in the middle keeps the cursor there
      const draftCaret = await js(`(() => { const t = document.querySelector('[data-draft]'); t.focus(); const was = t.value; t.setSelectionRange(5, 5); renderStudio(); const n = document.querySelector('[data-draft]'); return JSON.stringify({ at: n.selectionStart, focused: document.activeElement === n, same: n.value === was }); })()`);
      log('9a draft cursor through a re-render:', draftCaret);
      if (draftCaret !== JSON.stringify({ at: 5, focused: true, same: true })) throw new Error(`a re-render moves the cursor in the draft: ${draftCaret}`);
      await js(`(() => { const t = document.querySelector('[data-draft]'); t.value = t.value + '\\n\\n- Checked by a person before posting.'; })()`);
      // 9b the same verdict on the board's ticket page, with the way to approve it
      const boardVerdict = await js(`(async () => { const was = state.ticket; state.ticket = 'SHOP-101'; await refreshRunCtl('SHOP-101'); const h = verdictHtml(); state.ticket = was; state.runCtl = null; return JSON.stringify({ verdict: /VERDICT/.test(h) && /Passed/.test(h), waits: /nothing is posted yet/.test(h), open: /data-act="open-project"/.test(h) }); })()`);
      log('9b board shows the verdict:', boardVerdict);
      if (boardVerdict !== JSON.stringify({ verdict: true, waits: true, open: true })) throw new Error(`the board ticket page does not show the verdict: ${boardVerdict}`);
      await click('[data-s=approve]'); await until(`studio.status.tickets.find(t => t.key === 'SHOP-101').state === 'posted'`); await wait(300);
      const writes = await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json();
      log('10 after approval Jira got:', writes.map((w) => `${w.kind} ${w.key}${w.to ? ` -> ${w.to}` : ''}`).join(', '), '| edited line included:', JSON.stringify(writes[0].body).includes('Checked by a person'), '|', await js(`document.querySelector('.s-pane .s-note').innerText.replace(/\\n/g, ' ')`));
      await shot('10-posted');
      // 8k after the run, the same message offers to continue the finished run in its own session, behind a yes that
      // says the new draft still waits for approval (cancelled here, so the steps below keep their state)
      const follow = await js(`(async () => { document.querySelector('#studio [data-s=pane][data-pane=assistant]').click(); await new Promise((r) => setTimeout(r, 600)); await askTicket('SHOP-101', 'Have it re-test step 3.'); const box = paneOf('SHOP-101'); const btn = [...box.querySelectorAll('[data-tc=send-agent]')].at(-1); const label = btn?.innerText; btn?.click(); await new Promise((r) => setTimeout(r, 200)); const confirm = paneOf('SHOP-101').querySelector('.c-confirm')?.innerText.replace(/\\n/g, ' '); paneOf('SHOP-101').querySelector('[data-tc=no]').click(); studio.pane = 'activity'; renderStudio(); return JSON.stringify({ label, confirm: confirm?.slice(0, 400), state: studio.status.tickets.find((t) => t.key === 'SHOP-101').state }); })()`);
      log('8k follow-up on a finished run:', follow);
      if (!/"label":"continue the run with this →"/.test(follow) || !/Nothing reaches Jira until you approve that draft/.test(follow) || !/"state":"posted"/.test(follow)) throw new Error(`a finished run is not offered a follow-up behind approval: ${follow}`);
      // 8q the ticket assistant proposes a bug (its propose_bug tool, as its session gets it): it waits in the ticket's
      // approval queue in Projects, marked as the assistant's and editable, and nothing reaches Jira; "don't post" puts
      // the posted ticket back as it was
      {
        const { bugTool } = require(path.join(__dirname, '..', '..', 'src', 'product', 'ticket-agent.js'));
        const product = getProduct(); const pidW = product.projects.all().projects[0].id;
        const postedView = await js(`(async () => { const was = state.ticket; state.ticket = 'SHOP-101'; await refreshRunCtl('SHOP-101'); const h = verdictHtml(); state.ticket = was; state.runCtl = null; return JSON.stringify({ posted: /posted/.test(h), waits: /nothing is posted yet/.test(h) }); })()`);
        if (postedView !== JSON.stringify({ posted: true, waits: false })) throw new Error(`a posted ticket still reads as waiting for approval: ${postedView}`);
        const writes0 = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).length;
        const tool = bugTool({ pipeline: product.pipeline, pid: pidW, key: 'SHOP-101' });
        const r = await tool.handler({ summary: 'Basket total drops the delivery fee after a coupon', steps: ['Add an item', 'Apply SAVE10', 'Open checkout'], expected: 'The delivery fee stays in the total.', actual: 'The total drops the delivery fee.', environment: 'staging, signed in as ADMIN_USERNAME', build: 'main 412', severity: 'medium', origin: 'pre-existing', evidence: [`${T}/prod1/repo/.achilles/runs/qa-fixture1/evidence/checkout.webm`, '/etc/hosts'] });
        log('8q propose_bug answers:', r.text.slice(0, 220));
        if (r.isError || !/approval queue/.test(r.text) || !/Projects → /.test(r.text)) throw new Error(`the tool did not queue the bug: ${r.text}`);
        await js(`(async () => { studio.sel = 'SHOP-101'; studio.pane = 'activity'; await loadStatus(); renderStudio(); })()`);
        await until(`!!document.querySelector('#studio .s-draft[data-by=assistant]')`);
        const q = await js(`JSON.stringify((() => { const d = document.querySelector('#studio .s-draft[data-by=assistant]'); return { head: d.querySelector('b').textContent, chip: d.querySelector('.s-defect .chip')?.textContent, summary: d.querySelector('[data-defect-summary="0"]').value, filed: d.querySelector('.s-defect .faint').textContent, evidence: /checkout\.webm/.test(d.innerText), notAttached: /hosts/.test(d.innerText), approve: d.querySelector('[data-s=approve]').textContent, body: /Origin: pre-existing/.test(d.querySelector('[data-defect-body="0"]').value) }; })())`);
        log('8q the approval queue shows:', q); await shot('8q-assistant-bug');
        if (q !== JSON.stringify({ head: 'Proposed by the ticket assistant.', chip: 'proposed by the assistant', summary: 'Basket total drops the delivery fee after a coupon', filed: 'Rework under SHOP-101 · pre-existing', evidence: true, notAttached: true, approve: 'approve and send to SHOP-101', body: true })) throw new Error(`the proposed bug does not show as a draft to review: ${q}`);
        // editable, and the edit survives a redraw
        await fill('[data-defect-summary="0"]', 'Delivery fee dropped from the total after a coupon'); await js(`renderStudio()`);
        const kept = await js(`document.querySelector('[data-defect-summary="0"]').value`);
        if (kept !== 'Delivery fee dropped from the total after a coupon') throw new Error(`an edit to the proposed bug is lost on redraw: ${kept}`);
        const page = await js(`(async () => { const was = state.ticket; state.ticket = 'SHOP-101'; await refreshRunCtl('SHOP-101'); const h = verdictHtml(); state.ticket = was; state.runCtl = null; return JSON.stringify({ proposed: /BUGS PROPOSED BY THE ASSISTANT/.test(h), waits: /nothing is posted yet/.test(h), open: /review, edit and post/.test(h) }); })()`);
        log('8q the ticket page:', page);
        if (page !== JSON.stringify({ proposed: true, waits: true, open: true })) throw new Error(`the ticket page does not point at the proposed bug: ${page}`);
        const writes1 = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).length;
        if (writes1 !== writes0) throw new Error('proposing a bug reached Jira');
        await click('#studio [data-s=reject]'); await until(`studio.status.tickets.find(t => t.key === 'SHOP-101').state === 'posted' && !document.querySelector('#studio .s-draft[data-by=assistant]')`);
        log('8q nothing reached Jira (writes', writes0, '->', writes1, '); "don\'t post" put SHOP-101 back to posted');
      }
      // 8s the assistant's chat: one propose_bug call is one step line that names the tool once, and a small wheel
      // scroll up in the chat survives a repaint while it is still answering
      {
        await js(`(async () => { studio.pane = 'assistant'; renderStudio(); await new Promise((r) => setTimeout(r, 400)); const c = chatOf('SHOP-101'); c.busy = true; for (let i = 0; i < 60; i++) c.msgs.push({ role: 'note', text: 'earlier line ' + i }); c.msgs.push({ role: 'bot', key: 'SHOP-101', text: '', streaming: true }); paintAssistant('SHOP-101'); })()`);
        win.webContents.send('ticket-chat-event', { key: 'SHOP-101', kind: 'tool', agent: null, tool: 'mcp__testlab__propose_bug', text: 'Remove icons have no accessible name', id: 'tu1' });
        await wait(300);
        const steps = await js(`JSON.stringify([...paneOf('SHOP-101').querySelectorAll('.msg.bot:last-of-type .t-steps div')].map((d) => d.textContent))`);
        log('8s one tool call in the chat:', steps);
        if (steps !== JSON.stringify(['› propose_bug: Remove icons have no accessible name'])) throw new Error(`a propose_bug call does not read as one step: ${steps}`);
        const at = JSON.parse(await js(`(() => { const l = document.querySelector('#studio .t-log'); l.scrollTop = l.scrollHeight; const r = l.getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), top: l.scrollTop, scrollable: l.scrollHeight > l.clientHeight + 100 }); })()`));
        for (let i = 0; i < 3; i++) { win.webContents.sendInputEvent({ type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: 10, canScroll: true }); await wait(80); }
        await wait(300); const moved = await js(`document.querySelector('#studio .t-log').scrollTop`);
        win.webContents.send('ticket-chat-event', { key: 'SHOP-101', kind: 'say', agent: null, text: 'Still answering.' }); await wait(200);
        await js(`paintAssistant('SHOP-101')`); await wait(150);
        const kept = await js(`document.querySelector('#studio .t-log').scrollTop`);
        await js(`(() => { const c = chatOf('SHOP-101'); c.busy = false; c.msgs = []; studio.pane = 'activity'; renderStudio(); })()`);
        const res = { scrollable: at.scrollable, wheelMoved: moved < at.top, kept: Math.abs(kept - moved) < 2 };
        log('8s wheel in the assistant chat, then a new line and a repaint:', JSON.stringify(res), `(top ${at.top} -> ${moved} -> ${kept})`);
        if (JSON.stringify(res) !== JSON.stringify({ scrollable: true, wheelMoved: true, kept: true })) throw new Error(`a small scroll in the assistant chat is undone: ${JSON.stringify(res)}`);
      }
      // 8t a long approval draft (four proposed bugs with evidence), the posted block and the assistant's chat below
      // it: the Projects pane scrolls up and down under the wheel, also after the chat's box took focus (which scrolls
      // the pane down to it), and the chat scrolls on its own
      {
        const { bugTool } = require(path.join(__dirname, '..', '..', 'src', 'product', 'ticket-agent.js'));
        const product = getProduct(); const pidW = product.projects.all().projects[0].id;
        const evd = path.join(T, 'prod1', 'repo', '.achilles', 'runs', 'qa-fixture1', 'evidence');
        const files = ['repro-a.txt', 'repro-b.json', 'shot-c.png'].map((n) => { fs.writeFileSync(path.join(evd, n), 'x'); return path.join(evd, n); });
        const tool = bugTool({ pipeline: product.pipeline, pid: pidW, key: 'SHOP-101' });
        for (const n of [1, 2, 3, 4]) { const r = await tool.handler({ summary: `Long draft bug ${n}`, steps: ['Open checkout', 'Pay', 'Go back'], expected: 'Checkout again.', actual: 'A pending payment.', severity: 'medium', severityReason: 'customers contact support', origin: 'pre-existing', evidence: files }); if (r.isError) throw new Error(r.text); }
        await js(`(async () => { studio.sel = 'SHOP-101'; studio.pane = 'assistant'; await loadStatus(); renderStudio(); await new Promise((r) => setTimeout(r, 500)); const c = chatOf('SHOP-101'); for (let i = 0; i < 40; i++) c.msgs.push({ role: 'note', text: 'chat line ' + i }); paintAssistant('SHOP-101'); })()`);
        await wait(300);
        const geo = (sel) => js(`JSON.stringify((() => { const e = document.querySelector('${sel}'); const r = e.getBoundingClientRect(); return { top: e.scrollTop, max: e.scrollHeight - e.clientHeight, x: Math.round(r.left + r.width / 2), y: Math.round(Math.min(r.top + Math.min(r.height / 2, 120), innerHeight - 10)) }; })())`).then(JSON.parse);
        const wheel = async (x, y, dy, n = 4) => { for (let i = 0; i < n; i++) { win.webContents.sendInputEvent({ type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy, canScroll: true }); await wait(60); } await wait(250); };
        const pane = await geo('#studio .s-pane');
        await wheel(pane.x, pane.y, -40); const down = await geo('#studio .s-pane');
        await wheel(pane.x, pane.y, 40); const up = await geo('#studio .s-pane');
        // the box at the bottom takes focus after an answer: the pane follows it down, and the wheel must still bring it back up
        await js(`document.querySelector('#studio #ticket-in').focus()`); await wait(200); const focused = await geo('#studio .s-pane');
        await wheel(pane.x, 140, 60, 8); const back = await geo('#studio .s-pane');
        // the wheel goes where the chat is on screen: a window shorter than its 940 px (a smaller display) would put the
        // chat's middle below the window's edge, where a wheel event reaches nothing
        await js(`document.querySelector('#studio .t-log').scrollIntoView({ block: 'nearest' })`); await wait(150);
        const chat = await geo('#studio .t-log');
        await wheel(chat.x, chat.y, 40); const chatUp = await geo('#studio .t-log');
        await wheel(chat.x, chat.y, -40); const chatDown = await geo('#studio .t-log');
        const res = { overflows: pane.max > 100, paneDown: down.top > pane.top, paneUp: up.top < down.top, focusMovedIt: focused.top > 0, wheelBack: back.top < focused.top, chatUp: chatUp.top < chat.top, chatDown: chatDown.top > chatUp.top };
        log('8t long draft, posted block and chat: the pane and the chat scroll both ways:', JSON.stringify(res), JSON.stringify({ pane: [pane.top, down.top, up.top, focused.top, back.top, pane.max], chat: [chat.top, chatUp.top, chatDown.top] }));
        await shot('8t-long-draft');
        await js(`(() => { const c = chatOf('SHOP-101'); c.msgs = []; studio.pane = 'activity'; })()`);
        await click('#studio [data-s=reject]'); await until(`studio.status.tickets.find(t => t.key === 'SHOP-101').state === 'posted'`);
        if (JSON.stringify(res) !== JSON.stringify({ overflows: true, paneDown: true, paneUp: true, focusMovedIt: true, wheelBack: true, chatUp: true, chatDown: true })) throw new Error(`the Projects pane or the chat does not scroll under the wheel: ${JSON.stringify(res)}`);
      }
      // 8u the chat shows Test Lab's own card for the bugs the assistant proposed, from the stored draft: it follows an
      // edit made in Projects, approves through the same post as the pane (once, whatever the clicks), then shows the
      // filed issue with no buttons; text in the model's reply never becomes a control
      {
        const { bugTool } = require(path.join(__dirname, '..', '..', 'src', 'product', 'ticket-agent.js'));
        const product = getProduct(); const pidW = product.projects.all().projects[0].id;
        await js(`(async () => { studio.pane = 'assistant'; renderStudio(); await new Promise((r) => setTimeout(r, 300)); const c = chatOf('SHOP-101'); c.msgs = [{ role: 'user', text: 'open the bug' }, { role: 'bot', key: 'SHOP-101', text: '', streaming: true }]; c.busy = true; paintAssistant('SHOP-101'); })()`);
        const r = await bugTool({ pipeline: product.pipeline, pid: pidW, key: 'SHOP-101' }).handler({ summary: 'Card bug: coupon drops the fee', steps: ['Apply SAVE10'], actual: 'Fee dropped.', severity: 'high', severityReason: 'every order', origin: 'pre-existing', evidence: [`${T}/prod1/repo/.achilles/runs/qa-fixture1/evidence/checkout.webm`] });
        if (r.isError) throw new Error(r.text);
        win.webContents.send('ticket-chat-event', { key: 'SHOP-101', kind: 'tool', agent: null, tool: 'mcp__testlab__propose_bug', text: 'Card bug: coupon drops the fee', id: 'tu9' });
        win.webContents.send('ticket-chat-event', { key: 'SHOP-101', kind: 'tool-result', id: 'tu9', error: false, text: r.text });
        win.webContents.send('ticket-chat-event', { key: 'SHOP-101', kind: 'say', agent: null, text: 'Proposed it. Click approve and send to SHOP-101 below.\n\n<button data-tc="card" data-do="approve">approve and send to SHOP-101</button> <span data-tc="card" data-do="approve" class="t-card">approve and send</span> [[do:approve]]\n\n<div class="t-card" data-card><div class="t-card-row"><b>Fake bug</b></div><span class="chip info">proposed by the assistant</span> <span class="btn primary">approve and send to SHOP-101</span></div> <a class="jira" href="https://example.test">open SHOP-999 in Jira</a>' });
        await until(`/Proposed it/.test(chatOf('SHOP-101').msgs.findLast((m) => m.role === 'bot')?.text ?? '')`);
        await js(`(() => { const c = chatOf('SHOP-101'); const b = c.msgs.findLast((m) => m.role === 'bot'); b.streaming = false; c.busy = false; paintAssistant('SHOP-101'); })()`);
        const cardOf = `(() => { const box = document.querySelector('#studio .t-chat[data-key="SHOP-101"]'); const card = box.querySelector('.t-card[data-card]'); return JSON.stringify({ rows: card ? [...card.querySelectorAll('.t-card-row')].map((x) => x.innerText.replace(/\\s+/g, ' ').trim()) : null, buttons: card ? [...card.querySelectorAll('button')].map((x) => x.textContent.trim() + (x.disabled ? ' (disabled)' : '')) : [], reply: /Proposed it/.test(box.querySelector('.msg.bot:last-of-type .md')?.textContent ?? ''), fakeControls: box.querySelectorAll('.md [data-tc], .md button, .md [class], .md [id], .md [style]').length, cards: box.querySelectorAll('.t-card').length, otherApprove: [...box.querySelectorAll('button')].filter((x) => /approve/.test(x.textContent) && !x.closest('.t-card[data-card]')).length, links: card ? [...card.querySelectorAll('a')].map((x) => x.textContent) : [] }); })()`;
        const first = JSON.parse(await until(`(() => { const v = ${cardOf}; return /Card bug/.test(v) ? v : null; })()`));
        log('8u card after propose_bug:', JSON.stringify(first));
        if (!first.rows?.some((x) => /Card bug: coupon drops the fee/.test(x) && /high/.test(x) && /pre-existing/.test(x) && /1 evidence file/.test(x)) || first.buttons.join('|') !== 'file this bug|approve and send to SHOP-101|don\'t post|review / edit →' || !first.reply || first.fakeControls !== 0 || first.cards !== 1 || first.otherApprove !== 0) throw new Error(`the chat card is not Test Lab's own: ${JSON.stringify(first)}`);
        // an edit in Projects shows in the card
        const t1 = product.pipeline.status(pidW).tickets.find((x) => x.key === 'SHOP-101'); const i = t1.draft.defects.findIndex((x) => /Card bug/.test(x.summary));
        if (!product.pipeline.editDefect(pidW, 'SHOP-101', i, { summary: 'Card bug, edited in Projects', body: t1.draft.defects[i].body }).ok) throw new Error('edit refused');
        const edited = JSON.parse(await until(`(() => { const v = ${cardOf}; return /edited in Projects/.test(v) ? v : null; })()`));
        log('8u after an edit in Projects:', edited.rows.join(' / '));
        // review / edit opens the draft in Projects
        await click('#studio .t-card[data-card] [data-do=review]'); await wait(500);
        const inView = await js(`(() => { const d = document.querySelector('#studio .s-draft'); const p = document.querySelector('#studio .s-pane'); if (!d || !p) return false; const a = d.getBoundingClientRect(), b = p.getBoundingClientRect(); return a.top < b.bottom && a.bottom > b.top && studio.sel === 'SHOP-101'; })()`);
        if (!inView) throw new Error('review / edit does not bring the draft into view');
        await js(`(() => { studio.pane = 'assistant'; renderStudio(); paintAssistant('SHOP-101'); })()`); await until(`!!document.querySelector('#studio .t-card[data-card] [data-do=approve]')`);
        const w0 = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).length;
        await js(`(() => { const b = document.querySelector('#studio .t-card[data-card] [data-do=approve]'); b.click(); b.click(); })()`);
        await until(`studio.status.tickets.find(t => t.key === 'SHOP-101').state === 'posted'`);
        const after = JSON.parse(await until(`(() => { const v = ${cardOf}; return /SHOP-5\\d\\d/.test(v) ? v : null; })()`));
        const ws = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).slice(w0);
        log('8u approved from the card; Jira got:', ws.map((w) => `${w.kind} ${w.key}${w.parent ? ` under ${w.parent}` : ''}${w.summary ? ` "${w.summary}"` : ''}`).join(', '), '| card now:', JSON.stringify(after));
        if (ws.filter((w) => w.kind === 'issue').length !== 1 || ws[0].summary !== 'Card bug, edited in Projects' || ws[0].parent !== 'SHOP-101' || ws.some((w) => w.kind === 'comment' || w.kind === 'move')) throw new Error(`the card did not post exactly the reviewed bug once: ${JSON.stringify(ws)}`);
        if (after.buttons.length !== 0 || !after.links.some((x) => /SHOP-5\d\d/.test(x))) throw new Error(`a handled card still offers buttons or lacks the filed issue: ${JSON.stringify(after)}`);
        await shot('8u-chat-card');
        await js(`(() => { const c = chatOf('SHOP-101'); c.msgs = []; studio.pane = 'activity'; renderStudio(); })()`);
      }
      // 8v one bug at a time in Projects: each proposed bug has "file this bug" (and no tick boxes: one button per bug);
      // filing one sends only it and its row then reads "filed · <key> open in Jira"; "don't file" says it can be
      // restored and restore brings it back; "approve and send" then files the rest once. The note on evidence left
      // off shows project paths or names with a reason, never the home folder.
      {
        const { bugTool } = require(path.join(__dirname, '..', '..', 'src', 'product', 'ticket-agent.js'));
        const product = getProduct(); const pidW = product.projects.all().projects[0].id;
        const evd = path.join(T, 'prod1', 'repo', '.achilles', 'runs', 'qa-fixture1', 'evidence'); fs.writeFileSync(path.join(evd, 'trace.xml'), '<x/>');
        const tool = bugTool({ pipeline: product.pipeline, pid: pidW, key: 'SHOP-101' });
        for (const n of ['P1 alone', 'P2 second', 'P3 rest', 'P4 rest']) { const r = await tool.handler({ summary: n, steps: ['Open checkout'], actual: 'Wrong.', severity: 'low', origin: 'pre-existing', evidence: n === 'P1 alone' ? [path.join(evd, 'checkout.webm'), path.join(evd, 'trace.xml'), '/etc/hosts'] : [] }); if (r.isError) throw new Error(r.text); }
        await js(`(async () => { studio.sel = 'SHOP-101'; studio.pane = 'activity'; await loadStatus(); renderStudio(); })()`);
        await until(`document.querySelectorAll('#studio .s-defect').length === 4`);
        const view = JSON.parse(await js(`JSON.stringify((() => { const d = document.querySelector('#studio .s-draft'); return { file: d.querySelectorAll('.s-defect [data-s=file-defect]').length, ticks: d.querySelectorAll('input[type=checkbox]').length, picked: d.querySelectorAll('[data-s=file-picked]').length, dropTip: d.querySelector('[data-s=drop-defect]')?.title ?? '', note: [...d.querySelectorAll('.faint')].map((x) => x.textContent).filter((x) => /Not attached/.test(x)).join(' | ') }; })())`));
        log('8v the draft offers:', JSON.stringify(view));
        if (view.file !== 4 || view.ticks !== 0 || view.picked !== 0 || !/restore/i.test(view.dropTip) || !/trace\.xml \(not evidence: \.xml\)/.test(view.note) || !/hosts \(outside the project\)/.test(view.note) || view.note.includes(T) || /\/Users\/|\/var\/|\/private\//.test(view.note)) throw new Error(`the draft does not offer one bug at a time, or the note shows full paths: ${JSON.stringify(view)}`);
        const jw = async () => (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json());
        const w0 = (await jw()).length;
        await click('#studio .s-defect[data-defect="0"] [data-s=file-defect]');
        await until(`!!document.querySelector('#studio .s-filed') && document.querySelectorAll('#studio .s-defect').length === 3`);
        const w1 = (await jw()).slice(w0); const filedRow = await js(`document.querySelector('#studio .s-filed').innerText.replace(/\\s+/g, ' ')`);
        log('8v filed one alone; Jira got:', w1.map((w) => `${w.kind} ${w.key}${w.summary ? ` "${w.summary}"` : ''}`).join(', '), '| row:', filedRow);
        if (w1.filter((w) => w.kind === 'issue').map((w) => w.summary).join() !== 'P1 alone' || !new RegExp(`filed · ${w1[0].key} open in Jira`).test(filedRow)) throw new Error(`"file this bug" did not file only that bug, or its row does not say so: ${filedRow} ${JSON.stringify(w1)}`);
        // don't file, then restore
        await click('#studio .s-defect[data-defect="2"] [data-s=drop-defect]'); await until(`!!document.querySelector('#studio [data-s=restore-defect]')`);
        await click('#studio [data-s=restore-defect]'); await until(`document.querySelectorAll('#studio .s-defect').length === 3 && !document.querySelector('#studio [data-s=restore-defect]')`);
        // a second one alone
        const w2a = (await jw()).length; await click('#studio .s-defect[data-defect="0"] [data-s=file-defect]');
        await until(`document.querySelectorAll('#studio .s-defect').length === 2 && document.querySelectorAll('#studio .s-filed').length === 2`);
        const w2 = (await jw()).slice(w2a).filter((w) => w.kind === 'issue').map((w) => w.summary).join();
        const w3a = (await jw()).length; await click('#studio [data-s=approve]'); await until(`studio.status.tickets.find(t => t.key === 'SHOP-101').state === 'posted'`); await wait(200);
        const w3 = (await jw()).slice(w3a).filter((w) => w.kind === 'issue').map((w) => w.summary).join();
        const issues = (await jw()).slice(w0).filter((w) => w.kind === 'issue').map((w) => w.summary);
        log('8v file this bug ->', w2, '| approve and send ->', w3, '| issues in all:', issues.join(', '));
        await shot('8v-one-at-a-time');
        if (w2 !== 'P2 second' || w3 !== 'P3 rest,P4 rest' || issues.length !== 4 || new Set(issues).size !== 4) throw new Error(`filing one at a time filed the wrong bugs or one twice: ${issues.join(', ')}`);
      }
      // 8w the chat card files one bug at a time too: its row then reads filed with the issue's link, the other keeps
      // its button
      {
        const { bugTool } = require(path.join(__dirname, '..', '..', 'src', 'product', 'ticket-agent.js'));
        const product = getProduct(); const pidW = product.projects.all().projects[0].id;
        await js(`(async () => { studio.pane = 'assistant'; renderStudio(); await new Promise((r) => setTimeout(r, 300)); const c = chatOf('SHOP-101'); c.msgs = [{ role: 'user', text: 'open the bugs' }, { role: 'bot', key: 'SHOP-101', text: 'Proposed two.', proposes: true }]; paintAssistant('SHOP-101'); })()`);
        const tool = bugTool({ pipeline: product.pipeline, pid: pidW, key: 'SHOP-101' });
        for (const n of ['C1 from the card', 'C2 stays']) { const r = await tool.handler({ summary: n, steps: ['Open checkout'], actual: 'Wrong.', severity: 'low', origin: 'pre-existing' }); if (r.isError) throw new Error(r.text); }
        await until(`document.querySelectorAll('#studio .t-card[data-card] [data-do=file]').length === 2`);
        const w0 = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).length;
        await js(`(() => { const b = document.querySelector('#studio .t-card[data-card] [data-do=file]'); b.click(); b.click(); })()`);
        const card = JSON.parse(await until(`(() => { const c = document.querySelector('#studio .t-card[data-card]'); return c && /filed ·/.test(c.innerText) && c.querySelectorAll('[data-do=file]').length === 1 ? JSON.stringify({ text: c.innerText.replace(/\\s+/g, ' '), file: [...c.querySelectorAll('[data-do=file]')].map((b) => b.closest('.t-card-row').innerText.replace(/\\s+/g, ' ')) }) : null; })()`));
        const ws = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).slice(w0);
        log('8w filed one from the card; Jira got:', ws.map((w) => `${w.kind} ${w.key}${w.summary ? ` "${w.summary}"` : ''}`).join(', '), '| card:', JSON.stringify(card));
        await shot('8w-card-one-bug');
        if (ws.filter((w) => w.kind === 'issue').map((w) => w.summary).join() !== 'C1 from the card' || !new RegExp(`filed · open ${ws[0].key} in Jira`).test(card.text) || !/C2 stays/.test(card.file.join())) throw new Error(`the card did not file just the one bug: ${JSON.stringify({ ws, card })}`);
        await js(`(() => { const c = chatOf('SHOP-101'); c.msgs = []; studio.pane = 'activity'; renderStudio(); })()`);
        await click('#studio [data-s=reject]'); await until(`studio.status.tickets.find(t => t.key === 'SHOP-101').state === 'posted'`);
      }
      // 8x the evidence viewer: a click on the empty dark space around the picture closes it, as esc does; a click on
      // the picture itself or on the toolbar does not
      {
        const zlib = require('node:zlib'); const W = 240, H = 140;
        const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
        const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
        const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
        const raw = Buffer.alloc((W * 3 + 1) * H, 0x88); for (let y = 0; y < H; y++) raw[y * (W * 3 + 1)] = 0;
        const png = path.join(T, 'prod1', 'repo', '.achilles', 'runs', 'qa-fixture1', 'evidence', 'viewer-shot.png'); fs.writeFileSync(png, Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
        const open = () => js(`(async () => { openViewer([{ path: ${JSON.stringify(png)}, name: 'viewer-shot.png', kind: 'image' }, { path: ${JSON.stringify(png)}, name: 'second.png', kind: 'image' }], 0); await new Promise((r) => setTimeout(r, 400)); const i = document.querySelector('#vbody img'); return !!i && i.complete && i.naturalWidth > 0; })()`);
        const at = (sel, where) => js(`JSON.stringify((() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return ${where}; })())`).then(JSON.parse);
        const press = async ({ x, y }) => { for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }); await wait(250); return js(`!document.querySelector('#viewer').hidden`); };
        if (!(await open())) throw new Error('the viewer did not show the picture');
        const onMedia = await press(await at('#vbody img', '{ x: r.left + r.width / 2, y: r.top + r.height / 2 }'));
        const onBar = await press(await at('#viewer .v-head', '{ x: r.left + r.width / 2, y: r.top + r.height / 2 }'));
        const onNav = await press(await at('#viewer [data-act=next]', '{ x: r.left + r.width / 2, y: r.top + r.height / 2 }'));
        const step = await js(`state.viewer?.i`);
        const onSpace = await press(await at('#vbody', '{ x: r.left + 20, y: r.bottom - 20 }'));
        const res = { onMedia, onBar, onNav, step, onSpace };
        log('8x viewer stays open on the picture, the toolbar and next; a click on the empty space closes it:', JSON.stringify(res));
        if (JSON.stringify(res) !== JSON.stringify({ onMedia: true, onBar: true, onNav: true, step: 1, onSpace: false })) throw new Error(`the viewer's empty space does not dismiss it, or a click on the media or the toolbar does: ${JSON.stringify(res)}`);
      }
      log('11 activity:', await js(`[...document.querySelectorAll('.s-log .ev .who')].map(e => e.textContent).join(' > ')`));
      // secrets never reach the window or sit readable on disk
      const leak = await js(`(async () => { const all = document.documentElement.outerHTML + JSON.stringify(await window.lab.studio.state()) + JSON.stringify(await window.lab.studio.status(studio.pid)) + JSON.stringify(studio); return ['stub-token', 'hunter2-fixture', 'sk-ant-fixture', 'bs-window-secret', 'window-env-secret', 'gh-window-secret'].filter(s => all.includes(s)); })()`);
      const disk = ['vault.json', 'projects.json'].map((f) => fs.readFileSync(path.join(app.getPath('userData'), f), 'utf8')).join('') + fs.readdirSync(path.join(app.getPath('userData'), 'projects'), { recursive: true }).filter((f) => /\.(json|jsonl)$/.test(f)).map((f) => fs.readFileSync(path.join(app.getPath('userData'), 'projects', f), 'utf8')).join('');
      log('11b property saved:', await js(`(async () => JSON.stringify((await window.lab.studio.state()).projects[0].properties))()`));
      log('12 secrets in the window:', JSON.stringify(leak), '| readable on disk:', JSON.stringify(['stub-token', 'hunter2-fixture', 'sk-ant-fixture', 'bs-window-secret', 'window-env-secret', 'gh-window-secret'].filter((s) => disk.includes(s))), '| vault file mode', (fs.statSync(path.join(app.getPath('userData'), 'vault.json')).mode & 0o777).toString(8));
      await click('[data-s=toggle]'); await until(`studio.status.on && !!studio.status.active`);
      log('13 loop on picks up by itself:', await js(`studio.status.active.key + ' | ' + document.querySelector('.s-bar').innerText.replace(/\\n/g, ' ').slice(0, 70)`));
      await click('[data-s=toggle]'); await wait(300);
      await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true }))`); log('14 app shortcut while projects is open is ignored:', await js(`state.view === 'list' && studio.open`));
      await click('[data-s=edit]'); await until(`!!studio.builder?.disc`, 8000); log('15 edit setup reopens at:', await stepName(), '| trigger kept:', await js(`studio.builder.wf.trigger.join()`));
    } catch (err) { log('FAILED', err.stack ?? err); await shot('failed').catch(() => {}); }
    app.quit();
  });
};
