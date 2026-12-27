const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path');
// The project file as somebody wrote it by hand: a stage whose id does not fit, one without a status, a ninth one, values this
// Test Lab does not know. Each stage is tested as itself, one that cannot be asked holds up no other, and nothing is lost from
// the file. Fictional data only, stand-ins for Claude Code and Jira. Run: node tests/stage-file.test.js [name]
const temp = require('./temp.js'); const T = fs.realpathSync.native(process.env.T || temp('t'));
let jira = null; const { world, until } = require('./world.js')(T, () => jira); const P = require('../src/product/projects.js');
const { engineDriver, quick } = require('./scripted-engine.js'); const { createJiraClient } = require('../src/product/jira.js'); const { sessionsBody } = require('../src/coordinator.js');
const KEY = 'SHOP-102'; const OTHER = 'SHOP-101'; const at = (key, s) => { jira.issues[key].fields.status.name = s; }; const now_ = (key = KEY) => jira.issues[key].fields.status.name;
const only = process.argv[2]; const bad = []; const check = async (name, fn) => { if (only && !name.startsWith(only)) return; jira?.close(); jira = await require('./jira-stub.js')(); for (const k of ['SHOP-101', 'SHOP-104', 'SHOP-107']) at(k, 'To Do'); at(KEY, 'To Do'); try { await fn(); console.log(`ok   ${name}`); } catch (err) { bad.push(name); console.log(`FAILED ${name}: ${err.stack}`); } };
const stage = (over) => ({ name: 'Before merge', purpose: 'pre-merge', statuses: ['In Review'], types: [], jql: '', onPass: 'Ready for QA', onFail: 'Rework', here: true, posts: { comment: true, defects: true, move: true, pr: false }, ...over });
const PASS = { verdict: 'pass', summary: 'Works as described.', comment: '✓ Passed: works as described.', bugs: [], attachments: [], build: 'build 4242424 (abc1234)' };
// a project whose file is then written by hand. edit(p): what the hand does to it
function lab(name, edit = () => {}, over = {}, pipeline = {}) {
  const prompts = []; const engine = { start({ prompt, onTurnEnd }) { const out = /verdict file at:?\s*(\S+verdict\.json)/i.exec(prompt)[1]; prompts.push(prompt); fs.writeFileSync(out, JSON.stringify(PASS)); return { done: onTurnEnd({ ok: true, subtype: 'success', cost: 0, text: '' }).then(() => ({ ok: true })), send() {}, answer() {}, pending: () => [], finish() {}, async stop() {} }; } };
  const w = world(name, { agent: { autonomy: 'autonomous' }, ...over }, { pipeline: { sessions: engineDriver(engine), timing: quick, ...pipeline } }); const file = path.join(w.kit.data, 'projects.json');
  w.prompts = prompts; w.file = () => JSON.parse(fs.readFileSync(file, 'utf8')).projects.find((p) => p.id === w.pid); w.copy = () => { const f = fs.readdirSync(w.kit.data).find((x) => /^projects\.json\..*(bak|copy)|^projects\.json\.bak|^\.?projects.*bak/.test(x)); assert(f, `no copy among ${fs.readdirSync(w.kit.data)}`); return JSON.parse(fs.readFileSync(path.join(w.kit.data, f), 'utf8')).projects.find((p) => p.id === w.pid); };
  w.hand = (fn) => { w.pipe.close(); const j = JSON.parse(fs.readFileSync(file, 'utf8')); fn(j.projects.find((p) => p.id === w.pid), j); fs.writeFileSync(file, JSON.stringify(j, null, 2)); w.restart(); }; w.hand(edit);
  w.edit = (key, fn) => { w.pipe.close(); const f = path.join(w.kit.data, 'projects', w.pid, 'state.json'); const j = JSON.parse(fs.readFileSync(f, 'utf8')); fn(j.tickets[key]); fs.writeFileSync(f, JSON.stringify(j)); w.reopen(); };
  w.poll = async () => { const r = await w.pipe.poll(w.pid); assert(r.ok, r.error); return w.pipe.status(w.pid); }; w.set = (x) => w.projects.save(P.patched(w.projects.get(w.pid), x)); // as Settings saves one part
  w.go = async (key = KEY) => { const r = await w.run(key); assert(r.ok, r.error); await w.settled(key); await until(() => w.ticket(key).state === 'awaiting-approval' && !w.ticket(key).draft.due); return w.ticket(key).draft; };
  w.post = async (key = KEY) => { let r = await w.pipe.post(w.pid, key, w.ticket(key).draft.sha); if (!r.ok && /Post it again if it may go\.$/.test(r.error)) r = await w.pipe.post(w.pid, key, w.ticket(key).draft.sha); return r; };
  return w;
}

(async () => {
  await check('1 a stage whose id does not fit is tested as itself and moves the ticket as it says, after more checks of Jira and a restart too (LAB-D272)', async () => {
    let n = 0; for (const id of ['pre-merge', undefined, '', 'main', 'P', 7, 'Pre', null]) {
      const what = `the id ${JSON.stringify(id)}`; at(KEY, 'In Review'); const w = lab(`a${n += 1}`, (p) => { const s = stage({ id }); if (id === undefined) delete s.id; p.stages = [s]; }); await w.poll(); const own = w.ticket(KEY).stage; assert.match(own, /^[a-z0-9]{2,12}$/, what); assert.notEqual(own, 'main');
      w.restart(); await w.poll(); assert.equal(w.ticket(KEY).stage, own, `${what}: another one at the next read`); assert.equal(w.ticket(KEY).stageName, 'Before merge');
      const d = await w.go(); assert.match(w.prompts.at(-1), /Stage: Before merge\./, what); assert.deepStrictEqual([d.stage, d.move], [own, 'Ready for QA'], what); const r = await w.post(); assert(r.ok, r.error); assert.equal(now_(), 'Ready for QA', what);
      assert(w.set({ agent: { budgetUsd: 30 } }).ok); assert.equal(w.file().stages[0].id, own, `${what}: kept at the next save`); assert.equal(w.projects.get(w.pid).stages[0].id, own); await w.close();
    }
  });
  await check('2 two stages with one id, or without one, are two stages, whatever their order; one that is made in the setup never takes the id of one that was removed', async () => {
    const two = (a, b) => [stage({ id: a, name: 'Before merge' }), stage({ id: b, name: 'Translations', statuses: ['Translated'] })];
    for (const [i, [a, b]] of [['pre', 'pre'], [undefined, undefined], ['pre-merge', 'pre-merge'], ['x y', 'pre']].entries()) {
      const w = lab(`b${i}`, (p) => { p.stages = two(a, b); }); const ids = () => Object.fromEntries(w.projects.get(w.pid).stages.map((s) => [s.name, s.id])); const was = ids(); assert.equal(new Set(Object.values(was)).size, 2, JSON.stringify(was)); assert.deepStrictEqual(ids(), was);
      if (a !== 'pre') { w.hand((p) => { p.stages.reverse(); }); assert.deepStrictEqual(ids(), was, 'the order says nothing'); } await w.close();
    }
    const w = lab('b9', (p) => { p.stages = [stage({ id: undefined, name: 'Twin' }), stage({ id: undefined, name: 'Twin', statuses: ['Translated'] })]; }); assert.equal(new Set(w.projects.get(w.pid).stages.map((s) => s.id)).size, 2);
    const p = w.projects.get(w.pid); const old = p.stages[0].id; assert(w.projects.save({ ...p, stages: [] }).ok); const r = w.projects.save({ ...w.projects.get(w.pid), stages: [stage({ name: 'Twin' })] }); assert(r.ok, r.problems?.join()); assert.notEqual(r.project.stages[0].id, old); assert.equal(w.projects.get(w.pid).stages[0].id, r.project.stages[0].id); await w.close();
  });
  await check('3 a ticket whose stage is not known starts nothing, posts nothing and moves nothing, and says so', async () => {
    at(KEY, 'In Review'); const w = lab('c1', (p) => { p.stages = [stage({ id: 'pre' })]; }); await w.poll(); await w.go(); const n = jira.writes.length; const lose = (key) => w.edit(key, (t) => { t.stage = 'zz9'; t.stageName = 'Sign-off'; if (t.draft) { t.draft.stage = 'zz9'; t.draft.stageName = 'Sign-off'; } });
    lose(KEY); let r = await w.post(); assert(!r.ok && /the stage "Sign-off" of this draft was removed/.test(r.error), JSON.stringify(r)); assert.equal(jira.writes.length, n); assert.equal(now_(), 'In Review');
    at(KEY, 'Somewhere'); const p0 = w.prompts.length; w.edit(KEY, (t) => { t.state = 'failed'; delete t.draft; }); r = await w.run(KEY); assert(!r.ok && /stage "Sign-off" of SHOP-102 was removed/.test(r.error), JSON.stringify(r)); assert.equal(w.prompts.length, p0); await w.close();
    // taken out while its start is under way: not started as the main test
    at(KEY, 'In Review'); let cut = () => {}; const v = lab('c2', (p) => { p.stages = [stage({ id: 'pre' })]; }, {}, { jiraFor: (p) => { const j = createJiraClient({ ...p.jira, token: 'stub-token', baseUrl: jira.url }); const { issue } = j; return Object.assign(j, { issue: async (...a) => { const i = await issue.apply(j, a); cut(); return i; } }); } });
    await v.poll(); cut = () => { cut = () => {}; assert(v.projects.save({ ...v.projects.get(v.pid), stages: [] }).ok); }; r = await v.run(KEY); assert(!r.ok && /stage "Before merge" of SHOP-102 is not in the project any more/.test(r.error), JSON.stringify(r)); assert.equal(v.prompts.length, 0); assert.equal(now_(), 'In Review'); await v.close();
  });
  await check('4 a stage without a status, or one Jira refuses, is named and holds up no other; Settings can be saved (LAB-D271)', async () => {
    for (const [i, [name, odd, why]] of [['no status', { statuses: [], jql: '' }, /has no status and no query/], ['a status that is gone', { statuses: ['Gone status'] }, /Jira refused .*Gone status/]].entries()) {
      at(KEY, 'In Review'); at(OTHER, 'Ready for QA'); const w = lab(`d${i}`, (p) => { p.stages = [stage({ id: 'odd1', name: 'Confirm fixes', ...odd }), stage({ id: 'pre' })]; }); let st = await w.poll(); assert.deepStrictEqual([w.ticket(OTHER)?.state, w.ticket(KEY)?.state, w.ticket(KEY)?.stage], ['queued', 'queued', 'pre'], name); assert.equal(st.lastError, null);
      assert.equal(st.stagesAside?.length, 1, name); assert.equal(st.stagesAside[0].name, 'Confirm fixes'); assert.match(st.stagesAside[0].why, why); assert.match(JSON.stringify(sessionsBody([{ name: 'Web shop', status: w.pipe.status(w.pid, { brief: true }) }]).projects[0]), /Confirm fixes/); w.restart(); assert.equal(w.pipe.status(w.pid).stagesAside.length, 1, 'known after a restart');
      const r = w.set({ agent: { budgetUsd: 30 } }); assert(r.ok, r.problems?.join()); assert.equal(w.file().agent.budgetUsd, 30); assert.equal(w.file().stages.length, 2);
      { const p = w.projects.get(w.pid); const x = w.projects.save({ ...p, stages: [...p.stages, stage({ id: 'new1', name: 'A new one', statuses: [] })] }); assert(!x.ok && /"A new one": choose the status/.test(x.problems.join()) && !/Confirm/.test(x.problems.join()), JSON.stringify(x)); }
      // a ticket of that stage from before that no other one brings is not taken for one that left
      at(KEY, 'Elsewhere'); w.edit(KEY, (t) => { t.stage = 'odd1'; t.stageName = 'Confirm fixes'; }); st = await w.poll(); assert.deepStrictEqual([w.ticket(KEY).state, w.ticket(KEY).stage, !!w.ticket(KEY).outside], ['queued', 'odd1', false], name); at(KEY, 'In Review');
      w.edit(KEY, (t) => { t.stage = 'pre'; t.stageName = 'Before merge'; }); const d = await w.go(); assert.match(w.prompts.at(-1), /Stage: Before merge\./); assert.equal(d.move, 'Ready for QA'); await w.close();
    }
    { // a status two stages share, one of them refused: the ticket may be the first one's, so the later one does not get it
      at(KEY, 'In Review'); const w = lab('d7', (p) => { p.stages = [stage({ id: 'odd1', name: 'Confirm fixes', statuses: ['In Review', 'Gone status'] }), stage({ id: 'pre' })]; }); await w.poll(); assert.equal(w.ticket(KEY), null); await w.close(); }
    // a query nobody can say anything of: what a later stage finds might be this one's, so new tickets of later ones wait; the main one goes on
    at(KEY, 'In Review'); at(OTHER, 'Ready for QA'); const w = lab('d8', (p) => { p.stages = [stage({ id: 'odd1', name: 'Confirm fixes', statuses: [], jql: 'project = SHOP AND status = "Gone status"' }), stage({ id: 'pre' })]; }); await w.poll(); assert.equal(w.ticket(OTHER).state, 'queued'); assert.equal(w.ticket(KEY), null); assert.match(w.pipe.status(w.pid).stagesAside[0].why, /tickets of the stages after it/); await w.close();
    // none could be asked: that is a failed check, not an empty list
    const v = lab('d9', (p) => { p.workflow.trigger = ['Gone status']; p.stages = [stage({ id: 'odd1', name: 'Confirm fixes', statuses: [] })]; }); const r = await v.pipe.poll(v.pid); assert(!r.ok && /"Test".*Gone status/.test(r.error), JSON.stringify(r)); assert.match(v.pipe.status(v.pid).lastError, /Gone status/); await v.close();
  });
  await check('5 nine stages are all asked and kept, and what this version does not take stays in the file and its copy (LAB-D273, LAB-D307)', async () => {
    const nine = Array.from({ length: 9 }, (_, i) => stage({ id: `st${i}`, name: `Stage no ${i}`, statuses: [i === 8 ? 'Sign-off' : `Status ${i}`] })); at(KEY, 'Sign-off');
    const HAND = { environments: [{ name: 'staging', url: 'https://staging.shop.example.test' }, { name: 'preview', url: 'ask Tess' }], filters: [{ name: 'Mine', jql: '' }], properties: [{ name: '', value: 'x-1' }], accounts: [{ label: 'Admin', username: 'admin@example.test', env: 'ADMIN' }, { label: 'Guest', username: '' }], later: { kept: true } };
    const w = lab('e1', (p, all) => { p.stages = nine; Object.assign(p, HAND); p.agent.model = 'claude-next-9'; all.projects.push({ ...structuredClone(p), id: 'second1', name: 'Second shop' }); all.note = 'by hand'; }); const whole = () => { const f = path.join(w.kit.data, 'projects.json'); return JSON.parse(fs.readFileSync(f, 'utf8')); }; const was = whole();
    const plain = (v) => (v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '').sort()) : v); const same = (x0, y0, how) => { const [x, y] = [x0, y0].map((o) => ({ ...o, ...Object.fromEntries(Object.keys(HAND).map((k) => [k, [].concat(o[k]).map(plain)])) })); for (const k of Object.keys(HAND)) assert.deepStrictEqual([...[].concat(x[k])].sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1).map((v) => JSON.stringify(v)), [...[].concat(y[k])].sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1).map((v) => JSON.stringify(v)), `${how}: ${k}`); assert.equal(x.stages.length, 9, how); };
    // choosing a project writes which one, and nothing else; Settings still names the model it does not know
    w.projects.setActive('second1'); assert.deepStrictEqual(whole(), { ...was, active: 'second1' }); assert.deepStrictEqual(w.copy(), was.projects[0]); w.restart(); w.projects.setActive(w.pid); assert.equal(w.projects.get(w.pid).defaulted?.model, 'claude-next-9'); assert.equal(w.file().agent.model, 'claude-next-9');
    // a switch changes the switch; the other project stays as it stood
    assert(w.projects.setPermissions(w.pid, { comment: true }).ok); { const { workflow, ...p } = w.file(); const { workflow: o, ...q } = was.projects[0]; assert.deepStrictEqual(p, q); assert.equal(workflow.permissions.comment, true); assert.deepStrictEqual({ ...workflow, permissions: 0 }, { ...o, permissions: 0 }); } assert.deepStrictEqual(whole().projects[1], was.projects[1]);
    await w.poll(); assert.equal(w.ticket(KEY)?.stageName, 'Stage no 8'); const r = w.set({ agent: { budgetUsd: 30 } }); assert(r.ok, r.problems?.join()); assert.equal(w.file().agent.budgetUsd, 30);
    same(w.file(), was.projects[0], 'a setting saved'); same(w.copy(), was.projects[0], 'its copy'); assert.deepStrictEqual(whole().projects[1], was.projects[1], 'the other project'); assert(!w.projects.get(w.pid).environments.some((e) => e.name === 'preview'), 'and it is not taken for an environment'); for (let i = 0; i < 2; i += 1) assert(w.set({ agent: { budgetUsd: 31 + i } }).ok); same(w.file(), was.projects[0], 'saved again: once');
    w.projects.remove(w.pid); assert.deepStrictEqual(whole().projects, [was.projects[1]]); await w.close();
    // projects without an id of their own keep the one they are known by when another is removed
    const v = lab('e2', (p, all) => { all.projects.unshift({ ...structuredClone(p), name: 'A' }, { ...structuredClone(p), name: 'B' }); delete all.projects[0].id; delete all.projects[1].id; }); const id = v.projects.all().projects.find((p) => p.name === 'B').id; v.projects.remove(v.projects.all().projects.find((p) => p.name === 'A').id); assert.deepStrictEqual(v.projects.all().projects.map((p) => p.name), ['B', 'Web shop']); assert.equal(v.projects.all().projects.find((p) => p.name === 'B').id, id); await v.close();
  });
  await check('6 a run before the merge names the place it is told to test at, and its stage, from the queue to the post (LAB-D275)', async () => {
    const url = 'https://pr-{number}.preview.example.test'; for (const [where, env, place, own = 'staging'] of [['preview', /^the preview of its pull request$/, /^https:\/\/pr-(\{number\}|\d+)\.preview\.example\.test$/], ['local', /^this computer$/, null], ['none', /^where you say \(the run asks\)$/, null, '']]) {
      at(KEY, 'In Review'); const w = lab(`f${where}`, (p) => { p.stages = [stage({ id: 'pre', environment: own })]; p.practices.preMerge = { where, previewUrl: where === 'preview' ? url : '', codeRepos: [], start: '' }; }); await w.poll();
      const says = (t0, how) => { const t = ['awaiting-approval', 'posted'].includes(t0.state) ? { target: t0.tested } : t0; assert.match(t.target.env, place === null && where === 'none' && t0.tested && ['awaiting-approval', 'posted'].includes(t0.state) ? /^where you said during the run$/ : env, `${where}, ${how}: ${JSON.stringify(t.target)}`); if (place) assert.match(t.target.at ?? '', place, how); else assert(!t.target.at, `${how}: ${t.target.at}`); assert(!/staging/.test(JSON.stringify(t.target)), how); assert(!t.target.envOpen); };
      says(w.ticket(KEY), 'queued'); await w.go(); says(w.ticket(KEY), 'its draft'); w.restart(); says(w.ticket(KEY), 'after a restart'); assert(w.ticket(KEY).runs.at(-1).envs, 'the environments it was given stay on its record'); const r = await w.post(); assert(r.ok, r.error); says(w.ticket(KEY), 'posted'); await w.close();
    }
  });
  await check('7 a planning run is never said to have tested anything, also after its stage was taken out (LAB-D313)', async () => {
    at(KEY, 'In Review'); const w = lab('g1', (p) => { p.stages = [stage({ id: 'plan1', name: 'Plan the test', purpose: 'prepare', onPass: null, onFail: null, posts: { comment: false, defects: false, move: false, pr: false } })]; }); await w.poll(); assert.equal(w.ticket(KEY).target.plans, true); await w.go(); assert.equal(w.ticket(KEY).tested.plans, true); const r = await w.post(); assert(r.ok, r.error); assert.equal(w.ticket(KEY).tested.plans, true, 'marked done');
    w.hand((p) => { p.stages = []; }); assert.equal(w.ticket(KEY).tested.plans, true, 'its stage was taken out'); at(OTHER, 'Ready for QA'); await w.poll(); await w.go(OTHER); assert(!w.ticket(OTHER).tested.plans); await w.close();
  });
  await check('8 a draft an earlier version recorded for the first stage, because the id of its own did not fit: it is asked which stage it counts for, and nothing goes out before (LAB-D272)', async () => {
    const asMain = (t) => { const r = t.runs.at(-1); delete r.envs; r.stage = 'main'; t.stage = 's117ca'; Object.assign(t.draft, { stage: 'main', stageName: 'Test', move: 'Tested' }); }; // (as main at fcaf339 wrote it)
    for (const [n, id, to] of [['h1', 'pre-merge', 'Ready for QA'], ['h2', 'pre-merge', 'Tested'], ['h3', 'pre1', 'Tested']]) {
      at(KEY, 'In Review'); const w = lab(n, (p) => { p.stages = [stage({ id })]; }); await w.poll(); const own = w.ticket(KEY).stage; await w.go(); w.edit(KEY, asMain); if (n === 'h3') w.edit(KEY, (t) => { t.stage = 'main'; }); // (h3: every id fits, so "Test" is no mistake)
      assert(w.pipe.editDraft(w.pid, KEY, `${w.ticket(KEY).draft.text} Read again.`).ok);
      if (n === 'h3') assert.equal(w.ticket(KEY).stageUnsure, undefined); else {
        for (const when of ['at once', 'after a check of Jira', 'after a save']) { if (/Jira/.test(when)) await w.poll(); if (/save/.test(when)) assert(w.set({ agent: { budgetUsd: 31 } }).ok); assert.equal(w.ticket(KEY).stageUnsure, 'Test', when); const k = jira.writes.length; const r = await w.post(); assert(!r.ok && /earlier version of Test Lab.*Choose the stage/.test(r.error), `${when}: ${JSON.stringify(r)}`); assert.equal(jira.writes.length, k); }
        const r = w.pipe.setDraftStage(w.pid, KEY, to === 'Tested' ? 'main' : own); assert(r.ok, r.error); assert.equal(w.ticket(KEY).stageUnsure, undefined); assert.equal(w.ticket(KEY).draft.move, to); w.restart(); assert.equal(w.ticket(KEY).stageUnsure, undefined, 'asked again');
      }
      const r = await w.post(); assert(r.ok, r.error); assert.equal(now_(), to); await w.close();
    }
  });
  await check('9 the same after such a draft was posted and Jira refused its move: Retry sends the rest, and the move once the stage is chosen', async () => {
    const again = async (w) => { let r = await w.pipe.retryPost(w.pid, KEY); if (!r.ok && /Retry again if it may go/.test(r.error)) r = await w.pipe.retryPost(w.pid, KEY); return r; };
    for (const [n, to] of [['i1', 'Ready for QA'], ['i2', 'Tested'], ['i3', null]]) {
      at(KEY, 'In Review'); const w = lab(n, (p) => { p.stages = [stage({ id: 'pre-merge' }), stage({ id: 'look1', name: 'Only a look', statuses: ['Translated'], posts: { comment: true, defects: true, move: false, pr: false }, onPass: null, onFail: null })]; }); await w.poll(); const own = w.ticket(KEY).stage; await w.go(); jira.fails.transition = 1; assert((await w.post()).ok); assert.equal(now_(), 'In Review');
      w.edit(KEY, (t) => { const r = t.runs.at(-1); delete r.envs; r.stage = 'main'; Object.assign(t.draft, { stage: 'main', stageName: 'Test' }); t.posted.writes.find((x) => x.kind === 'move').to = 'Tested'; }); const move = () => w.ticket(KEY).posted.writes.find((x) => x.kind === 'move');
      assert.equal(w.ticket(KEY).stageUnsure, 'Test'); let q = await w.pipe.retryPost(w.pid, KEY); assert(!q.ok && /Choose the stage it counts for/.test(q.error), JSON.stringify(q)); assert.equal(now_(), 'In Review', 'the old move was sent'); assert(move().retry);
      if (n === 'i1') { w.edit(KEY, (t) => { const c = t.posted.writes.find((x) => x.kind === 'comment'); Object.assign(c, { ok: false, retry: true, error: 'Jira is busy.', text: t.draft.text ?? t.draft.kept?.text ?? 'Works.' }); delete c.url; }); const k = jira.writes.length; q = await again(w); assert.deepStrictEqual(jira.writes.slice(k).map((x) => x.kind), ['comment'], JSON.stringify(q)); assert.match(move().error, /Choose the stage it counts for/); assert.equal(now_(), 'In Review'); }
      const r = w.pipe.setDraftStage(w.pid, KEY, to === 'Tested' ? 'main' : to ? own : 'look1'); assert(r.ok, r.error); assert.equal(w.ticket(KEY).stageUnsure, undefined); assert.equal(now_(), 'In Review', 'choosing sends nothing');
      if (to) { const x = await again(w); assert(x.ok, JSON.stringify(x)); assert.equal(now_(), to); assert(move().ok); } else { assert(!move().retry && /does not move it/.test(move().error), JSON.stringify(move())); assert(!(await w.pipe.retryPost(w.pid, KEY)).ok); assert.equal(now_(), 'In Review'); } await w.close();
    }
  });
  await check('10 a paused run before the merge is not continued when its stage tests at another place now: another preview address, or this computer', async () => {
    const url = 'https://pr-{number}.preview.example.test'; const set = (w, x) => { const p = w.projects.get(w.pid); const r = w.projects.save({ ...p, practices: { ...p.practices, preMerge: { ...p.practices.preMerge, ...x } } }); assert(r.ok, r.problems?.join()); };
    for (const [n, x, why] of [['j1', {}, null], ['j2', { previewUrl: 'https://{number}.new.example.test' }, /started on the preview https:\/\/pr-42\.preview\.example\.test, and this stage now tests on the preview https:\/\/\{number\}\.new\.example\.test/], ['j3', { where: 'local', codeRepos: [T], start: 'npm start' }, /and this stage now tests on this computer/]]) {
      at(KEY, 'In Review'); const w = lab(n, (p) => { p.stages = [stage({ id: 'pre' })]; p.practices.preMerge = { where: 'preview', previewUrl: url, codeRepos: [], start: '' }; }); await w.poll(); await w.go(); w.edit(KEY, (t) => { t.state = 'paused'; t.draft = null; delete t.runs.at(-1).verdict; }); set(w, x);
      const t = w.ticket(KEY); const k = w.prompts.length; const r = await w.pipe.resume(w.pid, KEY); if (why) { assert(!r.ok && why.test(r.error), `${n}: ${JSON.stringify(r)}`); assert.match(t.envMoved ?? '', why, n); assert.equal(w.prompts.length, k); } else { assert.equal(t.envMoved ?? null, null); assert(!/cannot be continued/.test(r.error ?? ''), r.error); } await w.close();
    }
  });
  await check('11 the preview address has the name of the branch in it, or beside it when it cannot stand in an address', async () => {
    const { runTarget } = require('../src/product/pipeline.js'); const st = stage({ id: 'pre' }); const p = { environments: [], practices: { preMerge: { where: 'preview', previewUrl: 'https://{branch}.shop.example.test/{number}' } } }; const of = (branch, prs = [{ url: 'https://github.com/example-shop/web/pull/42', branch }]) => runTarget(p, { prs }, st).at;
    assert.equal(of('shop-101-fee'), 'https://shop-101-fee.shop.example.test/42'); assert.equal(of('feature/fee'), 'https://{branch}.shop.example.test/42 ({branch}: feature/fee)'); assert.equal(of(null), 'https://{branch}.shop.example.test/42'); assert.equal(of(null, []), 'https://{branch}.shop.example.test/{number}');
    at(KEY, 'In Review'); const w = lab('k1', (p1) => { p1.stages = [st]; p1.practices.preMerge = { where: 'preview', previewUrl: 'https://{branch}.shop.example.test', codeRepos: [], start: '' }; }); await w.poll(); await w.go(); assert.match(w.ticket(KEY).tested.at, /feature\/discounts/, JSON.stringify(w.ticket(KEY).tested)); await w.close();
  });
  await check('12 two stages with one id, turned round in the file while a draft waits: the draft stays with its own', async () => {
    at(KEY, 'In Review'); const two = [stage({ id: 'twin1' }), stage({ id: 'twin1', name: 'After merge', statuses: ['Translated'], onPass: 'Rework' })]; const w = lab('l1', (p) => { p.stages = two; }); await w.poll(); const d = await w.go(); assert.equal(d.stageName, 'Before merge'); w.hand((p) => { p.stages = [...two].reverse(); }); await w.poll(); const t = w.ticket(KEY); assert.deepStrictEqual([t.state, t.stageName, t.draft.move, t.stageGone], ['awaiting-approval', 'Before merge', 'Ready for QA', undefined]); const r = await w.post(); assert(r.ok, r.error); assert.equal(now_(), 'Ready for QA'); assert.equal(w.ticket(KEY).stageName, 'Before merge'); await w.close();
  });
  jira?.close(); if (bad.length) { console.log(`FAILED: ${bad.length} stage file checks`); process.exit(1); } console.log('all stage file checks passed'); process.exit(0);
})();
