// Whether a ticket of the list on disk (state.json) can be used as it is. Only what the app itself would stumble over is
// odd: a list that is none, a record that is no record, a state nobody knows. A field that is missing is no fault (an older
// Test Lab did not write it), and one this version does not know is left alone.
'use strict';
const { plain } = require('./safe-file');
const STATES = ['queued', 'running', 'needs-you', 'paused', 'posting', 'awaiting-approval', 'posted', 'rejected', 'failed', 'stopped', 'interrupted', 'skipped', 'removed'];
const none = (v) => v === undefined || v === null;
const text = (v) => none(v) || typeof v === 'string'; const record = (v) => none(v) || plain(v);
const list = (v) => none(v) || Array.isArray(v); const records = (v) => none(v) || (Array.isArray(v) && v.every(plain));
const all = (o, names, is) => names.find((n) => !is(o[n])) ?? null;

const oddWrites = (o, what) => (record(o) ? (o && !records(o.writes) ? `${what}.writes` : null) : what);
function oddDraft(d, what) {
  if (none(d)) return null; if (!plain(d)) return what;
  const f = all(d, ['text', 'unsent', 'summary', 'sha', 'move', 'at'], text) ?? all(d, ['defects', 'dropped', 'attachments', 'unattached', 'filed', 'done', 'lost', 'asks', 'bugs', 'renamed', 'wentOut'], records) ?? all(d, ['notes', 'warnings', 'secrets'], list) ?? all(d, ['pr', 'kept', 'tried', 'gate'], record);
  if (f) return `${what}.${f}`;
  for (const n of ['defects', 'dropped']) for (const x of d[n] ?? []) { const g = all(x, ['summary', 'body'], text) ?? all(x, ['attachments', 'unattached'], records); if (g) return `${what}.${n}.${g}`; }
  if (d.prior !== undefined && !record(d.prior)) return `${what}.prior`; if (d.prior?.draft) { const g = oddDraft(d.prior.draft, `${what}.prior`); if (g) return g; }
  for (const x of d.filed ?? []) if (!records(x.writes)) return `${what}.filed.writes`;
  return null;
}
// what is odd about it, as the name of the field, or null
function oddTicket(key, t) {
  if (!plain(t)) return 'the whole record'; if (t.key !== key) return 'key'; if (!STATES.includes(t.state)) return 'state';
  const f = all(t, ['summary', 'status', 'type', 'error', 'stage', 'stageName', 'queuedAt'], text) ?? (Array.isArray(t.runs) ? null : 'runs') ?? all(t, ['runs', 'history', 'requests', 'earlier', 'filedBugs', 'sent', 'maybeFiled', 'unsettled', 'answers', 'settledParts'], records) ?? all(t, ['posted', 'sending', 'shelved', 'deferred'], record);
  if (f) return f; const id = t.runs.find((r) => typeof r.id !== 'string'); if (id) return 'runs.id'; const pub = t.runs.find((r) => !records(r.published) || !list(r.over)); if (pub) return 'runs.published';
  for (const h of t.history ?? []) { if (!records(h.bugs)) return 'history.bugs'; const g = all(h, ['text', 'name', 'summary', 'verdict'], text); if (g) return `history.${g}`; }
  for (const r of t.requests ?? []) { if (typeof r.id !== 'string') return 'requests.id'; const g = oddWrites(r, 'requests') ?? oddDraft(r.draft, 'requests.draft'); if (g) return g; if (['waiting', 'sending'].includes(r.state) && !plain(r.draft)) return 'requests.draft'; } // (one that was refused unread never had one)
  return oddWrites(t.posted, 'posted') ?? (records(t.posted?.early) ? null : 'posted.early') ?? oddWrites(t.sending, 'sending') ?? oddDraft(t.draft, 'draft') ?? oddDraft(t.shelved, 'shelved') ?? oddDraft(t.draftBefore, 'draftBefore') ?? (t.earlier ?? []).reduce((was, d) => was ?? oddDraft(d, 'earlier'), null);
}
// The list without the odd tickets: { j, odd: [{ name, field }] }, or null when there is none
function siftTickets(j) {
  const odd = Object.entries(j.tickets ?? {}).map(([name, t]) => ({ name, field: oddTicket(name, t) })).filter((x) => x.field); if (!odd.length) return null;
  const out = new Set(odd.map((x) => x.name)); return { j: { ...j, tickets: Object.fromEntries(Object.entries(j.tickets).filter(([k]) => !out.has(k))) }, odd };
}
// an odd ticket as the last good copy has it, if that knows it
const mendTickets = (j, copy, odd) => { const back = odd.filter((x) => copy?.tickets?.[x.name]); return { j: { ...j, tickets: { ...j.tickets, ...Object.fromEntries(back.map((x) => [x.name, copy.tickets[x.name]])) } }, back: back.map((x) => x.name) }; };
module.exports = { oddTicket, siftTickets, mendTickets, STATES };
