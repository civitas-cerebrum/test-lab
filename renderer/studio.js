/* Projects: the workflow builder that learns a team's setup, and the board where tickets are run, answered and
   approved. Secrets typed here go straight to the main process; this window never gets one back. */
'use strict';

const studio = { typedTimers: {}, view: 'tickets', loopLane: null, open: false, data: null, pid: null, status: null, sel: null, events: [], eventsRun: null, filter: null, filterResult: null, builder: null, note: null, work: {}, showTools: false, pane: 'overview', defectEdits: {}, next: null, kept: {}, allFiles: false };
const S = () => window.lab.studio;
// What is under way, and about which ticket (`project:ticket`; without a ticket: about the project). Several things can go on
// at once, a post of one ticket for minutes: whatever has to wait asks about its own ticket (isBusy), never about the window.
const workOf = (key = null, pid = studio.pid) => studio.work[`${pid}:${key ?? ''}`] ??= [];
const isBusy = (name = null, key = null, pid = studio.pid) => workOf(key, pid).some((x) => !name || x.name === name);
function begin(name, key = null, pid = studio.pid) { const l = workOf(key, pid); const me = { name }; l.push(me); return () => { const i = l.indexOf(me); if (i >= 0) l.splice(i, 1); }; } // answers what ends it
// anything at all in this project, for the window checks that wait until it is quiet
Object.defineProperty(studio, 'busy', { get: () => Object.entries(studio.work).filter(([id]) => id.startsWith(`${studio.pid}:`)).flatMap(([, l]) => l).at(-1)?.name ?? null });
// The setup: three steps, for a new project and for "run setup again" (step 11). The longer builder stays only for
// the studio window check, behind a flag (TEST_LAB_LEGACY_SETUP, development only, never in the packaged app): it builds
// and edits its project through every step (workflow, application, practices).
const LEGACY_STEPS = ['welcome', 'claude', 'jira', 'workflow', 'project', 'practices', 'review'];
const QUICK_STEPS = ['jira', 'pick', 'review'];
let BUILD_STEPS = LEGACY_STEPS;
const quickSetup = () => BUILD_STEPS === QUICK_STEPS;
const STEP_TITLES = { pick: 'Pick status & project folder', welcome: 'Welcome', claude: 'Claude', jira: 'Jira', workflow: 'Workflow', project: 'Application', practices: 'How you work', review: 'Review' };
const PURPOSE_LABEL = { prepare: 'plan the testing before it is built', 'pre-merge': 'test the change before it merges', test: 'test the ticket', confirm: 'confirm fixes on a shared environment', signoff: 'sign the ticket off', custom: 'something else (describe it)' };
const POSTS_LABEL = { comment: 'a comment', defects: 'bugs', move: 'the status move', pr: 'a pull-request comment' };
// The same defaults the main process uses for a project that has not answered these questions.
const defaultPractices = () => ({ defects: { mode: 'comment', issueType: '', linkType: 'Relates', labels: [], template: '', attach: true }, moves: { never: [], skipLabel: '' },
  testData: { mode: 'create-cleanup', prefix: '', seed: '', notes: '' }, credentials: { source: 'keychain', note: '' }, comments: { maxWords: 0, mention: 'none', disclose: '', style: '' },
  preMerge: { where: 'none', previewUrl: '', codeRepos: [], start: '' }, github: { prComments: false } });
const copy = (o) => JSON.parse(JSON.stringify(o));
const newStage = (tpl = {}) => ({ id: `s${Math.random().toString(36).slice(2, 8)}`, name: tpl.name ?? '', purpose: tpl.purpose ?? 'custom', statuses: [...(tpl.statuses ?? [])], types: [], subtasks: false, jql: '', onPass: '', onFail: '',
  posts: { comment: tpl.purpose !== 'prepare', defects: tpl.purpose !== 'prepare', move: false, pr: tpl.purpose === 'pre-merge' }, here: true, environment: '', instructions: '' });
const STATE_LABEL = { 'needs-you': 'needs you', 'awaiting-approval': 'ready to post', running: 'running', posting: 'posting', queued: 'queued', failed: "didn't finish", interrupted: "didn't finish", paused: 'paused', stopped: "didn't finish", posted: 'posted', rejected: 'not posted', removed: 'removed from queue', skipped: 'out of scope' };
// what a state means, where it is not plain: shown as the tooltip on its name
const STATE_TIP = { rejected: 'You chose not to post this draft. It is kept: open the ticket to reopen it.', skipped: "Not in the pickup query (any more); Test Lab won't run it by itself. It is queued once Jira moves it there.",
  queued: 'In the queue. With auto pick-up on it is tested by itself, one ticket at a time; with it off it starts when you press Run test.',
  removed: "You removed it from the queue; Test Lab won't run it, even while it matches the pickup query. ▶ or Add to queue brings it back." };
const stateTip = (s) => { const busy = busyKey(); return busy && s === 'queued' ? STATE_TIP[s].replace('Run test', `"${askedText(busy)}"`) : STATE_TIP[s]; }; // (while one runs, the others have that button)
// The hint on one ticket's state names the buttons this ticket has: one that came back waits for a choice, one that was asked for has none
const ticketTip = (t) => (t.otherSite ? t.otherSite : t.state !== 'queued' || t.needsOk ? stateTip(t.state) : t.needsPlace && !t.decide ? queuedSays(t) : t.decide && t.decideWhy ? choiceOf(t, canRunNow(t) ? null : busyKey()) : t.decide ? `${t.decide}. It does not start here by itself.` : t.asked ? queuedSays(t) : t.deferred?.resume ? `In the queue. With auto pick-up on it goes on where it stopped by itself; with it off it does when you press ${busyKey() ? `"${askedText(busyKey(), true)}"` : pressWord(t)}.` : stateTip('queued'));

// which group a ticket is in, what waits for the person, ages and reasons: renderer/ticket-list.js
const DECIDE_LABEL = { again: 'came back again', app: 'moved back by an automation', before: 'back since an earlier version', unsure: 'handed back?' };
const stateLabel = (t) => (t.notSaved ? 'not saved yet' : t.stopping ? (t.stopping === 'pause' ? 'pausing' : 'stopping') : t.decide ? DECIDE_LABEL[t.decideWhy] ?? 'posted from another project' : null) ?? gateWaits(t) ?? (t.comesBack ? 'waits its turn' : maybeArrived(t) ? 'may have arrived' : postFailed(t) ? 'posting failed' : STATE_LABEL[t.state] ?? t.state);
const project = () => studio.data?.projects.find((p) => p.id === studio.pid) ?? null;
// In a question about a ticket: two projects can have the same ticket, and a notification can open the other one behind it
const ofProject = (pid) => { const all = studio.data?.projects ?? []; const p = all.length > 1 && all.find((x) => x.id === pid); return p ? `<div class="dim" data-of-project>Project: <b>${esc(p.name)}</b></div>` : ''; };
const ticket = () => studio.status?.tickets.find((t) => t.key === studio.sel) ?? null;
const browse = (key, site = null) => { const p = project(); return p ? `https://${site ?? p.jira.site}/browse/${key}` : '#'; }; // site: the ticket's own
const setPath = (obj, path, value) => { const parts = path.split('.'); let o = obj; for (const k of parts.slice(0, -1)) o = o[k]; o[parts.at(-1)] = value; };
const getPath = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);

// what the setup saves of a project, as it holds it
const BUILT = ['name', 'testEnv', 'projectKey', 'wf', 'stages', 'practices', 'labelsText', 'codeReposText', 'filters', 'customJql', 'team', 'repo', 'environments', 'accounts', 'properties', 'notes', 'perms', 'agent'];
const builtOf = (b) => copy({ ...Object.fromEntries(BUILT.map((k) => [k, b[k] ?? null])), at: { site: b.jira.site, email: b.jira.email }, rulesOf: b.start?.rulesOf ?? projectAt(b) });
// Settings may have saved the same project since the setup opened: what was not touched here is as it is saved now.
// Answers why it cannot be told, when it cannot: then nothing may be saved over it.
async function syncBuilder(b = studio.builder) {
  if (!b?.id) return null; const r = await S().state().catch((err) => ({ ok: false, error: err.message })); if (!r?.ok) return `Nothing was saved: what is stored of this project could not be read (${r?.error ?? 'no answer'}).`; studio.data = r;
  const p = r.projects.find((x) => x.id === b.id); if (!p) return 'This project was removed from Test Lab meanwhile, so nothing was saved.';
  const now = builtOf(freshBuilder(p)); atHome(b, () => takeSaved(b, now)); b.githubSet = !!p.githubSet; return null;
}
function takeSaved(b, now) {
  const { at, rulesOf, ...rest } = merge3(b.start, builtOf(b), now); const next = copy(rest);
  // rows that did not change stay the same objects: what a folder brought is known by them (inspectRepo)
  for (const k of ['environments', 'accounts']) next[k] = next[k].map((x) => b[k].find((y) => JSON.stringify(y) === JSON.stringify(x)) ?? x);
  Object.assign(b, next); Object.assign(b.jira, at); b.start = now;
}
// the setup is closed without saving: what it stored on the way (a Jira token) goes, unless a project uses it
// (what was connected in it may have saved a project's token: the header and the banner are read again)
function leaveSetup() { if (!studio.builder) return; studio.builder = null; tokensLeft().then(loadStatus).then(() => { if (studio.open) renderStudio(); else renderStatus(); }).catch(() => {}); }
// (not while another setup waits to be gone on with: it may use what was stored)
const tokensLeft = () => (setupsAside.size ? Promise.resolve() : S().setupLeft().catch(() => {}));
// A setup something was typed or chosen in, left for a ticket or for Sessions: it waits, one for each project and one for a new
// one, in the window only. A line above the tickets says so (asideHtml); nothing opens it but that, and the person opening the same setup.
const setupsAside = new Map();
function putAside() { const b = studio.builder; if (!b?.typed) return leaveSetup(); const k = b.id ?? ''; setupsAside.delete(k); setupsAside.set(k, b); studio.builder = null; loadStatus().then(() => { if (studio.open) renderStudio(); else renderStatus(); }).catch(() => {}); }
function bringBack(id) {
  const b = setupsAside.get(id ?? ''); if (!b) return null; setupsAside.delete(id ?? ''); if (b.id && !studio.data?.projects.some((p) => p.id === b.id)) return null;
  studio.builder = b; studio.note = null; (async () => { if (b.id) await syncBuilder(b); if (studio.builder !== b) return; await enterStep(); renderStudio(); })().catch(() => {}); return b;
}
const setupOf = (id) => (id ? (studio.data?.projects ?? []).find((p) => p.id === id)?.name || 'a project' : 'a new project');
const asideHtml = () => (studio.builder || studio.view !== 'tickets' || studio.foreign || !studio.data?.projects.length ? '' : [...setupsAside.keys()].map((id) => `<div class="s-note coord-ask" data-setup-aside="${esc(id)}" role="status"><div class="ca-text">The setup of <b>${esc(setupOf(id))}</b> is not finished.</div><span class="frow2"><button type="button" class="btn" data-s="setup-drop" data-id="${esc(id)}">drop it</button><button type="button" class="btn primary" data-s="setup-on" data-id="${esc(id)}">go on</button></span></div>`).join(''));
for (const on of ['input', 'change', 'click']) document.addEventListener(on, (e) => { if (studio.builder && e.target.closest?.(on === 'click' ? '#studio .s-step button' : '#studio .s-step')) { studio.builder.typed = true; if (on === 'input' && e.target.matches('textarea, input:not([type=checkbox]):not([type=radio]):not([data-project-find])')) studio.builder.text = true; } }, true);
// text typed in it goes only after a yes (what was only chosen, without a question)
const dropSetup = async (b) => !b?.text || await confirmDialog(`<h3>Drop what you typed in the setup of ${esc(setupOf(b.id))}?</h3>`, [['keep', 'Keep it'], ['drop', 'Drop it', 'danger']]) === 'drop';
function newBuilder(from = null) {
  const b = freshBuilder(from); b.rulesOf = projectAt(b); b.start = builtOf(b); // (which Jira project its statuses and rules were set for: setup-project.js)
  b.propose = { wf: !from || !from.workflow.trigger.length, practices: !from?.practices }; return b;
}
function freshBuilder(from = null) {
  BUILD_STEPS = studio.data?.legacySetup ? LEGACY_STEPS : QUICK_STEPS;
  return {
    step: from ? (BUILD_STEPS === QUICK_STEPS ? 1 : 3) : 0, id: from?.id ?? null, name: from?.name ?? '', testEnv: from?.testEnv ?? '',
    claude: { key: '', error: null, busy: false },
    jira: { site: from?.jira.site ?? '', email: from?.jira.email ?? '', token: '', me: null, projects: null, error: null, busy: false },
    projectKey: from?.jira.projectKey ?? '', disc: null, discError: null,
    wf: from ? { ...from.workflow, trigger: [...from.workflow.trigger], types: [...from.workflow.types], posts: { ...(from.workflow.posts ?? { comment: true, defects: true, move: true, pr: false }) } } : { trigger: [], types: [], onPass: '', onFail: '', assignedTo: 'anyone', pollMinutes: 10, jql: '', name: 'Test', posts: { comment: true, defects: true, move: true, pr: false }, environment: '' },
    stages: from?.stages ? copy(from.stages).map((x) => ({ ...x, onPass: x.onPass ?? '', onFail: x.onFail ?? '' })) : [],
    practices: from?.practices ? { ...defaultPractices(), ...copy(from.practices) } : defaultPractices(), practicesSeen: !!from?.practices, unNever: [], bugTypeOf: {}, githubToken: '', githubSet: !!from?.githubSet,
    labelsText: (from?.practices?.defects?.labels ?? []).join(', '), codeReposText: (from?.practices?.preMerge?.codeRepos ?? []).join('\n'),
    filters: from?.filters?.map((f) => ({ ...f })) ?? [], customJql: !!from?.workflow.jql, tests: {},
    team: from?.team ? from.team.map((t) => ({ ...t })) : [],
    repo: from?.repo ?? '', repoInfo: null,
    environments: from?.environments.map((e) => ({ ...e })) ?? [], accounts: from?.accounts.map((a) => ({ label: a.label, username: a.username, env: a.env, password: '', passwordSet: a.passwordSet })) ?? [],
    properties: from?.properties?.map((x) => ({ name: x.name, description: x.description, secret: x.secret, value: x.secret ? '' : x.value, valueSet: x.valueSet })) ?? [],
    notes: from?.notes ?? '', perms: Object.fromEntries([...PERMS, ROUTINE].map(([a]) => [a, !!from?.workflow.permissions?.[a]])), permsTouched: {},
    agent: from ? { ...from.agent } : { model: 'claude-opus-5-6', budgetUsd: NEW_LIMIT, autonomy: 'auto' }, problems: null,
  };
}

// The one way to another project (or straight to a ticket): of the project before, its list, its search, its filter and its
// texts, nothing stays on the page. What was typed into its drafts is saved now, by its own timer, which goes on for it as
// long as it has to. What was open on its tickets' pages stays its own: the other project can have the same ticket.
function showProject(pid, sel = null) {
  if (studio.pid !== pid) for (const t of studio.status?.tickets ?? []) if (typedIn(t)) typedSoon(studio.pid, t.key, 0);
  if (studio.pid !== pid) { (studio.keptOf ??= {})[studio.pid] = studio.kept; studio.kept = studio.keptOf[pid] ?? {}; }
  if (studio.pid !== pid) Object.assign(studio, { earlierAll: null, status: null, events: [], q: '', jira: null, filter: null, filterResult: null, det: null, detLoading: null, texts: {}, next: null });
  Object.assign(studio, { pid, sel, eventsRun: undefined });
}
async function loadStudio() {
  const r = await S().state();
  if (!r.ok) { studio.note = r.error; return; }
  const before = project()?.filters?.[studio.filter]; studio.data = r; if (/^Claude is not ready/.test(studio.note ?? '') && !claudeNotReady()) studio.note = null; if (before) filterFollows(before);
  if (!studio.pid || !r.projects.some((p) => p.id === studio.pid)) showProject(r.active);
  if (studio.pid) await loadStatus();
}
// The saved filter whose list is shown is kept by its place among them: when they changed, its place now; changed itself, it is
// asked again; and when it is gone, so is its list.
function filterFollows(was) {
  const all = project()?.filters ?? []; const same = (f) => f?.name === was.name && f.jql === was.jql; if (same(all[studio.filter])) return;
  const at = [same, (f) => f.name === was.name, (f) => f.jql === was.jql].map((is) => all.findIndex(is)).find((i) => i >= 0);
  if (at == null) { Object.assign(studio, { filter: null, filterResult: null, filterAsked: null }); return; }
  studio.filter = at; if (all[at].jql !== was.jql) askFilter(); else if (studio.filterResult) studio.filterResult.name = all[at].name;
}
async function askFilter() {
  const pid = studio.pid; const ask = studio.filterAsked = {}; studio.filterResult = null; renderStudio(); if (studio.filter == null) return;
  const r = studio.filter === 'sprint' ? await S().find(pid, 'sprint') : await S().filter(pid, studio.filter); if (studio.filterAsked === ask && studio.pid === pid) { studio.filterResult = r; renderStudio(); }
}
// (that somebody holds a ticket, or that what went out is not on record yet, is said for as long as it is so)
function noteOver(status, pid) { const n = notedOf(); for (const k of ['held', 'notSaved']) if (n?.[k] && n.pid === pid && !status.tickets.some((t) => t.key === n[k] && t[k])) say(null); if (n?.asking && n.pid === pid && !status.auto?.pending && !isBusy('toggle', null, pid)) say(null); /* (the attached session did what it was asked, or the wait is over; while the message is still on its way there is no wait yet) */ }
// Jira takes the sign-in again: what was said while it did not is over, and what could not be read is read now
function signedInAgain() {
  if (/Jira refused the sign-in|No Jira token/.test(studio.note ?? '')) studio.note = null;
  for (const [k, x] of Object.entries(studio.texts ?? {})) if (x?.error) { if (k === studio.sel) fetchText(k); else delete studio.texts[k]; }
}
async function loadStatus() {
  if (!studio.pid) { studio.status = null; return; }
  const pid = studio.pid; const r = await S().status(pid);
  if (studio.pid !== pid) return; // (another project was opened meanwhile: this answer is not about what is on screen)
  if (r.ok) { const was = jiraTrouble(studio.status)?.s; dropSaved(r); studio.status = r; knownRows(); noteOver(r, pid); if (was === 'jira-signin' && !jiraTrouble(r)) signedInAgain(); }
  const t = ticket();
  const run = t?.runs?.at(-1)?.id ?? null;
  if (run !== studio.eventsRun) { studio.eventsRun = run; const events = run ? (await S().events(pid, run)).events ?? [] : []; if (studio.pid === pid && studio.eventsRun === run) studio.events = events; }
}
// tickets: the person asks for Projects: always the tickets of the chosen project, also from the setup, which then waits (without a project the setup is the page)
async function openStudio({ tickets = false } = {}) { studio.open = true; if (tickets && studio.data?.projects.length) putAside(); renderStudio(); await loadStudio(); if (!studio.data?.projects.length && !studio.builder && !bringBack()) studio.builder = newBuilder(); renderStudio(); }
// Enter in the search box: ask Jira; the answer shows under your own tickets as "From Jira"
async function findTickets(text) {
  const pid = studio.pid; if (!pid) return;
  studio.q = String(text ?? ''); if (!studio.q.trim()) return;
  const ask = studio.asked = {}; studio.jira = 'asking'; renderStudio();
  const r = await S().find(pid, 'search', studio.q);
  if (studio.jira === 'asking' && studio.asked === ask && studio.pid === pid) { studio.jira = r; renderStudio(); } // (the answer to an earlier question, or of another project, comes too late)
}
// From the QA LOOP panel: straight to a project's ticket, where its run is followed and answered.
async function openProjectTicket(pid, key) {
  if (key && typeof panelGivesWay === 'function') panelGivesWay();
  studio.foreign = null; studio.view = 'tickets'; studio.open = true; renderStudio(); await loadStudio();
  if (studio.data?.projects.some((x) => x.id === pid)) { const other = studio.pid !== pid || studio.sel !== key; showProject(pid, key); putAside(); renderStudio(); await loadStatus(); if (other || waitsForMe(ticket())) studio.pane = 'overview'; } // (what waits for the person is on Overview, whatever tab was used last)
  renderStudio();
}
// Switching auto pick-up on for the first time: say what will happen and what it costs, and what goes to Jira without
// asking. There is one rule for that, the project's permissions, and this shows and sets those same switches: "Hold"
// is all of them off. They are saved as shown, only by the click on "Switch on".
async function confirmAutoPickup(pid) {
  const p = project(); if (!p) return false;
  const queued = (studio.status?.tickets ?? []).filter((t) => t.state === 'queued' && !t.decide).length; const mins = p.workflow.pollMinutes;
  // nothing allowed before: the full flow is ticked, in view, and each part can be unticked. What was allowed before is
  // shown as it is. Nothing is saved before "Switch on".
  const was = Object.fromEntries(PERMS.map(([a]) => [a, !!p.workflow.permissions?.[a]])); const none = Object.fromEntries(PERMS.map(([a]) => [a, false]));
  const full = { ...none, ...Object.fromEntries(fullFlow(p).map((a) => [a, true])) }; const useful = PERMS.filter(([a]) => full[a] || was[a] || (a !== 'pr' && permSends(p)[a])).map(([a]) => a);
  let want = Object.values(was).some(Boolean) ? { ...was } : { ...full }; let hold = !Object.values(want).some(Boolean); const shown = () => (hold ? none : want);
  const r = (v, label) => `<label class="radio"><input type="radio" name="ap-post" value="${v}" ${(v === 'hold') === hold ? 'checked' : ''}> ${label}</label>`;
  const inside = () => { const on = shown();
    return `<p id="ap-says" role="status">${permSays(on, p)}</p>
    <div class="ap-post">${r('auto', 'Post automatically')}${r('hold', 'Hold each draft for my approval')}</div>
    ${permRows(on, permSends(p), 'ap', p.practices, '', useful)}`; };
  const redraw = (focus) => { const el = $('#overlay #ap-choice'); if (!el) return; el.innerHTML = inside(); $(focus, el)?.focus({ preventScroll: true }); };
  const pick = (e) => { if (e.target?.name !== 'ap-post') return; hold = e.target.value === 'hold'; if (!hold && !Object.values(want).some(Boolean)) want = { ...full }; redraw(`input[value=${e.target.value}]`); };
  const flip = (e) => { const a = e.target.closest?.('#overlay [data-ap]')?.dataset.ap; if (!a) return; if (hold) { Object.assign(want, none); hold = false; } want[a] = !want[a]; if (!Object.values(want).some(Boolean)) hold = true; redraw(`#perm-ap-${a}`); };
  document.addEventListener('change', pick, true); document.addEventListener('click', flip, true);
  const yes = await confirmDialog(`<h3>Switch auto pick-up on for ${esc(p.name)}?</h3>
    <div id="ap-choice">${inside()}</div>
    <p>Test Lab will test every ticket that matches this project's filter, one at a time, each in a Claude Code session of its own. <b>${queued === 1 ? '1 ticket is' : `${queued} tickets are`} queued now</b>; Jira is checked every ${esc(String(mins))} minute${mins === 1 ? '' : 's'} for more. Every run uses your Claude plan or API key. A ticket that comes back is tested again by itself once in 24 hours; after that it waits for you.</p>
    <p class="dim">The switches are the project's permissions (also in Settings → Permissions), saved as shown when you switch on. A ticket outside the filter never posts by itself. Switching off starts no new run. A run that needs you sends a notification and shows under Sessions.</p>`, [['no', 'Not now'], ['yes', 'Switch on', 'primary']]);
  document.removeEventListener('change', pick, true); document.removeEventListener('click', flip, true);
  if (yes !== 'yes') return false;
  const permissions = Object.fromEntries(PERMS.filter(([a]) => shown()[a] !== was[a]).map(([a]) => [a, shown()[a]]));
  if (!Object.keys(permissions).length) return { was: null };
  const s = await S().savePermission({ pid, permissions }); if (!s?.ok) { studio.note = `Auto pick-up was not switched on: the permissions could not be saved (${s?.error ?? 'unknown'}).`; renderStudio(); return false; }
  await loadStudio();
  return { was: Object.fromEntries(Object.keys(permissions).map((a) => [a, was[a]])) };
}
// the project switcher's "+ New project…" and "Edit this project's setup…"
// a new project signs in to the Jira the last one uses, with the token saved for it, and starts at the project list
async function startNew() {
  if (typeof panelGivesWay === 'function') panelGivesWay(); studio.open = true; if (bringBack('')) return renderStudio(); const near = project() ?? studio.data?.projects[0]; const b = studio.builder = newBuilder(); studio.note = null;
  if (near) Object.assign(b.jira, { site: near.jira.site, email: near.jira.email });
  if (near?.jiraTokenSet && quickSetup()) return connectJira(b);
  renderStudio();
}
// (anew: a banner asks for one box of it, so it opens where that box is; at: the step that box is on)
// Only what the first step can put right leads there. When Jira itself does not answer there is nothing to correct in it: the
// setup stays where the folder is, and says there that Jira does not answer (LAB-D380)
async function startEdit({ anew = false, at = null } = {}) { if (typeof panelGivesWay === 'function') panelGivesWay(); studio.open = true; const kept = bringBack(studio.pid); if (kept && !anew) return renderStudio(); const b = kept ?? newBuilder(project()); if (kept) kept.step = newBuilder(project()).step; studio.builder = b; renderStudio(); const r = await S().jiraConnect({ site: b.jira.site, email: b.jira.email, token: '' }); if (studio.builder !== b) return; // (cancelled, or another setup was opened since)
  if (r.ok) Object.assign(b.jira, { me: r.me, projects: r.projects, recent: r.recent }); else if (!quickSetup() || at === 'jira' || (at !== 'pick' && !['unreachable', 'server'].includes(r.kind))) { b.step = BUILD_STEPS.indexOf('jira'); b.jira.error = r.error; } await enterStep(); renderStudio(); if (!r.ok) showRefused(); }
// Choose a tab on the ticket page. From the keyboard the focus follows the tab; from a click the focus stays where the click put it.
// The run's files for the ticket (scenarios, evidence, bugs, documents), read from disk as the board reads them
async function fetchDet(key, force = false) {
  if (!key || (!force && studio.det?.key === key)) return;
  if (studio.detLoading === key) { if (force) studio.detAgain = key; return; } // (asked again while it reads: read once more, a file may have come meanwhile)
  studio.detLoading = key;
  let d = null; try { d = await window.lab.ticket(key); } catch { d = null; }
  if (studio.detLoading === key) studio.detLoading = null;
  if (studio.detAgain === key) { studio.detAgain = null; setTimeout(() => fetchDet(key, true)); }
  if (studio.sel !== key && studio.foreign?.key !== key) return;
  const sig = JSON.stringify(d);
  if (studio.det?.key === key && studio.det.sig === sig) return;
  studio.det = { key, d, sig }; if (studio.open) renderStudio();
}
// the ticket whose page is open: a project's, or one of the loop's that no project has; and its files, read again
const shownKey = () => studio.foreign?.key ?? studio.sel;
const readShown = () => fetchDet(shownKey(), true);
const DET_TABS = ['scenarios', 'evidence', 'bugs', 'docs'];
// evidence a draft can carry: screenshots and videos first, then logs and documents; never run scratch files
const evidenceOf = (d) => (d?.files ?? []).filter((f) => !f.foreign && !f.working && !f.runNote && f.owner === d.key);
const isMedia = (f) => f.kind === 'image' || f.kind === 'video';
const mediaOf = (d) => evidenceOf(d).filter(isMedia);
// What the runs left for its sub-tasks: [key, files] each. Shown on the ticket's page, for they have no page of their own;
// what a draft can carry stays the ticket's own files.
function subEvidence(d) {
  const by = new Map(); for (const f of d?.files ?? []) if (!f.foreign && !f.working && !f.runNote && f.owner !== d.key) (by.get(f.owner) ?? by.set(f.owner, []).get(f.owner)).push(f);
  return [...by].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
}
function subEvidenceHtml(d) {
  return subEvidence(d).map(([key, fs]) => {
    const media = fs.filter(isMedia); const rest = fs.filter((f) => !isMedia(f)); mediaList(`s-ev:${key}`, media); mediaList(`s-ev:${key}-rest`, rest); const title = d.ticket?.subtaskTitles?.[key];
    return `<section data-sub-evidence="${esc(key)}"><div class="sec">OF ${esc(key)} · ${fs.length}</div><div class="dim">Sub-task of ${esc(d.key)}${title ? `: ${esc(title)}` : ''}</div>
      ${media.length ? `<div class="egrid">${media.map((f, i) => `<div class="etile" data-ev>${tile(`s-ev:${key}`, i, f)}</div>`).join('')}</div>` : ''}${rest.length ? `<div class="flist">${rest.map((f, i) => `<div class="erow" data-ev>${fileRow(`s-ev:${key}-rest`, i, f)}</div>`).join('')}</div>` : ''}</section>`;
  }).join('');
}
// what opens in the viewer for a file name: pictures, videos, documents and plain text
const viewKind = (n) => { const k = attKind(n); return k !== 'file' ? k : /\.md$/i.test(n) ? 'doc' : /\.(txt|log|json|ya?ml|csv|xml|html?)$/i.test(n) ? 'text' : 'file'; };
// The files that went out with the post (or go with it, on a draft), from the pipeline's record (t.out): each with the
// path the viewer opens, or none when it is no longer on disk. A record that kept only a name is found by that name
// among the ticket's files. null when nothing was attached.
function sentFiles(t, dd = ddOf(t)) {
  if (!t?.out?.length) return null;
  return t.out.map((f) => {
    const p = f.path && !f.gone ? f.path : !f.path ? (dd?.files ?? []).find((x) => x.name === f.name)?.path ?? null : null;
    const disk = p ? (dd?.files ?? []).find((x) => x.path === p) : null;
    return { name: f.name, path: p, kind: viewKind(f.name), size: disk?.size ?? f.size ?? null, times: f.times ?? 1, ref: f.name };
  });
}
const ddOf = (t) => (studio.det?.key === t?.key ? studio.det.d : null);
function evidencePanel(t, d) {
  const sent = sentFiles(t, d); const total = evidenceOf(d).length + subEvidence(d).reduce((n, [, fs]) => n + fs.length, 0); const times = (sent ?? []).reduce((n, f) => n + (f.times ?? 1), 0);
  const draft = t.state === 'awaiting-approval' ? t.draft : null;
  // a file taken off the draft is kept all the same: said here too, for the run's own folder is not among the files listed below
  const seen = !sent || studio.allFiles ? evidenceOf(d).map((f) => f.path) : []; const goes = (sent ?? []).map((f) => f.path);
  const off = [...(t.draft?.unattached ?? []), ...(t.draft?.defects ?? []).flatMap((x) => (x.unattached ?? []).map((f) => ({ ...f, uid: x.uid, of: x.summary })))].filter((f, i, l) => ![...seen, ...goes].includes(f.path) && l.findIndex((y) => y.path === f.path) === i);
  mediaList('s-ev:off', off.map((f) => ({ ...f, kind: viewKind(f.name) })));
  const offHtml = off.length ? `<div class="sec">NOT ATTACHED · ${off.length}</div><div class="flist">${off.map((f, i) => `<div class="erow" data-ev data-left-off>${fileRow('s-ev:off', i, { ...f, kind: viewKind(f.name) })}${draft ? `<button class="btn" data-s="${f.uid ? 'attach-to-defect' : 'attach-file'}"${f.uid ? ` data-uid="${esc(f.uid)}"` : ''} data-path="${esc(f.path)}" title="${f.uid ? `Attach it to the bug: ${esc(f.of)}` : `Attach it to what is posted to ${esc(t.key)}`}">attach</button>` : ''}</div>`).join('')}</div>` : '';
  // what went out (or goes) is the evidence; every file the runs left is one click away (attach and don't attach live there on a draft)
  if (sent && !studio.allFiles) {
    const media = sent.filter((f) => f.path && (f.kind === 'image' || f.kind === 'video')); const rest = sent.filter((f) => !media.includes(f));
    mediaList('s-ev:sent', media); mediaList('s-ev:sent-rest', rest);
    return `<div class="ev-head"><span class="dim">${draft ? `What the post to ${esc(t.key)} will carry` : `What was attached to ${esc(t.key)}`} · ${esc(times)} attachment${times === 1 ? '' : 's'}${times !== sent.length ? ` · ${sent.length} files (${times - sent.length} also went to a bug)` : ''}</span><span class="grow"></span>${total ? `<button type="button" class="link-btn" data-s="all-files" aria-pressed="false">all run files (${total})</button>` : ''}</div>
      ${media.length ? `<div class="egrid">${media.map((f, i) => `<div class="etile" data-ev>${tile('s-ev:sent', i, f)}</div>`).join('')}</div>` : ''}
      ${rest.length ? `<div class="flist">${rest.map((f, i) => (f.path ? `<div class="erow" data-ev>${fileRow('s-ev:sent-rest', i, f)}</div>` : `<div class="frow faint" data-ev><span class="g">∅</span><span class="nm" title="${esc(f.name)}">${esc(f.name)} (no longer on disk)</span><span></span><span></span></div>`)).join('')}</div>` : ''}${offHtml}`;
  }
  const media = mediaOf(d); const rest = evidenceOf(d).filter((f) => f.kind !== 'image' && f.kind !== 'video');
  const back = sent ? `<div class="ev-head"><span class="dim">Every file the runs of ${esc(t.key)} left · ${total}</span><span class="grow"></span><button type="button" class="link-btn" data-s="all-files" aria-pressed="true">only what was ${draft ? 'chosen' : 'attached'} (${sent.length})</button></div>` : '';
  const subs = subEvidenceHtml(d);
  if (!media.length && !rest.length) return offHtml ? `${back}${offHtml}${subs}` : `${back}<div class="dim">No evidence was kept for ${esc(t.key)} ${subs ? 'itself' : 'yet'}.</div>${subs}`;
  const on = (f) => (draft?.attachments ?? []).some((a) => a.path === f.path);
  const att = (f) => draft ? `<button class="btn${on(f) ? ' on' : ''}" data-s="attach-file" data-path="${esc(f.path)}" title="${on(f) ? 'Leave it off the post' : `Attach it to what is posted to ${esc(t.key)}`}">${on(f) ? "don't attach" : 'attach'}</button>` : '';
  mediaList('s-ev:media', media); mediaList('s-ev:rest', rest);
  return `${back}${draft ? `<div class="dim">Attach what the post to ${esc(t.key)} should carry; it is sent with the post, nothing before.</div>` : ''}
    ${media.length ? `<div class="sec">SCREENSHOTS AND VIDEOS · ${media.length}</div><div class="egrid">${media.map((f, i) => `<div class="etile${on(f) ? ' on' : ''}" data-ev>${tile('s-ev:media', i, { ...f, name: f.name })}${att(f)}</div>`).join('')}</div>` : ''}
    ${rest.length ? `<div class="sec">LOGS, TRACES AND DOCUMENTS · ${rest.length}</div><div class="flist">${rest.map((f, i) => `<div class="erow" data-ev>${fileRow('s-ev:rest', i, f)}${att(f)}</div>`).join('')}</div>` : ''}${offHtml}${subs}`;
}
function detPanel(tab, t) {
  const det = studio.det?.key === t.key ? studio.det : null;
  if (!det) return '<div class="dim loading">reading the run\'s files…</div>';
  const d = det.d;
  if (tab === 'evidence') return evidencePanel(t, d);
  if (!d) return `<div class="dim">${t.runs?.length ? `The runs of ${esc(t.key)} left no ${tab === 'scenarios' ? 'scenarios' : 'documents'} on disk.` : `Nothing yet: ${esc(t.key)} has not run.`}</div>`;
  state.lazy ??= {}; state.lists ??= {};
  const html = tab === 'scenarios' ? tabScenarios(d) : tabDocs(d);
  requestAnimationFrame(() => hydrateSteps());
  return html;
}
function setPane(id, { focusTab = false, focusInput = false } = {}) {
  if (studio.pane !== id && state.viewer) { state.viewer = null; showViewer(); }
  studio.pane = id; renderStudio();
  if (DET_TABS.includes(id)) readShown();
  if (focusTab) document.getElementById(`s-tab-${id}`)?.focus();
}
// The old board is retired (step 12): leaving Projects goes to the Loop page, which sits beside the same ticket list
// the one setup entry (Settings → Privacy, the app menu): the 3-step setup of the active project, or a new one
async function openSetup(p = (studio.data?.projects ?? []).find((x) => x.id === studio.pid) ?? null) {
  if (typeof leaveSheet === 'function' && sheet.mode && !await leaveSheet()) return;
  if (typeof panelGivesWay === 'function') panelGivesWay();
  if (!studio.open) openStudio(); if (!studio.data) await loadStudio();
  if (!p) p = (studio.data?.projects ?? []).find((x) => x.id === studio.pid) ?? null;
  if (studio.builder?.typed) putAside(); if (bringBack(p?.id)) return renderStudio();
  studio.builder = newBuilder(p ?? undefined); renderStudio(); if (typeof enterStep === 'function') await enterStep();
}
// the Loop is a team's own pipeline: without one there is no such page, and the tickets are home
function closeStudio() { if (hasLoop()) return showLoop(); studio.open = true; studio.view = 'tickets'; studio.foreign = null; renderStudio(); renderSwitcher(); }
function showLoop(lane = null) {
  const from = studio.foreign?.from; // (the key that opened the page of a loop's ticket: the keyboard goes back to it, wherever it was on that page)
  if (typeof panelGivesWay === 'function') panelGivesWay();
  if (state.viewer) { state.viewer = null; showViewer(); }
  studio.open = true; studio.view = 'loop'; studio.loopLane = lane; studio.foreign = null; renderStudio(); renderSwitcher();
  if (from && !lane) refocus($('#studio'), from);
  if (!studio.data) loadStudio().then(() => { renderStudio(); renderSwitcher(); });
  if (lane) $(`#studio .s-loop .loop-row[data-lane="${CSS.escape(lane)}"]`)?.scrollIntoView({ block: 'nearest' });
}
// The Loop page (read-only): where auto pick-up puts each ticket, lanes named after the test environment, and one "this
// week" line whose every number comes from the loop's own records or this project's posts.
const LOOP_DONE = ['posted', 'rejected', 'removed', 'skipped'];
function loopKeys(laneId) {
  const p = project(); const mine = (k) => p && String(k).split('-')[0] === p.jira.projectKey;
  const fin = new Set((studio.status?.tickets ?? []).filter((t) => LOOP_DONE.includes(t.state)).map((t) => t.key));
  // the ticket the loop has claimed is always shown, whatever Test Lab did with it before; a leftover run folder of a
  // posted ticket is not. What is in progress comes first
  return [...new Set((state.model?.items ?? []).filter((i) => i.lane === laneId && i.status !== 'done' && (i.id === 'current' || !(mine(i.ticket) && fin.has(i.ticket)))).sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active')).map((i) => i.ticket))];
}
const loopActive = (laneId, key) => (state.model?.items ?? []).find((i) => i.lane === laneId && i.ticket === key && i.status === 'active') ?? null;
function weekLine() {
  const since = Date.now() - 7 * 864e5; const recent = (at) => at && Date.parse(at) >= since;
  const done = (state.model?.items ?? []).filter((i) => i.status === 'done' && recent(i.at));
  const posted = (studio.status?.tickets ?? []).filter((t) => t.posted && recent(t.posted.at) && (t.state !== 'rejected' || (t.posted.writes ?? []).some((w) => w.ok)));
  const tested = new Set([...done.map((i) => i.ticket), ...posted.map((t) => t.key)]).size;
  // the bugs filed here and those the loop filed itself, each once
  // (by the day each was filed: the last post of a ticket may be about other bugs than the one before it, or found an old one again)
  const own = (studio.status?.tickets ?? []).flatMap((t) => [...(t.filedBugs ?? []).filter((b) => recent(b.at)), ...(posted.includes(t) ? t.posted.writes ?? [] : []).filter((w) => w.kind === 'defect' && w.ok && !w.past)].map((w) => w.key ?? `${t.key}/${String(w.title ?? '').trim().toLowerCase()}`));
  const bugs = new Set([...own, ...(state.model?.loop?.filed ?? []).filter((x) => recent(x.at)).map((x) => x.key)]).size;
  const fixed = new Set(done.filter((i) => ['3', '3-pr', '3-trunk'].includes(i.lane) && /pass/.test(i.outcome ?? '')).map((i) => i.ticket)).size;
  const signed = new Set([...done.filter((i) => i.lane === '4' && /pass/.test(i.outcome ?? '')).map((i) => i.ticket), ...Object.values(state.model?.tickets ?? {}).filter((t) => recent(t.signedOff?.at)).map((t) => t.key)]).size;
  return `${plural(tested, 'ticket tested', 'tickets tested')} · ${plural(bugs, 'bug filed', 'bugs filed')} · ${fixed} re-tested as fixed · ${signed} signed off`;
}
// The tickets the loop is through with, the last one first: each can still be opened
const laneName = (id) => (state.model?.lanes ?? []).find((l) => l.id === String(id))?.name ?? `Stage ${id}`;
const outcomeWord = (o) => ({ pass: 'passed', fail: 'failed', blocked: 'could not be tested' }[o] ?? (!o || o === 'unknown' ? 'no result noted' : String(o)));
function loopFinished() {
  const open = new Set((state.model?.lanes ?? []).flatMap((l) => loopKeys(l.id))); const last = new Map();
  const put = (key, at, says) => { const x = last.get(key); if (!open.has(key) && (!x || String(at ?? '') >= String(x.at ?? ''))) last.set(key, { key, at, says }); };
  for (const i of state.model?.items ?? []) if (i.status === 'done' && i.source === 'pipeline') put(i.ticket, i.at, `${laneName(i.lane)}: ${outcomeWord(i.outcome)}`);
  for (const t of Object.values(state.model?.tickets ?? {})) if (t.signedOff) put(t.key, t.signedOff.at, `signed off${t.signedOff.to ? `, moved to ${t.signedOff.to}` : ''}`);
  return [...last.values()].sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));
}
function loopFinishedHtml() {
  const l = loopFinished(); if (!l.length) return ''; const few = studio.loopAll ? l : l.slice(0, 20);
  return `<div class="sec">Finished · ${l.length}</div><div id="loop-finished">${few.map((x) => `<div class="loop-done"><button type="button" class="link-btn" data-s="loop-key" data-open-key="${esc(x.key)}">${esc(x.key)}</button> <span>${esc(state.model.tickets?.[x.key]?.title ?? '')}</span> <span class="dim">${esc(x.says)}${x.at ? ` · ${esc(ago(x.at))}` : ''}</span></div>`).join('')}${few.length < l.length ? `<button type="button" class="link-btn" data-s="loop-all">show all ${l.length}</button>` : ''}</div>`;
}
// What the loop did with one ticket, from its own files: its stages, what it posted, its drafts and the sign-off
function loopRecordHtml(dd) {
  if (!dd) return ''; const { stages = [], writes = [], drafts = [], moves = [] } = dd; if (!stages.length && !writes.length && !drafts.length && !moves.length) return '';
  const when_ = (at) => (at ? ` <span class="dim">· ${esc(ago(at))}</span>` : ''); const web = (w) => /^https?:\/\/\S+/.exec(w.where ?? '')?.[0]; const row = (body) => `<div class="loop-done">${body}</div>`;
  mediaList('s-loop:drafts', drafts.map((d) => ({ ...d, kind: 'doc' })));
  return `<section class="s-looprec" data-loop-record><h3>What the loop did</h3>
    ${stages.length ? `<div class="sec">Stages</div>${[...stages].reverse().map((s) => row(`<b>${esc(laneName(s.stage))}</b>${s.subtask ? ` ${esc(s.subtask)}` : ''}: ${esc(outcomeWord(s.outcome))}${s.env ? ` on ${esc(s.env)}` : ''}${when_(s.at)}`)).join('')}` : ''}
    ${moves.length ? moves.map((m) => row(`<b>Signed off</b>${m.from && m.to ? `: ${esc(m.from)} → ${esc(m.to)}` : ''}${when_(m.at)}`)).join('') : ''}
    ${writes.length ? `<div class="sec">Posted · ${writes.length}</div>${writes.map((w) => row(`<span data-loop-post>${esc(w.what ?? 'something the loop did not name')}</span>${web(w) ? ` <a class="jira" data-href="${esc(web(w))}">open</a>` : w.where ? ` <span class="dim">${esc(w.where)}</span>` : ''}${when_(w.at)}`)).join('')}` : ''}
    ${drafts.length ? `<div class="sec">Drafts</div>${drafts.map((d, i) => fileRow('s-loop:drafts', i, d)).join('')}` : ''}</section>`;
}
// What the loop's folder holds that could not be read: said, never left out without a word
function loopUnread() {
  const { failed, unread = [] } = state.model ?? {}; const names = unread.slice(0, 5).map((f) => `<code>${esc(f)}</code>`).join(', ');
  return failed ? `<div class="g warn s-msg" id="loop-unread" style="width:auto">The loop's files could not be read, so this page may be out of date: ${esc(failed)}</div>`
    : unread.length ? `<div class="g warn s-msg" id="loop-unread" style="width:auto">${plural(unread.length, 'file of the loop is', 'files of the loop are')} damaged or not in the form Test Lab expects, so something may be missing here: ${names}${unread.length > 5 ? ` and ${unread.length - 5} more` : ''}</div>` : '';
}
function loopPageHtml() {
  const lanes = state.model?.lanes ?? []; const env = lanes.find((l) => l.id === '2')?.name ?? 'test env';
  if (!lanes.length) return `<div class="s-loop"><h2>Loop</h2><div class="dim intro">${esc(state.model?.error ?? 'Reading the loop…')}</div></div>`;
  return `<div class="s-loop"><h2>Loop</h2><div class="dim intro">Where auto pick-up puts each ticket (lanes named after the project's test environment, <b>${esc(env)}</b>: <button type="button" class="link-btn" data-s="env-change">change</button>). Click a key to open it; each ticket page also names its lane.</div>
    ${studio.status ? `<div class="dim" id="loop-auto"><b>Auto pick-up ${studio.status.on ? 'on' : 'off'}.</b> ${esc(autoLine(studio.status))}</div>` : ''}${noteHere() ? `<div class="g fail s-msg" style="width:auto">${esc(studio.note)}</div>` : ''}${loopUnread()}
    <div class="sec">Lanes</div>${lanes.map((l) => { const ks = loopKeys(l.id); return `<div class="loop-row ${studio.loopLane === l.id ? 'on' : ''}" data-lane="${esc(l.id)}"><span><span class="ln">${esc(l.name)}</span><div class="lh faint">${esc(l.hint ?? '')}</div></span><span class="lc ${ks.length ? '' : 'faint'}">${ks.length}</span><span class="lk">${ks.map((k) => `<button type="button" class="link-btn" data-s="loop-key" data-open-key="${esc(k)}">${esc(k)}</button>${((a) => (a ? ` <span class="g warn loop-now" style="width:auto">● ${a.subtask && a.subtask !== k ? `${esc(a.subtask)} ` : ''}in progress</span>` : ''))(loopActive(l.id, k))}`).join(' ')}</span></div>`; }).join('')}
    ${loopFinishedHtml()}<div class="week"><div class="sec">This week</div><div class="dim">${weekLine()}</div></div></div>`;
}

/* ---------- workflow builder ---------- */
// A label, its control and a hint. The control's name is the label alone (wrapped around all of it, the label would name it
// after the buttons beside it and the hint too); the hint is its description. A row without a box is a group of that name.
const plainWords = (html) => String(html).replace(/<[^>]*>/g, '').replace(/[●○]/g, '').replace(/"/g, '&quot;').replace(/\s+/g, ' ').trim();
const field = (label, input, hint = '') => {
  const name = plainWords(label); const says = hint ? ` aria-description="${plainWords(hint)}"` : ''; const box = /<(input|select|textarea)\b(?![^>]*type="hidden")[^>]*>/.exec(input); const tag = box ? 'label' : 'div';
  const named = box ? input.replace(box[0], () => box[0].replace(/^<\w+/, (t) => `${t}${/\saria-label=/.test(box[0]) ? '' : ` aria-label="${name}"`}${says}`)) : input;
  return `<${tag} class="field"${box ? '' : ` role="group" aria-label="${name}"${says}`}><span class="fl">${label}</span><span class="fi">${named}</span>${hint ? `<span class="fh">${hint}</span>` : ''}</${tag}>`;
};
const text = (path, ph = '', type = 'text') => `<input type="${type}" data-b="${path}" value="${esc(getPath(studio.builder, path) ?? '')}" placeholder="${esc(ph)}" autocomplete="off" spellcheck="false">`;
// every select carries the icon set's chevron, with room on its right (see .sel in style.css)
const select = (path, options, { empty = null } = {}) => { const cur = getPath(studio.builder, path) ?? ''; return `<span class="sel"><select data-b="${path}" data-rerender="1">${empty != null ? `<option value="">${esc(empty)}</option>` : ''}${options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${String(cur) === String(v) ? 'selected' : ''}>${esc(l)}</option>`; }).join('')}</select>${icon('chevron')}</span>`; };

// The stored pickup statuses Jira does not list (renamed or removed there): shown as chosen, so that they can be taken off
const goneStatuses = (b) => b.wf.trigger.filter((n) => !b.disc.statuses.some((s) => s.name === n));
const goneChip = (n) => `<button class="s-status on" data-s="trigger" data-name="${esc(n)}" aria-pressed="true" title="Jira does not list this status. Click to take it off.">${esc(n)} <span class="faint">· not in Jira</span></button>`;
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
const testHtml = (t) => (!t ? '' : t.busy ? '<span class="dim">asking Jira…</span>' : t.ok ? `<span class="g pass">${esc(t.count)}${t.capped ? '+' : ''} ticket${t.count === 1 ? '' : 's'} match${t.count === 1 ? 'es' : ''}</span>${t.sample.length ? `<span class="dim">${t.sample.map((i) => `${esc(i.key)} (${esc(i.status ?? '?')})`).join(', ')}${t.count > t.sample.length ? '…' : ''}</span>` : ''}` : `<span class="g fail">${esc(t.error)}</span>`);

function builderStep() {
  const b = studio.builder; const d = studio.data ?? {};
  const step = BUILD_STEPS[b.step];
  if (step === 'welcome') return `<h2>Set up a project</h2>
    <p>Test Lab tests the tickets your team marks as ready, on your machine, with the Achilles testing method and Claude as the agent. It reads the ticket, exercises the application, writes durable tests and evidence, and drafts what to tell the team. You approve what is posted, or say what it may post on its own.</p>
    <p>The next steps take about five minutes. Test Lab looks at your Jira project and your repository and proposes a workflow; you confirm or correct it.</p>
    <div class="s-note"><b>What leaves this computer</b><ul>
      <li>To Claude (through Claude Code, on your Claude plan or an API key): ticket text, the files and pages the agent reads while testing, and its own notes.${claudeAtHtml()}</li>
      <li>To your Jira site: reads of tickets, and, after your approval or where you allow it, comments, bugs and status moves.</li>
      <li>To GitHub, or your team's own git server: reads of the pull request a ticket has, and, after your approval or where you allow it, a comment on it. Branches and new pull requests only where your team's Publishing rules let runs send them.</li>
      <li>Passwords, tokens and secret properties stay in this computer's keychain and reach a run as environment variables. The agent is told never to print them; if a command it runs prints one anyway, that output goes to Claude like any other, and Test Lab masks it in everything it keeps, shows and posts.</li></ul></div>`;
  if (step === 'claude') {
    const e = d.engine ?? { mode: 'claude-code', claude: {} }; const c = e.claude ?? {};
    const ccLine = !c.checked ? '<span class="dim">looking for Claude Code…</span>'
      : !c.installed ? '<span class="g fail">Claude Code is not installed on this computer.</span> <span class="dim">Install it from claude.com/code, sign in, then check again.</span>'
        : c.problem ? `<span class="g fail">${c.problem === 'start' ? 'Claude Code was found but did not start.' : 'Claude Code did not say whether it is signed in.'}</span> <span class="dim">Run <code>${c.problem === 'start' ? 'claude --version' : 'claude auth status'}</code> in a terminal, then check again.</span>`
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
  if (step === 'jira' && quickSetup()) return quickJiraHtml(b);
  if (step === 'jira') return `<h2>Jira</h2>
    <p>Test Lab signs in as you, with an API token you create at id.atlassian.com → Security → API tokens. It needs to read the project and to comment, file bugs and move tickets: after your approval, or where you allow it.</p>
    ${field('Site', text('jira.site', 'yourteam.atlassian.net'))}${field('E-mail', text('jira.email', 'you@company.com'))}
    ${field('API token', `${text('jira.token', b.jira.me ? 'saved · leave empty to keep it' : 'paste the token', 'password')}<button class="btn" data-s="jira-connect" ${b.jira.busy ? 'disabled' : ''}>${b.jira.busy ? 'connecting…' : 'connect'}</button>`)}
    ${b.jira.error ? `<div class="g fail s-msg">${esc(b.jira.error)}</div>` : ''}
    ${b.jira.me ? `<div class="g pass s-msg">Signed in as ${esc(b.jira.me.name)}.${b.jira.fromPipeline ? ' <span class="dim">Using the Jira token the QA pipeline already has on this computer; nothing was copied.</span>' : ''}</div>${field('Project to test', select('projectKey', b.jira.projects.map((p) => [p.key, `${p.key} · ${p.name}`]), { empty: b.jira.projects.length ? 'choose a project…' : 'no project to choose' }))}${noProjects(b) && !b.jira.error ? `<div class="g warn s-msg" id="s-noprojects" role="status">${esc(noProjects(b))}</div>` : ''}` : ''}`;
  if (step === 'workflow') {
    if (b.discError) return `<h2>Workflow</h2><div class="g fail s-msg">${esc(b.discError)}</div><div class="frow2"><button class="btn" data-s="discover">try again</button></div>`;
    if (!b.disc) return '<h2>Workflow</h2><p class="dim">Reading the project\'s statuses, issue types, people and recent tickets…</p>';
    const D = b.disc;
    const chip = (s) => `<button class="s-status ${esc(s.category)} ${b.wf.trigger.includes(s.name) ? 'on' : ''}" data-s="trigger" data-name="${esc(s.name)}" title="${esc(s.count)} of the last ${esc(D.sampled)} updated tickets">${esc(s.name)}${s.count ? ` <span class="faint">${esc(s.count)}</span>` : ''}</button>`;
    const names = D.statuses.map((s) => s.name); const gone = goneStatuses(b);
    return `<h2>Workflow <span class="faint">${esc(D.project)}</span></h2>
      <p>These are ${esc(D.project)}'s statuses, read from Jira and grouped by Jira's own category (the order inside a group is not the workflow order). The number is how many of the last ${esc(D.sampled)} updated tickets are in each. Click the status where tickets wait for a tester.</p>
      ${[['new', 'Not started'], ['indeterminate', 'In progress'], ['done', 'Done']].map(([cat, label]) => { const g = D.statuses.filter((x) => x.category === cat); return g.length ? `<div class="s-flow"><span class="s-cat">${label}</span>${g.map(chip).join('')}</div>` : ''; }).join('')}${gone.length ? `<div class="s-flow"><span class="s-cat">Not in Jira</span>${gone.map(goneChip).join('')}</div>` : ''}
      <div class="dim s-msg">${esc(b.wf.trigger.length ? `Test Lab picks up tickets in ${b.wf.trigger.map((s) => `"${s}"`).join(' or ')}.` : D.reasons.trigger)} ${b.wf.trigger.join() === D.proposal.trigger.join() && D.proposal.trigger.length ? `<span class="faint">${esc(D.reasons.trigger)}</span>` : ''}</div>
      <h3>Which tickets</h3>
      <div class="filters">${D.types.filter((t) => !t.subtask).map((t) => `<button class="${b.wf.types.includes(t.type) ? 'on' : ''}" data-s="type" data-name="${esc(t.type)}">${esc(t.type)}${t.inTrigger ? ` <span class="faint">${esc(t.inTrigger)}</span>` : ''}</button>`).join('')}</div>
      ${D.reasons.types ? `<div class="dim s-msg">${esc(D.reasons.types)} The numbers are tickets of each type waiting in that status.</div>` : ''}
      ${field('Whose tickets', select('wf.assignedTo', [['anyone', 'every ticket in that status'], ['me', 'only tickets assigned to me'], ...(D.testerField ? [[`field:${D.testerField.id}`, `only tickets where I am the ${D.testerField.name}`]] : [])]), esc(D.reasons.assignedTo ?? ''))}
      <h3>Pickup query</h3>
      <pre class="s-jql faint">${esc(b.customJql && b.wf.jql.trim() ? b.wf.jql : builtJql(b))}</pre>
      <p class="dim">Built from the choices above. Your own query and saved filters are edited in one place: ${b.id ? '<button type="button" class="link-btn" data-s="open-queries">Settings → Jira</button>' : 'Settings → Jira, once the project exists'}.</p>
      <h3>After the test</h3>
      ${field('When it passes, move to', select('wf.onPass', names, { empty: 'leave it where it is' }), esc(D.reasons.onPass))}
      ${field('When it fails, move to', select('wf.onFail', names, { empty: 'leave it where it is' }), esc(D.reasons.onFail))}
      ${permsStep(b)}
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
      ${field('Model', select('agent.model', RUN_MODELS))}
      ${field('Supervision', select('agent.autonomy', [['auto', 'auto: Claude Code approves safe commands and asks me about the rest'], ['supervised', 'ask me before every command and change outside the project'], ['autonomous', 'run commands in the project folder without asking']]), 'Auto is Claude Code\'s auto mode: reading files and routine commands (listing files, git log, running the tests) go ahead, and anything it is unsure of waits for you. Supervised asks before every command. In every mode, pushing, pull requests, issues and publishing are refused; Test Lab itself posts to Jira, after your approval or where you allow it.')}
      ${field('Spending limit per ticket', `${select('agent.budgetUsd', [[0, 'No limit'], [5, '$5'], [15, '$15'], [30, '$30'], [60, '$60']])}`, 'A run stops when its estimated cost reaches this; with no limit it runs until the work is done (on an API key, which is billed per token, it still stops at $100). On a Claude plan this is an estimate of usage, not a charge.')}
      ${field('Tell every run', `<input type="text" data-b="notes" value="${esc(b.notes)}" placeholder="e.g. Feature flags are toggled in the admin panel; staging resets nightly">`)}`;
  }
  if (step === 'practices') return practicesStep();
  if (step === 'pick') {
    const D = b.disc;
    return `<h2>Pick status & project folder</h2>
      ${b.discError ? `<div class="g fail s-msg">${esc(b.discError)}</div><div class="frow2"><button class="btn" data-s="discover">try again</button></div>` : !D ? '<p class="dim">Reading the project\'s statuses from Jira…</p>' : `
      ${field('Test tickets in <span class="faint">(one or more)</span>', `<div class="s-flow">${D.statuses.filter((s) => s.category !== 'done' || b.wf.trigger.includes(s.name)).map((s) => `<button class="s-status ${esc(s.category)} ${b.wf.trigger.includes(s.name) ? 'on' : ''}" data-s="trigger" data-name="${esc(s.name)}" aria-pressed="${b.wf.trigger.includes(s.name)}">${esc(s.name)}</button>`).join('')}${goneStatuses(b).map(goneChip).join('')}</div>`, `in ${esc(D.project)} · ${esc(b.wf.types.join(', ') || 'every type')}`)}`}
      ${((l) => (l ? `<div class="s-note" id="s-left" role="status">What was set for <b>${esc(l.from)}</b> is not used for <b>${esc(l.to)}</b>: its ${esc(andList(l.what))}. Check what is chosen for ${esc(l.to)}, here and on the last step. To have it back, choose ${esc(l.from)} again.</div>` : ''))(leftBehind(b))}
      ${b.unNever?.length ? `<div class="s-warn" id="s-unnever" role="status">${b.unNever.map((n) => `"${esc(n)}"`).join(' and ')} ${b.unNever.length === 1 ? 'was' : 'were'} on the never-touch list. Tickets are tested from there now, so Test Lab comments on and moves them. Click it again to undo.</div>` : ''}
      ${b.id ? `<p class="dim">Pickup query and saved filters: <button type="button" class="link-btn" data-s="open-queries">Settings → Jira</button></p>` : ''}
      ${field('Project folder', `${text('repo', '/path/to/repository')}<button class="btn" data-s="pick-repo">choose…</button>`, 'The repository with the application or its tests; the agent works there.')}
      ${folderHtml(b)}
      ${permsStep(b)}
      <details class="s-adv" data-keep="setup:${esc(b.id ?? 'new')}"${studio.kept['setup:' + (b.id ?? 'new')] ? ' open' : ''}><summary class="dim">advanced</summary>
        ${field('Pickup query', `<code class="dim">${esc(b.customJql && b.wf.jql.trim() ? b.wf.jql : builtJql(b))}</code>`, 'Edit it in Settings → Jira once the project exists.')}
        ${field('Check Jira every', select('wf.pollMinutes', withStored(POLL_EVERY, b.wf.pollMinutes, (n) => `${n} minutes`)))}
        ${field('Test environment name', `<input type="text" data-b="testEnv" value="${esc(b.testEnv ?? '')}" placeholder="${esc(b.environments.find((e) => e.name)?.name || 'test env')}">`, 'Names the Loop lanes ("Rework on …").')}
      </details>`;
  }
  const env = b.environments.filter((e) => e.name && e.url);
  return `<h2>Review</h2>
    ${quickSetup() && claudeNotReady() ? `<div class="g fail s-msg">${esc(claudeNotReady())}</div>${readyHtml()}` : ''}
    ${quickSetup() ? `<div class="s-note"><b>What leaves this computer</b><ul><li><b>To Claude:</b> ticket text, the files and pages the agent reads while testing, and its own notes.${claudeAtHtml()}</li><li><b>To Jira:</b> ${esc(leavesJira(b.perms, builtAs(b)))}.</li>${leavesCode(b.perms, permSends(builtAs(b)), (studio.data?.projects ?? []).find((x) => x.id === b.id))}<li><b>Stays here:</b> passwords, tokens and secret properties (in the keychain), run folders, and files you don't attach.</li></ul></div>` : ''}
    ${field('Project name', text('name', b.projectKey))}
    ${quickSetup() ? quickReviewHtml(b, env) : `<div class="s-note"><ul>
      <li>Watch <b>${esc(b.projectKey || '—')}</b> on ${esc(b.jira.site || '—')} every ${esc(b.wf.pollMinutes)} minutes for ${esc(b.wf.types.join(', ') || 'tickets')} in ${b.wf.trigger.map((s) => `<b>${esc(s)}</b>`).join(' or ') || (b.customJql ? 'your query' : '<span class="g fail">no status chosen</span>')}${b.wf.assignedTo === 'me' ? ' assigned to you' : ''}${b.customJql && b.wf.jql ? `, picked up with your own query: <code>${esc(b.wf.jql)}</code>` : ''}.</li>
      <li>Test each one in <b>${esc(b.repo || '—')}</b>${env.length ? ` against ${env.map((e) => esc(e.name)).join(', ')}` : ''}, one at a time, ${b.agent.autonomy === 'autonomous' ? 'without asking before commands' : b.agent.autonomy === 'auto' ? 'in auto mode (asking only about commands it is unsure of)' : 'asking before every command'}, ${Number(b.agent.budgetUsd) > 0 ? `up to $${esc(b.agent.budgetUsd)} a ticket` : `with no spending limit${studio.data?.engine?.mode === 'api-key' ? ' (on an API key a run still stops at $100)' : ''}`}.</li>
      ${b.properties.filter((x) => x.name).length ? `<li>Give every run ${b.properties.filter((x) => x.name).length} integration propert${b.properties.filter((x) => x.name).length === 1 ? 'y' : 'ies'}: ${b.properties.filter((x) => x.name).map((x) => `<code>${esc(x.name)}</code>${x.secret ? ' (secret)' : ''}`).join(', ')}.</li>` : ''}
      ${permsSummary(b)}
      ${allBuilderStages(b).map((st) => `<li><b>${esc(st.name || 'unnamed stage')}</b> <span class="faint">${esc(PURPOSE_LABEL[st.purpose] ?? '')}</span>: ${st.here ? '' : '<span class="dim">runs on a teammate\'s computer, not here.</span> '}picks up ${(st.id === 'main' ? b.customJql && b.wf.jql.trim() : st.jql) || !st.statuses.length ? 'with your own query' : st.statuses.map((x) => `<b>${esc(x)}</b>`).join(' or ')}; may send ${writesOf(b, st)}.</li>`).join('')}
      ${b.practices.moves.never.length ? `<li>Never pick up, comment on or move tickets in ${b.practices.moves.never.map((x) => `<b>${esc(x)}</b>`).join(', ')}${b.practices.moves.skipLabel ? `, or with the label <b>${esc(b.practices.moves.skipLabel)}</b>` : ''}.</li>` : ''}
      <li>Test data: ${esc({ existing: 'use what exists, create and delete nothing', 'create-cleanup': 'create what a test needs and clean it up', 'create-keep': 'create what a test needs and leave it', seed: `seed it with ${b.practices.testData.seed || 'the seed command'}` }[b.practices.testData.mode])}.</li></ul></div>`}
    ${reviewWarnings(b).map((w) => `<div class="s-warn">${esc(w)}</div>`).join('')}
    ${b.problems ? `<div class="g fail s-msg s-problems" role="alert">${b.problems.map(esc).join('<br>')}</div>` : ''}
    ${coordinatorSetup()}
    <p class="dim">Auto pick-up starts switched off. Run a single ticket first; then switch it on in the header when you want every matching ticket tested by itself. Every run is a Claude Code session of its own and uses your Claude plan or API key.</p>`;
}
// The QA coordinator runs in the folder that holds the projects; Claude Code must trust it. Asked only when it does not.
// On Projects (home), above everything: what the coordinator needs from the owner, with the button that does it
function coordAskHtml() {
  const pr = typeof coordProblem === 'function' ? coordProblem() : null;
  const book = typeof chat !== 'undefined' && !pr && !studio.builder ? chat.health?.handbook : null;
  if (book) return `<div class="s-note" id="coord-ask-handbook" role="status">${esc(book)}</div>`;
  if (!pr || (studio.builder && BUILD_STEPS[studio.builder.step] === 'review' && pr.kind === 'trust') || (!studio.builder && coordWaitsToo())) return '';
  return pr.kind === 'trust'
    ? `<div class="s-note need coord-ask" id="coord-ask" role="status"><div class="ca-text"><b>The coordinator needs your OK.</b> Claude Code asks before it works in a folder: let it work in <code>${esc(pr.folder ?? '')}</code>, the folder it runs in. ${esc(pr.next ?? '')}</div><span class="frow2">${typeof canAllow === 'function' && canAllow(chat.health) ? '<button class="btn primary" data-chat="allow-ask">let it use the folder…</button>' : ''}<button class="btn" data-chat="retry" ${chat.acting ? 'disabled' : ''}>${chat.acting === 'start' ? 'starting…' : 'try again'}</button></span></div>`
    : `<div class="s-note need coord-ask" id="coord-ask" role="status"><div class="ca-text"><b>The coordinator could not start.</b> ${esc(pr.why ?? '')} <span class="dim">${esc(pr.next ?? '')}</span></div><span class="frow2"><button class="btn" data-chat="retry" ${chat.acting ? 'disabled' : ''}>${chat.acting === 'start' ? 'starting…' : 'try again'}</button><button class="btn" data-act="console">${hasJob() ? 'open its panel' : 'see it in Settings'}</button></span></div>`;
}
// health changed: the status line and the Projects ask follow, without redrawing Projects when nothing changed
function onCoordHealth() { if (typeof renderStatus === 'function') renderStatus(); if (studio.open && (coordAskHtml() !== (studio.coordAsk ?? '') || (!!document.querySelector('#studio #runs-ask') && runsAskHtml() !== studio.runsAsk) || (!ticket() && !studio.builder && studio.view === 'tickets' && JSON.stringify(projectAsks()) !== studio.asksDrawn))) renderStudio(); }
function coordinatorSetup() {
  const h = typeof chat !== 'undefined' ? chat.health : null;
  if (!h?.workspace || h.workspaceTrusted || h.keepRunning === false) return '';
  if (h.problem && h.problem.kind === 'trust' && !h.problem.allow) return '';
  return `<div class="s-note" id="coord-setup"><b>The coordinator.</b> Test Lab keeps a Claude Code session you can ask how the testing is going, in its panel. It works in <code>${esc(h.workspace)}</code>, which Claude Code has not been told you trust yet.<div class="frow2"><button class="btn" data-chat="allow-ask">let the coordinator use the folder…</button></div></div>`;
}

// The setup asks what Test Lab may do on its own: nothing, unless a switch is turned on here
const builtAs = (b) => ({ workflow: b.wf, stages: b.stages, practices: b.practices });
const githubSaved = (b) => b.githubSet || !!studio.data?.githubSet; // one for all projects
function permsStep(b) {
  const sends = permSends(builtAs(b));
  return `<section id="s-perms" aria-labelledby="s-perms-h"><h3 id="s-perms-h">May Test Lab do these on its own?</h3>
      <p class="dim">Off, each waits until you approve the exact text. Turn on what you want done without asking; you can change it any time in Settings → Permissions.</p>
      ${permRows(b.perms, sends, 'perm', b.practices, 'data-perm-as-tickets')}${sends.pr && quickSetup() ? `<div id="setup-github">${field('GitHub token', `<input type="password" data-b="githubToken" aria-label="GitHub token" value="${esc(b.githubToken)}" placeholder="${githubSaved(b) ? 'saved · leave empty to keep it' : 'paste the token'}" autocomplete="off">`, `${githubSaved(b) ? '' : 'Without one no comment reaches a pull request. '}${GITHUB_HINT}`)}</div>` : ''}${routineRow(b.perms, 'perm')}${b.permNote ? `<div class="g fail" style="width:auto" role="alert">${esc(b.permNote)}</div>` : ''}</section>`;
}
function permsSummary(b) {
  const { alone, after, ask } = permPlan(b.perms, builtAs(b));
  return `<li data-perms="alone"><b>Without asking you:</b> ${alone.length ? `${esc(andList(alone))}. A draft or bug the checks flag still waits for you` : 'nothing'}.</li>${after.length ? `<li data-perms="after"><b>By itself, once you approved the comment:</b> ${esc(andList(after))}.</li>` : ''}${ask.length ? `<li data-perms="ask"><b>Only after you approve:</b> ${esc(andList(ask))}.</li>` : ''}<li data-perms="routine"><b>A run's routine questions:</b> ${b.perms.routine ? 'three fixed ones are answered with their safe option; every other question waits for you' : 'wait for you'}.</li>`;
}

// What on the Review step deserves a second look: settings that send without approval, close tickets,
// or can never pick anything up. Each is a sentence the person can act on; none blocks saving.
function reviewWarnings(b) {
  const out = []; const cat = new Map((b.disc?.statuses ?? []).map((s) => [s.name, s.category]));
  const stages = allBuilderStages(b);
  const { alone, after, held } = permPlan(b.perms, builtAs(b));
  if (alone.length || after.length) out.push(`Test Lab will ${[...(alone.length ? [`${andList(alone)} without your approval, as soon as a run ends`] : []), ...(after.length ? [`${andList(after)} by itself once you approved the comment`] : [])].join(', and ')}.${held ? ' When a run found bugs, the rest waits until you decided about them.' : ''} Turn it off ${quickSetup() ? 'on step 2' : 'on the Workflow step'} (or later in Settings → Permissions) unless that is what you want.`);
  if (b.perms.defects && inComment(b.practices) && !b.practices.defects.issueType) out.push('"Create bug tickets" is on, but no issue type for bugs is chosen, so no bug the coordinator proposes can become a ticket. Choose one under "Your team\'s rules".');
  for (const st of stages) for (const to of [st.onPass, st.onFail]) if (to && st.posts?.move !== false && cat.get(to) === 'done' && !/\btested\b|verified|accepted/i.test(to)) out.push(`"${st.name || 'A stage'}" moves tickets to "${to}", which Jira counts as finished: Test Lab would close tickets by itself.`);
  for (const st of stages) if (!(quickSetup() && st.id === 'main')) for (const to of new Set([st.onPass, st.onFail])) if (to && st.posts?.move !== false && pickedIn(st).includes(to)) out.push(`Stage "${st.name || 'unnamed'}": ${backInQueue(to, to === st.onFail)}`); // the main stage says it beside the choice
  out.push(...circlesOf(stages));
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
  return [{ id: 'main', name: b.wf.name || 'Test', purpose: 'test', statuses: b.wf.trigger, jql: b.customJql ? b.wf.jql : '', onPass: b.wf.onPass, onFail: b.wf.onFail, posts: b.wf.posts, here: true }, ...b.stages.map((x) => ({ ...x, here: x.here !== false && x.here !== 'false' }))];
}
// In words: every write one stage may make, as the person will read it before approving.
function writesOf(b, st) {
  const pr = b.practices; const out = [];
  if (st.posts.comment) out.push('a comment');
  if (st.posts.defects) out.push(pr.defects.mode === 'subtask' ? `each bug as a <b>${esc(pr.defects.issueType || '?')}</b> sub-task` : pr.defects.mode === 'issue' ? `each bug as a linked <b>${esc(pr.defects.issueType || '?')}</b>` : 'bugs inside the comment');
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
  // one that is not there any more stays the choice until another is made: "any" would be every environment, the live one too
  const envOf = (path) => { const now = getPath(b, path); const gone = now && !envNames.includes(now); return envNames.length || gone ? field('Environment', select(path, [...(gone ? [[now, `${now} (not there any more: no run starts)`]] : []), ...envNames], { empty: 'any of the project\'s environments' })) : ''; };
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
      ${envOf(`stages.${i}.environment`)}
      ${field('What the agent should do here', `<input type="text" data-b="stages.${i}.instructions" value="${esc(st.instructions)}" placeholder="e.g. re-test each Rework sub-task on staging and close the loop on it">`)}</div>`;
  return `<h2>How you work</h2>
    <p>Every team tests a little differently: when testing starts, how a bug is reported, which tickets are off limits, where test data comes from. Test Lab proposes answers from what it read in Jira and the repository; correct what is wrong. A run is told all of this, and Test Lab itself enforces what it posts and moves.</p>

    <h3>Stages</h3>
    <p class="dim">A stage is one point in your workflow where testing happens. Most teams have one; some also test before the merge, confirm fixes on a shared environment, or sign the ticket off. Test Lab checks each stage's statuses; a ticket that moves on to the next stage carries what the earlier ones found.</p>
    <div class="s-stage"><div class="s-row"><input type="text" data-b="wf.name" value="${esc(b.wf.name ?? 'Test')}" style="width:220px"><span class="dim">${esc(PURPOSE_LABEL.test)} · picks up ${b.wf.trigger.map((x) => `"${esc(x)}"`).join(' or ') || 'your query'} (set on the Workflow step)</span></div>
      <div class="s-row">May send: ${Object.entries(POSTS_LABEL).map(([k, l]) => chk(`wf.posts.${k}`, l)).join('')}</div>
      ${envOf('wf.environment')}</div>
    ${b.stages.map(stageCard).join('')}
    ${sugg.map((x) => `<div class="s-msg dim">Suggested: <b>${esc(x.name)}</b>. ${esc(x.reason)} <button class="btn" data-s="add-stage" data-tpl="${esc(JSON.stringify(x))}">+ add it</button></div>`).join('')}
    <div class="frow2"><button class="btn" data-s="add-stage" data-tpl="">+ add a stage</button></div>

    <h3>Bugs</h3>
    <p class="dim">${esc(D?.practices?.defects?.reason ?? 'How does your team report a bug it finds while testing?')}</p>
    ${radio('practices.defects.mode', 'comment', 'In the ticket comment', 'The comment lists what is wrong; nothing else is created.')}
    ${radio('practices.defects.mode', 'subtask', 'As a sub-task of the ticket', 'One sub-task per bug, under the ticket being tested.')}
    ${radio('practices.defects.mode', 'issue', 'As its own issue, linked to the ticket', 'One issue per bug, linked back to the ticket.')}
    ${pr.defects.mode !== 'comment' ? `${field('Issue type', select('practices.defects.issueType', (D?.types ?? []).filter((t) => (pr.defects.mode === 'subtask') === t.subtask).map((t) => t.type), { empty: 'choose…' }))}
      ${pr.defects.mode === 'issue' ? field('Link type', select('practices.defects.linkType', D?.practices?.linkTypes?.length ? D.practices.linkTypes : ['Relates'])) : ''}
      ${field('Labels', `<input type="text" data-b="labelsText" value="${esc(b.labelsText)}" placeholder="e.g. qa-found, regression">`, 'Comma separated; added to every bug Test Lab files.')}
      ${field('Format', `<textarea data-b="practices.defects.template" rows="4" placeholder="Steps to reproduce:\nExpected:\nActual:\nEnvironment:">${esc(pr.defects.template)}</textarea>`, 'How a bug is written in your team. The agent follows it.')}` : ''}
    ${chk('practices.defects.attach', 'attach evidence (screenshots, videos, reports) to the ticket that was tested; a bug that names a file says where it is')}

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
    ${field('At most', `<input type="number" min="0" max="2000" data-b="practices.comments.maxWords" value="${esc(pr.comments.maxWords || '')}" placeholder="no limit" style="width:110px"> words`, 'A longer draft is flagged before you approve it, and never posted without you.')}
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
  const last = b.step === BUILD_STEPS.length - 1; const lost = studio.data?.lost; const seen = () => { try { return localStorage.getItem('lostList'); } catch { return null; } };
  return `<div class="s-build" data-where="setup:${BUILD_STEPS[b.step]}${quickSetup() && BUILD_STEPS[b.step] === 'jira' && toConnect(b) ? ':connect' : ''}"><h2 class="s-setupof">Setup of ${esc(setupOf(b.id))}</h2>${lost && !studio.data.projects.length && seen() !== lost.name ? `<div class="s-note" id="lost-list" role="status">The list of projects could not be read. The damaged file is kept in Test Lab's data folder: <code title="${esc(`${lost.folder}${/^[A-Z]:/.test(lost.folder) ? '\\' : '/'}${lost.name}`)}">${esc(lost.name)}</code> <button type="button" class="link-btn" data-s="lost-seen">dismiss</button></div>` : ''}<div class="s-steps">${BUILD_STEPS.map((s, i) => `<span class="${i === b.step ? 'on' : i < b.step ? 'done' : ''}">${i < b.step ? '✓' : i + 1} ${quickSetup() && s === 'jira' ? 'Connect Jira' : STEP_TITLES[s]}</span>`).join('')}</div>
    <div class="s-step">${builderStep()}</div>
    ${studio.note ? `<div class="g fail s-msg s-navnote" role="alert">${esc(studio.note)}</div>` : ''}
    <div class="s-nav">${studio.data?.projects.length ? '<button class="btn" data-s="builder-cancel">cancel</button>' : ''}<span class="grow"></span>${b.step > 0 ? '<button class="btn" data-s="back">← back</button>' : ''}<button class="btn primary" data-s="${last ? 'create' : 'next'}" ${isBusy('create') || (b.jira.busy && quickSetup()) ? 'disabled' : ''}>${last ? (b.id ? 'save project' : 'create project') : quickSetup() && BUILD_STEPS[b.step] === 'jira' && toConnect(b) ? (b.jira.busy ? 'connecting…' : 'connect →') : 'continue →'}</button></div></div>`;
}

async function enterStep() {
  const b = studio.builder; if (!b) return; const step = BUILD_STEPS[b.step];
  if (b.projectKey && followProject(b)) renderStudio();
  if ((step === 'workflow' || step === 'pick') && (!b.disc || b.discOf !== askedAt(b))) await discover();
  if (step === 'pick' && b.repo && !b.repoInfo) await inspectRepo(b);
  if (step === 'project' && !b.prereqs) { const r = await S().prereqs(); if (studio.builder !== b) return; b.prereqs = r; renderStudio(); }
  if (step === 'project' && b.repo && !b.repoInfo) await inspectRepo(b);
}
async function discover() {
  const b = studio.builder; if (!b) return; followProject(b); b.disc = null; b.discError = null; renderStudio();
  const ask = b.discAsked = {}; const of = askedAt(b); const r = await S().jiraDiscover({ site: b.jira.site, email: b.jira.email, projectKey: b.projectKey });
  if (studio.builder !== b || b.discAsked !== ask || askedAt(b) !== of) return; // closed, or another project was chosen or asked for since: this answer is not about it
  if (!r.ok) { b.discError = r.error; refusedOver(b); renderStudio(); return; }
  b.disc = r; b.discOf = of; const propose = b.propose; b.propose = null; // proposed once for a project: what is chosen after that stays
  if (propose?.wf) Object.assign(b.wf, { trigger: [...r.proposal.trigger], types: [...r.proposal.types], onPass: r.proposal.onPass ?? '', onFail: r.proposal.onFail ?? '', assignedTo: r.proposal.assignedTo ?? 'anyone' });
  if (propose?.practices && r.practices) {
    const pd = r.practices.defects; Object.assign(b.practices.defects, { mode: pd.mode, issueType: pd.issueType, linkType: pd.linkType }); if (pd.mode === 'comment') b.practices.defects.issueType = typeBeside(r.types, pd.issueType);
    b.practices.moves.never = [...r.practices.never];
  }
  const known = new Map(b.team.map((t) => [t.accountId, t.role]));
  b.team = r.team.map((u) => ({ accountId: u.accountId, name: u.name, role: known.get(u.accountId) ?? u.role }));
  refusedOver(b); renderStudio();
}
// Work on the builder that asked: the person may have closed or replaced it while the answer was on its way.
// One look at a time for one folder: leaving the box and "continue" ask for the same
function inspectRepo(b = studio.builder) {
  if (!b) return Promise.resolve(); if (b.look?.of === b.repo) return b.look.p;
  const look = b.look = { of: b.repo }; return (look.p = lookInFolder(b).finally(() => { if (b.look === look) b.look = null; }));
}
async function lookInFolder(b) {
  const asked = b.repo; b.repoInfo = null; if (asked.trim()) renderStudio(); // says it is looking: a folder on a slow disk takes a while
  const info = await S().repoDiscover(asked);
  if (studio.builder !== b || b.repo !== asked) return; // closed, or another folder was typed meanwhile: that one's own answer is on its way
  b.repoInfo = info;
  const R = b.repoInfo; if (R.ok) b.repo = R.dir; // "~/shop" typed is kept as the folder it means
  // what an earlier folder gave goes with that folder; what a person typed or changed stays
  const was = b.found; b.found = null;
  if (was) {
    b.environments = b.environments.filter((e) => !was.env.some((f) => f.of === e && f.name === e.name && f.url === e.url));
    b.accounts = b.accounts.filter((a) => !was.acc.some((f) => f.of === a && f.label === a.label && f.env === a.env && !a.username && !a.password));
    if (was.seed && b.practices.testData.seed === was.seed) b.practices.testData.seed = '';
    if (was.source && b.practices.credentials.source === 'repo-env') b.practices.credentials.source = 'keychain';
  }
  if (R.ok) {
    const none = { env: !b.environments.length, acc: !b.accounts.length, seed: b.practices.testData.seed, source: b.practices.credentials.source };
    if (!b.environments.length) { const used = new Map(); b.environments = folderUrls(R).filter((x) => !x.live).map(({ url, name: called, envFile }, i) => { let name = called ? called : /stag/i.test(url) ? 'staging' : /local|127\.0/i.test(url) ? 'local' : `environment ${i + 1}`; const n = (used.get(name) ?? 0) + 1; used.set(name, n); if (n > 1) { let port = ''; try { port = new URL(url).port; } catch { /* odd url */ } name = port ? `${name} :${port}` : `${name} ${n}`; } return { name, url, ...(envFile ? { envFile } : {}) }; }); }
    if (!b.practicesSeen) {
      if (!b.practices.testData.seed && R.seedScripts?.length) b.practices.testData.seed = R.seedScripts[0];
      if (R.envEnvironments?.some((x) => !x.tracked)) b.practices.credentials.source = 'repo-env';
    }
    if (!b.accounts.length) { const users = R.accountVars.filter((n) => /(USER|USERNAME|EMAIL|LOGIN)(_|$)/.test(n)); b.accounts = users.slice(0, 6).map((n) => ({ label: n.replace(/_(USER|USERNAME|EMAIL|LOGIN).*$/, '').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()), username: '', password: '', env: n.replace(/_(USER|USERNAME|EMAIL|LOGIN).*$/, '') })); }
    b.found = { env: none.env ? b.environments.map((e) => ({ of: e, name: e.name, url: e.url })) : [], acc: none.acc ? b.accounts.map((a) => ({ of: a, label: a.label, env: a.env })) : [], seed: none.seed ? '' : b.practices.testData.seed, source: none.source !== b.practices.credentials.source };
  }
  refusedOver(b); renderStudio();
}
const noProjects = (b) => (b.jira.me && b.jira.projects?.length === 0 ? `Jira shows ${b.jira.me.name} no project. Ask your Jira administrator for access to one, then connect again.` : '');
const noStatuses = (b) => (b.disc && !b.disc.statuses.length ? `Jira shows no statuses for ${b.projectKey}. Ask your Jira administrator whether you may see its workflow, or choose another project.` : '');
const toConnect = (b) => !b.jira.me || b.jira.projects?.length === 0; // (nothing to go on with yet: the button asks Jira again)
// What "continue" was refused for goes once it is no longer so: Jira answered, or the folder was read
const refusedOver = (b) => { if (studio.note && studio.note === b.refused && canLeave() !== b.refused) studio.note = b.refused = null; };
function canLeave() {
  const b = studio.builder; const step = BUILD_STEPS[b.step]; const d = studio.data ?? {};
  if (step === 'claude' && !d.demo && !d.canRun) return d.engine?.unsure ? 'Choose what runs use: Claude Code on this computer, or an API key.' : d.engine?.mode === 'api-key' ? 'Check and save a Claude API key, or choose Claude Code.' : 'Claude Code needs to be installed and signed in (see above), or choose an API key.';
  if (step === 'jira' && (!b.jira.me || !b.projectKey)) return b.jira.me ? noProjects(b) || 'Choose the project to test.' : 'Connect to Jira to continue.';
  if (['workflow', 'pick'].includes(step) && noStatuses(b) && !b.wf.trigger.length && !(b.customJql && b.wf.jql.trim())) return noStatuses(b);
  if (['workflow', 'pick'].includes(step) && !b.disc && !b.discError && !b.wf.trigger.length && !(b.customJql && b.wf.jql.trim())) return 'The statuses are still being read from Jira. Continue once they are here.';
  if (step === 'workflow' && !b.wf.trigger.length && !(b.customJql && b.wf.jql.trim())) return 'Click the status where tickets wait for a tester, or write your own pickup query.';
  if (step === 'workflow') { const st = allBuilderStages(b)[0]; for (const to of [st.onPass, st.onFail]) if (to && b.practices.moves.never.includes(to)) return `"${st.name || 'A stage'}" would move a ${to === st.onPass ? 'passed' : 'failed'} ticket to "${to}", which is on the never-touch list (Test Lab never moves tickets into it). Choose the status a ${to === st.onPass ? 'tested' : 'failed'} ticket goes to before it is closed, or "leave it where it is". Take "${to}" off the never-touch list (How you work) only if Test Lab should close tickets.`; }
  if (step === 'project' && !b.repo) return 'Choose the project folder.';
  if (['project', 'pick'].includes(step) && b.repoInfo?.home && b.repo !== studio.data?.projects.find((p) => p.id === b.id)?.repo) return homeSaid(b.repoInfo, b.repo); // (a project that has it already can still be edited)
  if (step === 'pick' && !b.wf.trigger.length && !(b.customJql && b.wf.jql.trim())) return 'Click the status where tickets wait for a tester.';
  if (step === 'pick' && !b.repo.trim()) return 'Choose the project folder.';
  if (step === 'pick' && b.repoInfo?.ok !== true) return `${b.repoInfo?.error ?? 'That folder could not be read'}. Choose the folder with your application or its tests.`;
  if (step === 'practices') {
    if (b.practices.defects.mode !== 'comment' && !b.practices.defects.issueType) return 'Choose the issue type bugs are filed as.';
    const bad = b.stages.find((x) => !x.name.trim() || !x.statuses.length); if (bad) return `Give every stage a name and the status it picks tickets up in${bad.name ? ` ("${bad.name}")` : ''}.`;
    const pm = b.practices.preMerge; const url = String(pm.previewUrl ?? '').trim();
    if (pm.where === 'preview' && !url) return 'Give the preview address under Before merge, such as https://pr-{number}.preview.example.com.';
    if (pm.where === 'preview' && !/^https?:\/\/\S+$/.test(url)) return 'The preview address must be one web address starting with http:// or https://, with no spaces. Put notes about other environments in "Tell every run" on the Application step.';
    for (const st of allBuilderStages(b)) for (const to of [st.onPass, st.onFail]) if (to && b.practices.moves.never.includes(to)) return `"${st.name || 'A stage'}" would move a ${to === st.onPass ? 'passed' : 'failed'} ticket to "${to}", which is on the never-touch list (Test Lab never moves tickets into it). Choose the status a ${to === st.onPass ? 'tested' : 'failed'} ticket goes to before it is closed, or "leave it where it is". Take "${to}" off the never-touch list (How you work) only if Test Lab should close tickets.`;
  }
  return null;
}
// Runs need Claude: Claude Code found and signed in, or a checked API key (the demo engine always runs)
function claudeNotReady() {
  const d = studio.data ?? {}; if (d.canRun) return null; if (d.engine?.unsure) return d.engine.unsure; if (d.demo) return null;
  return d.engine?.mode === 'api-key' ? 'Claude is not ready: check and save an API key in Settings → App before finishing.' : 'Claude is not ready: Claude Code needs to be installed and signed in on this computer before finishing (see Settings → App).';
}
async function createProject() {
  const b = studio.builder;
  if (quickSetup() && claudeNotReady()) { studio.note = claudeNotReady(); renderStudio(); return $('#studio .s-step .g.fail.s-msg')?.scrollIntoView({ block: 'nearest' }); }
  { const pr = b.practices; const why = !quickSetup() ? null : pr.defects.mode !== 'comment' && !pr.defects.issueType ? 'Choose the issue type for bugs, or report them in the ticket comment.' : pr.testData.mode === 'seed' && !pr.testData.seed.trim() ? 'Give the seed command, or choose another way to get test data.' : null; if (why) { studio.note = why; renderStudio(); return showRefused(); } }
  const made = begin('create'); renderStudio();
  { const why = await syncBuilder(b); if (why) { made(); studio.note = why; renderStudio(); return showRefused(); } }
  const envs = new Set([...b.accounts, ...(b.start?.accounts ?? [])].map((a) => a.env).filter(Boolean)); const freeEnv = (i) => { while (envs.has(`ACCOUNT_${i}`)) i += 1; envs.add(`ACCOUNT_${i}`); return `ACCOUNT_${i}`; }; // (never the one of another account, also not of one taken away here: it names the password, which would then be kept for the new one)
  const passwords = {}; const accounts = b.accounts.filter((a) => a.label && a.username).map((a, i) => { const env = (a.env || freeEnv(i + 1)).toUpperCase().replace(/[^A-Z0-9_]/g, '_'); if (a.password) passwords[env] = a.password; return { label: a.label, username: a.username, env }; });
  const secrets = {}; const properties = b.properties.filter((x) => x.name.trim()).map((x) => { const name = x.name.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_'); if (x.secret && x.value) secrets[name] = x.value; return { name, description: x.description, secret: x.secret, value: x.secret ? '' : x.value }; });
  const practices = copy(b.practices);
  practices.defects.labels = b.labelsText.split(',').map((x) => x.trim()).filter(Boolean);
  practices.preMerge.codeRepos = b.codeReposText.split('\n').map((x) => x.trim()).filter(Boolean);
  const stages = b.stages.map((x) => ({ ...x, here: x.here !== false && x.here !== 'false' }));
  const r = await S().saveProject({ more: setupsAside.size > 0, permissions: Object.keys(b.permsTouched).length ? b.permsTouched : null, secrets, githubToken: b.githubToken, project: { stages, practices, properties, id: b.id, name: b.name || b.projectKey, repo: b.repo, ...(b.testEnv != null ? { testEnv: b.testEnv } : {}), jira: { site: b.jira.site, email: b.jira.email, projectKey: b.projectKey }, workflow: { ...b.wf, jql: b.customJql ? b.wf.jql : '' }, filters: b.filters, environments: b.environments, accounts, team: b.team, agent: b.agent, notes: b.notes }, passwords });
  made();
  if (!r.ok) { b.problems = r.problems ?? [r.error]; renderStudio(); $('#studio .s-problems')?.scrollIntoView({ block: 'center' }); return; } // Review is longer than the window: the reason comes into view
  studio.builder = null; for (const [k, x] of setupsAside) if (x === b) setupsAside.delete(k); showProject(r.project.id); if (r.warnings?.length) studio.note = r.warnings.join(' ');
  const looked = begin('poll'); await loadStudio(); renderStudio(); // the list says it is looking until Jira has answered
  try { await S().poll(studio.pid); } finally { looked(); } await loadStatus(); renderStudio();
  if (document.activeElement === document.body || (document.activeElement?.id === 's-find' && !studio.q)) landFocus(); // the tickets are there now
}

/* ---------- project board ---------- */
// A run that waits for the person: what it waits for, in the session's own words, and the way to its terminal. The
// answer is given there, as the person, never from a button here.
function waitingHtml(t, active) {
  const text = active?.key === t.key && active.waiting ? active.waiting : t.waiting?.text ?? 'It needs your answer.';
  if (t.waiting?.unstopped) return `<div class="s-req" id="t-unstopped"><b>The run could not be stopped</b><div class="tx">${esc(text)}</div><div class="frow2"><button class="btn primary" data-s="open-session" data-key="${esc(t.key)}">Open its session</button>${goOnBtn(studio.pid, t.waiting.runId)}${closedBtn(`run:${studio.pid}:${t.waiting.runId}`, 'btn')}</div></div>`;
  return `<div class="s-req"><b>The run needs you</b><div class="tx">${esc(text)}</div><div class="frow2"><button class="btn primary" data-s="open-session" data-key="${esc(t.key)}">Open its session</button><span class="dim">You answer in the session's own terminal, as you would in Claude Code.</span></div></div>`;
}
// a reopened session's verdict that did not become a draft, until the ticket is run again
const unusedLine = (t) => { const x = [...(t.runs ?? [])].reverse().find((r) => r.unused)?.unused; return x && !(t.runs ?? []).some((r) => r.startedAt > x.at) ? `<div class="s-msg g warn" id="t-unused">A reopened session of ${esc(t.key)} wrote a new verdict (${esc(x.verdict)}) that was not made a draft. ${esc(x.why)} What it wrote is under Sessions.</div>` : ''; };
// a reopened session that Test Lab stopped at a limit: said on the ticket too, until it is reopened or the ticket is run again
const talkStopLine = (t) => { const x = [...(t.runs ?? [])].reverse().find((r) => r.talkStop?.limit)?.talkStop; return x && !(t.runs ?? []).some((r) => r.startedAt > x.at) ? `<div class="s-msg g warn" id="t-talk-stop">You had reopened a session of ${esc(t.key)} to talk to it. ${esc(x.why)} You can continue it under Sessions.</div>` : ''; };
// the ticket's latest run that is a session of its own (runs from before sessions have none)
const sessionRun = (t) => [...(t?.runs ?? [])].reverse().find((r) => r.job && r.sessionId) ?? null;
const EV = { you: ['you', 'you'], say: ['say', 'agent'], note: ['peer', 'hand-back'], task: ['task', 'expert'], tool: ['tool', 'ran'], status: ['task', 'status'], turn: ['task', 'turn'], error: ['bad', 'error'] };
// The run as plain steps (renderer/activity.js); "show details" switches to the raw lines
// the run as plain steps; with details on, each step keeps its label and shows its own lines under it
function stepsHtml2(t, active, details) {
  const all = studio.events ?? []; const last = t.comesBack ? all.findLastIndex((e) => e.kind !== 'error') + 1 : all.length; // (what was said when it was taken for ended is not so)
  const steps = plainSteps(all.slice(0, last), { state: active ? 'running' : t.comesBack ? 'queued' : t.state, bugs: bugsFound(t, ddOf(t), studio.eventsRun) });
  if (!steps.length) return '<div class="s-timeline dim">No run yet.</div>';
  const g = { done: ['pass', '✓'], now: ['run', '●'], failed: ['fail', '✗'] };
  // a vertical timeline, one row per stage of the run (however often the run went back to it), in the order the stages
  // began; a row opens to its phases in order; "show details" puts the run's own lines under each row
  return `<ol class="s-timeline">${stageBlocks(steps).map((b) => {
    const id = `act:${t.key}:${b.stage}`; const raw = details ? b.raw.map(eventHtml).join('') : '';
    const head = `<span class="g ${g[b.state][0]}" aria-hidden="true">${g[b.state][1]}</span><span class="grow sl">${esc(b.label)}</span><span class="faint">${b.at ? esc(ago(b.at)) : ''}</span>`;
    const sub = b.steps.length > 1 ? `<ol class="s-phases">${b.steps.map((x) => `<li><span class="grow">${esc(x.why ?? x.label)}${x.count > 1 ? ` <span class="x">×${esc(x.count)}</span>` : ''}</span><span class="faint">${x.at ? esc(ago(x.at)) : ''}</span></li>`).join('')}</ol>` : '';
    return `<li class="step ${b.state}">${sub ? `<details class="s-stage" data-keep="${esc(id)}"${studio.kept[id] ? ' open' : ''}><summary>${head}</summary>${sub}</details>` : `<div class="s-stage">${head}</div>`}${raw ? `<div class="step-raw">${raw}</div>` : ''}</li>`;
  }).join('')}</ol>`;
}
function eventHtml(e) {
  if (e.kind === 'tool-result' || e.kind === 'request-closed' || e.kind === 'question' || e.kind === 'permission') return '';
  if (e.kind === 'status' && e.live) return '';
  if (e.kind === 'tool' && !studio.showTools && e.tool !== 'mcp__achilles__delegate_qa') return '';
  if (e.kind === 'task' && e.state === 'progress' && !studio.showTools) return '';
  if (e.kind === 'you' && e.system && !studio.showTools) return `<div class="ev you"><span class="who">test lab</span><span class="faint">${esc(ago(e.at))}</span><div class="tx dim">Started the run with the ticket, environments and accounts. <span class="faint">(show commands to read the full brief)</span></div></div>`;
  const [cls, who] = EV[e.kind] ?? ['task', e.kind];
  const name = e.kind === 'task' ? `${e.agent ?? 'expert'} ${e.state}` : e.kind === 'tool' ? (e.tool === 'mcp__achilles__delegate_qa' ? 'delegated' : e.tool.replace(/^mcp__.*__/, '')) : e.agent ? e.agent : ownAsk(e) ? 'test lab' : who;
  const body = e.kind === 'say' ? safeHtml(e.text) : `<div class="tx">${esc(e.kind === 'turn' ? `${e.ok ? 'finished a turn' : `stopped: ${e.subtype}`}${e.cost ? ` · $${Number(e.cost).toFixed(2)} so far` : ''}` : e.text ?? '')}</div>`;
  return `<div class="ev ${cls}"><span class="who">${esc(name)}</span><span class="faint">${esc(ago(e.at))}</span>${body}</div>`;
}
// Run controls: icons (but for the first run), chosen by the ticket's state (each names itself in aria-label and its tooltip).
//   queued, never run   ▶ Run test (the one with words)
//   running, needs you  ⏸ Pause (the run keeps its session) · ■ Stop (red)
//   paused              ▶ Resume · ■ Stop
//   ready / posted      ▶ Run again (the same scenarios, on the latest build)
//   didn't finish       Continue · Start over (in words, on the card)
// `attrs(act)` gives a button its action attributes: the Projects view's data-s by default; the board passes its own.
const FINISHED = ['awaiting-approval', 'posted', 'rejected'];
const DIDNT = ['failed', 'interrupted', 'stopped'];
// what becomes of a run's draft in this project, as its permissions are now (said before the first run)
const thenSays = () => { const p = project(); return thenWhat(p?.workflow.permissions, p?.practices); };
// the ticket whose turn it is: it runs, or its start waits for the team's check. No other one starts meanwhile
const busyKey = () => studio.status?.active?.key ?? studio.status?.asking ?? null;
// no run of the project starts with the Achilles it is held to: the way out is under the button, which is barred meanwhile (one that goes on keeps the Achilles it has)
const noAchilles = (t) => (t.state === 'queued' && !t.deferred?.resume && studio.status?.noAchilles) || null;
function playHtml(t, active, canRun, attrs = (act) => `data-s="${act}"`) {
  const b = (name, label, act, cls = '') => ibtn(name, label, attrs(act), cls);
  // the first run is the one a newcomer has to find: its button says so; the other controls are icons
  const barred = noAchilles(t); const first = () => `<button type="button" class="btn ${barred ? '' : 'primary '}run-first" ${attrs('run')} ${barred ? 'disabled aria-describedby="no-achilles" ' : ''}title="${esc(barred ?? (pressWord(t) === 'Continue' ? `The run goes on where it stopped. ${thenSays()}` : `Test Lab tests the ticket and drafts what to post. ${thenSays()}`))}">${icon('play')}${pressWord(t)}</button>`;
  // another ticket runs: ▶ puts this one next, and the queue keeps that promise with auto pick-up on or off
  const after = busyKey(); const resume = t.state === 'paused' ? !!t.runs?.some((r) => r.sessionId) && !t.envMoved : DIDNT.includes(t.state) ? !!t.resumable : !!t.deferred?.resume;
  // off the queue, whatever it waits for: on the ticket's page, in words, as the page tells the person to do it (one that is asked about has it on its card)
  const page = attrs('x') === 'data-s="x"'; const take = () => (page && t.state === 'queued' && !t.decide ? `<button type="button" class="btn" ${attrs('dequeue')}>${resume ? 'Do not continue it' : 'Remove from queue'}</button>` : '');
  const later = () => (!page || !after || after === t.key || (t.decide && t.decideWhy) || !['queued', 'removed', 'skipped', ...DIDNT, ...(resume || t.envMoved ? ['paused'] : [])].includes(t.state) ? '' : (t.asked && !t.decide ? '' : `<button type="button" class="btn primary run-after" ${attrs('run-after')} title="${esc(`It ${resume ? 'continues where it stopped' : 'is tested'} by itself when ${after} is done, with auto pick-up on or off`)}">${icon('play')}${esc(askedText(after, resume, t.state === 'paused'))}</button>`) + take());
  let out = '';
  if (t.stopping) out = ''; // it is on its way: a second press would change nothing
  // it is being started, and the team is still asked: it can be called off
  else if (studio.status?.asking === t.key && !active && t.state !== 'paused') out = !page ? b('stop', 'Do not start it', 'stop', 'danger') : take() || `<button type="button" class="btn" ${attrs('call-off')} title="No session is started for it">${DIDNT.includes(t.state) ? 'Do not continue it' : 'Do not run it again'}</button>`;
  else if (active) out = b('pause', 'Pause', 'pause') + b('stop', 'Stop', 'stop', 'danger');
  else if (t.state === 'paused') out = (!canRun ? later() : t.envMoved ? b('replay', 'Start over', attrs('x') === 'data-s="x"' ? 'start-over' : 'run', 'primary') : b('play', 'Resume', 'resume', 'primary')) + b('stop', 'Stop', 'stop', 'danger');
  else if (!canRun) out = later() + (t.state === 'removed' ? b('queue', 'Add to queue', 'enqueue') : '');
  else if (FINISHED.includes(t.state)) out = attrs('x') === 'data-s="x"' ? `<button type="button" class="btn run-first" ${attrs('again')} aria-label="Run again" title="The same scenarios, on the latest build">${icon('play')}Run again</button>` : b('play', 'Run again', 'again');
  else if (DIDNT.includes(t.state)) out = (t.runs?.some((r) => r.sessionId) && !t.envMoved ? b('play', 'Continue', 'resume', 'primary') : '') + b('replay', 'Start over', 'run');
  // (in quiet hours a press only keeps it for later: one that is kept already has nothing more to press)
  else out = (page && t.state === 'queued' && t.asked && !t.decide && studio.status?.quiet ? '' : first()) + take() + (t.state === 'removed' ? b('queue', 'Add to queue', 'enqueue') : '');
  return out ? `<span class="runctl" role="group" aria-label="Run controls">${out}</span>` : '';
}
// the ticket's lane in the loop, by its name (the project's test env), linking to the lane
function laneLinkHtml(key) {
  const it = hasLoop() ? state.model.items?.find((i) => i.ticket === key && i.lane) : null; if (!it) return '';
  const l = state.model.lanes?.find((x) => x.id === it.lane); if (!l) return '';
  return ` · <button type="button" class="link-btn" data-s="lane" data-lane="${esc(l.id)}" title="${esc(l.hint ?? '')}">lane: ${esc(l.name)}</button>`;
}
// the stage a run is for, where the project has more than one
const forStage = (t) => ((studio.status?.stages?.length ?? 0) > 1 && t.stageName ? `<span class="faint" data-for-stage> for the stage "${esc(t.stageName)}"</span>` : '');
// What a run of the ticket will test, with the run controls at the end of the line.
function willHtml(t) {
  const x = t.target ?? {}; if (x.plans && !x.envGone) return `<span class="will" data-plans>${t.envMoved && t.state === 'paused' ? 'Was planning' : 'Will plan'} the test; this run tests nothing${forStage(t)}</span>`;
  const parts = [x.pr ? `PR ${x.pr}` : null, x.build ? (/^latest/.test(x.build) ? x.build : `build ${x.build}`) : null, x.platform, x.env].filter(Boolean);
  return `<span class="will">${t.envMoved && t.state === 'paused' ? 'Was testing' : 'Will test'}: ${parts.map((p) => `<b>${esc(p)}</b>`).join('<span class="sp"> · </span>')}${x.at ? ` <span class="faint" data-at>${esc(x.at)}</span>` : ''}${x.envGone ? `<span class="sp"> · </span><span class="g warn" id="env-gone" style="width:auto">no environment "${esc(x.envGone)}" any more: nothing starts until Settings → Project has one</span>` : ''}${x.envOpen ? `<span class="faint" id="env-open"> (the stage "${esc(t.stageName ?? 'Test')}" names no environment, so the run is given all ${x.envOpen}; choose one in Settings → Project)</span>` : forStage(t)}</span>`;
}
const canRunNow = (t) => !studio.status?.active && !studio.status?.asking && !['running', 'needs-you', 'posting'].includes(t.state);
// the Will-test row; a run that did not finish has its controls on its recovery card only
// What a finished run tested, from its own record (the pipeline's t.tested); a build it did not record is said so,
// else the build the ticket's run folder names (that folder is the last run's: not for a draft of an earlier one)
function testedHtml(t) {
  const x = t.tested; if (x.plans) return `<span class="will tested" data-plans>Planned the test; nothing was tested in this run${forStage(t)}</span>`; const build = x.build ?? buildOf(x.earlier ? '' : ddOf(t)?.runs?.find((r) => r.build)?.build)?.text ?? null;
  const parts = [x.pr ? `PR ${x.pr}` : null, build, x.platform, x.env].filter(Boolean);
  return `<span class="will tested">Tested: ${parts.map((p) => `<b>${esc(p)}</b>`).join('<span class="sp"> · </span>')}${x.at ? ` <span class="faint" data-at>${esc(x.at)}</span>` : x.atUnknown ? ' <span class="faint" data-at>address not known</span>' : ''}${build ? '' : '<span class="sp"> · </span><span class="faint">build not recorded</span>'}${forStage(t)}</span>`;
}
function runRowHtml(t, active, canRun) {
  // a code folder of the project the run's session was not given (it is not there, or Claude Code does not trust it):
  // named here, on the ticket, since what was tested was tested without it
  const notGiven = (t.notGiven ?? []).length ? `<div class="s-msg g warn" id="not-given">This run's session was not given ${t.notGiven.map((x) => `<b>${esc(x.dir)}</b> (${esc(x.why)})`).join(', ')}. ${t.notGiven.some((x) => /exist/.test(x.why)) ? 'Put the folder back at that path: Test Lab has no screen that changes it at the moment.' : ''}</div>` : '';
  return `<div class="runrow" data-runrow>${t.tested && !active && (FINISHED.includes(t.state) || t.state === 'posting') ? testedHtml(t) : willHtml(t)}<span class="grow"></span>${DIDNT.includes(t.state) && !active ? '' : playHtml(t, active, canRun)}</div>${t.envMoved && !(t.error ?? '').includes(t.envMoved) ? `<div class="s-msg ${active ? 'dim' : 'g warn'}" id="env-moved" role="status">${esc(t.envMoved)}</div>` : ''}${t.envUnsure ? `<div class="s-msg dim" id="env-unsure" role="status">${esc(t.envUnsure)}</div>` : ''}${notGiven}${unusedLine(t)}${talkStopLine(t)}`;
}
// The ticket page: key, title and one status line, then the tab row at the top. Overview is the default tab: the
// "Will test" line with the run controls and the one state card (#pin) the ticket's state calls for.
const TICKET_TABS = [['overview', 'Overview'], ['activity', 'Activity'], ['scenarios', 'Scenarios'], ['evidence', 'Evidence'], ['bugs', 'Bugs'], ['docs', 'Docs']];
// Overview's marker: what on it needs a look (shown as a sign, said in the tab's accessible name)
function overviewMark(t, active) {
  if (needsMe(t)) return ['needs', '⚠', t.state === 'needs-you' ? (t.waiting?.stall || t.waiting?.unstopped ? needSays(t) : 'needs your answer') : stateLabel(t)];
  if (maybeArrived(t)) return ['needs', '⚠', 'something may have arrived'];
  if (postFailed(t)) return ['didnt', '●', 'posting failed'];
  if (t.state === 'awaiting-approval') return ['ready', '●', gateWaits(t) ?? 'ready to post'];
  if (t.state === 'paused') return ['paused', '⏸', 'paused'];
  if (t.comesBack) return null;
  if (DIDNT.includes(t.state)) return [t.state === 'stopped' ? 'stopped' : 'didnt', '●', "didn't finish"];
  return null;
}
// The ticket's bugs, each once (renderer/bug-rows.js says how they are joined)
function bugsOf(t, dd = ddOf(t)) { return bugRows(t, dd).map((b) => (b.key && !b.url && project() ? { ...b, url: browse(b.key, t.site) } : b)); }
// one row per bug: severity, title and state; opened, its description, its evidence and where it came from
function bugStateHtml(b) {
  if (b.state === 'filed') return b.url ? `<a class="jira" data-href="${esc(b.url)}" title="Open ${esc(b.key ?? '')} in Jira">filed ${esc(b.key ?? '')}</a>` : `<span>filed ${esc(b.key ?? '')}</span>`;
  if (b.state === 'may be in Jira') return '<span class="g warn">may be in Jira: no answer came when it was filed</span>';
  if (b.state === 'not filed') return `<span class="g fail">not filed${b.error ? `: ${esc(b.error)}` : ''}</span>`;
  if (b.state === 'proposed') return '<span class="chip info">proposed by the coordinator</span>';
  if (b.left && ['to file', 'proposed'].includes(b.state)) return '<span class="faint">not filed: its draft was not posted</span>';
  if (b.state === 'to file') return '<span class="faint">filed with the post</span>';
  return `<span class="faint">${esc(b.state)}</span>`;
}
// A bug's files: one filed in Jira lists exactly what was attached to it (the post's or the filing's record), found on
// disk by name; one not filed keeps the run's evidence for it (or the files proposed with it).
function bugFiles(t, b) {
  const dd = ddOf(t); const d = t.draft ?? {};
  const sent = b.state === 'filed' && b.key ? [...new Set([...(t.posted?.writes ?? []).filter((w) => w.kind === 'attachment' && w.ok && w.key === b.key).map((w) => w.name), ...(d.filed ?? []).filter((x) => x.key === b.key).flatMap((x) => (x.attachments ?? []).map((a) => a.name))])] : [];
  const known = [...(b.run?.evidence ?? []), ...(dd?.files ?? []), ...(d.attachments ?? []), ...(d.filed ?? []).flatMap((x) => x.attachments ?? [])].filter((x) => x?.path);
  if (sent.length) return sent.map((name) => { const f = known.find((x) => x.name === name); return { name, path: f?.path ?? null, kind: viewKind(name), size: f?.size ?? null, ref: name }; });
  if (b.attachments?.length) return b.attachments.map((a) => ({ name: a.name, path: a.path ?? null, kind: viewKind(a.name), size: a.size ?? null, ref: a.name }));
  return (b.run?.evidence ?? []).filter((e) => e.path).map((e) => ({ ...e, kind: viewKind(e.name) }));
}
// where a bug was found: the parsed build ("on PR #N · build B (sha)"), never the text or a path; the PR is the
// ticket's when the record does not name it and the build is the one tested
function foundOnText(t, foundOn) {
  const x = buildOf(foundOn); if (!x) return null;
  const pr = x.pr ?? (t.tested?.pr && x.number && String(t.tested.build ?? '').includes(x.number) ? t.tested.pr : null);
  return `on ${[pr ? `PR ${pr}` : null, x.text].filter(Boolean).join(' · ')}`;
}
function bugsHtml(t, bugs) {
  if (!bugs.length) return '<div class="dim">No bugs on this ticket.</div>';
  return `<div class="s-bugs">${bugs.map((b, i) => {
    const id = `bug:${t.key}:${b.key ?? b.id ?? normTitle(b.title)}`;
    const files = bugFiles(t, b); const media = files.filter((f) => f.path && (f.kind === 'image' || f.kind === 'video')); const rest = files.filter((f) => !media.includes(f));
    if (studio.kept[id]) { mediaList(`s-bug:${i}`, media); mediaList(`s-bug-rest:${i}`, rest); }
    const origin = [b.run ? `found by the run as ${b.id ?? b.run.id}${b.run.renumberedFrom ? ` (first recorded as ${b.run.renumberedFrom})` : ''}` : b.id ? `the run's ${b.id}` : null, foundOnText(t, b.run?.build?.foundOn), b.state === 'in the comment' ? 'reported in the comment' : null, b.by === 'assistant' ? 'proposed by the coordinator' : null].filter(Boolean).join(' · ');
    const inner = studio.kept[id] ? `<div class="s-bug-body">${b.body ? `<div class="pre">${esc(b.body)}</div>` : '<div class="faint">No description was recorded.</div>'}
        ${media.length ? `<div class="egrid s-atts">${media.map((f, j) => `<div class="etile" data-bugfile="${esc(f.name)}">${tile(`s-bug:${i}`, j, f)}</div>`).join('')}</div>` : ''}
        ${rest.length ? `<div class="flist">${rest.map((f, j) => (f.path ? `<div class="erow" data-bugfile="${esc(f.name)}">${fileRow(`s-bug-rest:${i}`, j, f)}</div>` : `<div class="frow faint" data-bugfile="${esc(f.name)}"><span class="g">∅</span><span class="nm" title="${esc(f.name)}">${esc(f.name)} (no longer on disk)</span><span></span><span></span></div>`)).join('')}</div>` : ''}
        ${origin ? `<div class="faint s-bug-origin">${esc(origin)}</div>` : ''}${b.run?.file ? `<div><button class="btn" data-view-path="${esc(b.run.file)}">raw record</button></div>` : ''}</div>` : '';
    return `<details class="s-bug" data-keep="${esc(id)}"${studio.kept[id] ? ' open' : ''}><summary>${sevChip(b.severity) || '<span class="chip sev" title="Severity">unrated</span>'}${b.id ? `<span class="did" title="The run's defect id">${esc(b.id)}</span>` : ''}<span class="bt">${esc(b.title ?? '')}</span><span class="grow"></span><span class="bstate">${bugStateHtml(b)}</span>${b.hold && t.state === 'awaiting-approval' ? `<span class="g warn s-bug-hold" data-bug-hold>${esc(b.hold)}</span>` : ''}</summary>${inner}</details>`;
  }).join('')}</div>${t.state === 'awaiting-approval' ? '<div class="dim"><a data-s="pane" data-pane="overview">change in the draft ↑</a></div>' : ''}`;
}
// Drafts whose place another one took (by a new run, a new verdict, or by bringing another one back) are kept, newest first:
// one line each, above the ticket's card, with the way back.
const EARLIER_WHY = { 'the ticket moved on to another stage': 'The ticket moved on to another stage', 'the ticket was handed back': 'The ticket was handed back', 'a new run started': 'A new run started', 'its session wrote a new verdict': 'Its session wrote a new verdict', 'you brought an earlier draft back': 'You brought an earlier draft back', 'a new run': 'A new run started', 'a new verdict from its session': 'Its session wrote a new verdict' };
function earlierDraftHtml(t) {
  const list = t.earlier ?? [];
  // Run again was pressed and the run has to wait: the draft is still the ticket's own, and leaving the queue gives it back
  const own = t.state === 'queued' && ['awaiting-approval', 'rejected'].includes(t.stood) ? t.draft : null; if (!list.length && !own) return '';
  const kept = !own ? '' : `<div class="pe-row" data-queued-draft><span class="grow"><b>${t.stood === 'rejected' ? 'The draft you did not post is kept' : 'The draft that waited for you is kept'}:</b> ${esc(own.verdict ?? 'no verdict')}${own.summary ? `, "${esc(own.summary)}"` : ''}${postRecord.typedIn(own) ? ' <span class="faint">(with your edits)</span>' : ''}</span>
    <button type="button" class="btn" data-s="dequeue" data-key="${esc(t.key)}" ${`title="Takes the ticket off the queue, so it is not run again. ${t.stood === 'rejected' ? 'The draft is there as you left it' : 'The draft waits for your approval as before'}. Nothing is posted."`}>Bring this draft back</button></div>`;
  const busy = ['running', 'needs-you', 'posting', 'queued'].includes(t.state);
  const line = (d, i) => `<div class="pe-row"${i ? ` data-older="${i}" tabindex="-1"` : ''}><span class="grow">${i === 0 ? `<b>${esc(EARLIER_WHY[d.why] ?? 'The draft was set aside')}${d.setAsideAt ? `, ${esc(agoShort(d.setAsideAt))}` : ''}.</b> The draft before it ${d.wasPosted ? 'was posted' : 'is kept'}: ` : `<span class="faint">${d.wasPosted ? `posted ${esc(agoShort(d.wasPosted))}` : `set aside ${esc(agoShort(d.setAsideAt))}`}:</span> `}${esc(d.verdict ?? 'no verdict')}${d.summary ? `, "${esc(d.summary)}"` : ''}${postRecord.typedIn(d) ? ' <span class="faint">(with your edits)</span>' : ''}${d.wasPosted ? '' : ((w) => (w ? ` <span class="faint">(sent already: ${esc(w)})</span>` : ''))(postRecord.words(postRecord.sentOf(t, d)))}</span>
    <button class="btn" data-s="restore-draft" data-i="${i}"${d.setAsideAt ? ` data-at="${esc(d.setAsideAt)}"` : ''} ${busy ? `disabled title="${t.state === 'queued' ? 'The ticket is queued for a new run. Take it off the queue first' : t.state === 'posting' ? 'Once the posting is over' : 'Once this ticket\'s run has ended'}"` : 'title="Puts this draft back for your approval. The draft it replaces is kept here in its place. Nothing is posted."'}>Bring this draft back</button></div>`;
  return `<section class="pin-earlier" id="earlier-draft" aria-label="Earlier drafts">${kept}${list.slice(0, studio.earlierAll === t.key ? list.length : 1).map(line).join('')}${list.length > 1 && studio.earlierAll !== t.key ? `<a data-s="earlier-all" class="faint">${list.length - 1} older draft${list.length === 2 ? '' : 's'} kept ›</a>` : ''}</section>`;
}
// The one state card, by priority: the run's question, the draft, a pause, the posted record, a run that didn't finish.
function pinHtml(t, active) {
  const d = t.draft;
  if (t.state === 'queued' && t.needsOk) return needsOkHtml(t);
  if (t.notSaved) return `<section class="pin q" id="pin" tabindex="-1" data-pin="not-saved"><div class="pin-h"><span class="what warn">Not saved yet</span></div><div>${esc(t.error)}</div><div class="dim">Make room on the disk, or close the program that holds Test Lab's files.</div></section>`;
  if (t.decide && t.decideWhy) return `<section class="pin q" id="pin" tabindex="-1" data-pin="decide"><div class="pin-h"><span class="what warn">Your choice</span><span class="aside">nothing was started</span></div><div>${esc(choiceOf(t, canRunNow(t) ? null : busyKey()))}</div><div class="frow2">${canRunNow(t) ? '<button type="button" class="btn primary" data-s="run">Run test</button>' : `<button type="button" class="btn" data-s="enqueue" data-key="${esc(t.key)}">Add to queue</button>`}<button type="button" class="btn" data-s="dequeue" data-key="${esc(t.key)}">${t.decideWhy === 'unsure' ? 'Leave it as it is' : 'Remove from queue'}</button></div></section>`;
  if (t.decide) return `<section class="pin q" id="pin" tabindex="-1" data-pin="decide"><div class="pin-h"><span class="what warn">Your choice</span><span class="aside">nothing was started</span></div><div>${esc(t.decide)}. It does not start here by itself: press ${canRunNow(t) || !busyKey() ? pressWord(t) : `"${askedText(busyKey(), !!t.deferred?.resume)}"`} to test it here too, or take it out of the queue.</div><div class="frow2"><button type="button" class="btn" data-s="dequeue" data-key="${esc(t.key)}">Remove from queue</button></div></section>`;
  if (t.state === 'needs-you') return `<section class="pin q" id="pin" tabindex="-1" data-pin="question">${waitingHtml(t, active)}</section>`;
  if (d && t.state === 'awaiting-approval') return `<section class="pin" id="pin" tabindex="-1" data-pin="draft">${draftHtml(t, d)}</section>`;
  // stopped by a limit (spending, or hours of work), not by the person: the reason and the amount, in the run's own words
  if (t.state === 'paused' && cutSays(t)) return `<section class="pin q" id="pin" tabindex="-1" data-pin="limit"><div class="pin-h"><span class="what warn">${cutSays(t)}</span><span class="aside">its session kept</span></div><div>${esc(t.error ?? '')}</div><div class="dim">Nothing runs on this ticket until you ${t.envMoved ? 'start it over' : 'continue it'}; other tickets and auto pick-up carry on.${t.limit ? ' The limits are in <button type="button" class="link-btn" data-s="open-project-settings">Settings → Project</button>.' : ''}</div>${quietKeeps()}</section>`;
  if (t.state === 'paused') return `<section class="pin q" id="pin" tabindex="-1" data-pin="paused"><div class="pin-h"><span class="what warn">Paused</span><span class="aside">at a safe point, its session kept</span></div><div>Held between two steps of the run. Nothing runs on this ticket until you ${t.envMoved ? 'start it over' : 'resume'}; other tickets and auto pick-up carry on.</div>${quietKeeps()}</section>`;
  if (t.state === 'rejected' && d) return `${notPostedHtml(t)}${(t.posted?.writes ?? []).some((w) => !postRecord.unknown(w)) ? postedHtml(t) : ''}`;
  if (t.state === 'posting') return postingHtml(t);
  // a ticket posted before whose later run did not finish: how to go on comes first, what was posted stays below it
  if (t.posted && !DIDNT.includes(t.state)) return postedHtml(t);
  // it had been taken for ended, and its session works after all: nothing went wrong, and nothing has to be pressed
  if (t.comesBack) return `<section class="pin q" id="pin" tabindex="-1" data-pin="comes-back"><div class="pin-h"><span class="what warn">Waits its turn</span><span class="aside">its session works</span></div><div class="s-msg">${esc(t.error ?? '')}</div></section>`;
  const mine = t.state === 'stopped' && !t.notStarted; // the person's own stop is no failure: grey, and said once
  if (DIDNT.includes(t.state)) return `<section class="pin ${mine ? 'done' : 'rec'}" id="pin" tabindex="-1" data-pin="recovery"><div class="pin-h"><span class="what ${mine ? '' : 'bad'}">${t.notStarted ? (t.notStarted === 'continued' ? 'Was not continued' : 'Did not start') : mine ? 'Stopped by you' : 'Didn\'t finish'}</span><span class="aside">${esc(t.notStarted ? `${t.runs?.at(-1)?.late ? 'Claude Code did not answer in time' : t.resumable ? 'its session is kept' : 'no session was started'}, nothing ${t.resumable ? 'more ' : ''}was tested` : mine ? 'its session is kept' : t.state === 'interrupted' ? 'Test Lab was closed during the run' : 'the run ended early')}</span></div>${t.error && !/^Stopped by you\./.test(t.error) ? `<div class="${t.state === 'interrupted' ? '' : 'g fail '}s-msg">${t.notStarted ? `${t.notStarted === 'continued' ? 'Was not continued' : 'Did not start'}: ` : ''}${esc(t.error)}</div>` : ''}${t.lastStep && !t.notStarted ? `<div class="laststep dim">Stopped at: ${esc(t.lastStep)}</div>` : ''}${canRunNow(t) ? `<div class="frow2"><span class="runctl" role="group" aria-label="Recovery">${t.resumable ? `<button type="button" class="btn primary" data-s="resume">${icon('play')}Continue</button>` : ''}<button type="button" class="btn" data-s="start-over">${icon('replay')}Start over</button></span>${t.untrusted?.length ? `<button class="btn" data-s="run-without" title="Starts the run without ${esc(t.untrusted.join(', '))}. The session cannot read that folder; nothing about Claude Code's trust is changed.">Run without that folder</button>` : ''}</div><div class="dim">${t.resumable ? 'Continue goes on where it stopped, in the same session. Start over begins a fresh run.' : 'Start over begins a fresh run.'}</div>${quietKeeps()}` : playHtml(t, null, false) ? `<div class="frow2">${playHtml(t, null, false)}</div>${t.resumable ? '' : '<div class="dim">It begins a fresh run.</div>'}` : '<div class="faint">It can be continued once the ticket that is running now is done.</div>'}</section>${t.posted ? postedHtml(t, true) : ''}`;
  return '';
}
// the last run ended because it reached the project's limit (the run's own last turn says so)
// A draft you chose not to post: kept as it was, one click from being ready to post again
function notPostedHtml(t) {
  const { sent, unknown } = postRecord.told(postRecord.ofDraft(t)); // (what went before the person said no, or may have gone)
  return `<section class="pin done" id="pin" tabindex="-1" data-pin="not-posted"><div class="pin-h"><span class="what">${sent ? 'The rest is not posted' : 'Not posted'}</span><span class="aside">${sent || unknown ? `${sent ? `sent before: ${esc(sent)}; ` : ''}${unknown ? `not known whether it arrived: ${esc(unknown)}; ` : ''}` : 'nothing was sent; '}the draft is kept below</span></div><div class="frow2"><button class="btn primary" data-s="reopen">Reopen draft</button></div></section>`;
}
// bugs the coordinator proposed that were not filed: the ticket is back as it was, and they can still be opened again
const shelvedHtml = (t) => (t.shelved && t.state !== 'awaiting-approval' && !['running', 'needs-you', 'posting'].includes(t.state) ? `<div class="dim s-shelved">${plural(t.shelved.defects.length, 'proposed bug was', 'proposed bugs were')} not filed. <button type="button" class="link-btn" data-s="reopen" data-what="bugs">Reopen</button></div>` : '');
// What the ticket asks for, as written in Jira: open before the first run, folded once there is something to read
// Read again when the ticket is opened and after each check of Jira (the title comes with that check): the text of before
// stays until the new one is there, and when that cannot be had it says so.
async function fetchText(key) {
  const pid = studio.pid; const texts = (studio.texts ??= {}); const was = texts[key]; const mine = texts[key] = { text: was?.text, busy: true, poll: studio.status?.lastPoll ?? null };
  const r = await S().ticketText(pid, key).catch(() => null); if (texts !== studio.texts || texts[key] !== mine) return; // (asked again since: this answer is the older one)
  texts[key] = { poll: mine.poll, ...(r?.ok ? { text: r.text } : { text: was?.text, error: r?.error ?? 'Jira did not answer.' }) };
  const box = $('#studio .s-text .pre'); if (box && studio.pid === pid && studio.sel === key) box.innerHTML = textBody(texts[key]); // only its own box: a redraw here would disturb whatever is being typed or pressed
}
const textBody = (x) => (x?.text == null ? (x?.error ? `<span class="dim">${esc(x.error)}</span>` : '<span class="dim">reading it from Jira…</span>') : `${x.error ? `<div class="dim" data-text-old>This may be out of date: it could not be read again. ${esc(x.error)}</div>` : ''}${esc(x.text.trim()) || '<span class="dim">The ticket has no description.</span>'}`);
function ticketTextHtml(t) {
  if (!studio.texts?.[t.key] || studio.texts[t.key].poll !== (studio.status?.lastPoll ?? null)) fetchText(t.key);
  const x = studio.texts[t.key];
  const id = `text:${t.key}`; const open = studio.kept[id] ?? !t.runs?.length;
  return `<details class="s-text" data-keep="${esc(id)}"${open ? ' open' : ''}><summary>Description <span class="faint">from Jira</span></summary><div class="pre">${textBody(x)}</div></details>`;
}
// "19h ago", "3d ago": the posted line's short age
const agoShort = (iso) => { const m = (Date.now() - Date.parse(iso)) / 60e3; return !iso || Number.isNaN(m) ? '' : m < 1.5 ? 'just now' : m < 60 ? `${Math.round(m)}m ago` : m < 48 * 60 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`; };
// The posted record: one line until opened (when, how many files and bugs went, the comment in Jira); opened, every
// write, each attached file opening in the viewer and each bug in Jira. What Jira refused, and Retry, stay outside.
// What was sent and never answered, whichever draft it was sent from: it stays on the page until it is found or the person
// says what is there. (A bug set aside in the draft that waits says it in its own row, one of an earlier draft in asksHtml.)
// (the way to send one of an earlier post again is in the box that asks about it, unless that post left more: then it has a box of its own)
const retryWait = (t) => (['running', 'needs-you', 'paused', 'awaiting-approval'].includes(t.state) ? 'It can go once the run is over and its draft is posted or closed' : null);
const retryBtn = (t, of) => { const busy = isBusy('retry', t.key); const wait = retryWait(t); return `<button type="button" class="btn primary" data-s="retry-post" data-of="${esc(of)}" ${busy || wait ? 'disabled' : ''} title="${wait ?? 'Sends only what is named here; what went through is not sent again'}">${busy ? 'retrying…' : 'Retry posting'}</button>`; };
const retryHere = (t, w) => !!w.of && canRetry(w) && (t.unsettled ?? []).includes(w) && !keptIn(t).some((x) => x.of === w.of) && (t.unsettled ?? []).find((x) => x.of === w.of && postRecord.unknown(x) && canRetry(x)) === w;
function unknownHtml(t) {
  if (t.state === 'posting') return ''; const waits = t.state === 'awaiting-approval'; const l = postRecord.ticketParts(t).filter((w) => postRecord.unknown(w) && !(waits && w.kind === 'defect'));
  return l.map((w) => { const name = postRecord.nameOf(w); const at = w.kind === 'pr-comment' ? 'on the pull request' : w.kind === 'move' ? 'done' : 'in Jira'; const looks = w.kind !== 'defect' && w.kind !== 'pr-comment' && (w.retry || (waits && !w.of));
    return `<div class="s-gate" data-unknown="${esc(postRecord.idOf(w))}" role="group" aria-label="${esc(`${name} may be ${at}`)}"><b>${esc(`${name[0].toUpperCase()}${name.slice(1)} may already be ${at}.`)}</b> No answer came when ${w.asked ? 'the coordinator\'s request was sent' : 'it was sent'}${w.of && !w.asked && t.draft?.at !== w.of ? ', from an earlier draft' : ''}. ${looks ? 'Test Lab looks for it before it sends it again. If you have looked, say what is there:' : 'Look there, then say what you see:'}<div class="frow2"><button type="button" class="btn" data-s="maybe-there" data-id="${esc(postRecord.idOf(w))}">It is there</button><button type="button" class="btn" data-s="maybe-not" data-id="${esc(postRecord.idOf(w))}">It is not there</button>${retryHere(t, w) ? retryBtn(t, w.of) : ''}</div></div>`; }).join('');
}
// What an earlier post did not get through: it stays here, with the way to send it, until it went or the person leaves it out
function keptHtml(t) {
  if (t.state === 'posting') return ''; const l = keptIn(t); const again = (t.unsettled ?? []).filter((w) => postRecord.unknown(w) && canRetry(w)); const busy = isBusy('retry', t.key);
  return [...new Set(l.map((w) => w.of))].map((of) => { const own = l.filter((w) => w.of === of); const stage = own[0].stageName; const head = 'Not sent from an earlier post';
    return `<div class="s-warn" data-kept="${esc(of)}" role="group" aria-label="${head}"><b>${head}${stage ? ` (${esc(stage)})` : ''}:</b>${own.map((w) => ` ${esc(postRecord.nameOf(w))}: ${esc(String(w.error ?? 'no reason given').replace(/[.\s]+$/, ''))}.`).join('')}<div class="frow2">${[...own, ...again.filter((w) => w.of === of)].some(canRetry) ? retryBtn(t, of) : ''}<button type="button" class="btn" data-s="leave-kept" data-of="${esc(of)}" ${busy ? 'disabled' : ''} title="It is not sent and not shown any more">Leave it out</button></div></div>`; }).join('');
}
// What a run wrote at a stage that posts no comment, such as the plan and the questions of one that prepares the test: this
// run's, and that of the stages before
function unsentHtml(t) {
  const d = t.draft; const own = d?.unsent ? [{ name: d.stageName ?? 'this stage', text: d.unsent, own: true }] : []; const told = (t.history ?? []).filter((h) => h.text && h.of !== d?.at).reverse(); const before = (t.earlier ?? []).find((e) => e.unsent && !(t.history ?? []).some((h) => h.of === e.at));
  const l = [...own, ...(before && !own.length ? [{ name: before.stageName ?? 'Test', text: before.unsent, at: before.at }] : []), ...told]; // (before: handed back within its stage)
  return l.map((h) => `<section class="s-outcome" data-unsent><h3>${esc(h.name)} <span class="faint">not sent to Jira</span></h3>${h.own ? `${safeHtml(h.text, { jira: true })}` : `<details data-keep="unsent:${esc(t.key)}:${esc(h.at)}"${studio.kept[`unsent:${t.key}:${h.at}`] ? ' open' : ''}><summary>What its run wrote ${esc(agoShort(h.at))}</summary>${safeHtml(h.text, { jira: true })}</details>`}</section>`).join('');
}
// A post that did not get through, in one line on top: why, what went and what did not, and the button that tries again
function postFailedHtml(writes, button, why = null, rest = true, failed = false, stage = false) { // stage: it is asked first, below, which stage the draft counts for; rest: something is left to send; failed: a draft that was refused, whatever its parts say
  const bad = writes.filter(postRecord.open); const later = (w) => ['waits', 'not tried'].includes(postRecord.stateOf(w)); why ??= (bad.find((w) => canRetry(w) && !/^it waits /.test(w.error ?? '')) ?? bad[0])?.error ?? ''; const { sent, unknown: lost, left } = postRecord.told(writes); // no answer came: it may be there, so neither "sent" nor "not sent" is said
  return `<div class="s-warn" id="post-failed" role="status"><b>${failed || bad.some((w) => !later(w) && !postRecord.ruled(w)) ? 'Posting failed' : 'Not all of it is posted'}:</b> ${esc(String(why).trim().replace(/[.\s]+$/, ''))}. ${sent ? `Sent: ${esc(sent)}.` : lost ? '' : 'Nothing was sent.'}${lost ? ` Not known: ${esc(lost)}.` : ''}${left ? ` Not sent: ${esc(left)}.` : ''} ${rest ? `${stage ? 'Choose its stage below, then press' : 'Press'} "${esc(button)}" to try again.` : `Look in Jira first; "${esc(button)}" sends nothing more.`}</div>`;
}
const failWhy = (t) => t.error.replace(/^(?:Not (?:posted|filed, still waiting)|Posting stopped): /, '').replace(/ What had gone out is listed as done; the rest waits for you/, ' The rest waits for you').replace(/^(?:comment|pr-comment): /, '').replace(/(^|; )defect /g, '$1bug ');
// Being sent at this moment: what has gone out of this draft so far. What an earlier post of the ticket sent, or could not
// send, is not about it and is not shown here.
function postingHtml(t) {
  const w = (t.sending?.writes ?? []).filter((x) => x.kind !== 'link'); const { sent } = postRecord.told(w); const bad = w.filter((x) => !x.ok);
  return `<section class="pin" id="pin" tabindex="-1" data-pin="posting"><div class="pin-h"><span class="what">Posting to ${esc(t.key)}</span><span class="aside">${sent ? `sent so far: ${esc(sent)}` : 'nothing has arrived yet'}</span></div>${bad.map((x) => `<div class="g fail s-not">✗ ${esc(x.kind === 'defect' ? `bug ${x.title ?? ''}` : x.kind === 'attachment' ? `file ${x.name}` : x.kind === 'move' ? `move to "${x.to}"` : x.kind === 'pr-comment' ? 'pull-request comment' : x.kind)}: ${esc(x.error ?? '')}</div>`).join('')}</section>`;
}
function postedHtml(t, below = false) { // below: under the ticket's state card, which has the focus mark and says what is wrong now
  const p = t.posted; const writes = p.writes ?? [];
  const files = sentFiles(t) ?? []; const open = files.filter((f) => f.path); mediaList('s-posted', open);
  const nAtt = writes.filter((w) => w.kind === 'attachment' && w.ok).length; const nBug = writes.filter((w) => w.kind === 'defect' && w.ok && !w.past).length;
  const line = (w) => {
    const alone = w.auto ? ` <span class="faint s-alone">${esc(w.auto)}</span>` : w.note ? ` <span class="faint">${esc(w.note)}</span>` : '';
    if (w.kind === 'attachment') {
      const f = files.find((x) => x.name === w.name);
      const i = f?.path ? open.indexOf(f) : -1;
      return `<div class="pw att">✓ attached ${i >= 0 ? `<button type="button" class="link-btn" data-list="s-posted" data-i="${i}" title="Open ${esc(w.name)}">${esc(w.name)}</button>` : `${esc(w.name)} <span class="faint">(no longer on disk)</span>`}${w.key ? ` <span class="faint">to ${esc(w.key)}</span>` : ''}${alone}</div>`;
    }
    if (w.kind === 'defect') return `<div class="pw bug">✓ bug ${w.url ? `<a class="jira" data-href="${esc(w.url)}">${esc(w.key ?? '')}</a>` : esc(w.key ?? '')} ${esc(w.title ?? '')}${w.past ? ' <span class="faint">in Jira since an earlier post</span>' : ''}${unnamedSays(w)}${alone}</div>`;
    return `<div class="pw dim">✓ ${esc(w.kind === 'move' ? `moved to "${w.to}"` : w.kind === 'pr-comment' ? 'pull-request comment' : w.kind === 'link' ? `linked ${w.key}` : w.kind)}${w.url ? ` · <a class="jira" data-href="${esc(w.url)}">open</a>` : ''}${alone}</div>`;
  };
  const byItself = writes.some((w) => w.auto);
  const failed = writes.filter((w) => !w.ok); const { sent, unknown } = postRecord.told(writes); const head = sent || !failed.length ? 'Posted' : unknown ? 'Not known whether it arrived' : 'Not posted'; const again = failed.some(canRetry) && t.state === 'posted';
  // one instruction, in the order that works: a move that may have arrived is looked for first (Retry); else the stage is chosen first, and with nothing but the move left Retry waits for it
  const asked = !below && !!(t.stageGone || t.stageUnsure) && !failed.some((w) => w.kind === 'move' && w.retry && w.unsure); const onlyMove = asked && failed.filter((w) => w.retry).every((w) => w.kind === 'move');
  const fold = `${p.auto || p.movedTo || p.sha ? `<div class="faint">${[byItself ? (writes.every((w) => w.auto || !w.ok) ? 'done without approval, as you allowed' : 'some of it approved by you, some done without approval') : p.auto ? 'posted without approval (automatic posting was on)' : 'approved by you', p.movedTo ? `moved to "${esc(p.movedTo)}"` : null].filter(Boolean).join(' · ')}${p.sha ? ` <span class="fp" title="The draft that was approved and sent">${shortSha(p.sha)}</span>` : ''}</div>` : ''}${writes.filter((w) => w.ok && (w.kind !== 'comment' || w.auto || w.note)).map(line).join('')}`;
  return `<section class="pin done"${below ? '' : ' id="pin" tabindex="-1"'} data-pin="posted">
      ${again ? postFailedHtml(writes, 'Retry posting', null, true, false, asked) : ''}<details class="posted-fold" data-keep="posted:${esc(t.key)}"${studio.kept[`posted:${t.key}`] ? ' open' : ''}><summary><span class="what${head === 'Posted' ? ' ok' : ''}">${head}</span>${head === 'Posted' ? ` ${esc(agoShort(p.at))}` : `, tried ${esc(agoShort(p.at))}`} · ${nAtt} attachment${nAtt === 1 ? '' : 's'} · ${nBug} bug${nBug === 1 ? '' : 's'}${p.url ? ` · <a class="jira" data-href="${esc(p.url)}">open in Jira</a>` : ''}</summary>${fold}</details>
      ${failed.map((w) => `<div class="g ${w.settled ? 'faint' : 'fail'} s-not">${postRecord.unknown(w) ? '?' : w.settled ? '–' : '✗'} ${esc(w.kind === 'defect' ? `bug ${w.title ?? ''}` : w.kind === 'attachment' ? `file ${w.name}` : w.kind === 'move' ? `move to "${w.to}"` : w.kind === 'pr-comment' ? 'pull-request comment' : w.kind === 'link' ? `link of ${w.key}${w.title ? ` "${w.title}"` : ''} to ${t.key}` : w.kind)}: ${esc(w.error)}</div>`).join('')}
      ${asked ? stageAskHtml(t) : ''}
      ${failed.some((w) => w.retry) && ['posted', 'rejected'].includes(t.state) ? `<div class="frow2"><button class="btn primary" data-s="retry-post" ${isBusy('retry', t.key) || onlyMove ? 'disabled' : ''} title="Sends only what Jira refused; what went through is not sent again">${isBusy('retry', t.key) ? 'retrying…' : onlyMove ? 'Choose its stage first' : 'Retry posting'}</button></div>` : ''}
      ${t.error && !below && !failed.length ? `<div class="g warn s-msg">${esc(t.error)}</div>` : ''}</section>`; // (what did not go is listed above, once)
}
// which stage a draft counts for, when its own was removed or an earlier version may have mistaken it
function stageAskHtml(t) {
  return t.stageGone || t.stageUnsure ? `<div class="g warn s-msg" id="stage-gone" style="width:auto;text-align:left" role="alert">${ofProject(studio.pid)}${t.stageGone ? `The stage "${esc(t.stageGone)}" of this draft was removed from the project, so it is not posted by another stage's rules.` : `An earlier version of Test Lab recorded this draft for the stage "${esc(t.stageUnsure)}" and may have mistaken it for another one. ${t.state === 'awaiting-approval' ? 'So it is not posted before you say which it is.' : 'So the ticket is not moved before you say which it is; what else was refused can go again.'}`} It counts for <span class="sel"><select data-draft-stage aria-label="The stage this draft counts for"><option value="" selected>choose a stage…</option>${(studio.status?.stages ?? []).map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select>${icon('chevron')}</span>${t.state === 'awaiting-approval' ? ', or put it aside with "Don\'t post"' : ''}.</div>` : '';
}
// The run's outcome, always in view under the state card: the comment, its verdict line first (a comment written by an
// earlier build may open without one: it is put in front from the verdict and the summary, as the pipeline does now)
const OUTCOME_LEAD = { pass: '✓ Passed', fail: '✗ Failed', blocked: '⊘ Blocked' };
function outcomeText(d) {
  if (typeof d.sent === 'string') return d.sent; if (d.sent || d.edited) return String(d.text ?? ''); // as Jira has it, or as the person wrote it: nothing is put in front
  const text = String(d.text ?? '');
  const first = text.split('\n').find((l) => l.trim())?.trim() ?? '';
  if (/^(?:[✓✗⊘]\s*)?(?:\*\*)?(passed with notes|passed|failed|blocked|needs context)(?::\*\*|\*\*:|:)\s*\S/i.test(first) || !OUTCOME_LEAD[d.verdict]) return text;
  return `${OUTCOME_LEAD[d.verdict]}: ${String(d.summary ?? '').replace(/\s+/g, ' ').trim() || 'details below.'}\n\n${text}`;
}
// with auto pick-up off nothing goes on by itself but what somebody asked for: what a queued ticket waits for is the person
const waitsForPress = (t) => !studio.status?.on && !t.asked;
// the button of a queued ticket when nothing else runs: one that was cut off goes on where it stopped, whoever starts it
const pressWord = (t) => (t.state === 'queued' && t.deferred?.resume ? 'Continue' : 'Run test');
const pressSays = (t) => { const busy = studio.status?.active?.key; const goesOn = !!t.deferred?.resume; return `Auto pick-up is off, so it does not ${goesOn ? 'continue' : 'start'} by itself: press ${busy ? `"${askedText(busy, goesOn)}"` : pressWord(t)}${goesOn ? ' and it goes on where it stopped' : ''}, or switch auto pick-up on.`; };
// It waits for "These are ours" too (attention.js), whatever else holds it: nothing of it starts by itself before that,
// and after a change of what is picked up only what Jira's new list has
const waitsForPlace = (t) => !!t.needsPlace && !waitsForPress(t) && (!studio.status?.auto?.on || (t.asked && t.pressed));
const placeFirst = (t, does, and = '') => `It ${does} by itself once you have said that its address is yours${and}${studio.status?.listWaits && !t.asked ? ", and only if it is in Jira's new list" : ''}.`;
// In quiet hours nothing starts, and a press is kept until they are over: said before it, and on what waits
const quietKeeps = () => (studio.status?.quiet ? `<div class="dim" data-quiet-keeps>No run starts now: ${esc(studio.status.quiet.text)}. What you start or continue now waits in the queue and does so by itself then.</div>` : '');
const quietThen = (t, when = 'then') => { const goesOn = !!t.deferred?.resume; if (t.state !== 'queued' || t.decide || t.needsOk) return ''; const does = goesOn ? 'continues where it stopped' : 'starts by itself'; if (waitsForPlace(t)) return ` ${placeFirst(t, goesOn ? does : 'starts')}`; return waitsForPress(t) ? ` Auto pick-up is off: press ${busyKey() ? `"${askedText(busyKey(), goesOn)}"` : pressWord(t)} and it ${does} ${when}.` : (studio.status.auto?.on ? t.asked && t.pressed : true) ? ` It ${does} ${when}.` : ''; };
// the limit's own words, without what they say of the queue: where it does not go on by itself, or waits for more than this
const limitWords = (text) => String(text).replace('The queue goes on when it resets, at ', 'It resets at ').replace('The queue tries again at ', 'It can be tried again at ').replace(' The queue tries again by itself, later each time.', '');
// More than one wait holds a queued ticket: each is named, and it starts with the last of them. '' when there is one or none
function waitsAll(t) {
  const st = studio.status; const by = t.deferred?.cause; const quiet = st?.quiet; if (t.state !== 'queued' || t.needsOk || t.decide) return '';
  const limit = !!st?.limit && by !== 'limit' && (waitsForPress(t) ? !!quiet : !st.auto?.on || (t.asked && t.pressed)); const dot = (x) => `${x}${/[.!?]$/.test(x) ? '' : '.'}`;
  const l = [by ? dot(by === 'limit' ? limitWords(t.deferred.reason) : t.deferred.reason) : '', limit ? limitWords(st.limit.text) : '', quiet ? dot(quiet.text) : ''].filter(Boolean); if (l.length < 2) return '';
  const held = t.deferred?.held || (limit && st.limit.held); // (that one is over when the person says so)
  return `<div class="g warn s-msg" data-deferred data-cause="${esc(by ?? 'limit')}" style="width:auto;text-align:left">Waits: ${esc(l.join(' Also: ').replace('press Run test on a ticket', `press ${pressWord(t)}`))}${held ? '' : esc(quietThen(t, l.length > 2 ? 'when all of that is over' : 'when both are over'))}${t.place > 1 ? ` It is ${nth(t.place)} in the queue.` : ''}</div>`;
}
// With auto pick-up off nothing holds "Run test" when Claude's usage limit is reached: what a press comes to is said before it
function limitStops(t) {
  const st = studio.status; if (!st?.limit || t.state !== 'queued' || !waitsForPress(t) || t.deferred?.cause === 'limit' || busyKey() || st.quiet || t.needsOk || t.decide || noAchilles(t)) return '';
  return `<div class="g warn s-msg" data-limit-stops style="width:auto;text-align:left">${esc(limitWords(st.limit.text))} A run started now would stop at it and wait.</div>`;
}
// what "queued" means right now: only auto pick-up (or a run somebody asked for) starts a queued ticket by itself
function queuedSays(t) {
  const st = studio.status; const busy = busyKey(); const on = !!t.deferred?.resume; const does = on ? 'continues where it stopped' : 'starts'; const start = on ? 'continue' : 'start';
  // an attached session picks the tickets: Test Lab starts none by itself but what the person asked for here (who holds one it works on is said above)
  if (t.held && st?.auto && st.on && !(t.asked && t.pressed)) return `Test Lab does not ${start} it by itself. To test it here once it is free, press ${busy ? `"${askedText(busy, on)}"` : pressWord(t)}.`;
  if (st?.auto && st.on && !(t.asked && t.pressed)) return `${st.auto.name} picks up this project's tickets, in its own session, so Test Lab does not start this one by itself. To test it here, press ${busy ? `"${askedText(busy, on)}"` : pressWord(t)}.`;
  const at = (t.place > 1 ? ` It is ${nth(t.place)} in the queue.` : '') + (t.behind?.length ? ` ${t.behind.join(', ')} was cut off and goes first if it can go on by then.` : '');
  if (waitsForPlace(t)) return `It is in the queue. ${placeFirst(t, does, t.held ? ' and it is free' : '')}${at}`;
  if (t.held) return t.asked || st?.on ? `It is in the queue and ${does} by itself once it is free.` : `It is in the queue. Auto pick-up is off, so it does not ${start} by itself: press ${busy ? `"${askedText(busy, on)}"` : `${pressWord(t)} once it is free`}.`;
  if (t.asked) return `${busy ? `It was asked for and ${does} by itself after ${busy}.` : `It was asked for and ${does} by itself.`}${at}`;
  if (st?.listWaits) return `It is in the queue. What is picked up was changed, so it waits for Jira's new list and ${does} by itself only if it is in it. To test it now, press ${busy ? `"${askedText(busy, on)}"` : pressWord(t)}.`;
  return st?.on ? `It is in the queue and ${does} by itself when its turn comes.${at}` : `It is in the queue, but auto pick-up is off, so it does not ${start} by itself: press ${busy ? `"${askedText(busy, on)}"` : pressWord(t)}, or switch auto pick-up on.`;
}
// why a run stopped that the person did not pause: a limit of its own, or something it needs was gone; null for a pause
const CUT_SAYS = { true: 'Reached its limit', cost: 'Its limit could not be kept', phone: 'Its phone was lost', claude: 'Claude could not be reached' };
const cutSays = (t, low = false) => { const s = CUT_SAYS[t.limit || t.cutOff]; return !s ? null : low && !s.startsWith('Claude') ? s[0].toLowerCase() + s.slice(1) : s; };
// What the last run wrote down with its verdict: what it leaves to the person instead of asking, and what it decided itself
// (of the run the draft on the page came from; before there is one, of the last run)
const shownRun = (t) => { const id = FINISHED.includes(t.state) || t.state === 'posting' ? t.draft?.runId ?? t.draft?.prior?.draft?.runId : null; return id ? t.runs?.find((r) => r.id === id) : t.runs?.at(-1); };
const runList = (t, field, id, title) => { const l = shownRun(t)?.[field] ?? []; return l.length ? `<section class="s-answers" data-${id} aria-label="${title}"><h3>${title} · ${l.length}</h3><ul>${l.map((x) => `<li class="pw">${esc(x)}</li>`).join('')}</ul></section>` : ''; };
const decisionsHtml = (t) => runList(t, 'decisions', 'decisions', 'For you to decide'); const assumedHtml = (t) => runList(t, 'assumptions', 'assumed', 'Decided by the run');
// What Test Lab answered for the person (Settings → Permissions): question, answer and why, newest first
function answersHtml(t) {
  const l = (t.answers ?? []).filter((a) => Array.isArray(a?.list)).reverse(); if (!l.length) return ''; const n = l.reduce((k, a) => k + a.list.length, 0);
  return `<section class="s-answers" data-answers aria-label="Answered for you"><h3>Answered for you · ${n}</h3>${l.map((a) => a.list.map((x) => `<div class="pw">${esc(x.question)} → <b>${esc(x.answer)}</b> <span class="faint">${esc(ago(a.at))}</span></div>`).join('')).join('')}<div class="faint">Why: ${esc(l[0].why)}.</div></section>`;
}
const readyList = () => groupsOf(studio.status.tickets).find((g) => g.states[0] === 'awaiting-approval')?.tickets ?? [];
// What the coordinator asked for on this ticket: what waits, exactly as it would be sent, with its one button; then the record.
function requestsHtml(t) {
  const all = t.requests ?? []; if (!all.length) return ''; const wait = requestsWaiting(t); const past = all.filter((r) => !wait.includes(r)).reverse();
  const files = (r) => (r.attachments?.length ? `<div class="s-part">Attachments · ${r.attachments.length}</div>${r.attachments.map((a) => `<div title="${esc(a.path)}">${esc(a.name)}</div>`).join('')}` : '');
  const parts = (r) => (r.text != null ? 1 : 0) + (r.attachments?.length ?? 0) + (r.to ? 1 : 0);
  // refused today: said in the open; older ones are in the record
  const no = all.filter((r) => r.state === 'refused' && Date.now() - Date.parse(r.doneAt) < 864e5).slice(-3).reverse().map((r) => `<div class="s-warn" data-request-refused="${esc(r.id)}">Refused: ${r.unread ? 'a request of the coordinator' : `the coordinator asked to ${r.to ? `move this to "${esc(r.to)}"` : 'comment'}`}. ${esc(r.error)} ${(r.writes ?? []).some((w) => w.ok) ? `Sent before: ${esc(r.writes.filter((w) => w.ok).map((w) => w.name ?? w.kind).join(', '))}; nothing else is sent.` : 'Nothing was sent.'}</div>`).join('');
  const cards = wait.map((r) => { const gone = (r.writes ?? []).filter((w) => w.ok); const busy = r.state === 'sending' || isBusy(`req:${r.id}`, t.key);
    return `<section class="pin" data-request="${esc(r.id)}" tabindex="-1"><div class="pin-h"><span class="what">The coordinator asks to ${((w) => [w.comment ? 'comment on' : '', w.files ? 'attach files to' : '', w.move ? 'move' : ''].filter(Boolean).join(' and '))(stillAsked(r))} ${esc(t.key)}</span><span class="aside">nothing is sent until you press the button</span><span class="fp" title="What you approve is exactly what is sent">${shortSha(r.sha).replace('draft', 'request')}</span></div>
      <div class="s-draft">${[...(r.hold ?? []), r.error].filter(Boolean).map((h) => `<div class="s-warn" data-request-hold>${esc(h)}</div>`).join('')}${r.notNow ? `<div class="dim" data-request-later>${esc(r.notNow)}</div>` : ''}${gone.length ? `<div class="dim">Already sent: ${esc(gone.map((w) => w.name ?? w.kind).join(', '))}. The button sends the rest.</div>` : ''}
      ${r.text != null ? `${safeHtml(r.text, { jira: true, cls: 's-preview', attrs: 'data-request-text aria-label="The comment as Jira will show it"' })}${files(r)}` : ''}${r.to ? `<div>${r.text != null ? 'then ' : ''}moves from <b>${esc(r.from)}</b> to <b>${esc(r.to)}</b></div>` : ''}
      <div class="faint">asked by the coordinator ${esc(ago(r.takenAt))}</div>
      <div class="frow2"><button class="btn primary" data-s="request-yes" data-id="${esc(r.id)}" ${busy ? 'disabled' : r.notNow ? `disabled title="${esc(r.notNow)}"` : ''}>${busy ? 'sending…' : gone.length && gone.length < parts(r) ? (r.to && gone.length === parts(r) - 1 ? `Move to ${esc(r.to)}` : 'Send the rest') : r.action === 'move' ? `Move to ${esc(r.to)}` : r.action === 'both' ? `Post comment, move to ${esc(r.to)}` : 'Post comment'}</button><button class="btn" data-s="request-no" data-id="${esc(r.id)}" ${busy ? 'disabled' : ''}>${r.action === 'move' || (r.to && gone.some((w) => w.kind === 'comment')) ? "Don't move" : "Don't post"}</button></div></div></section>`; }).join('');
  const record = past.length ? `<details class="posted-fold" data-requests-past data-keep="requests:${esc(t.key)}"${studio.kept[`requests:${t.key}`] ? ' open' : ''}><summary><span class="dim">Asked by the coordinator · ${past.length}</span></summary>${past.map((r) => `<div class="pw" data-request-past="${esc(r.id)}">${r.state === 'done' ? '✓' : '✗'} ${r.action === 'move' ? '' : 'comment'}${r.action === 'both' ? ', then ' : ''}${r.to ? `move from "${esc(r.from)}" to "${esc(r.to)}"` : ''} · ${esc(new Date(r.doneAt).toLocaleString())} · <span class="faint">asked by the coordinator, ${esc(r.state === 'done' ? r.how : r.state === 'refused' ? `refused: ${r.error}${(r.writes ?? []).some((w) => w.ok) ? ` Sent before: ${r.writes.filter((w) => w.ok).map((w) => w.name ?? w.kind).join(', ')}.` : ''}` : (r.writes ?? []).some((w) => w.ok) ? `you said no to the rest; sent before: ${r.writes.filter((w) => w.ok).map((w) => w.name ?? w.kind).join(', ')}` : postRecord.triedParts(r.draft).length ? `you said no; not known whether it arrived before: ${postRecord.words(postRecord.triedParts(r.draft))}` : 'you said no: not sent')}</span>${r.url ? ` · <a class="jira" data-href="${esc(r.url)}">open</a>` : ''}${r.text ? `${safeHtml(r.text, { jira: true })}${files(r)}` : ''}</div>`).join('')}</details>` : '';
  return cards + no + record;
}
function overviewHtml(t, active, canRun) {
  const d = t.draft;
  const never = t.state === 'queued' && !t.deferred?.resume && (noAchilles(t) || (t.deferred?.never === 'achilles' && t.deferred.reason)); // (one that goes on keeps the Achilles it has)
  const waits = studio.status?.asking === t.key ? `<div class="dim" data-asking role="status">${studio.status.oldStop ? 'Waiting for an earlier stop to end. This run goes on after that, in half a minute at most.' : 'Your team\'s check is asked whether this run may start. It starts as soon as the check says yes.'}</div>` : never ? `<div class="g warn s-msg" id="no-achilles" data-deferred style="width:auto;text-align:left" role="status">Not tested: ${esc(never)}${/[.!?]$/.test(never) ? '' : '. No run of this project starts until another version is chosen.'}<div class="frow2"><button type="button" class="btn primary" data-s="achilles-newest" title="This project then uses the newest Achilles for new runs, and the runs that were asked for start" ${isBusy('achilles') ? 'disabled' : ''}>Use the newest Achilles</button><button type="button" class="btn" data-act="needs" data-what="achilles">Choose a version…</button></div></div>`
    : waitsAll(t) ? waitsAll(t)
    : t.state === 'queued' && t.deferred?.cause ? `<div class="g warn s-msg" data-deferred data-cause="${esc(t.deferred.cause)}" style="width:auto;text-align:left">Waits: ${esc(t.deferred.reason.replace('press Run test on a ticket', `press ${pressWord(t)}`))}${waitsForPress(t) ? ` ${pressSays(t)}` : waitsForPlace(t) ? ` ${placeFirst(t, t.deferred.resume ? 'continues where it stopped' : 'starts', ' and that is over')}` : t.deferred.held ? '' : ` It ${t.deferred.resume ? 'continues where it stopped' : 'starts by itself'} when that is over.`}${t.place > 1 ? ` It is ${nth(t.place)} in the queue.` : ''}</div>`
    : t.deferred && !studio.status?.quiet && Date.parse(t.deferred.until) > Date.now() ? `<div class="g warn s-msg" data-deferred style="width:auto;text-align:left">Waits: ${esc(t.deferred.reason)}${/[.!?]$/.test(t.deferred.reason) ? '' : '.'} ${t.state === 'queued' && waitsForPress(t) ? pressSays(t) : studio.status.auto?.on ? 'Press ▶ to ask now.' : `Tried again ${esc(new Date(t.deferred.until).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}, or press ▶ to ask now.`}</div>`
    : t.state === 'queued' && studio.status?.noEngine && !t.decide ? '<div class="g warn s-msg" data-deferred style="width:auto;text-align:left">Waits: no run starts until you choose in Settings → App what runs use.</div>'
    : t.state === 'queued' && studio.status?.notConfirmed ? `<div class="g warn s-msg" data-deferred style="width:auto;text-align:left">Waits: no run starts in this project, because ${esc(studio.status.notConfirmed)}.</div>`
    : t.state === 'queued' && studio.status?.limit && (!studio.status.auto?.on || (t.asked && t.pressed)) && !waitsForPress(t) && !t.needsOk && !t.decide ? `<div class="g warn s-msg" data-deferred data-cause="limit" style="width:auto;text-align:left">Waits: ${esc(waitsForPlace(t) ? limitWords(studio.status.limit.text) : studio.status.limit.text)}${waitsForPlace(t) ? ` ${placeFirst(t, 'starts', ' and that is over')}` : ''}</div>`
    : (t.state === 'queued' || t.deferred) && studio.status?.quiet ? `<div class="g warn s-msg" data-deferred style="width:auto;text-align:left">Waits: ${esc(studio.status.quiet.text)}. No run starts before that.${esc(quietThen(t))}${t.deferred && !t.deferred.quiet && t.deferred.reason && !/^quiet hours until /.test(t.deferred.reason) ? ` It is tried again then; the last try said: ${esc(t.deferred.reason)}` : ''}</div>` : '';
  const elsewhere = t.otherSite && t.state !== 'awaiting-approval' ? `<div class="g warn s-msg" data-other-site role="status" style="width:auto;text-align:left">${esc(t.otherSite)}</div>` : ''; // (a draft says it among its reasons)
  const extra = elsewhere && !active ? '' : waits && (t.state === 'queued' || t.rerunAsked || studio.status?.asking === t.key) ? waits : t.state === 'queued' && !t.needsOk && !t.decide ? `<div class="dim" id="queued-says">${t.runs?.length ? '' : 'Not run yet. '}${esc(queuedSays(t))}</div>`
    : t.stopping ? `<div data-stopping role="status"><span class="g run">●</span> ${t.stopping === 'pause' ? 'Pausing' : 'Stopping'}: ${t.runs?.at(-1)?.job ? 'Claude Code is ending its session.' : `Claude Code is still starting its session. It is ended as soon as it is there${t.stopping === 'pause' ? '' : ', and nothing is tested'}.`}</div>`
    : active && t.state !== 'needs-you' && studio.status?.silent ? `<div id="run-silent"><span class="g warn">●</span> Not known how it is doing: Claude Code does not answer. <a data-s="pane" data-pane="activity">activity ›</a> <a data-s="open-session" data-key="${esc(t.key)}">open its session ›</a></div>`
    : active && t.state !== 'needs-you' ? `<div><span class="g run">●</span> Running in a Claude Code session of its own <a data-s="pane" data-pane="activity">activity ›</a> <a data-s="open-session" data-key="${esc(t.key)}">open its session ›</a></div>` : '';
  // a start you pressed that Test Lab was closed on, for as long as the ticket is as it was then
  const lost = !active && studio.status?.asking !== t.key && t.startLost?.state === t.state ? `<div class="g warn s-msg" data-start-lost role="status" style="width:auto;text-align:left">${t.startLost.resume ? 'You continued this run' : 'You started this ticket'} ${esc(ago(t.startLost.at))}, but Test Lab was closed before it ${t.startLost.resume ? 'went on' : 'began'}, so ${t.startLost.resume ? 'it did not go on' : 'no run came of it'}.</div>` : '';
  const pin = earlierDraftHtml(t) + pinHtml(t, active); // what happened to the draft comes first: it is not below the fold
  const outcome = d?.text && t.state !== 'awaiting-approval' ? `<section class="s-outcome" id="s-outcome" aria-labelledby="s-outcome-h"><h3 id="s-outcome-h">Outcome</h3>${safeHtml(outcomeText(d), { jira: true })}${cutsHtml(d)}</section>` : t.state !== 'awaiting-approval' ? cutsHtml(d) : '';
  const pubs = (t.runs ?? []).flatMap((r) => r.published ?? []); const over = (t.runs ?? []).reduce((n, r) => n + (r.over?.length ?? 0), 0); const published = pubs.length ? `<section class="s-gate" data-published><b>Published for this ticket's runs</b>${pubs.map((p) => `<div>${p.state === 'done' ? `✓ ${esc(p.text)}${p.url ? ` <a class="jira" data-href="${esc(p.url)}">open</a>` : ''}` : p.state === 'working' ? `<span class="dim">${esc(p.asked)}…</span>` : `<span class="g fail" style="width:auto">${p.state === 'unsure' ? '? may have been published' : '✗ not published'}: ${esc(p.asked)}:</span> <span class="dim">${esc(p.reason)}</span>`}</div>`).join('')}${over ? `<div><span class="g fail" style="width:auto">✗ not published:</span> <span class="dim">${over} more request${over === 1 ? '' : 's'} past the limit of one run</span></div>` : ''}</section>` : '';
  // after a post: the next draft, with the keyboard on it; the page itself stays, so the person sees that it went out
  const next = studio.next === t.key && t.state === 'posted' ? nextOf(readyList(), null) : null;
  const line = next ? `<button type="button" class="s-nextd" data-s="next-draft" data-key="${esc(next.key)}">${esc(t.key)} posted · next: <b>${esc(next.key)}</b> ›</button>` : '';
  return `${line}${elsewhere}${runRowHtml(t, active, canRun)}${requestsHtml(t)}${unknownHtml(t)}${keptHtml(t)}${staysHtml(t)}${pin}${published}${shelvedHtml(t)}${lost}${extra}${t.otherSite ? '' : limitStops(t)}${outcome ? '' : ticketTextHtml(t)}
    ${!pin && t.error && !(t.otherSite && t.state === 'queued') ? `<div class="g fail s-msg">${esc(t.error)}</div>` : ''}${decisionsHtml(t)}${answersHtml(t)}${assumedHtml(t)}
    ${outcome}${unsentHtml(t)}${outcome ? ticketTextHtml(t) : ''}${loopRecordHtml(ddOf(t))}`; // what came of it first, then the ticket's own text
}
// A ticket in the loop's lanes that no project has in its list: the same ticket page, read-only (no runs or posts
// here; those belong to a project). Esc or "back" returns to where it was opened from.
const FOREIGN_TABS = [['overview', 'Overview'], ['scenarios', 'Scenarios'], ['evidence', 'Evidence'], ['bugs', 'Bugs'], ['docs', 'Docs']];
// owner: the project its Jira project belongs to, when there is one (and the ticket is not in its list)
function openForeignTicket(it, owner = null) { const from = studio.foreign ? studio.foreign.from : studio.view === 'loop' ? focusMark($('#studio')) : null; studio.foreign = { from, key: it.ticket, title: it.ticketTitle ?? (it.subtask ? '' : it.title) ?? '', status: it.event?.status ?? null, lane: it.lane, owner: owner?.id ?? null }; studio.pane = 'overview'; studio.open = true; renderStudio(); readShown(); if (typeof renderSwitcher === 'function') renderSwitcher(); }
function foreignHtml() {
  const f = studio.foreign; const t = { key: f.key, summary: f.title }; const owner = studio.data?.projects.find((p) => p.id === f.owner) ?? null; const site = owner?.jira.site ?? state.model?.jiraSite ?? null;
  const tab = FOREIGN_TABS.some(([id]) => id === studio.pane) ? studio.pane : 'overview';
  if (studio.det?.key !== f.key) fetchDet(f.key);
  const dd = studio.det?.key === f.key ? studio.det.d : null;
  const tabBtn = ([id, name]) => `<button role="tab" id="s-tab-${id}" aria-controls="s-panel" aria-selected="${tab === id}" tabindex="${tab === id ? 0 : -1}" data-tab="${id}" data-s="pane" data-pane="${id}" class="${tab === id ? 'on' : ''}">${name}</button>`;
  const body = tab === 'overview' ? `<div class="s-note">${esc(dd?.summary ?? f.title ?? '')}<div class="dim">Test Lab follows this ticket in the loop's lanes. ${owner ? `${esc(owner.name)} does not have it in its ticket list. To run it there, search for its key in that list.` : 'To run, post or ask about it, add its Jira project as a project.'}</div></div>${loopRecordHtml(dd)}`
    : tab === 'bugs' ? (dd?.bugs?.length || dd?.reworks?.length ? tabBugs(dd) : '<div class="dim">No bugs recorded.</div>') : detPanel(tab, t);
  return `<div class="s-ticket-page s-pane s-foreign"><div class="s-thead"><button type="button" class="btn" data-s="foreign-back" aria-label="Back">← back</button> ${site ? `<a class="jira" data-href="https://${esc(site)}/browse/${esc(f.key)}">${esc(f.key)}</a>` : `<span>${esc(f.key)}</span>`} <b>${esc(f.title)}</b>
      <div class="dim">${owner ? `Not in the ticket list of ${esc(owner.name)}` : 'No project runs this ticket'}${f.status ? ` · Jira status ${esc(f.status)}` : ''}${laneLinkHtml(f.key)}</div></div>
    <div class="tabrow"><div class="tabs" role="tablist" aria-label="${esc(f.key)}">${FOREIGN_TABS.map(tabBtn).join('')}</div></div>
    <div role="tabpanel" id="s-panel" class="s-panel" aria-labelledby="s-tab-${tab}" tabindex="0">${body}</div></div>`;
}
// nothing chosen: the next step, in words, until the project has had its first run
const emptyPaneHtml = () => `<b class="s-next">Pick a ticket on the left and press Run test.</b><p>Test Lab tests it here on this computer and asks you when it needs something. Then it drafts what to post. ${esc(thenSays())}</p>`;
// Nothing chosen: what waits for the person, what runs, and what was done since yesterday morning, each a click away
const agoOf = (t) => t.posted?.at ?? t.runs?.at(-1)?.endedAt ?? null;
const askRow = (x) => `<button type="button" class="s-nowrow" ${x.at}><b>${esc(x.who)}</b><span class="sum">${esc(x.says)}</span><span class="dim">${esc(x.go)}</span></button>`;
function nowHtml(tickets) {
  const y = new Date(); y.setHours(0, 0, 0, 0); y.setDate(y.getDate() - 1); const since = y.getTime();
  // the header's numbers and the list's groups, in the list's order: what is counted there is counted the same here
  const asks = projectAsks(); const groups = groupsOf(tickets); const of = (...names) => groups.filter((g) => names.includes(g.states[0])).flatMap((g) => g.tickets);
  const row = (say) => (t) => `<button type="button" class="s-nowrow" data-s="select" data-key="${esc(t.key)}"><b>${esc(t.key)}</b><span class="sum">${esc(t.summary)}</span><span class="dim">${esc(say(t))}</span></button>`; const rows = (l, say) => l.map(row(say));
  const wants = askingFirst(tickets).flatMap((t) => requestsWaiting(t).map((r) => row(() => wantsText(r).replace(/^The coordinator asks to /, ''))(t)));
  const waiting = [['first', 'Before the tickets', asks.filter((x) => !x.count).map(askRow)], // (these have a place of their own in the header, without a number)
    ['needs', 'Needs you', [...asks.filter((x) => x.count).map(askRow), ...rows(of('needs-you'), stateLabel)]], ['failed', 'Posting failed', [...rows(of('posting failed'), stateLabel), ...rows(tickets.filter((t) => leftOver(t) && groupOf(t) !== 'posting failed'), (t) => `${stateLabel(t)}, part of an earlier post is open`)]], ['maybe', 'May have arrived', rows(of('may have arrived'), (t) => reasonOf(t).replace(/^It may be there: /, ''))],
    ['held', "Held by the team's check", rows(of('stopped by the check', 'look first'), stateLabel)], ['ready', 'Ready to post', rows(of('awaiting-approval'), (t) => agoShort(sinceOf(t)))], ['requests', 'The coordinator asks', wants]].filter(([, , l]) => l.length);
  const parts = [...(waiting.length ? waiting : [['needs', 'Needs you', [], 'Nothing waits for you.']]),
    ['running', 'Running', rows(of('running'), (t) => agoShort(t.runs?.at(-1)?.startedAt).replace(/^(.*) ago$/, 'started $1 ago')), 'Nothing is running.'], ['posting', 'Posting', rows(of('posting'), () => 'its results go out now')],
    // no question, so the header does not count them as one; a run at rest goes on only when the person says so
    ['paused', 'Paused', rows(of('paused'), (t) => cutSays(t, true) ?? 'paused')], ['didnt', "Didn't finish", rows(of('failed'), (t) => (t.state === 'stopped' ? 'stopped by you' : agoShort(agoOf(t))))],
    ['done', 'Done since yesterday', rows([...of('posted'), ...of('rejected')].filter((t) => Date.parse(agoOf(t)) >= since).sort((x, z) => String(agoOf(z)).localeCompare(String(agoOf(x)))), (t) => `${STATE_LABEL[t.state]} ${agoShort(agoOf(t))}`), 'Nothing was finished since yesterday.']];
  return `<div class="s-now">${parts.filter(([, , l, none]) => none || l.length).map(([id, title, l, none]) => `<section data-now="${id}"><h3>${title}${l.length ? ` <span class="n">${l.length}</span>` : ''}</h3>${l.length ? `${l.slice(0, 6).join('')}${l.length > 6 ? `<div class="dim">and ${l.length - 6} more in the list</div>` : ''}` : `<div class="dim">${none}</div>`}</section>`).join('')}</div>`;
}
function ticketPane() {
  const t = ticket(); const p = project();
  const asks = t ? [] : projectAsks(); if (!t) studio.asksDrawn = JSON.stringify(asks); // (what the page says now: drawn again only when that changes)
  if (!t && studio.status?.tickets.some((x) => x.runs?.length || waitsForMe(x))) return nowHtml(studio.status.tickets);
  // nothing ran yet, or the list is empty: what the whole project waits for still comes first
  if (!t) return `${asks.length ? `<div class="s-now">${[['first', 'Before the tickets', asks.filter((x) => !x.count)], ['needs', 'Needs you', asks.filter((x) => x.count)]].filter(([, , l]) => l.length).map(([id, title, l]) => `<section data-now="${id}"><h3>${title} <span class="n">${l.length}</span></h3>${l.map(askRow).join('')}</section>`).join('')}</div>` : ''}<div class="s-empty dim">${studio.status?.tickets.length ? emptyPaneHtml() : studio.status?.lastError ? 'Jira could not be read, so there is nothing to show yet. See above.' : `${!studio.status?.lastPoll ? 'Jira was not checked yet for this project, so its tickets are not here yet.' : p.workflow.jql ? 'No ticket matches your pickup query yet.' : `No ${esc(p.workflow.types.length ? p.workflow.types.join(' or ') : 'ticket')} is waiting in ${p.workflow.trigger.map((s) => `"${esc(s)}"`).join(' or ')} yet.`}${studio.status?.lastPoll && p.workflow.types.length && !p.workflow.jql ? ' Other ticket types are not picked up.' : ''} Test Lab checks Jira every ${esc(p.workflow.pollMinutes)} minutes while auto pick-up is on.<p><button type="button" class="btn" data-s="poll" ${isBusy('poll') ? 'disabled' : ''}>${isBusy('poll') ? 'Checking Jira…' : 'Check Jira now'}</button></p>`}</div>`;
  const active = studio.status.active?.key === t.key ? studio.status.active : null;
  const canRun = canRunNow(t);
  const tab = TICKET_TABS.some(([id]) => id === studio.pane) ? studio.pane : 'overview';
  const mark = overviewMark(t, active);
  { const now = `${t.key}:${t.state}:${t.runs?.at(-1)?.id ?? ''}:${t.runs?.at(-1)?.endedAt ?? ''}`; // read again when a run began or ended: the tabs' counts are of its files
    if (studio.detLoading !== t.key && (studio.det?.key !== t.key || studio.detOf !== now)) { studio.detOf = now; fetchDet(t.key, true); } }
  const dd = studio.det?.key === t.key ? studio.det.d : null; const bugs = bugsOf(t, dd);
  const count = { bugs: bugs.length, scenarios: dd?.scenarios?.length ?? 0, evidence: sentFiles(t, dd)?.reduce((n, f) => n + f.times, 0) ?? evidenceOf(dd).length + subEvidence(dd).reduce((n, [, fs]) => n + fs.length, 0) }; // (every file the tab lists, a log too)
  const tabBtn = ([id, name]) => {
    const m = id === 'overview' ? mark : null; const n = count[id];
    const label = name + (n ? `, ${n}` : '') + (m ? `, ${m[2]}` : '');
    return `<button role="tab" id="s-tab-${id}" aria-controls="s-panel" aria-selected="${tab === id}" tabindex="${tab === id ? 0 : -1}" aria-label="${esc(label)}" data-tab="${id}" data-s="pane" data-pane="${id}" class="${tab === id ? 'on' : ''}">${name}${n ? `<span class="n" aria-hidden="true">${esc(n)}</span>` : ''}${m ? `<span class="mk ${m[0]}" aria-hidden="true">${m[1]}</span>` : ''}</button>`;
  };
  const body = tab === 'overview' ? overviewHtml(t, active, canRun)
    : tab === 'activity' ? (studio.showTools ? `<div class="s-log">${studio.events.length ? stepsHtml2(t, active, true) : '<div class="dim">No run yet.</div>'}</div>` : stepsHtml2(t, active))
      + (sessionRun(t) ? `<div class="s-say dim">${active ? 'To tell it something, or to answer it:' : 'To ask it about this run:'} <a data-s="open-session" data-key="${esc(t.key)}">open its session ›</a></div>` : '')
    : tab === 'bugs' ? bugsHtml(t, bugs)
    : detPanel(tab, t);
  return `<div class="s-thead"><a class="jira" data-href="${esc(browse(t.key, t.site))}">${esc(t.key)}</a> <b>${esc(t.summary)}</b>
      <div class="dim"><span class="g ${dotOf(t)}">●</span> <span data-state="${esc(t.state)}"${ticketTip(t) ? ` title="${esc(ticketTip(t))}"` : ''}>${esc(stateLabel(t))}</span> · ${esc(t.type ?? '')} · ${t.statusOld ? `was "${esc(t.status ?? '?')}" in Jira when it was last seen there` : `Jira status ${esc(t.status ?? '?')}`}${t.assignee ? ` · ${esc(t.assignee)}` : ''}${t.cost ? ` · $${Number(t.cost).toFixed(2)}` : ''}${laneLinkHtml(t.key)}</div></div>
    <div class="tabrow"><div class="tabs" role="tablist" aria-label="${esc(t.key)}">${TICKET_TABS.map(tabBtn).join('')}</div><span class="grow"></span>${tab === 'activity' ? `<button class="btn" data-s="tools" aria-pressed="${!!studio.showTools}" title="The run's own lines: which expert did what, and the commands">${studio.showTools ? 'hide' : 'show'} details</button>` : ''}</div>
    <div role="tabpanel" id="s-panel" class="s-panel" aria-labelledby="s-tab-${tab}" tabindex="0">${body}</div>`;
}
// One defect to file: its summary and body are the owner's to edit before approving; one the coordinator
// proposed says so, with the evidence that goes on it.
function defectHtml(t, x, i) {
  const e = studio.defectEdits[bugAt(x.uid)]; const id = `bug-body:${t.key}:${x.uid}`; // (one with something typed starts open; folded by the person it stays folded)
  const where = `bug${x.parent ? ` under ${esc(x.parent)}` : x.link ? `, linked to ${esc(t.key)} (${esc(x.link)})` : ''}${x.labels?.length ? ` · ${esc(x.labels.join(', '))}` : ''}`;
  const origin = x.origin && x.origin !== 'unknown' ? ` · ${esc(x.origin)}` : '';
  const sev = x.severity ? `${sevChip(x.severity)} ` : '';
  return `<div class="s-item s-defect" data-defect="${i}" data-uid="${esc(x.uid)}" data-of="${esc(typedId(studio.pid, t.key))}"><span class="grow">${x.by === 'assistant' ? '<span class="chip info" title="The coordinator proposed this bug; it waits for your approval">proposed by the coordinator</span> ' : ''}${sev}<input type="text" class="s-dsum" data-defect-summary="${i}" value="${esc(e?.summary ?? x.summary)}" spellcheck="true" aria-label="Summary of the bug">
    <div class="faint">${where}${origin}${x.edited || e ? ' · edited' : ''}</div>
    ${x.hold ? `<div class="g warn" style="width:auto">${esc(x.hold)}</div>` : ''}${notSavedHtml(t, x.uid)}
    ${x.attachments?.length ? `<div class="faint">evidence on the new issue:</div>${defectAttachments(x, i)}` : ''}${leftOff(x.unattached, x.uid)}
    <details data-keep="${esc(id)}"${studio.kept[id] ?? !!e ? ' open' : ''}><summary class="faint">body</summary><textarea data-defect-body="${i}" rows="10" spellcheck="true">${esc(e?.body ?? x.body)}</textarea><div class="faint">as Jira will show it:</div>${safeHtml(e?.body ?? x.body, { jira: true, cls: 's-preview', attrs: `data-defect-preview="${i}"` })}</details></span><span class="s-dacts"><span class="faint">${hasBug(t, x) ? `left out: ${hasBug(t, x).key ? `it is ${esc(hasBug(t, x).key)}` : 'it is in Jira'}. To file it all the same, tick it in the question before posting` : 'filed with the post'}</span><button class="btn" data-s="drop-defect" data-i="${i}" data-uid="${esc(x.uid)}" title="Leave this bug out: it is not filed. It stays listed with restore until the draft is posted or closed.">don't file</button></span></div>`;
}
// one bug's evidence: pictures and videos as thumbnails, other files as rows
function defectAttachments(x, i) {
  const all = x.attachments.map((a, j) => ({ ...a, j, kind: attKind(a.name) }));
  mediaList(`s-defect:${i}`, all.map((a) => ({ path: a.path, name: a.name, size: a.size, kind: a.kind })));
  const drop = (a) => `<button class="btn" data-s="drop-defect-attachment" data-i="${i}" data-j="${a.j}" data-uid="${esc(x.uid)}" data-path="${esc(a.path)}" aria-label="Don't attach ${esc(a.name)}">don't attach</button>`;
  const media = all.filter((a) => a.kind !== 'file'); const rest = all.filter((a) => a.kind === 'file');
  return `${media.length ? `<div class="egrid s-atts">${media.map((a) => `<div class="etile on">${tile(`s-defect:${i}`, a.j, a)}${drop(a)}</div>`).join('')}</div>` : ''}
    ${rest.map((a) => `<div class="s-item s-devi"><span><button type="button" class="link-btn" data-s="view-defect-attachment" data-i="${i}" data-j="${a.j}" title="Open ${esc(a.name)}">${esc(a.name)}</button> <span class="faint">${Math.max(1, Math.round(a.size / 1024))} KB</span></span>${drop(a)}</div>`).join('')}`;
}
const sevChip = (v) => v ? `<span class="chip sev ${v === 'critical' || v === 'high' ? 'fail' : v === 'medium' ? 'warn' : ''}" title="Severity">${esc(v)}</span>` : '';
// the draft's attachments: pictures and videos as the Evidence tab's thumbnails, other files as rows; each opens the viewer
const attKind = (n) => { const ext = String(n).split('.').pop().toLowerCase(); return ['mp4', 'webm', 'mov'].includes(ext) ? 'video' : ['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext) ? 'image' : 'file'; };
// what the person took off the comment or off one bug: listed there until the post, with the way back
const kb = (n) => `${Math.max(1, Math.round((n ?? 0) / 1024))} KB`;
const leftOff = (list, uid = null) => (list ?? []).map((x) => `<div class="s-item s-dropped" data-left-off><span class="grow faint">${esc(x.name)} <span class="faint">${kb(x.size)}</span></span><span class="faint">Not attached</span><button type="button" class="btn" data-s="${uid ? 'attach-to-defect' : 'attach-file'}"${uid ? ` data-uid="${esc(uid)}"` : ''} data-path="${esc(x.path)}" aria-label="Attach ${esc(x.name)}">attach</button></div>`).join('');
function draftAttachments(d) {
  const all = d.attachments.map((x, i) => ({ ...x, i, kind: attKind(x.name) }));
  mediaList('s-draft:att', all.map((x) => ({ path: x.path, name: x.name, size: x.size, kind: x.kind })));
  const drop = (x) => `<button class="btn" data-s="drop-attachment" data-i="${x.i}" data-path="${esc(x.path)}" aria-label="Don't attach ${esc(x.name)}">don't attach</button>`;
  const media = all.filter((x) => x.kind !== 'file'); const rest = all.filter((x) => x.kind === 'file');
  return `${media.length ? `<div class="egrid s-atts">${media.map((x) => `<div class="etile on">${tile('s-draft:att', x.i, x)}${drop(x)}</div>`).join('')}</div>` : ''}
    ${rest.map((x) => `<div class="s-item"><span><button type="button" class="link-btn" data-s="view-attachment" data-i="${x.i}" title="Open ${esc(x.name)}">${esc(x.name)}</button> <span class="faint">${Math.max(1, Math.round(x.size / 1024))} KB</span></span>${drop(x)}</div>`).join('')}`;
}
// Everything one approval sends, laid out so the person sees each write before it happens.
// The one button that posts says what it sends, counted from the draft the post gate checks.
// a bug the ticket has already is left out of the post unless it is ticked in the question before it
const hasBug = (t, x) => (t.has ?? []).find((h) => h.id === `bug:${x.summary}`);
const freshOf = (t, d = t.draft) => ({ ...d, defects: (d.defects ?? []).filter((x) => !hasBug(t, x)) });
function postLabel(d) {
  const n = d.defects?.length ?? 0; const files = d.attachments?.length ?? 0; const parts = [];
  if (d.text != null) parts.push(`post comment${files ? ` + ${files} file${files === 1 ? '' : 's'}` : ''}`); else if (files) parts.push(`attach ${files} file${files === 1 ? '' : 's'}`);
  if (n) parts.push(`file ${n} bug${n === 1 ? '' : 's'}`);
  if (d.move) parts.push(`move to ${d.move}`);
  if (d.pr) parts.push('comment on the pull request');
  const s = parts.join(', ') || 'mark done';
  return s[0].toUpperCase() + s.slice(1);
}
// what is typed in the comment stays with this draft through every redraw, until it is saved into it
// and with its project: two projects can have the same ticket, each with its own draft of it
const editKey = (t, pid = studio.pid) => `${pid}:${t.key}:${t.draft?.at ?? ''}${t.draft?.gate?.textAt ?? ''}`; // (text the team's check wrote is not covered by what was typed before)
const shortSha = (x) => `draft ${String(x ?? '').slice(0, 4)}·${String(x ?? '').slice(4, 8)}`;
// What the confirm lists: every write of the post, in its order, with the fingerprint the post checks
const KEPT_TOO = 'If you post it like this, it is sent as text. As long as it stands here, it is also kept in Test Lab\'s files on this computer.';
// again: what is ticked of the parts the ticket has already. The others are left out
function postGoesHtml(t, d, again) {
  const has = t.has ?? []; const had = (id) => has.some((h) => h.id === id) && !again.has(id);
  const files = (d.attachments ?? []).filter((a) => !had(`file:${a.path}`)).length; const text = d.text != null && !had('comment'); const fresh = (d.defects ?? []).filter((x) => !had(`bug:${x.summary}`));
  const bugs = fresh.length;
  const items = [...fresh.map((x) => `File bug: ${x.summary}${/ in Jira, as you said\./.test(x.hold ?? '') && !x.secret ? ` (look first: ${x.hold})` : ''}`), // the bugs first: the comment names their keys
    text ? `Comment on ${t.key}${files ? ` with ${files} file${files === 1 ? '' : 's'}` : ''}${bugs ? ", naming the new bugs' keys" : ''}` : files ? `Attach ${files} file${files === 1 ? '' : 's'} to ${t.key}` : null, d.move && !had('move') ? `Move ${t.key} to ${d.move}` : null, d.pr && !had('pr') ? `Comment on ${d.pr.url}` : null].filter(Boolean);
  return `<div class="dim">${!items.length ? `Nothing goes to Jira (${shortSha(d.sha)}):` : `${d.pr && !had('pr') ? (items.length === 1 ? 'This goes to GitHub, and nothing to Jira,' : 'These go to Jira, and the comment on the pull request to GitHub,') : 'These go to Jira'} exactly as shown (${shortSha(d.sha)}):`}</div>
    ${items.length ? `<ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : `<div>Nothing ${has.length ? 'new ' : ''}is sent; ${esc(t.key)} is marked done.</div>`}${bugs && !text && (had('comment') || postRecord.sentOf(t, d).some((w) => w.kind === 'comment')) ? `<div class="dim" data-confirm-unnamed>The comment is in Jira already and is not changed, so it does not name ${bugs === 1 ? 'this bug' : 'these bugs'}.</div>` : ''}`;
}
function confirmPostHtml(t, d, pid) {
  const has = t.has ?? [];
  const name = (h) => (h.kind === 'defect' ? `${h.key ? `Bug ${h.key}` : 'Bug, in Jira as you said'}: ${h.id.slice(4)}` : h.kind === 'comment' ? 'This comment' : h.kind === 'attachment' ? `The file ${h.id.split(/[\\/]/).at(-1)}` : h.kind === 'move' ? `The move to ${d.move}` : 'This pull-request comment');
  const dropped = (d.dropped ?? []).filter((x) => !x.unsure).length; const maybe = postRecord.draftParts(d).filter((w) => w.kind === 'defect' && postRecord.unknown(w)).length; const secrets = [...new Set([...(d.secrets ?? []), ...(d.defects ?? []).filter((x) => x.secret).map((x) => `A bug: ${x.hold}`)])];
  return `<h3>Post to ${esc(t.key)}?</h3>${ofProject(pid)}<div data-goes aria-live="polite">${postGoesHtml(t, d, new Set())}</div>${has.length ? `<div data-has><b>${esc(t.key)} has this already.</b> It is left out unless you tick it to send it again:${has.map((h) => `<label class="s-item"><input type="checkbox" data-again="${esc(h.id)}"> <span>${esc(name(h))}${h.at ? ` <span class="faint">sent ${esc(ago(h.at))}</span>` : ''}</span></label>`).join('')}</div>` : ''}${dropped ? `<div class="faint">Not filed: ${dropped} bug${dropped === 1 ? '' : 's'}</div>` : ''}${maybe ? `<div class="s-warn" data-confirm-maybe>${maybe === 1 ? 'A bug' : `${maybe} bugs`} of this draft may already be in Jira: no answer came. ${maybe === 1 ? 'It is' : 'They are'} not filed again, and stay${maybe === 1 ? 's' : ''} on the ticket until you say what is there.</div>` : ''}${postRecord.barred(d).map((w) => `<div class="s-warn" data-confirm-barred>${esc(t.key)} is not moved to ${esc(w.to)}: ${esc(w.error.replace(/^not moved: /, ''))}.</div>`).join('')}${secrets.length ? `<div data-confirm-secrets>${secrets.map((x) => `<div class="s-warn">⚠ ${esc(x)}</div>`).join('')}${t.canHide ? `<div>It is sent as text, and Test Lab keeps it in its files on this computer, also after the post. You can hide it first.</div>` : ''}</div>` : ''}${d.gate?.hold && !d.gate.stale ? `<div class="s-warn" data-confirm-hold>⚠ The check asks you to look first: ${esc(d.gate.hold)}</div>` : ''}`;
}
// Asks it. What is ticked goes into `again`, and the list above the boxes says at once what goes now. Its place is as high
// as it gets, with every box ticked or with all but the comment's (a line then says that the comment does not name the bugs):
// a line more would move the next box from under the pointer
function askPost(t, pid, again) {
  const asked = confirmDialog(confirmPostHtml(t, t.draft, pid), [['back', 'Back'], ...(t.canHide ? [['hide', 'Hide it (••••••)']] : []), ['post', t.has?.length ? 'Post' : postLabel(t.draft), 'primary']]);
  const goes = $('#overlay [data-goes]'); const draw = (ids) => { goes.innerHTML = postGoesHtml(t, t.draft, ids); return goes.offsetHeight; };
  if (t.has?.length) { const all = t.has.map((h) => h.id); goes.style.minHeight = `${Math.max(draw(new Set(all)), draw(new Set(all.filter((id) => id !== 'comment'))), draw(again))}px`; }
  for (const c of document.querySelectorAll('#overlay [data-again]')) c.onchange = () => { if (c.checked) again.add(c.dataset.again); else again.delete(c.dataset.again); draw(again); };
  return asked;
}
// what has gone out from this draft already: the bugs, then the rest, each saying whether anybody approved it
const unnamedSays = (w) => (w?.unnamed ? ' <span class="faint" data-unnamed>(filed after the comment, which does not name it)</span>' : '');
function doneHtml(t, d) {
  const filed = d.filed ?? []; const rest = postRecord.wentOf(t, d).filter((w) => w.kind !== 'defect' || !filed.some((f) => (w.key && f.key ? f.key === w.key : f.summary === w.title))); if (!filed.length && !rest.length) return '';
  const say = (w) => (w.kind === 'defect' ? `Bug ${w.key ? `${w.key} ` : ''}"${w.title}" is in Jira` : w.kind === 'comment' ? 'Comment posted' : w.kind === 'move' ? `Moved to ${w.to}` : w.kind === 'pr-comment' ? 'Pull-request comment posted' : `Attached ${w.name}`);
  const link = (url, text) => (url ? ` <a class="jira" data-href="${esc(url)}">${text}</a>` : '');
  return `<div class="s-done" data-done><div class="s-part">Already done · ${filed.length + rest.length}</div>
    ${filed.map((f) => `<div class="s-item s-filed"><span class="grow"><b>${esc(f.summary)}</b> <span class="faint">${esc(f.key ?? '')} · ${esc(f.auto ?? ((f.writes ?? []).some((w) => w.past) ? 'in Jira since an earlier post' : 'filed'))}${link(f.url, 'open in Jira')}</span>${unnamedSays((f.writes ?? []).find((w) => w.kind === 'defect'))}${(f.writes ?? []).filter((w) => !w.ok).map((w) => `<div class="g warn" style="width:auto">${esc(w.name ?? w.kind)}: ${esc(w.error)}</div>`).join('')}</span></div>`).join('')}
    ${rest.map((w) => `<div class="s-item"><span class="grow">${esc(say(w))} <span class="faint">${esc(w.auto ?? '')}${link(w.url, 'open in Jira')}</span></span></div>`).join('')}
    ${d.kept?.text ? `<details data-keep="done:${esc(t.key)}"${studio.kept[`done:${t.key}`] ? ' open' : ''}><summary class="faint">the comment as posted</summary><pre class="s-pre">${esc(d.kept.text)}</pre></details>` : ''}</div>`;
}
// the comment was cleared by hand: there is nothing to post with it, and that is said beside the button
const emptied = (t) => t.draft?.text != null && !String(studio.commentEdits?.[editKey(t)] ?? t.draft.text).trim();
// What the team's own check said about a draft: that it is reading it, what it stopped and why, what it changed
function gateHtml(t, d) {
  const g = d.gate; if (!studio.status?.gated && !g) return '';
  if (g?.checking) return `<div class="s-gate" data-gate="checking" role="status"><b>The team's check is reading this draft.</b> It can be posted in a moment.</div>`;
  const again = `<button type="button" class="btn" data-s="recheck" ${isBusy('recheck', studio.sel) ? 'disabled' : ''}>${isBusy('recheck', studio.sel) ? 'checking…' : 'Check again'}</button>`; const c = g?.changed ?? {};
  // (kept open through a redraw, which comes at any moment while someone reads it)
  const was = (what, x) => { const id = `gate:${studio.sel}:${what}`; return x ? `<details data-keep="${esc(id)}"${studio.kept[id] ? ' open' : ''}><summary class="faint">${what} before the check</summary><pre class="s-pre">${esc(x)}</pre></details>` : ''; };
  const ch = [c.text ? 'the comment' : null, (d.defects ?? []).some((x) => x.before) ? 'a bug' : null, c.pr ? 'the pull request comment' : null, c.files ? c.files.map((f) => `the file ${f.from} (now ${f.to})`).join(', ') : null, c.move ? `the move (${c.move.from ? `it was "${c.move.from}"` : 'there was none'})` : null].filter(Boolean);
  const changed = ch.length ? `<div>It changed ${esc(ch.join(', '))}. What is below is what would be sent.</div>${was('The comment', c.text?.before)}${(d.defects ?? []).map((x) => was(`"${esc(x.before?.summary ?? '')}"`, x.before && `${x.before.summary}\n\n${x.before.body}`)).join('')}${was('The pull request comment', c.pr?.before)}` : '';
  if (g?.blocked && !g.stale) return `<div class="s-gate bad" data-gate="blocked" role="alert"><b>The team's check stopped this draft. ${postRecord.wentOf(t, d).length ? 'The rest of it is not sent.' : 'Nothing of it was sent.'}</b><div>About ${esc(g.blocked.what)}: ${esc(g.blocked.why)}.</div>${g.blocked.lines?.length ? `<ul>${g.blocked.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}${changed}<div class="frow2">${again}<span class="dim">Posting asks again too, so correct the draft or the check first.</span></div></div>`;
  const notes = Object.values(g?.passed ?? {}).flatMap((x) => x.notes ?? []);
  return `<div class="s-gate" data-gate="${!g || g.stale ? 'later' : g.hold ? 'held' : 'passed'}">${!g ? "<b>The team's check has not read this draft.</b> It does when you post, before anything is sent." : g.stale ? "<b>This draft changed after the team's check.</b> What changed is checked when you post, before anything is sent." : g.hold ? `<b>The check asks you to look first:</b> ${esc(g.hold)}` : "<b>The team's check has no objection.</b>"}${notes.length ? `<ul>${notes.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}${changed}</div>`;
}
// the comment for the pull request goes to GitHub: shown as it is sent, to be written again or left out
function prHtml(t, d) {
  const at = editKey(t); const text = studio.prEdits?.[at] ?? d.pr.text;
  return `<div class="s-part">Pull request</div><div class="s-item s-pr"><span class="dim grow">${esc(d.pr.url)}</span><button class="btn" data-s="drop-pr" title="Nothing is written on the pull request. It stays here and can be put back.">leave it out</button></div><pre class="s-pre" id="s-pr-preview" aria-label="The comment as GitHub gets it">${esc(text)}</pre>
    <details class="s-edit" data-keep="edit-pr:${esc(t.key)}"${studio.kept[`edit-pr:${t.key}`] || !text.trim() ? ' open' : ''}><summary>Edit the pull-request comment</summary><textarea data-draft-pr data-for="${esc(at)}" ${d.gate?.checking ? 'readonly' : ''} rows="5" spellcheck="true" aria-label="Pull-request comment">${esc(text)}</textarea></details>${notSavedHtml(t, 'pr')}`;
}
// Jira could not say which pull request it is: the comment for it is kept, and the person looks again or leaves it out
const prWaitsHtml = (d) => `<div class="s-part">Pull request</div><div class="s-gate" data-pr-waits role="group" aria-label="The pull request is not known yet"><b>Jira could not say which pull request belongs to this ticket.</b> The run's comment for it is kept. Nothing of this draft is sent until Jira says, or you leave the comment out.<div class="frow2"><button type="button" class="btn" data-s="look-pr">Look again</button><button type="button" class="btn" data-s="drop-pr">Leave it out</button></div></div><pre class="s-pre" aria-label="The comment kept for the pull request">${esc(d.prWaits.text)}</pre>`;
// An earlier bug of the ticket got no answer from Jira: only the person can see whether it is there, and whether one of these is it
const asksHtml = (d) => (d.asks ?? []).map((x) => `<div class="s-gate" data-asks="${esc(x.id)}" role="group" aria-label="An earlier bug of this ticket"><b>An earlier bug of this ticket, "${esc(x.title)}", may already be in Jira.</b> No answer came when it was filed. Look there first${d.defects?.length ? '; until you say, nothing of this draft is sent, because one of its bugs may be the same' : ''}.<div class="frow2"><button type="button" class="btn" data-s="maybe-there" data-id="${esc(x.id)}">It is in Jira</button><button type="button" class="btn" data-s="maybe-not" data-id="${esc(x.id)}">It is not there</button></div></div>`).join('');
async function hideTyped(pid, key) { const r = await act('drop', () => S().hideTyped(pid, key), key, pid); if (r?.ok && studio.pid === pid && studio.sel === key) { $('#studio [data-s=approve]')?.focus({ preventScroll: true }); } return r; } // (never on to Post of another ticket that opened behind the question)
const mustSay = (d) => !!(d.asks?.length && d.defects?.length);
// what was too long to be kept whole: on the draft, and still when it went out by itself
const cutsHtml = (d) => (d?.cuts ?? []).map((w) => `<div class="s-warn" data-cut>${esc(w)}</div>`).join('');
function draftHtml(t, d) {
  const verdict = d.verdict === 'pass' ? '<span class="g pass">Passed.</span>' : d.verdict === 'fail' ? '<span class="g fail">Failed.</span>' : '<span class="g warn">Blocked.</span>';
  const nothing = d.text == null && !d.defects?.length && !d.move && !d.pr && !d.prWaits && !d.attachments?.length;
  const some = postRecord.wentOf(t, d).length > 0;
  const head = d.by === 'assistant' ? '<b>Proposed by the coordinator.</b>' : `<b>${verdict}</b>`;
  const bad = postFailed(t);
  return `${bad ? postFailedHtml(postRecord.draftParts(d), postLabel(freshOf(t, d)), failWhy(t), !nothing, true, !!(t.stageGone || t.stageUnsure)) : ''}<div class="pin-h"><span class="what">${some ? `Partly done; the rest waits for you` : bad ? `Still to post to ${esc(t.key)}` : gateWaits(t) === 'look first' ? 'Look at this first' : gateWaits(t) ? "Stopped by the team's check" : `Ready to post to ${esc(t.key)}`}</span><span class="aside">${some ? 'what waits below is sent only when you press the button' : 'nothing is sent until you press the button'}</span><span class="fp" title="What you approve is exactly what is sent">${shortSha(d.sha)}</span></div><div class="s-draft"${d.by === 'assistant' ? ' data-by="assistant"' : ''}>${head} ${esc(d.summary)} ${d.stageName ? `<span class="faint">· stage ${esc(d.stageName)}</span>` : ''}
    ${(d.warnings ?? []).map((w) => `<div class="s-warn">⚠ ${esc(w)}</div>`).join('')}
    ${cutsHtml(d)}${(d.notes ?? []).map((w) => `<div class="faint">${esc(w)}</div>`).join('')}
    ${doneHtml(t, d)}${t.error && !bad ? `<div class="g warn s-msg">${esc(t.error)}</div>` : ''}
    ${gateHtml(t, d)}
    ${(t.hold ?? []).map((w) => `<div class="s-warn s-hold" data-hold>${esc(w)}</div>`).join('')}
    ${t.canHide ? `<div class="s-gate" data-can-hide role="group" aria-label="What looks like a secret"><b>What looks like a secret stands in this draft.</b> ${KEPT_TOO}<div class="frow2"><button type="button" class="btn" data-s="hide-typed">Hide it (••••••)</button></div></div>` : ''}
    ${asksHtml(d)}
    ${some && !nothing ? '<div class="s-part">Waits for you</div>' : ''}<div class="dim">${nothing ? (some ? 'Nothing else waits; the button only marks it done.' : 'This stage posts nothing; posting only marks it done.') : `Posting sends what is below to ${esc(t.key)}${d.pr ? ' and to its pull request' : ''}, exactly as shown.`}</div>
    ${d.text != null ? `<div class="s-part">Comment</div>${safeHtml(studio.commentEdits?.[editKey(t)] ?? d.text, { jira: true, cls: 's-preview', attrs: 'id="s-preview" aria-label="The comment as Jira will show it"' })}<details class="s-edit" data-keep="edit:${esc(t.key)}"${studio.kept[`edit:${t.key}`] || emptied(t) ? ' open' : ''}><summary>Edit the comment</summary><textarea data-draft data-for="${esc(editKey(t))}" ${d.gate?.checking ? 'readonly' : ''} rows="9" spellcheck="true" aria-label="Comment">${esc(studio.commentEdits?.[editKey(t)] ?? d.text)}</textarea><div class="dim">**two stars** make bold, a line that starts with - is a bullet, # is a heading.</div></details>${notSavedHtml(t)}${d.defects?.length ? `<div class="faint">The keys of the new bugs are added at the end ("Bugs filed: …"), once Jira gives them.</div>` : ''}` : ''}
    ${d.dropped?.length ? `<div class="s-part">Not filed · ${d.dropped.length}</div>${d.dropped.map((x, j) => `<div class="s-item s-dropped"><span class="grow faint">${esc(x.summary)}${x.unsure ? '<div class="g warn" style="width:auto">This bug may already be in Jira: no answer came when it was filed. Look there first; restore it only if it is missing.</div>' : ''}</span><span class="faint">${x.unsure ? 'Set aside' : 'Not filed'}</span>${x.unsure ? `<button type="button" class="link-btn" data-s="maybe-there" data-id="${esc(postRecord.idOf(postRecord.lostBug(x.summary)))}">it is in Jira</button>` : ''}<span class="faint" aria-hidden="true">·</span><button class="link-btn" data-s="restore-defect" data-j="${j}" data-uid="${esc(x.uid)}" title="Put it back with the bugs filed with the post">restore</button></div>`).join('')}` : ''}
    ${d.defects?.length ? `<div class="s-part">Bugs · ${((n, all) => (n === all ? `${all} filed with the post` : `${n} filed with the post, ${all - n} left out`))(freshOf(t, d).defects.length, d.defects.length)}</div>${d.defects.map((x, i) => defectHtml(t, x, i)).join('')}`
      : d.bugs?.length && !d.filed?.length ? `<div class="dim">Bugs found: ${d.bugs.map((x) => `<b>${esc(x.title)}</b> ${sevChip(x.severity)}${x.build?.same === false ? ' <span class="chip warn" title="Confirmed on another build, not on the build under test">other build</span>' : ''}`).join(' · ')} <span class="faint">(reported in the comment)</span></div>` : ''}
    ${d.attachments?.length || d.unattached?.length ? `<div class="s-part">Attachments · ${d.attachments?.length ?? 0}</div>${d.attachments?.length ? draftAttachments(d) : ''}${leftOff(d.unattached)}` : ''}
    ${d.move || d.moveOffered ? `<div class="s-part">Status</div><label class="s-chk s-move"><input type="checkbox" data-draft-move ${d.move ? 'checked' : ''}> <span>Move ${esc(t.key)} to <b>${esc(d.move ?? d.moveOffered)}</b></span></label>${d.moveBarred && !d.move ? `<div class="g warn" data-barred style="width:auto">${esc(t.key)} is not moved: ${esc(d.moveBarred)}.</div>` : ''}` : ''}
    ${d.pr ? prHtml(t, d) : d.prWaits ? prWaitsHtml(d) : d.prDropped ? `<div class="s-part">Pull request</div><div class="s-item s-dropped"><span class="grow faint">Comment on ${esc(d.prDropped.url ?? 'the pull request')}</span><span class="faint">Left out</span><span class="faint" aria-hidden="true">·</span><button class="link-btn" data-s="restore-pr" title="Send it with the post after all">restore</button></div>` : ''}
    ${stageAskHtml(t)}
    <div class="frow2 s-postrow"><button class="btn primary" data-s="approve" ${t.stageGone || t.stageUnsure || isBusy('approve', t.key) || emptied(t) || mustSay(d) || d.gate?.checking ? 'disabled' : ''}>${isBusy('approve', t.key) ? 'posting…' : t.stageGone || t.stageUnsure ? 'Choose its stage first' : mustSay(d) ? 'Answer the question above first' : d.gate?.checking ? 'being checked…' : emptied(t) ? 'Nothing to post yet' : esc(postLabel(freshOf(t, d)))}</button><button class="btn" data-s="reject" title="Nothing is sent. The draft is kept and can be reopened.">Don't post</button><span class="s-cleared g warn" role="status" style="width:auto"${emptied(t) ? '' : ' hidden'}>The comment is empty. Write it, or <button type="button" class="link-btn" data-s="text-back">put the draft's text back</button>.</span></div></div>`;
}
// the search's words marked in a text
function hl(text) {
  const words = String(studio.q ?? '').trim().split(/\s+/).filter((w) => w.length > 0).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const t = String(text ?? ''); if (!words.length) return esc(t);
  const re = new RegExp(`(${words.join('|')})`, 'gi');
  return t.split(re).map((part, i) => (i % 2 ? `<mark>${esc(part)}</mark>` : esc(part))).join('');
}
// one of your tickets matches when every word of the search is in its key or summary; a number matches a key's number
function matches(t) {
  const q = String(studio.q ?? '').trim().toLowerCase(); if (!q) return true;
  const hay = `${t.key} ${t.summary ?? ''}`.toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
}
const GROUP_NAME = { 'needs-you': 'Needs you', 'awaiting-approval': 'Ready to post', running: 'Running', posting: 'Posting', paused: 'Paused', queued: 'Queued', failed: "Didn't finish", interrupted: "Didn't finish", stopped: "Didn't finish", posted: 'Posted', rejected: 'Not posted', removed: 'Removed from queue', skipped: 'Out of scope', 'posting failed': 'Posting failed', 'may have arrived': 'May have arrived', 'stopped by the check': "Stopped by the team's check", 'look first': 'Look first' };
// Jira's answer, in the list: a ticket you have says where it is and opens; another says what a run would test, with
// ▶ Test this (queue it and start it as soon as nothing else runs) and the clock: Add to queue
// inFilter: the list of the sprint or a saved filter, which the search box narrows down; else Jira's answer to the search
function jiraBlock(title, r, inFilter = false) {
  const p = project(); const pk = p?.jira.projectKey ?? '';
  const head = (n) => `<div class="s-group jira">${esc(title.toUpperCase())}${n != null ? ` <span class="n">${n}</span>` : ''}</div>`;
  if (!r || r === 'asking') return `${head()}<div class="lnote">Asking Jira…</div>`;
  if (r.signIn) return `${head()}<div class="lnote err">Jira needs you to sign in again. <a data-s="sign-in">Sign in (Settings)</a></div>`;
  if (!r.ok) return `${head()}<div class="lnote err">${esc(r.error ?? 'Jira did not answer.')}</div>`;
  const typed = String(studio.q ?? '').trim(); const list = inFilter && typed ? r.tickets.filter(matches) : r.tickets; const first = `the first ${r.tickets.length}`;
  const running = busyKey(); const never = project()?.practices?.moves?.never ?? [];
  const neverOf = (t) => (never.includes(t.status) ? `Not tested here: the team said Test Lab never touches "${t.status}" (Settings → Project)` : null);
  const own = (key) => studio.status?.tickets?.find((x) => x.key === key);
  const rows = list.map((t) => {
    // a ticket you have opens; one waiting in the queue keeps the queue slot: the filled clock takes it out again
    if (t.known) { const open = `<button class="jknown" data-s="select" data-key="${esc(t.key)}"><span style="min-width:0"><span class="k">${hl(t.key)}</span> <span class="chip">${esc(t.status ?? '')}</span><span class="tt">${hl(t.summary)}</span></span><span class="side"${((tip) => (tip ? ` title="${esc(tip)}"` : ''))(own(t.key) ? ticketTip(own(t.key)) : stateTip(t.known))}>in ${esc(((g) => GROUP_NAME[g] ?? g)(own(t.key) ? groupOf(own(t.key)) : t.known))} ›</span></button>`; if (t.known === 'queued') return `<div class="jkrow" data-key="${esc(t.key)}">${open}<span class="acts">${ibtn('queued', 'Remove from queue', `data-s="dequeue" data-key="${esc(t.key)}"`)}</span></div>`;
      // one you removed from the queue comes back with ▶ or the clock
      if (t.known === 'removed' && !neverOf(t)) return `<div class="jkrow" data-key="${esc(t.key)}">${open}<span class="acts" role="group" aria-label="${esc(t.key)}">${ibtn('play', 'Test this', `data-s="test-this" data-key="${esc(t.key)}"`, 'primary')}${ibtn('queue', 'Add to queue', `data-s="enqueue" data-key="${esc(t.key)}"`)}</span></div>`;
      return open; }
    const x = t.target ?? {};
    const will = [x.pr ? `PR ${x.pr}` : x.build, x.platform, x.env ?? (x.envGone ? `no environment "${x.envGone}" any more, so it does not start` : null)].filter(Boolean).join(' · ');
    return `<div class="jrow" data-key="${esc(t.key)}"><div style="min-width:0"><span class="k">${hl(t.key)}</span> <span class="chip">${esc(t.status ?? '')}</span><span class="tt">${hl(t.summary)}</span>
      <div class="sub"${neverOf(t) ? ' data-never' : ''}>${neverOf(t) ? esc(neverOf(t)) : `${x.plans && !x.envGone ? 'Will plan the test' : `Will test ${esc(will || x.build || 'the latest build')}`}${running ? ` · starts after ${esc(running)}${studio.status.on ? '' : '; with "Add to queue" it waits, as auto pick-up is off'}` : ''}`}</div></div>
      ${neverOf(t) ? '</div>' : `<div class="acts" role="group" aria-label="${esc(t.key)}">${ibtn('play', 'Test this', `data-s="test-this" data-key="${esc(t.key)}"`, 'primary')}${ibtn('queue', 'Add to queue', `data-s="enqueue" data-key="${esc(t.key)}"`)}</div></div>`}`;
  }).join('');
  const note = `${r.note ? `<div class="lnote">${esc(r.note)}</div>` : ''}${r.more ? `<div class="lnote" data-more>${inFilter ? `These are ${first} tickets; Jira has more. ${typed ? 'Only these were looked through: press Enter to search Jira.' : 'Type a key or words and press Enter to find the others.'}` : `These are ${first} Jira found; there are more. Type more words, or a key.`}</div>` : ''}`;
  // (what was looked through is only this list, not the whole project)
  if (inFilter && !list.length) return `${head(0)}${note}<div class="lnote">${typed ? `Nothing in "${esc(r.name ?? 'this list')}" matches "${esc(typed)}".` : `Jira finds no ticket for "${esc(r.name ?? 'this list')}" now.`}</div>`;
  if (!list.length) return `${head(0)}${note || `<div class="lnote">${esc(r.empty ?? `No ${pk} ticket matches "${String(studio.q ?? '').trim()}". Try a key (${pk}-101), a number (101) or other words.`)}</div>`}`;
  return `${head(r.more && !(inFilter && typed) ? `${list.length}+` : list.length)}${note}${rows}`;
}
function findbarHtml(p) {
  const q = studio.q ?? '';
  const chip = (i, name, title = '') => { const on = String(studio.filter ?? '') === String(i); return `<button data-s="filter" data-i="${esc(i)}" aria-pressed="${on}"${title ? ` title="${esc(title)}"` : ''}>${esc(name)}</button>`; };
  return `<div id="s-findbar" role="search"><label class="qbox">${icon('search')}<input id="s-find" type="text" autocomplete="off" spellcheck="false" placeholder="Key, number or words" aria-label="Find a ticket by key, number or words. Enter searches Jira." value="${esc(q)}">${q ? '<button type="button" class="clear" data-s="find-clear" aria-label="Clear search" title="Clear search">×</button>' : '<kbd aria-hidden="true">/</kbd>'}</label>
    <div class="chips" role="group" aria-label="Show">${chip('', 'queue')}${chip('sprint', 'sprint', `Every ticket in ${p.jira.projectKey}'s open sprint`)}${(p.filters ?? []).map((f, i) => chip(i, f.name, f.jql)).join('')}<button class="add" data-s="add-filter-chip" title="Saved filters live in Settings">+ filter</button></div></div>`;
}
const AGE_WORD = { 'needs-you': 'waiting', 'awaiting-approval': 'waiting', queued: 'queued', posted: 'posted', paused: 'paused' };
const ageTip = (iso, state) => `${AGE_WORD[state] ?? 'ended'} ${ago(iso)}`;
// One ticket of yours: its sign, key and title, the verdict and how long it waits; under it why it waits, where the
// person has something to answer or to look at first.
function ticketRowHtml(t, st) {
  const stage = (st.stages?.length ?? 1) > 1 ? t.stageName : null; const tip = [t.summary, stage].filter(Boolean).join(' · '); // (cut off first in a narrow list: the tip has it too)
  const why = reasonOf(t, busyKey()); const since = sinceOf(t); const paused = t.state === 'paused' ? cutSays(t, true) ?? 'paused at a safe point' : null;
  const sign = needsMe(t) ? `<span class="g need-sign" title="needs you: ${t.state === 'needs-you' && !t.notSaved ? needSays(t) : esc(stateLabel(t))}">⚠</span>` : `<span class="g ${t.state === 'awaiting-approval' && !postFailed(t) ? 'ready' : dotOf(t)}"${t.state === 'awaiting-approval' ? ` title="${esc(stateLabel(t))}"` : ''}>●</span>`;
  const v = t.needsOk ? ((w) => `<span class="side g warn" style="width:auto" title="${w}">${w}</span>`)(homeOnly(runsNeed().filter((f) => t.needsOk.includes(f.dir))) ? 'needs another folder' : 'waits for your OK') : paused ? `<span class="side faint" title="${esc(paused)}">${esc(paused)}</span>` : t.draft?.verdict && t.state !== 'queued' ? `<span class="side g ${t.draft.verdict === 'pass' ? 'pass' : t.draft.verdict === 'fail' ? 'fail' : 'warn'}" style="width:auto">${esc(t.draft.verdict)}</span>` : '<span></span>';
  return `<button class="s-ticket ${waitsForMe(t) ? 'needs-action' : ''} ${t.key === studio.sel ? 'on' : ''}" data-s="select" data-key="${esc(t.key)}">${sign}<b>${hl(t.key)}</b><span class="sum" title="${esc(tip)}">${hl(t.summary)}${stage ? ` <span class="faint">· ${esc(stage)}</span>` : ''}</span>${v}${since ? `<span class="age${t.state === 'posted' ? ' s-when' : ''}" data-at="${esc(since)}" data-state="${esc(t.state)}" title="${esc(ageTip(since, t.state))}">${shortAge(since)}</span>` : '<span></span>'}${why ? `<span class="why" title="${esc(why)}">${esc(why)}</span>` : ''}</button>`;
}
// the ages move on by themselves, without a redraw
function refreshAges() { for (const e of document.querySelectorAll('#studio .s-ticket .age')) { const a = shortAge(e.dataset.at); if (e.textContent !== a) e.textContent = a; e.title = ageTip(e.dataset.at, e.dataset.state); } }
// beside "Queued": why these do not start by themselves now
function queueNote(l, st) {
  const off = !st.on && l.some((t) => !t.asked); const asked = l.some((t) => t.asked); const says = [off ? `auto pick-up is off: ${asked ? 'only what was asked for starts by itself' : 'these do not start by themselves'}` : '', st.limit && (st.auto?.on ? l.some((t) => t.asked && t.pressed) : st.on || asked) ? st.limit.text.replace(/\.$/, '') : '', st.quiet && (st.on || asked) ? `${st.quiet.text}: no run starts before that` : ''].filter(Boolean);
  return says.length ? ` <span class="s-gnote">${esc(says.join('; '))}</span>` : '';
}
function boardHtml() {
  const p = project(); const st = studio.status;
  if (!p || !st) return '<div class="s-empty dim">loading…</div>';
  // the groups, their order and what a row says: renderer/ticket-list.js, as the header's links have it
  const list = groupsOf(st.tickets.filter(matches)).map((g) => {
    const tip = stateTip(g.states[0]);
    return `<div class="s-group"${tip ? ` title="${esc(tip)}"` : ''}>${esc(g.title)} <span class="n">${g.tickets.length}</span>${g.states[0] === 'queued' ? queueNote(g.tickets, st) : ''}</div>${g.tickets.map((t) => ticketRowHtml(t, st)).join('')}`;
  }).join('');
  return `${noteHere() ? `<div class="g fail s-msg" style="padding:0 16px">${esc(noteHere())}</div>` : ''}
    <div id="s-unsaved" role="status">${notSavedElsewhere()}</div>
    <div class="s-cols"><div class="s-list">${findbarHtml(p)}${studio.filter != null ? jiraBlock(`From Jira · ${studio.filterResult?.name ?? (studio.filter === 'sprint' ? 'Sprint' : p.filters?.[studio.filter]?.name ?? '')}`, studio.filterResult, true)
      : `${list || (studio.q?.trim() ? `<div class="lnote">None of your tickets match "${esc(studio.q.trim())}".</div>` : `<div class="dim" style="padding:12px" role="status">${isBusy('poll') ? 'Looking for tickets in Jira…' : 'Nothing yet.'}</div>`)}`}${studio.q?.trim() ? (studio.jira == null ? `<button class="hint-row" data-s="ask-jira">↵ Search Jira for "${esc(studio.q.trim())}"</button>` : jiraBlock('From Jira', studio.jira)) : ''}</div><div class="s-pane">${studio.view === 'loop' ? loopPageHtml() : ticketPane()}</div></div>`;
}

// A re-render replaces a text box the person may be typing in. Focus alone puts the cursor at the start (or the end),
// so the next letters land in the wrong place: keep the cursor, the selection and the box's scroll as well.
// why a run needs the person: not every one that does asks something
const needSays = (t) => (t.waiting?.stall ? 'its turn ended without a result' : t.waiting?.unstopped ? 'its session could not be stopped' : 'the run asks something');
function caretOf(el) { return el && /^(TEXTAREA|INPUT)$/.test(el.tagName) ? { start: el.selectionStart, end: el.selectionEnd, dir: el.selectionDirection, top: el.scrollTop } : null; }
function restoreCaret(el, c) {
  if (!el) return;
  el.focus();
  if (c) { try { el.setSelectionRange(c.start, c.end, c.dir ?? 'none'); } catch { /* not a text box */ } el.scrollTop = c.top; }
}

// a new screen starts at its first box: the setup's step, or the ticket list after the setup
// whether a control can be seen: not cut off by the form that scrolls, or by the window
function inView(e) {
  const r = e.getBoundingClientRect(); let top = 0; let end = innerHeight;
  for (let x = e.parentElement; x; x = x.parentElement) if (/auto|scroll|hidden/.test(getComputedStyle(x).overflowY)) { const b = x.getBoundingClientRect(); top = Math.max(top, b.top); end = Math.min(end, b.bottom); }
  return r.height > 0 && r.top >= top - 1 && r.bottom <= end + 1;
}
// The field a refused step is about, found by what is said. Of several with one answer to choose, the one that holds the refused one
const ABOUT = [[/^Choose the project to test/, '[data-b="projectKey"]'], [/^Enter your Jira site/, '[data-b="jira.site"]'], [/^Enter the e-mail/, '[data-b="jira.email"]'], [/would move a passed/, '[data-b$="onPass"]'], [/would move a failed/, '[data-b$="onFail"]'], [/^(?:Click the status|The statuses are|Jira shows no statuses)/, '[data-s=trigger]'], [/^Give every stage/, '[data-b^="stages."]'], [/^Choose the issue type/, '[data-b="practices.defects.issueType"]'], [/preview address/i, '[data-b="practices.preMerge.previewUrl"]'], [/^Give the seed command/, '[data-b="practices.testData.seed"]'], [/folder/i, '[data-b="repo"]']];
// What was refused and its field, as far as they are in the form that scrolls (a note under the form is always in view)
function refusedParts() {
  const b = studio.builder; const form = $('#studio .s-step'); if (!b || !form) return null; const jira = BUILD_STEPS[b.step] === 'jira';
  const why = jira ? b.jira.error : studio.note; if (!why) return null; const line = jira ? form.querySelector('.s-jiraerr, .g.fail.s-msg') : null;
  const sel = ABOUT.find(([say]) => say.test(why))?.[1] ?? (jira ? (b.jira.me ? '[data-b="projectKey"]' : '[data-b="jira.token"]') : null); const all = sel ? [...form.querySelectorAll(sel)] : [];
  const bad = /^Give every stage/.test(why) ? b.stages.findIndex((x) => !x.name.trim() || !x.statuses.length) : -1; // (the stage that lacks its name or status)
  const e = all.find((x) => (bad >= 0 ? x.dataset.b === `stages.${bad}.name` : b.practices.moves.never.includes(x.value))) ?? all[0]; return { form, parts: [line, e?.closest('.field, .kvrow') ?? e].filter(Boolean) };
}
// Both are shown, the reason and what it asks for: the reason is put in above the field and pushed it under the bar with the buttons
function showRefused() {
  const r = refusedParts(); if (!r?.parts.length) return; for (const e of r.parts) { const fold = e.closest('details'); if (fold) fold.open = true; }
  const c = r.form.getBoundingClientRect(); const at = r.parts.map((e) => e.getBoundingClientRect()); const top = Math.min(...at.map((x) => x.top)); const end = Math.max(...at.map((x) => x.bottom));
  if (end > c.bottom) r.form.scrollTop += Math.ceil(end - c.bottom); const up = c.top - (top - Math.max(0, Math.ceil(end - c.bottom))); if (up > 0) r.form.scrollTop -= Math.ceil(up);
}
const refusedSeen = () => { const r = refusedParts(); return !!r?.parts.length && r.parts.every(inView); };
function landFocus() {
  const step = $('#studio .s-step'); const seen = (x) => !x.disabled && x.checkVisibility();
  const e = step ? [...step.querySelectorAll('input, select, textarea')].find(seen) ?? $('#studio .s-nav .btn.primary') : $('#studio .s-ticket.on') ?? $('#studio .s-ticket') ?? $('#s-find');
  if (e && !document.querySelector('#overlay .dialog') && !sheet.mode) { e.focus({ preventScroll: true }); e.scrollIntoView({ block: 'nearest' }); }
}
// What gets the keyboard comes to stand clear of the two bars that lie over the ticket's page: its tabs, and what posts the draft
function clearOfBars() {
  const pane = $('#studio .s-pane'); if (!pane) return; const high = (sel) => pane.querySelector(sel)?.offsetHeight ?? 0;
  pane.style.scrollPaddingTop = `${high('.tabrow')}px`; pane.style.scrollPaddingBottom = `${high('.s-postrow')}px`;
}
window.addEventListener('resize', clearOfBars);
function renderStudio() {
  if (redrawLater('studio', renderStudio)) return;
  if (studio.drawing) { setTimeout(renderStudio, 0); return; } // asked for by the `change` of a box this very redraw takes away
  for (const id of ['body']) { const e = document.getElementById(id); if (e) { e.inert = studio.open; e.hidden = studio.open; } } // the retired board: out of sight and of the Tab order
  const el = $('#studio'); const other = studio.drawnPid !== studio.pid; studio.drawnPid = studio.pid; // the project the page on screen is about
  el.hidden = !studio.open;
  if (!studio.open) { renderStatus(); placeSessionTerm(); return; }
  const draftEl = $('#studio [data-draft]'); const typed = draftEl && document.activeElement === draftEl ? draftEl.value : null; const typedFor = draftEl?.dataset.for;
  // (the keyboard does not go on to the same button of another project's ticket: Enter there would post that one)
  if (other) lost.mark = null; const mark = other && document.activeElement?.closest?.('#s-panel') ? null : focusMark(el); const typing = studio.builder && el.contains(document.activeElement) && inView(document.activeElement); const refused = refusedSeen();
  const d = studio.data;
  // Choosing an option re-renders the screen; keep every scrolled area where it was (a new step starts at the top).
  const view = studio.builder ? `step:${studio.builder.step}` : `board:${studio.pid}`;
  // (another ticket starts at its top, and so does one whose draft was just set aside: the line about that is up there)
  const page = studio.foreign ? `loop:${studio.foreign.key}` : `${studio.sel}:${ticket()?.earlier?.[0]?.setAsideAt ?? ''}`; const samePage = page === studio.lastPage; studio.lastPage = page;
  const scrolled = view === studio.lastView ? [...el.querySelectorAll('*')].filter((x) => x.scrollTop > 0 && (samePage || studio.builder || !x.closest('.s-pane'))).map((x) => [x.className, [...el.getElementsByClassName(x.className.split(' ')[0] || '_')].indexOf(x), x.scrollTop]) : [];
  const stepped = view !== studio.lastView && (!!studio.builder || /^step:/.test(studio.lastView ?? ''));
  studio.lastView = view;
  studio.drawing = true;
  try { holdScroll(el, () => {
  const loopBeside = studio.view === 'loop' && !studio.builder && project();
  el.innerHTML = `${(studio.coordAsk = coordAskHtml())}${(studio.runsAsk = runsAskHtml())}${silentHtml()}${heldAskHtml()}${damageAskHtml()}${oursAskHtml()}${jiraAskHtml()}${siteAskHtml()}${listWaitsHtml()}${stagesAskHtml()}${moreAskHtml()}${asideHtml()}${toggleNote()}${studio.view === 'sessions' && !studio.builder ? sessionsPageHtml() : studio.foreign ? foreignHtml() : loopBeside ? boardHtml() : studio.view === 'loop' ? `<div class="s-loop-full">${loopPageHtml()}</div>` : studio.builder ? builderHtml() : boardHtml()}`;
  for (const [cls, i, top] of scrolled) { const x = el.getElementsByClassName((cls.split(' ')[0]) || '_')[i]; if (x && x.className === cls) x.scrollTop = top; }
  }); } finally { studio.drawing = false; }
  if (typed != null) { const n = $('#studio [data-draft]'); if (n && n.dataset.for === typedFor) n.value = typed; }
  clearOfBars(); if (stepped) landFocus(); else refocus(el, mark);
  // (a banner that came above the setup makes its form smaller: what was refused, and the field with the keyboard in it, stay in view)
  if (refused && !stepped && !refusedSeen()) showRefused();
  if (typing && !stepped && el.contains(document.activeElement) && !inView(document.activeElement)) document.activeElement.scrollIntoView({ block: 'nearest' });
  renderStatus();
  placePreview();
  placeSessionTerm();
  studio.drawn = studio.sel; // the ticket the page on screen is about
}

/* ---------- events ---------- */
// What is typed into a draft (its comment, a bug) is saved into it a moment after the last key, not only when it is posted
// or set aside: it is still there after a quit or a run again, and comes back with the draft. The box keeps what was typed.
// While this ticket is busy itself, or the team's check reads the draft, it is tried again; what other tickets do never holds
// it. A save that was refused is said beside its box, and tried again too: a full disk or a held file may be over by then.
const REFUSED_MS = 10_000;
const typedId = (pid, key) => `${pid}:${key}`;
const bugAt = (uid, pid = studio.pid) => `${pid}:${uid}`; // where what is typed into a bug is kept
const noTimer = (pid, key) => { clearTimeout(studio.typedTimers[typedId(pid, key)]); delete studio.typedTimers[typedId(pid, key)]; };
const typedIn = (t, pid = studio.pid) => !!t?.draft && t.state === 'awaiting-approval' && (studio.commentEdits?.[editKey(t, pid)] != null || studio.prEdits?.[editKey(t, pid)] != null || (t.draft.defects ?? []).some((x) => studio.defectEdits[bugAt(x.uid, pid)]));
// (the box's own project and ticket: another one may be chosen and not drawn yet)
const saveBoxSoon = (at) => { const [pid, key] = String(at).split(':'); typedSoon(pid, key); };
function typedSoon(pid, key, ms = 700) {
  (studio.typedPids ??= new Set()).add(pid); noTimer(pid, key);
  studio.typedTimers[typedId(pid, key)] = setTimeout(() => { delete studio.typedTimers[typedId(pid, key)]; saveSoon(pid, key).catch(() => typedSoon(pid, key, REFUSED_MS)); }, ms);
}
async function saveSoon(pid, key) {
  let of = null; if (studio.pid !== pid || !studio.status) { of = await S().status(pid); if (!of?.ok) return typedSoon(pid, key, REFUSED_MS); } // (its project is no longer the open one, or was just opened again)
  const now = () => (of ?? (studio.pid === pid ? studio.status : null))?.tickets.find((x) => x.key === key); const later = (t) => !!t?.draft && (t.state === 'posting' || !!t.draft.gate?.checking);
  if (isBusy(null, key, pid) || later(now())) return typedSoon(pid, key);
  const t = now(); if (!typedIn(t, pid)) return;
  const r = await saveTyped(t, pid, { typing: true }); if (r.ok && !r.saved.length) return;
  await loadStatus(); // (no redraw: the person is typing)
  // what is saved now is no edit any more once the draft says something else there (the team's check may change it)
  for (const x of r.saved) if (x.uid && studio.defectEdits[bugAt(x.uid, pid)]?.[x.part] === x.value) (studio.savedAs ??= {})[`${bugAt(x.uid, pid)}:${x.part}`] = asSaved[x.part](x.value);
  if (!r.ok) typedSoon(pid, key, later(now()) ? 700 : REFUSED_MS);
}
function dropSaved(st) { for (const t of st.tickets) for (const x of t.draft?.defects ?? []) for (const [part, value] of Object.entries(studio.defectEdits[bugAt(x.uid)] ?? {})) { const id = `${bugAt(x.uid)}:${part}`; const was = studio.savedAs?.[id]; if (was != null && was === asSaved[part](value) && was !== x[part]) { delete studio.defectEdits[bugAt(x.uid)][part]; delete studio.savedAs[id]; } } }
// Quitting: what is typed goes into its drafts first, in every project it was typed in. Answers what cannot be saved, a line each.
async function draftsAtQuit() {
  const out = []; const read = (pid) => S().status(pid).catch(() => null); const typedAny = (pid) => [studio.commentEdits, studio.prEdits, studio.defectEdits].some((x) => Object.keys(x ?? {}).some((k) => k.startsWith(`${pid}:`)));
  for (const pid of studio.typedPids ?? []) { let st = await read(pid); if (!st?.ok) st = await read(pid);
    if (!st?.ok) { if (typedAny(pid)) out.push(`${studio.data?.projects.find((p) => p.id === pid)?.name ?? 'A project'}: its drafts could not be read, so what you typed there may not be saved.`); continue; }
    for (const t of st.tickets) if (typedIn(t, pid)) { noTimer(pid, t.key); const r = await saveTyped(t, pid); if (r.lost) out.push(`${t.key}: ${r.lost.error}`); } }
  if (studio.status) await loadStatus().catch(() => {}); return out;
}
// the window closes without that question: sent without waiting for the answers
window.addEventListener('pagehide', () => { for (const t of studio.status?.tickets ?? []) if (typedIn(t)) for (const x of typedParts(t, studio.pid)) if (x.value.trim() && asSaved[x.part](x.value) !== x.is) x.send(); });
// before a click acts on anything: what was typed and not saved yet goes into its draft first. Answers what was refused.
async function flushTyped() {
  const t = ticket(); if (!t) return null; noTimer(studio.pid, t.key); if (!typedIn(t)) return null;
  const pid = studio.pid; const r = await saveTyped(t); await loadStatus(); if (!r.ok) typedSoon(pid, t.key, t.draft.gate?.checking || (studio.pid === pid && studio.status?.tickets.find((x) => x.key === t.key)?.draft?.gate?.checking) ? 700 : REFUSED_MS); /* (the check reads it for a moment only) */ return r.ok ? null : r;
}
const SETS_ASIDE = ['again', 'run', 'restore-draft']; // the draft that waits gives way: not while something typed into it cannot be saved
document.addEventListener('input', (e) => {
  // typing in the search filters your own tickets at once; Jira is asked only on Enter
  if (e.target?.id === 's-find' && e.target.closest('#studio')) { studio.q = e.target.value; studio.jira = null; const at = caretOf(e.target); renderStudio(); const n = $('#s-find'); if (n) { n.focus(); restoreCaret(n, at); } return; }
  // a defect being edited: saved a moment later, and kept here until then, so a redraw (a live run updates the view) does not lose it
  const card = e.target?.dataset?.defectSummary != null || e.target?.dataset?.defectBody != null ? e.target.closest('#studio [data-uid]') : null;
  if (card) { const part = e.target.dataset.defectSummary != null ? 'summary' : 'body'; const at = bugAt(card.dataset.uid, card.dataset.of.split(':')[0]); (studio.defectEdits[at] ??= {})[part] = e.target.value; delete studio.savedAs?.[`${at}:${part}`]; saveBoxSoon(card.dataset.of); const see = card.querySelector('[data-defect-preview]'); if (see && part === 'body') safeInto(see, e.target.value, { jira: true }); }
  if (e.target?.dataset?.draft != null && e.target.closest('#studio')) { const t = ticket(); (studio.commentEdits ??= {})[e.target.dataset.for] = e.target.value; if (e.target.value.trim()) noLongerEmpty(t?.key); saveBoxSoon(e.target.dataset.for); if (t?.draft && editKey(t) === e.target.dataset.for) { const see = $('#s-preview'); if (see) safeInto(see, e.target.value, { jira: true }); const none = emptied(t); const b = $('#studio [data-s=approve]'); if (b && !isBusy('approve', t.key) && !t.stageGone && !t.stageUnsure && !mustSay(t.draft) && !t.draft.gate?.checking) { b.disabled = none; b.textContent = none ? 'Nothing to post yet' : postLabel(freshOf(t)); } const say = $('#studio .s-cleared'); if (say) say.hidden = !none; } } // in place: no redraw while typing
  if (e.target?.dataset?.draftPr != null && e.target.closest('#studio')) { const t = ticket(); (studio.prEdits ??= {})[e.target.dataset.for] = e.target.value; saveBoxSoon(e.target.dataset.for); if (t?.draft && editKey(t) === e.target.dataset.for) { const see = $('#s-pr-preview'); if (see) see.textContent = e.target.value; } }
  const path = e.target.dataset?.b;
  if (path && studio.builder && quickSetup() && /^jira\./.test(path) && studio.builder.jira.error) { studio.builder.jira.error = null; $('#studio .s-jiraerr')?.remove(); }
  if (path && studio.builder) { if (studio.note) { studio.note = null; $('#studio .s-navnote')?.remove(); } setPath(studio.builder, path, e.target.value); if (path === 'repo') studio.builder.repoInfo = null; if (/^jira\.(site|email)$/.test(path)) { const j = studio.builder.jira; const had = j.me; j.me = null; studio.builder.disc = null; if (had && quickSetup()) renderStudio(); } } // another site or person: "Signed in as …" and "continue" go at once
});
document.addEventListener('change', async (e) => {
  if (e.target.dataset?.engine && studio.builder) { const r = await S().engine({ mode: e.target.dataset.engine }); studio.builder.claude.error = r?.ok === false ? r.error : null; await loadStudio(); return renderStudio(); }
  if (e.target.dataset?.bc && studio.builder) { setPath(studio.builder, e.target.dataset.bc, e.target.checked); return renderStudio(); }
  if (e.target.dataset?.sSecret != null && studio.builder) { const x = studio.builder.properties[Number(e.target.dataset.sSecret)]; x.secret = e.target.checked; if (x.secret) x.valueSet = false; return renderStudio(); }
  if (e.target.dataset?.sChange === 'project' && sheet.mode === 'settings') { const box = e.target; const to = box.value; box.value = studio.pid; if (!await leaveSheet()) return; box.value = to; } // Settings is about the project it was opened for
  if (e.target.dataset?.sChange === 'project' && e.target.value === '__edit') { e.target.value = studio.pid; return startEdit(); }
  if (e.target.dataset?.sChange === 'project' && e.target.value === '__new') { e.target.value = studio.pid; return startNew(); }
  if (e.target.dataset?.sChange === 'project') { if (typeof panelGivesWay === 'function') panelGivesWay(); studio.open = true; const to = e.target.value; showProject(to); renderStudio(); await S().setActive(to); await loadStatus(); renderStudio(); return; }
  if (e.target.dataset?.draftStage != null) { if (studio.drawnPid !== studio.pid || studio.drawn !== studio.sel) return; /* (another ticket is chosen and not drawn yet) */ const t = ticket(); const id = e.target.value; const pid = studio.pid; if (!t || !id) return; return act('drop', async () => { const s = await saveTyped(t, pid); return s.ok ? S().draftStage(pid, t.key, id) : s; }, t.key); }
  if (e.target.dataset?.draftMove != null) { if (studio.drawnPid !== studio.pid || studio.drawn !== studio.sel) return; /* (another ticket is chosen and not drawn yet) */ const t = ticket(); if (!t) return; const on = e.target.checked; const pid = studio.pid; return act('drop', async () => { const s = await saveTyped(t, pid); return s.ok ? S().draftMove(pid, t.key, on) : s; }, t.key); }
  const path = e.target.dataset?.b;
  if (!path || !studio.builder) return;
  setPath(studio.builder, path, e.target.value);
  // a valid choice answers the message that asked for it
  studio.note = null; $('#studio .s-navnote')?.remove(); if (path === 'projectKey' && e.target.value) studio.builder.jira.error = null;
  // each way of reporting a bug keeps the issue type chosen for it, also after a look at another way
  { const b = studio.builder; const d = b.practices.defects; if (path === 'practices.defects.issueType') (b.bugTypeOf ??= {})[d.mode] = e.target.value; if (path === 'practices.defects.mode' && quickSetup()) d.issueType = e.target.value === 'comment' ? typeBeside(b.disc?.types, d.issueType) : b.bugTypeOf?.[d.mode] ?? guessType(b.disc?.types, d.mode); if (path.startsWith('practices.defects.')) b.permNote = null; /* (the line that asked for the type) */ if (path === 'practices.github.prComments') sendPrsIn(b, e.target.value === 'true'); }
  if (path === 'projectKey') studio.builder.disc = null;
  if (path === 'repo') await inspectRepo();
  else if (e.target.dataset.rerender) renderStudio();
});

// a permission switch in the setup: kept with the setup and saved with it, and only when it was touched here
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('#studio [data-perm]'); const x = studio.builder; if (!b || !x) return;
  const a = b.dataset.perm; x.perms[a] = !x.perms[a]; x.permsTouched[a] = x.perms[a];
  if (a === 'pr') { if (x.perms.pr && !permSends(builtAs(x)).pr) { sendPrsIn(x, true); x.prBySwitch = true; } else if (!x.perms.pr && x.prBySwitch) { sendPrsIn(x, false); x.prBySwitch = false; } } // (it does what it says; turned off again here, all is as before)
  renderStudio(); $(`#perm-perm-${a}`)?.focus({ preventScroll: true });
});
// the setup's "file them as tickets": of the type already chosen, or of Jira's own bug type
document.addEventListener('click', (e) => {
  const x = studio.builder; if (!x || !e.target.closest?.('#studio [data-perm-as-tickets]')) return;
  const d = x.practices.defects; const types = x.disc?.types ?? [];
  const at = types.find((t) => t.type === d.issueType) ?? types.find((t) => !t.subtask && /^(bug|defect)s?$/i.test(t.type));
  x.permNote = at ? null : 'Jira has no "Bug" issue type in this project. Choose the type ' + (quickSetup() ? 'on the last step, under "Your team\'s rules".' : 'under How you work.');
  if (at) Object.assign(d, { mode: at.subtask ? 'subtask' : 'issue', issueType: at.type });
  renderStudio(); $('#perm-perm-defects')?.focus({ preventScroll: true });
});

// the owner's edits of a draft go into it (each re-fingerprints it) before anything is done with the draft: posting it,
// setting it aside, switching its status move. Each part that Jira could take is saved, whatever another part lacks; what
// is refused stays typed, in its own box. Answers the fingerprint they lead to, or the first refusal (lost: of a text, which
// going on would drop; a box that was emptied loses nothing).
// A bug's edits are kept under the bug's own id, never its place: "don't file", "restore" and a bug that was filed by
// itself move the others, and a later draft of the ticket has other bugs.
const asSaved = { comment: (v) => v.trim(), pr: (v) => v.trim(), summary: (v) => v.trim().replace(/\s+/g, ' '), body: (v) => v.trim() };
function typedParts(t, pid) {
  const at = editKey(t, pid); const box = $('#studio [data-draft]'); const text = (box?.dataset.for === at ? box.value : null) ?? studio.commentEdits?.[at]; const out = []; // (the box on screen may still be another ticket's)
  if (text != null && t.draft.text != null) out.push({ part: 'comment', value: text, is: t.draft.text, send: () => S().draftEdit(pid, t.key, text), from: () => studio.commentEdits, at });
  const pr = studio.prEdits?.[at]; if (pr != null && t.draft.pr) out.push({ part: 'pr', value: pr, is: t.draft.pr.text, send: () => S().editPr(pid, t.key, pr), from: () => studio.prEdits, at });
  for (const x of t.draft.defects ?? []) for (const [part, value] of Object.entries(studio.defectEdits[bugAt(x.uid, pid)] ?? {})) out.push({ part, value, is: x[part], send: () => S().editDefect(pid, t.key, x.uid, { [part]: value }), from: () => studio.defectEdits[bugAt(x.uid, pid)], at: part, uid: x.uid });
  return out;
}
// What the last save refused, and is still typed so: it is said beside its box, and above the list when another
// ticket is open, until it is written differently or the draft is gone. Otherwise the person goes on, sure that it is kept.
const clipLine = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const stillTyped = (x) => (x.uid ? studio.defectEdits[bugAt(x.uid, x.pid)]?.[x.part] : (x.part === 'pr' ? studio.prEdits : studio.commentEdits)?.[x.at]) === x.value;
function notSaved() {
  return Object.values(studio.refusedText ?? {}).flat().filter((x) => { if (!stillTyped(x)) return false; if (x.pid !== studio.pid || !studio.status) return true;
    const t = studio.status.tickets.find((y) => y.key === x.key); return typedIn(t) && (x.uid ? t.draft.defects?.some((d) => d.uid === x.uid) : editKey(t) === x.at && (x.part !== 'pr' || !!t.draft.pr)); });
}
// box: a bug's id, 'pr' for the pull request's comment, '' for the ticket's
const notSavedHere = (t, box = '') => notSaved().filter((x) => x.pid === studio.pid && x.key === t.key && (x.uid ?? (x.part === 'pr' ? 'pr' : '')) === box && (box || x.value.trim())).map((x) => `Not saved: ${x.error}`).join(' '); // (an emptied comment is said beside the button)
const notSavedHtml = (t, box = '') => { const s = notSavedHere(t, box); return `<div class="g warn s-unsaved" data-unsaved="${esc(box)}" role="status"${s ? '' : ' hidden'}>${esc(s)}</div>`; };
const notSavedElsewhere = () => notSaved().filter((x) => x.pid !== studio.pid || studio.view !== 'tickets' || x.key !== studio.sel).map((x) => `<div class="g warn s-msg">${esc(x.key)}: what you typed for ${esc(x.name)} is not saved. ${esc(x.error)} <button type="button" class="link-btn" data-s="to-unsaved" data-pid="${esc(x.pid)}" data-key="${esc(x.key)}">open ${esc(x.key)}</button></div>`).join('');
// in place, so nobody's typing is disturbed by a redraw
function showNotSaved() {
  const t = ticket(); for (const el of document.querySelectorAll('#studio [data-unsaved]')) { if (!t) break; const s = notSavedHere(t, el.dataset.unsaved); if (el.textContent !== s) el.textContent = s; el.hidden = !s; }
  const all = $('#studio #s-unsaved'); if (all) { const s = notSavedElsewhere(); if (all.innerHTML !== s) all.innerHTML = s; }
}
// typing: the boxes are still being typed in: what is saved stays in them as it is, and an empty box waits.
const broke = (err) => ({ ok: false, error: String(err?.message ?? err).replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '') }); // a call that broke off, in the words of what broke it
async function saveTyped(t, pid = studio.pid, { typing = false } = {}) {
  let sha = t.draft.sha; let bad = null; let lost = null; const saved = []; const refused = []; const at = editKey(t, pid);
  for (const x of typedParts(t, pid)) {
    const no = (error) => refused.push({ pid, key: t.key, at, uid: x.uid ?? null, part: x.part, value: x.value, error: /[.!?]$/.test(error) ? error : `${error}.`, name: x.uid ? `the bug "${clipLine(t.draft.defects.find((d) => d.uid === x.uid)?.summary ?? '', 60)}"` : x.part === 'pr' ? 'the pull-request comment' : 'the comment' });
    if (typing && !x.value.trim()) { if (x.uid) no('A bug needs a summary and a body.'); else if (x.part === 'pr') no('The pull-request comment is empty. To send none, leave it out.'); continue; }
    if (asSaved[x.part](x.value) !== x.is) {
      const r = await x.send().catch(broke);
      if (!r.ok) { bad ??= r; if (x.value.trim()) lost ??= r; no(r.error); continue; }
      sha = r.sha; saved.push(x);
    }
    if (typing) continue; const kept = x.from(); if (kept?.[x.at] === x.value) delete kept[x.at]; // (more may have been typed meanwhile)
  }
  for (const [uid, e] of Object.entries(studio.defectEdits)) if (!Object.keys(e).length) delete studio.defectEdits[uid];
  (studio.refusedText ??= {})[typedId(pid, t.key)] = refused; showNotSaved();
  return bad ? { ok: false, error: bad.error, lost, saved } : { ok: true, sha, saved };
}
// Jira's results say where the project has each ticket now, whatever changed it: a press on the row, or the ticket itself
function knownRows() {
  const known = new Map((studio.status?.tickets ?? []).filter((t) => t.state !== 'skipped').map((t) => [t.key, t.state])); // (one out of scope is offered as a new one is: src/product/search.js, mark)
  for (const r of [studio.jira, studio.filterResult]) if (r?.ok) for (const t of r.tickets) { if (known.has(t.key)) t.known = known.get(t.key); else delete t.known; } // one taken out of the queue is the project's no longer
}
async function refreshFound() { await loadStatus(); renderStudio(); }
// What did not work, in the project it was asked in and nowhere else (two projects can have the same ticket). About the
// ticket that was open (key): on that ticket's page only, with its key; else wherever the person is in that project.
// noted: what `say` wrote last, and where it belongs. (The setup and others write studio.note themselves: that is for everywhere.)
const say = (text, key = null, pid = studio.pid) => { studio.note = !text ? null : !key || text.startsWith(key) ? text : `${key}: ${text}`; studio.noted = { note: studio.note, key: text ? key : null, pid }; };
// "The comment is empty" goes as soon as it has text again; in place, for the person is typing
const noLongerEmpty = (key) => { if (notedOf()?.key !== key || !/The comment is empty$/.test(studio.note)) return; for (const x of document.querySelectorAll('#studio .s-msg')) if (x.textContent === studio.note) x.remove(); say(null); };
const notedOf = () => (studio.note && studio.noted?.note === studio.note ? studio.noted : null);
const noteOwn = () => (studio.note && (notedOf()?.pid ?? studio.pid) === studio.pid ? studio.note : null);
const noteHere = () => (noteOwn() && (!notedOf()?.key || (studio.view === 'tickets' && notedOf().key === studio.sel)) ? studio.note : null);
// the switch is in the header of every page: its answer shows on the two that have no place for notes as well (Sessions, a ticket of the loop)
const toggleNote = () => (notedOf()?.toggle && noteOwn() && !studio.builder && (studio.view === 'sessions' || studio.foreign) ? `<div class="g fail s-msg" style="padding:0 16px">${esc(studio.note)}</div>` : '');
// another ticket is opened, or something is done with one: what was said here has been read; what belongs to another ticket, or project, waits for it
const readNote = (key = studio.sel) => { const n = notedOf(); if (!n || (n.pid === studio.pid && (!n.key || n.key === studio.sel || n.key === key))) say(null); };
const typing = () => !!document.activeElement?.matches?.('input, textarea, select, [contenteditable=true]'); // the keyboard stays where it is
// What is being done, and what came of it, belongs to the project it was asked in: another one may be open by the time it is done.
// attach and don't attach take each other's place: the keyboard stays on the file
async function swapFile(btn, fn, key) {
  const { path, uid } = btn.dataset; const where = btn.closest('#pin') ? '#pin' : '#s-panel'; const r = await act('drop', fn, key);
  [...document.querySelectorAll(`#studio ${where} [data-s*=attach][data-path]`)].find((b) => b.dataset.path === path && b.dataset.uid === uid)?.focus({ preventScroll: true }); return r;
}
async function act(name, fn, key = null, pid = studio.pid) {
  const open = key != null && (pid !== studio.pid || key === studio.sel); const done = begin(name, key, pid);
  let r; try { readNote(key); renderStudio(); r = await fn(); } catch (err) { r = broke(err); } finally { done(); }
  if (r?.deferred || r?.held || r?.unsaved) await loadStatus(); // it waits: its page says for what, as long as it is so. A note would stay after it
  const of = studio.pid === pid ? studio.status?.tickets.find((t) => t.key === key) : null;
  // a button of the list, pressed without opening the ticket: said right there, with the ticket's key
  if (r && r.ok === false && !r.calledOff && !(r.deferred && of?.deferred) && !(open && r.held && of?.held) && !(open && r.unsaved && of && !of.notSaved) /* (it is on record by now) */) { const why = r.error ?? 'That did not work.'; say(!open && of && !why.startsWith(key) ? `${key}: ${why}` : why, open ? key : null, pid); if (name === 'toggle') Object.assign(studio.noted, { toggle: true, asking: !!r.asking }); if (of?.held) studio.noted.held = key; if (r.unsaved && of?.notSaved) studio.noted.notSaved = key; /* (only what the status tells of can be seen to end) */ }
  await loadStatus(); renderStudio(); return r;
}

document.addEventListener('click', async (e) => {
  const link = e.target.closest('#studio .jira[data-href]');
  if (link) { e.preventDefault(); window.lab.openExternal(link.dataset.href); return; }
  const btn = e.target.closest('[data-s]');
  if (!btn || !btn.closest('#studio, #top')) return;
  const from = { pid: studio.pid, sel: studio.sel }; const drawnPid = studio.drawnPid;
  const kept = ['approve', 'reject', 'text-back'].includes(btn.dataset.s) ? null : await flushTyped(); // (those save, or undo, what was typed themselves)
  if (kept?.lost && SETS_ASIDE.includes(btn.dataset.s)) { say(`What you typed could not be saved, so nothing was done. ${kept.lost.error}`, studio.sel); return renderStudio(); }
  const a = btn.dataset.s; const b = studio.builder;
  if (a.startsWith('session') && await sessionsClick(btn)) return;
  if (await attentionClick(a, btn)) return;
  if (a === 'to-unsaved') return openProjectTicket(btn.dataset.pid, btn.dataset.key);
  if (a === 'close') return closeStudio();
  if (a === 'lost-seen') { try { localStorage.setItem('lostList', studio.data.lost.name); } catch { /* storage off */ } studio.data.lost = null; return renderStudio(); }
  if (a === 'new') return startNew();
  if (a === 'edit') return startEdit();
  if (a === 'setup-on') { bringBack(btn.dataset.id); return renderStudio(); }
  if (a === 'setup-drop') { const { id } = btn.dataset; const x = setupsAside.get(id); if (!await dropSetup(x) || setupsAside.get(id) !== x) return; setupsAside.delete(id); tokensLeft(); renderStudio(); if (document.activeElement === document.body) landFocus(); return; }
  if (a === 'builder-cancel') { if (!await dropSetup(b) || studio.builder !== b) return; leaveSetup(); return renderStudio(); }
  if (b) {
    if (a === 'open-queries') { const pid = studio.builder?.id ?? studio.pid; putAside(); renderStudio(); await openSettings(); document.querySelector('#sheet [data-group=jira]')?.scrollIntoView({ block: 'start' }); return; }
    if (a === 'back') { b.step -= 1; b.problems = null; studio.note = null; return renderStudio(); }
    if (a === 'ready-check') return checkReady(true);
    if (a === 'open-app-settings') { await openSettings(); document.querySelector('#sheet [data-group=app]')?.scrollIntoView({ block: 'start' }); return; }
    if (a === 'next' && quickSetup() && BUILD_STEPS[b.step] === 'jira' && toConnect(b)) return b.jira.busy ? undefined : connectJira(b);
    if (a === 'next' && ['pick', 'project'].includes(BUILD_STEPS[b.step]) && b.repo.trim() && !b.repoInfo) { if (b.leaving) return; b.leaving = true; const at = b.step; try { await inspectRepo(b); } finally { b.leaving = false; } if (studio.builder !== b || b.step !== at) return; } // (one click goes one step: another one, made while the folder was read, counts for nothing)
    if (a === 'next') { const why = canLeave(); if (why) { const s = BUILD_STEPS[b.step]; if (s === 'claude') b.claude.error = why; else if (s === 'jira') b.jira.error = why; else studio.note = b.refused = why; renderStudio(); $('#studio .s-step .g.fail.s-msg, #studio .s-navnote')?.scrollIntoView({ block: 'nearest' }); showRefused(); return; } b.step += 1; studio.note = null; renderStudio(); await enterStep(); return; }
    if (a === 'create') return createProject();
    if (a === 'claude-check') { if (!b.claude.key && studio.data.claudeKeySet) return; b.claude.busy = true; b.claude.error = null; renderStudio(); const r = await S().claudeKey(b.claude.key); b.claude.busy = false; if (r.ok) { b.claude.key = ''; await loadStudio(); } else b.claude.error = r.error; return renderStudio(); }
    if (a === 'jira-connect' && quickSetup()) return connectJira(b);
    if (a === 'jira-connect') { b.jira.busy = true; b.jira.error = null; renderStudio(); const r = await S().jiraConnect({ site: b.jira.site, email: b.jira.email, token: b.jira.token }); b.jira.busy = false; if (r.ok) { Object.assign(b.jira, { site: r.site ?? b.jira.site, email: r.email ?? b.jira.email, fromPipeline: !!r.fromPipeline, me: r.me, projects: r.projects, token: '' }); if (!r.projects.some((p) => p.key === b.projectKey)) b.projectKey = r.projects.length === 1 ? r.projects[0].key : ''; } else { b.jira.error = r.error; b.jira.me = null; } return renderStudio(); }
    if (a === 'engine-recheck') { btn.textContent = 'checking…'; await S().engine({ recheck: true }); await loadStudio(); b.claude.error = null; return renderStudio(); }
    if (a === 'discover') return discover();
    if (a === 'trigger' || a === 'type') { const arr = a === 'trigger' ? b.wf.trigger : b.wf.types; const n = btn.dataset.name; const i = arr.indexOf(n); if (i >= 0) arr.splice(i, 1); else arr.push(n); studio.note = null; if (a === 'trigger' && quickSetup()) { const never = b.practices.moves.never; b.unNever ??= []; if (i < 0 && never.includes(n)) { b.practices.moves.never = never.filter((x) => x !== n); b.unNever.push(n); } else if (i >= 0 && b.unNever.includes(n)) { never.push(n); b.unNever = b.unNever.filter((x) => x !== n); } } return renderStudio(); }
    if (a === 'pick-repo') { const dir = await window.lab.pickFolder(); if (dir) { b.repo = dir; studio.note = null; await inspectRepo(); } return; }
    if (a === 'jql-custom') { b.customJql = true; if (!b.wf.jql) b.wf.jql = builtJql(b); b.tests.pickup = null; return renderStudio(); }
    if (a === 'jql-reset') { b.customJql = false; b.wf.jql = ''; b.tests.pickup = null; return renderStudio(); }
    if (a === 'add-filter') { b.filters.push({ name: '', jql: '' }); return renderStudio(); }
    if (a === 'del-filter') { b.filters.splice(Number(btn.dataset.i), 1); b.tests = { pickup: b.tests.pickup }; return renderStudio(); }
    if (a === 'jql-test') { const w = btn.dataset.which; const jql = w === 'pickup' ? (b.customJql ? b.wf.jql : builtJql(b)) : b.filters[Number(w)]?.jql; const ask = b.tests[w] = { busy: true }; renderStudio(); const r = await S().jqlTest({ site: b.jira.site, email: b.jira.email, jql }); if (b.tests[w] === ask) b.tests[w] = r; return renderStudio(); }
    if (a === 'stage-status' || a === 'never') { const arr = a === 'never' ? b.practices.moves.never : b.stages[Number(btn.dataset.i)].statuses; const n = btn.dataset.name; const i = arr.indexOf(n); if (i >= 0) arr.splice(i, 1); else arr.push(n); studio.note = null; return renderStudio(); }
    if (a === 'add-stage') { let tpl = {}; try { tpl = btn.dataset.tpl ? JSON.parse(btn.dataset.tpl) : {}; } catch { tpl = {}; } b.stages.push(newStage(tpl)); return renderStudio(); }
    if (a === 'del-stage') { b.stages.splice(Number(btn.dataset.i), 1); return renderStudio(); }
    if (a === 'env-from-files') { for (const x of b.repoInfo?.envEnvironments ?? []) { if (!x.url) continue; const same = b.environments.find((e) => e.name === x.name || e.url === x.url); if (same) same.envFile = x.file; else b.environments.push({ name: x.name, url: x.url, envFile: x.file }); } return renderStudio(); }
    if (a === 'add-prop') { b.properties.push({ name: '', description: '', secret: true, value: '' }); return renderStudio(); }
    if (a === 'del-prop') { b.properties.splice(Number(btn.dataset.i), 1); return renderStudio(); }
    if (a === 'env-offer') { const x = folderOffers(b)[Number(btn.dataset.i)]; if (x) { const { url } = x; const e = { ...(x.envFile ? { envFile: x.envFile } : {}), name: freeName(x.name ? x.name : /stag/i.test(url) ? 'staging' : /local|127\.0/i.test(url) ? 'local' : 'test', b.environments, 'name'), url }; b.environments.push(e); (b.found ??= { env: [], acc: [], seed: '', source: false }).env.push({ of: e, name: e.name, url }); } return renderStudio(); }
    if (a === 'add-env') { b.environments.push({ name: '', url: '' }); return renderStudio(); }
    if (a === 'del-env') { b.environments.splice(Number(btn.dataset.i), 1); return renderStudio(); }
    if (a === 'add-account') { b.accounts.push({ label: '', username: '', password: '', env: '' }); return renderStudio(); }
    if (a === 'del-account') { b.accounts.splice(Number(btn.dataset.i), 1); return renderStudio(); }
    return;
  }
  const pid = studio.pid; const t = ticket();
  // the button is about the project, and in the ticket's panel the ticket, it was drawn for: another one opened since, and it does nothing
  if (pid !== from.pid || drawnPid !== pid || (studio.sel !== from.sel && btn.closest('#s-panel'))) return;
  // another ticket was chosen in the same instant and is not drawn yet: this button is still the last one's, and does nothing
  if (t && studio.drawn !== t.key && btn.closest('#s-panel')) return;
  if (a === 'next-draft') return openTicketCard(btn.dataset.key);
  if (a === 'select') { studio.next = null; readNote(); if (typeof panelGivesWay === 'function') panelGivesWay(); studio.view = 'tickets'; if (studio.sel !== btn.dataset.key || waitsForMe(t)) { studio.pane = 'overview'; studio.det = null; if (state.viewer) { state.viewer = null; showViewer(); } } studio.sel = btn.dataset.key; studio.eventsRun = undefined; if (studio.texts?.[studio.sel]) studio.texts[studio.sel].poll = undefined; /* read again */ await loadStatus(); return renderStudio(); }
  if (a === 'filter') { studio.jira = null; const i = btn.dataset.i; studio.filter = i === '' ? null : i === 'sprint' ? 'sprint' : Number(i); return askFilter(); }
  if (a === 'ask-jira') return findTickets(studio.q);
  if (a === 'find-clear') { studio.q = ''; studio.jira = null; renderStudio(); return $('#s-find')?.focus(); }
  if (a === 'sign-in') return openSettings();
  if (a === 'add-filter-chip') { await openSettings(); return addFilterRow(pid); }
  if (a === 'open-project-settings') { await openSettings(); document.querySelector('#sheet [data-group=project]')?.scrollIntoView({ block: 'start' }); return; }
  // Test this: queue it, and start it now when nothing else runs (the same single-run rule as the loop)
  if (a === 'test-this') {
    const key = btn.dataset.key;
    const r = await withOk(pid, key, {}, () => act('test-this', async () => { const q = await S().enqueue(pid, key); if (!q?.ok) return q; const s = await S().status(pid); return s?.active ? S().runAfter(pid, key) : S().run(pid, key); }, key));
    if (r?.ok && studio.pid === pid) { if (studio.sel !== key) { studio.det = null; studio.sel = key; } Object.assign(studio, { view: 'tickets', pane: 'overview', eventsRun: undefined }); await refreshFound(); } // its page says when it starts
    return;
  }
  if (a === 'run-key') {
    const key = btn.dataset.key;
    const r = await withOk(pid, key, {}, () => act('run-key', async () => { const q = await S().enqueue(pid, key); if (!q?.ok) return q; const s = await S().status(pid); return s?.active ? S().runAfter(pid, key) : S().run(pid, key); }, key));
    if (r?.ok && studio.pid === pid) { studio.filter = null; studio.sel = key; studio.eventsRun = undefined; await loadStatus(); renderStudio(); }
    return;
  }
  if (a === 'dequeue') { const r = await act('dequeue', () => S().dequeue(pid, btn.dataset.key ?? studio.sel), btn.dataset.key ?? studio.sel); if (r?.ok !== false) { await loadStatus(); await refreshFound(); } return; }
  if (a === 'enqueue') { const r = await act('enqueue', () => S().enqueue(pid, btn.dataset.key ?? studio.sel), btn.dataset.key ?? studio.sel); if (r?.ok !== false) { await loadStatus(); await refreshFound(); } return; }
  if (a === 'poll') return act('poll', () => S().poll(pid));
  if (a === 'toggle') {
    // who stands for the switch is read now: a session attached a moment ago is asked in its own words, and only after
    // the person saw them. told: the attached session they agreed to message; main sends to no other
    // (what was pressed is what the switch showed: when that changed meanwhile and is so already, nothing is left to do)
    const want = btn?.getAttribute('aria-pressed') ? btn.getAttribute('aria-pressed') !== 'true' : !studio.status?.on;
    await loadStatus(); if (studio.pid !== pid || !studio.status) return; if (!!studio.status.on === want) return renderStudio(); const told = () => { const x = studio.status.auto; return x?.owned === false && x.job && localStorage.getItem(`attachedAsk:${x.job}`) ? x.job : null; };
    // the first time it is switched on for a project (Test Lab's own runner): what it will do, and how results are posted
    if (want && !studio.status.auto && !localStorage.getItem(`autoPickupAsked:${pid}`)) {
      const c = await confirmAutoPickup(pid); if (!c) return;
      await act('toggle', () => S().on(pid, true, null));
      // asked only once it is on; a switch that was refused leaves the permissions as they were
      if (studio.status?.on) localStorage.setItem(`autoPickupAsked:${pid}`, '1');
      else if (c.was) { const note = studio.note; await S().savePermission({ pid, permissions: c.was }); await loadStudio(); studio.note = note; renderStudio(); }
      return;
    }
    // an attached session stands for the switch here: the click sends it a message. The first time for that session,
    // the person sees exactly what is sent, and can leave it; after that the switch just asks.
    const au = studio.status.auto;
    if (au && au.owned === false && au.up && au.job && !localStorage.getItem(`attachedAsk:${au.job}`)) {
      const on = want; const text = await window.lab.coordinatorAskText(on);
      const yes = await confirmDialog(`<h3>Ask ${esc(au.name)} to ${on ? 'start' : 'stop'} its ticket watcher?</h3><div id="attached-ask">This sends one message to ${esc(au.name)} asking it to ${on ? 'start' : 'stop'} its ticket watcher. Test Lab does not test tickets itself while ${esc(au.name)} does.</div><div class="s-part">The message</div><pre class="ask-text" id="attached-ask-text">${esc(text)}</pre><div class="faint">Asked once for this session: later clicks on the switch send their message at once.</div>`, [['no', 'Not now'], ['send', 'Send the message', 'primary']]);
      if (yes !== 'send') return;
      localStorage.setItem(`attachedAsk:${au.job}`, '1');
      return act('toggle', () => S().on(pid, on, au.job));
    }
    { const job = told(); return act('toggle', () => S().on(pid, want, job)); }
  }
  if (a === 'foreign-back') { studio.pane = 'overview'; return showLoop(); }
  if (a === 'tools') { studio.showTools = !studio.showTools; return renderStudio(); }
  // the lane link: the Loop, on that lane
  if (a === 'lane') return showLoop(btn.dataset.lane);
  if (a === 'loop-key') { const k = btn.dataset.openKey; const it = state.model?.items?.find((i) => i.ticket === k) ?? (state.model?.tickets?.[k] ? { ticket: k, ticketTitle: state.model.tickets[k].title, lane: null } : null); if (it) openLoopTicket(it); return; }
  if (a === 'loop-all') { studio.loopAll = true; return renderStudio(); }
  if (a === 'env-change') { await openSettings(); const i = document.querySelector('#sheet [data-sheet-env]'); i?.scrollIntoView({ block: 'center' }); i?.focus(); return; }
  if (a === 'pane') return setPane(btn.dataset.pane, { focusInput: true });
  if (!t) return;
  if (a === 'run-without') { const r = await withOk(pid, t.key, { withoutUntrusted: true }, () => act('run', async () => { await S().requeue(pid, t.key); return S().run(pid, t.key, { withoutUntrusted: true }); }, t.key, pid)); if (r?.ok) { studio.eventsRun = undefined; await loadStatus(); renderStudio(); } return; }
  if (a === 'start-over') {
    const yes = await confirmDialog(`<h3>Start ${esc(t.key)} over?</h3>${ofProject(pid)}<div class="dim">A fresh run: what the run that did not finish did is not continued.</div>${quietKeeps()}`, [['keep', 'Keep it'], ['over', 'Start over', 'danger']]);
    if (yes !== 'over') return;
    const r = await withOk(pid, t.key, {}, () => act('run', async () => { await S().requeue(pid, t.key); return S().run(pid, t.key); }, t.key, pid)); if (r?.ok) { studio.eventsRun = undefined; await loadStatus(); renderStudio(); } return;
  }
  if (a === 'run-after') return act('run', () => S().runAfter(pid, t.key), t.key);
  if (a === 'request-yes' || a === 'request-no') {
    const r = (t.requests ?? []).find((x) => x.id === btn.dataset.id); if (!r || isBusy(`req:${r.id}`, t.key)) return;
    return act(`req:${r.id}`, () => S().decideRequest(pid, t.key, r.id, a === 'request-yes' ? { approve: true, sha: r.sha, to: r.to ?? null } : { approve: false }), t.key);
  }
  if (a === 'retry-post') { if (isBusy('retry', t.key)) return; return act('retry', () => S().retryPost(pid, t.key, btn.dataset.of), t.key); }
  if (a === 'leave-kept') { const r = await act('drop', () => S().leaveKept(pid, t.key, btn.dataset.of), t.key); ($('#studio [data-kept] button:not(:disabled), #studio [data-unknown] button') ?? $('#studio .runctl button:not(:disabled)') ?? $('#studio .s-ticket.on'))?.focus({ preventScroll: true }); return r; } // (its box is gone: the next one, or what the ticket offers)
  if (a === 'run') { const r = await withOk(pid, t.key, {}, () => act('run', async () => { if (t.state !== 'queued') await S().requeue(pid, t.key); return S().run(pid, t.key); }, t.key, pid)); if (r?.ok) { studio.eventsRun = undefined; await loadStatus(); renderStudio(); } return; }
  if (a === 'stop') {
    const running = studio.status.active?.key === t.key;
    const yes = await confirmDialog(`<h3>Stop ${esc(t.key)}?</h3>${ofProject(pid)}<div>The run ends where it is and nothing is posted. Its session is kept, so you can continue it later from where it stopped.</div>`, [['keep', running ? 'Keep running' : 'Keep it paused'], ['stop', 'Stop the run', 'danger']]);
    if (yes !== 'stop') return;
    return act('stop', () => S().stop(pid, t.key), t.key, pid);
  }
  // run again: the same scenarios on the latest build; a draft that waits is discarded only after a yes
  if (a === 'again') {
    if ((t.state === 'awaiting-approval' || t.state === 'rejected') && t.draft) {
      const yes = await confirmDialog(`<h3>Run ${esc(t.key)} again?</h3>${ofProject(pid)}<div>The draft ${t.state === 'rejected' ? 'you did not post' : 'waiting now'} ${esc(postRecord.asideSays(t))}${postRecord.typedIn(t.draft) ? ', with your edits. It stays until you bring it back' : '. The last 6 drafts nobody changed are kept, and every one you changed'}. ${esc(t.outside ? 'It is outside the pickup filter, so the new draft waits for your approval whatever is switched on.' : thenWhat(project().workflow.permissions, project().practices))}</div>${quietKeeps()}`, [['keep', 'Keep the draft'], ['again', 'Set aside and run again', 'primary']]);
      if (yes !== 'again') return;
    }
    const r = await withOk(pid, t.key, {}, () => act('run', async () => { await S().requeue(pid, t.key); return S().run(pid, t.key, { again: true }); }, t.key, pid));
    if (r?.ok) { studio.eventsRun = undefined; await loadStatus(); renderStudio(); }
    return;
  }
  if (a === 'call-off') return act('stop', () => S().stop(pid, t.key), t.key, pid);
  if (a === 'pause') return act('pause', () => S().pause(pid), t.key);
  if (a === 'resume') { const r = await withOk(pid, t.key, { resume: true }, () => act('resume', () => S().resume(pid, t.key), t.key, pid)); if (r?.ok) { studio.eventsRun = undefined; await loadStatus(); renderStudio(); } return; }
  if (a === 'open-session') { const tk = (studio.status?.tickets ?? []).find((x) => x.key === btn.dataset.key); return openSessionOf(pid, btn.dataset.key, sessionRun(tk)?.id ?? null); }
  // an attachment opens in Test Lab's viewer (videos play, images show), with the other attachments a step away
  if (a === 'view-attachment') {
    const kind = (n) => { const ext = String(n).split('.').pop().toLowerCase(); return ['mp4', 'webm', 'mov'].includes(ext) ? 'video' : ['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext) ? 'image' : ext === 'md' ? 'doc' : 'text'; };
    return openViewer((t.draft?.attachments ?? []).map((x) => ({ path: x.path, name: x.name, size: x.size, kind: kind(x.name) })), Number(btn.dataset.i));
  }
  if (a === 'view-defect-attachment') {
    const kind = (n) => { const ext = String(n).split('.').pop().toLowerCase(); return ['mp4', 'webm', 'mov'].includes(ext) ? 'video' : ['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext) ? 'image' : ext === 'md' ? 'doc' : 'text'; };
    return openViewer((t.draft?.defects?.[Number(btn.dataset.i)]?.attachments ?? []).map((x) => ({ path: x.path, name: x.name, size: x.size, kind: kind(x.name) })), Number(btn.dataset.j));
  }
  if (a === 'drop-defect-attachment') return swapFile(btn, () => S().dropDefectAttachment(pid, t.key, btn.dataset.uid, btn.dataset.path), t.key);
  if (a === 'attach-to-defect') return swapFile(btn, () => S().attachToDefect(pid, t.key, btn.dataset.uid, btn.dataset.path), t.key);
  // the one post: the owner's edits go in first (each re-fingerprints the draft), then a confirm lists every write
  // of exactly that draft; only "post" there sends it
  if (a === 'approve') {
    if (isBusy('approve', t.key) || document.querySelector('#overlay .dialog')) return;
    const saved = begin('approve', t.key); let kept; try { kept = await saveTyped(t); } finally { saved(); } const bad = kept.ok ? null : kept; const fp = kept.sha;
    // the question is about the ticket whose button was pressed, by its key; one that is no longer open is not asked about
    await loadStatus(); const t2 = studio.pid === pid ? studio.status?.tickets.find((x) => x.key === t.key) : null; renderStudio();
    if (bad) { say(bad.error ?? 'That did not work.', t.key); return renderStudio(); }
    if (studio.pid !== pid || studio.sel !== t.key) return;
    if (!t2?.draft || t2.draft.sha !== fp) { say('The draft changed. Read it again, then post.', t.key); return renderStudio(); }
    const again = new Set(); const answer = await askPost(t2, pid, again);
    if (answer === 'hide') return hideTyped(pid, t.key); if (answer !== 'post') return;
    const r = await act('approve', () => S().approve(pid, t.key, fp, [...again]), t.key, pid);
    if (!r?.ok || (r.writes ?? []).some((w) => !w.ok) || studio.pid !== pid || studio.sel !== t.key || ticket()?.state !== 'posted') return r;
    studio.next = t.key; renderStudio(); if (!typing()) ($('#studio [data-s=next-draft]') ?? $('#studio #pin'))?.focus({ preventScroll: true }); $('#studio .s-pane')?.scrollTo({ top: 0 }); return r;
  }
  if (a === 'recheck') return act('recheck', async () => { const kept = await saveTyped(t); return kept.ok ? S().recheck(pid, t.key) : kept; }, t.key);
  if (a === 'earlier-all') { studio.earlierAll = t.key; renderStudio(); land($('#earlier-draft [data-older]'))?.focus({ preventScroll: true }); return; } // (on the first one just opened: Tab goes to its button)
  if (a === 'restore-draft') return act('restore-draft', () => S().restoreDraft(pid, t.key, btn.dataset.at ?? 0), t.key);
  // "don't post" keeps the draft, with what was typed into it (an edit that cannot be saved, such as an emptied comment, stops here)
  if (a === 'reject') return act('reject', async () => { const kept = await saveTyped(t); return kept.ok ? S().reject(pid, t.key) : kept; }, t.key);
  if (a === 'text-back') { noLongerEmpty(t.key); if (studio.commentEdits) delete studio.commentEdits[editKey(t)]; const box = $('#studio [data-draft]'); if (box) box.value = t.draft.text; studio.kept[`edit:${t.key}`] = true; renderStudio(); return $('#studio [data-draft]')?.focus(); }
  if (a === 'reopen') return act('reopen', () => S().reopen(pid, t.key, btn.dataset.what), t.key);
  // (by the bug's id or the file's path: the list may have changed since the button was drawn)
  if (a === 'hide-typed') return hideTyped(pid, t.key);
  if (a === 'look-pr') { const r = await act('drop', () => S().lookPr(pid, t.key), t.key); ($('#studio [data-s=look-pr]') ?? $('#studio [data-s=drop-pr]') ?? $('#studio [data-s=approve]'))?.focus({ preventScroll: true }); return r; }
  if (a === 'drop-pr' || a === 'restore-pr') { const r = await act('drop', () => (a === 'drop-pr' ? S().dropPr : S().restorePr)(pid, t.key), t.key); $(`#studio [data-s=${a === 'drop-pr' ? 'restore-pr' : 'drop-pr'}]`)?.focus({ preventScroll: true }); return r; }
  if (a === 'drop-defect') return act('drop', () => S().dropDefect(pid, t.key, btn.dataset.uid), t.key);
  if (a === 'maybe-there' || a === 'maybe-not') { const r = await act('drop', () => S().answerMaybe(pid, t.key, btn.dataset.id, a === 'maybe-there'), t.key); $('#studio [data-asks] button, #studio [data-unknown] button, #studio [data-s=approve]')?.focus({ preventScroll: true }); return r; }
  if (a === 'restore-defect') return act('drop', () => S().restoreDefect(pid, t.key, btn.dataset.uid), t.key);
  if (a === 'all-files') { studio.allFiles = !studio.allFiles; return renderStudio(); }
  if (a === 'drop-attachment') return swapFile(btn, () => S().dropAttachment(pid, t.key, btn.dataset.path), t.key);
  if (a === 'attach-file') {
    const i = (t.draft?.attachments ?? []).findIndex((x) => x.path === btn.dataset.path);
    return swapFile(btn, () => (i >= 0 ? S().dropAttachment(pid, t.key, btn.dataset.path) : S().attachFile(pid, t.key, btn.dataset.path)), t.key);
  }
});

// a letter still being composed (an input method) is not drawn over
for (const [ev, on] of [['compositionstart', true], ['compositionend', false]]) document.addEventListener(ev, () => { studio.composing = on; });

// While the projects view is open, the keyboard belongs to it.
document.addEventListener('keydown', (e) => {
  if (!studio.open) return;
  if (document.querySelector('#sheet:not([hidden])')) return;
  if (leavesSession(e)) { e.preventDefault(); e.stopPropagation(); sessionsClick({ dataset: { s: 'sessions-back' } }); return; }
  // the console (and its terminal) keeps its own keyboard while it is open over Projects
  if (e.target?.closest?.('#chat, #session-console') || inTerm(e.target)) return;
  e.stopPropagation();
  // the Sessions page: j / k, Enter and Esc are its own; s opens it from anywhere in Projects
  if (!document.querySelector('#overlay .dialog') && sessionsKey(e)) { e.preventDefault(); return; }
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && !deadTerm(e.target);
  // the preview in place: Esc closes it, ← → step through its list (in a text box they move the text cursor)
  if (state.viewer && !e.metaKey && !e.ctrlKey) { if (e.key === 'Escape') { e.preventDefault(); state.viewer = null; showViewer(); return; } if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !typing) { e.preventDefault(); stepViewer(e.key === 'ArrowLeft' ? -1 : 1); return; } }
  if (state.viewer && e.target?.closest?.('#preview, #viewer')) return; // its own buttons and scrolling; no shortcut reaches the page below
  if (e.target.id === 's-find' && e.key === 'Enter') { e.preventDefault(); findTickets(e.target.value); return; }
  // Esc in the search: clear it (a second Esc leaves the box)
  if (e.target.id === 's-find' && e.key === 'Escape') { e.preventDefault(); if (e.target.value || studio.jira) { studio.q = ''; studio.jira = null; renderStudio(); $('#s-find')?.focus(); } else e.target.blur(); return; }
  if (e.key === '/' && !typing && !studio.builder && !document.querySelector('#overlay .dialog')) { e.preventDefault(); $('#s-find')?.focus(); $('#s-find')?.select(); return; }
  // the ticket's tablist: ← → move (wrapping), Home and End go to the ends; 1–6 choose a tab from anywhere on the page
  const ids = (studio.foreign ? FOREIGN_TABS : TICKET_TABS).map(([id]) => id); const at = Math.max(0, ids.indexOf(studio.pane)); // (a tab this page does not have is drawn as its first)
  if (e.target.getAttribute?.('role') === 'tab' && e.target.closest('#studio') && ['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) {
    e.preventDefault(); const i = at;
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length;
    return setPane(ids[to], { focusTab: true });
  }
  if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && /^[1-6]$/.test(e.key) && ids[Number(e.key) - 1] && shownKey() && !studio.builder && !document.querySelector('#overlay .dialog')) { e.preventDefault(); return setPane(ids[Number(e.key) - 1]); }
  // the rest of the shortcuts list: j/k (↑ ↓) next and previous ticket, r goes to the ticket's run control, c the console,
  // "," Settings, Esc closes the console
  const free = !typing && !e.metaKey && !e.ctrlKey && !e.altKey && !studio.builder && !document.querySelector('#overlay .dialog');
  if (free && e.key === 'Escape' && studio.foreign) { e.preventDefault(); return showLoop(); }
  if (free && ['j', 'k', 'ArrowDown', 'ArrowUp'].includes(e.key) && e.target.getAttribute?.('role') !== 'tab') {
    const rows = [...document.querySelectorAll('#studio .s-ticket[data-key]')]; if (!rows.length) return;
    e.preventDefault(); const i = rows.findIndex((b) => b.dataset.key === studio.sel);
    const to = rows[Math.max(0, Math.min(rows.length - 1, i < 0 ? 0 : i + (['j', 'ArrowDown'].includes(e.key) ? 1 : -1)))];
    if (to.dataset.key !== studio.sel) { to.click(); requestAnimationFrame(() => document.querySelector(`#studio .s-ticket[data-key="${CSS.escape(to.dataset.key)}"]`)?.scrollIntoView({ block: 'nearest' })); }
    return;
  }
  // r goes to the run control and stops there: a run starts with Enter on it, never with one slip of a key
  if (free && e.key === 'r') { const b = document.querySelector('#studio .s-pane .runctl button:not([data-s=stop]):not([data-s=dequeue]):not(:disabled)') ?? document.querySelector('#no-achilles .btn.primary:not(:disabled)'); if (b) { e.preventDefault(); b.focus({ focusVisible: true }); } return; }
  if (free && e.key === 'c') { e.preventDefault(); return openCoordinator(); }
  if (free && e.key === 's') { e.preventDefault(); return showSessions(); }
  if (free && e.key === ',') { e.preventDefault(); return openSettings(); }
  // Projects is home: Esc never closes it, it only leaves a text box
  if (e.key === 'Escape' && typing) e.target.blur();
}, true);

let studioTimer = null;
S().onChanged(async ({ pid, runId, event, achilles, engine }) => {
  if (engine && sheet.mode === 'settings') { await loadAppInfo(); renderSheet(); }
  if (engine) { if (studio.open) { await loadStudio(); renderStudio(); } return; }
  if (achilles) { if (sheet.mode === 'settings') { await loadAppInfo(); renderSheet(); } if (studio.open) { await loadStudio(); if (!studio.builder) renderStudio(); } if (sheet.mode === 'settings') { await loadAppInfo(); renderSheet(); } return; }
  if (!studio.open || pid !== studio.pid) return;
  if (event && runId === studio.eventsRun) {
    studio.events.push(event);
    const log = $('#studio .s-log');
    if (log && !['question', 'permission', 'request-closed', 'turn'].includes(event.kind)) { const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 80; const html = eventHtml(event); if (html) { if (studio.events.length === 1) log.innerHTML = ''; log.insertAdjacentHTML('beforeend', html); if (stick) log.scrollTop = log.scrollHeight; } return; }
  }
  clearTimeout(studioTimer);
  studioTimer = setTimeout(async () => { if ($('#s-say') === document.activeElement && $('#s-say').value) return; if (studio.composing) return; await loadStatus(); renderStudio(); }, 150);
});

// a <details> on the ticket page that keeps its open state through redraws (data-keep names it); one whose body is
// drawn only when open (a bug's evidence) is drawn on opening
document.addEventListener('toggle', (e) => {
  const el = e.target; const id = el?.dataset?.keep; if (!id || !el.closest?.('#studio') || studio.drawnPid !== studio.pid) return;
  studio.kept[id] = el.open;
  if (el.open && el.classList.contains('s-bug') && !el.querySelector('.s-bug-body')) renderStudio();
}, true);
// "toggle" comes a moment after the press: a redraw in between (a run's news) drew it shut again, so the press says it first
document.addEventListener('click', (e) => { const el = e.target.closest?.('#studio summary')?.parentElement; if (el?.dataset.keep && !e.defaultPrevented && studio.drawnPid === studio.pid) studio.kept[el.dataset.keep] = !el.open; });
