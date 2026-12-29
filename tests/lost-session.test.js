const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path');
// When Test Lab believes that a session is gone (LAB-D351): a list of Claude Code that leaves it out for a moment is no proof, one
// that has really ended still ends its run, and a run that was taken for ended is found again when its session shows up or its
// verdict is there. Fictional data only, stand-ins for Claude Code and Jira. Run: node tests/lost-session.test.js [case] (part of npm test)
const T = fs.realpathSync(process.env.T || require('./temp')('t'));
let jira = null; const { world, wait, until } = require('./world.js')(T, () => jira); const [K, NEXT, THIRD] = ['SHOP-101', 'SHOP-102', 'SHOP-104']; const only = process.argv[2];
const HAND = { agent: { autonomy: 'autonomous' }, notes: '[fake:hand]' }; let seq = 0; const failed = [];
const check = async (id, name, fn) => { if (only && only !== id) return; try { await fn(); console.log(`ok   ${id}: ${name}`); } catch (err) { failed.push(id); console.log(`FAIL ${id}: ${name}\n     ${String(err.message ?? err).split('\n').slice(0, 14).join('\n     ')}`); } };
(async () => {

  const cue = (w, job, l) => fs.writeFileSync(path.join(w.kit.conf, 'jobs', job, 'cue.json'), JSON.stringify(l)); const last = (w, k = K) => w.ticket(k).runs.at(-1); const up = (w, job) => { const s = w.kit.state(job)?.state; return !!s && s !== 'stopped'; }; const active = (w) => w.pipe.status(w.pid).active?.key ?? null;
  const open = async (opts = {}) => { jira?.close(); jira = await require('./jira-stub.js')(); const w = world(`lost${seq += 1}`, HAND, opts); w.real = { list: w.kit.driver.list, stop: w.kit.driver.stop }; assert((await w.pipe.poll(w.pid)).ok); return w; };
  const at = async (w, k = K) => { const job = await until(() => last(w, k)?.sessionId && last(w, k).job); await until(() => w.kit.state(job)?.tester.step === 'hand'); return job; }; const begin = async (w, k = K) => { const r = await w.run(k); assert(r.ok, r.error); return at(w, k); };
  // so many lists of Claude Code with nothing in them, and then its sessions again. looks: Infinity, until back(w)
  let empties = 0; const empty = (w, looks = Infinity) => { let n = 0; w.kit.driver.list = async () => { n += 1; empties = n; if (n > looks) { w.kit.driver.list = w.real.list; return w.real.list(); } return []; }; }; const back = (w) => { w.kit.driver.list = w.real.list; };
  const lose = async (w) => { empty(w); await until(() => w.ticket(K).state === 'failed'); assert(/ended before it wrote a verdict/.test(w.ticket(K).error), w.ticket(K).error); };
  const drafted = async (w, job) => { cue(w, job, [{ verdict: true }]); return until(() => w.ticket(K).state === 'awaiting-approval' && w.ticket(K).draft); };

  await check('moment', 'two empty lists end nothing: the run is followed on, the next ticket waits, and its verdict becomes a draft', async () => {
    const w = await open(); const job = await begin(w); assert(w.pipe.runAfter(w.pid, NEXT).ok); empty(w, 2); await until(() => w.kit.driver.list === w.real.list); await wait(300);
    assert.deepEqual([w.ticket(K).state, active(w), w.ticket(NEXT).state, w.kit.starts().length], ['running', K, 'queued', 1]); await drafted(w, job); assert.equal(w.ticket(K).runs.length, 1); await at(w, NEXT); await w.close();
  });
  await check('dead', 'one that has really ended ends its run after a while, and Continue goes on at once', async () => {
    const w = await open(); const job = await begin(w); const t = Date.now(); delete w.kit.driver.ended; empty(w); await wait(250); assert.equal(w.ticket(K).state, 'running', 'at the first lists'); await until(() => w.ticket(K).state === 'failed'); const ms = Date.now() - t; assert(ms < 3000, `${ms} ms`); assert((await w.real.stop(job)).ok);
    const r = await w.run(K, { resume: true }); assert(r.ok, r.error); await until(() => w.kit.starts().length === 2); await w.close();
  });
  await check('file', 'its own file says that it ended: two lists without it are enough', async () => { const w = await open({ timing: { goneMs: 60e3 } }); const job = await begin(w); assert((await w.real.stop(job)).ok); await until(() => w.ticket(K).state === 'failed'); await w.close(); });
  await check('again', 'missing for long, and listed again: its run goes on where it was, and what it finds waits for the person', async () => {
    const w = await open(); w.may({ defects: true, comment: true, move: true }); const job = await begin(w); await lose(w); await wait(300); assert(up(w, job)); back(w); await until(() => w.ticket(K).state === 'running'); assert.deepEqual([active(w), w.ticket(K).error ?? null, last(w).job, last(w).lost ?? null, last(w).endedAt ?? null], [K, null, job, null, null]);
    const d = await drafted(w, job); await wait(300); assert(/taken for ended/.test((d.changed ?? []).join(' ')), JSON.stringify(d.changed)); assert.equal(w.ticket(K).state, 'awaiting-approval', 'it was posted by itself'); assert.equal(w.kit.starts().length, 1); await until(() => !up(w, job)); await w.close();
  });
  // opened for less than the wait each time: opens * ms of looking, until the run gives its place free. -> how many openings it took
  const openings = async (w, ms, most) => { for (let n = 1; n <= most; n += 1) { w.restart(); for (const end = Date.now() + ms; Date.now() < end; await wait(20)) if (!['running', 'needs-you'].includes(w.ticket(K).state)) return n; } return null; };
  const cutOff = (w, since = 0) => { w.pipe.close(); const f = path.join(w.kit.data, 'projects', w.pid, 'state.json'); const j = JSON.parse(fs.readFileSync(f, 'utf8')); const t = j.tickets[K]; t.state = 'running'; delete t.waiting; const r = t.runs.at(-1); delete r.job; delete r.sessionId; delete r.endedAt; if (since) r.startedAt = new Date(Date.now() - since).toISOString(); for (const x of [f, `${f}.bak`]) fs.writeFileSync(x, JSON.stringify(j)); fs.rmSync(path.join(r.sdir, 'session.json'), { force: true }); };
  await check('openings', 'opened again and again, each time for less than the wait: a session nobody lists any more gives the place free all the same', async () => {
    const w = await open({ timing: { goneMs: 1500 } }); await begin(w); delete w.kit.driver.ended; empty(w); const n = await openings(w, 700, 12); assert(n > 1 && n <= 6, `${n} openings`); back(w); await w.close();
  });
  for (const [id, others] of [['cutstart', true], ['cutempty', false]]) await check(id, `the same for a start nobody saw the end of, while ${others ? 'other sessions are listed' : 'nothing is listed'}: the next run starts`, async () => {
    const w = await open({ timing: { seekMs: 1200, goneMs: 600 } }); const job = await begin(w); cutOff(w); assert((await w.real.stop(job)).ok); w.kit.driver.find = async () => ({ job: null, sessionId: null, at: null, ...(others ? {} : { empty: true }) });
    const n = await openings(w, 500, 14); assert(n > 1 && n <= (others ? 5 : 7), `${n} openings`); assert.equal(active(w), null); const r = await w.run(NEXT); assert(r.ok, r.error); await w.close();
  });
  await check('longago', 'a start of ten minutes ago that left nothing, with other sessions listed: it is not waited for a minute more', async () => {
    const w = await open({ timing: { seekMs: 60e3 } }); const job = await begin(w); cutOff(w, 10 * 60e3); assert((await w.real.stop(job)).ok); w.kit.driver.find = async () => ({ job: null, sessionId: null, at: null }); assert.equal(await openings(w, 2500, 1), 1); await w.close();
  });
  await check('kept', 'one that is only missing between two openings, and is there again, is kept, with nothing left of the time it was missed', async () => {
    const w = await open({ timing: { goneMs: 3000 } }); const job = await begin(w); delete w.kit.driver.ended; empty(w); assert.equal(await openings(w, 700, 2), null); assert(last(w).unseen?.ms > 0, 'the time is not on record'); back(w); await until(() => !last(w).unseen); await wait(300); assert.deepEqual([w.ticket(K).state, active(w), last(w).job], ['running', K, job]); await drafted(w, job); await w.close();
  });
  await check('oldlost', 'a run whose session was given up, Test Lab started again and nothing listed: its ticket is run at the first press; one that wrote since is not taken for ended', async () => {
    for (const wrote of [false, true]) {
      const w = await open({ timing: { goneMs: 6000 } }); const job = await begin(w); assert((await w.real.stop(job)).ok); await until(() => last(w).lost); w.pipe.close(); fs.rmSync(path.join(w.kit.conf, 'jobs', job), { recursive: true, force: true }); delete w.kit.driver.ended;
      if (wrote) { const { size } = w.kit.driver; const { sessionId } = last(w); w.kit.driver.size = (x) => (size(x) ?? 0) + (x.sessionId === sessionId ? 500 : 0); } w.restart();
      w.pipe.requeue(w.pid, K); const r = await w.run(K); assert.equal(r.ok, !wrote, JSON.stringify(r)); await w.close();
    }
  });
  await check('longlost', 'the same for one that was given up only after the whole wait, at the times the app has: its next press and its Continue start at once, and one that wrote since is waited for', async () => {
    for (const how of ['run', 'continue', 'wrote']) {
      const w = await open({ timing: { pollMs: 500, goneMs: 6000, goneEveryMs: 50 } }); const job = await begin(w); w.kit.driver.says = () => null; delete w.kit.driver.ended; w.reopen(); await wait(700); empty(w); /* (nothing tells how it ended) */ const t = Date.now(); assert((await w.real.stop(job)).ok);
      await until(() => last(w).lost, 20000); assert(Date.now() - t > 4000, 'it was given up without the wait'); w.pipe.close(); w.kit.driver.stop = async () => ({ ok: false, error: 'claude stopped with code 1' }); // (it does not know that session any more)
      if (how === 'wrote') { const { size } = w.kit.driver; const { sessionId } = last(w); w.kit.driver.size = (x) => (size(x) ?? 0) + (x.sessionId === sessionId ? 500 : 0); } w.restart();
      if (how !== 'continue') w.pipe.requeue(w.pid, K); const r = await w.run(K, how === 'continue' ? { resume: true } : {}); assert.equal(r.ok, how !== 'wrote', `${how}: ${JSON.stringify(r)}`); assert(!last(w).unseen, 'the wait of the run before is still on record'); await w.close();
    }
  });
  await check('others', 'left out while the others are listed: found again as well', async () => {
    const w = await open(); const job = await begin(w); w.kit.driver.list = async () => [...(await w.real.list()).filter((x) => x.id !== job), { id: 'abcdef01', state: 'working', sessionId: 'x' }]; await until(() => w.ticket(K).state === 'failed'); back(w); await until(() => w.ticket(K).state === 'running'); await drafted(w, job); await w.close();
  });
  await check('beside', 'another run has its place by then: it waits for that one, says so, and no further run starts before it', async () => {
    const w = await open(); const job = await begin(w); assert(w.pipe.runAfter(w.pid, NEXT).ok); assert(w.pipe.runAfter(w.pid, THIRD).ok); await lose(w); await until(() => w.ticket(NEXT).state === 'running'); back(w); const other = await at(w, NEXT); await until(() => /works after all/.test(w.ticket(K).error)); assert.equal(active(w), NEXT); assert(w.ticket(K).comesBack && !w.ticket(NEXT).comesBack); assert.equal(require('../renderer/ticket-list.js').groupOf(w.ticket(K)), 'queued', 'it stands under the ones that did not finish'); assert(/works after all/.test(w.pipe.sessions(w.pid).find((x) => x.key === K).why));
    cue(w, other, [{ verdict: true }]); await until(() => w.ticket(NEXT).state === 'awaiting-approval'); await until(() => active(w)); assert.equal(active(w), K, 'another one started first'); assert.equal(w.ticket(THIRD).state, 'queued'); await drafted(w, job); await until(() => active(w) === THIRD); await w.close();
  });
  await check('verdict', 'its verdict is written while nobody follows it: taken up, also after a restart', async () => {
    for (const restart of [false, true]) {
      const w = await open(); const job = await begin(w); await lose(w); if (restart) w.pipe.close(); cue(w, job, [{ verdict: true }]); await until(async () => { await w.real.list(); return w.kit.state(job).state === 'done'; }); if (restart) w.reopen();
      const t = await until(() => w.ticket(K).state === 'awaiting-approval' && w.ticket(K)).catch(() => { throw new Error(`restart ${restart}: ${w.ticket(K).state}, ${w.ticket(K).error}`); }); assert(t.draft && t.runs.length === 1); await w.close();
    }
  });
  await check('retry', 'a start of its ticket that comes to nothing meanwhile (Continue, Run again, "Continue after", a request) does not end the search: it is found again', async () => {
    for (const how of ['continue', 'continue twice', 'continue, restart', 'run again', 'after', 'request']) {
      const w = await open(); const job = await begin(w); const id = last(w).id; if (how === 'after') { assert(w.pipe.runAfter(w.pid, NEXT).ok); } await lose(w); const flag = path.join(w.kit.home, 'fail-start'); const none = async () => { await until(() => w.ticket(K).state === 'failed' && w.ticket(K).notStarted && !active(w)).catch(() => { throw new Error(`${how}: no failed start: ${w.ticket(K).state}, ${w.ticket(K).error}`); }); assert(up(w, job), `${how}: it was stopped`); };
      if (how.startsWith('continue')) { for (let i = 0; i < (how === 'continue twice' ? 2 : 1); i += 1) { const r = await w.run(K, { resume: true }); assert(!r.ok && /a copy/.test(r.error), `${how}: ${JSON.stringify(r)}`); await none(); } if (how.endsWith('restart')) { w.reopen(); await wait(200); } }
      else if (how === 'run again') { fs.writeFileSync(flag, 'no session today'); assert(!(await w.run(K)).ok); await none(); }
      else if (how === 'after') { const other = await at(w, NEXT).catch(() => null) ?? last(w, NEXT).job; assert(w.pipe.runAfter(w.pid, K).ok); await until(() => w.kit.state(other)?.tester.step === 'hand'); await until(() => last(w, NEXT).sessionId || true); back(w); w.kit.driver.list = async () => (await w.real.list()).filter((x) => x.id !== job); fs.writeFileSync(flag, 'no session today'); cue(w, other, [{ verdict: true }]); await until(() => w.ticket(NEXT).state === 'awaiting-approval'); await none(); }
      else { fs.writeFileSync(flag, 'no session today'); const r = await w.pipe.request(w.pid, K, { action: 'rerun' }); assert(!/^No such|refused/.test(r.error ?? ''), JSON.stringify(r)); await none(); }
      fs.rmSync(flag, { force: true }); back(w); await until(() => w.ticket(K).state === 'running').catch(() => { throw new Error(`${how}: not found again: ${w.ticket(K).state}, ${w.ticket(K).error}, up ${up(w, job)}`); }); assert.deepEqual([last(w).id, last(w).job, w.ticket(K).notStarted ?? null, up(w, job)], [id, job, null, true], how);
      const d = await drafted(w, job); assert(/taken for ended/.test((d.changed ?? []).join(' ')), how); await w.close();
    }
  });
  await check('works', 'left out while the others are listed, and its own file says that it works: in doubt for as long as with an empty list; without a file two lists count', async () => {
    const beside = (w, job) => { w.kit.driver.list = async () => [...(await w.real.list()).filter((x) => x.id !== job), { id: 'abcdef01', state: 'working', sessionId: 'x' }]; };
    const w = await open({ timing: { goneMs: 60e3 } }); const job = await begin(w); assert(w.pipe.runAfter(w.pid, NEXT).ok); beside(w, job); await wait(700); assert.deepEqual([w.ticket(K).state, active(w), w.ticket(NEXT).state, w.kit.starts().length], ['running', K, 'queued', 1]); w.kit.driver.says = () => null; w.reopen(); await until(() => w.ticket(K).state === 'failed'); await w.close(); // (the pipeline takes the driver as it is when it is made)
    const { jobSays } = require('../src/product/sessions.js'); const h = path.join(T, 'says'); delete process.env.CLAUDE_CONFIG_DIR; for (const [state, is] of [['working', 'works'], ['blocked', 'works'], ['idle', 'works'], ['done', 'over'], ['failed', 'stopped'], ['stopped', 'stopped'], ['', null]]) { const d = path.join(h, '.claude', 'jobs', 'abcdef02'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'state.json'), JSON.stringify({ state })); assert.equal(jobSays('abcdef02', h), is, state); } assert.equal(jobSays('abcdef03', h), null);
  });
  await check('cut', 'a run that was cut off and waits for its next try has its place before the others, and they say so', async () => {
    const w = await open(); const job = await begin(w); await w.pipe.stop(w.pid); await until(() => !active(w) && !up(w, job)); await begin(w, NEXT); assert(w.pipe.runAfter(w.pid, THIRD).ok); assert.equal(w.ticket(THIRD).place, 1); assert(!w.ticket(THIRD).behind); w.pipe.close();
    const f = path.join(w.kit.data, 'projects', w.pid, 'state.json'); const j = JSON.parse(fs.readFileSync(f, 'utf8')); const at_ = new Date().toISOString(); Object.assign(j.tickets[K], { state: 'queued', error: null, asked: true, queuedAt: at_, deferred: { cause: 'network', reason: 'The run lost its connection to Claude.', cut: 'The run lost its connection to Claude.', resume: true, at: at_, since: at_, until: new Date(Date.now() + 3600e3).toISOString() } }); fs.writeFileSync(f, JSON.stringify(j)); w.reopen();
    assert.deepEqual([w.ticket(K).place, w.ticket(THIRD).place, w.ticket(THIRD).behind, w.ticket(K).behind ?? null], [1, 2, [K], null]); await w.close();
  });
  await check('restart', 'taken for ended, Test Lab closed and opened, and listed again', async () => { const w = await open(); const job = await begin(w); await lose(w); w.reopen(); await wait(200); assert.equal(w.ticket(K).state, 'failed'); back(w); await until(() => w.ticket(K).state === 'running'); await drafted(w, job); await w.close(); });
  await check('without', 'its ticket went on without it: it is stopped when it shows up, and never works beside the new run', async () => {
    const w = await open(); const job = await begin(w); await lose(w); const r = await w.run(K); assert(r.ok, r.error); const two = await at(w).catch(() => null); back(w); await until(() => !up(w, job)); const now = await at(w); assert.notEqual(now, job); assert(two === null || two === now); assert.equal(active(w), K); assert(up(w, now)); await until(() => !w.ticket(K).runs[0].lost && !w.ticket(K).runs[0].leaving); await w.close();
  });
  await check('refused', 'a stop that is refused while nothing is listed is no end: it is tried again', async () => {
    const w = await open({ timing: { goneMs: 5000 } }); const job = await begin(w); empty(w); w.kit.driver.stop = async () => ({ ok: false, error: 'Error: could not stop it' }); const r = await w.pipe.stop(w.pid); assert(!r.ok && /does not say which sessions run/.test(r.error), JSON.stringify(r)); assert.notEqual(w.ticket(K).state, 'stopped'); assert(!(await w.run(NEXT)).ok, 'the next run started beside it');
    back(w); w.kit.driver.stop = w.real.stop; await until(() => w.ticket(K).state === 'stopped'); assert(!up(w, job)); await w.close();
  });
  await check('finished', 'its verdict is read and it ended by itself: the next run does not wait for it', async () => {
    const w = await open({ timing: { goneMs: 60e3 } }); delete w.kit.driver.ended; const job = await begin(w); cue(w, job, [{ verdict: true }]); await until(async () => { await w.real.list(); return w.kit.state(job).state === 'done'; }); empty(w); w.kit.driver.stop = async () => ({ ok: false, error: 'No such session' }); await until(() => w.ticket(K).state === 'awaiting-approval'); await wait(200); assert.equal(w.pipe.status(w.pid).heldBy ?? null, null); back(w); w.kit.driver.stop = w.real.stop; const r = await w.run(NEXT); assert(r.ok, r.error); await until(() => !up(w, job)); await w.close();
  });
  await check('left', 'told to stop when Test Lab closed, and the first list after that is empty: it is still looked for', async () => {
    const w = await open(); const job = await begin(w); cue(w, job, [{ verdict: true }]); w.kit.driver.stop = () => new Promise(() => {}); await until(() => w.ticket(K).state === 'awaiting-approval'); assert(last(w).leaving); w.pipe.close(); w.kit.driver.stop = w.real.stop; empty(w, 2); w.reopen(); await until(() => !up(w, job)).catch(() => { throw new Error('it is forgotten, and works on'); }); await until(() => !last(w).leaving); await w.close();
  });
  await check('asleep', 'a computer that slept between two lists has not waited for it', async () => {
    const { createSight } = require('../src/product/sessions.js'); const real = Date.now; let t = real(); Date.now = () => t; try { const s = createSight({ everyMs: 500, goneMs: 60e3 }); assert.equal(s.ask([{ id: 'a', state: 'working' }], 'a'), 'here'); assert.equal(s.ask([], 'a'), 'doubt'); t += 8 * 3600e3; assert.equal(s.ask([], 'a'), 'doubt'); for (let i = 0; i < 3; i += 1) t += 20e3, s.ask([], 'a'); assert.equal(s.ask([], 'a'), 'gone');
      const b = createSight({ everyMs: 500, goneMs: 60e3 }); b.ask([{ id: 'z' }], 'a'); t -= 3600e3; b.ask([{ id: 'z' }], 'a'); t += 500; assert.equal(b.ask([{ id: 'z' }], 'a'), 'gone', 'the clock was put back, and it is waited for until it has caught up');
      const g = createSight({ everyMs: 500, goneMs: 60e3 }); for (let i = 0; i < 30; i += 1) { t += 5e3; assert.equal(g.ask([], 'a', { size: i }), 'doubt', 'it writes on, and is taken for ended'); } assert.equal(g.ask(null, 'a'), 'doubt'); assert.equal(g.ask([], 'a', { ended: true }), 'gone'); } finally { Date.now = real; }
  });
  await check('coordinator', 'the coordinator is not taken for ended by an empty list either', async () => {
    const loop = require('../src/loop.js'); const kit = require('./session-kit.js').sessionKit(T, 'co'); const j = path.join(kit.conf, 'jobs', 'c0c0c0c0'); fs.mkdirSync(j, { recursive: true }); fs.writeFileSync(path.join(j, 'state.json'), JSON.stringify({ sessionId: 'co', cwd: T, name: 'QA Loop', state: 'working' })); const flag = (n, on) => (on ? fs.writeFileSync(path.join(kit.home, n), '') : fs.rmSync(path.join(kit.home, n), { force: true }));
    const stop = () => loop.control({ action: 'stop', claudeBin: kit.bin, job: 'c0c0c0c0', coordinator: { name: 'QA Loop' } }); assert.equal(loop.seen(await loop.listSessions(kit.bin), 'c0c0c0c0'), 'here'); flag('empty-list', true); flag('fail-stop', true); assert.equal(loop.seen(await loop.listSessions(kit.bin), 'c0c0c0c0'), 'doubt'); let r = await stop(); assert(!r.ok && r.still && /does not say which sessions run/.test(r.error), JSON.stringify(r));
    flag('fail-stop', false); r = await stop(); assert(r.ok, r.error); flag('empty-list', false); assert.equal(loop.seen([], 'c0c0c0c0'), 'gone', 'stopped, and still waited for'); assert.equal(loop.seen([], 'dddddddd'), 'gone', 'one that was never there');
  });
  console.log(failed.length ? `lost-session: ${failed.length} failed: ${failed.join(', ')}` : 'lost-session: all checks passed'); process.exit(failed.length ? 1 : 0);
})().catch((err) => { console.error('FAILED', err); process.exit(1); });
