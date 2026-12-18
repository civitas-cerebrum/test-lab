// Drives the product mode in a real window against the stand-in Jira and the scripted engine.
// Each step is a harness in tests/window/; they share one fresh user-data folder, in order. Run: npm run test:window
const { spawnSync } = require('node:child_process');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const root = path.join(__dirname, '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-window-'));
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
(async () => {
  const jira = await require('./jira-stub.js')();
  let failed = false;
  // the console check reads sessions from a throwaway folder with one stand-in coordinator, never the real ~/.claude/jobs
  // (HOME itself stays: a changed HOME sends the keychain looking in the wrong place)
  const fakeHome = path.join(T, 'home'); const job = 'c0ffee12';
  fs.mkdirSync(path.join(fakeHome, '.claude', 'jobs', job), { recursive: true });
  fs.writeFileSync(path.join(fakeHome, '.claude', 'jobs', job, 'state.json'), JSON.stringify({ sessionId: '00000000-0000-4000-8000-000000000001', cwd: repo, name: 'fake loop', state: 'working' }));
  const tuiBin = standIn('fake-claude-tui.js');
  const extra = { console: { TEST_LAB_SESSIONS_HOME: fakeHome, TEST_LAB_COORDINATOR_JOB: job, TEST_LAB_CLAUDE_BIN: tuiBin, TEST_LAB_TUI_LOG: path.join(T, 'tui-sizes.log') } };
  const only = process.argv.slice(2); // e.g. node tests/window.js console
  for (const step of ['studio', 'jql', 'settings', 'console'].filter((x) => !only.length || only.includes(x))) {
    const r = await new Promise((resolve) => {
      const child = require('node:child_process').spawn(require('electron'), [root], { env: { ...process.env, T, TEST_LAB_ENGINE: 'fake', TEST_LAB_JIRA_BASE: jira.url, TEST_LAB_HARNESS: path.join(__dirname, 'window', `${step}.js`), TEST_LAB_SHOTS: path.join(T, 'shots'), TEST_LAB_USERDATA: path.join(T, 'userdata'), TEST_LAB_PIPELINE_NAME: 'none-here', TEST_LAB_NPM_REGISTRY: 'http://127.0.0.1:9', TEST_LAB_ASSISTANT_BIN: standIn('fake-claude.js'), ...extra[step] } });
      let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
      child.on('exit', () => resolve(out));
    });
    const lines = r.split('\n').filter((l) => l.startsWith('[h]'));
    console.log(`— ${step}\n${lines.join('\n')}`);
    if (!lines.length || lines.some((l) => /FAILED|console Uncaught/.test(l))) failed = true;
  }
  jira.close();
  console.log(failed ? 'WINDOW CHECKS FAILED' : `all window checks passed (screenshots in ${path.join(T, 'shots')})`);
  process.exit(failed ? 1 : 0);
})();
