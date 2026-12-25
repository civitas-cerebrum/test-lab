// Part of the sessions step's harness (tests/window/sessions.js, case "pictures"); fictional data only. Not a check:
// it makes the pictures of the website (site/img) from the app as it is, against the stand-in claude. Run it by name,
//   node tests/window.js pictures
// then turn each PNG in the shots folder into a 1600-wide webp (cwebp -q 82 -resize 1600 0 <png> -o site/img/<name>.webp);
// site-og.png becomes site/img/og.jpg as it is (sips -s format jpeg -s formatOptions 88).
// A session's terminal shows the stand-in's plain screen here; a real one shows Claude Code.
const fs = require('node:fs'); const path = require('node:path');
module.exports = async ({ R, log, until, jobsDir, jobOf, ticket, setProject, start, attached, toList, pid }) => {
  const { wait, js, size } = R; const { BrowserWindow } = require('electron');
  const P = JSON.stringify(pid); const repo = path.join(process.env.T, 'prod1', 'repo');
  const shot = async (name) => { await wait(350); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `site-${name}.png`), (await R.win.webContents.capturePage()).toPNG()); log('picture', name); };
  const panel = async (open) => { await js(open ? `(() => { if (!chat.open) openChat(); document.activeElement?.blur?.(); })()` : `closeChat({ remember: false })`); await wait(500); };
  const openTicket = async (k, pane = 'overview') => { await js(`(async () => { await openProjectTicket(${P}, ${JSON.stringify(k)}); studio.pane = ${JSON.stringify(pane)}; renderStudio(); })()`); await until(`studio.sel === ${JSON.stringify(k)}`, 8000, `ticket ${k}`); await wait(500); };
  const answer = (k, a) => fs.writeFileSync(path.join(jobsDir, jobOf(k), 'answer'), a);

  // a fictional shop, drawn here: what a run's screenshots and its video show
  const page = (title, body) => `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta charset="utf-8"><style>body{margin:0;font:16px -apple-system,Segoe UI,sans-serif;background:#f6f4ef;color:#1d1d1f}header{background:#1f3a34;color:#fff;padding:18px 40px;display:flex;justify-content:space-between;font-weight:600}main{max-width:760px;margin:36px auto;background:#fff;border-radius:14px;padding:32px 40px;box-shadow:0 2px 14px rgba(0,0,0,.08)}h1{font-size:24px;margin:0 0 18px}.row{display:flex;justify-content:space-between;padding:12px 0;border-bottom:1px solid #eee}.card{border:2px solid #1f3a34;border-radius:10px;padding:14px 16px;margin:14px 0;display:flex;justify-content:space-between}.btn{display:inline-block;margin-top:18px;background:#e08a5b;color:#fff;padding:12px 26px;border-radius:9px;font-weight:600}.ok{color:#1c7c4a;font-weight:600}.dim{color:#777}</style><header><span>Example Shop</span><span>Cart · 2</span></header><main><h1>${title}</h1>${body}</main>`)}`;
  const PAGES = [
    ['01-cart', page('Your cart', '<div class="row"><span>Canvas tote bag</span><span>€ 18.00</span></div><div class="row"><span>Enamel mug</span><span>€ 12.50</span></div><div class="row"><b>Total</b><b>€ 30.50</b></div><span class="btn">Go to checkout</span>')],
    ['02-payment-saved-card', page('Payment', '<p class="dim">Pay with a saved card</p><div class="card"><span>Visa ending 4242</span><span class="ok">selected</span></div><div class="card" style="border-color:#ddd"><span>Add a new card</span><span></span></div><div class="row"><b>Total</b><b>€ 30.50</b></div><span class="btn">Pay € 30.50</span>')],
    ['03-order-confirmed', page('Order confirmed', '<p class="ok">Thank you. Your order EX-1042 is on its way.</p><div class="row"><span>Paid with</span><span>Visa ending 4242</span></div><div class="row"><span>Total</span><span>€ 30.50</span></div>')],
  ];
  const ev = path.join(repo, 'docs', 'evidence', 'SHOP-101'); fs.mkdirSync(ev, { recursive: true });
  { const w = new BrowserWindow({ show: false, width: 1280, height: 720, webPreferences: { offscreen: true } });
    for (const [name, url] of PAGES) { await w.loadURL(url); await wait(300); fs.writeFileSync(path.join(ev, `${name}.png`), (await w.webContents.capturePage()).toPNG()); }
    w.destroy(); }
  // the recording: the three pages in turn (needs ffmpeg; without it the picture of the video is left out)
  let video = false;
  try { require('node:child_process').execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '1/2', '-pattern_type', 'glob', '-i', path.join(ev, '0*.png'), '-vf', 'scale=1280:-2,fps=10', '-c:v', 'libvpx', '-b:v', '1M', path.join(ev, 'checkout-saved-card.webm')]); video = true; } catch (err) { log('no video:', String(err.message).slice(0, 120)); }
  fs.writeFileSync(path.join(ev, 'report.md'), '# SHOP-101 · Checkout with a saved card\n\nThree scenarios, all green on staging.\n');
  const dc = path.join(repo, '.achilles', 'defect-confirmations', 'SHOP-101'); fs.mkdirSync(dc, { recursive: true });
  for (const f of fs.readdirSync(dc)) fs.rmSync(path.join(dc, f));
  fs.writeFileSync(path.join(dc, 'SHOP-101-D1.json'), JSON.stringify({ ticket: 'SHOP-101', 'defect-id': 'SHOP-101-D1', verdict: 'bug', severity: { level: 'medium' }, summary: 'An expired saved card can still be chosen', steps: ['Save a card that expires this month', 'Open checkout next month', 'Choose the saved card'], expected: 'The card is marked as expired and cannot be chosen.', actual: 'The card is chosen and the payment fails with a general error.', recordedBy: { run: 'qa-fixture1' }, recordedAt: '2026-12-16T11:00:00Z' }));

  // the stand-in's files that are no picture of anything
  for (const f of ['checkout.webm', 'shot-c.png', 'viewer-shot.png']) fs.rmSync(path.join(repo, '.achilles', 'runs', 'qa-fixture1', 'evidence', f), { force: true });
  // what the coordinator's terminal shows: an example exchange, drawn by the stand-in
  const coord = fs.readdirSync(jobsDir).find((id) => { try { return !JSON.parse(fs.readFileSync(path.join(jobsDir, id, 'state.json'), 'utf8')).tester; } catch { return false; } });
  const say = (text) => { if (coord) fs.writeFileSync(path.join(jobsDir, coord, 'screen'), text); };
  // a temporary folder's path says nothing to a reader: the viewer's path line shows the project's own part of it
  const tidyPaths = () => js(`(() => { for (const e of document.querySelectorAll('.v-head .pth')) e.textContent = '~/work/web-shop/' + e.textContent.split('/repo/').pop(); return true; })()`);
  // what the orchestrator of a real run leaves on disk, which the Loop page reads: one run in progress, two that ended
  { const run = (id, o) => { const d = path.join(repo, '.achilles', 'runs', id); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'progress.json'), JSON.stringify(o)); };
    const at = (min) => new Date(Date.now() - min * 60000).toISOString();
    run('qa-example104', { task: 'Verify SHOP-104: Cart badge shows wrong count', startedAt: at(14), updatedAt: at(1), stages: [{ name: '1 scope', status: 'done' }, { name: '5 evidence run', status: 'in-progress' }, { name: '7 defects', status: 'pending' }, { name: '9 hand-back', status: 'pending' }] });
    run('qa-example105', { task: 'Verify SHOP-105: Password reset e-mail', startedAt: at(190), updatedAt: at(170), ended: 'BLOCKED', stages: [{ name: '1 scope', status: 'done' }, { name: '5 evidence run', status: 'blocked' }] });
    fs.writeFileSync(path.join(repo, '.achilles', 'runs', 'qa-fixture1', 'progress.json'), JSON.stringify({ task: 'Verify SHOP-101: Checkout with a saved card', startedAt: at(1500), updatedAt: at(1460), ended: 'DONE', stages: [{ name: '1 scope', status: 'done' }, { name: '5 evidence run', status: 'done' }, { name: '9 hand-back', status: 'done' }] })); }
  await size(1600, 969);
  await until('chat.open', 12000, 'the panel at launch').catch(() => {});
  // 1 a run that needs you, on the board
  await start('SHOP-104'); await until(async () => (await ticket('SHOP-104')).state === 'needs-you', 20000, 'the run asks');
  await panel(false); await openTicket('SHOP-104'); await shot('board-states');
  // 2 the coordinator beside the board
  say('> how is the testing going?\n\nSHOP, auto pick-up off: 1 run needs you, 1 queued, 1 did not finish, 1 posted.\n\n  SHOP-104  Cart badge shows wrong count\n            needs you: its session asks to run\n            "npm run seed:staging -- --market uk".\n            Answer it under Sessions.\n  SHOP-102  Discount codes at checkout: queued\n  SHOP-105  Password reset e-mail: did not finish\n  SHOP-101  Checkout with a saved card: pass, posted\n\n');
  await panel(true); await until('con.attached', 10000, 'the coordinator console'); await wait(1500); await shot('coordinator-panel');
  // 3 the session's own terminal, and the list of sessions
  await js(`openSessionOf(${P}, 'SHOP-104')`); await attached(15000); await wait(600); await shot('session-terminal');
  await toList(); await shot('sessions-list');
  // the Loop page, while that run is in progress
  await panel(false); await js(`window.lab.refresh()`); await wait(900); await js(`showLoop()`); await wait(900); await shot('loop-lanes'); await panel(true);
  // 4 answered twice (the command, then the question): the draft
  for (let i = 0; i < 80 && (await ticket('SHOP-104')).state !== 'awaiting-approval'; i += 1) { const j = jobOf('SHOP-104'); try { const st = JSON.parse(fs.readFileSync(path.join(jobsDir, j, 'state.json'), 'utf8')); if (st.state === 'blocked' && !fs.existsSync(path.join(jobsDir, j, 'answer'))) answer('SHOP-104', '1'); } catch { /* being written */ } await wait(250); }
  await panel(false); await openTicket('SHOP-104'); await until(`!!document.querySelector('#studio [data-draft]')`, 10000, 'the draft'); await shot('board-draft');
  // 6 a posted ticket's evidence, the viewer, and its bugs
  await js(`window.lab.refresh()`); await wait(900);
  await openTicket('SHOP-101', 'evidence'); await wait(600); await js(`document.querySelector('#studio [data-s=all-files]')?.click()`); await wait(1200); await shot('ticket-evidence');
  const tiles = await js(`[...document.querySelectorAll('#studio #s-panel [data-list]')].map((e) => e.textContent.trim().slice(0, 40))`); log('tiles', JSON.stringify(tiles));
  const openTile = async (re) => { const ok = await js(`(() => { const e = [...document.querySelectorAll('#studio #s-panel [data-list]')].find((x) => ${re}.test(x.textContent + ' ' + (x.title ?? ''))); e?.click(); return !!e; })()`); await wait(1200); return ok; };
  if (await openTile('/02-payment/')) { await tidyPaths(); await shot('viewer-image'); await js(`(() => { state.viewer = null; showViewer(); })()`); await wait(300); }
  if (video && await openTile('/\\.webm|checkout-saved/')) { await js(`(() => { const v = document.querySelector('video'); if (v) { v.pause(); v.currentTime = 2.5; } })()`); await wait(900); await tidyPaths(); await shot('viewer-video'); await js(`(() => { state.viewer = null; showViewer(); })()`); await wait(300); }
  // 7 a run that fails: the bugs it wants to file, in its draft and on the Bugs tab
  await setProject(`p.notes = 'Team note. [fake:fail]'`); await start('SHOP-102');
  for (let i = 0; i < 120 && (await ticket('SHOP-102')).state !== 'awaiting-approval'; i += 1) { const j = jobOf('SHOP-102'); try { const st = JSON.parse(fs.readFileSync(path.join(jobsDir, j, 'state.json'), 'utf8')); if (st.state === 'blocked' && !fs.existsSync(path.join(jobsDir, j, 'answer'))) answer('SHOP-102', '1'); } catch { /* being written */ } await wait(250); }
  await openTicket('SHOP-102'); await until(`!!document.querySelector('#studio [data-draft]')`, 10000, 'the failed draft'); await shot('draft-bugs');
  await openTicket('SHOP-102', 'bugs'); await wait(600); await js(`document.querySelector('#studio #s-panel details.s-bug summary')?.click()`); await shot('ticket-bugs');
  // 8 the picture a shared link shows (site/img/og.jpg, 1200 × 630): the site's words beside the board with its draft
  { const board = fs.readFileSync(path.join(process.env.TEST_LAB_SHOTS, 'site-board-draft.png')).toString('base64');
    const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;width:1200px;height:630px;overflow:hidden;background:#0b0d10;color:#e6e9ee;font-family:-apple-system,"Segoe UI",sans-serif;background-image:linear-gradient(#141920 1px,transparent 1px),linear-gradient(90deg,#141920 1px,transparent 1px),radial-gradient(circle at 18% 62%,rgba(224,138,91,.20),transparent 46%);background-size:60px 60px,60px 60px,auto}
      .b{position:absolute;left:64px;top:66px;font:600 22px ui-monospace,Menlo,monospace;letter-spacing:.22em}.b i{font-style:normal;color:#e08a5b;margin-right:14px;letter-spacing:0}.b span{color:#e08a5b}
      h1{position:absolute;left:64px;top:150px;margin:0;font:700 66px/1.16 ui-monospace,Menlo,monospace;letter-spacing:-.01em}h1 span{color:#e08a5b}
      p{position:absolute;left:64px;top:404px;width:500px;margin:0;font-size:23px;line-height:1.42;color:#9aa4b1}
      .w{position:absolute;left:640px;top:86px;width:900px;border:1px solid #2a323d;border-radius:14px;overflow:hidden;background:#10141a;box-shadow:0 30px 80px rgba(0,0,0,.6)}.w div{height:30px;display:flex;align-items:center;gap:8px;padding-left:14px;border-bottom:1px solid #232a33}.w div i{width:11px;height:11px;border-radius:50%;background:#2c3440}.w img{display:block;width:900px}</style>
      <div class="b"><i>▚▞</i>TEST<span>LAB</span></div><h1>Jira in.<br><span>Tested tickets</span><br>out.</h1><p>Autonomous, agentic QA on your desktop. Claude Code tests each ticket with the Achilles method; you approve what is posted.</p>
      <div class="w"><div><i></i><i></i><i></i></div><img src="data:image/png;base64,${board}"></div>`;
    const f = path.join(process.env.TEST_LAB_SHOTS, 'og.html'); fs.writeFileSync(f, html);
    const w = new BrowserWindow({ show: false, width: 1200, height: 630, useContentSize: true, webPreferences: { offscreen: true } }); await w.loadFile(f); await wait(700);
    fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, 'site-og.png'), (await w.webContents.capturePage()).resize({ width: 1200, height: 630 }).toPNG()); w.destroy(); fs.rmSync(f); log('picture', 'og'); }
  await js(`window.lab.studio.stop(${P})`).catch(() => {});
};
