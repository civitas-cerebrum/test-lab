// Driven by tests/window.js; fictional data only. Step 11: a first launch sets a project up in three steps (Connect
// Jira, Pick status & project folder, Review), with sensible defaults and "advanced" for the rest. Its own data folder.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const until = async (code, ms = 30_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code); if (v) return v; await wait(120); } throw new Error(`timed out: ${code.slice(0, 90)}`); };
  const click = (sel) => js(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const fill = (sel, v, ev = 'input') => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event(${JSON.stringify(ev)}, { bubbles: true })); })()`);
  const shot = async (name) => { const img = await require('./capture')(win); fs.mkdirSync(process.env.TEST_LAB_SHOTS, { recursive: true }); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `setup-${name}.png`), img.toPNG()); };
  const steps = () => js(`[...document.querySelectorAll('.s-steps span')].map((s) => s.textContent.replace(/^\\S+ /, '')).join(' | ')`);
  // every step: no control under 28px and no "trunk" on screen
  const sweep = async (where) => { const r = JSON.parse(await js(`JSON.stringify({ tiny: [...document.querySelectorAll('#studio button, #studio select, #top button')].filter((b) => b.offsetParent && !b.classList.contains('link-btn')).filter((b) => b.getBoundingClientRect().height < 28).map((b) => (b.getAttribute('aria-label') || b.textContent.trim()).slice(0, 20) + ' ' + Math.round(b.getBoundingClientRect().height)), trunk: /trunk/i.test(document.body.innerText) })`)); log('   sweep', where, JSON.stringify(r)); if (r.tiny.length || r.trunk) throw new Error(`setup step ${where}: ${JSON.stringify(r)}`); };
  const on = () => js(`document.querySelector('.s-steps .on')?.textContent ?? ''`);
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      await wait(1500); await until(`studio.open && !!studio.builder`);
      // the list of projects was damaged, its copy too: said in one line, with the file that was kept, until it is dismissed
      const lost = await js(`(document.querySelector('#lost-list')?.innerText ?? '').replace(/\\s+/g, ' ').trim()`); log('s0', lost); await shot('0-lost'); if (!/^The list of projects could not be read\. The damaged file is kept in Test Lab's data folder: projects\.json\.broken-/.test(lost)) throw new Error(`a lost list of projects is not said: ${lost}`);
      await click('#lost-list [data-s=lost-seen]'); await wait(200); await js('location.reload()'); await wait(1200); await until(`studio.open && !!studio.builder && !!studio.data`); if (await js(`!!document.querySelector('#lost-list')`)) throw new Error('it is said again after it was dismissed');
      const names = await steps(); log('s1 first launch: the setup has three steps:', names, '| at:', await on()); await shot('1-connect');
      if (names !== 'Connect Jira | Pick status & project folder | Review' || !/Connect Jira/.test(await on())) throw new Error(`the setup is not three steps: ${names}`);
      await sweep('1');
      // 1 Connect Jira: blocks until signed in; the project is chosen here
      await click('[data-s=next]'); await wait(200);
      const blocked = await js(`document.querySelector('.s-step .g.fail')?.textContent ?? ''`);
      { const at = await on(); if (!/Enter your Jira site/.test(blocked) || !/Connect Jira/.test(at)) throw new Error(`Connect Jira lets you on without signing in (now at: ${at})`); }
      await fill('[data-b="jira.site"]', 'shop.atlassian.net'); await fill('[data-b="jira.email"]', 'qa@example.test'); await fill('[data-b="jira.token"]', 'stub-token'); await click('[data-s=next]'); await until(`!!studio.builder.jira.me`);
      await fill('[data-b="projectKey"]', 'SHOP', 'change'); await click('[data-s=next]');
      log('s2 Connect Jira blocks until signed in:', blocked, '| then:', await on());
      if (!/Enter your Jira site/.test(blocked)) throw new Error('Connect Jira lets you on without signing in');
      // 2 Pick status & project folder: the status Test Lab proposes is chosen; the folder is required; advanced holds the rest
      await until(`!!studio.builder.disc`); await wait(200);
      const pick = JSON.parse(await js(`JSON.stringify({ on: [...document.querySelectorAll('.s-step .s-status.on')].map((b) => b.textContent.trim()), adv: !!document.querySelector('.s-step details.s-adv'), advOpen: !!document.querySelector('.s-step details.s-adv[open]'), advFields: [...document.querySelectorAll('.s-step details.s-adv .s-field label, .s-step details.s-adv label')].map((l) => l.textContent.trim()).filter(Boolean) })`));
      await click('[data-s=next]'); await wait(200); const noFolder = await js(`studio.note`);
      if (!/Choose the project folder/.test(noFolder ?? '')) throw new Error(`the pick step lets you on without the project folder (now at: ${await on()})`);
      await fill('[data-b="repo"]', `${process.env.T}/prod1/repo`, 'change'); await until(`!!studio.builder.repoInfo`); await wait(200);
      await shot('2-pick'); await js(`document.querySelector('.s-step details.s-adv').open = true`); await sweep('2');
      await js(`document.querySelector('.s-step details.s-adv').open = false`);
      log('s3 pick: proposed status', JSON.stringify(pick.on), '| advanced (closed:', !pick.advOpen, '):', pick.advFields.join(', '), '| without a folder:', noFolder);
      if (JSON.stringify(pick.on) !== '["Ready for QA"]' || !pick.adv || pick.advOpen || !/Choose the project folder/.test(noFolder ?? '')) throw new Error(`the pick step does not propose the status, hide the rest under advanced, or require the folder: ${JSON.stringify({ pick, noFolder })}`);
      // the setup asks, in plain sight, what Test Lab may do on its own: all off; Review then says what goes without asking
      const asked = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('#s-perms .perm button')].map((b) => [b.dataset.perm, b.getAttribute('aria-pressed'), b.checkVisibility() && !b.closest('details')]))`)); log('s3c the setup asks for permissions:', JSON.stringify(asked));
      if (JSON.stringify(asked) !== JSON.stringify(['defects', 'comment', 'move', 'pr', 'routine'].map((a) => [a, 'false', true]))) throw new Error(`the setup does not ask for each permission, off: ${JSON.stringify(asked)}`);
      await click('[data-perm=defects]'); await wait(100); await click('[data-perm=comment]'); await wait(150);
      const kept = await js(`document.activeElement?.dataset?.perm`); if (kept !== 'comment') throw new Error(`the switch loses the focus when it is pressed: ${kept}`);
      await click('[data-s=next]'); await wait(300);
      const review = JSON.parse(await js(`JSON.stringify({ at: document.querySelector('.s-steps .on')?.textContent, leaves: document.querySelector('.s-step')?.innerText.replace(/\\s+/g, ' ').match(/What leaves this computer.{0,700}/)?.[0] ?? '', warn: [...document.querySelectorAll('.s-warn')].map((w) => w.innerText).join(' | ') })`));
      await shot('3-review-auto'); await sweep('3');
      // a pass move into a status the team never touches (proposed from Jira: Done) is not offered, and refused if it is set
      { const offered = await js(`[...document.querySelector('[data-b="wf.onPass"]').options].map((o) => o.value)`); await js(`studio.builder.wf.onPass = 'Done'; renderStudio()`); await click('[data-s=create]'); await wait(300);
        const never = await js(`studio.builder ? (studio.builder.problems ?? []).filter((x) => document.querySelector('#studio').innerText.includes(x)).join(' ') : 'created'`); log('s3b a pass move into a never-touch status:', never, '| offered:', offered.join(', ')); await js(`(() => { studio.builder.wf.onPass = ''; studio.builder.problems = []; renderStudio(); })()`);
        if (offered.includes('Done') || !/never-touch/.test(never ?? '')) throw new Error(`Review lets a pass move into a never-touch status: ${never}`); }
      log('s4 review:', review.at, '| leaves:', review.leaves.slice(0, 160), '| warning:', review.warn.slice(0, 140));
      if (!/Review/.test(review.at) || !/To Claude/.test(review.leaves) || !/To Jira/.test(review.leaves) || !/Stays here/.test(review.leaves) || !/Test Lab will create bug tickets and post comments on tickets without your approval/.test(review.warn) || !/step 2/.test(review.warn) || !/without asking what you allowed: create bug tickets and post comments on tickets/.test(review.leaves)) throw new Error(`the review does not say what leaves, or does not warn about what goes without asking: ${JSON.stringify(review)}`);
      await click('[data-s=back]'); await wait(200); await click('[data-perm=comment]'); await click('[data-perm=defects]'); await click('[data-s=next]'); await wait(300);
      const said = await js(`[...document.querySelectorAll('[data-perms]')].map((l) => l.innerText).join(' | ')`); log('s4a review, all off:', said);
      if (!/Without asking you: nothing\./.test(said) || !/Only after you approve: create bug tickets, post comments on tickets, move tickets and comment on pull requests\./.test(said) || !/routine questions: wait for you/.test(said)) throw new Error(`the review does not say what will and will not happen without asking: ${said}`);
      const calm = await js(`document.querySelectorAll('.s-warn').length`);
      // Review checks Claude is ready before finishing: a run engine that is not signed in / not found blocks Create
      { await js(`(() => { window.__d = { demo: studio.data.demo, canRun: studio.data.canRun, engine: studio.data.engine }; Object.assign(studio.data, { demo: false, canRun: false, engine: { mode: 'claude-code', claude: { found: false } } }); renderStudio(); })()`);
        const shown = await js(`document.querySelector('.s-step')?.innerText.replace(/\\s+/g, ' ').match(/Claude[^.]*not ready[^.]*\\./)?.[0] ?? ''`);
        await click('[data-s=create]'); await wait(300); const blocked = await js(`JSON.stringify({ note: studio.note, still: !!studio.builder })`);
        await js(`(() => { Object.assign(studio.data, window.__d); studio.note = null; renderStudio(); })()`);
        log('s4b Claude not ready → Review says:', shown, '| create:', blocked);
        if (!shown || !JSON.parse(blocked).still || !/Claude Code/.test(JSON.parse(blocked).note ?? '')) throw new Error(`Review lets you finish while Claude is not ready: ${JSON.stringify({ shown, blocked })}`); }
      // create: the project exists with the defaults, and the board lists its tickets
      await click('[data-s=create]'); await until(`!studio.builder && studio.status && studio.status.tickets.length > 0`, 15000);
      const made = JSON.parse(await js(`JSON.stringify({ practices: { mode: studio.data.projects[0]?.practices.defects.mode, issueType: studio.data.projects[0]?.practices.defects.issueType, never: studio.data.projects[0]?.practices.moves.never }, name: studio.data.projects[0]?.name, trigger: studio.data.projects[0]?.workflow.trigger, permissions: studio.data.projects[0]?.workflow.permissions, repo: !!studio.data.projects[0]?.repo, tickets: studio.status.tickets.length })`));
      log('s5 created with defaults (warnings when asking first:', calm, '):', JSON.stringify(made));
      if (calm !== 0 || JSON.stringify(made.permissions) !== JSON.stringify({ defects: false, comment: false, move: false, pr: false, since: {} }) || JSON.stringify(made.trigger) !== '["Ready for QA"]' || !made.repo || !made.tickets || JSON.stringify(made.practices) !== JSON.stringify({ mode: 'subtask', issueType: 'Rework', never: ['Done'] })) throw new Error(`the project was not created with the defaults: ${JSON.stringify(made)}`);
      // Settings → Project: the Jira sign-in (changed here, one place) and "run setup again"
      await js(`openSettings()`); await until(`!!document.querySelector('#sheet [data-group=jira] [data-sheet=jira-connect]')`);
      const jr = await js(`document.querySelector('#sheet [data-group=jira]').innerText.replace(/\\s+/g, ' ')`);
      await js(`(() => { const i = document.querySelector('#sheet [data-sheet-jira-token]'); i.value = 'wrong'; })()`); await click('#sheet [data-sheet=jira-connect]'); await until(`!!sheet.jira && !sheet.jira.busy`);
      const bad = await js(`sheet.jira.error ?? ''`);
      await js(`(() => { const i = document.querySelector('#sheet [data-sheet-jira-token]'); i.value = 'stub-token'; })()`); await click('#sheet [data-sheet=jira-connect]'); await until(`!!sheet.jira && !sheet.jira.busy`);
      const good = await js(`sheet.jira.me?.name ?? sheet.jira.error`);
      log('s6 Settings → Jira:', jr.slice(0, 120), '| wrong token:', bad.slice(0, 60), '| right token:', good);
      if (!/shop\.atlassian\.net/.test(jr) || !/qa@example\.test/.test(jr) || !bad || good !== 'Tess Tester') throw new Error(`Settings does not hold the Jira sign-in: ${JSON.stringify({ jr, bad, good })}`);
      // s6b statuses Jira did not give are said as that, not as "reading…" for good or as none; read again by the button, and after signing in
      { const refuse = (n) => fetch(`${process.env.TEST_LAB_JIRA_BASE}/__fail?statuses=${n}`); const rules = () => js(`(document.querySelector('#statuses-unread')?.innerText ?? '') + ' | ' + [...document.querySelectorAll('#sheet [data-part="wf.onPass"] option')].map((o) => o.value).filter(Boolean).join(',') + ' | ' + /reading the statuses/.test(document.querySelector('#sheet').innerText)`); const seen = [];
        const reopen = async () => { await js(`closeSheet()`); await refuse(99); await js(`openSettings()`); await until(`!!document.querySelector('#statuses-unread')`, 8000); seen.push(await rules()); await refuse(0); }; const back = async () => { await until(`!document.querySelector('#statuses-unread') && document.querySelectorAll('#sheet [data-part="wf.onPass"] option').length > 2`, 8000); seen.push(await rules()); };
        await until(`statusAsk >= 2 && !!sheet.statuses?.[studio.pid]`); await wait(600); // what signing in just now reads has arrived
        await reopen(); await shot('s6b-statuses-unread'); await js(`(() => { const x = document.querySelector('#sheet [data-part="practices.defects.mode"]'); x.value = 'bug'; x.dispatchEvent(new Event('change', { bubbles: true })); })()`); await until(`/issue types could not be read/.test(document.querySelector('#sheet').innerText.replace(document.querySelector('#statuses-unread').innerText, ''))`, 5000); await js(`sheet.held = {}; renderSheet()`); await click('#sheet [data-sheet=statuses-again]'); await back();
        await reopen(); await js(`(() => { document.querySelector('#sheet [data-sheet-jira-token]').value = 'stub-token'; })()`); await click('#sheet [data-sheet=jira-connect]'); await back();
        log('s6b statuses refused, tried again, refused, signed in:', JSON.stringify(seen)); if (!/could not be read from Jira.*try again/is.test(seen[0]) || seen.some((x) => / \| true$/.test(x)) || ![1, 3].every((i) => /Done|Rework|In Progress/.test(seen[i]))) throw new Error(`statuses Jira did not give: ${JSON.stringify(seen)}`); }
      await click('#sheet [data-sheet=run-setup]'); await until(`!sheet.mode && !!studio.builder`);
      const again = { names: await steps(), at: await on(), kept: await js(`JSON.stringify({ repo: studio.builder.repo, trigger: studio.builder.wf.trigger })`) };
      log('s7 run setup again opens the 3-step setup:', JSON.stringify(again));
      if (again.names !== 'Connect Jira | Pick status & project folder | Review' || !/Pick status/.test(again.at) || !/prod1\/repo/.test(again.kept) || !/Ready for QA/.test(again.kept)) throw new Error(`run setup again does not open the 3-step setup with the project's values: ${JSON.stringify(again)}`);
      await until(`!!studio.builder.disc`); await wait(200);
      const link = await js(`!!document.querySelector('#studio [data-s=open-queries]') && !document.querySelector('#studio textarea.s-jql')`);
      log('s7b the setup points to Settings → Jira queries:', link); if (!link) throw new Error('the 3-step setup of an existing project does not point to Settings → Jira queries');
      // s7d (live: at 1100 the step pills sat flush under the header) a clear gap above the pills, at 1100 and 1480
      { const gaps = {}; const [w0, h0] = win.getContentSize();
        for (const w of [1100, 1480]) { win.setContentSize(w, 900); await until(`window.innerWidth === ${w}`); await js(`window.dispatchEvent(new Event('resize'))`); await wait(200);
          gaps[w] = await js(`Math.round(document.querySelector('#studio .s-build .s-steps span').getBoundingClientRect().top - document.querySelector('#top').getBoundingClientRect().bottom)`); }
        await shot('s7d-setup-again-1100'); win.setContentSize(w0, h0); await until(`window.innerWidth === ${w0}`); await js(`window.dispatchEvent(new Event('resize'))`);
        log('s7d gap above the step pills:', JSON.stringify(gaps)); if (Object.values(gaps).some((g) => g < 16)) throw new Error(`the step pills sit under the header without a gap: ${JSON.stringify(gaps)}`); }
      // s7e what Settings saves while the setup is open stays, with what was changed in the setup: seen in it when Settings closes, and kept when it saves
      const part = (x) => js(`S().savePart({ pid: studio.builder.id, part: ${JSON.stringify(x)} })`).then((r) => { if (!r?.ok) throw new Error(`Settings did not save: ${JSON.stringify(r)}`); });
      await part({ environments: [{ name: 'Old', url: 'https://old.example.test' }] }); await js(`syncBuilder()`); await js(`Object.assign(studio.builder, { name: 'Renamed here' }); studio.builder.practices.moves.never = ['Done', 'To Do']; studio.builder.accounts.push({ label: 'From the setup', username: 'setup@example.test', env: '', password: 'typed-in-setup' })`);
      await click('#gear'); await until(`sheet.mode === 'settings'`); await part({ agent: { budgetUsd: 30 } }); await part({ accounts: [{ label: 'Admin', username: 'admin@example.test', password: 'typed-in-settings' }] }); await part({ environments: [{ name: 'Staging', url: 'https://staging.example.test' }] }); await js(`closeSheet()`);
      await until(`studio.builder.accounts.length === 2`, 5000).catch(() => { throw new Error('the open setup does not show what Settings saved'); }); await part({ notes: 'Saved in Settings' }); // and once more, with nothing that tells the setup
      await click('[data-s=next]'); await until(`/Review/.test(document.querySelector('.s-steps .on')?.textContent ?? '')`); await click('[data-s=create]'); await until(`!studio.builder`);
      { const kept = JSON.parse(await js(`(() => { const p = studio.data.projects.find((x) => x.id === studio.pid); return JSON.stringify({ name: p.name, never: p.practices.moves.never, limit: p.agent.budgetUsd, accounts: p.accounts.map((a) => [a.label, a.passwordSet]).sort(), env: new Set(p.accounts.map((a) => a.env)).size, environments: p.environments.map((e) => e.name), notes: p.notes }); })()`));
        log('s7e Settings and the setup both saved:', JSON.stringify(kept)); if (JSON.stringify(kept) !== JSON.stringify({ name: 'Renamed here', never: ['Done', 'To Do'], limit: 30, accounts: [['Admin', true], ['From the setup', true]], env: 2, environments: ['Staging'], notes: 'Saved in Settings' })) throw new Error(`the setup took back what Settings saved, or lost its own: ${JSON.stringify(kept)}`); }
      // s7f an account taken away in the setup and a new one without a password: the new one does not get the old one's password
      await js(`openSettings()`); await until(`!!document.querySelector('#sheet [data-sheet=run-setup]')`); const envOld = await js(`studio.data.projects.find((x) => x.id === studio.pid).accounts.find((a) => a.label === 'From the setup').env`); await click('#sheet [data-sheet=run-setup]'); await until(`!sheet.mode && !!studio.builder?.disc`); await wait(300);
      await js(`(() => { const b = studio.builder; b.accounts = b.accounts.filter((a) => a.label !== 'From the setup' && a.username); b.accounts.splice(${Number(/\d+$/.exec(envOld)?.[0] ?? 1) - 1}, 0, { label: 'No password', username: 'new@example.test', env: '', password: '' }); })()`); await click('[data-s=next]'); await until(`/Review/.test(document.querySelector('.s-steps .on')?.textContent ?? '')`); await click('[data-s=create]'); await until(`!studio.builder`);
      { const now = JSON.parse(await js(`JSON.stringify(studio.data.projects.find((x) => x.id === studio.pid).accounts)`)); const it = now.find((a) => a.label === 'No password'); log('s7f taken away:', envOld, '| now:', JSON.stringify(now)); if (!it || it.env === envOld || it.passwordSet || now.length !== 2) throw new Error(`a new account got the password of the one taken away: ${JSON.stringify(now)}`); }
      // s7g Settings opened before and again after the setup saved: it lists what the setup added, and a change of one row leaves the other
      await js(`openSettings()`); await until(`!!document.querySelector('#sheet [data-access="env:0:name"]')`); await js(`closeSheet()`); await js(`startEdit()`); await until(`!!studio.builder?.disc`); await js(`studio.builder.environments.push({ name: 'Added', url: 'https://added.example.test' })`); await click('[data-s=next]'); await until(`/Review/.test(document.querySelector('.s-steps .on')?.textContent ?? '')`); await click('[data-s=create]'); await until(`!studio.builder`);
      await js(`openSettings()`); await until(`!!document.querySelector('#sheet [data-access="env:0:name"]')`); await wait(500); const listed = await js(`[...document.querySelectorAll('#sheet [data-access^="env:"][data-access$=":name"]')].map((x) => x.value).join()`); await fill('#sheet [data-access="env:0:name"]', 'Staging app'); await fill('#sheet [data-access="env:0:name"]', 'Staging app', 'change'); await wait(700);
      const envs = () => js(`S().state().then((r) => r.projects.find((x) => x.id === studio.pid).environments.map((e) => e.name).join())`); const after = await envs(); log('s7g listed after the setup:', listed, '| after a change:', after); if (listed !== 'Staging,Added' || after !== 'Staging app,Added') throw new Error(`Settings has an old copy, or deletes what the setup added: ${listed} | ${after}`);
      // s7i changes faster than the answers: a row named twice, and a new account whose name is corrected at once, are there once
      const quick = JSON.parse(await js(`(async () => { const put = (k, v) => { const e = document.querySelector('#sheet [data-access="' + k + '"]'); e.value = v; for (const n of ['input', 'change']) e.dispatchEvent(new Event(n, { bubbles: true })); };
        put('env:0:name', 'First'); put('env:0:name', 'Second'); put('env:0:name', 'Third'); document.querySelector('#sheet [data-sheet=access-add][data-kind=acc]').click(); await new Promise((r) => setTimeout(r, 50)); const n = [...document.querySelectorAll('#sheet [data-access^="acc:"][data-access$=":label"]')].length - 1;
        put('acc:' + n + ':label', 'Quick'); put('acc:' + n + ':username', 'q@example.test'); put('acc:' + n + ':label', 'Quick one'); put('acc:' + n + ':label', 'Quick two'); while (saves.size) await Promise.allSettled([...saves]); const p = (await S().state()).projects.find((x) => x.id === studio.pid); return JSON.stringify([p.environments.map((e) => e.name).join(), p.accounts.filter((a) => /Quick/.test(a.label)).map((a) => a.label).join()]); })()`));
      log('s7i quick changes:', JSON.stringify(quick)); if (JSON.stringify(quick) !== '["Third,Added","Quick two"]') throw new Error(`a quick change leaves a row behind: ${JSON.stringify(quick)}`);
      // s7h a choice that waits for its second field goes on waiting, and is named on the way out, when another setting is saved
      await js(`S().savePart({ pid: studio.pid, part: { testData: { mode: 'create-cleanup', seed: '' } } }).then(() => loadAppInfo()).then(renderSheet)`); const choose = (p, v) => fill(`#sheet [data-part="${p}"]`, v, 'change'); await choose('practices.testData.mode', 'seed'); await until(`!!document.querySelector('#sheet [data-part="practices.testData.seed"]')`); await choose('wf.pollMinutes', '30'); await wait(700); const waits = JSON.parse(await js(`JSON.stringify([document.querySelector('#sheet [data-part="practices.testData.mode"]').value, !!document.querySelector('#sheet [data-part="practices.testData.seed"]'), /Give the command below/.test(document.querySelector('#sheet').innerText), studio.data.projects.find((x) => x.id === studio.pid).workflow.pollMinutes])`));
      await click('#sheet [data-sheet=close]'); await until(`!!document.querySelector('#overlay .dialog')`, 4000).catch(() => {}); const leaving = await js(`document.querySelector('#overlay .dialog')?.innerText ?? ''`); await js(`document.querySelector('#overlay [data-dlg=stay]')?.click()`); await wait(200); await fill('#sheet [data-part="practices.testData.seed"]', 'npm run seed', 'change'); await wait(700); const seeded = await js(`JSON.stringify(studio.data.projects.find((x) => x.id === studio.pid).practices.testData)`);
      log('s7h a waiting choice:', JSON.stringify(waits), '| leaving:', leaving.replace(/\s+/g, ' ').slice(0, 120), '| then:', seeded); if (JSON.stringify(waits) !== '["seed",true,true,30]' || !/test data choice/i.test(leaving) || !/"mode":"seed"/.test(seeded) || !/npm run seed/.test(seeded)) throw new Error(`a choice that waits is dropped: ${JSON.stringify([waits, leaving, seeded])}`); await js(`closeSheet()`);
      const same = await js(`(() => { const p = studio.data.projects.find((x) => x.id === studio.pid); return JSON.stringify({ n: studio.data.projects.length, repo: p.repo, trigger: p.workflow.trigger }); })()`);
      log('s7c saved again, still one project with its values:', same); if (!/"n":1/.test(same) || !/prod1\/repo/.test(same)) throw new Error(`saving the setup again changed the project: ${same}`);
      // s8 (live: the app menu's "Onboarding…" opened the old 4-step sheet) the menu entry opens the 3-step setup
      win.webContents.send('open-onboarding'); await until(`!!studio.builder || sheet.mode === 'onboarding'`); await wait(200);
      const menu = { sheet: await js(`sheet.mode ?? null`), names: await steps() };
      log('s8 app menu setup entry opens:', JSON.stringify(menu));
      if (menu.sheet || menu.names !== 'Connect Jira | Pick status & project folder | Review') throw new Error(`the app menu opens the old onboarding: ${JSON.stringify(menu)}`);
      await js(`(() => { studio.builder = null; renderStudio(); })()`);
    } catch (err) { log('FAILED', err.stack ?? err); await shot('failed').catch(() => {}); }
    app.quit();
  });
};
