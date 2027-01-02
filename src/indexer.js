const legacy = require('./legacy');
// Reads the QA loop's files and turns them into the model the window shows.
// Strictly read-only: nothing here writes, renames or deletes.
//
// Sources, all under the workspace the loop tests from:
//   .achilles/pipeline/            tickets/<KEY>.json, current.json, inbox.jsonl, cursor.json,
//                                  log.jsonl, watch.json, moves.md, drafts/
//   .achilles/runs/qa-*/           progress.json, resume.json, reports/, briefs/, evidence
//   .achilles/defect-confirmations/<KEY>/<KEY>-Dn.json
//   .achilles/adversarial-verification/<KEY>.json
//   docs/evidence/<KEY>/, tests/{e2e,platform}/evidence/<bundle>/, tests/{e2e,platform}/[<key>/]*.spec.ts
// Sibling checkouts of the workspace are read too: runs often keep their evidence there.
const fs = require('node:fs');
const { isEnvFile } = require('./product/secrets');
const os = require('node:os');
const { claudeDir } = require('./claude-home'); const { textOf, readTextFile } = require('./text-file');
const path = require('node:path');
const { recordRoots } = require('./checkout');
const { plain, obj, objs, word, words, when, shown, wordsOf, wordMap } = require('./shape');

const KEY_RE = /\b[A-Z][A-Z0-9]+-\d+\b/g;
const isKey = (v) => typeof v === 'string' && /^[A-Z][A-Z0-9]+-\d+$/.test(v);

const LANES = [
  { id: '0', name: 'Pre-work', hint: 'Questions on the ticket before development' },
  { id: '1', name: 'Draft PR', hint: 'Test the draft pull request' },
  { id: '3-pr', name: 'Fix on PR', hint: 'Re-test a fix on the pull request' },
  // lanes 2 and 3-trunk are named after the project's test environment (lanesFor); the ids stay for stored data
  { id: '2', name: 'test env', hint: 'Confirm on test env' },
  { id: '3-trunk', name: 'Rework on test env', hint: 'Confirm a Rework on test env' },
  { id: '4', name: 'Sign-off', hint: 'Proofs, then In test → Tested' },
  { id: 'adhoc', name: 'Ad hoc', hint: 'Runs started outside the pipeline stages' },
  { id: 'unrouted', name: 'Unrouted', hint: 'Queued events with no stage predicted' },
];

const DEFAULT_STATUSES = {
  development: ['In development', 'In code review'],
  testEnv: ['In trunk', 'In production', 'Closed'],
  test: 'In test',
};
// the lanes, with the test environment's name ("test env" when none is set)
const lanesFor = (env) => LANES.map((l) => (l.id === '2' ? { ...l, name: env, hint: `Confirm on ${env}` } : l.id === '3-trunk' ? { ...l, name: `Rework on ${env}`, hint: `Confirm a Rework on ${env}` } : l));
// the pipeline config's statuses; an older config names the test-env statuses "trunk" (read as testEnv, never written)
function statusesOf(cfg) {
  const own = obj(obj(cfg?.jira)?.statuses) ?? {}; const names = (v) => (word(v) ? [word(v)] : Array.isArray(v) ? words(v) : null);
  return { development: names(own.development) ?? DEFAULT_STATUSES.development, testEnv: names(own.testEnv) ?? names(own.trunk) ?? DEFAULT_STATUSES.testEnv, test: word(own.test) || DEFAULT_STATUSES.test };
}

// ---------- safe readers ----------
const exists = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };
const stat = (p) => { try { return fs.statSync(p); } catch { return null; } };
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const list = (p) => { try { return fs.readdirSync(p).filter((n) => !n.endsWith('.tmp')); } catch { return []; } };
const readText = (p, max = 0) => {
  try {
    if (!max) return readTextFile(p);
    const fd = fs.openSync(p, 'r');
    try {
      const buf = Buffer.alloc(max);
      return textOf(buf.subarray(0, fs.readSync(fd, buf, 0, max, 0)));
    } finally { fs.closeSync(fd); }
  } catch { return null; }
};
// A file that should hold one object: that object, or null. odd(file) is told of a file that is there and holds
// something else, so the window can name it (one that was written this moment may just not be whole yet).
const QUIET = () => {};
const readJson = (p, odd = QUIET) => {
  const t = readText(p); if (t == null) { if (exists(p)) odd(p); return null; }
  let j; try { j = JSON.parse(t); } catch { if (Date.now() - (stat(p)?.mtimeMs ?? 0) > 5000) odd(p); return null; }
  if (!plain(j)) odd(p);
  return obj(j);
};
// Lines of objects. A line that holds something else stays as null (the loop counts its place by lines); a partly
// written last line is dropped.
const readJsonl = (p, odd = QUIET) => {
  const lines = (readText(p) ?? '').split('\n').filter((l) => l.trim());
  return lines.flatMap((l, i) => { let j = null; try { j = JSON.parse(l); } catch { if (i === lines.length - 1) return []; } if (!plain(j)) odd(p); return [obj(j)]; });
};
// what should be a list of objects in a file, and is not one through and through
const oddList = (v) => v != null && (!Array.isArray(v) || !v.every(plain));

// ---------- settings ----------
function parseEnv(text) {
  const out = {};
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

// TEST_LAB_CONFIG: another file (the window checks use their own, so they never read the person's workspace)
const configPath = () => process.env.TEST_LAB_CONFIG || path.join(os.homedir(), '.config', 'test-lab', 'config.json');

function loadSettings(env = process.env) {
  const file = readJson(configPath()) ?? {};
  const qaEnvFile = env[legacy.envKey('ENV')] ?? path.join(os.homedir(), '.config', legacy.NAME, 'env');
  const qaEnv = parseEnv(readText(qaEnvFile) ?? '');
  const expand = (p) => (typeof p === 'string' ? p.replace(/^~(?=\/|$)/, os.homedir()) : p);
  const workspace = expand(env.TEST_LAB_WORKSPACE ?? (word(file.workspace) || null) ?? env[legacy.envKey('WORKSPACE')] ?? qaEnv[legacy.envKey('WORKSPACE')] ?? null);
  return { workspace, extraRoots: words(file.roots).map(expand), configPath: configPath(), testEnv: typeof file.testEnv === 'string' ? file.testEnv : null, role: env[legacy.envKey('ROLE')] ?? qaEnv[legacy.envKey('ROLE')] ?? null };
}

// The workspace first, then its parent and siblings that hold runs or evidence.
function discoverRoots(settings) {
  const out = [];
  const seen = new Set();
  const add = (p) => { const r = p && real(p); if (r && !seen.has(r) && stat(r)?.isDirectory()) { seen.add(r); out.push(r); } };
  const holds = (p) => exists(path.join(p, '.achilles')) || exists(path.join(p, 'docs', 'evidence'));
  if (settings.workspace) {
    add(settings.workspace); for (const r of recordRoots(settings.workspace).slice(1)) if (exists(path.join(r, '.achilles'))) add(r); // a worktree's records are in the main checkout
    const parent = path.dirname(real(settings.workspace) ?? settings.workspace);
    if (exists(path.join(parent, '.achilles'))) add(parent);
    for (const name of list(parent)) {
      if (name.startsWith('.') || name === 'node_modules') continue;
      const p = path.join(parent, name);
      if (stat(p)?.isDirectory() && holds(p)) add(p);
    }
  }
  settings.extraRoots.forEach(add);
  return out;
}

function pluginConfig() {
  const cache = path.join(claudeDir(), 'plugins', 'cache');
  for (const market of list(cache)) {
    const base = path.join(cache, market, legacy.NAME);
    for (const version of list(base).sort().reverse()) {
      const cfg = readJson(path.join(base, version, 'config', 'pipeline.json'));
      if (cfg) return cfg;
    }
  }
  return null;
}

// ---------- pieces ----------
function parseMoves(text) {
  return (text ?? '').split('\n').filter((l) => l.startsWith('|')).slice(2).map((l) => {
    const [ticket, from, to, run, receipt, at] = l.split('|').slice(1, -1).map((c) => c.trim());
    return { ticket, from, to, run, receipt, at: when(at) };
  }).filter((m) => isKey(m.ticket));
}

function stageState(status) {
  const s = String(status ?? '').trim();
  const head = s.toLowerCase();
  let state = 'other';
  if (/^(done|completed)\b/.test(head)) state = 'done';
  else if (/^(pending)\b/.test(head)) state = 'pending';
  else if (/^(skipped|dropped|waived|superseded)\b/.test(head)) state = 'skipped';
  else if (/^(blocked)\b/.test(head)) state = 'blocked';
  else if (/^(in[-_ ]progress|running|dispatched|dispatching|cycle|round)\b/.test(head)) state = 'active';
  const note = s.replace(/^[A-Za-z_-]+\s*[:,]?\s*/, '');
  if (state === 'active' || state === 'other') return { state, note: /^(in[-_ ]progress|running|dispatched|dispatching)$/i.test(s) ? '' : s };
  return { state, note: note === s ? '' : note };
}

// An expert of a run writes to its own transcript and scratch folder, not to the run's status files, which the
// orchestrator touches only between dispatches. These are the live signals: the Claude Code subagent transcript
// (<config>/projects/<project>/<session>/subagents/agent-<agentId>.jsonl) and .achilles/runs/<run>/scratch/<slug>.
const agentLogs = new Map(); // agentId -> { file, missUntil }
function agentLog(agentId, home = os.homedir()) {
  if (!/^[\w-]+$/.test(String(agentId ?? ''))) return null;
  const hit = agentLogs.get(agentId);
  if (hit?.file && stat(hit.file)) return hit.file;
  if (hit && !hit.file && Date.now() < hit.missUntil) return null;
  const base = path.join(claudeDir(home), 'projects');
  const name = `agent-${agentId}.jsonl`;
  for (const proj of list(base)) {
    for (const session of list(path.join(base, proj))) {
      const f = path.join(base, proj, session, 'subagents', name);
      if (stat(f)) { agentLogs.set(agentId, { file: f }); return f; }
    }
  }
  agentLogs.set(agentId, { file: null, missUntil: Date.now() + 60e3 });
  return null;
}
function expertsOf(rdir, progress, home) {
  return (Array.isArray(progress?.experts) ? progress.experts : []).map((x) => {
    const slug = word(x?.slug) ?? '';
    let lastAt = null;
    for (const f of [agentLog(x?.agentId, home), slug && /^[\w.-]+$/.test(slug) ? path.join(rdir, 'scratch', slug) : null]) {
      const m = f ? stat(f)?.mtime?.toISOString() : null;
      if (m && (!lastAt || m > lastAt)) lastAt = m;
    }
    return { role: word(x?.role) ?? '', slug, since: when(x?.since), lastAt };
  }).filter((x) => x.slug || x.role);
}
// A plan step that names a working expert's slug (e.g. "... (author reuse-run)") is running, whatever the plan says yet.
function markWorking(stages, experts) {
  return stages.map((s) => {
    if (s.state !== 'pending' && s.state !== 'other') return s;
    const x = experts.find((e) => e.slug && new RegExp(`(^|[^\\w-])${e.slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\w-]|$)`).test(s.name));
    return x ? { ...s, state: 'active', note: s.note || `${x.role} ${x.slug} working` } : s;
  });
}

function readRuns(roots, { home, odd = QUIET } = {}) {
  const runs = new Map();
  const seenDirs = new Set();
  for (const root of roots) {
    const dir = path.join(root, '.achilles', 'runs');
    for (const name of list(dir)) {
      if (!name.startsWith('qa-')) continue;
      const rdir = real(path.join(dir, name));
      if (!rdir || seenDirs.has(rdir)) continue;
      seenDirs.add(rdir);
      const progress = readJson(path.join(rdir, 'progress.json'), odd);
      const resume = readJson(path.join(rdir, 'resume.json'), odd);
      if (!progress && !resume) continue;
      if (oddList(progress?.stages)) odd(path.join(rdir, 'progress.json'));
      const task = word(progress?.task) ?? (typeof resume?.task === 'string' ? resume.task : '') ?? '';
      const text = `${task} ${typeof resume?.task === 'string' ? resume.task : ''} ${typeof resume?.workflow === 'string' ? resume.workflow : ''}`;
      const keys = [...new Set([resume?.parent, resume?.ticket].filter(isKey).concat(text.match(KEY_RE) ?? []))];
      let activityAt = when(progress?.updatedAt);
      for (const sub of ['', 'reports', 'briefs']) {
        const m = stat(path.join(rdir, sub))?.mtime?.toISOString();
        if (m && (!activityAt || m > activityAt)) activityAt = m;
      }
      const experts = progress?.ended ? [] : expertsOf(rdir, progress, home);
      for (const x of experts) if (x.lastAt && (!activityAt || x.lastAt > activityAt)) activityAt = x.lastAt;
      const run = {
        id: name,
        dir: rdir,
        root,
        task: String(task),
        workflow: typeof resume?.workflow === 'string' ? resume.workflow : null,
        startedAt: when(progress?.startedAt),
        updatedAt: when(progress?.updatedAt),
        activityAt,
        ended: progress?.ended ? shown(progress.ended) : null,
        position: word(progress?.position),
        stages: markWorking(objs(progress?.stages).map((s) => ({ name: word(s.name) ?? '', ...stageState(word(s.status)) })), experts),
        experts,
        finished: Array.isArray(progress?.finished) ? progress.finished : [],
        resumeTicket: isKey(resume?.ticket) ? resume.ticket : null,
        resumeParent: isKey(resume?.parent) ? resume.parent : null,
        prs: Array.isArray(resume?.prs) ? resume.prs.filter((p) => typeof p === 'string') : [],
        rulings: Array.isArray(resume?.rulings) ? resume.rulings.filter((r) => typeof r === 'string') : [],
        build: typeof resume?.build === 'string' ? resume.build.slice(0, 400) : null,
        keys,
      };
      const prev = runs.get(name);
      if (!prev || (run.activityAt ?? '') > (prev.activityAt ?? '')) runs.set(name, run);
    }
  }
  return runs;
}

// What identifies a build in free text: a version code (7+ digits) first, else a commit
// sha, else the text itself. Two builds are the same when their ids match.
function buildId(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const digits = text.match(/(?<![\w.])vc?(\d{7,})|(?<!\d)(\d{7,})(?!\d)/i);
  if (digits) return digits[1] ?? digits[2];
  const sha = text.match(/\b[0-9a-f]{7,40}\b/i);
  return sha ? sha[0].slice(0, 7).toLowerCase() : text.trim().toLowerCase();
}

function severityLevel(sev) {
  const raw = String((sev && typeof sev === 'object' ? sev.level : sev) ?? '').toLowerCase();
  const word = raw.match(/blocker|critical|high|major|medium|minor|low|info|none/)?.[0] ?? 'none';
  return { blocker: 'blocker', critical: 'blocker', high: 'high', major: 'high', medium: 'medium', minor: 'low', low: 'low', info: 'info', none: 'none' }[word];
}

// read: another way to read one record (doubts.js: with patience, and it wants to know which could not be read)
function readDefects(roots, { odd = QUIET, read = (file) => readJson(file, odd) } = {}) {
  const defects = new Map();
  for (const root of roots) {
    const base = path.join(root, '.achilles', 'defect-confirmations');
    for (const key of list(base)) {
      for (const f of list(path.join(base, key))) {
        if (!f.endsWith('.json')) continue;
        const file = path.join(base, key, f);
        const j = read(file, key);
        if (!j) continue;
        // a record kept under a provisional id says what it became: it is that defect, recorded there
        if (typeof j.renumberedTo === 'string' && j.renumberedTo.trim()) continue;
        const id = shown(j['defect-id']) ?? f.replace(/\.json$/, '');
        const d = {
          id,
          dirKey: key,
          ticketKey: isKey(j.ticket) ? j.ticket : key,
          verdict: word(j.verdict) ?? 'unknown',
          severity: severityLevel(j.severity),
          title: (word(j.summary) ?? word(j.question) ?? word(j.actual) ?? id).slice(0, 400),
          // (one that is there and is no date stays unknown: the file's own date would pass it off as made in the last run)
          recordedAt: j.recordedAt == null ? stat(file)?.mtime?.toISOString() ?? null : when(j.recordedAt),
          build: typeof j.build === 'string' ? j.build : typeof j['build-under-test'] === 'string' ? j['build-under-test'] : null,
          run: typeof j.recordedBy?.run === 'string' ? j.recordedBy.run : null,
          renumberedFrom: typeof j.renumbering?.from === 'string' ? j.renumbering.from : null,
          file,
          root,
        };
        const prev = defects.get(id);
        if (!prev || (d.recordedAt ?? '') > (prev.recordedAt ?? '')) defects.set(id, d);
      }
    }
  }
  // the defect audit's verdict table (docs/evidence/<KEY>/defect-audit.md): its one line for each defect, and the
  // defects it holds that have no record of their own (a not-a-bug ruled in the audit only)
  for (const root of roots) {
    const base = path.join(root, 'docs', 'evidence');
    for (const key of list(base)) {
      if (!isKey(key)) continue;
      const file = path.join(base, key, 'defect-audit.md'); const md = readText(file); if (!md) continue;
      for (const m of md.matchAll(/^\|\s*`?((?:[A-Z][A-Z0-9]+-\d+-)?D\d+)`?\s*\|[^|\n]*\|\s*([^|\n]+?)\s*\|\s*([^|\n]+?)\s*\|\s*([^|\n]+?)\s*\|\s*$/gm)) {
        const id = /^D\d+$/.test(m[1]) ? `${key}-${m[1]}` : m[1];
        const known = defects.get(id);
        if (known) { known.auditLine ??= m[4].slice(0, 600); continue; }
        defects.set(id, { id, dirKey: key, ticketKey: key, verdict: m[2].trim().toLowerCase(), severity: severityLevel(m[3]), title: m[4].slice(0, 400), auditLine: m[4].slice(0, 600),
          recordedAt: stat(file)?.mtime?.toISOString() ?? null, build: null, run: null, renumberedFrom: null, audit: true, file, root });
      }
    }
  }
  return defects;
}

function collectTitles(titles, text) {
  if (!text) return;
  for (const m of text.matchAll(/\b([A-Z][A-Z0-9]+-\d+)\s*[:(]?\s*\(?["“]([^"”\n]{4,180})["”]/g)) if (!titles.has(m[1])) titles.set(m[1], m[2]);
  const lead = text.match(/^(?:Test|Re-?test|Verify|Retest)\s+([A-Z][A-Z0-9]+-\d+)[^"\n]{0,90}:\s*"([^"\n]{4,180})"/);
  if (lead && !titles.has(lead[1])) titles.set(lead[1], lead[2]);
  // "# ABC-123 Update the upload step copy [In trunk]", as briefs quote tickets
  for (const m of text.matchAll(/^#+\s*([A-Z][A-Z0-9]+-\d+)\s+(\S[^\n]{3,180}?)\s*\[[^\]\n]+\]\s*$/gm)) if (!titles.has(m[1])) titles.set(m[1], m[2]);
}

// ---------- the model ----------
const blankTicket = (key, { title = null, jiraStatus = null, url = null } = {}) => ({
  key, title, jiraStatus, url, blocked: 0, fixed: [], subtasks: [], subtaskTitles: {}, subtaskStatus: {}, signedOff: null, defects: { bug: 0, total: 0 }, filed: { total: 0, fixed: 0, notFixed: 0 }, hasState: false,
});
// a ticket file, in the form the rest of the model counts on
function ticketOf(t, file, odd) {
  if ([t.stages, t.writes].some(oddList) || [t.fixed, t.answered].some((v) => v != null && !Array.isArray(v))) odd(file);
  return {
    ticket: t.ticket, fixed: words(t.fixed), answered: Array.isArray(t.answered) ? t.answered : [],
    stages: objs(t.stages).map((s) => ({ ...s, ...wordsOf(s, ['stage', 'subtask', 'outcome', 'runId', 'env']), at: when(s.at) })),
    writes: objs(t.writes).map((w) => ({ ...w, ...wordsOf(w, ['what', 'where', 'runId']), at: when(w.at) })),
  };
}
function buildModel(settings = loadSettings(), jiraIssues = {}) {
  const roots = discoverRoots(settings);
  const ws = roots[0] ?? null;
  const cfg = pluginConfig(); const site = word(obj(cfg?.jira)?.site);
  const unread = new Set(); const odd = (file) => unread.add(file);
  const statuses = statusesOf(cfg);
  const env = String(settings.testEnv ?? '').trim() || 'test env';
  const onTestEnv = (e) => !!e && (e === 'trunk' || String(e).toLowerCase() === env.toLowerCase());
  const jiraBase = site ? `https://${site}/browse/` : null;
  const holds = ws ? recordRoots(ws).filter((r) => exists(path.join(r, '.achilles'))) : []; const pipe = ws ? path.join(holds.find((r) => exists(path.join(r, '.achilles', 'pipeline'))) ?? ws, '.achilles', 'pipeline') : null;
  // pipeline: this folder (or the checkout its records are in) has a QA pipeline of its own; one in a folder beside it is not this project's
  const base = { lanes: lanesFor(env), testEnv: env, roots, pipeline: !!pipe && exists(pipe), workspace: ws, jiraSite: site, settings: { configPath: settings.configPath }, generatedAt: new Date().toISOString() };
  if (!ws || !holds.length) {
    return { ...base, error: ws ? `No .achilles directory under ${ws}` : 'No workspace configured', items: [], tickets: {}, loop: {}, activity: [] };
  }

  const ticketFiles = list(path.join(pipe, 'tickets')).filter((f) => f.endsWith('.json'))
    .map((f) => { const file = path.join(pipe, 'tickets', f); const t = readJson(file, odd); if (t && !isKey(t.ticket)) odd(file); return t && isKey(t.ticket) ? ticketOf(t, file, odd) : null; }).filter(Boolean);
  const at = (name) => path.join(pipe, name);
  const claim = readJson(at('current.json'), odd); if (claim?.run && !isKey(claim.ticket)) odd(at('current.json'));
  const current = isKey(claim?.ticket) ? { ...claim, ...wordsOf(claim, ['stage', 'env', 'platform']), subtask: isKey(claim.subtask) ? claim.subtask : null, claimedAt: when(claim.claimedAt), summary: wordMap(claim.summary), event: obj(claim.event) } : null;
  const seen = readJson(at('watch.json'), odd) ?? {}; if ([seen.statuses, seen.readiness].some((v) => v != null && !plain(v))) odd(at('watch.json'));
  const watch = { statuses: wordMap(seen.statuses), readiness: wordMap(seen.readiness), polledAt: when(seen.polledAt) };
  // (a line keeps its place: the cursor counts lines)
  const events = readJsonl(at('inbox.jsonl'), odd).map((e) => (e ? { ...e, ...wordsOf(e, ['id', 'key', 'status', 'kind', 'source']), at: when(e.at) } : null));
  const offset = readJson(at('cursor.json'), odd)?.offset ?? 0; const cursor = Number.isInteger(offset) && offset >= 0 ? offset : 0; if (cursor !== offset) odd(at('cursor.json'));
  const log = readJsonl(at('log.jsonl'), odd).filter(Boolean).map((l) => ({ ...l, ...wordsOf(l, ['key', 'ticket', 'stage', 'reason', 'source']), at: when(l.at) }));
  const moves = parseMoves(readText(path.join(pipe, 'moves.md')));
  const runs = readRuns(roots, { odd });
  const defects = readDefects(roots, { odd });

  // subtask -> parent, from everything that names both
  const parentOf = new Map();
  const link = (sub, parent) => { if (isKey(sub) && isKey(parent) && sub !== parent) parentOf.set(sub, parent); };
  const reworks = new Map();
  for (const t of ticketFiles) {
    for (const s of t.stages ?? []) link(s.subtask, t.ticket);
    for (const w of t.writes ?? []) {
      // "Rework ABC-1 D2 ()", "jira-issue: Rework ABC-1 (D2, minor) with 9 attachments", "Bug ABC-1 (ABC-9-D1) title", "Rework ABC-1 filed: title"
      const what = String(w.what ?? '');
      const m = what.match(/\b(Rework|Bug)\s+([A-Z][A-Z0-9]+-\d+)(?:\s*\(\s*(?:[A-Z][A-Z0-9]+-\d+-)?(D\d+)[^)]*\)|\s+(D\d+)\b|\s+filed\b)/);
      if (!m || /\bedit\b/.test(what.slice(0, m.index + 12)) || reworks.has(m[2])) continue;
      const url = String(w.where ?? '').split(' ')[0];
      const title = what.slice(m.index + m[0].length).replace(/^[\s:)(]+/, '').replace(/\s*(with \d+ attachments?|,? ?relates to .*|, \d+ attachments?)\s*$/, '').trim();
      reworks.set(m[2], { key: m[2], type: m[1], parent: t.ticket, defect: m[3] ?? m[4] ?? null, url: /^https?:/.test(url) ? url : null, at: w.at, title: title.length > 3 ? title : null });
      if (m[1] === 'Rework') link(m[2], t.ticket);
    }
  }
  for (const l of log) link(l.key, l.ticket);
  for (const [k, i] of Object.entries(jiraIssues)) if (i?.parent && /sub|rework|code change/i.test(i.type ?? '')) link(k, i.parent);
  // what the loop recorded about each filed issue afterwards: fixed, failed its re-test, or nothing yet
  const stagesBySub = new Map();
  for (const t of ticketFiles) for (const st of t.stages ?? []) if (st.subtask && st.outcome !== 'blocked') stagesBySub.set(st.subtask, st);
  const fixedKeys = new Set(ticketFiles.flatMap((t) => t.fixed ?? []));
  for (const r of reworks.values()) {
    const own = ticketFiles.find((t) => t.ticket === r.key);
    const verdicts = (own?.writes ?? []).map((w) => String(w.what ?? '')).filter((w) => /re-?test|fixed/i.test(w));
    const last = verdicts.at(-1) ?? '';
    const stage = stagesBySub.get(r.key);
    if (fixedKeys.has(r.key) || stage?.outcome === 'pass' || (/\bfixed\b/i.test(last) && !/not fixed/i.test(last))) r.state = 'fixed';
    else if (stage?.outcome === 'fail' || /not fixed/i.test(last)) r.state = 'not fixed';
    else r.state = 'filed';
  }
  if (current) link(current.subtask, current.ticket);
  for (const r of runs.values()) link(r.resumeTicket, r.resumeParent);
  const toParent = (k) => parentOf.get(k) ?? k;

  // titles
  const titles = new Map();
  for (const r of reworks.values()) if (r.title) titles.set(r.key, r.title);
  if (current?.summary) {
    if (current.summary.ticket) titles.set(current.ticket, current.summary.ticket);
    if (current.summary.subtask && current.subtask) titles.set(current.subtask, current.summary.subtask);
  }
  for (const r of [...runs.values()].sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''))) collectTitles(titles, r.task);
  for (const root of roots) {
    const ev = path.join(root, 'docs', 'evidence');
    for (const d of list(ev)) collectTitles(titles, readText(path.join(ev, d, 'brief.md'), 60000));
  }

  // a title from Jira, when one was fetched, wins over one guessed from run text
  for (const [k, i] of Object.entries(jiraIssues)) if (i?.summary) titles.set(k, i.summary);

  // runs -> tickets
  const runTicket = new Map();
  for (const t of ticketFiles) {
    for (const s of t.stages ?? []) if (s.runId) runTicket.set(s.runId, t.ticket);
    for (const w of t.writes ?? []) if (w.runId && !runTicket.has(w.runId)) runTicket.set(w.runId, t.ticket);
  }
  for (const m of moves) if (m.run && !runTicket.has(m.run)) runTicket.set(m.run, m.ticket);
  for (const r of runs.values()) {
    r.ticket = runTicket.get(r.id) ?? (r.keys[0] ? toParent(r.resumeParent ?? r.keys[0]) : null);
    r.subject = r.resumeTicket ?? r.keys[0] ?? null;
  }

  const items = [];
  const tickets = {};
  const ticket = (key) => (tickets[key] ??= blankTicket(key, { title: titles.get(key) ?? null, jiraStatus: jiraIssues[key]?.status ?? watch.statuses?.[key] ?? null, url: jiraBase ? jiraBase + key : null }));
  const usedRuns = new Set();
  const now = Date.now();

  // done: stages the pipeline recorded
  for (const t of ticketFiles) {
    const tk = ticket(t.ticket);
    tk.hasState = !parentOf.has(t.ticket);
    tk.fixed = t.fixed ?? [];
    (t.stages ?? []).forEach((s, i) => {
      if (s.outcome === 'blocked' && !s.runId) { tk.blocked += 1; return; }
      if (s.runId) usedRuns.add(s.runId);
      items.push({
        id: `stage:${t.ticket}:${i}`, status: 'done', lane: String(s.stage), ticket: t.ticket, subtask: s.subtask ?? null,
        outcome: s.outcome ?? 'unknown', runId: s.runId ?? null, at: s.at ?? null, env: s.env ?? null, source: 'pipeline',
      });
    });
  }
  for (const m of moves) ticket(m.ticket).signedOff = m;

  // in progress: the one claimed stage
  let currentItem = null;
  if (current?.run) {
    const subject = current.subtask ?? current.ticket;
    const since = current.claimedAt ? Date.parse(current.claimedAt) - 10 * 60e3 : 0;
    // every run about the claimed subject since the claim belongs to it; a run whose start time is not
    // written yet is placed by its last activity. None of them may also show up as ad hoc work.
    const began = (r) => Date.parse(r.startedAt ?? r.activityAt ?? 0);
    const mine = [...runs.values()]
      .filter((r) => (r.keys.includes(subject) || r.subject === subject) && began(r) >= since)
      .sort((a, b) => began(b) - began(a));
    const joined = mine[0] ?? null;
    for (const r of mine) usedRuns.add(r.id);
    if (joined) usedRuns.add(joined.id);
    currentItem = {
      id: 'current', status: 'active', lane: String(current.stage), ticket: current.ticket, subtask: current.subtask ?? null,
      outcome: null, runId: joined?.id ?? null, at: current.claimedAt ?? null, env: current.env ?? null, source: 'pipeline',
      activityAt: joined?.activityAt ?? current.claimedAt ?? null, firstTest: !!current.firstTest, platform: current.platform ?? null,
    };
    items.push(currentItem);
  }

  // runs no stage record names: ad hoc work, live if it moved in the last 20 minutes. One row per ticket (or sub-task):
  // a re-run, or a run started again after Test Lab was closed, replaces the earlier row instead of adding one, and
  // an earlier run that never ended is not counted as in progress any more.
  const adhocOf = (r) => r.subject ?? r.ticket;
  const whenOf = (r) => r.startedAt ?? r.activityAt ?? '';
  const newestAdhoc = new Map(); const adhocCount = new Map();
  for (const r of runs.values()) {
    if (usedRuns.has(r.id) || !r.ticket) continue;
    const k = adhocOf(r); adhocCount.set(k, (adhocCount.get(k) ?? 0) + 1);
    const best = newestAdhoc.get(k); if (!best || whenOf(r) > whenOf(best)) newestAdhoc.set(k, r);
  }
  for (const r of runs.values()) {
    if (usedRuns.has(r.id) || !r.ticket) continue;
    if (newestAdhoc.get(adhocOf(r)) !== r) continue;
    // a live run on the subject the loop holds right now is that claim's work, however it was started
    if (currentItem && !r.ended && (r.subject === (current.subtask ?? current.ticket))) { if (currentItem.runId == null) { currentItem.runId = r.id; currentItem.activityAt = r.activityAt ?? currentItem.activityAt; } continue; }
    const text = `${r.task} ${r.workflow ?? ''}`;
    const lane = text.match(/\bstage\s+(3-trunk|3-pr|[0124])\b/)?.[1] ?? 'adhoc';
    const live = !r.ended && r.activityAt && now - Date.parse(r.activityAt) < 20 * 60e3;
    items.push({
      id: `run:${r.id}`, status: live ? 'active' : 'done', lane, ticket: r.ticket, subtask: r.subject !== r.ticket ? r.subject : null,
      outcome: r.ended ? r.ended.toLowerCase() : (live ? null : 'unfinished'), runId: r.id, at: r.startedAt ?? r.activityAt, source: 'run',
      activityAt: r.activityAt,
      earlierRuns: (adhocCount.get(adhocOf(r)) ?? 1) - 1,
    });
  }

  // upcoming: events the consumer has not read, one per key, with the stage they would most likely get
  const lastDecision = new Map();
  for (const l of log) if (l.key) lastDecision.set(l.key, l);
  // the poll records a readiness for parents only, so those keys tell parents from subtasks
  const watchedParents = new Set(Object.keys(watch.readiness ?? {}));
  const knownParents = new Set([...ticketFiles.map((t) => t.ticket).filter((k) => !parentOf.has(k)), ...parentOf.values(), ...watchedParents]);
  const excluded = new Set(words(obj(cfg?.fence)?.exclude));
  const testEnvPass = (sub) => onTestEnv(stagesBySub.get(sub)?.env) && stagesBySub.get(sub)?.outcome === 'pass';
  const readyToSign = (parent) => {
    const subs = [...parentOf].filter(([, p]) => p === parent).map(([sub]) => sub).filter((sub) => watch.statuses?.[sub] !== undefined || stagesBySub.has(sub));
    return subs.length > 0 && subs.every(testEnvPass);
  };
  const ranStage0 = new Set(ticketFiles.filter((t) => (t.stages ?? []).some((s) => s.stage === '0' && s.outcome !== 'blocked')).map((t) => t.ticket));
  const confirmedOnTestEnv = new Set(ticketFiles.flatMap((t) => (t.stages ?? []).filter((s) => onTestEnv(s.env) && s.outcome !== 'blocked' && s.subtask).map((s) => s.subtask)));
  const pending = new Map();
  const waiting = events.slice(cursor).filter(Boolean);
  for (const e of waiting) if (e.key) pending.set(e.key, e);
  for (const e of pending.values()) {
    if (currentItem && (e.key === currentItem.subtask || (e.id && e.id === word(current?.event?.id)))) continue;
    const status = e.status ?? watch.statuses?.[e.key] ?? null;
    const isParent = knownParents.has(e.key) || status === statuses.test || status === 'Tested';
    const rework = reworks.has(e.key);
    let lane = null;
    let why = null;
    if (e.kind === 'pr') lane = rework ? '3-pr' : '1';
    else if (isParent) {
      if (status === statuses.test) { if (readyToSign(e.key)) lane = '4'; else why = `In test, but sign-off waits until every subtask has passed on ${env}`; }
      else if (!ranStage0.has(e.key) && (statuses.development.includes(status) || watch.readiness?.[e.key] === 'Ready')) lane = '0';
      else why = `nothing to do for a parent in ${status ?? 'an unknown status'}`;
    } else if (statuses.testEnv.includes(status)) {
      if (confirmedOnTestEnv.has(e.key)) why = `already confirmed on ${env}`;
      else lane = rework ? '3-trunk' : '2';
    } else if (statuses.development.includes(status)) lane = rework ? '3-pr' : '1';
    else why = status ? `no stage for a subtask in ${status}` : 'status unknown';
    const prev = lastDecision.get(e.key);
    const fenced = prev && prev.run === false && /outside the fence|not tested by this pipeline/.test(prev.reason ?? '');
    if (fenced) why = prev.reason;
    // the same status as the last time the loop looked, and it found nothing to do then
    if (lane && prev && prev.run === false && status && String(prev.reason ?? '').endsWith(` in ${status}`)) { lane = null; why = `${prev.reason} (the loop's own decision on ${String(prev.at).slice(0, 10)})`; }
    if (excluded.has(toParent(e.key))) { lane = null; why = 'excluded by the fence: tested by hand before the pipeline'; }
    const likely = !!lane && !fenced;
    const owner = likely ? word(obj(cfg?.stageOwners)?.[lane]) : null;
    items.push({
      id: `event:${e.id ?? e.key}`, status: 'upcoming', lane: likely ? lane : 'unrouted', ticket: toParent(e.key),
      subtask: toParent(e.key) !== e.key ? e.key : null, outcome: null, runId: null, at: e.at ?? null, source: 'inbox',
      likely, why, event: { kind: e.kind ?? null, status, source: e.source ?? null }, predicted: true,
      elsewhere: owner && settings.role && owner !== settings.role ? owner : null,
    });
  }

  // defects per ticket
  for (const d of defects.values()) {
    d.ticket = toParent(d.ticketKey);
    const n = d.id.match(/-(D\d+)$/)?.[1];
    const filed = [...reworks.values()].find((r) => r.parent === d.ticket && r.defect === n) ?? null;
    d.filed = filed;
    const tk = ticket(d.ticket);
    tk.defects.total += 1;
    if (d.verdict === 'bug' || d.verdict === 'real-in-source') tk.defects.bug += 1;
  }
  for (const r of reworks.values()) {
    const f = ticket(r.parent).filed;
    f.total += 1; if (r.state === 'fixed') f.fixed += 1; if (r.state === 'not fixed') f.notFixed += 1;
  }

  const laneIds = new Set(LANES.map((l) => l.id));
  for (const it of items) {
    if (!laneIds.has(it.lane)) { it.laneRaw = it.lane; it.lane = 'adhoc'; }
    const tk = ticket(it.ticket);
    if (it.subtask && !tk.subtasks.includes(it.subtask)) tk.subtasks.push(it.subtask);
    it.title = titles.get(it.subtask ?? '') ?? titles.get(it.ticket) ?? null;
    it.titleInherited = !!it.subtask && !titles.get(it.subtask) && !!it.title;
    it.ticketTitle = titles.get(it.ticket) ?? null;
    const r = it.runId ? runs.get(it.runId) : null;
    if (r) {
      it.run = { position: r.position, done: r.stages.filter((s) => s.state === 'done').length, total: r.stages.length, ended: r.ended };
      if (!it.title) it.title = r.task.slice(0, 200);
    }
  }
  for (const [sub, parent] of parentOf) if (tickets[parent] && !tickets[parent].subtasks.includes(sub)) tickets[parent].subtasks.push(sub);
  for (const tk of Object.values(tickets)) {
    tk.title ??= titles.get(tk.key) ?? null;
    if (!tk.title) {
      const latest = [...runs.values()].filter((r) => r.ticket === tk.key && r.task).sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''))[0];
      if (latest) { tk.title = latest.task.slice(0, 160); tk.titleFromRun = true; }
    }
    tk.subtaskTitles = Object.fromEntries(tk.subtasks.map((s) => [s, titles.get(s) ?? null]));
    tk.subtaskStatus = Object.fromEntries(tk.subtasks.map((s) => [s, watch.statuses?.[s] ?? null]));
  }

  const order = { active: 0, upcoming: 1, done: 2 };
  items.sort((a, b) => order[a.status] - order[b.status]
    || (a.status === 'upcoming' ? Number(b.likely) - Number(a.likely) : 0)
    || (b.at ?? '').localeCompare(a.at ?? ''));

  const activity = log.slice(-60).reverse().map((l) => ({
    at: l.at, key: l.key, ticket: l.ticket ?? null, run: !!l.run, stage: l.stage ?? null, reason: l.reason ?? null, source: l.source ?? null,
  }));

  return {
    ...base,
    items,
    tickets,
    loop: {
      current: currentItem ? { ticket: currentItem.ticket, subtask: currentItem.subtask, lane: currentItem.lane, runId: currentItem.runId, claimedAt: current.claimedAt, activityAt: currentItem.activityAt } : null,
      queued: waiting.length,
      lastPoll: watch.polledAt ?? null,
      watched: Object.keys(watch.statuses ?? {}).length,
      filed: [...reworks.values()].map((r) => ({ key: r.key, parent: r.parent, at: r.at ?? null })), // what the loop itself reported in Jira
    },
    activity,
    // files that are damaged or hold something else than they should: named on the Loop page, as the folder shows them
    unread: [...unread].map((f) => { const top = [...roots, ...holds].find((r) => f.startsWith(r + path.sep)); return top ? path.join(path.basename(top), path.relative(top, f)) : f; }).sort(),
    // kept for detail lookups, stripped before the model crosses to the window
    keys: [...new Set([...Object.keys(tickets), ...parentOf.keys(), ...reworks.keys()])],
    _internal: { runs, defects, ticketFiles, parentOf, reworks, moves, pipe, titles },
  };
}

// ---------- ticket detail ----------
const EXT_KIND = {
  mp4: 'video', webm: 'video', mov: 'video', m4v: 'video',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image',
  md: 'doc',
  json: 'text', txt: 'text', log: 'text', yml: 'text', yaml: 'text', xml: 'text', csv: 'text', ts: 'text', js: 'text', mjs: 'text', jsonl: 'text', html: 'text',
};
const kindOf = (name) => EXT_KIND[name.split('.').pop().toLowerCase()] ?? 'file';

function walk(dir, out, seen, limit, depth = 0) {
  if (depth > 9 || out.length >= limit) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (out.length >= limit) return;
    if (e.name === 'node_modules' || e.name === '.git' || e.name.endsWith('.tmp') || /^\.env($|\.)/i.test(e.name) || (!e.isDirectory() && isEnvFile(e.name))) continue; // (a folder called staging.env is a folder)
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out, seen, limit, depth + 1);
    else if (e.isFile()) {
      const s = stat(p);
      if (!s || seen.has(p)) continue;
      seen.add(p);
      out.push({ path: p, name: e.name, size: s.size, mtime: s.mtime.toISOString(), kind: kindOf(e.name) });
    }
  }
}

const SCENARIO_ID = /^((?:[A-Z]{2,}-\d+[a-z]?)|(?:REPRO-[\w-]+))\b/;

// A scenario's steps in plain language. Achilles (TB-I5) has the composing stage write them in the test's details as
// `{ type: 'step', description }` annotations, in order, and one `{ type: 'expected', description }`. A spec written
// before that has none: its `caption('Step 1: …')` and `test.step('…')` titles are read instead, marked as derived.
const LITERAL = String.raw`(['"\x60])((?:\\[\s\S]|(?!\1)[^\\])*)\1`;
function unquote(quote, body) {
  // a template literal's ${…} is code, not words: it reads as "…"
  const text = quote === '`' ? body.replace(/\$\{[^}]*\}/g, '…') : body;
  return text.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (m, e) => {
    if (/^[ux][{0-9a-fA-F]/.test(e) && e.length > 1) return String.fromCodePoint(parseInt(e.replace(/[ux{}]/g, ''), 16));
    return { n: '\n', t: '\t', r: '', '\n': '' }[e] ?? e;
  }).replace(/\s+/g, ' ').trim();
}
// where each declaration of a spec starts: tests (by title) and the describes and hooks between them
const DECL_BOUNDARY = /\btest\.(?:describe(?:\.\w+)?|beforeEach|afterEach|beforeAll|afterAll)\s*\(/g;
function scenarioText(text, start, ends) {
  const end = ends.find((e) => e > start) ?? text.length;
  const seg = text.slice(start, end);
  // the details object sits between the title and the test's function
  const fnAt = seg.search(/\basync\b|=>|\bfunction\b/);
  const head = fnAt === -1 ? seg : seg.slice(0, fnAt);
  const body = fnAt === -1 ? '' : seg.slice(fnAt);
  const steps = []; let expected = null;
  for (const o of head.matchAll(/\{([^{}]*)\}/g)) {
    const type = new RegExp(String.raw`\btype\s*:\s*${LITERAL}`).exec(o[1]);
    const desc = new RegExp(String.raw`\bdescription\s*:\s*${LITERAL}`).exec(o[1]);
    if (!type || !desc) continue;
    const t = unquote(type[1], type[2]); const d = unquote(desc[1], desc[2]);
    if (!d) continue;
    if (t === 'step') steps.push(d);
    else if (t === 'expected' && expected == null) expected = d;
  }
  if (steps.length) return { steps, expected, stepsFrom: 'spec' };
  const derived = [];
  for (const c of body.matchAll(new RegExp(String.raw`\b(?:caption|test\.step)\(\s*${LITERAL}`, 'g'))) {
    const d = unquote(c[1], c[2]).replace(/^step\s*\d+\s*[:.)\-–]\s*/i, '');
    if (d) derived.push(d);
  }
  return derived.length ? { steps: derived, expected, stepsFrom: 'derived' } : { steps: null, expected, stepsFrom: null };
}

function specScenarios(roots, keys) {
  const files = new Map();
  const nums = keys.map((k) => k.toLowerCase());
  const named = (name) => nums.some((k) => new RegExp(`${k}(?!\\d)`).test(name.toLowerCase()));
  for (const root of roots) {
    // web specs (tests/e2e) and device specs (tests/platform), flat or one folder down (tests/platform/shop-3357/…)
    for (const top of [path.join(root, 'tests', 'e2e'), path.join(root, 'tests', 'platform')]) {
      const dirs = [[top, false], ...list(top).filter((d) => d !== 'evidence' && stat(path.join(top, d))?.isDirectory()).map((d) => [path.join(top, d), named(d)])];
      for (const [dir, dirNamed] of dirs) {
        for (const f of list(dir)) {
          if (!/\.spec\.[tj]s$/.test(f)) continue;
          if (!dirNamed && !named(f)) continue;
          const p = path.join(dir, f);
          const m = stat(p)?.mtimeMs ?? 0;
          if (!files.has(f) || files.get(f).m < m) files.set(f, { p, m });
        }
      }
    }
  }
  const scenarios = new Map();
  for (const [file, { p }] of files) {
    const text = readText(p) ?? '';
    for (const row of text.matchAll(/^\s*\*?\s*\|\s*`?([A-Z]{2,}-\d+[a-z]?)`?\s*\|([^\n]*)\|\s*$/gm)) {
      const cells = row[2].split('|').map((c) => c.trim());
      const s = scenarios.get(row[1]) ?? { id: row[1], spec: file, specPath: p };
      s.oracle = cells[0] || s.oracle; s.note = cells.slice(1).join(' · ') || s.note;
      scenarios.set(row[1], s);
    }
    const decls = [...text.matchAll(/\btest(?:\.\w+)?\(\s*(['"`])((?:[A-Z]{2,}-\d+[a-z]?)\b[^\n]*?)\1\s*,/g)];
    const ends = [...decls.map((t) => t.index), ...[...text.matchAll(DECL_BOUNDARY)].map((m) => m.index)].sort((a, b) => a - b);
    for (const t of decls) {
      const id = t[2].match(SCENARIO_ID)?.[1];
      if (!id) continue;
      const s = scenarios.get(id) ?? { id, spec: file, specPath: p };
      s.title = t[2];
      Object.assign(s, scenarioText(text, t.index + t[0].length, ends));
      scenarios.set(id, s);
    }
  }
  for (const k of keys) scenarios.delete(k); // the ticket's own key in a spec's table is not a scenario
  return scenarios;
}

function ticketDetail(model, key) {
  if (!model?.roots?.length || !isKey(key)) return null; // no folder: there is nothing of this ticket on disk
  // (a folder without a loop, or a ticket the loop has no record of, can still have its evidence, specs and documents)
  const { runs, defects, ticketFiles, parentOf, reworks, moves, pipe, titles } = model._internal ?? { runs: new Map(), defects: new Map(), ticketFiles: [], parentOf: new Map(), reworks: new Map(), moves: [], pipe: null, titles: new Map() };
  const tk = model.tickets[key] ?? blankTicket(key, { title: titles.get(key) ?? null });
  const keys = [key, ...[...parentOf].filter(([, p]) => p === key).map(([s]) => s)];
  const state = ticketFiles.find((t) => t.ticket === key) ?? { stages: [], writes: [], fixed: [], answered: [] };
  const myRuns = [...runs.values()].filter((r) => r.ticket === key).sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''));
  const runIds = new Set(myRuns.map((r) => r.id));
  const keyRes = keys.map((k) => new RegExp(`${k}(?!\\d)`, 'i'));
  const matches = (name) => keyRes.some((re) => re.test(name));

  // where this ticket's files live
  const sources = [];
  for (const root of model.roots) {
    const label = path.basename(root);
    for (const sub of [['docs', 'evidence'], ['tests', 'e2e', 'evidence'], ['tests', 'platform', 'evidence']]) {
      const dir = path.join(root, ...sub);
      for (const d of list(dir)) {
        if (matches(d) || [...runIds].some((id) => d.startsWith(id))) sources.push({ dir: path.join(dir, d), group: `${label}/${sub.join('/')}/${d}` });
      }
    }
    for (const d of list(path.join(root, '.achilles', 'pipeline', 'drafts'))) {
      if (matches(d) && stat(path.join(root, '.achilles', 'pipeline', 'drafts', d))?.isDirectory()) sources.push({ dir: path.join(root, '.achilles', 'pipeline', 'drafts', d), group: `drafts/${d}` });
    }
  }
  for (const r of myRuns) sources.push({ dir: r.dir, group: `run ${r.id}`, run: r.id });

  const keySet = new Set(keys.map((k) => k.toUpperCase()));
  const keyAny = new RegExp(`${key.split('-')[0]}-\\d+`, 'g');
  const files = [];
  const seen = new Set();
  const dedupe = new Set();
  for (const src of sources) {
    const found = [];
    walk(src.dir, found, seen, 6000 - files.length);
    for (const f of found) {
      const rel = path.relative(src.dir, f.path);
      const sig = `${path.basename(src.dir)}/${rel}:${f.size}`;
      if (dedupe.has(sig)) continue; // the same committed file in another checkout
      dedupe.add(sig);
      // Inside a run folder only what sits under an evidence/ folder, and finished videos, is evidence.
      // Frames cut from videos, traces, mutation output and scratch are the run's working files.
      const segs = rel.split(/[\\/]/);
      const frames = segs.slice(0, -1).some((x) => /^frames?(\b|[-_])/i.test(x)) || /^page@[0-9a-f]+-\d+\.jpe?g$/.test(f.name);
      const inEvidence = segs.slice(0, -1).some((x) => /^(evidence|post)$/i.test(x));
      const working = frames || (!!src.run && f.kind !== 'doc' && !inEvidence && !(f.kind === 'video' && /^(videos?|harness-video)$/i.test(segs[0])));
      // Whose evidence it is: the last ticket key its path names, else the run's subject, else this ticket.
      const named = (`${src.run ? '' : path.basename(src.dir)}/${rel}`.toUpperCase().match(keyAny) ?? []);
      const mine = named.filter((k) => keySet.has(k));
      const owner = mine.length ? mine.at(-1) : named.length ? named.at(-1) : (src.run && keySet.has(runs.get(src.run)?.subject) ? runs.get(src.run).subject : key);
      // a run's own notes (briefs, reports, failure notes) belong to the docs tab, not to the evidence
      const runNote = (!!src.run && f.kind === 'doc' && !inEvidence) || f.name === 'error-context.md' || f.name === '.last-run.json';
      files.push({ ...f, rel, group: src.group, run: src.run ?? null, working, runNote, owner, foreign: !keySet.has(owner) });
    }
  }

  // scenarios: the spec's own table and titles, then every recorded result
  const scenarios = specScenarios(model.roots, keys);
  for (const f of files) {
    if (f.name !== 'result.json' || f.size > 400_000) continue;
    const j = readJson(f.path);
    if (!j || typeof j.title !== 'string' || !j.status) continue;
    const id = j.title.match(SCENARIO_ID)?.[1] ?? path.basename(path.dirname(f.path));
    const s = scenarios.get(id) ?? { id };
    s.title ??= j.title;
    // a result written before its spec could be read (or with no spec in reach) may carry the annotations
    const anns = Array.isArray(j.annotations) ? j.annotations.filter((a) => a && typeof a.description === 'string' && a.description.trim()) : [];
    if (!s.steps?.length || s.stepsFrom === 'derived') {
      const st = anns.filter((a) => a.type === 'step').map((a) => a.description.trim());
      if (st.length) { s.steps = st; s.stepsFrom = 'spec'; }
    }
    s.expected ??= anns.find((a) => a.type === 'expected')?.description.trim() ?? null;
    const dir = path.dirname(f.path);
    (s.results ??= []).push({
      status: shown(j.status), expected: word(j.expectedStatus), outcome: word(j.outcome), durationMs: Number.isFinite(j.durationMs) ? j.durationMs : null,
      at: when(j.startTime) ?? f.mtime, dir, bundle: path.basename(path.dirname(dir)), group: f.group,
      errors: (Array.isArray(j.errors) ? j.errors : []).slice(0, 4).map((e) => String(typeof e === 'string' ? e : e?.message ?? '').replace(/\u001b\[[0-9;]*m/g, '').slice(0, 1500)).filter(Boolean),
    });
    scenarios.set(id, s);
  }
  for (const s of scenarios.values()) {
    s.results?.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
    s.tags = [...new Set((s.title ?? '').match(/@[\w-]+/g) ?? [])];
    s.title = (s.title ?? '').replace(SCENARIO_ID, '').replace(/@[\w-]+/g, '').replace(/^[\s·—:-]+/, '').trim() || null;
  }

  // acceptance criteria and review notes
  let verification = null;
  for (const root of model.roots) {
    for (const k of keys) {
      const j = readJson(path.join(root, '.achilles', 'adversarial-verification', `${k}.json`));
      if (j && (!verification || (when(j.ranAt) ?? '') > (verification.ranAt ?? ''))) verification = { ...j, ranAt: when(j.ranAt), _key: k };
    }
  }
  const criteria = verification?.criteria && typeof verification.criteria === 'object'
    ? Object.entries(verification.criteria).map(([id, v]) => {
      const text = typeof v === 'string' ? v : JSON.stringify(v);
      const verdict = /^\s*pass[- ]by[- ]code/i.test(text) ? 'code only'
        : /^\s*(pass|fail|blocked|partial|not[- ]observable|n\/a|unproven|code only)\b/i.exec(text)?.[1]?.toLowerCase() ?? 'note';
      return { id, verdict, text };
    }) : [];

  // bugs
  const resolveRef = (ref, root) => {
    if (typeof ref !== 'string' || !ref.trim()) return null;
    const clean = ref.trim().split(/\s+\(/)[0];
    const tries = path.isAbsolute(clean) ? [clean] : [root, ...model.roots].map((r) => path.join(r, clean));
    const hit = tries.find((p) => stat(p)?.isFile());
    return hit ? { path: hit, name: path.basename(hit), kind: kindOf(hit), size: stat(hit).size, ref } : { path: null, name: path.basename(clean), kind: 'missing', ref };
  };
  // the build under test is the one the ticket's latest run names; a bug confirmed on
  // another build is flagged, since it may not hold for the change under review
  const current = myRuns.find((r) => r.build) ?? null;
  const bugs = [...defects.values()].filter((d) => d.ticket === key).map((d) => {
    const j = readJson(d.file) ?? {};
    const foundOn = d.build ?? (d.run ? runs.get(d.run)?.build ?? null : null);
    const build = {
      foundOn, run: d.run,
      current: current?.build ?? null, currentRun: current?.id ?? null,
      same: foundOn && current?.build ? buildId(foundOn) === buildId(current.build) : null,
    };
    const asList = (v) => (Array.isArray(v) ? v : v ? [v] : []).map(shown).filter(Boolean);
    const refs = [...asList(j.video), ...(Array.isArray(j.evidence) ? j.evidence.filter((e) => typeof e === 'string') : [])];
    return {
      id: d.id, verdict: d.verdict, severity: d.severity, severityReason: shown(obj(j.severity)?.reason), title: d.title,
      renumberedFrom: d.renumberedFrom ? d.renumberedFrom.replace(/^.*-(D\d+)$/, '$1') : null, auditLine: d.auditLine ?? null, audit: !!d.audit,
      surface: shown(j.surface), recordedAt: d.recordedAt, file: d.file,
      steps: asList(j.steps), expected: j.expected ? shown(j.expected) : null, actual: j.actual ? shown(j.actual) : null,
      question: j.question ? shown(j.question) : null,
      rootCause: (Array.isArray(j['root-cause']) ? j['root-cause'] : [j['root-cause']]).filter((r) => (typeof r === 'string' ? r : plain(r)))
        .map((r) => (typeof r === 'string' ? { explanation: r } : { layer: shown(r.layer), location: shown(r.location), explanation: shown(r.explanation) })),
      reproduction: obj(j.reproduction),
      nextAction: shown(obj(j.handover)?.['next-action']),
      evidence: refs.map((r) => resolveRef(r, d.root)).filter(Boolean),
      report: resolveRef(j.report, d.root),
      filed: d.filed,
      build,
    };
  }).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));

  // posts: what went out, and the drafts kept for it
  const drafts = [];
  for (const f of pipe ? list(path.join(pipe, 'drafts')) : []) {
    if (f.endsWith('.md') && matches(f)) drafts.push({ path: path.join(pipe, 'drafts', f), name: f, mtime: stat(path.join(pipe, 'drafts', f))?.mtime?.toISOString() ?? null });
  }
  drafts.sort((a, b) => (b.mtime ?? '').localeCompare(a.mtime ?? ''));

  if (!model.tickets[key] && !files.length && !scenarios.size && !criteria.length && !drafts.length) return null; // nothing at all
  const blocked = (state.stages ?? []).filter((s) => s.outcome === 'blocked' && !s.runId);
  return {
    key,
    ticket: tk,
    stages: (state.stages ?? []).filter((s) => !(s.outcome === 'blocked' && !s.runId)),
    blocked: { count: blocked.length, last: blocked.at(-1)?.at ?? null },
    answered: state.answered ?? [],
    writes: [...(state.writes ?? [])].reverse(),
    drafts,
    moves: moves.filter((m) => m.ticket === key),
    reworks: [...reworks.values()].filter((r) => r.parent === key).sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true })),
    runs: myRuns.map(({ dir, root, keys: _k, ...r }) => ({ ...r, dir })),
    scenarios: [...scenarios.values()].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })),
    criteria,
    verification: verification ? {
      key: verification._key, ranAt: verification.ranAt ?? null,
      coverageGaps: Array.isArray(verification.coverageGaps) ? verification.coverageGaps.map(shown).filter(Boolean) : [],
      negativeControl: verification.negativeControl ?? null,
    } : null,
    files,
    bugs,
    truncated: files.length >= 6000,
  };
}

// what the window gets when the files could not be read at all: it opens, and Projects works without them
const emptyModel = (error) => ({ lanes: LANES, testEnv: 'test env', roots: [], pipeline: false, workspace: null, jiraSite: null, settings: { configPath: configPath() }, generatedAt: new Date().toISOString(), error, items: [], tickets: {}, loop: {}, activity: [], unread: [] });
const publicModel = (model) => { const { _internal, ...rest } = model; return rest; };

module.exports = { emptyModel, readDefects, lanesFor, statusesOf, readRuns, specScenarios, scenarioText, buildId, loadSettings, discoverRoots, buildModel, ticketDetail, publicModel, kindOf, LANES };

if (require.main === module) {
  const model = buildModel();
  const arg = process.argv[2];
  if (arg && arg !== '--summary') {
    const d = ticketDetail(model, arg);
    console.log(JSON.stringify(d && { ...d, files: `${d.files.length} files`, fileKinds: d.files.reduce((a, f) => ({ ...a, [f.kind]: (a[f.kind] ?? 0) + 1 }), {}) }, null, 1));
  } else {
    const count = (f) => model.items.reduce((a, i) => { const k = f(i); a[k] = (a[k] ?? 0) + 1; return a; }, {});
    console.log(JSON.stringify({ error: model.error, roots: model.roots, loop: model.loop, byStatus: count((i) => i.status), byLane: count((i) => i.lane), tickets: Object.keys(model.tickets).length, first: model.items.slice(0, 4) }, null, 1));
  }
}
