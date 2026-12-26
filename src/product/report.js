// The daily report: one Markdown file a day in a folder the team chose, about the time since the one before it. It is written
// while Test Lab is open; days missed because it was closed are written at the next look, seven at most. It is only a
// file. What it tells comes from the project's journal (below), which outlives the tickets' own state: that only keeps
// the last draft and post of each ticket.
const fs = require('node:fs'); const path = require('node:path');
const { customOf } = require('./custom'); const { createSafeFile } = require('./safe-file');

const CATCH_UP = 7;
const two = (n) => String(n).padStart(2, '0');
const dayOf = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const dueAt = (day, at) => { const [y, m, d] = day.split('-').map(Number); const [h, i] = at.split(':').map(Number); return new Date(y, m - 1, d, h, i); };
const plus = (day, n) => { const [y, m, d] = day.split('-').map(Number); return dayOf(new Date(y, m - 1, d + n)); };
const stamp = (d) => `${dayOf(d)} ${two(d.getHours())}:${two(d.getMinutes())}`;
const line = (x, max = 300) => { const t = String(x ?? '').replace(/\s+/g, ' ').trim(); return (t.length > max ? `${t.slice(0, max)}…` : t).replace(/([\\`*_[\]<>#|])/g, '\\$1'); };
const slug = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'project';

// What happened, one JSON line each: { at, what: 'run' | 'posted' | 'blocked' | 'waits' | 'refused' | 'publish', key, … }
function createJournal({ dir }) {
  const file = (pid) => path.join(dir, 'projects', pid, 'journal.jsonl');
  return {
    append(pid, entry) { try { fs.mkdirSync(path.dirname(file(pid)), { recursive: true }); fs.appendFileSync(file(pid), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`); } catch { /* the work goes on without its line */ } },
    between(pid, from, to) { let t = ''; try { t = fs.readFileSync(file(pid), 'utf8'); } catch { return []; } return t.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((e) => e && Date.parse(e.at) > +from && Date.parse(e.at) <= +to); },
    // older than the longest catch-up can ask for
    trim(pid, now = Date.now()) { try { if (fs.statSync(file(pid)).size < 1024 * 1024) return; const keep = fs.readFileSync(file(pid), 'utf8').split('\n').filter((l) => { try { return Date.parse(JSON.parse(l).at) > now - 14 * 86400e3; } catch { return false; } }); fs.writeFileSync(file(pid), keep.map((l) => `${l}\n`).join('')); } catch { /* none yet */ } },
  };
}

function build({ project, from, to, now, events, tickets = [] }) {
  const of = (what) => events.filter((e) => e.what === what); const runs = of('run'); const posted = of('posted'); const waiting = tickets.filter((t) => t.state === 'awaiting-approval');
  const cost = runs.reduce((s, r) => s + (Number(r.cost) || 0), 0); const by = (v) => runs.filter((r) => r.verdict === v).length; const cut = runs.filter((r) => r.limit); const bugs = posted.flatMap((p) => p.bugs ?? []);
  const part = (title, list) => (list.length ? `## ${title}\n\n${list.map((x) => `- ${x}`).join('\n')}\n` : null);
  return [`# ${line(project.name)}: test report, ${dayOf(to)}\n`,
    `From ${stamp(from)} to ${stamp(to)}, this computer's time.${+now - +to > 3600e3 ? ` Written later, on ${stamp(now)}: Test Lab was closed at the time.` : ''}\n`,
    `**${runs.length} run${runs.length === 1 ? '' : 's'}**: ${by('pass')} passed, ${by('fail')} failed, ${by('blocked')} blocked, ${runs.filter((r) => !r.verdict).length} without a verdict. ${posted.filter((p) => !p.retry).length} posted, ${bugs.length} bug${bugs.length === 1 ? '' : 's'} filed. Estimated cost: $${cost.toFixed(2)}.\n`,
    part('Tested', runs.filter((r) => r.verdict).map((r) => `${r.key}: **${r.verdict}**${r.summary ? `, ${line(r.summary)}` : ''}${r.build ? ` (${line(r.build, 100)})` : ''}${r.achilles ? ` · Achilles ${line(r.achilles, 20)}` : ''}`)),
    part('Posted', posted.map((p) => `${p.key}${p.retry ? ' (sent again after a refusal)' : p.auto ? ' (automatically)' : ''}: ${[p.comment ? 'comment' : null, p.files ? `${p.files} file${p.files === 1 ? '' : 's'}` : null, p.moved ? `moved to "${line(p.moved)}"` : null].filter(Boolean).join(', ') || 'nothing else'}${p.failed ? `. Not sent: ${line(p.failed)}` : ''}`)),
    part('Bugs filed', bugs.map((b) => `${line(b.key ?? 'no key')}: ${line(b.title)}`)),
    part(`Waiting for approval${+now - +to > 3600e3 ? ' (when this was written)' : ''}`, waiting.map((t) => `${t.key}: ${t.draft?.verdict ?? 'proposed bugs'}${t.draft?.gate?.blocked ? ', stopped by the check before posting' : ''}`)),
    part('Stopped by a limit', cut.map((r) => `${r.key}: ${line(r.why)}`)),
    part('Did not finish', runs.filter((r) => !r.verdict && !r.limit).map((r) => `${r.key}: ${line(r.why || r.state)}`)),
    part('Stopped by the check before posting', of('blocked').map((e) => `${e.key}: ${line(e.why)}`)),
    part('Had to wait', of('waits').map((e) => `${e.key}: ${line(e.why)}`)),
    part('Not started', of('refused').map((e) => `${e.key}: ${line(e.why)}`)),
    part('Published for runs', of('publish').map((e) => `${e.key}: ${e.ok ? line(e.text) : `${e.unsure ? 'may have gone through' : 'refused'}, ${line(e.asked)}: ${line(e.reason)}`}`)),
    runs.length || posted.length ? null : 'Nothing was tested in this time.\n'].filter(Boolean).join('\n');
}

// check(): writes what is due. Called every so often and at the start; what was written is remembered in reports.json.
function createReports({ dir, projects, journal, ticketsOf = () => [], mask = (_pid, x) => x, notify = () => {}, now = () => new Date() }) {
  const store = createSafeFile({ file: path.join(dir, 'reports.json'), what: 'the record of the daily reports', space: 2 });
  // the record as it should be on the disk, when it could not be saved there: gone by until it can, or a day counts as due again at every look
  let held = null; let unsaved = null; const read = () => (held ? structuredClone(held) : store.read() ?? {});
  const set = (x) => !!x && typeof x === 'object' && /^\d{4}-\d\d-\d\d$/.test(x.last ?? ''); const again = new Map(); // pid -> why it goes on from today
  const failed = new Map(); // pid -> { day, error }
  // a new file each time: one that is there already, whoever's it is, is never written over
  function put(folder, name, text) { for (let i = 1; i < 50; i += 1) { const f = path.join(folder, `${name}${i > 1 ? `-${i}` : ''}.md`); try { fs.writeFileSync(f, text, { flag: 'wx' }); return f; } catch (err) { if (err.code !== 'EEXIST') throw err; } } throw new Error('there are too many files with that name'); }
  function check() {
    const all = read(); const was = JSON.stringify(all); const list = projects.all().projects;
    for (const pid of Object.keys(all)) if (!list.find((p) => p.id === pid && (p.customOpen || customOf(p)?.report.at))) delete all[pid]; // switched off: nothing is caught up on later
    for (const p of list) {
      if (p.customOpen) continue; // a folder nobody confirmed gets nothing; the days are caught up on afterwards
      const r = customOf(p)?.report; if (!r?.at || !r.dir) continue; const t = now(); const today = dayOf(t); const newest = +t >= +dueAt(today, r.at) ? today : plus(today, -1);
      if (!all[p.id]) { all[p.id] = { last: newest, to: dueAt(newest, r.at).toISOString() }; continue; } // the first report is the next one due
      // A day that is still to come, or none at all: written while the clock was wrong, or damaged. It would stop every report until then.
      if (!set(all[p.id]) || all[p.id].last > today) {
        const why = set(all[p.id]) ? `Its record named ${all[p.id].last}, a day that is still to come (this computer's clock may have been wrong)` : 'Its record could not be read'; again.set(p.id, `${why}. The reports go on from ${newest}.`);
        notify({ kind: 'unfinished', id: `${p.id}:report-ahead:${all[p.id]?.last ?? ''}:${today}`, target: { screen: 'studio', pid: p.id }, title: `The daily report of ${p.name} had stopped`, body: again.get(p.id) }); all[p.id] = { last: plus(newest, -1), to: null };
      }
      let day = plus(all[p.id].last, 1); if (plus(day, CATCH_UP - 1) < newest) day = plus(newest, 1 - CATCH_UP);
      for (; day <= newest; day = plus(day, 1)) {
        const to = dueAt(day, r.at); const since = Date.parse(all[p.id].to ?? ''); const from = since < +to ? new Date(since) : dueAt(plus(day, -1), r.at); // from where the last one ended: the time may have been moved since
        try {
          const text = build({ project: p, from, to, now: t, events: mask(p.id, journal.between(p.id, from, to)), tickets: mask(p.id, ticketsOf(p.id)) }); // (masked before the text is cut and its signs escaped: a secret would not be known again after that)
          const f = put(r.dir, `test-lab-report-${slug(p.name)}-${day}`, text); all[p.id] = { last: day, to: to.toISOString(), file: f, at: t.toISOString() }; failed.delete(p.id);
        } catch (err) {
          const error = err.code === 'ENOENT' ? `the folder ${r.dir} is not there` : `${r.dir}: ${err.code ?? err.message}`;
          if (failed.get(p.id)?.day !== day) notify({ kind: 'unfinished', id: `${p.id}:report:${day}`, target: { screen: 'studio', pid: p.id }, title: `The daily report of ${p.name} could not be written`, body: `${error}. It is tried again by itself.` });
          failed.set(p.id, { day, error }); break;
        }
      }
      journal.trim(p.id, +t);
    }
    if (JSON.stringify(all) === was && !held) return;
    try { store.write(all); held = null; unsaved = null; } catch (err) {
      held = all; const why = err.code ?? err.message; if (!unsaved) notify({ kind: 'unfinished', id: `report-record:${dayOf(now())}`, target: { screen: 'settings' }, title: 'The record of the daily reports could not be saved', body: `${path.join(dir, 'reports.json')}: ${why}. The reports go on while Test Lab is open; after a restart the last one may be written once more. It is tried again by itself.` });
      unsaved = `${path.join(dir, 'reports.json')}: ${why}`;
    }
  }
  return { check, heard: store.heard, status: (pid) => { const x = read()[pid]; const f = failed.get(pid); return x || f ? { last: x?.file ? { file: x.file, at: x.at } : null, error: f?.error ?? null, unsaved, note: again.get(pid) ?? null } : null; } };
}
module.exports = { createReports, createJournal, build };
