// Driven by tests/window.js; fictional data only. Where the keyboard is: after an action that takes its own button away,
// beside a terminal, at the links Test Lab opens itself. Real keys and clicks, sessions of the stand-in Claude Code, a
// data folder and a Jira of its own. And the setup, opened again to change a project. Every check is made, also after one that failed.
const fs = require('node:fs'); const path = require('node:path'); const { ipcMain } = require('electron');
module.exports = (win, app) => {
  const T = process.env.T; const repo = `${T}/focus-repo`; const KEYS = process.env.TEST_LAB_TUI_KEYS; const real = require('./real.js')(win); const { wait, js, until, click, key, type, text, cdp } = real;
  const log = (...a) => console.log('[h]', ...a); const check = (ok, msg) => { if (!ok) log('FAILED', msg); };
  const shot = async (name) => { await wait(150); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `focus-${name}.png`), (await win.webContents.capturePage()).toPNG()); };
  const section = async (name, fn) => { try { await fn(); log(name, 'done'); } catch (err) { log('FAILED', `${name}: ${err.message}`); await shot(`failed-${name.replace(/\W+/g, '-')}`).catch(() => {}); } };
  // what has the keyboard, in words: the terminal, nothing, or the control
  const on = () => js(`(() => { const a = document.activeElement; if (!a || a === document.body) return 'nothing'; if (a.closest('#chat-console')) return "the coordinator's terminal"; if (a.closest('#session-console')) return "a session's terminal"; return [a.id && '#' + a.id, a.closest('[data-key]')?.dataset.key, a.dataset.s ?? a.dataset.chat, (a.getAttribute('aria-label') || a.textContent).trim().replace(/\\s+/g, ' ').slice(0, 40)].filter(Boolean).join(' | '); })()`);
  const press = async (sel) => { await until(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.checkVisibility() && !x.disabled); e?.focus(); return !!e && document.activeElement === e; })()`); await key('Enter'); };
  const answer = async (v) => { await until(`!!document.querySelector('#overlay [data-dlg="${v}"]')`); await js(`document.querySelector('#overlay [data-dlg="${v}"]').focus()`); await key('Enter'); };
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      fs.mkdirSync(repo, { recursive: true }); await real.start(); win.setContentSize(1480, 860); await until(`!!studio.data`, 40000);
      await section('a link in the setup', async () => { await until(`!!document.querySelector('#studio .s-step [data-href*="id.atlassian.com"]')`, 20000); await js(`document.querySelector('#studio .s-step input[type=password]').focus()`); const seen = []; for (let i = 0; i < 4; i += 1) { await key('Tab'); seen.push(await on()); } log('f0 Tab after the token:', JSON.stringify(seen)); check(seen.some((x) => /Create a token/.test(x)), `Tab goes past the page that makes a token: ${JSON.stringify(seen)}`); });
      const made = await js(`(async () => { const c = await S().jiraConnect({ site: 'shop.atlassian.net', email: 'qa@example.test', token: 'stub-token' }); if (!c.ok) return c; return S().saveProject({ project: { name: 'Web shop', notes: '', repo: ${JSON.stringify(repo)}, jira: { site: 'shop.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, workflow: { trigger: ['Ready for QA'], types: [], onPass: 'Tested', onFail: 'Rework' }, agent: { autonomy: 'autonomous' } } }); })()`);
      if (!made.ok) throw new Error(`no project: ${JSON.stringify(made).slice(0, 300)}`);
      const pid = await js(`(async () => { studio.builder = null; await loadStudio(); renderStudio(); return studio.data.projects[0].id; })()`);
      const ticket = (k) => js(`S().status(${JSON.stringify(pid)}).then((s) => s.tickets.find((t) => t.key === ${JSON.stringify(k)}) ?? null)`);
      const state = async (k, want, ms = 20000) => { const t0 = Date.now(); for (;;) { const t = await ticket(k); if (t?.state === want) return t; if (Date.now() - t0 > ms) throw new Error(`${k} is ${t?.state}, not ${want}`); await wait(120); } };
      const open = async (k) => { await click(`#studio .s-ticket[data-key="${k}"]`); await until(`studio.sel === ${JSON.stringify(k)} && studio.drawn === ${JSON.stringify(k)}`); };
      const notes = (v) => js(`(async () => { const p = studio.data.projects[0]; const r = await S().saveProject({ project: { ...p, notes: ${JSON.stringify(v)} } }); await loadStudio(); return r.ok; })()`);
      await js(`(async () => { await S().poll(${JSON.stringify(pid)}); await loadStatus(); renderStudio(); })()`); await until(`!!document.querySelector('.s-ticket[data-key="SHOP-101"]')`);

      await section('after an action', async () => {
        const had = {}; const note = async (what, want) => { await wait(700); had[what] = await on(); check(want.test(had[what]), `after "${what}" the keyboard is at: ${had[what]}`); };
        await open('SHOP-101'); await press('#studio .runctl [data-s=run]'); await state('SHOP-101', 'needs-you', 30000); fs.writeFileSync(path.join(process.env.TEST_LAB_SESSIONS_HOME, '.claude', 'jobs', (await ticket('SHOP-101')).runs.at(-1).job, 'answer'), '1'); await state('SHOP-101', 'awaiting-approval', 60000); await notes('[fake:hand]'); await js('loadStatus().then(renderStudio)');
        await press('#studio .runctl [data-s=again]'); await answer('again'); await state('SHOP-101', 'running'); await press('#studio .runctl [data-s=stop]'); await answer('stop'); await until(`!!document.querySelector('[data-s=restore-draft]:not([disabled])')`, 20000); await wait(800);
        await press('[data-s=restore-draft]'); await state('SHOP-101', 'awaiting-approval'); await note('Bring this draft back', /^#pin/); await shot('4-draft-back');
        const seek = async (q, sel) => { await type('#s-find', q); await key('Enter'); await until(`!!document.querySelector(${JSON.stringify(sel)})`); await press(sel); };
        await seek('SHOP-106', '#studio .jrow[data-key="SHOP-106"] [data-s=enqueue]'); await until(`studio.status.tickets.some((t) => t.key === 'SHOP-106')`); await note('Add to queue', /SHOP-106/); await js(`(() => { studio.q = ''; studio.jira = null; renderStudio(); })()`);
        await open('SHOP-102'); await press('#studio .runctl [data-s=run]'); await state('SHOP-102', 'running'); await until(`!!sessionRun(studio.status.tickets.find((t) => t.key === 'SHOP-102'))`, 20000); await press('#studio [data-s=open-session]'); await until(`sterm.attached`, 20000); await wait(500); await press('#studio [data-s=session-stop]'); await until(`!!document.querySelector('#overlay .dialog')`); await key('Tab'); await key('Enter'); await until(`!sterm.attached`, 20000); await wait(1500); await note('Stop, in Sessions', /sessions-back|session-/);
        // never out of a box that is written in, and never to a button that acts
        await js(`(() => { studio.view = 'tickets'; renderStudio(); })()`); await open('SHOP-101'); await js(`(() => { const b = document.createElement('textarea'); b.dataset.gone = ''; document.querySelector('#pin').append(b); b.focus(); studio.sel = 'SHOP-102'; renderStudio(); })()`); await wait(200); check(await on() === 'nothing', `from a box that is gone the keyboard went to: ${await on()}`);
        log('f4 the keyboard after:', JSON.stringify(had));
      });

      await section('links without an address', async () => {
        await open('SHOP-101'); await js(`document.querySelector('#studio .s-ticket.on').focus()`); const opened = () => global.testLabOpened ?? []; const n = opened().length; let found = null; for (let i = 0; i < 60 && !found; i += 1) { await key('Tab'); if (await js(`document.activeElement?.matches('.jira[data-href]')`)) found = await on(); } await key('Enter'); await wait(200); log('f3 Tab reaches:', found, '| Enter opens:', JSON.stringify(opened().slice(n)));
        check(/SHOP-101/.test(found ?? '') && opened().length === n + 1 && /SHOP-101/.test(opened().at(-1)), `the ticket's key is not reached with Tab, or Enter does not open it: ${found}`); });

      await section('a preview from a scrolled page', async () => {
        await js(`(() => { studio.view = 'tickets'; renderStudio(); })()`); await open('SHOP-101'); const f = path.join(repo, 'note.txt'); fs.writeFileSync(f, 'the total is 37.00'); await js(`(() => { const p = document.querySelector('#studio .s-pane'); document.querySelector('#s-panel').style.minHeight = '1600px'; p.scrollTop = 500; openViewer([{ path: ${JSON.stringify(f)}, name: 'note.txt', kind: 'text', size: 18 }], 0); })()`); await wait(400);
        const m = await js(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return { scrolled: document.querySelector('#studio .s-pane').scrollTop, header: r('#top').bottom, top: r('#preview').top, bottom: r('#preview').bottom, high: innerHeight }; })()`); log('f5 the preview:', JSON.stringify(m)); await shot('5-preview'); check(m.scrolled > 0 && m.top >= m.header && m.bottom <= m.high, `the preview covers the header, or leaves the window: ${JSON.stringify(m)}`); await js(`(() => { state.viewer = null; showViewer(); })()`);
      });

      await section('a terminal comes up behind Settings', async () => {
        await until(`con.attached || (chat.open || openChat(), false)`, 40000); await until(`!chat.quiet || (chat.quiet = false, true)`); const sent = () => { try { return fs.readFileSync(KEYS, 'utf8'); } catch { return ''; } };
        await js('detachConsole()'); await click('#gear'); await until(`!!document.querySelector('#sheet:not([hidden]) [data-group=coordinator]')`); const before = await on(); await js('attachConsole()'); await until('con.attached'); await wait(500); const after = await on();
        for (const k of ['z', 'q']) await key(k); await key('Escape'); await until(`document.querySelector('#sheet').hidden`, 3000).catch(() => {}); const open_ = await js(`!document.querySelector('#sheet').hidden`);
        log('f1 behind Settings:', before, '→', after, '| Esc leaves Settings', open_ ? 'open' : 'closed'); check(after === before && !open_ && !/zq/.test(sent()), `the terminal behind Settings took the keyboard: ${after}`); if (open_) await js('closeSheet()');
        // asked for, it takes it as before; out of a box that is written in it does not
        await js(`openChat()`); await wait(200); check(await on() === "the coordinator's terminal", `asked for, the terminal has no keyboard: ${await on()}`);
        await click('#s-find'); await js('detachConsole().then(attachConsole)'); await until('con.attached'); await wait(300); check(/s-find/.test(await on()), `the terminal takes the keyboard out of the search box: ${await on()}`);
      });

      await section("a stopped coordinator's terminal", async () => {
        const into = async () => { await js(`(() => { if (!chat.open) return openChat().then(() => con.term.focus()); con.term.focus(); })()`); await until(`!!document.activeElement.closest('#chat-console')`); };
        await into(); await js(`(() => { const o = { key: ']', code: 'BracketRight', ctrlKey: true, bubbles: true, cancelable: true }; document.activeElement.dispatchEvent(new KeyboardEvent('keydown', o)); })()`); const left = await on(); check(/close/.test(left), `Ctrl+] does not leave the running coordinator's terminal: ${left}`);
        await click('#chat [data-chat=stop]'); await answer('yes'); await until(`coordStopped() && !con.attached && !!document.querySelector('#chat .c-start')`, 20000); await wait(500); const did = {};
        await into(); await key('Tab'); did.Tab = await on(); await into(); await key('s'); await wait(300); did.s = await js(`studio.view`); await js(`(() => { studio.view = 'tickets'; renderStudio(); })()`); await into(); await key(','); await wait(500); did[','] = await js(`sheet.mode`); await js('closeSheet()'); await into(); await key('Escape'); await wait(300); did.Esc = [await js('chat.open'), await on()];
        log('f2 the stopped terminal:', JSON.stringify(did)); check(did.Tab !== "the coordinator's terminal" && did.s === 'sessions' && did[','] === 'settings' && did.Esc[0] === false && /^#health/.test(did.Esc[1]), `no key leaves the stopped terminal: ${JSON.stringify(did)}`); await shot('2-stopped');
      });
      await section('the panel opened again after its own window', async () => {
        ipcMain.removeHandler('console-popout'); ipcMain.handle('console-popout', () => ({ ok: true })); // (nothing is opened on this computer)
        await js(`openChat()`); await until(`!!document.querySelector('#chat .c-start [data-chat]')`); await press('#chat .c-start [data-chat]'); await wait(400); if (await js(`!!document.querySelector('#overlay .dialog')`)) { await key('Tab'); await key('Enter'); } await until('con.attached', 40000); await press('#chat [data-chat=popout]'); await until('!chat.open'); await js(`openChat()`); await until('con.attached', 20000); await wait(300); const said = await text('#chat'); log('f6 opened again:', said.slice(0, 160)); check(!/detached/i.test(said), `an attached panel says that it is detached: ${said.slice(0, 300)}`);
      });
      await section('a stored status Jira does not list', async () => {
        await js(`startEdit()`); await js(`(() => { const b = studio.builder; b.wf.trigger = ['Ready for testing']; b.step = BUILD_STEPS.indexOf('pick'); renderStudio(); return enterStep(); })()`); await until(`!!studio.builder.disc && !!document.querySelector('.s-step .s-status')`, 20000);
        const chosen = () => js(`[...document.querySelectorAll('.s-step [data-s=trigger].on')].map((b) => b.dataset.name)`); const first = await chosen(); await shot('7-status'); if (first.length) await click('.s-step [data-name="Ready for testing"]'); await click('.s-step [data-s=trigger][data-name="Ready for QA"]'); const kept = await js('studio.builder.wf.trigger'); log('f7 shown as chosen:', JSON.stringify(first), '| after choosing the right one:', JSON.stringify(kept), await chosen());
        check(JSON.stringify(first) === '["Ready for testing"]' && JSON.stringify(kept) === '["Ready for QA"]', `a stored status Jira does not list cannot be seen or taken off: ${JSON.stringify([first, kept])}`); await click('[data-s=builder-cancel]').catch(() => {}); await js(`(() => { studio.builder = null; renderStudio(); })()`);
      });
      await section('the names of the boxes', async () => {
        // as a screen reader gets them: role, name and description
        const names = async (step, ready) => { await js(`(() => { studio.builder ??= newBuilder(project()); studio.builder.step = ${step}; renderStudio(); return enterStep(); })()`); await until(ready, 20000); const { nodes } = await cdp('Accessibility.getFullAXTree'); return nodes.filter((x) => !x.ignored && ['textbox', 'combobox', 'button', 'group'].includes(x.role?.value)).map((x) => [x.role.value, x.name?.value ?? '', x.description?.value ?? '']); };
        const first = await names(0, `!!document.querySelector('.s-step [data-b="jira.token"]')`); const second = await names(1, `!!document.querySelector('.s-step .s-status') && !!document.querySelector('.s-step [data-b=repo]')`); const third = await names(2, `!!document.querySelector('.s-step [data-b="agent.budgetUsd"]')`); const has = (l, n) => l.some((x) => x[1] === n);
        const token = first.find((x) => x[1] === 'API token'); log('f9', JSON.stringify(first.filter((x) => x[0] === 'textbox')), JSON.stringify(second.filter((x) => x[0] !== 'button').slice(0, 6)), JSON.stringify(third.filter((x) => x[0] === 'combobox').map((x) => x[1])));
        check(token && /keychain/.test(token[2]), `the token's box: ${JSON.stringify(first)}`); check(has(second, 'To Do') && has(second, 'Project folder') && second.some((x) => x[0] === 'group' && /^Test tickets in/.test(x[1])), `the second step: ${JSON.stringify(second)}`); check(['Spending limit per ticket', 'Supervision', 'Model'].every((n) => has(third, n)), `the last step: ${JSON.stringify(third)}`); await js(`(() => { studio.builder = null; renderStudio(); })()`);
      });
      await section('the late answer of a cancelled edit', async () => {
        let answer; const late = new Promise((r) => { answer = r; }); ipcMain.removeHandler('studio-jira-connect'); ipcMain.handle('studio-jira-connect', () => late);
        await js(`(() => { startEdit(); studio.builder = newBuilder(); studio.builder.step = 1; studio.builder.projectKey = 'SHOP'; renderStudio(); })()`); answer({ ok: false, error: 'Jira did not answer.' }); await wait(500); const at = await js(`[studio.builder.step, studio.builder.jira.error ?? null]`); log('f8 the next setup:', JSON.stringify(at)); check(at[0] === 1 && !at[1], `the answer to a cancelled edit reaches the next setup: ${JSON.stringify(at)}`); await js(`(() => { studio.builder = null; renderStudio(); })()`);
      });
      log('focus ok');
    } catch (err) { log('FAILED', err.message); await shot('failed').catch(() => {}); }
    app.exit(0);
  });
};
