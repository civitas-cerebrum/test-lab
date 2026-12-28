// What makes a run's result wait for a person although Test Lab may send it on its own: a bug nobody confirmed, evidence
// that is not there, an issue Jira may already have. Reads only. A person's approval is never held by any of it.
const fs = require('node:fs');
const path = require('node:path');
const { readDefects } = require('../indexer'); const { readJsonFile } = require('../text-file'); const { checkoutRoot, recordRoots, otherCheckouts } = require('../checkout'); const { plain, patient } = require('./safe-file');

const base = (p) => String(p ?? '').split(/[\\/]/).pop();
// A record was written a moment ago, and a virus scanner or a backup can hold it: tried again for a quarter of a second, like
// Test Lab's own files. One that is there and still cannot be read is not taken for none: it is named in lost. What was
// read once is not read again for the same question.
const reader = () => { const had = new Map(); const lost = []; return { lost, json(f) {
  if (had.has(f)) return had.get(f); let j = null;
  try { j = patient(() => readJsonFile(f)); } catch (err) { if (err.code && !['ENOENT', 'ENOTDIR', 'EISDIR'].includes(err.code)) lost.push({ name: path.basename(f), code: err.code }); }
  had.set(f, j); return j;
} }; };
const UNREAD = 'Its confirmation cannot be read now'; const unreadSaid = (why) => String(why ?? '').startsWith(UNREAD); // pipeline.js looks at such a bug again
const unreadOf = (lost) => `${UNREAD} (${[...new Set(lost.map((x) => `${x.name}: ${x.code}`))].slice(0, 3).join(', ')}). Test Lab looks again by itself.`;

// A defect's number however it is written: "D3", "d3" and "SHOP-1-D3" are one on SHOP-1. null: not a defect id.
const defectNo = (id) => /(?:^|-)(D\d+)$/i.exec(String(id ?? '').trim())?.[1]?.toUpperCase() ?? null;
// (the folders for temporary files too: a run's own notes stand there)
const LOCAL_PATH = /(^|[\s(`'"=:<>|*,;[])(\/Users\/|\/home\/|\/root\/|\/private\/(?:tmp|var|etc)\/|\/tmp\/|\/var\/(?:folders|tmp)\/|\/Volumes\/|~\/|[A-Za-z]:\\|[A-Za-z]:\/(?:Users|Temp|Windows)\/|file:\/\/)/;
const TOOL = /(generated (with|by)|co-authored-by|\bclaude\b|chatgpt|\bas an ai\b|🤖)/i;

// A ticket's records, from the project's folder and from the checkout it belongs to (src/checkout.js). That one is shared
// by every worktree and folder of the repository, and the same ticket can be tested in two of them: a record from there
// is this project's only when its evidence, written relative to the session's folder, is in this project's folder and was
// made since the run began. A file of that very name that was also made lately in another checkout leaves open whose record
// it is (OTHERS_MS: a run there may have begun earlier). The others are named apart, to say why they do not count.
const OTHERS_MS = 3 * 3600e3;
const evidenceOf = (j) => [...(Array.isArray(j?.evidence) ? j.evidence : [j?.evidence]), ...(noFilm(j ?? {}) ? [] : Array.isArray(j?.video) ? j.video : [j?.video])].map((e) => (typeof e === 'string' ? e : e?.path)).filter((e) => typeof e === 'string' && e);
function recordsOf({ repo, key }, since = null, from = reader()) {
  const read = (f, dir) => { if (dir !== key) try { const j = readJsonFile(f); return plain(j) ? j : null; } catch { return null; } const j = from.json(f); return plain(j) ? j : null; };
  const own = []; const foreign = []; const at = (() => { try { return fs.realpathSync.native(repo); } catch { return path.resolve(repo); } })();
  const ours = (f) => { try { const r = fs.realpathSync.native(path.resolve(repo, f)); return r.startsWith(at + path.sep) && (since == null || Number.isNaN(Date.parse(since)) || fs.statSync(r).mtimeMs >= Date.parse(since) - 2000); } catch { return false; } };
  const roots = recordRoots(repo); const others = since == null ? [] : otherCheckouts(repo);
  const twin = (f) => !path.isAbsolute(f) && others.some((o) => { try { const m = fs.statSync(path.resolve(o, f)).mtimeMs; return !(m < Date.parse(since) - OTHERS_MS); } catch { return false; } });
  const mine = (r, i) => { const files = evidenceOf(from.json(r.file)).filter(ours); return i > 0 ? files.some((f) => !twin(f)) : !files.length || !shared || files.some((f) => !twin(f)); };
  const shared = others.length > 0 && roots.length === 1 && checkoutRoot(repo) === at; // the main checkout itself: its worktrees write their records here
  roots.forEach((root, i) => { for (const r of readDefects([root], { read }).values()) if (r.ticketKey === key && !r.audit) (mine(r, i) ? own : foreign).push(r); });
  const newest = new Map(); for (const r of own) { const was = newest.get(r.id); if (!was || (r.recordedAt ?? '') > (was.recordedAt ?? '')) newest.set(r.id, r); }
  return { own: [...newest.values()], foreign };
}

// The run's own confirmations: Achilles records what the independent reproducer found per defect, in
// .achilles/defect-confirmations/<KEY>/<KEY>-Dn.json (read as the ticket page reads them). run: this ticket's own last
// run, { since, until }; a defect number is given out again by a later run, so a record from before it (or from after it
// ended) says nothing about its bug. null: the ticket has no run. refused: the evidence that could not be attached,
// [{ name, why }]. attached: the files that go along. disclose: the team says in its comments that a tool was used.
function bugDoubts({ repo, key, run, refused = [], attached = [], disclose = '' }) {
  let records = null; let foreign = []; const from = reader(); const readJson = from.json;
  const unconfirmed = (bug) => {
    const nothing = 'No independent confirmation is recorded for this bug'; const n = defectNo(bug.id);
    if (!run) return `${nothing}: this ticket has no run of its own in Test Lab.`;
    if (!n) return `${nothing}: it has no defect id.`;
    const other = /^([A-Z][A-Z0-9]+-\d+)-D\d+$/i.exec(String(bug.id).trim())?.[1]?.toUpperCase(); if (other && other !== key) return `Its defect id ${String(bug.id).trim()} belongs to ${other}, not to this ticket.`;
    if (!records) { const x = recordsOf({ repo, key }, run.since, from); records = x.own; foreign = x.foreign; }
    const r = records.find((x) => defectNo(x.id) === n); const missing = undecided({ repo, key, n, run, r, readJson });
    // (by its name it is this bug's; one whose name has no number may be, when no other record is)
    const held = from.lost.filter((x) => { const m = defectNo(x.name.replace(/\.json$/i, '')); return m ? m === n : !r; }); if (held.length) return unreadOf(held);
    if (missing) return `${n} is unconfirmed: it needs ${missing}.`;
    if (!r) return foreign.some((x) => defectNo(x.id) === n) ? `The confirmation of ${n} beside the repository has no evidence of this run in the project's folder, so it may be another folder's.` : `${nothing}.`;
    if (r.verdict !== 'bug') return `The independent check of ${n} ended with "${r.verdict}", not "bug".`;
    const at = (x) => Date.parse(x.recordedAt); const early = (x) => !(at(x) >= Date.parse(run.since)); const late = (x) => !!run.until && at(x) > Date.parse(run.until);
    if (early(r)) return `The confirmation of ${n} is from an earlier run, not from this ticket's last one.`;
    if (late(r)) return `The confirmation of ${n} was recorded after this ticket's last run ended, so it is not that run's.`;
    const j = readJson(r.file) ?? {}; const film = noFilm(j); const files = evidenceOf(j);
    // coarse, by words: half of the title is in what the record says, and no other record of the run says more of it
    const fit = (x) => about(bug.title, x === r ? j : readJson(x.file)); const mine = fit(r);
    if (mine < ABOUT) return `The confirmation of ${n} is about something else: "${r.title.slice(0, 160)}".`;
    const better = records.find((x) => x !== r && !early(x) && !late(x) && fit(x) > mine); if (better) return `The confirmation of ${defectNo(better.id) ?? better.id} fits this bug better than that of ${n}, which it names.`;
    const open = unsettled(j); if (open) return `The confirmation of ${n} contradicts itself: its verdict is "bug", but ${open}.`;
    if (!files.length) return `The confirmation of ${n} names no evidence.`;
    const gone = files.filter((f) => !fs.existsSync(path.resolve(repo, f))); if (gone.length) return `Its evidence is not there: ${gone.map(base).join(', ')}.`;
    const said = `${bug.title} ${bug.body}`; const lost = refused.filter((x) => files.some((f) => base(f) === base(x.name)) || said.includes(base(x.name)));
    return lost.length ? `Its evidence could not be attached: ${lost.map((x) => `${x.name} (${x.why})`).join(', ')}.` : film;
  };
  // its text, as a comment's is checked: nobody reads it before it is filed
  const text = (bug) => {
    const body = String(bug.body ?? '').trim(); const all = `${bug.title}\n${body}`;
    if (!body) return 'It has no description.';
    if (!hasSteps(body)) return 'Its description has no steps to reproduce it.';
    if (LOCAL_PATH.test(all)) return 'Its text has a local file path, which nobody else can open.';
    if (!disclose && TOOL.test(all)) return 'Its text mentions a tool or AI; the team did not ask for that.';
    const files = textDoubt(all, attached, []); return files ? `Its text needs a look: ${files}.` : null;
  };
  // a record in a shape nobody foresaw makes its bug wait; it never costs the run its draft
  return (bug) => { let why; try { why = unconfirmed(bug); } catch { why = 'Its confirmation could not be understood.'; } return why ?? text(bug); };
}
// A record with the verdict "bug" that itself says the bug is not settled: by its fields first, then by its words, which
// can only add a wait. A cause that may be the account, the data or the environment stays open until the record shows
// that another one was tried or that it was ruled out; how often the failure was seen says nothing about that. The
// product's own words are not the record's: "unconfirmed" counts only where the record speaks of the cause or what is next.
const OUTSIDE = '(?:accounts?|users?|buyers?|test[ -]?data|seed(?:ed)?[ -]data|data ?sets?|environments?|sandbox|staging)';
const OTHER = '(?:second|other|another|different|fresh|new|spare)';
const IN_DOUBT = /\bunconfirmed\b|\b(?:not|never) (?:yet |been |independently )*(?:confirmed|verified|proven|settled)\b|\binconclusive\b/i;
const UNTRIED = new RegExp([`\\bno ${OTHER} (?:[\\w-]+ ){0,3}${OUTSIDE}\\b`, `\\b(?:confirm|re-?test|verify|re-?check|repeat|try|check)\\b (?:[\\w-]+ ){0,3}(?:with|on|using) (?:an?|another|the ${OTHER})\\b[^.;]{0,60}\\b${OUTSIDE}\\b`, `\\b(?:could not|couldn't|cannot|can't|was not|were not|not|never) (?:be |been )?(?:(?:tested|tried|test|try|ruled out|rule out)\\b[^.;]{0,60}|(?:checked|check)\\b[^.;]{0,40}\\b(?:with|on|using|against|${OTHER})\\b[^.;]{0,40})\\b${OUTSIDE}\\b`, `\\b${OUTSIDE}\\b[^.;]{0,40}(?:\\b(?:not|never|cannot)|n't) (?:yet |be |been )*(?:ruled out|excluded)\\b`].join('|'), 'i'); // "not checked for guest users" is what the product leaves out, not what the check did
const TRIED = new RegExp([`\\b${OUTSIDE}\\b[^.;]{0,60}\\b(?:ruled out|excluded|not the cause)\\b`, `\\b(?:ruled out|excluded)\\b[^.;]{0,60}\\b${OUTSIDE}\\b`, `\\b(?:same|also|too|again|reproduce[sd]?|fail(?:s|ed)?)\\b[^.;]{0,60}\\b(?:with|on|for|using) (?:an? |the )?${OTHER}\\b[^.;]{0,30}\\b${OUTSIDE}\\b`, `\\b${OTHER}\\b[^.;]{0,30}\\b${OUTSIDE}\\b[^.;]{0,30}\\b(?:same|also|too|reproduce[sd]?|fail(?:s|ed)?|shows?|gives?)\\b`].join('|'), 'i');
// what shows that another one was tried is a plain statement: not "was not ruled out", "whether it fails with another
// account" or "only this one; another account shows the right total"
const NO_PROOF = /\b(?:not|never|no|nobody|none|cannot|unknown|unclear|unsure|whether|if|yet|should|would|could|may|might|must|only|right|correct|correctly|works?|fine|todo|to be)\b|n't\b/i;
const triedIn = (text) => text.split(/(?<=[.;])\s+/).some((x) => TRIED.test(x) && !NO_PROOF.test(x.replace(/\bnot the cause\b/gi, '')));
// "it may be shown to two users" says whom it hits; only one certain user is a cause
const MAYBE_OUTSIDE = new RegExp(`\\b(?:likely|probably|possibly|perhaps|presumably|suspect(?:ed|s)?|may be|might be|may have|might have|could be|appears to be|seems to be)\\b[^.;]{0,140}\\b(?:${OUTSIDE.replace('users?|buyers?|', '')}|(?:the|this|that|same|test|one) (?:test )?(?:user|buyer))\\b`, 'i');
const ANY_OUTSIDE = new RegExp(`\\b${OUTSIDE}\\b`, 'i'); const IN_CODE = /\b(?:source|component|module|class|file|function|line|caller|call site)\b/i;
const OWN_PART = /\baccounts?[ -](?:service|page|module|component|menu|api|screen|settings|management|app)\b/gi; // the product's own, not the one signed in with
const AFTER_FIX = /\b(?:the fix|a fix|fixed|unit test|regression test)\b/i; const OTHER_ONE = new RegExp(`\\b${OTHER}\\b`, 'i'); // a check of the fix, unless it asks for another account
const OUTSIDE_LAYER = /\btest[ -]?data\b|\baccounts?\b|\bbuyer\b|\benvironment\b/i;
// Newer records say it in fields: who returned the wrong result (failing-party) and, for the account, the test data, the
// environment and the build, whether that could be the cause and what shows it (other-causes). They decide where they
// are there; the words then count only against a cause that was called implausible and never tried.
const CAUSES = [['account', 'account'], ['test-data', 'test data'], ['environment', 'environment'], ['build', 'build']];
const word = (x) => (typeof x === 'string' ? x.trim() : ''); const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const shown = (c) => c?.tried?.observed > 0 || !!word(c?.['shown-by']);
const needsOf = (j) => CAUSES.map(([k, name]) => [j['other-causes']?.[k], name]).filter(([c]) => c?.result === 'not-tested').map(([c, name]) => word(c.needs) || word(c.how) || `another ${name}`);
function byFields(j) {
  const rep = isObj(j.reproduction) ? j.reproduction : {}; const outside = j['failing-party'] === 'outside-service'; const causes = j['other-causes'];
  if (rep.observed > rep.attempts) return `it says it was seen ${rep.observed} of ${rep.attempts} times`;
  if (rep.method === 'source') return 'it was only read in the source, never seen';
  if (!isObj(causes)) return outside ? 'an outside service returned the wrong result, and it does not say what else could be the cause' : null;
  const needs = needsOf(j); if (needs.length) return `it is unconfirmed and needs ${needs.join('; ')}`;
  if (!['product', 'outside-service'].includes(j['failing-party'])) return 'it does not say who returned the wrong result, the product or an outside service';
  for (const [k, name] of CAUSES) {
    const c = causes[k]; if (k === 'build' && c === undefined && (word(j.baseline?.['change-build']?.commit) || j.baseline?.origin === 'not-applicable')) continue;
    if (c?.result === 'is-the-cause') return `it says the ${name} is the cause`;
    if (!['ruled-out', 'not-plausible'].includes(c?.result)) return `it does not say whether the ${name} could be the cause`;
    if (c.result === 'ruled-out' && !shown(c)) return isObj(c.tried) ? `the ${name} is called ruled out, yet it was seen 0 of ${c.tried.attempts} times with ${word(c.tried.with).slice(0, 80) || 'another one'}` : `the ${name} is called ruled out with nothing that shows it`;
    if (c.result === 'not-plausible' && outside && (k === 'account' || k === 'test-data')) return `an outside service returned the wrong result, and the ${name} was not tried`;
  }
  return null;
}
// What a check that reached no verdict still needs, or null: from the record it handed back, else from the attempts
// Achilles keeps beside the records (.achilles/defect-attempts), when the last of them is this run's and newer.
function undecided({ repo, key, n, run, r, readJson }) {
  const j = r && r.verdict !== 'bug' ? readJson(r.file) : null;
  if (j && !j.verdict && (j.handover?.status === 'blocked' || j['blocked-reason'])) return needsOf(j).join('; ') || word(j['blocked-reason']).slice(0, 300) || 'more than the check could try';
  // (one that another folder of the repository left there can only make the bug wait)
  const lasts = recordRoots(repo).map((root) => readJson(path.join(root, '.achilles', 'defect-attempts', key, `${key}-${n}.json`))?.dispatches).map((all) => (Array.isArray(all) ? all.at(-1) : null)).filter((x) => x && !Number.isNaN(Date.parse(x.at)));
  const last = lasts.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0] ?? null; const at = Date.parse(last?.at);
  if (last?.outcome !== 'unconfirmed' || !(at >= Date.parse(run.since)) || (run.until && at > Date.parse(run.until)) || (r && Date.parse(r.recordedAt) >= at)) return null;
  return (Array.isArray(last.needs) ? last.needs.map(word).filter(Boolean).join('; ').slice(0, 300) : '') || 'more than the check could try';
}
// "not-captured" and "skipped" stand where the recording's file would: the bug may be real, but a person decides whether
// it is filed without a video.
function noFilm(j) {
  const v = word(j.video); if (v !== 'not-captured' && v !== 'skipped') return null; const why = word(j[`video-${v}`]).replace(/\.+$/, '').slice(0, 300);
  return `There is no video of it (${v === 'skipped' ? 'skipped' : 'not captured'}): ${why || 'its confirmation gives no reason'}.`;
}
function unsettled(j) {
  const str = (x) => (typeof x === 'string' ? x : ''); const causes = (Array.isArray(j['root-cause']) ? j['root-cause'] : [j['root-cause']]).map((c) => (typeof c === 'string' ? { explanation: c } : c)).filter((c) => c && typeof c === 'object');
  const soft = (x) => x.confirmed === false || [x.status, x.confidence, x.certainty].some((v) => /^\s*(?:unconfirmed|suspected|unknown|unverified|inferred|assumed|low)\s*$/i.test(str(v)));
  if (j.reproduction?.observed === 0) return 'it was never seen in the check';
  if (j.handover?.status === 'blocked' || j['blocked-reason']) return 'the check was handed back as blocked';
  if (soft(j)) return 'its own fields say it is not confirmed';
  if (causes.some(soft)) return 'its cause is marked as not confirmed';
  const field = byFields(j); if (field) return field;
  if (isObj(j['other-causes']) && ['account', 'test-data', 'environment'].every((k) => shown(j['other-causes'][k]))) return null;
  const cause = causes.map((c) => `${str(c.explanation)}.`).join(' '); const asked = str(j.handover?.['next-action']); const next = asked.split(/(?<=[.;])\s+/).filter((x) => !AFTER_FIX.test(x) || OTHER_ONE.test(x)).join(' '); const varied = `${str(j.reproduction?.varied)}. ${str(j['varied-data'])}`;
  const quote = (re, text) => `"${(text.split(/(?<=[.;])\s+/).find((x) => re.test(x)) ?? re.exec(text)[0]).trim().replace(/\.+$/, '').slice(0, 200)}"`;
  // where in the code it sits may stay open: that is no doubt about the bug
  const doubtful = `${cause} ${asked}`.split(/(?<=\.)\s+/).filter((x) => !(IN_CODE.test(x) && !ANY_OUTSIDE.test(x))).join(' ');
  for (const [re, text] of [[IN_DOUBT, doubtful], [UNTRIED, `${cause} ${next}. ${varied}`]]) if (re.test(text)) return `it says ${quote(re, text)}`;
  if (triedIn(`${varied}. ${cause} ${str(j.summary)}`)) return null;
  const at = causes.find((c) => OUTSIDE_LAYER.test(str(c.layer).replace(OWN_PART, ''))); if (at) return `it puts the cause in "${at.layer.slice(0, 80)}" and does not show that another one was tried`;
  const why = `${cause} ${str(j.summary)}. ${next}`; return MAYBE_OUTSIDE.test(why) ? `the cause may lie outside the product, and it does not show that this was ruled out: ${quote(MAYBE_OUTSIDE, why)}` : null;
}
// What a defect's record says, to recognise the defect under another title; '' when there is none.
function recordOf({ repo, key }, n) {
  const from = reader(); const r = n ? recordsOf({ repo, key }, null, from).own.find((x) => defectNo(x.id) === n) : null; const j = r ? from.json(r.file) : null; if (!j) return '';
  const causes = Array.isArray(j['root-cause']) ? j['root-cause'] : []; const steps = Array.isArray(j.steps) ? j.steps : [j.steps];
  return [j.summary, j.claim, j.question, j.actual, j.expected, ...steps, ...causes.flatMap((c) => [c?.location, c?.explanation])].filter((x) => typeof x === 'string').join(' ');
}
// A title whose words the record has, three in four, is that defect. A title of a few words would fit anything.
const tellsOf = (record, title) => { const w = wordsOf(title); return !!record && w.length >= 4 && share(w, record) >= NEAR; };
// Steps: a list, or a "steps" / "to reproduce" line with something after it that is not the next heading.
const hasSteps = (body) => /^\s*(?:\d+[.)]|[-*•])\s+\S/m.test(body) || /(?:\bsteps?\b[^\n:]{0,300}|\breproduc\w*\b[^\n:]{0,300})(?::\**|\n)\s*(?!\**(?:expected|actual)\b)\S/i.test(body) || /\b(?:to reproduce|repro(?:duction)?)\b[ ,]+\w+/i.test(body);
const ABOUT = 0.5;
const about = (title, j) => { const w = wordsOf(title); return w.length ? share(w, [j?.summary, j?.claim, j?.question, j?.actual, j?.expected].filter((x) => typeof x === 'string').join(' ')) : 0; };

// A text that names a file which does not go with it, or points at its attachments when one of them was refused.
// (looked for piece by piece: a pattern that may begin at every character takes the square of a long piece's length)
const FILE = /^[\w@-][\w@.-]*\.(?:png|jpe?g|gif|webp|webm|mp4|mov|pdf|har|zip|html|log|txt|json|csv)\b/i;
const filesIn = (text) => (text.match(/[\w@.-]+/g) ?? []).map((x) => FILE.exec(x.replace(/^\.+/, ''))?.[0]).filter(Boolean);
function textDoubt(text, attached, refused) {
  if (!text) return null;
  const has = new Set(attached.map((a) => a.name.toLowerCase())); const named = [...new Set(filesIn(text))].filter((f) => !has.has(f.toLowerCase()));
  const lost = refused.filter((x) => text.includes(base(x.name)) || /\b(?:attached|attachments?|screenshots?|recordings?|videos?)\b/i.test(text));
  if (lost.length) return `it points at evidence that could not be attached: ${lost.map((x) => `${x.name} (${x.why})`).join(', ')}`;
  return named.length ? `it names evidence that is not attached: ${named.join(', ')}` : null;
}

// The words of a comment that say another verdict than the run's, or null. Only what judges the whole ticket counts: a
// verdict line, "Verdict: …", "do not merge", "ready to merge". What a check found, what is quoted, and what was so
// before ("failed on the last build, fixed now") is ordinary reporting. lead: the text opens with a verdict line of its
// own (commentWarnings compares that one), so the line after it is read as the text's own first line.
const SAYS = { pass: 'pass', passed: 'pass', fail: 'fail', failed: 'fail', blocked: 'blocked', 'needs context': 'blocked' };
const OWN_LINE = /^(?:[✓✔✅✗✘❌⊘⛔]\s*)?(?:(?:qa|verification|testing|tests?|re-?test)\s+(?:has\s+)?)?(passed(?= with notes\b)|passed|pass|failed|fail|blocked|needs context)(?: with notes)?\s*(?:[:.!;]|[–—-]\s|$)/i;
const SAID_VERDICT = /\b(?:verdict|(?:qa|test|overall|final|verification) (?:result|outcome)|conclusion)\b\s*(?:[:=–—-]|is\b)?\s*(?:[✓✔✅✗✘❌⊘⛔]\s*)?(passed|pass|failed|fail|blocked)\b/i;
const BEFORE = /\b(?:earlier|previous(?:ly)?|formerly|originally|initially|at first|no longer|used to|old(?:er)?|(?:last|first|prior) (?:run|time|build|round|test|review|verdict)|yesterday)\b/i;
const MENDED = /(?<!\bnot )(?<!\bnot yet )(?<!n't )(?<!n’t )\b(?:fixed|resolved|solved)\b|\bnow (?:passes|passed|works)\b|\b(?:passes|works) now\b/i;
const COUNT = /^\W*(?:\d|none\b|no\b|nothing\b|n\/a\b)/i;
const WHAT = '(?:pr|pull request|merge request|change|branch|fix|build|ticket|story|release|version)'; const DO = '(?:merge|release|ship|deploy|approve)'; const DONE = '(?:merged|released|shipped|deployed|approved)'; const NOT = "(?:not|n't|n’t)";
const ABOUT_IT = `(?:^|[:;,–—-]\\s*|\\b(?:so|and|but|this|it|(?:the|this) (?:[\\w-]+ )?${WHAT})\\s*)`; // "orders ready to ship" are the shop's
const AGAINST = [
  new RegExp(`(?:^|[:;,.–—(-]\\s*|\\b(?:please|so|and|but|therefore|should|must)\\s+)(?:please\\s+)?(?:do not|don't|don’t|not)\\s+(?:yet\\s+)?${DO}(?=\\s*(?:[.!,;:–—)]|$|yet\\b|until\\b|before\\b|unless\\b|(?:this|it)\\b|(?:the|this) ${WHAT}\\b|(?:in)?to (?:main|master|production)\\b))`, 'i'),
  new RegExp(`(?:^|\\b(?:the|this) (?:[\\w-]+ )?${WHAT}\\s+|\\bthis\\s+)(?:must|should|can|could|may)\\s*${NOT}\\s+(?:yet\\s+)?be\\s+${DONE}\\b|(?:^|\\b(?:the|this) (?:[\\w-]+ )?${WHAT}\\s+|\\bthis\\s+)cannot\\s+(?:yet\\s+)?be\\s+${DONE}\\b`, 'i'),
  new RegExp(`${ABOUT_IT}(?:(?:is|looks)\\s*)?(?:still\\s+)?(?:not|n't|n’t)\\s+(?:yet\\s+)?(?:ready|safe|ok|okay|good|fit)\\s+(?:to\\s+(?:be\\s+)?(?:${DO}|${DONE})|for\\s+(?:merge|merging|release|production))\\b`, 'i'),
  new RegExp(`\\b(?:the|this) (?:[\\w-]+ )?(?:ticket|change|fix|story|pr|pull request|feature)\\s+(?:still\\s+(?:fails|does\\s*${NOT} work)|is\\s+(?:still\\s+)?(?:not\\s+(?:fixed|working)|broken)|does\\s*${NOT}\\s+(?:work|pass|meet))\\b`, 'i'),
  /\bacceptance criteri(?:a|on)\b[^.!?;]{0,30}\b(?:not (?:all )?met|unmet|fails?|failed)\b/i,
];
const FOR = [
  new RegExp(`${ABOUT_IT}(?:(?:is|looks)\\s+)?(?:now\\s+)?(?:ready|safe|good|ok|okay|fine|cleared|approved)\\s+(?:to\\s+(?:be\\s+)?(?:${DO}|${DONE})|for\\s+(?:merge|merging|release|production))\\b`, 'i'),
  new RegExp(`(?:^|\\b(?:the|this) (?:[\\w-]+ )?${WHAT}\\s+|\\bthis\\s+)(?:can|may)\\s+be\\s+${DONE}\\b`, 'i'),
  /^(?:lgtm|please merge)\b/i, /^(?:everything|it all) works\b/i, /\ball (?:the )?(?:acceptance criteria|criteria|checks|scenarios)\s+(?:(?:are|were|have|have been)\s+)?(?:met|pass|passed|green|ok)\b(?!\s+(?:on|in|for|with)\b)/i, /^no (?:bugs|defects|issues|problems)(?: (?:were )?found)?\W*$/i,
];
const IF = /\b(?:not|cannot|never|once|after|when|until|unless|if|as soon as|except|apart|but|however|only|before|besides|then|would|should|will|unit|ci|pipeline|main)\b|n't\b|n’t\b/i;
function saysOtherwise(text, verdict, { lead = false } = {}) {
  if (!text || !SAYS[verdict]) return null;
  const plain = String(text).replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/`[^`\n]*`/g, ' ').replace(/"[^"\n]{0,300}"|“[^”\n]{0,300}”/g, ' … ');
  const lines = plain.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('>') && !l.startsWith('|')).map((l) => ({ item: /^(?:[-*•+]|\d+[.)])\s/.test(l), l: l.replace(/^(?:[-*•+]|\d+[.)]|#+)\s+/, '').replace(/[*_]{1,3}/g, '').trim() })).filter((x) => x.l);
  const past = (s) => BEFORE.test(s) || MENDED.test(s);
  for (const [i, { l, item }] of lines.entries()) {
    // a verdict line of its own: the text's first, or for a run that passed any line that says it failed
    const own = OWN_LINE.exec(l); const says = own ? SAYS[own[1].toLowerCase()] : null; const rest = own ? l.slice(own[0].length) : '';
    const list = lead && says === 'pass' && /,|&|\band\b/i.test(rest) && !/\bworks?\b/i.test(rest); // "✓ Passed: login, search" under a failed verdict: what did pass
    const first = i === (lead ? 1 : 0) && !item && !list;
    if (says && says !== verdict && (first || (verdict === 'pass' && says === 'fail' && /:\s*$/.test(own[0]))) && !COUNT.test(rest) && !past(l)) return l;
    for (const s of l.split(/(?<=[.!?;])\s+/)) {
      const v = SAID_VERDICT.exec(s); if (v && SAYS[v[1].toLowerCase()] !== verdict && !COUNT.test(s.slice(v.index + v[0].length)) && !past(s)) return s;
      if (verdict === 'pass' ? AGAINST.some((r) => r.test(s)) && !BEFORE.test(s) : FOR.some((r) => r.test(s)) && !IF.test(s) && !BEFORE.test(s)) return s;
    }
  }
  return null;
}

// The other half of the same question, by single words: does a comment say anywhere that something fails? A pass goes out by
// itself only when nothing in it does, and when it says in so many words that something works; a fail only when it names
// something that fails. It holds too much rather than too little ("a wrong password shows an error" is a check that
// passed, and waits for a person all the same). Quotes, code and tables count too. What does not count: a bad word that is
// itself denied ("no errors", "nothing broke", "does not fail"), and what was so before and is fixed now.
// Not seen: a failure told in plain words only ("the total shows 24", "the mail takes an hour").
const BAD_NOUN = '(?:failures?|errors?|bugs?|defects?|issues?|problems?|regressions?|crash(?:es)?|mismatch(?:es)?|blockers?|warnings?|exceptions?|deviations?|differences?)';
const BAD = `(?:${BAD_NOUN}|fail(?:s|ed|ing)?|wrong(?:ly)?|incorrect(?:ly)?|broken?|breaks?|breaking|block(?:s|ed|ing)?|untested|unverified|untestable|unfixed|unresolved|unfinished|incomplete(?:ly)?|crash(?:ed|ing)?|errored|regress(?:es|ed)|missing|misses|lacks?|lost|mismatched|unable|impossible|unexpected(?:ly)?|inconsistent(?:ly)?|misaligned|unreachable|unavailable|unusable|refused|rejected|timed out|times out|hangs|freezes|frozen|flaky|partly|partially|only (?:\\S+ ){0,5}?(?:tested|checked|verified|works?|working|passe[sd]|covered)|instead of|rather than|should (?:be|have|show|say)|down)`;
const DENY = "(?:\\b(?:not|never|cannot|no|without|nothing|none|nobody|neither|nor|nowhere|hardly|barely)\\b|n['’]t\\b)"; const FILLER = '(?!(?:is|are|was|were|shows?|but|and|because|so|when|after|then|that|which|for|if|as|since|works?|only|mail|answer)\\b)[\\w-]+'; const END = '(?![\\w-])';
const DENIED = new RegExp([
  `(?<![\\w-])(?:no|without|zero|0|free of|not any)\\s+(?:any\\s+)?(?:${FILLER}\\s+){0,2}?${BAD_NOUN}${END}(?:(?:\\s*,\\s*|\\s+)(?:(?:and|or|nor)\\s+)?(?:${FILLER}\\s+){0,1}?${BAD_NOUN}${END})*(?:\\s+(?:(?:were|was|are|is)\\s+)?(?:found|seen|left|open|reported|remain(?:s|ing)?))?`,
  `(?:\\b(?:not|never|no longer)|n['’]t)\\s+(?:be\\s+|been\\s+|being\\s+)?(?:fail(?:s|ed|ing)?|wrong|incorrect|broken?|breaks?|breaking|crash(?:es|ed|ing)?|blocked|missing|flaky)${END}`,
  `(?:\\b(?:not|never)|n['’]t)\\s+(?:find|found|see|seen|show|give|cause|have|had|get|hit|produce)\\s+any\\s+(?:${FILLER}\\s+){0,1}?${BAD_NOUN}${END}`,
  `(?<![\\w-])(?:nothing|none|0|zero)\\s+(?:is\\s+|was\\s+|has\\s+|had\\s+|went\\s+)?(?:fail(?:s|ed|ing)?|broken?|breaks?|wrong|missing|blocked|untested|crashed)${END}`,
  `(?<![\\w-])(?:${BAD_NOUN}|failed|blocked|broken|missing|not tested|untested)\\s*(?::|=|[–—-]\\s)\\s*(?:none|nothing|no|0|zero|n\\/a)${END}`,
].join('|'), 'gi');
const BAD_WORD = new RegExp(`(?<![\\w-])${BAD}${END}|${DENY}|[✗✘❌✖⛔⊘🔴👎🐛]|\\b(?:could|would) (?:be|have) been\\b`, 'iu');
const GOOD_WORD = /(?<![\w-])(?:pass(?:es|ed)?|works?|working|worked|correct(?:ly)?|as (?:described|expected|asked|intended|specified|designed|required)|verified|succe(?:eds?|eded|ssful|ssfully)|met|fixed|resolved)(?![\w-])|[✓✔✅👍]/iu;
const CONTRAST = /\b(?:still|but|however|although|though|yet|except|only|partly|partially|again|not|never|now fails)\b|n['’]t\b/i;
const NOTHING = /^(?:none|nothing|no|n\/a|-|–|—)\b.{0,20}$/i;
// The statements of a text, line by line: a table's cells and a heading each stand alone. What it names (links, files) is left out.
// (a file's name is looked for from the beginning of a piece only: from every character, a picture as base64 froze the app)
const statements = (text) => String(text ?? '').replace(/https?:\/\/\S+/g, ' … ').replace(/(?<![^\s"'`(|])[^\s"'`(|]*\.(?:png|jpe?g|gif|webp|webm|mp4|mov|pdf|har|zip|html?|log|txt|json|csv|md)\b/gi, ' … ')
  .replace(/(?<=\p{L})(?:\*+|__)(?=\p{L})/gu, '') // (fa**ils** is one word to its reader)
  .split('\n').flatMap((l) => l.replace(/[*_`#>]+/g, ' ').split('|')).flatMap((l) => l.split(/(?<=[.!?])\s+/)).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
function badStatement(text) {
  const all = statements(text);
  for (const [i, s] of all.entries()) {
    const left = s.replace(DENIED, ' … '); if (!BAD_WORD.test(left)) continue;
    if (/^[\w ]{3,40}:?$/.test(s) && NOTHING.test(all[i + 1] ?? '')) { all[i + 1] = '…'; continue; } // a heading "Defects", and "none" under it
    // was so before, and is fixed: in the same clause, or an earlier state in this one and the fix beside it
    const mended = MENDED.test(left) && !CONTRAST.test(left.replace(/\bno longer\b/gi, ''));
    if (mended && left.split(/[,;:–—]|\band\b/).every((c) => !BAD_WORD.test(c) || MENDED.test(c) || BEFORE.test(c))) continue;
    return s;
  }
  return null;
}
// raw: the run's own words, before a verdict line was put in front of them. own: whether they open with one.
// Only so much of a text is looked through, as much as a comment may have: past that it is a reason to wait of its own.
const READ_MAX = 30_000;
function contradicts(text, verdict, how = {}) {
  if (!text || !SAYS[verdict]) return null; const all = String(text);
  return contradictsIn(all.slice(0, READ_MAX), verdict, how) ?? (all.length > READ_MAX + 1 /* the … of a cut one */ ? { silent: 'is too long to be looked through: only its first 30,000 characters were' } : null);
}
function contradictsIn(text, verdict, { own = false, raw = false }) {
  const line = OWN_LINE.exec(String(text).trim().replace(/^[*_#\s]+/, '')); const rest = line ? String(text).trim().replace(/^[*_#\s]+/, '').slice(line[0].length).replace(/^\*+/, '') : String(text);
  const bad = badStatement(verdict === 'pass' && SAYS[line?.[1]?.toLowerCase()] === 'pass' ? rest : verdict === 'pass' ? text : rest);
  if (verdict === 'pass') return bad ? { says: bad } : raw && !own && !statements(text).some((s) => GOOD_WORD.test(s)) ? { silent: 'nowhere says that something works or passes' } : null;
  if (bad) return null; const good = statements(rest).find((s) => GOOD_WORD.test(s)); if (good) return { says: good };
  return verdict === 'fail' && raw && !own ? { silent: 'names nothing that fails' } : null;
}

// Possible duplicates. Words Jira's search leaves out, or that say nothing, are not compared.
const SMALL = new Set('the and are but for into not such that their then there these they this was will with has have when from its after before'.split(' '));
const wordsOf = (s) => [...new Set(String(s ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].filter((w) => (w.length > 2 || /\d/.test(w)) && !SMALL.has(w));
// "applies" and "applied" are one word here: Jira's search takes them so too
const sameWord = (a, b) => { if (a === b) return true; let i = 0; while (i < a.length && a[i] === b[i]) i += 1; return i >= Math.max(4, Math.min(a.length, b.length) - 2); };
const share = (ours, theirs) => { const t = wordsOf(theirs); return ours.filter((w) => t.some((x) => sameWord(w, x))).length / ours.length; };
// An issue that has three in four of our words has, of (allowed misses + 1) groups of them, at least one whole: the query
// asks for any whole group, so Jira returns every such issue and few others.
const NEAR = 0.75;
function nearQuery(words) {
  const groups = Array.from({ length: Math.floor(words.length * (1 - NEAR)) + 1 }, () => []); words.forEach((w, i) => groups[i % groups.length].push(w));
  return groups.map((g) => `(${g.map((w) => `summary ~ "${w}"`).join(' AND ')})`).join(' OR ');
}
// Why this bug may be in Jira already, or null. not: keys filed from this very draft (its other bugs). Not being able to
// tell is a reason too.
// record: what the bug's defect record says, to find it on this ticket under another title.
async function duplicateDoubt(jira, { project, key, title, record = '', not = [] }) {
  const words = wordsOf(title); if (!words.length) return 'Jira could not be searched for a bug like this one: its title has no words to search for.';
  try {
    const say = (i, where) => `Possibly a duplicate of ${i.key} "${i.summary}" (${i.status ?? 'no status'})${where}.`; const other = (i) => !not.includes(i.key);
    const near = (await jira.searchAll(`project = "${project}" AND statusCategory != Done AND (${nearQuery(words)}) ORDER BY created DESC`)).filter(other).find((i) => share(words, i.summary) >= NEAR);
    if (near) return say(near, '');
    // one on this ticket already, open or closed, needs less to be the same defect
    const here = (await jira.searchAll(`issue in linkedIssues("${key}") OR parent = "${key}"`)).filter(other).find((i) => share(words, i.summary) >= 0.5 || (!/story|epic/i.test(i.type ?? '') && tellsOf(record, i.summary)));
    return here ? say(here, `, already on ${key}`) : null;
  } catch (err) { return `Jira could not be searched for a bug like this one: ${err?.message ?? err}.`; }
}

module.exports = { unreadSaid, defectNo, LOCAL_PATH, TOOL, bugDoubts, textDoubt, saysOtherwise, contradicts, duplicateDoubt, nearQuery, recordOf, tellsOf };
