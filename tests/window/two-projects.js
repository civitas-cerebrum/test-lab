// Driven by tests/window.js; fictional data only. Two projects on one Jira project, each with its own draft of the same
// tickets: what is typed, open, refused or being done belongs to one project and one ticket, however quickly the person
// goes from one to the other. Three starts: the projects are made, seed() gives them their drafts, and the last start
// reads what a quit right after a switch has left.
'use strict';
const fs = require('node:fs'); const path = require('node:path');
const NAMES = ['Web shop', 'Shop app'];
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const idsIn = (userdata) => { const all = read(path.join(userdata, 'projects.json')).projects; return NAMES.map((n) => all.find((p) => p.name === n).id); };
const stateOf = (userdata, pid) => path.join(userdata, 'projects', pid, 'state.json');
// SHOP-101: two drafts as two runs write them. SHOP-102: written at the same moment, their bugs under the same id
function seed(userdata) {
  const { draftSha } = require('../../src/product/pipeline.js');
  idsIn(userdata).forEach((pid, i) => {
    const tickets = Object.fromEntries(['SHOP-101', 'SHOP-102'].map((key, n) => {
      const at = new Date(Date.now() - (n ? 90 : 60 + i * 20) * 60e3); at.setSeconds(0, 0); const id = `${key}-seed${i}`; const bugs = ['first', 'second'].map((x) => ({ title: `${NAMES[i]}: the ${x} bug of ${key}`, body: `Steps in ${NAMES[i]}, ${x}.`, severity: 'medium', id: x === 'first' ? 'D1' : 'D2' }));
      const d = { text: `${NAMES[i]} failed on ${key}.`, defects: bugs.map((b) => ({ ...(n ? { uid: `b0000000000${b.id}` } : {}), type: 'Bug', summary: b.title, body: b.body, parent: null, labels: [], link: 'Relates', severity: b.severity, defect: b.id })), attachments: [], move: null, pr: null, warnings: [], notes: [], doubts: { comment: [], pr: [] }, verdict: 'fail', summary: 'Seeded.', bugs, at: at.toISOString(), runId: id, stage: 'main', stageName: 'Test' };
      d.sha = draftSha(d); return [key, { key, summary: 'Checkout', status: 'Ready for QA', type: 'Story', assignee: 'Tess Tester', stage: 'main', stageName: 'Test', state: 'awaiting-approval', queuedAt: at.toISOString(), runs: [{ id, startedAt: at.toISOString(), endedAt: at.toISOString(), sessionId: `demo-${id}`, stage: 'main', cost: 0.4, verdict: 'fail' }], history: [], manual: true, draft: d }];
    }));
    fs.mkdirSync(path.dirname(stateOf(userdata, pid)), { recursive: true }); fs.writeFileSync(stateOf(userdata, pid), JSON.stringify({ on: false, lastPoll: at0(), lastError: null, told: {}, tickets }));
  });
}
const at0 = () => new Date().toISOString();
// every visible text whose contrast is under 4.5 (3 for large ones), each with what is really behind it; a disabled control is let off
const WEAK = `(() => { const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); c.canvas.width = c.canvas.height = 1;
  const rgba = (v) => { c.clearRect(0, 0, 1, 1); c.fillStyle = v; c.fillRect(0, 0, 1, 1); const d = c.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; }; const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3]));
  const lum = (p) => { const l = p.slice(0, 3).map((x) => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }); return .2126 * l[0] + .7152 * l[1] + .0722 * l[2]; }; const out = new Map();
  for (const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); w.nextNode();) { const e = w.currentNode.parentElement; if (!/[A-Za-z0-9]/.test(w.currentNode.data) || !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) || e.closest('.xterm, script, style, [disabled], [hidden]')) continue; const r = e.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const up = []; for (let x = e; x; x = x.parentElement) up.push(rgba(getComputedStyle(x).backgroundColor)); const back = up.reverse().reduce((b, a) => over(a, b), [255, 255, 255]); const s = getComputedStyle(e); const [a, b] = [lum(over(rgba(s.color), back)), lum(back)].sort((x, y) => y - x); const cr = (a + .05) / (b + .05); const px = parseFloat(s.fontSize);
    if (cr < (px >= 24 || (px >= 18.66 && Number(s.fontWeight) >= 700) ? 3 : 4.5)) out.set(e.className + s.color, [w.currentNode.data.trim().slice(0, 30), e.className || e.tagName, s.color, Number(cr.toFixed(2))]); }
  return JSON.stringify([...out.values()]); })()`;
const LAST = 'Typed in the web shop a moment before the switch and the quit.';
module.exports = (win, app) => {
  const T = process.env.T; const repo = `${T}/prod1/repo`; const h = require('./real.js')(win); const { wait, js, until, click, pick, text } = h; const wrong = [];
  const log = (...a) => console.log('[h]', ...a); const userdata = app.getPath('userData');
  const shot = async (name) => { await wait(150); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `two-projects-${name}.png`), (await win.webContents.capturePage()).toPNG()); };
  let done = false; app.on('will-quit', () => { if (!done) log('FAILED Test Lab quit before the checks were through'); });
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  const draft = (pid, key) => read(stateOf(userdata, pid)).tickets[key].draft;
  const until2 = async (fn, why, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end;) { try { if (await fn()) return true; } catch { /* being written */ } await wait(80); } throw new Error(`timed out: ${why}`); };
  win.webContents.once('did-finish-load', async () => {
    try {
      await h.start(); win.setContentSize(1400, 900); await until(`typeof studio !== 'undefined' && studio.open && !!studio.data`, 40000);
      if (process.env.TEST_LAB_TWO === 'make') {
        const site = { site: 'shop.atlassian.net', email: 'qa@example.test' };
        await js(`(async () => { if (!(await S().jiraConnect(${JSON.stringify({ ...site, token: 'stub-token' })})).ok) throw new Error('the stand-in Jira did not take the token'); for (const name of ${JSON.stringify(NAMES)}) { const r = await S().saveProject({ project: { ...${JSON.stringify({ repo, jira: { ...site, projectKey: 'SHOP' }, workflow: { trigger: ['Nothing yet'], types: ['Story', 'Bug'], pollMinutes: 60, posts: { comment: true, defects: true, move: false } }, practices: { defects: { mode: 'issue', issueType: 'Bug' } }, environments: [{ name: 'staging', url: 'https://staging.shop.example.test' }], accounts: [], agent: { autonomy: 'auto', budgetUsd: 15 }, notes: '' })}, name } }); if (!r.ok) throw new Error(r.error); } studio.builder = null; })()`);
        done = true; app.quit(); return;
      }
      const [A, B] = idsIn(userdata); const row = (k) => `#studio .s-ticket[data-key="${k}"]`; const BOX = '#pin [data-draft]'; const SUM = '#pin [data-defect-summary="0"]'; const BODY = '#pin [data-defect-body="0"]';
      const value = (sel) => js(`document.querySelector(${JSON.stringify(sel)})?.value ?? null`);
      const fill = (sel, v) => js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); b.focus(); b.value = ${JSON.stringify(v)}; b.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      const to = (pid) => pick('[data-s-change=project]', pid); const opens = async (pid, k) => { await until(`studio.pid === '${pid}' && studio.drawnPid === '${pid}' && !!document.querySelector('${row(k)}')`); await click(row(k)); await until(`studio.drawn === '${k}' && !!document.querySelector('${BOX}')`); };
      const go = async (pid, k) => { if (await js('studio.pid') !== pid) await to(pid); await opens(pid, k); };
      const { ipcMain } = require('electron'); const hs = ipcMain._invokeHandlers; const swap = (name, fn) => { const real = hs.get(name); ipcMain.removeHandler(name); ipcMain.handle(name, (e, ...a) => fn(() => real(e, ...a), a)); return () => { ipcMain.removeHandler(name); hs.set(name, real); }; };
      const part = async (name, f) => { const said = []; const backs = []; try { await f((ok, msg) => { if (!ok) said.push(typeof msg === 'string' ? msg : JSON.stringify(msg)); }, (...a) => backs.push(swap(...a))); } catch (e) { said.push(e.message.slice(0, 300)); } for (const b of backs) b(); log(said.length ? 'WRONG' : 'ok', name, ...said.map((x) => `| ${x.replace(/\s+/g, ' ')}`)); if (said.length) wrong.push(name.split(' ')[0]); await js(`document.querySelector('#overlay [data-dlg=back]')?.click()`).catch(() => {}); };
      if (process.env.TEST_LAB_TWO === 'again') {
        await part('t9 typed, the project switched and Test Lab quit at once: it is there at the next start, in its own project', async (ok) => { ok(draft(A, 'SHOP-102').text === LAST, `it holds: ${draft(A, 'SHOP-102').text}`); ok(!draft(B, 'SHOP-102').text.includes(LAST), 'it went to the other project'); await go(A, 'SHOP-102'); ok(await value(BOX) === LAST, 'the page does not show it'); });
        if (wrong.length) throw new Error(`what a quit left: ${wrong.join(', ')} (see WRONG above)`); log('two projects checks passed'); done = true; app.quit(); return;
      }
      await part('t1 what is typed into a bug stays with its project: the other one shows, keeps and files its own', async (ok) => {
        await go(A, 'SHOP-101'); await js(`document.querySelector('${BODY}').closest('details').open = true`); await fill(SUM, 'Web shop: typed summary'); await fill(BODY, 'Web shop: typed body.'); await go(B, 'SHOP-101'); await shot('t1-second');
        ok(await value(SUM) === 'Shop app: the first bug of SHOP-101' && await value(BODY) === 'Steps in Shop app, first.', `the second project shows ${await value(SUM)}`);
        await click('#pin [data-s=approve]'); await until(`!!document.querySelector('#overlay [data-dlg=post]')`); await click('#overlay [data-dlg=post]'); await until(`ticket()?.state === 'posted' && !studio.busy`, 20000);
        const { writes, issues } = await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`).then((r) => r.json()).then(async (w) => ({ writes: w, issues: w.filter((x) => x.kind === 'issue').map((x) => x.summary) })); ok(issues.join() === 'Shop app: the first bug of SHOP-101,Shop app: the second bug of SHOP-101', `filed: ${JSON.stringify(writes)}`);
        await go(A, 'SHOP-101'); ok(await value(SUM) === 'Web shop: typed summary' && await value(BODY) === 'Web shop: typed body.', `the first project lost it: ${await value(SUM)}`); await until2(() => draft(A, 'SHOP-101').defects[0].summary === 'Web shop: typed summary' && draft(A, 'SHOP-101').defects[0].body === 'Web shop: typed body.', 'it to be saved in its own project');
      });
      await part('t2 a comment typed just before the project is switched is saved in its own project', async (ok) => {
        await go(A, 'SHOP-101'); await fill(BOX, 'Typed, then switched.'); await to(B); await until2(() => draft(A, 'SHOP-101').text === 'Typed, then switched.', 'it to be saved'); ok(draft(B, 'SHOP-102').text === 'Shop app failed on SHOP-102.', 'the other project changed');
      });
      await part('t3 there and back again before the project has been read: it is saved all the same', async (ok, use) => {
        await go(A, 'SHOP-101'); await fill(BOX, 'There and back.'); use('studio-status', async (real) => { await wait(1200); return real(); }); await to(B); await wait(100); await to(A); await wait(300); ok(await js('studio.pid') === A, 'not back'); await until2(() => draft(A, 'SHOP-101').text === 'There and back.', 'it to be saved', 9000);
      });
      await part('t4 two drafts of one moment, their bugs under one id: each project has its own words', async (ok) => {
        await go(A, 'SHOP-102'); await fill(BOX, 'Comment of the web shop.'); await fill(SUM, 'Bug of the web shop'); await go(B, 'SHOP-102');
        ok(await value(BOX) === 'Shop app failed on SHOP-102.' && await value(SUM) === 'Shop app: the first bug of SHOP-102', `the second project shows ${await value(BOX)} | ${await value(SUM)}`); await click('#studio [data-pane=bugs]'); await wait(1500);
        ok(draft(B, 'SHOP-102').text === 'Shop app failed on SHOP-102.' && draft(B, 'SHOP-102').defects[0].summary === 'Shop app: the first bug of SHOP-102', `saved into the second: ${draft(B, 'SHOP-102').text} | ${draft(B, 'SHOP-102').defects[0].summary}`); ok(draft(A, 'SHOP-102').text === 'Comment of the web shop.' && draft(A, 'SHOP-102').defects[0].summary === 'Bug of the web shop', 'not saved in the first');
      });
      await part('t5 what is open on a ticket is open in its own project only, and still so on the way back', async (ok) => {
        const open = () => js(`document.querySelector('#pin .s-edit').open`); await go(A, 'SHOP-102'); if (!await open()) await click('#pin .s-edit summary'); await wait(200); ok(await open(), 'not opened'); await go(B, 'SHOP-102'); ok(!await open(), 'open in the other project too'); await go(A, 'SHOP-102'); ok(await open(), 'shut on the way back');
      });
      await part('t6 the keyboard on Post does not go on to Post of the other project\'s ticket', async (ok) => {
        const on = () => js(`document.activeElement?.closest?.('#s-panel') ? document.activeElement.dataset.s ?? document.activeElement.tagName : ''`); await go(A, 'SHOP-102'); await js(`document.querySelector('#pin [data-s=approve]').focus()`); await js(`openProjectTicket('${B}', 'SHOP-102')`); await wait(300); ok(await js(`studio.pid === '${B}' && !!document.querySelector('#pin [data-s=approve]')`), 'not opened'); ok(await on() === '', `it is on ${await on()}`);
      });
      await part('t7 a refused text is said in its own project, and above the list of the other, with the way there', async (ok) => {
        await go(A, 'SHOP-102'); await fill(SUM, 'Too long. '.repeat(40)); await wait(1200); ok(/Not saved: The summary has/.test(await text('#pin [data-unsaved]:not([hidden])')), 'not said beside its box'); await go(B, 'SHOP-102'); await wait(300); ok(await js(`![...document.querySelectorAll('#pin [data-unsaved]')].some((e) => !e.hidden)`), 'said beside the box of the other project'); const s = await text('#s-unsaved'); ok(/^SHOP-102: what you typed for the bug .* is not saved/.test(s), `above the list: ${s}`); await shot('t7-refused');
        await click('#s-unsaved [data-s=to-unsaved]'); await until(`studio.pid === '${A}' && studio.drawnPid === '${A}' && !!document.querySelector('${SUM}')`); await fill(SUM, 'Short again'); await until2(() => draft(A, 'SHOP-102').defects[0].summary === 'Short again', 'it to be saved');
      });
      await part('t8 a post asked for in one project is not under way, and has no message, in the other', async (ok, use) => {
        let go2; const asked = []; use('studio-approve', (_real, a) => { asked.push(a.slice(0, 2).join()); return new Promise((r) => { go2 = () => r({ ok: false, error: 'Not posted: held by the check.' }); }); });
        await go(A, 'SHOP-102'); await click('#pin [data-s=approve]'); await until(`!!document.querySelector('#overlay [data-dlg=post]')`); await js(`openProjectTicket('${B}', 'SHOP-102')`); await until(`studio.pid === '${B}' && !!document.querySelector('${BOX}')`); await js(`document.querySelector('#overlay [data-dlg=post]').click()`); await until2(() => asked.length === 1, 'the post'); await wait(200);
        const button = await js(`document.querySelector('#pin [data-s=approve]').innerText`); ok(asked[0] === `${A},SHOP-102`, `posted: ${asked}`); ok(!/posting/.test(button), `the other project says "${button}"`); go2(); await wait(600); ok(!/held by the check/.test(await text('#studio')), 'its message stands in the other project'); await go(A, 'SHOP-102'); ok(/held by the check/.test(await text('#studio')), 'its own project does not say it');
      });
      await part('t10 a question about a ticket names its project, and its answer stays there when the other one opens behind it', async (ok, use) => {
        const asks = () => until(`!!document.querySelector('#overlay .dialog')`); const of = () => js(`document.querySelector('#overlay [data-of-project]')?.innerText ?? ''`); const ran = []; const free = () => until(`!studio.busy`);
        use('studio-needs-ok', () => ({ folders: [] })); use('studio-requeue', (_real, a) => { ran.push(a.slice(0, 2).join()); return { ok: true }; }); use('studio-run', () => ({ ok: false, error: 'Not started: the stand-in says no.' }));
        for (const [pid, name] of [[A, NAMES[0]], [B, NAMES[1]]]) { await go(pid, 'SHOP-102'); await click('#pin [data-s=approve]'); await asks(); ok(await of() === `Project: ${name}`, `the post of ${name} asks "${await of()}"`); await click('#overlay [data-dlg=back]'); await free(); }
        await go(A, 'SHOP-102'); await click('#studio [data-s=again]'); await asks(); await js(`openProjectTicket('${B}', 'SHOP-102')`); await until(`studio.pid === '${B}' && studio.drawnPid === '${B}'`); await shot('t10-behind'); ok(await of() === `Project: ${NAMES[0]}`, `run again asks "${await of()}"`);
        await js(`document.querySelector('#overlay [data-dlg=again]').click()`); await until2(() => ran.length === 1, 'the run'); await wait(500); ok(ran[0] === `${A},SHOP-102`, `run: ${ran}`); ok(!/the stand-in says no/.test(await text('#studio')), 'its message stands in the other project'); await go(A, 'SHOP-102'); ok(/the stand-in says no/.test(await text('#studio')), 'its own project does not say it');
        { await go(A, 'SHOP-102'); use('studio-draft-hide', () => ({ ok: true })); await js(`document.activeElement?.blur?.()`); await js(`openProjectTicket('${B}', 'SHOP-102')`); await until(`studio.pid === '${B}' && studio.drawnPid === '${B}'`); await js(`hideTyped('${A}', 'SHOP-102')`); ok(await js(`document.activeElement?.dataset?.s`) !== 'approve', 'after "Hide it" the keyboard is on Post of the other project'); await go(A, 'SHOP-102'); await js(`hideTyped('${A}', 'SHOP-102')`); ok(await js(`document.activeElement?.dataset?.s`) === 'approve', 'on its own ticket it is not on Post'); }
        ok(await js(`(() => { const e = document.createElement('div'); e.innerHTML = stageAskHtml({ key: 'SHOP-102', state: 'posted', stageUnsure: 'Test' }); return e.querySelector('[data-of-project]')?.innerText; })()`) === `Project: ${NAMES[0]}`, 'the question for the stage, at Retry posting too, does not name it');
        ok(await js(`(() => { const all = studio.data.projects; studio.data.projects = all.slice(0, 1); try { return ofProject(all[0].id); } finally { studio.data.projects = all; } })()`) === '', 'the only project is named too');
      });
      await part('t12 what is left of an old post says one thing to do, in the order that works', async (ok) => {
        const page = async (writes, more = {}) => JSON.parse(await js(`(() => { const e = document.createElement('div'); e.innerHTML = postedHtml({ key: 'SHOP-102', state: 'posted', stageUnsure: 'Test', runs: [], posted: { at: new Date().toISOString(), writes: ${JSON.stringify(writes)} }, ...${JSON.stringify(more)} }); const b = e.querySelector('[data-s=retry-post]'); return JSON.stringify({ says: e.querySelector('#post-failed')?.innerText ?? '', asks: !!e.querySelector('#stage-gone'), button: b?.innerText, off: !!b?.disabled }); })()`));
        const sent = { kind: 'comment', ok: true }; const move = { kind: 'move', to: 'Tested', ok: false, retry: true, error: 'Jira is busy.' }; const file = { kind: 'attachment', name: 'a.png', ok: false, retry: true, error: 'Jira is busy.' };
        let p = await page([sent, move]); ok(/Choose its stage below, then press "Retry posting"/.test(p.says) && p.asks && p.off && p.button === 'Choose its stage first', `only the move is left: ${JSON.stringify(p)}`);
        p = await page([sent, file, move]); ok(/Choose its stage below, then press "Retry posting"/.test(p.says) && p.asks && !p.off && p.button === 'Retry posting', `a file is left too: ${JSON.stringify(p)}`);
        p = await page([sent, { ...move, unsure: true }]); ok(/\. Press "Retry posting"/.test(p.says) && !p.asks && !p.off, `a move that may have arrived is looked for first: ${JSON.stringify(p)}`);
        p = await page([sent, move], { stageUnsure: null }); ok(/\. Press "Retry posting"/.test(p.says) && !p.asks && !p.off, `a stage that is sure: ${JSON.stringify(p)}`);
      });
      await part('t11 in the light theme every small text stands out enough from what is behind it', async (ok) => {
        const { nativeTheme } = require('electron'); nativeTheme.themeSource = 'light'; try {
          await until(`matchMedia('(prefers-color-scheme: light)').matches`); await js(`document.head.insertAdjacentHTML('beforeend', '<style id="still">* { transition: none !important; animation: none !important; }</style>')`);
          const weak = async (where) => { await wait(200); await shot(`t11-${where}`); const l = JSON.parse(await js(WEAK)); ok(!l.length, `${where}: ${JSON.stringify(l.slice(0, 6))}`); };
          await go(A, 'SHOP-102'); await weak('draft'); await to(B); await until(`studio.drawnPid === '${B}' && !!document.querySelector('${row('SHOP-101')}')`); await click(row('SHOP-101')); await until(`studio.drawn === 'SHOP-101' && !!document.querySelector('#pin[data-pin=posted]')`); await weak('posted'); await js(`openSettings()`); await until(`sheet.mode === 'settings'`); await weak('settings'); await js(`leaveSheet()`); await until(`!sheet.mode`);
          await js(`document.querySelector('#s-panel').insertAdjacentHTML('beforeend', '<div id="tints">' + ['', 's-draft', 's-warn', 's-done'].map((c) => '<div class="' + c + '">' + ['pass', 'warn', 'fail', 'upcoming'].map((g) => c === 's-warn' && g !== 'warn' ? '' : '<span class="g ' + g + '" style="width:auto">text</span> ').join('') + '</div>').join('') + '</div>')`); await weak('tints'); await js(`document.querySelector('#tints').remove()`);
        } finally { nativeTheme.themeSource = 'system'; await js(`document.querySelector('#still')?.remove()`); }
      });
      if (wrong.length) throw new Error(`${wrong.length} of the checks with two projects: ${wrong.join(', ')} (see WRONG above)`);
      await go(A, 'SHOP-102'); await fill(BOX, LAST); await to(B); log('typed, switched, quit'); done = true; app.quit();
    } catch (e) { log('FAILED', e.message); done = true; await shot('failed').catch(() => {}); app.exit(1); }
  });
};
Object.assign(module.exports, { seed });
