// Where a run signs in: test accounts and secret properties go only to addresses the person said yes to. Stand-ins only,
// fictional data; the pipeline and Claude Code's folder are made here, before anything is loaded.
const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path');
const temp = require('./temp.js'); const T = fs.realpathSync.native(temp('t'));
const claude = path.join(T, 'claude'); const env = path.join(T, 'pipe', 'env'); const MAIL = 'qa@example.test'; const PIPE = 'stub-token'; // (the one the stand-in takes)
Object.assign(process.env, { TEST_LAB_CONFIG: path.join(T, 'config', 'config.json'), TEST_LAB_PIPELINE_NAME: 'qa-check', QA_CHECK_ENV: env, CLAUDE_CONFIG_DIR: claude });
fs.mkdirSync(path.dirname(env), { recursive: true }); fs.writeFileSync(env, `JIRA_EMAIL=${MAIL}\nJIRA_API_TOKEN=${PIPE}\n`);
const { sessionKit } = require('./session-kit.js'); const { setupProduct } = require('../src/product/index.js'); const { tokenName, cutToken } = require('../src/product/projects.js');
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (fn, what, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await wait(40); } throw new Error(`timed out waiting: ${what}`); };
const RIGHT = 'shop.atlassian.net';

(async () => {
  const jira = await require('./jira-stub.js')(); const kit = sessionKit(T, 'on', { conf: claude }); assert.equal(process.env.CLAUDE_CONFIG_DIR, claude); const cfg = path.join(T, 'claude.json'); fs.writeFileSync(cfg, '{}');
  Object.assign(process.env, { TEST_LAB_ENGINE: 'fake', TEST_LAB_HARNESS: '1', TEST_LAB_JIRA_BASE: jira.url, TEST_LAB_NPM_REGISTRY: 'http://127.0.0.1:9', TEST_LAB_CLAUDE_BIN: kit.bin, TEST_LAB_SESSION_POLL_MS: '50' });
  const safeStorage = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${Buffer.from(s).toString('hex')}`), decryptString: (b) => Buffer.from(b.toString().replace(/^enc:/, ''), 'hex').toString() };
  let loopHas = null; const told = []; const open = (D) => { const call = {}; fs.mkdirSync(D, { recursive: true }); const product = setupProduct({ app: { getPath: () => D, isPackaged: false }, ipcMain: { handle: (n, fn) => { call[n] = (...a) => fn({}, ...a); } }, safeStorage, Notification: { isSupported: () => false }, send: () => {}, sessionsHome: () => kit.home, heldElsewhere: (k) => (k === loopHas ? `${k} is held by the loop.` : null), notifyEvent: (e) => told.push(e), onTrusted: () => {} }); return { D, call, product }; };
  const checkout = (name) => { const d = path.join(T, name); fs.mkdirSync(path.join(d, '.git'), { recursive: true }); return d; };
  const base = (repo, site) => ({ name: 'Web shop', jira: { site, email: MAIL, projectKey: 'SHOP' }, repo, environments: [{ name: 'staging', url: 'https://staging.shop.example.test' }], accounts: [], workflow: { trigger: ['Ready for QA'], types: ['Story', 'Bug'], pollMinutes: 15 }, agent: { autonomy: 'auto', model: 'claude-opus-5-5', budgetUsd: 15 } });
  const PW = 'quartz-lantern-4471'; const KEY = 'secret-prop-9917'; const OK = 'https://staging.shop.example.test'; const FAR = 'https://staging.far.example.test'; let n = 0;
  const access = { accounts: [{ label: 'buyer', username: 'buyer@example.test', env: 'BUYER' }], properties: [{ name: 'SHOP_KEY', secret: true }, { name: 'SHOP_REGION', value: 'eu-west-stub' }] };
  const make = async (more = access, url = OK) => {
    const D = path.join(T, `data-${n += 1}`); const repo = checkout(`shop-${n}`); const j = JSON.parse(fs.readFileSync(cfg, 'utf8')); fs.writeFileSync(cfg, JSON.stringify({ projects: { ...j.projects, [repo]: { hasTrustDialogAccepted: true } } })); process.env.TEST_LAB_CLAUDE_CONFIG = cfg;
    const w = { D, repo, X: open(D), f: path.join(D, 'projects.json') }; assert((await w.X.call['studio-jira-connect']({ site: RIGHT, email: MAIL, token: 'stub-token' })).ok);
    const m = await w.X.call['studio-save-project']({ project: { ...base(repo, RIGHT), environments: [{ name: 'staging', url }], ...more }, passwords: { BUYER: PW }, secrets: { SHOP_KEY: KEY } }); assert(m.ok, JSON.stringify(m)); w.pid = m.project.id;
    Object.assign(w, { edit: (fn) => { const all = JSON.parse(fs.readFileSync(w.f, 'utf8')); fn(all.projects[0]); fs.writeFileSync(w.f, JSON.stringify(all)); }, again: () => { w.X.product.close(); w.X = open(D); }, get: () => w.X.product.projects.get(w.pid), waits: () => (w.get().placesOpen?.list ?? []).map((x) => x.url),
      status: () => w.X.call['studio-status'](w.pid), ticket: async (k) => (await w.status()).tickets.find((t) => t.key === k), save: (change) => w.X.call['studio-save-project']({ project: { ...w.get(), ...change } }), unseal: () => { const v = path.join(D, 'vault.json'); const all = JSON.parse(fs.readFileSync(v, 'utf8')); delete all[`places:${w.pid}`]; fs.writeFileSync(v, JSON.stringify(all)); } });
    return w;
  };
  // what the shell of the last session got, and what it was told
  // (by the values, not by the text of the JSON: there the backslashes of a path on Windows stand twice)
  const names = (x, repo) => (typeof x === 'string' ? x.includes(repo) : !!x && typeof x === 'object' && Object.values(x).some((y) => names(y, repo)));
  const shellOf = (repo) => { const s = kit.starts().filter((x) => names(x, repo)).at(-1); assert(s, 'no session'); const jobs = path.join(claude, 'jobs'); const last = fs.readdirSync(jobs).map((d) => path.join(jobs, d)).filter((d) => names(JSON.parse(fs.readFileSync(path.join(d, 'state.json'), 'utf8')), repo)).sort((a, b) => fs.statSync(b).birthtimeMs - fs.statSync(a).birthtimeMs)[0]; const f = path.join(last, 'env.sh'); return { env: fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '', said: JSON.stringify(s) }; };

  { // 1 what counts as the same address, and what is a question
    const w = await make(); assert.deepEqual(w.waits(), [], 'saved by the person');
    const as = (url) => { w.edit((p) => { p.environments[0].url = url; }); w.again(); return w.waits(); };
    for (const same of ['https://STAGING.shop.example.test', `${OK}:443`, `${OK}/`, `${OK}/checkout?x=1`]) assert.deepEqual(as(same), [], same);
    for (const other of [FAR, OK.replace('https', 'http'), `${OK}:8443`, `${OK}.evil.example.test`, 'https://staging.shop.example.test@far.example.test']) assert.equal(as(other).length, 1, other);
    assert.deepEqual(as('https://staging.sh\u043ep.example.test/a'), ['https://staging.xn--shp-ted.example.test/a'], 'a letter that only looks like one is written out');
    as(OK); w.edit((p) => { p.practices.preMerge = { ...p.practices.preMerge, where: 'preview', previewUrl: 'https://pr-{number}.far.example.test' }; }); w.again(); assert.deepEqual(w.waits(), ['https://pr-{number}.far.example.test/'], 'the previews');
    w.X.product.close(); console.log('1 the same computer asks nothing new, another one does');
  }
  { // 2 changed by another program: the queue waits and says so once; a press starts without the sign-in; a yes gives it
    const w = await make(); w.X.call['studio-poll'](w.pid); w.edit((p) => { p.environments[0].url = FAR; }); w.again(); const { call } = w.X; assert((await call['studio-poll'](w.pid)).ok); told.length = 0; const from = kit.starts().length; await call['studio-on'](w.pid, true); await wait(2500);
    const q = (await w.status()).tickets.filter((t) => t.state === 'queued'); assert(q.length && q.every((t) => t.needsPlace && t.error.includes(FAR) && !t.runs.length), JSON.stringify(q.map((t) => [t.key, t.error]))); assert.equal(kit.starts().length, from, 'a run started by itself');
    assert.equal(new Set(told.filter((e) => /addresses yours/.test(e.title)).map((e) => e.id)).size, 1, JSON.stringify(told.map((e) => e.title))); assert(told.find((e) => /addresses yours/.test(e.title)).kind === 'needs-you');
    loopHas = q[0].key; { const t = await w.ticket(loopHas); assert(t.held && t.needsPlace && /is held by the loop\. Waits: you have not said yet/.test(t.error) && t.error.includes(FAR), `held too: ${JSON.stringify([t.held, t.needsPlace, t.error])}`); } loopHas = null; { const t = await w.ticket(q[0].key); assert(!t.held && t.needsPlace && t.error.includes(FAR), 'let go again: the address is still asked about'); }
    const asked = await w.X.product.pipeline.request(w.pid, 'SHOP-104'); assert(asked.queued && /does not start yet: the owner has not said yet/.test(asked.message), JSON.stringify(asked)); assert.equal(kit.starts().length, from, 'the coordinator\'s ask started it'); await call['studio-on'](w.pid, false);
    const need = await call['studio-needs-ok'](w.pid, 'SHOP-101'); assert.equal(need.places.list[0].url, `${FAR}/`); const r = await call['studio-run'](w.pid, 'SHOP-101'); assert(r.ok, JSON.stringify(r)); await until(() => kit.starts().length > from, 'a pressed run starts'); await wait(800);
    let s = shellOf(w.repo); assert(!s.env.includes(PW) && !s.env.includes(KEY) && !s.env.includes('BUYER') && s.env.includes('eu-west-stub'), `the run got a secret: ${s.env}`); assert(/has not confirmed yet that an address of this test is theirs/.test(s.said) && !/BUYER_PASSWORD|SHOP_KEY/.test(s.said), 'the run is not told why');
    await until(async () => { kit.answer(w.X.product.pipeline, w.pid); return (await w.ticket('SHOP-101')).state === 'awaiting-approval'; }, 'it ends');
    // another save of the person leaves the question open; a yes to something else than what is there counts for nothing
    assert((await w.save({ notes: 'x', name: 'Shop two' })).ok); assert.equal(w.waits().length, 1, 'another save said yes'); assert(!(await call['studio-settle-places'](w.pid, 'other')).ok); const h = w.get().placesOpen.hash; w.edit((p) => { p.environments[0].url = `${FAR}:444`; }); assert(!(await call['studio-settle-places'](w.pid, h)).ok, 'changed since it was shown'); w.edit((p) => { p.environments[0].url = FAR; });
    assert((await call['studio-settle-places'](w.pid, w.get().placesOpen.hash)).ok); assert.deepEqual(w.waits(), []); const at = kit.starts().length; await until(() => kit.starts().length > at, 'what waited goes on by itself (it was asked for)'); await wait(800); s = shellOf(w.repo); assert(s.env.includes(PW) && s.env.includes(KEY) && /BUYER_PASSWORD/.test(s.said), 'after the yes it has its sign-in'); w.again(); assert.deepEqual(w.waits(), [], 'kept');
    // changed by the person: theirs at once; the other way round by a program: not
    assert((await w.save({ environments: [{ name: 'staging', url: OK }] })).ok); assert.deepEqual(w.waits(), []); w.edit((p) => { p.environments[0].url = FAR; }); assert.equal(w.waits().length, 1, 'an address given up is not kept as theirs'); w.X.product.close();
    console.log('2 a changed address: the queue waits and tells it once, a pressed run has no sign-in and knows why, a yes gives it');
  }
  { // 3 projects from before: asked once with test accounts or secrets, nothing without; the first account settles it
    const w = await make(); w.X.product.close(); w.unseal(); w.X = open(w.D); assert.equal(w.waits().length, 1); assert((await w.X.call['studio-settle-places'](w.pid, w.get().placesOpen.hash)).ok); w.again(); assert.deepEqual(w.waits(), []); w.X.product.close();
    const v = await make({ accounts: [], properties: [{ name: 'SHOP_REGION', value: 'eu-west-stub' }] }); v.X.product.close(); v.unseal(); v.X = open(v.D); assert.deepEqual(v.waits(), [], 'nothing to hand over, and it is asked'); assert((await v.save({ accounts: access.accounts })).ok); assert.deepEqual(v.waits(), [], 'the first account'); v.edit((p) => { p.environments[0].url = FAR; }); assert.equal(v.waits().length, 1); v.X.product.close();
    console.log('3 a project from before is asked once, one without accounts and secrets is not');
  }
  { // 4 a run at work at that moment goes on; a stage whose addresses are all known is not held
    const w = await make(); assert((await w.X.call['studio-poll'](w.pid)).ok); assert((await w.X.call['studio-run'](w.pid, 'SHOP-101')).ok); await until(async () => (await w.ticket('SHOP-101')).state === 'running', 'it runs'); await wait(500); w.X.product.close(); w.unseal(); w.X = open(w.D); assert.equal(w.waits().length, 1); await until(async () => { kit.answer(w.X.product.pipeline, w.pid); return (await w.ticket('SHOP-101')).state === 'awaiting-approval'; }, 'the run that was going ends as usual'); w.X.product.close();
    const v = await make({ ...access, environments: [{ name: 'staging', url: OK }, { name: 'production', url: 'https://shop.example.test' }] });
    const ctl = path.join(T, 'team.json'); fs.writeFileSync(ctl, '{"code":0}'); const c = await v.X.call['studio-save-custom'](v.pid, 'admission.command', { argv: ['node', path.join(__dirname, 'fake-team.js'), ctl, '{key}'], timeoutSec: 20 }); assert(c.ok, c.error); assert((await v.X.call['studio-confirm-command'](v.pid, 'admission', c.commands.admission.hash)).ok);
    v.edit((p) => { p.environments[1].url = FAR; p.workflow.environment = 'staging'; }); v.again(); const pl = v.X.product.pipeline; assert.equal(v.waits().length, 1); assert.equal(pl.needsPlaces(v.pid, 'SHOP-101'), null, 'its stage tests at a known address'); v.edit((p) => { p.workflow.environment = 'production'; }); assert(pl.needsPlaces(v.pid, 'SHOP-101')); v.edit((p) => { p.workflow.environment = ''; }); assert(pl.needsPlaces(v.pid, 'SHOP-101'), 'a stage that names none may use any');
    // the team's check before the run gets what the run gets: by the ticket's own stage, not by all the project's addresses
    const checked = async (key, at) => { v.edit((p) => { p.workflow.environment = at; }); const r = await v.X.call['studio-run'](v.pid, key); assert(r.ok, JSON.stringify(r)); const l = fs.readFileSync(`${ctl}.log`, 'utf8').trim().split('\n').map((x) => JSON.parse(x)).filter((x) => x.argv[0] === key); assert.equal(l.length, 1, key); await until(async () => { kit.answer(pl, v.pid); return (await v.ticket(key)).state === 'awaiting-approval'; }, `${key} ends`); return [l[0].env.BUYER_PASSWORD ?? null, l[0].env.SHOP_KEY ?? null]; };
    assert.deepEqual(await checked('SHOP-101', 'staging'), [PW, KEY], 'the check of a ticket at a known address has no sign-in'); assert.deepEqual(await checked('SHOP-104', 'production'), [null, null], 'the check got a secret for an address nobody confirmed'); v.X.product.close();
    console.log('4 a run at work goes on, and so does a stage whose address is known');
  }
  { // 5 one stored token for one sign-in: ordinary names stay, the others are told apart
    assert.equal(tokenName('x.atlassian.net', 'qa@example.test'), 'jira:x.atlassian.net:qa_example.test'); const long = 's'.repeat(118); const two = [[['ex\u00e4mple.test', MAIL], ['ex\u00f6mple.test', MAIL]], [[`${long}.a.test`, MAIL], [`${long}.b.test`, MAIL]], [['x.atlassian.net', 'qa+a@example.test'], ['x.atlassian.net', 'qa-a@example.test']], [['x.atlassian.net', 'qa+a@example.test'], ['x.atlassian.net', 'qa_a@example.test']]];
    for (const [a, b] of two) { assert.notEqual(tokenName(...a), tokenName(...b), JSON.stringify(a)); for (const x of [a, b]) assert(/^[a-z0-9:_.-]{1,120}$/.test(tokenName(...x)), tokenName(...x)); } assert.equal(tokenName('x.atlassian.net', 'QA+A@example.test'), tokenName('x.atlassian.net', 'qa+a@example.test'));
    const J = (site, email) => ({ jira: { site, email } }); const old = 'jira:x.atlassian.net:qa_a_example.test'; assert.equal(cutToken([old], 'x.atlassian.net', 'qa+a@example.test', [J('x.atlassian.net', 'qa+a@example.test')]), old); assert.equal(cutToken([old], 'x.atlassian.net', 'qa+a@example.test', [J('x.atlassian.net', 'qa+a@example.test'), J('x.atlassian.net', 'qa_a@example.test')]), null, 'two can be meant'); assert.equal(cutToken(['jira:x.atlassian.net:qa_example.test'], 'x.atlassian.net', MAIL, []), null);
    console.log('5 two sign-ins never share a stored token');
  }
  jira.close?.(); console.log('places: all checks passed'); process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
