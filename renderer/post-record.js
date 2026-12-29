// One record of a post, read from what a ticket keeps of it: every bug, comment, file, move, pull-request comment and link,
// each in one state. The page, the list, the notification and the coordinator all read it here, so none of them says less,
// or something else, than another. Loaded by the window (a plain script) and by the product (CommonJS).
//   done       it is there: Jira or GitHub said so, it was found, or a person looked and said so (said)
//   refused    it was not taken: by Jira or GitHub, or by a rule of the team (rule)
//   unknown    no answer came: it may be there. It stays so until it is found, or a person says what is there (unsure)
//   not tried  nothing was sent, because Test Lab was closing (todo)
//   waits      it is still to go, or goes after something else (waits)
//   settled    a person looked: it is not there, and nothing sends it any more
// past: a bug an earlier draft had filed. It is in the record, and no post counts it as its own.
(function (root) {
  const CLOSING = /Test Lab was clos(?:ed|ing)/;
  // (what an earlier version kept says it in its words only)
  const undecided = (w) => /^not moved: /.test(w.error ?? '') && /gave no answer|could not be read|not confirmed|did not say who may sign off/.test(w.error);
  const stateOf = (w) => (w.ok ? 'done' : w.settled ? 'settled' : w.unsure ? 'unknown' : w.waits || /^it waits (?:for|until) /.test(w.error ?? '') || undecided(w) ? 'waits' : w.todo || (!w.rule && CLOSING.test(w.error ?? '')) ? 'not tried' : 'refused');
  // a decision of the team's rules, not a failure: the ticket stays where it is until a person sees to it
  const ruled = (w) => stateOf(w) === 'refused' && (w.rule ?? /^not moved: /.test(w.error ?? ''));
  const open = (w) => !['done', 'settled'].includes(stateOf(w)); const unknown = (w) => stateOf(w) === 'unknown';
  // it is known not to be there, and still stands open: Retry posting can send it, or (a pull-request comment without a
  // token) a person sees to it
  const kept = (w) => open(w) && !unknown(w) && !ruled(w) && (!!w.retry || w.kind === 'pr-comment');
  // the same part, however often it was tried; of: the draft (or the coordinator's request) it belongs to
  const partOf = (w) => [w.kind, w.key, w.path, w.to, w.kind === 'pr-comment' ? '' : w.url, w.kind === 'defect' ? String(w.title ?? '').trim().toLowerCase() : ''].map((x) => x ?? '').join('|');
  const idOf = (w) => `${partOf(w)}|${w.of ?? ''}`;

  const LOST = 'No answer came when it was sent, so it may be there.';
  const lostBug = (title, more = {}) => ({ kind: 'defect', ok: false, unsure: true, retry: false, title, ...more, error: 'No answer came when it was filed, so it may be in Jira: look there first.' });
  const lostBugs = (d) => (d?.dropped ?? []).filter((x) => x.unsure).map((x) => lostBug(x.summary, { ...(x.severity ? { severity: x.severity } : {}), ...(x.defect ? { defect: x.defect } : {}) }));
  // What of a draft was sent and never answered; it is looked for before it is sent again. Also what the draft no longer
  // holds: a file or a move that was left out after it was tried may be there all the same.
  function triedParts(d) {
    const no = { ok: false, unsure: true, retry: false, error: LOST }; const t = d?.tried; if (!t) return []; const gone = (kind, path) => (d.done ?? []).some((w) => w.ok && w.kind === kind && w.path === path); const to = d.move ?? d.moveOffered ?? d.kept?.move;
    return [...(t.comment && !gone('comment') ? [{ kind: 'comment', ...no, tried: t.comment.at, text: t.comment.text }] : []), ...Object.entries(t.files ?? {}).filter(([p]) => !gone('attachment', p)).map(([path, at]) => ({ kind: 'attachment', name: (d.attachments ?? []).find((a) => a.path === path)?.name ?? path.split(/[\\/]/).at(-1), path, ...no, tried: at })), ...(t.move && to && !gone('move') ? [{ kind: 'move', to, ...no, tried: t.move }] : [])];
  }
  // the move that the sign-off rule took out of the draft (one that may have been made is unknown, not kept back)
  const barred = (d) => (d?.moveBarred && !d.tried?.move && !d.move && d.moveOffered ? [{ kind: 'move', ok: false, to: d.moveOffered, retry: true, rule: true, error: `not moved: ${String(d.moveBarred).replace(/\.$/, '')}` }] : []);
  // every part of a draft: what went, what may have gone, what still waits
  function draftParts(d) {
    if (!d) return []; const tried = triedParts(d); const was = (kind, path) => tried.some((w) => w.kind === kind && w.path === path); const todo = (w) => ({ ...w, ok: false, waits: true });
    return [...(d.filed ?? []).flatMap((f) => (f.writes?.length ? f.writes : [{ kind: 'defect', ok: true, key: f.key, url: f.url, title: f.summary }])), ...(d.done ?? []), ...(d.lost ?? []), ...lostBugs(d), ...tried,
      ...(d.defects ?? []).map((x) => todo({ kind: 'defect', title: x.summary })), ...(d.text != null && !was('comment') ? [todo({ kind: 'comment' })] : []), ...(d.attachments ?? []).filter((a) => !was('attachment', a.path)).map((a) => todo({ kind: 'attachment', name: a.name, path: a.path })), ...(d.move && !was('move') ? [todo({ kind: 'move', to: d.move })] : []), ...barred(d), ...(d.pr ? [todo({ kind: 'pr-comment', url: d.pr.url })] : [])];
  }
  // what the coordinator asked for, said no to or refused since, and never answered
  const requestParts = (t) => (t.requests ?? []).filter((r) => !['sending', 'done'].includes(r.state)).flatMap((r) => triedParts(r.draft).map((w) => ({ ...w, of: r.id, asked: true })));
  // Every part of the ticket's post as it stands. unsettled: what an earlier draft had sent without an answer; maybe: the
  // bugs of earlier drafts that may be in Jira
  function ticketParts(t) {
    const d = t.draft; const own = (w) => !!d && !!w.of && w.of === d.at; const sent = t.posted?.writes ?? []; const l = [];
    const add = (list) => { for (const w of list) if (!l.some((y) => idOf(y) === idOf(w) || (partOf(y) === partOf(w) && (w.kind === 'defect' || (own(y) && !w.of) || (own(w) && !y.of)) && unknown(w)))) l.push(w); };
    if (t.state === 'posting') add(t.sending?.writes ?? []);
    else if (t.state === 'awaiting-approval') { l.push(...draftParts(d)); add(sent.filter((w) => unknown(w) && w.kind !== 'defect' && !own(w))); /* (such a bug is asked about: d.asks) */ }
    else { l.push(...sent); if (t.state === 'rejected') add([...(d?.lost ?? []), ...lostBugs(d), ...triedParts(d)].map((w) => ({ ...w, of: d.at }))); }
    add(t.unsettled ?? []); add((t.maybe ?? []).filter((m) => !(t.state === 'awaiting-approval' && d?.asks?.some((x) => x.id === m.id))).map((m) => lostBug(m.title))); add(requestParts(t));
    return l;
  }

  // what was sent of the draft on the ticket, or may have been: an earlier post is not its doing
  const ofDraft = (t) => { const d = t.draft; return ticketParts(t).filter((w) => (w.of ? w.of === d?.at : !!t.posted && Date.parse(t.posted.at) >= Date.parse(d?.at) && !w.asked)); };

  // Everything that went out of a draft (d), also before it was set aside: brought back, it does not have that itself any
  // more, only the ticket's record says it
  const same = (a, b) => a.kind === b.kind && (a.kind === 'defect' ? (a.key && b.key ? a.key === b.key : String(a.title ?? '').trim().toLowerCase() === String(b.title ?? '').trim().toLowerCase()) : (a.path ?? '') === (b.path ?? '') && (a.to ?? '') === (b.to ?? ''));
  function sentOf(t, d) {
    if (!d) return []; const l = [...draftParts({ filed: d.filed, done: d.done }), ...(d.wentOut ?? []), ...(t?.posted?.writes ?? []).filter((w) => w.of && w.of === d.at)].filter((w) => w.ok && !w.past && (w.kind === 'defect' || !w.key));
    return l.filter((w, i) => l.findIndex((y) => same(y, w)) === i);
  }
  const contentOf = (d) => [...(d?.defects ?? []).map((x) => ({ kind: 'defect', title: x.summary })), ...(d?.text != null ? [{ kind: 'comment' }] : []), ...(d?.attachments ?? []).map((a) => ({ kind: 'attachment', path: a.path })), ...(d?.move ? [{ kind: 'move', to: d.move }] : []), ...(d?.pr ? [{ kind: 'pr-comment' }] : [])];
  // what of it went and is not in it any more: that is not sent with it again
  const wentOf = (t, d) => { const has = contentOf(d); return sentOf(t, d).filter((w) => !has.some((y) => same(y, w))); };
  // what becomes of the ticket's draft when it is set aside: what was sent stays where it is, only the rest is kept
  function asideOf(t) {
    const d = t.draft; const sent = sentOf(t, d); const may = (t.state === 'awaiting-approval' ? draftParts(d) : ticketParts(t).filter((w) => w.of === d?.at)).filter((w) => unknown(w) && (w.kind === 'defect' || !w.key));
    return { sent: words(sent), unknown: words(may), rest: words(contentOf(d).filter((w) => ![...sent, ...may].some((y) => same(y, w)))) };
  }

  const andList = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`); const some = (n, a, b) => `${n} ${n === 1 ? a : b}`;
  // "1 bug, the comment and 2 files"
  function words(all) {
    const ws = all.filter((w) => !w.past);
    const n = (k) => ws.filter((w) => w.kind === k).length; const to = ws.find((w) => w.kind === 'move')?.to;
    return andList([n('defect') ? some(n('defect'), 'bug', 'bugs') : null, n('comment') ? 'the comment' : null, n('attachment') ? some(n('attachment'), 'file', 'files') : null, n('link') ? some(n('link'), 'link between tickets', 'links between tickets') : null, to ? `the move to "${to}"` : null, n('pr-comment') ? 'the pull request comment' : null].filter(Boolean));
  }
  // what is there, what may be there and what is not, each in words; '' where there is none
  const told = (ws) => ({ sent: words(ws.filter((w) => w.ok)), unknown: words(ws.filter(unknown)), left: words(ws.filter((w) => open(w) && !unknown(w))) });
  const nameOf = (w) => (w.kind === 'defect' ? `the bug "${w.title ?? ''}"` : w.kind === 'attachment' ? `the file ${w.name ?? ''}${w.key ? ` on ${w.key}` : ''}` : w.kind === 'move' ? `the move to "${w.to}"` : w.kind === 'pr-comment' ? 'the pull-request comment' : w.kind === 'link' ? `the link of ${w.key}` : 'the comment');
  const upper = (s) => `${s[0].toUpperCase()}${s.slice(1)}`; const line = (w) => String(w.error ?? '').replace(/^not moved: /, '').replace(/[.\s]+$/, '');
  // each part that is not done, one sentence each, for whoever only reads (the coordinator)
  const notDone = (ws) => ws.filter(open).map((w) => (unknown(w) ? `${upper(nameOf(w))}: not known whether it is there. ${line(w)}.` : `${upper(nameOf(w))} was not sent${line(w) ? `: ${line(w)}` : ' yet'}.`));
  // "Run again" sets a draft aside: what of it stays in Jira, and what is kept to be brought back
  function asideSays(t) {
    const { sent, unknown, rest } = asideOf(t); const part = !!(sent || unknown);
    return `is set aside${part ? '' : ', not posted'}. ${sent ? `Sent already, and it stays there: ${sent}. ` : ''}${unknown ? `It may be there, and the ticket goes on asking: ${unknown}. ` : ''}${part ? `${rest ? 'The rest' : 'The draft'} is kept with the ticket and can be brought back` : 'It is kept with the ticket and can be brought back'}${rest ? `: ${rest}` : ''}`;
  }
  // the title of the notification about a post that did not go through whole
  const title = (key, ws) => { const bad = ws.filter(open); return `${key}: ${bad.length && bad.every(unknown) ? 'part of the post may have arrived' : bad.length && bad.every(ruled) ? 'the ticket was not moved' : bad.length && bad.every((w) => ruled(w) || ['waits', 'not tried'].includes(stateOf(w))) ? 'part of the post still waits' : 'posting failed'}`; };
  // a person's own words are in it: the comment, the pull-request comment or a bug was changed by hand
  const typedIn = (d) => !!d && (!!d.edited || [...(d.defects ?? []), ...(d.dropped ?? [])].some((x) => x.edited));
  // it was tried, and it is known that nothing of it arrived
  const nothingWent = (ws) => ws.some(open) && !ws.some((w) => (w.ok && !w.past) || unknown(w));
  const api = { sentOf, wentOf, asideOf, asideSays, nothingWent, typedIn, stateOf, ruled, open, unknown, kept, partOf, idOf, lostBug, lostBugs, triedParts, barred, draftParts, ticketParts, ofDraft, words, told, nameOf, notDone, title };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.postRecord = api;
})(this);
