// The ticket's bugs, each once: those filed (from the draft or the post), those waiting to be filed with the post, those
// only reported in the comment, and the runs' defect records (D-ids). Loaded by the window (a plain script) and by the
// tests (CommonJS). They are joined by what names them, strongest first: the Jira key; the run's defect id (kept on a
// filing or a bug since this build, else a tag next to the bug's title, "(D3, medium)", or a record that names the
// filed key); the same title; between a filed bug and the comment's, one title holding every word of the other (5 words
// or more, one candidate only). A bug that still has no id is matched to one of the run's confirmed defects by what it
// shares with it: the files it carries that are the defect's evidence, then the words of its title against the
// defect's own words (and, for the comment's bugs, the prose the comment tags with that id, "… opens Checkout (D1,
// low)"). One bug per defect, the best pairs first, and only a clear winner: two rows beat a wrong merge.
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

  // rows without an id get one: { row index -> D-id }. recs: the run's confirmed defects { id, words, files }.
  function matchIds(rows, recs, tags) {
    const df = new Map(); for (const r of recs) for (const w of r.words) df.set(w, (df.get(w) ?? 0) + 1);
    const idf = (w) => Math.log((recs.length + 1) / ((df.get(w) ?? 0) + 0.5));
    // the share of the title's (known) words that the defect has, each weighed by how rare it is among the defects
    const score = (q, r) => { let got = 0; let all = 0; for (const w of words(q)) { if (!df.has(w)) continue; const i = idf(w); all += i; if (r.words.has(w)) got += i; } return all ? got / all : 0; };
    const taken = new Set(rows.map((x) => x.id).filter(Boolean));
    const pairs = [];
    rows.forEach((x, i) => {
      if (x.id) return;
      const onlyComment = x.state === 'in the comment';
      for (const r of recs) {
        if (taken.has(r.id)) continue;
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
    const d = t.draft ?? {}; const rows = [];
    const lineOf = (title) => String(d.text ?? '').split('\n').find((l) => normTitle(l).includes(normTitle(title)) && normTitle(title)) ?? '';
    const add = (r, { loose = false } = {}) => {
      let hit = rows.find((x) => r.key && x.key === r.key) ?? rows.find((x) => r.id && x.id === r.id) ?? rows.find((x) => normTitle(r.title) && normTitle(x.title) === normTitle(r.title) && !(r.id && x.id && r.id !== x.id));
      if (!hit && loose) { const c = rows.filter((x) => x.loose && !(r.id && x.id && r.id !== x.id) && holds(x.title, r.title)); if (c.length === 1) [hit] = c; }
      if (!hit) { rows.push({ ...r, loose }); return; }
      for (const [k, v] of Object.entries(r)) if (v != null && v !== '' && (hit[k] == null || hit[k] === '')) hit[k] = v;
      if (r.key && !hit.key) hit.key = r.key;
    };
    const writes = t.posted?.writes ?? [];
    const filesOf = (key) => writes.filter((w) => w.kind === 'attachment' && w.ok && key && w.key === key).map((w) => w.name);
    // (a bug an earlier post could not file, which this draft holds again, is the draft's: that refusal is over)
    const again = new Set(['awaiting-approval', 'posting'].includes(t.state) ? (d.defects ?? []).map((x) => normTitle(x.summary)) : []);
    for (const w of writes) if (w.kind === 'defect' && (w.ok || !again.has(normTitle(w.title)))) add({ title: w.title, key: w.key ?? null, url: w.url ?? null, state: w.ok ? 'filed' : w.unsure ? 'may be in Jira' : 'not filed', error: w.ok ? null : w.error, id: dOf(w.defect) ?? dIn(w.title), severity: w.severity ?? null, by: w.by ?? null, files: filesOf(w.key) }, { loose: true });
    for (const x of d.filed ?? []) add({ title: x.summary, key: x.key ?? null, url: x.url ?? null, state: 'filed', severity: x.severity ?? null, body: x.body ?? null, by: x.by ?? null, id: dOf(x.defect) ?? dIn(x.summary), files: (x.attachments ?? []).map((a) => a.name) }, { loose: true });
    for (const x of (d.dropped ?? []).filter((y) => y.unsure)) add({ title: x.summary, state: 'may be in Jira', severity: x.severity ?? null, body: x.body ?? null, id: dOf(x.defect) ?? dIn(x.summary) }, { loose: true }); // (no answer came when it was filed)
    // a bug that is there under a changed title is still that bug when a later run gives it its own title again
    const there = (title) => (t.filedBugs ?? []).find((y) => y.runTitle && normTitle(y.runTitle) === normTitle(title))?.title ?? title;
    for (const x of d.defects ?? []) add({ title: there(x.summary), state: x.by === 'assistant' ? 'proposed' : 'to file', severity: x.severity ?? null, body: x.body ?? null, by: x.by ?? null, hold: x.hold ?? null, attachments: x.attachments ?? null, id: dOf(x.defect) ?? dIn(x.summary), files: (x.attachments ?? []).map((a) => a.name) }, { loose: true });
    const now = (title) => (d.renamed ?? []).find((y) => y.from === title)?.to ?? there(title); // (a bug whose title was reworded in the draft is still that bug)
    for (const x of d.bugs ?? []) add({ title: now(x.title), state: 'in the comment', hold: x.hold ?? null, severity: x.severity ?? null, body: x.body ?? null, id: dOf(x.id) ?? dIn(x.title) ?? dIn(lineOf(x.title)) ?? dIn(x.body) }, { loose: true });
    const recs = dd?.bugs ?? [];
    // the rows that no id names yet: matched to the run's confirmed defects by the files and the words they share
    const tags = tagsIn(d.text);
    const real = recs.filter((b) => REAL.includes(b.verdict) && dOf(b.id)).map((b) => {
      const id = dOf(b.id);
      const text = [b.title, b.actual, b.expected, b.auditLine, ...(b.rootCause ?? []).flatMap((c) => [c.location, c.explanation]), tags.get(id)?.prose].join(' ');
      return { id, words: words(text), files: new Set((b.evidence ?? []).map((e) => e.name ?? base(e.path ?? e.ref))) };
    });
    for (const [i, id] of matchIds(rows, real, tags)) rows[i].id = id;
    for (const b of recs) {
      const isReal = REAL.includes(b.verdict);
      const id = dOf(b.id);
      // a record that names one of the filed keys is that filed bug
      const text = [b.title, b.actual, b.question, b.nextAction].join(' ');
      const named = b.filed?.key ?? rows.find((x) => x.key && new RegExp(`\\b${x.key}\\b`).test(text))?.key ?? null;
      const sev = b.severity && b.severity !== 'none' ? b.severity : null;
      add({ title: b.title, key: named, url: b.filed?.url ?? null, state: b.filed ? 'filed' : isReal ? 'confirmed' : 'not a bug', severity: sev, id, run: b, body: [b.steps?.length ? `Steps:\n${b.steps.map((x, k) => `${k + 1}. ${x}`).join('\n')}` : null, b.actual && `What happened: ${b.actual}`, b.expected && `Expected: ${b.expected}`].filter(Boolean).join('\n') || null });
      // the severity is the run's, where the run rated it
      const row = rows.find((x) => x.run === b); if (row && sev) row.severity = sev;
    }
    // a run's record joined to a row keeps the row's title (the filed or reported one), the record's notes go in the body
    return rows;
  }
  const api = { bugRows, normTitle, titleWords, dOf, dIn, holds, tagsIn };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, api);
})(this);
