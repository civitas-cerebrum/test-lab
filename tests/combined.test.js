const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path'); const os = require('node:os');
// Where the team's rules meet the rest: a run request, the folder's OK, a result that cannot be saved, a removed project.
// Fictional data only, stand-ins for Claude Code, Jira and git. Run: node tests/combined.test.js (part of npm test)
const T = fs.realpathSync(process.env.T || fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-m-')));
let jira = null; const { world, wait, until } = require('./world.js')(T, () => jira);
const CO = require('../src/coordinator.js'); const TEAM = path.join(__dirname, 'fake-team.js');
const OK = { code: 0 }; const file = (n, v = OK) => { const f = path.join(T, `${n}.json`); fs.writeFileSync(f, JSON.stringify(v)); return f; };
const cmd = (f, ...a) => ({ argv: ['node', TEAM, f, ...a], timeoutSec: 20 }); const calls = (f) => { try { return fs.readFileSync(`${f}.log`, 'utf8').trim().split('\n').length; } catch { return 0; } };
const rules = (w, custom, yes = Object.keys({ ...(custom.admission?.command ? { admission: 1 } : {}), ...(custom.gate ? { gate: 1 } : {}) })) => { const r = w.projects.save({ ...w.projects.get(w.pid), custom }); assert(r.ok, r.problems?.join()); for (const id of yes) assert(w.approvals.confirm(w.projects.get(w.pid), id, w.approvals.state(w.projects.get(w.pid), id).hash).ok); };
const outside = (w, change) => { const f = path.join(w.kit.data, 'projects.json'); const j = JSON.parse(fs.readFileSync(f, 'utf8')); change(j.projects[0]); fs.writeFileSync(f, JSON.stringify(j)); }; // another program writes the project file
const tellCoordinator = (w, key) => CO.sessionsBody([{ name: 'Web shop', status: w.pipe.status(w.pid), sessions: w.pipe.sessions(w.pid), rules: w.pipe.teamRules(w.pid) }]).projects[0].tickets.find((t) => t.ticket === key);
const FRI = [{ days: ['fri'], from: '22:00', to: '06:00' }]; const NIGHT = new Date('2026-12-18T23:00:00'); // (a Friday)
// The disk refuses to take the state of the tickets while `when` (a text) says so; off() lets it go.
function jam(w, when = () => true) {
  const real = fs.renameSync; const j = { n: 0, off: () => { fs.renameSync = real; console.error = err; } }; const err = console.error; console.error = () => {};
  fs.renameSync = (a, b) => { if (String(b) === path.join(w.kit.data, 'projects', w.pid, 'state.json')) { const t = fs.readFileSync(a, 'utf8'); if (when(JSON.parse(t), t)) { j.n += 1; throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); } } return real(a, b); };
  return j;
}
const only = process.argv[2]; const check = async (name, fn) => { if (only && !name.startsWith(only)) return; await fn(); console.log(`ok   ${name}`); };
const draft = async (w, key) => { assert((await w.run(key)).ok); return w.settled(key); };

(async () => {
  jira = await require('./jira-stub.js')();
  await check('m1 a run request is told every reason it waits: rules nobody confirmed, a run, quiet hours, a folder without the OK', async () => {
    let clock = null; let no = false; let co = null; const w = world('m1', { agent: { autonomy: 'autonomous' }, notes: '[fake:slow]' }, { team: { now: () => clock ?? new Date() }, pipeline: { trustedRepo: () => !no, autoRunner: () => co } }); const f = file('m1'); const ask = (k, o) => w.pipe.request(w.pid, k, o);
    rules(w, { admission: { command: cmd(f), blackouts: FRI } }); const good = fs.readFileSync(path.join(w.kit.data, 'projects.json'), 'utf8');
    outside(w, (p) => { delete p.custom; }); assert.equal(w.projects.get(w.pid).customOpen.why, 'removed');
    let r = await ask('SHOP-101'); assert(r.ok && r.queued && !r.started && /waits: No run starts in Web shop: your team's rules and tools were taken out of the project file outside Test Lab\. Look at them and confirm them in Settings → Project/.test(r.message), r.message); assert(!w.kit.starts().length && !calls(f), 'nothing starts, the team is not asked');
    no = true; r = await ask('SHOP-102'); assert(/may work in .*No run starts in Web shop: your team's rules/.test(r.message), `the folder's OK and the rules: ${r.message}`); no = false;
    fs.writeFileSync(path.join(w.kit.data, 'projects.json'), good); assert(!w.projects.get(w.pid).customOpen); w.pipe.retryWaiting(w.pid); await until(() => w.pipe.status(w.pid).active?.key === 'SHOP-101'); // confirmed again: what was asked for starts by itself
    await until(() => w.ticket('SHOP-101').runs[0]?.job); clock = NIGHT; r = await ask('SHOP-104'); assert(/after SHOP-101 \(running\) and the quiet hours \(until Saturday 06:00\) and 1 other ticket/.test(r.message), `a run and quiet hours: ${r.message}`);
    await w.pipe.stop(w.pid); r = await ask('SHOP-104'); assert(/SHOP-104 is queued in Web shop; it starts after the quiet hours \(until Saturday 06:00\) and 1 other ticket/.test(r.message) && !/\(running\)/.test(r.message), `quiet hours are not a ticket that runs: ${r.message}`);
    no = true; r = await ask('SHOP-104'); assert(/has not been told that it may work in .* After that it starts after the quiet hours/.test(r.message), `the OK and quiet hours: ${r.message}`); no = false; const n = w.kit.starts().length; w.pipe.tick(); await wait(200); assert.equal(w.kit.starts().length, n, 'no start in quiet hours');
    // where another session picks the tickets, "tried again by itself" would not be true
    clock = null; fs.writeFileSync(f, JSON.stringify({ code: 75, out: 'nightly import' })); co = { name: 'QA loop', on: true }; w.pipe.dequeue(w.pid, 'SHOP-104'); r = await ask('SHOP-104'); assert(/waits: nightly import\. After that QA loop picks up this project's tickets/.test(r.message) && !/tried again by itself/.test(r.message), r.message); await w.close();
  });
  await check('m2 a request that is refused, or put off, leaves the ticket as it was: a waiting draft stays approvable, a posted ticket posted', async () => {
    const w = world('m2', { agent: { autonomy: 'autonomous' } }); const f = file('m2'); rules(w, { admission: { command: cmd(f) } }); const d = await draft(w, 'SHOP-101'); assert.equal(d.state, 'awaiting-approval');
    outside(w, (p) => { delete p.custom; }); const good = d.draft.sha; let r = await w.pipe.request(w.pid, 'SHOP-101', { action: 'rerun', discardDraft: true }); let t = w.ticket('SHOP-101'); assert(r.queued && t.state === 'awaiting-approval' && t.draft.sha === good && t.rerunAsked, `rules taken out: ${t.state} ${JSON.stringify(r)}`);
    { const said = tellCoordinator(w, 'SHOP-101').waitsBecause.join(' '); assert(/Nothing is posted in this project: your team's rules and tools were taken out/.test(said), said); }
    rules(w, { admission: { command: cmd(f) } }); assert(w.projects.settleRules(w.pid, w.projects.get(w.pid).customOpen?.hash, true).ok !== false); 
    fs.writeFileSync(f, JSON.stringify({ code: 1, out: 'No stock' })); for (const id of ['admission']) { const s = w.approvals.state(w.projects.get(w.pid), id); if (!s.confirmed) assert(w.approvals.confirm(w.projects.get(w.pid), id, s.hash).ok); }
    r = await w.pipe.request(w.pid, 'SHOP-101', { action: 'rerun', discardDraft: true }); t = w.ticket('SHOP-101'); assert(!r.ok && /said no to SHOP-101 .*No stock/.test(r.error) && t.state === 'awaiting-approval' && t.draft.sha === good && !t.error, `a no over a draft: ${t.state} ${t.error} ${t.draft?.sha === good} ${JSON.stringify(r)}`);
    assert((await w.pipe.post(w.pid, 'SHOP-101', good)).ok); r = await w.pipe.request(w.pid, 'SHOP-101', { action: 'rerun' }); t = w.ticket('SHOP-101'); assert(!r.ok && t.state === 'posted' && !t.error && !t.notStarted && t.runs.length === 1, `a no to a posted ticket: ${t.state}`);
    r = await w.pipe.request(w.pid, 'SHOP-102'); assert(!r.ok && w.ticket('SHOP-102').state === 'failed' && /No stock/.test(w.ticket('SHOP-102').error), 'a no to a new ticket stays on it'); await w.close();
  });
  await check('m3 the folder\'s OK: asked for again after the team\'s check, and "run without that folder" is kept while the check says later', async () => {
    let bad = []; const code = path.join(T, 'm3-code'); fs.mkdirSync(code); const pre = { id: 'pre', name: 'Before merge', purpose: 'pre-merge', statuses: ['In Review'], onPass: null, onFail: null, posts: { comment: true, defects: false, move: false, pr: false } };
    const w = world('m3', { agent: { autonomy: 'autonomous' }, notes: '[fake:slow]', stages: [pre], practices: { preMerge: { where: 'local', codeRepos: [code] } } }, { pipeline: { trustedDir: (d) => !bad.includes(d), trustedRepo: (d) => !bad.includes(d) } }); const f = file('m3', { code: 0, sleep: 500 }); rules(w, { admission: { command: cmd(f) } });
    const going = w.run('SHOP-101'); await until(() => calls(f) === 1); bad = [w.repo]; const r = await going; assert(!r.ok && r.trust?.includes(w.repo) && !w.kit.starts().length, `taken back while the team was asked: ${JSON.stringify(r)}`); assert.equal(w.pipe.status(w.pid).active, null);
    // a code folder without the OK: the person runs without it, the team says later, and it goes on without it by itself
    const st = path.join(w.kit.data, 'projects', w.pid, 'state.json'); const edit = (change) => { const j = JSON.parse(fs.readFileSync(st, 'utf8')); change(j.tickets['SHOP-101']); fs.writeFileSync(st, JSON.stringify(j)); }; bad = [code]; await w.pipe.enqueue(w.pid, 'SHOP-101'); edit((t) => { t.stage = 'pre'; }); assert(w.ticket('SHOP-101').needsOk?.includes(code), 'it waits for the OK');
    fs.writeFileSync(f, JSON.stringify({ code: 75, out: 'nightly import' })); const l = await w.run('SHOP-101', { withoutUntrusted: true }); assert(l.deferred && !w.ticket('SHOP-101').needsOk, `asked for the OK again: ${JSON.stringify(l)}`); fs.writeFileSync(f, JSON.stringify({ code: 0 })); edit((t) => { t.deferred.until = new Date(Date.now() - 1000).toISOString(); }); w.pipe.tick();
    await until(() => w.kit.starts().length === 1); assert(!w.kit.starts()[0].argv.includes('--add-dir') && w.ticket('SHOP-101').notGiven[0].dir === code); assert(!('withoutUntrusted' in w.ticket('SHOP-101')), 'for that run only'); await w.close();
  });
  await check('m4 a start that fails is let go only when the ticket says so: tried again until it is saved, then the project is free', async () => {
    const w = world('m4', { agent: { autonomy: 'autonomous' } }); const start = w.kit.driver.start; await w.pipe.enqueue(w.pid, 'SHOP-101'); w.kit.driver.start = async () => ({ ok: false, error: 'Claude Code said no' });
    const j = jam(w, (s) => s.tickets['SHOP-101']?.state === 'failed'); let r; try { r = await w.run('SHOP-101'); assert(!r.ok && /said no/.test(r.error)); assert(j.n > 0, 'the save was refused'); assert.equal(w.pipe.status(w.pid).active?.key, 'SHOP-101', 'not let go while the ticket says running'); assert(/did not start: Claude Code said no\. That could not be saved yet/.test(w.ticket('SHOP-101').error), w.ticket('SHOP-101').error);
      const q = await w.pipe.request(w.pid, 'SHOP-101'); assert(/not started again now\. The run did not start/.test(q.message), q.message); const n = j.n; await until(() => j.n > n + 1); } finally { j.off(); }
    const t = await until(() => { const x = w.ticket('SHOP-101'); return x.state === 'failed' && x; }); assert(t.error === 'Claude Code said no' && t.notStarted === 'started' && t.runs[0].endedAt); assert.equal(w.pipe.status(w.pid).active, null); w.kit.driver.start = start; assert((await w.run('SHOP-102')).ok, 'the project is free'); await w.close();
  });
  await check('m4b the same when Claude Code refuses the folder: the ticket is what it was, once that can be saved', async () => {
    const w = world('m4b', { agent: { autonomy: 'autonomous' } }); await w.pipe.enqueue(w.pid, 'SHOP-101'); w.kit.driver.start = async () => ({ ok: false, trust: true, error: 'not trusted' }); let began = false; const j = jam(w, (s) => { const t = s.tickets['SHOP-101']; if (t?.state === 'running') began = true; return began && t?.state === 'queued'; });
    try { const r = await w.run('SHOP-101'); assert(!r.ok && r.trust); assert(j.n > 0 && w.pipe.status(w.pid).active?.key === 'SHOP-101'); } finally { j.off(); } await until(() => !w.pipe.status(w.pid).active); const t = w.ticket('SHOP-101'); assert(t.state === 'queued' && !t.runs.length && t.needsOk, JSON.stringify([t.state, t.runs.length])); await w.close();
  });
  await check('m5 a start whose first record cannot be saved does not start; one whose session cannot be recorded is watched all the same', async () => {
    const w = world('m5', { agent: { autonomy: 'autonomous' }, notes: '[fake:slow]' }); await w.pipe.enqueue(w.pid, 'SHOP-101'); let j = jam(w); try { const r = await w.run('SHOP-101'); assert(!r.ok && /could not be saved/.test(r.error), JSON.stringify(r)); assert.equal(w.pipe.status(w.pid).active, null); } finally { j.off(); }
    assert(w.ticket('SHOP-101').state === 'queued' && !w.kit.starts().length); assert.deepEqual(fs.readdirSync(path.join(w.repo, '.testlab', 'runs')), [], 'no folder is left');
    let on = true; j = jam(w, (s) => on && !!s.tickets['SHOP-101'].runs[0]?.job); try { assert((await w.run('SHOP-101')).ok); assert(j.n > 0 && !JSON.parse(fs.readFileSync(path.join(w.kit.data, 'projects', w.pid, 'state.json'), 'utf8')).tickets['SHOP-101'].runs[0].job); on = false; await until(() => w.ticket('SHOP-101').runs[0].job && w.ticket('SHOP-101').runs[0].sessionId); } finally { j.off(); }
    assert((await w.pipe.stop(w.pid)).ok); assert.equal(w.ticket('SHOP-101').state, 'stopped'); await w.close();
  });
  await check('m6 a new verdict of a reopened session is saved at a later look, once, and its session is not let go before', async () => {
    const w = world('m6', { agent: { autonomy: 'autonomous' } }); const d = await draft(w, 'SHOP-101'); await until(() => !w.pipe.status(w.pid).active); const run = d.runs[0]; const r = await w.pipe.continueSession(w.pid, run.id); assert(r.ok && r.talk, JSON.stringify(r));
    const out = /new verdict file at (\S+verdict\.json)/.exec(w.kit.starts().at(-1).prompt)[1]; const j = jam(w, (s) => s.tickets['SHOP-101'].runs.length > 1);
    try { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, JSON.stringify({ verdict: 'fail', summary: 'It fails now.', comment: 'It fails now.', bugs: [] })); await until(() => j.n > 1); const t = w.ticket('SHOP-101'); assert(t.runs.length === 1 && t.draft.verdict === d.draft.verdict && /new verdict of its reopened session could not be saved yet/.test(t.error), `${t.error}`); const s = await w.pipe.stopSession(w.pid, run.id); assert(s.ok); await wait(200); assert(w.pipe.sessions(w.pid)[0].live, 'kept until its verdict is saved'); } finally { j.off(); }
    const t = await until(() => { const x = w.ticket('SHOP-101'); return x.runs.length === 2 && x; }); assert(t.draft.verdict === 'fail' && t.state === 'awaiting-approval' && !t.error && t.earlier.length === 1, JSON.stringify([t.draft.verdict, t.state, t.error])); await until(() => !w.pipe.sessions(w.pid)[0].live); await wait(200); assert.equal(w.ticket('SHOP-101').runs.length, 2, 'once'); await w.close();
  });
  await check('m7 what a run published is answered and never done twice when its record cannot be saved; a run that is over publishes nothing', async () => {
    const did = []; const publisher = { run: async (r) => { did.push(r.branch); return { ok: true, text: `pushed ${r.branch}`, repo: 'example-shop/web' }; } }; const w = world('m7', { agent: { autonomy: 'autonomous' }, notes: '[fake:slow]' }, { team: { publisher } }); rules(w, { publish: { push: [{ remote: 'origin', repo: 'example-shop/web', branch: 'qa/*' }] } });
    assert((await w.run('SHOP-101')).ok); const run = () => w.ticket('SHOP-101').runs[0]; const box = path.join(w.repo, '.testlab', 'runs', run().id, 'publish-requests'); const put = (n) => { fs.mkdirSync(box, { recursive: true }); fs.writeFileSync(path.join(box, `${n}.json`), JSON.stringify({ kind: 'push', remote: 'origin', branch: `qa/${n}` })); };
    let j = jam(w, (s) => s.tickets['SHOP-101'].runs[0].published?.some((x) => x.state === 'done')); try { put(1); await until(() => fs.existsSync(path.join(box, '1.result.json'))); assert.equal(JSON.parse(fs.readFileSync(path.join(box, '1.result.json'), 'utf8')).state, 'done'); assert.equal(run().published[0].state, 'working'); await until(() => j.n > 2); } finally { j.off(); }
    await until(() => run().published[0].state === 'done'); assert.deepEqual(did, ['qa/1'], 'pushed once'); assert.equal(w.team.audit.tail(w.pid).filter((x) => x.what === 'publish').length, 1);
    j = jam(w, (s) => s.tickets['SHOP-101'].state === 'stopped'); try { await w.pipe.stop(w.pid); assert(j.n > 0 && w.pipe.status(w.pid).active); put(2); await wait(400); assert.deepEqual(did, ['qa/1'], 'the run is over, though its end is not saved yet'); } finally { j.off(); } await until(() => w.ticket('SHOP-101').state === 'stopped'); await wait(150); assert.deepEqual(did, ['qa/1']); await w.close();
  });
  await check('m8 the team\'s check whose answer cannot be saved: the draft does not say "checking" for good, and the post asks again', async () => {
    const w = world('m8', { agent: { autonomy: 'autonomous' } }); const f = file('m8'); rules(w, { gate: cmd(f, '{kind}', '{file}') }); let on = true; const j = jam(w, (s) => on && !!s.tickets['SHOP-101']?.draft?.gate && !s.tickets['SHOP-101'].draft.gate.checking);
    try { assert((await w.run('SHOP-101')).ok); await until(() => { w.kit.answer(w.pipe, w.pid); return j.n > 2; }, 20000); assert(w.ticket('SHOP-101').draft.gate.checking); assert(/check before posting is being asked/.test(tellCoordinator(w, 'SHOP-101').waitsBecause.join())); on = false; await until(() => !w.ticket('SHOP-101').draft.gate.checking); } finally { j.off(); }
    const t = w.ticket('SHOP-101'); assert(t.draft.gate.stale && t.state === 'awaiting-approval'); const n = calls(f); const p = await w.pipe.post(w.pid, 'SHOP-101', t.draft.sha); assert(p.ok && calls(f) > n, 'asked again at the post'); await w.close();
  });
  await check('m9 the coordinator is told that the team\'s check stopped a draft, not that no permission covers it', async () => {
    const w = world('m9', { agent: { autonomy: 'autonomous' } }); const f = file('m9', { code: 1, out: 'names a customer' }); rules(w, { gate: cmd(f, '{kind}', '{file}') }); w.may({ comment: true, move: true, defects: true, pr: true }); await draft(w, 'SHOP-101'); await until(() => w.ticket('SHOP-101').draft.gate?.blocked); const t = tellCoordinator(w, 'SHOP-101');
    assert(/The team's check stopped .*names a customer/.test(t.waitsBecause.join(' ')) && !/not covered by a permission/.test(t.waitsBecause.join(' ')) && /^the comment: it said no/.test(t.stoppedByCheck) && !('waits' in t), JSON.stringify(t));
    // and a project whose draft is being looked at is not taken out from under its check
    fs.writeFileSync(f, JSON.stringify({ code: 0, sleep: 600 })); const again = w.pipe.recheck(w.pid, 'SHOP-101'); await until(() => w.ticket('SHOP-101').draft.gate.checking); assert(/The team's check is looking at the draft of SHOP-101/.test(w.pipe.inUse(w.pid) ?? '')); await again; assert.equal(w.pipe.inUse(w.pid), null); await w.close();
  });
  jira.close(); console.log('all checks of the combined build passed'); process.exit(0); // (the pipelines' timers)
})().catch((e) => { console.error('FAILED', e.stack ?? e); process.exit(1); });
