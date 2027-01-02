/* The Sessions view: every Claude Code session Test Lab started for a ticket, and the QA coordinator. Each ticket's
   run is a session of its own; opening one shows where it is and gives its own terminal, the same way the
   coordinator's console does. What is typed there goes to that session as you. A session that has stopped shows what
   it did last, and one button brings it back. */
'use strict';

// (sel: the chosen row, by its session's id, as the list is sorted again whenever a session changes; 'co': the coordinator's)
const ss = { list: [], unfolded: new Set(), open: null, sel: null, note: null, busy: new Set(), last: null, lastFor: null, loaded: false, timer: null, placed: false };
const SS_STATE = {
  working: ['●', 'run', 'working'],
  'needs-you': ['◐', 'warn', 'needs you'],
  open: ['◇', 'run', 'open to talk to'],
  finished: ['✓', 'pass', 'finished'],
  stopped: ['○', 'idle', 'stopped'],
  failed: ['✗', 'fail', "didn't finish"],
};
const ssOrder = { 'needs-you': 0, working: 1, open: 1, failed: 2, stopped: 3, finished: 3 };
// One row per ticket: its latest session. A ticket that was run again has earlier sessions too; they are folded under
// the latest one ("2 earlier sessions") until asked for, so the list does not show one ticket twice with no word on
// which row counts. An earlier session that is running again (reopened to talk) is never folded away.
const ssTicket = (s) => `${s.pid}:${s.key}`;
function ssRows() {
  const by = new Map();
  for (const s of [...ss.list].sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))) { if (!by.has(ssTicket(s))) by.set(ssTicket(s), []); by.get(ssTicket(s)).push(s); }
  const groups = [...by.values()].map((all) => { const cur = all.find((x) => x.latest) ?? all[0]; return { cur, older: all.filter((x) => x !== cur) }; });
  groups.sort((a, b) => (ssOrder[a.cur.state] ?? 9) - (ssOrder[b.cur.state] ?? 9) || String(b.cur.startedAt).localeCompare(String(a.cur.startedAt)));
  return groups.flatMap(({ cur, older }) => { const open = older.length > 0 && (ss.unfolded.has(ssTicket(cur)) || older.some((x) => x.live)); return [{ s: cur, earlier: older.length, open }, ...(open ? older.map((x) => ({ s: x, older: true })) : [])]; });
}
const ssSorted = () => ssRows().map((r) => r.s);
// Where the chosen session is in the list now: -1 the coordinator, null none. Until something is chosen it is the first row,
// which stays chosen from then on. A run that was continued goes on under its new run's id; a session folded away under a
// newer one, or gone, is not replaced by another: then nothing is chosen until the person chooses again.
function ssAt(rows = ssSorted()) {
  if (ss.sel === 'co') return -1; if (ss.sel == null) { if (!rows.length) return null; ss.sel = rows[0].id; }
  let i = rows.findIndex((x) => x.id === ss.sel); if (i < 0) { i = rows.findIndex((x) => x.runs?.some((r) => `run:${x.pid}:${r}` === ss.sel)); if (i >= 0) ss.sel = rows[i].id; }
  return i < 0 ? null : i;
}
// draws the choice and brings it into view; with the keyboard on a row, it goes along
function ssChoose(rows, at) {
  const on = !!document.activeElement?.closest?.('#studio .ss-row'); ss.sel = at < 0 ? 'co' : rows[at]?.id ?? null; renderStudio();
  const row = document.querySelector('#studio .ss-row.sel'); row?.scrollIntoView({ block: 'nearest' }); if (on) row?.focus({ focusVisible: true });
}
// a finished session is marked by its verdict: a failed test never shows the green tick
const ssMark = (s) => (s.unstopped ? ['◐', 'warn', 'could not be stopped'] : s.state === 'finished' ? (s.verdict === 'fail' ? ['✗', 'fail', 'finished'] : s.verdict === 'blocked' ? ['⊘', 'warn', 'finished'] : SS_STATE.finished) : SS_STATE[s.state] ?? SS_STATE.stopped);
// the key that leaves a live terminal for the list: Claude Code's own screen does not use it, and Esc is the session's
const SS_LEAVE = 'Ctrl+]';
const ssOf = (id) => ss.list.find((x) => x.id === id) ?? null;
const ssLong = (from, to = null) => { const m = ((to ? Date.parse(to) : Date.now()) - Date.parse(from)) / 60e3; return !from || Number.isNaN(m) ? '' : m < 1 ? 'under a minute' : m < 90 ? `${Math.round(m)} min` : `${(m / 60).toFixed(1)} h`; };
const ssCost = (s) => { const c = s.total ?? s.cost; return c > 0 ? ` · about $${Number(c).toFixed(2)} (estimated)` : ''; }; // (all of it: each start of a session counts from zero)

// A session's terminal: `claude attach` in the main process, drawn here. One at a time (the open session's).
// Claude Code repaints its whole screen when the terminal's size changes, so after attaching (and after a resize has
// settled) the size is sent one column narrow and then as it is: the session redraws at the width shown here.
const sterm = { term: null, fit: null, key: null, attached: false, sent: null, timer: null, back: null, drew: null };
function stermSize({ repaint = false, wait = 180 } = {}) {
  clearTimeout(sterm.timer);
  sterm.timer = setTimeout(() => {
    if (!sterm.attached || !sterm.term) return;
    const cols = sterm.term.cols; const rows = sterm.term.rows; const key = sterm.key;
    if (!repaint && sterm.sent && sterm.sent.cols === cols && sterm.sent.rows === rows) return;
    sterm.sent = { cols, rows };
    window.lab.sessions.resize(key, { cols: Math.max(40, cols - 1), rows });
    clearTimeout(sterm.back);
    const back = () => { clearTimeout(sterm.back); sterm.drew = null; if (sterm.attached && sterm.key === key) window.lab.sessions.resize(key, { cols, rows }); };
    sterm.drew = () => setTimeout(back, 30); sterm.back = setTimeout(back, 1000);
  }, wait);
}
function stermEnsure() {
  if (sterm.term) return;
  const host = $('#session-console');
  sterm.term = new window.Terminal({ fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace', fontSize: 12.5, cursorBlink: true, scrollback: 5000, allowProposedApi: false, theme: { background: '#0b0d10', foreground: '#cdd5de' } });
  sterm.fit = new window.FitAddon.FitAddon(); sterm.term.loadAddon(sterm.fit);
  sterm.term.open(host.querySelector('.term-in'));
  sterm.term.onData((d) => { if (sterm.attached) window.lab.sessions.input(sterm.key, d); });
  sterm.term.attachCustomKeyEventHandler((e) => { if (e.type === 'keydown' && e.ctrlKey && !e.altKey && !e.metaKey && (e.key === ']' || e.code === 'BracketRight')) { e.preventDefault(); sessionsClick({ dataset: { s: 'sessions-back' } }); return false; } return true; });
  sterm.term.onResize(() => stermSize());
  window.lab.sessions.onData((m) => { if (m.key === sterm.key) { sterm.term.write(m.data); sterm.drew?.(); } });
  // the terminal ended by itself (Ctrl-C in it, or `claude attach` failed): said with Claude Code's own last line, and
  // opened again only by the person
  // what became of a paste (too long, queued, finished in the background): said in the session's header lines
  window.lab.sessions.onNote((key, text) => { if (!text) { if (ss.paste?.id !== key) return; ss.paste = null; clearTimeout(ss.pasteTimer); if (studio.view === 'sessions') renderStudio(); return; } ss.paste = { id: key, text }; clearTimeout(ss.pasteTimer); ss.pasteTimer = setTimeout(() => { ss.paste = null; if (studio.view === 'sessions') renderStudio(); }, 30e3); if (studio.view === 'sessions') renderStudio(); });
  window.lab.sessions.onExit((key, info = {}) => { if (key === sterm.key) { sterm.attached = false; sterm.key = null; ss.closed = { id: key, line: info.last || null }; refreshSessions().then(() => termFocus(document.querySelector('#studio [data-s="session-reattach"]'))); } });
  new ResizeObserver(() => { if (!host.hidden) { try { sterm.fit.fit(); } catch { /* not laid out yet */ } } }).observe(host);
}
async function stermDetach() { if (sterm.key) { const k = sterm.key; sterm.key = null; sterm.attached = false; await window.lab.sessions.close(k); } }
async function stermAttach(key) {
  stermEnsure();
  if (sterm.key === key && sterm.attached) return { ok: true };
  if (sterm.opening === key) return { ok: true }; sterm.opening = key;
  await stermDetach();
  sterm.key = key; sterm.term.reset(); try { sterm.fit.fit(); } catch { /* not laid out */ }
  const r = await window.lab.sessions.open(key, { cols: sterm.term.cols, rows: sterm.term.rows });
  sterm.opening = null;
  if (sterm.key !== key) return r; // another session was opened meanwhile
  sterm.attached = !!r.ok; sterm.secrets = !!r.secrets;
  if (r.ok) { sterm.sent = null; sterm.shown = false; ss.closed = null; setTimeout(() => stermSize({ repaint: true }), 400); } else { sterm.key = null; ss.closed = { id: key, line: r.error || null, failed: true }; }
  return r;
}
// the terminal is one element kept outside the page's own HTML (which is redrawn often): it is laid over its slot
// the page of a session that runs, before its terminal is there: Claude Code can take many seconds to list its sessions
const ssOpening = (s) => !!s?.live && !(sterm.attached && sterm.key === s.id) && ss.closed?.id !== s.id;
// Letters are the page's shortcuts, but not where a person is writing to a session: "yes" went back to the list, as s is
// the shortcut for Sessions. Before the terminal is there they do nothing (the page says to wait; Space and Enter of the
// same sentence press nothing either). When it is there and the keyboard is beside it, a letter goes to the session, as
// the page says, and the keyboard with it. The same for the coordinator's panel while it opens because it was asked for.
let typedAt = 0;
window.addEventListener('keydown', (e) => {
  if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey || (e.key.length !== 1 && e.key !== 'Enter')) return;
  if (!studio.open || sheet.mode || state.viewer || inTerm(e.target) || (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName ?? '') && !deadTerm(e.target)) || document.querySelector('#overlay .dialog, #coord-dialog')) return;
  const s = studio.view === 'sessions' && ss.open && !e.target?.closest?.('#chat, #chat-console') ? ssOf(ss.open) : null; const there = !!s?.live && sterm.attached && sterm.key === s.id;
  if (!ssOpening(s) && !there && !(chat.open && con.asked && con.opening)) return;
  if ((e.key === ' ' || e.key === 'Enter') && Date.now() - typedAt > 3000 && (e.key === 'Enter' || e.target?.matches?.(PRESSED_BY_KEY))) return; // a button is pressed with these
  e.preventDefault(); e.stopImmediatePropagation(); typedAt = Date.now(); if (!there || ss.busy.has(s.id)) return;
  window.lab.sessions.input(sterm.key, e.key === 'Enter' ? '\r' : e.key); sterm.term.focus();
}, true);
function placeSessionTerm() {
  const host = $('#session-console'); if (!host) return;
  const slot = $('#studio .ss-slot');
  const show = !!slot && studio.open && studio.view === 'sessions' && !!ss.open && sterm.attached && sterm.key === ss.open;
  const had = host.contains(document.activeElement); host.hidden = !show; if (!show) { sterm.shown = false; if (had && studio.open && studio.view === 'sessions') seenOne($('#studio'), '[data-s=session-reattach]', '[data-s=sessions-back]', '.ss-row.sel', '.ss-row')?.focus({ preventScroll: true }); return; }
  const r = slot.getBoundingClientRect();
  Object.assign(host.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  try { sterm.fit.fit(); } catch { /* not laid out yet */ }
  // opened (a row, Enter, a ticket's link, a notification): the keyboard is the session's from the first key
  if (!sterm.shown) {
    sterm.shown = true; termFocus(sterm.term);
    // after "Continue": the second half of a double click lands on the button's place when the terminal is already
    // up, and takes the keyboard to the page. Half a second on, a keyboard that is nowhere is the session's again (not while it is being stopped: Stop is off then, and the keyboard goes to what takes its place).
    if (Date.now() - (ss.continuedAt ?? 0) < 20e3) { ss.continuedAt = 0; setTimeout(() => { if (sterm.shown && !ss.busy.size && document.activeElement === document.body) termFocus(sterm.term); }, 500); }
  }
}
window.addEventListener('resize', () => placeSessionTerm());

async function refreshSessions() {
  const r = await window.lab.sessions.list();
  if (r?.ok) { ss.list = r.sessions; ss.loaded = true; }
  // the open session did another run meanwhile (continued, or a new verdict): it is listed under that one, and stays open
  if (ss.open && !ssOf(ss.open)) { const to = ss.list.find((x) => (x.runs ?? []).some((id) => `run:${x.pid}:${id}` === ss.open)); if (to) { if (ss.closed?.id === ss.open) ss.closed = null; if (ss.paste?.id === ss.open) ss.paste.id = to.id; ss.open = to.id; } }
  const cur = ss.open ? ssOf(ss.open) : null;
  // the open session ended (its verdict was read, or it was stopped): its terminal goes, what it did last is shown
  if (ss.open && sterm.key === ss.open && (!cur || !cur.live)) await stermDetach();
  if (ss.closed && (!cur || !cur.live || ss.closed.id !== cur.id)) ss.closed = null; // what was said about a terminal goes with the state it was about
  if (ss.note && ss.note === ss.notStopped && !cur?.live) ss.note = null; // "Not stopped … It goes on": it has ended after all (Test Lab tries again by itself)
  // and one that is live gets its terminal, also when it came back to life while it was open here
  // (not while it is still being reopened: there is no terminal to attach to yet, and a failed try would be shown as
  // a terminal that closed; the list is read again when the session is up)
  if (cur?.live && !cur.starting && studio.view === 'sessions' && sterm.key !== cur.id && ss.closed?.id !== cur.id) await stermAttach(cur.id);
  if (cur && !cur.live && ss.lastFor !== cur.id) loadLast(cur);
  if (studio.open && studio.view === 'sessions') { renderStudio(); placeSessionTerm(); }
  if (typeof renderSwitcher === 'function') renderSwitcher();
}
// the number of bugs this run found, as the ticket's page says it; null (not said) when the ticket's results are another run's
async function bugsOfRun(s) {
  const st = await window.lab.studio.status(s.pid).catch(() => null); const t = st?.tickets?.find((x) => x.key === s.key); if (!t?.draft) return null;
  const dd = await window.lab.ticket(s.key).catch(() => null); return bugsFound(t, dd, s.runId);
}
// what a stopped session did last, in plain steps, from its run's record
async function loadLast(s) {
  ss.lastFor = s.id; ss.last = null;
  const r = await window.lab.studio.events(s.pid, s.runId); const bugs = s.state === 'finished' ? await bugsOfRun(s) : null;
  if (ss.lastFor !== s.id) return;
  ss.last = r?.ok ? plainSteps(r.events, { state: s.state === 'finished' ? 'awaiting-approval' : s.ticketState, bugs }).slice(-8) : [];
  if (studio.open && studio.view === 'sessions') renderStudio();
}
function showSessions(openId = null) {
  panelGivesWay(); // (a panel over the page makes room for the page the person goes to)
  if (state.viewer) { state.viewer = null; showViewer(); }
  studio.open = true; studio.view = 'sessions'; studio.foreign = null; putAside();
  ss.open = openId; ss.note = null; ss.lastFor = null; ss.last = null;
  if (!openId) { ss.closed = null; stermDetach(); } // the list: no terminal is left attached, or lying over it
  renderStudio(); renderSwitcher(); placeSessionTerm();
  if (!studio.data) loadStudio().then(() => { if (studio.view === 'sessions') { renderStudio(); renderSwitcher(); } });
  refreshSessions();
  clearInterval(ss.timer); ss.timer = setInterval(() => { if (studio.open && studio.view === 'sessions') refreshSessions(); else leaveSessions(); }, 4000);
}
function leaveSessions() { clearInterval(ss.timer); ss.timer = null; stermDetach(); placeSessionTerm(); }
// from a ticket page or a notification: the session of that run (or the ticket's latest one)
async function openSessionOf(pid, key, runId = null) {
  panelGivesWay();
  showSessions(); await refreshSessions();
  const s = (runId ? ss.list.find((x) => x.pid === pid && (x.runId === runId || x.runs?.includes(runId))) : null) ?? ssSorted().find((x) => x.pid === pid && x.key === key) ?? null;
  if (s) { ss.open = s.id; ss.note = null; await refreshSessions(); }
}

function ssRowHtml({ s, older = false, earlier = 0, open = false }, i, at) {
  const [g, cls, word] = ssMark(s);
  const what = s.state === 'needs-you' ? esc(s.waiting ?? 'It needs your answer.') : s.state === 'finished' ? `verdict: ${esc(s.verdict ?? '?')}${s.ticketState === 'posted' ? ' · posted' : ssDraft(s) ? ' · its draft waits for you' : ''}` /* (a narrow row cuts the end off: the verdict comes first) */ : s.state === 'open' ? 'reopened by you; it waits for your message' : s.state === 'working' ? `for ${esc(ssLong(s.startedAt))}` : s.endedAt ? `${esc(agoShort(s.endedAt))}` : '';
  const fold = earlier ? `<button type="button" class="ss-fold link-btn" data-s="session-older" data-key="${esc(ssTicket(s))}" aria-expanded="${open}">${open ? '▾' : '▸'} ${earlier} earlier session${earlier === 1 ? '' : 's'} of ${esc(s.key)}</button>` : '';
  return `<button class="ss-row${i === at ? ' sel' : ''}${older ? ' older' : ''}" data-s="session-open" data-key="${esc(s.id)}" data-state="${esc(s.state)}"${older ? ' data-older="1"' : ''}><span class="g ${cls}" aria-hidden="true">${g}</span><span class="k">${esc(s.key)}</span><span class="t" title="${esc(s.summary)}">${esc(s.summary)}</span><span class="st" title="${ssManyProjects() && s.project ? `${esc(s.project)} · ` : ''}${esc(s.stage)}">${ssManyProjects() && s.project ? `<span class="pr">${esc(s.project)}</span> · ` : ''}${esc(s.stage)}${older ? ' · earlier' : earlier && open ? ' · latest' : ''}</span><span class="w" title="${esc(word)}${what ? ` · ${what}` : ''}"><b>${esc(word)}</b>${what ? ` · ${what}` : ''}</span></button>${fold}`;
}
// rows of more than one project: each says whose it is
const ssManyProjects = () => new Set(ss.list.map((x) => x.pid)).size > 1;
function ssCoordinatorHtml() {
  // the coordinator's own state: a ticket's session that waits is its own row, below
  const h = typeof chat !== 'undefined' && chat.health ? ownOf(chat.health) : null; const co = h?.coordinator;
  if (!co) return '<div class="ss-co dim">The coordinator is not running. <button type="button" class="link-btn" data-act="console">Start it in Settings</button></div>';
  const word = h.status === 'needs-you' ? 'needs you' : h.status === 'working' ? 'working' : h.status === 'idle' ? 'idle' : (h.label ?? h.status ?? '');
  return `<button class="ss-row co${ss.sel === 'co' ? ' sel' : ''}" data-act="console"><span class="g ${h.status === 'needs-you' ? 'warn' : h.status === 'working' ? 'run' : 'idle'}" aria-hidden="true">${h.status === 'needs-you' ? '◐' : '●'}</span><span class="k">Coordinator</span><span class="t">${esc(co.name ?? '')}</span><span class="st">${h.attached ? 'yours' : 'Test Lab\'s own'}</span><span class="w"><b>${esc(word)}</b> · opens in its panel</span></button>`;
}
function ssListHtml() {
  const rows = ssRows(); const at = ssAt(rows.map((r) => r.s));
  // tickets a coordinator you attached is testing inside its own session: there is no session of their own to open
  const inside = (typeof chat !== 'undefined' && chat.health?.attached ? (state.model?.items ?? []).filter((i) => i.status === 'active' && i.ticket) : []);
  return `<div class="ss-page"><div class="ss-head"><h2>Sessions</h2><div class="dim">Each ticket is tested in a Claude Code session of its own. Open one to see where it is and to talk to it. <span class="faint">j / k to move, Enter to open.</span></div></div>
    ${ss.paste ? `<div class="ss-hint g fail" id="ss-paste" role="status">${esc(ssOf(ss.paste.id)?.key ?? 'A session')}: ${esc(ss.paste.text)}</div>` : ''}
    ${ssCoordinatorHtml()}
    ${rows.length ? rows.map((r, i) => ssRowHtml(r, i, at)).join('') : `<div class="dim ss-none">${ss.loaded ? 'No ticket has been tested in a session yet. Run a ticket from Projects, or switch auto pick-up on.' : 'Loading…'}</div>`}
    ${inside.map((i) => `<div class="ss-row ro"><span class="g run" aria-hidden="true">●</span><span class="k">${esc(i.ticket)}</span><span class="t">${esc(i.title ?? '')}</span><span class="st"></span><span class="w">inside ${esc(chat.health.coordinator?.name ?? 'the coordinator')}: talk to it in the coordinator panel</span></div>`).join('')}</div>`;
}
// a finished session whose draft the person still has to look at
const ssDraft = (s) => s.state === 'finished' && s.latest !== false && s.ticketState === 'awaiting-approval';
// a verdict the reopened session wrote that did not become a draft: what it says, and why it is not used
const unusedHtml = (x) => (x ? `<div class="ss-hint g warn" id="ss-unused" role="status">Its new verdict (${esc(x.verdict)}${x.summary ? `: ${esc(x.summary)}` : ''}) was not made a draft. ${esc(x.why)}${x.comment ? `<details data-keep="unused:${esc(x.at)}"${studio.kept[`unused:${x.at}`] ? ' open' : ''}><summary>What it wrote</summary><div class="tx" style="white-space:pre-wrap">${esc(x.comment)}</div></details>` : ''}</div>` : '');
function ssDetailHtml(s) {
  const [g, cls, word] = ssMark(s);
  const busy = ss.busy.has(s.id); const draft = ssDraft(s) && !s.live; // what it was for waits on the ticket: that comes first
  const cont = s.continues === 'run'
    ? ['Continue the run', 'Starts this session again in Claude Code. It goes on where it stopped and writes its verdict for the ticket.']
    : ['Continue to talk to it', 'Starts this session again in Claude Code, with its whole conversation. It waits for your message; the ticket\'s draft stays as it is unless you ask it for a new verdict, and that always waits for your approval.'];
  const head = `<div class="ss-bar"><button class="btn" data-s="sessions-back" title="Back to all sessions">← sessions</button>
      <span class="who"><b>${esc(s.key)}</b> ${esc(s.summary)}</span><span class="grow"></span>
      ${draft ? `<button class="btn primary" data-act="open-project" data-pid="${esc(s.pid)}" data-key="${esc(s.key)}">Review the draft</button>` : ''}${s.live ? `<button class="btn danger" data-s="session-stop" data-key="${esc(s.id)}" ${busy ? 'disabled' : ''}>${busy ? 'stopping…' : 'Stop'}</button>` : s.barred ? '' : `<button class="btn ${draft ? '' : 'primary'}" data-s="session-continue" data-key="${esc(s.id)}" ${busy ? 'disabled' : ''} title="${esc(cont[1])}">${busy ? 'starting…' : cont[0]}</button>`}
      ${draft || s.gone ? '' : `<button class="btn ${s.barred ? 'primary' : ''}" data-act="open-project" data-pid="${esc(s.pid)}" data-key="${esc(s.key)}">Open ticket</button>`}</div>
    <div class="ss-meta"><span class="g ${cls}" aria-hidden="true">${g}</span> <b data-ss-state="${esc(s.state)}">${esc(word)}</b>${s.state === 'needs-you' && s.waiting && !s.unstopped ? ` · ${esc(s.waiting)}` : ''} · ${esc(s.stage)} · started ${esc(agoShort(s.startedAt))}${s.verdict ? ` · verdict: ${esc(s.verdict)}` : ''}${ssCost(s)}${s.project ? ` · ${esc(s.project)}` : ''}</div>`;
  if (s.live) {
    return `<div class="ss-page open">${head}
      ${s.unstopped && s.waiting ? `<div class="ss-hint" id="ss-unstopped" role="status">${esc(s.waiting)}${s.holds ? ` <button type="button" class="link-btn" data-s="session-go-on" data-key="${esc(s.id)}">Go on without waiting…</button>` : ''} ${closedBtn(s.id)}</div>` : ''}
      ${sterm.secrets ? '<div class="ss-hint">Terminal output is live; secrets a command prints may show here.</div>' : ''}
      ${ss.closed?.id === s.id ? '' : ssOpening(s) ? '<div class="ss-hint faint" id="ss-opening" role="status">Its terminal is opening: wait with typing until it is there. <b>Esc</b> goes back to the list (or ← sessions).</div>' : `<div class="ss-hint faint">What you type goes to this session as you, Esc included. <b>${SS_LEAVE}</b> goes back to the list (or ← sessions).</div>`}
      ${ss.paste?.id === s.id ? `<div class="ss-hint g fail" id="ss-paste" role="status">${esc(ss.paste.text)}</div>` : ''}
      ${s.newVerdict ? `<div class="ss-hint" id="ss-replaced">It wrote a new verdict (${esc(s.newVerdict)}): ${s.newer && s.ticketState === 'awaiting-approval' ? `it waits for you on the ticket. ${esc(s.newer)}` : s.ticketState === 'posted' ? 'it was posted to Jira. The ticket shows what was sent.' : s.ticketState === 'posting' ? 'it is being posted to Jira.' : 'the ticket\'s draft was replaced and waits for your approval. The earlier draft is kept on the ticket, where you can bring it back.'}</div>` : ''}
      ${unusedHtml(s.unused)}
      ${ss.note ? `<div class="g fail ss-note">${esc(ss.note)}</div>` : ''}
      ${ss.closed?.id === s.id ? `<div class="ss-closed" id="ss-closed"><div><b>${ss.closed.failed ? 'The terminal could not open.' : 'The terminal closed.'}</b>${ss.closed.failed ? ` ${esc(ss.closed.line ?? '')}` : ` The session itself goes on.${ss.closed.line ? ` Claude Code's last line: <code>${esc(ss.closed.line)}</code>` : ''}`}</div><button class="btn primary" data-s="session-reattach" data-key="${esc(s.id)}">Open terminal again</button></div>` : '<div class="ss-slot" aria-label="The session\'s terminal"></div>'}</div>`;
  }
  const steps = ss.lastFor === s.id && ss.last ? ss.last : null;
  return `<div class="ss-page open">${head}
    ${s.barred && !(s.why ?? '').includes(s.barred) ? `<div class="ss-hint g warn" id="ss-barred" role="status">${esc(s.barred)}</div>` : ''}
    ${ss.note ? `<div class="g fail ss-note">${esc(ss.note)}</div>` : ''}
    ${unusedHtml(s.unused)}
    <div class="ss-off">${draft ? '<p id="ss-draft"><b>Its draft waits for you.</b></p>' : ''}<p>This session is not running${s.state === 'finished' && !s.talkStop ? ': its verdict was read and Test Lab stopped it' : ''}. Its conversation is kept.</p>
      ${s.talkStop ? `<p class="${s.talkStop.limit ? 'g warn' : 'dim'}" id="ss-stopped">You had reopened it to talk to it. ${esc(s.talkStop.why)}</p>` : ''}
      ${s.why ? `<p class="${s.limit_ ? 'g warn' : 'dim'}" id="ss-why">${esc(s.why)}</p>` : ''}
      <p class="dim">${esc(cont[1])} While it works it uses your Claude plan or API key.</p>
      <h4>What it did last</h4>${steps == null ? '<div class="dim">Loading…</div>' : steps.length ? `<ol class="ss-steps">${steps.map((x) => `<li>${esc(x.label)}${x.count > 1 ? ` <span class="faint">×${esc(x.count)}</span>` : ''}</li>`).join('')}</ol>` : '<div class="dim">Nothing was recorded for this run.</div>'}
      <div class="dim">The full record is on the ticket: <a data-act="open-project" data-pid="${esc(s.pid)}" data-key="${esc(s.key)}">open ${esc(s.key)}</a>, Activity tab.</div></div></div>`;
}
function sessionsPageHtml() {
  const s = ss.open ? ssOf(ss.open) : null;
  if (ss.open && !s && ss.loaded) { ss.open = null; }
  return s ? ssDetailHtml(s) : ssListHtml();
}

// A session that could not be stopped holds its project up: the person can let the project go on, knowing what goes on with it
const goOnBtn = (pid, runId, cls = 'btn') => `<button type="button" class="${cls}" data-s="session-go-on" data-key="${esc(`run:${pid}:${runId}`)}">Go on without waiting…</button>`;
const closedBtn = (id, cls = 'link-btn') => `<button type="button" class="${cls}" data-s="session-closed" data-key="${esc(id)}">I closed it myself…</button>`;
// the person went on, and the session of this ticket may still work: said on the ticket, which is not run again before it has ended
const staysHtml = (t) => (t.stays ? `<div class="s-note need coord-ask" id="t-stays" role="status"><div class="ca-text"><b>Its earlier session may still work.</b> ${esc(t.stays.text)} ${esc(t.key)} is not run again until it has ended.</div><span class="frow2"><button type="button" class="btn" data-s="session-held" data-key="${esc(t.key)}" data-run="${esc(t.stays.runId)}" data-pid="${esc(t.stays.pid)}">Open its session</button>${closedBtn(`run:${t.stays.pid}:${t.stays.runId}`, 'btn')}</span></div>` : '');
async function closedAsk(id) {
  const [, pid, runId] = id.split(':'); const k = runId.replace(/-[^-]+$/, ''); const tell = (why) => { if (studio.view === 'sessions') ss.note = why; else say(why, k, pid); };
  const ask = (listed) => confirmDialog(`<h3>Did you close the session of ${esc(k)} yourself?</h3>${ofProject(pid)}${listed ? `<div class="g warn" style="width:auto;text-align:left">${esc(listed)}</div>` : ''}<div>Say yes only if you saw it end. Test Lab then stops looking after it, and ${esc(k)} can be run again. If it still works, two sessions test ${esc(k)} at the same time, and the old one goes on using your Claude plan or API key.</div>`, [['no', 'No'], ['yes', listed ? 'Yes, it is closed all the same' : 'Yes, it is closed', listed ? 'danger' : 'primary']]);
  if (await ask() !== 'yes') return true;
  let r = await window.lab.sessions.closedByHand(id, false); if (r.listed) { if (await ask(r.error) !== 'yes') return true; r = await window.lab.sessions.closedByHand(id, true); }
  tell(r.ok ? null : r.error); await loadStatus(); await refreshSessions(); renderStudio(); return true;
}
async function goOnAsk(id) {
  const [, pid, runId] = id.split(':'); const k = runId.replace(/-[^-]+$/, '');
  if (await confirmDialog(`<h3>Go on without waiting for ${esc(k)}?</h3>${ofProject(pid)}<div>The session of ${esc(k)} may still work, and while it does it uses your Claude plan or API key. It stays under Sessions with its cost and its Stop, and Test Lab goes on trying to stop it.</div><div>Another ticket of this project can start beside it; ${esc(k)} itself is not run again until it has ended. A phone it used stays with it. Test accounts cannot be kept apart: the next run uses the same ones.</div>`, [['no', 'Wait'], ['yes', 'Go on', 'primary']]) !== 'yes') return true;
  const r = await window.lab.sessions.goOn(`run:${pid}:${runId}`); if (!r.ok) { if (studio.view === 'sessions') ss.note = r.error; else say(r.error, null, pid); }
  await loadStatus(); await refreshSessions(); renderStudio(); return true;
}
// Claude Code gives no list of its sessions: said on every page of the project while something of it is followed
function silentHtml() {
  const s = studio.status?.silent; if (!s || studio.builder) return '';
  return `<div class="s-note need coord-ask" id="silent-ask" role="status"><div class="ca-text"><b>Claude Code does not answer.</b> ${esc(s)} Costs, limits and a finished result are still looked at. Test Lab asks again by itself; run <code>claude agents</code> in a terminal to see why it does not answer.</div></div>`;
}
// above the list of tickets, while such a session keeps the next run from starting
function heldAskHtml() {
  const h = studio.status?.heldBy; if (!h || studio.builder || studio.view === 'sessions') return '';
  if (h.stray) return `<div class="s-note need coord-ask" id="held-ask" role="status"><div class="ca-text">${esc(h.text)}</div></div>`; // (nothing to open: its run is over, and nobody knows its number)
  return `<div class="s-note need coord-ask" id="held-ask" role="status"><div class="ca-text"><b>${esc(h.key)}: its session could not be stopped.</b> It may go on using your Claude plan or API key. Test Lab tries again by itself, and no other run of this project starts until it has ended.</div><span class="frow2"><button type="button" class="btn primary" data-s="session-held" data-key="${esc(h.key)}" data-run="${esc(h.runId)}">Open its session</button>${goOnBtn(studio.pid, h.runId)}</span></div>`;
}
async function sessionsClick(btn) {
  const a = btn.dataset.s; const key = btn.dataset.key;
  if (a === 'session-open') { panelGivesWay(); ss.open = key; ss.note = null; ss.closed = null; ss.sel = key; await refreshSessions(); return true; }
  if (a === 'session-older') { if (!ss.unfolded.delete(key)) ss.unfolded.add(key); renderStudio(); document.querySelector(`#studio [data-s="session-older"][data-key="${CSS.escape(key)}"]`)?.focus(); return true; }
  if (a === 'session-held') { await openSessionOf(btn.dataset.pid || studio.pid, key, btn.dataset.run); return true; }
  if (a === 'sessions-back') { panelGivesWay(); ss.open = null; ss.note = null; ss.closed = null; await stermDetach(); renderStudio(); placeSessionTerm(); return true; }
  if (a === 'session-reattach') { ss.closed = null; ss.note = null; await refreshSessions(); return true; }
  if (a === 'session-stop') {
    const s = ssOf(key); if (!s) return true;
    const what = s.gone ? 'The session stops where it is. Its conversation is kept in Claude Code.' : s.talk ? 'The session stops where it is. Its conversation is kept, and the ticket\'s draft stays as it is.' : 'The session stops where it is and its conversation is kept. The ticket\'s run ends; if it has not written its verdict, the ticket shows "stopped" and can be run again.';
    if (await confirmDialog(`<h3>Stop the session of ${esc(s.key)}?</h3>${ofProject(key.split(':')[1])}<div class="dim">${what}</div>`, [['no', 'Keep it running'], ['yes', 'Stop', 'danger']]) !== 'yes') return true;
    // (it may have ended while the question was open: then nothing is left to stop, and nothing went wrong)
    ss.busy.add(key); renderStudio(); const r = ssOf(key)?.live ? await window.lab.sessions.stop(key) : { ok: true }; ss.busy.delete(key); ss.note = null; await refreshSessions(); if (!r.ok && ssOf(key)?.live) { ss.note = ss.notStopped = `Not stopped: ${r.error}`; renderStudio(); } return true;
  }
  if (a === 'session-go-on') return goOnAsk(key);
  if (a === 'session-closed') return closedAsk(key);
  if (a === 'session-continue') {
    ss.busy.add(key); ss.note = null; ss.continuedAt = Date.now(); renderStudio();
    const s = ssOf(key); const go = () => window.lab.sessions.continue(key);
    const r = (s?.pid ? await withOk(s.pid, s.key, { resume: true }, go) : await go()) ?? { ok: false, asked: true }; ss.busy.delete(key); ss.note = r.ok || r.asked ? null : `Not continued: ${r.error}`;
    // a continued run is a new run of the ticket: the same session, listed under its new run
    await refreshSessions();
    if (r.ok && s && ss.open && !ssOf(ss.open)?.live) { const now = ss.list.find((x) => x.pid === s.pid && x.key === s.key && x.live); if (now) { ss.open = now.id; await refreshSessions(); } }
    return true;
  }
  return false;
}
// j / k and Enter in the list; Esc back from a session (when the terminal does not have the keyboard)
// Ctrl+] leaves a session's page wherever the keyboard is on it, also when the session is over and has no terminal any more
const leavesSession = (e) => studio.view === 'sessions' && !!ss.open && e.ctrlKey && !e.altKey && !e.metaKey && (e.key === ']' || e.code === 'BracketRight') && !document.querySelector('#overlay .dialog') && !e.target?.closest?.('#chat');
function sessionsKey(e) {
  if (!studio.open || studio.view !== 'sessions' || e.metaKey || e.ctrlKey || e.altKey) return false;
  if (e.target?.closest?.('#session-console')) return false;
  const rows = ssSorted(); const at = ssAt(rows);
  if (ss.open) { if (e.key === 'Escape') { sessionsClick({ dataset: { s: 'sessions-back' } }); return true; } return false; }
  if (e.key === 'j' || e.key === 'ArrowDown') { if (rows.length) ssChoose(rows, at == null ? 0 : Math.min(rows.length - 1, at + 1)); return true; }
  // the coordinator's row is the first of the list (-1), when there is a coordinator
  const top = typeof chat !== 'undefined' && chat.health?.coordinator ? -1 : 0;
  if (e.key === 'k' || e.key === 'ArrowUp') { if (rows.length || top < 0) ssChoose(rows, at == null ? (rows.length ? 0 : -1) : Math.max(top, at - 1)); return true; }
  // Enter opens the chosen one; on a button it presses that, but for the Sessions tab, which has the keyboard after a click on it
  if (e.key !== 'Enter' || e.repeat || (e.target?.closest?.('button, a, input, select, textarea') && !e.target.closest('#top .navtab[data-act=sessions]'))) return false;
  if (at === -1) { if (top === 0) return false; openChat(); return true; }
  if (rows[at]) { sessionsClick({ dataset: { s: 'session-open', key: rows[at].id } }); return true; }
  return false;
}
// the list is kept current wherever the person is: the Sessions tab in the header counts the ones waiting for them
window.lab.studio.onChanged(({ event } = {}) => { if (event) return; clearTimeout(ss.soon); ss.soon = setTimeout(refreshSessions, 250); });
window.addEventListener('DOMContentLoaded', () => setTimeout(refreshSessions, 800), { once: true }); // (it needs app.js)
