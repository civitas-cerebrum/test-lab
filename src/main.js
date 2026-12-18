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
const { coordination, forceCoordinator, rememberIn, sessionsHome } = require('./coordination');
const { createAssistant, sendToCoordinator, TICKET_SYSTEM } = require('./assistant');
const { ticketContext } = require('./product/ticket');
const os = require('node:os');
const loop = require('./loop');

app.setName('Test Lab');
if (!app.isPackaged && process.env.TEST_LAB_USERDATA) app.setPath('userData', process.env.TEST_LAB_USERDATA);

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
let running = null; // job ids Claude Code lists as live; null until first asked
function loopStatus() {
  const co = coordination(model);
  const events = co.coordinator ? loop.transcript({ coordinator: co.coordinator }).events : [];
  const h = loop.health({ model, coordinator: co.coordinator, events, running });
  // A project's own runs (the Projects view) are a loop too: without a coordinator session, or when a run
  // waits for the person, they decide what the panel says, instead of "not running" over a run in progress.
  let p = null; try { p = productHealth(); } catch { /* the product is not set up yet */ }
  const pick = p && (p.status === 'needs-you' || h.status === 'down') ? p : h;
  return { ...pick, coordinator: co.coordinator ? { name: co.coordinator.name, job: co.coordinator.job } : null };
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
        return { status: 'needs-you', label: 'waiting for you', reason: `${proj.name}: answer it on the ticket in the Projects view.`, questions, product: { ...ref, key } };
      }
      return { status: 'working', label: `running ${key}`, reason: `${proj.name} is testing ${key}.`, product: { ...ref, key } };
    }
    if (st.on && !watching) watching = { status: 'idle', label: `watching ${proj.name}`, reason: `${proj.name} checks Jira for tickets to test.`, product: ref };
  }
  return watching;
}
async function watchHealth() {
  try { const list = await loop.listSessions(findBin('claude', process.env.TEST_LAB_CLAUDE_BIN)); if (list) running = new Map(list.map((x) => [x.id, x])); } catch { /* keep the last answer */ }
  let h; try { h = loopStatus(); } catch { return; }
  const was = lastHealth; lastHealth = h.status;
  if (was && was !== h.status) win?.webContents.send('loop-health');
  if (h.status !== 'needs-you') { needSince = 0; needTold = false; } else if (!needSince) needSince = Date.now();
  const tellNeed = h.status === 'needs-you' && !needTold && Date.now() - needSince >= 55_000;
  if (tellNeed) needTold = true;
  if (!HARNESS && !h.product && (tellNeed || (was && was !== 'down' && h.status === 'down')) && Notification.isSupported()) {
    const n = new Notification({ title: h.status === 'down' ? 'The QA loop stopped' : 'The QA loop is waiting for you', body: (h.questions?.[0]?.question ?? h.reason ?? '').slice(0, 220) });
    n.on('click', () => { if (win) { win.show(); win.focus(); win.webContents.send('open-loop'); } });
    n.show();
  }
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
      { label: 'Onboarding…', click: send('open-onboarding') },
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
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('lab://app/')) { e.preventDefault(); if (/^https?:\/\//.test(url)) shell.openExternal(url); } });
  win.on('closed', () => { win = null; });
  if (SHOW_HARNESS) win.showInactive();
  win.loadURL('lab://app/index.html');
  if (HARNESS) require(path.resolve(process.env.TEST_LAB_HARNESS))(win, app);
}

app.whenReady().then(() => {
  // From source, show the app icon in the Dock; a built app carries it in its bundle.
  if (process.platform === 'darwin' && !app.isPackaged && !HARNESS) { try { app.dock.setIcon(path.join(__dirname, '..', 'build', 'icon.png')); } catch { /* no icon file */ } }
  if (!app.isPackaged && process.env.TEST_LAB_COORDINATOR_JOB) forceCoordinator(process.env.TEST_LAB_COORDINATOR_JOB);
  if (!app.isPackaged && process.env.TEST_LAB_SESSIONS_HOME) sessionsHome(process.env.TEST_LAB_SESSIONS_HOME);
  rememberIn(path.join(app.getPath('userData'), 'coordinator.json'));
  product = setupProduct({ app, ipcMain, safeStorage, Notification, send: (ch, payload) => { if (win && !win.webContents.isDestroyed()) win.webContents.send(ch, payload); }, onProjectsChanged: () => refresh(true) });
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
  ipcMain.handle('reveal', (_e, p) => { const file = allowed(p); if (file) shell.showItemInFolder(file); return !!file; });
  ipcMain.handle('open-path', async (_e, p) => { const file = allowed(p); return file ? shell.openPath(file) : 'not allowed'; });
  ipcMain.handle('open-external', (_e, url) => { if (/^https?:\/\//.test(String(url))) shell.openExternal(String(url)); });

  ipcMain.handle('settings-get', (_e, target) => describeSettings(target));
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
      return agents.ask(k, body, context, toWindow);
    }
    const a = ticketChat(k);
    if (a.busy()) return { ok: false, error: 'Still answering the previous message' };
    const { context } = await readTicket(k);
    return a.ask(body, context, toWindow);
  });
  ipcMain.handle('ticket-answer', (_e, key, id, payload) => product?.ticketAgents?.answer(String(key), String(id), payload) ?? { ok: false, error: 'No assistant session' });
  ipcMain.handle('ticket-stop', (_e, key) => { assistants.get(String(key))?.stop(); product?.ticketAgents?.stop(String(key)); return true; });
  ipcMain.handle('ticket-reset', (_e, key) => { assistants.get(String(key))?.reset(); assistants.delete(String(key)); product?.ticketAgents?.reset(String(key)); return true; });
  ipcMain.handle('coordinator-send', (_e, text) => sendToCoordinator({ bin: findBin('lets-code', process.env.TEST_LAB_LETS_CODE_BIN), claudeBin: findBin('claude', process.env.TEST_LAB_CLAUDE_BIN), sessionId: coordination(model).coordinator?.sessionId ?? null, text }));
  setInterval(watchHealth, 20_000); watchHealth();
  ipcMain.handle('loop-status', () => loopStatus());
  ipcMain.handle('loop-transcript', (_e, agentId) => {
    const co = coordination(model);
    if (!co.coordinator) return { events: [], missing: true, experts: [] };
    const experts = co.tickets.flatMap((t) => (t.run?.experts ?? []).filter((x) => x.agentId).map((x) => ({ agentId: x.agentId, role: x.role, task: x.task, ticket: t.subtask ?? t.ticket })));
    return { ...loop.transcript({ coordinator: co.coordinator, agentId: agentId ?? null }), experts };
  });
  ipcMain.handle('loop-control', async (_e, action) => {
    const co = coordination(model).coordinator;
    const r = await loop.control({ action: String(action), claudeBin: findBin('claude', process.env.TEST_LAB_CLAUDE_BIN), workspace: loadSettings().workspace ?? model?.workspace ?? null, job: co?.job ?? null, coordinator: co });
    if (action !== 'start') closeConsole();
    await watchHealth();
    setTimeout(() => { refresh(true); watchHealth(); }, 4000);
    return r;
  });
  ipcMain.handle('loop-start-info', async () => {
    const workspace = loadSettings().workspace ?? model?.workspace ?? null;
    const near = loop.sessionsNear((await loop.listSessions(findBin('claude', process.env.TEST_LAB_CLAUDE_BIN))) ?? [], workspace ?? '');
    const stopped = coordination(model).coordinator;
    if (stopped) return { workspace: stopped.cwd, resume: stopped.name ?? 'the loop', command: `claude ${loop.startArgs(stopped).map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}`, sessions: [] };
    return { workspace, command: `claude ${loop.startArgs(null).map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}`, sessions: near.map((s) => ({ name: s.name, state: s.state, id: s.id })) };
  });
  ipcMain.handle('console-open', (e, size) => openConsole(e.sender, size ?? {}));
  ipcMain.on('console-input', (_e, data) => { if (term && typeof data === 'string' && data.length < 100_000) term.pty.write(data); });
  ipcMain.on('console-resize', (_e, size) => { try { if (term) term.pty.resize(Math.max(40, Math.min(300, size.cols | 0)), Math.max(10, Math.min(120, size.rows | 0))); } catch { /* closed meanwhile */ } });
  ipcMain.handle('console-close', () => { closeConsole(); return true; });
  ipcMain.handle('pick-folder', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: 'Choose your test-automation checkout' });
    return r.canceled ? null : r.filePaths[0];
  });

  createWindow();
  app.on('activate', () => { if (!win) createWindow(); });
});

app.on('before-quit', () => { for (const a of assistants.values()) a.stop(); closeConsole(); product?.close(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
