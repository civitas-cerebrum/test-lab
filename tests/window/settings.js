// Driven by tests/window.js; fictional data only.
const fs = require('node:fs'); const path = require('node:path');
const spoil = (userdata) => { for (const f of ['notifications.json', path.join('achilles', 'settings.json')].map((x) => path.join(userdata, x))) { fs.writeFileSync(f, '{"ki'); fs.rmSync(`${f}.bak`, { force: true }); } };
module.exports = (win, app) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const until = async (code, ms = 30_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code); if (v) return v; await wait(120); } throw new Error(`timed out: ${code.slice(0, 80)}`); };
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  const check = (ok, msg) => { if (!ok) throw new Error(msg); };
  const text = (sel) => js(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, ' ') ?? ''`);
  win.webContents.once('did-finish-load', async () => {
    try {
      await wait(1500); await until(`!!studio.data`); await js(`document.querySelector('#gear').click()`); await until(`sheet.mode === 'settings' && !!document.querySelector('#sheet [data-group=jira]')`);
      // 17b4 the second start: the files were damaged while Test Lab was closed, with no good copy. Said, here and for auto-update, until the person chooses again
      if (process.env.TEST_LAB_SETTINGS_LOST) {
        await until(`!!document.querySelector('[data-notify-unsure]') && !!document.querySelector('[data-achilles-unsure]')`, 10000);
        const auto = () => js(`document.querySelector('[data-sheet=achilles-auto]').getAttribute('aria-pressed')`); const lost = [await text('[data-notify-unsure]'), await text('[data-achilles-unsure]'), await auto()]; log('17b4 lost choices:', JSON.stringify(lost)); await shot('17b4-lost-choices'); check(lost[2] === 'false', 'auto-update counts as on after its choice was lost');
        await js(`document.querySelector('[data-notify-kind=approval]').click()`); await until(`!document.querySelector('[data-notify-unsure]')`); await js(`document.querySelector('[data-notify-kind=approval]').click()`);
        await js(`document.querySelector('[data-sheet=achilles-auto]').click()`); await until(`!document.querySelector('[data-achilles-unsure]')`); check(await auto() === 'true', 'the new choice is not taken'); log('17b4 chosen again: nothing is said any more'); app.quit(); return;
      }
      await require('./ready.js').neverDone(js); const pid = await js(`studio.pid`);
      // 0 what the page covers cannot be reached with the keyboard; it can again when Settings is closed (17g)
      const under = () => js(`(() => { const had = document.activeElement; const b = [...document.querySelectorAll('#studio button, #studio input')].find((x) => x.getClientRects().length); b?.focus(); const on = !!b && document.activeElement === b; had?.focus?.(); return b ? on : null; })()`);
      const covered = await under(); log('0 a button under the page takes the keyboard:', covered); check(covered === false, `what Settings covers takes the keyboard: ${covered}`);
      // 1 Settings is a page under the header (the prototype's), not a modal: Jira, Project, Permissions, Notifications, Coordinator, App
      const page = JSON.parse(await js(`(() => { const s = document.querySelector('#sheet'); const r = s.getBoundingClientRect(); const top = document.querySelector('#top').getBoundingClientRect();
        return JSON.stringify({ left: Math.round(r.left), width: Math.round(r.width), under: Math.round(r.top - top.bottom), title: s.querySelector('h2')?.textContent, groups: [...s.querySelectorAll('section.sgroup > h3')].filter((h) => h.checkVisibility()).map((h) => h.textContent.trim()), text: s.innerText.replace(/\\s+/g, ' '), setupEntries: [...s.querySelectorAll('button, a')].filter((b) => b.offsetParent && /run setup|onboarding/i.test(b.textContent)).length,
          wraps: [...s.querySelectorAll('.kvrow > :first-child')].filter((l) => l.offsetParent && l.getBoundingClientRect().height > parseFloat(getComputedStyle(l).lineHeight) * 1.5).map((l) => l.textContent) }); })()`));
      log('1 Settings page:', JSON.stringify({ ...page, text: undefined })); await shot('1-settings');
      check(page.left === 0 && page.width >= 1000 && page.under >= -1 && page.title === 'Settings', `Settings is not a page under the header: ${JSON.stringify({ ...page, text: undefined })}`);
      check(JSON.stringify(page.groups) === JSON.stringify(['Permissions', 'Jira', 'Project', 'Notifications', 'Coordinator', 'App']), `Settings sections: ${page.groups}`);
      check(!/run onboarding|tabs on (its|the) board|This machine/.test(page.text) && page.setupEntries === 1, `old Settings text, or more than one setup entry: ${page.setupEntries} ${page.text.match(/run onboarding|tabs on (its|the) board|This machine/)?.[0]}`);
      check(!page.wraps.length, `labels wrap: ${page.wraps}`);
      // 2 Jira: the site and account, the pickup query in place (no "edit" first), saved filters and "+ filter"
      const jira = JSON.parse(await js(`JSON.stringify({ text: document.querySelector('#sheet [data-group=jira]').innerText.replace(/\\s+/g, ' '), query: !!document.querySelector('#sheet [data-group=jira] textarea.qjql'), add: !!document.querySelector('#sheet [data-group=jira] [data-sheet=q-add]'), signin: !!document.querySelector('#sheet [data-group=jira] [data-sheet=jira-connect]') })`));
      log('2 Jira:', JSON.stringify(jira));
      check(/shop\.atlassian\.net/.test(jira.text) && jira.query && jira.add && jira.signin, `the Jira section does not hold the site, query and filters: ${JSON.stringify(jira)}`);
      // 3 every select in Settings: the chevron 12px in, clear of the text, the buttons' height
      const sels = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('#sheet select')].filter((x) => x.getClientRects().length).map((x) => { const svg = x.closest('.sel')?.querySelector(':scope > svg'); const a = x.getBoundingClientRect(); const b = svg?.getBoundingClientRect(); const cs = getComputedStyle(x); const c = document.createElement('canvas').getContext('2d'); c.font = cs.font; const text = c.measureText(x.selectedOptions[0]?.text ?? '').width; return { chevron: !!svg, inset: b ? Math.round(a.right - b.right) : null, gap: b ? Math.round(b.left - (a.left + parseFloat(cs.paddingLeft) + text)) : null, h: Math.round(a.height) }; }))`));
      log('3 selects in Settings:', JSON.stringify(sels));
      if (!sels.length || sels.some((x) => !x.chevron || x.inset < 10 || x.gap < 4 || x.h < 26 || x.h > 32)) throw new Error(`a select in Settings crowds its chevron: ${JSON.stringify(sels)}`);
      const tiny = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('#sheet button, #sheet select, #sheet input[type=radio]')].filter((b) => b.offsetParent && !b.classList.contains('link-btn') && b.getBoundingClientRect().height < 28 && b.type !== 'radio').map((b) => b.textContent.trim() + ' ' + Math.round(b.getBoundingClientRect().height)))`));
      log('3b controls under 28px:', tiny.length ? tiny.join(', ') : 'none'); check(!tiny.length, `controls under 28px in Settings: ${tiny}`);
      const leak = await js(`document.documentElement.outerHTML.includes('hunter2-fixture') || document.documentElement.outerHTML.includes('stub-token')`); log('  secrets in page:', leak); check(!leak, 'a secret is in the page');
      // 4 the query: a project-less query warns, tests, saves
      const setQ = (v) => js(`(() => { const t = document.querySelector('textarea.qjql'); t.value = ${JSON.stringify(v)}; t.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-sheet=q-test][data-k=jql]').click(); })()`);
      await setQ('status = "Ready for QA"'); await until(`document.querySelector('.s-q .g.pass, .s-q .g.fail')`); await wait(150);
      const warn = await js(`/This query does not name a project/.test(document.querySelector('.s-q').innerText)`); log('4 no project in the query → warning:', warn); check(warn, 'no warning for a query without a project');
      await setQ('project = "SHOP" AND issuetype = "Story" AND status = "Ready for QA"'); await until(`!document.querySelector('[data-sheet=q-test][data-k=jql]').parentElement.innerText.includes('asking')`); await wait(200);
      log('  project query test:', await js(`document.querySelector('[data-sheet=q-test][data-k=jql]').parentElement.innerText.replace(/\\n/g, ' ')`));
      await shot('14-settings-inline');
      await js(`document.querySelector('[data-sheet=q-save]').click()`); await until(`/saved/i.test(document.querySelector('#sheet [data-group=jira]').innerText)`);
      const saved = await js(`(sheet.projects.find((p) => p.id === studio.pid) ?? {}).pickupJql ?? ''`); log('4 saved; the pickup query is:', saved); check(/issuetype = "Story"/.test(saved), `the query was not saved: ${saved}`);
      // 5 Project: the folder, the test environment name, and the move after posting (saved)
      const proj = JSON.parse(await js(`JSON.stringify({ text: document.querySelector('#sheet [data-group=project]').innerText.replace(/\\s+/g, ' '), env: !!document.querySelector('#sheet [data-sheet-env]'), move: [...(document.querySelector('#sheet [data-part="wf.onPass"]')?.options ?? [])].map((o) => o.value) })`));
      log('5 Project:', JSON.stringify(proj));
      check(/Project folder/.test(proj.text) && /repo/.test(proj.text) && proj.env && proj.move.includes(''), `the Project section: ${JSON.stringify(proj)}`);
      await until(`(document.querySelector('#sheet [data-part="wf.onPass"]')?.options.length ?? 0) > 2`);
      const to = await js(`[...document.querySelector('#sheet [data-part="wf.onPass"]').options].map((o) => o.value).find((v) => v && v !== 'Done' && v !== document.querySelector('#sheet [data-part="wf.onPass"]').value)`);
      await js(`(() => { const s = document.querySelector('#sheet [data-part="wf.onPass"]'); s.value = ${JSON.stringify(to)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await until(`(sheet.projects.find((p) => p.id === studio.pid)?.workflow.onPass ?? '') === ${JSON.stringify(to)}`);
      const never = JSON.parse(await js(`JSON.stringify([...document.querySelector('#sheet [data-part="wf.onPass"]').options].map((o) => o.value))`)); log('5b move after posting saved:', to, '| offered:', never.join(', '));
      check(!never.includes('Done'), 'a never-touch status is offered as the move after posting');
      const back = await js(`studio.status?.project?.workflow?.onPass ?? 'Tested'`);
      await js(`(() => { const s = document.querySelector('#sheet [data-part="wf.onPass"]'); s.value = 'Tested'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await until(`(sheet.projects.find((p) => p.id === studio.pid)?.workflow.onPass ?? '') === 'Tested'`); void back;
      // 6 Permissions: four switches, all off, each with its line (tests/window/permissions.js covers what they do)
      const perms = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('#sheet [data-group=permissions] .perm')].map((r) => [r.dataset.permRow, r.querySelector('button').getAttribute('aria-pressed'), r.querySelector('.dim').innerText.length > 20]))`)); log('6 permissions:', JSON.stringify(perms));
      check(JSON.stringify(perms) === JSON.stringify([['defects', 'false', true], ['comment', 'false', true], ['move', 'false', true], ['pr', 'false', true], ['routine', 'false', true]]), `the permissions of a project nobody changed: ${JSON.stringify(perms)}`);
      // 6b the GitHub token beside Jira's: saved, said, removed; and the issue type stays there when bugs go in the comment
      { const row = () => text('#sheet-github'); const had = await js(`!!sheet.projects.find((p) => p.id === studio.pid).githubSet`); const box = '#sheet [data-sheet-github-token]'; await js(`(() => { const x = document.querySelector('${box}'); x.focus(); x.value = 'made-up-token-123'; })()`); await js(`document.querySelector('[data-sheet=github-save]').click()`); await until(`/^saved$/.test(document.querySelector('#github-said')?.innerText ?? '')`);
        check(await js(`document.querySelector('${box}').value === '' && !document.querySelector('#sheet').innerHTML.includes('made-up-token-123') && !!document.querySelector('[data-sheet=github-remove]')`), 'the token stays on the page, or cannot be removed'); await js(`document.querySelector('#sheet-github').scrollIntoView({ block: 'center' })`); await shot('6b-github'); await js(`document.querySelector('[data-sheet=github-remove]').click()`); await until(`/^removed$/.test(document.querySelector('#github-said')?.innerText ?? '')`); log('6b GitHub token:', await row(), '| before:', had);
        const mode = `document.querySelector('#sheet [data-part="practices.defects.mode"]')`; const was = JSON.parse(await js(`JSON.stringify(sheet.projects.find((p) => p.id === studio.pid).practices.defects)`)); const pick = async (v) => { await js(`(() => { const s = ${mode}; s.value = '${v}'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await until(`sheet.projects.find((p) => p.id === studio.pid).practices.defects.mode === '${v}' && ${mode}.value === '${v}'`); };
        await pick('comment'); const kept = JSON.parse(await js(`JSON.stringify({ type: sheet.projects.find((p) => p.id === studio.pid).practices.defects.issueType, field: document.querySelector('#sheet [data-part="practices.defects.issueType"]')?.value ?? null })`)); log('6c bugs in the comment, the type:', JSON.stringify(kept)); check(kept.type && kept.field === kept.type, `the issue type is gone: ${JSON.stringify(kept)}`);
        // the red line that asks for a type goes once one is chosen
        { await js(`(() => { sheet.permNote = 'Jira has no "Bug" issue type in this project. Choose the type under Settings → Project.'; renderSheet(); })()`); const red = () => js(`/Choose the type under/.test(document.querySelector('#sheet [data-group=permissions]').innerText)`); check(await red(), 'the line is not drawn'); const T_ = `document.querySelector('#sheet [data-part="practices.defects.issueType"]')`; const other = await js(`[...${T_}.options].map((o) => o.value).find((v) => v && v !== ${T_}.value)`); await js(`(() => { const s = ${T_}; s.value = ${JSON.stringify(other)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await until(`sheet.projects.find((p) => p.id === studio.pid).practices.defects.issueType === ${JSON.stringify(other)}`); await wait(300); check(!(await red()), 'the red line stays after the type was chosen'); await js(`(() => { const s = ${T_}; s.value = ${JSON.stringify(kept.type)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await until(`sheet.projects.find((p) => p.id === studio.pid).practices.defects.issueType === ${JSON.stringify(kept.type)}`); } await pick(was.mode); }
      // 7 App: the version, and Achilles auto-update switched off and on again; Privacy: what leaves, run setup again
      const flip = async () => { const was = await js(`document.querySelector('#sheet [data-group=app] [aria-pressed]').getAttribute('aria-pressed')`); await js(`document.querySelector('#sheet [data-group=app] [aria-pressed]').click()`); await until(`document.querySelector('#sheet [data-group=app] [aria-pressed]')?.getAttribute('aria-pressed') !== ${JSON.stringify(was)}`); return js(`document.querySelector('#sheet [data-group=app] [aria-pressed]').getAttribute('aria-pressed')`); };
      const first = await flip(); const second = await flip();
      log('7 auto-update round trip:', first, '->', second);
      check(first !== second && ['true', 'false'].includes(first), `auto-update does not round-trip: ${first} ${second}`);
      // 7a the registry answers slowly, with a release made for other libraries: the switch is on at once, a press meanwhile asks nothing more, and the row says what was found
      { const real = globalThis.fetch; let asked = 0; let go; const gate = new Promise((r) => { go = r; }); globalThis.fetch = async (u, ...o) => { if (!String(u).startsWith('http://127.0.0.1:9/')) return real(u, ...o); asked += 1; await gate; return new Response(JSON.stringify({ name: '@civitas-cerebrum/achilles', version: '99.0.0', dependencies: { other: '1' }, dist: {} })); };
        try { const at = () => js(`document.querySelector('[data-sheet=achilles-auto]').getAttribute('aria-pressed')`); if (await at() === 'true') await flip(); await until(`!sheet.checking`); await flip(); check(await at() === 'true', 'the switch waits for the registry'); await until(`/checking for a newer one/.test(document.querySelector('[data-achilles-note]')?.innerText ?? '')`);
          await flip(); await flip(); check(await at() === 'true' && asked === 1, `the registry was asked ${asked} times`); go(); await until(`/Achilles 99.0.0 is out, but it needs a newer Test Lab/.test(document.querySelector('[data-achilles-note]')?.innerText ?? '')`); log('7a', await text('[data-achilles-note]'), '| asked', asked); await shot('7a-achilles'); } finally { go(); globalThis.fetch = real; } }
      await js(`document.querySelector('#sheet [data-sheet=leaves]').click()`); await wait(150);
      const leaves = await text('#sheet [data-group=app]'); log('7b privacy:', leaves.slice(0, 160)); check(/To Claude/.test(leaves) && /To Jira/.test(leaves) && /Stays here/.test(leaves), 'Settings → Privacy does not say what leaves this computer');
      // 7c the statuses arrive from Jira while someone types a token: the field keeps the text, the caret and the focus
      const typing = JSON.parse(await js(`(async () => { const f = document.querySelector('#sheet [data-sheet-jira-token]'); f.focus(); f.value = 'abc-typed'; f.setSelectionRange(3, 3);
        delete sheet.statuses; await loadStatuses(); const g = document.querySelector('#sheet [data-sheet-jira-token]');
        return JSON.stringify({ value: g.value, focused: document.activeElement === g, caret: g.selectionStart }); })()`));
      log('7c a redraw while typing the token:', JSON.stringify(typing));
      check(typing.value === 'abc-typed' && typing.focused && typing.caret === 3, `a redraw loses what is being typed: ${JSON.stringify(typing)}`);
      await js(`document.querySelector('#sheet [data-sheet-jira-token]').value = ''`);
      // 7d at 1100px: no label wraps, nothing is cut or wider than the page, the advanced fold opened too
      const [w0, h0] = win.getContentSize(); win.setContentSize(1100, 900);
      await until(`window.innerWidth === 1100`); await js(`window.dispatchEvent(new Event('resize'))`); await wait(200);
      await js(`document.querySelectorAll('#sheet details').forEach((d) => { d.open = true; })`); await wait(100);
      const narrow = JSON.parse(await js(`JSON.stringify((() => { const s = document.querySelector('#sheet'); const W = s.clientWidth;
        const wide = [...s.querySelectorAll('*')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().right > W + 1).map((e) => e.tagName + '.' + e.className + ' ' + (e.textContent || '').trim().slice(0, 30));
        const cut = [...s.querySelectorAll('button, .kvrow > :first-child, h3')].filter((e) => e.checkVisibility() && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim().slice(0, 30));
        const wraps = [...s.querySelectorAll('.kvrow > :first-child, button')].filter((l) => l.checkVisibility() && !l.closest('.sgroup-adv') && l.getBoundingClientRect().height > parseFloat(getComputedStyle(l).lineHeight) * 1.5 + 12).map((l) => l.textContent.trim());
        return { wide: wide.slice(0, 5), cut, wraps, hscroll: s.scrollWidth > s.clientWidth + 1 }; })())`));
      log('7d Settings at 1100:', JSON.stringify(narrow)); await shot('7d-settings-1100');
      check(!narrow.wide.length && !narrow.cut.length && !narrow.wraps.length && !narrow.hscroll, `Settings at 1100 is cut or wraps: ${JSON.stringify(narrow)}`);
      await js(`document.querySelectorAll('#sheet details').forEach((d) => { d.open = false; })`);
      // 7e the page, then the advanced fold: no retired board or onboarding words anywhere in it (textContent, folds included)
      const retired = await js(`(document.querySelector('#sheet').textContent.match(/run onboarding|tabs on (its|the) board|Onboarding/) ?? [''])[0]`);
      log('7e retired words in Settings (folds included):', retired || 'none'); check(!retired, `Settings still says "${retired}"`);
      win.setContentSize(w0, h0); await until(`window.innerWidth === ${w0}`); await js(`window.dispatchEvent(new Event('resize'))`);
      // 8 the gear (and Esc) leave Settings
      await js(`document.querySelector('#gear').click()`); await wait(200); check(!(await js(`sheet.mode`)), 'the gear does not close Settings');
      // Settings → Notifications: each kind switchable (on by default, kept), a test notification with what macOS did,
      // and the way to System Settings when it was refused
      await js('closeStudio()'); await js('openSettings()'); await until(`!!document.querySelector('#notify-settings [data-notify-kind]')`);
      const kinds = await js(`JSON.stringify([...document.querySelectorAll('[data-notify-kind]')].map((x) => [x.dataset.notifyKind, x.checked]))`);
      log('17 notification kinds:', kinds);
      if (!JSON.parse(kinds).every(([, on]) => on) || JSON.parse(kinds).length < 5) throw new Error('not every kind is on by default');
      await js(`document.querySelector('[data-notify-kind=post-failed]').click()`); await wait(400);
      const kept = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'notifications.json'), 'utf8')).kinds;
      log('17b switched off "post failed" → kept:', JSON.stringify(kept), '| still unchecked after redraw:', await js(`!document.querySelector('[data-notify-kind=post-failed]').checked`));
      if (kept['post-failed'] !== false || !(await js(`!document.querySelector('[data-notify-kind=post-failed]').checked`))) throw new Error('the switch was not kept');
      // 17b1 a press on the words of a line switches it, as one on its box does, with the mouse itself (a script's click has no place)
      { const K = '[data-notify-kind=post-failed]'; const press = async (what) => { await js(`document.querySelector('${K}').closest('label').scrollIntoView({ block: 'center' })`); await wait(700); const was = await js(`document.querySelector('${K}').checked`); const at = JSON.parse(await js(`(() => { const r = document.querySelector('${K}')${what === 'words' ? '.nextElementSibling' : ''}.getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.left + Math.min(20, r.width / 2)), y: Math.round(r.top + r.height / 2) }); })()`)); for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, ...at, button: 'left', clickCount: 1 }); await wait(600); const now = await js(`document.querySelector('${K}').checked`); const file = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'notifications.json'), 'utf8')).kinds['post-failed'] !== false; return [was, now, file]; };
        const said = { words: await press('words'), again: await press('words'), box: await press('box'), back: await press('box') }; log('17b1 pressed [before, after, kept]:', JSON.stringify(said)); for (const [n, [was, now, file]] of Object.entries(said)) if (now === was || file !== now) throw new Error(`a press on the line does not switch it (${n}): ${JSON.stringify(said)}`); }
      // 17b2 a switch that cannot be saved says so, and the box is as it is kept (a folder in the file's place: not writable on any system)
      { const f = path.join(app.getPath('userData'), 'notifications.json'); fs.renameSync(f, `${f}.away`); fs.mkdirSync(f); try { await js(`document.querySelector('[data-notify-kind=approval]').click()`); await until(`!!document.querySelector('[data-notify-failed]')`); } finally { fs.rmdirSync(f); fs.renameSync(`${f}.away`, f); }
        const said = await js(`document.querySelector('[data-notify-failed]').innerText`); const box = await js(`document.querySelector('[data-notify-kind=approval]').checked`); log('17b2 not saved:', said, '| ticked as kept:', box); if (!/^Not saved: ".+" is still on\. /.test(said) || !box) throw new Error('a switch that was not saved says nothing');
        await js(`document.querySelector('[data-notify-kind=approval]').click()`); await until(`!document.querySelector('[data-notify-failed]')`); await js(`document.querySelector('[data-notify-kind=approval]').click()`); await wait(300); }
      // 17b3 a file of choices that is damaged while Test Lab runs is put back as it was, its copy gone or not: nothing is lost, so nothing is said
      { spoil(app.getPath('userData')); await js(`(async () => { await loadAppInfo(); await loadNotify(); renderSheet(); })()`); const now = JSON.parse(await js(`JSON.stringify({ said: !!document.querySelector('[data-notify-unsure], [data-achilles-unsure]'), failed: document.querySelector('[data-notify-kind=post-failed]').checked, approval: document.querySelector('[data-notify-kind=approval]').checked })`));
        log('17b3 damaged while it runs:', JSON.stringify(now)); check(!now.said && !now.failed && now.approval, `choices damaged while Test Lab runs: ${JSON.stringify(now)}`); }
      const n0 = (global.testLabNotifications ?? []).length;
      await js(`document.querySelector('[data-sheet=notify-test]').click()`); await until(`/Sent/.test(document.querySelector('#notify-settings .n-status').innerText)`);
      log('17c test notification →', await js(`document.querySelector('#notify-settings .n-status').innerText`), '| sent:', (global.testLabNotifications ?? []).length - n0);
      process.env.TEST_LAB_NOTIFY_FAIL = 'Notifications are not allowed for this application';
      await js(`document.querySelector('[data-sheet=notify-test]').click()`); await until(`/refused/.test(document.querySelector('#notify-settings .n-status').innerText)`);
      delete process.env.TEST_LAB_NOTIFY_FAIL;
      const refusedText = await js(`document.querySelector('#notify-settings').innerText.replace(/\\s+/g, ' ')`);
      const OS = process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? 'Windows' : 'The system';
      log('17d refused →', refusedText.slice(refusedText.indexOf(`${OS} refused`)).slice(0, 220));
      // the way to System Settings is offered on a Mac; elsewhere the refusal is named for the system that refused it
      if (!refusedText.includes(`${OS} refused`) || (process.platform === 'darwin' && !/System Settings → Notifications/.test(refusedText)) || (process.platform === 'win32' && !/Settings → System → Notifications/.test(refusedText))) throw new Error('a refused notification is not explained');
      // laid out as read: each switch on its label's line, the status in full lines
      const lay = JSON.parse(await js(`JSON.stringify((() => { try {
        const rows = [...document.querySelectorAll('#notify-settings .n-kind')].map((l) => { const c = l.querySelector('input').getBoundingClientRect(); const t = l.querySelector('span').getBoundingClientRect(); return { same: c.top < t.bottom && t.top < c.bottom, gap: t.left - c.right }; });
        const st = document.querySelector('#notify-settings .n-status').getBoundingClientRect();
        return { rows, statusWidth: st.width, statusLines: Math.round(st.height / (parseFloat(getComputedStyle(document.querySelector('#notify-settings .n-status')).lineHeight) || 18)) };
      } catch (e) { return { error: String(e) }; } })())`));
      if (lay.error) throw new Error(lay.error);
      log('17f layout: switches on their label line:', lay.rows.every((r) => r.same && r.gap >= 0 && r.gap < 40), '| status', Math.round(lay.statusWidth), 'px,', lay.statusLines, 'lines');
      if (!lay.rows.every((r) => r.same && r.gap >= 0 && r.gap < 40) || lay.statusWidth < 400 || lay.statusLines > 3) throw new Error(`the notifications section is laid out badly: ${JSON.stringify(lay)}`);
      await js(`document.querySelector('[data-sheet=notify-system]').click()`); await wait(300);
      log('17e opens:', JSON.stringify(global.testLabOpened ?? []));
      if (!(global.testLabOpened ?? []).includes(process.platform === 'win32' ? 'ms-settings:notifications' : 'x-apple.systempreferences:com.apple.Notifications-Settings.extension')) throw new Error('the system\'s notification settings were not opened');
      fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, 'settings-notifications.png'), (await require('./capture')(win)).toPNG());
      // a notification's click brings what it is about to the front, over whatever was open (here Settings)
      if (!(await js('!!sheet.mode'))) throw new Error('Settings is not open before the click');
      const before = (global.testLabNotifications ?? []).length;
      global.testLabNotify({ kind: 'update', id: 'achilles:9.9.9-check', target: { screen: 'studio' }, title: 'Achilles was updated', body: 'Version 9.9.9.' });
      await wait(300); const upd = (global.testLabNotifications ?? []).slice(before).find((n) => /Achilles was updated/.test(n.title));
      if (!upd) throw new Error('the update notification was not sent');
      upd.emit('click'); await wait(500);
      const front = JSON.parse(await js(`JSON.stringify({ sheet: sheet.mode ?? null, studio: !!studio.open, chat: typeof chat !== 'undefined' && !!chat.open })`));
      log('17g update notification clicked with Settings open →', JSON.stringify(front));
      fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, 'settings-update-click.png'), (await require('./capture')(win)).toPNG());
      check(await under() === true, 'after Settings is closed the page does not take the keyboard');
      if (front.sheet || !front.studio || front.chat) throw new Error(`the click left something over its target: ${JSON.stringify(front)}`);
    } catch (err) { log('FAILED', err.stack ?? err); }
    app.quit();
  });
  const shot = async (name) => { try { fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `settings-${name}.png`), (await require('./capture')(win)).toPNG()); } catch { /* none */ } };
};
Object.assign(module.exports, { spoil });
