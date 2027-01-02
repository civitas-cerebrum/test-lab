// What a new person meets first, through the same calls the window makes: the OK runs need for a folder, a Jira token
// that is missing or refused, an API key without Claude Code, removing a project. Stand-ins only, fictional data.
const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path');
const { sessionKit } = require('./session-kit.js');
const { setupProduct } = require('../src/product/index.js');
const coord = require('../src/coordinator.js');
delete process.env.CLAUDE_CONFIG_DIR;
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (fn, what, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await wait(40); } throw new Error(`timed out waiting: ${what}`); };
const temp = require('./temp.js'); const T = fs.realpathSync.native(temp('t'));

(async () => {
  const jira = await require('./jira-stub.js')();
  const kit = sessionKit(T, 'on');
  const cfg = path.join(T, 'claude.json'); const before = { numStartups: 3, projects: { '/elsewhere': { allowedTools: ['Read'] } } };
  fs.writeFileSync(cfg, JSON.stringify(before));
  Object.assign(process.env, { TEST_LAB_ENGINE: 'fake', TEST_LAB_HARNESS: '1', TEST_LAB_JIRA_BASE: jira.url, TEST_LAB_NPM_REGISTRY: 'http://127.0.0.1:9', TEST_LAB_CLAUDE_BIN: kit.bin, TEST_LAB_CLAUDE_CONFIG: cfg, TEST_LAB_SESSION_POLL_MS: '50' });
  const safeStorage = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${Buffer.from(s).toString('hex')}`), decryptString: (b) => Buffer.from(b.toString().replace(/^enc:/, ''), 'hex').toString() };
  // what the coordinator is told of a project, as the app writes it
  const told4 = (X, id) => coord.sessionsBody([{ name: 'Shop', status: X.product.statusOf(id), sessions: X.product.pipeline.sessions(id) }]).projects[0];
  const open = (D, more = {}) => {
    const call = {}; const told = []; let coordinator = 0; fs.mkdirSync(D, { recursive: true });
    const product = setupProduct({ app: { getPath: () => D, isPackaged: false }, ipcMain: { handle: (n, fn) => { call[n] = (...a) => fn({}, ...a); } }, safeStorage, Notification: { isSupported: () => false }, send: () => {}, sessionsHome: () => kit.home, notifyEvent: (e) => told.push(e), onTrusted: () => { coordinator += 1; }, ...more });
    return { D, call, product, told, coordinator: () => coordinator };
  };
  const checkout = (name) => { const d = path.join(T, name); fs.mkdirSync(path.join(d, '.git'), { recursive: true }); return d; };
  const base = (repo, more = {}) => ({ name: 'Web shop', jira: { site: 'x.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, repo, environments: [{ name: 'staging', url: 'https://staging.shop.example.test' }], accounts: [], workflow: { trigger: ['Ready for QA'], types: ['Story', 'Bug'], pollMinutes: 15 }, agent: { autonomy: 'auto', model: 'claude-opus-5-5', budgetUsd: 15 }, ...more });
  const A = open(path.join(T, 'data')); const { call } = A;
  assert((await call['studio-jira-connect']({ site: 'x.atlassian.net', email: 'qa@example.test', token: 'stub-token' })).ok);
  const repo = checkout('shop'); const made = await call['studio-save-project']({ project: base(repo) }); assert(made.ok, JSON.stringify(made)); const pid = made.project.id;
  const status = (p = pid) => call['studio-status'](p); const ticket = async (key, p = pid) => (await status(p)).tickets.find((t) => t.key === key);
  const bgs = () => kit.starts().length; const answer = () => kit.answer(A.product.pipeline, pid);

  { // 0 a whole Jira link, or a space around the e-mail, at Connect: the project finds its token all the same
    const link = 'https://X.atlassian.net/jira/projects?selected=1'; const B = open(path.join(T, 'data-link')); const c = await B.call['studio-jira-connect']({ site: ` ${link}`, email: ' qa@example.test ', token: 'stub-token' }); assert(c.ok, JSON.stringify(c)); assert.deepEqual([c.site, c.email], ['x.atlassian.net', 'qa@example.test'], 'the window goes on with the cleaned address');
    const m = await B.call['studio-save-project']({ project: base(checkout('shop-link'), { jira: { site: link, email: ' qa@example.test ', projectKey: 'SHOP' } }) }); assert(m.ok, JSON.stringify(m)); assert.equal(m.project.jiraTokenSet, true, 'the project says it has no token'); assert((await B.call['studio-poll'](m.project.id)).ok); const D = await B.call['studio-jira-discover']({ site: link, email: 'qa@example.test ', projectKey: 'SHOP' }); assert(D.ok, JSON.stringify(D)); B.product.pipeline.close();
    // one saved this way by an earlier Test Lab finds its token at the next start; somebody else's, another site's, or one whose name does not say whose it is, is left alone
    const f = path.join(T, 'data-link', 'vault.json'); const good = 'jira:x.atlassian.net:qa_example.test'; const cases = [['jira:https:__x.atlassian.net_jira_projects:qa_example.test', true], ['jira:x.atlassian.net:_qa_example.test_', false], ['jira:x.atlassian.net.:qa_example.test', true], [`jira:https:__x.atlassian.net_jira_software_c_projects_shop_boards_12_backlog_${'x'.repeat(80)}`.slice(0, 120), false], ['jira:https:__y.atlassian.net_x.atlassian.net:qa_example.test', false], ['jira:https:__x.atlassian.net.evil.test_:qa_example.test', false], ['jira:https:__x.atlassian.net_jira:other_example.test', false]];
    const one = JSON.parse(fs.readFileSync(f, 'utf8')); const token = one[good]; assert(token, Object.keys(one).join());
    for (const [name, found] of cases) { const v = { ...one, [name]: token }; delete v[good]; fs.writeFileSync(f, JSON.stringify(v)); const C = open(path.join(T, 'data-link')); assert.equal((await C.call['studio-state']()).projects[0].jiraTokenSet, found, name); assert.equal(good in JSON.parse(fs.readFileSync(f, 'utf8')), found, name); C.product.pipeline.close(); }
    console.log('0 a pasted Jira link and a space around the e-mail: cleaned once at Connect; a token stored under the raw text is found again');
  }
  { // 1 a folder Claude Code was not told about: nothing starts, nothing fails, the queue waits with the reason
    assert((await call['studio-poll'](pid)).ok); let st = await status();
    assert.deepEqual(st.trust?.folders.map((f) => [f.dir, f.record, f.home, f.own]), [[repo, repo, false, true]], 'the project does not say that its runs need the OK');
    await call['studio-on'](pid, true); await wait(1500); st = await status();
    const q = st.tickets.filter((t) => ['SHOP-101', 'SHOP-102', 'SHOP-104'].includes(t.key));
    assert.deepEqual(q.map((t) => [t.state, t.runs.length]), [['queued', 0], ['queued', 0], ['queued', 0]], `auto pick-up went through the queue: ${JSON.stringify(q.map((t) => [t.key, t.state, t.error]))}`);
    assert.equal(bgs(), 0, 'a session was started'); assert(q.every((t) => /^Waits for your OK: /.test(t.error) && t.error.includes(repo)), 'the ticket does not say what it waits for');
    assert.equal(A.told.filter((e) => /runs need your OK/.test(e.title)).length, 1, 'said once, also when the window is not looked at');
    const r = await call['studio-run'](pid, 'SHOP-101'); assert(!r.ok && r.held && r.trust.includes(repo)); assert.equal((await ticket('SHOP-101')).state, 'queued', 'Run test in an untrusted folder failed the ticket');
    assert.deepEqual(JSON.parse(fs.readFileSync(cfg, 'utf8')), before, 'Claude Code\'s settings changed without a click');
    { const j = told4(A, pid); assert(j.foldersNeedOk.length === 1 && j.tickets.filter((t) => t.state === 'queued').every((t) => /^Waits for your OK: /.test(t.error)), `the coordinator is not told what the runs wait for: ${JSON.stringify(j)}`); }
    console.log('1a untrusted folder, auto pick-up on: 3 tickets stay queued with the reason, no start, nothing trusted');
    // the coordinator asks for one: it is queued with the same reason, not refused
    const asked = await A.product.pipeline.request(pid, 'SHOP-104'); assert(asked.ok && asked.queued && /has not been told/.test(asked.message) && /After that it starts/.test(asked.message) && !asked.started, JSON.stringify(asked)); assert.equal((await ticket('SHOP-104')).asked, true);
    // the OK: only that folder, after a copy; the queue goes on by itself
    assert.equal((await call['studio-allow-runs'](pid, null, [T, '/elsewhere'])).folders, 0); assert.equal((await call['studio-allow-runs'](pid)).folders, 0); assert.deepEqual(JSON.parse(fs.readFileSync(cfg, 'utf8')), before, 'a folder no run waits for, or that was not shown, was recorded');
    const ok = await call['studio-allow-runs'](pid, null, [repo]); assert(ok.ok, JSON.stringify(ok));
    const now = JSON.parse(fs.readFileSync(cfg, 'utf8')); const added = Object.keys(now.projects).filter((k) => !before.projects[k]);
    assert.equal(added.length, 1); assert(coord.trusted(cfg, repo)); assert.deepEqual({ ...now, projects: before.projects }, before); assert.equal(fs.readdirSync(path.join(A.D, 'claude-config-backups')).length, 1);
    assert.equal(A.coordinator(), 1, 'the coordinator is not told that a folder was allowed');
    await until(async () => (await status()).active, 'the first ticket starts by itself after the OK'); st = await status(); assert.equal(st.trust, null); assert(st.tickets.every((t) => !/Waits for your OK/.test(t.error ?? '')), 'the reason outlived the OK');
    await call['studio-on'](pid, false); await until(async () => { answer(); return !(await status()).active; }, 'the run ends', 30000); await until(async () => { answer(); return ['awaiting-approval'].includes((await ticket('SHOP-104')).state); }, 'the asked one ran too, with the switch off', 40000);
    console.log('1b the OK is recorded for that folder only, with a copy; the queue goes on by itself, an asked run too');
  }
  { // 1c Claude Code refuses although its settings have the OK: undone, queued as before, held for the click (no loop)
    const n = bgs(); fs.writeFileSync(path.join(kit.home, 'refuse-trust'), ''); const drafted = (await status()).tickets.find((t) => t.state === 'awaiting-approval').key;
    await call['studio-requeue'](pid, 'SHOP-102'); const r = await call['studio-run'](pid, 'SHOP-102'); assert(!r.ok && r.trust, JSON.stringify(r)); let t = await ticket('SHOP-102');
    assert.equal(t.state, 'queued', `a start Claude Code refused as not trusted failed the ticket: ${t.error}`); assert.match(t.error, /Waits for your OK/); const runs = t.runs.length;
    await call['studio-on'](pid, true); await wait(1200); assert.equal(bgs(), n + 1, 'the refused start was tried again without the person'); t = await ticket('SHOP-102'); assert.equal(t.runs.length, runs, 'a run that never started is listed'); await call['studio-on'](pid, false);
    // a rerun over a draft that waits keeps the draft when nothing starts
    const again = await call['studio-run'](pid, drafted, { again: true }); assert(!again.ok && again.trust); const d = await ticket(drafted); assert(d.state === 'awaiting-approval' && d.draft?.text && !d.earlier.length, 'the draft was set aside for a run that did not start');
    fs.rmSync(path.join(kit.home, 'refuse-trust')); assert((await call['studio-allow-runs'](pid, null, [repo])).ok); assert.equal((await status()).trust, null);
    assert((await call['studio-run'](pid, 'SHOP-102')).ok); await until(async () => { answer(); return (await ticket('SHOP-102')).state === 'awaiting-approval'; }, 'it runs after the OK', 30000);
    console.log('1c refused by Claude Code itself: queued with its draft untouched, one try only, goes after the click');
  }
  { // 2 the Jira token: missing is known without asking Jira; refused and not reachable are told apart
    const again = await call['studio-save-project']({ project: base(checkout('other'), { name: 'No token', jira: { site: 'x.atlassian.net', email: 'other@example.test', projectKey: 'SHOP' } }) }); assert(again.ok, JSON.stringify(again)); const p2 = again.project.id;
    let st = await status(p2); assert.equal(st.lastErrorKind, 'signin', 'a missing token is not said before anything asks Jira'); assert.match(st.lastError, /No Jira token is saved/); { const j = told4(A, p2); assert.equal(j.jiraErrorKind, 'signin', 'the coordinator is not told of a missing token'); assert.match(j.jiraError, /No Jira token is saved/); }
    assert.equal((await call['studio-poll'](p2)).ok, false); assert.match((await status(p2)).lastError, /Settings → Jira/);
    assert(!(await call['studio-jira-connect']({ site: 'x.atlassian.net', email: 'other@example.test', token: 'wrong' })).ok);
    const vault = path.join(A.D, 'vault.json');  const { createVault } = require('../src/product/vault.js'); createVault({ file: vault, safeStorage }).set(require('../src/product/projects.js').tokenName('x.atlassian.net', 'other@example.test'), 'expired-token');
    const B = open(path.join(T, 'data')); // (a fresh start reads the token that Jira no longer takes)
    try {
      await B.call['studio-poll'](p2); st = await B.call['studio-status'](p2); assert.equal(st.lastErrorKind, 'signin'); assert.match(st.lastError, /refused the sign-in/);
      for (const as of ['empty', '400', 'header']) { jira.nobody.as = as; await B.call['studio-poll'](p2); st = await B.call['studio-status'](p2); assert.equal(st.lastErrorKind, 'signin', `Jira answers a refused token with "${as}": the project looks healthy`); } jira.nobody.as = null;
      await B.call['studio-on'](p2, true); const n0 = jira.denied.length; assert(n0 > 0); B.product.pipeline.trustGiven(); await wait(1500); assert.equal(jira.denied.length, n0, 'a refused check was asked again at once'); await B.call['studio-on'](p2, false);
    } finally { B.product.close(); }
    process.env.TEST_LAB_JIRA_BASE = 'http://127.0.0.1:9'; const C = open(path.join(T, 'data')); process.env.TEST_LAB_JIRA_BASE = jira.url;
    try { await C.call['studio-poll'](pid); st = await C.call['studio-status'](pid); assert.equal(st.lastErrorKind, 'unreachable'); assert.match(st.lastError, /could not be reached/); } finally { C.product.close(); }
    { const real = globalThis.fetch; let code = 500; const E = open(path.join(T, 'data')); globalThis.fetch = async (u, o) => (String(u).startsWith(jira.url) ? new Response(JSON.stringify({ errorMessages: ['Something broke'] }), { status: code }) : real(u, o));
      try { for (code of [500, 503]) { await E.call['studio-poll'](pid); st = await E.call['studio-status'](pid); assert.equal(st.lastErrorKind, 'server', 'an answer is not "not reachable"'); assert(st.lastError.startsWith(`Jira answered ${code}`), st.lastError); } } finally { globalThis.fetch = real; E.product.close(); } }
    console.log('2 the Jira token: missing said at once, refused and not reachable told apart, a failed check is not repeated at once');
  }
  { // 2b a keychain that is locked: said as that, never as "no token is saved"; the check goes on once it is open
    let locked = true; const B = open(path.join(T, 'data'), { safeStorage: { ...safeStorage, decryptString: (b) => { if (locked) throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.'); return safeStorage.decryptString(b); } } });
    try {
      let st = await B.call['studio-status'](pid); const says = /cannot be read now: this computer's keychain is locked/; assert.match(st.lastError ?? '', says); assert.equal(st.lastErrorKind, 'keychain'); assert.equal(told4(B, pid).jiraErrorKind, 'keychain');
      const r = await B.call['studio-poll'](pid); assert(!r.ok && says.test(r.error), JSON.stringify(r)); assert.equal((await B.call['studio-status'](pid)).lastErrorKind, 'keychain'); const site = { site: 'x.atlassian.net', email: 'qa@example.test' }; for (const c of ['studio-jira-connect', 'studio-jira-discover']) assert.match((await B.call[c](site)).error, says, c); assert.match((await B.call['studio-jira-connect']({ ...site, email: 'nobody@example.test' })).error, /Enter the API token/);
      locked = false; assert((await B.call['studio-poll'](pid)).ok); st = await B.call['studio-status'](pid); assert(!st.lastError, st.lastError);
    } finally { B.product.close(); }
    console.log('2b a locked keychain is said as that, for every way to Jira, and one check after it is open brings Jira back');
  }
  { // 7 removing a project: refused while it works; then everything of it in Test Lab goes, and nothing else
    const state = (D = A.D) => path.join(D, 'projects', pid); const vaultNames = () => Object.keys(JSON.parse(fs.readFileSync(path.join(A.D, 'vault.json'), 'utf8')));
    const third = await call['studio-save-project']({ project: base(checkout('third'), { name: 'Same Jira' }) }); assert(third.ok); const p3 = third.project.id; await call['studio-poll'](p3);
    const acc = await call['studio-save-part']({ pid, part: { accounts: [{ label: 'Admin', username: 'admin@example.test', password: 'pw-one-fixture' }] } }); assert(acc.ok); assert((await call['studio-save-permission']({ pid, action: 'comment', on: true })).ok);
    // with rules of the team: a yes for a command, the copy of a rules file, a report's date, a log
    const reports = path.join(T, 'reports'); fs.mkdirSync(reports); for (const [part, v] of [['gate', { argv: ['node', path.join(repo, 'check.js')], timeoutSec: 20 }], ['report', { at: '00:00', dir: reports }]]) { const r = await call['studio-save-custom'](pid, part, v); assert(r.ok, r.error); }
    { const i = await call['studio-custom-info'](pid); assert((await call['studio-confirm-command'](pid, 'gate', i.commands.gate.hash)).ok); fs.mkdirSync(path.join(A.D, 'rules-cache'), { recursive: true }); fs.writeFileSync(path.join(A.D, 'rules-cache', `${pid}.json`), '{}'); fs.writeFileSync(path.join(state(), 'audit.jsonl'), '{}\n'); assert(['rules', 'commands', 'permissions'].every((k) => vaultNames().includes(`${k}:${pid}`)) && fs.readFileSync(path.join(A.D, 'reports.json'), 'utf8').includes(pid), 'the check has nothing to look for'); }
    const named = (d = A.D) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => { const f = path.join(d, e.name); return e.name.includes(pid) ? [f] : e.isDirectory() ? named(f) : fs.readFileSync(f, 'utf8').includes(pid) ? [f] : []; }); assert(named().length > 4);
    fs.writeFileSync(path.join(repo, 'keep.txt'), 'the person\'s own file'); fs.mkdirSync(path.join(A.D, 'projects', 'not-a-project'), { recursive: true });
    process.env.TEST_LAB_FAKE_STEP_MS = '400'; assert((await call['studio-run'](pid, 'SHOP-101')).ok); const no = await call['studio-project-remove'](pid); assert(!no.ok && /SHOP-101 is running/.test(no.error), JSON.stringify(no));
    assert(A.product.projects.get(pid) && fs.existsSync(path.join(state(), 'state.json')) && vaultNames().includes(`account:${pid}:ADMIN`), 'a refused removal took something'); process.env.TEST_LAB_FAKE_STEP_MS = '30';
    assert((await call['studio-stop'](pid)).ok); await until(async () => !(await status()).active, 'stopped'); const jobs = fs.readdirSync(path.join(kit.home, '.claude', 'jobs')).length; const writes = jira.writes.length; const settings = fs.readFileSync(cfg, 'utf8');
    const late = call['studio-poll'](pid); const yes = await call['studio-project-remove'](pid); assert(yes.ok && yes.tokenKept, JSON.stringify(yes)); await late; await wait(300);
    assert(!A.product.projects.get(pid)); assert(!fs.existsSync(state()), 'its data stayed, or a check on its way wrote it again'); assert.deepEqual(vaultNames().filter((n) => n.includes(pid)), [], 'a secret of it stayed'); assert.deepEqual(named(), [], 'Test Lab still has something of it'); assert(fs.existsSync(reports), 'the team\'s own folder was deleted');
    assert(vaultNames().some((n) => n.startsWith('jira:') && n.includes('qa_example.test')), 'the token another project uses was deleted');
    assert(fs.existsSync(path.join(repo, 'keep.txt')) && fs.existsSync(path.join(repo, '.testlab')) && fs.existsSync(path.join(A.D, 'projects', 'not-a-project')) && fs.existsSync(path.join(A.D, 'projects', p3, 'state.json')), 'something outside the project\'s own data was deleted');
    assert.equal(fs.readdirSync(path.join(kit.home, '.claude', 'jobs')).length, jobs, 'a past session was deleted'); assert.equal(jira.writes.length, writes); assert.equal(fs.readFileSync(cfg, 'utf8'), settings, 'Claude Code\'s settings were touched');
    // the same folder and Jira project again: a new project, with nothing of the old one
    const anew = await call['studio-save-project']({ project: base(repo) }); assert(anew.ok); const n = await status(anew.project.id); assert.deepEqual(n.tickets, []); assert.equal(anew.project.workflow.permissions.comment, false); 
    for (const x of A.product.projects.all().projects.map((y) => y.id)) assert((await call['studio-project-remove'](x)).ok); assert.deepEqual((await call['studio-state']()).projects, []); assert.deepEqual(vaultNames().filter((x) => x.startsWith('jira:')), [], 'the last project\'s Jira token stayed');
    console.log('7 a project is removed with its data and secrets only; refused while a ticket runs; a check on its way writes nothing back');
  }
  A.product.close();
  { // 7b also between the click on Run test and its session, while it is posted, and while its session is talked to
    const D = path.join(T, 'busy'); fs.mkdirSync(D); process.env.TEST_LAB_CLAUDE_CONFIG = cfg; const E = open(D); const c = E.call;
    assert((await c['studio-jira-connect']({ site: 'x.atlassian.net', email: 'qa@example.test', token: 'stub-token' })).ok); const s = await c['studio-save-project']({ project: base(repo) }); const q = s.project.id; await c['studio-poll'](q); assert((await c['studio-allow-runs'](q, null, [repo])).ok || !(await c['studio-status'](q)).trust);
    const going = c['studio-run'](q, 'SHOP-101'); const mid = await c['studio-project-remove'](q); assert(!mid.ok && /SHOP-101 is running/.test(mid.error), `removed while a run starts: ${JSON.stringify(mid)}`); assert((await going).ok);
    await until(async () => { kit.answer(E.product.pipeline, q); return (await c['studio-status'](q)).tickets.find((t) => t.key === 'SHOP-101').state === 'awaiting-approval'; }, 'a draft', 30000);
    const d = (await c['studio-status'](q)).tickets.find((t) => t.key === 'SHOP-101').draft; let p = null; jira.during(async () => { p ??= await c['studio-project-remove'](q); }); const sent = await c['studio-approve'](q, 'SHOP-101', d.sha); jira.during(null); assert(sent.ok, JSON.stringify(sent)); assert(p && !p.ok && /being posted/.test(p.error), `removed while it posts: ${JSON.stringify(p)}`);
    const run = (await c['studio-status'](q)).tickets.find((t) => t.key === 'SHOP-101').runs.at(-1); await until(async () => !(await c['studio-status'](q)).active, 'the run is over'); const talk = await E.product.pipeline.continueSession(q, run.id); assert(talk.ok && talk.talk, JSON.stringify(talk));
    const o = await c['studio-project-remove'](q); assert(!o.ok && /The session of SHOP-101 is open/.test(o.error), `removed while its session is talked to: ${JSON.stringify(o)}`); E.product.close();
    console.log('7b a removal is refused while a run starts, while a result is posted and while a finished session is open again');
  }
  { // 6 an API key, no Claude Code: said before the first run when the copy inside Test Lab does not start; the OK is given without a terminal
    delete process.env.TEST_LAB_ENGINE; const broken = path.join(T, 'broken-claude'); fs.writeFileSync(broken, 'not a program'); const bin = process.env.TEST_LAB_CLAUDE_BIN;
    const D = path.join(T, 'key'); fs.mkdirSync(D); fs.writeFileSync(path.join(D, 'engine.json'), JSON.stringify({ mode: 'api-key' }));
    const { createVault } = require('../src/product/vault.js'); process.env.TEST_LAB_CLAUDE_BIN = broken; const K = open(D);
    assert.match(K.product.whyNot(), /Settings → App/); assert.doesNotMatch(K.product.whyNot(), /project setup/);
    createVault({ file: path.join(D, 'vault.json'), safeStorage }).set('claude:api-key', 'sk-ant-fixture'); await K.call['studio-engine']({ recheck: true });
    const e = (await K.call['studio-state']()).engine; assert.deepEqual([e.own.checked, e.own.version], [true, null]); assert.match(K.product.whyNot() ?? '', /inside Test Lab does not start/); K.product.close();
    const good = path.join(T, 'good-claude.js'); fs.writeFileSync(good, "#!/usr/bin/env node\nconsole.log('2.1.400 (Claude Code)');\n"); fs.chmodSync(good, 0o755); let run = good; if (process.platform === 'win32') { run = path.join(T, 'good-claude.cmd'); fs.writeFileSync(run, '@node "%~dp0\\good-claude.js" %*\r\n'); }
    process.env.TEST_LAB_CLAUDE_BIN = run; process.env.TEST_LAB_CLAUDE_CONFIG = path.join(T, 'fresh', 'claude.json'); fs.mkdirSync(path.join(T, 'fresh')); const G = open(D); await G.call['studio-engine']({ recheck: true }); assert.equal(G.product.whyNot(), null); assert.equal((await G.call['studio-state']()).engine.own.version, '2.1.400');
    // no Claude Code was ever used here: its settings file does not exist yet, and Allow still gives the OK
    assert((await G.call['studio-jira-connect']({ site: 'x.atlassian.net', email: 'qa@example.test', token: 'stub-token' })).ok); const mine = checkout('mine'); const g = await G.call['studio-save-project']({ project: base(mine) }); assert(g.ok); await G.call['studio-poll'](g.project.id);
    const w = await G.call['studio-run'](g.project.id, 'SHOP-101'); assert(!w.ok && w.trust && !/terminal|run "claude"/.test(w.error), `somebody without Claude Code is told to use it: ${w.error}`);
    assert((await G.call['studio-allow-runs'](g.project.id, null, [mine])).ok); assert(coord.trusted(process.env.TEST_LAB_CLAUDE_CONFIG, mine)); assert.equal((await G.call['studio-status'](g.project.id)).trust, null); G.product.close(); process.env.TEST_LAB_CLAUDE_BIN = bin;
    console.log('6 API key without Claude Code: a copy that does not start is said at setup, and the folder\'s OK needs no terminal');
  }
  { // 8 the list of projects and its copy are both damaged: the setup says so and names the file, until a project is saved
    const D = path.join(T, 'lost'); fs.mkdirSync(D); for (const n of ['projects.json', 'projects.json.bak']) fs.writeFileSync(path.join(D, n), '{"active":"web-shop","projects":[{"na'); const lost = async (X) => (await X.call['studio-state']()).lost;
    let L = open(D); const kept = await lost(L); assert.match(kept?.name ?? '', /^projects\.json\.broken-\d{4}/, JSON.stringify(kept)); assert.equal(kept.folder, D); assert(fs.existsSync(path.join(D, kept.name))); L.product.close(); L = open(D); assert.deepEqual(await lost(L), kept, 'said after a restart too');
    const p = await L.call['studio-save-project']({ project: base(checkout('again')) }); assert(p.ok, JSON.stringify(p)); assert.equal(await lost(L), undefined); assert((await L.call['studio-project-remove'](p.project.id)).ok); assert.equal(await lost(L), null, 'a list that somebody emptied is not lost'); L.product.close(); L = open(path.join(T, 'new')); assert.equal(await lost(L), null, 'a first start'); L.product.close();
    console.log('8 a list of projects that was lost is said on the setup page, with the file that was kept');
  }
  { // 9 what runs use is damaged: its last good copy takes its place; without one it is said and nothing starts, by itself or by hand, until it is chosen again
    const D = path.join(T, 'engine'); const f = path.join(D, 'engine.json'); const cut = '{"mode":"api-'; fs.mkdirSync(D); process.env.TEST_LAB_CLAUDE_CONFIG = path.join(T, 'engine-claude.json'); fs.writeFileSync(process.env.TEST_LAB_CLAUDE_CONFIG, '{}');
    let X = open(D); assert((await X.call['studio-engine']({ mode: 'api-key' })).ok); X.product.close(); fs.writeFileSync(f, cut); X = open(D); let e = (await X.call['studio-state']()).engine; assert.deepEqual([e.mode, e.unsure], ['api-key', null], 'the last good copy is not used'); assert(!X.told.some((n) => /choose what runs use/.test(n.title))); const back = X.told.filter((n) => /^The settings of how runs use Claude were damaged and are restored$/.test(n.title)); assert(back.length === 1 && back[0].always && /kept as engine\.json\.broken-/.test(back[0].body), JSON.stringify(X.told)); X.product.close(); X = open(D); await X.call['studio-state'](); assert(!X.told.some((n) => /restored/.test(n.title)), 'told again at the next start'); X.product.close();
    for (const n of fs.readdirSync(D).filter((x) => x.startsWith('engine.json'))) fs.writeFileSync(path.join(D, n), cut); X = open(D); await X.call['studio-engine']({ recheck: true });
    for (const when of ['at the start', 'after a restart']) { e = (await X.call['studio-state']()).engine; assert.equal(e.mode, null, `${when}: another sign-in is used`); assert.match(e.unsure ?? '', /were damaged .*No run starts until you choose/); assert.equal(X.told.filter((n) => /choose what runs use/.test(n.title)).length, 1, `${when}: it is not told`); if (when === 'at the start') { X.product.close(); X = open(D); } }
    assert((await X.call['studio-jira-connect']({ site: 'x.atlassian.net', email: 'qa@example.test', token: 'stub-token' })).ok); const r = checkout('engine-shop'); const p = await X.call['studio-save-project']({ project: base(r) }); assert(p.ok, JSON.stringify(p)); const id = p.project.id; assert((await X.call['studio-poll'](id)).ok); assert((await X.call['studio-allow-runs'](id, null, [r])).ok); const n0 = kit.starts().length;
    assert.match((await X.call['studio-run'](id, 'SHOP-101')).error ?? '', /No run starts until you choose/); X.product.pipeline.setOn(id, true); assert(X.product.pipeline.runAfter(id, 'SHOP-102').ok); assert.match((await X.product.pipeline.run(id, 'SHOP-101')).error ?? '', /No run starts/); await wait(600); let s = await X.call['studio-status'](id); assert.equal(s.active, null); assert.equal(kit.starts().length, n0, 'a run started with nobody knowing whose sign-in it uses'); assert(s.tickets.every((t) => t.state === 'queued' || !t.runs.length) && /No run starts/.test(s.noEngine), JSON.stringify(s.noEngine));
    assert.equal((await X.call['studio-engine']({ mode: 'claude-code' })).mode, 'claude-code'); await until(async () => (await X.call['studio-status'](id)).active, 'the queue to go on once it is chosen'); s = await X.call['studio-status'](id); assert(!s.noEngine); assert(!('lost' in JSON.parse(fs.readFileSync(f, 'utf8')))); await X.product.pipeline.stop(id); X.product.close();
    { const d = path.join(T, 'engine-ach'); const a = path.join(d, 'achilles', 'settings.json'); fs.mkdirSync(path.dirname(a), { recursive: true }); fs.writeFileSync(a, '{"au'); fs.writeFileSync(`${a}.bak`, '{"auto":false}'); const Y = open(d); await Y.call['studio-state'](); await wait(50); assert.equal(Y.told.filter((n) => /^The Achilles settings were damaged and are restored$/.test(n.title)).length, 1, JSON.stringify(Y.told)); Y.product.close(); }
    console.log('9 a damaged choice of what runs use: the last good copy is used, or nothing starts until it is chosen again');
  }
  { // 10 quit in the middle of a setup: the token it had stored goes at the next start; a project's own, and one nobody noted, stay
    const D = path.join(T, 'half-setup'); const file = path.join(D, 'vault.json'); const names = () => Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))).sort(); const own = 'jira:x.atlassian.net:qa_example.test'; const half = 'jira:y.atlassian.net:qa_example.test'; const connect = (X, site) => X.call['studio-jira-connect']({ site, email: 'qa@example.test', token: 'stub-token' });
    let X = open(D); assert((await connect(X, 'x.atlassian.net')).ok); assert((await X.call['studio-save-project']({ project: base(checkout('half-shop')) })).ok); assert.deepEqual(names().filter((n) => /^(jira|setup):/.test(n)), [own], 'a note stays after the save');
    assert((await connect(X, 'y.atlassian.net')).ok); assert((await connect(X, 'x.atlassian.net')).ok); assert(names().includes(half), 'not stored while the setup is open'); X.product.close();
    { const v = JSON.parse(fs.readFileSync(file, 'utf8')); v['jira:old.atlassian.net:qa_example.test'] = v[own]; fs.writeFileSync(file, JSON.stringify(v)); }
    X = open(D); assert.deepEqual(names().filter((n) => /^(jira|setup):/.test(n)), ['jira:old.atlassian.net:qa_example.test', own], 'the token of a setup that was quit'); assert.equal((await X.call['studio-state']()).projects[0].jiraTokenSet, true);
    // a setup that waits while another is saved keeps what it stored
    assert((await connect(X, 'y.atlassian.net')).ok); const p = (await X.call['studio-state']()).projects[0]; assert((await X.call['studio-save-project']({ more: true, project: p })).ok); assert(names().includes(half), 'the save of another setup took it'); await X.call['studio-setup-left'](); assert(!names().includes(half));
    // the list of projects is lost: nobody can say what is used, so nothing goes
    // (held: another program does not let it be read; its token stays then too, and goes on being known as a setup's)
    assert((await connect(X, 'x.atlassian.net')).ok); X.product.close(); const left = () => names().includes(own); const list = (n) => path.join(D, n);
    { const real = fs.readFileSync; const { renameSync } = fs; const held = (f) => { if (/projects\.json(\.bak)?$/.test(String(f))) throw Object.assign(new Error('EPERM: held'), { code: 'EPERM' }); }; fs.readFileSync = (f, ...a) => { held(f); return real(f, ...a); }; fs.renameSync = (f, ...a) => { held(f); return renameSync(f, ...a); };
      try { X = open(D); await X.call['studio-setup-left'](); } finally { fs.readFileSync = real; fs.renameSync = renameSync; } assert(left(), 'a token went while the list of projects could not be read'); assert(names().some((n) => n.startsWith('setup:')), 'it is not known as a setup\'s any more'); X.product.close(); }
    for (const n of ['projects.json', 'projects.json.bak']) fs.writeFileSync(list(n), '{ broken'); X = open(D); await X.call['studio-state'](); assert(left(), 'at the start with a lost list'); await X.call['studio-setup-left'](); assert(left(), 'a setup that is left while the list is lost takes a token in use');
    assert((await connect(X, 'x.atlassian.net')).ok); await X.call['studio-setup-left'](); assert(left(), 'the same, connected again'); X.product.close(); X = open(D); await X.call['studio-setup-left'](); assert(left(), 'after another start');
    // a list made anew does not know what the old one used: only the removed project's own token goes
    assert((await connect(X, 'y.atlassian.net')).ok); const y = await X.call['studio-save-project']({ project: base(checkout('half-two'), { jira: { site: 'y.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' } }) }); assert(y.ok, JSON.stringify(y)); assert(left()); assert((await X.call['studio-project-remove'](y.project.id)).ok); assert(left() && !names().includes(half), names().join()); X.product.close();
    console.log('10 a Jira token of a setup that was quit in the middle is removed at the next start, and only that');
  }
  jira.close?.();
  console.log('onboarding: all checks passed'); process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
