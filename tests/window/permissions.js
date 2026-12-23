// Driven by tests/window.js; fictional data only. What Test Lab may do on its own, as the person sees it: Settings →
// Permissions, a run's draft with part of it done, "run setup again". The project comes from an earlier Test Lab that
// posted automatically (tests/window.js seeds it), so the upgrade is seen here too.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app, product) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const shot = async (name) => { await win.webContents.capturePage(); await wait(300); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `permissions-${name}.png`), (await win.webContents.capturePage()).toPNG()); };
  const click = (sel) => js(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const until = async (code, ms = 10_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code); if (v) return v; await wait(100); } throw new Error(`timed out: ${code.slice(0, 100)}`); };
  const check = (ok, msg) => { if (!ok) throw new Error(msg); };
  const text = (sel) => js(`(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
  const writes = async () => (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json();
  const key = async (k) => { win.webContents.focus(); for (const type of ['keyDown', ...(k === 'Space' ? ['char'] : []), 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: k === 'Space' && type === 'char' ? ' ' : k }); await wait(150); };
  const shown = () => js(`JSON.stringify(Object.fromEntries([...document.querySelectorAll('#sheet [data-sheet-perm][aria-pressed]')].map((b) => [b.dataset.sheetPerm, b.getAttribute('aria-pressed')])))`).then(JSON.parse);
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      const w0 = (await writes()).length;
      await wait(1500); await until(`!!studio.data?.projects?.length`); const pid = await js(`studio.pid`); const stored = () => { const p = product().projects.get(pid).workflow.permissions; return Object.fromEntries(['defects', 'comment', 'move', 'pr'].map((a) => [a, String(p[a])])); };
      // 1 the upgrade: all four off, told once, and nothing was sent by starting
      await js(`openSettings()`); await until(`!!document.querySelector('#sheet [data-group=permissions]')`); await js(`document.querySelector('#sheet [data-group=permissions]').scrollIntoView()`); await wait(200);
      const up = await shown(); await shot('1-upgraded'); log('1 after the upgrade:', JSON.stringify(up));
      check(Object.keys(up).length === 4 && Object.values(up).every((x) => x === 'false') && Object.values(stored()).every((x) => x === 'false'), 'the upgrade left a permission on'); check((await writes()).length === w0, 'starting after the upgrade sent something');
      { const ns = (global.testLabNotifications ?? []).filter((n) => /Automatic posting is off/.test(n.title)); check(ns.length === 1 && /Settings → Permissions/.test(ns[0].body), `the upgrade was not told once: ${JSON.stringify(ns)}`); log('1a told once:', ns[0].title, '-', ns[0].body); }
      { const nf = path.join(app.getPath('userData'), 'notifications.json'); check(JSON.parse(fs.readFileSync(nf, 'utf8')).kinds.approval === false, 'approvals were not muted'); fs.writeFileSync(nf, '{}'); } // from here on they are told again
      const lines = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('#sheet .perm')].map((r) => r.innerText.replace(/\\s+/g, ' ')))`)); log('1b', lines.join(' | ')); check(lines.length === 4 && /sends none/.test(lines[3]) && !/sends none/.test(lines[0]), 'the pull-request switch does not say that this project sends none');
      // 1c the team reports bugs in the comment: the switch says runs file none, and turning it on offers tickets
      check(/not filed as tickets/.test(lines[0]) && !(await js(`!!document.querySelector('[data-perm-tickets]')`)), `the bug switch hides that runs file none: ${lines[0]}`);
      const press = async (a) => { await click(`#perm-sheet-perm-${a}`); await until(`document.querySelector('#perm-sheet-perm-${a}').getAttribute('aria-pressed') === 'true'`); await wait(100); };
      await press('defects'); const offer = await text('[data-perm-tickets]'); await js(`document.querySelector('#sheet [data-group=permissions]').scrollIntoView()`); await shot('1c-in-the-comment'); log('1c switched on:', offer); check(/still go in the comment only/.test(offer) && /file them as tickets/.test(offer), `no offer to file tickets: ${offer}`);
      check(product().projects.get(pid).practices.defects.mode === 'comment', 'the switch changed the practice without the click');
      await click('#perm-sheet-perm-tickets'); await until(`!document.querySelector('[data-perm-tickets]')`); await wait(150); const d1 = product().projects.get(pid).practices.defects; await shot('1d-as-tickets'); const l1 = await text('[data-perm-row=defects]'); log('1d as tickets:', d1.mode, d1.issueType, '|', l1);
      check(d1.mode === 'subtask' && d1.issueType === 'Rework' && stored().defects === 'true' && /filed in Jira at once/.test(l1), 'the click did not make it file tickets');
      for (const a of ['comment', 'move', 'pr']) await press(a);
      // 2 by keyboard: Tab from switch to switch, Space presses; the focus stays on it, and it is saved for this project
      await js(`document.querySelector('#perm-sheet-perm-defects').focus()`); await key('Tab'); const next = await js(`document.activeElement.id`);
      await key('Space'); await until(`document.querySelector('#perm-sheet-perm-comment').getAttribute('aria-pressed') === 'false'`); await wait(200); const kept = await js(`document.activeElement.id`);
      log('2 Tab →', next, '| Space turned it off, focus on', kept, '| saved:', JSON.stringify(stored())); check(next === 'perm-sheet-perm-comment' && kept === next && stored().comment === 'false' && stored().defects === 'true', 'the switches do not work from the keyboard');
      await click('#perm-sheet-perm-move'); await until(`document.querySelector('#perm-sheet-perm-move').getAttribute('aria-pressed') === 'false'`); await click('#perm-sheet-perm-pr'); await until(`document.querySelector('#perm-sheet-perm-pr').getAttribute('aria-pressed') === 'false'`);
      await click('#sheet [data-sheet=leaves]'); await wait(150); const leaves = await text('#sheet .leaves'); check(/without asking what you allowed: create bug tickets\./.test(leaves), `Privacy does not follow the permissions: ${leaves}`); await shot('2-settings');
      await js(`closeSheet()`); await js(`openStudio()`); await until(`!!studio.status?.tickets?.length`);
      // 3 a failing run with only the bug switch on: the bugs are filed, the box says so and what waits, the comment has the keys
      const K = await js(`studio.status.tickets.find((t) => t.key === 'SHOP-102')?.key ?? studio.status.tickets[0].key`); const pipe = product().pipeline; const at = Date.now();
      pipe.requeue(pid, K); const r = await pipe.run(pid, K); check(r.ok, `the run did not start: ${JSON.stringify(r)}`);
      for (;;) { const s = pipe.status(pid); for (const q of s.active?.requests ?? []) pipe.answer(pid, q.id, { x: 'staging' }); const t = s.tickets.find((x) => x.key === K); if (['awaiting-approval', 'posted'].includes(t.state) && t.draft?.filed?.length) break; if (Date.now() - at > 20_000) throw new Error(`the run did not end with filed bugs: ${t.state} ${t.error}`); await wait(60); }
      await js(`(async () => { studio.sel = '${K}'; studio.pane = 'overview'; await loadStatus(); renderStudio(); })()`); await until(`!!document.querySelector('#pin [data-done]')`);
      const box = JSON.parse(await js(`JSON.stringify({ head: document.querySelector('#pin .pin-h').innerText, done: document.querySelector('#pin [data-done]').innerText.replace(/\\s+/g, ' '), hold: [...document.querySelectorAll('#pin [data-hold]')].map((x) => x.innerText), draft: document.querySelector('#pin [data-draft]').value, button: document.querySelector('#pin [data-s=approve]').textContent.trim() })`)); await shot('3-partly-done');
      const filed = (await writes()).slice(w0); log('3 the box:', JSON.stringify(box), '| Jira:', filed.map((x) => x.kind).join()); const keys = filed.filter((x) => x.kind === 'issue');
      check(keys.length === 2 && filed.length === 2, `not only the two bugs were sent: ${JSON.stringify(filed)}`); check(/Partly done/.test(box.head) && /Already done · 2/i.test(box.done) && /filed without approval: bug permission is on/.test(box.done), 'the box does not say what was done'); check(!/reported in the comment/.test(await text('#pin')), 'a filed bug is also listed as only in the comment'); check(/Bugs filed: SHOP-\d+ \(.*SHOP-\d+ \(/.test(box.draft), 'the waiting comment does not name the bugs'); check(box.button === 'Post comment, move to Rework', `the button: ${box.button}`);
      { const ns = (global.testLabNotifications ?? []).map((n) => n.title); log('3b notified:', ns.join(' / ')); check(ns.some((x) => new RegExp(`^${K}: filed SHOP-`).test(x)) && ns.some((x) => /the rest waits for your approval/.test(x)), `not notified: ${ns}`); }
      // the board's ticket page says the same
      const board = await js(`(async () => { const was = state.ticket; state.ticket = '${K}'; await refreshRunCtl('${K}'); const b = document.createElement('div'); b.innerHTML = verdictHtml(); state.ticket = was; state.runCtl = null; return b.textContent.replace(/\\s+/g, ' '); })()`); check(/Partly done: filed SHOP-\d+, filed SHOP-\d+\. The rest waits for you\./.test(board) && !/nothing is posted yet/.test(board), `the board: ${board}`);
      // 4 a switch turned on now sends nothing of it; Post sends the rest once; the record says which was which
      await js(`window.lab.studio.savePermission({ pid: '${pid}', action: 'comment', on: true })`); await wait(400); check((await writes()).length === w0 + 2, 'turning a switch on sent what was waiting');
      await click('#pin [data-s=approve]'); await until(`!!document.querySelector('#overlay [data-dlg=post]')`); await click('#overlay [data-dlg=post]'); await until(`!!document.querySelector('#pin[data-pin=posted]')`);
      const all = (await writes()).slice(w0); log('4 after Post:', all.map((x) => x.kind).join()); check(all.map((x) => x.kind).join() === 'issue,issue,comment,attachment,move', 'the rest was not sent once'); await js(`document.querySelector('#pin details.posted-fold').open = true`); await wait(150); const rec = await text('#pin'); await shot('4-posted'); log('4b record:', rec.slice(0, 260)); check(/some of it approved by you, some done without approval/.test(rec) && (rec.match(/filed without approval: bug permission is on/g) ?? []).length === 2, 'the record does not say what was done without approval');
      // 5 run setup again: the switches come prefilled; one changed there is saved with it, the others keep theirs
      await js(`openSettings()`); await until(`!!document.querySelector('#sheet [data-sheet=setup], #sheet [data-sheet=rerun]') || [...document.querySelectorAll('#sheet button')].some((b) => /run setup again/i.test(b.textContent))`);
      await js(`[...document.querySelectorAll('#sheet button')].find((b) => /run setup again/i.test(b.textContent)).click()`); await until(`!!studio.builder`); await until(`!!studio.builder.disc`);
      for (let i = 0; i < 4 && !(await js(`!!document.querySelector('#s-perms')`)); i++) { await click('[data-s=next]'); await wait(300); } await until(`!!document.querySelector('#s-perms')`);
      const pre = await js(`JSON.stringify([...document.querySelectorAll('#s-perms [data-perm]')].map((b) => b.getAttribute('aria-pressed')))`); check(pre === '["true","true","false","false"]', `the setup is not prefilled: ${pre}`);
      { const was = await js(`JSON.stringify(studio.builder.practices.defects)`); await js(`studio.builder.practices.defects.mode = 'comment'; renderStudio()`); check(/still go in the comment only/.test(await text('#s-perms')), 'the setup does not say that runs file none'); await js(`document.querySelector('#s-perms').scrollIntoView()`); await shot('5a-setup-in-the-comment'); await click('#perm-perm-tickets'); await wait(150); const is = await js(`JSON.stringify(studio.builder.practices.defects)`); check(is === was && !(await js(`!!document.querySelector('[data-perm-tickets]')`)), `the setup's click: ${is}`); }
      await js(`document.querySelector('#perm-perm-comment').focus()`); await key('Space'); await wait(150); check((await js(`document.activeElement.id + document.activeElement.getAttribute('aria-pressed')`)) === 'perm-perm-commentfalse', 'the setup switch does not work from the keyboard'); await js(`document.querySelector('#s-perms').scrollIntoView()`); await shot('5-setup');
      await click('[data-s=next]'); await until(`!!document.querySelector('[data-perms]')`); const say = await js(`[...document.querySelectorAll('[data-perms]')].map((l) => l.innerText).join(' | ')`); await shot('5b-review'); log('5 setup again, prefilled:', pre, '| review:', say);
      check(/Without asking you: create bug tickets\. .*Only after you approve: post comments on tickets, move tickets and comment on pull requests\./.test(say), 'the review does not follow the switches'); const was = product().projects.get(pid).workflow.permissions.since.defects;
      await click('[data-s=create]'); await until(`!studio.builder`, 15_000); log('5b saved:', JSON.stringify(stored())); check(JSON.stringify(stored()) === JSON.stringify({ defects: 'true', comment: 'false', move: 'false', pr: 'false' }) && product().projects.get(pid).workflow.permissions.since.defects === was, 'the setup did not keep the permissions');
      // 6 the same with bugs nobody confirmed: nothing is filed; the draft's row, the Bugs tab and the notification say why
      { const p = product().projects.get(pid); check(product().projects.save({ ...p, notes: '[fake:fail]' }).ok, 'the project was not saved'); const J = pipe.status(pid).tickets.find((t) => t.key !== K && t.state !== 'posted').key; /* from the record: the window is still reading it after the setup */ const n = (await writes()).length; const t0 = Date.now();
        pipe.requeue(pid, J); const q = await pipe.run(pid, J); check(q.ok, `the second run did not start: ${JSON.stringify(q)}`);
        for (;;) { const s = pipe.status(pid); for (const y of s.active?.requests ?? []) pipe.answer(pid, y.id, { x: 'staging' }); if (s.tickets.find((x) => x.key === J).state === 'awaiting-approval') break; if (Date.now() - t0 > 20_000) throw new Error('the second run did not end'); await wait(60); } await wait(300);
        await js(`(async () => { await openStudio(); studio.sel = '${J}'; studio.pane = 'overview'; await loadStatus(); renderStudio(); })()`); await until(`document.querySelectorAll('#pin .s-defect').length === 2`);
        const rows = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('#pin .s-defect')].map((x) => /No independent confirmation is recorded for this bug/.test(x.innerText)))`)); const top = await text('#pin [data-hold]'); await shot('6-held');
        await click('#studio [data-tab=bugs]'); await until(`!!document.querySelector('[data-bug-hold]')`); const tab = await js(`document.querySelectorAll('[data-bug-hold]').length`); await shot('6b-bugs-tab');
        const note = (global.testLabNotifications ?? []).filter((x) => x.title.startsWith(`${J}:`)).at(-1); log('6 held:', JSON.stringify(rows), '| top:', top, '| Bugs tab:', tab, '| notified:', note?.title, '-', note?.body);
        check((await writes()).length === n && rows.every(Boolean) && tab === 2 && /waits for you: No independent confirmation/.test(top) && /No independent confirmation/.test(note?.body ?? ''), 'a bug nobody confirmed was filed, or nothing says why it waits'); }
    } catch (err) { log('FAILED', err.stack ?? err); await shot('failed').catch(() => {}); }
    app.quit();
  });
};
