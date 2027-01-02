// Test Lab: a desktop window onto the QA loop's files.
// It never writes under .achilles/. It writes only what the Settings screen saves (the workflow's
// own env files), and its only network use is optional read-only Jira lookups for ticket titles.
const { app, BrowserWindow, Menu, Notification, dialog, ipcMain, protocol, safeStorage, shell } = require('electron');
const { setupProduct } = require('./product');
const shared = require('./coordination-files');
const { permissionText } = require('./product/projects');
const fs = require('node:fs');
const path = require('node:path');
const { pkgDir } = require('./pkgdir');
const { launchWith, cmdSplits } = require('./winbin');
const { Readable } = require('node:stream');
const { recordRoots } = require('./checkout');
const { buildModel, emptyModel, ticketDetail, publicModel, loadSettings } = require('./indexer');
const { mayOpen, NOT_OPENED } = require('./open-file'); const { webAddress } = require('../renderer/web-address.js');
const settings = require('./settings');
const { createJira } = require('./jira');
const { readSteps } = require('./trace');
const { coordination, sessions: allSessions, ticketSessions, forceCoordinator, rememberIn, remember, sessionsHome } = require('./coordination');
const coord = require('./coordinator'); const { isFull } = require('./full-path');
const handbooks = require('./handbook'); // the coordinator's handbook, copied beside its files
const legacy = require('./legacy');
const { ticketReach } = require('./product/ticket');
const os = require('node:os');
const loop = require('./loop'); const { wholeSigns } = require('./text-file'); const { claudeConfigFile } = require('./claude-home');

app.setName('Test Lab');
if (!app.isPackaged && process.env.TEST_LAB_USERDATA) app.setPath('userData', process.env.TEST_LAB_USERDATA);
// Before anything reads or writes the data folder: a test launch without its own data folder does not start, and only
// one Test Lab runs per data folder (the lock is the data folder's own, so test copies with theirs still run). A second
// launch on the same folder brings the running one's window to the front and quits.
{
  const guard = require('./guard');
  const refusal = guard.startRefusal({ env: process.env, packaged: app.isPackaged, bundleId: guard.bundleIdOf(process.execPath) });
  if (refusal) { console.error(`Test Lab: ${refusal}`); process.exit(3); }
  if (!app.requestSingleInstanceLock()) { console.error('Test Lab is already running with this data folder; its window was brought to the front.'); process.exit(0); }
  app.on('second-instance', () => {
    global.testLabSecondLaunches = (global.testLabSecondLaunches ?? 0) + 1;
    const w = BrowserWindow.getAllWindows()[0];
    if (!w) return;
    if (w.isMinimized()) w.restore();
    if (!(!app.isPackaged && process.env.TEST_LAB_HARNESS)) { w.show(); w.focus(); }
  });
}

const RENDERER = path.join(__dirname, '..', 'renderer');
const VENDOR = {
  '/vendor/marked.js': () => path.join(pkgDir('marked'), 'lib', 'marked.umd.js'),
  '/vendor/purify.js': () => path.join(pkgDir('dompurify'), 'dist', 'purify.min.js'),
  '/vendor/xterm.js': () => path.join(pkgDir('@xterm/xterm'), 'lib', 'xterm.js'),
  '/vendor/xterm.css': () => path.join(pkgDir('@xterm/xterm'), 'css', 'xterm.css'),
  '/vendor/xterm-fit.js': () => path.join(pkgDir('@xterm/addon-fit'), 'lib', 'addon-fit.js'),
};
const MIME = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
};
const mime = (p) => MIME[path.extname(p).slice(1).toLowerCase()] ?? 'application/octet-stream';

protocol.registerSchemesAsPrivileged([
  { scheme: 'lab', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

let win = null;
let product = null;
let model = null;
let digest = '';
let jira = null;

// A window started from the Finder or Start menu gets a short PATH, so the usual install places are checked too.
function findBin(name, override) {
  if (!app.isPackaged && override) return override; // tests point this at a stand-in
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', ''] : ['']; // a native .exe before an npm shim
  const dirs = [...(process.env.PATH ?? '').split(path.delimiter), path.join(os.homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.npm-global', 'bin')];
  for (const d of dirs) for (const e of exts) { const p = path.join(d, name + e); try { if (d && fs.statSync(p).isFile()) return p; } catch { /* next */ } }
  return name;
}

// The loop's own terminal, inside the window: `claude attach <id>` in a pseudo-terminal. This is the one channel
// that carries the person's authority (answers, approvals, instructions). The command is fixed here; the window
// can only send keystrokes to it, never choose what runs.
let term = null;
function loadPty() {
  // Loaded by its ordinary path: in the packaged app node-pty finds its own unpacked helper from there.
  const dir = pkgDir('node-pty');
  if (process.platform !== 'win32') {
    // installs that skip package scripts leave the helper without its execute bit
    for (const arch of ['arm64', 'x64']) { try { fs.chmodSync(path.join(dir, 'prebuilds', `darwin-${arch}`, 'spawn-helper'), 0o755); } catch { /* another platform */ } }
  }
  return require('node-pty');
}
// A tester session's terminal, in the Sessions view: the same `claude attach`, for a session Test Lab started for a
// ticket's run. The window names it by Test Lab's key for the run; the job to attach is looked up here, from the
// project's own run records, and only while Test Lab is watching that session. What it prints passes the project's
// mask chunk by chunk (a secret split across two chunks, or one the session's own screen redraws, can still show).
const sessionTerms = new Map(); // key -> { pty, job }
// A pty is let go of in this order: its listeners first (a callback that fires while the app is quitting aborts the
// process), then the process. What is typed or pasted goes in small pieces, each after the one before: a large paste
// written in one piece is dropped by the pty.
function dropPty(t) { if (!t) return; t.queue = ''; t.gone?.(); clearTimeout(t.pump); for (const s of t.subs ?? []) { try { s.dispose(); } catch { /* gone */ } } t.subs = []; const c = closePty(t.pty); closing.add(c); c.finally(() => closing.delete(c)); }
const closing = new Set(); const { closePty, guardPty, readPty, lives } = require('./closepty'); // terminals on their way out (on Windows that takes a moment, and never this thread)
// (a terminal is opened once those have closed: node-pty's list has no lock, and one that ends just then can spoil the opening)
const quiet = async (asked) => { const x = await asked; await Promise.race([Promise.all([...closing]), new Promise((r) => setTimeout(r, 2500))]); return x; };
const PASTE_PIECE = 2048; const PASTE_MAX = 4e6;
// A Windows console takes everything written to it at once, but hands it to the program key by key, some ten thousand
// characters a second; what it has not handed over yet is lost when the terminal is let go. So there a paste is written
// no faster than it arrives (what is still queued here is then what is really still to go), and the terminal is kept
// for a while after the last piece, longer after a longer paste.
const SLOW_PTY = process.platform === 'win32'; const PASTE_GAP_MS = SLOW_PTY ? 250 : 4;
if (!app.isPackaged && process.env.TEST_LAB_HARNESS) global.testLabTerminals = () => [...sessionTerms].map(([key, t]) => ({ key, taken: t.sent ?? 0, waiting: t.queue?.length ?? 0, socket: t.pty._agent?._inSocket?.writableLength ?? null })); // how far a paste is, for the window checks
const settleMs = (t) => (SLOW_PTY ? 3000 + Math.round((t.sent ?? 0) / 8) : 1500);
// Nothing typed or pasted is dropped without a word. A paste that comes while one is still being written is queued
// behind it. One that would take the queue over PASTE_MAX characters is not written at all, and `say` tells the
// window so (the line above the terminal). Leaving the terminal mid-paste does not cut it: see letGo.
const count = (n) => Number(n).toLocaleString('en-US');
// what became of a paste goes to the window that owns the terminal
const sayTo = (sender, channel, ...pre) => (text) => { try { if (!sender.isDestroyed()) sender.send(channel, ...pre, text); } catch { /* window gone */ } };
function feedPty(t, data, say = () => {}) {
  if (!t || typeof data !== 'string' || !data) return false;
  const waiting = t.queue?.length ?? 0;
  if (waiting + data.length > PASTE_MAX) { say(`Not pasted: ${count(data.length)} characters${waiting ? `, with ${count(waiting)} still being written,` : ''} is over what the terminal takes at once (${count(PASTE_MAX)} characters). Nothing of it was sent. Paste it in parts, or give the session a file to read.`); return false; }
  if (t.behind) say(`A paste from before is still being sent to this session (${count(t.behind().reduce((n, x) => n + (x.queue?.length ?? 0), 0))} characters to go). What you type or paste now follows it.`);
  else if (waiting && data.length > 1) say(`A paste is still being written (${count(waiting)} characters to go). This one, ${count(data.length)} characters, follows it.`);
  else if (data.length > 1) say(''); // a paste that goes through takes the line about an earlier one away
  if (!waiting) t.sent = 0;
  t.queue = (t.queue ?? '') + data; t.sent += data.length;
  const pump = () => {
    t.pump = null; if (!t.queue) return t.drained?.();
    const at = wholeSigns(t.queue, PASTE_PIECE);
    const piece = t.queue.slice(0, at); t.queue = t.queue.slice(at);
    try { t.pty.write(piece); } catch { const lost = t.queue.length + piece.length; t.queue = ''; say(`The terminal closed while a paste was being written: the last ${count(lost)} characters were not sent.`); return t.drained?.(); }
    if (t.queue) t.pump = setTimeout(pump, PASTE_GAP_MS); else t.drained?.();
  };
  t.go = pump; if (!t.pump && !t.behind) pump();
  return true;
}
// The person leaves a terminal (back to the list, another session, the panel closed) while a paste is still being
// written: the rest is written in the background, then the terminal is let go. The session got all of it.
function letGo(t, say = () => {}) {
  if (!t) return;
  if (!t.queue) return dropPty(t);
  t.done = new Promise((r) => { t.gone = r; });
  say(`A paste was still being written when you left: the last ${count(t.queue.length)} characters are being sent in the background. Nothing is cut.`);
  for (const s of t.subs ?? []) { try { s.dispose(); } catch { /* gone */ } } t.subs = [];
  // (the terminal is let go a moment after the last piece: `claude attach` still has to hand it to the session)
  leaving.add(t); t.drained = () => { t.drained = null; setTimeout(() => { leaving.delete(t); dropPty(t); }, settleMs(t)); };
  try { t.subs.push(t.pty.onExit(() => { leaving.delete(t); t.queue = ''; clearTimeout(t.pump); t.gone(); })); } catch { /* gone */ }
}
const leaving = new Set(); // terminals that finish a paste in the background; closed with the app
// A session opened again while its earlier terminal still finishes a paste: both write to the same session, so what is
// typed into the new one waits until that one has handed over its last piece, and nothing lands inside the paste.
function follow(t) {
  const before = [...leaving].filter((x) => x.job === t.job); if (!before.length) return;
  t.behind = () => before.filter((x) => leaving.has(x));
  Promise.all(before.map((x) => x.done)).then(() => { t.behind = null; if (t.queue && !t.pump) t.go(); });
}
// A quit while a paste is still being written cuts it: the terminals close with the app. It is not lost without a
// word. What was cut is put down (which terminal, how much), and said when that terminal is next opened.
const cutFile = () => path.join(app.getPath('userData'), 'pastes-cut.json');
function noteCutPastes() {
  const cut = [...(term ? [['console', term]] : []), ...sessionTerms, ...[...leaving].map((t) => [t.of, t])].filter(([k, t]) => k && t.queue).map(([key, t]) => ({ key, left: t.queue.length }));
  if (cut.length) { try { fs.writeFileSync(cutFile(), JSON.stringify(cut)); } catch { /* said nowhere then */ } }
}
function sayCutPaste(key, say) {
  let cut = []; try { cut = JSON.parse(fs.readFileSync(cutFile(), 'utf8')); } catch { return; }
  const mine = Array.isArray(cut) ? cut.filter((c) => c?.key === key) : []; if (!mine.length) return;
  const rest = cut.filter((c) => c?.key !== key); try { if (rest.length) fs.writeFileSync(cutFile(), JSON.stringify(rest)); else fs.rmSync(cutFile(), { force: true }); } catch { /* said again next time */ }
  say(`A paste here was cut when Test Lab quit: the last ${count(mine.reduce((n, c) => n + (Number(c.left) || 0), 0))} characters were not sent. Paste it again if it is still needed.`);
}
const { streamMask, projectDir } = require('./product/sessions');
// what a terminal shows: each piece with the secrets as they are now, looked up once for the piece
const masked = (m, out) => { if (!m) return out; const feed = streamMask(m.mask, m.tail, out); return (d) => { m.look(); feed(d); }; };
// the last line a terminal printed, for when it closes by itself (Claude Code's own error is the useful part)
const lastLine = (text) => String(text ?? '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b[\]P^_][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g, '').split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean).at(-1)?.slice(0, 240) ?? '';
function closeSession(key, { finish = false, say } = {}) { const t = sessionTerms.get(key); if (t) { sessionTerms.delete(key); t.of = key; if (finish) letGo(t, say); else dropPty(t); } }
const LEAVING = 'Test Lab is quitting.';
async function openSession(sender, key, { cols = 100, rows = 30 } = {}) {
  key = String(key ?? ''); closeSession(key);
  const s = product?.sessionFor(key);
  if (!s) return { ok: false, error: 'This session is not running. Continue it to talk to it.' };
  const list = await quiet(loop.listSessions(s.bin)); if (!list) return { ok: false, error: NO_LIST };
  if (!/^[a-f0-9]{6,12}$/.test(s.job) || !list.some((x) => x.id === s.job)) return { ok: false, error: 'Claude Code no longer lists this session.' };
  if (leavingApp) return { ok: false, error: LEAVING }; closeSession(key); // (opened twice, or a quit, while Claude Code was being asked: a terminal nobody closes keeps the app from ending)
  let pty;
  try { const l = launchWith(s.bin, ['attach', s.job]); pty = guardPty(loadPty().spawn(l.file, [...l.pre, 'attach', s.job], { name: 'xterm-256color', cols: Math.max(40, Math.min(300, cols | 0)), rows: Math.max(10, Math.min(120, rows | 0)), cwd: os.homedir(), env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' } })); }
  catch (err) { return { ok: false, error: `The terminal could not start: ${String(err.message ?? err).slice(0, 200)}` }; }
  const mine = { pty, job: s.job, tail: '', subs: [] };
  sessionTerms.set(key, mine); follow(mine);
  mine.subs.push(readPty(pty, masked(s.masking, (out) => { mine.tail = (mine.tail + out).slice(-2000); if (sessionTerms.get(key) === mine && !sender.isDestroyed()) sender.send('session-data', { key, data: out }); })));
  mine.subs.push(pty.onExit((x) => { if (sessionTerms.get(key) === mine) { sessionTerms.delete(key); clearTimeout(mine.pump); if (!sender.isDestroyed()) sender.send('session-exit', key, { code: x?.exitCode ?? null, last: lastLine(mine.tail) }); } }));
  setTimeout(() => sayCutPaste(key, sayTo(sender, 'session-note', key)), 300);
  return { ok: true, secrets: !!s.secrets };
}
const NO_LIST = 'Claude Code did not give its list of sessions, so the terminal was not opened. The session may still work.';
function closeConsole({ finish = false, say } = {}) { if (term) { const t = term; term = null; t.of = 'console'; if (finish) letGo(t, say); else dropPty(t); } }
async function openConsole(sender, { cols = 100, rows = 30 } = {}) {
  closeConsole();
  const co = coordination(model).coordinator;
  if (!co) return { ok: false, error: 'No coordinator session is running. The panel shows that session; a project\'s runs are followed and answered on their ticket in the Projects view.' };
  const claudeBin = findBin('claude', process.env.TEST_LAB_CLAUDE_BIN);
  const list = await quiet(loop.listSessions(claudeBin)); if (!list) return { ok: false, error: NO_LIST };
  if (!/^[a-f0-9]{6,12}$/.test(co.job) || !list.some((s) => s.id === co.job)) return { ok: false, error: 'The coordinator session is not in Claude Code\'s list of sessions' };
  if (leavingApp) return { ok: false, error: LEAVING }; closeConsole(); // (as above)
  let pty;
  try { const l = launchWith(claudeBin, ['attach', co.job]); pty = guardPty(loadPty().spawn(l.file, [...l.pre, 'attach', co.job], { name: 'xterm-256color', cols: Math.max(40, Math.min(300, cols | 0)), rows: Math.max(10, Math.min(120, rows | 0)), cwd: os.homedir(), env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' } })); }
  catch (err) { return { ok: false, error: `The terminal could not start: ${String(err.message ?? err).slice(0, 200)}` }; }
  const mine = { pty, job: co.job, subs: [] };
  term = mine; follow(mine);
  // the coordinator's terminal is masked like a tester's, with every project's secrets (it serves them all)
  const P = product?.pipeline;
  mine.subs.push(readPty(pty, masked(P?.terminalMask(), (out) => { if (term === mine && !sender.isDestroyed()) sender.send('console-data', out); })));
  mine.subs.push(pty.onExit(() => { if (term === mine) { term = null; clearTimeout(mine.pump); if (!sender.isDestroyed()) sender.send('console-exit'); } }));
  setTimeout(() => sayCutPaste('console', sayTo(sender, 'console-note')), 300);
  return { ok: true, job: co.job, name: co.name, secrets: !!P?.hasSecrets() };
}

// Tell the person when the loop stops needing no one: it went down, or it is waiting for an answer.
let lastHealth = null;
let needSince = 0; let needTold = false; // a wait is announced once it has lasted a minute
let notifier = null; // src/notify.js: one notification per event, per-kind switches in Settings
let coordWasUp = null; // the coordinator was running at the last check (to tell when it stops)
// In window checks notifications are recorded, never shown: a stand-in that says "shown" (or "failed" when
// TEST_LAB_NOTIFY_FAIL is set), kept in global.testLabNotifications for the harness to read and click.
function harnessNotification() {
  const { EventEmitter } = require('node:events');
  global.testLabNotifications = [];
  return class extends EventEmitter {
    static isSupported() { return true; }
    constructor(o) { super(); this.title = o.title; this.body = o.body; }
    show() { global.testLabNotifications.push(this); setTimeout(() => (process.env.TEST_LAB_NOTIFY_FAIL ? this.emit('failed', {}, process.env.TEST_LAB_NOTIFY_FAIL) : this.emit('show')), 50); }
  };
}
// Clicking a notification opens what it is about
function openTarget(target) {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  if (!HARNESS) { win.show(); win.focus(); }
  win.webContents.send('notification-open', target ?? {});
}
let running = null; // job ids Claude Code lists as live; null until first asked
let missing = null; // the coordinator's, when the list leaves it out and that is no proof that it ended (loop.js, seen): after a restart it was in no list yet
function loopStatus() {
  const co = coordination(model);
  const events = co.coordinator ? loop.transcript({ coordinator: co.coordinator }).events : [];
  const pr = prefs?.read() ?? {}; questionNow();
  let h = loop.health({ model, coordinator: co.coordinator, events, running, mode: coord.modeOf(pr, { coordinator: co.coordinator, asked }), seeWatcher: legacy.present });
  // what the coordinator's session asks is Claude Code's text too (a command line can quote a password): masked here,
  // before the panel, the header, the notification or the tray read it
  try { if (product?.pipeline?.maskAny) h = product.pipeline.maskAny(h); } catch { /* the product is not set up yet */ }
  if (startProblem?.kind === 'failed' && co.coordinator && h.status !== 'down') startProblem = null; // it runs after all: an old reason must not come back with its next end
  if (h.status === 'down' && oldStop) h = { ...h, label: 'starting', reason: 'Waiting for an earlier stop to end. The coordinator starts after that.' };
  else if (h.status === 'down' && pr.unread) h = { ...h, label: 'not started', reason: `Test Lab does not know whether you had stopped the coordinator: ${pr.unread}. So it did not start it. Start it when you want it.` };
  else if (h.status === 'down' && pr.stoppedByUser && !startProblem) h = { ...h, label: 'stopped by you', reason: 'You stopped the coordinator. Test Lab does not start it again until you start it (or switch "keep running" off and on).' };
  else if (h.status !== 'down' && coStop.wanted() && co.coordinator?.job === coStop.wanted().job) h = { ...h, reason: `You stopped the coordinator, and it goes on. ${coStop.wanted().error}` };
  else if (h.status === 'down' && ensuring) h = { ...h, label: 'starting', reason: 'Test Lab is starting the coordinator.' };
  else if (h.status === 'down' && startProblem) h = { ...h, label: startProblem.kind === 'trust' ? 'needs your OK' : 'could not start', reason: `${startProblem.why} ${startProblem.next}`, problem: startProblem };
  else if (h.stopped && missing === co.coordinator.job) h = { ...h, missing: true, label: 'not listed just now', reason: 'Claude Code\'s list leaves it out, and it may still run. Test Lab looks again by itself.' };
  else if (h.status === 'down' && pr.keepRunning && ensureWhy && !/^(running|starting|checking)/.test(ensureWhy)) h = { ...h, reason: `${h.reason} Test Lab did not start one: ${ensureWhy}.` };
  // A project's own runs (the Projects view) are a loop too: without a coordinator session, or when a run
  // waits for the person, they decide what the panel says, instead of "not running" over a run in progress.
  let p = null; try { p = productHealth(); } catch { /* the product is not set up yet */ }
  const pick = p && (p.status === 'needs-you' || h.status === 'down') ? p : h;
  // the coordinator's own problem (a folder to trust, a failed start) is kept whatever status is shown
  const problem = h.status === 'down' && startProblem ? startProblem : null;
  // the coordinator's own state, whatever the project's status shows (the console and its pill read this)
  // (with its own question: a run that waits has its own, on its ticket and under Sessions, and the two are never mixed)
  const own = { status: h.status, missing: !!h.missing, mode: h.mode, label: h.label, reason: h.reason, questions: h.questions ?? null, detail: h.detail ?? null, stopping: !!co.coordinator && coStop.at() === co.coordinator.job, oldStop, goesOn: h.status !== 'down' && co.coordinator?.job === coStop.wanted()?.job && coStop.wanted()?.refused ? `You stopped the coordinator, and it goes on. ${coStop.wanted().error}` : null };
  return { ...pick, own, problem, unlisted: !!unlisted && co.coordinator?.job === unlisted, beside: h.status === 'down' && !problem && !co.coordinator && pr.keepRunning && !pr.stoppedByUser ? ensureBeside : null, coordinatorLabel: problem ? h.label : null, coordinator: co.coordinator ? { name: co.coordinator.name, job: co.coordinator.job } : null, keepRunning: !!pr.keepRunning, panelDefault: !(HARNESS && process.env.TEST_LAB_PANEL_DEFAULT === '0'), watcher: co.coordinator?.owned === false && !!co.coordinator.watching && !!running?.has(co.coordinator.job), attached: co.coordinator?.owned === false, asked: asked && asked.job === co.coordinator?.job ? asked : null, ...(() => { const w = coordWorkspace(); return { workspace: w, workspaceTrusted: w ? coord.trusted(claudeConfig(), w) : false, workspaceShown: w ? coord.askedAt(w) : null, coordDir: w ? coord.coordDirFor(w) : null }; })(), handbook: co.coordinator?.owned === false ? null : handbookProblem, stoppedByUser: !!pr.stoppedByUser && !pr.unread, starting: ensuring, why: ensureWhy };
}
function productHealth() {
  if (!product) return null;
  const all = product.projects.all().projects ?? [];
  let watching = null;
  for (const proj of all) {
    const st = product.pipeline.glance(proj.id);
    const ref = { pid: proj.id, project: proj.name };
    if (st.active) {
      const key = st.active.key;
      // a tester that waits is answered in its own session's terminal: the coordinator panel only points there
      if (st.active.waiting) return { status: 'needs-you', label: 'needs you', reason: `${proj.name}: ${key} needs you. Open its session to answer it.`, questions: [{ question: String(st.active.waiting).slice(0, 400), options: [] }], product: { ...ref, key, runId: st.active.runId } };
      return { status: 'working', label: `running ${key}`, reason: `${proj.name} is testing ${key}.`, product: { ...ref, key } };
    }
    if (st.on && !st.auto && !watching) watching = { status: 'idle', label: `watching ${proj.name}`, reason: `${proj.name} checks Jira for tickets to test.`, product: ref };
  }
  return watching;
}
// what the coordinator asks for is taken within seconds, not at the next slow tick, whoever started it: one timer
let boxes = null; const watchBoxes = () => { boxes ??= setInterval(() => { takeProposals(); takeJiraRequests(); takeRunRequests(); }, 3000); };
// The coordinator the person stopped, and Claude Code did not: tried again at each look, until it has ended or is started again
const coStop = coord.createStop({ prefs: () => prefs, control: (job, coordinator) => loop.control({ action: 'stop', claudeBin: claudeBin(), job, coordinator }), ended: () => closeConsole() });
// what runs, by a list of Claude Code. The coordinator stays in it while a list that leaves it out is no proof (loop.js, seen)
const coordinatorMissed = (list) => { let c = null; try { c = coordination(model).coordinator; } catch { /* no model yet */ } return !!c && loop.seen(list, c.job, c) === 'doubt'; };
function nowRunning(list) { let c = null; try { c = coordination(model).coordinator; } catch { /* no model yet */ } const was = c && running?.get(c.job); running = new Map(list.map((x) => [x.id, x])); const doubt = !!c && loop.seen(list, c.job, c) === 'doubt'; if (was && doubt) running.set(c.job, was); missing = doubt && !was ? c.job : null; }
// A start or restart was refused because Claude Code's list left the coordinator out: looked again every few seconds, and
// the window is told once the list says what is there, so that "try again in a minute" does not outlive its reason
let unlisted = null; let unlistedLook = null;
function untilListed(job) {
  unlisted = job; clearTimeout(unlistedLook);
  unlistedLook = setTimeout(async () => {
    let list = null; try { list = await loop.listSessions(claudeBin()); } catch { /* the next look */ }
    if (unlisted !== job) return; let c = null; try { c = coordination(model).coordinator; } catch { /* no model yet */ }
    if (c?.job === job && (!list || loop.hidden(list, job) || loop.seen(list, job, c) === 'doubt')) return untilListed(job);
    unlisted = null; win?.webContents.send('loop-health');
  }, 5000);
}
async function watchHealth() {
  watchBoxes(); if (coStop.wanted() && !coStop.at()) { const asked = coStop.again(); win?.webContents.send('loop-health'); await asked; win?.webContents.send('loop-health'); } // (the panel says that it is being stopped, and what came of it)
  let list = null; const missed = missing; const stoppedBefore = !!prefs?.read().stoppedByUser; // (a stop while the list is asked for is newer than the list)
  try { list = await loop.listSessions(findBin('claude', process.env.TEST_LAB_CLAUDE_BIN)); if (list) nowRunning(list); if (list && coordinatorMissed(list)) list = null; } catch { /* keep the last answer */ }
  writeHolds(); writeSessionsCalm();
  takeProposals(); takeJiraRequests(); takeRunRequests();
  tellAuto();
  ensureCoordinator(list).catch(() => {});
  let h; try { h = loopStatus(); } catch { return; }
  const was = lastHealth; lastHealth = h.status;
  if ((was && was !== h.status) || missed !== missing) win?.webContents.send('loop-health');
  // the coordinator's own wait, whatever a project's run is doing: a run that waits is told by its pipeline, the
  // coordinator's question here, and neither hides the other
  const o = h.own ?? h;
  if (o.status !== 'needs-you') { needSince = 0; needTold = false; } else if (!needSince) needSince = Date.now();
  const tellNeed = o.status === 'needs-you' && !needTold && Date.now() - needSince >= ((HARNESS && Number(process.env.TEST_LAB_NEED_DELAY_MS)) || 55_000);
  if (tellNeed) needTold = true;
  // a project's events (questions, drafts, failed runs and posts) are told by its pipeline; here the loop and the coordinator
  if (tellNeed) notifier?.event({ kind: 'needs-you', id: `loop:${needSince}`, target: { screen: 'console' }, title: 'The coordinator needs your answer', body: o.questions?.[0]?.question ?? o.reason ?? '' });
  let co = null; try { co = coordination(model).coordinator; } catch { /* no model yet */ }
  const up = !!co && !!running?.has(co.job);
  // one started outside Test Lab was stopped here and runs again: somebody started it, so when it ends later that is not the person's stop.
  // (Test Lab's own keeps the stop: a list that lags right after it must not start it again)
  if (coordWasUp === false && up && co.owned === false && stoppedBefore) prefs.set({ stoppedByUser: false });
  // (coStop.wanted: the person's stop is on its way. It can have ended before Claude Code's answer is here, and only that answer writes stoppedByUser)
  if (coordWasUp && !up && !restarting && !coStop.wanted() && !prefs?.read().stoppedByUser) notifier?.event({ kind: 'coordinator', id: `stopped:${co?.job ?? ''}:${Date.now()}`, target: { screen: 'console' }, title: 'The coordinator stopped', body: co?.owned === false ? `${loop.called(co.name)} was started outside Test Lab, so Test Lab does not start it again. Start it from its panel.` : prefs?.read().keepRunning ? 'Test Lab is starting it again; its panel says how it goes.' : 'Keep running is off: start it from its panel.' });
  coordWasUp = up;
  if (startProblem && !up) notifier?.event({ kind: 'coordinator', id: `problem:${startProblem.kind}:${startProblem.folder ?? ''}:${startProblem.why}`, target: { screen: 'coordinator' }, title: startProblem.kind === 'trust' ? 'The coordinator needs your OK' : 'The coordinator could not start', body: startProblem.why });
}

// The persistent coordinator. By default Test Lab keeps one running: when none runs it continues the remembered one
// (with its conversation) or, on a machine without one, starts one in ready mode. It never fights the person: a
// coordinator they stopped from Test Lab stays stopped until they start it, and "keep running" switches all of it off.
// Test runs (TEST_LAB_HARNESS) only do this against a stand-in claude, never the real one.
let prefs = null; // coordinator-settings.json
let legacyCoordDir = null; // <data>/coordination: where the exchange files used to be; moved once into the workspace
let startProblem = null; // why the last start could not happen: { kind: 'trust' | 'failed', folder, why, next }
const claudeConfig = () => (!app.isPackaged && process.env.TEST_LAB_CLAUDE_CONFIG) || claudeConfigFile();
let ensuring = false; let ensureFailedAt = 0; let ensureWhy = null; let ensureBeside = null; /* the loops that are here already, so none is started */ let ensureKey = null; let continueFailed = null; // the job whose continue failed
// (and a window check that is not about the coordinator says so, so that none is started beside what it checks)
const AUTO_ALLOWED = () => !HARNESS || (!!process.env.TEST_LAB_CLAUDE_BIN && process.env.TEST_LAB_AUTO_COORDINATOR !== '0');
const claudeBin = () => findBin('claude', process.env.TEST_LAB_CLAUDE_BIN);
const loopWorkspace = () => loadSettings().workspace ?? model?.workspace ?? null;
// One coordinator in the checkout (or the active project's folder); the other projects' folders are passed to it.
// It runs in the folder that holds the projects, so the owner's project memory and CLAUDE.md apply (src/coordinator.js).
function coordinatorPlan() {
  const checkout = loopWorkspace();
  let folders = [];
  try { folders = (product?.projects.all().projects ?? []).map((x) => x.repo).filter((d) => isFull(d)); } catch { folders = []; }
  const pr = prefs.read();
  const cwd = coord.chooseFolder({ workspace: checkout, folders, home: os.homedir(), override: pr.folder ?? null });
  return { cwd, checkout, folders, heldFile: cwd ? heldPathOf(cwd) : null, mode: coord.modeOf(pr) };
}
// Test Lab and the coordinator exchange files in <workspace>/.testlab/coordination: inside the folder the coordinator
// runs in (the remembered one's own folder, else where Test Lab would start it), which Claude Code lets it use already.
const heldPathOf = (cwd) => path.join(coord.coordDirFor(cwd), 'held-by-projects.json');
function coordWorkspace() { let c = null; try { c = coordination(model).coordinator; } catch { /* no model yet */ } return c?.cwd ?? coordinatorPlan().cwd ?? null; }
// (null too while that folder is not there: nothing is written, or made, in its place)
const coordDir = () => { const w = coordWorkspace(); return w && coord.isFolder(w) ? coord.coordDirFor(w) : null; };
// created on demand (and the old data folder's files moved in, once)
// (w: the folder a session is about to start in, which is not the remembered one's when a new one starts elsewhere)
function ensureCoordDir(w = coordWorkspace()) { if (!w) return null; try { return coord.prepareCoordDir(w, { legacy: legacyCoordDir }); } catch { return null; } }
function migrateCoordDir() { if (legacyCoordDir && fs.existsSync(legacyCoordDir) && !fs.existsSync(path.join(legacyCoordDir, 'MOVED.txt'))) ensureCoordDir(); }
// a session started outside Test Lab goes on under its own instructions: no Test Lab prompt, no extra folders
// handbook: where this start has it, or null when it could not be put in place
const argsFor = (stopped, request = null, handbook = undefined, proof = null) => { if (stopped?.owned === false) return coord.continueOwnArgs(stopped); const plan = coordinatorPlan(); const cwd = stopped?.cwd ?? plan.cwd; return coord.startArgs({ stopped, ...plan, heldFile: heldPathOf(cwd), handbook: handbook === undefined && cwd ? handbooks.handbookAt(cwd) : handbook ?? null, request, proof, teamRules: (product?.projects.all().projects ?? []).some((p) => p.custom || p.customOpen) }); };
function writeHolds(w = coordWorkspace()) {
  const dir = w ? coord.coordDirFor(w) : null;
  if (!dir || !product) return;
  writePermissions(dir); if (fs.existsSync(dir)) shared.prepare(dir); // (the phones' command and rules, beside the leases)
  try {
    const holds = coord.projectHolds((product.projects.all().projects ?? []).map((x) => ({ name: x.name, status: product.pipeline.glance(x.id) })));
    const file = path.join(dir, 'held-by-projects.json');
    if (!holds.length && !fs.existsSync(file)) return; // nothing held: no folder needed yet
    if (ensureCoordDir(w)) coord.writeHolds(file, holds);
  } catch { /* next tick */ }
}
// What the owner allowed Test Lab to do on its own, beside the held tickets: a running coordinator reads it when it matters,
// so a switch changed in Settings reaches it at once.
function writePermissions(dir = coordDir()) {
  if (!dir || !product || !fs.existsSync(dir)) return;
  try { coord.writePermissions(dir, (product.projects.all().projects ?? []).map((x) => { const m = x.workflow.permissions; return { name: x.name, projectKey: x.jira.projectKey, text: permissionText(x), may: { defects: m.defects, comment: m.comment, move: m.move, pr: m.pr } }; })); } catch { /* next tick */ }
}
// The coordinator's handbook, made equal to the app's own right before a session that may load it runs (src/handbook.js).
// A failed copy never keeps the coordinator from starting: it works without it, and the panel, Projects and Settings say so.
let handbookProblem = null;
function prepareHandbook(cwd, { owned = true } = {}) {
  const book = handbooks.putHandbook(cwd); if (!owned) return book; // a session of the person's own is not told of it
  handbookProblem = book.ok ? null : `The coordinator works without its handbook: Test Lab could not put it in ${book.dir} (${book.error}). It can still tell you where the tickets stand; how Test Lab itself works, it may not know. Test Lab tries again the next time it starts the coordinator.`;
  if (handbookProblem) notifier?.event({ kind: 'coordinator', id: `handbook:${book.error}`, target: { screen: 'coordinator' }, title: 'The coordinator has no handbook', body: handbookProblem });
  return book;
}
// the sessions Test Lab started for tickets, in every project: none of them is a coordinator
const runJobs = () => product?.pipeline.runJobs() ?? [];
// Start (no coordinator) or continue (a stopped one). Shared by the button and the automatic start, so two never overlap.
// check: skip a start Claude Code's record says it would refuse. "try again" passes false: Claude Code itself decides.
const trustQuestion = (folder, ws, c, more = {}) => ({ ...coord.explainStart({ folder, workspace: ws, ...more }), allow: true, recordAt: coord.trustRecord(folder), shownAt: coord.askedAt(folder), start: { cwd: ws, job: c?.job ?? null } });
// The question about a folder is about the start it held up. The coordinator's folder follows the projects (one added,
// removed or moved changes it), so a question the start would not ask any more makes way for the one it would ask now.
// True when it changed. Read before the question is shown and before it is answered.
function questionNow() {
  const p = startProblem; if (p?.kind !== 'trust' || !p.start || ensuring) return false;
  let ws; let need; let c = null;
  try {
    if (p.start.job) { c = coordination(model).coordinator; if (c?.job !== p.start.job) c = null; }
    ws = c?.cwd ?? coordinatorPlan().cwd; if (!ws) { startProblem = null; return true; } // (no project left: nothing to start in)
    need = coord.foldersOf(argsFor(c), ws);
  } catch { return false; } // (not known just now: what was asked stays)
  if (coord.sameFolder(ws, p.start.cwd) && need.some((f) => coord.sameFolder(f, p.folder))) return false;
  const doubt = need.find((f) => !coord.trusted(claudeConfig(), f));
  startProblem = doubt ? trustQuestion(doubt, ws, c) : null; ensureFailedAt = 0; ensureKey = null; return true; // (none needed: the next look starts it)
}
// a start waits for a stop from before Test Lab was closed (src/stops.js): the panel says so
let oldStop = false; const onOldStop = () => { oldStop = true; win?.webContents.send('loop-health'); };
async function startCoordinator(c, request = null, { check = true } = {}) {
  await coStop.idle(); // (a stop that is still on its way would end the one started now)
  if (ensuring) return { ok: false, error: 'Test Lab is already starting the coordinator' };
  // a start in a folder Claude Code does not trust fails: say so, and let the owner answer Claude Code's prompt first
  const resumeIt = !!c?.sessionId;
  const plan = coordinatorPlan();
  writeSessions(resumeIt ? c.cwd : plan.cwd); // its files are there before it is, in the folder it will run in: what it reads first is real
  const need = coord.foldersOf(argsFor(resumeIt ? c : null, request), resumeIt ? c.cwd : plan.cwd);
  const doubt = check ? need.find((f) => !coord.trusted(claudeConfig(), f)) : null;
  const ws = resumeIt ? c.cwd : plan.cwd;
  if (ws && !coord.isFolder(ws)) return { ok: false, error: `The folder ${ws} does not exist, so the coordinator was not started. Put it back, or choose another one in Settings.` };
  if (doubt) { startProblem = trustQuestion(doubt, ws, resumeIt ? c : null); return { ok: false, trust: doubt, error: `${startProblem.why} ${startProblem.next}` }; }
  migrateCoordDir(); ensureCoordDir(ws); writeHolds(ws);
  const book = prepareHandbook(ws, { owned: c?.owned !== false });
  // something that is not the handbook stays where a session may have been told to load it from: that session is not
  // continued (what is there could be a program), a new one is started without it; one of the person's own is left alone
  if (!book.ok && book.left && resumeIt) {
    if (c.owned === false) return { ok: false, error: `${c.name ?? 'The session'} was not continued: something in ${book.dir} could not be removed (${book.error}), and it may load it. Remove that folder, then start it again.` };
    const r = await startCoordinator(null, request, { check });
    if (r.ok) handbookProblem = `Test Lab started a new conversation with the coordinator: something in ${book.dir} could not be removed (${book.error}), and the earlier one might have loaded it.${handbookProblem ? ' The new one works without its handbook.' : ''}`; return r;
  }
  ensuring = true; let handed = false; const proof = c?.owned === false ? null : proofsOf().next(); // one the person attached never gets one: what it asks for waits for their click
  try {
    const r = await loop.control({ action: 'start', onOldStop, claudeBin: claudeBin(), workspace: loopWorkspace(), cwd: coordinatorPlan().cwd, runs: runJobs(), job: c?.job ?? null, coordinator: c, args: (stopped) => { handed = true; return argsFor(stopped, request, book.ok ? book : null, proof?.value); } });
    if (r.ok && handed) proof?.keep(); // one that already ran keeps the proof it has
    if (r.ok && r.job && !c) remember({ job: r.job, name: coord.NAME }, { owned: true });
    if (r.ok) startProblem = null;
    else if (r.copy) {
      // it stays the coordinator, stopped. One the person attached has its Start button; "try again" is for Test Lab's own
      if (c?.owned !== false) startProblem = { kind: 'failed', why: r.error, next: r.next };
      return { ...r, error: `${r.error} ${r.next}` };
    } else if (r.unsure || / is already running$/.test(r.error ?? '')) return r; // one loop at a time: not a start problem to show
    else {
      const named = !r.own && /trust/i.test(r.error ?? '') ? coord.namedIn(r.error, need) ?? ws : null;
      // refused by Claude Code itself: held until the owner presses try again, whatever the record says
      // refused by Claude Code as not trusted: the same question (Allow) for the folder it named, one this start needs
      startProblem = { ...(named ? trustQuestion(named, ws, resumeIt ? c : null, { error: r.error, own: r.own, next: r.next }) : coord.explainStart({ workspace: ws, error: r.error, own: r.own, next: r.next })), refused: true };
      if (named && path.resolve(named) !== path.resolve(ws)) Object.assign(startProblem, { why: `Claude Code refused to start: it does not trust ${named}, which the coordinator needs.`, next: 'Press "let it use the folder…" and Allow: Test Lab records your OK in Claude Code\'s settings for that folder only and starts the coordinator.' });
      return { ...r, trust: named, error: `${startProblem.why} ${startProblem.next}` };
    }
    return r;
  } finally { ensuring = oldStop = false; }
}
// Restart of the session Test Lab started: it is stopped and continued in its own conversation, as Start does, so it gets a
// new proof for what it asks for. Claude Code's own restart gives a session no message, and so no proof; that one is kept for a
// session of the person's own, which gets neither from Test Lab.
let restarting = false;
async function restartCoordinator(c) {
  if (ensuring) return { ok: false, error: 'Test Lab is already starting the coordinator' };
  { const l = await loop.listSessions(claudeBin()); if (loop.hidden(l, c.job)) return { ok: false, unsure: true, error: loop.NOT_SURE(loop.called(c.name, 'the coordinator')) }; } // (not on such a list: its stop would be taken for done, and continuing it opens a second one)
  restarting = true;
  try {
    ensuring = true; // (no start of its own in between)
    try {
      const s = await coStop.once(c.job, c); if (!s.ok) return s;
      for (let i = 0; i < 20 && ((await loop.listSessions(claudeBin()))?.some((x) => x.id === c.job) || loop.says(c.job) === 'works'); i += 1) await new Promise((r) => setTimeout(r, 500)); // (it is listed until it has ended)
    } finally { ensuring = false; }
    const r = await startCoordinator(c); return r.ok ? { ...r, note: 'Restarted.' } : { ...r, error: `The coordinator was stopped, and could not be started again: ${r.error}` };
  } finally { restarting = false; }
}
async function ensureCoordinator(list, force = false, check = true) {
  if (!AUTO_ALLOWED() || !prefs || ensuring) return;
  // waiting for the owner to let Claude Code use a folder: no start is tried until Claude Code's record says it may.
  // A refusal by Claude Code itself waits for "try again": no start on every check.
  questionNow();
  if (startProblem?.kind === 'trust' && !force) {
    if (startProblem.refused) { ensureWhy = 'Claude Code refused the start; it needs you to try again'; return; }
    if (!coord.trusted(claudeConfig(), startProblem.folder)) { ensureWhy = 'it needs your OK to use the folder'; return; }
    startProblem = null; force = true;
  }
  const c = coordination(model).coordinator;
  if (force) { ensureFailedAt = 0; ensureKey = coord.decide({ prefs: prefs.read(), live: list, coordinator: c, workspace: loopWorkspace(), cwd: coordinatorPlan().cwd, runs: runJobs(), noContinue: !!c && continueFailed === c.job }).key ?? null; }
  const d = coord.decide({ prefs: prefs.read(), live: list, coordinator: c, workspace: loopWorkspace(), cwd: coordinatorPlan().cwd, runs: runJobs(), busy: ensuring, failedAt: ensureFailedAt, previous: ensureKey, noContinue: !!c && continueFailed === c.job });
  if (String(ensureBeside) !== String(d.beside ?? null)) setTimeout(() => win?.webContents.send('loop-health'), 0);
  ensureWhy = d.why; ensureKey = d.key ?? null; ensureBeside = d.beside ?? null;
  if (d.action === 'none') return;
  const r = await startCoordinator(d.action === 'continue' ? c : null, null, { check });
  ensureKey = null;
  // (one that became a copy each time is not lost: it is continued again later, never replaced by a new one)
  if (!r.ok) { ensureFailedAt = d.action === 'continue' && !r.copy ? 0 : Date.now(); if (d.action === 'continue' && !r.trust && !r.copy) continueFailed = c.job; ensureWhy = `could not ${d.action}: ${r.error}`; } else ensureFailedAt = 0;
  setTimeout(() => { refresh(true); watchHealth(); win?.webContents.send('loop-health'); }, 1500);
}
// "try again", and the moment a folder is trusted: act now, not at the next check
async function ensureNow({ check = true } = {}) {
  const list = await loop.listSessions(claudeBin());
  if (list) nowRunning(list);
  await ensureCoordinator(list && coordinatorMissed(list) ? null : list, true, check);
  setTimeout(() => { watchHealth(); win?.webContents.send('loop-health'); }, 300);
}

// The ticket watcher switch. A running coordinator is stopped and continued in its own conversation with the other
// mode's prompt (Claude Code has no way to hand a running session a prompt). One that is not running only has the
// choice stored; it gets it when it next starts.
// The coordinator auto pick-up stands for in a project, or null when Test Lab's own runner tests its tickets.
const setAsked = (v) => { asked = v; try { prefs.set({ asked: v }); } catch { /* kept in memory */ } };
let asked = null; // { job, on, at }: what an attached session was last asked to do with its watcher
let coSeen = { at: 0, c: null }; // read at most once a second: every run event asks
function coordinatorNow() { if (Date.now() - coSeen.at > 1000) { let c = null; try { c = coordination(model).coordinator; } catch { /* no model yet */ } coSeen = { at: Date.now(), c }; } return coSeen.c; }
function autoRunnerFor(project) {
  if (!prefs || !isFull(project?.repo)) return null;
  const c = coordinatorNow(); const ws = loopWorkspace();
  const serves = !!ws && (coord.inside(ws, project.repo) || coord.inside(project.repo, ws));
  const pipeline = [project.repo, serves ? ws : null].some((d) => d && fs.existsSync(path.join(d, '.achilles', 'pipeline')));
  const up = !!c && !!running?.has(c.job);
  // what it was asked for is done once it is seen: when it changes again later, that is its own doing
  if (asked && !asked.met && legacy.present && up && asked.job === c.job && asked.on === !!c.watching) setAsked({ ...asked, met: true });
  return coord.autoRunner({ pipeline, serves, coordinator: c, up, prefs: prefs.read(), asked, seeWatcher: legacy.present });
}
let autoTold = null; // the window is told when what the switch shows changed by itself (the session started or ended its watcher), or which tickets the loop holds
const heldFile = () => path.join(coordDir() ?? legacyCoordDir, 'held-by-coordinator.json');
function heldBy() { try { const co = coordination(model); return [co.coordinator?.job ?? null, co.coordinator?.name ?? null, !!co.coordinator && (!running || running.has(co.coordinator.job)), co.tickets.filter((t) => t.item === 'current').map((t) => [t.ticket, t.subtask, t.claimedAt]), coord.heldList(heldFile())]; } catch { return null; } }
function tellAuto() {
  if (!product) return;
  const all = product.projects.all().projects ?? []; const now = JSON.stringify([all.map((p) => [p.id, product.pipeline.auto(p.id)]), heldBy()]);
  if (autoTold !== null && now !== autoTold && win && !win.webContents.isDestroyed()) for (const p of all) win.webContents.send('studio-changed', { pid: p.id });
  autoTold = now;
}
// An attached session (started outside Test Lab) is never stopped, continued or given Test Lab's prompt by the switch:
// it is asked, once per click, in its own conversation, and the switch then shows what it does.
// told: the session whose message the person was shown and agreed to; no other is ever sent one
let asking = null; // the session a message is on its way to: a second press (a double click) sends none beside it
async function askAttached(c, on, list, told = null) {
  const who = loop.called(c.name);
  if (!list.some((x) => x.id === c.job)) return on ? { ok: false, error: `${who} is stopped. Start it in its panel first, or let Test Lab start its own session in Settings → Coordinator.` } : { ok: true, note: `${who} is stopped, so nothing watches Jira.` };
  if (legacy.present && !!c.watching === on) { setAsked(null); return { ok: true, note: on ? `${who} already watches Jira.` : `${who} is not watching Jira.` }; }
  // (only while it has not done so yet: one that did and changed again by itself is asked again at once)
  if (asked && !asked.met && asked.job === c.job && asked.on === on && Date.now() - asked.at < 60e3) return { ok: false, asking: true, error: `${who} was asked a moment ago to ${on ? 'start' : 'stop'} its ticket watcher and has not done so yet. Nothing more was sent.` };
  if (asking === c.job) return { ok: false, asking: true, error: `${who} is being asked just now. Nothing more was sent.` };
  if (told !== c.job) return { ok: false, error: `${who} picks up the tickets here now, and you have not seen the message it would get. Nothing was sent: press the switch again.` };
  asking = c.job; let r; try { r = await loop.sendToCoordinator({ bin: findBin('lets-code', process.env.TEST_LAB_LETS_CODE_BIN), claudeBin: claudeBin(), sessionId: c.sessionId, text: coord.askWatcher(on) }); } finally { asking = null; }
  if (!r.ok) return { ok: false, error: `${who} could not be asked: ${r.error}. Tell it in its panel instead: "${on ? 'start' : 'stop'} the QA pipeline".` };
  setAsked({ job: c.job, on, at: Date.now() });
  return { ok: true, note: `Asked ${who} to ${on ? 'start' : 'stop'} its ticket watcher.` };
}
// The sessions Test Lab can attach to: Claude Code background sessions in, above or inside a project's folder.
async function attachable() {
  const list = await loop.listSessions(claudeBin()); const cur = coordination(model).coordinator;
  const folders = [loopWorkspace(), ...(product?.projects.all().projects ?? []).map((p) => p.repo).filter((d) => isFull(d))].filter(Boolean);
  const live = new Set((list ?? []).map((x) => x.id));
  return allSessions().filter((x) => x.job === cur?.job || folders.some((f) => coord.inside(f, x.cwd) || coord.inside(x.cwd, f)))
    .map((x) => ({ job: x.job, name: x.name ?? x.job, cwd: x.cwd, up: live.has(x.job), watching: live.has(x.job) && x.watching, current: x.job === cur?.job, updatedAt: x.updatedAt }))
    .sort((a, b) => Number(b.current) - Number(a.current) || Number(b.up) - Number(a.up) || String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''))).slice(0, 30);
}
const afterSwitch = () => { setAsked(null); coSeen = { at: 0, c: null }; startProblem = null; ensureFailedAt = 0; ensureKey = null; continueFailed = null; closeConsole(); refresh(true); setTimeout(() => { watchHealth(); win?.webContents.send('loop-health'); }, 300); };
// Attach: only the note of which session is the coordinator changes. The session itself is not touched.
async function attachSession(job) {
  if (ensuring) return { ok: false, error: 'Test Lab is starting the coordinator; try again in a moment.' };
  const pick = (await attachable()).find((x) => x.job === String(job));
  if (!pick) return { ok: false, error: 'That session is not one Test Lab can attach to.' };
  if (pick.current) return { ok: true, note: `${pick.name === 'QA Loop' ? 'That session' : pick.name} is already the coordinator.` };
  const cur = coordination(model).coordinator;
  const list = await loop.listSessions(claudeBin());
  if (!list) return { ok: false, error: 'Claude Code did not give its list of sessions, so nothing was changed.' };
  if (cur && cur.owned !== false && list.some((x) => x.id === cur.job)) return { ok: false, error: `${loop.called(cur.name)}, which Test Lab started, is still running. Stop it in its panel first: two loops would claim the same tickets.` };
  if (cur && cur.owned !== false && loop.seen(list, cur.job, cur) === 'doubt') return { ok: false, error: loop.NOT_SURE(loop.called(cur.name, 'the coordinator')) };
  remember({ job: pick.job, name: pick.name }, { owned: false }); prefs.set({ stoppedByUser: false }); // the person stopped the other one, not this
  afterSwitch();
  // what the header switch now does is said only where it is true: a project this session tests with its own watcher
  const stands = (product?.projects.all().projects ?? []).filter((p) => { try { return !!autoRunnerFor(p); } catch { return false; } }).map((p) => p.name);
  return { ok: true, note: `Attached to ${pick.name}. It keeps its own instructions. ${stands.length ? `In ${stands.join(', ')}, auto pick-up now shows and asks for its ticket watcher.` : 'Auto pick-up stays Test Lab\'s own: each ticket is tested in a session Test Lab starts.'}` };
}
// Test Lab's own session instead of the attached one. The attached one is not stopped for it: the person does that.
async function startOwn() {
  const cur = coordination(model).coordinator;
  const list = await loop.listSessions(claudeBin());
  if (!list) return { ok: false, error: 'Claude Code did not give its list of sessions, so nothing was started.' };
  if (cur && list.some((x) => x.id === cur.job)) return { ok: false, error: `${loop.called(cur.name)} is running. Stop it first: two loops would claim the same tickets.` };
  if (cur && loop.seen(list, cur.job, cur) === 'doubt') return { ok: false, error: loop.NOT_SURE(loop.called(cur.name, 'the coordinator')) };
  const r = await startCoordinator(null);
  if (!r.ok) return r;
  prefs.set({ stoppedByUser: false, keepRunning: true }); afterSwitch();
  return { ok: true, note: 'Test Lab started its own coordinator.' };
}
async function setWatcher(on, told = null) { coSeen = { at: 0, c: null }; const r = await switchWatcher(on, told); coSeen = { at: 0, c: null }; tellAuto(); return r; }
async function switchWatcher(on, told) {
  const want = !!on;
  const co = coordination(model);
  const c = co.coordinator;
  const list = await loop.listSessions(claudeBin());
  if (!list) return { ok: false, error: 'Claude Code did not give its list of sessions, so the watcher was not switched.' };
  if (c && c.owned === false) return askAttached(c, want, list, told);
  // Test Lab's own coordinator runs no ticket watcher: for it the switch is Test Lab's own auto pick-up (product/index.js)
  return { ok: false, error: 'Auto pick-up is Test Lab\'s own: the coordinator picks up no tickets itself.' };
}

// Bugs the coordinator proposes join a ticket's approval queue through the pipeline's propose path,
// on a ticket a project here has.
async function proposeFor(key, input, when) {
  if (!product) return { ok: false, error: 'This Test Lab has no projects, so there is no approval queue.' };
  const has = (x) => product.pipeline.glance(x.id).tickets.some((t) => t.key === key); const { p, error } = coord.ticketOwner((product.projects.all().projects ?? []).filter(has), has, key, input); if (error) return { ok: false, error }; if (p) return product.pipeline.propose(p.id, key, input, when);
  return { ok: false, error: `${key} is not a ticket of a Test Lab project on this computer, so it has no approval queue.` };
}
// Test Lab's QA loop for the coordinator (src/coordinator.js): where every ticket and session stands, each event worth
// telling the owner, and the runs the coordinator asks for. Written only where a coordinator has a folder.
// The folder and its parts exist before a coordinator is started and before the first run: a coordinator asked "how is
// it going" on its first day reads a real file, and an event raised early is not lost.
function loopFiles(w = coordWorkspace()) { const dir = ensureCoordDir(w); if (!dir) return null; try { for (const d of ['events', 'run-requests', JIRA_REQUESTS]) fs.mkdirSync(path.join(dir, d), { recursive: true }); } catch { return null; } return dir; }
let sessionsSoon = null; let sessionsFrom = 0;
// Where the phones' leases are: the folder shared with the coordinator, or, without a workspace yet, Test Lab's own
const leaseDir = () => coordDir() ?? legacyCoordDir;
// Whether there is a network at all, and whether Claude's address answers: asked only before a start and while a run waits
// for it. Behind a proxy the second question cannot be asked this way. A window check answers with a file (offline while it exists).
async function online() {
  if (HARNESS) return !(process.env.TEST_LAB_OFFLINE && fs.existsSync(process.env.TEST_LAB_OFFLINE));
  if (!require('electron').net.isOnline()) return false; if (process.env.HTTPS_PROXY || process.env.https_proxy || process.env.ANTHROPIC_BASE_URL) return true;
  return new Promise((resolve) => { const c = require('node:net').connect({ host: 'api.anthropic.com', port: 443, timeout: 6000 }); const end = (ok) => { c.destroy(); resolve(ok); }; c.once('connect', () => end(true)); c.once('error', () => end(false)); c.once('timeout', () => end(false)); });
}
// on every change of a run or a project, not only on the slow tick; many in a row are one, at most a second late
const writeSessionsSoon = () => { sessionsFrom ||= Date.now(); clearTimeout(sessionsSoon); sessionsSoon = setTimeout(() => writeSessionsCalm(), Math.max(0, Math.min(200, sessionsFrom + 1000 - Date.now()))); };
const sessionsOf = (p) => ({ id: p.id, name: p.name, permissions: permissionText(p), status: product.statusOf(p.id, { brief: true }), sessions: product.pipeline.sessions(p.id), rules: product.pipeline.teamRules(p.id) });
let sessionsRound = 0; let gathering = false; let gatherAgain = false;
const putSessions = (dir, rows) => coord.writeSessions(path.join(dir, 'sessions.json'), rows, { mask: (p, v) => product.pipeline.mask(p.id, v) });
function writeSessions(w = coordWorkspace()) {
  clearTimeout(sessionsSoon); sessionsFrom = 0; sessionsRound += 1; const dir = product ? loopFiles(w) : null; if (!dir) return;
  try { putSessions(dir, (product.projects.all().projects ?? []).map(sessionsOf)); } catch { /* next tick */ }
}
// the same with a breath after each project, so that many tickets do not hold up the window; what was written at once meanwhile is newer
async function writeSessionsCalm() {
  if (gathering) { gatherAgain = true; return; }
  clearTimeout(sessionsSoon); sessionsFrom = 0; const round = sessionsRound; const breath = () => new Promise((r) => { setImmediate(r); }); gathering = true;
  try {
    const rows = []; if (product && coordDir()) { for (const p of product.projects.all().projects ?? []) { await breath(); if (product.projects.get(p.id)) rows.push(sessionsOf(p)); } await breath(); const dir = round === sessionsRound ? loopFiles() : null; if (dir) putSessions(dir, rows); } // (which folder is asked now, not before the breaths: it may be gone or another one since, and one that is gone would be made again, empty)
  } catch { /* next tick */ } finally { gathering = false; if (gatherAgain) { gatherAgain = false; writeSessionsSoon(); } }
}
// Written at once (the notification itself may wait a minute to see whether the owner answers first), once per event.
const toldCoordinator = new Set();
function tellCoordinator(ev) {
  const key = ev?.target?.key; const dir = key ? loopFiles() : null; if (!dir) return;
  const id = `${ev.kind}:${ev.id}`; if (toldCoordinator.has(id)) return; toldCoordinator.add(id);
  const m = (v) => (product ? product.pipeline.mask(ev.target.pid, v) : v);
  try { coord.addEvent(dir, { kind: ev.kind, ticket: key, project: product?.projects.get(ev.target.pid)?.name ?? null, title: m(ev.title), text: m(ev.body) }); writeSessionsSoon(); } catch { /* the notification still shows */ }
}
// (sessions.json is written before the coordinator reads the answer: it looks there next)
const runFor = async (key, input) => { const r = await askRun(key, input); writeSessions(); return r; };
const askRun = (key, input) => (product?.pipeline ? coord.runRequest({ pipeline: product.pipeline, projects: product.projects, whyNot: () => product.whyNot() }, key, input) : { ok: false, error: 'Test Lab is still starting.' });
let takingRuns = false;
// what the coordinator wrote is kept with every project's secrets masked
const maskOwn = (x) => { try { return product?.pipeline?.maskAny(x) ?? x; } catch { return x; } };
// which requests were handled, in Test Lab's own data: one that cannot be moved out of the way is not done again after a restart
let handledFile = null; const HANDLED_MAX = 500;
const requestsOnce = () => { handledFile ??= require('./product/safe-file').createSafeFile({ file: path.join(app.getPath('userData'), 'requests-handled.json'), what: 'the record of handled requests' });
  const list = () => { const l = handledFile.read()?.handled; return Array.isArray(l) ? l : []; };
  return { handled: { has: (id) => list().includes(id), add: (id) => handledFile.write({ handled: [...list(), id].slice(-HANDLED_MAX) }) }, refused: (name, why) => notifier?.event({ kind: 'coordinator', always: true, id: `request:${name}:${why}`, target: { screen: 'console' }, title: 'A request of the coordinator was not carried out as asked', body: maskOwn(why) }), closing: () => leavingApp !== null }; };
async function takeRunRequests() { const d = coordDir(); if (!d || !product?.pipeline || takingRuns) return; takingRuns = true; try { await coord.takeRunRequests(path.join(d, 'run-requests'), runFor, 20, maskOwn, requestsOnce()); } catch { /* next tick */ } finally { takingRuns = false; } }
// A comment or a status move the coordinator asks for: only on a ticket of a project's Jira project, known here or not. It is
// checked and sent by the pipeline (src/product/requests.js); the outcome is written beside the request, again when the owner decides.
const JIRA_REQUESTS = 'jira-requests'; let proofs = null; const proofsOf = () => (proofs ??= coord.createProofs({ get: (k) => product?.vault.get(k) ?? null, set: (k, v) => product.vault.set(k, v) }));
async function askJira(key, input, when) {
  const { p, error: whose } = coord.ticketOwner(product?.projects.all().projects ?? [], (x) => product.pipeline.glance(x.id).tickets.some((t) => t.key === key), key, input); if (whose) { product.pipeline.requestRefused(null, key, whose); return { ok: false, error: whose }; }
  if (p) return product.pipeline.askJira(p.id, key, input, when);
  const error = `${key} is not in the Jira project of a Test Lab project on this computer.`; product?.pipeline.requestRefused(null, key, error); return { ok: false, error };
}
const jiraAnswer = ({ file, ...out }) => { const d = coordDir(); return !file || (!!d && coord.writeResult(path.join(d, JIRA_REQUESTS), file, out, maskOwn)); };
const calledNow = (file, input) => { const c = coordinatorNow(); return !!c?.sessionId && !!c.cwd && coord.calledBy({ transcript: path.join(projectDir(c.cwd, (!app.isPackaged && process.env.TEST_LAB_SESSIONS_HOME) || os.homedir()), `${c.sessionId}.jsonl`), tail: loop.tailLines, file, input }); }; // held against the coordinator's own record
function takeJiraRequests() { const d = coordDir(); if (d && product) coord.takeJiraRequests(path.join(d, JIRA_REQUESTS), askJira, { mask: maskOwn, ...requestsOnce(), proven: (p) => proofsOf().ok(p), called: calledNow, unread: (name, error) => product.pipeline.requestUnread(name, error) }).catch(() => { /* next tick */ }); }
function takeProposals() { const d = coordDir(); if (d && product?.pipeline) { coord.takeProposals(path.join(d, 'proposals'), proposeFor, 20, maskOwn, requestsOnce()).catch(() => { /* next tick */ }); } }

// Only files under the roots the model reads are ever served or opened, and never a secrets file.
function allowed(p) {
  if (typeof p !== 'string' || !model) return null;
  let realPath;
  try { realPath = fs.realpathSync(p); } catch { return null; }
  if (settings.isSecretFile(realPath) || settings.isSecretFile(p)) return null;
  const under = (root) => realPath === root || realPath.startsWith(root + path.sep);
  // (what a project's runs made can be looked at too, also in a folder the project has left since)
  return model.roots.some(under) || (product?.pipeline.runFolders() ?? []).some((d) => { try { return under(fs.realpathSync(d)); } catch { return false; } }) ? realPath : null;
}

// Video seeking needs Range requests answered with 206 and the right slice.
function serve(file, request) {
  let st;
  try { st = fs.statSync(file); } catch { return new Response('Not found', { status: 404 }); }
  if (!st.isFile()) return new Response('Not found', { status: 404 });
  const headers = { 'Content-Type': mime(file), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, st.size - Number(range[2]));
    let end = range[1] && range[2] ? Number(range[2]) : st.size - 1;
    end = Math.min(end, st.size - 1);
    if (start > end || start >= st.size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } });
    return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), {
      status: 206,
      headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': String(end - start + 1) },
    });
  }
  return new Response(st.size ? Readable.toWeb(fs.createReadStream(file)) : null, { status: 200, headers: { ...headers, 'Content-Length': String(st.size) } });
}

function handle(request) {
  const url = new URL(request.url);
  if (url.host === 'app') {
    const name = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    if (VENDOR[name]) return serve(VENDOR[name](), request);
    const file = path.normalize(path.join(RENDERER, name));
    if (!file.startsWith(RENDERER + path.sep)) return new Response('Forbidden', { status: 403 });
    return serve(file, request);
  }
  if (url.host === 'file') {
    const file = allowed(url.searchParams.get('p'));
    return file ? serve(file, request) : new Response('Forbidden', { status: 403 });
  }
  return new Response('Not found', { status: 404 });
}

function refresh(force = false) {
  try {
    const st = loadSettings();
    if (!st.workspace) { const at = product?.projects.active()?.repo; st.workspace = isFull(at) ? at : null; } // a project's folder is the workspace when no loop is attached
    // the lanes take the project's test environment name (its first environment); "test env" when none is set
    // the project's own Settings field wins over the loop config's testEnv
    if (product?.projects.active() && (product.projects.active().testEnv || !st.testEnv)) st.testEnv = require('./product/projects.js').testEnvName(product.projects.active());
    model = buildModel(st, jira?.issues() ?? {});
  } catch (err) {
    // never without a model: the window opens with it. What was read before stays, and the Loop page says so
    console.error('index failed', err); const failed = String(err?.message ?? err).slice(0, 300); model = { ...(model ?? emptyModel(failed)), failed };
  }
  const { generatedAt, ...rest } = publicModel(model);
  const next = JSON.stringify(rest);
  if (next !== digest || force) {
    digest = next;
    win?.webContents.send('model-changed');
  }
  tellAuto(); // (a ticket's page says who holds it)
}

// Titles arrive later and only if Jira answers; nothing waits for them.
async function fetchTitles(force = false) {
  if (!jira || !model?.keys?.length) return 0;
  const n = await jira.refresh(model.keys, { force });
  if (n) refresh();
  win?.webContents.send('jira-status');
  return n;
}

let timer = null;
const soon = () => { clearTimeout(timer); timer = setTimeout(() => refresh(), 600); };
let watchers = [];
function watch() {
  for (const w of watchers) { try { w.close(); } catch { /* gone */ } }
  watchers = [];
  const ws = model?.workspace;
  if (!ws) return;
  for (const dir of recordRoots(ws).flatMap((r) => [['pipeline'], ['pipeline', 'tickets'], ['runs']].map((p) => path.join(r, '.achilles', ...p)))) {
    try { const w = fs.watch(dir, soon); w.on('error', () => {}); watchers.push(w); } catch { /* the poll below still covers it */ }
  }
}

function describeSettings(target) {
  return { ...settings.describe({ workspace: loadSettings().workspace ?? model?.workspace ?? null, roots: model?.roots ?? [], target }), jira: jira.status() };
}

function menu() {
  const mac = process.platform === 'darwin';
  const send = (channel) => () => win?.webContents.send(channel);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ label: 'Test Lab', submenu: [
      { role: 'about', label: 'About Test Lab' }, { type: 'separator' },
      { label: 'Settings…', accelerator: 'Cmd+,', click: send('open-settings') }, { type: 'separator' },
      { role: 'hide', label: 'Hide Test Lab' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit', label: 'Quit Test Lab' },
    ] }] : []),
    { label: 'File', submenu: [
      ...(mac ? [] : [{ label: 'Settings…', accelerator: 'Ctrl+,', click: send('open-settings') }]),
      { label: 'Project setup…', click: send('open-onboarding') },
      { label: 'Refresh', accelerator: 'CmdOrCtrl+R', click: () => { refresh(true); fetchTitles(); } },
      { type: 'separator' }, mac ? { role: 'close' } : { role: 'quit' },
    ] },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }, ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }])] },
    { role: 'windowMenu' },
  ]));
}

// A test run is headless: its window is never shown (it still paints, for screenshots), the app is not a Dock or ⌘Tab
// app, takes no focus and posts no notifications. TEST_LAB_SHOW_WINDOW=1 shows the window, without focus, to watch a run.
// (tests/window.js also starts it from a bundle marked LSUIElement, so it is not a Dock app while it launches either.)
const PAGE = 'lab://app/index.html';
const HARNESS = !app.isPackaged && !!process.env.TEST_LAB_HARNESS;
// Everything that opens something outside the window goes through here. Under the window checks nothing is opened: it is
// recorded, so a check that clicks a link can never put a browser tab or a Finder window on the person's screen.
const noted = (r) => (what) => { (global.testLabOpened ??= []).push(what); return r; };
const desk = HARNESS ? { openExternal: noted(Promise.resolve()), openPath: noted(Promise.resolve('')), showItemInFolder: (p) => { (global.testLabShown ??= []).push(p); noted()(p); } } : { openExternal: (u) => shell.openExternal(u), openPath: (p) => shell.openPath(p), showItemInFolder: (p) => shell.showItemInFolder(p) };
const openWeb = (x) => { const u = webAddress(x); if (u) desk.openExternal(u.href); }; // web addresses only, by the page's own rule
const SHOW_HARNESS = HARNESS && process.env.TEST_LAB_SHOW_WINDOW === '1';
if (HARNESS && process.platform === 'darwin') { try { app.setActivationPolicy('accessory'); } catch { /* older Electron */ } }

function createWindow() {
  win = new BrowserWindow({
    show: !HARNESS, paintWhenInitiallyHidden: true,
    width: 1480, height: 940, minWidth: 900, minHeight: 560,
    backgroundColor: '#0b0d10', title: 'Test Lab',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, ...(HARNESS ? { backgroundThrottling: false } : {}) },
  });
  win.webContents.setWindowOpenHandler(({ url }) => { openWeb(url); return { action: 'deny' }; });
  // only the app's own page loads here (again, at a reload): any other file of the app would take its place, without a way back
  win.webContents.on('will-navigate', (e, url) => { if (url.split('#')[0] !== PAGE) { e.preventDefault(); openWeb(url); } });
  // (an empty page is loaded without that question: the app's own comes back)
  win.webContents.on('did-navigate', (_e, url) => { if (url.split('#')[0] !== PAGE) win.loadURL(PAGE); });
  // (and after an address that cannot be loaded, whose error page would stay; -3: it was stopped above, and the page is still there)
  win.webContents.on('did-fail-load', (_e, code, _what, url, main) => { if (main && code !== -3 && url.split('#')[0] !== PAGE) win.loadURL(PAGE); });
  askBeforeClose(win); win.on('closed', () => { win = null; });
  if (SHOW_HARNESS) win.showInactive();
  win.loadURL(PAGE);
  // the window checks reach the product (in dev, under the harness only) through a getter: it is set up after this
  if (HARNESS) require(path.resolve(process.env.TEST_LAB_HARNESS))(win, app, () => product);
}

// The start broke off: a window all the same, with the reason. Nothing else of Test Lab runs behind it.
function startFailed(err) {
  console.error('start:', err); if (win && !win.isDestroyed()) return; const esc = (x) => String(x).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  win = new BrowserWindow({ show: !HARNESS, paintWhenInitiallyHidden: true, width: 760, height: 420, backgroundColor: '#0b0d10', title: 'Test Lab', webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); win.on('closed', () => { win = null; app.quit(); });
  win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html lang="en"><title>Test Lab</title><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><body style="background:#0b0d10;color:#d7dbe0;font:14px/1.6 system-ui,sans-serif;padding:24px 32px"><h1 style="font-size:18px">Test Lab could not start</h1><p>Nothing is tested or posted. The reason:</p><pre style="white-space:pre-wrap;color:#e8a07c">${esc(err?.message ?? err)}</pre><p>Close Test Lab and start it again. If it stays like this, its data is in this folder; keep a copy of it before you change anything there:</p><pre style="white-space:pre-wrap">${esc(app.getPath('userData'))}</pre></body></html>`)}`);
  if (HARNESS) require(path.resolve(process.env.TEST_LAB_HARNESS))(win, app, () => product);
}

app.whenReady().then(() => {
  if (HARNESS && process.env.TEST_LAB_FAIL_START) throw new Error(process.env.TEST_LAB_FAIL_START); // (a start that breaks off, for the window checks)
  // From source, show the app icon in the Dock; a built app carries it in its bundle.
  if (process.platform === 'darwin' && !app.isPackaged && !HARNESS) { try { app.dock.setIcon(path.join(__dirname, '..', 'build', 'icon.png')); } catch { /* no icon file */ } }
  if (!app.isPackaged && process.env.TEST_LAB_COORDINATOR_JOB) forceCoordinator(process.env.TEST_LAB_COORDINATOR_JOB);
  if (!app.isPackaged && process.env.TEST_LAB_SESSIONS_HOME) sessionsHome(process.env.TEST_LAB_SESSIONS_HOME);
  loop.filesIn((!app.isPackaged && process.env.TEST_LAB_SESSIONS_HOME) || os.homedir());
  loop.stopsIn(path.join(app.getPath('userData'), 'stops')); rememberIn(path.join(app.getPath('userData'), 'coordinator.json'));
  prefs = coord.createPrefs(path.join(app.getPath('userData'), 'coordinator-settings.json'));
  asked = prefs.read().asked ?? null;
  legacyCoordDir = path.join(app.getPath('userData'), 'coordination');
  // a ticket the coordinator holds is not started by a project run (and the coordinator is told which tickets the runs hold)
  // (the queue asks for one ticket after the other: what the coordinator holds is read once for all that are asked about in the same step)
  let holding = null;
  const heldElsewhere = (key, fresh = false) => { // fresh: a claim made since the last look counts too
    if (fresh) { refresh(); holding = null; }
    if (!model) return null;
    if (!holding) { const co = coordination(model); holding = { co: { ...co, runs: !!co.coordinator && (!running || running.has(co.coordinator.job)) }, list: coord.heldList(heldFile()) }; setImmediate(() => { holding = null; }); }
    return coord.coordinatorHold(holding.co, key) ?? coord.listedHold(holding.list, key, holding.co.coordinator?.name, holding.co.runs);
  };
  notifier = require('./notify').createNotifier({ Notification: HARNESS ? harnessNotification() : Notification, file: path.join(app.getPath('userData'), 'notifications.json'), onClick: openTarget });
  prefs.restored((e) => notifier.event(require('./product/safe-file').broughtBack(e)));
  { const why = prefs.read().unread; if (why) notifier.event({ kind: 'coordinator', always: true, id: `choices:${why}`, target: { screen: 'console' }, title: 'The coordinator was not started', body: `Test Lab does not know whether you had stopped it: ${why}. Start it when you want it.` }); }
  if (HARNESS) global.testLabNotify = (ev) => notifier.event(ev); // window checks raise notifications directly
  product = setupProduct({ onPhoneFree: (e) => { const dir = loopFiles(); if (dir) { coord.phoneFree(dir, e); writeSessionsSoon(); } }, leaseDir, online, onRequest: jiraAnswer, coordPrivate: () => { let c = null; try { c = coordination(model).coordinator; } catch { /* no model yet */ } return coord.privateOf({ dir: coordDir(), coordinator: c, home: (!app.isPackaged && process.env.TEST_LAB_SESSIONS_HOME) || os.homedir(), projectDir }); }, app, ipcMain, safeStorage, Notification, sessionsHome: () => (!app.isPackaged && process.env.TEST_LAB_SESSIONS_HOME) || os.homedir(), notifyEvent: (ev) => { tellCoordinator(ev); notifier.event(ev); }, heldElsewhere, onTrusted: () => { if (startProblem?.kind === 'trust' && coord.trusted(claudeConfig(), startProblem.folder)) { startProblem = null; ensureNow().catch(() => {}); } }, autoRunner: autoRunnerFor, setAutoRunner: setWatcher, workspace: loopWorkspace, reveal: (f) => desk.showItemInFolder(f), send: (ch, payload) => { if (ch === 'studio-changed' && !payload?.event) writeSessionsSoon(); /* (a line of a run's log changes nothing the coordinator reads) */ if (win && !win.webContents.isDestroyed()) win.webContents.send(ch, payload); }, onProjectsChanged: () => { if (questionNow()) win?.webContents.send('loop-health'); writeSessionsSoon(); writePermissions(); refresh(true); } });
  ticketSessions((s) => product.pipeline.ofTicket(s));
  protocol.handle('lab', handle);
  jira = createJira({
    cacheFile: path.join(app.getPath('userData'), 'jira-titles.json'),
    site: () => settings.pipelineSite().site, // (the token is the pipeline's, so it goes to the one site that is for)
    credentials: () => settings.jiraCredentials(),
    baseUrl: !app.isPackaged && process.env.TEST_LAB_JIRA_BASE ? process.env.TEST_LAB_JIRA_BASE : null, // tests point this at a local stand-in
  });
  refresh(true);
  watch();
  menu();
  setInterval(() => refresh(), 15_000); // run progress files change inside run folders the watchers do not see
  setInterval(() => fetchTitles(), 20 * 60_000);
  fetchTitles();

  ipcMain.handle('model', () => ({ ...publicModel(model), platform: process.platform, jira: jira.status(), needsOnboarding: describeSettings().needsOnboarding }));
  ipcMain.handle('ticket', (_e, key) => ticketDetail(model, String(key)));
  ipcMain.handle('refresh', () => { refresh(true); fetchTitles(); return true; });
  ipcMain.handle('steps', async (_e, dir) => {
    const base = allowed(String(dir));
    if (!base) return { error: 'outside the folders Test Lab reads' };
    const zip = ['trace.redacted.zip', 'trace.zip'].map((n) => path.join(base, n)).find((p) => fs.existsSync(p));
    if (!zip) return { steps: null };
    return { steps: await readSteps(zip) };
  });
  ipcMain.handle('read-text', (_e, p) => {
    const file = allowed(p);
    if (!file) return { error: 'This file is outside the folders Test Lab reads, or it holds secrets.' };
    const max = 600_000;
    try {
      const size = fs.statSync(file).size;
      const fd = fs.openSync(file, 'r');
      try {
        const buf = Buffer.alloc(Math.min(size, max));
        fs.readSync(fd, buf, 0, buf.length, 0);
        return { text: buf.toString('utf8'), truncated: size > max, size };
      } finally { fs.closeSync(fd); }
    } catch (err) { return { error: String(err.message ?? err) }; }
  });
  // why a file is not opened or shown in its folder, or '' when it is: the window says it
  const noFile = (p) => (settings.isSecretFile(String(p)) ? 'Test Lab does not open this file: it holds secrets.' : !fs.existsSync(String(p)) ? 'This file is not there any more.' : allowed(p) ? '' : 'This file is outside the folders Test Lab reads, so it is not opened.');
  ipcMain.handle('no-file', (_e, p) => noFile(p));
  ipcMain.handle('reveal', (_e, p) => { const why = noFile(p); if (!why) desk.showItemInFolder(allowed(p)); return why; });
  // only what is looked at is opened; anything else is shown in its folder (open-file.js), whoever asks
  ipcMain.handle('open-path', async (_e, p) => { const why = noFile(p); if (why) return why; const file = allowed(p); if (mayOpen(file)) return desk.openPath(file); desk.showItemInFolder(file); return NOT_OPENED; });
  ipcMain.handle('open-external', (_e, url) => { openWeb(url); });

  ipcMain.handle('settings-get', (_e, target) => describeSettings(target));
  ipcMain.handle('app-info', () => ({ version: app.getVersion(), name: app.getName() }));
  ipcMain.handle('settings-save', (_e, { values, target } = {}) => {
    try {
      const out = settings.save({ values, workspace: loadSettings().workspace ?? model?.workspace ?? null, roots: model?.roots ?? [], target });
      refresh(true); watch(); fetchTitles();
      return { ok: true, written: out.written };
    } catch (err) { return { ok: false, error: String(err.message ?? err) }; }
  });
  ipcMain.handle('jira-test', (_e, creds) => jira.test(creds ?? {}));
  ipcMain.handle('jira-refresh', async () => { const n = await fetchTitles(true); return { updated: n, ...jira.status() }; });
  ipcMain.handle('coordination', () => coordination(model));
  // Which project on this computer has a ticket, and whether the coordinator has it (the ticket page's Activity tab)
  ipcMain.handle('ticket-context', (_e, key) => {
    if (!/^[A-Z][A-Z0-9]+-\d+$/.test(String(key)) || !product) return { ok: false, error: 'That is not a ticket key' };
    const co = coordination(model);
    return { ok: true, reach: ticketReach({ key: String(key), projects: product.projects, pipeline: product.pipeline, coordinator: !!co.coordinator || co.tickets.some((t) => t.ticket === key || t.subtask === key) }) };
  });
  // tests shorten the poll (unpackaged only)
  { const every = !app.isPackaged && Number(process.env.TEST_LAB_HEALTH_MS) >= 200 ? Number(process.env.TEST_LAB_HEALTH_MS) : 20_000; loop.looksEvery(every); setInterval(watchHealth, every); watchHealth(); }
  ipcMain.handle('loop-status', () => loopStatus());
  ipcMain.handle('loop-transcript', (_e, agentId) => {
    const co = coordination(model);
    if (!co.coordinator) return { events: [], missing: true, experts: [] };
    const experts = co.tickets.flatMap((t) => (t.run?.experts ?? []).filter((x) => x.agentId).map((x) => ({ agentId: x.agentId, role: x.role, task: x.task, ticket: t.subtask ?? t.ticket })));
    return { ...loop.transcript({ coordinator: co.coordinator, agentId: agentId ?? null }), experts };
  });
  ipcMain.handle('loop-control', async (_e, action) => {
    const co = coordination(model).coordinator;
    let r;
    if (action === 'start') {
      // the person starts it: their earlier stop no longer holds
      coStop.drop(); r = await startCoordinator(co);
      if (r.ok) prefs.set({ stoppedByUser: false });
    } else if (restarting) r = { ok: false, error: 'Test Lab is restarting the coordinator. Try again when it runs' };
    else {
      if (action !== 'stop') coStop.drop(); // (first: a look must not ask for the old stop again while the session is started)
      // a restart loads what the session was started with, so the handbook is put right first
      const book = action === 'restart' && co?.cwd ? prepareHandbook(co.cwd, { owned: co.owned !== false }) : null;
      if (book && !book.ok && book.left) r = { ok: false, error: `${loop.called(co.name)} was not restarted: something in ${book.dir} could not be removed (${book.error}), and it may load it.` };
      else if (action === 'restart' && co?.sessionId && co.owned === true) r = await restartCoordinator(co);
      else if (action === 'stop' && co?.job) r = await coStop.ask(co.job, co); // stopped from Test Lab: it stays stopped until the person starts it again
      else { await coStop.idle(); try { r = await loop.control({ action: String(action), onOldStop, claudeBin: claudeBin(), workspace: loopWorkspace(), job: co?.job ?? null, coordinator: co }); } finally { oldStop = false; } }
      if (r.ok && action === 'stop') startProblem = null; // (why an earlier start failed is over with it)
      if (r.ok || action !== 'stop') closeConsole(); // (not stopped: it works on, and so does its terminal)
    }
    if (r.unsure && co?.job) untilListed(co.job);
    await watchHealth();
    setTimeout(() => { refresh(true); watchHealth(); }, 4000);
    return r;
  });
  ipcMain.handle('loop-start-info', async () => {
    const workspace = loopWorkspace();
    const near = loop.sessionsNear((await loop.listSessions(claudeBin())) ?? [], workspace ?? '');
    const stopped = coordination(model).coordinator;
    // the prompt is long: the command shows its first line
    const show = (args) => `claude ${args.map((a) => (a.includes('\n') ? `"${a.split('\n')[0]} …"` : /\s/.test(a) ? `"${a}"` : a)).join(' ')}`;
    const mode = coord.modeOf(prefs.read());
    if (stopped) return { workspace: stopped.cwd, mode, resume: stopped.name ?? 'the loop', command: show(argsFor(stopped)), sessions: [] };
    return { workspace, mode, command: show(argsFor(null)), sessions: near.map((s) => ({ name: s.name, state: s.state, id: s.id })) };
  });
  ipcMain.handle('coordinator-sessions', () => attachable());
  ipcMain.handle('coordinator-attach', (_e, job) => attachSession(job));
  ipcMain.handle('coordinator-own', () => startOwn());
  // try again: one real start now; Claude Code decides, not Test Lab's reading of its record
  // Test Lab's question about the coordinator's workspace (plan B: only when Claude Code does not trust it yet). Allow,
  // on that click only, records the trust in Claude Code's settings for that one folder (src/coordinator.js allowTrust);
  // Not now leaves everything as it is.
  ipcMain.handle('coordinator-allow', async (_e, shown) => {
    // the folder in question: the one a start was held up by (Claude Code named it, or the check found it), else the
    // coordinator's own; only a folder the coordinator's start needs
    questionNow(); const ws = coordWorkspace();
    const folder = startProblem?.kind === 'trust' && startProblem.allow ? startProblem.folder : ws;
    if (!folder) return { ok: false, error: 'Test Lab does not know the coordinator\'s folder yet.' };
    // (the OK is for the folder the person read, never for one that took its place meanwhile)
    if (typeof shown !== 'string' || !coord.sameFolder(shown, folder)) return { ok: false, changed: true, error: `The coordinator works in another folder now: ${folder}. Nothing was recorded.` };
    const c = coordination(model).coordinator; const need = coord.foldersOf(argsFor(c?.sessionId ? c : null), c?.sessionId ? c.cwd : coordinatorPlan().cwd).map((f) => path.resolve(f));
    if (!need.some((f) => coord.sameFolder(f, folder) || coord.sameFolder(coord.trustRecord(f), folder))) return { ok: false, error: `Test Lab only records trust for a folder the coordinator works in, not ${folder}.` };
    // Claude Code refused although its settings had the record: write it where it reads it anyway, then one real start
    if (!coord.trusted(claudeConfig(), folder) || startProblem?.refused) {
      const r = coord.allowTrust({ configFile: claudeConfig(), folder, backupDir: path.join(app.getPath('userData'), 'claude-config-backups') });
      if (!r.ok) return { ok: false, error: r.error };
      prefs.set({ trustAllowed: { at: new Date().toISOString(), folder: r.folder, backup: r.backup } });
    }
    startProblem = null; ensureFailedAt = 0; continueFailed = null;
    product?.pipeline.trustGiven(); // the same folder may be the one runs waited for
    await ensureNow();
    return { ok: true };
  });
  ipcMain.handle('coordinator-ask-text', (_e, on) => coord.askWatcher(!!on));
  ipcMain.handle('coordinator-not-now', () => { prefs.set({ trustNotNow: { at: new Date().toISOString(), folder: coordWorkspace() } }); return { ok: true }; });
  // Settings → Notifications
  ipcMain.handle('notify-prefs', () => ({ kinds: notifier.kinds.map((k) => ({ ...k, on: notifier.prefs()[k.id] })), unsure: notifier.unsure(), mac: process.platform === 'darwin', win: process.platform === 'win32' }));
  ipcMain.handle('notify-set', (_e, kind, on) => notifier.setKind(String(kind), !!on));
  ipcMain.handle('notify-test', () => notifier.test());
  ipcMain.handle('notify-open-system', () => {
    // the system's own notification settings: macOS System Settings, or Windows Settings → System → Notifications
    const url = process.platform === 'win32' ? 'ms-settings:notifications' : 'x-apple.systempreferences:com.apple.Notifications-Settings.extension';
    return desk.openExternal(url).then(() => ({ ok: true }), (err) => ({ ok: false, error: err.message }));
  });
  // a click of the person, so what holds back only the automatic start (Keep running off, a refusal a moment ago) does not
  // hold: it starts as Start in Settings does, and the reason shown stays until that start says another one or works
  ipcMain.handle('coordinator-retry', async () => {
    coStop.drop();
    continueFailed = null; ensureKey = null; const c = coordination(model).coordinator; const r = await startCoordinator(c, null, { check: false });
    if (r.ok) prefs.set({ stoppedByUser: false }); if (r.ok || / is already running$/.test(r.error ?? '')) { startProblem = null; ensureFailedAt = 0; }
    else if (c?.sessionId && !r.trust && !r.copy && !r.own) { continueFailed = c.job; ensureFailedAt = 0; } // it cannot be continued: "Keep running" starts a new one, as after a try of its own
    else ensureFailedAt = Date.now();
    await watchHealth(); setTimeout(() => { refresh(true); watchHealth(); win?.webContents.send('loop-health'); }, 1500); return { ok: r.ok, error: r.error ?? null };
  });
  ipcMain.handle('coordinator-keep', (_e, on) => {
    // switching it on is the person asking for a coordinator, so an earlier stop no longer holds
    if (on) coStop.drop(); prefs.set(on ? { keepRunning: true, stoppedByUser: false } : { keepRunning: false });
    setTimeout(() => watchHealth(), 200);
    return { ok: true };
  });
  ipcMain.handle('console-open', (e, size) => openConsole(e.sender, size ?? {}));
  ipcMain.on('console-input', (e, data) => { feedPty(term, data, sayTo(e.sender, 'console-note')); });
  ipcMain.on('console-resize', (_e, size) => { try { if (term) term.pty.resize(Math.max(40, Math.min(300, size.cols | 0)), Math.max(10, Math.min(120, size.rows | 0))); } catch { /* closed meanwhile */ } });
  ipcMain.handle('console-close', (e) => { closeConsole({ finish: true, say: sayTo(e.sender, 'console-note') }); return true; });
  ipcMain.handle('session-open', (e, key, size) => openSession(e.sender, key, size ?? {}));
  ipcMain.on('session-input', (e, key, data) => { feedPty(sessionTerms.get(String(key)), data, sayTo(e.sender, 'session-note', String(key))); });
  ipcMain.on('session-resize', (_e, key, size) => { try { sessionTerms.get(String(key))?.pty.resize(Math.max(40, Math.min(300, size.cols | 0)), Math.max(10, Math.min(120, size.rows | 0))); } catch { /* closed meanwhile */ } });
  ipcMain.handle('session-close', (e, key) => { closeSession(String(key), { finish: true, say: sayTo(e.sender, 'session-note', String(key)) }); return true; });
  // the coordinator in a terminal window of its own: the panel lets go first (one attach per session). Under the window
  // checks only a stubbed terminal (TEST_LAB_TERMINAL_BIN) may run; nothing opens on the screen.
  ipcMain.handle('console-popout', async () => {
    const co = coordination(model).coordinator;
    if (!co || !/^[a-f0-9]{6,12}$/.test(co.job ?? '')) return { ok: false, error: 'No coordinator session is running.' };
    closeConsole();
    const claude = findBin('claude', process.env.TEST_LAB_CLAUDE_BIN);
    const stub = !app.isPackaged ? process.env.TEST_LAB_TERMINAL_BIN : null;
    if (process.platform === 'win32' && cmdSplits(claude)) return { ok: false, error: `A terminal cannot be opened for ${claude}: Windows would take a part of its folder's name as a command. Use the panel here.` };
    if (!stub && process.env.TEST_LAB_HARNESS) return { ok: false, error: 'No terminal under the window checks.' };
    const q = (x) => `'${String(x).replace(/'/g, `'\\''`)}'`;
    // Windows will not spawn a .cmd or .bat directly (Node refuses since its 2024 fix): those go through cmd.exe
    const viaCmd = (f, a) => (process.platform === 'win32' && /\.(cmd|bat)$/i.test(f) ? ['cmd.exe', ['/d', '/s', '/c', 'call', f, ...a]] : [f, a]);
    const [file, args] = stub ? viaCmd(stub, [claude, 'attach', co.job])
      : process.platform === 'darwin' ? ['osascript', ['-e', `tell application "Terminal" to do script ${JSON.stringify(`${q(claude)} attach ${co.job}`)}`, '-e', 'tell application "Terminal" to activate']]
        : process.platform === 'win32' ? ['cmd.exe', ['/c', 'start', '""', claude, 'attach', co.job]]
        : ['x-terminal-emulator', ['-e', claude, 'attach', co.job]];
    // a program that is not there is reported through 'error', after spawn returns: wait for it, or the main process
    // dies on an unhandled error event (no x-terminal-emulator on this Linux, say)
    return new Promise((resolve) => {
      let child;
      try { child = require('node:child_process').spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: false }); } catch (err) { resolve({ ok: false, error: String(err.message ?? err).slice(0, 200) }); return; }
      child.once('error', (err) => resolve({ ok: false, error: `Could not open a terminal: ${String(err.message ?? err).slice(0, 200)}` }));
      child.once('spawn', () => { child.unref(); resolve({ ok: true }); });
    });
  });
  ipcMain.handle('pick-folder', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: 'Choose your test-automation checkout' });
    return r.canceled ? null : r.filePaths[0];
  });

  createWindow();
  app.on('activate', () => { if (!win) createWindow(); });
}).catch(startFailed);

// Quitting closes Test Lab's terminals, not the sessions behind them: a ticket's session keeps testing in Claude Code
// and is found again at the next start. With a run in flight the question says exactly that, so nobody thinks a quit
// stops the run (or that Test Lab is needed for it to go on; only the posting of its result waits for Test Lab).
// The window checks never see a native dialog; they set their own answer (global.testLabAskQuit), or none and the app
// just quits.
// Something typed in Settings or in a draft and not saved is said in the same question (one question, whatever applies): a quit
// must not drop it without a word, the way no other way out of Settings does.
function unsavedInWindow() {
  if (!win || win.isDestroyed()) return Promise.resolve([]);
  return Promise.race([win.webContents.executeJavaScript('typeof unsavedAtQuit === "function" ? unsavedAtQuit() : []', true).catch(() => []), new Promise((r) => setTimeout(() => r([]), 1500))]).then((l) => (Array.isArray(l) ? l.map((x) => ({ draft: !!x?.draft, text: String(x?.text ?? x) })) : []));
}
function mayQuit(unsaved = []) {
  const runs = product?.inFlight?.() ?? []; const posts = product?.sending?.() ?? []; if (!runs.length && !unsaved.length && !posts.length) return true;
  const keys = runs.map((r) => r.key).join(', '); const many = runs.length > 1; const waits = runs.filter((r) => r.waiting).map((r) => r.key);
  const about = `${many ? 'Their sessions keep' : 'Its session keeps'} running in Claude Code and ${many ? 'go' : 'goes'} on testing while Test Lab is closed. Nothing is posted meanwhile: ${many ? 'the results are' : 'the result is'} read, and limits are watched again, when you open Test Lab.${waits.length ? ` ${waits.join(', ')} ${waits.length > 1 ? 'need' : 'needs'} your answer and will wait for it.` : ''} To stop ${many ? 'a run' : 'the run'}, press Stop on its ticket first.`;
  const typed = [['Settings', unsaved.filter((x) => !x.draft)], ['a draft', unsaved.filter((x) => x.draft)]].filter(([, l]) => l.length); const where = `${typed.map(([w]) => w).join(' and ')} ${typed.length > 1 ? 'hold' : 'holds'} something not saved`;
  const lost = typed.map(([w, l]) => `Not saved in ${w}, and dropped by quitting:\n${l.map((x) => x.text).join('\n')}`).join('\n\n');
  const cut = posts.length ? `${posts.join(', ')}: what has gone out stays in Jira. The rest is not sent; it waits for you when you open Test Lab.` : '';
  const message = posts.length ? `${posts.join(', ')} ${posts.length > 1 ? 'are' : 'is'} being posted${runs.length ? `, and ${keys} ${many ? 'are' : 'is'} being tested` : ''}${unsaved.length ? `, and ${where}` : ''}. Quit Test Lab?` : !runs.length ? 'Quit without saving?' : `${keys} ${many ? 'are' : 'is'} being tested${unsaved.length ? `, and ${where}` : ''}. Quit Test Lab?`;
  const detail = [cut, lost, runs.length ? about : ''].filter(Boolean).join('\n\n');
  const quit = posts.length && !unsaved.length && !runs.length ? 'Quit, leave the rest' : !runs.length ? 'Quit, drop it' : unsaved.length ? 'Quit: drop it, sessions keep running' : 'Quit, sessions keep running';
  if (HARNESS) return global.testLabAskQuit ? !!global.testLabAskQuit({ message, detail, buttons: [unsaved.length ? 'Keep editing' : 'Stay', quit] }) : true;
  return dialog.showMessageBoxSync({ type: 'question', message, detail, buttons: [unsaved.length ? 'Keep editing' : 'Stay', quit], defaultId: 0, cancelId: 0 }) === 1;
}
// Quitting with a terminal open: the terminals are closed first, those left earlier included, and the app leaves when their programs have ended
// (closePty sees to that; after five seconds whatever they do). node-pty reports a program's end from a thread of its own; when that
// report arrived while the app was already being taken down, the app died with an abort instead of quitting, which
// showed with several terminals open on a busy machine. The quit question is asked once, before any of this.
// Closing the window drops what is typed in it as a quit does, so it asks the same first. On Windows and Linux closing it is
// quitting: the quit's own question covers it, with the window still there to go back to.
function askBeforeClose(w) {
  let sure = false; let asking = false;
  w.on('close', (e) => {
    if (sure || quitAsked === 'yes') return; e.preventDefault(); if (asking || quitAsked) return;
    if (process.platform !== 'darwin') { app.quit(); return; }
    asking = true; unsavedInWindow().then((unsaved) => { asking = false; if (w.isDestroyed() || (unsaved.length && !mayClose(unsaved))) return; sure = true; w.close(); });
  });
}
function mayClose(unsaved) {
  const q = { message: 'Close without saving?', detail: `Not saved, and dropped by closing the window:\n${unsaved.map((x) => x.text).join('\n')}`, buttons: ['Keep editing', 'Close, drop it'] };
  if (HARNESS) return global.testLabAskClose ? !!global.testLabAskClose(q) : true;
  return dialog.showMessageBoxSync(win, { type: 'question', ...q, defaultId: 0, cancelId: 0 }) === 1;
}
let quitAsked = null; // null · 'asking' · 'yes'
const quitSays = (what) => { if (HARNESS) global.testLabQuitSays?.(what); }; // each step of a quit, for the window checks: a quit that hangs is then known by its last one
let leavingApp = null; // null: not quitting · 'closing': terminals are ending · 'go': nothing left to wait for
app.on('before-quit', (e) => {
  if (leavingApp === 'go') return;
  if (leavingApp === 'closing') { e.preventDefault(); return; }
  // the question first (once): what the window holds unsaved is asked of it, which takes a moment, so this quit is
  // put off and asked for again when the answer is yes
  if (quitAsked !== 'yes') {
    e.preventDefault(); if (quitAsked === 'asking') return; quitAsked = 'asking';
    unsavedInWindow().then((unsaved) => { if (mayQuit(unsaved)) { quitAsked = 'yes'; app.quit(); } else { quitAsked = null; if (!win) createWindow(); } });
    return;
  }
  const open = [term, ...sessionTerms.values(), ...leaving].filter(Boolean);
  const ended = open.map((t) => new Promise((done) => { try { t.pty.onExit(() => done()); } catch { done(); } }));
  quitSays(`closing ${open.length} terminal(s), pid ${open.map((t) => t.pty.pid).join(', ')}`);
  open.forEach((t, i) => ended[i].then(() => quitSays(`terminal ${t.pty.pid} ended`)));
  noteCutPastes();
  closeConsole(); quitSays('the coordinator console is closed'); for (const k of [...sessionTerms.keys()]) closeSession(k); for (const t of [...leaving]) { leaving.delete(t); dropPty(t); }
  quitSays('the session terminals are closed'); product?.close(); quitSays('the runs are let go');
  if (!open.length && !closing.size) { leavingApp = 'go'; return; }
  e.preventDefault(); leavingApp = 'closing';
  // (the wait has an end for whatever cannot be ended at all; closePty ends a program after a second by itself)
  Promise.race([Promise.all([...ended, ...closing]), new Promise((r) => setTimeout(r, 5000))]).then(() => { setTimeout(() => { leavingApp = 'go'; quitSays('leaving'); app.quit(); }, 50); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
