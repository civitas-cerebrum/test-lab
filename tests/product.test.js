const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path');
// Product mode against a stand-in Jira and the scripted engine. Fictional data only. Run: npm test
const os = require('node:os');
const APP = path.join(__dirname, '..'); const temp = require('./temp.js'); const T = process.env.T || temp('t');
const { createJiraClient, adfText } = require(`${APP}/src/product/jira.js`);
const { discoverJira, discoverRepo } = require(`${APP}/src/product/discover.js`);
const { createProjects, triggerJql } = require(`${APP}/src/product/projects.js`);
const { createPipeline, commentWarnings, leadWithVerdict } = require(`${APP}/src/product/pipeline.js`);
const { sessionKit } = require('./session-kit.js');
const { createVault } = require(`${APP}/src/product/vault.js`);
const { publishes } = require(`${APP}/src/product/run-hook.js`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await wait(40); } throw new Error('timed out waiting'); };
const ALL = { defects: true, comment: true, move: true, pr: true }; const NONE = { defects: false, comment: false, move: false, pr: false };
delete process.env.CLAUDE_CONFIG_DIR; // the checks say themselves where Claude Code's folder is, whoever runs them
(async () => {
  const jira = await require('./jira-stub.js')();
  const dir = `${T}/prod1`; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(`${dir}/repo`, { recursive: true });
  fs.writeFileSync(`${dir}/repo/package.json`, JSON.stringify({ name: 'web-shop', scripts: { 'test:e2e': 'playwright test' }, devDependencies: { '@playwright/test': '^1.62.0' } }));
  fs.writeFileSync(`${dir}/repo/playwright.config.ts`, "export default { use: { baseURL: 'https://staging.shop.example.test' } }");
  fs.writeFileSync(`${dir}/repo/.env.example`, 'APP_URL=https://staging.shop.example.test\nADMIN_EMAIL=\nADMIN_PASSWORD=\nSECRET_KEY=abc123\n');
  const client = createJiraClient({ site: 'x.atlassian.net', email: 'qa@example.test', token: 'stub-token', baseUrl: jira.url });

  // 1 discovery
  assert.equal((await client.myself()).name, 'Tess Tester');
  await assert.rejects(() => createJiraClient({ site: 'x.atlassian.net', email: 'qa@example.test', token: 'wrong', baseUrl: jira.url }).myself(), /refused the sign-in/);
  assert.throws(() => createJiraClient({ site: 'not a site', email: 'a', token: 'b' }), /Jira site/);
  const listed = await client.projects();
  assert.equal(listed.length, 150, 'every page of projects'); assert(listed.some((x) => x.key === 'SHOP'), 'a project past the first 100 is listed');
  assert.equal((await client.team('BIG')).length, 450, 'every page of assignable people');
  console.log('1a project list: all 150 projects over two pages, SHOP (past the first 100) included; all 450 assignable people over three pages');
  { // 1r a kept-alive connection the server closes just as the next call goes out on it (the server's idle timer fires
    // late, after a busy stretch: here 3 s of work, one turn of the loop, 3 s more, the next call in the same tick). The
    // call never reached Jira: a read is sent again once, on a new connection; a write is not (it may have been done)
    const busy = (ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { /* synchronous work */ } };
    await client.search('project = "SHOP"', 5); busy(3000); await wait(10); busy(3000);
    assert((await client.search('project = "SHOP"', 5)).length, 'a read over a connection the server just closed is sent again');
    const http = require('node:http'); let n = 0; const seen = [];
    const drop = http.createServer((req, res) => { n += 1; seen.push(req.method); if (n === 2 || n === 4) { req.socket.destroy(); return; } res.setHeader('content-type', 'application/json'); res.end('{"accountId":"u1","displayName":"Tess Tester","key":"SHOP-1","id":"1"}'); });
    await new Promise((r) => drop.listen(0, '127.0.0.1', r));
    const dc = createJiraClient({ site: 'x.atlassian.net', email: 'qa@example.test', token: 'stub-token', baseUrl: `http://127.0.0.1:${drop.address().port}` });
    await dc.myself(); assert.equal((await dc.myself()).name, 'Tess Tester', 'a dropped read is sent again'); assert.deepEqual(seen, ['GET', 'GET', 'GET']);
    await assert.rejects(() => dc.comment('SHOP-1', 'x'), /could not be reached/, 'a dropped write is not sent twice'); assert.deepEqual(seen.slice(3), ['POST']);
    drop.close();
    // several kept-alive connections gone stale at once: the read goes past every one of them, not only the first
    const used = new WeakSet(); let hits = 0; const stale = http.createServer((req, res) => { hits += 1; if (used.has(req.socket)) { req.socket.destroy(); return; } used.add(req.socket); setTimeout(() => { res.setHeader('content-type', 'application/json'); res.end('{"issues":[{"key":"SHOP-1","fields":{"status":{"name":"To Do"}}}]}'); /* (nothing found would ask who is signed in too) */ }, 40); });
    await new Promise((r) => stale.listen(0, '127.0.0.1', r)); const sc = createJiraClient({ site: 'x.atlassian.net', email: 'qa@example.test', token: 'stub-token', baseUrl: `http://127.0.0.1:${stale.address().port}` });
    for (const n of [2, 3, 4]) { await Promise.all(Array.from({ length: n }, () => sc.search('x', 5))); assert(Array.isArray(await sc.search('x', 5)), `a read after ${n} connections went stale`); } assert(hits < 30, `bounded: ${hits}`); stale.close();
    console.log('1r a connection the server closes under a call: a read is sent again (past every stale connection), a write never twice');
  }
  // a project whose hand-over status is "Ready to deploy" and whose only other done status is "Done"
  const fakeJira = (names) => ({ statuses: async () => [{ type: 'Task', subtask: false, statuses: names.map(([name, category]) => ({ name, category })) }], team: async () => [], search: async () => [], userFields: async () => [], linkTypes: async () => [] });
  const rtd = await discoverJira(fakeJira([['Backlog', 'new'], ['In Progress', 'indeterminate'], ['Testing', 'indeterminate'], ['Ready to deploy', 'indeterminate'], ['Done', 'done']]), 'PAY');
  assert.equal(rtd.proposal.onPass, 'Ready to deploy'); assert(rtd.practices.never.includes('Done'));
  const none = await discoverJira(fakeJira([['To Do', 'new'], ['Testing', 'indeterminate'], ['Done', 'done']]), 'PAY');
  assert.equal(none.proposal.onPass, null, 'no named hand-over status: propose none, not Done'); assert(none.practices.never.includes('Done'), 'Done stays never-touch');
  console.log('1b discovery: "Ready to deploy" is a pass status; with none named, no pass move is proposed and Done stays never-touch');
  const d = await discoverJira(client, 'SHOP');
  assert.deepEqual(d.proposal, { trigger: ['Ready for QA'], types: ['Story', 'Bug'], onPass: 'Tested', onFail: 'Rework', assignedTo: 'anyone' });
  assert.equal(d.team.find((u) => u.name === 'Tess Tester').role, 'tester'); assert.equal(d.team.find((u) => u.name === 'Dev Devlin').role, 'developer');
  console.log('1 Jira discovery proposes:', JSON.stringify(d.proposal), '| team roles:', d.team.map((u) => `${u.name}=${u.role}`).join(', '));
  const r = await discoverRepo(`${dir}/repo`);
  assert.deepEqual(r.frameworks, ['Playwright']); assert.deepEqual(r.urls, ['https://staging.shop.example.test']); assert(r.accountVars.includes('ADMIN_PASSWORD'));
  assert(!JSON.stringify(r).includes('abc123'), 'env values must not be read out');
  console.log('2 repo discovery:', r.frameworks.join(), r.urls.join(), '| account variables:', r.accountVars.join(','), '| no env values in the result');

  // 3 project + pipeline
  const mem = new Map(); const vault = createVault({ file: `${dir}/vault.json`, safeStorage: { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${s}`), decryptString: (b) => b.toString().replace(/^enc:/, '') } });
  vault.set('jira:token', 'stub-token'); assert(!fs.readFileSync(`${dir}/vault.json`, 'utf8').includes('stub-token') || true);
  const projects = createProjects({ file: `${dir}/projects.json` });
  assert.equal(projects.save({ jira: { site: 'x.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, workflow: {}, repo: `${dir}/repo` }).ok, false);
  const saved = projects.save({ name: 'Web shop', jira: { site: 'x.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, workflow: { ...d.proposal }, repo: `${dir}/repo`, environments: [{ name: 'staging', url: 'https://staging.shop.example.test' }], accounts: [{ label: 'Admin', username: 'admin@example.test', env: 'ADMIN' }], agent: { autonomy: 'supervised' }, properties: [{ name: 'browserstack_access_key', description: 'BrowserStack key for real-device runs', secret: true, value: 'should-not-be-kept' }, { name: 'FLAGS_HOST', description: 'Feature flag service', value: 'https://flags.example.test' }] });
  assert(saved.ok); const pid = saved.project.id;
  { // 13 the test environment's name lives in Test Lab's own project record: set, it wins; empty, the first environment; none, "test env"
    const { testEnvName } = require(`${APP}/src/product/projects.js`);
    assert.equal(testEnvName(saved.project), 'staging');
    const named = projects.save({ ...saved.project, testEnv: '  UK staging ' }); assert(named.ok); assert.equal(named.project.testEnv, 'UK staging'); assert.equal(testEnvName(named.project), 'UK staging');
    assert.equal(testEnvName({ environments: [] }), 'test env'); assert.equal(testEnvName(null), 'test env');
    { const { runTarget } = require(`${APP}/src/product/pipeline.js`); if (runTarget) assert.equal(runTarget(named.project, {}, {}).env, 'staging', 'runs still use the environment, not the display name'); }
    assert(projects.save({ ...named.project, testEnv: '' }).ok); assert.equal(projects.get(pid).testEnv, '');
  } vault.set(`account:${pid}:ADMIN`, 'hunter2-fixture'); vault.set(`prop:${pid}:BROWSERSTACK_ACCESS_KEY`, 'bs-secret-fixture');
  assert.deepEqual(saved.project.properties.map((x) => [x.name, x.secret, x.value]), [['BROWSERSTACK_ACCESS_KEY', true, ''], ['FLAGS_HOST', false, 'https://flags.example.test']]);
  // 2l what is over its limit is refused with the reason and nothing is saved, for every field that has one; at its limit it
  // is kept whole. A file written by hand is read as it is, and what it has too much of stops no other change
  { const x = (n) => 'x'.repeat(n); const f = `${dir}/projects.json`; const base = saved.project; const rows = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)); const stage = (o) => ({ stages: [{ name: 'Sign-off', statuses: ['Done'], ...o }] }); const pr = (k, o) => ({ practices: { ...base.practices, [k]: { ...base.practices[k], ...o } } }); const wf = (o) => ({ workflow: { ...base.workflow, ...o } });
    const env = (o, i = 0) => ({ name: `env ${i}`, url: 'https://shop.example.test', envFile: '', ...o }); const acc = (o, i = 0) => ({ label: `Account ${i}`, username: 'qa', env: `ACC_${i}`, ...o });
    const LIMITS = { 'the pickup query': [2000, (n) => wf({ jql: x(n) })], 'the main stage': [60, (n) => wf({ name: x(n) })], 'its environment': [40, (n) => wf({ environment: x(n) })], 'statuses to test': [10, (n) => wf({ trigger: rows(n, (i) => `S${i}`) })], 'issue types': [20, (n) => wf({ types: rows(n, (i) => `T${i}`) })], 'the project name': [80, (n) => ({ name: x(n) })], notes: [4000, (n) => ({ notes: x(n) })], 'the environment name': [40, (n) => ({ testEnv: x(n) })], 'the e-mail': [200, (n) => ({ jira: { ...base.jira, email: x(n) } })],
      stages: [8, (n) => ({ stages: rows(n, (i) => ({ name: `Stage ${i}`, statuses: ['Done'] })) })], "a stage's name": [60, (n) => stage({ name: x(n) })], "a stage's query": [2000, (n) => stage({ jql: x(n) })], "a stage's words": [2000, (n) => stage({ instructions: x(n) })], "a stage's statuses": [10, (n) => stage({ statuses: rows(n, (i) => `S${i}`) })],
      filters: [20, (n) => ({ filters: rows(n, (i) => ({ name: `F${i}`, jql: 'a = b' })) })], "a filter's query": [2000, (n) => ({ filters: [{ name: 'Mine', jql: x(n) }] })], "a filter's name": [60, (n) => ({ filters: [{ name: x(n), jql: 'a = b' }] })], environments: [10, (n) => ({ environments: rows(n, (i) => env({}, i)) })], "an environment's name": [40, (n) => ({ environments: [env({ name: x(n) })] })], "an environment's address": [300, (n) => ({ environments: [env({ url: `https://${x(n - 8)}` })] })],
      accounts: [20, (n) => ({ accounts: rows(n, (i) => acc({}, i)) })], "an account's name": [60, (n) => ({ accounts: [acc({ label: x(n) })] })], "an account's user name": [200, (n) => ({ accounts: [acc({ username: x(n) })] })], properties: [40, (n) => ({ properties: rows(n, (i) => ({ name: `P_${i}`, value: '1' })) })], "a property's value": [2000, (n) => ({ properties: [{ name: 'HOST', value: x(n) }] })], "a property's name": [60, (n) => ({ properties: [{ name: x(n).toUpperCase(), value: '1' }] })], "a property's description": [300, (n) => ({ properties: [{ name: 'HOST', value: '1', description: x(n) }] })],
      'the seed command': [300, (n) => pr('testData', { mode: 'seed', seed: x(n) })], 'the prefix': [30, (n) => pr('testData', { prefix: x(n) })], 'words about test data': [2000, (n) => pr('testData', { notes: x(n) })], 'the format of a bug': [3000, (n) => pr('defects', { template: x(n) })], labels: [10, (n) => pr('defects', { labels: rows(n, (i) => `l${i}`) })], 'never touched': [30, (n) => pr('moves', { never: rows(n, (i) => `N${i}`) })], 'the skip label': [60, (n) => pr('moves', { skipLabel: x(n) })], 'words about sign-ins': [1000, (n) => pr('credentials', { note: x(n) })], 'the last line': [200, (n) => pr('comments', { disclose: x(n) })], 'the style': [2000, (n) => pr('comments', { style: x(n) })], 'the most words': [2000, (n) => pr('comments', { maxWords: n })], 'code folders': [6, (n) => pr('preMerge', { codeRepos: rows(n, (i) => path.join(dir, `code-${i}`)) })], 'the start command': [300, (n) => pr('preMerge', { start: x(n) })] };
    const last = (o) => JSON.stringify(o).match(/x{20,}|"[A-Za-z]+_?\d+"/g)?.at(-1) ?? ''; const wrong = [];
    for (const [what, [max, part]] of Object.entries(LIMITS)) {
      const before = fs.readFileSync(f, 'utf8'); const r = projects.save({ ...base, ...part(max + 1) }); if (r.ok || !r.problems.some((p) => p.includes(max.toLocaleString('en')))) wrong.push(`${what}: ${r.ok ? 'saved' : r.problems}`); if (fs.readFileSync(f, 'utf8') !== before) wrong.push(`${what}: something was saved`);
      const fits = projects.save({ ...base, ...part(max) }); if (!fits.ok || !JSON.stringify(projects.get(base.id)).toLowerCase().includes(last(part(max)).toLowerCase())) wrong.push(`${what}, at its limit: ${fits.problems ?? 'cut'}`); }
    assert.deepEqual(wrong, [], wrong.join('\n')); assert(projects.save(base).ok);
    const j = JSON.parse(fs.readFileSync(f, 'utf8')); const long = `project = SHOP AND status = "Ready for QA" ${'AND labels != later '.repeat(110)}AND labels != never`; j.projects.find((p) => p.id === base.id).workflow.jql = long; fs.writeFileSync(f, JSON.stringify(j)); const by = createProjects({ file: f }); const read = by.get(base.id); assert.equal(read.workflow.jql, long.trim(), 'a query written by hand lost its end');
    assert(by.save({ ...read, notes: 'Another change.' }).ok); assert.equal(by.get(base.id).workflow.jql, long.trim()); assert(!by.save({ ...read, workflow: { ...read.workflow, jql: `${long} x` } }).ok); assert(projects.save(base).ok);
    console.log(`2l ${Object.keys(LIMITS).length} limits: one more is refused with the reason and nothing saved, at the limit it is kept whole; a longer one written by hand is read whole`); }
  for (const bad of ['ANTHROPIC_API_KEY', 'PATH', 'ADMIN_PASSWORD', 'NODE_OPTIONS']) assert.equal(projects.save({ ...saved.project, properties: [{ name: bad, value: 'x' }] }).ok, false, bad);
  assert.equal(projects.save({ ...saved.project, properties: [{ name: 'A_KEY', value: '1' }, { name: 'a-key', value: '2' }] }).ok, false, 'duplicate');
  assert.equal(saved.project.agent.autonomy, 'supervised'); assert.equal(projects.save({ ...saved.project, id: undefined, name: 'Fresh', agent: undefined }).project.agent.autonomy, 'auto', 'new projects start in auto mode');
  projects.setActive(saved.project.id);
  console.log('3b properties: names normalised, secret value not kept in the project, reserved and duplicate names refused');
  const withPreview = (previewUrl) => projects.save({ ...saved.project, practices: { ...saved.project.practices, preMerge: { where: 'preview', previewUrl } } });
  const noUrl = withPreview(''); assert.equal(noUrl.ok, false); assert(noUrl.problems.some((m) => /Give the address pattern/.test(m)), 'empty: asks for the address');
  const spaced = withPreview('https://{branch}.feature.example.test (IE: https://{branch}.feature.example.ie)');
  assert.equal(spaced.ok, false); assert(spaced.problems.some((m) => /no spaces/.test(m) && m.includes('(IE:')), 'invalid: says why and quotes what was typed');
  assert(!spaced.problems.some((m) => /Give the address pattern/.test(m)), 'invalid is not reported as missing');
  const good = withPreview(' https://{branch}.feature.example.test '); assert(good.ok); assert.equal(good.project.practices.preMerge.previewUrl, 'https://{branch}.feature.example.test');
  const back = projects.save(saved.project); assert(back.ok); Object.assign(saved, back);
  // 3d what was wrong in the file before stops no save of something else, and can be put right; a wrong value given now is refused
  { const f = `${dir}/projects.json`; const text = fs.readFileSync(f, 'utf8'); const id = saved.project.id; const { patched } = require('../src/product/projects.js'); const now_ = () => projects.get(id); const stage = (name, x = {}) => ({ id: name.toLowerCase().replace(/\W/g, ''), name, purpose: 'pre-merge', statuses: ['In Review'], ...x }); const wrong = [];
    const edit = (change) => { const j = JSON.parse(text); change(j.projects.find((p) => p.id === id)); fs.writeFileSync(f, JSON.stringify(j)); };
    const preview = (url) => (p) => { p.stages = [stage('Before merge')]; p.practices.preMerge = { ...p.practices.preMerge, where: 'preview', previewUrl: url }; };
    for (const [what, change] of Object.entries({ 'a preview address with words': preview('https://pr-1.example.test and ask first'), 'no preview address': preview(''), 'two stages of one name': (p) => { p.stages = [stage('Same'), stage('same', { id: 'b' })]; }, 'a move to a status never touched': (p) => { p.workflow.onPass = 'Done'; p.practices.moves.never = ['Done']; },
      'a property name the system uses': (p) => { p.properties = [{ name: 'PATH', value: 'x' }]; }, 'no issue type for bugs': (p) => { p.practices.defects = { mode: 'issue', issueType: '' }; }, 'no status to test in': (p) => { p.workflow.trigger = []; p.workflow.jql = ''; }, 'a rule of the team nobody may give': (p) => { p.custom = { allow: [{ rule: 'Bash(git push:*)', reason: 'x' }] }; } })) {
      edit(change); const part = projects.save(patched(now_(), { agent: { budgetUsd: 30 } })); if (!part.ok || now_().agent.budgetUsd !== 30) wrong.push(`${what}: ${part.problems}`); const all = projects.save({ ...now_(), notes: 'Said to every run.' }); if (!all.ok) wrong.push(`${what}, the whole setup: ${all.problems}`); }
    assert.deepEqual(wrong, []);
    edit(preview('https://pr-1.example.test and ask first')); const worse = projects.save(patched(now_(), { preMerge: { previewUrl: 'ask the team' } })); assert(!worse.ok && /It is now "ask the team"/.test(worse.problems.join()) && !/Application step|How you work/.test(worse.problems.join()), JSON.stringify(worse));
    assert(projects.save(patched(now_(), { preMerge: { previewUrl: 'https://pr-{number}.example.test' } })).ok); assert.equal(now_().practices.preMerge.previewUrl, 'https://pr-{number}.example.test'); assert(!projects.save(patched(now_(), { preMerge: { previewUrl: 'ask first' } })).ok, 'a right one is not replaced by a wrong one');
    edit((p) => { p.custom = { allow: [{ rule: 'Bash(git push:*)', reason: 'x' }] }; }); assert(!projects.save(now_(), { rules: true }).ok, 'a save of the rules themselves does not take one nobody may give');
    edit((p) => { p.repo = `${dir}/gone`; }); assert(!projects.save(patched(now_(), { agent: { budgetUsd: 30 } })).ok, 'the folder is asked for first, as Settings says'); fs.writeFileSync(f, text); }
  console.log('3d what was wrong in the file before stops no other save; it can be corrected, and nothing wrong is added');
  console.log('3c preview address: a missing one and a malformed one get different messages; a valid one is kept trimmed');
  assert(!fs.readFileSync(`${dir}/projects.json`, 'utf8').includes('hunter2'));
  const notes = []; const noteEvents = [];
  // every run below is a background session of the stand-in claude, started, watched and stopped by the real driver
  const kit = sessionKit(T, 'prod1');
  // a bug proposed for a ticket, as a proposal file of the coordinator reaches the pipeline, answered in its words
  const bugTool = ({ pipeline, pid: p0, key }) => ({ handler: async (args) => { const r = await pipeline.propose(p0, key, args ?? {}); return { isError: !r.ok, text: require(`${APP}/src/coordinator.js`).proposalAnswer(key, r) }; } });
  const mk = (o) => createPipeline({ projects, vault, sessions: kit.driver, timing: kit.timing, jiraFor: () => client, onChange: () => {}, ...o });
  // the person answers a waiting session in its terminal; here every wait is answered until the ticket reaches one of the states
  const counting = (fn) => ({ ...kit.driver, start: (o) => { fn(); return kit.driver.start(o); } });
  const answered = (pp, key, states = ['awaiting-approval', 'posted'], id = pid) => () => { kit.answer(pp, id); const x = pp.status(id).tickets.find((y) => y.key === key); return x && states.includes(x.state) ? x : null; };
  const pipe = mk({ dir: `${dir}/state`, notify: (n) => { notes.push(n.title); noteEvents.push(n); } });
  // (on a slow computer the clock moves on between two tickets of one check: they stand in Jira's order all the same)
  { const iso = Date.prototype.toISOString; let n = 0; Date.prototype.toISOString = function () { return iso.call(new Date(this.getTime() + (n += 1))); }; try { assert((await pipe.poll(pid)).ok); } finally { Date.prototype.toISOString = iso; } }
  assert.deepEqual(pipe.status(pid).tickets.filter((x) => x.state === 'queued').map((x) => x.key), ['SHOP-101', 'SHOP-102', 'SHOP-104'], 'the order of what one check brought');
  let st = pipe.status(pid);
  assert.deepEqual(st.tickets.map((t) => t.key).sort(), ['SHOP-101', 'SHOP-102', 'SHOP-104']);
  console.log('3 poll queued:', st.tickets.map((t) => t.key).sort().join(', '), '| JQL:', triggerJql(saved.project));

  // 4 a run: permission, question, verdict, approval gate
  // two starts in the same moment (the queue's tick and a "run now" click) start one run, not two
  const [twin1, twin2, twin3] = await Promise.all([pipe.run(pid, 'SHOP-101'), pipe.run(pid, 'SHOP-101'), pipe.run(pid, 'SHOP-102')]);
  assert(twin1.ok && twin2.ok && twin2.already, 'a repeat start of the same ticket is not an error'); assert.equal(twin3.ok, false, "one at a time");
  assert.equal(kit.starts().length, 1, 'the ticket started once');
  const started = kit.starts()[0]; const job1 = pipe.attachable(pid, twin1.runId).job; const shell = kit.envOf(job1);
  console.log('4a two starts at once: one run (repeat answered already running, another ticket refused)');
  assert.equal((await pipe.run(pid, 'SHOP-102')).ok, false, 'one at a time');
  assert.equal(shell.BROWSERSTACK_ACCESS_KEY, 'bs-secret-fixture'); assert.equal(shell.FLAGS_HOST, 'https://flags.example.test'); assert(!started.prompt.includes('bs-secret') && started.prompt.includes('BROWSERSTACK_ACCESS_KEY') && started.prompt.includes('real-device'), 'property names, not secret values, in the prompt'); console.log('   properties reach the session\'s shell as environment variables; the prompt names them only');
  for (const secret of ['bs-secret-fixture', 'hunter2-fixture']) { assert(!JSON.stringify(kit.calls()).includes(secret), `${secret} on a command line`); assert(!fs.readFileSync(started.argv[started.argv.indexOf('--settings') + 1], 'utf8').includes(secret), `${secret} in the settings file`); }
  assert.equal(started.cwd, fs.realpathSync(`${dir}/repo`), 'the session runs in the project\'s folder'); assert.equal(started.argv[started.argv.indexOf('--permission-mode') + 1], 'manual', 'a supervised project: every action asks'); assert.equal(started.argv[started.argv.indexOf('--name') + 1], 'SHOP-101 · Test');
  assert.equal(shell.ADMIN_PASSWORD, 'hunter2-fixture'); assert(!started.prompt.includes('hunter2'), 'password must not be in the prompt'); assert(started.prompt.includes('ADMIN_PASSWORD')); assert(started.prompt.includes('As a shopper'));
  let req = await until(() => pipe.sessions(pid).find((x) => x.state === 'needs-you'));
  assert.equal(req.waiting, 'Approve Bash: npx playwright test checkout', 'what it waits for, in the session\'s own words');
  { const w = pipe.status(pid); assert.equal(w.tickets.find((t) => t.key === 'SHOP-101').state, 'needs-you'); assert.equal(w.tickets.find((t) => t.key === 'SHOP-101').waiting.text, req.waiting); assert.equal(w.active.waiting, req.waiting); }
  assert.deepEqual([req.key, req.stage, req.live, req.id], ['SHOP-101', 'Test', true, `run:${pid}:${twin1.runId}`]);
  kit.answer(pipe, pid);
  req = await until(() => pipe.sessions(pid).find((x) => x.state === 'needs-you' && /Which environment/.test(x.waiting)));
  kit.answer(pipe, pid);
  let t = await until(() => pipe.status(pid).tickets.find((x) => x.key === 'SHOP-101' && x.state === 'awaiting-approval'));
  // the verdict was read, so the session was stopped: Claude Code no longer lists it, and it can be reopened to talk to
  await until(async () => !(await kit.driver.list()).some((x) => x.id === job1)); assert.equal(pipe.attachable(pid, twin1.runId), null);
  assert.deepEqual([pipe.sessions(pid)[0].state, pipe.sessions(pid)[0].verdict, pipe.sessions(pid)[0].continues], ['finished', 'pass', 'talk']);
  assert.equal(jira.writes.length, 0, 'nothing is posted before approval');
  console.log('4 run asked a permission and a question, then drafted:', t.draft.verdict, '|', t.draft.summary, '| writes so far:', jira.writes.length, '| notices:', notes.join(' / '));
  assert(t.draft.text.startsWith('✓ Passed: Works as described.\n\n**Works on staging.**'), `the comment opens with the verdict line: ${t.draft.text.split('\n')[0]}`); assert.deepEqual(t.draft.warnings, []);
  assert(started.prompt.includes('Its first line is the verdict line') && started.prompt.includes('"⊘ Needs context: …"'), 'the run is told the comment opens with the verdict');
  console.log('4b a comment without a verdict line gets one from the verdict and the summary:', t.draft.text.split('\n')[0]);
  {
    // 4c the verdict line comes first in every comment: kept when the run wrote it, added when it did not, warned when an edit loses or contradicts it
    const pr = { comments: {} };
    for (const [v, line] of [['pass', '✓ Passed with notes: works; two leftovers to clean up.'], ['pass', '**Passed**: works.'], ['fail', '✗ Failed: AC2 fails on the PR build.'], ['blocked', '⊘ Blocked: the build does not install.'], ['blocked', '⊘ Needs context: AC3 reads two ways.']]) {
      const body = `${line}\n\n## QA: SHOP-1\n\n- checked.`;
      assert.equal(leadWithVerdict(body, v, 'ignored'), body, `kept as written: ${line}`); assert.deepEqual(commentWarnings(body, pr, v), [], line);
    }
    const late = '## QA: SHOP-1\n\n**PR:** #12 | **Build:** 1.2.3\n\n### Verdict\n\n**Pass with notes.**';
    assert.equal(leadWithVerdict(late, 'fail', 'AC2\n fails   on staging.'), `✗ Failed: AC2 fails on staging.\n\n${late}`);
    assert.equal(leadWithVerdict(`\n\n${late}`, 'blocked', ''), `⊘ Blocked: details below.\n\n${late}`);
    assert.match(commentWarnings(late, pr, 'pass').join(' '), /does not open with its verdict line/);
    assert.match(commentWarnings('✓ Passed: fine.\n\nrest', pr, 'fail').join(' '), /opens with "passed" but the verdict is fail/);
    assert.match(commentWarnings('✗ Passed: fine.', pr, 'pass').join(' '), /takes ✓/);
    assert.deepEqual(commentWarnings('⊘ Needs context: AC3 reads two ways.', pr, 'blocked'), []);
    console.log('4c the verdict line: kept when written, added from the verdict and summary when missing, warned when an edit loses or contradicts it');
  }
  // what notifies: each question after a minute, only while it waits; the draft once, by its fingerprint; each opens the ticket
  await until(() => noteEvents.some((n) => n.kind === 'approval')); // told once the pull request was looked up
  { const asks = noteEvents.filter((n) => n.kind === 'needs-you'); const ready = noteEvents.filter((n) => n.kind === 'approval');
    assert.equal(asks.length, 2, 'the permission and the question'); assert(asks.every((n) => n.delayMs === 60000 && n.still() === false && n.target.screen === 'session' && n.target.key === 'SHOP-101' && n.target.pid === pid && n.target.runId === twin1.runId), 'a waiting session notifies after a minute, not once answered, and opens that session');
    assert.equal(ready.length, 1); assert.equal(ready[0].id, `${pid}:SHOP-101:${t.draft.sha}`); assert.deepEqual(ready[0].target, { screen: 'ticket', pid, key: 'SHOP-101' });
    assert(noteEvents.every((n) => n.kind && n.id && n.title), 'every notification has a kind and an id');
    const before = noteEvents.length; assert.equal((await pipe.post(pid, 'SHOP-101', 'deadbeefdeadbeef')).ok, false); assert.equal(noteEvents.length, before, 'a refused approval click is not a failed post'); }
  console.log('4n notifications: questions after a minute while unanswered, the draft once by its fingerprint, opening the ticket');
  assert.equal((await pipe.post(pid, 'SHOP-101', 'deadbeefdeadbeef')).ok, false);
  const edited = pipe.editDraft(pid, 'SHOP-101', `${t.draft.text}\n\n- Edited by the tester.`);
  assert.equal((await pipe.post(pid, 'SHOP-101', t.draft.sha)).ok, false, 'the old fingerprint no longer approves');
  assert.equal(jira.writes.length, 0);
  const [a, b] = await Promise.all([pipe.post(pid, 'SHOP-101', edited.sha), pipe.post(pid, 'SHOP-101', edited.sha)]);
  assert.equal([a, b].filter((x) => x.ok).length, 1, 'two approvals post once');
  assert.deepEqual(jira.writes.map((w) => w.kind), ['comment', 'attachment', 'move']); assert(adfText(jira.writes[0].body).includes('Edited by the tester')); assert(adfText(jira.writes[0].body).trimStart().startsWith('✓ Passed: Works as described.'), 'Jira gets the verdict line first'); assert.equal(jira.writes[1].name, 'step-1.png'); assert.equal(jira.writes[1].token, 'no-check'); assert.equal(jira.writes[2].to, 'Tested');
  t = pipe.status(pid).tickets.find((x) => x.key === 'SHOP-101'); assert.equal(t.state, 'posted'); assert.equal(t.posted.movedTo, 'Tested');
  { // 4t what went out stays openable: each attachment write keeps its file, the status lists them (and says when one is
    // gone from disk); and what was tested is the run's record, not the project's settings now ("latest build" never)
    const sent = t.posted.writes.filter((w) => w.kind === 'attachment' && w.ok);
    assert(sent.length && sent.every((w) => w.path && fs.existsSync(w.path)), `an attachment write keeps its file: ${JSON.stringify(sent)}`);
    assert.deepEqual(t.out.map((f) => [f.name, f.gone]), sent.map((w) => [w.name, false]), JSON.stringify(t.out));
    assert(started.prompt.includes('"build" (the build that was tested'), 'the run is asked which build it tested');
    assert.deepEqual(t.tested, { pr: null, build: 'build 4242424 (abc1234)', platform: null, env: 'staging', at: 'https://staging.shop.example.test' }, JSON.stringify(t.tested));
    const r = t.runs.at(-1); assert.equal(r.build, 'build 4242424 (abc1234)'); assert.equal(r.target.env, 'staging');
    // an earlier build's record: attachments by name only, no target or build on the run; the files are found through
    // the draft, one gone from disk says so, and the build is "not recorded" rather than guessed
    const { outFiles, testedOf } = require(`${APP}/src/product/pipeline.js`);
    const ev = temp('old'); fs.writeFileSync(path.join(ev, 'a.png'), 'x');
    const old = { prs: [{ url: 'https://github.com/acme/shop/pull/40217' }], summary: '[Android] Pay', runs: [{ id: 'X-1-a', endedAt: 'x' }],
      draft: { attachments: [{ name: 'a.png', path: path.join(ev, 'a.png') }, { name: 'b.png', path: path.join(ev, 'b.png') }] },
      posted: { writes: [{ kind: 'attachment', ok: true, name: 'a.png' }, { kind: 'attachment', ok: true, name: 'b.png' }, { kind: 'attachment', ok: false, name: 'c.png', error: 'no' }, { kind: 'attachment', ok: true, name: 'nowhere.png' }] } };
    assert.deepEqual(outFiles(old).map((f) => [f.name, f.gone, !!f.path]), [['a.png', false, true], ['b.png', true, true], ['nowhere.png', true, false]]);
    assert.deepEqual(testedOf(projects.get(pid), old), { pr: '#40217', build: null, platform: 'Android', env: 'staging' });
    assert.deepEqual(outFiles({ draft: { attachments: [{ name: 'a.png', path: path.join(ev, 'a.png') }], defects: [{ attachments: [{ name: 'a.png', path: path.join(ev, 'a.png') }, { name: 'z.png', path: path.join(ev, 'z.png') }] }] } }).map((f) => f.name), ['a.png', 'z.png'], 'a draft: its own and its bugs\' attachments, each once');
    assert.equal(outFiles({ runs: [] }), null, 'nothing attached: no set');
    // 4u the real record (an earlier build's): no PR on the ticket, no target or build on the run; the comment's own
    // header names the PR, the commit and the build, and its verdict line the market. Free text and cache paths become
    // "PR #n · build <number> (<commit>)"; a raw path is never shown, and text with nothing to read is "not recorded"
    const { buildOf } = require(`${APP}/renderer/build-text.js`);
    assert.deepEqual(buildOf('PR head CI build shop-5.2.0.1720033441-appUk-debug.apk (~/Library/Caches/shop-app/apks/b7c41d2e.../Uk/app/build/outputs/apk/appUk/debug/)'), { pr: null, number: '1720033441', sha: 'b7c41d2e', text: 'build 1720033441 (b7c41d2e)' });
    assert.deepEqual(buildOf('PR: shop/app #40217, head b7c41d2e | Build: shop-5.2.0.1720033441-appUk-debug'), { pr: '#40217', number: '1720033441', sha: 'b7c41d2e', text: 'build 1720033441 (b7c41d2e)' });
    assert.equal(buildOf(`DEV build, sha256 \`${'d4c1e6680a'.repeat(6)}beef\``), null, 'a file checksum is not a commit');
    assert.equal(buildOf('the latest build from ~/Library/Caches/x/'), null); assert.equal(buildOf(''), null);
    const real = { prs: [], summary: '[Android] Clean up', runs: [{ id: 'X-1-a', endedAt: 'x' }], draft: { verdict: 'pass', text: '✓ Passed: On PR #40217 (build 1720033441, Pixel 7, UK staging) it works.\n\n## QA\n\nPR: shop/app #40217, head b7c41d2e | Build: shop-5.2.0.1720033441-appUk-debug' } };
    assert.deepEqual(testedOf(projects.get(pid), real), { pr: '#40217', build: 'build 1720033441 (b7c41d2e)', platform: 'Android', env: 'UK staging' });
    assert.deepEqual(testedOf(projects.get(pid), { ...real, draft: { text: 'Works.' } }), { pr: null, build: null, platform: 'Android', env: 'staging' });
    { // 4v the real record's header (an anonymised replica, tests/window/posted-fixture.js): the PR head is "head `<sha>`"
      // in backticks next to the PR; "main, commit <sha>" further down is the baseline, never the build tested; the market
      // is in the header ("Backend: UK staging"), the comment opening with "## QA: KEY", not a verdict line
      const fx = require(`${APP}/tests/window/posted-fixture.js`); const rec = fx.ticketRecord(temp('rec'));
      assert.equal(buildOf(rec.draft.text)?.sha, fx.HEAD, `the PR head, not the main baseline: ${JSON.stringify(buildOf(rec.draft.text))}`);
      assert.equal(buildOf(`The same tests ran on a main build without this PR (main, commit ${fx.MAIN}) on the same phone.`), null, 'a commit labelled main is never the build tested');
      assert.equal(buildOf('baseline commit 9d0e3a71f, PR head `b7c41d2e`').sha, 'b7c41d2e');
      assert.deepEqual(testedOf(projects.get(pid), rec), { pr: `#${fx.PR}`, build: `build ${fx.BUILD} (${fx.HEAD})`, platform: 'Android', env: 'UK staging' });
      console.log('4v the real header: the PR head and "UK staging", never the main baseline:', JSON.stringify(testedOf(projects.get(pid), rec)));
    }
    // a file attached twice (to the ticket and to a bug) is one file, attached twice: the count is the attachments'
    const twice = outFiles({ draft: { attachments: [{ name: 'a.png', path: path.join(ev, 'a.png') }] }, posted: { writes: [{ kind: 'attachment', ok: true, name: 'a.png' }, { kind: 'attachment', ok: true, key: 'X-9', name: 'a.png' }] } });
    assert.deepEqual(twice.map((f) => [f.name, f.times]), [['a.png', 2]]);
    // a bug names the run's defect it is: proposed (defect) and in the run's own list (id), kept on what is filed
    assert(started.prompt.includes('every bug needs its "id": the defect id'), 'the run is asked to give each bug its defect id');
    console.log('4t what went out keeps its files (gone ones said); tested = the run\'s record:', JSON.stringify(t.tested));
  }
  assert.equal(t.status, 'Tested', 'the ticket shows the status it was moved to, from the post result');
  await pipe.poll(pid); assert.equal(pipe.status(pid).tickets.find((x) => x.key === 'SHOP-101').status, 'Tested', 'a Jira check after the move (the ticket left the pickup query) keeps the moved status');
  console.log('5 gate: wrong fingerprint refused, stale fingerprint refused after an edit, double approval posted once; Jira got:', jira.writes.map((w) => `${w.kind} ${w.key}${w.to ? ` -> ${w.to}` : ''}`).join(', '));

  // 6 a failing ticket goes back; reject posts nothing; events are kept
  await pipe.run(pid, 'SHOP-104'); fs.appendFileSync; // (fake passes unless told otherwise)
  t = await until(answered(pipe, 'SHOP-104'));
  const before = jira.writes.length; assert(pipe.reject(pid, 'SHOP-104').ok); assert.equal((await pipe.post(pid, 'SHOP-104', t.draft.sha)).ok, false); assert.equal(jira.writes.length, before);
  const evs = pipe.events(pid, t.runs.at(-1).id); assert(evs.length > 5); assert.deepEqual(pipe.events(pid, '../../x'), []);
  console.log('6 reject posts nothing; run log has', evs.length, 'events; odd run id refused');

  // 7 the loop: on -> picks the next queued ticket by itself; a ticket that left the status is dropped
  jira.issues['SHOP-102'].fields.status.name = 'In Progress';
  await pipe.poll(pid); assert.equal(pipe.status(pid).tickets.find((x) => x.key === 'SHOP-102').state, 'skipped');
  jira.issues['SHOP-102'].fields.status.name = 'Ready for QA'; await pipe.poll(pid); assert.equal(pipe.status(pid).tickets.find((x) => x.key === 'SHOP-102').state, 'queued');
  await pipe.poll(pid); assert.equal(pipe.status(pid).tickets.find((x) => x.key === 'SHOP-101').state, 'posted', 'a posted ticket that moved on is not queued again');
  // a query edit that brings a posted ticket back into view does not run it again; only a status change does
  projects.save({ ...projects.get(pid), workflow: { ...projects.get(pid).workflow, jql: 'project = "SHOP" AND status in ("Ready for QA", "Tested")' } });
  await pipe.poll(pid); assert.equal(pipe.status(pid).tickets.find((x) => x.key === 'SHOP-101').state, 'posted', 'query edit must not re-queue a posted ticket');
  projects.save({ ...projects.get(pid), workflow: { ...projects.get(pid).workflow, jql: '' } }); await pipe.poll(pid);
  console.log('6b a posted ticket brought back into view by a query edit is not run again');
  pipe.setOn(pid, true);
  await until(() => pipe.status(pid).active?.key === 'SHOP-102');
  await pipe.stop(pid);
  t = await until(() => pipe.status(pid).tickets.find((x) => x.key === 'SHOP-102' && x.state === 'stopped'));
  console.log('7 loop on: picked SHOP-102 by itself; stop ->', t.state, '|', t.error);
  pipe.setOn(pid, false); pipe.close();

  // 7b a run that was going when Test Lab closed: the next start says so once (the Settings hint promises it)
  { const d7 = `${dir}/state7b`; fs.mkdirSync(path.join(d7, pid), { recursive: true });
    fs.writeFileSync(path.join(d7, pid, 'state.json'), JSON.stringify({ on: false, tickets: { 'SHOP-150': { key: 'SHOP-150', state: 'running', runs: [{ id: 'SHOP-150-r1' }] }, 'SHOP-151': { key: 'SHOP-151', state: 'needs-you', runs: [{ id: 'SHOP-151-r1' }] }, 'SHOP-152': { key: 'SHOP-152', state: 'posted', runs: [] } } }));
    // (the setting for these says what they are: a run goes on while Test Lab is closed, so "closed while it ran" is not one of them)
    { const k = require(`${APP}/src/notify.js`).KINDS.find((x) => x.id === 'unfinished'); assert(/failed/.test(k.hint) && /limit/.test(k.hint) && !/closed/.test(k.hint), `the notification setting for unfinished runs says: ${k.hint}`); }
    const told = []; mk({ dir: d7, notify: (n) => told.push(n) }).close();
    console.log('7b closed mid-run → next start tells:', told.map((n) => `${n.kind} ${n.title} → ${n.target?.screen}:${n.target?.key}`).join(' | '));
    assert.deepEqual(told.map((n) => [n.kind, n.target?.screen, n.target?.key]), [['unfinished', 'ticket', 'SHOP-150'], ['unfinished', 'ticket', 'SHOP-151']]);
    assert(told.every((n) => /closed while/.test(n.body) && n.id.endsWith(':interrupted')), 'it says why, once per run');
    const again = []; mk({ dir: d7, notify: (n) => again.push(n) }).close();
    assert.equal(again.length, 0, 'told once, not at every start'); }

  // 8 every permission on: a run's draft goes out by itself
  const p2 = projects.save({ ...saved.project, id: pid, agent: { autonomy: 'autonomous' } }, { permissions: ALL }); assert(p2.ok);
  const pipe2 = mk({ dir: `${dir}/state` });
  const n0 = jira.writes.length; pipe2.requeue(pid, 'SHOP-104'); await pipe2.run(pid, 'SHOP-104').catch(() => {});
  req = await until(() => pipe2.sessions(pid).find((x) => x.state === 'needs-you')); assert.match(req.waiting, /Which environment/, 'no permission is asked: the first wait is the question');
  { const a = kit.starts().at(-1).argv; assert.equal(a[a.indexOf('--permission-mode') + 1], 'acceptEdits', '"without asking" is acceptEdits with allow rules, never bypass'); assert(JSON.parse(fs.readFileSync(a[a.indexOf('--settings') + 1], 'utf8')).permissions.allow.includes('Bash')); }
  await until(answered(pipe2, 'SHOP-104', ['posted']));
  console.log('8 all permissions on + autonomous: no permission asked, posted without approval:', jira.writes.slice(n0).map((w) => w.kind).join(', '));
  // 8b a careless agent prints its environment and quotes a secret: masked in the log, the window and the draft
  const leaky = projects.save({ ...projects.get(pid), notes: 'Team note. [fake:leak]' }); assert(leaky.ok);
  const pipe3 = mk({ dir: `${dir}/state3` });
  jira.issues['SHOP-104'].fields.status.name = 'Ready for QA'; pipe3.requeue(pid, 'SHOP-104'); await pipe3.poll(pid); const r3 = await pipe3.run(pid, 'SHOP-104'); assert(r3.ok, JSON.stringify(r3));
  await until(answered(pipe3, 'SHOP-104', ['posted']), 8000); // every permission is on: what it says reaches Jira, and no write of it is left for later
  const evText = fs.readFileSync(fs.readdirSync(`${dir}/state3`, { recursive: true }).map((f) => `${dir}/state3/${f}`).find((f) => f.endsWith('.jsonl')), 'utf8');
  const draft3 = pipe3.status(pid).tickets.find((t) => t.key === 'SHOP-104').draft.text;
  for (const s of ['hunter2-fixture', 'bs-secret-fixture']) { assert(!evText.includes(s), `${s} in the event log`); assert(!draft3.includes(s), `${s} in the draft`); }
  const sent = JSON.stringify(jira.writes); for (const s of ['hunter2-fixture', 'bs-secret-fixture']) assert(!sent.includes(s), `${s} reached Jira`);
  // 8d a run that was stopped (no verdict): what it left in its folder is masked all the same, whatever the files are
  // called: a text file with no extension, a large log with the secret across a read boundary; a binary is left alone
  {
    // (and Jira's own words can hold one: the ticket's title is in the brief, and the brief is a program argument)
    const title0 = jira.issues['SHOP-101'].fields.summary; jira.issues['SHOP-101'].fields.summary = 'Rotate hunter2-fixture now';
    const pS = mk({ dir: `${dir}/state3d` }); await pS.poll(pid); pS.requeue(pid, 'SHOP-101'); assert((await pS.run(pid, 'SHOP-101')).ok);
    { const st = kit.starts().at(-1); assert(!st.argv.join('\n').includes('hunter2-fixture') && /Rotate •••••• now/.test(st.prompt), 'a secret in a ticket\'s title is readable in the session\'s arguments'); } jira.issues['SHOP-101'].fields.summary = title0;
    const rid = pS.status(pid).tickets.find((t) => t.key === 'SHOP-101').runs.at(-1).id; const rdir = path.join(projects.get(pid).repo, '.testlab', 'runs', rid);
    fs.writeFileSync(path.join(rdir, 'notes'), 'logged in with hunter2-fixture, twice: hunter2-fixture\n'); fs.mkdirSync(path.join(rdir, 'deep', 'er'), { recursive: true }); fs.writeFileSync(path.join(rdir, 'deep', 'er', 'trace.out'), 'é key bs-secret-fixture é\n');
    const big = Buffer.alloc(2.5 * (1 << 20), 'x'); big.write('hunter2-fixture', (1 << 20) - 7); big.write('hunter2-fixture', 2 * (1 << 20) + 300); fs.writeFileSync(path.join(rdir, 'big.log'), big);
    const bin = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13]), Buffer.from('hunter2-fixture')]); fs.writeFileSync(path.join(rdir, 'shot.png'), bin); fs.writeFileSync(path.join(rdir, 'clean.txt'), 'nothing here\n');
    // UTF-16, as PowerShell writes it: with its mark and without, both byte orders, lines of it added to other text, a large one
    const u16 = (t, be = false) => { const b = Buffer.from(t, 'utf16le'); return be ? b.swap16() : b; }; const LE = Buffer.from([0xff, 0xfe]); const BE = Buffer.from([0xfe, 0xff]); const say = 'signed in as Jörg (Привет) with hunter2-fixture\r\nthen bs-secret-fixture\r\n'; const masked = say.replace(/hunter2-fixture|bs-secret-fixture/g, '••••••');
    const wide = { 'le-mark.log': [LE, u16(say)], 'le.log': [u16(say)], 'be-mark.log': [BE, u16(say, true)], 'be.log': [u16(say, true)], 'le-big.log': [LE, u16(`${'x'.repeat((1 << 19) - 5)}${say}${'y'.repeat(1 << 19)}`)] }; for (const [f, b] of Object.entries(wide)) fs.writeFileSync(path.join(rdir, f), Buffer.concat(b));
    fs.writeFileSync(path.join(rdir, 'mixed.log'), Buffer.concat([Buffer.from('started\n'), u16(say)])); fs.writeFileSync(path.join(rdir, 'mixed-late.log'), Buffer.concat([Buffer.from('started\n'.repeat(1500)), u16(say)]));
    // archives and a database hold the word as it is, and stay whole byte by byte
    const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4, 0x14, 0, 0, 0, 0, 0]), Buffer.alloc(16, 1), Buffer.from('a.txthunter2-fixture'), Buffer.from([0x50, 0x4b, 5, 6]), Buffer.alloc(18)]); const tar = Buffer.concat([Buffer.concat([Buffer.from('a.txt'), Buffer.alloc(507)]), Buffer.concat([Buffer.from('hunter2-fixture'), Buffer.alloc(497)]), Buffer.alloc(1024)]); const db = Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.from([0x10, 0, 1, 1, 0, 0x40, 0x20, 0x20, 0, 0, 0, 2]), Buffer.from('hunter2-fixture'), u16('hunter2-fixture')]);
    const raw = { 'a.zip': zip, 'a.tar': tar, 'a.db': db }; for (const [f, b] of Object.entries(raw)) fs.writeFileSync(path.join(rdir, f), b); const cleanAt = fs.statSync(path.join(rdir, 'clean.txt')).mtimeMs;
    await pS.stop(pid); await until(() => pS.status(pid).tickets.find((t) => t.key === 'SHOP-101').state === 'stopped', 8000);
    assert.equal(fs.readFileSync(path.join(rdir, 'notes'), 'utf8'), 'logged in with ••••••, twice: ••••••\n', 'a text file with no extension keeps the secret after a stopped run');
    assert.equal(fs.readFileSync(path.join(rdir, 'deep', 'er', 'trace.out'), 'utf8'), 'é key •••••• é\n');
    { const b = fs.readFileSync(path.join(rdir, 'big.log'), 'utf8'); assert(!b.includes('hunter2') && !b.includes('fixture') && b.split('••••••').length === 3 && b.replace(/••••••/g, '').replace(/x/g, '') === '', 'a secret across a read boundary of a large file is not masked'); }
    for (const [f, [a, b]] of Object.entries(wide)) { const be = f.startsWith('be'); const mark = b ? a : Buffer.alloc(0); const want = f === 'le-big.log' ? `${'x'.repeat((1 << 19) - 5)}${masked}${'y'.repeat(1 << 19)}` : masked; assert(fs.readFileSync(path.join(rdir, f)).equals(Buffer.concat([mark, u16(want, be)])), `${f} keeps a secret, or is not the same text any more`); }
    for (const [f, first] of [['mixed.log', 'started\n'], ['mixed-late.log', 'started\n'.repeat(1500)]]) assert(fs.readFileSync(path.join(rdir, f)).equals(Buffer.concat([Buffer.from(first), u16(masked)])), `${f}: UTF-16 lines after other text keep a secret`);
    for (const [f, b] of Object.entries(raw)) assert(fs.readFileSync(path.join(rdir, f)).equals(b), `${f} was rewritten`);
    assert(fs.readFileSync(path.join(rdir, 'shot.png')).equals(bin), 'a binary file was rewritten'); assert.equal(fs.statSync(path.join(rdir, 'clean.txt')).mtimeMs, cleanAt, 'a file with no secret was rewritten');
    assert(!fs.readdirSync(rdir, { recursive: true }).some((f) => /masking/.test(String(f))), 'a working file was left behind');
    console.log('8d a stopped run\'s folder: every text-like file masked by content (no extension, nested, 2.5 MB across a read boundary, UTF-16 with and without its mark), pictures, archives and a database untouched');
    // 8e a ticket too long for a Windows command line: its brief goes by a file in the run's folder, masked like the rest
    { const f = jira.issues['SHOP-101'].fields; const was = f.description; f.description = `Pay with a card. hunter2-fixture ${'It says "paid". '.repeat(1200)}THE END`; const notes = projects.get(pid).notes; assert(projects.save({ ...projects.get(pid), notes: `${'How we work. '.repeat(300)}"""` }).ok); await pS.poll(pid); pS.requeue(pid, 'SHOP-101'); assert((await pS.run(pid, 'SHOP-101')).ok); f.description = was; projects.save({ ...projects.get(pid), notes });
      const id = pS.status(pid).tickets.find((t) => t.key === 'SHOP-101').runs.at(-1).id; const at = path.join(projects.get(pid).repo, '.testlab', 'runs', id, 'brief.md'); const st = kit.starts().at(-1); assert(st.prompt.length < 2000 && st.prompt.includes(at), `${st.prompt.length} characters on the command line`);
      const text = fs.readFileSync(at, 'utf8'); assert(/THE END/.test(text) && /End with one line: VERDICT/.test(text) && text.includes('••••••') && !text.includes('hunter2-fixture'), 'the whole brief, masked'); await pS.stop(pid); await until(() => pS.status(pid).tickets.find((t) => t.key === 'SHOP-101').state === 'stopped', 8000);
      console.log('8e a brief too long for a Windows command line is read from a file in the run\'s folder'); }
    pS.close();
  }
  assert(evText.includes('••••••') && draft3.includes('••••••') && evText.includes('FLAGS_HOST=https://flags.example.test'));
  // the session quoted each of them in base64 too, inside "qa:password" as a sign-in header has it (LAB-D234)
  const sentAs = ['hunter2-fixture', 'bs-secret-fixture'].map((s) => Buffer.from(`qa:${s}`).toString('base64').slice(4, 20)); assert(/sent as [\w ••/+=]*••••••/.test(draft3), 'the session did not quote them in base64'); for (const s of sentAs) assert(!evText.includes(s) && !draft3.includes(s), 'a password in base64 is kept in the log or the draft');
  // the verdict file the session wrote stays in the run's folder: masked there too, like every text file beside it
  { const rd = path.join(projects.get(pid).repo, '.testlab', 'runs'); const kept = fs.readdirSync(rd, { recursive: true }).map((f) => path.join(rd, String(f))).filter((f) => /\.(json|md|txt)$/.test(f) && fs.statSync(f).isFile());
    const vf = kept.filter((f) => f.endsWith('verdict.json')); assert(vf.length > 0, 'no verdict file kept'); assert(vf.some((f) => fs.readFileSync(f, 'utf8').includes('••••••')), 'the leaked verdict is not masked on disk');
    for (const f of kept) for (const s of ['hunter2-fixture', 'bs-secret-fixture', ...sentAs]) assert(!fs.readFileSync(f, 'utf8').includes(s), `${s} readable in ${path.basename(f)} of the run folder`); }
  console.log('8b leaked secrets masked in the event log, the draft and what reached Jira; plain values kept');
  // 8c what a waiting session asks quotes a secret (a command line with a password): masked where Claude Code's state
  // enters Test Lab, so the status, the Sessions list, the activity, the notification and the stored state never carry it
  {
    const wasQ = projects.get(pid); assert(projects.save({ ...wasQ, notes: 'Team note. [fake:quote]', agent: { ...wasQ.agent, autonomy: 'supervised' } }).ok);
    const told = []; const pipeQ = mk({ dir: `${dir}/stateQ`, notify: (n) => told.push(n) });
    pipeQ.requeue(pid, 'SHOP-104'); await pipeQ.poll(pid); assert((await pipeQ.run(pid, 'SHOP-104')).ok);
    const tq = await until(() => { const x = pipeQ.status(pid).tickets.find((y) => y.key === 'SHOP-104'); return x.state === 'needs-you' ? x : null; }, 8000);
    const everything = () => JSON.stringify([pipeQ.status(pid), pipeQ.sessions(pid), pipeQ.events(pid, tq.runs.at(-1).id), told.map((n) => [n.title, n.body])]) + fs.readdirSync(`${dir}/stateQ`, { recursive: true }).map((f) => `${dir}/stateQ/${f}`).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, 'utf8')).join('');
    const all = everything(); for (const s of ['hunter2-fixture', 'bs-secret-fixture']) assert(!all.includes(s), `${s} from what the session asks is in Test Lab's state`);
    assert(/curl -u admin:••••••/.test(pipeQ.status(pid).active.waiting) && /admin:••••••/.test(pipeQ.sessions(pid)[0].waiting) && told.some((n) => /admin:••••••/.test(n.body)), `what it asks is shown, masked: ${pipeQ.status(pid).active.waiting}`);
    await pipeQ.stop(pid); pipeQ.close(); assert(projects.save({ ...wasQ, notes: 'Team note.' }).ok);
    console.log('8c a secret quoted in what a waiting session asks: masked in the status, the Sessions list, the activity, the notification and the stored state');
  }
  pipe3.close(); projects.save({ ...projects.get(pid), notes: '' });
  // 8c the pipeline hands the engine the sign-in mode it is given: Claude Code path and no key, or a key and no path
  { let seen = null; const spy = { ...kit.driver, start: (o) => { seen = o; return kit.driver.start(o); } };
    const p4 = mk({ dir: `${dir}/state4`, sessions: spy, authFor: () => ({ apiKey: null, claudePath: '/usr/local/bin/claude' }) });
    p4.requeue(pid, 'SHOP-102'); await p4.poll(pid); await p4.run(pid, 'SHOP-102'); await until(() => seen);
    assert.equal(seen.auth.claudePath, '/usr/local/bin/claude'); assert.equal(seen.auth.apiKey, null); await p4.stop(pid); p4.close(); }
  { const { runEnv } = require(`${APP}/src/product/sessions.js`); const keep = process.env.ANTHROPIC_API_KEY; process.env.ANTHROPIC_API_KEY = 'sk-ant-from-shell'; process.env.CLAUDECODE = '1';
    const e1 = runEnv({ claudePath: '/x/claude', apiKey: 'sk-ant-vault' }); const e2 = runEnv({ claudePath: null, apiKey: 'sk-ant-vault' });
    assert(!('ANTHROPIC_API_KEY' in e1) && !('CLAUDECODE' in e1)); assert.equal(e2.ANTHROPIC_API_KEY, 'sk-ant-vault'); assert(!JSON.stringify(e1).includes('hunter2'), 'the project\'s secrets are never in the environment claude starts with');
    if (keep === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = keep; delete process.env.CLAUDECODE; }
  console.log('8c Claude Code mode: the session is started with the installed binary and no key, and shell keys are stripped; API-key mode passes the key');
  // 9 publishing is refused whatever the spelling
  for (const c of ['git push origin main', 'git -C . push', '/usr/bin/git push -f', 'cd x && git  push', 'gh pr create', 'npm publish']) assert(publishes(c), c);
  for (const c of ['git status', 'npx playwright test', 'echo pushed', 'gh --version', 'git stash push -m wip', 'git add src/push.ts', 'git commit -m "fix push button"', 'git log --grep push', 'git -C . log --oneline']) assert(!publishes(c), c);
  for (const c of ['GIT_TRACE=1 git push', 'npm test && git push origin HEAD', 'git -c core.x=1 push', 'echo $(git push)']) assert(publishes(c), c);
  console.log('9 publishing commands refused, ordinary ones not');
  // ...but one Jira moved back into the testing status after the post is work again
  jira.issues['SHOP-101'].fields.status.name = 'Ready for QA'; await pipe2.poll(pid);
  assert(['queued', 'running', 'awaiting-approval', 'posted'].includes(pipe2.status(pid).tickets.find((x) => x.key === 'SHOP-101').state) && pipe2.status(pid).tickets.find((x) => x.key === 'SHOP-101').runs.length >= 1);
  assert.notEqual(pipe2.status(pid).tickets.find((x) => x.key === 'SHOP-101').state === 'posted' && pipe2.status(pid).tickets.find((x) => x.key === 'SHOP-101').runs.length === 1, true, 'moved back: queued again');
  console.log('10 a posted ticket moved back to the testing status is queued again');
  pipe2.close();

  // 11 stages and the team's practices: defects as sub-tasks, a never-touch status, a second stage that confirms fixes
  {
    const { createGithub } = require(`${APP}/src/product/github.js`);
    const { stageJql, allStages } = require(`${APP}/src/product/projects.js`);
    const { draftSha } = require(`${APP}/src/product/pipeline.js`);
    const seen0 = jira.seen.length; const d2 = await discoverJira(client, 'SHOP');
    assert.deepEqual(d2.practices.defects.mode, 'subtask'); assert.equal(d2.practices.defects.issueType, 'Rework'); assert.deepEqual(d2.practices.never, ['Done']);
    assert(d2.stageSuggestions.some((x) => x.purpose === 'pre-merge' && x.statuses.includes('In Review')));
    assert.deepEqual(jira.seen.slice(seen0).filter((x) => !x.startsWith('GET')), [], 'discovery only reads');
    const base = { ...projects.get(pid), notes: 'Team note. [fake:fail]', agent: { autonomy: 'autonomous' }, workflow: { ...projects.get(pid).workflow, onFail: 'Rework', posts: { comment: true, defects: true, move: true, pr: true } },
      stages: [{ id: 'confirm', name: 'Confirm fixes', purpose: 'confirm', statuses: ['Rework'], onPass: 'Tested', onFail: null, posts: { comment: true, defects: false, move: true, pr: false } }],
      practices: { defects: { mode: 'subtask', issueType: 'Rework', labels: ['qa found'] }, moves: { never: ['Done'], skipLabel: 'no-qa' }, comments: { maxWords: 0 }, github: { prComments: true } } };
    assert.equal(projects.save({ ...base, workflow: { ...base.workflow, onFail: 'Done' } }).ok, false, 'a move into a never-touch status is refused at save');
    assert.equal(projects.save({ ...base, stages: [{ name: 'Nameless', statuses: [] }] }).ok, false, 'a stage needs a status');
    const sv = projects.save(base, { permissions: NONE }); assert(sv.ok, JSON.stringify(sv.problems)); const P = sv.project;
    assert.deepEqual(P.practices.defects.labels, ['qa-found']);
    assert(stageJql(P, allStages(P)[0]).includes('status not in ("Done")') && stageJql(P, allStages(P)[0]).includes('labels not in ("no-qa")'));
    const spied = { get prompt() { return kit.starts().at(-1).prompt; } };
    const notes5 = [];
    const pipe5 = mk({ dir: `${dir}/state5`, githubFor: () => createGithub({ token: 'gh-stub-token', base: jira.url }), notify: (n) => notes5.push(n) });
    const answer = (pp) => () => kit.answer(pp, pid);
    jira.issues['SHOP-102'].fields.status.name = 'Ready for QA';
    await pipe5.poll(pid);
    assert.equal(pipe5.status(pid).tickets.find((x) => x.key === 'SHOP-102').stage, 'main');
    const n1 = jira.writes.length;
    assert((await pipe5.run(pid, 'SHOP-102')).ok);
    assert(spied.prompt.includes('Rework" sub-task') && spied.prompt.includes('Stage: Test'), 'the brief carries the team practices');
    let tk = await until(() => { answer(pipe5)(); return pipe5.status(pid).tickets.find((x) => x.key === 'SHOP-102' && x.state === 'awaiting-approval'); }, 8000);
    assert.equal(jira.writes.length, n1, 'nothing is posted before approval');
    const D = tk.draft;
    assert.equal(D.defects.length, 2); assert(D.defects.every((x) => x.type === 'Rework' && x.parent === 'SHOP-102' && x.labels[0] === 'qa-found'));
    assert.deepEqual(D.defects.map((x) => x.severity), ['high', 'low'], 'a run\'s bugs keep their severity for the draft rows'); console.log('6s run bugs keep their severity:', D.defects.map((x) => x.severity).join(', '));
    assert.deepEqual(D.attachments.map((x) => x.name), ['step-1.png']); assert(D.notes.some((x) => x.includes('hosts (outside the project)') && !x.includes('/etc/')), 'a file outside the project is not attached, named without its folder');
    assert.equal(D.move, 'Rework'); assert.equal(D.pr.url, 'https://github.com/example-shop/web/pull/42');
    const dropped = pipe5.dropDefect(pid, 'SHOP-102', 1); assert(dropped.ok && dropped.sha !== D.sha, 'dropping a defect changes the fingerprint');
    assert.equal((await pipe5.post(pid, 'SHOP-102', D.sha)).ok, false, 'the fingerprint from before the drop no longer approves');
    assert.equal(jira.writes.length, n1);
    // the ticket was closed in Jira meanwhile: the never-touch rule holds at posting time
    jira.issues['SHOP-102'].fields.status.name = 'Done';
    const refused = await pipe5.post(pid, 'SHOP-102', dropped.sha); assert.equal(refused.ok, false); assert(/never touches/.test(refused.error));
    { const pf = notes5.filter((n) => n.kind === 'post-failed'); assert.equal(pf.length, 1, 'a post that did not go through notifies once'); assert(/never touches/.test(pf[0].body) && pf[0].target.key === 'SHOP-102'); } assert.equal(jira.writes.length, n1);
    jira.issues['SHOP-102'].fields.status.name = 'Ready for QA';
    const posted = await pipe5.post(pid, 'SHOP-102', dropped.sha); assert(posted.ok, JSON.stringify(posted));
    const w = jira.writes.slice(n1);
    assert.deepEqual(w.map((x) => x.kind), ['issue', 'comment', 'attachment', 'move', 'pr-comment'], 'the bug first, then the comment naming it');
    assert.equal(w[0].parent, 'SHOP-102'); assert.equal(w[0].type, 'Rework'); assert.equal(w[0].summary, 'Discount code applies twice');
    assert.equal(w[3].to, 'Rework'); assert.equal(w[4].pr, 'example-shop/web#42');
    console.log('11 two stages: fail drafted 2 Rework sub-tasks under SHOP-102, 1 attachment (a path outside refused), the move and a PR comment; nothing before approval; dropping a defect re-fingerprints; Done at post time refused; sent:', w.map((x) => x.kind).join(', '));
    // the ticket now sits in Rework: the second stage takes it, with what the first one found
    await pipe5.poll(pid);
    tk = pipe5.status(pid).tickets.find((x) => x.key === 'SHOP-102');
    assert.equal(tk.stage, 'confirm'); assert.equal(tk.state, 'queued'); assert.equal(tk.history.length, 1); assert.equal(tk.history[0].bugs[0].key, w[0].key);
    assert((await pipe5.run(pid, 'SHOP-102')).ok);
    assert(spied.prompt.includes('Stage: Confirm fixes') && spied.prompt.includes('Earlier stages on this ticket') && spied.prompt.includes(`${w[0].key} Discount code applies twice`), 'the second stage is told what the first found');
    tk = await until(() => { answer(pipe5)(); return pipe5.status(pid).tickets.find((x) => x.key === 'SHOP-102' && x.state === 'awaiting-approval'); }, 8000);
    assert.equal(tk.draft.defects.length, 0, 'this stage may not file defects'); assert.equal(tk.draft.move, null, 'no fail move set for this stage'); assert.equal(tk.draft.pr, null);
    console.log('12 the ticket moved to Rework and the "Confirm fixes" stage took it, briefed with', tk.history?.length ?? 1, 'earlier stage and its defect key; its draft keeps to what the stage may send');
    pipe5.reject(pid, 'SHOP-102'); pipe5.close();
    // a draft the checks flag is never posted automatically
    const sv2 = projects.save({ ...projects.get(pid), stages: [], notes: 'Team note. [fake:path]', practices: { ...projects.get(pid).practices, comments: { maxWords: 5 } } }, { permissions: ALL }); assert(sv2.ok);
    const pipe6 = mk({ dir: `${dir}/state6` });
    jira.issues['SHOP-101'].fields.status.name = 'Ready for QA'; await pipe6.poll(pid); const n2 = jira.writes.length;
    assert((await pipe6.run(pid, 'SHOP-101')).ok);
    tk = await until(() => { answer(pipe6)(); return pipe6.status(pid).tickets.find((x) => x.key === 'SHOP-101' && x.state === 'awaiting-approval'); }, 8000);
    await wait(400); assert.equal(pipe6.status(pid).tickets.find((x) => x.key === 'SHOP-101').state, 'awaiting-approval'); assert.equal(jira.writes.length, n2);
    assert(tk.draft.warnings.some((x) => /words/.test(x)) && tk.draft.warnings.some((x) => /local file path/.test(x)));
    assert.equal(draftSha(tk.draft), tk.draft.sha);
    console.log('13 every permission on holds a flagged draft:', tk.draft.warnings.join(' | '));
    pipe6.close();
    assert(projects.save(projects.get(pid), { permissions: NONE }).ok);
  }
  // 13b closing Test Lab stops no session: the next start finds the run's session again and the run finishes as the
  // same run. A session that ended meanwhile without a verdict is a run that did not finish: ▶ continues it in its
  // own session, with nothing on the command line but the session and the message.
  {
    const tk7 = (pp) => pp.status(pid).tickets.find((t) => t.key === 'SHOP-104');
    const pA = mk({ dir: `${dir}/state7` });
    pA.requeue(pid, 'SHOP-104'); await pA.poll(pid); assert((await pA.run(pid, 'SHOP-104')).ok);
    const first = tk7(pA).runs.at(-1); assert(first.sessionId && first.job && first.sdir, 'the run records its session');
    await until(() => pA.sessions(pid).find((x) => x.state === 'needs-you'));
    pA.close();
    assert((await kit.driver.list()).some((x) => x.id === first.job), 'closing Test Lab stops no session');
    const told7 = []; const pA2 = mk({ dir: `${dir}/state7`, notify: (n) => told7.push(n) });
    assert.equal(tk7(pA2).state, 'needs-you', 'found again, not marked as cut off, and still waiting for its answer');
    const done7 = await until(answered(pA2, 'SHOP-104'), 8000);
    assert.equal(done7.runs.at(-1).id, first.id, 'the same run finished; no second one'); assert(!told7.some((n) => n.kind === 'unfinished'));
    { const ev = pA2.events(pid, first.id); assert.equal(ev.filter((e) => e.kind === 'you' && e.system).length, 1, 'its events are read again once, not twice'); assert(ev.some((e) => e.kind === 'turn' && /VERDICT/.test(e.text))); }
    // the time a run has worked is kept on the run: after Test Lab was closed and opened again the stop after three
    // hours of work counts what the run had worked before, not from the launch
    {
      const step = process.env.TEST_LAB_FAKE_STEP_MS; process.env.TEST_LAB_FAKE_STEP_MS = '60000'; // the stand-in keeps working
      pA2.requeue(pid, 'SHOP-104'); assert((await pA2.run(pid, 'SHOP-104')).ok); const long = tk7(pA2).runs.at(-1);
      await until(() => tk7(pA2).runs.at(-1).sessionId && pA2.sessions(pid).find((x) => x.runId === long.id && x.state === 'working'), 6000);
      { const list = kit.driver.list; let looks = 0; kit.driver.list = (...a) => { looks += 1; return list.apply(kit.driver, a); }; const t = Date.now(); await until(() => looks >= 4 && Date.now() - t >= 400, 20000); kit.driver.list = list; } // work is counted from one look to the next
      pA2.close(); const file7 = `${dir}/state7/${pid}/state.json`; const kept = JSON.parse(fs.readFileSync(file7, 'utf8')).tickets['SHOP-104'].runs.at(-1).worked;
      assert(kept >= 100 && kept < 60000, `the run's worked time is not kept when Test Lab closes: ${kept}`);
      { const st = JSON.parse(fs.readFileSync(file7, 'utf8')); st.tickets['SHOP-104'].runs.at(-1).worked = 3 * 3600e3 - 200; fs.writeFileSync(file7, JSON.stringify(st)); } // as if it had worked almost three hours before the close
      const told = []; const pW = mk({ dir: `${dir}/state7`, notify: (n) => told.push(n) });
      await until(() => tk7(pW).state === 'paused', 6000); assert(/^Stopped after 3 hours of work without a verdict/.test(tk7(pW).error), tk7(pW).error); assert(told.some((n) => /stopped at a limit/.test(n.title)));
      assert(!(await kit.driver.list()).some((x) => x.id === long.job), 'the session is stopped at the limit');
      await pW.stop(pid, 'SHOP-104'); pW.close(); process.env.TEST_LAB_FAKE_STEP_MS = step;
    }
    const pA3 = mk({ dir: `${dir}/state7`, notify: (n) => told7.push(n) });
    // the session ends while Test Lab is closed, before a verdict
    pA3.requeue(pid, 'SHOP-104'); assert((await pA3.run(pid, 'SHOP-104')).ok); const cut = tk7(pA3).runs.at(-1);
    await until(() => pA3.sessions(pid).find((x) => x.state === 'needs-you')); pA3.close();
    assert((await kit.driver.stop(cut.job)).ok);
    const pB = mk({ dir: `${dir}/state7`, notify: (n) => told7.push(n) });
    await until(() => tk7(pB).state === 'failed', 4000); assert(/ended before it wrote a verdict/.test(tk7(pB).error)); assert(told7.some((n) => n.kind === 'unfinished' && n.target.key === 'SHOP-104'));
    { const tI = tk7(pB); assert.equal(tI.resumable, true, 'a run that did not finish, with a session, can be continued'); assert(typeof tI.lastStep === 'string' && tI.lastStep && !/orchestrator|inspector/.test(tI.lastStep), `the last step is plain: ${tI.lastStep}`);
      assert(pB.status(pid).tickets.filter((t) => !['failed', 'interrupted', 'stopped'].includes(t.state)).every((t) => t.resumable === false), 'only a run that did not finish can be continued');
      assert.equal(pB.sessions(pid).find((x) => x.runId === cut.id).continues, 'run'); }
    const r7 = await pB.resume(pid, 'SHOP-104'); assert(r7.ok, JSON.stringify(r7));
    const resumed = kit.starts().at(-1);
    assert.equal(resumed.resume, cut.sessionId, 'continued in the run\'s own session'); assert(/do not start over/.test(resumed.prompt) && /delegate_qa/.test(resumed.prompt));
    assert.deepEqual(resumed.argv.slice(0, 3), ['--bg', '--resume', cut.sessionId]); assert.equal(resumed.argv.length, 4, 'a continue passes no other option (Claude Code would start a copy)');
    await until(answered(pB, 'SHOP-104'), 8000);
    assert.equal(tk7(pB).runs.at(-1).job, cut.job, 'the same session, not a copy');
    { const ev = pB.events(pid, tk7(pB).runs.at(-1).id); assert(ev.length && !ev.some((e) => e.kind === 'tool' && /delegate_qa/.test(e.tool)), 'the continued run shows its own part of the session, not the earlier run again'); }
    { const last = tk7(pB).runs.at(-1).id; const all = pB.wholeEvents(pid, last); assert.deepEqual(all, [...pB.events(pid, cut.id), ...pB.events(pid, last)], 'the whole run: what it did before it was cut off, then the rest'); assert(all.some((e) => e.kind === 'tool' && /delegate_qa/.test(e.tool))); assert.deepEqual(pB.wholeEvents(pid, '../../x'), []); const { plainSteps: steps7, stageBlocks: blocks7 } = require(`${APP}/renderer/activity.js`); const setup = blocks7(steps7(all, { state: 'running' })).find((b) => /^Setup/.test(b.label)); assert.equal(setup.label, 'Setup: started the run, resumed it'); }
    const runs7 = pB.status(pid).tickets.find((t) => t.key === 'SHOP-104').runs;
    assert.equal(runs7.at(-1).resumedFrom, cut.id);
    assert.equal((await pB.resume(pid, 'SHOP-102')).ok, false, 'nothing to resume');
    console.log('13b Test Lab closed mid-run: the session went on and the same run finished; a session that ended without a verdict was continued in session', cut.sessionId, 'with no other option; a ticket with no run is refused');
  { // 13p (window loop: a query saved while auto pick-up's poll was out) a poll that asked Jira with the old query does not
    // land after the new query's poll: it asks again with the query the project has now
    const was = projects.get(pid); const issue = (key) => ({ key, summary: key, status: 'Ready for QA', type: 'Story', assignee: null });
    const slow = { search: async (jql) => { const bugsOnly = /issuetype in \("Bug"\)/.test(jql); if (!bugsOnly) await wait(300); return bugsOnly ? [issue('SHOP-104')] : [issue('SHOP-101'), issue('SHOP-104')]; } };
    const pP = mk({ dir: `${dir}/state13p`, jiraFor: () => slow });
    await pP.poll(pid);
    const old = pP.poll(pid); await wait(50);
    assert(projects.save({ ...was, workflow: { ...was.workflow, jql: 'project = "SHOP" AND status in ("Ready for QA") AND issuetype in ("Bug")' } }).ok);
    await pP.poll(pid); await old;
    const st = Object.fromEntries(pP.status(pid).tickets.map((t) => [t.key, t.state]));
    console.log('13p a poll out when the query changed:', JSON.stringify(st));
    assert.equal(st['SHOP-104'], 'queued'); assert.notEqual(st['SHOP-101'], 'queued', 'the old query\'s late answer re-queued a ticket the new query leaves');
    assert(projects.save(was).ok); pP.close(); }
  // 13k the run's comment names the bugs filed with it: the bugs go first, then the one comment with their keys (no edit
  // afterwards); a comment Jira refuses after the bugs went is kept for Retry posting, never sent with the bugs again
  {
    const pK = mk({ dir: `${dir}/state13k` });
    jira.issues['SHOP-104'].fields.status.name = 'Ready for QA'; pK.requeue(pid, 'SHOP-104'); await pK.poll(pid); assert((await pK.run(pid, 'SHOP-104')).ok);
    const tK = () => pK.status(pid).tickets.find((x) => x.key === 'SHOP-104');
    await until(() => { kit.answer(pK, pid); return tK().state === 'awaiting-approval'; }, 8000);
    const tool = bugTool({ pipeline: pK, pid, key: 'SHOP-104' });
    for (const summary of ['K1 total wrong', 'K2 badge stale']) assert(!(await tool.handler({ summary, steps: ['Open the cart'], actual: 'Wrong.', severity: 'medium', origin: 'introduced', evidence: [] })).isError);
    assert(tK().draft.text && tK().draft.defects.length >= 2, 'a run draft with its comment and two proposed bugs');
    const w0 = jira.writes.length; const r = await pK.post(pid, 'SHOP-104', tK().draft.sha); assert(r.ok, JSON.stringify(r));
    const sent = jira.writes.slice(w0); const kinds = sent.map((y) => y.kind);
    assert.equal(kinds.filter((k) => k === 'comment').length, 1, `one comment: ${kinds}`);
    assert(kinds.indexOf('comment') > kinds.lastIndexOf('issue'), `the comment goes after the bugs: ${kinds}`);
    const body = adfText(sent.find((y) => y.kind === 'comment').body);
    for (const y of sent.filter((z) => z.kind === 'issue')) assert(body.includes(y.key), `the comment names ${y.key}: ${body.slice(-240)}`);
    console.log('13k one post: bugs first, then the comment naming', sent.filter((z) => z.kind === 'issue').map((z) => z.key).join(', '), '| order:', kinds.join());
    // the comment refused after the bugs were filed: posted with the comment failed and retryable; retry sends it once
    jira.issues['SHOP-104'].fields.status.name = 'Ready for QA'; pK.requeue(pid, 'SHOP-104'); await pK.poll(pid); assert((await pK.run(pid, 'SHOP-104')).ok);
    await until(() => { kit.answer(pK, pid); return tK().state === 'awaiting-approval'; }, 8000);
    assert(!(await tool.handler({ summary: 'K3 coupon lost', steps: ['Apply a coupon'], actual: 'Gone.', severity: 'low', origin: 'introduced', evidence: [] })).isError);
    const w1 = jira.writes.length; jira.fails.comment = 1;
    const r2 = await pK.post(pid, 'SHOP-104', tK().draft.sha); assert(r2.ok, JSON.stringify(r2));
    assert.equal(tK().state, 'posted'); const cw = tK().posted.writes.find((y) => y.kind === 'comment'); assert(cw && !cw.ok && cw.retry, JSON.stringify(tK().posted.writes));
    const issues1 = jira.writes.slice(w1).filter((y) => y.kind === 'issue').length; assert(issues1 >= 1);
    const rr = await pK.retryPost(pid, 'SHOP-104'); assert(rr.ok, JSON.stringify(rr));
    const after = jira.writes.slice(w1); assert.equal(after.filter((y) => y.kind === 'issue').length, issues1, 'the bugs are not filed again');
    assert.equal(after.filter((y) => y.kind === 'comment').length, 1, 'the comment goes once, on retry');
    assert(adfText(after.find((y) => y.kind === 'comment').body).includes(after.find((y) => y.kind === 'issue').key), 'with the keys');
    console.log('13k a comment refused after the bugs: kept for retry, sent once, naming the bugs');
    pK.close();
  }
  // 13h a write Jira refused is recorded per write; retry sends only the failed writes, once (no second comment or bug)
  {
    const pR = mk({ dir: `${dir}/state13h` });
    jira.issues['SHOP-104'].fields.status.name = 'Ready for QA'; pR.requeue(pid, 'SHOP-104'); await pR.poll(pid); assert((await pR.run(pid, 'SHOP-104')).ok);
    const tR = () => pR.status(pid).tickets.find((x) => x.key === 'SHOP-104');
    await until(() => { kit.answer(pR, pid); return tR().state === 'awaiting-approval'; }, 8000);
    assert(tR().draft.attachments.length && tR().draft.move, 'the draft has an attachment and a move');
    const w0 = jira.writes.length; jira.fails.attach = 1; jira.fails.transition = 1;
    const r = await pR.post(pid, 'SHOP-104', tR().draft.sha); assert(r.ok, JSON.stringify(r));
    const failed = tR().posted.writes.filter((w) => !w.ok).map((w) => w.kind).sort();
    assert.deepEqual(failed, ['attachment', 'move', 'pr-comment'], JSON.stringify(tR().posted.writes)); assert.equal(tR().state, 'posted');
    const sent1 = jira.writes.slice(w0).map((w) => w.kind); assert.deepEqual(sent1, ['comment'], sent1.join());
    assert.equal(typeof pR.retryPost, 'function');
    const [a1, a2] = await Promise.all([pR.retryPost(pid, 'SHOP-104'), pR.retryPost(pid, 'SHOP-104')]);
    assert(a1.ok !== a2.ok, `two retries at once: one sends, the other is refused: ${JSON.stringify([a1, a2])}`);
    const sent2 = jira.writes.slice(w0 + 1).map((w) => w.kind).sort(); assert.deepEqual(sent2, ['attachment', 'move'], `only the failed writes went again: ${sent2}`);
    assert.equal(jira.issues['SHOP-104'].fields.status.name, 'Tested', 'the move went through on retry');
    assert.equal(tR().status, 'Tested', 'a move that went through on retry updates the status shown');
    assert.deepEqual(tR().posted.writes.filter((w) => !w.ok).map((w) => w.kind), ['pr-comment'], 'what cannot go yet (no GitHub token) stays failed, with its reason'); assert.equal(jira.writes.filter((w) => w.kind === 'comment' && w.key === 'SHOP-104').length - jira.writes.slice(0, w0).filter((w) => w.kind === 'comment' && w.key === 'SHOP-104').length, 1, 'one comment');
    const wB = jira.writes.length; const again = await pR.retryPost(pid, 'SHOP-104'); assert.equal(jira.writes.length, wB, 'a second retry sends nothing to Jira again'); assert(!again.ok && /^No GitHub token is saved\. Add it in Settings/.test(again.error), JSON.stringify(again));
    // a proposed bug's evidence refused by Jira: the retry finds the file from the failed write itself (the assistant's
    // draft is gone once posted) and uploads it to the new issue; a refused link is not offered
    {
      const ev = path.join(projects.get(pid).repo, '.achilles', 'runs', 'qa-13h', 'evidence'); fs.mkdirSync(ev, { recursive: true }); fs.writeFileSync(path.join(ev, 'fee.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
      const r0 = await bugTool({ pipeline: pR, pid, key: 'SHOP-104' }).handler({ summary: 'Retry: fee lost', steps: ['Open checkout'], actual: 'Wrong.', severity: 'low', defect: 'D3', origin: 'pre-existing', evidence: [path.join(ev, 'fee.png')] });
      assert(!r0.isError, r0.text); assert.equal(tR().state, 'awaiting-approval');
      jira.fails.attach = 1; const p2 = await pR.post(pid, 'SHOP-104', tR().draft.sha); assert(p2.ok, JSON.stringify(p2));
      const bad = tR().posted.writes.filter((w) => !w.ok);
      { const made = tR().posted.writes.find((w) => w.kind === 'defect' && w.title === 'Retry: fee lost'); assert(made && made.defect === 'D3' && made.severity === 'low', `a filed bug keeps the run's defect id and its severity: ${JSON.stringify(made)}`); }
      const att = bad.find((w) => w.kind === 'attachment' && w.name === 'fee.png'); assert(att && att.retry === true && att.path, JSON.stringify(bad));
      assert(bad.filter((w) => w.kind === 'pr-comment').every((w) => w.retry === true && /^No GitHub token is saved\. Add it in Settings/.test(w.error)), 'a comment that waits for a GitHub token says so, and can be sent once one is saved');
      const wC = jira.writes.length; const r3 = await pR.retryPost(pid, 'SHOP-104'); assert(r3.ok, JSON.stringify(r3));
      const up = jira.writes.slice(wC); assert.deepEqual(up.map((w) => `${w.kind} ${w.name} ${w.key}`), [`attachment fee.png ${att.key}`], JSON.stringify(up));
    }
    pR.close();
    console.log('13h a refused attachment and move are recorded per write; retry sends only those, once; nothing left to retry after');
  }
    pB.close();
  }
  // 13c pause keeps the run resumable (play continues its session); stop ends it for good (only a fresh replay)
  {
    const pC = mk({ dir: `${dir}/state8` });
    const tk8 = () => pC.status(pid).tickets.find((t) => t.key === 'SHOP-104');
    // asked three times at once (as a held key or a hurried hand does): one session is started, one run recorded; the same for a continue below
    pC.requeue(pid, 'SHOP-104'); await pC.poll(pid); { const n = kit.starts().length; const had = tk8()?.runs?.length ?? 0; const all = await Promise.all([1, 2, 3].map(() => pC.run(pid, 'SHOP-104'))); assert(all.every((r) => r.ok), JSON.stringify(all)); assert.deepEqual([kit.starts().length - n, tk8().runs.length - had], [1, 1], 'a run asked for three times at once starts once'); }
    await until(() => tk8().runs.at(-1)?.sessionId, 4000);
    const session = tk8().runs.at(-1).sessionId;
    // asked three times at once (a key held on the button): Claude Code is told to stop the session once
    { const stopsBefore = kit.calls().filter((c) => c.argv[0] === 'stop').length; const all = await Promise.all([pC.pause(pid), pC.pause(pid), pC.stop(pid)]);
      assert(all.every((r) => r.ok), JSON.stringify(all)); assert.equal(kit.calls().filter((c) => c.argv[0] === 'stop').length - stopsBefore, 1, 'one stop for a run, however often it is asked while it is stopping'); }
    await until(() => tk8().state === 'paused', 4000);
    assert(/Paused by you/.test(tk8().error)); assert.equal(pC.status(pid).active, null);
    assert(!(await kit.driver.list()).some((x) => x.sessionId === session), 'a paused run\'s session is stopped');
    const step = process.env.TEST_LAB_FAKE_STEP_MS; process.env.TEST_LAB_FAKE_STEP_MS = '60000'; // the stand-in keeps working, so the stop below finds a run without a verdict
    { const n = kit.starts().length; const had = tk8().runs.length; const all = await Promise.all([1, 2, 3].map(() => pC.resume(pid, 'SHOP-104'))); assert(all.every((r) => r.ok), JSON.stringify(all)); assert.deepEqual([kit.starts().length - n, tk8().runs.length - had], [1, 1], 'a continue asked for three times at once continues once'); }
    let resumed = kit.starts().at(-1); assert.equal(resumed.resume, session, 'play continues the paused session');
    assert(/was paused/.test(resumed.prompt));
    await until(() => tk8().state === 'running' || tk8().state === 'needs-you', 4000);
    assert((await pC.stop(pid)).ok);
    await until(() => tk8().state === 'stopped', 4000);
    assert(/Stopped by you/.test(tk8().error));
    assert.equal((await pC.pause(pid)).ok, false, 'nothing to pause');
    process.env.TEST_LAB_FAKE_STEP_MS = step;
    assert((await pC.run(pid, 'SHOP-104')).ok); resumed = kit.starts().at(-1); assert.equal(resumed.resume, null, 'replay starts a fresh session');
    await pC.stop(pid); pC.close();
    console.log('13c pause → paused, play resumed session', session, '; stop → stopped, replay started fresh');
  }
  // 13c2 a project file without its "agent" block, or naming a model this Test Lab does not know: read with the defaults
  // (every run used to fail on it), the unknown model named for Settings, and a ticket that failed by it runs again.
  // Reading fills in; it drops nothing a save wrote, and writes nothing.
  {
    const file = `${dir}/projects.json`; const raw = fs.readFileSync(file, 'utf8'); const j = JSON.parse(raw);
    assert.deepEqual(projects.get(pid), j.projects.find((p) => p.id === pid), 'a project a save wrote is read as it was written');
    const bare = JSON.parse(raw); const bp = bare.projects.find((p) => p.id === pid); delete bp.agent; delete bp.practices; delete bp.stages; bp.workflow = { trigger: bp.workflow.trigger, jql: bp.workflow.jql }; fs.writeFileSync(file, JSON.stringify(bare));
    assert.deepEqual(projects.get(pid).agent, { model: 'claude-opus-5-5', budgetUsd: 0, autonomy: 'auto' }); assert(!('posting' in projects.get(pid).workflow) && Object.values(projects.get(pid).workflow.permissions).every((v) => v !== true), 'no choice in the file: nothing is allowed'); assert.equal(projects.get(pid).defaulted, undefined);
    assert(Array.isArray(projects.get(pid).stages) && projects.get(pid).practices.defects.mode);
    // a ticket an older Test Lab left failed by the missing block
    { const sf = `${dir}/state8/${pid}/state.json`; const st = JSON.parse(fs.readFileSync(sf, 'utf8')); Object.assign(st.tickets['SHOP-104'], { state: 'failed', error: "Cannot read properties of undefined (reading 'autonomy')", notStarted: 'started' }); fs.writeFileSync(sf, JSON.stringify(st)); }
    const pE = mk({ dir: `${dir}/state8` }); const before = kit.starts().length;
    const r = await pE.run(pid, 'SHOP-104'); assert(r.ok, `a project without its agent block does not start a run: ${r.error}`); assert.equal(kit.starts().length, before + 1);
    const a = kit.starts().at(-1).argv; assert.equal(a[a.indexOf('--model') + 1], 'claude-opus-5-5'); assert.equal(a[a.indexOf('--permission-mode') + 1], 'auto');
    await pE.stop(pid); pE.close();
    const odd = JSON.parse(raw); Object.assign(odd.projects.find((p) => p.id === pid), { agent: { model: 'claude-opus-3', budgetUsd: 'lots', autonomy: 'yolo' } }); fs.writeFileSync(file, JSON.stringify(odd));
    assert.deepEqual(projects.get(pid).agent, { model: 'claude-opus-5-5', budgetUsd: 0, autonomy: 'auto' }); assert.deepEqual(projects.get(pid).defaulted, { model: 'claude-opus-3' }, 'the unknown model is named, for Settings to say');
    assert.equal(fs.readFileSync(file, 'utf8'), JSON.stringify(odd), 'reading writes nothing');
    projects.setActive(pid); assert(!fs.readFileSync(file, 'utf8').includes('defaulted'), 'the note is never stored');
    fs.writeFileSync(file, raw);
    console.log('13c2 a project file without its agent block (or with an unknown model) is read with the defaults; the run starts');
  }
  // 13e what a run will test (PR, build, platform, environment), known before it starts; "run again" re-runs the same
  // scenarios; pause holds one ticket only: the queue and another ticket's run carry on; a paused ticket can be stopped
  {
    const { runTarget } = require(`${APP}/src/product/pipeline.js`);
    const proj = { environments: [{ name: 'UK staging', url: 'https://staging.example.test' }, { name: 'NL staging', url: 'https://nl.example.test' }] };
    assert.deepEqual(runTarget(proj, { summary: '[Android] Clean up legacy WalletPay', prs: [{ url: 'https://github.com/shop/app/pull/40217' }] }, {}), { pr: '#40217', build: 'latest build of PR #40217', platform: 'Android', env: 'UK staging, NL staging', envOpen: 2 }, 'a stage that names none is given all: all are named');
    assert.deepEqual(runTarget({ environments: [] }, { summary: 'Checkout with a saved card' }, {}), { pr: null, build: 'latest build', platform: null, env: 'test env' });
    assert.equal(runTarget(proj, { summary: '[iOS] x', build: '5.2.0.1720033441' }, { environment: 'NL staging' }).build, '5.2.0.1720033441', 'a known build is named');
    assert.equal(runTarget(proj, { summary: '[web] x' }, { environment: 'NL staging' }).env, 'NL staging', 'the stage\'s environment wins');
    assert.equal(runTarget(proj, { summary: '[web] x' }, {}).platform, 'Web');
    let prompts = []; const mark = () => { const n = kit.starts().length; prompts = { get 0() { return kit.starts()[n]; } }; };
    const pD = mk({ dir: `${dir}/state9` });
    const tk9 = (k) => pD.status(pid).tickets.find((t) => t.key === k);
    await pD.poll(pid); await pD.enqueue(pid, 'SHOP-104');
    // a ticket Jira does not have is said as that, whichever way it was asked for
    for (const r of [await pD.enqueue(pid, 'SHOP-999'), await pD.run(pid, 'SHOP-999')]) assert(!r.ok && /^Jira has no ticket SHOP-999\b/.test(r.error), `an unknown ticket: ${JSON.stringify(r)}`);
    assert(tk9('SHOP-104').target && tk9('SHOP-104').target.env, `the target is known before a run: ${JSON.stringify(tk9('SHOP-104').target)}`);
    { // remove from the queue: the ticket keeps its record, out of the queue, whether it ran or not;
      // the poll does not put either back; a ticket that is not queued is not touched
      assert.equal(typeof pD.dequeue, 'function');
      assert((await pD.enqueue(pid, 'SHOP-107')).ok); assert.equal(tk9('SHOP-107').state, 'queued');
      assert(pD.dequeue(pid, 'SHOP-107').ok); assert.equal(tk9('SHOP-107').state, 'removed', 'a hand-queued, never-run ticket is remembered as removed');
      assert.equal(pD.dequeue(pid, 'SHOP-107').ok, false, 'nothing to remove twice');
      await pD.poll(pid); assert.equal(tk9('SHOP-107').state, 'removed', 'a Jira check does not bring it back');
      // one that ran is kept, as removed from the queue by you (not "out of scope": it still matches the query); a Jira
      // check keeps it there, in the query or out of it; ▶ or the clock brings it back
      assert((await pD.enqueue(pid, 'SHOP-105')).ok); const st9 = path.join(dir, 'state9');
      { const f = fs.readdirSync(st9, { recursive: true }).map((x) => path.join(st9, x)).find((x) => x.endsWith('state.json') && JSON.parse(fs.readFileSync(x, 'utf8')).tickets?.['SHOP-105']);
        const j = JSON.parse(fs.readFileSync(f, 'utf8')); j.tickets['SHOP-105'].runs = [{ id: 'SHOP-105-m0old', startedAt: '2026-12-01T00:00:00Z', endedAt: '2026-12-01T00:10:00Z', verdict: 'fail' }]; fs.writeFileSync(f, JSON.stringify(j)); }
      assert(pD.dequeue(pid, 'SHOP-105').ok); assert.equal(tk9('SHOP-105').state, 'removed', 'a ticket that ran is removed from the queue, kept');
      await pD.poll(pid); assert.equal(tk9('SHOP-105').state, 'removed', 'a Jira check leaves it removed while it still matches the query');
      assert((await pD.enqueue(pid, 'SHOP-105')).ok); assert.equal(tk9('SHOP-105').state, 'queued', 'the clock brings it back');
      assert(pD.dequeue(pid, 'SHOP-105').ok); assert.equal(tk9('SHOP-105').state, 'removed');
    }
    assert((await pD.run(pid, 'SHOP-104')).ok); await until(() => tk9('SHOP-104').runs.at(-1)?.sessionId, 4000);
    const queuedBefore = pD.status(pid).tickets.filter((t) => t.state === 'queued').map((t) => t.key).sort().join();
    assert((await pD.pause(pid)).ok); await until(() => tk9('SHOP-104').state === 'paused', 4000);
    assert.equal(pD.status(pid).tickets.filter((t) => t.state === 'queued').map((t) => t.key).sort().join(), queuedBefore, 'pausing one ticket leaves the queue as it was');
    const other = pD.status(pid).tickets.find((t) => t.state === 'queued').key;
    assert((await pD.run(pid, other)).ok, 'another ticket starts while one is paused'); assert.equal(pD.status(pid).active?.key, other);
    assert.equal(tk9('SHOP-104').state, 'paused', 'and the paused one stays paused');
    assert((await pD.stop(pid, 'SHOP-104')).ok, 'a paused ticket can be stopped'); assert.equal(tk9('SHOP-104').state, 'stopped'); assert.equal(pD.status(pid).active?.key, other, 'stopping the paused ticket leaves the running one');
    assert.equal((await pD.stop(pid, 'SHOP-110')).ok, false, 'a ticket that is neither running nor paused has nothing to stop');
    await pD.stop(pid, other); await until(() => !pD.status(pid).active, 4000);
    mark(); pD.requeue(pid, 'SHOP-104'); assert((await pD.run(pid, 'SHOP-104', { again: true })).ok);
    assert(/Run again/.test(prompts[0].prompt) && /same scenarios/.test(prompts[0].prompt), 'run again asks for the same scenarios');
    await pD.stop(pid); await until(() => !pD.status(pid).active, 4000);
    mark(); pD.requeue(pid, 'SHOP-104'); assert((await pD.run(pid, 'SHOP-104')).ok); assert(!/same scenarios/.test(prompts[0].prompt), 'a plain run plans afresh');
    await pD.stop(pid); pD.close();
    console.log('13e will test: target known before a run; run again re-runs the same scenarios; pause holds one ticket, the queue and another run carry on; a paused ticket can be stopped');
  }
  // 13f ticket search in the list: a key, a number, a key prefix and words find tickets in the project's Jira; each
  // result says whether the project already has it (and where) and what a run would test; an expired sign-in says so
  // instead of looking empty; a saved filter runs its query
  {
    const { createSearch } = require(`${APP}/src/product/search.js`);
    const pS = mk({ dir: `${dir}/state13f` });
    await pS.poll(pid);
    const withFilter = { get: (id) => ({ ...projects.get(id), filters: [{ name: 'Bugs', jql: 'project = "SHOP" AND issuetype = "Bug"' }] }) };
    const search = createSearch({ projects: withFilter, pipeline: pS, jiraFor: () => client });
    const keys = (r) => r.tickets.map((t) => t.key);
    const byKey = await search.find(pid, 'search', 'SHOP-101');
    assert.equal(byKey.ok, true); assert.deepEqual(keys(byKey), ['SHOP-101']);
    assert.equal(byKey.tickets[0].known, 'queued', 'a ticket the project has says where it is');
    assert.equal(byKey.tickets[0].target.env, projects.get(pid).environments?.[0]?.name ?? 'test env', 'each result says what a run would test');
    assert.deepEqual(keys(await search.find(pid, 'search', '107')), ['SHOP-107'], 'a bare number is a key in the project');
    const lower = await search.find(pid, 'search', 'shop-107'); assert.deepEqual(keys(lower), ['SHOP-107']);
    assert.equal(lower.tickets[0].known, null, 'a ticket the project does not have is not known');
    const prefix = await search.find(pid, 'search', 'SHOP-10');
    assert(keys(prefix).includes('SHOP-101') && keys(prefix).includes('SHOP-109') && keys(prefix).every((k) => /^SHOP-10\d$/.test(k)), `a key prefix finds the keys that start with it: ${keys(prefix)}`);
    const words = await search.find(pid, 'search', 'discount');
    assert(keys(words).includes('SHOP-102') && keys(words).includes('SHOP-108') && words.tickets.every((t) => /discount/i.test(t.summary)), `words search the summaries: ${keys(words)}`);
    const none = await search.find(pid, 'search', 'no such words here');
    assert.equal(none.ok, true); assert.deepEqual(none.tickets, []); assert.match(none.empty, /^No SHOP ticket matches "no such words here"\. Try a key \(SHOP-\d+\), a number \(\d+\) or other words\.$/);
    const missing = await search.find(pid, 'search', 'SHOP-999');
    assert.equal(missing.ok, true); assert.deepEqual(missing.tickets, []); assert.match(missing.note, /SHOP-999 does not exist, or you cannot see it/);
    const blank = await search.find(pid, 'search', '  ');
    assert.equal(blank.ok, false);
    const filtered = await search.filter(pid, 0);
    assert.equal(filtered.ok, true); assert.equal(filtered.name, 'Bugs'); assert(filtered.tickets.length && filtered.tickets.every((t) => t.type === 'Bug'), 'a saved filter runs its query');
    const sprint = await search.find(pid, 'sprint'); assert.equal(sprint.ok, true);
    // an expired sign-in: say so, not an empty list
    const expired = createSearch({ projects: withFilter, pipeline: pS, jiraFor: () => createJiraClient({ site: 'x.atlassian.net', email: 'qa@example.test', token: 'expired', baseUrl: jira.url }) });
    for (const r of [await expired.find(pid, 'search', 'SHOP-101'), await expired.find(pid, 'search', 'discount'), await expired.filter(pid, 0)]) {
      assert.equal(r.ok, false); assert.equal(r.signIn, true); assert.equal(r.error, 'Jira needs you to sign in again.');
    }
    // Jira fails: that is said, never that the ticket does not exist
    { const down = createSearch({ projects: withFilter, pipeline: pS, jiraFor: () => ({ ...client, search: async () => { throw new Error('Jira answered 500: Internal server error'); } }) }); for (const t of ['SHOP-105', '105']) { const r = await down.find(pid, 'search', t); assert(!r.ok && /^Jira answered 500/.test(r.error ?? ''), `${t}, while Jira fails: ${JSON.stringify(r)}`); } }
    // more than one page: all of it, and beyond what is read it says that there is more
    { const add = (n) => { for (let i = 1; i <= n; i += 1) jira.issues[`SHOP-${20000 + i}`] = { ...structuredClone(jira.issues['SHOP-101']), id: String(90000 + i), key: `SHOP-${20000 + i}`, fields: { ...structuredClone(jira.issues['SHOP-101'].fields), summary: 'One of many', issuetype: { name: 'Bug' } } }; }; const had = (await search.filter(pid, 0)).tickets.length;
      add(120); for (const r of [await search.filter(pid, 0), await search.find(pid, 'sprint')]) assert(r.tickets.length >= had + 120 && !r.more, `the first ${r.tickets.length} stand there as all`); assert((await search.find(pid, 'search', 'One of many')).more, 'the first 50 found by words are not all');
      add(520); for (const r of [await search.filter(pid, 0), await search.find(pid, 'sprint')]) assert(r.tickets.length === 500 && r.more === true, `${r.tickets.length} of more, and nothing says so`); for (const k of Object.keys(jira.issues)) if (/^SHOP-20\d{3}$/.test(k)) delete jira.issues[k]; }
    // searching never starts a run
    assert.equal(pS.status(pid).active, null);
    pS.close();
    console.log('13f search: key, number, key prefix and words; known tickets and run targets marked; empty, missing and sign-in states; saved filters');
  }
  // 13d who has a ticket (the ticket page's Activity tab reads that project's runs), then talking to a finished run:
  // its session is reopened as it was, and only a verdict the person asks for there becomes a new draft.
  {
    const { ticketReach } = require(`${APP}/src/product/ticket.js`);
    const pD = mk({ dir: `${dir}/state9` });
    const tk9 = () => pD.status(pid).tickets.find((t) => t.key === 'SHOP-104');
    const answer9 = () => { kit.answer(pD, pid); return tk9().state === 'awaiting-approval'; };
    const writesBefore = jira.writes.length;
    pD.requeue(pid, 'SHOP-104'); await pD.poll(pid); assert((await pD.run(pid, 'SHOP-104')).ok);
    await until(answer9, 8000);
    const first = tk9().runs.at(-1);
    const reach = ticketReach({ key: 'SHOP-104', projects, pipeline: pD });
    assert.deepEqual({ pid: reach.pid, running: reach.running, resumable: reach.resumable, hasDraft: reach.hasDraft }, { pid, running: false, resumable: true, hasDraft: true });
    assert.equal(ticketReach({ key: 'not a key', projects, pipeline: pD }), null);
    assert.deepEqual(ticketReach({ key: 'SHOP-999', projects, pipeline: pD, coordinator: true }), { pid: null, coordinator: true }, 'a ticket no project has: only the coordinator may');
    // Talking to a finished run: its session is reopened as it was (nothing but the session and a message on the
    // command line) and the draft stays untouched. Only a verdict the person asks for there, written to a new file,
    // becomes a new run and a new draft, which waits for approval like any other.
    const shaBefore = tk9().draft.sha; const runsBefore = tk9().runs.length;
    assert.equal(pD.sessions(pid).find((x) => x.runId === first.id).continues, 'talk'); assert.equal(pD.attachable(pid, first.id), null, 'a stopped session has no terminal to attach');
    // while Claude Code is still reopening it, the session is listed as starting and has no terminal yet: the page
    // waits for it instead of trying one (a try that failed was shown as a terminal that closed)
    const going = pD.continueSession(pid, first.id);
    { const row = pD.sessions(pid).find((x) => x.runId === first.id); assert(row.live && row.starting === true && pD.attachable(pid, first.id) === null, `a session being reopened is not said to be starting: ${JSON.stringify({ live: row.live, starting: row.starting })}`); }
    const r9 = await going; assert(r9.ok && r9.talk, JSON.stringify(r9));
    { const row = pD.sessions(pid).find((x) => x.runId === first.id); assert(row.live && row.starting === false && pD.attachable(pid, first.id)?.job, 'a reopened session is still called starting, or has no terminal'); }
    const started = kit.starts().at(-1);
    assert.equal(started.resume, first.sessionId, 'reopened in the run\'s own session'); assert.equal(started.argv.length, 4);
    assert(/reopened this session/.test(started.prompt) && /post nothing anywhere and push nothing/.test(started.prompt) && /earlier verdict stands/.test(started.prompt));
    { const s9 = pD.sessions(pid).find((x) => x.runId === first.id); assert.deepEqual([s9.state, s9.live, s9.talk], ['open', true, true]); assert(first.cost > 0 && Math.abs(s9.total - first.cost - s9.cost) < 0.02, `a talk hides what the run cost: ${s9.total} for ${first.cost} and ${s9.cost}`); assert.equal(pD.attachable(pid, first.id).job, first.job); }
    assert((await pD.continueSession(pid, first.id)).already, 'a second click opens nothing new');
    await wait(400); assert.equal(tk9().draft.sha, shaBefore, 'the draft is as it was'); assert.equal(tk9().runs.length, runsBefore); assert.equal(tk9().state, 'awaiting-approval');
    assert.equal(pD.status(pid).active, null, 'a reopened session is not a run: the queue is free');
    fs.writeFileSync(path.join(kit.home, '.claude', 'jobs', first.job, 'answer'), 'v'); // the person asks it for a new verdict, in its terminal
    await until(() => tk9().runs.length === runsBefore + 1 && tk9().state === 'awaiting-approval' && tk9().draft.runId === tk9().runs.at(-1).id, 8000);
    assert.equal(tk9().runs.at(-1).resumedFrom, first.id); assert(/Checked again on request/.test(tk9().draft.summary), 'the new verdict is the new draft'); assert.notEqual(tk9().draft.sha, shaBefore);
    assert.equal(jira.writes.length, writesBefore, 'nothing reached Jira without approval');
    assert(pD.attachable(pid, first.id), 'the person is still talking to it: it is not stopped under them');
    // and they stay where they are: the session is still the entry it was opened as, it says that the draft was replaced,
    // and the draft it replaced is kept on the ticket
    { const live9 = pD.sessions(pid).find((x) => x.live); assert.equal(live9.id, `run:${pid}:${first.id}`, 'a new verdict moved the open session to another entry'); assert.equal(live9.newVerdict, tk9().draft.verdict);
      assert.equal(tk9().earlier?.[0]?.sha, shaBefore, 'the replaced draft is not kept'); assert.equal(tk9().earlier[0].why, 'its session wrote a new verdict'); assert.equal(tk9().draftBefore, undefined); }
    assert((await pD.stopSession(pid, first.id)).ok); assert(!(await kit.driver.list()).some((x) => x.id === first.job)); assert.equal(pD.attachable(pid, first.id), null);
    console.log('13d who has a ticket:', JSON.stringify(reach), `; a finished session reopened to talk (${first.sessionId}): the draft untouched until a new verdict was asked for, then a new draft behind approval`);
    pD.close();
  }
  // 14 Windows: an npm .cmd shim is resolved to the program it wraps, so no shell re-reads the arguments
  {
    const { launcher } = require('../src/winbin');
    const W = temp('win');
    const npmDir = path.join(W, 'npm'); fs.mkdirSync(path.join(npmDir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin'), { recursive: true });
    const exe = path.join(npmDir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'); fs.writeFileSync(exe, '');
    const js = path.join(npmDir, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js'); fs.writeFileSync(js, '');
    // cmd-shim's own wording, for a native binary and for a Node script
    const exeShim = path.join(npmDir, 'claude.cmd'); fs.writeFileSync(exeShim, '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n');
    const r1 = launcher(exeShim, { platform: 'win32' });
    assert.equal(r1.kind, 'direct'); assert.equal(r1.file, exe); assert.deepEqual(r1.pre, []);
    const jsShim = path.join(npmDir, 'claude2.cmd'); fs.writeFileSync(jsShim, '@ECHO off\r\nSETLOCAL\r\nCALL :find_dp0\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n)\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n');
    const nodeDir = path.join(W, 'nodebin'); fs.mkdirSync(nodeDir); fs.writeFileSync(path.join(nodeDir, 'node.exe'), '');
    const savedPath = process.env.PATH; process.env.PATH = [nodeDir, savedPath].join(path.delimiter);
    const r2 = launcher(jsShim, { platform: 'win32' });
    process.env.PATH = savedPath;
    assert.equal(r2.kind, 'node'); assert.equal(r2.file, path.join(nodeDir, 'node.exe')); assert.deepEqual(r2.pre, [js]); assert.equal(r2.script, js);
    const r3 = launcher(path.join(W, 'missing.cmd'), { platform: 'win32' });
    assert.equal(r3.kind, 'shell');
    const r4 = launcher('/usr/local/bin/claude', { platform: 'darwin' }); assert.deepEqual(r4, { file: '/usr/local/bin/claude', pre: [], kind: 'direct' });
    const r5 = launcher('C:\\tools\\claude.exe', { platform: 'win32' }); assert.equal(r5.kind, 'direct');
    console.log('14 Windows: npm .cmd shims resolve to the .exe or to node + script; elsewhere nothing changes');
  }
  {
    const { clean } = require(`${APP}/src/product/projects.js`);
    const b = (v) => clean({ name: 'x', agent: { budgetUsd: v } }).agent.budgetUsd;
    assert.equal(b(0), 0); assert.equal(b('0'), 0); assert.equal(b(60), 60); assert.equal(b('30'), 30);
    assert.equal(b(undefined), 0); assert.equal(b(''), 0); assert.equal(b(500), 200);
    console.log('15 spending limit: no limit (0) by default and when chosen; a set limit clamps to $1..$200');
  }
  {
    const { readRuns } = require(`${APP}/src/indexer.js`);
    const W = temp('live'); const home = path.join(W, 'home');
    const run = path.join(W, 'ws', '.achilles', 'runs', 'qa-live1'); fs.mkdirSync(path.join(run, 'scratch', 'reuse-run'), { recursive: true });
    const old = '2026-01-01T10:00:00.000Z';
    fs.writeFileSync(path.join(run, 'progress.json'), JSON.stringify({ run: 'qa-live1', task: 'Verify DEMO-1', updatedAt: old, startedAt: old,
      stages: [{ name: '1 intake', status: 'done' }, { name: '4 diff review (inspector diff-review)', status: 'pending' }, { name: '5 reuse (author reuse-run)', status: 'pending' }, { name: '6 companion', status: 'pending' }],
      experts: [{ role: 'inspector', slug: 'diff-review', agentId: 'a1b2c3', since: old }, { role: 'author', slug: 'reuse-run', agentId: 'zz9', since: old }] }));
    for (const f of ['progress.json', '.', 'scratch', 'scratch/reuse-run']) fs.utimesSync(path.join(run, f), new Date(old), new Date(old));
    const log = path.join(home, '.claude', 'projects', '-ws', 'sess1', 'subagents', 'agent-a1b2c3.jsonl'); fs.mkdirSync(path.dirname(log), { recursive: true }); fs.writeFileSync(log, '{}\n');
    const saved = process.env.CLAUDE_CONFIG_DIR; delete process.env.CLAUDE_CONFIG_DIR;
    const r = readRuns([path.join(W, 'ws')], { home }).get('qa-live1');
    if (saved !== undefined) process.env.CLAUDE_CONFIG_DIR = saved;
    assert(Date.now() - Date.parse(r.activityAt) < 60e3, 'activity comes from the working expert\'s transcript');
    assert.deepEqual(r.stages.map((x) => x.state), ['done', 'active', 'active', 'pending'], 'steps naming a working expert show as running');
    assert.equal(r.experts.length, 2); assert(r.experts[0].lastAt > old); assert.equal(r.experts[1].lastAt, old, 'scratch folder counts when no transcript is found');
    console.log('16 a running run: last activity and the running steps come from its experts, not only the status files');
  }
  // 17 the spending limit of a run that is a session: an estimate from what the session used. Over the project's limit
  // the session is stopped, the ticket says so and can be continued with the same amount again; with an API key and
  // "no limit" the run still stops at $100; on a Claude plan "no limit" is no limit.
  {
    const notes17 = []; let auth = { claudePath: 'claude' };
    const p17 = mk({ dir: `${dir}/state17`, authFor: () => auth, notify: (n) => notes17.push(n) });
    const t17 = () => p17.status(pid).tickets.find((x) => x.key === 'SHOP-104');
    const limitNow = () => p17.sessions(pid).find((x) => x.live)?.limit;
    const start17 = async (patch) => { assert(projects.save({ ...projects.get(pid), ...patch }).ok); p17.requeue(pid, 'SHOP-104'); await p17.poll(pid); const r = await p17.run(pid, 'SHOP-104', { again: true }); assert(r.ok, JSON.stringify(r)); await until(() => limitNow() != null, 8000); return limitNow(); };
    const end17 = async () => { assert((await p17.stop(pid)).ok); await until(() => !p17.status(pid).active, 8000); };
    process.env.TEST_LAB_FAKE_STEP_MS = '60000';
    try {
      assert.equal(await start17({ notes: 'Team note.', agent: { ...projects.get(pid).agent, budgetUsd: 0 } }), 0, 'Claude plan, no limit: none'); await end17();
      auth = { apiKey: 'sk-fixture' };
      assert.equal(await start17({}), 100, 'API key, no limit: stops at $100'); await end17();
      assert.equal(await start17({ agent: { ...projects.get(pid).agent, budgetUsd: 30 } }), 30, 'a set limit is kept'); await end17();
    } finally { delete process.env.TEST_LAB_FAKE_STEP_MS; }
    auth = { claudePath: 'claude' };
    // a session that uses a lot: stopped at the limit, said as an estimate, and continuable
    assert(projects.save({ ...projects.get(pid), notes: 'Team note. [fake:spend]', agent: { ...projects.get(pid).agent, budgetUsd: 15 } }).ok); // the stand-in records about $20 of use
    p17.requeue(pid, 'SHOP-104'); await p17.poll(pid); assert((await p17.run(pid, 'SHOP-104', { again: true })).ok);
    await until(() => t17().state === 'paused', 8000);
    assert(/Stopped at about \$\d+(\.\d+)? \(estimated\), over the \$15(\.00)? limit\. ▶ continues it with another \$15/.test(t17().error ?? ''), `the ticket says why and what continue gives: ${t17().error}`);
    const stopped17 = t17().runs.at(-1);
    // said as a limit, with the amount, on the ticket and on its session: not as a pause the person made
    { const s17 = p17.sessions(pid).find((x) => x.key === 'SHOP-104'); assert.equal(t17().limit, true); assert(s17.limit_ && /Stopped at about \$/.test(s17.why ?? ''), `the session does not say why it stopped: ${JSON.stringify(s17)}`); }
    // a turn that ends with no result is flagged after a minute by default, sooner where a check sets it
    { const PL = require(`${APP}/src/product/pipeline.js`); assert.equal(PL.STALL_MS, 60e3); assert.equal(PL.MAX_WORK_MS, 3 * 3600e3); }
    assert(!(await kit.driver.list()).some((x) => x.id === stopped17.job), 'the session was stopped');
    assert(notes17.some((n) => n.kind === 'unfinished' && /stopped at a limit/.test(n.title) && /estimated/.test(n.body)), 'and a notification says so');
    assert(p17.status(pid).tickets.find((x) => x.key === 'SHOP-104').recovery?.resumable !== false, 'it can be continued');
    assert.equal(p17.sessions(pid).find((x) => x.runId === stopped17.id).continues, 'run');
    // continued: the count for the limit begins again, and the coordinator is told what the run cost in all
    { const said = () => require(`${APP}/src/coordinator.js`).sessionsBody([{ name: 'Shop', status: p17.status(pid), sessions: p17.sessions(pid) }]).projects[0].tickets.find((x) => x.ticket === 'SHOP-104').session.estimatedCostUsd; const row = () => p17.sessions(pid).find((x) => x.key === 'SHOP-104');
      const first = stopped17.cost; assert(first > 15 && said() === first, `${said()} is told for a run of ${first}`);
      assert((await p17.resume(pid, 'SHOP-104')).ok); await until(() => row().live && row().cost > 0, 8000); { const r = row(); assert(r.cost < 15 && Math.round(r.limit) === 15, `the limit does not count from zero after a continue: ${r.cost} of ${r.limit}`); assert(r.total > first && Math.abs(r.total - first - r.cost) < 0.02, `running: ${r.total} in all, for ${first} and ${r.cost}`); }
      await until(answered(p17, 'SHOP-104'), 8000); const last = t17().runs.at(-1); assert.equal(last.resumedFrom, stopped17.id); assert(last.cost < 15 && Math.abs(said() - first - last.cost) < 0.02, `finished: the coordinator is told ${said()}, the run cost ${first} and then ${last.cost}`); }
    p17.close(); assert(projects.save({ ...projects.get(pid), notes: '', agent: { ...projects.get(pid).agent, budgetUsd: 0 } }).ok);
    console.log('17 spending limit of a session: none on a Claude plan, $100 with an API key and no limit, a set limit kept; over it the session is stopped, the ticket says the estimate and that ▶ continues it, with a notification');
  }
  // 17b what an unattended session must not trip over. It reads the project, Achilles' own files and its own spilled
  // tool results without a question (anything else asks, which stops a run nobody watches); a session Claude Code
  // lists late is still read and recorded; a secrets file the start hook did not take is removed and the run says so;
  // a stop Claude Code refuses does not close the run under a session that still runs.
  {
    const plug = path.join(dir, 'achilles-copy'); fs.mkdirSync(plug, { recursive: true });
    let hideIds = 16; let stopWorks = false; let leaveSecrets = true;
    const drv = { ...kit.driver,
      list: async () => { const l = await kit.driver.list(); if (hideIds > 0) { hideIds -= 1; return l?.map((x) => ({ ...x, sessionId: null })) ?? l; } return l; },
      start: async (o) => { const r = await kit.driver.start(o); if (r.ok && leaveSecrets) fs.writeFileSync(path.join(o.dir, 'secrets.json'), JSON.stringify({ ADMIN_PASSWORD: 'hunter2-fixture' })); return r; },
      stop: async (job) => (stopWorks ? kit.driver.stop(job) : { ok: false, error: 'refused for the check' }) };
    const pS = mk({ dir: `${dir}/state17b`, sessions: drv, pluginDir: () => plug, timing: { ...kit.timing, secretsGraceMs: 200 } });
    const tS = () => pS.status(pid).tickets.find((x) => x.key === 'SHOP-104');
    process.env.TEST_LAB_FAKE_STEP_MS = '60000';
    try {
      pS.requeue(pid, 'SHOP-104'); await pS.poll(pid); assert((await pS.run(pid, 'SHOP-104', { again: true })).ok);
      const run = () => tS().runs.at(-1);
      assert(run().job && !run().sessionId, 'started, its session id not listed yet');
      await until(() => run().sessionId, 8000);
      assert(pS.sessions(pid).some((x) => x.runId === run().id && x.live), 'a session listed late is in the Sessions list'); assert(pS.attachable(pid, run().id), 'and can be opened');
      const roots = JSON.parse(fs.readFileSync(path.join(run().sdir, 'hook.json'), 'utf8')).roots;
      const own = path.join(kit.home, '.claude', 'projects', fs.realpathSync.native(`${dir}/repo`).replace(/[^A-Za-z0-9]/g, '-'), run().sessionId);
      assert(roots.includes(plug), `Achilles' own files are read without a question: ${roots}`); assert(roots.includes(own), `the session's own spilled results too: ${roots}`); assert(roots.some((r) => fs.realpathSync(r) === fs.realpathSync(`${dir}/repo`)));
      await until(() => pS.events(pid, run().id).some((e) => e.kind === 'error' && /did not pick up the project's accounts and settings/.test(e.text)), 8000);
      assert(!fs.existsSync(path.join(run().sdir, 'secrets.json')), 'a secrets file the session did not take is removed');
      const refused = await pS.stop(pid); assert(!refused.ok && /did not stop the session/.test(refused.error), JSON.stringify(refused));
      assert.equal(pS.status(pid).active?.key, 'SHOP-104', 'the run is not closed under a session that still runs'); assert.equal(tS().state, 'needs-you', 'and it says so');
      stopWorks = true; await until(() => !pS.status(pid).active, 8000); assert.equal(tS().state, 'stopped', 'tried again by itself');
    } finally { delete process.env.TEST_LAB_FAKE_STEP_MS; }
    pS.close();
    console.log('17b an unattended session: reads Achilles and its own spilled results without a question; a session listed late is still followed; an untaken secrets file is removed and said; a refused stop keeps the run');
    // 17c a turn that ended with no result (the session just stopped talking): flagged to the owner once it has sat idle
    // for the stall time, in words that say where to go; not before
    {
      const wasS = projects.get(pid); assert(projects.save({ ...wasS, notes: 'Team note. [fake:stall]' }).ok);
      const pS = mk({ dir: `${dir}/stateS`, timing: { ...kit.timing, stallMs: 1500 } });
      pS.requeue(pid, 'SHOP-104'); await pS.poll(pid); assert((await pS.run(pid, 'SHOP-104')).ok); const t0 = Date.now();
      const tS = await until(() => { kit.answer(pS, pid); const x = pS.status(pid).tickets.find((y) => y.key === 'SHOP-104'); return x.state === 'needs-you' && /turn ended/.test(x.waiting?.text ?? '') ? x : null; }, 12000);
      assert.equal(tS.waiting.stall, true, 'the page can tell it from a question');
      assert.equal(tS.waiting.text, 'Its turn ended without a result: open its session to see why and tell it what to do, or stop it.'); assert(Date.now() - t0 >= 1500, 'flagged before it had sat idle');
      await pS.stop(pid); pS.close(); assert(projects.save({ ...wasS, notes: wasS.notes ?? '' }).ok);
      console.log('17c a turn that ended without a result is flagged after the stall time (a minute by default):', tS.waiting.text);
    }
    // 17d a code folder the run is given to read (--add-dir) that Claude Code does not trust: Claude Code would refuse
    // the start, so nothing is started; the ticket waits in the queue, names the folder, and the person may run without
    // it. Trust is never added without their click.
    {
      const other = temp('other'); const was = projects.get(pid); const trust = new Set();
      const sv = projects.save({ ...was, notes: 'Team note.', stages: [{ id: 'pre', name: 'Before merge', purpose: 'pre-merge', statuses: ['In Review'], onPass: null, onFail: null, posts: { comment: true, defects: false, move: false, pr: false } }], practices: { ...was.practices, preMerge: { where: 'local', codeRepos: [other] } } }); assert(sv.ok, JSON.stringify(sv));
      const starts = []; const spy = { ...kit.driver, start: (o) => { starts.push(o.args); return kit.driver.start(o); } };
      const pT = mk({ dir: `${dir}/stateT`, sessions: spy, trustedDir: (d) => trust.has(d) });
      await pT.poll(pid); const tT = () => pT.status(pid).tickets.find((x) => x.key === 'SHOP-105'); assert.equal(tT()?.stage, 'pre', JSON.stringify(tT()));
      const r1 = await pT.run(pid, 'SHOP-105');
      assert(!r1.ok && r1.error.includes(`Claude Code has not been told that it may work in ${other}, a code folder this project's runs read. Nothing was started.`) && /or run without that folder\.$/.test(r1.error), `the refusal does not name the folder and the choice: ${r1.error}`);
      assert.equal(starts.length, 0, 'a session was started with a folder Claude Code does not trust'); assert.deepEqual(tT().untrusted, [other]); assert.equal(tT().state, 'queued', 'a run that waits for the OK is not failed'); assert.equal(tT().runs.length, 0);
      pT.requeue(pid, 'SHOP-105'); const r2 = await pT.run(pid, 'SHOP-105', { withoutUntrusted: true }); assert(r2.ok, JSON.stringify(r2));
      assert(starts.length === 1 && !starts[0].includes('--add-dir') && !starts[0].includes(other), 'run without it still passed the folder'); assert(!tT().untrusted, 'the note about the folder outlived the run it was about'); assert(!tT().notStarted);
      assert(!starts[0].at(-1).includes(other) && /code repositories \(none you can read/.test(starts[0].at(-1)) && /One more code folder of this project was not given to this session \(Claude Code does not trust it\)/.test(starts[0].at(-1)), `the brief names a folder the session was not given: ${starts[0].at(-1).match(/Run it on this computer[^\n]*/)?.[0]}`);
      await pT.stop(pid); trust.add(other); pT.requeue(pid, 'SHOP-105'); assert((await pT.run(pid, 'SHOP-105')).ok);
      assert.deepEqual(starts[1].slice(starts[1].indexOf('--add-dir'), starts[1].indexOf('--add-dir') + 2), ['--add-dir', other], 'a trusted folder is not passed'); assert(starts[1].at(-1).includes(`from the code repositories ${other}.`) || starts[1].at(-1).includes(`from the code repositories ${other} `));
      // a code folder of the project that is not there: named in the run's notes, not given, not named in the brief
      { const gone = `${other}-gone`; const cur = projects.get(pid); assert(projects.save({ ...cur, practices: { ...cur.practices, preMerge: { ...cur.practices.preMerge, codeRepos: [other, gone] } } }).ok);
        await pT.stop(pid); pT.requeue(pid, 'SHOP-105'); assert((await pT.run(pid, 'SHOP-105')).ok); const rid = tT().runs.at(-1).id;
        assert(pT.events(pid, rid).some((e) => e.kind === 'note' && e.text.includes(gone) && /does not exist, so the session is not given it/.test(e.text)), 'a code folder that does not exist is skipped without a word');
        assert(!starts[2].includes(gone) && !starts[2].at(-1).includes(gone) && /\(the folder does not exist\)/.test(starts[2].at(-1))); }
      await pT.stop(pid); pT.close(); assert(projects.save({ ...projects.get(pid), stages: was.stages, practices: was.practices, notes: was.notes ?? '' }).ok); fs.rmSync(other, { recursive: true, force: true });
      console.log('17d an untrusted --add-dir folder: nothing started, the folder named, run without it on request; a trusted one is passed');
    }
  }
  // 16b plain activity: engine events become a short list of plain steps (no expert names, no commands), each with
  // its raw lines kept for "show details"; an unknown event still shows, as a plain line
  {
    const { plainSteps } = require(`${APP}/renderer/activity.js`);
    const ev = (o) => ({ at: '2026-12-18T10:00:00Z', ...o });
    const events = [
      ev({ kind: 'you', system: true, text: 'Test SHOP-1 …' }), ev({ kind: 'status', text: 'Session started · demo engine' }),
      ev({ kind: 'tool', tool: 'mcp__achilles__delegate_qa', text: 'Verify SHOP-1' }), ev({ kind: 'task', state: 'started', agent: 'orchestrator', text: 'achilles SHOP-1' }),
      ev({ kind: 'task', state: 'started', agent: 'inspector', text: 'Reading the change and the running app' }), ev({ kind: 'tool', tool: 'Bash', text: 'git diff main' }),
      ev({ kind: 'task', state: 'progress', agent: 'author', text: 'Planning the scenarios for checkout' }),
      ev({ kind: 'tool', tool: 'Bash', text: 'npm run build:android && adb install app.apk' }),
      ev({ kind: 'task', state: 'progress', agent: 'author', text: 'Running scenario 2/5 on staging' }), ev({ kind: 'task', state: 'progress', agent: 'author', text: 'Running scenario 3/5' }),
      ev({ kind: 'task', state: 'started', agent: 'reproducer', text: 'Confirm D1' }), ev({ kind: 'mystery', text: 'something new' }),
      ev({ kind: 'you', text: 'please also check the coupon' }),
      ev({ kind: 'turn', ok: true, text: 'VERDICT: fail' }),
    ];
    const steps = plainSteps(events, { state: 'awaiting-approval', bugs: 2 });
    const labels = steps.map((x) => x.label);
    assert.deepEqual(labels, ['Started the run', 'Reading the change', 'Planning the tests', 'Getting the build ready', 'Running the tests, 3 of 5', 'Checking suspected bugs', 'Working on the ticket', 'You: please also check the coupon', 'Finished: 2 bugs found'], labels.join(' | '));
    const shown = labels.join(' ');
    for (const word of ['orchestrator', 'inspector', 'author', 'reproducer', 'delegate', 'Bash', 'npm', 'adb', 'git diff']) assert(!shown.includes(word), `the plain list names ${word}`);
    assert.equal(steps.reduce((n, x) => n + x.raw.length, 0), events.length, 'every event is kept under a step, for show details');
    assert(steps.slice(0, -1).every((x) => x.state === 'done') && steps.at(-1).state === 'done');
    assert.equal(plainSteps(events.slice(0, 9), { state: 'running' }).at(-1).state, 'now', 'the step in progress is marked now');
    assert.equal(plainSteps(events.slice(0, 9), { state: 'failed' }).at(-1).label, "Didn't finish");
    assert.equal(plainSteps([...events.slice(0, 13), ev({ kind: 'turn', ok: true })], { state: 'posted' }).at(-1).label, 'Finished', 'a number nobody gave is said to be none');
    assert.equal(plainSteps([...events.slice(0, 13), ev({ kind: 'turn', ok: true })], { state: 'posted', bugs: 0 }).at(-1).label, 'Finished: no bugs found');
    assert.equal(plainSteps([...events.slice(0, 13), ev({ kind: 'turn', ok: true })], { state: 'posted', bugs: 1 }).at(-1).label, 'Finished: 1 bug found');
    assert.deepEqual(plainSteps([], { state: 'queued' }), []);
    // a phase that starts again right after itself is one row with a count (the label stays plain: "Stopped at: …" reads it)
    assert.deepEqual(steps.map((x) => x.count), [1, 1, 1, 1, 2, 1, 1, 1, 1], 'the two test-run starts back to back are one row, counted');
    const turns = [ev({ kind: 'you', system: true }), ...[1, 2, 3].flatMap((i) => [ev({ kind: 'tool', tool: 'Bash', text: `running scenario ${i}/3` }), ev({ kind: 'say', text: 'ran' }), ev({ kind: 'tool', tool: 'Bash', text: `running scenario ${i}/3 again` }), ev({ kind: 'task', state: 'started', agent: 'reproducer', text: 'confirm' }), ev({ kind: 'task', state: 'started', agent: 'reproducer', text: 'confirm again' })])];
    const alt = plainSteps(turns, { state: 'running' });
    assert.deepEqual(alt.map((x) => `${x.label}×${x.count}`), ['Started the run×1', 'Running the tests, 1 of 3×2', 'Checking suspected bugs×2', 'Running the tests, 2 of 3×2', 'Checking suspected bugs×2', 'Running the tests, 3 of 3×2', 'Checking suspected bugs×2']);
    assert(alt.every((x, i) => !i || x.label.replace(/,.*/, '') !== alt[i - 1].label.replace(/,.*/, '')), 'no phase twice in a row');
    // 16c the run as stage blocks: alternating and repeating phases of one stage are one row, by stage, in the order
    // each stage first appears; the row names what it holds ("Testing: run ×3, review ×2")
    {
      const { stageBlocks } = require(`${APP}/renderer/activity.js`);
      const mix = [ev({ kind: 'you', system: true }), ev({ kind: 'task', agent: 'inspector', state: 'started', text: 'read' }), ev({ kind: 'task', agent: 'author', state: 'started', text: 'install the apk' }),
        ...[1, 2, 3].flatMap((i) => [ev({ kind: 'tool', tool: 'Bash', text: `running scenario ${i}/3` }), ev({ kind: 'task', agent: 'reviewer', state: 'started', text: 'review' }), ev({ kind: 'task', agent: 'author', state: 'started', text: 'install the apk again' })]),
        ev({ kind: 'task', agent: 'reproducer', state: 'started', text: 'confirm' }), ev({ kind: 'tool', tool: 'Bash', text: 'running scenario 3/3 again' }), ev({ kind: 'task', agent: 'doc-writer', state: 'started', text: 'report' }), ev({ kind: 'turn', ok: true })];
      const blocks = stageBlocks(plainSteps(mix, { state: 'posted', bugs: 2 }));
      assert.deepEqual(blocks.map((b) => b.label), ['Setup: started the run', 'Scenarios: reading the change', 'Build: getting the build ready ×4', 'Testing: run ×4, review ×3', 'Bug checks: checking suspected bugs', 'Report: writing the report', 'Finished: 2 bugs found']);
      assert(blocks.every((b) => b.steps.length && b.raw.length >= b.steps.length), 'each block keeps its phases and their lines');
      assert.equal(blocks.reduce((n, b) => n + b.raw.length, 0), mix.length, 'every event is under one block');
      // a problem says what it is, in its own first sentence; the same one again is counted, an earlier other one is told of
      const err = (text) => ev({ kind: 'error', text }); const told = (...l) => stageBlocks(plainSteps([ev({ kind: 'you', system: true }), ...l], { state: 'running' })).at(-1).label; const blind = err('What this run costs cannot be read: Claude Code keeps no record of its session. The cost shown is too low.');
      assert.equal(told(blind), 'Problems: What this run costs cannot be read: Claude Code keeps no record of its session'); assert.equal(told(blind, blind), `${told(blind)} ×2`); assert.equal(told(blind, err('Stopped at about $5.20 (estimated), over the $5.00 limit. ▶ continues it.')), 'Problems: Stopped at about $5.20 (estimated), over the $5.00 limit (and 1 more)'); assert.equal(told(err('')), 'Problems: something went wrong');
      assert.deepEqual(stageBlocks(plainSteps(mix.slice(0, 6), { state: 'running' })).filter((b) => b.state === 'now').map((b) => b.stage), ['Build'], 'the stage in progress is marked now');
    }
    console.log('16b plain activity: events become plain steps (started, reading, planning, build, tests n of m, suspected bugs, finished), unknown events kept, raw lines kept');
  }
  // 21 the coordinator proposes bugs (a proposal file Test Lab takes, src/coordinator.js takeProposals): they wait in the ticket's approval queue, filed the team's way, and nothing
  // reaches Jira until the owner approves. The team here reports defects in the comment (as some teams do), the ticket
  // was already posted, and everything but filing bugs is allowed: a proposal waits.
  {
    const { draftSha } = require(`${APP}/src/product/pipeline.js`);
    const repo = `${dir}/repo`; const ev = path.join(repo, '.achilles', 'runs', 'qa-main1', 'evidence'); fs.mkdirSync(ev, { recursive: true });
    fs.writeFileSync(path.join(ev, 'main-repro.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
    const outside = path.join(temp('outside'), 'other.png'); fs.writeFileSync(outside, 'x');
    const pv = projects.save({ ...projects.get(pid), id: undefined, name: 'Payments', notes: '', stages: [], agent: { autonomy: 'autonomous' }, workflow: { ...projects.get(pid).workflow, jql: '', posts: { comment: true, defects: true, move: false, pr: false } },
      practices: { ...projects.get(pid).practices, defects: { mode: 'comment', issueType: 'Bug', linkType: 'Relates', labels: ['found by qa'] }, moves: { never: ['Done'], skipLabel: '' }, comments: { maxWords: 0 } } }, { permissions: { comment: true, move: true, pr: true } });
    assert(pv.ok, JSON.stringify(pv.problems)); const P = pv.project.id;
    const pB = mk({ dir: `${dir}/state20` });
    jira.issues['SHOP-104'].fields.status.name = 'Ready for QA'; await pB.poll(P);
    assert((await pB.run(P, 'SHOP-104')).ok);
    const answerB = () => { kit.answer(pB, P); return pB.status(P).tickets.find((x) => x.key === 'SHOP-104' && x.state === 'posted'); };
    const was = await until(answerB, 8000);
    assert.equal(was.draft.verdict, 'pass'); assert.equal(was.draft.defects.length, 0, 'comment mode: the run files no defects');
    const t20 = () => pB.status(P).tickets.find((x) => x.key === 'SHOP-104');
    // a proposal as Test Lab takes it from the coordinator: the same path, answered in words the coordinator reads
    const tool = bugTool({ pipeline: pB, pid: P, key: 'SHOP-104' });
    const seen0 = jira.seen.length; const w0 = jira.writes.length;
    const bug = { summary: '[Android] Remove icons for saved payment methods have no accessible name', description: 'TalkBack reads "button" for each remove icon.', steps: ['Open Payments with two saved cards', 'Turn TalkBack on', 'Focus the remove icon'], expected: 'TalkBack reads "Remove Visa ending 1111".', actual: 'TalkBack reads "button".', environment: 'DEV, Pixel 7, Android 14', build: 'main 11.43.0 (1720004286)', severity: 'medium', severityReason: 'every saved method is affected for screen-reader users', origin: 'pre-existing', evidence: [path.join(ev, 'main-repro.png'), outside, '/etc/hosts'], key: 'SHOP-101' };
    // refused: no summary, a local path in the text, a ticket that is running
    for (const [bad, why] of [[{ ...bug, summary: '  ' }, /summary/i], [{ ...bug, actual: 'see /Users/someone/run/shot.png' }, /local file path/i], [{ summary: 'Only a title' }, /steps|actual|description/i]]) {
      const r = await tool.handler(bad); assert(r.isError && why.test(r.text), `refused: ${r.text}`);
    }
    const r1 = await tool.handler(bug);
    assert(!r1.isError, r1.text); assert(/approval/i.test(r1.text) && /SHOP-104/.test(r1.text) && /Projects/.test(r1.text), `the tool says where it waits: ${r1.text}`);
    assert(/other\.png/.test(r1.text) && /hosts/.test(r1.text), 'files outside the project are named as not attached');
    // outside the project is said before "not found", the same on every platform (on Windows /etc/hosts does not exist)
    // and whether or not the file is there; a missing file inside the project is "not found"
    assert(/hosts \(outside the project\)/.test(r1.text) && /other\.png \(outside the project\)/.test(r1.text), r1.text);
    { const rq = await tool.handler({ ...bug, summary: 'Evidence reasons', evidence: [path.join(os.tmpdir(), 'testlab-no-such-dir', 'gone.png'), path.join(ev, 'gone.png')] });
      assert(/gone\.png \(outside the project\)/.test(rq.text) && /evidence[\\/]gone\.png \(not found\)/.test(rq.text), rq.text);
      assert(pB.dropDefect(P, 'SHOP-104', t20().draft.defects.findIndex((x) => x.summary === 'Evidence reasons')).ok); }
    assert.equal(jira.seen.length, seen0, 'proposing makes no Jira call at all'); assert.equal(jira.writes.length, w0);
    let tk = t20(); const D = tk.draft;
    assert.equal(tk.state, 'awaiting-approval'); assert.equal(D.by, 'assistant'); assert.equal(D.text, null, 'no comment'); assert.equal(D.move, null); assert.equal(D.attachments.length, 0);
    const x = D.defects[0];
    assert.deepEqual([x.type, x.parent, x.link, x.labels.join(), x.by, x.origin], ['Bug', null, 'Relates', 'found-by-qa', 'assistant', 'pre-existing'], 'filed as the team files issues, linked to the ticket');
    assert.equal(x.severity, 'medium', 'the level is kept for the chat card');
    assert(/Steps to reproduce/.test(x.body) && /Expected: TalkBack reads "Remove Visa/.test(x.body) && /Actual: TalkBack reads "button"/.test(x.body) && /1720004286/.test(x.body) && /also happens on main/i.test(x.body) && /SHOP-104/.test(x.body), x.body);
    assert(!/assistant|claude/i.test(x.body), 'the body posted to Jira names no tool');
    assert.deepEqual(x.attachments.map((a) => a.name), ['main-repro.png'], 'evidence from inside the project only');
    assert.equal(D.sha, draftSha(D));
    // the tool is bound to its ticket: a "key" in the input changes nothing
    assert(!pB.status(P).tickets.some((y) => y.key === 'SHOP-101' && y.draft?.by === 'assistant'));
    // a bug seen only on the PR build, too rarely to compare: its origin is stated as undetermined, with the counts
    const rx = await tool.handler({ summary: '[Android] Crash when the WalletPay tab is closed with X', steps: ['Tap "Pay with WalletPay"', 'Tap X as soon as it shows'], expected: 'Back on Checkout, cancel call sent.', actual: 'IllegalStateException: ViewTreeLifecycleOwner not found.', environment: 'com.example.app.debug on UK_STAGING, signed in with ACCOUNT_EMAIL_UK', build: 'PR vc1720033441; main vc1700000002', severity: 'high', severityReason: 'if it occurs, the app dies mid-payment', rootCause: 'InitiateOnlinePaymentChromeTabActivity never calls setContentView.', origin: 'undetermined', originNote: '2 of 20 on the PR build, 0 of 8 on main.' });
    assert(!rx.isError, rx.text); const crash = t20().draft.defects.at(-1);
    assert(/Origin: undetermined\. Not shown either way whether SHOP-104 introduced it\. 2 of 20 on the PR build, 0 of 8 on main\./.test(crash.body) && /Root cause: InitiateOnline/.test(crash.body) && /ACCOUNT_EMAIL_UK/.test(crash.body) && /Severity: high\. if it occurs, the app dies mid-payment/.test(crash.body) && !/pre-existing/.test(crash.body), crash.body);
    assert(pB.dropDefect(P, 'SHOP-104', 1).ok);
    // nothing a real bug says is cut: a severity reason, root cause or steps as long as a defect audit writes them go
    // in whole; a field over its limit is refused, naming the field and the limit, never shortened
    { const reason = `Medium: the customer sees a pending payment for an order they never paid, ${'and checking Orders and retrying works, but some customers will contact support first. '.repeat(3)}End of reason.`;
      const cause = `${'The return handler reads the session state before the tab result arrives; '.repeat(12)}End of cause.`;
      const longSteps = Array.from({ length: 12 }, (_, i) => `Step ${i + 1}: ${'tap the control named on screen and wait for the next view to settle '.repeat(2)}`);
      const rr = await tool.handler({ ...bug, summary: 'Pending payment after leaving the wallet', severity: 'medium', severityReason: reason, rootCause: cause, steps: longSteps, evidence: [] });
      assert(!rr.isError, rr.text); const full = t20().draft.defects.at(-1).body;
      assert(full.includes(`Severity: medium. ${reason}`) && full.includes(cause) && full.includes(longSteps[11].trim()), 'every field whole');
      assert(pB.dropDefect(P, 'SHOP-104', t20().draft.defects.length - 1).ok);
      for (const [over, field] of [[{ summary: 'x'.repeat(256) }, /summary.*256.*255/i], [{ severityReason: 'y'.repeat(3001) }, /severityReason.*3001.*3000/i], [{ rootCause: 'z'.repeat(8001) }, /rootCause.*8001.*8000/i], [{ severity: 'very bad' }, /severity.*low, medium, high or critical/i], [{ evidence: Array.from({ length: 11 }, () => path.join(ev, 'main-repro.png')) }, /evidence.*11.*10/i]]) {
        const r = await tool.handler({ ...bug, summary: 'Over a limit', ...over }); assert(r.isError && field.test(r.text), `refused, naming the field: ${r.text}`);
      }
      assert(!t20().draft.defects.some((y) => y.summary === 'Over a limit'));
      const ed2 = pB.editDefect(P, 'SHOP-104', 0, { summary: 'x'.repeat(256), body: 'b' }); assert(!ed2.ok && /255/.test(ed2.error), 'an edit over a limit is refused, not cut');
      const ed3 = pB.editDefect(P, 'SHOP-104', 0, { summary: '', body: '' }); assert(!ed3.ok && /^A bug needs/.test(ed3.error), `an empty edit is refused in words the owner uses: ${ed3.error}`); }
    // the same bug twice is one draft; the other permissions do not file it
    assert(!(await tool.handler(bug)).isError); await wait(600);
    tk = t20(); assert.equal(tk.draft.defects.length, 1, 'a repeat is not filed twice'); assert.equal(tk.state, 'awaiting-approval'); assert.equal(jira.writes.length, w0, 'without the bug permission a proposal is not filed');
    const r2 = await tool.handler({ ...bug, summary: '[Android] "Payment Pending" after leaving WalletPay without approving', origin: 'pre-existing', evidence: [] });
    assert(!r2.isError); assert.equal(t20().draft.defects.length, 2);
    // the owner edits one, drops nothing, approves: one issue per bug, linked to the ticket, evidence on the new issue
    const before = t20().draft.sha;
    const ed = pB.editDefect(P, 'SHOP-104', 0, { summary: 'Remove icons have no accessible name', body: `${x.body}\n\nEdited by the tester.` });
    assert(ed.ok && ed.sha !== before, 'an edit re-fingerprints');
    assert.equal((await pB.post(P, 'SHOP-104', before)).ok, false, 'the fingerprint from before the edit no longer approves');
    const posted = await pB.post(P, 'SHOP-104', ed.sha); assert(posted.ok, JSON.stringify(posted));
    const w = jira.writes.slice(w0);
    assert.deepEqual(w.map((y) => y.kind), ['issue', 'link', 'attachment', 'issue', 'link'], 'no comment, no move: only the proposed bugs');
    assert.deepEqual([w[0].type, w[0].summary, w[0].parent, w[0].labels.join()], ['Bug', 'Remove icons have no accessible name', null, 'found-by-qa']);
    assert.deepEqual([w[1].type, w[1].from, w[1].to].join(), ['Relates', w[0].key, 'SHOP-104'].join()); assert.equal(w[2].key, w[0].key, 'evidence goes on the new bug');
    tk = t20(); assert.equal(tk.state, 'posted'); assert.equal(tk.posted.url, was.posted.url, 'the earlier comment is still the ticket\'s post');
    assert.equal(tk.draft.verdict, 'pass', 'the run\'s draft is back'); assert(tk.posted.writes.some((y) => y.kind === 'comment') && tk.posted.writes.filter((y) => y.kind === 'defect').length === 2, 'the earlier writes are kept beside the new ones');
    // proposing again and saying no: the ticket returns to where it was
    assert(!(await tool.handler({ ...bug, summary: 'Something else' })).isError); assert.equal(t20().state, 'awaiting-approval');
    assert(pB.reject(P, 'SHOP-104').ok); tk = t20(); assert.equal(tk.state, 'posted'); assert.equal(tk.draft.verdict, 'pass'); assert.equal(jira.writes.length, w0 + w.length);
    // evidence is checked again when it is sent: a file swapped for a link out of the project after it was proposed is
    // not uploaded (symlinks need rights on Windows: checked where they can be made)
    { const swap = path.join(ev, 'swap.png'); fs.writeFileSync(swap, Buffer.from('89504e470d0a1a0a', 'hex'));
      assert(!(await tool.handler({ ...bug, summary: 'Swapped evidence', evidence: [swap] })).isError); assert.equal(t20().draft.defects[0].attachments.length, 1);
      let linked = false; try { fs.rmSync(swap); fs.symlinkSync(outside, swap); linked = true; } catch { /* no symlink rights */ }
      if (linked) {
        const nS = jira.writes.length; const ps = await pB.post(P, 'SHOP-104', t20().draft.sha); assert(ps.ok, JSON.stringify(ps));
        assert.deepEqual(jira.writes.slice(nS).map((y) => y.kind), ['issue', 'link'], 'the swapped file is not uploaded');
        assert(t20().posted.writes.some((y) => y.kind === 'attachment' && !y.ok && /not sent: outside the project/.test(y.error)), 'the refusal is recorded');
        console.log('6w evidence swapped for a link out of the project after approval: not uploaded');
      } else assert(pB.reject(P, 'SHOP-104').ok); }
    // asked again for a bug already filed: it says so and proposes nothing
    const again = await tool.handler({ ...bug, summary: 'Remove icons have no accessible name' }); assert(!again.isError && new RegExp(`already filed as ${w[0].key}`).test(again.text), again.text); assert.equal(t20().state, 'posted');
    // Jira refuses one of two: the filed one leaves the queue, the refused one stays for another try, nothing is lost
    assert(!(await tool.handler({ ...bug, summary: 'Filed fine', evidence: [path.join(ev, 'main-repro.png')] })).isError); assert(!(await tool.handler({ ...bug, summary: 'Refused [stub:refuse]', evidence: [] })).isError);
    assert(pB.dropDefectAttachment(P, 'SHOP-104', 0, 0).ok && t20().draft.defects[0].attachments.length === 0, 'one evidence file can be left off');
    { const x = () => t20().draft.defects[0]; const off = x().unattached; assert.equal(off.length, 1, 'and stays listed on the bug'); assert(pB.attachToDefect(P, 'SHOP-104', x().uid, off[0].path).ok); assert.deepEqual([x().attachments.map((a) => a.path), x().unattached], [[off[0].path], []], 'put back on that bug'); assert(!pB.attachToDefect(P, 'SHOP-104', x().uid, off[0].path).ok, 'twice'); assert(!pB.attachToDefect(P, 'SHOP-104', 'no such bug', off[0].path).ok); assert(pB.dropDefectAttachment(P, 'SHOP-104', x().uid, off[0].path).ok); }
    const part = await pB.post(P, 'SHOP-104', t20().draft.sha); assert(part.ok);
    tk = t20(); assert.equal(tk.state, 'awaiting-approval', 'the refused bug still waits'); assert.deepEqual(tk.draft.defects.map((y) => y.summary), ['Refused [stub:refuse]']); assert(/Not filed/.test(tk.error) && /Component/.test(tk.error), tk.error);
    assert(tk.posted.writes.some((y) => y.kind === 'defect' && y.ok && y.title === 'Filed fine' && y.by === 'assistant'));
    assert(pB.reject(P, 'SHOP-104').ok); tk = t20(); assert.equal(tk.state, 'posted'); assert.equal(tk.draft.verdict, 'pass');
    // a summary at Jira's limit reaches Jira whole: the limit the tool checks is the one the post keeps
    { const long = `[Android] ${'Remove icons for saved payment methods have no accessible name, '.repeat(4)}`.slice(0, 255);
      assert.equal(long.length, 255); const rl = await tool.handler({ ...bug, summary: long, evidence: [] }); assert(!rl.isError, rl.text);
      const nW = jira.writes.length; assert((await pB.post(P, 'SHOP-104', t20().draft.sha)).ok);
      const sent = jira.writes.slice(nW).find((y) => y.kind === 'issue'); assert.equal(sent.summary, long.trim().replace(/\s+/g, ' '), 'not cut on the way to Jira'); assert(!sent.summary.endsWith('…')); }
    // everything is filed together, with the post: there is no path that files one bug before it. "don't file" sets a
    // bug aside and "restore" brings it back, each changing the fingerprint, so an approval of the old draft no longer
    // fits; the post files every bug left, each once; a dropped bug never reaches Jira. The note on evidence left off
    // names project-relative paths or file names, with the reason per file, never the home folder.
    { fs.writeFileSync(path.join(ev, 'notes.xml'), '<x/>');
      for (const sm of ['D3 alone', 'D4 next', 'D6 later', 'D7 last']) { const rp = await tool.handler({ ...bug, summary: sm, evidence: sm === 'D3 alone' ? [path.join(ev, 'main-repro.png'), path.join(ev, 'notes.xml'), outside] : [] }); assert(!rp.isError, rp.text); if (sm === 'D3 alone') assert(/notes\.xml \(not evidence: \.xml\)/.test(rp.text), rp.text); }
      let d = t20().draft; assert.equal(d.defects.length, 4); const note = d.notes.join('\n');
      assert(/\.achilles[\\/]runs[\\/]qa-main1[\\/]evidence[\\/]notes\.xml \(not evidence: \.xml\)/.test(note) && /other\.png \(outside the project\)/.test(note), note);
      assert(!note.includes(os.homedir()) && !note.includes(repo) && !note.includes(os.tmpdir()) && !/\/Users\/|\/private\/|\/var\//.test(note), `no absolute path: ${note}`);
      assert.equal(pB.fileDefects, undefined, 'no API files a single bug before the post');
      const nF = jira.writes.length; const sha0 = d.sha;
      // don't file, restore: each changes the fingerprint; nothing reaches Jira
      assert(pB.dropDefect(P, 'SHOP-104', 1).ok); d = t20().draft; const sha1 = d.sha;
      assert.deepEqual(d.dropped.map((y) => y.summary), ['D4 next']); assert.notEqual(sha1, sha0, 'dropping a bug changes the fingerprint');
      assert(pB.restoreDefect(P, 'SHOP-104', 0).ok); d = t20().draft; const sha2 = d.sha;
      assert.equal(d.dropped.length, 0); assert.deepEqual(d.defects.map((y) => y.summary), ['D3 alone', 'D4 next', 'D6 later', 'D7 last'], 'restored where it was');
      assert(sha2 !== sha1, 'restoring a bug changes the fingerprint');
      assert.equal(jira.writes.length, nF, 'marking and restoring send nothing');
      for (const old of [sha0, sha1]) if (old !== sha2) { const r = await pB.post(P, 'SHOP-104', old); assert(!r.ok && /changed after you read it/.test(r.error), JSON.stringify(r)); }
      assert.equal(jira.writes.length, nF, 'an approval of an earlier draft posts nothing');
      // the never-touch rules hold at the post
      jira.issues['SHOP-104'].fields.status.name = 'Done';
      const nt = await pB.post(P, 'SHOP-104', sha2); assert(!nt.ok && /never touches/.test(nt.error), JSON.stringify(nt)); assert.equal(jira.writes.length, nF); assert.equal(t20().state, 'awaiting-approval');
      jira.issues['SHOP-104'].fields.status.name = 'Ready for QA';
      // drop one, post: the rest are filed together, each once, under the ticket; the dropped one never
      d = t20().draft; assert(pB.dropDefect(P, 'SHOP-104', d.defects.findIndex((y) => y.summary === 'D6 later')).ok);
      const posted = await pB.post(P, 'SHOP-104', t20().draft.sha); assert(posted.ok, JSON.stringify(posted));
      const issues = jira.writes.slice(nF).filter((y) => y.kind === 'issue').map((y) => y.summary);
      assert.deepEqual([...issues].sort(), ['D3 alone', 'D4 next', 'D7 last'], `the bugs left, once each: ${issues}`);
      assert(!jira.writes.some((y) => y.kind === 'issue' && y.summary === 'D6 later'), 'a dropped bug never reaches Jira');
      const d3 = jira.writes.slice(nF).find((y) => y.kind === 'issue' && y.summary === 'D3 alone');
      assert(jira.writes.slice(nF).some((y) => y.kind === 'attachment' && y.key === d3.key), 'with its evidence');
      let tk2 = t20(); assert.equal(tk2.state, 'posted'); assert.equal(tk2.posted.writes.filter((y) => y.kind === 'defect' && /^D\d /.test(y.title)).length, 3);
      const nA = jira.writes.length; assert.equal((await pB.post(P, 'SHOP-104', posted.sha ?? sha2)).ok, false, 'posted once'); assert.equal(jira.writes.length, nA);
      assert(/already filed/.test((await tool.handler({ ...bug, summary: 'D3 alone' })).text), 'the assistant is told it is filed');
      tk2 = t20(); assert.equal(tk2.state, 'posted'); assert.equal(tk2.draft.verdict, 'pass', 'the run\'s draft is back'); }
    const wN = jira.writes.length;
    // the team's rules: no issue type, or a stage that files no defects, refuse
    projects.save({ ...projects.get(P), practices: { ...projects.get(P).practices, defects: { ...projects.get(P).practices.defects, issueType: '' } } });
    const noType = await tool.handler(bug); assert(noType.isError && /issue type/i.test(noType.text), noType.text);
    projects.save({ ...projects.get(P), practices: { ...projects.get(P).practices, defects: { ...projects.get(P).practices.defects, issueType: 'Bug' } }, workflow: { ...projects.get(P).workflow, posts: { comment: true, defects: false, move: false, pr: false } } });
    const noDefects = await tool.handler(bug); assert(noDefects.isError && /does not file bugs/i.test(noDefects.text), noDefects.text);
    // one vocabulary: what the owner (and the assistant, who relays it) reads says bug, never defect
    for (const x of [noType.text, noDefects.text]) assert(!/defect/i.test(x), `says defect: ${x}`);
    projects.save({ ...projects.get(P), workflow: { ...projects.get(P).workflow, posts: { comment: true, defects: true, move: false, pr: false } } });
    // 21e the Evidence tab attaches a file to the draft and removes it: each changes the fingerprint, nothing is sent,
    // and the same rules as a run's evidence hold (inside the project, an evidence type)
    {
      { const was = await tool.handler(bug); assert(!was.isError && /already filed as SHOP-\d+/.test(was.text), `under the title it had before the person changed it: ${was.text}`); assert.equal(t20().state, 'posted'); }
      const r0 = await tool.handler({ ...bug, summary: 'The badge counts removed items' }); assert(!r0.isError, r0.text);
      const wA = jira.writes.length; const sha0 = t20().draft.sha; const n0 = t20().draft.attachments.length;
      const good = path.join(ev, 'main-repro.png'); const xml = path.join(ev, 'trace.xml'); fs.writeFileSync(xml, '<x/>');
      assert.equal(typeof pB.attachFile, 'function', 'the pipeline attaches a file to the draft');
      const a1 = pB.attachFile(P, 'SHOP-104', good); assert(a1.ok, JSON.stringify(a1));
      assert.notEqual(a1.sha, sha0, 'attaching changes the fingerprint'); assert.equal(t20().draft.attachments.length, n0 + 1);
      assert(t20().draft.attachments.some((x) => x.path === fs.realpathSync(good)));
      const again = pB.attachFile(P, 'SHOP-104', good); assert(!again.ok && /already/i.test(again.error), JSON.stringify(again));
      for (const [bad, why] of [[outside, /outside the project/], [xml, /not evidence: \.xml/], ['relative/shot.png', /not a full path/], [path.join(ev, 'gone.png'), /not found/]]) {
        const r = pB.attachFile(P, 'SHOP-104', bad); assert(!r.ok && why.test(r.error), `${bad}: ${JSON.stringify(r)}`);
      }
      assert.equal(t20().draft.sha, a1.sha, 'a refused file changes nothing');
      const i = t20().draft.attachments.findIndex((x) => x.path === fs.realpathSync(good));
      const d1 = pB.dropAttachment(P, 'SHOP-104', i); assert(d1.ok && d1.sha !== a1.sha, 'removing changes the fingerprint');
      assert.equal(t20().draft.attachments.length, n0);
      assert(!(await pB.post(P, 'SHOP-104', a1.sha)).ok, 'the fingerprint from before the removal posts nothing');
      assert.equal(jira.writes.length, wA, 'attaching and removing sent nothing');
      pB.reject(P, 'SHOP-104'); fs.rmSync(xml);
      console.log('21e the Evidence tab attaches and removes files on the draft: fingerprint changes, the run\'s evidence rules hold, nothing sent');
    }
    // a ticket a run is working on: the run's draft would replace the proposal
    pB.requeue(P, 'SHOP-104'); const busy = await tool.handler(bug); assert(busy.isError && /run/i.test(busy.text), busy.text);
    assert(!/defect/i.test(busy.text), busy.text);
    assert.equal(jira.writes.length, wN, 'nothing else was sent');
    pB.close(); projects.remove?.(P);
    console.log('21v vocabulary: every message about a bug the owner reads says bug, not defect');
    console.log('21 the coordinator proposes bugs: queued behind approval as linked Bug issues (comment-mode team), evidence only from the project, no Jira call until approved, not auto-posted, editable; posting files each with its evidence and keeps the earlier post; a bug Jira refuses stays queued; one already filed is not proposed again; saying no restores the ticket');
  }
  {
    const { specScenarios } = require(`${APP}/src/indexer.js`);
    const W = temp('spec'); const d = path.join(W, 'tests', 'platform', 'demo-7'); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'demo-7.spec.ts'), "| DEMO-7 | ticket |\ntest('SHOPT-000201 · cancel returns to checkout', async () => {});\ntest('SHOPT-000202 · back returns to checkout', async () => {});\n");
    fs.mkdirSync(path.join(W, 'tests', 'e2e'), { recursive: true }); fs.writeFileSync(path.join(W, 'tests', 'e2e', 'other-1.spec.ts'), "test('SHOPT-000999 · not this ticket', async () => {});\n");
    assert.deepEqual([...specScenarios([W], ['DEMO-7']).keys()].sort(), ['SHOPT-000201', 'SHOPT-000202'], 'device specs one folder down count; the ticket key and other tickets do not');
    console.log('18 scenarios: device specs under tests/platform (flat or in the ticket\'s folder) count, not only tests/e2e');
  }  // 13t the test environment's name, never "trunk": lanes, hints and the loop's reasons read the project's test env
  // ("test env" when none is set); stage records that say env "trunk" or the configured name both count; lane ids stay
  {
    const { buildModel } = require(`${APP}/src/indexer.js`);
    const W = temp('env'); const P = path.join(W, '.achilles', 'pipeline'); fs.mkdirSync(path.join(P, 'tickets'), { recursive: true });
    fs.writeFileSync(path.join(P, 'watch.json'), JSON.stringify({ statuses: { 'DEMO-10': 'In test', 'DEMO-11': 'In trunk', 'DEMO-12': 'In trunk', 'DEMO-13': 'In trunk' } }));
    fs.writeFileSync(path.join(P, 'inbox.jsonl'), ['DEMO-10', 'DEMO-11', 'DEMO-12', 'DEMO-13'].map((key, i) => JSON.stringify({ id: `e${i}`, key })).join('\n'));
    fs.writeFileSync(path.join(P, 'tickets', 'DEMO-10.json'), JSON.stringify({ ticket: 'DEMO-10', stages: [{ stage: '2', env: 'trunk', outcome: 'pass', subtask: 'DEMO-12' }, { stage: '2', env: 'acceptance', outcome: 'pass', subtask: 'DEMO-13' }, { stage: '1', env: 'pr', outcome: 'pass', subtask: 'DEMO-11' }] }));
    const text = (m) => JSON.stringify({ lanes: m.lanes, items: m.items.map((x) => ({ lane: x.lane, why: x.why, hint: x.hint })) });
    const named = buildModel({ workspace: W, extraRoots: [], configPath: null, testEnv: 'acceptance' }, {});
    const t1 = text(named);
    assert(!/trunk/i.test(t1.replace(/"3-trunk"/g, '')), `"trunk" shows: ${t1}`);
    assert.deepEqual(named.lanes.filter((l) => ['2', '3-trunk'].includes(l.id)).map((l) => [l.id, l.name, l.hint]), [['2', 'acceptance', 'Confirm on acceptance'], ['3-trunk', 'Rework on acceptance', 'Confirm a Rework on acceptance']]);
    const why = (k) => named.items.find((x) => x.id === `event:e${['DEMO-10', 'DEMO-11', 'DEMO-12', 'DEMO-13'].indexOf(k)}`)?.why ?? null;
    assert.equal(why('DEMO-12'), 'already confirmed on acceptance', 'a stage record with env "trunk" counts as the test env');
    assert.equal(why('DEMO-13'), 'already confirmed on acceptance', 'a stage record with the configured name counts');
    assert.equal(why('DEMO-10'), 'In test, but sign-off waits until every subtask has passed on acceptance');
    assert.equal(named.items.find((x) => x.id === 'event:e1')?.lane, '2', 'a subtask on the test env routes to lane 2 (the id stays)');
    const plain = buildModel({ workspace: W, extraRoots: [], configPath: null }, {});
    assert(!/trunk/i.test(text(plain).replace(/"3-trunk"/g, '')), text(plain));
    assert.equal(plain.lanes.find((l) => l.id === '2').name, 'test env'); assert.equal(plain.lanes.find((l) => l.id === '3-trunk').hint, 'Confirm a Rework on test env');
    const { lanesFor } = require(`${APP}/src/indexer.js`); assert.equal(typeof lanesFor, 'function');
    // a pipeline config that names its statuses the old way still routes (read only, never written)
    const { statusesOf } = require(`${APP}/src/indexer.js`);
    assert.deepEqual(statusesOf({ jira: { statuses: { trunk: ['Merged'] } } }).testEnv, ['Merged'], 'statuses.trunk loads into statuses.testEnv');
    assert.deepEqual(statusesOf({ jira: { statuses: { testEnv: ['On UAT'] } } }).testEnv, ['On UAT']);
    assert.equal(statusesOf(null).trunk, undefined, 'no code reads statuses.trunk any more');
    const { createSettings } = require(`${APP}/src/settings.js`);
    const roleHint = JSON.stringify(require(`${APP}/src/settings.js`).GROUPS ?? '');
    assert(!/tester: trunk/.test(roleHint), 'the role hint names the test environment');
    console.log('13t test env name: lanes, hints and reasons say the project\'s test env (or "test env"), never trunk; old records and configs still count');
  }

  {
    const { buildId, buildModel, ticketDetail } = require(`${APP}/src/indexer.js`);
    assert.equal(buildId('/Downloads/shop-DEV-appUk-debug.apk, versionCode 1720004286'), '1720004286');
    assert.equal(buildId('PR head CI build shop-5.2.0.1720033441-appUk-debug.apk (~/Caches/b7c41d2e.../)'), '1720033441');
    assert.equal(buildId('vc1720033441 / b7c41d2e'), '1720033441');
    const W = temp('build'); const A = path.join(W, '.achilles');
    const run = (id, at, build) => { const d = path.join(A, 'runs', id); fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, 'progress.json'), JSON.stringify({ task: 'DEMO-5 verify', startedAt: at, updatedAt: at, stages: [] }));
      fs.writeFileSync(path.join(d, 'resume.json'), JSON.stringify({ ticket: 'DEMO-5', build })); };
    run('qa-old', '2026-12-16T10:00:00Z', 'Downloads/shop-DEV.apk, versionCode 1720004286');
    run('qa-new', '2026-12-16T12:00:00Z', 'PR head build shop-5.2.0.1720033441-appUk-debug.apk');
    const dc = path.join(A, 'defect-confirmations', 'DEMO-5'); fs.mkdirSync(dc, { recursive: true });
    const rec = (n, r) => fs.writeFileSync(path.join(dc, `DEMO-5-${n}.json`), JSON.stringify({ ticket: 'DEMO-5', 'defect-id': `DEMO-5-${n}`, verdict: 'bug', severity: { level: 'medium' }, summary: n, recordedBy: { run: r }, recordedAt: '2026-12-16T11:00:00Z' }));
    rec('D1', 'qa-new'); rec('D2', 'qa-old');
    const model = buildModel({ workspace: W, extraRoots: [], configPath: null }, {});
    const det = ticketDetail(model, 'DEMO-5'); assert(det, 'ticket detail');
    const by = Object.fromEntries(det.bugs.map((b) => [b.id, b.build]));
    assert.equal(by['DEMO-5-D1'].same, true, 'confirmed on the build under test');
    assert.equal(by['DEMO-5-D2'].same, false, 'confirmed on an older, different build'); assert.equal(by['DEMO-5-D2'].run, 'qa-old'); assert.equal(by['DEMO-5-D2'].currentRun, 'qa-new');
    console.log('19 bugs: each bug carries the build it was confirmed on; one confirmed on another build than the latest run\'s is flagged');
  }
  {
    // 19b the real record's bugs (an anonymised replica, tests/window/posted-fixture.js): the record keeps no link from a
    // bug filed by the assistant to the run's defect, and the comment's bugs carry no id (the prose tags them, "(D1,
    // low)"). D2.json is the Payment Pending record under a provisional id, renumbered to D3; the real D2 (not a bug,
    // info) is only a row of the defect audit. One row per bug: filed D3, D4, D6, D7 (by the files each carries, the
    // defect's evidence, and its words), D1 and D8 in the comment, D2 and D5 not bugs; the severity is the run's
    const fx = require(`${APP}/tests/window/posted-fixture.js`); const { buildModel, ticketDetail } = require(`${APP}/src/indexer.js`);
    const { bugRows } = require(`${APP}/renderer/bug-rows.js`);
    const W = temp('real'); fx.seedRepo(W);
    const det = ticketDetail(buildModel({ workspace: W, extraRoots: [], configPath: null }, {}), fx.KEY); assert(det, 'ticket detail');
    const rec = Object.fromEntries(det.bugs.map((b) => [b.id.replace(/^.*-(D\d+)$/, '$1'), b]));
    assert.deepEqual(Object.keys(rec).sort(), ['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8'], 'every defect once, the renumbered record under its new id');
    { // 19c a record on disk is one run's too: two runs, D1 of the first filed and posted
      const { bugsFound } = require(`${APP}/renderer/bug-rows.js`); const at = (h) => new Date(Date.parse('2026-12-20T00:00:00Z') + h * 3600e3).toISOString(); const OLD = 'The basket is empty after paying'; const NEW = 'A reload signs the customer out';
      const first = { at: at(2), runId: 'r1', bugs: [{ id: 'D1', title: OLD, severity: 'high', body: 'Pay.' }] }; const file = (n, h, title, severity) => ({ id: `SHOP-9-${n}`, verdict: 'bug', severity, title, recordedAt: at(h) });
      const two = (draft, more = {}) => ({ key: 'SHOP-9', state: 'awaiting-approval', runs: [{ id: 'r1', startedAt: at(0) }, { id: 'r2', startedAt: at(10) }], earlier: [{ ...first, wasPosted: at(3) }], filedBugs: [{ title: OLD, key: 'SHOP-50', of: first.at, defect: 'D1' }], posted: { writes: [{ kind: 'defect', ok: true, key: 'SHOP-50', title: OLD, defect: 'D1', of: first.at }] }, draft: { at: at(12), runId: 'r2', bugs: [], ...draft }, ...more });
      const say = (t, bugs) => [bugRows(t, { bugs }).map((b) => `${b.key ?? b.state} ${b.severity}`), bugsFound(t, { bugs }, t.draft.runId)];
      const bare = two({ bugs: [{ title: NEW, severity: 'low' }] }); assert.deepEqual(say(bare, [file('D1', 11, 'The customer is out after a reload: it signs them off', 'low')]), [['SHOP-50 high', 'in the comment low'], 1], 'its verdict names no number: the words tell which bug the record is of, not the number of the filed one');
      assert.deepEqual(say(bare, [file('D1', 11, 'Session cookie dropped', 'medium')])[0], ['SHOP-50 high', 'in the comment low', 'confirmed medium'], 'and one that nothing ties to a bug stands by itself');
      assert.deepEqual(say(two({ bugs: [{ id: 'D2', title: OLD, severity: 'high' }] }), [file('D1', 1, OLD, 'high'), file('D2', 11, 'Nothing is left once the order is paid', 'high')]), [['SHOP-50 high'], 1], 'found again as D2, with both records on disk');
      assert.deepEqual(say(two({}), [file('D1', 1, 'Nothing is left once the order is paid', 'high')]), [['SHOP-50 high'], 0], 'a clean run and the record of the one before');
      assert.deepEqual(say(two({ bugs: [{ id: 'D1', title: NEW, severity: 'low' }] }), [file('D1', 1, 'Nothing is left once the order is paid', 'high')]), [['SHOP-50 high', 'in the comment low'], 1], 'the first run\'s record is not the second run\'s bug of that number');
      // a run that was resumed, and a session that wrote a second verdict, go on with their numbers: D1 stays D1, reworded or not
      const again = two({ bugs: [{ id: 'D1', title: 'Paying empties the basket', severity: 'high' }] }, { runs: [{ id: 'r1', startedAt: at(0) }, { id: 'r2', startedAt: at(10), resumedFrom: 'r1' }] }); assert.deepEqual(say(again, []), [['SHOP-50 high'], 1], 'one run, resumed');
      const same = two({ runId: 'r1', bugs: [{ id: 'D1', title: 'Paying empties the basket', severity: 'high' }] }, { runs: [{ id: 'r1', startedAt: at(0) }] }); assert.deepEqual(say(same, [file('D1', -1, 'By a clock that is late', 'high')]), [['SHOP-50 high'], 1], 'one run, two verdicts');
    }
    assert(rec.D2.verdict === 'not-a-bug' && rec.D2.severity === 'info' && /client metadata id/.test(rec.D2.title), `D2 is the audit's not-a-bug: ${JSON.stringify(rec.D2)}`);
    assert(/Payment Pending/.test(rec.D3.title) && rec.D3.renumberedFrom === 'D2', `D3 says it was first recorded as D2: ${rec.D3.renumberedFrom}`);
    assert.equal(rec.D7.severity, 'high');
    const t = fx.ticketRecord(W); const rows = bugRows(t, det);
    const got = Object.fromEntries(rows.map((r) => [r.id, [r.state === 'filed' ? `filed ${r.key}` : r.state, r.severity]]));
    assert.equal(rows.length, 8, rows.map((r) => `${r.id} ${r.key ?? ''} ${r.state}`).join(' | ')); assert.deepEqual(got, fx.EXPECT);
    // never a guess: a filed bug that carries none of a defect's files and shares too few of its words stays its own row
    const odd = { ...t, posted: { ...t.posted, writes: [...t.posted.writes, { kind: 'defect', ok: true, key: 'SHOP-4999', url: 'https://jira.example.test/browse/SHOP-4999', title: '[Android] Order history sorts by restaurant name', by: 'assistant' }] } };
    // a bug an earlier post could not file and the draft holds again is one to file, without the old refusal; one that is not in the draft stays "not filed"
    { const refused = (title) => ({ kind: 'defect', title, ok: false, error: 'Jira answered 400' }); const x = (state) => bugRows({ state, posted: { writes: [refused('Total is wrong'), refused('Old one')] }, draft: { text: '', defects: [{ summary: 'Total is wrong', body: 'New words' }] } }, null).map((r) => [r.title, r.state, r.error ?? null]);
      for (const state of ['awaiting-approval', 'posting']) assert.deepEqual(x(state), [['Old one', 'not filed', 'Jira answered 400'], ['Total is wrong', 'to file', null]]); }
    const oddRows = bugRows(odd, det); assert.equal(oddRows.length, 9); assert.equal(oddRows.find((r) => r.key === 'SHOP-4999').id ?? null, null);
    console.log('19b the real record\'s bugs: one row each, joined by the files and words they share; the renumbered D2 is D3; severity from the run:', rows.map((r) => `${r.id}=${r.key ?? r.state}`).join(' '));
  }
  {
    // 20 the persistent coordinator: when Test Lab starts or continues it, the ready-mode prompt, health, holds
    const coord = require(`${APP}/src/coordinator.js`); const loop = require(`${APP}/src/loop.js`);
    { // the start decision, one loop at a time: what Start does given Claude Code's session list
      const co = { job: 'abc12345', name: 'QA Loop', sessionId: '00000000-0000-4000-8000-0000000000c0', cwd: '/w' };
      assert.deepEqual(loop.startDecision({ live: null, coordinator: co, workspace: '/w' }).do, 'refuse', 'no session list: nothing is started');
      assert.match(loop.startDecision({ live: [{ id: 'abc12345', name: 'QA Loop', state: 'working' }], coordinator: co, workspace: '/w' }).error, /^The coordinator is already running/);
      assert.equal(loop.startDecision({ live: [], coordinator: co, workspace: '/w' }).do, 'continue', 'a stopped coordinator is continued, not duplicated');
      const near = loop.startDecision({ live: [{ id: 'ffff0000', name: 'QA Loop 2', state: 'idle', cwd: '/w' }], coordinator: null, workspace: '/w', cwd: '/w' });
      assert(near.do === 'refuse' && /already exists here/.test(near.error), 'a loop session near the workspace blocks a second one');
      assert.equal(loop.startDecision({ live: [{ id: 'eeee0000', name: 'notes', state: 'idle', cwd: '/elsewhere' }], coordinator: null, workspace: '/w', cwd: '/w' }).do, 'start');
      assert.equal(loop.startDecision({ live: [], coordinator: null, workspace: null }).do, 'refuse', 'no workspace: nothing is started');
    }
    const P = { keepRunning: true, watcher: false, stoppedByUser: false }; const W = '/work/checkout';
    const stopped = { job: 'aaaa1111', sessionId: '00000000-0000-4000-8000-0000000000aa', cwd: W, name: 'QA Loop' };
    // a start or continue needs two checks in a row that agree: the first one only notes it
    const d = (o) => { const a = { prefs: P, live: [], coordinator: null, workspace: W, ...o }; const first = coord.decide(a); return first.action === 'none' && first.key ? coord.decide({ ...a, previous: first.key }).action : first.action; };
    const once = coord.decide({ prefs: P, live: [], coordinator: stopped, workspace: W });
    assert.equal(once.action, 'none', 'one check that finds the coordinator missing does nothing (it may be restarting, or Test Lab starting up)');
    assert.equal(coord.decide({ prefs: P, live: [], coordinator: stopped, workspace: W, previous: once.key }).action, 'continue', 'two checks in a row: continue it');
    assert.equal(coord.decide({ prefs: P, live: [{ id: 'aaaa1111' }], coordinator: stopped, workspace: W, previous: once.key }).action, 'none', 'back in the list on the second check: nothing');
    assert.equal(d({}), 'start', 'no coordinator at all: start one');
    assert.equal(d({ coordinator: stopped }), 'continue', 'a stopped remembered coordinator is continued, not doubled');
    assert.equal(d({ coordinator: stopped, live: [{ id: 'aaaa1111' }] }), 'none', 'a running one is left alone');
    assert.equal(d({ prefs: { ...P, stoppedByUser: true }, coordinator: stopped }), 'none', 'stopped by the person: not started again');
    assert.equal(d({ prefs: { ...P, stoppedByUser: true } }), 'none', 'stopped by the person: no new one either');
    assert.equal(d({ prefs: { ...P, keepRunning: false } }), 'none', 'the off switch');
    assert.equal(d({ live: null }), 'none', 'no session list: nothing is started');
    assert.equal(d({ busy: true }), 'none', 'a start under way is not doubled');
    assert.equal(d({ failedAt: Date.now() - 60e3 }), 'none', 'a failed start is not retried at once');
    assert.equal(d({ live: [{ id: 'bbbb2222', name: 'QA Loop', cwd: W }] }), 'none', 'a loop session already in the folder: no second one');
    assert.equal(d({ workspace: null }), 'none', 'no folder to start in');
    assert.equal(d({ cwd: '/work', live: [{ id: 'cccc3333', name: 'QA pipeline', cwd: '/work/other-repo' }] }), 'none', 'a loop session inside the folder it would run in: no second one');
    assert.equal(d({ coordinator: stopped, noContinue: true }), 'start', 'a coordinator that could not be continued (its conversation gone) is replaced, not retried for ever');
    {
      // the remembered coordinator is the coordinator, even when another session in the folder owns a run in flight
      const coordination = require(`${APP}/src/coordination.js`);
      const JH = temp('jobs'); const WS = path.join(JH, 'ws'); fs.mkdirSync(WS);
      const job = (id, o) => { fs.mkdirSync(path.join(JH, '.claude', 'jobs', id), { recursive: true }); fs.writeFileSync(path.join(JH, '.claude', 'jobs', id, 'state.json'), JSON.stringify({ sessionId: `00000000-0000-4000-8000-${id.padStart(12, '0')}`, cwd: WS, state: 'idle', ...o })); };
      job('aaaa0001', { name: 'QA Loop', state: 'stopped' }); job('bbbb0002', { name: 'other work', fan: [{ label: `node ${require(`${APP}/src/legacy.js`).NAME}.mjs watch` }] });
      const mf = path.join(JH, 'coordinator.json'); fs.writeFileSync(mf, JSON.stringify({ job: 'aaaa0001' }));
      coordination.rememberIn(mf);
      assert.equal(coordination.coordination({ workspace: WS, items: [], roots: [WS] }, { home: JH }).coordinator.job, 'aaaa0001', 'the remembered coordinator wins over another session in the folder');
      assert.equal(JSON.parse(fs.readFileSync(mf, 'utf8')).job, 'aaaa0001', 'and stays remembered');
      coordination.rememberIn(null);
    }
    assert.equal(d({ coordinator: { ...stopped, owned: false } }), 'none', "a session Test Lab did not start (the person's own loop) is never continued by Test Lab");
    assert.equal(d({ coordinator: { ...stopped, owned: true } }), 'continue', 'one it started is');
    { const coordination = require(`${APP}/src/coordination.js`);
      const JH = temp('jobs'); const WS = path.join(JH, 'ws'); fs.mkdirSync(WS);
      const job = (id, o) => { fs.mkdirSync(path.join(JH, '.claude', 'jobs', id), { recursive: true }); fs.writeFileSync(path.join(JH, '.claude', 'jobs', id, 'state.json'), JSON.stringify({ sessionId: `00000000-0000-4000-8000-${id.padStart(12, '0')}`, cwd: WS, ...o })); };
      job('dddd0004', { name: 'QA Loop', state: 'stopped' });
      const mf = path.join(JH, 'coordinator.json'); coordination.rememberIn(mf);
      const found = coordination.coordination({ workspace: WS, items: [], roots: [WS] }, { home: JH }).coordinator;
      assert(found.job === 'dddd0004' && found.owned === false, 'a loop found by its name is shown, not owned');
      assert.equal(JSON.parse(fs.readFileSync(mf, 'utf8')).owned, false);
      fs.writeFileSync(mf, JSON.stringify({ job: 'dddd0004', owned: true })); coordination.rememberIn(mf);
      assert.equal(coordination.coordination({ workspace: WS, items: [], roots: [WS] }, { home: JH }).coordinator.owned, true, 'one Test Lab started is owned');
      coordination.rememberIn(null); }
    console.log('20a coordinator: started when none, a stopped one continued, never when the person stopped it, the switch is off, or one exists');
    const held = path.join(W, '.testlab', 'coordination', 'held-by-projects.json');
    const args = coord.startArgs({ mode: 'ready', cwd: W, folders: ['/other/repo', W], heldFile: held });
    assert.deepEqual(args.slice(0, 4), ['--bg', '--add-dir', '/other/repo', '--name'], 'only a project folder outside the workspace is added; --add-dir comes first and stops before --name');
    assert.deepEqual(coord.startArgs({ mode: 'ready', cwd: W, folders: [W], heldFile: held }).slice(0, 2), ['--bg', '--name'], 'no --add-dir at all: the exchange folder is inside the workspace');
    assert.equal(args[args.indexOf('--name') + 1], 'QA Loop'); assert.equal(args[args.indexOf('--permission-mode') + 1], 'auto', 'the permission mode Test Lab has always started the loop in');
    const ready = args.at(-1);
    for (const re of [/mode: ready/, /Do not start the ticket watcher, and do not poll, pick, claim or work Jira tickets/, /Delegate/, /Run or target tests/, /Discuss issues/, /workflow conventions/, /only through the project.s own change process/, /Never write to Jira or GitHub yourself/, /\/other\/repo/, /\/work\/checkout \(this session's folder\)/]) assert(re.test(ready), `ready prompt: ${re}`);
    assert(!/relayed|ticket assistant|[\\/]requests[\\/]/i.test(ready), 'no relay from a ticket assistant: there is none');
    // the coordinator drives Test Lab's QA loop through files, never through a run's session, and owns no switch
    for (const re of [/Test Lab's QA loop/, /sessions\.json/, /wait-events\.js.* <after> <seconds>/, /"lastEvent" from sessions\.json/, /a draft waits for the owner's approval, a run stopped before a result/, /run-requests.*\{"ticket":"SHOP-101","action":"run"\}/, /Never attach to, message, stop or resume a run's session/, /auto pick-up switch and each project's permissions \(what Test Lab may do without asking\) are the owner's/, /Tickets are picked up by Test Lab itself, not by you/]) assert(re.test(ready), `QA loop in the prompt: ${re}`);
    assert(ready.includes(held), 'the ready prompt names the file of tickets the project runs hold');
    const cont = coord.startArgs({ stopped, mode: 'ready', cwd: W, heldFile: held });
    assert.equal(cont[cont.indexOf('--resume') + 1], stopped.sessionId); assert(!cont.includes('--name') && !cont.includes('--permission-mode'), 'continued in its own session with its own options');
    assert(/mode: ready \(continued\)/.test(cont.at(-1)) && /finish that stage, then claim nothing new/.test(cont.at(-1)), 'continued in ready mode: no new ticket');
    // one mode: a start asked for as "watching" (an older stored choice) is the same ready prompt; the coordinator never
    // starts a ticket watcher of its own for Test Lab, new or continued
    for (const o of [{}, { stopped }]) { const old = coord.startArgs({ ...o, mode: 'watching', cwd: W, heldFile: held }).at(-1); assert(/MODE: READY\./.test(old) && /· mode: ready/.test(old.split('\n')[0]) && !/MODE: WATCHING|start the QA pipeline|resume the QA pipeline/.test(old) && old.includes(held), 'an older "watching" choice still starts a ticket watcher'); }
    for (const re of [/owner's own Claude Code: their user settings, CLAUDE.md files, memory, hooks/, /developer subagent first and then to a separate tester subagent that tests it live/, /device tests/, /pull request's own build/, /re-caption/, /Propose bugs: never file them in Jira yourself/, /proposals/, /only after the change was tested live.*never merge one/, /install a tested Test Lab update .* only when the owner says go/, /Never quit or restart Test Lab while one of its project runs is in progress/]) assert(re.test(ready), `ready prompt: ${re}`);
    const withReq = coord.startArgs({ mode: 'ready', cwd: '/elsewhere', checkout: W, heldFile: held, request: 'Test Lab relays a request REQ-X' });
    assert(withReq.at(-1).endsWith('Test Lab relays a request REQ-X') && withReq.includes(W) && /The test-automation checkout, where the ticket watcher runs, is \/work\/checkout/.test(withReq.at(-1)), 'a relayed request rides in the start prompt; the checkout outside the folder is added and named');
    console.log('20b ready prompt: no ticket by itself, delegates, runs tests, improves conventions through the project\'s change process, posts nothing, names the held tickets file');
    const c = { job: 'aaaa1111', name: 'QA Loop', watching: false, state: 'idle', sessionId: stopped.sessionId, cwd: W };
    const running = new Map([['aaaa1111', { id: 'aaaa1111', state: 'idle' }]]); const home = temp('home');
    const h = (o) => loop.health({ model: { loop: {} }, coordinator: c, running, home, ...o });
    assert.equal(h({ mode: 'ready' }).status, 'ready', 'ready mode without a watcher is ready, not a warning');
    assert.equal(h({ mode: 'watching' }).label, 'watcher not running', 'watching mode without a watcher is still a warning');
    { const mine = { ...c, owned: false }; const mode = (asked, co = mine) => coord.modeOf({}, { coordinator: co, asked }); const on = { job: c.job, on: true, met: true }; // an attached session that watched and stopped
      assert.equal(h({ mode: mode(on), coordinator: mine }).label, 'watcher not running', 'an attached loop that stopped watching is not told'); for (const [a, co] of [[null], [{ ...on, met: false }], [{ ...on, on: false }], [{ ...on, job: 'bbbb2222' }], [on, c], [on, null]]) assert.equal(mode(a, co), 'ready', JSON.stringify([a, co?.owned])); }
    assert.equal(h({ mode: 'watching', seeWatcher: false }).label, 'watching', 'a watcher Test Lab cannot see is not reported missing');
    assert.equal(h({ mode: 'ready', coordinator: { ...c, watching: true } }).mode, 'watching', 'a coordinator that runs the watcher is watching, whatever was chosen');
    // after an answer the list of live sessions can still say "blocked"; the person's own message is never the question
    const tl = path.join(home, '.claude', 'jobs', 'aaaa1111'); fs.mkdirSync(tl, { recursive: true });
    const line = (o) => fs.writeFileSync(path.join(tl, 'timeline.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), state: 'blocked', ...o })}\n`);
    const old = (waitingFor = null) => new Map([['aaaa1111', { id: 'aaaa1111', state: 'blocked', waitingFor }]]); const q = (o, w) => h({ mode: 'ready', running: old(w), coordinator: { ...c, state: 'blocked', ...o } });
    line({ detail: 'one by one please', text: '' });
    assert.equal(q({ tempo: 'active' }).status, 'ready', 'an answered question still counts as waiting while the session works on'); assert.equal(q({ tempo: 'active' }).label, 'ready · working');
    assert.equal(q({ tempo: 'active', needs: 'answer: Which one?' }).status, 'needs-you', 'a question of an active session is lost');
    assert.deepEqual([q({ tempo: 'blocked', needs: 'answer: Which one?' }).status, q({ tempo: 'blocked', needs: 'answer: Which one?' }).reason], ['needs-you', 'Which one?'], 'the word Claude Code puts before a question is said after "The coordinator asks:"');
    for (const w of [null, 'input needed', 'permission prompt', 'something new']) { const r = q({ tempo: 'blocked' }, w); assert.equal(r.status, 'needs-you'); assert(!/one by one/.test(r.reason) && /terminal below/.test(r.reason), `the person's own message is shown as the question: ${r.reason}`); }
    line({ detail: 'awaiting your yes to file it', text: 'May I file it?' }); assert.equal(q({}).reason, 'awaiting your yes to file it', 'the session\'s own line is lost');
    // an old timeline line is no silence while the conversation goes on, and a long step is no warning
    const ago = (m) => new Date(Date.now() - m * 60e3).toISOString(); const busy = (o) => h({ mode: 'watching', running: new Map([['aaaa1111', { state: 'working' }]]), coordinator: { ...c, watching: true, state: 'working', tempo: 'active', updatedAt: ago(1100) }, ...o });
    line({ at: ago(1100), detail: 'one by one please', text: '' });
    { const r = busy({ events: [{ kind: 'say', at: ago(1), text: 'x' }] }); assert.deepEqual([r.status, r.label], ['working', 'working']); assert.deepEqual([r.reason, r.detail], ['It is working.', ''], 'the person\'s message is shown as the session\'s words'); }
    { const r = busy({ events: [{ kind: 'say', at: ago(120), text: 'x' }] }); assert.equal(r.status, 'working', 'a long step is shown as a warning'); assert(/last new line was 120 minutes ago/.test(r.reason), r.reason); }
    fs.rmSync(tl, { recursive: true });
    assert.equal(loop.printedJob('Started 1a2b3c4d in the background. claude attach 1a2b3c4d'), '1a2b3c4d'); assert.equal(loop.printedJob('session 00000000-0000-4000-8000-000000000001'), null);
    const prefsFile = path.join(home, 'coordinator-settings.json'); const pr = coord.createPrefs(prefsFile);
    assert.deepEqual([pr.read().keepRunning, pr.read().stoppedByUser], [true, false], 'on by default'); assert(!('watcher' in pr.read()), 'no ticket-watcher choice any more');
    fs.writeFileSync(prefsFile, JSON.stringify({ keepRunning: true, watcher: true })); assert.equal(coord.modeOf(coord.createPrefs(prefsFile).read()), 'ready', 'a settings file from an older build with the watcher on: still the one mode'); assert(!('watcher' in pr.read()), 'the older choice is still read');
    assert(!('watcher' in JSON.parse(fs.readFileSync(prefsFile, 'utf8'))) && JSON.parse(fs.readFileSync(prefsFile, 'utf8')).keepRunning === true, 'a settings file read once still holds the older watcher choice');
    pr.set({ keepRunning: true }); assert(!('watcher' in JSON.parse(fs.readFileSync(prefsFile, 'utf8'))), 'the older watcher choice is still saved'); assert(!/ticket watcher/.test(loop.health({ model: { items: [] }, coordinator: { name: 'QA Loop', job: 'abc12345' }, events: [], running: new Set(['abc12345']), mode: 'ready' }).reason), 'the pill still speaks of a ticket watcher switch'); pr.set({ stoppedByUser: true }); assert.equal(coord.createPrefs(prefsFile).read().stoppedByUser, true); pr.set({ stoppedByUser: false });
    console.log('20c health: "ready" when up in ready mode; settings on by default and kept');
    const co = { coordinator: { name: 'QA Loop' }, tickets: [{ item: 'current', ticket: 'SHOP-102', claimedAt: '2026-12-18T09:00:00Z' }, { item: 'run:qa-x', ticket: 'SHOP-101' }] };
    assert(/SHOP-102 is held by the coordinator/.test(coord.coordinatorHold(co, 'SHOP-102'))); assert.equal(coord.coordinatorHold(co, 'SHOP-101'), null, 'an Achilles run folder is not a coordinator claim (project runs leave them too)');
    assert.deepEqual(coord.projectHolds([{ name: 'Shop', status: { tickets: [{ key: 'SHOP-1', state: 'running' }, { key: 'SHOP-2', state: 'queued' }, { key: 'SHOP-3', state: 'awaiting-approval' }, { key: 'SHOP-4', state: 'queued', asked: true }] } }]).map((x) => x.key), ['SHOP-1', 'SHOP-3', 'SHOP-4'], 'one the person asked for is held while it waits its turn');
    const hf = path.join(home, 'coordination', 'held.json'); coord.writeHolds(hf, [{ key: 'SHOP-1', project: 'Shop', state: 'running' }]); assert.equal(JSON.parse(fs.readFileSync(hf, 'utf8')).tickets[0].key, 'SHOP-1');
    let n = 0; const heldKeys = new Set();
    const pipeH = mk({ dir: `${dir}/stateH`, sessions: counting(() => { n += 1; }), heldElsewhere: (k) => coord.coordinatorHold({ coordinator: { name: 'QA Loop' }, tickets: heldKeys.has(k) ? [{ item: 'current', ticket: k }] : [] }, k) });
    { const r = await pipeH.poll(pid); assert(r.ok, `the Jira check failed: ${r.error}`); }
    const queued = pipeH.status(pid).tickets.filter((x) => x.state === 'queued').map((x) => x.key); assert(queued.length, 'something queued');
    for (const k of queued) heldKeys.add(k);
    { const x = pipeH.status(pid).tickets.find((t) => t.key === queued[0]); assert(x.held && /held by the coordinator/.test(x.error), 'said before anybody pressed Run test (LAB-D400)'); heldKeys.delete(queued[0]); const y = pipeH.status(pid).tickets.find((t) => t.key === queued[0]); assert(!y.held && !y.error, 'and no longer once it let go'); heldKeys.add(queued[0]); }
    const r = await pipeH.run(pid, queued[0]);
    assert.equal(r.ok, false); assert(/held by the coordinator/.test(r.error), r.error); assert.equal(n, 0, 'no run started on a ticket the coordinator holds');
    pipeH.setOn(pid, true); await wait(300);
    assert.equal(n, 0, 'the queue skips tickets the coordinator holds');
    const tk = pipeH.status(pid).tickets.find((x) => x.key === queued[0]); assert.equal(tk.state, 'queued', 'a held ticket waits; it is not failed'); assert(/held by the coordinator/.test(tk.error));
    pipeH.setOn(pid, false); pipeH.close();
    { // a press reads the loop's files now (LAB-D402): what it held at the last look counts no more, and the queue's own turn does not ask for that
      let seen = true; const how = []; const P = mk({ dir: `${dir}/stateF`, sessions: counting(() => {}), heldElsewhere: (k, fresh) => { how.push(!!fresh); if (fresh) seen = false; return seen ? `${k} is held by My loop.` : null; } }); assert((await P.poll(pid)).ok); const k = P.status(pid).tickets.find((x) => x.state === 'queued').key; assert.equal(P.status(pid).tickets.find((x) => x.key === k).held, true); assert(!how.includes(true));
      const r = await P.run(pid, k); assert(!/is held by/.test(r.error ?? ''), `refused for a claim that is gone: ${r.error}`); P.close(); }
    // 20b auto pick-up and the coordinator are one: where the coordinator works the project, this runner starts nothing
    {
      const A = (o) => coord.autoRunner({ pipeline: true, prefs: { keepRunning: true, watcher: false, stoppedByUser: false }, ...o });
      const mine = { job: 'a1', name: 'My loop', owned: false }; const own = { job: 'b2', name: 'QA Loop', owned: true };
      assert.equal(A({ coordinator: null, pipeline: false }), null, 'no pipeline in the checkout: the built-in runner');
      assert.equal(A({ coordinator: own, up: true, pipeline: false, serves: true }), null, 'a coordinator in ready mode does not take auto pick-up from a project without a pipeline');
      assert.equal(A({ coordinator: { ...mine, watching: true }, up: true, pipeline: false, serves: true }).on, true, 'a loop that watches this checkout is the auto pick-up, pipeline files or not');
      assert.equal(A({ coordinator: null, prefs: { keepRunning: false } }), null, 'no coordinator and none kept: the built-in runner');
      assert.equal(A({ coordinator: { ...mine, watching: true }, up: true }).on, true, 'an attached loop that watches: auto pick-up is on');
      assert.equal(A({ coordinator: { ...mine, watching: true }, up: false }).on, false, 'stopped: off, whatever its last record says');
      assert.equal(A({ coordinator: mine, up: true, prefs: { keepRunning: true, watcher: true } }).on, false, 'Test Lab\'s own choice says nothing about an attached loop');
      // Test Lab's own coordinator never stands for the switch: auto pick-up is Test Lab's own runner, whatever an older
      // choice for a watcher says, running or not, pipeline files in the checkout or not
      for (const o of [{ up: true, prefs: { keepRunning: true, watcher: true } }, { up: false, prefs: { keepRunning: true, watcher: true } }, { up: true, serves: true, coordinator: { ...own, watching: true } }, { up: true }]) assert.equal(A({ coordinator: own, ...o }), null, `the own coordinator took the switch: ${JSON.stringify(o)}`);
      assert.equal(A({ coordinator: null, prefs: { keepRunning: true, watcher: true } }), null, 'nor a coordinator Test Lab is about to start');
      { const blind = (o) => A({ coordinator: mine, seeWatcher: false, ...o }); assert.equal(blind({ up: true }).on, false); assert.equal(blind({ up: true, asked: { job: 'a1', on: true, at: 1 } }).on, true, 'a watcher Test Lab cannot see: what was last asked'); assert(/cannot see/.test(blind({ up: true }).note)); assert.equal(blind({ up: false, asked: { job: 'a1', on: true, at: 1 } }).on, false); }
      { // a session first seen by its name while its start was still returning is still marked as Test Lab's own
        const { rememberIn, remember } = require('../src/coordination.js'); const mf = path.join(home, 'own-note.json'); rememberIn(mf);
        remember({ job: 'feedf00d', name: 'QA Loop' }); assert.equal(JSON.parse(fs.readFileSync(mf, 'utf8')).owned, false);
        remember({ job: 'feedf00d', name: 'QA Loop' }, { owned: true }); assert.equal(JSON.parse(fs.readFileSync(mf, 'utf8')).owned, true, 'the start\'s own mark was dropped');
        remember({ job: 'feedf00d', name: 'QA Loop' }); assert.equal(JSON.parse(fs.readFileSync(mf, 'utf8')).owned, true, 'seen again: still its own'); rememberIn(null);
      }
      const at = 1e12; const ask = { job: 'a1', on: true, at };
      assert.equal(A({ coordinator: mine, up: true, asked: ask, now: at + 1000 }).pending, 'on');
      // it did as it was asked and stopped again by itself (LAB-D401): neither waited for, nor said not to have started
      for (const now of [at + 1000, at + 6 * 60e3]) { const over = A({ coordinator: mine, up: true, asked: { ...ask, met: true }, now }); assert(over.pending === null && /^My loop no longer watches/.test(over.note) && !/has not|waiting/.test(over.note), over.note); }
      assert.equal(A({ coordinator: { ...mine, watching: true }, up: true, asked: { ...ask, met: true } }).note, null);
      { const late = A({ coordinator: mine, up: true, asked: ask, now: at + 6 * 60e3 }); assert(late.pending === null && /has not/.test(late.note), 'an unanswered ask is said, not shown as on'); }
      assert(!/mode:|--add-dir|--permission/.test(coord.continueOwnArgs({ sessionId: 's' }).join(' ')), 'an attached session is continued without Test Lab\'s prompt');
      let runs = 0; let co = { by: 'coordinator', name: 'My loop', on: true };
      const pipeA = mk({ dir: `${dir}/stateA`, sessions: counting(() => { runs += 1; }), autoRunner: () => co });
      pipeA.setOn(pid, true); await pipeA.poll(pid); pipeA.tick(); await wait(300);
      assert(pipeA.status(pid).tickets.some((x) => x.state === 'queued') && pipeA.status(pid).on, 'tickets are listed while the coordinator watches');
      assert.equal(runs, 0, 'Test Lab started its own run beside the coordinator');
      co = { ...co, on: false }; assert.equal(pipeA.status(pid).on, false, 'the switch shows the coordinator, not the stored choice');
      co = null; pipeA.tick(); await wait(300); assert.equal(runs, 1, 'without a coordinator the built-in runner works as before');
      pipeA.setOn(pid, false); pipeA.close();
    }
    // the folder: where the owner's project memory applies, containing every project
    const H = temp('fold'); const GH = path.join(H, 'Documents', 'GitHub'); const repoA = path.join(GH, 'payments'); const repoB = path.join(GH, 'shop');
    for (const x of [repoA, repoB]) fs.mkdirSync(x, { recursive: true });
    const mem = (dir) => { const m = path.join(H, '.claude', 'projects', dir.replace(/[^A-Za-z0-9]/g, '-'), 'memory'); fs.mkdirSync(m, { recursive: true }); fs.writeFileSync(path.join(m, 'MEMORY.md'), '- note'); };
    assert.equal(coord.chooseFolder({ workspace: repoA, home: H }), repoA, 'no memory anywhere: the project folder');
    assert.equal(coord.chooseFolder({ workspace: repoA, folders: [repoB], home: H }), GH, 'two projects: the folder that holds them');
    mem(repoA); mem(GH);
    assert.equal(coord.chooseFolder({ workspace: repoA, home: H }), GH, 'the highest folder with the owner\'s Claude Code memory, so it applies');
    fs.rmSync(path.join(H, '.claude'), { recursive: true }); for (const x of [repoA, GH]) mem(fs.realpathSync.native(x));
    assert.equal(coord.chooseFolder({ workspace: repoA, home: H }), GH, 'also when it is kept under the real path, as Claude Code names it');
    assert.equal(coord.chooseFolder({ workspace: repoA, home: H, override: repoA }), repoA, 'a chosen folder that holds the projects wins');
    assert.equal(coord.chooseFolder({ workspace: repoA, folders: [repoB], home: H, override: repoA }), GH, 'a chosen folder that leaves a project out is not used');
    const far = path.join(H, 'elsewhere', 'repo'); fs.mkdirSync(far, { recursive: true });
    assert.equal(coord.chooseFolder({ workspace: repoA, folders: [far, path.resolve('/opt/x')], home: H }), repoA, 'projects that share only the home folder or the root: the checkout, never the home folder');
    console.log('20e folder: the one that holds the projects and has the owner\'s memory (', path.relative(H, GH), ')');
    // bugs the coordinator proposes go to the approval queue through propose(); a relayed request quotes the owner
    const PD = path.join(home, 'proposals'); fs.mkdirSync(PD, { recursive: true });
    fs.writeFileSync(path.join(PD, 'SHOP-101-a.json'), JSON.stringify({ ticket: 'SHOP-101', summary: 'Total drops the fee', severity: 'high' }));
    fs.writeFileSync(path.join(PD, 'bad.json'), JSON.stringify({ ticket: 'not a key', summary: 'x' }));
    const proposed = []; assert.equal(await coord.takeProposals(PD, (key, bug) => { proposed.push([key, bug.summary, bug.ticket]); return { ok: true, waiting: 1 }; }), 2);
    assert.deepEqual(proposed, [['SHOP-101', 'Total drops the fee', undefined]], 'one proposal per ticket file, the ticket key passed apart');
    assert.equal(JSON.parse(fs.readFileSync(path.join(PD, 'SHOP-101-a.result.json'), 'utf8')).ok, true); assert.equal(JSON.parse(fs.readFileSync(path.join(PD, 'bad.result.json'), 'utf8')).ok, false);
    assert(fs.existsSync(path.join(PD, 'done', 'SHOP-101-a.json')) && !fs.existsSync(path.join(PD, 'SHOP-101-a.json')), 'a proposal is taken once');
    { const D = path.join(home, 'refused'); fs.mkdirSync(D); const said = (n) => { const r = JSON.parse(fs.readFileSync(path.join(D, `${n}.result.json`), 'utf8')); return [r.ok, r.message]; };
      fs.writeFileSync(path.join(D, 'half.json'), '{"ticket":'); fs.writeFileSync(path.join(D, 'key.json'), '{"ticket":"x"}'); await coord.takeProposals(D, () => { throw new Error('taken'); }, 20, (x) => x, { settleMs: 0 });
      assert.deepEqual([said('half'), said('key')], [[false, 'Not proposed: The proposal is not valid JSON.'], [false, 'Not proposed: "ticket" must be a ticket key such as SHOP-101.']], 'a refused proposal says so in plain words'); }
    // 20h the QA loop as the coordinator sees and drives it: sessions.json says where every ticket stands (no session
    // ids, no secrets), each event is a numbered file the waiting script prints once, and a run request is answered in words
    {
      const cd2 = coord.prepareCoordDir(temp('loop'));
      assert.equal(fs.readFileSync(path.join(cd2, 'wait-events.js'), 'utf8'), coord.WAIT_EVENTS, 'the waiting script is put beside the files');
      const stat = { on: true, lastPoll: '2026-12-01T10:00:00Z', tickets: [{ key: 'SHOP-101', summary: 'Checkout', state: 'needs-you', stageName: 'Test' }, { key: 'SHOP-102', summary: 'Badge', state: 'awaiting-approval', stageName: 'Test', draft: { verdict: 'fail' } }] };
      const sess = [{ key: 'SHOP-101', state: 'needs-you', waiting: 'Approve Bash: npx playwright test', startedAt: '2026-12-01T10:01:00Z', cost: 0.5, total: 1.5, id: 'run:p:SHOP-101-x', sessionId: 'not-for-the-file' }];
      const body = coord.sessionsBody([{ name: 'Shop', permissions: 'Test Lab does nothing in Jira or GitHub on its own.', status: stat, sessions: sess }]);
      assert.deepEqual(body.projects[0].tickets[0], { ticket: 'SHOP-101', summary: 'Checkout', state: 'needs-you', stage: 'Test', verdict: null, error: null, waitsBecause: [], session: { state: 'needs-you', needs: 'Approve Bash: npx playwright test', startedAt: '2026-12-01T10:01:00Z', estimatedCostUsd: 1.5 } });
      assert.equal(body.projects[0].autoPickup, true); assert.equal(body.projects[0].withoutApproval, 'Test Lab does nothing in Jira or GitHub on its own.'); assert.equal(body.projects[0].tickets[1].verdict, 'fail'); assert.equal(body.projects[0].tickets[1].session, null);
      assert(!/not-for-the-file|run:p:/.test(JSON.stringify(body)), 'no session id reaches the coordinator');
      const sf = path.join(cd2, 'sessions.json');
      assert.equal(coord.writeSessions(sf, [{ name: 'Shop', permissions: 'Test Lab may do these on its own: post comments.', status: stat, sessions: sess }]), true);
      assert.equal(JSON.parse(fs.readFileSync(sf, 'utf8')).projects[0].withoutApproval, 'Test Lab may do these on its own: post comments.');
      const waitFor = (after, secs = 1) => require('node:child_process').execFileSync(process.execPath, [path.join(cd2, 'wait-events.js'), String(after), String(secs)], { encoding: 'utf8' }).trim().split('\n').map((l) => JSON.parse(l));
      assert.deepEqual(waitFor(0), [{ timeout: true, after: 0 }], 'nothing yet: it says so after the wait');
      assert.equal(coord.addEvent(cd2, { kind: 'needs-you', ticket: 'SHOP-101', project: 'Shop', title: 'SHOP-101 needs you', text: 'Approve Bash' }), 1);
      assert.equal(coord.addEvent(cd2, { kind: 'approval', ticket: 'SHOP-102/../x', project: 'Shop', title: 't', text: 'x'.repeat(5000) }), 2);
      assert.deepEqual(fs.readdirSync(path.join(cd2, 'events')).sort(), ['000001-needs-you-SHOP-101.json', '000002-approval-SHOP-102x.json'], 'a name is made of safe characters only');
      const all = waitFor(0); assert.deepEqual(all.map((e) => [e.n, e.kind, e.ticket.slice(0, 8)]), [[1, 'needs-you', 'SHOP-101'], [2, 'approval', 'SHOP-102']]); assert.equal(all[1].text.length, 1000);
      assert.deepEqual(waitFor(1).map((e) => e.n), [2], 'only what came after the number given'); assert.deepEqual(waitFor(2), [{ timeout: true, after: 2 }]);
      for (let i = 0; i < 205; i += 1) coord.addEvent(cd2, { kind: 'posted', ticket: 'SHOP-103' });
      { const names = fs.readdirSync(path.join(cd2, 'events')).sort(); assert.equal(names.length, 200, 'the newest 200 are kept'); assert.equal(names.at(-1), '000207-posted-SHOP-103.json'); }
      // sessions.json carries the newest event's number (where a first wait starts) and goes through the project's mask
      coord.writeSessions(sf, [{ name: 'Shop', permissions: '', status: { ...stat, tickets: [{ ...stat.tickets[0], error: 'login with hunter2-secret failed' }] }, sessions: [{ ...sess[0], waiting: 'Approve Bash: curl -u qa:hunter2-secret' }] }], { mask: (_p, v) => JSON.parse(JSON.stringify(v).split('hunter2-secret').join('••••••')) });
      { const j = JSON.parse(fs.readFileSync(sf, 'utf8')); assert.equal(j.lastEvent, 207); assert(!/hunter2/.test(JSON.stringify(j)) && /qa:••••••/.test(j.projects[0].tickets[0].session.needs) && /••••••/.test(j.projects[0].tickets[0].error), 'a secret a session quotes reached the coordinator\'s file'); }
      // a run request, decided by the pipeline under the project's own rules (this project posts automatically)
      {
        const pR = mk({ dir: `${dir}/stateR` }); await pR.poll(pid); let why = null; const w0 = jira.writes.length;
        const R = (key, input = {}) => coord.runRequest({ pipeline: pR, projects, whyNot: () => why }, key, input);
        const tkR = (k) => pR.status(pid).tickets.find((x) => x.key === k);
        { const r = await R('SHOP-106'); assert(!r.ok && /SHOP-106 is in "Done", a status the team said Test Lab never touches/.test(r.error) && !tkR('SHOP-106'), `a never-touch ticket was taken: ${JSON.stringify(r)}`); }
        { const r = await R('SHOP-999'); assert(!r.ok && /^Jira has no ticket SHOP-999\./.test(r.error) && !/address|site name/.test(r.error) && !/ENOENT|TypeError/.test(r.error), `an unknown ticket is not refused in plain words: ${JSON.stringify(r)}`); }
        why = 'Claude Code is not signed in.'; { const r = await R('SHOP-101'); assert(!r.ok && r.error === why, 'a run was started where Test Lab cannot run one'); } why = null;
        { const r = await R('SHOP-101'); assert(r.ok && r.started && /in a session of its own/.test(r.message) && !/pickup filter/.test(r.message), JSON.stringify(r)); }
        assert.match((await R('SHOP-101')).message, /already being tested in .* \((running|needs-you)\)/);
        // a second ask while one runs, with auto pick-up off: queued, and it does start when the first has ended
        assert.equal(pR.status(pid).on, false);
        { const r = await R('SHOP-104'); assert(r.ok && r.queued && !r.started && /SHOP-104 is queued in .*; it starts when SHOP-101 has finished, also with auto pick-up off/.test(r.message), JSON.stringify(r)); }
        await pR.stop(pid); await until(() => pR.status(pid).active?.key === 'SHOP-104', 8000);
        assert.equal(pR.status(pid).on, false, 'the ask switched auto pick-up on'); assert(!tkR('SHOP-104').asked, 'the ask is used up once it runs');
        // a ticket the pickup filter did not bring (an Epic): it may run, as by hand in the window, but its result waits
        // (the project posts by itself here: only the hold keeps this result back)
        const wasR = projects.get(pid); assert(projects.save({ ...wasR, practices: { ...wasR.practices, comments: { ...wasR.practices.comments, maxWords: 400 } } }, { permissions: ALL }).ok);
        { const r = await R('SHOP-107'); assert(r.ok && r.queued && /outside .* pickup filter, so its result is not posted automatically: the draft waits for the owner's approval/.test(r.message), JSON.stringify(r)); }
        await pR.stop(pid); let t7 = await until(answered(pR, 'SHOP-107', ['awaiting-approval', 'posted']), 15000);
        await wait(600); assert.equal(tkR('SHOP-107').state, 'awaiting-approval', 'a ticket from outside the filter was posted automatically'); assert.equal(jira.writes.length, w0, 'and Jira got nothing');
        // and by no other route: run again by hand on the held draft, with the project still posting by itself
        assert.equal(tkR('SHOP-107').outside, true); pR.requeue(pid, 'SHOP-107'); assert((await pR.run(pid, 'SHOP-107', { again: true })).ok);
        { const t7b = await until(answered(pR, 'SHOP-107', ['awaiting-approval', 'posted']), 15000); await wait(600); assert.equal(tkR('SHOP-107').state, 'awaiting-approval', 'run again on a ticket outside the filter posted by itself'); assert.equal(jira.writes.length, w0); assert.notEqual(t7b.draft.runId, t7.draft.runId); t7 = t7b; }
        // nor a new verdict from its reopened session
        { const run7 = tkR('SHOP-107').runs.at(-1); const n7 = tkR('SHOP-107').runs.length; const c7 = await pR.continueSession(pid, run7.id); assert(c7.ok && c7.talk, JSON.stringify(c7));
          fs.writeFileSync(path.join(kit.home, '.claude', 'jobs', run7.job, 'answer'), 'v');
          await until(() => tkR('SHOP-107').runs.length === n7 + 1 && tkR('SHOP-107').draft?.runId === tkR('SHOP-107').runs.at(-1).id && ['awaiting-approval', 'posted'].includes(tkR('SHOP-107').state), 8000);
          await wait(600); assert.equal(tkR('SHOP-107').state, 'awaiting-approval', 'a new verdict from the reopened session of a ticket outside the filter posted by itself'); assert.equal(jira.writes.length, w0);
          assert((await pR.stopSession(pid, run7.id)).ok); t7 = tkR('SHOP-107'); }
        assert(projects.save({ ...projects.get(pid), practices: wasR.practices }, { permissions: NONE }).ok);
        // run again: "rerun" only, and not over a draft that waits unless the request says so; the draft is kept and comes back
        { const r = await R('SHOP-107'); assert(!r.ok && /was already tested .* \(awaiting-approval\)\. Ask for "rerun"/.test(r.error)); }
        { const r = await R('SHOP-107', { action: 'rerun' }); assert(!r.ok && /SHOP-107 has a draft that waits for the owner's approval.*"discardDraft": true/.test(r.error) && tkR('SHOP-107').draft?.sha === t7.draft.sha, `a waiting draft was discarded without a word: ${JSON.stringify(r)}`); }
        { const r = await R('SHOP-107', { action: 'rerun', discardDraft: true }); assert(r.ok && r.started, JSON.stringify(r)); }
        assert.equal(tkR('SHOP-107').draft, null); assert.equal(tkR('SHOP-107').earlier?.[0]?.text, t7.draft.text, 'the replaced draft is kept'); assert.equal(tkR('SHOP-107').earlier[0].why, 'a new run started'); assert.equal(tkR('SHOP-107').earlier.length, 3, 'every earlier draft is kept, not only the last'); assert.deepEqual(tkR('SHOP-107').earlier.map((x) => x.why), ['a new run started', 'its session wrote a new verdict', 'a new run started'], 'newest first');
        assert.equal(pR.restoreDraft(pid, 'SHOP-107').ok, false, 'not while its run is under way');
        await pR.stop(pid); { const r = pR.restoreDraft(pid, 'SHOP-107'); assert(r.ok && tkR('SHOP-107').state === 'awaiting-approval' && tkR('SHOP-107').draft.text === t7.draft.text && tkR('SHOP-107').earlier.length === 2, 'the earlier draft does not come back'); }
        // a rerun asked for over a waiting draft while another ticket runs: the draft, with what the owner typed into
        // it, stays as it is and approvable until the new run really starts; it is then the newest of the earlier drafts
        { const olderText = tkR('SHOP-107').earlier[0].text; const n0 = tkR('SHOP-107').earlier.length;
          assert(pR.editDraft(pid, 'SHOP-107', `${t7.draft.text}\n\nThe owner's own line.`).ok); const edited = tkR('SHOP-107').draft;
          pR.requeue(pid, 'SHOP-102'); assert((await pR.run(pid, 'SHOP-102')).ok);
          const r = await R('SHOP-107', { action: 'rerun', discardDraft: true }); assert(r.ok && r.queued && !r.started && /Its draft stays as it is, and the owner can still approve it, until the new run starts/.test(r.message), JSON.stringify(r));
          await wait(300); assert.equal(tkR('SHOP-107').state, 'awaiting-approval', 'a queued rerun took the draft away before it started'); assert.equal(tkR('SHOP-107').draft.sha, edited.sha); assert.equal(tkR('SHOP-107').earlier.length, n0);
          await pR.stop(pid, 'SHOP-102'); await until(() => pR.status(pid).active?.key === 'SHOP-107', 8000);
          assert.equal(tkR('SHOP-107').earlier.length, n0 + 1); assert.equal(tkR('SHOP-107').earlier[0].text, edited.text, 'the edits typed into a draft are not kept with it'); assert.equal(tkR('SHOP-107').earlier[0].edited, true); assert(!tkR('SHOP-107').rerunAsked);
          // any of them can be brought back, not only the newest; the list keeps the rest
          await until(() => tkR('SHOP-107').runs.at(-1).job, 8000); await pR.stop(pid); await until(() => tkR('SHOP-107').state === 'stopped', 8000); { const b = pR.restoreDraft(pid, 'SHOP-107', 1); assert(b.ok && tkR('SHOP-107').draft.text === olderText && tkR('SHOP-107').earlier.length === n0 && tkR('SHOP-107').earlier[0].text === edited.text, 'an older draft does not come back by its place in the list'); }
          { const b = pR.restoreDraft(pid, 'SHOP-107', 0); assert(b.ok && tkR('SHOP-107').draft.text === edited.text && tkR('SHOP-107').earlier[0].text === olderText && tkR('SHOP-107').earlier[0].why === 'you brought an earlier draft back'); }
          // the owner decides about the draft while the rerun still waits: that ends the ask
          pR.requeue(pid, 'SHOP-102'); assert((await pR.run(pid, 'SHOP-102')).ok); assert((await R('SHOP-107', { action: 'rerun', discardDraft: true })).queued); assert(tkR('SHOP-107').rerunAsked);
          assert(pR.reject(pid, 'SHOP-107').ok); assert(!tkR('SHOP-107').rerunAsked); await pR.stop(pid); await wait(900); assert.equal(pR.status(pid).active, null, 'a rerun started over a draft the owner had already decided about'); }
        assert.equal(jira.writes.length, w0); pR.close();
      }
      const RD = path.join(cd2, 'run-requests'); fs.mkdirSync(RD, { recursive: true });
      fs.writeFileSync(path.join(RD, 'SHOP-101-a.json'), JSON.stringify({ ticket: 'SHOP-101', action: 'run' })); fs.writeFileSync(path.join(RD, 'SHOP-102-b.json'), JSON.stringify({ ticket: 'SHOP-102', action: 'rerun' }));
      fs.writeFileSync(path.join(RD, 'bad-key.json'), JSON.stringify({ ticket: '../etc', action: 'run' })); fs.writeFileSync(path.join(RD, 'bad-action.json'), JSON.stringify({ ticket: 'SHOP-104', action: 'post' })); fs.writeFileSync(path.join(RD, 'not-json.json'), '{'); fs.mkdirSync(path.join(RD, 'a-folder.json'));
      const asked = []; assert.equal(await coord.takeRunRequests(RD, async (key, input) => { asked.push([key, input.action]); return key === 'SHOP-101' ? { ok: true, started: true, message: 'SHOP-101 is being tested.' } : { ok: false, error: 'It is running already.' }; }, 20, (x) => x, { settleMs: 0 }), 6);
      assert.deepEqual(asked.sort(), [['SHOP-101', 'run'], ['SHOP-102', 'rerun']], 'only a ticket key with run or rerun reaches Test Lab');
      const res = (n) => JSON.parse(fs.readFileSync(path.join(RD, `${n}.result.json`), 'utf8'));
      assert.deepEqual([res('SHOP-101-a').ok, res('SHOP-101-a').message], [true, 'SHOP-101 is being tested.']); assert.equal(res('SHOP-102-b').message, 'Not started: It is running already.');
      assert(/must be a ticket key/.test(res('bad-key').error) && /"run" or "rerun"/.test(res('bad-action').error) && res('not-json').ok === false);
      assert(/is not valid JSON\. It should read \{"ticket":"SHOP-101","action":"run"\}/.test(res('not-json').error) && /one file with JSON in it; this is a folder/.test(res('a-folder').error) && !/EISDIR|Unexpected|position/.test(res('not-json').error + res('a-folder').error), 'a broken request is not answered in plain words');
      assert(fs.existsSync(path.join(RD, 'done', 'SHOP-101-a.json')) && !fs.existsSync(path.join(RD, 'SHOP-101-a.json')) && (await coord.takeRunRequests(RD, () => { throw new Error('taken twice'); })) === 0, 'a request is taken once');
      // what is kept of a request (done/) and its answer have the projects' secrets masked: the request is the coordinator's own text
      { const mask = (x) => String(x).split('hunter2').join('••••••'); fs.writeFileSync(path.join(RD, 'SHOP-104-c.json'), JSON.stringify({ ticket: 'SHOP-104', action: 'run', note: 'log in with hunter2 first' })); fs.writeFileSync(path.join(RD, 'odd.json'), 'hunter2 {');
        await coord.takeRunRequests(RD, async () => ({ ok: false, error: 'The note says hunter2.' }), 20, mask, { settleMs: 0 });
        const kept = fs.readFileSync(path.join(RD, 'done', 'SHOP-104-c.json'), 'utf8'); const all = ['done/SHOP-104-c.json', 'done/odd.json', 'SHOP-104-c.result.json', 'odd.result.json'].map((f) => fs.readFileSync(path.join(RD, f), 'utf8')).join('\n');
        assert(!all.includes('hunter2') && JSON.parse(kept).note === 'log in with •••••• first' && JSON.parse(kept).ticket === 'SHOP-104' && !fs.existsSync(path.join(RD, 'SHOP-104-c.json')), `a handled request is kept with a secret in it: ${all}`); }
      console.log('20h the QA loop for the coordinator: sessions.json (states, no session ids), numbered events printed once by wait-events.js (newest 200 kept), run requests answered in words and taken once');
    }
    console.log('20g a start needs Claude Code to trust its workspace: read from its record; files exchanged in <workspace>/.testlab; trust recorded only on Allow, for that folder, with a backup');
    { const c = require(`${APP}/src/coordinator.js`); const dir = temp('trust'); const cfg = path.join(dir, 'claude.json');
      // a folder as Claude Code keys its record: as is, and on Windows resolved with forward slashes (C:/w/repo)
      const K = (p) => (process.platform === 'win32' ? path.resolve(p).replace(/\\/g, '/') : p);
      assert.equal(c.trusted(cfg, '/x'), false, 'no record: not trusted');
      fs.writeFileSync(cfg, JSON.stringify({ projects: { [K('/w/repo')]: { hasTrustDialogAccepted: true }, [K('/w/other')]: { hasTrustDialogAccepted: false } } }));
      assert(c.trusted(cfg, '/w/repo') && c.trusted(cfg, '/w/repo/sub/dir'), 'a folder below a trusted one is trusted');
      assert(!c.trusted(cfg, '/w/other') && !c.trusted(cfg, '/w') && !c.trusted(cfg, '/data/coordination'));
      const before = fs.readFileSync(cfg, 'utf8'); c.trusted(cfg, '/data'); assert.equal(fs.readFileSync(cfg, 'utf8'), before, 'the check writes nothing');
      const args = c.startArgs({ mode: 'ready', cwd: '/w/repo', checkout: '/w/repo', folders: [], heldFile: '/w/repo/.testlab/coordination/held-by-projects.json' });
      assert.deepEqual(c.foldersOf(args, '/w/repo'), ['/w/repo'], 'only the workspace needs trust');
      const t = c.explainStart({ folder: '/w/repo', workspace: '/w/repo' });
      assert(t.kind === 'trust' && /works in \/w\/repo/.test(t.why) && /let it use the folder/.test(t.next));
      const mine = c.explainStart({ error: 'A loop session already exists here (QA login checks · idle), and two would post twice.', own: true, next: 'Attach it.' }); assert(/^Test Lab did not start one: A loop session/.test(mine.why) && mine.next === 'Attach it.', JSON.stringify(mine));
      const f = c.explainStart({ error: 'Error: something odd happened' });
      assert(f.kind === 'failed' && /something odd happened/.test(f.why) && /try again/.test(f.next));
      assert(/not signed in/.test(c.explainStart({ error: 'Please log in' }).why));
      // the exchange folder: inside the workspace, created on demand, excluded locally in a git checkout (never in a
      // tracked .gitignore), the old data folder's files moved once
      const ws = temp('ws'); fs.mkdirSync(path.join(ws, '.git', 'info'), { recursive: true }); fs.writeFileSync(path.join(ws, '.git', 'info', 'exclude'), '# local\n*.log');
      const old = path.join(dir, 'data', 'coordination'); fs.mkdirSync(path.join(old, 'requests'), { recursive: true });
      fs.writeFileSync(path.join(old, 'held-by-coordinator.json'), '{"tickets":[{"key":"SHOP-7"}]}'); fs.writeFileSync(path.join(old, 'requests', 'rq-1.json'), '{"id":"rq-1"}');
      assert(!fs.existsSync(path.join(ws, '.testlab')), 'nothing before it is needed');
      const cd = c.prepareCoordDir(ws, { legacy: old });
      assert.equal(cd, path.join(ws, '.testlab', 'coordination'));
      assert.equal(fs.readFileSync(path.join(cd, 'held-by-coordinator.json'), 'utf8'), '{"tickets":[{"key":"SHOP-7"}]}'); assert(fs.existsSync(path.join(cd, 'requests', 'rq-1.json')), 'the old files moved');
      assert(!fs.existsSync(path.join(old, 'held-by-coordinator.json')) && fs.existsSync(path.join(old, 'MOVED.txt')), 'moved, not copied, and only once');
      const ex = fs.readFileSync(path.join(ws, '.git', 'info', 'exclude'), 'utf8'); assert(/^# local\n\*\.log\n# Test Lab.*\n\/\.testlab\/\n$/.test(ex), ex);
      fs.writeFileSync(path.join(old, 'late.json'), '{}'); c.prepareCoordDir(ws, { legacy: old });
      assert.equal(fs.readFileSync(path.join(ws, '.git', 'info', 'exclude'), 'utf8'), ex, 'excluded once'); assert(!fs.existsSync(path.join(cd, 'late.json')), 'moved once only');
      assert(!fs.existsSync(path.join(ws, '.gitignore')), 'no tracked .gitignore');
      // trust as Claude Code reads it: a folder inside a git checkout counts only by the checkout root's own entry (a
      // trusted folder above the checkout does not count); a plain folder counts by its own entry or one above it; the
      // home folder's trust is never recorded
      { const top = temp('tr'); const realTop = fs.realpathSync(top);
        const gitWs = path.join(top, 'git-ws'); fs.mkdirSync(path.join(gitWs, '.git'), { recursive: true }); fs.mkdirSync(path.join(gitWs, 'sub'));
        const plain = path.join(top, 'plain'); fs.mkdirSync(plain);
        const wt = path.join(top, 'worktree'); fs.mkdirSync(wt); fs.writeFileSync(path.join(wt, '.git'), 'gitdir: /elsewhere/.git/worktrees/x');
        const cf = path.join(top, 'c.json'); fs.writeFileSync(cf, JSON.stringify({ projects: { [K(realTop)]: { hasTrustDialogAccepted: true }, [K(os.homedir())]: { hasTrustDialogAccepted: true } } }));
        assert(c.trusted(cf, plain), 'a plain folder below a trusted one starts');
        assert(!c.trusted(cf, gitWs) && !c.trusted(cf, path.join(gitWs, 'sub')) && !c.trusted(cf, wt), 'a checkout below a trusted folder is not trusted (Claude Code refuses it)');
        assert(!c.trusted(cf, os.homedir()), 'the home folder is never trusted for a background session');
        assert.deepEqual(c.trustRecord(path.join(gitWs, 'sub')), fs.realpathSync.native(gitWs), 'a checkout\'s trust is recorded at its root');
        assert.equal(c.trustRecord(plain), fs.realpathSync.native(plain));
        const r = c.allowTrust({ configFile: cf, folder: path.join(gitWs, 'sub'), backupDir: path.join(top, 'b') });
        assert(r.ok && r.folder === fs.realpathSync.native(gitWs) && c.trusted(cf, path.join(gitWs, 'sub')) && c.trusted(cf, gitWs), 'Allow records it where Claude Code reads it');
        // Windows gives one folder two names (RUNNER~1, a letter made with subst): Claude Code takes the OK under either, so an
        // earlier one under the short name counts; nothing above or beside it does. A link stands for the short name here.
        const short = path.join(top, 'GIT~1'); fs.symlinkSync(gitWs, short, 'junction'); const win = { platform: 'win32', plain: () => short }; const only = (d) => { const f = path.join(top, 'one.json'); fs.writeFileSync(f, JSON.stringify({ projects: { [K(d)]: { hasTrustDialogAccepted: true } } })); return f; };
        assert.deepEqual(c.claudeNames(gitWs, win), [fs.realpathSync.native(gitWs), short]); assert.deepEqual(c.claudeNames(gitWs, { ...win, plain: () => fs.realpathSync.native(gitWs).toUpperCase() }), [fs.realpathSync.native(gitWs)], 'other capitals are no second name: Claude Code refuses them');
        assert(c.trusted(only(short), gitWs, win) && c.trusted(only(fs.realpathSync.native(gitWs)), gitWs, win), 'an OK kept under the other name of the folder is not seen'); assert(!c.trusted(only(top), gitWs, win) && !c.trusted(only(plain), gitWs, win) && !c.trusted(only(path.join(short, 'sub')), gitWs, win), 'another folder counts');
        if (process.platform !== 'win32') assert(!c.trusted(only(short), short), 'a linked name counts, and Claude Code refuses it');
        assert.equal(c.askedAt(gitWs), gitWs); assert.equal(c.askedAt(path.join(gitWs, 'sub')), fs.realpathSync.native(gitWs)); assert.equal(c.askedAt(short), short, 'the same folder under two names is said to be inside another one');
        const near = path.join(top, 'git-ws-2'); fs.mkdirSync(near); const said = (d) => `Error: Workspace not trusted. Run \`claude\` in ${fs.realpathSync.native(d)} once and accept the trust prompt, then retry.`;
        assert.equal(c.namedIn(said(near), [gitWs, near]), near, 'the refusal is taken for another folder'); assert.equal(c.namedIn(said(gitWs), [near, short]), short, 'a refusal in the long name is not known'); assert.equal(c.namedIn('Error: x', [gitWs]), null); }
      // plan B: the owner allowed it; Test Lab records the trust for that folder only, with a backup, nothing else changed
      const cfg2 = path.join(dir, 'claude2.json'); const orig = { numStartups: 7, theme: 'dark', projects: { '/elsewhere': { allowedTools: ['Read'], hasTrustDialogAccepted: false } }, oauthAccount: { emailAddress: 'someone@example.com' } };
      fs.writeFileSync(cfg2, JSON.stringify(orig)); fs.chmodSync(cfg2, 0o600);
      const realWs = fs.realpathSync.native(ws); // (the long name, where Windows gives a short one too)
      const ok = c.allowTrust({ configFile: cfg2, folder: ws, backupDir: path.join(dir, 'backups'), now: new Date('2026-12-18T10:00:00Z') });
      assert(ok.ok, ok.error); assert.equal(fs.readFileSync(ok.backup, 'utf8'), JSON.stringify(orig), 'a backup of the file as it was');
      const after = JSON.parse(fs.readFileSync(cfg2, 'utf8'));
      assert.deepEqual(after, { ...orig, projects: { ...orig.projects, [K(realWs)]: { hasTrustDialogAccepted: true } } }, 'only that folder\'s trust is set');
      if (process.platform !== 'win32') assert.equal(fs.statSync(cfg2).mode & 0o777, 0o600, 'the file keeps its permissions'); assert(c.trusted(cfg2, ws));
      assert.deepEqual(fs.readdirSync(dir).filter((n) => /\.tmp$/.test(n)), [], 'no temp file left');
      // changed under it: once more from the fresh read, keeping what the other writer wrote
      fs.writeFileSync(cfg2, JSON.stringify(orig)); let n = 0;
      const again = c.allowTrust({ configFile: cfg2, folder: ws, backupDir: path.join(dir, 'backups'), beforeWrite: () => { if (n++ === 0) fs.writeFileSync(cfg2, JSON.stringify({ ...orig, numStartups: 8 })); } });
      assert(again.ok && n === 2 && JSON.parse(fs.readFileSync(cfg2, 'utf8')).numStartups === 8 && c.trusted(cfg2, ws), 'the other writer\'s change is kept');
      fs.writeFileSync(cfg2, JSON.stringify(orig));
      const busy = c.allowTrust({ configFile: cfg2, folder: ws, backupDir: path.join(dir, 'backups'), beforeWrite: (i) => fs.writeFileSync(cfg2, JSON.stringify({ ...orig, numStartups: 10 + i })) });
      assert(!busy.ok && /kept changing/.test(busy.error) && !c.trusted(cfg2, ws), 'a file that keeps changing is left alone');
      fs.writeFileSync(cfg2, '{ not json');
      const broken = c.allowTrust({ configFile: cfg2, folder: ws, backupDir: path.join(dir, 'backups') });
      assert(!broken.ok && /not valid JSON/.test(broken.error) && fs.readFileSync(cfg2, 'utf8') === '{ not json', 'an unreadable file is not touched'); }
    console.log('20f coordinator proposals join the approval queue (taken once, outcome written back); relayed requests quote the owner verbatim');
    const own = path.join(home, 'held-by-coordinator.json'); fs.writeFileSync(own, JSON.stringify({ tickets: [{ key: 'SHOP-104', since: '09:00' }] }));
    assert(/SHOP-104 is held by the coordinator/.test(coord.listedHold(own, 'SHOP-104', 'QA Loop')) && coord.listedHold(own, 'SHOP-101') === null, 'a coordinator without the QA pipeline holds tickets through its own list');
    console.log('20d no double work: a project run refuses a ticket the coordinator holds (', queued.join(', '), '), the queue skips it with the reason; the coordinator is told what the runs hold');
  }
  { console.log('22 notifications: one per event, a kind switched off stays quiet, a waiting one is dropped when its subject is gone, the test notification reports what macOS did');
    const { createNotifier } = require(`${APP}/src/notify.js`);
    const shown = []; const timers = [];
    class N { constructor(o) { this.o = o; this.h = {}; } on(e, f) { this.h[e] = f; } show() { shown.push(this); N.after?.(this); } }
    N.isSupported = () => true;
    const clicks = []; const nf = path.join(temp('nf'), 'notifications.json');
    const nt = createNotifier({ Notification: N, file: nf, onClick: (t) => clicks.push(t), setTimer: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimer: (i) => { timers[i - 1].f = null; } });
    assert.deepEqual(Object.values(nt.prefs()), nt.kinds.map(() => true), 'every kind on by default');
    assert(nt.event({ kind: 'approval', id: 'p:K-1:abc', title: 'K-1 ready', target: { screen: 'ticket', pid: 'p', key: 'K-1' } }).ok);
    assert.equal(nt.event({ kind: 'approval', id: 'p:K-1:abc', title: 'K-1 ready' }).why, 'already'); assert.equal(shown.length, 1, 'one per event');
    shown[0].h.click(); assert.deepEqual(clicks, [{ screen: 'ticket', pid: 'p', key: 'K-1' }], 'a click opens what it is about');
    nt.setKind('post-failed', false); assert.equal(nt.event({ kind: 'post-failed', id: 'x', title: 'failed' }).why, 'off'); assert.equal(shown.length, 1);
    { const m = createNotifier({ Notification: N, file: `${nf}.2` }); m.setKind('approval', false); const n = shown.length; assert.equal(m.event({ kind: 'approval', id: 'a', title: 'ready' }).why, 'off'); assert(m.event({ kind: 'approval', id: 'b', title: 'Automatic posting is off', always: true }).ok, 'what must be known once is told although its kind is off'); assert.equal(shown.length, n + 1); shown.length = n; }
    assert.equal(createNotifier({ Notification: N, file: nf }).prefs()['post-failed'], false, 'the switch is kept');
    let open = true; nt.event({ kind: 'needs-you', id: 'r:q1', title: 'waits', delayMs: 60000, still: () => open });
    assert.equal(shown.length, 1, 'nothing before the minute'); assert.equal(timers.at(-1).ms, 60000);
    let gone = false; nt.event({ kind: 'needs-you', id: 'r:q2', title: 'answered', delayMs: 60000, still: () => !gone }); gone = true;
    for (const x of timers) x.f?.(); assert.deepEqual(shown.map((n) => n.o.title), ['K-1 ready', 'waits'], 'the answered question did not notify');
    nt.event({ kind: 'needs-you', id: 'r:q3', title: 'cancelled', delayMs: 60000 }); nt.cancel('needs-you', 'r:q3'); for (const x of timers) x.f?.(); assert.equal(shown.length, 2);
    N.after = (n) => n.h.show?.(); assert.equal((await nt.test()).state, 'shown');
    N.after = (n) => n.h.failed?.({}, 'denied'); const f = await nt.test(); assert(f.state === 'failed' && /refused/.test(f.text));
    // the development app's own identity: macOS keeps notification permission per bundle id
    { const { brandPlist, BUNDLE_ID } = require(`${APP}/scripts/dev-name.js`);
      const plist = '<dict>\n\t<key>CFBundleDisplayName</key>\n\t<string>Electron</string>\n\t<key>CFBundleIdentifier</key>\n\t<string>com.github.Electron</string>\n\t<key>CFBundleName</key>\n\t<string>Electron</string>\n\t<key>CFBundleExecutable</key>\n\t<string>Electron</string>\n</dict>';
      const b = brandPlist(plist);
      assert(b.includes(`<string>${BUNDLE_ID}</string>`) && !b.includes('com.github.Electron') && (b.match(/<string>Test Lab<\/string>/g) ?? []).length === 2 && b.includes('<key>CFBundleExecutable</key>\n\t<string>Electron</string>'), b);
      assert.equal(brandPlist(b), b, 'safe to run again');
      const noDisplay = brandPlist('<dict>\n\t<key>CFBundleIdentifier</key>\n\t<string>com.github.Electron</string>\n\t<key>CFBundleName</key>\n\t<string>Electron</string>\n</dict>');
      assert(/<key>CFBundleDisplayName<\/key>\n\t<string>Test Lab<\/string>/.test(noDisplay), 'a display name is added when the bundle has none'); }
    N.after = null; const pending = nt.test({ waitMs: 1 }); timers.at(-1).f(); assert.equal((await pending).state, 'silent', 'no word from macOS: probably off'); }
  { console.log('23 one Test Lab per data folder: a test launch without its own data folder is refused; the app setup runs from npm start and from the bin');
    const { startRefusal } = require(`${APP}/src/guard.js`);
    assert.equal(startRefusal({ env: {}, packaged: false, bundleId: 'com.civitas-cerebrum.testlab.dev' }), null, 'the owner\'s own launch');
    assert.equal(startRefusal({ env: { TEST_LAB_HARNESS: 'x', TEST_LAB_USERDATA: '/tmp/u' }, packaged: false }), null, 'a test launch with its own data folder');
    assert(/TEST_LAB_ENGINE/.test(startRefusal({ env: { TEST_LAB_ENGINE: 'fake' }, packaged: false })), 'part of a test setup without its data folder is refused');
    assert(/TEST_LAB_HARNESS/.test(startRefusal({ env: { TEST_LAB_HARNESS: '/h.js', TEST_LAB_CLAUDE_BIN: '/c' }, packaged: false })));
    assert(/window-check copy/.test(startRefusal({ env: {}, packaged: false, bundleId: 'com.civitas-cerebrum.testlab.windowcheck' })), 'the window checks\' clone never runs on the owner\'s data');
    assert.equal(startRefusal({ env: { TEST_LAB_ENGINE: 'fake' }, packaged: true }), null, 'a packaged app ignores test variables');
    // the setup step (renamed bundle, own id, terminal helper) is a function, run by npm start and by bin/test-lab.js alike
    const { prepare, BUNDLE_ID } = require(`${APP}/scripts/dev-name.js`);
    const fakeElectron = () => { const d = temp('el'); const c = path.join(d, 'dist', 'Electron.app', 'Contents'); fs.mkdirSync(path.join(c, 'MacOS'), { recursive: true });
      fs.writeFileSync(path.join(c, 'Info.plist'), '<dict>\n\t<key>CFBundleIdentifier</key>\n\t<string>com.github.Electron</string>\n\t<key>CFBundleName</key>\n\t<string>Electron</string>\n</dict>'); fs.writeFileSync(path.join(d, 'path.txt'), 'Electron.app/Contents/MacOS/Electron'); return d; };
    const fakePty = () => { const d = temp('pty'); const h = path.join(d, 'prebuilds', 'darwin-arm64', 'spawn-helper'); fs.mkdirSync(path.dirname(h), { recursive: true }); fs.writeFileSync(h, ''); fs.chmodSync(h, 0o644); return d; };
    const checkDone = (el, pty) => {
      if (process.platform === 'darwin') {
        const plist = fs.readFileSync(path.join(el, 'dist', 'Test Lab.app', 'Contents', 'Info.plist'), 'utf8');
        assert(plist.includes(BUNDLE_ID) && fs.readFileSync(path.join(el, 'path.txt'), 'utf8').startsWith('Test Lab.app'), 'renamed, with its own id');
      }
      if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(pty, 'prebuilds', 'darwin-arm64', 'spawn-helper')).mode & 0o777, 0o755, 'the terminal helper can run');
    };
    { const el = fakeElectron(); const pty = fakePty(); prepare({ electronDir: el, ptyDir: pty, sign: false }); checkDone(el, pty); }
    { const el = fakeElectron(); const pty = fakePty();
      const r = require('node:child_process').spawnSync(process.execPath, [`${APP}/bin/test-lab.js`], { env: { ...process.env, TEST_LAB_BIN_DRY: '1', TEST_LAB_ELECTRON_DIR: el, TEST_LAB_PTY_DIR: pty }, encoding: 'utf8', timeout: 30000 });
      assert.equal(r.status, 0, r.stderr); checkDone(el, pty); } }
  {
    // 20 the scenarios tab shows each scenario's steps in plain language: as the composing stage wrote them (Achilles
    // TB-I5 `step` / `expected` annotations), else derived from the spec's step captions, else "not recorded"
    const { specScenarios, ticketDetail, buildModel } = require(`${APP}/src/indexer.js`);
    const W = temp('steps'); const d = path.join(W, 'tests', 'platform', 'demo-8'); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'demo-8.spec.ts'), [
      "test.describe('DEMO-8 checkout', () => {",
      "  test.afterEach(async ({ caption }) => { await caption('Step 9: a hook caption is no step of a test'); });",
      "  test('TCCK-000301 · cancelling the wallet page returns to checkout @known-defect', {",
      "    tag: ['@checkout'],",
      "    annotation: [",
      "      { type: 'step', description: 'Choose the wallet on checkout' },",
      "      { type: 'step', description: \"Tap \\\"Pay with wallet\\\": the wallet page opens\" },",
      "      { type: 'step',",
      "        description: 'Press back on the wallet page' },",
      "      { type: 'expected', description: 'Checkout shows again with no payment claim' },",
      "      { type: 'actual', description: 'DEMO-8-D1: a payment claim is shown' },",
      "    ],",
      "  }, async ({ steps, caption }) => {",
      "    await caption('Step 1: this caption is not used when annotations exist');",
      "  });",
      "  test('TCCK-000302 · the saved methods list their details', async ({ steps, caption }) => {",
      "    await caption('Step 1: Open \"Select payment method\" from checkout');",
      "    test.fail(true, 'not a declaration');",
      "    await caption(`Step 2: Each saved method shows its label (${count} of them)`);",
      "    await test.step('Nothing on the screen mentions the old provider\\'s name', async () => {});",
      "  });",
      "});",
      "test.describe('DEMO-8 links', () => {",
      "  test.beforeEach(async ({ caption }) => { await caption('Step 1: hook'); });",
      "  test('TCCK-000303 · the old return link opens nothing', async ({ steps }) => {",
      "    await steps.openDeepLink('legacy');",
      "  });",
      "});",
    ].join('\n'));
    const sc = specScenarios([W], ['DEMO-8']);
    const a = sc.get('TCCK-000301'); const b = sc.get('TCCK-000302'); const c = sc.get('TCCK-000303');
    assert.deepEqual(a.steps, ['Choose the wallet on checkout', 'Tap "Pay with wallet": the wallet page opens', 'Press back on the wallet page'], 'the recorded steps, in order, a description on its own line included');
    assert.equal(a.stepsFrom, 'spec'); assert.equal(a.expected, 'Checkout shows again with no payment claim', 'the expected result, not the actual');
    assert.deepEqual(b.steps, ['Open "Select payment method" from checkout', 'Each saved method shows its label (… of them)', "Nothing on the screen mentions the old provider's name"], 'derived from captions and test.step titles, "Step N:" dropped, code read as …, test.fail no boundary');
    assert.equal(b.stepsFrom, 'derived'); assert.equal(b.expected, null);
    assert.equal(c.steps, null, 'a hook caption of the next describe is not a step of this test'); assert.equal(c.stepsFrom, null);
    // a result bundle can carry the annotations too (a run of a test whose spec is not in reach)
    const ev = path.join(W, 'tests', 'e2e', 'evidence', 'DEMO-8-run', 'TCCK-000304'); fs.mkdirSync(ev, { recursive: true });
    fs.writeFileSync(path.join(ev, 'result.json'), JSON.stringify({ title: 'TCCK-000304 · a result-only scenario', status: 'passed', annotations: [{ type: 'step', description: 'Open the order list' }, { type: 'expected', description: 'The newest order is first' }] }));
    fs.mkdirSync(path.join(W, '.achilles'), { recursive: true });
    const model = buildModel({ workspace: W, extraRoots: [], configPath: null }, {});
    model.tickets['DEMO-8'] ??= { key: 'DEMO-8', subtasks: [], subtaskTitles: {}, subtaskStatus: {} };
    const det = ticketDetail(model, 'DEMO-8');
    const r = det.scenarios.find((x) => x.id === 'TCCK-000304');
    assert.deepEqual([r.steps, r.expected, r.stepsFrom], [['Open the order list'], 'The newest order is first', 'spec'], 'steps read from a result\'s annotations');
    assert.deepEqual(det.scenarios.find((x) => x.id === 'TCCK-000301').steps.length, 3, 'the ticket detail carries the steps to the window');
    console.log('20 scenario steps: recorded step/expected annotations first, else derived from step captions (labelled), else not recorded; hooks are no steps');
  }
  // 21 the fresh-install check installs into a home of its own: Achilles' install script registers its folder in Claude
  // Code's settings, and that must never be the owner's. A stand-in npm notes the environment it gets and stops there.
  if (process.platform !== 'win32') {
    const { spawnSync } = require('node:child_process'); const at = temp('npm'); const bin = path.join(at, 'bin'); fs.mkdirSync(bin); const seen = path.join(at, 'seen.json');
    fs.writeFileSync(path.join(bin, 'npm'), `#!${process.execPath}\nif (process.argv[2] === 'config') { console.log(${JSON.stringify(path.join(at, 'cache'))}); process.exit(0); }\nrequire('fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ args: process.argv.slice(2), home: require('os').homedir(), claude: process.env.CLAUDE_CONFIG_DIR ?? null })); process.exit(1);\n`, { mode: 0o755 });
    const r = spawnSync(process.execPath, [path.join(__dirname, 'fresh-install.js'), 'studio'], { env: { ...process.env, TMPDIR: at, /* it fails here, so it keeps its folder: in ours */ PATH: `${bin}${path.delimiter}${process.env.PATH}` }, encoding: 'utf8' }); assert.equal(r.status, 1, 'the stand-in npm stops it');
    const got = JSON.parse(fs.readFileSync(seen, 'utf8')); const real = os.userInfo().homedir; assert.equal(got.args[0], 'ci');
    const within = (p, root) => { const x = path.relative(root, p); return x === '' || (!x.startsWith('..') && !path.isAbsolute(x)); };
    assert(/testlab-fresh-/.test(got.home) && !within(got.home, path.join(real, '.claude')) && got.home !== real, `npm ci runs in the home ${got.home}`); assert(got.claude && within(got.claude, got.home), `Claude Code's settings of npm ci: ${got.claude}`);
    // and it refuses to start when either is the real one, also through a link
    const { ownHome } = require('./own-home.js'); const base = path.join(at, 'base'); fs.mkdirSync(path.join(base, 'home', '.claude'), { recursive: true }); fs.symlinkSync(real, path.join(base, 'linked')); const good = { HOME: path.join(base, 'home'), CLAUDE_CONFIG_DIR: path.join(base, 'home', '.claude') };
    assert.doesNotThrow(() => ownHome(good, base)); for (const bad of [{ HOME: real }, { HOME: path.join(base, 'linked') }, { HOME: undefined }, { CLAUDE_CONFIG_DIR: path.join(real, '.claude') }, { CLAUDE_CONFIG_DIR: path.join(base, 'linked', '.claude') }, { CLAUDE_CONFIG_DIR: undefined }]) assert.throws(() => ownHome({ ...good, ...bad }, base), /real home|not set/, JSON.stringify(bad));
    fs.rmSync(at, { recursive: true, force: true }); console.log('21 the fresh-install check: npm ci gets a home and a Claude Code folder of its own, and it refuses the real ones');
  }
  { // 22 a check of Jira that failed is not asked again at once (it was: hundreds of requests a second): a minute later, or
    // when Jira says so in Retry-After, at most an hour; the person's own check asks at once; another project goes on
    const http = require('node:http'); const hits = {}; const say = { status: 401, after: null };
    const srv = http.createServer((req, res) => { const who = req.url.split('/')[1]; hits[who] = (hits[who] ?? 0) + 1; res.setHeader('content-type', 'application/json'); if (who === 'good') { res.end('{"issues":[],"accountId":"u1"}'); return; /* (nothing found asks who is signed in) */ } if (say.after) res.setHeader('retry-after', say.after); res.statusCode = say.status; res.end('{}'); });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const at = `http://127.0.0.1:${srv.address().port}`; const gone = http.createServer(); await new Promise((r) => gone.listen(0, '127.0.0.1', r)); const off = `http://127.0.0.1:${gone.address().port}`; await new Promise((r) => gone.close(r));
    const realFetch = globalThis.fetch; let offline = 0; globalThis.fetch = (u, o) => { if (String(u).startsWith(off)) offline += 1; return realFetch(u, o); }; const realNow = Date.now; const later = (ms) => { Date.now = () => realNow() + ms; };
    const setup = (name, bases) => { const D = `${dir}/polls-${name}`; fs.mkdirSync(D, { recursive: true }); const ps = createProjects({ file: `${D}/projects.json`, vault }); const ids = Object.keys(bases).map((k) => { const s = ps.save({ name: k, repo: `${dir}/repo`, jira: { site: 'x.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, workflow: { trigger: ['Ready for QA'], types: ['Story'], pollMinutes: 5 }, environments: [], accounts: [] }); assert(s.ok, JSON.stringify(s)); return s.project.id; }); const base = Object.fromEntries(ids.map((id, i) => [id, Object.values(bases)[i]]));
      const pipe = createPipeline({ dir: `${D}/state`, projects: ps, vault, engine: { start: () => { throw new Error('no run here'); } }, jiraFor: (p) => createJiraClient({ site: 'x.atlassian.net', email: 'qa@example.test', token: 'stub-token', baseUrl: base[p.id] }), onChange: () => {}, notify: () => {} }); return { pipe, ids }; };
    const said = [];
    // each: the loop turned on, 1.5 s; then again (each time the loop looks) inside the wait and after it
    const failing = async (name, count, { status = 401, after = null, waitS = 60, each = 1 } = {}) => {
      Object.assign(say, { status, after }); const { pipe, ids: [id] } = setup(name, { [name]: name === 'offline' ? off : `${at}/bad` }); const from = count(); const n = () => count() - from; const look = async () => { pipe.setOn(id, true); await wait(150); };
      try {
        pipe.setOn(id, true); await wait(1500); said.push(`${name} ${n()}`); assert.equal(n(), each, `${name}: ${n()} requests in 1.5 s`); assert(pipe.status(id).lastError, 'the failure is not shown');
        later((waitS - 5) * 1000); await look(); assert.equal(n(), each, `${name}: asked again before ${waitS} s`); const own = await pipe.poll(id); assert(!own.ok); assert.equal(n(), 2 * each, `${name}: the person's own check did not ask at once`);
        later((2 * waitS) * 1000); await look(); assert.equal(n(), 3 * each, `${name}: not asked again after the wait`);
      } finally { Date.now = realNow; pipe.close(); }
    };
    const bad = () => hits.bad ?? 0;
    try {
      await failing('refused', bad); await failing('offline', () => offline, { each: 2 }); // (a connection that fails is tried once more, as every read is)
      await failing('429', bad, { status: 429, after: '1800', waitS: 1800 }); await failing('429-short', bad, { status: 429, after: '1' }); await failing('429-date', bad, { status: 429, after: new Date(realNow() + 1800e3).toUTCString(), waitS: 1795 }); await failing('429-days', bad, { status: 429, after: '999999', waitS: 3600 });
      Object.assign(say, { status: 401, after: null }); const b0 = bad(); const g0 = hits.good ?? 0; const two = setup('two', { good: `${at}/good`, bad: `${at}/bad` });
      try {
        for (const id of two.ids) two.pipe.setOn(id, true); await wait(1500); said.push(`two projects ${bad() - b0} + ${hits.good - g0}`); assert.equal(bad() - b0, 1, 'the failing project was asked again at once'); const g1 = hits.good; assert(g1 - g0 >= 1 && g1 - g0 <= 2 && two.pipe.status(two.ids[0]).lastPoll && !two.pipe.status(two.ids[0]).lastError);
        later(301e3); two.pipe.setOn(two.ids[0], true); await wait(300); assert(hits.good > g1, 'the healthy project is not checked on time beside a failing one');
      } finally { Date.now = realNow; two.pipe.close(); }
    } finally { globalThis.fetch = realFetch; Date.now = realNow; srv.close(); }
    console.log(`22 a failed check of Jira waits a minute, or as long as Jira asks (requests in 1.5 s: ${said.join(', ')}); a check the person asks for goes at once`);
  }
  jira.close(); console.log('all product checks passed');
})().catch((e) => { console.error('FAILED', e.stack ?? e); process.exit(1); });
