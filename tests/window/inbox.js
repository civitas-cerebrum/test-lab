// What waits for the person, on its own copy of the project with invented tickets (tests/window/inbox-fixture.js): the
// list's reasons, ages, counts and order; the header's links; answering on the ticket; why a queued ticket waits and what
// "Test this" does. Everything the person would do is real mouse and key input to the window, and every click is counted.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app, product) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const check = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); };
  const until = async (fn, why, ms = 15_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await (typeof fn === 'string' ? js(fn) : fn()); if (v) return v; await wait(60); } throw new Error(`timed out: ${why ?? fn}`); };
  const shot = async (name) => { await require('./capture')(win); await wait(250); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `inbox-${name}.png`), (await require('./capture')(win)).toPNG()); };
  let clicks = 0; let keys = 0;
  // a real click in the middle of what is seen of the element; it has to be in view and on top
  const click = async (sel) => {
    const p = await until(async () => { const r = JSON.parse(await js(`JSON.stringify((() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); const x = Math.round(r.left + Math.min(r.width / 2, 60)); const y = Math.round(r.top + r.height / 2); const at = document.elementFromPoint(x, y); return { x, y, ok: !!at && (e === at || e.contains(at)) }; })())`)); return r?.ok ? r : null; }, `${sel} in view, to click`, 6000);
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x: p.x, y: p.y, button: 'left', clickCount: 1 }); clicks += 1; await wait(120);
  };
  const press = async (keyCode, modifiers = []) => { win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers }); if (keyCode === 'Enter') win.webContents.sendInputEvent({ type: 'char', keyCode: '\r' }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers }); keys += 1; await wait(120); };
  const type = async (text) => { for (const c of text) win.webContents.sendInputEvent({ type: 'char', keyCode: c }); await wait(120); };
  const size = async (w, h) => { win.setContentSize(w, h); for (let i = 0; i < 60 && (await js('innerWidth')) !== w; i += 1) await wait(50); await js(`window.dispatchEvent(new Event('resize'))`); await wait(250); };
  const both = async (fn) => { for (const [w, h] of [[1100, 760], [1480, 900]]) { await size(w, h); await fn(w); } };
  const text = (sel) => js(`(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
  const sel = () => js(`JSON.stringify({ sel: studio.sel, view: studio.view, pane: studio.pane, focus: document.activeElement?.id ?? '', pin: document.querySelector('#pin')?.dataset.pin ?? null })`).then(JSON.parse);
  const row = (k) => js(`JSON.stringify((() => { const r = document.querySelector('#studio .s-ticket[data-key="${k}"]'); if (!r) return null; const y = r.querySelector('.why'); return { why: y?.innerText ?? '', tip: y?.title ?? '', age: r.querySelector('.age')?.innerText ?? '', dot: r.querySelector('.g')?.className ?? '', h: Math.round(r.getBoundingClientRect().height), wide: r.scrollWidth > r.clientWidth + 1 }; })())`).then(JSON.parse);
  const groups = () => js(`JSON.stringify((() => { const out = []; for (const e of document.querySelectorAll('#studio .s-list > *')) { if (e.classList.contains('s-group')) out.push([e.innerText.replace(/\\s+/g, ' ').trim()]); else if (e.classList.contains('s-ticket')) out.at(-1).push(e.dataset.key.slice(5)); } return out.map((g) => g[0] + ': ' + g.slice(1).join()); })())`).then(JSON.parse);
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    // the window has the keyboard as if it were in front, without being shown
    const dbg = win.webContents.debugger; dbg.attach('1.3'); await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    try {
      await until(`typeof studio !== 'undefined' && !!studio.status && !studio.builder`, 'the project'); const pipe = product().pipeline; const pid = await js('studio.pid');
      const T = (k) => pipe.status(pid).tickets.find((t) => t.key === k);
      // 1 the list: counts that are the header's, oldest first, a reason and an age, no green dot on a posted fail
      await both(async (w) => {
        const g = await groups(); const head = await text('#status'); const r = Object.fromEntries(await Promise.all(['SHOP-601', 'SHOP-602', 'SHOP-603', 'SHOP-611', 'SHOP-612', 'SHOP-613', 'SHOP-641', 'SHOP-642', 'SHOP-643'].map(async (k) => [k, await row(k)])));
        log(`1 list at ${w}:`, g.join(' | '), '| header:', head);
        check(g.join('|') === "NEEDS YOU 3: 601,602,603|READY TO POST 3: 611,612,613|QUEUED 2: 621,622|DIDN'T FINISH 2: 632,631|POSTED 3: 642,641,643", g);
        check(/^3 need you · 3 ready/.test(head) && !/auto-run off/i.test(head) && await js(`document.querySelector('#status').scrollWidth <= document.querySelector('#status').clientWidth + 1`), `the header at ${w}: ${head}`);
        log(`1 rows at ${w}:`, JSON.stringify(r));
        check(/^Allow: Seed staging/.test(r['SHOP-601'].why) && r['SHOP-601'].tip.endsWith('--keep') && r['SHOP-601'].age === '3h' && /^Which market/.test(r['SHOP-602'].why) && r['SHOP-602'].age === '42m' && /\(\+2 more\)$/.test(r['SHOP-603'].tip), r);
        check(/names a person/.test(r['SHOP-612'].why) && r['SHOP-611'].why === '' && r['SHOP-611'].age === '2d' && r['SHOP-613'].age === '1h' && r['SHOP-641'].age === '3d', r);
        check(/\bfail\b/.test(r['SHOP-641'].dot) && /\bpass\b/.test(r['SHOP-642'].dot) && /\bwarn\b/.test(r['SHOP-643'].dot), r);
        const one = r['SHOP-613'].h; const two = r['SHOP-601'].h; check(one <= 30 && two <= 46 && [r['SHOP-611'], r['SHOP-641'], r['SHOP-642']].every((x) => x.h === one) && [r['SHOP-602'], r['SHOP-603'], r['SHOP-612']].every((x) => x.h === two) && Object.values(r).every((x) => !x.wide), `a row wraps at ${w}: ${JSON.stringify(r)}`);
        check(await js(`document.querySelectorAll('#studio .need-badge').length`) === 0, 'a badge repeats the group'); await shot(`list-${w}`);
      });
      // an age moves on without anything else being drawn
      await js(`document.querySelector('#studio .s-ticket[data-key="SHOP-602"] .age').dataset.at = new Date(Date.now() - 95 * 60e3).toISOString(); refreshAges()`); check((await row('SHOP-602')).age === '1h', 'the age stands still');
      // 2 from the Loop page: the oldest question, answered in 2 clicks; then the next one, answered in 2
      await click('#top [data-act=loop]'); clicks = 0; await click('#status [data-act=needs]'); await until(async () => (await sel()).sel === 'SHOP-601', 'the oldest question'); const at = await sel(); check(at.view === 'tickets' && at.pane === 'overview' && at.focus === 'pin' && at.pin === 'question', at); await shot('permission');
      await click('#pin [data-s=allow]'); await until(() => T('SHOP-601').state !== 'needs-you' || !T('SHOP-601').parked, 'the permission to arrive'); log('2 a permission, from the Loop page:', clicks, 'clicks'); check(clicks === 2, `${clicks} clicks`); check((await sel()).sel === 'SHOP-601', 'it left the ticket');
      check(await until(() => T('SHOP-601').runs.length === 2 && T('SHOP-601').runs[1].resumedFrom, 'the run to continue with auto-run off'), 'it did not continue'); await until(() => pipe.status(pid).active?.requests.length, 'its next question');
      clicks = 0; await click('#status [data-act=needs]'); await until(async () => (await sel()).sel === 'SHOP-602', 'the next oldest'); await click('#pin [data-s=choose][data-label=UK]'); await until(() => T('SHOP-602').state === 'queued', 'the answer'); log('2 a one-question form:', clicks, 'clicks'); check(clicks === 2, `${clicks} clicks`);
      // it says when it goes on: after the run in front, which waits for the person
      await until(async () => /Answered\. It continues after SHOP-601, which needs your answer/.test(await text('#pin')), `why it waits: ${await text('#pin')}`); await shot('answered-waits');
      // a second click goes to the next, round again
      await click('#status [data-act=needs]'); const n1 = await sel(); await click('#status [data-act=needs]'); const n2 = await sel(); await click('#status [data-act=needs]'); const n3 = await sel(); log('2 the link, again and again:', n1.sel, n2.sel, n3.sel); check(n1.sel === 'SHOP-603' && n2.sel === 'SHOP-601' && n3.sel === 'SHOP-603', 'the link does not go round');
      // 3 a form of three: every question in view; what was given stays through another ticket, a redraw and the run being set aside
      check(await js(`[...document.querySelectorAll('#pin .q')].length`) === 3, 'a question is not on the ticket'); await click('#pin [data-label="Five off"]'); await click('#pin [data-label=Loyalty]'); await click('#pin [data-label=Student]'); await click('#pin [data-answer$=":2"]'); await type('seven items');
      await js('loadStatus().then(renderStudio)'); await wait(200); await type(', two of them wrapped'); const typed = await js(`(() => { const b = document.querySelector('#pin [data-answer$=":2"]'); return JSON.stringify([b.value, document.activeElement === b]); })()`); check(typed === '["seven items, two of them wrapped",true]', `a redraw while typing: ${typed}`); await shot('form');
      await click('#studio .s-ticket[data-key="SHOP-611"]'); await click('#studio .s-ticket[data-key="SHOP-603"]'); const kept = await js(`JSON.stringify([[...document.querySelectorAll('#pin button[aria-pressed=true]')].map((b) => b.innerText), document.querySelector('#pin [data-answer$=":2"]').value])`); log('3 the form after another ticket:', kept); check(kept === '[["Five off","Loyalty","Student"],"seven items, two of them wrapped"]', kept);
      await click('#pin [data-answer$=":2"]'); await press('Enter'); await until(() => T('SHOP-603').state === 'queued', 'the form to be sent with Enter'); const said = T('SHOP-603').wait.said.join('\n'); log('3 what the run hears:', said.replace(/\n/g, ' ')); check(/Five off/.test(said) && /Loyalty, Student/.test(said) && /seven items, two of them wrapped/.test(said), said);
      // 4 one question is one: in the header, not again on a coordinator pill (there is none here)
      const h = await text('#top'); check((h.match(/need/g) ?? []).length === 1 && /1 needs you/.test(h), h);
      // 5 why a queued ticket waits, in one click, in the one card
      const why = async (k) => { clicks = 0; await click(`#studio .s-ticket[data-key="${k}"]`); check(clicks === 1, 'more than a click'); const x = await js(`JSON.stringify([...document.querySelectorAll('#pin')].map((p) => [p.dataset.pin, p.querySelector('.what').innerText]))`); check(x === '[["waiting","Waiting"]]', `${k}: ${x}`); return text('#pin'); };
      const runs = () => js(`JSON.stringify([...document.querySelectorAll('#studio [data-runrow] .runctl button')].map((b) => b.title))`);
      const off = await why('SHOP-621'); log('5 auto-run off, another run:', off, '|', await runs()); check(/Auto-run is off\. ▶ runs it after SHOP-601\./.test(off) && await runs() === '["Run after SHOP-601"]', off); await shot('waits-off');
      // ▶ keeps its promise; the ticket says so, and can be taken back
      await click('#studio [data-runrow] [data-s=run]'); await until(async () => /3rd in the queue/.test(await text('#pin')), 'its place'); log('5 asked for:', await text('#pin'), '|', await runs()); check(await runs() === '["Remove from queue"]', await runs());
      // "Test this" on a ticket found in Jira, during the run
      await click('#s-find'); await type('SHOP-103'); await press('Enter'); await until(`!!document.querySelector('#studio .jrow[data-key="SHOP-103"] [data-s=test-this]')`, 'the ticket from Jira'); await click('#studio .jrow[data-key="SHOP-103"] [data-s=test-this]'); await until(async () => (await sel()).sel === 'SHOP-103', 'the ticket to open'); check(/4th in the queue\. SHOP-601 needs your answer/.test(await text('#pin')), await text('#pin')); log('5 Test this:', await text('#pin')); await shot('test-this'); await js(`studio.q = ''; studio.jira = null; renderStudio()`);
      // auto-run on: the place of one nobody asked for; the coordinator's own pick, in the same card
      await js(`window.lab.studio.on('${pid}', true).then(loadStatus).then(renderStudio)`); const on = await why('SHOP-622'); log('5 auto-run on:', on); check(/5th in the queue\. SHOP-601 needs your answer/.test(on), on);
      const co = await js(`(() => { const t = ticket(); const was = t.turn; t.turn = { ...was, starts: false, place: null, picker: 'QA Loop', on: true }; renderStudio(); const x = document.querySelector('#pin').innerText.replace(/\\s+/g, ' '); t.turn = was; return x; })()`); log('5 the coordinator picks:', co); check(/QA Loop picks the next ticket\. ▶ runs it here after SHOP-601\./.test(co), co);
      await js(`window.lab.studio.on('${pid}', false).then(loadStatus).then(renderStudio)`);
      // the link in the card leads to the run in front; answered there, everything asked for runs, one at a time, once
      await why('SHOP-621'); await click('#pin [data-s=select]'); check((await sel()).sel === 'SHOP-601', 'the link'); let most = 0; const started = []; const watch = setInterval(() => { const s = pipe.status(pid); most = Math.max(most, s.tickets.filter((t) => ['running', 'needs-you'].includes(t.state) && !t.parked).length); const k = s.active?.key; if (k && started.at(-1) !== k) started.push(k); for (const q of s.active?.requests ?? []) if (k !== 'SHOP-601') pipe.answer(pid, q.id, { x: 'staging' }); }, 20);
      await click('#pin [data-label=staging]'); await until(() => ['SHOP-601', 'SHOP-602', 'SHOP-603', 'SHOP-621', 'SHOP-103'].every((k) => T(k).state === 'awaiting-approval'), 'everything that was asked for', 60_000); await wait(1200); clearInterval(watch); log('5 ran:', started.join(', '), '| at most', most, 'at a time'); check(started.join() === 'SHOP-601,SHOP-602,SHOP-603,SHOP-621,SHOP-103' && most === 1, started); check(T('SHOP-622').state === 'queued' && !T('SHOP-622').runs.length, 'a ticket nobody asked for ran with auto-run off');
      const idle = await why('SHOP-622'); log('5 auto-run off, nothing runs:', idle, '|', await runs()); check(/Auto-run is off\. ▶ starts it\./.test(idle) && await runs() === '["Run"]', idle);
      // 6 "N ready" leads to the oldest draft, then to the next
      clicks = 0; await click('#status [data-act=ready]'); const r1 = await sel(); await click('#status [data-act=ready]'); const r2 = await sel(); log('6 ready:', r1.sel, r2.sel); check(r1.sel === 'SHOP-611' && r1.focus === 'pin' && r2.sel === 'SHOP-612', [r1, r2]);
      // with Settings open and another tab, the link still lands on the card
      await click('#studio [data-tab=evidence]'); await click('#gear'); await until(`!document.querySelector('#sheet').hidden`, 'Settings'); await click('#status [data-act=ready]'); const r3 = await sel(); check(r3.pane === 'overview' && r3.pin === 'draft' && await js(`document.querySelector('#sheet').hidden`), r3);
    } catch (err) { log('FAILED', err.stack ?? err); await shot('failed').catch(() => {}); }
    app.quit();
  });
};
