// Driven by tests/window.js; fictional data only. Settings → Project → "Your team's rules and tools", and what a draft and
// a ticket show of it, with real mouse and key events. Its own data folder; the team's commands are node scripts.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const T = process.env.T; const repo = `${T}/custom-repo`; const real = require('./real.js')(win); const { wait, js, until, click, type, pick, key, text } = real;
  const log = (...a) => console.log('[h]', ...a); const check = (ok, msg) => { if (!ok) throw new Error(msg); };
  const shot = async (name) => { await wait(120); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `custom-${name}.png`), (await win.webContents.capturePage()).toPNG()); };
  const stored = () => JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'projects.json'), 'utf8')).projects[0];
  const until2 = async (fn, what, ms = 12000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error(`timed out: ${what}`); await wait(80); } };
  const leave = () => key('Tab'); // the box is done, as for a person: its change event, then the focus moves on
  const part = (name) => text(`#sheet [data-custom-part="${name}"]`);
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  let done = false; app.on('will-quit', () => { if (!done) log('FAILED Test Lab quit before the checks were through'); });
  win.webContents.once('did-finish-load', async () => {
    try {
      fs.mkdirSync(path.join(repo, 'docs'), { recursive: true }); fs.writeFileSync(path.join(repo, 'docs', 'qa-rules.md'), '# How we test\n\nAlways check the delivery fee.\n');
      await real.start(); win.setContentSize(1280, 900); await until(`!!studio.data`, 40000);
      // a project, through the calls the setup makes
      const made = await js(`(async () => { const c = await S().jiraConnect({ site: 'shop.atlassian.net', email: 'qa@example.test', token: 'stub-token' }); if (!c.ok) return c; return S().saveProject({ project: { name: 'Web shop', repo: ${JSON.stringify(repo)}, jira: { site: 'shop.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, workflow: { trigger: ['Ready for QA'], types: [], onPass: 'Tested', onFail: null }, agent: { autonomy: 'autonomous' }, custom: { rules: { source: 'sneaked/in.md' } } } }); })()`);
      check(made.ok && !('custom' in stored()), `the setup can write the team's rules: ${JSON.stringify(made).slice(0, 200)}`);
      const plain = fs.readFileSync(path.join(app.getPath('userData'), 'projects.json'), 'utf8');
      await js(`(async () => { studio.builder = null; await loadStudio(); renderStudio(); })()`); await wait(400);
      await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__tester?key=SHOP-102&id=u4`);
      await click('#gear'); await until(`sheet.mode === 'settings' && !!document.querySelector('#sheet [data-custom-fold]')`);
      // w1 the section: one, after how results are reported, folded, nothing in use
      const heads = await js(`[...document.querySelectorAll('#sheet [data-group=project] h4')].map((h) => h.textContent)`); log('w1 headings:', heads.join(' / '), '|', await text('#sheet [data-custom-fold] summary'));
      check(heads.includes("Your team's rules and tools") && heads.includes('How results are reported') && !heads.includes("Your team's rules") && /None in use/.test(await text('#sheet [data-custom-fold] summary')), `headings: ${heads}`);
      await click('#sheet [data-custom-fold] summary'); await until(`document.querySelector('#sheet [data-custom-part=signoff]')?.checkVisibility()`); await shot('1-section');
      // w1b opened, and drawn anew before the browser has told of it: it stays open
      const kept = await js(`(() => { const f = () => document.querySelector('#sheet [data-custom-fold]'); const was = f(); was.open = false; cust(sheetProject()).open = false; renderSheet(); f().open = true; const a = f(); renderSheet(); return f() !== a && f().open; })()`); check(kept, 'a redraw right after the click folds the section again');
      // w1c Jira's people fields come later: they join their list, and the section someone is using is not drawn anew. (Asked
      // on its own, once the window's other questions to Jira are answered: those redraw Settings, as they always did.)
      const has = `[...document.querySelectorAll('#sheet [data-custom="signoff.onlyWhenIAm"] option')].some((o) => o.textContent === 'Tester')`; await until(has); await until(`!!sheet.statuses?.[sheetProject().id] && !!accessRows(sheetProject()).found`); await wait(200);
      await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__hold?fields=1`); await js(`(() => { const x = cust(sheetProject()); Object.assign(x, { c: null, info: null, fields: undefined, open: true }); loadCustom(); })()`); await until(`!!document.querySelector('#sheet [data-custom-part=signoff]') && !(${has})`);
      await js(`document.querySelector('#sheet [data-custom-fold]').dataset.same = '1'`); await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__hold`); await until(has); check(await js(`document.querySelector('#sheet [data-custom-fold]').dataset.same === '1' && document.querySelector('#sheet [data-custom-fold]').open`), 'the section is drawn anew under the person when Jira answers'); log('w1b, w1c it stays open through a redraw, and the fields join their list');
      // w2 a rules file is saved when its box is left; an address without https is not, and says why
      await type('#sheet [data-custom="rules.source"]', 'http://rules.example.com/qa.md'); await leave(); await until(`!!document.querySelector('#sheet [data-why=rules]')`);
      log('w2 refused:', await text('#sheet [data-why=rules]')); check(/Not saved yet: The rules address must start with https/.test(await text('#sheet [data-why=rules]')) && !stored().custom, 'an http address is taken, or refused without a reason');
      await click('#sheet .x'); await until(`!!document.querySelector('#overlay .dialog')`); const leaving = await text('#overlay .dialog'); log('w2b leaving:', leaving); check(/The rules file: not saved\. The rules address must start/.test(leaving), 'Settings closes over something that is not saved'); await click('#overlay [data-dlg=stay]');
      await type('#sheet [data-custom="rules.source"]', 'docs/none.md'); await leave(); await until(`/was not found/.test(document.querySelector('#sheet [data-why=rules]')?.innerText ?? '')`);
      await type('#sheet [data-custom="plugins.dirs"]', repo); await leave(); await until(`/is not a Claude Code plugin/.test(document.querySelector('#sheet [data-why=plugins]')?.innerText ?? '')`); await type('#sheet [data-custom="plugins.dirs"]', ''); await leave(); await until(`!document.querySelector('#sheet [data-why=plugins]')`); log('w2c a rules file that is not there and a folder that is no plugin are refused');
      await type('#sheet [data-custom="rules.source"]', 'docs/qa-rules.md'); await leave(); await until2(() => stored().custom?.rules.source === 'docs/qa-rules.md', 'the rules file saved'); await until(`!!document.querySelector('#sheet [data-ok=rules]')`);
      check(/characters, all used/.test(await part('rules')), 'how much of the rules file is used is not said');
      check(/In use: Rules file/.test(await text('#sheet [data-custom-fold] summary')), 'the summary does not say what is in use');
      // w3 a command: saved when its box is left, then shown exactly, with its folder, before it may run
      await type('#sheet [data-custom="gate.argv"]', 'node\nscripts/check post.js\n{kind}\n{file}'); await leave(); await until(`!!document.querySelector('#overlay .dialog')`);
      const asked = await text('#overlay .dialog'); const args = await js(`[...document.querySelectorAll('#overlay .c-argv li')].map((l) => l.textContent)`); log('w3 asked:', asked.slice(0, 230), '|', JSON.stringify(args)); await shot('3-confirm');
      check(JSON.stringify(args) === JSON.stringify(['node', 'scripts/check post.js', '{kind}', '{file}']) && asked.includes(repo) && /before anything of a draft is sent/.test(asked) && /60 seconds/.test(asked), 'the dialog does not show the exact arguments, the folder and when it runs');
      await click('#overlay [data-dlg=no]'); await until(`/Not confirmed yet\\. Test Lab does not run it, and nothing is posted/.test(document.querySelector('#sheet [data-custom-part=gate]').innerText)`);
      await click('#sheet [data-sheet=custom-confirm][data-id=gate]'); await until(`!!document.querySelector('#overlay .dialog')`); await click('#overlay [data-dlg=yes]'); await until(`/Confirmed .*Test Lab runs this command/.test(document.querySelector('#sheet [data-custom-part=gate]').innerText)`);
      const approvals = () => JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'command-approvals.json'), 'utf8')); const pid = stored().id; check(/^[0-9a-f]{64}$/.test(approvals()[pid].gate.hash) && !JSON.stringify(stored()).includes(approvals()[pid].gate.hash), 'the yes is not kept beside the project file');
      await click('#sheet [data-sheet=custom-show][data-id=gate]'); await until(`!!document.querySelector('#overlay .dialog')`); check(/check post\.js/.test(await text('#overlay .dialog')), 'what was confirmed cannot be looked at'); await click('#overlay [data-dlg=ok]');
      await click('#sheet [data-sheet=custom-forget][data-id=gate]'); await until(`/Not confirmed yet/.test(document.querySelector('#sheet [data-custom-part=gate]').innerText)`); check(!approvals()[pid], 'forget does not forget'); log('w3b confirmed, shown and forgotten');
      await type('#sheet [data-custom="gate.argv"]', ''); await leave(); await until2(() => !stored().custom?.gate.argv.length, 'the command taken away'); check(!(await js(`!!document.querySelector('#overlay .dialog')`)), 'an empty command asks');
      // w4 rows: quiet while a row is being filled in, then what it still needs; saved once complete; removed
      await click('#sheet [data-sheet=custom-add][data-path=allow]'); await until(`document.activeElement?.dataset.custom === 'allow.0.rule'`);
      await real.insert('Bash(git push:*)'); await leave(); await wait(400); const during = await js(`!!document.querySelector('#sheet [data-why=allow]')`); await click('#sheet [data-custom="rules.source"]'); await until(`!!document.querySelector('#sheet [data-why=allow]')`);
      log('w4 refused rule:', await text('#sheet [data-why=allow]')); check(!during && /would allow "git push"/.test(await text('#sheet [data-why=allow]')) && !stored().custom.allow.length, 'a rule that opens git push is taken, or complains while typing');
      await type('#sheet [data-custom="allow.0.rule"]', 'Bash(npm run test:*)'); await type('#sheet [data-custom="allow.0.reason"]', 'our own tests'); await leave(); await until2(() => stored().custom.allow[0]?.reason === 'our own tests', 'the rule saved');
      await click('#sheet [data-sheet=custom-add][data-path="admission.blackouts"]'); await until(`!!document.querySelector('#sheet [data-sheet=custom-day][data-name=fri]')`); await click('#sheet [data-sheet=custom-day][data-name=fri]'); await type('#sheet [data-custom="admission.blackouts.0.from"]', '22:00'); await type('#sheet [data-custom="admission.blackouts.0.to"]', '06:00'); await leave();
      await until2(() => JSON.stringify(stored().custom.admission.blackouts) === JSON.stringify([{ days: ['fri'], from: '22:00', to: '06:00' }]), 'quiet hours saved');
      await click('#sheet [data-sheet=custom-add][data-path=budgets]'); await until(`document.activeElement?.dataset.custom === 'budgets.0.name'`); await real.insert('payment sandbox'); await type('#sheet [data-custom="budgets.0.limit"]', '20'); await leave(); await until2(() => stored().custom.budgets[0]?.limit === 20, 'the budget saved');
      await click('#sheet [data-sheet=custom-add][data-path="publish.push"]'); await until(`document.activeElement?.dataset.custom === 'publish.push.0.repo'`); await real.insert('example-shop/web'); await type('#sheet [data-custom="publish.push.0.branch"]', 'qa/*'); await leave(); await until2(() => stored().custom.publish.push[0]?.branch === 'qa/*', 'the push saved');
      await pick('#sheet [data-custom="achilles.follow"]', 'bundled'); await until2(() => stored().custom.achilles.follow === 'bundled', 'the Achilles choice saved');
      await pick('#sheet [data-custom="signoff.onlyWhenIAm"]', 'reporter'); await until2(() => stored().custom.signoff.onlyWhenIAm === 'reporter', 'the sign-off rule saved'); await shot('4-filled');
      await js(`document.querySelector('#sheet [data-custom-part=budgets]').scrollIntoView()`); await shot('4b-filled');
      log('w4b rows saved:', JSON.stringify(stored().custom).length, 'characters');
      // w5 nothing is cut or too small, also at 1100 pixels
      for (const w of [1280, 1100]) { win.setContentSize(w, 900); await until(`window.innerWidth === ${w}`); await wait(200);
        const bad = await js(`(() => { const s = document.querySelector('#sheet'); const f = s.querySelector('[data-custom-fold]'); return { small: [...f.querySelectorAll('button, select')].filter((b) => b.checkVisibility() && !b.classList.contains('link-btn') && b.getBoundingClientRect().height < 28).map((b) => b.textContent.trim()), wide: [...f.querySelectorAll('*')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().right > s.clientWidth + 1).map((e) => e.tagName + ' ' + (e.dataset.custom ?? e.textContent.slice(0, 20))), wraps: [...f.querySelectorAll('.kvrow > :first-child')].filter((l) => l.scrollWidth > l.clientWidth + 1).map((l) => l.textContent), named: [...f.querySelectorAll('input, textarea, select')].filter((x) => !x.getAttribute('aria-label') && !x.closest('label')).length }; })()`);
        log(`w5 at ${w}:`, JSON.stringify(bad)); check(!bad.small.length && !bad.wide.length && !bad.wraps.length && !bad.named, `the section is cut or too small at ${w}: ${JSON.stringify(bad)}`); }
      win.setContentSize(1280, 900); await until(`window.innerWidth === 1280`);
      // w6 everything taken away: the project file is what it was
      for (const [p, sel] of [['allow', '#sheet [data-sheet=custom-del][data-path=allow]'], ['admission.blackouts', '#sheet [data-sheet=custom-del][data-path="admission.blackouts"]'], ['budgets', '#sheet [data-sheet=custom-del][data-path=budgets]'], ['publish.push', '#sheet [data-sheet=custom-del][data-path="publish.push"]']]) { await click(sel); await until(`!document.querySelector(${JSON.stringify(sel)})`); void p; }
      await pick('#sheet [data-custom="achilles.follow"]', 'latest'); await pick('#sheet [data-custom="signoff.onlyWhenIAm"]', ''); await type('#sheet [data-custom="rules.source"]', ''); await leave();
      await until2(() => !('custom' in stored()), 'the section empty again'); check(fs.readFileSync(path.join(app.getPath('userData'), 'projects.json'), 'utf8') === plain, 'emptied, the project file is not what it was'); log('w6 emptied: the project file is byte for byte what it was');
      await click('#sheet .x'); await until(`!sheet.mode`);
    } catch (err) { await shot('failed').catch(() => {}); log('FAILED', err.stack ?? err); }
    done = true; app.quit();
  });
};
