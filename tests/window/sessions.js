// Driven by tests/window.js; fictional data only. The Sessions page beside the coordinator's panel, against the
// stand-in claude (tests/fake-claude-tui.js), with real mouse and key events (tests/window/real.js): where the keyboard
// goes when a session's terminal opens, what its keys do, what is shown when the terminal ends, how the page lays out
// beside the docked panel, and that a secret Claude Code's state quotes shows nowhere.
// TEST_LAB_SESSIONS_CASE: all (the checks), quit (two terminals open, then quit; tests/window.js runs several at once).
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const R = require('./real.js')(win);
  const { wait, js, click, key, focusIs, size, rect } = R;
  const log = (...a) => console.log('[h]', ...a);
  const check = (ok, msg) => { if (!ok) log('FAILED', msg); return !!ok; };
  const until = async (fn, ms = 10000, what = 'condition') => { const t = Date.now(); while (Date.now() - t < ms) { const v = await (typeof fn === 'string' ? js(fn) : fn()); if (v) return v; await wait(120); } throw new Error(`timed out waiting for ${what}`); };
  const shot = async (name) => { try { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `${name}.png`), img.toPNG()); } catch { /* no screenshot */ } };
  const jobsDir = path.join(process.env.TEST_LAB_SESSIONS_HOME, '.claude', 'jobs');
  const calls = () => { try { return fs.readFileSync(process.env.TEST_LAB_CLAUDE_LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  const typed = () => { try { return fs.readFileSync(process.env.TEST_LAB_TUI_KEYS, 'utf8'); } catch { return ''; } };
  const jobOf = (k) => fs.readdirSync(jobsDir).map((id) => { try { return { id, ...JSON.parse(fs.readFileSync(path.join(jobsDir, id, 'state.json'), 'utf8')) }; } catch { return null; } }).filter((j) => j?.tester && String(j.name).startsWith(`${k} `)).sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt))).at(-1)?.id ?? null;
  const cdir = path.join(fs.realpathSync(process.env.TEST_LAB_WORKSPACE), '.testlab', 'coordination');
  const data = app.getPath('userData');
  let pid = null;
  const ticket = (k) => js(`window.lab.studio.status(${JSON.stringify(pid)}).then((s) => s.tickets.find((t) => t.key === ${JSON.stringify(k)}) ?? null)`);
  const setProject = (body) => js(`(async () => { const p = JSON.parse(JSON.stringify((await window.lab.studio.state()).projects[0])); ${body}; const r = await window.lab.studio.saveProject({ project: p }); await loadStudio(); return r.ok; })()`);
  const start = async (k) => { await js(`window.lab.studio.requeue(${JSON.stringify(pid)}, ${JSON.stringify(k)})`); await js(`window.lab.studio.poll(${JSON.stringify(pid)})`); const r = await js(`window.lab.studio.run(${JSON.stringify(pid)}, ${JSON.stringify(k)}, { again: true })`); if (!r.ok) throw new Error(`${k} did not start: ${r.error}`); };
  const stopAll = async () => { await js(`window.lab.studio.stop(${JSON.stringify(pid)})`); await until(async () => !(await js(`window.lab.studio.status(${JSON.stringify(pid)}).then((s) => !!s.active)`)), 10000, 'the run stopped'); };
  const state = () => js(`JSON.stringify({ view: studio.view, open: ss.open, help: !(document.getElementById('help-pop')?.hidden ?? true), sheet: !!document.querySelector('#sheet:not([hidden])'), chat: chat.open, attached: sterm.attached })`).then(JSON.parse);
  const attached = (ms = 10000, what = '') => until(`sterm.attached && !document.getElementById('session-console').hidden`, ms, `the session terminal ${what}`);
  const toList = async () => { await js(`showSessions()`); await until(`studio.view === 'sessions' && !ss.open && ss.loaded`, 8000, 'the Sessions list'); await wait(300); };
  const everywhere = (dir) => { const out = []; const walk = (d) => { for (const n of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, n.name); if (n.isDirectory()) walk(f); else out.push(f); } }; try { walk(dir); } catch { /* gone */ } return out; };
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    const which = process.env.TEST_LAB_SESSIONS_CASE;
    try {
      await until(`typeof studio !== 'undefined' && !!studio.data?.projects?.length && !!chat.health?.coordinator`, 20000, 'the project and a coordinator');
      pid = await js('studio.data.projects[0].id');
      if (which === 'quit') {
        // z quitting with a session's terminal and the coordinator's console both attached ends cleanly (the runner
        // fails this step when the app ends with anything but 0)
        await setProject(`p.notes = 'Team note. [fake:slow]'`); await start('SHOP-104');
        await until(async () => (await ticket('SHOP-104')).state === 'running' && jobOf('SHOP-104'), 15000, 'the run');
        await js(`openSessionOf(${JSON.stringify(pid)}, 'SHOP-104')`); await attached(15000);
        await js('openChat()'); await until('con.attached', 10000, 'the coordinator console');
        await wait(400 + 150 * Number(process.env.TEST_LAB_QUIT_N ?? 0));
        log(`z${process.env.TEST_LAB_QUIT_N} quit with two terminals attached:`, JSON.stringify(await js('({ session: sterm.attached, coordinator: con.attached })')));
        app.quit(); return;
      }
      await size(1480);
      // a1 the coordinator's files are in its folder before it is started, with where every ticket stands: it can
      // answer "how is it going" from its first minute, before any run
      {
        const first = await until(() => calls().find((c) => c.argv.includes('--bg') && !c.argv.includes('--settings')), 10000, 'the coordinator start');
        const sj = JSON.parse(fs.readFileSync(path.join(cdir, 'sessions.json'), 'utf8'));
        log('a1 at the coordinator\'s start its folder had:', first.loop.join(', ') || 'nothing', '| sessions.json:', sj.projects.length, 'project,', sj.projects[0]?.tickets.length, 'tickets, last event', sj.lastEvent);
        check(['sessions.json', 'wait-events.js', 'events', 'run-requests'].every((n) => first.loop.includes(n)), `the coordinator was started before its files were there: ${JSON.stringify(first.loop)}`);
        check(sj.projects.length === 1 && sj.projects[0].tickets.length > 0 && /sessions\.json first/.test(first.argv.at(-1)), 'sessions.json does not say where the tickets stand before the first run, or the prompt does not send status questions there');
      }
      // a2 the panel opens by itself once there is a coordinator, without taking the keyboard, as a column beside the
      // page: nothing of the page is under it
      {
        await until('chat.open', 12000, 'the panel open by default'); await wait(400);
        const foc = await focusIs();
        const lay = async (w) => { await size(w); return JSON.parse(await js(`JSON.stringify({ docked: document.body.classList.contains('docked'), chat: Math.round(document.getElementById('chat').getBoundingClientRect().left), page: Math.round(document.getElementById('studio').getBoundingClientRect().right), w: innerWidth })`)); };
        const l1480 = await lay(1480); await shot('sessions-panel-1480-board');
        log('a2 the panel by default:', JSON.stringify({ open: true, focus: foc, stored: await js(`localStorage.getItem('testlab.coordPanel')`) }), '| 1480:', JSON.stringify(l1480));
        await until('con.attached', 8000, 'the coordinator console'); const x = await rect('#chat [data-chat=close]');
        check(!!x?.hit && x.right <= 1480, `the panel's close button is cut off at 1480: ${JSON.stringify(x)}`);
        check(foc !== 'coordinator console' && l1480.docked && l1480.page <= l1480.chat + 1 && l1480.page >= 640, `at 1480 the panel covers the page or took the keyboard: ${JSON.stringify({ foc, l1480 })}`);
      }
      // b a secret quoted in what a waiting session asks (a command line with a password) is shown nowhere
      check(await setProject(`p.notes = 'Team note. [fake:quote]'; p.agent.autonomy = 'supervised'`), 'the project was not saved');
      await start('SHOP-104');
      await until(async () => (await ticket('SHOP-104')).state === 'needs-you', 20000, 'the run needs you');
      const jobA = jobOf('SHOP-104');
      // the secret is the one the stand-in found in the run's environment and quoted in what it asks
      const SECRET = /admin:(\S+) /.exec(JSON.parse(fs.readFileSync(path.join(jobsDir, jobA, 'state.json'), 'utf8')).needs ?? '')?.[1] ?? '';
      check(SECRET.length >= 8, `the stand-in did not quote a secret (the check would prove nothing): ${SECRET}`);
      await until(() => (global.testLabNotifications ?? []).some((n) => /SHOP-104 needs you/.test(n.title)), 10000, 'the notification');
      {
        const seen = {}; const dom = () => js(`document.documentElement.outerHTML.includes(${JSON.stringify(SECRET)})`);
        await js(`openProjectTicket(${JSON.stringify(pid)}, null)`); await wait(700); seen.board = await dom();
        await js(`openProjectTicket(${JSON.stringify(pid)}, 'SHOP-104')`); await until(`!!document.querySelector('#studio .s-req')`, 8000, 'the ticket\'s card'); seen.ticket = await dom();
        const card = await js(`document.querySelector('#studio .s-req').innerText.replace(/\\s+/g, ' ')`);
        await toList(); seen.list = await dom(); const row = await js(`document.querySelector('.ss-row[data-state="needs-you"]')?.innerText.replace(/\\s+/g, ' ') ?? ''`);
        await js(`document.querySelector('.ss-row[data-state="needs-you"]').click()`); await attached(); await wait(900); seen.session = await dom();
        seen.terminal = await js(`(() => { const b = sterm.term.buffer.active; let t = ''; for (let i = 0; i < b.length; i += 1) t += b.getLine(i)?.translateToString(true) + '\\n'; return t.includes(${JSON.stringify(SECRET)}); })()`);
        const notes = (global.testLabNotifications ?? []).map((n) => `${n.title} | ${n.body}`);
        seen.notification = notes.some((n) => n.includes(SECRET));
        const files = [...everywhere(cdir), ...everywhere(data)].filter((f) => { try { return fs.statSync(f).size < 5e6 && fs.readFileSync(f).includes(SECRET); } catch { return false; } }).map((f) => path.relative(f.startsWith(data) ? data : cdir, f));
        log('b a secret in what the session asks → shown:', JSON.stringify(seen), '| files with it:', files.join(', ') || 'none', '| card:', card.slice(0, 110), '| row:', row.slice(-70), '| notification:', notes.find((n) => /needs you/.test(n))?.slice(0, 110));
        check(!Object.values(seen).some(Boolean) && !files.length, `the secret is readable: ${JSON.stringify(seen)} ${files.join(', ')}`);
        check(/admin:••••••/.test(card) && /admin:••••••/.test(row) && notes.some((n) => /admin:••••••/.test(n)), 'what it asks is not shown masked on the card, the row and the notification');
        await shot('sessions-secret-masked');
      }
      // c opened by a row, by Enter, from the ticket and from a notification: the keyboard is the session's each time
      {
        const how = {};
        how.row = await focusIs(); // (opened above with a script click: the page had no focus to lose)
        await toList(); await click('.ss-row[data-state="needs-you"]'); await attached(); await wait(250); how.click = await focusIs();
        await toList(); await js(`(() => { ss.sel = ssSorted().findIndex((x) => x.key === 'SHOP-104' && x.live); renderStudio(); document.activeElement?.blur?.(); })()`); await key('Enter'); await attached(); await wait(250); how.enter = await focusIs();
        await js(`openProjectTicket(${JSON.stringify(pid)}, 'SHOP-104')`); await until(`!!document.querySelector('#studio .s-req [data-s=open-session]')`, 8000, 'the ticket\'s link'); await wait(300);
        await click('#studio .s-req [data-s=open-session]'); await attached(); await wait(250); how.ticket = await focusIs();
        await js(`openProjectTicket(${JSON.stringify(pid)}, null)`); await wait(400);
        global.testLabNotifications.filter((n) => /SHOP-104 needs you/.test(n.title)).at(-1).emit('click'); await until(`studio.view === 'sessions' && !!ss.open`, 8000, 'the session from the notification'); await attached(); await wait(250); how.notification = await focusIs();
        log('c the keyboard after opening a session by:', JSON.stringify(how));
        check(Object.values(how).every((x) => x === 'session terminal'), `a session's terminal did not take the keyboard: ${JSON.stringify(how)}`);
        // Esc is the session's, also with the coordinator's panel open; the panel stays
        const before = typed().length; await key('Escape'); await wait(500); const st = await state();
        log('c Esc in the terminal with the panel open →', JSON.stringify(st), '| reached the session:', typed().slice(before).includes('\x1b'));
        check(st.chat && st.open && typed().slice(before).includes('\x1b'), `Esc in a session's terminal closed the panel or left the session: ${JSON.stringify(st)}`);
        await shot('sessions-terminal-1480');
        // the layout beside the panel, at three widths: docked where both fit, and below that the list's first columns
        // and the back button stay in reach
        const lay = {};
        for (const w of [1280, 1000]) {
          await size(w); await wait(300);
          const back = await rect('[data-s=sessions-back]'); const m = JSON.parse(await js(`JSON.stringify({ docked: document.body.classList.contains('docked'), chat: Math.round(document.getElementById('chat').getBoundingClientRect().left), page: Math.round(document.getElementById('studio').getBoundingClientRect().right), term: Math.round(document.getElementById('session-console').getBoundingClientRect().right) })`));
          await shot(`sessions-terminal-${w}`);
          await toList(); const k = await rect('.ss-row[data-state="needs-you"] .k'); const co = await rect('.ss-row.co .k'); await shot(`sessions-list-${w}`);
          const x = await rect('#chat [data-chat=close]'); lay[w] = { ...m, back: back?.hit, row: k?.hit, coordinator: co?.hit, close: !!x?.hit && x.right <= w };
          await click('.ss-row[data-state="needs-you"] .k'); await attached(); await wait(200);
        }
        log('c beside the panel:', JSON.stringify(lay));
        check([1280, 1000].every((w) => lay[w].close), `the panel's own buttons are cut off: ${JSON.stringify(lay)}`);
        check(lay[1280].docked && lay[1280].page <= lay[1280].chat + 1 && lay[1280].term <= lay[1280].chat + 1 && lay[1280].back && lay[1280].row, `at 1280 the panel covers the page: ${JSON.stringify(lay[1280])}`);
        check(!lay[1000].docked && lay[1000].back && lay[1000].row && lay[1000].coordinator, `at 1000 the back button or the list's first columns are under the panel: ${JSON.stringify(lay[1000])}`);
        await size(1480);
        // the documented way back to the list from a live terminal
        const hint = await js(`document.querySelector('.ss-page.open').innerText`);
        await key(']', ['control']); await until(`studio.view === 'sessions' && !ss.open`, 5000, 'the list after Ctrl+]');
        await js('toggleHelp?.()'); await wait(200); const sheetText = await js(`document.getElementById('help-pop')?.innerText ?? ''`); await key('Escape'); await wait(200);
        log('c Ctrl+] left the terminal for the list | said in the session:', /Ctrl\+\] goes back to the list/.test(hint), '| in the shortcuts:', /Ctrl\+\]/.test(sheetText) && /Coordinator/.test(sheetText));
        check(/Ctrl\+\] goes back to the list/.test(hint) && /Ctrl\+\]/.test(sheetText) && /Coordinator/.test(sheetText) && !/\bconsole\b/.test(sheetText), 'the key that leaves a terminal is not shown in the session and the shortcuts');
        // marks: a failed test never shows the green tick, and a posted ticket's row says so
        { const marks = await js(`JSON.stringify(['pass', 'fail', 'blocked'].map((v) => ssMark({ state: 'finished', verdict: v })[0]))`); const posted = await js(`[...document.querySelectorAll('.ss-row[data-state=finished]')].map((r) => r.innerText.replace(/\\s+/g, ' ')).find((t) => /posted/.test(t)) ?? ''`);
          log('c marks of a finished session by verdict:', marks, '| a posted ticket\'s row:', posted.slice(-50));
          check(marks === JSON.stringify(['✓', '✗', '⊘']) && /finished · posted · verdict: pass/.test(posted), `a finished session's mark or a posted row is wrong: ${marks} ${posted}`); }
        // j / k reach the coordinator's row, and Enter opens its panel
        await js('closeChat()'); await js(`(() => { ss.sel = 0; renderStudio(); document.activeElement?.blur?.(); })()`); await key('k'); const sel = await js(`document.querySelector('.ss-row.sel')?.classList.contains('co')`); await key('Enter'); await wait(400);
        log('c k from the first session → the coordinator row selected:', sel, '| Enter opens the panel:', await js('chat.open'), '| stored:', await js(`localStorage.getItem('testlab.coordPanel')`));
        check(sel && await js('chat.open') && await js(`localStorage.getItem('testlab.coordPanel')`) === 'open', 'the coordinator\'s row is not reachable with the keyboard, or the panel\'s state is not remembered');
      }
      await stopAll();
      // d a session that keeps working: what is typed is the session's, a large paste arrives whole, and a terminal
      // that ends says why and is opened again by the person
      {
        check(await setProject(`p.notes = 'Team note. [fake:slow]'`), 'the project was not saved');
        await start('SHOP-104'); await until(async () => (await ticket('SHOP-104')).state === 'running' && jobOf('SHOP-104') && jobOf('SHOP-104') !== jobA, 15000, 'the second run');
        const job = jobOf('SHOP-104');
        await toList(); await click('.ss-row[data-state="working"]'); await attached(); await wait(300);
        let before = typed().length; await key('s'); await key('?', ['shift']); await key('c'); await key(','); await wait(600); const st = await state();
        log('d page shortcuts typed in the terminal (s ? c ,) →', JSON.stringify(st), '| reached the session:', JSON.stringify(typed().slice(before)));
        check(st.open && st.view === 'sessions' && !st.help && !st.sheet && st.chat && typed().slice(before) === 's?c,', `a page shortcut fired while the terminal had the keyboard: ${JSON.stringify(st)} ${JSON.stringify(typed().slice(before))}`);
        before = typed().length; await js(`sterm.term.paste('x'.repeat(120000))`);
        const got = await until(() => { const n = (typed().slice(before).match(/x/g) ?? []).length; return n >= 120000 ? n : null; }, 20000, 'the paste to arrive').catch(() => (typed().slice(before).match(/x/g) ?? []).length);
        log('d a paste of 120,000 characters → reached the session:', got);
        check(got === 120000, `a large paste did not arrive whole: ${got} of 120000`);
        // Ctrl-C ends the terminal (not the session): said, with one button to open it again
        await js('sterm.term.focus()'); await key('c', ['control']);
        await until(`!!document.getElementById('ss-closed')`, 8000, 'the closed terminal said');
        const closed = await js(`document.getElementById('ss-closed').innerText.replace(/\\s+/g, ' ')`); await wait(4500); // past the list's own refresh: it does not open again by itself
        const still = await js(`!!document.getElementById('ss-closed') && !sterm.attached`); await shot('sessions-terminal-closed');
        await click('[data-s=session-reattach]'); await attached(10000, 'opened again'); await wait(250); const foc = await focusIs();
        log('d Ctrl-C in the terminal →', closed, '| stays closed until asked:', still, '| opened again, keyboard:', foc, '| the session:', (await ticket('SHOP-104')).state);
        check(/The terminal closed\. The session itself goes on\./.test(closed) && /Open terminal again/.test(closed) && still && foc === 'session terminal' && (await ticket('SHOP-104')).state === 'running', `a closed terminal is not said and reopened: ${closed}`);
        // attaching fails: Claude Code's own line, and again the button
        await js(`sessionsClick({ dataset: { s: 'sessions-back' } })`); await wait(300); fs.writeFileSync(path.join(jobsDir, job, 'fail-attach'), '');
        await click('.ss-row[data-state="working"]'); await until(`!!document.getElementById('ss-closed')`, 8000, 'the failed attach said');
        const failed = await js(`document.getElementById('ss-closed').innerText.replace(/\\s+/g, ' ')`);
        fs.rmSync(path.join(jobsDir, job, 'fail-attach')); await click('[data-s=session-reattach]'); await attached(10000, 'after a failed attach'); await wait(200);
        const gone = await js(`!document.getElementById('ss-closed')`);
        log('d attach fails →', failed, '| after "Open terminal again":', gone ? 'the terminal, no stale line' : 'STALE');
        check(/could not attach to [a-f0-9]+: its socket is not answering/.test(failed) && gone, `a failed attach does not show Claude Code's line: ${failed}`);
        // stopped: nothing about a terminal is left beside "not running"
        await js('sterm.term.focus()'); await key('c', ['control']); await until(`!!document.getElementById('ss-closed')`, 8000, 'closed again');
        await stopAll(); await until(`!ssOf(ss.open)?.live`, 8000, 'the session shown as stopped'); await wait(400);
        const off = await js(`document.querySelector('.ss-page.open').innerText.replace(/\\s+/g, ' ')`);
        log('d stopped while "terminal closed" was shown →', off.slice(0, 160));
        check(/This session is not running/.test(off) && !/terminal closed|Open terminal again/i.test(off), 'a stale "terminal closed" is shown beside "not running"');
      }
      // e stopped at the spending limit: the ticket and the session say the reason and the amount
      {
        check(await setProject(`p.notes = 'Team note. [fake:spend]'; p.agent.budgetUsd = 5`), 'the project was not saved');
        await start('SHOP-104'); await until(async () => (await ticket('SHOP-104')).state === 'paused', 25000, 'the run stopped at its limit');
        await js(`openProjectTicket(${JSON.stringify(pid)}, 'SHOP-104')`); await until(`!!document.querySelector('#pin[data-pin=limit]')`, 8000, 'the limit card');
        const pin = await js(`document.getElementById('pin').innerText.replace(/\\s+/g, ' ')`); await shot('sessions-limit-ticket');
        await js(`openSessionOf(${JSON.stringify(pid)}, 'SHOP-104')`); await until(`!!document.getElementById('ss-why')`, 8000, 'the reason on the session');
        const why = await js(`document.getElementById('ss-why').innerText.replace(/\\s+/g, ' ')`); await shot('sessions-limit-session');
        log('e stopped at the limit → ticket:', pin.slice(0, 150), '| session:', why.slice(0, 120));
        check(/Stopped at a limit/.test(pin) && /Stopped at about \$\d+(\.\d+)? \(estimated\), over the \$5(\.00)? limit/.test(pin) && !/safe point/.test(pin), `the ticket does not say the limit and the amount: ${pin}`);
        check(/^Stopped at about \$\d+(\.\d+)? \(estimated\), over the \$5(\.00)? limit/.test(why), `the session does not say the limit and the amount: ${why}`);
        await js(`window.lab.studio.stop(${JSON.stringify(pid)}, 'SHOP-104')`); await wait(500);
      }
      // f talking to a finished session and asking it for a new verdict: the person stays in the session, is told that
      // the draft was replaced, and can bring the earlier one back on the ticket
      {
        check(await setProject(`p.notes = 'Team note.'; p.agent.budgetUsd = null`), 'the project was not saved');
        await start('SHOP-104');
        await until(async () => { const t = await ticket('SHOP-104'); const j = jobOf('SHOP-104'); if (t.state === 'needs-you' && j && !fs.existsSync(path.join(jobsDir, j, 'answer'))) fs.writeFileSync(path.join(jobsDir, j, 'answer'), '1'); return t.state === 'awaiting-approval'; }, 40000, 'a draft');
        const t1 = await ticket('SHOP-104'); const job = jobOf('SHOP-104');
        await js(`openSessionOf(${JSON.stringify(pid)}, 'SHOP-104')`); await until(`!!document.querySelector('[data-s=session-continue]')`, 8000, 'the finished session');
        const mark = await js(`document.querySelector('.ss-meta .g').textContent + ' ' + document.querySelector('.ss-meta b').textContent`); const id0 = await js('ss.open');
        await click('[data-s=session-continue]'); await attached(20000, 'of the reopened session'); await wait(300);
        await toList(); const glyph = await js(`document.querySelector('.ss-row[data-state=open] .g')?.textContent ?? ''`); await click('.ss-row[data-state=open]'); await attached(); await wait(300);
        await key('v'); // the stand-in writes a new verdict when asked with v
        await until(async () => (await ticket('SHOP-104')).draft?.sha !== t1.draft.sha && (await ticket('SHOP-104')).state === 'awaiting-approval', 20000, 'the new verdict'); await wait(900);
        const st = await state(); const said = await js(`document.getElementById('ss-replaced')?.innerText ?? ''`); await shot('sessions-draft-replaced');
        log('f a new verdict asked in a reopened session →', JSON.stringify({ stayed: st.open === id0, attached: st.attached, mark, glyph }), '|', said);
        check(st.open === id0 && st.attached && /the ticket's draft was replaced\. The earlier draft is kept/.test(said), `the person was moved out of the session, or is not told that the draft was replaced: ${JSON.stringify(st)} ${said}`);
        check(/^✓ finished$/.test(mark) && glyph === '◇', `a session open to talk to is not told apart from a working one: ${mark} / ${glyph}`);
        await js(`window.lab.sessions.stop(${JSON.stringify(id0)})`); await until(async () => !fs.readdirSync(jobsDir).some((id) => id === job && JSON.parse(fs.readFileSync(path.join(jobsDir, id, 'state.json'), 'utf8')).state !== 'stopped') || true, 3000);
        await js(`openProjectTicket(${JSON.stringify(pid)}, 'SHOP-104')`); await until(`!!document.getElementById('earlier-draft')`, 8000, 'the earlier draft on the ticket');
        const kept = await js(`document.getElementById('earlier-draft').innerText.replace(/\\s+/g, ' ')`); await shot('sessions-earlier-draft');
        await until(`!document.querySelector('[data-s=restore-draft]').disabled`, 8000, 'the way back'); await click('[data-s=restore-draft]');
        await until(async () => (await ticket('SHOP-104')).draft?.sha === t1.draft.sha, 8000, 'the earlier draft back');
        log('f on the ticket:', kept.slice(0, 130), '| brought back:', (await ticket('SHOP-104')).draft.sha === t1.draft.sha);
        check(/The draft was replaced by a new verdict from its session/.test(kept), `the ticket does not say that the draft was replaced: ${kept}`);
      }
      // g with no coordinator and its folder gone, a run that needs the owner is still written as an event: a
      // coordinator started later reads it
      {
        await js(`window.lab.loopControl('stop')`); await until(async () => (await js('window.lab.loopStatus()')).status === 'down' || (await js('window.lab.loopStatus()')).own?.status === 'down', 15000, 'the coordinator stopped');
        fs.rmSync(cdir, { recursive: true, force: true });
        await start('SHOP-104'); await until(async () => (await ticket('SHOP-104')).state === 'needs-you', 20000, 'the run needs you');
        const ev = await until(() => { try { return fs.readdirSync(path.join(cdir, 'events')).filter((x) => x.includes('needs-you-SHOP-104')); } catch { return null; } }, 10000, 'the event').catch(() => []);
        const sj = (() => { try { return JSON.parse(fs.readFileSync(path.join(cdir, 'sessions.json'), 'utf8')); } catch { return null; } })();
        log('g no coordinator, its folder removed → events:', ev.join(', ') || 'none', '| sessions.json:', sj ? `last event ${sj.lastEvent}` : 'missing');
        check(ev.length === 1 && sj?.lastEvent >= 1 && fs.existsSync(path.join(cdir, 'wait-events.js')), 'an event raised while no coordinator runs is lost');
        await stopAll();
      }
      check(!R.opened.length, `something was opened outside the window: ${JSON.stringify(R.opened)}`);
    } catch (err) { log('FAILED', err.message); }
    R.done(); app.quit();
  });
};
