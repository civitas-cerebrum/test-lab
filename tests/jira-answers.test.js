const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path');
// What Jira, GitHub and Claude Code answer, and what is no answer of theirs: a list that misses a ticket once, a web page or an
// odd answer with status 200 in Jira's place, half a list, a write answered by something else. Never "none", never "done".
// Fictional data only, stand-ins for Claude Code and Jira. Run: node tests/jira-answers.test.js [name] (part of npm test)
const temp = require('./temp.js'); const T = fs.realpathSync.native(process.env.T || temp('t'));
let jira = null; const { world, wait, until, BASE } = require('./world.js')(T, () => jira); const { createJiraClient } = require('../src/product/jira.js');
const ALL = { defects: true, comment: true, move: true, pr: true }; const KEY = 'SHOP-101'; const PLAIN = { agent: { autonomy: 'autonomous' } };
const status = (s, key = KEY) => { jira.issues[key].fields.status.name = s; }; const count = (kind) => jira.writes.filter((x) => x.kind === kind).length;
const fresh = async () => { jira?.close(); jira = await require('./jira-stub.js')(); for (const k of ['SHOP-102', 'SHOP-104', 'SHOP-105', 'SHOP-107']) status('To Do', k); };
const only = process.argv[2]; const failed = []; const check = async (name, fn) => { if (only && !name.startsWith(only)) return; await fresh(); try { await fn(); console.log(`ok   ${name}`); } catch (err) { failed.push(name); console.log(`FAIL ${name}: ${String(err?.message ?? err).slice(0, 700)}`); } };
const stateFile = (w) => path.join(w.kit.data, 'projects', w.pid, 'state.json'); const OTHER = /^Something other than Jira answered/;
// Jira answers, but its lists leave these tickets out (one: the search for the ticket alone too; keep(query): only the lists it says yes to)
const without = (keys, lists = () => true, one = false) => { jira.instead.of = (m, p, q) => { const jql = q.get('jql') ?? ''; if (p !== '/rest/api/3/search/jql' || !lists(jql)) return undefined; if (/ AND key = /.test(jql)) return one && keys.some((k) => jql.includes(`"${k}"`)) ? '{"issues":[],"isLast":true}' : undefined; const st = [...(jql.match(/status in \(([^)]*)\)/)?.[1] ?? '').matchAll(/"([^"]+)"/g)].map((x) => x[1]); const list = Object.values(jira.issues).filter((i) => (!st.length || st.includes(i.fields.status.name)) && !keys.includes(i.key)); return JSON.stringify({ issues: list, isLast: true }); }; };
const right = () => { jira.instead.of = null; };
// a project whose KEY was tested and posted by itself, and moved to "Tested"
const posted = async (name, over = PLAIN, may = ALL) => {
  const w = world(name, over); w.may(may); await w.pipe.poll(w.pid); w.pipe.setOn(w.pid, true); w.runs = () => w.ticket(KEY).runs.length;
  w.rest = async () => { let quiet = 0; await until(() => { w.kit.answer(w.pipe, w.pid); w.pipe.tick(); const t = w.ticket(KEY); quiet = !w.pipe.status(w.pid).active && !['running', 'posting', 'needs-you'].includes(t.state) && !(t.state === 'queued' && !t.decide) ? quiet + 1 : 0; return quiet > 4; }, 20000); };
  await w.rest(); assert.equal(w.ticket(KEY).state, 'posted'); assert.equal(count('comment'), 1); await wait(5); return w;
};
// the same, back in the filter in a Jira that has lost its history: it waits for the person
const held = async (name, over) => { const w = await posted(name, over); status('Ready for QA'); jira.histories[KEY].splice(0); assert((await w.pipe.poll(w.pid)).ok); assert.match(w.ticket(KEY).decide, /could not be told whether it was handed back/); return w; };
const same = (w) => JSON.stringify(w.pipe.status(w.pid).tickets.map((t) => [t.key, t.state, t.status, t.decide ?? null, !!t.away, t.outside, t.queuedAt, t.stage, t.runs.length]));
const ODD = { 'a page': (j) => j.PAGE, 'an empty body': () => ' ', null: () => 'null', '{}': () => '{}', 'an array': () => '[]', 'a list missing': () => '{"isLast":true}', 'a list of another kind': () => '{"issues":{},"values":{},"comments":{},"transitions":{},"fields":{}}', 'half an answer': () => 'cut', 'a redirect to a sign-in page': () => 'redirect' };

(async () => {
  await check('n1 one list misses a ticket that waits for the person: it goes on waiting, and is not tested or posted again', async () => {
    const w = await held('n1'); const was = w.ticket(KEY).decide;
    without([KEY]); assert((await w.pipe.poll(w.pid)).ok); right(); jira.histories[KEY].splice(0); assert((await w.pipe.poll(w.pid)).ok); await w.rest();
    assert.deepEqual([w.runs(), count('comment'), w.ticket(KEY).state, w.ticket(KEY).decide], [1, 1, 'posted', was]); await w.close();
  });
  await check('n1a the search for that one ticket is behind too: its own status says that it is still there', async () => {
    const w = await held('n1a'); without([KEY], () => true, true); assert((await w.pipe.poll(w.pid)).ok); assert(w.ticket(KEY).decide && !w.ticket(KEY).away); right(); jira.histories[KEY].splice(0); await w.pipe.poll(w.pid); await w.rest(); assert.deepEqual([w.runs(), count('comment')], [1, 1]);
    // its fields do not match any more: it left, though its status is the same
    await fresh(); const v = await held('n1l', { ...PLAIN, practices: { moves: { never: ['Done'], skipLabel: 'no-qa' } } }); await v.pipe.poll(v.pid); assert(v.ticket(KEY).decide); jira.issues[KEY].fields.labels = ['no-qa']; without([KEY], () => true, true); await v.pipe.poll(v.pid); assert(!v.ticket(KEY).decide && v.ticket(KEY).away, 'it still waits'); await v.close(); await w.close();
  });
  await check('n1b the same for one the person left as it is, and for one that waits in the queue', async () => {
    { const w = await held('n1b'); assert(w.pipe.dequeue(w.pid, KEY).ok); without([KEY]); await w.pipe.poll(w.pid); right(); await w.pipe.poll(w.pid); await w.rest(); assert.deepEqual([w.runs(), count('comment'), w.ticket(KEY).state], [1, 1, 'posted']); await w.close(); }
    { await fresh(); const w = await posted('n1c'); w.pipe.setOn(w.pid, false); w.pipe.close(); const f = stateFile(w); const j = JSON.parse(fs.readFileSync(f, 'utf8')); for (const r of j.tickets[KEY].runs) delete r.by; fs.writeFileSync(f, JSON.stringify(j)); w.reopen(); status('Ready for QA'); await w.pipe.poll(w.pid); assert.match(w.ticket(KEY).decide, /tested by an earlier version/); w.pipe.setOn(w.pid, true); without([KEY]); await w.pipe.poll(w.pid); right(); await w.pipe.poll(w.pid); await w.rest(); assert.equal(w.runs(), 1); assert.match(w.ticket(KEY).decide, /tested by an earlier version/); await w.close(); }
  });
  await check('n1h a ticket that only waits in the queue keeps its place when one list misses it; one that left is out', async () => {
    const K2 = 'SHOP-104'; const w = await posted('n1h'); w.pipe.setOn(w.pid, false); status('Ready for QA', K2); await w.pipe.poll(w.pid); const was = w.ticket(K2); assert.equal(was.state, 'queued'); await wait(20);
    for (const one of [false, true]) { without([K2], () => true, one); assert((await w.pipe.poll(w.pid)).ok); const t = w.ticket(K2); assert.deepEqual([t.state, !!t.away, t.outside], ['queued', false, false]); right(); await w.pipe.poll(w.pid); assert.equal(w.ticket(K2).queuedAt, was.queuedAt); }
    status('To Do', K2); await w.pipe.poll(w.pid); assert.equal(w.ticket(K2).state, 'skipped'); await w.close();
  });
  await check('n1g the same for one that waits for quiet hours or a limit, one in the queue with the draft it had before, and one whose session was given up: nothing of it changes; it leaves when Jira says so', async () => {
    const at = new Date().toISOString(); const run = { id: 'r1', startedAt: at, endedAt: at, stage: 'main', by: 'queue' }; const draft = { at, runId: 'r1', verdict: 'pass', summary: 'Works.', comment: 'Works.', bugs: [], defects: [], attachments: [] };
    for (const [n, x] of Object.entries({ deferred: { state: 'queued', deferred: { reason: 'Claude\'s usage limit is reached.', cause: 'limit', at } }, rejected: { state: 'queued', stood: 'rejected', stoodWas: { error: null, manual: false }, draft, runs: [run] }, lost: { state: 'failed', error: 'x', runs: [{ ...run, job: 'abcdef12', sessionId: 's1', lost: { at, error: 'x', size: 1 } }] } })) {
      await fresh(); const w = world(`n1g${n}`, PLAIN); status('Ready for QA'); await w.pipe.poll(w.pid); w.pipe.close(); const f = stateFile(w); const j = JSON.parse(fs.readFileSync(f, 'utf8')); Object.assign(j.tickets[KEY], x); for (const y of [f, `${f}.bak`]) fs.writeFileSync(y, JSON.stringify(j)); w.reopen(); assert((await w.pipe.poll(w.pid)).ok);
      const all = () => { const t = JSON.parse(fs.readFileSync(f, 'utf8')).tickets[KEY]; return JSON.stringify([t.state, t.stood ?? null, !!t.draft, t.deferred?.cause ?? null, !!t.away, t.outside, !!t.wentOut, !!t.statusOld]); }; const was = all(); assert.equal(JSON.parse(was)[0], x.state, n); without([KEY]); assert((await w.pipe.poll(w.pid)).ok); assert.equal(all(), was, `${n}, missed`); right(); assert((await w.pipe.poll(w.pid)).ok); assert.equal(all(), was, `${n}, back`);
      status('In Progress'); assert((await w.pipe.poll(w.pid)).ok); assert(w.ticket(KEY).away, `${n}: it did leave`); await w.close();
    }
  });
  await check('n1d only Jira\'s own word that it left ends the wait: another status or no such ticket does; no answer, a refusal or an odd one does not', async () => {
    const w = await held('n1d'); const issue = `/rest/api/3/issue/${KEY}`; const miss = () => { without([KEY]); return jira.instead.of; };
    for (const [n, x] of [['a page', () => jira.PAGE], ['401', 401], ['403', 403], ['429', 429], ['503', 503]]) { const list = miss(); jira.instead.of = (m, p, q) => (p === issue ? (typeof x === 'number' ? x : x()) : list(m, p, q)); assert((await w.pipe.poll(w.pid)).ok, n); assert(w.ticket(KEY).decide && !w.ticket(KEY).away, n); }
    right(); status('In Progress'); await w.pipe.poll(w.pid); assert(!w.ticket(KEY).decide && w.ticket(KEY).away, 'it left'); await w.close();
    await fresh(); const v = await held('n1e'); const gone = jira.issues[KEY]; delete jira.issues[KEY]; await v.pipe.poll(v.pid); assert(!v.ticket(KEY).decide && v.ticket(KEY).away, 'deleted'); jira.issues[KEY] = gone; await v.close();
  });
  await check('n1f many at once: a bounded number is asked about in a check; a query the person changed empties the queue as before', async () => {
    const w = await posted('n1f'); w.pipe.setOn(w.pid, false); w.pipe.close(); const f = stateFile(w); const j = JSON.parse(fs.readFileSync(f, 'utf8')); const keys = Array.from({ length: 200 }, (_, i) => `SHOP-${1000 + i}`);
    for (const key of keys) { const wait_ = Number(key.slice(5)) < 1060; j.tickets[key] = { key, summary: 'x', status: 'Ready for QA', type: 'Story', stage: 'main', stageName: 'Test', state: 'queued', queuedAt: new Date().toISOString(), runs: [], history: [], outside: false, ...(wait_ ? { yourTurn: { main: { why: 'before', text: 'x', at: new Date().toISOString() } } } : {}) }; jira.issues[key] = { key, id: key.slice(5), fields: { ...jira.issues[KEY].fields, status: { name: 'Ready for QA' } } }; }
    fs.writeFileSync(f, JSON.stringify(j)); w.reopen(); await w.pipe.poll(w.pid); const n = jira.seen.length; const queued = () => w.pipe.status(w.pid).tickets.filter((t) => t.state === 'queued').length; assert.equal(queued(), 200);
    without(keys); await w.pipe.poll(w.pid); assert(jira.seen.length - n <= 45, `${jira.seen.length - n} calls`); assert.equal(queued(), 60, 'those that wait for the person stay, the others are out as ever'); right();
    await w.pipe.poll(w.pid); const p = w.projects.get(w.pid); assert(w.projects.save({ ...p, workflow: { ...p.workflow, trigger: ['In Review'] } }).ok); const m = jira.seen.length; await w.pipe.poll(w.pid); assert(jira.seen.length - m <= 65, `${jira.seen.length - m} calls`); assert.equal(queued(), 0, 'the query was changed'); await w.close();
  });
  // A, B and C wait, A is tested; then the person changes what is picked up, and only D is in the new list
  for (const [n, name] of Object.entries({ late: 'comes late', odd: 'is no list', restart: 'is no list and Test Lab is started again' })) await check(`q1 ${n}: what is picked up was changed and Jira's answer ${name}: nothing of the old queue starts by itself, what the person pressed does, and the status says so`, async () => {
    const [B, C, D] = ['SHOP-104', 'SHOP-105', 'SHOP-107']; const w = world(`q1${n}`, PLAIN); w.may(ALL); status('Ready for QA'); await w.pipe.poll(w.pid); for (const k of [B, C]) { await wait(5); status('Ready for QA', k); await w.pipe.poll(w.pid); }
    const at = () => w.pipe.status(w.pid); const done = (k) => ['posted', 'awaiting-approval'].includes(w.ticket(k)?.state); const runs = (k) => w.ticket(k)?.runs.length ?? 0; w.pipe.setOn(w.pid, true); w.pipe.tick(); await until(() => runs(KEY) === 1); assert(!at().listWaits); assert.equal(w.ticket(B).place, 1);
    let let_; const gate = new Promise((r) => { let_ = r; }); let lists = 0; const plain = n === 'late'; jira.instead.of = async (m, p, q) => { if (p !== '/rest/api/3/search/jql' || / AND key = /.test(q.get('jql'))) return undefined; lists += 1; if (plain) { await gate; return undefined; } return '{}'; };
    status('In Review', D); const p = w.projects.get(w.pid); assert(w.projects.save({ ...p, workflow: { ...p.workflow, trigger: ['In Review'] } }).ok); const poll = w.pipe.poll(w.pid);
    const beat = async (ms) => { for (const end = Date.now() + ms; Date.now() < end;) { w.kit.answer(w.pipe, w.pid); w.pipe.tick(); await wait(40); } };
    await until(() => { w.kit.answer(w.pipe, w.pid); w.pipe.tick(); return done(KEY); }, 20000); if (n === 'restart') { await poll; w.restart(); } await beat(900);
    assert.deepEqual([runs(B), runs(C), w.ticket(B).state, w.ticket(C).state, at().active, at().listWaits, w.ticket(B).place], [0, 0, 'queued', 'queued', null, true, undefined]); assert(lists > 0);
    { const r = await w.pipe.runAfter(w.pid, C); assert(r.ok, r.error); } await until(() => { w.kit.answer(w.pipe, w.pid); w.pipe.tick(); return done(C); }, 20000); await beat(400); assert.deepEqual([runs(B), runs(C)], [0, 1]);
    right(); let_(); await poll; if (!plain) assert((await w.pipe.poll(w.pid)).ok); await until(() => { w.kit.answer(w.pipe, w.pid); w.pipe.tick(); return done(D); }, 20000); assert(!at().listWaits); assert.deepEqual([runs(B), w.ticket(B).state], [0, 'skipped']); await w.close();
  });
  await check('p1 something else answers in Jira\'s place: the check failed, nothing changes, and the next good answer goes on as if nothing had been', async () => {
    const w = await held('p1'); w.pipe.setOn(w.pid, false); status('Ready for QA', 'SHOP-104'); assert((await w.pipe.poll(w.pid)).ok); const was = same(w); assert.match(was, /SHOP-104","queued/);
    for (const [n, x] of Object.entries(ODD)) {
      jira.instead.of = () => x(jira); const r = await w.pipe.poll(w.pid); const s = w.pipe.status(w.pid); assert(!r.ok && (OTHER.test(r.error) || n === 'half an answer'), `${n}: ${JSON.stringify(r)}`); assert(s.lastError && (s.lastErrorKind === 'other' || n === 'half an answer'), n); assert.equal(same(w), was, n);
      right(); jira.histories[KEY].splice(0); assert((await w.pipe.poll(w.pid)).ok, n); assert.equal(same(w), was, `after ${n}`); assert.equal(w.pipe.status(w.pid).lastError, null);
    }
    status('To Do', 'SHOP-104'); w.pipe.setOn(w.pid, true); await w.pipe.poll(w.pid); await w.rest(); assert.deepEqual([w.runs(), count('comment')], [1, 1]); await w.close();
  });
  await check('p2 every read of Jira says what it must get back; a real empty list stays one', async () => {
    const c = createJiraClient({ ...BASE.jira, token: 'stub-token', baseUrl: jira.url }); const Q = 'status in ("Ready for QA")';
    const reads = { myself: () => c.myself(), projects: () => c.projects(), statuses: () => c.statuses('SHOP'), team: () => c.team('SHOP'), userFields: () => c.userFields(), search: () => c.search(Q), upTo: () => c.upTo(Q), searchAll: () => c.searchAll(Q), issue: () => c.issue(KEY), issueUsers: () => c.issueUsers(KEY, 'assignee'), comments: () => c.comments(KEY), transitions: () => c.transitions(KEY), statusHistory: () => c.statusHistory(KEY), linked: () => c.linked(KEY), attachments: () => c.attachments(KEY), linkTypes: () => c.linkTypes() };
    for (const [r, go] of Object.entries(reads)) { right(); await go(); for (const [n, x] of Object.entries(ODD)) { if (n === 'an array' && ['statuses', 'team', 'userFields'].includes(r)) continue; jira.instead.of = () => x(jira); await assert.rejects(go, (e) => n === 'half an answer' || (OTHER.test(e.message) && e.kind === 'other'), `${r}: ${n}`); } }
    jira.instead.of = () => jira.PAGE; assert.deepEqual((await c.pullRequests('1')).unread.includes('GitHub'), true); right();
    for (const go of [() => c.search('status in ("Nowhere")'), async () => (await c.upTo('status in ("Nowhere")')).issues, () => c.searchAll('status in ("Nowhere")'), () => c.linked(KEY), () => c.attachments(KEY)]) assert.deepEqual(await go(), []);
    // the same words for the person, wherever they asked (LAB-D417)
    const { discoverJira } = require('../src/product/discover.js'); const w = world('p2', { ...PLAIN, filters: [{ name: 'Mine', jql: 'project = SHOP' }] }); const s = require('../src/product/search.js').createSearch({ projects: w.projects, pipeline: w.pipe, jiraFor: () => c });
    jira.instead.of = () => jira.PAGE; for (const go of [() => s.find(w.pid, 'search', 'SHOP-105'), () => s.find(w.pid, 'search', '105'), () => s.find(w.pid, 'search', 'discount'), () => s.find(w.pid, 'sprint')]) { const r = await go(); assert(!r.ok && OTHER.test(r.error), JSON.stringify(r)); }
    for (const part of [/statuses$/, /assignable/, /search\/jql/, /\/field$/, /issueLinkType/]) { jira.instead.of = (m, p) => (part.test(p) ? jira.PAGE : undefined); await assert.rejects(() => discoverJira(c, 'SHOP'), (e) => OTHER.test(e.message) || assert.fail(`${part}: ${e.stack}`)); } right(); await w.close();
  });
  await check('p3 what an admin switched off, or a person did not give, is left out of Jira\'s own answer: that is none, and anything of another kind is no answer', async () => {
    const c = createJiraClient({ ...BASE.jira, token: 'stub-token', baseUrl: jira.url }); const ticket = (fields) => JSON.stringify({ key: KEY, id: '101', fields }); const to = (x) => { jira.instead.of = () => x; }; const st = { status: { name: 'Ready for QA' } };
    for (const [go, f] of [[() => c.linked(KEY), 'issuelinks'], [() => c.attachments(KEY), 'attachment']]) { for (const v of [undefined, null, []]) { to(ticket({ [f]: v })); assert.deepEqual(await go(), [], `${f} ${v}`); } for (const x of [ticket({ [f]: {} }), ticket({ [f]: 'none' }), ticket({ [f]: [null] }), '{"fields":{}}', JSON.stringify({ key: KEY })]) { to(x); await assert.rejects(go, { message: OTHER }, x); } }
    to(ticket({})); assert.deepEqual(await c.issueUsers(KEY, 'customfield_10060'), []); to(ticket(st)); const i = await c.issue(KEY); assert.deepEqual([i.status, i.labels, i.assignee, i.type, i.description], ['Ready for QA', [], null, null, '']);
    to(JSON.stringify({ issues: [{ key: KEY, fields: st }] })); assert.equal((await c.upTo('x')).issues.length, 1); to(JSON.stringify({ accountId: 'u1' })); assert.deepEqual(await c.myself(), { accountId: 'u1', name: undefined, email: null }); to(JSON.stringify([{ name: 'Story', statuses: [{ name: 'To Do' }] }])); assert.equal((await c.statuses('SHOP'))[0].statuses[0].category, null);
    const past = (x) => { jira.instead.of = (m, p) => (/changelog/.test(p) ? x : ticket(st)); return c.statusHistory(KEY); }; for (const x of ['{"values":[],"total":0}', '{"values":[],"isLast":true}']) assert.deepEqual((await past(x)).changes, []); for (const x of ['{"values":[]}', '{"values":[],"isLast":false}']) await assert.rejects(() => past(x), { message: OTHER }, x); right();
  });
  await check('s1 the first stage\'s list misses a ticket once and the second stage\'s query has it: it stays where it is, also one that was removed; it moves when Jira says it did', async () => {
    const stages = [{ id: 'late', name: 'Late look', purpose: 'test', statuses: [], types: [], jql: 'project = "SHOP" AND status in ("Ready for QA", "In Review")', onPass: 'Tested', onFail: 'Rework', here: true }]; const first = (jql) => !/In Review/.test(jql); const stage = (w) => w.ticket(KEY).stage ?? 'main';
    for (const how of ['held', 'removed', 'queued']) {
      await fresh(); let w; if (how === 'held') w = await held('s1held', { ...PLAIN, stages }); else { w = world(`s1${how}`, { ...PLAIN, stages }); w.runs = () => w.ticket(KEY).runs.length; await w.pipe.poll(w.pid); if (how === 'removed') { assert(w.pipe.dequeue(w.pid, KEY).ok); await w.pipe.poll(w.pid); } }
      const was = [w.ticket(KEY).state, w.runs(), 'main', w.ticket(KEY).decide]; without([KEY], first); assert((await w.pipe.poll(w.pid)).ok); assert.deepEqual([w.ticket(KEY).state, w.runs(), stage(w), w.ticket(KEY).decide], was, how); right(); await w.pipe.poll(w.pid); assert.deepEqual([w.ticket(KEY).state, w.runs(), stage(w)], was.slice(0, 3), `${how}, at the next check`);
      if (how === 'queued') { status('In Review'); await w.pipe.poll(w.pid); assert.equal(stage(w), 'late', 'it did move on'); status('Ready for QA'); await w.pipe.poll(w.pid); assert.deepEqual([stage(w), w.ticket(KEY).status, w.ticket(KEY).state], ['main', 'Ready for QA', 'queued'], 'the earlier stage takes it though the later one\'s query has it too'); } await w.close();
    }
  });
  await check('h1 half a list is no list: a later page that breaks, or one that says more follow and not where', async () => {
    const w = await held('h1'); w.pipe.setOn(w.pid, false); for (let i = 0; i < 150; i += 1) { const key = `SHOP-${2000 + i}`; jira.issues[key] = { key, id: String(2000 + i), fields: { ...jira.issues[KEY].fields, status: { name: 'Ready for QA' } } }; } await w.pipe.poll(w.pid); const was = same(w); assert(JSON.parse(was).length > 150);
    const page1 = () => JSON.stringify({ issues: Object.values(jira.issues).slice(0, 5), isLast: false });
    for (const [n, of] of [['page', (m, p, q) => (q.has('nextPageToken') ? jira.PAGE : undefined)], ['{}', (m, p, q) => (q.has('nextPageToken') ? '{}' : undefined)], ['no next', (m, p) => (/search\/jql/.test(p) ? page1() : undefined)]]) { jira.instead.of = of; const r = await w.pipe.poll(w.pid); assert(!r.ok && OTHER.test(r.error), `${n}: ${JSON.stringify(r)}`); assert.equal(same(w), was, n); }
    right(); assert((await w.pipe.poll(w.pid)).ok); assert.equal(same(w), was); await w.close();
  });
  await check('w1 a write answered by something else is not "posted": it may have arrived, is looked for, and is there once', async () => {
    const BUG = { ...PLAIN, notes: '[fake:fail][fake:confirmed]', practices: { defects: { mode: 'issue', issueType: 'Bug', linkType: 'Relates' } } };
    for (const kind of ['comment', 'attach', 'link', 'issue']) for (const x of ['page', ' ', '{}']) {
      await fresh(); const w = world(`w1${kind}${x.trim().length}`, BUG); await w.pipe.poll(w.pid); assert((await w.run(KEY)).ok); let t = await w.settled(KEY); const named = { attach: 'attachment' }[kind] ?? kind; const n = () => count(named); const asked = t.draft.defects.length;
      jira.odd[kind] = x; await w.pipe.post(w.pid, KEY, t.draft.sha); t = w.ticket(KEY); const all = [...(t.posted?.writes ?? []), ...(t.draft?.done ?? [])]; const unsure = all.filter((y) => !y.ok && y.unsure); assert(unsure.length === 1 || /may|not say whether/.test(JSON.stringify([t.draft?.tried, t.draft?.maybe, t.error, t.maybeFiled])), `${kind} ${x}: ${JSON.stringify(all)} ${t.error}`); const had = n();
      if (kind === 'issue') { assert.equal(had, asked); await w.close(); continue; }
      // nobody can say whether it is there: it is not sent again
      jira.instead.of = (m) => (m === 'GET' ? jira.PAGE : undefined); if (t.state === 'posted') await w.pipe.retryPost(w.pid, KEY); else await w.pipe.post(w.pid, KEY, w.ticket(KEY).draft.sha); assert.equal(n(), had, `${kind} ${x}: sent again though Jira could not be read`); right();
      for (let i = 0; i < 2; i += 1) { t = w.ticket(KEY); if (t.state === 'posted') await w.pipe.retryPost(w.pid, KEY); else await w.pipe.post(w.pid, KEY, t.draft.sha); } const keys = jira.writes.filter((y) => y.kind === named).map((y) => `${y.key ?? ''} ${y.name ?? ''} ${y.from ?? ''} ${y.to ?? ''}`); assert.equal(new Set(keys).size, keys.length, `${kind} ${x}: twice: ${keys}`); assert(w.ticket(KEY).posted.writes.every((y) => y.ok), `${kind} ${x}: ${JSON.stringify(w.ticket(KEY).posted.writes.filter((y) => !y.ok))}`); await w.close();
    }
  });
  await check('w2 a move answered by something else: the ticket\'s status says whether it was done; if it does, nobody is troubled', async () => {
    for (const x of ['page', ' ', '{}']) { await fresh(); const w = world(`w2${x.trim().length}`, PLAIN); await w.pipe.poll(w.pid); await w.run(KEY); const t = await w.settled(KEY); jira.odd.transition = x; assert((await w.pipe.post(w.pid, KEY, t.draft.sha)).ok); const m = w.ticket(KEY).posted.writes.find((y) => y.kind === 'move'); assert(m.ok, JSON.stringify(m)); assert.equal(count('move'), 1); assert.equal(jira.issues[KEY].fields.status.name, 'Tested'); await w.close(); }
    // it was not done: not said to be
    await fresh(); const w = world('w2not', PLAIN); await w.pipe.poll(w.pid); await w.run(KEY); const t = await w.settled(KEY); jira.instead.of = (m, p) => (m === 'POST' && /transitions$/.test(p) ? ' ' : undefined); await w.pipe.post(w.pid, KEY, t.draft.sha); right(); let m = w.ticket(KEY).posted.writes.find((y) => y.kind === 'move'); assert(!m.ok && m.unsure, JSON.stringify(m)); assert.equal(jira.issues[KEY].fields.status.name, 'Ready for QA'); await w.pipe.retryPost(w.pid, KEY); m = w.ticket(KEY).posted.writes.find((y) => y.kind === 'move'); assert(m.ok); assert.equal(count('move'), 1); await w.close();
  });
  await check('c1 Claude Code\'s list of sessions: no list, or none of its entries can be read, is no answer; one entry of another kind is passed over', async () => {
    const w = world('c1', { ...PLAIN, notes: '[fake:hand]' }); const f = path.join(w.kit.home, 'odd-list'); const err = console.error; const said = []; console.error = (x) => said.push(String(x)); const { listSessions } = require('../src/loop.js');
    try {
      await w.pipe.poll(w.pid); assert((await w.run(KEY)).ok); await until(() => w.ticket(KEY).runs[0]?.job && w.ticket(KEY).runs[0].sessionId); const l = await w.kit.driver.list(); assert.equal(l.length, 1);
      for (const x of ['<html></html>', '', '{}', 'null', '{"error":"x"}', '[{}]', '[null,"x"]', '[{"message":"not signed in"}]']) { fs.writeFileSync(f, x); assert.equal(await w.kit.driver.list(), null, x); await wait(150); } assert.equal(w.ticket(KEY).state, 'running', 'the run was given up');
      fs.writeFileSync(f, '[]'); assert.deepEqual(await w.kit.driver.list(), []); fs.writeFileSync(f, JSON.stringify([{ kind: 'new' }, ...l])); for (let i = 0; i < 3; i += 1) assert.deepEqual((await w.kit.driver.list()).map((x) => x.id), l.map((x) => x.id)); assert.equal(said.filter((x) => /passed over/.test(x)).length, 1); void listSessions;
    } finally { console.error = err; fs.rmSync(f, { force: true }); } await w.close();
  });
  await check('g1 a pull request that GitHub does not describe is not called unchanged', async () => {
    const { createPullState } = require('../src/product/github.js'); const see = createPullState({ token: () => 'gh-stub-token', base: jira.url }); const url = 'https://github.com/example-shop/web/pull/42'; const sha = 'a'.repeat(40);
    jira.pulls['example-shop/web#42'] = { pr: { head: { sha } } }; assert((await see({ url, sha })).unseen); jira.pulls['example-shop/web#42'] = { pr: { head: { sha }, state: 'open', merged: false } }; assert.match((await see({ url, sha })).said, /still at the tested commit/);
  });
  jira.close(); if (failed.length) { console.log(`${failed.length} failed`); process.exitCode = 1; }
  setTimeout(() => process.exit(), 300).unref();
})().catch((err) => { console.error(err); process.exit(1); });
