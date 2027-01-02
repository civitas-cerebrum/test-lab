/* What a project lets you choose, written once for the two places that show it: the setup (Review) and Settings →
   Project. Also the first step's Jira form with its "is this computer ready" line. A stored secret never reaches this
   window: a password typed here goes to the main process and its box is emptied. */
'use strict';

const RUN_MODELS = [['claude-opus-5-6', 'Claude Opus 5.6'], ['claude-sonnet-5-6', 'Claude Sonnet 5.6 (cheaper)'], ['claude-fable-5-2', 'Claude Fable 5.2 (most capable)'], ['claude-opus-5-5', 'Claude Opus 5.5'], ['claude-sonnet-5-5', 'Claude Sonnet 5.5']];
const SUPERVISION = [['auto', 'Ask me only about commands it is unsure of'], ['supervised', 'Ask me before every command'], ['autonomous', 'Run commands without asking']];
const RUN_LIMITS = [[5, '$5'], [15, '$15'], [30, '$30'], [60, '$60'], [0, 'No limit']];
const NEW_LIMIT = 15; // a new project starts with a real limit; an existing one keeps what it has
const HINT = {
  limit: (v) => `${Number(v) > 0 ? 'A run stops when its cost reaches this; each start and each ▶ continue gets the amount again.' : 'A run goes on until the work is done (on an API key it still stops at $100).'} The cost is an estimate, watched while Test Lab is open; on a Claude plan it is usage, not a charge. Every run also stops after 3 hours of work; ▶ continues it.`,
  supervision: (v) => `${v === 'supervised' ? 'Every command, and every change outside the project folder, waits for you.' : v === 'autonomous' ? 'Commands, file changes and the testing tools go ahead without a question; anything outside those still asks.' : 'Reading files and running tests go ahead; anything it is unsure of waits for you.'} In every mode Test Lab refuses pushes, pull requests and publishing.`,
  // the file named a model this Test Lab does not know (written by hand, or by another version): said, never used silently
  unknownModel: (was, now) => `The project file names the model "${esc(was)}", which this Test Lab does not know. Runs use ${esc(RUN_MODELS.find(([id]) => id === now)?.[1] ?? now)} instead, and the next change saved here writes that to the file.`,
};
const BUG_STYLES = [['comment', 'In the ticket comment'], ['subtask', 'As a sub-task of the ticket'], ['issue', 'As its own issue, linked to the ticket']];
const DATA_STYLES = [['create-cleanup', 'Create what a test needs and clean it up'], ['create-keep', 'Create what a test needs and leave it'], ['existing', 'Use what is there; create and delete nothing'], ['seed', 'Seed it with a command']];
// a stored value the list does not offer (a limit of $25, say) is shown as it is, never replaced by looking at it
const withStored = (options, cur, name = (v) => v) => (cur == null || cur === '' || options.some((o) => String(Array.isArray(o) ? o[0] : o) === String(cur)) ? options : [...options, [cur, name(cur)]]);
const bugTypes = (types, mode) => (types ?? []).filter((t) => (mode === 'subtask') === !!t.subtask).map((t) => t.type);
// the type to file bugs as when the style changes: the one named for bugs, or the only one there is
const guessType = (types, mode) => { const all = bugTypes(types, mode); return all.find((t) => /^(bug|defect)$/i.test(t)) ?? all.find((t) => /bug|defect|rework/i.test(t)) ?? (all.length === 1 ? all[0] : ''); };

// Bugs go in the comment: the type is for those the coordinator proposes. Jira takes a sub-task type only under a ticket, so
// another one takes its place; the chosen one stays while the types are not known, or nothing else is named for bugs
const typeBeside = (types, type) => (!types || bugTypes(types, 'comment').includes(type) ? type : guessType(types, 'comment') || (types.some((t) => t.type === type) ? '' : type));
const GITHUB_HINT = "One that may write to pull requests. It stays in this computer's keychain, for all projects; only Test Lab uses it, never a run.";

// The rows themselves. `c` says where they are drawn: row(label, control, hint), sel(path, options, empty), get(path),
// text(path, placeholder), chips(names, picked), and what Jira told (statuses, types; null while unknown).
function runRows(c) {
  return `${c.row('Spending limit per ticket', c.sel('agent.budgetUsd', withStored(RUN_LIMITS, c.get('agent.budgetUsd'), (v) => `$${v}`)), HINT.limit(c.get('agent.budgetUsd')))}
    ${c.row('Supervision', c.sel('agent.autonomy', SUPERVISION), HINT.supervision(c.get('agent.autonomy')))}
    ${c.row('Model', c.sel('agent.model', withStored(RUN_MODELS, c.get('agent.model'))), c.unknownModel ? HINT.unknownModel(c.unknownModel, c.get('agent.model')) : '')}`;
}
// Moved after a run to a status the same stage picks tickets up in: it never leaves the filter, so a hand-back cannot be told
const backInQueue = (to, failed) => `A ${failed ? 'failed' : 'passed'} ticket stays in the pickup filter: Test Lab also picks tickets up in "${to}". So Test Lab cannot tell when it is handed back, and does not test it again by itself. Choose another status, or "leave it where it is".`;
// The statuses a stage picks tickets up in: its list, or those its own query names (status = "…" or status in (…))
const pickedIn = (st) => (st.jql?.trim() ? [...st.jql.matchAll(/\bstatus\s*(?:=|\bin\b)\s*(\([^)]*\)|"[^"]*"|'[^']*'|[^\s()]+)/gi)].flatMap((m) => m[1].replace(/^\(|\)$/g, '').split(',').map((s) => s.trim().replace(/^["']|["']$/g, ''))).filter(Boolean) : st.statuses ?? []);
// Stages that feed each other: what one moves a ticket to, another picks up, and so on back to the first. One sentence for
// each circle; a stage that feeds itself is said by backInQueue.
function circlesOf(stages) {
  const same = (a, b) => a.toLowerCase() === b.toLowerCase(); const name = (st) => `"${st.name || 'unnamed'}"`; const seen = new Set(); const out = [];
  const next = (st) => (st.posts?.move === false ? [] : [['passed', st.onPass], ['failed', st.onFail]].flatMap(([how, to]) => { const by = to && stages.find((x) => pickedIn(x).some((s) => same(s, to))); return by && by !== st ? [{ from: st, how, to, by }] : []; }));
  const walk = (first, way) => { for (const step of next(way.at(-1)?.by ?? first)) {
    if (step.by === first) { const all = [...way, step]; const id = all.map((x) => x.from.id).sort().join(); if (!seen.has(id)) { seen.add(id); out.push(`Tickets can go round in a circle: ${all.map((x) => `${name(x.from)} moves a ${x.how} one to "${x.to}", where ${name(x.by)} picks it up`).join('; ')}. By itself Test Lab tests a ticket again once per stage in 24 hours; after that it waits for you.`); } }
    else if (!way.some((x) => x.from === step.by)) walk(first, [...way, step]);
  } };
  for (const st of stages) walk(st, []);
  return out;
}
function moveRow(c, path, label) {
  const never = c.get('practices.moves.never') ?? [];
  return c.row(label, c.sel(path, withStored((c.statuses ?? []).filter((n) => !never.includes(n)), c.get(path)), 'leave it where it is'), c.get(path) && c.picked.includes(c.get(path)) ? `<span class="g warn s-loops" style="width:auto">${esc(backInQueue(c.get(path), path === 'wf.onFail'))}</span>` : undefined);
}
const previewOk = (url) => /^https?:\/\/\S+$/.test(String(url ?? '').trim());
function ruleRows(c) {
  const mode = c.get('practices.defects.mode'); const type = c.get('practices.defects.issueType'); const types = bugTypes(c.types, mode);
  const never = c.get('practices.moves.never') ?? []; const data = c.get('practices.testData.mode');
  // a status tickets are picked up in or moved to cannot be one Test Lab never touches: it is not offered
  const names = [...new Set([...(c.statuses ?? []), ...never])].filter((n) => never.includes(n) || !c.used.includes(n));
  return `${c.unread ? `<div class="g warn" id="statuses-unread" style="width:auto;text-align:left" role="alert">The statuses and issue types could not be read from Jira, so only what is saved can be chosen here: ${esc(c.unread)} <button type="button" class="btn" data-sheet="statuses-again">try again</button></div>` : ''}${moveRow(c, 'wf.onPass', 'After it passes, move to')}${moveRow(c, 'wf.onFail', 'After it fails, move to')}${circlesOf(c.stages).map((w) => `<div class="g warn s-circle" style="width:auto;text-align:left">${esc(w)}</div>`).join('')}
    ${c.row('Report a bug', c.sel('practices.defects.mode', BUG_STYLES))}
    ${c.row('Issue type for bugs', c.sel('practices.defects.issueType', withStored(types, type), type ? null : 'choose…'), `${!types.length && c.types ? `This Jira project has no ${mode === 'subtask' ? 'sub-task' : 'issue'} types to choose from. ` : ''}${mode === 'comment' ? `${type && c.types && !types.includes(type) ? `<span class="g warn" style="width:auto" data-type-odd>Jira takes "${esc(type)}" only under a ticket, or not at all: choose another.</span> ` : ''}For bugs the coordinator proposes; those a run finds stay in the comment. Sub-task types are not offered: Jira takes one only under a ticket.${type ? '' : ' Until one is chosen, a proposed bug is refused.'}` : ''}`)}
    ${c.row('Comment on pull requests', c.sel('practices.github.prComments', [['false', 'No'], ['true', "Yes, the run's note goes on the ticket's pull request"]]), String(c.get('practices.github.prComments')) === 'true' ? `They go to GitHub ${c.prAlone ? 'without asking, as soon as a run ends and none of its bugs waits for you' : 'once you approved them'}.` : c.prAlone ? 'This project sends none, although the switch for them is on. With "Yes" they go to GitHub without asking.' : '')}
    ${c.row('Never touch tickets in', c.chips(names, never), 'Test Lab never picks up, comments on or moves these. Click to add or remove.')}
    ${c.row('Test data', c.sel('practices.testData.mode', DATA_STYLES))}
    ${data === 'seed' ? c.row('Seed command', c.text('practices.testData.seed', 'npm run db:seed')) : ''}
    ${c.get('practices.preMerge.where') === 'preview' ? c.row('Preview address', c.text('practices.preMerge.previewUrl', 'https://pr-{number}.preview.example.com'), `${previewOk(c.get('practices.preMerge.previewUrl')) ? '' : '<span class="g warn s-why" style="width:auto" data-preview-bad>This is not one web address, so runs before the merge cannot open it.</span> '}Where a change can be tested before it merges. {number} becomes the pull request number, {branch} its branch.`) : ''}`;
}

/* ---------- the setup ---------- */
const builderCtx = (b) => ({
  row: (l, i, h) => field(l, i, h), sel: (p, o, empty = null) => select(p, o, { empty }), get: (p) => getPath(b, p), text: (p, ph) => text(p, ph),
  chips: (names, picked) => `<span class="s-flow">${names.map((n) => `<button type="button" class="s-status ${picked.includes(n) ? 'on' : ''}" data-s="never" data-name="${esc(n)}" aria-pressed="${picked.includes(n)}">${esc(n)}</button>`).join('') || '<span class="dim">no other statuses</span>'}</span>`,
  prAlone: !!b.perms.pr, stages: allBuilderStages(b), picked: pickedIn(allBuilderStages(b)[0]),
  statuses: b.disc?.statuses.map((s) => s.name) ?? null, types: b.disc?.types ?? null, used: allBuilderStages(b).flatMap((st) => [...st.statuses, st.onPass, st.onFail]).filter(Boolean),
});
function quickReviewHtml(b, env) {
  const c = builderCtx(b);
  return `<h3>Every run</h3>${runRows(c)}
    <h3>Your team's rules</h3><p class="dim">Read from ${esc(b.projectKey)} in Jira. Change what is wrong; all of it is in Settings → Project later.</p>${ruleRows(c)}
    <h3>What Test Lab will do</h3><div class="s-note"><ul>
      ${allBuilderStages(b).map((st) => { const own = st.id === 'main' ? b.customJql && b.wf.jql.trim() : st.jql; return `<li>${st.here ? 'Pick up' : '<span class="dim">On a teammate\'s computer, not here:</span> pick up'} ${own ? `what your own query finds: <code>${esc(own)}</code>` : `${st.id === 'main' ? `${esc(b.wf.types.join(' and ') || 'tickets')} in ` : ''}${st.statuses.map((x) => `<b>${esc(x)}</b>`).join(' or ') || '<span class="g fail">no status chosen</span>'}`}${st.id === 'main' && b.wf.assignedTo === 'me' ? ', assigned to you' : ''}${b.stages.length ? ` <span class="faint">(stage "${esc(st.name || 'unnamed')}")</span>` : ` from ${esc(b.projectKey)} on ${esc(b.jira.site)}`}. When a test is done it drafts ${writesOf(b, st)}.</li>`; }).join('')}
      <li>Test in <b>${esc(b.repo || '—')}</b>${env.length ? ` against ${env.map((e) => `${esc(e.name)} (${esc(e.url)})`).join(', ')}` : ''}, one ticket at a time.</li>
      ${b.properties.filter((x) => x.name).length ? `<li>Give every run ${b.properties.filter((x) => x.name).map((x) => `<code>${esc(x.name)}</code>${x.secret ? ' (secret)' : ''}`).join(', ')}.</li>` : ''}
      ${permsSummary(b)}</ul></div>`;
}
// Is this computer ready for a run: Claude Code (or the API key), Node.js and git. Looked up when the setup opens;
// what is missing is said with the one thing to do about it.
async function checkReady(again = false) {
  if (studio.prereqs?.busy) return;
  studio.prereqs = { busy: true };
  if (again) { renderStudio(); await S().engine({ recheck: true }); await loadStudio(); }
  studio.prereqs = await S().prereqs().catch(() => ({})); renderStudio();
  // git may be there now: what the folder was said to be without it is read again (its addresses and accounts stay as they are)
  const b = studio.builder; const had = b?.repoInfo; if (again && had?.ok) { const r = await S().repoDiscover(b.repo).catch(() => null); if (r?.ok && b.repoInfo === had) { b.repoInfo = r; renderStudio(); } }
}
const outLink = (url, label) => `<a class="jira" data-href="${esc(url)}">${esc(label)}</a>`;
function readyHtml() {
  const d = studio.data; if (!studio.prereqs && d) checkReady();
  const r = studio.prereqs ?? { busy: true }; const e = d?.engine ?? {}; const c = e.claude ?? {}; const key = e.mode === 'api-key';
  const line = (cls, body, again = false) => `<div class="s-ready ${cls}" id="s-ready" role="status"><span class="g ${cls === 'ok' ? 'pass' : cls === 'bad' ? 'fail' : 'idle'}" aria-hidden="true">${cls === 'ok' ? '✓' : cls === 'bad' ? '✗' : '…'}</span><span>${body}</span>${again ? '<button type="button" class="btn" data-s="ready-check">check again</button>' : ''}</div>`;
  if (r.busy || (!d?.demo && !key && !e.unsure && !c.checked)) return line('', 'Looking for Claude Code, Node.js and git on this computer…');
  const orKey = ' Or use an API key: <button type="button" class="link-btn" data-s="open-app-settings">Settings → App</button>.';
  if (e.unsure) return line('bad', `<b>It is not known any more what runs use.</b> ${esc(e.unsure)} <button type="button" class="link-btn" data-s="open-app-settings">Settings → App</button>`, true);
  if (!d.demo && key && !e.keySet) return line('bad', '<b>No Claude API key is saved.</b> Runs are set to use one. Add it in <button type="button" class="link-btn" data-s="open-app-settings">Settings → App</button>, or switch to Claude Code there.', true);
  if (!d.demo && key && e.own?.checked && !e.own.version) return line('bad', `<b>The Claude Code that comes inside Test Lab does not start here.</b> With an API key every test runs through it, so no test could start. Install Test Lab again, or install Claude Code from ${outLink('https://claude.com/code', 'claude.com/code')}, sign in and choose it in <button type="button" class="link-btn" data-s="open-app-settings">Settings → App</button>.`, true);
  if (!d.demo && !key && !c.installed) return line('bad', `<b>Claude Code was not found.</b> Test Lab runs every test through it. Install it from ${outLink('https://claude.com/code', 'claude.com/code')} and sign in, then check again.${orKey}`, true);
  if (!d.demo && !key && c.problem === 'start') return line('bad', `<b>Claude Code was found but did not start.</b> Run <code>claude --version</code> in a terminal to see why, or install it again from ${outLink('https://claude.com/code', 'claude.com/code')}, then check again.${orKey}`, true);
  if (!d.demo && !key && c.problem === 'signin') return line('bad', `<b>Claude Code did not say whether it is signed in.</b> Run <code>claude auth status</code> in a terminal, then check again.${orKey}`, true);
  if (!d.demo && !key && c.old) return line('bad', `<b>Claude Code ${esc(c.version ?? '')} is too old.</b> Each ticket is tested in a Claude Code background session, which needs 2.1.326 or newer. Run <code>claude update</code> in a terminal, then check again.`, true);
  if (!d.demo && !key && !c.signedIn) return line('bad', `<b>Claude Code is not signed in.</b> Run <code>claude auth login</code> in a terminal, then check again.${orKey}`, true);
  if (!r.node || !r.npm) return line('bad', `<b>${r.node ? 'npm' : 'Node.js'} was not found.</b> Runs use it to execute the tests. Install Node.js from ${outLink('https://nodejs.org', 'nodejs.org')}, then check again.`, true);
  if (!r.git) return line('bad', `<b>git was not found.</b> Runs use it to read what a ticket changed. Install it from ${outLink('https://git-scm.com/downloads', 'git-scm.com')}, then check again.`, true);
  const who = d.demo ? 'demo engine (no Claude needed)' : key ? `Claude API key saved, runs use the Claude Code inside Test Lab${e.own?.version ? ` (${esc(e.own.version)})` : ''}` : `Claude Code ${esc(c.version ?? '')}, signed in${c.plan ? ` (${esc(c.plan)} plan)` : ''}`;
  return line('ok', `This computer is ready: ${who} · Node.js ${esc(r.node.replace(/^v/, ''))} · git ${esc(r.git.replace(/^git version /, '').split(' ')[0])}${!d.demo && key ? `. <span class="dim">The first run may ask once whether to use this key: answer it in the run\'s session.${c.checked && !c.installed ? ' There will be no coordinator: it needs Claude Code installed on this computer.' : ''}</span>` : ''}`);
}
// the project list: what was worked in lately first, and a box that narrows a long list as you type
function projectOptions(b) {
  const all = b.jira.projects ?? []; const words = String(b.jira.find ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const hit = all.filter((p) => words.every((w) => `${p.key} ${p.name}`.toLowerCase().includes(w)));
  const opt = (p) => `<option value="${esc(p.key)}" ${p.key === b.projectKey ? 'selected' : ''}>${esc(`${p.key} · ${p.name}`)}</option>`;
  const recent = words.length ? [] : (b.jira.recent ?? []).map((k) => all.find((p) => p.key === k)).filter(Boolean);
  const chosen = all.find((p) => p.key === b.projectKey); const rest = hit.filter((p) => !recent.includes(p));
  const empty = `<option value="">${words.length ? (hit.length ? `${hit.length} match${hit.length === 1 ? '' : 'es'}: choose…` : 'no project matches') : all.length ? 'choose a project…' : 'no project to choose'}</option>`;
  return { hit, html: `${empty}${chosen && !hit.includes(chosen) ? opt(chosen) : ''}${recent.length ? `<optgroup label="Worked in lately">${recent.map(opt).join('')}</optgroup><optgroup label="All projects">${rest.map(opt).join('')}</optgroup>` : rest.map(opt).join('')}` };
}
function quickJiraHtml(b) {
  const j = b.jira; const long = (j.projects?.length ?? 0) > 10;
  return `<h2>Connect Jira</h2>
    <p>Test Lab tests the tickets your team marks as ready, with Claude, on this computer. It drafts what to tell the team. ${esc(thenWhat(b.perms, b.practices))}</p>
    ${readyHtml()}
    ${field('Site', text('jira.site', 'yourteam.atlassian.net'))}${field('E-mail', text('jira.email', 'you@company.com'))}
    ${field('API token', text('jira.token', j.me ? 'saved · leave empty to keep it' : 'paste the token', 'password'), `${outLink('https://id.atlassian.com/manage-profile/security/api-tokens', 'Create a token at Atlassian ↗')} Test Lab signs in to Jira as you. The token stays in this computer's keychain.`)}
    ${j.error ? `<div class="g fail s-msg s-jiraerr" role="alert">${esc(j.error)}</div>` : ''}
    ${j.me ? `<div class="g pass s-msg">Signed in as ${esc(j.me.name)}.${j.fromPipeline ? ' <span class="dim">Using the Jira token the QA pipeline already has on this computer; nothing was copied.</span>' : ''}</div>
      ${field('Project to test', `${long ? `<input type="text" class="s-pfind" data-project-find value="${esc(j.find ?? '')}" placeholder="find: name or key" aria-label="Narrow the project list" autocomplete="off" spellcheck="false">` : ''}<span class="sel"><select data-b="projectKey" data-rerender="1" aria-label="Project to test">${projectOptions(b).html}</select>${icon('chevron')}</span>`)}${noProjects(b) && !j.error ? `<div class="g warn s-msg" id="s-noprojects" role="status">${esc(noProjects(b))}</div>` : ''}` : ''}`;
}
// "connect": the first empty box is named and gets the cursor; an empty token uses the one saved for this site and e-mail
async function connectJira(b) {
  const j = b.jira; const miss = (path, why) => { j.error = why; if (studio.builder !== b) return; renderStudio(); document.querySelector(`#studio [data-b="${path}"]`)?.focus(); showRefused(); };
  if (!j.site.trim()) return miss('jira.site', 'Enter your Jira site, for example yourteam.atlassian.net.');
  if (!j.email.trim()) return miss('jira.email', 'Enter the e-mail you sign in to Jira with.');
  Object.assign(j, { busy: true, error: null }); renderStudio();
  const r = await S().jiraConnect({ site: j.site, email: j.email, token: j.token }); if (studio.builder !== b && ![...setupsAside.values()].includes(b)) { if (!studio.builder) tokensLeft(); return; } // (given up; one that only waits takes its answer)
  j.busy = false;
  if (!r.ok) { j.me = null; return miss('jira.token', r.error.replace(/Enter the API token\.$/, 'Paste your API token. The link below the box makes one.')); }
  Object.assign(j, { site: r.site ?? j.site, email: r.email ?? j.email, me: r.me, projects: r.projects, recent: r.recent ?? [], fromPipeline: !!r.fromPipeline, token: '' });
  if (!r.projects.some((p) => p.key === b.projectKey)) b.projectKey = r.projects.length === 1 ? r.projects[0].key : '';
  if (studio.builder !== b) return; renderStudio(); (document.querySelector('#studio [data-project-find]') ?? document.querySelector('#studio [data-b="projectKey"]'))?.focus();
}
// What was found in the folder, by name and with the file it was read in; and what a folder without git cannot give
// Every address a folder names, once: the ones of .env.<name> carry that name and file. A live one is only offered, never taken by itself.
const folderUrls = (R) => {
  const env = new Map(); for (const e of R?.envEnvironments ?? []) if (e.url && !env.has(e.url)) env.set(e.url, { name: e.name, url: e.url, envFile: e.file, file: e.file, live: /^(prod|production|live)\b/i.test(e.name) });
  const urls = (R?.urls ?? []).map((url) => env.get(url) ?? { url, file: R.urlFiles?.[url] }); return [...urls, ...[...env.values()].filter((e) => !urls.includes(e))];
};
const folderOffers = (b) => (b.repoInfo?.ok ? folderUrls(b.repoInfo) : []).filter((x) => !b.environments.some((e) => e.url === x.url));
function folderHtml(b) {
  const R = b.repoInfo; if (!R) return b.repo.trim() ? '<div class="dim s-msg">Looking in the folder…</div>' : '';
  if (R.ok === false) return `<div class="g fail s-msg" role="alert">${esc(R.error)}. Choose the folder with your application or its tests.</div>`;
  // what this folder gave, apart from what the project already had or a person typed: only the first is "named there"
  const from = (list, x) => (b.found?.[list] ?? []).some((f) => f.of === x); const all = b.environments.filter((e) => e.name && e.url); const own = all.filter((e) => !from('env', e)); const ownAcc = b.accounts.filter((a) => a.label && !from('acc', a));
  const env = all.filter((e) => from('env', e)); const acc = b.accounts.filter((a) => a.label && from('acc', a));
  const where = 'Settings → Project'; const more = folderOffers(b).map((x, i) => ({ ...x, i })).filter((x) => own.length || x.live);
  const kept = own.length || ownAcc.length ? `This project's ${[own.length ? `environment${own.length === 1 ? '' : 's'}: ${own.map((e) => `<b>${esc(e.name)}</b> · ${esc(e.url)}`).join(', ')}` : '', ownAcc.length ? `account${ownAcc.length === 1 ? '' : 's'}: ${ownAcc.map((a) => `<b>${esc(a.label)}</b>`).join(', ')}` : ''].filter(Boolean).join('; ')}. They stay as they are in ${where}.` : '';
  const offers = more.map((x) => `<div class="frow2 s-offer"><span>${x.live ? 'This folder names the address of the live system' : 'This folder names another address'}: <b>${esc(x.url)}</b>${x.file ? ` <span class="faint">(from ${esc(x.file)})</span>` : ''}${x.live ? '. Add it only if tests may run there.' : ''}</span><button type="button" class="btn" data-s="env-offer" data-i="${x.i}">add it</button></div>`).join('');
  return `<div class="dim s-msg" id="s-found">${kept}${kept && (env.length || acc.length) ? ' ' : ''}${env.length ? `Test environment${env.length === 1 ? '' : 's'}: ${env.map((e) => `<b>${esc(e.name)}</b> · ${esc(e.url)}${R.urlFiles?.[e.url] ?? e.envFile ? ` <span class="faint">(from ${esc(R.urlFiles?.[e.url] ?? e.envFile)})</span>` : ''}`).join(', ')}.` : own.length ? '' : `No test environment address was found in the folder; a run asks you which to use, or add one in ${where} after this.`}
      ${acc.length ? `Test accounts named there: ${acc.map((a) => `<b>${esc(a.label)}</b>`).join(', ')}; ${b.id ? `their sign-ins are in ${where}.` : `give their user names and passwords in ${where} after this.`}` : ''}</div>${offers}
    ${R.home ? `<div class="s-warn" id="s-home">${esc(homeSaid(R, b.repo))}</div>` : R.isGit ? '' : `<div class="s-warn">${studio.prereqs && !studio.prereqs.busy && !studio.prereqs.git ? 'git was not found on this computer' : 'This folder is not a git repository'}. Test Lab can still test the running application and keep its tests here, but a run cannot read what a ticket changed in the code, compare with the version before the change, or commit the tests it writes.</div>`}`;
}

// the home folder can never be a project's folder: said where it is chosen, not at the first run
const homeSaid = (R, repo) => `Runs cannot work in ${R.isGit && R.dir !== R.homeDir ? `${repo}: its git repository is your home folder` : 'your home folder'}. Claude Code never keeps your OK for it. Choose the folder of your application or its tests${R.isGit && R.dir !== R.homeDir ? ', with a git repository of its own' : ' inside it'}.`;

/* ---------- Settings → Project ---------- */
const sheetDisc = (p) => sheet.disc?.[p.id] ?? null;
const stored = (p, path) => (path.startsWith('wf.') ? p.workflow[path.slice(3)] : getPath(p, path)) ?? '';
// what was typed or chosen and cannot be saved (yet) is held here, with why: a bug style whose issue type is still to be
// chosen, or anything while the project's folder is refused
const held = (p, path) => sheet.held?.[p.id]?.[path] ?? stored(p, path);
const said = (key) => (sheet.said?.[key] ? `<span class="${sheet.said[key].ok ? 'dim' : 'g fail'} said" role="status" style="width:auto">${esc(sheet.said[key].text)}</span>` : '');
const sheetSel = (path, options, cur, empty = null) => `<span class="sel"><select data-part="${path}" aria-label="${esc(PART_LABEL[path] ?? '')}">${empty != null ? `<option value="">${esc(empty)}</option>` : ''}${options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`; }).join('')}</select>${icon('chevron')}</span>`;
const PART_LABEL = { 'agent.budgetUsd': 'Spending limit per ticket', 'agent.autonomy': 'Supervision', 'agent.model': 'Model', 'wf.onPass': 'After it passes, move to', 'wf.onFail': 'After it fails, move to', 'wf.pollMinutes': 'Check Jira every', 'practices.defects.mode': 'Report a bug', 'practices.defects.issueType': 'Issue type for bugs', 'practices.github.prComments': 'Comment on pull requests', 'practices.testData.mode': 'Test data', 'practices.testData.seed': 'Seed command', 'practices.preMerge.previewUrl': 'Preview address' };
const POLL_EVERY = [[5, '5 minutes'], [10, '10 minutes'], [30, '30 minutes'], [60, 'hour']];
let rowPath = null; // the row being drawn: its "saved" stands beside its own control
const sheetCtx = (p) => ({
  unknownModel: p.defaulted?.model ?? null, prAlone: !!p.workflow.permissions?.pr,
  row: (l, i, h) => { const path = rowPath; rowPath = null; return kv(l, `<span class="frow2">${i}${said(path)}</span>${h ? `<div class="faint">${h}</div>` : ''}`); },
  sel: (path, o, empty = null) => { rowPath = path; return sheetSel(path, o, held(p, path), empty); }, get: (path) => (path === 'practices.moves.never' ? p.practices?.moves?.never ?? [] : held(p, path)),
  text: (path, ph) => { rowPath = path; return `<input type="text" data-part="${path}" value="${esc(held(p, path))}" placeholder="${esc(ph)}" aria-label="${esc(PART_LABEL[path])}" spellcheck="false" style="width:260px">`; },
  chips: (names, picked) => { rowPath = 'never'; return `<span class="s-flow">${names.map((n) => `<button type="button" class="s-status ${picked.includes(n) ? 'on' : ''}" data-sheet="never" data-name="${esc(n)}" aria-pressed="${picked.includes(n)}">${esc(n)}</button>`).join('') || `<span class="dim">${sheetDisc(p) ? 'no other statuses' : sheet.statusFail?.[p.id] ? 'the statuses could not be read' : 'reading the statuses…'}</span>`}</span>`; },
  stages: [{ id: 'main', name: p.workflow.name || 'Test', statuses: p.workflow.trigger ?? [], jql: p.workflow.jql, onPass: held(p, 'wf.onPass'), onFail: held(p, 'wf.onFail'), posts: p.workflow.posts }, ...(p.stages ?? [])],
  picked: pickedIn({ statuses: p.workflow.trigger, jql: p.workflow.jql }),
  unread: sheet.statusFail?.[p.id] ?? null, statuses: sheet.statuses?.[p.id] ?? null, types: sheetDisc(p)?.types ?? null,
  used: [...(p.workflow.trigger ?? []), p.workflow.onPass, p.workflow.onFail, ...(p.stages ?? []).flatMap((s) => [...s.statuses, s.onPass, s.onFail])].filter(Boolean),
});
const projectRunHtml = (p) => runRows(sheetCtx(p));
const projectRulesHtml = (p) => ruleRows(sheetCtx(p));

// One part of the project, saved the moment it changes, with a short "saved" beside it. `quiet` keeps other rows' notes.
async function savePart(p, key, part, send = () => S().savePart({ pid: p.id, part })) {
  const r = await send();
  if (r.ok) await loadAppInfo(); if (r.ok && part?.defects) sheet.permNote = null; // (the line that asked for the issue type is answered)
  // what still waits for its second field keeps its word
  const waits = Object.fromEntries(Object.entries(sheet.said ?? {}).filter(([k]) => k !== key && k in (sheet.held?.[p.id] ?? {})));
  sheet.said = { ...waits, [key]: r.ok ? { ok: true, text: 'saved' } : { ok: false, text: `Not saved: ${r.error}` } };
  if (r.ok && typeof loadStudio === 'function') { await loadStudio(); if (!studio.builder) renderStudio(); }
  return r;
}
async function partChanged(el) {
  const p = sheetProject(); if (!p) return; const path = el.dataset.part; const v = el.value.trim();
  const hold = (sheet.held ??= {})[p.id] ??= {}; const say = (text) => { sheet.said = { [path]: { ok: false, text } }; };
  let part;
  if (path === 'notes') part = { notes: v };
  else if (path.startsWith('agent.')) part = { agent: { [path.slice(6)]: v } };
  else if (path.startsWith('wf.')) part = { [path.slice(3)]: v };
  else if (path === 'practices.defects.mode') {
    // the type chosen for each way of reporting is kept, as in the setup: looking at another way and back changes nothing
    const mem = (sheet.bugTypeOf ??= {})[p.id] ??= {}; const was = held(p, path); if (was !== 'comment' && held(p, 'practices.defects.issueType')) mem[was] = held(p, 'practices.defects.issueType');
    const now = held(p, 'practices.defects.issueType'); const type = v === 'comment' ? ((x) => (x && x !== now ? x : undefined))(typeBeside(sheetDisc(p)?.types, now)) : bugTypes(sheetDisc(p)?.types, v).includes(mem[v]) ? mem[v] : guessType(sheetDisc(p)?.types, v);
    if (type === '') { hold[path] = v; hold['practices.defects.issueType'] = ''; say(sheetDisc(p) ? 'Choose the issue type below; it is saved then.' : sheet.statusFail?.[p.id] ? 'The issue types could not be read from Jira. Try again above, then choose one; it is saved then.' : 'The issue types are still being read. Choose one below once they are here; it is saved then.'); return renderSheet(); }
    part = { defects: { mode: v, ...(type ? { issueType: type } : {}) } };
  } else if (path === 'practices.github.prComments') part = { prComments: v === 'true' };
  else if (path === 'practices.defects.issueType') { if (!v) return; part = { defects: { mode: held(p, 'practices.defects.mode'), issueType: v } }; }
  else if (path === 'practices.testData.mode') {
    if (v === 'seed' && !held(p, 'practices.testData.seed')) { hold[path] = v; say('Give the command below; it is saved then.'); return renderSheet(); }
    part = { testData: { mode: v } };
  } else if (path === 'practices.testData.seed') { if (!v) { say('A seed command is needed; the last one is kept.'); return renderSheet(); } part = { testData: { mode: 'seed', seed: v } }; }
  else if (path === 'practices.preMerge.previewUrl') part = { preMerge: { previewUrl: v } };
  else if (path.startsWith('stageName.')) { if (!v) { say('A stage needs a name; the last one is kept.'); return renderSheet(); } part = { stageName: { id: path.slice(10), name: v } }; }
  else if (path.startsWith('stageEnv.')) { part = { stageEnvironment: { id: path.slice(9), environment: v } }; }
  else return;
  const r = await savePart(p, path, part); // only what this save was about is done; another choice that waits for its second field goes on waiting
  if (!r.ok) { // what was typed or chosen stays in its box, beside the reason
    const type = path === 'practices.defects.mode' ? 'practices.defects.issueType' : null; hold[path] = v; if (type) { if (part.defects.issueType) hold[type] = part.defects.issueType; else delete hold[type]; }
    if (el.matches('select') && v === String(path.startsWith('stageEnv.') ? stageEnvOf(p, path) : stored(p, path))) { delete hold[path]; if (type) delete hold[type]; delete sheet.said[path]; } // (chosen back to what is saved: nothing is left to save)
  }
  if (r.ok) for (const k of Object.keys(hold)) if (k === path || k.split('.').slice(0, 2).join('.') === path.split('.').slice(0, 2).join('.')) { delete hold[k]; if (sheet.said && k !== path) delete sheet.said[k]; } renderSheet();
}

// Environments and test accounts. Rows being filled in stay here until they are complete; what is complete is saved.
function accessRows(p) {
  const a = (sheet.access ??= {}); return a[p.id] ??= { env: (p.environments ?? []).map((e) => ({ ...e, stored: { ...e } })), acc: (p.accounts ?? []).map((x) => ({ label: x.label, username: x.username, env: x.env, passwordSet: x.passwordSet, stored: { label: x.label, username: x.username, env: x.env } })), known: { env: (p.environments ?? []).map((e) => e.name), acc: (p.accounts ?? []).map((x) => x.env) }, found: null };
}
// two of the same name cannot be told apart in a run: the one given the name last is asked for another
const sameName = (r, rows, k) => { const n = (x) => String(x?.[k] ?? '').trim().toLowerCase(); return !!n(r) && n(r.stored) !== n(r) && (rows ?? []).some((o, i) => o !== r && n(o) === n(r) && (n(o.stored) === n(r) || i < rows.indexOf(r))); };
const freeOf = (v) => String(v ?? '').trim().toLowerCase();
const envProblem = (e, rows) => (!e.name.trim() ? 'Give it a name.' : sameName(e, rows, 'name') ? `There is already an environment called "${e.name.trim()}". Give this one another name.` : !/^https?:\/\/\S+$/.test(e.url.trim()) ? 'Give its address, starting with https:// (or http://).' : null);
const accProblem = (a, rows) => (!a.label.trim() ? 'Give it a name, for example Admin.' : sameName(a, rows, 'label') ? `There is already an account called "${a.label.trim()}". Give this one another name.` : !a.username.trim() ? 'Give its user name or e-mail.' : null);
// what the folder names and the project does not have yet
function foundInFolder(p) {
  const x = accessRows(p); const R = x.found; if (!R?.ok) return [];
  const urls = new Map(); for (const e of R.envEnvironments ?? []) if (e.url) urls.set(e.url, { kind: 'env', name: e.name, url: e.url, envFile: e.file, file: e.file });
  for (const u of R.urls ?? []) if (!urls.has(u)) urls.set(u, { kind: 'env', name: /stag/i.test(u) ? 'staging' : /local|127\.0/i.test(u) ? 'local' : 'test', url: u, file: R.urlFiles?.[u] });
  const users = [...new Set((R.accountVars ?? []).filter((n) => /(USER|USERNAME|EMAIL|LOGIN)(_|$)/.test(n)).map((n) => n.replace(/_?(USER|USERNAME|EMAIL|LOGIN).*$/, '')).filter(Boolean))].slice(0, 6);
  return [...[...urls.values()].filter((e) => !x.env.some((y) => y.url === e.url)),
    ...users.filter((n) => !x.acc.some((a) => a.env === n)).map((n) => ({ kind: 'acc', env: n, name: n.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()) }))];
}
async function loadFound() {
  const p = sheetProject(); if (!p?.repo) return; const x = accessRows(p); if (x.found) return;
  x.found = await S().repoDiscover(p.repo).catch(() => ({ ok: false })); if (sheet.mode === 'settings') renderSheet();
}
// The stages by the environment they test on: Settings has no other place that names it. One that names an environment the
// project does not have starts no run, so it is said here, with the choice of another.
const everyStage = (p) => [{ id: 'main', name: p.workflow?.name || 'Test', environment: p.workflow?.environment }, ...(p.stages ?? [])];
const stageEnvs = (p) => everyStage(p).filter((s) => s.environment);
const testsOn = (p, name) => stageEnvs(p).filter((s) => name && s.environment === name).map((s) => s.name);
function lostEnvs(p) {
  const names = (p.environments ?? []).map((e) => e.name);
  return stageEnvs(p).filter((s) => !names.includes(s.environment)).map((s) => `<div class="g warn s-why" data-env-gone="${esc(s.id)}" style="width:auto;text-align:left" role="alert">The stage "${esc(s.name)}" tests on "${esc(s.environment)}", which is not in this list, so its runs do not start. Add it again${names.length ? `, or choose another for this stage: <span class="sel"><select data-env-pick="${esc(s.id)}" aria-label="Environment of the stage ${esc(s.name)}"><option value="">choose…</option>${names.map((n) => `<option value="${esc(n)}" ${n === envPick(p, s) ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>${icon('chevron')}</span> <button type="button" class="btn" data-sheet="env-pick" data-id="${esc(s.id)}" ${envPick(p, s) ? '' : 'disabled'}>${esc(pickSays(envPick(p, s)))}</button> ${said(`stageEnv.${s.id}`)}` : '.'}</div>`).join('');
}
// Chosen for a stage whose environment is gone, and not saved yet: runs may be waiting for just this, so only the button
// beside it saves. Nothing when that stage has one again, or the chosen one went too.
const envPick = (p, s) => { const to = sheet.envPick?.[p.id]?.[s.id]; const names = (p.environments ?? []).map((e) => e.name); return to && names.includes(to) && !names.includes(s.environment) ? to : ''; };
const pickSays = (to) => (to ? `Test on ${to}` : 'Test on it');
// Stages of one name (a file written by hand can have them): a run, a draft and a move name their stage, so nobody could
// tell them apart. Said here, with a box for the name of each, as long as it is so.
function sameNames(p) {
  const all = everyStage(p); const key = (s) => String(s.name).trim().toLowerCase(); const twice = all.filter((s) => all.filter((y) => key(y) === key(s)).length > 1);
  const done = all.filter((s) => !twice.includes(s) && sheet.said?.[`stageName.${s.id}`]?.ok).map((s) => `<div class="dim" role="status" data-stage-named="${esc(s.id)}">The stage is called "${esc(s.name)}" now.</div>`).join(''); if (!twice.length) return done;
  const from = (s) => (s.id === 'main' ? p.workflow : s); const picks = (s) => { const x = from(s); const l = (s.id === 'main' ? x.trigger : x.statuses) ?? []; return x.jql ? 'picks up by a query of its own' : l.length ? `picks up from ${l.map((y) => `"${y}"`).join(', ')}` : 'picks up nothing yet'; };
  return `${done}<div class="g warn s-why" id="same-names" style="width:auto;text-align:left" role="alert">Two stages have one name, so their runs and drafts cannot be told apart. Give one of them another name:${twice.map((s) => { const path = `stageName.${s.id}`; return `<div class="s-row"><input type="text" data-part="${esc(path)}" value="${esc(sheet.held?.[p.id]?.[path] ?? s.name)}" maxlength="60" aria-label="Name of the stage that ${esc(picks(s))}" spellcheck="false" style="flex:0 0 200px"><span class="dim">${esc(picks(s))}</span>${said(path)}</div>`; }).join('')}</div>`;
}
// With more than one environment: which of them each stage tests on. One that names none is given all, the live one too.
const stageEnvOf = (p, path) => everyStage(p).find((s) => s.id === path.slice(9))?.environment ?? '';
function stageEnvHtml(p) {
  const names = (p.environments ?? []).map((e) => e.name); if (names.length < 2) return ''; const envOf = (s) => sheet.held?.[p.id]?.[`stageEnv.${s.id}`] ?? s.environment;
  return everyStage(p).filter((s) => !s.environment || names.includes(s.environment)).map((s) => `<div class="s-row" data-stage-env="${esc(s.id)}"><span>The stage "${esc(s.name)}" tests on</span><span class="sel"><select data-part="stageEnv.${esc(s.id)}" aria-label="Environment of the stage ${esc(s.name)}"><option value="" ${envOf(s) ? '' : 'selected'}>no fixed one: a run is given all ${names.length}</option>${names.map((n) => `<option value="${esc(n)}" ${n === envOf(s) ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>${icon('chevron')}</span>${said(`stageEnv.${s.id}`)}</div>`).join('');
}
function accessHtml(p) {
  const x = accessRows(p); const found = foundInFolder(p); const fromFiles = p.practices?.credentials?.source === 'repo-env';
  const inp = (kind, i, k, v, ph, cls = '', type = 'text') => `<input type="${type}" class="${cls}" data-access="${kind}:${i}:${k}" ${type === 'password' ? '' : `value="${esc(v ?? '')}"`} placeholder="${esc(ph)}" aria-label="${esc(ph)}" autocomplete="off" spellcheck="false">`;
  const why = (t) => (t ? `<div class="g warn s-why" style="width:auto">Not saved yet: ${esc(t)}</div>` : '');
  const tell = (r, k) => (r.renamed && String(r[k]).trim() === r.backAs ? `<div class="dim s-back">Another one is called "${esc(r.renamed)}" now, so this one came back as "${esc(r[k])}".</div>` : '') + (r.lostPw ? '<div class="g warn s-why" style="width:auto">Its password could not be brought back. Type it again.</div>' : '');
  const offer = (kind) => found.map((f, i) => [f, i]).filter(([f]) => f.kind === kind).map(([f, i]) => `<span class="frow2"><span class="dim">Found in the folder: <b>${esc(f.name)}</b>${f.url ? ` · ${esc(f.url)}` : ''}${f.file ? ` <span class="faint">(${esc(f.file)})</span>` : ''}</span><button type="button" class="btn" data-sheet="access-found" data-i="${i}">add it</button></span>`).join('');
  return `${sameNames(p)}<h4 id="sheet-access">Environments and test accounts</h4>
    ${kv('Environments', `${x.env.map((e, i) => `<div><div class="s-row">${inp('env', i, 'name', e.name, 'name, e.g. staging')}${inp('env', i, 'url', e.url, 'https://staging.example.com', 'wide')}<button type="button" class="btn" data-sheet="access-del" data-kind="env" data-i="${i}" aria-label="Remove ${esc(e.name || 'this environment')}">remove</button></div>${why(e.touched && envProblem(e, x.env))}${tell(e, 'name')}</div>`).join('')}${undoLine(p, 'env')}${lostEnvs(p)}${stageEnvHtml(p)}${offer('env')}
      <span class="frow2"><button type="button" class="btn" data-sheet="access-add" data-kind="env">+ environment</button>${said('env')}</span>
      <div class="faint">Where runs test. With none, a run asks you.</div>`)}
    ${kv('Test accounts', `${x.acc.map((a, i) => `<div><div class="s-row">${inp('acc', i, 'label', a.label, 'name, e.g. Admin')}${inp('acc', i, 'username', a.username, 'user name or e-mail', 'wide')}${inp('acc', i, 'password', '', a.passwordSet ? 'password saved' : 'password', '', 'password')}<button type="button" class="btn" data-sheet="access-del" data-kind="acc" data-i="${i}" aria-label="Remove ${esc(a.label || 'this account')}">remove</button></div>${why(a.touched && accProblem(a, x.acc))}${tell(a, 'label')}</div>`).join('')}${undoLine(p, 'acc')}${offer('acc')}
      <span class="frow2"><button type="button" class="btn" data-sheet="access-add" data-kind="acc">+ test account</button>${said('acc')}</span>
      <div class="faint">Passwords go to this computer's keychain and are never shown again. A run gets them as environment variables, not in its instructions.${fromFiles ? ' Runs of this project also use the sign-ins in the folder\'s own .env files.' : ''}</div>`)}`;
}
// A secret property with a value written by hand in the project file: said by its name, and typed here it goes to the keychain
// and out of the file. The value itself never reaches this window.
function plainSecretsHtml(p) {
  const l = (p.properties ?? []).filter((x) => x.plain); if (!l.length && !sheet.said?.plain) return '';
  return kv('Secret properties', `${l.map((x) => `<div data-plain="${esc(x.name)}"><div class="g warn s-why" style="width:auto" role="status">The project file holds a value for ${esc(x.name)} in plain text; Test Lab does not use it. Type it here and it is kept encrypted, and the plain text goes out of the file.</div><div class="s-row"><input type="password" class="wide" data-plain-secret="${esc(x.name)}" placeholder="value of ${esc(x.name)}" aria-label="Value of ${esc(x.name)}" autocomplete="off" spellcheck="false"></div></div>`).join('')}${said('plain')}`);
}
async function savePlain(box) {
  const p = sheetProject(); const name = box.dataset.plainSecret; const value = box.value; if (!p || !value.trim()) return;
  const r = await savePart(p, 'plain', null, () => S().saveSecret({ pid: p.id, name, value })); if (r.ok) box.value = ''; renderSheet();
}
// "remove" acts at once; for a while a line in its place takes it back, with the password it had
const UNDO_SHOWN = 15_000;
const undoLine = (p, kind) => (sheet.undos ?? []).filter((u) => u.pid === p.id && u.kind === kind).map((u) => `<div class="frow2 s-undo" role="status"><span>${esc(u.name || (kind === 'env' ? 'The environment' : 'The account'))} removed${u.hadPassword ? ', with its password' : ''}</span><button type="button" class="btn" data-sheet="access-undo" data-id="${esc(u.id)}">undo</button></div>`).join('');
function offerUndo(u) {
  (sheet.undos ??= []).push(u);
  u.timer = setTimeout(() => {
    sheet.undos = (sheet.undos ?? []).filter((x) => x !== u); if (sheet.mode !== 'settings') return;
    const had = document.activeElement?.closest?.('#sheet .s-undo')?.querySelector('[data-id]')?.dataset.id === u.id; renderSheet();
    if (had) document.querySelector(`#sheet [data-sheet=access-add][data-kind=${u.kind}]`)?.focus({ preventScroll: true }); // the line went away under the keyboard
  }, UNDO_SHOWN);
}
// a name nothing else in the list has: "Admin", else "Admin 2"
const freeName = (name, rows, k) => { const has = (n) => rows.some((r) => [r[k], r.stored?.[k]].some((x) => String(x ?? '').trim().toLowerCase() === n.toLowerCase())); if (!name || !has(name)) return name; let i = 2; while (has(`${name} ${i}`)) i += 1; return `${name} ${i}`; };
// what a row says now, to compare with what was last saved of it
const typedOf = (r) => JSON.stringify([r.name ?? r.label, r.url ?? r.username].map((x) => String(x ?? '').trim()));
// known: what this page has seen of the list. One saved elsewhere since is not in it: main keeps that one, and it joins the rows
// (one save after another, each made up when its turn comes: one sent before the last answer would not know what that one saved)
let accessTurn = Promise.resolve();
function saveAccess(kind, removed = null) {
  const p = sheetProject(); if (!p) return Promise.resolve(); const x = accessRows(p);
  const mine = accessTurn.then(() => saveRows(p, x, kind, removed)); accessTurn = mine.catch(() => {}); return saving(mine);
}
async function saveRows(p, x, kind, removed) {
  const rows = x[kind]; const bad = (r) => (kind === 'env' ? envProblem(r, rows) : accProblem(r, rows));
  // a row that is incomplete is left out while it is new, and stays as it was stored when it is not: emptying a box loses nothing
  const at = rows.map((_, i) => i).filter((i) => !bad(rows[i]) || rows[i].stored); const ok = at.map((i) => (bad(rows[i]) ? { ...rows[i].stored } : { ...rows[i] }));
  const boxes = kind === 'acc' ? rows.map((_, i) => document.querySelector(`#sheet [data-access="acc:${i}:password"]`)) : [];
  const typed = boxes.map((b) => b?.value ?? '');
  const part = kind === 'env' ? { environments: ok.map((e) => ({ name: e.name, url: e.url, envFile: e.envFile ?? '', ...(e.stored?.name ? { was: e.stored.name } : {}) })), known: x.known.env } : { known: x.known.acc, accounts: ok.map((a, n) => ({ label: a.label, username: a.username, env: a.env ?? '', password: typed[at[n]], ...(rows[at[n]].restore ? { restore: rows[at[n]].restore } : {}) })), ...(removed ? { removed } : {}) };
  let mine = at.map((i) => rows[i]); // (a row may be taken away while the answer is on its way: it is found again by itself, not by its place)
  const sent = at.map((i) => (bad(rows[i]) ? null : typedOf(rows[i]))); const r = await savePart(p, kind, part);
  // taken away elsewhere since this page read the list: it was not saved again, and leaves the page, which says so
  if (r.ok && r.gone?.length) {
    const out = mine.filter((m) => !m.restore && r.gone.includes(kind === 'env' ? String(m.stored?.name ?? m.name ?? '').trim() : m.env)); const kept = mine.map((m, n) => n).filter((n) => !out.includes(mine[n]));
    for (const m of out) { const n = rows.indexOf(m); if (n >= 0) rows.splice(n, 1); } for (const l of [at, sent]) l.splice(0, l.length, ...kept.map((n) => l[n])); mine = kept.map((n) => mine[n]);
    sheet.said = { ...sheet.said, [kind]: { ok: false, text: `Saved, but without ${out.map((m) => `"${m.name ?? m.label}"`).join(', ')}: removed elsewhere while this page was open. Add ${out.length > 1 ? 'them' : 'it'} again if ${out.length > 1 ? 'they are' : 'it is'} still needed.` } };
  }
  if (r.ok) (kind === 'acc' ? r.project.accounts : r.project.environments).forEach((a, i) => {
    const row = mine[i]; const { passwordSet, ...s } = a; if (!row) { rows.push({ ...a, stored: s }); return; } const n = rows.indexOf(row); if (n < 0) return; const pw = typed[at[i]]; row.stored = s; if (sent[i] != null) row.sent = sent[i]; if (row.restore && kind === 'acc' && !passwordSet) row.lostPw = true; delete row.restore;
    if (kind === 'acc') { Object.assign(row, { env: a.env, passwordSet }); const box = document.querySelector(`#sheet [data-access="acc:${n}:password"]`); if (box && box.value === pw) { if (pw) delete row.lostPw; box.value = ''; } }
  });
  if (r.ok) x.known = { env: r.project.environments.map((e) => e.name), acc: r.project.accounts.map((a) => a.env) };
  if (r.ok && !r.gone?.length && rows.some((x) => x.touched && bad(x))) sheet.said = null; // "saved" beside a row that is not would be wrong
  renderSheet();
}

/* ---------- Settings → App: how runs reach Claude ---------- */
function engineHtml() {
  const d = sheet.studio ?? {}; const e = d.engine ?? {}; const c = e.claude ?? {}; const key = e.mode === 'api-key';
  const refused = sheet.engineNo ? `<div class="g fail" style="width:auto" role="status">Not changed: ${esc(sheet.engineNo)}</div>` : '';
  if (e.unsure) return kv('Runs use', `<span class="sel"><select data-engine-mode aria-label="Runs use"><option value="" selected disabled>choose…</option><option value="claude-code">Claude Code on this computer</option><option value="api-key">A Claude API key</option></select>${icon('chevron')}</span>${refused}<div class="g warn" style="width:auto;text-align:left" data-engine-unsure role="alert">${esc(e.unsure)}</div>`);
  if (d.demo) return kv('Runs use', '<span>the demo engine</span>');
  const now = key ? (e.own?.checked && !e.own.version ? '<span class="g fail" style="width:auto">the Claude Code inside Test Lab does not start here: no run can start with a key</span>' : e.keySet ? '<span class="g pass" style="width:auto">✓ key saved</span>' : '<span class="g warn" style="width:auto">no key saved yet</span>')
    : !c.checked ? '<span class="dim">looking for it…</span>' : !c.installed ? '<span class="g fail" style="width:auto">not found: install it from claude.com/code and sign in</span>' : c.problem ? `<span class="g fail" style="width:auto">${c.problem === 'start' ? 'found, but it did not start: run "claude --version" in a terminal to see why' : 'it did not say whether it is signed in: run "claude auth status" in a terminal'}</span>` : c.old ? `<span class="g fail" style="width:auto">${esc(c.version ?? '')} is too old: run "claude update" in a terminal</span>` : !c.signedIn ? '<span class="g warn" style="width:auto">not signed in: run "claude auth login" in a terminal</span>' : `<span class="g pass" style="width:auto">✓ ${esc(c.version ?? '')}, signed in${c.plan ? ` · ${esc(c.plan)} plan` : ''}</span>`;
  return kv('Runs use', `<span class="frow2"><span class="sel"><select data-engine-mode aria-label="Runs use"><option value="claude-code" ${key ? '' : 'selected'}>Claude Code on this computer</option><option value="api-key" ${key ? 'selected' : ''}>A Claude API key</option></select>${icon('chevron')}</span>${now}${key ? '' : '<button type="button" class="btn" data-sheet="engine-check">check again</button>'}</span>
    ${refused}${key ? `<span class="frow2"><input type="password" data-sheet-claude-key aria-label="Claude API key" placeholder="${e.keySet ? 'new key' : 'sk-ant-…'}" autocomplete="off" style="width:260px"><button type="button" class="btn" data-sheet="claude-key">check and save</button>${said('key')}</span>` : ''}
    <div class="faint">${key ? `Billed to the organization the key belongs to. Runs use the Claude Code inside Test Lab.${c.checked && !c.installed ? ' The coordinator needs Claude Code installed on this computer; without it there is none.' : ''}` : 'Runs count toward your Claude plan, shared with your other Claude Code sessions.'}</div>`);
}

/* ---------- events ---------- */
document.addEventListener('input', (e) => {
  if (e.target.matches?.('[data-project-find]') && studio.builder) {
    const b = studio.builder; b.jira.find = e.target.value; const sel = document.querySelector('#studio [data-b="projectKey"]'); if (sel) sel.innerHTML = projectOptions(b).html;
  }
  if (e.target.matches?.('[data-env-pick]')) { // only shown on its button; no redraw, which would take the box from under the keys
    const id = e.target.dataset.envPick; const to = e.target.value; ((sheet.envPick ??= {})[sheetProject().id] ??= {})[id] = to;
    const b = e.target.closest('[data-env-gone]')?.querySelector('[data-sheet=env-pick]'); if (b) { b.textContent = pickSays(to); b.disabled = !to; } return;
  }
  const k = e.target.dataset?.access; if (!k) return;
  const [kind, i, f] = k.split(':'); const p = sheetProject(); const row = p && accessRows(p)[kind][Number(i)]; if (row && f !== 'password') row[f] = e.target.value; // a password stays in its box, not in this window's data
});
document.addEventListener('change', async (e) => {
  const t = e.target;
  if (t.matches?.('[data-part]')) return saving(partChanged(t)); if (t.matches?.('[data-plain-secret]')) return saving(savePlain(t));
  if (t.matches?.('[data-access]')) { const [kind, i] = t.dataset.access.split(':'); const rows = accessRows(sheetProject())[kind]; const row = rows[Number(i)]; if (row && !(kind === 'env' ? envProblem(row, rows) : accProblem(row, rows))) return saving(saveAccess(kind)); return; }
  if (t.matches?.('[data-engine-mode]')) {
    // a key that is typed and not saved goes with its box: asked first
    if (t.value !== 'api-key' && document.querySelector('#sheet [data-sheet-claude-key]')?.value.trim() && await confirmDialog('<h3>Go on without the key?</h3><div>The key you typed is not saved. It is saved with "check and save".</div>', [['stay', 'Keep editing', 'primary'], ['go', 'Drop the key', 'danger']]) !== 'go') { t.value = 'api-key'; return; }
    { const r = await S().engine({ mode: t.value }); sheet.engineNo = r?.ok === false ? r.error : null; } await loadAppInfo(); await loadStatus(); if (studio.builder) await loadStudio(); renderSheet(); if (studio.builder) renderStudio();
  }
});
// what could not be saved is tried again when its box is left once more: the folder may be back
document.addEventListener('focusout', (e) => {
  if (sheet.drawing || sheet.mode !== 'settings') return; const t = e.target; const p = sheetProject(); if (!p) return;
  if (t.matches?.('[data-part]') && sheet.held?.[p.id]?.[t.dataset.part] === t.value.trim() && (!t.matches('select') || /^Not saved/.test(sheet.said?.[t.dataset.part]?.text ?? ''))) saving(partChanged(t));
  else if (t.matches?.('[data-sheet-env]') && sheet.envFail && sheet.envEdit === t.value) saving(saveEnvName(t));
});
// leaving a row that is not complete says what it still needs (not while its next box is being filled in)
document.addEventListener('focusout', (e) => {
  if (sheet.drawing) return;
  const k = e.target.closest?.('#sheet .s-row')?.querySelector('[data-access]')?.dataset.access; if (!k || e.target.closest('.s-row')?.contains(e.relatedTarget)) return;
  const [kind, i] = k.split(':'); const p = sheetProject(); const rows = p && accessRows(p)[kind]; const row = rows?.[Number(i)]; if (!row || !(kind === 'env' ? envProblem(row, rows) : accProblem(row, rows))) return;
  row.touched = true; if (sheet.said?.[kind]?.ok) sheet.said = null; setTimeout(() => { if (sheet.mode === 'settings') renderSheet(); }, 0); // once the focus is where it was going
});
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('#sheet [data-sheet]'); if (!b) return; const act = b.dataset.sheet; const p = sheetProject();
  if (act === 'never' && p) { const never = p.practices?.moves?.never ?? []; const n = b.dataset.name; await savePart(p, 'never', { neverTouch: { name: n, on: !never.includes(n) } }); renderSheet(); }
  else if (act === 'env-pick' && p) {
    const id = b.dataset.id; const s = stageEnvs(p).find((x) => x.id === id); const to = s && envPick(p, s); if (!to) return; b.disabled = true;
    const r = await saving(savePart(p, `stageEnv.${id}`, { stageEnvironment: { id, environment: to } })); if (r.ok) delete sheet.envPick[p.id][id]; renderSheet();
    (r.ok ? document.querySelector(`#sheet [data-stage-env="${CSS.escape(id)}"] select`) ?? document.querySelector('#sheet [data-sheet=access-add][data-kind=env]') : document.querySelector(`#sheet [data-sheet=env-pick][data-id="${CSS.escape(id)}"]`))?.focus({ preventScroll: true });
  }
  else if (act === 'access-add' && p) { const x = accessRows(p); const kind = b.dataset.kind; x[kind].push(kind === 'env' ? { name: '', url: '' } : { label: '', username: '', env: '' }); sheet.said = null; renderSheet(); document.querySelector(`#sheet [data-access="${kind}:${x[kind].length - 1}:${kind === 'env' ? 'name' : 'label'}"]`)?.focus(); }
  else if (act === 'access-del' && p) {
    const kind = b.dataset.kind; let i = Number(b.dataset.i); const rows = accessRows(p)[kind];
    // (just after a new name was saved, the page has it for the stage already, and for the row a moment later: either counts)
    const name = kind === 'env' ? [rows[i]?.stored?.name, rows[i]?.name?.trim()].find((n) => testsOn(p, n).length) : null; const uses = name ? testsOn(p, name) : [];
    if (uses.length) {
      const row = rows[i]; const one = uses.length === 1; const names = uses.map((n) => `"${esc(n)}"`).join(' and ');
      const yes = await confirmDialog(`<h3>Remove "${esc(name)}"?</h3><p>The ${one ? 'stage' : 'stages'} ${names} ${one ? 'tests' : 'test'} on it. Without it, runs of ${one ? 'that stage' : 'those stages'} do not start until you choose another environment here.</p>`, [['keep', 'Keep it'], ['remove', 'Remove it', 'danger']]);
      i = accessRows(p)[kind] === rows ? rows.indexOf(row) : -1; if (yes !== 'remove' || i < 0) return; // (looked for again: the list may have changed under the question)
    }
    // the passwords typed in the rows after it move up with their rows
    const typed = kind === 'acc' ? rows.map((_, n) => document.querySelector(`#sheet [data-access="acc:${n}:password"]`)?.value ?? '') : [];
    const [row] = rows.splice(i, 1); const [pw] = typed.splice(i, 1); typed.forEach((v, n) => { const box = document.querySelector(`#sheet [data-access="acc:${n}:password"]`); if (box) box.value = v; });
    const id = Math.random().toString(36).slice(2, 10); const undo = row.stored || row.name?.trim() || row.label?.trim();
    if (undo) offerUndo({ id, pid: p.id, kind, i, row, pw: pw ?? '', hadPassword: !!row.passwordSet, name: (row.name ?? row.label ?? '').trim() });
    await saveAccess(kind, kind === 'acc' && row.env ? { env: row.env, id } : null); document.querySelector(undo ? `#sheet [data-sheet=access-undo][data-id="${id}"]` : `#sheet [data-sheet=access-add][data-kind=${kind}]`)?.focus({ preventScroll: true });
  } else if (act === 'access-undo' && p) {
    const u = (sheet.undos ?? []).find((x) => x.id === b.dataset.id && x.pid === p.id); if (!u) return; sheet.undos = sheet.undos.filter((x) => x !== u); clearTimeout(u.timer); const rows = accessRows(p)[u.kind];
    // its own row back in its place; the passwords typed in the rows after it move down with them
    const typed = u.kind === 'acc' ? rows.map((_, n) => document.querySelector(`#sheet [data-access="acc:${n}:password"]`)?.value ?? '') : [];
    const k = u.kind === 'env' ? 'name' : 'label'; const back = { ...u.row, touched: true, ...(u.hadPassword ? { restore: u.id } : {}) }; delete back.stored; delete back.sent;
    // its name was given to another one meanwhile: it comes back beside it under a free one, and says so
    back[k] = freeName(String(back[k] ?? '').trim(), rows, k); if (back[k] !== String(u.row[k] ?? '').trim()) Object.assign(back, { renamed: String(u.row[k]).trim(), backAs: back[k] });
    const at = Math.min(u.i, rows.length); rows.splice(at, 0, back); renderSheet();
    if (u.kind === 'acc') { typed.splice(at, 0, u.pw); typed.forEach((v, n) => { const box = document.querySelector(`#sheet [data-access="acc:${n}:password"]`); if (box) box.value = v; }); }
    await saveAccess(u.kind); document.querySelector(`#sheet [data-access="${u.kind}:${at}:${k}"]`)?.focus({ preventScroll: true });
  } else if (act === 'access-found' && p) {
    const f = foundInFolder(p)[Number(b.dataset.i)]; if (!f) return; const x = accessRows(p);
    if (f.kind === 'env') { x.env.push({ name: f.name, url: f.url, envFile: f.envFile ?? '' }); await saveAccess('env'); }
    else { x.acc.push({ label: f.name, username: '', env: f.env }); sheet.said = null; renderSheet(); document.querySelector(`#sheet [data-access="acc:${x.acc.length - 1}:username"]`)?.focus(); }
  } else if (act === 'engine-check') { b.textContent = 'checking…'; await S().engine({ recheck: true }); await loadAppInfo(); renderSheet(); }
  else if (act === 'claude-key') {
    const box = document.querySelector('#sheet [data-sheet-claude-key]'); const key = box?.value ?? ''; if (!key.trim()) { sheet.said = { key: { ok: false, text: 'Paste the key first.' } }; return renderSheet(); }
    b.textContent = 'checking…'; const r = await S().claudeKey(key); if (r.ok && box) box.value = ''; await loadAppInfo(); sheet.said = { key: r.ok ? { ok: true, text: 'saved' } : { ok: false, text: r.error } }; renderSheet();
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || !studio.builder || !quickSetup() || !e.target.closest?.('#studio .s-step')) return;
  // Enter in the narrowing box takes the first project left; in a Jira box it connects, in the folder box it goes on
  if (e.target.matches('[data-project-find]')) { const first = projectOptions(studio.builder).hit[0]; if (!first) return; e.preventDefault(); studio.builder.projectKey = first.key; studio.builder.disc = null; studio.builder.jira.error = null; renderStudio(); document.querySelector('#studio [data-s=next]')?.focus(); }
  else if (/^(jira\.|repo$)/.test(e.target.dataset?.b ?? '')) { e.preventDefault(); document.querySelector('#studio [data-s=next]')?.click(); }
}, true);
