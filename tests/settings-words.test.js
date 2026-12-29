// What the setup and Settings say and offer: what goes out and when, the GitHub token, comments on pull requests, the issue
// type beside "In the ticket comment", and a team written by hand. Stand-ins only, fictional data. Run: npm test
const assert = require('node:assert/strict'); const fs = require('node:fs'); const path = require('node:path'); const vm = require('node:vm');
const { sessionKit } = require('./session-kit.js'); const { setupProduct } = require('../src/product/index.js');
delete process.env.CLAUDE_CONFIG_DIR; const temp = require('./temp.js'); const T = fs.realpathSync.native(temp('t')); const ROOT = path.join(__dirname, '..');
let failed = 0; const check = async (name, fn) => { try { await fn(); console.log(`ok   ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${name}: ${err.message}`); } };
// the window's own files, without a window
const page = () => { const on = { addEventListener() {} }; const c = vm.createContext({ document: { ...on, querySelector: () => null }, window: { ...on, lab: new Proxy({}, { get: () => () => {} }) }, console, structuredClone, setTimeout, clearTimeout, esc: (s) => String(s ?? ''), icon: () => '', studio: { data: {} }, S: () => ({}), field: (l, i, h) => `[${l}] ${i} ${h ?? ''}\n`, $: () => null }); for (const f of ['permissions.js', 'settings.js', 'setup-fields.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, 'renderer', f), 'utf8'), c, { filename: f }); return (code, x) => { c.x = x; return JSON.parse(vm.runInContext(`JSON.stringify(${code})`, c)); }; };
const project = (o = {}) => ({ workflow: { posts: { comment: true, defects: true, move: true, pr: false }, onPass: 'Tested', onFail: '', permissions: {}, ...o.workflow }, stages: o.stages ?? [], practices: { defects: { mode: 'subtask', issueType: 'Rework', ...o.defects }, github: { prComments: !!o.prs }, moves: { never: [] }, testData: { mode: 'existing' }, preMerge: { where: 'none' } } });

(async () => {
  await check('1 only what the project sends is named, and a move that waits for the comment is not said to go at once', () => {
    const run = page(); const plan = (on, o) => run('permPlan(x.on, x.p)', { on, p: project(o) }); const jiraLine = (on, o) => run('leavesJira(x.on, x.p)', { on, p: project(o) }); const ALL = { defects: true, comment: true, move: true, pr: true };
    assert.deepEqual(plan(ALL).alone, ['create bug tickets', 'post comments on tickets', 'move tickets']); assert.deepEqual(plan({}).ask, ['create bug tickets', 'post comments on tickets', 'move tickets']);
    const sends = { prs: true, workflow: { posts: { comment: true, defects: true, move: true, pr: true } } }; assert(plan(ALL, sends).alone.includes('comment on pull requests')); assert(plan({}, { workflow: { onPass: '' } }).ask.every((w) => w !== 'move tickets'), 'no move is chosen');
    const m = plan({ move: true }); assert.deepEqual([m.alone, m.after, m.ask], [[], ['move tickets'], ['create bug tickets', 'post comments on tickets']]); assert.deepEqual(plan({ move: true, comment: true }).alone, ['post comments on tickets', 'move tickets']); assert.deepEqual(plan({ move: true }, { workflow: { posts: { comment: false, defects: false, move: true } } }).alone, ['move tickets'], 'without a comment nothing holds it');
    assert.equal(plan({ comment: true }).held, true); assert.equal(plan({ comment: true, defects: true }).held, false);
    assert.match(jiraLine({ move: true }), /move tickets by itself once you approved the comment$/); assert.doesNotMatch(jiraLine({ move: true }), /without asking/); assert.doesNotMatch(jiraLine(ALL, sends), /pull request/); assert.match(jiraLine({}), /only what you approve in a draft is written \(comment, files, bugs, status\)$/);
    assert.doesNotMatch(run('leavesCode(x.on, permSends(x.p), x.p)', { on: ALL, p: project() }), /note on it/); assert.match(run('leavesCode(x.on, permSends(x.p), x.p)', { on: ALL, p: project(sends) }), /the run's note on it, without asking/);
  });
  await check('2 "In the ticket comment" keeps the issue type, shows its field, and promises tickets only with one', () => {
    const run = page(); const TYPES = [{ type: 'Story', subtask: false }, { type: 'Bug', subtask: false }, { type: 'Rework', subtask: true }];
    const rows = (o, types = TYPES) => run(`ruleRows({ row: (l, i, h) => '[' + l + '] ' + i + ' ' + (h ?? '') + '\\n', sel: (p, o, e) => p + '=' + (x.p.practices.defects.issueType || '-') + ':' + o.map((y) => (Array.isArray(y) ? y[0] : y)).join(), get: (p) => p.split('.').reduce((a, k) => a?.[k], x.p), text: () => '', chips: () => '', stages: [], picked: [], statuses: [], types: x.types, used: [] })`, { p: project(o), types });
    const at = (o, t) => /\[Issue type for bugs\] (.*)/.exec(rows(o, t))?.[1] ?? ''; const C = { mode: 'comment' };
    assert.match(at({ defects: { ...C, issueType: 'Bug' } }), /=Bug:Story,Bug .*the coordinator proposes/); assert.match(at({ defects: { ...C, issueType: '' } }), /Until one is chosen, a proposed bug is refused/); assert.match(at({ defects: { ...C, issueType: 'Rework' } }), /Jira takes "Rework" only under a ticket/); assert.doesNotMatch(at({}), /coordinator proposes/);
    assert.deepEqual(run("[typeBeside(x, 'Bug'), typeBeside(x, 'Rework'), typeBeside(x, 'Story'), typeBeside(x, ''), typeBeside(null, 'Rework')]", TYPES), ['Bug', 'Bug', 'Story', 'Bug', 'Rework']);
    const plan = (issueType) => run('permPlan({ defects: true }, x)', project({ defects: { ...C, issueType } })); assert.deepEqual(plan('Bug').alone, ['create tickets for bugs the coordinator proposes']); assert.deepEqual([plan('').alone, plan('').ask.includes('create bug tickets')], [[], false]);
  });
  await check('3 the guide says which secrets a run gets', () => { const g = fs.readFileSync(path.join(ROOT, 'docs', 'guide.md'), 'utf8').split('\n').filter((l) => /^\*\*Secrets\.\*\*|^\| \*\*Secrets stay local/.test(l)); assert.equal(g.length, 2); for (const l of g) { assert.doesNotMatch(l, /They reach a run|tokens and secret properties live in the OS keychain, reach a run/); assert.match(l, /passwords.{0,40}secret properties/); assert.match(l, /Jira (?:token|or GitHub token)/); } });

  const jira = await require('./jira-stub.js')(); const kit = sessionKit(T, 'on'); const cfg = path.join(T, 'claude.json'); fs.writeFileSync(cfg, '{}');
  Object.assign(process.env, { TEST_LAB_ENGINE: 'fake', TEST_LAB_HARNESS: '1', TEST_LAB_JIRA_BASE: jira.url, TEST_LAB_NPM_REGISTRY: 'http://127.0.0.1:9', TEST_LAB_CLAUDE_BIN: kit.bin, TEST_LAB_CLAUDE_CONFIG: cfg });
  let locked = false; const safeStorage = { isEncryptionAvailable: () => true, encryptString: (s) => { if (locked) throw new Error('the keychain is locked'); return Buffer.from(`enc:${s}`); }, decryptString: (b) => { if (locked) throw new Error('the keychain is locked'); return b.toString().replace(/^enc:/, ''); } };
  const D = path.join(T, 'data'); fs.mkdirSync(D); const repo = path.join(T, 'shop'); fs.mkdirSync(path.join(repo, '.git'), { recursive: true }); const call = {};
  const open = () => setupProduct({ app: { getPath: () => D, isPackaged: false }, ipcMain: { handle: (n, fn) => { call[n] = (...a) => fn({}, ...a); } }, safeStorage, Notification: { isSupported: () => false }, send: () => {}, sessionsHome: () => kit.home, notifyEvent: () => {}, onTrusted: () => {} });
  let product = open(); assert((await call['studio-jira-connect']({ site: 'x.atlassian.net', email: 'qa@example.test', token: 'stub-token' })).ok);
  const base = { name: 'Web shop', jira: { site: 'x.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, repo, workflow: { trigger: ['Ready for QA'], types: ['Story'], onPass: 'Tested', posts: { comment: true, defects: true, move: true, pr: false } } };
  const made = await call['studio-save-project']({ project: base }); assert(made.ok, JSON.stringify(made)); const pid = made.project.id; const file = path.join(D, 'projects.json'); const now = async () => (await call['studio-state']()).projects[0];

  await check('4 a GitHub token is saved, replaced and removed in the vault, and never given back', async () => {
    assert.equal((await now()).githubSet, false); const TOKEN = 'made-up-token-1234567890'; assert(call['studio-github-token'], 'there is no way to save one');
    for (const [t, why] of [['', /Paste the token first/], ['two words', /not a GitHub token/], ['x'.repeat(301), /not a GitHub token/]]) { const r = await call['studio-github-token']({ token: t }); assert(!r.ok); assert.match(r.error, why); } assert.equal((await now()).githubSet, false);
    for (const t of [TOKEN, `${TOKEN}-2`]) assert.deepEqual(await call['studio-github-token']({ token: ` ${t} ` }), { ok: true }); const st = await call['studio-state'](); assert(st.githubSet && st.projects[0].githubSet && !st.projects[0].githubLocked); assert(!JSON.stringify(st).includes(TOKEN)); assert(!fs.readFileSync(path.join(D, 'vault.json'), 'utf8').includes(TOKEN));
    locked = true; assert.equal((await now()).githubLocked, true); const no = await call['studio-github-token']({ token: TOKEN }); assert(!no.ok && /keychain/.test(no.error), JSON.stringify(no)); locked = false; assert.equal((await now()).githubLocked, false);
    assert.deepEqual(await call['studio-github-token']({ remove: true }), { ok: true }); assert.equal((await now()).githubSet, false);
  });
  await check('5 the switch for pull requests does what it says in a project that sent none; the rule beside it turns the comments off again', async () => {
    const sends = (p) => [p.practices.github.prComments, p.workflow.posts.pr]; assert.deepEqual(sends(await now()), [false, false]);
    let r = await call['studio-save-permission']({ pid, action: 'pr', on: true }); assert(r.ok, JSON.stringify(r)); assert.deepEqual([...sends(r.project), r.project.workflow.permissions.pr], [true, true, true]); assert.deepEqual(sends(await now()), [true, true]);
    r = await call['studio-save-permission']({ pid, action: 'pr', on: false }); assert.deepEqual([...sends(r.project), r.project.workflow.permissions.pr], [true, true, false], 'off: it waits for a yes, and is still written');
    r = await call['studio-save-part']({ pid, part: { prComments: false } }); assert(r.ok); assert.equal((await now()).practices.github.prComments, false); r = await call['studio-save-part']({ pid, part: { prComments: true } }); assert.deepEqual(sends(await now()), [true, true]);
    r = await call['studio-save-permission']({ pid, action: 'comment', on: true }); assert(r.ok && r.project.workflow.permissions.comment && !r.project.workflow.permissions.pr);
  });
  await check('6 somebody in the team written by hand without an accountId stays in the file', async () => {
    product.close(); const j = JSON.parse(fs.readFileSync(file, 'utf8')); j.projects[0].team = [{ accountId: 'u1', name: 'Tess Tester', role: 'tester' }, { name: 'Dana Developer', role: 'developer' }]; fs.writeFileSync(file, JSON.stringify(j)); product = open();
    for (const budgetUsd of [30, 60]) assert((await call['studio-save-part']({ pid, part: { agent: { budgetUsd } } })).ok); const team = JSON.parse(fs.readFileSync(file, 'utf8')).projects[0].team; assert.deepEqual(team, [{ accountId: 'u1', name: 'Tess Tester', role: 'tester' }, { name: 'Dana Developer', role: 'developer' }]); assert.deepEqual((await now()).team.map((t) => t.name), ['Tess Tester'], 'it is not used');
  });
  product.close(); jira.close(); console.log(failed ? `${failed} failed` : 'ALL GOOD'); process.exit(failed ? 1 : 0);
})().catch((err) => { console.error('FAILED', err); process.exit(1); });
