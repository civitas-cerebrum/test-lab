// Which Jira site a sign-in goes to: the QA pipeline's token only to the site that pipeline is set up for, a project's own
// only to its site, and nothing of a request (sign-in, comment, file) to another host that an answer names.
// Stand-ins only, fictional data; the pipeline, its plugin and Claude Code's folder are made here, before anything is loaded.
const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path'); const http = require('node:http');
const temp = require('./temp.js'); const T = fs.realpathSync.native(temp('t'));
const claude = path.join(T, 'claude'); const env = path.join(T, 'pipe', 'env'); const MAIL = 'qa@example.test'; const PIPE = 'stub-token'; // (the one the stand-in takes)
Object.assign(process.env, { TEST_LAB_CONFIG: path.join(T, 'config', 'config.json'), TEST_LAB_PIPELINE_NAME: 'qa-check', QA_CHECK_ENV: env, CLAUDE_CONFIG_DIR: claude });
fs.mkdirSync(path.dirname(env), { recursive: true }); fs.writeFileSync(env, `JIRA_EMAIL=${MAIL}\nJIRA_API_TOKEN=${PIPE}\n`);
const { sessionKit } = require('./session-kit.js'); const { setupProduct } = require('../src/product/index.js'); const settings = require('../src/settings.js');
const { createJiraClient } = require('../src/product/jira.js'); const { createGithub, createPullState } = require('../src/product/github.js');
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (fn, what, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await wait(40); } throw new Error(`timed out waiting: ${what}`); };
const plugin = (list) => { fs.rmSync(path.join(claude, 'plugins'), { recursive: true, force: true }); list.forEach((said, i) => { const d = path.join(claude, 'plugins', 'cache', `market-${i % 2}`, 'qa-check', `1.${i}.0`, 'config'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'pipeline.json'), typeof said === 'string' ? said : JSON.stringify(said)); }); };
const of = (site) => ({ jira: { site } }); const RIGHT = 'shop.atlassian.net'; const OTHER = 'other.atlassian.net';

(async () => {
  const jira = await require('./jira-stub.js')(); const kit = sessionKit(T, 'on', { conf: claude }); assert.equal(process.env.CLAUDE_CONFIG_DIR, claude); const cfg = path.join(T, 'claude.json'); fs.writeFileSync(cfg, '{}');
  Object.assign(process.env, { TEST_LAB_ENGINE: 'fake', TEST_LAB_HARNESS: '1', TEST_LAB_JIRA_BASE: jira.url, TEST_LAB_NPM_REGISTRY: 'http://127.0.0.1:9', TEST_LAB_CLAUDE_BIN: kit.bin, TEST_LAB_SESSION_POLL_MS: '50' });
  const safeStorage = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${Buffer.from(s).toString('hex')}`), decryptString: (b) => Buffer.from(b.toString().replace(/^enc:/, ''), 'hex').toString() };
  const open = (D, storage = safeStorage) => { const call = {}; fs.mkdirSync(D, { recursive: true }); const product = setupProduct({ app: { getPath: () => D, isPackaged: false }, ipcMain: { handle: (n, fn) => { call[n] = (...a) => fn({}, ...a); } }, safeStorage: storage, Notification: { isSupported: () => false }, send: () => {}, sessionsHome: () => kit.home, notifyEvent: () => {}, onTrusted: () => {} }); return { D, call, product }; };
  const checkout = (name) => { const d = path.join(T, name); fs.mkdirSync(path.join(d, '.git'), { recursive: true }); return d; };
  const base = (repo, site) => ({ name: 'Web shop', jira: { site, email: MAIL, projectKey: 'SHOP' }, repo, environments: [{ name: 'staging', url: 'https://staging.shop.example.test' }], accounts: [], workflow: { trigger: ['Ready for QA'], types: ['Story', 'Bug'], pollMinutes: 15 }, agent: { autonomy: 'auto', model: 'claude-opus-5-5', budgetUsd: 15 } });
  const A = open(path.join(T, 'data')); const { call } = A; const connect = (site, token = '') => call['studio-jira-connect']({ site, email: MAIL, token });
  // nothing at all is asked: the stand-in gets every site's calls, so one call would be one to the other site
  const quiet = async (fn, what) => { const n = jira.seen.length; const r = await fn(); assert.equal(jira.seen.length, n, `${what}: Jira was asked with the pipeline's token`); return r; };

  { // 1 the pipeline's token at the setup
    plugin([of(RIGHT)]);
    for (const s of [RIGHT, `https://${RIGHT}/jira/projects?selected=1`, 'SHOP.Atlassian.NET', `${RIGHT}:443`, `${RIGHT}.`, ` ${RIGHT} `]) { const r = await connect(s); assert(r.ok && r.fromPipeline && r.site === RIGHT, `${s}: ${JSON.stringify(r)}`); }
    for (const s of [OTHER, `http://${RIGHT}`, `${RIGHT}:8443`, `${RIGHT}.evil.example.test`, `https://${RIGHT}@${OTHER}`, `x${RIGHT}`]) {
      const r = await quiet(() => connect(s), s); assert(!r.ok && /Enter the API token\.$/.test(r.error) && r.error.includes(`is set up for ${RIGHT}`), `${s}: ${JSON.stringify(r)}`);
      if (/^http:/.test(s)) continue; // (the setup goes on with the cleaned site)
      for (const [n, x] of [['studio-jira-discover', { projectKey: 'SHOP' }], ['studio-jql-test', { jql: 'project = SHOP' }]]) { const d = await quiet(() => call[n]({ site: s, email: MAIL, ...x }), `${n} ${s}`); assert(!d.ok && /Connect to Jira first\.$/.test(d.error), `${n} ${s}: ${JSON.stringify(d)}`); }
    }
    assert((await call['studio-jira-discover']({ site: RIGHT, email: MAIL, projectKey: 'SHOP' })).ok);
    console.log('1 the pipeline\'s token goes to its own site, however that is written, and to no other');
  }
  { // 2 what the plugin says must be one site
    const bad = [[[], /does not say which Jira site/], [[{}], /does not say which/], [[of('')], /does not say which/], [[of(RIGHT), of(OTHER)], /more than one Jira site/], [[of(RIGHT), '{ "jira": '], /cannot be read/], [[of(`http://${RIGHT}`)], /cannot be read/], [[of(['x'])], /cannot be read/]];
    for (const [list, why] of bad) { plugin(list); assert.equal(settings.pipelineSite().site, null, JSON.stringify(list)); const r = await quiet(() => connect(RIGHT), JSON.stringify(list)); assert(!r.ok && why.test(r.error) && /Enter the API token\.$/.test(r.error), `${JSON.stringify(list)}: ${r.error}`); }
    for (const list of [[of(RIGHT), of(`https://${RIGHT.toUpperCase()}/`)], [of(RIGHT), {}]]) { plugin(list); assert.equal(settings.pipelineSite().site, RIGHT, JSON.stringify(list)); assert((await connect(RIGHT)).ok); }
    if (process.platform !== 'win32' && process.getuid() !== 0) { plugin([of(RIGHT), of(OTHER)]); const shut = path.join(claude, 'plugins', 'cache', 'market-1', 'qa-check'); fs.chmodSync(shut, 0); try { assert.equal(settings.pipelineSite().site, null, 'a folder that cannot be looked into may name another'); } finally { fs.chmodSync(shut, 0o755); } }
    plugin([of(RIGHT)]); fs.writeFileSync(path.join(claude, 'plugins', 'cache', '.DS_Store'), 'x'); assert.equal(settings.pipelineSite().site, RIGHT, 'a file beside the folders');
    console.log('2 no site, two of them, or a file that cannot be read: the token is asked for, with the reason');
  }
  { // 3 a saved project that worked with it: a site that is not (any more) the pipeline's stops it, says so, and loses nothing
    plugin([of(RIGHT)]); const repo = checkout('shop'); const m = await call['studio-save-project']({ project: base(repo, RIGHT) }); assert(m.ok, JSON.stringify(m)); assert.equal(m.project.jiraTokenSet, true); const pid = m.project.id;
    fs.writeFileSync(cfg, JSON.stringify({ projects: { [repo]: { hasTrustDialogAccepted: true } } })); process.env.TEST_LAB_CLAUDE_CONFIG = cfg;
    const status = () => call['studio-status'](pid); const ticket = async () => (await status()).tickets.find((t) => t.key === 'SHOP-101'); assert((await call['studio-poll'](pid)).ok);
    const started = await call['studio-run'](pid, 'SHOP-101'); assert(started.ok, JSON.stringify(started)); await until(async () => { kit.answer(A.product.pipeline, pid); return (await ticket()).state === 'awaiting-approval'; }, 'a draft'); let { draft } = await ticket();
    // the token in use is covered like a stored one, in what is shown and in what would go out
    { const { text } = draft; await call['studio-draft-edit'](pid, 'SHOP-101', `${text}\n\nThe sign-in is ${PIPE}`); const d = (await ticket()).draft; assert(/the value of the Jira token/.test(JSON.stringify(d.secrets)), `the draft does not say that the token is in it: ${JSON.stringify(d.secrets)}`); assert((await call['studio-draft-edit'](pid, 'SHOP-101', text)).ok); ({ draft } = await ticket()); }
    for (let n = -1; n !== jira.seen.length;) { n = jira.seen.length; await wait(700); } // (what the draft itself looks up at Jira, begun with the token, is through)
    plugin([]); const p = (await call['studio-state']()).projects.find((x) => x.id === pid); assert.equal(p.jiraTokenSet, false); assert(/QA pipeline has a Jira token.*does not say which Jira site/.test(p.jiraTokenWhy), p.jiraTokenWhy);
    await quiet(() => call['studio-poll'](pid), 'a check of a saved project'); const st = await status(); assert(/^This computer's QA pipeline has a Jira token/.test(st.lastError) && st.lastErrorKind === 'signin', JSON.stringify([st.lastError, st.lastErrorKind]));
    const no = await quiet(() => call['studio-approve'](pid, 'SHOP-101', draft.sha), 'a post'); assert(!no.ok, JSON.stringify(no)); const still = await ticket(); assert(still.state === 'awaiting-approval' && still.draft?.sha === draft.sha && !/may have|unsure/i.test(JSON.stringify([no.error, still.error])), JSON.stringify([no, still.state, still.error]));
    assert((await connect(RIGHT, 'stub-token')).ok); const n = jira.writes.length; const sent = await call['studio-approve'](pid, 'SHOP-101', draft.sha); assert(sent.ok, JSON.stringify(sent)); assert.equal(jira.writes.slice(n).filter((w) => /comment/.test(JSON.stringify(w))).length, 1, JSON.stringify(jira.writes.slice(n)).slice(0, 600)); assert.equal((await call['studio-state']()).projects.find((x) => x.id === pid).jiraTokenSet, true);
    A.product.pipeline.close();
    // the site changed in the file by another program: neither the pipeline's token nor the saved one goes there
    plugin([of(RIGHT)]); const f = path.join(A.D, 'projects.json'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').split(RIGHT).join(OTHER)); const B = open(A.D); assert.equal((await B.call['studio-state']()).projects.find((x) => x.id === pid).jiraTokenSet, false); await quiet(() => B.call['studio-poll'](pid), 'a site changed in the file'); B.product.pipeline.close();
    // LAB-D424 a saved project on another site with the pipeline's e-mail, auto pick-up on: without a token, with one the keychain does not give, and moved there by "run setup again"
    const vm = require('node:vm'); const page = vm.createContext({ studio: {}, document: { addEventListener() {} }, window: { addEventListener() {} }, setInterval() {}, esc: (s) => String(s), console }); for (const n of ['attention.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'renderer', n), 'utf8'), page);
    let locked = false; const own = { ...safeStorage, decryptString: (b) => { if (locked) throw new Error('refused'); return safeStorage.decryptString(b); } };
    for (const [how, site, header, says] of [['none', OTHER, /Jira needs a token/, /is not used for other\.atlassian\.net, because the pipeline is set up for shop\.atlassian\.net/], ['locked', OTHER, /Jira token cannot be read/, /keychain is locked/], ['moved', RIGHT, /Jira needs a token/, /is not used for other\.atlassian\.net/]]) {
      locked = false; const C = open(path.join(T, `d424-${how}`), own); const c = C.call; const project = base(checkout(`d424-${how}-repo`), site); if (how === 'locked') assert((await c['studio-jira-connect']({ site, email: MAIL, token: 'stub-token' })).ok);
      const s = await c['studio-save-project']({ project }); assert(s.ok, JSON.stringify(s)); const id = s.project.id; const me = async () => (await c['studio-state']()).projects.find((x) => x.id === id); const line = async () => { page.studio.pid = id; page.studio.status = await c['studio-status'](id); page.p = await me(); return vm.runInContext('jiraTokenLine(p, null)', page); };
      if (how === 'moved') { await c['studio-poll'](id); assert((await me()).jiraTokenFromPipeline); assert(/Signed in with the Jira token the QA pipeline has/.test(await line()), await line()); }
      for (let n = -1; n !== jira.seen.length;) { n = jira.seen.length; await wait(500); }
      await quiet(async () => { locked = how === 'locked'; if (how === 'moved') assert((await c['studio-save-project']({ project: { ...s.project, jira: { ...s.project.jira, site: OTHER } } })).ok);
        await c['studio-on'](id, true); C.product.pipeline.tick(); await c['studio-poll'](id); await c['studio-jql-test']({ site: OTHER, email: MAIL, jql: 'project = SHOP' }); C.product.pipeline.tick(); await wait(600);
        const st = await c['studio-status'](id); assert(st.on, 'auto pick-up is off'); assert.equal((await me()).jiraTokenSet, false, `${how}: a token is said to be there`); page.st = st; const head = vm.runInContext('jiraTrouble(st)', page); assert(header.test(head?.words), `${how}, the header: ${JSON.stringify(head)}`); assert(says.test(await line()), `${how}, Settings: ${await line()}`); }, `a saved project, ${how}`);
      if (how === 'locked') { locked = false; const p2 = await me(); assert(p2.jiraTokenSet && !p2.jiraTokenFromPipeline && !p2.jiraTokenLocked); assert.equal((await c['studio-poll'](id)).ok, true); } C.product.pipeline.close();
    }
    console.log('3 a saved project: nothing is sent, the draft waits, the reason is said; signed in, it is posted once');
  }
  { // 4 an answer that names another host: nothing goes there, neither the sign-in nor what is sent
    const got = []; const serve = (name, fn) => new Promise((r) => { const s = http.createServer((q, a) => { let b = ''; q.on('data', (d) => { b += d; }).on('end', () => { got.push({ name, method: q.method, url: q.url, auth: q.headers.authorization ?? null, body: b }); fn(q, a); }); }).listen(0, '127.0.0.1', () => r(s)); });
    const json = (a, code, x) => { a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(x)); };
    const far = await serve('far', (_, a) => json(a, 200, { id: '1', displayName: 'Nobody', state: 'open', head: { sha: 'abc1234' } })); let code = 302; let to = null; let once = false;
    const near = await serve('near', (q, a) => { if (/moved/.test(q.url) || (once && got.length > 1)) return json(a, 200, { id: '7', accountId: 'u1', displayName: 'Tess Tester', html_url: 'https://github.com/shop/app/pull/1#c7' }); a.writeHead(code, { location: to }); a.end(); });
    const at = (s) => `http://127.0.0.1:${s.address().port}`; const client = createJiraClient({ site: RIGHT, email: MAIL, token: 'stub-token', baseUrl: at(near) }); const gh = createGithub({ token: 'gh-stub-token', base: at(near) });
    const file = path.join(T, 'evidence.txt'); fs.writeFileSync(file, 'evidence of the run'); const writes = { comment: () => client.comment('SHOP-101', 'the comment'), attach: () => client.attach('SHOP-101', file), github: () => gh.comment('https://github.com/shop/app/pull/1', 'the comment') };
    const failed = async (fn) => { got.length = 0; try { await fn(); return null; } catch (err) { return err; } };
    for (const [c, unsure] of [[307, false], [308, false], [302, true], [303, true]]) for (const [what, fn] of Object.entries(writes)) { code = c; to = `${at(far)}/x`; const err = await failed(fn); assert.deepEqual(got.map((x) => x.name), ['near'], `${what} ${c}: ${JSON.stringify(got)}`); assert(err && /did not go there/.test(err.message), `${what} ${c}: ${err?.message}`); assert.equal(!!err.unsure, unsure, `${what} ${c}: unsure`); }
    { code = 302; to = `${at(far)}/x`; const err = await failed(() => client.myself()); assert.deepEqual(got.map((x) => x.name), ['near'], 'a read'); assert(/did not go there/.test(err.message)); await createPullState({ token: () => 'gh-stub-token', base: at(near) })({ url: 'https://github.com/shop/app/pull/1', sha: 'abc1234' }); assert(!got.some((x) => x.name === 'far'), 'the pull request\'s state'); }
    // a page to sign in at is not Jira's answer, for the person too; another host is said as it is. Neither is an empty list, also in the proposal of a setup
    { const { discoverJira } = require('../src/product/discover.js'); const reads = { myself: () => client.myself(), search: () => client.search('project = SHOP'), linked: () => client.linked('SHOP-101'), statuses: () => client.statuses('SHOP') }; code = 302;
      for (const [path_, kind, words] of [['/login?continue=x', 'other', /^Something other than Jira answered .*did not go there/], ['/adfs/ls/', 'other', /^Something other/], ['/rest/api/3/x', 'site', /sends on to 127\.0\.0\.1:\d+\. .*did not go there/], ['/blogin', 'site', /sends on to/]]) { to = `${at(far)}${path_}`; for (const [what, fn] of Object.entries(reads)) { const err = await failed(fn); assert(err && err.kind === kind && words.test(err.message), `${what} ${path_}: ${err?.kind} ${err?.message}`); assert.deepEqual([...new Set(got.map((x) => x.name))], ['near'], what); } const w = await failed(writes.comment); assert(w.unsure && w.kind === kind, `a write to ${path_}`); }
      for (const path_ of ['/login', '/rest/api/3/x']) for (const part of ['team', 'search', 'linkTypes']) { to = `${at(far)}${path_}`; const c = { ...client, statuses: async () => [{ type: 'Story', subtask: false, statuses: [{ name: 'Ready for QA', category: 'indeterminate' }] }], team: async () => [], search: async () => [], userFields: async () => [], linkTypes: async () => [], [part]: client[part] }; const err = await failed(() => discoverJira(c, 'SHOP')); assert(err && /did not go there/.test(err.message), `${part} is proposed as none (${path_}): ${err}`); } }
    // on the same address it is followed, with the sign-in and the content: a renamed repository answers so
    { code = 307; to = '/moved'; assert.equal(await failed(writes.github), null); assert.deepEqual(got.map((x) => [x.url, x.method, x.body.includes('the comment'), !!x.auth]), [[got[0].url, 'POST', true, true], ['/moved', 'POST', true, true]]); code = 302; assert.equal(await failed(() => client.myself()), null); assert.equal(got.length, 2); }
    { code = 302; to = '/again'; const err = await failed(() => client.myself()); assert(err && got.length === 6, `a circle: ${got.length}`); }
    for (const url of ['https://notgithub.com/o/r/pull/1', 'https://github.com.evil.example.test/o/r/pull/1', 'https://github.shop.example.test/o/r/pull/1', 'see github.com/o/r/pull/1']) { const err = await failed(() => gh.comment(url, 'x')); assert(err && !got.length, `${url} was taken for a pull request on github.com`); }
    far.close(); near.close(); console.log('4 a redirect to another host is not followed: no sign-in, no comment and no file goes there');
  }
  jira.close?.(); console.log('token-site: all checks passed'); process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
