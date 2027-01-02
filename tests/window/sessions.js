// Driven by tests/window.js; fictional data only. The Sessions page beside the coordinator's panel, against the
// stand-in claude (tests/fake-claude-tui.js), with real mouse and key events (tests/window/real.js): where the keyboard
// goes when a session's terminal opens, what its keys do, what is shown when the terminal ends, how the page lays out
// beside the docked panel, and that a secret Claude Code's state quotes shows nowhere.
// TEST_LAB_SESSIONS_CASE: all (the checks), quit (two terminals open, then quit; tests/window.js runs several at once),
// panel (tests/window/sessions-panel.js), pictures (the website's pictures, tests/window/pictures.js; only by name).
const fs = require('node:fs'); const path = require('node:path'); const { watch, nameOf } = require('../still-there');
module.exports = (win, app) => {
  const R = require('./real.js')(win, { input: 'events' });
  const { wait, js, click, key, focusIs, size, rect } = R;
  const log = (...a) => console.log('[h]', ...a);
  const check = (ok, msg) => { if (!ok) log('FAILED', msg); return !!ok; };
  const until = async (fn, ms = 10000, what = 'condition') => { const t = Date.now(); while (Date.now() - t < ms) { const v = await (typeof fn === 'string' ? js(fn) : fn()); if (v) return v; await wait(120); } throw new Error(`timed out waiting for ${what}`); };
  const shot = async (name) => { try { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `${name}.png`), img.toPNG()); } catch { /* no screenshot */ } };
  const jobsDir = path.join(process.env.TEST_LAB_SESSIONS_HOME, '.claude', 'jobs');
  const calls = () => { try { return fs.readFileSync(process.env.TEST_LAB_CLAUDE_LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  let typedError = null; const typed = () => { try { return fs.readFileSync(process.env.TEST_LAB_TUI_KEYS, 'utf8'); } catch (err) { if (err.code !== 'ENOENT') typedError = err.message; return ''; } };
  const jobOf = (k) => fs.readdirSync(jobsDir).map((id) => { try { return { id, ...JSON.parse(fs.readFileSync(path.join(jobsDir, id, 'state.json'), 'utf8')) }; } catch { return null; } }).filter((j) => j?.tester && String(j.name).startsWith(`${k} `)).sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt))).at(-1)?.id ?? null;
  const cdir = path.join(fs.realpathSync(process.env.TEST_LAB_WORKSPACE), '.testlab', 'coordination');
  const data = app.getPath('userData');
  let pid = null;
  const ticket = (k) => js(`window.lab.studio.status(${JSON.stringify(pid)}).then((s) => s.tickets.find((t) => t.key === ${JSON.stringify(k)}) ?? null)`);
  const setProject = (body) => js(`(async () => { const p = JSON.parse(JSON.stringify((await window.lab.studio.state()).projects[0])); ${body}; const r = await window.lab.studio.saveProject({ project: p }); await loadStudio(); return r.ok; })()`);
  const start = async (k) => { await js(`window.lab.studio.requeue(${JSON.stringify(pid)}, ${JSON.stringify(k)})`); await js(`window.lab.studio.poll(${JSON.stringify(pid)})`); const r = await js(`window.lab.studio.run(${JSON.stringify(pid)}, ${JSON.stringify(k)}, { again: true })`); if (!r.ok) throw new Error(`${k} did not start: ${r.error}`); };
  const stopAll = async () => { await js(`window.lab.studio.stop(${JSON.stringify(pid)})`); await until(async () => !(await js(`window.lab.studio.status(${JSON.stringify(pid)}).then((s) => !!s.active)`)), 10000, 'the run stopped'); };
  const state = () => js(`JSON.stringify({ view: studio.view, open: ss.open, help: !(document.getElementById('help-pop')?.hidden ?? true), sheet: !!document.querySelector('#sheet:not([hidden])'), chat: chat.open, attached: sterm.attached })`).then(JSON.parse);
  // (when the terminal does not come, the failure says what the page knew: a note, a closed terminal's line, the row)
  const attached = (ms = 10000, what = '') => until(`sterm.attached && !document.getElementById('session-console').hidden`, ms, `the session terminal ${what}`).catch(async (err) => { throw new Error(`${err.message} | page: ${await js(`JSON.stringify({ view: studio.view, open: ss.open, row: ss.open ? (({ state, live, talk, why }) => ({ state, live, talk, why }))(ssOf(ss.open) ?? {}) : null, note: ss.note, busy: ss.busy, closed: ss.closed, key: sterm.key, opening: sterm.opening, live: ss.list.filter((x) => x.live).map((x) => x.id) })`).catch(() => 'not readable')}`); });
  const toList = async () => { await js(`showSessions()`); await until(`studio.view === 'sessions' && !ss.open && ss.loaded`, 8000, 'the Sessions list'); await wait(300); };
  const everywhere = (dir) => { const out = []; const walk = (d) => { for (const n of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, n.name); if (n.isDirectory()) walk(f); else out.push(f); } }; try { walk(dir); } catch { /* gone */ } return out; };
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  const which = process.env.TEST_LAB_SESSIONS_CASE;
  // every terminal opened in this launch, from its start on (the coordinator's opens by itself, sometimes before the case
  // begins): none may be left when the app goes, whoever opened it
  const spawned = which === 'quit' ? watch() : null; const alive = () => spawned.left();
  if (spawned) { const lib = require('node-pty'); const spawn = lib.spawn; lib.spawn = (...a) => { const p = spawn(...a); spawned.add(p.pid); return p; }; }
  win.webContents.once('did-finish-load', async () => {
    try {
      await until(`typeof studio !== 'undefined' && !!studio.data?.projects?.length && !!chat.health?.coordinator`, 20000, 'the project and a coordinator');
      pid = await js('studio.data.projects[0].id');
      if (which === 'quit') {
        // z quitting with a session's terminal and the coordinator's console both attached ends cleanly (the runner
        // fails this step when the app ends with anything but 0)
        // (the studio step left a run whose session is not here: it has its place until two lists do not show it)
        await until(async () => !(await js(`window.lab.studio.status(${JSON.stringify(pid)}).then((s) => !!s.active)`)), 20000, 'the run of the step before to be over');
        await setProject(`p.notes = 'Team note. [fake:slow]'`); await start('SHOP-104');
        await until(async () => (await ticket('SHOP-104')).state === 'running' && jobOf('SHOP-104'), 15000, 'the run');
        // the third and the fourth: a session that prints without a break and is slow to end. The fourth leaves it first,
        // and the app must go on answering (before Windows 11 24H2 both froze the app, src/closepty.js)
        if (['3', '4'].includes(process.env.TEST_LAB_QUIT_N)) fs.writeFileSync(path.join(jobsDir, jobOf('SHOP-104'), 'flood'), '');
        app.on('quit', () => { const left = alive(); const n = spawned.all.length; const other = spawned.givenAway().map((p) => `${p} (now ${nameOf(p)})`); log(left.length ? `FAILED the app goes and ${left.length} of ${n} terminals are left: ${left.map((p) => `${p} ${nameOf(p)}`).join(', ')}` : `z${process.env.TEST_LAB_QUIT_N} terminals left when the app goes: none of`, n, other.length ? `| numbers of ended ones that another program has: ${other.join(', ')}` : ''); });
        await js(`openSessionOf(${JSON.stringify(pid)}, 'SHOP-104')`); await attached(15000);
        if (process.env.TEST_LAB_QUIT_N === '4') { await wait(1500); let held = 0; let last = Date.now(); const clock = setInterval(() => { held = Math.max(held, Date.now() - last); last = Date.now(); }, 20); await toList(); await wait(6000); clearInterval(clock); log('z4 left a session that keeps printing: the app was held for at most', held, 'ms'); check(held < 2500, `leaving a session held the app for ${held} ms`); await js(`openSessionOf(${JSON.stringify(pid)}, 'SHOP-104')`); await attached(15000); }
        await js('openChat()'); await until('con.attached', 10000, 'the coordinator console');
        await wait(400 + 150 * Number(process.env.TEST_LAB_QUIT_N ?? 0));
        log(`z${process.env.TEST_LAB_QUIT_N} quit with two terminals attached:`, JSON.stringify(await js('({ session: sterm.attached, coordinator: con.attached })')));
        // (the second: the session opened twice at once keeps one terminal, and both kinds are being opened when it quits)
        if (process.env.TEST_LAB_QUIT_N === '2') { const had = alive().length; await js(`(async () => { const o = () => window.lab.sessions.open(sterm.key, { cols: 80, rows: 24 }); await Promise.all([o(), o()]); })()`); await until(() => alive().length === had, 8000, 'the first of the two to close').catch(() => {}); // (closing has up to some four seconds, src/closepty.js)
          log('z2 opened twice at once, terminals alive:', alive().length); check(alive().length === had, `the session opened twice at once: ${alive().length} terminals live instead of ${had}`);
          await js(`(() => { window.lab.sessions.open(sterm.key, { cols: 80, rows: 24 }); window.lab.consoleOpen({ cols: 80, rows: 24 }); })()`); }
        // (the first of them quits in the middle of a paste: what was cut is put down, to be said at the next opening)
        if (process.env.TEST_LAB_QUIT_N === '1') { const key = await js('sterm.key'); await js(`window.lab.sessions.input(sterm.key, 'a'.repeat(3000000))`); await wait(40);
          app.on('quit', () => { let cut = null; try { cut = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'pastes-cut.json'), 'utf8')); } catch { /* none */ } const ok = Array.isArray(cut) && cut.length === 1 && cut[0].key === key && cut[0].left > 0 && cut[0].left < 3000000; log(ok ? 'z1 the paste cut by the quit is put down:' : 'FAILED a quit in the middle of a paste puts nothing down:', JSON.stringify(cut)); }); }
        // what this quit does, step by step, in a file (what is printed may not get out of a process that hangs); a count
        // that stops means the app's own thread is stuck, one that goes on that the app waits for something
        { const at = process.env.TEST_LAB_QUIT_TRACE; const t0 = Date.now(); const say = (x) => { try { fs.appendFileSync(at, `${Date.now() - t0} ms ${x}\n`); } catch { /* no file */ } };
          global.testLabQuitSays = say; let n = 0; setInterval(() => { n += 1; if (n < 5 || n % 15 === 0) say(`still answering after ${n} s`); }, 1000);
          win.on('closed', () => say('the window is closed')); for (const e of ['will-quit', 'quit']) app.on(e, () => say(e)); process.on('exit', (c) => say(`the process exits with ${c}`)); say('asked to quit'); }
        app.quit(); return;
      }
      // not a check: the website's pictures, made from the app as it is (tests/window/pictures.js)
      if (which === 'pictures') { await require('./pictures.js')({ R: { ...R, win }, log, until, jobsDir, jobOf, ticket, setProject, start, attached, toList, pid }); R.done(); app.quit(); return; }
      if (which === 'panel') { await require('./sessions-panel.js')({ R, log, check, until, shot, jobsDir, calls, typed, jobOf, ticket, setProject, start, stopAll, state, attached, toList, pid, win }); check(!R.opened.length, `something was opened outside the window: ${JSON.stringify(R.opened)}`); R.done(); app.quit(); return; }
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
        // (the coordinator not listed at that moment: the panel comes at the next look, not never)
        const again = await js(`(async () => { closeChat({ remember: false }); chat.byDefault = false; const real = openChat; openChat = async () => false; await panelByDefault(); openChat = real; const shut = chat.open; await panelByDefault(); return [shut, chat.open]; })()`); check(!again[0] && again[1], `the panel is not opened by default after a first try that failed: ${again}`); await wait(300);
        const l1480 = await lay(1480); await shot('sessions-panel-1480-board');
        log('a2 the panel by default:', JSON.stringify({ open: true, focus: foc, stored: await js(`localStorage.getItem('testlab.coordPanel')`) }), '| 1480:', JSON.stringify(l1480));
        await until('con.attached', 8000, 'the coordinator console'); const x = await rect('#chat [data-chat=close]');
        check(!!x?.hit && x.right <= 1480, `the panel's close button is cut off at 1480: ${JSON.stringify(x)}`);
        check(foc !== 'coordinator console' && l1480.docked && l1480.page <= l1480.chat + 1 && l1480.page >= 640, `at 1480 the panel covers the page or took the keyboard: ${JSON.stringify({ foc, l1480 })}`);
      }
      // a3 the panel's width is the person's: dragged with the mouse, it is kept (and the page follows it)
      {
        const e = await rect('#chat .c-edge'); check(e?.hit, `the panel's edge cannot be grabbed: ${e?.topIs}`); const w0 = await js(`Math.round(document.getElementById('chat').getBoundingClientRect().width)`);
        await R.focusOn(); const top = await js(`(() => { const t = document.elementFromPoint(${e.x}, 400); return t?.className + ' in #' + t?.closest('[id]')?.id; })()`);
        win.webContents.sendInputEvent({ type: 'mouseMove', x: e.x, y: 400 }); await wait(40); win.webContents.sendInputEvent({ type: 'mouseDown', x: e.x, y: 400, button: 'left', clickCount: 1 }); await wait(60);
        for (const dx of [20, 40, 60]) { win.webContents.sendInputEvent({ type: 'mouseMove', x: e.x + dx, y: 400, button: 'left', modifiers: ['leftButtonDown'] }); await wait(40); }
        win.webContents.sendInputEvent({ type: 'mouseUp', x: e.x + 60, y: 400, button: 'left', clickCount: 1 }); await wait(250);
        await js('renderChat()'); await wait(200);
        const m = JSON.parse(await js(`JSON.stringify({ w: Math.round(document.getElementById('chat').getBoundingClientRect().width), kept: sizes.widthDock, stored: Object.values(localStorage).some((v) => /"widthDock":\\d+/.test(v)), page: Math.round(document.getElementById('studio').getBoundingClientRect().right), chat: Math.round(document.getElementById('chat').getBoundingClientRect().left) })`));
        log('a3 the panel dragged 60 px narrower:', w0, '→', JSON.stringify(m), '| under the pointer:', top, e.x);
        check(m.w === w0 - 60 && m.kept === m.w && m.stored && m.page <= m.chat + 1, `the panel's width is not kept, or the page does not follow it: ${w0} → ${JSON.stringify(m)}`);
        await js(`(() => { delete sizes.widthDock; saveSizes(); renderChat(); })()`); await wait(200);
      }
      // b a secret quoted in what a waiting session asks (a command line with a password) is shown nowhere
      check(await setProject(`p.notes = 'Team note. [fake:quote]'; p.agent.autonomy = 'supervised'`), 'the project was not saved');
      await start('SHOP-104');
      await until(async () => (await ticket('SHOP-104')).state === 'needs-you', 20000, 'the run needs you');
      const jobA = jobOf('SHOP-104');
      // the secret is the one the stand-in found in the run's environment and quoted in what it asks
      const SECRET = /admin:(\S+) /.exec(JSON.parse(fs.readFileSync(path.join(jobsDir, jobA, 'state.json'), 'utf8')).needs ?? '')?.[1] ?? '';
      check(['hunter2-fixture', 'bs-window-secret'].includes(SECRET), `the stand-in did not quote a stored secret of the project (the check would prove nothing): ${SECRET}`);
      { const f = path.join(data, 'projects', pid, 'sessions', path.basename((await ticket('SHOP-104')).runs.at(-1).id), 'phones.json'); const c = JSON.parse(fs.readFileSync(f, 'utf8')); check(Object.keys(c).every((k) => ['dir', 'holder', 'ticket', 'repo', 'env', 'auto', 'phone', 'adb', 'graceMs', 'held', 'over'].includes(k)), `phones.json keeps more than who the run is: ${Object.keys(c)}`); }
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
        // and the same line in what the coordinator's own session asks: its panel, the header, the status the tray reads
        const cj = await js('chat.health.coordinator.job'); const cf = path.join(jobsDir, cj, 'state.json'); const was = fs.readFileSync(cf, 'utf8');
        fs.writeFileSync(cf, JSON.stringify({ ...JSON.parse(was), state: 'blocked', needs: `approve Bash: curl -u admin:${SECRET} https://staging.example.test/seed` }));
        const own = await until(async () => { await js('refreshHealth()'); const h = await js('window.lab.loopStatus()'); return /curl -u admin/.test(JSON.stringify(h)) ? h : null; }, 15000, 'the coordinator\'s ask').catch(() => null);
        await js('renderChat(); renderStatus?.()'); await wait(400);
        const asks = await js(`document.querySelector('#chat .c-needs')?.innerText ?? ''`); const inDom = await js(`document.documentElement.outerHTML.includes(${JSON.stringify(SECRET)})`);
        log('b the same in what the coordinator asks → status has it:', JSON.stringify(own ?? {}).includes(SECRET), '| DOM:', inDom, '| panel:', asks.slice(0, 100));
        check(own && !JSON.stringify(own).includes(SECRET) && !inDom && /admin:••••••/.test(JSON.stringify(own)), `the coordinator's own ask shows the secret: ${asks}`);
        fs.writeFileSync(cf, was); await until(async () => { await js('refreshHealth()'); return !/curl -u admin/.test(JSON.stringify(await js('window.lab.loopStatus()'))); }, 15000, 'the coordinator\'s ask gone').catch(() => {}); await js('renderChat()');
      }
      // c opened by a row, by Enter, from the ticket and from a notification: the keyboard is the session's each time
      {
        const how = {};
        how.row = await focusIs(); // (opened above with a script click: the page had no focus to lose)
        await toList(); await click('.ss-row[data-state="needs-you"]'); await attached(); await wait(250); how.click = await focusIs();
        await toList(); await js(`(() => { ss.sel = ssSorted().find((x) => x.key === 'SHOP-104' && x.live)?.id; renderStudio(); document.activeElement?.blur?.(); })()`); await key('Enter'); await attached(); await wait(250); how.enter = await focusIs();
        await js(`openProjectTicket(${JSON.stringify(pid)}, 'SHOP-104')`); await until(`!!document.querySelector('#studio .s-req [data-s=open-session]')`, 8000, 'the ticket\'s link'); await wait(300);
        await click('#studio .s-req [data-s=open-session]'); await attached(); await wait(250); how.ticket = await focusIs();
        await js(`openProjectTicket(${JSON.stringify(pid)}, null)`); await wait(400);
        global.testLabNotifications.filter((n) => /SHOP-104 needs you/.test(n.title)).at(-1).emit('click'); await until(`studio.view === 'sessions' && !!ss.open`, 8000, 'the session from the notification'); await attached(); await wait(250); how.notification = await focusIs();
        log('c the keyboard after opening a session by:', JSON.stringify(how));
        check(Object.values(how).every((x) => x === 'session terminal'), `a session's terminal did not take the keyboard: ${JSON.stringify(how)}`);
        // Esc is the session's, also with the coordinator's panel open; the panel stays
        const before = typed().length; await key('Escape'); await until(async () => typed().slice(before).includes('\x1b'), 10000, 'Esc in the session').catch(() => {}); await wait(300); const st = await state();
        log('c Esc in the terminal with the panel open →', JSON.stringify(st), '| reached the session:', typed().slice(before).includes('\x1b'));
        check(st.chat && st.open && typed().slice(before).includes('\x1b'), `Esc in a session's terminal closed the panel or left the session: ${JSON.stringify(st)}`);
        await shot('sessions-terminal-1480');
        // beside a docked panel Esc is the page's own: back from a session whose terminal does not have the keyboard,
        // out of a dialog, out of the search box; the panel stays open and is not remembered as closed
        {
          const esc = {};
          await js('document.activeElement?.blur?.()'); await key('Escape'); await wait(400); esc.session = await state();
          await click('.ss-row[data-state="needs-you"]'); await attached(); await click('[data-s=session-stop]'); await until(`!!document.querySelector('#overlay .dialog')`, 5000, 'the stop question');
          const dlgFocus = await js(`document.activeElement?.dataset?.dlg ?? null`); await key('Escape'); await wait(400); esc.dialog = { ...(await state()), dialog: await js(`!!document.querySelector('#overlay .dialog')`), live: await js('!!ssOf(ss.open)?.live') };
          // while Claude Code is still stopping it, its button says so and cannot be pressed again
          { const b = JSON.parse(await js(`(async () => { const btn = () => { const x = document.querySelector('#studio [data-s=session-stop]'); return [x?.textContent, !!x?.disabled]; }; const was = btn(); if (ss.busy instanceof Set) ss.busy.add(ss.open); else ss.busy = ss.open; renderStudio(); const now = btn(); if (ss.busy instanceof Set) ss.busy.delete(ss.open); else ss.busy = null; renderStudio(); return JSON.stringify([was, now, btn()]); })()`)); log('c a slow stop of a session:', JSON.stringify(b)); if (JSON.stringify(b) !== JSON.stringify([['Stop', false], ['stopping…', true], ['Stop', false]])) throw new Error(`a session that is being stopped does not say so: ${JSON.stringify(b)}`); }
          await js(`openProjectTicket(${JSON.stringify(pid)}, null)`); await wait(400); await click('#s-find'); await key('Escape'); await wait(300); esc.search = await state();
          const stored = await js(`localStorage.getItem('testlab.coordPanel')`);
          log('c Esc beside the docked panel →', JSON.stringify({ session: [esc.session.open, esc.session.chat], dialog: [esc.dialog.dialog, esc.dialog.live, esc.dialog.chat, dlgFocus], search: esc.search.chat, stored }));
          check(esc.session.open === null && esc.session.chat && !esc.dialog.dialog && esc.dialog.live && esc.dialog.chat && dlgFocus === 'no' && esc.search.chat && stored !== 'closed', `Esc beside a docked panel closed it, or did not do the page's own: ${JSON.stringify(esc)}`);
          // the ticket page beside the panel: nothing runs under it, its button is in reach
          const tp = {};
          for (const w of [1480, 1280]) {
            await size(w); await js(`openProjectTicket(${JSON.stringify(pid)}, 'SHOP-104')`); await until(`!!document.querySelector('#studio .s-req [data-s=open-session]')`, 8000, 'the ticket page'); await wait(300);
            const b = await rect('#studio .s-req [data-s=open-session]'); await shot(`sessions-ticket-${w}`);
            tp[w] = { ...JSON.parse(await js(`JSON.stringify({ docked: document.body.classList.contains('docked'), chat: Math.round(document.getElementById('chat').getBoundingClientRect().left), over: [...document.querySelectorAll('#studio *')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > document.getElementById('chat').getBoundingClientRect().left + 1 && getComputedStyle(e).position !== 'fixed').length })`)), button: !!b?.hit };
          }
          log('c the ticket page beside the panel:', JSON.stringify(tp));
          check([1480, 1280].every((w) => tp[w].docked && tp[w].over === 0 && tp[w].button), `the ticket page runs under the panel: ${JSON.stringify(tp)}`);
          await size(1480); await js(`openSessionOf(${JSON.stringify(pid)}, 'SHOP-104')`); await attached(); await wait(200);
        }
        // the layout beside the panel, at three widths: docked where both fit, and below that the list's first columns
        // and the back button stay in reach
        const lay = {};
        for (const w of [1280, 1000]) {
          await size(w); await wait(300);
          const back = await rect('[data-s=sessions-back]'); const m = JSON.parse(await js(`JSON.stringify({ docked: document.body.classList.contains('docked'), chat: Math.round(document.getElementById('chat').getBoundingClientRect().left), page: Math.round(document.getElementById('studio').getBoundingClientRect().right), term: Math.round(document.getElementById('session-console').getBoundingClientRect().right) })`));
          await shot(`sessions-terminal-${w}`);
          // (the panel's close button is measured here: below 1200 the panel lies over the page and gives way when the
          // person goes back to the list)
          const x = await rect('#chat [data-chat=close]');
          await toList(); const k = await rect('.ss-row[data-state="needs-you"] .k'); const co = await rect('.ss-row.co .k'); await shot(`sessions-list-${w}`);
          lay[w] = { ...m, back: back?.hit, row: k?.hit, coordinator: co?.hit, close: !!x?.hit && x.right <= w };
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
          check(marks === JSON.stringify(['✓', '✗', '⊘']) && /finished · verdict: pass · posted/.test(posted), `a finished session's mark or a posted row is wrong: ${marks} ${posted}`); }
        // the row of a finished session in a small window: its verdict can be read, and what is cut off is in a tip
        { const [w0, h0] = win.getSize(); const open = await js('chat.open'); if (open) await js('closeChat({ remember: false })'); win.setSize(900, 560); await until(`Math.abs(innerWidth - ${win.getContentSize()[0]}) <= 1`, 5000, 'the small window');
          const rows = JSON.parse(await js(`(() => { const was = ss.list; ss.list = ['pass', 'fail', 'blocked'].map((verdict, i) => ({ ...was[0], id: 'run:x:SHOP-90' + i, key: 'SHOP-90' + i, summary: 'A title that is long enough to be cut off in every window there is, whatever its width '.repeat(3), state: 'finished', live: false, unstopped: false, latest: true, ticketState: 'awaiting-approval', verdict })); renderStudio();
            const out = ss.list.map((s) => { const row = document.querySelector('.ss-row[data-key="' + s.id + '"]'); const w = row.querySelector('.w'); const at = w.textContent.indexOf('verdict: ' + s.verdict); const r = document.createRange(); let n = 0; const walk = document.createTreeWalker(w, NodeFilter.SHOW_TEXT); let t; while ((t = walk.nextNode())) { const i = t.data.indexOf('verdict: ' + s.verdict); if (i >= 0) { r.setStart(t, i); r.setEnd(t, i + ('verdict: ' + s.verdict).length); n = r.getBoundingClientRect().right; } }
              return { at, seen: n > 0 && n <= w.getBoundingClientRect().right + 1, tips: [...row.querySelectorAll('.t, .st, .w')].every((c) => c.title.trim() === c.textContent.trim()), text: w.title }; }); ss.list = was; renderStudio(); return JSON.stringify(out); })()`)); await shot('sessions-verdict-900'); win.setSize(w0, h0); await until(`Math.abs(innerWidth - ${win.getContentSize()[0]}) <= 1`, 5000, 'the window as it was'); if (open) { await js('openChat({ quiet: true })'); await until('chat.open', 8000, 'the panel again'); }
          log('c a finished row at 900 px →', JSON.stringify(rows)); check(rows.every((r) => r.seen && r.tips), `the verdict of a finished session is cut off in its row, or has no tip: ${JSON.stringify(rows)}`); }
        // the chosen row is a session, not a place: when the list is sorted again it stays chosen, and Enter opens it
        { const r = JSON.parse(await js(`(() => { const rows = ssSorted(); if (rows.length < 2) return JSON.stringify({ rows: rows.length }); document.activeElement?.blur?.(); ss.sel = rows[0].id; renderStudio(); const list = ss.list; const chosen = rows[0].id; const last = rows.at(-1);
            ss.list = list.map((x) => (x.id === chosen ? { ...x, state: 'stopped', startedAt: '2020-01-01T00:00:00Z' } : x.id === last.id ? { ...x, state: 'needs-you', startedAt: new Date().toISOString() } : x)); renderStudio();
            const first = ssSorted()[0].id; const marked = document.querySelector('.ss-row.sel')?.dataset.key ?? null; const real = sessionsClick; let opened = null; sessionsClick = (b) => { opened = b.dataset.key; return Promise.resolve(true); }; try { sessionsKey({ key: 'Enter', target: document.body }); } finally { sessionsClick = real; }
            ss.list = list; renderStudio(); return JSON.stringify({ rows: rows.length, moved: first !== chosen, marked: marked === chosen, opened: opened === chosen }); })()`));
          log('c the list is sorted again while a row is chosen:', JSON.stringify(r)); check(r.rows > 1 && r.moved && r.marked && r.opened, `the choice went to another session: ${JSON.stringify(r)}`); }
        // j / k reach the coordinator's row, and Enter opens its panel
        await js('closeChat()'); await js(`(() => { ss.sel = null; renderStudio(); document.activeElement?.blur?.(); })()`); await key('k'); const sel = await js(`document.querySelector('.ss-row.sel')?.classList.contains('co')`); await key('Enter'); await wait(400);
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
        // where it is every two seconds, said when it does not arrive: taken from the window, not written yet, read by the session
        const trail = []; const p0 = Date.now(); const watch = setInterval(() => { const t = global.testLabTerminals?.()[0]; trail.push(`${((Date.now() - p0) / 1000).toFixed(0)}s ${t ? `${t.taken}/${t.waiting}/${t.socket}` : 'no terminal'}/${typed().length - before}`); }, 2000);
        const got = await until(() => { const n = (typed().slice(before).match(/x/g) ?? []).length; return n >= 120000 ? n : null; }, 20000, 'the paste to arrive').catch(() => (typed().slice(before).match(/x/g) ?? []).length);
        clearInterval(watch); if (got !== 120000) log('d the paste, taken/waiting/in the pipe/read:', trail.join(' | '), '| reading failed:', typedError);
        log('d a paste of 120,000 characters → reached the session:', got);
        check(got === 120000, `a large paste did not arrive whole: ${got} of 120000`);
        // Ctrl-C ends the terminal (not the session): said, with one button to open it again
        await js('sterm.term.focus()'); await key('c', ['control']);
        await until(`!!document.getElementById('ss-closed')`, 8000, 'the closed terminal said'); await wait(300);
        check(await js(`document.activeElement?.dataset?.s === 'session-reattach'`), `after the terminal closed the keyboard is not on "Open terminal again": ${await focusIs()}`);
        check(!(await js(`document.querySelector('.ss-page').innerText`)).includes('What you type goes to this session'), 'it says that typing goes to the session, with no terminal to type in');
        const closed = await js(`document.getElementById('ss-closed').innerText.replace(/\\s+/g, ' ')`); await wait(4500); // past the list's own refresh: it does not open again by itself
        const still = await js(`!!document.getElementById('ss-closed') && !sterm.attached`); await shot('sessions-terminal-closed');
        await click('[data-s=session-reattach]'); await attached(10000, 'opened again'); await wait(250); const foc = await focusIs();
        log('d Ctrl-C in the terminal →', closed, '| stays closed until asked:', still, '| opened again, keyboard:', foc, '| the session:', (await ticket('SHOP-104')).state);
        check(/The terminal closed\. The session itself goes on\./.test(closed) && /Open terminal again/.test(closed) && still && foc === 'session terminal' && (await ticket('SHOP-104')).state === 'running', `a closed terminal is not said and reopened: ${closed}`);
        // the same in the coordinator's terminal beside it: a button leads back, with the keyboard
        await until('chat.open && con.attached', 10000, "the coordinator's terminal"); await js('con.term.focus()'); await key('c', ['control']); await until('!con.attached', 8000, 'the coordinator\'s terminal left'); await wait(500);
        await js('refreshCo().then(renderChat)'); await wait(700); // (news of a file draws the panel anew: the terminal stays closed until it is asked for)
        const left = await js(`document.querySelector('#chat-console .bar')?.innerText.replace(/\\s+/g, ' ') ?? ''`); const way = await js(`!!document.querySelector('#chat-console [data-chat=attach]')`); await shot('sessions-coordinator-left'); check(way, `after Ctrl-C in the coordinator's terminal nothing leads back: ${left}`);
        if (way) { await click('#chat-console [data-chat=attach]'); await until('con.attached', 8000, 'the coordinator attached again'); await wait(300); const kb = await js(`!!document.activeElement?.closest('#chat-console')`); log("d Ctrl-C in the coordinator's terminal →", left, '| opened again, keyboard in it:', kb); check(kb && !(await js(`!!document.querySelector('#chat-console [data-chat=attach]')`)), 'the keyboard is not in the terminal opened again, or the button stays'); }
        // the session of a ticket is not one to make the coordinator
        { const j = jobOf('SHOP-104'); const offered = JSON.parse(await js(`window.lab.coordinatorSessions().then(JSON.stringify)`)); const r = JSON.parse(await js(`window.lab.coordinatorAttach(${JSON.stringify(j)}).then(JSON.stringify)`)); log('d offered as the coordinator:', offered.map((x) => x.name).join(', '), "| the ticket's own session:", JSON.stringify(r)); check(j && offered.length && !offered.some((x) => x.job === j) && r.ok === false, "a ticket's session is offered, or taken, as the coordinator"); }
        // attaching fails: Claude Code's own line, and again the button
        await js(`sessionsClick({ dataset: { s: 'sessions-back' } })`); await wait(300); fs.writeFileSync(path.join(jobsDir, job, 'fail-attach'), '');
        await click('.ss-row[data-state="working"]'); await until(`!!document.getElementById('ss-closed')`, 8000, 'the failed attach said');
        const failed = await js(`document.getElementById('ss-closed').innerText.replace(/\\s+/g, ' ')`);
        fs.rmSync(path.join(jobsDir, job, 'fail-attach')); await click('[data-s=session-reattach]'); await attached(10000, 'after a failed attach'); await wait(200);
        const gone = await js(`!document.getElementById('ss-closed')`);
        log('d attach fails →', failed, '| after "Open terminal again":', gone ? 'the terminal, no stale line' : 'STALE');
        check(/could not attach to [a-f0-9]+: its socket is not answering/.test(failed) && gone, `a failed attach does not show Claude Code's line: ${failed}`);
        // Claude Code gives no list of its sessions: that is said, not that the session is gone, and not as Claude Code's own words
        { const list = path.join(process.env.TEST_LAB_SESSIONS_HOME, 'fail-list'); await js(`sessionsClick({ dataset: { s: 'sessions-back' } })`); await wait(300); fs.writeFileSync(list, ''); await click('.ss-row[data-state="working"]'); await until(`!!document.getElementById('ss-closed')`, 8000, 'the missing list said'); const none = await js(`document.getElementById('ss-closed').innerText.replace(/\\s+/g, ' ')`);
          fs.rmSync(list, { force: true }); await click('[data-s=session-reattach]'); await attached(10000, 'after the list came again'); await wait(200); log('d no list →', none); check(/did not give its list of sessions/.test(none) && !/no longer lists|last line|itself goes on/.test(none), `a list that could not be read is told as: ${none}`); }
        // Claude Code takes seconds to list its sessions: until a terminal is there nothing says that typing goes to the session, and no
        // letter is a shortcut of the page (s, the first of "yes" to be one, led back to the list). Then it goes there, also from beside it
        { const slow = path.join(process.env.TEST_LAB_SESSIONS_HOME, 'slow-list'); const say = async (t) => { for (const ch of t) { if (ch !== ' ') { await key(ch); continue; } for (const [type, keyCode] of [['keyDown', 'Space'], ['char', ' '], ['keyUp', 'Space']]) win.webContents.sendInputEvent({ type, keyCode }); await wait(60); } await wait(150); }; const seen = async () => { const s = await state(); return JSON.stringify([s.view, !!s.open, s.help, s.sheet, s.chat]); };
          await js(`closeChat({ remember: false })`); await js(`openProjectTicket(${JSON.stringify(pid)}, null)`); await wait(400); fs.writeFileSync(slow, '3000'); await js('void openChat()'); await until('chat.open && con.opening', 15000, 'the panel to open'); const was = await seen(); const panel = await js(`document.getElementById('c-keys').textContent`); await say('s?,'); const now = await seen(); const early = await js('con.opening');
          await until('con.attached', 15000, "the coordinator's terminal"); await wait(300); const then = await js(`[document.getElementById('c-keys').textContent, !!document.activeElement?.closest('#chat-console')]`); log('d the panel while its terminal opens →', panel.slice(0, 70), '| typed s ? , :', was, now, early, '| there:', JSON.stringify(then).slice(0, 80));
          check(/^The terminal is opening: wait/.test(panel) && early && was === now && !/opening/.test(then[0]) && then[1], `while the coordinator's terminal opens a letter is a shortcut, or nothing says to wait: ${JSON.stringify([panel, was, now, early, then])}`);
          // asked for, and a ticket clicked before the terminal is there: the keyboard stays with the person
          await js(`closeChat({ remember: false })`); await until('!con.attached && !con.opening', 15000, 'the panel to close'); await js('void openChat()'); await until('chat.open && con.opening', 15000, 'the panel to open again'); await click('#studio .s-ticket[data-key="SHOP-104"]'); const still = await js('con.opening'); await until('con.attached', 15000, "the coordinator's terminal"); await wait(400); const kept = await focusIs(); log('d a ticket clicked while the panel opens → the keyboard:', kept, still); check(still && kept !== 'coordinator console', `the coordinator's terminal took the keyboard from where the person was: ${kept} ${still}`);
          fs.rmSync(slow); await toList(); fs.writeFileSync(slow, '9000'); /* (longer than the page waits before it is drawn again) */ await click('.ss-row[data-state="working"]'); await until(`!!document.querySelector('.ss-page.open')`, 30000, 'its page'); const before = typed().length; const a = await seen(); const text = await js(`document.querySelector('.ss-page').innerText`); await shot('sessions-opening'); await say('yes ?,c'); const b = await seen(); const soon = await js('!sterm.attached');
          await attached(30000, 'after a slow list'); fs.rmSync(slow); await wait(700); const lost = typed().slice(before); const hint = await js(`document.querySelector('.ss-page').innerText`);
          log('d the page of a session before its terminal is there → typed "yes ?,c":', a, b, soon, '| it says to wait:', /wait with typing/.test(text)); check(soon && a === b && /wait with typing until it is there/.test(text) && !/What you type goes to this session/.test(text) && /What you type goes to this session/.test(hint) && !lost, `before its terminal is there the page invites to type, or a letter is a shortcut: ${JSON.stringify([soon, a, b, lost])} ${text.slice(0, 300)}`);
          await click('.ss-bar .who'); const beside = await focusIs(); const at = typed().length; await say('s?c, y'); await wait(500); const got = typed().slice(at); const c = await seen(); log('d typed with the keyboard beside the terminal (', beside, ') →', JSON.stringify(got), c); check(beside !== 'session terminal' && got === 's?c, y' && c === b, `typed beside the terminal: ${JSON.stringify(got)} ${b} ${c}`); }
        // stopped: nothing about a terminal is left beside "not running"; a "Stop?" left open meanwhile gives no error
        await js('sterm.term.focus()'); await key('c', ['control']); await until(`!!document.getElementById('ss-closed')`, 8000, 'closed again');
        await js(`void sessionsClick({ dataset: { s: 'session-stop', key: ss.open } })`); await until(`!!document.querySelector('#overlay [data-dlg=yes]')`, 5000, 'the question');
        await stopAll(); await until(`!ssOf(ss.open)?.live`, 8000, 'the session shown as stopped'); await click('#overlay [data-dlg=yes]'); await until(`!document.querySelector('#overlay .dialog') && !ss.busy.size`, 5000, 'the question gone'); await wait(400);
        const late = await js(`ss.note`); log('d "Stop" pressed after it had ended →', late); check(!late, `a stop with nothing left to stop is told as: ${late}`);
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
        const row = await js(`document.querySelector('#studio .s-ticket[data-key="SHOP-104"]')?.innerText.replace(/\\s+/g, ' ')`); check(/reached its limit/.test(row) && !/safe point/.test(row), `the list says a run at its limit was paused: ${row}`);
        await js(`openSessionOf(${JSON.stringify(pid)}, 'SHOP-104')`); await until(`!!document.getElementById('ss-why')`, 8000, 'the reason on the session');
        const why = await js(`document.getElementById('ss-why').innerText.replace(/\\s+/g, ' ')`); await shot('sessions-limit-session');
        log('e stopped at the limit → ticket:', pin.slice(0, 150), '| session:', why.slice(0, 120));
        check(/Reached its limit/.test(pin) && /Stopped at about \$\d+(\.\d+)? \(estimated\), over the \$5(\.00)? limit/.test(pin) && !/safe point/.test(pin), `the ticket does not say the limit and the amount: ${pin}`);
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
        { const leave = (sel) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.focus?.(); e.dispatchEvent(new KeyboardEvent('keydown', { key: ']', code: 'BracketRight', ctrlKey: true, bubbles: true, cancelable: true })); })()`); // the key that leaves a live session leaves a finished one too
          for (const from of ['body', '[data-s=session-continue]']) { await leave(from); await until(`!ss.open && !!document.querySelector('.ss-row')`, 5000, `Ctrl+] on a finished session (from ${from}) to go back to the list`); await js(`openSessionOf(${JSON.stringify(pid)}, 'SHOP-104')`); await until(`!!document.querySelector('[data-s=session-continue]')`, 8000, 'the finished session again'); } log('f Ctrl+] leaves a finished session'); }
        const costNow = async () => Number(/\$(\d+\.\d+)/.exec(await js(`document.querySelector('.ss-meta')?.innerText ?? ''`))?.[1] ?? 0); const cost0 = await costNow(); check(cost0 > 0, 'the finished session shows no cost');
        const mark = await js(`document.querySelector('.ss-meta .g').textContent + ' ' + document.querySelector('.ss-meta b').textContent`); const id0 = await js('ss.open');
        // (the list is read again while Claude Code is still reopening the session, as a status event can make it: the
        // page must wait for the session, not show a terminal that "closed")
        // (pressed with a real double click, as a hand in a hurry does: the session is continued once, and the keyboard
        // is the session's when its terminal is up, not the page's)
        { const r = JSON.parse(await js(`(() => { const b = document.querySelector('[data-s=session-continue]').getBoundingClientRect(); return JSON.stringify({ x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }); })()`)); const wc = win.webContents; const resumes = () => calls().filter((c) => c.argv.includes('--resume')).length; const n0 = resumes();
          wc.sendInputEvent({ type: 'mouseMove', ...r }); for (const clickCount of [1, 2]) { wc.sendInputEvent({ type: 'mouseDown', ...r, button: 'left', clickCount }); wc.sendInputEvent({ type: 'mouseUp', ...r, button: 'left', clickCount }); await wait(90); }
          await js('refreshSessions()'); await js('refreshSessions()'); await attached(20000, 'of the reopened session');
          // (the late half of the double click, as it lands when the terminal came up first: the keyboard is taken to the page)
          await wait(60); await js('document.activeElement?.blur()'); await wait(900);
          const focus = await js(`document.activeElement?.closest('#session-console') ? 'terminal' : (document.activeElement?.tagName + '.' + (document.activeElement?.className ?? ''))`);
          log('f double click on "Continue to talk to it" → focus:', focus, '| continued', resumes() - n0, 'time(s)'); check(focus === 'terminal' && resumes() - n0 === 1, `after a double click on "Continue to talk to it" the keyboard is on ${focus}, or it was continued ${resumes() - n0} times`); }
        { const cost = await costNow(); log('f its cost, before and after it was continued:', cost0, cost); check(cost >= cost0, `a session costs less once it is continued: $${cost0}, then $${cost}`); }
        await toList(); const glyph = await js(`document.querySelector('.ss-row[data-state=open] .g')?.textContent ?? ''`); await click('.ss-row[data-state=open]'); await attached(); await wait(300);
        await key('v'); // the stand-in writes a new verdict when asked with v
        await until(async () => (await ticket('SHOP-104')).draft?.sha !== t1.draft.sha && (await ticket('SHOP-104')).state === 'awaiting-approval', 20000, 'the new verdict'); await wait(900);
        const st = await state(); const said = await js(`document.getElementById('ss-replaced')?.innerText ?? ''`); await shot('sessions-draft-replaced');
        log('f a new verdict asked in a reopened session →', JSON.stringify({ stayed: st.open === id0, attached: st.attached, mark, glyph }), '|', said);
        check(st.open === id0 && st.attached && /it waits for you on the ticket\. You opened its session again to talk to it.*The draft before it is kept on the ticket, where you can bring it back/.test(said), `the person was moved out of the session, or is not told that the draft was replaced: ${JSON.stringify(st)} ${said}`);
        check(/^✓ finished$/.test(mark) && glyph === '◇', `a session open to talk to is not told apart from a working one: ${mark} / ${glyph}`);
        await js(`window.lab.sessions.stop(${JSON.stringify(id0)})`); await until(async () => !fs.readdirSync(jobsDir).some((id) => id === job && JSON.parse(fs.readFileSync(path.join(jobsDir, id, 'state.json'), 'utf8')).state !== 'stopped') || true, 3000);
        // stopped after its new verdict, and continued from there: the page stays on this session, under the run it did last
        { const page = () => js(`JSON.stringify({ open: ss.open, key: document.querySelector('.ss-bar .who b')?.textContent ?? null, state: document.querySelector('[data-ss-state]')?.dataset.ssState ?? null })`).then(JSON.parse);
          await js('refreshSessions()'); const stopped = await page(); check(stopped.key === 'SHOP-104' && stopped.state === 'finished' && stopped.open !== id0, `stopping the session after its new verdict leaves its page: ${JSON.stringify(stopped)}`);
          await click('[data-s=session-continue]'); await attached(20000, 'of the session continued again'); const again = await page(); log('f stopped, then continued after a new verdict → the page:', JSON.stringify([stopped, again])); check(again.key === 'SHOP-104' && again.state === 'open', `continuing it leaves its page: ${JSON.stringify(again)}`);
          await js(`window.lab.sessions.stop(ss.open)`); await js('refreshSessions()'); }
        await js(`openProjectTicket(${JSON.stringify(pid)}, 'SHOP-104')`); await until(`!!document.getElementById('earlier-draft')`, 8000, 'the earlier draft on the ticket');
        const kept = await js(`document.getElementById('earlier-draft').innerText.replace(/\\s+/g, ' ')`); await shot('sessions-earlier-draft');
        await until(`!document.querySelector('[data-s=restore-draft]').disabled`, 8000, 'the way back'); await click('[data-s=restore-draft]');
        await until(async () => (await ticket('SHOP-104')).draft?.sha === t1.draft.sha, 8000, 'the earlier draft back');
        log('f on the ticket:', kept.slice(0, 130), '| brought back:', (await ticket('SHOP-104')).draft.sha === t1.draft.sha);
        check(/^Its session wrote a new verdict, .*\. The draft before it is kept: pass/.test(kept) && !/replaced by/.test(kept), `the ticket does not say that the draft was replaced: ${kept}`);
      }
      // g with no coordinator and its folder gone, a run that needs the owner is still written as an event: a
      // coordinator started later reads it
      {
        await js(`window.lab.loopControl('stop')`); await until(async () => (await js('window.lab.loopStatus()')).status === 'down' || (await js('window.lab.loopStatus()')).own?.status === 'down', 15000, 'the coordinator stopped');
        fs.rmSync(cdir, { recursive: true, force: true });
        await start('SHOP-104'); await until(async () => (await ticket('SHOP-104')).state === 'needs-you', 20000, 'the run needs you');
        const ev = await until(() => { try { return fs.readdirSync(path.join(cdir, 'events')).filter((x) => x.includes('needs-you-SHOP-104')); } catch { return null; } }, 10000, 'the event').catch(() => []);
        const sj = await until(() => { try { const j = JSON.parse(fs.readFileSync(path.join(cdir, 'sessions.json'), 'utf8')); return j.lastEvent >= 1 ? j : null; } catch { return null; } }, 3000, 'sessions.json with the event').catch(() => null); // (written up to a second after it)
        log('g no coordinator, its folder removed → events:', ev.join(', ') || 'none', '| sessions.json:', sj ? `last event ${sj.lastEvent}` : 'missing');
        check(ev.length === 1 && sj?.lastEvent >= 1 && fs.existsSync(path.join(cdir, 'wait-events.js')), 'an event raised while no coordinator runs is lost');
        await stopAll();
      }
      // h a code folder Claude Code does not trust: the run is not started, the ticket names the folder and offers the
      // run without it; Claude Code's trust record is not touched
      {
        const other = fs.mkdtempSync(path.join(process.env.TEST_LAB_OUTSIDE, 'untrusted-')); const cfg = fs.readFileSync(process.env.TEST_LAB_CLAUDE_CONFIG, 'utf8');
        check(await setProject(`p.notes = 'Team note. [fake:slow]'; p.practices.preMerge = { where: 'local', codeRepos: [${JSON.stringify(other)}] }`), 'the project was not saved');
        await js(`window.lab.studio.poll(${JSON.stringify(pid)})`); const t5 = await ticket('SHOP-105'); const n0 = calls().filter((c) => c.argv.includes('--settings')).length;
        await js(`window.lab.studio.requeue(${JSON.stringify(pid)}, 'SHOP-105')`); const r = await js(`window.lab.studio.run(${JSON.stringify(pid)}, 'SHOP-105')`);
        await js(`openProjectTicket(${JSON.stringify(pid)}, 'SHOP-105')`); await until(`!!document.querySelector('#pin [data-s=run-without]')`, 8000, 'the choice to run without the folder');
        const pin = await js(`document.getElementById('pin').innerText.replace(/\\s+/g, ' ')`); await shot('sessions-untrusted-folder');
        log('h a pre-merge run with an untrusted code folder (stage', t5?.stageName, ') →', r.ok ? 'STARTED' : 'not started', '|', pin.slice(0, 200));
        check(!r.ok && calls().filter((c) => c.argv.includes('--settings')).length === n0 && pin.includes(`Claude Code has not been told that it may work in ${other}`) && /Run without that folder/.test(pin) && /^Waits for your OK nothing was started; it stays in the queue/.test(pin) && (await ticket('SHOP-105')).state === 'queued' && /they do not start; other tests do/.test(await js(`document.querySelector('#runs-ask')?.innerText ?? ''`)) && !/ended early|Didn't finish|Stopped at:/.test(pin), `an untrusted folder is not said with the choice to run without it, or a run that never started says where it "stopped": ${pin}`);
        // (Claude Code lists nothing just then, as it does when every session has ended: the ticket's last session was given up long ago, so it is not waited for again)
        const none = path.join(process.env.TEST_LAB_SESSIONS_HOME, 'empty-list'); fs.writeFileSync(none, ''); setTimeout(() => fs.rmSync(none, { force: true }), 400);
        await click('#pin [data-s=run-without]'); await until(async () => (await ticket('SHOP-105')).state === 'running', 15000, 'the run without the folder').catch(async (e) => { throw new Error(`${e.message}; the page says: ${await js(`[...document.querySelectorAll('#studio .s-msg')].map((x) => x.innerText).join(' | ')`)}`); });
        const last = calls().filter((c) => c.argv.includes('--settings')).at(-1).argv;
        log('h "Run without that folder" → started with --add-dir:', last.includes('--add-dir'), '| trust record unchanged:', fs.readFileSync(process.env.TEST_LAB_CLAUDE_CONFIG, 'utf8') === cfg);
        check(!last.includes('--add-dir') && !last.includes(other) && fs.readFileSync(process.env.TEST_LAB_CLAUDE_CONFIG, 'utf8') === cfg, 'the run without the folder passed it, or trust was added');
        // the ticket names the folder its run goes without, and why; so does a run whose code folder is not there at all
        const without = await until(`document.getElementById('not-given')?.innerText`, 8000, 'the folder named on the ticket').catch(() => '');
        await stopAll(); fs.rmSync(other, { recursive: true, force: true });
        await js(`window.lab.studio.run(${JSON.stringify(pid)}, 'SHOP-105', { again: true })`); await until(async () => (await ticket('SHOP-105')).state === 'running', 15000, 'the run with its code folder gone');
        const gone = await until(`/does not exist/.test(document.getElementById('not-given')?.innerText ?? '') && document.getElementById('not-given').innerText`, 8000, 'the missing folder named on the ticket').catch(() => '');
        log('h on the ticket →', without, '|', gone);
        check(without.includes(other) && /Claude Code does not trust it/.test(without) && gone.includes(other) && /the folder does not exist\)\. Put the folder back at that path/.test(gone) && !fs.existsSync(other), `the ticket does not name the code folder its run goes without: "${without}" | "${gone}"`);
        await stopAll();
        // h2 stopped while Claude Code still starts its session: the ticket says so until it is over, and offers no second stop
        fs.writeFileSync(path.join(process.env.TEST_LAB_SESSIONS_HOME, 'late-start'), JSON.stringify({ ms: 6000 })); js(`void window.lab.studio.run(${JSON.stringify(pid)}, 'SHOP-105', { again: true })`); await until(`!!document.querySelector('#studio .s-pane .runctl [data-s=stop]')`, 5000, 'the run to be starting');
        await click('#studio .s-pane .runctl [data-s=stop]'); await until(`!!document.querySelector('#overlay [data-pick=stop], #overlay .danger')`, 4000, 'the question'); await click('#overlay .danger'); const says = await until(`document.querySelector('#studio [data-stopping]')?.innerText`, 3000, 'a word that it is stopping').catch(() => ''); const head = await js(`document.querySelector('#studio .s-thead')?.innerText.replace(/\\s+/g, ' ') ?? ''`); const again = await js(`!!document.querySelector('#studio .s-pane .runctl')`); await shot('sessions-stopping');
        log('h2 stopped during its start →', says, '|', head, '| controls:', again); check(/^● Stopping: Claude Code is still starting its session\. It is ended as soon as it is there, and nothing is tested\./.test(says) && /stopping/.test(head) && !again, `a run stopped during its start does not say so: "${says}" | ${head}`);
        await until(async () => (await ticket('SHOP-105')).state === 'stopped', 20000, 'the end of it'); await until(`!document.querySelector('#studio [data-stopping]')`, 5000, 'the word to go');
        // h3 a stop Claude Code refuses: the ticket and the session say so, both with a way out; the project waits, and goes on
        // without that session only after a question that says what goes on. The session stays under Sessions, with its Stop
        const flag = path.join(process.env.TEST_LAB_SESSIONS_HOME, 'fail-stop'); const text = (q) => js(`document.querySelector(${JSON.stringify(q)})?.innerText.replace(/\\s+/g, ' ') ?? ''`); const wide = async (name) => { const [w0, h0] = win.getSize(); for (const w of [1480, 1000, 900]) { win.setSize(w, 900); await wait(450); await shot(`${name}-${w}`); const over = await js(`[...document.querySelectorAll('#held-ask, #held-ask *, #t-stays, #t-stays *, #t-unstopped, #t-unstopped *, #ss-unstopped, #ss-unstopped *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < 0); }).length`); check(!over, `${name}: cut off at ${w} px`); } win.setSize(w0, h0); await wait(300); };
        check(await setProject(`p.notes = 'Team note. [fake:hand]'; p.agent.autonomy = 'autonomous'`), 'the project was not saved'); await start('SHOP-105'); await until(() => jobOf('SHOP-105') && true, 15000, 'its session'); await until(async () => (await ticket('SHOP-105')).runs.at(-1).sessionId, 15000, 'its session known'); await js(`openProjectTicket(${JSON.stringify(pid)}, 'SHOP-105')`);
        await js(`void closeChat({ remember: false })`); await wait(300); check(!(await js(`!!chat.open`)), 'the coordinator panel lies over the page');
        fs.writeFileSync(flag, ''); await until(`!!document.querySelector('#studio .s-pane .runctl [data-s=stop]')`, 8000, 'Stop'); await click('#studio .s-pane .runctl [data-s=stop]'); await until(`!!document.querySelector('#overlay .danger')`, 4000, 'the question'); await click('#overlay .danger');
        await until(`!!document.getElementById('t-unstopped')`, 15000, 'the word that it was not stopped'); const onTicket = await text('#t-unstopped'); const stopThere = await js(`!!document.querySelector('#studio .s-pane .runctl [data-s=stop]')`); await wide('unstopped-ticket');
        const refused = await js(`window.lab.studio.run(${JSON.stringify(pid)}, 'SHOP-104', { again: true })`);
        await click('#t-unstopped [data-s=open-session]'); await until(`!!document.getElementById('ss-unstopped')`, 10000, 'the same on its page'); await attached(15000); const onPage = await text('#ss-unstopped'); await wide('unstopped-session'); const bar = await text('#studio .ss-bar');
        await click('#ss-unstopped [data-s=session-go-on]'); await until(`!!document.querySelector('#overlay .dialog')`, 4000, 'the question'); const asks = await text('#overlay .dialog'); await shot('unstopped-ask'); await click('#overlay [data-dlg=yes]'); await until(async () => (await ticket('SHOP-105')).state === 'stopped', 8000, 'the run closed'); await wait(400);
        const after = await text('#ss-unstopped'); const barAfter = await text('#studio .ss-bar'); log('h3 not stopped →', onTicket, '|', onPage, '|', bar, '| the next run:', refused.error, '| asks:', asks, '| after:', after, '|', barAfter);
        check(/^The run could not be stopped The session could not be stopped, and it goes on using your Claude plan/.test(onTicket) && /Go on without waiting…/.test(onTicket) && stopThere && !refused.ok && /Go on without waiting…/.test(onPage) && /Stop/.test(bar) && /SHOP-105 may still work, and while it does it uses your Claude plan/.test(asks) && /Test accounts cannot be kept apart/.test(asks), 'a stop that was refused is not said, or has no way out');
        check(after && !/Go on without waiting/.test(after) && !/no other run/.test(after) && /Stop/.test(barAfter), `after going on the session is not kept with its Stop: ${after} | ${barAfter}`);
        { // its own ticket says that the session may still work, and neither Continue nor Start over puts a second one on it: the reason is there to be read
          await js(`openProjectTicket(${JSON.stringify(pid)}, 'SHOP-105')`); await until(`!!document.getElementById('t-stays')`, 8000, 'the word that its session may still work'); const stays = await text('#t-stays'); const jobs = () => fs.readdirSync(jobsDir).length; const n = jobs(); await wide('unstopped-stays'); const notes = [];
          for (const [b, seen] of [['resume', 'Continue'], ['start-over', 'Start over']]) { await click(`#studio .s-pane [data-s=${b}]`); if (b === 'start-over') { await until(`!!document.querySelector('#overlay .danger')`, 4000, 'the question'); await click('#overlay .danger'); } await until(`/SHOP-105 is not run again yet/.test(document.querySelector('#studio')?.innerText ?? '')`, 15000, `a reason after ${seen}`); const m = await js(`(() => { const e = [...document.querySelectorAll('#studio .s-msg')].find((x) => /not run again yet/.test(x.innerText)); const r = e?.getBoundingClientRect(); return e && { text: e.innerText, seen: r.height > 0 && r.top >= 0 && r.bottom <= innerHeight }; })()`); await shot(`unstopped-again-${b}`); notes.push(m); await js(`say(null); renderStudio()`); }
          log('h3 the same ticket →', stays, '|', JSON.stringify(notes)); check(/^Its earlier session may still work\..*SHOP-105 is not run again until it has ended\. Open its session I closed it myself…$/.test(stays) && notes.every((m) => m?.seen && /did not stop the session/.test(m.text)) && jobs() === n, `a ticket gets a second session, or nobody says why not: ${stays} | ${JSON.stringify(notes)} | ${jobs() - n} more`); }
        // the next run starts beside it; it ends with its verdict and cannot be stopped either: the list says what holds the project up
        await start('SHOP-104'); await until(() => jobOf('SHOP-104') && true, 15000, 'the next run'); await until(async () => (await ticket('SHOP-104')).state === 'running', 8000, 'it runs'); await wait(500); { const j = fs.readdirSync(jobsDir).map((id) => { try { return [id, JSON.parse(fs.readFileSync(path.join(jobsDir, id, 'state.json'), 'utf8'))]; } catch { return null; } }).filter((x) => String(x?.[1].name).startsWith('SHOP-104 ') && x[1].state !== 'stopped').at(-1)[0]; fs.writeFileSync(path.join(jobsDir, j, 'cue.json'), JSON.stringify([{ verdict: true }])); }
        await until(async () => ['awaiting-approval', 'posted'].includes((await ticket('SHOP-104')).state), 20000, 'its verdict, not held back'); { const f = path.join(jobsDir, jobOf('SHOP-104').id ?? jobOf('SHOP-104'), 'state.json'); const j = JSON.parse(fs.readFileSync(f, 'utf8')); fs.writeFileSync(f, JSON.stringify({ ...j, state: 'working', status: 'busy', tester: { ...j.tester, step: 'hand' } })); } /* (it was written to and works on) */ await js(`openProjectTicket(${JSON.stringify(pid)}, null)`); await until(`!!document.getElementById('held-ask')`, 10000, 'what holds the project up'); const held = await text('#held-ask'); await wide('unstopped-list'); await click('#held-ask [data-s=session-held]'); await until(`ss.open?.includes('SHOP-104') && !!document.getElementById('ss-unstopped')`, 8000, 'its page');
        log('h3 above the list →', held); check(/^SHOP-104: its session could not be stopped\..*no other run of this project starts until it has ended\. Open its session Go on without waiting…$/.test(held), `what holds the project up is not said: ${held}`);
        { // the way out: the person closed it themselves. What Claude Code still says is told before that is believed
          await js(`openProjectTicket(${JSON.stringify(pid)}, 'SHOP-105')`); await until(`!!document.querySelector('#t-stays [data-s=session-closed]')`, 8000, 'its way out'); await click('#t-stays [data-s=session-closed]'); await until(`!!document.querySelector('#overlay .dialog')`, 4000, 'the question'); const one = await text('#overlay .dialog'); await click('#overlay [data-dlg=yes]'); await until(`/still lists/.test(document.querySelector('#overlay .dialog')?.innerText ?? '')`, 8000, 'what Claude Code says'); const two = await text('#overlay .dialog'); await shot('unstopped-closed'); await click('#overlay [data-dlg=yes]'); await until(`!document.getElementById('t-stays')`, 8000, 'the word to go');
          log('h3 closed by hand →', one, '|', two); check(/Say yes only if you saw it end/.test(one) && !/still lists/.test(one) && !(await ticket('SHOP-105')).stays, `${one} | ${two}`); await js(`openProjectTicket(${JSON.stringify(pid)}, null)`); }
        fs.rmSync(flag); await until(async () => (await js(`window.lab.sessions.list().then((r) => r.sessions.filter((x) => x.live).length)`)) === 0, 20000, 'both sessions to end'); await js(`openProjectTicket(${JSON.stringify(pid)}, null)`); await until(`!document.getElementById('held-ask')`, 6000, 'the word to go');
      }
      { // h3b a stop refused on the session's own page is said in red there, as long as the session goes on: it has ended at Test Lab's next try
        const flag = path.join(process.env.TEST_LAB_SESSIONS_HOME, 'fail-stop'); await start('SHOP-105'); await until(async () => (await ticket('SHOP-105')).runs.at(-1).sessionId && jobOf('SHOP-105') && true, 15000, 'its session'); await js(`openSessionOf(${JSON.stringify(pid)}, 'SHOP-105')`); await attached(15000); const note = () => js(`document.querySelector('.ss-page .ss-note')?.innerText ?? ''`);
        fs.writeFileSync(flag, ''); await click('[data-s=session-stop]'); await until(`!!document.querySelector('#overlay [data-dlg=yes]')`, 5000, 'the question'); await click('#overlay [data-dlg=yes]'); const red = await until(note, 15000, 'the word that it was not stopped'); await js('refreshSessions()'); const goesOn = await note();
        fs.rmSync(flag); await until(`!!ss.open && ssOf(ss.open)?.live === false`, 25000, 'the session to end'); await wait(300); const after = await note(); const page = await js(`document.querySelector('.ss-page.open')?.innerText.replace(/\\s+/g, ' ') ?? ''`); await shot('sessions-stopped-after-all'); log('h3b not stopped →', red, '| while it goes on:', goesOn === red, '| when it has ended:', after || 'nothing', '|', page.slice(0, 120));
        check(/^Not stopped: /.test(red) && goesOn === red && !after && /This session is not running/.test(page), `beside a session that has ended the page still says: ${after}`); await toList(); }
      { // h4 the project is removed while such a session may still work: the question names it, and it stays under Sessions, with its Stop, until it has ended
        const flag = path.join(process.env.TEST_LAB_SESSIONS_HOME, 'fail-stop'); const text = (q) => js(`document.querySelector(${JSON.stringify(q)})?.innerText.replace(/\\s+/g, ' ') ?? ''`); const cut = async (name, q) => { const [w0, h0] = win.getSize(); for (const w of [1480, 1000, 900]) { win.setSize(w, 900); await wait(450); await shot(`${name}-${w}`); check(!(await js(`[...document.querySelectorAll(${JSON.stringify(`${q}, ${q} *`)})].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < 0); }).length`)), `${name}: cut off at ${w} px`); } win.setSize(w0, h0); await wait(300); };
        const live = () => js(`window.lab.sessions.list().then((r) => r.sessions.filter((x) => x.live))`); await start('SHOP-105'); await until(async () => (await ticket('SHOP-105')).runs.at(-1).sessionId && jobOf('SHOP-105') && true, 15000, 'its session'); fs.writeFileSync(flag, ''); await js(`window.lab.studio.stop(${JSON.stringify(pid)}, 'SHOP-105')`); await until(async () => (await live())[0]?.unstopped, 10000, 'the refused stop'); const id = (await live())[0].id; check((await js(`window.lab.sessions.goOn(${JSON.stringify(id)})`)).ok, 'go on');
        await js('openSettings()'); await until(`!!document.querySelector('#sheet [data-sheet=project-remove]')`, 8000, 'Remove'); await click('#sheet [data-sheet=project-remove]'); await until(`!!document.getElementById('project-remove')`, 8000, 'the question'); const asks = await text('#remove-left'); await cut('remove-left', '#overlay .dialog'); await click('#overlay [data-dlg=yes]'); await until(`(async () => !(await S().state()).projects.some((p) => p.id === ${JSON.stringify(pid)}))()`, 10000, 'the project to go'); await wait(500);
        await js('showSessions()'); await until(`!!document.querySelector('.ss-row[data-key="${id}"]')`, 8000, 'its row under Sessions'); const row = await text(`.ss-row[data-key="${id}"]`); await click(`.ss-row[data-key="${id}"]`); await until(`!!document.getElementById('ss-unstopped')`, 8000, 'its page'); await attached(15000); const page = await text('#ss-unstopped'); const bar = await text('#studio .ss-bar'); await cut('removed-session', '#studio .ss-page'); log('h4 removed →', asks, '|', row, '|', page, '|', bar);
        check(/^The session of SHOP-105 could not be stopped and may still work\. Test Lab goes on trying to stop it after the project is removed, and shows it under Sessions until it has ended\.$/.test(asks) && /could not be stopped/.test(row) && /was removed from Test Lab, and this session may still work.*I closed it myself…$/.test(page) && !/Go on without/.test(page) && /Stop/.test(bar) && !/Open ticket/.test(bar), 'the session of a removed project is not named, or not looked after');
        fs.rmSync(flag); await until(async () => !(await live()).length, 25000, 'it to be stopped'); await until(`!document.getElementById('ss-unstopped')`, 8000, 'its page to go'); await shot('removed-ended'); }
      check(!R.opened.length, `something was opened outside the window: ${JSON.stringify(R.opened)}`);
    } catch (err) { log('FAILED', err.message); }
    R.done(); app.quit();
  });
};
