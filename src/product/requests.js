// A comment, a status move, or a comment and the move that follows it, that the coordinator asks Test Lab for on one ticket
// of a project. The request is a file any program on this computer could have written, so it is data: only its own few fields
// are read, everything about it is checked here, and nothing in it can approve it, change a permission or name another project.
// Nothing is sent from here. What is asked for becomes a draft of its own, and that draft goes the way every draft goes
// (pipeline.js, post): after the person's click on exactly what they saw, or by itself where the project's comment and move
// permissions allow it and no check finds anything. While it goes it takes the place of the ticket's own draft, which is put
// back right after. The record, refusals too, stays on the ticket.
'use strict';
const crypto = require('node:crypto'); const fs = require('node:fs');
const { triedParts, idOf, words, unknown } = require('../../renderer/post-record.js'); const { mayAlone, allStages, siteOf } = require('./projects'); const { textDoubt } = require('./doubts');

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex'); const now = () => new Date().toISOString();
const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
const HOW = { comment: 'posted without approval: the comment permission is on', move: 'moved without approval: the move permission is on', both: 'posted and moved without approval: the comment and move permissions are on' };
const HOUR = 3600e3; const DAY = 24 * HOUR; const CLICK_WITHIN = 7 * DAY; const IDS_KEPT = 90 * DAY; const TAKEN_WITHIN = DAY; // an older request is not taken
const TEXT_MAX = 30000; const WAITING_MAX = 20; const KEPT = 200; const REFUSED_KEPT = 20; const FILES_MAX = 10;
const ALONE_PER_HOUR = 20; // requests sent without a click, over all projects; more than that wait
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/;
const NOT_A_BUG = /^\s*(?:[✓✗⊘]\s*)?(?:\*\*)?not a bug(?::\*\*|\*\*:|:)\s*\S/i; // a coordinator's answer to a bug ticket
const UNPROVEN = 'It does not show that the coordinator Test Lab started wrote it, so any program on this computer may have. Restart the coordinator in the console if it was running before Test Lab was updated; one started outside Test Lab always needs your click.';
const UNCALLED = 'It carries the coordinator\'s proof, but the coordinator\'s own conversation does not show it writing this request with its Write tool in the last minutes, so another program may have.';
// (a new start gives the coordinator a new proof, so what was cut off can no longer be shown to be its own)
const CUT_OFF = 'Test Lab was closed before this was sent. After a new start it cannot show any more that the coordinator wrote it, so it waits for your click.';
const LEADS = /^The comment does not open with its verdict line/; const FREE = ['posted', 'rejected', 'failed', 'stopped', 'interrupted', 'skipped', 'removed', 'queued', 'paused', 'awaiting-approval'];
const NAMED = /^([A-Z][A-Z0-9]+-\d+)(?:-.*)?\.json$/;

// The mark a review leaves next to a file: <file>.reviewed.json, { "reviewed": true, "sha256": "<of the file>" }.
function reviewDoubt(file, hash) {
  let m = null; try { m = require('../text-file').readJsonFile(`${file}.reviewed.json`); } catch { m = null; }
  if (m?.reviewed !== true && m?.masked !== true) return 'is not marked as reviewed or masked'; return m.sha256 === hash ? null : 'changed after it was reviewed';
}
// What one click approves: everything that is sent, and what of it already went.
const fingerprint = (r) => sha(JSON.stringify([r.id, r.key, r.action, r.text ?? null, r.from ?? null, r.to ?? null, (r.attachments ?? []).map((a) => [a.path, a.sha256]), r.draft?.sha ?? null])).slice(0, 16);
const partsOf = (r) => [...(r.text != null ? ['comment'] : []), ...(r.attachments ?? []).map((a) => a.path), ...(r.to ? ['move'] : [])];
const slotOf = (w) => (w.kind === 'attachment' ? w.path : w.kind); const went = (r, part) => (r.writes ?? []).some((w) => w.ok && slotOf(w) === part);

// d: what of the pipeline it needs. post(pid, key, sha, o): the one way out. earlyWrites, draftSha, fold …: how a draft keeps its record
function createRequests(d) {
  const { projects, load, update, jiraOf, notHere, notify, inLine, arrived, vetAttachments, secretsOf, masker, knownIn, looksSecret, secretsIn, markSecrets, hideSecrets, commentWarnings, startedAt, secretsInFile, busy, stageOf, post, onRequest = () => {} } = d;
  const PROOFS = /\btlp_[\w-]{10,}/g; const maskOf = (project) => masker(secretsOf(project)); const hideFor = (project) => { const mask = maskOf(project); const known = knownIn(project); return (x) => hideSecrets(mask(String(x ?? '').replace(PROOFS, 'taken out')), known); }; // no value the secrets check finds stays in what is shown or kept
  const recOf = (pid, key, id) => (load(pid).tickets[key]?.requests ?? []).find((r) => r.id === id) ?? null;
  const change = (pid, key, id, fn) => { let out = null; update(pid, (st) => { const r = st.tickets[key]?.requests?.find((x) => x.id === id); if (r && fn(r, st.tickets[key]) !== false) { r.sha = fingerprint(r); out = r; } }); return out; };
  const target = (pid, key) => ({ screen: 'ticket', pid, key }); const some = (r) => (r.writes ?? []).some((w) => w.ok);
  // (what is still to be sent)
  const what = (r) => { const comment = r.action !== 'move' && !went(r, 'comment'); return [comment ? 'post a comment' : r.attachments.some((a) => !went(r, a.path)) ? 'attach files' : '', r.to && !went(r, 'move') ? `move it to "${r.to}"` : ''].filter(Boolean).join(' and '); };
  // what of it was sent and never answered: nobody is told that it was not sent
  const open = (r) => triedParts(r.draft).filter(unknown); const notKnown = (r) => (open(r).length ? ` Not known whether it is in Jira: ${words(open(r))}. Look at the ticket before anything of it is asked for again.` : '');
  const did = (r) => (r.action === 'move' ? `Moved to "${r.to}"` : r.action === 'both' ? `Posted, then moved to "${r.to}"` : 'Posted');
  const may = (project, r) => r.fresh && (r.text == null || mayAlone(project, 'comment', r.at)) && (!r.to || mayAlone(project, 'move', r.at));
  const OLD_HAND = /, so the (comment|move) waits for you\.$/; // (kept with the request by an earlier version)
  // It was asked for while the ticket was in use: said as it is now, not as it was then. notNow: why a click would be refused
  // at this moment, so its button is off meanwhile
  const held = (pid, r) => { const hold = r.hold ?? []; const own = hold.filter((h) => !OLD_HAND.test(h)); if (r.state !== 'waiting' || !(r.inUse || own.length < hold.length)) return hold; const hand = busy(pid, r.key); return [...own, `${r.key} ${hand ?? 'was in use when this was asked for'}, so this waits for you.`]; };
  const barred = (r, hand, auto = false) => !!hand && ((!!r.to && (!!r.done || auto)) || !/draft|paused|waits to/.test(hand));
  const shown = (pid, r) => { if (r.state !== 'waiting') return r; const hand = busy(pid, r.key); return { ...r, hold: held(pid, r), ...(barred(r, hand) ? { notNow: `${r.key} ${hand}: this can be sent after that.` } : {}) }; };
  const sentOf = (r) => r.writes.filter((w) => w.ok).map((w) => w.name ?? w.kind);
  const answer = (pid, r) => (r.state === 'refused' ? { ok: false, id: r.id, ticket: r.key, state: 'refused', error: `${r.error}${notKnown(r)}`, ...(some(r) ? { sent: sentOf(r) } : {}) } : { ok: true, id: r.id, ticket: r.key, action: r.action, state: r.state === 'sending' ? 'waiting' : r.state, ...(r.how ? { how: r.how } : {}), ...(r.url ? { url: r.url } : {}), ...(r.state !== 'done' && some(r) ? { sent: sentOf(r) } : {}),
    note: r.state === 'done' ? `${did(r)}, ${r.how}.` : r.state === 'declined' ? `The owner said no: ${some(r) || open(r).length ? 'the rest is not sent' : 'nothing is sent'}.${notKnown(r)} Do not ask for the same again.` : `It waits for the owner's click in Test Lab.${[...held(pid, r), r.error].filter(Boolean).map((h) => ` ${h}`).join('')}${notKnown(r)}` });
  // the outcome beside the file; told: which one was written there, so a start after a crash writes what is missing
  const tell = (pid, r) => { let ok = true; try { ok = onRequest({ file: r.file, ...answer(pid, r) }) !== false; } catch { ok = false; } if (ok && r.told !== r.state) change(pid, r.key, r.id, (x) => { if (x.state !== r.state) return false; x.told = r.state; return true; }); };
  const say = (pid, r, n) => { notify({ target: target(pid, r.key), ...n }); change(pid, r.key, r.id, (x) => { x.noted = true; }); }; // noted: the person was told that it waits (or a start tells them)
  const askedNote = (pid, r) => ({ kind: 'approval', id: `${pid}:${r.id}`, title: `${r.key}: the coordinator asks to ${what(r)}`, body: held(pid, r).join(' ') || (r.action === 'move' ? `From "${r.from}" to "${r.to}".` : r.text) });
  const quiet = new Map(); const seldom = (k, ms) => { if (Date.now() - (quiet.get(k) ?? 0) < ms) return false; quiet.set(k, Date.now()); return true; }; // refusals and the hourly limit do not pile up
  const refusedNote = (pid, key, error) => { if (seldom(`no:${key}`, 10 * 60e3)) notify({ kind: 'approval', id: `refused:${key}:${now()}`, target: pid ? target(pid, key) : null, title: `${key}: a coordinator request was refused`, body: error }); };
  const lately = () => projects.all().projects.reduce((n, p) => n + Object.values(load(p.id).tickets).reduce((m, t) => m + (t.requests ?? []).filter((r) => r.autoAt && Date.now() - Date.parse(r.autoAt) < HOUR).length, 0), 0);
  function store(pid, r, { rid = null, sum = null, issue = null, from = null } = {}) {
    update(pid, (st) => {
      if (rid) { st.askedIds = Object.fromEntries(Object.entries(st.askedIds ?? {}).filter(([, x]) => Date.now() - Date.parse(x.at) < IDS_KEPT)); st.askedIds[rid] ??= { at: now(), key: r.key, id: r.id, file: r.file, sum }; }
      // a ticket Test Lab does not have yet: known from now on, never queued by this. "away": should the pickup query find it later, it is queued then as any other
      if (!st.tickets[r.key] && issue) st.tickets[r.key] = { key: r.key, ...(siteOf(from?.jira?.site) ? { site: siteOf(from.jira.site) } : {}), /* (from: the project as it was when the ticket was read) */ summary: issue.summary, status: issue.status, type: issue.type, assignee: issue.assignee, stage: 'main', stageName: allStages(projects.get(pid))[0].name, state: 'skipped', away: true, outside: true, queuedAt: now(), runs: [], history: [] };
      const x = st.tickets[r.key]; if (!x) return; const l = [...(x.requests ?? []), r]; const open = (y) => y.state === 'waiting' || y.state === 'sending'; const no = l.filter((y) => y.state === 'refused'); const past = l.filter((y) => !open(y) && y.state !== 'refused');
      x.requests = l.filter((y) => open(y) || (y.state === 'refused' ? no.indexOf(y) >= no.length - REFUSED_KEPT : past.indexOf(y) >= past.length - KEPT));
    });
  }

  // why Jira's own state forbids it now, or null: the team's never-touch statuses and skip label, and what the request says
  // end: told (end.over) when that cannot change any more, so this request is good for nothing
  function forbidden(project, r, issue, end = {}) {
    const m = project.practices.moves;
    if (m.never.some((s) => same(s, issue.status))) return `${r.key} is in "${issue.status}", which the team said Test Lab never touches.`;
    if (m.skipLabel && (issue.labels ?? []).includes(m.skipLabel)) return `${r.key} has the label "${m.skipLabel}".`;
    if (!r.to) return null; if (m.never.some((s) => same(s, r.to))) return `"${r.to}" is a status the team said Test Lab never touches.`;
    if (same(issue.status, r.from)) return null; end.over = true; return `The request says ${r.key} is in "${r.from}", but Jira says it is in "${issue.status}". Look at the ticket and ask again.`;
  }
  const wayTo = async (jira, r) => (await jira.transitions(r.key)).find((x) => same(x.to, r.to)) ?? null; const noWay = (r) => `Jira offers no move to "${r.to}" from where ${r.key} is.`;
  const isDone = (way) => way.category !== 'new' && way.category !== 'indeterminate'; // not known counts as Done
  const FILE_CLOCK = 20; // ms: Windows dates a file by a clock that moves in steps of up to 16 ms, so a file can look older than it is
  // a request says where the ticket was when it was written: a status that changed since makes it an old one
  const movedSince = async (jira, r) => { const at = (await jira.statusHistory(r.key)).changes.at(-1)?.at; return at && at > Date.parse(r.asked) + (jira.clockAhead?.() ?? 0) ? `The status of ${r.key} changed after this was asked. Look at the ticket and ask again.` : null; };
  async function noMove(project, jira, r, issue, end = {}) {
    const stop = forbidden(project, r, issue, end); if (stop) return stop; const old = await movedSince(jira, r); if (old) { end.over = true; return old; } const way = await wayTo(jira, r); if (!way) return noWay(r);
    if (r.done || !isDone(way)) return null; end.over = true; return `"${r.to}" is a Done status now. Ask again.`;
  }
  // A comment asked for on this ticket that is not on it: a move asked for on its own waits for the person.
  function commentOpen(t, id) {
    const l = (t?.requests ?? []).filter((r) => r.id !== id && r.comment && !r.replay);
    if (l.some((r) => ['waiting', 'sending'].includes(r.state))) return 'A comment asked for on this ticket still waits, so its move waits too.';
    const last = l.at(-1); return last?.unread ? 'A request for this ticket could not be read, perhaps its comment, so its move waits for you.' : last && !went(last, 'comment') ? 'The last comment asked for on this ticket was not posted, so its move waits for you.' : null;
  }
  // the checks of a comment: what makes it wait for a person although the permission is on
  async function commentDoubts(project, jira, r, body, refused, given) {
    const known = knownIn(project); const out = [...r.draft.warnings]; if (HIDDEN.test(r.text)) out.push('The comment has invisible characters.');
    const secret = looksSecret('The comment', secretsIn(given, known)); if (secret && !r.draft.secrets.includes(secret)) out.push(`${secret}${maskOf(project)(given) !== given ? ' The ones Test Lab knows are shown and sent as ••••••.' : ''}`);
    out.push(...r.draft.secrets); const named = textDoubt(body, r.attachments, refused); if (named) out.push(`${named[0].toUpperCase()}${named.slice(1)}.`);
    for (const x of refused) out.push(`${x.name} cannot be attached: ${x.why}.`);
    for (const a of r.attachments) { const why = reviewDoubt(a.path, a.sha256); if (why) out.push(`${a.name} ${why}.`); }
    try { if (await arrived(jira, r.key, { kind: 'comment', text: r.text })) out.push(`${r.key} already has a comment with this text.`); } catch (err) { out.push(`Jira could not be asked whether this comment is there already: ${err.message}.`); }
    return out.map(hideFor(project));
  }
  // A request file that could not be read. It may have been the comment that belongs to a move, so it is kept on the ticket
  // its name gives, and a move asked for on its own waits for the person.
  function unread(file, error) {
    const key = NAMED.exec(file)?.[1]; const all = projects.all().projects; const p = key && (all.find((x) => load(x.id).tickets[key]) ?? all.find((x) => key.startsWith(`${x.jira.projectKey}-`))); if (!p) return refusedNote(null, file, error);
    return inLine(`${p.id}:${key}`, async () => {
      let issue = null; if (!load(p.id).tickets[key]) { try { issue = await jiraOf(p, key).issue(key); if (issue.key !== key) issue = null; } catch { issue = null; } }
      const r = { id: `jr-${sha(JSON.stringify([key, file, now()])).slice(0, 12)}`, key, action: 'comment', comment: true, unread: true, by: 'coordinator', file, at: now(), takenAt: now(), doneAt: now(), state: 'refused', told: 'refused', error: `The file ${file} could not be read: ${hideFor(p)(error)}`.slice(0, 400), hold: [], writes: [], attachments: [] };
      r.sha = fingerprint(r); store(p.id, r, { issue, from: p }); refusedNote(p.id, key, r.error);
    });
  }

  // One request from the coordinator's folder. madeAt: when the file was written; file: its name; proven: it carried the
  // proof only the coordinator's session was given (src/coordinator.js), which is never passed on to here; called: that
  // session's own record shows it writing exactly this. Without both it waits for the click. cutOff: Test Lab had taken it up
  // and was closed before it was answered.
  function ask(pid, key, input = {}, { madeAt = null, file = '', proven = false, called = false, cutOff = false } = {}) {
    return inLine(`${pid}:${key}`, async () => {
      const project = projects.get(pid); const str = (v) => (typeof v === 'string' ? v.trim() : '');
      if (!project || !key.startsWith(`${project.jira.projectKey}-`)) { const error = `${key} is not a ticket of this Test Lab project.`; refusedNote(null, key, error); return { ok: false, error }; }
      const { action } = input; const rid = str(input.id); const sum = sha(JSON.stringify(input)); const at = madeAt ?? now(); const okId = /^[\w.-]{8,80}$/.test(rid);
      const hasText = action === 'comment' || (action === 'move' && input.text != null); const mv = input.move && typeof input.move === 'object' ? input.move : action === 'move' || input.to != null ? { from: input.from, to: input.to } : null;
      const r = { id: `jr-${sha(JSON.stringify([key, okId ? rid : [file, at, sum]])).slice(0, 12)}`, key, action: hasText && mv ? 'both' : hasText ? 'comment' : 'move', by: 'coordinator', file, at, takenAt: now(), fresh: Date.parse(at) >= startedAt, state: 'waiting', hold: [], writes: [], attachments: [], ...(hasText ? { comment: true } : {}), ...(mv ? { from: str(mv.from).slice(0, 80), to: str(mv.to).slice(0, 80) } : {}) };
      let issue = null; const mask = maskOf(project);
      const no = (error, { replay = false } = {}) => {
        const hide = hideFor(project); const x = { ...r, ...(replay ? { id: `jr-${sha(JSON.stringify([key, file, at, 'again'])).slice(0, 12)}`, replay: true } : {}), state: 'refused', error: hide(error), doneAt: now(), ...(hasText ? { text: hide(str(input.text).slice(0, 40000)).slice(0, 2000) } : {}), ...(r.to != null ? { from: hide(r.from), to: hide(r.to) } : {}), attachments: [], told: 'refused' };
        delete x.draft; x.sha = fingerprint(x); store(pid, x, { rid: okId && !replay ? rid : null, sum, issue, from: project }); refusedNote(pid, key, x.error); return answer(pid, x);
      };
      if (/\btlp_[\w-]{20}/.test(JSON.stringify(input))) return no('The coordinator\'s proof goes in "proof" and nowhere else.');
      if (action === 'bug') return no('Bugs go in the proposals folder, not here.');
      if (action !== 'comment' && action !== 'move') return no('"action" must be "comment" or "move"; Test Lab does nothing else for the coordinator.');
      const named = NAMED.exec(file)?.[1]; if (file && named !== key) return no(`The file is named "${file}" but its ticket is ${key}. Name it ${key}-<anything>.json.`);
      if (!okId) return no('A request needs its own new "id": 8 to 80 letters, digits, dots or dashes, never used before.');
      const used = load(pid).askedIds?.[rid]; if (used) { const was = used.key === key && used.file === file && used.sum === sum ? recOf(pid, key, used.id) : null; return was ? answer(pid, was) : no(`The id "${rid}" was used before (${used.key}, ${used.at}): a request is good for one time. Ask again with a new id.`, { replay: true }); }
      const asked = Date.parse(input.at); if (Number.isNaN(asked)) return no('A request needs "at": the time you write it, such as 2026-05-01T10:15:00Z.');
      if (asked - Date.now() > 5 * 60e3) return no(`"at" is in the future: ${input.at}.`);
      if (Date.now() - asked > TAKEN_WITHIN) return no(`The request is from ${new Date(asked).toISOString()}: one older than a day is not taken. Look at the ticket and ask again.`);
      r.asked = new Date(Math.min(asked, Date.parse(at) + FILE_CLOCK)).toISOString(); { const away = notHere(pid, key); if (away) return no(away); } const jira = jiraOf(project, key); const waiting = (load(pid).tickets[key]?.requests ?? []).filter((x) => x.state === 'waiting');
      if (waiting.length >= WAITING_MAX) return no(`${WAITING_MAX} requests already wait on ${key}.`);
      let body = ''; let refused = []; let given = ''; const held = new Map(); // the files as they were read, once: what is looked through is what may go
      if (hasText) {
        body = str(input.text).replace(/\r\n?/g, '\n'); if (!body) return no('A comment needs its "text".');
        given = body; body = mask(body); // a password or token Test Lab knows is never kept, shown or posted
        const line = project.practices.comments.disclose; if (line && body.endsWith(line)) body = body.slice(0, -line.length).trimEnd();
        r.text = line ? `${body}\n\n${line}` : body; if (r.text.length > TEXT_MAX) return no(`The comment has ${r.text.length} characters; the limit is ${TEXT_MAX}.`);
        const list = input.attachments ?? []; if (!Array.isArray(list) || list.some((x) => typeof x !== 'string')) return no('"attachments" must be a list of file paths.');
        if (list.length > FILES_MAX) return no(`The request names ${list.length} files; a comment takes at most ${FILES_MAX}. Nothing was sent: choose the ones that matter, or ask for a second comment.`);
        const v = vetAttachments(list, project); refused = v.refused; r.attachments = v.out.map((a) => { const b = fs.readFileSync(a.path); held.set(a.path, b); return { ...a, size: b.length, sha256: sha(b) }; });
        if (waiting.some((x) => x.text === r.text)) return no('The same comment already waits for the owner.');
      } else if (input.attachments != null) return no('Files go with a comment: give the request its "text".');
      if (mv) {
        if (!r.from || !r.to) return no('A move needs "from" (the status Jira shows now) and "to".'); if (same(r.from, r.to)) return no('"from" and "to" are the same status.');
        if (waiting.some((x) => x.to && same(x.to, r.to))) return no('The same move already waits for the owner.');
      }
      try { issue = await jira.issue(key); } catch (err) { return no(`Jira could not be asked about ${key}: ${err.message}. Ask again later, with a new id.`); }
      if (issue.key !== key) { const now_ = issue.key; issue = null; return no(`Jira has ${key} as ${now_} now.`); }
      const stop = forbidden(project, r, issue); if (stop) return no(stop);
      const t = load(pid).tickets[key]; const stage = stageOf(project, t?.stage ?? 'main', t?.stageName); const hand = busy(pid, key); if (stage.lost) r.hold.push(`The stage "${stage.name}" of ${key} is not in the project any more, so this waits for you.`);
      if (mv) {
        let way; let old; try { way = await wayTo(jira, r); old = await movedSince(jira, r); } catch (err) { return no(`Jira could not be asked for the moves of ${key}: ${err.message}. Ask again later, with a new id.`); }
        if (old) return no(old); if (!way) return no(noWay(r));
        r.to = way.to; r.from = issue.status; r.done = isDone(way); const picked = allStages(project).some((s) => (s.statuses ?? []).some((x) => same(x, r.to)));
        if (r.done && !hasText) return no(`"${r.to}" is a Done status: ask for that move in one request with the comment that explains it ("text" and "move" in the same file).`);
        if (r.done && hand) return no(`${key} ${hand}, so it is not moved to "${r.to}". Ask again when that is settled.`);
        if (r.done) r.hold.push(`"${r.to}" is a Done status, which needs your click.`);
        else if (![stage.onPass, stage.onFail].some((x) => same(x, r.to))) r.hold.push(`"${r.to}" is not where this project moves a tested ticket${picked ? ', and a ticket in it is picked up for testing. Test Lab starts no run for a move of its own: a run is asked for separately' : ''}, so the move needs your click.`);
        if (!r.done && hand) r.inUse = true; const open = hasText ? null : commentOpen(t, r.id); if (open) r.hold.push(open);
        if (hasText && mayAlone(project, 'comment', at) !== mayAlone(project, 'move', at)) r.hold.push(`Only its ${mayAlone(project, 'move', at) ? 'move' : 'comment'} may go without you; they go together, so both wait for your click.`);
      } else if (hand && !/draft|waits to/.test(hand)) r.inUse = true;
      r.draft = { text: hasText ? r.text : null, defects: [], attachments: r.attachments.map(({ path, name, size }) => ({ path, name, size })), move: r.to ?? null, pr: null, warnings: hasText ? commentWarnings(r.text, project.practices).filter((w) => !(LEADS.test(w) && NOT_A_BUG.test(body))) : [], notes: [], bugs: [], verdict: null, summary: '', at, runId: null, stage: stage.id, stageName: stage.name };
      markSecrets(project, r.draft); for (const [p, bytes] of held) { const why = looksSecret(r.attachments.find((a) => a.path === p).name, secretsInFile(p, knownIn(project), { bytes })); if (why && !r.draft.secrets.includes(why)) r.draft.secrets.push(why); }
      r.draft.sha = d.draftSha(r.draft); if (hasText) r.hold.push(...await commentDoubts(project, jira, r, body, refused, given));
      if (t?.outside !== false && may(project, r)) r.hold.push(`${key} is outside the pickup filter, so nothing of it goes out by itself.`); if (cutOff && !(proven && called)) r.hold.push(CUT_OFF); else if (!proven) r.hold.push(UNPROVEN); else if (!called) r.hold.push(UNCALLED);
      const free = !r.hold.length && !r.inUse && may(project, r); const over = free && lately() >= ALONE_PER_HOUR;
      if (over) r.hold.push(`Test Lab already did ${ALONE_PER_HOUR} coordinator requests without a click in the last hour; the rest waits for you.`);
      r.sha = fingerprint(r); store(pid, r, { rid, sum, issue, from: project }); if (!recOf(pid, key, r.id)) return { ok: false, error: `${key} left Test Lab meanwhile.` };
      if (free && !over) { await send(pid, key, r.id, { auto: true }); return answer(pid, recOf(pid, key, r.id)); }
      if (!over || seldom('limit', HOUR)) say(pid, r, over ? { ...askedNote(pid, r), title: `More than ${ALONE_PER_HOUR} coordinator requests in an hour: the rest waits for you` } : askedNote(pid, r)); else change(pid, key, r.id, (x) => { x.noted = true; });
      return answer(pid, r);
    });
  }

  // Its draft goes the way of every draft. In: it takes the place of the ticket's own draft. Out: back(), or closeDraft when
  // all of it went (both here, on the ticket as it is saved).
  const enter = (t, r, auto) => { t.draft = { ...structuredClone(r.draft), by: 'coordinator', asked: r.id, prior: { state: t.state, draft: t.draft ?? null, error: t.error ?? null } }; t.state = 'awaiting-approval'; t.error = null; r.state = 'sending'; r.error = null; r.auto = auto; if (auto) r.autoAt = now(); };
  // state: 'waiting' (the rest waits) | 'posted' (all of it went) | 'rejected'
  function leave(t, state, error = null) {
    const x = t.draft; const r = (t.requests ?? []).find((y) => y.id === x.asked); const { prior, asked: _a, by: _b, due: _d, ...own } = x; t.state = prior.state; t.draft = prior.draft; t.error = prior.error; delete t.sending; if (!r) return;
    keep(r, own); r.error = state === 'waiting' ? error : null; r.state = state === 'waiting' ? 'waiting' : state === 'posted' ? 'done' : 'declined'; if (r.state !== 'waiting') r.doneAt = now(); else r.noted = false;
    if (r.state === 'done') { r.hold = []; r.how = r.writes.every((w) => w.auto) ? HOW[r.action] : r.writes.some((w) => w.auto) ? 'partly without approval, the rest approved by you' : 'approved by you'; } r.sha = fingerprint(r);
  }
  // what its draft is by now, as it is shown (a team's check may have changed the text)
  function keep(r, own) {
    r.draft = own; r.writes = d.earlyWrites(own).map((w) => ({ ...w })); r.url = r.writes.find((w) => w.kind === 'comment')?.url ?? r.url; if (r.text != null) r.text = own.text ?? own.kept?.text ?? r.text; if (own.move) r.to = own.move;
    r.attachments = r.attachments.filter((a) => went(r, a.path) || own.attachments.some((y) => y.path === a.path));
  }
  // What was tried and never answered is looked for in Jira, and noted when it is there. true: all of it had gone out.
  async function lookUp(pid, key, id) {
    const r = recOf(pid, key, id); const tried = r?.draft?.tried; if (!tried) return false; const jira = jiraOf(projects.get(pid), key); const found = [];
    if (tried.comment && r.draft.text != null && await arrived(jira, key, { kind: 'comment', text: tried.comment.text ?? r.draft.text, tried: tried.comment.at })) found.push({ kind: 'comment', ok: true, url: `${jira.base ?? ''}/browse/${key}`, ...(r.auto ? { auto: true } : {}) });
    for (const a of r.draft.attachments ?? []) if (tried.files?.[a.path] && await arrived(jira, key, { kind: 'attachment', path: a.path, tried: tried.files[a.path] }) === true) found.push({ kind: 'attachment', name: a.name, path: a.path, ok: true, ...(r.auto ? { auto: true } : {}) });
    if (tried.move && r.draft.move && await arrived(jira, key, { kind: 'move', to: r.draft.move, tried: tried.move })) found.push({ kind: 'move', to: r.draft.move, ok: true, ...(r.auto ? { auto: true } : {}) });
    return !!found.length && noted(pid, key, id, found);
  }
  // Parts of it that are there after all join its record; a request that is over stays over. true: all of it had gone out.
  function noted(pid, key, id, found) {
    let all = false;
    update(pid, (st) => { const t = st.tickets[key]; const x = t.requests.find((y) => y.id === id); const { state, error, autoAt } = x; enter(t, x, x.auto); x.autoAt = autoAt; d.fold(t, found); d.movedBy(t, found); all = d.allGone(t.draft); leave(t, all ? 'posted' : 'waiting', error); if (state !== 'waiting' && state !== 'sending' && !all) { x.state = state; x.error = error; x.noted = true; } x.sha = fingerprint(x); });
    return all;
  }
  // The person looked at a part that had no answer: it is there, or it is not and may be sent with the next click.
  function settle(pid, key, id, part, there) {
    return inLine(`${pid}:${key}`, () => {
      const r = recOf(pid, key, id); const w = r && r.state !== 'sending' ? triedParts(r.draft).find((y) => idOf({ ...y, of: r.id }) === part) : null; if (!w) return r?.answers?.some((a) => a.id === part && a.there === there) ? { ok: true } : { ok: false, error: 'That was answered already. Nothing was changed.' }; // (a double click is no error)
      if (!FREE.includes(load(pid).tickets[key].state)) return { ok: false, error: `${key} is in use at this moment. Try again when that is done.` };
      if (there) { const { unsure: _u, tried: _t, retry: _r, error: _e, text: _x, ...own } = w; noted(pid, key, id, [{ ...own, ok: true, said: true, note: 'you looked: it is there' }]); }
      else change(pid, key, id, (x) => { if (w.kind === 'attachment') delete x.draft.tried.files[w.path]; else delete x.draft.tried[w.kind]; });
      change(pid, key, id, (x) => { x.answers = [...(x.answers ?? []), { id: part, there }].slice(-20); });
      tell(pid, recOf(pid, key, id)); return { ok: true };
    });
  }
  const tellDone = (pid, r) => { if (r.writes.every((w) => w.auto)) notify({ kind: 'alone', id: `${pid}:${r.id}`, target: target(pid, r.key), title: `${r.key}: ${r.action === 'move' ? `moved to "${r.to}"` : r.action === 'both' ? `posted a comment and moved to "${r.to}"` : 'posted a comment'} for the coordinator`, body: 'Without approval, as you allowed in Settings → Permissions.' }); tell(pid, r); };
  // It can never be sent as it was asked: it is over, so no button offers it and the same can be asked for again
  const giveUp = (pid, key, id, error, { told = false } = {}) => {
    const x = change(pid, key, id, (y) => { y.state = 'refused'; y.error = error; y.doneAt = now(); y.hold = []; y.noted = true; }); const part = some(x);
    if (!told) notify({ kind: 'approval', id: `${pid}:${id}:over`, target: target(pid, key), title: `${key}: ${part ? 'the rest of ' : ''}a coordinator request can no longer be sent`, body: error }); tell(pid, recOf(pid, key, id)); return { ok: false, error };
  };
  async function send(pid, key, id, { auto = false } = {}) {
    const project = projects.get(pid); let r = recOf(pid, key, id); const jira = jiraOf(project, key); const bytes = new Map(); // the files as they were compared with what was checked: these go, whatever lies there by then
    const wait = (error, { told = false } = {}) => { const x = change(pid, key, id, (y) => { y.state = 'waiting'; y.error = error; y.noted = false; }); if (told) change(pid, key, id, (y) => { y.noted = true; }); else say(pid, x, { kind: 'approval', id: `${pid}:${id}:${now()}`, title: `${key}: ${some(x) ? 'the rest of ' : ''}a coordinator request waits for you`, body: error ?? held(pid, x).join(' ') }); tell(pid, recOf(pid, key, id)); return { ok: false, error }; };
    const end = {}; const stopped = (error) => (end.over ? giveUp(pid, key, id, error) : wait(error)); const there = async () => { const i = await jira.issue(key); return { i, moved: !!r.to && (went(r, 'move') || (!!r.draft.tried?.move && same(i.status, r.to))) }; };
    try {
      const { i, moved } = await there(); const stop = moved ? null : r.to ? await noMove(project, jira, r, i, end) : forbidden(project, r, i, end); if (stop) return stopped(`Not sent: ${stop}`);
      for (const a of r.attachments) if (!went(r, a.path)) { let h = null; try { const b = fs.readFileSync(a.path); h = sha(b); bytes.set(a.path, b); } catch { h = null; } if (h !== a.sha256) { end.over = true; return stopped(`Not sent: ${a.name} ${h ? 'changed' : 'is gone'} since you were shown it.`); } }
      update(pid, (st) => { const t = st.tickets[key]; if (t) d.seenIn(t, i.status); });
    } catch (err) { return wait(`Not sent: ${d.saidError(err)}`); }
    const hand = busy(pid, key); if (barred(r, hand, auto)) { if (!auto) return { ok: false, error: `Not sent: ${key} ${hand}.` }; change(pid, key, id, (y) => { y.inUse = true; }); return wait(null); } // (true for this moment only: nothing of it is kept)
    let took = false; update(pid, (st) => { const t = st.tickets[key]; const x = t?.requests?.find((y) => y.id === id); if (x?.state !== 'waiting' || !FREE.includes(t.state)) return; enter(t, x, auto); took = true; }); if (!took) return { ok: false, error: `${key} is in use at this moment. Try again when that is done.` };
    let out = null; const mine = () => load(pid).tickets[key]?.draft?.asked === id;
    try {
      const barred = await d.before(pid, key, auto); // who may sign off, the team's check, the pull request: as for every draft
      out = barred ? { ok: false, error: barred } : await post(pid, key, load(pid).tickets[key]?.draft?.sha, { auto, bytes, moveStop: async (writes) => { const l = [...(recOf(pid, key, id)?.writes ?? []), ...writes]; if (went({ writes: l }, 'move')) return null; const rest = partsOf(r).filter((x) => x !== 'move' && !went({ writes: l }, x)); if (rest.length) return 'it waits until its comment and files are there'; const i = await jira.issue(key); const no = await noMove(project, jira, r, i, end); return no && r.text != null ? `the comment is posted, but not moved: ${no}` : no; } });
    } catch (err) { out = { ok: false, error: d.saidError(err) }; }
    if (mine()) update(pid, (st) => { const t = st.tickets[key]; const x = t.draft; leave(t, 'waiting', t.error ?? out.note ?? out.error ?? (x.left ? `Not sent on its own: ${x.left}.` : x.done?.length ? d.closing() ? 'Test Lab was closed before all of it was sent; what is posted stays, the rest waits for your click.' : [...(x.text != null ? ['comment'] : []), ...(x.move ? ['move'] : [])].some((k) => !mayAlone(projects.get(pid), k, r.at)) ? 'The permission was turned off; what is posted stays, the rest waits.' : 'What is posted stays; the rest may not go by itself now, so it waits for you.' : 'It may not go out by itself now, so it waits for you.')); });
    r = recOf(pid, key, id); if (r.state === 'done') { tellDone(pid, r); return { ok: true, state: 'done', url: r.url ?? null }; }
    return r.state === 'waiting' ? end.over && !open(r).length ? giveUp(pid, key, id, r.error, { told: !!out.told }) : wait(r.error, { told: !!out.told }) : { ok: false, error: r.error ?? 'This request is not waiting any more.' };
  }

  // The person's click. sha: what they were shown; to: the status the button named (a move is approved by its target).
  function decide(pid, key, id, { approve = false, sha: seen = null, to = null } = {}) {
    return inLine(`${pid}:${key}`, async () => {
      const r = recOf(pid, key, id); if (r?.state !== 'waiting') return { ok: false, error: 'This request is not waiting any more.' };
      if (approve !== true) {
        // what may have gone out is looked up first, so the record does not say "not sent" of something that was
        try { if (await lookUp(pid, key, id)) { tell(pid, recOf(pid, key, id)); return { ok: false, error: 'It had already gone out before you said no.' }; } } catch { /* Jira cannot be asked: the no stands */ }
        const x = change(pid, key, id, (y) => { y.state = 'declined'; y.doneAt = now(); }); tell(pid, x); return { ok: true };
      }
      if (r.sha !== seen || fingerprint(r) !== seen) return { ok: false, error: 'The request changed after you read it. Read it again.' };
      if (r.to && to !== r.to) return { ok: false, error: `The approval must name the status: "${r.to}".` };
      if (Date.now() - Date.parse(r.asked ?? r.at) > CLICK_WITHIN) return giveUp(pid, key, id, 'It waited for more than 7 days, so it is not sent any more.');
      { const away = notHere(pid, key); if (away) return { ok: false, error: `Not sent: ${away}` }; }
      return send(pid, key, id);
    });
  }

  // Test Lab was closed at any moment before: a request that was going out leaves the ticket's own draft in its place again,
  // what may have arrived is looked for in Jira, and the rest waits for a click. An outcome that was not written, or a
  // notification that was not shown, is made up for.
  const CUT = 'Test Lab was closed while it was going out. What may have arrived is looked for in Jira before anything is sent.';
  function recover() {
    for (const p of projects.all().projects) try {
      const cut = []; const all = Object.values(load(p.id).tickets);
      if (all.some((t) => t.draft?.asked || t.requests?.some((r) => r.state === 'sending'))) update(p.id, (st) => { for (const t of Object.values(st.tickets)) { if (t.draft?.asked) { cut.push(t.draft.asked); leave(t, 'waiting', CUT); } for (const r of t.requests ?? []) if (r.state === 'sending') { cut.push(r.id); r.state = 'waiting'; r.noted = false; r.error = CUT; r.sha = fingerprint(r); } } });
      const recent = (r) => Date.now() - Date.parse(r.takenAt) < CLICK_WITHIN;
      for (const r of Object.values(load(p.id).tickets).flatMap((t) => t.requests ?? [])) if (cut.includes(r.id) || (recent(r) && ((r.state === 'waiting' && !r.noted) || r.told !== r.state))) inLine(`${p.id}:${r.key}`, async () => {
        let x = recOf(p.id, r.key, r.id); if (!x) return; const was = cut.includes(r.id);
        if (was && x.state === 'waiting') { try { if (await lookUp(p.id, r.key, r.id)) return tellDone(p.id, recOf(p.id, r.key, r.id)); } catch { /* asked again with the click */ } x = recOf(p.id, r.key, r.id); }
        if (x.state === 'waiting' && !x.noted) say(p.id, x, was ? { kind: 'approval', id: `${p.id}:${r.id}:cut`, title: `${r.key}: a coordinator request was cut off`, body: x.error } : askedNote(p.id, x));
        tell(p.id, recOf(p.id, r.key, r.id));
      });
    } catch (err) { console.error('requests of', p.id, err.message); } // (one project's record never keeps the others, or the window, from starting)
  }
  return { shown, ask, decide, settle, unread, refusedNote, leave, recover };
}

module.exports = { createRequests };
