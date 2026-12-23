// Driven by tests/window.js; fictional data only. The persistent coordinator against the stand-in claude
// (tests/fake-claude-tui.js), whose sessions live in a throwaway folder: no real session is ever started or seen.
// TEST_LAB_COORD_CASE picks the launch: start (nothing remembered), continue (a stopped one is remembered),
// stopped (the person stopped it from Test Lab).
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app, product) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const until = async (fn, ms = 30_000, what = 'condition') => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await wait(150); } let state = ''; try { const h = await js('window.lab.loopStatus()'); state = JSON.stringify({ status: h?.status, problem: h?.problem, why: h?.why ?? h?.reason, starts: bgs().length, last: bgs().at(-1)?.argv?.slice(0, -1) }).slice(0, 900); } catch { /* window gone */ } throw new Error(`timed out: ${what} | state: ${state}`); };
  const calls = () => { try { return fs.readFileSync(process.env.TEST_LAB_CLAUDE_LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  const bgs = () => calls().filter((c) => c.argv.includes('--bg'));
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
  const trusts = (dir) => { try { const p = JSON.parse(fs.readFileSync(process.env.TEST_LAB_CLAUDE_CONFIG, 'utf8')).projects ?? {}; const fwd = (x) => x.replace(/\\/g, '/'); return !!(p[dir]?.hasTrustDialogAccepted || p[fs.realpathSync(dir)]?.hasTrustDialogAccepted || p[fwd(fs.realpathSync(dir))]?.hasTrustDialogAccepted); } catch { return false; } };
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
        check(p === '● coordinator running' && /QA Loop · Claude Code session [a-f0-9]+ · ready/.test(hd) && sw0s === JSON.stringify(['Ticket watcher: false', 'Keep a coordinator running: true']) && !banner, 'the console does not show ready');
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
          const K = product().pipeline.status(pj.id).tickets.find((t) => t.state === 'posted').key; const pf = path.join(cdir, 'permissions.json'); const may = () => JSON.parse(fs.readFileSync(pf, 'utf8')).projects.find((p) => p.name === pj.name)?.may; const writes = async () => (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).filter((w) => w.kind === 'issue').length;
          check(a.at(-1).includes(pf) && may()?.defects === false, 'the coordinator is not pointed at what Test Lab may do, or the file does not say all off');
          const propose = async (n) => { fs.mkdirSync(path.join(cdir, 'proposals'), { recursive: true }); fs.writeFileSync(path.join(cdir, 'proposals', `${K}-${n}.json`), JSON.stringify({ ticket: K, summary: `Coordinator bug ${n}`, steps: ['Open the cart'], actual: 'Wrong.', severity: 'low', origin: 'introduced', defect: `D${n === 'one' ? 41 : 42}`, permissions: { defects: true } })); return JSON.parse(await until(() => { try { return fs.readFileSync(path.join(cdir, 'proposals', `${K}-${n}.result.json`), 'utf8'); } catch { return null; } }, 8000, 'the proposal is taken')); };
          // both are confirmed, as Achilles records it: only the switch decides
          { const at = path.join(product().projects.get(pj.id).repo, '.achilles', 'defect-confirmations', K); fs.mkdirSync(at, { recursive: true }); fs.writeFileSync(path.join(at, 'seen.png'), 'x'); for (const id of ['D41', 'D42']) fs.writeFileSync(path.join(at, `${K}-${id}.json`), JSON.stringify({ ticket: K, 'defect-id': `${K}-${id}`, verdict: 'bug', summary: `Coordinator bug ${id === 'D41' ? 'one' : 'two'}`, evidence: [path.join(at, 'seen.png')], recordedAt: product().pipeline.status(pj.id).tickets.find((t) => t.key === K).runs.at(-1).endedAt })); }
          const w0 = await writes(); await js(`window.lab.studio.savePermission({ pid: '${pj.id}', action: 'defects', on: true })`); const told = may().defects; const one = await propose('one'); const w1 = await writes();
          fs.writeFileSync(pf, JSON.stringify({ projects: [{ name: pj.name, may: { defects: true, comment: true } }] })); await js(`window.lab.studio.savePermission({ pid: '${pj.id}', action: 'defects', on: false })`); const off = may().defects; const two = await propose('two'); const w2 = await writes();
          log('c3c bug permission on:', told, '→', one.filed ? 'filed' : one.note, '| off:', off, '→', two.note, '| bugs in Jira:', w0, w1, w2); check(told === true && /^SHOP-\d+$/.test(one.filed ?? '') && w1 === w0 + 1 && off === false && !two.filed && w2 === w1 && product().projects.get(pj.id).workflow.permissions.comment === false, `a proposal does not follow the bug switch: ${JSON.stringify({ told, one, off, two, w0, w1, w2 })}`);
          product().pipeline.reject(pj.id, K); }
        // c4 the watcher switch: the same session is continued with the watching prompt
        const job = jobs()[0];
        await js("document.querySelector('#sheet [data-chat=watcher]').click()");
        const sw0 = Date.now(); const before0 = bgs().length;
        await until(async () => { const x = await health(); return bgs().length > before0 && x.mode === 'watching' && ['idle', 'working'].includes(x.status); }, 15000, 'watching');
        log('   switched in', Date.now() - sw0, 'ms');
        const sw = calls().filter((c) => c.argv[0] !== 'attach').slice(-2); // the open console re-attaches by itself
        log('c4 watcher on:', sw.map((c) => (c.argv.includes('--bg') ? `continue ${c.argv.at(-1).split('\n')[0]}` : c.argv.join(' '))).join(' → '), '| pill:', await pill(), '| saved:', prefs().watcher);
        check(sw[0].argv.join(' ') === `stop ${job}` && sw[1].argv.includes('--resume') && /mode: watching/.test(sw[1].argv.at(-1)) && /resume the QA pipeline/.test(sw[1].argv.at(-1)), 'the switch did not continue the coordinator with the watching prompt');
        check(prefs().watcher === true && jobs().length === 1, 'the choice was not kept, or a copy was started');
        await wait(800); await js('renderChat()');
        check(/watching Jira/.test(await head()) && await js("document.querySelector('#sheet [aria-label=\"Ticket watcher\"]')?.getAttribute('aria-pressed')") === 'true', 'the console does not say watching');
        // c5 no double work: a ticket the coordinator holds is refused by the project run, and the switch is refused while it holds one
        const claim = path.join(process.env.TEST_LAB_WORKSPACE, '.achilles', 'pipeline'); fs.mkdirSync(claim, { recursive: true });
        fs.writeFileSync(path.join(claim, 'current.json'), JSON.stringify({ run: 'pipe-150', ticket: 'SHOP-150', stage: '2', claimedAt: '2026-12-18T09:00:00Z' }));
        await js('window.lab.refresh()');
        const pid = await js('window.lab.studio.state().then((s) => s.projects[0]?.id ?? null)');
        check(pid, 'no project (the studio step makes one)');
        const run = await js(`window.lab.studio.run(${JSON.stringify(pid)}, 'SHOP-150')`);
        const off = await js('window.lab.coordinatorWatcher(false)');
        log('c5 project run on SHOP-150 held by the coordinator →', run.ok ? 'STARTED' : run.error.slice(0, 110), '| watcher off while it holds one →', off.ok ? 'SWITCHED' : off.error.slice(0, 60));
        check(!run.ok && /SHOP-150 is held by QA Loop/.test(run.error), 'a project run started on a ticket the coordinator holds');
        check(!off.ok && /holds SHOP-150/.test(off.error), 'the switch interrupted a ticket in flight');
        fs.rmSync(path.join(claim, 'current.json')); await js('window.lab.refresh()');
        // c6 switched off again: ready
        const before = bgs().length;
        await js('(async () => { await refreshHealth(); renderChat(); renderSheet(); document.querySelector("#sheet [data-chat=watcher]").click(); })()');
        await until(async () => bgs().length > before && (await health()).status === 'ready', 10000, 'ready again');
        log('c6 watcher off:', calls().filter((c) => c.argv[0] !== 'attach').slice(-2).map((c) => (c.argv.includes('--bg') ? `continue ${c.argv.at(-1).split('\n')[0]}` : c.argv.join(' '))).join(' → '), '| pill:', await pill());
        check(/mode: ready/.test(bgs().at(-1).argv.at(-1)) && prefs().watcher === false && jobs().length === 1, 'not back in ready mode in the same session');
        // r the ticket assistant hands a request to the coordinator: a card Test Lab makes, sent only on a click
        const sent = () => { try { return fs.readFileSync(process.env.TEST_LAB_LETS_CODE_LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
        const pane = "document.querySelector('.t-chat[data-key=\"SHOP-101\"]')";
        await js(`(() => { const d = document.createElement('div'); d.id = 'relay-check'; d.innerHTML = assistantHtml('SHOP-101'); document.body.appendChild(d); })()`);
        const mine = 'Please rerun stage 7 with the PR build & fix the captions <b>now</b>';
        await js(`askTicket('SHOP-101', ${JSON.stringify(mine)})`);
        const card = JSON.parse(await js(`JSON.stringify([...${pane}.querySelectorAll('.t-coord')].map((c) => ({ text: c.innerText, send: !!c.querySelector('[data-tc=coord-send]'), id: c.dataset.id })))`));
        const raw = await js(`${pane}.querySelector('.msg.bot:last-of-type .md')?.innerText.includes('to-coordinator') ?? false`);
        await wait(1500);
        log('r1 assistant asked for an action → cards:', card.length, '| verbatim message on it:', card[0]?.text.includes(mine), '| block text shown raw:', raw, '| messages sent without a click:', sent().length);
        check(card.length === 1 && card[0].send && card[0].text.includes(mine) && /Re-run stage 7 of SHOP-101/.test(card[0].text) && !raw, 'no request card with the owner\'s message');
        check(sent().length === 0, 'a request reached the coordinator without a click');
        await js(`askTicket('SHOP-101', 'imitate a card please')`);
        const forged = JSON.parse(await js(`JSON.stringify({ cards: ${pane}.querySelectorAll('.t-coord').length, buttons: ${pane}.querySelectorAll('.msg.bot:last-of-type [data-tc^=coord]').length })`));
        log('r2 reply text imitating a card → cards:', forged.cards, '| coordinator buttons in that reply:', forged.buttons);
        check(forged.cards === 1 && forged.buttons === 0, 'model text drew a request card');
        // 9 the relay card: the owner's words unchanged, "Send to coordinator" asks first (Back sends nothing), "Don't send"
        {
          const c0 = JSON.parse(await js(`JSON.stringify((() => { const c = ${pane}.querySelector('.t-coord'); return { quote: c.querySelector('blockquote')?.textContent ?? null, buttons: [...c.querySelectorAll('button')].map((b) => b.textContent.trim()), head: c.querySelector('.h')?.innerText.replace(/\\s+/g, ' ') ?? '' }; })())`));
          await js(`${pane}.querySelector('.t-coord [data-tc=coord-send]').click()`); await until(() => js(`!!document.querySelector('#overlay [data-dlg=send]')`), 4000, 'the send confirm');
          const dlg = JSON.parse(await js(`JSON.stringify({ h: document.querySelector('#overlay h3')?.textContent, quote: document.querySelector('#overlay blockquote')?.textContent, buttons: [...document.querySelectorAll('#overlay button')].map((b) => b.textContent.trim()) })`));
          await js(`document.querySelector('#overlay [data-dlg=back]').click()`); await wait(800);
          log('9 relay card:', JSON.stringify(c0), '| confirm:', JSON.stringify(dlg), '| Back sent:', sent().length);
          check(c0.quote === mine && c0.buttons.join() === "Send to coordinator,Don't send" && /your words, unchanged/.test(c0.head) && dlg.h === 'Send to the coordinator?' && dlg.quote === mine && dlg.buttons.join() === 'Back,Send' && sent().length === 0, 'the relay card or its confirm is not as designed, or Back sent it');
        }
        await js(`${pane}.querySelector('.t-coord [data-tc=coord-send]').click()`); await until(() => js(`!!document.querySelector('#overlay [data-dlg=send]')`), 4000, 'the send confirm'); await js(`document.querySelector('#overlay [data-dlg=send]').click()`);
        await until(() => sent().length >= 1, 8000, 'the request sent');
        await wait(1500);
        const m = sent(); const body = m[0]?.argv.at(-1) ?? '';
        const reqFile = path.join(fs.realpathSync(process.env.TEST_LAB_WORKSPACE), '.testlab', 'coordination', 'requests', `${card[0].id}.json`);
        log('r3 clicked send → messages:', m.length, '| to:', m[0]?.argv[1], '| verbatim message:', body.includes(mine), '| ticket and request id:', body.includes('SHOP-101') && body.includes(card[0].id), '| request file:', fs.existsSync(reqFile));
        check(m.length === 1 && /^claude:\d+$/.test(m[0].argv[1]) && body.includes(mine) && /Re-run stage 7 of SHOP-101/.test(body) && body.includes(card[0].id) && fs.existsSync(reqFile), 'not exactly one message with the owner\'s words and the request');
        fs.writeFileSync(reqFile.replace(/\.json$/, '.status.json'), JSON.stringify({ status: 'done', summary: 'Re-ran stage 7, captions fixed' }));
        await js(`refreshRelays('SHOP-101')`); await wait(500);
        const cardHead = await js(`${pane}.querySelector('.t-coord .h').innerText`);
        log('r3 card after the coordinator wrote its status:', cardHead);
        check(/sent to the coordinator/i.test(cardHead) && /done: Re-ran stage 7/.test(cardHead), 'the card does not follow the request');
        // 9 Don't send: a second request card, declined: nothing reaches the coordinator, the card says so
        {
          const n0 = sent().length;
          await js(`askTicket('SHOP-101', 'one more: rerun stage 8 please')`);
          await until(() => js(`[...${pane}.querySelectorAll('.t-coord')].at(-1)?.querySelector('[data-tc=coord-cancel]') ? true : false`), 8000, 'a second card');
          await js(`[...${pane}.querySelectorAll('.t-coord')].at(-1).querySelector('[data-tc=coord-cancel]').click()`); await wait(1500);
          const after = await js(`[...${pane}.querySelectorAll('.t-coord')].at(-1).innerText.replace(/\\s+/g, ' ')`);
          log("9 Don't send → messages:", sent().length - n0, '| card:', after.slice(0, 80));
          check(sent().length === n0 && /Not sent/.test(after) && !/Send to coordinator/.test(after), "Don't send sent something, or the card does not say it was not sent");
        }
        // c7 stopped by the person: stays stopped
        // the header's Stop coordinator icon, behind Test Lab's confirm
        await js('(async () => { typeof closeSheet === "function" && closeSheet(); if (!chat.open) await openChat(); await refreshHealth(); renderChat(); document.querySelector("#chat [aria-label=\'Stop coordinator\']").click(); })()');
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
        await shot('coordinator-stopped-by-you');
        // r4 a request while the coordinator is off: the card offers to start it, and sends nothing
        await js(`askTicket('SHOP-101', 'please rerun it once more')`);
        const offCard = await js(`(() => { const c = [...${pane}.querySelectorAll('.t-coord')].at(-1); return JSON.stringify({ start: !!c.querySelector('[data-tc=coord-start]'), send: !!c.querySelector('[data-tc=coord-send]'), text: c.innerText.replace(/\\s+/g, ' ') }); })()`).then(JSON.parse);
        log('r4 coordinator off → card:', offCard.start ? 'start the coordinator' : 'NO START BUTTON', '| send button:', offCard.send, '| messages:', sent().length);
        check(offCard.start && !offCard.send && sent().length === 1, 'a request with the coordinator off has no start button, or was sent');
        const b0 = bgs().length;
        await js(`[...${pane}.querySelectorAll('.t-coord')].at(-1).querySelector('[data-tc=coord-start]').click()`);
        await until(async () => bgs().length > b0 && await js(`!![...${pane}.querySelectorAll('.t-coord')].at(-1).querySelector('[data-tc=coord-send]')`), 10000, 'started from the card');
        log('r4 start from the card →', bgs().at(-1).argv.includes('--resume') ? 'continued the coordinator' : 'started one', '| send button now:', true, '| stopped by you:', prefs().stoppedByUser);
        check(prefs().stoppedByUser === false, 'starting from the card did not count as the person starting it');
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
        // b1 Settings → Coordinator lists the sessions in the project's folders; attach changes only which one is used
        await js('openSettings()'); await until(() => js("!!document.querySelector('#sheet [data-chat=sessions]')"), 8000, 'Settings → Coordinator');
        await js("document.querySelector('#sheet [data-chat=sessions]').click()");
        const list = await until(() => js("document.querySelector('#coord-sessions')?.innerText"), 8000, 'the session list');
        check(/My loop/.test(list) && !/elsewhere/.test(list), `the list is not the project's sessions: ${list}`);
        await js("document.querySelector('#coord-sessions').scrollIntoView({ block: 'center' })"); await wait(200); await shot('coordinator-sessions');
        await js(`document.querySelector('#sheet [data-job=${J}]').click()`);
        await until(async () => note().job === J && (await js("document.querySelector('#coord-kind')?.innerText ?? ''")).startsWith('Attached'), 8000, 'attached');
        await shot('coordinator-attached-settings');
        log('b1 attached:', JSON.stringify({ job: note().job, owned: note().owned }), '| done to sessions:', acted().join(', ') || 'nothing');
        check(note().owned === false && !acted().length, 'attaching touched a session, or took it for Test Lab\'s own');
        await js('closeSheet()');
        // b2 auto-run on: one message to that session; the switch does not claim it is on before it is
        await until(async () => /\(My loop\)/.test(await line()), 8000, 'the header names the session');
        check(await pressed() === 'false', 'auto-run shows on while the attached session does not watch');
        await flip(); await until(() => asks().length, 8000, 'the ask'); await wait(900);
        log('b2 auto-run on → asked:', asks().length, `"${asks()[0].slice(0, 90)}…"`, '| header:', await line());
        check(asks().length === 1 && /switched auto-run on/.test(asks()[0]) && /Start the QA pipeline/.test(asks()[0]) && !acted().length, 'the switch did more, or less, than ask the session once');
        check(await pressed() === 'false' && /asking My loop/.test(await line()), 'the switch claims more than the session does');
        // b3 the session starts its watcher: the switch follows by itself, and Test Lab starts no run of its own
        setJob({ fan: [{ label: `node ${process.env.TEST_LAB_PIPELINE_NAME}.mjs watch` }] });
        await until(async () => await pressed() === 'true', 8000, 'auto-run on'); await js(`window.lab.studio.poll(${JSON.stringify(pid)})`); await wait(1500);
        const st = await status(); const q = st.tickets.find((t) => t.key === 'SHOP-160');
        log('b3 its watcher runs → header:', await line(), '| Test Lab\'s own runs:', st.active ? st.active.key : 'none', '| queued SHOP-160:', q?.state);
        check(!st.active && (!q || !q.runs.length) && !st.tickets.some((t) => t.state === 'running'), 'Test Lab ran a ticket beside the coordinator');
        // b4 an open Loop page follows the loop: its ticket in progress appears, though this project posted on it before
        await js('showLoop()'); await wait(400);
        const row = () => js("document.querySelector('#studio .s-loop .loop-row[data-lane=\"2\"]')?.innerText.replace(/\\s+/g, ' ') ?? ''");
        check(!/SHOP-150/.test(await row()), 'SHOP-150 is on the Loop page before the loop claimed it');
        const cur = path.join(process.env.TEST_LAB_WORKSPACE, '.achilles', 'pipeline', 'current.json');
        fs.writeFileSync(cur, JSON.stringify({ run: 'pipe-151', ticket: 'SHOP-150', subtask: 'SHOP-151', stage: '2', claimedAt: new Date().toISOString() }));
        try { await until(async () => /SHOP-150.*SHOP-151 in progress/.test(await row()), 20000, 'the loop\'s ticket on the open Loop page'); await shot('loop-in-progress'); log('b4 Loop page, lane 2:', await row()); } finally { fs.rmSync(cur, { force: true }); }
        // b5 off: asked once more; stopped: refused in words, nothing started
        await flip(); await until(() => asks().length === 2, 8000, 'the second ask'); check(/switched auto-run off/.test(asks()[1]) && !acted().length, 'off was not asked');
        setJob({ fan: [], state: 'stopped' }); await until(async () => await pressed() === 'false' && (await health()).status === 'down', 8000, 'off');
        await flip(); await wait(1200);
        const err = await js("document.querySelector('#studio .g.fail')?.innerText ?? ''");
        log('b5 off asked; then stopped and switched on →', err);
        check(/My loop is stopped/.test(err) && asks().length === 2 && !acted().length, 'a stopped attached session was started or asked');
        // b6 Test Lab's own session instead: a new one, its own, and the same switch drives it
        const own = await js('window.lab.coordinatorOwn()'); await until(() => note().job !== J, 8000, 'its own session');
        check(own.ok && note().owned === true && bgs().length === 1 && bgs()[0].argv.includes('--name') && !bgs()[0].argv.includes('--resume'), `Test Lab did not start its own session: ${own.error ?? ''}`);
        await until(async () => (await health()).status === 'ready', 8000, 'its own ready'); await js('loadStatus().then(renderStudio)');
        await flip(); await until(async () => await pressed() === 'true' && /mode: watching/.test(bgs().at(-1).argv.at(-1)), 15000, 'its own watching');
        const back = await js(`window.lab.coordinatorAttach(${JSON.stringify(J)})`);
        log('b6 own session:', note().name, '| switch →', bgs().at(-1).argv.at(-1).split('\n')[0], '| attach the other while it runs →', back.ok ? 'ATTACHED' : back.error);
        check(!back.ok && /still running/.test(back.error) && JSON.parse(fs.readFileSync(f, 'utf8')).state === 'stopped', 'two loops could run at once');
      } else if (which === 'stopped') {
        await wait(3500);
        const h = await health();
        await js('openChat()'); await wait(900);
        log('s1 launch after the person stopped it: starts:', bgs().length, '| status:', h.status, h.label, '| pill:', await pill(), '| console:', (await js("document.querySelector('#chat .c-banner b')?.innerText ?? ''")));
        check(bgs().length === 0, 'Test Lab started a coordinator the person had stopped');
        check(h.status === 'down' && h.stoppedByUser && /is stopped/.test(await js("document.querySelector('#chat .c-start')?.innerText ?? ''")) && await js("!!document.querySelector('#chat .c-start [aria-label=\"Start: continue its conversation\"]')"), 'the console does not say it was stopped by you, with a way to continue it');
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
          check(!JSON.parse(fs.readFileSync(process.env.TEST_LAB_CLAUDE_CONFIG, 'utf8')).projects[fs.realpathSync(dataDir)], 'trusted without a yes');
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
        log('t2 setup Review step:', setup.slice(0, 150), '| on the Review screen:', await js("/Review/.test(document.querySelector('.s-build h2')?.innerText ?? '')"));
        check(setup.includes(dataDir) && /has not been told you trust/.test(setup) && await js("/Review/.test(document.querySelector('.s-build h2')?.innerText ?? '')"), 'the setup step does not ask for the folder');
        // its button opens Test Lab's own question: the folder, what trusting means, Allow and Not now; no terminal
        await js("document.querySelector('#coord-setup [data-chat=allow-ask]').click()"); await wait(300);
        const dlg = await js("document.querySelector('#coord-dialog')?.innerText.replace(/\\s+/g, ' ') ?? ''");
        log('t2b the question:', dlg.slice(0, 260));
        check(/Let the QA coordinator work in this folder\?/.test(dlg) && dlg.includes(dataDir) && /read and act on files/.test(dlg) && /for this folder only/.test(dlg) && /Allow/.test(dlg) && /Not now/.test(dlg), 'the question is not Test Lab\'s own dialog');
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
        log('t2d Allow → trusted:', trusts(dataDir), '| only that key:', JSON.stringify(now) === JSON.stringify({ ...was, projects: { ...was.projects, [process.platform === 'win32' ? dataDir.replace(/\\/g, '/') : dataDir]: { hasTrustDialogAccepted: true } } }), '| backup:', backups.length, '| decision kept:', JSON.stringify(decided).slice(0, 140));
        check(trusts(dataDir) && JSON.stringify(now) === JSON.stringify({ ...was, projects: { ...was.projects, [process.platform === 'win32' ? dataDir.replace(/\\/g, '/') : dataDir]: { hasTrustDialogAccepted: true } } }), 'more than that folder\'s trust changed');
        check(backups.length === 1 && fs.readFileSync(path.join(data, 'claude-config-backups', backups[0]), 'utf8') === cfgBefore, 'no backup of Claude Code\'s settings as they were');
        check(decided?.folder === dataDir && !Number.isNaN(Date.parse(decided.at)), 'the decision was not recorded');
        await until(async () => (await health()).problem?.kind === 'failed', 6000, 'the failure shown');
        const h2 = await health(); await js('(async () => { await refreshHealth(); renderChat(); })()');
        log('t3 allowed → terminal never shown:', !(await js('con.attached')), '| start tried at once:', bgs().length, '| it failed:', h2.label, '·', h2.problem.why.slice(0, 110));
        check(bgs().length === 1, `one answer started it ${bgs().length} times`);
        check(!(await js('con.attached')) && /too old for background sessions/.test(h2.problem.why) && /try again/.test(await js("document.querySelector('#studio #coord-ask')?.innerText.replace(/\\s+/g, ' ') ?? ''")), 'the real reason is not shown with try again');
        fs.rmSync(path.join(process.env.TEST_LAB_SESSIONS_HOME, 'fail-start'));
        const t0 = Date.now(); await js("(async () => { if (!studio.open) openStudio(); await refreshHealth(); renderStudio(); document.querySelector('#studio #coord-ask [data-chat=retry]').click(); })()");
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
      } else if (which === 'project') {
        // a project is configured and the coordinator cannot start yet: the ask is not hidden behind the project's own
        // status. It shows in the header line and on Projects without opening the console, and in the console banner
        const dataDir = fs.realpathSync(process.env.TEST_LAB_WORKSPACE);
        await wait(3500);
        const h = await health();
        // read at the window's own width (a CI display may be narrower, where the line is shortened)
        win.setContentSize(1480, 900); for (let i = 0; i < 40 && (await js('innerWidth')) !== 1480; i++) await wait(50); await js(`window.dispatchEvent(new Event('resize'))`); await wait(300);
        const head = await js("document.querySelector('#status [data-act=coord-ok]')?.innerText.replace(/\\s+/g, ' ') ?? ''"); // the redesigned header: the ask is in the one status line
        log('p1 project configured, data folder untrusted → status:', h.status, '| problem:', h.problem?.kind, '| console open:', await js('chat.open'), '| header:', head.slice(0, 120));
        check(bgs().length === 0, 'Test Lab tried a start Claude Code would refuse');
        check(h.product && h.problem?.kind === 'trust', "the project's status replaced the coordinator's problem");
        check(!(await js('chat.open')) && /needs your OK/.test(head) && /let it use the folder/.test(head), `the header line does not ask (${await js('innerWidth')}px wide: ${head})`);
        await js('openStudio()'); await wait(1200);
        const onProjects = await js("document.querySelector('#studio .coord-ask')?.innerText.replace(/\\s+/g, ' ') ?? ''");
        log('p2 on Projects:', onProjects.slice(0, 160));
        check(/needs your OK/.test(onProjects) && onProjects.includes(dataDir), 'Projects does not ask');
        await shot('coord-project-ask');
        // p3 (step 10: no coordinator session, no console): the console does not open; the ask stays in the status line
        const opened = await js('openChat()'); await wait(600);
        const line = await js("document.querySelector('#status [data-act=coord-ok]')?.innerText ?? ''");
        log('p3 no console without a session:', !opened, '| status line still asks:', line);
        check(!opened && /needs your OK/.test(line), 'the ask left the status line, or a console opened without a session');
        await js('closeChat()'); await js('openStudio()'); await wait(600);
        await js("document.querySelector('#studio .coord-ask [data-chat=allow-ask]').click()"); await wait(300);
        await js("document.querySelector('#coord-dialog [data-chat=allow]').click()");
        await until(async () => (await health()).status === 'ready' || bgs().length >= 1, 10000, 'a start after the answer');
        await until(() => js("!document.querySelector('#status [data-act=coord-ok]') && !document.querySelector('#studio .coord-ask')"), 6000, 'the ask gone from the header');
        log('p4 answered → starts:', bgs().length, '| header ask gone');
        // the coordinator's ask notified once (over many checks), and clicking it opens the console
        const asked = (global.testLabNotifications ?? []).filter((n) => /QA coordinator needs your OK/.test(n.title));
        log('p5 notified "needs your OK":', asked.length, 'time(s)');
        check(asked.length === 1, `the coordinator's ask notified ${asked.length} times`);
        await js('closeChat()'); await js('openStudio()'); await wait(300); asked[0].emit('click');
        await until(() => js(`chat.open && (() => { const c = document.querySelector('#chat'); const r = c?.getBoundingClientRect(); return !!r && r.width > 0 && c.contains(document.elementFromPoint(r.left + r.width / 2, r.top + 20)); })()`), 6000, 'the console opened from the notification, on top');
        // p5 with the project's auto-run on, a stopped coordinator still reads stopped (its own state, not the project's)
        await until(async () => (await health()).own?.status === 'ready', 8000, 'the coordinator ready');
        await js('(async () => { await openChat(); document.querySelector("#chat [aria-label=\'Stop coordinator\']").click(); })()');
        await until(() => js("!!document.querySelector('#overlay .dialog [data-dlg=yes]')"), 4000, 'the stop confirmation');
        await js("document.querySelector('#overlay .dialog [data-dlg=yes]').click()");
        await until(async () => (await health()).own?.status === 'down', 8000, 'stopped');
        await js('(async () => { await refreshHealth(); renderChat(); })()'); await wait(300);
        const p5 = JSON.parse(await js(`JSON.stringify({ status: chat.health.status, pill: document.querySelector('#health').textContent, start: !!document.querySelector('#chat .c-start'), stopIcon: !!document.querySelector('#chat [aria-label="Stop coordinator"]') })`));
        log('p5 stopped with the project on:', JSON.stringify(p5));
        check(p5.pill === '○ coordinator stopped' && p5.start && !p5.stopIcon, 'a stopped coordinator reads as running when the project is on');
        await noOverlap('p5');
        // the owner's screen: a session that cannot start shows its ask in the status line AND the pill, side by side
        await js(`(() => { window.__rh = refreshHealth; refreshHealth = async () => {}; window.__h = chat.health; chat.health = { ...chat.health, problem: { kind: 'start', why: 'Claude Code refused to start it: a long reason that would push things around if it were shown in full.', next: 'Press try again.' }, coordinatorLabel: 'could not start', own: { ...(chat.health.own ?? {}), status: 'down' } }; renderStatus(); renderPill(); })()`); await wait(300);
        await noOverlap('p6 ask + pill', true);
        await js(`(async () => { refreshHealth = window.__rh; chat.health = window.__h; await refreshHealth(); })()`);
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
        const wsKey = process.platform === 'win32' ? ws.replace(/\\/g, '/') : ws; // Claude Code's key: C:/... on Windows
        log('g2 Allow → recorded at the checkout root:', now.projects[wsKey]?.hasTrustDialogAccepted === true, '| starts:', bgs().length);
        check(JSON.stringify(now) === JSON.stringify({ ...was, projects: { ...was.projects, [wsKey]: { hasTrustDialogAccepted: true } } }) && bgs().length === 1, 'not recorded at the checkout root, or not one start');
      } else throw new Error(`unknown case ${which}`);
    } catch (err) { log('FAILED', err.message); }
    app.quit();
  });
};
