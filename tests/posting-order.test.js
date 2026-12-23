// The order in which everything about posting is asked, as a table: the switches (what Test Lab may do on its own), what
// main's checks doubt or take for a secret, and the team's own check before posting. For each combination: what the
// stand-in Jira and GitHub really received by itself, and what they received when the person then pressed Post. Runs are
// scripted (tests/scripted-engine.js), the team's command is a node script. Fictional data only. Run: npm test
const assert = require('node:assert'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const APP = path.join(__dirname, '..'); const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-order-')));
const { createJiraClient, adfText } = require(`${APP}/src/product/jira.js`); const { createGithub, createPullState } = require(`${APP}/src/product/github.js`);
const { createProjects, ACTIONS } = require(`${APP}/src/product/projects.js`); const { createPipeline } = require(`${APP}/src/product/pipeline.js`);
const { createVault } = require(`${APP}/src/product/vault.js`); const { createApprovals } = require(`${APP}/src/product/approvals.js`); const { createTeam } = require(`${APP}/src/product/team.js`);
const { engineDriver, quick } = require('./scripted-engine.js'); const stub = require('./jira-stub.js');
const TEAM = path.join(__dirname, 'fake-team.js'); const KEY = 'SHOP-102'; const SEC = 'Tr1cky-Horse-88x'; const SEAL = 'Checked by the shop team.';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, why = 'a condition', ms = 30_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await wait(20); } throw new Error(`timed out waiting for ${why}`); };
const every = (on) => Object.fromEntries(ACTIONS.map((a) => [a, on]));

// one failing run: a confirmed bug, a comment, a file, a move and a pull-request comment. shape(v): what is wrong with it
const engine = (shape, file, broke = false) => ({ start({ prompt, cwd, onTurnEnd }) {
  const out = /verdict file at:?\s*(\S+verdict\.json)/i.exec(prompt)?.[1]; const at = path.join(cwd, '.achilles', 'defect-confirmations', KEY); fs.mkdirSync(at, { recursive: true });
  const v = { build: 'build 4242424 (abc1234)', verdict: 'fail', summary: 'Discount is applied twice.', comment: '**Fails on staging.**\n\n- Applying a code twice doubles the discount.', bugs: [{ id: 'D1', title: 'Discount code applies twice', severity: 'high', body: 'Steps: apply SAVE10, then apply it again.\nExpected: one discount.\nActual: two.' }], attachments: [file], prComment: 'The discount is applied twice; see the ticket.' };
  fs.writeFileSync(file, 'one discount, then two\n'); fs.writeFileSync(path.join(at, `${KEY}-D1.json`), JSON.stringify({ ticket: KEY, 'defect-id': `${KEY}-D1`, verdict: 'bug', actual: v.bugs[0].title, evidence: [file], recordedAt: new Date().toISOString() }));
  shape(v); fs.writeFileSync(out, JSON.stringify(v)); return { done: onTurnEnd(broke ? { ok: false, text: 'API Error: 529 overloaded' } : { ok: true, subtype: 'success', cost: 0, text: '' }).then(() => ({ ok: true })), send() {}, answer() {}, pending: () => [], finish() {}, async stop() {} };
} });
let seq = 0;
// a Test Lab of its own, with a Jira of its own. team: how the team's command answers, null: the project has none
async function lab({ on = true, shape = () => {}, team = null, proof = null, custom = {}, timeoutSec = 20, broke = false } = {}) {
  const dir = path.join(T, `lab${++seq}`); const repo = path.join(dir, 'repo'); fs.mkdirSync(repo, { recursive: true }); const jira = await stub(); const file = path.join(repo, 'checkout.log');
  const vault = createVault({ file: `${dir}/vault.json`, safeStorage: { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${s}`), decryptString: (b) => b.toString().replace(/^enc:/, '') } });
  const seal = { get: (id) => vault.get(`permissions:${id}`), set: (id, x) => vault.set(`permissions:${id}`, x), delete: (id) => vault.delete(`permissions:${id}`) };
  const projects = createProjects({ file: `${dir}/projects.json`, seal }); const control = path.join(dir, 'gate.json'); const proving = path.join(dir, 'proof.json');
  const command = (f, ...args) => ({ argv: ['node', TEAM, f, ...args], timeoutSec });
  const r = projects.save({ name: 'Web shop', repo, jira: { site: 'x.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, agent: { autonomy: 'autonomous' }, environments: [{ name: 'staging', url: 'https://staging.shop.example.test' }],
    workflow: { trigger: ['Ready for QA'], types: ['Story', 'Bug'], onPass: 'Tested', onFail: 'Rework', posts: { comment: true, defects: true, move: true, pr: true } },
    practices: { defects: { mode: 'subtask', issueType: 'Rework', linkType: 'Relates', labels: [], attach: true }, moves: { never: ['Done'], skipLabel: 'no-qa' }, comments: { maxWords: 0 }, github: { prComments: true } },
    ...(team || proof ? { custom: { ...custom, ...(team ? { gate: command(control, 'kind={kind}', '{file}', 'to={to}') } : {}), ...(proof ? { moveProof: command(proving, '{key}', '{to}') } : {}) } } : {}) }, { permissions: every(on) }); assert(r.ok, JSON.stringify(r)); const pid = r.project.id;
  const approvals = createApprovals({ file: `${dir}/command-approvals.json` }); for (const id of ['gate', 'moveProof']) { const s = approvals.state(projects.get(pid), id); if (s) approvals.confirm(projects.get(pid), id, s.hash); }
  const notes = []; const open = () => createPipeline({ team: createTeam({ dir, approvals }), dir: `${dir}/state`, projects, vault, sessions: engineDriver(engine(shape, file, broke)), timing: quick, jiraFor: () => createJiraClient({ site: 'x.atlassian.net', email: 'qa@example.test', token: 'stub-token', baseUrl: jira.url }), githubFor: () => createGithub({ token: 'gh-stub-token', base: jira.url }), pullState: createPullState({ token: () => 'gh-stub-token', base: jira.url }), onChange: () => {}, notify: (n) => notes.push(n) });
  let pipe = open();
  const L = { dir, repo, file, jira, projects, pid, pipe, notes, reopen() { pipe.close(); notes.length = 0; pipe = L.pipe = open(); }, say: (v) => fs.writeFileSync(control, JSON.stringify(v ?? {})), prove: (v) => fs.writeFileSync(proving, JSON.stringify(v)), may: (x) => projects.setPermissions(pid, x),
    calls: (f = control) => { try { return fs.readFileSync(`${f}.log`, 'utf8').trim().split('\n').map((x) => JSON.parse(x)); } catch { return []; } }, proofs: () => L.calls(proving),
    t: () => pipe.status(pid).tickets.find((x) => x.key === KEY), d: () => L.t().draft,
    // what went out since the last look: the kinds in order, and all of it as text
    sent() { const l = jira.writes.slice(L.seen); L.seen = jira.writes.length; return { kinds: l.map((w) => w.kind).join(' ') || '-', text: l.map((w) => (w.body ? (typeof w.body === 'string' ? w.body : adfText(w.body)) : '') + (w.kind === 'issue' ? `${w.summary} ${adfText(jira.issues[w.key].fields.description)}` : '')).join('\n') }; }, seen: 0,
    async run({ byHand = false } = {}) { if (byHand) await pipe.enqueue(pid, KEY); else await pipe.poll(pid); const a = await pipe.run(pid, KEY); assert(a.ok || byHand, JSON.stringify(a)); await L.told(); }, async told() { await until(() => notes.some((x) => ['approval', 'alone', 'post-failed'].includes(x.kind)), 'the run to end'); await until(() => L.t().state !== 'posting', 'the sends to end'); await wait(30); },
    post: () => pipe.post(pid, KEY, L.d().sha), close() { pipe.close(); jira.close(); } };
  L.say(team); L.prove(proof); return L;
}
const text = (rule) => ({ rules: ['jira-comment', 'jira-issue', 'pr-body'].map((k) => ({ when: `kind=${k}`, append: `\n${SEAL}` })).map((r) => (rule?.when === r.when ? rule : r)) });
// how the team's check answers; none: the project has no check, which is what every other answer is held against
const ANSWERS = {
  none: null, ok: { code: 0 }, hold: { out: { ok: true, hold: 'A person signs this one' } }, stop: { rules: [{ when: 'kind=transition', code: 1, err: 'Not today' }] }, replace: text(),
  'replace, a secret in the comment': text({ when: 'kind=jira-comment', append: `\n${SEAL}\nDB_PASSWORD=${SEC}` }), 'replace, a secret in the bug': text({ when: 'kind=jira-issue', append: `\nDB_PASSWORD=${SEC}` }), 'replace, a doubt in the comment': text({ when: 'kind=jira-comment', append: `\n${SEAL} See missing.png.` }),
  // the check takes the cause of a doubt or a secret away: what waited for a person still does
  'replace, all clean': { rules: [{ when: 'kind=jira-comment', write: `✗ Failed: Discount is applied twice.\n\n${SEAL}` }, { when: 'kind=jira-issue', write: `Discount code applies twice\n\nSteps: apply SAVE10 twice.\n${SEAL}` }] },
  'replace, another verdict in the comment': text({ when: 'kind=jira-comment', append: `\n${SEAL}\n\nThis can be merged.` }),
  'an answer that cannot be read': { rules: [{ when: 'kind=pr-body', out: '{"ok": true' }] },
  crash: { rules: [{ when: 'kind=jira-comment', code: 139, out: { ok: true } }] }, 'no answer in time': { rules: [{ when: 'kind=pr-body', sleep: 60_000 }] },
};
const FLAWS = { nothing: () => {}, 'a warning about the comment': (v) => { v.comment += '\n\nSee /Users/someone/run/x.png'; }, 'a text with another verdict': (v) => { v.comment += '\n\nThis can be merged.'; }, 'a doubt about the comment': (v) => { v.comment += '\n\nSee missing.png.'; }, 'a secret in the comment': (v) => { v.comment += `\n\nDB_PASSWORD=${SEC}`; }, 'a secret in the bug': (v) => { v.bugs[0].body += `\nDB_PASSWORD=${SEC}`; } };
const ALL = 'issue comment attachment move pr-comment'; const PARTS = ALL.split(' ');
// What may go by itself, said a second time in the words of the rules: what each thing that is wrong holds back
const HELD = { 'a text with another verdict': PARTS.slice(1), 'replace, another verdict in the comment': PARTS.slice(1), 'a warning about the comment': PARTS, 'a doubt about the comment': ['comment', 'attachment', 'move'], 'a secret in the comment': ['comment', 'attachment', 'move', 'pr-comment'], 'a secret in the bug': PARTS,
  hold: PARTS, stop: PARTS, 'an answer that cannot be read': PARTS, crash: PARTS, 'no answer in time': PARTS, 'replace, a secret in the comment': ['comment', 'attachment', 'move', 'pr-comment'], 'replace, a secret in the bug': PARTS, 'replace, a doubt in the comment': ['comment', 'attachment', 'move'] };
const alone = (on, flaw, answer) => { if (!on || (flaw === 'a secret in the comment' && answer === 'replace, all clean')) return '-'; return PARTS.filter((p) => !HELD[flaw]?.includes(p) && !HELD[answer]?.includes(p)).join(' ') || '-'; };
const REFUSES = ['stop', 'an answer that cannot be read', 'crash', 'no answer in time'];

(async () => {
  const failed = []; const rows = [];
  const check = async (name, fn) => { try { await fn(); } catch (err) { failed.push(`${name}: ${err.message}`); } };
  const cases = [true, false].flatMap((on) => Object.keys(FLAWS).flatMap((flaw) => Object.keys(ANSWERS).map((answer) => ({ on, flaw, answer })))).filter((c) => c.answer !== 'no answer in time' || c.flaw === 'nothing');
  // O1 by itself, then the person presses Post
  const one = ({ on, flaw, answer }) => check(`switches ${on ? 'on' : 'off'}, ${flaw}, team: ${answer}`, async () => {
    const L = await lab({ on, shape: FLAWS[flaw], team: ANSWERS[answer], timeoutSec: answer === 'no answer in time' ? 2 : 20 });
    try {
      await L.run(); const self = L.sent(); assert.equal(self.kinds, alone(on, flaw, answer), `what went by itself: ${self.kinds}; waits: ${L.t().hold.join(' ')}`); assert(!self.text.includes(SEC), 'no secret goes by itself');
      const replaced = answer.startsWith('replace'); if (replaced && self.kinds.includes('issue')) assert(self.text.includes(SEAL), 'the bytes the team\'s check wrote are the ones that went');
      const left = PARTS.filter((p) => !self.kinds.split(' ').includes(p)).join(' '); if (!left) { assert.equal(L.t().state, 'posted'); rows.push(1); return; }
      assert.equal(L.t().state, 'awaiting-approval'); assert.equal(L.d().gate?.blocked != null, REFUSES.includes(answer), 'the page says when the check stopped it');
      const secret = [flaw, answer].some((x) => /secret in/.test(x)) && answer !== 'replace, all clean'; if (secret) assert(/DB_PASSWORD/.test(L.t().hold.join(' ')) && !L.t().hold.join(' ').includes(SEC), `the page names the secret, never its value: ${L.t().hold}`);
      if (on && flaw !== 'nothing' && answer === 'replace, all clean') assert(L.t().hold.length, 'and says why a draft that reads clean still waits');
      const r = await L.post(); const mine = L.sent(); assert.equal(r.ok, !REFUSES.includes(answer), `the person's Post: ${r.error}`); assert.equal(mine.kinds, r.ok ? left : '-', `what the person's Post sent (${r.error})`);
      if (!r.ok) { assert(/the team's check stopped/.test(r.error)); assert.equal((await L.post()).ok, false, 'pressing again is no way around it'); assert.equal(L.sent().kinds, '-'); } else if (replaced && left.includes('comment ')) assert(mine.text.includes(SEAL), 'as the check wrote it, which the person has read');
      rows.push(1);
    } finally { L.close(); }
  });
  { const queue = [...cases]; await Promise.all(Array.from({ length: 4 }, async () => { for (;;) { const c = queue.shift(); if (!c) return; await one(c); } })); }
  assert.deepEqual(failed, [], failed.join('\n')); assert.equal(rows.length, cases.length);
  console.log(`O1 ${cases.length} combinations of switches, doubt or secret and the team's answer: what went by itself, and at the person's Post, is what the order allows; the team's yes lifts nothing, its words are looked through again`);

  // what never goes by itself, whatever the team says of it: a ticket outside the pickup filter, a run that broke off
  for (const answer of ['none', 'ok', 'replace']) for (const [what, o, how, why] of [['outside the filter', {}, { byHand: true }, /outside the pickup filter/], ['the run broke off', { broke: true }, {}, /broke off/]]) await check(`${what}, team: ${answer}`, async () => { const L = await lab({ team: ANSWERS[answer], ...o }); try { await L.run(how); assert.equal(L.sent().kinds, '-'); assert.match(L.t().hold.join(' '), why); const r = await L.post(); assert(r.ok, r.error); assert.equal(L.sent().kinds, ALL, 'the person may'); } finally { L.close(); } });
  // the team's check is asked again right before sending when Jira's status moved on: what it says then counts for every part
  for (const [name, act] of [['a hold', (L) => L.say({ rules: [{ when: 'kind=transition', out: { ok: true, hold: 'Look first' } }] })], ['a no', (L) => L.say({ code: 1 })], ['the ticket left the filter', async (L) => { L.say({ rules: [{ when: 'kind=transition', sleep: 900 }] }); const n = L.calls().length; until(() => L.calls().length > n).then(() => L.pipe.poll(L.pid)); }]]) await check(`asked again before sending: ${name}`, async () => { const L = await lab({ team: { rules: [{ when: 'kind=transition', sleep: 900 }] } }); try { const run = L.run(); await until(() => L.calls().some((c) => c.argv[0] === 'kind=transition'), 'the last question'); await act(L); L.jira.issues[KEY].fields.status.name = 'In progress'; await run; assert.equal(L.sent().kinds, '-', L.t().error); assert(L.calls().filter((c) => c.argv[0] === 'kind=transition').length > 1, 'it was asked again'); } finally { L.close(); } });
  // a move the check chose: another one of the stage's for a run that passed goes; one the run did not ask for waits
  for (const [verdict, to, want] of [['pass', 'Rework', 'comment attachment move pr-comment'], ['fail', 'Tested', 'comment attachment pr-comment'], ['blocked', 'Rework', 'comment attachment pr-comment']]) await check(`the check moves a ${verdict} to ${to}`, async () => { const L = await lab({ shape: (v) => { v.verdict = verdict; v.bugs = verdict === 'fail' ? v.bugs : []; }, team: { rules: [{ when: 'kind=jira-comment', out: { ok: true, transition: to } }] } }); try { await L.run(); assert.equal(L.sent().kinds.replace('issue ', ''), want, L.t().hold.join(' ')); if (!want.includes('move')) { assert.match(L.t().hold.join(' '), /The move waits for you: the team's check chose/); const r = await L.post(); assert(r.ok, r.error); assert.equal(L.sent().kinds, 'move'); } } finally { L.close(); } });
  assert.deepEqual(failed, [], failed.join('\n')); console.log('O1b a ticket outside the filter and a run that broke off wait whatever the team says; what the check says right before sending holds every part, the bugs too; a move it chose against the run waits');

  // O2 the person edits a waiting draft and posts it: the check reads it at the post. what each press sends
  for (const [answer, presses, more] of [['ok', [ALL]], ['hold', ['-', ALL], /asks you to look first: A person signs this one\. Post it again/], ['stop, all of it', ['-', '-'], /team's check stopped the comment/], ['crash', ['-', '-'], /team's check stopped the comment/], ['replace', ['-', ALL], /Read the draft again/], ['replace, a secret in the comment', ['-', ALL], /Read the draft again/]]) await check(`edited, team: ${answer}`, async () => {
    const L = await lab({ on: false, team: ANSWERS.ok }); try {
      await L.run(); L.say(ANSWERS[answer] ?? { code: 1 }); assert(L.pipe.editDraft(L.pid, KEY, 'My own words.').ok); assert.equal(L.sent().kinds, '-');
      for (const [i, want] of presses.entries()) { const r = await L.post(); const s = L.sent(); assert.equal(s.kinds, want, `press ${i + 1}: ${r.error}`); if (more && i === 0) assert.match(r.error, more); if (i === 0 && /secret/.test(answer)) assert.match(L.t().hold.join(' '), /DB_PASSWORD/, 'the secret the check put in is on the page before the second press'); if (want !== '-') assert(s.text.includes('My own words.') && s.text.includes(SEAL) === answer.startsWith('replace')); }
    } finally { L.close(); } });
  await check('a file that got a secret after the draft was read', async () => { const L = await lab({ on: false, team: ANSWERS.ok }); try { await L.run(); fs.writeFileSync(L.file, `DB_PASSWORD=${SEC}`); const n = L.calls().length; const r = await L.post(); assert(!r.ok && /you have not seen.*checkout\.log/.test(r.error), r.error); assert.equal(L.calls().length, n, 'said before the team is even asked'); assert.equal(L.sent().kinds, '-'); const again = await L.post(); assert(again.ok, again.error); assert.equal(L.sent().kinds, ALL); } finally { L.close(); } });
  for (const on of [true, false]) await check(`the check writes a secret into the file itself, switches ${on ? 'on' : 'off'}`, async () => { const L = await lab({ on, team: { rules: [{ when: 'kind=attachment', spoil: `DB_PASSWORD=${SEC}` }] } }); try { await L.run(); assert.equal(L.sent().kinds, '-'); assert.match(L.d().gate.blocked.why, /changed while it was being checked/); assert.match(L.t().hold.join(' '), /checkout\.log has what looks like a secret/); } finally { L.close(); } });
  await check('the switches are turned off, or the ticket is closed, while the check reads', async () => { for (const act of [(L) => L.may(every(false)), (L) => { L.jira.issues[KEY].fields.status.name = 'Done'; }]) { const L = await lab({ team: { rules: [{ when: 'kind=transition', sleep: 900 }] } }); try { const run = L.run(); await until(() => L.calls().some((c) => c.argv[0] === 'kind=transition'), 'the last question'); act(L); await run; assert.equal(L.sent().kinds, '-'); assert.equal(L.t().state, 'awaiting-approval'); } finally { L.close(); } } });
  for (const retry of [false, true]) await check(`the ticket is closed while the check reads at ${retry ? 'Retry' : 'the person\'s Post'}`, async () => { const L = await lab({ on: false, team: ANSWERS.ok }); try {
    await L.run(); if (retry) { L.jira.fails.attach = 1; assert((await L.post()).ok); L.sent(); L.jira.issues[KEY].fields.status.name = 'Ready for QA'; fs.writeFileSync(L.file, 'three\n'); } else L.pipe.editDraft(L.pid, KEY, 'My own words.');
    L.say({ sleep: 900 }); const n = L.calls().length; const going = retry ? L.pipe.retryPost(L.pid, KEY) : L.post(); await until(() => L.calls().length > n, 'the question'); L.jira.issues[KEY].fields.status.name = 'Done'; const r = await going; assert(!r.ok && /is now in "Done"/.test(r.error), JSON.stringify(r)); assert.equal(L.sent().kinds, '-');
  } finally { L.close(); } });
  assert.deepEqual(failed, [], failed.join('\n'));
  console.log('O2 at the person\'s Post: an edit is asked about again, what the check then changes is read first (a secret it put in by name), a file that changed is said before the team is asked; a switch or status that changes while the check reads counts');

  // O3 a bug the coordinator proposes: the same order, for that bug alone
  const bug = { summary: 'Voucher is lost after a refresh', steps: ['Add a voucher', 'Refresh the page'], actual: 'The voucher is gone', defect: 'D7' };
  for (const [on, answer, want] of [[true, 'ok', 'issue'], [true, 'replace', 'issue'], [true, 'hold', '-'], [true, 'stop', '-', 'kind=jira-issue'], [true, 'crash', '-', 'kind=jira-issue'], [true, 'replace, a secret in the bug', '-'], [false, 'ok', '-']]) await check(`proposed, switches ${on ? 'on' : 'off'}, team: ${answer}`, async () => {
    const L = await lab({ on, team: ANSWERS.ok }); try {
      await L.run(); if (!on) assert((await L.post()).ok); assert.equal(L.t().state, 'posted'); L.sent(); L.say(want === '-' && ['stop', 'crash'].includes(answer) ? { rules: [{ when: 'kind=jira-issue', code: answer === 'stop' ? 1 : 139 }] } : ANSWERS[answer]);
      const last = L.t().runs.at(-1); fs.writeFileSync(path.join(L.repo, '.achilles', 'defect-confirmations', KEY, `${KEY}-D7.json`), JSON.stringify({ ticket: KEY, 'defect-id': `${KEY}-D7`, verdict: 'bug', actual: bug.summary, evidence: [L.file], recordedAt: last.endedAt }));
      const r = await L.pipe.propose(L.pid, KEY, bug); assert(r.ok, r.error); const s = L.sent(); assert.equal(s.kinds, want, r.note); assert(!s.text.includes(SEC)); assert.equal(!!r.filed, want !== '-', r.note);
      if (answer === 'replace') assert(s.text.includes(SEAL)); if (want === '-') { await until(() => !L.d().gate?.checking, 'the check'); const p = await L.post(); assert.equal(p.ok, !['stop', 'crash'].includes(answer), p.error); assert.equal(L.sent().kinds, p.ok ? 'issue' : '-'); }
    } finally { L.close(); } });
  await check('proposed, the ticket leaves the filter while the check reads', async () => { const L = await lab({ team: ANSWERS.ok }); try {
    await L.run(); assert.equal(L.t().state, 'posted'); L.sent(); L.say({ sleep: 900 }); fs.writeFileSync(path.join(L.repo, '.achilles', 'defect-confirmations', KEY, `${KEY}-D7.json`), JSON.stringify({ ticket: KEY, 'defect-id': `${KEY}-D7`, verdict: 'bug', actual: bug.summary, evidence: [L.file], recordedAt: L.t().runs.at(-1).endedAt }));
    const n = L.calls().length; const st = `${L.dir}/state/${L.pid}/state.json`; const going = L.pipe.propose(L.pid, KEY, bug); await until(() => L.calls().length > n, 'the question'); { const j = JSON.parse(fs.readFileSync(st, 'utf8')); j.tickets[KEY].outside = true; fs.writeFileSync(st, JSON.stringify(j)); } const r = await going; assert(r.ok && !r.filed, r.note); assert.equal(L.sent().kinds, '-');
  } finally { L.close(); } });
  // O4 sign-off and proof: last, directly before the move; a no keeps the move here and nothing else
  for (const on of [true, false]) await check(`proof, switches ${on ? 'on' : 'off'}`, async () => {
    const L = await lab({ on, team: ANSWERS.ok, proof: { code: 3, out: 'No receipt' }, shape: (v) => { v.verdict = 'pass'; v.bugs = []; } }); try {
      const seen = []; L.jira.during((kind) => { seen.push(`${kind} ${L.proofs().length}`); }); await L.run(); if (!on) { assert.equal(L.proofs().length, 0, 'not before the person has posted'); assert((await L.post()).ok); }
      assert.equal(L.sent().kinds, 'comment attachment pr-comment'); assert.equal(L.proofs().length, 1); assert.deepEqual(seen.slice(0, 2), ['comment 0', 'attach 0'], 'asked after the comment and the files have gone'); assert.match(L.t().error, /not moved: the team's proof said no \(code 3\)/);
      L.prove({ code: 0 }); const r = on ? await L.post() : await L.pipe.retryPost(L.pid, KEY); assert(r.ok, r.error); assert.equal(L.sent().kinds, 'move'); assert.equal(L.proofs().length, 2);
    } finally { L.close(); } });
  assert.deepEqual(failed, [], failed.join('\n'));
  console.log('O3 a proposed bug goes the same way, alone; O4 the proof is asked last, directly before the move, and a no keeps only the move here');

  // O4b Test Lab is closed while one of the team's commands is being asked: its yes sends nothing any more, and what is left is still there
  const asking = async (L, going, act, f) => { const n = L.calls(f).length; const g = going(); await until(() => L.calls(f).length > n, 'the question'); await act?.(); L.pipe.close(); return g; };
  // at the next start the ticket says why it waits, and the person is told; with nothing allowed there is nothing to explain
  const told = (L, on, why) => { L.reopen(); assert.equal(why.test(L.t().hold.join(' ')), on, L.t().hold.join(' ')); assert.equal(L.notes.some((x) => x.kind === 'approval'), true); assert.equal(L.sent().kinds, '-', 'a start sends nothing'); };
  const passed = (v) => { v.verdict = 'pass'; v.bugs = []; }; const slow = { sleep: 900 };
  for (const on of [true, false]) await check(`closed during the check of a new draft, switches ${on ? 'on' : 'off'}`, async () => { const L = await lab({ on, team: slow }); try { const run = L.run().catch(() => {}); await until(() => L.calls().length, 'the question'); L.pipe.close(); await wait(4000); void run; assert.equal(L.sent().kinds, '-'); assert.equal(L.t().state, 'awaiting-approval'); told(L, on, /closed before this could go out by itself, so nothing was sent/); const r = await L.post(); assert(r.ok, r.error); assert.equal(L.sent().kinds, ALL, 'the person can still send all of it'); } finally { L.close(); } });
  await check('closed during the check right before sending by itself', async () => { const L = await lab({ team: { rules: [{ when: 'kind=transition', ...slow }] } }); try { L.run().catch(() => {}); await until(() => L.calls().some((c) => c.argv[0] === 'kind=transition'), 'the last question'); L.jira.issues[KEY].fields.status.name = 'In progress'; const n = () => L.calls().filter((c) => c.argv[0] === 'kind=transition').length; await until(() => n() > 1, 'the second one'); assert.equal(L.t().state, 'posting'); L.pipe.close(); await until(() => L.t().state !== 'posting', 'the draft to come back'); await wait(300); assert.equal(L.sent().kinds, '-'); assert.equal(L.t().state, 'awaiting-approval'); told(L, true, /closed before this could go out by itself, so nothing was sent/); } finally { L.close(); } });
  await check('closed during the check at the person\'s Post', async () => { const L = await lab({ on: false, team: ANSWERS.ok }); try { await L.run(); L.pipe.editDraft(L.pid, KEY, 'My own words.'); L.say(slow); const r = await asking(L, L.post); assert(!r.ok && /Test Lab was closing/.test(r.error), JSON.stringify(r)); assert.equal(L.sent().kinds, '-'); assert.equal(L.t().state, 'awaiting-approval'); assert.equal(L.d().text, 'My own words.'); } finally { L.close(); } });
  await check('closed during the check of a proposed bug', async () => { const L = await lab({ team: ANSWERS.ok }); try { await L.run(); assert.equal(L.t().state, 'posted'); L.sent(); L.say(slow); fs.writeFileSync(path.join(L.repo, '.achilles', 'defect-confirmations', KEY, `${KEY}-D7.json`), JSON.stringify({ ticket: KEY, 'defect-id': `${KEY}-D7`, verdict: 'bug', actual: bug.summary, evidence: [L.file], recordedAt: L.t().runs.at(-1).endedAt }));
    const r = await asking(L, () => L.pipe.propose(L.pid, KEY, bug)); assert(r.ok && !r.filed && /Test Lab is closing/.test(r.note), JSON.stringify(r)); assert.equal(L.sent().kinds, '-'); told(L, true, /closed before it could be filed by itself/); } finally { L.close(); } });
  await check('closed during the check at Retry', async () => { const L = await lab({ on: false, team: ANSWERS.ok }); try { await L.run(); L.jira.fails.attach = 1; assert((await L.post()).ok); L.sent(); L.jira.issues[KEY].fields.status.name = 'Ready for QA'; fs.writeFileSync(L.file, 'three\n'); L.say(slow); const r = await asking(L, () => L.pipe.retryPost(L.pid, KEY)); assert(!r.ok && /Test Lab was closing/.test(r.error), JSON.stringify(r)); assert.equal(L.sent().kinds, '-'); } finally { L.close(); } });
  for (const how of ['by itself', 'at Post', 'at Retry']) await check(`closed during the proof ${how}`, async () => { const on = how === 'by itself'; const L = await lab({ on, shape: passed, proof: how === 'at Retry' ? { code: 3 } : slow }); try {
    if (on) { const run = L.run(); await until(() => L.proofs().length, 'the proof'); L.pipe.close(); await run; } else { await L.run(); if (how === 'at Retry') { assert((await L.post()).ok); L.sent(); L.prove(slow); } await asking(L, how === 'at Post' ? L.post : () => L.pipe.retryPost(L.pid, KEY), null, path.join(L.dir, 'proof.json')); }
    assert.equal(L.sent().kinds, how === 'at Retry' ? '-' : 'comment attachment', 'neither the move nor what comes after it'); if (on) { assert.equal(L.t().state, 'awaiting-approval'); assert(L.d().move && L.d().pr, 'both still wait'); told(L, true, /closed while this was going out by itself/); } else assert(/not moved: Test Lab was closing/.test(L.t().error) && L.t().posted.writes.some((w) => w.kind === 'move' && !w.ok && w.retry), 'Retry offers it');
  } finally { L.close(); } });
  assert.deepEqual(failed, [], failed.join('\n')); console.log('O4b closed while the check or the proof is being asked: nothing more is sent, and what is left can be sent later');

  // O5 Retry posting: the same order, for what Jira refused; a pull-request comment that may have arrived is never sent again
  for (const [name, act, presses] of [['nothing changed', () => {}, ['attachment']], ['the file is another one, the check says no', (L) => { fs.writeFileSync(L.file, 'three\n'); L.say({ code: 1 }); }, ['-', '-']], ['the check crashes', (L) => { fs.writeFileSync(L.file, 'three\n'); L.say({ code: 139 }); }, ['-']], ['the file has a secret by now', (L) => fs.writeFileSync(L.file, `DB_PASSWORD=${SEC}`), ['-', 'attachment']], ['the check wants a look first', (L) => { fs.writeFileSync(L.file, 'three\n'); L.say(ANSWERS.hold); }, ['-', 'attachment']], ['the ticket was closed', (L) => { L.jira.issues[KEY].fields.status.name = 'Done'; }, ['-']]]) await check(`retry: ${name}`, async () => {
    const L = await lab({ on: false, team: ANSWERS.ok }); try { await L.run(); L.jira.fails.attach = 1; assert((await L.post()).ok); assert.equal(L.sent().kinds, 'issue comment move pr-comment'); L.jira.issues[KEY].fields.status.name = 'Ready for QA'; act(L); for (const [i, want] of presses.entries()) { const r = await L.pipe.retryPost(L.pid, KEY); assert.equal(L.sent().kinds, want, `press ${i + 1}: ${JSON.stringify(r)}`); } } finally { L.close(); } });
  for (const on of [true, false]) await check(`the pull-request comment may have arrived, switches ${on ? 'on' : 'off'}`, async () => { const L = await lab({ on, team: ANSWERS.ok }); try { L.jira.lost.pr = 1; await L.run(); if (!on) assert((await L.post()).ok); assert.equal(L.sent().kinds, ALL, 'GitHub has it, its answer was lost'); const r = await L.pipe.retryPost(L.pid, KEY); assert(!r.ok, JSON.stringify(r)); assert.equal(L.sent().kinds, '-'); } finally { L.close(); } });
  assert.deepEqual(failed, [], failed.join('\n'));
  console.log('O5 Retry posting: a closed ticket, the team\'s no or no answer and an unseen secret keep it here; a pull-request comment that may have arrived is never sent twice');
  fs.rmSync(T, { recursive: true, force: true }); console.log('all posting-order checks passed'); process.exit(0);
})().catch((err) => { console.error(err.message ?? err); process.exit(1); });
