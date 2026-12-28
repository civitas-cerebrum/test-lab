// Driven by tests/window.js; fictional data only. What a setup keeps when another Jira project or another sign-in is
// chosen in it. Its own data folder and its own stand-in Jira, which knows SHOP and OPS (other statuses, other types).
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const wait = (ms) => new Promise((r) => { setTimeout(r, ms); }); const js = (code) => win.webContents.executeJavaScript(code, true); const log = (...a) => console.log('[h]', ...a);
  const until = async (code, ms = 15_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code); if (v) return v; await wait(60); } throw new Error(`timed out: ${code.slice(0, 120)}`); };
  const click = (sel) => js(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const fill = (sel, v, ev = 'input') => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event(${JSON.stringify(ev)}, { bubbles: true })); })()`);
  const shot = async (name) => { const img = await require('./capture')(win); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `setup-projects-${name}.png`), img.toPNG()); };
  const jira = (q) => fetch(`${process.env.TEST_LAB_JIRA_BASE}${q}`); const at = (re) => until(`${re}.test(document.querySelector('.s-steps .on')?.textContent ?? '')`);
  const check = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); }; const same = (a, b, why) => check(JSON.stringify(a) === JSON.stringify(b), `${why}: ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`);
  const rules = `((w, pr, x) => ({ trigger: w.trigger, types: w.types, pass: w.onPass ?? '', fail: w.onFail ?? '', own: x.customJql === undefined ? w.jql : x.customJql ? w.jql : '', mode: pr.defects.mode, bug: pr.defects.issueType, never: pr.moves.never, stages: x.stages.map((s) => s.name), filters: x.filters.map((f) => f.name) }))`;
  const now = async () => JSON.parse(await js(`JSON.stringify(((b) => ${rules}(b.wf, b.practices, b))(studio.builder))`)); const stored = async () => JSON.parse(await js(`S().state().then((r) => JSON.stringify(((p) => ({ key: p.jira.projectKey, ...${rules}(p.workflow, p.practices, p) }))(r.projects.find((p) => p.id === studio.pid))))`));
  const tokens = () => Object.keys(JSON.parse(fs.readFileSync(path.join(process.env.TEST_LAB_USERDATA, 'vault.json'), 'utf8'))).filter((n) => n.startsWith('jira:')).map((n) => n.split(':').at(-1)).sort();
  const choose = (key) => fill('#studio [data-b="projectKey"]', key, 'change'); const next = () => click('#studio [data-s=next]'); const back = async () => { await click('#studio [data-s=back]'); await at(/Connect Jira/); };
  const saveSetup = async () => { await next(); await at(/Review/); await click('#studio [data-s=create]'); await until(`!studio.builder || studio.builder.problems?.length`); const why = await js(`studio.builder ? studio.builder.problems.join(' ') : ''`); check(!why, `not saved: ${why}`); };
  const open = async () => { await js(`startEdit()`); await until(`!!studio.builder?.disc`); await wait(150); };
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      await until(`studio.open && !!studio.builder && !!studio.data`, 30_000); await wait(300);
      const repo = path.join(process.env.T, 'prod1', 'repo'); const shop = { trigger: ['Ready for QA'], types: ['Story'], pass: 'In Review', fail: 'Rework', own: 'project = SHOP AND status = "Ready for QA"', mode: 'subtask', bug: 'Rework', never: ['Done', 'Tested'], stages: ['Smoke'], filters: ['Shop sprint', 'Mine'] };
      // text typed in the setup is there again after every way out of it, for a first setup and with projects; never on the disk
      const ways = { sessions: () => js(`showSessions()`), 'needs you': () => js(`studio.data.projects.length ? openProjectTicket(studio.pid, 'SHOP-102') : openNeeds('damage')`), 'ready to post': () => js(`openTicketCard('SHOP-102', '#pin')`), requests: () => js(`openTicketCard('SHOP-102', '[data-request]')`), damage: () => js(`openNeeds('damage')`) };
      const typedStays = async (which, boxes, open) => { for (const w of which) {
        await open(); for (const [k, v] of Object.entries(boxes)) await fill(`#studio [data-b="${k}"]`, `${v}-${w.length}`); await ways[w](); await until(`!studio.builder`); await wait(200); await click('[data-act=studio]'); await wait(400);
        const got = JSON.parse(await js(`JSON.stringify(Object.fromEntries(${JSON.stringify(Object.keys(boxes))}.map((k) => [k, document.querySelector('#studio [data-b="' + k + '"]')?.value ?? null])))`)); same(got, Object.fromEntries(Object.entries(boxes).map(([k, v]) => [k, `${v}-${w.length}`])), `after ${w}, back in Projects`); } };
      await typedStays(['sessions', 'damage'], { 'jira.site': 'half.atlassian.net', 'jira.email': 'half@example.test', 'jira.token': 'half-typed-token' }, async () => {}); await shot('p0-back');
      { const all = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(path.join(d, e.name)) : e.isFile() ? [path.join(d, e.name)] : [])); const on = all(process.env.TEST_LAB_USERDATA).filter((f) => { try { return fs.readFileSync(f).includes('half-typed-token'); } catch { return false; } }); same(on, [], 'the typed token is on the disk'); check(!(await js(`JSON.stringify({ ...localStorage, ...sessionStorage })`)).includes('half-typed'), 'the typed token is in the page\'s storage'); }
      await fill('[data-b="jira.token"]', ''); log('p0 typed text is kept');
      // a first setup that is given up leaves no token behind
      await fill('[data-b="jira.site"]', 'shop.atlassian.net'); await fill('[data-b="jira.email"]', 'second@example.test'); await fill('[data-b="jira.token"]', 'second-token'); await click('[data-s=next]'); await until(`!!studio.builder.jira.me`);
      const during = tokens(); await js(`leaveSetup(); renderStudio()`); await wait(300); log('p1 given up:', JSON.stringify([during, tokens()])); same([during, tokens()], [['second_example.test'], []], 'a setup that is given up keeps its token');
      await js(`S().jiraConnect({ site: 'shop.atlassian.net', email: 'qa@example.test', token: 'stub-token' })`);
      const made = await js(`S().saveProject(${JSON.stringify({ project: { name: 'Shop', repo, jira: { site: 'shop.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, workflow: { trigger: shop.trigger, types: shop.types, onPass: shop.pass, onFail: shop.fail, assignedTo: 'anyone', jql: shop.own, posts: { comment: true, defects: true, move: true, pr: false } }, stages: [{ id: 's1', name: 'Smoke', purpose: 'custom', statuses: ['In Review'], types: [], onPass: '', onFail: '' }], filters: [{ name: 'Shop sprint', jql: 'project = SHOP AND sprint in openSprints()' }, { name: 'Mine', jql: 'assignee = currentUser()' }], practices: { defects: { mode: 'subtask', issueType: 'Rework', linkType: 'Relates' }, moves: { never: shop.never } }, environments: [], accounts: [], team: [] } })}).then((r) => r.ok ? '' : JSON.stringify(r))`);
      check(!made, made); await js(`loadStudio().then(renderStudio)`); await until(`!!studio.status`); same(await stored(), { key: 'SHOP', ...shop }, 'the project to begin with');
      // an edit of the setup, left for a ticket: what was typed waits; an untouched one is simply closed; cancel ends it
      await typedStays(['sessions', 'needs you', 'ready to post', 'requests'], { repo: path.join(process.env.T, 'half') }, async () => { if (!await js('!!studio.builder')) await open(); }); await shot('p1b-edit-back');
      await ways.sessions(); await js(`startNew()`); await until(`studio.builder?.id === null`); check(!(await js(`studio.builder.repo`)), 'a new setup got the text of another'); await until(`!!studio.builder.jira.me`); await click('#studio [data-s=builder-cancel]'); await js(`startEdit()`); await until(`!!studio.builder`); check(/half/.test(await js(`studio.builder.repo`)), 'the edit that waited is lost'); await click('#studio [data-s=builder-cancel]'); await wait(200);
      await open(); await ways.sessions(); await click('[data-act=studio]'); await wait(300); check(!(await js(`!!studio.builder`)), 'an untouched setup, or a cancelled one, comes back'); same(await stored(), { key: 'SHOP', ...shop }, 'after setups that were left'); log('p1b an edit is kept too');
      // another project: nothing of the one before is chosen in it, it says so, and what Jira proposes for it is
      // (it cannot be read at first: the setup does not go on with SHOP's statuses)
      await open(); await back(); await choose('OPS'); await jira('/__wait?project=OPS&ms=0&fail'); await next(); await until(`!!studio.builder.discError`); same((await now()).trigger, [], 'OPS could not be read, and the chosen statuses'); await next(); await wait(200); check(!/Review/.test(await js(`document.querySelector('.s-steps .on').textContent`)), 'the setup goes on with no statuses read');
      await click('#studio [data-s=discover]'); await until(`!!studio.builder.disc`); await wait(150);
      const ops = await now(); const said = await js(`document.querySelector('#s-left')?.innerText ?? ''`); log('p2 OPS chosen:', JSON.stringify(ops), '|', said); await shot('p2-ops');
      const foreign = (r) => JSON.stringify([r.trigger, r.types, r.pass, r.fail, r.own, r.bug, r.never, r.stages, r.filters]).match(/Ready for QA|Rework|Story|In Review|Done|Tested|SHOP|Smoke|Shop sprint/)?.[0]; check(!foreign(ops), `OPS has something of SHOP: ${foreign(ops)}`);
      same(ops.trigger, ['Ready to test'], 'the status proposed for OPS'); check(/What was set for SHOP is not used for OPS: its statuses, moves, bug type, never-touch list, own pickup query, 1 more stage and 1 saved filter\./.test(said), `it is not said: ${said}`);
      // and back: what was saved is there again; a look at OPS changed nothing
      await back(); await choose('SHOP'); await next(); await until(`studio.builder.disc?.statuses?.some((s) => s.name === 'Rework')`); same(await now(), shop, 'back at SHOP'); check(!(await js(`!!document.querySelector('#s-left')`)), 'it still says that something is not used');
      // the answer about OPS comes while the person is back on step 1 with SHOP: it is not taken for SHOP's; a refusal neither
      for (const fail of ['', '&fail']) {
        await back(); await choose('OPS'); await jira(`/__wait?project=OPS&ms=900${fail}`); await next(); await wait(150); await back(); await choose('SHOP'); await wait(1300); await next(); await wait(600);
        const seen = await js(`JSON.stringify({ chips: [...document.querySelectorAll('#studio .s-status')].map((x) => x.textContent), error: studio.builder.discError })`); log(`p3 a late answer${fail}:`, seen); check(/Ready for QA/.test(seen) && !/Ready to test|busy/.test(seen), `a late answer about OPS shows for SHOP: ${seen}`); same(await now(), shop, 'after the late answer');
      }
      await back(); await choose('OPS'); await next(); await until(`studio.builder.disc?.statuses?.some((s) => s.name === 'Ready to test')`); same(await now(), ops, 'OPS chosen again');
      // saved for OPS, while Settings saved a rule for SHOP: OPS's own are stored, and none of SHOP's come back
      await js(`S().savePart({ pid: studio.builder.id, part: { practices: { moves: { never: ['Done', 'Tested', 'To Do'] } }, agent: { budgetUsd: 30 } } })`); const mine = await now(); await saveSetup();
      const kept = await stored(); log('p4 saved for OPS:', JSON.stringify(kept)); same(kept, { key: 'OPS', ...mine }, 'what is stored for OPS'); check((await js(`S().state().then((r) => r.projects.find((p) => p.id === studio.pid).agent.budgetUsd)`)) === 30, 'what Settings saved is lost');
      // Settings offers what OPS has
      await js(`openSettings()`); await until(`!!document.querySelector('#sheet [data-part="wf.onPass"] option') && !!sheet.statuses?.[studio.pid]`); const offered = await js(`JSON.stringify([...document.querySelectorAll('#sheet [data-part="wf.onPass"] option')].map((o) => o.value))`); check(/Ready to test|Building/.test(offered) && !/Rework/.test(offered), `Settings offers ${offered}`); await js(`closeSheet()`);
      // another sign-in: the one before goes when nothing uses it, on saving; giving a setup up takes only what it brought
      const signIn = async (email, token) => { await back(); await fill('[data-b="jira.email"]', email); await wait(100); await fill('[data-b="jira.token"]', token); await click('#studio [data-s=next]'); await until(`!!studio.builder.jira.me`); };
      await open(); await signIn('second@example.test', 'second-token'); await choose('OPS'); await click('#studio [data-s=builder-cancel]'); await wait(300); same(tokens(), ['qa_example.test'], 'given up'); await js(`loadStatus().then(renderStudio)`);
      await open(); await signIn('second@example.test', 'second-token'); await choose('OPS'); await next(); await until(`!!studio.builder.disc`); same(await now(), mine, 'the same project under another sign-in keeps its rules'); await saveSetup(); log('p5 another sign-in saved:', JSON.stringify(tokens())); same(tokens(), ['second_example.test'], 'the token of the sign-in before stays');
      // a project removed takes every token no other project uses, also one an earlier Test Lab left
      const two = await js(`S().jiraConnect({ site: 'shop.atlassian.net', email: 'qa@example.test', token: 'stub-token' }).then(() => S().saveProject(${JSON.stringify({ project: { name: 'Two', repo, jira: { site: 'shop.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, workflow: { trigger: ['In Review'], types: [], jql: '' }, environments: [], accounts: [], team: [] } })})).then((r) => r.project?.id ?? JSON.stringify(r))`);
      { const f = path.join(process.env.TEST_LAB_USERDATA, 'vault.json'); const v = JSON.parse(fs.readFileSync(f, 'utf8')); v['jira:left.atlassian.net:old_example.test'] = Object.values(v)[0]; fs.writeFileSync(f, JSON.stringify(v)); }
      const gone = JSON.parse(await js(`S().projectRemove(studio.pid).then(JSON.stringify)`)); log('p6 removed:', JSON.stringify(gone), JSON.stringify(tokens())); check(gone.ok, gone); same(tokens(), ['qa_example.test'], `after removing one (the other, ${two}, stays)`);
      log('setup-projects ok');
    } catch (err) { log('FAILED', err.message); await shot('failed').catch(() => {}); }
    app.exit(0);
  });
};
