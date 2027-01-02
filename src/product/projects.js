// What a team told the workflow builder: one project per Jira project and repository. No secrets live here;
// passwords and tokens are in the vault under names this file only refers to.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createSafeFile, plain } = require('./safe-file'); const { hasSecrets, hostsOf, openPlaces } = require('./places'); const { createSealed, REFUSED } = require('./seal');
const { cleanCustom, customProblems } = require('./custom'); const { isFull, notFull, folderOf } = require('../full-path');

// Nothing over its limit is cut: a query that lost its end picks up the tickets it excluded, and a row left out is gone
// without a word. It is kept whole here and named in "over", and save() refuses it with that reason.
let over = null; // while a save looks: what is over its limit, a sentence each
const many = (n) => n.toLocaleString('en');
const tooLong = (what, v, max) => `${what} has ${many(v.length)} characters; at most ${many(max)} are taken`;
const str = (v, max = 300, what = `"${String(v).slice(0, 40)}…"`) => { const s = typeof v === 'string' ? v.trim() : ''; if (over && s.length > max) over.push(tooLong(what, s, max)); return s; };
const list = (v, max = 50, what = 'A list') => { const l = Array.isArray(v) ? v : []; if (over && l.length > max) over.push(`${what}: there are ${many(l.length)}; at most ${many(max)} are taken`); return l; };
const overIn = (fn) => { over = []; try { fn(); return [...new Set(over)]; } finally { over = null; } };
const short = (x) => { const s = String(x ?? '').trim(); return s.length > 40 ? `${s.slice(0, 40)}…` : s; };
const JQL_MAX = 2000; const jqlProblem = (jql) => { const s = String(jql ?? '').trim(); return s.length > JQL_MAX ? `${tooLong('The query', s, JQL_MAX)}. It was not cut: a query without its end finds other tickets.` : null; };
const pick = (v, allowed, dflt) => (allowed.includes(v) ? v : dflt);
const names = (v, n = 20, what = undefined) => list(v, n, what).map((x) => str(x, 80)).filter(Boolean);
// A preview address is one web address; {number} and {branch} are filled in per pull request.
const PREVIEW_URL = /^https?:\/\/\S+$/;
const previewUrlProblem = (url) => (!url ? 'Give the address pattern of the preview environments (Settings → Project → Preview address)'
  : PREVIEW_URL.test(url) ? null
  : `The preview address must be one web address starting with http:// or https://, with no spaces, such as https://pr-{number}.preview.example.com. It is now "${url}". Put notes about other environments in "What you tell every run"`);

// What a stage is for. The run brief for each lives in pipeline.js.
const PURPOSES = ['prepare', 'pre-merge', 'test', 'confirm', 'signoff', 'custom'];
// What one stage may send out, each after the approval: a comment, defects, a status move, a pull-request comment.
const cleanPosts = (x, dflt) => ({ comment: x?.comment ?? dflt.comment, defects: x?.defects ?? dflt.defects, move: x?.move ?? dflt.move, pr: x?.pr ?? dflt.pr });
const POSTS_ALL = { comment: true, defects: true, move: true, pr: false };

// What Test Lab may do on its own, without asking: one switch per action, all off unless the person turned it on.
//   workflow.permissions = { defects, comment, move, pr: true | false, since: { <action>: when it was turned on } }
// "posts" says WHAT a stage sends; a permission only says whether Test Lab asks first. It never adds to "posts".
// since: a permission covers what is drafted from then on, never what was already waiting.
// The old workflow.posting ('confirm' | 'auto') becomes all off, whatever it said: an upgrade never turns a switch on. A
// project that posted automatically is named once, so the person can turn on what they want.
const ACTIONS = ['defects', 'comment', 'move', 'pr'];
// routine: Test Lab answers a run's few routine questions while auto pick-up is on (routine.js). It posts nothing and gives none of
// the four above. Kept the same way, sealed, and written only while it is on, so a project without it reads as before.
const SWITCHES = [...ACTIONS, 'routine'];
function cleanPermissions(x) {
  const out = Object.fromEntries(ACTIONS.map((a) => [a, x?.[a] === true])); out.since = {};
  for (const a of ACTIONS) if (out[a]) { const at = x.since?.[a]; if (typeof at === 'string' && !Number.isNaN(Date.parse(at))) out.since[a] = at; else out[a] = false; } // on since when is unknown: off
  if (x?.routine === true && typeof x.since?.routine === 'string' && !Number.isNaN(Date.parse(x.since.routine))) { out.routine = true; out.since.routine = x.since.routine; }
  return out;
}
// A change the person made: only the named switches move; one that was already on keeps its date.
function changePermissions(was, change, at = new Date().toISOString()) {
  const next = cleanPermissions(was);
  for (const a of SWITCHES) if (typeof change?.[a] === 'boolean') { if (change[a] && !next[a]) next.since[a] = at; if (!change[a]) delete next.since[a]; next[a] = change[a]; if (a === 'routine' && !change[a]) delete next.routine; }
  return next;
}
// Whether Test Lab may do this now, on its own, with something made at madeAt.
function mayAlone(p, action, madeAt) {
  const x = p?.workflow?.permissions;
  if (x?.[action] !== true) return false;
  return Date.parse(madeAt) >= Date.parse(x.since?.[action]);
}
// Whether a question asked at askedAt may be answered with its fixed default.
const routineOn = (p, askedAt) => mayAlone(p, 'routine', askedAt);
// The setting in plain words, for the agents and the coordinator's file: what goes out without the person's approval.
const ACTION_WORDS = { defects: 'create bug tickets (each one independently confirmed)', comment: 'post comments on tickets (with their evidence)', move: 'move tickets', pr: 'comment on pull requests' };
function permissionText(p) {
  const x = p?.workflow?.permissions ?? {}; const inComment = p?.practices?.defects?.mode === 'comment'; const none = inComment && !p.practices.defects.issueType; /* (without a type no proposed bug can be filed: nothing is promised) */ const on = ACTIONS.filter((a) => x[a] === true && !(a === 'defects' && none)); const off = ACTIONS.filter((a) => x[a] !== true && !(a === 'defects' && none));
  const say = (l) => l.map((a) => (a === 'defects' && inComment ? 'create tickets for bugs the coordinator proposes (each one independently confirmed)' : ACTION_WORDS[a])).join(', ');
  return `${on.length ? `Test Lab may do these on its own, without asking the owner: ${say(on)}.` : 'Test Lab does nothing in Jira or GitHub on its own.'}${off.length ? ` It waits for the owner's approval to: ${say(off)}.` : ''}${inComment ? ' The bugs a run finds go in the comment here; no tickets are made for them.' : ''}${none ? ' A bug cannot be proposed as a ticket until the owner chooses the issue type for bugs under Settings → Project.' : ''} A draft or bug its checks flag always waits.`;
}

// Comments on pull requests, on or off for the project: where no stage sends one yet, the main one does from then on.
function sendPrs(p, on) {
  const some = [p.workflow, ...(p.stages ?? [])].some((s) => s.posts?.pr);
  return { ...p, workflow: on && !some ? { ...p.workflow, posts: { ...p.workflow.posts, pr: true } } : p.workflow, practices: { ...p.practices, github: { ...p.practices.github, prComments: !!on } } };
}
const sendsPrs = (p) => !!p.practices.github?.prComments && [p.workflow, ...(p.stages ?? [])].some((s) => s.posts?.pr);

// The project with "report bugs in the comment" changed to tickets, the person's choice: of the type it already names, or
// of Jira's own bug type. types: the project's issue types, [{ type, subtask }].
function asTickets(p, types) {
  const d = p.practices.defects; const at = types.find((t) => t.type === d.issueType) ?? (d.issueType ? null : types.find((t) => !t.subtask && /^(bug|defect)s?$/i.test(t.type)));
  if (!at) return { ok: false, error: `${d.issueType ? `Jira has no issue type "${d.issueType}" in this project` : 'Jira has no "Bug" issue type in this project'}. Choose the type under Settings → Project.` };
  const some = [p.workflow, ...(p.stages ?? [])].some((s) => s.posts?.defects); // no stage sends bugs: the main one does from now on
  return { ok: true, project: { ...p, workflow: some ? p.workflow : { ...p.workflow, posts: { ...p.workflow.posts, defects: true } }, practices: { ...p.practices, defects: { ...d, mode: at.subtask ? 'subtask' : 'issue', issueType: at.type } } } };
}

// A stage's id as this Test Lab keeps it. In a file written by hand it can be one that does not fit, none, or one that two
// stages have. Such a stage gets an id worked out from what stands there, the same at every read, so that its tickets stay its
// own until a save writes it down; the order of the stages plays no part in it.
const fits = (id) => typeof id === 'string' && /^[a-z0-9]{2,12}$/.test(id) && id !== 'main';
const worked = (id) => /^s[0-9a-f]{11}$/.test(String(id)); // such an id (one made in the setup is shorter)
function steadyIds(rows) {
  const used = new Set(); const out = rows.map((x) => (x && typeof x === 'object' ? x : {})); const twice = (id) => out.filter((y) => y.id === id).length > 1; const left = out.filter((x) => !(fits(x.id) && !twice(x.id) && used.add(x.id))); if (!left.length) return out;
  const said = (x) => (x.id == null || String(x.id) === '' ? null : String(x.id)); const name = (x) => String(x.name ?? '').trim();
  const keys = [(x) => (said(x) === null ? null : [said(x)]), (x) => [said(x), name(x)], (x) => [said(x), name(x), x.statuses ?? null, x.jql ?? null]].map((f) => (x) => { const k = f(x); return k && JSON.stringify(k); });
  const own = new Map(); for (const x of left) { const k = keys.map((f) => f(x) && left.filter((y) => f(y) === f(x)).length === 1 && f(x)).find(Boolean) || keys[2](x); let id; let n = 0; do id = `s${crypto.createHash('sha256').update(n ? `${k} ${n}` : k).digest('hex').slice(0, 11)}`; while (used.has(id) && (n += 1)); used.add(id); own.set(x, id); }
  return out.map((x) => (own.has(x) ? { ...x, id: own.get(x) } : x));
}
// whether Jira can be asked for this stage's tickets: it has a status or a query of its own
const asksJira = (st) => !!(st.jql || st.statuses?.length); const noQuery = (st) => `Stage "${st.name}": choose the status it picks tickets up in, or write its query`;

// (one without an id is new, made in the setup: never the id of one that was taken out, whose tickets and drafts it would get)
function cleanStage(x, i) {
  const purpose = pick(x?.purpose, PURPOSES, 'custom'); const of = `Stage "${String(x?.name ?? '').trim().slice(0, 60) || i + 2}"`;
  return {
    id: fits(x?.id) ? x.id : `s${i + 1}${crypto.randomBytes(2).toString('hex')}`,
    name: str(x?.name, 60, 'The name of a stage') || `Stage ${i + 2}`, purpose,
    statuses: names(x?.statuses, 10, `${of}, its statuses`), types: names(x?.types, 20, `${of}, its issue types`), subtasks: !!x?.subtasks,
    jql: str(x?.jql, JQL_MAX, `The query of ${of.replace(/^S/, 's')}`), onPass: str(x?.onPass, 80) || null, onFail: str(x?.onFail, 80) || null,
    posts: Object.fromEntries(Object.entries(cleanPosts(x?.posts, purpose === 'prepare' ? { comment: false, defects: false, move: false, pr: false } : POSTS_ALL)).map(([k, v]) => [k, !!v])),
    here: x?.here !== false, environment: str(x?.environment, 40, `${of}, its environment`), instructions: str(x?.instructions, 2000, `What ${of.replace(/^S/, 's')} is told`),
  };
}

function cleanPractices(x = {}) {
  const d = x.defects ?? {}; const m = x.moves ?? {}; const t = x.testData ?? {}; const c = x.comments ?? {}; const cr = x.credentials ?? {}; const pm = x.preMerge ?? {}; if (over && Number(c.maxWords) > 2000) over.push('A comment can be limited to at most 2,000 words');
  return {
    // how the team reports a defect: inside the comment, as a sub-task of the ticket, or as its own linked issue
    defects: { mode: pick(d.mode, ['comment', 'subtask', 'issue'], 'comment'), issueType: str(d.issueType, 60, 'The issue type for bugs'), linkType: str(d.linkType, 60, 'The link type of bugs') || 'Relates', labels: names(d.labels, 10, 'Labels of bugs').map((l) => l.replace(/\s+/g, '-')), template: str(d.template, 3000, 'The format of a bug'), attach: d.attach !== false },
    // statuses Test Lab never picks up, comments on or moves, and a label that keeps a ticket out
    moves: { never: names(m.never, 30, 'Never-touch statuses'), skipLabel: str(m.skipLabel, 60, 'The label that keeps a ticket out').replace(/\s+/g, '-') },
    testData: { mode: pick(t.mode, ['existing', 'create-cleanup', 'create-keep', 'seed'], 'create-cleanup'), prefix: str(t.prefix, 30, 'The prefix of test data'), seed: str(t.seed, 300, 'The seed command'), notes: str(t.notes, 2000, 'What is said about test data') },
    credentials: { source: pick(cr.source, ['keychain', 'repo-env', 'other'], 'keychain'), note: str(cr.note, 1000, 'What is said about sign-ins') },
    comments: { maxWords: Math.max(0, Math.min(2000, Number(c.maxWords) || 0)), mention: pick(c.mention, ['none', 'assignee'], 'none'), disclose: str(c.disclose, 200, 'The line at the end of comments'), style: str(c.style, 2000, 'The style of comments') },
    preMerge: { where: pick(pm.where, ['none', 'preview', 'local'], 'none'), previewUrl: str(pm.previewUrl, 300, 'The preview address'), codeRepos: list(pm.codeRepos, 6, 'Folders with the code').map((r) => folderOf(str(r, 1000))).filter(Boolean), start: str(pm.start, 300, 'The start command') },
    github: { prComments: !!x.github?.prComments },
  };
}

// A Jira site and an e-mail as a person pastes them: the host of a whole link, without the spaces around it
// (the port a browser leaves out, and the dot a full host name may end in, name the same site)
const siteOf = (x) => { const s = String(x ?? '').trim().slice(0, 2000); return s.replace(/^https?:\/\//i, '').replace(/[/?#].*$/, '').trim().toLowerCase().replace(/^http:/i.test(s) ? /:(?:443|80)$/ : /:443$/, '').replace(/\.+(?=$|:\d+$)/, ''); };
const emailOf = (x) => String(x ?? '').trim();

// The models a project can choose; the first is a new project's. One from before a choice was stored, or whose stored
// model is not known here, goes on with the one it has been running on.
const MODELS = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5'];

// A property's name as the runs get it
const propName = (x) => str(x?.name, 60, `The property name "${short(x?.name)}"`).toUpperCase().replace(/[^A-Z0-9_]/g, '_').replace(/^[^A-Z_]+/, '');

// permissions come only from the store below (what the person set), never from the project that is handed in
function clean(p, old = {}, permissions = null) {
  const wf = p.workflow ?? {}; 
  const out = {
    id: old.id ?? crypto.randomBytes(5).toString('hex'),
    createdAt: old.createdAt ?? new Date().toISOString(),
    name: str(p.name, 80, 'The name of the project') || str(p.jira?.projectKey, 30) || 'Project',
    repo: str(p.repo, 1000, 'The project folder'),
    jira: { site: str(siteOf(p.jira?.site), 200, 'The Jira site'), email: str(emailOf(p.jira?.email), 200, 'The Jira e-mail'), projectKey: str(p.jira?.projectKey, 30).toUpperCase() },
    workflow: {
      trigger: list(wf.trigger, 10, 'Statuses where tickets wait for testing').map((s) => str(s, 80)).filter(Boolean),
      types: list(wf.types, 20, 'Issue types to pick up').map((s) => str(s, 80)).filter(Boolean),
      assignedTo: ['anyone', 'me'].includes(wf.assignedTo) || /^field:customfield_\d{1,8}$/.test(wf.assignedTo ?? '') ? wf.assignedTo : 'anyone',
      onPass: str(wf.onPass, 80) || null, onFail: str(wf.onFail, 80) || null,
      permissions: cleanPermissions(permissions),
      pollMinutes: Math.max(2, Math.min(120, Number(wf.pollMinutes) || 10)),
      jql: str(wf.jql, JQL_MAX, 'The pickup query'), // the person's own pickup query; empty means the generated one
      name: str(wf.name, 60, 'The name of the main stage') || 'Test',
      posts: Object.fromEntries(Object.entries(cleanPosts(wf.posts, POSTS_ALL)).map(([k, v]) => [k, !!v])),
      environment: str(wf.environment, 40, 'The environment of the main stage'),
    },
    // stages besides the main one, in the order the person listed them; the first whose query finds a ticket takes it
    stages: list(p.stages, 8, 'Stages').map(cleanStage),
    practices: cleanPractices(p.practices),
    filters: list(p.filters, 20, 'Saved filters').map((f) => ({ name: str(f?.name, 60, `The filter name "${short(f?.name)}"`), jql: str(f?.jql, JQL_MAX, `The query of the filter "${short(f?.name)}"`) })).filter((f) => f.name && f.jql),
    environments: list(p.environments, 10, 'Environments').map((e) => ({ name: str(e?.name, 40, `The environment name "${short(e?.name)}"`), url: str(e?.url, 300, `The address of the environment "${short(e?.name)}"`), envFile: /^\.env[\w.-]*$/.test(String(e?.envFile ?? '').trim()) ? str(e.envFile, 80, `The file of the environment "${short(e?.name)}"`) : '' })).filter((e) => e.name && /^https?:\/\/\S+$/.test(e.url)),
    accounts: list(p.accounts, 20, 'Test accounts').map((a) => ({ label: str(a?.label, 60, `The account name "${short(a?.label)}"`), username: str(a?.username, 200, `The user name of the account "${short(a?.label)}"`), env: str(a?.env, 40, `The variable name of the account "${short(a?.label)}"`).toUpperCase().replace(/[^A-Z0-9_]/g, '_') })).filter((a) => a.label && a.username),
    // (read from Jira, not typed: the first 2,000 people, their names as far as they are shown)
    team: list(p.team, Infinity).slice(0, 2000).map((t) => ({ accountId: str(t?.accountId, Infinity), name: str(t?.name, Infinity).slice(0, 120), role: ['tester', 'developer', 'other'].includes(t?.role) ? t.role : 'other' })).filter((t) => t.accountId),
    agent: { model: MODELS.includes(p.agent?.model) ? p.agent.model : old.id ? 'claude-opus-5-5' : MODELS[0], budgetUsd: Number(p.agent?.budgetUsd) > 0 ? Math.max(1, Math.min(200, Number(p.agent.budgetUsd))) : 0, autonomy: pick(p.agent?.autonomy, ['supervised', 'auto', 'autonomous'], 'auto') },
    notes: str(p.notes, 4000, 'What you tell every run'),
    // the name the team uses for its test environment (Settings → Project); empty: the first environment's name
    testEnv: str(p.testEnv, 40, 'The test environment name'),
    // Custom properties for integrations (platform API keys, hosts, flags). Secret values are kept in the vault, never here.
    properties: list(p.properties, 40, 'Custom properties').map((x) => { const secret = !!x?.secret; return { name: propName(x), description: str(x?.description, 300, `The description of ${short(x?.name)}`), secret, value: secret ? '' : str(x?.value, 2000, `The value of ${short(x?.name)}`) }; }).filter((x) => x.name),
  };
  // "Advanced: plugins and checks" (custom.js): a project without any has no such key, and its file stays as it was
  const custom = cleanCustom(p.custom); if (custom) out.custom = custom;
  out.accounts.forEach((a, i) => { if (!a.env) a.env = `TEST_ACCOUNT_${i + 1}`; });
  return out;
}

// Names a run's environment needs for itself.
const RESERVED = /^(ANTHROPIC_|CLAUDE_|ACHILLES_|ELECTRON_|NODE_|NPM_CONFIG_|TEST_LAB_)|^(PATH|HOME|USER|SHELL|TMPDIR|TEMP|TMP|PWD|LANG|DEBUG)$/;

const RULES_SAY = 'Advanced: plugins and checks: ';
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
    if (st.id !== 'main' && !asksJira(st)) out.push(noQuery(st));
    for (const to of [st.onPass, st.onFail]) if (to && p.practices.moves.never.includes(to)) out.push(`Stage "${st.name}" would move tickets to "${to}", which is on the never-touch list`);
  }
  const d = p.practices.defects;
  if (d.mode !== 'comment' && !d.issueType) out.push('Choose the issue type defects are filed as');
  if (p.practices.preMerge.where === 'preview') { const bad = previewUrlProblem(p.practices.preMerge.previewUrl); if (bad) out.push(bad); }
  for (const x of customProblems(p.custom ?? null)) out.push(`${RULES_SAY}${x.text}`);
  if (!p.repo) out.push('Choose the folder with the application or its tests');
  else if (!isFull(p.repo)) out.push(`The project folder ${notFull(p.repo)}. Which folder it means is not known: choose it again`);
  else { try { if (!fs.statSync(p.repo).isDirectory()) out.push('The project folder is not a folder'); } catch { out.push('The project folder does not exist'); } }
  return out;
}

// A project as it is read from the file: every field there, each with a value this Test Lab knows. A file written by
// hand, or by another version, may lack a block (no "agent": every run failed on it) or name something unknown (a model
// that is gone). clean() is the one place that knows the fields and their defaults, so a read fills them the way a
// save would; nothing is written until the person saves. What was replaced is named in `defaulted`, for Settings to say.
// permissions: what the seal and the file say together (below); a file that says more gives nothing.
// open: the team's rules in the file are not the ones the person confirmed (below); null when they are.
const idOf = (p, i) => p.id ?? `p${i + 1}`;
function filled(p, i, permissions, open = null, unread = null) {
  // (a part nothing can be read from, "practices": null, counts as not there. The row as it stands is never handed on: it can hold a secret somebody wrote into it)
  const old = { id: idOf(p, i), createdAt: p.createdAt ?? '' }; const read = (x) => clean(Array.isArray(x.stages) ? { ...x, stages: steadyIds(x.stages) } : x, old, permissions);
  let out; try { out = read(p); } catch { out = read(Object.fromEntries(Object.entries(p).filter(([k, v]) => { try { read({ [k]: v }); return true; } catch { return false; } }))); }
  if (open) out.customOpen = open; if (unread) out.permissionsUnread = unread;
  // an environment whose address is none (another program wrote it without https://, say) is not among them: said by its name, for
  // a stage that names no environment would test on the others alone. (One without any address never was one)
  const spoilt = (Array.isArray(p.environments) ? p.environments : []).map((e) => ({ name: String(e?.name ?? '').trim().slice(0, 40), url: String(e?.url ?? '').trim() })).filter((e) => e.name && e.url && !/^https?:\/\/\S+$/.test(e.url) && !out.environments.some((x) => x.name === e.name));
  if (spoilt.length) out.envsSpoilt = spoilt.map((e) => ({ ...e, url: short(e.url) }));
  const had = p.agent?.model; if (had != null && had !== out.agent.model) out.defaulted = { model: String(had).slice(0, 80) };
  return out;
}

// seal: where the person's permissions are kept out of reach of anything that can write a file ({ get(id), set(id, text),
// delete(id) }; the app uses the keychain-backed vault). projects.json shows them too, but a switch counts as on only
// when both say so: editing the file gives Test Lab no permission. Without a seal the file is taken.
// rulesSeal: the same for the team's rules and tools ("custom"), which can start programs and loosen what a run may do:
// what the person saved in Settings is kept there as it was. Rules that are not the same any more, in any direction (one
// taken away loosens too), are "open": nothing starts and nothing is posted by them until the person has looked.
// placesSeal: the addresses runs sign in at, as the person confirmed them (places.js): { project, hosts }.
function createProjects({ file, seal = null, rulesSeal = null, placesSeal = null }) {
  const store = createSafeFile({ file, what: 'the list of projects', ok: (j) => plain(j) && Array.isArray(j.projects), space: 2 });
  // the file's own rows, as they stand there: what is not changed is written back like that, with whatever a read of it does
  // not take or puts something else for. Never the cleaned ones (read(), below) of a project nobody changed.
  const raw = () => { const j = store.read(); return { ...j, active: j?.active ?? null, projects: (j?.projects ?? []).filter((p) => p && typeof p === 'object') }; };
  // (one thing is put back: never-touch statuses and the skip label edited in the file while Test Lab runs, see moves below)
  const write = (all) => { all.projects.forEach((p, i) => { const m = moves.get(idOf(p, i)); if (m && JSON.stringify(cleanPractices(p.practices ?? {}).moves) !== JSON.stringify(m)) p.practices = { ...p.practices, moves: { ...(plain(p.practices?.moves) ? p.practices.moves : {}), ...structuredClone(m) } }; }); store.write(all); };
  const rowOf = (all, id) => all.projects.findIndex((p, i) => idOf(p, i) === id);
  // A project as it is saved. permissionsUnread: what the file says about permissions while the seal could not be read. They
  // count as off, but what is written is what was there: only the seal decides, and it can again once the keychain gives it.
  // was: its row in the file; seen: what a read of that row gave. What the person did not change stays as it stands in the
  // file, also where the read put something else for it: a field this Test Lab does not know, in the project, in a part of it
  // or in an entry of a list, a value it does not take, and an entry no read takes (an environment without an address, say).
  // A model it does not know is named in Settings (defaulted) and gives way to the one that is shown there. The permissions
  // are the seal's, and a stage's id is the one its tickets know (one that does not fit is given by what else stands there).
  // What the file leaves empty is filled (an account's variable name goes by its place, which can change).
  const alike = (a, b) => JSON.stringify(a) === JSON.stringify(b); const OWN = ['agent.model', 'workflow.permissions', 'stages[].id'];
  const ENTRY = { stages: 'id', environments: 'name', accounts: 'env', filters: 'name', properties: 'name', team: 'accountId' };
  const kept = (now, seen, was, at = '') => {
    if (was == null || was === '' || OWN.includes(at)) return now;
    if (!plain(now) || !plain(was)) return alike(now, seen) ? was : now;
    const from = plain(seen) ? seen : {}; const out = {};
    for (const k of Object.keys(now)) { const to = at ? `${at}.${k}` : k; out[k] = ENTRY[to] && Array.isArray(was[k]) ? keptList(k, now[k], from[k] ?? [], was[k]) : kept(now[k], from[k], was[k], to); }
    for (const k of Object.keys(was)) if (!(k in now) && !(k in from)) out[k] = was[k];
    return out;
  };
  // An entry is the one it was by its name (or id), or, renamed, by its place and something else that is the same
  const keptList = (k, now, seen, was) => {
    const bad = LISTS.includes(k) ? was.filter((x) => !fits(k, x)) : []; const not = bad.filter((x) => k !== 'environments' || !now.some((y) => y.name === String(x?.name ?? '').trim())); /* (an environment the person has put right takes the place of the spoilt one) */ const taken = was.filter((x) => !bad.includes(x)); const id = ENTRY[k];
    if (taken.length !== seen.length) return [...now, ...not];
    const by = new Map(seen.map((x, i) => [x[id], i])); const named = new Set(now.map((x) => by.get(x[id])));
    return [...now.map((x, i) => { const n = by.get(x[id]) ?? (now.length === seen.length && !named.has(i) && Object.keys(x).some((f) => typeof x[f] === 'string' && x[f] && x[f] === seen[i][f]) ? i : -1); if (n < 0) return x; const y = kept(x, seen[n], taken[n], `${k}[]`); return k === 'properties' && x.secret !== seen[n].secret ? { ...y, value: x.value } : y; }), ...not]; // (what stands in the file for a secret one is not used, and is none of an open one's)
  };
  const LISTS = ['environments', 'accounts', 'filters', 'properties', 'team']; const fits = (k, x) => (k === 'team' ? !!str(x?.accountId, Infinity) : clean({ [k]: [x] }, { id: 'x', createdAt: '' })[k].length > 0); // (a team has up to 2,000 people)
  const asRow = ({ defaulted, customOpen, placesOpen, envsSpoilt, permissionsUnread: said, ...p }, was = {}, seen = {}) => kept(said ? { ...p, workflow: { ...p.workflow, permissions: said } } : p, seen, was);
  const sealed = seal && createSealed(seal, (x, id) => (x?.project === id ? cleanPermissions(x) : null)); // another project's seal counts for nothing
  const setSeal = (id, perms) => { if (!seal) return; seal.set(id, JSON.stringify({ ...perms, project: id })); sealed.put(id, cleanPermissions(perms)); };
  const both = (a, b) => cleanPermissions({ ...b, ...Object.fromEntries(SWITCHES.map((k) => [k, a[k] && b[k]])) });
  function permissionsOf(p, id) {
    const said = cleanPermissions(p.workflow?.permissions);
    if (!seal || !SWITCHES.some((a) => said[a])) return said; // all off: nothing to confirm (and no keychain read)
    return both(said, sealed.read(id).value ?? cleanPermissions(null));
  }
  const unreadOf = (p, id) => { const said = cleanPermissions(p.workflow?.permissions); return seal && SWITCHES.some((a) => said[a]) && sealed.read(id).refused ? said : null; };
  // The switches after a change by the person, sealed. While the seal cannot be read nothing can be turned on, and one that
  // is turned off is off in the file alone: sealed anew, the others would be lost. { perms, unread } or { error }
  function changed(old, id, change) {
    const was = old?.workflow.permissions; const perms = changePermissions(was, change); const on = SWITCHES.some((a) => perms[a] && !was?.[a]);
    if (old?.permissionsUnread && !on) return { perms, unread: changePermissions(old.permissionsUnread, change) };
    if (old?.permissionsUnread && !sealed.replaceable(id)) return { error: REFUSED };
    try { setSeal(id, perms); } catch (err) { if (on) return { error: err.message }; }
    return { perms, unread: null };
  }
  const rulesText = (custom) => { const c = cleanCustom(custom); return c ? JSON.stringify(c) : ''; };
  const rulesHash = (text) => crypto.createHash('sha256').update(text).digest('hex');
  // { text, custom } as the person confirmed them, null: nothing was; read from the seal once
  const confirmed = rulesSeal && createSealed(rulesSeal, (j, id) => (j?.project === id ? { text: rulesText(j.custom), custom: cleanCustom(j.custom) } : null));
  // (whether there is a seal is seen without the keychain: a project without rules never asks for it; one that cannot be read, or is another project's, confirms nothing)
  const rulesOf = (id) => (rulesSeal.has(id) ? confirmed.read(id).value ?? { text: null, custom: null } : null);
  // null, or { why: 'before' (never confirmed: from an earlier Test Lab, or written by hand) | 'changed' | 'removed' | 'unread' (the keychain does not give what was confirmed), was, hash }
  function openOf(p, id) {
    if (!rulesSeal) return null;
    const text = rulesText(p.custom); const was = rulesOf(id); if (was ? was.text === text : !text) return null;
    return { why: was && confirmed.read(id).refused ? 'unread' : !text ? 'removed' : was?.custom ? 'changed' : 'before', was: was?.custom ?? null, hash: rulesHash(text) };
  }
  function sealRules(id, custom) {
    if (!rulesSeal) return; const c = cleanCustom(custom);
    if (c) rulesSeal.set(id, JSON.stringify({ project: id, custom: c })); else if (rulesOf(id)) rulesSeal.delete(id);
    confirmed.put(id, c ? { text: rulesText(c), custom: c } : null);
  }
  const agreed = placesSeal && createSealed(placesSeal, (j, id) => (j?.project === id && Array.isArray(j.hosts) ? j.hosts.map(String) : null));
  // (a project without accounts and secret properties has nothing to hand over: it is asked nothing, and the keychain neither)
  const placesNow = (p, id) => (agreed && hasSecrets(p) ? openPlaces(p, agreed.read(id)) : null);
  // shownOpen: the addresses that waited for a yes since the last save or yes. The page may still hold one of them after another
  // program has written the next: a save that only brings it back is no yes to it.
  const shownOpen = new Map(); const sawOpen = (id, open) => { if (open) shownOpen.set(id, new Set([...(shownOpen.get(id) ?? []), ...open.list.map((x) => x.host)])); };
  const withPlaces = (p) => { const open = placesNow(p, p.id); sawOpen(p.id, open); if (open) p.placesOpen = open; else delete p.placesOpen; return p; };
  const sealPlaces = (id, hosts) => { placesSeal.set(id, JSON.stringify({ project: id, hosts })); agreed.put(id, hosts); };
  // A save by the person: an address they changed is theirs. One that already stood in the file without their yes, and that
  // this save leaves as it was, goes on waiting. With the first account or secret property they see them all: all are theirs.
  // What cannot be kept (no keychain) only leaves the question open.
  function savedPlaces(p, old) {
    if (!agreed || !hasSecrets(p)) return; const all = hostsOf(p); const was = agreed.fresh(p.id); const stood = old ? hostsOf(old) : [];
    const hosts = !old || !hasSecrets(old) ? all : all.filter((h) => was.value?.includes(h) || (!stood.includes(h) && !shownOpen.get(p.id)?.has(h))); shownOpen.delete(p.id); if (was.refused && !agreed.replaceable(p.id)) return;
    if (JSON.stringify(hosts) !== JSON.stringify(was.value ?? [])) try { sealPlaces(p.id, hosts); } catch (err) { console.error('addresses', err.message); }
  }
  // The never-touch statuses and the skip label as they were when Test Lab started, or as the person saved them since: an
  // edit of the file while Test Lab runs changes neither.
  const moves = new Map(); const movesOf = (p) => { if (!moves.has(p.id)) moves.set(p.id, structuredClone(p.practices?.moves ?? null)); const m = moves.get(p.id); return m ? { ...p, practices: { ...p.practices, moves: structuredClone(m) } } : p; };
  const read = () => { const all = raw(); return { ...all, projects: all.projects.map((p, i) => withPlaces(movesOf(filled(p, i, permissionsOf(p, idOf(p, i)), openOf(p, idOf(p, i)), unreadOf(p, idOf(p, i)))))) }; };
  const askAgain = []; // projects that posted automatically before there were permissions: the person is told once
  // Projects saved before there were permissions, once, when Test Lab starts: all off. A file made to look like one gains
  // nothing by it, with or without its seal.
  (function migrate() {
    const all = raw(); let changed = false;
    for (const [i, p] of all.projects.entries()) {
      if (p.workflow?.permissions && typeof p.workflow.permissions === 'object') continue;
      const { posting, ...workflow } = p.workflow ?? {}; const perms = cleanPermissions(null);
      p.workflow = { ...workflow, permissions: perms }; changed = true; if (posting === 'auto') askAgain.push({ id: idOf(p, i), name: p.name ?? 'A project' });
      try { setSeal(idOf(p, i), perms); } catch { /* no keychain now: the file alone holds them off */ }
    }
    if (changed) try { write(all); } catch (err) { console.error('projects', err.message); }
  }());
  // A value that was written by hand for a secret property: it stands in the file in plain text and is not used (a secret's
  // value is in the vault). Settings says so by the name; the value is only for what covers secrets. dropPlain: the person
  // typed the secret, it is in the vault now, so what stands in the file goes, from its copy too.
  const strings = (v) => (v && typeof v === 'object' ? Object.values(v).flatMap(strings) : v == null || v === '' ? [] : [String(v)]);
  const plainOf = (row) => (Array.isArray(row?.properties) ? row.properties : []).filter((x) => x?.secret && strings(x.value).length);
  return {
    inPlain(id) { const all = raw(); return plainOf(all.projects[rowOf(all, id)]).flatMap((x) => strings(x.value).map((value) => ({ name: propName(x), value }))); },
    dropPlain(id, name) { const all = raw(); const l = plainOf(all.projects[rowOf(all, id)]).filter((x) => propName(x) === name); if (!l.length) return; for (const x of l) x.value = ''; write(all); },
    askAgain, heard: store.heard, gap: store.gap,
    all: () => read(),
    get: (id) => read().projects.find((p) => p.id === id) ?? null,
    active() { const a = read(); return a.projects.find((p) => p.id === a.active) ?? a.projects[0] ?? null; },
    // permissions: the switches the person changed with this save ({ defects: true }); anything the project itself says
    // about permissions is ignored, so no other save can give one
    // rules: the person changed the team's rules with this save. Only then are they sealed, and never over a change they
    // have not looked at yet: any other save leaves an open question open
    save(input, { permissions = null, rules = false } = {}) {
      if (seal && input.id && permissions) sealed.fresh(input.id); if (rulesSeal && input.id && rules) confirmed.fresh(input.id);
      const all = raw(); const known = read().projects;
      const old = input.id ? known.find((p) => p.id === input.id) : null;
      const perms = changePermissions(old?.workflow.permissions, permissions);
      let p; let seen = {}; const had = old ? overIn(() => { seen = clean(old, old, perms); }) : []; // (what a file written by hand has over a limit stops no other change)
      const long = overIn(() => { p = clean(input, old ?? {}, perms); }).filter((x) => !had.includes(x)); // (a stage of the file without a status: it asks Jira for nothing and is named beside the tickets. It stops no other change)
      const stood = (old?.stages ?? []).filter((s) => !asksJira(s)).map((s) => s.id); const waits = p.stages.filter((s) => stood.includes(s.id) && !asksJira(s)).map(noQuery);
      // (one that is stored already is never used, and this setup may have no box for it: it stops no other change)
      const dirs = p.practices.preMerge.codeRepos.filter((d) => !isFull(d) && !old?.practices?.preMerge?.codeRepos?.includes(d)).map((d) => `Folder with the code: ${notFull(d)}`);
      // what was wrong before this save, and is just as wrong after it, is not this save's doing: it stops no other change
      // (LAB-D379). Two are asked for all the same: the project folder, without which nothing runs and which Settings offers
      // to choose at that place; and the team's rules when they are what is saved, for a save of them is the person's yes
      const stands = old ? problems(old).filter((x) => !/^(?:The project folder |Choose the folder )/.test(x) && !(rules && x.startsWith(RULES_SAY))) : [];
      const bad = [...long, ...dirs, ...problems(p).filter((x) => !waits.includes(x) && !stands.includes(x))];
      if (bad.length) return { ok: false, problems: bad };
      let unread = old?.permissionsUnread ?? null;
      if (!old) { try { setSeal(p.id, perms); } catch (err) { if (SWITCHES.some((a) => perms[a])) return { ok: false, problems: [`The permissions could not be kept safely, so nothing was saved: ${err.message}`] }; } }
      else if (permissions) { const r = changed(old, p.id, permissions); if (r.error) return { ok: false, problems: [`The permissions could not be kept safely, so nothing was saved: ${r.error}`] }; unread = r.unread; }
      if (unread) p.permissionsUnread = unread;
      if (rules && !old?.customOpen) { try { sealRules(p.id, p.custom); } catch (err) { return { ok: false, problems: [`The team's rules could not be kept safely, so nothing was saved: ${err.message}`] }; } }
      if (old) { const n = rowOf(all, old.id); all.projects[n] = asRow(p, all.projects[n], seen); } else all.projects.push(asRow(p));
      all.active = p.id; moves.set(p.id, structuredClone(p.practices.moves)); write(all); const open = openOf(p, p.id); if (open) p.customOpen = open; savedPlaces(p, old); withPlaces(p);
      const same = known.filter((q) => q.id !== p.id && q.jira?.projectKey === p.jira.projectKey && siteOf(q.jira?.site) === siteOf(p.jira.site));
      return { ok: true, project: p, ...(same.length ? { warnings: [`${same.map((q) => `"${q.name}"`).join(' and ')} here ${same.length === 1 ? 'uses' : 'use'} the Jira project ${p.jira.projectKey} too. A ticket that both filters find is tested and posted by one project only; the other waits and says so. Give each its own filter to avoid that.`] } : {}) };
    },
    // one switch, set by the person: nothing else of the project is read or checked again. Turning one off always works,
    // even when the seal cannot be written (the file alone holds it off).
    setPermissions(id, change) {
      if (seal) sealed.fresh(id); const p = read().projects.find((x) => x.id === id); if (!p) return { ok: false, error: 'No such project' };
      const r = changed(p, id, change); if (r.error) return { ok: false, error: `The permission could not be kept safely, so it stays off: ${r.error}` };
      p.workflow.permissions = r.perms; if (r.unread) p.permissionsUnread = r.unread; else delete p.permissionsUnread;
      const all = raw(); const row = all.projects[rowOf(all, id)]; row.workflow = { ...row.workflow, permissions: r.unread ?? r.perms }; write(all);
      return { ok: true, project: p };
    },
    // The person looked at rules that were open. hash: of what they were shown; keep: those in the file are theirs from
    // now on; otherwise the ones they had confirmed are put back.
    settleRules(id, hash, keep) {
      if (rulesSeal) confirmed.fresh(id); const p = read().projects.find((x) => x.id === id); const o = p?.customOpen; if (!o) return { ok: true };
      if (o.why === 'unread' && !(keep && confirmed.replaceable(id))) return { ok: false, error: `What you confirmed cannot be read now: ${REFUSED}.` };
      if (o.hash !== hash) return { ok: false, error: 'The rules changed since they were shown. Look at them again.' };
      if (!keep && !o.was) return { ok: false, error: 'There are no confirmed rules to go back to.' };
      if (keep) { try { sealRules(id, p.custom); } catch (err) { return { ok: false, error: `Your yes could not be kept safely, so nothing changed: ${err.message}` }; } } else { const all = raw(); all.projects[rowOf(all, id)].custom = o.was; write(all); }
      return { ok: true };
    },
    // The person looked at the addresses that wait. hash: of what they were shown
    settlePlaces(id, hash) {
      if (agreed) agreed.fresh(id); const p = read().projects.find((x) => x.id === id); const o = p?.placesOpen; if (!o) return { ok: true };
      if (o.unread && !agreed.replaceable(id)) return { ok: false, error: `Your yes cannot be kept now: ${REFUSED}.` };
      if (o.hash !== hash) return { ok: false, error: 'The addresses changed since they were shown. Look at them again.' };
      try { sealPlaces(id, hostsOf(p)); shownOpen.delete(id); } catch (err) { return { ok: false, error: `Your yes could not be kept safely, so nothing changed: ${err.message}` }; }
      return { ok: true };
    },
    setActive(id) { const all = raw(); if (rowOf(all, id) >= 0) { all.active = id; write(all); } },
    remove(id) { const all = raw(); all.projects.forEach((p, i) => { p.id = idOf(p, i); }); /* (one without an id is known by its place, which changes now) */ all.projects = all.projects.filter((p) => p.id !== id); if (all.active === id) all.active = all.projects[0]?.id ?? null; write(all); agreed?.drop(id); for (const s of [seal, rulesSeal, placesSeal]) { try { s?.delete(id); } catch { /* no keychain */ } } sealed?.drop(id); confirmed?.drop(id); moves.delete(id); },
  };
}

// Settings changes one part of a project at a time: the fields it may set, laid over the stored project. Everything else
// stays as stored. An account keeps its environment-variable name (its password is stored under it); a new one is named
// after its label, never with a name in use, so it cannot pick up another account's password.
function patched(p, x = {}) {
  const pr = cleanPractices(p.practices); const wf = { ...p.workflow };
  for (const k of ['onPass', 'onFail', 'pollMinutes']) if (x[k] !== undefined) wf[k] = x[k];
  const out = { ...p, workflow: wf, practices: { ...pr, defects: { ...pr.defects }, moves: { ...pr.moves }, testData: { ...pr.testData }, preMerge: { ...pr.preMerge } } };
  if (x.agent) { const a = x.agent; out.agent = { ...p.agent, ...(a.model !== undefined ? { model: a.model } : {}), ...(a.budgetUsd !== undefined ? { budgetUsd: a.budgetUsd } : {}), ...(a.autonomy !== undefined ? { autonomy: a.autonomy } : {}) }; }
  if (x.defects) for (const k of ['mode', 'issueType', 'linkType']) if (x.defects[k] !== undefined) out.practices.defects[k] = x.defects[k];
  if (x.testData) for (const k of ['mode', 'seed']) if (x.testData[k] !== undefined) out.practices.testData[k] = x.testData[k];
  if (x.preMerge?.previewUrl !== undefined) out.practices.preMerge.previewUrl = x.preMerge.previewUrl;
  if (typeof x.prComments === 'boolean') Object.assign(out, sendPrs(out, x.prComments));
  if (x.notes !== undefined) out.notes = x.notes;
  if (Array.isArray(x.never)) out.practices.moves.never = x.never;
  if (Array.isArray(x.environments)) { out.environments = x.environments; follow(out, renamedOf(p.environments, x.environments)); }
  // another environment for a stage: { id, environment }, one the project has, or '' for none of its own (the run is given all)
  if (x.stageEnvironment) { const { id, environment } = x.stageEnvironment; const name = String(environment ?? ''); if (!name || out.environments.some((e) => e?.name === name)) follow(out, null, (s) => (s === id ? name : null)); }
  // another name for a stage: { id, name }; its tickets know it by its id
  if (x.stageName) { const { id } = x.stageName; const name = String(x.stageName.name ?? '').trim(); if (name && id === 'main') wf.name = name; else if (name) out.stages = (out.stages ?? []).map((s) => (s.id === id ? { ...s, name } : s)); }
  if (Array.isArray(x.accounts)) out.accounts = nameAccounts(x.accounts);
  return out;
}
// Environments given another name in this save: each row says the name it is stored under (was). old -> new, all at once, so
// that two which swap names do not end up as one.
function renamedOf(before, after) {
  const name = (e) => String(e?.name ?? '').trim(); const had = new Set((before ?? []).map(name)); const out = new Map();
  for (const e of after ?? []) { const was = String(e?.was ?? '').trim(); if (was && name(e) && was !== name(e) && had.has(was)) out.set(was, name(e)); }
  return out;
}
// the stages go along: a stage names its environment, and a name nobody has any more is no environment (goneEnv)
function follow(p, renamed, choose = () => null) {
  const to = (id, now) => choose(id) ?? renamed?.get(String(now ?? '').trim()) ?? now;
  p.workflow = { ...p.workflow, environment: to('main', p.workflow?.environment) }; if (Array.isArray(p.stages)) p.stages = p.stages.map((s) => ({ ...s, environment: to(s.id, s.environment) }));
}
// The environment a stage names and the project does not have (any more), or null. Such a stage tests nowhere: never on the
// others, among which may be the live one. A stage that names none leaves it to the run, as the setup says.
const goneEnv = (p, stage) => { const n = String(stage?.environment ?? '').trim(); return n && !(p?.environments ?? []).some((e) => e?.name === n) ? n : null; };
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

// The vault name of a Jira token for one site and e-mail, however the two were typed.
const vaultText = (s) => s.toLowerCase().replace(/[^a-z0-9:_.-]/g, '_');
// An ordinary site and e-mail are told apart by the name as it is. Where the cleaning takes a letter away, or the name is too
// long, two of them could share one name, and one would be given the other's token: those get a short hash of what was typed.
const plainName = (site, email) => vaultText(`jira:${siteOf(site)}:${emailOf(email)}`);
const tokenName = (site, email) => { const n = plainName(site, email); const s = siteOf(site); const e = emailOf(email).toLowerCase(); if (n.length < 120 && /^[a-z0-9:.-]*$/.test(s) && /^[a-z0-9_.-]*@[a-z0-9.-]*$/.test(e)) return n; return `${n.slice(0, 100)}:h${crypto.createHash('sha256').update(JSON.stringify([s, e])).digest('hex').slice(0, 16)}`; };
// The name an earlier Test Lab gave such a one, when only one sign-in among the saved projects can be meant by it; else null
// (the person signs in again).
function cutToken(names, site, email, list) {
  const of = (x) => plainName(x.site, x.email).slice(0, 120); const mine = of({ site, email }); const now = tokenName(site, email); if (mine === now || !names.includes(mine)) return null;
  return new Set([now, ...list.map((p) => p.jira).filter((j) => of(j) === mine).map((j) => tokenName(j.site, j.email))]).size === 1 ? mine : null;
}
// An earlier Test Lab stored the token under the text as it was typed (a whole link, a space around the e-mail), where
// its project never found it. That name among the stored ones, or null. A name is cut at 120 characters: one of that
// length may have lost the e-mail, or its end, and a _ before the e-mail may have been a space or be part of it: nobody can
// tell whose token that is. It is left, and the person signs in again.
function strayToken(names, site, email) {
  const re = (s) => vaultText(s).replace(/[.\\]/g, '\\$&');
  const whole = new RegExp(`^jira:_*(?:https?:__)?${re(siteOf(site))}\\.*(?::443)?(?:_.*)?:${re(emailOf(email))}_*$`);
  return names.find((n) => n.length < 120 && n !== tokenName(site, email) && n !== plainName(site, email) && whole.test(n)) ?? null;
}
// The stored Jira tokens that no project uses (one still under the text it was typed as counts as its project's).
function unusedTokens(names, list) {
  const used = new Set(list.flatMap((p) => { const n = tokenName(p.jira.site, p.jira.email); return [n, plainName(p.jira.site, p.jira.email).slice(0, 120), names.includes(n) ? null : strayToken(names, p.jira.site, p.jira.email)]; })); // (one under a cut name may be this project's: it is not taken for left over)
  return names.filter((n) => n.startsWith('jira:') && !used.has(n));
}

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

module.exports = { asTickets, sendPrs, sendsPrs, testEnvName, goneEnv, worked, asksJira, renamedOf, follow, createProjects, patched, clean, problems, previewUrlProblem, triggerJql, generatedJql, tokenName, cutToken, strayToken, unusedTokens, siteOf, emailOf, allStages, stageJql, cleanPractices, jqlProblem, PURPOSES, ACTIONS, SWITCHES, routineOn, cleanPermissions, changePermissions, mayAlone, permissionText };
