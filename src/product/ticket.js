// Everything Test Lab knows about one ticket, for the ticket assistant: the Jira ticket, each project's run state for
// it, what the testing agent said in its runs, and the Achilles run folders that name the ticket (the plan, rulings,
// experts' reports and evidence list). Read-only; secrets of the owning project are masked; sizes are capped so the
// whole context stays a readable prompt.
const fs = require('node:fs');
const path = require('node:path');
const { permissionText, ACTIONS } = require('./projects');

const clip = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n)}… [${t.length - n} more characters not shown]` : t; };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const readText = (f, n) => { try { return clip(fs.readFileSync(f, 'utf8'), n); } catch { return null; } };
const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
const KEY = /^[A-Z][A-Z0-9]+-\d+$/;
const maskDeep = (mask, v) => (typeof v === 'string' ? mask(v) : Array.isArray(v) ? v.map((x) => maskDeep(mask, x)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, maskDeep(mask, x)])) : v);
const withTimeout = (p, ms) => Promise.race([p, new Promise((_r, rej) => setTimeout(() => rej(new Error('Jira did not answer in time')), ms))]);

// The projects that have this ticket, the one running it first.
function owners({ projects, pipeline }, key) {
  const out = [];
  for (const p of projects.all().projects ?? []) {
    const st = pipeline.status(p.id);
    const t = st.tickets.find((x) => x.key === key);
    if (!t) continue;
    out.push({ project: p, t, active: st.active?.key === key ? st.active : null, busy: !!st.active });
  }
  return out.sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0));
}

// Achilles run folders (<repo>/.achilles/runs/<run>/resume.json) whose ticket is this one, newest first.
function achillesRuns(repo, key, max = 3) {
  const base = path.join(repo, '.achilles', 'runs');
  let names = [];
  try { names = fs.readdirSync(base); } catch { return []; }
  const found = [];
  for (const n of names) {
    const dir = path.join(base, n);
    const resume = readJson(path.join(dir, 'resume.json'));
    if (!resume) continue;
    const named = [resume.ticket, resume.subtask, ...(Array.isArray(resume.tickets) ? resume.tickets : [])].map((x) => String(x ?? ''));
    if (!named.includes(key)) continue;
    found.push({ dir, name: n, resume, at: Math.max(mtime(path.join(dir, 'resume.json')), mtime(path.join(dir, 'progress.json'))) });
  }
  return found.sort((a, b) => b.at - a.at).slice(0, max).map(({ dir, name, resume, at }) => {
    const list = (sub) => { try { return fs.readdirSync(path.join(dir, sub)).filter((f) => !f.startsWith('.')); } catch { return []; } };
    const reports = list('reports').filter((f) => /\.(md|txt|json)$/i.test(f))
      .map((f) => ({ name: f, at: mtime(path.join(dir, 'reports', f)), text: readText(path.join(dir, 'reports', f), 6000) }))
      .sort((a, b) => a.at - b.at).map(({ name: n2, text }) => ({ name: n2, text }));
    const handback = ['handback.md', 'hand-back.md', 'handback.json', 'summary.md'].map((f) => readText(path.join(dir, f), 8000)).find(Boolean) ?? null;
    let evidence = [];
    try { evidence = fs.readdirSync(path.join(dir, 'evidence'), { recursive: true }).map(String).filter((f) => /\.[a-z0-9]+$/i.test(f)).slice(0, 60); } catch { evidence = []; }
    const progress = readJson(path.join(dir, 'progress.json'));
    return {
      run: name, folder: dir, updatedAt: new Date(at).toISOString(), workflow: resume.workflow ?? null,
      resume: clip(JSON.stringify(resume), 12000),
      progress: progress ? clip(JSON.stringify(progress), 4000) : null,
      handback, reports, briefs: list('briefs'), evidence,
    };
  });
}

// What the testing agent said and did in a run, as short lines, newest last.
const SAYS = { say: 'agent', note: 'hand-back', error: 'error' };
function transcript(events, cap = 40000) {
  const lines = [];
  for (const e of events ?? []) {
    if (SAYS[e.kind] && e.text) lines.push(`${SAYS[e.kind]}${e.agent ? ` (${e.agent})` : ''}: ${clip(e.text, 3000)}`);
    else if (e.kind === 'you' && !e.system && e.text) lines.push(`owner: ${clip(e.text, 2000)}`);
    else if (e.kind === 'task' && e.state !== 'progress') lines.push(`expert ${e.agent ?? ''} ${e.state ?? ''}: ${clip(e.text ?? '', 600)}`);
    else if (e.kind === 'tool' && e.tool === 'mcp__achilles__delegate_qa') lines.push(`delegated to Achilles: ${clip(e.text ?? '', 1500)}`);
    else if (e.kind === 'question') lines.push(`asked the owner: ${(e.questions ?? []).map((q) => q.question).join(' / ')}`);
  }
  const out = []; let size = 0;
  for (let i = lines.length - 1; i >= 0 && size < cap; i -= 1) { out.unshift(lines[i]); size += lines[i].length; }
  return { lines: out, earlierNotShown: lines.length - out.length };
}

function draftOf(d, waits = false) {
  if (!d) return null;
  const gone = waits ? [...(d.filed ?? []).map((x) => `filed ${x.key ?? ''} "${x.summary}"${x.auto ? ` (${x.auto})` : ''}`), ...(d.done ?? []).map((w) => `${w.kind}${w.to ? ` to ${w.to}` : w.name ? ` ${w.name}` : ''}${w.auto ? ` (${w.auto})` : ''}`)] : [];
  return { ...(gone.length ? { alreadySent: gone } : {}), verdict: d.verdict, summary: d.summary, stage: d.stageName, comment: d.text ? clip(d.text, 8000) : null, bugs: d.bugs ?? [], defectsToFile: (d.defects ?? []).map((x) => x.summary), move: d.move ?? null, attachments: (d.attachments ?? []).map((a) => a.name), warnings: d.warnings ?? [] };
}

/**
 * Builds the context. `board` is the board's own reading of the ticket (from the run folders it watches), or null.
 * `coordinator` is the legacy coordinator's view of the ticket, or null. Returns { context, reach } where reach says
 * how the person can talk to the agents that tested it.
 */
async function ticketContext({ key, projects, pipeline, jiraFor, board = null, coordinator = null, workspace = null }) {
  if (!KEY.test(String(key))) return { context: null, reach: null };
  const own = owners({ projects, pipeline }, key);
  const ctx = { ticket: key, readAt: new Date().toISOString(), sources: [] };

  // Jira: through the first owning project's connection
  for (const o of own) {
    try {
      const jira = jiraFor(o.project);
      const [issue, comments] = await Promise.all([withTimeout(jira.issue(key), 8000), jira.comments ? withTimeout(jira.comments(key), 8000).catch(() => null) : null]);
      ctx.jira = { summary: issue.summary, status: issue.status, type: issue.type, assignee: issue.assignee, labels: issue.labels, description: issue.description, comments: comments ?? 'not read' };
      ctx.sources.push('jira');
    } catch (err) { ctx.jira = { error: `Jira was not read: ${err.message}` }; }
    break;
  }

  ctx.projects = own.map(({ project, t, active, busy }) => {
    const mask = pipeline.maskFor(project.id);
    const last = t.runs?.at(-1);
    const runs = (t.runs ?? []).map((r) => ({ id: r.id, stage: r.stage, startedAt: r.startedAt, endedAt: r.endedAt ?? null, verdict: r.verdict ?? null, cost: r.cost ?? null, continuedFrom: r.resumedFrom ?? null, hasSession: !!r.sessionId }));
    const lastTranscript = last ? transcript(pipeline.events(project.id, last.id)) : null;
    const earlier = (t.runs ?? []).length > 1 ? transcript(pipeline.events(project.id, t.runs.at(-2).id), 8000) : null;
    const out = {
      project: project.name, repo: project.repo,
      state: t.state, stage: t.stageName, error: t.error ?? null, jiraStatus: t.status,
      running: !!active, waitingFor: (active?.requests ?? []).map((q) => (q.kind === 'permission' ? `permission: ${q.text}` : (q.questions ?? []).map((x) => x.question).join(' / '))),
      draft: t.state === 'posted' ? draftOf(t.draft) : draftOf(t.draft, true), posted: t.posted ? { at: t.posted.at, auto: !!t.posted.auto, movedTo: t.posted.movedTo ?? null, writes: (t.posted.writes ?? []).map((w) => `${w.ok ? 'sent' : 'failed'} ${w.kind}${w.key ? ` ${w.key}` : ''}${w.title ? ` "${w.title}"` : ''}${w.error ? `: ${w.error}` : ''}${w.auto ? ` (${w.auto})` : ''}`) } : null,
      permissions: permissionText(project), // as they are now: what Test Lab may do without the owner's approval
      earlierStages: t.history ?? [], runs,
      lastRun: lastTranscript ? { id: last.id, said: lastTranscript.lines, earlierLinesNotShown: lastTranscript.earlierNotShown } : null,
      runBefore: earlier ? { id: t.runs.at(-2).id, said: earlier.lines } : null,
      achilles: project.repo ? achillesRuns(project.repo, key) : [],
    };
    ctx.sources.push(`${project.name} runs`);
    if (out.achilles.length) ctx.sources.push(`${out.achilles.length} Achilles run folder${out.achilles.length > 1 ? 's' : ''}`);
    return maskDeep(mask, out);
  });

  // the board's reading, and Achilles folders in the loop's workspace when no project covers that repository
  if (board) { ctx.board = board; ctx.sources.push('board'); }
  if (coordinator) { ctx.coordinator = coordinator; ctx.sources.push('coordinator'); }
  const real = (d) => { try { return fs.realpathSync(d); } catch { return path.resolve(d); } };
  const repos = new Set(own.map((o) => o.project.repo).filter(Boolean).map(real));
  if (workspace && !repos.has(real(workspace))) { const extra = achillesRuns(workspace, key); if (extra.length) { ctx.workspaceAchilles = extra; ctx.sources.push(`${extra.length} Achilles run folder${extra.length > 1 ? 's' : ''} in the loop's checkout`); } }

  // keep the whole context to a prompt-sized block: drop the oldest reports first
  const cap = 200_000;
  const trim = () => {
    for (const p of [...(ctx.projects ?? []), { achilles: ctx.workspaceAchilles ?? [] }]) for (const a of p.achilles ?? []) if (a.reports.length > 2) { a.reports.shift(); a.reportsDropped = (a.reportsDropped ?? 0) + 1; return true; }
    return false;
  };
  while (JSON.stringify(ctx).length > cap && trim()) { /* trimmed one report */ }

  if (own[0]) { const mask = pipeline.maskFor(own[0].project.id); for (const k of ['jira', 'board', 'coordinator', 'workspaceAchilles']) if (ctx[k]) ctx[k] = maskDeep(mask, ctx[k]); }
  const o = own[0];
  const resumable = o && !o.busy && !['running', 'needs-you', 'posting'].includes(o.t.state) && (o.t.runs ?? []).some((r) => r.sessionId);
  const reach = o ? { pid: o.project.id, project: o.project.name, summary: o.t.summary ?? null, running: !!o.active, resumable: !!resumable, state: o.t.state, busyWith: o.busy && !o.active ? 'another ticket' : null, hasDraft: o.t.state === 'awaiting-approval', practices: { defects: { mode: o.project.practices?.defects?.mode ?? null } }, may: Object.fromEntries(ACTIONS.map((a) => [a, o.project.workflow?.permissions?.[a] === true])) } : { pid: null, coordinator: !!coordinator?.running };
  return { context: ctx, reach };
}

module.exports = { ticketContext, achillesRuns, transcript, owners };
