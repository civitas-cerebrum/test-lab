// What a team told the workflow builder: one project per Jira project and repository. No secrets live here;
// passwords and tokens are in the vault under names this file only refers to.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { cleanCustom, customProblems } = require('./custom');

const str = (v, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const list = (v, max = 50) => (Array.isArray(v) ? v.slice(0, max) : []);
const pick = (v, allowed, dflt) => (allowed.includes(v) ? v : dflt);
const names = (v, n = 20) => list(v, n).map((x) => str(x, 80)).filter(Boolean);
// A preview address is one web address; {number} and {branch} are filled in per pull request.
const PREVIEW_URL = /^https?:\/\/\S+$/;
const previewUrlProblem = (url) => (!url ? 'Give the address pattern of the preview environments (How you work → Before merge → Preview address)'
  : PREVIEW_URL.test(url) ? null
  : `The preview address must be one web address starting with http:// or https://, with no spaces, such as https://pr-{number}.preview.example.com. It is now "${url}". Put notes about other environments in "Anything the agent should know" on the Application step`);

// What a stage is for. The run brief for each lives in pipeline.js.
const PURPOSES = ['prepare', 'pre-merge', 'test', 'confirm', 'signoff', 'custom'];
// What one stage may send out, each after the approval: a comment, defects, a status move, a pull-request comment.
const cleanPosts = (x, dflt) => ({ comment: x?.comment ?? dflt.comment, defects: x?.defects ?? dflt.defects, move: x?.move ?? dflt.move, pr: x?.pr ?? dflt.pr });
const POSTS_ALL = { comment: true, defects: true, move: true, pr: false };

function cleanStage(x, i) {
  const purpose = pick(x?.purpose, PURPOSES, 'custom');
  return {
    id: /^[a-z0-9]{2,12}$/.test(x?.id ?? '') && x.id !== 'main' ? x.id : `s${i + 1}${crypto.randomBytes(2).toString('hex')}`,
    name: str(x?.name, 60) || `Stage ${i + 2}`, purpose,
    statuses: names(x?.statuses, 10), types: names(x?.types, 20), subtasks: !!x?.subtasks,
    jql: str(x?.jql, 2000), onPass: str(x?.onPass, 80) || null, onFail: str(x?.onFail, 80) || null,
    posts: Object.fromEntries(Object.entries(cleanPosts(x?.posts, purpose === 'prepare' ? { comment: false, defects: false, move: false, pr: false } : POSTS_ALL)).map(([k, v]) => [k, !!v])),
    here: x?.here !== false, environment: str(x?.environment, 40), instructions: str(x?.instructions, 2000),
  };
}

function cleanPractices(x = {}) {
  const d = x.defects ?? {}; const m = x.moves ?? {}; const t = x.testData ?? {}; const c = x.comments ?? {}; const cr = x.credentials ?? {}; const pm = x.preMerge ?? {};
  return {
    // how the team reports a defect: inside the comment, as a sub-task of the ticket, or as its own linked issue
    defects: { mode: pick(d.mode, ['comment', 'subtask', 'issue'], 'comment'), issueType: str(d.issueType, 60), linkType: str(d.linkType, 60) || 'Relates', labels: names(d.labels, 10).map((l) => l.replace(/\s+/g, '-')), template: str(d.template, 3000), attach: d.attach !== false },
    // statuses Test Lab never picks up, comments on or moves, and a label that keeps a ticket out
    moves: { never: names(m.never, 30), skipLabel: str(m.skipLabel, 60).replace(/\s+/g, '-') },
    testData: { mode: pick(t.mode, ['existing', 'create-cleanup', 'create-keep', 'seed'], 'create-cleanup'), prefix: str(t.prefix, 30), seed: str(t.seed, 300), notes: str(t.notes, 2000) },
    credentials: { source: pick(cr.source, ['keychain', 'repo-env', 'other'], 'keychain'), note: str(cr.note, 1000) },
    comments: { maxWords: Math.max(0, Math.min(2000, Number(c.maxWords) || 0)), mention: pick(c.mention, ['none', 'assignee'], 'none'), disclose: str(c.disclose, 200), style: str(c.style, 2000) },
    preMerge: { where: pick(pm.where, ['none', 'preview', 'local'], 'none'), previewUrl: str(pm.previewUrl, 300), codeRepos: list(pm.codeRepos, 6).map((r) => str(r, 1000)).filter(Boolean), start: str(pm.start, 300) },
    github: { prComments: !!x.github?.prComments },
  };
}

function clean(p, old = {}) {
  const wf = p.workflow ?? {};
  const out = {
    id: old.id ?? crypto.randomBytes(5).toString('hex'),
    createdAt: old.createdAt ?? new Date().toISOString(),
    name: str(p.name, 80) || str(p.jira?.projectKey, 20) || 'Project',
    repo: str(p.repo, 1000),
    jira: { site: str(p.jira?.site, 200).replace(/^https?:\/\//, '').replace(/\/.*$/, ''), email: str(p.jira?.email, 200), projectKey: str(p.jira?.projectKey, 30).toUpperCase() },
    workflow: {
      trigger: list(wf.trigger, 10).map((s) => str(s, 80)).filter(Boolean),
      types: list(wf.types, 20).map((s) => str(s, 80)).filter(Boolean),
      assignedTo: ['anyone', 'me'].includes(wf.assignedTo) || /^field:customfield_\d{1,8}$/.test(wf.assignedTo ?? '') ? wf.assignedTo : 'anyone',
      onPass: str(wf.onPass, 80) || null, onFail: str(wf.onFail, 80) || null,
      posting: wf.posting === 'auto' ? 'auto' : 'confirm',
      pollMinutes: Math.max(2, Math.min(120, Number(wf.pollMinutes) || 10)),
      jql: str(wf.jql, 2000), // the person's own pickup query; empty means the generated one
      name: str(wf.name, 60) || 'Test',
      posts: Object.fromEntries(Object.entries(cleanPosts(wf.posts, POSTS_ALL)).map(([k, v]) => [k, !!v])),
      environment: str(wf.environment, 40),
    },
    // stages besides the main one, in the order the person listed them; the first whose query finds a ticket takes it
    stages: list(p.stages, 8).map(cleanStage),
    practices: cleanPractices(p.practices),
    filters: list(p.filters, 20).map((f) => ({ name: str(f?.name, 60), jql: str(f?.jql, 2000) })).filter((f) => f.name && f.jql),
    environments: list(p.environments, 10).map((e) => ({ name: str(e?.name, 40), url: str(e?.url, 300), envFile: /^\.env[\w.-]*$/.test(str(e?.envFile, 80)) ? str(e.envFile, 80) : '' })).filter((e) => e.name && /^https?:\/\/\S+$/.test(e.url)),
    accounts: list(p.accounts, 20).map((a) => ({ label: str(a?.label, 60), username: str(a?.username, 200), env: str(a?.env, 40).toUpperCase().replace(/[^A-Z0-9_]/g, '_') })).filter((a) => a.label && a.username),
    team: list(p.team, 2000).map((t) => ({ accountId: str(t?.accountId, 100), name: str(t?.name, 120), role: ['tester', 'developer', 'other'].includes(t?.role) ? t.role : 'other' })).filter((t) => t.accountId),
    agent: { model: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2'].includes(p.agent?.model) ? p.agent.model : 'claude-opus-5-5', budgetUsd: Number(p.agent?.budgetUsd) > 0 ? Math.max(1, Math.min(200, Number(p.agent.budgetUsd))) : 0, autonomy: pick(p.agent?.autonomy, ['supervised', 'auto', 'autonomous'], 'auto') },
    notes: str(p.notes, 4000),
    // the name the team uses for its test environment (Settings → Project); empty: the first environment's name
    testEnv: str(p.testEnv, 40),
    // Custom properties for integrations (platform API keys, hosts, flags). Secret values are kept in the vault, never here.
    properties: list(p.properties, 40).map((x) => { const secret = !!x?.secret; return { name: str(x?.name, 60).toUpperCase().replace(/[^A-Z0-9_]/g, '_').replace(/^[^A-Z_]+/, ''), description: str(x?.description, 300), secret, value: secret ? '' : str(x?.value, 2000) }; }).filter((x) => x.name),
  };
  // "Your team's rules and tools" (custom.js): a project without any has no such key, and its file stays as it was
  const custom = cleanCustom(p.custom); if (custom) out.custom = custom;
  out.accounts.forEach((a, i) => { if (!a.env) a.env = `TEST_ACCOUNT_${i + 1}`; });
  return out;
}

// Names a run's environment needs for itself.
const RESERVED = /^(ANTHROPIC_|CLAUDE_|ACHILLES_|ELECTRON_|NODE_|NPM_CONFIG_|TEST_LAB_)|^(PATH|HOME|USER|SHELL|TMPDIR|TEMP|TMP|PWD|LANG|DEBUG)$/;

function problems(p) {
  const out = [];
  if (!p.jira.site) out.push('The Jira site is missing');
  if (!p.jira.email) out.push('The Jira e-mail is missing');
  if (!p.jira.projectKey) out.push('No Jira project is chosen');
  if (!p.workflow.trigger.length && !p.workflow.jql) out.push('Choose the status where tickets wait for testing');
  const taken = new Set(p.accounts.flatMap((a) => [`${a.env}_USERNAME`, `${a.env}_PASSWORD`]));
  const seen = new Set();
  for (const x of p.properties ?? []) {
    if (RESERVED.test(x.name)) out.push(`The property name ${x.name} is used by Test Lab or the system; choose another`);
    else if (taken.has(x.name)) out.push(`The property name ${x.name} is already used by a test account`);
    else if (seen.has(x.name)) out.push(`The property name ${x.name} appears twice`);
    seen.add(x.name);
  }
  const allNames = new Set();
  for (const st of allStages(p)) {
    if (allNames.has(st.name.toLowerCase())) out.push(`Two stages are called "${st.name}"`);
    allNames.add(st.name.toLowerCase());
    if (st.id !== 'main' && !st.statuses.length && !st.jql) out.push(`Stage "${st.name}": choose the status it picks tickets up in, or write its query`);
    for (const to of [st.onPass, st.onFail]) if (to && p.practices.moves.never.includes(to)) out.push(`Stage "${st.name}" would move tickets to "${to}", which is on the never-touch list`);
  }
  const d = p.practices.defects;
  if (d.mode !== 'comment' && !d.issueType) out.push('Choose the issue type defects are filed as');
  if (p.practices.preMerge.where === 'preview') { const bad = previewUrlProblem(p.practices.preMerge.previewUrl); if (bad) out.push(bad); }
  for (const x of customProblems(p.custom ?? null)) out.push(`Your team's rules and tools: ${x.text}`);
  if (!p.repo) out.push('Choose the folder with the application or its tests');
  else { try { if (!fs.statSync(p.repo).isDirectory()) out.push('The project folder is not a folder'); } catch { out.push('The project folder does not exist'); } }
  return out;
}

// A project as it is read from the file: every field there, each with a value this Test Lab knows. A file written by
// hand, or by another version, may lack a block (no "agent": every run failed on it) or name something unknown (a model
// that is gone). clean() is the one place that knows the fields and their defaults, so a read fills them the way a
// save would; nothing is written until the person saves. What was replaced is named in `defaulted`, for Settings to say.
function filled(p, i) {
  let out; try { out = clean(p, { id: p.id ?? `p${i + 1}`, createdAt: p.createdAt ?? '' }); } catch { return p; }
  const had = p.agent?.model; if (had != null && had !== out.agent.model) out.defaulted = { model: String(had).slice(0, 80) };
  return out;
}

function createProjects({ file }) {
  const read = () => { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return { active: j.active ?? null, projects: Array.isArray(j.projects) ? j.projects.filter((p) => p && typeof p === 'object').map(filled) : [] }; } catch { return { active: null, projects: [] }; } };
  const write = (all) => { for (const p of all.projects) delete p.defaulted; fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(all, null, 2)); fs.renameSync(tmp, file); };
  return {
    all: () => read(),
    get: (id) => read().projects.find((p) => p.id === id) ?? null,
    active() { const a = read(); return a.projects.find((p) => p.id === a.active) ?? a.projects[0] ?? null; },
    save(input) {
      const all = read();
      const old = input.id ? all.projects.find((p) => p.id === input.id) : null;
      const p = clean(input, old ?? {});
      const bad = problems(p);
      if (bad.length) return { ok: false, problems: bad };
      if (old) all.projects[all.projects.indexOf(old)] = p; else all.projects.push(p);
      all.active = p.id; write(all);
      return { ok: true, project: p };
    },
    setActive(id) { const all = read(); if (all.projects.some((p) => p.id === id)) { all.active = id; write(all); } },
    remove(id) { const all = read(); all.projects = all.projects.filter((p) => p.id !== id); if (all.active === id) all.active = all.projects[0]?.id ?? null; write(all); },
  };
}

// Settings changes one part of a project at a time: the fields it may set, laid over the stored project. Everything else
// stays as stored. An account keeps its environment-variable name (its password is stored under it); a new one is named
// after its label, never with a name in use, so it cannot pick up another account's password.
function patched(p, x = {}) {
  const pr = cleanPractices(p.practices); const wf = { ...p.workflow };
  for (const k of ['onPass', 'onFail', 'pollMinutes']) if (x[k] !== undefined) wf[k] = x[k];
  const out = { ...p, workflow: wf, practices: { ...pr, defects: { ...pr.defects }, moves: { ...pr.moves }, testData: { ...pr.testData } } };
  if (x.agent) { const a = x.agent; out.agent = { ...p.agent, ...(a.model !== undefined ? { model: a.model } : {}), ...(a.budgetUsd !== undefined ? { budgetUsd: a.budgetUsd } : {}), ...(a.autonomy !== undefined ? { autonomy: a.autonomy } : {}) }; }
  if (x.defects) for (const k of ['mode', 'issueType', 'linkType']) if (x.defects[k] !== undefined) out.practices.defects[k] = x.defects[k];
  if (x.testData) for (const k of ['mode', 'seed']) if (x.testData[k] !== undefined) out.practices.testData[k] = x.testData[k];
  if (Array.isArray(x.never)) out.practices.moves.never = x.never;
  if (Array.isArray(x.environments)) out.environments = x.environments;
  if (Array.isArray(x.accounts)) out.accounts = nameAccounts(x.accounts);
  return out;
}
const envName = (v) => String(v ?? '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(?=\d)/, 'ACCOUNT_').slice(0, 36);
function nameAccounts(list) {
  const used = new Set(list.map((a) => envName(a?.env)).filter(Boolean)); const seen = new Set();
  return list.map((a) => {
    let env = envName(a?.env);
    if (!env || seen.has(env)) { const base = envName(a?.label) || 'TEST_ACCOUNT'; env = base; for (let n = 2; used.has(env); n += 1) env = `${base}_${n}`; }
    used.add(env); seen.add(env);
    return { label: a?.label, username: a?.username, env };
  });
}

// The JQL the pipeline polls with, from the workflow the person confirmed.
function generatedJql(p) {
  const q = (s) => `"${String(s).replace(/["\\]/g, '')}"`;
  const parts = [`project = ${q(p.jira.projectKey)}`, `status in (${p.workflow.trigger.map(q).join(', ')})`];
  if (p.workflow.types.length) parts.push(`issuetype in (${p.workflow.types.map(q).join(', ')})`);
  if (p.workflow.assignedTo === 'me') parts.push('assignee = currentUser()');
  else if (/^field:customfield_(\d+)$/.test(p.workflow.assignedTo)) parts.push(`cf[${p.workflow.assignedTo.match(/(\d+)$/)[1]}] = currentUser()`);
  return `${parts.join(' AND ')} ORDER BY updated ASC`;
}

// The vault name of a Jira token for one site and e-mail.
const tokenName = (site, email) => `jira:${String(site).toLowerCase()}:${String(email).toLowerCase()}`.replace(/[^a-z0-9:_.-]/g, '_').slice(0, 120);

const triggerJql = (p) => p.workflow.jql || generatedJql(p);

// Every stage the project has, the main one first, in one shape.
function allStages(p) {
  const wf = p.workflow;
  return [{ id: 'main', name: wf.name || 'Test', purpose: 'test', statuses: wf.trigger, types: wf.types, subtasks: false, jql: wf.jql, onPass: wf.onPass, onFail: wf.onFail, posts: wf.posts ?? POSTS_ALL, here: true, environment: wf.environment ?? '', instructions: '' }, ...(p.stages ?? [])];
}
// The query one stage polls with. The never-touch statuses and the skip label are excluded from every query.
function stageJql(p, st) {
  const q = (s) => `"${String(s).replace(/["\\]/g, '')}"`;
  const pr = p.practices ?? cleanPractices();
  let base;
  if (st.id === 'main') base = triggerJql(p).replace(/\s+ORDER BY[\s\S]*$/i, '');
  else if (st.jql) base = st.jql.replace(/\s+ORDER BY[\s\S]*$/i, '');
  else {
    const parts = [`project = ${q(p.jira.projectKey)}`, `status in (${st.statuses.map(q).join(', ')})`];
    if (st.types.length) parts.push(`issuetype in (${st.types.map(q).join(', ')})`);
    if (p.workflow.assignedTo === 'me') parts.push('assignee = currentUser()');
    else if (/^field:customfield_(\d+)$/.test(p.workflow.assignedTo)) parts.push(`cf[${p.workflow.assignedTo.match(/(\d+)$/)[1]}] = currentUser()`);
    base = parts.join(' AND ');
  }
  const extra = [];
  if (pr.moves.never.length) extra.push(`status not in (${pr.moves.never.map(q).join(', ')})`);
  if (pr.moves.skipLabel) extra.push(`(labels is EMPTY OR labels not in (${q(pr.moves.skipLabel)}))`);
  return `${extra.length ? `(${base}) AND ${extra.join(' AND ')}` : base} ORDER BY updated ASC`;
}

// what the lanes, hints and messages call the project's test environment
const testEnvName = (p) => String(p?.testEnv ?? '').trim() || p?.environments?.find((e) => e?.name)?.name || 'test env';

module.exports = { testEnvName, createProjects, patched, clean, problems, previewUrlProblem, triggerJql, generatedJql, tokenName, allStages, stageJql, cleanPractices, PURPOSES };
