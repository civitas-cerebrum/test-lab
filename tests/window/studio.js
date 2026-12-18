// Driven by tests/window.js; fictional data only.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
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
      // 8s the ticket's scenarios tab shows each scenario's steps in plain language: the steps recorded with the test, or
      // (for a test written before they were) the steps read from its captions, labelled as derived
      const scnTab = await js(`(async () => { await openTicket('SHOP-101'); document.querySelector('#detail .tabs [data-tab=scenarios]').click(); await new Promise((r) => setTimeout(r, 800)); for (const sm of document.querySelectorAll('#detail details.scn:not([open]) > summary')) sm.click(); await new Promise((r) => setTimeout(r, 800)); return JSON.stringify([...document.querySelectorAll('#detail details.scn')].map((d) => { const kv = [...d.querySelectorAll('.kv dt')].map((dt) => [dt.innerText, dt.nextElementSibling?.innerText ?? '']); const get = (k) => (kv.find(([n]) => n === k) ?? [])[1] ?? ''; return { id: d.querySelector('summary b')?.innerText, steps: [...d.querySelectorAll('.scn-steps li')].map((li) => li.innerText), derived: /Derived from the step captions/.test(d.innerText), notRecorded: /Steps not recorded/.test(d.innerText), expected: get('expected'), spec: !!d.querySelector('[data-view-path]') }; })); })()`);
      await js(`(() => { studio.open = false; renderStudio(); })()`); await wait(300); await shot('8s-ticket-scenarios'); await js(`(() => { studio.open = true; renderStudio(); })()`);
      log('8s scenarios tab shows each scenario\'s steps:', scnTab);
      const scn = JSON.parse(scnTab); const by = Object.fromEntries(scn.map((x) => [x.id, x]));
      if (JSON.stringify(by['TCSH-000101']?.steps) !== JSON.stringify(['Add one item to the basket and apply the code "SAVE10"', 'Open checkout']) || by['TCSH-000101'].derived || by['TCSH-000101'].expected !== 'The total is the subtotal minus the discount plus the delivery fee' || !by['TCSH-000101'].spec) throw new Error(`recorded steps are not shown: ${scnTab}`);
      if (JSON.stringify(by['TCSH-000102']?.steps) !== JSON.stringify(['Open the basket', 'Remove the code']) || !by['TCSH-000102'].derived || !/Expected result not recorded/.test(by['TCSH-000102'].expected)) throw new Error(`steps derived from captions are not shown and labelled: ${scnTab}`);
      if (!by['TCSH-000103']?.notRecorded || by['TCSH-000103'].steps.length) throw new Error(`a scenario with no steps does not say so: ${scnTab}`);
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
      log('  then a question:', await js(`document.querySelector('.s-req').innerText.replace(/\\n/g, ' ').slice(0, 110)`));
      await click('[data-s=choose][data-label=staging]'); await until(`!!document.querySelector('[data-draft]')`); await wait(300);
      log('9 draft waits:', await js(`document.querySelector('.s-draft').innerText.replace(/\\n/g, ' ').slice(0, 170)`), '| Jira writes so far:', JSON.stringify(await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()));
      await shot('9-draft');
      // 9a the same for the draft: a re-render while editing in the middle keeps the cursor there
      const draftCaret = await js(`(() => { const t = document.querySelector('[data-draft]'); t.focus(); const was = t.value; t.setSelectionRange(5, 5); renderStudio(); const n = document.querySelector('[data-draft]'); return JSON.stringify({ at: n.selectionStart, focused: document.activeElement === n, same: n.value === was }); })()`);
      log('9a draft cursor through a re-render:', draftCaret);
      if (draftCaret !== JSON.stringify({ at: 5, focused: true, same: true })) throw new Error(`a re-render moves the cursor in the draft: ${draftCaret}`);
      await js(`(() => { const t = document.querySelector('[data-draft]'); t.value = t.value + '\\n\\n- Checked by a person before posting.'; })()`);
      await click('[data-s=approve]'); await until(`studio.status.tickets.find(t => t.key === 'SHOP-101').state === 'posted'`); await wait(300);
      const writes = await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json();
      log('10 after approval Jira got:', writes.map((w) => `${w.kind} ${w.key}${w.to ? ` -> ${w.to}` : ''}`).join(', '), '| edited line included:', JSON.stringify(writes[0].body).includes('Checked by a person'), '|', await js(`document.querySelector('.s-pane .s-note').innerText.replace(/\\n/g, ' ')`));
      await shot('10-posted');
      // 8k after the run, the same message offers to continue the finished run in its own session, behind a yes that
      // says the new draft still waits for approval (cancelled here, so the steps below keep their state)
      const follow = await js(`(async () => { document.querySelector('#studio [data-s=pane][data-pane=assistant]').click(); await new Promise((r) => setTimeout(r, 600)); await askTicket('SHOP-101', 'Have it re-test step 3.'); const box = paneOf('SHOP-101'); const btn = [...box.querySelectorAll('[data-tc=send-agent]')].at(-1); const label = btn?.innerText; btn?.click(); await new Promise((r) => setTimeout(r, 200)); const confirm = paneOf('SHOP-101').querySelector('.c-confirm')?.innerText.replace(/\\n/g, ' '); paneOf('SHOP-101').querySelector('[data-tc=no]').click(); studio.pane = 'activity'; renderStudio(); return JSON.stringify({ label, confirm: confirm?.slice(0, 400), state: studio.status.tickets.find((t) => t.key === 'SHOP-101').state }); })()`);
      log('8k follow-up on a finished run:', follow);
      if (!/"label":"continue the run with this →"/.test(follow) || !/Nothing reaches Jira until you approve that draft/.test(follow) || !/"state":"posted"/.test(follow)) throw new Error(`a finished run is not offered a follow-up behind approval: ${follow}`);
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
