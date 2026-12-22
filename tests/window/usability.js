// Driven by tests/window.js; fictional data only. A newcomer's path as they would click it: the readiness line, one button
// that connects, a folder that must exist, limits and team rules set on Review, the first run, a draft set aside and
// reopened, and every one of those choices again in Settings, saved as it changes. Its own data folder.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const T = process.env.T; const repo = `${T}/prod1/repo`;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const check = (ok, msg) => { if (!ok) throw new Error(msg); };
  const until = async (code, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code); if (v) return v; await wait(100); } throw new Error(`timed out: ${code.slice(0, 120)}`); };
  const click = (sel) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error('nothing to click: ' + ${JSON.stringify(sel)}); e.click(); })()`);
  const fill = (sel, v, ev = 'input') => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.focus(); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input', { bubbles: true })); if (${JSON.stringify(ev)} !== 'input') e.dispatchEvent(new Event(${JSON.stringify(ev)}, { bubbles: true })); })()`);
  const text = (sel) => js(`(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
  const shot = async (name) => { await wait(120); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `use-${name}.png`), (await win.webContents.capturePage()).toPNG()); };
  const step = () => js(`document.querySelector('.s-steps .on')?.textContent ?? ''`);
  const opts = (sel) => js(`[...document.querySelector(${JSON.stringify(sel)}).options].map((o) => o.textContent)`);
  const press = async (keyCode, modifiers = []) => { win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers }); if (keyCode.length === 1 || keyCode === 'Enter') win.webContents.sendInputEvent({ type: 'char', keyCode, modifiers }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers }); await wait(200); };
  const writes = async () => (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json();
  const stored = () => JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'projects.json'), 'utf8')).projects;
  const small = (root) => js(`[...document.querySelectorAll(${JSON.stringify(`${root} button, ${root} select`)})].filter((b) => b.checkVisibility() && !b.classList.contains('link-btn') && b.getBoundingClientRect().height < 28).map((b) => b.textContent.trim())`);
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  // an app that really quits half-way would end this step without a word: that is a failure too
  let done = false; app.on('will-quit', () => { if (!done) log('FAILED Test Lab quit before the checks were through'); });
  win.webContents.once('did-finish-load', async () => {
    try {
      await wait(1000); await until(`studio.open && !!studio.builder && /ready/.test(document.querySelector('#s-ready')?.innerText ?? '')`);
      // 1 what the app needs is said before anything is typed, with one thing to do when it is missing
      log('u1 first screen:', await text('#s-ready')); await shot('1-connect');
      const why = {};
      for (const [name, engine, prereqs] of [['missing', { checked: true, installed: false }], ['old', { checked: true, installed: true, old: true, version: '2.0.1' }], ['signed out', { checked: true, installed: true, version: '2.1.330' }], ['ready', { checked: true, installed: true, version: '2.1.330', signedIn: true, plan: 'max' }], ['no node', { checked: true, installed: true, version: '2.1.330', signedIn: true }, { node: null, npm: null, git: 'git version 2.50.0' }], ['no git', { checked: true, installed: true, version: '2.1.330', signedIn: true }, { node: 'v22.1.0', npm: '10.0.0', git: null }]]) {
        await js(`(() => { window.__d ??= { data: { ...studio.data }, pre: studio.prereqs }; Object.assign(studio.data, { demo: false, canRun: false, engine: { mode: 'claude-code', claude: ${JSON.stringify(engine)} } }); studio.prereqs = ${JSON.stringify(prereqs ?? { node: 'v22.1.0', npm: '10.0.0', git: 'git version 2.50.0 (Apple Git-155)' })}; renderStudio(); })()`);
        why[name] = await text('#s-ready'); if (name === 'missing') await shot('1b-no-claude');
      }
      await js(`(() => { Object.assign(studio.data, window.__d.data); studio.prereqs = window.__d.pre; renderStudio(); })()`);
      log('u1b states:', JSON.stringify(why));
      check(/not found.*claude\.com\/code.*check again/.test(why.missing) && /too old.*claude update/.test(why.old) && /not signed in.*claude auth login/.test(why['signed out']) && /✓ This computer is ready: Claude Code 2\.1\.330, signed in \(max plan\) · Node\.js 22\.1\.0 · git 2\.50\.0$/.test(why.ready) && /Node\.js was not found/.test(why['no node']) && /git was not found/.test(why['no git']), `the readiness line does not say what is missing and what to do: ${JSON.stringify(why)}`);
      // 2 one button: it connects, naming the first empty box, then continues; the message goes when the box is filled
      check(!(await js(`!!document.querySelector('[data-s=jira-connect]')`)) && (await text('[data-s=next]')) === 'connect →', 'step 1 has two buttons for one action');
      const miss = []; const miss1 = async () => { await click('[data-s=next]'); await until(`!studio.builder.jira.busy && !!document.querySelector('.s-jiraerr')`); miss.push([await text('.s-jiraerr'), await js(`document.activeElement?.dataset.b`)]); };
      await miss1(); await fill('[data-b="jira.site"]', 'shop.atlassian.net'); check(!(await js(`!!document.querySelector('.s-jiraerr')`)), 'the message stays although the box is filled');
      await miss1(); await fill('[data-b="jira.email"]', 'qa@example.test'); await miss1(); await fill('[data-b="jira.token"]', 'wrong'); await miss1();
      log('u2 what is missing:', JSON.stringify(miss));
      check(/Jira site/.test(miss[0][0]) && miss[0][1] === 'jira.site' && /e-mail/.test(miss[1][0]) && miss[1][1] === 'jira.email' && /Paste your API token/.test(miss[2][0]) && miss[2][1] === 'jira.token' && /refused the sign-in/.test(miss[3][0]), `the first empty box is not named: ${JSON.stringify(miss)}`);
      check(await js(`document.querySelector('.s-step a[data-href*="id.atlassian.com"]')?.dataset.href === 'https://id.atlassian.com/manage-profile/security/api-tokens'`), 'the API token page is not a link');
      await fill('[data-b="jira.token"]', 'stub-token'); await click('[data-s=next]'); await until(`!!studio.builder.jira.me`);
      const listed = await js(`JSON.stringify([...document.querySelectorAll('[data-b=projectKey] optgroup')].map((g) => [g.label, g.children.length, g.children[0].value]))`);
      await fill('[data-project-find]', 'web sh'); const narrowed = await opts('[data-b=projectKey]'); await shot('2-find-project');
      log('u2b projects:', listed, '| typing "web sh":', narrowed.join(' / '), '| button:', await text('[data-s=next]'));
      check(JSON.parse(listed)[0][0] === 'Worked in lately' && JSON.parse(listed)[0][2] === 'SHOP' && narrowed.length === 2 && /SHOP · Web shop/.test(narrowed[1]) && (await text('[data-s=next]')) === 'continue →', 'the project list cannot be narrowed, or does not start with the recent ones');
      await click('[data-s=next]'); check(/Choose the project/.test(await text('.s-jiraerr')), 'continue without a project says nothing');
      await js(`document.querySelector('[data-project-find]').focus()`); await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`); await wait(150);
      check((await js(`studio.builder.projectKey`)) === 'SHOP' && !(await js(`!!document.querySelector('.s-jiraerr')`)), 'Enter does not take the project, or its message stays');
      await click('[data-s=next]'); await until(`!!studio.builder.disc`); await wait(150);
      // 3 the folder must exist: also when continue is pressed the moment it is typed; one without git says what is missing
      await fill('[data-b="repo"]', `${T}/nope`); await click('[data-s=next]'); await until(`!!studio.note`); await wait(150);
      log('u3 a folder that does not exist:', await js(`studio.note`), '| at:', await step()); await shot('3-no-folder');
      check(/does not exist/.test(await js(`studio.note`)) && /Pick status/.test(await step()), 'a folder that does not exist passes step 2');
      const plain = `${T}/plain-folder`; fs.mkdirSync(plain, { recursive: true }); await fill('[data-b="repo"]', plain, 'change'); await until(`studio.builder.repoInfo?.ok`); await wait(150);
      const noGit = await text('.s-step .s-warn'); log('u3b no git:', noGit, '| note gone:', await js(`studio.note`)); check(/not a git repository/.test(noGit) && /cannot read what a ticket changed/.test(noGit) && !(await js(`studio.note`)), 'a folder without git does not say what Test Lab cannot do there, or the old message stays');
      await fill('[data-b="repo"]', repo, 'change'); await until(`studio.builder.environments.length > 0`); await wait(150);
      const found = await text('#s-found'); log('u3c found:', found); await shot('3b-folder'); check(/staging · https:\/\/staging\.shop\.example\.test \(from playwright\.config\.ts\)/.test(found) && /Admin/.test(found) && /Settings → Project/.test(found), `what was found is not named: ${found}`);
      await click('.s-status[data-name="Ready for QA"]'); await click('[data-s=next]'); await wait(150); check(/Click the status/.test(await js(`studio.note`)), 'no status chosen is not said'); await click('.s-status[data-name="Ready for QA"]'); check(!(await js(`studio.note`)), 'the message stays after a status is chosen');
      await click('[data-s=next]'); await until(`/Review/.test(document.querySelector('.s-steps .on').textContent)`); await wait(150);
      // 4 Review: a real spending limit, supervision and model to set; the team rules changed in place
      const v = (p) => js(`document.querySelector('[data-b="${p}"]')?.value`); await shot('4-review');
      log('u4 review:', await v('agent.budgetUsd'), await v('agent.autonomy'), await v('agent.model'), '|', (await text('.s-step')).slice(0, 1800));
      check((await v('agent.budgetUsd')) === '15' && (await v('agent.autonomy')) === 'auto' && (await v('agent.model')) === 'claude-opus-5-5', 'Review does not show the limit, supervision and model, or a new project has no limit');
      check(!/Test test the ticket/.test(await text('.s-step')), 'the stage name runs into its purpose');
      check((await v('wf.onPass')) === 'Tested' && (await v('wf.onFail')) === 'Rework' && !(await opts('[data-b="wf.onPass"]')).includes('Done') && (await v('practices.defects.mode')) === 'subtask' && (await v('practices.defects.issueType')) === 'Rework', 'the team rules are not on Review, or a never-touch status is offered as a move');
      const chips = await js(`[...document.querySelectorAll('[data-s=never]')].map((b) => b.dataset.name + (b.classList.contains('on') ? '*' : ''))`); check(chips.includes('Done*') && !chips.some((c) => /^(Tested|Rework|Ready for QA)/.test(c)), `the never-touch choices: ${chips}`);
      await fill('[data-b="agent.budgetUsd"]', '30', 'change'); await fill('[data-b="agent.autonomy"]', 'supervised', 'change'); await fill('[data-b="wf.onFail"]', 'In Progress', 'change'); await fill('[data-b="practices.defects.mode"]', 'issue', 'change'); await wait(100);
      check((await v('practices.defects.issueType')) === 'Bug', 'the issue type does not follow the bug style'); await click('[data-s=never][data-name="In Review"]'); await wait(100);
      await fill('[data-b="practices.testData.mode"]', 'seed', 'change'); await wait(100); await fill('[data-b="practices.testData.seed"]', ''); await click('[data-s=create]'); await wait(200); check(/seed command/.test(await js(`studio.note`)), 'an empty seed command is accepted');
      await fill('[data-b="practices.testData.mode"]', 'existing', 'change'); await wait(100); { const t = await small('.s-step'); check(!t.length, `controls under 28px on Review: ${t}`); }
      await shot('4b-review-changed'); await click('[data-s=create]'); await until(`!studio.builder && studio.status?.tickets.length > 0`, 15000);
      const p0 = stored()[0]; log('u4b stored:', JSON.stringify({ agent: p0.agent, onFail: p0.workflow.onFail, defects: p0.practices.defects.mode, type: p0.practices.defects.issueType, never: p0.practices.moves.never, data: p0.practices.testData.mode }));
      check(p0.agent.budgetUsd === 30 && p0.agent.autonomy === 'supervised' && p0.workflow.onFail === 'In Progress' && p0.practices.defects.mode === 'issue' && p0.practices.defects.issueType === 'Bug' && p0.practices.moves.never.join() === 'Done,In Review' && p0.practices.testData.mode === 'existing', 'what was chosen on Review is not what was stored');
      // 5 the board says what to do next; the ticket's own text is there; the first run's button has words
      const empty = await text('.s-pane .s-empty'); log('u5 nothing chosen:', empty); await shot('5-board'); check(/Pick a ticket on the left and press Run test/.test(empty) && /nothing reaches Jira until you approve/.test(empty), 'the empty pane gives no next step');
      await click('.s-ticket[data-key="SHOP-101"]'); await until(`!!document.querySelector('.s-text[open] .pre') && !/reading it/.test(document.querySelector('.s-text').innerText)`);
      log('u5b description:', await text('.s-text'), '| run:', await text('[data-runrow] .runctl')); await shot('5b-ticket'); check((await text('[data-runrow] .runctl')) === 'Run test' && (await text('.s-text .pre')).length > 5, 'the run button has no words, or the description is missing');
      // 6 r goes to the run button and starts nothing; Enter on it does
      win.webContents.debugger.attach('1.3'); await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      await js(`document.activeElement?.blur()`); await press('r'); await wait(500);
      const r1 = JSON.parse(await js(`JSON.stringify({ on: document.activeElement?.dataset.s, active: !!studio.status.active, state: ticket().state })`)); await shot('6-r-focus');
      await js(`renderStudio()`); const r2 = await js(`document.activeElement?.dataset.s`); await press('Enter'); await until(`!!studio.status.active`);
      log('u6 r:', JSON.stringify(r1), '| kept through a redraw:', r2, '| Enter: running'); check(r1.on === 'run' && !r1.active && r1.state === 'queued' && r2 === 'run', `r starts a run, or does not reach the button: ${JSON.stringify(r1)}`);
      // 7 quitting now asks first (the harness answers no): the app stays and the run goes on
      await until(`ticket().state === 'needs-you'`); let asked = null; global.testLabAskQuit = (q) => { asked = q; return false; }; app.quit(); await wait(400); delete global.testLabAskQuit;
      log('u7 quit asked:', JSON.stringify(asked)); check(/SHOP-101 is being tested\. Quit Test Lab\?/.test(asked?.message ?? '') && /continue it/.test(asked.detail) && (await js(`!!studio.status.active`)), 'quitting with a run in flight does not ask');
      for (const sel of ['[data-s=allow]', '[data-s=choose]']) { await until(`!!document.querySelector('#studio ${sel}')`); await click(`#studio ${sel}`); await wait(200); }
      await until(`ticket().state === 'awaiting-approval' && !!document.querySelector('#studio [data-draft]')`, 15000); await shot('7-draft');
      // 7b typed text is still there after a look at another ticket
      await js(`(() => { const a = document.querySelector('#studio [data-draft]'); window.__v = a.value; a.value += ' Half a thought'; a.dispatchEvent(new Event('input', { bubbles: true })); })()`); await click('.s-ticket[data-key="SHOP-102"]'); await until(`studio.sel === 'SHOP-102'`); await wait(150); await click('.s-ticket[data-key="SHOP-101"]'); await until(`studio.sel === 'SHOP-101' && !!document.querySelector('#studio [data-draft]')`);
      check(await js(`document.querySelector('#studio [data-draft]').value.endsWith(' Half a thought')`), 'what was typed in the comment is lost by looking at another ticket'); await js(`(() => { const a = document.querySelector('#studio [data-draft]'); a.value = window.__v; a.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      // 8 the status move is a tick, the button says what goes, and typed text survives it all
      const lbl = () => text('#studio [data-s=approve]'); const l1 = await lbl(); await js(`(() => { const a = document.querySelector('#studio [data-draft]'); a.focus(); a.value += '\\n\\nTyped by a person.'; a.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-draft-move]').click(); })()`); await until(`!ticket().draft.move`); await wait(150);
      const l2 = await lbl(); const kept1 = await js(`document.querySelector('#studio [data-draft]').value.includes('Typed by a person.')`); await shot('8-no-move'); await click('[data-draft-move]'); await until(`!!ticket().draft.move`); await wait(100); const l3 = await lbl(); await click('[data-draft-move]'); await until(`!ticket().draft.move`); await wait(100);
      log('u8 buttons:', l1, '|', l2, '|', l3, '| typed text kept:', kept1); check(l1 === 'Post comment + 1 file, move to Tested' && l2 === 'Post comment + 1 file' && l3 === l1 && kept1, `the button does not say what is sent, or typed text is lost: ${[l1, l2, l3, kept1]}`);
      // 9 "don't post" keeps the draft with what was just typed; reopened, it is the same draft
      await js(`(() => { const a = document.querySelector('#studio [data-draft]'); a.value += ' And more.'; a.dispatchEvent(new Event('input', { bubbles: true })); })()`); await click('#studio [data-s=reject]'); await until(`ticket().state === 'rejected' && !!document.querySelector('#studio [data-s=reopen]')`);
      const np = `${await text('.s-thead')} | ${await text('#pin')}`; await shot('9-not-posted'); check(/not posted/.test(np) && !/rejected/i.test(await text('#studio')) && /And more\./.test(await text('#s-outcome')), `a draft set aside does not say so, or lost its text: ${np}`);
      await click('#studio [data-runrow] [data-s=again]'); await until(`!!document.querySelector('#overlay .dialog')`); const warn = await text('#overlay .dialog'); await click('#overlay [data-dlg=keep]'); await wait(200); check(/did not post.*discarded/.test(warn), `run again throws the kept draft away unasked: ${warn}`);
      await click('#studio [data-s=reopen]'); await until(`ticket().state === 'awaiting-approval' && !!document.querySelector('#studio [data-draft]')`); const again = await js(`document.querySelector('#studio [data-draft]').value`); check(/Typed by a person\. And more\./.test(again) && (await lbl()) === l2, 'the reopened draft is not the one set aside');
      const w0 = (await writes()).length; await click('#studio [data-s=approve]'); await until(`!!document.querySelector('#overlay [data-dlg=post]')`); const items = await js(`[...document.querySelectorAll('#overlay li')].map((x) => x.textContent)`); await click('#overlay [data-dlg=post]'); await until(`ticket().state === 'posted'`); const sent = (await writes()).slice(w0).map((w) => w.kind);
      log('u9 not posted:', np.slice(0, 200), '| confirm:', items.join(' / '), '| Jira got:', sent.join()); check(!items.some((x) => /Move/.test(x)) && !sent.includes('move') && sent.includes('comment'), 'the move that was unticked is sent');
      // 10 "+ filter": Settings, a new row, the cursor in it; saved once complete
      await click('[data-s=add-filter-chip]'); await until(`sheet.mode === 'settings' && document.activeElement?.matches?.('#sheet [data-q$=":name"]')`); await shot('10-filter');
      check(!(await js(`!!studio.builder`)), '"+ filter" opens the setup'); await js(`(() => { const a = document.activeElement; a.value = 'Mine'; a.dispatchEvent(new Event('input', { bubbles: true })); a.dispatchEvent(new Event('change', { bubbles: true })); })()`); await wait(150); check(!stored()[0].filters.length, 'half a filter is saved');
      await fill('#sheet [data-q$=":f0:jql"]', 'project = SHOP', 'change'); await until(`/saved/.test(document.querySelector('#sheet [data-group=jira] .said')?.innerText ?? '')`); log('u10 filter:', JSON.stringify(stored()[0].filters)); check(stored()[0].filters[0]?.name === 'Mine', 'the filter is not saved');
      // 11 Settings → Project: the same choices, saved as they change; accounts whose passwords only go in
      await until(`document.querySelectorAll('#sheet [data-part="wf.onFail"] option').length > 2`); const part = async (k, val, f) => { await fill(`#sheet [data-part="${k}"]`, val, 'change'); const t0 = Date.now(); while (Date.now() - t0 < 5000 && !f(stored()[0])) await wait(80); check(f(stored()[0]), `Settings does not save ${k}`); await until(`/saved/.test(document.querySelector('#sheet [data-part="${k}"]').closest('.frow2').innerText)`); };
      await part('agent.budgetUsd', '0', (p) => p.agent.budgetUsd === 0 && p.agent.autonomy === 'supervised'); await part('agent.budgetUsd', '15', (p) => p.agent.budgetUsd === 15); await part('agent.model', 'claude-sonnet-5-5', (p) => p.agent.model === 'claude-sonnet-5-5'); await part('agent.autonomy', 'auto', (p) => p.agent.autonomy === 'auto');
      await part('wf.onFail', 'Rework', (p) => p.workflow.onFail === 'Rework'); await part('practices.defects.mode', 'subtask', (p) => p.practices.defects.mode === 'subtask' && !!p.practices.defects.issueType); await part('wf.pollMinutes', '30', (p) => p.workflow.pollMinutes === 30);
      await click('#sheet [data-sheet=never][data-name="In Review"]'); { const t0 = Date.now(); while (Date.now() - t0 < 5000 && stored()[0].practices.moves.never.length > 1) await wait(80); } check(stored()[0].practices.moves.never.join() === 'Done', 'a never-touch status is not taken off');
      await fill('#sheet [data-sheet-env]', 'acceptance', 'change'); await until(`/saved/.test(document.querySelector('#sheet [data-sheet-env]').parentElement.innerText)`); check(stored()[0].testEnv === 'acceptance' && !(await js(`!!document.querySelector('[data-sheet=save-env]')`)), 'the test environment name is not saved as it changes');
      await js(`document.querySelector('#sheet-access').scrollIntoView()`); await until(`/Found in the folder: Admin/.test(document.querySelector('#sheet [data-group=project]').innerText)`); await shot('11-access');
      await js(`[...document.querySelectorAll('#sheet [data-sheet=access-found]')].find((b) => /Admin/.test(b.parentElement.innerText)).click()`); await until(`document.activeElement?.dataset.access === 'acc:0:username'`);
      await fill('#sheet [data-access="acc:0:password"]', 'typed-first-fixture', 'change'); await wait(200); check(!stored()[0].accounts.length, 'an account without a user name is stored');
      await fill('#sheet [data-access="acc:0:username"]', 'admin@example.test', 'change'); await until(`document.querySelector('#sheet [data-access="acc:0:password"]')?.placeholder === 'password saved'`); await wait(150);
      const leak = await js(`document.documentElement.outerHTML.includes('typed-first-fixture') || document.querySelector('#sheet [data-access="acc:0:password"]').value !== '' || JSON.stringify([sheet, studio.data]).includes('typed-first-fixture')`);
      log('u11 account:', JSON.stringify(stored()[0].accounts), '| password in the page or its data:', leak); check(!leak && stored()[0].accounts[0].env === 'ADMIN' && !JSON.stringify(stored()).includes('typed-first-fixture'), 'the password stays in the window, or is in the project file');
      await click('#sheet [data-sheet=access-add][data-kind=env]'); await wait(100); await fill('#sheet [data-access="env:1:name"]', 'local', 'change'); await fill('#sheet [data-access="env:1:url"]', 'localhost:3000', 'change'); await js(`document.activeElement.blur()`); await until(`/Not saved yet: Give its address/.test(document.querySelector('#sheet [data-group=project]').innerText)`); await shot('11b-half-env');
      await fill('#sheet [data-access="env:1:url"]', 'http://localhost:3000', 'change'); await until(`!/Not saved yet/.test(document.querySelector('#sheet [data-group=project]').innerText)`); check(stored()[0].environments.length === 2, 'the environment is not saved');
      await fill('#sheet [data-access="env:0:url"]', '', 'change'); await js(`document.activeElement.blur()`); await until(`/Not saved yet/.test(document.querySelector('#sheet [data-group=project]').innerText)`); check(!(await js(`!!document.querySelector('#sheet [data-group=project] .said')`)), 'an incomplete row still says saved'); await fill('#sheet [data-access="env:1:name"]', 'my machine', 'change'); { const t0 = Date.now(); while (Date.now() - t0 < 5000 && !stored()[0].environments.some((e) => e.name === 'my machine')) await wait(80); } check(stored()[0].environments.length === 2 && stored()[0].environments[0].url === 'https://staging.shop.example.test', 'saving another row removes the environment whose box was emptied');
      await js(`document.querySelector('#sheet .s-body').scrollTop = 0`); await shot('11c-settings'); { const t = await small('#sheet'); check(!t.length, `controls under 28px in Settings: ${t}`); }
      // 11d Settings → App: where the setup sends someone without Claude Code; an API key can be given, and goes in one way
      await js(`(() => { window.__s = sheet.studio; sheet.studio = { ...sheet.studio, demo: false, engine: { mode: 'api-key', keySet: false, claude: {} } }; renderSheet(); })()`); const keyed = await text('#sheet [data-group=app]'); const keyBox = await js(`document.querySelector('#sheet [data-sheet-claude-key]')?.type`);
      await js(`(() => { sheet.studio = { ...window.__s, demo: false, engine: { mode: 'claude-code', claude: { checked: true, installed: false } } }; renderSheet(); })()`); const none = await text('#sheet [data-group=app]'); await js(`(() => { sheet.studio = window.__s; renderSheet(); })()`);
      log('u11d engine:', keyed.slice(0, 160), '|', none.slice(0, 160)); check(keyBox === 'password' && /no key saved yet/.test(keyed) && /check and save/.test(keyed) && /not found: install it/.test(none), 'Settings → App cannot set how runs reach Claude');
      await js(`closeSheet()`);
      // 11e a run cut by quitting, and one stopped by the limit, say so, with what each button does
      const card = async (state, error, events) => { await js(`(() => { const t = studio.status.tickets.find((x) => x.key === 'SHOP-102'); window.__t ??= { ...t }; Object.assign(t, { state: ${JSON.stringify(state)}, error: ${JSON.stringify(error)}, resumable: true, runs: [{ id: 'x' }] }); studio.sel = t.key; studio.pane = 'overview'; studio.events = ${JSON.stringify(events)}; renderStudio(); })()`); const r = await text('#pin'); await shot(`11e-${state}`); return r; };
      const cut = await card('interrupted', 'Test Lab was closed while this run was waiting for your answer.', []); const spent = await card('failed', 'The run ended without a verdict.', [{ kind: 'turn', subtype: 'error_max_budget_usd' }]);
      await js(`(() => { const t = studio.status.tickets.find((x) => x.key === 'SHOP-102'); for (const k of Object.keys(t)) delete t[k]; Object.assign(t, window.__t); studio.events = []; renderStudio(); })()`);
      log('u11e recovery:', cut, '|', spent); check(/Test Lab was closed while this run was waiting for your answer/.test(cut) && /continues where it stopped/.test(cut) && /starts over/.test(cut) && /spending limit per ticket \(\$15\)/.test(spent) && /Settings → Project/.test(spent), `the recovery card does not say what happened: ${cut} | ${spent}`);
      // 12 a second project: signed in with the saved token, at the project list
      await js(`(() => { const s = document.querySelector('#top [data-s-change=project]'); s.value = '__new'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await until(`!!studio.builder?.jira.me`); await wait(150);
      log('u12 new project:', await text('.s-step .g.pass.s-msg'), '| token box:', await js(`document.querySelector('[data-b="jira.token"]').placeholder`)); await shot('12-second'); check(!!(await js(`document.querySelectorAll('[data-b=projectKey] option').length > 100`)) && /saved/.test(await js(`document.querySelector('[data-b="jira.token"]').placeholder`)), 'a second project asks for the token again');
      await js(`(() => { studio.builder = null; renderStudio(); })()`);
    } catch (err) { log('FAILED', err.stack ?? err); await shot('failed').catch(() => {}); }
    done = true; app.quit();
  });
};
