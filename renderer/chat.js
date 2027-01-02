/* The QA loop's console: the coordinator session's own terminal, with start / stop / restart and the banners that say
   when the loop waits for you or is not running. A ticket's own run is answered in its session (the Sessions page). */
'use strict';

const chat = { mode: 'console', health: null, act: null, acting: false, startInfo: null, open: false, co: null };

// The loop's own terminal. Everything typed here goes to the coordinator as you; nothing is sent on open or close.
const con = { term: null, fit: null, attached: false, note: null, sizeTimer: null, sent: null, moved: false, repaint: false, shown: false, drew: null, backTimer: null, nudges: [], left: null /* the job whose terminal ended by itself or with Ctrl-C: not opened again before it is asked for */ };
// Tell the session the terminal's size once the size has settled (a drag would otherwise send dozens), then nudge
// it by a column and back: Claude Code repaints the whole screen on a size change, which clears anything drawn at
// another width. Nothing is typed into the session.
// A local resize rewraps what the terminal already shows, even when it ends at the size the session has (hidden and
// shown again, a banner coming and going): con.moved remembers it, so the session still repaints over the rewrapped text.
function sendSize({ repaint = false, wait = null, why = 'size' } = {}) {
  clearTimeout(con.sizeTimer);
  con.why = why;
  if (repaint) con.repaint = true; // a later call that reschedules the timer must not drop an asked-for repaint
  con.sizeTimer = setTimeout(() => {
    if (!con.attached || !con.term) return;
    const cols = con.term.cols; const rows = con.term.rows;
    const same = con.sent && con.sent.cols === cols && con.sent.rows === rows;
    if (same && !con.repaint && !con.moved) return;
    con.sent = { cols, rows }; con.moved = false; con.repaint = false;
    con.nudges.push({ at: Date.now(), cols, rows, why: con.why });
    if (con.nudges.length > 20) con.nudges.shift();
    // One column narrower, and back only once the session has drawn at that width (its next output, or after a
    // second): a busy session that read both sizes at once would see no change and repaint nothing.
    window.lab.consoleResize({ cols: Math.max(40, cols - 1), rows });
    clearTimeout(con.backTimer);
    const back = () => { clearTimeout(con.backTimer); con.drew = null; if (con.attached && con.sent?.cols === cols && con.sent?.rows === rows) window.lab.consoleResize({ cols, rows }); };
    con.drew = () => setTimeout(back, 30);
    con.backTimer = setTimeout(back, 1000);
  }, wait ?? (repaint ? 0 : 180));
}
const WIPES = /\x1b\[[23]?J|\x1bc|\x1b\[\?(?:47|1047|1049)[hl]/;
// more than control codes and spaces (a code cut off at the end of an output is none either)
const drawsText = (d) => /\S/.test(d.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\|$)/g, '').replace(/\x1b\[[0-?]*[ -/]*(?:[@-~]|$)/g, '').replace(/\x1b(?:[ -/]*[0-~]|$)/g, '').replace(/[\x00-\x1f\x7f]/g, ''));
// What stands on the coordinator's screen now, as plain lines; null when it is empty
function screenText() { const b = con.term.buffer.active; const l = Array.from({ length: con.term.rows }, (_, i) => b.getLine(b.baseY + i)?.translateToString(true) ?? ''); while (l.length && !l.at(-1).trim()) l.pop(); return l.length ? l.join('\r\n') : null; }
function redrawConsole() { if (!con.term) return; try { con.fit.fit(); } catch { /* not laid out */ } con.term.clear(); sendSize({ repaint: true }); con.term.focus(); }
function placeConsole() {
  const host = $('#chat-console');
  const slot = $('#chat .c-log.con');
  const show = chat.open && !!slot;
  host.hidden = !show;
  const back = show && !con.shown; con.shown = show;
  if (!show) return;
  const r = slot.getBoundingClientRect();
  Object.assign(host.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  if (!con.term) {
    con.term = new window.Terminal({ fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace', fontSize: 12.5, cursorBlink: true, scrollback: 5000, allowProposedApi: false, theme: { background: '#0b0d10', foreground: '#cdd5de' } });
    con.fit = new window.FitAddon.FitAddon();
    con.term.loadAddon(con.fit);
    con.term.open($('#chat-console .term-in'));
    // Ctrl+] leaves it, as it leaves a session's terminal: for the panel's own buttons
    con.term.attachCustomKeyEventHandler((e) => { if (!con.attached) return false; if (e.type === 'keydown' && e.ctrlKey && !e.altKey && !e.metaKey && (e.key === ']' || e.code === 'BracketRight')) { e.preventDefault(); $('#chat [data-chat=close]')?.focus(); return false; } return true; });
    con.term.onData((d) => { if (con.attached) window.lab.consoleInput(d); });
    con.term.onResize(() => { con.moved = true; sendSize({ why: 'resized' }); });
    // An output that wipes the screen waits for the text that belongs on it: on Windows a terminal's first output, and what it
    // sends when it is resized, can be the wiping alone, and a session that ended right then left an empty panel where what it
    // said last should stay. The wiping can also come in one piece with the text before it, or be done line by line: what stood
    // there last is remembered (said), and put back when the terminal ends with an empty screen
    window.lab.onConsoleData((d) => {
      con.drew?.(); con.held = (con.held ?? '') + d; if ((con.fresh || WIPES.test(con.held)) && !drawsText(con.held)) return;
      if (con.fresh) { con.fresh = false; con.said = null; con.term.reset(); } con.term.write(con.held, () => { con.said = screenText() ?? con.said; }); con.held = '';
    });
    window.lab.onConsoleNote((text) => { if (!text) { con.paste = null; clearTimeout(con.pasteTimer); consoleBar(); return; } con.paste = text; consoleBar(); clearTimeout(con.pasteTimer); con.pasteTimer = setTimeout(() => { con.paste = null; consoleBar(); }, 30e3); });
    window.lab.onConsoleExit(() => { con.term.write('', () => { if (con.said && !screenText()) con.term.write(`\x1b[?1049l\x1b[m\x1b[2J\x1b[H${con.said}`); }); con.attached = false; con.held = ''; con.left = chat.acting ? null : jobNow(); /* (what a restart ends comes back with it) */ con.note = 'This terminal was closed.'; consoleBar(); refreshHealth(); }); // (whether the session runs is said by its state)
    new ResizeObserver(() => { if (!host.hidden) { try { con.fit.fit(); } catch { /* not laid out yet */ } } }).observe(host);
  }
  try { con.fit.fit(); } catch { /* not laid out yet */ }
  consoleBar();
  if (con.attached && back) { if (!chat.quiet) termFocus(con.term); sendSize({ repaint: true, wait: 150, why: 'shown' }); }
}
// Back to the window after at least a second away, or to the console after it was hidden: have the session repaint
// what it shows. A quick click elsewhere and back repaints nothing.
let awaySince = 0;
const away = () => { if (!awaySince) awaySince = Date.now(); };
const repaintShown = () => {
  if (document.hidden) { away(); return; }
  const was = awaySince; awaySince = 0;
  if (was && Date.now() - was >= 1000 && con.attached && con.shown) sendSize({ repaint: true, wait: 150, why: 'back' });
};
window.addEventListener('blur', away);
window.addEventListener('focus', repaintShown);
document.addEventListener('visibilitychange', repaintShown);
// the terminal's own line: empty while attached (the header holds the controls); a reason when it could not attach
// (nothing typed reaches the session before its terminal is there: said, as that can take a while)
const keysSay = () => `${con.attached ? '' : con.opening ? 'The terminal is opening: wait with typing until it is there. ' : ''}In the terminal every key goes to the session: Esc or Ctrl+C interrupts it, / opens its commands. Ctrl+] leaves the terminal. Closing leaves it running.`;
function consoleBar() {
  const keys = $('#c-keys'); if (keys && keys.textContent !== keysSay()) { keys.textContent = keysSay(); requestAnimationFrame(placeConsole); } // (a line more or less moves the terminal's place)
  const bar = $('#chat-console .bar');
  if (!bar) return;
  const say = !con.attached && con.note && con.note !== 'opening…' && !coordStopped() && !doing() ? con.note : ''; // (a stopped one has the Start bar below, and nothing to open; one that is being stopped or started has none either)
  // while attached: the one-line warning a tester's terminal has too, and what became of a paste
  const warn = con.attached && con.secrets ? 'Terminal output is live; secrets a command prints may show here.' : '';
  const lines = [say ? `<span class="dim" role="status">${esc(say)}</span><button type="button" class="btn" data-chat="attach">Open terminal again</button>` : '', warn ? `<span class="dim" id="con-secrets">${esc(warn)}</span>` : '', con.paste ? `<span class="g fail" id="con-paste" role="status">${esc(con.paste)}</span>` : ''].filter(Boolean);
  const was = bar.hidden; bar.hidden = !lines.length; bar.innerHTML = lines.join('');
  if (was !== bar.hidden) requestAnimationFrame(() => { try { con.fit.fit(); } catch { /* not laid out */ } });
}
async function attachConsole() {
  if (con.opening) return; con.opening = true; con.left = null;
  con.note = 'opening…'; consoleBar();
  con.fresh = true; con.held = ''; // (emptied when the session draws: what it said last stays when it cannot be opened)
  let r; try { r = await window.lab.consoleOpen({ cols: con.term.cols, rows: con.term.rows }); } catch (err) { r = { ok: false, error: `The panel could not be opened: ${String(err?.message ?? err).slice(0, 200)}` }; }
  con.attached = !!r.ok; con.note = r.ok ? null : r.error; con.opening = con.asked = false; con.secrets = !!r.secrets;
  if (!chat.open) { detachConsole(); return; } // closed while it was opening: let go of again
  consoleBar();
  // Claude Code's list of sessions can fail to answer once (a busy machine): tried again a few times while the panel is open
  if (r.ok) con.tries = 0; else if ((con.tries = (con.tries ?? 0) + 1) <= 3) setTimeout(() => { if (chat.open && !con.attached && !$('#chat .c-start')) attachConsole(); }, 2000);
  if (r.ok) { con.sent = null; try { con.fit.fit(); } catch { /* not laid out */ } setTimeout(() => sendSize({ repaint: true }), 400); if (!chat.quiet && !con.elsewhere) termFocus(con.term); }
}
async function detachConsole() { if (con.attached) { con.attached = false; await window.lab.consoleClose(); con.note = 'Detached. The session keeps running.'; consoleBar(); } }

// Start, stop and restart, each behind Test Lab's confirm, which says what will happen.
async function coordControl(action) {
  if (chat.acting) return;
  if (action === 'start') chat.startInfo = await window.lab.loopStartInfo();
  const info = chat.startInfo;
  const foreign = !!chat.health?.attached && !chat.health.starting && action !== 'start'; const name = foreign ? esc(chat.health?.coordinator?.name ?? 'The coordinator') : 'the coordinator'; // (one Test Lab is starting right now is listed a moment before it is noted as its own)
  // foreign: a session the person started outside Test Lab: said before it is touched
  const ask = foreign ? [`<h3>${name} was not started by Test Lab. ${action === 'stop' ? 'Stop' : 'Restart'} it anyway?</h3><div class="dim">${action === 'stop' ? 'The session stops where it is and its conversation is kept. A ticket stage it holds stays claimed.' : 'Claude Code restarts the session on the installed version, with its conversation and its own instructions.'} Test Lab never does this by itself: only this click does.</div>`, [['no', action === 'stop' ? 'Keep it running' : 'Back'], ['yes', action === 'stop' ? 'Stop it anyway' : 'Restart it anyway', 'danger']]]
    : action === 'stop' ? [`<h3>Stop ${name}?</h3><div class="dim">The session stops where it is and its conversation is kept, so it can be continued later. ${studio.status?.auto ? 'It is what picks up tickets here, so none is picked up until it runs again. A ticket stage in flight stays claimed.' : 'Runs and auto pick-up go on: they are Test Lab\'s own and do not need it.'}</div>`, [['no', 'Keep it running'], ['yes', 'Stop', 'danger']]]
    : action === 'restart' ? [`<h3>Restart ${name}?</h3><div class="dim">Test Lab stops the session and continues it with its conversation, on the installed version of Claude Code. What it is doing right now is cut off.</div>`, [['no', 'Back'], ['yes', 'Restart', 'primary']]]
      : [`<h3>${info?.resume ? 'Continue the coordinator?' : 'Start the coordinator?'}</h3><div class="dim">${info?.resume ? 'Its Claude Code session goes on, with its conversation.' : 'Test Lab starts a Claude Code session for it.'} It uses your Claude plan or API key while it works. No second one is started while one runs.</div><details class="dim"><summary>details</summary>Runs <code>${esc(info?.command ?? 'claude')}</code>${info?.workspace ? ` in ${esc(info.workspace)}` : ''}</details>`, [['no', 'Back'], ['yes', info?.resume ? 'Continue' : 'Start', 'primary']]];
  if (await confirmDialog(ask[0], ask[1]) !== 'yes' || chat.acting) return;
  chat.acting = action; chat.togNote = null; drawActing();
  const r = await window.lab.loopControl(action).catch((err) => ({ ok: false, error: err.message }));
  if (!r.ok) chat.acting = false; // (done: until its state is read again)
  chat.ending = r.ok && action === 'stop'; // (until its state is read again: its terminal is not opened once more)
  noteCoord(r.ok ? null : `Not done: ${r.error}`, !!r.unsure);
  if (r.ok) { con.attached = false; con.note = null; chat.startInfo = null; }
  setTimeout(async () => { chat.ending = false; if (r.ok) con.left = null; try { await Promise.all([refreshCo(), refreshHealth()]); } finally { if (r.ok) chat.acting = false; drawActing(); } }, r.ok ? 1500 : 0);
  drawActing();
}
// everywhere the coordinator and its buttons are shown: its panel, the pill, Settings and the ask on Projects
function drawActing() { if (chat.open) { renderChat(); consoleBar(); } renderPill(); drawCoordinator(); if (typeof onCoordHealth === 'function') onCoordHealth(); }

// Which in-progress rows a waiting loop is waiting on: those whose ticket its question or reason names, or every
// in-progress row when it names none (the loop works one ticket at a time, so that is almost always one row).
function waitingRows(h) {
  if (h?.status !== 'needs-you') return [];
  // a project run waiting in the Projects view is not one of the loop's rows: it gets no badge here
  if (h.product) return [];
  const active = (state.model?.items ?? []).filter((i) => i.status === 'active');
  const said = JSON.stringify([h.reason, h.detail, h.text, h.questions]);
  const named = active.filter((i) => [i.ticket, i.subtask].some((k) => k && new RegExp(`\\b${k}\\b`).test(said)));
  return (named.length ? named : active).map((i) => i.id);
}

// Allow is offered for the coordinator's own folder only, and only while Claude Code's record does not trust it yet
// (Test Lab decides which: a folder this start needs, found by the check or named by Claude Code when it refused)
const canAllow = (h) => h?.problem?.kind === 'trust' && !!h.problem.allow;
// Test Lab's own question; Allow has Test Lab record the person's OK in Claude Code's settings, for that folder only
// The folder the question is about, as it is known now
const allowFolder = () => { const pb = chat.health?.problem; return (pb?.allow ? pb.folder : chat.health?.workspace) ?? null; };
let allowAsked = null; // the open question (icons.js): Esc is Not now, but not while the OK is being recorded
function renderAllow() {
  let el = $('#coord-dialog');
  if (!chat.allow) { el?.remove(); allowAsked?.close(); allowAsked = null; return; }
  const fresh = !el; if (!el) { el = document.createElement('div'); el.id = 'coord-dialog'; document.body.appendChild(el); }
  const a = chat.allow; const pb = chat.health?.problem;
  const dir = (pb?.allow ? pb.shownAt ?? pb.folder : null) ?? chat.health?.workspaceShown ?? chat.health?.workspace ?? '';
  const asked = allowFolder(); a.of = asked;
  el.innerHTML = `<div class="cd-box" role="dialog" aria-modal="true"><h3>Let the coordinator work in this folder?</h3>
    <code class="cd-path">${esc(dir)}</code>${asked && dir !== asked ? `<p class="dim">The coordinator works in ${esc(asked)}, inside that git checkout; Claude Code keeps its trust at the checkout's root.</p>` : ''}
    <p class="dim">The coordinator runs here, and Claude Code has not been told yet that you trust this folder. Trusting it lets Claude Code sessions read and act on files in it. On Allow, Test Lab records your OK in Claude Code's settings for this folder only, after keeping a copy of those settings.</p>
    ${a.moved ? `<div class="g warn cd-err" role="alert">The coordinator's folder changed while this was open, and nothing was recorded. It would work in the folder above now.</div>` : ''}
    ${a.error ? `<div class="g fail cd-err">${esc(a.error)} Press try again, or Not now.</div>` : ''}
    <div class="frow2"><span class="grow"></span><button class="btn" data-chat="not-now" ${a.busy ? 'disabled' : ''}>Not now</button><button class="btn primary" data-chat="allow" ${a.busy ? 'disabled' : ''}>${a.busy ? 'recording…' : a.error ? 'try again' : 'Allow'}</button></div></div>`;
  if (fresh) allowAsked = openQuestion({ root: el, box: () => el.querySelector('.cd-box'), leave: () => { if (!chat.allow?.busy) el.querySelector('[data-chat=not-now]').click(); }, safe: '[data-chat=not-now]' }); else allowAsked?.back();
}
// The coordinator's folder changed under the open question (a project added, removed or moved): it asks about the new one,
// with the keyboard on the safe answer again; when there is nothing left to ask, it goes.
function allowFits() {
  if (redrawLater('allow', allowFits)) return; if (!chat.allow || chat.allow.busy || !chat.health || allowFolder() === chat.allow.of) return;
  if (!allowFolder() || (!canAllow(chat.health) && chat.health.workspaceTrusted)) { chat.allow = null; renderAllow(); return; }
  chat.allow = { busy: false, error: null, moved: true }; renderAllow(); document.querySelector('#coord-dialog [data-chat=not-now]')?.focus();
}
const panelSays = () => { const h = ownOf(chat.health); return JSON.stringify([coordWord(), needsLine(h), h?.mode ?? null]); };
// What an action came to. It is about the coordinator as it was then: gone when it starts or stops later
// (unsure: refused because Claude Code's list left it out; that is over as soon as the list can be read again)
const noteCoord = (text, unsure = false) => { chat.togNote = text ?? null; chat.noteNew = !!text; chat.noteUnsure = unsure; };
async function refreshHealth() {
  const before = `${chat.health?.status}|${chat.health?.mode}|${!!chat.health?.coordinator}`; const book = chat.health?.handbook ?? null; const said = panelSays();
  const down = coordStopped(); chat.health = await window.lab.loopStatus(); if (down !== coordStopped() && chat.togNote && !chat.noteNew) chat.togNote = null; chat.noteNew = false;
  if (chat.noteUnsure && !chat.health?.unlisted) { chat.noteUnsure = false; if (chat.togNote) { chat.togNote = null; if (chat.open) renderChat(); } }
  // the open panel says what the pill says: a question that came or went is drawn at once
  if (chat.open && (book !== (chat.health?.handbook ?? null) || said !== panelSays())) renderChat();
  // an open Settings page too, with the list of sessions there: read again while it is on the screen
  const list = chat.sessions; if (list && typeof sheet !== 'undefined' && sheet.mode === 'settings') { const now = await window.lab.coordinatorSessions().catch(() => null); if (now && chat.sessions === list) chat.sessions = now; }
  allowFits(); drawCoordinator(); if (typeof onCoordHealth === 'function') onCoordHealth();
  if (before !== `${chat.health?.status}|${chat.health?.mode}|${!!chat.health?.coordinator}` && state.model && typeof renderLoop === 'function') renderLoop();
  const waiting = waitingRows(chat.health);
  if (waiting.join() !== (state.waiting ?? []).join()) { state.waiting = waiting; if (typeof renderList === 'function') renderList(); }
  renderPill(); drawCoordinator();
}
// the coordinator's pill in the header
function renderPill() {
  const pill = $('#health');
  if (pill) {
    const h = chat.health; const w = coordWord(h);
    // the coordinator's pill: running / needs you / stopped; no coordinator session, no pill (the status line says the rest)
    const was = `${pill.hidden}${pill.textContent}`; pill.hidden = !w; if (w) { pill.className = `pill ${w[0]}`; { const cut = w[1].indexOf('coordinator') + 'coordinator'.length; const all = document.createElement('span'); const more = document.createElement('span'); more.className = 'xtra'; more.textContent = w[1].slice(cut); all.append(w[1].slice(0, cut), more); if (pill.innerHTML !== all.outerHTML) pill.replaceChildren(all); /* (new only when it says something else: a press during a look at the coordinator would hit a word that is gone, and be lost) */ /* one run of text, so the space between its words stays */ } pill.title = needsLine(ownOf(h)) || (h.reason ?? ''); }
    if (was !== `${pill.hidden}${pill.textContent}` && typeof renderStatus === 'function') { const st = $('#status'); if (st) st.dataset.html = ''; renderStatus(); } // the status line refits
  }
}

// The console drawer: the coordinator session's own terminal (Claude Code's TUI) and nothing else, under an
// icon-only header. Stopped: the kept scrollback and a Start bar naming the command Test Lab would run.
const jobNow = () => chat.health?.coordinator?.job ?? chat.co?.coordinator?.job ?? null; const hasJob = () => !!jobNow();
const ownOf = (h) => (h?.own ? { ...h, ...h.own, product: null } : h); // the coordinator's own status, not a project's
const coordStopped = () => ownOf(chat.health)?.status === 'down';
// what the person asked of it and Claude Code is still at (chat.acting): said by the pill, and its buttons wait
// (own.stopping: a stop from before Test Lab was closed, which it asks for again)
const DOING = { stop: 'stopping…', restart: 'restarting…', start: 'starting…' }; const doing = () => DOING[chat.acting] ?? (chat.health?.own?.stopping ? DOING.stop : chat.health?.own?.oldStop ? (coordStopped() ? DOING.start : DOING.restart) : null);
function coordWord(hh = chat.health) {
  const h = ownOf(hh);
  if (!h || !hasJob()) return null;
  if (hh === chat.health && doing()) return ['down', `○ coordinator ${doing()}`];
  if (h.status === 'needs-you' && !h.product) { const n = h.questions?.length || 1; return ['need', `● coordinator: ${n} question${n === 1 ? '' : 's'}`]; }
  if (h.problem && h.status === 'down') return ['stale', `△ coordinator ${h.coordinatorLabel ?? h.label}`];
  if (h.status === 'down' && h.missing) return ['stale', `△ coordinator ${h.label}`]; // (it may still run)
  if (h.status === 'down') return ['down', h.starting ? '○ coordinator starting' : '○ coordinator stopped'];
  if (h.status === 'stale') return ['stale', `△ coordinator ${h.label}`];
  return ['ok', '● coordinator running'];
}
// what the coordinator is waiting for, in its own words (the session's "needs", or its question), on one line
const needsLine = (h) => (h?.status === 'needs-you' && !h.product ? String(h.questions?.[0]?.question ?? h.reason ?? '').replace(/\s+/g, ' ').trim() : '');
function renderChat() {
  const el = $('#chat');
  document.body.classList.toggle('has-chat', chat.open);
  if (chat.open && !hasJob()) chat.open = false; // no coordinator session: no console
  if (!chat.open) { el.hidden = true; layoutDock(); placeConsole(); return; }
  if (redrawLater('chat', renderChat)) return; // (news of the session or a file while a button here is held down: drawn anew, it lost the press)
  el.hidden = false;
  const h = ownOf(chat.health); const co = chat.health?.coordinator ?? chat.co?.coordinator;
  const stopped = coordStopped(); const w = coordWord();
  // one word about its state: not "ready" beside a question it is asking
  const modeText = !h || stopped || doing() || h.status === 'needs-you' ? '' : h.status === 'stale' ? ` · ${h.label}` : h.mode === 'watching' ? ' · watching Jira' : ' · ready';
  el.classList.add('wide');
  applyPanelWidth(el); layoutDock();
  const wait = chat.acting || doing() ? ' disabled' : ''; // Claude Code can take a while: what was pressed is not to be pressed again
  const start = !stopped ? '' : `<div class="c-start">${ibtn('play', h.problem ? 'Try starting it again' : 'Start: continue its conversation', `data-chat="${h.problem ? 'retry' : 'start'}"${wait}`, 'primary big')}<div class="c-start-t"><div>${chat.health?.own?.oldStop ? `<b role="status">Waiting for an earlier stop to end</b> <span class="dim">· ${esc(co?.name ?? 'QA Loop')} starts after that, in half a minute at most</span>` : doing() === DOING.start ? `<b role="status">${esc(co?.name ?? 'QA Loop')} is starting</b> <span class="dim">· its conversation is kept</span>` : `<b>${esc(co?.name ?? 'QA Loop')} is ${h.problem ? 'not running' : h.missing ? esc(h.label) : 'stopped'}</b> <span class="dim">· ${esc(h.problem ? h.problem.why : h.stoppedByUser ? 'you stopped it · its conversation is kept' : (h.reason ?? 'its conversation is kept'))}</span>`}</div>${chat.startInfo?.command && !h.missing /* (typed while it runs, that opens a second one) */ ? `<code>${esc(chat.startInfo.command)}</code>` : ''}</div></div>`;
  holdScroll(el, () => {
  // the head's first row never wraps (a button on a row of its own made the head taller and moved the console): the
  // state gives way first, cut with "…" and whole in its tooltip; the session's name has the second row
  el.innerHTML = `<div class="c-head"><div class="c-row"><b>Coordinator</b>${w ? `<span class="pill ${w[0]}" title="${esc(w[1])}">${esc(w[1])}</span>` : ''}<span class="grow"></span>
      ${stopped ? '' : ibtn('popout', 'Open in its own window', 'data-chat="popout"')}${stopped ? '' : ibtn('restart', 'Restart coordinator', `data-chat="restart"${wait}`)}${stopped ? '' : ibtn('stop', 'Stop coordinator', `data-chat="stop"${wait}`, 'danger')}${ibtn('close', 'Close the panel (the session keeps running)', 'data-chat="close"')}</div>
      <span class="dim c-sub" title="${esc(co?.name ?? 'QA Loop')} · Claude Code session ${esc(co?.job ?? '')}">${esc(co?.name ?? 'QA Loop')} · Claude Code session ${esc(co?.job ?? '')}${modeText}</span></div>
    <div class="c-edge" data-resize="width" title="Drag to resize the panel · double-click to reset"></div>
    ${needsLine(h) ? `<div class="c-needs" title="${esc(needsLine(h))}"><b class="k">The coordinator asks:</b> ${esc(needsLine(h))}</div>` : ''}${chat.health?.handbook ? `<div class="c-note dim" id="coord-handbook">${esc(chat.health.handbook)}</div>` : ''}${!stopped && chat.health?.own?.oldStop ? `<div class="c-note dim" id="coord-old-stop" role="status"><b>Waiting for an earlier stop to end</b> · ${esc(co?.name ?? 'QA Loop')} restarts after that, in half a minute at most</div>` : chat.togNote ? `<div class="c-note dim">${esc(chat.togNote)}</div>` : chat.health?.own?.goesOn ? `<div class="c-note dim" id="coord-goes-on" role="status">${esc(chat.health.own.goesOn)}</div>` : ''}<div class="c-log con"></div>${start || `<div class="c-hint dim" id="c-ask">Ask me how the testing is going, or why something waits.</div><div class="c-hint dim" id="c-keys">${keysSay()}</div>`}`;
  });
  placeConsole();
  if (stopped && !chat.startInfo) window.lab.loopStartInfo().then((i) => { chat.startInfo = i; if (chat.open) renderChat(); });
  // (every redraw comes by here, also one for a file that changed: a terminal the person left stays closed, or what they type goes to the session again)
  if (stopped) con.left = null;
  if (!stopped && !chat.acting && !doing() && !chat.ending && !con.attached && !con.opening && con.term && !(con.left && con.left === jobNow())) attachConsole();
}

/* Resizing: the panel's width (dragging its left edge) and the banner's height (dragging the line under it). The
   console below takes what is left. Sizes are remembered; a double-click resets one. */
const SIZE_KEY = 'testlab.chat.sizes';
const sizes = (() => { try { return JSON.parse(localStorage.getItem(SIZE_KEY)) ?? {}; } catch { return {}; } })();
const saveSizes = () => { try { localStorage.setItem(SIZE_KEY, JSON.stringify(sizes)); } catch { /* storage full or off */ } };
// The panel is a column beside the page where both fit (the page reflows, nothing is covered); in a narrower window
// it lies over the page's right side and leaves its left (the back button, a list's first columns) in reach.
const DOCK_MIN = 1200; const PAGE_MIN = 640; const OVER_LEFT = 360;
const docks = () => window.innerWidth >= DOCK_MIN;
const widthKey = () => (docks() ? 'widthDock' : 'widthWide');
const panelWidth = () => { const most = Math.max(380, window.innerWidth - (docks() ? PAGE_MIN : OVER_LEFT)); return Math.round(Math.min(sizes[widthKey()] || (docks() ? Math.min(560, Math.round(window.innerWidth * 0.4)) : 640), most)); };
function layoutDock() {
  const on = chat.open && docks();
  document.body.classList.toggle('docked', on);
  document.documentElement.style.setProperty('--dock', on ? `${panelWidth()}px` : '0px');
  if (typeof placeSessionTerm === 'function') placeSessionTerm();
  if (typeof fitHeader === 'function') fitHeader();
}
window.addEventListener('resize', () => { if (chat.open) { applyPanelWidth($('#chat')); layoutDock(); placeConsole(); } else if (docks()) panelByDefault(); }); // (a window made wide enough: the panel that waited opens beside the page)
function sizeStyle(part) { const h = sizes[part]; return h ? `style="height:${h}px;max-height:none;overflow-y:auto;flex-shrink:0"` : ''; }
function applyPanelWidth(el) { el.style.width = `${panelWidth()}px`; }
document.addEventListener('mousedown', (e) => {
  const handle = e.target.closest?.('#chat [data-resize]'); if (!handle || e.button !== 0) return;
  e.preventDefault();
  const panel = $('#chat'); const part = handle.dataset.resize;
  const box = part === 'width' ? panel : handle.previousElementSibling;
  if (!box) return;
  const start = { x: e.clientX, y: e.clientY, w: panel.getBoundingClientRect().width, h: box.getBoundingClientRect().height };
  document.body.classList.add(part === 'width' ? 'resizing-x' : 'resizing-y');
  const move = (ev) => {
    if (part === 'width') { const w = Math.max(380, Math.min(window.innerWidth - (docks() ? PAGE_MIN : OVER_LEFT), start.w + (start.x - ev.clientX))); panel.style.width = `${w}px`; sizes[widthKey()] = Math.round(w); layoutDock(); }
    else {
      // leave the log or console at least 120px
      const room = panel.getBoundingClientRect().height - 160;
      const h = Math.max(36, Math.min(room, start.h + (ev.clientY - start.y)));
      Object.assign(box.style, { height: `${h}px`, maxHeight: 'none', overflowY: 'auto', flexShrink: '0' }); sizes[part] = Math.round(h);
    }
    placeConsole();
  };
  const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); document.body.classList.remove('resizing-x', 'resizing-y'); saveSizes(); placeConsole(); };
  document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
});
document.addEventListener('dblclick', (e) => {
  const handle = e.target.closest?.('#chat [data-resize]'); if (!handle) return;
  const part = handle.dataset.resize; delete sizes[part === 'width' ? widthKey() : part]; saveSizes(); renderChat();
});

async function refreshCo() { chat.co = await window.lab.coordination(); }
const PANEL_KEY = 'testlab.coordPanel';
const rememberPanel = (open) => { try { localStorage.setItem(PANEL_KEY, open ? 'open' : 'closed'); } catch { /* storage off */ } };
// quiet: opened by Test Lab itself (at start), so it does not take the keyboard from where the person is
async function openChat({ quiet = false } = {}) {
  // already open (it is by default): asked for again, the keyboard goes to the coordinator's console
  if (chat.open && !quiet) { chat.quiet = false; rememberPanel(true); if (con.attached) termFocus(con.term); else { con.left = null; askFor(); renderChat(); } return true; }
  if (!quiet) askFor(); // (before the coordinator is looked up: that can take as long)
  await Promise.all([refreshCo(), refreshHealth()]); if (!hasJob()) { con.asked = false; return false; } chat.quiet = quiet; chat.open = true; con.left = null; if (!quiet) rememberPanel(true); renderChat(); return true;
}
// The coordinator is where the owner checks how the testing goes: once there is one, its panel is open unless the
// owner closed it (remembered).
async function panelByDefault() {
  if (chat.byDefault || chat.open) return;
  if (!hasJob()) { await Promise.all([refreshCo(), refreshHealth()]); if (!hasJob()) return; }
  if (chat.health?.panelDefault === false) { chat.byDefault = true; return; } // the window checks open it themselves
  if (!docks()) return; // a narrow window: it would lie over the page, so it waits until it is asked for (or the window is wider)
  chat.byDefault = true;
  let was = null; try { was = localStorage.getItem(PANEL_KEY); } catch { /* storage off */ }
  if (was !== 'closed' && !chat.open && !(await openChat({ quiet: true }))) chat.byDefault = false; // (the coordinator was not listed for a moment: tried again at the next look)
}
// asked: the panel was asked for, and the keyboard is meant for its terminal once that is there. Not when the person went on
// elsewhere meanwhile, by a press or a key that moves on the page (elsewhere): then it does not take the keyboard from there.
// (a redraw that gives the focus back is not the person)
const wentOn = (e) => { if (con.asked && !e.target?.closest?.('#chat, #chat-console')) { con.asked = false; con.elsewhere = true; } };
window.addEventListener('pointerdown', wentOn, true);
window.addEventListener('keydown', (e) => { if (/^(?:Tab|Escape|Arrow.*|Page.*|Home|End)$/.test(e.key)) wentOn(e); }, true);
const askFor = () => { con.asked = true; con.elsewhere = false; };
// an overlaid panel makes room when the person goes to a ticket or a session (it is not remembered as closed)
function panelGivesWay() { if (chat.open && !docks()) closeChat({ remember: false }); }
function closeChat({ remember = true } = {}) { const had = !!document.activeElement?.closest?.('#chat, #chat-console'); if (remember) rememberPanel(false); chat.open = false; chat.act = null; chat.startInfo = null; con.tries = 0; if (con.attached) detachConsole(); renderChat(); if (had) $('#health')?.focus({ preventScroll: true }); } // (what opens it again)

document.addEventListener('keydown', (e) => {
  if (inTerm(e.target)) return; // a terminal gets every key: Esc there belongs to its session
  // Esc closes a panel that lies over the page; one docked beside it is part of the page, and Esc there is the page's
  // own (the search box, a dialog, back from a session). Inside the panel Esc closes it either way.
  if (e.key === 'Escape' && chat.open && !sheet.mode && !state.viewer && !document.querySelector('#overlay .dialog') && (!docks() || e.target.closest?.('#chat, #chat-console'))) { e.preventDefault(); e.stopPropagation(); closeChat(); }
}, true);
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('[data-chat]');
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const act = b.dataset.chat;
  if (act === 'close') closeChat();
  else if (act === 'attach') { con.tries = 0; chat.quiet = false; askFor(); attachConsole(); } // (asked for: the keyboard goes to it)
  else if (act === 'allow-ask') { chat.allow = { busy: false, error: null }; renderAllow(); }
  else if (act === 'not-now') { chat.allow = null; renderAllow(); await window.lab.coordinatorNotNow(); }
  else if (act === 'allow') {
    const of = chat.allow?.of; chat.allow = { busy: true, error: null }; renderAllow();
    const r = await window.lab.coordinatorAllow(of);
    if (r.changed) { chat.allow = { busy: false, error: null, of }; await refreshHealth(); if (chat.allow && !chat.allow.moved) renderAllow(); return; }
    chat.allow = r.ok ? null : { busy: false, error: r.error }; renderAllow();
    await Promise.all([refreshCo(), refreshHealth()]); if (chat.open) renderChat();
  }
  else if (act === 'retry') {
    if (chat.acting) return; chat.acting = 'start'; chat.togNote = null; drawActing();
    try { await window.lab.coordinatorRetry(); await Promise.all([refreshCo(), refreshHealth()]); } finally { chat.acting = false; drawActing(); }
  }
  else if (act === 'detach') detachConsole();
  else if (act === 'redraw') redrawConsole();
  else if (act === 'open-project') { if (typeof openProjectTicket === 'function') openProjectTicket(b.dataset.pid, b.dataset.key || null); }
  else if (act === 'stop' || act === 'restart' || act === 'start') coordControl(act);
  else if (act === 'popout') {
    // one attach per session: the panel lets go before the terminal window attaches
    if (con.attached) await detachConsole();
    const r = await window.lab.consolePopout();
    noteCoord(r.ok ? null : `Not opened: ${r.error}`); // (the panel closes, and is attached again when it is opened: nothing to say)
    if (r.ok) chat.open = false; renderChat();
  }
  else if (act === 'keep') {
    const on = b.dataset.on === '1';
    const was = chat.acting; chat.acting ||= true; chat.togNote = null; renderChat();
    const r = await window.lab.coordinatorKeep(on);
    if (!was) chat.acting = false; // (a stop that Claude Code is still at goes on)
    noteCoord(r.ok ? r.note : `Not switched: ${r.error}`);
    await Promise.all([refreshCo(), refreshHealth()]); renderChat(); if (typeof sheet !== 'undefined' && sheet.mode === 'settings') renderSheet();
  }
  else if (act === 'sessions') { chat.sessions = chat.sessions ? null : await window.lab.coordinatorSessions(); renderSheet(); }
  else if (act === 'attach-session' || act === 'own-session') {
    if (chat.acting) return; chat.acting = act; chat.actingOn = b.dataset.job ?? null; drawActing();
    const r = act === 'own-session' ? await window.lab.coordinatorOwn().catch(broke) : await window.lab.coordinatorAttach(b.dataset.job).catch(broke);
    noteCoord(r.ok ? r.note : `Not changed: ${r.error}`); if (r.ok) { chat.sessions = null; chat.startInfo = null; con.attached = false; con.left = null; }
    try { await Promise.all([refreshCo(), refreshHealth(), loadStatus()]); } finally { chat.acting = false; drawActing(); } if (studio.open) renderStudio(); else renderStatus(); // (the switch in the header may stand for that session now)
    if (chat.open) renderChat(); if (sheet.mode === 'settings') renderSheet();
  }
  else if (act === 'open-console') { if (sheet.mode && !await leaveSheet()) return; openCoordinator(); }
});


// the terminal's own buttons sit outside #chat
window.lab.onLoopHealth(async () => { await refreshHealth(); if (chat.open) { renderChat(); consoleBar(); } });
window.lab.onOpenLoop(async () => { await refreshHealth(); openCoordinator(); });
setInterval(() => { const was = coordStopped(); refreshHealth().then(() => { if (chat.open && was !== coordStopped()) renderChat(); panelByDefault(); }); }, 8000);
setTimeout(panelByDefault, 1200);
refreshHealth();
window.addEventListener('resize', () => placeConsole());
