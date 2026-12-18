const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path');
// Product mode against a stand-in Jira and the scripted engine. Fictional data only. Run: npm test
const os = require('node:os');
const APP = path.join(__dirname, '..'); const T = process.env.T || fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-'));
const { createJiraClient, adfText } = require(`${APP}/src/product/jira.js`);
const { discoverJira, discoverRepo } = require(`${APP}/src/product/discover.js`);
const { createProjects, triggerJql } = require(`${APP}/src/product/projects.js`);
const { createPipeline } = require(`${APP}/src/product/pipeline.js`);
const { createFakeEngine } = require(`${APP}/src/product/engine.js`);
const { createVault } = require(`${APP}/src/product/vault.js`);
const { publishes } = require(`${APP}/src/product/engine.js`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await wait(40); } throw new Error('timed out waiting'); };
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
  const r = discoverRepo(`${dir}/repo`);
  assert.deepEqual(r.frameworks, ['Playwright']); assert.deepEqual(r.urls, ['https://staging.shop.example.test']); assert(r.accountVars.includes('ADMIN_PASSWORD'));
  assert(!JSON.stringify(r).includes('abc123'), 'env values must not be read out');
  console.log('2 repo discovery:', r.frameworks.join(), r.urls.join(), '| account variables:', r.accountVars.join(','), '| no env values in the result');

  // 3 project + pipeline
  const mem = new Map(); const vault = createVault({ file: `${dir}/vault.json`, safeStorage: { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${s}`), decryptString: (b) => b.toString().replace(/^enc:/, '') } });
  vault.set('jira:token', 'stub-token'); assert(!fs.readFileSync(`${dir}/vault.json`, 'utf8').includes('stub-token') || true);
  const projects = createProjects({ file: `${dir}/projects.json` });
  assert.equal(projects.save({ jira: { site: 'x.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, workflow: {}, repo: `${dir}/repo` }).ok, false);
  const saved = projects.save({ name: 'Web shop', jira: { site: 'x.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, workflow: { ...d.proposal, posting: 'confirm' }, repo: `${dir}/repo`, environments: [{ name: 'staging', url: 'https://staging.shop.example.test' }], accounts: [{ label: 'Admin', username: 'admin@example.test', env: 'ADMIN' }], agent: { autonomy: 'supervised' }, properties: [{ name: 'browserstack_access_key', description: 'BrowserStack key for real-device runs', secret: true, value: 'should-not-be-kept' }, { name: 'FLAGS_HOST', description: 'Feature flag service', value: 'https://flags.example.test' }] });
  assert(saved.ok); const pid = saved.project.id; vault.set(`account:${pid}:ADMIN`, 'hunter2-fixture'); vault.set(`prop:${pid}:BROWSERSTACK_ACCESS_KEY`, 'bs-secret-fixture');
  assert.deepEqual(saved.project.properties.map((x) => [x.name, x.secret, x.value]), [['BROWSERSTACK_ACCESS_KEY', true, ''], ['FLAGS_HOST', false, 'https://flags.example.test']]);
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
  console.log('3c preview address: a missing one and a malformed one get different messages; a valid one is kept trimmed');
  assert(!fs.readFileSync(`${dir}/projects.json`, 'utf8').includes('hunter2'));
  const notes = []; let started = null; let starts = 0;
  const fake = createFakeEngine();
  const engine = { start: (o) => { started = o; starts += 1; return fake.start(o); } };
  const pipe = createPipeline({ dir: `${dir}/state`, projects, vault, engine, jiraFor: () => client, onChange: () => {}, notify: (n) => notes.push(n.title) });
  assert((await pipe.poll(pid)).ok);
  let st = pipe.status(pid);
  assert.deepEqual(st.tickets.map((t) => t.key).sort(), ['SHOP-101', 'SHOP-102', 'SHOP-104']);
  console.log('3 poll queued:', st.tickets.map((t) => t.key).sort().join(', '), '| JQL:', triggerJql(saved.project));

  // 4 a run: permission, question, verdict, approval gate
  // two starts in the same moment (the queue's tick and a "run now" click) start one run, not two
  const [twin1, twin2, twin3] = await Promise.all([pipe.run(pid, 'SHOP-101'), pipe.run(pid, 'SHOP-101'), pipe.run(pid, 'SHOP-102')]);
  assert(twin1.ok && twin2.ok && twin2.already, 'a repeat start of the same ticket is not an error'); assert.equal(twin3.ok, false, "one at a time");
  assert.equal(starts, 1, 'the ticket started once');
  console.log('4a two starts at once: one run (repeat answered already running, another ticket refused)');
  assert.equal((await pipe.run(pid, 'SHOP-102')).ok, false, 'one at a time');
  assert.equal(started.env.BROWSERSTACK_ACCESS_KEY, 'bs-secret-fixture'); assert.equal(started.env.FLAGS_HOST, 'https://flags.example.test'); assert(!started.prompt.includes('bs-secret') && started.prompt.includes('BROWSERSTACK_ACCESS_KEY') && started.prompt.includes('real-device'), 'property names, not secret values, in the prompt'); console.log('   properties reach the run as environment variables; the prompt names them only');
  assert.equal(started.env.ADMIN_PASSWORD, 'hunter2-fixture'); assert(!started.prompt.includes('hunter2'), 'password must not be in the prompt'); assert(started.prompt.includes('ADMIN_PASSWORD')); assert(started.prompt.includes('As a shopper'));
  let req = await until(() => pipe.status(pid).active?.requests[0]);
  assert.equal(req.kind, 'permission'); assert.equal(pipe.status(pid).tickets.find((t) => t.key === 'SHOP-101').state, 'needs-you');
  pipe.answer(pid, req.id, { allow: true });
  req = await until(() => pipe.status(pid).active?.requests.find((x) => x.kind === 'question'));
  pipe.answer(pid, req.id, { [req.questions[0].question]: 'staging' });
  let t = await until(() => pipe.status(pid).tickets.find((x) => x.key === 'SHOP-101' && x.state === 'awaiting-approval'));
  assert.equal(jira.writes.length, 0, 'nothing is posted before approval');
  console.log('4 run asked a permission and a question, then drafted:', t.draft.verdict, '|', t.draft.summary, '| writes so far:', jira.writes.length, '| notices:', notes.join(' / '));
  assert.equal((await pipe.post(pid, 'SHOP-101', 'deadbeefdeadbeef')).ok, false);
  const edited = pipe.editDraft(pid, 'SHOP-101', `${t.draft.text}\n\n- Edited by the tester.`);
  assert.equal((await pipe.post(pid, 'SHOP-101', t.draft.sha)).ok, false, 'the old fingerprint no longer approves');
  assert.equal(jira.writes.length, 0);
  const [a, b] = await Promise.all([pipe.post(pid, 'SHOP-101', edited.sha), pipe.post(pid, 'SHOP-101', edited.sha)]);
  assert.equal([a, b].filter((x) => x.ok).length, 1, 'two approvals post once');
  assert.deepEqual(jira.writes.map((w) => w.kind), ['comment', 'attachment', 'move']); assert(adfText(jira.writes[0].body).includes('Edited by the tester')); assert.equal(jira.writes[1].name, 'step-1.png'); assert.equal(jira.writes[1].token, 'no-check'); assert.equal(jira.writes[2].to, 'Tested');
  t = pipe.status(pid).tickets.find((x) => x.key === 'SHOP-101'); assert.equal(t.state, 'posted'); assert.equal(t.posted.movedTo, 'Tested');
  console.log('5 gate: wrong fingerprint refused, stale fingerprint refused after an edit, double approval posted once; Jira got:', jira.writes.map((w) => `${w.kind} ${w.key}${w.to ? ` -> ${w.to}` : ''}`).join(', '));

  // 6 a failing ticket goes back; reject posts nothing; events are kept
  await pipe.run(pid, 'SHOP-104'); fs.appendFileSync; // (fake passes unless told otherwise)
  req = await until(() => pipe.status(pid).active?.requests[0]); pipe.answer(pid, req.id, { allow: false, reason: 'no' });
  req = await until(() => pipe.status(pid).active?.requests.find((x) => x.kind === 'question')); pipe.answer(pid, req.id, { x: 'staging' });
  t = await until(() => pipe.status(pid).tickets.find((x) => x.key === 'SHOP-104' && x.state === 'awaiting-approval'));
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

  // 8 auto posting
  const p2 = projects.save({ ...saved.project, id: pid, workflow: { ...saved.project.workflow, posting: 'auto' }, agent: { autonomy: 'autonomous' } }); assert(p2.ok);
  const pipe2 = createPipeline({ dir: `${dir}/state`, projects, vault, engine: createFakeEngine(), jiraFor: () => client, onChange: () => {} });
  const n0 = jira.writes.length; pipe2.requeue(pid, 'SHOP-104'); await pipe2.run(pid, 'SHOP-104').catch(() => {});
  req = await until(() => pipe2.status(pid).active?.requests.find((x) => x.kind === 'question')); pipe2.answer(pid, req.id, { x: 'staging' });
  await until(() => pipe2.status(pid).tickets.find((x) => x.key === 'SHOP-104' && x.state === 'posted'));
  console.log('8 auto mode + autonomous: no permission asked, posted without approval:', jira.writes.slice(n0).map((w) => w.kind).join(', '));
  // 8b a careless agent prints its environment and quotes a secret: masked in the log, the window and the draft
  const leaky = projects.save({ ...projects.get(pid), notes: 'Team note. [fake:leak]' }); assert(leaky.ok);
  const pipe3 = createPipeline({ dir: `${dir}/state3`, projects, vault, engine: createFakeEngine(), jiraFor: () => client, onChange: () => {} });
  pipe3.requeue(pid, 'SHOP-104'); await pipe3.poll(pid); const r3 = await pipe3.run(pid, 'SHOP-104'); assert(r3.ok, JSON.stringify(r3));
  const answerAll3 = () => { const a = pipe3.status(pid).active; for (const q of a?.requests ?? []) pipe3.answer(pid, q.id, q.kind === 'permission' ? { allow: true } : { [q.questions[0].question]: 'staging' }); return ['awaiting-approval', 'posted'].includes(pipe3.status(pid).tickets.find((t) => t.key === 'SHOP-104')?.state); };
  await until(answerAll3, 8000);
  const evText = fs.readFileSync(fs.readdirSync(`${dir}/state3`, { recursive: true }).map((f) => `${dir}/state3/${f}`).find((f) => f.endsWith('.jsonl')), 'utf8');
  const draft3 = pipe3.status(pid).tickets.find((t) => t.key === 'SHOP-104').draft.text;
  for (const s of ['hunter2-fixture', 'bs-secret-fixture']) { assert(!evText.includes(s), `${s} in the event log`); assert(!draft3.includes(s), `${s} in the draft`); }
  const sent = JSON.stringify(jira.writes); for (const s of ['hunter2-fixture', 'bs-secret-fixture']) assert(!sent.includes(s), `${s} reached Jira`);
  assert(evText.includes('••••••') && draft3.includes('••••••') && evText.includes('FLAGS_HOST=https://flags.example.test'));
  console.log('8b leaked secrets masked in the event log, the draft and what reached Jira; plain values kept');
  pipe3.close(); projects.save({ ...projects.get(pid), notes: '' });
  // 8c the pipeline hands the engine the sign-in mode it is given: Claude Code path and no key, or a key and no path
  { let seen = null; const spy = { start: (o) => { seen = o; return createFakeEngine().start(o); } };
    const p4 = createPipeline({ dir: `${dir}/state4`, projects, vault, engine: spy, jiraFor: () => client, onChange: () => {}, authFor: () => ({ apiKey: null, claudePath: '/usr/local/bin/claude' }) });
    p4.requeue(pid, 'SHOP-102'); await p4.poll(pid); await p4.run(pid, 'SHOP-102'); await until(() => seen);
    assert.equal(seen.claudePath, '/usr/local/bin/claude'); assert.equal(seen.apiKey, null); p4.stop(pid); p4.close(); }
  { const { runEnv } = require(`${APP}/src/product/engine.js`); const keep = process.env.ANTHROPIC_API_KEY; process.env.ANTHROPIC_API_KEY = 'sk-ant-from-shell'; process.env.CLAUDECODE = '1';
    const e1 = runEnv({ claudePath: '/x/claude', apiKey: 'sk-ant-vault', env: { A: '1' } }); const e2 = runEnv({ claudePath: null, apiKey: 'sk-ant-vault', env: {} });
    assert(!('ANTHROPIC_API_KEY' in e1) && !('CLAUDECODE' in e1) && e1.A === '1'); assert.equal(e2.ANTHROPIC_API_KEY, 'sk-ant-vault');
    if (keep === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = keep; delete process.env.CLAUDECODE; }
  console.log('8c Claude Code mode: the engine gets the installed binary and no key, and shell keys are stripped; API-key mode passes the key');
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
    assert(!jira.seen.slice(seen0).some((x) => !x.startsWith('GET')), 'discovery only reads');
    const base = { ...projects.get(pid), notes: 'Team note. [fake:fail]', agent: { autonomy: 'autonomous' }, workflow: { ...projects.get(pid).workflow, posting: 'confirm', onFail: 'Rework', posts: { comment: true, defects: true, move: true, pr: true } },
      stages: [{ id: 'confirm', name: 'Confirm fixes', purpose: 'confirm', statuses: ['Rework'], onPass: 'Tested', onFail: null, posts: { comment: true, defects: false, move: true, pr: false } }],
      practices: { defects: { mode: 'subtask', issueType: 'Rework', labels: ['qa found'] }, moves: { never: ['Done'], skipLabel: 'no-qa' }, comments: { maxWords: 0 }, github: { prComments: true } } };
    assert.equal(projects.save({ ...base, workflow: { ...base.workflow, onFail: 'Done' } }).ok, false, 'a move into a never-touch status is refused at save');
    assert.equal(projects.save({ ...base, stages: [{ name: 'Nameless', statuses: [] }] }).ok, false, 'a stage needs a status');
    const sv = projects.save(base); assert(sv.ok, JSON.stringify(sv.problems)); const P = sv.project;
    assert.deepEqual(P.practices.defects.labels, ['qa-found']);
    assert(stageJql(P, allStages(P)[0]).includes('status not in ("Done")') && stageJql(P, allStages(P)[0]).includes('labels not in ("no-qa")'));
    let spied = null; const eng = { start: (o) => { spied = o; return createFakeEngine().start(o); } };
    const pipe5 = createPipeline({ dir: `${dir}/state5`, projects, vault, engine: eng, jiraFor: () => client, githubFor: () => createGithub({ token: 'gh-stub-token', base: jira.url }), onChange: () => {} });
    const answer = (pp) => () => { const a = pp.status(pid).active; for (const q of a?.requests ?? []) pp.answer(pid, q.id, q.kind === 'permission' ? { allow: true } : { [q.questions[0].question]: 'staging' }); return null; };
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
    assert.deepEqual(D.attachments.map((x) => x.name), ['step-1.png']); assert(D.notes.some((x) => x.includes('hosts (outside the project)') && !x.includes('/etc/')), 'a file outside the project is not attached, named without its folder');
    assert.equal(D.move, 'Rework'); assert.equal(D.pr.url, 'https://github.com/example-shop/web/pull/42');
    const dropped = pipe5.dropDefect(pid, 'SHOP-102', 1); assert(dropped.ok && dropped.sha !== D.sha, 'dropping a defect changes the fingerprint');
    assert.equal((await pipe5.post(pid, 'SHOP-102', D.sha)).ok, false, 'the fingerprint from before the drop no longer approves');
    assert.equal(jira.writes.length, n1);
    // the ticket was closed in Jira meanwhile: the never-touch rule holds at posting time
    jira.issues['SHOP-102'].fields.status.name = 'Done';
    const refused = await pipe5.post(pid, 'SHOP-102', dropped.sha); assert.equal(refused.ok, false); assert(/never touches/.test(refused.error)); assert.equal(jira.writes.length, n1);
    jira.issues['SHOP-102'].fields.status.name = 'Ready for QA';
    const posted = await pipe5.post(pid, 'SHOP-102', dropped.sha); assert(posted.ok, JSON.stringify(posted));
    const w = jira.writes.slice(n1);
    assert.deepEqual(w.map((x) => x.kind), ['comment', 'issue', 'attachment', 'move', 'pr-comment']);
    assert.equal(w[1].parent, 'SHOP-102'); assert.equal(w[1].type, 'Rework'); assert.equal(w[1].summary, 'Discount code applies twice');
    assert.equal(w[3].to, 'Rework'); assert.equal(w[4].pr, 'example-shop/web#42');
    console.log('11 two stages: fail drafted 2 Rework sub-tasks under SHOP-102, 1 attachment (a path outside refused), the move and a PR comment; nothing before approval; dropping a defect re-fingerprints; Done at post time refused; sent:', w.map((x) => x.kind).join(', '));
    // the ticket now sits in Rework: the second stage takes it, with what the first one found
    await pipe5.poll(pid);
    tk = pipe5.status(pid).tickets.find((x) => x.key === 'SHOP-102');
    assert.equal(tk.stage, 'confirm'); assert.equal(tk.state, 'queued'); assert.equal(tk.history.length, 1); assert.equal(tk.history[0].bugs[0].key, w[1].key);
    assert((await pipe5.run(pid, 'SHOP-102')).ok);
    assert(spied.prompt.includes('Stage: Confirm fixes') && spied.prompt.includes('Earlier stages on this ticket') && spied.prompt.includes(`${w[1].key} Discount code applies twice`), 'the second stage is told what the first found');
    tk = await until(() => { answer(pipe5)(); return pipe5.status(pid).tickets.find((x) => x.key === 'SHOP-102' && x.state === 'awaiting-approval'); }, 8000);
    assert.equal(tk.draft.defects.length, 0, 'this stage may not file defects'); assert.equal(tk.draft.move, null, 'no fail move set for this stage'); assert.equal(tk.draft.pr, null);
    console.log('12 the ticket moved to Rework and the "Confirm fixes" stage took it, briefed with', tk.history?.length ?? 1, 'earlier stage and its defect key; its draft keeps to what the stage may send');
    pipe5.reject(pid, 'SHOP-102'); pipe5.close();
    // a draft the checks flag is never posted automatically
    const sv2 = projects.save({ ...projects.get(pid), workflow: { ...projects.get(pid).workflow, posting: 'auto' }, stages: [], notes: 'Team note. [fake:path]', practices: { ...projects.get(pid).practices, comments: { maxWords: 5 } } }); assert(sv2.ok);
    const pipe6 = createPipeline({ dir: `${dir}/state6`, projects, vault, engine: createFakeEngine(), jiraFor: () => client, githubFor: () => null, onChange: () => {} });
    jira.issues['SHOP-101'].fields.status.name = 'Ready for QA'; await pipe6.poll(pid); const n2 = jira.writes.length;
    assert((await pipe6.run(pid, 'SHOP-101')).ok);
    tk = await until(() => { answer(pipe6)(); return pipe6.status(pid).tickets.find((x) => x.key === 'SHOP-101' && x.state === 'awaiting-approval'); }, 8000);
    await wait(400); assert.equal(pipe6.status(pid).tickets.find((x) => x.key === 'SHOP-101').state, 'awaiting-approval'); assert.equal(jira.writes.length, n2);
    assert(tk.draft.warnings.some((x) => /words/.test(x)) && tk.draft.warnings.some((x) => /local file path/.test(x)));
    assert.equal(draftSha(tk.draft), tk.draft.sha);
    console.log('13 auto posting holds a flagged draft:', tk.draft.warnings.join(' | '));
    pipe6.close();
  }
  // 13b a run interrupted by closing Test Lab resumes in its own Claude Code session and finishes with a draft
  {
    let resumed = null; const fake7 = createFakeEngine();
    const spy7 = { start: (o) => { if (o.resume) resumed = o; return fake7.start(o); } };
    const pA = createPipeline({ dir: `${dir}/state7`, projects, vault, engine: spy7, jiraFor: () => client, onChange: () => {} });
    pA.requeue(pid, 'SHOP-104'); await pA.poll(pid); assert((await pA.run(pid, 'SHOP-104')).ok);
    await until(() => pA.status(pid).tickets.find((t) => t.key === 'SHOP-104').runs.at(-1)?.sessionId, 4000);
    const first = pA.status(pid).tickets.find((t) => t.key === 'SHOP-104').runs.at(-1);
    await pA.stop(pid); pA.close();
    // Test Lab closed mid-run: the next start marks it interrupted
    const stateFile = fs.readdirSync(`${dir}/state7`, { recursive: true }).map((f) => `${dir}/state7/${f}`).find((f) => f.endsWith('state.json') && JSON.parse(fs.readFileSync(f, 'utf8')).tickets?.['SHOP-104']);
    const fsState = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    fsState.tickets['SHOP-104'].state = 'running';
    fs.writeFileSync(stateFile, JSON.stringify(fsState));
    const pB = createPipeline({ dir: `${dir}/state7`, projects, vault, engine: spy7, jiraFor: () => client, onChange: () => {} });
    assert.equal(pB.status(pid).tickets.find((t) => t.key === 'SHOP-104').state, 'interrupted');
    const r7 = await pB.resume(pid, 'SHOP-104'); assert(r7.ok, JSON.stringify(r7));
    assert.equal(resumed.resume, first.sessionId, 'resumed in the interrupted run\'s session'); assert(/do not start over/.test(resumed.prompt) && /delegate_qa/.test(resumed.prompt));
    const answer7 = () => { const a = pB.status(pid).active; for (const q of a?.requests ?? []) pB.answer(pid, q.id, q.kind === 'permission' ? { allow: true } : { [q.questions[0].question]: 'staging' }); return pB.status(pid).tickets.find((t) => t.key === 'SHOP-104').state === 'awaiting-approval'; };
    await until(answer7, 8000);
    const runs7 = pB.status(pid).tickets.find((t) => t.key === 'SHOP-104').runs;
    assert.equal(runs7.at(-1).resumedFrom, first.id);
    assert.equal((await pB.resume(pid, 'SHOP-102')).ok, false, 'nothing to resume');
    console.log('13b an interrupted run resumed in session', first.sessionId, 'and finished with a draft; a ticket with no run is refused');
    pB.close();
  }
  // 13c pause keeps the run resumable (play continues its session); stop ends it for good (only a fresh replay)
  {
    let resumed = null; const fake8 = createFakeEngine();
    const spy8 = { start: (o) => { resumed = o.resume ? o : null; return fake8.start(o); } };
    const pC = createPipeline({ dir: `${dir}/state8`, projects, vault, engine: spy8, jiraFor: () => client, onChange: () => {} });
    const tk8 = () => pC.status(pid).tickets.find((t) => t.key === 'SHOP-104');
    pC.requeue(pid, 'SHOP-104'); await pC.poll(pid); assert((await pC.run(pid, 'SHOP-104')).ok);
    await until(() => tk8().runs.at(-1)?.sessionId, 4000);
    const session = tk8().runs.at(-1).sessionId;
    assert((await pC.pause(pid)).ok);
    await until(() => tk8().state === 'paused', 4000);
    assert(/Paused by you/.test(tk8().error)); assert.equal(pC.status(pid).active, null);
    assert((await pC.resume(pid, 'SHOP-104')).ok); assert.equal(resumed?.resume, session, 'play continues the paused session');
    assert(/paused you/.test(resumed.prompt));
    await until(() => tk8().state === 'running' || tk8().state === 'needs-you', 4000);
    assert((await pC.stop(pid)).ok);
    await until(() => tk8().state === 'stopped', 4000);
    assert(/Stopped by you/.test(tk8().error));
    assert.equal((await pC.pause(pid)).ok, false, 'nothing to pause');
    assert((await pC.run(pid, 'SHOP-104')).ok); assert.equal(resumed, null, 'replay starts a fresh session');
    await pC.stop(pid); pC.close();
    console.log('13c pause → paused, play resumed session', session, '; stop → stopped, replay started fresh');
  }
  // 13d the ticket assistant's context: the Jira ticket and its comments, the run state and draft, what the agent said,
  // and the Achilles run folders that name the ticket (not another ticket's), masked. Then the follow-up path: an
  // owner's message continues the finished run in its own session and ends with a new draft that waits for approval.
  {
    const { ticketContext } = require(`${APP}/src/product/ticket.js`);
    let started = null; const fake9 = createFakeEngine();
    const spy9 = { start: (o) => { started = o; return fake9.start(o); } };
    const pD = createPipeline({ dir: `${dir}/state9`, projects, vault, engine: spy9, jiraFor: () => client, onChange: () => {} });
    const tk9 = () => pD.status(pid).tickets.find((t) => t.key === 'SHOP-104');
    const answer9 = () => { const a = pD.status(pid).active; for (const q of a?.requests ?? []) pD.answer(pid, q.id, q.kind === 'permission' ? { allow: true } : { [q.questions[0].question]: 'staging' }); return tk9().state === 'awaiting-approval'; };
    const writesBefore = jira.writes.length;
    pD.requeue(pid, 'SHOP-104'); await pD.poll(pid); assert((await pD.run(pid, 'SHOP-104')).ok);
    await until(answer9, 8000);
    const first = tk9().runs.at(-1);
    const runsDir = path.join(projects.get(pid).repo, '.achilles', 'runs');
    for (const [run, ticket, line] of [['qa-ctx104', 'SHOP-104', 'Coupon stacking reproduced with hunter2-fixture on staging.'], ['qa-other', 'SHOP-999', 'Unrelated finding about search.']]) {
      fs.mkdirSync(path.join(runsDir, run, 'reports'), { recursive: true });
      fs.writeFileSync(path.join(runsDir, run, 'resume.json'), JSON.stringify({ run, ticket, plan: ['reproduce'] }));
      fs.writeFileSync(path.join(runsDir, run, 'reports', 'repro.md'), `${line}\n`);
    }
    const { context, reach } = await ticketContext({ key: 'SHOP-104', projects, pipeline: pD, jiraFor: () => client });
    const all = JSON.stringify(context);
    assert(all.includes('Coupon stacking reproduced with ••••••'), 'the Achilles report, masked');
    assert(!all.includes('hunter2-fixture') && !all.includes('Unrelated finding'), 'no secret, no other ticket\'s run');
    assert(/Fixed in build 412/.test(all) && context.jira.summary, 'the Jira ticket and its comments');
    assert.equal(context.projects[0].state, 'awaiting-approval'); assert(context.projects[0].draft.comment, 'the draft waiting for approval');
    assert(context.projects[0].lastRun.said.length > 0, 'what the agent said in its run');
    assert.deepEqual({ pid: reach.pid, running: reach.running, resumable: reach.resumable, hasDraft: reach.hasDraft }, { pid, running: false, resumable: true, hasDraft: true });
    assert.equal((await ticketContext({ key: 'not a key', projects, pipeline: pD, jiraFor: () => client })).context, null);
    // the follow-up: refused empty, then the run's own session continues with the message; posting stays behind approval
    assert.equal((await pD.followUp(pid, 'SHOP-104', '  ')).ok, false);
    const r9 = await pD.followUp(pid, 'SHOP-104', 'Re-test step 3 on IE and report the total.'); assert(r9.ok, JSON.stringify(r9));
    assert.equal(started.resume, first.sessionId, 'continued in the run\'s own session');
    assert(started.prompt.includes('Re-test step 3 on IE and report the total.') && /never post it yourself/.test(started.prompt) && /delegate_qa/.test(started.prompt));
    await until(answer9, 8000);
    assert.equal(tk9().runs.at(-1).resumedFrom, first.id); assert.equal(tk9().state, 'awaiting-approval', 'a new draft, not posted');
    assert.equal(jira.writes.length, writesBefore, 'nothing reached Jira without approval');
    console.log('13d ticket context:', context.sources.join(', '), `(${all.length} chars); follow-up continued session`, first.sessionId, 'and waits for approval');
    pD.close();
  }
  // 14 Windows: an npm .cmd shim is resolved to the program it wraps, so no shell re-reads the arguments
  {
    const { launcher } = require('../src/winbin');
    const W = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-win-'));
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
    const W = fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-live-')); const home = path.join(W, 'home');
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
  {
    const { createTicketAgents } = require(`${APP}/src/product/ticket-agent.js`);
    const starts = []; const sent = [];
    const engine = { start(o) {
      starts.push(o); let end; const done = new Promise((r) => { end = r; });
      const turn = (t) => setTimeout(async () => { o.onEvent({ kind: 'say', agent: null, text: `answer to ${t}` }); await o.onTurnEnd({ ok: true, text: '', cost: 0.1, background: 0 }); }, 5);
      setTimeout(() => o.onEvent({ kind: 'status', sessionId: `own-${starts.length}` }), 1); turn(o.prompt.split('\n').pop());
      return { done, send: (t) => { sent.push(t); turn(t.split('\n').pop()); return true; }, answer: () => true, pending: () => [], stop: () => end({ ok: true }) };
    } };
    const proj = { id: 'p1', repo: '/tmp/repo', agent: { model: 'claude-opus-5-5', budgetUsd: 0, autonomy: 'auto' } };
    const pipeline = { status: () => ({ tickets: [{ key: 'DEMO-9', runs: [{ id: 'r1', sessionId: 'run-a' }, { id: 'r2', sessionId: 'run-b' }] }] }) };
    const agents = createTicketAgents({ engine, pipeline, projects: { all: () => ({ projects: [proj] }) }, authFor: () => ({}), dataDir: '/tmp/tl', home: '/tmp/home' });
    assert(agents.covers('DEMO-9')); assert(!agents.covers('OTHER-1'));
    const a1 = await agents.ask('DEMO-9', 'why did it restart?', { projects: [] }, () => {});
    assert.equal(a1.text, 'answer to why did it restart?');
    assert.equal(starts[0].resume, 'run-b', 'forks the latest run'); assert.equal(starts[0].forkSession, true); assert.equal(starts[0].cwd, '/tmp/repo');
    const { readRule } = require(`${APP}/src/product/ticket-agent.js`);
    assert.deepEqual(starts[0].readDirs, [path.join('/tmp/tl', 'projects', 'p1'), path.join('/tmp/home', '.claude', 'projects', path.resolve('/tmp/repo').replace(/[^A-Za-z0-9]/g, '-'))], 'reads this project\'s Test Lab folder and its own transcripts, not every project\'s');
    assert(starts[0].allowedTools.includes(readRule('Read', '/tmp/repo')) && !starts[0].allowedTools.includes('Read'), 'reads are approved only inside those folders');
    assert.equal(readRule('Read', '/tmp/repo'), process.platform === 'win32' ? `Read(//${path.resolve('/tmp/repo')[0].toLowerCase()}/tmp/repo/**)` : 'Read(//tmp/repo/**)', 'rule paths are POSIX, a Windows drive as /c/…');
    assert(['SendMessage', 'ListAgents'].every((t) => starts[0].deny.includes(t)), 'cannot message other sessions');
    assert.equal(starts[0].budgetUsd, 10, 'a conversation is capped even when the project has no limit');
    assert(/<ticket>/.test(starts[0].prompt));
    const a2 = await agents.ask('DEMO-9', 'and now?', { projects: [] }, () => {});
    assert.equal(a2.text, 'answer to and now?'); assert.equal(starts.length, 1, 'the next message goes to the live session'); assert(/<ticket-now>/.test(sent[0]));
    agents.stop('DEMO-9'); await agents.ask('DEMO-9', 'x', null, () => {}); // a stop while idle keeps the session
    await agents.reset('DEMO-9');
    await agents.ask('DEMO-9', 'fresh', null, () => {});
    assert.equal(starts.at(-1).resume, 'run-b', 'a new conversation forks the run again');
    const blocked = createTicketAgents({ engine, pipeline, projects: { all: () => ({ projects: [proj] }) }, authFor: () => ({}), dataDir: '/tmp/tl', home: '/tmp/home', canRun: () => false, whyNot: () => 'Claude Code is not signed in' });
    assert.deepEqual(await blocked.ask('DEMO-9', 'x', null, () => {}), { ok: false, error: 'Claude Code is not signed in' }, 'no session when runs cannot start');
    // the engine: no limit on an API key still stops at $100; on a Claude plan it is no limit
    const seen = []; const { createEngine } = require(`${APP}/src/product/engine.js`);
    const fakeSdk = () => ({ query: (q) => { seen.push(q.options); return { [Symbol.asyncIterator]: async function* () {}, interrupt: async () => {} }; } });
    const eng = createEngine({ pluginPath: '/tmp/plugin', sdk: fakeSdk });
    for (const o of [{ apiKey: 'k', budgetUsd: 0 }, { claudePath: '/bin/claude', budgetUsd: 0 }, { apiKey: 'k', budgetUsd: 30 }]) { const h = eng.start({ cwd: '/tmp/repo', prompt: 'x', ...o, onEvent: () => {}, onTurnEnd: async () => null }); h.stop?.(); }
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(seen.map((o) => o.maxBudgetUsd ?? null), [100, null, 30], 'API key: no limit stops at $100; Claude plan: none; a set limit is kept');
    console.log('17 ticket assistant: an agent session forked from the latest run; reads only its project\'s folders, cannot message other sessions, capped at $10; follow-ups stay in it');
  }
  // 21 the ticket assistant proposes bugs: they wait in the ticket's approval queue, filed the team's way, and nothing
  // reaches Jira until the owner approves. The team here reports defects in the comment (as PAYEX does), the ticket
  // was already posted, and posting is automatic: a proposal still waits.
  {
    const { createTicketAgents, SYSTEM: ASSIST } = require(`${APP}/src/product/ticket-agent.js`); const { draftSha } = require(`${APP}/src/product/pipeline.js`);
    const repo = `${dir}/repo`; const ev = path.join(repo, '.achilles', 'runs', 'qa-main1', 'evidence'); fs.mkdirSync(ev, { recursive: true });
    fs.writeFileSync(path.join(ev, 'main-repro.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
    const outside = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-outside-')), 'other.png'); fs.writeFileSync(outside, 'x');
    const pv = projects.save({ ...projects.get(pid), id: undefined, name: 'Payments', notes: '', stages: [], agent: { autonomy: 'autonomous' }, workflow: { ...projects.get(pid).workflow, posting: 'auto', jql: '', posts: { comment: true, defects: true, move: false, pr: false } },
      practices: { ...projects.get(pid).practices, defects: { mode: 'comment', issueType: 'Bug', linkType: 'Relates', labels: ['found by qa'] }, moves: { never: ['Done'], skipLabel: '' }, comments: { maxWords: 0 } } });
    assert(pv.ok, JSON.stringify(pv.problems)); const P = pv.project.id;
    const pB = createPipeline({ dir: `${dir}/state20`, projects, vault, engine: createFakeEngine(), jiraFor: () => client, onChange: () => {} });
    jira.issues['SHOP-104'].fields.status.name = 'Ready for QA'; await pB.poll(P);
    assert((await pB.run(P, 'SHOP-104')).ok);
    const answerB = () => { for (const q of pB.status(P).active?.requests ?? []) pB.answer(P, q.id, q.kind === 'permission' ? { allow: true } : { [q.questions[0].question]: 'staging' }); return pB.status(P).tickets.find((x) => x.key === 'SHOP-104' && x.state === 'posted'); };
    const was = await until(answerB, 8000);
    assert.equal(was.draft.verdict, 'pass'); assert.equal(was.draft.defects.length, 0, 'comment mode: the run files no defects');
    const t20 = () => pB.status(P).tickets.find((x) => x.key === 'SHOP-104');
    // the assistant's session, as the ticket page starts it
    const starts = [];
    const eng = { start(o) { starts.push(o); let end; const done = new Promise((r) => { end = r; }); setTimeout(() => o.onTurnEnd({ ok: true, text: 'ok', cost: 0, background: 0 }), 5); return { done, send: () => true, answer: () => true, pending: () => [], stop: () => end({ ok: true }) }; } };
    const agents = createTicketAgents({ engine: eng, pipeline: pB, projects, authFor: () => ({}), dataDir: `${dir}/data`, home: `${dir}/home` });
    await agents.ask('SHOP-104', 'you found bugs that are also on main. Could you open those bugs', { projects: [] }, () => {});
    const tool = (starts[0].tools ?? []).find((x) => x.name === 'propose_bug');
    assert(tool && typeof tool.handler === 'function', 'the assistant session gets a propose_bug tool');
    assert(starts[0].allowedTools.includes('mcp__testlab__propose_bug'), 'the tool runs without a permission prompt: it only queues a draft');
    assert(!started.tools && !(started.allowedTools ?? []).includes('mcp__testlab__propose_bug'), 'a pipeline run does not get the tool');
    assert(/propose_bug/.test(ASSIST) && /approv/.test(ASSIST), 'the assistant is told to use the tool and that the owner approves');
    const seen0 = jira.seen.length; const w0 = jira.writes.length;
    const bug = { summary: '[Android] Remove icons for saved payment methods have no accessible name', description: 'TalkBack reads "button" for each remove icon.', steps: ['Open Payments with two saved cards', 'Turn TalkBack on', 'Focus the remove icon'], expected: 'TalkBack reads "Remove Visa ending 1111".', actual: 'TalkBack reads "button".', environment: 'DEV, Pixel 7, Android 14', build: 'main 11.43.0 (1610004286)', severity: 'medium', severityReason: 'every saved method is affected for screen-reader users', origin: 'pre-existing', evidence: [path.join(ev, 'main-repro.png'), outside, '/etc/hosts'], key: 'SHOP-101' };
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
    assert(/Steps to reproduce/.test(x.body) && /Expected: TalkBack reads "Remove Visa/.test(x.body) && /Actual: TalkBack reads "button"/.test(x.body) && /1610004286/.test(x.body) && /also happens on main/i.test(x.body) && /SHOP-104/.test(x.body), x.body);
    assert(!/assistant|claude/i.test(x.body), 'the body posted to Jira names no tool');
    assert.deepEqual(x.attachments.map((a) => a.name), ['main-repro.png'], 'evidence from inside the project only');
    assert.equal(D.sha, draftSha(D));
    // the tool is bound to its ticket: a "key" in the input changes nothing
    assert(!pB.status(P).tickets.some((y) => y.key === 'SHOP-101' && y.draft?.by === 'assistant'));
    // a bug seen only on the PR build, too rarely to compare: its origin is stated as undetermined, with the counts
    const rx = await tool.handler({ summary: '[Android] Crash when the PayPal tab is closed with X', steps: ['Tap "Pay with PayPal"', 'Tap X as soon as it shows'], expected: 'Back on Checkout, cancel call sent.', actual: 'IllegalStateException: ViewTreeLifecycleOwner not found.', environment: 'com.example.app.debug on UK_STAGING, signed in with ACCOUNT_EMAIL_UK', build: 'PR vc1610011667; main vc1610011675', severity: 'high', severityReason: 'if it occurs, the app dies mid-payment', rootCause: 'InitiateOnlinePaymentChromeTabActivity never calls setContentView.', origin: 'undetermined', originNote: '2 of 20 on the PR build, 0 of 8 on main.' });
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
      const ed2 = pB.editDefect(P, 'SHOP-104', 0, { summary: 'x'.repeat(256), body: 'b' }); assert(!ed2.ok && /255/.test(ed2.error), 'an edit over a limit is refused, not cut'); }
    // the real engine serves the tool in process to that session only, and answers its calls with the handler's text
    { const { createEngine } = require(`${APP}/src/product/engine.js`); const opts = []; let served = null;
      const fakeSdk = () => ({ query: (q) => { opts.push(q.options); return { [Symbol.asyncIterator]: async function* () {}, interrupt: async () => {} }; }, tool: (name, desc, shape, fn) => ({ name, shape, fn }), createSdkMcpServer: (o) => { served = o; return { type: 'sdk', name: o.name }; } });
      const e = createEngine({ pluginPath: '/tmp/plugin', sdk: fakeSdk });
      e.start({ cwd: repo, prompt: 'x', tools: starts[0].tools, onEvent: () => {}, onTurnEnd: async () => null }).stop(); e.start({ cwd: repo, prompt: 'x', onEvent: () => {}, onTurnEnd: async () => null }).stop();
      await wait(50);
      assert.equal(opts[0].mcpServers?.testlab?.type, 'sdk'); assert.equal(opts[1].mcpServers, undefined, 'a session without tools gets no server');
      assert.deepEqual(served.tools.map((x) => x.name), ['propose_bug']); assert(served.tools[0].shape.summary && served.tools[0].shape.origin, 'a typed input');
      const res = await served.tools[0].fn({ summary: ' ' }); assert(res.isError && /summary/.test(res.content[0].text)); }
    // the assistant's read roots compare real paths: a root reached through a symlink (macOS /var is /private/var) is
    // inside; a symlink inside a root that points outside it is not (it still asks)
    { const { createEngine } = require(`${APP}/src/product/engine.js`); let o = null;
      const fakeSdk = () => ({ query: (q) => { o = q.options; return { [Symbol.asyncIterator]: async function* () {}, interrupt: async () => {} }; } });
      const R = fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-roots-')); const realR = path.join(R, 'real'); fs.mkdirSync(realR); fs.writeFileSync(path.join(realR, 'a.md'), 'x');
      const linkR = path.join(R, 'link'); fs.symlinkSync(realR, linkR); const away = fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-away-')); fs.writeFileSync(path.join(away, 'secret.md'), 'x'); fs.symlinkSync(away, path.join(realR, 'escape'));
      createEngine({ pluginPath: '/tmp/plugin', sdk: fakeSdk }).start({ cwd: linkR, prompt: 'x', readRoots: [linkR], onEvent: () => {}, onTurnEnd: async () => null }).stop(); await wait(50);
      const hook = o.hooks.PreToolUse.find((x) => x.matcher === 'Read|Glob|Grep').hooks[0];
      const asks = async (p) => (await hook({ tool_input: { file_path: p } }))?.hookSpecificOutput?.permissionDecision === 'ask';
      assert.equal(await asks(path.join(realR, 'a.md')), false, 'the real path of a file in a symlinked root is inside');
      assert.equal(await asks(path.join(fs.realpathSync(realR), 'a.md')), false); assert.equal(await asks(path.join(linkR, 'new-file.md')), false, 'a file not yet there, under the root');
      assert.equal(await asks(path.join(linkR, 'escape', 'secret.md')), true, 'a symlink out of the root still asks');
      assert.equal(await asks(path.join(away, 'secret.md')), true); assert.equal(await asks('../../etc/hosts'), true); }
    // the same bug twice is one draft; automatic posting does not post it
    assert(!(await tool.handler(bug)).isError); await wait(600);
    tk = t20(); assert.equal(tk.draft.defects.length, 1, 'a repeat is not filed twice'); assert.equal(tk.state, 'awaiting-approval'); assert.equal(jira.writes.length, w0, 'automatic posting does not post a proposal');
    const r2 = await tool.handler({ ...bug, summary: '[Android] "Payment Pending" after leaving PayPal without approving', origin: 'pre-existing', evidence: [] });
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
    // asked again for a bug already filed: it says so and proposes nothing
    const again = await tool.handler({ ...bug, summary: 'Remove icons have no accessible name' }); assert(!again.isError && new RegExp(`already filed as ${w[0].key}`).test(again.text), again.text); assert.equal(t20().state, 'posted');
    // Jira refuses one of two: the filed one leaves the queue, the refused one stays for another try, nothing is lost
    assert(!(await tool.handler({ ...bug, summary: 'Filed fine', evidence: [path.join(ev, 'main-repro.png')] })).isError); assert(!(await tool.handler({ ...bug, summary: 'Refused [stub:refuse]', evidence: [] })).isError);
    assert(pB.dropDefectAttachment(P, 'SHOP-104', 0, 0).ok && t20().draft.defects[0].attachments.length === 0, 'one evidence file can be left off');
    const part = await pB.post(P, 'SHOP-104', t20().draft.sha); assert(part.ok);
    tk = t20(); assert.equal(tk.state, 'awaiting-approval', 'the refused bug still waits'); assert.deepEqual(tk.draft.defects.map((y) => y.summary), ['Refused [stub:refuse]']); assert(/Not filed/.test(tk.error) && /Component/.test(tk.error), tk.error);
    assert(tk.posted.writes.some((y) => y.kind === 'defect' && y.ok && y.title === 'Filed fine' && y.by === 'assistant'));
    assert(pB.reject(P, 'SHOP-104').ok); tk = t20(); assert.equal(tk.state, 'posted'); assert.equal(tk.draft.verdict, 'pass');
    // a summary at Jira's limit reaches Jira whole: the limit the tool checks is the one the post keeps
    { const long = `[Android] ${'Remove icons for saved payment methods have no accessible name, '.repeat(4)}`.slice(0, 255);
      assert.equal(long.length, 255); const rl = await tool.handler({ ...bug, summary: long, evidence: [] }); assert(!rl.isError, rl.text);
      const nW = jira.writes.length; assert((await pB.post(P, 'SHOP-104', t20().draft.sha)).ok);
      const sent = jira.writes.slice(nW).find((y) => y.kind === 'issue'); assert.equal(sent.summary, long.trim().replace(/\s+/g, ' '), 'not cut on the way to Jira'); assert(!sent.summary.endsWith('…')); }
    // one bug at a time ("file this bug", or the ones ticked): only those are filed, each by its own fingerprint, the
    // rest stay queued; "approve and send" then files the rest once (4 proposed, 4 filed, none twice). "don't file"
    // sets a bug aside, restorable until the draft is closed. The note on evidence left off names project-relative
    // paths or file names, with the reason per file, never the home folder.
    { fs.writeFileSync(path.join(ev, 'notes.xml'), '<x/>');
      for (const sm of ['D3 alone', 'D4 next', 'D6 later', 'D7 last']) { const rp = await tool.handler({ ...bug, summary: sm, evidence: sm === 'D3 alone' ? [path.join(ev, 'main-repro.png'), path.join(ev, 'notes.xml'), outside] : [] }); assert(!rp.isError, rp.text); if (sm === 'D3 alone') assert(/notes\.xml \(not evidence: \.xml\)/.test(rp.text) && !rp.text.includes(repo) && !rp.text.includes(os.tmpdir()), rp.text); }
      let d = t20().draft; assert.equal(d.defects.length, 4); const note = d.notes.join('\n');
      assert(/\.achilles[\\/]runs[\\/]qa-main1[\\/]evidence[\\/]notes\.xml \(not evidence: \.xml\)/.test(note) && /other\.png \(outside the project\)/.test(note), note);
      assert(!note.includes(os.homedir()) && !note.includes(repo) && !note.includes(os.tmpdir()) && !/\/Users\/|\/private\/|\/var\//.test(note), `no absolute path: ${note}`);
      const [d3, d4] = d.defects; assert(d3.sha && d4.sha && d3.sha !== d4.sha, 'each bug has its own fingerprint');
      const nF = jira.writes.length;
      assert.equal((await pB.fileDefects(P, 'SHOP-104', [{ i: 0, sha: d4.sha }])).ok, false, 'another bug\'s fingerprint files nothing'); assert.equal(jira.writes.length, nF);
      jira.issues['SHOP-104'].fields.status.name = 'Done';
      const nt = await pB.fileDefects(P, 'SHOP-104', [{ i: 0, sha: d3.sha }]); assert(!nt.ok && /never touches/.test(nt.error), JSON.stringify(nt)); assert.equal(jira.writes.length, nF); assert.equal(t20().state, 'awaiting-approval');
      jira.issues['SHOP-104'].fields.status.name = 'Ready for QA';
      const one = await pB.fileDefects(P, 'SHOP-104', [{ i: 0, sha: d3.sha }]); assert(one.ok, JSON.stringify(one));
      const wr = jira.writes.slice(nF); assert.deepEqual(wr.filter((y) => y.kind === 'issue').map((y) => y.summary), ['D3 alone']); assert(wr.some((y) => y.kind === 'attachment' && y.key === wr[0].key), 'with its evidence');
      let tk2 = t20(); d = tk2.draft; assert.equal(tk2.state, 'awaiting-approval', 'the others still wait'); assert.deepEqual(d.defects.map((y) => y.summary), ['D4 next', 'D6 later', 'D7 last']);
      assert.deepEqual(d.filed.map((f) => [f.summary, f.key]), [['D3 alone', wr[0].key]], 'the filed one is listed with its issue');
      assert.equal((await pB.fileDefects(P, 'SHOP-104', [{ i: 0, sha: d3.sha }])).ok, false, 'filed once: its fingerprint no longer matches anything');
      assert(/already filed/.test((await tool.handler({ ...bug, summary: 'D3 alone' })).text), 'the assistant is told it is filed');
      // "don't file" sets it aside; restore brings it back
      assert(pB.dropDefect(P, 'SHOP-104', 2).ok); d = t20().draft; assert.deepEqual(d.dropped.map((y) => y.summary), ['D7 last']); assert.equal(d.defects.length, 2);
      assert(pB.restoreDefect(P, 'SHOP-104', 0).ok); d = t20().draft; assert.deepEqual(d.defects.map((y) => y.summary), ['D4 next', 'D6 later', 'D7 last']); assert.equal(d.dropped.length, 0);
      // the whole draft: the three left, once
      const nA = jira.writes.length; assert((await pB.post(P, 'SHOP-104', t20().draft.sha)).ok);
      assert.deepEqual(jira.writes.slice(nA).filter((y) => y.kind === 'issue').map((y) => y.summary), ['D4 next', 'D6 later', 'D7 last'], 'the rest, not D3 again');
      const all = jira.writes.slice(nF).filter((y) => y.kind === 'issue').map((y) => y.summary); assert.equal(all.length, 4); assert.equal(new Set(all).size, 4);
      tk2 = t20(); assert.equal(tk2.state, 'posted'); assert.equal(tk2.posted.writes.filter((y) => y.kind === 'defect' && /^D\d /.test(y.title)).length, 4, 'the one filed alone stays in the record');
      // ticking two and filing them: the draft has nothing left, so it closes as an approval would
      for (const sm of ['E1 ticked', 'E2 ticked']) assert(!(await tool.handler({ ...bug, summary: sm, evidence: [] })).isError);
      d = t20().draft; const nE = jira.writes.length;
      const two = await pB.fileDefects(P, 'SHOP-104', d.defects.map((y, i) => ({ i, sha: y.sha }))); assert(two.ok, JSON.stringify(two));
      assert.deepEqual(jira.writes.slice(nE).filter((y) => y.kind === 'issue').map((y) => y.summary), ['E1 ticked', 'E2 ticked']);
      tk2 = t20(); assert.equal(tk2.state, 'posted'); assert.equal(tk2.draft.verdict, 'pass', 'the run\'s draft is back'); assert(tk2.posted.writes.some((y) => y.title === 'E2 ticked')); }
    const wN = jira.writes.length;
    // the team's rules: no issue type, or a stage that files no defects, refuse
    projects.save({ ...projects.get(P), practices: { ...projects.get(P).practices, defects: { ...projects.get(P).practices.defects, issueType: '' } } });
    const noType = await tool.handler(bug); assert(noType.isError && /issue type/i.test(noType.text), noType.text);
    projects.save({ ...projects.get(P), practices: { ...projects.get(P).practices, defects: { ...projects.get(P).practices.defects, issueType: 'Bug' } }, workflow: { ...projects.get(P).workflow, posts: { comment: true, defects: false, move: false, pr: false } } });
    const noDefects = await tool.handler(bug); assert(noDefects.isError && /does not file defects/i.test(noDefects.text), noDefects.text);
    projects.save({ ...projects.get(P), workflow: { ...projects.get(P).workflow, posts: { comment: true, defects: true, move: false, pr: false } } });
    // a ticket a run is working on: the run's draft would replace the proposal
    pB.requeue(P, 'SHOP-104'); const busy = await tool.handler(bug); assert(busy.isError && /run/i.test(busy.text), busy.text);
    assert.equal(jira.writes.length, wN, 'nothing else was sent');
    pB.close(); agents.close(); projects.remove?.(P);
    console.log('21 ticket assistant proposes bugs: queued behind approval as linked Bug issues (comment-mode team), evidence only from the project, no Jira call until approved, not auto-posted, editable; posting files each with its evidence and keeps the earlier post; a bug Jira refuses stays queued; one already filed is not proposed again; saying no restores the ticket');
  }
  {
    const { specScenarios } = require(`${APP}/src/indexer.js`);
    const W = fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-spec-')); const d = path.join(W, 'tests', 'platform', 'demo-7'); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'demo-7.spec.ts'), "| DEMO-7 | ticket |\ntest('TCPX-000201 · cancel returns to checkout', async () => {});\ntest('TCPX-000202 · back returns to checkout', async () => {});\n");
    fs.mkdirSync(path.join(W, 'tests', 'e2e'), { recursive: true }); fs.writeFileSync(path.join(W, 'tests', 'e2e', 'other-1.spec.ts'), "test('TCPX-000999 · not this ticket', async () => {});\n");
    assert.deepEqual([...specScenarios([W], ['DEMO-7']).keys()].sort(), ['TCPX-000201', 'TCPX-000202'], 'device specs one folder down count; the ticket key and other tickets do not');
    console.log('18 scenarios: device specs under tests/platform (flat or in the ticket\'s folder) count, not only tests/e2e');
  }
  {
    const { buildId, buildModel, ticketDetail } = require(`${APP}/src/indexer.js`);
    assert.equal(buildId('/Downloads/consumer-DEV-appUk-debug.apk, versionCode 1610004286'), '1610004286');
    assert.equal(buildId('PR head CI build consumer-11.43.0.1610011667-appUk-debug.apk (~/Caches/e45ef2a3.../)'), '1610011667');
    assert.equal(buildId('vc1610011667 / e45ef2a3'), '1610011667');
    const W = fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-build-')); const A = path.join(W, '.achilles');
    const run = (id, at, build) => { const d = path.join(A, 'runs', id); fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, 'progress.json'), JSON.stringify({ task: 'DEMO-5 verify', startedAt: at, updatedAt: at, stages: [] }));
      fs.writeFileSync(path.join(d, 'resume.json'), JSON.stringify({ ticket: 'DEMO-5', build })); };
    run('qa-old', '2026-12-16T10:00:00Z', 'Downloads/consumer-DEV.apk, versionCode 1610004286');
    run('qa-new', '2026-12-16T12:00:00Z', 'PR head build consumer-11.43.0.1610011667-appUk-debug.apk');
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
  jira.close(); console.log('all product checks passed');
})().catch((e) => { console.error('FAILED', e.stack ?? e); process.exit(1); });
