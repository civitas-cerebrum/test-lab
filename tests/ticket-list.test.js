// The ticket list's own rules (renderer/ticket-list.js): order, counts, ages, the reason on a row and the dot. Invented
// tickets only. Run: npm test
const assert = require('node:assert');
const { GROUPS, groupsOf, sinceOf, shortAge, reasonOf, dotOf, nextOf, nth, askedText, waitsForMe, requestsWaiting, askingFirst } = require('../renderer/ticket-list.js');
const ago = (min) => new Date(Date.now() - min * 60e3).toISOString();

// 1 ages: short, never a guess
assert.deepEqual([0.2, 5, 59, 61, 47 * 60, 50 * 60, 9 * 1440].map((m) => shortAge(ago(m))), ['now', '5m', '59m', '1h', '47h', '2d', '9d']); assert.equal(shortAge(null), ''); assert.equal(shortAge('no date'), ''); assert.equal(shortAge(new Date(Date.now() + 90e3).toISOString()), 'now', 'a clock that is a little off');

// 2 what waits for the person: oldest first; the rest in the order it runs, or newest first; counts per title
const T = [
  { key: 'SHOP-1', state: 'needs-you', waiting: { text: 'Which market?', since: ago(40) } }, { key: 'SHOP-2', state: 'needs-you', waiting: { text: 'Allow: npm run seed', since: ago(180) } },
  { key: 'SHOP-3', state: 'awaiting-approval', draft: { at: ago(60) } }, { key: 'SHOP-4', state: 'awaiting-approval', draft: { at: ago(50 * 60) } },
  { key: 'SHOP-5', state: 'queued', queuedAt: ago(9), place: 2 }, { key: 'SHOP-6', state: 'queued', queuedAt: ago(5), place: 1 }, { key: 'SHOP-7', state: 'queued', queuedAt: ago(90) },
  { key: 'SHOP-8', state: 'failed', runs: [{ startedAt: ago(90), endedAt: ago(80) }] }, { key: 'SHOP-9', state: 'stopped', runs: [{ startedAt: ago(20), endedAt: ago(10) }] },
  { key: 'SHOP-10', state: 'posted', posted: { at: ago(3000) }, draft: { verdict: 'fail', at: ago(3010) } }, { key: 'SHOP-11', state: 'posted', posted: { at: ago(30) }, draft: { verdict: 'pass' } },
];
const g = groupsOf(T);
assert.deepEqual(g.map((x) => [x.title, x.tickets.map((t) => t.key).join()]), [['NEEDS YOU', 'SHOP-2,SHOP-1'], ['READY TO POST', 'SHOP-4,SHOP-3'], ['QUEUED', 'SHOP-6,SHOP-5,SHOP-7'], ["DIDN'T FINISH", 'SHOP-9,SHOP-8'], ['POSTED', 'SHOP-11,SHOP-10']]);
assert.deepEqual(groupsOf([{ key: 'A', state: 'posting' }, { key: 'B', state: 'running' }]).map((x) => [x.title, x.tickets[0].key]), [['RUNNING', 'B'], ['POSTING', 'A']], 'one whose results go out is not a run that goes on');
assert(GROUPS.every((x) => x.states.length)); assert.equal(new Set(GROUPS.flatMap((x) => x.states)).size, GROUPS.flatMap((x) => x.states).length, 'every state in one group');
assert.equal(shortAge(sinceOf(T[1])), '3h'); assert.equal(sinceOf({ state: 'running' }), null);
assert.equal(shortAge(sinceOf({ state: 'queued', queuedAt: ago(5000), deferred: { resume: true, since: ago(4) } })), '4m', 'one that was cut off: since then'); assert.equal(shortAge(sinceOf({ state: 'queued', queuedAt: ago(50), deferred: { cause: 'device', since: ago(4) } })), '50m');
assert.equal(shortAge(sinceOf({ state: 'queued', queuedAt: ago(500), decide: 'x', yourTurn: { main: { at: ago(7) } } })), '7m', 'one to decide about: since it came back');
// the groups a state alone does not tell: a ticket to decide about, a post that failed, the team's check
assert.deepEqual(groupsOf([{ key: 'A', state: 'queued', decide: 'It came back again.' }, { key: 'B', state: 'posted', posted: { at: ago(1), writes: [{ kind: 'move', ok: false, retry: true, error: 'busy' }] } }, { key: 'C', state: 'awaiting-approval', draft: { gate: { blocked: { what: 'the comment', why: 'no build' } } } }, { key: 'D', state: 'awaiting-approval', draft: { gate: { hold: 'a price' } } }]).map((x) => [x.title, x.tickets.length]), [['NEEDS YOU', 1], ['POSTING FAILED', 1], ["STOPPED BY THE TEAM'S CHECK", 1], ['LOOK FIRST', 1]]);

// a post of which nothing arrived is no post, whether it can be tried again or not; a move the team's rules keep back is no failure
{ const { groupOf } = require('../renderer/ticket-list.js'); const pr = (o) => ({ kind: 'pr-comment', ok: false, url: 'u', error: 'No GitHub token is saved', retry: false, ...o }); const t = (...writes) => ({ key: 'P', state: 'posted', posted: { at: ago(1), writes } });
  assert.equal(groupOf(t(pr())), 'posting failed'); assert.match(reasonOf(t(pr())), /^Not sent: No GitHub token is saved/); assert.equal(groupOf(t()), 'posted'); assert.equal(groupOf(t(pr(), { kind: 'comment', ok: true })), 'posted'); assert.equal(groupOf(t({ kind: 'move', ok: false, to: 'Done', rule: true, error: 'not a move this stage may make' })), 'posted'); }

// all of what is not done may be there: that is asked, it is no failure; one part that was refused, and it is
{ const { groupOf, postFailed } = require('../renderer/ticket-list.js'); const lost = { kind: 'pr-comment', ok: false, url: 'u', unsure: true, retry: false, error: 'GitHub could not be reached.' }; const t = (...writes) => ({ key: 'P', state: 'posted', draft: { verdict: 'fail' }, posted: { at: ago(1), writes } });
  assert.equal(groupOf(t({ kind: 'comment', ok: true }, lost)), 'may have arrived'); assert.equal(dotOf(t(lost)), 'warn'); assert(waitsForMe(t(lost)) && postFailed(t(lost))); assert.match(reasonOf(t(lost)), /^It may be there: GitHub/);
  assert.equal(groupOf(t(lost, { kind: 'move', ok: false, to: 'Rework', retry: true, error: 'busy' })), 'posting failed'); assert.equal(groupsOf([t(lost)]).map((g) => g.title).join(), 'MAY HAVE ARRIVED');
  const { title } = require('../renderer/post-record.js'); assert.equal(title('P', [lost]), 'P: part of the post may have arrived'); assert.equal(title('P', [lost, { kind: 'move', ok: false, error: 'busy' }]), 'P: posting failed'); }

// the setup and Settings both changed a project (renderer/merge.js): each side's change is kept, also inside a list
{ const { merge3 } = require('../renderer/merge.js'); const acc = (env, label, password = '') => ({ label, username: 'x', env, password }); const was = { notes: 'a', limit: 20, never: ['Done'], accounts: [acc('A', 'One'), acc('B', 'Two')], stages: [{ id: 's1', name: 'Merge' }] };
  const mine = { ...was, notes: 'mine', never: ['Done', 'To Do'], accounts: [acc('A', 'One', 'typed'), acc('B', 'Two'), acc('', 'New here')] }; const stored = { ...was, limit: 30, never: ['Closed', 'Done'], accounts: [acc('A', 'Renamed'), acc('C', 'New there')], stages: [] };
  assert.deepEqual(merge3(was, mine, stored), { notes: 'mine', limit: 30, never: ['Done', 'To Do', 'Closed'], accounts: [acc('A', 'Renamed', 'typed'), acc('', 'New here'), acc('C', 'New there')], stages: [] });
  assert.deepEqual(merge3([], [acc('A', 'Admin')].map((a) => ({ ...a, username: '' })), [acc('A', 'Admin')]), [acc('A', 'Admin')], 'suggested by the folder, filled in in Settings'); assert.deepEqual(merge3([], [{ name: 'Staging', url: 'https://from-the-folder.example.test' }], [{ name: 'Staging', url: 'https://saved.example.test' }]), [{ name: 'Staging', url: 'https://saved.example.test' }], 'a suggestion never replaces what is saved'); assert.equal(merge3([], [acc('A', 'Admin', 'typed')], [acc('A', 'Admin')])[0].password, 'typed'); assert.deepEqual(merge3(was, was, stored), stored); assert.deepEqual(merge3(was, mine, was), mine); assert.equal(merge3({ a: 'x' }, { a: '' }, { a: 'y' }).a, '', 'emptied here: empty'); }

// 3 the reason on the row
assert.equal(reasonOf(T[1]), 'Allow: npm run seed'); assert.equal(reasonOf({ state: 'needs-you' }), 'The run asks something.'); assert.equal(reasonOf({ state: 'queued', decide: 'It came back again.' }), 'It came back again.');
// a ticket that came back: its row, and what the coordinator reads, name the button that is there while another ticket runs
{ const { sessionsBody } = require('../src/coordinator.js'); const told = (t, st) => sessionsBody([{ name: 'Web shop', status: { tickets: [t], ...st } }]).projects[0].tickets[0].needsOwner;
  for (const [state, end] of [['queued', 'remove it from the queue.'], ['posted', 'leave it as it is.']]) { const t = { key: 'SHOP-1', state, decide: `SHOP-1 came back again. Run test, or ${end}` }; const add = `SHOP-1 came back again. Add to queue, or ${end}`;
    assert.equal(reasonOf(t), t.decide); assert.equal(reasonOf(t, 'SHOP-2'), add); assert.equal(told(t, { active: null }), t.decide); assert.equal(told(t, { active: { key: 'SHOP-2' } }), add); assert.equal(told(t, { active: null, asking: 'SHOP-2' }), add, 'the team is asked whether another one may start'); } }
assert.equal(reasonOf({ state: 'awaiting-approval', draft: { warnings: ['The comment has a local file path.', 'x'] }, hold: ['The checks flagged this draft, so it waits for you although Test Lab may send some of it on its own.'] }), 'The comment has a local file path. (+1 more)', 'the check that flagged it, not that one did');
assert.equal(reasonOf({ state: 'awaiting-approval', draft: { warnings: [] }, hold: ['"Badge" waits for you: no confirmation.'] }), '"Badge" waits for you: no confirmation.'); assert.equal(reasonOf({ state: 'awaiting-approval', draft: {}, error: 'Test Lab was closed while it was posting.' }), 'Test Lab was closed while it was posting.'); assert.equal(reasonOf({ state: 'awaiting-approval', draft: {} }), '', 'a draft that only waits for its approval says nothing more'); assert.equal(reasonOf({ state: 'posted' }), '');
assert.equal(reasonOf({ state: 'posted', posted: { writes: [{ kind: 'move', ok: false, retry: true, error: 'Jira was busy' }] } }), 'Not sent: Jira was busy'); assert.equal(reasonOf({ state: 'awaiting-approval', draft: { gate: { hold: 'a price is named' } } }), 'a price is named');

// 4 the dot of a posted ticket is its verdict's
assert.deepEqual(['pass', 'fail', 'blocked', undefined].map((v) => dotOf({ state: 'posted', draft: { verdict: v } })), ['pass', 'fail', 'warn', 'idle']); assert.equal(dotOf({ state: 'running' }), 'run'); assert.equal(dotOf({ state: 'failed' }), 'fail'); assert.equal(dotOf({ state: 'stopped' }), 'idle', 'the person stopped it: no failure');

// 5 the header's links: the oldest first, then the next, round again; from anywhere else the oldest
const list = g[0].tickets; assert.equal(nextOf(list, null).key, 'SHOP-2'); assert.equal(nextOf(list, 'SHOP-2').key, 'SHOP-1'); assert.equal(nextOf(list, 'SHOP-1').key, 'SHOP-2'); assert.equal(nextOf([], 'SHOP-1'), null);

// 6 a place in the queue, and ▶ while another ticket runs
assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 103, 111].map(nth), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '103rd', '111th']); assert.equal(askedText('SHOP-1', false), 'Run after SHOP-1'); assert.equal(askedText('SHOP-1', true), 'Continue after SHOP-1');

// 7 what the coordinator asks for in Jira waits for the person too: on the row beside the ticket's own reason, oldest ticket first
{ const r = (state, min, o = {}) => ({ id: `r${min}`, state, takenAt: ago(min), action: 'comment', text: 'x', ...o });
  assert.equal(reasonOf({ state: 'posted', requests: [r('waiting', 5)] }), 'The coordinator asks to comment'); assert.equal(reasonOf({ state: 'posted', requests: [r('waiting', 5, { action: 'both', to: 'Tested' })] }), 'The coordinator asks to comment and move it to Tested');
  { const both = (writes, o = {}) => reasonOf({ state: 'posted', requests: [r('waiting', 5, { action: 'both', to: 'Tested', writes, ...o })] }); const sent = { kind: 'comment', ok: true }; const file = { attachments: [{ path: '/a.png' }] };
    assert.equal(both([sent]), 'The coordinator asks to move it to Tested', 'the comment is there already'); assert.equal(both([{ kind: 'comment', ok: false }]), 'The coordinator asks to comment and move it to Tested');
    assert.equal(both([sent], file), 'The coordinator asks to attach files and move it to Tested'); assert.equal(both([sent, { kind: 'attachment', path: '/a.png', ok: true }], file), 'The coordinator asks to move it to Tested'); }
  assert.equal(reasonOf({ state: 'skipped', requests: [r('waiting', 5, { action: 'move', to: 'Rework' }), r('waiting', 4)] }), 'The coordinator asks to move it to Rework (+1 more)'); assert.equal(reasonOf({ state: 'posted', requests: [r('done', 5), r('declined', 4), r('refused', 3)] }), '', 'what is over waits for nobody');
  assert.equal(reasonOf({ state: 'awaiting-approval', draft: { warnings: ['Too long.'] }, requests: [r('waiting', 5)] }), 'Too long. (+1 more)'); assert.equal(reasonOf({ state: 'awaiting-approval', draft: {}, requests: [r('waiting', 5)] }), 'The coordinator asks to comment');
  assert(waitsForMe({ state: 'posted', requests: [r('waiting', 5)] }) && !waitsForMe({ state: 'posted', requests: [r('done', 5)] })); assert.equal(requestsWaiting({ requests: [r('waiting', 1), r('sending', 1), r('done', 1)] }).length, 2); assert.deepEqual(askingFirst([{ key: 'A', requests: [r('done', 90), r('waiting', 5)] }, { key: 'B' }, { key: 'C', requests: [r('waiting', 9)] }]).map((t) => t.key), ['C', 'A']); }
// a page can ask about a ticket that is not on the list, or not yet
assert.equal(waitsForMe(null), false); assert.equal(waitsForMe(undefined), false);
console.log('all ticket-list checks passed');
