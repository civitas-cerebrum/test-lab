// A team's own check before anything is posted, and its proof before a passed ticket is moved.
// The check sees each thing a draft would send, one at a time, as a file: the comment, each bug, each attachment, the
// text for the pull request, and the status move. All of them are asked before the first is sent, so a "no" to the last
// one still finds nothing sent. A yes is bound to the exact content it was given for: what a person edits afterwards is
// asked about again when they post, and what the check itself changed is shown to them before it goes.
const fs = require('node:fs'); const path = require('node:path'); const crypto = require('node:crypto');
const { runCommand } = require('./custom-exec');

// what a check may answer beside its exit code
const ANSWER = { ok: 'flag', problems: 'texts', post: 'text', transition: 'text', hold: 'reason' }; const PROOF = { ok: 'flag', problems: 'texts', reason: 'text' };

const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
const TEXT_MAX = { comment: 30000, summary: 255, body: 30000, pr: 10000 };
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const inside = (child, parent) => { const r = path.relative(parent, child); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
const issueText = (x) => `${x.summary}\n\n${x.body}\n`;

// What a draft sends, in the order it is asked about (the move last: a yes to the rest decides where it goes).
function itemsOf(d, { key, type, from }) {
  const files = [...(d.attachments ?? []).map((a) => ({ a, on: null })), ...(d.defects ?? []).flatMap((x, i) => (x.attachments ?? []).map((a) => ({ a, on: i })))];
  return [
    ...(d.text != null ? [{ id: 'comment', kind: 'jira-comment', name: 'the comment', type, text: d.text, file: 'comment.md' }] : []),
    ...(d.defects ?? []).map((x, i) => ({ id: `defect:${i}`, kind: 'jira-issue', name: `the bug "${x.summary}"`, type: x.type ?? '', text: issueText(x), file: `bug-${i + 1}.md` })),
    ...files.map(({ a, on }, i) => ({ id: `file:${i}`, kind: 'attachment', name: `the file ${a.name}`, type, path: a.path, on })),
    ...(d.pr ? [{ id: 'pr', kind: 'pr-body', name: d.pr.url ? 'the pull request comment' : 'the pull request text', type, text: d.pr.title == null ? d.pr.text : issueText({ summary: d.pr.title, body: d.pr.text }), file: 'pull-request.md' }] : []),
    ...(d.move ? [{ id: 'move', kind: 'transition', name: `the move to "${d.move}"`, type, from: from ?? '', to: d.move }] : []),
  ].map((x) => ({ key, from: from ?? '', ...x }));
}
// what a yes is bound to: the command, the kind, the ticket and the content itself (a file's bytes, not its name); for the
// move also the status it starts from. A text keeps its yes when the ticket moves on: asked again, a check that adds a line would add it twice
function sumOf(x, hash) { let content; try { content = x.path ? sha(fs.readFileSync(x.path)) : x.text ?? ''; } catch { content = 'gone'; } return sha(JSON.stringify([hash, x.kind, x.key, x.type, x.kind === 'transition' ? x.from ?? '' : '', x.to ?? '', content])); }

// Test Lab itself added to a comment that has its yes (the keys of the bugs just filed): the yes goes with it
function carryYes(gate, { key, type }, before, after) { const sum = (text) => sumOf({ kind: 'jira-comment', key, type, text }, gate.hash); const yes = gate.passed?.[sum(before)]; if (yes) gate.passed[sum(after)] = yes; }

// every reason it gave for a person to look first
const holdsOf = (gate) => [...new Set(Object.values(gate?.passed ?? {}).map((y) => y.hold).filter(Boolean))];

// open: the team's rules in the project file are not the ones the person confirmed
const openText = (open) => open.why === 'unread' ? "what you confirmed of this project's plugins and checks cannot be read: this computer's keychain is locked, or refused Test Lab. Unlock it and try again" : `this project's plugins and checks ${open.why === 'removed' ? 'were taken out of the project file outside Test Lab' : open.why === 'changed' ? 'were changed outside Test Lab' : 'were not confirmed in this Test Lab yet'}. Look at them and confirm them in Settings → Project → Advanced: plugins and checks`;
const unconfirmed = (cmd, what) => cmd.open ? openText(cmd.open) : cmd.unread ? `your yes to ${what} cannot be read: this computer's keychain is locked, or refused Test Lab. Unlock it and try again` : `${what} ${cmd.changed ? 'is not the command you confirmed' : cmd.unsealed ? 'needs your yes once more (it was given before Test Lab kept it safe, or written by another program)' : 'is not confirmed yet'}. Look at it and confirm it in Settings → Project → Advanced: plugins and checks`;

// A file the check named to go out instead: only from the run's folder or from beside the file it was given, whatever it
// links to, and small enough. { file } or { error }
function replacement(p, roots, max) {
  if (typeof p !== 'string' || !path.isAbsolute(p)) return { error: 'it named a file to send without its full path' };
  const r = real(p); if (!r) return { error: `the file it named to send is not there (${path.basename(p)})` };
  if (!roots.map(real).filter(Boolean).some((x) => inside(r, x))) return { error: `the file it named to send is neither in the run's folder nor beside the file it was given (${path.basename(p)})` };
  const st = fs.statSync(r); if (!st.isFile()) return { error: 'what it named to send is not a file' };
  return st.size > max ? { error: `the file it named to send is too large (${st.size.toLocaleString('en')} bytes; the limit is ${max.toLocaleString('en')})` } : { file: r };
}

// Asks about everything in `draft` that has no yes yet. Answers { ok, error, changed, draft, gate }: `draft` is what
// would be sent after the check (a copy), `gate` what is kept with it: the yeses, what was changed and what it said.
//   folder     a new folder for the files the check is given      runFolders   where it may take a replacement from
//   move       (to) => null, why the draft may not go there, or false: the move is off, and stays off     vet          the evidence rules for a replaced file
async function checkDraft({ cmd, draft, key, type = '', from = '', run = '', folder, runFolders = [], env = {}, mask = (x) => x, move = () => null, vet, only = null }) {
  const d = JSON.parse(JSON.stringify(draft)); const was = d.gate ?? {}; const at = new Date().toISOString();
  const gate = { hash: cmd.hash, at, passed: {}, hold: null, changed: { ...(was.changed ?? {}) }, blocked: null, ...(was.textAt ? { textAt: was.textAt } : {}) };
  const end = (more = {}) => ({ ok: true, error: null, changed: false, draft: d, gate, ...more });
  const block = (what, why, lines = []) => { gate.blocked = { what, why, lines: lines.slice(0, 20) }; return end({ ok: false, error: `the team's check stopped ${what}: ${why}${lines.length ? ` (${lines.slice(0, 3).join(' / ')})` : ''}` }); };
  const stop = (x, why, lines) => block(x.name, why, lines);
  if (cmd.open) { const why = `${openText(cmd.open)}. Until then nothing is posted`; gate.blocked = { what: 'this draft', why, lines: [] }; return end({ ok: false, error: why }); }
  if (!cmd.confirmed) return block('this draft', `${unconfirmed(cmd, 'the check before posting')}. Until then nothing is posted`);
  const ctx = { key, type, from }; let changed = false; let keep = false; let wants = null; let moves = 0;
  try {
    fs.mkdirSync(folder, { recursive: true });
    for (let i = 0; ; i += 1) {
      const list = (only ?? itemsOf(d, ctx)); const x = list[i];
      if (!x || x.kind === 'transition') {
        // everything else has its yes; a move the check asked for is taken now, and asked about like any other
        if (wants && wants !== d.move && !(only)) {
          const why = move(wants); if (why === false) { wants = null; if (!x) break; i -= 1; continue; }
          if (why) return stop({ name: `the move to "${wants}"` }, why);
          if (moves++ > 1) return stop({ name: 'the move' }, 'it keeps naming another status');
          gate.changed.move ??= { from: d.move ?? null }; d.move = wants; changed = true; wants = null; i = itemsOf(d, ctx).findIndex((y) => y.kind === 'transition') - 1; continue;
        }
        if (!x) break;
      }
      const sum = sumOf(x, cmd.hash);
      if (was.hash === cmd.hash && was.passed?.[sum]) { const y = was.passed[sum]; gate.passed[sum] = y; if (y.hold) gate.hold ??= y.hold; continue; }
      let file = x.path ?? ''; if (x.file) { file = path.join(folder, x.file); fs.writeFileSync(file, x.text); }
      const r = await runCommand({ ...cmd, values: { kind: x.kind, file, key: x.key, type: x.type, from: x.from ?? '', to: x.to ?? '', run }, env, mask, fields: ANSWER });
      if (!r.ran) return stop(x, `it gave no answer: ${r.error}`, r.lines);
      if (x.path && sumOf(x, cmd.hash) !== sum) return stop(x, 'the file changed while it was being checked; a check names another file in "post" instead');
      const j = r.said; const problems = (j?.problems ?? []).filter((y) => y.trim()).slice(0, 20).map((y) => y.trim().replace(/\s+/g, ' ').slice(0, 300));
      const lines = problems.length ? problems : j ? r.errLines : r.lines;
      if (r.code !== 0 || j?.ok === false) return stop(x, r.code !== 0 ? `it said no (code ${r.code})` : 'it said no', lines);
      if (r.unread) return stop(x, r.unread, lines);
      const yes = { what: x.name, at, ...(problems.length ? { notes: problems } : {}) };
      if (j?.hold) { yes.hold = typeof j.hold === 'string' ? j.hold.trim().slice(0, 300) : problems[0] ?? 'the check wants a person to look first'; gate.hold ??= yes.hold; }
      gate.passed[sum] = yes;
      if (j?.transition) wants = j.transition.trim().slice(0, 100);
      if (j?.post != null && x.kind !== 'transition') {
        if (only) return stop(x, 'it now wants something else sent than what was approved');
        const roots = [folder, ...runFolders];
        if (x.path) {
          const y = replacement(j.post, roots, 25 * 1024 * 1024); if (y.error) return stop(x, y.error);
          const v = vet(y.file); if (v.error) return stop(x, `the file it named to send cannot be attached (${v.error})`);
          const owner = x.on == null ? d.attachments : d.defects[x.on].attachments; const at_ = owner.findIndex((a) => a.path === x.path);
          (gate.changed.files ??= []).push({ from: owner[at_].name, to: v.file.name }); owner[at_] = v.file; keep = true; changed = true;
        } else {
          const y = replacement(j.post, roots, 200_000); if (y.error) return stop(x, y.error);
          const text = mask(fs.readFileSync(y.file, 'utf8').replace(/\r\n/g, '\n')).trim(); if (!text) return stop(x, 'the file it named to send is empty');
          if (text !== x.text.trim()) {
            if (x.kind === 'jira-issue') {
              const o = d.defects[Number(x.id.split(':')[1])]; const [first, ...rest] = text.split('\n'); const body = rest.join('\n').trim(); const summary = first.trim();
              if (!body || summary.length > TEXT_MAX.summary || body.length > TEXT_MAX.body) return stop(x, `the bug it wrote needs a first line of at most ${TEXT_MAX.summary} characters, an empty line and a text of at most ${TEXT_MAX.body.toLocaleString('en')}`);
              o.before ??= { summary: o.summary, body: o.body }; if (summary !== o.summary) { o.runTitle ??= o.summary; const was = (d.renamed ??= []).find((y) => y.to === o.summary); if (was) was.to = summary; else d.renamed.push({ from: o.summary, to: summary }); } o.summary = summary; o.body = body;
            } else if (x.kind === 'pr-body' && d.pr.title != null) { // a new pull request: its first line is the title, as for a bug
              const [first, ...rest] = text.split('\n'); const body = rest.join('\n').trim(); if (!body) return stop(x, 'the pull request it wrote needs a first line as its title, an empty line and a text');
              gate.changed.pr ??= { before: d.pr.text }; d.pr.title = first.trim(); d.pr.text = body;
            } else {
              const max = x.kind === 'pr-body' ? TEXT_MAX.pr : TEXT_MAX.comment; if (text.length > max) return stop(x, `the text it wrote has ${text.length.toLocaleString('en')} characters; the limit is ${max.toLocaleString('en')}`);
              if (x.kind === 'pr-body') { gate.changed.pr ??= { before: d.pr.text }; d.pr.text = text; } else { gate.changed.text ??= { before: d.text }; d.text = text; }
            }
            changed = true; gate.textAt = at;
          }
        }
        // what the check wrote itself has its yes: it is not asked about its own words again
        const now = itemsOf(d, ctx)[i]; if (now) gate.passed[sumOf(now, cmd.hash)] = yes;
      }
    }
    if (!Object.keys(gate.changed).length) delete gate.changed;
    return end({ changed });
  } catch (err) { return block('this draft', `it could not be asked (${err.code ?? err.message})`); } finally { if (!keep) try { fs.rmSync(folder, { recursive: true, force: true }); } catch { /* a temporary folder */ } }
}

// The proof before a passed ticket is moved: { ok } or { ok: false, error }
async function prove({ cmd, values, env = {}, mask = (x) => x }) {
  if (!cmd.confirmed) return { ok: false, undecided: true, error: `not moved: ${unconfirmed(cmd, 'the proof before the move')}` };
  const r = await runCommand({ ...cmd, values, env, mask, fields: PROOF }); const told = r.said ? [r.said.reason, ...(r.said.problems ?? [])].filter(Boolean) : r.lines; const words = told.length ? `: ${told.slice(0, 8).join(' / ')}` : '';
  if (!r.ran) return { ok: false, undecided: true, error: `not moved: the team's proof gave no answer, ${r.error}${words}` };
  if (r.code === 0 && r.unread) return { ok: false, undecided: true, error: `not moved: ${r.unread.replace("the check's", "the proof's")}${words}` };
  return r.code === 0 && r.said?.ok !== false ? { ok: true } : { ok: false, error: `not moved: the team's proof said no${r.code ? ` (code ${r.code})` : ''}${words}` };
}

module.exports = { checkDraft, carryYes, holdsOf, itemsOf, prove, unconfirmed, openText };
