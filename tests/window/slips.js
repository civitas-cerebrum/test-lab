// Slips of the hand, on its own copy of the project with invented tickets (tests/window/inbox-fixture.js): two clicks in
// the same instant, a double click where the page changes under it, typing while a post is under way, an error that
// belongs to another ticket. Real mouse and key input where the time between two of them does not matter.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app, product) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const check = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); };
  const until = async (fn, why, ms = 15_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await (typeof fn === 'string' ? js(fn) : fn()); if (v) return v; await wait(60); } throw new Error(`timed out: ${why ?? fn}`); };
  const shot = async (name) => { await require('./capture')(win); await wait(250); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `slips-${name}.png`), (await require('./capture')(win)).toPNG()); };
  // a real click in the middle of what is seen of the element; it has to be in view and on top
  const click = async (sel) => {
    const p = await until(async () => { const r = JSON.parse(await js(`JSON.stringify((() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); const x = Math.round(r.left + Math.min(r.width / 2, 60)); const y = Math.round(r.top + r.height / 2); const at = document.elementFromPoint(x, y); return { x, y, ok: !!at && (e === at || e.contains(at)) }; })())`)); return r?.ok ? r : null; }, `${sel} in view, to click`, 6000);
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x: p.x, y: p.y, button: 'left', clickCount: 1 }); await wait(120);
  };
  const press = async (keyCode, modifiers = []) => { win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers }); if (keyCode === 'Enter') win.webContents.sendInputEvent({ type: 'char', keyCode: '\r' }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers }); await wait(120); };
  const type = async (text) => { for (const c of text) win.webContents.sendInputEvent({ type: 'char', keyCode: c }); await wait(120); };
  const size = async (w, h) => { win.setContentSize(w, h); for (let i = 0; i < 60 && (await js('innerWidth')) !== w; i += 1) await wait(50); await js(`window.dispatchEvent(new Event('resize'))`); await wait(250); };
  const text = (sel) => js(`(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
  const sel = () => js(`JSON.stringify({ sel: studio.sel, view: studio.view, pane: studio.pane, focus: document.activeElement?.id ?? '', pin: document.querySelector('#pin')?.dataset.pin ?? null })`).then(JSON.parse);
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    // the window has the keyboard as if it were in front, without being shown
    const dbg = win.webContents.debugger; dbg.attach('1.3'); await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    try {
      await until(`typeof studio !== 'undefined' && !!studio.status && !studio.builder`, 'the project'); const pipe = product().pipeline; const pid = await js('studio.pid'); const T = (k) => pipe.status(pid).tickets.find((t) => t.key === k); const row = (k) => `#studio .s-ticket[data-key="${k}"]`; await size(1480, 900);
      const writes = async () => (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json(); const comments = async () => (await writes()).filter((w) => w.kind === 'comment' && ['SHOP-614', 'SHOP-615'].includes(w.key)).map((w) => w.key);
      // 1 two drafts, the same word for word, and a click on the other one in the same instant: what is named is what is posted, or nothing is
      check(T('SHOP-614').draft.sha === T('SHOP-615').draft.sha, 'the two drafts are not the same');
      for (const [first, then] of [['post', 'row'], ['row', 'post']]) {
        await click(row('SHOP-614')); await until(`document.querySelector('#studio .s-thead')?.innerText.includes('SHOP-614')`, 'its page');
        await js(`(() => { const b = { post: document.querySelector('#pin [data-s=approve]'), row: document.querySelector('${row('SHOP-615')}') }; b.${first}.click(); b.${then}.click(); })()`); await wait(500);
        const asked = await text('#overlay .dialog h3'); log(`1 ${first}, then ${then}: asked`, JSON.stringify(asked), '| page', (await sel()).sel); check(!/615/.test(asked), `Post was pressed on SHOP-614, and it asks: ${asked}`);
        if (asked) { const was = await comments(); await js(`document.querySelector('#overlay [data-dlg=post]').click()`); await wait(800); const now = (await comments()).slice(was.length); check(now.every((k) => asked.includes(k)), `it named "${asked}" and posted ${now}`); } else check(!(await comments()).length && T('SHOP-614').state === 'awaiting-approval' && T('SHOP-615').state === 'awaiting-approval', 'something was posted without a question');
      }
      const slow = (ms) => { const real = pipe.post; pipe.post = async (...x) => { await wait(ms); return real(...x); }; return () => { pipe.post = real; }; }; const send = (x, y, n) => { for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: n }); };
      const post = async (k) => { if ((await sel()).sel !== k) await click(row(k)); await click('#pin [data-s=approve]'); await until(`!!document.querySelector('#overlay [data-dlg=post]')`, 'the question'); await click('#overlay [data-dlg=post]'); }; const failed = []; const part = async (name, fn) => { try { await fn(); } catch (err) { failed.push(`${name}: ${err.message}`); log('NOT YET', name, err.message.slice(0, 400)); await shot(`not-${name}`); await js(`document.querySelector('#overlay .scrim')?.click()`); } };
      // 2 a double click on "next", at its right end where the next page has "Run again": the second click does nothing
      await part('double-click', async () => {
        for (const gap of [60, 200]) {
          await js(`studio.next = null; renderStudio()`); const k = await js(`studio.status.tickets.filter((t) => t.state === 'awaiting-approval').map((t) => t.key).sort().at(-1)`); await post(k); await until(`document.activeElement?.dataset?.s === 'next-draft'`, 'the next one');
          const p = JSON.parse(await js(`JSON.stringify((() => { const r = document.querySelector('[data-s=next-draft]').getBoundingClientRect(); return { x: Math.round(r.right - 24), y: Math.round(r.top + r.height / 2) }; })())`)); win.webContents.sendInputEvent({ type: 'mouseMove', ...p }); send(p.x, p.y, 1); await wait(gap); send(p.x, p.y, 2); await wait(500);
          const d = await text('#overlay .dialog'); log(`2 double click, ${gap} ms apart:`, k, '→', (await sel()).sel, '| asked:', JSON.stringify(d)); check(!d && (await sel()).sel !== k, `the second click landed on what had just appeared: ${d}`);
        }
        // and by itself the same place works; the button that throws something away never has the keyboard
        await wait(700); await click('[data-runrow] [data-s=again]'); await until(`!!document.querySelector('#overlay .dialog')`, 'the question'); const f = await js(`document.activeElement?.dataset?.dlg ?? null`); log('2 "Run again?": the keyboard is on', f); check(f === 'keep', f); await press('Enter'); await wait(200); check(!(await text('#overlay .dialog')) && T((await sel()).sel).state === 'awaiting-approval', 'Enter threw the draft away');
        const kinds = await js(`(async () => { const out = []; for (const l of [[['a', 'A'], ['b', 'B', 'danger']], [['b', 'B', 'danger'], ['a', 'A']], [['a', 'A'], ['b', 'B', 'primary']]]) { const p = confirmDialog('x', l); out.push(document.activeElement.dataset.dlg); document.querySelector('#overlay .scrim').click(); await p; } return out.join(); })()`); check(kinds === 'a,a,b', `the keyboard starts on ${kinds}`);
      });
      // 3 a slow post, and the person is typing in the search meanwhile: every letter arrives, the keyboard stays there
      await part('typing', async () => {
        const back = slow(1500); try { const k = 'SHOP-612'; await post(k); await wait(300); await click('#s-find'); for (const c of 'delivery slot') { win.webContents.sendInputEvent({ type: 'char', keyCode: c }); await wait(170); } await until(() => T(k).state === 'posted', 'the post'); await wait(700); const got = await js(`JSON.stringify([document.querySelector('#s-find').value, document.activeElement?.id])`); log('3 typed during a slow post:', got); check(got === '["delivery slot","s-find"]', got); check(await js(`!!document.querySelector('[data-s=next-draft]')`), 'the next one is offered all the same'); } finally { back(); await js(`studio.q = ''; studio.jira = null; renderStudio()`); }
      });
      // 4 a post that fails while another ticket is open: said on its own ticket, with its key, and nowhere else
      await part('error', async () => {
        const back = slow(900); try { const k = 'SHOP-613'; await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__fail?comment=1&issue=0`); await post(k); await wait(150); await click(row('SHOP-632')); await wait(1800); const there = await text('#studio'); check(T(k).state === 'awaiting-approval', T(k).state); check((await sel()).sel === 'SHOP-632' && !(await text('#studio .s-msg')).includes('503'), `on another ticket: ${await text('#studio .s-msg')}`); void there; await shot('error-elsewhere');
          await click(row(k)); await wait(300); const own = await js(`JSON.stringify([...document.querySelectorAll('#studio .s-msg')].map((x) => x.innerText.trim()))`); log('4 on its own ticket:', own); check(/503/.test(own) && JSON.parse(own).some((x) => x.startsWith(`${k}: `)), own); await click(row('SHOP-632')); await wait(200); check(!(await text('#studio .s-msg')).includes('503'), 'it follows to another ticket'); await click(row(k)); await wait(200); check(/503/.test(await text(row(k))), 'its row no longer says it'); } finally { back(); await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__fail?comment=0`); }
      });
      // 4b "Start over?" throws the unfinished run away: Enter there keeps the ticket as it is
      await part('start-over', async () => {
        await click(row('SHOP-631')); await wait(700); const runs = T('SHOP-631').runs.length; await click('#pin [data-s=start-over]'); await until(`!!document.querySelector('#overlay .dialog')`, 'the question'); const f = await js('document.activeElement?.dataset?.dlg ?? null'); log('4b "Start over?": the keyboard is on', f); await shot('start-over'); await press('Enter'); await wait(400);
        check(f === 'keep' && !(await text('#overlay .dialog')) && T('SHOP-631').state === 'failed' && T('SHOP-631').runs.length === runs && !pipe.status(pid).active, `Enter on "Start over?": ${f}, ${T('SHOP-631').state}`);
      });
      // 4c what the coordinator asks for: in the header and on its row, one click sends one of them once, and while one is
      // going out another ticket can be posted and the search typed in
      await part('requests', async () => {
        const K = 'SHOP-641'; const ask = (n) => pipe.request(pid, K, { id: `slips-request-${n}-${Date.now()}`, at: new Date().toISOString(), action: 'comment', text: `✓ Passed: looked at again, number ${n}.` }, { proven: true }); for (const n of [1, 2]) { const r = await ask(n); check(r.state === 'waiting', r); } await js('loadStatus().then(renderStudio)');
        const head = await text('#status'); const why = await text(`${row(K)} .why`); log('4c header:', head, '| row:', why); check(/· 1 request\b/.test(` · ${head}`) && why === 'The coordinator asks to comment (+1 more)', `${head} | ${why}`);
        await size(1100, 760); check(/1 request/.test(await text('#status')), 'the narrow header drops it'); await shot('request-1100'); await click('#status [data-act=requests]'); await until(`studio.sel === '${K}' && !!document.activeElement?.dataset?.request`, 'its card, with the keyboard'); await shot('request-card-1100'); await size(1480, 900); await shot('request-card'); await wait(700);
        const sent = async () => (await writes()).filter((w) => w.kind === 'comment' && w.key === K).length; const was = await sent(); const states = () => T(K).requests.map((r) => r.state).join();
        const real = pipe.decideRequest; let calls = 0; pipe.decideRequest = async (...x) => { calls += 1; return real(...x); };
        const p = JSON.parse(await js(`JSON.stringify((() => { const r = document.querySelector('[data-s=request-yes]').getBoundingClientRect(); return { x: Math.round(r.left + 30), y: Math.round(r.top + r.height / 2) }; })())`)); win.webContents.sendInputEvent({ type: 'mouseMove', ...p }); send(p.x, p.y, 1); await wait(250); send(p.x, p.y, 2); await until(() => T(K).requests[0].state === 'done', 'it to go out'); await wait(600); log('4c double click:', states(), 'calls', calls); check(calls === 1 && states() === 'done,waiting' && (await sent()) === was + 1, `a double click sent ${(await sent()) - was}: ${states()}`);
        // a slow one
        pipe.decideRequest = async (...x) => { await wait(3000); return real(...x); };
        try { await click('[data-s=request-yes]'); await wait(200); check((await text('[data-s=request-yes]')) === 'sending…', 'it does not say that it is sending'); const k = 'SHOP-613'; await post(k); await until(() => T(k).state === 'posted', 'another ticket to be posted meanwhile', 2500); check(states() === 'done,waiting', 'the slow one was over before'); await click('#s-find'); await type('delivery'); await until(() => T(K).requests[1].state === 'done', 'the slow one'); await wait(500); const got = await js(`JSON.stringify([document.querySelector('#s-find').value, document.activeElement?.id, studio.sel])`); log('4c posted and typed meanwhile:', got); check(got === JSON.stringify(['delivery', 's-find', k]), got); check(!/request/.test(await text('#status')), 'the header still counts it'); } finally { pipe.decideRequest = real; await js(`studio.q = ''; studio.jira = null; renderStudio()`); }
        // one that fails while it is out of sight: said on its own ticket only
        await ask(3); await js('loadStatus().then(renderStudio)'); await click(row(K)); await wait(700); pipe.decideRequest = async () => { await wait(900); return { ok: false, error: 'Not sent: Jira answered 503.' }; }; try { await click('[data-s=request-yes]'); await wait(100); await click(row('SHOP-632')); await wait(1500); check(!(await text('#studio .s-msg')).includes('503'), 'its error is on another ticket'); await click(row(K)); await wait(300); check((await text('#studio .s-msg')).includes('503'), 'its error is not on its own ticket'); } finally { pipe.decideRequest = real; } await js(`document.querySelector('[data-s=request-no]').click()`); await until(() => T(K).requests.at(-1).state === 'declined', 'the no');
      });
      // 5 a stopped ticket while another run waits for an answer: Continue is there, one click, and one line says when
      await part('continue', async () => {
        await js(`window.lab.studio.ask('${pid}', 'SHOP-631')`); await until(() => pipe.status(pid).active?.requests?.length, 'a run that asks', 30_000); await js('loadStatus().then(renderStudio)'); await click(row('SHOP-632')); const before = await js(`JSON.stringify([...document.querySelectorAll('#pin .icon-btn')].map((b) => b.title))`); log('5 stopped, another run asks:', await text('#pin'), before); check(before === '["Continue after SHOP-631"]', before); await shot('continue');
        await click('#pin [data-s=resume]'); await until(() => T('SHOP-632').state === 'queued', 'it to wait'); await until(`document.querySelector('#pin')?.dataset.pin === 'waiting'`, 'its card'); const w = await text('#pin'); log('5 after Continue:', w); check(/It continues after SHOP-631, which needs your answer\./.test(w), w); const runs = T('SHOP-632').runs.length; await shot('continue-waits');
        const q = pipe.status(pid).active.requests[0]; await pipe.answer(pid, q.id, { [q.questions[0].question]: 'staging' }); await until(() => T('SHOP-632').runs.length > runs, 'it to continue', 30_000); check(T('SHOP-632').runs.at(-1).resumedFrom, 'it started over'); check(pipe.status(pid).active?.key === 'SHOP-632', 'two at a time'); await pipe.stop(pid);
      });
      if (failed.length) throw new Error(failed.join(' || '));
    } catch (err) { log('FAILED', err.stack ?? err); await shot('failed').catch(() => {}); }
    app.quit();
  });
};
