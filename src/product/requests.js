// Jira actions the coordinator asks Test Lab for: a comment, a status move, or a comment and the move that follows it, on
// one ticket of a project. The request is a file any program on this computer could have written, so it is data (and without the
// coordinator's proof it always waits for the person): only its
// own few fields are read, everything about it is checked here, and nothing in it can approve it, change a switch or name
// another project. Test Lab sends it with its own Jira client, either after the person's click on exactly what they saw
// (fingerprint), or without a click where the project's coordinator switches allow it and no check finds anything. A move
// goes out only after the comment of its request is posted. The record, refusals too, stays on the ticket.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { mayAlone, donePicked, allStages } = require('./projects');
const { textDoubt } = require('./doubts');
const { IN_TIME } = require('./secrets');

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const now = () => new Date().toISOString();
const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
const HOW = { comment: 'posted without approval: the coordinator comment switch is on', move: 'moved without approval: the coordinator move switch is on', both: 'posted and moved without approval: the coordinator comment and move switches are on' };
const HOUR = 3600e3; const DAY = 24 * HOUR;
const TEXT_MAX = 30000; const WAITING_MAX = 20; const KEPT = 200; const REFUSED_KEPT = 20; const FILES_MAX = 10;
const ALONE_PER_HOUR = 20; // requests sent without a click, over all projects; more than that wait
const TAKEN_WITHIN = DAY; // an older request is not taken
const CLICK_WITHIN = 7 * DAY; // one that waited longer is not sent any more
const IDS_KEPT = 90 * DAY;
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/;
const NOT_A_BUG = /^\s*(?:[✓✗⊘]\s*)?(?:\*\*)?not a bug(?::\*\*|\*\*:|:)\s*\S/i; // a coordinator's answer to a bug ticket
const UNPROVEN = 'It does not show that the coordinator Test Lab started wrote it, so any program on this computer may have. Restart the coordinator in the console if it was running before Test Lab was updated; one started outside Test Lab always needs your click.';
const LEADS = /^The comment does not open with its verdict line/;

// The mark a review leaves next to a file: <file>.reviewed.json, { "reviewed": true, "sha256": "<of the file>" }.
function reviewDoubt(file, hash) {
  let m = null; try { m = JSON.parse(fs.readFileSync(`${file}.reviewed.json`, 'utf8')); } catch { m = null; }
  if (m?.reviewed !== true && m?.masked !== true) return 'is not marked as reviewed or masked';
  return m.sha256 === hash ? null : 'changed after it was reviewed';
}

// What one click approves: everything that is sent, and what of it already went.
const fingerprint = (r) => sha(JSON.stringify([r.id, r.key, r.action, r.text ?? null, r.from ?? null, r.to ?? null, (r.attachments ?? []).map((a) => [a.path, a.sha256]), (r.writes ?? []).filter((w) => w.ok).map((w) => [w.kind, w.path ?? null])])).slice(0, 16);
// Its writes in the order they go: the comment, its files, then the move.
const slotOf = (w) => (w.kind === 'attachment' ? w.path : w.kind);
const partsOf = (r) => [...(r.text != null ? [{ kind: 'comment', text: r.text }] : []), ...(r.attachments ?? []).map((a) => ({ kind: 'attachment', path: a.path, name: a.name })), ...(r.to ? [{ kind: 'move', to: r.to }] : [])];
const wentIn = (r, w) => (r.writes ?? []).some((x) => x.ok && slotOf(x) === slotOf(w));
const allWent = (r) => partsOf(r).every((w) => wentIn(r, w));

function createRequests({ projects, load, update, jiraFor, notify, inLine, arrived, vetAttachments, attachChecked, secretsOf, masker, knownIn, looksSecret, secretsIn, fileSecret, unreadEnv, hideSecrets, busy = () => null, landedMs = 45e3, commentWarnings, saidError, startedAt, onRequest = () => {} }) {
  const maskFor = (project) => masker(secretsOf(project));
  // what is shown or kept beside the request itself: no value the secrets check finds stays in it
  const hideFor = (project) => { const mask = maskFor(project); const known = knownIn(project); return (x) => hideSecrets(mask(x), known); };
  const recOf = (pid, key, id) => (load(pid).tickets[key]?.requests ?? []).find((r) => r.id === id) ?? null;
  const change = (pid, key, id, fn) => { let out = null; update(pid, (st) => { const r = st.tickets[key]?.requests?.find((x) => x.id === id); if (r && fn(r, st.tickets[key]) !== false) { r.sha = fingerprint(r); out = r; } }); return out; };
  const target = (pid, key) => ({ screen: 'ticket', pid, key });
  const what = (r) => (r.action === 'move' ? `move it to "${r.to}"` : r.action === 'both' ? `post a comment and move it to "${r.to}"` : 'post a comment');
  // the switches as they are now, for something written at r.at; a move to a Done status needs that status picked as well
  const may = (pid, r) => { const p = projects.get(pid); return r.fresh && (r.text == null || mayAlone(p, 'coordComment', r.at)) && (!r.to || (mayAlone(p, 'coordMove', r.at) && (!r.done || (mayAlone(p, 'coordDone', r.at) && donePicked(p, r.to))))); };
  const did = (r) => (r.action === 'move' ? `Moved to "${r.to}"` : r.action === 'both' ? `Posted, then moved to "${r.to}"` : 'Posted');
  const answer = (r) => (r.state === 'refused' ? { ok: false, id: r.id, ticket: r.key, state: 'refused', error: r.error } : { ok: true, id: r.id, ticket: r.key, action: r.action, state: r.state === 'sending' ? 'waiting' : r.state, ...(r.how ? { how: r.how } : {}), ...(r.url ? { url: r.url } : {}), ...(r.state !== 'done' && r.writes?.some((w) => w.ok) ? { sent: r.writes.filter((w) => w.ok).map((w) => w.name ?? w.kind) } : {}),
    note: r.state === 'done' ? `${did(r)}, ${r.how}.` : r.state === 'declined' ? `The owner said no: ${r.writes?.some((w) => w.ok) ? 'the rest is not sent' : 'nothing is sent'}. Do not ask for the same again.` : `It waits for the owner's click in Test Lab.${[...(r.hold ?? []), r.error].filter(Boolean).map((h) => ` ${h}`).join('')}` });
  // the outcome beside the file; told: which one was written there, so a start after a crash writes what is missing
  const tell = (pid, r) => { let ok = true; try { ok = onRequest({ file: r.file, ...answer(r) }) !== false; } catch { ok = false; } if (ok && r.told !== r.state) change(pid, r.key, r.id, (x) => { if (x.state !== r.state) return false; x.told = r.state; return true; }); };
  // noted: the person was told that it waits (or a start tells them)
  const say = (pid, r, n) => { notify({ target: target(pid, r.key), ...n }); change(pid, r.key, r.id, (x) => { x.noted = true; }); };
  const askedNote = (pid, r) => ({ kind: 'approval', id: `${pid}:${r.id}`, title: `${r.key}: the coordinator asks to ${what(r)}`, body: r.hold.join(' ') || (r.action === 'move' ? `From "${r.from}" to "${r.to}".` : r.text) });
  const quiet = new Map(); // ticket or "limit" -> when it was last told: refusals and the hourly limit do not pile up
  const seldom = (k, ms) => { if (Date.now() - (quiet.get(k) ?? 0) < ms) return false; quiet.set(k, Date.now()); return true; };
  const refusedNote = (pid, key, error) => { if (seldom(`no:${key}`, 10 * 60e3)) notify({ kind: 'approval', id: `refused:${key}:${now()}`, target: pid ? target(pid, key) : null, title: `${key}: a coordinator request was refused`, body: error }); };
  const lately = () => projects.all().projects.reduce((n, p) => n + Object.values(load(p.id).tickets).reduce((m, t) => m + (t.requests ?? []).filter((r) => r.autoAt && Date.now() - Date.parse(r.autoAt) < HOUR).length, 0), 0);
  function store(pid, r, { rid = null, sum = null, issue = null } = {}) {
    update(pid, (st) => {
      if (rid) { st.asked = Object.fromEntries(Object.entries(st.asked ?? {}).filter(([, x]) => Date.now() - Date.parse(x.at) < IDS_KEPT)); st.asked[rid] ??= { at: now(), key: r.key, id: r.id, file: r.file, sum }; }
      // a ticket Test Lab does not have yet: known from now on, never queued by this. "away": should the pickup query find
      // it later, it is queued then as any other
      if (!st.tickets[r.key] && issue) st.tickets[r.key] = { key: r.key, summary: issue.summary, status: issue.status, type: issue.type, assignee: issue.assignee, stage: 'main', stageName: allStages(projects.get(pid))[0].name, state: 'skipped', away: true, queuedAt: now(), runs: [], history: [] };
      const x = st.tickets[r.key]; if (!x) return; const l = [...(x.requests ?? []), r]; const open = (y) => y.state === 'waiting' || y.state === 'sending'; const no = l.filter((y) => y.state === 'refused'); const past = l.filter((y) => !open(y) && y.state !== 'refused');
      x.requests = l.filter((y) => open(y) || (y.state === 'refused' ? no.indexOf(y) >= no.length - REFUSED_KEPT : past.indexOf(y) >= past.length - KEPT));
    });
  }

  // why Jira's own state forbids it now, or null (the team's never-touch statuses and skip label, and what the request
  // says). A Done status the person picked for the coordinator may be moved to although it is never-touch.
  function forbidden(project, r, issue) {
    const m = project.practices.moves;
    if (m.never.some((s) => same(s, issue.status))) return `${r.key} is in "${issue.status}", which the team said Test Lab never touches.`;
    if (m.skipLabel && (issue.labels ?? []).includes(m.skipLabel)) return `${r.key} has the label "${m.skipLabel}".`;
    if (!r.to) return null;
    if (m.never.some((s) => same(s, r.to)) && !donePicked(project, r.to)) return `"${r.to}" is a status the team said Test Lab never touches. The owner can allow a Done status for the coordinator in Settings → Permissions → May also move to Done.${r.text == null ? ' Such a move is then asked for in one request with the comment that explains it.' : ''}`;
    return same(issue.status, r.from) ? null : `The request says ${r.key} is in "${r.from}", but Jira says it is in "${issue.status}".`;
  }
  const wayTo = async (jira, r) => (await jira.transitions(r.key)).find((x) => same(x.to, r.to)) ?? null;
  const noWay = (r) => `Jira offers no move to "${r.to}" from where ${r.key} is.`;
  // a request says where the ticket was when it was written: a status that changed since makes it an old one
  const movedSince = async (jira, r) => { const at = await jira.statusChanged(r.key); return at && Date.parse(at) > Date.parse(r.asked) ? `The status of ${r.key} changed after this was asked. Look at the ticket and ask again.` : null; };
  // A comment asked for on this ticket that is not on it: a move asked for on its own waits for the person.
  function commentOpen(t, id) {
    const l = (t?.requests ?? []).filter((r) => r.id !== id && r.comment && !r.replay); const commentIn = (r) => (r.writes ?? []).some((w) => w.kind === 'comment' && w.ok);
    if (l.some((r) => ['waiting', 'sending'].includes(r.state))) return 'A comment asked for on this ticket still waits, so its move waits too.';
    const last = l.at(-1); return last?.unread ? 'A request for this ticket could not be read, perhaps its comment, so its move waits for you.' : last && !commentIn(last) ? 'The last comment asked for on this ticket was not posted, so its move waits for you.' : null;
  }

  // A write whose answer never came may still be on its way: it is looked for until it could have landed, then it is not there.
  async function landed(jira, key, w, since) {
    const end = Math.min(Date.parse(since), Date.now()) + landedMs;
    for (;;) { const late = Date.now() >= end; if (await arrived(jira, key, w)) return true; if (late) return false; await new Promise((r) => { setTimeout(r, Math.max(20, Math.min(2000, end - Date.now()))); }); }
  }

  // the checks of a comment: what makes it wait for a person although the switch is on
  async function commentDoubts(project, jira, r, body, refused, given, held) {
    const known = knownIn(project); const vault = secretsOf(project); const out = commentWarnings(body, project.practices).filter((w) => !(LEADS.test(w) && NOT_A_BUG.test(body)));
    if (HIDDEN.test(r.text)) out.push('The comment has invisible characters.');
    const secret = looksSecret('The comment', secretsIn(given, known)); if (secret) out.push(`${secret}${vault.some((k) => given.includes(k)) ? ' The ones Test Lab knows are shown and sent as ••••••.' : ''}`);
    const named = textDoubt(body, r.attachments, refused); if (named) out.push(`${named[0].toUpperCase()}${named.slice(1)}.`);
    for (const x of refused) out.push(`${x.name} cannot be attached: ${x.why}.`);
    const free = mayAlone(project, 'coordUnreviewed', r.at);
    const until = Date.now() + IN_TIME; const env = unreadEnv(known); if (env) out.push(env);
    for (const a of r.attachments) {
      const why = free ? null : reviewDoubt(a.path, a.sha256); if (why) out.push(`${a.name} ${why}.`);
      const s = fileSecret(a, known, until, held.get(a.path)); if (s) out.push(s);
    }
    try { if (await arrived(jira, r.key, { kind: 'comment', text: r.text })) out.push(`${r.key} already has a comment with this text.`); } catch (err) { out.push(`Jira could not be asked whether this comment is there already: ${err.message}.`); }
    return out.map(hideFor(project));
  }

  // A request file that could not be read. It may have been the comment that belongs to a move, so it is kept on the ticket
  // its name gives, and a move asked for on its own waits for the person.
  function unread(file, error) {
    const key = /^([A-Z][A-Z0-9]+-\d+)(?:-.*)?\.json$/.exec(file)?.[1]; const all = projects.all().projects;
    const p = key && (all.find((x) => load(x.id).tickets[key]) ?? all.find((x) => key.startsWith(`${x.jira.projectKey}-`))); if (!p) return refusedNote(null, file, error);
    return inLine(`${p.id}:${key}`, async () => {
      let issue = null; if (!load(p.id).tickets[key]) { try { issue = await jiraFor(p).issue(key); if (issue.key !== key) issue = null; } catch { issue = null; } }
      const r = { id: `jr-${sha(JSON.stringify([key, file, now()])).slice(0, 12)}`, key, action: 'comment', comment: true, unread: true, by: 'coordinator', file, at: now(), takenAt: now(), doneAt: now(), state: 'refused', told: 'refused', error: `The file ${file} could not be read: ${hideFor(p)(error)}`.slice(0, 400), hold: [], writes: [], tried: {}, attachments: [] };
      r.sha = fingerprint(r); store(p.id, r, { issue }); refusedNote(p.id, key, r.error);
    });
  }

  // One request from the coordinator's folder. madeAt: when the file was written; file: its name; proven: it
  // carried the proof only the coordinator's session was given (src/coordinator.js), which is never passed on to here.
  function ask(pid, key, input = {}, { madeAt = null, file = '', proven = false } = {}) {
    return inLine(`${pid}:${key}`, async () => {
      const project = projects.get(pid); const str = (v) => (typeof v === 'string' ? v.trim() : '');
      if (!project || !key.startsWith(`${project.jira.projectKey}-`)) { const error = `${key} is not a ticket of this Test Lab project.`; refusedNote(null, key, error); return { ok: false, error }; }
      const { action } = input; const rid = str(input.id); const sum = sha(JSON.stringify(input)); const at = madeAt ?? now(); const okId = /^[\w.-]{8,80}$/.test(rid);
      const hasText = action === 'comment' || (action === 'move' && input.text != null); const mv = input.move && typeof input.move === 'object' ? input.move : action === 'move' || input.to != null ? { from: input.from, to: input.to } : null;
      const r = { id: `jr-${sha(JSON.stringify([key, okId ? rid : [file, at, sum]])).slice(0, 12)}`, key, action: hasText && mv ? 'both' : hasText ? 'comment' : 'move', by: 'coordinator', file, at, takenAt: now(), fresh: Date.parse(at) >= startedAt, state: 'waiting', hold: [], writes: [], tried: {}, ...(hasText ? { comment: true } : {}), ...(mv ? { from: str(mv.from).slice(0, 80), to: str(mv.to).slice(0, 80) } : {}) };
      let issue = null; const mask = maskFor(project);
      const no = (error, { replay = false } = {}) => {
        const hide = hideFor(project);
        const x = { ...r, ...(replay ? { id: `jr-${sha(JSON.stringify([key, file, at, 'again'])).slice(0, 12)}`, replay: true } : {}), state: 'refused', error: hide(error), doneAt: now(), ...(hasText ? { text: hide(str(input.text).slice(0, 40000)).slice(0, 2000) } : {}), ...(r.to != null ? { from: hide(r.from), to: hide(r.to) } : {}), attachments: [], told: 'refused' };
        x.sha = fingerprint(x); store(pid, x, { rid: okId && !replay ? rid : null, sum, issue }); refusedNote(pid, key, x.error); return answer(x);
      };
      if (/\btlp_[\w-]{20}/.test(JSON.stringify(input))) return no('The coordinator\'s proof goes in "proof" and nowhere else.');
      if (action === 'bug') return no('Bugs go in the proposals folder, not here.');
      if (action !== 'comment' && action !== 'move') return no('"action" must be "comment" or "move"; Test Lab does nothing else for the coordinator.');
      const named = /^([A-Z][A-Z0-9]+-\d+)(?:-.*)?\.json$/.exec(file)?.[1]; if (file && named !== key) return no(`The file is named "${file}" but its ticket is ${key}. Name it ${key}-<anything>.json.`);
      if (!okId) return no('A request needs its own new "id": 8 to 80 letters, digits, dots or dashes, never used before.');
      const used = load(pid).asked?.[rid];
      if (used) { const was = used.key === key && used.file === file && used.sum === sum ? recOf(pid, key, used.id) : null; return was ? answer(was) : no(`The id "${rid}" was used before (${used.key}, ${used.at}): a request is good for one time. Ask again with a new id.`, { replay: true }); }
      const asked = Date.parse(input.at); if (Number.isNaN(asked)) return no('A request needs "at": the time you write it, such as 2026-05-01T10:15:00Z.');
      if (asked - Date.now() > 5 * 60e3) return no(`"at" is in the future: ${input.at}.`);
      if (Date.now() - asked > TAKEN_WITHIN) return no(`The request is from ${new Date(asked).toISOString()}: one older than a day is not taken. Look at the ticket and ask again.`);
      r.asked = new Date(Math.min(asked, Date.parse(at))).toISOString();
      const jira = jiraFor(project); const waiting = (load(pid).tickets[key]?.requests ?? []).filter((x) => x.state === 'waiting');
      if (waiting.length >= WAITING_MAX) return no(`${WAITING_MAX} requests already wait on ${key}.`);
      let body = ''; let refused = []; let given = ''; const held = new Map(); // path -> its bytes, read once: what is hashed is what is looked through
      if (hasText) {
        body = str(input.text).replace(/\r\n?/g, '\n'); if (!body) return no('A comment needs its "text".');
        given = body; body = mask(body); // a password or token Test Lab knows is never kept, shown or posted
        const line = project.practices.comments.disclose; if (line && body.endsWith(line)) body = body.slice(0, -line.length).trimEnd();
        r.text = line ? `${body}\n\n${line}` : body; if (r.text.length > TEXT_MAX) return no(`The comment has ${r.text.length} characters; the limit is ${TEXT_MAX}.`);
        const list = input.attachments ?? []; if (!Array.isArray(list) || list.some((x) => typeof x !== 'string')) return no('"attachments" must be a list of file paths.');
        if (list.length > FILES_MAX) return no(`The request names ${list.length} files; a comment takes at most ${FILES_MAX}. Nothing was sent: choose the ones that matter, or ask for a second comment.`);
        const v = vetAttachments(list, project); refused = v.refused;
        r.attachments = v.out.map((a) => { const b = fs.readFileSync(a.path); held.set(a.path, b); return { ...a, size: b.length, sha256: sha(b) }; });
        if (waiting.some((x) => x.text === r.text)) return no('The same comment already waits for the owner.');
      } else if (input.attachments != null) return no('Files go with a comment: give the request its "text".');
      if (mv) {
        if (!r.from || !r.to) return no('A move needs "from" (the status Jira shows now) and "to".');
        if (same(r.from, r.to)) return no('"from" and "to" are the same status.');
        if (waiting.some((x) => x.to && same(x.to, r.to))) return no('The same move already waits for the owner.');
      }
      try { issue = await jira.issue(key); } catch (err) { return no(`Jira could not be asked about ${key}: ${err.message}. Ask again later, with a new id.`); }
      if (issue.key !== key) { const now_ = issue.key; issue = null; return no(`Jira has ${key} as ${now_} now.`); }
      const stop = forbidden(project, r, issue); if (stop) return no(stop);
      if (mv) {
        let way; let old; try { way = await wayTo(jira, r); old = await movedSince(jira, r); } catch (err) { return no(`Jira could not be asked for the moves of ${key}: ${err.message}. Ask again later, with a new id.`); }
        if (old) return no(old); if (!way) return no(noWay(r));
        r.to = way.to; r.from = issue.status; r.done = way.category !== 'new' && way.category !== 'indeterminate'; // not known counts as Done
        const hand = busy(pid, key);
        if (r.done && !hasText) return no(`"${r.to}" is a Done status: ask for that move in one request with the comment that explains it ("text" and "move" in the same file).`);
        if (r.done && hand) return no(`${key} ${hand}, so it is not moved to "${r.to}". Ask again when that is settled.`);
        if (r.done && !(mayAlone(project, 'coordDone', at) && donePicked(project, r.to))) r.hold.push(`"${r.to}" is a Done status, which needs your click.`);
        if (!r.done && hand) r.hold.push(`${key} ${hand}, so the move waits for you.`);
        const open = hasText ? null : commentOpen(load(pid).tickets[key], r.id); if (open) r.hold.push(open);
        if (hasText && mayAlone(project, 'coordComment', at) !== mayAlone(project, 'coordMove', at)) r.hold.push(`Only its ${mayAlone(project, 'coordMove', at) ? 'move' : 'comment'} may go without you; they go together, so both wait for your click.`);
      }
      if (hasText) r.hold.push(...await commentDoubts(project, jira, r, body, refused, given, held));
      if (!proven) r.hold.push(UNPROVEN);
      const free = !r.hold.length && may(pid, r); const over = free && lately() >= ALONE_PER_HOUR;
      if (over) r.hold.push(`Test Lab already did ${ALONE_PER_HOUR} coordinator requests without a click in the last hour; the rest waits for you.`);
      r.sha = fingerprint(r); store(pid, r, { rid, sum, issue });
      if (!recOf(pid, key, r.id)) return { ok: false, error: `${key} left Test Lab meanwhile.` };
      if (free && !over) { await send(pid, key, r.id, { auto: true }); return answer(recOf(pid, key, r.id)); }
      if (!over || seldom('limit', HOUR)) say(pid, r, over ? { ...askedNote(pid, r), title: `More than ${ALONE_PER_HOUR} coordinator requests in an hour: the rest waits for you` } : askedNote(pid, r)); else change(pid, key, r.id, (x) => { x.noted = true; });
      return answer(r);
    });
  }

  function finish(pid, key, id) {
    const done = change(pid, key, id, (x, t) => { x.state = 'done'; x.doneAt = now(); x.error = null; x.how = x.writes.every((w) => w.auto) ? HOW[x.action] : x.writes.some((w) => w.auto) ? 'partly without approval, the rest approved by you' : 'approved by you'; x.hold = []; if (x.to) t.status = x.to; });
    if (done.writes.every((w) => w.auto)) notify({ kind: 'alone', id: `${pid}:${id}`, target: target(pid, key), title: `${key}: ${done.action === 'move' ? `moved to "${done.to}"` : done.action === 'both' ? `posted a comment and moved to "${done.to}"` : 'posted a comment'} for the coordinator`, body: 'Without approval, as you allowed in Settings → Permissions.' });
    tell(pid, done); return done;
  }
  const wrote = (x, w, more = {}) => { delete x.tried[slotOf(w)]; x.writes.push({ kind: w.kind, ...(w.path ? { path: w.path, name: w.name } : {}), ok: true, at: now(), auto: x.auto === true, ...more }); };
  // What was tried and never answered (a lost answer, Test Lab closed): looked up in Jira, and noted when it is there.
  async function settle(pid, key, id) {
    const r = recOf(pid, key, id); const jira = jiraFor(projects.get(pid));
    for (const w of partsOf(r)) { const tried = r.tried?.[slotOf(w)]; if (tried && !wentIn(r, w) && await arrived(jira, key, { ...w, tried })) change(pid, key, id, (x) => { wrote(x, w); }); }
    return allWent(recOf(pid, key, id)) ? finish(pid, key, id) : null;
  }

  // The writes of one request, each noted on disk before it goes. auto: without a click, so the switches are asked before
  // every one. What went is never sent again; what may have arrived is looked for in Jira first.
  async function send(pid, key, id, { auto = false } = {}) {
    const project = projects.get(pid); const r = change(pid, key, id, (x) => { if (x.state !== 'waiting') return false; x.state = 'sending'; x.error = null; x.auto = auto; if (auto) x.autoAt = now(); return true; });
    if (!r) return { ok: false, error: 'This request is not waiting any more.' };
    const jira = jiraFor(project); const went = (w) => wentIn(recOf(pid, key, id), w); const some = () => recOf(pid, key, id).writes.some((w) => w.ok);
    const back = (error, failed = true) => { const x = change(pid, key, id, (y) => { y.state = 'waiting'; y.error = error; y.noted = false; }); say(pid, x, failed ? { kind: 'post-failed', id: `${pid}:${id}:${now()}`, title: `${key}: ${some() ? 'only part of what the coordinator asked for was sent' : 'what the coordinator asked for was not sent'}`, body: error } : { kind: 'approval', id: `${pid}:${id}:${now()}`, title: `${key}: the rest of a coordinator request waits for you`, body: error }); tell(pid, x); return { ok: false, error }; };
    const off = () => back(`The switch was turned off${some() ? '; what is posted stays, the rest waits' : ''}.`, false);
    const held = new Map(); // the files as they were compared with what was checked: these bytes go, whatever lies there by then
    const once = async (w, go) => {
      const tried = recOf(pid, key, id).tried[slotOf(w)]; let got = {};
      if (!(tried && await landed(jira, key, { ...w, tried }, recOf(pid, key, id).gaveUp?.[slotOf(w)] ?? tried))) {
        change(pid, key, id, (x) => { x.tried[slotOf(w)] = now(); });
        try { got = (await go()) ?? {}; } catch (err) { change(pid, key, id, (x) => { if (err.unsure) (x.gaveUp ??= {})[slotOf(w)] = now(); else delete x.tried[slotOf(w)]; }); throw err; }
      }
      change(pid, key, id, (x) => { wrote(x, w); if (got.url) x.url = got.url; });
    };
    // why the move may not be made now, or null; way: how
    const mv = { kind: 'move', to: r.to }; let way = null;
    const noMove = async (issue) => {
      const stop = forbidden(project, r, issue) ?? await movedSince(jira, r); if (stop) return stop;
      const hand = busy(pid, key); if (hand && (r.done || auto)) return `${key} ${hand}.`;
      way = await wayTo(jira, r); if (!way) return noWay(r);
      return !r.done && way.category !== 'new' && way.category !== 'indeterminate' ? `"${r.to}" is a Done status now. Ask again.` : null;
    };
    try {
      const issue = await jira.issue(key); const there = r.to && (went(mv) || (r.tried.move && same(issue.status, r.to))); // an earlier try had arrived
      const stop = there ? null : r.to ? await noMove(issue) : forbidden(project, r, issue); if (stop) return back(`Not sent: ${stop}`);
      if (r.text != null) {
        for (const a of r.attachments) if (!went({ kind: 'attachment', path: a.path })) { let h = null; try { const b = fs.readFileSync(a.path); h = sha(b); held.set(a.path, b); } catch { h = null; } if (h !== a.sha256) return back(`Not sent: ${a.name} ${h ? 'changed' : 'is gone'} since you were shown it.`); }
        for (const w of partsOf(r)) {
          if (w.kind === 'move' || went(w)) continue; if (auto && !may(pid, r)) return off();
          await once(w, () => (w.kind === 'comment' ? jira.comment(key, r.text) : attachChecked(jira, project, key, w.path, held.get(w.path)).then(() => null)));
        }
      }
      if (r.to && !went(mv)) {
        // the comment took its time: the ticket is looked at once more, and it only moves with its comment on it
        if (r.text != null && !there) { const no = !went({ kind: 'comment' }) ? 'its comment is not posted.' : await noMove(await jira.issue(key)); if (no) return back(`The comment is posted, but not moved: ${no}`); }
        if (auto && !may(pid, r)) return off();
        await once(mv, () => jira.transition(key, way.id));
      }
    } catch (err) { return back(`${some() ? 'Only partly sent' : 'Not sent'}: ${saidError(err)}`); }
    const done = finish(pid, key, id); return { ok: true, state: 'done', url: done.url ?? null };
  }

  // The person's click. sha: what they were shown; to: the status the button named (a move is approved by its target).
  function decide(pid, key, id, { approve = false, sha: seen = null, to = null } = {}) {
    return inLine(`${pid}:${key}`, async () => {
      const r = recOf(pid, key, id); if (r?.state !== 'waiting') return { ok: false, error: 'This request is not waiting any more.' };
      if (approve !== true) {
        // what may have gone out is looked up first, so the record does not say "not sent" of something that was
        if (Object.keys(r.tried ?? {}).length) { try { if (await settle(pid, key, id)) return { ok: false, error: 'It had already gone out before you said no.' }; } catch { /* Jira cannot be asked: the no stands */ } }
        const x = change(pid, key, id, (y) => { y.state = 'declined'; y.doneAt = now(); }); tell(pid, x); return { ok: true };
      }
      if (r.sha !== seen || fingerprint(r) !== seen) return { ok: false, error: 'The request changed after you read it. Read it again.' };
      if (r.to && to !== r.to) return { ok: false, error: `The approval must name the status: "${r.to}".` };
      if (Date.now() - Date.parse(r.asked ?? r.at) > CLICK_WITHIN) { const x = change(pid, key, id, (y) => { y.state = 'refused'; y.doneAt = now(); y.error = 'It waited for more than 7 days, so it is not sent any more.'; }); tell(pid, x); return { ok: false, error: x.error }; }
      return send(pid, key, id);
    });
  }

  // Test Lab was closed at any moment before: what was going out is looked up in Jira and noted, the rest waits for a click;
  // an outcome that was not written, or a notification that was not shown, is made up for.
  function recover() {
    for (const p of projects.all().projects) {
      const all = Object.values(load(p.id).tickets).flatMap((t) => t.requests ?? []); const cut = all.filter((r) => r.state === 'sending').map((r) => r.id);
      if (cut.length) update(p.id, (st) => { for (const t of Object.values(st.tickets)) for (const r of t.requests ?? []) if (cut.includes(r.id)) { r.state = 'waiting'; r.noted = false; r.error = 'Test Lab was closed while it was going out. What may have arrived is looked for in Jira before anything is sent.'; r.sha = fingerprint(r); } });
      const recent = (r) => Date.now() - Date.parse(r.takenAt) < CLICK_WITHIN;
      for (const r of all) if (cut.includes(r.id) || (recent(r) && ((r.state === 'waiting' && !r.noted) || r.told !== r.state))) inLine(`${p.id}:${r.key}`, async () => {
        let x = recOf(p.id, r.key, r.id); if (!x) return; const was = cut.includes(r.id);
        if (was) { try { if (await settle(p.id, r.key, r.id)) return; } catch { /* asked again with the click */ } x = recOf(p.id, r.key, r.id); }
        if (x.state === 'waiting' && !x.noted) say(p.id, x, was ? { kind: 'approval', id: `${p.id}:${r.id}:cut`, title: `${r.key}: a coordinator request was cut off`, body: x.error } : askedNote(p.id, x));
        tell(p.id, recOf(p.id, r.key, r.id));
      });
    }
  }
  recover();
  return { ask, decide, unread, refusedNote };
}

module.exports = { createRequests };
