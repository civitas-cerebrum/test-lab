const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path'); const os = require('node:os');
// A run and the folder it was started in, and sessions reopened to talk to: closed with Test Lab, not stopped, a second
// verdict. Fictional data only, stand-ins for Claude Code and Jira. Run: node tests/reopened.test.js (part of npm test)
const T = fs.realpathSync(process.env.T || fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-r-')));
let jira = null; const { world, wait, until } = require('./world.js')(T, () => jira); const K = 'SHOP-101';
const only = process.argv[2]; const check = async (name, fn) => { if (only && !name.startsWith(only)) return; jira = await require('./jira-stub.js')(); await fn(); jira.close(); console.log(`ok   ${name}`); };
const BUGS = { agent: { autonomy: 'autonomous' }, notes: '[fake:fail] [fake:names]', practices: { defects: { mode: 'issue', issueType: 'Bug', linkType: 'Relates', labels: [], template: '', attach: true } } };
const move = (w, name) => { const to = path.join(T, name); fs.mkdirSync(to, { recursive: true }); const was = w.projects.get(w.pid); const r = w.projects.save({ ...was, repo: to }); assert(r.ok, JSON.stringify(r)); w.pipe.leftFolder?.(w.pid, was.repo); return to; };
const sent = () => jira.writes.filter((x) => x.kind === 'attachment').map((x) => x.key).sort();
const stateFile = (w) => path.join(w.kit.data, 'projects', w.pid, 'state.json'); const edit = (w, fn) => { w.pipe.close(); const j = JSON.parse(fs.readFileSync(stateFile(w), 'utf8')); fn(j); fs.writeFileSync(stateFile(w), JSON.stringify(j)); w.restart(); };
const cue = (w, job, list) => fs.writeFileSync(path.join(w.kit.conf, 'jobs', job, 'cue.json'), JSON.stringify(list));
const idle = (w) => until(() => !w.pipe.status(w.pid).active);

(async () => {
  await check('f1 the project gets another folder while a draft waits: its evidence goes to Jira, on the ticket and on the bug, also when it is retried', async () => {
    const w = world('f1', BUGS); assert((await w.run(K)).ok); const t = await w.settled(K); assert.equal(t.state, 'awaiting-approval'); assert(t.draft.attachments.length || t.draft.defects[0].attachments?.length, 'there is evidence to send'); await idle(w);
    move(w, 'f1-new'); jira.fails.attach = 1; const r = await w.pipe.post(w.pid, K, w.ticket(K).draft.sha); assert(r.ok, JSON.stringify(r)); const writes = w.ticket(K).posted.writes; const refused = writes.filter((x) => !x.ok);
    assert(refused.length === 1 && /Jira refused|busy/.test(refused[0].error), `only what Jira refused: ${JSON.stringify(refused)}`); const again = await w.pipe.retryPost(w.pid, K); assert(again.ok, JSON.stringify(again)); assert(w.ticket(K).posted.writes.every((x) => x.ok), JSON.stringify(w.ticket(K).posted.writes)); assert(sent().length >= 1); await w.close();
  });
  await check('f2 the folder is changed while the run works: its verdict is read, with the files beside it, and "continue" talks to its session where it is', async () => {
    const w = world('f2', { agent: { autonomy: 'autonomous' }, notes: '[fake:hand]' }); assert((await w.run(K)).ok); const job = await until(() => w.ticket(K).runs[0]?.job); await until(() => w.kit.state(job)?.tester.step === 'hand'); const old = w.repo; const to = move(w, 'f2-new'); cue(w, job, [{ verdict: true }]);
    const t = await w.settled(K); assert.equal(t.state, 'awaiting-approval', t.error); assert.equal(t.draft.attachments.length, 1, `evidence of the run: ${JSON.stringify(t.draft.notes)}`); await idle(w); await until(() => w.kit.state(job).state === 'stopped');
    const c = await w.pipe.continueSession(w.pid, t.runs[0].id); assert(c.ok, c.error); assert.equal(fs.realpathSync(w.kit.starts().at(-1).cwd), fs.realpathSync(old), 'its session is continued in the folder it was started in'); assert.equal(w.pipe.attachable(w.pid, t.runs[0].id).cwd, old); await w.pipe.stopSession(w.pid, t.runs[0].id);
    assert((await w.run('SHOP-102')).ok); assert.equal(fs.realpathSync(w.kit.starts().at(-1).cwd), fs.realpathSync(to), 'a new run works in the new one'); await w.close();
  });
  await check('f3 a run on record from before (no folder on it) keeps the folder the project had, also over a restart', async () => {
    const w = world('f3', { agent: { autonomy: 'autonomous' } }); assert((await w.run(K)).ok); await w.settled(K); await idle(w); edit(w, (j) => { for (const r of j.tickets[K].runs) delete r.repo; });
    move(w, 'f3-new'); w.restart(); const r = await w.pipe.post(w.pid, K, w.ticket(K).draft.sha); assert(r.ok, JSON.stringify(r)); assert(w.ticket(K).posted.writes.every((x) => x.ok), JSON.stringify(w.ticket(K).posted.writes)); assert.deepEqual(sent(), [K]); assert(w.pipe.runFolders().includes(path.join(w.repo, '.testlab', 'runs')), 'its files can still be looked at'); await w.close();
  });
  await check('f4 a file of the old folder is held against its secrets, a file swapped for a link is still refused, and so is one of no run', async () => {
    const w = world('f4', { agent: { autonomy: 'autonomous' } }); fs.writeFileSync(path.join(w.repo, '.env'), 'ADMIN_PASSWORD=Zx9-old-Folder-77q\n'); assert((await w.run(K)).ok); await w.settled(K); await idle(w); move(w, 'f4-new');
    const note = path.join(path.dirname(w.ticket(K).draft.attachments[0].path), 'log.txt'); fs.writeFileSync(note, 'signed in with Zx9-old-Folder-77q\n'); const a = w.pipe.attachFile(w.pid, K, note); assert(a.ok, JSON.stringify(a)); assert(/ADMIN_PASSWORD/.test(JSON.stringify(w.ticket(K).draft.secrets)), JSON.stringify(w.ticket(K).draft.secrets));
    const other = path.join(T, 'f4-other'); fs.mkdirSync(other, { recursive: true }); fs.writeFileSync(path.join(other, 'x.png'), 'x'); assert(/outside the project/.test(w.pipe.attachFile(w.pid, K, path.join(other, 'x.png')).error));
    if (process.platform !== 'win32') { const f = w.ticket(K).draft.attachments[0].path; fs.rmSync(f); fs.symlinkSync(path.join(other, 'x.png'), f); fs.writeFileSync(note, 'fine\n'); await w.pipe.post(w.pid, K, w.ticket(K).draft.sha); assert(jira.writes.every((x) => x.kind !== 'attachment' || x.name === 'log.txt'), JSON.stringify(jira.writes.filter((x) => x.kind === 'attachment'))); }
    await w.close();
  });
  await check('f5 the folder a run started in is gone: "continue" says so, nothing is started somewhere else', async () => {
    const w = world('f5', { agent: { autonomy: 'autonomous' } }); assert((await w.run(K)).ok); const t = await w.settled(K); await idle(w); move(w, 'f5-new'); fs.rmSync(w.repo, { recursive: true, force: true }); const n = w.kit.starts().length;
    const c = await w.pipe.continueSession(w.pid, t.runs[0].id); assert(!c.ok && /is not there any more/.test(c.error), JSON.stringify(c)); assert.equal(w.kit.starts().length, n); await w.close();
  });
  await check('f6 a try to continue that fails leaves Continue where it was, on the ticket and on the session, however often; the next one goes on in the same session', async () => {
    const w = world('f6', { agent: { autonomy: 'autonomous' }, notes: '[fake:hand]' }, { timing: { seekMs: 300 } }); const at = () => w.pipe.sessions(w.pid).find((x) => x.key === K); assert((await w.run(K)).ok); await until(() => w.ticket(K).runs[0]?.job); const { id, sessionId } = w.ticket(K).runs[0]; await w.pipe.stop(w.pid); await idle(w); assert(w.ticket(K).resumable);
    const real = w.kit.driver.resume; w.kit.driver.resume = async () => { throw new Error('Internal error'); };
    for (const how of ['the session', 'the ticket', 'the session']) { const r = how === 'the session' ? await w.pipe.continueSession(w.pid, at().runId) : await w.pipe.resume(w.pid, K); await idle(w); const t = w.ticket(K); assert.match(`${r.error ?? ''} ${t.error}`, /Internal error/); assert.deepEqual([t.state, t.notStarted, t.resumable], ['failed', 'continued', true], `the ticket, tried from ${how}`); assert.deepEqual([at().runId, at().continues, at().state], [id, 'run', 'failed'], `the session, tried from ${how}`); }
    // Test Lab was killed while such a try started, and no session came of it
    edit(w, (j) => { const t = j.tickets[K]; t.state = 'running'; delete t.notStarted; const r = t.runs.at(-1); delete r.notStarted; delete r.endedAt; r.startedAt = new Date().toISOString(); }); await until(() => w.ticket(K).state === 'interrupted', 40000); assert(w.ticket(K).resumable, `cut off while it started: ${JSON.stringify(w.ticket(K).runs.at(-1))}`); assert.equal(at().continues, 'run');
    w.reopen(); assert(w.ticket(K).resumable, 'after a restart too'); w.kit.driver.resume = real; const r = await w.pipe.continueSession(w.pid, id); assert(r.ok && !r.talk, JSON.stringify(r)); await until(() => w.ticket(K).runs.at(-1).job); assert.equal(w.ticket(K).runs.at(-1).sessionId, sessionId); assert.equal(w.ticket(K).state, 'running'); await w.close();
  });
  // ---- sessions reopened to talk to ----
  const auto = { agent: { autonomy: 'autonomous' } }; const talked = async (name, over = auto, opts = {}) => { const w = world(name, over, opts); assert((await w.run(K)).ok); if (/hand/.test(over.notes ?? '')) { const j = await until(() => w.ticket(K).runs[0]?.job); await until(() => w.kit.state(j)?.tester.step === 'hand'); cue(w, j, [{ verdict: true }]); } const t = await w.settled(K); await idle(w); const run = t.runs[0]; await until(() => w.kit.state(run.job).state === 'stopped'); const c = await w.pipe.continueSession(w.pid, run.id); assert(c.ok && c.talk, JSON.stringify(c)); return { w, run, job: run.job }; };
  const entry = (w) => w.pipe.sessions(w.pid).find((x) => x.key === K); const up = (w, job) => w.kit.state(job).state !== 'stopped'; const ask = (w, job) => fs.writeFileSync(path.join(w.kit.conf, 'jobs', job, 'answer'), 'v'); const flag = (w, on) => { const f = path.join(w.kit.home, 'fail-stop'); if (on) fs.writeFileSync(f, ''); else fs.rmSync(f); };
  await check('t0 the session of a ticket is never taken for the coordinator: not offered, not found by its work or its name, and one attached by an earlier Test Lab is let go', async () => {
    const co = require('../src/coordination.js'); const w = world('t0'); assert((await w.run(K)).ok); const run = () => w.ticket(K).runs[0]; await until(() => run().job); const job = run().job; const home = w.kit.home; const own = process.env.CLAUDE_CONFIG_DIR; process.env.CLAUDE_CONFIG_DIR = w.kit.conf;
    try {
      const mine = path.join(w.kit.conf, 'jobs', 'c0c0c0c0'); fs.mkdirSync(mine, { recursive: true }); fs.writeFileSync(path.join(mine, 'state.json'), JSON.stringify({ sessionId: 'mine', cwd: w.repo, name: 'QA Loop', state: 'working' })); assert(co.sessions(home).some((x) => x.job === job), 'it is a session like any other to Claude Code');
      const note = path.join(T, 't0-coordinator.json'); fs.writeFileSync(note, JSON.stringify({ job, name: K, owned: false })); co.ticketSessions((s) => w.pipe.ofTicket(s)); co.rememberIn(note);
      assert.deepEqual(co.sessions(home).map((x) => x.job), ['c0c0c0c0']); assert.equal(co.coordination({ workspace: w.repo, roots: [w.repo], items: [] }, { home }).coordinator?.job, 'c0c0c0c0', 'the one attached by mistake is let go');
      await w.settled(K); await idle(w); w.restart(); assert.deepEqual(co.sessions(home).map((x) => x.job), ['c0c0c0c0'], 'also when its run is over and Test Lab was closed'); assert(w.pipe.ofTicket({ job: 'other', sessionId: run().sessionId }), 'continued elsewhere, it has another job');
    } finally { co.ticketSessions(() => false); co.rememberIn(null); if (own === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = own; }
  });
  await check('t1 Test Lab is closed while a session is open to talk to: it is open again after that, watched, and can be stopped', async () => {
    const { w, run, job } = await talked('t1'); w.restart(); let s = entry(w); assert(s.live && s.talk && s.state === 'open', JSON.stringify(s)); assert.deepEqual(w.pipe.inUse(w.pid).length, 1); assert.equal(w.pipe.attachable(w.pid, run.id)?.job, job); assert((await w.pipe.continueSession(w.pid, run.id)).already, 'it is not started a second time');
    const r = await w.pipe.stopSession(w.pid, run.id); assert(r.ok, r.error); assert(!up(w, job)); assert(!entry(w).live); w.restart(); s = entry(w); assert(!s.live && w.pipe.inUse(w.pid).length === 0, 'and it stays stopped'); await w.close();
  });
  await check('t2 a verdict it wrote while Test Lab was closed waits for the person, whatever may go by itself; one that was taken is not taken again', async () => {
    const { w, job } = await talked('t2'); w.may({ comment: true, move: true }); w.pipe.close(); ask(w, job); await until(async () => { await w.kit.driver.list(); return w.kit.state(job).tester.step === 'end'; }); w.restart();
    await until(() => w.ticket(K).runs.length === 2); await wait(400); const t = w.ticket(K); assert.equal(t.state, 'awaiting-approval'); assert(/Test Lab was closed/.test(JSON.stringify(t.draft.changed)), JSON.stringify(t.draft.changed)); assert.equal(jira.writes.length, 0, JSON.stringify(jira.writes)); assert(entry(w).live && entry(w).newVerdict === 'pass');
    w.restart(); await wait(500); assert.equal(w.ticket(K).runs.length, 2, 'taken once'); assert(!entry(w).unused, JSON.stringify(entry(w).unused)); assert.equal(jira.writes.length, 0); const id = entry(w); assert((await w.pipe.stopSession(w.pid, id.runId)).ok); assert(!up(w, job)); assert(entry(w).runs.includes(id.id.split(':').at(-1)), 'the page can follow it to its new run'); assert.notEqual(entry(w).id, id.id); await w.close();
  });
  await check('t3 closed while the session was still being reopened: it is found, or given up when it never came', async () => {
    const { w, job } = await talked('t3', auto, { timing: { seekMs: 700 } }); edit(w, (j) => { delete j.tickets[K].runs[0].talk?.job; }); assert(entry(w)?.live, 'it is there while it is looked for'); await until(() => entry(w).live && !entry(w).starting); assert((await w.pipe.stopSession(w.pid, entry(w).runId)).ok); assert(!up(w, job));
    edit(w, (j) => { j.tickets[K].runs[0].talk = { runId: `${K}-none1`, at: new Date().toISOString() }; }); await until(() => !entry(w).live); assert.equal(w.pipe.inUse(w.pid).length, 0); await w.close();
  });
  await check('t4 Claude Code does not stop the session: it stays open here, by hand and after half an hour of silence, until it did', async () => {
    const { w, run, job } = await talked('t4'); flag(w, true); let r = await w.pipe.stopSession(w.pid, run.id); assert(!r.ok && /did not stop the session/.test(r.error), JSON.stringify(r)); assert(entry(w).live && up(w, job)); flag(w, false); r = await w.pipe.stopSession(w.pid, run.id); assert(r.ok && !entry(w).live && !up(w, job), JSON.stringify(r)); await w.close();
    const b = await talked('t4b', auto, { timing: { talkIdleMs: 400 } }); flag(b.w, true); await wait(900); assert(up(b.w, b.job) && entry(b.w).live, 'still open, still shown'); flag(b.w, false); await until(() => !up(b.w, b.job)); await until(() => !entry(b.w).live); await b.w.close();
  });
  await check('t5 a verdict written while the ticket has a newer run is kept and said, not lost; asked for again after that run it is a draft', async () => {
    const { w, run, job } = await talked('t5', { ...auto, notes: '[fake:hand]' }); assert((await w.run(K, { again: true })).ok); const next = await until(() => w.ticket(K).runs[1]?.job); await until(() => w.kit.state(next)?.tester.step === 'hand');
    ask(w, job); const s = await until(() => w.pipe.sessions(w.pid).find((x) => x.unused)); assert.equal(s.runs[0], run.id); assert(s.unused.verdict === 'pass' && /newer run/.test(s.unused.why) && /Works on staging/.test(s.unused.comment), JSON.stringify(s.unused)); assert.equal(w.ticket(K).runs.length, 2);
    w.restart(); await wait(300); assert(w.pipe.sessions(w.pid).find((x) => x.unused)?.live, 'said after a restart too'); await until(() => w.kit.state(next)?.tester.step === 'hand'); cue(w, next, [{ verdict: true }]); await w.settled(K); await idle(w); assert.equal(w.ticket(K).runs.length, 2, 'the older verdict does not replace the newer one');
    const out = w.kit.state(job).tester.out; const v = JSON.parse(fs.readFileSync(out, 'utf8')); fs.writeFileSync(out, JSON.stringify({ ...v, summary: 'Asked for again.' })); await until(() => w.ticket(K).runs.length === 3); assert.equal(w.ticket(K).draft.summary, 'Asked for again.'); assert(!w.pipe.sessions(w.pid).some((x) => x.unused));
    fs.writeFileSync(out, JSON.stringify({ ...v, summary: 'And once more.' })); const u = await until(() => w.pipe.sessions(w.pid).find((x) => x.unused)); assert(/Only the first new verdict/.test(u.unused.why)); assert.equal(w.ticket(K).draft.summary, 'Asked for again.'); await w.close();
  });
  await check('t6 stopped in the moment its new verdict is there: the verdict still counts', async () => {
    const { w, run, job } = await talked('t6'); const { list } = w.kit.driver; w.kit.driver.list = async () => null; /* Test Lab has not looked yet */ ask(w, job); await until(async () => { await list(); return w.kit.state(job).tester.step === 'end'; }); assert((await w.pipe.stopSession(w.pid, run.id)).ok); assert.equal(w.ticket(K).runs.length, 2); assert(!entry(w).live); await w.close();
  });
  console.log('reopened: all checks passed'); process.exit(0);
})().catch((err) => { console.error('FAILED', err); process.exit(1); });
