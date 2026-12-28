// Driven by tests/window.js; fictional data only. The keyboard in the app's questions and lists, and what a ticket's page
// says around a run: real mouse and key events, a data folder and a Jira of its own, sessions of the stand-in Claude Code.
// Every check is made, also after one that failed, so one launch says all that is wrong.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const T = process.env.T; const repo = `${T}/keyboard-repo`; const real = require('./real.js')(win); const { wait, js, until, click, key, find, at, text } = real;
  const log = (...a) => console.log('[h]', ...a); const check = (ok, msg) => { if (!ok) log('FAILED', msg); };
  const shot = async (name) => { await wait(150); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `keyboard-${name}.png`), (await win.webContents.capturePage()).toPNG()); };
  const size = async (w, h) => { win.setContentSize(w, h); await until(`innerWidth === ${w}`).catch(() => {}); await wait(350); };
  const section = async (name, fn) => { try { await fn(); log(name, 'done'); } catch (err) { log('FAILED', `${name}: ${err.message}`); await shot(`failed-${name.replace(/\W+/g, '-')}`).catch(() => {}); await js(`(() => { if (typeof ss !== 'undefined') ss.open = null; studio.view = 'tickets'; renderStudio(); })()`).catch(() => {}); /* the next part starts from the tickets, not from where this one stood */ } };
  // where the keyboard is: in the question, on the page behind it, or nowhere
  const on = () => js(`(() => { const a = document.activeElement; const q = document.querySelector('#overlay .dialog, #coord-dialog'); return !a || a === document.body ? 'nowhere' : (q?.contains(a) ? 'question: ' : 'page: ') + (a.getAttribute('aria-label') || a.textContent.trim()).slice(0, 40); })()`);
  const asked = () => js(`!!document.querySelector('#overlay .dialog, #coord-dialog')`);
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      fs.mkdirSync(repo, { recursive: true }); await real.start(); await size(1280, 860); await until(`!!studio.data`, 40000);
      const made = await js(`(async () => { const c = await S().jiraConnect({ site: 'shop.atlassian.net', email: 'qa@example.test', token: 'stub-token' }); if (!c.ok) return c; return S().saveProject({ project: { name: 'Web shop', notes: '[fake:hand]', repo: ${JSON.stringify(repo)}, jira: { site: 'shop.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, workflow: { trigger: ['Ready for QA'], types: [], onPass: 'Tested', onFail: 'Rework' }, agent: { autonomy: 'autonomous' } } }); })()`);
      if (!made.ok) throw new Error(`no project: ${JSON.stringify(made).slice(0, 300)}`);
      const pid = await js(`(async () => { studio.builder = null; await loadStudio(); renderStudio(); return studio.data.projects[0].id; })()`);
      const ticket = (k) => js(`S().status(${JSON.stringify(pid)}).then((s) => s.tickets.find((t) => t.key === ${JSON.stringify(k)}) ?? null)`);
      const state = async (k, want, ms = 20000) => { const t0 = Date.now(); for (;;) { const t = await ticket(k); if (t?.state === want) return t; if (Date.now() - t0 > ms) throw new Error(`${k} is ${t?.state}, not ${want}`); await wait(120); } };
      const show = () => js(`(async () => { await loadStatus(); renderStudio(); })()`); const open = async (k) => { await click(`#studio .s-ticket[data-key="${k}"]`); await until(`studio.sel === ${JSON.stringify(k)} && studio.drawn === ${JSON.stringify(k)}`); };
      await js(`S().poll(${JSON.stringify(pid)})`); await show(); await until(`!!document.querySelector('.s-ticket[data-key="SHOP-101"]')`);

      await section('questions', async () => {
        await open('SHOP-101'); await click('#studio .runctl [data-s=run]'); await state('SHOP-101', 'running'); await until(`!!document.querySelector('#studio .runctl [data-s=stop]')`);
        // Tab goes round the question's own buttons, and Enter never reaches what is behind it
        await click('#studio .runctl [data-s=stop]'); await until(`!!document.querySelector('#overlay .dialog')`); await wait(150); const first = await on(); const seen = []; for (let i = 0; i < 5; i += 1) { await key('Tab'); seen.push(await on()); }
        log('k1 Tab in the question:', JSON.stringify([first, ...seen])); check(first === 'question: Keep running' && seen.every((x) => x.startsWith('question: ')) && new Set(seen).size === 2, `Tab leaves the question: ${JSON.stringify([first, ...seen])}`);
        check(await js(`!!document.querySelector('#studio').closest('[inert]')`), 'the page behind the question takes keys and clicks');
        for (const k of ['j', 'r', 's', ',']) await key(k); await wait(250); const still = await js(`JSON.stringify([studio.view, studio.sel, !document.querySelector('#sheet')?.hidden && !!document.querySelector('#sheet')])`); check(still === JSON.stringify(['tickets', 'SHOP-101', false]), `a shortcut acts behind the question: ${still}`);
        await key('Escape'); await until(`!document.querySelector('#overlay .dialog')`); await wait(150); const back = await on(); log('k2 after Esc:', back); check(back === 'page: Stop' && (await ticket('SHOP-101')).state === 'running', `after Esc the keyboard is not where it was: ${back}`);
        check(!(await js(`!!document.querySelector('[data-behind]')`)), 'the page stays shut off after the question');
        // a double click opens the question once, with the keyboard in it
        const p = await find('#studio .runctl [data-s=stop]'); await at(p.x, p.y, { times: 2, hold: 40 }); await until(`!!document.querySelector('#overlay .dialog')`); await wait(400); const twice = await on(); log('k3 after a double click:', twice); check(twice === 'question: Keep running', `after a double click the keyboard is ${twice}`);
        await key('Enter'); await wait(250); check(!(await asked()) && (await ticket('SHOP-101')).state === 'running', 'Enter does not press the button that has the keyboard');
        // the coordinator's folder question goes by the same rules
        await js(`(() => { chat.allow = { busy: false, error: null }; renderAllow(); })()`); await wait(150); const folder = await on(); const round = []; for (let i = 0; i < 4; i += 1) { await key('Tab'); round.push(await on()); } log('k4 the folder question:', JSON.stringify([folder, ...round])); await shot('1-folder-question');
        check(folder.startsWith('question: ') && round.every((x) => x.startsWith('question: ')), `Tab leaves the folder question: ${JSON.stringify([folder, ...round])}`); await key('r'); await key('Escape'); await wait(300); check(!(await asked()), 'Esc does not close the folder question'); check((await on()).startsWith('page: '), 'the keyboard is lost after the folder question');
        await js(`(() => { chat.allow = null; renderAllow(); })()`); await js(`S().stop(${JSON.stringify(pid)})`); await state('SHOP-101', 'stopped');
      });
      await section('sessions list', async () => {
        await size(900, 560); // a list longer than the window, held as it is while the keys are tried
        await js(`(() => { window.__refresh = refreshSessions; window.__list = ss.list; refreshSessions = async () => { if (studio.open) renderStudio(); }; ss.list = Array.from({ length: 16 }, (_, i) => ({ id: 's' + i, pid: ${JSON.stringify(pid)}, key: 'SHOP-' + (601 + i), summary: 'Finished test ' + (i + 1), stage: 'Test', state: 'finished', verdict: 'pass', latest: true, startedAt: new Date(Date.now() - i * 6e4).toISOString(), runId: 'SHOP-' + (601 + i) + '-x', runs: [] })); ss.loaded = true; let made = ss.list; Object.defineProperty(ss, 'list', { configurable: true, enumerable: true, get: () => made, set: (l) => { if (l.some((x) => /^SHOP-(6|7)\\d\\d$/.test(x.key))) made = l; else window.__list = l; } }); })()`); // (a real list that was asked for before this may still arrive: it is kept for afterwards)
        await click('#top .navtab[data-act=sessions]'); await until(`document.querySelectorAll('.ss-row[data-key]').length === 16`); for (let i = 0; i < 13; i += 1) await key('j');
        const look = () => js(`(() => { const r = document.querySelector('.ss-row.sel'); const b = r.getBoundingClientRect(); const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return JSON.stringify([r.querySelector('.k').textContent, r.contains(hit)]); })()`).then(JSON.parse);
        const [chosen, seen] = await look(); log('l1 chosen with j:', chosen, seen ? 'in view' : 'out of view'); await shot('2-sessions'); check(seen, `the chosen row, ${chosen}, is out of view`);
        await js(`(() => { ss.list = [{ ...ss.list[0], id: 'new', key: 'SHOP-700', runId: 'SHOP-700-x', startedAt: new Date().toISOString() }, ...ss.list]; renderStudio(); })()`); const [after] = await look(); log('l2 a new session came:', after); check(after === chosen, `another session is chosen when one is added: ${chosen}, then ${after}`);
        await key('Enter'); await wait(300); const opened = await js(`ss.list.find((x) => x.id === ss.open)?.key ?? null`); log('l3 Enter opened:', opened); check(opened === chosen, `Enter opened ${opened}, not ${chosen}`);
        await js(`(() => { ss.open = null; ss.sel = null; delete ss.list; ss.list = window.__list; refreshSessions = window.__refresh; studio.view = 'tickets'; renderStudio(); })()`); await size(1280, 860);
      });
      await section('description', async () => {
        // (Jira's answer is given here, in the place of the app's own: it changes from one reading to the next)
        const { ipcMain } = require('electron'); let answer; const say = (v) => { answer = v; }; ipcMain.removeHandler('studio-ticket-text'); ipcMain.handle('studio-ticket-text', () => answer); const words = () => text('#studio .s-text .pre'); await js('studio.texts = {}');
        const shows = async (re, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { if (re.test(await words())) return true; await wait(80); } return false; };
        say({ ok: true, text: 'The old words.' }); await open('SHOP-104'); await js(`(() => { const d = document.querySelector('#studio .s-text'); if (d && !d.open) d.open = true; })()`); check(await shows(/The old words/), 'the description is not there');
        say({ ok: true, text: 'The new words.' }); await js(`S().poll(${JSON.stringify(pid)})`); await show(); const polled = await shows(/The new words/); log('d1 after a check of Jira:', await words()); check(polled, 'after a check of Jira the open ticket keeps its old description');
        say({ ok: true, text: 'Newer words.' }); await open('SHOP-102'); await open('SHOP-104'); const again = await shows(/Newer words/); log('d2 opened again:', await words()); check(again, 'opened again the ticket keeps its old description');
        say({ ok: false, error: 'Jira could not be reached.' }); await open('SHOP-102'); await open('SHOP-104'); await shows(/out of date/); const old = await words(); log('d3 Jira does not answer:', old); await shot('3-description'); check(/may be out of date/.test(old) && /Newer words/.test(old), `nothing says that the text may be old: ${old}`);
      });
      await section('activity', async () => {
        const jobs = path.join(process.env.TEST_LAB_SESSIONS_HOME, '.claude', 'jobs'); const hand = async () => { const t0 = Date.now(); for (;;) { const id = (await ticket('SHOP-102')).runs.at(-1)?.job; try { if (JSON.parse(fs.readFileSync(path.join(jobs, id, 'state.json'), 'utf8')).tester.step === 'hand') return id; } catch { /* being written */ } if (Date.now() - t0 > 20000) throw new Error('the session does not wait for its cue'); await wait(100); } };
        const activity = async (re) => { await click('#studio [data-pane=activity]'); const t0 = Date.now(); let said = ''; while (Date.now() - t0 < 6000) { said = await text('#studio #s-panel'); if (re.test(said)) break; await wait(100); } return said; };
        await open('SHOP-102'); await click('#studio .runctl [data-s=run]'); await state('SHOP-102', 'running'); fs.writeFileSync(path.join(jobs, await hand(), 'cue.json'), JSON.stringify([{ bash: 'npx playwright test checkout' }])); const before = await activity(/Testing: run/); check(/Testing: run/.test(before), `the test is not in the activity: ${before}`);
        await click('#studio [data-pane=overview]'); await click('#studio .runctl [data-s=pause]'); await state('SHOP-102', 'paused'); await until(`!!document.querySelector('#studio .runctl [data-s=resume]')`); await wait(600); await click('#studio .runctl [data-s=resume]'); await state('SHOP-102', 'running'); await until(`!!document.querySelector('#studio .runctl [data-s=pause]')`); await hand();
        const after = await activity(/resumed it.*Testing/); log('a1 before the pause:', before, '| after Resume:', after); await shot('4-activity'); check(/started the run, resumed it (?!×)/.test(after) && /Testing: run/.test(after), `after Resume the activity from before the pause is gone, or the resume is not said: ${after}`); await click('#studio [data-pane=overview]');
      });
      await section('paused row', async () => {
        await click('#studio .runctl [data-s=pause]'); await state('SHOP-102', 'paused'); await show();
        for (const [w, h] of [[900, 560], [1000, 700], [1480, 900]]) {
          await size(w, h); await until(`!!document.querySelector('#studio .s-ticket[data-key="SHOP-102"] .side')`); const r = JSON.parse(await js(`(() => { const r = document.querySelector('#studio .s-ticket[data-key="SHOP-102"]'); r.scrollIntoView({ block: 'nearest' }); const g = document.createRange(); g.selectNodeContents(r.querySelector('b')); return JSON.stringify({ lines: new Set([...g.getClientRects()].map((x) => Math.round(x.top))).size, title: Math.round(r.querySelector('.sum').getBoundingClientRect().width), row: Math.round(r.clientWidth), spills: r.scrollWidth > r.clientWidth, side: r.querySelector('.side').textContent }); })()`));
          log(`w1 a paused ticket at ${w}:`, JSON.stringify(r)); await shot(`5-paused-${w}`); check(r.lines === 1 && r.title >= 80 && !r.spills, `at ${w} px the paused ticket's row: ${JSON.stringify(r)}`);
        }
        await size(1280, 860); await js(`S().stop(${JSON.stringify(pid)}, 'SHOP-102')`); await state('SHOP-102', 'stopped');
      });
      await section("the team's check", async () => {
        const f = path.join(T, 'keyboard-admit.json'); fs.writeFileSync(f, JSON.stringify({ code: 0, sleep: 7000 }));
        const saved = await js(`(async () => { const r = await S().saveCustom(${JSON.stringify(pid)}, 'admission.command', ${JSON.stringify({ argv: ['node', path.join(__dirname, '..', 'fake-team.js'), f, '{key}'], timeoutSec: 30 })}); if (!r.ok) return r; const i = await S().customInfo(${JSON.stringify(pid)}); return S().confirmCommand(${JSON.stringify(pid)}, 'admission', i.commands.admission.hash); })()`); if (!saved.ok) throw new Error(JSON.stringify(saved).slice(0, 200));
        await js('(async () => { await loadStudio(); renderStudio(); })()'); await open('SHOP-107'); await click('#studio .runctl [data-s=run]'); await until(`!!document.querySelector('#studio [data-asking]')`, 10000); await open('SHOP-104'); await wait(200);
        const says = await text('#queued-says'); const offered = await text('#studio .runctl'); log('c1 another ticket meanwhile:', says, '|', offered); await shot('6-other-ticket');
        check(/press "Run after SHOP-107"/.test(says) && /Run after SHOP-107/.test(offered), `it names a button that is not there: "${says}", offered: "${offered}"`);
        if (/Run after/.test(offered)) { await click('#studio .runctl [data-s=run-after]'); await until(`!!document.querySelector('#queued-says') && !document.querySelector('#studio .run-after')`); const then = await text('#queued-says'); log('c2 asked for:', then); check(/starts by itself after SHOP-107/.test(then) && (await ticket('SHOP-104')).asked, `asked for, it says: ${then}`); await js(`S().dequeue(${JSON.stringify(pid)}, 'SHOP-104')`); }
        await state('SHOP-107', 'running', 20000); await js(`S().stop(${JSON.stringify(pid)})`); await state('SHOP-107', 'stopped');
      });
      // a ticket posted without a look, with a row of signs that has no end and a comment that was cut
      await section('a long row of signs', async () => {
        for (const sign of ['*', '_', '~']) {
          const r = JSON.parse(await js(`(async () => { await loadStudio(); studio.sel = 'SHOP-104'; const t = studio.status.tickets.find((x) => x.key === 'SHOP-104'); const row = ${JSON.stringify(sign)}.repeat(29000); t.state = 'posted'; t.posted = { at: new Date().toISOString(), auto: true, writes: [{ kind: 'comment', ok: true, auto: 'sent by itself' }] }; t.draft = { verdict: 'fail', text: '**Failed:** ' + row + '\\n\\na\\n' + row, summary: row.slice(0, 400), at: new Date().toISOString(), defects: [], attachments: [], warnings: [], notes: [], cuts: ["The run's comment was longer than 29,990 characters, so its end was cut off."] }; const a = performance.now(); renderStudio(); const say = eventHtml({ kind: 'say', at: new Date().toISOString(), text: '**Failed.** ' + row }); return JSON.stringify({ ms: Math.round(performance.now() - a), shown: (document.querySelector('#s-outcome .md')?.textContent.length ?? 0) > 29000, wide: (() => { for (let x = document.querySelector('#s-outcome .md'); x && x.id !== 'studio'; x = x.parentElement) if (x.scrollWidth > x.clientWidth + 1) return x.className || x.tagName; return null; })(), cut: document.querySelector('#s-outcome [data-cut]')?.textContent ?? null, say: say.length > 29000 }); })()`));
          log(`l1 a row of 29,000 ${sign}:`, JSON.stringify(r)); check(r.ms < 1500 && r.shown && r.say, `it holds the page: ${JSON.stringify(r)}`); check(!r.wide, `it makes the page scroll sideways: ${r.wide}`); check(/its end was cut off/.test(r.cut ?? ''), 'a posted ticket does not say that its comment was cut'); await shot('7-long-row');
        }
      });
      log('keyboard ok');
    } catch (err) { log('FAILED', err.message); await shot('failed').catch(() => {}); }
    app.exit(0);
  });
};
