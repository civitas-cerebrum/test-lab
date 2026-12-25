// The ticket list's own rules (renderer/ticket-list.js): order, counts, ages, the reason on a row, the dot, and why a
// queued ticket waits. Invented tickets only. Run: npm test
const assert = require('node:assert');
const { GROUPS, groupsOf, sinceOf, shortAge, reasonOf, dotOf, nextOf, waitWords, askedText } = require('../renderer/ticket-list.js');
const ago = (min) => new Date(Date.now() - min * 60e3).toISOString();
const q = (id, at, x) => ({ id, at, ...x }); const ask = (text) => ({ kind: 'question', questions: [{ question: text, options: [] }] });

// 1 ages: short, never a guess
assert.deepEqual([0.2, 5, 59, 61, 47 * 60, 50 * 60, 9 * 1440].map((m) => shortAge(ago(m))), ['now', '5m', '59m', '1h', '47h', '2d', '9d']); assert.equal(shortAge(null), ''); assert.equal(shortAge('no date'), ''); assert.equal(shortAge(new Date(Date.now() + 90e3).toISOString()), 'now', 'a clock that is a little off');

// 2 what waits for the person: oldest first; the rest in the order it runs, or newest first; counts per title
const T = [
  { key: 'SHOP-1', state: 'needs-you', parked: { at: ago(3), requests: [q('a', ago(40), ask('Which market?'))] } }, { key: 'SHOP-2', state: 'needs-you' },
  { key: 'SHOP-3', state: 'awaiting-approval', draft: { at: ago(60) } }, { key: 'SHOP-4', state: 'awaiting-approval', draft: { at: ago(50 * 60) } },
  { key: 'SHOP-5', state: 'queued', queuedAt: ago(9), turn: { place: 2 } }, { key: 'SHOP-6', state: 'queued', queuedAt: ago(5), turn: { place: 1 } }, { key: 'SHOP-7', state: 'queued', queuedAt: ago(90), turn: { place: null } },
  { key: 'SHOP-8', state: 'failed', runs: [{ startedAt: ago(90), endedAt: ago(80) }] }, { key: 'SHOP-9', state: 'stopped', runs: [{ startedAt: ago(20), endedAt: ago(10) }] },
  { key: 'SHOP-10', state: 'posted', posted: { at: ago(3000) }, draft: { verdict: 'fail', at: ago(3010) } }, { key: 'SHOP-11', state: 'posted', posted: { at: ago(30) }, draft: { verdict: 'pass' } },
];
const active = { key: 'SHOP-2', requests: [q('b', ago(180), { kind: 'permission', tool: 'Bash', text: 'npm run seed' }), q('c', ago(2), ask('And then?'))] };
const g = groupsOf(T, active);
assert.deepEqual(g.map((x) => [x.title, x.tickets.map((t) => t.key).join()]), [['NEEDS YOU', 'SHOP-2,SHOP-1'], ['READY TO POST', 'SHOP-4,SHOP-3'], ['QUEUED', 'SHOP-6,SHOP-5,SHOP-7'], ["DIDN'T FINISH", 'SHOP-9,SHOP-8'], ['POSTED', 'SHOP-11,SHOP-10']]);
assert(GROUPS.every((x) => x.states.length)); assert.equal(new Set(GROUPS.flatMap((x) => x.states)).size, GROUPS.flatMap((x) => x.states).length, 'every state in one group');
assert.equal(shortAge(sinceOf(T[1], active)), '3h', 'since the oldest open question'); assert.equal(shortAge(sinceOf(T[0], active)), '40m', 'not since it was set aside'); assert.equal(sinceOf({ state: 'running' }), null);
assert.equal(shortAge(sinceOf({ state: 'queued', queuedAt: ago(5000), wait: { resume: true, since: ago(4) } })), '4m', 'one that was answered: since then'); assert.equal(shortAge(sinceOf({ state: 'queued', queuedAt: ago(50), wait: { cause: 'device', since: ago(4) } })), '50m');
// a question that was answered counts no longer
assert.equal(shortAge(sinceOf({ key: 'X-1', state: 'needs-you', parked: { at: ago(1), requests: [{ ...q('a', ago(99), ask('Old?')), answer: {} }, q('b', ago(20), ask('New?'))] } }, null)), '20m');

// 3 the reason on the row
assert.equal(reasonOf(T[1], active), 'Allow: npm run seed (+1 more)'); assert.equal(reasonOf(T[0], active), 'Which market?');
assert.equal(reasonOf({ key: 'X-1', state: 'needs-you', parked: { requests: [q('a', ago(1), { kind: 'question', questions: [{ question: 'One?' }, { question: 'Two?' }, { question: 'Three?' }] })] } }, null), 'One? (+2 more)');
assert.equal(reasonOf({ state: 'awaiting-approval', draft: { warnings: ['The comment has a local file path.', 'x'] }, hold: ['The checks flagged this draft, so it waits for you although Test Lab may send some of it on its own.'] }), 'The comment has a local file path. (+1 more)', 'the check that flagged it, not that one did');
assert.equal(reasonOf({ state: 'awaiting-approval', draft: { warnings: [] }, hold: ['"Badge" waits for you: no confirmation.'] }), '"Badge" waits for you: no confirmation.'); assert.equal(reasonOf({ state: 'awaiting-approval', draft: {}, error: 'Test Lab was closed while it was posting.' }), 'Test Lab was closed while it was posting.'); assert.equal(reasonOf({ state: 'awaiting-approval', draft: {} }), '', 'a draft that only waits for its approval says nothing more'); assert.equal(reasonOf({ state: 'posted' }), '');

// 4 the dot of a posted ticket is its verdict's
assert.deepEqual(['pass', 'fail', 'blocked', undefined].map((v) => dotOf({ state: 'posted', draft: { verdict: v } })), ['pass', 'fail', 'warn', 'idle']); assert.equal(dotOf({ state: 'running' }), 'run'); assert.equal(dotOf({ state: 'failed' }), 'fail'); assert.equal(dotOf({ state: 'stopped' }), 'idle', 'the person stopped it: no failure');

// 5 the header's links: the oldest first, then the next, round again; from anywhere else the oldest
const list = g[0].tickets; assert.equal(nextOf(list, null).key, 'SHOP-2'); assert.equal(nextOf(list, 'SHOP-2').key, 'SHOP-1'); assert.equal(nextOf(list, 'SHOP-1').key, 'SHOP-2'); assert.equal(nextOf([], 'SHOP-1'), null);

// 6 why a queued ticket waits: [reason, what ▶ does or what happens then]
const w = (turn, t = {}) => { const x = waitWords({ key: 'SHOP-5', state: 'queued', ...t, turn: { starts: false, place: null, asked: false, after: null, asks: false, held: null, on: false, picker: null, ...turn } }); return [x.reason, x.then]; };
assert.deepEqual(w({}), ['Auto-run is off.', '▶ starts it.']);
assert.deepEqual(w({ after: 'SHOP-1' }), ['Auto-run is off.', '▶ runs it after SHOP-1.']);
assert.deepEqual(w({ starts: true, place: 1, after: 'SHOP-1', on: true }), ['Starts after SHOP-1.', '']);
assert.deepEqual(w({ starts: true, place: 1, asked: true, after: 'SHOP-1', asks: true }), ['Starts after SHOP-1, which needs your answer.', '']);
assert.deepEqual(w({ starts: true, place: 3, after: 'SHOP-1', on: true }), ['3rd in the queue. SHOP-1 is running.', '']); assert.match(w({ starts: true, place: 12, on: true })[0], /^12th in the queue/); assert.match(w({ starts: true, place: 22, on: true })[0], /^22nd/);
assert.deepEqual(w({ on: true, picker: 'QA Loop' }), ['QA Loop picks the next ticket.', '▶ starts it here.']); assert.deepEqual(w({ on: true, picker: 'QA Loop', after: 'SHOP-1' }), ['QA Loop picks the next ticket.', '▶ runs it here after SHOP-1.']);
assert.deepEqual(w({ held: 'SHOP-5 is held by QA Loop', starts: true, place: 1, asked: true }), ['SHOP-5 is held by QA Loop.', 'It starts by itself when that is over.']); assert.deepEqual(w({ held: 'SHOP-5 is held by QA Loop' }), ['SHOP-5 is held by QA Loop.', 'When that is over, ▶ starts it.']);
// what the pipeline waits for, with its end; an old error is no reason
assert.deepEqual(w({ starts: true, place: 1, on: true }, { wait: { cause: 'device', reason: 'The phone is in use.', resume: true } }), ['The phone is in use.', 'It continues where it stopped when that is over; other tickets go on.']);
assert.deepEqual(w({ starts: true, place: 1, on: true }, { wait: { cause: 'limit', reason: 'The limit is reached.' } }), ['The limit is reached.', 'It starts by itself when that is over; until then no ticket runs.']);
assert.deepEqual(w({}, { wait: { cause: 'device', reason: 'The phone is in use.' } }), ['The phone is in use.', 'Auto-run is off, so it waits for you: ▶ starts it.']);
assert.deepEqual(w({ starts: true, place: 1, asked: true, after: 'SHOP-1' }, { wait: { cause: 'answered', reason: 'Answered. The run continues when it is its turn.', resume: true } }), ['Answered. It continues after SHOP-1.', '']);
assert.equal(w({ starts: true, place: 1, asked: true, after: 'SHOP-1', asks: true }, { wait: { cause: 'continue', reason: 'It continues when it is its turn.', resume: true } })[0], 'It continues after SHOP-1, which needs your answer.', 'Continue, pressed during another run');
assert.deepEqual(w({}, { error: 'SHOP-5 is held by QA Loop' }), ['Auto-run is off.', '▶ starts it.'], 'a hold that is over is not the reason');
assert.equal(askedText('SHOP-1', false), 'Run after SHOP-1');

// 7 what the coordinator asks for in Jira waits for the person too: on the row beside the ticket's own reason, oldest ticket first
{ const { requestsWaiting, askingFirst } = require('../renderer/ticket-list.js'); const r = (state, min, o = {}) => ({ id: `r${min}`, state, takenAt: ago(min), action: 'comment', text: 'x', ...o });
  assert.equal(reasonOf({ state: 'posted', requests: [r('waiting', 5)] }), 'The coordinator asks to comment'); assert.equal(reasonOf({ state: 'posted', requests: [r('waiting', 5, { action: 'both', to: 'Tested' })] }), 'The coordinator asks to comment and move it to Tested');
  assert.equal(reasonOf({ state: 'skipped', requests: [r('waiting', 5, { action: 'move', to: 'Rework' }), r('waiting', 4)] }), 'The coordinator asks to move it to Rework (+1 more)'); assert.equal(reasonOf({ state: 'posted', requests: [r('done', 5), r('declined', 4), r('refused', 3)] }), '', 'what is over waits for nobody');
  assert.equal(reasonOf({ state: 'awaiting-approval', draft: { warnings: ['Too long.'] }, requests: [r('waiting', 5)] }), 'Too long. (+1 more)'); assert.equal(reasonOf({ state: 'awaiting-approval', draft: {}, requests: [r('waiting', 5)] }), 'The coordinator asks to comment');
  assert.equal(requestsWaiting({ requests: [r('waiting', 1), r('sending', 1), r('done', 1)] }).length, 2); assert.deepEqual(askingFirst([{ key: 'A', requests: [r('done', 90), r('waiting', 5)] }, { key: 'B' }, { key: 'C', requests: [r('waiting', 9)] }]).map((t) => t.key), ['C', 'A']); }
console.log('all ticket-list checks passed');
