// Part of the sessions step's harness (tests/window/sessions.js, case "panel"); fictional data only. The coordinator's
// panel and the pages beside it: where it opens by itself and where it gives way, what `c` does when it is open, how
// every page lays out beside it at each width, whose question it shows, what a first switch of an attached session
// would send, what becomes of a paste, and that a draft keeps what is typed into it.
const fs = require('node:fs'); const path = require('node:path');
module.exports = async ({ R, log, check, until, shot, jobsDir, typed, jobOf, ticket, setProject, start, stopAll, attached, toList, pid, win }) => {
  const { wait, js, click, key, type, focusIs, size } = R;
  const P = JSON.stringify(pid);
  const panel = (o) => js(`(() => { ${o === 'max' ? 'sizes.widthDock = 99999;' : o === 'default' ? 'delete sizes.widthDock;' : ''} if (chat.open) { applyPanelWidth(document.getElementById('chat')); layoutDock(); placeConsole(); } window.dispatchEvent(new Event('resize')); return true; })()`);
  // everything a person can press or type into on the page, and whether the panel is over any of it
  const under = () => js(`(() => { const c = document.getElementById('chat'); const co = c && !c.hidden && chat.open ? c.getBoundingClientRect() : null; const out = []; const page = document.getElementById('studio').getBoundingClientRect();
    for (const e of document.querySelectorAll('#studio button, #studio input, #studio select, #studio textarea, #studio a[data-s]')) { if (!e.getClientRects().length) continue; const b = e.getBoundingClientRect(); if (b.width < 2 || b.bottom < 0 || b.top > innerHeight) continue;
      if (co && b.right > co.left + 1) out.push((e.dataset.s || e.dataset.b || e.id || e.tagName) + ' right ' + Math.round(b.right) + ' > panel ' + Math.round(co.left)); }
    return { n: out.length, first: out.slice(0, 3), page: Math.round(page.width), panel: co ? Math.round(co.width) : 0, scrolls: document.getElementById('studio').scrollWidth > document.getElementById('studio').clientWidth + 1 }; })()`);

  // p1 a narrow window: the panel does not open by itself over the page; asked for, it lies over it, and gives way
  // when the person goes to a ticket or a session (not remembered as closed). In a wide window it opens by itself.
  {
    // (the window starts wide in the checks: the decision is taken again as on a launch in a narrow window)
    await until('chat.open', 12000, 'the panel at launch').catch(() => {}); await js(`(() => { closeChat({ remember: false }); chat.byDefault = false; })()`);
    await size(1000); await js('panelByDefault()'); await wait(1200);
    const narrow = await js(`({ open: chat.open, remembered: localStorage.getItem(PANEL_KEY) })`);
    await js(`openStudio()`); await until(`!!document.querySelector('#studio .s-ticket[data-key]')`, 10000, 'the board');
    await js('openChat()'); await until('chat.open && con.attached', 10000, 'the panel, asked for'); await wait(300);
    const over = await js(`!document.body.classList.contains('docked')`);
    await click('#studio .s-ticket[data-key] .k, #studio .s-ticket[data-key]'); await wait(500);
    const afterTicket = await js(`({ open: chat.open, sel: studio.sel, remembered: localStorage.getItem(PANEL_KEY) })`);
    await js('openChat()'); await until('chat.open', 8000, 'the panel again'); await toList(); await js(`openSessionOf(${P}, studio.sel)`); await wait(600);
    const afterSession = await js(`({ open: chat.open, remembered: localStorage.getItem(PANEL_KEY) })`);
    // closed again while its console is still being opened: let go of; and a list of sessions that does not answer for a
    // moment does not leave the open panel without its console
    { await js('openChat()'); await until('con.attached', 10000, 'the console before'); await js('closeChat({ remember: false })'); await until('!con.attached && !con.opening', 5000, 'the console let go');
      await js(`(async () => { openChat(); for (let i = 0; i < 400 && !con.opening; i += 1) await new Promise((r) => setTimeout(r, 5)); window.__mid = con.opening; closeChat({ remember: false }); })()`); await until('!con.opening', 15000, 'the opening over'); await wait(300);
      const mid = await js('({ opening: window.__mid, attached: con.attached })'); const gate = path.join(process.env.TEST_LAB_SESSIONS_HOME, 'fail-list'); fs.writeFileSync(gate, '');
      await js('openChat()'); const said = await until(`!con.opening && !con.attached && con.note && con.note !== 'opening…' && !/^Detached/.test(con.note) && con.note`, 10000, 'the refusal said').catch(() => ''); fs.rmSync(gate, { force: true });
      const back = await until('con.attached', 9000, 'the console by itself').then(() => true).catch(() => false); await js('closeChat({ remember: false })');
      log('p1 closed while opening:', JSON.stringify(mid), '| the list did not answer:', said, '| opened by itself after:', back); check(mid.opening && !mid.attached && /did not give its list of sessions/.test(said) && back, `the console after a close while opening, or after a list that did not answer: ${JSON.stringify({ mid, said, back })}`); }
    // every other way to another page makes the panel give way too (it lies over the page there), and none of them is
    // remembered as "closed": the header's tabs, the s key, Settings, and the switcher's "+ New project…"
    const ways = {};
    for (const [name, go, back] of [['Sessions tab', () => click('#top .navtab[data-act=sessions]')], ['Loop tab', async () => { await js(`(() => { state.model.pipeline = true; renderSwitcher(); })()`); await click('#top .navtab[data-act=loop]'); }], ['Projects tab', () => click('#top .navtab[data-act=studio]')],
      ['the s key', async () => { await js('document.activeElement?.blur()'); await key('s'); }], ['Settings', () => click('#gear'), () => js('closeSheet()')], ['the , key', async () => { await js('document.activeElement?.blur()'); await key(','); }, () => js('closeSheet()')], ['the menu\'s Project setup…', () => js('openSetup()'), () => js('(() => { studio.builder = null; renderStudio(); })()')],
      ['+ New project…', () => js(`(() => { const b = document.querySelector('#switcher select'); b.value = '__new'; b.dispatchEvent(new Event('change', { bubbles: true })); })()`), () => js('(() => { studio.builder = null; renderStudio(); })()')]]) {
      await js('openChat()'); await until('chat.open && !con.opening', 8000, `the panel before ${name}`); await wait(200); /* (while it opens because it was asked for, letters are held back) */ await go(); await wait(500);
      ways[name] = await js(`chat.open ? 'still open' : localStorage.getItem(PANEL_KEY) === 'closed' ? 'remembered as closed' : 'gave way'`); if (back) { await back(); await wait(200); }
    }
    log('p1 the panel over the page, on other ways to a page:', JSON.stringify(ways)); check(Object.values(ways).every((v) => v === 'gave way'), `below 1200 the panel stays over the page the person went to: ${JSON.stringify(ways)}`);
    await size(1480); await until('chat.open', 8000, 'the panel by itself in a wide window').catch(() => {}); await wait(300);
    const wide = await js(`({ open: chat.open, docked: document.body.classList.contains('docked') })`); const foc = await focusIs();
    log('p1 at 1000 px the panel by itself:', JSON.stringify(narrow), '| asked for, it overlays:', over, '| after a ticket click:', JSON.stringify(afterTicket), '| after opening a session:', JSON.stringify(afterSession), '| at 1480:', JSON.stringify(wide), '| keyboard:', foc);
    check(!narrow.open && narrow.remembered !== 'closed', `below 1200 px the panel opened by itself over the page: ${JSON.stringify(narrow)}`);
    check(over && !afterTicket.open && !!afterTicket.sel && afterTicket.remembered !== 'closed' && !afterSession.open && afterSession.remembered !== 'closed', `an overlaid panel does not give way to a ticket or a session, or is remembered as closed: ${JSON.stringify({ afterTicket, afterSession })}`);
    check(wide.open && wide.docked && foc !== 'coordinator console', `in a wide window the panel is not open by default beside the page: ${JSON.stringify(wide)} ${foc}`);
  }
  // p2 `c` with the panel already open: the keyboard goes to the coordinator's console (the panel stays)
  {
    await js(`openStudio()`); await wait(300); await js(`document.activeElement?.blur?.()`); await until('con.attached', 20000, 'the console attached').catch(async (err) => { throw new Error(`${err.message}: ${JSON.stringify(await js('({ open: chat.open, opening: con.opening, note: con.note, tries: con.tries, job: hasJob() })'))}`); });
    const before = await focusIs(); await key('c'); await wait(400); const after = await focusIs(); const open = await js('chat.open');
    log('p2 c with the panel open: keyboard', before, '→', after, '| panel open:', open);
    check(open && before !== 'coordinator console' && after === 'coordinator console', `c with the panel open did not put the keyboard in the console: ${before} → ${after}, open ${open}`);
    await js(`document.activeElement?.blur?.()`);
  }
  // p3 every page beside the panel, at 1200, 1280 and 1480, with the panel at its default and at its widest: nothing
  // to press or fill in is under the panel, and the page does not scroll sideways. (Settings covers the panel instead.)
  {
    const pages = [
      ['board', `(async () => { studio.builder = null; studio.sel = null; studio.view = 'tickets'; await openStudio(); renderStudio(); })()`],
      ['ticket', `(async () => { studio.builder = null; studio.view = 'tickets'; studio.sel = document.querySelector('#studio .s-ticket[data-key]')?.dataset.key ?? studio.status.tickets[0].key; await loadStatus(); renderStudio(); })()`],
      ['loop', `(async () => { studio.builder = null; showLoop(); })()`],
      ['sessions', `(async () => { studio.builder = null; showSessions(); await refreshSessions(); })()`],
      ['new project', `(async () => { studio.view = 'tickets'; await startNew(); })()`],
      ['edit setup', `(async () => { studio.view = 'tickets'; studio.builder = null; await startEdit(); })()`],
    ];
    const bad = []; const seen = [];
    for (const [name, go] of pages) {
      await js(go); await wait(350);
      const steps = /project|setup/.test(name) ? await js('BUILD_STEPS.length') : 1;
      for (let st = 0; st < steps; st += 1) {
        if (steps > 1) { await js(`(() => { studio.builder.step = ${st}; studio.note = null; renderStudio(); })()`); await wait(150); }
        for (const w of [1200, 1280, 1480]) for (const pw of ['default', 'max']) {
          await size(w); await panel(pw); await wait(200);
          const u = await under(); seen.push(`${name}${steps > 1 ? `/${st}` : ''}@${w}/${pw}: page ${u.page}, panel ${u.panel}`);
          if (u.n || u.scrolls || !u.panel || u.page + u.panel > w + 1) bad.push(`${name}${steps > 1 ? ` step ${st}` : ''} at ${w} px, panel ${pw} (${u.panel}): ${u.n} under the panel ${u.first.join('; ')}${u.scrolls ? ' · scrolls sideways' : ''}`);
          if (name === 'new project' && st === 0 && w === 1280 && pw === 'default') await shot('panel-setup-1280');
          if (name === 'edit setup' && st === steps - 1 && w === 1200 && pw === 'max') await shot('panel-setup-1200-max');
        }
      }
    }
    await js(`(() => { studio.builder = null; studio.note = null; renderStudio(); })()`); await size(1480); await panel('default');
    // Settings lies over everything, the panel included
    await js(`document.querySelector('[data-act="settings"], #open-settings, [data-open="settings"]')?.click()`); await wait(500);
    const sheet = await js(`(() => { const s = document.getElementById('sheet'); if (!s || s.hidden) return null; const c = document.getElementById('chat').getBoundingClientRect(); const top = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2); return { covers: !!top?.closest('#sheet') }; })()`);
    if (sheet) await key('Escape'); await wait(300);
    log('p3 pages beside the panel:', seen.length, 'layouts measured |', seen.filter((x) => /@1280\/default|@1200\/max/.test(x)).slice(0, 6).join(' · '), '| Settings over the panel:', JSON.stringify(sheet), '| under the panel:', bad.length ? bad.join(' || ') : 'nothing');
    check(!bad.length, `a page does not lay out beside the docked panel: ${bad.slice(0, 6).join(' || ')}`);
    check(!sheet || sheet.covers, 'Settings does not cover the panel');
  }
  // p4 the panel's head in its narrowest: the title whole, the session's name on its own line, the buttons in reach
  {
    await size(1200); await js(`(() => { sizes.widthDock = 380; applyPanelWidth(document.getElementById('chat')); layoutDock(); placeConsole(); })()`); await wait(300);
    const head = await js(`(() => { const h = document.querySelector('#chat .c-head'); const b = h.querySelector('b'); const sub = h.querySelector('.c-sub'); const c = document.getElementById('chat').getBoundingClientRect(); const btns = [...h.querySelectorAll('button')].filter((x) => x.getClientRects().length);
      return { title: b.textContent, whole: b.scrollWidth <= b.clientWidth + 1, sub: sub.textContent, subShown: sub.getBoundingClientRect().width > 80, below: sub.getBoundingClientRect().top >= b.getBoundingClientRect().bottom - 2, buttonsIn: btns.every((x) => x.getBoundingClientRect().right <= c.right + 1 && x.getBoundingClientRect().left >= c.left), panel: Math.round(c.width) }; })()`); await shot('panel-head-narrow');
    log('p4 the panel head at its narrowest:', JSON.stringify(head));
    // the same head at 1280 (docked, default width) and at 1100 (over the page), with its longest pill: the buttons stay
    // on the title's row, and the console starts right under the head (no empty band above its first line)
    const at = {};
    for (const w of [1280, 1100]) {
      await size(w); await js(`(() => { delete sizes.widthDock; if (!chat.open) openChat(); })()`); await until('con.attached', 10000, 'the console'); await wait(300);
      await js(`(() => { window.__cw = coordWord; coordWord = () => ['need', '● coordinator: 12 questions']; renderChat(); placeConsole(); consoleBar(); })()`); await wait(250);
      at[w] = await js(`(() => { const h = document.querySelector('#chat .c-head'); const b = h.querySelector('b').getBoundingClientRect(); const c = document.getElementById('chat').getBoundingClientRect(); const btns = [...h.querySelectorAll('button')].filter((x) => x.getClientRects().length).map((x) => x.getBoundingClientRect());
        const host = document.getElementById('chat-console').getBoundingClientRect(); const bar = document.querySelector('#chat-console .bar'); const first = bar.hidden ? document.querySelector('#chat-console .term').getBoundingClientRect() : bar.getBoundingClientRect(); const line = bar.hidden ? null : bar.firstElementChild?.getBoundingClientRect();
        return { panel: Math.round(c.width), sameRow: btns.every((x) => Math.abs((x.top + x.bottom) / 2 - (b.top + b.bottom) / 2) < 6), inPanel: btns.every((x) => x.right <= c.right + 1), headH: Math.round(h.getBoundingClientRect().height), gap: Math.round(first.top - h.getBoundingClientRect().bottom), hostGap: Math.round(host.top - h.getBoundingClientRect().bottom), barH: bar.hidden ? 0 : Math.round(bar.getBoundingClientRect().height), lineTop: line ? Math.round(line.top - first.top) : null, pill: h.querySelector('.pill')?.textContent }; })()`);
      await shot(`panel-head-${w}`); await js(`(() => { coordWord = window.__cw; renderChat(); placeConsole(); })()`);
    }
    log('p4 the head at 1280 and 1100:', JSON.stringify(at));
    check(Object.values(at).every((x) => x.sameRow && x.inPanel && x.headH <= 80 && x.hostGap === 0 && x.gap === 0 && (x.lineTop ?? 0) <= 10), `the panel's head wraps a button onto its own row, or the console does not start under the head: ${JSON.stringify(at)}`);

    check(head.title === 'Coordinator' && head.whole && head.subShown && head.below && /Claude Code session/.test(head.sub) && head.buttonsIn, `the panel head cuts its title, drops the session's name or loses a button: ${JSON.stringify(head)}`);
    await size(1480); await panel('default');
  }
  // p5 a run waits for the person and so does the coordinator: each question is shown as its own, and both notify.
  // The run's question is never shown as the coordinator's.
  {
    check(await setProject(`p.notes = 'Team note. [fake:quote]'; p.agent.autonomy = 'supervised'`), 'the project was not saved');
    await start('SHOP-104'); await until(async () => (await ticket('SHOP-104')).state === 'needs-you', 20000, 'the run needs you');
    await until(() => (global.testLabNotifications ?? []).some((n) => /SHOP-104 needs you/.test(n.title)), 10000, 'the run\'s notification');
    await js('refreshHealth().then(() => renderChat())'); await wait(500);
    const alone = await js(`({ needs: document.querySelector('#chat .c-needs')?.innerText ?? '', pill: document.getElementById('loop-pill')?.title ?? '' })`);
    const cj = await js('chat.health.coordinator.job'); const cf = path.join(jobsDir, cj, 'state.json'); const was = fs.readFileSync(cf, 'utf8'); const Q = 'Which environment should the smoke suite use, staging or the preview?';
    fs.writeFileSync(cf, JSON.stringify({ ...JSON.parse(was), state: 'blocked', needs: Q }));
    await until(async () => { await js('refreshHealth()'); return (await js('window.lab.loopStatus()')).own?.status === 'needs-you'; }, 15000, 'the coordinator needs you');
    await js('renderChat()'); await wait(400);
    const both = await js(`({ needs: document.querySelector('#chat .c-needs')?.innerText ?? '', own: chat.health.own, shown: chat.health.status, product: !!chat.health.product })`); await shot('panel-both-ask');
    const told = await until(() => (global.testLabNotifications ?? []).find((n) => /The coordinator needs your answer/.test(n.title)), 12000, 'the coordinator\'s notification').catch(() => null);
    const runQ = (await ticket('SHOP-104')).waiting ?? '';
    log('p5 only the run waits → panel says:', JSON.stringify(alone.needs), '| both wait → panel:', both.needs.slice(0, 110), '| own:', JSON.stringify(both.own).slice(0, 160), '| notifications:', (global.testLabNotifications ?? []).map((n) => n.title).join(' / '));
    check(!alone.needs, `a run's question is shown as the coordinator's: ${alone.needs}`);
    check(both.needs.includes(Q) && !/curl|Approve/.test(both.needs) && both.own?.questions?.[0]?.question !== runQ, `the coordinator's own question is not shown while a run waits: ${JSON.stringify(both)}`);
    check(!!told && String(told.body).includes('Which environment') && !/waiting for you/.test(told.title), `the coordinator's question did not notify while a run waited: ${JSON.stringify(told && { title: told.title, body: told.body })}`);
    fs.writeFileSync(cf, was); await stopAll(); await until(async () => { await js('refreshHealth()'); return (await js('window.lab.loopStatus()')).own?.status !== 'needs-you'; }, 15000, 'the coordinator\'s ask gone').catch(() => {});
  }
  // p6 a paste is never cut without a word: too long is said (and nothing of it sent), a second one waits its turn,
  // and one still being written when the person leaves is finished in the background. The console says it has secrets.
  {
    check(await setProject(`p.notes = 'Team note. [fake:slow]'; p.agent.autonomy = 'autonomous'`), 'the project was not saved');
    await start('SHOP-104'); await until(async () => (await ticket('SHOP-104')).state === 'running' && jobOf('SHOP-104'), 15000, 'the run');
    await js(`openSessionOf(${P}, 'SHOP-104')`); await attached(15000); await wait(500);
    const limitSaid = await js(`[...document.querySelectorAll('.ss-hint')].some((x) => /A paste can be up to 4,000,000 characters/.test(x.textContent))`);
    // (a Windows console hands a program its input key by key: a paste a sixth as long is still minutes of writing for
    // the queue here, and arrives within the wait)
    const BIG = process.platform === 'win32' ? 100000 : 600000;
    let before = typed().length; await js(`window.lab.sessions.input(sterm.key, 'y'.repeat(4000001))`);
    const tooLong = await until(`document.getElementById('ss-paste')?.innerText`, 8000, 'the paste said').catch(() => ''); await wait(600); const leaked = (typed().slice(before).match(/y/g) ?? []).length; await shot('panel-paste-too-long');
    // the next paste that goes through takes that line away (it is about a paste that is over)
    await js(`window.lab.sessions.input(sterm.key, 'zz')`); const cleared = await until(`!document.getElementById('ss-paste')`, 4000, 'the line about the refused paste gone').then(() => true).catch(() => false);
    check(cleared, 'the "Not pasted" line stays after a paste that went through');
    before = typed().length; await js(`(() => { window.lab.sessions.input(sterm.key, 'a'.repeat(${BIG})); window.lab.sessions.input(sterm.key, 'TAIL!'); })()`);
    const queued = await until(`/still being written/.test(document.getElementById('ss-paste')?.innerText ?? '') && document.getElementById('ss-paste').innerText`, 8000, 'the queued paste said').catch(() => '');
    const order = await until(() => { const t = typed().slice(before); return /TAIL!/.test(t) ? t : null; }, 90000, 'both pastes to arrive').catch(() => typed().slice(before));
    before = typed().length; await js(`window.lab.sessions.input(sterm.key, 'b'.repeat(${BIG}))`); await wait(60); await click('[data-s=sessions-back]');
    const left = await until(`document.getElementById('ss-paste')?.innerText`, 8000, 'what became of the paste after leaving').catch(() => '');
    const whole = await until(() => { const n = (typed().slice(before).match(/b/g) ?? []).length; return n >= BIG ? n : null; }, 90000, 'the rest of the paste').catch(() => (typed().slice(before).match(/b/g) ?? []).length);
    log('p6 a paste of 4,000,001 →', tooLong.slice(0, 150), '| reached the session:', leaked, '| a second paste during one →', queued.slice(0, 120), '| order kept:', new RegExp(`^a{${BIG}}TAIL!`).test(order.replace(/[^aTAIL!]/g, '')), '| left mid-paste →', left.slice(0, 150), '| arrived:', whole);
    check(!limitSaid && /Not pasted: 4,000,001 characters is over what the terminal takes at once \(4,000,000 characters\)\. Nothing of it was sent\./.test(tooLong) && leaked === 0, `a paste over the limit is dropped without a word, or partly sent: "${tooLong}" (${leaked} sent, limit stated: ${limitSaid})`);
    check(/A paste is still being written \([\d,]+ characters to go\)\. This one, 5 characters, follows it\./.test(queued) && new RegExp(`^a{${BIG}}TAIL!$`).test(order.replace(/[^aTAIL!]/g, '')), `a second paste during one is not queued behind it, or not said: "${queued}"`);
    check(/A paste was still being written when you left: the last [\d,]+ characters are being sent in the background\. Nothing is cut\./.test(left) && whole === BIG, `leaving mid-paste cut it, or said nothing: "${left}" (${whole} of ${BIG} arrived)`);
    // opened again while the paste is still being sent, and written to: that follows the paste, and the page says so
    await js(`openSessionOf(${P}, 'SHOP-104')`); await attached(15000); await wait(300); before = typed().length; await js(`window.lab.sessions.input(sterm.key, 'c'.repeat(${BIG}))`); await wait(60); await click('[data-s=sessions-back]'); await js(`openSessionOf(${P}, 'SHOP-104')`); await attached(15000);
    await js(`window.lab.sessions.input(sterm.key, 'Q!')`); const follows = await until(`/from before/.test(document.getElementById('ss-paste')?.innerText ?? '') && document.getElementById('ss-paste').innerText`, 8000, 'what becomes of the words').catch(() => '');
    const back = (await until(() => { const t = typed().slice(before); return /Q!/.test(t) && (t.match(/c/g) ?? []).length >= BIG ? t : null; }, 90000, 'the paste and the words').catch(() => typed().slice(before))).replace(/[^cQ!]/g, ''); await shot('panel-paste-back');
    log('p6 opened again mid-paste and written to →', follows, '| the words are at', back.indexOf('Q!'), 'of', back.length); check(new RegExp(`^c{${BIG}}Q!$`).test(back) && /A paste from before is still being sent to this session \([\d,]+ characters to go\)\. What you type or paste now follows it\./.test(follows), `the words are inside the paste (at ${back.indexOf('Q!')} of ${back.length}), or nothing said it: "${follows}"`); await click('[data-s=sessions-back]');
    // a paste that a quit cut (Test Lab puts it down while quitting) is said when its terminal is next opened, once
    const { app } = require('electron'); const cutFile = path.join(app.getPath('userData'), 'pastes-cut.json'); fs.writeFileSync(cutFile, JSON.stringify([{ key: 'console', left: 123456 }]));
    await js(`(() => { window.__craw = ''; window.lab.onConsoleData((d) => { window.__craw += d; }); })()`);
    await js('closeChat()'); await until('!con.attached', 5000, 'the console let go').catch(() => {}); await js('openChat()'); await until('con.attached', 10000, 'the console'); await wait(300);
    const cutSaid = await until(`document.getElementById('con-paste')?.innerText`, 5000, 'the cut paste said').catch(() => '');
    log('p6 a paste cut by a quit →', cutSaid, '| put away:', !fs.existsSync(cutFile)); check(/A paste here was cut when Test Lab quit: the last 123,456 characters were not sent\. Paste it again if it is still needed\./.test(cutSaid) && !fs.existsSync(cutFile), `a paste cut by a quit is not said at the next opening: "${cutSaid}"`);
    // the console holds back the start of a secret like a session's terminal does: one that arrives in two writes is masked
    // (written once the opening is over: it sends the size twice, and Windows' console draws the whole screen again after
    // each; between the two halves that is a secret drawn out of order, the limit streamMask names, not this case)
    await until('!!con.sent && !con.drew && con.nudges.length > 0 && Date.now() - con.nudges.at(-1).at > 2000', 15000, 'the console drawn at its size');
    { const cj = await js('chat.health.coordinator.job'); fs.writeFileSync(path.join(jobsDir, cj, 'say'), 'split:hunter2-fixture =====');
      await until(`(window.__craw.match(/split:/g) ?? []).length >= 2`, 8000, 'the two-part line in the console'); await until(`(window.__craw.match(/=====/g) ?? []).length >= 2`, 8000, 'its end').catch(() => {}); fs.rmSync(path.join(jobsDir, cj, 'say'), { force: true }); await wait(300);
      const raw = await js('window.__craw'); const plain = raw.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, ''); const lines = plain.match(/split:[^\r\n]*/g) ?? []; // (Windows' console puts its own codes in the line)
      log('p6 a secret in two writes in the console →', JSON.stringify(lines.slice(0, 2))); check(lines.length >= 2 && !/fixture/.test(plain) && lines.every((l) => (process.platform === 'win32' ? /^split:(?:hunter2)?•+ =====/ : /^split:•+ =====/).test(l)), `the console shows a secret that arrived in two writes: ${JSON.stringify(raw.slice(0, 600))}`);
      // and one whose halves come further apart than anything is held back: its first half may show, never the whole of it
      await js(`window.__craw = ''`); fs.writeFileSync(path.join(jobsDir, cj, 'say-gap'), '1600'); fs.writeFileSync(path.join(jobsDir, cj, 'say'), 'slow:hunter2-fixture =====');
      await until(`/slow:[^=]*=====/.test(window.__craw)`, 12000, 'the slow line in the console'); fs.rmSync(path.join(jobsDir, cj, 'say'), { force: true }); await wait(300);
      const slow = (await js('window.__craw')).replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, ''); const said = slow.match(/slow:[^\r\n]*/)?.[0] ?? '';
      log('p6 the same, 1.6 s apart →', JSON.stringify(said)); check(!/fixture/.test(slow) && /•+ =====/.test(slow), `the console shows a secret written slowly: ${JSON.stringify(said)}`); }
    // a run request the coordinator wrote is kept (done/) with the project's secrets masked; an unknown ticket is refused in plain words
    { const rd = path.join(fs.realpathSync(process.env.TEST_LAB_WORKSPACE), '.testlab', 'coordination', 'run-requests'); fs.mkdirSync(rd, { recursive: true }); fs.writeFileSync(path.join(rd, 'SHOP-999-x.json'), JSON.stringify({ ticket: 'SHOP-999', action: 'run', note: 'sign in with hunter2-fixture' }));
      const res = await until(() => { try { return JSON.parse(fs.readFileSync(path.join(rd, 'SHOP-999-x.result.json'), 'utf8')); } catch { return null; } }, 20000, 'the run request answered'); const kept = fs.readFileSync(path.join(rd, 'done', 'SHOP-999-x.json'), 'utf8');
      log('p6 a run request with a secret, for an unknown ticket →', res.message, '| kept:', kept); check(/^Not started: Jira has no ticket SHOP-999\./.test(res.message) && !/hunter2-fixture/.test(kept) && /sign in with •+/.test(kept), `a handled run request is kept with a secret, or an unknown ticket is not refused in plain words: ${res.message} | ${kept}`); }
    const warn = await js(`document.getElementById('con-secrets')?.innerText ?? ''`);
    log('p6 the coordinator console, in a project with secrets, says:', warn);
    check(warn === 'Terminal output is live; secrets a command prints may show here.', `the coordinator's console has no warning about secrets: "${warn}"`);
    await stopAll();
  }
  // p7 a draft keeps what is typed into it: saved a moment after the last key, still there after another ticket was
  // opened, kept with the draft when a run again sets it aside (said above the card, not below the fold), and back
  // with it when it is brought back
  {
    check(await setProject(`p.notes = 'Team note.'; p.agent.autonomy = 'autonomous'; p.agent.budgetUsd = null`), 'the project was not saved');
    await start('SHOP-104'); const t1 = await until(async () => { const t = await ticket('SHOP-104'); const j = jobOf('SHOP-104'); if (t.state === 'needs-you' && j && !fs.existsSync(path.join(jobsDir, j, 'answer'))) fs.writeFileSync(path.join(jobsDir, j, 'answer'), '1'); return t.state === 'awaiting-approval' && t.draft ? t : null; }, 40000, 'the draft');
    await js(`openProjectTicket(${P}, 'SHOP-104')`); await until(`!!document.querySelector('#studio [data-draft]')`, 8000, 'the draft\'s comment'); await wait(300);
    await click('#studio .s-edit > summary'); await click('#studio [data-draft]'); await js(`(() => { const e = document.querySelector('#studio [data-draft]'); e.setSelectionRange(e.value.length, e.value.length); })()`); await type(' Typed by the owner.'); await wait(1500);
    const saved = await ticket('SHOP-104');
    const other = await js(`studio.status.tickets.find((t) => t.key !== 'SHOP-104')?.key`); await js(`openProjectTicket(${P}, ${JSON.stringify(other)})`); await wait(400); await js(`openProjectTicket(${P}, 'SHOP-104')`); await until(`!!document.querySelector('#studio [data-draft]')`, 8000, 'the draft again');
    const shown = await js(`document.querySelector('#studio [data-draft]').value`);
    check(await setProject(`p.notes = 'Team note. [fake:slow]'`), 'the project was not saved');
    await js(`openProjectTicket(${P}, 'SHOP-104')`); await until(`!!document.querySelector('#studio [data-s=again]')`, 8000, 'run again'); await click('#studio [data-s=again]'); await until(`!!document.querySelector('#overlay [data-dlg=again]')`, 8000, 'the question');
    const dlg = await js(`document.querySelector('#overlay .dialog').innerText.replace(/\\s+/g, ' ')`); await js(`document.querySelector('#overlay [data-dlg=again]').click()`);
    await until(async () => (await ticket('SHOP-104')).state === 'running', 15000, 'the new run'); await stopAll(); await js(`openProjectTicket(${P}, 'SHOP-104')`);
    await until(`!!document.querySelector('#earlier-draft [data-s=restore-draft]:not([disabled])')`, 10000, 'the earlier draft offered'); await wait(300);
    const place = await js(`(() => { const e = document.getElementById('earlier-draft').getBoundingClientRect(); const p = document.getElementById('pin')?.getBoundingClientRect(); return { text: document.getElementById('earlier-draft').innerText.replace(/\\s+/g, ' '), above: !p || e.bottom <= p.top + 1, inView: e.top >= 0 && e.bottom <= innerHeight }; })()`); await shot('panel-earlier-draft');
    await click('#earlier-draft [data-s=restore-draft]'); await until(async () => (await ticket('SHOP-104')).state === 'awaiting-approval', 8000, 'the draft back'); await until(`!!document.querySelector('#studio [data-draft]')`, 8000, 'its comment');
    const back = await js(`document.querySelector('#studio [data-draft]').value`);
    log('p7 typed into the draft → saved:', / Typed by the owner\.$/.test(saved.draft.text), '(edited', saved.draft.edited, ') | after another ticket:', / Typed by the owner\.$/.test(shown), '| run again asks:', dlg.slice(0, 120), '| earlier draft:', JSON.stringify(place).slice(0, 220), '| brought back with the edit:', / Typed by the owner\.$/.test(back));
    check(/ Typed by the owner\.$/.test(saved.draft.text) && saved.draft.edited && saved.draft.sha !== t1.draft.sha, `what was typed into the draft is not saved as typed: ${JSON.stringify(saved.draft.text).slice(-80)}`);
    check(/ Typed by the owner\.$/.test(shown), 'the typed edit is gone after another ticket was opened');
    check(/set aside, not posted\. It is kept with the ticket and can be brought back/.test(dlg) && !/discard/i.test(dlg), `"Run again" still says the draft is discarded: ${dlg}`);
    check(/^A new run started, .*\. The draft before it is kept: .*\(with your edits\)/.test(place.text) && place.above && place.inView && !/replaced by/.test(place.text), `the earlier draft is not said above the card, in view: ${JSON.stringify(place)}`);
    // the page scrolled down when a session's new verdict sets the draft aside: the line about it is in view, also in the smallest window
    { await size(900, 560); await wait(300); const far = await js(`(() => { const x = [...document.querySelectorAll('#studio .s-pane, #studio .s-pane *')].filter((e) => e.scrollHeight > e.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.tagName !== 'TEXTAREA')[0]; if (!x) return 0; x.scrollTop = 1e5; return x.scrollTop; })()`);
      const at = await js(`(() => { renderStudio(); const kept = Math.max(...[...document.querySelectorAll('#studio .s-pane')].map((x) => x.scrollTop)); const t = studio.status.tickets.find((x) => x.key === 'SHOP-104'); t.earlier = [{ verdict: 'pass', summary: 'Works as described.', why: 'its session wrote a new verdict', setAsideAt: new Date().toISOString() }, ...(t.earlier ?? [])]; renderStudio(); const e = document.getElementById('earlier-draft').getBoundingClientRect(); return { kept: Math.round(kept), top: Math.round(e.top), bottom: Math.round(e.bottom), h: innerHeight, header: document.getElementById('top').offsetHeight }; })()`); await shot('panel-earlier-small'); await size(1480);
      log('p7 set aside while the page was scrolled', far, 'px:', JSON.stringify(at)); check(far > 40 && at.kept > 40 && at.top >= at.header && at.bottom <= at.h, `the line about the draft that was set aside is out of view: ${far} ${JSON.stringify(at)}`); }
    check(/ Typed by the owner\.$/.test(back), `the draft came back without what was typed into it: ${JSON.stringify(back).slice(-80)}`);
  }
  // p8 rows of more than one project say whose they are
  {
    // p8a a ticket that was run again is one row, its latest session; the earlier sessions are folded under it
    await toList(); await js('refreshSessions()');
    { const rows = () => js(`[...document.querySelectorAll('.ss-row[data-s=session-open]')].map((r) => ({ key: r.querySelector('.k').textContent, older: !!r.dataset.older, st: r.querySelector('.st').textContent }))`);
      const all = await js(`ss.list.filter((x) => x.key === 'SHOP-104').map((x) => ({ latest: x.latest, live: x.live }))`); const folded = await rows(); const btn = await js(`document.querySelector('[data-s=session-older]')?.textContent ?? ''`);
      await R.click('[data-s=session-older]'); await wait(200); const open = await rows(); const exp = await js(`document.querySelector('[data-s=session-older]')?.getAttribute('aria-expanded')`); await shot('panel-earlier-sessions');
      await R.click('[data-s=session-older]'); await wait(200); const again = await rows();
      log('p8a sessions of SHOP-104:', all.length, '| folded rows:', folded.map((r) => r.key).join(' '), '|', btn, '| unfolded:', open.filter((r) => r.key === 'SHOP-104').map((r) => r.st).join(' / '));
      check(all.length >= 2 && all.filter((x) => x.latest).length === 1 && folded.filter((r) => r.key === 'SHOP-104').length === 1 && !folded.some((r) => r.older) && new RegExp(`^▸ ${all.length - 1} earlier sessions? of SHOP-104$`).test(btn)
        && open.filter((r) => r.key === 'SHOP-104').length === all.length && open.filter((r) => r.older).length === all.length - 1 && open.filter((r) => r.older).every((r) => / · earlier$/.test(r.st)) && / · latest$/.test(open.find((r) => r.key === 'SHOP-104' && !r.older).st) && exp === 'true' && again.length === folded.length,
        `a ticket run again is not one row with its earlier sessions folded under it: ${JSON.stringify({ all, folded, btn, open, exp })}`); }
    const one = await js(`[...document.querySelectorAll('.ss-row:not(.co) .st .pr')].length`);
    const two = await js(`(() => { ss.list = [...ss.list, { ...ss.list[0], id: 'run:other:SHOP-900-x', pid: 'other', project: 'Other shop', key: 'SHOP-900' }]; renderStudio(); window.overlaps = () => [...document.querySelectorAll('.ss-row:not(.co) .st')].filter((c) => c.querySelector('.pr')).map((c) => { const rest = document.createRange(); rest.setStartAfter(c.querySelector('.pr')); rest.setEndAfter(c.lastChild); const name = document.createRange(); name.selectNodeContents(c.querySelector('.pr')); const a = name.getBoundingClientRect(); const b = rest.getBoundingClientRect(); return [Math.round(a.right - b.left), Math.round(b.right - c.getBoundingClientRect().right), Math.round(Math.abs(a.top - b.top))]; }); return [...document.querySelectorAll('.ss-row:not(.co) .st .pr')].map((x) => x.textContent); })()`);
    { const [w0, h0] = win.getSize(); for (const w of [1480, 900]) { win.setSize(w, w === 900 ? 560 : h0); await until(`Math.abs(innerWidth - ${win.getContentSize()[0]}) <= 1`, 5000, 'the new size'); await wait(200); const o = JSON.parse(await js('JSON.stringify(overlaps())')); await shot(`panel-two-projects-${w}`); log(`p8 the stage beside the project's name at ${w} px (over it, past the column, lower):`, JSON.stringify(o)); check(o.length >= 2 && o.every((x) => x[0] <= 1 && x[1] <= 1 && x[2] <= 1), `the stage is printed over the project's name, or is cut off: ${JSON.stringify(o)}`); } win.setSize(w0, h0); await wait(300); }
    log('p8 project names on rows, one project:', one, '| two projects:', two.join(', '));
    check(one === 0 && two.length >= 2 && two.includes('Other shop'), `rows of two projects do not say whose they are: ${JSON.stringify(two)}`);
    await js('refreshSessions()');
  }
  // p9 the Sessions page holds still under a press, like every other page: a redraw asked for between the button
  // going down and coming up (a status event, say) waits, so the row under the pointer is still the row that was
  // pressed and its session opens
  {
    await toList(); await wait(300); const r = await R.rect('.ss-row:not(.co):not(.ro)'); const wc = win.webContents;
    wc.sendInputEvent({ type: 'mouseMove', x: r.x, y: r.y }); await wait(30); await js(`window.__row = document.querySelector('.ss-row:not(.co):not(.ro)')`);
    wc.sendInputEvent({ type: 'mouseDown', x: r.x, y: r.y, button: 'left', clickCount: 1 }); await wait(60);
    const held = await js(`(() => { renderStudio(); return window.__row === document.querySelector('.ss-row:not(.co):not(.ro)'); })()`);
    wc.sendInputEvent({ type: 'mouseUp', x: r.x, y: r.y, button: 'left', clickCount: 1 }); await wait(500);
    const opened = await js('!!ss.open');
    log('p9 a redraw during a press on a Sessions row waits:', held, '| the press opened its session:', opened);
    check(held && opened, 'a redraw during a press replaces the Sessions row, or the click is lost');
    await toList();
  }
};
