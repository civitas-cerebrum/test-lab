// Driven by tests/window.js; fictional data only. What holds a new project up, as the person sees it: the OK runs need
// for the folder (asked once for runs and coordinator, given with one click, never without it), a Jira token that is
// missing or refused, Jira not reachable, a queue nothing works through, and removing the project. Its own data folder.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const T = process.env.T; const repo = process.env.TEST_LAB_WORKSPACE; const cfg = process.env.TEST_LAB_CLAUDE_CONFIG;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const check = (ok, msg) => { if (!ok) throw new Error(msg); };
  const until = async (code, what, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = typeof code === 'function' ? await code() : await js(code); if (v) return v; await wait(100); } throw new Error(`timed out: ${what ?? String(code).slice(0, 120)}`); };
  const click = async (sel) => { await until(`!!document.querySelector(${JSON.stringify(sel)})?.checkVisibility()`, `nothing visible to click: ${sel}`); await js(`document.querySelector(${JSON.stringify(sel)}).click()`); };
  const text = (sel) => js(`(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
  const shot = async (name) => { await wait(150); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `on-${name}.png`), (await win.webContents.capturePage()).toPNG()); };
  const header = () => text('#status'); const size = async (w, h = 800) => { win.setContentSize(w, h); for (let i = 0; i < 40 && (await js('innerWidth')) !== w; i++) await wait(50); await js(`window.dispatchEvent(new Event('resize'))`); await wait(300); } /* a window never shown gets no resize event */;
  const starts = () => { try { return fs.readFileSync(process.env.TEST_LAB_CLAUDE_LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((c) => c.argv.includes('--settings')); } catch { return []; } };
  const settings = () => fs.readFileSync(cfg, 'utf8'); const tickets = () => js(`(async () => (await S().status(studio.pid)).tickets.map((t) => [t.key, t.state]))()`);
  const show = async (key) => { await js(`openProjectTicket(studio.pid, ${JSON.stringify(key)})`); await until(`studio.sel === ${JSON.stringify(key)} && !!document.querySelector('#studio .runrow')`, `the page of ${key}`); await wait(150); };
  const vaultFile = path.join(app.getPath('userData'), 'vault.json'); const vault = () => JSON.parse(fs.readFileSync(vaultFile, 'utf8'));
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  let done = false; app.on('will-quit', () => { if (!done) log('FAILED Test Lab quit before the checks were through'); });
  win.webContents.once('did-finish-load', async () => {
    try {
      await until(`typeof studio !== 'undefined' && studio.open && !!studio.data`, 'the first screen', 40000); await size(1400);
      const site = { site: 'shop.atlassian.net', email: 'qa@example.test' };
      check(await js(`(async () => (await S().jiraConnect(${JSON.stringify({ ...site, token: 'stub-token' })})).ok)()`), 'the stand-in Jira did not take the token');
      const pid = await js(`(async () => { const r = await S().saveProject({ project: ${JSON.stringify({ name: 'Web shop', repo, jira: { ...site, projectKey: 'SHOP' }, workflow: { trigger: ['Ready for QA'], types: ['Story', 'Bug'], pollMinutes: 15 }, environments: [{ name: 'staging', url: 'https://staging.shop.example.test' }], accounts: [], agent: { autonomy: 'autonomous', model: 'claude-opus-5-5', budgetUsd: 15 }, notes: '[fake:slow]' })} }); studio.builder = null; await S().poll(r.project.id); await openStudio(); return r.project.id; })()`);
      const before = settings();
      // 1 the folder's OK: said for runs, above the list, in the header and on the ticket; one ask for runs and coordinator
      await until(`!!document.querySelector('#runs-ask')`, 'runs do not say that they need the OK'); await until(`coordProblem()?.kind === 'trust'`, 'the coordinator waits too'); await js('renderStudio()'); await show('SHOP-101');
      const ask = await text('#runs-ask'); const pin = await text('#pin'); log('o1 ask:', ask, '| header:', await header(), '| ticket:', pin); await shot('1-runs-need-ok');
      check(/Runs and the coordinator need your OK\./.test(ask) && ask.includes(repo) && /no test starts; 3 tickets wait/.test(ask) && !(await js(`!!document.querySelector('#coord-ask')`)), `not one ask for both: ${ask}`);
      check(/Runs (and coordinator )?need your OK…/.test(await header()) && /^Waits for your OK/.test(pin) && /stays in the queue/.test(pin), 'the header or the ticket does not say it');
      for (const w of [1100, 900, 760]) { await size(w); const h = await header(); log(`o1 header at ${w}:`, h); check(/OK…/.test(h), `at ${w} px the header does not say that runs wait`); } await size(1400);
      // a coordinator that works in another folder has an ask of its own beside the one for runs
      await js(`(() => { window.__both = coordWaitsToo; coordWaitsToo = () => false; renderStudio(); renderStatus(); })()`); const h2 = await header(); const asks = await js(`[...document.querySelectorAll('#studio .coord-ask')].map((x) => x.innerText.replace(/\\s+/g, ' '))`); await wait(400); await win.webContents.capturePage(); check((await js(`document.querySelectorAll('#studio .coord-ask').length`)) === 2, 'drawn over before the picture'); await shot('1b-two-asks'); log('o1a two folders:', h2, '|', asks.length, 'boxes');
      check(asks.length === 2 && asks.some((x) => /^Runs need your OK/.test(x)) && asks.some((x) => /coordinator needs your OK/i.test(x)) && /Coordinator needs your OK/.test(h2) && /Runs need your OK/.test(h2), `the two asks are not both said: ${h2} | ${asks.join(' | ')}`); await js(`(() => { coordWaitsToo = window.__both; renderStudio(); renderStatus(); })()`);
      // auto pick-up on: the queue is not worked through
      await js(`(async () => { await S().on(studio.pid, true); await loadStatus(); renderStudio(); })()`); await wait(2500); const q = await tickets(); log('o1b auto pick-up on, no OK:', JSON.stringify(q), '| starts:', starts().length);
      check(q.filter(([, s]) => s === 'queued').length === 3 && starts().length === 0 && settings() === before, 'auto pick-up worked through the queue, or something was trusted without a click'); await js(`(async () => { await S().on(studio.pid, false); await loadStatus(); renderStudio(); })()`);
      // Run test asks first; "Not now" leaves everything as it was
      await click('#studio .run-first'); await until(`!!document.querySelector('#runs-allow')`, 'Run test does not ask for the OK'); const dlg = await text('#overlay .dialog'); log('o1c question:', dlg); await shot('2-question');
      check(dlg.includes(repo) && /records your OK in Claude Code's settings for this folder only/.test(dlg) && /The QA coordinator works here too/.test(dlg), 'the question does not say what Allow does'); await click('#overlay [data-dlg=no]'); await wait(300);
      check(settings() === before && starts().length === 0 && (await tickets()).every(([, s]) => s !== 'failed'), '"Not now" changed something');
      await click('#studio .run-first'); await click('#overlay [data-dlg=allow]'); await until(async () => (await tickets()).some(([k, s]) => k === 'SHOP-101' && ['running', 'needs-you'].includes(s)), 'the ticket whose Run test was pressed starts after Allow');
      const now = JSON.parse(settings()); const was = JSON.parse(before); const added = Object.keys(now.projects).filter((k) => !was.projects[k]); log('o1d Allow → recorded:', added.length, '| header:', await header());
      check(added.length === 1 && now.projects[added[0]].hasTrustDialogAccepted === true && !(await js(`!!document.querySelector('#runs-ask')`)) && !/OK/.test(await header()), 'not only that folder was recorded, or the ask stayed');
      await until(`!coordProblem()`, 'the same OK counts for the coordinator', 20000); await until(`!!chat.health?.coordinator && !chat.health.attached && chat.health.own?.status === 'ready'`, 'the coordinator starts after the one click', 25000);
      // 5 stopping Test Lab's own coordinator holds no run up, and the question says so
      js(`coordControl('stop')`); await until(`!!document.querySelector('#overlay .dialog')`, 'the question before a stop'); const stopQ = await text('#overlay .dialog'); log('o5 stop the coordinator:', stopQ); check(/Runs and auto pick-up go on/.test(stopQ) && !/picked up until/.test(stopQ), 'stopping the coordinator is said to stop the tests'); await click('#overlay [data-dlg=no]'); await wait(200);
      // … and not in the moment it is starting, when Claude Code lists it and Test Lab has not noted it as its own yet
      await js(`(() => { window.__h = chat.health; window.__rh = refreshHealth; refreshHealth = async () => {}; chat.health = { ...chat.health, attached: true, starting: true }; })()`); js(`coordControl('stop')`); await until(`!!document.querySelector('#overlay .dialog')`, 'the question while it starts'); const early = await text('#overlay .dialog'); check(!/was not started by Test Lab/.test(early), `its own coordinator is called foreign while it starts: ${early}`); await click('#overlay [data-dlg=no]'); await js(`(() => { chat.health = window.__h; refreshHealth = window.__rh; })()`); await wait(200);
      // 3 queued, with auto pick-up off
      await show('SHOP-102'); const says = await text('#queued-says'); const group = await js(`[...document.querySelectorAll('#studio .s-group')].map((g) => g.innerText).find((x) => /^QUEUED/.test(x)) ?? ''`); log('o3 queued:', says, '| group:', group); await shot('3-queued-off');
      check(/auto pick-up is off, so it does not start by itself: press Run test when SHOP-101 is done/.test(says) && /do not start by themselves/.test(group), '"Queued" with auto pick-up off reads as if it would start');
      await js(`(async () => { await S().stop(studio.pid); await S().dequeue(studio.pid, 'SHOP-104'); await loadStatus(); renderStudio(); })()`);
      // 2 Jira: the token refused, missing, and Jira not reachable, each in its own words and with its own way out
      const { safeStorage } = require('electron'); const saved = vault(); const jiraKey = Object.keys(saved).find((k) => k.startsWith('jira:'));
      const poll = async () => { await js(`(async () => { await S().poll(studio.pid); await loadStatus(); renderStudio(); })()`); return header(); };
      fs.writeFileSync(vaultFile, JSON.stringify({ ...saved, [jiraKey]: safeStorage.encryptString('expired-token').toString('base64') })); const refused = await poll(); const rb = await text('#jira-ask'); await shot('4-jira-refused'); for (const w of [1000, 760]) { await size(w); const h = await header(); log(`o2 header at ${w}:`, h); check(/Jira (sign-in…|!)/.test(h), `at ${w} px the header hides the Jira problem`); } await size(1400);
      fs.writeFileSync(vaultFile, JSON.stringify(Object.fromEntries(Object.entries(saved).filter(([k]) => k !== jiraKey)))); await js(`(async () => { await loadStudio(); renderStudio(); })()`); const missing = await header(); const mb = await text('#jira-ask');
      log('o2 refused:', refused, '|', rb); log('o2 missing:', missing, '|', mb);
      check(/Jira refused the sign-in…/.test(refused) && /expired/.test(rb) && /No Jira token: enter it…/.test(missing) && /Settings → Jira/.test(mb), 'a refused or missing token is not said in the header');
      await click('#status [data-s=jira-signin]'); await until(`sheet.mode === 'settings' && document.activeElement?.matches('[data-sheet-jira-token]')`, 'the header leads to the token\'s box'); log('o2b token box:', await text('#jira-token-why')); await shot('5-token-box'); check(/No API token is saved/.test(await text('#jira-token-why')), 'the box does not say why it is asked');
      await js(`document.activeElement.value = 'stub-token'`); await click('#sheet [data-sheet=jira-connect]'); await until(`!studio.status.lastError && !document.querySelector('#status .warn')`, 'the header follows a new token at once'); await js(`leaveSheet()`); await wait(200);
      const real = globalThis.fetch; globalThis.fetch = async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); };
      try { const off = await poll(); const ob = await text('#jira-ask'); log('o2c not reachable:', off, '|', ob); await shot('6-jira-unreachable'); check(/Jira not reachable/.test(off) && !/sign-in|token/.test(off) && /The sign-in is not the problem/.test(ob), 'not reachable reads like a sign-in problem'); } finally { globalThis.fetch = real; }
      await click('#jira-ask [data-s=poll]'); await until(`!document.querySelector('#jira-ask')`, 'try again clears it'); log('o2d fixed:', await header());
      // 6 an API key and no Claude Code: what works is said on the readiness line
      const line = async (own, claude) => { await js(`(() => { window.__d ??= { ...studio.data }; studio.builder = newBuilder(); studio.prereqs = { node: 'v22.1.0', npm: '10.0.0', git: 'git version 2.50.0' }; Object.assign(studio.data, { demo: false, canRun: true, engine: { mode: 'api-key', keySet: true, own: ${JSON.stringify(own)}, claude: ${JSON.stringify(claude)} } }); renderStudio(); })()`); return text('#s-ready'); };
      const okLine = await line({ checked: true, version: '2.1.346' }, { checked: true, installed: false }); await shot('7-api-key'); const badLine = await line({ checked: true, version: null }, { checked: true, installed: false }); log('o6', okLine, '||', badLine);
      check(/runs use the Claude Code inside Test Lab \(2\.1\.346\)/.test(okLine) && /no QA coordinator/.test(okLine) && /first run may ask once whether to use this key/.test(okLine) && !/Runs do not/.test(okLine) && /does not start here/.test(badLine) && /no test could start/.test(badLine), 'the readiness line does not say what works with a key only'); await js(`(async () => { studio.builder = null; studio.prereqs = null; await loadStudio(); renderStudio(); })()`);
      // 7 remove the project: refused while it runs, says what goes and what stays, keeps the code folder
      await js(`(async () => { await S().run(studio.pid, 'SHOP-102'); await openSettings(); })()`); await click('#sheet [data-sheet=project-remove]'); const rm = await text('#project-remove'); await shot('8-remove'); log('o7 question:', rm);
      check(/What goes/.test(rm) && /passwords and secret values/.test(rm) && /What stays/.test(rm) && rm.includes(repo) && /Jira: tickets/.test(rm) && /Past sessions/.test(rm), 'the question does not say what goes and what stays');
      await click('#overlay [data-dlg=yes]'); await until(`/SHOP-102 is running/.test(document.querySelector('#remove-note')?.innerText ?? '')`, 'a project whose ticket runs is not refused'); await shot('9-remove-refused'); check(await js(`(async () => (await S().state()).projects.length === 1)()`), 'it was removed while a ticket runs');
      await js(`S().stop(studio.pid)`); await until(`(async () => !(await S().status(${JSON.stringify(pid)})).active)()`, 'the run stops');
      // one of two goes: the other is shown, with its own list, and keeps the Jira token both use
      const two = `${path.dirname(repo)}/second-shop`; fs.mkdirSync(path.join(two, '.git'), { recursive: true });
      const p2 = await js(`(async () => { const b = (await S().state()).projects[0]; const r = await S().saveProject({ project: { ...b, id: undefined, name: 'Second shop', repo: ${JSON.stringify(two)} } }); if (!r.ok) throw new Error(r.error); await S().poll(r.project.id); await S().setActive(r.project.id); studio.pid = r.project.id; await loadStudio(); await loadStatus(); renderStudio(); closeSheet(); await openSettings(); return r.project.id; })()`);
      await click(`#sheet [data-sheet=project-remove][data-pid="${p2}"]`); const rm2 = await text('#project-remove'); check(/Second shop/.test(rm2) && /Jira token (stays|is kept)|another project/i.test(rm2), `the token both projects use is said to go: ${rm2}`); await click('#overlay [data-dlg=yes]');
      await until(`studio.pid === ${JSON.stringify(pid)} && !sheet.mode && studio.status?.tickets?.some((t) => t.key === 'SHOP-102') && /Web shop/.test(document.body.innerText)`, 'the other project is shown'); log('o7a one of two removed →', await header()); check(!/Second shop/.test(await js('document.body.innerText')) && Object.keys(vault()).some((k) => k.startsWith('jira:')), 'the removed project is still shown, or the shared token went');
      await js('openSettings()'); await click('#sheet [data-sheet=project-remove]'); await click('#overlay [data-dlg=yes]'); await until(`(async () => (await S().state()).projects.length === 0)()`, 'the project is removed'); await until(`!!studio.builder && !sheet.mode`, 'the first screen comes back'); await shot('10-removed');
      const left = Object.keys(vault()); log('o7b removed | data folder:', fs.existsSync(path.join(app.getPath('userData'), 'projects', pid)), '| secrets left:', left.join() || 'none', '| code folder:', fs.existsSync(path.join(repo, 'package.json')));
      check(!fs.existsSync(path.join(app.getPath('userData'), 'projects', pid)) && !left.some((k) => /^jira:/.test(k) || k.includes(pid)) && fs.existsSync(path.join(repo, 'package.json')) && /No project yet|Connect Jira/.test(await js('document.body.innerText')), 'something stayed, or the code folder went');
      log('onboarding checks passed');
    } catch (err) { log('FAILED', err.message); await shot('failed').catch(() => {}); }
    done = true; app.quit();
  });
};
