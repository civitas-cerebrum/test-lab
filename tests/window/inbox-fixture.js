// A project's state as a busy day leaves it, for the inbox checks: tickets to decide about, drafts, a queue, runs that did not finish
// and posted tickets of different ages. Everything is invented. seed(userdata): writes it over the project of the studio
// step's data; issues(jira): the tickets the stand-in Jira has to know.
const fs = require('node:fs'); const path = require('node:path'); const { draftSha } = require('../../src/product/pipeline.js');
const ago = (min) => new Date(Date.now() - min * 60e3).toISOString();
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const NAMES = {
  601: '[Web] Loyalty points are shown before the order is placed', 602: '[Web] The delivery note keeps its line breaks', 603: '[Web] A voucher and a loyalty discount together',
  611: '[Web] The basket total after a voucher is removed', 612: '[Web] Search keeps the chosen category', 613: '[Web] Receipt shows the delivery slot', 614: '[Web] Stars on the product card', 615: '[Web] Stars on the product page',
  621: '[Web] Order again from the history', 622: '[Web] Gift wrap can be chosen per item', 623: '[Web] Wish list on the product page',
  616: '[Web] The gift note is printed', 617: '[Web] The gift note is mailed',
  631: '[Web] Sign in with a saved passkey', 632: '[Web] Stock is checked at the last step', 641: '[Web] Address suggestions', 642: '[Web] Free delivery above fifty', 643: '[Web] Two parcels in one order',
};
const COMMENT = ['**Failed:** the total keeps the voucher after it is removed.', '', '## What was checked', '', '| Step | Expected | Seen |', '|---|---|---|', '| Remove the voucher | 42.00 | 37.00 |', '| Reload the basket | 42.00 | 42.00 |', '', '- Build 4242424, staging, **Chrome**', '- The order itself is charged `42.00`', '', ...Array.from({ length: 14 }, (_, i) => `${i + 1 === 1 ? 'The same steps were repeated' : 'Repeated'} with basket ${i + 1}: the total is right again after a reload.\n`)].join('\n');
function issues(jira) { for (const [n, summary] of Object.entries(NAMES)) jira.issues[`SHOP-${n}`] ??= { ...JSON.parse(JSON.stringify(jira.issues['SHOP-101'])), key: `SHOP-${n}`, fields: { ...JSON.parse(JSON.stringify(jira.issues['SHOP-101'].fields)), summary, status: { name: 'In Review' } } }; }
function seed(userdata, repo, { twins = false, pull = false, unknown = false } = {}) { // twins: two drafts that are the same word for word; pull: one with a comment for a pull request; unknown: two posted ones, no part of which had an answer
  const pf = path.join(userdata, 'projects.json'); const pj = JSON.parse(fs.readFileSync(pf, 'utf8')); pj.projects = pj.projects.slice(0, 1); const p = pj.projects[0]; pj.active = p.id;
  delete p.workflow.permissions; Object.assign(p.workflow, { jql: '', trigger: ['Nothing yet'], types: ['Story'], posts: { comment: true, defects: true, move: false, pr: false } }); p.notes = ''; p.stages = []; p.agent = { ...p.agent, autonomy: 'autonomous', budgetUsd: 0 }; p.practices.defects = { ...p.practices.defects, mode: 'issue', issueType: 'Bug', linkType: 'Relates' };
  fs.writeFileSync(pf, JSON.stringify(pj)); const vf = path.join(userdata, 'vault.json'); const v = JSON.parse(fs.readFileSync(vf, 'utf8')); for (const k of Object.keys(v)) if (k.startsWith('permissions:')) delete v[k]; fs.writeFileSync(vf, JSON.stringify(v));
  // no coordinator session, whatever an earlier step left in the workspace: Test Lab's own runner picks the tickets
  fs.writeFileSync(path.join(userdata, 'coordinator-settings.json'), JSON.stringify({ keepRunning: false, watcher: false }));
  const dir = path.join(userdata, 'projects', p.id); fs.rmSync(path.join(userdata, 'projects'), { recursive: true, force: true }); fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  const tickets = {}; const add = (n, state, o = {}) => { const key = `SHOP-${n}`; tickets[key] = { key, summary: NAMES[n], status: 'In Review', type: 'Story', assignee: 'Tess Tester', stage: 'main', stageName: 'Test', state, queuedAt: ago(5000), runs: [], history: [], manual: true, ...o }; return tickets[key]; };
  const run = (n, min, o = {}) => ({ id: `SHOP-${n}-seed${n}`, startedAt: ago(min + 9), endedAt: ago(min), sessionId: `demo-seed-${n}`, stage: 'main', cost: 0.4, ...o });
  // tickets that came back and wait for the person's word: the list has them under NEEDS YOU without a session behind them
  const back = (n, min, why, text) => add(n, 'queued', { manual: false, queuedAt: ago(min), runs: [run(n, min + 60, { verdict: 'pass' })], yourTurn: { main: { why, text, at: ago(min) } } });
  back(601, 190, 'again', `SHOP-601 came back again 2 hours after its last test. A rule in Jira may be sending it back. Run test, or take it off the list.`);
  back(602, 42, 'app', 'An automation in Jira moved SHOP-602 back to "In Review" right after Test Lab had moved it. Run test, or take it off the list.');
  back(603, 12, 'again', 'SHOP-603 came back again less than an hour after its last test. Run test, or take it off the list.');
  const draft = (n, min, verdict, o = {}) => {
    const out = path.join(dir, 'out', `SHOP-${n}-seed${n}`); fs.mkdirSync(out, { recursive: true });
    const attachments = (o.files ?? []).map((name) => { const f = path.join(out, name); fs.writeFileSync(f, PNG); return { path: f, name, size: PNG.length }; });
    const bugs = (o.bugs ?? []).map((title, i) => ({ title, severity: i ? 'low' : 'medium', id: `D${i + 1}`, body: `Steps:\n\n1. Add an item.\n2. Remove the voucher.\n\nExpected: the total is **42.00**.\nActual: it is 37.00.` }));
    const t = add(n, 'awaiting-approval', { runs: [run(n, min, { verdict })], draft: { text: o.text ?? `✓ Passed: works as described (SHOP-${n}).`, defects: bugs.map((b) => ({ type: 'Bug', summary: b.title, body: `${b.body}\n\nSeverity: ${b.severity}\n\nFound while testing SHOP-${n}.`, parent: null, labels: [], link: 'Relates', severity: b.severity, defect: b.id })), attachments, move: null, pr: o.pr ?? null, warnings: o.warnings ?? [], notes: [], doubts: { comment: [], pr: [] }, verdict, summary: 'Seeded.', bugs, at: ago(min), runId: `SHOP-${n}-seed${n}`, stage: 'main', stageName: 'Test', } }); t.draft.sha = draftSha(t.draft); return t;
  };
  draft(613, 65, 'pass'); draft(611, 50 * 60, 'fail', { text: COMMENT, bugs: ['The total keeps the voucher after it is removed', 'The voucher field keeps the old code'], files: ['basket-before.png', 'basket-after.png', 'reload.png'] }); draft(612, 5 * 60, 'pass', { pr: pull ? { url: 'https://github.com/example-shop/web/pull/7', text: 'Checked on the branch: works.' } : null, warnings: ['The comment names a person: Tess.'] });
  if (twins) for (const n of [614, 615]) draft(n, 30, 'pass', { text: '✓ Passed: works as described.' });
  add(621, 'queued', { queuedAt: ago(30) }); add(622, 'queued', { queuedAt: ago(20) });
  add(631, 'failed', { runs: [run(631, 100)], error: 'The run ended without a verdict.' }); add(632, 'stopped', { runs: [run(632, 25)], error: 'Stopped by you.' });
  const posted = (n, min, verdict) => add(n, 'posted', { runs: [run(n, min + 5, { verdict })], draft: { text: `Posted (${verdict}).`, verdict, summary: 'Seeded.', bugs: [], defects: [], attachments: [], at: ago(min + 5) }, posted: { url: 'https://example.invalid/browse/x', at: ago(min), sha: 'x', movedTo: null, auto: false, status: 'In Review', writes: [{ kind: 'comment', ok: true }] } });
  posted(642, 3 * 60, 'pass'); posted(641, 3 * 1440, 'fail'); posted(643, 9 * 1440, 'blocked');
  if (unknown) for (const n of [616, 617]) { const at = ago(50 * 60); const file = path.join(dir, 'out', `gift-${n}.png`); fs.writeFileSync(file, PNG); const lost = (kind, o) => ({ kind, ok: false, unsure: true, tried: at, of: at, error: 'No answer came, so it may be there.', ...o });
    posted(n, 50 * 60, 'fail'); const t = tickets[`SHOP-${n}`]; Object.assign(t.draft, { at, runId: t.runs[0].id, pr: { url: 'https://github.com/example-shop/web/pull/9', text: 'Fails on the branch.' } }); Object.assign(t.posted, { at, writes: [lost('comment', { text: t.draft.text, retry: true }), lost('defect', { title: 'The note loses its line breaks', retry: false }), lost('link', { key: 'SHOP-101', type: 'Relates', retry: true }), lost('attachment', { name: `gift-${n}.png`, path: file, retry: true }), lost('move', { to: 'Rework', retry: true }), lost('pr-comment', { url: t.draft.pr.url, retry: false })] });
    // one routine question answered by Test Lab; on the second ticket also what an earlier version put among those
    t.answers = [{ id: `r${n}`, at, runId: t.runs[0].id, kind: 'wait-longer', list: [{ question: 'Wait longer for the build?', answer: 'Yes, wait' }], why: 'it is one of the fixed questions' }, ...(n === 617 ? [{ id: 'defect|||||an older bug|', there: true }] : [])]; }
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ on: false, lastPoll: ago(17), lastError: null, told: {}, tickets }));
  return { pid: p.id };
}
module.exports = { seed, issues, COMMENT };
