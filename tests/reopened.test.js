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
  console.log('reopened: all checks passed'); process.exit(0);
})().catch((err) => { console.error('FAILED', err); process.exit(1); });
