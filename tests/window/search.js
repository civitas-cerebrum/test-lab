// Driven by tests/window.js after the studio step (its project and tickets); fictional data, the stand-in Jira only.
// 4b the ticket search box at the top of the list: always there, "/" focuses it, typing filters your own tickets with
// the matches marked, Enter asks Jira ("From Jira"), Esc clears; Test this and Queue on a ticket the project does not
// have; the empty and sign-in states; chips for the queue, the sprint and saved filters, with aria-pressed in step.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const until = async (code, ms = 30_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code); if (v) return v; await wait(120); } throw new Error(`timed out: ${code.slice(0, 90)}`); };
  const shot = async (name) => { await require('./capture')(win); await wait(250); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `search-${name}.png`), (await require('./capture')(win)).toPNG()); };
  const click = (sel) => js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) throw new Error('no ' + ${JSON.stringify(sel)}); b.click(); })()`);
  const key = (k, on = 'document.activeElement ?? document.body') => js(`(${on}).dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true }))`);
  // Enter goes to the search box itself: the window checks' window is never focused, so focus can leave the box
  const type = (text) => js(`(() => { const i = document.querySelector('#s-find'); i.focus(); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const rows = () => js(`JSON.stringify([...document.querySelectorAll('#studio .s-list .s-ticket')].map((r) => r.dataset.key))`).then(JSON.parse);
  const jiraRows = () => js(`JSON.stringify([...document.querySelectorAll('#studio .s-list .jrow, #studio .s-list .jknown')].map((r) => ({ key: r.dataset.key, text: r.innerText.replace(/\\s+/g, ' ').trim() })))`).then(JSON.parse);
  const check = (ok, what) => { if (!ok) throw new Error(what); };
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      await wait(1500); await js(`openStudio()`); await until(`!!studio.status && !studio.builder`);
      await js(`(async () => { studio.sel = 'SHOP-101'; await loadStatus(); renderStudio(); })()`);
      // 1 always there, and at least 200px wide also in a narrow list
      const box = JSON.parse(await js(`(async () => { const i = document.querySelector('#s-find'); const wide = Math.round(i.getBoundingClientRect().width); const l = document.querySelector('.s-list'); l.style.flex = '0 0 300px'; l.style.width = '300px'; await new Promise((r) => setTimeout(r, 60)); const narrow = Math.round(i.getBoundingClientRect().width); l.style.flex = ''; l.style.width = ''; return JSON.stringify({ placeholder: i.placeholder, label: i.getAttribute('aria-label'), wide, narrow, visible: !!i.getClientRects().length, color: getComputedStyle(i).color }); })()`));
      log('1 search box:', JSON.stringify(box));
      check(box.visible && box.narrow >= 200 && box.placeholder === 'Key, number or words' && /Enter searches Jira/.test(box.label) && !/rgba\(0, 0, 0, 0\)/.test(box.color), `the search box is not always there and readable: ${JSON.stringify(box)}`);
      // 2 "/" focuses it
      await js(`document.activeElement?.blur()`); await key('/', 'document.body');
      const focused = await js(`document.activeElement?.id`); log('2 "/" focuses:', focused); check(focused === 's-find', `"/" does not focus the search box: ${focused}`);
      // 3 typing filters your own tickets, matches marked
      await type('checkout'); await wait(150);
      const own = await rows(); const marks = await js(`JSON.stringify([...document.querySelectorAll('#studio .s-list .s-ticket mark')].map((m) => m.textContent.toLowerCase()))`);
      log('3 "checkout" in your tickets:', JSON.stringify(own), '| marked:', marks);
      check(own.length >= 1 && own.includes('SHOP-101') && !own.includes('SHOP-104') && JSON.parse(marks).every((m) => m === 'checkout') && JSON.parse(marks).length >= 1, 'typing does not filter your own tickets with the matches marked');
      const hint = await js(`document.querySelector('#studio [data-s=ask-jira]')?.innerText ?? null`); log('  hint:', hint); check(/Search Jira for "checkout"/.test(hint ?? ''), 'no hint that Enter asks Jira');
      // 4 Enter asks Jira: "From Jira", a ticket you have says where it is and opens its page
      await key('Enter'); await until(`!!document.querySelector('#studio .s-group.jira') && !/Asking Jira/.test(document.querySelector('#studio .s-list').innerText)`);
      const from = await jiraRows(); const head = await js(`document.querySelector('#studio .s-group.jira').innerText.replace(/\\s+/g, ' ')`);
      log('4 From Jira:', head, JSON.stringify(from));
      const known = from.find((r) => r.key === 'SHOP-101');
      check(/^FROM JIRA/i.test(head) && known && /in Posted ›|in [A-Z][a-z' ]+ ›/.test(known.text), `Enter does not list Jira's results with your own ticket marked: ${JSON.stringify(from)}`);
      await shot('from-jira');
      await js(`studio.sel = null`); await click('#studio .jknown[data-key="SHOP-101"]'); await until(`studio.sel === 'SHOP-101'`);
      log('  a known ticket opens its page:', await js(`document.querySelector('#studio .s-thead a.jira')?.textContent`));
      // 5 Esc clears
      await js(`document.querySelector('#s-find').focus()`); await key('Escape');
      const cleared = await js(`JSON.stringify({ value: document.querySelector('#s-find').value, jira: !!document.querySelector('#studio .s-group.jira'), rows: document.querySelectorAll('#studio .s-list .s-ticket').length })`);
      log('5 Esc clears:', cleared); check(/"value":"","jira":false/.test(cleared) && JSON.parse(cleared).rows >= 4, `Esc does not clear the search: ${cleared}`);
      // 6 a ticket the project does not have, while another runs: "starts after"; Test this queues it, Queue only queues
      const running = await js(`studio.status.active?.key ?? null`);
      await type('110'); await key('Enter', "document.querySelector('#s-find')"); await until(`!!document.querySelector('#studio .jrow[data-key="SHOP-110"]')`);
      const row = (await jiraRows()).find((r) => r.key === 'SHOP-110'); log('6 unknown ticket while', running, 'runs:', row.text);
      check(/Will test .*(staging|test env)/.test(row.text) && (!running || row.text.includes(`starts after ${running}`)), `an unknown ticket does not say what a run would test and when: ${row.text}`);
      // 6i the row's actions are icon buttons like the run controls: ▶ test this, a clock with + to add to the queue;
      // named (aria-label and tooltip), 28px or more, reachable by Tab; the text gets the width the labels took
      const acts = JSON.parse(await js(`JSON.stringify((() => { const r = document.querySelector('#studio .jrow[data-key="SHOP-110"]'); const b = [...r.querySelectorAll('.acts button')]; return { buttons: b.map((x) => ({ s: x.dataset.s, icon: x.classList.contains('icon-btn') && !!x.querySelector('svg'), label: x.getAttribute('aria-label'), title: x.title, text: x.textContent.trim(), w: Math.round(x.getBoundingClientRect().width), h: Math.round(x.getBoundingClientRect().height), tab: x.tabIndex >= 0 && !x.disabled })), acts: Math.round(r.querySelector('.acts').getBoundingClientRect().width), text: Math.round(r.firstElementChild.getBoundingClientRect().width), row: Math.round(r.getBoundingClientRect().width) }; })())`));
      log('6i row actions:', JSON.stringify(acts));
      check(JSON.stringify(acts.buttons.map((b) => [b.s, b.label, b.title])) === JSON.stringify([['test-this', 'Test this', 'Test this'], ['enqueue', 'Add to queue', 'Add to queue']]) && acts.buttons.every((b) => b.icon && !b.text && b.w >= 28 && b.h >= 28 && b.tab) && acts.acts <= 72 && acts.text >= acts.row - 110, `the row's actions are not named icon buttons: ${JSON.stringify(acts)}`);
      await click('#studio .jrow[data-key="SHOP-110"] [data-s=test-this]'); await until(`studio.status.tickets.some((t) => t.key === 'SHOP-110')`);
      if (!running) await until(`studio.status.active?.key === 'SHOP-110'`).catch(() => {}); // (it is put in the queue first and started from there: the list can come in between; that it never starts is said below)
      const after = await js(`JSON.stringify({ state: studio.status.tickets.find((t) => t.key === 'SHOP-110').state, active: studio.status.active?.key ?? null })`);
      log('  Test this:', after); check(running ? after === JSON.stringify({ state: 'queued', active: running }) : /"active":"SHOP-110"/.test(after), `Test this did not queue it behind the running one, or start it when nothing runs: ${after}`);
      const activeNow = await js(`studio.status.active?.key ?? null`);
      await type('106'); await key('Enter', "document.querySelector('#s-find')"); await until(`!!document.querySelector('#studio .jrow[data-key="SHOP-106"]')`);
      { const no = await js(`(() => { const r = document.querySelector('#studio .jrow[data-key="SHOP-106"]'); return r.querySelector('[data-never]')?.innerText + '|' + r.querySelectorAll('[data-s=enqueue], [data-s=test-this]').length; })()`); log('6n a ticket in Done:', no); check(/never touches "Done"/.test(no) && no.endsWith('|0'), `a status Test Lab never touches is offered a run: ${no}`); await js(`S().savePart({ pid: studio.pid, part: { neverTouch: { name: 'Done', on: false } } }).then(() => loadStudio()).then(() => renderStudio())`); await until(`!!document.querySelector('#studio .jrow[data-key="SHOP-106"] [data-s=enqueue]')`); }
      await click('#studio .jrow[data-key="SHOP-106"] [data-s=enqueue]'); await until(`studio.status.tickets.some((t) => t.key === 'SHOP-106')`);
      const q = await js(`JSON.stringify({ state: studio.status.tickets.find((t) => t.key === 'SHOP-106').state, active: studio.status.active?.key ?? null })`);
      log('  Queue:', q); check([activeNow, null].some((x) => q === JSON.stringify({ state: 'queued', active: x })), `Queue did more than queue: ${q}`);
      // 6q queued, the same slot shows a filled clock that removes it from the queue (and the row offers to add it again)
      await until(`!!document.querySelector('#studio .s-list [data-key="SHOP-106"] [data-s=dequeue]')`);
      const deq = JSON.parse(await js(`JSON.stringify((() => { const b = document.querySelector('#studio .s-list [data-key="SHOP-106"] [data-s=dequeue]'); const r = b.getBoundingClientRect(); return { label: b.getAttribute('aria-label'), title: b.title, icon: !!b.querySelector('svg'), text: b.textContent.trim(), w: Math.round(r.width), h: Math.round(r.height) }; })())`));
      log('6q queued → remove from queue:', JSON.stringify(deq)); check(deq.label === 'Remove from queue' && deq.title === 'Remove from queue' && deq.icon && !deq.text && deq.w >= 28 && deq.h >= 28, `a queued ticket does not offer to leave the queue: ${JSON.stringify(deq)}`);
      await shot('search-queued');
      await click('#studio .s-list [data-key="SHOP-106"] [data-s=dequeue]'); await until(`studio.status.tickets.find((t) => t.key === 'SHOP-106')?.state === 'removed'`); // (its record stays, so that no Jira check queues it again)
      await until(`!!document.querySelector('#studio .jkrow[data-key="SHOP-106"] [data-s=enqueue]')`);
      log('  removed from the queue: the row offers Add to queue again'); 
      // 6p a ticket that ran, put in the queue again and taken out of it before it started, is what it was before
      { await js(`loadStatus()`); const was = JSON.parse(await js(`JSON.stringify((({ key, state }) => ({ key, state }))(studio.status.tickets.find((t) => t.runs?.length && ['posted', 'rejected', 'failed', 'stopped', 'interrupted'].includes(t.state) && !t.away && t.key !== studio.status.active?.key) ?? {}))`)); check(was.key, 'no ticket that ran to take out of the queue'); const sel = `#studio .s-list [data-key="${was.key}"] [data-s=dequeue]`;
        await js(`(async () => { await window.lab.studio.enqueue(studio.pid, ${JSON.stringify(was.key)}); await loadStatus(); })()`); await type(was.key.split('-')[1]); await key('Enter', "document.querySelector('#s-find')"); await until(`!!document.querySelector(${JSON.stringify(sel)})`);
        await click(sel); await until(`studio.status.tickets.find((t) => t.key === '${was.key}')?.state !== 'queued'`); const is = await js(`studio.status.tickets.find((t) => t.key === '${was.key}').state`); log('6p ran, queued again, taken out:', JSON.stringify(was), is); check(is === was.state, `a ticket that was ${was.state} is ${is} after it left the queue without a run`); await type(''); await key('Escape'); await wait(150); }
      // 6r a ticket that never ran, taken out of the queue by you while it still matches the pickup query, is "Removed from
      // queue" (not "Out of scope"), the tooltip saying you removed it and how it comes back; a Jira check keeps it
      // there; its Jira row offers ▶ Test this and the clock, and the clock brings it back
      { const RTIP = "You removed it from the queue; Test Lab won't run it, even while it matches the pickup query. ▶ or Add to queue brings it back.";
        await js(`(async () => { await loadStatus(); })()`);
        // (the steps before may have run every ticket the query finds: SHOP-106 never ran, and somebody moves it to where it is found)
        const moved = async (name) => { await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__status?key=SHOP-106&name=${encodeURIComponent(name)}`); await js(`(async () => { await S().poll(studio.pid); await loadStatus(); })()`); }; await moved('Ready for QA');
        const K = await js(`studio.status.tickets.find((t) => !t.runs?.length && ['queued', 'removed'].includes(t.state) && !t.away && !t.outside && t.key !== studio.status.active?.key)?.key ?? null`);
        check(K, 'no ticket of the pickup query that waits to take out of the queue');
        const num = K.split('-')[1];
        await js(`(async () => { await window.lab.studio.enqueue(studio.pid, ${JSON.stringify(K)}); await loadStatus(); })()`);
        await type(num); await key('Enter', "document.querySelector('#s-find')"); await until(`!!document.querySelector('#studio .s-list [data-key="${K}"] [data-s=dequeue]')`);
        await click(`#studio .s-list [data-key="${K}"] [data-s=dequeue]`); await until(`studio.status.tickets.find((t) => t.key === '${K}')?.state === 'removed'`);
        await js(`(async () => { await S().poll(studio.pid); await loadStatus(); })()`);
        await until(`!!document.querySelector('#studio .s-list .jkrow[data-key="${K}"] [data-s=enqueue]')`);
        const rm = JSON.parse(await js(`JSON.stringify((() => { const r = document.querySelector('#studio .s-list .jkrow[data-key="${K}"]'); const side = r.querySelector('.side'); return { state: studio.status.tickets.find((t) => t.key === '${K}').state, side: side?.innerText.trim(), sideTip: side?.title, acts: [...r.querySelectorAll('.acts button')].map((b) => [b.dataset.s, b.getAttribute('aria-label'), Math.round(b.getBoundingClientRect().height)]) }; })())`));
        await type(''); await key('Escape'); await wait(150);
        const grp = JSON.parse(await js(`JSON.stringify((() => { const g = [...document.querySelectorAll('#studio .s-list .s-group')].find((x) => /REMOVED FROM QUEUE/.test(x.innerText)); const after = g && [...document.querySelectorAll('#studio .s-list .s-group, #studio .s-list .s-ticket')]; const i = after ? after.indexOf(g) : -1; return { group: g?.innerText.trim() ?? null, tip: g?.title ?? null, under: i >= 0 ? after[i + 1]?.dataset.key ?? null : null, out: [...document.querySelectorAll('#studio .s-list .s-group')].some((x) => /OUT OF SCOPE/.test(x.innerText) && x.nextElementSibling?.dataset.key === '${K}') }; })())`));
        log('6r removed by you:', K, JSON.stringify(rm), JSON.stringify(grp));
        check(rm.state === 'removed' && rm.side === 'in Removed from queue ›' && rm.sideTip === RTIP && JSON.stringify(rm.acts.map((x) => x.slice(0, 2))) === JSON.stringify([['test-this', 'Test this'], ['enqueue', 'Add to queue']]) && rm.acts.every((x) => x[2] >= 28)
          && /^REMOVED FROM QUEUE \d+$/.test(grp.group) && grp.tip === RTIP && grp.under === K && !grp.out, `a ticket removed by hand is not "Removed from queue": ${JSON.stringify({ rm, grp })}`);
        // its own page offers both ways back too, while nothing runs and while another ticket does
        const own = JSON.parse(await js(`(() => { const real = studio.status; const sel = studio.sel; studio.sel = '${K}'; const see = (active) => { studio.status = { ...real, active }; renderStudio(); return [...document.querySelectorAll('#studio [data-runrow] button')].map((b) => b.dataset.s).join(); }; const out = [see(null), see({ key: 'SHOP-999', runId: 'x' })]; studio.status = real; studio.sel = sel; renderStudio(); return JSON.stringify(out); })()`)); log('6r its own buttons:', JSON.stringify(own)); check(own.every((x) => /\brun/.test(x) && x.split(',').includes('enqueue')), `a removed ticket cannot be put back from its page: ${JSON.stringify(own)}`);
        // in a status the team said Test Lab never touches, no row offers a run
        const never = JSON.parse(await js(`(() => { const p = project(); const was = p.practices.moves.never; const real = studio.jira; const q = studio.q; studio.q = 'x'; const see = (known) => { studio.jira = { ok: true, tickets: [{ key: 'SHOP-998', summary: 'x', status: 'Blocked', known, target: {} }] }; renderStudio(); const r = document.querySelector('#studio .s-list [data-key="SHOP-998"]'); return [r?.querySelector('[data-never]')?.innerText ?? '', [...(r?.querySelectorAll('[data-s=test-this], [data-s=enqueue]') ?? [])].length]; }; p.practices.moves.never = ['Blocked']; const a = see(null); const b = see('removed'); p.practices.moves.never = []; const c = see(null); p.practices.moves.never = was; studio.jira = real; studio.q = q; renderStudio(); return JSON.stringify([a, b, c]); })()`)); log('6n never touched:', JSON.stringify(never)); check(/never touches "Blocked"/.test(never[0][0]) && never[0][1] === 0 && never[1][1] === 0 && never[2][1] === 2, `a ticket in a never status is offered a run: ${JSON.stringify(never)}`);
        await type(num); await key('Enter', "document.querySelector('#s-find')"); await until(`!!document.querySelector('#studio .s-list .jkrow[data-key="${K}"] [data-s=enqueue]')`);
        await click(`#studio .s-list .jkrow[data-key="${K}"] [data-s=enqueue]`); await until(`studio.status.tickets.find((t) => t.key === '${K}')?.state !== 'removed'`);
        log('  the clock brings it back:', await js(`studio.status.tickets.find((t) => t.key === '${K}').state`));
        await shot('search-removed');
        await type(''); await key('Escape'); await wait(100); await js(`S().dequeue(studio.pid, 'SHOP-106')`); await moved('Done'); check(await js(`studio.status.tickets.find((t) => t.key === 'SHOP-106')?.state === 'removed'`), 'SHOP-106 is not left as it was: removed from the queue'); // (9e starts it from its row)
      }
      // 7 the empty state and the sign-in state
      await type('no such words here'); await key('Enter', "document.querySelector('#s-find')"); await until(`/No SHOP ticket matches/.test(document.querySelector('#studio .s-list').innerText)`);
      const empty = await js(`document.querySelector('#studio .s-list .lnote:last-child').innerText`); log('7 empty:', empty);
      check(/^No SHOP ticket matches "no such words here"\. Try a key \(SHOP-\d+\), a number \(\d+\) or other words\.$/.test(empty), `the empty state is not as designed: ${empty}`);
      await js(`(() => { studio.jira = { ok: false, signIn: true, error: 'Jira needs you to sign in again.' }; renderStudio(); })()`);
      const signIn = await js(`document.querySelector('#studio .s-list .lnote.err')?.innerText ?? null`); log('  sign in:', signIn);
      check(/^Jira needs you to sign in again\. Sign in \(Settings\)$/.test(signIn ?? ''), `the sign-in state is not as designed: ${signIn}`);
      await shot('sign-in');
      await js(`document.querySelector('#s-find').focus()`); await key('Escape');
      // 8 chips: queue, sprint, saved filters; aria-pressed follows
      const chips = async () => JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('#studio .chips button')].map((b) => b.textContent.trim() + ':' + (b.getAttribute('aria-pressed') ?? '-')))`));
      const c0 = await chips(); await click('#studio .chips [data-s=filter][data-i=sprint]'); await until(`studio.filterResult?.ok`); await wait(100);
      const c1 = await chips(); const sprintHead = await js(`document.querySelector('#studio .s-group.jira')?.innerText.replace(/\\s+/g, ' ')`);
      await click('#studio .chips [data-s=filter][data-i=""]'); await wait(150); const c2 = await chips();
      log('8 chips:', JSON.stringify(c0), '→ sprint', JSON.stringify(c1), sprintHead, '→ queue', JSON.stringify(c2));
      check(c0[0] === 'queue:true' && c0[1] === 'sprint:false' && c0.at(-1) === '+ filter:-' && c1[0] === 'queue:false' && c1[1] === 'sprint:true' && /^FROM JIRA · SPRINT/i.test(sprintHead ?? '') && JSON.stringify(c2) === JSON.stringify(c0), 'the chips do not switch the list or keep aria-pressed in step');
      await shot('chips');
      // 9 another project is opened: nothing of the one before stays, also not an answer that was still on its way, and a
      // click made for the one before does nothing in the other
      { const { ipcMain } = require('electron'); const slow = {}; const real = {};
        for (const ch of ['studio-poll', 'studio-find', 'studio-status', 'studio-draft-edit', 'studio-enqueue', 'studio-run', 'studio-run-after', 'studio-filter', 'studio-jql-test']) { real[ch] = ipcMain._invokeHandlers.get(ch); ipcMain.removeHandler(ch); ipcMain.handle(ch, async (e, ...a) => { (slow.calls ??= []).push([ch, ...a]); const r = slow.no?.[ch] ?? await real[ch](e, ...a); const ms = slow[ch]?.(...a); if (ms) await wait(ms === true ? 900 : ms); return r; }); }
        const A = await js(`studio.pid`); const repo = await js(`project().repo`); const two = path.join(path.dirname(repo), 'second-shop'); fs.mkdirSync(path.join(two, '.git'), { recursive: true });
        const B = await js(`(async () => { const b = (await S().state()).projects.find((p) => p.id === studio.pid); const r = await S().saveProject({ project: { ...b, id: undefined, name: 'Second shop', repo: ${JSON.stringify(two)} } }); if (!r.ok) throw new Error(r.error); await S().setActive(studio.pid); await loadStudio(); renderStudio(); return r.project.id; })()`);
        const go = (id) => js(`(() => { const s = document.querySelector('#top select[data-s-change=project]'); s.value = ${JSON.stringify(id)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        const seen = async () => JSON.parse(await js(`JSON.stringify({ pid: studio.pid, of: studio.status?.pid ?? null, q: document.querySelector('#s-find')?.value ?? null, jira: !!document.querySelector('#studio .s-group.jira'), sel: studio.sel, filter: studio.filter, own: studio.status?.tickets.length ?? null })`));
        const clean = (s, id) => s.pid === id && s.q === '' && !s.jira && s.sel === null && s.filter === null;
        const ownOf = (id) => js(`S().status(${JSON.stringify(id)}).then((r) => r.tickets.length)`); const bad = []; const say = (ok, what) => { if (!ok) bad.push(what); };
        await type('110'); await key('Enter', "document.querySelector('#s-find')"); await until(`!!document.querySelector('#studio .s-group.jira') && typeof studio.jira === 'object'`);
        await go(B); await until(`studio.pid === ${JSON.stringify(B)}`); await wait(500); const s1 = await seen(); log('9a results shown, then switched:', JSON.stringify(s1)); say(clean(s1, B) && s1.own === await ownOf(B), `the last project's search stays: ${JSON.stringify(s1)}`); await shot('switched');
        await go(A); await wait(500); slow['studio-find'] = (id) => id === A; await type('110'); await key('Enter', "document.querySelector('#s-find')"); await wait(100); await go(B); await wait(1300); const s2 = await seen(); log('9b switched while Jira was asked:', JSON.stringify(s2)); say(clean(s2, B), `a search answered after the switch is shown in the other project: ${JSON.stringify(s2)}`);
        await go(A); await wait(500); await click('#studio .chips [data-s=filter][data-i=sprint]'); await wait(100); await go(B); await wait(1300); const s3 = await seen(); log('9c switched while the sprint was asked:', JSON.stringify(s3), await js(`!!studio.filterResult`)); say(clean(s3, B) && !(await js(`!!studio.filterResult`)), `the sprint of the last project is shown in the other: ${JSON.stringify(s3)}`); delete slow['studio-find'];
        slow['studio-status'] = (id) => id === A; await go(A); await wait(50); await go(B); await wait(1500); const s4 = await seen(); log('9d a late list:', JSON.stringify(s4), await ownOf(B)); say(clean(s4, B) && s4.own === await ownOf(B), `the last project's list is shown in the other: ${JSON.stringify(s4)}`); delete slow['studio-status'];
        // 9g the other ways to another project, a ticket opened from the loop's page or a notification: the sprint and the search of the one before stay behind
        for (const [how, before] of [['the sprint', () => click('#studio .chips [data-s=filter][data-i=sprint]')], ['a search', async () => { await type('110'); await key('Enter', "document.querySelector('#s-find')"); }]]) {
          await go(A); await wait(500); await before(); await until(`!!document.querySelector('#studio .s-group.jira') && (typeof studio.jira === 'object' && studio.jira || studio.filterResult)`); await js(`openProjectTicket(${JSON.stringify(B)}, 'SHOP-101')`); await wait(500); const g = await seen(); log('9g another project\'s ticket, with', how, 'open:', JSON.stringify(g)); say(clean({ ...g, sel: null }, B) && g.sel === 'SHOP-101' && g.own === await ownOf(B), `${how} of the last project stays when a ticket of another is opened: ${JSON.stringify(g)}`); }
        // the sprint of both on its way, the other project's answered first: the late one of the last project is dropped
        await go(A); await wait(500); slow['studio-find'] = (id) => id === A; await click('#studio .chips [data-s=filter][data-i=sprint]'); await wait(60); await go(B); await wait(100); await click('#studio .chips [data-s=filter][data-i=sprint]'); await until(`!!studio.filterResult`); await js(`window.sprintB = studio.filterResult`); await wait(1300); const late = await js(`studio.filterResult !== window.sprintB`); log('9g a late sprint of the last project shown:', late); say(!late, 'the late sprint of the last project replaces the one of the project that is open'); delete slow['studio-find']; await js(`document.querySelector('#studio .chips [data-s=filter][data-i=""]')?.click()`);
        // 9f two questions on their way, the first answered first or last: what is shown is always the answer to the one on screen
        await go(A); await wait(500); { const shown = () => js(`[...document.querySelectorAll('#studio .s-group.jira ~ *, #studio .s-list .jrow, #studio .s-list .jknown')].map((r) => r.dataset.key).filter(Boolean).join()`); const got = {}; const ask = async (t) => { await type(t); await key('Enter', "document.querySelector('#s-find')"); await wait(80); };
          await ask('105'); await until(`typeof studio.jira === 'object' && studio.jira`); const want = await shown(); check(/SHOP-105/.test(want), `no answer to compare with: ${want}`);
          for (const [how, first, second] of [['first', 500, 1100], ['last', 1200, 300]]) { slow['studio-find'] = (id, kind, q) => (q === '110' ? first : second); await ask('110'); await ask('105'); await wait(800); const mid = await shown(); await wait(900); got[how] = [mid, await shown()]; say(got[how][1] === want && !/SHOP-110/.test(mid), `the search before, answered ${how}, is shown for the later one: ${JSON.stringify(got[how])}`); }
          await js(`S().saveQueries({ pid: studio.pid, jql: project().workflow.jql ?? '', filters: [{ name: 'Done ones', jql: 'project = SHOP AND status = "Done"' }] }).then(async () => { await loadStudio(); renderStudio(); })`); slow['studio-find'] = () => 1000; slow['studio-filter'] = () => 200;
          await click('#studio .chips [data-s=filter][data-i=sprint]'); await wait(60); await click('#studio .chips [data-s=filter][data-i="0"]'); await wait(1500); const same = await js(`(async () => JSON.stringify(studio.filterResult?.tickets?.map((t) => t.key)) === JSON.stringify((await S().filter(studio.pid, 0)).tickets.map((t) => t.key)))()`); say(same, 'the sprint, answered late, is shown under a saved filter'); await js(`document.querySelector('#studio .chips [data-s=filter][data-i=""]')?.click()`);
          slow['studio-jql-test'] = (o) => (/Done/.test(o.jql) ? 900 : 100); await js(`openSettings()`); await until(`!!document.querySelector('#sheet [data-sheet=q-test][data-k=jql]')`); const test = (q) => js(`(() => { const t = document.querySelector('textarea.qjql'); t.value = ${JSON.stringify(q)}; t.dispatchEvent(new Event('input', { bubbles: true })); const b = document.querySelector('[data-sheet=q-test][data-k=jql]'); b.disabled = false; b.click(); })()`);
          const Q = 'project = "SHOP" AND status = "Ready for QA"'; await test('project = "SHOP" AND status = "Done"'); await wait(60); await test(Q); await wait(1300); const tests = await js(`(async () => JSON.stringify(sheet.qedit[studio.pid].tests.jql) === JSON.stringify(await S().jqlTest({ site: project().jira.site, email: project().jira.email, jql: ${JSON.stringify(Q)} })))()`); say(tests, 'the test of an earlier query is shown for the later one'); await js(`sheet.qedit = {}; closeSheet()`);
          log('9f two on their way:', JSON.stringify(got), '| chips:', same, '| query test:', tests); for (const k of ['studio-find', 'studio-filter', 'studio-jql-test']) delete slow[k]; }
        // 9h a saved filter is on: Enter still asks Jira and shows its answer, and the filter says that only it was looked through
        { await go(A); await wait(500); const list = () => js(`document.querySelector('#studio .s-list').innerText.replace(/\\s+/g, ' ')`); await click('#studio .chips [data-s=filter][data-i="0"]'); await until(`!!studio.filterResult`); await type('105'); await wait(200); const before = await list(); await key('Enter', "document.querySelector('#s-find')"); await until(`typeof studio.jira === 'object' && !!studio.jira`, 8000).catch(() => {}); await wait(300); const after = await list(); log('9h with a filter on:', before.slice(0, 260), '|', after.slice(0, 400)); await shot('filter-and-search');
          say(/Nothing in "Done ones" matches "105"/.test(before) && !/No SHOP ticket matches/.test(before), `a filter denies a ticket of the project: ${before}`); say(/SHOP-105 .*Password reset e-mail/.test(after), `Jira's answer to a search is not shown with a filter on: ${after}`);
          await js(`(() => { studio.filterResult = { ok: true, name: 'Done ones', more: true, tickets: studio.filterResult.tickets }; studio.q = ''; studio.jira = null; renderStudio(); })()`); const part = await list(); say(/\d\+ These are the first \d+ tickets; Jira has more/.test(part), `the first ones stand there as all: ${part.slice(0, 200)}`); await click('#studio .chips [data-s=filter][data-i=""]'); }
        // 9i a button of the list refused for a ticket that is not open: the reason is said right there, and what waits for another ticket is not dropped
        { const [K, O] = JSON.parse(await js(`JSON.stringify(studio.status.tickets.map((t) => t.key).slice(0, 2))`)); const seenHere = () => js(`document.querySelector('#studio .s-msg')?.innerText ?? ''`); await click(`#studio .s-ticket[data-key="${O}"]`); await wait(300); slow.no = { 'studio-enqueue': { ok: false, error: 'Jira answered 500: Internal server error' } }; await js(`act('enqueue', () => S().enqueue(studio.pid, '${K}'), '${K}')`); await wait(200); const said = await seenHere(); log('9i refused in the list:', said); say(said === `${K}: Jira answered 500: Internal server error`, `the reason of a refusal is not shown: "${said}"`);
          // 9j what is being done, and what came of it, stays in the project it was asked in
          await js(`act('enqueue', () => S().enqueue(studio.pid, '${O}'), '${O}')`); await wait(200); say((await seenHere()).startsWith(`${O}: `), 'the reason on the open ticket'); await go(B); await wait(500); await js(`(() => { studio.sel = '${O}'; renderStudio(); })()`); say((await seenHere()) === '', `a refusal of the last project stands in the other: ${await seenHere()}`);
          slow.no = { 'studio-poll': { ok: false, error: 'Jira answered 500: Internal server error' } }; slow['studio-poll'] = () => true; await js(`void act('poll', () => S().poll(studio.pid))`); await wait(100); const doing = await js(`studio.busy`); await go(A); await wait(200); const other = await js(`studio.busy`); await wait(1200); const inA = await seenHere(); await go(B); await wait(500); const inB = await seenHere(); log('9j a check of the last project:', doing, other, '| in the other project:', inA || '(nothing)', '| back in its own:', inB); say(doing === 'poll' && other === null && !/500/.test(inA) && /500/.test(inB), `what one project did is said in the other: ${JSON.stringify([doing, other, inA, inB])}`); delete slow.no; delete slow['studio-poll']; await js(`say(null)`); }
        // Test this, clicked, and the project switched before it is done with what was typed: it runs in no other project
        await go(A); await wait(500); await type('106'); await key('Enter', "document.querySelector('#s-find')"); await until(`!!document.querySelector('#studio .s-list [data-s=test-this]')`); slow.calls = [];
        await js(`(() => { document.querySelector('#studio .s-list [data-s=test-this]').click(); studio.pid = ${JSON.stringify(B)}; })()`); await wait(900); const wrong = slow.calls.filter((c) => /enqueue|studio-run/.test(c[0]) && c[1] !== A); log('9e "Test this" and a switch:', JSON.stringify(slow.calls.filter((c) => c[0] !== 'studio-status'))); say(!wrong.length, `"Test this" ran in the wrong project: ${JSON.stringify(wrong)}`);
        for (const ch of Object.keys(real)) { ipcMain.removeHandler(ch); ipcMain.handle(ch, real[ch]); }
        await go(A); await wait(300); await js(`S().projectRemove(${JSON.stringify(B)})`); await js(`(async () => { await S().setActive(${JSON.stringify(A)}); await loadStudio(); renderStudio(); })()`); check(!bad.length, bad.join(' | ')); }
      // (Done is put back among the statuses never touched: the steps after this one share the project)
      await js(`S().savePart({ pid: studio.pid, part: { neverTouch: { name: 'Done', on: true } } }).then(() => loadStudio()).then(() => renderStudio())`); check(await js(`project().practices.moves.never.includes('Done')`), 'Done was not put back');
    } catch (err) { log('FAILED', err.stack ?? err); }
    app.quit();
  });
};
