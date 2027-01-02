// What a setup keeps when another Jira project or sign-in is chosen, and what the Loop page can read. Fictional data only.
const assert = require('node:assert/strict');
const ok = (what) => console.log('ok  ', what);

// ---- which Jira project the setup's rules belong to (renderer/setup-project.js) ----
{
  const { followProject, leftBehind, atHome, projectAt, askedAt } = require('../renderer/setup-project.js');
  const b = { jira: { site: 'shop.atlassian.net', email: 'qa@example.test' }, projectKey: 'SHOP', wf: { trigger: ['Ready for QA'], types: ['Story'], onPass: 'Tested', onFail: '', assignedTo: 'field:customfield_1', jql: 'project = SHOP', pollMinutes: 5 }, customJql: true, stages: [{ name: 'Smoke', statuses: ['In Review'] }], filters: [{ name: 'a', jql: 'project = "SHOP"' }, { name: 'b', jql: 'project = WORKSHOP' }], practices: { defects: { mode: 'subtask', issueType: 'Rework', linkType: 'Relates', labels: ['qa'] }, moves: { never: ['Done'] } }, unNever: ['Done'], bugTypeOf: { bug: 'Bug' }, propose: { wf: false, practices: false } };
  b.rulesOf = projectAt(b); b.start = { rulesOf: b.rulesOf }; const was = JSON.stringify([b.wf, b.stages, b.filters, b.practices, b.customJql, b.unNever, b.bugTypeOf]);
  assert.equal(followProject(b), false, 'the same project'); b.jira.email = 'other@example.test'; assert.equal(followProject(b), false, 'another sign-in for the same project keeps its rules'); assert.notEqual(askedAt(b), askedAt({ ...b, jira: { ...b.jira, email: 'qa@example.test' } }), 'but an answer of Jira is for one sign-in');
  b.projectKey = 'OPS'; assert.equal(followProject(b), true);
  assert.deepEqual([b.wf.trigger, b.wf.types, b.wf.onPass, b.wf.assignedTo, b.wf.jql, b.customJql, b.stages, b.practices.moves.never, b.practices.defects.issueType, b.unNever, b.bugTypeOf], [[], [], '', 'anyone', '', false, [], [], '', [], {}], 'nothing of SHOP is left for OPS');
  assert.deepEqual([b.wf.pollMinutes, b.practices.defects.labels, b.filters.map((f) => f.name)], [5, ['qa'], ['b']], 'what is not about a Jira project stays; a filter that names the project goes with it (WORKSHOP is another one)');
  assert.deepEqual(leftBehind(b).what, ['statuses', 'moves', 'bug type', 'never-touch list', 'own pickup query', '1 more stage', '1 saved filter']);
  b.wf.trigger = ['Ready to test']; atHome(b, () => { assert.deepEqual(b.wf.trigger, ['Ready for QA']); b.wf.onFail = 'Rework'; }); assert.deepEqual([b.wf.trigger, b.wf.onFail], [['Ready to test'], ''], 'what Settings saved meanwhile is about the project it is saved for');
  b.projectKey = 'SHOP'; followProject(b); assert.equal(b.wf.onFail, 'Rework'); b.wf.onFail = ''; assert.equal(JSON.stringify([b.wf, b.stages, b.filters, b.practices, b.customJql, b.unNever, b.bugTypeOf]), was, 'chosen again: as it was'); assert.equal(leftBehind(b), null);
  b.projectKey = 'OPS'; followProject(b); assert.deepEqual(b.wf.trigger, ['Ready to test'], 'and OPS keeps what was chosen for it');
  b.jira.site = 'other.atlassian.net'; assert.equal(followProject(b), true); assert.deepEqual(b.wf.trigger, [], 'the same key on another site is another project');
  ok('the setup keeps each Jira project\'s own rules');
}
// ---- Jira tokens no project uses ----
{
  const { unusedTokens } = require('../src/product/projects.js'); const p = (site, email) => ({ jira: { site, email, projectKey: 'SHOP' } });
  const names = ['jira:shop.atlassian.net:qa_example.test', 'jira:shop.atlassian.net:old_example.test', 'jira:https:__ops.atlassian.net_browse:qa_example.test', 'account:p1:A', 'claude:api-key', 'github:token'];
  assert.deepEqual(unusedTokens(names, [p('shop.atlassian.net', 'QA@example.test'), p('ops.atlassian.net', 'qa@example.test')]), ['jira:shop.atlassian.net:old_example.test'], 'one still stored under the text as typed is its project\'s');
  assert.deepEqual(unusedTokens(names, []).length, 3, 'only Jira tokens'); ok('a Jira token no project uses is known');
}
// ---- the loop's files: one damaged file costs what it holds, never the page or the window ----
{
  const fs = require('node:fs'); const path = require('node:path');
  const { buildModel, ticketDetail, publicModel, emptyModel } = require('../src/indexer.js');
  const root = fs.realpathSync(require('./temp')('shape')); const own = process.env.CLAUDE_CONFIG_DIR; process.env.CLAUDE_CONFIG_DIR = path.join(root, 'claude'); // (never the person's own Claude Code folder)
  try {
    const ws = path.join(root, 'shop'); const day = (n) => `2026-12-0${n}T10:00:00.000Z`;
    // two of everything, so every list is also sorted and compared
    const ticketFile = (key) => ({ ticket: key, fixed: [`${key}9`], answered: ['Yes', 'No'],
      stages: [1, 2].map((n) => ({ stage: '2', subtask: `${key}${n}`, outcome: 'pass', runId: `qa-${key}-${n}`, env: 'trunk', at: day(n) })), writes: [1, 2].map((n) => ({ what: `Rework ${key}${n} (D${n}) A title`, where: 'https://shop.atlassian.net/x y', runId: `qa-${key}-${n}`, at: day(n) })) });
    const run = (key, n) => ({ progress: { task: `Test ${key}`, startedAt: day(n), updatedAt: day(n), position: '2/3', ended: 'DONE', stages: [{ name: 'intake', status: 'done' }, { name: 'tests', status: 'pending' }], experts: [{ role: 'author', slug: 'a', agentId: 'abcdef1', since: day(n) }], finished: [{ role: 'author' }] },
      resume: { task: `Test ${key}`, ticket: key, parent: key, workflow: 'verify-change', prs: ['shop/web#1'], rulings: ['one'], build: '1234567' } });
    const defect = (key, n) => ({ 'defect-id': `${key}-D${n}`, ticket: key, verdict: 'bug', severity: { level: 'high', reason: 'why' }, summary: 'It fails', question: 'q', actual: 'a', expected: 'e', recordedAt: day(n), build: '1234567', recordedBy: { run: `qa-${key}-1` }, steps: ['one'], evidence: ['x.png'], video: ['v.webm'], 'root-cause': [{ layer: 'web', location: 'x', explanation: 'y' }], reproduction: { observed: 1 }, handover: { 'next-action': 'file' }, surface: 'web', report: 'r.md' });
    const tree = () => ({
      '.achilles/pipeline/tickets/SHOP-1.json': ticketFile('SHOP-1'), '.achilles/pipeline/tickets/SHOP-2.json': ticketFile('SHOP-2'),
      '.achilles/pipeline/current.json': { ticket: 'SHOP-1', subtask: 'SHOP-11', stage: '2', run: true, claimedAt: day(1), env: 'trunk', platform: 'web', summary: { ticket: 'A', subtask: 'B' }, event: { id: 'e0' } },
      '.achilles/pipeline/watch.json': { statuses: { 'SHOP-3': 'In test', 'SHOP-11': 'In trunk' }, readiness: { 'SHOP-3': 'Ready', 'SHOP-4': 'Ready' }, polledAt: day(1) },
      '.achilles/pipeline/cursor.json': { offset: 1 },
      '.achilles/pipeline/inbox.jsonl': [3, 3, 4].map((k, i) => ({ id: `e${i}`, key: `SHOP-${k}`, status: 'In test', kind: 'status', source: 'jira', at: day(i + 1) })),
      '.achilles/pipeline/log.jsonl': [3, 4].map((k) => ({ key: `SHOP-${k}`, ticket: `SHOP-${k}`, run: false, stage: '2', reason: 'nothing in In test', source: 'poll', at: day(1) })),
      ...Object.fromEntries(['SHOP-1', 'SHOP-2'].flatMap((k) => [1, 2].flatMap((n) => [[`.achilles/runs/qa-${k}-${n}/progress.json`, run(k, n).progress], [`.achilles/runs/qa-${k}-${n}/resume.json`, run(k, n).resume], [`.achilles/defect-confirmations/${k}/${k}-D${n}.json`, defect(k, n)]]))),
      '.achilles/adversarial-verification/SHOP-1.json': { ranAt: day(1), criteria: { AC1: 'pass: yes' }, coverageGaps: ['one'] }, '.achilles/adversarial-verification/SHOP-11.json': { ranAt: day(2), criteria: { AC1: 'pass: yes' }, coverageGaps: ['one'] },
      'docs/evidence/SHOP-1/a/result.json': { title: 'AC-1 one', status: 'passed', expectedStatus: 'passed', startTime: day(1), durationMs: 5, errors: ['x'], annotations: [{ type: 'step', description: 'do' }] },
      'docs/evidence/SHOP-1/b/result.json': { title: 'AC-1 one', status: 'passed', expectedStatus: 'passed', startTime: day(2), durationMs: 5, errors: [{ message: 'x' }], annotations: [] },
    });
    const old = new Date(Date.now() - 60_000);
    const put = (rel, v) => { const f = path.join(ws, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : rel.endsWith('.jsonl') ? v.map((x) => JSON.stringify(x)).join('\n') + '\n' : JSON.stringify(v)); fs.utimesSync(f, old, old); };
    const all = tree(); for (const [rel, v] of Object.entries(all)) put(rel, v);
    const st = { workspace: ws, extraRoots: [], configPath: 'none', testEnv: null, role: null };
    const look = () => { const m = buildModel(st, {}); const pub = JSON.parse(JSON.stringify(publicModel(m))); for (const k of Object.keys(m.tickets)) JSON.stringify(ticketDetail(m, k)); return pub; };
    const good = look(); assert.deepEqual([good.unread, good.loop.current.ticket, good.loop.queued, Object.keys(good.tickets).sort()], [[], 'SHOP-1', 2, ['SHOP-1', 'SHOP-2', 'SHOP-3', 'SHOP-4']], 'the whole folder');
    // every value in every file, one after the other, replaced by something of another kind; and every file as a whole
    const odd = [null, 1, {}, [null], 'x', [], [1, 'x'], true]; const paths = (v, at = []) => (v && typeof v === 'object' ? [at, ...Object.entries(v).flatMap(([k, x]) => paths(x, [...at, k]))] : [at]);
    let n = 0; const broke = [];
    for (const [rel, v] of Object.entries(all)) {
      for (const at of paths(v)) for (const x of at.length > 1 ? odd.slice(0, 4) : odd) { // (deeper ones: the four that are of the most different kinds)
        if (!at.length && rel.endsWith('.jsonl')) continue;
        let w = JSON.parse(JSON.stringify(v)); if (!at.length) w = JSON.stringify(x); else { const o = at.slice(0, -1).reduce((a, k) => a[k], w); o[at.at(-1)] = x; }
        put(rel, w); n += 1;
        try { const m = look(); const other = rel.includes('SHOP-2') ? 'SHOP-1' : 'SHOP-2'; if (!m.items.some((i) => i.ticket === other)) broke.push(`${rel} ${at.join('.')} = ${JSON.stringify(x)}: ${other} is gone`); } catch (err) { broke.push(`${rel} ${at.join('.')} = ${JSON.stringify(x)}: ${err.message}`); }
      }
      put(rel, v);
    }
    assert.deepEqual(broke.slice(0, 12), [], `${broke.length} of ${n} damaged files break the loop's model`);
    // what is left out is named, and the rest of the file is still used
    put('.achilles/pipeline/tickets/SHOP-1.json', { ...ticketFile('SHOP-1'), stages: [null, ...ticketFile('SHOP-1').stages] }); put('.achilles/pipeline/tickets/SHOP-2.json', '{"ticket": "SHOP-2", "sta'); put('.achilles/pipeline/log.jsonl', 'null\n');
    const m = look(); assert.deepEqual(m.unread, ['log.jsonl', 'tickets/SHOP-1.json', 'tickets/SHOP-2.json'].map((f) => path.join('shop', '.achilles', 'pipeline', f)), 'the files that could not be read are named'); assert.equal(m.items.filter((i) => i.id.startsWith('stage:SHOP-1:')).length, 2, 'what can be read of a damaged file is used');
    fs.utimesSync(path.join(ws, '.achilles/pipeline/tickets/SHOP-2.json'), new Date(), new Date()); assert.equal(look().unread.length, 2, 'a file being written this moment is not called damaged');
    const none = publicModel(emptyModel('why')); assert.ok(none.lanes.length && Array.isArray(none.items) && none.tickets && none.loop && none.error === 'why', 'the window has a model also when nothing could be read');
    ok(`the loop's model stands ${n} damaged files`);
    // a pipeline in the folder beside the project is not this project's: no Loop for it
    { const side = path.join(root, 'side'); for (const d of ['web-shop/.git', 'web-shop/.achilles/runs', 'other-app/.achilles/pipeline/tickets']) fs.mkdirSync(path.join(side, d), { recursive: true }); const has = (d) => buildModel({ ...st, workspace: path.join(side, d) }, {}).pipeline; assert.deepEqual([has('web-shop'), has('other-app')], [false, true], 'a project has the Loop of the folder beside it'); }
    { put('.achilles/pipeline/moves.md', `| T | F | To | R | Rc | At |\n|---|---|---|---|---|---|\n| SHOP-2 | In test | Tested | r | c | ${day(1)} |\n`); const x = look(); assert.equal(x.tickets['SHOP-2'].signedOff.at, day(1)); assert(x.loop.filed.some((f) => f.key === 'SHOP-11' && f.parent === 'SHOP-1' && f.at === day(1)), JSON.stringify(x.loop.filed)); }
    // evidence is read from docs/evidence/<KEY> also when the loop has no record of the ticket, or there is no loop at all
    put('docs/evidence/SHOP-8/proof.png', 'x'); const plainWs = path.join(root, 'plain', 'shop'); fs.mkdirSync(path.join(plainWs, 'docs', 'evidence', 'SHOP-8'), { recursive: true }); fs.writeFileSync(path.join(plainWs, 'docs', 'evidence', 'SHOP-8', 'proof.png'), 'x');
    for (const at of [ws, plainWs]) { const x = buildModel({ ...st, workspace: at }, {}); const d = ticketDetail(x, 'SHOP-8'); assert.deepEqual(d?.files.map((f) => [f.name, f.owner, f.foreign]), [['proof.png', 'SHOP-8', false]], `the evidence of a ticket without a run, in ${path.relative(root, at)}`); JSON.stringify(d); assert.equal(ticketDetail(x, 'SHOP-80'), null, 'a ticket with nothing on disk'); assert(!x.tickets['SHOP-8'], 'it is not in the loop'); }
    ok('a ticket without a run has its evidence');
    // the other files of Test Lab that are read line by line or as a whole
    const f = path.join(root, 'x.json'); const { parseTranscript } = require('../src/loop.js'); const co = require('../src/coordination.js'); const { createJira } = require('../src/jira.js'); const { createNotifier } = require('../src/notify.js');
    for (const x of ['null', '1', '[]', '"x"', '{"issues":null}', '{"issues":{"SHOP-1":null,"SHOP-2":{"summary":{}}}}', '{"kinds":1}']) {
      fs.writeFileSync(f, x); const j = createJira({ cacheFile: f, site: () => null, credentials: () => ({}) }); buildModel(st, j.issues()); assert.ok(j.status().cached >= 0);
      const note = createNotifier({ Notification: null, file: f }); assert.ok(note.prefs(), x); assert.equal(note.setKind('update', false).ok, true, x);
    }
    parseTranscript(['{"type":"assistant","message":{"content":[null,{"type":"tool_use","name":"AskUserQuestion","input":{"questions":[null]}}]}}', '{"type":"user","message":{"content":[null]}}']);
    const { transcriptEvents, usageInto } = require('../src/product/sessions.js');
    for (const type of ['assistant', 'user']) for (const content of [[null], [null, { type: 'text', text: 'Done' }], [{ type: 'tool_use', name: 'Bash', input: null }], [{ type: 'tool_result', content: [null] }], null, 5, {}]) for (const isApiErrorMessage of [false, true]) { const l = [JSON.stringify({ type, isApiErrorMessage, message: { content, usage: {} } })]; transcriptEvents(l); usageInto(l, new Map()); parseTranscript(l); }
    for (const x of odd) { put('.achilles/runs/qa-SHOP-1-1/progress.json', { stages: x, experts: x, finished: x, task: x }); put('.achilles/runs/qa-SHOP-1-1/resume.json', { plan: x }); JSON.stringify(co.coordination({ ...buildModel(st, {}), items: [{ status: 'active', runId: 'qa-SHOP-1-1', ticket: 'SHOP-1' }] }, { home: root })); }
    ok('the other files Test Lab reads are checked for their form too');
  } finally { if (own === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = own; fs.rmSync(root, { recursive: true, force: true }); }
}
// ---- the files of an attached loop: only the changed line is written, and nothing over a file that could not be read ----
{
  const fs = require('node:fs'); const path = require('node:path'); const settings = require('../src/settings.js'); const legacy = require('../src/legacy.js');
  const root = fs.realpathSync(require('./temp')('files'));
  try {
    const qa = path.join(root, 'env'); const token = path.join(root, 'my-token'); const env = { [legacy.envKey('ENV')]: qa }; const save = (values) => settings.save({ values, env });
    const text = `# the loop on this computer\nexport ROLE_OF_IT=tester\n\nJIRA_EMAIL=old@example.test\nJIRA_API_TOKEN_FILE=${token}\nOTHER_SECRET='keep-me'\n`; const NEW = { 'qa:JIRA_EMAIL': 'new@example.test' };
    const unread = () => settings.describe({ env }).groups.find((g) => g.id === 'atlassian').unreadable;
    fs.writeFileSync(qa, text); fs.writeFileSync(token, 'old-token\n'); save(NEW); assert.equal(fs.readFileSync(qa, 'utf8'), text.replace('old@', 'new@'), 'one line changed'); assert.equal(unread() ?? null, null);
    // there, but not readable: refused with the reason, for a token too (the file says where it goes), and as it was afterwards
    fs.writeFileSync(qa, text); const undo = require('./unreadable.js')(qa);
    try { for (const v of [NEW, { 'qa:JIRA_API_TOKEN': 'new-token' }, { ...NEW, 'qa:JIRA_API_TOKEN': 'new-token' }]) assert.throws(() => save(v), /could not be read \(E\w+\), so nothing was saved/); assert(unread(), 'Settings says so'); } finally { undo(); }
    assert.equal(fs.readFileSync(qa, 'utf8'), text); assert.equal(fs.readFileSync(token, 'utf8'), 'old-token\n'); assert.deepEqual(fs.readdirSync(root).sort(), ['env', 'my-token'], 'nothing written beside them');
    // a text this would not write back as it was
    for (const raw of [Buffer.from(`\ufeff${text}`, 'utf16le'), Buffer.concat([Buffer.from('# caf'), Buffer.from([0xe9, 10]), Buffer.from(text)])]) { fs.writeFileSync(qa, raw); assert.throws(() => save(NEW), /not written as UTF-8/); assert(fs.readFileSync(qa).equals(raw)); assert.match(unread() ?? '', /^is not written as UTF-8/, 'Settings says so before anything is typed'); }
    fs.rmSync(qa); if (process.platform !== 'win32') { fs.symlinkSync(path.join(root, 'away', 'env'), qa); assert.throws(() => save(NEW), /link to a file that is not there/); assert.match(unread() ?? '', /^is a link to a file that is not there/); assert(fs.lstatSync(qa).isSymbolicLink()); fs.unlinkSync(qa); }
    fs.mkdirSync(qa); assert.throws(() => save(NEW), /is a folder, not a file/); assert.match(unread() ?? '', /^is a folder, not a file/); fs.rmdirSync(qa); assert.equal(unread() ?? null, null);
    save(NEW); assert.equal(fs.readFileSync(qa, 'utf8').trim(), 'JIRA_EMAIL=new@example.test', 'no file yet: one is made');
    ok('a loop file that cannot be read is never written over');
    // the token's file cannot be put in place (a folder has its name): the error, and no copy of the token
    fs.mkdirSync(path.join(root, 'folder')); const named = `JIRA_API_TOKEN_FILE=${path.join(root, 'folder')}\n`; fs.writeFileSync(qa, named); assert.throws(() => save({ ...NEW, 'qa:JIRA_API_TOKEN': 'typed-token' }), (e) => /folder is a folder, and Test Lab saves a file there\. Nothing was saved/.test(e.message) && !/EISDIR|EPERM|rename/.test(e.message)); assert.equal(settings.describe({ env }).tokenFolder, true); assert.deepEqual(fs.readdirSync(root).filter((x) => /test-lab\.tmp$/.test(x)), []); assert.equal(fs.readFileSync(qa, 'utf8'), named);
    { const mv = fs.renameSync; fs.renameSync = () => { throw Object.assign(new Error('no'), { code: 'EXDEV' }); }; fs.writeFileSync(qa, `JIRA_API_TOKEN_FILE=${token}\n`); try { assert.throws(() => save({ 'qa:JIRA_API_TOKEN': 'typed-token' }), /no/); } finally { fs.renameSync = mv; } }
    for (const n of fs.readdirSync(root)) if (fs.statSync(path.join(root, n)).isFile()) assert(!fs.readFileSync(path.join(root, n), 'utf8').includes('typed-token'), `${n} holds the token`);
    { const cfg = path.join(root, 'claude.json'); const conf = '{"key":"typed-token"}'; fs.writeFileSync(cfg, conf); const real = fs.renameSync; fs.renameSync = (a, b) => { if (b === cfg) throw Object.assign(new Error('no'), { code: 'EXDEV' }); return real(a, b); }; const repo = path.join(root, 'repo'); fs.mkdirSync(repo);
      let r; try { r = require('../src/coordinator.js').allowTrust({ configFile: cfg, folder: repo, backupDir: path.join(root, 'backups') }); } finally { fs.renameSync = real; } assert.match(r.error, /could not be written \(EXDEV\)/); assert.equal(fs.readFileSync(cfg, 'utf8'), conf); assert.deepEqual(fs.readdirSync(root).filter((n) => n.startsWith('claude.json')), ['claude.json']); }
    ok('a file with a secret that could not be put in place is not left behind');
    { // all or none (LAB-D398): the token's file is written first, and the settings file cannot be
      const mv = fs.renameSync; const both = { ...NEW, 'qa:JIRA_API_TOKEN': 'typed-token' }; const start = () => { fs.writeFileSync(qa, text); fs.writeFileSync(token, 'old-token\n'); if (process.platform !== 'win32') fs.chmodSync(token, 0o640); };
      const broken = (no) => { fs.renameSync = (a, b) => { if (no(b, fs.readFileSync(a, 'utf8'))) throw Object.assign(new Error('refused'), { code: 'EACCES' }); return mv(a, b); }; try { save(both); return null; } catch (e) { return e.message; } finally { fs.renameSync = mv; } };
      start(); const m1 = broken((b) => b === qa); assert(m1.startsWith(`${qa} could not be written (EACCES). Nothing was saved`), m1); assert.equal(fs.readFileSync(token, 'utf8'), 'old-token\n', 'the token is the one from before'); assert.equal(fs.readFileSync(qa, 'utf8'), text); if (process.platform !== 'win32') assert.equal(fs.statSync(token).mode & 0o777, 0o640);
      start(); fs.rmSync(token); broken((b) => b === qa); assert(!fs.existsSync(token), 'one that was not there is gone again');
      start(); const m2 = broken((b, body) => b === qa || (b === token && body.startsWith('old'))); assert(m2.includes(`${token} was already changed and could not be put back`) && !/Nothing was saved/.test(m2) && !m2.includes('typed-token'), m2); assert.equal(fs.readFileSync(token, 'utf8'), 'typed-token\n');
      assert(!fs.readdirSync(root).some((n) => /\.tmp$/.test(n)), 'no copy is left beside them'); start(); save(both); assert.deepEqual([fs.readFileSync(token, 'utf8'), fs.readFileSync(qa, 'utf8')], ['typed-token\n', text.replace('old@', 'new@')]);
      ok('a save that breaks off changes no file, or names the one it could not put back');
    }
    { // the line ends of the file stay (LAB-D397): changed, added, and after a last line that had none
      const crlf = text.replace(/\n/g, '\r\n'); fs.writeFileSync(qa, crlf); save(NEW); assert.equal(fs.readFileSync(qa, 'utf8'), crlf.replace('old@', 'new@'));
      for (const [had, want] of [['A=1\r\nB=2\r\n\r\n', 'A=1\r\nB=2\r\nJIRA_EMAIL=new@example.test\r\n'], ['A=1\r\nB=2', 'A=1\r\nB=2\r\nJIRA_EMAIL=new@example.test\r\n'], ['A=1\nB=2', 'A=1\nB=2\nJIRA_EMAIL=new@example.test\n'], ['A=1\r\nJIRA_EMAIL=x', 'A=1\r\nJIRA_EMAIL=new@example.test'], ['', 'JIRA_EMAIL=new@example.test\n']]) { fs.writeFileSync(qa, had); save(NEW); assert.equal(fs.readFileSync(qa, 'utf8'), want, JSON.stringify(had)); }
      fs.writeFileSync(qa, `JIRA_API_TOKEN_FILE=${token}\r\n`); fs.writeFileSync(token, 'old-token\r\n'); save({ 'qa:JIRA_API_TOKEN': 'second' }); assert.equal(fs.readFileSync(token, 'utf8'), 'second\r\n'); fs.writeFileSync(qa, text); ok('a file keeps its line ends');
    }
    // the same for Test Lab's own small files: a choice made while the file cannot be read costs none of the others
    const f = path.join(root, 'choices.json'); const real = fs.readFileSync; const held = (fn) => { fs.readFileSync = (x, ...a) => { if (x === f) throw Object.assign(new Error('held'), { code: 'EBUSY' }); return real(x, ...a); }; try { return fn(); } finally { fs.readFileSync = real; } };
    const was = JSON.stringify({ kinds: { approval: false }, stoppedByUser: true, keepRunning: false, more: 1 }); fs.writeFileSync(f, was);
    const n = require('../src/notify.js').createNotifier({ Notification: null, file: f }); assert.match(held(() => n.setKind('update', false)).error, /nothing was saved/); assert.equal(real(f, 'utf8'), was);
    const c = require('../src/coordinator.js').createPrefs(f); assert.equal(c.read().stoppedByUser, true); held(() => { assert.equal(c.read().stoppedByUser, true, 'stopped by the person stays so'); c.set({ asked: 1 }); }); assert.equal(real(f, 'utf8'), was); assert.equal(n.setKind('update', false).ok, true);
    ok('the choices in a file that cannot be read now are not lost');
    // a damaged one: its last good copy counts; without one the loss is said until the person chooses again, and a "no" to updates is not forgotten
    { const N = path.join(root, 'notifications.json'); const start = () => require('../src/notify.js').createNotifier({ Notification: null, file: N }); const one = start(); assert(one.setKind('approval', false).ok && one.setKind('unfinished', false).ok); const half = (p) => { const t = fs.readFileSync(p, 'utf8'); fs.writeFileSync(p, t.slice(0, t.length / 2)); };
      for (const x of [one, start()]) { half(N); assert.deepEqual([x.prefs().approval, x.prefs().unfinished, x.prefs().update, x.unsure()], [false, false, true, null]); }
      { half(N); const seen = []; class Note { constructor(o) { seen.push(o); } on() {} show() {} } const x = require('../src/notify.js').createNotifier({ Notification: Note, file: N }); assert(seen.length === 1 && /^The notification settings were damaged and are restored$/.test(seen[0].title) && /kept as notifications\.json\.broken-[-\d]+\.$/.test(seen[0].body), JSON.stringify(seen)); x.prefs(); half(N); x.prefs(); assert.equal(seen.length, 2, 'once for each damage'); }
      half(N); fs.rmSync(`${N}.bak`); { const x = start(); assert.equal(x.prefs().approval, true); assert.match(x.unsure(), /^The notification settings were damaged \(kept as notifications\.json\.broken-/); assert(start().unsure(), 'also after a restart'); assert(x.setKind('update', false).ok); assert.deepEqual([x.unsure(), start().unsure(), start().prefs().update], [null, null, false]); }
      const A = (d) => require('../src/product/achilles.js').createAchilles({ bundledDir: root, dataDir: d, fetchImpl: () => { throw new Error('asked'); } }); const D = path.join(root, 'achilles'); const S = path.join(D, 'settings.json'); assert.equal(A(D).auto(), true, 'on for a new Test Lab'); assert.equal(A(D).status().unsure, null);
      { const a = A(D); a.setAuto(false); half(S); assert.deepEqual([A(D).auto(), A(D).status().unsure], [false, null], 'from the copy'); half(S); fs.rmSync(`${S}.bak`); const b = A(D); assert.equal(b.auto(), false, 'the registry is not asked on a guess'); assert.match(b.status().unsure, /^The Achilles settings were damaged/); assert.equal(A(D).auto(), false); b.setAuto(true); assert.deepEqual([b.auto(), b.status().unsure, A(D).auto()], [true, null, true]); }
      { const undo = require('./unreadable.js')(S); try { const c = A(D); assert.equal(c.auto(), false); assert.match(c.status().unsure, /cannot be read \(E\w+\)/); assert.throws(() => c.setAuto(false), /nothing was saved/); } finally { undo(); } assert.equal(A(D).auto(), true); }
      ok('a damaged file of choices keeps them, or says that they are gone'); }
    // the coordinator's: a damaged file is no "never stopped"
    { const C = require('../src/coordinator.js'); const p = path.join(root, 'coordinator-settings.json'); const open = () => C.createPrefs(p); const starts = (x) => { const o = { prefs: x, live: [], coordinator: null, workspace: root }; return C.decide({ ...o, previous: C.decide(o).key ?? null }).action; }; assert.notEqual(starts(open().read()), 'none', 'it would start one'); open().set({ stoppedByUser: true, folder: root }); const half = () => fs.writeFileSync(p, fs.readFileSync(p, 'utf8').slice(0, 20));
      for (let i = 0; i < 2; i += 1) { half(); const x = open().read(); assert.deepEqual([x.stoppedByUser, x.folder, x.unread], [true, root, undefined], 'its last good copy counts'); assert.equal(starts(x), 'none'); }
      { half(); const x = open(); x.read(); const seen = []; x.restored((e) => seen.push(require('../src/product/safe-file.js').broughtBack(e))); half(); x.read(); assert.deepEqual(seen.map((n) => n.title), Array(2).fill("The coordinator's settings were damaged and are restored"), 'read before anybody listened, and after'); }
      for (const bad of ['{"keep', '', '[]']) { fs.writeFileSync(p, bad); fs.rmSync(`${p}.bak`, { force: true }); for (let i = 0; i < 2; i += 1) { const x = open().read(); assert.equal(x.stoppedByUser, true, `without a copy: not started (${bad})`); assert.match(x.unread, /damaged and are kept as coordinator-settings\.json\.broken-/); assert.equal(starts(x), 'none'); } }
      { const c = open(); c.set({ asked: 1 }); assert(c.read().unread, 'another choice does not settle it'); c.set({ stoppedByUser: false }); assert.equal(c.read().unread, undefined); assert.notEqual(starts(open().read()), 'none'); } const undo = require('./unreadable.js')(p); try { const x = open().read(); assert.equal(starts(x), 'none'); assert.match(x.unread, /cannot be read \(E\w+\)/); } finally { undo(); } assert.notEqual(starts(open().read()), 'none', 'readable again: as it says');
      ok('a damaged file of choices does not start the coordinator'); }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
// ---- a run's words are read in the app's own process: a long piece without a space must not stop it ----
{
  const { textDoubt, contradicts } = require('../src/product/doubts.js'); const file = require.resolve('../src/product/doubts.js'); const { spawnSync } = require('node:child_process');
  const code = `const { contradicts, saysOtherwise, textDoubt, bugDoubts } = require(${JSON.stringify(file)}); const { shownText } = require(${JSON.stringify(require.resolve('../renderer/jira-text.js'))});
    const doubt = bugDoubts({ repo: '/nowhere', key: 'SHOP-1', run: null });
    for (const x of ['iVBORw0KGgo', 'abc_', 'a.', '/x+', '.', '-', ' ', '\\n', 'steps ', 'no a a bugs ', '_', '*']) { const t = 'Works. ' + x.repeat(Math.ceil(300000 / x.length)); for (const v of ['pass', 'fail']) { contradicts(t, v, { raw: true }); saysOtherwise(t.slice(0, 30000), v); } textDoubt(t.slice(0, 30000), [], []); doubt({ id: 'D1', title: 'x', body: t.slice(0, 30000) }); shownText(t.slice(0, 30000)); } console.log('read');`;
  const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', timeout: 25000 }); assert.equal(r.stdout.trim(), 'read', `the texts were not read within 25 seconds ${r.stderr.slice(0, 500)}`);
  // it finds what it found before
  assert.match(textDoubt('see .a.png, x/b.log and (c@2x.jpg) or d.pngx, e.tar.zip.', [{ name: 'B.log' }], []), /attached: a\.png, c@2x\.jpg, e\.tar\.zip$/); assert.equal(contradicts('Works. See out/failed-login.png, "error.log" and (x|failed.txt).', 'pass'), null, 'a file\'s name is no statement'); assert.deepEqual(contradicts('Works. The total failed.', 'pass'), { says: 'The total failed.' });
  const long = `Works. ${'All fine here. '.repeat(3000)}`; assert.match(contradicts(long, 'pass').silent, /too long to be looked through/); assert.match(contradicts(`The total failed. ${long}`, 'pass').says, /failed/); assert.equal(contradicts(`${long.slice(0, 30000)}…`, 'pass'), null, 'a comment cut to its length is read whole');
  ok('a long text without spaces is read in no time, and one that is too long waits');
}
// ---- a keychain that refuses says nothing about what the person confirmed: it counts as off, and nothing of it is lost ----
{
  const fs = require('node:fs'); const path = require('node:path'); const { createProjects } = require('../src/product/projects.js'); const { createApprovals } = require('../src/product/approvals.js'); const { createVault } = require('../src/product/vault.js');
  const root = fs.realpathSync(require('./temp')('keychain')); let locked = false; const no = () => { if (locked) throw new Error('refused'); };
  const safeStorage = { isEncryptionAvailable: () => true, encryptString: (t) => { no(); return Buffer.from(`v:${t}`); }, decryptString: (b) => { no(); const t = b.toString(); if (!t.startsWith('v:')) throw new Error('another key'); return t.slice(2); } };
  try {
    const file = path.join(root, 'projects.json'); const vaultFile = path.join(root, 'vault.json'); const disk = () => JSON.parse(fs.readFileSync(file, 'utf8')).projects[0];
    const open = () => { const vault = createVault({ file: vaultFile, safeStorage }); const sealFor = (k) => ({ has: (id) => vault.has(`${k}:${id}`), get: (id) => vault.get(`${k}:${id}`), set: (id, t) => vault.set(`${k}:${id}`, t), delete: (id) => vault.delete(`${k}:${id}`), turn: vault.turn, works: vault.works }); const P = createProjects({ file, seal: sealFor('permissions'), rulesSeal: sealFor('rules') }); const A = createApprovals({ file: path.join(root, 'yes.json'), seal: sealFor('commands') }); return { vault, P, A, get: () => P.get(id), said: () => { const w = P.get(id).workflow.permissions; return ['comment', 'move', 'defects'].filter((a) => w[a]).join(' '); } }; };
    let id = null; let L = open(); L.vault.set('jira:x', 'a token'); const script = path.join(root, 'check.js'); const custom = { gate: { argv: ['node', script] }, moveProof: { argv: ['node', script, 'move'] } };
    const r = L.P.save({ name: 'Web shop', repo: root, jira: { site: 'shop.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, workflow: { trigger: ['Ready for QA'] }, practices: { defects: { mode: 'comment' } }, custom }, { rules: true }); assert(r.ok, JSON.stringify(r)); id = r.project.id;
    assert(L.P.setPermissions(id, { comment: true, move: true }).ok); assert(L.A.confirm(L.get(), 'gate', L.A.state(L.get(), 'gate').hash).ok); const vaultWas = fs.readFileSync(vaultFile, 'utf8');
    // started while it refuses: nothing counts as confirmed, and it is said as what it is
    locked = true; L = open(); assert.equal(L.said(), ''); assert(L.get().permissionsUnread); assert.equal(L.get().customOpen.why, 'unread'); { const c = L.A.state(L.get(), 'gate'); assert(!c.confirmed && c.unread && !c.unsealed); }
    // a save of something else, a yes and a switch turned on meanwhile
    assert(L.P.save({ ...L.get(), notes: 'a note' }).ok); assert.equal(L.said(), ''); assert(disk().workflow.permissions.comment, 'the file keeps what the person allowed'); assert(!('permissionsUnread' in disk()) && !('customOpen' in disk()));
    assert.match(L.P.setPermissions(id, { defects: true }).error, /stays off: this computer's keychain is locked/); assert.match(L.P.settleRules(id, L.get().customOpen.hash, true).error, /cannot be read now/); assert.match(L.P.settleRules(id, L.get().customOpen.hash, false).error, /cannot be read now/); assert.equal(L.A.confirm({ ...L.get(), customOpen: undefined }, 'moveProof', L.A.state(L.get(), 'moveProof').hash).ok, false); assert.equal(fs.readFileSync(vaultFile, 'utf8'), vaultWas, 'nothing sealed is written over');
    // another program turns one on in the file: a save meanwhile gives it nothing
    { const j = JSON.parse(fs.readFileSync(file, 'utf8')); Object.assign(j.projects[0].workflow.permissions, { defects: true }); j.projects[0].workflow.permissions.since.defects = '2020-01-01T00:00:00.000Z'; fs.writeFileSync(file, JSON.stringify(j)); } assert(L.P.save({ ...L.get(), notes: 'more' }).ok); assert.equal(L.said(), '');
    assert(L.P.setPermissions(id, { move: false }).ok, 'turning one off always works'); assert.equal(L.said(), '');
    // it answers again: seen with the next thing the vault gives, without a restart
    locked = false; assert.equal(L.vault.get('jira:x'), 'a token'); assert.equal(L.said(), 'comment', 'as the person left them: the one turned off is off, the one another program wrote is off'); assert(!L.get().permissionsUnread && !L.get().customOpen); assert(L.A.state(L.get(), 'gate').confirmed); assert.equal(L.get().notes, 'more');
    L = open(); assert.equal(L.said(), 'comment', 'after a restart too'); assert(L.A.state(L.get(), 'gate').confirmed);
    // the person's own change asks the keychain again at once
    locked = true; L = open(); assert.equal(L.said(), ''); locked = false; assert(L.P.setPermissions(id, { move: true }).ok); assert.equal(L.said(), 'comment move');
    // an entry the keychain will never give (it is from another key): nothing is confirmed, and a new yes takes its place
    { const v = JSON.parse(fs.readFileSync(vaultFile, 'utf8')); for (const k of ['permissions', 'rules', 'commands']) v[`${k}:${id}`] = Buffer.from('other').toString('base64'); fs.writeFileSync(vaultFile, JSON.stringify(v)); fs.rmSync(`${vaultFile}.bak`, { force: true }); }
    L = open(); assert.equal(L.said(), ''); assert(L.P.setPermissions(id, { comment: true }).ok); assert.equal(L.said(), 'comment', 'only the one turned on now'); assert(L.P.settleRules(id, L.get().customOpen.hash, true).ok); assert(!L.get().customOpen); assert(!L.A.state(L.get(), 'gate').confirmed); assert(L.A.confirm(L.get(), 'gate', L.A.state(L.get(), 'gate').hash).ok); L = open(); assert.equal(L.said(), 'comment'); assert(L.A.state(L.get(), 'gate').confirmed);
    ok('a keychain that refuses loses nothing the person confirmed, and gives nothing');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
