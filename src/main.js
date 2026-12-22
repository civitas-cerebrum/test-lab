// Test Lab: a desktop window onto the QA loop's files.
// It never writes under .achilles/. It writes only what the Settings screen saves (the workflow's
// own env files), and its only network use is optional read-only Jira lookups for ticket titles.
const { app, BrowserWindow, Menu, Notification, dialog, ipcMain, protocol, safeStorage, shell } = require('electron');
const { setupProduct } = require('./product');
const fs = require('node:fs');
const path = require('node:path');
const { pkgDir } = require('./pkgdir');
const { launcher } = require('./winbin');
const { Readable } = require('node:stream');
const { buildModel, ticketDetail, publicModel, loadSettings } = require('./indexer');
const settings = require('./settings');
const { createJira } = require('./jira');
const { readSteps } = require('./trace');
const { coordination, sessions: allSessions, forceCoordinator, rememberIn, remember, sessionsHome } = require('./coordination');
const coord = require('./coordinator');
const legacy = require('./legacy');
const { createAssistant, sendToCoordinator, TICKET_SYSTEM } = require('./assistant');
const { ticketContext } = require('./product/ticket');
const os = require('node:os');
const loop = require('./loop');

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
const assistants = new Map(); // ticket key -> its assistant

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
function closeConsole() { if (term) { const t = term; term = null; try { t.pty.kill(); } catch { /* gone */ } } }
async function openConsole(sender, { cols = 100, rows = 30 } = {}) {
  closeConsole();
  const co = coordination(model).coordinator;
  if (!co) return { ok: false, error: 'No coordinator session is running. The console attaches to a coordinator session; a project\'s runs are followed and answered on their ticket in the Projects view.' };
  const claudeBin = findBin('claude', process.env.TEST_LAB_CLAUDE_BIN);
  if (!/^[a-f0-9]{6,12}$/.test(co.job) || !((await loop.listSessions(claudeBin)) ?? []).some((s) => s.id === co.job)) return { ok: false, error: 'The coordinator session is not in Claude Code\'s list of sessions' };
  let pty;
  const l = launcher(claudeBin);
  try { pty = loadPty().spawn(l.file, [...l.pre, 'attach', co.job], { name: 'xterm-256color', cols: Math.max(40, Math.min(300, cols | 0)), rows: Math.max(10, Math.min(120, rows | 0)), cwd: os.homedir(), env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' } }); }
  catch (err) { return { ok: false, error: `The terminal could not start: ${String(err.message ?? err).slice(0, 200)}` }; }
  const mine = { pty, job: co.job };
  term = mine;
  pty.onData((d) => { if (term === mine && !sender.isDestroyed()) sender.send('console-data', d); });
  pty.onExit(() => { if (term === mine) { term = null; if (!sender.isDestroyed()) sender.send('console-exit'); } });
  return { ok: true, job: co.job, name: co.name };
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
function loopStatus() {
  const co = coordination(model);
  const events = co.coordinator ? loop.transcript({ coordinator: co.coordinator }).events : [];
  const pr = prefs?.read() ?? {};
  let h = loop.health({ model, coordinator: co.coordinator, events, running, mode: coord.modeOf(pr), seeWatcher: legacy.present });
  if (h.status === 'down' && pr.stoppedByUser) h = { ...h, label: 'stopped by you', reason: 'You stopped the coordinator. Test Lab does not start it again until you start it (or switch "keep running" off and on).' };
  else if (h.status === 'down' && ensuring) h = { ...h, label: 'starting', reason: 'Test Lab is starting the coordinator.' };
  else if (h.status === 'down' && startProblem) h = { ...h, label: startProblem.kind === 'trust' ? 'needs your OK' : 'could not start', reason: `${startProblem.why} ${startProblem.next}`, problem: startProblem };
  else if (h.status === 'down' && pr.keepRunning && ensureWhy && !/^(running|starting|checking)/.test(ensureWhy)) h = { ...h, reason: `${h.reason} Test Lab did not start one: ${ensureWhy}.` };
  // A project's own runs (the Projects view) are a loop too: without a coordinator session, or when a run
  // waits for the person, they decide what the panel says, instead of "not running" over a run in progress.
  let p = null; try { p = productHealth(); } catch { /* the product is not set up yet */ }
  const pick = p && (p.status === 'needs-you' || h.status === 'down') ? p : h;
  // the coordinator's own problem (a folder to trust, a failed start) is kept whatever status is shown
  const problem = h.status === 'down' && startProblem ? startProblem : null;
  // the coordinator's own state, whatever the project's status shows (the console and its pill read this)
  const own = { status: h.status, mode: h.mode, label: h.label, reason: h.reason };
  return { ...pick, own, problem, coordinatorLabel: problem ? h.label : null, coordinator: co.coordinator ? { name: co.coordinator.name, job: co.coordinator.job } : null, keepRunning: !!pr.keepRunning, watcher: co.coordinator?.owned === false ? !!co.coordinator.watching && !!running?.has(co.coordinator.job) : !!pr.watcher, attached: co.coordinator?.owned === false, asked: asked && asked.job === co.coordinator?.job ? asked : null, ...(() => { const w = coordWorkspace(); return { workspace: w, workspaceTrusted: w ? coord.trusted(claudeConfig(), w) : false, workspaceRecord: w ? coord.trustRecord(w) : null, coordDir: w ? coord.coordDirFor(w) : null }; })(), stoppedByUser: !!pr.stoppedByUser, starting: ensuring, why: ensureWhy };
}
function productHealth() {
  if (!product) return null;
  const all = product.projects.all().projects ?? [];
  let watching = null;
  for (const proj of all) {
    const st = product.pipeline.status(proj.id);
    const ref = { pid: proj.id, project: proj.name };
    if (st.active) {
      const key = st.active.key;
      const reqs = st.active.requests ?? [];
      if (reqs.length) {
        const questions = reqs.flatMap((r) => (r.kind === 'permission'
          ? [{ question: `Allow ${r.tool ?? 'a tool'}: ${String(r.text ?? '').slice(0, 300)}`, options: ['allow', 'deny'] }]
          : (r.questions ?? []).map((q) => ({ question: String(q.question ?? ''), options: (q.options ?? []).map((o) => String(o?.label ?? o)) }))));
        return { status: 'needs-you', label: 'waiting for you', reason: `${proj.name}: open the ticket to answer it (the board's ticket page or the Projects view).`, questions, product: { ...ref, key } };
      }
      return { status: 'working', label: `running ${key}`, reason: `${proj.name} is testing ${key}.`, product: { ...ref, key } };
    }
    if (st.on && !st.auto && !watching) watching = { status: 'idle', label: `watching ${proj.name}`, reason: `${proj.name} checks Jira for tickets to test.`, product: ref };
  }
  return watching;
}
async function watchHealth() {
  let list = null;
  try { list = await loop.listSessions(findBin('claude', process.env.TEST_LAB_CLAUDE_BIN)); if (list) running = new Map(list.map((x) => [x.id, x])); } catch { /* keep the last answer */ }
  writeHolds();
  takeProposals();
  tellAuto();
  ensureCoordinator(list).catch(() => {});
  let h; try { h = loopStatus(); } catch { return; }
  const was = lastHealth; lastHealth = h.status;
  if (was && was !== h.status) win?.webContents.send('loop-health');
  if (h.status !== 'needs-you') { needSince = 0; needTold = false; } else if (!needSince) needSince = Date.now();
  const tellNeed = h.status === 'needs-you' && !needTold && Date.now() - needSince >= 55_000;
  if (tellNeed) needTold = true;
  // a project's events (questions, drafts, failed runs and posts) are told by its pipeline; here the loop and the coordinator
  if (tellNeed && !h.product) notifier?.event({ kind: 'needs-you', id: `loop:${needSince}`, target: { screen: 'console' }, title: 'The QA loop is waiting for you', body: h.questions?.[0]?.question ?? h.reason ?? '' });
  let co = null; try { co = coordination(model).coordinator; } catch { /* no model yet */ }
  const up = !!co && !!running?.has(co.job);
  if (coordWasUp && !up && !prefs?.read().stoppedByUser) notifier?.event({ kind: 'coordinator', id: `stopped:${co?.job ?? ''}:${Date.now()}`, target: { screen: 'console' }, title: 'The QA coordinator stopped', body: prefs?.read().keepRunning ? 'Test Lab is starting it again; the console says how it goes.' : 'Keep running is off: start it from the console.' });
  coordWasUp = up;
  if (startProblem && !up) notifier?.event({ kind: 'coordinator', id: `problem:${startProblem.kind}:${startProblem.folder ?? ''}:${startProblem.why}`, target: { screen: 'coordinator' }, title: startProblem.kind === 'trust' ? 'The QA coordinator needs your OK' : 'The QA coordinator could not start', body: startProblem.why });
}

// The persistent coordinator. By default Test Lab keeps one running: when none runs it continues the remembered one
// (with its conversation) or, on a machine without one, starts one in ready mode. It never fights the person: a
// coordinator they stopped from Test Lab stays stopped until they start it, and "keep running" switches all of it off.
// Test runs (TEST_LAB_HARNESS) only do this against a stand-in claude, never the real one.
let prefs = null; // coordinator-settings.json
let legacyCoordDir = null; // <data>/coordination: where the exchange files used to be; moved once into the workspace
let startProblem = null; // why the last start could not happen: { kind: 'trust' | 'failed', folder, why, next }
const claudeConfig = () => (!app.isPackaged && process.env.TEST_LAB_CLAUDE_CONFIG) || path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json');
let ensuring = false; let ensureFailedAt = 0; let ensureWhy = null; let ensureKey = null; let continueFailed = null; // the job whose continue failed
const AUTO_ALLOWED = () => !HARNESS || !!process.env.TEST_LAB_CLAUDE_BIN;
const claudeBin = () => findBin('claude', process.env.TEST_LAB_CLAUDE_BIN);
const loopWorkspace = () => loadSettings().workspace ?? model?.workspace ?? null;
// One coordinator in the checkout (or the active project's folder); the other projects' folders are passed to it.
// It runs in the folder that holds the projects, so the owner's project memory and CLAUDE.md apply (src/coordinator.js).
function coordinatorPlan() {
  const checkout = loopWorkspace();
  let folders = [];
  try { folders = (product?.projects.all().projects ?? []).map((x) => x.repo).filter(Boolean); } catch { folders = []; }
  const pr = prefs.read();
  const cwd = coord.chooseFolder({ workspace: checkout, folders, home: os.homedir(), override: pr.folder ?? null });
  return { cwd, checkout, folders, heldFile: cwd ? heldPathOf(cwd) : null, mode: coord.modeOf(pr) };
}
// Test Lab and the coordinator exchange files in <workspace>/.testlab/coordination: inside the folder the coordinator
// runs in (the remembered one's own folder, else where Test Lab would start it), which Claude Code lets it use already.
const heldPathOf = (cwd) => path.join(coord.coordDirFor(cwd), 'held-by-projects.json');
function coordWorkspace() { let c = null; try { c = coordination(model).coordinator; } catch { /* no model yet */ } return c?.cwd ?? coordinatorPlan().cwd ?? null; }
const coordDir = () => { const w = coordWorkspace(); return w ? coord.coordDirFor(w) : null; };
// created on demand (and the old data folder's files moved in, once)
function ensureCoordDir() { const w = coordWorkspace(); if (!w) return null; try { return coord.prepareCoordDir(w, { legacy: legacyCoordDir }); } catch { return null; } }
function migrateCoordDir() { if (legacyCoordDir && fs.existsSync(legacyCoordDir) && !fs.existsSync(path.join(legacyCoordDir, 'MOVED.txt'))) ensureCoordDir(); }
// a session started outside Test Lab goes on under its own instructions: no Test Lab prompt, no extra folders
const argsFor = (stopped, request = null) => { if (stopped?.owned === false) return coord.continueOwnArgs(stopped); const plan = coordinatorPlan(); const cwd = stopped?.cwd ?? plan.cwd; return coord.startArgs({ stopped, ...plan, heldFile: heldPathOf(cwd), request }); };
function writeHolds() {
  const dir = coordDir();
  if (!dir || !product) return;
  try {
    const holds = coord.projectHolds((product.projects.all().projects ?? []).map((x) => ({ name: x.name, status: product.pipeline.status(x.id) })));
    const file = path.join(dir, 'held-by-projects.json');
    if (!holds.length && !fs.existsSync(file)) return; // nothing held: no folder needed yet
    ensureCoordDir(); coord.writeHolds(file, holds);
  } catch { /* next tick */ }
}
// Start (no coordinator) or continue (a stopped one). Shared by the button and the automatic start, so two never overlap.
// request: a relayed request the owner confirmed, handed over in the start (or continue) prompt itself.
// check: skip a start Claude Code's record says it would refuse. "try again" passes false: Claude Code itself decides.
async function startCoordinator(c, request = null, { check = true } = {}) {
  if (ensuring) return { ok: false, error: 'Test Lab is already starting the coordinator' };
  // a start in a folder Claude Code does not trust fails: say so, and let the owner answer Claude Code's prompt first
  const resumeIt = !!c?.sessionId;
  const plan = coordinatorPlan();
  const need = coord.foldersOf(argsFor(resumeIt ? c : null, request), resumeIt ? c.cwd : plan.cwd);
  const doubt = check ? need.find((f) => !coord.trusted(claudeConfig(), f)) : null;
  const ws = resumeIt ? c.cwd : plan.cwd;
  if (doubt) { startProblem = { ...coord.explainStart({ folder: doubt, workspace: ws }), allow: true, recordAt: coord.trustRecord(doubt) }; return { ok: false, trust: doubt, error: `${startProblem.why} ${startProblem.next}` }; }
  ensuring = true;
  try {
    migrateCoordDir(); writeHolds();
    const r = await loop.control({ action: 'start', claudeBin: claudeBin(), workspace: loopWorkspace(), cwd: coordinatorPlan().cwd, job: c?.job ?? null, coordinator: c, args: (stopped) => argsFor(stopped, request) });
    if (r.ok && r.job && !c) remember({ job: r.job, name: coord.NAME }, { owned: true });
    if (r.ok) startProblem = null;
    else if (/ is already running$/.test(r.error ?? '')) return r; // one loop at a time: not a start problem to show
    else {
      const named = /trust/i.test(r.error ?? '') ? need.find((f) => String(r.error).includes(f)) ?? ws : null;
      // refused by Claude Code itself: held until the owner presses try again, whatever the record says
      // refused by Claude Code as not trusted: the same question (Allow) for the folder it named, one this start needs
      startProblem = { ...coord.explainStart({ folder: named, workspace: ws, error: r.error }), refused: true, ...(named ? { allow: true, recordAt: coord.trustRecord(named) } : {}) };
      if (named && path.resolve(named) !== path.resolve(ws)) Object.assign(startProblem, { why: `Claude Code refused to start: it does not trust ${named}, which the coordinator needs.`, next: 'Press "let it use the folder…" and Allow: Test Lab records your OK in Claude Code\'s settings for that folder only and starts the coordinator.' });
      return { ...r, trust: named, error: `${startProblem.why} ${startProblem.next}` };
    }
    return r;
  } finally { ensuring = false; }
}
async function ensureCoordinator(list, force = false, check = true) {
  if (!AUTO_ALLOWED() || !prefs || ensuring) return;
  // waiting for the owner to let Claude Code use a folder: no start is tried until Claude Code's record says it may.
  // A refusal by Claude Code itself waits for "try again": no start on every check.
  if (startProblem?.kind === 'trust' && !force) {
    if (startProblem.refused) { ensureWhy = 'Claude Code refused the start; waiting for you to try again'; return; }
    if (!coord.trusted(claudeConfig(), startProblem.folder)) { ensureWhy = 'waiting for you to let it use the folder'; return; }
    startProblem = null; force = true;
  }
  const c = coordination(model).coordinator;
  if (force) { ensureFailedAt = 0; ensureKey = coord.decide({ prefs: prefs.read(), live: list, coordinator: c, workspace: loopWorkspace(), cwd: coordinatorPlan().cwd, noContinue: !!c && continueFailed === c.job }).key ?? null; }
  const d = coord.decide({ prefs: prefs.read(), live: list, coordinator: c, workspace: loopWorkspace(), cwd: coordinatorPlan().cwd, busy: ensuring, failedAt: ensureFailedAt, previous: ensureKey, noContinue: !!c && continueFailed === c.job });
  ensureWhy = d.why; ensureKey = d.key ?? null;
  if (d.action === 'none') return;
  const r = await startCoordinator(d.action === 'continue' ? c : null, null, { check });
  ensureKey = null;
  if (!r.ok) { ensureFailedAt = d.action === 'continue' ? 0 : Date.now(); if (d.action === 'continue' && !r.trust) continueFailed = c.job; ensureWhy = `could not ${d.action}: ${r.error}`; } else ensureFailedAt = 0;
  setTimeout(() => { refresh(true); watchHealth(); win?.webContents.send('loop-health'); }, 1500);
}
// "try again", and the moment a folder is trusted: act now, not at the next check
async function ensureNow({ check = true } = {}) {
  const list = await loop.listSessions(claudeBin());
  if (list) running = new Map(list.map((x) => [x.id, x]));
  await ensureCoordinator(list, true, check);
  setTimeout(() => { watchHealth(); win?.webContents.send('loop-health'); }, 300);
}

// The ticket watcher switch. A running coordinator is stopped and continued in its own conversation with the other
// mode's prompt (Claude Code has no way to hand a running session a prompt). One that is not running only has the
// choice stored; it gets it when it next starts.
// The coordinator auto-run stands for in a project, or null when Test Lab's own runner tests its tickets.
const setAsked = (v) => { asked = v; try { prefs.set({ asked: v }); } catch { /* kept in memory */ } };
let asked = null; // { job, on, at }: what an attached session was last asked to do with its watcher
let coSeen = { at: 0, c: null }; // read at most once a second: every run event asks
function coordinatorNow() { if (Date.now() - coSeen.at > 1000) { let c = null; try { c = coordination(model).coordinator; } catch { /* no model yet */ } coSeen = { at: Date.now(), c }; } return coSeen.c; }
function autoRunnerFor(project) {
  if (!prefs || !project?.repo) return null;
  const c = coordinatorNow(); const ws = loopWorkspace();
  const serves = !!ws && (coord.inside(ws, project.repo) || coord.inside(project.repo, ws));
  const pipeline = [project.repo, serves ? ws : null].some((d) => d && fs.existsSync(path.join(d, '.achilles', 'pipeline')));
  return coord.autoRunner({ pipeline, serves, coordinator: c, up: !!c && !!running?.has(c.job), prefs: prefs.read(), asked, seeWatcher: legacy.present });
}
let autoTold = null; // the window is told when what the switch shows changed by itself (the session started or ended its watcher)
function tellAuto() {
  const all = product?.projects.all().projects ?? []; const now = JSON.stringify(all.map((p) => [p.id, product.pipeline.auto(p.id)]));
  if (autoTold !== null && now !== autoTold && win && !win.webContents.isDestroyed()) for (const p of all) win.webContents.send('studio-changed', { pid: p.id });
  autoTold = now;
}
// An attached session (started outside Test Lab) is never stopped, continued or given Test Lab's prompt by the switch:
// it is asked, once per click, in its own conversation, and the switch then shows what it does.
async function askAttached(c, on, list) {
  const who = c.name ?? 'The coordinator';
  if (!list.some((x) => x.id === c.job)) return on ? { ok: false, error: `${who} is stopped. Start it in the console first, or let Test Lab start its own session in Settings → Coordinator.` } : { ok: true, note: `${who} is stopped, so nothing watches Jira.` };
  if (legacy.present && !!c.watching === on) { setAsked(null); return { ok: true, note: on ? `${who} already watches Jira.` : `${who} is not watching Jira.` }; }
  if (asked && asked.job === c.job && asked.on === on && Date.now() - asked.at < 60e3) return { ok: true, note: `${who} was asked a moment ago.` };
  const r = await sendToCoordinator({ bin: findBin('lets-code', process.env.TEST_LAB_LETS_CODE_BIN), claudeBin: claudeBin(), sessionId: c.sessionId, text: coord.askWatcher(on) });
  if (!r.ok) return { ok: false, error: `${who} could not be asked: ${r.error}. Tell it in the console instead: "${on ? 'start' : 'stop'} the QA pipeline".` };
  setAsked({ job: c.job, on, at: Date.now() });
  return { ok: true, note: `Asked ${who} to ${on ? 'start' : 'stop'} its ticket watcher.` };
}
// The sessions Test Lab can attach to: Claude Code background sessions in, above or inside a project's folder.
async function attachable() {
  const list = await loop.listSessions(claudeBin()); const cur = coordination(model).coordinator;
  const folders = [loopWorkspace(), ...(product?.projects.all().projects ?? []).map((p) => p.repo)].filter(Boolean);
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
  if (pick.current) return { ok: true, note: `${pick.name} is already the coordinator.` };
  const cur = coordination(model).coordinator;
  const list = await loop.listSessions(claudeBin());
  if (!list) return { ok: false, error: 'Claude Code did not give its list of sessions, so nothing was changed.' };
  if (cur && cur.owned !== false && list.some((x) => x.id === cur.job)) return { ok: false, error: `${cur.name ?? 'The coordinator'}, which Test Lab started, is still running. Stop it in the console first: two loops would claim the same tickets.` };
  remember({ job: pick.job, name: pick.name }, { owned: false });
  afterSwitch();
  return { ok: true, note: `Attached to ${pick.name}. It keeps its own instructions; auto-run now shows and asks for its ticket watcher.` };
}
// Test Lab's own session instead of the attached one. The attached one is not stopped for it: the person does that.
async function startOwn() {
  const cur = coordination(model).coordinator;
  const list = await loop.listSessions(claudeBin());
  if (!list) return { ok: false, error: 'Claude Code did not give its list of sessions, so nothing was started.' };
  if (cur && list.some((x) => x.id === cur.job)) return { ok: false, error: `${cur.name ?? 'The coordinator'} is running. Stop it first: two loops would claim the same tickets.` };
  const r = await startCoordinator(null);
  if (!r.ok) return r;
  prefs.set({ stoppedByUser: false, keepRunning: true }); afterSwitch();
  return { ok: true, note: 'Test Lab started its own coordinator.' };
}
async function setWatcher(on) { coSeen = { at: 0, c: null }; const r = await switchWatcher(on); coSeen = { at: 0, c: null }; tellAuto(); return r; }
async function switchWatcher(on) {
  const want = !!on;
  const co = coordination(model);
  const c = co.coordinator;
  const list = await loop.listSessions(claudeBin());
  if (!list) return { ok: false, error: 'Claude Code did not give its list of sessions, so the watcher was not switched.' };
  if (c && c.owned === false) return askAttached(c, want, list);
  // Test Lab's own session, stopped, and auto-run asked for: start it now, with the watcher
  if (want && c && !list.some((x) => x.id === c.job)) {
    prefs.set({ watcher: true, stoppedByUser: false });
    const r = await startCoordinator(c);
    setTimeout(() => { refresh(true); watchHealth(); }, 1500);
    return r.ok ? { ok: true, note: 'The coordinator was started and watches Jira for tickets.' } : r;
  }
  if (!c || !list.some((x) => x.id === c.job)) { prefs.set({ watcher: want }); setTimeout(() => watchHealth(), 200); return { ok: true, note: want ? 'The ticket watcher is on: the coordinator watches Jira from its next start.' : 'The ticket watcher is off: the coordinator starts in ready mode.' }; }
  let own = null; try { own = JSON.parse(fs.readFileSync(path.join(coordDir(), 'held-by-coordinator.json'), 'utf8')).tickets?.[0] ?? null; } catch { /* none */ }
  const cur = co.tickets.find((t) => t.item === 'current');
  const held = cur ?? (own ? { ticket: own.key ?? String(own) } : null);
  if (held) return { ok: false, error: `The coordinator holds ${held.subtask ?? held.ticket} right now. Switching the watcher restarts its session, which would interrupt that ticket. Let it finish, or tell it in the console.` };
  if (ensuring) return { ok: false, error: 'Test Lab is starting the coordinator; try again in a moment.' };
  ensuring = true;
  try {
    closeConsole();
    const stop = await loop.control({ action: 'stop', claudeBin: claudeBin(), job: c.job });
    if (!stop.ok) return stop;
    // continuing a session Claude Code still lists would start a copy of it: wait until it is gone
    let gone = false;
    for (let i = 0; i < 40 && !gone; i += 1) { const l = await loop.listSessions(claudeBin()); gone = !!l && !l.some((x) => x.id === c.job); if (!gone) await new Promise((r) => setTimeout(r, 500)); }
    prefs.set({ watcher: want, stoppedByUser: false });
    if (!gone) return { ok: false, error: 'The coordinator was stopped but Claude Code still lists it; Test Lab continues it with the new mode once it is gone.' };
  } finally { ensuring = false; }
  const r = await startCoordinator(c);
  setTimeout(() => { refresh(true); watchHealth(); }, 1500);
  return r.ok ? { ok: true, note: want ? 'The coordinator now watches Jira for tickets.' : 'The coordinator is in ready mode: it waits for you and picks up no ticket.' } : r;
}

// Bugs the coordinator proposes join a ticket's approval queue through the pipeline's propose path (the one the ticket
// assistant uses), on a ticket a project here has. This Test Lab may not have that path yet: the proposal is then
// answered with why, and nothing else happens.
function proposeFor(key, input) {
  if (typeof product?.pipeline?.propose !== 'function') return { ok: false, error: 'This Test Lab cannot take proposed bugs yet (it needs the ticket assistant\'s propose-bugs change). Show the bug to the owner instead.' };
  for (const p of product.projects.all().projects ?? []) if (product.pipeline.status(p.id).tickets.some((t) => t.key === key)) return product.pipeline.propose(p.id, key, input);
  return { ok: false, error: `${key} is not a ticket of a Test Lab project on this computer, so it has no approval queue.` };
}
function takeProposals() { const d = coordDir(); if (d) { try { coord.takeProposals(path.join(d, 'proposals'), proposeFor); } catch { /* next tick */ } } }

// Requests the assistants hand to the coordinator. Each is made by Test Lab from a to-coordinator block in a reply,
// with the owner's own message attached here (not by the model), and is sent only when the owner clicks send.
const relays = new Map(); // id -> request
const relayDir = () => path.join(coordDir(), 'requests');
function relayPublic(q) {
  let status = null; try { status = JSON.parse(fs.readFileSync(path.join(relayDir(), `${q.id}.status.json`), 'utf8')); } catch { /* not yet */ }
  const pr = prefs.read(); const co = coordination(model).coordinator;
  const up = !!co && !!running?.has(co.job);
  return { id: q.id, key: q.key, text: q.text, userText: q.userText, state: q.state, sentAt: q.sentAt ?? null, via: q.via ?? null, error: q.error ?? null,
    progress: status ? { status: String(status.status ?? '').slice(0, 20), summary: String(status.summary ?? '').slice(0, 300) } : null,
    coordinator: { up, name: co?.name ?? null, off: !up && (!pr.keepRunning || pr.stoppedByUser), why: !pr.keepRunning ? 'Keep running is off.' : pr.stoppedByUser ? 'You stopped it.' : null } };
}
// One stored request: from the ticket agent's request_coordinator tool, or a to-coordinator block of the tool-less assistant.
function relayStore(key, text, userText) {
  const id = `rq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const q = { id, key, text: String(text).slice(0, 2000), userText: String(userText ?? '').slice(0, 8000), state: 'pending', at: new Date().toISOString() };
  relays.set(id, q); if (relays.size > 200) relays.delete(relays.keys().next().value);
  return relayPublic(q);
}
const relaysFrom = (key, userText, reply) => coord.requestBlocks(reply).map((text) => relayStore(key, text, userText));
async function sendRelay(id, edited) {
  const q = relays.get(String(id));
  if (!q) return { ok: false, error: 'That request is gone; ask the assistant again.' };
  if (q.state !== 'pending') return { ok: false, error: `That request was already ${q.state}.` };
  if (typeof edited === 'string' && edited.trim()) q.text = edited.trim().slice(0, 2000);
  const pr = prefs.read();
  const co = coordination(model);
  const list = await loop.listSessions(claudeBin());
  const c = co.coordinator; const up = !!c && !!list?.some((x) => x.id === c.job);
  if (!up && (!pr.keepRunning || pr.stoppedByUser)) return { ok: false, off: true, error: 'The coordinator is not running and Test Lab is not keeping it running. Start it first.' };
  const flight = co.tickets.find((t) => t.ticket === q.key || t.subtask === q.key);
  let project = null; let runs = [];
  try { for (const p of product.projects.all().projects ?? []) { const t = product.pipeline.status(p.id).tickets.find((x) => x.key === q.key); if (t) { project = p.name; runs = (t.runs ?? []).slice(-3).map((r) => r.id); } } } catch { /* no projects */ }
  if (flight?.run?.run) runs.push(flight.run.run);
  ensureCoordDir();
  const file = path.join(relayDir(), `${q.id}.json`);
  fs.mkdirSync(relayDir(), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ id: q.id, ticket: q.key, request: q.text, ownerMessage: q.userText, confirmedAt: new Date().toISOString() }, null, 2));
  const body = coord.relayMessage({ id: q.id, key: q.key, request: q.text, userText: q.userText, runs, project, file });
  q.state = 'sending';
  let r;
  if (up) { r = await sendToCoordinator({ bin: findBin('lets-code', process.env.TEST_LAB_LETS_CODE_BIN), claudeBin: claudeBin(), sessionId: c.sessionId, text: body }); q.via = 'message'; }
  else if (c && c.owned === false) r = { ok: false, error: `${c.name ?? 'The coordinator'} is a session you started outside Test Lab and it is not running: Test Lab does not continue it with a new prompt. Start it yourself, then send again.` };
  else { r = await startCoordinator(c?.sessionId ? c : null, body); q.via = c?.sessionId ? 'continued the coordinator with it' : 'started the coordinator with it'; setTimeout(() => { refresh(true); watchHealth(); }, 1500); }
  if (r.ok) { q.state = 'sent'; q.sentAt = new Date().toISOString(); } else { q.state = 'pending'; q.error = r.error; try { fs.rmSync(file); } catch { /* gone */ } }
  return r.ok ? { ok: true, request: relayPublic(q) } : { ok: false, error: r.error, request: relayPublic(q) };
}

// What the assistant is told each turn: only what the window already shows. No file contents, no secret values.
// The board's reading of a ticket, cut down for the ticket assistant: results, defects, writes, criteria.
function boardBrief(d) {
  const clip = (v, n) => { const t = String(v ?? ''); return t.length > n ? `${t.slice(0, n)}…` : t; };
  return {
    title: d.ticket?.title ?? null, jiraStatus: d.ticket?.jiraStatus ?? null,
    criteria: d.criteria ?? null,
    stages: (d.stages ?? []).slice(-10).map((x) => ({ stage: x.stage ?? x.name ?? null, outcome: x.outcome ?? null, at: x.at ?? null, runId: x.runId ?? null })),
    scenarios: (d.scenarios ?? []).slice(0, 60).map((x) => ({ id: x.id, title: x.title ?? null, result: x.result ?? x.status ?? null })),
    defects: (d.bugs ?? []).map((b) => ({ id: b.id, verdict: b.verdict, severity: b.severity, title: b.title, steps: b.steps, expected: b.expected, actual: b.actual, rootCause: b.rootCause, nextAction: b.nextAction, filed: b.filed })),
    writes: (d.writes ?? []).slice(0, 20), reworks: (d.reworks ?? []).map((r) => ({ key: r.key, title: r.title ?? null, status: r.status ?? null })),
    verification: d.verification ?? null,
    runs: (d.runs ?? []).slice(-6).map((r) => ({ id: r.id ?? r.run ?? null, workflow: r.workflow ?? null, outcome: r.outcome ?? r.status ?? null, dir: r.dir })),
    answered: clip(JSON.stringify(d.answered ?? []), 3000),
  };
}

// Only files under the roots the model reads are ever served or opened, and never a secrets file.
function allowed(p) {
  if (typeof p !== 'string' || !model) return null;
  let realPath;
  try { realPath = fs.realpathSync(p); } catch { return null; }
  if (settings.isSecretFile(realPath) || settings.isSecretFile(p)) return null;
  return model.roots.some((root) => realPath === root || realPath.startsWith(root + path.sep)) ? realPath : null;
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
    if (!st.workspace) st.workspace = product?.projects.active()?.repo ?? null; // a project's folder is the workspace when no loop is attached
    // the lanes take the project's test environment name (its first environment); "test env" when none is set
    // the project's own Settings field wins over the loop config's testEnv
    if (product?.projects.active() && (product.projects.active().testEnv || !st.testEnv)) st.testEnv = require('./product/projects.js').testEnvName(product.projects.active());
    model = buildModel(st, jira?.issues() ?? {});
  } catch (err) { console.error('index failed', err); return; }
  const { generatedAt, ...rest } = publicModel(model);
  const next = JSON.stringify(rest);
  if (next !== digest || force) {
    digest = next;
    win?.webContents.send('model-changed');
  }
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
  for (const dir of [path.join(ws, '.achilles', 'pipeline'), path.join(ws, '.achilles', 'pipeline', 'tickets'), path.join(ws, '.achilles', 'runs')]) {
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
const HARNESS = !app.isPackaged && !!process.env.TEST_LAB_HARNESS;
// Everything that opens something outside the window goes through here. Under the window checks nothing is opened: it is
// recorded, so a check that clicks a link can never put a browser tab or a Finder window on the person's screen.
const noted = (r) => (what) => { (global.testLabOpened ??= []).push(what); return r; };
const desk = HARNESS ? { openExternal: noted(Promise.resolve()), openPath: noted(Promise.resolve('')), showItemInFolder: noted() } : { openExternal: (u) => shell.openExternal(u), openPath: (p) => shell.openPath(p), showItemInFolder: (p) => shell.showItemInFolder(p) };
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
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//.test(url)) desk.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('lab://app/')) { e.preventDefault(); if (/^https?:\/\//.test(url)) desk.openExternal(url); } });
  win.on('closed', () => { win = null; });
  if (SHOW_HARNESS) win.showInactive();
  win.loadURL('lab://app/index.html');
  // the window checks reach the product (in dev, under the harness only) through a getter: it is set up after this
  if (HARNESS) require(path.resolve(process.env.TEST_LAB_HARNESS))(win, app, () => product);
}

app.whenReady().then(() => {
  // From source, show the app icon in the Dock; a built app carries it in its bundle.
  if (process.platform === 'darwin' && !app.isPackaged && !HARNESS) { try { app.dock.setIcon(path.join(__dirname, '..', 'build', 'icon.png')); } catch { /* no icon file */ } }
  if (!app.isPackaged && process.env.TEST_LAB_COORDINATOR_JOB) forceCoordinator(process.env.TEST_LAB_COORDINATOR_JOB);
  if (!app.isPackaged && process.env.TEST_LAB_SESSIONS_HOME) sessionsHome(process.env.TEST_LAB_SESSIONS_HOME);
  rememberIn(path.join(app.getPath('userData'), 'coordinator.json'));
  prefs = coord.createPrefs(path.join(app.getPath('userData'), 'coordinator-settings.json'));
  asked = prefs.read().asked ?? null;
  legacyCoordDir = path.join(app.getPath('userData'), 'coordination');
  // a ticket the coordinator holds is not started by a project run (and the coordinator is told which tickets the runs hold)
  const heldElsewhere = (key) => {
    if (!model) return null;
    const co = coordination(model);
    return coord.coordinatorHold(co, key) ?? coord.listedHold(path.join(coordDir() ?? legacyCoordDir, 'held-by-coordinator.json'), key, co.coordinator?.name ?? 'the QA coordinator');
  };
  notifier = require('./notify').createNotifier({ Notification: HARNESS ? harnessNotification() : Notification, file: path.join(app.getPath('userData'), 'notifications.json'), onClick: openTarget });
  if (HARNESS) global.testLabNotify = (ev) => notifier.event(ev); // window checks raise notifications directly
  product = setupProduct({ app, ipcMain, safeStorage, Notification, notifyEvent: (ev) => notifier.event(ev), heldElsewhere, autoRunner: autoRunnerFor, setAutoRunner: setWatcher, relay: (key, text, userText) => relayStore(key, text, userText), send: (ch, payload) => { if (win && !win.webContents.isDestroyed()) win.webContents.send(ch, payload); }, onProjectsChanged: () => refresh(true) });
  protocol.handle('lab', handle);
  jira = createJira({
    cacheFile: path.join(app.getPath('userData'), 'jira-titles.json'),
    site: () => model?.jiraSite ?? null,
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
  ipcMain.handle('reveal', (_e, p) => { const file = allowed(p); if (file) desk.showItemInFolder(file); return !!file; });
  ipcMain.handle('open-path', async (_e, p) => { const file = allowed(p); return file ? desk.openPath(file) : 'not allowed'; });
  ipcMain.handle('open-external', (_e, url) => { if (/^https?:\/\//.test(String(url))) desk.openExternal(String(url)); });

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
  // The ticket assistant: one conversation per ticket, fed everything Test Lab knows about that ticket on every message.
  const ticketChat = (key) => {
    if (!assistants.has(key)) {
      if (assistants.size >= 12) { const [old, a] = assistants.entries().next().value; a.stop(); assistants.delete(old); }
      assistants.set(key, createAssistant({ dir: path.join(app.getPath('userData'), 'assistant'), bin: process.env.TEST_LAB_ASSISTANT_BIN || findBin('claude', process.env.TEST_LAB_CLAUDE_BIN), system: TICKET_SYSTEM, tag: 'ticket' }));
    }
    return assistants.get(key);
  };
  const KEY_RE = /^[A-Z][A-Z0-9]+-\d+$/;
  const readTicket = async (key) => {
    let board = null;
    try { const d = ticketDetail(model, key); if (d) board = boardBrief(d); } catch { board = null; }
    const co = coordination(model);
    const flight = co.tickets.find((t) => t.ticket === key || t.subtask === key);
    const coordinator = co.coordinator || flight ? { running: !!co.coordinator, name: co.coordinator?.name ?? null, state: co.coordinator?.state ?? null, inFlight: flight ?? null } : null;
    return ticketContext({ key, projects: product.projects, pipeline: product.pipeline, jiraFor: product.jiraFor, board, coordinator, workspace: model?.workspace ?? null });
  };
  ipcMain.handle('ticket-context', async (_e, key) => {
    if (!KEY_RE.test(String(key)) || !product) return { ok: false, error: 'That is not a ticket key' };
    const { context, reach } = await readTicket(String(key));
    return { ok: true, sources: context.sources, jiraError: context.jira?.error ?? null, reach, size: JSON.stringify(context).length };
  });
  ipcMain.handle('ticket-ask', async (e, key, text) => {
    const k = String(key); const body = String(text ?? '').trim().slice(0, 8000);
    if (!KEY_RE.test(k) || !product) return { ok: false, error: 'That is not a ticket key' };
    if (!body) return { ok: false, error: 'Nothing to send' };
    const toWindow = (ev) => { if (!e.sender.isDestroyed()) e.sender.send('ticket-chat-event', { key: k, ...ev }); };
    // a ticket a project on this computer has: an agent session forked from its run, with the run's own access
    const agents = product.ticketAgents;
    // TEST_LAB_ASSISTANT_BIN names a stand-in for the answer-only assistant (the window checks): it keeps that path
    if (agents?.covers(k) && !process.env.TEST_LAB_ASSISTANT_BIN) {
      if (agents.busy(k)) return { ok: false, error: 'Still answering the previous message' };
      const { context } = await readTicket(k);
      // the agent session asks through its request_coordinator tool; its requests come back with the turn
      return agents.ask(k, body, context, toWindow);
    }
    const a = ticketChat(k);
    if (a.busy()) return { ok: false, error: 'Still answering the previous message' };
    const { context } = await readTicket(k);
    const r = await a.ask(body, context, toWindow);
    return { ...r, requests: relaysFrom(k, body, r.text) };
  });
  ipcMain.handle('ticket-answer', (_e, key, id, payload) => product?.ticketAgents?.answer(String(key), String(id), payload) ?? { ok: false, error: 'No assistant session' });
  ipcMain.handle('ticket-stop', (_e, key) => { assistants.get(String(key))?.stop(); product?.ticketAgents?.stop(String(key)); return true; });
  ipcMain.handle('ticket-reset', (_e, key) => { assistants.get(String(key))?.reset(); assistants.delete(String(key)); product?.ticketAgents?.reset(String(key)); return true; });
  ipcMain.handle('coordinator-send', (_e, text) => sendToCoordinator({ bin: findBin('lets-code', process.env.TEST_LAB_LETS_CODE_BIN), claudeBin: findBin('claude', process.env.TEST_LAB_CLAUDE_BIN), sessionId: coordination(model).coordinator?.sessionId ?? null, text }));
  // tests shorten the poll (unpackaged only)
  setInterval(watchHealth, !app.isPackaged && Number(process.env.TEST_LAB_HEALTH_MS) >= 200 ? Number(process.env.TEST_LAB_HEALTH_MS) : 20_000); watchHealth();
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
      r = await startCoordinator(co);
      if (r.ok) prefs.set({ stoppedByUser: false });
    } else {
      r = await loop.control({ action: String(action), claudeBin: claudeBin(), workspace: loopWorkspace(), job: co?.job ?? null, coordinator: co });
      // stopped from Test Lab: it stays stopped until the person starts it again
      if (r.ok && action === 'stop') prefs.set({ stoppedByUser: true });
      closeConsole();
    }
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
  ipcMain.handle('coordinator-watcher', (_e, on) => setWatcher(!!on));
  ipcMain.handle('coordinator-sessions', () => attachable());
  ipcMain.handle('coordinator-attach', (_e, job) => attachSession(job));
  ipcMain.handle('coordinator-own', () => startOwn());
  // try again: one real start now; Claude Code decides, not Test Lab's reading of its record
  // Test Lab's question about the coordinator's workspace (plan B: only when Claude Code does not trust it yet). Allow,
  // on that click only, records the trust in Claude Code's settings for that one folder (src/coordinator.js allowTrust);
  // Not now leaves everything as it is.
  ipcMain.handle('coordinator-allow', async () => {
    // the folder in question: the one a start was held up by (Claude Code named it, or the check found it), else the
    // coordinator's own; only a folder the coordinator's start needs
    const ws = coordWorkspace();
    const folder = startProblem?.kind === 'trust' && startProblem.allow ? startProblem.folder : ws;
    if (!folder) return { ok: false, error: 'Test Lab does not know the coordinator\'s folder yet.' };
    const c = coordination(model).coordinator; const need = coord.foldersOf(argsFor(c?.sessionId ? c : null), c?.sessionId ? c.cwd : coordinatorPlan().cwd).map((f) => path.resolve(f));
    if (!need.some((f) => coord.sameFolder(f, folder) || coord.sameFolder(coord.trustRecord(f), folder))) return { ok: false, error: `Test Lab only records trust for a folder the coordinator works in, not ${folder}.` };
    // Claude Code refused although its settings had the record: write it where it reads it anyway, then one real start
    if (!coord.trusted(claudeConfig(), folder) || startProblem?.refused) {
      const r = coord.allowTrust({ configFile: claudeConfig(), folder, backupDir: path.join(app.getPath('userData'), 'claude-config-backups') });
      if (!r.ok) return { ok: false, error: r.error };
      prefs.set({ trustAllowed: { at: new Date().toISOString(), folder: r.folder, backup: r.backup } });
    }
    startProblem = null; ensureFailedAt = 0; continueFailed = null;
    await ensureNow();
    return { ok: true };
  });
  ipcMain.handle('coordinator-not-now', () => { prefs.set({ trustNotNow: { at: new Date().toISOString(), folder: coordWorkspace() } }); return { ok: true }; });
  // Settings → Notifications
  ipcMain.handle('notify-prefs', () => ({ kinds: notifier.kinds.map((k) => ({ ...k, on: notifier.prefs()[k.id] })), mac: process.platform === 'darwin', win: process.platform === 'win32' }));
  ipcMain.handle('notify-set', (_e, kind, on) => notifier.setKind(String(kind), !!on));
  ipcMain.handle('notify-test', () => notifier.test());
  ipcMain.handle('notify-open-system', () => {
    // the system's own notification settings: macOS System Settings, or Windows Settings → System → Notifications
    const url = process.platform === 'win32' ? 'ms-settings:notifications' : 'x-apple.systempreferences:com.apple.Notifications-Settings.extension';
    return desk.openExternal(url).then(() => ({ ok: true }), (err) => ({ ok: false, error: err.message }));
  });
  ipcMain.handle('coordinator-retry', async () => { startProblem = null; ensureFailedAt = 0; continueFailed = null; await ensureNow({ check: false }); return { ok: true }; });
  ipcMain.handle('relay-get', (_e, ids) => (Array.isArray(ids) ? ids.slice(0, 50).map((id) => relays.get(String(id))).filter(Boolean).map(relayPublic) : []));
  ipcMain.handle('relay-send', (_e, id, edited) => sendRelay(id, edited));
  ipcMain.handle('relay-cancel', (_e, id) => { const q = relays.get(String(id)); if (q?.state === 'pending') q.state = 'cancelled'; return q ? { ok: true, request: relayPublic(q) } : { ok: false }; });
  ipcMain.handle('coordinator-keep', (_e, on) => {
    // switching it on is the person asking for a coordinator, so an earlier stop no longer holds
    prefs.set(on ? { keepRunning: true, stoppedByUser: false } : { keepRunning: false });
    setTimeout(() => watchHealth(), 200);
    return { ok: true };
  });
  ipcMain.handle('console-open', (e, size) => openConsole(e.sender, size ?? {}));
  ipcMain.on('console-input', (_e, data) => { if (term && typeof data === 'string' && data.length < 100_000) term.pty.write(data); });
  ipcMain.on('console-resize', (_e, size) => { try { if (term) term.pty.resize(Math.max(40, Math.min(300, size.cols | 0)), Math.max(10, Math.min(120, size.rows | 0))); } catch { /* closed meanwhile */ } });
  ipcMain.handle('console-close', () => { closeConsole(); return true; });
  // the coordinator in a terminal window of its own: the panel lets go first (one attach per session). Under the window
  // checks only a stubbed terminal (TEST_LAB_TERMINAL_BIN) may run; nothing opens on the screen.
  ipcMain.handle('console-popout', async () => {
    const co = coordination(model).coordinator;
    if (!co || !/^[a-f0-9]{6,12}$/.test(co.job ?? '')) return { ok: false, error: 'No coordinator session is running.' };
    closeConsole();
    const claude = findBin('claude', process.env.TEST_LAB_CLAUDE_BIN);
    const stub = !app.isPackaged ? process.env.TEST_LAB_TERMINAL_BIN : null;
    if (!stub && process.env.TEST_LAB_HARNESS) return { ok: false, error: 'No terminal under the window checks.' };
    const q = (x) => `'${String(x).replace(/'/g, `'\\''`)}'`;
    // Windows will not spawn a .cmd or .bat directly (Node refuses since its 2024 fix): those go through cmd.exe
    const viaCmd = (f, a) => (process.platform === 'win32' && /\.(cmd|bat)$/i.test(f) ? ['cmd.exe', ['/d', '/s', '/c', f, ...a]] : [f, a]);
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
});

// Quitting with a run in flight asks first: the run is cut where it is. The window checks never see a native dialog;
// they set their own answer (global.testLabAskQuit), or none and the app just quits.
function mayQuit() {
  const runs = product?.inFlight?.() ?? []; if (!runs.length) return true;
  const keys = runs.map((r) => r.key).join(', '); const many = runs.length > 1;
  const message = `${keys} ${many ? 'are' : 'is'} being tested. Quit Test Lab?`; const detail = `The run${many ? 's stop' : ' stops'} where ${many ? 'they are' : 'it is'} and nothing is posted. You can continue ${many ? 'them' : 'it'} from there when you open Test Lab again.`;
  if (HARNESS) return global.testLabAskQuit ? !!global.testLabAskQuit({ message, detail }) : true;
  return dialog.showMessageBoxSync({ type: 'question', message, detail, buttons: ['Keep testing', 'Quit'], defaultId: 0, cancelId: 0 }) === 1;
}
app.on('before-quit', (e) => { if (!mayQuit()) { e.preventDefault(); if (!win) createWindow(); return; } for (const a of assistants.values()) a.stop(); closeConsole(); product?.close(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
