// What a newcomer changes and undoes: the project's settings one part at a time, a draft's status move, a draft that was
// not posted, and a run cut by quitting. Pure logic, stand-in Jira, fictional data only. Run: npm test
const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path');
const APP = path.join(__dirname, '..'); const temp = require('./temp.js'); const T = temp('t');
const { createProjects, patched } = require(`${APP}/src/product/projects.js`);
const { createPipeline } = require(`${APP}/src/product/pipeline.js`);
const { sessionKit } = require('./session-kit.js');
const { createJiraClient } = require(`${APP}/src/product/jira.js`);
const { discoverRepo, folderOf } = require(`${APP}/src/product/discover.js`);
const { setupProduct } = require(`${APP}/src/product/index.js`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await wait(40); } throw new Error(`timed out: ${fn}`); };
(async () => {
  const jira = await require('./jira-stub.js')();
  const repo = path.join(T, 'repo'); fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'playwright.config.ts'), "export default { use: { baseURL: 'https://staging.shop.example.test' } }");
  fs.writeFileSync(path.join(repo, '.env.example'), 'QA_URL=https://qa.shop.example.test\nADMIN_EMAIL=\n');
  const base = { name: 'Web shop', repo, jira: { site: 'x.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, workflow: { trigger: ['Ready for QA'], types: ['Story', 'Bug'], onPass: 'Tested', onFail: 'Rework' }, practices: { defects: { mode: 'subtask', issueType: 'Rework' }, moves: { never: ['Done'] } }, environments: [{ name: 'staging', url: 'https://staging.shop.example.test' }] };

  // 1 the folder says where each address was read
  assert.deepEqual((await discoverRepo(repo)).urlFiles, { 'https://staging.shop.example.test': 'playwright.config.ts', 'https://qa.shop.example.test': '.env.example' });
  console.log('u1 a found address names its file');

  // a stand-in Claude Code: a script here, an npm-style .cmd shim on Windows, which cannot start a script
  const win = process.platform === 'win32';
  const says = (name, body) => { const js = path.join(T, `${name}.js`); fs.writeFileSync(js, `#!/usr/bin/env node\n${body}\n`); fs.chmodSync(js, 0o755); if (!win) return js; const shim = path.join(T, `${name}.cmd`); fs.writeFileSync(shim, `@node "%~dp0\\${name}.js" %*\r\n`); assert.equal(require(`${APP}/src/winbin.js`).launcher(shim).kind, 'node'); return shim; };
  const signedIn = says('good', "console.log(process.argv.includes('--version') ? '2.1.400 (Claude Code)' : JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max' }))");

  // 2 the main process as the window calls it: one part saved at a time, passwords only ever go in
  const calls = {}; const ipcMain = { handle: (n, fn) => { calls[n] = (...a) => fn({}, ...a); } }; const D = path.join(T, 'data'); fs.mkdirSync(D);
  process.env.TEST_LAB_ENGINE = 'fake'; process.env.TEST_LAB_JIRA_BASE = jira.url; process.env.TEST_LAB_NPM_REGISTRY = 'http://127.0.0.1:9'; process.env.TEST_LAB_CLAUDE_BIN = signedIn; process.env.TEST_LAB_HARNESS = '1';
  const product = setupProduct({ app: { getPath: () => D, isPackaged: false }, ipcMain, safeStorage: { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${Buffer.from(s).toString('hex')}`), decryptString: (b) => Buffer.from(b.toString().replace(/^enc:/, ''), 'hex').toString() }, Notification: { isSupported: () => false }, send: () => {} });
  const conn = await calls['studio-jira-connect']({ site: 'x.atlassian.net', email: 'qa@example.test', token: 'stub-token' }); assert(conn.ok); assert.deepEqual(conn.recent, ['SHOP', 'OPS'], 'the projects worked in lately');
  assert((await calls['studio-jira-connect']({ site: 'x.atlassian.net', email: 'qa@example.test', token: '' })).ok, 'a second project signs in with the saved token');
  const made = await calls['studio-save-project']({ project: { ...base, agent: { model: 'claude-opus-5-5', budgetUsd: 15, autonomy: 'auto' } } }); assert(made.ok, JSON.stringify(made)); const pid = made.project.id;
  const part = (x) => calls['studio-save-part']({ pid, part: x }); const get = () => product.projects.get(pid);
  assert((await part({ agent: { budgetUsd: '30' } })).ok); assert.deepEqual(get().agent, { model: 'claude-opus-5-5', budgetUsd: 30, autonomy: 'auto' }, 'one choice changes, the others stay');
  assert((await part({ agent: { autonomy: 'supervised' } })).ok); assert.equal(get().agent.autonomy, 'supervised'); assert.equal(get().agent.budgetUsd, 30);
  assert((await part({ onFail: '', testData: { mode: 'existing' } })).ok); assert.equal(get().workflow.onFail, null); assert.equal(get().practices.testData.mode, 'existing'); assert.equal(get().workflow.onPass, 'Tested');
  assert.equal((await part({ defects: { mode: 'issue', issueType: '' } })).ok, false, 'a bug style without its issue type is refused'); assert.equal(get().practices.defects.mode, 'subtask');
  assert.equal((await part({ never: ['Done', 'Tested'] })).ok, false, 'a status tickets are moved to cannot be never-touch');
  assert((await part({ never: [] })).ok); assert.deepEqual(get().practices.moves.never, []);
  assert((await part({ repo: '/elsewhere', jira: { site: 'evil.example' } })).ok); assert.equal(get().repo, repo, 'only the fields Settings may set'); assert.equal(get().jira.site, 'x.atlassian.net');
  assert((await part({ notes: 'Staging resets every night.' })).ok); assert.equal(get().notes, 'Staging resets every night.', 'what every run should know is not saved from Settings'); assert.equal(get().agent.budgetUsd, 30);
  { // a list the page read earlier: what was saved since stays; what the page saw and left out goes
    const env = (name) => ({ name, url: `https://${name.toLowerCase()}.example.test` }); const names = () => get().environments.map((e) => e.name).join(); assert((await part({ environments: [env('Review'), env('Staging')] })).ok);
    assert((await part({ environments: [env('Review-app')], known: ['Review'] })).ok); assert.equal(names(), 'Review-app,Staging', 'an environment the page never saw is deleted'); assert((await part({ environments: [env('Review-app')], known: ['Review-app', 'Staging'] })).ok); assert.equal(names(), 'Review-app', 'one taken away is back');
    assert((await part({ accounts: [{ label: 'Later', username: 'l@example.test', password: 'pw-later' }] })).ok); const r = await part({ accounts: [{ label: 'Mine', username: 'm@example.test', env: '' }], known: [] }); assert.deepEqual(r.project.accounts.map((a) => [a.label, a.passwordSet]), [['Mine', false], ['Later', true]], 'an account the page never saw loses its password'); assert((await part({ accounts: [], environments: [] })).ok);
    { // what the page saw and somebody took away meanwhile does not come back with a save of the rest; what the person takes back does
      const two = await part({ accounts: [{ label: 'Admin', username: 'a@example.test', password: 'pw-a' }, { label: 'Buyer', username: 'b@example.test', password: 'pw-b' }], environments: [env('Review'), env('Staging')] }); const seen = two.project.accounts.map((a) => ({ label: a.label, username: a.username, env: a.env })); const known = seen.map((a) => a.env); const accs = () => get().accounts.map((a) => a.label).join();
      assert((await part({ accounts: [seen[0]], known, removed: known[1] })).ok); let r2 = await part({ accounts: [{ ...seen[0], username: 'new@example.test' }, seen[1]], known }); assert(r2.ok, r2.error); assert.equal(accs(), 'Admin', 'an account that was removed elsewhere is back'); assert.deepEqual(r2.gone, [known[1]]); assert.equal(get().accounts[0].username, 'new@example.test', 'the rest is not saved'); assert.equal(r2.project.accounts[0].passwordSet, true);
      r2 = await part({ accounts: [seen[0], { ...seen[1], restore: known[1] }], known }); assert(r2.ok && !r2.gone); assert.equal(accs(), 'Admin,Buyer', 'taken back by the person');
      assert((await part({ environments: [env('Review')], known: ['Review', 'Staging'] })).ok); r2 = await part({ environments: [env('Review'), env('Staging'), env('Third')], known: ['Review', 'Staging'] }); assert.equal(names(), 'Review,Third', 'an environment that was removed elsewhere is back'); assert.deepEqual(r2.gone, ['Staging']); assert((await part({ accounts: [], environments: [] })).ok); }
    assert((await part({ never: ['Done'] })).ok); assert((await part({ neverTouch: { name: 'Closed', on: true } })).ok); assert.deepEqual(get().practices.moves.never, ['Done', 'Closed']); assert((await part({ neverTouch: { name: 'Done', on: false } })).ok); assert.deepEqual(get().practices.moves.never, ['Closed']); assert((await part({ never: [] })).ok);
    const q = (x) => calls['studio-save-queries']({ pid, ...x }); const f = (name) => ({ name, jql: 'project = SHOP' }); assert((await q({ jql: 'project = SHOP', filters: [f('One'), f('Two')] })).ok); assert((await q({ filters: [f('Uno')], known: ['One'] })).ok); assert.deepEqual([get().filters.map((x) => x.name).join(), get().workflow.jql], ['Uno,Two', 'project = SHOP']); assert((await q({ filters: [f('Two')], known: ['Uno', 'Two'] })).ok); assert((await q({ filters: [f('Uno'), f('Two'), f('New')], known: ['Uno', 'Two'] })).ok); assert.equal(get().filters.map((x) => x.name).join(), 'Two,New', 'a filter that was removed elsewhere is back'); assert((await q({ jql: '', filters: [] })).ok);
  }
  console.log('u2 settings save one part at a time and leave the rest of the project as it is');

  // 3 test accounts: the password goes to the vault, never to the file or the answer; a removed account takes it along
  const vaultFile = () => JSON.parse(fs.readFileSync(path.join(D, 'vault.json'), 'utf8')); const names = () => JSON.stringify(vaultFile());
  const a1 = await part({ accounts: [{ label: 'Admin', username: 'admin@example.test', password: 'pw-one-fixture' }, { label: 'Admin!', username: 'second@example.test' }] }); assert(a1.ok);
  assert.deepEqual(a1.project.accounts.map((a) => [a.env, a.passwordSet]), [['ADMIN', true], ['ADMIN_2', false]], 'two labels that give one name get names of their own');
  assert(!JSON.stringify(a1).includes('pw-one-fixture') && !fs.readFileSync(path.join(D, 'projects.json'), 'utf8').includes('pw-one-fixture'), 'the password is neither answered nor in the project file');
  assert(names().includes(`account:${pid}:ADMIN`));
  const a2 = await part({ accounts: [{ label: 'Admin', username: 'admin@example.test', env: 'ADMIN' }] }); assert.deepEqual(a2.project.accounts.map((a) => a.passwordSet), [true], 'saved again without typing it: the password stays');
  assert((await part({ accounts: [] })).ok); assert(!names().includes(`account:${pid}:ADMIN`), 'a removed account leaves no password behind');
  const a3 = await part({ accounts: [{ label: 'Admin', username: 'new@example.test' }] }); assert.equal(a3.project.accounts[0].passwordSet, false, 'a new account does not inherit the old password');
  await part({ accounts: [{ label: 'Admin', username: 'new@example.test', env: 'ADMIN', password: 'pw-two-fixture' }] });
  // removed and taken back: the password comes back with it, and only for "undo"
  assert((await part({ accounts: [], removed: { env: 'ADMIN', id: 'r1' } })).ok); assert(!names().includes(`account:${pid}:ADMIN`)); const back = await part({ accounts: [{ label: 'Admin', username: 'new@example.test', env: 'ADMIN', restore: 'r1' }] }); assert.equal(back.project.accounts[0].passwordSet, true, 'undo brings the password back'); assert(!JSON.stringify(get()).includes('restore'));
  { // a newer account took the name meanwhile, and a second one was removed too: each comes back with its own password
    const pw = () => Object.fromEntries(get().accounts.map((a) => [`${a.label}:${a.env}`, Buffer.from(Buffer.from(vaultFile()[`account:${pid}:${a.env}`] ?? '', 'base64').toString().replace(/^enc:/, ''), 'hex').toString()]));
    const B = (label, more) => ({ label, username: `${label}@example.test`, ...more });
    assert((await part({ accounts: [B('Buyer', { password: 'pw-A-fixture' })] })).ok); assert((await part({ accounts: [], removed: { env: 'BUYER', id: 'a' } })).ok); assert((await part({ accounts: [B('Buyer', { password: 'pw-B-fixture' })] })).ok);
    assert((await part({ accounts: [B('Buyer 2', { env: 'BUYER', restore: 'a' }), B('Buyer', { env: 'BUYER' })] })).ok); assert.deepEqual(pw(), { 'Buyer 2:BUYER_2': 'pw-A-fixture', 'Buyer:BUYER': 'pw-B-fixture' }, 'the one taken back has its own password, the newer one keeps its own');
    // a third account already holds the next free name: nothing of it is touched
    assert((await part({ accounts: [B('Buyer', { env: 'BUYER' })], removed: { env: 'BUYER_2', id: 'y' } })).ok); assert((await part({ accounts: [B('Buyer', { env: 'BUYER' }), B('Other', { env: 'BUYER_2', password: 'pw-C-fixture' })] })).ok);
    assert((await part({ accounts: [B('Buyer 2', { env: 'BUYER_2', restore: 'y' }), B('Buyer', { env: 'BUYER' }), B('Other', { env: 'BUYER_2' })] })).ok); { const all = pw(); assert.equal(all['Buyer:BUYER'], 'pw-B-fixture'); assert.equal(all['Other:BUYER_2'], 'pw-C-fixture'); const mine = Object.entries(all).find(([k]) => k.startsWith('Buyer 2:')); assert.equal(mine[1], 'pw-A-fixture'); assert(!/:(BUYER|BUYER_2)$/.test(mine[0])); }
    assert((await part({ accounts: [B('Buyer', { env: 'BUYER' }), B('Buyer 2', { env: 'BUYER_2', password: 'pw-A-fixture' })] })).ok);
    assert((await part({ accounts: [B('Buyer', { env: 'BUYER' })], removed: { env: 'BUYER_2', id: 'b' } })).ok); assert((await part({ accounts: [], removed: { env: 'BUYER', id: 'c' } })).ok); assert((await part({ accounts: [B('Buyer 2', { env: 'BUYER_2', restore: 'b' })] })).ok); assert((await part({ accounts: [B('Buyer 2', { env: 'BUYER_2' }), B('Buyer', { env: 'BUYER', restore: 'c' })] })).ok);
    assert.deepEqual(pw(), { 'Buyer 2:BUYER_2': 'pw-A-fixture', 'Buyer:BUYER': 'pw-B-fixture' }, 'two removals, both taken back'); }
  for (const [x, re] of [[{ accounts: [{ label: 'Admin', username: 'a' }, { label: ' admin ', username: 'b' }] }, /Two test accounts are called "admin"/], [{ environments: [{ name: 'QA', url: 'https://a.example.test' }, { name: 'QA', url: 'https://b.example.test' }] }, /Two environments are called "QA"/]]) { const r = await part(x); assert.equal(r.ok, false); assert.match(r.error, re); }
  const setup = await calls['studio-save-project']({ project: { ...get(), accounts: [] } }); assert(setup.ok); assert(!names().includes(`account:${pid}:ADMIN`), 'the setup drops the password of an account it removes, too');
  assert.deepEqual(patched(get(), { accounts: [{ label: '2nd shop', username: 'x' }, { label: '客户', username: 'y' }] }).accounts.map((a) => a.env), ['ACCOUNT_2ND_SHOP', 'TEST_ACCOUNT'], 'any label gives a usable name');
  assert.equal((await calls['studio-ticket-text'](pid, 'SHOP-101')).ok, true); assert.equal((await calls['studio-ticket-text'](pid, '../x')).ok, false);
  // what the readiness line and Settings → App read is what the main process really answers
  { const e = (await calls['studio-state']()).engine; assert.deepEqual(['checked', 'installed', 'old', 'signedIn'].map((k) => typeof e.claude[k]), ['boolean', 'boolean', 'boolean', 'boolean']); assert('keySet' in e && 'plan' in e.claude && 'version' in e.claude);
    await calls['studio-engine']({ recheck: true }); assert.equal((await calls['studio-state']()).engine.claude.checked, true, 'check again ends in an answer'); { const c = (await calls['studio-state']()).engine.claude; assert.deepEqual([c.installed, c.version, c.signedIn, c.plan, c.problem], [true, '2.1.400', true, 'max', null]); }
    // the check always ends in an answer: a file that is no program, one that says nothing or never ends, no file at all
    const { claudeStatus } = require(`${APP}/src/product/claude.js`); 
    const broken = path.join(T, win ? 'broken.exe' : 'broken'); fs.writeFileSync(broken, Buffer.from('cffaedfe00000000676172626167652d67617262616765', 'hex')); fs.chmodSync(broken, 0o755);
    for (const [bin, want, ms] of [[broken, [true, 'start']], [path.join(T, 'missing'), [false, undefined]], [says('mute', ''), [true, 'start']], [says('stuck', 'setInterval(() => {}, 1000)'), [true, 'start'], 1500], [says('nosign', "if (process.argv.includes('--version')) console.log('2.1.400 (Claude Code)');"), [true, 'signin']], [says('older', "if (process.argv.includes('--version')) console.log('1.0.1');"), [true, null]]]) { const r = await claudeStatus(bin, ms); assert.deepEqual([r.installed, r.problem], want, path.basename(bin)); }
    const c2 = {}; const D2 = path.join(T, 'data2'); fs.mkdirSync(D2); const was = process.env.TEST_LAB_CLAUDE_BIN; process.env.TEST_LAB_CLAUDE_BIN = broken;
    const p2 = setupProduct({ app: { getPath: () => D2, isPackaged: false }, ipcMain: { handle: (n, fn) => { c2[n] = (...a) => fn({}, ...a); } }, safeStorage: { isEncryptionAvailable: () => false }, Notification: { isSupported: () => false }, send: () => {} }); process.env.TEST_LAB_CLAUDE_BIN = was;
    const r2 = await c2['studio-engine']({ recheck: true }); assert(r2.ok, r2.error); assert.deepEqual([r2.claude.checked, r2.claude.problem], [true, 'start'], 'a Claude Code that will not start is said, not looked for forever'); p2.close(); }
  // a project from before keeps "no limit" when it is saved again
  { const r = await calls['studio-save-project']({ project: { ...get(), agent: { ...get().agent, budgetUsd: 0 } } }); assert(r.ok); const again = await calls['studio-save-project']({ project: { ...get() } }); assert(again.ok); assert.equal(get().agent.budgetUsd, 0); }
  product.close();
  console.log('u3 test accounts: passwords only go in, stay when untouched, and leave with their account');

  // 4 a draft: its status move off and on, "don't post" kept and reopened, the fingerprint following each
  const projects = createProjects({ file: path.join(T, 'projects.json') }); const P = projects.save(base).project.id;
  const vault = { get: () => null, has: () => false }; const client = createJiraClient({ site: 'x.atlassian.net', email: 'qa@example.test', token: 'stub-token', baseUrl: jira.url });
  // every run below is a background session of the stand-in claude, started, watched and stopped by the real driver
  const kit = sessionKit(T, 'use');
  const mk = (dir, told = [], more = {}) => createPipeline({ dir: path.join(T, dir), projects, vault, sessions: kit.driver, timing: kit.timing, jiraFor: () => client, onChange: () => {}, notify: (n) => told.push(n), ...more });
  const pipe = mk('state'); await pipe.poll(P); const tk = (p = pipe, k = 'SHOP-101') => p.status(P).tickets.find((t) => t.key === k);
  // the person answers a waiting session in its terminal; here every wait is answered until the ticket has its draft
  const drafted = (p, k) => until(() => { kit.answer(p, P); const x = tk(p, k); return x?.state === 'awaiting-approval' ? x : null; }, 15000);
  assert((await pipe.run(P, 'SHOP-101')).ok); await drafted(pipe, 'SHOP-101'); const sha = tk().draft.sha; assert.equal(tk().draft.move, 'Tested');
  assert(pipe.setMove(P, 'SHOP-101', false).ok); assert.equal(tk().draft.move, null); assert.notEqual(tk().draft.sha, sha); assert.equal((await pipe.post(P, 'SHOP-101', sha)).ok, false, 'an approval of the draft with the move does not fit the one without');
  assert(pipe.setMove(P, 'SHOP-101', true).ok); assert.equal(tk().draft.move, 'Tested'); assert.equal(tk().draft.sha, sha, 'put back, it is the same draft');
  pipe.setMove(P, 'SHOP-101', false); pipe.editDraft(P, 'SHOP-101', 'Edited by a person.'); const kept = tk().draft.sha;
  assert(pipe.reject(P, 'SHOP-101').ok); assert.equal(tk().state, 'rejected'); assert.equal((await pipe.post(P, 'SHOP-101', kept)).ok, false);
  assert(pipe.reopen(P, 'SHOP-101').ok); assert.equal(tk().state, 'awaiting-approval'); assert.match(tk().draft.text, /Edited by a person/); assert.equal(tk().draft.sha, kept); assert.equal(pipe.reopen(P, 'SHOP-101').ok, false, 'nothing left to reopen');
  // a draft that was not posted and is then run again is kept with the ticket's earlier drafts, edits and all, and comes back
  { assert(pipe.reject(P, 'SHOP-101').ok); pipe.requeue(P, 'SHOP-101'); assert((await pipe.run(P, 'SHOP-101', { again: true })).ok); await until(() => tk().earlier?.length === 1);
    assert.match(tk().earlier[0].text, /Edited by a person/); assert.equal(tk().earlier[0].move, null, 'the earlier draft keeps its switched-off move');
    await until(() => tk().runs.at(-1).job, 8000); await pipe.stop(P); await until(() => tk().state === 'stopped', 8000); assert(pipe.restoreDraft(P, 'SHOP-101').ok); assert.equal(tk().state, 'awaiting-approval'); assert.equal(tk().draft.sha, kept, 'brought back, it is the draft that was set aside'); }
  const n0 = jira.writes.length; assert((await pipe.post(P, 'SHOP-101', kept)).ok); await until(() => tk().state === 'posted'); assert(!jira.writes.slice(n0).some((w) => w.kind === 'move'), 'the move that was switched off is not sent'); assert(jira.writes.length > n0);
  console.log('u4 a draft: the move switches off and on, "don\'t post" keeps it, reopening gives the same draft back; run again keeps it among the earlier drafts');
  { // the coordinator's bugs set aside with "don't post" come back too, and the ticket is itself in between
    assert((await pipe.propose(P, 'SHOP-101', { summary: 'Fee dropped', actual: 'The fee is gone.', origin: 'unknown' })).ok); assert.equal(tk().state, 'awaiting-approval');
    pipe.reject(P, 'SHOP-101'); assert.equal(tk().state, 'posted'); assert.equal(tk().shelved.defects.length, 1);
    assert(pipe.reopen(P, 'SHOP-101', 'bugs').ok); assert.equal(tk().state, 'awaiting-approval'); assert.equal(tk().draft.defects[0].summary, 'Fee dropped'); assert(!tk().shelved);
    pipe.reject(P, 'SHOP-101'); assert.equal(tk().state, 'posted'); console.log('u4b proposed bugs that were not filed can be reopened'); }

  // 5 quitting does not cut a run: its session keeps testing in Claude Code, and the next start finds it and goes on
  // (the quit question says so: src/main.js mayQuit). Only a run that never got a session is said as cut.
  assert((await pipe.run(P, 'SHOP-102')).ok); await until(() => tk(pipe, 'SHOP-102').runs.at(-1).job && tk(pipe, 'SHOP-102').state === 'needs-you', 15000); const job5 = tk(pipe, 'SHOP-102').runs.at(-1).job; pipe.close(); await wait(400);
  assert((await kit.driver.list()).some((x) => x.id === job5), 'quitting stopped the session of a run');
  const told = []; const next = mk('state', told); const cut = tk(next, 'SHOP-102');
  assert(['running', 'needs-you'].includes(cut.state), `a run whose session lives was not taken up again: ${cut.state}`); assert.equal(next.status(P).active?.key, 'SHOP-102'); assert.equal(told.filter((n) => n.kind === 'unfinished').length, 0);
  await drafted(next, 'SHOP-102'); assert.equal(tk(next, 'SHOP-102').runs.at(-1).job, job5, 'the verdict came from another session than the one that was running at the quit'); next.close();
  console.log('u5 quitting leaves a run\'s session running; the next start takes it up and reads its verdict');
  // 6 an account given in Settings reaches the run (also when the project uses its folder's own env files): its name in
  // the brief, its password only in what the session's shell is handed. (A run stopped at the spending limit, and
  // continued with the limit as it is then: tests/product.test.js 17.)
  { const starts = []; const kept = { [`account:${P}:ADMIN`]: 'pw-run-fixture' };
    projects.save({ ...patched(projects.get(P), { accounts: [{ label: 'Admin', username: 'admin@example.test', env: 'ADMIN' }], agent: { budgetUsd: 5 } }), practices: { ...projects.get(P).practices, credentials: { source: 'repo-env', note: '' } } });
    const p6 = mk('state6', [], { vault: { get: (k) => kept[k] ?? null, has: (k) => k in kept }, sessions: { ...kit.driver, start: (o) => { starts.push(o); return kit.driver.start(o); } } });
    await p6.poll(P); assert((await p6.run(P, 'SHOP-104')).ok);
    assert.equal(starts[0].secrets.ADMIN_USERNAME, 'admin@example.test'); assert.equal(starts[0].secrets.ADMIN_PASSWORD, 'pw-run-fixture'); const brief = starts[0].args.at(-1);
    assert.match(brief, /Admin: username admin@example\.test, password in the environment variable ADMIN_PASSWORD/); assert(!starts[0].args.join('\n').includes('pw-run-fixture'), 'the password is in the session\'s arguments');
    await p6.stop(P); p6.close();
    console.log('u6 a test account reaches the run without its password in the text or the arguments'); }
  // 7 what an agent writes into its run folder: a password in it is masked in the files that stay on disk, also when it
  // is written differently inside JSON, and when the file is no JSON at all
  { const pw = 'pw"fix\\ture-7'; const kept = { [`account:${P}:ADMIN`]: pw };
    const p7 = mk('state7', [], { vault: { get: (k) => kept[k] ?? null, has: (k) => k in kept } }); await p7.poll(P); p7.requeue(P, 'SHOP-104'); assert((await p7.run(P, 'SHOP-104')).ok);
    const rid = tk(p7, 'SHOP-104').runs.at(-1).id; const rdir = path.join(projects.get(P).repo, '.testlab', 'runs', rid); assert(fs.existsSync(rdir), 'the run has no folder');
    fs.writeFileSync(path.join(rdir, 'notes.json'), JSON.stringify({ verdict: 'pass', summary: 'Works.', comment: `Signed in with ${pw}.` })); fs.writeFileSync(path.join(rdir, 'plain'), `no json, ${pw}`);
    await until(() => tk(p7, 'SHOP-104').runs.at(-1).job, 8000); await p7.stop(P); await until(() => tk(p7, 'SHOP-104').state === 'stopped', 8000);
    const disk = JSON.parse(fs.readFileSync(path.join(rdir, 'notes.json'), 'utf8')); assert.equal(disk.comment, 'Signed in with ••••••.'); assert.equal(disk.verdict, 'pass'); assert.equal(fs.readFileSync(path.join(rdir, 'plain'), 'utf8'), 'no json, ••••••');
    const grep = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? grep(path.join(d, e.name)) : [path.join(d, e.name)])).filter((f) => { const x = fs.readFileSync(f, 'utf8'); return x.includes(pw) || x.includes(JSON.stringify(pw).slice(1, -1)); });
    assert.deepEqual([...grep(rdir), ...grep(path.join(T, 'state7'))], [], 'the password is in no file of the run'); p7.close();
    console.log('u7 a password in what an agent wrote into its run folder is masked on disk too, also as JSON writes it'); }
  // 8 a folder as people type it, on every system
  { const home = path.join(T, 'home'); fs.mkdirSync(path.join(home, 'work', 'shop'), { recursive: true });
    assert.equal(folderOf(' ~/work/shop ', home), path.join(home, 'work', 'shop')); assert.equal(folderOf('~\\work\\shop', home), path.join(home, 'work', 'shop')); assert.equal(folderOf('~', home), home); assert.equal(folderOf('~other/x', home), '~other/x'); assert.equal(folderOf('  /a b/c ', home), '/a b/c');
    const r = await discoverRepo(' ~/work/shop ', home); assert.equal(r.ok, true); assert.equal(r.dir, path.join(home, 'work', 'shop'), 'the project keeps the real folder'); assert.equal((await discoverRepo('   ')).ok, false);
    // the home folder is told apart from a project's folder, and so is one whose git repository is the home folder
    { const os = require('node:os'); const real = os.homedir; const at = fs.realpathSync(home); os.homedir = () => at; try { const say = async (d) => (await calls['studio-repo-discover'](d)).home; assert.equal(await say(at), true); assert.equal(await say(path.join(at, 'work', 'shop')), false); fs.mkdirSync(path.join(at, '.git')); assert.equal(await say(path.join(at, 'work', 'shop')), true, 'its git repository is the home folder'); fs.rmSync(path.join(at, '.git'), { recursive: true }); } finally { os.homedir = real; } }
    console.log('u8 the project folder may be typed with ~ and with spaces around it'); }
  // 8b a folder without its full path is another one wherever Test Lab is started: it is refused, also when it is there just now
  { const { isFull } = require(`${APP}/src/full-path.js`); const W = path.win32; const X = path.posix;
    for (const p of ['C:\\work', 'c:/work/web-shop', '\\\\server\\share\\shop', '//server/share', '\\\\?\\C:\\work']) assert.equal(isFull(p, W), true, p); for (const p of ['C:work', 'C:', '\\work', '/work', 'work\\shop', '.', '..\\shop', '', null]) assert.equal(isFull(p, W), false, String(p));
    for (const p of ['/', '/work/shop']) assert.equal(isFull(p, X), true); for (const p of ['work/shop', '.', './shop', '../shop', '~other/x', '', undefined]) assert.equal(isFull(p, X), false, String(p));
    const { world } = require('./world.js')(T, () => jira); let phoning = false; const w = world('rel', {}, { pipeline: { phones: { on: () => phoning, inUse: () => null, off: () => null, adb: async () => null, holders: () => [], desk: () => ({ letGo: async () => {}, held: () => [], end: async () => {} }) } } }); const was = process.cwd(); const typed = path.relative(T, w.repo); process.chdir(T);
    try {
      assert(fs.statSync(typed).isDirectory()); for (const p of [typed, '.', `.${path.sep}${typed}`]) { const r = await discoverRepo(p); assert.equal(r.ok, false, p); assert.match(r.error, /is not a full path, such as /); }
      const now = w.projects.get(w.pid); const no = w.projects.save({ ...now, repo: typed }); assert.equal(no.ok, false); assert.match(no.problems.join(), /project folder .* is not a full path.*choose it again/i); assert.equal(w.projects.get(w.pid).repo, w.repo);
      const code = (codeRepos) => w.projects.save({ ...w.projects.get(w.pid), practices: { ...now.practices, preMerge: { ...now.practices.preMerge, codeRepos } } }); assert.match(code([typed]).problems.join(), /Folder with the code: .* is not a full path/); assert(code([w.repo]).ok); assert(code([]).ok);
      // the checkout in Settings, and the folder the coordinator works in
      const S = require(`${APP}/src/settings.js`); const key = S.GROUPS.flatMap((g) => g.fields.map((f) => [`${g.file}:${f.key}`, f])).find(([, f]) => f.workspace)[0]; const { envKey } = require(`${APP}/src/legacy.js`); const env = { [envKey('ENV')]: path.join(T, 'rel-env') };
      assert.throws(() => S.save({ values: { [key]: typed }, env }), /is not a full path/); assert(!fs.existsSync(path.join(T, 'rel-env')), 'nothing is saved'); S.save({ values: { [key]: ` ${w.repo} ` }, env }); assert(fs.readFileSync(path.join(T, 'rel-env'), 'utf8').includes(path.basename(w.repo)));
      const { chooseFolder } = require(`${APP}/src/coordinator.js`); assert.equal(chooseFolder({ workspace: null, folders: [typed], home: T }), null); assert.equal(chooseFolder({ workspace: w.repo, folders: [w.repo, 'other/shop'], home: path.join(T, 'home'), override: '.' }), w.repo);
      // one an older Test Lab saved: nothing starts in it, wherever Test Lab was started, and it can be chosen again
      const f = path.join(w.kit.data, 'projects.json'); const j = JSON.parse(fs.readFileSync(f, 'utf8')); j.projects[0].repo = typed; fs.writeFileSync(f, JSON.stringify(j)); w.restart(); assert.equal(w.projects.get(w.pid).repo, typed, 'it is not changed by itself');
      // nor is anything read in the folder it seems to mean, seen from where Test Lab was started (its phones, its .env files)
      const read = []; const real = {}; for (const k of ['readdirSync', 'readFileSync', 'statSync', 'existsSync', 'openSync']) { real[k] = fs[k]; fs[k] = (p, ...a) => { if (typeof p === 'string' && k !== 'statSync' && !path.isAbsolute(p) && path.normalize(p).startsWith(typed)) read.push(`${k} ${p}`); return real[k](p, ...a); }; }
      phoning = true; let r; try { await w.pipe.poll(w.pid); r = await w.run('SHOP-101'); } finally { Object.assign(fs, real); phoning = false; } assert.deepEqual([...new Set(read)], []); assert.equal(r.ok, false); assert.match(r.error, /was saved without its full path, so which folder it means is not known\. Choose it again/); assert(!w.ticket('SHOP-101')?.runs?.length, 'a run was started'); assert(!fs.existsSync(path.join(w.repo, '.testlab')), 'something was written in the folder it seems to mean');
      assert(w.projects.save({ ...w.projects.get(w.pid), repo: w.repo }).ok); const go = await w.run('SHOP-101'); assert.equal(go.ok, true, go.error);
    } finally { process.chdir(was); await w.close(); }
    console.log('u8b a folder without its full path is refused wherever one can be given, and one that is saved already has to be chosen again'); }
  // 9 opening a ticket when there is no loop workspace is no error
  { const { ticketDetail } = require(`${APP}/src/indexer.js`); assert.equal(ticketDetail({ error: 'No workspace configured', roots: [], items: [], tickets: {} }, 'SHOP-101'), null); console.log('u9 a ticket of a new project opens without an error in the log'); }
  // u10 the guide and the website name what the app shows: the ticket states, the lanes, how often Jira is checked
  {
    const root = path.join(__dirname, '..'); const read = (f) => fs.readFileSync(path.join(root, f), 'utf8'); const guide = read('docs/guide.md'); const site = read('site/index.html'); const app = read('renderer/studio.js');
    const states = [...new Set([...app.match(/const GROUP_NAME = \{([^}]*)\}/)[1].matchAll(/: (?:'([^']+)'|"([^"]+)")/g)].map((m) => (m[1] ?? m[2]).toLowerCase()))]; assert(states.length >= 10);
    for (const [name, line] of [['guide', guide.match(/The board lists tickets by state:[^\n]*/)[0]], ['site', site.match(/Tickets are grouped by where they stand:[^<]*/)[0]]]) for (const x of states) assert(new RegExp(`(: |, |and )${x}(,|\\.| \\()`).test(line), `the ${name} does not list the state "${x}"`);
    const lanes = guide.match(/Lanes are the pipeline's stages[^\n]*/)[0]; for (const l of require('../src/indexer').LANES) assert(lanes.includes(l.name.replace(/ on test env$/, '')), `the guide does not name the lane "${l.name}"`);
    assert.deepEqual([...read('renderer/setup-fields.js').match(/const POLL_EVERY = \[(.*)\];/)[1].matchAll(/\[(\d+),/g)].map((m) => Number(m[1])), [5, 10, 30, 60]); for (const t of [guide, site]) assert(/every 5, 10 or 30 minutes or every hour/.test(t) && !/2 to 120/.test(t), 'how often Jira is checked');
    assert(!/coordination\/[^\n]{0,40}in Test Lab's data folder[^\n]{0,20}(and|,)/.test(guide.replace(/Files from the old place[^\n]*/, '')) && !/coordinator ready/.test(guide)); console.log('u10 the guide and the website name the states, lanes and intervals the app shows');
  }
  // u11 texts send people only where something is, and the website promises only what the app does today
  {
    const root = path.join(__dirname, '..'); const read = (f) => fs.readFileSync(path.join(root, f), 'utf8'); const list = (d) => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.js')).map((f) => `${d}/${f}`);
    const code = [...list('renderer'), ...list('src'), ...list('src/product')].map(read).join('\n'); const site = read('site/index.html'); const readme = read('README.md'); const guide = read('docs/guide.md');
    for (const x of [/API key in the project setup/, /project's setup \(Before merge\)/, /"Jira checked"/, /until the loop runs again/]) assert.doesNotMatch(code, x);
    const chips = site.match(/<div class="chips reveal"[\s\S]*?<\/div>/)[0]; assert.doesNotMatch(chips, /custom properties|pre-merge|message the agent/i, 'the short list promises what the setup cannot add');
    for (const [name, t] of [['site', site], ['README', readme], ['guide', guide]]) assert.doesNotMatch(t, /results (were|are) posted/, `the ${name}: the coordinator is told only of what Test Lab posts by itself`);
    console.log('u11 texts lead to screens that exist; the website\'s short list holds what the app does today');
  }
  // u12 a new project runs on Claude Opus 5.6; one that is there keeps its model, also one from before a model was stored
  {
    const add = async (agent, name) => (await calls['studio-save-project']({ project: { ...base, name, ...(agent ? { agent } : {}) } })).project.id; const model = (id) => product.projects.get(id).agent.model;
    const fresh = await add(null, 'New shop'); assert.equal(model(fresh), 'claude-opus-5-6'); const s56 = await add({ model: 'claude-sonnet-5-6' }, 'Cheap shop'); assert.equal(model(s56), 'claude-sonnet-5-6');
    const f = path.join(D, 'projects.json'); const all = JSON.parse(fs.readFileSync(f, 'utf8')); const old = all.projects.find((p) => p.id === fresh); const kept = all.projects.find((p) => p.id === pid).agent.model; delete old.agent.model; fs.writeFileSync(f, JSON.stringify(all));
    assert.equal(model(fresh), 'claude-opus-5-5', 'a project without a stored model went to another one by itself'); assert.equal(model(pid), kept); assert.equal(kept, 'claude-opus-5-5');
    console.log('u12 new projects run on Claude Opus 5.6; the others keep their model');
  }
  // u13 Markdown as Jira gets it: its own tables, lists, links, code and rules, never the signs; the preview is what is sent
  {
    const { markdownToAdf, adfText } = require('../src/product/jira.js'); const { jiraText } = require('../renderer/jira-text.js'); const kinds = (md) => markdownToAdf(md).content.map((x) => x.type).join(' '); const has = (md, ...parts) => { const h = jiraText(md); for (const p of parts) assert(h.includes(p), `${JSON.stringify(md)} became ${h}, without ${p}`); };
    const T1 = 'Results:\n| Criterion | Result |\n|---|:-:|\n| 1. **Two** `SAVE10` | [run](https://ci.example.test/7) |\n| a \\| b | Pass | and more | `x|y` |\n| alone |\n\nBugs filed: SHOP-500';
    assert.equal(kinds(T1), 'paragraph table paragraph'); const t = markdownToAdf(T1).content[1]; assert.deepEqual(t.content.map((r) => [r.type, ...r.content.map((c) => c.type)].join(' ')), ['tableRow tableHeader tableHeader', ...Array(3).fill('tableRow tableCell tableCell')]); for (const r of t.content) for (const c of r.content) assert.equal(c.content[0].type, 'paragraph');
    assert.deepEqual(t.content[1].content[0].content[0].content, [{ type: 'text', text: '1. ' }, { type: 'text', text: 'Two', marks: [{ type: 'strong' }] }, { type: 'text', text: ' ' }, { type: 'text', text: 'SAVE10', marks: [{ type: 'code' }] }]); assert.deepEqual(t.content[1].content[1].content[0].content[0].marks, [{ type: 'link', attrs: { href: 'https://ci.example.test/7' } }]);
    has(T1, '<td>a | b</td><td>Pass | and more | <code>x|y</code></td>', '<td>alone</td><td></td>'); assert(!/\|---|\*\*/.test(jiraText(T1)));
    has('1. first\n   - inner\n     1. deep\n2. second', '<ol><li>first<ul><li>inner<ol><li>deep</li></ol></li></ul></li><li>second</li></ol>'); assert.deepEqual(markdownToAdf('3. c\n4. d').content[0].attrs, { order: 3 }); assert.equal(kinds('```js\nconst a = "**b**";\n```\n\n---\n\n> said\n\n## Next `c`'), 'codeBlock rule blockquote heading'); has('```js\nconst a = "**b**";\n```', '**b**');
    has('one\r\ntwo', 'one<br>two'); has('A <b>tag</b> & "quotes" ~5 s', 'A &lt;b&gt;tag&lt;/b&gt; &amp; &quot;quotes&quot; ~5 s'); has('**open and `half', '**open and `half'); has('[local](./a.txt) [x](javascript:alert(1))', '[local](./a.txt) [x](javascript:alert(1))'); has('- [x] done\n- [ ] not', '☑ done', '☐ not');
    // only what Jira takes: no empty text, code with no other mark but a link, in a list and a quote only the blocks they may hold
    const HOLDS = { doc: 'paragraph heading bulletList orderedList codeBlock rule blockquote table', bulletList: 'listItem', orderedList: 'listItem', listItem: 'paragraph bulletList orderedList codeBlock', blockquote: 'paragraph bulletList orderedList codeBlock', table: 'tableRow', tableRow: 'tableHeader tableCell', tableHeader: 'paragraph', tableCell: 'paragraph', paragraph: 'text hardBreak', heading: 'text hardBreak', codeBlock: 'text' };
    const look = (n, md) => { if (n.type === 'text') { assert(n.text, md); const m = (n.marks ?? []).map((x) => x.type); assert(!m.includes('code') || m.every((x) => x === 'code' || x === 'link'), md); assert.equal(new Set(m).size, m.length); } for (const c of n.content ?? []) { assert(HOLDS[n.type].split(' ').includes(c.type), `${c.type} in ${n.type}: ${md}`); look(c, md); } if (n.type === 'listItem') assert(/^(paragraph|codeBlock)$/.test(n.content[0]?.type), md); };
    for (const md of [T1, '', '- # head\n- \n- > q\n  > # h\n  > > deeper\n- | a | b |\n  |---|---|\n  | 1 | 2 |\n- ***\n', '> | a |\n> |---|\n> | 1 |\n> ---\n> # h', '**`c`** *__b__* ~~`d`~~ [`e`](https://x.example.test) [**`f`**](https://x.example.test)', '| a |\n|---|', '| a | b |\n|---|---|\n| | |', '```\n```', '<div>\n\n</div>', '- - - x', '![p](https://x.example.test/a.png)', '#', '&nbsp;', '[a]: https://x.example.test\n[a]', 'a<br>b  \nc\\\nd']) look(markdownToAdf(md), md);
    assert.match(adfText(markdownToAdf(T1)), /Criterion \| Result\n1\. Two SAVE10 \| run\n/); // (as a ticket's own table is read)
    const { secretsIn } = require('../src/product/secrets.js'); assert(secretsIn('| Field | Value |\n|---|---|\n| password | Zx81-kv77Q |', []).length, 'a password in a table'); const { contradicts } = require('../src/product/doubts.js'); assert(contradicts(T1.replace('alone', 'AC2 | fails'), 'pass'), 'a failing row of a pass');
    console.log('u13 Markdown reaches Jira as its own tables, lists, links and code, and the preview shows just that');
  }
  // u14 a text no one wrote for a reader (thousands of signs that begin something, quotes in quotes) is still sent, as text
  {
    const { markdownToAdf, adfText } = require('../src/product/jira.js'); const { jiraText } = require('../renderer/jira-text.js'); const N = 30000; const long = (x) => x.repeat(Math.ceil(N / x.length)).slice(0, N); const said = (md) => adfText(markdownToAdf(md)).replace(/\s+/g, '');
    for (const x of ['*a ', '**a ', '_a ', '[', '![', '[a](', '`a ', '~~a ', '<', '!', '> ', '- ', '> - ']) { const md = long(x); const at = performance.now(); const out = said(md); jiraText(md); const ms = performance.now() - at; assert(ms < 3000, `${JSON.stringify(x)} took ${ms | 0} ms`); if (!/^[->]/.test(x)) assert.equal(out, md.replace(/\s+/g, ''), x); }
    const deep = `${'>'.repeat(4000)} the end`; assert.match(said(deep), /theend$/); assert.match(jiraText(`${'- '.repeat(500)}the end`), /the end/);
    assert(jiraText('> > > - **in** [here](https://x.example.test)').includes('<strong>in</strong> <a href="https://x.example.test">here</a>'), 'what people do nest stays'); assert(jiraText('**b** '.repeat(60)).includes('<strong>b</strong>'));
    { const l = Array.from({ length: 60 }, (_, i) => `AC ${i}: \`SAVE10\` on \`cart_total\` **passes** !`).join('\n'); const h = jiraText(l); assert.deepEqual([h.split('<strong>passes</strong>').length, h.split('<code>cart_total</code>').length, h.split('<br>').length], [61, 61, 60], 'sixty lines in a row keep their marks'); }
    for (const x of ['x](https://e.example)```] here', '[a](https://)', '[a](http://?x)', '[a](mailto:)', '![a](https://)']) assert(!/<a /.test(jiraText(x)) && jiraText(x).includes(x), `${x}: ${jiraText(x)}`); console.log('u14 a long row of signs and a deep nest are sent as text, in no time; a link to nowhere stays text');
  }
  { const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'); // u15 stages that feed each other are warned about in the setup and in Settings, and nothing else is
    const src = read('renderer/setup-fields.js'); const from = src.indexOf('const pickedIn'); const { pickedIn, circlesOf } = new Function(`${src.slice(from, src.indexOf('function moveRow'))}; return { pickedIn, circlesOf };`)();
    const main = { id: 'main', name: 'Test', statuses: ['Ready for QA'], onPass: 'Tested', onFail: 'Rework' }; const pre = { id: 'pre', name: 'Before merge', statuses: ['In Review'], onPass: 'Ready for QA', onFail: 'Rework' };
    assert.deepEqual(circlesOf([main, pre]), [], 'one stage after the other is no circle'); const said = circlesOf([{ ...main, onFail: 'In Review' }, pre]); assert.equal(said.length, 1); assert.match(said[0], /^Tickets can go round in a circle: "Test" moves a failed one to "In Review", where "Before merge" picks it up; "Before merge" moves a passed one to "Ready for QA", where "Test" picks it up\. .*once per stage in 24 hours; after that it waits for you\.$/);
    assert.equal(circlesOf([{ ...main, onFail: 'in review' }, { ...pre, jql: 'project = SHOP AND status IN ("In Review", Blocked)' }]).length, 1, 'by a query of its own'); assert.equal(circlesOf([{ ...main, onFail: 'In Review', posts: { move: false } }, pre]).length, 0, 'a stage that moves nothing');
    const third = { id: 'c', name: 'Third', statuses: ['Tested'], onPass: 'In Review', onFail: '' }; assert.equal(circlesOf([main, pre, third]).length, 1, 'over three stages'); assert.deepEqual(pickedIn({ jql: 'status = Tested AND status not in ("Done") AND status != "Closed"' }), ['Tested']); assert.deepEqual(circlesOf([{ ...main, onPass: 'Ready for QA' }]), [], 'one that feeds itself is said beside the choice');
    assert(/circlesOf\(c\.stages\)/.test(src) && /circlesOf\(stages\)/.test(read('renderer/studio.js')), 'shown nowhere'); console.log('u15 stages that feed each other are warned about, where the moves are chosen');
  }
  if (process.platform !== 'win32') { // u16 a slow git never holds the app up while a folder is read (the stand-in git is a shell script)
    const bin = path.join(temp('slowgit'), 'bin'); fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nsleep 0.4\necho true\n', { mode: 0o755 }); const was = process.env.PATH; process.env.PATH = `${bin}${path.delimiter}${was}`;
    let last = Date.now(); let gap = 0; const beat = setInterval(() => { gap = Math.max(gap, Date.now() - last); last = Date.now(); }, 20);
    try { const r = await discoverRepo(path.dirname(bin)); gap = Math.max(gap, Date.now() - last); assert.equal(r.isGit, true); assert(gap < 300, `the app stood still for ${gap} ms`); } finally { clearInterval(beat); process.env.PATH = was; fs.rmSync(path.dirname(bin), { recursive: true, force: true }); }
    console.log('u16 a slow git does not hold the app up');
  }
  jira.close(); console.log('all usability checks passed');
})().catch((e) => { console.error('FAILED', e.stack ?? e); process.exit(1); });
