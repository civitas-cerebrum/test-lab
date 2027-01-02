// Driven by tests/window.js; fictional data only.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app, getProduct = () => null) => {
  const T = process.env.T;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const madeUp = require('./made-up')(js);
  const log = (...a) => console.log('[h]', ...a);
  const shot = async (name) => { await require('./capture')(win); await wait(300); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `studio-${name}.png`), (await require('./capture')(win)).toPNG()); };
  const click = (sel) => js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return false; b.click(); return true; })()`);
  const fill = (sel, v, ev = 'input') => js(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); if (!i) return false; i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event(${JSON.stringify(ev)}, { bubbles: true })); return true; })()`);
  const until = async (code, ms = 30_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code); if (v) return v; await wait(120); } throw new Error(`timed out: ${code.slice(0, 80)}`); };
  const stepName = () => js(`document.querySelector('.s-steps .on')?.textContent`);
  // a bug proposed for a ticket, as a proposal file of the coordinator reaches the pipeline, answered in its words
  const bugTool = ({ pipeline, pid, key }) => ({ handler: async (args) => { const r = await pipeline.propose(pid, key, args ?? {}); return { isError: !r.ok, text: require(path.join(__dirname, '..', '..', 'src', 'coordinator.js')).proposalAnswer(key, r) }; } });
  // what the open session's terminal shows
  const termText = () => js(`(() => { if (!sterm.term) return ''; const b = sterm.term.buffer.active; let o = ''; for (let i = 0; i < b.length; i++) o += (b.getLine(i)?.translateToString(true) ?? '') + '\\n'; return o; })()`);
  // A run that waits is answered in its own session: the ticket's card opens the session's terminal (the Sessions
  // page), and a key typed there, as a person types it, reaches the session. Returns what the page showed.
  const answerInSession = async (name, typed = '1') => {
    await js(`(async () => { studio.view = 'tickets'; studio.sel = 'SHOP-101'; studio.pane = 'overview'; await loadStatus(); renderStudio(); })()`);
    const card = await js(`document.querySelector('#studio #pin .s-req')?.innerText.replace(/\\s+/g, ' ') ?? null`);
    if (!(await click('#studio #pin [data-s=open-session]'))) throw new Error(`the waiting card has no "Open its session": ${card}`);
    await until(`studio.view === 'sessions' && !!ss.open && sterm.attached && sterm.key === ss.open && !document.querySelector('#session-console').hidden`, 15000);
    let screen = ''; for (let i = 0; i < 60 && !/1\. Yes/.test(screen); i++) { await wait(150); screen = await termText(); }
    const view = JSON.parse(await js(`JSON.stringify((() => { const slot = document.querySelector('#studio .ss-slot').getBoundingClientRect(); const host = document.querySelector('#session-console').getBoundingClientRect(); return { tab: document.querySelector('#top .navtab.on')?.dataset.act, badge: document.querySelector('#top .navtab[data-act=sessions]').dataset.n, state: document.querySelector('#studio [data-ss-state]')?.dataset.ssState, meta: document.querySelector('#studio .ss-meta')?.innerText.replace(/\\s+/g, ' '), hints: [...document.querySelectorAll('#studio .ss-hint')].map((x) => x.innerText), buttons: [...document.querySelectorAll('#studio .ss-bar button')].map((b) => b.textContent.trim()), over: Math.abs(slot.left - host.left) < 2 && Math.abs(slot.top - host.top) < 2 && Math.abs(slot.width - host.width) < 2 && host.height > 150 && !!document.elementFromPoint(host.left + host.width / 2, host.top + host.height / 2)?.closest('#session-console'), cols: sterm.term.cols }; })())`));
    await shot(name);
    await js(`sterm.term.focus()`); await wait(150);
    for (const k of typed) { win.webContents.sendInputEvent({ type: 'keyDown', keyCode: k }); win.webContents.sendInputEvent({ type: 'char', keyCode: k }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: k }); }
    return { card, screen: screen.replace(/\s+/g, ' ').trim(), ...view };
  };
  // 1v one vocabulary on the ticket list and the ticket's own cards: bug, post, needs you, didn't finish. The comment
  // and the bugs' own text (what the run wrote, in text boxes), logs and chats are not Test Lab's words and are skipped.
  const vocab = async (where, must = []) => {
    const r = JSON.parse(await js(`(() => { const root = document.querySelector('#studio'); const c = root.cloneNode(true); c.querySelectorAll('textarea, input, select, .md, .t-chat, .s-log, pre, .s-builder').forEach((x) => x.remove()); const t = c.textContent; return JSON.stringify({ bad: [/defect/i, /bug tickets?/i, /Rework under/, /waiting for you/i, /ACTION NEEDED/i, /asked you/i, /interrupted/i, /did not finish/i, /ready for approval/i, /approve and send/i, /file this bug/i].filter((re) => re.test(t)).map(String), missing: ${JSON.stringify(must.map(String))}.filter((re) => !new RegExp(re.slice(1, re.lastIndexOf('/')), re.slice(re.lastIndexOf('/') + 1)).test(t)) }); })()`));
    log(`1v vocabulary at ${where}:`, JSON.stringify(r));
    if (r.bad.length || r.missing.length) throw new Error(`old words, or missing words, at ${where}: ${JSON.stringify(r)}`);
  };
  // 4 the ticket page: its tablist, the panel shown and the one state card
  const TAB_ORDER = 'overview,activity,scenarios,evidence,bugs,docs';
  const page = async () => JSON.parse(await js(`(() => { const list = document.querySelector('#studio .s-pane [role=tablist]'); const tabs = [...(list?.querySelectorAll('[role=tab]') ?? [])]; const sel = tabs.filter((t) => t.getAttribute('aria-selected') === 'true'); const panel = document.querySelector('#studio .s-pane [role=tabpanel]'); const pins = panel ? panel.querySelectorAll('#pin').length : -1; const head = document.querySelector('#studio .s-pane .s-thead'); return JSON.stringify({ order: tabs.map((t) => t.dataset.tab).join(), selected: sel.map((t) => t.dataset.tab), roving: tabs.every((t) => t.tabIndex === (t.getAttribute('aria-selected') === 'true' ? 0 : -1)), labelled: panel?.getAttribute('aria-labelledby') === sel[0]?.id, afterHead: !!head && head.nextElementSibling?.contains(list), names: Object.fromEntries(tabs.map((t) => [t.dataset.tab, t.getAttribute('aria-label')])), focused: document.activeElement?.dataset?.tab ?? null, pins, pin: panel?.querySelector('#pin')?.innerText.replace(/\\s+/g, ' ').slice(0, 160) ?? null, pinKind: panel?.querySelector('#pin')?.dataset.pin ?? null, runrow: !!panel?.querySelector('[data-runrow]') }); })()`));
  const tabsOk = (pg, sel, where) => { if (pg.order !== TAB_ORDER || pg.selected.join() !== sel || !pg.roving || !pg.labelled || !pg.afterHead) throw new Error(`the ticket's tablist is not as designed ${where}: ${JSON.stringify(pg)}`); };
  // every control a pointer aims at in the header, Projects and dialogs is at least 28px tall (a link inside running
  // text is not a control box and is left out)
  // controls under 28px in a scope (the default: the header, Projects and any dialog); a scope with no visible control is an error
  const small = async (scope = '#top, #studio, #overlay, #coord-dialog') => { const r = await js(`(() => { const all = [...document.querySelectorAll(${JSON.stringify(scope)})].flatMap((el) => [...el.querySelectorAll('button, select, [role=tab]')]).filter((b) => b.offsetParent); return JSON.stringify({ n: all.length, tiny: all.filter((b) => !b.classList.contains('link-btn') && !b.closest('.md')).map((b) => [b, b.getBoundingClientRect()]).filter(([, r]) => r.height > 0 && r.height < 28).map(([b, r]) => (b.getAttribute('aria-label') || b.textContent.trim()).slice(0, 24) + ' ' + Math.round(r.height)) }); })()`).then(JSON.parse); if (!r.n) throw new Error(`no visible control in ${scope}: the 28px sweep checked nothing`); return r.tiny; };
  const key = (k) => js(`(document.activeElement ?? document).dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true }))`);
  // a control reached with the keyboard: it must show a ring of at least 2px
  const keyRing = async (sel) => {
    // the harness window is never focused (it is never shown), and an unfocused page matches no :focus: the page is
    // told it has focus for this check only (DevTools focus emulation), then a real Tab reaches the control
    const dbg = win.webContents.debugger; if (!dbg.isAttached()) dbg.attach('1.3');
    await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    await js(`document.querySelector(${JSON.stringify(sel)}).focus()`);
    for (const [k, m] of [['Tab', ['shift']], ['Tab', []]]) { win.webContents.sendInputEvent({ type: 'keyDown', keyCode: k, modifiers: m }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: k, modifiers: m }); await wait(80); }
    try { return JSON.parse(await js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); const cs = getComputedStyle(b); const r = { focused: document.activeElement === b, visible: b.matches(':focus-visible'), ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2 }; b.blur(); return JSON.stringify(r); })()`)); } finally { await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: false }); }
  };
  // 2 run controls: icons only, chosen by the ticket's state; each has its name as aria-label and tooltip, an svg and no
  // visible text, a hit target of at least 28px, and a visible focus ring when reached from the keyboard
  const controls = async (want, where, at = '#studio [data-runrow] .runctl') => {
    const c = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('${at} button')].map((b) => { const r = b.getBoundingClientRect(); return { label: b.getAttribute('aria-label') ?? b.innerText.trim(), title: b.title, text: b.innerText.trim(), svg: !!b.querySelector('svg[aria-hidden="true"]'), w: Math.round(r.width), h: Math.round(r.height) }; }))`));
    log(`2 run controls ${where}:`, c.map((x) => `${x.label} ${x.w}x${x.h}`).join(', '));
    if (c.map((x) => x.label).join() !== want.join() || c.some((x) => (['Run again', 'Continue', 'Start over'].includes(x.label) ? x.text !== x.label : x.label !== x.title || x.text) || !x.svg || x.w < 28 || x.h < 28)) throw new Error(`run controls ${where} should be ${want.join(', ')}, icon-only (Run again, Continue and Start over have their words) and at least 28px: ${JSON.stringify(c)}`);
    if (c.length) {
      const ring = await keyRing(`${at} button`);
      if (!ring.focused || !ring.visible || !ring.ring) throw new Error(`no visible focus ring on the run controls ${where}: ${JSON.stringify(ring)}`);
    }
  };
  // 3 every <select> carries the icon set's chevron with room on its right (inset >= 10px) and its text never runs under it
  const selects = async (where) => {
    const r = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('select')].filter((x) => x.getClientRects().length).map((x) => { const w = x.closest('.sel'); const svg = w?.querySelector(':scope > svg'); const a = x.getBoundingClientRect(); const b = svg?.getBoundingClientRect(); const pr = parseFloat(getComputedStyle(x).paddingRight); return { name: x.dataset.b ?? x.dataset.sChange ?? x.dataset.field ?? x.id ?? '?', chevron: !!svg, inset: b ? Math.round(a.right - b.right) : null, clear: b ? Math.round(b.left - (a.right - pr)) : null, h: Math.round(a.height) }; }))`));
    const bad = r.filter((x) => !x.chevron || x.inset < 10 || x.clear < 0 || x.h < 26 || x.h > 32);
    log(`3 selects ${where}:`, r.length, 'checked', bad.length ? JSON.stringify(bad) : `(inset ${[...new Set(r.map((x) => x.inset))].join('/')}px)`);
    if (!r.length || bad.length) throw new Error(`a select ${where} lacks its chevron, crowds it or lets text run under it: ${JSON.stringify(bad)}`);
  };
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      await until(`studio.open && !!studio.builder`);
      // 0 the window is resized, and the app sends something, while the page's files are still being loaded: nothing of it runs before
      // all are there, and nothing is lost (app.js is held up here; the page is asked in its frame, which does not wait for the load)
      { const wc = win.webContents; const errors = []; const hearErr = (e) => { if (e.level === 'error') errors.push(e.message); }; wc.on('console-message', hearErr); const frame = (code) => Promise.race([wc.mainFrame.executeJavaScript(code).catch(() => null), wait(1000)]);
        const read = fs.createReadStream; let go; const gate = new Promise((r) => { go = r; }); fs.createReadStream = (f, ...a) => { if (!/[\\/]renderer[\\/]app\.js$/.test(String(f))) return read(f, ...a); const out = new (require('node:stream').PassThrough)(); gate.then(() => read(f, ...a).pipe(out)); return out; }; const done = new Promise((r) => wc.once('did-finish-load', r)); wc.reload();
        for (const end = Date.now() + 15000; !(await frame(`typeof ss !== 'undefined' && typeof $ === 'undefined'`)); await wait(50)) if (Date.now() > end) throw new Error('the page was not held up at app.js');
        await frame(`window.__told = []; window.addEventListener('resize', () => __told.push('resize')); window.lab.studio.onChanged((d) => __told.push(d.mark)); window.dispatchEvent(new Event('resize')); window.dispatchEvent(new Event('resize')); 1`);
        wc.send('studio-changed', { mark: 'first' }); wc.send('studio-changed', { mark: 'second' }); await wait(1200); const before = await frame('JSON.stringify(__told)'); go(); await done; fs.createReadStream = read; await until(`studio.open && !!studio.builder`, 15000); await wait(300); wc.off('console-message', hearErr);
        const after = await js('JSON.stringify(__told.filter((x) => x))'); log('0 while its files load:', before, '| then:', after, '| errors:', errors.length); if (before !== '[]' || !after.startsWith('["first","second","resize"') || errors.length) throw new Error(`an event ran before the page was there, or was lost: ${JSON.stringify({ before, after, errors })}`); }
      log('1 first launch opens the builder at:', await stepName()); await shot('1-welcome');
      await click('[data-s=next]'); await wait(200);
      await click('[data-s=next]'); await wait(200); log('2 claude step without a key (demo engine lets it pass):', await stepName());
      await click('[data-s=back]'); await wait(150);
      log('  claude step offers:', await js(`[...document.querySelectorAll('.s-pick b')].map(b => b.textContent).join(' / ') + ' | default: ' + document.querySelector('[data-engine]:checked').dataset.engine`));
      await click('[data-engine=api-key]'); await until(`!!document.querySelector('[data-b="claude.key"]')`); await fill('[data-b="claude.key"]', 'not-a-key'); await click('[data-s=claude-check]'); await wait(400);
      log('  bad key:', await js(`document.querySelector('.s-step .g.fail')?.textContent`));
      await fill('[data-b="claude.key"]', 'sk-ant-fixture-key-000000000000000000'); await click('[data-s=claude-check]'); await until(`studio.data.claudeKeySet`); await click('[data-engine=claude-code]'); await wait(300);
      await shot('2-claude'); await click('[data-s=next]'); await wait(200);
      await click('[data-s=next]'); await wait(200); log('3 jira step blocks until connected:', await js(`document.querySelector('.s-step .g.fail')?.textContent`));
      await fill('[data-b="jira.site"]', 'shop.atlassian.net'); await fill('[data-b="jira.email"]', 'qa@example.test'); await fill('[data-b="jira.token"]', 'wrong'); await click('[data-s=jira-connect]'); await until(`!studio.builder.jira.busy && studio.builder.jira.error`);
      log('  wrong token:', await js(`studio.builder.jira.error`));
      await fill('[data-b="jira.token"]', 'stub-token'); await click('[data-s=jira-connect]'); await until(`!!studio.builder.jira.me`);
      log('  connected:', await js(`document.querySelector('.s-step .g.pass')?.textContent + ' | projects: ' + [...document.querySelectorAll('[data-b=projectKey] option')].map(o => o.textContent).join(', ')`));
      await fill('[data-b="projectKey"]', 'SHOP', 'change'); await shot('3-jira'); await click('[data-s=next]');
      await until(`!!studio.builder.disc`); await wait(200);
      log('4 workflow read from Jira:', await js(`JSON.stringify({ flow: [...document.querySelectorAll('.s-status')].map(b => (b.classList.contains('on') ? '[' : '') + b.textContent.trim() + (b.classList.contains('on') ? ']' : '')), types: [...document.querySelectorAll('.s-step .filters .on')].map(b => b.textContent), pass: document.querySelector('[data-b="wf.onPass"]').value, fail: document.querySelector('[data-b="wf.onFail"]').value, team: [...document.querySelectorAll('.s-team div')].map(d => d.querySelector('span').textContent + '=' + d.querySelector('select').value) })`));
      await shot('4-workflow'); { const tiny = await small('#studio'); log('5h controls under 28px on the workflow step:', tiny.length ? tiny.join(', ') : 'none'); if (tiny.length) throw new Error(`controls under 28px on the workflow step: ${tiny.join(', ')}`); }
      await selects('on the workflow step'); await click('[data-s=next]'); await wait(200);
      await click('[data-s=next]'); await wait(200); log('5 application step blocks without a folder:', await js(`studio.note`));
      await fill('[data-b="repo"]', `${T}/prod1/repo`, 'change'); await until(`!!studio.builder.repoInfo`); await wait(200);
      log('  read from the repository:', await js(`JSON.stringify({ note: document.querySelector('.s-note')?.innerText.replace(/\\n/g, ' ').slice(0, 150), envs: studio.builder.environments, accounts: studio.builder.accounts.map(a => a.label + ':' + a.env) })`));
      await fill('[data-b="accounts.0.username"]', 'admin@example.test'); await fill('[data-b="accounts.0.password"]', 'hunter2-fixture'); await click('[data-s=add-prop]'); await wait(150); await fill('[data-b="properties.0.name"]', 'browserstack_access_key'); await fill('[data-b="properties.0.description"]', 'BrowserStack key for real devices'); await fill('[data-b="properties.0.value"]', 'bs-window-secret');
      log('  property row:', await js(`JSON.stringify({ secretByDefault: document.querySelector('[data-s-secret="0"]').checked, masked: document.querySelector('[data-b="properties.0.value"]').type })`)); await shot('5-application');
      await click('[data-s=next]'); await wait(300);
      // the "How you work" step, prefilled from Jira and the repository
      const pr = JSON.parse(await js(`JSON.stringify({ step: document.querySelector('.s-steps .on')?.textContent, defects: studio.builder.practices.defects, never: studio.builder.practices.moves.never, seed: studio.builder.practices.testData.seed, cred: studio.builder.practices.credentials.source, suggestions: [...document.querySelectorAll('[data-s=add-stage][data-tpl]')].filter(b => b.dataset.tpl).map(b => JSON.parse(b.dataset.tpl).name) })`));
      log('5b how you work, proposed:', JSON.stringify(pr));
      if (!/How you work/.test(pr.step) || pr.defects.mode !== 'subtask' || pr.defects.issueType !== 'Rework' || pr.never.join() !== 'Done' || pr.seed !== 'npm run db:seed' || pr.cred !== 'repo-env' || !pr.suggestions.includes('Before merge')) throw new Error('the practices step did not propose what Jira and the repository show');
      await wait(700); await shot('5b-practices');
      await click('[data-s=add-stage][data-tpl]:not([data-tpl=""])'); await wait(150);
      await js(`(() => { const s = document.querySelector('[data-b="stages.0.onPass"]'); s.value = 'Ready for QA'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await wait(150);
      await click('[data-s=never][data-name="Tested"]'); await wait(100);
      await click('[data-s=env-from-files]'); await wait(100);
      const envs = await js(`JSON.stringify(studio.builder.environments)`);
      log('  added the suggested stage, Tested as never-touch, environments from env files:', envs);
      await click('[data-s=next]'); await wait(200);
      const blocked = await js(`studio.note`); log('  a pass move into a never-touch status is refused:', blocked);
      await click('[data-s=never][data-name="Tested"]'); await wait(100);
      await js(`(() => { const s = document.querySelector('[data-bc="practices.github.prComments"]'); s.checked = true; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await wait(150);
      await fill('[data-b="githubToken"]', 'gh-window-secret');
      await click('[data-s=next]'); await wait(300); log('6 review:', await js(`document.querySelector('.s-note').innerText.replace(/\\n/g, ' ').slice(0, 900)`)); await shot('6-review');
      if (!(await js(`/Before merge/.test(document.querySelector('.s-note').innerText) && /sub-task/.test(document.querySelector('.s-note').innerText)`))) throw new Error('the review does not list the stages and their writes');
      const warnOff = await js(`document.querySelectorAll('.s-warn').length`);
      await js(`(() => { studio.builder.perms.comment = true; renderStudio(); })()`); await wait(150);
      const warnAuto = await js(`[...document.querySelectorAll('.s-warn')].map((w) => w.innerText).join(' | ')`); await shot('6b-review-warning');
      await js(`(() => { studio.builder.perms.comment = false; renderStudio(); })()`); await wait(150);
      log('6b review warns about what goes without asking:', warnAuto.slice(0, 120), '| warnings when approving:', warnOff);
      if (!/Test Lab will post comments on tickets without your approval/.test(warnAuto)) throw new Error('the review does not warn about what goes without asking');
      if (/defect/i.test(warnAuto)) throw new Error(`the review warning uses the old word: ${warnAuto}`);
      if (warnOff !== 0) throw new Error('the review warns although nothing is risky');
      await click('[data-s=create]'); await until(`!studio.builder && studio.status && studio.status.tickets.length > 0`);
      log('7 board after creation:', await js(`JSON.stringify({ bar: document.querySelector('#status').innerText.replace(/\\n/g, ' ').slice(0, 110), tickets: [...document.querySelectorAll('.s-ticket')].map(b => b.querySelector('b').textContent) })`));
      await click('.s-ticket[data-key="SHOP-101"]'); await wait(400); await shot('7-board');
      { const will = await js(`document.querySelector('#studio [data-runrow] .will')?.innerText.replace(/\\s+/g, ' ').trim()`); log('2 will test:', will);
        if (!/^Will test: latest build · staging/.test(will ?? '')) throw new Error(`the ticket does not say what it will test: ${will}`); }
      { const first = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('#studio [data-runrow] .runctl button')].map((b) => ({ text: b.innerText.trim(), h: Math.round(b.getBoundingClientRect().height) })))`)); // the first run's button has words, so a newcomer finds it
        if (first.length !== 2 || first[0].text !== 'Run test' || first[1].text !== 'Remove from queue' || first[0].h < 28) throw new Error(`a queued ticket should have "Run test", then the way off the queue: ${JSON.stringify(first)}`); }
      // 3 the header: the wordmark, one status line, auto pick-up as the only global switch, ? and ⚙; no footer
      {
        const h = JSON.parse(await js(`(() => { const b = document.querySelector('#top .brand'); const lab = b?.querySelector('.lab'); const probe = (v) => { const d = document.createElement('span'); d.style.color = v; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; }; return JSON.stringify({ role: b?.getAttribute('role'), label: b?.getAttribute('aria-label'), text: b?.textContent.trim(), lab: lab?.textContent, labAccent: lab && getComputedStyle(lab).color === probe('var(--accent)'), testText: b && getComputedStyle(b).color === probe('var(--text)'), status: document.querySelectorAll('#top #status').length, statusText: document.querySelector('#top #status')?.textContent.replace(/\\s+/g, ' ').trim(), switches: [...document.querySelectorAll('#top [aria-pressed]')].map((x) => x.id), keys: !!document.querySelector('#keys'), help: document.querySelector('#top [aria-label="Shortcuts"]')?.title, gear: document.querySelector('#top [aria-label="Settings"]')?.getAttribute('aria-expanded') }); })()`));
        log('3 header:', JSON.stringify(h));
        if (h.role !== 'img' || h.label !== 'Test Lab' || h.text !== 'TESTLAB' || h.lab !== 'LAB' || !h.labAccent || !h.testText) throw new Error(`the wordmark is not TEST + LAB in the accent: ${JSON.stringify(h)}`);
        if (h.status !== 1 || !/^● ?Auto pick-up off\b/.test(h.statusText) || !/Jira (just now|\d|not checked|not reachable)/.test(h.statusText)) throw new Error(`the header has no single status line: ${JSON.stringify(h)}`);
        if (h.switches.join() !== 'autorun' || h.keys || !h.help || h.gear !== 'false') throw new Error(`the header's switches, help or settings are not as designed: ${JSON.stringify(h)}`);
        await selects('in the header and the board');
        // nothing paints over the header: along its lower edge every point belongs to #top
        const over = JSON.parse(await js(`(() => { const h = document.querySelector('#top').getBoundingClientRect(); const out = []; for (let x = 4; x < innerWidth; x += 12) for (const y of [h.bottom - 6, h.bottom - 2]) { const e = document.elementFromPoint(x, y); if (e && !e.closest('#top')) out.push(x + ',' + y + ' ' + e.tagName + (e.id ? '#' + e.id : '') + '.' + [...e.classList].join('.') + ' < ' + (e.parentElement?.className ?? '')); } return JSON.stringify([...new Set(out.map((o) => o.split(' ').slice(1).join(' ')))]); })()`));
        log('3 over the header:', JSON.stringify(over));
        if (over.length) throw new Error(`something paints over the header: ${JSON.stringify(over)}`);
        // ? opens the shortcuts (the button and the ? key)
        await click('#top [aria-label="Shortcuts"]'); const pop = await js(`document.querySelector('#help-pop:not([hidden])')?.innerText.replace(/\\s+/g, ' ') ?? null`);
        await click('#top [aria-label="Shortcuts"]'); const popGone = await js(`!document.querySelector('#help-pop:not([hidden])')`);
        await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true }))`); const byKey = await js(`!!document.querySelector('#help-pop:not([hidden])')`);
        await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); const escGone = await js(`!document.querySelector('#help-pop:not([hidden])') && studio.open`);
        log('3 shortcuts:', pop, '| toggles:', popGone, '| ? key:', byKey, '| esc closes it and stays on Projects:', escGone);
        if (!pop || !/find a ticket \//.test(pop) || !/Esc/.test(pop) || !popGone || !byKey || !escGone) throw new Error('the ? popover does not list the shortcuts or does not open and close');
        // ⚙ opens Settings and a second click returns to where you were
        await click('#top [aria-label="Settings"]'); await until(`sheet.mode === 'settings' && !!document.querySelector('#sheet [data-group=app]')`);
        const open = await js(`JSON.stringify({ exp: document.querySelector('#top [aria-label="Settings"]').getAttribute('aria-expanded'), app: document.querySelector('#sheet [data-group=app]').innerText.replace(/\\s+/g, ' ').slice(0, 200), update: document.querySelector('#sheet [data-group=app] [aria-pressed]')?.getAttribute('aria-pressed') ?? null })`);
        await shot('3-settings-app');
        await click('#top [aria-label="Settings"]'); await wait(200);
        const back = await js(`JSON.stringify({ exp: document.querySelector('#top [aria-label="Settings"]').getAttribute('aria-expanded'), sheet: !!sheet.mode, studio: studio.open, sel: studio.sel })`);
        log('3 settings by ⚙:', open, '| ⚙ again:', back);
        if (!/"exp":"true"/.test(open) || !/Version \d+\.\d+\.\d+/.test(open) || !/Achilles/.test(open) || !/"update":"(true|false)"/.test(open) || back !== JSON.stringify({ exp: 'false', sheet: false, studio: true, sel: 'SHOP-101' })) throw new Error(`⚙ does not toggle Settings, or Settings lacks the version and auto-update: ${open} ${back}`);
      }
      await click('[data-s=run]'); await until(`(async () => { await loadStatus(); return /^Approve /.test(studio.status.active?.waiting ?? ''); })()`, 15000); await js(`renderStudio()`); await wait(300);
      // 8g run controls: a running ticket shows pause and a red stop, icons only, and no play
      await controls(['Pause', 'Stop'], 'on a running ticket');
      { const red = await js(`(() => { const d = document.createElement('span'); d.style.color = 'var(--red)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; })()`); // the theme's red: light and dark differ
        const stop = await js(`getComputedStyle(document.querySelector('#studio [data-runrow] [aria-label="Stop"]')).color`); log('8g stop colour:', stop, '| theme red:', red);
        if (stop !== red) throw new Error(`stop is not red: ${stop}`); }
      // 12 the header's Loop is a page beside the ticket list (the prototype's): the env name with "change", every lane with
      // its hint, count and keys, one "this week" line; no old board bar, search or folder path. Keys open the ticket page
      // in Projects, with its own run controls (8i moved there)
      {
        await js(`document.querySelector('#top .navtab[data-act=loop]').click()`); await wait(500);
        const loop = JSON.parse(await js(`JSON.stringify({ open: studio.open, view: studio.view, list: !!document.querySelector('#studio .s-list'), page: !!document.querySelector('#studio .s-loop'), head: document.querySelector('#studio .s-loop h2')?.textContent, intro: document.querySelector('#studio .s-loop .intro')?.innerText.replace(/\\s+/g, ' ') ?? '', change: !!document.querySelector('#studio .s-loop [data-s=env-change]'), lanes: [...document.querySelectorAll('#studio .s-loop .loop-row')].map((l) => [l.dataset.lane, l.querySelector('.ln')?.textContent, l.querySelector('.lh')?.textContent ?? '', Number(l.querySelector('.lc')?.textContent)]), week: document.querySelector('#studio .s-loop .week')?.innerText ?? '', keys: [...document.querySelectorAll('#studio .s-loop [data-open-key]')].map((a) => a.dataset.openKey), inputs: document.querySelectorAll('#studio .s-loop input, #studio .s-loop select, #studio .s-loop textarea').length, oldBar: !!document.querySelector('#boardbar')?.offsetParent, text: document.body.innerText, nav: document.querySelector('#top .navtab[data-act=loop]').classList.contains('on') })`));
        const model = JSON.parse(await js(`JSON.stringify(state.model.lanes.map((l) => [l.id, l.name, l.hint ?? '']))`));
        await shot('12-loop-view');
        const bad = { notPage: !loop.open || loop.view !== 'loop' || !loop.list || !loop.page || loop.head !== 'Loop' || !loop.nav, intro: !/lanes named after the project's test environment/.test(loop.intro) || !loop.change, lanes: JSON.stringify(loop.lanes.map((l) => l.slice(0, 3))) !== JSON.stringify(model), week: !/^THIS WEEK/i.test(loop.week) || !/tickets tested/.test(loop.week), keys: !loop.keys.includes('SHOP-101'), old: loop.oldBar || loop.inputs || /never poll|search ticket, title, run|titles from disk|folders ·/.test(loop.text) };
        if (Object.values(bad).some(Boolean)) throw new Error(`the Loop is not the approved page: ${JSON.stringify(bad)} ${JSON.stringify({ ...loop, text: undefined })} vs ${JSON.stringify(model)}`);
        // 5 (live: the old board was still built off-screen) the retired board is not in the page at all
        const old = JSON.parse(await js(`JSON.stringify(['#main', '#boardbar', '#side', '#search', '.lanes-v'].filter((x) => document.querySelector(x)))`));
        log('5 retired board in the page:', old.join(', ') || 'none'); if (old.length) throw new Error(`the retired board is still in the page: ${old}`);
        // 12b at 1100px beside the list: nothing in the Loop page is cut or runs past its pane, the lane names on one line
        { const [w0, h0] = win.getContentSize(); win.setContentSize(1100, 900);
          await until(`window.innerWidth === 1100`); await js(`window.dispatchEvent(new Event('resize'))`); await wait(200);
          const n = JSON.parse(await js(`JSON.stringify((() => { const p = document.querySelector('#studio .s-loop'); const pane = p.parentElement.getBoundingClientRect();
            const wide = [...p.querySelectorAll('*')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().right > pane.right + 1).map((e) => e.className + ' ' + e.textContent.trim().slice(0, 30));
            const cut = [...p.querySelectorAll('button, .ln, .lh, h2')].filter((e) => e.checkVisibility() && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim().slice(0, 30));
            const wraps = [...p.querySelectorAll('.loop-row .ln')].filter((e) => e.getBoundingClientRect().height > parseFloat(getComputedStyle(e).lineHeight) * 1.5).map((e) => e.textContent.trim());
            return { wide: wide.slice(0, 5), cut, wraps }; })())`));
          log('12b Loop at 1100:', JSON.stringify(n)); await shot('12b-loop-1100');
          win.setContentSize(w0, h0); await until(`window.innerWidth === ${w0}`); await js(`window.dispatchEvent(new Event('resize'))`);
          if (n.wide.length || n.cut.length || n.wraps.length) throw new Error(`the Loop page at 1100 is cut or wraps: ${JSON.stringify(n)}`); }
        // a key opens the ticket page (Projects, that ticket, its own controls)
        await click('#studio .s-loop [data-open-key="SHOP-101"]');
        await until(`studio.view !== 'loop' && studio.sel === 'SHOP-101'`, 8000); await wait(300);
        const ctl = await js(`JSON.stringify([...document.querySelectorAll('#studio [data-runrow] .runctl button')].map((b) => b.getAttribute('aria-label')))`);
        const nav = await js(`document.querySelector('#top .navtab[data-act=studio]').classList.contains('on')`);
        log('12 key opens:', await js(`studio.sel`), '| its controls:', ctl, '| Projects tab on:', nav);
        if (ctl !== JSON.stringify(['Pause', 'Stop']) || !nav) throw new Error(`the Loop's keys do not open the ticket page with its controls: ${JSON.stringify({ ctl, nav })}`);
      }
      await vocab('a run asking permission', [/needs you/i]);
      // 1w its session works after all and waits its turn: nothing on the ticket says that it went wrong; and one behind a run that was cut off says so
      { const x = JSON.parse(await js(`(() => { const was = studio.events; try { const t = { key: 'SHOP-101', state: 'failed', comesBack: true, error: 'The session of SHOP-101 works after all.', runs: [{ id: 'a', job: 'b', sessionId: 'c' }] }; studio.events = [{ kind: 'say', text: 'Reading the change' }, { kind: 'error', text: 'The session ended before it wrote a verdict.' }]; return JSON.stringify({ pin: pinHtml(t, null), steps: stepsHtml2(t, false, false), plain: stepsHtml2({ ...t, comesBack: false }, false, false), label: stateLabel(t), mark: overviewMark(t, null), says: queuedSays({ key: 'SHOP-104', state: 'queued', asked: true, pressed: true, place: 2, behind: ['SHOP-101'] }) }); } finally { studio.events = was; } })()`));
        log('1w waits its turn:', x.label, '|', x.says); if (/finish|ended early|went wrong|Continue|Start over/.test(x.pin + x.steps) || !/works after all/.test(x.pin) || !/finish/.test(x.plain) || x.label !== 'waits its turn' || x.mark) throw new Error(`a run that goes on reads as one that failed: ${JSON.stringify(x)}`);
        if (!/It is 2nd in the queue\. SHOP-101 was cut off and goes first if it can go on by then\./.test(x.says)) throw new Error(`the run before it is not named: ${x.says}`); }
      { const labels = await js(`JSON.stringify(STATE_LABEL)`); log('1v state names:', labels); const L = JSON.parse(labels); if (L['needs-you'] !== 'needs you' || L.failed !== "didn't finish" || L.interrupted !== "didn't finish" || L['awaiting-approval'] !== 'ready to post') throw new Error(`state names are not the one vocabulary: ${labels}`); }
      {
        await js(`(() => { studio.sel = 'SHOP-101'; renderStudio(); })()`); // 8i borrowed the selection
        const pg = await page(); log('4 ticket page asking permission:', JSON.stringify(pg));
        tabsOk(pg, 'overview', 'while the run asks');
        if (pg.names.overview !== 'Overview, needs your answer' || pg.pins !== 1 || pg.pinKind !== 'question' || !/The run needs you/.test(pg.pin) || !/Approve Bash: /.test(pg.pin) || !/Open its session/.test(pg.pin) || !pg.runrow) throw new Error(`Overview does not hold the question as its one card: ${JSON.stringify(pg)}`);
        const row = await js(`document.querySelector('#studio .s-ticket[data-key="SHOP-101"]').innerText.replace(/\\s+/g, ' ')`);
        log('4 list row:', row);
        if (!/Approve Bash: npm run seed/.test(row) || /needs you|Open its session/i.test(row) || await js(`document.querySelectorAll('#studio .s-ticket[data-key="SHOP-101"] .why').length`) !== 1) throw new Error(`the list row does not say, once, what the run asks: ${row}`); // its reason on the row instead of a badge that repeats the group
        // keyboard: arrows, End, Home on the tablist; 1–6 anywhere on the page
        await js(`document.querySelector('#studio [role=tab][data-tab=overview]').focus()`);
        await key('ArrowRight'); await key('ArrowRight'); const a = await page();
        await key('End'); const b = await page(); await key('ArrowRight'); const wrap = await page();
        await key('Home'); const c = await page(); await key('ArrowLeft'); const back = await page();
        await js(`document.activeElement.blur()`); await key('5'); const five = await page(); await key('1'); const one = await page();
        const got = [a, b, wrap, c, back, five, one].map((x) => `${x.selected}/${x.focused}`).join(' ');
        log('4 keys (→→ End → Home ← 5 1):', got);
        if (got !== 'scenarios/scenarios docs/docs overview/overview overview/overview docs/docs bugs/null overview/null') throw new Error(`the tablist does not follow the keys: ${got}`);
        tabsOk(one, 'overview', 'after the keys');
      }
      log('8 run asks permission:', await js(`document.querySelector('.s-req').innerText.replace(/\\n/g, ' ').slice(0, 130)`)); await shot('8-permission');
      // 8b the QA LOOP panel reports the project's run waiting for the person, not "loop not running"
      const lh = await js(`window.lab.loopStatus().then((h) => JSON.stringify({ status: h.status, key: h.product?.key, q: h.questions?.[0]?.question }))`);
      log('8b loop panel:', lh);
      if (!/"status":"needs-you","key":"SHOP-101"/.test(lh)) throw new Error(`the loop panel does not report the waiting project run: ${lh}`);
      // 8c the header's status line counts the ticket that needs you, and its link leads to it
      const banner = await js(`(async () => { await loadStatus(); renderStatus(); studio.sel = null; renderStudio(); const a = document.querySelector('#status [data-act=needs]'); const t = document.querySelector('#status').textContent.replace(/\\s+/g, ' '); a?.click(); await new Promise((r) => setTimeout(r, 600)); return JSON.stringify({ t, link: a?.textContent, sel: studio.sel }); })()`);
      log('8c status line:', banner);
      if (!/"link":"1 needs you"/.test(banner) || !/"sel":"SHOP-101"/.test(banner)) throw new Error(`the status line does not lead to the ticket that needs you: ${banner}`);
      // 8d the sprint chip and the search box list tickets from Jira (the search box itself: tests/window/search.js)
      await click('[data-s=filter][data-i=sprint]'); await until(`studio.filterResult && studio.filterResult.ok`);
      const sprint = await js(`JSON.stringify({ head: document.querySelector('.s-list .s-group.jira')?.innerText, rows: document.querySelectorAll('.s-list .jrow, .s-list .jknown').length })`);
      await click('[data-s=filter][data-i=""]'); await wait(150);
      await js(`(() => { const i = document.querySelector('#s-find'); i.value = '102'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#s-find').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
      await until(`studio.jira && studio.jira !== 'asking' && studio.jira.ok`);
      const found = await js(`JSON.stringify(studio.jira.tickets.map((t) => t.key).filter((k) => k === 'SHOP-102'))`);
      await js(`(() => { const i = document.querySelector('#s-find'); i.value = '9453'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#s-find').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
      await until(`studio.jira && studio.jira !== 'asking' && studio.jira.ok && /9453/.test(studio.jira.name)`);
      const missing = await js(`document.querySelector('.s-list').innerText.replace(/\\n/g, ' ').slice(0, 260)`);
      log('8d search for a missing number:', missing);
      if (!/SHOP-9453 does not exist/.test(missing)) throw new Error(`a missing ticket is not explained: ${missing}`);
      await shot('8d-search');
      // the box stays open and readable in a narrow list
      const fit = await js(`(async () => { const l = document.querySelector('.s-list'); l.style.width = '300px'; l.style.flex = '0 0 300px'; await new Promise((r) => setTimeout(r, 80)); const i = document.querySelector('#s-find'); const w = Math.round(i.getBoundingClientRect().width); const c = getComputedStyle(i).color; l.style.width = ''; l.style.flex = ''; return JSON.stringify({ w, c }); })()`);
      await js(`(() => { studio.q = ''; studio.jira = null; renderStudio(); })()`);
      log('8d narrow search box:', fit);
      if (!(JSON.parse(fit).w >= 200) || /rgba\(0, 0, 0, 0\)/.test(JSON.parse(fit).c)) throw new Error(`the search box is not open and readable in a narrow list: ${fit}`);
      log('8d sprint chip:', sprint, '| search "102":', found);
      if (!/SPRINT/.test(sprint) || found !== '["SHOP-102"]') throw new Error(`sprint or search did not list tickets: ${sprint} ${found}`);
      // 8d no coordinator session: no console and no pill (step 10). The project's run is followed in its ticket's
      // Activity and told things in its own session, so nothing here offers the old run console
      const conTab = await js(`(async () => { const opened = await openChat(); return JSON.stringify({ button: !!document.querySelector('#top [data-act=console]'), pill: !document.querySelector('#health')?.hidden, opened, open: chat.open, drawer: !document.querySelector('#chat').hidden, runLog: !!document.querySelector('#run-con-log') }); })()`);
      log('8d without a coordinator session:', conTab);
      if (conTab !== JSON.stringify({ button: false, pill: false, opened: false, open: false, drawer: false, runLog: false })) throw new Error(`a console or pill shows without a coordinator session: ${conTab}`);
      // 8h the ticket's own Activity tab shows that ticket's project run (the agent's messages and its Achilles delegation)
      const actTab = await js(`(async () => { await openTicket('SHOP-101'); document.querySelector('#detail .tabs [data-tab=activity]').click(); await new Promise((r) => setTimeout(r, 1500)); const el = document.querySelector('#t-actlog'); const txt = el?.innerText ?? ''; return JSON.stringify({ tabs: [...document.querySelectorAll('#detail .tabs [data-tab]')].map((b) => b.dataset.tab).join(','), head: document.querySelector('.t-act > .faint')?.innerText, runs: document.querySelectorAll('.t-act [data-tc=run]').length, delegated: /delegated/i.test(txt), waiting: /asked you/.test(txt) }); })()`);
      await js(`(() => { studio.open = false; renderStudio(); })()`); await wait(300); await shot('8h-ticket-activity');
      await js(`(() => { studio.open = true; renderStudio(); })()`);
      log('8h ticket activity follows its run:', actTab);
      if (/assistant/.test(actTab) || !/activity"/.test(actTab) || !/SHOP · the runs of SHOP-101/.test(actTab) || !/"runs":1/.test(actTab) || !/"delegated":true/.test(actTab)) throw new Error(`the ticket's activity tab does not follow its run: ${actTab}`);
      // 8s the ticket's scenarios tab shows each scenario's steps in plain language: the steps recorded with the test, or
      // (for a test written before they were) the steps read from its captions, labelled as derived
      const scnTab = await js(`(async () => { await closeDetail(); studio.view = 'tickets'; studio.sel = 'SHOP-101'; await loadStatus(); renderStudio(); document.querySelector('#studio #s-tab-scenarios').click(); for (let i = 0; i < 40 && !document.querySelector('#studio #s-panel details.scn'); i++) await new Promise((r) => setTimeout(r, 200)); for (const sm of document.querySelectorAll('#studio #s-panel details.scn:not([open]) > summary')) sm.click(); await new Promise((r) => setTimeout(r, 800)); return JSON.stringify([...document.querySelectorAll('#studio #s-panel details.scn')].map((d) => { const kv = [...d.querySelectorAll('.kv dt')].map((dt) => [dt.innerText, dt.nextElementSibling?.innerText ?? '']); const get = (k) => (kv.find(([n]) => n === k) ?? [])[1] ?? ''; return { id: d.querySelector('summary b')?.innerText, steps: [...d.querySelectorAll('.scn-steps li')].map((li) => li.innerText), derived: /Derived from the step captions/.test(d.innerText), notRecorded: /Steps not recorded/.test(d.innerText), expected: get('expected'), spec: !!d.querySelector('[data-view-path]') }; })); })()`);
      await shot('8s-ticket-scenarios'); await js(`(() => { studio.pane = 'overview'; renderStudio(); })()`);
      log('8s scenarios tab shows each scenario\'s steps:', scnTab);
      const scn = JSON.parse(scnTab); const by = Object.fromEntries(scn.map((x) => [x.id, x]));
      if (JSON.stringify(by['TCSH-000101']?.steps) !== JSON.stringify(['Add one item to the basket and apply the code "SAVE10"', 'Open checkout']) || by['TCSH-000101'].derived || by['TCSH-000101'].expected !== 'The total is the subtotal minus the discount plus the delivery fee' || !by['TCSH-000101'].spec) throw new Error(`recorded steps are not shown: ${scnTab}`);
      if (JSON.stringify(by['TCSH-000102']?.steps) !== JSON.stringify(['Open the basket', 'Remove the code']) || !by['TCSH-000102'].derived || !/Expected result not recorded/.test(by['TCSH-000102'].expected)) throw new Error(`steps derived from captions are not shown and labelled: ${scnTab}`);
      if (!by['TCSH-000103']?.notRecorded || by['TCSH-000103'].steps.length) throw new Error(`a scenario with no steps does not say so: ${scnTab}`);
      await js(`closeDetail()`);
      // 8j there is no assistant between the person and the run: Activity has no box of its own, it points at the run's
      // session (successor of the assistant's "send to the running agent" and of the say box)
      const actLink = await js(`(async () => { document.querySelector('#studio [data-s=pane][data-pane=activity]').click(); await new Promise((r) => setTimeout(r, 500)); const el = document.querySelector('#studio .s-say'); const r = { text: el?.innerText.replace(/\\s+/g, ' ').trim() ?? null, link: !!el?.querySelector('[data-s=open-session]'), box: !!document.querySelector('#studio #s-say, #studio #ticket-in, #studio .t-chat'), tab: !!document.querySelector('#studio [data-pane=assistant], #studio #s-tab-assistant') }; studio.pane = 'overview'; renderStudio(); return JSON.stringify(r); })()`);
      log('8j Activity points at the session:', actLink);
      if (actLink !== JSON.stringify({ text: 'To tell it something, or to answer it: open its session ›', link: true, box: false, tab: false })) throw new Error(`Activity does not point at the run's session, or an assistant is still there: ${actLink}`);
      // 8n the permission is answered in the run's own session (successor of the allow / deny card and of answering
      // several questions on a card): the card opens the session's terminal on the Sessions page, laid over its slot;
      // the page says whose keyboard it is and that secrets may show; a key typed there reaches the session, which
      // goes on to its question
      {
        const a = await answerInSession('8n-session-permission');
        log('8n the waiting run, answered in its session:', JSON.stringify(a));
        if (!/The run needs you/.test(a.card ?? '') || a.tab !== 'sessions' || a.badge !== '1' || a.state !== 'needs-you' || !/needs you · Approve Bash: /.test(a.meta ?? '') || !a.over || a.buttons.join('|') !== '← sessions|Stop|Open ticket') throw new Error(`the session page is not as designed: ${JSON.stringify(a)}`);
        if (!/approve Bash: /.test(a.screen) || !/tester session/.test(a.screen)) throw new Error(`the terminal does not show the session's own screen: ${a.screen}`);
        if (!a.hints.some((h) => /What you type goes to this session as you/.test(h)) || !a.hints.some((h) => /Terminal output is live; secrets a command prints may show here/.test(h))) throw new Error(`the page does not say whose keyboard it is, or that secrets may show: ${JSON.stringify(a.hints)}`);
        await until(`(async () => { await loadStatus(); return /Which environment/.test(studio.status.active?.waiting ?? ''); })()`, 15000);
        // the list: the session first, with what it waits for; j / k and Enter work; Esc leaves an open session only
        // when the terminal does not have the keyboard
        await click('#studio [data-s=sessions-back]'); await wait(400);
        await until(`/Which environment/.test(document.querySelector('#studio .ss-row[data-s=session-open]')?.innerText ?? '')`, 6000).catch(() => {}); // (the list is read again a moment after the run asked something new)
        const list = JSON.parse(await js(`JSON.stringify({ rows: [...document.querySelectorAll('#studio .ss-row[data-s=session-open]')].map((r) => [r.dataset.state, r.querySelector('.k').textContent, r.querySelector('.w').innerText.replace(/\\s+/g, ' ')]), coordinator: document.querySelector('#studio .ss-co')?.innerText.replace(/\\s+/g, ' ') ?? null, term: !document.querySelector('#session-console').hidden, head: document.querySelector('#studio .ss-head')?.innerText.replace(/\\s+/g, ' ') })`));
        await shot('8n-sessions-list');
        log('8n the Sessions list:', JSON.stringify(list));
        if (list.rows.length !== 1 || list.rows[0][0] !== 'needs-you' || list.rows[0][1] !== 'SHOP-101' || !/needs you.*Which environment/.test(list.rows[0][2]) || list.term || !/The coordinator is not running/.test(list.coordinator ?? '') || !/Each ticket is tested in a Claude Code session of its own/.test(list.head ?? '')) throw new Error(`the Sessions list is not as designed: ${JSON.stringify(list)}`);
        { const tiny = await small('#studio'); if (tiny.length) throw new Error(`controls under 28px on the Sessions list: ${tiny.join(', ')}`); }
        await js(`document.activeElement?.blur?.()`); await key('Enter'); await until(`!!ss.open && sterm.attached`, 10000);
        await js(`document.activeElement?.blur?.(); document.body.focus()`); await key('Escape'); await wait(300);
        const esc = await js(`JSON.stringify({ open: ss.open, view: studio.view, term: !document.querySelector('#session-console').hidden })`);
        if (esc !== JSON.stringify({ open: null, view: 'sessions', term: false })) throw new Error(`Enter does not open the selected session, or Esc does not go back to the list: ${esc}`);
        await js(`(async () => { studio.view = 'tickets'; studio.sel = 'SHOP-101'; studio.pane = 'overview'; await loadStatus(); renderStudio(); renderSwitcher(); })()`); await wait(300);
        const gone = await js(`JSON.stringify({ term: !document.querySelector('#session-console').hidden, tab: document.querySelector('#top .navtab.on')?.dataset.act })`);
        if (gone !== JSON.stringify({ term: false, tab: 'studio' })) throw new Error(`the terminal stays over another page: ${gone}`);
      }
      log('  then a question:', await js(`document.querySelector('#studio .s-req').innerText.replace(/\\n/g, ' ').slice(0, 130)`));
      { const pg = await page(); log('4 the question is the one card:', pg.pins, pg.pinKind, pg.pin?.slice(0, 90)); if (pg.pins !== 1 || pg.pinKind !== 'question' || !/Which environment/.test(pg.pin) || pg.names.overview !== 'Overview, needs your answer') throw new Error(`the question is not Overview's one card: ${JSON.stringify(pg)}`); }
      // 8p an activity log keeps its place through a redraw: at the end it follows the newest line; scrolled up it stays put
      const scroll = await js(`(async () => {
        studio.pane = 'activity'; studio.showTools = true;
        for (let i = 0; i < 120; i++) studio.events.push({ kind: 'say', agent: 'orchestrator', text: 'filler line ' + i, at: new Date().toISOString() });
        renderStudio();
        const log = () => document.querySelector('#studio .s-log');
        const scrollable = log().scrollHeight > log().clientHeight + 100;
        log().scrollTop = 40; renderStudio();
        const keptUp = log().scrollTop;
        log().scrollTop = log().scrollHeight; renderStudio();
        const followsEnd = log().scrollHeight - log().scrollTop - log().clientHeight < 80;
        studio.events.splice(-120); renderStudio();
        return JSON.stringify({ scrollable, keptUp, followsEnd });
      })()`);
      log('8p log scroll through a redraw:', scroll);
      if (scroll !== JSON.stringify({ scrollable: true, keptUp: 40, followsEnd: true })) throw new Error(`an activity log jumps on redraw: ${scroll}`);
      // 8r the wheel, as the trackpad sends it, on a window that is not focused (the harness window never is): a small
      // scroll up moves the log and a redraw (a live run redraws every few hundred ms) does not snap it back to the end.
      // It runs 5 times (TEST_LAB_REPEAT_8R=n for n): smooth scrolling once made it fail about 2 runs in 3; every run must pass.
      const reps8r = Math.max(1, Number(process.env.TEST_LAB_REPEAT_8R) || 5); const bad8r = [];
      for (let rep = 0; rep < reps8r; rep++) {
        const at = JSON.parse(await js(`(() => { const l = document.querySelector('#studio .s-log'); l.scrollTop = l.scrollHeight; const r = l.getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), top: l.scrollTop }); })()`));
        const focused = win.isFocused();
        for (let i = 0; i < 3; i++) { win.webContents.sendInputEvent({ type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: 10, canScroll: true }); await wait(80); }
        await wait(300);
        const moved = await js(`document.querySelector('#studio .s-log').scrollTop`);
        await js(`renderStudio()`); await wait(150);
        const kept = await js(`document.querySelector('#studio .s-log').scrollTop`);
        await js(`(() => { const l = document.querySelector('#studio .s-log'); l.scrollTop = l.scrollHeight; l.dispatchEvent(new Event('scroll')); })()`); await wait(100);
        await js(`(() => { studio.events.push({ kind: 'say', agent: 'orchestrator', text: 'one more line', at: new Date().toISOString() }); renderStudio(); const l = document.querySelector('#studio .s-log'); return null; })()`);
        const follows = await js(`(() => { const l = document.querySelector('#studio .s-log'); return l.scrollHeight - l.scrollTop - l.clientHeight < 4; })()`);
        const res = { focused, wheelMoved: moved < at.top, small: at.top - moved < 80, keptAfterRedraw: Math.abs(kept - moved) < 2, followsAgainAtEnd: follows };
        log('8r wheel on an unfocused window, then a redraw:', JSON.stringify(res));
        if (JSON.stringify(res) !== JSON.stringify({ focused: false, wheelMoved: true, small: true, keptAfterRedraw: true, followsAgainAtEnd: true })) bad8r.push(`${JSON.stringify(res)} (top ${at.top} -> ${moved} -> ${kept})`);
      }
      log(`8r ${reps8r} run(s), ${bad8r.length} failed`);
      if (bad8r.length) throw new Error(`a small wheel scroll is undone by a redraw in ${bad8r.length} of ${reps8r} runs: ${bad8r.join(' | ')}`);
      await js(`(() => { studio.showTools = false; renderStudio(); })()`);
      // 8m the same question on the board's ticket page, with the same way to its session: never reachable from one view only
      const boardAsk = await js(`(async () => { const was = state.ticket; state.ticket = 'SHOP-101'; await refreshRunCtl('SHOP-101'); const h = askHtml(); state.ticket = was; state.runCtl = null; return JSON.stringify({ waiting: h.includes('The run needs you'), words: /Which environment/.test(h), button: /data-act="open-session"/.test(h) }); })()`);
      log('8m board shows the question:', boardAsk);
      if (boardAsk !== JSON.stringify({ waiting: true, words: true, button: true })) throw new Error(`the board ticket page does not show the run's question: ${boardAsk}`);
      await js(`(() => { studio.pane = 'overview'; renderStudio(); })()`);
      { const a = await answerInSession('8m-session-question'); if (!/answer: Which environment/.test(a.screen) || a.state !== 'needs-you') throw new Error(`the session does not show its question: ${JSON.stringify(a)}`); }
      // the run writes its verdict; Test Lab reads it, stops the session and the terminal goes: what it did last shows
      await until(`(async () => { await loadStatus(); return studio.status.tickets.find((t) => t.key === 'SHOP-101').state === 'awaiting-approval'; })()`, 20000);
      {
        const done = JSON.parse(await until(`(() => { const st = document.querySelector('#studio [data-ss-state]')?.dataset.ssState; return st === 'finished' && document.querySelector('#studio .ss-steps, #studio .ss-off .dim') ? JSON.stringify({ state: st, term: !document.querySelector('#session-console').hidden, off: document.querySelector('#studio .ss-off')?.innerText.replace(/\\s+/g, ' ').slice(0, 400), button: document.querySelector('#studio [data-s=session-continue]')?.textContent, title: document.querySelector('#studio [data-s=session-continue]')?.title, badge: document.querySelector('#top .navtab[data-act=sessions]').dataset.n }) : null; })()`, 15000));
        await wait(600); await shot('8m-session-finished');
        log('8m the session after its verdict:', JSON.stringify(done));
        if (done.term || done.button !== 'Continue to talk to it' || !/Its verdict was read and Test Lab stopped it|its verdict was read and Test Lab stopped it/.test(done.off) || !/the ticket's draft stays as it is unless you ask it for a new verdict/.test(done.title) || !/uses your Claude plan or API key/.test(done.off) || done.badge !== '') throw new Error(`a finished session does not say what happened and what continuing does: ${JSON.stringify(done)}`);
      }
      await js(`(async () => { studio.view = 'tickets'; studio.sel = 'SHOP-101'; studio.pane = 'overview'; await loadStatus(); renderStudio(); renderSwitcher(); })()`);
      await until(`!!document.querySelector('[data-draft]')`); await wait(300);
      { const pg = await page(); log('4 after answering, the draft is the one card:', pg.pins, pg.pinKind, JSON.stringify(pg.names)); tabsOk(pg, 'overview', 'with a draft'); if (pg.pins !== 1 || pg.pinKind !== 'draft' || pg.names.overview !== 'Overview, ready to post') throw new Error(`the draft did not replace the question as Overview's one card: ${JSON.stringify(pg)}`); }
      log('9 draft waits:', await js(`document.querySelector('.s-draft').innerText.replace(/\\n/g, ' ').slice(0, 170)`), '| Jira writes so far:', JSON.stringify(await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()));
      await shot('9-draft'); await vocab('a draft ready to post', [/ready to post/i, /\bpost/i]);
      // 9a the same for the draft: a re-render while editing in the middle keeps the cursor there
      await js(`document.querySelector('.s-edit:not([open]) > summary')?.click()`); await wait(150);
      const draftCaret = await js(`(() => { const t = document.querySelector('[data-draft]'); t.focus(); const was = t.value; t.setSelectionRange(5, 5); renderStudio(); const n = document.querySelector('[data-draft]'); return JSON.stringify({ at: n.selectionStart, focused: document.activeElement === n, same: n.value === was }); })()`);
      log('9a draft cursor through a re-render:', draftCaret);
      if (draftCaret !== JSON.stringify({ at: 5, focused: true, same: true })) throw new Error(`a re-render moves the cursor in the draft: ${draftCaret}`);
      // 2 a finished ticket offers Run again; with a draft waiting it asks first, and "Keep the draft" changes nothing
      await controls(['Run again'], 'with a draft ready to post');
      { const sha0 = await js(`studio.status.tickets.find((t) => t.key === 'SHOP-101').draft.sha`);
        await click('#studio [data-runrow] [aria-label="Run again"]'); await until(`!!document.querySelector('#overlay [role=dialog]')`);
        const dlg = await js(`JSON.stringify({ text: document.querySelector('#overlay [role=dialog]').innerText.replace(/\\s+/g, ' ').slice(0, 600), buttons: [...document.querySelectorAll('#overlay [role=dialog] button')].map((b) => b.textContent.trim()) })`);
        await shot('2-run-again-confirm');
        await click('#overlay [data-dlg=keep]'); await wait(300);
        const after = await js(`(async () => { await loadStatus(); const t = studio.status.tickets.find((t) => t.key === 'SHOP-101'); return JSON.stringify({ state: t.state, same: t.draft.sha === ${JSON.stringify(sha0)}, open: !!document.querySelector('#overlay [role=dialog]') }); })()`);
        log('2 run again with a draft waiting:', dlg, '| keep the draft:', after);
        if (!/Keep the draft/.test(dlg) || !/Set aside and run again/.test(dlg) || !/kept with the ticket and can be brought back/.test(dlg) || /discard/i.test(dlg) || !/Nothing reaches Jira until you approve that draft/.test(dlg) || after !== JSON.stringify({ state: 'awaiting-approval', same: true, open: false })) throw new Error(`run again does not confirm, or keeping the draft changed it: ${dlg} ${after}`); }
      await js(`(() => { const t = document.querySelector('[data-draft]'); t.value = t.value + '\\n\\n- Checked by a person before posting.'; })()`);
      // 9b the same verdict on the board's ticket page, with the way to approve it
      const boardVerdict = await js(`(async () => { const was = state.ticket; state.ticket = 'SHOP-101'; await refreshRunCtl('SHOP-101'); const h = verdictHtml(); state.ticket = was; state.runCtl = null; return JSON.stringify({ verdict: /VERDICT/.test(h) && /Passed/.test(h), waits: /nothing is posted yet/.test(h), open: /data-act="open-project"/.test(h) }); })()`);
      log('9b board shows the verdict:', boardVerdict);
      if (boardVerdict !== JSON.stringify({ verdict: true, waits: true, open: true })) throw new Error(`the board ticket page does not show the verdict: ${boardVerdict}`);
      // 9c the verdict panel's layout on the ticket page, each verdict at the narrowest and a wide window: the badge
      // stays on one line beside VERDICT, the sentence wraps in the width left, and the panel stays short
      await js(`(() => { studio.open = false; renderStudio(); })()`); await wait(200);
      const layout = [];
      for (const w of [900, 1750]) {
        win.setSize(w, 940); await wait(300);
        layout.push(JSON.parse(await js(`(async () => {
          await openTicket('SHOP-101'); await refreshRunCtl('SHOP-101');
          const base = state.runCtl; const el = document.querySelector('#d-verdict'); if (!base?.t?.draft || !el) return JSON.stringify([{ w: ${w}, missing: true }]);
          const summary = 'On PR #40217 (build 1720033441, Pixel 7, UK staging) the legacy WalletPay/OldPay code is gone and the new flow works end to end; one test is flaky and the branch is behind main, so a rebase is needed before merge.';
          const out = [];
          for (const v of ['pass', 'fail', 'blocked']) {
            state.runCtl = { ...base, t: { ...base.t, draft: { ...base.t.draft, verdict: v, summary } } };
            el.innerHTML = verdictHtml();
            const panel = el.querySelector('.s-draft.verdict'); const badge = panel.querySelector('b + .g'); const label = panel.querySelector('b');
            const lh = parseFloat(getComputedStyle(panel).lineHeight) || parseFloat(getComputedStyle(panel).fontSize) * 1.5;
            const b = badge.getBoundingClientRect(); const l = label.getBoundingClientRect(); const p = panel.getBoundingClientRect();
            out.push({ w: ${w}, v, text: badge.textContent, oneLine: b.height <= lh * 1.3 && badge.scrollWidth <= Math.ceil(b.width) + 1, besideLabel: Math.abs(b.top - l.top) < lh / 2, panel: Math.round(p.height), lh: Math.round(lh) });
          }
          state.runCtl = base; el.innerHTML = verdictHtml();
          return JSON.stringify(out);
        })()`)));
        await shot(`9c-verdict-${w}`);
      }
      win.setSize(1480, 940); await wait(200);
      await js(`(() => { state.runCtl = null; closeDetail(); studio.open = true; renderStudio(); })()`); await wait(200); // the board's ticket panel closed again
      const rows = layout.flat();
      log('9c verdict panel layout:', JSON.stringify(rows));
      // the panel holds: VERDICT, badge and sentence (a few lines), the waiting line, the disclosure, the button
      const bad = rows.filter((r) => r.missing || !r.oneLine || !r.besideLabel || r.panel > r.lh * (r.w < 1200 ? 14 : 10));
      if (bad.length) throw new Error(`the verdict badge wraps or the panel is too tall: ${JSON.stringify(bad)}`);
      // 5 the counted button and the confirm that lists every write
      { // a comment with bugs: the bugs are listed first and the comment says it names their keys, in the confirm and the draft
        const c = await js(`(() => { const d = { text: 'Failed.', defects: [{ summary: 'B1 total' }, { summary: 'B2 badge' }], sha: 'abcdef0123456789', verdict: 'fail', attachments: [] }; const box = document.createElement('div'); box.innerHTML = confirmPostHtml({ key: 'SHOP-9' }, d); const items = [...box.querySelectorAll('li')].map((x) => x.textContent); box.innerHTML = draftHtml({ key: 'SHOP-9', state: 'awaiting-approval' }, d); return JSON.stringify({ items, draft: box.innerText.replace(/\\s+/g, ' ') }); })()`);
        log('5k confirm and draft with bugs and a comment:', c);
        const cc = JSON.parse(c);
        if (cc.items.join(' | ') !== "File bug: B1 total | File bug: B2 badge | Comment on SHOP-9, naming the new bugs' keys" || !/keys of the new bugs are added/.test(cc.draft)) throw new Error(`the confirm or the draft does not say the comment names the new bugs: ${c}`); }
      { // a draft held for a secret says so in the confirm too, for the comment, its files and a bug
        const c = JSON.parse(await js(`(() => { const box = document.createElement('div'); const of = (d) => { box.innerHTML = confirmPostHtml({ key: 'SHOP-9' }, { text: 'Failed.', sha: 'abcdef0123456789', attachments: [], ...d }); return [...box.querySelectorAll('[data-confirm-secrets] .s-warn')].map((x) => x.textContent); }; return JSON.stringify([of({}), of({ secrets: ['The comment has what looks like a secret: a value for API_TOKEN.'], defects: [{ summary: 'B1', hold: 'Its text has what looks like a secret: a value for pw.', secret: { was: null } }, { summary: 'B2', hold: 'Not confirmed.' }] })]); })()`));
        log('5l confirm of a draft with a secret:', JSON.stringify(c)); if (c[0].length || c[1].length !== 2 || !/API_TOKEN/.test(c[1][0]) || !/A bug: Its text.*pw/.test(c[1][1])) throw new Error(`the confirm does not warn of a secret: ${JSON.stringify(c)}`); }
      { const lbl = await js(`document.querySelector('#studio [data-s=approve]').textContent.trim()`);
        await click('[data-s=approve]'); await until(`!!document.querySelector('#overlay [data-dlg=post]')`);
        const items = await js(`JSON.stringify([...document.querySelectorAll('#overlay li')].map((x) => x.textContent))`);
        log('5 post button:', lbl, '| confirm lists:', items);
        if (lbl !== 'Post comment + 1 file, move to Tested' || items !== JSON.stringify(['Comment on SHOP-101 with 1 file', 'Move SHOP-101 to Tested'])) throw new Error(`the post button or its confirm does not say what is sent: ${lbl} ${items}`); }
      await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__fail?attach=1`); // Jira refuses the attachment once
      await click('#overlay [data-dlg=post]'); await until(`studio.status.tickets.find(t => t.key === 'SHOP-101').state === 'posted'`);
      // 8 posted with a ✗: the record shows each write, and Retry posting sends only the refused one, once
      {
        const rec0 = await until(`(() => { const p = document.querySelector('#studio #pin'); return p && /✗/.test(p.innerText) && p.querySelector('[data-s=retry-post]') ? p.innerText.replace(/\\s+/g, ' ') : null; })()`);
        const w0 = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).length;
        await js(`(() => { const b = document.querySelector('#studio [data-s=retry-post]'); b.click(); b.click(); })()`);
        await until(`(() => { const p = document.querySelector('#studio #pin'); return p && !/✗/.test(p.innerText) && !p.querySelector('[data-s=retry-post]'); })()`);
        const ws = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).slice(w0);
        log('8 posted with a refused write:', rec0.slice(0, 140), '| Retry posting sent:', ws.map((w) => `${w.kind} ${w.name ?? ''}`).join(', '));
        await shot('8-retry-posted');
        if (!/Retry posting/.test(rec0) || ws.length !== 1 || ws[0].kind !== 'attachment') throw new Error(`Retry posting did not send exactly the refused write once: ${JSON.stringify({ rec0, ws })}`);
        // 8b a quit while something is being posted asks first, and "Stay" stays (that a retry counts as being sent: tests/holds.test.js q4)
        { const pipe = getProduct().pipeline; const was = pipe.sending; pipe.sending = () => ['SHOP-101']; let asked = null; global.testLabAskQuit = (q) => { asked = q; return false; }; app.quit(); for (let i = 0; i < 60 && !asked; i += 1) await wait(50); await wait(200); delete global.testLabAskQuit; pipe.sending = was; log('8b quit while posting asked:', JSON.stringify(asked));
          if (!/^SHOP-101 is being posted.*Quit Test Lab\?$/.test(asked?.message ?? '') || !/The rest is not sent; it waits for you/.test(asked.detail) || win.isDestroyed()) throw new Error(`quitting while something is being posted does not ask: ${JSON.stringify(asked)}`); }
      } await wait(300);
      const writes = await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json();
      log('10 after approval Jira got:', writes.map((w) => `${w.kind} ${w.key}${w.to ? ` -> ${w.to}` : ''}`).join(', '), '| edited line included:', JSON.stringify(writes[0].body).includes('Checked by a person'), '|', await js(`document.querySelector('#studio #pin').innerText.replace(/\\n/g, ' ')`));
      { const pg = await page(); const fpWant = await js(`(() => { const x = studio.status.tickets.find((t) => t.key === 'SHOP-101').posted.sha; return 'draft ' + x.slice(0, 4) + '·' + x.slice(4, 8); })()`); const fpShown = await js(`document.querySelector('#studio #pin .fp')?.textContent ?? null`); log('4 posted card:', pg.pins, pg.pinKind, pg.pin?.slice(0, 60), '| fingerprint:', fpShown); if (fpShown !== fpWant || pg.pins !== 1 || pg.pinKind !== 'posted' || !/^Posted/.test(pg.pin) || pg.names.overview !== 'Overview') throw new Error(`a posted ticket's Overview does not show the posted record: ${JSON.stringify(pg)}`); }
      await shot('10-posted'); await vocab('a posted ticket', [/posted/i]); await controls(['Run again'], 'on a posted ticket');
      // 8k a finished run can still be talked to (successor of the assistant's "continue the run with this"): its
      // session is brought back from the Sessions page with one button that says what it does; the ticket keeps its
      // state and nothing reaches Jira; Stop asks first and ends it
      {
        const jw0 = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).length;
        await js(`document.querySelector('#top .navtab[data-act=sessions]').click()`); await until(`studio.view === 'sessions' && document.querySelectorAll('#studio .ss-row[data-s=session-open]').length === 1`);
        const row = await js(`document.querySelector('#studio .ss-row[data-s=session-open]').innerText.replace(/\\s+/g, ' ')`);
        await click('#studio .ss-row[data-s=session-open]'); await until(`!!document.querySelector('#studio [data-s=session-continue]')`);
        await click('#studio [data-s=session-continue]');
        await until(`document.querySelector('#studio [data-ss-state]')?.dataset.ssState === 'open' && sterm.attached && !document.querySelector('#session-console').hidden`, 15000);
        let screen = ''; for (let i = 0; i < 60 && !/ask about this ticket/.test(screen); i++) { await wait(150); screen = await termText(); }
        const talk = JSON.parse(await js(`JSON.stringify({ meta: document.querySelector('#studio .ss-meta').innerText.replace(/\\s+/g, ' '), buttons: [...document.querySelectorAll('#studio .ss-bar button')].map((b) => b.textContent.trim()), ticket: studio.status.tickets.find((t) => t.key === 'SHOP-101').state, active: studio.status.active })`));
        await shot('8k-session-reopened');
        await js(`document.querySelector('#studio [data-s=session-stop]').focus()`); await click('#studio [data-s=session-stop]'); await until(`!!document.querySelector('#overlay .dialog')`);
        const dlg = await js(`document.querySelector('#overlay .dialog').innerText.replace(/\\s+/g, ' ')`);
        await js(`[...document.querySelectorAll('#overlay .dialog button')].find((b) => b.textContent.trim() === 'Stop').click()`);
        await until(`document.querySelector('#studio [data-ss-state]')?.dataset.ssState === 'finished' && document.querySelector('#session-console').hidden`, 15000);
        { await wait(200); const kb = JSON.parse(await js(`JSON.stringify({ on: document.activeElement?.dataset?.s ?? document.activeElement?.tagName, said: document.getElementById('ss-stopped')?.innerText ?? '', off: document.querySelector('#studio .ss-off')?.innerText ?? '' })`)); log('8k after Stop:', JSON.stringify(kb));
          if (kb.on !== 'session-continue' || !/You stopped it\./.test(kb.said) || /its verdict was read/.test(kb.off)) throw new Error(`after Stop the keyboard is on ${kb.on}, or the page gives another reason: ${JSON.stringify(kb)}`); }
        // stopped right after it was continued: the terminal, which takes a keyboard that is nowhere half a second later, leaves it to the page
        { await click('#studio [data-s=session-continue]'); // (the question is answered just before that half second is over, so the stop is under way when it is)
          await js(`new Promise((done, no) => { const t0 = Date.now(); const q = (x) => document.querySelector(x); const look = () => { if (Date.now() - t0 > 15000) return no(new Error('it did not open')); if (!sterm.shown || !q('#studio [data-s=session-stop]:not([disabled])')) return setTimeout(look, 5); const at = Date.now(); q('#studio [data-s=session-stop]').focus(); q('#studio [data-s=session-stop]').click(); const ask = () => { const b = [...document.querySelectorAll('#overlay .dialog button')].find((x) => x.textContent.trim() === 'Stop'); if (!b || Date.now() - at < 470) return setTimeout(ask, 5); b.click(); done(); }; ask(); }; look(); })`);
          await until(`document.querySelector('#studio [data-ss-state]')?.dataset.ssState === 'finished' && document.querySelector('#session-console').hidden`, 15000); await wait(200);
          const on = await js(`document.activeElement?.dataset?.s ?? document.activeElement?.tagName`); log('8k stopped right after Continue, the keyboard is on:', on); if (on !== 'session-continue') throw new Error(`stopped right after Continue, the keyboard is on ${on}`); }
        const jw1 = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).length;
        log('8k a finished session reopened to talk:', JSON.stringify({ row, talk, screen: screen.replace(/\s+/g, ' ').trim().slice(0, 160), dlg, jira: [jw0, jw1] }));
        if (!/finished.*verdict: /.test(row) || !/open to talk to/.test(talk.meta) || talk.buttons.join('|') !== '← sessions|Stop|Open ticket' || talk.ticket !== 'posted' || talk.active || !/ask about this ticket/.test(screen)) throw new Error(`a finished session is not reopened to talk, or the ticket changed: ${JSON.stringify({ row, talk, screen })}`);
        if (!/Stop the session of SHOP-101\?/.test(dlg) || !/the ticket's draft stays as it is/.test(dlg) || !/Keep it running/.test(dlg) || jw1 !== jw0) throw new Error(`Stop does not ask first in plain words, or Jira was written: ${dlg} ${jw0} ${jw1}`);
        await js(`(async () => { studio.view = 'tickets'; studio.sel = 'SHOP-101'; studio.pane = 'activity'; await loadStatus(); renderStudio(); renderSwitcher(); })()`); await wait(300);
        const link = await js(`document.querySelector('#studio .s-say')?.innerText.replace(/\\s+/g, ' ').trim()`);
        if (link !== 'To ask it about this run: open its session ›') throw new Error(`a finished run's Activity does not offer its session: ${link}`);
      }
      // 8q the coordinator proposes a bug (a proposal file Test Lab takes): it waits in the ticket's
      // approval queue in Projects, marked as the coordinator's and editable, and nothing reaches Jira; "don't post" puts
      // the posted ticket back as it was
      {
        const product = getProduct(); const pidW = product.projects.all().projects[0].id;
        const postedView = await js(`(async () => { const was = state.ticket; state.ticket = 'SHOP-101'; await refreshRunCtl('SHOP-101'); const h = verdictHtml(); state.ticket = was; state.runCtl = null; return JSON.stringify({ posted: /posted/.test(h), waits: /nothing is posted yet/.test(h) }); })()`);
        if (postedView !== JSON.stringify({ posted: true, waits: false })) throw new Error(`a posted ticket still reads as waiting for approval: ${postedView}`);
        const writes0 = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).length;
        const tool = bugTool({ pipeline: product.pipeline, pid: pidW, key: 'SHOP-101' });
        const r = await tool.handler({ summary: 'Basket total drops the delivery fee after a coupon', steps: ['Add an item', 'Apply SAVE10', 'Open checkout'], expected: 'The delivery fee stays in the total.', actual: 'The total drops the delivery fee.', environment: 'staging, signed in as ADMIN_USERNAME', build: 'main 412', severity: 'medium', origin: 'pre-existing', evidence: [`${T}/prod1/repo/.achilles/runs/qa-fixture1/evidence/checkout.webm`, '/etc/hosts'] });
        log('8q the proposal is answered:', r.text.slice(0, 220));
        if (r.isError || !/approval queue/.test(r.text) || !/Projects → /.test(r.text)) throw new Error(`the tool did not queue the bug: ${r.text}`);
        await js(`(async () => { studio.sel = 'SHOP-101'; studio.pane = 'overview'; await loadStatus(); renderStudio(); })()`);
        await until(`!!document.querySelector('#studio .s-draft[data-by=assistant]')`);
        const q = await js(`JSON.stringify((() => { const d = document.querySelector('#studio .s-draft[data-by=assistant]'); return { head: d.querySelector('b').textContent, chip: d.querySelector('.s-defect .chip')?.textContent, summary: d.querySelector('[data-defect-summary="0"]').value, filed: d.querySelector('.s-defect .faint').textContent, evidence: /checkout\.webm/.test(d.innerText), notAttached: /hosts/.test(d.innerText), approve: d.querySelector('[data-s=approve]').textContent, body: /Origin: pre-existing/.test(d.querySelector('[data-defect-body="0"]').value) }; })())`);
        log('8q the approval queue shows:', q); await shot('8q-assistant-bug'); await vocab('a bug proposed by the coordinator', [/\bbug under SHOP-101/]);
        if (q !== JSON.stringify({ head: 'Proposed by the coordinator.', chip: 'proposed by the coordinator', summary: 'Basket total drops the delivery fee after a coupon', filed: 'bug under SHOP-101 · pre-existing', evidence: true, notAttached: true, approve: 'File 1 bug', body: true })) throw new Error(`the proposed bug does not show as a draft to review: ${q}`);
        // editable, and the edit survives a redraw
        await fill('[data-defect-summary="0"]', 'Delivery fee dropped from the total after a coupon'); await js(`renderStudio()`);
        const kept = await js(`document.querySelector('[data-defect-summary="0"]').value`);
        if (kept !== 'Delivery fee dropped from the total after a coupon') throw new Error(`an edit to the proposed bug is lost on redraw: ${kept}`);
        const page = await js(`(async () => { const was = state.ticket; state.ticket = 'SHOP-101'; await refreshRunCtl('SHOP-101'); const h = verdictHtml(); state.ticket = was; state.runCtl = null; return JSON.stringify({ proposed: /BUGS PROPOSED BY THE COORDINATOR/.test(h), waits: /nothing is posted yet/.test(h), open: /review, edit and post/.test(h) }); })()`);
        log('8q the ticket page:', page);
        if (page !== JSON.stringify({ proposed: true, waits: true, open: true })) throw new Error(`the ticket page does not point at the proposed bug: ${page}`);
        const writes1 = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).length;
        if (writes1 !== writes0) throw new Error('proposing a bug reached Jira');
        await click('#studio [data-s=reject]'); await until(`studio.status.tickets.find(t => t.key === 'SHOP-101').state === 'posted' && !document.querySelector('#studio .s-draft[data-by=assistant]')`);
        log('8q nothing reached Jira (writes', writes0, '->', writes1, '); "don\'t post" put SHOP-101 back to posted');
      }
      // 8t a long approval draft (four proposed bugs with evidence) and the posted block below it: the Projects pane
      // scrolls up and down under the wheel
      {
        const product = getProduct(); const pidW = product.projects.all().projects[0].id;
        const evd = path.join(T, 'prod1', 'repo', '.achilles', 'runs', 'qa-fixture1', 'evidence');
        const files = ['repro-a.txt', 'repro-b.json', 'shot-c.png'].map((n) => { fs.writeFileSync(path.join(evd, n), 'x'); return path.join(evd, n); });
        const tool = bugTool({ pipeline: product.pipeline, pid: pidW, key: 'SHOP-101' });
        for (const n of [1, 2, 3, 4]) { const r = await tool.handler({ summary: `Long draft bug ${n}`, steps: ['Open checkout', 'Pay', 'Go back'], expected: 'Checkout again.', actual: 'A pending payment.', severity: 'medium', severityReason: 'customers contact support', origin: 'pre-existing', evidence: files }); if (r.isError) throw new Error(r.text); }
        // the long draft is on Overview: the pane scrolls both ways under the wheel
        await js(`(async () => { studio.sel = 'SHOP-101'; studio.pane = 'overview'; await loadStatus(); renderStudio(); })()`); await wait(300);
        const geo = (sel) => js(`JSON.stringify((() => { const e = document.querySelector('${sel}'); const r = e.getBoundingClientRect(); return { top: e.scrollTop, max: e.scrollHeight - e.clientHeight, x: Math.round(r.left + r.width / 2), y: Math.round(Math.min(r.top + Math.min(r.height / 2, 120), innerHeight - 10)) }; })())`).then(JSON.parse);
        const wheel = async (x, y, dy, n = 4) => { for (let i = 0; i < n; i++) { win.webContents.sendInputEvent({ type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy, canScroll: true }); await wait(60); } await wait(250); };
        { const pg = await page(); log('4 counts in the tab names:', pg.names.bugs, '|', pg.names.overview); if (pg.names.bugs !== 'Bugs, 4' || pg.names.overview !== 'Overview, ready to post') throw new Error(`the tab names do not carry the counts: ${JSON.stringify(pg.names)}`); }
        const pane = await geo('#studio .s-pane');
        await wheel(pane.x, pane.y, -40); const down = await geo('#studio .s-pane');
        await shot('8t-long-draft');
        await wheel(pane.x, pane.y, 40); const up = await geo('#studio .s-pane');
        const res = { overflows: pane.max > 100, paneDown: down.top > pane.top, paneUp: up.top < down.top };
        log('8t long draft on Overview scrolls both ways:', JSON.stringify(res), JSON.stringify({ pane: [pane.top, down.top, up.top, pane.max] }));
        await click('#studio [data-s=reject]'); await until(`studio.status.tickets.find(t => t.key === 'SHOP-101').state === 'posted'`);
        if (JSON.stringify(res) !== JSON.stringify({ overflows: true, paneDown: true, paneUp: true })) throw new Error(`the Projects pane does not scroll under the wheel: ${JSON.stringify(res)}`);
      }
      // 8u a proposed bug is reviewed and posted from the draft (successor of the chat's card, which only led there):
      // an edit is kept, the post goes out once whatever the clicks, and text an agent wrote never becomes a control
      {
        const product = getProduct(); const pidW = product.projects.all().projects[0].id;
        const r = await bugTool({ pipeline: product.pipeline, pid: pidW, key: 'SHOP-101' }).handler({ summary: 'Card bug: coupon drops the fee', steps: ['Apply SAVE10'], actual: 'Fee dropped.', severity: 'high', severityReason: 'every order', origin: 'pre-existing', evidence: [`${T}/prod1/repo/.achilles/runs/qa-fixture1/evidence/checkout.webm`] });
        if (r.isError) throw new Error(r.text);
        const fake = await js(`(() => { const d = document.createElement('div'); d.innerHTML = safeHtml('Proposed it.\\n\\n<button data-s="approve">approve and send</button> <span data-s="approve" class="btn primary">approve</span> <a class="jira" data-href="https://example.test">open</a>'); return JSON.stringify({ buttons: d.querySelectorAll('button').length, acts: d.querySelectorAll('[data-foreign] :is([data-s], [data-act], [data-href], [class])').length }); })()`);
        if (fake !== JSON.stringify({ buttons: 0, acts: 0 })) throw new Error(`text an agent wrote can become a control: ${fake}`);
        const t1 = product.pipeline.status(pidW).tickets.find((x) => x.key === 'SHOP-101'); const i = t1.draft.defects.findIndex((x) => /Card bug/.test(x.summary));
        if (!product.pipeline.editDefect(pidW, 'SHOP-101', i, { summary: 'Card bug, edited in Projects', body: t1.draft.defects[i].body }).ok) throw new Error('edit refused');
        await js(`(async () => { studio.view = 'tickets'; studio.sel = 'SHOP-101'; studio.pane = 'overview'; await loadStatus(); renderStudio(); })()`); await until(`document.querySelector('#studio [data-defect-summary="0"]')?.value === 'Card bug, edited in Projects'`);
        // the post goes from the draft: the counted button, a confirm that lists the writes; pressed twice, it posts once
        const w0 = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).length;
        await js(`(() => { const b = document.querySelector('#studio [data-s=approve]'); b.click(); b.click(); })()`); await until(`!!document.querySelector('#overlay [data-dlg=post]')`);
        await js(`(() => { const b = document.querySelector('#overlay [data-dlg=post]'); b.click(); b.click(); })()`);
        await until(`studio.status.tickets.find(t => t.key === 'SHOP-101').state === 'posted'`);
        const ws = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).slice(w0);
        log('8u posted from the draft after review / edit; Jira got:', ws.map((w) => `${w.kind} ${w.key}${w.parent ? ` under ${w.parent}` : ''}${w.summary ? ` "${w.summary}"` : ''}`).join(', '));
        if (ws.filter((w) => w.kind === 'issue').length !== 1 || ws[0].summary !== 'Card bug, edited in Projects' || ws[0].parent !== 'SHOP-101' || ws.some((w) => w.kind === 'comment' || w.kind === 'move')) throw new Error(`the draft did not post exactly the reviewed bug once: ${JSON.stringify(ws)}`);
        await shot('8u-proposed-posted');
      }
      // 8v everything is filed together, with the post: no bug can be filed on its own; "don't file" ↔ "restore" send
      // nothing and recount the button; the confirm lists every write; the post files the bugs left, each once, under
      // the ticket, and never the dropped one. The note on evidence left off shows project paths or names with a reason.
      {
        const product = getProduct(); const pidW = product.projects.all().projects[0].id;
        const evd = path.join(T, 'prod1', 'repo', '.achilles', 'runs', 'qa-fixture1', 'evidence'); fs.writeFileSync(path.join(evd, 'trace.xml'), '<x/>');
        const tool = bugTool({ pipeline: product.pipeline, pid: pidW, key: 'SHOP-101' });
        for (const n of ['P1 first', 'P2 second', 'P3 dropped', 'P4 fourth']) { const r = await tool.handler({ summary: n, steps: ['Open checkout'], actual: 'Wrong.', severity: 'low', origin: 'pre-existing', evidence: n === 'P1 first' ? [path.join(evd, 'checkout.webm'), path.join(evd, 'trace.xml'), '/etc/hosts'] : [] }); if (r.isError) throw new Error(r.text); }
        await js(`(async () => { studio.sel = 'SHOP-101'; studio.pane = 'overview'; await loadStatus(); renderStudio(); })()`);
        await until(`document.querySelectorAll('#studio .s-defect').length === 4`);
        const label = () => js(`document.querySelector('#studio [data-s=approve]').textContent.trim()`);
        const view = JSON.parse(await js(`JSON.stringify((() => { const d = document.querySelector('#studio .s-draft'); return { rowButtons: [...d.querySelectorAll('.s-defect .s-dacts button')].map((b) => b.textContent.trim()).filter((x, i, a) => a.indexOf(x) === i), ticks: d.querySelectorAll('input[type=checkbox]').length, dropTip: d.querySelector('[data-s=drop-defect]')?.title ?? '', note: [...d.querySelectorAll('.faint')].map((x) => x.textContent).filter((x) => /Not attached/.test(x)).join(' | '), fp: document.querySelector('#studio #pin .fp')?.textContent ?? '' }; })())`));
        log('8v the draft offers:', JSON.stringify(view), '| button:', await label());
        if (view.rowButtons.join() !== "don't file" || view.ticks !== 0 || !/restore/i.test(view.dropTip) || !/^draft [0-9a-f]{4}·[0-9a-f]{4}$/.test(view.fp) || !/trace\.xml \(not evidence: \.xml\)/.test(view.note) || !/hosts \(outside the project\)/.test(view.note) || view.note.includes(T) || /\/Users\/|\/var\/|\/private\//.test(view.note)) throw new Error(`a bug row offers more than "don't file", or the draft lacks its fingerprint, or the note shows full paths: ${JSON.stringify(view)}`);
        // 8x (live: no severity on the bug rows) each bug row shows its severity as a chip
        const sev = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('#studio .s-defect')].map((r) => r.querySelector('.chip.sev')?.textContent.trim() ?? null))`));
        log('8x severity on the bug rows:', sev.join(', ')); if (sev.some((x) => x !== 'low')) throw new Error(`a bug row has no severity chip: ${sev}`);
        // 8y the per-bug evidence: a video is a thumbnail, other files stay rows; a comment-mode bug list shows chips too
        const per = JSON.parse(await js(`JSON.stringify((() => { const r = [...document.querySelectorAll('#studio .s-defect')].find((x) => x.querySelector('[data-defect-summary]').value === 'P1 first'); const t = r.querySelector('.tile.video'); return { tile: !!t, drop: !!t?.parentElement.querySelector('[data-s=drop-defect-attachment]') }; })())`));
        const cm = await js(`(() => { const box = document.createElement('div'); box.innerHTML = draftHtml({ key: 'SHOP-9', state: 'awaiting-approval' }, { text: 'Failed.', bugs: [{ title: 'B1', severity: 'medium' }], defects: [], attachments: [], sha: 'abcdef0123456789', verdict: 'fail' }); return [...box.querySelectorAll('.chip.sev')].map((c) => c.textContent).join(); })()`);
        log('8y per-bug video:', JSON.stringify(per), '| comment-mode chips:', cm);
        if (!per.tile || !per.drop || cm !== 'medium') throw new Error(`per-bug evidence is not a thumbnail, or the comment-mode list has no chip: ${JSON.stringify(per)} ${cm}`);
        if (await label() !== 'File 4 bugs') throw new Error(`the button does not count the bugs: ${await label()}`);
        const jw = async () => (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json());
        const w0 = (await jw()).length; const sha0 = await js(`studio.status.tickets.find((t) => t.key === 'SHOP-101').draft.sha`);
        // don't file P2, restore it, don't file P3: the button recounts, the fingerprint changes, Jira hears nothing
        const dropBy = (name) => js(`(() => { const r = [...document.querySelectorAll('#studio .s-defect')].find((x) => x.querySelector('[data-defect-summary]').value === ${JSON.stringify(name)}); r.querySelector('[data-s=drop-defect]').click(); })()`);
        await dropBy('P2 second'); await until(`document.querySelectorAll('#studio .s-defect').length === 3`); const l3 = await label();
        const sha1 = await js(`studio.status.tickets.find((t) => t.key === 'SHOP-101').draft.sha`);
        const notFiled = await js(`document.querySelector('#studio .s-dropped')?.innerText.replace(/\\s+/g, ' ').trim()`);
        await click('#studio [data-s=restore-defect]'); await until(`document.querySelectorAll('#studio .s-defect').length === 4`); const l4 = await label();
        await dropBy('P3 dropped'); await until(`document.querySelectorAll('#studio .s-defect').length === 3`);
        const wMid = (await jw()).length;
        log('8v drop P2:', l3, '|', notFiled, '| restore:', l4, '| fingerprint changed:', sha1 !== sha0, '| Jira writes meanwhile:', wMid - w0);
        if (l3 !== 'File 3 bugs' || l4 !== 'File 4 bugs' || sha1 === sha0 || wMid !== w0 || !/^P2 second Not filed · restore$/.test(notFiled ?? '')) throw new Error(`don't file / restore do not recount, re-fingerprint and send nothing: ${l3} ${l4} ${notFiled} ${wMid - w0}`);
        // the confirm lists every write; Back sends nothing
        await click('#studio [data-s=approve]'); await until(`!!document.querySelector('#overlay [data-dlg=post]')`);
        const dlg = JSON.parse(await js(`JSON.stringify({ head: document.querySelector('#overlay h3').textContent, items: [...document.querySelectorAll('#overlay li')].map((x) => x.textContent), rest: document.querySelector('#overlay .dialog').innerText.replace(/\\s+/g, ' '), buttons: [...document.querySelectorAll('#overlay button')].map((b) => b.textContent.trim()) })`));
        log('8v confirm:', JSON.stringify(dlg)); await shot('8v-confirm');
        { const fit = JSON.parse(await js(`JSON.stringify((() => { const e = document.querySelector('#status'); return { sw: e.scrollWidth, cw: e.clientWidth, text: e.innerText.replace(/\\s+/g, ' ') }; })())`)); log('5s the status line fits with a ticket ready to post:', fit.sw <= fit.cw, fit.text); if (fit.sw > fit.cw || !/ready to post/.test(fit.text)) throw new Error(`the status line is cut off: ${JSON.stringify(fit)}`); }
        { const tiny = await small(); log('5h controls under 28px with a draft and the confirm open:', tiny.length ? tiny.join(', ') : 'none'); if (tiny.length) throw new Error(`controls under 28px: ${tiny.join(', ')}`); }
        if (dlg.head !== 'Post to SHOP-101?' || dlg.items.join(' | ') !== 'File bug: P1 first | File bug: P2 second | File bug: P4 fourth' || !/exactly as shown \(draft [0-9a-f]{4}·[0-9a-f]{4}\)/.test(dlg.rest) || !/Not filed: 1 bug/.test(dlg.rest) || dlg.buttons.join() !== 'Back,File 3 bugs') throw new Error(`the confirm does not list the writes: ${JSON.stringify(dlg)}`);
        await click('#overlay [data-dlg=back]'); await wait(200);
        if ((await jw()).length !== w0) throw new Error('Back sent something');
        await click('#studio [data-s=approve]'); await until(`!!document.querySelector('#overlay [data-dlg=post]')`); await click('#overlay [data-dlg=post]');
        await until(`studio.status.tickets.find(t => t.key === 'SHOP-101').state === 'posted'`); await wait(200);
        const ws = (await jw()).slice(w0); const issues = ws.filter((w) => w.kind === 'issue');
        log('8v the post filed:', issues.map((w) => `${w.key} "${w.summary}" under ${w.parent}`).join(', '));
        await shot('8v-one-post');
        if (issues.map((w) => w.summary).sort().join() !== 'P1 first,P2 second,P4 fourth' || issues.some((w) => w.parent !== 'SHOP-101') || (await jw()).some((w) => w.summary === 'P3 dropped')) throw new Error(`the post did not file exactly the bugs left, once each: ${JSON.stringify(issues)}`);
      }
      // 8w one post files the proposed bugs unless one is dropped; the dropped one reads "Not filed · restore" in the
      // draft and never reaches Jira
      {
        const product = getProduct(); const pidW = product.projects.all().projects[0].id;
        const tool = bugTool({ pipeline: product.pipeline, pid: pidW, key: 'SHOP-101' });
        for (const n of ['C1 from the card', 'C2 dropped']) { const r = await tool.handler({ summary: n, steps: ['Open checkout'], actual: 'Wrong.', severity: n === 'C1 from the card' ? 'low' : 'high', origin: 'pre-existing' }); if (r.isError) throw new Error(r.text); }
        const t2 = product.pipeline.status(pidW).tickets.find((x) => x.key === 'SHOP-101');
        if (!product.pipeline.dropDefect(pidW, 'SHOP-101', t2.draft.defects.findIndex((x) => x.summary === 'C2 dropped')).ok) throw new Error('drop refused');
        await js(`(async () => { studio.pane = 'overview'; await loadStatus(); renderStudio(); })()`); await until(`!!document.querySelector('#studio .s-dropped')`);
        const draftRow = await js(`document.querySelector('#studio .s-dropped').innerText.replace(/\\s+/g, ' ').trim()`);
        const w0 = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).length;
        await click('#studio [data-s=approve]'); await until(`!!document.querySelector('#overlay [data-dlg=post]')`); await click('#overlay [data-dlg=post]');
        await until(`studio.status.tickets.find(t => t.key === 'SHOP-101').state === 'posted'`);
        const ws = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).slice(w0);
        log('8w draft row:', draftRow, '| Jira got:', ws.map((w) => `${w.kind} ${w.key}${w.summary ? ` "${w.summary}"` : ''}`).join(', '));
        await shot('8w-after-post');
        if (!/^C2 dropped Not filed · restore$/.test(draftRow) || ws.filter((w) => w.kind === 'issue').map((w) => w.summary).join() !== 'C1 from the card') throw new Error(`the proposed bugs did not go with the one post, or the dropped one was filed: ${JSON.stringify({ draftRow, ws })}`);
      }
      // 8x the evidence viewer: a click on the empty dark space around the picture closes it, as esc does; a click on
      // the picture itself or on the toolbar does not
      {
        const zlib = require('node:zlib'); const W = 240, H = 140;
        const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
        const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
        const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
        const raw = Buffer.alloc((W * 3 + 1) * H, 0x88); for (let y = 0; y < H; y++) raw[y * (W * 3 + 1)] = 0;
        const png = path.join(T, 'prod1', 'repo', '.achilles', 'runs', 'qa-fixture1', 'evidence', 'viewer-shot.png'); fs.writeFileSync(png, Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
        // 6 Scenarios, Evidence, Bugs and Docs show their content inside the ticket page (Projects stays, the board's
        // ticket view is not opened); the tab names carry the counts
        await js(`(async () => { studio.sel = 'SHOP-101'; studio.pane = 'overview'; await loadStatus(); renderStudio(); })()`);
        const panels = {};
        for (const id of ['scenarios', 'evidence', 'bugs', 'docs']) {
          await click(`#studio #s-tab-${id}`);
          panels[id] = await until(`(() => { const p = document.querySelector('#studio #s-panel'); return p && !p.querySelector('.loading') && p.innerText.trim() ? p.innerText.replace(/\\s+/g, ' ').slice(0, 90) : null; })()`, 8000);
        }
        const where = JSON.parse(await js(`JSON.stringify({ studio: studio.open, board: !!state.ticket, detail: !document.querySelector('#detail').hidden, open: !!document.querySelector('#studio [data-s=open-evidence]'), names: Object.fromEntries([...document.querySelectorAll('#studio [role=tab]')].map((b) => [b.dataset.pane, b.getAttribute('aria-label')])) })`));
        log('6 panels in place:', JSON.stringify(panels), '| still on Projects:', where.studio, '| board ticket opened:', where.board || where.detail, '| tab names:', where.names.scenarios, '/', where.names.evidence);
        if (!where.studio || where.board || where.detail || where.open || !/TEST SCENARIOS · \d+/.test(panels.scenarios) || where.names.scenarios !== (Number(panels.scenarios.match(/TEST SCENARIOS · (\d+)/)?.[1]) ? `Scenarios, ${panels.scenarios.match(/TEST SCENARIOS · (\d+)/)[1]}` : 'Scenarios') || where.names.evidence !== `Evidence, ${panels.evidence.match(/(?:SCREENSHOTS AND VIDEOS|What was attached to \S+|What the post to \S+ will carry) · (\d+)/)?.[1]}` || Object.values(panels).some((x) => !x)) throw new Error(`the ticket's tabs do not show their content in place: ${JSON.stringify({ panels, where })}`);
        // a run's confirmed bug in the Bugs tab: its details open in place, and stay open through a redraw
        {
          const dc = path.join(T, 'prod1', 'repo', '.achilles', 'defect-confirmations', 'SHOP-101'); fs.mkdirSync(dc, { recursive: true });
          fs.writeFileSync(path.join(dc, 'SHOP-101-D9.json'), JSON.stringify({ ticket: 'SHOP-101', 'defect-id': 'SHOP-101-D9', verdict: 'bug', severity: { level: 'medium' }, summary: 'Fee lost after coupon', steps: ['Open checkout', 'Apply COUPON10'], actual: 'The delivery fee disappears.', recordedBy: { run: 'qa-fixture1' }, recordedAt: '2026-12-16T11:00:00Z' }));
          await js(`(async () => { await window.lab.refresh(); await new Promise((r) => setTimeout(r, 600)); studio.det = null; studio.pane = 'bugs'; renderStudio(); })()`);
          await until(`!![...document.querySelectorAll('#studio #s-panel details.s-bug')].find((d) => /Fee lost after coupon/.test(d.querySelector('summary').innerText))`, 8000);
          await js(`[...document.querySelectorAll('#studio #s-panel details.s-bug')].find((d) => /Fee lost after coupon/.test(d.querySelector('summary').innerText)).querySelector('summary').click()`); await wait(300);
          const open1 = await js(`[...document.querySelectorAll('#studio #s-panel details.s-bug')].find((d) => /Fee lost after coupon/.test(d.querySelector('summary').innerText))?.querySelector('.s-bug-body')?.innerText.replace(/\\s+/g, ' ') ?? ''`);
          await js(`renderStudio()`); await wait(150);
          const open2 = await js(`(() => { const d = [...document.querySelectorAll('#studio #s-panel details.s-bug')].find((d) => /Fee lost after coupon/.test(d.querySelector('summary').innerText)); return d?.open ? d.querySelector('.s-bug-body').innerText.replace(/\\s+/g, ' ') : null; })()`);
          log('6 a run\'s bug opens in place:', open1.slice(0, 90), '| after a redraw:', !!open2);
          if (!/Steps/.test(open1) || !/Apply COUPON10/.test(open1) || !open2 || !/Apply COUPON10/.test(open2)) throw new Error(`a run's bug does not open in place or closes on a redraw: ${JSON.stringify({ open1, open2 })}`);
        }
        // the preview opens in place, over the panel (not the full-window viewer); the 8x rules hold there
        // (the Evidence tab shows what was attached; every file the runs left is behind "all run files")
        await click('#studio #s-tab-evidence'); await until(`!!document.querySelector('#studio #s-panel [data-list]')`);
        await js(`document.querySelector('#studio #s-panel [data-s=all-files][aria-pressed=false]')?.click()`); await until(`!!document.querySelector('#studio #s-panel [data-list]')`);
        await js(`(() => { document.querySelector('#studio #s-panel [data-kind=image]')?.click(); })()`); await wait(300);
        const tile = await until(`(() => { const t = [...document.querySelectorAll('#studio #s-panel [data-list]')].find((x) => /viewer-shot\.png/.test(x.textContent + (x.title ?? '') + (x.querySelector('img')?.src ?? ''))); if (!t) return null; t.click(); return true; })()`, 6000);
        const shown = await until(`(() => { const p = document.querySelector('.preview:not([hidden])'); const i = p?.querySelector('img'); return i && i.complete && i.naturalWidth > 0 ? JSON.stringify({ viewer: !document.querySelector('#viewer').hidden, inPanel: (() => { const a = p.getBoundingClientRect(), b = document.querySelector('#studio #s-panel').getBoundingClientRect(); return a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1; })() }) : null; })()`, 6000).then(JSON.parse);
        await shot('6-preview-in-place');
        const at = (sel, where) => js(`JSON.stringify((() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return ${where}; })())`).then(JSON.parse);
        const press = async ({ x, y }) => { for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }); await wait(250); return js(`!!document.querySelector('.preview:not([hidden])')`); };
        // a redraw of Projects (a run event) keeps the preview and its media node
        await js(`(() => { document.querySelector('.preview .p-body').__mark = 1; renderStudio(); renderStudio(); })()`);
        const kept = await js(`document.querySelector('.preview:not([hidden]) .p-body')?.__mark === 1`);
        const onMedia = await press(await at('.preview .p-body img', '{ x: r.left + r.width / 2, y: r.top + r.height / 2 }'));
        const onBar = await press(await at('.preview .p-head', '{ x: r.left + r.width / 2, y: r.top + r.height / 2 }'));
        const hasNext = await js(`!!document.querySelector('.preview [data-act=next]')`);
        const onNav = hasNext ? await press(await at('.preview [data-act=next]', '{ x: r.left + r.width / 2, y: r.top + r.height / 2 }')) : true;
        { const tiny = await small('.preview'); log('5h controls under 28px with the preview open:', tiny.length ? tiny.join(', ') : 'none'); if (tiny.length) throw new Error(`controls under 28px in the preview: ${tiny.join(', ')}`); }
        const onSpace = await press(await at('.preview .p-body', '{ x: r.left + 12, y: r.bottom - 12 }'));
        const res = { ...shown, kept, onMedia, onBar, onNav, onSpace };
        log('8x preview in place: stays on the picture, the toolbar and next; the empty space closes it; a redraw keeps it:', JSON.stringify(res));
        if (JSON.stringify(res) !== JSON.stringify({ viewer: false, inPanel: true, kept: true, onMedia: true, onBar: true, onNav: true, onSpace: false })) throw new Error(`the preview is not in place or does not behave: ${JSON.stringify(res)}`);
        // Esc closes the preview (and nothing else)
        await click(`#studio #s-panel [data-list]`); await until(`!!document.querySelector('.preview:not([hidden])')`); await key('Escape');
        if (await js(`!!document.querySelector('.preview:not([hidden])') || !studio.open`)) throw new Error('Esc did not close the preview');
        // attach / remove on a draft: the attachment list and the fingerprint change, nothing reaches Jira
        {
            const product = getProduct(); const pidE = product.projects.all().projects[0].id;
          const r = await bugTool({ pipeline: product.pipeline, pid: pidE, key: 'SHOP-101' }).handler({ summary: 'E1 for attaching', steps: ['Open checkout'], actual: 'Wrong.', severity: 'low', origin: 'pre-existing' }); if (r.isError) throw new Error(r.text);
          await js(`(async () => { await loadStatus(); studio.pane = 'evidence'; renderStudio(); })()`);
          const jw = async () => (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).length; const w0 = await jw();
          const sha = () => js(`studio.status.tickets.find((t) => t.key === 'SHOP-101').draft.sha`); const s0 = await sha();
          const btn = `[...document.querySelectorAll('#studio #s-panel [data-s=attach-file]')].find((b) => /viewer-shot\\.png$/.test(b.dataset.path))`;
          await until(`!!(${btn})`); const label0 = await js(`${btn}.textContent.trim()`);
          await js(`${btn}.click()`); await until(`studio.status.tickets.find((t) => t.key === 'SHOP-101').draft.attachments.some((a) => /viewer-shot/.test(a.name)) && /don't attach/.test((${btn})?.textContent ?? '')`);
          const s1 = await sha(); const label1 = await js(`${btn}.textContent.trim()`);
          // 6c (live: the draft listed attachments as file names) an attached picture shows as a thumbnail in the draft, opening the viewer
          await js(`(() => { studio.pane = 'overview'; renderStudio(); })()`); await wait(100);
          const thumb = JSON.parse(await js(`JSON.stringify((() => { const t = [...document.querySelectorAll('#studio .s-draft .s-atts .tile')].find((x) => /viewer-shot/.test(x.title)); return { tile: !!t, img: !!t?.querySelector('img'), w: Math.round(t?.getBoundingClientRect().width ?? 0), drop: !!t?.parentElement.querySelector('[data-s=drop-attachment]') }; })())`));
          log('6c the draft shows the attachment as:', JSON.stringify(thumb));
          if (!thumb.tile || !thumb.img || thumb.w < 80 || !thumb.drop) throw new Error(`an attached picture is not a thumbnail in the draft: ${JSON.stringify(thumb)}`);
          // 6d (live: an 8-byte step-1.png showed the broken-image icon) a picture that cannot be read is a file tile: icon and name
          // (the probe lies beside #studio, which a redraw writes anew at any moment: inside it the probe was gone when it was looked at)
          { const bad = path.join(T, 'unreadable-shot.png'); fs.writeFileSync(bad, Buffer.from('89504e470d0a1a0a', 'hex'));
            await js(`(() => { const box = document.createElement('div'); box.id = 'broken-probe'; box.className = 'egrid'; box.innerHTML = tile('probe', 0, { kind: 'image', path: ${JSON.stringify(bad)}, name: 'unreadable-shot.png' }); box.style.cssText = 'position: fixed; left: 0; top: 0; width: 400px'; document.body.append(box); renderStudio(); })()`);
            await until(`!!document.querySelector('#broken-probe .tile.broken')`).catch(() => {});
            const br = JSON.parse(await js(`JSON.stringify((() => { const t = document.querySelector('#broken-probe .tile'); const img = t.querySelector('img'); const r = t.getBoundingClientRect(); return { broken: t.classList.contains('broken'), imgShown: !!img && img.checkVisibility() && !(img.complete && img.naturalWidth === 0) ? true : !!img && img.checkVisibility(), name: t.innerText.includes('unreadable-shot.png'), icon: !!t.querySelector('.ph svg, .ph'), h: Math.round(r.height) }; })())`));
            await js(`document.querySelector('#broken-probe').remove()`);
            log('6d an unreadable picture shows as:', JSON.stringify(br));
            if (!br.broken || br.imgShown || !br.name || !br.icon || br.h < 60) throw new Error(`an unreadable picture shows the broken-image icon: ${JSON.stringify(br)}`); }
          await js(`(() => { studio.pane = 'evidence'; renderStudio(); })()`); await until(`!!(${btn})`);
          await js(`${btn}.click()`); await until(`!studio.status.tickets.find((t) => t.key === 'SHOP-101').draft.attachments.some((a) => /viewer-shot/.test(a.name))`);
          const s2 = await sha(); const w1 = await jw();
          log('6 attach from Evidence:', label0, '→', label1, '| fingerprint', s0.slice(0, 8), '→', s1.slice(0, 8), '→', s2.slice(0, 8), '| Jira writes:', w1 - w0);
          if (label0 !== 'attach' || label1 !== "don't attach" || s1 === s0 || s2 === s1 || w1 !== w0) throw new Error(`attach / remove did not change the draft and its fingerprint, or sent something: ${JSON.stringify({ label0, label1, s0, s1, s2, sent: w1 - w0 })}`);
          await js(`(async () => { await window.lab.studio.reject(studio.pid, 'SHOP-101'); await loadStatus(); studio.pane = 'overview'; renderStudio(); })()`);
          // the tab Bugs does not promise a filing that will not come (this ticket was posted before, so it is that again now: the state is set here)
          const notFiled = await js(`(() => { const t = studio.status.tickets.find((x) => x.key === 'SHOP-101'); const d = t.draft; const was = d.defects; const is = t.state; const p = studio.pane; const say = () => { studio.pane = 'bugs'; renderStudio(); return document.querySelector('#studio').innerText; }; d.defects = [{ summary: 'The total is empty', body: 'Pay.', severity: 'low' }]; t.state = 'rejected'; const after = say(); t.state = 'awaiting-approval'; const before = say(); t.state = is; d.defects = was; studio.pane = p; renderStudio(); return { after: /not filed: its draft was not posted/.test(after) && !/filed with the post/.test(after), before: /filed with the post/.test(before) }; })()`);
          log('6b not posted, on the tab Bugs:', JSON.stringify(notFiled)); if (!notFiled.after || !notFiled.before) throw new Error(`the tab Bugs says that a bug of a draft that was not posted is filed: ${JSON.stringify(notFiled)}`);
        }
      }
      await js(`(() => { studio.pane = 'activity'; renderStudio(); })()`);
      // 7 plain activity: the run as plain steps, no expert names or commands; "show details" shows the raw lines
      {
        await js(`(async () => { studio.sel = 'SHOP-101'; studio.showTools = false; studio.eventsRun = undefined; await loadStatus(); studio.pane = 'activity'; renderStudio(); })()`);
        const plain = await until(`(() => { const l = document.querySelector('#studio .s-timeline'); return l && /Finished|Didn't finish/.test(l.innerText) ? l.innerText.replace(/\\s+/g, ' ') : null; })()`);
        const btn = await js(`document.querySelector('#studio [data-s=tools]')?.textContent.trim()`);
        await click('#studio [data-s=tools]'); const raw = await until(`(() => { const w = [...document.querySelectorAll('#studio .s-log .ev .who')].map((e) => e.textContent); return w.length ? w.join(' > ') : null; })()`);
        const btn2 = await js(`document.querySelector('#studio [data-s=tools]')?.textContent.trim()`);
        // 7b (live: "show details" replaced the steps with a flat log) the steps stay, each with its own lines under it
        const under = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('#studio .s-log .s-timeline > li.step')].map((li) => ({ label: li.querySelector('.sl')?.textContent ?? '', lines: li.querySelectorAll('.ev').length })))`));
        log('7b details under each step:', JSON.stringify(under));
        await shot('7b-activity-details');
        if (!under.length || !under.some((x) => /started the run/i.test(x.label)) || under.filter((x) => x.lines > 0).length < 2) throw new Error(`show details does not keep the steps with their lines under them: ${JSON.stringify(under)}`);
        await click('#studio [data-s=tools]'); const back = await js(`!!document.querySelector('#studio .s-timeline') && !document.querySelector('#studio .s-log .ev')`);
        log('7 plain activity:', plain, '| button:', btn, '→', btn2, '| details:', raw.slice(0, 120), '| hidden again:', back);
        await shot('7-plain-activity');
        if (/orchestrator|inspector|delegat|mcp__|Bash|tool/i.test(plain) || !/started the run/i.test(plain) || btn !== 'show details' || btn2 !== 'hide details' || !/inspector|orchestrator/.test(raw) || !back) throw new Error(`the activity is not plain, or show details does not show the raw lines: ${JSON.stringify({ plain, btn, btn2, raw, back })}`);
      }
      log('11 activity:', await js(`[...document.querySelectorAll('.s-log .ev .who')].map(e => e.textContent).join(' > ')`));
      // secrets never reach the window or sit readable on disk
      const leak = await js(`(async () => { const all = document.documentElement.outerHTML + JSON.stringify(await window.lab.studio.state()) + JSON.stringify(await window.lab.studio.status(studio.pid)) + JSON.stringify(studio); return ['stub-token', 'hunter2-fixture', 'sk-ant-fixture', 'bs-window-secret', 'window-env-secret', 'gh-window-secret'].filter(s => all.includes(s)); })()`);
      const disk = ['vault.json', 'projects.json'].map((f) => fs.readFileSync(path.join(app.getPath('userData'), f), 'utf8')).join('') + fs.readdirSync(path.join(app.getPath('userData'), 'projects'), { recursive: true }).filter((f) => /\.(json|jsonl)$/.test(f)).map((f) => fs.readFileSync(path.join(app.getPath('userData'), 'projects', f), 'utf8')).join('');
      log('11b property saved:', await js(`(async () => JSON.stringify((await window.lab.studio.state()).projects[0].properties))()`));
      log('12 secrets in the window:', JSON.stringify(leak), '| readable on disk:', JSON.stringify(['stub-token', 'hunter2-fixture', 'sk-ant-fixture', 'bs-window-secret', 'window-env-secret', 'gh-window-secret'].filter((s) => disk.includes(s))), '| vault file mode', (fs.statSync(path.join(app.getPath('userData'), 'vault.json')).mode & 0o777).toString(8));
      // 2 pause holds one ticket: it moves to Paused "at a safe point", the bar counts it, its controls are resume and
      // stop; another ticket still starts (nothing pauses everything); a paused ticket can be stopped
      {
        const queued = JSON.parse(await js(`(async () => { await loadStatus(); return JSON.stringify(studio.status.tickets.filter((t) => t.state === 'queued').map((t) => t.key)); })()`));
        if (queued.length < 2) throw new Error(`two queued tickets are needed: ${queued}`);
        const [a, b] = queued;
        await click(`.s-ticket[data-key="${a}"]`); await until(`studio.sel === '${a}'`); await click('#studio [data-runrow] [data-s=run]');
        await until(`studio.status.active?.key === '${a}' && studio.status.tickets.find((t) => t.key === '${a}').runs.at(-1)?.sessionId`);
        await click('#studio [data-runrow] [aria-label="Pause"]'); await until(`studio.status.tickets.find((t) => t.key === '${a}').state === 'paused' && !studio.status.active`);
        await wait(300);
        const paused = await js(`JSON.stringify({ group: [...document.querySelectorAll('#studio .s-list .s-group')].map((g) => g.textContent).find((g) => /paused/i.test(g)) ?? null, row: document.querySelector('.s-ticket[data-key="${a}"]')?.innerText.replace(/\\s+/g, ' '), count: /1 paused/.test(document.querySelector('#top #status').textContent) })`);
        log('2 paused ticket:', paused); await shot('2-paused');
        { const pg = await page(); log('4 paused card:', pg.pinKind, '|', pg.names.overview); if (pg.pins !== 1 || pg.pinKind !== 'paused' || !/Nothing runs on this ticket until you resume/.test(pg.pin) || pg.names.overview !== 'Overview, paused') throw new Error(`a paused ticket's Overview does not say where it is held: ${JSON.stringify(pg)}`); }
        if (!/"group":"PAUSED/.test(paused) || !/paused at a safe point/.test(paused) || !/"count":true/.test(paused)) throw new Error(`a paused ticket is not grouped and counted: ${paused}`);
        await controls(['Resume', 'Stop'], 'on a paused ticket');
        await click(`.s-ticket[data-key="${b}"]`); await until(`studio.sel === '${b}'`); await click('#studio [data-runrow] [data-s=run]');
        await until(`studio.status.active?.key === '${b}'`);
        const still = await js(`studio.status.tickets.find((t) => t.key === '${a}').state`);
        log('2 another ticket started while', a, 'is', still);
        if (still !== 'paused') throw new Error(`starting another ticket changed the paused one: ${still}`);
        // ■ Stop asks first; "Keep running" changes nothing
        await click('#studio [data-runrow] [aria-label="Stop"]'); await until(`!!document.querySelector('#overlay [role=dialog]')`);
        const stopDlg = await js(`JSON.stringify({ text: document.querySelector('#overlay [role=dialog]').innerText.replace(/\\s+/g, ' ').slice(0, 120), buttons: [...document.querySelectorAll('#overlay [role=dialog] button')].map((x) => x.textContent.trim()) })`);
        await click('#overlay [data-dlg=keep]'); await wait(300);
        const kept = await js(`studio.status.active?.key ?? null`);
        log('2 stop asks first:', stopDlg, '| keep running:', kept);
        if (!new RegExp(`"text":"Stop ${b}\\?`).test(stopDlg) || !/"buttons":\["Keep running","Stop the run"\]/.test(stopDlg) || kept !== b) throw new Error(`Stop does not ask first, or "Keep running" stopped it: ${stopDlg} ${kept}`);
        await click('#studio [data-runrow] [aria-label="Stop"]'); await until(`!!document.querySelector('#overlay [data-dlg=stop]')`); await click('#overlay [data-dlg=stop]');
        await until(`studio.status.tickets.find((t) => t.key === '${b}').state === 'stopped' && !studio.status.active`);
        await click(`.s-ticket[data-key="${a}"]`); await until(`studio.sel === '${a}'`); await click('#studio [data-runrow] [aria-label="Stop"]');
        await until(`!!document.querySelector('#overlay [data-dlg=stop]')`); await click('#overlay [data-dlg=stop]');
        await until(`studio.status.tickets.find((t) => t.key === '${a}').state === 'stopped'`); await wait(200);
        // the header from 1480 down to 900px with a busy status line (needs you, ready, running, paused) and the coordinator pill:
        // nothing clipped, nothing under the auto pick-up switch, the switcher names the project once and stays compact
        { const fit = {};
          await madeUp(async () => {
          await js(`(() => { window.__st = studio.status; window.__hh = chat.health; const states = ['needs-you', 'awaiting-approval', 'running', 'paused']; studio.status = { ...studio.status, lastPoll: new Date().toISOString(), tickets: studio.status.tickets.map((t, i) => ({ ...t, state: states[i % 4] })) }; chat.health = { ...(chat.health ?? {}), coordinator: { name: 'QA Loop', job: 'abc12345' }, status: 'ready', own: { status: 'ready', mode: 'ready', label: 'ready' }, problem: null }; renderStatus(); renderPill(); })()`);
          const [w0, h0] = win.getContentSize();
          for (const w of [1480, 1280, 1100, 900]) {
            for (const pill of ['+pill', '', '+question', '+problem']) { // (+problem: the longest the header gets, a coordinator that needs an OK, in its pill and on the line)
              await js(`(() => { chat.health = { ...chat.health, coordinator: ${!!pill} ? { name: 'QA Loop', job: 'abc12345' } : null, ...(${pill === '+problem'} ? { status: 'down', label: 'needs your OK', coordinatorLabel: 'needs your OK', own: null, problem: { kind: 'trust', why: 'Claude Code asks before it works in a folder.' } } : { status: 'ready', own: { status: 'ready', mode: 'ready', label: 'ready' }, problem: null, ...(${pill === '+question'} ? { status: 'needs-you', own: { status: 'needs-you', label: 'needs your answer', questions: [{ question: 'Which market?' }] } } : {}) }) }; renderPill(); })()`);
              win.setContentSize(w, 900); await wait(500); await js(`(() => { document.querySelector('#status').dataset.html = ''; renderStatus(); })()`); await wait(100);
              fit[`${w}${pill}`] = JSON.parse(await js(`(() => { const st = document.querySelector('#status'); const r = (e) => e.getBoundingClientRect(); const sw = document.querySelector('#switcher select'); const ar = document.querySelector('#autorun');
                const clipped = [...st.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().width && (r(e).right > r(st).right + 0.5)).map((e) => e.textContent.trim().slice(0, 20));
                return JSON.stringify({ text: st.innerText.replace(/\\s+/g, ' '), over: st.scrollWidth > st.clientWidth + 1, clipped, under: (() => { const a = r(st), b = r(ar); return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom; })(), h: document.querySelector('#top').offsetHeight, gear: Math.round(r(document.querySelector('#gear')).right), tip: st.title, needSeen: (() => { const n = [...st.querySelectorAll('.need')]; return n.length > 0 && n.every((x) => r(x).right <= r(st).right + 0.5); })(), pillCut: (() => { const p = document.querySelector('#health'); return !p.hidden && [p, ...p.children].some((x) => x.scrollWidth > x.clientWidth + 1); })(), seen: (() => { const a = r(st); const e = document.elementFromPoint(a.left + 12, (a.top + a.bottom) / 2); return !!e && st.contains(e); })(), sw: sw ? Math.round(r(sw).width) : 0, label: sw?.selectedOptions[0]?.textContent ?? '' }); })()`));
              await shot(`4c-header-${w}${pill.replace('+', '-')}`);
            }
          }
          // the pill's words change (running → 1 question) with the window as it is: the line beside it fits again by itself
          win.setContentSize(1280, 900); await wait(400); const refit = {};
          for (const s of ['ready', 'needs-you']) { await js(`(() => { chat.health = { ...chat.health, status: '${s}', problem: null, own: { status: '${s}', label: 'x', mode: 'ready', questions: ${s === 'needs-you'} ? [{ question: 'Which market?' }] : null } }; renderPill(); })()`); await wait(100);
            refit[s] = await js(`(() => { const st = document.querySelector('#status'); return { pill: document.querySelector('#health').textContent, over: st.scrollWidth > st.clientWidth + 1 }; })()`); }
          log('4c after the pill changed its words:', JSON.stringify(refit)); if (refit['needs-you'].over || !/1 question/.test(refit['needs-you'].pill)) throw new Error(`the status line is cut after the pill's words changed: ${JSON.stringify(refit)}`);
          win.setContentSize(w0, h0); await wait(300);
          })();
          log('4c header fit:', JSON.stringify(fit));
          // the header keeps its height at every width (a second row moved the page under the pointer); below 1100 the line may end in "…", with what needs you still on it
          const bad = Object.entries(fit).filter(([w, f]) => f.h !== 44 || !f.needSeen || (/ready|running|paused/.test(f.text) ? false : !/ready to post.*running.*paused/.test(f.tip)) || !f.seen || f.over || f.clipped.length || f.under || f.sw > 200 || /·/.test(f.label) || (w === '1480' && !/Auto pick-up/.test(f.text)) || (parseInt(w, 10) >= 1280 && !/problem|question/.test(w) && !/paused/.test(f.text)) || (/problem/.test(w) && !(parseInt(w, 10) >= 1280 ? /Coordinator needs your OK/ : parseInt(w, 10) >= 1100 ? /Coordinator/ : /needs you/).test(f.text)) || (f.pillCut && !/question/.test(w)) || !/need/.test(f.text) || f.gear > parseInt(w, 10));
          if (bad.length) throw new Error(`the header does not fit: ${JSON.stringify(bad)}`); }
        // a11y: real Tab presses from the top of the page: every stop is on screen (nothing hidden behind Projects), the
        // header is reached first and left to right, and each stop shows a ring (the search box too)
        { const dbg = win.webContents.debugger; if (!dbg.isAttached()) dbg.attach('1.3');
          await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
          await js(`(() => { document.activeElement?.blur(); const b = document.querySelector('#top .brand'); b.tabIndex = -1; b.focus(); b.removeAttribute('tabindex'); })()`);
          const stops = [];
          for (let i = 0; i < 40; i++) {
            win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' }); await wait(60);
            const st = JSON.parse(await js(`(() => { const e = document.activeElement; if (!e || e === document.body) return 'null'; const r = e.getBoundingClientRect(); const at = document.elementFromPoint(r.left + Math.min(6, r.width / 2), r.top + r.height / 2); const cs = getComputedStyle(e); const wrap = e.closest('.qbox'); const wcs = wrap ? getComputedStyle(wrap) : null;
              return JSON.stringify({ id: e.id || e.getAttribute('aria-label') || e.dataset.act || e.dataset.s || e.textContent.trim().slice(0, 16) || e.tagName, inTop: !!e.closest('#top'), x: Math.round(r.left), seen: r.width > 0 && !!at && (e === at || e.contains(at) || at.contains(e)), ring: (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2) || (wcs && wcs.outlineStyle !== 'none' && parseFloat(wcs.outlineWidth) >= 2) || /0px 0px 0px [2-9]px/.test(cs.boxShadow) }); })()`));
            if (!st) break; if (stops.length && st.id === stops[0].id && st.x === stops[0].x) break; stops.push(st);
          }
          // 2 (live: the search box showed only its 1px border) "/" focuses it with the 2px accent ring, not clipped
          await js(`document.activeElement?.blur()`);
          for (const type of ['keyDown', 'char', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: '/' }); await wait(150);
          const ring = JSON.parse(await js(`JSON.stringify((() => { const i = document.querySelector('#s-find'); const q = i.closest('.qbox'); const cs = getComputedStyle(q); const own = getComputedStyle(i).outlineStyle; const acc = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
            const tmp = document.createElement('i'); tmp.style.color = acc; document.body.append(tmp); const accRgb = getComputedStyle(tmp).color; tmp.remove();
            const w = parseFloat(cs.outlineWidth); const off = parseFloat(cs.outlineOffset) || 0; const r = q.getBoundingClientRect(); const out = Math.max(0, w + off);
            const ring = { l: r.left - out, r: r.right + out, t: r.top - out, b: r.bottom + out };
            const clips = []; for (let a = q.parentElement; a && a !== document.body; a = a.parentElement) { const s = getComputedStyle(a); if (s.overflow !== 'visible' || s.overflowX !== 'visible') { const ar = a.getBoundingClientRect(); if (ring.l < ar.left || ring.r > ar.right || ring.t < ar.top || ring.b > ar.bottom) clips.push(a.className || a.id || a.tagName); } }
            return { focused: document.activeElement === i, style: cs.outlineStyle, width: w, color: cs.outlineColor === accRgb, own, clips }; })())`));
          log('2 "/" → search ring:', JSON.stringify(ring));
          if (!ring.focused || ring.style !== 'solid' || ring.width < 2 || !ring.color || ring.own !== 'none' || ring.clips.length) throw new Error(`the search box has no full 2px accent ring: ${JSON.stringify(ring)}`);
          { const at = JSON.parse(await js(`(() => { document.activeElement?.blur(); const r = document.querySelector('#s-find').getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2) }); })()`));
            win.webContents.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 }); win.webContents.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 }); await wait(150);
            const m = JSON.parse(await js(`(() => { const i = document.querySelector('#s-find'); const cs = getComputedStyle(i.closest('.qbox')); return JSON.stringify({ focused: document.activeElement === i, style: cs.outlineStyle, width: parseFloat(cs.outlineWidth), own: getComputedStyle(i).outlineStyle }); })()`));
            log('2 a click → search ring:', JSON.stringify(m));
            if (!m.focused || m.style !== 'solid' || m.width < 2 || m.own !== 'none') throw new Error(`a click into the search box shows no 2px ring: ${JSON.stringify(m)}`); }
          await js(`document.activeElement?.blur()`);
          await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: false });
          log('4d Tab order:', stops.map((x) => `${x.id}${x.seen ? '' : '(hidden!)'}${x.ring ? '' : '(no ring)'}`).join(' → '));
          const top = stops.filter((x) => x.inTop); const firstOut = stops.findIndex((x) => !x.inTop);
          const unseen = stops.filter((x) => !x.seen); const noRing = stops.filter((x) => !x.ring);
          const ordered = top.every((x, i) => i === 0 || x.x > top[i - 1].x) && stops.slice(firstOut).every((x) => !x.inTop);
          if (unseen.length || noRing.length || !ordered || top.length < 5) throw new Error(`the Tab order is not what the screen shows: ${JSON.stringify({ unseen, noRing, ordered, top: top.map((x) => x.id) })}`); }
        { const voc = JSON.parse(await js(`JSON.stringify({ group: [...document.querySelectorAll('#studio .s-list .s-group')].map((g) => g.textContent.trim()), row: document.querySelector('#studio .s-list [data-key="${a}"]')?.closest('.s-list > *')?.innerText ?? '', head: document.querySelector('#studio .s-thead .dim')?.innerText ?? '' })`));
          const groupOf = await js(`(() => { let g = null; for (const el of document.querySelectorAll('#studio .s-list > *')) { if (el.classList.contains('s-group')) g = el.textContent.trim(); if (el.querySelector?.('[data-key="${a}"]') || el.dataset?.key === '${a}') return g; } return g; })()`);
          // 3 (live: "ready to post" showed ⚠) the list marks only "needs you" with ⚠; ready to post is a ●
          const marks = JSON.parse(await js(`(() => { const was = studio.status; const ts = was.tickets.map((t) => ({ ...t }));
            ts[0].state = 'needs-you'; if (ts[1]) ts[1].state = 'awaiting-approval';
            studio.status = { ...was, tickets: ts }; renderStudio();
            const out = [...document.querySelectorAll('#studio .s-list .s-ticket')].map((b) => [ts.find((x) => x.key === b.dataset.key)?.state, b.querySelector('.g')?.textContent]);
            studio.status = was; renderStudio(); return JSON.stringify(out); })()`));
          const wrong = marks.filter(([st, g]) => (st === 'needs-you') !== (g === '⚠'));
          log('3 list marks:', marks.map((m) => m.join(' ')).join(', '));
          if (wrong.length || !marks.some(([st]) => st === 'needs-you') || !marks.some(([st]) => st === 'awaiting-approval')) throw new Error(`the list marks a ticket that does not need you with ⚠, or the reverse: ${JSON.stringify(wrong)}`);
          log('4b a stopped ticket, one vocabulary: group', groupOf, '| head:', voc.head.slice(0, 60));
          if (!/^DIDN'T FINISH/i.test(groupOf ?? '') || voc.group.some((g) => /^STOPPED/i.test(g)) || /\bstopped\b/i.test(voc.head.split('·')[0])) throw new Error(`a stopped ticket is not under "Didn't finish" everywhere: ${JSON.stringify({ groupOf, ...voc })}`); }
        { const pg = await page(); log('4 stopped card:', pg.pinKind, '|', pg.pin?.slice(0, 80), '|', pg.names.overview); if (pg.pins !== 1 || pg.pinKind !== 'recovery' || !/^Stopped by you its session is kept/.test(pg.pin) || (pg.pin.match(/stopped by you/gi) ?? []).length !== 1 || pg.names.overview !== "Overview, didn't finish") throw new Error(`a stopped ticket's Overview does not show the recovery card: ${JSON.stringify(pg)}`); }
        // 8 the recovery card: Continue (primary) and Start over, on the card only (the Will-test row
        // has none); it names the step it reached; Start over asks first and "Keep it" starts nothing
        {
          await controls(['Continue', 'Start over'], 'on the recovery card', '#studio #pin .runctl');
          const rec = JSON.parse(await js(`JSON.stringify({ row: document.querySelectorAll('#studio [data-runrow] .runctl button').length, primary: document.querySelector('#studio #pin .runctl [data-s=resume]')?.classList.contains('primary'), step: document.querySelector('#studio #pin .laststep')?.innerText ?? null })`));
          await click('#studio #pin [data-s=start-over]'); await until(`!!document.querySelector('#overlay [data-dlg]')`);
          const dlg = await js(`JSON.stringify({ text: document.querySelector('#overlay .dialog h3')?.textContent, buttons: [...document.querySelectorAll('#overlay button')].map((x) => x.textContent.trim()) })`);
          await click('#overlay [data-dlg=keep]'); await wait(300);
          const still = await js(`studio.status.tickets.find((t) => t.key === '${a}').state === 'stopped' && !studio.status.active`);
          log('8 recovery card:', JSON.stringify(rec), '| Start over asks:', dlg, '| Keep it starts nothing:', still);
          await shot('8-recovery-card');
          if (rec.row !== 0 || !rec.primary || !/^Stopped at: /.test(rec.step ?? '') || !new RegExp(`"text":"Start ${a} over\\?"`).test(dlg) || !/"buttons":\["Keep it","Start over"\]/.test(dlg) || !still) throw new Error(`the recovery card is not as designed: ${JSON.stringify({ rec, dlg, still })}`);
        }
        await js(`(async () => { for (const k of ${JSON.stringify([a, b])}) await window.lab.studio.requeue(studio.pid, k); await loadStatus(); renderStudio(); })()`);
        log('2 stopped the running one and the paused one; both queued again for the loop');
      }
      // 13a auto pick-up, switched on for the first time in a project: Test Lab says what it will do and what it uses,
      // and asks how results are posted, preselected from the project's permissions. "Not now" switches nothing on
      // and saves nothing, whatever was picked; the setting changes only with "Switch on"; the second time nothing is asked
      {
        const posting = () => js(`window.lab.studio.state().then((d) => d.projects.find((x) => x.id === studio.pid)).then((p) => Object.entries(p.workflow.permissions).filter(([, v]) => v === true).map(([a]) => a).join('+') || 'none')`);
        const dialog = () => js(`JSON.stringify((() => { const d = document.querySelector('#overlay .dialog'); return d ? { h: d.querySelector('h3').textContent, text: d.innerText.replace(/\\s+/g, ' '), radios: [...d.querySelectorAll('input[name=ap-post]')].map((i) => [i.value, i.closest('label').innerText.trim(), i.checked]), switches: [...d.querySelectorAll('[data-ap]')].map((b) => b.dataset.ap + ':' + b.getAttribute('aria-pressed')).join(' '), says: d.querySelector('#ap-says').innerText, buttons: [...d.querySelectorAll('[data-dlg]')].map((b) => b.textContent) } : null; })())`).then(JSON.parse);
        const sw = await js(`JSON.stringify({ label: document.querySelector('#autorun').innerText.trim(), title: document.querySelector('#autorun').title, line: document.querySelector('#status b').textContent })`);
        if (sw !== JSON.stringify({ label: 'auto pick-up', title: "Auto pick-up: Test Lab tests every ticket that matches the project's filter, one at a time, each in a Claude Code session of its own.", line: 'Auto pick-up off' })) throw new Error(`the switch is not named and explained as auto pick-up: ${sw}`);
        const before = await posting(); const queued = await js(`studio.status.tickets.filter((t) => t.state === 'queued').length`);
        await click('[data-s=toggle]'); await until(`!!document.querySelector('#overlay .dialog')`);
        const d1 = await dialog(); await shot('13a-auto-pickup-confirm');
        // in the smallest window its buttons are in view and every switch can be scrolled to
        { const size = win.getSize(); win.setSize(900, 560); await wait(400); const fit = await js(`JSON.stringify((() => { const d = document.querySelector('#overlay .dialog'); const seen = (e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; }; return { h: innerHeight, dialog: seen(d), yes: seen(d.querySelector('[data-dlg=yes]')), last: (d.querySelector('[data-ap=pr]').scrollIntoView({ block: 'center' }), seen(d.querySelector('[data-ap=pr]'))) }; })())`); await shot('13a-auto-pickup-small'); win.setSize(...size); await wait(400); await js(`document.querySelector('#overlay .dialog').scrollTop = 0`);
          log('13a in the smallest window:', fit); if (!/"dialog":true,"yes":true,"last":true/.test(fit)) throw new Error(`the auto pick-up confirm does not fit the smallest window: ${fit}`); }
        { const tiny = await small('#overlay'); if (tiny.length) throw new Error(`controls under 28px in the auto pick-up confirm: ${tiny.join(', ')}`); }
        // the full flow is ticked at first; each part goes by itself; "hold" is every switch off, and going back brings the choice back
        await click('#overlay [data-ap=comment]'); await click('#overlay [data-ap=pr]'); const p1 = await dialog(); const focus = await js(`document.activeElement?.id`);
        await click('#overlay input[value=hold]'); const p2 = await dialog(); await click('#overlay input[value=auto]'); const p3 = await dialog();
        await click('#overlay [data-ap=defects]'); await click('#overlay [data-ap=move]'); const p4 = await dialog(); await click('#overlay [data-ap=defects]'); const p5 = await dialog(); await shot('13a-auto-pickup-switches');
        log('13a the switches in the dialog:', JSON.stringify([p1, p2, p3, p4, p5].map((x) => [x.radios.map((r) => r[2]), x.switches, x.says])));
        const sw4 = (on) => ['defects', 'comment', 'move', 'pr'].map((a) => `${a}:${on.includes(a)}`).join(' '); const as = (x, auto, on) => x.radios[0][2] === auto && x.radios[1][2] === !auto && x.switches === sw4(on);
        if (!as(p1, true, ['defects', 'move']) || !as(p2, false, []) || !as(p3, true, ['defects', 'move']) || !as(p4, false, []) || !as(p5, true, ['defects']) || focus !== 'perm-ap-pr') throw new Error(`the choice and the switches do not follow each other: ${JSON.stringify([p1, p2, p3, p4, p5, focus])}`);
        if (!/^Without asking you: create bug tickets; .*By itself, once you approved the comment: move tickets\. Only after you approve: post comments on tickets and comment on pull requests\.$/.test(p1.says) || p2.says !== 'Every draft waits for your approval.') throw new Error(`the dialog does not say what goes by itself: ${JSON.stringify([p1.says, p2.says])}`);
        // a project that reports bugs in the comment: the switch says that runs file none, and offers nothing this dialog cannot do
        { await js(`(() => { const p = project(); window.__mode = p.practices.defects.mode; p.practices.defects.mode = 'comment'; })()`); await click('#overlay [data-ap=defects]'); await click('#overlay [data-ap=defects]'); const row = await js(`JSON.stringify({ on: document.querySelector('#overlay [data-ap=defects]').getAttribute('aria-pressed'), says: document.querySelector('#overlay [data-perm-row=defects]').innerText.replace(/\\s+/g, ' '), dead: !!document.querySelector('#overlay [data-perm-tickets]'), sum: document.querySelector('#ap-says').innerText })`); await js(`project().practices.defects.mode = window.__mode`); log('13a bugs in the comment:', row);
          if (!/"on":"true"/.test(row) || !/not filed as tickets/.test(row) || !/"dead":false/.test(row) || !/create tickets for bugs the coordinator proposes/.test(row)) throw new Error(`the dialog and a project with its bugs in the comment: ${row}`); }
        await click('#overlay [data-dlg=no]'); await wait(400);
        const afterNo = { on: await js(`studio.status.on`), posting: await posting(), asked: await js(`localStorage.getItem('autoPickupAsked:' + studio.pid)`) };
        await click('[data-s=toggle]'); await until(`!!document.querySelector('#overlay .dialog')`);
        const d2 = await dialog(); await click('#overlay input[value=hold]');
        await click('#overlay [data-dlg=yes]'); await until(`studio.status.on && !!studio.status.active`);
        const afterYes = { posting: await posting(), asked: await js(`localStorage.getItem('autoPickupAsked:' + studio.pid)`) };
        log('13a auto pick-up, first time:', JSON.stringify({ d1, afterNo, afterYes }));
        if (before !== 'none' || d1.h !== 'Switch auto pick-up on for SHOP?' || !new RegExp(`${queued === 1 ? '1 ticket is' : `${queued} tickets are`} queued now`).test(d1.text) || !/Jira is checked every \d+ minutes? for more/.test(d1.text) || !/Every run uses your Claude plan or API key/.test(d1.text) || !/each in a Claude Code session of its own/.test(d1.text)) throw new Error(`the confirm does not say what will happen: ${JSON.stringify(d1)}`);
        if (JSON.stringify(d1.radios) !== JSON.stringify([['auto', 'Post automatically', true], ['hold', 'Hold each draft for my approval', false]]) || d1.switches !== sw4(['defects', 'comment', 'move', 'pr']) || !/also in Settings → Permissions/.test(d1.text) || d1.buttons.join('|') !== 'Not now|Switch on') throw new Error(`the posting choice is not offered as designed, preselected from the setting: ${JSON.stringify(d1)}`);
        if (JSON.stringify(afterNo) !== JSON.stringify({ on: false, posting: 'none', asked: null })) throw new Error(`"Not now" switched something on or saved the choice: ${JSON.stringify(afterNo)}`);
        if (JSON.stringify(d2.radios.map((x) => x[2])) !== '[true,false]' || JSON.stringify(afterYes) !== JSON.stringify({ posting: 'none', asked: '1' })) throw new Error(`a choice from a cancelled dialog was kept, or "Switch on" changed a setting that was not chosen: ${JSON.stringify({ d2, afterYes })}`);
      }
      log('13 loop on picks up by itself:', await js(`studio.status.active.key + ' | ' + document.querySelector('#status').innerText.replace(/\\n/g, ' ').slice(0, 70)`));
      // a press counts for what the switch shows: the next one waits until the switch shows the last one
      const switched = (on) => until(`studio.status.on === ${on} && document.querySelector('[data-s=toggle]').getAttribute('aria-pressed') === '${on}'`);
      await click('[data-s=toggle]'); await switched(false);
      {
        // the second time nothing is asked; and a choice made in the dialog is saved by "Switch on" (asked again here by
        // forgetting that it was asked), then put back
        await click('[data-s=toggle]'); await until(`studio.status.on || !!document.querySelector('#overlay .dialog')`); await wait(400);
        const second = await js(`JSON.stringify({ dialog: !!document.querySelector('#overlay .dialog'), on: studio.status.on })`);
        await click('[data-s=toggle]'); await switched(false);
        await js(`localStorage.removeItem('autoPickupAsked:' + studio.pid)`);
        await click('[data-s=toggle]'); await until(`!!document.querySelector('#overlay .dialog')`);
        for (const x of ['defects', 'comment', 'pr']) await click(`#overlay [data-ap=${x}]`); await click('#overlay [data-dlg=yes]'); await switched(true);
        const perms = () => js(`window.lab.studio.state().then((d) => d.projects.find((x) => x.id === studio.pid)).then((p) => Object.entries(p.workflow.permissions).filter(([, v]) => v === true).map(([a]) => a).join('+') || 'none')`); const saved = await perms();
        // asked again with a switch on: it starts from that, and "hold" turns it off for the project
        await click('[data-s=toggle]'); await switched(false); await js(`localStorage.removeItem('autoPickupAsked:' + studio.pid)`); await click('[data-s=toggle]'); await until(`!!document.querySelector('#overlay .dialog')`);
        const again = await js(`document.querySelector('#overlay input[value=auto]').checked + ' ' + document.querySelector('#overlay [data-ap=move]').getAttribute('aria-pressed')`); await click('#overlay input[value=hold]'); await click('#overlay [data-dlg=yes]'); await switched(true); const held = await perms();
        await js(`(async () => { await window.lab.studio.on(studio.pid, false); await loadStudio(); await loadStatus(); renderStudio(); })()`); await wait(300);
        log('13a second time:', second, '| "move" switched on in it → permissions:', saved, '| asked again:', again, '| held →', held);
        if (second !== JSON.stringify({ dialog: false, on: true }) || saved !== 'move' || again !== 'true true' || held !== 'none') throw new Error(`the second switch-on asks again, or the switches were not saved with "Switch on" as shown: ${second} ${saved} ${again} ${held}`);
      }
      // 13 the Loop's lanes are named after the project's test environment (staging here); "trunk" shows nowhere
      {
        const lanes = await js(`(async () => { await window.lab.refresh(); await new Promise((r) => setTimeout(r, 800)); state.model = await window.lab.model(); return JSON.stringify(state.model.lanes.filter((l) => ['2', '3-trunk'].includes(l.id)).map((l) => [l.name, l.hint])); })()`);
        await js(`document.querySelector('#top .navtab[data-act=loop]').click()`); await wait(400);
        const shown = await js(`document.body.innerText`);
        await shot('13-loop-test-env'); await js(`document.querySelector('#top .navtab[data-act=studio]').click()`); await until(`studio.view !== 'loop'`);
        const env = await js(`(project()?.environments ?? []).find((e) => e?.name)?.name ?? null`);
        log('13 lanes named after the test env', env, ':', lanes, '| "trunk" on screen:', /trunk/i.test(shown));
        if (lanes !== JSON.stringify([[env, `Confirm on ${env}`], [`Rework on ${env}`, `Confirm a Rework on ${env}`]]) || /trunk/i.test(shown)) throw new Error(`the Loop still says trunk, or its lanes are not named after ${env}: ${lanes}`);
      }
      // 13 Settings → Project names the test environment; the Loop's lanes and the ticket's "lane:" link follow live, and
      // with the name "acceptance" no screen says trunk: the board, Projects, Settings and the setup
      {
        const lanesNow = () => js(`JSON.stringify(state.model.lanes.filter((l) => ['2', '3-trunk'].includes(l.id)).map((l) => l.name))`);
        // SHOP-102 waits to be confirmed on the test env in the project's own loop (its Jira status is one the loop
        // reads as "on the test env"; a Jira status the team named "In trunk" would be their data, shown as it is)
        { const P = path.join(T, 'prod1', 'repo', '.achilles', 'pipeline'); fs.mkdirSync(P, { recursive: true });
          fs.writeFileSync(path.join(P, 'watch.json'), JSON.stringify({ statuses: { 'SHOP-102': 'In production', 'OPS-7': 'In production' } })); fs.writeFileSync(path.join(P, 'inbox.jsonl'), JSON.stringify({ id: 'e-102', key: 'SHOP-102' }) + '\n' + JSON.stringify({ id: 'e-ops7', key: 'OPS-7' }) + '\n'); }
        await js(`(async () => { await window.lab.refresh(); await new Promise((r) => setTimeout(r, 600)); state.model = await window.lab.model(); studio.sel = 'SHOP-102'; studio.pane = 'overview'; renderStudio(); })()`);
        await until(`state.model.items.some((i) => i.ticket === 'SHOP-102' && i.lane === '2')`, 8000);
        await js(`openSettings()`); await until(`!!document.querySelector('#sheet [data-sheet-env]')`, 8000);
        const field = await js(`(() => { const i = document.querySelector('#sheet [data-sheet-env]'); return JSON.stringify({ label: i.labels?.[0]?.innerText ?? i.getAttribute('aria-label'), placeholder: i.placeholder, value: i.value }); })()`);
        await js(`(() => { const i = document.querySelector('#sheet [data-sheet-env]'); i.value = 'acceptance'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await until(`state.model.lanes.some((l) => l.name === 'acceptance')`, 8000);
        // editing the setup keeps the name (the builder carries it into the save)
        { const kept = await js(`(async () => { await loadStudio(); const b = newBuilder(studio.data.projects.find((p) => p.id === studio.pid)); return b.testEnv; })()`); log('13 edit setup keeps the name:', kept); if (kept !== 'acceptance') throw new Error(`editing the setup would drop the test env name: ${kept}`); }
        const lanes = await lanesNow();
        const inSettings = await js(`document.body.innerText`);
        // the open ticket page renames its lane link by itself (no redraw from here)
        await until(`/lane: acceptance/.test(document.querySelector('#studio [data-s=lane]')?.innerText ?? '')`, 8000);
        await js(`closeSheet()`);
        const link = await js(`(() => { const a = document.querySelector('#studio [data-s=lane]'); return a ? JSON.stringify({ text: a.innerText, lane: a.dataset.lane }) : null; })()`);
        const onProjects = await js(`document.body.innerText`);
        await js(`(() => { studio.builder ??= newBuilder(); renderStudio(); })()`); await wait(300);
        const inSetup = await js(`document.body.innerText`);
        await js(`(() => { studio.builder = null; renderStudio(); })()`);
        await js(`document.querySelector('#top .navtab[data-act=loop]').click()`); await wait(400);
        const onBoard = await js(`document.body.innerText`);
        await js(`document.querySelector('#top .navtab[data-act=studio]').click()`); await until(`studio.view !== 'loop'`);
        const trunk = { settings: /trunk/i.test(inSettings), projects: /trunk/i.test(onProjects), setup: /trunk/i.test(inSetup), board: /trunk/i.test(onBoard) };
        log('13 Settings field:', field, '| lanes after "acceptance":', lanes, '| lane link:', link, '| "trunk" on screen:', JSON.stringify(trunk));
        const f = JSON.parse(field);
        if (!/Test environment name/.test(f.label ?? '') || f.placeholder !== 'staging' || lanes !== JSON.stringify(['acceptance', 'Rework on acceptance']) || !link || !/^lane: /.test(JSON.parse(link).text) || /trunk/i.test(JSON.parse(link).text) || Object.values(trunk).some(Boolean)) throw new Error(`the test environment name does not rename everything: ${JSON.stringify({ field, lanes, link, trunk })}`);
        // the link opens the lane
        await js(`document.querySelector('#studio [data-s=lane]').click()`); await wait(400);
        const opened = await js(`JSON.stringify({ view: studio.view, lane: document.querySelector('#studio .s-loop .loop-row.on')?.dataset.lane ?? null })`);
        log('13 the lane link opens:', opened);
        if (JSON.parse(opened).view !== 'loop' || JSON.parse(opened).lane !== JSON.parse(link).lane) throw new Error(`the lane link does not open its lane: ${opened}`);
        // a ticket no project owns (OPS-7, in the loop's lanes) opens in the ticket page too, read-only, never the old side pane
        // a ticket this project has posted is out of the lanes (done), whatever the run's record still says
        { const posted = await js(`JSON.stringify(studio.status.tickets.filter((t) => ['posted', 'rejected', 'skipped'].includes(t.state)).map((t) => t.key))`);
          const inLanes = await js(`JSON.stringify([...document.querySelectorAll('#studio .s-loop [data-open-key]')].map((a) => a.dataset.openKey))`);
          const items = await js(`JSON.stringify(state.model.items.filter((i) => i.status !== 'done').map((i) => i.ticket))`);
          log('5b posted:', posted, '| loop items not done:', items, '| keys on the Loop:', inLanes);
          const both = JSON.parse(posted).filter((k) => JSON.parse(inLanes).includes(k)); if (both.length) throw new Error(`posted tickets still listed in the Loop's lanes: ${both}`); }
        await js(`document.querySelector('#studio .s-loop [data-open-key="OPS-7"]').click()`); await wait(600);
        const foreign = JSON.parse(await js(`JSON.stringify({ studio: studio.open, head: document.querySelector('#studio .s-thead')?.innerText.replace(/\\s+/g, ' ') ?? '', tabs: [...document.querySelectorAll('#studio [role=tab]')].map((b) => b.dataset.tab), side: !document.querySelector('#detail').hidden, run: !!document.querySelector('#studio .runctl') })`));
        await shot('13-foreign-ticket');
        // the page stands in from the edge, and the arrows and the numbers know its five tabs
        { const left = await js(`Math.round(document.querySelector('#studio [data-s=foreign-back]').getBoundingClientRect().left)`); await js(`document.querySelector('#studio [data-tab=overview]').click()`); await wait(150); await js(`document.querySelector('#studio [data-tab=overview]').focus()`); const on = () => js(`document.querySelector('#studio [role=tab][aria-selected=true]')?.dataset.tab`); const seen = [];
          for (const k of ['ArrowRight', 'ArrowLeft', 'ArrowLeft', 'ArrowRight', '2', '5', '6', '1']) { await key(k); await wait(120); seen.push(await on()); } log('4b left edge:', left, '| → ← ← → 2 5 6 1:', seen.join(' '));
          if (left < 12 || seen.join() !== 'scenarios,overview,docs,overview,scenarios,docs,docs,overview') throw new Error(`the page of a ticket no project owns: ${left} px, ${seen}`); }
        log('4 a ticket no project owns:', JSON.stringify(foreign));
        if (!foreign.studio || !/OPS-7/.test(foreign.head) || !/No project runs this ticket/.test(foreign.head) || foreign.side || foreign.run || JSON.stringify(foreign.tabs) !== JSON.stringify(['overview', 'scenarios', 'evidence', 'bugs', 'docs'])) throw new Error(`a ticket no project owns does not open in the ticket page: ${JSON.stringify(foreign)}`);
        await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); await wait(300);
        if (await js(`!!studio.foreign`)) throw new Error('Esc does not leave the ticket page of a ticket no project owns');
        await js(`(async () => { state.lane = null; await window.lab.studio.saveTestEnv({ pid: studio.pid, name: '' }); document.querySelector('#top .navtab[data-act=studio]').click(); })()`); await until(`studio.open && studio.view !== 'loop' && state.model.lanes.some((l) => l.name === 'staging')`, 8000);
      }
      // 3k every key the shortcuts list names works from Projects: j/k move, r is the run control, c the console, ","
      // Settings, Esc closes what is open; a key the list does not name does nothing there
      {
        await js(`(async () => { document.activeElement?.blur(); studio.pane = 'overview'; await loadStatus(); renderStudio(); })()`);
        await key('?'); const listed = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('#help-pop .kr')].map((r) => [...r.querySelectorAll('kbd')].map((k) => k.textContent).join(' ')))`)); await key('Escape');
        const rows = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('#studio .s-ticket')].map((b) => b.dataset.key))`));
        await js(`(() => { document.querySelector('#studio .s-ticket').click(); document.activeElement?.blur(); })()`); await until(`studio.sel === ${JSON.stringify(rows[0])}`);
        await key('j'); const j1 = await js(`studio.sel`); await key('ArrowDown'); const j2 = await js(`studio.sel`); await key('k'); const k1 = await js(`studio.sel`);
        // r goes to the ticket's first run control (play, pause or resume) and presses nothing: that takes Enter
        await js(`(() => { window.__rk = null; window.__rkStop = (e) => { const b = e.target.closest('[data-s]'); if (b?.closest('#studio .runctl')) { window.__rk = b.dataset.s; e.stopImmediatePropagation(); e.preventDefault(); } }; window.addEventListener('click', window.__rkStop, true); })()`);
        const ctl = () => js(`document.querySelector('#studio [data-runrow] .runctl button:not([data-s=stop])')?.dataset.s ?? null`);
        for (let i = 0; i < rows.length && !(await ctl()); i++) { await js(`document.querySelector('#studio .s-ticket[data-key="${rows[i]}"]').click()`); await wait(250); }
        await js(`document.activeElement?.blur()`);
        const want = await ctl(); await key('r'); const r = await js(`document.activeElement?.closest('.runctl') ? document.activeElement.dataset.s : null`); const pressed = await js(`window.__rk`); if (pressed) throw new Error(`r alone pressed the run control: ${pressed}`);
        await js(`window.removeEventListener('click', window.__rkStop, true)`);
        // c with no coordinator session opens nothing (no session, no console); the console harness presses c with one
        await key('c'); await wait(600); const c = await js(`!chat.open && document.querySelector('#chat').hidden`); const cEsc = true;
        await key(','); const comma = await until(`!document.querySelector('#sheet').hidden`); await js(`closeSheet()`); await wait(150);
        { const tiny = await small(); log('5h controls under 28px on Projects:', tiny.length ? tiny.join(', ') : 'none'); if (tiny.length) throw new Error(`controls under 28px: ${tiny.join(', ')}`); }
        { const fit = JSON.parse(await js(`JSON.stringify((() => { const e = document.querySelector('#status'); return { sw: e.scrollWidth, cw: e.clientWidth, text: e.innerText.replace(/\\s+/g, ' ') }; })())`)); log('5s the status line fits:', fit.sw <= fit.cw, fit.text); if (fit.sw > fit.cw) throw new Error(`the status line is cut off: ${JSON.stringify(fit)}`); }
        log('3k shortcuts listed:', listed.join(' | '), '| j:', j1, 'ArrowDown:', j2, 'k:', k1, '| r goes to:', r, '(the first control is', want + ') | c without a session opens nothing:', c, '| , opens Settings:', comma);
        const keysShown = listed.join(' ');
        if (!/j k/.test(keysShown) || !/\br\b/.test(keysShown) || !/\bc\b/.test(keysShown) || !keysShown.includes(',') || /\bp\b|↵/.test(keysShown)) throw new Error(`the shortcuts list does not match what works in Projects: ${keysShown}`);
        if (j1 !== rows[1] || j2 !== rows[2] || k1 !== rows[1] || !want || r !== want || !c || !cEsc || !comma) throw new Error(`a listed shortcut does nothing in Projects: ${JSON.stringify({ rows, j1, j2, k1, r, want, c, cEsc, comma })}`);
      }
      await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true }))`); log('14 app shortcut while projects is open is ignored:', await js(`state.view === 'list' && studio.open`));
      await js(`(() => { const s = document.querySelector('#top [data-s-change=project]'); s.value = '__edit'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await until(`!!studio.builder?.disc`, 8000); log('15 edit setup reopens at:', await stepName(), '| trigger kept:', await js(`studio.builder.wf.trigger.join()`));
      // 16 notifications (recorded by the stand-in, never shown): a draft ready for approval notified once per draft, and
      // clicking it opens that ticket in Projects
      { const ns = global.testLabNotifications ?? []; const ready = ns.filter((n) => /ready for your approval|the draft needs a look/.test(n.title));
        const seen = ns.map((n) => `${n.title}|${n.body}`); const twice = seen.filter((x, i) => seen.indexOf(x) !== i);
        log('16 notifications:', ns.length, '|', ns.map((n) => n.title).slice(0, 6).join(' / '), '| repeated:', twice.length);
        if (!ready.length) throw new Error('a draft ready for approval did not notify');
        if (twice.length) throw new Error(`a notification repeated: ${twice[0]}`);
        const key = ready[0].title.split(':')[0];
        await js('closeStudio()'); await wait(200); ready[0].emit('click');
        await until(`studio.open && studio.sel === ${JSON.stringify(key)}`, 6000);
        log('16b clicked it → Projects opened at', await js('studio.sel')); }
    } catch (err) { log('FAILED', err.stack ?? err); await shot('failed').catch(() => {}); }
    app.quit();
  });
};
