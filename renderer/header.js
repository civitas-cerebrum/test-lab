/* The header: the wordmark, the project switcher, Projects / Loop, one status line for the whole window, the auto pick-up
   switch (the only global switch), the coordinator pill, the shortcuts popover (?) and Settings (⚙, a toggle). */
'use strict';

document.getElementById('help').innerHTML = icon('help');
document.getElementById('gear').innerHTML = icon('gear');

const SHORTCUTS = [['/', 'find a ticket'], ['j k  ↓ ↑', 'next / previous ticket'], ['1–6', 'ticket tabs'], ['s', 'sessions'], ['Ctrl+]', 'leave a terminal'], ['← →  Home End', 'move in the tab row'], ['r', 'go to the run button; Enter presses it'], ['c', 'Coordinator'], [',', 'Settings'], ['Esc', 'close or clear'], ['?', 'these shortcuts']];
function toggleHelp(open = document.getElementById('help-pop').hidden) {
  const pop = document.getElementById('help-pop');
  if (open) pop.innerHTML = `<b>Shortcuts</b>${SHORTCUTS.map(([k, what]) => `<div class="kr"><span>${esc(what)}</span><span>${k.split('  ').map((x) => `<kbd>${esc(x)}</kbd>`).join(' ')}</span></div>`).join('')}`;
  pop.hidden = !open;
  document.getElementById('help').setAttribute('aria-expanded', String(open));
}
// first in line for the keyboard (registered before the views' own handlers): ? and Esc for the popover
document.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName ?? '') && !deadTerm(e.target);
  if (e.key === '?' && !typing && !e.metaKey && !e.ctrlKey) { e.preventDefault(); e.stopImmediatePropagation(); toggleHelp(); return; }
  if (e.key === 'Escape' && !document.getElementById('help-pop').hidden) { e.preventDefault(); e.stopImmediatePropagation(); toggleHelp(false); }
}, true);
document.addEventListener('click', (e) => { const pop = document.getElementById('help-pop'); if (!pop.hidden && !e.target.closest?.('#help-pop, #help')) toggleHelp(false); });

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// The status line: auto pick-up, what needs you, what is ready, running and paused, and when Jira was last asked (a click
// there asks now). "needs you" leads to the first ticket that needs you.
// The coordinator's problem (Claude Code wants an OK for the coordinator's folder, or it could not start): never only
// inside the closed console. Health is read at startup whether or not the console was ever opened.
function coordProblem() { const h = typeof chat !== 'undefined' ? chat.health : null; return h?.problem ?? null; }
// why Test Lab started none by itself although it may: a decision, not a failure
function besideText() { const names = typeof chat !== 'undefined' ? chat.health?.beside : null; return names?.length ? `Test Lab started none: ${names.length > 1 ? 'loop sessions are' : 'a loop session is'} here already (${names.join(', ')}), and two loops would claim and post twice. Attach it with "use another session…", or stop it.` : null; }
function coordStatusHtml() {
  const pr = coordProblem(); if (!pr) { const why = besideText(); return why ? `<button type="button" class="link-btn" data-act="coord-ok" title="${esc(why)}">No coordinator: another loop is here, see why</button>` : ''; }
  return `<button type="button" class="link-btn need" data-act="coord-ok" title="${esc(pr.why ?? '')}">${pr.kind === 'trust' ? 'Coordinator needs your OK — let it use the folder…' : 'Coordinator could not start — see why'}</button>`;
}
// The status line's coordinator link: Test Lab's own trust dialog for a trust ask it can answer, else the console with the reason
async function openCoordinatorAsk() {
  if (typeof canAllow === 'function' && canAllow(chat.health)) { chat.allow = { busy: false, error: null }; renderAllow(); return; }
  await openCoordinator();
}
// Who auto pick-up is, in one sentence: the coordinator session, or Test Lab's own runner
function autoLine(st) {
  const a = st?.auto; if (!a) return 'Test Lab tests every ticket that matches the project\'s filter, one at a time, each in a Claude Code session of its own.';
  if (a.note) return a.note;
  return st.on ? `${a.name} watches Jira and tests the tickets, in its own session.` : `${a.name} picks up no ticket. Switch auto pick-up on to have it watch Jira.`;
}
// what happens to results while auto pick-up is on: all of it by itself, nothing, or the part that is allowed
const POST_WORDS = { defects: 'files bugs', comment: 'posts comments', move: 'moves tickets', pr: 'comments on pull requests' };
function postsWord(p) {
  const all = fullFlow(p); const on = PERMS.map(([a]) => a).filter((a) => p.workflow.permissions?.[a] && permSends(p)[a] && all.includes(a));
  return !on.length ? 'drafts wait for you' : on.length === all.length ? 'posts by itself' : andList(on.map((a) => POST_WORDS[a]));
}
function renderStatus() {
  const el = document.getElementById('status'); if (!el || typeof studio === 'undefined') return;
  if (redrawLater('status', renderStatus)) return; // (drawn again under a press, the line has another "needs you" when the button comes up, and the click was lost)
  const st = studio.status; const p = typeof project === 'function' ? project() : null;
  const sw = document.getElementById('autorun');
  // one ask when the coordinator and the runs wait for the same folder
  const asks = typeof runsNeed === 'function' && p && st ? runsNeed() : []; const both = asks.length && coordWaitsToo();
  const co = both ? '' : coordStatusHtml();
  if (!p || !st) { const html = [co, studio.data && !studio.data.projects?.length ? '<span class="dim">No project yet</span>' : ''].filter(Boolean).join('<span class="sep" aria-hidden="true"> · </span>'); sw.hidden = true; fitStatus(el, html, html.replace(/>[^<]*<\/button>/, coordProblem() ? '>Coordinator needs your OK…</button>' : '>No coordinator: why…</button>')); renderSwitcher(); return; }
  sw.hidden = false; sw.setAttribute('aria-pressed', String(!!st.on)); sw.classList.toggle('on', !!st.on); sw.title = `Auto pick-up: ${autoLine(st)}${st.on && !st.auto ? ` Results: ${postsWord(p)}.` : ''}`;
  const n = (...s) => st.tickets.filter((t) => s.includes(t.state)).length;
  const need = st.tickets.filter(needsMe).length + projectAsks().filter((x) => x.count).length; const held = st.tickets.filter((t) => ['stopped by the check', 'look first'].includes(groupOf(t))).length; const failed = st.tickets.filter(leftOver).length; const maybe = st.tickets.filter((t) => groupOf(t) === 'may have arrived').length; const ready = st.tickets.filter((t) => groupOf(t) === 'awaiting-approval').length; const running = st.tickets.filter((t) => t.state === 'running' && !needsMe(t)).length; const posting = st.tickets.filter((t) => t.state === 'posting' && !needsMe(t)).length; const paused = n('paused'); const wants = st.tickets.reduce((k, t) => k + requestsWaiting(t).length, 0);
  // level 0: in full · 1: short words · 2: without the Jira check · 3: without "Auto pick-up on" (the switch
  // beside the line shows it) · 4: what needs you and the coordinator's problem, then "…" · 5: without the "…" ·
  // 6: the problem as one word (its tooltip says what it is) · 7: without it, when the pill beside the line says it
  const trouble = jiraTrouble(st);
  const line = (level) => {
    const short = level > 0;
    const parts = level >= 3 ? [] : [`<span class="dot ${st.on ? 'on' : ''}" aria-hidden="true">●</span> <b>Auto pick-up ${st.on ? 'on' : 'off'}</b>${!short && st.auto ? `<span class="dim" id="auto-by" title="${esc(autoLine(st))}">${esc(st.auto.pending ? `asking ${st.auto.name}…` : `(${st.auto.name})`)}</span>` : ''}${st.on && !st.auto && level < 2 ? `<span class="dim" id="auto-posts">&nbsp;· ${esc(postsWord(p))}</span>` : ''}`];
    if (co && !(!coordProblem() && level >= 4) && !(level >= 7 && !document.getElementById('health')?.hidden)) parts.push(short ? co.replace(/>[^<]*<\/button>$/, `>${level >= 6 ? 'Coordinator…' : !coordProblem() ? 'No coordinator: why…' : coordProblem().kind === 'trust' ? 'Coordinator needs your OK…' : 'Coordinator could not start…'}</button>`) : co);
    if (homeOnly(asks)) parts.push(`<button type="button" class="link-btn need" data-s="other-folder" title="Runs cannot work in your home folder, and no test starts there. Click to choose another project folder.">${level >= 6 ? 'Runs: folder…' : short ? 'Runs need another folder…' : 'Runs need another project folder…'}</button>`);
    else if (asks.length) parts.push(`<button type="button" class="link-btn need" data-s="allow-runs" title="${esc(`Claude Code has not been told that runs may work in ${asks.map((f) => f.dir).join(' and ')}. ${asks.some((f) => f.own) ? 'No test starts' : 'The tests that read it do not start'} until you give the OK.`)}">${level >= 6 ? 'Runs: OK…' : `${both && !short ? 'Runs and coordinator need your OK…' : short ? 'Runs need your OK…' : `Runs need your OK — let them use ${folderWords(asks)}…`}`}</button>`);
    // a Jira that cannot be read is said at every width: without it the line would look healthy
    if (trouble) parts.push(isBusy('poll') ? '<span class="faint">checking Jira…</span>' : `<button type="button" class="link-btn warn" data-s="${trouble.s}" title="${esc(jiraTroubleTitle(st, trouble))}">${esc(level >= 6 ? 'Jira !' : short ? trouble.short : trouble.words)}</button>`);
    // a post that failed is counted beside the questions; where the line is short, with them
    const all = level >= 4 ? need + failed + maybe : need;
    if (all) parts.push(`<a data-act="needs" class="need" title="The one that waits longest; again for the next">${all === 1 ? '1 needs you' : `${all} need you`}</a>`);
    if (failed && level < 4) parts.push(`<a data-act="needs" data-what="failed" class="need" title="Something of a post did not reach Jira: click to see what, and to try again">${failed} posting failed</a>`);
    if (maybe && level < 4) parts.push(`<a data-act="needs" data-what="maybe" class="need" title="No answer came when something was sent: click to look, and say whether it is there">${maybe} may have arrived</a>`);
    if (level >= 4) { if (level === 4 && (ready || wants || held || running || posting || paused)) parts.push('<span class="faint">…</span>'); return parts.join('<span class="sep" aria-hidden="true"> · </span>'); }
    if (ready) parts.push(`<button type="button" class="link-btn need" data-act="ready" title="The oldest draft to post; again for the next">${ready} ${short ? 'ready' : 'ready to post'}</button>`);
    if (wants) parts.push(`<button type="button" class="link-btn need" data-act="requests" title="What the coordinator asks for in Jira, the oldest first; again for the next">${wants} ${wants === 1 ? 'request' : 'requests'}</button>`);
    if (held) parts.push(`<span${short ? ' title="held by the team\'s check"' : ''}>${held} ${short ? 'held' : "held by the team's check"}</span>`);
    if (running) parts.push(`<span>${running} running</span>`);
    if (posting) parts.push(`<span>${posting} posting</span>`);
    if (paused) parts.push(`<span class="paused">${paused} paused</span>`);
    if (level < 2 && !trouble) parts.push(short ? (isBusy('poll') ? '<span class="faint">Jira…</span>' : '<button type="button" class="link-btn" data-s="poll" title="Jira: click to check now">Jira</button>') : isBusy('poll') ? '<span class="faint">checking Jira…</span>' : `<button type="button" class="link-btn" data-s="poll" title="${esc(`${st.lastPoll ? `Jira checked ${ago(st.lastPoll)}. ` : ''}Click to check Jira now`)}">${st.lastPoll ? `Jira ${esc(ago(st.lastPoll))}` : 'Jira not checked yet'}</button>`);
    return parts.join('<span class="sep" aria-hidden="true"> · </span>');
  };
  fitStatus(el, line(0), line(1), line(2), line(3), line(4), line(5), line(6), line(7));
  renderSwitcher();
}
// The status line fits the header, whose height never changes (a header that grew moved the page under the pointer):
// in full, else in shorter words, else without its last parts. What is left out is in the line's tooltip, and a line
// that still does not fit ends in "…".
function fitStatus(el, ...forms) {
  const set = (html) => { if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; } };
  // (scrollWidth is a whole number: a last word cut by half a pixel is seen only by its own edge)
  const over = () => el.scrollWidth > el.clientWidth + 1 || (el.lastElementChild?.getBoundingClientRect().right ?? 0) > el.getBoundingClientRect().right + 0.4;
  const words = (html) => { const d = document.createElement('div'); d.innerHTML = html; return d.textContent.replace(/\s+/g, ' ').trim(); };
  let at = 0; for (; at < forms.length; at += 1) { set(forms[at]); if (!over()) break; }
  const cut = at >= forms.length; el.classList.toggle('cut', cut);
  if (at >= 2) el.title = words(forms[0]); else el.removeAttribute('title');
}
// refit when the window's width changes (a ResizeObserver also sees it in a window that is never shown)
{ let w = 0; const refit = () => { if (innerWidth === w) return; w = innerWidth; if (typeof studio !== 'undefined') { const el = document.getElementById('status'); if (el) el.dataset.html = ''; renderStatus(); } };
  window.addEventListener('resize', refit); new ResizeObserver(refit).observe(document.documentElement); }
// the project's name once, and the select only as wide as that name
function sizeSwitcher(sel) {
  const t = sel.selectedOptions[0]?.textContent ?? ''; const c = (sizeSwitcher.c ??= document.createElement('canvas').getContext('2d'));
  c.font = getComputedStyle(sel).font; sel.style.width = `${Math.ceil(c.measureText(t).width) + 46}px`;
}
// a team's own QA pipeline was found (the header is drawn before the model is there)
const hasLoop = () => typeof state !== 'undefined' && !!state.model?.pipeline;
function renderSwitcher() {
  const el = document.getElementById('switcher'); const d = studio.data;
  const tab = studio.view === 'sessions' ? 'sessions' : studio.view === 'loop' || !studio.open ? 'loop' : 'studio';
  for (const b of document.querySelectorAll('#top .navtab')) { if (b.dataset.act === 'loop') b.hidden = !hasLoop(); b.classList.toggle('on', b.dataset.act === tab); if (b.dataset.act === 'sessions') { const n = (typeof ss !== 'undefined' ? ss.list : []).filter((x) => x.state === 'needs-you').length; b.dataset.n = n || ''; b.title = n ? `${n} session${n === 1 ? ' needs' : 's need'} you (s)` : 'Every session Test Lab started for a ticket (s)'; } }
  if (!d?.projects?.length || studio.builder) { el.innerHTML = ''; el.dataset.html = ''; return; } // cleared: the next draw puts it back
  const html = `<span class="sel"><select data-s-change="project" aria-label="Project">${d.projects.map((p) => `<option value="${esc(p.id)}" ${p.id === studio.pid ? 'selected' : ''}>${esc(p.name || p.jira.projectKey)}</option>`).join('')}<option disabled>──────</option><option value="__edit">Edit this project's setup…</option><option value="__new">+ New project…</option></select>${icon('chevron')}</span>`;
  if (el.dataset.html !== html) { const mark = focusMark(el); byKeys.redraw = true; try { el.innerHTML = html; } finally { byKeys.redraw = false; } el.dataset.html = html; const s = el.querySelector('select'); if (s) s.value = studio.pid ?? s.value; refocus(el, mark); }
  const sel = el.querySelector('select'); if (sel) { if (byKeys.choice?.el !== sel) sel.value = studio.pid ?? sel.value; sizeSwitcher(sel); }
}
// "needs you" in the status line: the first ticket that needs you, with its question in view and under the keyboard,
// from wherever the person is (Loop, Sessions, another tab of the ticket, the setup)
async function openNeeds(what = null) {
  const all = studio.status?.tickets ?? []; const st = studio.status; if (state.viewer) { state.viewer = null; showViewer(); }
  if (what === 'damage' || (!what && (st?.doubtful || st?.unreadable))) { panelGivesWay(); studio.open = true; studio.view = 'tickets'; studio.foreign = null; putAside(); renderStudio(); renderSwitcher(); const b = document.querySelector('#damage-ask'); b?.scrollIntoView({ block: 'nearest' }); b?.querySelector('button')?.focus({ preventScroll: true }); return; }
  // the one that has waited longest; pressed again on its page, the next one
  const list = ['failed', 'maybe', 'rules', 'achilles'].includes(what) ? [] : groupsOf(all).find((g) => g.states[0] === 'needs-you')?.tickets ?? []; const t = nextOf(list, hereOn());
  if (!t && !['failed', 'maybe'].includes(what) && st?.places) { await lookAtOurs(studio.pid); return; }
  if (!t && !['failed', 'maybe'].includes(what) && st?.notConfirmed) { await openSettings(); document.querySelector('#sheet-custom')?.scrollIntoView({ block: 'start' }); return; }
  if (what === 'site') { panelGivesWay(); studio.open = true; studio.view = 'tickets'; studio.foreign = null; putAside(); renderStudio(); renderSwitcher(); const b = document.querySelector('#studio [data-site-ask]'); b?.scrollIntoView({ block: 'nearest' }); b?.focus({ preventScroll: true }); return; } // (the question, not its button)
  if (what === 'achilles' || (!t && !['failed', 'maybe'].includes(what) && st?.noAchilles)) return openAchillesChoice();
  return openTicketAsk(t ?? nextOf(all.filter(what === 'maybe' ? maybeArrived : what === 'failed' ? leftOver : (x) => leftOver(x) || maybeArrived(x)), hereOn()));
}
// the ticket whose card is on the screen now
const hereOn = () => (studio.open && studio.view === 'tickets' && !studio.foreign && !studio.builder && studio.pane === 'overview' && !(typeof sheet !== 'undefined' && sheet.mode) ? studio.sel : null);
// "ready to post" and the coordinator's requests in the status line: the same, for those
async function openOldest(what) {
  const all = studio.status?.tickets ?? []; // (from the setup too, which it leaves like "needs you")
  const t = nextOf(what === 'requests' ? askingFirst(all) : readyList(), hereOn()); if (t) return openTicketCard(t.key, what === 'requests' ? '[data-request]' : '#pin');
}
// a ticket's page on its state card, with the keyboard on the card
async function openTicketCard(key, card = '#pin') {
  studio.next = null; readNote(); if (state.viewer) { state.viewer = null; showViewer(); }
  studio.pane = 'overview'; await openProjectTicket(studio.pid, key);
  document.querySelector('#studio .s-pane')?.scrollTo({ top: 0 }); const c = document.querySelector(`#studio ${card}`); c?.scrollIntoView({ block: 'nearest' }); if (!typing()) c?.focus({ preventScroll: true });
  document.querySelector('#studio .s-ticket.on')?.scrollIntoView({ block: 'nearest' });
}
async function openTicketAsk(t) {
  if (!t) return; studio.pane = 'overview'; studio.next = null; readNote();
  await openProjectTicket(studio.pid, t.key); const pin = document.querySelector('#studio #pin'); pin?.scrollIntoView({ block: 'nearest' }); pin?.focus({ preventScroll: true });
}
setInterval(() => { if (typeof studio !== 'undefined' && studio.status) { renderStatus(); refreshAges(); } }, 30_000);
