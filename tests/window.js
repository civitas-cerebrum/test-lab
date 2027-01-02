// Drives the product mode in a real window against the stand-in Jira and the scripted engine.
// Each step is a harness in tests/window/; they share one fresh user-data folder, in order. Run: npm run test:window
delete process.env.CLAUDE_CONFIG_DIR; // the app under test gets a home of its own; Claude Code's folder is in it
const { spawnSync } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path');
const root = path.join(__dirname, '..');
const only = process.argv.slice(2); // e.g. node tests/window.js console
const STEPS = ['studio', 'search', 'jql', 'setup', 'setup-projects', 'loop-page', 'keyboard', 'focus', 'usability', 'onboarding', 'clicks', 'daily', 'stages', 'two-projects', 'settings', 'permissions', 'custom', 'custom-run', 'holds', 'inbox', 'drafts', 'slips', 'auto-run', 'console', 'posted', 'foreign', 'coordinator', 'coordinator-continue', 'coordinator-adopted', 'coordinator-stopped', 'coordinator-stopping', 'coordinator-late', 'coordinator-missing', 'coordinator-told', 'coordinator-trust', 'coordinator-refused', 'coordinator-project', 'coordinator-attached', 'coordinator-allow', 'coordinator-moved', 'coordinator-git', 'coordinator-folder', 'instance', 'sessions', 'sessions-quit', 'sessions-panel', 'pictures', 'pictures-setup'];
// a misspelt step would run nothing and still say that all checks passed
{ const unknown = only.filter((x) => !STEPS.includes(x)); if (unknown.length) { console.error(`Unknown step: ${unknown.join(', ')}. Steps: ${STEPS.join(', ')}`); process.exit(2); } }
// a run that passed leaves nothing, its screenshots (shots/) included: TEST_LAB_KEEP=1 keeps them. The steps that make the
// website's pictures always do
const temp = require('./temp.js'); if (only.some((x) => x.startsWith('pictures'))) temp.keep();
const T = fs.realpathSync(temp('t')); // real path: a session's folder is recorded as one
const outside = fs.realpathSync(temp('outside')); // beside T, which the stand-in Claude Code trusts with all that is in it
// what the steps launched and has not ended: Ctrl+C ends it before the folder goes
const running = new Set(); temp.first(() => Promise.all([...running].map((c) => new Promise((r) => { c.once('exit', r); c.kill('SIGKILL'); }))));
temp.always(path.join(T, 'electron')); const { placesOf } = require('../src/product/run-place.js'); // the bundle clone
fs.mkdirSync(path.join(T, 'shots'));
const repo = path.join(T, 'prod1', 'repo'); fs.mkdirSync(repo, { recursive: true });
fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'web-shop', scripts: { 'db:seed': 'node seed.js' }, devDependencies: { '@playwright/test': '^1.62.0' } }));
// an untracked per-environment file: discovery may read its address, never its other values
fs.writeFileSync(path.join(repo, '.env.staging'), 'STAGING_URL=https://staging.shop.example.test\nADMIN_PASSWORD=window-env-secret\n');
fs.writeFileSync(path.join(repo, 'playwright.config.ts'), "export default { use: { baseURL: 'https://staging.shop.example.test' } }");
// an Achilles run folder for SHOP-101, as the orchestrator leaves it: the ticket assistant must read its report
const qa = path.join(repo, '.achilles', 'runs', 'qa-fixture1'); fs.mkdirSync(path.join(qa, 'reports'), { recursive: true }); fs.mkdirSync(path.join(qa, 'evidence'), { recursive: true });
fs.writeFileSync(path.join(qa, 'resume.json'), JSON.stringify({ run: 'qa-fixture1', workflow: 'verify-change', ticket: 'SHOP-101', plan: ['reproduce', 'review'], next: 'hand back', open_questions: [] }));
fs.writeFileSync(path.join(qa, 'progress.json'), JSON.stringify({ step: 'review', done: ['reproduce'] }));
fs.writeFileSync(path.join(qa, 'reports', 'repro-f1.md'), 'The basket total drops the delivery fee after a coupon (reproduced twice, signed in with hunter2-fixture).\n\nSteps: add item, apply SAVE10, open checkout.\n');
fs.writeFileSync(path.join(qa, 'evidence', 'checkout.webm'), 'x');
// SHOP-101's spec: one test with its steps recorded (Achilles TB-I5 annotations), one written before that (captions
// only), one with neither
fs.mkdirSync(path.join(repo, 'tests', 'e2e'), { recursive: true });
fs.writeFileSync(path.join(repo, 'tests', 'e2e', 'shop-101.spec.ts'), [
  "import { test } from './fixtures/base';",
  "test('TCSH-000101 · the delivery fee stays in the total after a code', {",
  "  annotation: [",
  "    { type: 'step', description: 'Add one item to the basket and apply the code \"SAVE10\"' },",
  "    { type: 'step', description: 'Open checkout' },",
  "    { type: 'expected', description: 'The total is the subtotal minus the discount plus the delivery fee' },",
  "  ],",
  "}, async ({ steps }) => { await steps.verifyPresence('total', 'CheckoutPage'); });",
  "test('TCSH-000102 · removing the code restores the total', async ({ steps, caption }) => {",
  "  await caption('Step 1: Open the basket');",
  "  await caption('Step 2: Remove the code');",
  "});",
  "test('TCSH-000103 · the code field accepts lower case', async ({ steps }) => { await steps.verifyPresence('codeInput', 'BasketPage'); });",
  '',
].join('\n'));
fs.writeFileSync(path.join(repo, '.env.example'), 'APP_URL=https://staging.shop.example.test\nADMIN_EMAIL=\nADMIN_PASSWORD=\n');
// A stand-in program for the app to start. Windows cannot start a .js file, so there it gets an npm-style .cmd shim,
// which the app resolves to node and the script it names, like any npm-installed program.
function standIn(script) {
  const file = path.join(__dirname, script);
  if (process.platform !== 'win32') return file;
  const dir = path.join(T, 'bin', path.basename(script, '.js')); fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(file, path.join(dir, script));
  const shim = path.join(dir, 'claude.cmd'); fs.writeFileSync(shim, `@node "%~dp0\\${script}" %*\r\n`);
  return shim;
}
// On macOS the app is a Dock app until its own code runs. Test runs start from a copy-on-write clone of the Electron
// bundle marked LSUIElement, so it is never a Dock or ⌘Tab app, not even while it launches. TEST_LAB_SHOW_WINDOW=1 skips this.
// A launch that hangs, in words: the last things its quit did, and which of its programs still live (only those under it).
// `beat`: what tests/window/watch.js noted of any step, once a second
function stillThere(pid, trace, beat) {
  let steps = []; try { steps = fs.readFileSync(trace, 'utf8').trim().split('\n').slice(-30); } catch { /* it did not get as far as quitting, or keeps no trace */ }
  const win32 = process.platform === 'win32'; const { spawnSync } = require('node:child_process');
  const r = win32 ? spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.Name) $($_.CommandLine)" }'], { encoding: 'utf8', timeout: 30000 }) : spawnSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8', timeout: 30000 });
  const all = String(r.stdout ?? '').split(/\r?\n/).map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => ({ pid: Number(m[1]), of: Number(m[2]), what: m[3].slice(0, 160) }));
  const mine = new Set([pid]); for (let n = 0; n !== mine.size;) { n = mine.size; for (const p of all) if (mine.has(p.of)) mine.add(p.pid); }
  const live = all.filter((p) => mine.has(p.pid));
  const b = require('./hang.js').report(pid, beat);
  return [...b, ...steps.map((x) => `[h] quit: ${x}`), ...(live.length ? live.map((p) => `[h] still alive: ${p.pid} (started by ${p.of}) ${p.what}`) : [`[h] still alive: could not be read (${r.error?.message ?? 'none found'})`])].join('\n') + '\n';
}
function electronBin() {
  const bin = require('electron');
  if (process.platform !== 'darwin' || process.env.TEST_LAB_SHOW_WINDOW === '1') return bin;
  try {
    const app = bin.slice(0, bin.indexOf('.app/') + 4); const copy = path.join(T, 'electron', path.basename(app));
    fs.mkdirSync(path.dirname(copy));
    spawnSync('/bin/cp', ['-Rc', app, path.dirname(copy)]); // APFS clone: instant, no extra space
    const plist = path.join(copy, 'Contents', 'Info.plist');
    const text = fs.readFileSync(plist, 'utf8');
    // its own bundle id too, so a test run never registers as the owner's Test Lab (notifications, Launch Services)
    const marked = (text.includes('<key>LSUIElement</key>') ? text : text.replace(/<dict>/, '<dict>\n\t<key>LSUIElement</key>\n\t<true/>'))
      .replace(/(<key>CFBundleIdentifier<\/key>\s*<string>)[^<]*(<\/string>)/, '$1com.civitas-cerebrum.testlab.windowcheck$2');
    if (marked !== text) fs.writeFileSync(plist, marked);
    const out = path.join(copy, bin.slice(app.length));
    if (fs.existsSync(out)) return out;
  } catch { /* fall back to the shared bundle: the app still hides itself once its code runs */ }
  return bin;
}
(async () => {
  const jira = await require('./jira-stub.js')();
  const electron = electronBin();
  let failed = false;
  // the console check reads sessions from a throwaway folder with one stand-in coordinator, never the real ~/.claude/jobs
  const fakeHome = path.join(T, 'home'); const job = 'c0ffee12';
  fs.mkdirSync(path.join(fakeHome, '.claude', 'jobs', job), { recursive: true });
  fs.writeFileSync(path.join(fakeHome, '.claude', 'jobs', job, 'state.json'), JSON.stringify({ sessionId: '00000000-0000-4000-8000-000000000001', cwd: repo, name: 'fake loop', state: 'working' }));
  const tuiBin = standIn('fake-claude-tui.js');
  const sessHome = (name) => { const h = path.join(T, `home-${name}`); fs.mkdirSync(path.join(h, '.claude', 'jobs'), { recursive: true }); return h; };
  const extra = { studio: { TEST_LAB_LEGACY_SETUP: '1', TEST_LAB_SESSIONS_HOME: sessHome('studio') }, setup: { TEST_LAB_USERDATA: (() => { const d = path.join(T, 'userdata-setup'); fs.mkdirSync(d, { recursive: true }); for (const n of ['projects.json', 'projects.json.bak']) fs.writeFileSync(path.join(d, n), '{"projects":[{"na'); return d; })() }, /* (a list of projects that is damaged, and its copy) */ console: { TEST_LAB_SESSIONS_HOME: fakeHome, TEST_LAB_COORDINATOR_JOB: job, TEST_LAB_CLAUDE_BIN: tuiBin, TEST_LAB_TUI_LOG: path.join(T, 'tui-sizes.log'), TEST_LAB_TUI_KEYS: path.join(T, 'tui-keys.log'), TEST_LAB_TERMINAL_BIN: standIn('fake-terminal.js'), TEST_LAB_TERMINAL_LOG: path.join(T, 'terminal.log') } };
  extra['setup-projects'] = { TEST_LAB_USERDATA: path.join(T, 'userdata-setup-projects') };
  // a loop of its own: OPS-7 in progress on its sub-task OPS-9, SHOP-101 tested on SHOP-109, one line of null in the log and
  // one ticket file with a stage that is no stage
  extra['loop-page'] = { TEST_LAB_USERDATA: path.join(T, 'userdata-loop-page'), TEST_LAB_WORKSPACE: (() => {
    const w = path.join(T, 'loop-page', 'web-shop'); const day = '2026-12-20T10:00:00.000Z'; const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const put = (rel, v) => { const f = path.join(w, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v)); };
    fs.mkdirSync(path.join(w, '.git'), { recursive: true }); put('package.json', { name: 'web-shop' }); const P = '.achilles/pipeline/';
    put(`${P}current.json`, { run: 'pipe-7', ticket: 'OPS-7', subtask: 'OPS-9', stage: '2', claimedAt: day, summary: { ticket: 'Orders list', subtask: 'Empty list' } }); put(`${P}watch.json`, { statuses: { 'SHOP-101': 'In test' }, readiness: { 'SHOP-101': 'Ready' }, polledAt: day });
    put(`${P}inbox.jsonl`, `${JSON.stringify({ id: 'e1', key: 'SHOP-101', status: 'In test', at: day })}\n`); put(`${P}log.jsonl`, 'null\n');
    put(`${P}tickets/SHOP-101.json`, { ticket: 'SHOP-101', stages: [{ stage: '1', subtask: 'SHOP-109', outcome: 'pass', runId: 'qa-loop-1', at: day }], writes: [], fixed: [] }); put(`${P}tickets/SHOP-104.json`, { ticket: 'SHOP-104', stages: [null], writes: {} });
    put('docs/evidence/OPS-7/first.png', png); put('docs/evidence/OPS-7/OPS-9/retest-proof.png', png); put('.achilles/runs/qa-loop-9/resume.json', { ticket: 'OPS-9', parent: 'OPS-7', task: 'Test OPS-9' }); put('.achilles/runs/qa-loop-9/evidence/run-proof.png', png); put('docs/evidence/SHOP-101/SHOP-109/sub.png', png); put('docs/evidence/SHOP-102/proof.png', png); put('.achilles/defect-confirmations/OPS-7/OPS-7-D1.json', { 'defect-id': 'OPS-7-D1', ticket: 'OPS-7', verdict: 'bug', severity: 'high', summary: 'The list is empty', recordedAt: day });
    return w;
  })() };
  // The persistent coordinator, three launches against the stand-in claude, each with its own sessions folder and log:
  //   coordinator          nothing remembered: one is started in ready mode (the shared data folder: studio made a project)
  //   coordinator-continue a stopped coordinator is remembered: it is continued, no new one is started
  //   coordinator-stopped  the person stopped it: nothing is started
  //   coordinator-attached the person attaches a loop they started: auto pick-up asks and shows it, Test Lab never restarts it
  //   coordinator-adopted  the person's own stopped loop, found but not started by Test Lab: never continued
  const coHome = (name, stoppedJob) => {
    const home = path.join(T, `home-${name}`); fs.mkdirSync(path.join(home, '.claude', 'jobs'), { recursive: true });
    if (stoppedJob) { fs.mkdirSync(path.join(home, '.claude', 'jobs', stoppedJob), { recursive: true }); fs.writeFileSync(path.join(home, '.claude', 'jobs', stoppedJob, 'state.json'), JSON.stringify({ sessionId: '00000000-0000-4000-8000-0000000000c0', cwd: repo, name: 'QA Loop', state: 'stopped', updatedAt: '2026-12-17T10:00:00Z' })); }
    return home;
  };
  const coData = (name, files) => { const d = path.join(T, `userdata-${name}`); fs.mkdirSync(d, { recursive: true }); for (const [f, v] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), JSON.stringify(v)); } return d; };
  // Claude Code's trust record (a stand-in ~/.claude.json): everything under the test folder is trusted, except in the
  // trust checks, where the coordinator's own folder is not yet (plan B)
  const trustFile = (name, dirs) => { const f = path.join(T, `claude-${name}.json`); fs.writeFileSync(f, JSON.stringify({ projects: Object.fromEntries(dirs.map((d) => [d, { hasTrustDialogAccepted: true }])) })); return f; };
  const allTrusted = trustFile('all', [T]);
  { const w = extra['loop-page'].TEST_LAB_WORKSPACE; extra['loop-page'].TEST_LAB_CLAUDE_CONFIG = trustFile('loop-page', [w, fs.realpathSync(w)]); } // (a repository of its own) its runs are let in, so that a hold is what stops one
  const coEnv = (name, o) => ({ TEST_LAB_CLAUDE_CONFIG: allTrusted, TEST_LAB_CLAUDE_BIN: tuiBin, TEST_LAB_LETS_CODE_BIN: standIn('fake-lets-code.js'), TEST_LAB_LETS_CODE_LOG: path.join(T, `lets-code-${name}.log`), TEST_LAB_WORKSPACE: repo, TEST_LAB_HEALTH_MS: '700', TEST_LAB_CLAUDE_LOG: path.join(T, `claude-${name}.log`), TEST_LAB_COORD_CASE: name, ...o });
  Object.assign(extra, {
    // a newcomer's whole path, with the stand-in claude and no coordinator kept running (that has its own steps)
    'pictures-setup': coEnv('pictures-setup', { TEST_LAB_SESSIONS_HOME: coHome('pictures-setup'), TEST_LAB_USERDATA: coData('pictures-setup', { 'coordinator-settings.json': { keepRunning: false, folder: repo } }) }),
    usability: coEnv('usability', { TEST_LAB_SESSIONS_HOME: coHome('usability'), TEST_LAB_USERDATA: coData('usability', { 'coordinator-settings.json': { keepRunning: false, folder: repo } }) }),
    // a new project whose folder Claude Code was not told about, and a coordinator that works in the same folder
    onboarding: coEnv('onboarding', { TEST_LAB_CLAUDE_CONFIG: trustFile('onboarding', [path.join(T, 'elsewhere')]), TEST_LAB_WORKSPACE: (() => { const w = path.join(T, 'onboarding', 'web-shop'); fs.mkdirSync(path.join(w, '.git'), { recursive: true }); fs.writeFileSync(path.join(w, 'package.json'), '{"name":"web-shop"}'); return w; })(), TEST_LAB_AUTO_COORDINATOR: '1', TEST_LAB_SESSIONS_HOME: coHome('onboarding'), TEST_LAB_USERDATA: coData('onboarding', { 'coordinator-settings.json': { keepRunning: true } }) }),
    custom: coEnv('custom', { TEST_LAB_SESSIONS_HOME: coHome('custom'), TEST_LAB_USERDATA: coData('custom', { 'coordinator-settings.json': { keepRunning: false, folder: repo } }) }),
    'custom-run': coEnv('custom-run', { TEST_LAB_GIT_BIN: path.join(__dirname, 'fake-git.js'), TEST_LAB_GH_BIN: path.join(__dirname, 'fake-gh.js'), TEST_LAB_FAKE_GIT: path.join(T, 'fake-git.json'), TEST_LAB_SESSIONS_HOME: coHome('custom-run'), TEST_LAB_USERDATA: coData('custom-run', { 'coordinator-settings.json': { keepRunning: false, folder: repo }, 'publishing/testlab-push-cutoff/left.json': {}, ...Object.fromEntries([['package.json', { name: '@civitas-cerebrum/achilles', version: '0.2.7', dependencies: { gone: '1' } }], ['.claude-plugin/plugin.json', { name: 'achilles' }]].map(([f, v]) => [`achilles/pinned/0.2.7/${f}`, v])) }) }), // (a copy an earlier Test Lab fetched, made for the libraries that one had)
    // the coordinator already runs when Test Lab starts, and the next look at it is a minute away
    holds: coEnv('holds', { TEST_LAB_HEALTH_MS: '60000', TEST_LAB_SESSIONS_HOME: (() => { const h = coHome('holds', 'c0c0c0c0'); const f = path.join(h, '.claude', 'jobs', 'c0c0c0c0', 'state.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), state: 'idle' })); return h; })(), TEST_LAB_USERDATA: coData('holds', { 'coordinator.json': { job: 'c0c0c0c0', name: 'QA Loop', owned: true } }) }),
    keyboard: coEnv('keyboard', { TEST_LAB_SESSIONS_HOME: coHome('keyboard'), TEST_LAB_USERDATA: coData('keyboard', { 'coordinator-settings.json': { keepRunning: false, folder: repo } }) }),
    focus: coEnv('focus', { TEST_LAB_AUTO_COORDINATOR: '1', TEST_LAB_TUI_COORD: '1', TEST_LAB_TUI_KEYS: path.join(T, 'tui-keys-focus.log'), TEST_LAB_SESSIONS_HOME: coHome('focus'), TEST_LAB_USERDATA: coData('focus', { 'coordinator-settings.json': { keepRunning: true, folder: repo } }) }),
    clicks: coEnv('clicks', { TEST_LAB_SESSIONS_HOME: coHome('clicks'), TEST_LAB_USERDATA: coData('clicks', { 'coordinator-settings.json': { keepRunning: false, folder: repo } }) }),
    stages: coEnv('stages', { TEST_LAB_SESSIONS_HOME: coHome('stages'), TEST_LAB_USERDATA: coData('stages', { 'coordinator-settings.json': { keepRunning: false, folder: repo } }) }),
    'two-projects': coEnv('two-projects', { TEST_LAB_SESSIONS_HOME: coHome('two-projects'), TEST_LAB_USERDATA: coData('two-projects', { 'coordinator-settings.json': { keepRunning: false, folder: repo } }) }),
    daily: coEnv('daily', { TEST_LAB_SESSIONS_HOME: coHome('daily'), TEST_LAB_USERDATA: coData('daily', { 'coordinator-settings.json': { keepRunning: false, folder: repo } }) }),
    coordinator: coEnv('start', { TEST_LAB_SESSIONS_HOME: coHome('start') }),
    'coordinator-continue': coEnv('continue', { TEST_LAB_SESSIONS_HOME: coHome('continue', 'c0c0c0c0'), TEST_LAB_USERDATA: coData('continue', { 'coordinator.json': { job: 'c0c0c0c0', name: 'QA Loop', owned: true } }) }),
    'coordinator-trust': coEnv('trust', { TEST_LAB_CLAUDE_CONFIG: (() => { const f = path.join(T, 'claude-trust.json'); fs.writeFileSync(f, JSON.stringify({ numStartups: 3, theme: 'dark', projects: { [path.join(T, 'elsewhere')]: { allowedTools: ['Read'], hasTrustDialogAccepted: true } }, oauthAccount: { emailAddress: 'someone@example.com' } }, null, 2)); return f; })(), TEST_LAB_SESSIONS_HOME: (() => { const h = coHome('trust'); fs.writeFileSync(path.join(h, 'fail-start'), 'Error: this Claude Code is too old for background sessions; run claude update'); return h; })(), TEST_LAB_USERDATA: coData('trust', {}) }),
    'coordinator-refused': coEnv('refused', { TEST_LAB_SESSIONS_HOME: (() => { const h = coHome('refused'); fs.writeFileSync(path.join(h, 'refuse-trust'), ''); return h; })(), TEST_LAB_USERDATA: coData('refused', {}) }),
    // a configured project (the studio step's data, copied when the step starts) and the data folder not trusted yet
    'coordinator-project': coEnv('project', { TEST_LAB_CLAUDE_CONFIG: trustFile('project', []), TEST_LAB_SESSIONS_HOME: coHome('project'), TEST_LAB_USERDATA: path.join(T, 'userdata-project') }),
    'coordinator-allow': coEnv('allow', { TEST_LAB_CLAUDE_CONFIG: trustFile('allow', []), TEST_LAB_SESSIONS_HOME: coHome('allow'), TEST_LAB_USERDATA: coData('allow', {}) }),
    // the projects change while the question about the coordinator's folder is open
    'coordinator-moved': coEnv('moved', { TEST_LAB_WORKSPACE: (() => { const w = path.join(T, 'moved', 'shop'); for (const d of [w, path.join(T, 'moved', 'api')]) fs.mkdirSync(d, { recursive: true }); return w; })(), TEST_LAB_CLAUDE_CONFIG: trustFile('moved', []), TEST_LAB_SESSIONS_HOME: coHome('moved'), TEST_LAB_USERDATA: coData('moved', {}) }),
    // a git checkout inside the (trusted) test folder, as on the live machine
    'coordinator-git': coEnv('git', { TEST_LAB_WORKSPACE: (() => { const w = path.join(T, 'ws-b', 'git-ws'); fs.mkdirSync(path.join(w, '.git'), { recursive: true }); return w; })(), TEST_LAB_SESSIONS_HOME: coHome('git'), TEST_LAB_USERDATA: coData('git', {}) }),
    // a stopped loop of the person's own is remembered, in another folder than the one Test Lab's own would run in
    'coordinator-folder': coEnv('folder', { TEST_LAB_SESSIONS_HOME: (() => { const h = coHome('folder', 'c0c0c0c0'); const f = path.join(h, '.claude', 'jobs', 'c0c0c0c0', 'state.json'); const old = path.join(T, 'old-place'); fs.mkdirSync(old, { recursive: true }); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), cwd: old, name: 'My loop' })); return h; })(), TEST_LAB_USERDATA: coData('folder', { 'coordinator.json': { job: 'c0c0c0c0', name: 'My loop', owned: false } }) }),
    instance: { TEST_LAB_USERDATA: (() => { const d = path.join(T, 'userdata-instance'); fs.mkdirSync(d, { recursive: true }); return d; })() },
    'coordinator-adopted': coEnv('adopted', { TEST_LAB_SESSIONS_HOME: coHome('adopted', 'c0c0c0c0'), TEST_LAB_USERDATA: coData('adopted', { 'coordinator.json': { job: 'c0c0c0c0', name: 'QA Loop' } }) }),
    'coordinator-attached': coEnv('attached', { TEST_LAB_USERDATA: path.join(T, 'userdata-attached'), TEST_LAB_SESSIONS_HOME: (() => {
      const h = coHome('attached'); const put = (id, o) => { fs.mkdirSync(path.join(h, '.claude', 'jobs', id), { recursive: true }); fs.writeFileSync(path.join(h, '.claude', 'jobs', id, 'state.json'), JSON.stringify({ cwd: repo, updatedAt: '2026-12-17T10:00:00Z', ...o })); };
      put('a77ac4ed', { sessionId: '00000000-0000-4000-8000-0000000000a7', name: 'My loop', state: 'idle' }); put('0dd0b0b0', { sessionId: '00000000-0000-4000-8000-0000000000b0', name: 'elsewhere loop', state: 'idle', cwd: path.join(T, 'unrelated') }); return h; })() }),
    // a stop from before Test Lab was closed is still on its way (its note is made in the step, for a process of its own)
    'coordinator-late': coEnv('late', { TEST_LAB_SESSIONS_HOME: coHome('late', 'c0c0c0c0'), TEST_LAB_USERDATA: coData('late', { 'coordinator.json': { job: 'c0c0c0c0', name: 'QA Loop', owned: true }, 'coordinator-settings.json': { keepRunning: true, stoppedByUser: true } }) }),
    // opened again while it works, and Claude Code's list leaves it out (a look every five seconds: for three of them that is no proof)
    'coordinator-missing': (() => { const home = coHome('missing', 'c0c0c0c0'); const f = path.join(home, '.claude', 'jobs', 'c0c0c0c0', 'state.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), state: 'working' })); fs.writeFileSync(path.join(home, 'empty-list'), ''); return coEnv('missing', { TEST_LAB_HEALTH_MS: '5000', TEST_LAB_SESSIONS_HOME: home, TEST_LAB_USERDATA: coData('missing', { 'coordinator.json': { job: 'c0c0c0c0', name: 'QA Loop', owned: true }, 'coordinator-settings.json': { keepRunning: true } }) }); })(),
    // the person stopped it and closed Test Lab while Claude Code was still at it
    'coordinator-stopping': (() => { const home = coHome('stopping', 'c0c0c0c0'); const f = path.join(home, '.claude', 'jobs', 'c0c0c0c0', 'state.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), state: 'idle' })); fs.writeFileSync(path.join(home, 'slow-stop'), '9000'); return coEnv('stopping', { TEST_LAB_SESSIONS_HOME: home, TEST_LAB_USERDATA: coData('stopping', { 'coordinator.json': { job: 'c0c0c0c0', name: 'QA Loop', owned: true }, 'coordinator-settings.json': { keepRunning: true, stoppedByUser: false, stopping: { job: 'c0c0c0c0', name: 'QA Loop' } } }) }); })(),
    // it runs, and a look at it meets what the person does with it
    'coordinator-told': (() => { const home = coHome('told', 'c0c0c0c0'); const f = path.join(home, '.claude', 'jobs', 'c0c0c0c0', 'state.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), state: 'idle' })); return coEnv('told', { TEST_LAB_SESSIONS_HOME: home, TEST_LAB_USERDATA: coData('told', { 'coordinator.json': { job: 'c0c0c0c0', name: 'QA Loop', owned: true }, 'coordinator-settings.json': { keepRunning: false } }) }); })(),
    'coordinator-stopped': coEnv('stopped', { TEST_LAB_SESSIONS_HOME: coHome('stopped', 'c0c0c0c0'), TEST_LAB_USERDATA: coData('stopped', { 'coordinator.json': { job: 'c0c0c0c0', name: 'QA Loop', owned: true }, 'coordinator-settings.json': { keepRunning: true, watcher: false, stoppedByUser: true } }) }),
  });
  // every other step reads sessions from an empty throwaway folder, never the real ~/.claude/jobs
  const emptyHome = path.join(T, 'home-empty'); fs.mkdirSync(path.join(emptyHome, '.claude', 'jobs'), { recursive: true });
  // the coordinator step tests the no-double-work check on the project the studio step makes
  if ((only.includes('coordinator') || only.includes('coordinator-project') || only.includes('coordinator-attached')) && !only.includes('studio')) only.unshift('studio');
  if (['search', 'jql', 'settings', 'console', 'posted', 'foreign', 'permissions', 'sessions', 'sessions-quit', 'sessions-panel', 'pictures', 'auto-run', 'inbox', 'drafts', 'slips'].some((x) => only.includes(x)) && !only.includes('studio')) only.unshift('studio'); // they use the project the studio check builds (each runs alone)
  // --use-mock-keychain: a test launch never asks the real macOS keychain (a fresh install's bundle has no access to it,
  // and a hidden window can never answer its prompt); safeStorage still encrypts, with a test key
  // "pictures" and "pictures-setup" are no checks: they make the website's pictures, and run only when named
  for (const step of STEPS.filter((x) => (only.length ? only.includes(x) : !x.startsWith('pictures')))) {
    const harness = step.startsWith('coordinator') ? 'coordinator' : step.startsWith('sessions') || step === 'pictures' ? 'sessions' : step;
    // on Windows a window never shown gets no wheel input: the studio step (wheel checks 8r, 8t) shows it, without focus
    // so do the real mouse events of the clicks step, and of every other one that sends them through the debugger
    if (process.platform === 'win32' && ['studio', 'keyboard', 'focus', 'clicks', 'daily', 'stages', 'two-projects', 'custom', 'custom-run', 'inbox', 'drafts', 'slips', 'auto-run', 'foreign'].includes(step)) extra[step] = { ...(extra[step] ?? {}), TEST_LAB_SHOW_WINDOW: '1' };
    // a ticket posted by an earlier build (tests/window/posted-fixture.js), in a copy of the studio step's data, with a
    // stand-in coordinator that is waiting for an answer
    if (step === 'posted' || step === 'foreign') {
      const to = path.join(T, `userdata-${step}`); fs.cpSync(path.join(T, 'userdata'), to, { recursive: true, filter: (f) => !/coordinat|Singleton|Cache|GPUCache|Local Storage|Session Storage/.test(path.basename(f)) || f === path.join(T, 'userdata') });
      if (!fs.existsSync(path.join(to, 'projects'))) { console.log('— posted\n[h] FAILED the studio step left no project to copy (see the studio step above)'); failed = true; continue; }
      require('./window/posted-fixture.js').seed(to, repo);
      const home = path.join(T, `home-${step}`); const pj = 'c0ffee57'; fs.mkdirSync(path.join(home, '.claude', 'jobs', pj), { recursive: true });
      fs.writeFileSync(path.join(home, '.claude', 'jobs', pj, 'state.json'), JSON.stringify({ sessionId: '00000000-0000-4000-8000-000000000057', cwd: repo, name: 'fake loop', state: 'working', needs: 'reply to a Zephyr access check? <b>not bold</b>' }));
      extra[step] = { ...(extra[step] ?? {}), ...extra.console, TEST_LAB_USERDATA: to, TEST_LAB_SESSIONS_HOME: home, TEST_LAB_COORDINATOR_JOB: pj, TEST_LAB_TUI_LOG: path.join(T, 'tui-posted.log'), TEST_LAB_TUI_KEYS: path.join(T, 'tui-keys-posted.log') };
    }
    // the inbox, drafts and slips steps: each its own copy of the project, with a busy day's tickets
    if (['inbox', 'drafts', 'slips'].includes(step)) {
      const to = path.join(T, `userdata-${step}`); fs.cpSync(path.join(T, 'userdata'), to, { recursive: true, filter: (f) => !/coordinat|Singleton|Cache|GPUCache|Local Storage|Session Storage/.test(path.basename(f)) || f === path.join(T, 'userdata') });
      if (!fs.existsSync(path.join(to, 'projects'))) { console.log(`— ${step}\n[h] FAILED the studio step left no project to copy (see the studio step above)`); failed = true; continue; }
      const fx = require('./window/inbox-fixture.js'); fx.issues(jira); fx.seed(to, repo, { twins: step === 'slips', pull: step === 'drafts', unknown: step === 'drafts' }); extra[step] = { ...(extra[step] ?? {}), TEST_LAB_USERDATA: to, TEST_LAB_SESSIONS_HOME: coHome(step) };
    }
    // auto-run: its own copy of the project in its own workspace, with one invented phone on a stand-in adb
    if (step === 'auto-run') {
      const to = path.join(T, 'userdata-auto-run'); fs.cpSync(path.join(T, 'userdata'), to, { recursive: true, filter: (f) => !/coordinat|Singleton|Cache|GPUCache|Local Storage|Session Storage/.test(path.basename(f)) || f === path.join(T, 'userdata') });
      if (!fs.existsSync(path.join(to, 'projects'))) { console.log('— auto-run\n[h] FAILED the studio step left no project to copy (see the studio step above)'); failed = true; continue; }
      const ws = path.join(T, 'ws-auto'); const home2 = path.join(ws, 'repo'); const PHONE = 'FAKE0PIXEL01'; fs.mkdirSync(path.join(home2, 'tests', 'capabilities'), { recursive: true }); fs.writeFileSync(path.join(home2, 'playwright.config.ts'), ''); fs.writeFileSync(path.join(home2, 'tests', 'capabilities', 'pixel.json'), JSON.stringify({ platformName: 'Android', 'appium:udid': PHONE })); fs.writeFileSync(path.join(T, 'adb-list.txt'), `${PHONE}\tdevice\n`);
      const pf = path.join(to, 'projects.json'); const pj = JSON.parse(fs.readFileSync(pf, 'utf8')); pj.projects = pj.projects.slice(0, 1); for (const p of pj.projects) { delete p.workflow.permissions; p.repo = home2; p.workflow.jql = ''; p.workflow.trigger = ['Ready for QA']; p.workflow.types = ['Story', 'Bug']; p.notes = '[fake:hand]'; p.stages = []; p.agent = { ...p.agent, autonomy: 'autonomous', budgetUsd: 0 }; } pj.active = pj.projects[0].id; fs.writeFileSync(pf, JSON.stringify(pj)); fs.rmSync(path.join(to, 'projects'), { recursive: true, force: true });
      const vf = path.join(to, 'vault.json'); const v = JSON.parse(fs.readFileSync(vf, 'utf8')); for (const k of Object.keys(v)) if (k.startsWith('permissions:')) delete v[k]; fs.writeFileSync(vf, JSON.stringify(v));
      extra['auto-run'] = coEnv('auto-run', { ...(extra['auto-run'] ?? {}), TEST_LAB_WORKSPACE: ws, TEST_LAB_SESSIONS_HOME: coHome('auto-run'), TEST_LAB_USERDATA: to, TEST_LAB_ADB: path.join(__dirname, 'fake-adb.js'), TEST_LAB_ADB_LIST: path.join(T, 'adb-list.txt'), TEST_LAB_FAKE_PHONE: PHONE, TEST_LAB_AGAIN_MS: '400', TEST_LAB_PHONE_GRACE_MS: '300' }); fs.writeFileSync(path.join(to, 'coordinator-settings.json'), JSON.stringify({ keepRunning: false, folder: ws }));
    }
    // the permissions step works on its own copy of the studio step's project
    if (step === 'permissions') {
      const to = path.join(T, 'userdata-permissions'); fs.cpSync(path.join(T, 'userdata'), to, { recursive: true, filter: (f) => !/coordinat|Singleton|Cache|GPUCache|Local Storage|Session Storage/.test(path.basename(f)) || f === path.join(T, 'userdata') });
      if (!fs.existsSync(path.join(to, 'projects'))) { console.log('— permissions\n[h] FAILED the studio step left no project to copy (see the studio step above)'); failed = true; continue; }
      // as an earlier Test Lab left it: automatic posting on, a draft waiting, no permissions yet; the team reports bugs in the comment
      const pf = path.join(to, 'projects.json'); const pj = JSON.parse(fs.readFileSync(pf, 'utf8')); for (const p of pj.projects) { delete p.workflow.permissions; p.workflow.posting = 'auto'; Object.assign(p.workflow, { jql: '', trigger: ['Ready for QA'], types: ['Story', 'Bug'] }); /* the settings step saved a narrower query */ p.notes = '[fake:fail] [fake:confirmed]'; p.stages = []; p.agent = { ...p.agent, autonomy: 'autonomous' }; p.workflow.posts = { comment: true, defects: true, move: true, pr: false }; p.workflow.onFail = 'Rework'; p.practices.defects = { ...p.practices.defects, mode: 'comment', issueType: 'Rework' }; } fs.writeFileSync(pf, JSON.stringify(pj));
      const vf = path.join(to, 'vault.json'); const v = JSON.parse(fs.readFileSync(vf, 'utf8')); for (const k of Object.keys(v)) if (k.startsWith('permissions:')) delete v[k]; fs.writeFileSync(vf, JSON.stringify(v));
      fs.writeFileSync(path.join(to, 'notifications.json'), JSON.stringify({ kinds: { approval: false } })); // approvals were muted: the upgrade is told all the same
      extra.permissions = { TEST_LAB_USERDATA: to };
    }
    if (step === 'coordinator-attached') {
      const to = path.join(T, 'userdata-attached'); fs.cpSync(path.join(T, 'userdata'), to, { recursive: true, filter: (f) => !/coordinat|Singleton|Cache|GPUCache|Local Storage|Session Storage/.test(path.basename(f)) || f === path.join(T, 'userdata') });
      if (!fs.existsSync(path.join(to, 'projects'))) { console.log('— coordinator-attached\n[h] FAILED the studio step left no project to copy (see the studio step above)'); failed = true; continue; }
      fs.mkdirSync(path.join(repo, '.achilles', 'pipeline'), { recursive: true });
      // a ticket this project already posted, and one waiting in its queue; nothing of the step before that would run on, or run next, before the session is attached
      for (const pid of fs.readdirSync(path.join(to, 'projects'))) { const f = path.join(to, 'projects', pid, 'state.json'); try { const st = JSON.parse(fs.readFileSync(f, 'utf8')); const base = { summary: 'fixture', status: 'In test', stage: 'main', runs: [], history: [], queuedAt: '2026-12-17T10:00:00Z' }; fs.writeFileSync(f, JSON.stringify({ ...st, on: true, tickets: { ...Object.fromEntries(Object.entries(st.tickets).filter(([, t]) => !['queued', 'running', 'needs-you', 'paused'].includes(t.state))), 'SHOP-150': { ...base, key: 'SHOP-150', state: 'posted' }, 'SHOP-160': { ...base, key: 'SHOP-160', state: 'queued' } } })); } catch { /* no state */ } }
    }
    // this project watches Jira itself: no QA pipeline in its checkout (an earlier step may have left the folder)
    // the Sessions page with a coordinator beside it, driven with real mouse and key events: a copy of the studio step's
    // project, its own sessions folder, the coordinator's panel open by default as on a first launch, short waits
    if (step.startsWith('sessions') || step === 'pictures') {
      const to = path.join(T, `userdata-${step}`); fs.cpSync(path.join(T, 'userdata'), to, { recursive: true, filter: (f) => !/coordinat|Singleton|Cache|GPUCache|Local Storage|Session Storage/.test(path.basename(f)) || f === path.join(T, 'userdata') });
      if (!fs.existsSync(path.join(to, 'projects'))) { console.log(`— ${step}\n[h] FAILED the studio step left no project to copy (see the studio step above)`); failed = true; continue; }
      fs.rmSync(path.join(repo, '.achilles', 'pipeline'), { recursive: true, force: true });
      extra[step] = coEnv(step, { TEST_LAB_TUI_COORD: '1', TEST_LAB_SESSIONS_CASE: step === 'sessions' ? 'all' : step === 'sessions-panel' ? 'panel' : step === 'pictures' ? 'pictures' : 'quit', TEST_LAB_SESSIONS_HOME: coHome(step), TEST_LAB_USERDATA: to, TEST_LAB_PANEL_DEFAULT: '1', TEST_LAB_NEED_DELAY_MS: '1500', TEST_LAB_TUI_KEYS: path.join(T, `tui-keys-${step}.log`) });
    }
    if (['coordinator-project', 'daily'].includes(step)) fs.rmSync(path.join(repo, '.achilles', 'pipeline'), { recursive: true, force: true });
    if (step === 'coordinator-project') { const to = path.join(T, 'userdata-project'); fs.cpSync(path.join(T, 'userdata'), to, { recursive: true, filter: (f) => !/coordinat|Singleton|Cache|GPUCache|Local Storage|Session Storage/.test(path.basename(f)) || f === path.join(T, 'userdata') });
      // the owner's case: the project watches Jira, so the project's status is what the header would show
      if (!fs.existsSync(path.join(to, 'projects'))) { console.log('— coordinator-project\n[h] FAILED the studio step left no project to copy (see the studio step above)'); failed = true; continue; }
      for (const pid of fs.readdirSync(path.join(to, 'projects'))) { const f = path.join(to, 'projects', pid, 'state.json'); try { fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), on: true })); } catch { /* no state */ } } }
    // these build a project of their own and expect the tickets as they are at first: a step before them may have posted
    // SHOP-101 and moved it out of the pickup, so each gets a Jira of its own
    const own = ['setup', 'setup-projects', 'loop-page', 'keyboard', 'focus', 'usability', 'onboarding', 'clicks', 'daily', 'stages', 'two-projects', 'custom', 'custom-run', 'auto-run', 'pictures-setup'].includes(step) ? await require('./jira-stub.js')() : null; if (step === 'stages') own.issues['SHOP-102'].fields.status.name = 'Planned'; if (step === 'auto-run') own.issues['SHOP-101'].fields.summary = '[Android] Checkout with a saved card';
    // a stand-in registry whose newest Achilles needs a newer Test Lab
    const npm = step === 'custom-run' ? require('node:http').createServer((q, s) => s.end(JSON.stringify({ name: '@civitas-cerebrum/achilles', version: '9.9.9', dependencies: { other: '1' }, dist: {} }))) : null; if (npm) { await new Promise((ok) => npm.listen(0, '127.0.0.1', ok)); extra[step].TEST_LAB_NPM_REGISTRY = `http://127.0.0.1:${npm.address().port}`; }
    // (the search step looks at a project with a run going; every other one starts with the place free)
    if (step !== 'search') { const freed = require('./window/ready.js').freePlace(extra[step]?.TEST_LAB_USERDATA ?? path.join(T, 'userdata')); if (freed.length) console.log(`(${freed.join(', ')} still ran when ${step} was to begin: ended for it)`); }
    let launches = 0;
    const launch = (more = {}) => new Promise((resolve) => {
      const beat = path.join(T, `beat-${step}-${launches += 1}.json`); const t0 = Date.now();
      const env = { ...process.env, T, TEST_LAB_OUTSIDE: outside, TEST_LAB_CONFIG: path.join(T, 'no-config', 'config.json'), TEST_LAB_ENGINE: 'fake', TEST_LAB_JIRA_BASE: (own ?? jira).url, TEST_LAB_HARNESS: path.join(__dirname, 'window', 'watch.js'), TEST_LAB_STEP_FILE: path.join(__dirname, 'window', `${harness}.js`), TEST_LAB_BEAT: beat, TEST_LAB_SHOTS: path.join(T, 'shots'), TEST_LAB_USERDATA: path.join(T, 'userdata'), TEST_LAB_PIPELINE_NAME: 'none-here', TEST_LAB_NPM_REGISTRY: 'http://127.0.0.1:9', TEST_LAB_ASSISTANT_BIN: tuiBin, TEST_LAB_SESSIONS_HOME: emptyHome,
        // every launch runs against the stand-in claude, never the real one: a ticket's run is a session of the stand-in,
        // looked at often and moving fast; only the coordinator steps let Test Lab start a coordinator by itself
        TEST_LAB_CLAUDE_BIN: tuiBin, TEST_LAB_CLAUDE_CONFIG: allTrusted, TEST_LAB_CLAUDE_LOG: path.join(T, `claude-${step}.log`), TEST_LAB_LETS_CODE_BIN: standIn('fake-lets-code.js'), TEST_LAB_LETS_CODE_LOG: path.join(T, `lets-code-${step}.log`),
        TEST_LAB_SESSION_POLL_MS: '250', TEST_LAB_FAKE_STEP_MS: '250', TEST_LAB_PANEL_DEFAULT: '0', ...(step.startsWith('coordinator') || step.startsWith('sessions') || step === 'pictures' ? {} : { TEST_LAB_AUTO_COORDINATOR: '0' }), ...extra[step], ...more };
      // Chromium's own files go to the check's folder from the first moment, before the app has read where its data is
      const child = require('node:child_process').spawn(electron, ['--use-mock-keychain', `--user-data-dir=${env.TEST_LAB_USERDATA}`, root], { env }); running.add(child); temp.always(placesOf(env.TEST_LAB_USERDATA)); // its runs live on when it quits, and so does their folder beside ours
      let out = ''; const take = (d) => { out += String(d).replace(/^\[h\] /gm, `[h] ${((Date.now() - t0) / 1000).toFixed(1)}s `); }; child.stdout.on('data', take); child.stderr.on('data', take); // each line with when it came
      // a step that hangs is ended and fails with what it said so far, instead of holding the computer it runs on
      const mins = Number(process.env.TEST_LAB_STEP_MINUTES) || 12; const which = env.TEST_LAB_QUIT_N ? ` (quit ${env.TEST_LAB_QUIT_N})` : '';
      const dog = setTimeout(() => { out += `\n[h] FAILED ${step}${which} did not end within ${mins} minutes; its last lines are above\n${stillThere(child.pid, env.TEST_LAB_QUIT_TRACE, beat)}`; child.kill('SIGKILL'); setTimeout(() => resolve(out), 5000); }, mins * 60_000);
      // an app that does not end cleanly (an abort while quitting, a crash) fails its step, whatever its checks said
      child.on('exit', (code, signal) => { clearTimeout(dog); running.delete(child); if (!temp.stopping()) resolve(code === 0 ? out : `${out}\n[h] FAILED the app ended with ${signal ?? `code ${code}`}, not cleanly\n`); });
    });
    // a second start reads what the first one left: after one that stopped halfway it would only name a fault that is none
    const twice = async (again) => { const one = await launch(); return /FAILED/.test(one) ? one : `${one}\n${await launch(again)}`; };
    // sessions-quit: the same quit several times at once (the machine under load is when a terminal's last output
    // used to arrive after the window was gone), each launch with its own data and sessions folder
    const r = step === 'sessions-quit'
      ? (await Promise.all([1, 2, 3, 4].map((i) => { const to = path.join(T, `userdata-quit-${i}`); fs.cpSync(extra[step].TEST_LAB_USERDATA, to, { recursive: true }); return launch({ TEST_LAB_USERDATA: to, TEST_LAB_SESSIONS_HOME: coHome(`quit-${i}`), TEST_LAB_CLAUDE_LOG: path.join(T, `claude-quit-${i}.log`), TEST_LAB_QUIT_N: String(i), TEST_LAB_QUIT_TRACE: path.join(T, `quit-${i}.txt`) }); }))).join('\n')
      : step === 'stages' ? await twice({ TEST_LAB_STAGES_AGAIN: '1' }) // closed while a refused file waits
      : step === 'two-projects' ? await (async () => { const one = await launch({ TEST_LAB_TWO: 'make' }); if (/FAILED/.test(one)) return one; require('./window/two-projects.js').seed(extra[step].TEST_LAB_USERDATA); return `${one}\n${await launch()}\n${await launch({ TEST_LAB_TWO: 'again' })}`; })()
      : step === 'settings' ? await (async () => { const one = await launch(); if (/FAILED/.test(one)) return one; require('./window/settings.js').spoil(path.join(T, 'userdata')); return `${one}\n${await launch({ TEST_LAB_SETTINGS_LOST: '1' })}`; })() // its choices damaged while it was closed
      : step === 'drafts' ? await twice({ TEST_LAB_DRAFTS_AGAIN: '1' }) // the second start reads what the first one left
        : await launch();
    own?.close(); npm?.close(); npm?.closeAllConnections?.();
    const lines = r.split('\n').filter((l) => l.startsWith('[h]'));
    console.log(`— ${step}\n${lines.join('\n')}`);
    if (!lines.length || lines.some((l) => /FAILED|console Uncaught/.test(l))) failed = true;
  }
  jira.close();
  console.log(failed ? 'WINDOW CHECKS FAILED' : 'all window checks passed');
  process.exit(failed ? 1 : 0);
})();
