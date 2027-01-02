// The ticket's bugs, each once: those filed (from the draft or the post), those waiting to be filed with the post, those
// only reported in the comment, and the runs' defect records (D-ids). Loaded by the window (a plain script) and by the
// tests (CommonJS). They are joined by what names them, strongest first: the Jira key; the run's defect id (kept on a
// filing or a bug since this build, else a tag next to the bug's title, "(D3, medium)", or a record that names the
// filed key); the same title; between a filed bug and the comment's, one title holding every word of the other (5 words
// or more, one candidate only). A bug that still has no id is matched to one of the run's confirmed defects by what it
// shares with it: the files it carries that are the defect's evidence, then the words of its title against the
// defect's own words (and, for the comment's bugs, the prose the comment tags with that id, "… opens Checkout (D1,
// low)"). One bug per defect, the best pairs first, and only a clear winner: two rows beat a wrong merge.
// A run numbers its defects from D1, so a number names a bug only within its run: of two runs, D1 and D1 are two bugs unless
// key or title says otherwise. Bugs filed from earlier drafts stay on the list (t.filedBugs), whatever was posted since.
// state: filed, not filed, to file, proposed, in the comment, confirmed (a run's record only) or not a bug.
(function (root) {
  const normTitle = (x) => String(x ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  const titleWords = (x) => new Set(String(x ?? '').toLowerCase().replace(/\[[^\]]*\]/g, ' ').match(/[a-z0-9]+/g) ?? []);
  const dOf = (x) => /(?:^|[^\w])(D\d{1,3})$/.exec(` ${String(x ?? '').trim()}`)?.[1] ?? null;
  // a D-id named in text next to the bug: "(D3, medium)", "(SHOP-1-D3)", "D3:"
  const dIn = (text) => /\(\s*(?:[A-Z][A-Z0-9]+-\d+-)?(D\d{1,3})\b/.exec(String(text ?? ''))?.[1] ?? null;
  function holds(a, b) { // every word of the shorter title is in the longer one
    const [x, y] = [titleWords(a), titleWords(b)].sort((m, n) => m.size - n.size);
    return x.size >= 5 && [...x].every((w) => y.has(w));
  }
  const SEVS = 'blocker|critical|high|major|medium|minor|low|info';
  // the comment's prose tags: "(D1, low)", "(D8, low, no behaviour change)" -> D1: { severity, prose before the tag }
  function tagsIn(text) {
    const out = new Map(); const s = String(text ?? ''); let from = 0;
    for (const m of s.matchAll(new RegExp(`\\(\\s*(?:[A-Z][A-Z0-9]+-\\d+-)?(D\\d{1,3})\\s*,\\s*(${SEVS})\\b[^)\\n]*\\)`, 'gi'))) {
      const start = Math.max(from, s.lastIndexOf('\n', m.index) + 1);
      if (!out.has(m[1])) out.set(m[1], { severity: m[2].toLowerCase(), prose: s.slice(start, m.index) });
      from = m.index + m[0].length;
    }
    return out;
  }
  const STOP = new Set('the and for with from that this was are not but has have its into after when then than also only all any each one two out off our you your via per'.split(' '));
  const words = (x) => new Set((String(x ?? '').toLowerCase().replace(/\[[^\]]*\]/g, ' ').match(/[a-z][a-z0-9]{2,}/g) ?? []).filter((w) => !STOP.has(w)));
  const base = (p) => String(p ?? '').split(/[\\/]/).pop();
  const REAL = ['bug', 'real-in-source'];

  // rows without an id get one: { row index -> D-id }. recs: the runs' confirmed defects { id, words, files }; fits(row, rec): the
  // record can be of a run that row is of.
  function matchIds(rows, recs, tags, fits) {
    const df = new Map(); for (const r of recs) for (const w of r.words) df.set(w, (df.get(w) ?? 0) + 1);
    const idf = (w) => Math.log((recs.length + 1) / ((df.get(w) ?? 0) + 0.5));
    // the share of the title's (known) words that the defect has, each weighed by how rare it is among the defects
    const score = (q, r) => { let got = 0; let all = 0; for (const w of words(q)) { if (!df.has(w)) continue; const i = idf(w); all += i; if (r.words.has(w)) got += i; } return all ? got / all : 0; };
    const taken = new Set(recs.filter((r) => rows.some((x) => x.id && fits(x, r) && x.ids.some((y) => y.id === r.id))).map((r) => r.id));
    const pairs = [];
    rows.forEach((x, i) => {
      const onlyComment = x.state === 'in the comment';
      for (const r of recs) {
        if (taken.has(r.id) || !fits(x, r) || x.ids.some((y) => r.of == null || y.of == null || y.of === r.of)) continue; // (it has a number of that run)
        const tag = tags.get(r.id);
        // a bug only in the comment is one the comment tags, with the same severity
        if (onlyComment && tags.size && (!tag || (x.severity && tag.severity !== x.severity))) continue;
        const files = (x.files ?? []).filter((f) => r.files.has(f)).length;
        const words = score(x.title, r);
        if (files > 0 || words >= 0.5) pairs.push({ i, id: r.id, files, words });
      }
    });
    pairs.sort((a, b) => b.files - a.files || b.words - a.words);
    const out = new Map(); const done = new Set();
    for (const p of pairs) {
      if (out.has(p.i) || done.has(p.id)) continue;
      // only a clear winner: no other free defect as good for this bug
      const rival = pairs.find((q) => q !== p && q.i === p.i && !done.has(q.id) && q.files === p.files && Math.abs(q.words - p.words) < 0.1);
      if (rival) continue;
      out.set(p.i, p.id); done.add(p.id);
    }
    return out;
  }

  function bugRows(t, dd) {
    const d = t.draft ?? {}; const rows = []; const runs = t.runs ?? [];
    // A run, by the id of the one it began with (a resumed run goes on with its numbers). A draft stands for its run, also the
    // second one its session wrote; one that is not kept any more, or is no run's, for itself (its time).
    const first = (id) => { let x = runs.find((y) => y.id === id); for (let i = 0; x?.resumedFrom && i < 50; i += 1) x = runs.find((y) => y.id === x.resumedFrom) ?? { id: x.resumedFrom }; return x?.id ?? id ?? null; };
    const kept = [d, d.prior?.draft, ...(t.earlier ?? [])].filter(Boolean);
    const runOf = (of) => first(kept.find((y) => y.at === of && of)?.runId) ?? of ?? null;
    const cur = first(d.runId) ?? d.at ?? null;
    // the run a record on disk is of: the last that had begun by then; null when its time is not told (a day is not enough), or is from before the first (a session writes the time itself)
    const starts = runs.filter((x) => first(x.id) === x.id && Date.parse(x.startedAt)).map((x) => [Date.parse(x.startedAt), x.id]).sort((x, y) => x[0] - y[0]);
    const runAt = (time) => { const ms = /T\d\d:/.test(String(time ?? '')) ? Date.parse(time) : NaN; return ms && starts.length ? starts.findLast(([from]) => from <= ms)?.[1] ?? null : null; };
    const known = (of) => starts.some(([, id]) => id === of); const fits = (x, r) => r.of == null || x.runs.some((of) => !known(of) || of === r.of);
    const lineOf = (title) => String(d.text ?? '').split('\n').find((l) => normTitle(l).includes(normTitle(title)) && normTitle(title)) ?? '';
    // of: the run a bug is of (runOf); null when that is not known (a version that did not say)
    const apart = (x, r) => (r.key && x.key && r.key !== x.key) || (r.id && x.ids.some((y) => y.of === (r.of ?? null) && y.id !== r.id) && !x.ids.some((y) => y.of === (r.of ?? null) && y.id === r.id)); // two keys are two bugs, two numbers of one run too
    const add = (r, { loose = false } = {}) => {
      const of = r.of ?? null; const at = r.id ? { of, id: r.id } : null; const free = rows.filter((x) => !apart(x, r)); const title = normTitle(r.title);
      let hit = rows.find((x) => r.key && x.key === r.key) ?? (at ? free.find((x) => x.ids.some((y) => y.of === of && y.id === r.id)) : null) ?? free.find((x) => title && normTitle(x.title) === title);
      if (!hit && loose) { const c = free.filter((x) => x.loose && x.runs.includes(of) && holds(x.title, r.title)); if (c.length === 1) [hit] = c; }
      if (!hit) { hit = { ...r, of, runs: [of], ids: at ? [at] : [], loose }; rows.push(hit); return hit; }
      for (const [k, v] of Object.entries(r)) if (v != null && v !== '' && (hit[k] == null || hit[k] === '')) hit[k] = v;
      if (at && !hit.ids.some((y) => y.of === of && y.id === r.id)) hit.ids.push(at);
      if (!hit.runs.includes(of)) hit.runs.push(of);
      if (at && of && of === cur) hit.id = r.id; // (the number the page shows is the latest run's)
      return hit;
    };
    // what the latest run found: `seen` (bugsFound); a bug the coordinator proposed is not the run's
    const mine = (r, how) => { const row = add({ ...r, of: cur }, how); if (r.by !== 'assistant') row.seen = true; };
    const filings = t.filedBugs ?? []; const waits = ['awaiting-approval', 'posting'].includes(t.state);
    const ofWrite = (w) => w.of ?? filings.find((y) => w.key && y.key === w.key)?.of ?? (waits ? null : d.at ?? null);
    const writes = t.posted?.writes ?? [];
    // what the draft a filed bug came from says of it, as long as that draft is kept
    const saidOf = (x, of) => { const from = (t.earlier ?? []).find((y) => of && y.at === of) ?? {}; const like = [x.title, x.runTitle].filter(Boolean).map(normTitle); const l = [...(from.filed ?? []), ...(from.defects ?? []), ...(from.bugs ?? [])].filter((y) => like.includes(normTitle(y.summary ?? y.title))); return Object.fromEntries(['url', 'severity', 'body'].map((k) => [k, x[k] ?? l.find((y) => y[k])?.[k] ?? null])); };
    // the ones filed before the last post, first
    for (const x of filings) if ((x.key || x.said) && !writes.some((w) => w.kind === 'defect' && w.ok && (x.key ? w.key === x.key : normTitle(w.title) === normTitle(x.title)))) add({ title: x.title, key: x.key ?? null, state: 'filed', ...saidOf(x, x.of), id: dOf(x.defect), of: runOf(x.of) }).seen = runOf(x.of) === cur && !!x.of;
    const filesOf = (key) => writes.filter((w) => w.kind === 'attachment' && w.ok && key && w.key === key).map((w) => w.name);
    // (a bug an earlier post could not file, which this draft holds again, is the draft's: that refusal is over)
    const again = new Set(waits ? (d.defects ?? []).map((x) => normTitle(x.summary)) : []);
    for (const w of writes) if (w.kind === 'defect' && (w.ok || !again.has(normTitle(w.title)))) { const from = ofWrite(w); const of = runOf(from); const row = add({ of, title: w.title, key: w.key ?? null, ...saidOf(w, from), state: w.ok ? 'filed' : w.unsure ? 'may be in Jira' : 'not filed', error: w.ok ? null : w.error, id: dOf(w.defect) ?? dIn(w.title), by: w.by ?? null, files: filesOf(w.key) }, { loose: true }); if (of && of === cur && w.by !== 'assistant') row.seen = true; }
    for (const x of d.filed ?? []) mine({ title: x.summary, key: x.key ?? null, url: x.url ?? null, state: 'filed', severity: x.severity ?? null, body: x.body ?? null, by: x.by ?? null, id: dOf(x.defect) ?? dIn(x.summary), files: (x.attachments ?? []).map((a) => a.name) }, { loose: true });
    for (const x of (d.dropped ?? []).filter((y) => y.unsure)) mine({ title: x.summary, state: 'may be in Jira', severity: x.severity ?? null, body: x.body ?? null, id: dOf(x.defect) ?? dIn(x.summary) }, { loose: true }); // (no answer came when it was filed)
    // a bug that is there under a changed title is still that bug when a later run gives it its own title again
    const there = (title) => (t.filedBugs ?? []).find((y) => y.runTitle && normTitle(y.runTitle) === normTitle(title))?.title ?? title;
    const left = t.state === 'rejected' || (t.state === 'queued' && t.stood === 'rejected'); // "Don't post": nothing of that draft goes out
    for (const x of d.defects ?? []) mine({ title: there(x.summary), state: x.by === 'assistant' ? 'proposed' : 'to file', ...(left ? { left } : {}), severity: x.severity ?? null, body: x.body ?? null, by: x.by ?? null, hold: x.hold ?? null, attachments: x.attachments ?? null, id: dOf(x.defect) ?? dIn(x.summary), files: (x.attachments ?? []).map((a) => a.name) }, { loose: true });
    const now = (title) => (d.renamed ?? []).find((y) => y.from === title)?.to ?? there(title); // (a bug whose title was reworded in the draft is still that bug)
    for (const x of d.bugs ?? []) mine({ title: now(x.title), state: 'in the comment', hold: x.hold ?? null, severity: x.severity ?? null, body: x.body ?? null, id: dOf(x.id) ?? dIn(x.title) ?? dIn(lineOf(x.title)) ?? dIn(x.body) }, { loose: true });
    const recs = dd?.bugs ?? [];
    // the rows that no id names yet: matched to the run's confirmed defects by the files and the words they share
    const tags = tagsIn(d.text);
    const real = recs.filter((b) => REAL.includes(b.verdict) && dOf(b.id)).map((b) => {
      const id = dOf(b.id);
      const text = [b.title, b.actual, b.expected, b.auditLine, ...(b.rootCause ?? []).flatMap((c) => [c.location, c.explanation]), tags.get(id)?.prose].join(' ');
      return { id, of: runAt(b.recordedAt), words: words(text), files: new Set((b.evidence ?? []).map((e) => e.name ?? base(e.path ?? e.ref))) };
    });
    for (const [i, id] of matchIds(rows, real, tags, fits)) { const { of } = real.find((x) => x.id === id); rows[i].id ??= id; rows[i].ids.push({ of: of ?? rows[i].of, id }); }
    for (const b of recs) {
      const isReal = REAL.includes(b.verdict);
      const id = dOf(b.id);
      // a record that names one of the filed keys is that filed bug
      const text = [b.title, b.actual, b.question, b.nextAction].join(' ');
      const named = b.filed?.key ?? rows.find((x) => x.key && new RegExp(`\\b${x.key}\\b`).test(text))?.key ?? null;
      const sev = b.severity && b.severity !== 'none' ? b.severity : null;
      // the row of that number in the record's own run; where its run or the row's is not known, the one it is about by its
      // title, else the latest run's
      const of = runAt(b.recordedAt); const own = of && rows.find((x) => x.ids.some((y) => y.id === id && y.of === of)); const same = rows.filter((x) => id && !x.run && x.ids.some((y) => y.id === id && (of == null || !known(y.of))));
      const at = own || (same.find((x) => normTitle(x.title) === normTitle(b.title)) ?? same.find((x) => holds(x.title, b.title)) ?? same.find((x) => x.ids.some((y) => y.id === id && y.of === cur)) ?? same.at(-1));
      const to = own ? of : at ? at.ids.findLast((y) => y.id === id && (of == null || !known(y.of))).of : of; const row = add({ of: to, title: b.title, key: named, url: b.filed?.url ?? null, state: b.filed ? 'filed' : isReal ? 'confirmed' : 'not a bug', severity: sev, id, run: b, body: [b.steps?.length ? `Steps:\n${b.steps.map((x, k) => `${k + 1}. ${x}`).join('\n')}` : null, b.actual && `What happened: ${b.actual}`, b.expected && `Expected: ${b.expected}`].filter(Boolean).join('\n') || null });
      // the severity is the run's, where the run rated it
      if (of && of === cur) row.run = b; // (of a bug two runs have recorded: the latest)
      if (row.run === b && sev) row.severity = sev;
      if (isReal && of && of === cur) row.seen = true; // (one its run confirmed, whoever filed it)
    }
    // a run's record joined to a row keeps the row's title (the filed or reported one), the record's notes go in the body
    return rows;
  }
  // How many bugs this run found, for its last line; null when the ticket's draft is another run's, or there is none
  // (a bug the coordinator proposed after it stands in front of the run's own draft)
  const bugsFound = (t, dd, runId) => { const own = t?.draft?.runId ? t.draft : t?.draft?.prior?.draft; return runId && own?.runId === runId ? bugRows({ ...t, draft: own }, dd).filter((b) => b.seen && b.state !== 'not a bug').length : null; };
  const api = { bugRows, bugsFound, normTitle, titleWords, dOf, dIn, holds, tagsIn };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, api);
})(this);
