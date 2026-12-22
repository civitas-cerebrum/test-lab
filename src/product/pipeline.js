// The loop the product owns. It polls Jira for every stage the team set up (the main test stage and any others: test
// planning, pre-merge, confirming fixes, sign-off), runs one ticket at a time through the engine, and holds what the
// run wants to send behind one approval: the comment, the defects filed the team's way, the attachments, the status
// move and a pull-request comment are fingerprinted together, so what is posted is exactly what the person saw. Only
// this file writes to Jira or GitHub, and it checks every write against what the team said it may do.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { NEED_DELAY_MS } = require('../notify');
const { tokenName, allStages, stageJql } = require('./projects');
const { plainSteps } = require('../../renderer/activity.js');
const { buildOf } = require('../../renderer/build-text.js');

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 16);
const now = () => new Date().toISOString();
const clip = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n)}…` : t; };
const VERDICTS = ['pass', 'fail', 'blocked'];
const IN_HAND = ['running', 'needs-you', 'posting', 'awaiting-approval'];

// What each kind of stage asks of the run.
const PURPOSE_BRIEF = {
  prepare: 'This stage prepares testing before the work is ready: read the ticket and write the test plan (what to check, the test data it needs, the risks) and the open questions a tester would ask the product owner. Do not test the application yet. Verdict: "pass" when the ticket can be tested as written, "blocked" when it is missing what a tester needs (put the questions in the comment).',
  'pre-merge': 'This stage tests the change before it is merged, on its own branch or preview, so problems are found while the pull request is open. Test what the ticket asks against that change, not against the shared environment.',
  test: 'Verify the ticket against its description and acceptance criteria on the test environment.',
  confirm: 'This stage confirms fixes: re-test each defect reported earlier on this ticket (listed under "Earlier stages") on the environment named here, and check the area around each fix for regressions. Verdict "pass" only when every one is fixed.',
  signoff: 'This stage signs the ticket off: confirm the acceptance criteria hold end to end on the environment named here, that every defect reported earlier (listed under "Earlier stages") is fixed, and that no question to the product owner is still open. Verdict "pass" only when all of that holds.',
  custom: 'Do what the team describes for this stage below.',
};

function practicesBrief(project) {
  const pr = project.practices; const out = [];
  const td = pr.testData;
  out.push({ existing: 'Test data: use the data and accounts that already exist on the environment. Do not create records others depend on, and do not delete anything.',
    'create-cleanup': `Test data: create the records each test needs${td.prefix ? `, with names starting "${td.prefix}"` : ''}, and remove them when the test ends.`,
    'create-keep': `Test data: create the records each test needs${td.prefix ? `, with names starting "${td.prefix}"` : ''} so they can be told apart, and leave them in place.`,
    seed: `Test data: set it up with the team's seed command${td.seed ? ` (${td.seed})` : ''} before testing, rather than creating it by hand.` }[td.mode]);
  if (td.notes) out.push(`About test data, the team says: ${td.notes}`);
  const cr = pr.credentials;
  if (cr.source === 'repo-env') out.push(`Credentials: the test accounts and settings for each environment are in the repository's env files (named per environment below). Load them from there; never print, log or copy their values.`);
  if (cr.source === 'other') out.push(`Credentials: ${cr.note || 'ask the person where the test accounts are kept'}. Never print, log or copy their values.`);
  const d = pr.defects;
  out.push(d.mode === 'comment' ? 'Defects: the team reports them in the ticket comment. Describe each one in the comment and also list it under "bugs".'
    : `Defects: the team files each one as ${d.mode === 'subtask' ? `a "${d.issueType}" sub-task of the ticket` : `its own "${d.issueType}" issue, linked to the ticket`}. Test Lab files them after the person approves; you list each under "bugs" with a title a developer understands at a glance and a body in the team's format. The comment names them briefly and does not repeat their steps.`);
  if (d.template) out.push(`A defect body follows this format:\n${d.template}`);
  const c = pr.comments;
  if (c.maxWords) out.push(`The comment is at most ${c.maxWords} words: the verdict, what failed, and what is asked. Detail belongs in defects and attachments.`);
  if (c.style) out.push(`How the team writes comments: ${c.style}`);
  out.push('Do not sign the comment or mention tools or AI; do not put local file paths in it (nobody else can open them). Attach evidence instead.');
  return out.map((l) => `- ${l}`).join('\n');
}

function runPrompt({ project, issue, outFile, stage = allStages(project)[0], history = [], prs = [] }) {
  const pr = project.practices;
  const envList = stage.environment ? project.environments.filter((e) => e.name === stage.environment) : project.environments;
  const envs = (envList.length ? envList : project.environments).map((e) => `- ${e.name}: ${e.url}${e.envFile ? ` (settings and accounts in ${e.envFile} in the repository)` : ''}`).join('\n') || '- none given: ask which environment to use';
  const accts = project.accounts.map((a) => `- ${a.label}: username ${a.username}, password in the environment variable ${a.env}_PASSWORD`).join('\n') || (pr.credentials.source === 'keychain' ? '- none given' : '- see Credentials below');
  const props = (project.properties ?? []).map((x) => `- ${x.name}${x.description ? `: ${x.description}` : ''}${x.secret ? ' (secret: read it from the environment, never print, log or write its value)' : ''}`).join('\n');
  const earlier = history.map((h) => `- ${h.name}: ${h.verdict ?? 'no verdict'}${h.summary ? `: ${h.summary}` : ''}${h.bugs?.length ? `\n  defects reported: ${h.bugs.map((b) => `${b.key ? `${b.key} ` : ''}${b.title}`).join('; ')}` : ''}`).join('\n');
  const pm = pr.preMerge;
  const preMerge = stage.purpose !== 'pre-merge' ? '' : `\nThe change:\n${prs.length ? prs.map((x) => `- ${x.url}${x.branch ? ` (branch ${x.branch})` : ''}${x.status ? `, ${x.status}` : ''}`).join('\n') : '- Jira shows no pull request for this ticket; find the branch from the ticket or ask.'}\n${
    pm.where === 'preview' ? `Test it on its preview environment: ${pm.previewUrl} (put the pull request's number in place of {number} and its branch in place of {branch}).`
      : pm.where === 'local' ? `Run it on this computer from the code repositories ${pm.codeRepos.join(', ') || '(none given: ask)'}${pm.start ? ` with: ${pm.start}` : ''}. Check the branch out in a new git worktree under ${path.dirname(outFile)}; never switch, reset or change the person's own checkouts.`
        : 'Ask the person where this change can be tested before it merges.'}\n`;
  return `Verify Jira ticket ${issue.key} for the project "${project.name}". Stage: ${stage.name}.

${PURPOSE_BRIEF[stage.purpose] ?? PURPOSE_BRIEF.custom}${stage.instructions ? `\nThe team's instructions for this stage: ${stage.instructions}` : ''}

Ticket ${issue.key} (${issue.type ?? 'issue'}, status ${issue.status ?? 'unknown'}): ${issue.summary}

Description:
${issue.description || '(the ticket has no description)'}
${earlier ? `\nEarlier stages on this ticket:\n${earlier}\n` : ''}${preMerge}
Test environments:
${envs}

Test accounts:
${accts}
${props ? `\nIntegration settings, set as environment variables for this run and for anything it starts (tests, scripts, tools). Use them for the platforms they name; pass them on to the orchestrator in the context of delegate_qa by name only:\n${props}\n` : ''}
How this team works:
${practicesBrief(project)}
${project.notes ? `\nWhat the team said about how they work:\n${project.notes}\n` : ''}
Do this:
1. Call the delegate_qa tool once, with a task that names ${issue.key}, the stage and what to verify, and asks for the Achilles verify-change workflow run in full (every step, none trimmed; a step that cannot run is reported blocked with its reason), and a context holding the description, the earlier stages, environments, accounts and the team's practices above. The orchestrator works in the background and its hand-back arrives later as a message of its own; wait for it.
2. If the hand-back asks for context you can answer from this message, answer by calling delegate_qa again with the run id it names. Otherwise ask the person with AskUserQuestion.
3. When the hand-back is final, write the verdict file at: ${outFile}
   It is JSON with exactly these keys: "verdict" ("pass", "fail" or "blocked"), "summary" (one sentence), "comment" (what to post on the ticket, in Markdown, written for the developer and the product owner. Its first line is the verdict line, alone, then a blank line: "✓ Passed: …", "✓ Passed with notes: …", "✗ Failed: …", "⊘ Blocked: …" or "⊘ Needs context: …", the verdict and one sentence saying why and what happens next. Then the rest: what was checked, on which build and environment, and what was found. Nothing, not even a title, comes before the verdict line), "bugs" (a list of {"title", "severity", "body", "id"}, empty when none; "id" (the run's defect id for it, e.g. "D3", when the run recorded one); "body" holds the steps, what was expected and what happened), "attachments" (absolute paths of the evidence worth attaching: screenshots, videos, reports; at most ten, empty when none), "build" (the build that was tested, as the run identified it: its version code and commit, e.g. "build 1720033441 (b7c41d2e)"; empty when unknown)${stage.posts?.pr ? ', "prComment" (a short note for the pull request, in Markdown)' : ''}.
4. End with one line: VERDICT: pass, VERDICT: fail or VERDICT: blocked.

Post nothing anywhere: no Jira comment, no issue, no pull request comment, no push. The person approves in Test Lab and Test Lab posts it.`;
}

const SYSTEM = `You are the coordinator of one QA run inside Test Lab, a desktop QA tool. You verify exactly one ticket, at one stage of the team's workflow, by delegating to the Achilles orchestrator through the delegate_qa tool, and you report through a verdict file. You never post to Jira, GitHub or any other outside service, and you never push. Passwords are in environment variables: use them through the variable, and never print them or write them into a file.

Secrets: test-account passwords and secret integration properties are in environment variables or the repository's env files. Use them by reference ($NAME, process.env.NAME). Never print, echo, log, screenshot or write their values anywhere, and never put them in the verdict or a comment.`;

// What a run of this ticket will test, before it starts: the pull request, the build, the platform and the environment.
// Unknown parts get a plain fallback ("latest build of PR #…", "test env"), never a guess dressed as a fact.
const FINISHED_STATES = ['awaiting-approval', 'posted', 'rejected']; // a run finished and drafted (what it tested is its own record)
const PLATFORMS = { android: 'Android', ios: 'iOS', web: 'Web', desktop: 'Desktop', api: 'API' };
function runTarget(project, t, stage = {}) {
  const pr = (t?.prs ?? []).map((x) => /\/pull\/(\d+)/.exec(String(x?.url ?? ''))?.[1]).find(Boolean);
  const tag = /^\s*\[([A-Za-z]+)\]/.exec(String(t?.summary ?? ''))?.[1]?.toLowerCase();
  const env = String(stage?.environment ?? '').trim() || project?.environments?.find((e) => e?.name)?.name || 'test env'; // the environment the run uses, not the lanes' display name
  return { pr: pr ? `#${pr}` : null, build: t?.build ? String(t.build) : pr ? `latest build of PR #${pr}` : 'latest build', platform: PLATFORMS[tag] ?? null, env };
}
// What a finished run tested, from its own record: the target it kept when it started and the build it reported. A
// record from an earlier build has neither; the PR and platform then come from the ticket as the run saw it, and the
// build is null ("not recorded"), never "latest build".
function testedOf(project, t) {
  const run = [...(t?.runs ?? [])].reverse().find((r) => r.endedAt) ?? null; if (!run) return null;
  const stage = allStages(project ?? {}).find((x) => x.id === (run.stage ?? t.stage)) ?? allStages(project ?? {})[0] ?? {};
  const now = runTarget(project, t, stage); const kept = run.target ?? {};
  // the run's own word first, then the comment it wrote (its header names the PR, the commit and the build)
  const said = buildOf(run.build) ?? buildOf(kept.build && !/^latest build/.test(kept.build) ? kept.build : '') ?? null;
  const text = String(t?.draft?.text ?? ''); const inText = buildOf(text);
  const env = kept.env ?? now.env;
  // the market the comment names with the environment ("UK staging"): in its first line (a verdict line), else in its
  // header (the lines before the first section, "Backend: UK staging"), else in the run's summary; never further down
  const lines = text.split('\n'); const end = lines.findIndex((l) => /^#{3,}\s/.test(l));
  const head = [lines.find((l) => l.trim()) ?? '', lines.slice(0, end < 0 ? 8 : end).join('\n'), String(t?.draft?.summary ?? '')];
  const marketRe = env ? new RegExp(`\\b([A-Z]{2,3})\\s+${env.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`) : null;
  const market = marketRe ? head.map((x) => marketRe.exec(x)?.[1]).find(Boolean) ?? null : null;
  return { pr: kept.pr ?? now.pr ?? said?.pr ?? inText?.pr ?? null, build: said?.text ?? inText?.text ?? null, platform: kept.platform ?? now.platform, env: market ? `${market} ${env}` : env };
}
// The files that went out with the post, or go with it on a draft: the posted attachment writes, each found by its own
// path or else by name in the draft's sets (a record from an earlier build keeps names only); on a draft, its own and its
// bugs' attachments, each once. gone: the file is no longer on disk. null when nothing was attached.
function outFiles(t) {
  const d = t?.draft ?? {};
  const known = [...(d.attachments ?? []), ...(d.defects ?? []).flatMap((x) => x.attachments ?? []), ...(d.filed ?? []).flatMap((x) => x.attachments ?? [])].filter((a) => a?.name);
  const there = (p) => { try { return !!p && fs.statSync(p).isFile(); } catch { return false; } };
  let list;
  if (t?.posted) list = (t.posted.writes ?? []).filter((w) => w.kind === 'attachment' && w.ok).map((w) => ({ name: w.name, path: w.path ?? known.find((a) => a.name === w.name)?.path ?? null }));
  else list = known.map((a) => ({ name: a.name, path: a.path ?? null, size: a.size ?? null }));
  // one file attached twice (to the ticket and to a bug) is one entry, times: 2
  const seen = new Map(); for (const f of list) { const k = f.path ?? `name:${f.name}`; const was = seen.get(k); if (was) was.times += 1; else seen.set(k, { ...f, times: 1 }); }
  return seen.size ? [...seen.values()].map((f) => ({ ...f, gone: !there(f.path) })) : null;
}

// The verdict line every ticket comment opens with, alone on its first line (the same rule as Achilles' reporting §9c):
// "✓ Passed: …", "✓ Passed with notes: …", "✗ Failed: …", "⊘ Blocked: …" or "⊘ Needs context: …". Bold around the
// verdict and a missing glyph are tolerated; a title or heading first is not a verdict line.
const VERDICT_WORDS = { passed: ['pass', '✓'], 'passed with notes': ['pass', '✓'], failed: ['fail', '✗'], blocked: ['blocked', '⊘'], 'needs context': ['blocked', '⊘'] };
const VERDICT_LINE = /^(?:([✓✗⊘])\s*)?(?:\*\*)?(passed with notes|passed|failed|blocked|needs context)(?::\*\*|\*\*:|:)\s*\S/i;
const LEAD = { pass: '✓ Passed', fail: '✗ Failed', blocked: '⊘ Blocked' };
// The comment's verdict line read back: { word, verdict, glyph } or null when the first non-empty line is not one.
function verdictLineOf(text) {
  const first = String(text ?? '').split('\n').find((l) => l.trim())?.trim() ?? '';
  const m = VERDICT_LINE.exec(first); if (!m) return null;
  const word = m[2].toLowerCase(); const [verdict, glyph] = VERDICT_WORDS[word];
  return { word, verdict, glyph, given: m[1] ?? null };
}
// A comment that does not open with its verdict line gets one, made from the run's verdict and summary; one that does is kept as written.
function leadWithVerdict(text, verdict, summary) {
  if (verdictLineOf(text) || !LEAD[verdict]) return text;
  const why = String(summary ?? '').replace(/\s+/g, ' ').trim() || 'details below.';
  return `${LEAD[verdict]}: ${why}\n\n${String(text).replace(/^\s+/, '')}`;
}

// The checks a comment must pass before it goes out: the verdict line first and matching the verdict, the team's
// length, no tool or AI signature, no local paths.
function commentWarnings(text, practices, verdict = null) {
  const w = []; const c = practices.comments;
  const line = verdictLineOf(text);
  if (!line) w.push('The comment does not open with its verdict line ("✓ Passed: …", "✓ Passed with notes: …", "✗ Failed: …", "⊘ Blocked: …" or "⊘ Needs context: …").');
  else if (line.given && line.given !== line.glyph) w.push(`The verdict line puts ${line.given} before "${line.word}", which takes ${line.glyph}.`);
  else if (verdict && line.verdict !== verdict) w.push(`The comment opens with "${line.word}" but the verdict is ${verdict}.`);
  const words = String(text ?? '').split(/\s+/).filter(Boolean).length;
  if (c.maxWords && words > c.maxWords) w.push(`The comment has ${words} words; the team's limit is ${c.maxWords}.`);
  if (/(^|[\s(`'"])(\/Users\/|\/home\/|~\/|[A-Za-z]:\\|file:\/\/)/.test(text)) w.push('The comment has a local file path, which nobody else can open.');
  if (!c.disclose && /(generated (with|by)|co-authored-by|\bclaude\b|chatgpt|\bas an ai\b|🤖)/i.test(text)) w.push('The comment mentions a tool or AI; the team did not ask for that.');
  return w;
}
// Everything one approval sends, in a fixed order: the fingerprint covers all of it.
const outbound = (d) => JSON.stringify({ text: d.text ?? null, defects: (d.defects ?? []).map((x) => [x.type, x.summary, x.body, x.parent, x.labels, ...(x.attachments?.length ? [x.attachments.map((a) => a.path)] : [])]), attachments: (d.attachments ?? []).map((a) => a.path), move: d.move ?? null, pr: d.pr ? [d.pr.url, d.pr.text] : null });
const draftSha = (d) => sha(outbound(d));
// evidence left off, said without anybody's folders: a path inside the project or the run's folder, else the file name
const refusedText = (list) => list.map((x) => `${x.name} (${x.why})`).join(', ');

// Where a ticket can be after its run is done with it: a bug the assistant proposes then opens a draft of its own.
// Jira takes a summary of 255 characters and a description of about 32k; the rest are generous for a real defect
// write-up (an audit's steps, root cause and severity reason run to a few hundred characters each).
const BODY_MAX = 30000;
const LIMITS = { summary: 255, description: 8000, steps: 50, step: 2000, expected: 4000, actual: 6000, environment: 2000, build: 2000, rootCause: 8000, severityReason: 3000, originNote: 3000, evidence: 10 };
const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const SETTLED = ['posted', 'rejected', 'failed', 'stopped', 'interrupted', 'skipped', 'removed'];
const LOCAL_PATH = /(^|[\s(`'"])(\/Users\/|\/home\/|~\/|[A-Za-z]:\\|file:\/\/)/;
// Whether the bug came with the ticket's change: stated plainly, with the evidence for it when there is some.
const ORIGIN_LINE = {
  'pre-existing': (key, why) => `Origin: pre-existing. This also happens on main, so it was not introduced by ${key}.${why ? ` ${why}` : ''}`,
  introduced: (key, why) => `Origin: introduced by the change in ${key}; it does not happen on main.${why ? ` ${why}` : ''}`,
  undetermined: (key, why) => `Origin: undetermined. Not shown either way whether ${key} introduced it.${why ? ` ${why}` : ''}`,
  unknown: (key, why) => (why ? `Origin: ${why}` : null),
};

const ATTACH_EXT = /\.(png|jpe?g|gif|webp|mp4|webm|mov|zip|html?|pdf|txt|json|log)$/i;
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
// a path's real form when only part of it exists: its nearest existing folder, real, and the rest as written
const realish = (p) => { let at = path.resolve(p); const rest = []; for (;;) { const r = real(at); if (r) return path.join(r, ...rest); const up = path.dirname(at); if (up === at) return path.resolve(p); rest.unshift(path.basename(at)); at = up; } };
const inside = (child, parent) => { const r = path.relative(parent, child); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };

// heldElsewhere(key): why another worker (the QA coordinator) holds the ticket, or null. A held ticket is not started.
function createPipeline({ dir, projects, vault, engine, jiraFor, githubFor = () => null, onChange, notify = () => {}, authFor = () => ({ apiKey: vault.get('claude:api-key'), claudePath: null }), heldElsewhere = () => null, autoRunner = () => null }) {
  // Every secret a run of this project can see. Anything the agent prints is masked with these before it is stored,
  // shown or drafted; what it already sent to Claude cannot be taken back, which is why the brief asks it not to print them.
  const secretsOf = (project) => [vault.get('claude:api-key'), vault.get(tokenName(project.jira.site, project.jira.email)), vault.get('github:token'),
    ...(project.properties ?? []).filter((x) => x.secret).map((x) => vault.get(`prop:${project.id}:${x.name}`)),
    ...project.accounts.map((a) => vault.get(`account:${project.id}:${a.env}`))].filter((v) => typeof v === 'string' && v.length >= 4)
    .sort((a, b) => b.length - a.length);
  const masker = (secrets) => (text) => (typeof text !== 'string' || !secrets.length ? text : secrets.reduce((t, s) => t.split(s).join('••••••'), text));
  const maskDeep = (mask, v) => (typeof v === 'string' ? mask(v) : Array.isArray(v) ? v.map((x) => maskDeep(mask, x)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, maskDeep(mask, x)])) : v);
  const live = new Map(); // project id -> { key, runId, handle, requests: Map }
  const file = (pid) => path.join(dir, pid, 'state.json');
  const load = (pid) => { try { const j = JSON.parse(fs.readFileSync(file(pid), 'utf8')); return { on: !!j.on, lastPoll: j.lastPoll ?? null, lastError: j.lastError ?? null, tickets: j.tickets ?? {} }; } catch { return { on: false, lastPoll: null, lastError: null, tickets: {} }; } };
  const save = (pid, st) => { fs.mkdirSync(path.dirname(file(pid)), { recursive: true }); const tmp = `${file(pid)}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(st, null, 1)); fs.renameSync(tmp, file(pid)); onChange(pid); };
  const update = (pid, fn) => { const st = load(pid); fn(st); save(pid, st); return st; };
  const eventsFile = (pid, runId) => path.join(dir, pid, 'runs', `${runId}.jsonl`);
  const stageOf = (project, id) => allStages(project).find((s) => s.id === id) ?? allStages(project)[0];

  // a run that was in flight when the app closed did not finish; this start says so, once per run (it is marked now,
  // so the next start does not tell again)
  for (const p of projects.all().projects) {
    const cut = [];
    update(p.id, (st) => { for (const t of Object.values(st.tickets)) if (t.state === 'running' || t.state === 'needs-you') { const waiting = t.closedWaiting ?? t.state === 'needs-you'; delete t.closedWaiting; t.state = 'interrupted'; t.error = waiting ? 'Test Lab was closed while this run was waiting for your answer.' : 'Test Lab was closed while this ran.'; cut.push(t); } });
    for (const t of cut) if (t.runs?.length) maskVerdict(p, path.join(dir, p.id, 'out', String(t.runs.at(-1).id), 'verdict.json')); // written, but the app closed before it was read
    for (const t of cut) notify({ kind: 'unfinished', id: `${p.id}:${t.key}:${t.runs?.at(-1)?.id ?? 'run'}:interrupted`, target: { screen: 'ticket', pid: p.id, key: t.key }, title: `${t.key}: the run did not finish`, body: `${t.error} Open it to continue.` });
  }

  // the queries a poll asks with: when they change while Jira answers (a query saved in Settings), the answer is
  // stale and the poll asks again, so an old query's late answer never re-queues what the new one leaves
  const pollQueries = (project) => JSON.stringify(allStages(project).filter((x) => x.here).map((x) => stageJql(project, x)));
  async function poll(pid, again = 3) {
    const project = projects.get(pid);
    if (!project) return { ok: false, error: 'No such project' };
    const asked = pollQueries(project);
    const jira = jiraFor(project);
    // each stage this computer runs, in order; the first stage whose query finds a ticket takes it
    const found = new Map();
    try {
      for (const stage of allStages(project).filter((x) => x.here)) {
        for (const i of await jira.search(stageJql(project, stage), 50)) if (!found.has(i.key)) found.set(i.key, { i, stage });
      }
    } catch (err) { update(pid, (st) => { st.lastError = err.message; }); return { ok: false, error: err.message }; }
    const current = projects.get(pid); if (!current) return { ok: false, error: 'No such project' };
    if (pollQueries(current) !== asked) return again > 0 ? poll(pid, again - 1) : { ok: false, error: 'The pickup query kept changing; not polled.' };
    update(pid, (st) => {
      st.lastPoll = now(); st.lastError = null;
      for (const { i, stage } of found.values()) {
        const t = st.tickets[i.key];
        if (!t) { st.tickets[i.key] = { key: i.key, summary: i.summary, status: i.status, type: i.type, assignee: i.assignee, stage: stage.id, stageName: stage.name, state: 'queued', queuedAt: now(), runs: [], history: [] }; continue; }
        Object.assign(t, { summary: i.summary, status: i.status, type: i.type, assignee: i.assignee });
        t.history ??= [];
        if ((t.stage ?? 'main') !== stage.id) {
          // the ticket moved on to another stage: what the last stage found travels with it
          if (IN_HAND.includes(t.state)) continue;
          if (t.draft || t.posted) t.history.push({ stage: t.stage ?? 'main', name: t.stageName ?? 'Test', verdict: t.draft?.verdict ?? null, summary: t.draft?.summary ?? '', bugs: (t.draft?.bugs ?? []).map((b, k) => ({ title: b.title, key: t.posted?.writes?.find((w) => w.kind === 'defect' && w.ok && !w.by && w.title === b.title)?.key ?? t.posted?.writes?.filter((w) => w.kind === 'defect' && !w.by)[k]?.key ?? null })), at: t.posted?.at ?? t.draft?.at ?? now() });
          t.history = t.history.slice(-10);
          Object.assign(t, { stage: stage.id, stageName: stage.name, state: 'queued', queuedAt: now(), draft: null, error: null, away: false, posted: null });
          continue;
        }
        t.stageName = stage.name;
        // it left the stage's status and came back: it is work again
        // a posted ticket counts as back only when Jira moved it since the post, not when a query edit brings it into view
        const moved = t.state !== 'posted' || !t.posted?.status || t.posted.status !== i.status;
        if (t.away && moved && ['posted', 'rejected', 'failed', 'skipped', 'interrupted', 'paused', 'stopped'].includes(t.state)) { t.state = 'queued'; t.queuedAt = now(); t.draft = null; t.error = null; }
        t.away = false;
      }
      for (const t of Object.values(st.tickets)) if (!found.has(t.key)) { t.away = true; if (t.state === 'queued' && !t.manual) t.state = 'skipped'; }
    });
    return { ok: true, found: found.size };
  }

  // The evidence a run named, kept only when it is a real file of a sane size and kind inside the repository or the run's folder.
  function vetAttachments(list, project, outDir, extraRoots = []) {
    const roots = [real(project.repo), real(outDir), ...extraRoots.map(real)].filter(Boolean);
    const out = []; const refused = [];
    for (const raw of (Array.isArray(list) ? list : []).slice(0, 20)) {
      const p = typeof raw === 'string' ? raw : null; if (!p) continue;
      const r = path.isAbsolute(p) ? real(p) : null;
      let st = null; try { st = r ? fs.statSync(r) : null; } catch { st = null; }
      // where the path points, read through its nearest existing folder when the file is not there: "outside the
      // project" is decided before "not found", so a path elsewhere is refused the same way whether or not it exists
      // (on Windows /etc/hosts is C:\etc\hosts, which does not exist) and says nothing about what is out there
      const at = (f) => { const root = f && roots.find((x) => inside(f, x)); return root ? path.relative(root, f) : null; };
      const where = r ?? (path.isAbsolute(p) ? realish(p) : null);
      const name = clip(at(where) ?? path.basename(p), 200);
      const ext = path.extname(r ?? p).toLowerCase();
      const why = !path.isAbsolute(p) ? 'not a full path' : !roots.some((root) => inside(where, root)) ? 'outside the project' : !r || !st ? 'not found' : !st.isFile() ? 'not a file'
        : !ATTACH_EXT.test(r) ? `not evidence: ${ext || 'no extension'}` : st.size > 25 * 1024 * 1024 ? `too large: ${Math.round(st.size / 1048576)} MB, the limit is 25 MB` : null;
      if (why) { refused.push({ name, why }); continue; }
      if (out.length < 10 && !out.some((a) => a.path === r)) out.push({ path: r, name: path.basename(r), size: st.size });
    }
    return { out, refused };
  }

  // Evidence is checked again the moment it goes out, not only when it was proposed: a file swapped for a link to
  // somewhere else after approval is refused, and what is sent is the checked file itself.
  function attachChecked(jira, project, on, file) {
    const { out, refused } = vetAttachments([String(file ?? '')], project, path.join(dir, project.id, 'out'));
    if (!out.length) return Promise.reject(new Error(`not sent: ${refused[0]?.why ?? 'not evidence'}`));
    return jira.attach(on, out[0].path);
  }

  // The verdict file stays on disk with its run: a password the agent wrote into it is masked there as well, not only in
  // what Test Lab shows and posts. A link in its place is left alone: nothing outside the run's folder is written.
  function maskVerdict(project, file, v = null) {
    try {
      if (!project || !fs.lstatSync(file).isFile()) return;
      const mask = masker(secretsOf(project)); const raw = fs.readFileSync(file, 'utf8');
      let got = v; if (!got) try { got = JSON.parse(raw); } catch { got = null; }
      // by value first: a quote or a backslash in a password is written differently inside JSON
      const clean = got && JSON.stringify(maskDeep(mask, got)) !== JSON.stringify(got) ? mask(JSON.stringify(maskDeep(mask, got), null, 2)) : mask(raw);
      if (clean !== raw) fs.writeFileSync(file, clean);
    } catch { /* no file, or it cannot be read: nothing to mask */ }
  }

  function finishRun(pid, key, runId, outFile, cost, failure, paused = false) {
    let v = null;
    try { v = JSON.parse(fs.readFileSync(outFile, 'utf8')); } catch { v = null; }
    const valid = v && VERDICTS.includes(v.verdict) && typeof v.comment === 'string' && v.comment.trim();
    const project = projects.get(pid);
    maskVerdict(project, outFile, v);
    update(pid, (st) => {
      const t = st.tickets[key]; if (!t) return;
      const run = t.runs.find((r) => r.id === runId); if (run) { run.endedAt = now(); run.cost = cost; run.verdict = valid ? v.verdict : null; if (valid && typeof v.build === 'string' && v.build.trim()) run.build = clip(v.build.trim(), 200); }
      if (!valid || !project) { const stopped = failure === 'Stopped by you.'; t.state = paused && run?.sessionId ? 'paused' : stopped || paused ? 'stopped' : 'failed'; t.error = paused ? (run?.sessionId ? 'Paused by you. ▶ continues the run where it stopped.' : 'Paused before the run had a session to continue; ↻ starts it again.') : stopped ? 'Stopped by you. ↻ starts a fresh run.' : failure || 'The run ended without a verdict.'; return; }
      const mask = masker(secretsOf(project));
      v = maskDeep(mask, v);
      const stage = stageOf(project, t.stage ?? 'main'); const pr = project.practices;
      const bugs = (Array.isArray(v.bugs) ? v.bugs : []).slice(0, 20).map((b) => ({ title: clip(b?.title, 200), severity: clip(b?.severity, 20), body: clip(b?.body ?? b?.steps, 4000), ...(typeof b?.id === 'string' && /^[\w-]{1,40}$/.test(b.id.trim()) ? { id: b.id.trim() } : {}) })).filter((b) => b.title);
      const text = stage.posts.comment ? clip(`${leadWithVerdict(v.comment.trim(), v.verdict, v.summary)}${pr.comments.disclose ? `\n\n${pr.comments.disclose}` : ''}`, 30000) : null;
      const defects = stage.posts.defects && pr.defects.mode !== 'comment' && v.verdict === 'fail' && pr.defects.issueType
        ? bugs.map((b) => ({ type: pr.defects.issueType, summary: b.title, body: `${b.body}${b.severity ? `\n\nSeverity: ${b.severity}` : ''}\n\nFound while testing ${key}.`, parent: pr.defects.mode === 'subtask' ? key : null, labels: pr.defects.labels, link: pr.defects.mode === 'issue' ? pr.defects.linkType : null, severity: b.severity || null, ...(b.id ? { defect: b.id } : {}) })) : [];
      const { out: attachments, refused } = (stage.posts.comment || defects.length) && pr.defects.attach ? vetAttachments(v.attachments, project, path.dirname(outFile)) : { out: [], refused: [] };
      let move = stage.posts.move ? (v.verdict === 'pass' ? stage.onPass : v.verdict === 'fail' ? stage.onFail : null) : null;
      if (move && pr.moves.never.includes(move)) move = null;
      const prUrl = (t.prs ?? []).find((x) => /github\.com\/[^/]+\/[^/]+\/pull\/\d+/.test(x.url ?? ''))?.url ?? null;
      const prDraft = stage.posts.pr && pr.github.prComments && prUrl && typeof v.prComment === 'string' && v.prComment.trim() ? { url: prUrl, text: clip(v.prComment.trim(), 10000) } : null;
      const warnings = text ? commentWarnings(text, pr, v.verdict) : [];
      const notes = refused.length ? [`Not attached: ${refusedText(refused)}`] : [];
      t.draft = { text, defects, attachments, move, pr: prDraft, warnings, notes, verdict: v.verdict, summary: clip(v.summary ?? '', 400), bugs, at: now(), runId, stage: stage.id, stageName: stage.name };
      t.draft.sha = draftSha(t.draft);
      t.state = 'awaiting-approval'; t.error = null;
    });
    live.delete(pid);
    const t = load(pid).tickets[key];
    if (t?.state === 'awaiting-approval') {
      const nothing = !t.draft.text && !t.draft.defects.length && !t.draft.move && !t.draft.pr;
      if (project?.workflow.posting === 'auto' && !t.draft.warnings.length && !nothing) post(pid, key, t.draft.sha, { auto: true }).catch(() => {});
      else notify({ kind: 'approval', id: `${pid}:${key}:${t.draft.sha}`, target: { screen: 'ticket', pid, key }, title: `${key}: ${t.draft.verdict}, ${t.draft.warnings.length ? 'the draft needs a look' : 'ready for your approval'}`, body: t.draft.warnings[0] ?? t.draft.summary });
    } else if (t?.state === 'failed') notify({ kind: 'unfinished', id: `${pid}:${key}:${runId}`, target: { screen: 'ticket', pid, key }, title: `${key}: the run did not finish`, body: t?.error ?? '' });
    setTimeout(() => tick(), 500);
  }

  // One run per project. The slot is claimed before the first await: two calls in the same moment (the queue's
  // tick and a "run now" click) would otherwise both pass the check and start the same ticket twice, the first of
  // them no longer tracked or stoppable.
  const starting = new Map(); // pid -> key being started
  const holder = (key) => { try { return heldElsewhere(key) || null; } catch { return null; } };
  // a ticket the coordinator holds waits in the queue with the reason; it is not failed
  const noteHeld = (pid, key, why) => { const t = load(pid).tickets[key]; if (t && !IN_HAND.includes(t.state) && t.error !== why) update(pid, (st) => { st.tickets[key].error = why; }); };
  async function run(pid, key, opts = {}) {
    const busy = live.get(pid)?.key ?? starting.get(pid);
    if (busy) return busy === key ? { ok: true, already: true } : { ok: false, error: `${busy} is running; one ticket runs at a time` };
    const held = holder(key);
    if (held) { noteHeld(pid, key, held); return { ok: false, held: true, error: held }; }
    starting.set(pid, key);
    try { return await startRun(pid, key, opts); } finally { starting.delete(pid); }
  }
  async function startRun(pid, key, { resume = false, note = null, again = false } = {}) {
    const project = projects.get(pid);
    if (!project) return { ok: false, error: 'No such project' };
    const jira = jiraFor(project);
    let issue;
    try { issue = await jira.issue(key); } catch (err) { return { ok: false, error: err.message }; }
    const known = load(pid).tickets[key];
    const stage = stageOf(project, known?.stage ?? 'main');
    let prs = [];
    if (stage.purpose === 'pre-merge' || stage.posts.pr) prs = await jira.pullRequests?.(issue.id).catch(() => []) ?? [];
    // resuming: the last run that recorded its Claude Code session continues in that session, with a new verdict file
    const before = resume ? [...(known?.runs ?? [])].reverse().find((r) => r.sessionId) : null;
    if (resume && !before) return { ok: false, error: 'This ticket has no run to resume; start it again instead.' };
    const runId = `${key}-${Date.now().toString(36)}`;
    const outDir = path.join(dir, pid, 'out', runId);
    fs.mkdirSync(outDir, { recursive: true }); fs.mkdirSync(path.dirname(eventsFile(pid, runId)), { recursive: true });
    const outFile = path.join(outDir, 'verdict.json');
    const env = {};
    for (const x of project.properties ?? []) { const v = x.secret ? vault.get(`prop:${project.id}:${x.name}`) : x.value; if (v) env[x.name] = v; }
    for (const a of project.accounts) { env[`${a.env}_USERNAME`] = a.username; const pw = vault.get(`account:${project.id}:${a.env}`); if (pw) env[`${a.env}_PASSWORD`] = pw; }
    const slot = { key, runId, handle: null, requests: new Map(), nudged: false, cost: 0 };
    live.set(pid, slot);
    update(pid, (st) => { const t = st.tickets[key] ?? (st.tickets[key] = { key, summary: issue.summary, status: issue.status, type: issue.type, assignee: issue.assignee, stage: stage.id, stageName: stage.name, queuedAt: now(), runs: [], history: [] }); t.state = 'running'; t.error = null; t.draft = null; t.prs = prs; t.runs.push({ id: runId, startedAt: now(), stage: stage.id, target: runTarget(project, t, stage), ...(before ? { resumedFrom: before.id } : {}) }); });
    const history = load(pid).tickets[key]?.history ?? [];
    const log = fs.createWriteStream(eventsFile(pid, runId), { flags: 'a' });
    const mask = masker(secretsOf(project));
    const onEvent = (raw) => {
      const ev = maskDeep(mask, raw);
      log.write(`${JSON.stringify(ev)}\n`);
      if (ev.kind === 'status' && ev.sessionId) update(pid, (st) => { const r = st.tickets[key]?.runs?.find((x) => x.id === runId); if (r) r.sessionId = String(ev.sessionId).slice(0, 100); });
      if (ev.kind === 'question' || ev.kind === 'permission') { slot.requests.set(ev.id, ev); update(pid, (st) => { if (st.tickets[key]) st.tickets[key].state = 'needs-you'; }); notify({ kind: 'needs-you', id: `${runId}:${ev.id}`, target: { screen: 'ticket', pid, key }, delayMs: NEED_DELAY_MS, still: () => slot.requests.has(ev.id), title: `${key} is waiting for you`, body: ev.kind === 'question' ? ev.questions?.[0]?.question ?? '' : `Allow: ${ev.text}` }); }
      if (ev.kind === 'request-closed') { slot.requests.delete(ev.id); if (!slot.requests.size) update(pid, (st) => { if (st.tickets[key]?.state === 'needs-you') st.tickets[key].state = 'running'; }); }
      onChange(pid, { runId, event: ev });
    };
    const onTurnEnd = async (turn) => {
      slot.cost = turn.cost ?? slot.cost;
      if (fs.existsSync(outFile)) return { finish: true };
      if (!turn.ok) return { finish: true };
      if (turn.background > 0) return null; // the orchestrator is still working; its hand-back starts the next turn
      if (!slot.nudged) { slot.nudged = true; return { say: `Write the verdict file now at ${outFile}, then end with the VERDICT line. If you cannot reach a verdict, write "blocked" and say why in the comment.` }; }
      return { finish: true };
    };
    const pm = project.practices.preMerge;
    const readDirs = stage.purpose === 'pre-merge' && pm.where === 'local' ? pm.codeRepos.filter((d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } }) : [];
    try {
      const prompt = before && note
        ? `The QA owner has a follow-up about ${key}, after your earlier work in this conversation:\n\n<follow-up>\n${clip(String(note), 6000)}\n</follow-up>\n\nDo what it asks, within the rules of the brief at the start of this conversation. A follow-up adds to the verify-change workflow and never replaces it: pass its instructions on to the orchestrator as additions to the steps they belong to (a build to use, extra checks, videos, limits), and say that every step of the workflow still runs. Anything for Jira or the pull request (a comment, a defect, a status move) still goes only into the verdict file, which the owner reads and approves before Test Lab sends it; never post it yourself. If the follow-up needs the Achilles orchestrator, resume its run through delegate_qa with its run id (the qa-… id it gave you) instead of starting a new one, and wait for its hand-back. Then write the verdict file at ${outFile} (this is the new location for it; the earlier one is not used) and end with the VERDICT line. If the follow-up changes nothing in the verdict, write the same verdict again, with a comment that says what you checked.`
        : before
        ? `${known?.state === 'paused' ? `The QA owner paused you while you were verifying ${key} and has now pressed play` : `Test Lab was closed while you were verifying ${key}`}, so this conversation stopped part-way. Continue from where you left off; do not start over. If you handed the ticket to the Achilles orchestrator, resume that run through delegate_qa with its run id (the qa-… id it gave you) instead of starting a new one, and wait for its hand-back. Then write the verdict file at ${outFile} (this is the new location for it; the earlier one is not used) and end with the VERDICT line, exactly as the brief at the start of this conversation describes.`
        : `${runPrompt({ project, issue, outFile, stage, history, prs })}${again ? `\n\nRun again: an earlier run of ${key} already planned and wrote its scenarios. Re-run the same scenarios on the latest build of the change; do not plan new ones or rewrite them. Say in the comment which build this run tested and what changed since the earlier run.` : ''}`;
      slot.handle = engine.start({ cwd: project.repo, prompt, resume: before?.sessionId ?? null, systemAppend: SYSTEM, model: project.agent.model, budgetUsd: project.agent.budgetUsd, ...authFor(), env, autonomy: project.agent.autonomy, extraDirs: [outDir], readDirs, onEvent, onTurnEnd });
    } catch (err) { live.delete(pid); log.end(); update(pid, (st) => { st.tickets[key].state = 'failed'; st.tickets[key].error = err.message; }); return { ok: false, error: err.message }; }
    slot.handle.done.then((r) => { log.end(); if (live.get(pid) === slot) finishRun(pid, key, runId, outFile, slot.cost, r?.ok === false && !slot.stopped ? r.error : slot.stopped ? 'Stopped by you.' : null, slot.stopped === 'pause'); });
    return { ok: true, runId };
  }

  // One defect to Jira: the issue, its link to the ticket and its own evidence. The writes are recorded; false when Jira
  // refused the issue.
  async function fileOne(jira, project, key, x, writes) {
    // what it was (who proposed it, the run's defect it is, its severity) stays with the filed write
    const by = { ...(x.by ? { by: x.by } : {}), ...(x.defect ? { defect: x.defect } : {}), ...(x.severity ? { severity: x.severity } : {}) };
    try {
      const made = await jira.createIssue({ project: project.jira.projectKey, type: x.type, summary: x.summary, markdown: x.body, parent: x.parent, labels: x.labels ?? [] });
      if (x.link && made.key) await jira.link(x.link, made.key, key).catch((err) => writes.push({ kind: 'link', ok: false, key: made.key, error: err.message }));
      writes.push({ kind: 'defect', ok: true, key: made.key, url: made.url, title: x.summary, ...by });
      // a proposed bug carries its own evidence: it goes on the new issue, not on the ticket
      for (const a of made.key ? x.attachments ?? [] : []) {
        try { await attachChecked(jira, project, made.key, a.path); writes.push({ kind: 'attachment', ok: true, key: made.key, name: a.name, path: a.path }); } catch (err) { writes.push({ kind: 'attachment', ok: false, key: made.key, name: a.name, path: a.path, retry: true, error: err.message }); }
      }
      return true;
    } catch (err) { writes.push({ kind: 'defect', ok: false, title: x.summary, error: err.message, ...by }); return false; }
  }
  // the comment as approved, with the keys of the bugs filed with it (said in the draft before it is approved)
  const withBugKeys = (text, writes) => { const made = writes.filter((w) => w.kind === 'defect' && w.ok && w.key); return made.length ? `${text}\n\nBugs filed: ${made.map((w) => `${w.key} (${w.title})`).join(', ')}` : text; };
  const failNote = (writes) => { const failed = writes.filter((w) => !w.ok); return failed.length ? failed.map((w) => `${w.kind}${w.title ? ` "${w.title}"` : w.to ? ` to "${w.to}"` : w.name ? ` ${w.name}` : ''}: ${w.error}`).join('; ') : null; };
  // The draft is done with (sent, said no to, or every part of it filed alone): the bugs already filed from it stay in
  // the ticket's record, and an assistant's draft gives the ticket back its earlier state.
  function closeDraft(x, { state, writes = [], sha: approved = null, url = null, moved = null, auto = false, status = null, note = null }) {
    const early = (x.draft?.filed ?? []).flatMap((f) => f.writes);
    if (x.draft?.by === 'assistant' && x.draft.prior) {
      const was = x.posted; const prior = x.draft.prior;
      x.state = prior.state; x.draft = prior.draft ?? null; x.error = note ?? prior.error ?? null;
      if (early.length || writes.length) x.posted = { url: was?.url ?? url, at: was?.at ?? now(), sha: was?.sha ?? approved, movedTo: was?.movedTo ?? null, auto: was?.auto ?? false, status: was?.status ?? status ?? x.status, writes: [...(was?.writes ?? []), ...early, ...writes] };
      return;
    }
    x.state = state; x.error = note;
    if (moved) x.status = moved; // what Jira now says, from the post result (the ticket may have left the pickup query)
    if (state === 'posted' || early.length) x.posted = { url, at: now(), sha: approved, movedTo: moved, auto, status: moved || status || x.status, writes: [...early, ...writes] };
  }

  // A run that did not finish: can it be continued in its own session, and the last plain step it reached
  const DIDNT_STATES = ['failed', 'interrupted', 'stopped'];
  const lastSteps = new Map();
  function recovery(pid, t) {
    const last = t.runs?.at(-1);
    if (!DIDNT_STATES.includes(t.state)) return { resumable: false };
    // read once per run (a run that did not finish writes no more events)
    if (last && lastSteps.has(last.id)) return { resumable: !!last.sessionId, lastStep: lastSteps.get(last.id) };
    let lastStep = null;
    try { const ev = fs.readFileSync(eventsFile(pid, last.id), 'utf8').split('\n').filter(Boolean).slice(-1500).map((l) => JSON.parse(l)); lastStep = plainSteps(ev, { state: 'running' }).at(-1)?.label ?? null; } catch { lastStep = null; }
    // no events on disk (Test Lab closed before they were written): the run had at least started
    if (!lastStep && last) lastStep = 'Started the run';
    if (last && lastStep) lastSteps.set(last.id, lastStep);
    return { resumable: !!last?.sessionId, lastStep };
  }

  // Retry posting: only the writes Jira refused, each once, from the posted draft; the comment and the filed bugs that
  // went through are never sent again. One retry at a time per ticket.
  const retrying = new Set();
  async function retryPost(pid, key) {
    const project = projects.get(pid); const t = load(pid).tickets[key];
    if (!project || !t?.posted) return { ok: false, error: 'Nothing was posted for this ticket' };
    if (t.state !== 'posted') return { ok: false, error: 'Retry once the ticket is back to posted' };
    const failed = (t.posted.writes ?? []).map((w, i) => [w, i]).filter(([w]) => !w.ok && w.retry);
    if (!failed.length) return { ok: false, error: 'Nothing to retry: every write went through' };
    const slot = `${pid}:${key}`; if (retrying.has(slot)) return { ok: false, error: 'A retry is already sending' };
    retrying.add(slot);
    try {
      const jira = jiraFor(project); const pr = project.practices; const d = t.draft ?? {}; const stage = stageOf(project, d.stage ?? t.stage ?? 'main');
      let now_; try { now_ = await jira.issue(key); } catch (err) { return { ok: false, error: `Could not re-read ${key}: ${err.message}` }; }
      if (pr.moves.never.includes(now_.status)) return { ok: false, error: `Not sent: ${key} is now in "${now_.status}", which the team said Test Lab never touches.` };
      if (pr.moves.skipLabel && (now_.labels ?? []).includes(pr.moves.skipLabel)) return { ok: false, error: `Not sent: ${key} has the label "${pr.moves.skipLabel}".` };
      const done = new Map();
      for (const [w, i] of failed) {
        const out = [];
        if (w.kind === 'comment') { if (!w.text) continue; try { const c = await jira.comment(key, w.text); out.push({ ...w, ok: true, url: c.url, error: undefined, retried: now() }); } catch (err) { out.push({ ...w, error: err.message }); } }
        else if (w.kind === 'attachment') { if (!w.path) continue; const on = w.key ?? key; try { await attachChecked(jira, project, on, w.path); out.push({ ...w, ok: true, error: undefined, retried: now() }); } catch (err) { out.push({ ...w, error: err.message }); } }
        else if (w.kind === 'move') {
          if (![stage.onPass, stage.onFail].includes(w.to) || pr.moves.never.includes(w.to)) continue;
          try { const tr = (await jira.transitions(key)).find((x) => x.to === w.to); if (tr) { await jira.transition(key, tr.id); out.push({ ...w, ok: true, error: undefined, retried: now() }); } else out.push({ ...w, error: `Jira offers no move to "${w.to}" from where the ticket is` }); } catch (err) { out.push({ ...w, error: err.message }); }
        } else if (w.kind === 'pr-comment') {
          const gh = githubFor(); if (!gh || !d.pr?.text) continue;
          try { const c = await gh.comment(d.pr.url, d.pr.text); out.push({ ...w, ok: true, url: c.url, error: undefined, retried: now() }); } catch (err) { out.push({ ...w, error: err.message }); }
        }
        if (out.length) done.set(i, out);
      }
      update(pid, (st) => { const x = st.tickets[key]; if (!x?.posted) return; x.posted.writes = x.posted.writes.flatMap((w, i) => done.get(i) ?? [w]); if (done.size && x.posted.writes.some((w) => w.kind === 'move' && w.ok)) { x.posted.movedTo = x.posted.writes.find((w) => w.kind === 'move' && w.ok).to; x.status = x.posted.movedTo; } x.error = failNote(x.posted.writes); });
      const left = load(pid).tickets[key].posted.writes.filter((w) => !w.ok).length;
      return { ok: true, sent: [...done.values()].flat().filter((w) => w.ok).length, left };
    } finally { retrying.delete(slot); }
  }

  // a post that reached Jira or GitHub and failed, all or in part: the draft waits again
  let postFails = 0;
  const postFailed = (pid, key, error) => notify({ kind: 'post-failed', id: `${pid}:${key}:${Date.now()}:${(postFails += 1)}`, target: { screen: 'ticket', pid, key }, title: `${key}: posting failed`, body: String(error ?? '') });
  async function post(pid, key, approvedSha, { auto = false } = {}) {
    const project = projects.get(pid);
    const t = load(pid).tickets[key];
    if (!project || !t?.draft) return { ok: false, error: 'There is no draft to post' };
    if (t.state !== 'awaiting-approval') return { ok: false, error: 'This draft is not waiting for approval' };
    const d = t.draft;
    if (d.sha !== approvedSha || draftSha(d) !== approvedSha) return { ok: false, error: 'The draft changed after you read it. Read it again, then post.' };
    const jira = jiraFor(project); const pr = project.practices;
    const stage = stageOf(project, d.stage ?? t.stage ?? 'main');
    // claim the draft first, in one step: a second approval finds it taken and posts nothing
    let claimed = false;
    update(pid, (st) => { const x = st.tickets[key]; if (x?.state === 'awaiting-approval' && x.draft?.sha === approvedSha) { x.state = 'posting'; claimed = true; } });
    if (!claimed) return { ok: false, error: 'This draft is already being posted' };
    const giveBack = (error) => { update(pid, (st) => { st.tickets[key].state = 'awaiting-approval'; st.tickets[key].error = error; }); postFailed(pid, key, error); return { ok: false, error }; };
    // the team's never-touch rules hold at the moment of posting, not only when the ticket was picked up
    let now_;
    try { now_ = await jira.issue(key); } catch (err) { return giveBack(`Could not re-read ${key}: ${err.message}`); }
    if (pr.moves.never.includes(now_.status)) return giveBack(`Not posted: ${key} is now in "${now_.status}", which the team said Test Lab never touches.`);
    if (pr.moves.skipLabel && (now_.labels ?? []).includes(pr.moves.skipLabel)) return giveBack(`Not posted: ${key} has the label "${pr.moves.skipLabel}".`);
    const writes = []; let url = null;
    // the bugs first, then the one comment, which names the new bugs' keys (it is never edited afterwards)
    const unfiled = []; // proposed bugs Jira refused: they stay in the queue for another try
    for (const x of d.defects ?? []) if (!(await fileOne(jira, project, key, x, writes))) unfiled.push(x.summary);
    if (d.text) {
      const text = withBugKeys(d.text, writes);
      try { const c = await jira.comment(key, text); url = c.url; writes.unshift({ kind: 'comment', ok: true, url: c.url }); }
      catch (err) {
        // nothing went yet: the draft goes back as it was; bugs already filed: the comment waits for Retry posting
        if (!writes.some((w) => w.ok)) { update(pid, (st) => { st.tickets[key].state = 'awaiting-approval'; st.tickets[key].error = `Not posted: ${err.message}`; }); postFailed(pid, key, `Not posted: ${err.message}`); return { ok: false, error: err.message }; }
        writes.unshift({ kind: 'comment', ok: false, retry: true, text, error: err.message });
      }
    }
    for (const a of d.attachments ?? []) {
      try { await attachChecked(jira, project, key, a.path); writes.push({ kind: 'attachment', ok: true, name: a.name, path: a.path }); } catch (err) { writes.push({ kind: 'attachment', ok: false, name: a.name, path: a.path, retry: true, error: err.message }); }
    }
    let moved = null;
    if (d.move) {
      if (![stage.onPass, stage.onFail].includes(d.move) || pr.moves.never.includes(d.move)) writes.push({ kind: 'move', ok: false, to: d.move, retry: false, error: 'not a move this stage may make' });
      else {
        try {
          const tr = (await jira.transitions(key)).find((x) => x.to === d.move);
          if (tr) { await jira.transition(key, tr.id); moved = d.move; writes.push({ kind: 'move', ok: true, to: d.move }); } else writes.push({ kind: 'move', ok: false, to: d.move, retry: true, error: `Jira offers no move to "${d.move}" from where the ticket is` });
        } catch (err) { writes.push({ kind: 'move', ok: false, to: d.move, retry: true, error: err.message }); }
      }
    }
    if (d.pr) {
      const gh = githubFor();
      if (!gh) writes.push({ kind: 'pr-comment', ok: false, url: d.pr.url, retry: false, error: 'No GitHub token is saved' });
      else { try { const c = await gh.comment(d.pr.url, d.pr.text); writes.push({ kind: 'pr-comment', ok: true, url: c.url }); } catch (err) { writes.push({ kind: 'pr-comment', ok: false, url: d.pr.url, retry: true, error: err.message }); } }
    }
    const note = failNote(writes);
    update(pid, (st) => {
      const x = st.tickets[key];
      if (x.draft?.by === 'assistant' && x.draft.prior) {
        // the assistant's bugs went out: the ticket goes back to where it was, its earlier post kept beside the new writes
        const left = (x.draft.defects ?? []).filter((y) => unfiled.includes(y.summary));
        if (left.length) {
          // the filed ones join the record; the refused ones keep waiting
          const was = x.posted;
          x.posted = { url: was?.url ?? url, at: was?.at ?? now(), sha: was?.sha ?? approvedSha, movedTo: was?.movedTo ?? null, auto: was?.auto ?? false, status: was?.status ?? now_.status ?? x.status, writes: [...(was?.writes ?? []), ...(x.draft.filed ?? []).flatMap((f) => f.writes), ...writes] };
          x.draft.filed = []; x.draft.defects = left; x.draft.sha = draftSha(x.draft); x.state = 'awaiting-approval'; x.error = `Not filed, still waiting: ${note}`;
        } else closeDraft(x, { writes, sha: approvedSha, url, status: now_.status, note });
        return;
      }
      closeDraft(x, { state: 'posted', writes, sha: approvedSha, url, moved, auto, status: now_.status, note });
    });
    if (note) postFailed(pid, key, note);
    return { ok: true, url, movedTo: moved, note, writes };
  }

  // autoRunner(project): the coordinator session auto-run stands for in this project, or null (this runner does it)
  const autoOf = (project) => { try { return project ? autoRunner(project) || null : null; } catch { return null; } };
  function tick() {
    for (const p of projects.all().projects) {
      const st = load(p.id);
      const co = autoOf(p);
      if (co ? !co.on : !st.on) continue;
      if (!st.lastPoll || Date.now() - Date.parse(st.lastPoll) >= p.workflow.pollMinutes * 60e3) { poll(p.id).then(() => tick()).catch(() => {}); continue; }
      if (co) continue; // the coordinator picks the tickets; the list is only kept fresh
      if (live.has(p.id) || starting.has(p.id)) continue;
      const queued = Object.values(st.tickets).filter((t) => t.state === 'queued').sort((a, b) => String(a.queuedAt).localeCompare(String(b.queuedAt)));
      const next = queued.find((t) => { const why = holder(t.key); if (why) noteHeld(p.id, t.key, why); return !why; });
      if (next) run(p.id, next.key).catch(() => {});
    }
  }
  const timer = setInterval(tick, 30_000);

  // A change to a waiting draft: the warnings and the fingerprint follow it, so an earlier approval no longer fits.
  function changeDraft(pid, key, fn) {
    let out = null; const project = projects.get(pid);
    update(pid, (st) => {
      const t = st.tickets[key];
      if (!t?.draft || t.state !== 'awaiting-approval' || !project) return;
      if (fn(t.draft) === false) return;
      t.draft.warnings = t.draft.text ? commentWarnings(t.draft.text, project.practices, t.draft.verdict) : [];
      t.draft.sha = draftSha(t.draft); out = t.draft.sha;
    });
    return out ? { ok: true, sha: out } : { ok: false, error: 'This draft is not waiting for approval' };
  }

  // A bug the ticket assistant proposes. It only joins the ticket's approval queue, filed the team's way: Test Lab
  // posts it after the owner approves, like everything else. Nothing here reaches Jira, and automatic posting does not
  // apply to it. A run that is working on the ticket would replace the draft, so a proposal waits for the run to end.
  function propose(pid, key, input = {}) {
    const project = projects.get(pid);
    if (!project) return { ok: false, error: 'No such project' };
    const t0 = load(pid).tickets[key];
    if (!t0) return { ok: false, error: `${key} is not one of ${project.name}'s tickets` };
    const pr = project.practices; const dp = pr.defects;
    const stage = stageOf(project, t0.stage ?? 'main');
    if (!stage.posts.defects) return { ok: false, error: `The "${stage.name}" stage does not file bugs (project setup, "May send"). Give the owner the bug as text instead.` };
    if (!dp.issueType) return { ok: false, error: `${project.name} has no issue type for bugs. The owner sets it in the project setup ("How you work"); until then give the bug as text.` };
    if (live.get(pid)?.key === key || starting.get(pid) === key || ['running', 'needs-you', 'posting', 'queued', 'paused'].includes(t0.state)) return { ok: false, error: `A run has ${key} (${t0.state}); its draft would replace a proposal. Propose the bug when the run has finished.` };
    if (t0.state !== 'awaiting-approval' && !SETTLED.includes(t0.state)) return { ok: false, error: `${key} is ${t0.state}; a bug cannot be proposed for it now.` };
    const mask = masker(secretsOf(project));
    const filedAs = (sm) => [...(t0.posted?.writes ?? []), ...(t0.state === 'awaiting-approval' ? (t0.draft?.filed ?? []).flatMap((f) => f.writes) : [])].find((w) => w.kind === 'defect' && w.ok && String(w.title ?? '').toLowerCase() === sm.toLowerCase());
    // Nothing is cut: a field over its limit is refused, naming the field, so the assistant can shorten it itself.
    const over = [];
    const s = (name, v, n) => { const t = typeof v === 'string' ? v.trim() : ''; if (t.length > n) over.push(`${name} has ${t.length} characters; the limit is ${n}`); return mask(t); };
    const summary = s('summary', input.summary, LIMITS.summary).replace(/\s+/g, ' ');
    if (!summary) return { ok: false, error: 'A bug needs a summary: one line a developer understands at a glance.' };
    if (filedAs(summary)) return { ok: true, already: true, filed: filedAs(summary).key, key, project: project.name, summary, waiting: t0.state === 'awaiting-approval' ? t0.draft?.defects?.length ?? 0 : 0, attached: [], refused: [] };
    const rawSteps = (Array.isArray(input.steps) ? input.steps : typeof input.steps === 'string' ? input.steps.split('\n') : []).filter((x) => typeof x === 'string' && x.trim());
    if (rawSteps.length > LIMITS.steps) over.push(`steps has ${rawSteps.length} items; the limit is ${LIMITS.steps}`);
    const steps = rawSteps.map((x, i) => s(`step ${i + 1}`, x, LIMITS.step).replace(/^\s*(\d+[.)]|[-*])\s*/, ''));
    const description = s('description', input.description, LIMITS.description); const expected = s('expected', input.expected, LIMITS.expected); const actual = s('actual', input.actual, LIMITS.actual);
    const environment = s('environment', input.environment, LIMITS.environment); const build = s('build', input.build, LIMITS.build); const rootCause = s('rootCause', input.rootCause, LIMITS.rootCause);
    const severityReason = s('severityReason', input.severityReason, LIMITS.severityReason); const originNote = s('originNote', input.originNote, LIMITS.originNote);
    const severity = typeof input.severity === 'string' ? input.severity.trim().toLowerCase() : '';
    const defectId = typeof input.defect === 'string' && /^[\w-]{1,40}$/.test(input.defect.trim()) ? input.defect.trim() : null; // the run's defect it is (D3)
    if (severity && !SEVERITIES.includes(severity)) over.push(`severity is "${clip(input.severity, 40)}"; it is one of low, medium, high or critical, and its reason goes in severityReason`);
    const evidence = (Array.isArray(input.evidence) ? input.evidence : []).filter((x) => typeof x === 'string');
    if (evidence.length > LIMITS.evidence) over.push(`evidence has ${evidence.length} files; the limit is ${LIMITS.evidence}`);
    if (over.length) return { ok: false, error: `Over a limit, so nothing was cut and nothing proposed: ${over.join('; ')}. Shorten those fields (or split the bug) and propose it again.` };
    if (!description && !steps.length && !actual) return { ok: false, error: 'A bug needs its steps, what actually happens, or a description, so a developer can reproduce it.' };
    const origin = ORIGIN_LINE[input.origin] ? input.origin : 'unknown';
    const sev = severity ? `Severity: ${severity}.${severityReason ? ` ${severityReason}` : ''}` : severityReason ? `Severity: ${severityReason}` : '';
    const body = [description, steps.length ? `Steps to reproduce:\n${steps.map((x, i) => `${i + 1}. ${x}`).join('\n')}` : '', expected ? `Expected: ${expected}` : '', actual ? `Actual: ${actual}` : '',
      [environment ? `Environment: ${environment}` : '', build ? `Build: ${build}` : ''].filter(Boolean).join('\n'), rootCause ? `Root cause: ${rootCause}` : '', ORIGIN_LINE[origin](key, originNote), sev, `Found while testing ${key}.`].filter(Boolean).join('\n\n');
    if (body.length > BODY_MAX) return { ok: false, error: `The bug's body would have ${body.length} characters; Jira takes ${BODY_MAX}. Nothing was cut: shorten the longest fields and propose it again.` };
    if (LOCAL_PATH.test(`${summary}\n${body}`)) return { ok: false, error: 'The bug has a local file path in its text, which nobody else can open. Name evidence in "evidence" (it is attached) and keep paths out of the text.' };
    const { out: attachments, refused } = dp.attach ? vetAttachments(evidence, project, path.join(dir, pid, 'out')) : { out: [], refused: evidence.map((x) => ({ name: clip(path.basename(x), 200), why: 'the project does not attach evidence' })) };
    const defect = { type: dp.issueType, summary, body, parent: dp.mode === 'subtask' ? key : null, labels: dp.labels, link: dp.mode === 'subtask' ? null : dp.linkType, by: 'assistant', origin, severity: severity || null, ...(defectId ? { defect: defectId } : {}), attachments, at: now() };
    let out = null;
    update(pid, (st) => {
      const t = st.tickets[key];
      if (!t) { out = { ok: false, error: `${key} is gone` }; return; }
      if (t.state === 'awaiting-approval' && t.draft) {
        const same = (t.draft.defects ?? []).find((x) => x.summary.toLowerCase() === summary.toLowerCase());
        if (same) { out = { ok: true, already: true }; return; }
        if ((t.draft.defects ?? []).length >= 20) { out = { ok: false, error: 'The draft already holds 20 bugs; the owner reviews those first.' }; return; }
        (t.draft.defects ??= []).push(defect);
      } else if (SETTLED.includes(t.state)) {
        t.draft = { text: null, defects: [defect], attachments: [], move: null, pr: null, warnings: [], notes: [], verdict: null, summary: 'Review each bug, edit it or leave it out, then post: they are all filed together, nothing before.', bugs: [], at: now(), runId: null, stage: t.stage ?? 'main', stageName: t.stageName ?? stage.name, by: 'assistant', prior: { state: t.state, draft: t.draft ?? null, error: t.error ?? null } };
        t.state = 'awaiting-approval'; t.error = null;
      } else { out = { ok: false, error: `${key} is ${t.state}; a bug cannot be proposed for it now.` }; return; }
      if (refused.length) t.draft.notes = [...(t.draft.notes ?? []), `Not attached to "${summary}": ${refusedText(refused)}`];
      t.draft.sha = draftSha(t.draft);
      out = { ok: true };
    });
    if (out?.already) return { ok: true, already: true, key, project: project.name, summary, waiting: load(pid).tickets[key]?.draft?.defects?.length ?? 0, attached: [], refused: [] };
    if (!out?.ok) return out ?? { ok: false, error: 'Not proposed' };
    notify({ kind: 'approval', id: `${pid}:${key}:bug:${summary}`, target: { screen: 'ticket', pid, key }, title: `${key}: a bug waits for your approval`, body: summary });
    return { ok: true, key, project: project.name, summary, type: dp.issueType, parent: defect.parent, link: defect.link, attached: attachments.map((a) => a.name), refused: refused.map((x) => `${x.name} (${x.why})`), waiting: load(pid).tickets[key].draft.defects.length };
  }

  return {
    poll, run, post, tick, propose,
    resume: (pid, key) => run(pid, key, { resume: true }),
    // a message from the owner for a finished run: the run's own session continues with it and ends with a new draft
    followUp: (pid, key, note) => { const body = String(note ?? '').trim(); if (!body) return Promise.resolve({ ok: false, error: 'The message is empty' }); return run(pid, key, { resume: true, note: body }); },
    // masks the project's secrets in text Test Lab passes on (the ticket assistant's context)
    maskFor: (pid) => { const p = projects.get(pid); return p ? masker(secretsOf(p)) : (x) => x; },
    status(pid) {
      const st = load(pid); const slot = live.get(pid); const project = projects.get(pid);
      const order = { 'needs-you': 0, 'awaiting-approval': 1, running: 2, posting: 2, queued: 3, failed: 4, interrupted: 4, posted: 5, rejected: 6, removed: 7, skipped: 8 };
      const co = autoOf(project);
      return { on: co ? co.on : !!st.on, auto: co, lastPoll: st.lastPoll, lastError: st.lastError, active: slot ? { key: slot.key, runId: slot.runId, requests: [...slot.requests.values()] } : null,
        stages: project ? allStages(project).map((x) => ({ id: x.id, name: x.name, purpose: x.purpose, here: x.here })) : [],
        tickets: Object.values(st.tickets).map((t) => ({ ...t, target: project ? runTarget(project, t, stageOf(project, t.stage ?? 'main')) : null, tested: project && FINISHED_STATES.includes(t.state) ? testedOf(project, t) : null, out: outFiles(t), ...recovery(pid, t) })).sort((a, b) => (order[a.state] ?? 9) - (order[b.state] ?? 9) || String(b.queuedAt).localeCompare(String(a.queuedAt))) };
    },
    auto: (pid) => autoOf(projects.get(pid)),
    setOn(pid, on) { update(pid, (st) => { st.on = !!on; }); if (on) tick(); return { ok: true }; },
    events(pid, runId) { if (!/^[A-Z][A-Z0-9]+-\d+-[a-z0-9]+$/.test(String(runId))) return []; try { return fs.readFileSync(eventsFile(pid, runId), 'utf8').split('\n').filter(Boolean).slice(-1500).map((l) => JSON.parse(l)); } catch { return []; } },
    send(pid, text) { const slot = live.get(pid); return slot?.handle?.send(String(text).slice(0, 8000)) ? { ok: true } : { ok: false, error: 'No run is in progress' }; },
    answer(pid, id, payload) { const slot = live.get(pid); return slot?.handle?.answer(id, payload) ? { ok: true } : { ok: false, error: 'That request is no longer open' }; },
    // stop: the running ticket's run, or (with a key) a paused ticket, which then can no longer be continued
    async stop(pid, key = null) {
      const slot = live.get(pid);
      if (key && slot?.key !== key) {
        if (load(pid).tickets[key]?.state !== 'paused') return { ok: false, error: `${key} is not running or paused` };
        update(pid, (st) => { st.tickets[key].state = 'stopped'; st.tickets[key].error = 'Stopped by you.'; }); return { ok: true };
      }
      if (!slot) return { ok: false, error: 'No run is in progress' }; slot.stopped = 'stop'; await slot.handle.stop(); return { ok: true };
    },
    // pause: the same as stop for the engine, but the ticket stays resumable in the run's session
    async pause(pid) { const slot = live.get(pid); if (!slot) return { ok: false, error: 'No run is in progress' }; slot.stopped = 'pause'; await slot.handle.stop(); return { ok: true }; },
    editDraft(pid, key, text) { const body = String(text ?? '').trim(); if (!body) return { ok: false, error: 'The comment is empty' }; return changeDraft(pid, key, (d) => { if (d.text == null) return false; d.text = clip(body, 30000); d.edited = true; return true; }); },
    // "don't file" sets a bug aside: it is not sent, and restore puts it back until the draft is sent or closed
    // "don't file" sets a bug aside; "restore" puts it back where it was in the list
    dropDefect(pid, key, i) { return changeDraft(pid, key, (d) => { if (!d.defects?.[i]) return false; (d.dropped ??= []).push({ ...d.defects.splice(i, 1)[0], was: i }); return true; }); },
    restoreDefect(pid, key, j) { return changeDraft(pid, key, (d) => { if (!d.dropped?.[j]) return false; const { was, ...x } = d.dropped.splice(j, 1)[0]; (d.defects ??= []).splice(Math.min(Number.isInteger(was) ? was : Infinity, d.defects.length), 0, x); return true; }); },
    dropDefectAttachment(pid, key, i, j) { return changeDraft(pid, key, (d) => { const x = d.defects?.[i]; if (!x?.attachments?.[j]) return false; x.attachments.splice(j, 1); return true; }); },
    // the owner's own words for a defect before it is filed: its one-line summary and its body
    editDefect(pid, key, i, { summary, body } = {}) {
      const sm = String(summary ?? '').trim().replace(/\s+/g, ' '); const bd = String(body ?? '').trim();
      if (!sm || !bd) return { ok: false, error: 'A bug needs a summary and a body' };
      if (sm.length > LIMITS.summary) return { ok: false, error: `The summary has ${sm.length} characters; Jira takes ${LIMITS.summary}.` };
      if (bd.length > BODY_MAX) return { ok: false, error: `The body has ${bd.length} characters; Jira takes ${BODY_MAX}.` };
      return changeDraft(pid, key, (d) => { const x = d.defects?.[i]; if (!x) return false; x.summary = sm; x.body = bd; x.edited = true; return true; });
    },
    // a file the owner adds from the Evidence tab: the same rules as a run's evidence (inside the project or the
    // run's folders, an evidence type, a sane size); it changes the fingerprint like any edit
    retryPost,
    attachFile(pid, key, file) {
      const project = projects.get(pid); if (!project) return { ok: false, error: 'No such project' };
      const { out, refused } = vetAttachments([String(file ?? '')], project, path.join(dir, pid, 'out'));
      if (!out.length) return { ok: false, error: `Not attached: ${refused[0]?.name ?? 'the file'} (${refused[0]?.why ?? 'not a file'})` };
      let dup = false;
      const r = changeDraft(pid, key, (d) => { if ((d.attachments ??= []).some((x) => x.path === out[0].path)) { dup = true; return false; } d.attachments.push(out[0]); return true; });
      return dup ? { ok: false, error: `${out[0].name} is already attached` } : r;
    },
    // the status move of a draft, on or off; what the run offered is remembered, so it can be put back
    setMove(pid, key, on) { return changeDraft(pid, key, (d) => { const to = d.move ?? d.moveOffered ?? null; if (!to) return false; d.moveOffered = to; d.move = on ? to : null; return true; }); },
    dropAttachment(pid, key, i) { return changeDraft(pid, key, (d) => { if (!d.attachments?.[i]) return false; d.attachments.splice(i, 1); return true; }); },
    // "don't post": a draft of the assistant's own bugs puts the ticket back where it was, with its run's draft
    // "don't post": nothing more is sent; bugs already filed from the draft one at a time stay in the ticket's record
    reject(pid, key) { let ok = false; update(pid, (st) => { const t = st.tickets[key]; if (t?.state !== 'awaiting-approval') return; ok = true;
      // the assistant's bugs give the ticket back its earlier state; set aside, they can still be reopened
      if (t.draft?.by === 'assistant' && t.draft.prior && t.draft.defects?.length) { const { prior: _was, filed: _done, ...bugs } = t.draft; t.shelved = bugs; }
      closeDraft(t, { state: 'rejected' }); }); return { ok }; },
    // a draft that was not posted waits for approval again, as it was left ('draft'), or the assistant's bugs do ('bugs')
    reopen(pid, key, what = 'draft') {
      let ok = false; const project = projects.get(pid);
      update(pid, (st) => {
        const t = st.tickets[key]; if (!t || !project || live.get(pid)?.key === key || starting.get(pid) === key) return;
        if (what === 'bugs') { if (!t.shelved || !SETTLED.includes(t.state)) return; t.draft = { ...t.shelved, prior: { state: t.state, draft: t.draft ?? null, error: t.error ?? null } }; delete t.shelved; }
        else if (t.state !== 'rejected' || !t.draft) return;
        t.state = 'awaiting-approval'; t.error = null; ok = true;
        t.draft.warnings = t.draft.text ? commentWarnings(t.draft.text, project.practices, t.draft.verdict) : []; t.draft.sha = draftSha(t.draft);
      });
      return ok ? { ok: true } : { ok: false, error: 'There is no draft to reopen' };
    },
    // a ticket from a saved filter, put in the queue by hand, for the main stage
    async enqueue(pid, key) { const project = projects.get(pid); let i; try { i = await jiraFor(project).issue(key); } catch (err) { return { ok: false, error: err.message }; } let ok = false; update(pid, (st) => { const t = st.tickets[key]; if (!t) { st.tickets[key] = { key, summary: i.summary, status: i.status, type: i.type, assignee: i.assignee, stage: 'main', stageName: allStages(project)[0].name, state: 'queued', queuedAt: now(), runs: [], history: [], manual: true }; ok = true; } else if (!IN_HAND.includes(t.state)) { t.state = 'queued'; t.queuedAt = now(); t.manual = true; t.error = null; ok = true; } }); if (ok) tick(); return ok ? { ok: true } : { ok: false, error: 'That ticket is already in hand' }; },
    // remove from the queue (the waiting slot only, never a run): a ticket queued by hand that never ran is forgotten; one
    // with a past keeps its record and leaves the queue, as one that left the status does (a Jira check does not requeue it)
    dequeue(pid, key) { let ok = false; update(pid, (st) => { const t = st.tickets[key]; if (t?.state !== 'queued' || live.get(pid)?.key === key || starting.get(pid) === key) return; if (!t.runs?.length && t.manual) delete st.tickets[key]; else { t.state = 'removed'; t.manual = false; } ok = true; }); return ok ? { ok: true } : { ok: false, error: 'That ticket is not waiting in the queue' }; },
    requeue(pid, key) { let ok = false; update(pid, (st) => { const t = st.tickets[key]; if (t && !['running', 'needs-you', 'posting'].includes(t.state)) { t.state = 'queued'; t.queuedAt = now(); t.error = null; ok = true; } }); if (ok) tick(); return { ok }; },
    // Quitting: a run in flight is cut, not finished. Its slot is let go first, so its end is not read as "no verdict",
    // and the ticket keeps its state for the next start, which says that Test Lab was closed and offers to continue.
    close() {
      clearInterval(timer);
      for (const [pid, slot] of [...live]) { live.delete(pid); update(pid, (st) => { const t = st.tickets[slot.key]; if (!t) return; t.closedWaiting = slot.requests.size > 0; const r = t.runs?.find((x) => x.id === slot.runId); if (r) { r.endedAt = now(); r.cost = slot.cost; } }); slot.handle?.stop().catch(() => {}); }
    },
  };
}

module.exports = { createPipeline, runTarget, testedOf, outFiles, runPrompt, sha, draftSha, commentWarnings, leadWithVerdict, verdictLineOf };
