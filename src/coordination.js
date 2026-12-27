const legacy = require('./legacy');
// Who is doing what right now: for every ticket in flight, the workflow plan its orchestrator wrote,
// the step it is on, and the experts it has dispatched. Read from disk only; nothing here asks a model.
//   plan and next      <root>/.achilles/runs/<run>/resume.json   (the orchestrator writes it; free text)
//   experts            <root>/.achilles/runs/<run>/progress.json (the Achilles hook writes it)
//   expert type, task  ~/.claude/projects/<slug>/<session>/subagents/agent-<id>.meta.json (optional)
//   coordinator        ~/.claude/jobs/<id>/state.json            (optional)
// One run's files can sit in different checkouts, so every root is read and merged by run id.
const fs = require('node:fs');
const os = require('node:os');
const { claudeDir, projectDir } = require('./claude-home'); const { readJsonFile } = require('./text-file');
const path = require('node:path');
const { objs, word, when, obj } = require('./shape');

// The verify-change workflow, in order (achilles-orchestrator/workflows/verify-change.md).
const VERIFY_CHANGE = [
  ['1', 'Intake', 'orchestrator'], ['2', 'PR review state', 'orchestrator'], ['3', 'Worktree', 'orchestrator'],
  ['4', 'Diff review', 'inspector'], ['4b', 'Premise and depth', 'orchestrator'], ['5', 'Environment', 'orchestrator'],
  ['5b', 'Reuse first', 'orchestrator'], ['6', 'Build understanding by interacting', 'inspector'],
  ['7a', 'Defect confirmation', 'reproducer'], ['7', 'Durable tests and sentinels', 'author'], ['8', 'Negative control', 'author'],
  ['8b', 'Adversarial review', 'reviewer'], ['8c', 'Score', 'reviewer'], ['8d', 'Commit or discard', 'orchestrator'],
  ['8e', 'Verify note', 'doc-writer'], ['9', 'Report', 'orchestrator'],
].map(([id, name, by]) => ({ id, name, by }));
const STEP = new Map(VERIFY_CHANGE.map((s) => [s.id, s]));

const json = (p) => { try { return readJsonFile(p); } catch { return null; } };
const mtime = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };

// A stage is tied to a workflow step only when its name starts with step ids ("7a defect confirmation",
// "8b/8c adversarial review", "1 intake + 4 diff review"). Anything else keeps its own name: no guessing.
function stepIds(name) {
  const ids = [];
  const lead = String(name ?? '').match(/^\s*(\d+[a-e]?(?:\s*\/\s*\d+[a-e]?)*)\b/);
  if (!lead) return ids;
  for (const id of lead[1].split('/')) if (STEP.has(id.trim())) ids.push(id.trim());
  for (const m of String(name).matchAll(/\+\s*(\d+[a-e]?)\b/g)) if (STEP.has(m[1]) && !ids.includes(m[1])) ids.push(m[1]);
  return ids;
}

const NEAR = [
  [/hand-?back|verdict|report\b|comment|filing/i, '9'], [/verify note|doc-?line/i, '8e'], [/commit|discard/i, '8d'], [/\bscore|rigour/i, '8c'],
  [/adversarial|probe|independent confirmation|review-?fix|\breview\b(?!.*diff)/i, '8b'], [/negative control|flag-?off|mutation/i, '8'],
  [/defect confirm|repro/i, '7a'], [/durable|gap-?tests?|re-?test|tests?\b.*evidence|sentinel|author\)/i, '7'],
  [/understand|explor|live api|interact/i, '6'], [/reuse/i, '5b'], [/environment|sandbox up|deploy/i, '5'], [/premise|depth/i, '4b'],
  [/diff/i, '4'], [/worktree/i, '3'], [/pr review/i, '2'], [/intake|brief/i, '1'],
];
function nearestSteps(name) {
  const lead = [];
  if (/\bintake\b/i.test(name)) lead.push('1');
  if (/\bdiff\b/i.test(name)) lead.push('4');
  if (lead.length) return lead;
  for (const [re, id] of NEAR) if (re.test(name)) return [id];
  return [];
}

// Statuses are free text ("done", "dispatched", "in_progress", "done: DONE_WITH_CONCERNS, reports/…").
function stageState(status) {
  const s = String(status ?? '').trim().toLowerCase();
  if (!s || /^(pending|todo|queued|not[ _-]?started|planned|open|waiting)\b/.test(s)) return 'pending';
  if (/^(done|completed?|finished|pass(ed)?|ok|greenlit|green)\b/.test(s)) return /concern/.test(s) ? 'concerns' : 'done';
  if (/^(skipped|n\/a|not needed|dropped|discarded)\b/.test(s)) return 'skipped';
  if (/^(blocked|failed|needs[ _-]context|stopped)\b/.test(s)) return 'blocked';
  if (/^(in[ _-]?progress|active|running|dispatched|started|ongoing|current|re-?dispatched)\b/.test(s)) return 'active';
  return 'unknown';
}

const expertRole = (t) => String(t ?? '').replace(/^achilles:achilles-/, '').replace(/^achilles[:-]/, '');

// A session Test Lab started for a ticket is never the coordinator: not found as one, not offered, not kept as one
let ofTicket = () => false;
function ticketSessions(fn) { ofTicket = fn; }
function sessions(home = jobsHome ?? os.homedir()) {
  const dir = path.join(claudeDir(home), 'jobs');
  const out = [];
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return out; }
  for (const n of names) {
    const s = json(path.join(dir, n, 'state.json'));
    if (typeof s?.sessionId !== 'string' || !s.sessionId || typeof s.cwd !== 'string' || !s.cwd || ofTicket({ job: n, sessionId: s.sessionId })) continue;
    out.push({
      job: n, name: word(s.name), sessionId: s.sessionId, cwd: s.cwd, state: word(s.state), detail: word(s.detail),
      updatedAt: when(s.updatedAt), needs: typeof s.needs === 'string' ? s.needs : null, tempo: s.tempo ?? null,
      watching: objs(s.fan).some((f) => legacy.scriptPattern.test(f.label ?? '')),
      subagents: path.join(projectDir(s.cwd, home), s.sessionId, 'subagents'),
    });
  }
  return out;
}

// The coordinator is the session that runs the pipeline watcher over this workspace, or, failing that, the one
// whose subagents include the orchestrator of a run in flight.
function findCoordinator(workspace, runIds, home) {
  if (!workspace) return null;
  const near = sessions(home).filter((s) => workspace === s.cwd || workspace.startsWith(s.cwd + path.sep));
  const alive = (s) => !/^(done|stopped|failed)$/.test(s.state ?? '');
  const ownsRun = (s) => {
    let files = [];
    try { files = fs.readdirSync(s.subagents).filter((f) => f.endsWith('.meta.json')); } catch { return false; }
    const recent = files.map((f) => [f, mtime(path.join(s.subagents, f))]).sort((a, b) => b[1] - a[1]).slice(0, 60);
    return recent.some(([f]) => runIds.some((id) => (word(json(path.join(s.subagents, f))?.description) ?? '').includes(id)));
  };
  return near.find((s) => s.watching && alive(s)) ?? near.filter(alive).find(ownsRun) ?? near.find((s) => s.watching) ?? null;
}

function readRun(roots, id) {
  const dirs = roots.map((r) => path.join(r, '.achilles', 'runs', id)).filter((d) => fs.existsSync(d));
  const newest = (name) => dirs.map((d) => path.join(d, name)).filter((p) => fs.existsSync(p)).sort((a, b) => mtime(b) - mtime(a))[0] ?? null;
  const progressPath = newest('progress.json');
  const resumePath = newest('resume.json');
  return { dirs, progress: progressPath ? json(progressPath) : null, resume: resumePath ? json(resumePath) : null, resumePath, at: Math.max(mtime(progressPath ?? ''), mtime(resumePath ?? '')) };
}

function describeRun(roots, id, coordinator) {
  const { dirs, progress, resume, at } = readRun(roots, id);
  if (!dirs.length) return null;
  const rawPlan = Array.isArray(resume?.plan) ? resume.plan : Array.isArray(progress?.stages) ? progress.stages : [];
  const plan = objs(rawPlan.map((p) => (typeof p === 'string' ? { stage: p } : p))).map((p) => { // (a plan may also be a list of names)
    const name = String(p.stage ?? p.name ?? p.step ?? '').trim();
    const ids = stepIds(name);
    const steps = ids.map((i) => ({ id: i, name: STEP.get(i).name }));
    // No step id in the name: offer the closest step by its wording, marked as a reading, not a record.
    if (!steps.length) for (const near of nearestSteps(name)) steps.push({ id: near, name: STEP.get(near).name, inferred: true });
    return { name, status: p.status == null ? null : String(p.status).slice(0, 300), state: stageState(p.status), steps };
  });
  const meta = (agentId) => (coordinator && agentId ? json(path.join(coordinator.subagents, `agent-${agentId}.meta.json`)) : null);
  const briefOf = (rel) => {
    if (!word(rel)) return null;
    for (const root of roots) { const p = path.isAbsolute(rel) ? rel : path.join(root, rel); if (fs.existsSync(p)) return p; }
    return null;
  };
  const experts = objs(progress?.experts).map((e) => {
    const m = meta(e.agentId);
    return { agentId: /^[a-f0-9]{6,40}$/.test(e.agentId ?? '') ? e.agentId : null, role: word(e.role) ?? expertRole(m?.agentType), type: word(m?.agentType) ?? (word(e.role) ? `achilles:achilles-${e.role}` : null), task: word(m?.description) ?? word(e.slug), since: when(e.since), brief: briefOf(e.brief), slug: word(e.slug) };
  });
  // The stage in hand: one marked active, else the first not finished. Its workflow step is named only when the stage says so.
  const open = plan.filter((p) => p.state === 'active');
  const current = open.at(-1) ?? plan.find((p) => p.state === 'pending' || p.state === 'unknown') ?? null;
  const workflow = resume?.workflow ?? (plan.some((p) => p.steps.length) ? 'verify-change' : null);
  return {
    run: id, task: progress?.task ?? resume?.task ?? null, workflow, ended: progress?.ended ?? null,
    startedAt: progress?.startedAt ?? null, updatedAt: at ? new Date(at).toISOString() : progress?.updatedAt ?? null,
    plan, current, next: resume?.next == null ? null : String(typeof resume.next === 'string' ? resume.next : JSON.stringify(resume.next)).slice(0, 400),
    experts, finished: objs(progress?.finished).slice(-8).map((f) => ({ role: f.role, slug: f.slug ?? null, status: f.status ?? null, at: f.at ?? null })),
    dispatched: progress?.dispatched ?? {},
    counts: { done: plan.filter((p) => ['done', 'concerns', 'skipped'].includes(p.state)).length, total: plan.length },
  };
}

let forcedJob = null; // tests point the app at a throwaway session instead of the real loop
function forceCoordinator(job) { forcedJob = job || null; }
let jobsHome = null; // and read sessions from a throwaway folder, so the real ~/.claude/jobs is never seen
function sessionsHome(dir) { jobsHome = dir || null; }

// Which session was the loop last time. A stopped session no longer runs the watcher, so without this note a
// stopped loop would look like no loop at all, and a new one would be started beside it.
let memoryFile = null;
let remembered;
function rememberIn(file) { memoryFile = file; remembered = undefined; }
function lastCoordinator(workspace, home) {
  if (memoryFile && remembered === undefined) remembered = json(memoryFile)?.job ?? null;
  // the remembered session wherever it runs: the workspace follows the active project, and a coordinator started
  // for one project is still the coordinator after the person switches to another
  const all = sessions(home);
  const noted = remembered && all.find((x) => x.job === remembered);
  if (noted) return noted;
  if (!workspace) return null;
  const near = all.filter((x) => workspace === x.cwd || workspace.startsWith(x.cwd + path.sep));
  // no note yet (first launch): a session named like the loop, most recently active first
  return near.filter((x) => /\bqa\b.*\b(loop|pipeline)\b/i.test(x.name ?? '')).sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))[0] ?? null;
}
// The note keeps whatever else is in the file; only the session it names changes. `owned` is set only when Test Lab
// started that session itself: a session found by its name or folder (the person's own loop) is shown, never owned.
function remember(c, { owned = false } = {}) {
  // the same session again changes nothing, except Test Lab marking as its own one that was first seen by its name
  // (found while its start was still returning)
  if (!memoryFile || !c?.job || (remembered === c.job && !(owned && !ownedJob(c.job)))) return;
  remembered = c.job;
  try { fs.readFileSync(memoryFile); } catch (err) { if (err.code !== 'ENOENT') return; } // (there, and not readable now: not written over)
  try { fs.writeFileSync(memoryFile, JSON.stringify({ ...(json(memoryFile) ?? {}), job: c.job, name: c.name ?? null, owned: !!owned, at: new Date().toISOString() })); } catch { /* next time */ }
}

// Test Lab acts on its own (continues, restarts with its prompt) only a session it started: never the person's own loop
function ownedJob(job) { const m = memoryFile ? json(memoryFile) : null; return !!m && m.job === job && m.owned === true; }
function coordination(model, { home = jobsHome ?? os.homedir() } = {}) {
  const active = (model.items ?? []).filter((i) => i.status === 'active');
  const runIds = active.map((i) => i.runId).filter(Boolean);
  let c = null;
  try {
    // the remembered coordinator first, wherever it is: another session that happens to own a run is not taken for it
    if (!forcedJob && memoryFile && remembered === undefined) remembered = json(memoryFile)?.job ?? null;
    const known = !forcedJob && remembered ? sessions(home).find((x) => x.job === remembered) ?? null : null;
    c = forcedJob ? sessions(home).find((x) => x.job === forcedJob) ?? null : known ?? findCoordinator(model.workspace, runIds, home);
    if (c && !forcedJob) remember(c); else if (!c && !forcedJob) { c = lastCoordinator(model.workspace, home); if (c) remember(c); }
  } catch { c = null; }
  const tickets = active.map((i) => ({
    item: i.id, ticket: i.ticket, subtask: i.subtask ?? null, lane: i.lane, title: i.title ?? null, claimedAt: i.at ?? null, activityAt: i.activityAt ?? null,
    run: i.runId ? describeRun(model.roots, i.runId, c) : null,
  }));
  return {
    coordinator: c ? { owned: !!forcedJob || ownedJob(c.job), name: c.name, job: c.job, state: c.state, detail: c.detail, updatedAt: c.updatedAt, needs: c.needs, tempo: c.tempo, sessionId: c.sessionId, cwd: c.cwd, watching: c.watching } : null,
    tickets, workflowSteps: VERIFY_CHANGE,
  };
}

module.exports = { sessions, sessionsHome, ticketSessions, forceCoordinator, rememberIn, remember, coordination, describeRun, stepIds, stageState, VERIFY_CHANGE };
