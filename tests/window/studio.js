// Driven by tests/window.js; fictional data only.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app, getProduct = () => null) => {
  const T = process.env.T;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const shot = async (name) => { await require('./capture')(win); await wait(300); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `studio-${name}.png`), (await require('./capture')(win)).toPNG()); };
  const click = (sel) => js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return false; b.click(); return true; })()`);
  const fill = (sel, v, ev = 'input') => js(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); if (!i) return false; i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event(${JSON.stringify(ev)}, { bubbles: true })); return true; })()`);
  const until = async (code, ms = 30_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code); if (v) return v; await wait(120); } throw new Error(`timed out: ${code.slice(0, 80)}`); };
  const stepName = () => js(`document.querySelector('.s-steps .on')?.textContent`);
  // 1v one vocabulary on the ticket list and the ticket's own cards: bug, post, needs you, didn't finish. The comment
  // and the bugs' own text (what the run wrote, in text boxes), logs and chats are not Test Lab's words and are skipped.
  const vocab = async (where, must = []) => {
    const r = JSON.parse(await js(`(() => { const root = document.querySelector('#studio'); const c = root.cloneNode(true); c.querySelectorAll('textarea, input, select, .md, .t-chat, .s-log, pre, .s-builder').forEach((x) => x.remove()); const t = c.textContent; return JSON.stringify({ bad: [/defect/i, /bug tickets?/i, /Rework under/, /waiting for you/i, /ACTION NEEDED/i, /asked you/i, /interrupted/i, /did not finish/i, /ready for approval/i, /approve and send/i, /file this bug/i].filter((re) => re.test(t)).map(String), missing: ${JSON.stringify(must.map(String))}.filter((re) => !new RegExp(re.slice(1, re.lastIndexOf('/')), re.slice(re.lastIndexOf('/') + 1)).test(t)) }); })()`));
    log(`1v vocabulary at ${where}:`, JSON.stringify(r));
    if (r.bad.length || r.missing.length) throw new Error(`old words, or missing words, at ${where}: ${JSON.stringify(r)}`);
  };
  // 4 the ticket page: its tablist, the panel shown and the one state card
  const TAB_ORDER = 'overview,activity,assistant,scenarios,evidence,bugs,docs';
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
    const c = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('${at} button')].map((b) => { const r = b.getBoundingClientRect(); return { label: b.getAttribute('aria-label'), title: b.title, text: b.innerText.trim(), svg: !!b.querySelector('svg[aria-hidden="true"]'), w: Math.round(r.width), h: Math.round(r.height) }; }))`));
    log(`2 run controls ${where}:`, c.map((x) => `${x.label} ${x.w}x${x.h}`).join(', '));
    if (c.map((x) => x.label).join() !== want.join() || c.some((x) => x.label !== x.title || x.text || !x.svg || x.w < 28 || x.h < 28)) throw new Error(`run controls ${where} should be ${want.join(', ')}, icon-only and at least 28px: ${JSON.stringify(c)}`);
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
      await controls(['Run'], 'on a queued ticket');
      // 3 the header: the wordmark, one status line, auto-run as the only global switch, ? and ⚙; no footer
      {
        const h = JSON.parse(await js(`(() => { const b = document.querySelector('#top .brand'); const lab = b?.querySelector('.lab'); const probe = (v) => { const d = document.createElement('span'); d.style.color = v; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; }; return JSON.stringify({ role: b?.getAttribute('role'), label: b?.getAttribute('aria-label'), text: b?.textContent.trim(), lab: lab?.textContent, labAccent: lab && getComputedStyle(lab).color === probe('var(--accent)'), testText: b && getComputedStyle(b).color === probe('var(--text)'), status: document.querySelectorAll('#top #status').length, statusText: document.querySelector('#top #status')?.textContent.replace(/\\s+/g, ' ').trim(), switches: [...document.querySelectorAll('#top [aria-pressed]')].map((x) => x.id), keys: !!document.querySelector('#keys'), help: document.querySelector('#top [aria-label="Shortcuts"]')?.title, gear: document.querySelector('#top [aria-label="Settings"]')?.getAttribute('aria-expanded') }); })()`));
        log('3 header:', JSON.stringify(h));
        if (h.role !== 'img' || h.label !== 'Test Lab' || h.text !== 'TESTLAB' || h.lab !== 'LAB' || !h.labAccent || !h.testText) throw new Error(`the wordmark is not TEST + LAB in the accent: ${JSON.stringify(h)}`);
        if (h.status !== 1 || !/^● ?Auto-run off\b/.test(h.statusText) || !/Jira (just now|\d|not checked|not reachable)/.test(h.statusText)) throw new Error(`the header has no single status line: ${JSON.stringify(h)}`);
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
        if (!/"exp":"true"/.test(open) || !/Test Lab \d+\.\d+\.\d+/.test(open) || !/Achilles/.test(open) || !/"update":"(true|false)"/.test(open) || back !== JSON.stringify({ exp: 'false', sheet: false, studio: true, sel: 'SHOP-101' })) throw new Error(`⚙ does not toggle Settings, or Settings lacks the version and auto-update: ${open} ${back}`);
      }
      await click('[data-s=run]'); await until(`studio.status.active?.requests.some(r => r.kind === 'permission')`); await wait(300);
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
      { const labels = await js(`JSON.stringify(STATE_LABEL)`); log('1v state names:', labels); const L = JSON.parse(labels); if (L['needs-you'] !== 'needs you' || L.failed !== "didn't finish" || L.interrupted !== "didn't finish" || L['awaiting-approval'] !== 'ready to post') throw new Error(`state names are not the one vocabulary: ${labels}`); }
      {
        await js(`(() => { studio.sel = 'SHOP-101'; renderStudio(); })()`); // 8i borrowed the selection
        const pg = await page(); log('4 ticket page asking permission:', JSON.stringify(pg));
        tabsOk(pg, 'overview', 'while the run asks');
        if (pg.names.overview !== 'Overview, needs your answer' || pg.pins !== 1 || pg.pinKind !== 'question' || !/May it do this\?/.test(pg.pin) || !pg.runrow) throw new Error(`Overview does not hold the question as its one card: ${JSON.stringify(pg)}`);
        const row = await js(`document.querySelector('#studio .s-ticket[data-key="SHOP-101"]').innerText.replace(/\\s+/g, ' ')`);
        log('4 list row:', row);
        if (!/needs you/.test(row) || /May it|allow/i.test(row)) throw new Error(`the list row repeats the question: ${row}`);
        // keyboard: arrows, End, Home on the tablist; 1–7 anywhere on the page
        await js(`document.querySelector('#studio [role=tab][data-tab=overview]').focus()`);
        await key('ArrowRight'); await key('ArrowRight'); const a = await page();
        await key('End'); const b = await page(); await key('ArrowRight'); const wrap = await page();
        await key('Home'); const c = await page(); await key('ArrowLeft'); const back = await page();
        await js(`document.activeElement.blur()`); await key('5'); const five = await page(); await key('1'); const one = await page();
        const got = [a, b, wrap, c, back, five, one].map((x) => `${x.selected}/${x.focused}`).join(' ');
        log('4 keys (→→ End → Home ← 5 1):', got);
        if (got !== 'assistant/assistant docs/docs overview/overview overview/overview docs/docs evidence/null overview/null') throw new Error(`the tablist does not follow the keys: ${got}`);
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
      // 8d no coordinator session: no console and no pill (step 10). The project's run is followed and told things in
      // its ticket's Activity (the say box), so nothing here offers the old run console
      const conTab = await js(`(async () => { const opened = await openChat(); return JSON.stringify({ button: !!document.querySelector('#top [data-act=console]'), pill: !document.querySelector('#health')?.hidden, opened, open: chat.open, drawer: !document.querySelector('#chat').hidden, runLog: !!document.querySelector('#run-con-log') }); })()`);
      log('8d without a coordinator session:', conTab);
      if (conTab !== JSON.stringify({ button: false, pill: false, opened: false, open: false, drawer: false, runLog: false })) throw new Error(`a console or pill shows without a coordinator session: ${conTab}`);
      // 8h the ticket's own Activity tab shows that ticket's project run (the agent's messages and its Achilles delegation)
      const actTab = await js(`(async () => { await openTicket('SHOP-101'); document.querySelector('#detail .tabs [data-tab=activity]').click(); await new Promise((r) => setTimeout(r, 1500)); const el = document.querySelector('#t-actlog'); const txt = el?.innerText ?? ''; return JSON.stringify({ tabs: [...document.querySelectorAll('#detail .tabs [data-tab]')].map((b) => b.dataset.tab).join(','), head: document.querySelector('.t-act > .faint')?.innerText, runs: document.querySelectorAll('.t-act [data-tc=run]').length, delegated: /delegated/i.test(txt), waiting: /asked you/.test(txt) }); })()`);
      await js(`(() => { studio.open = false; renderStudio(); })()`); await wait(300); await shot('8h-ticket-activity');
      await js(`(async () => { document.querySelector('#detail .tabs [data-tab=assistant]').click(); await askTicket('SHOP-101', 'Why is the run waiting?'); })()`); await wait(300); await shot('8h-board-assistant'); await js(`(() => { studio.open = true; renderStudio(); })()`);
      log('8h ticket activity follows its run:', actTab);
      if (!/assistant,activity"/.test(actTab) || !/SHOP · the runs of SHOP-101/.test(actTab) || !/"runs":1/.test(actTab) || !/"delegated":true/.test(actTab)) throw new Error(`the ticket's activity tab does not follow its run: ${actTab}`);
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
      // 8j the ticket's assistant (Projects pane): it answers from the ticket's context (here, the fixture Achilles
      // report, with the account password masked) through a claude without tools, and its message for the testing
      // agent goes to the running run only after a yes
      const asst = await js(`(async () => { document.querySelector('#studio [data-s=pane][data-pane=assistant]').click(); await new Promise((r) => setTimeout(r, 800)); const ctx = paneOf('SHOP-101')?.querySelector('.t-ctx')?.innerText.replace(/\\n/g, ' ') ?? ''; await askTicket('SHOP-101', 'What did the testing find?'); const box = paneOf('SHOP-101'); const text = box.querySelector('.t-log').innerText; const btn = box.querySelector('[data-tc=send-agent]'); return JSON.stringify({ ctx: ctx.slice(0, 220), report: /qa-fixture1\\/reports\\/repro-f1.md: The basket total drops the delivery fee/.test(text), masked: !text.includes('hunter2-fixture') && /signed in with ••••••/.test(text), tools: /Tools: none/.test(text), state: (/State: ([^.]*)/.exec(text) ?? [])[1], button: btn?.innerText }); })()`);
      await shot('8j-ticket-assistant');
      log('8j ticket assistant:', asst);
      if (!/"report":true,"masked":true,"tools":true/.test(asst) || !/"button":"send to the running agent →"/.test(asst) || !/Achilles run folder/.test(asst)) throw new Error(`the ticket assistant does not answer from the ticket's context: ${asst}`);
      const sent = await js(`(async () => { paneOf('SHOP-101').querySelector('[data-tc=send-agent]').click(); await new Promise((r) => setTimeout(r, 200)); const confirm = paneOf('SHOP-101').querySelector('.c-confirm')?.innerText.replace(/\\n/g, ' ').slice(0, 80); paneOf('SHOP-101').querySelector('[data-tc=yes]').click(); await new Promise((r) => setTimeout(r, 1200)); const ev = await window.lab.studio.events(studio.pid, studio.status.active.runId); return JSON.stringify({ confirm, note: chatOf('SHOP-101').msgs.at(-1).text, reached: ev.events.some((e) => e.kind === 'you' && /Re-test step 3/.test(e.text ?? '')) }); })()`);
      log('8j message for the running agent:', sent);
      if (!/"confirm":"Send this to the running agent\?/.test(sent) || !/"reached":true/.test(sent)) throw new Error(`the assistant's message does not reach the running agent after a yes: ${sent}`);
      // 8l typing in the assistant while the Projects view re-renders (a live run updates it every few seconds) and
      // while the assistant repaints: the cursor stays where it was, so the next letter lands there and not at the start
      const caret = await js(`(async () => {
        const box = () => document.querySelector('#studio .t-chat[data-key="SHOP-101"] #ticket-in');
        const type = (ch) => { const t = box(); const at = t.selectionStart; t.value = t.value.slice(0, at) + ch + t.value.slice(t.selectionEnd); t.selectionStart = t.selectionEnd = at + ch.length; t.dispatchEvent(new Event('input', { bubbles: true })); };
        const t = box(); t.focus(); t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true }));
        for (const ch of 'are you screen recording') type(ch);
        renderStudio(); type('?');
        const end = box().value;
        box().setSelectionRange(4, 7); renderStudio(); type('they');
        const mid = box().value;
        box().setSelectionRange(3, 3); paintAssistant('SHOP-101'); type(',');
        const paint = box().value;
        const r = { end, mid, paint, focused: document.activeElement === box() };
        box().value = ''; box().dispatchEvent(new Event('input', { bubbles: true }));
        return JSON.stringify(r);
      })()`);
      log('8l typing through re-renders:', caret);
      if (caret !== JSON.stringify({ end: 'are you screen recording?', mid: 'are they screen recording?', paint: 'are, they screen recording?', focused: true })) throw new Error(`re-renders move the cursor in the assistant box: ${caret}`);
      await js(`(() => { studio.pane = 'overview'; renderStudio(); })()`);
      await click('[data-s=allow]'); await until(`studio.status.active?.requests.some(r => r.kind === 'question')`); await wait(300);
      log('  then a question:', await js(`document.querySelector('#studio .s-req').innerText.replace(/\\n/g, ' ').slice(0, 110)`));
      { const pg = await page(); log('4 the question is the one card:', pg.pins, pg.pinKind, pg.pin?.slice(0, 60)); if (pg.pins !== 1 || pg.pinKind !== 'question' || !/Which environment/.test(pg.pin) || pg.names.overview !== 'Overview, needs your answer') throw new Error(`the question is not Overview's one card: ${JSON.stringify(pg)}`); }
      // 8n several questions at once: a pick survives the redraw a run event causes, and the run gets nothing until all are answered
      const multi = await js(`(async () => {
        const fake = { id: 'fake-2q', kind: 'question', questions: [{ question: 'Q one?', options: [{ label: 'a', description: '' }, { label: 'b', description: '' }] }, { question: 'Q two?', options: [{ label: 'c', description: '' }] }] };
        studio.status.active.requests.push(fake); renderStudio();
        document.querySelector('#studio [data-s=choose][data-id="fake-2q"][data-label="a"]').click();
        await new Promise((r) => setTimeout(r, 200));
        await loadStatus(); studio.status.active.requests.push(fake); renderStudio();
        const btn = document.querySelector('#studio [data-s=choose][data-id="fake-2q"][data-label="a"]');
        const box = btn.closest('.s-req');
        const r = { kept: btn.classList.contains('primary'), progress: /1 of 2 answered/.test(box.innerText), open: !!document.querySelector('#studio [data-s=choose][data-id="fake-2q"][data-label="c"]') };
        delete studio.picks['fake-2q']; await loadStatus(); renderStudio();
        return JSON.stringify(r);
      })()`);
      log('8n a pick survives a redraw:', multi);
      if (multi !== JSON.stringify({ kept: true, progress: true, open: true })) throw new Error(`a partly answered question set is lost on redraw: ${multi}`);
      // 8o one at a time: type an answer, press its "answer", then pick the next; the first is kept (✓, 1 of 2) and the
      // second sends both. A fake request, so the send ends in "no longer open": proof it was attempted with both.
      const oneByOne = await js(`(async () => {
        const fake = { id: 'fake-1by1', kind: 'question', questions: [{ question: 'First?', options: [{ label: 'x', description: '' }] }, { question: 'Second?', options: [{ label: 'y', description: '' }] }] };
        const push = () => { if (!studio.status.active.requests.some((r) => r.id === fake.id)) studio.status.active.requests.push(fake); renderStudio(); };
        push();
        const box = document.querySelector('#studio [data-answer="fake-1by1:0"]'); box.value = 'typed first'; box.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('#studio [data-s=answer-text][data-id="fake-1by1"][data-q="0"]').click();
        await new Promise((r) => setTimeout(r, 200)); await loadStatus(); push();
        const blk = document.querySelector('#studio [data-answer="fake-1by1:0"]').closest('.s-req');
        const after1 = { kept: document.querySelector('#studio [data-answer="fake-1by1:0"]').value === 'typed first', count: /1 of 2 answered/.test(blk.innerText), sent: !!studio.note };
        document.querySelector('#studio [data-s=choose][data-id="fake-1by1"][data-label="y"]').click();
        await new Promise((r) => setTimeout(r, 400));
        const after2 = { sent: /no longer open/.test(studio.note ?? '') };
        delete studio.picks['fake-1by1']; for (const k of Object.keys(studio.drafts)) if (k.startsWith('fake-1by1')) delete studio.drafts[k]; studio.note = null; await loadStatus(); renderStudio();
        return JSON.stringify({ after1, after2 });
      })()`);
      log('8o answering one question at a time:', oneByOne);
      if (oneByOne !== JSON.stringify({ after1: { kept: true, count: true, sent: false }, after2: { sent: true } })) throw new Error(`answering one question at a time does not work: ${oneByOne}`);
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
      // 8m the same question on the board's ticket page, answerable there: a question is never reachable from one view only
      const boardAsk = await js(`(async () => { const was = state.ticket; state.ticket = 'SHOP-101'; await refreshRunCtl('SHOP-101'); const h = askHtml(); state.ticket = was; state.runCtl = null; return JSON.stringify({ waiting: h.includes('The run needs you'), option: /data-act="ask-choose"[^>]*data-label="staging"/.test(h) }); })()`);
      log('8m board shows the question:', boardAsk);
      if (boardAsk !== JSON.stringify({ waiting: true, option: true })) throw new Error(`the board ticket page does not show the run's question: ${boardAsk}`);
      await js(`(() => { studio.pane = 'overview'; renderStudio(); })()`);
      await click('[data-s=choose][data-label=staging]'); await until(`!!document.querySelector('[data-draft]')`); await wait(300);
      { const pg = await page(); log('4 after answering, the draft is the one card:', pg.pins, pg.pinKind, JSON.stringify(pg.names)); tabsOk(pg, 'overview', 'with a draft'); if (pg.pins !== 1 || pg.pinKind !== 'draft' || pg.names.overview !== 'Overview, ready to post') throw new Error(`the draft did not replace the question as Overview's one card: ${JSON.stringify(pg)}`); }
      log('9 draft waits:', await js(`document.querySelector('.s-draft').innerText.replace(/\\n/g, ' ').slice(0, 170)`), '| Jira writes so far:', JSON.stringify(await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()));
      await shot('9-draft'); await vocab('a draft ready to post', [/ready to post/i, /\bpost/i]);
      // 9a the same for the draft: a re-render while editing in the middle keeps the cursor there
      const draftCaret = await js(`(() => { const t = document.querySelector('[data-draft]'); t.focus(); const was = t.value; t.setSelectionRange(5, 5); renderStudio(); const n = document.querySelector('[data-draft]'); return JSON.stringify({ at: n.selectionStart, focused: document.activeElement === n, same: n.value === was }); })()`);
      log('9a draft cursor through a re-render:', draftCaret);
      if (draftCaret !== JSON.stringify({ at: 5, focused: true, same: true })) throw new Error(`a re-render moves the cursor in the draft: ${draftCaret}`);
      // 2 a finished ticket offers Run again; with a draft waiting it asks first, and "Keep the draft" changes nothing
      await controls(['Run again'], 'with a draft ready to post');
      { const sha0 = await js(`studio.status.tickets.find((t) => t.key === 'SHOP-101').draft.sha`);
        await click('#studio [data-runrow] [aria-label="Run again"]'); await until(`!!document.querySelector('#overlay [role=dialog]')`);
        const dlg = await js(`JSON.stringify({ text: document.querySelector('#overlay [role=dialog]').innerText.replace(/\\s+/g, ' ').slice(0, 160), buttons: [...document.querySelectorAll('#overlay [role=dialog] button')].map((b) => b.textContent.trim()) })`);
        await shot('2-run-again-confirm');
        await click('#overlay [data-dlg=keep]'); await wait(300);
        const after = await js(`(async () => { await loadStatus(); const t = studio.status.tickets.find((t) => t.key === 'SHOP-101'); return JSON.stringify({ state: t.state, same: t.draft.sha === ${JSON.stringify(sha0)}, open: !!document.querySelector('#overlay [role=dialog]') }); })()`);
        log('2 run again with a draft waiting:', dlg, '| keep the draft:', after);
        if (!/Keep the draft/.test(dlg) || !/Discard and run again/.test(dlg) || after !== JSON.stringify({ state: 'awaiting-approval', same: true, open: false })) throw new Error(`run again does not confirm, or keeping the draft changed it: ${dlg} ${after}`); }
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
        if (lbl !== 'Post comment, move to Tested' || items !== JSON.stringify(['Comment on SHOP-101 with 1 file', 'Move SHOP-101 to Tested'])) throw new Error(`the post button or its confirm does not say what is sent: ${lbl} ${items}`); }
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
      } await wait(300);
      const writes = await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json();
      log('10 after approval Jira got:', writes.map((w) => `${w.kind} ${w.key}${w.to ? ` -> ${w.to}` : ''}`).join(', '), '| edited line included:', JSON.stringify(writes[0].body).includes('Checked by a person'), '|', await js(`document.querySelector('#studio #pin').innerText.replace(/\\n/g, ' ')`));
      { const pg = await page(); const fpWant = await js(`(() => { const x = studio.status.tickets.find((t) => t.key === 'SHOP-101').posted.sha; return 'draft ' + x.slice(0, 4) + '·' + x.slice(4, 8); })()`); const fpShown = await js(`document.querySelector('#studio #pin .fp')?.textContent ?? null`); log('4 posted card:', pg.pins, pg.pinKind, pg.pin?.slice(0, 60), '| fingerprint:', fpShown); if (fpShown !== fpWant || pg.pins !== 1 || pg.pinKind !== 'posted' || !/^Posted/.test(pg.pin) || pg.names.overview !== 'Overview') throw new Error(`a posted ticket's Overview does not show the posted record: ${JSON.stringify(pg)}`); }
      await shot('10-posted'); await vocab('a posted ticket', [/posted/i]); await controls(['Run again'], 'on a posted ticket');
      // 8k after the run, the same message offers to continue the finished run in its own session, behind a yes that
      // says the new draft still waits for approval (cancelled here, so the steps below keep their state)
      const follow = await js(`(async () => { document.querySelector('#studio [data-s=pane][data-pane=assistant]').click(); await new Promise((r) => setTimeout(r, 600)); await askTicket('SHOP-101', 'Have it re-test step 3.'); const box = paneOf('SHOP-101'); const btn = [...box.querySelectorAll('[data-tc=send-agent]')].at(-1); const label = btn?.innerText; btn?.click(); await new Promise((r) => setTimeout(r, 200)); const confirm = paneOf('SHOP-101').querySelector('.c-confirm')?.innerText.replace(/\\n/g, ' '); paneOf('SHOP-101').querySelector('[data-tc=no]').click(); studio.pane = 'activity'; renderStudio(); return JSON.stringify({ label, confirm: confirm?.slice(0, 400), state: studio.status.tickets.find((t) => t.key === 'SHOP-101').state }); })()`);
      log('8k follow-up on a finished run:', follow);
      if (!/"label":"continue the run with this →"/.test(follow) || !/Nothing reaches Jira until you approve that draft/.test(follow) || !/"state":"posted"/.test(follow)) throw new Error(`a finished run is not offered a follow-up behind approval: ${follow}`);
      // 8q the ticket assistant proposes a bug (its propose_bug tool, as its session gets it): it waits in the ticket's
      // approval queue in Projects, marked as the assistant's and editable, and nothing reaches Jira; "don't post" puts
      // the posted ticket back as it was
      {
        const { bugTool } = require(path.join(__dirname, '..', '..', 'src', 'product', 'ticket-agent.js'));
        const product = getProduct(); const pidW = product.projects.all().projects[0].id;
        const postedView = await js(`(async () => { const was = state.ticket; state.ticket = 'SHOP-101'; await refreshRunCtl('SHOP-101'); const h = verdictHtml(); state.ticket = was; state.runCtl = null; return JSON.stringify({ posted: /posted/.test(h), waits: /nothing is posted yet/.test(h) }); })()`);
        if (postedView !== JSON.stringify({ posted: true, waits: false })) throw new Error(`a posted ticket still reads as waiting for approval: ${postedView}`);
        const writes0 = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).length;
        const tool = bugTool({ pipeline: product.pipeline, pid: pidW, key: 'SHOP-101' });
        const r = await tool.handler({ summary: 'Basket total drops the delivery fee after a coupon', steps: ['Add an item', 'Apply SAVE10', 'Open checkout'], expected: 'The delivery fee stays in the total.', actual: 'The total drops the delivery fee.', environment: 'staging, signed in as ADMIN_USERNAME', build: 'main 412', severity: 'medium', origin: 'pre-existing', evidence: [`${T}/prod1/repo/.achilles/runs/qa-fixture1/evidence/checkout.webm`, '/etc/hosts'] });
        log('8q propose_bug answers:', r.text.slice(0, 220));
        if (r.isError || !/approval queue/.test(r.text) || !/Projects → /.test(r.text)) throw new Error(`the tool did not queue the bug: ${r.text}`);
        await js(`(async () => { studio.sel = 'SHOP-101'; studio.pane = 'overview'; await loadStatus(); renderStudio(); })()`);
        await until(`!!document.querySelector('#studio .s-draft[data-by=assistant]')`);
        const q = await js(`JSON.stringify((() => { const d = document.querySelector('#studio .s-draft[data-by=assistant]'); return { head: d.querySelector('b').textContent, chip: d.querySelector('.s-defect .chip')?.textContent, summary: d.querySelector('[data-defect-summary="0"]').value, filed: d.querySelector('.s-defect .faint').textContent, evidence: /checkout\.webm/.test(d.innerText), notAttached: /hosts/.test(d.innerText), approve: d.querySelector('[data-s=approve]').textContent, body: /Origin: pre-existing/.test(d.querySelector('[data-defect-body="0"]').value) }; })())`);
        log('8q the approval queue shows:', q); await shot('8q-assistant-bug'); await vocab('a bug proposed by the assistant', [/\bbug under SHOP-101/]);
        if (q !== JSON.stringify({ head: 'Proposed by the ticket assistant.', chip: 'proposed by the assistant', summary: 'Basket total drops the delivery fee after a coupon', filed: 'bug under SHOP-101 · pre-existing', evidence: true, notAttached: true, approve: 'File 1 bug', body: true })) throw new Error(`the proposed bug does not show as a draft to review: ${q}`);
        // editable, and the edit survives a redraw
        await fill('[data-defect-summary="0"]', 'Delivery fee dropped from the total after a coupon'); await js(`renderStudio()`);
        const kept = await js(`document.querySelector('[data-defect-summary="0"]').value`);
        if (kept !== 'Delivery fee dropped from the total after a coupon') throw new Error(`an edit to the proposed bug is lost on redraw: ${kept}`);
        const page = await js(`(async () => { const was = state.ticket; state.ticket = 'SHOP-101'; await refreshRunCtl('SHOP-101'); const h = verdictHtml(); state.ticket = was; state.runCtl = null; return JSON.stringify({ proposed: /BUGS PROPOSED BY THE ASSISTANT/.test(h), waits: /nothing is posted yet/.test(h), open: /review, edit and post/.test(h) }); })()`);
        log('8q the ticket page:', page);
        if (page !== JSON.stringify({ proposed: true, waits: true, open: true })) throw new Error(`the ticket page does not point at the proposed bug: ${page}`);
        const writes1 = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).length;
        if (writes1 !== writes0) throw new Error('proposing a bug reached Jira');
        await click('#studio [data-s=reject]'); await until(`studio.status.tickets.find(t => t.key === 'SHOP-101').state === 'posted' && !document.querySelector('#studio .s-draft[data-by=assistant]')`);
        log('8q nothing reached Jira (writes', writes0, '->', writes1, '); "don\'t post" put SHOP-101 back to posted');
      }
      // 8s the assistant's chat: one propose_bug call is one step line that names the tool once, and a small wheel
      // scroll up in the chat survives a repaint while it is still answering
      {
        await js(`(async () => { studio.pane = 'assistant'; renderStudio(); await new Promise((r) => setTimeout(r, 400)); const c = chatOf('SHOP-101'); c.busy = true; for (let i = 0; i < 60; i++) c.msgs.push({ role: 'note', text: 'earlier line ' + i }); c.msgs.push({ role: 'bot', key: 'SHOP-101', text: '', streaming: true }); paintAssistant('SHOP-101'); })()`);
        win.webContents.send('ticket-chat-event', { key: 'SHOP-101', kind: 'tool', agent: null, tool: 'mcp__testlab__propose_bug', text: 'Remove icons have no accessible name', id: 'tu1' });
        await wait(300);
        const steps = await js(`JSON.stringify([...paneOf('SHOP-101').querySelectorAll('.msg.bot:last-of-type .t-steps div')].map((d) => d.textContent))`);
        log('8s one tool call in the chat:', steps);
        if (steps !== JSON.stringify(['› propose_bug: Remove icons have no accessible name'])) throw new Error(`a propose_bug call does not read as one step: ${steps}`);
        const at = JSON.parse(await js(`(() => { const l = document.querySelector('#studio .t-log'); l.scrollTop = l.scrollHeight; const r = l.getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), top: l.scrollTop, scrollable: l.scrollHeight > l.clientHeight + 100 }); })()`));
        for (let i = 0; i < 3; i++) { win.webContents.sendInputEvent({ type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: 10, canScroll: true }); await wait(80); }
        await wait(300); const moved = await js(`document.querySelector('#studio .t-log').scrollTop`);
        win.webContents.send('ticket-chat-event', { key: 'SHOP-101', kind: 'say', agent: null, text: 'Still answering.' }); await wait(200);
        await js(`paintAssistant('SHOP-101')`); await wait(150);
        const kept = await js(`document.querySelector('#studio .t-log').scrollTop`);
        await js(`(() => { const c = chatOf('SHOP-101'); c.busy = false; c.msgs = []; studio.pane = 'overview'; renderStudio(); })()`);
        const res = { scrollable: at.scrollable, wheelMoved: moved < at.top, kept: Math.abs(kept - moved) < 2 };
        log('8s wheel in the assistant chat, then a new line and a repaint:', JSON.stringify(res), `(top ${at.top} -> ${moved} -> ${kept})`);
        if (JSON.stringify(res) !== JSON.stringify({ scrollable: true, wheelMoved: true, kept: true })) throw new Error(`a small scroll in the assistant chat is undone: ${JSON.stringify(res)}`);
      }
      // 8t a long approval draft (four proposed bugs with evidence), the posted block and the assistant's chat below
      // it: the Projects pane scrolls up and down under the wheel, also after the chat's box took focus (which scrolls
      // the pane down to it), and the chat scrolls on its own
      {
        const { bugTool } = require(path.join(__dirname, '..', '..', 'src', 'product', 'ticket-agent.js'));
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
        // the chat is on Assistant: it scrolls on its own, and its box taking focus keeps the tab row in view
        await js(`(async () => { studio.pane = 'assistant'; renderStudio(); await new Promise((r) => setTimeout(r, 500)); const c = chatOf('SHOP-101'); for (let i = 0; i < 40; i++) c.msgs.push({ role: 'note', text: 'chat line ' + i }); paintAssistant('SHOP-101'); })()`);
        await wait(300);
        await js(`document.querySelector('#studio #ticket-in').focus()`); await wait(200);
        const tabsInView = await js(`(() => { const p = document.querySelector('#studio .s-pane').getBoundingClientRect(); const t = document.querySelector('#studio .tabrow').getBoundingClientRect(); return t.top >= p.top - 1 && t.bottom <= p.bottom; })()`);
        // the wheel goes where the chat is on screen: on a display shorter than the window's 940 px the chat's middle
        // would lie below the window's edge, where a wheel event reaches nothing
        await js(`document.querySelector('#studio .t-log').scrollIntoView({ block: 'nearest' })`); await wait(150);
        const chat = await geo('#studio .t-log');
        await wheel(chat.x, chat.y, 40); const chatUp = await geo('#studio .t-log');
        await wheel(chat.x, chat.y, -40); const chatDown = await geo('#studio .t-log');
        const res = { overflows: pane.max > 100, paneDown: down.top > pane.top, paneUp: up.top < down.top, tabsInView, chatUp: chatUp.top < chat.top, chatDown: chatDown.top > chatUp.top };
        log('8t long draft on Overview, chat on Assistant: both scroll both ways:', JSON.stringify(res), JSON.stringify({ pane: [pane.top, down.top, up.top, pane.max], chat: [chat.top, chatUp.top, chatDown.top] }));
        await js(`(() => { const c = chatOf('SHOP-101'); c.msgs = []; studio.pane = 'overview'; renderStudio(); })()`); await wait(200);
        await click('#studio [data-s=reject]'); await until(`studio.status.tickets.find(t => t.key === 'SHOP-101').state === 'posted'`);
        if (JSON.stringify(res) !== JSON.stringify({ overflows: true, paneDown: true, paneUp: true, tabsInView: true, chatUp: true, chatDown: true })) throw new Error(`the Projects pane or the chat does not scroll under the wheel: ${JSON.stringify(res)}`);
      }
      // 8u the chat shows Test Lab's own card for the bugs the assistant proposed, from the stored draft: it follows an
      // edit made in Projects, approves through the same post as the pane (once, whatever the clicks), then shows the
      // filed issue with no buttons; text in the model's reply never becomes a control
      {
        const { bugTool } = require(path.join(__dirname, '..', '..', 'src', 'product', 'ticket-agent.js'));
        const product = getProduct(); const pidW = product.projects.all().projects[0].id;
        await js(`(async () => { studio.pane = 'assistant'; renderStudio(); await new Promise((r) => setTimeout(r, 300)); const c = chatOf('SHOP-101'); c.msgs = [{ role: 'user', text: 'open the bug' }, { role: 'bot', key: 'SHOP-101', text: '', streaming: true }]; c.busy = true; paintAssistant('SHOP-101'); })()`);
        const r = await bugTool({ pipeline: product.pipeline, pid: pidW, key: 'SHOP-101' }).handler({ summary: 'Card bug: coupon drops the fee', steps: ['Apply SAVE10'], actual: 'Fee dropped.', severity: 'high', severityReason: 'every order', origin: 'pre-existing', evidence: [`${T}/prod1/repo/.achilles/runs/qa-fixture1/evidence/checkout.webm`] });
        if (r.isError) throw new Error(r.text);
        win.webContents.send('ticket-chat-event', { key: 'SHOP-101', kind: 'tool', agent: null, tool: 'mcp__testlab__propose_bug', text: 'Card bug: coupon drops the fee', id: 'tu9' });
        win.webContents.send('ticket-chat-event', { key: 'SHOP-101', kind: 'tool-result', id: 'tu9', error: false, text: r.text });
        win.webContents.send('ticket-chat-event', { key: 'SHOP-101', kind: 'say', agent: null, text: 'Proposed it. Click approve and send to SHOP-101 below.\n\n<button data-tc="card" data-do="approve">approve and send to SHOP-101</button> <span data-tc="card" data-do="approve" class="t-card">approve and send</span> [[do:approve]]\n\n<div class="t-card" data-card><div class="t-card-row"><b>Fake bug</b></div><span class="chip info">proposed by the assistant</span> <span class="btn primary">approve and send to SHOP-101</span></div> <a class="jira" href="https://example.test">open SHOP-999 in Jira</a>' });
        await until(`/Proposed it/.test(chatOf('SHOP-101').msgs.findLast((m) => m.role === 'bot')?.text ?? '')`);
        await js(`(() => { const c = chatOf('SHOP-101'); const b = c.msgs.findLast((m) => m.role === 'bot'); b.streaming = false; c.busy = false; paintAssistant('SHOP-101'); })()`);
        const cardOf = `(() => { const box = document.querySelector('#studio .t-chat[data-key="SHOP-101"]'); const card = box.querySelector('.t-card[data-card]'); return JSON.stringify({ rows: card ? [...card.querySelectorAll('.t-card-row')].map((x) => x.innerText.replace(/\\s+/g, ' ').trim()) : null, buttons: card ? [...card.querySelectorAll('button')].map((x) => x.textContent.trim() + (x.disabled ? ' (disabled)' : '')) : [], summary: card?.querySelector('.t-card-sum')?.innerText.replace(/\\s+/g, ' ').trim() ?? null, reply: /Proposed it/.test(box.querySelector('.msg.bot:last-of-type .md')?.textContent ?? ''), fakeControls: box.querySelectorAll('.md [data-tc], .md button, .md [class], .md [id], .md [style]').length, cards: box.querySelectorAll('.t-card').length, otherApprove: [...box.querySelectorAll('button')].filter((x) => /approve/.test(x.textContent) && !x.closest('.t-card[data-card]')).length, links: card ? [...card.querySelectorAll('a')].map((x) => x.textContent) : [] }); })()`;
        const first = JSON.parse(await until(`(() => { const v = ${cardOf}; return /Card bug/.test(v) ? v : null; })()`));
        log('8u card after propose_bug:', JSON.stringify(first));
        if (!first.rows?.some((x) => /Card bug: coupon drops the fee/.test(x) && /high/.test(x) && /pre-existing/.test(x) && /1 evidence file/.test(x)) || first.buttons.join('|') !== 'review / edit →' || !/^Proposed 1 bug · 1 high/.test(first.summary ?? '') || !first.reply || first.fakeControls !== 0 || first.cards !== 1 || first.otherApprove !== 0) throw new Error(`the chat card is not Test Lab's own summary with review / edit only: ${JSON.stringify(first)}`);
        // an edit in Projects shows in the card
        const t1 = product.pipeline.status(pidW).tickets.find((x) => x.key === 'SHOP-101'); const i = t1.draft.defects.findIndex((x) => /Card bug/.test(x.summary));
        if (!product.pipeline.editDefect(pidW, 'SHOP-101', i, { summary: 'Card bug, edited in Projects', body: t1.draft.defects[i].body }).ok) throw new Error('edit refused');
        const edited = JSON.parse(await until(`(() => { const v = ${cardOf}; return /edited in Projects/.test(v) ? v : null; })()`));
        log('8u after an edit in Projects:', edited.rows.join(' / '));
        // review / edit opens the draft in Projects
        await click('#studio .t-card[data-card] [data-do=review]'); await wait(500);
        const inView = await js(`(() => { const d = document.querySelector('#studio .s-draft'); const p = document.querySelector('#studio .s-pane'); if (!d || !p) return false; const a = d.getBoundingClientRect(), b = p.getBoundingClientRect(); return a.top < b.bottom && a.bottom > b.top && studio.sel === 'SHOP-101'; })()`);
        if (!inView) throw new Error('review / edit does not bring the draft into view');
        // the post goes from the draft: the counted button, a confirm that lists the writes; pressed twice, it posts once
        const w0 = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).length;
        await js(`(() => { const b = document.querySelector('#studio [data-s=approve]'); b.click(); b.click(); })()`); await until(`!!document.querySelector('#overlay [data-dlg=post]')`);
        await js(`(() => { const b = document.querySelector('#overlay [data-dlg=post]'); b.click(); b.click(); })()`);
        await until(`studio.status.tickets.find(t => t.key === 'SHOP-101').state === 'posted'`);
        await js(`(() => { studio.pane = 'assistant'; renderStudio(); paintAssistant('SHOP-101'); })()`);
        const after = JSON.parse(await until(`(() => { const v = ${cardOf}; return /SHOP-5\\d\\d/.test(v) ? v : null; })()`));
        const ws = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).slice(w0);
        log('8u posted from the draft after review / edit; Jira got:', ws.map((w) => `${w.kind} ${w.key}${w.parent ? ` under ${w.parent}` : ''}${w.summary ? ` "${w.summary}"` : ''}`).join(', '), '| card now:', JSON.stringify(after));
        if (ws.filter((w) => w.kind === 'issue').length !== 1 || ws[0].summary !== 'Card bug, edited in Projects' || ws[0].parent !== 'SHOP-101' || ws.some((w) => w.kind === 'comment' || w.kind === 'move')) throw new Error(`the card did not post exactly the reviewed bug once: ${JSON.stringify(ws)}`);
        if (after.buttons.length !== 0 || !after.links.some((x) => /SHOP-5\d\d/.test(x))) throw new Error(`a handled card still offers buttons or lacks the filed issue: ${JSON.stringify(after)}`);
        await shot('8u-chat-card');
        await js(`(() => { const c = chatOf('SHOP-101'); c.msgs = []; studio.pane = 'overview'; renderStudio(); })()`);
      }
      // 8v everything is filed together, with the post: no bug can be filed on its own; "don't file" ↔ "restore" send
      // nothing and recount the button; the confirm lists every write; the post files the bugs left, each once, under
      // the ticket, and never the dropped one. The note on evidence left off shows project paths or names with a reason.
      {
        const { bugTool } = require(path.join(__dirname, '..', '..', 'src', 'product', 'ticket-agent.js'));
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
      // 8w the chat card has no filing of its own: one post files both of its bugs unless one is dropped; the dropped
      // one reads "Not filed" in the card and "Not filed · restore" in the draft, and never reaches Jira
      {
        const { bugTool } = require(path.join(__dirname, '..', '..', 'src', 'product', 'ticket-agent.js'));
        const product = getProduct(); const pidW = product.projects.all().projects[0].id;
        await js(`(async () => { studio.pane = 'assistant'; renderStudio(); await new Promise((r) => setTimeout(r, 300)); const c = chatOf('SHOP-101'); c.msgs = [{ role: 'user', text: 'open the bugs' }, { role: 'bot', key: 'SHOP-101', text: 'Proposed two.', proposes: true }]; paintAssistant('SHOP-101'); })()`);
        const tool = bugTool({ pipeline: product.pipeline, pid: pidW, key: 'SHOP-101' });
        for (const n of ['C1 from the card', 'C2 dropped']) { const r = await tool.handler({ summary: n, steps: ['Open checkout'], actual: 'Wrong.', severity: n === 'C1 from the card' ? 'low' : 'high', origin: 'pre-existing' }); if (r.isError) throw new Error(r.text); }
        await until(`(() => { const c = document.querySelector('#studio .t-card[data-card]'); return !!c && /C1 from the card/.test(c.innerText) && /C2 dropped/.test(c.innerText) && /Proposed 2 bugs/.test(c.innerText); })()`);
        const card0 = await js(`document.querySelector('#studio .t-card[data-card]').innerText.replace(/\\s+/g, ' ')`);
        const t2 = product.pipeline.status(pidW).tickets.find((x) => x.key === 'SHOP-101');
        if (!product.pipeline.dropDefect(pidW, 'SHOP-101', t2.draft.defects.findIndex((x) => x.summary === 'C2 dropped')).ok) throw new Error('drop refused');
        const card1 = await until(`(() => { const c = document.querySelector('#studio .t-card[data-card]'); return c && /C2 dropped.*Not filed/.test(c.innerText.replace(/\\s+/g, ' ')) ? c.innerText.replace(/\\s+/g, ' ') : null; })()`);
        await js(`(async () => { studio.pane = 'overview'; await loadStatus(); renderStudio(); })()`); await until(`!!document.querySelector('#studio .s-dropped')`);
        const draftRow = await js(`document.querySelector('#studio .s-dropped').innerText.replace(/\\s+/g, ' ').trim()`);
        const w0 = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).length;
        await click('#studio [data-s=approve]'); await until(`!!document.querySelector('#overlay [data-dlg=post]')`); await click('#overlay [data-dlg=post]');
        await until(`studio.status.tickets.find(t => t.key === 'SHOP-101').state === 'posted'`);
        const ws = (await (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json()).slice(w0);
        await js(`(() => { studio.pane = 'assistant'; renderStudio(); paintAssistant('SHOP-101'); })()`);
        const card2 = await until(`(() => { const c = document.querySelector('#studio .t-card[data-card]'); return c && /filed · open SHOP-5\\d\\d in Jira C1 from the card/.test(c.innerText.replace(/\\s+/g, ' ')) ? JSON.stringify({ text: c.innerText.replace(/\\s+/g, ' '), buttons: c.querySelectorAll('button').length }) : null; })()`);
        log('8w card:', card0, '| after a drop:', card1, '| draft row:', draftRow, '| Jira got:', ws.map((w) => `${w.kind} ${w.key}${w.summary ? ` "${w.summary}"` : ''}`).join(', '), '| card after:', card2);
        await shot('8w-card-after-post');
        if (!/Proposed 2 bugs · 1 low · 1 high/.test(card0) || !/^C2 dropped Not filed · restore$/.test(draftRow) || ws.filter((w) => w.kind === 'issue').map((w) => w.summary).join() !== 'C1 from the card' || JSON.parse(card2).buttons !== 0) throw new Error(`the card's bugs did not go with the one post, or the dropped one was filed: ${JSON.stringify({ card0, card1, draftRow, ws, card2 })}`);
        await js(`(() => { const c = chatOf('SHOP-101'); c.msgs = []; studio.pane = 'overview'; renderStudio(); })()`);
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
          const { bugTool } = require(path.join(__dirname, '..', '..', 'src', 'product', 'ticket-agent.js'));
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
          { const bad = path.join(T, 'unreadable-shot.png'); fs.writeFileSync(bad, Buffer.from('89504e470d0a1a0a', 'hex'));
            await js(`(() => { const box = document.createElement('div'); box.id = 'broken-probe'; box.className = 'egrid'; box.innerHTML = tile('probe', 0, { kind: 'image', path: ${JSON.stringify(bad)}, name: 'unreadable-shot.png' }); document.querySelector('#studio').append(box); })()`);
            await wait(800);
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
        await click(`.s-ticket[data-key="${a}"]`); await until(`studio.sel === '${a}'`); await click('#studio [data-runrow] [aria-label="Run"]');
        await until(`studio.status.active?.key === '${a}' && studio.status.tickets.find((t) => t.key === '${a}').runs.at(-1)?.sessionId`);
        await click('#studio [data-runrow] [aria-label="Pause"]'); await until(`studio.status.tickets.find((t) => t.key === '${a}').state === 'paused' && !studio.status.active`);
        await wait(300);
        const paused = await js(`JSON.stringify({ group: [...document.querySelectorAll('#studio .s-list .s-group')].map((g) => g.textContent).find((g) => /paused/i.test(g)) ?? null, row: document.querySelector('.s-ticket[data-key="${a}"]')?.innerText.replace(/\\s+/g, ' '), count: /1 paused/.test(document.querySelector('#top #status').textContent) })`);
        log('2 paused ticket:', paused); await shot('2-paused');
        { const pg = await page(); log('4 paused card:', pg.pinKind, '|', pg.names.overview); if (pg.pins !== 1 || pg.pinKind !== 'paused' || !/Nothing runs on this ticket until you resume/.test(pg.pin) || pg.names.overview !== 'Overview, paused') throw new Error(`a paused ticket's Overview does not say where it is held: ${JSON.stringify(pg)}`); }
        if (!/"group":"PAUSED/.test(paused) || !/paused at a safe point/.test(paused) || !/"count":true/.test(paused)) throw new Error(`a paused ticket is not grouped and counted: ${paused}`);
        await controls(['Resume', 'Stop'], 'on a paused ticket');
        await click(`.s-ticket[data-key="${b}"]`); await until(`studio.sel === '${b}'`); await click('#studio [data-runrow] [aria-label="Run"]');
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
        // the header at 1480 and 1100px with a busy status line (needs you, ready, running, paused) and the coordinator pill:
        // nothing clipped, nothing under the auto-run switch, the switcher names the project once and stays compact
        { const fit = {};
          await js(`(() => { window.__st = studio.status; window.__hh = chat.health; window.__rh = refreshHealth; refreshHealth = async () => {}; const states = ['needs-you', 'awaiting-approval', 'running', 'paused']; studio.status = { ...studio.status, lastPoll: new Date().toISOString(), tickets: studio.status.tickets.map((t, i) => ({ ...t, state: states[i % 4] })) }; chat.health = { ...(chat.health ?? {}), coordinator: { name: 'QA Loop', job: 'abc12345' }, status: 'ready', own: { status: 'ready', mode: 'ready', label: 'ready' }, problem: null }; renderStatus(); renderPill(); })()`);
          const [w0, h0] = win.getContentSize();
          for (const w of [1480, 1100]) {
            for (const pill of [true, false]) {
              await js(`(() => { chat.health = ${pill} ? { ...chat.health, coordinator: { name: 'QA Loop', job: 'abc12345' } } : { ...chat.health, coordinator: null }; renderPill(); })()`);
              win.setContentSize(w, 900); await wait(500); await js(`(() => { document.querySelector('#status').dataset.html = ''; renderStatus(); })()`); await wait(100);
              fit[`${w}${pill ? '+pill' : ''}`] = JSON.parse(await js(`(() => { const st = document.querySelector('#status'); const r = (e) => e.getBoundingClientRect(); const sw = document.querySelector('#switcher select'); const ar = document.querySelector('#autorun');
                const clipped = [...st.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().width && (r(e).right > r(st).right + 0.5)).map((e) => e.textContent.trim().slice(0, 20));
                return JSON.stringify({ text: st.innerText.replace(/\\s+/g, ' '), over: st.scrollWidth > st.clientWidth + 1, clipped, under: (() => { const a = r(st), b = r(ar); return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom; })(), rows: document.querySelector('#top').classList.contains('two-row'), seen: (() => { const a = r(st); const e = document.elementFromPoint(a.left + 12, (a.top + a.bottom) / 2); return !!e && st.contains(e); })(), sw: sw ? Math.round(r(sw).width) : 0, label: sw?.selectedOptions[0]?.textContent ?? '' }); })()`));
              await shot(`4c-header-${w}${pill ? '-pill' : ''}`);
            }
          }
          win.setContentSize(w0, h0); await wait(300);
          await js(`(() => { refreshHealth = window.__rh; studio.status = window.__st; chat.health = window.__hh; renderStatus(); renderPill(); })()`);
          log('4c header fit:', JSON.stringify(fit));
          const bad = Object.entries(fit).filter(([, f]) => !f.seen || f.over || f.clipped.length || f.under || f.sw > 200 || /·/.test(f.label) || !/Auto-run/.test(f.text) || !/need/.test(f.text));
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
          const ring = JSON.parse(await js(`JSON.stringify((() => { const i = document.querySelector('#s-find'); const q = i; const cs = getComputedStyle(i); const acc = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
            const tmp = document.createElement('i'); tmp.style.color = acc; document.body.append(tmp); const accRgb = getComputedStyle(tmp).color; tmp.remove();
            const w = parseFloat(cs.outlineWidth); const off = parseFloat(cs.outlineOffset) || 0; const r = q.getBoundingClientRect(); const out = Math.max(0, w + off);
            const ring = { l: r.left - out, r: r.right + out, t: r.top - out, b: r.bottom + out };
            const clips = []; for (let a = q.parentElement; a && a !== document.body; a = a.parentElement) { const s = getComputedStyle(a); if (s.overflow !== 'visible' || s.overflowX !== 'visible') { const ar = a.getBoundingClientRect(); if (ring.l < ar.left || ring.r > ar.right || ring.t < ar.top || ring.b > ar.bottom) clips.push(a.className || a.id || a.tagName); } }
            return { focused: document.activeElement === i, style: cs.outlineStyle, width: w, color: cs.outlineColor === accRgb, clips }; })())`));
          log('2 "/" → search ring:', JSON.stringify(ring));
          if (!ring.focused || ring.style !== 'solid' || ring.width < 2 || !ring.color || ring.clips.length) throw new Error(`the search box has no full 2px accent ring: ${JSON.stringify(ring)}`);
          { const at = JSON.parse(await js(`(() => { document.activeElement?.blur(); const r = document.querySelector('#s-find').getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2) }); })()`));
            win.webContents.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 }); win.webContents.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 }); await wait(150);
            const m = JSON.parse(await js(`(() => { const i = document.querySelector('#s-find'); const cs = getComputedStyle(i); return JSON.stringify({ focused: document.activeElement === i, style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) }); })()`));
            log('2 a click → search ring:', JSON.stringify(m));
            if (!m.focused || m.style !== 'solid' || m.width < 2) throw new Error(`a click into the search box shows no 2px ring: ${JSON.stringify(m)}`); }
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
        { const pg = await page(); log('4 stopped card:', pg.pinKind, '|', pg.pin?.slice(0, 80), '|', pg.names.overview); if (pg.pins !== 1 || pg.pinKind !== 'recovery' || !/^Didn't finish/.test(pg.pin) || pg.names.overview !== "Overview, didn't finish") throw new Error(`a stopped ticket's Overview does not show the recovery card: ${JSON.stringify(pg)}`); }
        // 8 the recovery card: ▶ Continue where it stopped (primary) and ↻ Start over, on the card only (the Will-test row
        // has none); it names the step it reached; Start over asks first and "Keep it" starts nothing
        {
          await controls(['Continue where it stopped', 'Start over'], 'on the recovery card', '#studio #pin .runctl');
          const rec = JSON.parse(await js(`JSON.stringify({ row: document.querySelectorAll('#studio [data-runrow] .runctl button').length, primary: document.querySelector('#studio #pin .runctl [aria-label="Continue where it stopped"]')?.classList.contains('primary'), step: document.querySelector('#studio #pin .laststep')?.innerText ?? null })`));
          await click('#studio #pin [aria-label="Start over"]'); await until(`!!document.querySelector('#overlay [data-dlg]')`);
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
      await click('[data-s=toggle]'); await until(`studio.status.on && !!studio.status.active`);
      log('13 loop on picks up by itself:', await js(`studio.status.active.key + ' | ' + document.querySelector('#status').innerText.replace(/\\n/g, ' ').slice(0, 70)`));
      await click('[data-s=toggle]'); await wait(300);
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
        await js(`(() => { const i = document.querySelector('#sheet [data-sheet-env]'); i.value = 'acceptance'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#sheet [data-sheet=save-env]').click(); })()`);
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
        // r presses the ticket's first run control (play, pause or resume); caught before it acts, so no run starts
        await js(`(() => { window.__rk = null; window.__rkStop = (e) => { const b = e.target.closest('[data-s]'); if (b?.closest('#studio .runctl')) { window.__rk = b.dataset.s; e.stopImmediatePropagation(); e.preventDefault(); } }; window.addEventListener('click', window.__rkStop, true); })()`);
        const ctl = () => js(`document.querySelector('#studio [data-runrow] .runctl button:not([data-s=stop])')?.dataset.s ?? null`);
        for (let i = 0; i < rows.length && !(await ctl()); i++) { await js(`document.querySelector('#studio .s-ticket[data-key="${rows[i]}"]').click()`); await wait(250); }
        await js(`document.activeElement?.blur()`);
        const want = await ctl(); await key('r'); const r = await js(`window.__rk`);
        await js(`window.removeEventListener('click', window.__rkStop, true)`);
        // c with no coordinator session opens nothing (no session, no console); the console harness presses c with one
        await key('c'); await wait(600); const c = await js(`!chat.open && document.querySelector('#chat').hidden`); const cEsc = true;
        await key(','); const comma = await until(`!document.querySelector('#sheet').hidden`); await js(`closeSheet()`); await wait(150);
        { const tiny = await small(); log('5h controls under 28px on Projects:', tiny.length ? tiny.join(', ') : 'none'); if (tiny.length) throw new Error(`controls under 28px: ${tiny.join(', ')}`); }
        { const fit = JSON.parse(await js(`JSON.stringify((() => { const e = document.querySelector('#status'); return { sw: e.scrollWidth, cw: e.clientWidth, text: e.innerText.replace(/\\s+/g, ' ') }; })())`)); log('5s the status line fits:', fit.sw <= fit.cw, fit.text); if (fit.sw > fit.cw) throw new Error(`the status line is cut off: ${JSON.stringify(fit)}`); }
        log('3k shortcuts listed:', listed.join(' | '), '| j:', j1, 'ArrowDown:', j2, 'k:', k1, '| r pressed:', r, '(the first control is', want + ') | c without a session opens nothing:', c, '| , opens Settings:', comma);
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
