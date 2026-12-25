// A project's state as a busy day leaves it, for the inbox checks: questions, drafts, a queue, runs that did not finish
// and posted tickets of different ages. Everything is invented. seed(userdata): writes it over the project of the studio
// step's data; issues(jira): the tickets the stand-in Jira has to know.
const fs = require('node:fs'); const path = require('node:path'); const { draftSha } = require('../../src/product/pipeline.js');
const ago = (min) => new Date(Date.now() - min * 60e3).toISOString();
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const NAMES = {
  601: '[Web] Loyalty points are shown before the order is placed', 602: '[Web] The delivery note keeps its line breaks', 603: '[Web] A voucher and a loyalty discount together',
  611: '[Web] The basket total after a voucher is removed', 612: '[Web] Search keeps the chosen category', 613: '[Web] Receipt shows the delivery slot', 614: '[Web] Stars on the product card', 615: '[Web] Stars on the product page',
  621: '[Web] Order again from the history', 622: '[Web] Gift wrap can be chosen per item', 623: '[Web] Wish list on the product page',
  631: '[Web] Sign in with a saved passkey', 632: '[Web] Stock is checked at the last step', 641: '[Web] Address suggestions', 642: '[Web] Free delivery above fifty', 643: '[Web] Two parcels in one order',
};
const COMMENT = ['**Failed:** the total keeps the voucher after it is removed.', '', '## What was checked', '', '| Step | Expected | Seen |', '|---|---|---|', '| Remove the voucher | 42.00 | 37.00 |', '| Reload the basket | 42.00 | 42.00 |', '', '- Build 4242424, staging, **Chrome**', '- The order itself is charged `42.00`', '', ...Array.from({ length: 14 }, (_, i) => `${i + 1 === 1 ? 'The same steps were repeated' : 'Repeated'} with basket ${i + 1}: the total is right again after a reload.\n`)].join('\n');
function issues(jira) { for (const [n, summary] of Object.entries(NAMES)) jira.issues[`SHOP-${n}`] ??= { ...JSON.parse(JSON.stringify(jira.issues['SHOP-101'])), key: `SHOP-${n}`, fields: { ...JSON.parse(JSON.stringify(jira.issues['SHOP-101'].fields)), summary, status: { name: 'In Review' } } }; }
function seed(userdata, repo, { twins = false } = {}) { // twins: two drafts that are the same word for word
  const pf = path.join(userdata, 'projects.json'); const pj = JSON.parse(fs.readFileSync(pf, 'utf8')); pj.projects = pj.projects.slice(0, 1); const p = pj.projects[0]; pj.active = p.id;
  delete p.workflow.permissions; Object.assign(p.workflow, { jql: '', trigger: ['Nothing yet'], types: ['Story'], posts: { comment: true, defects: true, move: false, pr: false } }); p.notes = ''; p.stages = []; p.agent = { ...p.agent, autonomy: 'autonomous', budgetUsd: 0 }; p.practices.defects = { ...p.practices.defects, mode: 'issue', issueType: 'Bug', linkType: 'Relates' };
  fs.writeFileSync(pf, JSON.stringify(pj)); const vf = path.join(userdata, 'vault.json'); const v = JSON.parse(fs.readFileSync(vf, 'utf8')); for (const k of Object.keys(v)) if (k.startsWith('permissions:')) delete v[k]; fs.writeFileSync(vf, JSON.stringify(v));
  // no coordinator session, whatever an earlier step left in the workspace: Test Lab's own runner picks the tickets
  fs.writeFileSync(path.join(userdata, 'coordinator-settings.json'), JSON.stringify({ keepRunning: false, watcher: false }));
  const dir = path.join(userdata, 'projects', p.id); fs.rmSync(path.join(userdata, 'projects'), { recursive: true, force: true }); fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  const tickets = {}; const add = (n, state, o = {}) => { const key = `SHOP-${n}`; tickets[key] = { key, summary: NAMES[n], status: 'In Review', type: 'Story', assignee: 'Tess Tester', stage: 'main', stageName: 'Test', state, queuedAt: ago(5000), runs: [], history: [], manual: true, ...o }; return tickets[key]; };
  const run = (n, min, o = {}) => ({ id: `SHOP-${n}-seed${n}`, startedAt: ago(min + 9), endedAt: ago(min), sessionId: `demo-seed-${n}`, stage: 'main', cost: 0.4, ...o });
  const asks = (n, min, requests) => add(n, 'needs-you', { runs: [run(n, min, { open: true, verdict: null })], parked: { at: ago(min - 1), runId: `SHOP-${n}-seed${n}`, requests: requests.map((x, i) => ({ id: `SHOP-${n}-seed${n}:r${i + 1}`, at: ago(min), ...x })) } });
  const opt = (...l) => l.map((label) => ({ label, description: '' }));
  asks(601, 190, [{ kind: 'permission', tool: 'Bash', text: 'Seed staging with a test order · npm run seed:staging -- --market uk --items 3 --with-voucher --keep' }]);
  asks(602, 42, [{ kind: 'question', questions: [{ question: 'Which market should the delivery note be checked in?', header: '', multi: false, options: opt('UK', 'Netherlands') }] }]);
  asks(603, 12, [{ kind: 'question', questions: [{ question: 'Which voucher?', header: '', multi: false, options: opt('Ten percent', 'Five off') }, { question: 'Which discounts should be combined?', header: '', multi: true, options: opt('Loyalty', 'Staff', 'Student') }, { question: 'Which basket size?', header: '', multi: false, options: [] }] }]);
  const draft = (n, min, verdict, o = {}) => {
    const out = path.join(dir, 'out', `SHOP-${n}-seed${n}`); fs.mkdirSync(out, { recursive: true });
    const attachments = (o.files ?? []).map((name) => { const f = path.join(out, name); fs.writeFileSync(f, PNG); return { path: f, name, size: PNG.length }; });
    const bugs = (o.bugs ?? []).map((title, i) => ({ title, severity: i ? 'low' : 'medium', id: `D${i + 1}`, body: `Steps:\n\n1. Add an item.\n2. Remove the voucher.\n\nExpected: the total is **42.00**.\nActual: it is 37.00.` }));
    const t = add(n, 'awaiting-approval', { runs: [run(n, min, { verdict })], draft: { text: o.text ?? `✓ Passed: works as described (SHOP-${n}).`, defects: bugs.map((b) => ({ type: 'Bug', summary: b.title, body: `${b.body}\n\nSeverity: ${b.severity}\n\nFound while testing SHOP-${n}.`, parent: null, labels: [], link: 'Relates', severity: b.severity, defect: b.id })), attachments, move: null, pr: null, warnings: o.warnings ?? [], notes: [], doubts: { comment: [], pr: [] }, verdict, summary: 'Seeded.', bugs, at: ago(min), runId: `SHOP-${n}-seed${n}`, stage: 'main', stageName: 'Test', } }); t.draft.sha = draftSha(t.draft); return t;
  };
  draft(613, 65, 'pass'); draft(611, 50 * 60, 'fail', { text: COMMENT, bugs: ['The total keeps the voucher after it is removed', 'The voucher field keeps the old code'], files: ['basket-before.png', 'basket-after.png', 'reload.png'] }); draft(612, 5 * 60, 'pass', { warnings: ['The comment names a person: Tess.'] });
  if (twins) for (const n of [614, 615]) draft(n, 30, 'pass', { text: '✓ Passed: works as described.' });
  add(621, 'queued', { queuedAt: ago(30) }); add(622, 'queued', { queuedAt: ago(20) });
  add(631, 'failed', { runs: [run(631, 100)], error: 'The run ended without a verdict.' }); add(632, 'stopped', { runs: [run(632, 25)], error: 'Stopped by you.' });
  const posted = (n, min, verdict) => add(n, 'posted', { runs: [run(n, min + 5, { verdict })], draft: { text: `Posted (${verdict}).`, verdict, summary: 'Seeded.', bugs: [], defects: [], attachments: [], at: ago(min + 5) }, posted: { url: 'https://example.invalid/browse/x', at: ago(min), sha: 'x', movedTo: null, auto: false, status: 'In Review', writes: [{ kind: 'comment', ok: true }] } });
  posted(642, 3 * 60, 'pass'); posted(641, 3 * 1440, 'fail'); posted(643, 9 * 1440, 'blocked');
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ on: false, lastPoll: ago(17), lastError: null, told: {}, tickets }));
  return { pid: p.id };
}
module.exports = { seed, issues, COMMENT };
