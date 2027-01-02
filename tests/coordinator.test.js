// The coordinator's exchange with Test Lab: what sessions.json says, and how a run it asks for is answered. The pipeline
// runs for real against the stand-in Jira and scripted runs (tests/scripted-engine.js), invented data only. Run: npm test
delete process.env.CLAUDE_CONFIG_DIR; // the checks have a Claude Code folder of their own, whoever runs them
const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path');
const APP = path.join(__dirname, '..'); const temp = require('./temp.js'); const T = fs.realpathSync(temp('t'));
const { createJiraClient } = require(`${APP}/src/product/jira.js`); const { createProjects } = require(`${APP}/src/product/projects.js`);
const { createPipeline } = require(`${APP}/src/product/pipeline.js`); const { createVault } = require(`${APP}/src/product/vault.js`);
const { engineDriver, createFakeEngine, quick } = require('./scripted-engine.js'); const coord = require(`${APP}/src/coordinator.js`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, why = 'a condition', ms = 10_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await wait(20); } throw new Error(`timed out waiting for ${why}`); };
const failed = []; // every check runs, so one broken thing does not hide the next
const check = async (name, fn) => { try { await fn(); console.log(`ok   ${name}`); } catch (err) { failed.push(name); console.log(`FAIL ${name}\n     ${String(err.message ?? err).split('\n').slice(0, 12).join('\n     ')}`); } };
const NONE = { defects: false, comment: false, move: false, pr: false }; const ALL = { defects: true, comment: true, move: true, pr: true };
(async () => {
  const jira = await require('./jira-stub.js')(); let seq = 0; fs.mkdirSync(`${T}/repo`, { recursive: true });
  const client = createJiraClient({ site: 'x.atlassian.net', email: 'qa@example.test', token: 'stub-token', baseUrl: jira.url });
  const safeStorage = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${s}`), decryptString: (b) => b.toString().replace(/^enc:/, '') };
  const base = (o = {}) => ({ name: 'Web shop', repo: `${T}/repo`, agent: { autonomy: 'autonomous' }, environments: [{ name: 'staging', url: 'https://staging.shop.example.test' }], ...o,
    jira: { site: 'x.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP', ...o.jira },
    workflow: { trigger: ['Ready for QA'], types: ['Story', 'Bug'], onPass: 'Tested', onFail: 'Rework', posts: { comment: true, defects: true, move: true, pr: false }, ...o.workflow },
    practices: { defects: { mode: 'subtask', issueType: 'Rework', linkType: 'Relates', labels: [] }, moves: { never: ['Done'], skipLabel: '' }, comments: { maxWords: 0 }, ...o.practices } });
  // a fresh Test Lab: its own data folder, one project, its pipeline; held: tickets the coordinator holds
  function lab({ permissions = NONE, project = {}, jiraFor = () => client, auto = null } = {}) {
    const dir = path.join(T, `lab${++seq}`); fs.mkdirSync(dir, { recursive: true });
    const vault = createVault({ file: `${dir}/vault.json`, safeStorage }); vault.set('jira:token', 'stub-token');
    const seal = { get: (id) => vault.get(`permissions:${id}`), set: (id, x) => vault.set(`permissions:${id}`, x), delete: (id) => vault.delete(`permissions:${id}`) };
    const L = { dir, vault, held: new Set(), auto, projects: createProjects({ file: `${dir}/projects.json`, seal }) };
    const s = L.projects.save(base(project), { permissions }); assert(s.ok, JSON.stringify(s)); L.pid = s.project.id;
    L.pipe = createPipeline({ dir: `${dir}/state`, projects: L.projects, vault, sessions: (() => { const d = engineDriver(createFakeEngine()); const start = d.start.bind(d); L.briefs = []; d.start = (o) => { L.briefs.push(JSON.stringify(o)); return start(o); }; return d; })(), timing: quick, jiraFor, onChange: () => {}, notify: () => {}, autoRunner: () => L.auto,
      heldElsewhere: (k) => (L.held.has(k) ? `${k} is held by QA Loop, which is working on it.` : null) });
    L.t = (k) => L.pipe.status(L.pid).tickets.find((x) => x.key === k);
    L.ask = (k, input = {}) => coord.runRequest({ pipeline: L.pipe, projects: L.projects }, k, input);
    L.draft = async (k) => { const r = await L.pipe.run(L.pid, k); assert(r.ok, JSON.stringify(r)); await until(() => L.t(k)?.state === 'awaiting-approval', `${k}'s draft`); };
    L.body = () => coord.sessionsBody(L.projects.all().projects.map((p) => ({ name: p.name, permissions: '', status: L.pipe.status(p.id), sessions: L.pipe.sessions(p.id) })));
    return L;
  }

  // ── sessions.json, from the pipeline's own status (not from made-up fields) ──
  await check('sessions.json says when Jira was last checked', async () => {
    const L = lab(); assert.equal(L.body().projects[0].checkedJiraAt, null, 'not checked yet');
    assert((await L.pipe.poll(L.pid)).ok); const at = L.body().projects[0].checkedJiraAt;
    assert(at && Date.now() - Date.parse(at) < 60_000, `after a successful check it says ${at}`); L.pipe.close();
  });
  await check('sessions.json says when it was written, at every look: an old time means Test Lab is closed', async () => {
    const L = lab(); const f = path.join(T, 'written', 'sessions.json'); const t0 = Date.now(); const read = () => JSON.parse(fs.readFileSync(f, 'utf8')).writtenAt;
    const put = (after, name = 'Web shop') => { const at = new Date(t0 + after).toISOString(); return [coord.writeSessions(f, [{ name, permissions: '', status: L.pipe.status(L.pid), sessions: [] }], { at }), read() === at]; };
    assert.deepEqual(put(0), [true, true]); assert.deepEqual(put(20_000), [true, true], 'nothing changed at the next look, and the time stayed as it was');
    assert.deepEqual(put(21_000), [false, false], 'written again a second later with nothing new'); assert.deepEqual(put(22_000, 'Shop'), [true, true], 'a change waits for the next look'); L.pipe.close();
  });
  await check('sessions.json has the last Jira error, and only while it is the last word', async () => {
    let down = true; const L = lab({ jiraFor: () => ({ ...client, ...Object.fromEntries(['search', 'upTo'].map((k) => [k, (...a) => { if (down) throw new Error('Jira refused the sign-in for hunter2-key'); return client[k](...a); }])) }) });
    L.vault.set('github:token', 'hunter2-key'); await L.pipe.poll(L.pid); const f = path.join(T, 'jira-error', 'sessions.json');
    const put = () => { coord.writeSessions(f, L.projects.all().projects.map((p) => ({ id: p.id, name: p.name, permissions: '', status: L.pipe.status(p.id), sessions: [] })), { mask: (p, v) => L.pipe.mask(p.id, v) }); return JSON.parse(fs.readFileSync(f, 'utf8')).projects[0]; };
    assert.equal(put().jiraError, 'Jira refused the sign-in for ••••••'); down = false; await L.pipe.poll(L.pid); assert.equal(put().jiraError, null); L.pipe.close();
  });
  await check('sessions.json says why a draft waits, without a secret', async () => {
    const why = (L, k) => L.body().projects[0].tickets.find((t) => t.ticket === k).waitsBecause.join(' | ');
    { const L = lab(); await L.pipe.poll(L.pid); assert.equal(why(L, 'SHOP-101'), '', 'a queued ticket has no draft'); await L.draft('SHOP-101'); assert.match(why(L, 'SHOP-101'), /^No permission is on for this project, so every draft waits/);
      const p = L.projects.get(L.pid); assert(L.projects.save(p, { permissions: ALL }).ok); assert.match(why(L, 'SHOP-101'), /drafted before the permissions that are on were switched on/); L.pipe.close(); }
    { const L = lab({ permissions: { ...NONE, defects: true } }); await L.pipe.poll(L.pid); await L.draft('SHOP-104'); assert.match(why(L, 'SHOP-104'), /not covered by a permission that is on/); L.pipe.close(); }
    { const L = lab({ permissions: ALL, project: { practices: { comments: { maxWords: 3 } } } }); await L.pipe.poll(L.pid); await L.draft('SHOP-104'); assert.match(why(L, 'SHOP-104'), /words/); assert.match(why(L, 'SHOP-104'), /The checks flagged this draft/); L.pipe.close(); }
    { fs.writeFileSync(`${T}/repo/.env.test`, 'QA_LOGIN_PASSWORD=tulip-harbour-91\n'); const L = lab({ permissions: ALL }); await L.pipe.poll(L.pid); assert((await L.pipe.enqueue(L.pid, 'SHOP-103')).ok); await L.draft('SHOP-103'); assert.match(why(L, 'SHOP-103'), /outside the pickup filter/); L.pipe.editDraft(L.pid, 'SHOP-103', 'Works. Signed in with tulip-harbour-91.');
      const w = why(L, 'SHOP-103'); assert(w && !/tulip-harbour/.test(JSON.stringify(L.body())), w); assert.match(w, /what looks like a secret/); fs.rmSync(`${T}/repo/.env.test`); L.pipe.close(); }
  });

  // ── a run the coordinator asks for ──
  await check('an unknown ticket goes to the project of its key, not to the active one; a key no project has is refused', async () => {
    const asked = []; const L = lab({ jiraFor: (p) => ({ ...client, issue: (k) => { asked.push([p.name, k]); return client.issue(k); } }) });
    const pay = L.projects.save(base({ name: 'Payments', jira: { projectKey: 'PAY' } })); assert(pay.ok, JSON.stringify(pay)); L.projects.setActive?.(pay.project.id);
    assert.equal(L.projects.active().name, 'Payments', 'the other project is the active one');
    const r = await L.ask('SHOP-103'); assert.deepEqual(asked[0], ['Web shop', 'SHOP-103'], `asked of ${JSON.stringify(asked[0])}: ${JSON.stringify(r)}`); assert(r.ok && r.started && / in Web shop,/.test(r.message), JSON.stringify(r));
    asked.length = 0; const no = await L.ask('OPS-7'); assert(!no.ok && !asked.length && /OPS-7/.test(no.error) && /Web shop \(SHOP\)/.test(no.error) && /Payments \(PAY\)/.test(no.error), `a key of no project: ${JSON.stringify(no)}`);
    await L.pipe.stop(L.pid); L.pipe.close();
  });
  await check('a refused rerun leaves the ticket as it was: its waiting draft can still be approved', async () => {
    const L = lab(); await L.pipe.poll(L.pid); await L.draft('SHOP-101'); const sha = L.t('SHOP-101').draft.sha; const w0 = jira.writes.length;
    L.held.add('SHOP-101'); const r = await L.ask('SHOP-101', { action: 'rerun', discardDraft: true });
    assert(!r.ok && /held by QA Loop/.test(r.error), JSON.stringify(r)); assert.equal(L.t('SHOP-101').state, 'awaiting-approval', 'the answer is "not started", and the draft no longer waits');
    assert.equal(L.t('SHOP-101').draft.sha, sha); const p = await L.pipe.post(L.pid, 'SHOP-101', sha); assert(p.ok, JSON.stringify(p)); assert(jira.writes.length > w0, 'approved, and sent');
    // the same for a ticket without a draft: "not started" may not leave it queued, where auto pick-up would start it later
    const r2 = await L.ask('SHOP-101', { action: 'rerun' }); assert(!r2.ok); assert.equal(L.t('SHOP-101').state, 'posted');
    L.pipe.close();
  });
  await check('a refusal by Jira while the run starts leaves the draft as it was too', async () => {
    let down = 0; const L = lab({ jiraFor: () => ({ ...client, issue: (k) => { if (down && (down += 1) > 2) throw new Error('Jira could not be reached'); return client.issue(k); } }) });
    await L.pipe.poll(L.pid); await L.draft('SHOP-104'); down = 1;
    const r = await L.ask('SHOP-104', { action: 'rerun', discardDraft: true }); assert(!r.ok && /could not be reached/.test(r.error), JSON.stringify(r)); assert.equal(L.t('SHOP-104').state, 'awaiting-approval'); L.pipe.close();
  });
  await check('the page counts a rerun that goes first', async () => {
    const L = lab(); await L.pipe.poll(L.pid); await L.draft('SHOP-101'); assert((await L.pipe.run(L.pid, 'SHOP-102')).ok);
    assert((await L.ask('SHOP-101', { action: 'rerun', discardDraft: true })).queued); await new Promise((r) => { setTimeout(r, 5); }); assert((await L.ask('SHOP-104')).queued);
    const place = () => Object.fromEntries(L.pipe.status(L.pid).tickets.filter((t) => t.place).map((t) => [t.key, t.place])); assert.deepEqual(place(), { 'SHOP-101': 1, 'SHOP-104': 2 }, 'the rerun was asked for first');
    await L.pipe.stop(L.pid); assert.equal(L.t('SHOP-101').state, 'awaiting-approval'); L.pipe.setOn?.(L.pid, true); if (L.pipe.status(L.pid).on) { const p = place(); assert.equal(p['SHOP-101'], Math.max(...Object.values(p)), `with auto pick-up on it goes last: ${JSON.stringify(p)}`); } else throw new Error('auto pick-up is off');
    L.pipe.close();
  });
  await check('the answer says when a requested ticket really starts', async () => {
    const L = lab(); await L.pipe.poll(L.pid); assert((await L.pipe.run(L.pid, 'SHOP-101')).ok);
    // auto pick-up off: only what was asked for is in line; the others that are queued do not start by themselves
    { const r = await L.ask('SHOP-103'); assert(r.ok && r.queued && /it starts when SHOP-101 has finished, also with auto pick-up off/.test(r.message), JSON.stringify(r)); }
    { const r = await L.ask('SHOP-105'); assert(r.queued && /after SHOP-101 \(running\) and 1 other ticket that was asked for before it/.test(r.message), `a second one in line: ${JSON.stringify(r)}`); }
    // auto pick-up on: everything already queued goes first (SHOP-102 and SHOP-104 by Jira, SHOP-103 and SHOP-105 asked for)
    L.pipe.setOn(L.pid, true); const ahead = L.pipe.status(L.pid).tickets.filter((t) => t.state === 'queued').length; assert.equal(ahead, 4);
    { const r = await L.ask('SHOP-110'); assert(r.queued && !/it starts when SHOP-101 has finished/.test(r.message) && /after SHOP-101 \(running\) and 4 other queued tickets/.test(r.message), `with auto pick-up on: ${JSON.stringify(r)}`); }
    await L.pipe.stop(L.pid); await until(() => L.pipe.status(L.pid).active, 'the next run'); assert.notEqual(L.pipe.status(L.pid).active.key, 'SHOP-110', 'and that is what happens'); L.pipe.setOn(L.pid, false); await L.pipe.stop(L.pid); L.pipe.close();
  });
  await check('a rerun over a waiting draft: with auto pick-up on it starts when the queue is empty, and the answer says so', async () => {
    const L = lab(); await L.pipe.poll(L.pid); await L.draft('SHOP-101'); assert((await L.pipe.run(L.pid, 'SHOP-102')).ok); L.pipe.setOn(L.pid, true);
    const r = await L.ask('SHOP-101', { action: 'rerun', discardDraft: true }); assert(r.queued && /when no other ticket is queued/.test(r.message) && /Its draft stays as it is, and the owner can still approve it/.test(r.message), JSON.stringify(r));
    L.pipe.setOn(L.pid, false); await L.pipe.stop(L.pid); L.pipe.close();
  });
  await check('a rerun that waited in the queue is told to run again, also with auto pick-up on; a ticket back from Jira is not', async () => {
    for (const on of [false, true]) {
      const L = lab(); await L.pipe.poll(L.pid); await L.draft('SHOP-101'); assert((await L.pipe.post(L.pid, 'SHOP-101', L.t('SHOP-101').draft.sha)).ok);
      for (const t of L.pipe.status(L.pid).tickets) if (t.state === 'queued' && t.key !== 'SHOP-102') L.pipe.dequeue(L.pid, t.key);
      assert((await L.pipe.run(L.pid, 'SHOP-102')).ok); const r = await L.ask('SHOP-101', { action: 'rerun' }); assert(r.ok && r.queued, JSON.stringify(r)); const n = L.briefs.length; L.pipe.setOn(L.pid, on);
      await L.pipe.stop(L.pid); L.pipe.tick(); await until(() => L.briefs.length > n, 'the rerun'); assert(/SHOP-101/.test(L.briefs[n]) && /Run again: an earlier run of SHOP-101/.test(L.briefs[n]), `auto pick-up ${on ? 'on' : 'off'}: its brief does not say it is a rerun`);
      await until(() => L.t('SHOP-101').runs.length === 2, 'its run'); assert(!('askedAgain' in L.t('SHOP-101')), 'the ask is still on the ticket, and a later run by Jira would be taken for a rerun'); L.pipe.setOn(L.pid, false); await L.pipe.stop(L.pid); L.pipe.close();
    }
  });

  // ── continuing a session Claude Code still counts as running (right after a stop its list can say "stopped" too early) ──
  await check('a continue that became a copy: only the copy is stopped, and it is tried again; never two, never a new one', async () => {
    const loop = require(`${APP}/src/loop.js`); const J = 'c0c0c0c0'; const sid = '00000000-0000-4000-8000-0000000000c0'; const bin = require('./stand-in.js')('fake-claude-tui.js', path.join(T, 'bin'));
    for (const owned of [true, false]) for (const [copies, tries] of [[0, 1], [1, 2], [99, 4]]) {
      const home = path.join(T, `co${++seq}`); const state = path.join(home, '.claude', 'jobs'); fs.mkdirSync(path.join(state, J), { recursive: true }); fs.writeFileSync(path.join(state, J, 'state.json'), JSON.stringify({ sessionId: sid, cwd: T, name: 'QA Loop', state: 'stopped' })); fs.writeFileSync(path.join(home, 'copies'), String(copies));
      const log = path.join(home, 'log'); Object.assign(process.env, { TEST_LAB_SESSIONS_HOME: home, TEST_LAB_CLAUDE_LOG: log }); const co = { job: J, name: 'QA Loop', sessionId: sid, cwd: T, owned };
      const args = (c) => (owned ? coord.startArgs({ stopped: c, cwd: T, heldFile: path.join(T, 'h.json') }) : coord.continueOwnArgs(c)); const go = () => loop.control({ action: 'start', claudeBin: bin, workspace: T, cwd: T, job: J, coordinator: co, args, waits: [20, 20, 20] });
      const calls = () => fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l).argv); const live = () => fs.readdirSync(state).filter((j) => JSON.parse(fs.readFileSync(path.join(state, j, 'state.json'), 'utf8')).state !== 'stopped'); const what = `${owned ? 'own' : 'attached'}, ${copies} copies`;
      const r = await go(); assert.equal(calls().filter((a) => a[0] === '--bg').length, tries, what); assert(calls().filter((a) => a[0] === '--bg').every((a) => a.length === 4 && a[1] === '--resume' && a[2] === sid), what); assert(!calls().some((a) => a[0] === 'stop' && a[1] === J), `${what}: the session itself was stopped`);
      if (copies < 99) { assert(r.ok && r.job === J, `${what}: ${JSON.stringify(r)}`); assert.deepEqual(live(), [J], what); }
      else { assert(!r.ok && r.copy && /still counts the coordinator as running/.test(r.error) && /Wait a minute/.test(r.next), JSON.stringify(r)); assert.deepEqual(live(), [], `${what}: a copy was left running`); }
      if (owned && copies === 1) { // a copy that cannot be stopped: said, with its id, and no further session until it is gone
        fs.writeFileSync(path.join(state, J, 'state.json'), JSON.stringify({ sessionId: sid, cwd: T, name: 'QA Loop', state: 'stopped' })); fs.writeFileSync(path.join(home, 'copies'), '1'); fs.writeFileSync(path.join(home, 'fail-stop'), ''); const n = () => calls().filter((a) => a[0] === '--bg').length; const n0 = n();
        const f = await go(); const [copy] = live(); assert(!f.ok && f.copy && f.error.includes(copy) && f.next.includes(`claude stop ${copy}`), JSON.stringify(f)); assert.equal(n(), n0 + 1); assert(!(await go()).ok); assert.equal(n(), n0 + 1, 'another session was started beside the copy');
        fs.rmSync(path.join(home, 'fail-stop')); const g = await go(); assert(g.ok && g.job === J, JSON.stringify(g)); assert.deepEqual(live(), [J]);
      }
    }
    { // it works, and Claude Code's list is empty: no copy is opened when that can be known, and one at most when it cannot
      const home = path.join(T, `co${++seq}`); const f = path.join(home, '.claude', 'jobs', J, 'state.json'); const log = path.join(home, 'log'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ sessionId: sid, cwd: T, name: 'QA Loop', state: 'idle' })); fs.writeFileSync(path.join(home, 'empty-list'), ''); Object.assign(process.env, { TEST_LAB_SESSIONS_HOME: home, TEST_LAB_CLAUDE_LOG: log }); loop.filesIn(home); loop.looksEvery(200);
      const bg = () => { try { return fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.includes('"--bg"')).length; } catch { return 0; } }; const co = { job: J, name: 'QA Loop', sessionId: sid, cwd: T, owned: true }; const go = () => loop.control({ action: 'start', claudeBin: bin, workspace: T, cwd: T, job: J, coordinator: co, args: (c) => coord.startArgs({ stopped: c, cwd: T, heldFile: path.join(T, 'h.json') }), waits: [20, 20, 20] });
      let r = await go(); assert(!r.ok && r.unsure && /cannot tell whether it still runs/.test(r.error), JSON.stringify(r)); assert.equal(bg(), 0, 'a second one was opened'); assert(loop.hidden([], J)); for (let i = 0; i < 6; i += 1) { await new Promise((y) => setTimeout(y, 450)); loop.seen([], J); }
      r = await go(); assert(!r.ok && r.copy && /it still runs/.test(r.error) && /Wait a minute/.test(r.next), JSON.stringify(r)); assert.equal(bg(), 1, 'more than one copy'); assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).state, 'idle'); loop.filesIn(null); loop.looksEvery(20_000);
    }
    delete process.env.TEST_LAB_SESSIONS_HOME; delete process.env.TEST_LAB_CLAUDE_LOG;
  });
  await check('a ticket\'s run is no loop, whatever its project or stage is called: the first coordinator starts beside it', async () => {
    const loop = require(`${APP}/src/loop.js`); const run = { id: 'abab1212', name: 'QAS-101 · Test', state: 'working', cwd: '/w' }; const own = { ...run, id: 'cdcd3434', name: 'QA Loop' }; const o = { coordinator: null, workspace: '/w', cwd: '/w' };
    const auto = (live, runs) => { const a = { ...o, prefs: { keepRunning: true }, live, runs }; const first = coord.decide(a); return first.key ? coord.decide({ ...a, previous: first.key }).action : first.action; };
    for (const name of ['QAS-101 · Test', 'SHOP-101 · QA']) { const live = [{ ...run, name }]; assert.equal(loop.startDecision({ ...o, live, runs: [run.id] }).do, 'start', name); assert.equal(auto(live, [run.id]), 'start', name); assert.equal(loop.startDecision({ ...o, live, runs: [] }).do, 'refuse', 'a session of that name Test Lab did not start still counts'); }
    assert.equal(loop.startDecision({ ...o, live: [run, own], runs: [run.id] }).do, 'refuse', 'a loop beside the run'); assert.equal(auto([run, own], [run.id]), 'none');
    const L = lab(); await L.pipe.poll(L.pid); assert((await L.pipe.run(L.pid, 'SHOP-101')).ok); const { job } = L.t('SHOP-101').runs[0]; assert(job && L.pipe.runJobs().includes(job), 'the pipeline does not say which sessions are its own'); await L.pipe.stop(L.pid); assert(L.pipe.runJobs().includes(job)); L.pipe.close();
  });
  await check('a folder typed in other capitals is the same folder: the person\'s own loop in it is found, and no second one starts', async () => {
    const loop = require(`${APP}/src/loop.js`); const { coordination } = require(`${APP}/src/coordination.js`); const real = path.join(T, 'web-shop'); fs.mkdirSync(real, { recursive: true }); const typed = path.join(T, 'WEB-Shop'); if (!fs.existsSync(typed)) return; // (this disk tells capitals apart: two folders)
    const mine = { id: 'a77ac4ed', name: 'My QA loop', state: 'idle', cwd: real }; const home = path.join(T, 'caps'); const job = path.join(home, '.claude', 'jobs', mine.id); fs.mkdirSync(job, { recursive: true }); fs.writeFileSync(path.join(job, 'state.json'), JSON.stringify({ sessionId: '00000000-0000-4000-8000-0000000000a7', cwd: real, name: mine.name, state: 'working', updatedAt: new Date().toISOString() }));
    for (const w of [real, typed]) { assert.equal(coordination({ roots: [w], workspace: w }, { home })?.coordinator?.job, mine.id, `not shown for ${w}`); assert.equal(loop.startDecision({ live: [mine], workspace: w }).do, 'refuse', `a second one starts by hand for ${w}`); const d = { prefs: { keepRunning: true }, live: [mine], coordinator: null, workspace: w }; const first = coord.decide(d); assert.deepEqual(first.beside, [mine.name], `a second one starts by itself for ${w}`); }
    assert(!coord.inside(path.join(T, 'web-shop-2'), real) && coord.inside(real, path.parse(real).root) && !coord.sameFolder(null, null));
  });
  await check('what the coordinator reads is put in its place whole, never written there', async () => {
    const D = path.join(T, 'whole'); fs.mkdirSync(path.join(D, 'run-requests'), { recursive: true }); fs.writeFileSync(path.join(D, 'run-requests', 'SHOP-101-a.json'), '{"ticket":"SHOP-101"}'); const real = fs.writeFileSync; const at = [];
    fs.writeFileSync = (f, ...a) => { at.push(path.basename(String(f))); return real(f, ...a); };
    try { assert(coord.writeHolds(path.join(D, 'held-by-projects.json'), [])); assert(coord.writePermissions(D, [])); await coord.takeRunRequests(path.join(D, 'run-requests'), async () => ({ ok: true }), 20, (x) => x, { settleMs: 0 }); } finally { fs.writeFileSync = real; }
    const files = ['held-by-projects.json', 'permissions.json', 'run-requests/SHOP-101-a.result.json']; for (const f of files) assert(JSON.parse(fs.readFileSync(path.join(D, f), 'utf8')), f);
    assert.deepEqual(files.map((f) => path.basename(f)).filter((f) => at.includes(f)), [], 'written in place: it is empty for a moment'); assert.deepEqual([D, path.join(D, 'run-requests')].flatMap((d) => fs.readdirSync(d)).filter((n) => n.endsWith('.tmp')), []);
  });
  await check('a start that is not answered in time ends with an error, also while a program of it lives; a session it did start is the coordinator', async () => {
    const loop = require(`${APP}/src/loop.js`); const bin = require('./stand-in.js')('fake-claude-tui.js', path.join(T, 'bin-late')); const home = path.join(T, 'late'); fs.mkdirSync(path.join(home, '.claude', 'jobs'), { recursive: true }); Object.assign(process.env, { TEST_LAB_SESSIONS_HOME: home });
    const ids = () => fs.readdirSync(path.join(home, '.claude', 'jobs')); const go = () => Promise.race([loop.control({ action: 'start', claudeBin: bin, workspace: T, cwd: T, args: () => coord.startArgs({ cwd: T, heldFile: path.join(T, 'h.json') }), timeoutMs: 2500 }), wait(9000).then(() => 'no answer at all')]); const late = (o) => fs.writeFileSync(path.join(home, 'late-start'), JSON.stringify({ ms: 12_000, child: true, ...o }));
    late({ session: false }); const a = await go(); assert(a.ok === false && /did not answer in time/.test(a.error), JSON.stringify(a)); assert.deepEqual(ids(), []);
    late({}); const b = await go(); assert(b.ok && ids().length === 1 && b.job === ids()[0], JSON.stringify([b, ids()]));
    delete process.env.TEST_LAB_SESSIONS_HOME;
  });
  await check('where an attached session picks up the tickets, the answer does not promise a start', async () => {
    const L = lab({ auto: { by: 'coordinator', name: 'My loop', on: true } }); await L.pipe.poll(L.pid); assert((await L.pipe.run(L.pid, 'SHOP-101')).ok);
    const r = await L.ask('SHOP-103'); assert(r.queued && /My loop/.test(r.message) && !/it starts (when|after)/.test(r.message), JSON.stringify(r)); await L.pipe.stop(L.pid); await wait(700); assert.equal(L.pipe.status(L.pid).active, null, 'nothing starts it'); L.pipe.close();
  });

  await check('beside an attached session what the person asked for here still starts, and nothing else does', async () => {
    const L = lab({ auto: { by: 'coordinator', name: 'My loop', on: true } }); await L.pipe.poll(L.pid); assert((await L.pipe.run(L.pid, 'SHOP-101')).ok);
    assert((await L.ask('SHOP-103')).queued); assert(L.pipe.runAfter(L.pid, 'SHOP-104').ok); await L.pipe.stop(L.pid); await until(() => L.pipe.status(L.pid).active, 'the one the person pressed'); assert.equal(L.pipe.status(L.pid).active.key, 'SHOP-104');
    await L.pipe.stop(L.pid); await wait(700); assert.equal(L.pipe.status(L.pid).active, null); L.pipe.close();
  });
  await check('"Run after" brings its ticket next, in the order it was pressed: what starts, the place shown and what the coordinator is told agree', async () => {
    for (const on of [true, false]) for (const pressed of [['SHOP-104', 'SHOP-102'], ['SHOP-102', 'SHOP-104'], ['SHOP-104']]) {
      const at = `${pressed}, auto pick-up ${on ? 'on' : 'off'}`; const L = lab(); await L.pipe.poll(L.pid); const file = `${L.dir}/state/${L.pid}/state.json`; assert((await L.pipe.run(L.pid, 'SHOP-101')).ok); L.pipe.setOn(L.pid, on);
      const pause = () => new Promise((r) => { setTimeout(r, 5); }); await pause(); assert((await L.ask('SHOP-103')).queued, file); for (const k of pressed) { await pause(); assert(L.pipe.runAfter(L.pid, k).ok); } await pause(); assert(L.pipe.runAfter(L.pid, pressed[0]).ok, 'pressed twice');
      const line = (l, f) => l.filter(f).sort((a, b) => f(a) - f(b)).map((t) => t.key ?? t.ticket); const shown = line(L.pipe.status(L.pid).tickets, (t) => t.place); const told = line(L.body().projects[0].tickets, (t) => t.startsInTurn); assert.deepEqual(told, shown, at);
      const due = on ? [...pressed, ...shown.filter((k) => !pressed.includes(k))] : ['SHOP-103', ...pressed]; assert.deepEqual(shown, due, `${at}: the places`);
      const r = await L.ask('SHOP-105'); assert(r.message.includes(`and ${due.length} other ${on ? 'queued ' : ''}ticket`), `${at}: ${r.message}`);
      let last = 'SHOP-101'; for (const k of due) { await L.pipe.stop(L.pid); await until(() => ![null, last].includes(L.pipe.status(L.pid).active?.key ?? null), `${at}: ${k}`); last = L.pipe.status(L.pid).active.key; assert.equal(last, k, `${at}: ${k} is next`); } L.pipe.setOn(L.pid, false); L.pipe.dequeue(L.pid, 'SHOP-105'); await L.pipe.stop(L.pid); L.pipe.close();
    }
  });
  await check('a paused ticket asked for second goes on second', async () => {
    const L = lab(); await L.pipe.poll(L.pid); assert((await L.pipe.run(L.pid, 'SHOP-102')).ok); assert((await L.pipe.pause(L.pid)).ok); assert.equal(L.t('SHOP-102').state, 'paused'); assert((await L.pipe.run(L.pid, 'SHOP-101')).ok);
    assert(L.pipe.runAfter(L.pid, 'SHOP-104').ok); await new Promise((r) => { setTimeout(r, 5); }); assert(L.pipe.runAfter(L.pid, 'SHOP-102').ok); assert.deepEqual([L.t('SHOP-104').place, L.t('SHOP-102').place], [1, 2]);
    await L.pipe.stop(L.pid); await until(() => L.pipe.status(L.pid).active, 'the next'); assert.equal(L.pipe.status(L.pid).active.key, 'SHOP-104'); L.pipe.dequeue(L.pid, 'SHOP-102'); await L.pipe.stop(L.pid); L.pipe.close();
  });
  await check('a hold says who holds the ticket and what helps, and is over when the claim is', async () => {
    const co = { coordinator: null, tickets: [{ item: 'current', ticket: 'SHOP-101', claimedAt: '2026-12-20T10:00:00.000Z' }] }; const none = coord.coordinatorHold({ ...co, runs: false }, 'SHOP-101');
    assert(/held by the team's loop, which claimed it on /.test(none) && !/coordinator|panel|T10:00/.test(none) && /current\.json/.test(none), none); assert.match(coord.coordinatorHold({ ...co, coordinator: { name: 'QA Loop' }, runs: true }, 'SHOP-101'), /held by the coordinator, .*ask it in its panel/);
    assert(!/panel/.test(coord.listedHold([{ key: 'SHOP-101' }], 'SHOP-101', 'QA Loop', false)));
    const L = lab(); await L.pipe.poll(L.pid); const K = L.pipe.status(L.pid).tickets.find((t) => t.state === 'queued').key; L.held.add(K); const r = await L.pipe.run(L.pid, K); assert(r.held); assert.deepEqual([L.t(K).held, L.t(K).error], [true, r.error]); assert(L.pipe.runAfter(L.pid, K).held); L.held.clear(); assert.deepEqual([L.t(K).held, L.t(K).error], [false, null]); L.pipe.close();
  });

  await check('the held tickets are right in every folder a coordinator runs in, also one with an older list', async () => {
    const [a, b] = ['one', 'two'].map((n) => path.join(T, n, 'held-by-projects.json')); const now = [{ key: 'SHOP-101', project: 'Web shop', state: 'running' }];
    fs.mkdirSync(path.dirname(b), { recursive: true }); fs.writeFileSync(b, JSON.stringify({ tickets: [{ key: 'SHOP-9' }] }));
    coord.writeHolds(a, now); coord.writeHolds(b, now); for (const f of [a, b]) assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')).tickets, now, f);
  });

  jira.close?.(); jira.srv?.close?.();
  if (failed.length) { console.log(`\n${failed.length} failed: ${failed.join(' · ')}`); process.exit(1); }
  console.log('all coordinator checks passed'); process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
