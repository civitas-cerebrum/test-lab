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
