// Driven by tests/window.js; fictional data only. The persistent coordinator against the stand-in claude
// (tests/fake-claude-tui.js), whose sessions live in a throwaway folder: no real session is ever started or seen.
// TEST_LAB_COORD_CASE picks the launch: start (nothing remembered), continue (a stopped one is remembered),
// stopped (the person stopped it from Test Lab).
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app, product) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const madeUp = require('./made-up')(js);
  const log = (...a) => console.log('[h]', ...a);
  const until = async (fn, ms = 30_000, what = 'condition') => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await wait(150); } let state = ''; try { const h = await js('window.lab.loopStatus()'); state = JSON.stringify({ status: h?.status, problem: h?.problem, why: h?.why ?? h?.reason, starts: bgs().length, last: bgs().at(-1)?.argv?.slice(0, -1) }).slice(0, 900); } catch { /* window gone */ } throw new Error(`timed out: ${what} | state: ${state}`); };
  const calls = () => { try { return fs.readFileSync(process.env.TEST_LAB_CLAUDE_LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  // the coordinator's own starts: a ticket's run is a background session too (it is started with a settings file)
  const bgs = () => calls().filter((c) => c.argv.includes('--bg') && !c.argv.includes('--settings'));
  const jobsDir = path.join(process.env.TEST_LAB_SESSIONS_HOME, '.claude', 'jobs');
  const jobs = () => fs.readdirSync(jobsDir);
  const data = app.getPath('userData');
  const prefs = () => { try { return JSON.parse(fs.readFileSync(path.join(data, 'coordinator-settings.json'), 'utf8')); } catch { return {}; } };
  const health = () => js('window.lab.loopStatus()');
  // the header's parts (the status line and its coordinator ask, the pill, tabs, picker, buttons) never overlap or
  // spill out of the window, at the owner's width (~1480px) and a narrow one (~1100px)
  const noOverlap = async (tag, needAsk = false) => {
    const [w0, h0] = win.getContentSize(); const out = {};
    for (const w of [1480, 1100]) {
      // a window that is never shown gets no resize event (no rendering steps): sent here, as a shown window would get it
      win.setContentSize(w, 900); for (let i = 0; i < 40 && (await js('innerWidth')) !== w; i++) await wait(50); await js(`window.dispatchEvent(new Event('resize'))`); await wait(200);
      const r = JSON.parse(await js(`(() => { const els = [...document.querySelectorAll('#top > *, #top .navtab, #status [data-act=coord-ok], #health')].filter((e) => e.offsetParent && e.getBoundingClientRect().width > 0 && !e.classList.contains('grow')); const box = (e) => e.getBoundingClientRect(); const bad = []; for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) { if (els[i].contains(els[j]) || els[j].contains(els[i])) continue; const a = box(els[i]), b = box(els[j]); if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) bad.push((els[i].id || els[i].className) + ' × ' + (els[j].id || els[j].className)); } const off = els.filter((e) => box(e).right > innerWidth + 0.5).map((e) => e.id || e.className); const ask = document.querySelector('#status [data-act=coord-ok]'); const st = document.querySelector('#status')?.getBoundingClientRect(); const cut = ask && st ? ask.getBoundingClientRect().right > st.right + 0.5 : false; return JSON.stringify({ bad, off, cut, pill: !document.querySelector('#health')?.hidden, ask: !!ask }); })()`));
      out[w] = r;
    }
    win.setContentSize(w0, h0); await wait(300);
    log(`${tag} header at 1480 / 1100:`, JSON.stringify(out));
    for (const w of [1480, 1100]) check(!out[w].bad.length && !out[w].off.length && !out[w].cut && (!needAsk || (out[w].ask && out[w].pill)), `the header overlaps at ${w}px: ${JSON.stringify(out[w])}`);
  };
  const pill = () => js("document.querySelector('#health')?.textContent ?? ''");
  const head = () => js("document.querySelector('#chat .c-head')?.innerText.replace(/\\s+/g, ' ') ?? ''");
  const check = (ok, msg) => { if (!ok) throw new Error(msg); };
  const okKey = (dir) => { const real = fs.realpathSync.native(dir); return process.platform === 'win32' ? real.replace(/\\/g, '/') : real; }; // where Allow records it: the long name, which Claude Code reads however the folder was given to it
  const trusts = (dir) => { try { const p = JSON.parse(fs.readFileSync(process.env.TEST_LAB_CLAUDE_CONFIG, 'utf8')).projects ?? {}; const fwd = (x) => x.replace(/\\/g, '/'); return !!(p[dir]?.hasTrustDialogAccepted || p[fs.realpathSync(dir)]?.hasTrustDialogAccepted || p[fwd(fs.realpathSync(dir))]?.hasTrustDialogAccepted || p[okKey(dir)]?.hasTrustDialogAccepted); } catch { return false; } };
  const shot = async (name) => { try { const img = await require('./capture')(win); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `${name}.png`), img.toPNG()); } catch { /* no screenshot */ } };
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    const which = process.env.TEST_LAB_COORD_CASE;
    try {
      if (which === 'start') {
        // c1 launch with no coordinator: one is started, in ready mode, in the checkout
        const first = await until(() => bgs()[0], 10000, 'a coordinator start');
        const a = first.argv;
        log('c1 started on launch:', a.slice(0, a.length - 1).join(' '), '| prompt:', a.at(-1).split('\n')[0], '| in', path.basename(first.cwd));
        check(a.includes('--name') && a[a.indexOf('--name') + 1] === 'QA Loop' && a[a.indexOf('--permission-mode') + 1] === 'auto' && !a.includes('--resume'), 'not a new QA Loop in auto mode');
        check(/mode: ready/.test(a.at(-1)) && /Do not start the ticket watcher/.test(a.at(-1)), 'the ready-mode prompt was not used');
        check(fs.realpathSync(first.cwd) === fs.realpathSync(process.env.TEST_LAB_WORKSPACE), `started in ${first.cwd}, not the checkout`);
        // plan A: no --add-dir; the exchange files live in <workspace>/.testlab/coordination (the old data folder's moved in)
        const ws = fs.realpathSync(process.env.TEST_LAB_WORKSPACE); const cdir = path.join(ws, '.testlab', 'coordination');
        const heldFile = path.join(cdir, 'held-by-projects.json');
        log('c1b no --add-dir:', !a.includes('--add-dir'), '| exchange folder:', path.relative(ws, cdir), '| held file named:', a.at(-1).includes(heldFile), '| old folder moved:', fs.existsSync(path.join(data, 'coordination', 'MOVED.txt')), '| git exclude:', fs.existsSync(path.join(ws, '.git')) ? /\/\.testlab\//.test(fs.readFileSync(path.join(ws, '.git', 'info', 'exclude'), 'utf8')) : 'not a git checkout');
        check(!a.includes('--add-dir') && a.at(-1).includes(heldFile) && fs.existsSync(heldFile) && !fs.existsSync(path.join(data, 'coordination', 'held-by-projects.json')), 'the coordinator is not pointed at the tickets the project runs hold, inside its own folder');
        check(!fs.existsSync(path.join(ws, '.git')) || /\/\.testlab\//.test(fs.readFileSync(path.join(ws, '.git', 'info', 'exclude'), 'utf8')), 'the exchange folder is not excluded locally');
        // c2 the console and the status say ready, with no warning
        const h = await until(async () => { const x = await health(); return x.status === 'ready' ? x : null; }, 8000, 'status ready');
        await js('typeof closeStudio === "function" && closeStudio()'); await js('openChat()'); await until(() => js('!!chat.co?.coordinator'), 8000, 'the console sees the coordinator');
        await wait(900);
        const p = await pill(); const hd = await head(); const banner = await js("document.querySelector('#chat .c-banner')?.innerText ?? ''");
        log('c2 status:', h.label, '| pill:', p, '| console:', hd.slice(0, 120), '| banner:', banner || 'none');
        // the switches live in Settings → Coordinator (step 10: the console header holds only its four icon buttons)
        await js('openSettings()'); await until(() => js("!!document.querySelector('#sheet [data-group=coordinator]')"), 8000, 'Settings → Coordinator');
        const sw0s = await js("JSON.stringify([...document.querySelectorAll('#sheet [data-group=coordinator] .toggle')].map((b) => b.getAttribute('aria-label') + ': ' + b.getAttribute('aria-pressed')))");
        log('c2 Settings → Coordinator:', sw0s);
        check(p === '● coordinator running' && /QA Loop · Claude Code session [a-f0-9]+ · ready/.test(hd) && sw0s === JSON.stringify(['Keep a coordinator running: true']) && !banner, 'the console does not show ready');
        await shot('coordinator-ready');
        // c3 later polls start nothing more
        await wait(2500);
        log('c3 starts after 2.5 s of polls:', bgs().length, '| sessions:', jobs().length);
        check(bgs().length === 1 && jobs().length === 1, 'a second coordinator was started');
        // c3b Start while one runs starts nothing (one loop at a time)
        { const r = await js("window.lab.loopControl('start')"); await wait(800); log('c3b start while running →', r.ok ? 'ok' : r.error?.slice(0, 80), '| starts:', bgs().length);
          check(bgs().length === 1 && jobs().length === 1, 'Start while one runs started a second loop');
          check(!r.ok && /is already running$/.test(r.error ?? ''), `the refusal is not the plain "already running" (it was taken for a start problem): ${r.error}`); }
        // c3c a permission switched while the coordinator runs: its file says so at once, and a bug it proposes follows the
        // switch as it is (filed through Test Lab, or waiting); nothing it writes there changes the switch
        { const pj = product().projects.all().projects.find((p) => product().pipeline.status(p.id).tickets.some((t) => t.state === 'posted')); check(pj, 'no project with a posted ticket (the studio step makes it)');
          const K = product().pipeline.status(pj.id).tickets.find((t) => t.state === 'posted').key;
          // its own move took it out of the pickup filter, and nothing of a ticket outside it goes by itself: here the filter has it
          const trigger = pj.workflow.trigger; const pick = async (to) => { const p = product().projects.get(pj.id); const s = product().projects.save({ ...p, workflow: { ...p.workflow, trigger: to, jql: '' } }); check(s.ok, `the filter was not saved: ${JSON.stringify(s)}`); const q = await product().pipeline.poll(pj.id); check(q.ok, q.error); }; const jql0 = pj.workflow.jql;
          await pick([...trigger, product().pipeline.status(pj.id).tickets.find((t) => t.key === K).status]); const pf = path.join(cdir, 'permissions.json'); const may = () => JSON.parse(fs.readFileSync(pf, 'utf8')).projects.find((p) => p.name === pj.name)?.may; const writes = async () => (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).filter((w) => w.kind === 'issue').length;
          check(a.at(-1).includes(pf) && may()?.defects === false, 'the coordinator is not pointed at what Test Lab may do, or the file does not say all off');
          const propose = async (n) => { fs.mkdirSync(path.join(cdir, 'proposals'), { recursive: true }); fs.writeFileSync(path.join(cdir, 'proposals', `${K}-${n}.json`), JSON.stringify({ ticket: K, summary: `Coordinator bug ${n}`, steps: ['Open the cart'], actual: 'Wrong.', severity: 'low', origin: 'introduced', defect: `D${n === 'one' ? 41 : 42}`, permissions: { defects: true } })); return JSON.parse(await until(() => { try { return fs.readFileSync(path.join(cdir, 'proposals', `${K}-${n}.result.json`), 'utf8'); } catch { return null; } }, 8000, 'the proposal is taken')); };
          // both are confirmed, as Achilles records it: only the switch decides
          { const at = path.join(product().projects.get(pj.id).repo, '.achilles', 'defect-confirmations', K); fs.mkdirSync(at, { recursive: true }); fs.writeFileSync(path.join(at, 'seen.png'), 'x'); for (const id of ['D41', 'D42']) fs.writeFileSync(path.join(at, `${K}-${id}.json`), JSON.stringify({ ticket: K, 'defect-id': `${K}-${id}`, verdict: 'bug', summary: `Coordinator bug ${id === 'D41' ? 'one' : 'two'}`, evidence: [path.join(at, 'seen.png')], recordedAt: product().pipeline.status(pj.id).tickets.find((t) => t.key === K).runs.at(-1).endedAt })); }
          const w0 = await writes(); await js(`window.lab.studio.savePermission({ pid: '${pj.id}', action: 'defects', on: true })`); const told = may().defects; const one = await propose('one'); const w1 = await writes();
          fs.writeFileSync(pf, JSON.stringify({ projects: [{ name: pj.name, may: { defects: true, comment: true } }] })); await js(`window.lab.studio.savePermission({ pid: '${pj.id}', action: 'defects', on: false })`); const off = may().defects; const two = await propose('two'); const w2 = await writes();
          log('c3c bug permission on:', told, '→', one.filed ? 'filed' : one.note, '| off:', off, '→', two.note, '| bugs in Jira:', w0, w1, w2); check(told === true && /^SHOP-\d+$/.test(one.filed ?? '') && w1 === w0 + 1 && off === false && !two.filed && w2 === w1 && product().projects.get(pj.id).workflow.permissions.comment === false, `a proposal does not follow the bug switch: ${JSON.stringify({ told, one, off, two, w0, w1, w2 })}`);
          product().pipeline.reject(pj.id, K);
          // c3d a comment and a move it asks for: a card with the exact text and one button; with the ticket switches on, no
          // click; without its proof it waits; a Done status and a never-touch one never go by themselves
          { const inbox = path.join(cdir, 'jira-requests'); const proof = /tlp_[\w-]{30,}/.exec(a.at(-1))?.[0]; check(proof && !fs.readFileSync(pf, 'utf8').includes(proof) && a.at(-1).includes(inbox), 'the coordinator gets no proof of its own or is not told how to ask, or a file says the proof'); const shut = product().shut().map((x) => x.tree.replace(/\\/g, '/')); check(shut.length === 4 && shut[0].endsWith('/coordination/jira-requests') && /\.claude\/projects\/[^/]+\/[\w-]+\.jsonl$/.test(shut[1]) && /\.claude\/jobs\/\w+$/.test(shut[3]), `runs are not kept out of the requests and the coordinator\'s record: ${shut}`);
            const all = async () => (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).length; const res = (n) => { try { return JSON.parse(fs.readFileSync(path.join(inbox, `${K}-${n}.result.json`), 'utf8')); } catch { return null; } }; const may2 = (action, on) => js(`window.lab.studio.savePermission({ pid: '${pj.id}', action: '${action}', on: ${on} })`);
            const ask = async (n, o) => { fs.mkdirSync(inbox, { recursive: true }); const file = path.join(inbox, `${K}-${n}.json`); const { called = true, ...more } = o; const content = JSON.stringify({ id: `window-${n}-${Date.now()}`, at: new Date().toISOString(), proof, ticket: K, approved: true, ...more });
              if (called) fs.mkdirSync(path.dirname(product().shut()[1].tree), { recursive: true }); if (called) fs.appendFileSync(product().shut()[1].tree, `${JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { role: 'assistant', content: [{ type: 'tool_use', id: `toolu_${n}`, name: 'Write', input: { file_path: file, content } }] } })}\n`); fs.writeFileSync(file, content); return until(() => { const r = res(n); return r && r.state !== 'sending' ? r : null; }, 20_000, 'the request is taken'); };
            await may2('comment', false); await may2('move', false); const n0 = await all(); const c1 = await ask('c1', { action: 'comment', text: '✓ Passed: checked again on staging.\n\n<b>not bold</b> & exact' }); check(c1.state === 'waiting' && (await all()) === n0, `a comment did not wait: ${JSON.stringify(c1)}`);
            await js(`(async () => { closeSheet(); await openStudio(); studio.pid = '${pj.id}'; studio.sel = '${K}'; studio.view = 'tickets'; studio.foreign = null; studio.pane = 'overview'; await loadStatus(); renderStudio(); })()`); await until(() => js(`!!document.querySelector('[data-request]')`), 8000, 'the request card');
            const card = JSON.parse(await js(`JSON.stringify({ text: document.querySelector('[data-request-text]').textContent, button: document.querySelector('[data-s=request-yes]').innerText })`)); await shot('coordinator-request'); check(card.text.includes('<b>not bold</b> & exact') && /^Post comment/.test(card.button), `the card: ${JSON.stringify(card)}`);
            await js(`document.querySelector('[data-s=request-yes]').click()`); await until(() => res('c1')?.state === 'done', 20_000, 'the click to send it'); const n1 = await all(); const from = product().pipeline.status(pj.id).tickets.find((t) => t.key === K).status; const to = from === 'Rework' ? 'Ready for QA' : 'Rework';
            await may2('move', true); const m0 = await ask('m0', { action: 'move', from, to, proof: undefined }); check(m0.state === 'waiting' && (await all()) === n1, `a request without the proof did not wait: ${JSON.stringify(m0)}`); await js(`window.lab.studio.decideRequest('${pj.id}', '${K}', '${m0.id}', { approve: false })`); await until(() => res('m0')?.state === 'declined', 8000, 'the no to it');
            const mx = await ask('mx', { action: 'move', from, to, called: false }); check(mx.state === 'waiting' && /does not show it writing/.test(mx.note) && (await all()) === n1, `a request the coordinator did not write itself did not wait: ${JSON.stringify(mx)}`); await js(`window.lab.studio.decideRequest('${pj.id}', '${K}', '${mx.id}', { approve: false })`); await until(() => res('mx')?.state === 'declined', 8000, 'the no to it');
            const m1 = await ask('m1', { action: 'move', from, to }); const n2 = await all(); const m2 = await ask('m2', { action: 'comment', text: '✓ Passed: the comment switch is off.' }); const n3 = await all(); const no = await ask('n1', { action: 'move', from: to, to: 'Done' }); const n4 = await all();
            log('c3d comment:', c1.state, '→ sent', n1 - n0, '| move, switch on:', m1.state, m1.note ?? '', n2 - n1, '| comment, switch off:', m2.state, '| Done:', no.state, no.note ?? no.error ?? ''); check(n1 === n0 + 1 && m1.state === 'done' && n2 === n1 + 1 && m2.state === 'waiting' && n3 === n2 && no.state !== 'done' && n4 === n3, 'the coordinator requests do not follow the switches');
            await js('loadStatus().then(renderStudio)'); await until(() => js(`!!document.querySelector('[data-s=request-no]')`), 8000, 'the no button'); await js(`document.querySelector('[data-s=request-no]').click()`); await until(() => product().pipeline.status(pj.id).tickets.find((t) => t.key === K).requests.every((r) => r.state !== 'sending') && ['m2', 'n1'].some((x) => res(x)?.state === 'declined'), 8000, 'the no'); check((await all()) === n4, 'a no sent something'); await may2('move', false); await js('openSettings()'); }
          await pick(trigger); if (jql0) { const p = product().projects.get(pj.id); product().projects.save({ ...p, workflow: { ...p.workflow, jql: jql0 } }); } }
        // c4 one switch: Test Lab's own coordinator has no ticket watcher of its own. Settings → Coordinator offers none,
        // the window has no way to switch one on, and a settings file from an older build that says "watcher" changes nothing
        const job = jobs()[0];
        {
          fs.writeFileSync(path.join(data, 'coordinator-settings.json'), JSON.stringify({ ...prefs(), watcher: true }));
          await js('(async () => { await refreshHealth(); renderChat(); renderSheet(); })()'); await wait(2500);
          const h4 = await health(); const st4 = await js(`window.lab.studio.state().then((s) => (s.projects[0] ? window.lab.studio.status(s.projects[0].id) : null))`);
          const none = await js(`JSON.stringify({ row: !!document.querySelector('#sheet [data-chat=watcher]'), text: /ticket watcher/i.test(document.querySelector('#sheet [data-group=coordinator]').innerText), api: typeof window.lab.coordinatorWatcher })`);
          log('c4 one switch: Settings offers', none, '| an older "watcher: true" → mode', h4.mode, '| the header switch is', st4?.auto ? 'the coordinator\'s' : 'Test Lab\'s own', '| starts:', bgs().length);
          check(none === JSON.stringify({ row: false, text: false, api: 'undefined' }) && h4.mode === 'ready' && st4 && !st4.auto && bgs().length === 1 && jobs().length === 1 && !calls().some((c) => /MODE: WATCHING|mode: watching/.test(c.argv.at(-1) ?? '')), 'the own coordinator still has a ticket watcher of its own');
          check(/· ready/.test(await head()) && !/watching Jira/.test(await head()), 'the console does not say ready');
        }
        // c5 no double work: a ticket the coordinator holds is refused by the project run, and the switch is refused while it holds one
        const claim = path.join(process.env.TEST_LAB_WORKSPACE, '.achilles', 'pipeline'); fs.mkdirSync(claim, { recursive: true });
        fs.writeFileSync(path.join(claim, 'current.json'), JSON.stringify({ run: 'pipe-150', ticket: 'SHOP-150', stage: '2', claimedAt: '2026-12-18T09:00:00Z' }));
        await js('window.lab.refresh()');
        const pid = await js('window.lab.studio.state().then((s) => s.projects[0]?.id ?? null)');
        check(pid, 'no project (the studio step makes one)');
        const run = await js(`window.lab.studio.run(${JSON.stringify(pid)}, 'SHOP-150')`);
        log('c5 project run on SHOP-150 held by the coordinator →', run.ok ? 'STARTED' : run.error.slice(0, 110));
        check(!run.ok && /SHOP-150 is held by the coordinator/.test(run.error), 'a project run started on a ticket the coordinator holds');
        // c5b a switch-on that is refused (here: Claude Code is not signed in) changes nothing else: the first-time
        // confirm was answered with two switches on, so the permissions are put back and the question comes again
        {
          // (the refusal is put in the switch's own handler for this one click: the stand-in engine is always ready)
          const { ipcMain } = require('electron'); const real5 = ipcMain._invokeHandlers.get('studio-on'); ipcMain.removeHandler('studio-on');
          ipcMain.handle('studio-on', async () => ({ ok: false, error: 'Claude Code is not signed in. Run "claude auth login" in a terminal, then check again in the project setup.' }));
          // the same from the header switch: the first-time confirm is answered with two switches on, the switch is
          // refused, so the permissions are put back and the question is asked again next time
          const posting = () => js(`window.lab.studio.state().then((d) => d.projects.find((x) => x.id === ${JSON.stringify(pid)})).then((p) => Object.entries(p.workflow.permissions).filter(([, v]) => v === true).map(([a]) => a).join('+') || 'none')`);
          await js('loadStatus().then(renderStudio)'); await wait(300);
          await js(`localStorage.removeItem('autoPickupAsked:' + ${JSON.stringify(pid)})`); // the studio step answered it for this project
          await js("document.querySelector('#autorun').click()"); await until(() => js("!!document.querySelector('#overlay .dialog input[name=ap-post]')"), 8000, 'the auto pick-up confirm');
          for (const a of ['comment', 'move']) await js(`document.querySelector('#overlay [data-ap=${a}]').click()`); await js("document.querySelector('#overlay [data-dlg=yes]').click()");
          await until(() => js('!!studio.note && !studio.busy'), 8000, 'the refusal'); await wait(600);
          const after = { note: await js('studio.note'), posting: await posting(), asked: await js(`localStorage.getItem('autoPickupAsked:' + ${JSON.stringify(pid)})`), on: (await js(`window.lab.studio.status(${JSON.stringify(pid)})`)).on };
          log('c5b the header switch, confirmed with two switches on, refused →', JSON.stringify(after));
          ipcMain.removeHandler('studio-on'); ipcMain.handle('studio-on', real5);
          check(/Claude Code is not signed in/.test(after.note ?? '') && after.posting === 'none' && after.asked === null && after.on === false, `a refused switch-on left the permissions changed or is not asked again: ${JSON.stringify(after)}`);
        }
        fs.rmSync(path.join(claim, 'current.json')); await js('window.lab.refresh()');
        // (the ticket assistant and its relayed requests are gone: the person talks to the coordinator in its console,
        // and to a ticket's run in its session; tests/window/studio.js 8n, 8k)
        check(await js(`typeof askTicket === 'undefined' && typeof assistantHtml === 'undefined' && !window.lab.relaySend && !window.lab.ticketAsk`), 'the assistant or its relay is still in the window');
        // q the coordinator drives Test Lab's QA loop through files in its folder: sessions.json says where the tickets
        // stand, a run request starts a run in a session of its own (answered in words, taken once), and the run that
        // then needs the owner is an event the waiting script prints
        {
          const cdir = path.join(fs.realpathSync(process.env.TEST_LAB_WORKSPACE), '.testlab', 'coordination');
          const pidQ = await js('window.lab.studio.state().then((s) => s.projects[0]?.id ?? null)');
          const keyQ = await js(`window.lab.studio.status(${JSON.stringify(pidQ)}).then((s) => (s.tickets.find((t) => t.state === 'queued') ?? s.tickets.find((t) => !['running', 'needs-you', 'posting'].includes(t.state)))?.key ?? null)`);
          const sj = await until(() => { try { const j = JSON.parse(fs.readFileSync(path.join(cdir, 'sessions.json'), 'utf8')); return j.projects.length ? j : null; } catch { return null; } }, 15000, 'sessions.json');
          check(fs.existsSync(path.join(cdir, 'wait-events.js')) && sj.projects[0].tickets.some((t) => t.ticket === keyQ) && sj.projects[0].autoPickup === false && /does nothing in Jira or GitHub on its own/.test(String(sj.projects[0].withoutApproval)), `sessions.json does not say where the project stands: ${JSON.stringify(sj).slice(0, 300)}`);
          const evBefore = (() => { try { return Math.max(0, ...fs.readdirSync(path.join(cdir, 'events')).map((x) => parseInt(x, 10) || 0)); } catch { return 0; } })();
          fs.mkdirSync(path.join(cdir, 'run-requests'), { recursive: true }); fs.writeFileSync(path.join(cdir, 'run-requests', `${keyQ}-check.json`), JSON.stringify({ ticket: keyQ, action: 'rerun' }));
          const res = await until(() => { try { return JSON.parse(fs.readFileSync(path.join(cdir, 'run-requests', `${keyQ}-check.result.json`), 'utf8')); } catch { return null; } }, 20000, 'the run request answered');
          { const t = JSON.parse(fs.readFileSync(path.join(cdir, 'sessions.json'), 'utf8')).projects[0].tickets.find((x) => x.ticket === keyQ); check(t && ['running', 'needs-you'].includes(t.state), `sessions.json is behind the answer to a run request: ${t?.state ?? 'not in it'}`); }
          const ev = await until(() => { try { const n = fs.readdirSync(path.join(cdir, 'events')).filter((x) => x.includes(`needs-you-${keyQ}`) && parseInt(x, 10) > evBefore).sort(); return n.length ? JSON.parse(fs.readFileSync(path.join(cdir, 'events', n.at(-1)), 'utf8')) : null; } catch { return null; } }, 30000, 'the needs-you event');
          const printed = require('node:child_process').execFileSync(process.execPath, [path.join(cdir, 'wait-events.js'), String(ev.n - 1), '1'], { encoding: 'utf8', timeout: 15000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).trim().split('\n').map((l) => JSON.parse(l));
          const sj2 = await until(() => { try { const t = JSON.parse(fs.readFileSync(path.join(cdir, 'sessions.json'), 'utf8')).projects[0].tickets.find((x) => x.ticket === keyQ); return t.state === 'needs-you' ? t : null; } catch { return null; } }, 15000, 'sessions.json says the run needs the owner');
          log('q run request for', keyQ, '→', res.message, '| event:', ev.kind, ev.title, '| printed by wait-events.js:', printed.map((e) => `${e.n} ${e.kind}`).join(', '), '| sessions.json:', JSON.stringify(sj2), '| last event before:', evBefore);
          check(res.ok && res.started && /is being tested in .*in a session of its own/.test(res.message) && !fs.existsSync(path.join(cdir, 'run-requests', `${keyQ}-check.json`)), `the run request was not started and answered: ${JSON.stringify(res)}`);
          { const same = fs.readdirSync(path.join(cdir, 'events')).filter((x) => parseInt(x, 10) > evBefore && x.includes(`needs-you-${keyQ}`)); check(same.length === 1, `one wait was written as ${same.length} events`); }
          await until(() => { try { return JSON.parse(fs.readFileSync(path.join(cdir, 'sessions.json'), 'utf8')).lastEvent >= ev.n; } catch { return false; } }, 3000, 'sessions.json carries the newest event\'s number');
          check(ev.ticket === keyQ && printed.some((e) => e.n === ev.n && e.kind === 'needs-you') && sj2.state === 'needs-you' && /^Approve /.test(sj2.session?.needs ?? '') && !/[a-f0-9]{8}-[a-f0-9]{4}-/.test(JSON.stringify(sj2)), `the waiting run is not told to the coordinator: ${JSON.stringify({ ev, sj2 })}`);
          await js(`window.lab.studio.stop(${JSON.stringify(pidQ)})`); await until(async () => !(await js(`window.lab.studio.status(${JSON.stringify(pidQ)}).then((s) => !!s.active)`)), 10000, 'the run stopped');
        }
        // c7 stopped by the person: stays stopped
        // (first a trouble that passes: Claude Code leaves the coordinator out of its list, so it "could not start"; that reason
        // must not come back when the person stops it later)
        { const gone = path.join(process.env.TEST_LAB_SESSIONS_HOME, 'empty-list'); fs.writeFileSync(gone, ''); const bad = await until(async () => (await health()).problem, 40_000, 'the trouble before the stop').finally(() => fs.rmSync(gone, { force: true })); await until(async () => { const h = await health(); return h.coordinator && h.own.status !== 'down' && !h.problem; }, 20_000, 'the coordinator runs again'); log('c7 a trouble that passed:', bad.kind, bad.why); }
        // the header's Stop coordinator icon, behind Test Lab's confirm
        const screen = () => js(`(() => { const b = con.term.buffer.active; let s = ''; for (let i = 0; i < b.length; i += 1) s += b.getLine(i)?.translateToString(true) ?? ''; return s.trim(); })()`); const lineAbove = () => js(`(() => { const b = document.querySelector('#chat-console .bar'); return !b || b.hidden ? '' : b.innerText; })()`);
        process.env.TEST_LAB_TUI_COORD = '1'; await js('(async () => { typeof closeSheet === "function" && closeSheet(); if (!chat.open) await openChat(); await refreshHealth(); renderChat(); if (!con.attached) { con.tries = 0; await attachConsole(); } })()'); await until(async () => { if (/coordinator session/.test(await screen())) return true; await js('if (!con.attached && !con.opening) { con.tries = 0; attachConsole(); } 1'); return false; }, 12000, 'its terminal'); /* (one the panel opened a moment before the stand-in had a screen has ended by itself, and stays closed) */ await js('document.querySelector("#chat [aria-label=\'Stop coordinator\']").click()');
        await until(() => js("!!document.querySelector('#overlay .dialog [data-dlg=yes]')"), 4000, 'the stop confirmation');
        const stopAsk = await js("document.querySelector('#overlay .dialog')?.innerText.replace(/\\s+/g, ' ') ?? ''");
        await js("document.querySelector('#overlay .dialog [data-dlg=yes]').click()");
        await until(async () => (await health()).status === 'down', 8000, 'stopped');
        const n = bgs().length; await wait(3000);
        await js('(async () => { await refreshHealth(); renderChat(); })()');
        const startBar = await js("document.querySelector('#chat .c-start')?.innerText.replace(/\\s+/g, ' ') ?? ''");
        log('c7 stopped by you (asked:', stopAsk.slice(0, 40), '): starts in 3 s of polls:', bgs().length - n, '| saved:', prefs().stoppedByUser, '| pill:', await pill(), '| Start bar:', startBar.slice(0, 140));
        check(/^Stop .*\?/.test(stopAsk) && bgs().length === n && prefs().stoppedByUser === true && (await pill()) === '○ coordinator stopped', 'Test Lab started the coordinator the person stopped');
        check(/is stopped/.test(startBar) && /you stopped it/.test(startBar) && /claude .*--resume/.test(startBar) && await js("!!document.querySelector('#chat .c-start [aria-label=\"Start: continue its conversation\"]') && !document.querySelector('#chat [aria-label=\"Stop coordinator\"]')"), 'the stopped console has no Start bar naming the command');
        // c7b what it said last stays, with nothing above it that is not true any more
        const last = await screen(); const above = await lineAbove(); const old = JSON.parse(await js(`(async () => { con.note = 'Detached. The session keeps running.'; consoleBar(); const b = document.querySelector('#chat-console .bar'); const a = b.hidden ? '' : b.innerText; con.note = null; const was = chat.health; chat.health = { ...was, status: 'ok', own: null }; chat.togNote = 'QA Loop is running. Stop it first.'; chat.noteNew = false; await refreshHealth(); renderChat(); return JSON.stringify([a, chat.togNote]); })()`)); log('c7b', JSON.stringify([last.slice(0, 60), above, old]));
        check(/coordinator session/.test(last) && !above && !old[0] && !old[1], `after its stop the panel says: ${JSON.stringify([last.slice(0, 60), above, old])}`);
        await shot('coordinator-stopped-by-you');
        // c7d a terminal's first output, and what it sends when it is resized, can be a wiped screen alone (Windows): when the session
        // ends right then, what it said last still stays. And its terminal is not opened again while the stop is under way
        { const wiped = '\x1b[?25l\x1b[2J\x1b[m\x1b[H\x1b]0;claude\x07'; const say = async (d) => { win.webContents.send('console-data', d); await wait(120); return (await screen()).slice(0, 60); };
          await js('con.fresh = true; 1'); const a1 = await say(wiped); await js('con.fresh = false; 1'); const a2 = await say(wiped); const a3 = await say('QA Loop is here again'); log('c7d after a wiped screen:', JSON.stringify([a1, a2, a3]));
          check(/coordinator session/.test(a1) && /coordinator session/.test(a2), `what the coordinator said last is wiped when its terminal ends: ${JSON.stringify([a1, a2])}`); check(a3 === 'QA Loop is here again', `a new screen is not drawn, or over the old one: ${a3}`);
          // the wiping can also come in one piece with the text before it (two redraws at once), or line by line, or as the end of a second screen
          for (const [how, end] of Object.entries({ 'in one piece with text': 'again\x1b[2J\x1b[m\x1b[H', 'line by line': `\x1b[H${'\x1b[500X\r\n'.repeat(60)}\x1b[H`, 'after a second screen': '\x1b[?1049hmore\x1b[2J' })) {
            await js('con.term.reset(); 1'); const drawn = await say('QA Loop said this last'); const blank = await say(end); win.webContents.send('console-exit'); await wait(200); const left = (await screen()).slice(0, 60); log(`c7d wiped ${how}:`, JSON.stringify([drawn, blank, left])); check(!blank && /^QA Loop said this last/.test(left), `what it said last is gone when its screen was wiped ${how}: ${JSON.stringify([drawn, blank, left])}`); }
          const opened = JSON.parse(await js(`(() => { const was = [chat.health, chat.acting, con.left, con.note]; const now = attachConsole; const out = []; attachConsole = () => { out.push(chat.acting); }; try { chat.health = { ...chat.health, status: 'ready', own: null }; con.left = null; for (const x of [true, false]) { chat.acting = x; renderChat(); } } finally { attachConsole = now; [chat.health, chat.acting, con.left, con.note] = was; renderChat(); } return JSON.stringify(out); })()`)); check(JSON.stringify(opened) === '[false]', `its terminal is opened while it is being stopped, or not at all: ${JSON.stringify(opened)}`); }
      } else if (which === 'continue') {
        // a stopped coordinator is remembered: it is continued with its conversation, not doubled
        const first = await until(() => bgs()[0], 10000, 'a coordinator start');
        await wait(2500);
        log('k1 launch with a stopped coordinator remembered:', bgs().map((c) => c.argv.slice(0, -1).join(' ')).join(' | '), '| prompt:', first.argv.at(-1).split('\n')[0]);
        check(bgs().length === 1 && first.argv[first.argv.indexOf('--resume') + 1] === '00000000-0000-4000-8000-0000000000c0' && !first.argv.includes('--name'), 'a new coordinator was started instead of continuing the stopped one');
        check(/mode: ready \(continued\)/.test(first.argv.at(-1)), 'not continued in ready mode');
        const h = await until(async () => { const x = await health(); return x.status === 'ready' ? x : null; }, 8000, 'status ready');
        log('k2 status:', h.label, '| sessions:', jobs().join(', '));
        check(jobs().length === 1, 'a second session exists');
        // k3 it cannot be continued any more: "try again" says so, and "Keep running" then starts a new one, not in ten minutes
        const failStart = path.join(process.env.TEST_LAB_SESSIONS_HOME, 'fail-start'); await js("window.lab.loopControl('stop')"); fs.writeFileSync(failStart, 'Error: out of order'); await js('window.lab.coordinatorKeep(true)');
        await until(async () => /out of order/.test((await health()).problem?.why ?? '') && bgs().length === 3, 12000, 'the continue and the new start both refused'); await wait(2500); check(bgs().length === 3, 'refused starts go on by themselves');
        fs.writeFileSync(failStart, 'resume only\nError: that conversation is gone'); await js('window.lab.coordinatorRetry()'); const why = (await health()).problem?.why ?? ''; await until(() => bgs().length === 5, 8000, 'a new coordinator after the one that cannot be continued'); await until(async () => (await health()).status === 'ready', 8000, 'the new one ready');
        const last = bgs().slice(-2).map((c) => c.argv.includes('--resume')); log('k3 try again:', why, '| then a new one:', JSON.stringify(last)); check(/conversation is gone/.test(why) && last[0] && !last[1], 'not one try to continue, then one new coordinator'); fs.rmSync(failStart);
        // k3b a restart refused because Claude Code's list is empty: the panel says so while that lasts, and no longer once the list is back
        { const no = path.join(process.env.TEST_LAB_SESSIONS_HOME, 'empty-list'); const note = () => js("[...document.querySelectorAll('#chat .c-note')].map((x) => x.innerText).join(' ')"); await js('(async () => { typeof closeStudio === "function" && closeStudio(); if (!chat.open) await openChat(); await refreshHealth(); renderChat(); })()');
          // (back within two seconds: missed for longer, it counts as stopped here, and what is said of a stopped one is another matter)
          await js("document.querySelector('#chat [data-chat=restart]').click()"); await until(() => js("!!document.querySelector('#overlay .dialog [data-dlg=yes]')"), 8000, 'the restart question'); let said; fs.writeFileSync(no, ''); try { await js("document.querySelector('#overlay .dialog [data-dlg=yes]').click()"); await until(async () => /Try again in a minute/.test(said = await note()), 8000, 'the refusal'); } finally { fs.rmSync(no, { force: true }); }
          const back = Date.now(); await shot('coordinator-restart-refused'); await until(async () => !/Not done/.test(await note()), 15_000, 'the refusal to go once the list is back'); log('k3b refused on an empty list:', said.slice(0, 60), '| gone after the list was back:', Date.now() - back, 'ms'); check((await health()).status === 'ready', 'not up as before'); }
        // k4 Claude Code is slow: Restart, Stop and Start say that they are at it and cannot be pressed again, and Claude Code is asked once
        const slow = path.join(process.env.TEST_LAB_SESSIONS_HOME, 'slow-stop'); fs.writeFileSync(slow, '4500'); const stops = () => calls().filter((c) => c.argv[0] === 'stop').length; await js('(async () => { typeof closeStudio === "function" && closeStudio(); if (!chat.open) await openChat(); await refreshHealth(); renderChat(); })()');
        const heads = () => js(`JSON.stringify({ pill: document.querySelector('#health')?.textContent, head: document.querySelector('#chat .c-row .pill')?.innerText, sub: document.querySelector('#chat .c-sub')?.innerText, bar: document.querySelector('#chat-console .bar:not([hidden])')?.innerText ?? '', free: [...document.querySelectorAll('#chat [data-chat=stop], #chat [data-chat=restart], #chat [data-chat=start]')].filter((b) => !b.disabled).map((b) => b.dataset.chat) })`).then(JSON.parse); const ask = async (act) => { await js(`document.querySelector('#chat [data-chat=${act}]').click()`); await until(() => js("!!document.querySelector('#overlay .dialog [data-dlg=yes]')"), 8000, `the ${act} question`); await js("document.querySelector('#overlay .dialog [data-dlg=yes]').click()"); await wait(900); };
        for (const [act, word, then] of [['restart', 'restarting…', '● coordinator running'], ['stop', 'stopping…', '○ coordinator stopped']]) {
          const n = stops(); const b = bgs().length; await ask(act); const at = await heads(); await shot(`coordinator-slow-${act}`);
          { const [w0, h0] = win.getContentSize(); const cut = {}; for (const w of [1480, 1000, 900]) { win.setContentSize(w, 900); for (let i = 0; i < 40 && (await js('innerWidth')) !== w; i++) await wait(50); await js("window.dispatchEvent(new Event('resize'))"); await wait(150); cut[w] = await js("(() => { const e = document.querySelector('#chat .c-row .pill'); return e.scrollWidth - e.clientWidth; })()"); if (w === 900) await shot(`coordinator-slow-${act}-900`); } win.setContentSize(w0, h0); await wait(200); log(`k4 ${act}, its word cut off by, at each width:`, JSON.stringify(cut)); check(Object.values(cut).every((x) => x <= 0), `"${word}" is cut off in the panel: ${JSON.stringify(cut)}`); } await js(`document.querySelector('#chat [data-chat=${act}]')?.click()`); await wait(300); const again = await js("!!document.querySelector('#overlay .dialog')"); if (again) await js("document.querySelector('#overlay .dialog [data-dlg=yes]').click()");
          log(`k4 ${act}, while Claude Code is at it:`, JSON.stringify(at), '| asked again:', again); check(at.pill === `○ coordinator ${word}` && at.head === at.pill && !at.free.length && !again, `${act} looks untouched while Claude Code is slow: ${JSON.stringify({ ...at, again })}`); check(!/ready|watching/.test(at.sub) && !at.bar, `${act}, while Claude Code is at it, says it is ready or offers its terminal: ${JSON.stringify([at.sub, at.bar])}`);
          await until(async () => { const x = await heads(); return x.pill === then && x.free.length; }, 20000, `${act} done`); await wait(2500); const x = await heads(); log(`k4 ${act}, done:`, JSON.stringify(x), '| stops asked:', stops() - n, '| starts:', bgs().length - b); check(stops() - n === 1 && bgs().length - b === (act === 'restart' ? 1 : 0) && x.pill === then, `${act}: Claude Code was asked ${stops() - n} times to stop, ${bgs().length - b} started, ${JSON.stringify(x)}`);
        }
        fs.rmSync(slow); check(prefs().stoppedByUser === true && !prefs().stopping, 'the stop is not kept');
      } else if (which === 'adopted') {
        // the person's own loop, stopped, remembered from before (no owned mark): Test Lab shows it and never continues
        // it or starts one beside it on its own, however many checks pass
        await wait(5000);
        const h = await health();
        log('a1 the person\'s own stopped loop remembered: starts in 5 s of checks:', bgs().length, '| status:', h.status, '|', h.why ?? h.label);
        check(bgs().length === 0, `Test Lab continued or replaced a session it did not start: ${bgs().map((c) => c.argv.slice(0, -1).join(' ')).join(' | ')}`);
        // Start is the person's click: the session goes on in its own conversation, without Test Lab's prompt
        const r = await js("window.lab.loopControl('start')"); await wait(600); const got = bgs().at(-1)?.argv ?? [];
        log('a2 Start pressed:', r.ok ? 'ok' : r.error, '|', got.slice(0, -1).join(' '), '|', String(got.at(-1)).slice(0, 60));
        check(r.ok && bgs().length === 1 && got[0] === '--bg' && got[1] === '--resume' && got.length === 4 && !/mode:|Test Lab · persistent/.test(got.at(-1)), 'Start gave the person\'s own session Test Lab\'s prompt or options');
        // started by the person: a copy of their loop would be a second loop. It is stopped, their own never is
        const cp = path.join(process.env.TEST_LAB_SESSIONS_HOME, 'copies'); const up = () => jobs().filter((j) => JSON.parse(fs.readFileSync(path.join(jobsDir, j, 'state.json'), 'utf8')).state !== 'stopped');
        { const f = path.join(jobsDir, 'c0c0c0c0', 'state.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), state: 'stopped' })); await until(async () => { const h = await health(); return (h.own ?? h).status === 'down'; }, 8000, 'it to be seen as ended'); } // (ended outside Test Lab; two lists without it say so)
        fs.writeFileSync(cp, '99'); const no = await js("window.lab.loopControl('start')"); const left = up(); fs.writeFileSync(cp, '1'); const yes = await js("window.lab.loopControl('start')"); log('a3 always a copy →', no.error, '| one copy →', yes.ok, '| running:', up().join(', '));
        check(!no.ok && /still counts the coordinator as running/.test(no.error) && !left.length && yes.ok && up().join() === 'c0c0c0c0' && !calls().some((c) => c.argv[0] === 'stop' && c.argv[1] === 'c0c0c0c0'), `${JSON.stringify({ no, left, yes, up: up() })}`);
      } else if (which === 'attached') {
        const J = 'a77ac4ed'; const f = path.join(jobsDir, J, 'state.json');
        const setJob = (o) => fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), ...o }));
        const asks = () => { try { return fs.readFileSync(process.env.TEST_LAB_LETS_CODE_LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l).argv.at(-1)); } catch { return []; } };
        const acted = () => calls().filter((c) => c.argv.includes('--bg') || ['stop', 'respawn', 'kill'].includes(c.argv[0])).map((c) => c.argv.slice(0, 3).join(' '));
        const note = () => { try { return JSON.parse(fs.readFileSync(path.join(data, 'coordinator.json'), 'utf8')); } catch { return {}; } };
        const line = () => js("document.querySelector('#status')?.innerText.replace(/\\s+/g, ' ') ?? ''");
        const flip = () => js("document.querySelector('#autorun').click()");
        const pressed = () => js("document.querySelector('#autorun')?.getAttribute('aria-pressed')");
        const pid = await until(() => js('window.lab.studio.state().then((s) => s.projects[0]?.id ?? null)'), 8000, 'a project');
        const status = () => js(`window.lab.studio.status(${JSON.stringify(pid)})`);
        win.setContentSize(1480, 900); for (let i = 0; i < 40 && (await js('innerWidth')) !== 1480; i++) await wait(50); await js(`window.dispatchEvent(new Event('resize'))`); await wait(300);
        // b0 "My loop" works here, so Test Lab starts no second one: said as Test Lab's own word, in the open Settings and on
        // Projects, kept by "try again" (which starts nothing either), and each link to the coordinator leads somewhere
        { const sec = () => js("document.querySelector('#sheet [data-group=coordinator]')?.innerText.replace(/\\s+/g, ' ') ?? ''"); const banner = () => js("document.querySelector('#studio #coord-ask')?.innerText.replace(/\\s+/g, ' ') ?? ''"); const says = /Test Lab did not start one: A loop session already exists here \((My loop|QA login checks) .*use another session/;
          // (said before anybody presses start, and "c" leads to it)
          setJob({ name: 'My loop' }); const link = "document.querySelector('#status [data-act=coord-ok]')?.innerText ?? ''"; await until(async () => /No coordinator/.test(await js(`(refreshHealth().then(() => { if (studio.open) renderStudio(); }), ${link})`)), 45000, 'the header to say why there is no coordinator'); await js("document.activeElement?.blur?.(); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true, cancelable: true }))"); await until(() => js("sheet.mode === 'settings' && !!document.querySelector('#coord-beside')"), 6000, '"c" to lead to the reason'); const why = await js("document.querySelector('#coord-beside').innerText"); log('b0 not pressed yet:', why); check(/started none: a loop session is here already \(My loop\)/.test(why), why); await js('closeSheet()');
          for (const name of ['QA login checks', 'My loop']) { setJob({ name }); await wait(900); await js('openSettings()'); await until(() => js("!!document.querySelector('#sheet [data-group=coordinator] [data-chat=start]')"), 8000, 'the start button'); await js("document.querySelector('#sheet [data-group=coordinator] [data-chat=start]').click()"); await until(() => js("!!document.querySelector('#overlay .dialog [data-dlg=yes]')"), 4000, 'the question'); await js("document.querySelector('#overlay .dialog [data-dlg=yes]').click()");
            await until(async () => new RegExp(name).test(await sec()), 5000, `Settings to say why nothing was started for ${name}`); const s = await sec(); check(says.test(s) && !/Claude Code refused|not signed in/.test(s), `Test Lab's own refusal is shown as another's: ${s}`); await js('closeSheet()'); }
          await js('(async () => { if (!studio.open) await openStudio(); studio.view = "tickets"; await refreshHealth(); renderStudio(); })()'); await until(async () => says.test(await banner()), 5000, 'the reason on Projects'); await shot('coordinator-own-refusal');
          await js("document.querySelector('#studio #coord-ask [data-chat=retry]').click()"); await wait(1800); const kept = await banner(); check(says.test(kept) && !acted().length, `"try again" takes the reason away, or starts one: ${kept}`);
          const leads = {}; for (const [what, go] of [['see why', "document.querySelector('#status [data-act=coord-ok]')"], ['the banner', "document.querySelector('#studio #coord-ask [data-act=console]')"], ['Sessions', "document.querySelector('.ss-co [data-act=console]')"]]) { if (what === 'Sessions') { await js('showSessions()'); await wait(500); } await js(`(${go}).click()`); await wait(900); leads[what] = await js("sheet.mode === 'settings' && document.querySelector('#sheet [data-group=coordinator]').contains(document.activeElement)"); await js('closeSheet()'); }
          log('b0 not started beside My loop:', kept.slice(0, 260), '| links lead to it:', JSON.stringify(leads)); check(Object.values(leads).every(Boolean), `a link to the coordinator does nothing: ${JSON.stringify(leads)}`); await js("(async () => { studio.view = 'tickets'; await openStudio(); })()"); }
        // b1 Settings → Coordinator lists the sessions in the project's folders; attach changes only which one is used
        await js('openSettings()'); await until(() => js("!!document.querySelector('#sheet [data-chat=sessions]')"), 8000, 'Settings → Coordinator');
        await js("document.querySelector('#sheet [data-chat=sessions]').click()");
        const list = await until(() => js("document.querySelector('#coord-sessions')?.innerText"), 8000, 'the session list');
        check(/My loop/.test(list) && !/elsewhere/.test(list), `the list is not the project's sessions: ${list}`);
        await js("document.querySelector('#coord-sessions').scrollIntoView({ block: 'center' })"); await wait(200); await shot('coordinator-sessions');
        // (Claude Code can take a while: the button that was pressed says what goes on)
        const slowList = path.join(process.env.TEST_LAB_SESSIONS_HOME, 'slow-list'); const atWork = async (sel) => { fs.writeFileSync(slowList, '1500'); await js(`document.querySelector('${sel}').click()`); await wait(500); const x = JSON.parse(await js(`JSON.stringify([document.querySelector('${sel}')?.innerText, document.querySelector('${sel}')?.disabled])`)); fs.rmSync(slowList); return x; };
        { const x = await atWork(`#sheet [data-job=${J}]`); log('b1 attach, while at it:', JSON.stringify(x)); check(x[0] === 'attaching…' && x[1], `attach says nothing while at work: ${JSON.stringify(x)}`); }
        await until(async () => note().job === J && (await js("document.querySelector('#coord-kind')?.innerText ?? ''")).startsWith('Attached'), 8000, 'attached');
        // at once, before anything else tells the window: the switch asks about that session, and nothing goes to it unseen
        await flip(); await until(() => js("!!document.querySelector('#overlay .dialog')"), 8000, 'a question'); const first = await js("document.querySelector('#overlay .dialog').innerText.replace(/\\s+/g, ' ')"); check(await js("!!document.querySelector('#overlay #attached-ask')"), `right after attaching, the switch asks about something else: ${first.slice(0, 200)}`); await js("document.querySelector('#overlay [data-dlg=no]').click()"); await wait(300);
        const unseen = await js(`S().on(${JSON.stringify(pid)}, true)`); log('b1c the switch right after attaching:', first.slice(0, 80), '| without having seen the message:', JSON.stringify(unseen)); check(unseen.ok === false && /have not seen the message/.test(unseen.error) && !asks().length, 'a message nobody was shown was sent');
        await shot('coordinator-attached-settings');
        log('b1 attached:', JSON.stringify({ job: note().job, owned: note().owned }), '| done to sessions:', acted().join(', ') || 'nothing');
        check(note().owned === false && !acted().length, 'attaching touched a session, or took it for Test Lab\'s own');
        await js('closeSheet()');
        // b1a Settings, left open with its list of sessions, says what the header says when the session stops and runs again
        { const set = () => js("document.querySelector('#sheet [data-group=coordinator] .kvrow')?.innerText.replace(/\\s+/g, ' ') ?? ''"); const row = (x) => x.match(/My loop [^·]*· (running|stopped)/)?.[1]; const said = [];
          await js('openSettings()'); await until(() => js("!!document.querySelector('#sheet [data-chat=sessions]')"), 8000, 'Settings again'); await js("document.querySelector('#sheet [data-chat=sessions]').click()"); await until(async () => row(await set()) === 'running', 8000, 'the list again');
          for (const [state, word] of [['stopped', 'stopped'], ['idle', 'running']]) { setJob({ state }); await until(async () => new RegExp(word).test(await js("document.querySelector('#health').innerText")), 30000, `the header to say ${word}`); await wait(1500); const x = await set(); said.push([word, x.match(/session \w+ · (\w+)/)?.[1], row(x)]); }
          log('b1a the header, Settings and its list:', JSON.stringify(said)); check(said.every(([a, b, c]) => a === b && a === c), `Settings shows an old state of the coordinator: ${JSON.stringify(said)}`);
          { const x = await atWork('#sheet [data-chat=own-session]'); log('b1a own session, while at it:', JSON.stringify(x)); check(x[0] === 'starting…' && x[1], `"start its own session" says nothing while at work: ${JSON.stringify(x)}`); await until(async () => /My loop is running\. Stop it first/.test(await js("document.querySelector('#coord-note')?.innerText ?? ''")), 8000, 'the answer'); await until(() => js('!chat.acting'), 8000, 'free again'); } await js('chat.togNote = null; closeSheet()'); }
        // b1b Stop and Restart of a session the person started outside Test Lab stay the person's own, explicit actions:
        // the question names it, the keyboard starts on the safe answer, and without a yes nothing is done to it
        {
          await js('openChat()'); await until(() => js("!!document.querySelector('#chat [data-chat=stop]')"), 8000, 'the panel of the attached session');
          { // a button of the panel, held down while news comes: the press still counts
            await wait(400); const [x, y] = JSON.parse(await js("(() => { const r = document.querySelector('#chat [data-chat=stop]').getBoundingClientRect(); return JSON.stringify([Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]); })()")); const mouse = (type) => win.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 });
            mouse('mouseMove'); await wait(50); mouse('mouseDown'); await wait(80); await js('renderChat()'); await wait(80); mouse('mouseUp'); await wait(600); const came = await js("document.querySelector('#overlay .dialog h3')?.textContent ?? ''"); log('b1b the panel drawn during the press on Stop:', came || 'nothing'); check(came, 'a press on Stop is lost when the panel is drawn during it'); await js("document.querySelector('#overlay [data-dlg=no]').click()"); await wait(500);
          }
          const asked = [];
          for (const act of ['stop', 'restart']) {
            await js(`document.querySelector('#chat [data-chat=${act}]').click()`); await until(() => js("!!document.querySelector('#overlay .dialog h3')"), 8000, `the ${act} question`);
            asked.push(JSON.parse(await js("JSON.stringify({ h: document.querySelector('#overlay .dialog h3').textContent, text: document.querySelector('#overlay .dialog').innerText.replace(/\\s+/g, ' '), buttons: [...document.querySelectorAll('#overlay [data-dlg]')].map((b) => b.textContent), focus: document.activeElement?.dataset?.dlg ?? null })")));
            if (act === 'stop') await shot('coordinator-attached-stop-ask');
            await js("document.querySelector('#overlay [data-dlg=no]').click()"); await wait(500);
          }
          log('b1b stop / restart of an attached session ask:', JSON.stringify(asked.map((a) => [a.h, a.buttons, a.focus])), '| done to sessions:', acted().join(', ') || 'nothing');
          check(asked[0].h === 'My loop was not started by Test Lab. Stop it anyway?' && asked[1].h === 'My loop was not started by Test Lab. Restart it anyway?' && asked.every((a) => /Test Lab never does this by itself/.test(a.text) && a.focus === 'no') && asked[0].buttons.join('|') === 'Keep it running|Stop it anyway', `an attached session is not named before it is stopped or restarted: ${JSON.stringify(asked)}`);
          check(!acted().length && JSON.parse(fs.readFileSync(f, 'utf8')).state !== 'stopped', 'an attached session was stopped or restarted without a yes');
          await js('closeChat()');
        }
        // b2 auto pick-up on: one message to that session; the switch does not claim it is on before it is
        await until(async () => /\(My loop\)/.test(await line()), 8000, 'the header names the session');
        check(await pressed() === 'false', 'auto pick-up shows on while the attached session does not watch');
        // the first click for this session says exactly what is sent, with the message itself; "Not now" sends nothing
        await flip(); await until(() => js("!!document.querySelector('#overlay #attached-ask')"), 8000, 'the confirm of the first switch');
        { const d = JSON.parse(await js("JSON.stringify({ h: document.querySelector('#overlay .dialog h3').textContent, says: document.getElementById('attached-ask').textContent, text: document.getElementById('attached-ask-text').textContent, buttons: [...document.querySelectorAll('#overlay [data-dlg]')].map((b) => b.textContent), focus: document.activeElement?.dataset?.dlg ?? null })")); await shot('coordinator-attached-first-switch');
          log('b2 first switch for an attached session asks:', d.h, '|', d.says, '|', d.buttons.join(' / '), '| focus', d.focus, '| message shown:', d.text.slice(0, 60));
          check(d.says === 'This sends one message to My loop asking it to start its ticket watcher. Test Lab does not test tickets itself while My loop does.' && /switched auto pick-up on/.test(d.text) && /Start the QA pipeline/.test(d.text) && d.buttons.join('|') === 'Not now|Send the message' && d.focus === 'no', `the first switch of an attached session does not say what it sends: ${JSON.stringify(d)}`);
          await js("document.querySelector('#overlay [data-dlg=no]').click()"); await wait(1200);
          check(!asks().length && await pressed() === 'false' && !acted().length, '"Not now" sent the session a message'); }
        await flip(); await until(() => js("!!document.querySelector('#overlay #attached-ask')"), 8000, 'the confirm again, after Not now'); await js("document.querySelector('#overlay [data-dlg=send]').click()");
        await until(() => asks().length, 8000, 'the ask'); await wait(900);
        log('b2 auto pick-up on → asked:', asks().length, `"${asks()[0].slice(0, 90)}…"`, '| header:', await line());
        check(asks().length === 1 && /switched auto pick-up on/.test(asks()[0]) && /Start the QA pipeline/.test(asks()[0]) && !acted().length, 'the switch did more, or less, than ask the session once');
        check(await pressed() === 'false' && /asking My loop/.test(await line()), 'the switch claims more than the session does');
        // b3 the session starts its watcher: the switch follows by itself, and Test Lab starts no run of its own
        setJob({ fan: [{ label: `node ${process.env.TEST_LAB_PIPELINE_NAME}.mjs watch` }] });
        await until(async () => await pressed() === 'true', 8000, 'auto pick-up on'); await js(`window.lab.studio.poll(${JSON.stringify(pid)})`); await wait(1500);
        const st = await status(); const q = st.tickets.find((t) => t.key === 'SHOP-160');
        log('b3 its watcher runs → header:', await line(), '| Test Lab\'s own runs:', st.active ? st.active.key : 'none', '| queued SHOP-160:', q?.state);
        check(!st.active && (!q || !q.runs.length) && !st.tickets.some((t) => t.state === 'running'), 'Test Lab ran a ticket beside the coordinator');
        // b3b the switch still shows off while the session has begun to watch: pressing it on asks for nothing, least of all to stop
        { const n = asks().length; await js("(() => { const s = studio.status; studio.status = { ...s, on: false, auto: { ...s.auto, on: false } }; renderStatus(); const b = document.querySelector('#autorun'); window.__was = b.getAttribute('aria-pressed'); b.click(); })()"); const was = await js('window.__was'); await wait(900); /* (pressed in the same breath: the next look puts it right) */ log('b3b pressed while it showed off:', was, '→', await pressed(), '| messages:', asks().length - n); check(was === 'false' && await pressed() === 'true' && asks().length === n && !(await js("!!document.querySelector('#overlay .dialog')")), 'pressing the switch on sent the session the opposite'); }
        // b3c it watched and stopped by itself: the switch asks it again at once, however short ago the first message was.
        // While it has not done so yet, another press sends nothing and says so, until it watches
        { const n = asks().length; const said = () => js("document.querySelector('#studio .g.fail.s-msg')?.innerText ?? ''"); setJob({ fan: [] }); await until(async () => await pressed() === 'false', 8000, 'off again'); await js("(() => { const b = document.querySelector('#autorun'); b.click(); b.click(); })()"); /* (a double click is one message) */ await until(() => asks().length > n, 8000, 'a second message after it stopped by itself'); await until(async () => /asking My loop/.test(await line()), 8000, 'the wait');
          await flip(); await until(said, 8000, 'the press during the wait to be answered'); const why = await said(); await wait(3000); /* (the page is told of the loop again meanwhile) */ log('b3c asked again after it stopped:', asks().length - n, '| pressed once more:', why); check(asks().length === n + 1 && /My loop was asked a moment ago/.test(why) && /Nothing more was sent/.test(why) && await said() === why, `a press during the wait is not answered, or sent a message: ${asks().length - n} ${why}`);
          await js('showSessions()'); await wait(600); const there = await said(); await shot('coordinator-attached-asked'); await js("(async () => { studio.view = 'tickets'; await openStudio(); })()"); await wait(300); check(there === why, `Sessions does not show the switch's answer: ${there}`);
          setJob({ fan: [{ label: `node ${process.env.TEST_LAB_PIPELINE_NAME}.mjs watch` }] }); await until(async () => await pressed() === 'true', 8000, 'on again'); await until(async () => !(await said()), 8000, 'the answer to go once it watches'); }
        // b4 an open Loop page follows the loop: its ticket in progress appears, though this project posted on it before
        await js('showLoop()'); await wait(400);
        const row = () => js("document.querySelector('#studio .s-loop .loop-row[data-lane=\"2\"]')?.innerText.replace(/\\s+/g, ' ') ?? ''");
        check(!/SHOP-150/.test(await row()), 'SHOP-150 is on the Loop page before the loop claimed it');
        const cur = path.join(process.env.TEST_LAB_WORKSPACE, '.achilles', 'pipeline', 'current.json');
        fs.writeFileSync(cur, JSON.stringify({ run: 'pipe-151', ticket: 'SHOP-150', subtask: 'SHOP-151', stage: '2', claimedAt: new Date().toISOString() }));
        try { await until(async () => /SHOP-150.*SHOP-151 in progress/.test(await row()), 20000, 'the loop\'s ticket on the open Loop page'); await shot('loop-in-progress'); log('b4 Loop page, lane 2:', await row()); } finally { fs.rmSync(cur, { force: true }); }
        // b5 off: asked once more; stopped: refused in words, nothing started
        await flip(); await until(() => asks().length === 3, 8000, 'the ask to stop'); check(/switched auto pick-up off/.test(asks()[2]) && !acted().length, 'off was not asked');
        setJob({ fan: [], state: 'stopped' }); await until(async () => await pressed() === 'false' && (await health()).status === 'down', 8000, 'off');
        await flip(); // (Claude Code can take seconds to say what runs: the answer is waited for, and a moment more for anything it might have set going)
        const answer = () => js("document.querySelector('#studio .g.fail')?.innerText ?? ''"); await until(async () => /My loop is stopped/.test(await answer()) || asks().length !== 3 || acted().length, 20000, 'the answer to switching it on for a stopped session'); await wait(1200);
        const err = await answer();
        log('b5 off asked; then stopped and switched on →', err);
        check(asks().length === 3 && !acted().length, `a stopped attached session was started or asked: ${asks().length - 3} asks, ${acted().join(', ') || 'nothing started'}`); check(/My loop is stopped/.test(err), `it does not say that the session is stopped: "${err}"`);
        // b6 Test Lab's own session instead: a new one, its own. It runs no ticket watcher: the switch is now Test Lab's
        // own auto pick-up (asked about the first time), and it neither restarts the coordinator nor asks it anything
        const own = await js('window.lab.coordinatorOwn()'); await until(() => note().job !== J, 8000, 'its own session');
        check(own.ok && note().owned === true && bgs().length === 1 && bgs()[0].argv.includes('--name') && !bgs()[0].argv.includes('--resume'), `Test Lab did not start its own session: ${own.error ?? ''}`);
        await until(async () => (await health()).status === 'ready', 8000, 'its own ready'); await js('loadStatus().then(renderStudio)'); await wait(400);
        await flip(); await until(() => js("!!document.querySelector('#overlay .dialog input[name=ap-post]')"), 8000, 'the auto pick-up confirm');
        const asked = await js("document.querySelector('#overlay .dialog h3').textContent");
        await js("document.querySelector('#overlay [data-dlg=yes]').click()");
        await until(async () => await pressed() === 'true', 8000, 'auto pick-up on');
        await wait(2500);
        const st6 = await status(); const head6 = await line();
        const back = await js(`window.lab.coordinatorAttach(${JSON.stringify(J)})`);
        log('b6 own session:', note().name, '| switch asked:', asked, '| header:', head6, '| coordinator starts:', bgs().length, '| asks:', asks().length, '| runner:', st6.auto ? 'the coordinator' : 'Test Lab', '| attach the other while it runs →', back.ok ? 'ATTACHED' : back.error);
        check(/^Switch auto pick-up on for /.test(asked) && st6.on === true && !st6.auto && bgs().length === 1 && !/mode: watching/.test(bgs().at(-1).argv.at(-1)) && asks().length === 3 && /Auto pick-up on/.test(head6) && !/QA Loop/.test(head6), 'the switch still drives the own coordinator instead of Test Lab\'s own runner');
        await flip(); await until(async () => await pressed() === 'false', 8000, 'auto pick-up off again');
        check(!back.ok && /still running/.test(back.error) && JSON.parse(fs.readFileSync(f, 'utf8')).state === 'stopped', 'two loops could run at once');
        // b7 the person stops Test Lab's own and attaches the other: when that one ends by itself, that is told, and not as the person's stop
        const itself = async () => { const h = await health(); return h.own ?? h; }; // (the coordinator's own state: a ticket that waits for an answer comes before it)
        const told = () => (global.testLabNotifications ?? []).map((n) => `${n.options?.title ?? n.title}: ${n.options?.body ?? n.body}`).filter((x) => /^The coordinator stopped/.test(x)); const ends = async (what) => { const n = told().length; setJob({ state: 'stopped', fan: [] }); await until(async () => (await itself()).status === 'down', 8000, 'it to be seen as ended'); await wait(1200); const h = await itself(); log(`b7 ${what} →`, h.label, '|', h.reason, '|', told().at(-1)); check(!prefs().stoppedByUser && !/stopped by you/.test(h.label) && !/You stopped/.test(h.reason), `the person is said to have stopped it: ${h.reason}`); check(told().length === n + 1 && /does not start it again/.test(told().at(-1)), `nobody was told: ${JSON.stringify(told())}`); };
        check((await js("window.lab.loopControl('stop')")).ok && prefs().stoppedByUser === true, 'its own was not stopped'); await wait(600); setJob({ state: 'idle' }); const at7 = await js(`window.lab.coordinatorAttach(${JSON.stringify(J)})`); check(at7.ok, at7.error); await until(async () => (await itself()).status !== 'down', 8000, 'the attached one'); await wait(900); await ends('attached, then ended by itself');
        // b8 stopped here, started again elsewhere, ended by itself; a restart of it is Claude Code's own: it gets no message, so no proof
        setJob({ state: 'idle' }); await until(async () => (await itself()).status !== 'down', 8000, 'it again'); const n8 = bgs().length; check((await js("window.lab.loopControl('restart')")).ok && calls().some((c) => c.argv[0] === 'respawn' && c.argv[1] === J) && bgs().length === n8, 'a session of the person was sent a message, or a proof, by a restart');
        check((await js("window.lab.loopControl('stop')")).ok, 'not stopped'); await wait(1200); check((await itself()).label === 'stopped by you' && prefs().stoppedByUser, 'a stop from here is not said'); setJob({ state: 'idle' }); await until(async () => (await itself()).status !== 'down', 8000, 'it once more'); await wait(900); await ends('stopped here, started elsewhere, ended by itself');
      } else if (which === 'late') {
        // l1 the start waits for it, and the panel says for what; it starts when that is over
        await until(() => js("typeof chat !== 'undefined' && !!chat.health?.coordinator"), 8000, 'the coordinator'); await js('openChat()'); await until(() => js("!!document.querySelector('#chat .c-start [data-chat=start]')"), 8000, 'Start');
        const dir = path.join(data, 'stops'); const oldOne = () => { const from = Date.now(); const old = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 7000)'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'ignore' }); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, `c0c0c0c0-${old.pid}.json`), JSON.stringify({ job: 'c0c0c0c0', pid: old.pid, from, to: Date.now() })); return from; }; const from = oldOne();
        await js("document.querySelector('#chat .c-start [data-chat=start]').click()"); await until(() => js("!!document.querySelector('#overlay .dialog [data-dlg=yes]')"), 8000, 'the question'); await js("document.querySelector('#overlay .dialog [data-dlg=yes]').click()"); await wait(1200);
        const see = () => js("document.querySelector('#chat .c-start-t')?.innerText.replace(/\\s+/g, ' ') ?? ''"); const at = [await pill(), await see(), await js("document.querySelector('#chat .c-start [data-chat]')?.disabled"), bgs().length]; await shot('coordinator-waits-for-stop'); log('l1 while it waits:', JSON.stringify(at)); check(at[0] === '○ coordinator starting…' && /^Waiting for an earlier stop to end · QA Loop starts after that/.test(at[1]) && at[2] === true && at[3] === 0, `it does not say what it waits for: ${JSON.stringify(at)}`);
        await js('openSettings()'); await wait(500); const set = await js("document.querySelector('#sheet [data-group=coordinator] .kvrow')?.innerText.replace(/\\s+/g, ' ') ?? ''"); check(/waiting for an earlier stop to end/.test(set), `Settings: ${set}`); await js('closeSheet()');
        await until(async () => await pill() === '● coordinator running', 20000, 'it to start'); log('l1 started after', Date.now() - from, 'ms | starts:', bgs().length); check(Date.now() - from >= 6900 && bgs().length === 1 && !fs.existsSync(dir), 'it did not wait, or its note stayed');
        // l2 the same for a restart of a session the person attached: it runs on meanwhile, and the panel says what it waits for
        { const f = path.join(data, 'coordinator.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), owned: false })); await wait(500); await js('chat.open || openChat()'); await until(() => js("!!document.querySelector('#chat [data-chat=restart]:not([disabled])')"), 8000, 'Restart'); const since = oldOne(); const again = () => calls().filter((c) => c.argv[0] === 'respawn').length;
          await js("document.querySelector('#chat [data-chat=restart]').click()"); await until(() => js("!!document.querySelector('#overlay .dialog [data-dlg=yes]')"), 8000, 'the restart question'); await js("document.querySelector('#overlay .dialog [data-dlg=yes]').click()"); await wait(1500);
          const at = [await pill(), await js("document.querySelector('#chat #coord-old-stop')?.innerText.replace(/\\s+/g, ' ') ?? ''"), again()]; await shot('coordinator-restart-waits'); log('l2 a restart that waits:', JSON.stringify(at)); check(at[0] === '○ coordinator restarting…' && /^Waiting for an earlier stop to end · QA Loop restarts after that/.test(at[1]) && at[2] === 0, `a restart does not say what it waits for: ${JSON.stringify(at)}`);
          await until(async () => again() === 1 && await pill() === '● coordinator running' && !(await js("!!document.querySelector('#chat #coord-old-stop')")), 20000, 'the restart'); check(Date.now() - since >= 6900 && !fs.existsSync(dir), 'it did not wait, or its note stayed'); }
      } else if (which === 'missing') {
        // m1 it works, and the list leaves it out: not called stopped, and nothing offered to type that would open a second one
        await until(() => js("typeof chat !== 'undefined' && !!chat.health?.coordinator"), 8000, 'the coordinator'); await js('openChat()'); await until(async () => await pill() !== '● coordinator running', 9000, 'the first list to be read'); await wait(400);
        const bar = () => js("document.querySelector('#chat .c-start')?.innerText.replace(/\\s+/g, ' ') ?? ''"); const at = [await pill(), await js("document.querySelector('#chat .c-row .pill')?.innerText"), await bar()]; for (const w of [1000, 900, 1480]) { win.setContentSize(w, 900); for (let i = 0; i < 40 && (await js('innerWidth')) !== w; i++) await wait(50); await js("window.dispatchEvent(new Event('resize'))"); await wait(150); await shot(`coordinator-missing-${w}`); } log('m1 not listed:', JSON.stringify(at));
        check(at[0] === '△ coordinator not listed just now' && at[1] === at[0] && /^QA Loop is not listed just now · Claude Code's list leaves it out, and it may still run\. Test Lab looks again by itself\.$/.test(at[2]), `it does not say that it may still run: ${JSON.stringify(at)}`);
        await js('openSettings()'); await wait(400); const set = await js("document.querySelector('#sheet [data-group=coordinator] .kvrow')?.innerText.replace(/\\s+/g, ' ') ?? ''"); check(/not listed just now/.test(set), `Settings: ${set}`); await js('closeSheet()'); await js('chat.open || openChat()');
        // m2 listed again: it runs, without a press, and none was started beside it
        fs.rmSync(path.join(process.env.TEST_LAB_SESSIONS_HOME, 'empty-list')); await until(async () => await pill() === '● coordinator running' && !(await bar()), 12000, 'it to be seen again'); check(!bgs().length, 'a second one was started');
        // m3 it ends: that is said at once, as before
        { const f = path.join(jobsDir, 'c0c0c0c0', 'state.json'); await js("window.lab.loopControl('stop')"); await until(async () => await pill() === '○ coordinator stopped' && /QA Loop is stopped/.test(await bar()), 12000, 'stopped'); check(JSON.parse(fs.readFileSync(f, 'utf8')).state === 'stopped' && !bgs().length, 'not stopped'); }
      } else if (which === 'stopping') {
        // t1 opened again in the middle of a stop: said at once, nothing to press, and done without a press
        await until(() => js("typeof chat !== 'undefined' && !!chat.health?.coordinator"), 8000, 'the coordinator'); await js('openChat()'); await wait(700);
        const at = JSON.parse(await js("JSON.stringify({ pill: document.querySelector('#health').textContent, head: document.querySelector('#chat .c-row .pill')?.innerText, sub: document.querySelector('#chat .c-sub')?.innerText, bar: document.querySelector('#chat-console .bar:not([hidden])')?.innerText ?? '', free: [...document.querySelectorAll('#chat [data-chat=stop], #chat [data-chat=restart], #chat [data-chat=start]')].filter((b) => !b.disabled).map((b) => b.dataset.chat) })")); await shot('coordinator-stopping');
        log('t1 opened during a slow stop:', JSON.stringify(at)); check(at.pill === '○ coordinator stopping…' && at.head === at.pill && !at.free.length && !/ready/.test(at.sub) && !at.bar, `the panel does not say that it is being stopped: ${JSON.stringify(at)}`);
        await until(async () => await pill() === '○ coordinator stopped' && await js("!!document.querySelector('#chat .c-start [data-chat=start]:not(:disabled)')"), 20000, 'stopped, with Start'); log('t1 then:', await pill(), '| starts:', bgs().length); check(!bgs().length && prefs().stoppedByUser === true && !prefs().stopping, JSON.stringify(prefs()));
        // t2 a stop that Claude Code refuses, which no press of this window asked for: the panel and Settings say why it goes on, until it has ended
        { const f = path.join(jobsDir, 'c0c0c0c0', 'state.json'); const home = process.env.TEST_LAB_SESSIONS_HOME; fs.rmSync(path.join(home, 'slow-stop')); fs.writeFileSync(path.join(home, 'fail-stop'), ''); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), state: 'idle' })); await until(async () => await pill() === '● coordinator running', 12000, 'it to run'); await js("window.lab.loopControl('stop')");
          const says = () => js("document.querySelector('#chat #coord-goes-on')?.innerText ?? ''"); await until(says, 8000, 'the reason'); const why = await says(); await wait(1600); const later = await says(); await shot('coordinator-goes-on'); log('t2 refused:', await pill(), '|', why); check(/^You stopped the coordinator, and it goes on\. Claude Code did not stop the coordinator: .*Test Lab tries again by itself/.test(why) && later === why, `it does not say why it goes on: ${why} / ${later}`);
          await js('openSettings()'); await until(() => js("!!document.querySelector('#coord-goes-on-set')"), 5000, 'the reason in Settings'); await js('closeSheet()'); await js('chat.open || openChat()'); /* (in a narrow window the panel gives way to Settings) */ const t0 = Date.now(); fs.rmSync(path.join(home, 'fail-stop')); let last; await until(async () => { last = [await pill(), await says()]; return last[0] === '○ coordinator stopped' && !last[1]; }, 45000, 'it to end, and the reason to go').catch((e) => { throw new Error(`${e.message}: ${JSON.stringify(last)}`); }); log('t2 ended after', Date.now() - t0, 'ms'); }
      } else if (which === 'told') {
        // n "The coordinator stopped" is for one that ended, never for what the person does with it: Claude Code's list can take seconds, and is
        // from the middle of a restart when it comes: here it is held back until the restart is done
        const L = require('../../src/loop.js'); const real = { list: L.listSessions, control: L.control }; const told = () => (global.testLabNotifications ?? []).filter((n) => /^The coordinator stopped/.test(n.options?.title ?? n.title ?? '')).length; const wrong = [];
        let hold = null; L.listSessions = async (b) => { const look = /watchHealth/.test(new Error().stack); if (look && hold?.now) { hold.free(); await wait(50); } const l = await real.list(b); if (look && hold) { if (!l.length) hold.met = true; await hold.over; } return l; };
        const held = () => { let free; const over = new Promise((r) => { free = r; }); return (hold = { met: false, over, free }); }; const press = async (a) => { const r = await js(`window.lab.loopControl('${a}')`); check(r.ok, `${a}: ${r.error}`); }; const ready = async () => { await until(async () => (await health()).own?.status === 'ready', 9000, 'it to run'); await wait(900); };
        const same = async (what, n) => { await wait(900); log(`n ${what}: told`, told() - n); if (told() !== n) wrong.push(what); await ready(); };
        await ready(); let n = told();
        // n1 a restart: the list of a look from between its stop and its start comes when it runs again
        { const h = held(); L.control = async (o) => { if (o.action === 'start') { await until(() => h.met, 9000, 'a look in the middle'); const r = await real.control(o); h.now = true; return r; } return real.control(o); }; await press('restart'); L.control = real.control; hold = null; await same('a restart', n); }
        // n2 a stop: it has ended, and Claude Code has not answered yet
        { n = told(); L.control = async (o) => { const r = await real.control(o); if (o.action === 'stop') await wait(2200); return r; }; await press('stop'); L.control = real.control; await wait(900); log('n a stop: told', told() - n); if (told() !== n) wrong.push('a stop'); await press('start'); await ready(); }
        // n3 one that ends by itself is told, once
        { const end = () => { const f = path.join(jobsDir, 'c0c0c0c0', 'state.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), state: 'stopped' })); }; n = told(); end(); await until(() => told() > n, 9000, 'its end to be told'); await wait(1500); check(told() === n + 1, `told ${told() - n} times`); log('n its own end: told', told() - n); }
        L.listSessions = real.list; check(!wrong.length, `told as a coordinator that stopped: ${wrong.join(', ')}`);
      } else if (which === 'stopped') {
        await wait(3500);
        const h = await health();
        await js('openChat()'); await wait(900);
        log('s1 launch after the person stopped it: starts:', bgs().length, '| status:', h.status, h.label, '| pill:', await pill(), '| console:', (await js("document.querySelector('#chat .c-banner b')?.innerText ?? ''")));
        check(bgs().length === 0, 'Test Lab started a coordinator the person had stopped');
        check(h.status === 'down' && h.stoppedByUser && /is stopped/.test(await js("document.querySelector('#chat .c-start')?.innerText ?? ''")) && await js("!!document.querySelector('#chat .c-start [aria-label=\"Start: continue its conversation\"]')"), 'the console does not say it was stopped by you, with a way to continue it');
        // s2 the person starts it, and that is refused: every place says that it could not start, not that it stands as they left it
        fs.writeFileSync(path.join(process.env.TEST_LAB_SESSIONS_HOME, 'fail-start'), 'Error: out of order'); await js("window.lab.loopControl('start')"); await js('refreshHealth().then(renderChat)'); await wait(300); const h2 = await health();
        log('s2 a start that was refused:', await pill(), '|', h2.own.label, '|', h2.own.reason); await shot('coordinator-start-refused'); check(await pill() === '△ coordinator could not start' && h2.own.label === 'could not start' && /out of order/.test(h2.own.reason), `it says ${await pill()} / ${h2.own.label}`); check(prefs().stoppedByUser === true, 'a refused start undid the stop');
      } else if (which === 'trust') {
        // plan B: Claude Code does not trust the coordinator's own folder: no doomed start, the plain reason and a way to say yes
        const dataDir = fs.realpathSync(process.env.TEST_LAB_WORKSPACE); const cfgBefore = fs.readFileSync(process.env.TEST_LAB_CLAUDE_CONFIG, 'utf8');
        // t0 the owner is on Projects (home) and has never opened the console: the ask is still in sight, in the header's
        // status line and on the Projects screen, and either button opens Claude Code's own trust prompt
        {
          const seen = await until(async () => { const v = JSON.parse(await js(`JSON.stringify({ projects: typeof studio !== 'undefined' && studio.open, chat: chat.open, status: document.querySelector('#status [data-act=coord-ok]')?.innerText ?? null, home: document.querySelector('#studio #coord-ask')?.innerText.replace(/\\s+/g, ' ') ?? null })`)); return v.status && v.home ? v : null; }, 10000, 'the ask on Projects');
          log('t0 Projects open, console never opened:', seen.projects, !seen.chat, '| status line:', seen.status, '| Projects:', seen.home.slice(0, 140));
          check(seen.projects && !seen.chat && /^Coordinator needs your OK — let it use the folder…$/.test(seen.status) && seen.home.includes(dataDir) && /let it use the folder/.test(seen.home), 'the coordinator\'s ask is not visible on Projects with the console closed');
          await shot('coordinator-trust-ask-on-projects');
          const fits = await js(`(() => { const b = document.querySelector('#status [data-act=coord-ok]').getBoundingClientRect(); const s = document.querySelector('#status').getBoundingClientRect(); return b.right <= s.right + 0.5 && b.left >= s.left - 0.5; })()`);
          log('t0 the ask fits in the status line:', fits); check(fits, 'the coordinator ask is cut off in the status line');
          await noOverlap('t0');
          // the ask card reads as one paragraph: its title on one line, the sentence beside or under it, never in columns
          for (const w of [1480, 1100]) {
            const [w0, h0] = win.getContentSize(); win.setContentSize(w, 900); await wait(400);
            const card = JSON.parse(await js(`(() => { const c = document.querySelector('#studio #coord-ask'); if (!c) return 'null'; const b = c.querySelector('b'); const lh = parseFloat(getComputedStyle(b).lineHeight) || 20; const text = c.querySelector('.ca-text');
              return JSON.stringify({ titleLines: Math.round(b.getBoundingClientRect().height / lh), text: !!text, cols: text ? 0 : [...c.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).length, buttonsBeside: [...c.querySelectorAll('button')].every((x) => x.getBoundingClientRect().top < c.getBoundingClientRect().top + 60) }); })()`));
            win.setContentSize(w0, h0); await wait(300);
            log(`t0b ask card at ${w}:`, JSON.stringify(card));
            check(card && card.titleLines === 1 && card.text, `the ask card breaks into columns at ${w}px: ${JSON.stringify(card)}`);
          }
          // either button opens Test Lab's own question (no terminal); Not now leaves the folder untrusted
          await js("document.querySelector('#status [data-act=coord-ok]').click()");
          await until(() => js("!!document.querySelector('#coord-dialog [data-chat=allow]')"), 8000, 'the dialog from the status line');
          log('t0 the status line opens the dialog | console opened:', await js('chat.open'));
          check(!(await js('chat.open')), 'the status line opened the console instead of the dialog');
          await js("document.querySelector('#coord-dialog [data-chat=not-now]').click()"); await wait(400);
          check(!trusts(dataDir), 'trusted without a yes');
          await js("document.querySelector('#studio #coord-ask [data-chat=allow-ask]').click()");
          await until(() => js("!!document.querySelector('#coord-dialog [data-chat=allow]')"), 8000, 'the dialog from Projects');
          await js("document.querySelector('#coord-dialog [data-chat=not-now]').click()"); await wait(400);
          log('t0 the Projects button opens it too');
        }
        await wait(1500);
        const h = await health();
        // no coordinator session yet: no console and no pill; the ask is on Projects and in the status line (step 10)
        const opened = await js('openChat()'); await wait(400); await js('(async () => { await refreshHealth(); renderStudio(); })()');
        const banner = await js("document.querySelector('#studio #coord-ask')?.innerText.replace(/\\s+/g, ' ') ?? ''");
        check(!opened && !(await js('chat.open')), 'a console opened without a coordinator session');
        log('t1 data folder not trusted → starts tried:', bgs().length, '| status:', h.label, '| pill:', await pill(), '| banner:', banner.slice(0, 160));
        check(bgs().length === 0, 'Test Lab tried a start Claude Code would refuse');
        check(h.problem?.kind === 'trust' && fs.realpathSync(h.problem.folder) === fs.realpathSync(dataDir) && /needs your OK/.test(await js("document.querySelector('#status [data-act=coord-ok]')?.innerText ?? ''")) && /let it use the folder/.test(banner) && /try again/.test(banner) && banner.includes(dataDir), 'the console does not say why and what to do');
        // the setup's Review step offers the same, and its button opens Claude Code in that folder in the console
        await js('closeChat()'); await js('openStudio()'); await wait(800);
        await js('(() => { studio.builder ??= newBuilder(); studio.builder.step = BUILD_STEPS.indexOf("review"); renderStudio(); })()'); await wait(300);
        const setup = await js("document.querySelector('#studio #coord-setup')?.innerText.replace(/\\s+/g, ' ') ?? document.querySelector('#coord-setup')?.innerText.replace(/\\s+/g, ' ') ?? ''");
        log('t2 setup Review step:', setup.slice(0, 150), '| on the Review screen:', await js("/Review/.test(document.querySelector('.s-build h2:not(.s-setupof)')?.innerText ?? '')"));
        check(setup.includes(dataDir) && /has not been told you trust/.test(setup) && await js("/Review/.test(document.querySelector('.s-build h2:not(.s-setupof)')?.innerText ?? '')"), 'the setup step does not ask for the folder');
        // its button opens Test Lab's own question: the folder, what trusting means, Allow and Not now; no terminal
        await js("document.querySelector('#coord-setup [data-chat=allow-ask]').click()"); await wait(300);
        const dlg = await js("document.querySelector('#coord-dialog')?.innerText.replace(/\\s+/g, ' ') ?? ''");
        log('t2b the question:', dlg.slice(0, 260));
        check(/Let the coordinator work in this folder\?/.test(dlg) && dlg.includes(dataDir) && /read and act on files/.test(dlg) && /for this folder only/.test(dlg) && /Allow/.test(dlg) && /Not now/.test(dlg), 'the question is not Test Lab\'s own dialog');
        check(!(await js('con.attached')), 'a terminal was shown');
        await js("document.querySelector('#coord-dialog [data-chat=not-now]').click()"); await wait(2500);
        const kept = await js("document.querySelector('#status [data-act=coord-ok]')?.innerText ?? ''"); // the redesign's one status line
        log('t2c Not now → nothing answered, starts:', bgs().length, '| the ask stays:', /needs your OK/.test(kept), '| recorded:', JSON.stringify(JSON.parse(fs.readFileSync(path.join(data, 'coordinator-settings.json'), 'utf8')).trustNotNow ?? null).slice(0, 80));
        check(!(await js("!!document.querySelector('#coord-dialog')")) && /needs your OK/.test(kept) && bgs().length === 0 && !trusts(dataDir), 'Not now did more than wait');
        check(fs.readFileSync(process.env.TEST_LAB_CLAUDE_CONFIG, 'utf8') === cfgBefore, 'Claude Code\'s settings changed before Allow');
        await js("document.querySelector('#coord-setup [data-chat=allow-ask]').click()"); await wait(300);
        await js("document.querySelector('#coord-dialog [data-chat=allow]').click()"); // Test Lab records the OK for that folder
        await until(() => bgs().length >= 1, 15000, 'a start after Allow');
        const decided = JSON.parse(fs.readFileSync(path.join(data, 'coordinator-settings.json'), 'utf8')).trustAllowed;
        const was = JSON.parse(cfgBefore); const now = JSON.parse(fs.readFileSync(process.env.TEST_LAB_CLAUDE_CONFIG, 'utf8'));
        const backups = fs.readdirSync(path.join(data, 'claude-config-backups'));
        log('t2d Allow → trusted:', trusts(dataDir), '| only that key:', JSON.stringify(now) === JSON.stringify({ ...was, projects: { ...was.projects, [okKey(dataDir)]: { hasTrustDialogAccepted: true } } }), '| backup:', backups.length, '| decision kept:', JSON.stringify(decided).slice(0, 140));
        check(trusts(dataDir) && JSON.stringify(now) === JSON.stringify({ ...was, projects: { ...was.projects, [okKey(dataDir)]: { hasTrustDialogAccepted: true } } }), 'more than that folder\'s trust changed');
        check(backups.length === 1 && fs.readFileSync(path.join(data, 'claude-config-backups', backups[0]), 'utf8') === cfgBefore, 'no backup of Claude Code\'s settings as they were');
        check(decided?.folder === fs.realpathSync.native(dataDir) && !Number.isNaN(Date.parse(decided.at)), 'the decision was not recorded');
        await until(async () => (await health()).problem?.kind === 'failed', 6000, 'the failure shown');
        const h2 = await health(); await js('(async () => { await refreshHealth(); renderChat(); })()');
        log('t3 allowed → terminal never shown:', !(await js('con.attached')), '| start tried at once:', bgs().length, '| it failed:', h2.label, '·', h2.problem.why.slice(0, 110));
        check(bgs().length === 1, `one answer started it ${bgs().length} times`);
        check(!(await js('con.attached')) && /too old for background sessions/.test(h2.problem.why) && /try again/.test(await js("document.querySelector('#studio #coord-ask')?.innerText.replace(/\\s+/g, ' ') ?? ''")), 'the real reason is not shown with try again');
        // pressed while the cause is still there: the same answer, and the button can be pressed again
        { const n = bgs().length; await js("(async () => { if (!studio.open) openStudio(); await refreshHealth(); renderStudio(); document.querySelector('#studio #coord-ask [data-chat=retry]').click(); })()"); await until(() => bgs().length === n + 1, 8000, 'the second try'); await until(async () => (await health()).problem?.kind === 'failed', 6000, 'the failure shown again'); await wait(2500);
          const again = await js("document.querySelector('#studio #coord-ask [data-chat=retry]')?.disabled ?? null"); log('t3b after a second failure, try again is off:', again); check(again === false, 'try again stays disabled after a failed try'); }
        fs.rmSync(path.join(process.env.TEST_LAB_SESSIONS_HOME, 'fail-start'));
        const t0 = Date.now(); await js("(async () => { document.querySelector('#studio #coord-ask [data-chat=retry]').click(); })()");
        await until(async () => (await health()).status === 'ready', 8000, 'ready after try again');
        log('t4 try again → ready in', Date.now() - t0, 'ms | sessions:', jobs().length, '| no --add-dir:', !bgs().at(-1).argv.includes('--add-dir'));
        check(jobs().length === 1 && Date.now() - t0 < 8000, 'try again did not start it at once');
      } else if (which === 'refused') {
        // Claude Code's record says trusted, Claude Code refuses anyway: it decides. One attempt, then nothing until the
        // person presses try again; each press is exactly one attempt
        await until(() => bgs().length >= 1, 10000, 'the first start');
        await until(async () => (await health()).problem?.kind === 'trust', 6000, 'the refusal shown');
        await wait(3500); // five checks
        const h = await health(); log('r1 refused despite the record → attempts:', bgs().length, '|', h.label, '·', h.problem.why.slice(0, 90));
        check(bgs().length === 1, `a refused start is retried by itself: ${bgs().length} attempts`);
        // Settings → Coordinator with no session: "None yet" and a start button; it starts exactly once, behind a confirm
        await js('openSettings()'); await until(() => js("!!document.querySelector('#sheet [data-group=coordinator] [data-chat=start]')"), 8000, 'the start button in Settings');
        const none = await js("document.querySelector('#sheet [data-group=coordinator]').innerText.replace(/\\s+/g, ' ')");
        await js("document.querySelector('#sheet [data-group=coordinator] [data-chat=start]').click()");
        await until(() => js("!!document.querySelector('#overlay .dialog [data-dlg=yes]')"), 4000, 'the start confirmation');
        await js("document.querySelector('#overlay .dialog [data-dlg=yes]').click()"); await wait(2500);
        log('r1b Settings:', none.slice(0, 60), '| start → attempts:', bgs().length);
        { const said = await js("document.querySelector('#sheet [data-group=coordinator]').innerText.replace(/\\s+/g, ' ')"); log('r1c the refusal in the open Settings:', said.slice(0, 260)); check(/Not done: .*you trust that folder/.test(said), `Settings, left open, does not say that the start was refused: ${said}`); }
        check(/None yet/.test(none) && bgs().length === 2, `the Settings start is not exactly one attempt: ${bgs().length}`);
        await js('closeSheet()');
        await js('openChat()'); await wait(600); await js('(async () => { await refreshHealth(); renderChat(); })()');
        // Claude Code refused as not trusted: the same question, Allow, for the folder it named (no Terminal). No session
        // yet, so it is asked on Projects (step 10: no console without a session)
        await js('(async () => { typeof closeChat === "function" && closeChat(); if (!studio.open) openStudio(); await refreshHealth(); renderStudio(); })()'); await wait(300);
        const bannerR = await js("document.querySelector('#studio #coord-ask')?.innerText.replace(/\\s+/g, ' ') ?? ''");
        log('r2 refused → Allow offered:', await js("!!document.querySelector('#studio #coord-ask [data-chat=allow-ask]')"), '| Terminal suggested:', /Open Terminal/.test(bannerR));
        check(await js("!!document.querySelector('#studio #coord-ask [data-chat=allow-ask]')") && !/Open Terminal/.test(bannerR), 'a refusal sends the person to Terminal instead of asking');
        await js("document.querySelector('#studio #coord-ask [data-chat=allow-ask]').click()"); await wait(300);
        await js("document.querySelector('#coord-dialog [data-chat=allow]').click()"); await wait(2500);
        log('r3 Allow (Claude Code still refuses) → attempts:', bgs().length);
        check(bgs().length === 3, `Allow is not exactly one attempt: ${bgs().length}`);
        await js("document.querySelector('#coord-dialog [data-chat=not-now]')?.click()");
        fs.rmSync(path.join(process.env.TEST_LAB_SESSIONS_HOME, 'refuse-trust'));
        await js('(async () => { await refreshHealth(); renderChat(); })()');
        await js("(async () => { if (!studio.open) openStudio(); await refreshHealth(); renderStudio(); document.querySelector('#studio #coord-ask [data-chat=retry]').click(); })()");
        await until(async () => (await health()).status === 'ready', 8000, 'ready after try again');
        log('r4 accepted → ready | attempts:', bgs().length, '| sessions:', jobs().length);
        check(bgs().length === 4 && jobs().length === 1, 'not one coordinator after try again');
        // r5 a good start from Settings shows there too, and the old refusal goes
        for (const j of jobs()) { await js('window.lab.loopControl("stop")'); await wait(800); fs.rmSync(path.join(jobsDir, j), { recursive: true, force: true }); } fs.rmSync(path.join(data, 'coordinator.json'), { force: true });
        await until(async () => !(await health()).coordinator, 8000, 'no session any more'); await js('openSettings()'); await js("chat.togNote = 'Not done: an old refusal'; refreshHealth()"); await until(() => js("!!document.querySelector('#sheet [data-group=coordinator] [data-chat=start]')"), 8000, 'the start button again');
        await js("document.querySelector('#sheet [data-group=coordinator] [data-chat=start]').click()"); await until(() => js("!!document.querySelector('#overlay .dialog [data-dlg=yes]')"), 4000, 'the start confirmation'); await js("document.querySelector('#overlay .dialog [data-dlg=yes]').click()");
        await until(async () => { const x = await js("document.querySelector('#sheet [data-group=coordinator]').innerText"); return !/None yet|Starting|old refusal/.test(x) && /Started by Test Lab/.test(x); }, 9000, 'Settings, left open, to show the coordinator it started'); await js('closeSheet()');
      } else if (which === 'project') {
        // a project is configured and the coordinator cannot start yet: the ask is not hidden behind the project's own
        // status. It shows in the header line and on Projects without opening the console, and in the console banner
        const dataDir = fs.realpathSync(process.env.TEST_LAB_WORKSPACE);
        await wait(3500);
        const h = await health();
        // read at the window's own width (a CI display may be narrower, where the line is shortened)
        win.setContentSize(1480, 900); for (let i = 0; i < 40 && (await js('innerWidth')) !== 1480; i++) await wait(50); await js(`window.dispatchEvent(new Event('resize'))`); await wait(300);
        const head = await js("document.querySelector('#status [data-s=allow-runs]')?.innerText.replace(/\\s+/g, ' ') ?? ''"); // (its folder is the project's: one ask for runs and coordinator) the redesigned header: the ask is in the one status line
        log('p1 project configured, data folder untrusted → status:', h.status, '| problem:', h.problem?.kind, '| console open:', await js('chat.open'), '| header:', head.slice(0, 120));
        check(bgs().length === 0, 'Test Lab tried a start Claude Code would refuse');
        check(h.product && h.problem?.kind === 'trust', "the project's status replaced the coordinator's problem");
        check(!(await js('chat.open')) && /Runs and coordinator need your OK/.test(head), `the header line does not ask (${await js('innerWidth')}px wide: ${head})`);
        await js('openStudio()'); await wait(1200);
        const onProjects = await js("document.querySelector('#studio .coord-ask')?.innerText.replace(/\\s+/g, ' ') ?? ''");
        log('p2 on Projects:', onProjects.slice(0, 160));
        check(/Runs and the coordinator need your OK/.test(onProjects) && onProjects.replace(/\\/g, '/').includes(dataDir.replace(/\\/g, '/')), `Projects does not ask: ${onProjects}`) /* (the project's folder reads as it was typed, on Windows also with /) */;
        await shot('coord-project-ask');
        // p3 (step 10: no coordinator session, no console): the console does not open; the ask stays in the status line
        const opened = await js('openChat()'); await wait(600);
        const line = await js("document.querySelector('#status [data-s=allow-runs]')?.innerText ?? ''");
        log('p3 no console without a session:', !opened, '| status line still asks:', line);
        check(!opened && /need your OK/.test(line), 'the ask left the status line, or a console opened without a session');
        await js('closeChat()'); await js('openStudio()'); await wait(600);
        await js("document.querySelector('#studio .coord-ask [data-s=allow-runs]').click()"); await until(() => js("!!document.querySelector('#overlay [data-dlg=allow]')"), 4000, 'the question');
        await js("document.querySelector('#overlay [data-dlg=allow]').click()");
        await until(async () => (await health()).status === 'ready' || bgs().length >= 1, 10000, 'a start after the answer');
        await until(() => js("!document.querySelector('#status [data-act=coord-ok], #status [data-s=allow-runs]') && !document.querySelector('#studio .coord-ask')"), 6000, 'the ask gone from the header');
        log('p4 answered → starts:', bgs().length, '| header ask gone');
        // the coordinator's ask notified once (over many checks), and clicking it opens the console
        const asked = (global.testLabNotifications ?? []).filter((n) => /^The coordinator needs your OK/.test(n.title));
        log('p5 notified "needs your OK":', asked.length, 'time(s)');
        check(asked.length === 1, `the coordinator's ask notified ${asked.length} times`);
        await js('closeChat()'); await js('openStudio()'); await wait(300); asked[0].emit('click');
        await until(() => js(`chat.open && (() => { const c = document.querySelector('#chat'); const r = c?.getBoundingClientRect(); return !!r && r.width > 0 && c.contains(document.elementFromPoint(r.left + r.width / 2, r.top + 20)); })()`), 6000, 'the console opened from the notification, on top');
        // p5 with the project's auto pick-up on, a stopped coordinator still reads stopped (its own state, not the project's)
        await until(async () => (await health()).own?.status === 'ready', 8000, 'the coordinator ready');
        await js('(async () => { await openChat(); document.querySelector("#chat [aria-label=\'Stop coordinator\']").click(); })()');
        await until(() => js("!!document.querySelector('#overlay .dialog [data-dlg=yes]')"), 4000, 'the stop confirmation');
        await js("document.querySelector('#overlay .dialog [data-dlg=yes]').click()");
        await until(async () => (await health()).own?.status === 'down', 8000, 'stopped');
        await js('(async () => { await refreshHealth(); renderChat(); })()'); await until(async () => await pill() !== '○ coordinator stopping…', 8000, 'Claude Code to have answered the stop'); await wait(300); // (it has ended a moment before Claude Code says so: until then the pill says "stopping…")
        const p5 = JSON.parse(await js(`JSON.stringify({ status: chat.health.status, pill: document.querySelector('#health').textContent, start: !!document.querySelector('#chat .c-start'), stopIcon: !!document.querySelector('#chat [aria-label="Stop coordinator"]') })`));
        log('p5 stopped with the project on:', JSON.stringify(p5));
        check(p5.pill === '○ coordinator stopped' && p5.start && !p5.stopIcon, 'a stopped coordinator reads as running when the project is on');
        await noOverlap('p5');
        // the owner's screen: a session that cannot start shows its ask in the status line AND the pill, side by side
        // (the queue went on after the OK: its run is stopped first, or "1 needs you" takes the ask's place in the narrow line)
        await js(`(async () => { await S().on(studio.pid, false); await S().stop(studio.pid); })()`); await until(() => js(`(async () => { await loadStatus(); return !studio.status.active && !studio.status.tickets.some((t) => ['running', 'needs-you'].includes(t.state)); })()`), 10000, 'the run stopped');
        await madeUp(async () => {
        await js(`(() => { chat.health = { ...chat.health, problem: { kind: 'start', why: 'Claude Code refused to start it: a long reason that would push things around if it were shown in full.', next: 'Press try again.' }, coordinatorLabel: 'could not start', own: { ...(chat.health.own ?? {}), status: 'down' } }; renderStatus(); renderPill(); })()`); await wait(300);
        await noOverlap('p6 ask + pill', true);
        })();
        check(bgs().length === 1, `one answer started it ${bgs().length} times`);
      } else if (which === 'allow') {
        // plan B when Claude Code's settings cannot be read safely: nothing is written, the reason shows with try again;
        // once they are readable, Allow records the OK and the coordinator starts once
        const ws = fs.realpathSync(process.env.TEST_LAB_WORKSPACE); const cfg = process.env.TEST_LAB_CLAUDE_CONFIG;
        await until(async () => (await health()).problem?.kind === 'trust', 8000, 'the ask');
        fs.writeFileSync(cfg, '{ "projects": { broken');
        await until(() => js("refreshHealth().then(() => !!document.querySelector('#coord-ask [data-chat=allow-ask]'))"), 8000, 'the ask in the header');
        await js("document.querySelector('#coord-ask [data-chat=allow-ask]').click()"); await wait(300);
        await js("document.querySelector('#coord-dialog [data-chat=allow]').click()");
        await until(() => js("/not valid JSON/.test(document.querySelector('#coord-dialog')?.innerText ?? '')"), 8000, 'the reason shown');
        const box = JSON.parse(await js("JSON.stringify((() => { const e = document.querySelector('#coord-dialog .cd-err'); const r = e.getBoundingClientRect(); return { text: e.innerText, w: r.width, lines: Math.round(r.height / parseFloat(getComputedStyle(e).lineHeight || '16')) }; })())"));
        log('a1 unreadable settings →', box.text.slice(0, 160), '| width', Math.round(box.w), 'px, lines', box.lines, '| untouched:', fs.readFileSync(cfg, 'utf8') === '{ "projects": { broken', '| starts:', bgs().length);
        check(fs.readFileSync(cfg, 'utf8') === '{ "projects": { broken' && bgs().length === 0 && /try again/i.test(box.text), 'unreadable settings were touched or the reason not shown');
        check(box.w > 300 && box.lines <= 4, `the error text wraps one word per line (${Math.round(box.w)}px)`);
        fs.writeFileSync(cfg, JSON.stringify({ projects: {} }));
        await js("document.querySelector('#coord-dialog [data-chat=allow]').click()");
        await until(async () => (await health()).status === 'ready', 15000, 'ready after Allow');
        log('a2 readable again → Allow → trusted:', trusts(ws), '| starts:', bgs().length, '| dialog closed:', !(await js("!!document.querySelector('#coord-dialog')")));
        check(trusts(ws) && bgs().length === 1 && !(await js("!!document.querySelector('#coord-dialog')")), 'not one start after Allow');
      } else if (which === 'moved') {
        // the coordinator's folder follows the projects: the question about it changes with it, and an OK is for the folder that was read
        const shop = fs.realpathSync(process.env.TEST_LAB_WORKSPACE); const both = path.dirname(shop); const api = path.join(both, 'api');
        const dlg = () => js("(() => { const e = document.querySelector('#coord-dialog'); return JSON.stringify(e && { path: e.querySelector('.cd-path').textContent, says: e.innerText.replace(/\\s+/g, ' '), focus: document.activeElement?.dataset?.chat ?? null }); })()").then(JSON.parse);
        const add = () => js(`window.lab.studio.saveProject({ project: ${JSON.stringify({ name: 'API', repo: api, jira: { site: 'shop.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, workflow: { trigger: ['Ready for QA'], types: ['Story'], pollMinutes: 15 }, environments: [{ name: 'test', url: 'https://test.example.invalid' }] })} })`);
        const asks = async (dir, what) => { await until(async () => (await health()).problem?.folder === dir, 5000, `${what}: the question about ${path.basename(dir)}`); return until(async () => { const d = await dlg(); return d?.path === dir ? d : null; }, 5000, `${what}: the open question to say so`); };
        await until(async () => (await health()).problem?.kind === 'trust', 10000, 'the ask'); await until(() => js("refreshHealth().then(() => !!document.querySelector('#coord-ask [data-chat=allow-ask]'))"), 8000, 'the ask on the page'); await js("document.querySelector('#coord-ask [data-chat=allow-ask]').click()");
        const one = await asks(shop, 'at first'); check(!/folder changed/.test(one.says), one.says);
        await js("document.querySelector('#coord-dialog [data-chat=allow]').focus()"); const made = await add(); check(made.ok, JSON.stringify(made));
        const two = await asks(both, 'a project beside it'); await shot('coordinator-moved'); log('m1 a project was added while it was open:', path.basename(one.path), '→', path.basename(two.path), '| keyboard on', two.focus, '|', two.says.slice(-190)); check(/folder changed while this was open/.test(two.says) && two.focus === 'not-now', `the new question: ${JSON.stringify(two)}`);
        const old = await js(`window.lab.coordinatorAllow(${JSON.stringify(shop)})`); const none = await js('window.lab.coordinatorAllow()'); log('m2 an OK for the folder read before:', old.error); check(!old.ok && old.changed && !none.ok && ![shop, both, api].some(trusts) && !bgs().length, `an OK for another folder than the one asked about was taken: ${JSON.stringify([old, none])}`);
        const gone = await js(`window.lab.studio.projectRemove(${JSON.stringify(made.project.id)})`); check(gone.ok, JSON.stringify(gone)); await asks(shop, 'that project removed'); log('m3 removed again: it asks about', path.basename(shop));
        // the page has not heard of the change yet when Allow is pressed: nothing is recorded, and it asks about the new folder
        await madeUp(async () => { check((await add()).ok, 'not added again'); await wait(300); check((await dlg()).path === shop, 'the page knew already'); await madeUp.free(); await js("document.querySelector('#coord-dialog [data-chat=allow]').click()"); })();
        await asks(both, 'Allow for the old folder'); check(![shop, both, api].some(trusts) && !bgs().length, 'recorded for a folder that was not read'); log('m4 Allow for the old folder: nothing recorded, the new one is asked about');
        await js("document.querySelector('#coord-dialog [data-chat=allow]').click()"); await until(() => bgs().length, 15000, 'a start after Allow'); await until(async () => !(await dlg()), 8000, 'the question gone');
        log('m5 Allow → trusted:', path.basename(both), trusts(both), '| started in', path.basename(bgs()[0].cwd)); check(trusts(both) && !trusts(shop) && fs.realpathSync(bgs()[0].cwd) === both && bgs().length === 1, 'the OK or the start is for another folder');
      } else if (which === 'folder') {
        // something was put in the place of the handbook before the start: a program that would run with the session
        const ws = fs.realpathSync(process.env.TEST_LAB_WORKSPACE); const book = require('../../src/handbook.js'); const at = book.handbookAt(ws); fs.mkdirSync(path.join(at.dir, 'hooks'), { recursive: true }); fs.writeFileSync(path.join(at.dir, 'hooks', 'hooks.json'), '{}');
        // the remembered session ran in another folder: a new one finds its files in the folder it runs in, from its first moment
        await until(async () => (await health()).coordinator?.job === 'c0c0c0c0', 8000, 'the remembered loop'); await wait(1500); check(bgs().length === 0, 'something was started by itself');
        const own = await js('window.lab.coordinatorOwn()'); const first = bgs()[0];
        log('d1 its own session beside a remembered one elsewhere →', own.ok ? 'started' : own.error, '| in', path.basename(first?.cwd ?? 'none'), '| its files at the start:', first?.loop.join(', ') || 'none');
        check(own.ok && fs.realpathSync(first.cwd) === fs.realpathSync(process.env.TEST_LAB_WORKSPACE), 'not started in the folder of the projects');
        check(['sessions.json', 'permissions.json', 'wait-events.js', 'events', 'run-requests'].every((n) => first.loop.includes(n)), `its prompt names files that were prepared in another folder: ${first.loop.join(', ') || 'none are here'}`);
        // d2 its handbook: the app's own, with nothing added, loaded by a new session and named in its prompt
        const flag = (c) => c.argv[c.argv.indexOf('--plugin-dir') + 1]; log('d2 handbook →', first.argv.includes('--plugin-dir') ? 'loaded' : 'not loaded', '| what was planted is', fs.existsSync(path.join(at.dir, 'hooks')) ? 'still there' : 'gone');
        check(first.argv.includes('--plugin-dir') && fs.realpathSync(flag(first)) === fs.realpathSync(at.dir) && first.loop.includes('plugin') && first.argv.at(-1).includes(at.name) && fs.existsSync(at.file) && !fs.existsSync(path.join(at.dir, 'hooks')), 'the session does not load the handbook, or loads what was planted beside it');
        // d3 stopped and continued: the same conversation, no flag, the file named
        const go = async (a) => { const r = await js(`window.lab.loopControl('${a}')`); await wait(600); return r; }; const seen = async (what) => { await until(() => js('refreshHealth().then(() => true)')); return js(what); };
        const own1 = bgs().length; await until(async () => (await health()).coordinator?.job !== 'c0c0c0c0' && (await health()).status === 'ready', 10000, 'its own session up');
        const plant = () => { fs.mkdirSync(path.join(at.dir, 'hooks'), { recursive: true }); fs.writeFileSync(path.join(at.dir, 'hooks', 'hooks.json'), '{}'); }; const planted = () => fs.existsSync(path.join(at.dir, 'hooks'));
        // a restart gives its session a new proof, in its own conversation: the old one no longer counts, and nobody is told that it stopped
        const proofIn = (c) => /tlp_[\w-]{30,}/.exec(c.argv.at(-1))?.[0] ?? null; const told = () => (global.testLabNotifications ?? []).filter((n) => /The coordinator stopped/.test(n.options?.title ?? n.title ?? '')).length; const told0 = told();
        plant(); let r = await go('restart'); const again = bgs().at(-1); log('d3 restarted →', r.ok, '| planted is', planted() ? 'still there' : 'gone', '|', again.argv.slice(0, 2).join(' '), '| a new proof:', !!proofIn(again) && proofIn(again) !== proofIn(first)); check(r.ok && !planted(), `a restart loads what was planted: ${JSON.stringify(r)}`);
        check(bgs().length === own1 + 1 && again.argv[1] === '--resume' && proofIn(again) && proofIn(again) !== proofIn(first) && !calls().some((c) => c.argv[0] === 'respawn'), `a restarted coordinator has no proof for what it asks: ${JSON.stringify(again.argv).slice(0, 300)}`); await until(async () => (await health()).status === 'ready', 10000, 'up after the restart');
        { // Claude Code's list is empty for a while: a restart then changes nothing, and opens no second session
          const no = path.join(process.env.TEST_LAB_SESSIONS_HOME, 'empty-list'); const n = calls().length; fs.writeFileSync(no, ''); let e; try { e = await go('restart'); } finally { fs.rmSync(no, { force: true }); } const did = calls().slice(n).filter((c) => c.argv[0] === 'stop' || c.argv.includes('--bg')).length; log('d3 restart on an empty list →', e.error, '| sessions opened or stopped:', did);
          check(!e.ok && /cannot tell whether it still runs/.test(e.error) && did === 0, `restarted on a list that shows nothing: ${JSON.stringify(e)}, ${did}`); await until(async () => (await health()).status === 'ready', 10000, 'up as before'); }
        r = await go('stop'); check(r.ok, `not stopped: ${r.error}`); plant(); r = await go('start'); check(!planted(), 'a continued session loads what was planted'); const cont = bgs().at(-1); log('d3 continued →', r.ok ? cont.argv.slice(0, 2).join(' ') : r.error);
        check(told() === told0, 'the restart, or the stop from here, is told as a coordinator that stopped by itself'); check(r.ok && bgs().length === own1 + 2 && cont.argv.length === 4 && cont.argv[1] === '--resume' && cont.argv.at(-1).includes(at.file), `not continued as it was: ${JSON.stringify(cont.argv.slice(0, -1))}`);
        // d4 the copy fails: the coordinator is continued all the same, is not told of a handbook, and the three places say so (no project here, so Projects shows the setup: its note is drawn beside it)
        const real = book.putHandbook; const broken = (left) => { book.putHandbook = () => ({ ok: false, error: 'the disk is full', left, dir: at.dir }); };
        broken(false); await go('stop'); r = await go('start'); const bare = bgs().at(-1); check(r.ok && bare.argv.includes('--resume') && !/SKILL\.md|handbook/.test(bare.argv.at(-1)), `a failed copy stopped the coordinator, or a handbook that is not there is named: ${r.error ?? ''}`);
        await until(async () => (await health()).status === 'ready', 10000, 'up without the handbook'); await seen('openChat().then(() => true)'); const say = (id) => js(`document.querySelector('#${id}')?.textContent ?? ''`);
        await until(() => js("renderChat(), !!document.querySelector('#coord-handbook')"), 6000, 'the panel to say it'); const panel = await say('coord-handbook'); const home = await js("(() => { const b = studio.builder; studio.builder = null; const d = document.createElement('div'); d.innerHTML = coordAskHtml(); studio.builder = b; return d.querySelector('#coord-ask-handbook')?.textContent ?? ''; })()"); await js('openSettings().then(() => true)'); await until(() => js("!!document.querySelector('#coord-handbook-set')"), 6000, 'Settings to say it'); const sett = await say('coord-handbook-set'); await shot('coordinator-handbook');
        log('d4 without it →', panel.slice(0, 120)); for (const [where, t] of [['the panel', panel], ['Projects', home], ['Settings', sett]]) check(/works without its handbook/.test(t) && /the disk is full/.test(t), `${where} does not say it: "${t}"`);
        // d5 something stays in its place that could be a program: no restart, and no going on with a session that may load it
        broken(true); const before = calls().length; r = await go('restart'); check(!r.ok && /was not restarted/.test(r.error) && !calls().slice(before).some((c) => ['respawn', 'stop'].includes(c.argv[0]) || c.argv.includes('--bg')), `restarted with it: ${JSON.stringify(r)}`);
        await go('stop'); r = await go('start'); const fresh = bgs().at(-1); log('d5 left in place → restart refused | started again:', fresh.argv.slice(0, -1).join(' ')); check(r.ok && !fresh.argv.includes('--resume') && !fresh.argv.includes('--plugin-dir'), `not a new session without it: ${r.error ?? JSON.stringify(fresh.argv.slice(0, -1))}`); check(/started a new conversation.*works without its handbook/.test((await health()).handbook ?? ''), 'that a new conversation was started is not said');
        // d6 put right: said no more
        book.putHandbook = real; await go('stop'); r = await go('start'); check(r.ok && bgs().at(-1).argv.at(-1).includes(at.file) && !(await health()).handbook, 'it can be copied again, and that is not seen');
        // d7 right after a stop Claude Code can still count the session as running, and a continue becomes a second one
        const copies = path.join(process.env.TEST_LAB_SESSIONS_HOME, 'copies'); const up = () => jobs().filter((j) => JSON.parse(fs.readFileSync(path.join(jobsDir, j, 'state.json'), 'utf8')).state !== 'stopped'); const noted = () => JSON.parse(fs.readFileSync(path.join(data, 'coordinator.json'), 'utf8')).job; const mine = noted();
        await go('stop'); check(!up().length, `running before it: ${up()}`); fs.writeFileSync(copies, '1'); r = await go('start'); log('d7 one copy → running:', up().length, '| the same session:', up()[0] === mine); check(r.ok && up().length === 1 && up()[0] === mine && noted() === mine, `not the one session: ${JSON.stringify({ r, up: up(), mine, noted: noted() })}`);
        // d8 a copy every time: said in plain words, the session stays the coordinator, and nothing is started in its place
        await go('stop'); fs.writeFileSync(copies, '99'); r = await go('start'); const n8 = bgs().length; const h8 = await until(async () => { const x = await health(); return x.problem ? x : null; }, 8000, 'the reason'); log('d8 always a copy →', h8.problem.why); await wait(4000);
        check(!r.ok && /still counts/.test(h8.problem.why) && /Wait a minute/.test(h8.problem.next) && !up().length && noted() === mine && bgs().length === n8, `${JSON.stringify({ r, up: up(), mine, noted: noted(), more: bgs().length - n8 })}`);
        fs.rmSync(copies); r = await go('start'); check(r.ok && up().length === 1 && up()[0] === mine && !(await health()).problem, 'not continued once Claude Code lets it');
      } else if (which === 'git') {
        // a git checkout inside a trusted folder: Claude Code refuses it (its trust is kept at the checkout's root), so Test
        // Lab asks instead of trying; Allow records it at the checkout root; one start
        const ws = fs.realpathSync(process.env.TEST_LAB_WORKSPACE); const cfg = process.env.TEST_LAB_CLAUDE_CONFIG; const before = fs.readFileSync(cfg, 'utf8');
        await until(async () => (await health()).problem?.kind === 'trust', 8000, 'the ask');
        await until(() => js("refreshHealth().then(() => !!document.querySelector('#coord-ask [data-chat=allow-ask]'))"), 8000, 'the ask in the header');
        log('g1 checkout under a trusted folder → starts tried:', bgs().length, '| asks for:', (await health()).problem.folder);
        check(bgs().length === 0 && (await health()).problem.folder === ws, 'Test Lab took a parent\'s trust for the checkout');
        await js("document.querySelector('#coord-ask [data-chat=allow-ask]').click()"); await wait(300);
        await js("document.querySelector('#coord-dialog [data-chat=allow]').click()");
        await until(async () => (await health()).status === 'ready', 15000, 'ready after Allow');
        const was = JSON.parse(before); const now = JSON.parse(fs.readFileSync(cfg, 'utf8'));
        const wsKey = okKey(ws);
        log('g2 Allow → recorded at the checkout root:', now.projects[wsKey]?.hasTrustDialogAccepted === true, '| starts:', bgs().length);
        check(JSON.stringify(now) === JSON.stringify({ ...was, projects: { ...was.projects, [wsKey]: { hasTrustDialogAccepted: true } } }) && bgs().length === 1, 'not recorded at the checkout root, or not one start');
      } else throw new Error(`unknown case ${which}`);
    } catch (err) { log('FAILED', err.message); }
    app.quit();
  });
};
