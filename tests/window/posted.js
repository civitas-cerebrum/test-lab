// Driven by tests/window.js; fictional data only. A ticket posted by an earlier build (tests/window/posted-fixture.js):
// an anonymised replica of the real record: 29 attachments, 4 bugs filed by the assistant and 5 in the comment, the
// run's defects D1–D8 (one renumbered, one only in the audit), about 250 phases, 140 evidence files; and a coordinator
// that is waiting for an answer. The owner's review of the redesign on real data, items 1–8.
const fs = require('node:fs'); const path = require('node:path');
const { KEY, PR, BUILD, HEAD, EXPECT, FILED_FILES, GONE_NAME } = require('./posted-fixture.js');
module.exports = (win, app) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const shot = async (name) => { await require('./capture')(win); await wait(300); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `posted-${name}.png`), (await require('./capture')(win)).toPNG()); };
  const click = (sel) => js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return false; b.click(); return true; })()`);
  const until = async (code, ms = 30_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code); if (v) return v; await wait(120); } throw new Error(`timed out: ${code.slice(0, 80)}`); };
  const check = (ok, msg) => { if (!ok) throw new Error(msg); };
  const text = (sel) => js(`(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
  const tab = async (id) => { await click(`#studio [data-tab=${id}]`); await until(`studio.pane === '${id}' && !!document.querySelector('#s-panel')`); if (id !== 'overview' && id !== 'activity') await until(`studio.det?.key === '${KEY}' && !document.querySelector('#s-panel .loading')`, 10000); await wait(150); };
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      await wait(1500); await js(`openStudio()`); await until(`!!studio.status?.tickets?.some((t) => t.key === '${KEY}')`, 10000);
      await js(`(async () => { studio.sel = '${KEY}'; studio.pane = 'overview'; await loadStatus(); renderStudio(); })()`);
      await until(`!!document.querySelector('#pin[data-pin=posted]')`);
      await until(`studio.det?.key === '${KEY}' && !!studio.det.d`, 10000); await js(`renderStudio()`);
      for (const [w, h] of [[1480, 920], [1100, 800]]) {
        win.setContentSize(w, h); await wait(300); await js(`studio.pane = 'overview'; renderStudio()`); await wait(200);
        // 2 the posted record is one line until opened: when, how many attachments and bugs, open in Jira
        const fold = JSON.parse(await js(`JSON.stringify((() => { const d = document.querySelector('#pin[data-pin=posted] details.posted-fold'); return d && { open: d.open, line: d.querySelector('summary').innerText.replace(/\\s+/g, ' ').trim(), jira: !!d.querySelector('summary a.jira[data-href]') }; })())`));
        log(`2 (${w}) the posted block is collapsed to one line:`, JSON.stringify(fold));
        check(fold && !fold.open && /^Posted \d+h ago · 29 attachments · 4 bugs · open in Jira$/.test(fold.line) && fold.jira, `the posted block is not one closed line: ${JSON.stringify(fold)}`);
        // 3 a posted ticket says what was tested, from its run, never "Will test" or "latest build"
        const row = await text('#s-panel [data-runrow]');
        log(`3 (${w}) the run line:`, row);
        check(row === `Tested: PR #${PR} · build ${BUILD} (${HEAD}) · Android · UK staging for the stage "Test" Run again`, `the run line does not say what was tested (PR, build number, commit, platform, market, environment and, with more than one, the stage; no path): ${row}`);
        // 3b a post of an earlier version whose stage may be mistaken: asked here too, as its move waits for the answer
        const ask = JSON.parse(await js(`(() => { const was = studio.status; studio.status = { ...was, tickets: was.tickets.map((t) => (t.key === '${KEY}' ? { ...t, stageUnsure: 'Test' } : t)) }; renderStudio(); const e = document.querySelector('#pin[data-pin=posted] #stage-gone'); const r = { says: e?.innerText.replace(/\\s+/g, ' ') ?? '', stages: e?.querySelectorAll('[data-draft-stage] option').length ?? 0 }; studio.status = was; renderStudio(); return JSON.stringify({ ...r, after: !!document.querySelector('#stage-gone') }); })()`));
        log(`3b (${w}) asked for the stage:`, JSON.stringify(ask)); check(/the ticket is not moved before you say which it is/.test(ask.says) && !/Don't post/.test(ask.says) && ask.stages > 2 && !ask.after, `the posted block does not ask which stage it was: ${JSON.stringify(ask)}`);
        // 4 Outcome: always shown, not folded, the verdict line first
        const out = JSON.parse(await js(`JSON.stringify((() => { const s = document.querySelector('#s-outcome'); return s && { folded: !!s.closest('details') || !!document.querySelector('#s-panel details.s-old'), head: s.querySelector('h3')?.innerText.trim(), first: s.querySelector('.md')?.innerText.trim().split('\\n')[0] ?? '' }; })())`));
        log(`4 (${w}) Outcome:`, JSON.stringify(out));
        check(out && !out.folded && out.head === 'Outcome' && out.first.startsWith(`✓ Passed: On PR #${PR} (build ${BUILD}, Pixel 7, UK staging)`), `Outcome is not shown with its verdict line first: ${JSON.stringify(out)}`);
        const vocab = await js(`document.querySelector('#s-panel').innerText`);
        check(!/\bthe comment\b/i.test(vocab.split('\n').find((l) => /^the comment$/i.test(l.trim())) ?? ''), 'a "the comment" fold is still on the overview');
        await shot(`overview-${w}`);
      }
      // 1 opened: every attached file opens in the viewer (the video here is a made-up file: it is said that it cannot be played), the one gone from disk is a plain line, and the bugs link to Jira
      await click('#pin details.posted-fold > summary'); await until(`document.querySelector('#pin details.posted-fold')?.open`);
      const lines = JSON.parse(await js(`JSON.stringify((() => { const p = document.querySelector('#pin details.posted-fold'); const att = [...p.querySelectorAll('.pw.att')]; return { att: att.length, links: att.filter((a) => a.querySelector('[data-list]')).length, gone: att.filter((a) => !a.querySelector('[data-list]') && /no longer on disk/.test(a.innerText)).length, bugs: [...p.querySelectorAll('.pw.bug')].map((b) => b.querySelector('a.jira[data-href]')?.dataset.href ?? null) }; })())`));
      log('1 opened: attached lines, links, gone, bug links:', lines.att, lines.links, lines.gone, JSON.stringify(lines.bugs));
      check(lines.att === 29 && lines.links === 28 && lines.gone === 1 && lines.bugs.length === 4 && lines.bugs.every((u) => /\/browse\/SHOP-48\d\d$/.test(u ?? '')), `the posted lines do not all open: ${JSON.stringify(lines)}`);
      await js(`[...document.querySelectorAll('#pin details.posted-fold .pw.att [data-list]')].find((a) => /\\.mp4/.test(a.innerText)).click()`);
      await until(`!!state.viewer`); await wait(200);
      const vid = await js(`!!document.querySelector('#preview:not([hidden]) video, #viewer:not([hidden]) video, #no-film') && /\\.mp4$/.test(state.viewer.list[state.viewer.i].path)`);
      log('1b an attached video opens in the viewer:', vid); check(vid, 'the attached video did not open in the viewer');
      await js(`state.viewer = null; showViewer()`);
      await js(`renderStudio()`); const kept = await js(`!!document.querySelector('#pin details.posted-fold')?.open`);
      log('2b opened stays open through a redraw:', kept); check(kept, 'the posted block closed on a redraw');
      await shot('posted-open');
      // 5 Activity: a vertical timeline, oldest first, one row per phase, repeats merged with a count
      // 5 Activity: a vertical timeline, one row per stage of the run however often it went back to it (the real run
      // alternates running and reviewing ~250 times); a row opens to its phases; show details puts the lines under each
      await tab('activity'); await until(`!!document.querySelector('#s-panel ol.s-timeline li')`);
      const tl = JSON.parse(await js(`JSON.stringify((() => { const ol = document.querySelector('#s-panel ol.s-timeline'); const li = [...ol.children]; const r = li.map((x) => x.getBoundingClientRect()); return { display: getComputedStyle(ol).display, rows: li.length, labels: li.map((x) => x.querySelector('.sl').innerText.trim()), xs: [...new Set(r.map((b) => Math.round(b.left)))].length, down: r.every((b, i) => !i || b.top >= r[i - 1].bottom - 1), wide: r.every((b) => b.width > ol.getBoundingClientRect().width * 0.9) }; })())`));
      log('5 timeline: rows', tl.rows, '| one column', tl.xs === 1, '| top to bottom', tl.down, '| labels', JSON.stringify(tl.labels));
      check(tl.display === 'block' && tl.xs === 1 && tl.down && tl.wide && tl.rows < 20 && new Set(tl.labels.map((l) => l.split(':')[0])).size === tl.rows && tl.labels[0] === 'Setup: started the run' && tl.labels.some((l) => /^Testing: run ×\d{2,}, review ×\d{2,}$/.test(l)) && /^Finished/.test(tl.labels.at(-1)), `the activity is not one row per stage: ${JSON.stringify(tl)}`);
      await js(`[...document.querySelectorAll('#s-panel ol.s-timeline details.s-stage')].find((d) => /^Testing/.test(d.querySelector('.sl').innerText)).querySelector('summary').click()`); await wait(200);
      const phases = await js(`[...document.querySelectorAll('#s-panel ol.s-timeline details.s-stage')].find((d) => /^Testing/.test(d.querySelector('.sl').innerText)).querySelectorAll('.s-phases li').length`);
      await js(`renderStudio()`); const keptOpen = await js(`[...document.querySelectorAll('#s-panel ol.s-timeline details.s-stage')].find((d) => /^Testing/.test(d.querySelector('.sl').innerText)).open`);
      log('5a the Testing row opens to its phases:', phases, '| stays open through a redraw:', keptOpen); check(phases > 100 && keptOpen, `the Testing row does not open to its phases: ${phases} ${keptOpen}`);
      await shot('activity');
      await click('#studio [data-s=tools]'); await until(`studio.showTools`); await wait(200);
      const det = JSON.parse(await js(`JSON.stringify((() => { const li = [...document.querySelectorAll('#s-panel ol.s-timeline > li')]; return { rows: li.length, withRaw: li.filter((x) => x.querySelector(':scope > .step-raw .ev')).length, under: li.every((x) => { const r = x.querySelector(':scope > .step-raw'); return !r || r.getBoundingClientRect().top >= x.querySelector('.sl').getBoundingClientRect().bottom - 1; }) }; })())`));
      log('5b details under each stage:', JSON.stringify(det)); check(det.rows === tl.rows && det.withRaw >= tl.rows - 1 && det.under, `the details are not under their stage: ${JSON.stringify(det)}`);
      await shot('activity-details'); await click('#studio [data-s=tools]'); await until(`!studio.showTools`);
      // 6 Evidence: the files that went out (25, 29 attachments: 4 went to a bug too), the tab saying what the posted line says,
      // and every file the runs left behind a link whose count is what it lists
      await tab('evidence');
      const evd = JSON.parse(await js(`JSON.stringify((() => { const p = document.querySelector('#s-panel'); return { shown: p.querySelectorAll('[data-ev]').length, gone: [...p.querySelectorAll('[data-ev]')].filter((r) => /no longer on disk/.test(r.innerText)).length, head: p.querySelector('.ev-head .dim')?.innerText.trim(), count: document.querySelector('#s-tab-evidence .n')?.innerText.trim(), all: p.querySelector('[data-s=all-files]')?.innerText.trim() ?? null }; })())`));
      log('6 evidence shows what went out:', JSON.stringify(evd));
      check(evd.shown === 25 && evd.gone === 1 && evd.count === '29' && /· 29 attachments · 25 files/.test(evd.head) && /^all run files \(\d+\)$/.test(evd.all), `the evidence tab is not the attached set: ${JSON.stringify(evd)}`);
      await shot('evidence');
      // 6a with the keyboard: a file and a document open with Enter, the focus goes into the preview and stays there (what lies
      // under it takes no Tab), and Esc brings it back; and in the smallest window every button of the preview can be reached
      {
        const { key } = require('./real.js')(win, { input: 'events' }); const at = () => js(`(() => { const e = document.activeElement; return e.closest('#preview') ? 'preview' : e.closest('#s-panel') ? 'panel:' + (e.dataset.list ?? e.dataset.act ?? '') + ':' + (e.dataset.i ?? '') : e.tagName; })()`);
        const plain = await js(`[...document.querySelectorAll('#studio [data-list]')].filter((e) => e.tabIndex < 0 || !/^(BUTTON|A)$/.test(e.tagName) || (e.tagName === 'A' && !e.href)).length`);
        for (const pane of ['evidence', 'docs']) {
          await tab(pane); await until(`!!document.querySelector('#s-panel [data-list]')`); await js(`document.querySelector('#s-panel [data-list]').focus()`); const from = await at(); await key('Return'); win.webContents.sendInputEvent({ type: 'char', keyCode: '\r' }); await until(`!!state.viewer && !document.querySelector('#preview').hidden`, 3000).catch(() => {}); await wait(200);
          const seen = [await at()]; const acts = new Set(); for (let i = 0; i < 14; i += 1) { await key('Tab'); seen.push(await at()); acts.add(await js(`document.activeElement.dataset.act ?? (document.activeElement.dataset.reveal ? 'reveal' : document.activeElement.dataset.openpath ? 'openpath' : '')`)); }
          await key('Escape'); await wait(200); const back = await at(); log(`6a ${pane} by keyboard:`, from, '→', [...new Set(seen)].join(), '| reached', [...acts].filter(Boolean).join(), '| after Esc', back);
          check(!plain && seen.every((x) => x === 'preview') && ['reveal', 'openpath', 'close-viewer'].every((x) => acts.has(x)) && back === from && !(await js(`!!state.viewer || document.querySelector('#s-panel').inert`)), `the ${pane} preview and the keyboard: ${JSON.stringify([plain, from, seen, [...acts], back])}`);
        }
        // 6a2 the first Tab goes to the first control of the preview, the first Shift+Tab to its last, and neither leaves it
        { const first = async (modifiers) => { await js(`document.querySelector('#s-panel [data-list]').focus()`); await key('Return'); win.webContents.sendInputEvent({ type: 'char', keyCode: '\r' }); await until(`!!state.viewer && !document.querySelector('#preview').hidden`, 3000); await wait(200); const own = await js(`document.activeElement.id`); for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: 'Tab', modifiers }); await wait(150); const got = JSON.parse(await js(`(() => { const all = [...document.querySelectorAll('#preview button, #preview a[href], #preview video')]; return JSON.stringify([all.indexOf(document.activeElement), all.length]); })()`)); await key('Escape'); await wait(200); return [own, ...got]; };
          await tab('evidence'); await until(`!!document.querySelector('#s-panel [data-list]')`); const f = await first([]); const l = await first(['shift']); log('6a2 the first Tab and the first Shift+Tab:', JSON.stringify([f, l])); check(f[0] === 'preview' && f[1] === 0 && f[2] > 2 && l[1] === l[2] - 1, `the first Tab or Shift+Tab goes elsewhere: ${JSON.stringify([f, l])}`); }
        // a file that holds secrets, or is gone: the preview says so and offers nothing that does not work; a press that comes too late says it too
        {
          const dir = path.join(process.env.T, 'no-file'); fs.mkdirSync(dir, { recursive: true }); const f = (n) => path.join(dir, n); fs.writeFileSync(f('jira-token'), 'x'); fs.writeFileSync(f('out.bin'), 'x'); const see = async (n) => { await js(`openViewer([{ path: ${JSON.stringify(f(n))}, name: ${JSON.stringify(n)}, kind: 'file', size: 1 }], 0)`); await wait(200); return js(`JSON.stringify([document.querySelector('#preview .v-body').innerText, document.querySelectorAll('#preview .v-body button').length])`).then(JSON.parse); };
          const secret = await see('jira-token'); const gone = await see('gone.bin'); const far = await see('out.bin'); log('6b not opened:', JSON.stringify([secret, gone, far])); check(/holds secrets/.test(secret[0]) && !secret[1] && /not there any more/.test(gone[0]) && !gone[1] && /outside the folders/.test(far[0]) && !far[1], `dead buttons: ${JSON.stringify([secret, gone, far])}`);
          for (const sel of ['data-reveal', 'data-openpath']) { await see('jira-token'); await js(`document.querySelector('#preview #no-file').remove(); document.querySelector('#preview [${sel}]').click()`); await wait(200); const says = await js(`document.querySelector('#preview #no-file')?.innerText ?? ''`); check(/holds secrets/.test(says), `${sel} says nothing: "${says}"`); }
          await js(`state.viewer = null; showViewer()`);
        }
        await tab('evidence'); win.setContentSize(900, 560); await wait(500); await js(`(() => { state.lists.long = [...state.lists['s-ev:sent']].map((f) => ({ ...f, name: 'a-very-long-file-name-of-a-recorded-check-'.repeat(3) + f.name })); openViewer(state.lists.long, 0); })()`); await wait(300);
        const out = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('#preview .v-head button')].filter((b) => { const r = b.getBoundingClientRect(); return !b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) || r.right > innerWidth; }).map((b) => b.innerText))`)); await shot('preview-narrow');
        log('6a the preview at 900 wide, buttons out of reach:', JSON.stringify(out)); check(!out.length, `buttons of the preview are cut off: ${out}`); await js(`state.viewer = null; showViewer()`); win.setContentSize(1100, 800); await wait(400);
      }
      await click('#s-panel [data-s=all-files]'); await wait(250);
      const all = await js(`document.querySelectorAll('#s-panel [data-ev]').length`); const said = Number(/\((\d+)\)/.exec(evd.all)[1]);
      log('6b all run files: link', said, '| listed', all); check(all === said && all >= 137, `all run files says ${said} and lists ${all}`);
      await click('#s-panel [data-s=all-files]'); await wait(150);
      // 7 Bugs: one row per bug, D1–D8. The record keeps no link from a filed bug to the run's defect: the files it
      // carries and its words make it D3, D4, D6, D7; D1 and D8 only in the comment (the prose tags them); D2 is the
      // audit's not-a-bug (the D2 record on disk was renumbered to D3), D5 not a bug; severity from the run's defect
      await tab('bugs');
      const rowsOf = `[...document.querySelectorAll('#s-panel .s-bugs > .s-bug')].map((r) => ({ id: r.querySelector('summary .did')?.innerText.trim() ?? null, title: r.querySelector('summary .bt')?.innerText.trim(), sev: r.querySelector('summary .chip.sev')?.innerText.trim(), state: r.querySelector('summary .bstate')?.innerText.trim(), clipped: [...r.querySelectorAll('summary .chip.sev, summary .did, summary .bstate')].some((e) => e.scrollWidth > e.clientWidth + 1) }))`;
      for (const w of [1480, 1100]) {
        win.setContentSize(w, 900); await wait(300); await js(`renderStudio()`); await wait(150);
        const rows = JSON.parse(await js(`JSON.stringify(${rowsOf})`));
        log(`7 (${w}) bugs:`, rows.map((r) => `${r.id} ${r.sev} ${r.state}${r.clipped ? ' CLIPPED' : ''}`).join(' | '), '| tab', await js(`document.querySelector('#s-tab-bugs .n')?.innerText`));
        const by = Object.fromEntries(rows.map((r) => [r.id, r]));
        const wrong = Object.entries(EXPECT).filter(([id, [state, sev]]) => by[id]?.state !== state || by[id]?.sev !== sev).map(([id]) => id);
        check(rows.length === 8 && !wrong.length && /client metadata id/.test(by.D2?.title ?? '') && /Payment Pending/.test(by.D3?.title ?? '') && !/Payment Pending/.test(by.D2?.title ?? '')
          && rows.every((r) => !r.clipped) && (await js(`document.querySelector('#s-tab-bugs .n')?.innerText`)) === '8', `the bugs are not one row each (wrong: ${wrong.join(', ')}): ${JSON.stringify(rows)}`);
      }
      await js(`[...document.querySelectorAll('#s-panel .s-bugs > .s-bug')].find((r) => /D3/.test(r.querySelector('summary .did')?.innerText ?? '')).querySelector('summary').click()`); await wait(250);
      const open = await js(`(() => { const r = [...document.querySelectorAll('#s-panel .s-bugs > .s-bug')].find((x) => /D3/.test(x.querySelector('summary .did')?.innerText ?? '')); return JSON.stringify({ open: r.open, body: /Steps/.test(r.querySelector('.s-bug-body')?.innerText ?? ''), thumbs: r.querySelectorAll('.tile').length, origin: /found by the run as D3 \\(first recorded as D2\\)/.test(r.innerText) }); })()`);
      log('7b a bug opens to its description, evidence and origin:', open); check(Object.values(JSON.parse(open)).every((v) => v === true || v > 0), `the bug row does not open to its details: ${open}`);
      // 7e a filed bug's files are exactly those attached to it in Jira (D3's record names other files: its own evidence);
      // one gone from disk says so; where it was found is the parsed build, never a path
      const bugOf = (id) => `[...document.querySelectorAll('#s-panel .s-bugs > .s-bug')].find((x) => x.querySelector('summary .did')?.innerText.trim() === '${id}')`;
      const filesOf = (id) => js(`JSON.stringify((() => { const r = ${bugOf(id)}; return { files: [...r.querySelectorAll('[data-bugfile]')].map((f) => f.dataset.bugfile), gone: [...r.querySelectorAll('[data-bugfile]')].filter((f) => /no longer on disk/.test(f.innerText)).map((f) => f.dataset.bugfile), origin: r.querySelector('.s-bug-origin')?.innerText.trim() ?? '' }; })())`).then(JSON.parse);
      const d3 = await filesOf('D3');
      log('7e D3 (filed SHOP-4868) files:', d3.files.length, JSON.stringify(d3.gone), '| origin:', d3.origin);
      check(JSON.stringify([...d3.files].sort()) === JSON.stringify([...FILED_FILES['SHOP-4868']].sort()) && JSON.stringify(d3.gone) === JSON.stringify([GONE_NAME]), `D3 does not list what was attached to SHOP-4868: ${JSON.stringify(d3)}`);
      check(d3.origin.includes(`on PR #${PR} · build ${BUILD} (${HEAD})`) && !/[~/]Library|Caches|\/Users\//.test(d3.origin), `the origin does not name the parsed build: ${d3.origin}`);
      await js(`${bugOf('D1')}.querySelector('summary').click()`); await wait(250);
      const d1 = await filesOf('D1'); log('7f D1 (not filed) keeps the run\'s evidence:', JSON.stringify(d1.files));
      check(JSON.stringify(d1.files) === JSON.stringify(['apk-manifest.txt']), `an unfiled bug does not keep the run's evidence: ${JSON.stringify(d1)}`);
      await js(`renderStudio()`); const still = await js(`[...document.querySelectorAll('#s-panel .s-bugs > .s-bug')].find((x) => /D3/.test(x.querySelector('summary .did')?.innerText ?? '')).open`); log('7c an opened bug stays open through a redraw:', still); check(still, 'the opened bug closed on a redraw');
      await click('#s-tab-activity'); await wait(300); const fin = await js(`[...document.querySelectorAll('#s-panel .s-timeline li')].map((x) => x.innerText.replace(/\\s+/g, ' ')).find((x) => /Finished/.test(x))?.match(/Finished[^\\d]*\\d* bugs? found|Finished.*/)?.[0] ?? ''`); await click('#s-tab-bugs'); await wait(300);
      log('7d the timeline\'s last line counts the bugs (not the one that is not a bug):', fin); check(fin === 'Finished: 6 bugs found', `the finished line counts other bugs: ${fin}`);
      // 7g a bug filed from an earlier run is on the tab and not in this run's line (LAB-D395)
      const older = JSON.parse(await js(`(() => { const t = ticket(); const was = t.filedBugs; const n = () => Number(document.querySelector('#s-tab-bugs .n')?.textContent); const before = n(); t.filedBugs = [...(was ?? []), { title: 'Filed from the run before', key: 'SHOP-9001', of: '2026-01-01T00:00:00.000Z' }]; studio.pane = 'activity'; renderStudio(); const line = [...document.querySelectorAll('#s-panel .s-timeline li')].map((x) => x.innerText).find((x) => /Finished/.test(x)); const more = n() - before; t.filedBugs = was; studio.pane = 'bugs'; renderStudio(); return JSON.stringify({ more, line: line.replace(/\\s+/g, ' ') }); })()`));
      log('7g with one filed from the run before:', JSON.stringify(older)); check(older.more === 1 && /Finished: 6 bugs found/.test(older.line), `the run's line counts the bugs of another run: ${JSON.stringify(older)}`);
      await shot('bugs');
      // 8 the coordinator pill says what for, and the console says it on one line at the top
      await until(`!document.querySelector('#health')?.hidden && /question/.test(document.querySelector('#health').innerText)`, 10000);
      const pill = JSON.parse(await js(`JSON.stringify((() => { const p = document.querySelector('#health'); return { text: p.innerText.trim(), title: p.title }; })())`));
      log('8 pill:', JSON.stringify(pill));
      check(pill.text === '● coordinator: 1 question' && /reply to a Zephyr access check\?/.test(pill.title), `the pill does not say what for: ${JSON.stringify(pill)}`);
      for (const w of [1480, 1100]) {
        win.setContentSize(w, 800); await wait(300);
        const lap = await js(`(() => { const els = [...document.querySelectorAll('#top > *, #top .pill')].filter((e) => e.offsetParent && e.getBoundingClientRect().width); const p = document.querySelector('#health').getBoundingClientRect(); return els.filter((e) => !e.contains(document.querySelector('#health')) && !document.querySelector('#health').contains(e)).some((e) => { const r = e.getBoundingClientRect(); return r.left < p.right - 1 && p.left < r.right - 1 && r.top < p.bottom - 1 && p.top < r.bottom - 1; }) || p.right > innerWidth; })()`);
        log(`8b (${w}) the pill overlaps nothing in the header:`, !lap); check(!lap, `the pill overlaps the header at ${w}`);
      }
      await js(`openChat()`); await until(`chat.open && !!document.querySelector('#chat .c-needs')`);
      const ban = JSON.parse(await js(`JSON.stringify((() => { const b = document.querySelector('#chat .c-needs'); const r = b.getBoundingClientRect(); const lh = parseFloat(getComputedStyle(b).lineHeight) || 18; return { text: b.innerText.trim(), bold: !!b.querySelector('b b, b:not(.k)') && /not bold/.test(b.querySelector('b:not(.k)')?.innerText ?? ''), oneLine: r.height <= lh * 1.6 + 12, top: !!(b.compareDocumentPosition(document.querySelector('#chat .c-log')) & Node.DOCUMENT_POSITION_FOLLOWING) && r.top - document.querySelector('#chat .c-head').getBoundingClientRect().bottom < 40 }; })())`));
      log('8c console banner:', JSON.stringify(ban));
      check(/reply to a Zephyr access check\? <b>not bold<\/b>/.test(ban.text) && !ban.bold && ban.oneLine && ban.top, `the console does not say what the coordinator needs: ${JSON.stringify(ban)}`);
      await shot('console-needs');
    } catch (err) { log('FAILED', err.stack ?? err); await shot('failed').catch(() => {}); }
    app.quit();
  });
};
