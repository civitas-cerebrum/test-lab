// The ticket list's rules, in one place for the list, the header's links and the ticket's page: which group a ticket is
// in, their order, how long one waits, why it waits, and its dot. Loaded by the window (a plain script) and by the
// checks (CommonJS).
(function (root) {
  const GROUPS = [
    { title: 'NEEDS YOU', states: ['needs-you'], order: 'oldest' }, { title: 'READY TO POST', states: ['awaiting-approval'], order: 'oldest' },
    { title: 'RUNNING', states: ['running', 'posting'] }, { title: 'PAUSED', states: ['paused'] }, { title: 'QUEUED', states: ['queued'], order: 'turn' },
    { title: "DIDN'T FINISH", states: ['failed', 'interrupted', 'stopped'], order: 'newest' }, { title: 'POSTED', states: ['posted'], order: 'newest' },
    { title: 'NOT POSTED', states: ['rejected'] }, { title: 'REMOVED FROM QUEUE', states: ['removed'] }, { title: 'OUT OF SCOPE', states: ['skipped'] },
  ];
  // what the ticket's run asks and nobody answered yet: of the run in progress, or of one set aside
  const openAsks = (t, active) => (active?.key === t.key && active.requests?.length ? active.requests : (t.parked?.requests ?? []).filter((q) => !q.answer));
  const oldest = (l) => l.filter(Boolean).sort()[0] ?? null;
  // since when a ticket waits (or is posted, or ended), or null where that says nothing
  function sinceOf(t, active = null) {
    if (t.state === 'needs-you') return oldest(openAsks(t, active).map((q) => q.at)) ?? t.parked?.at ?? null;
    if (t.state === 'awaiting-approval') return t.draft?.at ?? null;
    if (t.state === 'queued') return (t.wait?.resume ? t.wait.since : null) ?? t.queuedAt ?? null; // one that was cut off or answered: since then
    if (t.state === 'posted') return t.posted?.at ?? null;
    if (['failed', 'interrupted', 'stopped', 'paused'].includes(t.state)) return t.runs?.at(-1)?.endedAt ?? t.runs?.at(-1)?.startedAt ?? null;
    return null;
  }
  // "now", "5m", "19h", "2d"
  function shortAge(iso) { const m = (Date.now() - Date.parse(iso)) / 60e3; return !iso || Number.isNaN(m) ? '' : m < 1 ? 'now' : m < 60 ? `${Math.floor(m)}m` : m < 48 * 60 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`; }
  function groupsOf(tickets, active = null) {
    const at = (t) => String(sinceOf(t, active) ?? '');
    const by = {
      oldest: (a, b) => (at(a) || '9').localeCompare(at(b) || '9'), newest: (a, b) => at(b).localeCompare(at(a)),
      turn: (a, b) => (a.turn?.place ?? Infinity) - (b.turn?.place ?? Infinity) || at(a).localeCompare(at(b)),
    };
    return GROUPS.map((g) => { const l = tickets.filter((t) => g.states.includes(t.state)); return { ...g, tickets: g.order ? l.sort((a, b) => by[g.order](a, b) || 0) : l }; }).filter((g) => g.tickets.length);
  }
  // the next one of a group: after the ticket that is open, round again; from anywhere else the first
  const nextOf = (list, key) => (list.length ? list[(list.findIndex((t) => t.key === key) + 1) % list.length] : null);
  const more = (first, n) => (n > 1 ? `${first} (+${n - 1} more)` : first);
  // what the coordinator asked for in Jira and is not over: it waits for the person whatever the ticket's own run does
  const requestsWaiting = (t) => (t.requests ?? []).filter((r) => r.state === 'waiting' || r.state === 'sending');
  const askingFirst = (tickets) => { const at = (t) => oldest(requestsWaiting(t).map((r) => r.takenAt)) ?? '9'; return tickets.filter((t) => requestsWaiting(t).length).sort((a, b) => at(a).localeCompare(at(b))); };
  const requestText = (r) => `The coordinator asks to ${r.action === 'move' ? 'move it' : r.action === 'both' ? 'comment and move it' : 'comment'}${r.action === 'comment' ? '' : ` to ${r.to}`}`;
  // Why a ticket waits for the person, in one line for its row; '' when there is nothing beyond its group
  function reasonOf(t, active = null) {
    const own = t.state === 'needs-you' ? openAsks(t, active).flatMap((q) => (q.kind === 'permission' ? [`Allow: ${q.text}`] : (q.questions ?? []).map((x) => x.question))) : t.state === 'awaiting-approval' ? draftReasons(t) : [];
    const l = [...own, ...requestsWaiting(t).map(requestText)]; return l.length ? more(l[0], l.length) : '';
  }
  function draftReasons(t) { const w = t.draft?.warnings ?? []; const l = [...w, ...(t.hold ?? []).filter((x) => !w.length || !/^The checks flagged/.test(x))]; return l.length ? l : t.error ? [t.error] : []; }
  const DOT = { 'needs-you': 'warn', 'awaiting-approval': 'warn', running: 'run', posting: 'run', failed: 'fail', interrupted: 'fail' };
  // a posted ticket's dot is its verdict's: red for a fail, never green because it was posted
  const dotOf = (t) => (t.state === 'posted' ? { pass: 'pass', fail: 'fail', blocked: 'warn' }[t.draft?.verdict] ?? 'idle' : DOT[t.state] ?? 'idle');
  const nth = (n) => `${n}${[11, 12, 13].includes(n % 100) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
  const dot = (s) => (/[.!?]$/.test(s) ? s : `${s}.`);
  // Why a queued ticket waits (t.turn and t.wait, from the pipeline) and what happens then, in words. go: the ticket it
  // waits for, which its page links to.
  function waitWords(t) {
    const q = t.turn ?? {}; const w = t.wait; const starts = t.turn ? q.starts : !!q.on; const after = q.after ?? null;
    const runs = w?.resume ? 'continues' : 'starts'; const front = after ? `after ${after}${q.asks ? ', which needs your answer' : ''}` : '';
    if (q.held) return { reason: dot(q.held), then: starts ? `It ${w?.resume ? 'continues' : 'starts by itself'} when that is over.` : `When that is over, ▶ ${runs} it.`, go: null };
    if (w && !(['answered', 'closed', 'continue'].includes(w.cause) && starts)) {
      return { reason: w.reason ?? '', go: null, then: starts ? `It ${w.resume ? 'continues where it stopped' : 'starts by itself'} when that is over${w.cause === 'limit' ? '; until then no ticket runs' : '; other tickets go on'}.` : `Auto-run is off, so it waits for you: ▶ ${runs} it.` };
    }
    const said = w?.cause === 'answered' ? 'Answered. It continues' : w ? 'It continues' : 'Starts';
    if (starts && (q.place ?? 1) === 1) return { reason: after ? `${said} ${front}.` : `${said} in a moment.`, then: '', go: after };
    if (starts) return { reason: `${nth(q.place)} in the queue.${after ? ` ${after} ${q.asks ? 'needs your answer' : 'is running'}.` : ''}`, then: '', go: after };
    const here = q.on && q.picker; const play = after ? `▶ runs it${here ? ' here' : ''} after ${after}.` : `▶ ${runs} it${here ? ' here' : ''}.`;
    return { reason: here ? `${q.picker} picks the next ticket.` : 'Auto-run is off.', then: play, go: after };
  }
  // ▶ on a ticket while another one runs
  const askedText = (after, resume) => `${resume ? 'Continue' : 'Run'} after ${after}`;
  const api = { GROUPS, openAsks, sinceOf, shortAge, groupsOf, nextOf, requestsWaiting, askingFirst, reasonOf, dotOf, waitWords, askedText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, api);
})(this);
