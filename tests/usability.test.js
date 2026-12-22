// What a newcomer changes and undoes: the project's settings one part at a time, a draft's status move, a draft that was
// not posted, and a run cut by quitting. Pure logic, stand-in Jira, fictional data only. Run: npm test
const assert = require('node:assert'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const APP = path.join(__dirname, '..'); const T = fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-use-'));
const { createProjects, patched } = require(`${APP}/src/product/projects.js`);
const { createPipeline } = require(`${APP}/src/product/pipeline.js`);
const { createFakeEngine } = require(`${APP}/src/product/engine.js`);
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
  const base = { name: 'Web shop', repo, jira: { site: 'x.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, workflow: { trigger: ['Ready for QA'], types: ['Story', 'Bug'], onPass: 'Tested', onFail: 'Rework', posting: 'confirm' }, practices: { defects: { mode: 'subtask', issueType: 'Rework' }, moves: { never: ['Done'] } }, environments: [{ name: 'staging', url: 'https://staging.shop.example.test' }] };

  // 1 the folder says where each address was read
  assert.deepEqual(discoverRepo(repo).urlFiles, { 'https://staging.shop.example.test': 'playwright.config.ts', 'https://qa.shop.example.test': '.env.example' });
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
  const mk = (dir, told = []) => createPipeline({ dir: path.join(T, dir), projects, vault, engine: createFakeEngine(), jiraFor: () => client, onChange: () => {}, notify: (n) => told.push(n) });
  const pipe = mk('state'); await pipe.poll(P); const tk = (p = pipe, k = 'SHOP-101') => p.status(P).tickets.find((t) => t.key === k);
  const ask = async (p, kind) => until(() => p.status(P).active?.requests.find((x) => x.kind === kind));
  await pipe.run(P, 'SHOP-101'); pipe.answer(P, (await ask(pipe, 'permission')).id, { allow: true }); pipe.answer(P, (await ask(pipe, 'question')).id, { x: 'staging' });
  await until(() => tk().state === 'awaiting-approval'); const sha = tk().draft.sha; assert.equal(tk().draft.move, 'Tested');
  assert(pipe.setMove(P, 'SHOP-101', false).ok); assert.equal(tk().draft.move, null); assert.notEqual(tk().draft.sha, sha); assert.equal((await pipe.post(P, 'SHOP-101', sha)).ok, false, 'an approval of the draft with the move does not fit the one without');
  assert(pipe.setMove(P, 'SHOP-101', true).ok); assert.equal(tk().draft.move, 'Tested'); assert.equal(tk().draft.sha, sha, 'put back, it is the same draft');
  pipe.setMove(P, 'SHOP-101', false); pipe.editDraft(P, 'SHOP-101', 'Edited by a person.'); const kept = tk().draft.sha;
  assert(pipe.reject(P, 'SHOP-101').ok); assert.equal(tk().state, 'rejected'); assert.equal((await pipe.post(P, 'SHOP-101', kept)).ok, false);
  assert(pipe.reopen(P, 'SHOP-101').ok); assert.equal(tk().state, 'awaiting-approval'); assert.match(tk().draft.text, /Edited by a person/); assert.equal(tk().draft.sha, kept); assert.equal(pipe.reopen(P, 'SHOP-101').ok, false, 'nothing left to reopen');
  const n0 = jira.writes.length; assert((await pipe.post(P, 'SHOP-101', kept)).ok); await until(() => tk().state === 'posted'); assert(!jira.writes.slice(n0).some((w) => w.kind === 'move'), 'the move that was switched off is not sent'); assert(jira.writes.length > n0);
  console.log('u4 a draft: the move switches off and on, "don\'t post" keeps it, reopening gives the same draft back');
  { // the assistant's bugs set aside with "don't post" come back too, and the ticket is itself in between
    assert(pipe.propose(P, 'SHOP-101', { summary: 'Fee dropped', actual: 'The fee is gone.', origin: 'unknown' }).ok); assert.equal(tk().state, 'awaiting-approval');
    pipe.reject(P, 'SHOP-101'); assert.equal(tk().state, 'posted'); assert.equal(tk().shelved.defects.length, 1);
    assert(pipe.reopen(P, 'SHOP-101', 'bugs').ok); assert.equal(tk().state, 'awaiting-approval'); assert.equal(tk().draft.defects[0].summary, 'Fee dropped'); assert(!tk().shelved);
    pipe.reject(P, 'SHOP-101'); assert.equal(tk().state, 'posted'); console.log('u4b proposed bugs that were not filed can be reopened'); }

  // 5 quitting cuts a run: the next start says it was Test Lab that closed, and what the run was doing
  await pipe.run(P, 'SHOP-102'); await ask(pipe, 'permission'); pipe.close(); await wait(400);
  assert.notEqual(tk(pipe, 'SHOP-102').state, 'failed', 'a run cut by quitting is not a run without a verdict');
  const told = []; const next = mk('state', told); const cut = tk(next, 'SHOP-102');
  assert.equal(cut.state, 'interrupted'); assert.equal(cut.error, 'Test Lab was closed while this run was waiting for your answer.'); assert.equal(cut.resumable, true); assert.equal(told.filter((n) => n.kind === 'unfinished').length, 1); next.close();
  console.log('u5 a run cut by quitting says so on the next start, and can be continued');
  // 6 an account given in Settings reaches the run (also when the project uses its folder's own env files); a run that hits
  // the limit is recorded the way the ticket page reads it, and continues with the limit as it is then
  { const starts = []; const kept = { [`account:${P}:ADMIN`]: 'pw-run-fixture' };
    const engine = { start: (o) => { starts.push(o); const done = (async () => { o.onEvent({ at: new Date().toISOString(), kind: 'status', sessionId: 's-1', text: 'started' }); o.onEvent({ at: new Date().toISOString(), kind: 'turn', ok: false, subtype: 'error_max_budget_usd', cost: 5 }); await o.onTurnEnd({ ok: false, subtype: 'error_max_budget_usd', cost: 5, background: 0, text: '' }); return { ok: true }; })(); return { done, stop: () => {}, answer: () => {}, say: () => {} }; } };
    projects.save({ ...patched(projects.get(P), { accounts: [{ label: 'Admin', username: 'admin@example.test', env: 'ADMIN' }], agent: { budgetUsd: 5 } }), practices: { ...projects.get(P).practices, credentials: { source: 'repo-env', note: '' } } });
    const p6 = createPipeline({ dir: path.join(T, 'state6'), projects, vault: { get: (k) => kept[k] ?? null, has: (k) => k in kept }, engine, jiraFor: () => client, onChange: () => {} });
    await p6.poll(P); assert((await p6.run(P, 'SHOP-104')).ok); await until(() => tk(p6, 'SHOP-104').state === 'failed');
    assert.equal(starts[0].env.ADMIN_USERNAME, 'admin@example.test'); assert.equal(starts[0].env.ADMIN_PASSWORD, 'pw-run-fixture'); assert.match(starts[0].prompt, /Admin: username admin@example\.test, password in the environment variable ADMIN_PASSWORD/); assert(!starts[0].prompt.includes('pw-run-fixture')); assert.equal(starts[0].budgetUsd, 5);
    assert.equal(tk(p6, 'SHOP-104').resumable, true); projects.save(patched(projects.get(P), { agent: { budgetUsd: 30 } }));
    assert((await p6.resume(P, 'SHOP-104')).ok); assert.equal(starts[1].budgetUsd, 30); assert.equal(starts[1].resume, 's-1'); p6.close();
    console.log('u6 a test account reaches the run without its password in the text; a run stopped by the limit continues with the raised one'); }
  // 7 what an agent writes into its verdict file: a password in it is masked in the file that stays on disk, also when it is
  // written differently inside JSON, and when the file is no JSON at all
  { const pw = 'pw"fix\\ture-7'; const kept = { [`account:${P}:ADMIN`]: pw }; const files = [];
    const engine = (body) => ({ start: (o) => { const f = /write the verdict file at: (.+)/.exec(o.prompt)[1].trim(); files.push(f); fs.writeFileSync(f, body); return { done: Promise.resolve({ ok: true }), send() {}, answer() {}, stop() {}, pause() {} }; } });
    const run = async (name, key, body) => { const x = createPipeline({ dir: path.join(T, name), projects, vault: { get: (k) => kept[k] ?? null, has: (k) => k in kept }, engine: engine(body), jiraFor: () => client, onChange: () => {} }); await x.poll(P); const r = await x.run(P, key); assert(r.ok, r.error); await until(() => ['awaiting-approval', 'failed'].includes(tk(x, key).state)); const t = tk(x, key); x.close(); return t; };
    const t = await run('state7', 'SHOP-104', JSON.stringify({ verdict: 'pass', summary: 'Works.', comment: `Signed in with ${pw}.` }));
    const disk = fs.readFileSync(files[0], 'utf8'); assert.equal(t.state, 'awaiting-approval'); assert(!t.draft.text.includes(pw)); assert.equal(JSON.parse(disk).comment, 'Signed in with ••••••.'); assert.equal(JSON.parse(disk).verdict, 'pass');
    await run('state7b', 'SHOP-104', `no json, ${pw}`); assert.equal(fs.readFileSync(files[1], 'utf8'), 'no json, ••••••');
    const grep = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? grep(path.join(d, e.name)) : [path.join(d, e.name)])).filter((f) => { const x = fs.readFileSync(f, 'utf8'); return x.includes(pw) || x.includes(JSON.stringify(pw).slice(1, -1)); });
    assert.deepEqual([...grep(path.join(T, 'state7')), ...grep(path.join(T, 'state7b'))], [], 'the password is in no file of the run');
    console.log('u7 a password in an agent\'s verdict file is masked on disk too'); }
  // 8 a folder as people type it, on every system
  { const home = path.join(T, 'home'); fs.mkdirSync(path.join(home, 'work', 'shop'), { recursive: true });
    assert.equal(folderOf(' ~/work/shop ', home), path.join(home, 'work', 'shop')); assert.equal(folderOf('~\\work\\shop', home), path.join(home, 'work', 'shop')); assert.equal(folderOf('~', home), home); assert.equal(folderOf('~other/x', home), '~other/x'); assert.equal(folderOf('  /a b/c ', home), '/a b/c');
    const r = discoverRepo(' ~/work/shop ', home); assert.equal(r.ok, true); assert.equal(r.dir, path.join(home, 'work', 'shop'), 'the project keeps the real folder'); assert.equal(discoverRepo('   ').ok, false);
    console.log('u8 the project folder may be typed with ~ and with spaces around it'); }
  // 9 opening a ticket when there is no loop workspace is no error
  { const { ticketDetail } = require(`${APP}/src/indexer.js`); assert.equal(ticketDetail({ error: 'No workspace configured', roots: [], items: [], tickets: {} }, 'SHOP-101'), null); console.log('u9 a ticket of a new project opens without an error in the log'); }
  jira.close(); console.log('all usability checks passed');
})().catch((e) => { console.error('FAILED', e.stack ?? e); process.exit(1); });
