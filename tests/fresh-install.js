// The window checks from a fresh install in a folder like the launcher's ("…/Application Support/Test Lab Launcher/
// test-lab": spaces, a new Electron bundle that never had keychain access). Clones this checkout's HEAD there, runs
// npm ci and the given window steps (all of them by default). The folder goes when they pass and on Ctrl+C; when they fail
// it stays, and the last line says where it is (tests/temp.js).
// Run: node tests/fresh-install.js [step ...]
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const root = path.join(__dirname, '..');
const temp = require('./temp.js'); const base = fs.realpathSync(temp('t'));
const dir = path.join(base, 'Application Support', 'Test Lab Launcher', 'test-lab');
const { ownHome } = require('./own-home.js');
// not spawnSync: Ctrl+C would only be heard after the install. The program hears it too; what is stopped otherwise is told here
let now = null; temp.first(() => now && new Promise((r) => { now.once('close', r); if (process.platform !== 'win32') now.kill('SIGTERM'); }));
const start = (cmd, args, opts = {}) => new Promise((resolve, reject) => { now = spawn(cmd, args, { stdio: 'inherit', ...opts }); now.once('error', reject); now.once('close', (code) => { now = null; if (!temp.stopping()) resolve(code ?? 1); }); });
const run = async (cmd, args, opts) => { const code = await start(cmd, args, opts); if (code !== 0) throw new Error(`${cmd} ${args.join(' ')} exited ${code}`); };
// A home of its own for the install: Achilles' own install script registers its folder in Claude Code's settings, and that
// folder is removed at the end, so in the owner's home it would leave a broken entry. The download caches stay shared.
const real = os.homedir(); const home = path.join(base, 'home'); const cache = spawnSync('npm', ['config', 'get', 'cache'], { shell: process.platform === 'win32' }).stdout?.toString().trim() || path.join(real, '.npm');
const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), npm_config_cache: cache, npm_config_userconfig: process.env.npm_config_userconfig ?? path.join(real, '.npmrc'), PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
  ...(process.env.electron_config_cache || process.platform === 'win32' ? {} : { electron_config_cache: process.platform === 'darwin' ? path.join(real, 'Library', 'Caches', 'electron') : path.join(process.env.XDG_CACHE_HOME ?? path.join(real, '.cache'), 'electron') }) };
(async () => {
  let code = 1;
  try {
    fs.mkdirSync(path.dirname(dir), { recursive: true }); fs.mkdirSync(path.join(home, '.claude'), { recursive: true }); ownHome(env, base);
    await run('git', ['clone', '-q', '--no-hardlinks', root, dir]);
    await run('git', ['-C', dir, 'checkout', '-q', spawnSync('git', ['-C', root, 'rev-parse', 'HEAD']).stdout.toString().trim()]);
    await run('npm', ['ci', '--prefer-offline', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: dir, env });
    // electron's own download step, when the install skipped it
    if (!fs.existsSync(path.join(dir, 'node_modules', 'electron', 'path.txt'))) { await run(process.execPath, [path.join(dir, 'node_modules', 'electron', 'install.js')], { cwd: dir, env }); await run(process.execPath, [path.join(dir, 'scripts', 'dev-name.js')], { cwd: dir, env }); }
    code = await start(process.execPath, [path.join(dir, 'tests', 'window.js'), ...process.argv.slice(2)], { cwd: dir, env });
  } catch (err) { console.error('FAILED', err.message); }
  console.log(code === 0 ? 'fresh install: window checks passed' : 'fresh install: WINDOW CHECKS FAILED');
  process.exit(code);
})();
