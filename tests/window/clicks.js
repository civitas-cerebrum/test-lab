// Driven by tests/window.js; fictional data only. The setup, a first run and Settings as a hand does them: real presses
// and keys (tests/window/real.js), so a click the page swallows, or a focus that falls to the page, is a failure here.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const T = process.env.T; const repo = `${T}/prod1/repo`; const h = require('./real.js')(win); const { wait, js, until, click, key, insert, type, pick, focus, text } = h;
  const log = (...a) => console.log('[h]', ...a); const check = (ok, msg) => { if (!ok) throw new Error(msg); };
  const shot = async (name) => { await wait(120); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `clicks-${name}.png`), (await win.webContents.capturePage()).toPNG()); };
  const stored = () => JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'projects.json'), 'utf8')).projects[0];
  const soon = async (f, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await wait(60); } return false; };
  const step = () => text('.s-steps .on');
  let done = false; app.on('will-quit', () => { if (!done) log('FAILED Test Lab quit before the checks were through'); });
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      await h.start(); await wait(900); await until(`!!studio.builder && /ready/.test(document.querySelector('#s-ready')?.innerText ?? '')`);
      check(await focus() === 'jira.site', `the setup does not start in the Site box but at: ${await focus()}`);
      // k0 a link to the outside is recorded under the checks, never opened (the openers are sealed here as well)
      await click('.s-step a[data-href*="id.atlassian.com"]'); await js(`window.lab.reveal?.('/nope')`); const opened = global.testLabOpened ?? [];
      log('k0 the token link:', JSON.stringify(opened), '| reached the desktop:', JSON.stringify(h.sealed)); check(opened.some((u) => /id\.atlassian\.com/.test(u)) && !h.sealed.length, 'a click on a link opens something on this computer');
      await type('[data-b="jira.site"]', 'shop.atlassian.net'); await type('[data-b="jira.email"]', 'qa@example.test'); await type('[data-b="jira.token"]', 'stub-token'); await click('[data-s=next]'); await until(`!!studio.builder.jira.me`);
      await type('[data-project-find]', 'web sh'); await key('Enter'); await click('[data-s=next]'); await until(`!!studio.builder.disc`); await wait(200); const at2 = await focus();
      // k1 one click on continue right after typing the folder, however long the button is held
      const tries = [];
      for (const hold of [0, 80, 200]) { await js(`studio.builder.step = 1; studio.builder.repo = ''; studio.builder.repoInfo = null; renderStudio()`); await type('[data-b="repo"]', repo); await click('[data-s=next]', { hold }); await wait(900); tries.push(await step()); }
      log('k1 one click on continue after typing:', tries.join(' / ')); check(tries.every((t) => /Review/.test(t)), `the first click after typing is lost: ${tries}`);
      // k7 another folder: what the first one gave (address, account names, seed command) goes with it; Enter goes on
      const two = path.join(T, 'shop-two'); fs.mkdirSync(two, { recursive: true }); fs.writeFileSync(path.join(two, 'playwright.config.ts'), "export default { use: { baseURL: 'https://two.example.test' } };\n"); const bare = path.join(T, 'bare'); fs.mkdirSync(bare, { recursive: true });
      const has = () => js(`({ env: studio.builder.environments.map((e) => e.url), acc: studio.builder.accounts.map((a) => a.label), seed: studio.builder.practices.testData.seed })`);
      await js(`studio.builder.step = 1; renderStudio()`); const one = await has(); await type('[data-b="repo"]', ` ${two} `); await key('Tab'); await until(`studio.builder.repoInfo?.ok === true`); const next = await has(); const box = await js(`studio.builder.repo`); await type('[data-b="repo"]', bare); await key('Tab'); await until(`studio.builder.repoInfo?.ok === true`); const none = await has();
      log('k7 first folder', JSON.stringify(one), '| second', JSON.stringify(next), '| a bare one', JSON.stringify(none), '| screen:', (await text('#s-found')).slice(0, 60)); check(one.env.length && one.acc.length && one.seed, 'the first folder gives nothing to replace');
      check(JSON.stringify(next) === '{"env":["https://two.example.test"],"acc":[],"seed":""}' && !none.env.length && !none.acc.length && !none.seed, 'what an earlier folder gave stays with the new one'); check(box === two, 'spaces around the folder are kept');
      await js(`studio.builder.environments.push({ name: 'mine', url: 'https://typed.example.test' })`); await type('[data-b="repo"]', repo); await key('Enter'); await wait(900); const typed = await has(); log('k7b Enter in the folder box: at', await step(), '| typed by hand stays', JSON.stringify(typed.env)); check(/Review/.test(await step()), 'Enter in the folder box does not go on'); check(typed.env.includes('https://typed.example.test'), 'a typed environment is lost with the folder');
      await js(`studio.builder.environments = []; studio.builder.repoInfo = null; studio.builder.step = 0; renderStudio()`); await type('[data-b="jira.email"]', 'other@example.test'); const gone = await js(`/Signed in as/.test(document.querySelector('.s-step').innerText) || document.querySelector('.s-nav .primary').textContent`); const cur = await focus(); log('k7c another e-mail:', gone, '| still in', cur); check(gone === 'connect →' && cur === 'jira.email', '"Signed in as" stays after the e-mail changed');
      await type('[data-b="jira.email"]', 'qa@example.test'); await click('[data-s=next]'); await until(`!!studio.builder.jira.me`); await js(`studio.builder.projectKey = 'SHOP'; renderStudio()`); await click('[data-s=next]'); await until(`!!studio.builder.disc && studio.builder.repoInfo?.ok`); await click('[data-s=next]'); await until(`/Review/.test(document.querySelector('.s-steps .on')?.innerText ?? '')`);
      // k2 the keyboard stays on what it was used on: through the steps, every choice on Review, and after create
      const at3 = await focus(); const kept = [];
      for (const [sel, v] of [['agent.budgetUsd', 30], ['agent.autonomy', 'supervised'], ['wf.onFail', ''], ['practices.defects.mode', 'subtask'], ['practices.testData.mode', 'existing']]) { await pick(`[data-b="${sel}"]`, v); kept.push([sel, await focus()]); }
      await click('[data-s=never]'); const chip = await focus(); await key(' '); const chip2 = await focus();
      log('k2 step 2 starts at', at2, '| Review at', at3, '| after each choice', kept.map(([, f]) => f).join(', '), '| never-touch', chip, chip2);
      check(at2 === 'repo' && at3 === 'name', 'a new step does not start at its first box'); check(kept.every(([a, f]) => a === f) && /^never:/.test(chip) && chip === chip2, 'a choice on Review drops the keyboard to the page');
      // @review
      await click('[data-s=create]'); await until(`!studio.builder && studio.status?.tickets.length > 0`, 15000); await wait(400);
      const made = await focus(); log('k2b after create:', made); check(/^select:SHOP-/.test(made), 'after create the keyboard is on the page');
      // k3 Run, allow, answer with the keyboard: each leaves it where it can go on
      const go = async (m) => { for (let i = 0; i < 60; i++) { if (await js(`!!document.activeElement?.matches(${JSON.stringify(m)})`)) return; await key('Tab'); } throw new Error(`Tab never reaches ${m}`); };
      const where = () => js(`document.activeElement.closest('.runctl') ? 'run controls' : document.activeElement.closest('#pin') ? 'card' : document.activeElement.closest('.s-ticket') ? 'ticket' : document.activeElement === document.body ? 'page' : document.activeElement.outerHTML.slice(0, 80)`);
      await click('.s-ticket[data-key="SHOP-101"]'); await wait(300); await key('r'); await key('Enter'); await until(`ticket().state === 'needs-you'`, 15000); await wait(300); const ran = await where();
      await go('#studio [data-s=allow]'); await key('Enter'); await until(`!!document.querySelector('#studio [data-s=choose]')`); await wait(200); const allowed = await where();
      await go('#studio [data-s=choose]'); await key('Enter'); await until(`ticket().state === 'awaiting-approval'`, 15000); await wait(400); const answered = await where();
      log('k3 after Run:', ran, '| after allow:', allowed, '| after the answer:', answered); check(ran === 'run controls' && allowed !== 'page' && answered !== 'page', 'Run, allow or an answer drops the keyboard to the page');
      // k6 a double click on Post: the confirmation stays, and nothing in it was pressed
      await wait(300); const p6 = await h.find('#studio [data-s=approve]'); await h.at(p6.x, p6.y, { times: 2, hold: 30 }); await wait(700); const d6 = await text('#overlay .dialog'); log('k6 after a double click on Post:', d6.slice(0, 60), '|', await js(`ticket().state`)); await shot('double-click'); check(!!d6 && await js(`ticket().state`) === 'awaiting-approval', 'a double click on Post closes the confirmation or posts');
      await js(`document.querySelector('#overlay .dialog').scrollIntoView()`); await h.at(20, 20); const out6 = await js(`!!document.querySelector('#overlay .dialog')`); await wait(200); const back6 = await focus(); log('k6b a click outside later: open', out6, '| the keyboard is back on', back6); check(!out6 && back6 === 'approve', 'a click outside no longer closes it, or the keyboard is lost after it');
      // @board
      // k4 Settings: one click after typing in a box does what it says
      await click('#gear'); await until(`!!document.querySelector('#sheet-access') && !!accessRows(sheetProject()).found`); await wait(300); await click('#sheet [data-sheet=access-add][data-kind=acc]'); await insert('Admin'); await key('Tab'); const f1 = await focus(); await wait(300); const early = await text('#sheet-access ~ * .s-why'); const n0 = await js(`(() => { window.__draws = 0; new MutationObserver(() => { window.__draws++; }).observe(document.querySelector('#sheet'), { childList: true }); renderSheet(); return new Promise((r) => setTimeout(() => r(window.__draws), 400)); })()`); log('k4a in the middle of a row: says', JSON.stringify(early), '| redraws after one:', n0); check(!early && n0 === 1, 'a row being filled in is called unsaved, or Settings redraws itself over and over'); await insert('admin@example.test'); await key('Tab'); const f2 = await focus(); await wait(400); await insert('pw-clicks-one'); await click('#sheet [data-sheet=access-add][data-kind=acc]'); await wait(500);
      const n4 = await js(`document.querySelectorAll('#sheet [data-access$=":label"]').length`); log('k4 Tab goes to', f1, 'then', f2, '| rows after one click on "+ test account":', n4); check(f1 === 'acc:0:username' && f2 === 'acc:0:password' && n4 === 2, 'Tab or a click right after typing is lost in Settings'); check(await soon(() => stored().accounts[0]?.username === 'admin@example.test'), 'the account typed before the click is not saved');
      await type('#sheet-env', 'QA box'); await click('#sheet [data-sheet=close]'); const open4 = await js(`!!sheet.mode`); log('k4b one click on close after typing: open', open4); check(!open4 && await soon(() => stored().testEnv === 'QA box'), 'one click on close after typing is lost, or the text is not saved');
      // k5 "+ filter": Tab, or one click, goes on to the query; a half-filled one says so, and closing asks
      await click('#gear'); await until(`!!document.querySelector('#sheet [data-sheet=q-add]')`); await wait(400);
      await click('#sheet [data-sheet=q-add]'); await insert('Mine'); await key('Tab'); const q1 = await focus(); await wait(300); await insert('project = SHOP AND assignee = me'); await click('#sheet [data-sheet=q-add]'); await wait(300); await insert('Bugs'); await click('#sheet [data-q$=":f1:jql"]'); const q2 = await focus(); await wait(300); await insert('project = SHOP AND type = Bug'); await key('Tab'); await soon(() => stored().filters.length === 2);
      log('k5 from the name to', q1, '/', q2, '| saved', JSON.stringify(stored().filters)); check(/:f0:jql$/.test(q1) && /:f1:jql$/.test(q2) && stored().filters[1]?.jql === 'project = SHOP AND type = Bug', 'Tab or one click from the filter name does not land in the query box');
      await click('#sheet [data-sheet=q-add]'); await insert('Half'); await click('#sheet .s-head h2'); await wait(200); const half = await text('#sheet [data-group=jira] .s-why'); await shot('filter-half'); await click('#sheet [data-sheet=close]'); await wait(200); const ask = await text('#overlay .dialog'); await wait(500); await click('#overlay [data-dlg=stay]'); const stays = await js(`document.querySelector('#sheet [data-q$=":f2:name"]')?.value`); await click('#sheet [data-sheet=close]'); await wait(600); await click('#overlay [data-dlg=close]');
      log('k5b half a filter:', half, '| closing asks:', ask, '| kept:', stays); check(/Not saved yet: Give its query/.test(half) && /"Half" is not saved yet/.test(ask) && stays === 'Half' && !await js(`!!sheet.mode`), 'a half-filled filter disappears without a word');
      check(await focus() === 'gear', 'after Settings closes the keyboard is on the page');
      // @settings
    } catch (err) { log('FAILED', err.stack ?? err); await shot('failed').catch(() => {}); }
    done = true; app.quit();
  });
};
