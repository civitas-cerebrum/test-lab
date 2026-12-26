// Slips of the hand, on its own copy of the project with invented tickets (tests/window/inbox-fixture.js): two clicks in
// the same instant, a double click where the page changes under it, typing while a post is under way, an error that
// belongs to another ticket, a click on what the coordinator asks for. Real mouse and key events.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app, product) => {
  const h = require('./real.js')(win); const { wait, js, click, type, key, text } = h; const log = (...a) => console.log('[h]', ...a);
  const check = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); };
  const until = async (fn, why, ms = 15_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await (typeof fn === 'string' ? js(fn) : fn()); if (v) return v; await wait(60); } throw new Error(`timed out: ${why ?? fn}`); };
  const shot = async (name) => { await wait(200); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `slips-${name}.png`), (await win.webContents.capturePage()).toPNG()); };
  const size = async (w, hh) => { win.setContentSize(w, hh); for (let i = 0; i < 60 && (await js('innerWidth')) !== w; i += 1) await wait(50); await js(`window.dispatchEvent(new Event('resize'))`); await wait(300); };
  const jobs = path.join(process.env.TEST_LAB_SESSIONS_HOME, '.claude', 'jobs');
  const answer = () => { for (const j of fs.readdirSync(jobs)) { try { const st = JSON.parse(fs.readFileSync(path.join(jobs, j, 'state.json'), 'utf8')); if (st.tester && st.state === 'blocked' && !fs.existsSync(path.join(jobs, j, 'answer'))) fs.writeFileSync(path.join(jobs, j, 'answer'), '1'); } catch { /* not a session folder */ } } };
  let done = false; app.on('will-quit', () => { if (!done) log('FAILED Test Lab quit before the checks were through'); });
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      await h.start(); await until(`typeof studio !== 'undefined' && !!studio.status && !studio.builder`, 'the project', 40_000); const pipe = product().pipeline; const pid = await js('studio.pid'); const T = (k) => pipe.status(pid).tickets.find((t) => t.key === k);
      const row = (k) => `#studio .s-ticket[data-key="${k}"]`; const redraw = () => js('loadStatus().then(renderStudio)'); const at = () => js(`JSON.stringify({ sel: studio.sel, view: studio.view, pane: studio.pane, focus: document.activeElement?.id ?? '', pin: document.querySelector('#pin')?.dataset.pin ?? null })`).then(JSON.parse);
      const jira = (q) => fetch(`${process.env.TEST_LAB_JIRA_BASE}${q}`).then((r) => r.json()); const sent = async (k) => (await jira('/__writes')).filter((w) => w.kind === 'comment' && w.key === k).length;
      await size(1480, 900); const failed = []; const part = async (name, fn) => { try { await fn(); log('ok', name); } catch (err) { failed.push(`${name}: ${err.message}`); log('NOT YET', name, err.message.slice(0, 600)); await shot(`not-${name}`); await js(`document.querySelector('#overlay .scrim')?.click()`).catch(() => {}); } };
      const slow = (name, ms, real = pipe[name]) => { pipe[name] = async (...x) => { await wait(ms); return real(...x); }; return () => { pipe[name] = real; }; };
      const post = async (k) => { if ((await at()).sel !== k) await click(row(k)); await click('#pin [data-s=approve]'); await until(`!!document.querySelector('#overlay [data-dlg=post]')`, 'the question'); await click('#overlay [data-dlg=post]'); };
      const mouse = async (type, x, y, n) => h.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: n }); const press = async (x, y, n) => { await mouse('mousePressed', x, y, n); await mouse('mouseReleased', x, y, n); };
      // 1 two drafts, the same word for word, and a click on the other one in the same instant: what is named is what is posted, or nothing is
      await part('same-instant', async () => {
        check(T('SHOP-614').draft.sha === T('SHOP-615').draft.sha, 'the two drafts are not the same');
        for (const [first, then] of [['post', 'row'], ['row', 'post']]) {
          await click(row('SHOP-614')); await until(`document.querySelector('#studio .s-thead')?.innerText.includes('SHOP-614')`, 'its page');
          await js(`(() => { const b = { post: document.querySelector('#pin [data-s=approve]'), row: document.querySelector('${row('SHOP-615')}') }; b.${first}.click(); b.${then}.click(); })()`); await wait(700); const asked = await text('#overlay .dialog'); log(`1 ${first}, then ${then}: asked`, JSON.stringify(asked.slice(0, 80)), '| page', (await at()).sel); check(!/615/.test(asked), `Post was pressed on SHOP-614, and it asks: ${asked}`);
          if (asked) await click('#overlay [data-dlg=back]'); check(!(await sent('SHOP-614')) && !(await sent('SHOP-615')), 'something was posted without a yes'); await wait(700);
        }
      });
      // 2 a double click on "next": the second click does not press what has just appeared there; a button that throws something away never has the keyboard
      await part('double-click', async () => {
        for (const gap of [60, 250]) {
          await js(`studio.next = null; renderStudio()`); const k = pipe.status(pid).tickets.filter((t) => t.state === 'awaiting-approval').map((t) => t.key).sort().at(-1); await post(k); await until(`document.activeElement?.dataset?.s === 'next-draft'`, 'the next one', 30_000); await wait(600);
          const p = JSON.parse(await js(`JSON.stringify((() => { const r = document.querySelector('[data-s=next-draft]').getBoundingClientRect(); return { x: Math.round(r.right - 24), y: Math.round(r.top + r.height / 2) }; })())`)); await h.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y }); await press(p.x, p.y, 1); await wait(gap); await press(p.x, p.y, 2); await wait(500); const d = await text('#overlay .dialog'); log(`2 double click, ${gap} ms apart:`, k, '→', (await at()).sel, '| asked:', JSON.stringify(d)); check(!d && (await at()).sel !== k, `the second click landed on what had just appeared: ${d}`);
        }
        const kinds = await js(`(async () => { const out = []; for (const l of [[['a', 'A'], ['b', 'B', 'danger']], [['b', 'B', 'danger'], ['a', 'A']], [['a', 'A'], ['b', 'B', 'primary']]]) { const p = confirmDialog('x', l); out.push(document.activeElement.dataset.dlg); document.querySelector('#overlay .scrim').click(); await p; } return out.join(); })()`); log('2 the keyboard starts on', kinds); check(kinds.startsWith('a,a,'), `the keyboard starts on ${kinds}`);
      });
      // 2b the guard itself: a second click at once on something new at the same place does nothing, the same button may be pressed twice, a later click works
      await part('guard', async () => {
        await js(`(() => { const d = document.createElement('div'); d.id = 'guard'; d.style = 'position:fixed;left:300px;top:300px;z-index:9999'; window.__g = []; const b = (id) => { const x = document.createElement('button'); x.id = id; x.style = 'width:120px;height:60px'; x.textContent = id; return x; }; const a = b('g-one'); a.onclick = () => { __g.push('one'); d.replaceChildren(two); }; const two = b('g-two'); two.onclick = () => __g.push('two'); d.append(a); document.body.append(d); })()`);
        await press(350, 330, 1); await wait(80); await press(350, 330, 2); await wait(100); const g1 = await js('__g.join()'); await wait(700); await press(350, 330, 1); await wait(80); await press(350, 330, 2); await wait(100); const g2 = await js('__g.join()'); await js(`document.querySelector('#guard').remove()`); log('2b', g1, '|', g2); check(g1 === 'one' && g2 === 'one,two,two', `${g1} | ${g2}`);
      });
      // 3 a slow post, and the person is typing in the search meanwhile: every letter arrives, the keyboard stays there
      await part('typing', async () => {
        const back = slow('post', 1500); const k = 'SHOP-612'; try { await post(k); await wait(300); await click('#s-find'); for (const c of 'delivery slot') { await h.insert(c); await wait(170); } await until(() => T(k).state === 'posted', 'the post', 30_000); await wait(700); const got = await js(`JSON.stringify([document.querySelector('#s-find').value, document.activeElement?.id])`); log('3 typed during a slow post:', got); check(got === '["delivery slot","s-find"]', got); check(await js(`!!document.querySelector('[data-s=next-draft]')`), 'the next one is offered all the same'); } finally { back(); await js(`studio.q = ''; studio.jira = null; renderStudio()`); }
      });
      // 4 a post that fails while another ticket is open: said on its own ticket, with its key, and nowhere else
      await part('error', async () => {
        const back = slow('post', 900, async () => ({ ok: false, error: 'Not posted: Jira answered 503.' })); const k = 'SHOP-613'; try { await post(k); await wait(150); await click(row('SHOP-632')); await wait(1800); check((await at()).sel === 'SHOP-632' && !(await text('#studio .s-pane')).includes('503') && !(await text('#studio .s-msg')).includes('503'), `on another ticket: ${await text('#studio .s-msg')}`);
          await click(row(k)); await wait(300); const own = await js(`JSON.stringify([...document.querySelectorAll('#studio .s-msg')].map((x) => x.innerText.trim()))`); log('4 on its own ticket:', own); check(JSON.parse(own).some((x) => x.startsWith(`${k}: `) && /503/.test(x)), own); await click(row('SHOP-632')); await wait(200); check(!(await text('#studio .s-msg')).includes('503'), 'it follows to another ticket'); } finally { back(); }
      });
      // 5 "Start over?" throws the unfinished run away: Enter there keeps the ticket as it is
      await part('start-over', async () => {
        await click(row('SHOP-631')); await wait(700); const runs = T('SHOP-631').runs.length; await click('#pin [data-s=start-over]'); await until(`!!document.querySelector('#overlay .dialog')`, 'the question'); const f = await js('document.activeElement?.dataset?.dlg ?? null'); await shot('start-over'); await key('Enter'); await wait(400); check(f === 'keep' && !(await text('#overlay .dialog')) && T('SHOP-631').state === 'failed' && T('SHOP-631').runs.length === runs && !pipe.status(pid).active, `Enter on "Start over?": ${f}, ${T('SHOP-631').state}`);
      });
      // 6 what the coordinator asks for: in the header and on its row; one click sends one of them once, through the same
      // post as a draft; one that fails is said on its own ticket; a no sends nothing
      await part('requests', async () => {
        const K = 'SHOP-641'; const ask = (n) => pipe.askJira(pid, K, { id: `slips-request-${n}-${Date.now()}`, at: new Date().toISOString(), action: 'comment', text: `✓ Passed: looked at again, number ${n}.\n\n| Step | Seen |\n|---|---|\n| Reload | fine |` }, { proven: true }); for (const n of [1, 2]) { const r = await ask(n); check(r.state === 'waiting', r); } await redraw();
        // the start page lists them in words, also when Settings was never opened since the start
        await js(`sheet.data = null; studio.view = 'tickets'; studio.sel = null; renderStudio()`); const page = await text('#studio [data-now=requests]'); log('6 the start page:', page); check(/The coordinator asks 2/i.test(page) && (page.match(/\bcomment\b/g) ?? []).length === 2 && !/pipeline|Hi!/.test(page), `the start page does not say what is asked: ${page}`); await shot('request-page');
        const head = await text('#status'); const why = await text(`${row(K)} .why`); log('6 header:', head, '| row:', why); check(/2 requests/.test(head) && why === 'The coordinator asks to comment (+1 more)', `${head} | ${why}`); await size(1100, 760); check(/2 requests/.test(await text('#status')), `the narrow header drops it: ${await text('#status')}`); await click('#status [data-act=requests]'); await until(`studio.sel === '${K}' && !!document.activeElement?.dataset?.request`, 'its card, with the keyboard'); await shot('request-1100'); await size(1480, 900); await shot('request');
        const states = () => T(K).requests.map((r) => r.state).join(); const card = await text('[data-request]'); log('6 the card:', card.slice(0, 260)); check(await js(`!!document.querySelector('[data-request] table')`) && await js(`document.querySelectorAll('[data-s=request-yes]').length`) >= 1, card);
        const was = await sent(K); const real = pipe.decideRequest; let calls = 0; pipe.decideRequest = async (...x) => { calls += 1; return real(...x); }; const p = await h.find('[data-s=request-yes]'); await press(p.x, p.y, 1); await wait(250); await press(p.x, p.y, 2); await until(() => T(K).requests[0].state === 'done', 'it to go out', 30_000); await wait(700); log('6 double click:', states(), 'calls', calls); pipe.decideRequest = real; check(calls === 1 && states() === 'done,waiting' && await sent(K) === was + 1, `a double click sent ${await sent(K) - was}: ${states()}`);
        check((await at()).pin === 'posted' || T(K).state === 'posted', 'the ticket itself changed'); pipe.decideRequest = async () => { await wait(900); return { ok: false, error: 'Not sent: Jira answered 503.' }; }; try { await redraw(); await click('[data-s=request-yes]'); await wait(100); await click(row('SHOP-632')); await wait(1500); check(!(await text('#studio .s-pane')).includes('503'), 'its error is on another ticket'); await click(row(K)); await wait(300); check(/503/.test(await js(`[...document.querySelectorAll('#studio .s-msg')].map((x) => x.innerText).join()`)), 'its error is not on its own ticket'); } finally { pipe.decideRequest = real; }
        await wait(600); await click('[data-s=request-no]'); await until(() => T(K).requests.at(-1).state === 'declined', 'the no'); await redraw(); check(await sent(K) === was + 1 && !/request/.test(await text('#status')), `a no sent something, or the header still counts it: ${await text('#status')}`);
      });
      // 7 a stopped ticket while another run waits for an answer: Continue is there, one click, and it goes on in its own session
      await part('continue', async () => {
        await js(`S().run('${pid}', 'SHOP-622')`); await until(() => T('SHOP-622').state === 'needs-you', 'a run', 40_000); await pipe.stop(pid, 'SHOP-622'); await until(() => T('SHOP-622').state === 'stopped', 'it to stop', 30_000); await js(`S().run('${pid}', 'SHOP-621')`); await until(() => T('SHOP-621').state === 'needs-you', 'a run that asks', 40_000); await redraw(); await click(row('SHOP-622')); log('7 stopped, another run asks:', await text('#pin')); check(/Continue after SHOP-621/.test(await text('#pin')) && !/\bContinue goes on\b.*Start over begins/.test(''), await text('#pin')); await shot('continue');
        await click('#pin [data-s=run-after]'); await until(() => T('SHOP-622').state === 'queued', 'it to wait'); await redraw(); const w = await text('#studio .s-pane'); log('7 after it:', w.slice(0, 300)); check(/after SHOP-621/.test(w), w); await shot('continue-waits'); const n = T('SHOP-622').runs.length; const s0 = T('SHOP-622').runs.at(-1).sessionId; const iv = setInterval(answer, 100); try { await until(() => T('SHOP-622').runs.length > n, 'it to continue', 60_000); } finally { clearInterval(iv); } check(T('SHOP-622').runs.at(-1).resumedFrom && T('SHOP-622').runs.at(-1).sessionId === s0, 'it started over'); await pipe.stop(pid);
      });
      if (failed.length) throw new Error(failed.join(' || '));
      log('slips checks passed');
    } catch (err) { log('FAILED', err.stack ?? err); await shot('failed').catch(() => {}); }
    done = true; app.quit();
  });
};
