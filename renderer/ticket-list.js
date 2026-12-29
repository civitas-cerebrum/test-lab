// The ticket list's rules, in one place for the list, the header's links and the ticket's page: which group a ticket is
// in, their order, how long one waits, why it waits, and its dot. Loaded by the window (a plain script) and by the
// checks (CommonJS).
(function (root) {
  const { open, unknown, kept, ruled, nothingWent, ticketParts } = typeof module !== 'undefined' && module.exports ? require('./post-record.js') : root.postRecord;
  // a draft the team's own check stopped, or wants a person to look at first, is not "ready to post"
  const gateWaits = (t) => { const g = t?.state === 'awaiting-approval' ? t.draft?.gate : null; return !g || g.stale || g.checking ? null : g.blocked ? 'stopped by the check' : g.hold ? 'look first' : null; };
  // A post of which something did not arrive and can be tried again, or may have arrived without anybody knowing: neither
  // "ready to post" nor "posted". A draft that was given back to be read once more, or a ticket the team's rules keep where
  // it is, is no failure.
  const canRetry = (w) => open(w) && !!w.retry && !(w.kind === 'pr-comment' && unknown(w)) && !ruled(w);
  const unknownIn = (t) => (!t || t.state === 'posting' ? [] : ticketParts(t).filter(unknown)); // (no ticket: a session may be on the page before its ticket's list has come)
  // what an earlier post of the ticket did not get through, and nobody has sent or left out since
  const keptIn = (t) => (t?.state === 'posting' ? [] : (t?.unsettled ?? []).filter(kept));
  const refusedIn = (t) => { const l = t?.state === 'posted' ? t.posted?.writes ?? [] : []; return l.some((w) => canRetry(w) && !unknown(w)) || (nothingWent(l) && l.some((w) => open(w) && !ruled(w))); };
  const postFailed = (t) => !t?.notSaved && (['posted', 'rejected'].includes(t?.state) ? refusedIn(t) || unknownIn(t).length > 0 || keptIn(t).length > 0 : t?.state === 'awaiting-approval' && !!t.error && t.error !== t.checkSaid && !gateWaits(t) && !/^Not posted yet|^Not run again: |^move to "[^"]*": not moved: /.test(t.error));
  // of what is not done, nothing was refused: it may all be there, and a person has to look. That is no failure (yet)
  const maybeArrived = (t) => ['posted', 'rejected'].includes(t?.state) && postFailed(t) && !refusedIn(t) && !keptIn(t).length;
  // it goes no further without the person: a question, what could not be saved, a ticket another project has posted already or
  // that came back in a way Test Lab does not start a run for by itself (decideWhy)
  const needsMe = (t) => t?.state === 'needs-you' || !!t?.notSaved || !!t?.decide;
  const groupOf = (t) => (needsMe(t) ? 'needs-you' : null) ?? gateWaits(t) ?? (maybeArrived(t) ? 'may have arrived' : postFailed(t) ? 'posting failed' : t.comesBack ? 'queued' : t.state); // (comesBack: its session works after all, and its run goes on in its turn)
  // what the coordinator asked for in Jira and is not over: it waits for the person whatever the ticket's own run does
  const requestsWaiting = (t) => (t?.requests ?? []).filter((r) => r.state === 'waiting' || r.state === 'sending');
  // it waits for the person: a question, a draft, a post that did not get through, something the coordinator asks for
  // (of a post before this one, whatever the ticket does meanwhile)
  const stillOpen = (t) => [...keptIn(t), ...unknownIn(t)];
  // counted with the posts that failed, also while the ticket waits for its next run or has it (an unanswered part of a draft that waits is asked about there)
  const leftOver = (t) => !maybeArrived(t) && (groupOf(t) === 'posting failed' || (t?.state === 'awaiting-approval' ? keptIn(t) : stillOpen(t)).length > 0);
  const waitsForMe = (t) => needsMe(t) || t?.state === 'awaiting-approval' || postFailed(t) || requestsWaiting(t).length > 0 || stillOpen(t).length > 0;

  const GROUPS = [
    { title: 'NEEDS YOU', states: ['needs-you'], order: 'oldest' }, { title: 'POSTING FAILED', states: ['posting failed'], order: 'oldest' }, { title: 'MAY HAVE ARRIVED', states: ['may have arrived'], order: 'oldest' }, { title: "STOPPED BY THE TEAM'S CHECK", states: ['stopped by the check'], order: 'oldest' }, { title: 'LOOK FIRST', states: ['look first'], order: 'oldest' },
    { title: 'READY TO POST', states: ['awaiting-approval'], order: 'oldest' }, { title: 'RUNNING', states: ['running'] }, { title: 'POSTING', states: ['posting'] }, { title: 'PAUSED', states: ['paused'] }, { title: 'QUEUED', states: ['queued'], order: 'turn' },
    { title: "DIDN'T FINISH", states: ['failed', 'interrupted', 'stopped'], order: 'newest' }, { title: 'POSTED', states: ['posted'], order: 'newest' }, { title: 'NOT POSTED', states: ['rejected'] }, { title: 'REMOVED FROM QUEUE', states: ['removed'] }, { title: 'OUT OF SCOPE', states: ['skipped'] },
  ];
  // since when a ticket waits (or is posted, or ended), or null where that says nothing
  function sinceOf(t) {
    if (t.decide) return t.yourTurn?.[t.stage ?? 'main']?.at ?? t.queuedAt ?? null; // since it came back
    if (t.state === 'needs-you') return t.waiting?.since ?? null;
    if (t.state === 'awaiting-approval') return t.draft?.at ?? null;
    if (t.state === 'queued') return (t.deferred?.resume ? t.deferred.since : null) ?? t.queuedAt ?? null; // one that was cut off: since then
    if (t.state === 'posted') return t.posted?.at ?? null;
    if (['failed', 'interrupted', 'stopped', 'paused'].includes(t.state)) return t.runs?.at(-1)?.endedAt ?? t.runs?.at(-1)?.startedAt ?? null;
    return null;
  }
  // "now", "5m", "19h", "2d"
  function shortAge(iso) { const m = (Date.now() - Date.parse(iso)) / 60e3; return !iso || Number.isNaN(m) ? '' : m < 1 ? 'now' : m < 60 ? `${Math.floor(m)}m` : m < 48 * 60 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`; }
  // the groups that have a ticket. place: where a queued one stands in the line (from the pipeline); one without waits behind
  function groupsOf(tickets) {
    const at = (t) => String(sinceOf(t) ?? '');
    const by = {
      oldest: (a, b) => (at(a) || '9').localeCompare(at(b) || '9'), newest: (a, b) => at(b).localeCompare(at(a)),
      turn: (a, b) => (a.place ?? 1e9) - (b.place ?? 1e9) || at(a).localeCompare(at(b)),
    };
    return GROUPS.map((g) => { const l = tickets.filter((t) => g.states.includes(groupOf(t))); return { ...g, tickets: g.order ? l.sort((a, b) => by[g.order](a, b) || 0) : l }; }).filter((g) => g.tickets.length);
  }
  // the next one of a group: after the ticket that is open, round again; from anywhere else the first
  const nextOf = (list, key) => (list.length ? list[(list.findIndex((t) => t.key === key) + 1) % list.length] : null);
  const more = (first, n) => (n > 1 ? `${first} (+${n - 1} more)` : first);
  const askingFirst = (tickets) => { const at = (t) => requestsWaiting(t).map((r) => r.takenAt).filter(Boolean).sort()[0] ?? '9'; return tickets.filter((t) => requestsWaiting(t).length).sort((a, b) => at(a).localeCompare(at(b))); };
  // (a script's top-level functions are the whole window's, so what is used outside this file is in `api`, under a name of its own)
  // what a request still asks for: what already went out is no part of it
  const stillAsked = (r) => { const went = (kind, path) => (r.writes ?? []).some((w) => w.ok && w.kind === kind && (!path || w.path === path)); const comment = r.action !== 'move' && !went('comment');
    return { comment, files: !comment && (r.attachments ?? []).some((a) => !went('attachment', a.path)), move: r.action !== 'comment' && !went('move') }; };
  const wantsText = (r) => { const w = stillAsked(r); return `The coordinator asks to ${[w.comment ? 'comment' : '', w.files ? 'attach files' : '', w.move ? `move it to ${r.to}` : ''].filter(Boolean).join(' and ')}`; };
  // The choice about a ticket that came back, in the words of the button it has: while another one runs (busy) there is no
  // "Run test", it can only be queued. The row, the card and the coordinator say it from here
  const choiceOf = (t, busy) => (busy && busy !== t.key ? t.decide.replace(/\bRun test, or /, 'Add to queue, or ') : t.decide);
  // Why a ticket waits for the person, in one line for its row; '' when there is nothing beyond its group
  function reasonOf(t, busy = null) { // busy: the ticket that runs now
    const own = t.notSaved ? [t.error] : t.decide ? [choiceOf(t, busy)] : t.state === 'needs-you' ? [t.waiting?.text ?? 'The run asks something.'] : t.state === 'awaiting-approval' ? draftReasons(t) : postFailed(t) || stillOpen(t).length ? [failedText(t)] : [];
    const l = [...own.filter(Boolean), ...requestsWaiting(t).map(wantsText)]; return l.length ? more(l[0], l.length) : '';
  }
  const failedText = (t) => { const w = (t.state === 'posted' ? t.posted?.writes ?? [] : []).find((x) => (canRetry(x) && !unknown(x)) || (open(x) && nothingWent(t.posted.writes))); const l = w ? null : keptIn(t)[0]; const at = l?.stageName && l.stageName !== t.stageName ? ` (${l.stageName})` : ''; return w || l ? `Not sent${at}: ${(w ?? l).error ?? 'no reason given'}` : `It may be there: ${unknownIn(t)[0].error ?? 'no answer came'}`; };
  function draftReasons(t) { const g = t.draft?.gate; const w = t.draft?.warnings ?? []; const gate = gateWaits(t) ? [g.blocked ? `${g.blocked.what}: ${g.blocked.why}` : g.hold] : []; const l = [...(postFailed(t) ? [t.error] : []), ...gate, ...w, ...(t.hold ?? []).filter((x) => !w.length || !/^The checks flagged/.test(x))]; return l.length ? l : t.error ? [t.error] : []; }
  const DOT = { 'needs-you': 'warn', 'awaiting-approval': 'warn', running: 'run', posting: 'run', failed: 'fail', interrupted: 'fail' };
  // a posted ticket's dot is its verdict's: red for a fail, never green because it was posted
  const dotOf = (t) => (maybeArrived(t) ? 'warn' : postFailed(t) ? 'fail' : t.state === 'posted' ? { pass: 'pass', fail: 'fail', blocked: 'warn' }[t.draft?.verdict] ?? 'idle' : DOT[t.state] ?? 'idle');
  const nth = (n) => `${n}${[11, 12, 13].includes(n % 100) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
  // ▶ on a ticket while another one runs
  const askedText = (after, resume, paused) => `${paused ? 'Resume' : resume ? 'Continue' : 'Run'} after ${after}`;
  const api = { GROUPS, gateWaits, canRetry, keptIn, leftOver, unknownIn, postFailed, maybeArrived, needsMe, groupOf, waitsForMe, sinceOf, shortAge, groupsOf, nextOf, requestsWaiting, askingFirst, stillAsked, wantsText, choiceOf, reasonOf, dotOf, nth, askedText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, api);
})(this);
