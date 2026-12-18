/* Projects: the workflow builder that learns a team's setup, and the board where tickets are run, answered and
   approved. Secrets typed here go straight to the main process; this window never gets one back. */
'use strict';

const studio = { open: false, data: null, pid: null, status: null, sel: null, events: [], eventsRun: null, filter: null, filterResult: null, builder: null, note: null, busy: null, showTools: false, pane: 'activity', picks: {}, drafts: {}, defectEdits: {} };
const S = () => window.lab.studio;
const BUILD_STEPS = ['welcome', 'claude', 'jira', 'workflow', 'project', 'practices', 'review'];
const STEP_TITLES = { welcome: 'Welcome', claude: 'Claude', jira: 'Jira', workflow: 'Workflow', project: 'Application', practices: 'How you work', review: 'Review' };
const PURPOSE_LABEL = { prepare: 'plan the testing before it is built', 'pre-merge': 'test the change before it merges', test: 'test the ticket', confirm: 'confirm fixes on a shared environment', signoff: 'sign the ticket off', custom: 'something else (describe it)' };
const POSTS_LABEL = { comment: 'a comment', defects: 'defects', move: 'the status move', pr: 'a pull-request comment' };
// The same defaults the main process uses for a project that has not answered these questions.
const defaultPractices = () => ({ defects: { mode: 'comment', issueType: '', linkType: 'Relates', labels: [], template: '', attach: true }, moves: { never: [], skipLabel: '' },
  testData: { mode: 'create-cleanup', prefix: '', seed: '', notes: '' }, credentials: { source: 'keychain', note: '' }, comments: { maxWords: 0, mention: 'none', disclose: '', style: '' },
  preMerge: { where: 'none', previewUrl: '', codeRepos: [], start: '' }, github: { prComments: false } });
const copy = (o) => JSON.parse(JSON.stringify(o));
const newStage = (tpl = {}) => ({ id: `s${Math.random().toString(36).slice(2, 8)}`, name: tpl.name ?? '', purpose: tpl.purpose ?? 'custom', statuses: [...(tpl.statuses ?? [])], types: [], subtasks: false, jql: '', onPass: '', onFail: '',
  posts: { comment: tpl.purpose !== 'prepare', defects: tpl.purpose !== 'prepare', move: false, pr: tpl.purpose === 'pre-merge' }, here: true, environment: '', instructions: '' });
const STATE_LABEL = { 'needs-you': 'needs you', 'awaiting-approval': 'ready for approval', running: 'running', posting: 'posting', queued: 'queued', failed: 'did not finish', interrupted: 'interrupted', paused: 'paused', stopped: 'stopped', posted: 'posted', rejected: 'rejected', skipped: 'left the status' };
const STATE_CLASS = { 'needs-you': 'warn', 'awaiting-approval': 'warn', running: 'run', posting: 'run', queued: 'idle', failed: 'fail', interrupted: 'fail', paused: 'idle', stopped: 'idle', posted: 'pass', rejected: 'idle', skipped: 'idle' };

const project = () => studio.data?.projects.find((p) => p.id === studio.pid) ?? null;
const ticket = () => studio.status?.tickets.find((t) => t.key === studio.sel) ?? null;
const browse = (key) => { const p = project(); return p ? `https://${p.jira.site}/browse/${key}` : '#'; };
const setPath = (obj, path, value) => { const parts = path.split('.'); let o = obj; for (const k of parts.slice(0, -1)) o = o[k]; o[parts.at(-1)] = value; };
const getPath = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);

function newBuilder(from = null) {
  return {
    step: from ? 3 : 0, id: from?.id ?? null, name: from?.name ?? '',
    claude: { key: '', error: null, busy: false },
    jira: { site: from?.jira.site ?? '', email: from?.jira.email ?? '', token: '', me: null, projects: null, error: null, busy: false },
    projectKey: from?.jira.projectKey ?? '', disc: null, discError: null,
    wf: from ? { ...from.workflow, trigger: [...from.workflow.trigger], types: [...from.workflow.types], posts: { ...(from.workflow.posts ?? { comment: true, defects: true, move: true, pr: false }) } } : { trigger: [], types: [], onPass: '', onFail: '', assignedTo: 'anyone', posting: 'confirm', pollMinutes: 10, jql: '', name: 'Test', posts: { comment: true, defects: true, move: true, pr: false }, environment: '' },
    stages: from?.stages ? copy(from.stages).map((x) => ({ ...x, onPass: x.onPass ?? '', onFail: x.onFail ?? '' })) : [],
    practices: from?.practices ? { ...defaultPractices(), ...copy(from.practices) } : defaultPractices(), practicesSeen: !!from?.practices, githubToken: '', githubSet: !!from?.githubSet,
    labelsText: (from?.practices?.defects?.labels ?? []).join(', '), codeReposText: (from?.practices?.preMerge?.codeRepos ?? []).join('\n'),
    filters: from?.filters?.map((f) => ({ ...f })) ?? [], customJql: !!from?.workflow.jql, tests: {},
    team: from?.team ? from.team.map((t) => ({ ...t })) : [],
    repo: from?.repo ?? '', repoInfo: null,
    environments: from?.environments.map((e) => ({ ...e })) ?? [], accounts: from?.accounts.map((a) => ({ label: a.label, username: a.username, env: a.env, password: '', passwordSet: a.passwordSet })) ?? [],
    properties: from?.properties?.map((x) => ({ name: x.name, description: x.description, secret: x.secret, value: x.secret ? '' : x.value, valueSet: x.valueSet })) ?? [],
    notes: from?.notes ?? '', agent: from ? { ...from.agent } : { model: 'claude-opus-5-5', budgetUsd: 0, autonomy: 'auto' }, problems: null,
  };
}

async function loadStudio() {
  const r = await S().state();
  if (!r.ok) { studio.note = r.error; return; }
  studio.data = r;
  if (!studio.pid || !r.projects.some((p) => p.id === studio.pid)) studio.pid = r.active;
  if (studio.pid) await loadStatus();
}
async function loadStatus() {
  if (!studio.pid) { studio.status = null; return; }
  const r = await S().status(studio.pid);
  if (r.ok) studio.status = r;
  const t = ticket();
  const run = t?.runs?.at(-1)?.id ?? null;
  if (run !== studio.eventsRun) { studio.eventsRun = run; studio.events = run ? (await S().events(studio.pid, run)).events ?? [] : []; }
}
async function openStudio() { studio.open = true; renderStudio(); await loadStudio(); if (!studio.data?.projects.length && !studio.builder) studio.builder = newBuilder(); renderStudio(); }
async function findTickets(text) {
  const pid = studio.pid; if (!pid) return;
  studio.findText = String(text ?? ''); studio.filter = 'search'; studio.filterResult = null; renderStudio();
  studio.filterResult = await S().find(pid, 'search', studio.findText); renderStudio();
  document.querySelector('#s-find')?.focus();
}
// From the QA LOOP panel: straight to a project's ticket, where its run is followed and answered.
async function openProjectTicket(pid, key) {
  studio.open = true; renderStudio(); await loadStudio();
  if (studio.data?.projects.some((x) => x.id === pid)) { studio.pid = pid; studio.builder = null; studio.sel = key; studio.eventsRun = undefined; await loadStatus(); }
  renderStudio();
}
// From Settings: straight to a project's pickup query and saved filters.
async function openQueries(pid) {
  studio.open = true; renderStudio(); await loadStudio();
  const p = studio.data?.projects.find((x) => x.id === pid);
  if (!p) { studio.builder = newBuilder(); return renderStudio(); }
  studio.pid = p.id; studio.builder = newBuilder(p); renderStudio();
  const r = await S().jiraConnect({ site: p.jira.site, email: p.jira.email, token: '' });
  if (r.ok) Object.assign(studio.builder.jira, { me: r.me, projects: r.projects }); else { studio.builder.step = 2; studio.builder.jira.error = r.error; }
  await enterStep(); renderStudio();
  if (studio.builder?.step === 3) $('#studio .s-jql')?.scrollIntoView({ block: 'center' });
}
function closeStudio() { studio.open = false; renderStudio(); }

/* ---------- workflow builder ---------- */
const field = (label, input, hint = '') => `<label class="field"><span class="fl">${label}</span><span class="fi">${input}</span>${hint ? `<span class="fh">${hint}</span>` : ''}</label>`;
const text = (path, ph = '', type = 'text') => `<input type="${type}" data-b="${path}" value="${esc(getPath(studio.builder, path) ?? '')}" placeholder="${esc(ph)}" autocomplete="off" spellcheck="false">`;
const select = (path, options, { empty = null } = {}) => { const cur = getPath(studio.builder, path) ?? ''; return `<select data-b="${path}" data-rerender="1">${empty != null ? `<option value="">${esc(empty)}</option>` : ''}${options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${String(cur) === String(v) ? 'selected' : ''}>${esc(l)}</option>`; }).join('')}</select>`; };

// The same query the main process builds, shown as the person makes their choices.
function builtJql(b) {
  const q = (s) => `"${String(s).replace(/["\\]/g, '')}"`;
  const parts = [`project = ${q(b.projectKey)}`];
  if (b.wf.trigger.length) parts.push(`status in (${b.wf.trigger.map(q).join(', ')})`);
  if (b.wf.types.length) parts.push(`issuetype in (${b.wf.types.map(q).join(', ')})`);
  if (b.wf.assignedTo === 'me') parts.push('assignee = currentUser()');
  else if (/^field:customfield_(\d+)$/.test(b.wf.assignedTo)) parts.push(`cf[${b.wf.assignedTo.match(/(\d+)$/)[1]}] = currentUser()`);
  return `${parts.join(' AND ')} ORDER BY updated ASC`;
}
const testHtml = (t) => (!t ? '' : t.busy ? '<span class="dim">asking Jira…</span>' : t.ok ? `<span class="g pass">${t.count}${t.capped ? '+' : ''} ticket${t.count === 1 ? '' : 's'} match${t.count === 1 ? 'es' : ''}</span>${t.sample.length ? `<span class="dim">${t.sample.map((i) => `${esc(i.key)} (${esc(i.status ?? '?')})`).join(', ')}${t.count > t.sample.length ? '…' : ''}</span>` : ''}` : `<span class="g fail">${esc(t.error)}</span>`);

function builderStep() {
  const b = studio.builder; const d = studio.data ?? {};
  const step = BUILD_STEPS[b.step];
  if (step === 'welcome') return `<h2>Set up a project</h2>
    <p>Test Lab tests the tickets your team marks as ready, on your machine, with the Achilles testing method and Claude as the agent. It reads the ticket, exercises the application, writes durable tests and evidence, and drafts what to tell the team. You approve what is posted.</p>
    <p>The next steps take about five minutes. Test Lab looks at your Jira project and your repository and proposes a workflow; you confirm or correct it.</p>
    <div class="s-note"><b>What leaves this computer</b><ul>
      <li>To Claude (through Claude Code, on your Claude plan or an API key): ticket text, the files and pages the agent reads while testing, and its own notes.</li>
      <li>To your Jira site: reads of tickets, and after your approval a comment and a status move.</li>
      <li>Passwords, tokens and secret properties stay in this computer's keychain and reach a run as environment variables. The agent is told never to print them; if a command it runs prints one anyway, that output goes to Claude like any other, and Test Lab masks it in everything it keeps, shows and posts.</li></ul></div>`;
  if (step === 'claude') {
    const e = d.engine ?? { mode: 'claude-code', claude: {} }; const c = e.claude ?? {};
    const ccLine = !c.checked ? '<span class="dim">looking for Claude Code…</span>'
      : !c.installed ? '<span class="g fail">Claude Code is not installed on this computer.</span> <span class="dim">Install it from claude.com/code, sign in, then check again.</span>'
        : c.old ? `<span class="g fail">Claude Code ${esc(c.version)} is too old.</span> <span class="dim">Run <code>claude update</code> in a terminal, then check again.</span>`
          : !c.signedIn ? `<span class="g warn">Claude Code ${esc(c.version ?? '')} is installed but not signed in.</span> <span class="dim">Run <code>claude auth login</code> in a terminal, then check again.</span>`
            : `<span class="g pass">✓ Claude Code ${esc(c.version ?? '')}, signed in${c.method === 'claude.ai' ? ` with a Claude account${c.plan ? ` (${esc(c.plan)} plan)` : ''}` : ''}.</span>`;
    return `<h2>Claude</h2>
    <p>Runs are driven by Claude Code. Choose how Claude Code reaches Claude.</p>
    <label class="s-pick ${e.mode === 'claude-code' ? 'on' : ''}"><input type="radio" name="engine" data-engine="claude-code" ${e.mode === 'claude-code' ? 'checked' : ''}><span><b>Claude Code on this computer</b> <span class="faint">recommended</span><br>
      <span class="dim">Uses your installed Claude Code and its sign-in, so runs count toward your Claude plan's usage, shared with your other Claude Code sessions.</span><br>${ccLine} <button class="btn" data-s="engine-recheck">check again</button></span></label>
    <label class="s-pick ${e.mode === 'api-key' ? 'on' : ''}"><input type="radio" name="engine" data-engine="api-key" ${e.mode === 'api-key' ? 'checked' : ''}><span><b>An API key</b><br>
      <span class="dim">Uses the Claude Code runtime that ships with Test Lab and a key from the Claude Console; usage is billed to that key's organization.</span></span></label>
    ${e.mode === 'api-key' ? `${field(`${e.keySet ? '<span class="g pass">●</span>' : '<span class="g warn">○</span>'} API key`, `<input type="password" data-b="claude.key" value="${esc(b.claude.key)}" placeholder="${e.keySet ? 'saved · leave empty to keep it' : 'sk-ant-…'}" autocomplete="off" spellcheck="false"><button class="btn" data-s="claude-check" ${b.claude.busy ? 'disabled' : ''}>${b.claude.busy ? 'checking…' : 'check and save'}</button>`, d.keychain === false ? 'This computer has no keychain Test Lab can use; a key cannot be stored.' : 'Stored encrypted in this computer\'s keychain.')}` : ''}
    ${b.claude.error ? `<div class="g fail s-msg">${esc(b.claude.error)}</div>` : ''}
    ${d.demo ? '<div class="dim s-msg">Demo engine: nothing is needed here.</div>' : ''}`;
  }
  if (step === 'jira') return `<h2>Jira</h2>
    <p>Test Lab signs in as you, with an API token you create at id.atlassian.com → Security → API tokens. It needs to read the project and, after your approval, comment and move tickets.</p>
    ${field('Site', text('jira.site', 'yourteam.atlassian.net'))}${field('E-mail', text('jira.email', 'you@company.com'))}
    ${field('API token', `${text('jira.token', b.jira.me ? 'saved · leave empty to keep it' : 'paste the token', 'password')}<button class="btn" data-s="jira-connect" ${b.jira.busy ? 'disabled' : ''}>${b.jira.busy ? 'connecting…' : 'connect'}</button>`)}
    ${b.jira.error ? `<div class="g fail s-msg">${esc(b.jira.error)}</div>` : ''}
    ${b.jira.me ? `<div class="g pass s-msg">Signed in as ${esc(b.jira.me.name)}.${b.jira.fromPipeline ? ' <span class="dim">Using the Jira token the QA pipeline already has on this computer; nothing was copied.</span>' : ''}</div>${field('Project to test', select('projectKey', b.jira.projects.map((p) => [p.key, `${p.key} · ${p.name}`]), { empty: 'choose a project…' }))}` : ''}`;
  if (step === 'workflow') {
    if (b.discError) return `<h2>Workflow</h2><div class="g fail s-msg">${esc(b.discError)}</div><div class="frow2"><button class="btn" data-s="discover">try again</button></div>`;
    if (!b.disc) return '<h2>Workflow</h2><p class="dim">Reading the project\'s statuses, issue types, people and recent tickets…</p>';
    const D = b.disc;
    const chip = (s) => `<button class="s-status ${s.category} ${b.wf.trigger.includes(s.name) ? 'on' : ''}" data-s="trigger" data-name="${esc(s.name)}" title="${s.count} of the last ${D.sampled} updated tickets">${esc(s.name)}${s.count ? ` <span class="faint">${s.count}</span>` : ''}</button>`;
    const names = D.statuses.map((s) => s.name);
    return `<h2>Workflow <span class="faint">${esc(D.project)}</span></h2>
      <p>These are ${esc(D.project)}'s statuses, read from Jira and grouped by Jira's own category (the order inside a group is not the workflow order). The number is how many of the last ${D.sampled} updated tickets are in each. Click the status where tickets wait for a tester.</p>
      ${[['new', 'Not started'], ['indeterminate', 'In progress'], ['done', 'Done']].map(([cat, label]) => { const g = D.statuses.filter((x) => x.category === cat); return g.length ? `<div class="s-flow"><span class="s-cat">${label}</span>${g.map(chip).join('')}</div>` : ''; }).join('')}
      <div class="dim s-msg">${esc(b.wf.trigger.length ? `Test Lab picks up tickets in ${b.wf.trigger.map((s) => `"${s}"`).join(' or ')}.` : D.reasons.trigger)} ${b.wf.trigger.join() === D.proposal.trigger.join() && D.proposal.trigger.length ? `<span class="faint">${esc(D.reasons.trigger)}</span>` : ''}</div>
      <h3>Which tickets</h3>
      <div class="filters">${D.types.filter((t) => !t.subtask).map((t) => `<button class="${b.wf.types.includes(t.type) ? 'on' : ''}" data-s="type" data-name="${esc(t.type)}">${esc(t.type)}${t.inTrigger ? ` <span class="faint">${t.inTrigger}</span>` : ''}</button>`).join('')}</div>
      ${D.reasons.types ? `<div class="dim s-msg">${esc(D.reasons.types)} The numbers are tickets of each type waiting in that status.</div>` : ''}
      ${field('Whose tickets', select('wf.assignedTo', [['anyone', 'every ticket in that status'], ['me', 'only tickets assigned to me'], ...(D.testerField ? [[`field:${D.testerField.id}`, `only tickets where I am the ${D.testerField.name}`]] : [])]), esc(D.reasons.assignedTo ?? ''))}
      <h3>Pickup query</h3>
      <p class="dim">The Jira query (JQL) that decides which tickets Test Lab picks up. It is built from the choices above; write your own if you need labels, sprints, components or anything else Jira can filter on.</p>
      ${b.customJql ? `<textarea class="s-jql" data-b="wf.jql" rows="3" spellcheck="false" placeholder="project = SHOP AND status = &quot;Ready for QA&quot; AND labels = web">${esc(b.wf.jql)}</textarea>` : `<pre class="s-jql">${esc(builtJql(b))}</pre>`}
      ${b.customJql && b.wf.jql.trim() && !/\bproject\s*(=|in\b)/i.test(b.wf.jql) ? '<div class="g warn s-msg">This query does not name a project. Every ticket it matches can be tested, commented on and moved.</div>' : ''}
      <div class="frow2"><button class="btn" data-s="jql-test" data-which="pickup">test the query</button>${b.customJql ? '<button class="btn" data-s="jql-reset">go back to the built query</button>' : '<button class="btn" data-s="jql-custom">write my own</button>'}${testHtml(b.tests.pickup)}</div>
      <h3>Saved filters <span class="faint">optional</span></h3>
      <p class="dim">Other queries you want at hand on the board, for example "bugs fixed this sprint" or "my team's stories in review". Tickets from a filter are never picked up by themselves; you add them to the queue.</p>
      ${b.filters.map((f, i) => `<div class="s-row"><input type="text" data-b="filters.${i}.name" value="${esc(f.name)}" placeholder="name"><input type="text" class="wide" data-b="filters.${i}.jql" value="${esc(f.jql)}" placeholder="JQL, e.g. project = ${esc(D.project)} AND issuetype = Bug AND sprint in openSprints()" spellcheck="false"><button class="btn" data-s="jql-test" data-which="${i}">test</button><button class="btn" data-s="del-filter" data-i="${i}">remove</button></div>${b.tests[i] ? `<div class="frow2">${testHtml(b.tests[i])}</div>` : ''}`).join('')}
      <div class="frow2"><button class="btn" data-s="add-filter">+ filter</button></div>
      <h3>After the test</h3>
      ${field('When it passes, move to', select('wf.onPass', names, { empty: 'leave it where it is' }), esc(D.reasons.onPass))}
      ${field('When it fails, move to', select('wf.onFail', names, { empty: 'leave it where it is' }), esc(D.reasons.onFail))}
      ${field('Posting', select('wf.posting', [['confirm', 'I approve every comment before it is posted'], ['auto', 'post without asking']]), b.wf.posting === 'auto' ? 'Comments and status moves happen as soon as a run ends.' : 'Nothing reaches Jira until you approve the exact text.')}
      ${field('Check Jira every', `${select('wf.pollMinutes', [[5, '5 minutes'], [10, '10 minutes'], [30, '30 minutes'], [60, 'hour']])}`)}
      <h3>Team <span class="faint">${b.team.length} people who can be assigned</span></h3>
      <p class="dim">Roles are a reading of who holds tickets in which status. They tell the agent who to address; correct what is wrong.</p>
      <div class="s-team">${b.team.map((u, i) => [u, i]).sort((x, y) => (x[0].role === 'other') - (y[0].role === 'other')).map(([u, i]) => `<div><span>${esc(u.name)}</span>${select(`team.${i}.role`, [['tester', 'tester'], ['developer', 'developer'], ['other', 'other']])}</div>`).join('')}</div>`;
  }
  if (step === 'project') {
    const R = b.repoInfo;
    return `<h2>Application</h2>
      <p>Choose the folder the agent works in: the repository with the application or its tests. Tests and evidence it writes stay in that folder.</p>
      ${field('Folder', `${text('repo', '/path/to/repository')}<button class="btn" data-s="pick-repo">choose…</button>`)}
      ${R?.ok === false ? `<div class="g fail s-msg">${esc(R.error)}</div>` : ''}
      ${R?.ok ? `<div class="s-note"><b>${esc(R.name)}</b> ${R.isGit ? `· git${R.branch ? ` on ${esc(R.branch)}` : ''}` : '· <span class="g warn">not a git repository</span>'}${R.remote ? ` · ${esc(R.remote.replace(/^https?:\/\//, ''))}` : ''}
        <div class="dim">${R.frameworks.length ? `Test tools found: ${esc(R.frameworks.join(', '))}.` : 'No test framework found: the first run sets one up (Playwright).'} ${R.testDirs.length ? `Tests in ${esc(R.testDirs.join(', '))}.` : ''} ${R.ci.length ? `CI: ${esc(R.ci.join(', '))}.` : ''} ${R.achilles.journeyMap ? 'A journey map exists.' : ''}</div></div>` : ''}
      ${b.prereqs ? `<div class="s-note"><b>On this computer</b> ${['node', 'npm', 'git'].map((k) => (b.prereqs[k] ? `<span class="g pass">✓</span> ${k === 'node' ? 'Node.js' : k} <span class="faint">${esc(b.prereqs[k].replace(/^git version /, ''))}</span>` : `<span class="g fail">✗ ${k === 'node' ? 'Node.js' : k} not found</span>`)).join(' · ')}${b.prereqs.node && b.prereqs.npm ? '' : '<div class="dim">Runs execute the project\'s tests with Node.js. Install it from nodejs.org, then reopen Test Lab.</div>'}<div class="dim">Browsers for testing are downloaded by Playwright into the project on the first run (a few hundred MB).</div></div>` : ''}
      <h3>Test environments</h3>
      ${b.environments.map((e, i) => `<div class="s-row"><input type="text" data-b="environments.${i}.name" value="${esc(e.name)}" placeholder="staging"><input type="text" class="wide" data-b="environments.${i}.url" value="${esc(e.url)}" placeholder="https://staging.example.com"><button class="btn" data-s="del-env" data-i="${i}">remove</button></div>`).join('')}
      <div class="frow2"><button class="btn" data-s="add-env">+ environment</button></div>
      <h3>Test accounts</h3>
      <p class="dim">Passwords go to the keychain and reach a run only as an environment variable; they are never put in a prompt.</p>
      ${b.accounts.map((a, i) => `<div class="s-row"><input type="text" data-b="accounts.${i}.label" value="${esc(a.label)}" placeholder="Admin"><input type="text" class="wide" data-b="accounts.${i}.username" value="${esc(a.username)}" placeholder="username or e-mail"><input type="password" data-b="accounts.${i}.password" value="${esc(a.password)}" placeholder="${a.passwordSet ? 'saved' : 'password'}" autocomplete="off"><button class="btn" data-s="del-account" data-i="${i}">remove</button></div>`).join('')}
      <div class="frow2"><button class="btn" data-s="add-account">+ account</button></div>
      <h3>Integrations and custom properties</h3>
      <p class="dim">Anything the agent needs for the platforms you test with: API keys (BrowserStack, Stripe test mode, a feature-flag service, an e-mail inbox), hosts, tenant ids or flags. Each becomes an environment variable for every run and everything it starts; the agent is told the name and your description, never a secret's value. Secret values go to the keychain.</p>
      ${b.properties.map((x, i) => `<div class="s-row"><input type="text" data-b="properties.${i}.name" value="${esc(x.name)}" placeholder="NAME, e.g. BROWSERSTACK_ACCESS_KEY" spellcheck="false" style="width:230px"><input type="text" class="wide" data-b="properties.${i}.description" value="${esc(x.description)}" placeholder="what it is for, e.g. BrowserStack key for real-device runs"><input type="${x.secret ? 'password' : 'text'}" data-b="properties.${i}.value" value="${esc(x.value)}" placeholder="${x.secret && x.valueSet ? 'saved · leave empty to keep it' : 'value'}" autocomplete="off" spellcheck="false" style="width:190px"><label class="s-chk" title="Kept in the keychain and never shown again"><input type="checkbox" data-s-secret="${i}" ${x.secret ? 'checked' : ''}> secret</label><button class="btn" data-s="del-prop" data-i="${i}">remove</button></div>`).join('')}
      <div class="frow2"><button class="btn" data-s="add-prop">+ property</button></div>
      <h3>How the agent works</h3>
      ${field('Model', select('agent.model', [['claude-opus-5-5', 'Claude Opus 5.5'], ['claude-sonnet-5-5', 'Claude Sonnet 5.5 (cheaper)'], ['claude-fable-5-2', 'Claude Fable 5.2 (most capable)']]))}
      ${field('Supervision', select('agent.autonomy', [['auto', 'auto: Claude Code approves safe commands and asks me about the rest'], ['supervised', 'ask me before every command and change outside the project'], ['autonomous', 'run commands in the project folder without asking']]), 'Auto is Claude Code\'s auto mode: reading files and routine commands (listing files, git log, running the tests) go ahead, and anything it is unsure of waits for you. Supervised asks before every command. In every mode, pushing, pull requests, issues and publishing are refused; Test Lab posts to Jira itself after your approval.')}
      ${field('Spending limit per ticket', `${select('agent.budgetUsd', [[0, 'No limit'], [5, '$5'], [15, '$15'], [30, '$30'], [60, '$60']])}`, 'A run stops when its estimated cost reaches this; with no limit it runs until the work is done (on an API key, which is billed per token, it still stops at $100). On a Claude plan this is an estimate of usage, not a charge.')}
      ${field('Anything the agent should know', `<input type="text" data-b="notes" value="${esc(b.notes)}" placeholder="e.g. Feature flags are toggled in the admin panel; staging resets nightly">`)}`;
  }
  if (step === 'practices') return practicesStep();
  const env = b.environments.filter((e) => e.name && e.url);
  return `<h2>Review</h2>
    ${field('Project name', text('name', b.projectKey))}
    <div class="s-note"><ul>
      <li>Watch <b>${esc(b.projectKey || '—')}</b> on ${esc(b.jira.site || '—')} every ${esc(b.wf.pollMinutes)} minutes for ${esc(b.wf.types.join(', ') || 'tickets')} in ${b.wf.trigger.map((s) => `<b>${esc(s)}</b>`).join(' or ') || (b.customJql ? 'your query' : '<span class="g fail">no status chosen</span>')}${b.wf.assignedTo === 'me' ? ' assigned to you' : ''}${b.customJql && b.wf.jql ? `, picked up with your own query: <code>${esc(b.wf.jql)}</code>` : ''}.</li>
      <li>Test each one in <b>${esc(b.repo || '—')}</b>${env.length ? ` against ${env.map((e) => esc(e.name)).join(', ')}` : ''}, one at a time, ${b.agent.autonomy === 'autonomous' ? 'without asking before commands' : b.agent.autonomy === 'auto' ? 'in auto mode (asking only about commands it is unsure of)' : 'asking before every command'}, ${Number(b.agent.budgetUsd) > 0 ? `up to $${esc(b.agent.budgetUsd)} a ticket` : `with no spending limit${studio.data?.engine?.mode === 'api-key' ? ' (on an API key a run still stops at $100)' : ''}`}.</li>
      ${b.properties.filter((x) => x.name).length ? `<li>Give every run ${b.properties.filter((x) => x.name).length} integration propert${b.properties.filter((x) => x.name).length === 1 ? 'y' : 'ies'}: ${b.properties.filter((x) => x.name).map((x) => `<code>${esc(x.name)}</code>${x.secret ? ' (secret)' : ''}`).join(', ')}.</li>` : ''}
      <li>${b.wf.posting === 'auto' ? 'Post what a run drafts without asking (a draft the checks flag still waits for you)' : 'Hold everything a run wants to send until you approve it'}.</li>
      ${allBuilderStages(b).map((st) => `<li><b>${esc(st.name || 'unnamed stage')}</b> <span class="faint">${esc(PURPOSE_LABEL[st.purpose] ?? '')}</span>: ${st.here ? '' : '<span class="dim">runs on a teammate\'s computer, not here.</span> '}picks up ${(st.id === 'main' ? b.customJql && b.wf.jql.trim() : st.jql) || !st.statuses.length ? 'with your own query' : st.statuses.map((x) => `<b>${esc(x)}</b>`).join(' or ')}; may send ${writesOf(b, st)}.</li>`).join('')}
      ${b.practices.moves.never.length ? `<li>Never pick up, comment on or move tickets in ${b.practices.moves.never.map((x) => `<b>${esc(x)}</b>`).join(', ')}${b.practices.moves.skipLabel ? `, or with the label <b>${esc(b.practices.moves.skipLabel)}</b>` : ''}.</li>` : ''}
      <li>Test data: ${esc({ existing: 'use what exists, create and delete nothing', 'create-cleanup': 'create what a test needs and clean it up', 'create-keep': 'create what a test needs and leave it', seed: `seed it with ${b.practices.testData.seed || 'the seed command'}` }[b.practices.testData.mode])}.</li></ul></div>
    ${reviewWarnings(b).map((w) => `<div class="s-warn">${esc(w)}</div>`).join('')}
    ${b.problems ? `<div class="g fail s-msg">${b.problems.map(esc).join('<br>')}</div>` : ''}
    <p class="dim">The loop starts switched off. Turn it on from the project board, or run a single ticket first.</p>`;
}

// What on the Review step deserves a second look: settings that send without approval, close tickets,
// or can never pick anything up. Each is a sentence the person can act on; none blocks saving.
function reviewWarnings(b) {
  const out = []; const cat = new Map((b.disc?.statuses ?? []).map((s) => [s.name, s.category]));
  const stages = allBuilderStages(b);
  if (b.wf.posting === 'auto') out.push('Automatic posting is on: comments, defects and status moves go to Jira as soon as a run ends, without your approval. Choose "I approve every comment before it is posted" on the Workflow step unless that is what you want.');
  for (const st of stages) for (const to of [st.onPass, st.onFail]) if (to && st.posts?.move !== false && cat.get(to) === 'done' && !/\btested\b|verified|accepted/i.test(to)) out.push(`"${st.name || 'A stage'}" moves tickets to "${to}", which Jira counts as finished: Test Lab would close tickets by itself.`);
  const owner = new Map();
  for (const st of stages) {
    const byQuery = st.id === 'main' ? b.customJql && b.wf.jql.trim() : !!st.jql;
    if (byQuery) continue;
    for (const s of st.statuses) { if (owner.has(s)) out.push(`"${s}" is picked up by both "${owner.get(s)}" and "${st.name || 'a stage'}". A ticket goes to the first stage that matches, so "${st.name || 'that stage'}" never gets tickets in "${s}".`); else owner.set(s, st.name || 'a stage'); }
    const early = st.purpose === 'pre-merge' ? st.statuses.filter((s) => cat.get(s) === 'new') : [];
    if (early.length) out.push(`"${st.name}" tests the change before it merges but picks up ${early.map((s) => `"${s}"`).join(', ')}, which Jira counts as not started: there is no change to test yet, so those runs end blocked.`);
  }
  return out;
}

function allBuilderStages(b) {
  return [{ id: 'main', name: b.wf.name || 'Test', purpose: 'test', statuses: b.wf.trigger, onPass: b.wf.onPass, onFail: b.wf.onFail, posts: b.wf.posts, here: true }, ...b.stages.map((x) => ({ ...x, here: x.here !== false && x.here !== 'false' }))];
}
// In words: every write one stage may make, as the person will read it before approving.
function writesOf(b, st) {
  const pr = b.practices; const out = [];
  if (st.posts.comment) out.push('a comment');
  if (st.posts.defects) out.push(pr.defects.mode === 'subtask' ? `each defect as a <b>${esc(pr.defects.issueType || '?')}</b> sub-task` : pr.defects.mode === 'issue' ? `each defect as a linked <b>${esc(pr.defects.issueType || '?')}</b>` : 'defects inside the comment');
  if ((st.posts.comment || st.posts.defects) && pr.defects.attach) out.push('evidence as attachments');
  if (st.posts.move && (st.onPass || st.onFail)) out.push(`the move${st.onPass ? ` to <b>${esc(st.onPass)}</b> on a pass` : ''}${st.onPass && st.onFail ? ' and' : ''}${st.onFail ? ` to <b>${esc(st.onFail)}</b> on a fail` : ''}`);
  if (st.posts.pr && pr.github.prComments) out.push('a pull-request comment');
  return out.length ? out.join(', ') : 'nothing (it only reports to you)';
}
const chk = (path, label) => `<label class="s-chk"><input type="checkbox" data-bc="${path}" ${getPath(studio.builder, path) ? 'checked' : ''}> ${label}</label>`;
const radio = (path, value, label, hint = '') => `<label class="s-pick ${getPath(studio.builder, path) === value ? 'on' : ''}"><input type="radio" name="${path}" data-b="${path}" data-rerender="1" value="${esc(value)}" ${getPath(studio.builder, path) === value ? 'checked' : ''}><span><b>${label}</b>${hint ? `<br><span class="dim">${hint}</span>` : ''}</span></label>`;

function practicesStep() {
  const b = studio.builder; const D = b.disc; const R = b.repoInfo?.ok ? b.repoInfo : null; const pr = b.practices;
  const statusNames = D?.statuses.map((x) => x.name) ?? [];
  const envNames = b.environments.map((e) => e.name).filter(Boolean);
  const chips = (kind, i, picked) => `<div class="filters">${statusNames.map((n) => `<button class="${picked.includes(n) ? 'on' : ''}" data-s="${kind}" data-i="${i}" data-name="${esc(n)}">${esc(n)}</button>`).join('')}</div>`;
  const used = new Set(b.stages.map((x) => x.purpose));
  const sugg = (D?.stageSuggestions ?? []).filter((x) => !used.has(x.purpose));
  const stageCard = (st, i) => `<div class="s-stage">
      <div class="s-row"><input type="text" data-b="stages.${i}.name" value="${esc(st.name)}" placeholder="name, e.g. Before merge" style="width:220px">${select(`stages.${i}.purpose`, Object.entries(PURPOSE_LABEL))}<span class="grow"></span><button class="btn" data-s="del-stage" data-i="${i}">remove</button></div>
      <div class="dim s-msg">Picks up tickets in:</div>${chips('stage-status', i, st.statuses)}
      ${field('When it passes, move to', select(`stages.${i}.onPass`, statusNames, { empty: 'leave it where it is' }))}
      ${field('When it fails, move to', select(`stages.${i}.onFail`, statusNames, { empty: 'leave it where it is' }))}
      <div class="s-row">May send: ${Object.entries(POSTS_LABEL).map(([k, l]) => chk(`stages.${i}.posts.${k}`, l)).join('')}</div>
      ${field('Runs on', select(`stages.${i}.here`, [['true', 'this computer'], ['false', 'a teammate\'s computer (Test Lab here leaves it alone)']]))}
      ${envNames.length ? field('Environment', select(`stages.${i}.environment`, envNames, { empty: 'any of the project\'s environments' })) : ''}
      ${field('What the agent should do here', `<input type="text" data-b="stages.${i}.instructions" value="${esc(st.instructions)}" placeholder="e.g. re-test each Rework sub-task on staging and close the loop on it">`)}</div>`;
  return `<h2>How you work</h2>
    <p>Every team tests a little differently: when testing starts, how a defect is reported, which tickets are off limits, where test data comes from. Test Lab proposes answers from what it read in Jira and the repository; correct what is wrong. A run is told all of this, and Test Lab itself enforces what it posts and moves.</p>

    <h3>Stages</h3>
    <p class="dim">A stage is one point in your workflow where testing happens. Most teams have one; some also test before the merge, confirm fixes on a shared environment, or sign the ticket off. Test Lab checks each stage's statuses; a ticket that moves on to the next stage carries what the earlier ones found.</p>
    <div class="s-stage"><div class="s-row"><input type="text" data-b="wf.name" value="${esc(b.wf.name ?? 'Test')}" style="width:220px"><span class="dim">${esc(PURPOSE_LABEL.test)} · picks up ${b.wf.trigger.map((x) => `"${esc(x)}"`).join(' or ') || 'your query'} (set on the Workflow step)</span></div>
      <div class="s-row">May send: ${Object.entries(POSTS_LABEL).map(([k, l]) => chk(`wf.posts.${k}`, l)).join('')}</div>
      ${envNames.length ? field('Environment', select('wf.environment', envNames, { empty: 'any of the project\'s environments' })) : ''}</div>
    ${b.stages.map(stageCard).join('')}
    ${sugg.map((x) => `<div class="s-msg dim">Suggested: <b>${esc(x.name)}</b>. ${esc(x.reason)} <button class="btn" data-s="add-stage" data-tpl="${esc(JSON.stringify(x))}">+ add it</button></div>`).join('')}
    <div class="frow2"><button class="btn" data-s="add-stage" data-tpl="">+ add a stage</button></div>

    <h3>Defects</h3>
    <p class="dim">${esc(D?.practices?.defects?.reason ?? 'How does your team report a defect it finds while testing?')}</p>
    ${radio('practices.defects.mode', 'comment', 'In the ticket comment', 'The comment lists what is wrong; nothing else is created.')}
    ${radio('practices.defects.mode', 'subtask', 'As a sub-task of the ticket', 'One sub-task per defect, under the ticket being tested.')}
    ${radio('practices.defects.mode', 'issue', 'As its own issue, linked to the ticket', 'One issue per defect, linked back to the ticket.')}
    ${pr.defects.mode !== 'comment' ? `${field('Issue type', select('practices.defects.issueType', (D?.types ?? []).filter((t) => (pr.defects.mode === 'subtask') === t.subtask).map((t) => t.type), { empty: 'choose…' }))}
      ${pr.defects.mode === 'issue' ? field('Link type', select('practices.defects.linkType', D?.practices?.linkTypes?.length ? D.practices.linkTypes : ['Relates'])) : ''}
      ${field('Labels', `<input type="text" data-b="labelsText" value="${esc(b.labelsText)}" placeholder="e.g. qa-found, regression">`, 'Comma separated; added to every defect Test Lab files.')}
      ${field('Format', `<textarea data-b="practices.defects.template" rows="4" placeholder="Steps to reproduce:\nExpected:\nActual:\nEnvironment:">${esc(pr.defects.template)}</textarea>`, 'How a defect is written in your team. The agent follows it.')}` : ''}
    ${chk('practices.defects.attach', 'attach evidence (screenshots, videos, reports) to the ticket')}

    <h3>Ticket moves</h3>
    <p class="dim">Statuses Test Lab never picks up, comments on or moves a ticket into. ${esc(D?.reasons?.never ?? '')}</p>
    ${chips('never', -1, pr.moves.never)}
    ${field('Skip label', `<input type="text" data-b="practices.moves.skipLabel" value="${esc(pr.moves.skipLabel)}" placeholder="e.g. no-qa">`, 'A ticket with this label is left alone, whatever its status.')}

    <h3>Test data</h3>
    ${radio('practices.testData.mode', 'existing', 'Use what is already there', 'The environment has the data and accounts tests need. Create and delete nothing.')}
    ${radio('practices.testData.mode', 'create-cleanup', 'Create it and clean up', 'Each test creates the records it needs and removes them afterwards.')}
    ${radio('practices.testData.mode', 'create-keep', 'Create it and leave it', 'Records are created with a recognisable prefix and kept.')}
    ${radio('practices.testData.mode', 'seed', 'Seed it with a command', R?.seedScripts?.length ? `Found in package.json: ${esc(R.seedScripts.join(', '))}.` : 'The team has a script that sets the data up.')}
    ${pr.testData.mode === 'seed' ? field('Seed command', `<input type="text" data-b="practices.testData.seed" value="${esc(pr.testData.seed)}" placeholder="npm run db:seed">`) : ''}
    ${/^create/.test(pr.testData.mode) ? field('Name prefix', `<input type="text" data-b="practices.testData.prefix" value="${esc(pr.testData.prefix)}" placeholder="e.g. qa-">`) : ''}
    ${field('Anything else about data', `<input type="text" data-b="practices.testData.notes" value="${esc(pr.testData.notes)}" placeholder="e.g. staging is reset every night; never touch the demo company">`)}

    <h3>Credentials</h3>
    ${radio('practices.credentials.source', 'keychain', 'The test accounts entered on the Application step', 'Passwords are kept in this computer\'s keychain.')}
    ${radio('practices.credentials.source', 'repo-env', 'The repository\'s own env files', R?.envEnvironments?.length ? `Found: ${esc(R.envEnvironments.map((x) => `${x.file}${x.tracked ? ' (tracked)' : ''}`).join(', '))}. The agent loads them; Test Lab never reads their values.` : 'Per-environment files such as .env.staging.')}
    ${radio('practices.credentials.source', 'other', 'Somewhere else', 'A password manager or a shared vault: say where.')}
    ${pr.credentials.source === 'other' ? field('Where', `<input type="text" data-b="practices.credentials.note" value="${esc(pr.credentials.note)}" placeholder="e.g. 1Password vault QA, item per environment">`) : ''}
    ${pr.credentials.source === 'repo-env' && R?.envEnvironments?.some((x) => x.url) ? `<div class="frow2"><button class="btn" data-s="env-from-files">use these as the test environments</button><span class="dim">${esc(R.envEnvironments.filter((x) => x.url).map((x) => `${x.name}: ${x.url}`).join(' · '))}</span></div>` : ''}

    <h3>Comments</h3>
    ${field('At most', `<input type="number" min="0" max="2000" data-b="practices.comments.maxWords" value="${esc(pr.comments.maxWords || '')}" placeholder="no limit" style="width:110px"> words`, 'A longer draft is flagged before you approve it, and never posted automatically.')}
    ${field('House style', `<input type="text" data-b="practices.comments.style" value="${esc(pr.comments.style)}" placeholder="e.g. verdict first; Dutch for the product owner; mention the developer">`)}
    ${field('Closing line', `<input type="text" data-b="practices.comments.disclose" value="${esc(pr.comments.disclose)}" placeholder="none, e.g. Tested with Test Lab">`, 'Added to every comment. Without one, a draft that mentions a tool or AI is flagged.')}

    <h3>Before merge</h3>
    <p class="dim">Only for a stage that tests the change before it merges: where that change can be reached.</p>
    ${radio('practices.preMerge.where', 'none', 'Nowhere before the merge')}
    ${radio('practices.preMerge.where', 'preview', 'A preview environment per pull request')}
    ${pr.preMerge.where === 'preview' ? field('Preview address', `<input type="text" data-b="practices.preMerge.previewUrl" value="${esc(pr.preMerge.previewUrl)}" placeholder="https://pr-{number}.preview.example.com">`, 'One web address, no spaces. {number} becomes the pull request number, {branch} its branch.') : ''}
    ${radio('practices.preMerge.where', 'local', 'This computer, from the code repositories')}
    ${pr.preMerge.where === 'local' ? `${field('Code repositories', `<textarea data-b="codeReposText" rows="2" placeholder="/path/to/frontend\n/path/to/backend">${esc(b.codeReposText)}</textarea>`, 'One folder per line. The agent checks the branch out in a worktree of its own and never changes your checkouts.')}
      ${field('Start command', `<input type="text" data-b="practices.preMerge.start" value="${esc(pr.preMerge.start)}" placeholder="docker compose up -d && npm run dev">`)}` : ''}
    ${chk('practices.github.prComments', 'stages may comment on the pull request (GitHub)')}
    ${pr.github.prComments ? field(`${b.githubSet ? '<span class="g pass">●</span>' : '<span class="g warn">○</span>'} GitHub token`, `<input type="password" data-b="githubToken" value="${esc(b.githubToken)}" placeholder="${b.githubSet ? 'saved · leave empty to keep it' : 'a fine-grained token with pull-request write access'}" autocomplete="off">`, 'Kept in the keychain. Only Test Lab uses it, after your approval; the agent never sees it.') : ''}`;
}

function builderHtml() {
  const b = studio.builder;
  const last = b.step === BUILD_STEPS.length - 1;
  return `<div class="s-build"><div class="s-steps">${BUILD_STEPS.map((s, i) => `<span class="${i === b.step ? 'on' : i < b.step ? 'done' : ''}">${i < b.step ? '✓' : i + 1} ${STEP_TITLES[s]}</span>`).join('')}</div>
    <div class="s-step">${builderStep()}</div>
    ${studio.note ? `<div class="g fail s-msg s-navnote">${esc(studio.note)}</div>` : ''}
    <div class="s-nav">${studio.data?.projects.length ? '<button class="btn" data-s="builder-cancel">cancel</button>' : ''}<span class="grow"></span>${b.step > 0 ? '<button class="btn" data-s="back">← back</button>' : ''}<button class="btn primary" data-s="${last ? 'create' : 'next'}" ${studio.busy === 'create' ? 'disabled' : ''}>${last ? (b.id ? 'save project' : 'create project') : 'continue →'}</button></div></div>`;
}

async function enterStep() {
  const b = studio.builder; if (!b) return; const step = BUILD_STEPS[b.step];
  if (step === 'workflow' && !b.disc) await discover();
  if (step === 'project' && !b.prereqs) { const r = await S().prereqs(); if (studio.builder !== b) return; b.prereqs = r; renderStudio(); }
  if (step === 'project' && b.repo && !b.repoInfo) await inspectRepo(b);
}
async function discover() {
  const b = studio.builder; if (!b) return; b.disc = null; b.discError = null; renderStudio();
  const r = await S().jiraDiscover({ site: b.jira.site, email: b.jira.email, projectKey: b.projectKey });
  if (studio.builder !== b) return;
  if (!r.ok) { b.discError = r.error; renderStudio(); return; }
  b.disc = r;
  if (!b.id || !b.wf.trigger.length) Object.assign(b.wf, { trigger: [...r.proposal.trigger], types: [...r.proposal.types], onPass: r.proposal.onPass ?? '', onFail: r.proposal.onFail ?? '', assignedTo: r.proposal.assignedTo ?? 'anyone' });
  if (!b.practicesSeen && r.practices) {
    const pd = r.practices.defects; Object.assign(b.practices.defects, { mode: pd.mode, issueType: pd.issueType, linkType: pd.linkType });
    b.practices.moves.never = [...r.practices.never];
  }
  const known = new Map(b.team.map((t) => [t.accountId, t.role]));
  b.team = r.team.map((u) => ({ accountId: u.accountId, name: u.name, role: known.get(u.accountId) ?? u.role }));
  renderStudio();
}
// Work on the builder that asked: the person may have closed or replaced it while the answer was on its way.
async function inspectRepo(b = studio.builder) {
  if (!b) return;
  const info = await S().repoDiscover(b.repo);
  if (studio.builder !== b) return;
  b.repoInfo = info;
  const R = b.repoInfo;
  if (R.ok) {
    if (!b.environments.length) { const used = new Map(); b.environments = R.urls.map((url, i) => { let name = /stag/i.test(url) ? 'staging' : /local|127\.0/i.test(url) ? 'local' : `environment ${i + 1}`; const n = (used.get(name) ?? 0) + 1; used.set(name, n); if (n > 1) { let port = ''; try { port = new URL(url).port; } catch { /* odd url */ } name = port ? `${name} :${port}` : `${name} ${n}`; } return { name, url }; }); }
    if (!b.practicesSeen) {
      if (!b.practices.testData.seed && R.seedScripts?.length) b.practices.testData.seed = R.seedScripts[0];
      if (R.envEnvironments?.some((x) => !x.tracked)) b.practices.credentials.source = 'repo-env';
    }
    if (!b.accounts.length) { const users = R.accountVars.filter((n) => /(USER|USERNAME|EMAIL|LOGIN)(_|$)/.test(n)); b.accounts = users.slice(0, 6).map((n) => ({ label: n.replace(/_(USER|USERNAME|EMAIL|LOGIN).*$/, '').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()), username: '', password: '', env: n.replace(/_(USER|USERNAME|EMAIL|LOGIN).*$/, '') })); }
  }
  renderStudio();
}
function canLeave() {
  const b = studio.builder; const step = BUILD_STEPS[b.step]; const d = studio.data ?? {};
  if (step === 'claude' && !d.demo && !d.canRun) return d.engine?.mode === 'api-key' ? 'Check and save a Claude API key, or choose Claude Code.' : 'Claude Code needs to be installed and signed in (see above), or choose an API key.';
  if (step === 'jira' && (!b.jira.me || !b.projectKey)) return b.jira.me ? 'Choose the project to test.' : 'Connect to Jira to continue.';
  if (step === 'workflow' && !b.wf.trigger.length && !(b.customJql && b.wf.jql.trim())) return 'Click the status where tickets wait for a tester, or write your own pickup query.';
  if (step === 'workflow') { const st = allBuilderStages(b)[0]; for (const to of [st.onPass, st.onFail]) if (to && b.practices.moves.never.includes(to)) return `"${st.name || 'A stage'}" would move a ${to === st.onPass ? 'passed' : 'failed'} ticket to "${to}", which is on the never-touch list (Test Lab never moves tickets into it). Choose the status a ${to === st.onPass ? 'tested' : 'failed'} ticket goes to before it is closed, or "leave it where it is". Take "${to}" off the never-touch list (How you work) only if Test Lab should close tickets.`; }
  if (step === 'project' && !b.repo) return 'Choose the project folder.';
  if (step === 'practices') {
    if (b.practices.defects.mode !== 'comment' && !b.practices.defects.issueType) return 'Choose the issue type defects are filed as.';
    const bad = b.stages.find((x) => !x.name.trim() || !x.statuses.length); if (bad) return `Give every stage a name and the status it picks tickets up in${bad.name ? ` ("${bad.name}")` : ''}.`;
    const pm = b.practices.preMerge; const url = String(pm.previewUrl ?? '').trim();
    if (pm.where === 'preview' && !url) return 'Give the preview address under Before merge, such as https://pr-{number}.preview.example.com.';
    if (pm.where === 'preview' && !/^https?:\/\/\S+$/.test(url)) return 'The preview address must be one web address starting with http:// or https://, with no spaces. Put notes about other environments in "Anything the agent should know" on the Application step.';
    for (const st of allBuilderStages(b)) for (const to of [st.onPass, st.onFail]) if (to && b.practices.moves.never.includes(to)) return `"${st.name || 'A stage'}" would move a ${to === st.onPass ? 'passed' : 'failed'} ticket to "${to}", which is on the never-touch list (Test Lab never moves tickets into it). Choose the status a ${to === st.onPass ? 'tested' : 'failed'} ticket goes to before it is closed, or "leave it where it is". Take "${to}" off the never-touch list (How you work) only if Test Lab should close tickets.`;
  }
  return null;
}
async function createProject() {
  const b = studio.builder; studio.busy = 'create'; renderStudio();
  const passwords = {}; const accounts = b.accounts.filter((a) => a.label && a.username).map((a, i) => { const env = (a.env || `ACCOUNT_${i + 1}`).toUpperCase().replace(/[^A-Z0-9_]/g, '_'); if (a.password) passwords[env] = a.password; return { label: a.label, username: a.username, env }; });
  const secrets = {}; const properties = b.properties.filter((x) => x.name.trim()).map((x) => { const name = x.name.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_'); if (x.secret && x.value) secrets[name] = x.value; return { name, description: x.description, secret: x.secret, value: x.secret ? '' : x.value }; });
  const practices = copy(b.practices);
  practices.defects.labels = b.labelsText.split(',').map((x) => x.trim()).filter(Boolean);
  practices.preMerge.codeRepos = b.codeReposText.split('\n').map((x) => x.trim()).filter(Boolean);
  const stages = b.stages.map((x) => ({ ...x, here: x.here !== false && x.here !== 'false' }));
  const r = await S().saveProject({ secrets, githubToken: b.githubToken, project: { stages, practices, properties, id: b.id, name: b.name || b.projectKey, repo: b.repo, jira: { site: b.jira.site, email: b.jira.email, projectKey: b.projectKey }, workflow: { ...b.wf, jql: b.customJql ? b.wf.jql : '' }, filters: b.filters, environments: b.environments, accounts, team: b.team, agent: b.agent, notes: b.notes }, passwords });
  studio.busy = null;
  if (!r.ok) { b.problems = r.problems ?? [r.error]; renderStudio(); return; }
  studio.builder = null; studio.pid = r.project.id; studio.sel = null;
  await loadStudio(); renderStudio();
  await S().poll(studio.pid); await loadStatus(); renderStudio();
}

/* ---------- project board ---------- */
function requestHtml(q) {
  if (q.kind === 'permission') return `<div class="s-req"><b>May it do this?</b><div class="tx"><span class="faint">${esc(q.tool)}</span> ${esc(q.text)}</div><div class="frow2"><button class="btn primary" data-s="allow" data-id="${esc(q.id)}">allow</button><button class="btn" data-s="deny" data-id="${esc(q.id)}">don't allow</button></div></div>`;
  // picks and typed drafts live outside the status object: a run event reloads the status and redraws this block,
  // and a partly answered set of questions must survive that
  const picks = studio.picks[q.id] ?? {};
  const done = q.questions.filter((x) => picks[x.question] != null).length;
  const progress = q.questions.length > 1 ? `<div class="faint" style="margin-top:6px">${done} of ${q.questions.length} answered${done ? '' : ''} · the run continues once every question has an answer</div>` : '';
  return `<div class="s-req"><b>It is asking you</b>${q.questions.map((x, qi) => {
    const got = picks[x.question];
    return `<div class="q">${got != null ? '<span class="g pass">✓</span> ' : ''}${esc(x.question)}</div><div class="frow2">${x.options.map((o) => `<button class="btn ${got === o.label ? 'primary' : ''}" data-s="choose" data-id="${esc(q.id)}" data-q="${qi}" data-label="${esc(o.label)}" title="${esc(o.description)}">${esc(o.label)}</button>`).join('')}</div><div class="s-row"><input type="text" class="wide" data-answer="${esc(q.id)}:${qi}" value="${esc(studio.drafts[`${q.id}:${qi}`] ?? (got != null && !x.options.some((o) => o.label === got) ? got : ''))}" placeholder="or type your answer"><button class="btn ${got != null && !x.options.some((o) => o.label === got) ? 'primary' : ''}" data-s="answer-text" data-id="${esc(q.id)}" data-q="${qi}">answer</button></div>`;
  }).join('')}${progress}</div>`;
}
const EV = { you: ['you', 'you'], say: ['say', 'agent'], note: ['peer', 'hand-back'], task: ['task', 'expert'], tool: ['tool', 'ran'], status: ['task', 'status'], turn: ['task', 'turn'], error: ['bad', 'error'] };
function eventHtml(e) {
  if (e.kind === 'tool-result' || e.kind === 'request-closed' || e.kind === 'question' || e.kind === 'permission') return '';
  if (e.kind === 'status' && e.live) return '';
  if (e.kind === 'tool' && !studio.showTools && e.tool !== 'mcp__achilles__delegate_qa') return '';
  if (e.kind === 'task' && e.state === 'progress' && !studio.showTools) return '';
  if (e.kind === 'you' && e.system && !studio.showTools) return `<div class="ev you"><span class="who">test lab</span><span class="faint">${esc(ago(e.at))}</span><div class="tx dim">Started the run with the ticket, environments and accounts. <span class="faint">(show commands to read the full brief)</span></div></div>`;
  const [cls, who] = EV[e.kind] ?? ['task', e.kind];
  const name = e.kind === 'task' ? `${e.agent ?? 'expert'} ${e.state}` : e.kind === 'tool' ? (e.tool === 'mcp__achilles__delegate_qa' ? 'delegated' : e.tool.replace(/^mcp__.*__/, '')) : e.agent ? e.agent : who;
  const body = e.kind === 'say' ? `<div class="md">${window.DOMPurify.sanitize(window.marked.parse(e.text ?? ''), { FORBID_TAGS: ['img', 'style', 'form', 'input', 'button', 'iframe'], FORBID_ATTR: ['class', 'id', 'style'], ALLOW_DATA_ATTR: false })}</div>` : `<div class="tx">${esc(e.kind === 'turn' ? `${e.ok ? 'finished a turn' : `stopped: ${e.subtype}`}${e.cost ? ` · $${Number(e.cost).toFixed(2)} so far` : ''}` : e.text ?? '')}</div>`;
  return `<div class="ev ${cls}"><span class="who">${esc(name)}</span><span class="faint">${esc(ago(e.at))}</span>${body}</div>`;
}
// Run controls, media-player style. While the ticket's run is going: pause (grey; the run keeps its session) and
// stop (red; the run ends for good). Otherwise: play (green) continues a paused, interrupted or failed run in its own
// session, or starts the first run; replay (yellow) starts a fresh run once the ticket has run before.
// Media-player icons, drawn in currentColor so each button's colour is its own.
const RUN_ICON = {
  play: '<path d="M8 5.5v13a1 1 0 0 0 1.52.85l10.4-6.5a1 1 0 0 0 0-1.7L9.52 4.65A1 1 0 0 0 8 5.5z"/>',
  pause: '<rect x="6" y="5" width="4.2" height="14" rx="1.2"/><rect x="13.8" y="5" width="4.2" height="14" rx="1.2"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  replay: '<path d="M12 5a7 7 0 1 1-6.62 4.72" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M4.2 4.6v5.6h5.6z"/>',
};
// `attrs(act)` gives a button its action attributes: the Projects view's data-s by default; the board passes its own.
function playHtml(t, active, canRun, attrs = (act) => `data-s="${act}"`) {
  const btn = (cls, act, label) => `<button class="runbtn ${cls}" ${attrs(act)} title="${label}" aria-label="${label}"><svg viewBox="0 0 24 24" aria-hidden="true">${RUN_ICON[cls]}</svg></button>`;
  if (active) return `<span class="runctl">${btn('pause', 'pause', 'Pause: the run keeps its session, so play continues where it stopped')}${btn('stop', 'stop', 'Stop the run for good')}</span>`;
  if (!canRun) return '';
  const resumable = ['paused', 'interrupted', 'failed'].includes(t.state) && t.runs?.some((r) => r.sessionId);
  const play = resumable ? btn('play', 'resume', 'Continue the last run in its own session, where it stopped')
    : !t.runs?.length ? btn('play', 'run', 'Run this ticket now') : '';
  const replay = t.runs?.length ? btn('replay', 'run', 'Replay: start a fresh run, ignoring the earlier one') : '';
  return `<span class="runctl">${play}${replay}</span>`;
}
function ticketPane() {
  const t = ticket(); const p = project();
  if (!t) return `<div class="s-empty dim">${studio.status?.tickets.length ? 'Choose a ticket.' : `${p.workflow.jql ? 'No ticket matches your pickup query yet.' : `No ticket is waiting in ${p.workflow.trigger.map((s) => `"${esc(s)}"`).join(' or ')} yet.`} Test Lab checks Jira every ${p.workflow.pollMinutes} minutes while the loop is on; "check Jira now" looks at once.`}</div>`;
  const active = studio.status.active?.key === t.key ? studio.status.active : null;
  const d = t.draft;
  const canRun = !studio.status.active && !['running', 'needs-you', 'posting'].includes(t.state);
  return `<div class="s-thead"><a class="jira" data-href="${esc(browse(t.key))}">${esc(t.key)}</a> <b>${esc(t.summary)}</b>
      <div class="dim"><span class="g ${STATE_CLASS[t.state] ?? 'idle'}">●</span> ${esc(STATE_LABEL[t.state] ?? t.state)} · ${esc(t.type ?? '')} · Jira status ${esc(t.status ?? '?')}${t.assignee ? ` · ${esc(t.assignee)}` : ''}${t.runs?.at(-1)?.cost ? ` · $${Number(t.runs.at(-1).cost).toFixed(2)}` : ''}</div>
      <div class="frow2">${playHtml(t, active, canRun)}<button class="btn" data-s="open-evidence">scenarios and evidence</button></div>
      ${t.error ? `<div class="g ${t.state === 'posted' ? 'warn' : 'fail'} s-msg">${esc(t.error)}</div>` : ''}</div>
    ${(active?.requests ?? []).map(requestHtml).join('')}
    ${d && t.state === 'awaiting-approval' ? draftHtml(t, d) : ''}
    ${t.posted ? `<div class="s-note"><span class="g pass">Posted</span> ${esc(ago(t.posted.at))}${t.posted.auto ? ' without approval (automatic posting is on)' : ''}${t.posted.movedTo ? ` · moved to "${esc(t.posted.movedTo)}"` : ''}${t.posted.url ? ` · <a class="jira" data-href="${esc(t.posted.url)}">open the comment</a>` : ''}
      ${(t.posted.writes ?? []).filter((w) => w.kind !== 'comment').map((w) => `<div class="${w.ok ? 'dim' : 'g fail'}">${w.ok ? '✓' : '✗'} ${esc(w.kind === 'defect' ? `defect ${w.key ?? ''} ${w.title ?? ''}` : w.kind === 'attachment' ? `attached ${w.name}` : w.kind === 'move' ? `moved to "${w.to}"` : w.kind === 'pr-comment' ? 'pull-request comment' : w.kind)}${w.ok ? '' : `: ${esc(w.error)}`}${w.url && w.kind !== 'attachment' ? ` · <a class="jira" data-href="${esc(w.url)}">open</a>` : ''}</div>`).join('')}</div>` : ''}
    ${d?.text && t.state !== 'awaiting-approval' ? `<details class="s-old"><summary class="dim">${t.state === 'posted' ? 'the comment' : 'the draft'}</summary><div class="md">${window.DOMPurify.sanitize(window.marked.parse(d.text), { FORBID_TAGS: ['img', 'style', 'form', 'input', 'button', 'iframe'], FORBID_ATTR: ['class', 'id', 'style'], ALLOW_DATA_ATTR: false })}</div></details>` : ''}
    <div class="s-acthead"><span class="seg"><button class="${studio.pane === 'assistant' ? '' : 'on'}" data-s="pane" data-pane="activity">activity</button><button class="${studio.pane === 'assistant' ? 'on' : ''}" data-s="pane" data-pane="assistant" title="Ask about this ticket; have its testing agent do more">assistant</button></span><span class="grow"></span>${studio.pane === 'assistant' ? '' : `<button class="btn" data-s="tools">${studio.showTools ? 'hide' : 'show'} commands</button>`}</div>
    ${studio.pane === 'assistant' ? assistantHtml(t.key) : `<div class="s-log">${studio.events.map(eventHtml).join('') || '<div class="dim">No run yet.</div>'}</div>
    ${active ? '<div class="s-say"><input type="text" id="s-say" placeholder="Tell the agent something…  (Enter to send)"><button class="btn" data-s="say">send</button></div>' : ''}`}`;
}
// One defect to file: its summary and body are the owner's to edit before approving; one the ticket assistant
// proposed says so, with the evidence that goes on it.
function defectHtml(t, x, i) {
  const e = studio.defectEdits[`${t.key}:${i}`];
  const where = `${esc(x.type)}${x.parent ? ` under ${esc(x.parent)}` : x.link ? `, linked to ${esc(t.key)} (${esc(x.link)})` : ''}${x.labels?.length ? ` · ${esc(x.labels.join(', '))}` : ''}`;
  const origin = x.origin && x.origin !== 'unknown' ? ` · ${esc(x.origin)}` : '';
  const busy = studio.busy === 'approve';
  return `<div class="s-item s-defect" data-defect="${i}"><span class="grow">${x.by === 'assistant' ? '<span class="chip info" title="The ticket assistant proposed this bug; nothing is filed until you approve">proposed by the assistant</span> ' : ''}<input type="text" class="s-dsum" data-defect-summary="${i}" value="${esc(e?.summary ?? x.summary)}" spellcheck="true" aria-label="Summary of the defect">
    <div class="faint">${where}${origin}${x.edited || e ? ' · edited' : ''}</div>
    ${x.attachments?.length ? `<div class="faint">evidence on the new issue:</div>${x.attachments.map((a, j) => `<div class="s-item s-devi"><span><a data-s="view-defect-attachment" data-i="${i}" data-j="${j}" title="Open ${esc(a.name)}">${esc(a.name)}</a> <span class="faint">${Math.max(1, Math.round(a.size / 1024))} KB</span></span><button class="btn" data-s="drop-defect-attachment" data-i="${i}" data-j="${j}">don't attach</button></div>`).join('')}` : ''}
    <details ${e ? 'open' : ''}><summary class="faint">body</summary><textarea data-defect-body="${i}" rows="10" spellcheck="true">${esc(e?.body ?? x.body)}</textarea></details></span><span class="s-dacts"><button class="btn" data-s="file-defect" data-i="${i}" ${busy ? 'disabled' : ''} title="File only this bug in Jira now, as you see it; the rest keep waiting">file this bug</button><button class="btn" data-s="drop-defect" data-i="${i}" title="Leave this bug out: it is not filed. It stays listed below with restore until the draft is sent or closed.">don't file</button></span></div>`;
}
// Everything one approval sends, laid out so the person sees each write before it happens.
function draftHtml(t, d) {
  const verdict = d.verdict === 'pass' ? '<span class="g pass">Passed.</span>' : d.verdict === 'fail' ? '<span class="g fail">Failed.</span>' : '<span class="g warn">Blocked.</span>';
  const nothing = d.text == null && !d.defects?.length && !d.move && !d.pr;
  const head = d.by === 'assistant' ? '<b>Proposed by the ticket assistant.</b>' : `<b>${verdict}</b>`;
  return `<div class="s-draft"${d.by === 'assistant' ? ' data-by="assistant"' : ''}>${head} ${esc(d.summary)} ${d.stageName ? `<span class="faint">· stage ${esc(d.stageName)}</span>` : ''}
    ${(d.warnings ?? []).map((w) => `<div class="s-warn">⚠ ${esc(w)}</div>`).join('')}
    ${(d.notes ?? []).map((w) => `<div class="faint">${esc(w)}</div>`).join('')}
    <div class="dim">${nothing ? 'This stage sends nothing; approving only marks it done.' : `On approval Test Lab sends what is below to ${esc(t.key)}, exactly as shown.`}</div>
    ${d.text != null ? `<div class="s-part">Comment</div><textarea data-draft rows="9" spellcheck="true">${esc(d.text)}</textarea>` : ''}
    ${d.filed?.length ? `<div class="s-part">Filed from this draft · ${d.filed.length}</div>${d.filed.map((f) => `<div class="s-item s-filed"><span class="grow"><b>${esc(f.summary)}</b> <span class="faint">filed · ${esc(f.key ?? '')} <a class="jira" data-href="${esc(f.url ?? '')}">open in Jira</a></span></span></div>`).join('')}` : ''}
    ${d.dropped?.length ? `<div class="s-part">Not filed · ${d.dropped.length}</div>${d.dropped.map((x, j) => `<div class="s-item s-dropped"><span class="grow faint">${esc(x.summary)}</span><button class="btn" data-s="restore-defect" data-j="${j}" title="Put it back with the bugs to file">restore</button></div>`).join('')}` : ''}
    ${d.defects?.length ? `<div class="s-part">Defects to file · ${d.defects.length}</div>${d.defects.map((x, i) => defectHtml(t, x, i)).join('')}`
      : d.bugs?.length ? `<div class="dim">Defects found: ${d.bugs.map((x) => `<b>${esc(x.title)}</b> <span class="faint">${esc(x.severity)}</span>${x.build?.same === false ? ' <span class="chip warn" title="Confirmed on another build, not on the build under test">other build</span>' : ''}`).join(' · ')} <span class="faint">(reported in the comment)</span></div>` : ''}
    ${d.attachments?.length ? `<div class="s-part">Attachments · ${d.attachments.length}</div>${d.attachments.map((x, i) => `<div class="s-item"><span><a data-s="view-attachment" data-i="${i}" title="Open ${esc(x.name)}">${esc(x.name)}</a> <span class="faint">${Math.max(1, Math.round(x.size / 1024))} KB</span></span><button class="btn" data-s="drop-attachment" data-i="${i}">don't attach</button></div>`).join('')}` : ''}
    ${d.move ? `<div class="s-part">Status</div><div>moves to <b>${esc(d.move)}</b></div>` : ''}
    ${d.pr ? `<div class="s-part">Pull request</div><div class="dim">${esc(d.pr.url)}</div><pre class="s-pre">${esc(d.pr.text)}</pre>` : ''}
    <div class="frow2"><button class="btn primary" data-s="approve" ${studio.busy === 'approve' ? 'disabled' : ''}>${studio.busy === 'approve' ? 'posting…' : nothing ? 'mark done' : `approve and send to ${esc(t.key)}`}</button><button class="btn" data-s="reject">don't post</button></div></div>`;
}
function filterList() {
  const r = studio.filterResult;
  if (!r) return '<div class="dim" style="padding:12px">asking Jira…</div>';
  if (!r.ok) return `<div class="g fail" style="padding:12px;width:auto">${esc(r.error)}</div>`;
  const known = new Map((studio.status?.tickets ?? []).map((t) => [t.key, t]));
  return `<div class="s-group">${esc(r.name.toUpperCase())} · ${r.tickets.length}</div>${r.note ? `<div class="dim" style="padding:4px 16px 8px">${esc(r.note)}</div>` : ''}${r.tickets.map((t) => { const k = known.get(t.key); return `<div class="s-ticket"><span class="g idle">●</span><b>${esc(t.key)}</b><span class="sum" title="${esc(t.summary)}">${esc(t.summary)} <span class="faint">${esc(t.status ?? '')}</span></span>${k && k.state !== 'skipped' ? `<span class="dim">${esc(STATE_LABEL[k.state] ?? k.state)}</span>` : `<button class="btn" data-s="enqueue" data-key="${esc(t.key)}">+ queue</button><button class="btn" data-s="run-key" data-key="${esc(t.key)}" title="Queue it and start it now when nothing else runs">run now</button>`}</div>`; }).join('') || (r.note ? '' : '<div class="dim" style="padding:12px">No ticket matches.</div>')}`;
}
function boardHtml() {
  const p = project(); const st = studio.status;
  if (!p || !st) return '<div class="s-empty dim">loading…</div>';
  const groups = [['needs-you', 'NEEDS YOU'], ['awaiting-approval', 'READY FOR APPROVAL'], ['running', 'RUNNING'], ['posting', 'RUNNING'], ['paused', 'PAUSED'], ['queued', 'QUEUED'], ['failed', 'DID NOT FINISH'], ['interrupted', 'DID NOT FINISH'], ['stopped', 'STOPPED'], ['posted', 'POSTED'], ['rejected', 'NOT POSTED'], ['skipped', 'LEFT THE STATUS']];
  let lastTitle = null; let list = '';
  for (const [state, title] of groups) for (const t of st.tickets.filter((x) => x.state === state)) {
    if (title !== lastTitle) { list += `<div class="s-group">${title}</div>`; lastTitle = title; }
    const need = t.state === 'needs-you' || t.state === 'awaiting-approval';
    list += `<button class="s-ticket ${need ? 'needs-action' : ''} ${t.key === studio.sel ? 'on' : ''}" data-s="select" data-key="${esc(t.key)}">${need ? `<span class="g need-sign" title="${t.state === 'needs-you' ? 'The run is waiting for your answer' : 'The draft is waiting for your approval'}">⚠</span>` : `<span class="g ${STATE_CLASS[t.state]}">●</span>`}<b>${esc(t.key)}</b><span class="sum">${esc(t.summary)}${(st.stages?.length ?? 1) > 1 && t.stageName ? ` <span class="faint">· ${esc(t.stageName)}</span>` : ''}</span>${need ? '<span class="need-badge">ACTION NEEDED</span>' : ''}${t.draft?.verdict && t.state !== 'queued' ? `<span class="g ${t.draft.verdict === 'pass' ? 'pass' : t.draft.verdict === 'fail' ? 'fail' : 'warn'}">${esc(t.draft.verdict)}</span>` : ''}</button>`;
  }
  return `<div class="s-bar"><span class="g ${st.on ? 'run' : 'idle'}">●</span> <b>${st.on ? 'The loop is on' : 'The loop is off'}</b>
      <span class="dim">${st.on ? `checking ${esc(p.jira.projectKey)} every ${p.workflow.pollMinutes} min · one ticket at a time` : 'tickets run only when you press run'}${st.lastPoll ? ` · Jira checked ${esc(ago(st.lastPoll))}` : ''}</span>
      ${st.lastError ? `<span class="g fail">${esc(st.lastError)}</span>` : ''}<span class="grow"></span>
      <button class="btn" data-s="poll" ${studio.busy === 'poll' ? 'disabled' : ''}>${studio.busy === 'poll' ? 'checking…' : 'check Jira now'}</button>
      <button class="btn ${st.on ? '' : 'primary'}" data-s="toggle">${st.on ? 'turn the loop off' : 'turn the loop on'}</button></div>
    ${studio.note ? `<div class="g fail s-msg" style="padding:0 16px">${esc(studio.note)}</div>` : ''}
    <div class="s-cols"><div class="s-list"><div class="filters" style="padding:6px 16px 0"><button class="${studio.filter == null ? 'on' : ''}" data-s="filter" data-i="">queue</button><button class="${studio.filter === 'sprint' ? 'on' : ''}" data-s="filter" data-i="sprint" title="Every ticket in ${esc(p.jira.projectKey)}'s open sprint">sprint</button>${(p.filters ?? []).map((f, i) => `<button class="${studio.filter === i ? 'on' : ''}" data-s="filter" data-i="${i}" title="${esc(f.jql)}">${esc(f.name)}</button>`).join('')}<input id="s-find" class="${studio.filter === 'search' ? 'on' : ''}" type="search" placeholder="find a ticket: key, number or words ↵" title="Find a ticket: a key, a number or words, then Enter" value="${esc(studio.findText ?? '')}" spellcheck="false"></div>${studio.filter != null ? filterList() : list || '<div class="dim" style="padding:12px">Nothing yet.</div>'}</div><div class="s-pane">${ticketPane()}</div></div>`;
}

// A re-render replaces a text box the person may be typing in. Focus alone puts the cursor at the start (or the end),
// so the next letters land in the wrong place: keep the cursor, the selection and the box's scroll as well.
function caretOf(el) { return el && /^(TEXTAREA|INPUT)$/.test(el.tagName) ? { start: el.selectionStart, end: el.selectionEnd, dir: el.selectionDirection, top: el.scrollTop } : null; }
function restoreCaret(el, c) {
  if (!el) return;
  el.focus();
  if (c) { try { el.setSelectionRange(c.start, c.end, c.dir ?? 'none'); } catch { /* not a text box */ } el.scrollTop = c.top; }
}

function renderStudio() {
  const el = $('#studio');
  el.hidden = !studio.open;
  if (!studio.open) return;
  const draftEl = $('#studio [data-draft]'); const typed = draftEl && document.activeElement === draftEl ? draftEl.value : null; const draftCaret = typed != null ? caretOf(draftEl) : null;
  const dEl = document.activeElement?.closest?.('#studio') && (document.activeElement.dataset.defectSummary != null ? `[data-defect-summary="${document.activeElement.dataset.defectSummary}"]` : document.activeElement.dataset.defectBody != null ? `[data-defect-body="${document.activeElement.dataset.defectBody}"]` : null); const dCaret = dEl ? caretOf(document.activeElement) : null;
  const asking = document.activeElement?.id === 'ticket-in' && el.contains(document.activeElement); const askCaret = asking ? caretOf(document.activeElement) : null;
  const d = studio.data;
  // Choosing an option re-renders the screen; keep every scrolled area where it was (a new step starts at the top).
  const view = studio.builder ? `step:${studio.builder.step}` : `board:${studio.pid}`;
  const scrolled = view === studio.lastView ? [...el.querySelectorAll('*')].filter((x) => x.scrollTop > 0).map((x) => [x.className, [...el.getElementsByClassName(x.className.split(' ')[0] || '_')].indexOf(x), x.scrollTop]) : [];
  studio.lastView = view;
  holdScroll(el, () => {
  el.innerHTML = `<div class="s-head"><b>PROJECTS</b>
      ${d?.projects.length && !studio.builder ? `<select data-s-change="project">${d.projects.map((p) => `<option value="${esc(p.id)}" ${p.id === studio.pid ? 'selected' : ''}>${esc(p.name)} · ${esc(p.jira.projectKey)}</option>`).join('')}</select><button class="btn" data-s="edit">edit setup</button><button class="btn" data-s="new">+ project</button>` : ''}
      ${d?.demo ? '<span class="pill stale">demo engine</span>' : d?.engine ? `<span class="dim" style="letter-spacing:0" title="${esc(d.canRun ? 'Runs can start' : 'Runs cannot start yet; see the project setup')}">${d.engine.mode === 'api-key' ? 'API key' : `Claude Code${d.engine.claude?.plan ? ` · ${esc(d.engine.claude.plan)} plan` : ''}`}${d.canRun ? '' : ' <span class="g warn">not ready</span>'}</span>` : ''}<span class="grow"></span>${d?.achilles ? `<span class="dim" style="letter-spacing:0" title="${esc(d.achilles.note ?? (d.achilles.source === 'updated' ? 'Updated from the registry' : 'The copy that came with Test Lab'))}">Achilles ${esc(d.achilles.version)}${d.achilles.needsApp ? ' <span class="g warn">newer needs a Test Lab update</span>' : ''}</span><button class="btn" data-s="achilles-auto" title="Achilles is checked for a newer release each time Test Lab starts">auto-update ${d.achilles.auto ? 'on' : 'off'}</button>` : ''}<button class="x" data-s="close">esc ✕</button></div>
    ${studio.builder ? builderHtml() : boardHtml()}`;
  for (const [cls, i, top] of scrolled) { const x = el.getElementsByClassName((cls.split(' ')[0]) || '_')[i]; if (x && x.className === cls) x.scrollTop = top; }
  });
  if (typed != null) { const n = $('#studio [data-draft]'); if (n) { n.value = typed; restoreCaret(n, draftCaret); } }
  if (asking) restoreCaret($('#studio #ticket-in'), askCaret);
  if (dEl) restoreCaret($(`#studio ${dEl}`), dCaret);
}

/* ---------- events ---------- */
document.addEventListener('input', (e) => {
  if (e.target?.dataset?.answer && e.target.closest('#studio')) studio.drafts[e.target.dataset.answer] = e.target.value;
  // a defect being edited: kept until approval, so a redraw (a live run updates the view) does not lose it
  const di = e.target?.dataset?.defectSummary ?? e.target?.dataset?.defectBody;
  if (di != null && e.target.closest('#studio')) { const t = studio.status?.tickets.find((x) => x.key === studio.sel); const x = t?.draft?.defects?.[Number(di)]; if (x) { const k = `${t.key}:${di}`; const was = studio.defectEdits[k] ?? { summary: x.summary, body: x.body }; studio.defectEdits[k] = { ...was, [e.target.dataset.defectSummary != null ? 'summary' : 'body']: e.target.value }; } }
  const path = e.target.dataset?.b;
  if (path && studio.builder) { if (studio.note) { studio.note = null; $('#studio .s-navnote')?.remove(); } setPath(studio.builder, path, e.target.value); if (path === 'repo') studio.builder.repoInfo = null; if (/^jira\.(site|email)$/.test(path)) { studio.builder.jira.me = null; studio.builder.disc = null; } }
});
document.addEventListener('change', async (e) => {
  if (e.target.dataset?.engine && studio.builder) { await S().engine({ mode: e.target.dataset.engine }); studio.builder.claude.error = null; await loadStudio(); return renderStudio(); }
  if (e.target.dataset?.bc && studio.builder) { setPath(studio.builder, e.target.dataset.bc, e.target.checked); return renderStudio(); }
  if (e.target.dataset?.sSecret != null && studio.builder) { const x = studio.builder.properties[Number(e.target.dataset.sSecret)]; x.secret = e.target.checked; if (x.secret) x.valueSet = false; return renderStudio(); }
  if (e.target.dataset?.sChange === 'project') { studio.pid = e.target.value; studio.sel = null; studio.filter = null; studio.eventsRun = null; await S().setActive(studio.pid); await loadStatus(); renderStudio(); return; }
  const path = e.target.dataset?.b;
  if (!path || !studio.builder) return;
  setPath(studio.builder, path, e.target.value);
  if (path === 'projectKey') studio.builder.disc = null;
  if (path === 'repo') await inspectRepo();
  else if (e.target.dataset.rerender) renderStudio();
});

// the edits typed into a draft's defects stay with them when others leave the list: those after move up
function shiftEdits(key, gone) {
  const kept = {};
  for (const [k, v] of Object.entries(studio.defectEdits)) { const [kk, i] = [k.slice(0, k.lastIndexOf(':')), Number(k.slice(k.lastIndexOf(':') + 1))]; if (kk !== key) kept[k] = v; else if (!gone.includes(i)) kept[`${kk}:${i - gone.filter((g) => g < i).length}`] = v; }
  studio.defectEdits = kept;
}
async function act(name, fn) { studio.busy = name; studio.note = null; renderStudio(); const r = await fn(); studio.busy = null; if (r && r.ok === false) studio.note = r.error ?? 'That did not work.'; await loadStatus(); renderStudio(); return r; }

document.addEventListener('click', async (e) => {
  const link = e.target.closest('#studio .jira[data-href]');
  if (link) { window.lab.openExternal(link.dataset.href); return; }
  const btn = e.target.closest('[data-s]');
  if (!btn || !btn.closest('#studio')) return;
  const a = btn.dataset.s; const b = studio.builder;
  if (a === 'close') return closeStudio();
  if (a === 'achilles-auto') { await S().achillesAuto(!studio.data.achilles.auto); if (!studio.data.achilles.auto) await S().achillesCheck(); await loadStudio(); return renderStudio(); }
  if (a === 'new') { studio.builder = newBuilder(); const d = studio.data; if (d?.projects[0]) Object.assign(studio.builder.jira, { site: d.projects[0].jira.site, email: d.projects[0].jira.email }); return renderStudio(); }
  if (a === 'edit') { studio.builder = newBuilder(project()); renderStudio(); const r = await S().jiraConnect({ site: studio.builder.jira.site, email: studio.builder.jira.email, token: '' }); if (r.ok) Object.assign(studio.builder.jira, { me: r.me, projects: r.projects }); else studio.builder.step = 2; await enterStep(); return renderStudio(); }
  if (a === 'builder-cancel') { studio.builder = null; return renderStudio(); }
  if (b) {
    if (a === 'back') { b.step -= 1; b.problems = null; studio.note = null; return renderStudio(); }
    if (a === 'next') { const why = canLeave(); if (why) { const s = BUILD_STEPS[b.step]; if (s === 'claude') b.claude.error = why; else if (s === 'jira') b.jira.error = why; else studio.note = why; return renderStudio(); } b.step += 1; studio.note = null; renderStudio(); await enterStep(); return; }
    if (a === 'create') return createProject();
    if (a === 'claude-check') { if (!b.claude.key && studio.data.claudeKeySet) return; b.claude.busy = true; b.claude.error = null; renderStudio(); const r = await S().claudeKey(b.claude.key); b.claude.busy = false; if (r.ok) { b.claude.key = ''; await loadStudio(); } else b.claude.error = r.error; return renderStudio(); }
    if (a === 'jira-connect') { b.jira.busy = true; b.jira.error = null; renderStudio(); const r = await S().jiraConnect({ site: b.jira.site, email: b.jira.email, token: b.jira.token }); b.jira.busy = false; if (r.ok) { Object.assign(b.jira, { fromPipeline: !!r.fromPipeline, me: r.me, projects: r.projects, token: '' }); if (!r.projects.some((p) => p.key === b.projectKey)) b.projectKey = r.projects.length === 1 ? r.projects[0].key : ''; } else { b.jira.error = r.error; b.jira.me = null; } return renderStudio(); }
    if (a === 'engine-recheck') { btn.textContent = 'checking…'; await S().engine({ recheck: true }); await loadStudio(); b.claude.error = null; return renderStudio(); }
    if (a === 'discover') return discover();
    if (a === 'trigger' || a === 'type') { const arr = a === 'trigger' ? b.wf.trigger : b.wf.types; const n = btn.dataset.name; const i = arr.indexOf(n); if (i >= 0) arr.splice(i, 1); else arr.push(n); return renderStudio(); }
    if (a === 'pick-repo') { const dir = await window.lab.pickFolder(); if (dir) { b.repo = dir; await inspectRepo(); } return; }
    if (a === 'jql-custom') { b.customJql = true; if (!b.wf.jql) b.wf.jql = builtJql(b); b.tests.pickup = null; return renderStudio(); }
    if (a === 'jql-reset') { b.customJql = false; b.wf.jql = ''; b.tests.pickup = null; return renderStudio(); }
    if (a === 'add-filter') { b.filters.push({ name: '', jql: '' }); return renderStudio(); }
    if (a === 'del-filter') { b.filters.splice(Number(btn.dataset.i), 1); b.tests = { pickup: b.tests.pickup }; return renderStudio(); }
    if (a === 'jql-test') { const w = btn.dataset.which; const jql = w === 'pickup' ? (b.customJql ? b.wf.jql : builtJql(b)) : b.filters[Number(w)]?.jql; b.tests[w] = { busy: true }; renderStudio(); b.tests[w] = await S().jqlTest({ site: b.jira.site, email: b.jira.email, jql }); return renderStudio(); }
    if (a === 'stage-status' || a === 'never') { const arr = a === 'never' ? b.practices.moves.never : b.stages[Number(btn.dataset.i)].statuses; const n = btn.dataset.name; const i = arr.indexOf(n); if (i >= 0) arr.splice(i, 1); else arr.push(n); return renderStudio(); }
    if (a === 'add-stage') { let tpl = {}; try { tpl = btn.dataset.tpl ? JSON.parse(btn.dataset.tpl) : {}; } catch { tpl = {}; } b.stages.push(newStage(tpl)); return renderStudio(); }
    if (a === 'del-stage') { b.stages.splice(Number(btn.dataset.i), 1); return renderStudio(); }
    if (a === 'env-from-files') { for (const x of b.repoInfo?.envEnvironments ?? []) { if (!x.url) continue; const same = b.environments.find((e) => e.name === x.name || e.url === x.url); if (same) same.envFile = x.file; else b.environments.push({ name: x.name, url: x.url, envFile: x.file }); } return renderStudio(); }
    if (a === 'add-prop') { b.properties.push({ name: '', description: '', secret: true, value: '' }); return renderStudio(); }
    if (a === 'del-prop') { b.properties.splice(Number(btn.dataset.i), 1); return renderStudio(); }
    if (a === 'add-env') { b.environments.push({ name: '', url: '' }); return renderStudio(); }
    if (a === 'del-env') { b.environments.splice(Number(btn.dataset.i), 1); return renderStudio(); }
    if (a === 'add-account') { b.accounts.push({ label: '', username: '', password: '', env: '' }); return renderStudio(); }
    if (a === 'del-account') { b.accounts.splice(Number(btn.dataset.i), 1); return renderStudio(); }
    return;
  }
  const pid = studio.pid; const t = ticket();
  if (a === 'select') { studio.sel = btn.dataset.key; studio.eventsRun = undefined; studio.note = null; await loadStatus(); return renderStudio(); }
  if (a === 'filter') { const i = btn.dataset.i; studio.filter = i === '' ? null : i === 'sprint' ? 'sprint' : Number(i); studio.filterResult = null; renderStudio(); if (studio.filter != null) { studio.filterResult = studio.filter === 'sprint' ? await S().find(pid, 'sprint') : await S().filter(pid, studio.filter); renderStudio(); } return; }
  if (a === 'run-key') {
    const key = btn.dataset.key;
    const r = await act('run-key', async () => { const q = await S().enqueue(pid, key); if (!q?.ok) return q; const s = await S().status(pid); return s?.active ? { ok: true } : S().run(pid, key); });
    if (r?.ok) { studio.filter = null; studio.sel = key; studio.eventsRun = undefined; await loadStatus(); renderStudio(); }
    return;
  }
  if (a === 'enqueue') return act('enqueue', () => S().enqueue(pid, btn.dataset.key));
  if (a === 'poll') return act('poll', () => S().poll(pid));
  if (a === 'toggle') return act('toggle', () => S().on(pid, !studio.status.on));
  if (a === 'tools') { studio.showTools = !studio.showTools; return renderStudio(); }
  if (a === 'pane') { studio.pane = btn.dataset.pane; renderStudio(); if (studio.pane === 'assistant' && studio.sel) { loadCtx(studio.sel); const box = paneOf(studio.sel); const l = box?.querySelector('.t-log'); if (l) l.scrollTop = l.scrollHeight; box?.querySelector('#ticket-in')?.focus(); } return; }
  if (!t) return;
  if (a === 'run') { const r = await act('run', async () => { if (t.state !== 'queued') await S().requeue(pid, t.key); return S().run(pid, t.key); }); if (r?.ok) { studio.eventsRun = undefined; await loadStatus(); renderStudio(); } return; }
  if (a === 'stop') return act('stop', () => S().stop(pid));
  if (a === 'pause') return act('pause', () => S().pause(pid));
  if (a === 'resume') { const r = await act('resume', () => S().resume(pid, t.key)); if (r?.ok) { studio.eventsRun = undefined; await loadStatus(); renderStudio(); } return; }
  if (a === 'allow' || a === 'deny') return act('answer', () => S().answer(pid, btn.dataset.id, { allow: a === 'allow' }));
  if (a === 'choose' || a === 'answer-text') {
    const req = studio.status.active?.requests.find((x) => x.id === btn.dataset.id); if (!req) return;
    const qi = Number(btn.dataset.q); const value = a === 'choose' ? btn.dataset.label : $(`#studio [data-answer="${btn.dataset.id}:${qi}"]`)?.value.trim();
    if (!value) return;
    const answers = studio.picks[req.id] = { ...(studio.picks[req.id] ?? {}), [req.questions[qi].question]: value };
    if (a === 'choose') delete studio.drafts[`${req.id}:${qi}`];
    // an answer typed into another question's box and not yet submitted counts too: pressing one "answer" (or picking
    // the last option) sends everything once every question has something
    const full = { ...Object.fromEntries(req.questions.map((x, i) => [x.question, String(studio.drafts[`${req.id}:${i}`] ?? '').trim()]).filter(([, v]) => v)), ...answers };
    if (Object.keys(full).length < req.questions.length) return renderStudio();
    const r = await act('answer', () => S().answer(pid, req.id, full));
    if (!r || r.ok !== false) { delete studio.picks[req.id]; for (const k of Object.keys(studio.drafts)) if (k.startsWith(`${req.id}:`)) delete studio.drafts[k]; }
    return r;
  }
  // an attachment opens in Test Lab's viewer (videos play, images show), with the other attachments a step away
  if (a === 'view-attachment') {
    const kind = (n) => { const ext = String(n).split('.').pop().toLowerCase(); return ['mp4', 'webm', 'mov'].includes(ext) ? 'video' : ['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext) ? 'image' : ext === 'md' ? 'doc' : 'text'; };
    return openViewer((t.draft?.attachments ?? []).map((x) => ({ path: x.path, name: x.name, size: x.size, kind: kind(x.name) })), Number(btn.dataset.i));
  }
  if (a === 'view-defect-attachment') {
    const kind = (n) => { const ext = String(n).split('.').pop().toLowerCase(); return ['mp4', 'webm', 'mov'].includes(ext) ? 'video' : ['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext) ? 'image' : ext === 'md' ? 'doc' : 'text'; };
    return openViewer((t.draft?.defects?.[Number(btn.dataset.i)]?.attachments ?? []).map((x) => ({ path: x.path, name: x.name, size: x.size, kind: kind(x.name) })), Number(btn.dataset.j));
  }
  if (a === 'drop-defect-attachment') return act('drop', () => S().dropDefectAttachment(pid, t.key, Number(btn.dataset.i), Number(btn.dataset.j)));
  if (a === 'approve') {
    const typed = $('#studio [data-draft]')?.value ?? t.draft.text;
    return act('approve', async () => {
      let fp = t.draft.sha;
      if (typed != null && t.draft.text != null && typed.trim() !== t.draft.text) { const r = await S().draftEdit(pid, t.key, typed); if (!r.ok) return r; fp = r.sha; }
      // the defects the owner edited go in with their words, each re-fingerprinting the draft
      for (const [i, x] of (t.draft.defects ?? []).entries()) {
        const e = studio.defectEdits[`${t.key}:${i}`];
        if (!e || (e.summary.trim() === x.summary && e.body.trim() === x.body)) continue;
        const r = await S().editDefect(pid, t.key, i, e); if (!r.ok) return r; fp = r.sha;
      }
      for (const k of Object.keys(studio.defectEdits)) if (k.startsWith(`${t.key}:`)) delete studio.defectEdits[k];
      return S().approve(pid, t.key, fp);
    });
  }
  if (a === 'reject') { for (const k of Object.keys(studio.defectEdits)) if (k.startsWith(`${t.key}:`)) delete studio.defectEdits[k]; return act('reject', () => S().reject(pid, t.key)); }
  if (a === 'drop-defect') { const gone = Number(btn.dataset.i); shiftEdits(t.key, [gone]); return act('drop', () => S().dropDefect(pid, t.key, gone)); }
  if (a === 'restore-defect') return act('drop', () => S().restoreDefect(pid, t.key, Number(btn.dataset.j)));
  // one bug: filed now with what the owner typed into it, by its own fingerprint
  if (a === 'file-defect') {
    const idx = [Number(btn.dataset.i)];
    if (studio.busy === 'approve') return;
    return act('approve', async () => {
      const picks = [];
      for (const i of idx) {
        const x = t.draft.defects[i]; const e = studio.defectEdits[`${t.key}:${i}`]; let one = x.sha;
        if (e && (e.summary.trim() !== x.summary || e.body.trim() !== x.body)) { const r = await S().editDefect(pid, t.key, i, e); if (!r.ok) return r; one = r.defectSha; }
        picks.push({ i, sha: one });
      }
      const r = await S().fileDefects(pid, t.key, picks);
      shiftEdits(t.key, (r?.filed ?? []).map((f) => f.i));
      return r;
    });
  }
  if (a === 'drop-attachment') return act('drop', () => S().dropAttachment(pid, t.key, Number(btn.dataset.i)));
  if (a === 'say') { const box = $('#s-say'); const v = box?.value.trim(); if (v) { box.value = ''; await S().send(pid, v); } return; }
  if (a === 'open-evidence') { closeStudio(); if (typeof openTicket === 'function') openTicket(t.key); }
});

// While the projects view is open, the keyboard belongs to it.
// the search box opens over the tabs while it is being used (see #s-find in style.css)
document.addEventListener('focusin', (e) => { if (e.target.id === 's-find') e.target.classList.add('open'); });
document.addEventListener('focusout', (e) => { if (e.target.id === 's-find') e.target.classList.remove('open'); });
document.addEventListener('keydown', (e) => {
  if (!studio.open) return;
  if (document.querySelector('#sheet:not([hidden])')) return;
  e.stopPropagation();
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
  if (e.target.id === 's-find' && e.key === 'Enter') { findTickets(e.target.value); return; }
  if (e.key === 'Escape' && !typing) closeStudio();
  else if (e.key === 'Escape') e.target.blur();
  else if (e.key === 'Enter' && e.target.id === 's-say') { e.preventDefault(); $('#studio [data-s="say"]')?.click(); }
}, true);

let studioTimer = null;
S().onChanged(async ({ pid, runId, event, achilles, engine }) => {
  if (engine) { if (studio.open) { await loadStudio(); renderStudio(); } return; }
  if (achilles) { if (studio.open) { await loadStudio(); if (!studio.builder) renderStudio(); } return; }
  if (!studio.open || pid !== studio.pid) return;
  if (event && runId === studio.eventsRun) {
    studio.events.push(event);
    const log = $('#studio .s-log');
    if (log && !['question', 'permission', 'request-closed', 'turn'].includes(event.kind)) { const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 80; const html = eventHtml(event); if (html) { if (studio.events.length === 1) log.innerHTML = ''; log.insertAdjacentHTML('beforeend', html); if (stick) log.scrollTop = log.scrollHeight; } return; }
  }
  clearTimeout(studioTimer);
  studioTimer = setTimeout(async () => { if ($('#s-say') === document.activeElement && $('#s-say').value) return; if (document.activeElement?.matches?.('#studio [data-answer]')) return; await loadStatus(); renderStudio(); }, 150);
});
