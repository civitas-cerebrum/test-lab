const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path');
// The end of a session, for every caller that ends one: only when Claude Code says that it has ended is a run closed, its
// project's place free and "stopped" written. Each caller meets a stop that fails, a stop that fails while the list of
// sessions cannot be read either, a stop that works only the second time, and a session that ends by itself after a stop that failed. Fictional data only, stand-ins for Claude Code
// and Jira. Run: node tests/ending.test.js [caller] (part of npm test)
const T = fs.realpathSync(process.env.T || require('./temp')('t'));
let jira = null; const { world, wait, until } = require('./world.js')(T, () => jira); const K = 'SHOP-101'; const NEXT = 'SHOP-102';
const HAND = { agent: { autonomy: 'autonomous', budgetUsd: 5 }, notes: '[fake:hand]' }; const only = process.argv[2];
const step = (w, job) => w.kit.state(job)?.tester.step; const up = (w, job) => { const s = w.kit.state(job)?.state; return !!s && s !== 'stopped'; };
const cue = (w, job, list) => fs.writeFileSync(path.join(w.kit.conf, 'jobs', job, 'cue.json'), JSON.stringify(list)); const last = (w) => w.ticket(K).runs.at(-1); const entry = (w) => w.pipe.sessions(w.pid).find((x) => x.key === K);
const started = async (w) => { assert((await w.run(K)).ok); const job = await until(() => w.ticket(K).runs.at(-1)?.sessionId && last(w).job); await until(() => step(w, job) === 'hand'); return job; };
const spend = (w) => { const d = path.join(w.kit.conf, 'projects'); fs.appendFileSync(path.join(d, fs.readdirSync(d)[0], `${last(w).sessionId}.jsonl`), `${JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { id: 'msg_big', model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'Looking.' }], usage: { input_tokens: 0, output_tokens: 1e6 } } })}\n`); };
// a session that works again although its ticket is not being tested (an earlier Test Lab left it so, or somebody woke it)
const wake = (w, job) => { const f = path.join(w.kit.conf, 'jobs', job, 'state.json'); const st = JSON.parse(fs.readFileSync(f, 'utf8')); fs.writeFileSync(f, JSON.stringify({ ...st, state: 'working', status: 'busy', tester: { ...st.tester, step: 'hand' } })); };
const finished = async (w) => { const job = await started(w); cue(w, job, [{ verdict: true }]); return job; };
const talking = async (w) => { const job = await finished(w); await w.settled(K); await until(() => !w.pipe.status(w.pid).active && !up(w, job)); assert((await w.pipe.continueSession(w.pid, last(w).id)).ok); return job; };
const paused = async (w) => { const job = await started(w); assert((await w.pipe.pause(w.pid)).ok); assert.equal(w.ticket(K).state, 'paused'); await until(() => !up(w, job)); wake(w, job); return job; };
const queued = async (w) => { w.pipe.setOn(w.pid, true); const job = await started(w); cue(w, job, [{ end: 'API Error: Unable to connect to API (ECONNRESET)' }]); await until(() => w.ticket(K).state === 'queued'); await until(() => !up(w, job)); wake(w, job); return job; };

// make: brings the session there. act: what ends it. because: the reason given. now: the ticket while it cannot be stopped; then: once it has ended.
const CALLERS = {
  limit: { make: started, act: (w) => spend(w), because: /reached its spending limit/, now: 'needs-you', then: 'paused' },
  time: { timing: { maxWorkMs: 400 }, make: started, act: () => {}, because: /reached its time limit/, now: 'needs-you', then: 'paused', early: true },
  'cut off': { make: async (w) => { w.pipe.setOn(w.pid, true); return started(w); }, act: (w, job) => cue(w, job, [{ end: 'API Error: Unable to connect to API (ECONNRESET)' }]), because: /lost its connection/, now: 'needs-you', then: 'queued' },
  stop: { make: started, act: (w) => w.pipe.stop(w.pid), answers: true, because: /you stopped it/, now: 'needs-you', then: 'stopped' },
  pause: { make: started, act: (w) => w.pipe.pause(w.pid), answers: true, because: /you paused it/, now: 'needs-you', then: 'paused' },
  'stop while it starts': { early: true, make: async (w) => { const real = w.kit.driver.start; w.kit.driver.start = async (o) => { const r = await real(o); await wait(250); return r; }; w.going = w.run(K); await until(() => w.pipe.status(w.pid).active); }, act: async (w) => { assert((await w.pipe.stop(w.pid)).ok); await w.going; return null; }, because: /you stopped it/, now: 'needs-you', then: 'stopped' },
  finished: { make: started, act: async (w, job) => { cue(w, job, [{ verdict: true }]); await works(w, job); }, works: true, because: /its run is over/, now: 'awaiting-approval', then: 'awaiting-approval' },
  'reopened, idle': { timing: { talkIdleMs: 500 }, make: talking, early: true, act: () => {}, because: /nobody has written to it for/, now: 'awaiting-approval', then: 'awaiting-approval', beside: true },
  'reopened, stop': { make: talking, act: (w) => w.pipe.stopSession(w.pid, w.ticket(K).runs[0].id), answers: true, because: /you stopped it/, now: 'awaiting-approval', then: 'awaiting-approval', beside: true },
  'stop on a paused ticket': { make: paused, act: (w) => w.pipe.stop(w.pid, K), answers: true, because: /you stopped it/, now: 'paused', then: 'paused' },
  'off the queue': { make: queued, act: (w) => { assert(w.pipe.dequeue(w.pid, K).ok); }, because: /off the queue/, now: 'stopped', then: 'stopped' },
  'start over': { make: paused, act: (w) => w.run(K, { again: true }), answers: true, because: /is run again/, now: 'paused', then: 'paused' },
  continue: { make: paused, act: (w) => w.run(K, { resume: true }), answers: true, because: /is run again/, now: 'paused', then: 'paused' },
  'project removed': { make: paused, act: (w) => w.pipe.endAll(w.pid), because: /its project is removed/, now: 'paused', then: 'paused' },
};
// how: 'gone' it fails, and the session ends by itself after a while; 'stop' it fails; 'list' it fails and no list comes; 'second' it works the second time
function arm(w, how) {
  const { stop, list } = w.kit.driver; let n = 0; w.kit.driver.stop = async (job) => { n += 1; if (how === 'second' && n > 1) return stop(job); if (how === 'list') w.kit.driver.list = async () => null; return { ok: false, error: 'Error: could not stop it' }; };
  return { tries: () => n, heal: () => { w.kit.driver.stop = stop; w.kit.driver.list = list; }, real: { stop, list } };
}
// after its verdict a session is idle; here it works on (it was written to, or started something)
const works = async (w, job) => { await until(() => w.ticket(K).state === 'awaiting-approval'); wake(w, job); };
const said = (w) => w.told.filter((e) => /could not be stopped/.test(e.title)); let count = 0;
const open = async (c) => { jira = await require('./jira-stub.js')(); return world(`e${count += 1}`, HAND, { timing: { needDelayMs: 0, againMs: 60e3, ...c.timing } }); };
const shut = async (w) => { await w.close(); jira.close(); };

(async () => {
  for (const [name, c] of Object.entries(CALLERS)) {
    if (only && only !== name) continue;
    for (const how of (process.env.HOW ?? 'stop,list,second,gone').split(',')) {
      const w = await open(c); let a = null; let job = null;
      if (c.early) { a = arm(w, how); if (/reopened/.test(name)) { a.heal(); job = await c.make(w); a = arm(w, how); } else job = await c.make(w); } else { job = await c.make(w); a = arm(w, how); }
      const at = `${name}, ${how}`; const r = await c.act(w, job); job ??= await until(() => last(w)?.job);
      if (c.answers) { assert(!r.ok && /did not stop the session/.test(r.error) && /Claude plan or API key/.test(r.error), `${at}: ${JSON.stringify(r)}`); if (how === 'list') assert(/does not say which sessions run/.test(r.error), r.error); }
      if (how !== 'second') {
        await until(() => entry(w)?.unstopped && (!c.works || entry(w).holds)).catch(() => { throw new Error(`${at}: ${w.ticket(K).state}, and nothing says that it was not stopped`); }); const n = a.tries(); await until(() => a.tries() >= n + 3); const s = entry(w);
        assert(up(w, job) && s.live && c.because.test(s.waiting) && s.waiting.includes(`claude stop ${job}`), `${at}: ${JSON.stringify(s)}`); assert(how === 'list' ? /may still work.*does not say which sessions run/.test(s.waiting) : /could not be stopped, and it goes on/.test(s.waiting), `${at}: ${s.waiting}`); assert.equal(w.ticket(K).state, c.now, at); assert(w.pipe.inUse(w.pid).length, at); assert.equal(said(w).length, 1, at);
        const b = w.kit.starts().length; if (!c.beside) { const x = await w.run(NEXT); assert(!x.ok, `${at}: the next run started beside it`); } assert.equal(w.kit.starts().length, b, at); assert.equal(s.holds, !c.beside, at);
        if (how === 'list' && !c.beside && name !== 'cut off') { // the person goes on knowingly: the project's place is free, the session stays, with its Stop
          const g = w.pipe.goOn(w.pid, s.id.split(':').at(-1)); assert(g.ok, `${at}: ${g.error}`); assert.equal(w.ticket(K).state, c.then, at); const x = entry(w); assert(x.live && x.unstopped && !x.holds && up(w, job), `${at}: ${JSON.stringify(x)}`); assert(!/no other run/.test(w.pipe.status(w.pid).heldBy?.text ?? '')); w.kit.driver.list = a.real.list;
          const y = await w.run(NEXT); assert(y.ok, `${at}: ${JSON.stringify(y)}`); await until(() => w.kit.starts().length === b + 1); assert(/Another session \(SHOP-101\) could not be stopped/.test(w.kit.starts().at(-1).prompt), 'the next run is not told'); assert(entry(w).unstopped);
        }
        if (how === 'gone') { const j = await a.real.stop(job); assert(j.ok, j.error); } else a.heal();
      }
      await until(() => !up(w, job)).catch(() => { throw new Error(`${at}: it is not tried again`); }); await until(() => !entry(w)?.live); assert.equal(w.ticket(K).state, c.then, at); if (c.then === 'awaiting-approval') assert(w.ticket(K).draft); a.heal(); await shut(w);
    }
    console.log(`ok   ${name}: a stop that fails, one with no list either, one that works the second time, and a session that ends by itself`);
  }
  if (!only || only === 'slow') { // the session is gone from the list before "claude stop" answers: the run ends with the reason it was stopped for, not as one that broke off
    for (const name of ['limit', 'time', 'cut off', 'stop', 'pause', 'finished']) {
      const c = CALLERS[name]; const w = await open(c); const { stop } = w.kit.driver; w.kit.driver.stop = async (job) => { const r = await stop(job); await wait(600); return r; }; const job = await c.make(w); const act = name === 'finished' ? cue(w, job, [{ verdict: true }]) : c.act(w, job); await act;
      await until(() => !up(w, job)); await until(() => !w.pipe.status(w.pid).active); await wait(700); const t = w.ticket(K); assert(t.state === c.then && !/ended before it wrote/.test(t.error ?? ''), `${name}, slow: ${t.state}, ${t.error}`); assert.equal(w.told.filter((e) => /did not finish/.test(e.title)).length, 0, name); await shut(w);
    }
    console.log('ok   slow: a stop that takes a while keeps its reason');
  }
  if (!only || only === 'person') { // the person says stop, or pause, while Test Lab is stopping the run for a reason of its own: theirs counts, so it does not go on by itself
    for (const name of ['limit', 'cut off']) for (const how of ['stop', 'pause']) {
      const c = CALLERS[name]; const w = await open(c); const { stop } = w.kit.driver; let asked = 0; w.kit.driver.stop = async (job) => { asked += 1; await wait(400); return stop(job); }; const job = await c.make(w); c.act(w, job); await until(() => asked); const n = w.told.length; assert((await w.pipe[how](w.pid)).ok, name); await until(() => !up(w, job)); await until(() => !w.pipe.status(w.pid).active); await wait(500);
      const t = w.ticket(K); assert.equal(t.state, how === 'stop' ? 'stopped' : 'paused', `${name}, ${how}: ${t.state}, ${t.error}`); assert(!t.deferred && !/limit|connection/.test(t.error ?? ''), JSON.stringify([t.deferred, t.error])); assert.equal(w.told.slice(n).filter((e) => /limit/.test(e.title)).length, 0, 'told as stopped at a limit'); await shut(w);
    }
    console.log('ok   person: their stop counts over the one that is under way');
  }
  if (!only || only === 'blind') {
    // Claude Code says that it stopped it, and gives no list: it counts as ended, and is looked for in the next list
    const w = await open({}); const job = await started(w); const { stop, list } = w.kit.driver; w.kit.driver.stop = async () => { w.kit.driver.list = async () => null; return { ok: true }; }; assert((await w.pipe.stop(w.pid)).ok); assert.equal(w.ticket(K).state, 'stopped'); assert(!entry(w).live);
    w.kit.driver.stop = async () => ({ ok: false, error: 'Error: could not stop it' }); w.kit.driver.list = list; await until(() => entry(w).unstopped).catch(() => { throw new Error('it works on, and nobody looks'); }); assert(/said that it had, and still lists the session as working/.test(entry(w).waiting), entry(w).waiting); assert(!(await w.run(NEXT)).ok); w.kit.driver.stop = stop; await until(() => !up(w, job)); await until(() => !entry(w).live); assert.equal(said(w).length, 1); await shut(w);
    // it says so and still lists it as working: not ended. A moment later than that it is
    const { endSession } = require('../src/product/sessions.js'); const at = (states) => { let n = 0; return endSession({ job: 'a', tries: 2, everyMs: 1, stop: async () => ({ ok: true }), list: async () => { const s = states[Math.min(n++, states.length - 1)]; return s ? [{ id: 'a', state: s }] : []; } }); };
    assert.equal((await at(['working'])).ok, false); assert.deepEqual(await at(['working', null]), { ok: true }); assert.deepEqual(await at(['working', 'stopped']), { ok: true }); assert.deepEqual(await at(['done']), { ok: true });
    console.log('ok   blind: a stop Claude Code confirms is looked at again when the list comes');
  }
  if (!only || only === 'restart') { // what could not be stopped is known after a restart: held, or gone on without
    for (const free of [false, true]) { const w = await open({}); const job = await finished(w); const a = arm(w, 'stop'); await works(w, job); await until(() => entry(w)?.holds); if (free) assert(w.pipe.goOn(w.pid, entry(w).id.split(':').at(-1)).ok); w.restart(); assert(entry(w).live); await until(() => entry(w).unstopped && entry(w).holds === !free); assert.equal(entry(w).holds, !free); assert.equal(!!w.pipe.status(w.pid).heldBy, !free); assert.equal(w.pipe.inUse(w.pid).length, free ? 0 : 1); a.heal(); await until(() => !up(w, job) && !entry(w).live); assert(!w.pipe.status(w.pid).heldBy); await shut(w); }
    console.log('ok   restart: it is watched on, and holds its project up unless the person went on');
  }
  // An end that was wanted is wanted until it is done: also when Claude Code refuses it, the run gives its verdict first, or Test
  // Lab is closed or killed in between. What a run says after the person stopped it goes nowhere without them.
  const all = async (w) => { w.may({ comment: true, move: true }); const r = await w.pipe.poll(w.pid); assert(r.ok, r.error); }; const file = (w) => path.join(w.kit.data, 'projects', w.pid, 'state.json'); const onDisk = (w) => JSON.parse(fs.readFileSync(file(w), 'utf8')).tickets[K].runs;
  const held = (w, what, why) => { const t = w.ticket(K); assert.equal(t.state, 'awaiting-approval', `${what}: ${t.state}, ${t.error}`); assert.deepEqual(jira.writes, [], `${what}: it was sent`); assert(JSON.stringify(t.draft).includes(`had already written its verdict, but ${why} before it had ended`), `${what}: ${JSON.stringify(t.draft)}`); };
  if (!only || only === 'kept') {
    { const w = await open({}); await all(w); const job = await started(w); cue(w, job, [{ verdict: true }]); await until(() => w.ticket(K).state === 'posted'); assert(jira.writes.length >= 1); await shut(w); } // (it does go out when nobody stops it)
    for (const how of ['stop', 'list']) for (const what of ['stop', 'pause']) { // the verdict comes first, without a restart
      const at = `${what}, ${how}`; const w = await open({}); await all(w); const job = await started(w); const a = arm(w, how); assert(!(await w.pipe[what](w.pid)).ok); const d = path.join(w.repo, '.testlab', 'runs', last(w).id, 'publish-requests'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, '1.json'), JSON.stringify({ kind: 'issue', repo: 'acme/shop', title: 'x', body: 'x' })); await wait(300);
      if (how === 'list') w.kit.driver.list = async () => { await a.real.list(); return null; }; cue(w, job, [{ verdict: true }]); await until(() => w.ticket(K).state !== 'needs-you'); await wait(300); held(w, at, what === 'stop' ? 'you stopped it' : 'you paused it'); assert(!fs.existsSync(path.join(d, '1.result.json')) && !last(w).published?.length, `${at}: what it asked to publish was looked at`); a.heal(); await until(() => !up(w, job)); assert.deepEqual(jira.writes, []); await shut(w); }
    { const w = await open({}); const job = await started(w); const a = arm(w, 'stop'); await w.pipe.stop(w.pid); spend(w); await wait(400); a.heal(); await until(() => w.ticket(K).state !== 'needs-you'); assert.equal(w.ticket(K).state, 'stopped', 'a limit it reached after that takes the place of the stop'); assert(!up(w, job)); await shut(w); }
    // closed or killed: before Claude Code answers it is on disk; at the next start it is asked for again, with its reason
    for (const [name, then, why, mark] of [['stop', 'stopped', 'you stopped it', (r) => r.mustEnd?.by === 'stop'], ['pause', 'paused', 'you paused it', (r) => r.mustEnd?.by === 'pause'], ['limit', 'paused', null, (r) => /spending limit/.test(r.mustEnd?.limit?.cut)], ['cut off', 'queued', null, (r) => r.mustEnd?.cut?.cause === 'network']]) for (const next of ['well', 'refused', 'gone', 'verdict']) {
      if (next === 'verdict' && !why) continue; const c = CALLERS[name]; const at = `${name}, ${next}`; const w = await open(c); if (why) await all(w); const job = await c.make(w); const real = w.kit.driver.stop; let seen = null;
      w.kit.driver.stop = async () => { seen ??= mark(onDisk(w).at(-1)); return { ok: false, error: 'Error: could not stop it' }; }; const act = c.act(w, job); await until(() => seen !== null); assert(seen, `${at}: it is not on disk when Claude Code is asked`); await act; await until(() => entry(w)?.unstopped);
      if (name === 'limit') { const p = path.join(w.kit.conf, 'projects'); for (const x of fs.readdirSync(p)) for (const f of fs.readdirSync(path.join(p, x))) if (f.endsWith('.jsonl')) fs.writeFileSync(path.join(p, x, f), fs.readFileSync(path.join(p, x, f), 'utf8').split('\n').filter((l) => !l.includes('msg_big')).join('\n')); } // (known from the record alone)
      w.pipe.close(); if (next === 'gone') { const r = await real(job); assert(r.ok); } if (next === 'well' || next === 'gone') w.kit.driver.stop = real; if (next === 'verdict') { cue(w, job, [{ verdict: true }]); await w.kit.driver.list(); await wait(200); await w.kit.driver.list(); }
      w.restart(); if (next === 'refused') { await until(() => entry(w)?.unstopped).catch(() => { throw new Error(`${at}: it is not asked for again (${w.ticket(K).state})`); }); assert(c.because.test(entry(w).waiting), entry(w).waiting); assert.equal(w.ticket(K).state, 'needs-you'); assert.equal(w.kit.starts().length, 1); w.kit.driver.stop = real; }
      await until(() => !['running', 'needs-you'].includes(w.ticket(K).state)).catch(() => { throw new Error(`${at}: ${w.ticket(K).state}`); }); if (next === 'verdict') { held(w, at, why); w.kit.driver.stop = real; } else assert.equal(w.ticket(K).state, then, `${at}: ${w.ticket(K).error}`); await until(() => !up(w, job)); assert(!onDisk(w).at(-1).mustEnd, 'it is done, and still on record'); if (why) assert.deepEqual(jira.writes, [], at); await shut(w); }
    for (const next of ['same', 'restart']) { // a session that was reopened to talk, stopped by the person: the verdict it writes after that waits for them
      const w = await open({}); const job = await talking(w); await all(w); const a = arm(w, 'stop'); assert(!(await w.pipe.stopSession(w.pid, w.ticket(K).runs[0].id)).ok); const f = onDisk(w)[0].talk; assert(f?.leave && f.cut, `talk: ${JSON.stringify(f)}`); if (next === 'restart') { w.restart(); await until(() => entry(w)?.unstopped).catch(() => { throw new Error('talk: its stop is forgotten'); }); }
      const v = path.join(w.repo, '.testlab', 'runs', f.runId, 'verdict.json'); fs.mkdirSync(path.dirname(v), { recursive: true }); wake(w, job); fs.writeFileSync(v, JSON.stringify({ verdict: 'fail', summary: 'Broken.', comment: '✗ Failed: broken.', bugs: [], attachments: [], notTested: [] })); await w.kit.driver.list(); const st = path.join(w.kit.conf, 'jobs', job, 'state.json'); fs.writeFileSync(st, JSON.stringify({ ...JSON.parse(fs.readFileSync(st, 'utf8')), state: 'done', status: 'idle' }));
      await until(() => w.ticket(K).runs.length === 2); await wait(300); held(w, `talk, ${next}`, 'you stopped it'); a.heal(); await until(() => !entry(w).live); await shut(w); }
    { const w = await open({}); const job = await started(w); const real = w.kit.driver.stop; let asked = 0; w.kit.driver.stop = async () => { asked += 1; return new Promise(() => {}); }; cue(w, job, [{ verdict: true }]); await until(() => asked); w.pipe.close(); wake(w, job); w.kit.driver.stop = real; w.restart(); await until(() => !up(w, job)).catch(() => { throw new Error('killed while the session of a finished run was being stopped: nobody ends it'); }); await until(() => !onDisk(w)[0].leaving); await shut(w); }
    console.log('ok   kept: an end that was wanted is asked for until it is done, over a restart and a crash, and what the person stopped sends nothing');
  }
  if (!only || only === 'own') { // the person goes on without waiting: that frees the project for its other tickets, never this ticket for a second session
    const many = (w) => fs.readdirSync(path.join(w.kit.conf, 'jobs')).filter((j) => up(w, j)).length; const first = (w) => w.ticket(K).runs[0].id; const REFUSED = /never work on one ticket|did not stop the session/;
    const left = async (how, make = started, act = (w) => w.pipe.stop(w.pid)) => { const w = await open({}); const job = await make(w); const a = arm(w, how); await act(w, job); await until(() => entry(w)?.unstopped && entry(w).holds); const g = w.pipe.goOn(w.pid, entry(w).id.split(':').at(-1)); assert(g.ok, g.error); return { w, job, a }; };
    for (const how of ['stop', 'list']) for (const [name, go] of Object.entries({ 'start over': (w) => w.run(K, { again: true }), 'run test': (w) => w.run(K), continue: (w) => w.pipe.resume(w.pid, K), 'continue its session': (w) => w.pipe.continueSession(w.pid, first(w)), coordinator: (w) => w.run(K, { by: 'coordinator', again: true }) })) {
      const { w, job, a } = await left(how); const at = `${name}, ${how}`; { const t = w.ticket(K); assert(t.stays && /may still work|goes on using/.test(t.stays.text), `${at}: the ticket does not say that its session may still work`); }
      const r = await go(w); assert(!r.ok && REFUSED.test(r.error) && /close it yourself/.test(r.error), `${at}: ${JSON.stringify(r)}`); assert(many(w) === 1 && w.kit.starts().length === 1, `${at}: ${many(w)} sessions`); w.restart(); { const x = await go(w); assert(!x.ok, `${at}, after a restart: ${JSON.stringify(x)}`); } assert.equal(many(w), 1, at);
      a.heal(); await until(() => !up(w, job) && !entry(w).live); assert(!w.ticket(K).stays); { const x = await go(w); assert(x.ok, `${at}: it has ended, ${x.error}`); } await until(() => many(w) === 1); await shut(w); }
    { const { w, job, a } = await left('stop', finished, (x, j) => works(x, j)); const r = await w.run(K, { again: true }); assert(!r.ok && REFUSED.test(r.error), `run again: ${JSON.stringify(r)}`); assert.equal(many(w), 1); a.heal(); await until(() => !up(w, job)); await shut(w); } // (also when its run is over)
    for (const auto of [false, true]) { // Run after, or auto pick-up: it waits in the queue and says so, and the other ticket is not held up by it
      const { w, a } = await left('stop'); assert((await w.run(NEXT)).ok); const x = w.pipe.runAfter(w.pid, K); assert(x.ok, x.error); if (auto) w.pipe.setOn(w.pid, true); const other = await until(() => w.ticket(NEXT).runs.at(-1).job); await w.pipe.tick(); await wait(300); cue(w, other, [{ verdict: true }]); await until(() => w.ticket(NEXT).state === 'awaiting-approval'); await wait(400);
      assert(w.ticket(K).state === 'queued' && w.ticket(K).runs.length === 1 && /never work on one ticket.*starts when that one has ended/.test(w.ticket(K).error ?? ''), `auto ${auto}: ${w.ticket(K).state}, ${w.ticket(K).runs.length} runs, ${w.ticket(K).error}`);
      a.heal(); await until(async () => { const y = w.pipe.status(w.pid).active; if (y && y.key !== K) await w.pipe.stop(w.pid); /* (auto pick-up went on with the next one) */ return w.ticket(K).runs.length === 2 && w.ticket(K).runs[1].job; }).catch(() => { throw new Error(`auto ${auto}: it does not start when the session has ended`); }); await wait(200); assert.equal(many(w), 1, 'the other one has ended first'); await shut(w); }
    { const { w, a } = await left('stop'); w.pipe.setOn(w.pid, true); await w.pipe.poll(w.pid); w.pipe.requeue?.(w.pid, K); await until(() => w.ticket(NEXT)?.runs?.length).catch(() => { throw new Error('auto pick-up starts no other ticket'); }); assert.equal(w.ticket(K).runs.length, 1); a.heal(); await shut(w); }
    for (const how of ['stop', 'list']) for (const when of ['now', 'after go on']) { // the way out: the person closed it themselves. What Claude Code still says is told first
      const w = await open({}); const job = await started(w); const a = arm(w, how); await w.pipe.stop(w.pid); await until(() => entry(w)?.unstopped); if (when !== 'now') assert(w.pipe.goOn(w.pid, first(w)).ok); const at = `closed by hand, ${how}, ${when}`; let r = await w.pipe.closedByHand(w.pid, first(w)); if (how === 'stop') { assert(!r.ok && r.listed && /still lists this session as working/.test(r.error), `${at}: ${JSON.stringify(r)}`); assert(entry(w).unstopped); r = await w.pipe.closedByHand(w.pid, first(w), { sure: true }); }
      assert(r.ok, `${at}: ${r.error}`); assert.equal(w.ticket(K).state, 'stopped', at); assert(!entry(w).live && !w.ticket(K).stays); w.restart(); const x = await w.run(K, { again: true }); assert(x.ok, `${at}: ${x.error}`); assert.equal(w.ticket(K).runs.length, 2); a.heal(); await a.real.stop(job); await shut(w); }
    { const w = await open({}); await started(w); assert(!(await w.pipe.closedByHand(w.pid, first(w), { sure: true })).ok, 'only one that could not be stopped'); assert.equal(w.ticket(K).state, 'running'); await shut(w); }
    console.log('ok   own: a ticket never gets a second session beside one that could not be stopped, says so, and has a way out');
  }
  if (!only || only === 'idle') { // a finished run whose session is listed and idle: the next run starts by itself; the moment it works, or no list comes, it holds the project up, said once
    const w = await open({}); w.pipe.setOn(w.pid, true); const job = await started(w); const a = arm(w, 'stop'); cue(w, job, [{ verdict: true }]); await until(() => entry(w)?.unstopped); const s = entry(w); assert(!s.holds && s.live && /Its turn is over, so it works on nothing/.test(s.waiting) && !/no other run/.test(s.waiting), JSON.stringify(s)); assert.equal(said(w).length, 0, 'nobody is called for it');
    await until(() => w.ticket(NEXT)?.runs?.length).catch(() => { throw new Error('the next run does not start by itself'); }); assert(up(w, job) && entry(w).unstopped && !w.pipe.status(w.pid).heldBy); await w.pipe.stopSession(w.pid, w.ticket(K).runs[0].id); assert(entry(w).live, 'its Stop is there, and says that it was refused');
    wake(w, job); await until(() => entry(w).holds); await until(() => said(w).length); assert.equal(said(w).length, 1); assert(w.pipe.status(w.pid).heldBy); w.kit.driver.list = async () => null; await until(() => /does not say which sessions run/.test(entry(w).waiting)); assert(entry(w).holds); assert.equal(said(w).length, 1, 'once'); a.heal(); await until(() => !up(w, job)); await shut(w);
    console.log('ok   idle: a finished session that rests lets the next run go; one that works, or that nothing is known of, does not');
  }
  if (!only || only === 'neither') { // neither the stop nor the list answers (LAB-D302): the run stays open, and no second session comes to its ticket, now or once Claude Code answers again
    for (const what of ['stop', 'pause']) for (const heals of [false, true]) {
      const w = await open({}); const job = await started(w); const a = arm(w, 'list'); const many = () => fs.readdirSync(path.join(w.kit.conf, 'jobs')).filter((j) => up(w, j)).length; const r = await w.pipe[what](w.pid); assert(!r.ok && /does not say which sessions run/.test(r.error), `${what}: ${JSON.stringify(r)}`); assert.equal(w.ticket(K).state, 'needs-you'); assert(!/by you/.test(w.ticket(K).error ?? ''));
      const go = () => w.run(K, what === 'stop' ? { again: true } : { resume: true }); { const x = await go(); assert(!x.ok || x.already, JSON.stringify(x)); } assert.equal(many(), 1);
      if (heals) { a.heal(); await until(() => w.ticket(K).state === (what === 'stop' ? 'stopped' : 'paused')); assert(!up(w, job)); assert((await go()).ok); await until(() => many() === 1); await wait(300); assert.equal(many(), 1, 'one session works on the ticket'); }
      else { w.kit.driver.list = a.real.list; await until(() => /could not be stopped, and it goes on/.test(entry(w).waiting) || a.tries() > 4); { const x = await go(); assert(!x.ok || x.already, JSON.stringify(x)); } assert.equal(many(), 1); assert.equal(w.kit.starts().length, 1); a.heal(); }
      await shut(w);
    }
    console.log('ok   neither: with no answer to the stop and no list the run stays open, and its ticket never gets a second session');
  }
  if (!only || only === 'silent') { // Claude Code gives no list of its sessions (LAB-D256): what does not need it goes on. The session works on (the stand-in only does when it is asked), Test Lab hears nothing
    const T1 = { silentMs: 200, silentTellMs: 700 }; const deaf = (w) => { const { list } = w.kit.driver; w.kit.driver.list = async () => { await list(); return null; }; return () => { w.kit.driver.list = list; }; }; const notes = (w) => w.told.filter((e) => /does not answer/.test(e.title));
    { const w = await open({ timing: T1 }); const job = await started(w); const hear = deaf(w); assert(!w.pipe.status(w.pid).silent); await until(() => /does not know whether a session still works/.test(w.pipe.status(w.pid).silent ?? '')); await until(() => notes(w).length === 1); assert(notes(w)[0].body.includes(K));
      cue(w, job, [{ ask: 'input needed' }]); await until(() => w.ticket(K).state === 'needs-you'); assert.match(w.ticket(K).waiting.text, /Which market/); cue(w, job, [{ work: true }]); fs.writeFileSync(path.join(w.kit.conf, 'jobs', job, 'answer'), '1'); await wait(300); assert.equal(notes(w).length, 1, 'said once');
      hear(); await until(() => !w.pipe.status(w.pid).silent); await shut(w); }
    { const w = await open({ timing: T1 }); const job = await started(w); const hear = deaf(w); const a = w.kit.driver.stop; w.kit.driver.stop = async () => ({ ok: false, error: 'Error: could not stop it' }); const out = path.join(w.repo, '.testlab', 'runs', last(w).id, 'verdict.json'); const half = JSON.stringify({ verdict: 'pass', summary: 'Works.', comment: 'Works.', bugs: [], attachments: [], notTested: [] });
      fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, half); await wait(600); assert.equal(w.ticket(K).state, 'running', 'a verdict its session still works on is not taken'); cue(w, job, [{ verdict: true }]); await until(() => w.ticket(K).state === 'awaiting-approval').catch(() => { throw new Error('its verdict is not seen'); }); await until(() => entry(w)?.unstopped); assert(entry(w).holds, 'nobody knows whether it works: the next run waits'); assert(!(await w.run(NEXT)).ok);
      w.kit.driver.stop = a; hear(); await until(() => !up(w, job) && !entry(w).live); assert((await w.run(NEXT)).ok); await shut(w); }
    for (const [what, make, then] of [['spending', (w) => spend(w), /over the \$5\.00 limit/], ['time', null, /of work without a verdict/]]) { const w = await open({ timing: { ...T1, ...(what === 'time' ? { maxWorkMs: 900 } : {}) } }); const job = await started(w); deaf(w); make?.(w); await until(() => w.ticket(K).state === 'paused').catch(() => { throw new Error(`the ${what} limit does not stop it: ${w.ticket(K).state}`); }); assert.match(JSON.stringify(w.ticket(K)), then); await until(() => !up(w, job)); await shut(w); }
    console.log('ok   silent: with no list of sessions the page says so, one notification does when it lasts, and a question, a complete verdict and both limits still count');
  }
  if (!only || only === 'coordinator') {
    const loop = require('../src/loop.js'); const { sessionKit } = require('./session-kit.js'); const kit = sessionKit(T, 'co'); const j = path.join(kit.conf, 'jobs', 'c0c0c0c0'); fs.mkdirSync(j, { recursive: true }); fs.writeFileSync(path.join(j, 'state.json'), JSON.stringify({ sessionId: 'co', cwd: T, name: 'QA Loop', state: 'working' })); const go = () => loop.control({ action: 'stop', claudeBin: kit.bin, job: 'c0c0c0c0', coordinator: { name: 'QA Loop' } }); const flag = (n, on) => (on ? fs.writeFileSync(path.join(kit.home, n), '') : fs.rmSync(path.join(kit.home, n), { force: true }));
    flag('fail-stop', true); let r = await go(); assert(!r.ok && r.still && /did not stop.*goes on and uses your Claude plan/.test(r.error), JSON.stringify(r)); flag('fail-list', true); r = await go(); assert(!r.ok && r.still && /does not say which sessions run/.test(r.error), JSON.stringify(r)); flag('fail-stop', false); flag('fail-list', false); r = await go(); assert(r.ok, r.error); assert.equal(kit.state('c0c0c0c0').state, 'stopped');
    console.log('ok   coordinator: the same three');
  }
  console.log('ending: all checks passed'); process.exit(0);
})().catch((err) => { console.error('FAILED', err); process.exit(1); });
