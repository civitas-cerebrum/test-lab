// Drafts one after the other, on its own copy of the project with invented tickets (tests/window/inbox-fixture.js): what is
// typed stays with its ticket, "ready to post" leads to the oldest and each post offers the next with the keyboard on it,
// a refused post stays where it is. (The page itself, with the comment as Jira shows it, is in the studio and clicks steps.)
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app, product) => {
  const h = require('./real.js')(win); const { wait, js, click, type, key, text } = h; const log = (...a) => console.log('[h]', ...a);
  const check = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); };
  const until = async (fn, why, ms = 15_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await (typeof fn === 'string' ? js(fn) : fn()); if (v) return v; await wait(60); } throw new Error(`timed out: ${why ?? fn}`); };
  const shot = async (name) => { await wait(200); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `drafts-${name}.png`), (await win.webContents.capturePage()).toPNG()); };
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
      // 1 the comment as Jira will show it: a table is a table; the post buttons stay in view under a long one
      for (const w of [1100, 1480]) { await size(w, 760); await js(`studio.sel = null; renderStudio()`); await click(row('SHOP-611')); await wait(250); const c = await js(`JSON.stringify((() => { const p = document.querySelector('#pin'); const b = p.querySelector('.s-postrow').getBoundingClientRect(); const s = document.querySelector('.s-pane').getBoundingClientRect(); return { table: p.querySelectorAll('.s-preview table').length, marks: /\\|---|\\*\\*/.test(p.querySelector('#s-preview').innerText), low: Math.round(s.bottom - b.bottom), same: p.querySelector('#s-preview').innerHTML === (() => { const d = document.createElement('div'); d.innerHTML = jiraText(ticket().draft.text); return d.innerHTML; })() }; })())`).then(JSON.parse); log(`1 card at ${w}:`, JSON.stringify(c)); check(c.table === 1 && !c.marks && c.same && c.low >= -1 && c.low < 60, c); await shot(`card-${w}`); }
      // 2 an edit stays with its ticket: another ticket, another page, and back
      await js(`document.querySelector('#pin .s-edit').open = true`); await wait(150); const mine = await js(`(() => { const b = document.querySelector('#pin [data-draft]'); b.focus(); b.setSelectionRange(b.value.length, b.value.length); return b.value; })()`) + '\nChecked by hand:  two  spaces, ünïcode, `code` and **bold**'; await h.insert(mine.slice(mine.indexOf('\nChecked by hand'))); await wait(200);
      await click(row('SHOP-612')); check(!(await text('#pin')).includes('Checked by hand'), 'the words of one ticket on another'); await js(`document.querySelector('#top [data-act=sessions]').click()`); await wait(200); await js(`document.querySelector('#top [data-act=studio]').click()`); await wait(200); await click(row('SHOP-611')); check(await js(`document.querySelector('#pin [data-draft]').value`) === mine && /Checked by hand/.test(await text('#pin #s-preview')), 'the edit was lost');
      // 3 three drafts from the header: the oldest, then "next" with the keyboard on it, each time
      await js(`studio.sel = null; renderStudio()`); await click('#status [data-act=ready]'); const order = [];
      for (let n = 0; n < 3; n += 1) {
        const k = (await at()).sel; order.push(k); await click('#pin [data-s=approve]'); await until(`!!document.querySelector('#overlay [data-dlg=post]')`, 'the question'); check((await text('#overlay .dialog')).includes(k), `the question does not name ${k}: ${await text('#overlay .dialog')}`); if (!n) await shot('question'); await click('#overlay [data-dlg=post]'); await until(() => T(k).state === 'posted', `${k} to be posted`, 30_000);
        if (n < 2) { await until(`document.activeElement?.dataset?.s === 'next-draft'`, 'the next one, with the keyboard on it'); const line = await text('#studio [data-s=next-draft]'); log('3 the line:', line); check(line === `${k} posted · next: ${['SHOP-612', 'SHOP-613'][n]} ›` && (await at()).sel === k, line); await redraw(); check(await js(`document.activeElement?.dataset?.s`) === 'next-draft', 'a redraw takes the keyboard off it'); if (!n) await shot('next'); await key('Enter'); await until(async () => (await at()).sel === ['SHOP-612', 'SHOP-613'][n], 'Enter to open it'); check((await at()).focus === 'pin', await at()); }
      }
      check(order.join() === 'SHOP-611,SHOP-612,SHOP-613', order); await wait(400); check(!(await js(`!!document.querySelector('[data-s=next-draft]') || !!document.querySelector('#status [data-act=ready]')`)), 'a next one after the last'); check(T('SHOP-611').draft.text.includes('Checked by hand:  two  spaces'), 'what was typed is not what was posted');
      // 4 a refused post stays on its ticket and offers no next
      await js(`S().run('${pid}', 'SHOP-631')`); const w = setInterval(answer, 100); try { await until(() => T('SHOP-631').state === 'awaiting-approval', 'another draft', 60_000); await js(`S().run('${pid}', 'SHOP-621')`); await until(() => T('SHOP-621').state === 'awaiting-approval', 'and one more', 60_000); } finally { clearInterval(w); }
      await jira('/__fail?comment=1&code=400'); await redraw(); await click(row('SHOP-631')); await click('#pin [data-s=approve]'); await until(`!!document.querySelector('#overlay [data-dlg=post]')`, 'the question'); await click('#overlay [data-dlg=post]'); await until(() => T('SHOP-631').error, 'the refusal', 60_000); await wait(500); log('4 a refused post:', T('SHOP-631').state, '|', T('SHOP-631').error); check((await at()).sel === 'SHOP-631' && !(await js(`!!document.querySelector('[data-s=next-draft]')`)), 'a next one after a failed post'); await shot('refused'); await jira('/__fail?comment=0');
      log('drafts checks passed');
    } catch (err) { log('FAILED', err.stack ?? err); await shot('failed').catch(() => {}); }
    done = true; app.quit();
  });
};
