/* Settings and onboarding. Secret values are never sent to this window: a secret field only knows
   whether something is saved, and what you type goes straight to the main process on Save. */
'use strict';

const sheet = { mode: null, data: null, step: 0, values: {}, target: null, note: null, busy: false, jiraTest: null };
let ONBOARD_STEPS = ['welcome', 'machine', 'atlassian', 'accounts', 'services', 'finish'];

async function openSettings() { if (sheet.mode === 'settings') return; if (typeof panelGivesWay === 'function') panelGivesWay(); for (const u of sheet.undos ?? []) clearTimeout(u.timer); Object.assign(sheet, { mode: 'settings', values: {}, note: null, jiraTest: null, github: null, envEdit: null, envNote: null, envFail: false, jira: null, qnote: null, permNote: null, leaves: false, access: null, removeNote: null, engineNo: null, autoFail: null, held: null, said: null, undos: [], statuses: null, statusFail: null, disc: null, custom: null, projects: null, qedit: null }); /* nothing of the last opening is drawn, or its rows would be kept and saved over what came since */ chat.sessions = null; /* the list of sessions is read when it is asked for */ loadNotify(); await loadAppInfo(); seedQueries(); await reloadSheet(); refreshHealth(); loadStatuses(); loadFound(); loadCustom(); }
// Settings is about the active project (the switcher picks it)
const sheetProject = () => (sheet.projects ?? []).find((x) => x.id === (typeof studio !== 'undefined' ? studio.pid : null) ?? sheet.studio?.active) ?? (sheet.projects ?? []).find((x) => x.id === sheet.studio?.active) ?? sheet.projects?.[0] ?? null;
const filterRow = (f) => ({ ...f, stored: { name: f.name, jql: f.jql } });
const filterProblem = (f) => (!f.name.trim() ? 'Give it a name.' : !f.jql.trim() ? 'Give its query.' : null);
// what is saved of them: the complete rows; one being emptied stays as it was stored (only "remove" takes a filter away)
const fullFilters = (e) => e.filters.filter((f) => !filterProblem(f) || f.stored).map((f) => (filterProblem(f) ? f.stored : { name: f.name.trim(), jql: f.jql.trim() }));
function seedQueries() { sheet.qedit = {}; for (const p of sheet.projects ?? []) sheet.qedit[p.id] = { jql: p.workflow.jql ?? '', filters: (p.filters ?? []).map(filterRow), known: (p.filters ?? []).map((f) => f.name), tests: {} }; }
// the project's statuses and issue types, read from Jira: what its moves, bugs and never-touch list choose from
// An answer that is none is kept as why, never as "this project has no statuses", and asked again (again: true).
let statusAsk = 0;
async function loadStatuses(again = false) {
  const p = sheetProject(); if (!p || (!again && sheet.statuses?.[p.id])) return; const ask = statusAsk += 1; if (again) { (sheet.statusFail ??= {})[p.id] = null; renderSheet(); }
  const r = await window.lab.studio.jiraDiscover({ site: p.jira.site, email: p.jira.email, projectKey: p.jira.projectKey }).catch((err) => ({ ok: false, error: err.message }));
  if (ask !== statusAsk) return; // asked again since: that answer counts
  (sheet.statusFail ??= {})[p.id] = r?.ok ? null : r?.error || 'no answer';
  (sheet.statuses ??= {})[p.id] = r?.ok ? (r.statuses ?? []).map((x) => x.name ?? x).filter(Boolean) : null; (sheet.disc ??= {})[p.id] = r?.ok ? r : null;
  if (sheet.mode === 'settings') renderSheet();
}
async function loadAppInfo() { const st = await window.lab.studio.state(); sheet.projects = st.projects ?? []; sheet.studio = st; sheet.app = await window.lab.appInfo(); }
async function openOnboarding() { if (sheet.mode === 'settings' && !await leaveSheet()) return; Object.assign(sheet, { mode: 'onboarding', step: 0, values: {}, note: null, jiraTest: null }); await reloadSheet(); }
function closeSheet() { const had = $('#sheet')?.contains(document.activeElement); const settings = sheet.mode === 'settings'; sheet.mode = null; renderSheet(); if (settings && studio.builder?.id) syncBuilder().then(() => renderStudio()).catch(() => {}); if (had && !studio.builder) $('#gear')?.focus({ preventScroll: true }); }
// saves on their way, so that closing right after typing waits for them instead of calling them unsaved
const saves = new Set();
const saving = (p) => { saves.add(p); Promise.resolve(p).catch(() => {}).finally(() => saves.delete(p)); return p; };
// everything in Settings that was typed or chosen and is not saved: [what it is, its name, why]
function unsavedIn(p) {
  const x = sheet.access?.[p.id] ?? { env: [], acc: [] }; const e = sheet.qedit?.[p.id]; const any = (...v) => v.some((t) => String(t ?? '').trim()); const box = (sel) => document.querySelector(`#sheet ${sel}`)?.value ?? ''; const out = [];
  const row = (what, name, problem, begun, same) => { if (problem ? begun : !same) out.push([what, name, problem ?? 'It could not be saved.']); };
  if (e && e.jql.trim() !== (p.workflow.jql ?? '').trim()) out.push(['The pickup query', '', 'It is saved with "save the query".']);
  for (const f of e?.filters ?? []) row('The filter', f.name.trim() || f.stored?.name, filterProblem(f), f.stored || any(f.name, f.jql), f.stored && f.stored.name === f.name.trim() && f.stored.jql === f.jql.trim());
  for (const s of stageEnvs(p)) { const to = envPick(p, s); if (to) out.push([`${to}, chosen for the stage`, s.name, `It is saved with "Test on ${to}".`]); }
  const saved = (r) => r.stored && [r.sent, typedOf(r.stored)].includes(typedOf(r));
  for (const r of x.env) row('The environment', r.name.trim() || r.stored?.name, envProblem(r, x.env), r.stored || any(r.name, r.url), saved(r));
  x.acc.forEach((r, i) => { const pw = box(`[data-access="acc:${i}:password"]`); row('The account', r.label.trim() || r.stored?.label, accProblem(r, x.acc), r.stored || pw || any(r.label, r.username), saved(r) && !pw); });
  out.push(...customUnsaved(p));
  const h = sheet.held?.[p.id] ?? {}; const no = (k) => sheet.said?.[k]?.text?.replace(/^Not saved: /, '') ?? 'It could not be saved.'; const refused = (k) => (/^Not saved: /.test(sheet.said?.[k]?.text ?? '') ? no(k) : null);
  if ('notes' in h) out.push(['What you tell every run', '', no('notes')]); if ('practices.testData.seed' in h && !('practices.testData.mode' in h)) out.push(['The seed command', '', no('practices.testData.seed')]);
  if (sheet.envFail) out.push(['The test environment name', sheet.envEdit, sheet.envNote]); if ('practices.defects.mode' in h) out.push(['How bugs are reported', '', refused('practices.defects.mode') ?? 'Choose the issue type for bugs.']); if ('practices.testData.mode' in h) out.push(['The test data choice', '', refused('practices.testData.mode') ?? 'Give the seed command.']);
  for (const k of Object.keys(h)) if (k !== 'notes' && !k.startsWith('practices.testData.') && !(k.startsWith('practices.defects.') && 'practices.defects.mode' in h)) out.push(k.startsWith('stageName.') ? ['The name of a stage', h[k], no(k)] : [PART_LABEL[k] ? `"${PART_LABEL[k]}"` : 'The environment of a stage', '', no(k)]);
  if ((sheet.data?.groups ?? []).some((g) => g.fields.some((f) => { const v = String(sheet.values?.[f.id] ?? '').trim(); return v && v !== String(f.value ?? '').trim(); }))) out.push(['Something in the QA loop workspace\'s own files', '', 'It is saved with "save" there.']);
  if (box('[data-sheet-jira-token]')) out.push(['The new Jira token', '', 'It is saved with "sign in again".']); if (box('[data-sheet-github-token]')) out.push(['The new GitHub token', '', 'It is saved with "save the token".']); if (box('[data-sheet-claude-key]')) out.push(['The Claude API key', '', 'It is saved with "check and save".']);
  return out;
}
// Quitting asks main, and main asks here what Settings holds unsaved (a line each), to say it in its one question.
// As on every way out, the box being typed in is done first, so what saves by itself is saved and not listed.
// The drafts of the tickets come first: what is typed there is saved, and only what cannot be is listed.
async function unsavedAtQuit() {
  const drafts = (await draftsAtQuit().catch(() => [])).map((text) => ({ draft: true, text }));
  if (sheet.mode !== 'settings') return drafts;
  const el = $('#sheet'); const mark = focusMark(el); if (el.contains(document.activeElement)) document.activeElement.blur(); if (el.contains(byKeys.choice?.el ?? null)) takeChoice(); // (behind another window, blur tells nobody)
  while (saves.size) await Promise.allSettled([...saves]);
  const p = sheetProject(); const list = p ? unsavedIn(p) : []; refocus(el, mark);
  return [...drafts, ...list.map(([what, name, why]) => ({ text: `${what}${name ? ` "${name}"` : ''}: not saved. ${why}` }))];
}
// The one way out of Settings: what is not saved is said first, never dropped without a word. Answers whether it closed.
async function leaveSheet() {
  if (sheet.mode !== 'settings') { if (sheet.mode) closeSheet(); return true; }
  if (sheet.leaving) return false; // already asking
  sheet.leaving = true;
  try {
    // leaving with the keyboard: the box being typed in is done, and what it holds is saved like after a click elsewhere
    const el = $('#sheet'); const mark = focusMark(el); if (el.contains(document.activeElement)) document.activeElement.blur(); if (el.contains(byKeys.choice?.el ?? null)) takeChoice();
    while (saves.size) await Promise.allSettled([...saves]);
    const p = sheetProject(); const list = p ? unsavedIn(p) : [];
    if (list.length && await confirmDialog(`<h3>Close without saving?</h3>${list.map(([what, name, why]) => `<div>${what}${name ? ` "${esc(name)}"` : ''}: not saved. ${esc(why)}</div>`).join('')}`, [['close', 'Close, drop it', 'danger'], ['stay', 'Keep editing', 'primary']]) !== 'close') { refocus(el, mark); return false; }
    closeSheet(); if (mark && !studio.builder && document.activeElement === document.body) $('#gear')?.focus({ preventScroll: true }); return true;
  } finally { sheet.leaving = false; }
}
// Settings → App: the version, what runs use, and Achilles with its auto-update switch
function appHtml() {
  const a = sheet.studio?.achilles; const v = sheet.app?.version ?? '?';
  return `<section class="sgroup" data-group="app"><h3>App</h3>
    <div class="kvrow"><span class="dim">Version</span><span>${esc(v)}</span></div>
    ${engineHtml()}
    ${a ? `<div class="kvrow"><span class="dim">Achilles</span><span>${esc(a.version)}</span><button type="button" class="toggle ${a.auto ? 'on' : ''}" data-sheet="achilles-auto" aria-pressed="${a.auto ? 'true' : 'false'}" title="Achilles is checked for a newer release each time Test Lab starts"><span class="sw" aria-hidden="true"></span>auto-update</button>${sheet.checking ? '<span class="dim" role="status" data-achilles-note>checking for a newer one…</span>' : ''}</div>${!sheet.checking && a.note ? `<div class="${a.needsApp ? 'warnline' : 'faint'}" data-achilles-note${a.needsApp ? ' data-needs-app' : ''}>${esc(a.note)}</div>` : ''}${a.unsure ? `<div class="warnline" role="alert" data-achilles-unsure>${esc(a.unsure)}. The npm registry is not asked for a newer Achilles until you switch auto-update on.</div>` : ''}${sheet.autoFail ? `<div class="g fail" style="width:auto;text-align:left" role="alert" data-achilles-failed>${esc(sheet.autoFail)}</div>` : ''}` : ''}${privacyHtml()}</section>`;
}
async function reloadSheet() { sheet.data = await window.lab.settings(sheet.target); sheet.target = sheet.data.target; ONBOARD_STEPS = ['welcome', ...sheet.data.groups.map((g) => g.id), 'finish']; renderSheet(); }

function fieldHtml(f) {
  const typed = sheet.values[f.id];
  const dot = `<span class="g ${f.set ? 'pass' : f.optional ? 'idle' : 'warn'}" title="${f.set ? 'saved' : 'not set'}">${f.set ? '●' : '○'}</span>`;
  let input;
  if (f.options) {
    const cur = typed ?? f.value;
    input = `<span class="sel"><select data-field="${esc(f.id)}"><option value="">choose…</option>${f.options.map((o) => `<option ${cur === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>${icon('chevron')}</span>`;
  } else if (f.secret) {
    input = `<input type="password" data-field="${esc(f.id)}" value="${esc(typed ?? '')}" placeholder="${f.set ? 'saved · leave empty to keep it' : 'not set'}" autocomplete="off" spellcheck="false">`;
  } else {
    input = `<input type="text" data-field="${esc(f.id)}" value="${esc(typed ?? f.value)}" placeholder="${f.optional ? 'optional' : 'not set'}" autocomplete="off" spellcheck="false">${f.folder ? `<button class="btn" data-sheet="browse" data-for="${esc(f.id)}">browse…</button>` : ''}`;
  }
  const names = ` aria-label="${esc(f.label)}"${f.hint ? ` aria-description="${plainWords(f.hint)}"` : ''}`; input = input.replace(/<(input|select|textarea)\b/, (t) => `${t}${names}`);
  return `<label class="field"><span class="fl">${dot}${esc(f.label)}${f.optional ? ' <span class="faint">optional</span>' : ''}</span><span class="fi">${input}</span>${f.hint ? `<span class="fh">${esc(f.hint)}</span>` : ''}</label>`;
}

function groupHtml(g, { withAsk = false } = {}) {
  const jira = g.id === 'atlassian';
  const t = sheet.jiraTest;
  return `<section class="sgroup" data-group="${esc(g.id)}">
    <h3>${esc(g.title)}</h3>
    <p class="dim">${esc(g.intro)}</p>
    ${withAsk && g.ask ? `<div class="ask"><b>Where to get this.</b> ${esc(g.ask)}${g.link ? ` <a data-ext="${esc(g.link)}">open the page ↗</a>` : ''}</div>` : ''}
    ${g.unreadable ? `<p data-unreadable>${esc(g.file)} ${esc(g.unreadable)}, so nothing can be saved in it and its values may not show here.</p>` : ''}${jira && sheet.data.tokenFolder ? `<p data-unreadable>${esc(sheet.data.tokenFile)} is a folder, not a file, so the token cannot be read or saved.</p>` : ''}
    ${g.fields.map(fieldHtml).join('')}
    ${jira ? `<div class="frow2"><button class="btn" data-sheet="test-jira">test sign-in</button>${t ? `<span class="${t.ok ? 'g pass' : 'g fail'}" style="width:auto">${t.ok ? `✓ signed in as ${esc(t.name)}` : `✗ ${esc(t.error)}`}</span>` : ''}</div>` : ''}
    <p class="faint saved-in">Saved in ${esc(g.file ?? 'the checkout you choose under “This machine”')}${jira && sheet.data.tokenFile ? `; the token in ${esc(sheet.data.tokenFile)}` : ''}</p>
  </section>`;
}

function checksHtml() {
  return `<div class="checks">${sheet.data.checks.map((c) => `<div><span class="g ${c.ok ? 'pass' : 'warn'}">${c.ok ? '✓' : '○'}</span>${esc(c.label)} <span class="faint">${esc(c.detail)}</span></div>`).join('')}</div>`;
}

// The Jira queries each project picks tickets up with, and its saved filters; edited in the project's workflow step.
// Notifications: which events Test Lab tells you about, a test notification and what macOS did with it
function notificationsHtml() {
  const n = sheet.notify;
  if (!n) return '<section class="sgroup" id="notify-settings" data-group="notifications"><h3>Notifications</h3><p class="dim">reading…</p></section>';
  const t = n.test;
  const off = t && t.state !== 'shown';
  return `<section class="sgroup" id="notify-settings" data-group="notifications"><h3>Notifications</h3>
    <p class="dim">Test Lab tells you when something needs you, once per event; clicking one opens it.</p>
    ${n.unsure ? `<p class="n-status bad" role="alert" data-notify-unsure>${esc(n.unsure)}: every kind counts as on. Choose again what you want to be told.</p>` : ''}
    ${n.kinds.map((k) => `<label class="n-kind"><input type="checkbox" data-notify-kind="${esc(k.id)}" ${k.on ? 'checked' : ''}><span>${esc(k.label)}${k.hint ? ` <span class="faint">· ${esc(k.hint)}</span>` : ''}</span></label>`).join('')}
    ${n.failed ? `<p class="n-status bad" role="alert" data-notify-failed>${esc(n.failed)}</p>` : ''}
    <div class="frow2"><button class="btn" data-sheet="notify-test" ${n.busy ? 'disabled' : ''}>${n.busy ? 'sending…' : 'send a test notification'}</button>${n.mac || n.win ? `<button class="btn ${off ? 'primary' : ''}" data-sheet="notify-system">${n.mac ? 'open System Settings → Notifications → Test Lab' : 'open Windows Settings → Notifications'}</button>` : ''}</div>
    <p class="n-status ${t ? (t.state === 'shown' ? 'ok' : 'bad') : 'dim'}">${t ? esc(t.text) : `Not tested yet. If notifications never appear, ${n.mac ? 'macOS' : n.win ? 'Windows' : 'the system'} has them off for Test Lab.`}${off && n.mac ? ' Turn on "Allow notifications" for Test Lab in System Settings → Notifications.' : off && n.win ? ' Turn on notifications for Test Lab in Settings → System → Notifications.' : ''}</p></section>`;
}
async function loadNotify() { sheet.notify = { ...(await window.lab.notifyPrefs()), test: sheet.notify?.test ?? null, failed: sheet.notify?.failed ?? null }; if (sheet.mode === 'settings') renderSheet(); }

// The sessions to choose from: attach to one that exists, or have Test Lab start its own
function sessionsHtml(h) {
  const row = (x) => `<div class="frow2"><b>${esc(x.name)}</b> <span class="dim">${esc(x.job)} · ${x.up ? (x.watching ? 'running, watches Jira' : 'running') : 'stopped'} · ${esc(x.cwd)}</span> ${x.current ? '<span class="g pass" style="width:auto">in use</span>' : `<button type="button" class="btn" data-chat="attach-session" data-job="${esc(x.job)}" ${chat.acting ? 'disabled' : ''}>${chat.acting === 'attach-session' && chat.actingOn === x.job ? 'attaching…' : 'attach'}</button>`}</div>`;
  return `<div id="coord-sessions">${chat.sessions.length ? chat.sessions.map(row).join('') : '<div class="dim">No Claude Code background session works in your projects\' folders.</div>'}
    ${h.attached ? `<div class="frow2"><button type="button" class="btn" data-chat="own-session" ${chat.acting ? 'disabled' : ''}>${chat.acting === 'own-session' ? 'starting…' : 'let Test Lab start its own session'}</button></div>` : ''}</div>`;
}
// Settings → Coordinator: the QA Loop session and whether Test Lab keeps one running
function coordinatorHtml() {
  const h = typeof chat !== 'undefined' ? chat.health : null; if (!h) return '';
  const co = h.coordinator; const w = typeof coordWord === 'function' ? coordWord(h) : null;
  const tog = (act, on, label, tip) => `<button type="button" class="toggle ${on ? 'on' : ''}" data-chat="${act}" data-on="${on ? '0' : '1'}" aria-pressed="${on ? 'true' : 'false'}" aria-label="${esc(label)}" title="${esc(tip)}"><span class="sw"></span>${on ? 'on' : 'off'}</button>`;
  return `<section class="sgroup" data-group="coordinator"><h3>Coordinator</h3>
    <div class="kvrow"><span class="dim">Session</span><span>${co ? `${esc(co.name ?? 'QA Loop')} · Claude Code session ${esc(co.job ?? '')} · ${h.own?.oldStop ? 'waiting for an earlier stop to end' : esc(w?.[1].replace(/^\S+ coordinator /, '') ?? '')} <button type="button" class="link-btn" data-chat="open-console">open its panel</button>` : (chat.acting && chat.acting !== 'attach-session') || h.own?.label === 'starting' ? '<span role="status">Starting…</span>' : 'None yet <button type="button" class="btn" data-chat="start">start the coordinator</button>'}
      ${co ? `<div class="faint" id="coord-kind">${h.attached ? 'Attached: started outside Test Lab. It keeps its own instructions; Test Lab never restarts it or changes them.' : 'Started by Test Lab, with Test Lab\'s instructions.'}</div>` : ''}
      <button type="button" class="link-btn" data-chat="sessions" aria-expanded="${!!chat.sessions}">${chat.sessions ? 'close the list' : 'use another session…'}</button>${chat.sessions ? sessionsHtml(h) : ''}</span></div>
    <div class="kvrow"><span class="dim">Keep running</span>${tog('keep', h.keepRunning !== false, 'Keep a coordinator running', 'Test Lab starts the coordinator when it opens and keeps it running')}</div>
    ${h.handbook ? `<div class="s-warn" id="coord-handbook-set">${esc(h.handbook)}</div>` : ''}
    ${chat.togNote ? `<div class="${/^Not /.test(chat.togNote) ? 's-warn' : 'dim'}" id="coord-note" role="status">${esc(chat.togNote)}</div>` : h.own?.goesOn ? `<div class="s-warn" id="coord-goes-on-set" role="status">${esc(h.own.goesOn)}</div>` : ''}
    ${h.problem && !(chat.togNote ?? '').includes(h.problem.why) ? `<div class="s-warn" id="coord-problem" role="status">The coordinator could not start. ${esc(h.problem.why)} ${esc(h.problem.next ?? '')}</div>` : ''}${canAllow(h) ? '<button type="button" class="btn" data-chat="allow-ask">let it use the folder…</button>' : ''}
    ${besideText() && !chat.acting && !(chat.togNote ?? '').startsWith('Not ') ? `<div class="dim" id="coord-beside" role="status">${esc(besideText())}</div>` : ''}
    <p class="dim">Its panel shows that session's own terminal. Start, stop and restart are at the top of it.</p></section>`;
}
// The coordinator's section alone, when its state changed while Settings is open: what is typed elsewhere stays untouched
function drawCoordinator() {
  if (typeof sheet === 'undefined' || sheet.mode !== 'settings' || redrawLater('coordinator-set', drawCoordinator)) return; const el = document.querySelector('#sheet [data-group=coordinator]'); const html = coordinatorHtml(); if (!el || !html) return;
  const t = document.createElement('template'); t.innerHTML = html; const now = t.content.firstElementChild; if (now.isEqualNode(el)) return;
  const at = el.contains(document.activeElement) ? document.activeElement.dataset.chat : null; const stood = standing('sheet'); el.replaceWith(now); partMoved('sheet', stood); if (at) (now.querySelector(`[data-chat="${at}"]`) ?? now.querySelector('button'))?.focus({ preventScroll: true });
}
// The coordinator's panel; without a session there is none to show, so its place in Settings, with why and the start button
async function openCoordinator() {
  if (await openChat()) return; await openSettings(); drawCoordinator();
  const el = document.querySelector('#sheet [data-group=coordinator]'); if (!el) return; el.scrollIntoView({ block: 'start' }); el.querySelector('[data-chat=start], [data-chat=allow-ask], button')?.focus({ preventScroll: true });
}
// The Settings page (the prototype's): Jira, Project, Permissions, Coordinator, App. The QA loop workspace's own files
// (accounts, tokens, the pipeline's Jira) stay under an "advanced" fold when that workspace is set up the old way.
const kv = (label, body) => `<div class="kvrow"><span class="dim">${label}</span><div class="kv">${body}</div></div>`;
function jiraHtml() {
  const p = sheetProject(); if (!p) return '';
  const j = sheet.jira; const e = sheet.qedit?.[p.id] ?? { jql: '', filters: [], tests: {} };
  const test = (k) => { const t = e.tests?.[k]; return !t ? '' : `<span data-tested="${esc(p.id)}:${k}">${t.busy ? '<span class="dim">asking Jira…</span>' : t.ok ? `<span class="g pass" style="width:auto">${esc(t.count)}${t.capped ? '+' : ''} ticket${t.count === 1 ? ' matches' : 's match'}</span> <span class="dim">${t.sample.map((i) => esc(i.key)).join(', ')}</span>` : `<span class="g fail" style="width:auto">${esc(t.error)}</span>`}</span>`; };
  return `<section class="sgroup" data-group="jira"><h3>Jira</h3>
    ${kv('Site', `<span>${esc(p.jira.site)} · ${esc(p.jira.email)}${j?.me ? ` <span class="g pass" style="width:auto">· signed in as ${esc(j.me.name)}</span>` : ''}</span>
      <span class="frow2"><input type="password" data-sheet-jira-token aria-label="Jira API token" placeholder="${p.jiraTokenSet ? 'new API token' : 'paste the API token'}" autocomplete="off" style="width:200px"><button class="btn" data-sheet="jira-connect" data-pid="${esc(p.id)}" ${j?.busy ? 'disabled' : ''}>${j?.busy ? 'connecting…' : 'sign in again'}</button>${j?.error ? `<span class="g fail" style="width:auto">${esc(j.error)}</span>` : ''}</span>${jiraTokenLine(p, j)}`)}
    ${githubHtml(p)}
    <div class="s-q">${kv('Pickup query', `<textarea class="qjql" data-q="${esc(p.id)}:jql" rows="3" spellcheck="false" aria-label="Pickup query" placeholder="${esc(p.builtJql ?? 'empty: built from the setup')}">${esc(e.jql)}</textarea>
      ${e.jql.trim() && !/\bproject\s*(=|in\b)/i.test(e.jql) ? '<div class="g warn" style="width:auto">This query does not name a project. Every ticket it matches can be tested, commented on and moved.</div>' : ''}
      <div class="faint">Empty: the one built from the setup.</div>
      <span class="frow2"><button class="btn" data-sheet="q-test" data-pid="${esc(p.id)}" data-k="jql">test the query</button><button class="btn ${e.jql.trim() !== (p.workflow.jql ?? '').trim() ? 'primary' : ''}" data-sheet="q-save" data-pid="${esc(p.id)}" title="Saving checks Jira at once and changes which tickets are queued, so it waits for this button">save the query</button>${e.error ? `<span class="g fail" style="width:auto">${esc(e.error)}</span>` : sheet.qnote ? `<span class="dim" role="status" id="q-saved">${esc(sheet.qnote)}</span>` : ''}${test('jql')}</span>`)}
    ${kv('Saved filters', `${e.filters.map((f, i) => `<span class="frow2"><input type="text" data-q="${esc(p.id)}:f${i}:name" value="${esc(f.name)}" placeholder="name" aria-label="Filter name" style="width:160px"><input type="text" data-q="${esc(p.id)}:f${i}:jql" value="${esc(f.jql)}" placeholder="JQL" aria-label="Filter query" spellcheck="false" style="flex:1"><button class="btn" data-sheet="q-test" data-pid="${esc(p.id)}" data-k="${i}">test</button><button class="btn" data-sheet="q-del" data-pid="${esc(p.id)}" data-i="${i}">remove</button>${test(i)}</span>${f.touched && filterProblem(f) ? `<div class="g warn s-why" style="width:auto">Not saved yet: ${esc(filterProblem(f))}</div>` : ''}`).join('')}
      <div class="faint">Shown as chips beside "queue" and "sprint" above the ticket list. A filter is saved once it has a name and a query.</div>
      <span class="frow2"><button class="btn" data-sheet="q-add" data-pid="${esc(p.id)}">+ filter</button>${said('filters')}</span>`)}</div></section>`;
}
// The GitHub token beside Jira's: only whether one is saved is known here, what is typed goes straight to the main process
function githubHtml(p) {
  const g = sheet.github; const why = p.githubLocked ? "The saved GitHub token cannot be read now: this computer's keychain is locked, or refused Test Lab. Unlock it, or paste a token and save it." : !p.githubSet && permSends(p).pr ? 'No GitHub token is saved, so no comment can go on a pull request.' : '';
  return `<div class="kvrow" id="sheet-github"><span class="dim">GitHub token</span><div class="kv"><span class="frow2"><input type="password" data-sheet-github-token aria-label="GitHub token" placeholder="${p.githubSet ? 'saved · paste a new one to replace it' : 'paste the token'}" autocomplete="off" style="width:240px"><button class="btn" data-sheet="github-save" ${g?.busy ? 'disabled' : ''}>save the token</button>${p.githubSet ? `<button class="btn" data-sheet="github-remove" ${g?.busy ? 'disabled' : ''}>remove</button>` : ''}${g?.text ? `<span class="${g.ok ? 'dim' : 'g fail'}" style="width:auto" role="status" id="github-said">${esc(g.text)}</span>` : ''}</span>${why ? `<div class="warnline" id="github-token-why">${esc(why)}</div>` : ''}<div class="faint">For comments on pull requests. ${GITHUB_HINT}</div></div></div>`;
}
async function saveGithub(remove = false) {
  if (sheet.github?.busy) return; const token = $('#sheet [data-sheet-github-token]')?.value ?? ''; sheet.github = { busy: true }; renderSheet();
  const r = await window.lab.studio.githubToken(remove ? { remove: true } : { token }).catch((err) => ({ ok: false, error: err.message })); const box = $('#sheet [data-sheet-github-token]'); if (r.ok && !remove && box) box.value = '';
  sheet.github = { ok: r.ok, text: r.ok ? (remove ? 'removed' : 'saved') : r.error }; await loadAppInfo(); renderSheet(); if (typeof loadStudio === 'function') { await loadStudio(); if (!studio.builder) renderStudio(); }
}
function projectHtml() {
  const p = sheetProject(); if (!p) return '';
  const first = (p.environments ?? []).find((e) => e?.name)?.name || 'test env';
  const v = sheet.envEdit ?? p.testEnv ?? '';
  return `<section class="sgroup" data-group="project"><h3>Project</h3>
    ${kv('Project folder', `<code>${esc(p.repo ?? '')}</code>${p.repoUnsure || p.repoGone ? `<div class="s-warn" id="sheet-folder" role="status">${p.repoUnsure ? 'This folder was saved without its full path, so which one it means is not known, and no test starts.' : 'This folder is not there any more, and no test starts. Put it back, or choose the right one.'} Nothing else of the project is saved until then; what you typed stays here. <button type="button" class="link-btn" data-sheet="other-folder">Choose it again</button></div>` : ''}${said('repo')}`)}
    ${kv('<label for="sheet-env">Test environment name</label>', `<span class="frow2"><input id="sheet-env" type="text" data-sheet-env="${esc(p.id)}" value="${esc(v)}" placeholder="${esc(first)}" spellcheck="false" style="width:220px">${sheet.envNote ? `<span class="${sheet.envFail ? 'g fail' : 'dim'}" style="width:auto">${esc(sheet.envNote)}</span>` : ''}</span>
      <div class="faint">Where merged work is confirmed.${hasLoop() ? ` Names the Loop's lanes ("Rework on ${esc(v.trim() || first)}");` : ''} Empty: the first environment's name.</div>`)}
    ${kv('Check Jira every', `<span class="frow2">${sheetSel('wf.pollMinutes', withStored(POLL_EVERY, p.workflow.pollMinutes, (n) => `${n} minutes`), held(p, 'wf.pollMinutes'))}${said('wf.pollMinutes')}</span>`)}
    <h4>Every run</h4>${projectRunHtml(p)}${notesHtml(p)}
    <h4>How results are reported</h4>${projectRulesHtml(p)}
    ${accessHtml(p)}${plainSecretsHtml(p)}${customHtml(p)}${removeHtml(p)}</section>`;
}
// what every run of the project is told besides the ticket (the project's own notes; asked for in the long setup too)
const notesHtml = (p) => `<div class="kvrow" id="sheet-notes-row"><label class="dim" for="sheet-notes">Tell every run</label><div class="kv"><textarea id="sheet-notes" data-part="notes" rows="3" placeholder="e.g. Feature flags are switched in the admin panel; staging resets every night">${esc(held(p, 'notes'))}</textarea><span class="frow2"><span class="faint">Anything the agent should know. Each run gets it with its ticket.</span>${said('notes')}</span></div></div>`;
// Settings → Permissions: what this project lets Test Lab do without asking, one switch each, saved at once
function permissionsHtml() {
  const p = sheetProject(); if (!p) return '';
  const on = p.workflow.permissions ?? {};
  return `<section class="sgroup" data-group="permissions"><h3>Permissions</h3>
    <p class="dim">Test Lab may do these on its own, in ${esc(p.name)}. Off: it waits in the approval box.</p>
    ${p.permissionsUnread ? `<div class="g warn s-why" style="width:auto" role="status" data-perm-unread>What you allowed cannot be read now: this computer's keychain is locked, or refused Test Lab. Until it answers, everything counts as off. Nothing you allowed is lost.</div>` : ''}
    ${permRows(on, permSends(p), 'sheet-perm', p.practices, 'data-sheet-tickets')}
    ${permSends(p).pr && !p.githubSet ? '<div class="warnline" id="perm-github">No GitHub token is saved, so no comment can go on a pull request. <button type="button" class="link-btn" data-sheet="goto" data-to="#sheet-github">Add it here</button></div>' : ''}
    <p class="faint">A switch turned on counts for what is drafted from then on; what waits now keeps waiting. A draft or bug the checks flag always waits for you, and never-touch statuses stay untouched. The comment and move switches also hold for what the coordinator asks for, except a move to a Done status, which always waits for you.</p>
    ${routineRow(on, 'sheet-perm')}${sheet.permNote ? `<div class="g fail" style="width:auto" role="alert">${esc(sheet.permNote)}</div>` : ''}</section>`;
}
const leavesJira = (on, p) => {
  const x = permSends(p); const { alone, after } = permPlan({ ...on, pr: false }, { ...p, practices: { ...p.practices, github: { prComments: false } } }); const parts = [...(x.comment ? ['comment'] : []), ...(x.comment || x.defects ? ['files'] : []), ...(x.defects ? ['bugs'] : []), ...(x.move ? ['status'] : [])];
  if (!parts.length) return 'reads of tickets; nothing is written'; const own = [...(alone.length ? [`without asking what you allowed: ${andList(alone)}`] : []), ...(after.length ? [`${andList(after)} by itself once you approved the comment`] : [])];
  return own.length ? `reads of tickets; what you approve in a draft, and ${own.join('; ')}` : `reads of tickets; only what you approve in a draft is written (${parts.join(', ')})`;
};
// where the code is kept: Test Lab reads how a ticket's pull request stands (github.js), may comment on it, and sends what the
// team's Publishing rules let a run ask for (nothing, as long as those rules wait to be confirmed)
function leavesCode(on, sends, p) {
  const rules = p?.customOpen ? null : p?.custom?.publish; const push = rules?.push ?? []; const pr = rules?.pr ?? []; const note = sends?.pr;
  const hosts = [...new Set(['GitHub', ...[...push, ...pr].map((r) => { const at = String(r.repo).split('/'); return at.length < 3 || at[0].toLowerCase() === 'github.com' ? 'GitHub' : at[0]; })])];
  const own = [...push.map((r) => `branches ${r.branch} of ${r.repo}`), ...(pr.length ? [`pull requests in ${andList([...new Set(pr.map((r) => r.repo))])}`] : [])];
  const says = ['reads of the pull request a ticket has', ...(note ? [`the run's note on it, ${on?.pr ? 'without asking' : 'after you approve it'}`] : []), ...(own.length ? [`without asking, when a run asks for it: ${andList(own)}`] : [])];
  return `<li><b>To ${esc(andList(hosts))}:</b> ${esc(says.join('; '))}.</li>`;
}
// (ANTHROPIC_BASE_URL is set on this computer)
const claudeAtHtml = () => { const at = studio.data?.engine?.claudeAt; return at ? ` <span class="claude-at">On this computer ANTHROPIC_BASE_URL is set: Claude's requests and its key go to <code>${esc(at)}</code>.</span>` : ''; };
const leavesHtml = (on, sends, p) => `<ul class="leaves"><li><b>To Claude:</b> ticket text, the files and pages the agent reads while testing, and its own notes.${claudeAtHtml()}</li><li><b>To Jira:</b> ${esc(p ? leavesJira(on, p) : 'nothing yet')}.</li>${leavesCode(on, sends, p)}<li><b>Stays here:</b> accounts and tokens (in the keychain), run folders, files you do not attach.</li></ul>`;
function privacyHtml() {
  const p = sheetProject();
  return kv('Privacy', `<span><button type="button" class="link-btn" data-sheet="leaves" aria-expanded="${sheet.leaves ? 'true' : 'false'}">What leaves this computer</button>${p ? ` · <button type="button" class="link-btn" data-sheet="run-setup" data-pid="${esc(p.id)}">run setup again</button>` : ''}</span>${sheet.leaves ? leavesHtml(p?.workflow.permissions, p ? permSends(p) : null, p) : ''}`);
}
function titlesHtml() {
  const j = sheet.data.jira;
  const line = j.state === 'ok' ? `Jira answered ${esc(ago(j.lastOk))}.`
    : j.state === 'unreachable' ? `${esc(j.lastError)}. Test Lab carries on with the titles it finds on disk.`
      : j.state === 'not set up' ? 'No Atlassian email and token yet, so titles come from files on disk only.' : 'Not asked yet.';
  return `<section class="sgroup"><h3>Ticket titles</h3>
    <p class="dim">When Jira answers, Test Lab reads each ticket's title, status and parent from ${esc(j.site ?? 'your Jira site')} with your token (read-only) and remembers them. When it does not answer, nothing changes.</p>
    <div class="frow2"><span>${esc(j.cached)} titles remembered. ${line}</span><button class="btn" data-sheet="fetch-titles">fetch now</button></div></section>`;
}

// A message a newcomer can send to ask for what only someone else can give them.
function requestText() {
  const missing = (id) => (sheet.data.groups.find((g) => g.id === id)?.fields ?? []).filter((f) => !f.set && !f.optional).map((f) => f.label);
  const acc = missing('accounts');
  const svc = missing('services');
  const lines = ['Hi! I am setting up the QA pipeline on my machine and still need a few things:'];
  if (acc.length) lines.push('', `${state.model?.testEnv ?? 'Test env'} test account:`, ...acc.map((l) => `- ${l}`));
  if (svc.length) lines.push('', 'Service tokens and addresses:', ...svc.map((l) => `- ${l}`));
  if (!acc.length && !svc.length) lines.push('', '(nothing: everything is filled in)');
  lines.push('', 'Please send secrets through the password manager, not in chat. Thanks!');
  return lines.join('\n');
}

function onboardingBody() {
  const id = ONBOARD_STEPS[sheet.step];
  const group = (gid) => sheet.data.groups.find((g) => g.id === gid);
  if (id === 'welcome') {
    return `<section class="sgroup"><h3>Welcome to Test Lab</h3>
      <p>Test Lab shows what the QA loop is doing: what is in progress, what is queued and what is done, with the scenarios, evidence and bugs behind each ticket.</p>
      <p class="dim">The next four steps collect what the loop needs on this machine: which checkout it works in, your Atlassian sign-in, the test environment's accounts, and a few service tokens. Each step says where to get the values. Skip anything you do not have yet; you can come back through Settings.</p>
      <p class="dim">Everything is saved in the files the workflow already reads, readable only by you. Nothing is sent anywhere except to Jira when you press “test sign-in”.</p>
      <h3 style="margin-top:18px">Where this machine stands</h3>${checksHtml()}</section>`;
  }
  if (id === 'finish') {
    const ws = (group('machine').fields.find((f) => f.workspace)?.value ?? '');
    return `<section class="sgroup"><h3>Where this machine stands</h3>${checksHtml()}
      <h3 style="margin-top:18px">Still missing something?</h3>
      <p class="dim">This is a ready message for the QA lead, listing only what is not filled in yet.</p>
      <pre class="req">${esc(requestText())}</pre>
      <div class="frow2"><button class="btn" data-sheet="copy-request">copy the message</button>${sheet.note ? `<span class="dim">${esc(sheet.note)}</span>` : ''}</div>
      <h3 style="margin-top:18px">Then</h3>
      <ol class="dim"><li>Install the QA plugins: in the ${esc(sheet.data.pipelineName ?? 'QA pipeline')} repository run <code>node scripts/onboard.mjs</code>. It finds the settings saved here and checks the rest.</li>
      <li>In the checkout, run <code>npm ci</code> once.</li>
      <li>Open Claude Code in <code>${esc(ws || 'your test-automation checkout')}</code> and say “start the QA pipeline”.</li></ol></section>`;
  }
  return groupHtml(group(id), { withAsk: true });
}

// the row of links on top: where each part of the page is
const SHEET_LINKS = [['[data-group=permissions]', 'Permissions'], ['[data-group=jira]', 'Jira'], ['[data-group=project]', 'Project'], ['#sheet-notes-row', 'Tell every run'], ['#sheet-access', 'Environments and accounts'], ['#sheet-custom', 'Advanced: plugins and checks'], ['[data-group=notifications]', 'Notifications'], ['[data-group=coordinator]', 'Coordinator'], ['[data-group=app]', 'App']];
function renderSheet() {
  if (redrawLater('sheet', renderSheet)) return;
  if (sheet.drawing) { setTimeout(renderSheet, 0); return; } // see renderStudio
  const el = $('#sheet'); const mark = focusMark(el); const where = () => $('.s-card', el)?.dataset.where; const was = where(); const stood = was ? standing('sheet') : null; // (steady.js: a press right after something came in)
  $('#gear')?.setAttribute('aria-expanded', String(!!sheet.mode && sheet.mode === 'settings'));
  $('#studio').inert = !!(sheet.mode && sheet.data); // what the page covers takes neither Tab nor Enter: a setup left open under it cannot be saved unseen, over what is changed here
  if (!sheet.mode || !sheet.data) { el.hidden = true; el.innerHTML = ''; el.classList.remove('page'); partMoved('sheet', null); return; }
  el.hidden = false;
  const keep = $('.s-body', el)?.scrollTop ?? 0; const unfolded = !!$('.sgroup-adv', el)?.open; // (it holds the answer to its own save)
  const targetPick = sheet.data.targets.length > 1
    ? `<label class="dim">test accounts and tokens go into <span class="sel"><select data-sheet-target>${sheet.data.targets.map((t) => `<option value="${esc(t)}" ${t === sheet.target ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>${icon('chevron')}</span></label>` : '';
  let head; let body; let foot;
  if (sheet.mode === 'settings') {
    head = '<h2>Settings</h2>';
    body = permissionsHtml() + jiraHtml() + projectHtml() + notificationsHtml() + coordinatorHtml() + appHtml()
      + (sheet.data.legacy ? `<details class="sgroup-adv" ${unfolded ? 'open' : ''}><summary class="dim">advanced: the QA loop workspace's own files</summary>${sheet.data.groups.map((g) => groupHtml(g, { withAsk: true })).join('')}${titlesHtml()}
        <div class="frow2">${targetPick}<span class="grow"></span><span class="note">${esc(sheet.note ?? '')}</span><button class="btn primary" data-sheet="save" ${sheet.busy ? 'disabled' : ''}>save</button></div></details>` : '');
    foot = '';
  } else {
    const last = sheet.step === ONBOARD_STEPS.length - 1;
    head = `<b>GETTING STARTED</b><span class="dots">${ONBOARD_STEPS.map((s, i) => `<span class="${i === sheet.step ? 'on' : i < sheet.step ? 'done' : ''}">${i + 1} ${esc(s)}</span>`).join('')}</span>`;
    body = onboardingBody();
    foot = `${['accounts', 'services'].includes(ONBOARD_STEPS[sheet.step]) ? targetPick : ''}<span class="grow"></span><span class="note">${esc(last ? '' : sheet.note ?? '')}</span>
      ${sheet.step ? '<button class="btn" data-sheet="back">← back</button>' : ''}
      ${last ? '<button class="btn primary" data-sheet="close">done</button>' : `<button class="btn primary" data-sheet="next" ${sheet.busy ? 'disabled' : ''}>${sheet.step === 0 ? 'start' : 'save and continue'} →</button>`}`;
  }
  const links = sheet.mode === 'settings' && sheetProject() ? `<nav class="s-links" aria-label="Parts of Settings">${SHEET_LINKS.map(([to, name]) => `<button type="button" class="link-btn" data-sheet="goto" data-to="${to}">${name}</button>`).join('')}</nav>` : '';
  el.classList.toggle('page', sheet.mode === 'settings');
  // a redraw (Jira answering, a save) keeps what is being typed: unsaved field text, the focus and the caret
  const keyOf = (x) => x?.matches?.('input, textarea, select, button[id]') ? (x.id ? `#${x.id}` : [...x.attributes].filter((a) => a.name.startsWith('data-')).map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join('')) : null;
  const kept = sheet.jira?.me ? [] : [...el.querySelectorAll('[data-sheet-jira-token]')].map((x) => [keyOf(x), x.value]);
  kept.push(...[...el.querySelectorAll('[data-access$=":password"], [data-sheet-claude-key], [data-sheet-github-token], [data-plain-secret]')].map((x) => [keyOf(x), x.value]));
  sheet.drawing = true; // a box taken away by the redraw loses the focus too, but nobody left it
  try {
  el.innerHTML = `<div class="s-card" data-where="${sheet.mode === 'settings' ? 'settings' : `start:${ONBOARD_STEPS[sheet.step]}`}"><div class="s-head">${head}<button class="x" data-sheet="close" aria-label="Close Settings">esc ✕</button></div>${links}<div class="s-body">${body}</div>${foot ? `<div class="s-foot">${foot}</div>` : ''}</div>`;
  for (const [k, v] of kept) { const x = k && el.querySelector(k); if (x) x.value = v; }
  } finally { sheet.drawing = false; }
  refocus(el, mark);
  $('.s-body', el).scrollTop = keep; partMoved('sheet', stood, where() === was);
}

// Only what was typed in the fields on screen is sent; empty means "leave as it is".
async function saveSheet(groupIds) {
  const ids = new Set(sheet.data.groups.filter((g) => !groupIds || groupIds.includes(g.id)).flatMap((g) => g.fields.map((f) => f.id)));
  const current = new Map(sheet.data.groups.flatMap((g) => g.fields.map((f) => [f.id, f])));
  const values = Object.fromEntries(Object.entries(sheet.values).filter(([id, v]) => ids.has(id) && v.trim() && v.trim() !== current.get(id)?.value));
  if (!Object.keys(values).length) { sheet.note = 'Nothing to save.'; return true; }
  sheet.busy = true; renderSheet();
  const r = await window.lab.saveSettings({ values, target: sheet.target });
  sheet.busy = false;
  if (!r.ok) { sheet.note = r.error; renderSheet(); return false; }
  for (const id of Object.keys(values)) delete sheet.values[id];
  sheet.note = `Saved ${Object.keys(values).length} value${Object.keys(values).length > 1 ? 's' : ''} in ${r.written.length} file${r.written.length > 1 ? 's' : ''}.`;
  await reloadSheet();
  return true;
}

document.addEventListener('input', (e) => {
  if (e.target.matches?.('[data-sheet-env]')) sheet.envEdit = e.target.value;
  const id = e.target.dataset?.field;
  if (id) sheet.values[id] = e.target.value;
});
document.addEventListener('change', async (e) => {
  if (e.target.matches?.('[data-sheet-target]')) { sheet.target = e.target.value; await reloadSheet(); }
  if (e.target.matches?.('[data-sheet-env]')) return saving(saveEnvName(e.target));
});
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('#sheet [data-sheet-perm]'); if (!b) return;
  const p = sheetProject(); if (!p || sheet.permBusy) return;
  const action = b.dataset.sheetPerm; sheet.permBusy = true;
  const r = await window.lab.studio.savePermission({ pid: p.id, action, on: b.getAttribute('aria-pressed') !== 'true' });
  sheet.permBusy = false; sheet.permNote = r.ok ? null : r.error;
  if (r.ok) sheet.projects = (await window.lab.studio.state()).projects ?? [];
  renderSheet();
  if (typeof loadStudio === 'function') { await loadStudio(); renderStudio(); }
});
// "file them as tickets": the project's practice changes, from the next run on
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('#sheet [data-sheet-tickets]'); if (!b) return;
  const p = sheetProject(); if (!p || sheet.permBusy) return;
  sheet.permBusy = true; b.disabled = true;
  const r = await window.lab.studio.fileAsTickets(p.id);
  sheet.permBusy = false; sheet.permNote = r.ok ? null : r.error;
  if (r.ok) sheet.projects = (await window.lab.studio.state()).projects ?? [];
  renderSheet(); $('#perm-sheet-perm-defects')?.focus({ preventScroll: true });
  if (typeof loadStudio === 'function') { await loadStudio(); renderStudio(); }
});
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('[data-sheet]');
  if (!b) return;
  e.preventDefault();
  const act = b.dataset.sheet;
  if (act === 'close') leaveSheet();
  else if (act === 'goto') { const to = document.querySelector(`#sheet ${b.dataset.to}`); const at = to?.matches('h4, .kvrow') ? to : to?.querySelector('h3') ?? to; if (at) { if (!at.matches('.kvrow')) at.tabIndex = -1; at.scrollIntoView({ block: 'start' }); (at.matches('.kvrow') ? at.querySelector('textarea, input') : at).focus({ preventScroll: true }); } }
  else if (act === 'jira-connect') {
    const p = (sheet.projects ?? []).find((x) => x.id === b.dataset.pid); if (!p) return;
    const token = $('#sheet [data-sheet-jira-token]')?.value ?? '';
    sheet.jira = { busy: true }; renderSheet();
    const r = await window.lab.studio.jiraConnect({ site: p.jira.site, email: p.jira.email, token });
    sheet.jira = r.ok ? { me: r.me } : { error: r.error }; renderSheet();
    if (r.ok) await jiraSignedIn(p.id);
  }
  else if (act === 'github-save' || act === 'github-remove') await saveGithub(act === 'github-remove');
  else if (act === 'statuses-again') await loadStatuses(true);
  else if (act === 'project-remove') await removeProject((sheet.projects ?? []).find((x) => x.id === b.dataset.pid));
  else if (act === 'other-folder') await folderAgain();
  else if (act === 'run-setup') {
    const p = (sheet.projects ?? []).find((x) => x.id === b.dataset.pid); if (!p) return;
    await openSetup(p);
  }
  else if (act === 'leaves') { sheet.leaves = !sheet.leaves; renderSheet(); }
  else if (act === 'achilles-auto') { const on = !sheet.studio?.achilles?.auto; const r = await window.lab.studio.achillesAuto(on); sheet.autoFail = r?.ok ? null : `Not saved: ${r?.error ?? 'Test Lab gave no answer'}`; if (on && r?.ok) { sheet.checking = true; window.lab.studio.achillesCheck().catch(() => {}).finally(async () => { sheet.checking = false; await loadAppInfo(); renderSheet(); }); /* (a download can take a minute: the switch is drawn as it is kept meanwhile) */ } await loadAppInfo(); renderSheet(); }
  else if (act === 'onboarding') openOnboarding();
  else if (act === 'notify-test') { sheet.notify.busy = true; renderSheet(); const r = await window.lab.notifyTest(); sheet.notify.busy = false; sheet.notify.test = r; renderSheet(); }
  else if (act === 'notify-system') await window.lab.notifyOpenSystem();
  else if (act === 'save') { await saveSheet(); renderSheet(); }
  else if (act === 'back') { sheet.step -= 1; sheet.note = null; renderSheet(); }
  else if (act === 'next') {
    const id = ONBOARD_STEPS[sheet.step];
    if (id === 'welcome' || await saveSheet([id])) { sheet.step += 1; if (sheet.note === 'Nothing to save.') sheet.note = null; renderSheet(); }
  } else if (act === 'browse') {
    const dir = await window.lab.pickFolder();
    if (dir) { sheet.values[b.dataset.for] = dir; renderSheet(); }
  } else if (act === 'test-jira') {
    sheet.jiraTest = { ok: false, error: 'asking Jira…' }; renderSheet();
    sheet.jiraTest = await window.lab.testJira({ email: sheet.values['qa:JIRA_EMAIL']?.trim() || undefined, token: sheet.values['qa:JIRA_API_TOKEN']?.trim() || undefined });
    renderSheet();
  } else if (/^q-/.test(act)) {
    const pid = b.dataset.pid; const p = sheet.projects.find((x) => x.id === pid); sheet.qedit ??= {};
    const e = sheet.qedit[pid];
    sheet.qnote = null;
    if (act === 'q-edit') sheet.qedit[pid] = { jql: p.workflow.jql ?? '', filters: (p.filters ?? []).map(filterRow), known: (p.filters ?? []).map((f) => f.name), tests: {} };
    else if (act === 'q-cancel') delete sheet.qedit[pid];
    else if (act === 'q-add') return addFilterRow(pid);
    else if (act === 'q-del') { e.filters.splice(Number(b.dataset.i), 1); e.tests = {}; return saveFilters(pid); }
    else if (act === 'q-test') {
      const k = b.dataset.k; const jql = k === 'jql' ? (e.jql.trim() || p.builtJql) : e.filters[Number(k)]?.jql;
      const ask = e.tests[k] = { busy: true }; renderSheet();
      const r = await window.lab.studio.jqlTest({ site: p.jira.site, email: p.jira.email, jql }); if (e.tests[k] === ask) e.tests[k] = r; // (tested again since: that answer counts)
    } else if (act === 'q-save') {
      const mine = filtersTurn.then(async () => { const full = fullFilters(e); const x = await window.lab.studio.saveQueries({ pid, jql: e.jql.trim(), filters: full, known: e.known }); if (x.ok) filtersNow(e, full, x); return x; });
      filtersTurn = mine.catch(() => {}); const r = await saving(mine);
      e.error = r.ok ? null : r.error; if (r.ok) { sheet.projects = (await window.lab.studio.state()).projects ?? []; sheet.qnote = 'saved'; }
    }
    renderSheet();
  } else if (act === 'fetch-titles') {
    b.textContent = 'asking Jira…';
    await window.lab.refreshJira();
    await reloadSheet();
  } else if (act === 'copy-request') {
    try { await navigator.clipboard.writeText(requestText()); sheet.note = 'Copied.'; } catch { sheet.note = 'Could not copy; select the text instead.'; }
    renderSheet();
  }
});

// The project's folder, chosen again where Settings says that it is not there or not known. Settings stays open: what was
// typed and refused because of the folder is still in its boxes, and is saved now.
async function folderAgain() {
  const p = sheetProject(); const repo = p && await window.lab.pickFolder(); if (!repo || sheet.mode !== 'settings') return;
  const R = await window.lab.studio.repoDiscover(repo); const r = R?.ok && R.home ? { ok: false, error: homeSaid(R, repo) } : await saving(window.lab.studio.saveFolder({ pid: p.id, repo }));
  if (sheet.mode !== 'settings') return; if (!r?.ok) { sheet.said = { ...sheet.said, repo: { ok: false, text: `Not saved: ${r?.error ?? 'Test Lab gave no answer'}` } }; return renderSheet(); }
  await loadAppInfo(); await loadStudio(); if (!studio.builder) renderStudio(); if (sheet.mode !== 'settings') return; renderSheet();
  for (const k of Object.keys(sheet.held?.[p.id] ?? {})) { const el = document.querySelector(`#sheet [data-part="${CSS.escape(k)}"]`); if (el && k in (sheet.held?.[p.id] ?? {}) && (el.matches('select') || el.value.trim() || k === 'notes')) await saving(partChanged(el)); }
  if (sheet.envFail) await saving(saveEnvName($('#sheet-env')));
  const x = accessRows(sheetProject()); for (const kind of ['env', 'acc']) if (x[kind].some((row) => typedOf(row) !== typedOf(row.stored ?? {}) || document.querySelector(`#sheet [data-access="acc:${x[kind].indexOf(row)}:password"]`)?.value)) await saveAccess(kind);
  sheet.said = { ...sheet.said, repo: { ok: true, text: 'saved' } }; renderSheet();
}
async function saveEnvName(el) {
  const r = await window.lab.studio.saveTestEnv({ pid: el.dataset.sheetEnv, name: el.value });
  sheet.envEdit = r.ok ? null : el.value; sheet.envFail = !r.ok; sheet.envNote = r.ok ? 'saved' : `Not saved: ${r.error}`; // (what was typed stays)
  if (r.ok) sheet.projects = (await window.lab.studio.state()).projects ?? [];
  renderSheet();
}
// A saved filter: a new row with the cursor in it (also from the ticket list's "+ filter"), saved when it is complete
function addFilterRow(pid) {
  const e = sheet.qedit?.[pid]; if (!e) return;
  let i = e.filters.findIndex((f) => !f.name.trim() && !f.jql.trim()); if (i < 0) i = e.filters.push({ name: '', jql: '' }) - 1;
  sheet.said = null; renderSheet(); const box = document.querySelector(`#sheet [data-q="${CSS.escape(pid)}:f${i}:name"]`); box?.scrollIntoView({ block: 'center' }); box?.focus();
}
// what this page has seen of the filters now; one saved elsewhere meanwhile comes after the rest and joins the rows
function filtersNow(e, full, r) { const gone = r.gone ?? []; if (gone.length) e.filters = e.filters.filter((f) => !gone.includes(String(f.stored?.name ?? f.name).trim())); e.filters.push(...r.project.filters.slice(full.length - gone.length).map(filterRow)); e.known = r.project.filters.map((f) => f.name); }
let filtersTurn = Promise.resolve(); // (one after another, as the environments and accounts)
function saveFilters(pid) { const e = sheet.qedit[pid]; const mine = filtersTurn.then(() => saveFilterRows(pid, e)); filtersTurn = mine.catch(() => {}); return saving(mine); }
async function saveFilterRows(pid, e) {
  const p = sheet.projects.find((x) => x.id === pid); const full = fullFilters(e);
  const same = JSON.stringify(full.map((f) => [f.name, f.jql])) === JSON.stringify((p.filters ?? []).map((f) => [f.name, f.jql]));
  if (!same) {
    const r = await window.lab.studio.saveQueries({ pid, filters: full, known: e.known }); if (r.ok) filtersNow(e, full, r);
    if (r.ok) { sheet.projects = (await window.lab.studio.state()).projects ?? []; for (const f of e.filters) if (!filterProblem(f)) f.stored = { name: f.name.trim(), jql: f.jql.trim() }; }
    sheet.said = { filters: { ok: r.ok, text: r.ok ? (r.gone?.length ? `Saved, but without ${r.gone.map((n) => `"${n}"`).join(', ')}: removed elsewhere while this page was open` : 'saved') : `Not saved: ${r.error}` } };
    if (r.ok) { await loadStudio(); if (!studio.builder) renderStudio(); }
  }
  renderSheet();
}
document.addEventListener('change', (ev) => { const m = /^([^:]+):f\d+:/.exec(ev.target.dataset?.q ?? ''); if (m && sheet.qedit?.[m[1]]) saving(saveFilters(m[1])); });
document.addEventListener('focusout', (ev) => {
  if (sheet.drawing) return;
  const m = /^([^:]+):f(\d+):/.exec(ev.target.closest?.('#sheet .frow2')?.querySelector('[data-q]')?.dataset.q ?? ''); const f = m && sheet.qedit?.[m[1]]?.filters[Number(m[2])];
  if (!f || !filterProblem(f) || (!f.name.trim() && !f.jql.trim()) || ev.target.closest('.frow2')?.contains(ev.relatedTarget)) return;
  f.touched = true; if (sheet.said?.filters?.ok) sheet.said = null; setTimeout(() => { if (sheet.mode === 'settings') renderSheet(); }, 0);
});
document.addEventListener('input', (ev) => {
  const k = ev.target.dataset?.q; if (!k || !sheet.qedit) return;
  const [pid, a, b] = k.split(':'); const e = sheet.qedit[pid]; if (!e) return;
  if (a === 'jql') e.jql = ev.target.value; else e.filters[Number(a.slice(1))][b] = ev.target.value;
  // what Jira answered was about the query as it stood: the answer goes with it, and so does "saved" (the box is not drawn anew: the cursor is in it)
  if (a === 'jql' || b === 'jql') { const n = a === 'jql' ? 'jql' : a.slice(1); delete e.tests?.[n]; const q = document.querySelector(`#sheet [data-tested="${CSS.escape(pid)}:${n}"]`); q?.remove(); if (a === 'jql') { sheet.qnote = null; document.getElementById('q-saved')?.remove(); } }
});

document.addEventListener('change', async (e) => {
  const k = e.target.closest?.('[data-notify-kind]');
  if (!k) return;
  const kind = k.dataset.notifyKind; const on = k.checked; let r; try { r = await window.lab.notifySet(kind, on); } catch (err) { r = { ok: false, error: String(err?.message ?? err) }; }
  if (sheet.notify) sheet.notify.failed = r?.ok ? null : `Not saved: "${sheet.notify.kinds.find((x) => x.id === kind)?.label ?? kind}" is still ${on ? 'off' : 'on'}. ${r?.error ?? 'Test Lab gave no answer'}`;
  await loadNotify(); // (the boxes as they are kept, whatever was clicked)
  document.querySelector(`[data-notify-kind="${kind}"]`)?.focus({ preventScroll: true });
});
// a notification was clicked: open what it is about
// A notification's click brings what it is about to the front: whatever else is open (Settings, the console, the
// studio, the coordinator's question unless the click is about the coordinator) is closed first.
window.lab.onNotificationOpen(async (t) => {
  const keep = t?.screen === 'ticket' || t?.screen === 'studio' || t?.screen === 'session' ? 'studio' : t?.screen === 'settings' ? 'sheet' : 'chat';
  if (keep !== 'sheet' && sheet.mode && !await leaveSheet()) return;
  // the panel beside the page stays; one laid over the page makes room (not remembered as closed by the person)
  if (keep !== 'chat' && typeof chat !== 'undefined' && chat.open && !docks()) closeChat({ remember: false });
  if (keep !== 'studio' && typeof studio !== 'undefined' && studio.open) closeStudio();
  if (keep !== 'chat' && typeof chat !== 'undefined' && chat.allow && !chat.allow.busy) { chat.allow = null; renderAllow(); }
  if (t?.screen === 'ticket' && typeof openProjectTicket === 'function') openProjectTicket(t.pid, t.key);
  // a session that waits: its own terminal, where the answer is given
  else if (t?.screen === 'session' && typeof openSessionOf === 'function') openSessionOf(t.pid, t.key, t.runId ?? null);
  else if (t?.screen === 'settings') openSettings();
  else if (t?.screen === 'studio' && typeof openStudio === 'function') openStudio();
  else if ((t?.screen === 'console' || t?.screen === 'coordinator') && typeof openChat === 'function') { await refreshHealth(); openCoordinator(); }
});
