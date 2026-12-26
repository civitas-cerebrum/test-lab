// For the pure checks: runs go through the real session driver against the stand-in `claude`
// (tests/fake-claude-tui.js), with short waits. Never a real session.
const fs = require('node:fs'); const path = require('node:path');
const S = require('../src/product/sessions.js');

function sessionKit(T, name = 'kit', { conf = null, ...times } = {}) { // times: startMs, lateMs (sessions.js); conf: CLAUDE_CONFIG_DIR, set until the next kit is made
  const home = path.join(T, `${name}-home`); const data = path.join(T, `${name}-data`); const log = path.join(T, `${name}-claude.log`);
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(data, { recursive: true, force: true }); fs.rmSync(log, { force: true });
  const own = conf ?? path.join(home, '.claude'); if (conf) process.env.CLAUDE_CONFIG_DIR = conf; else delete process.env.CLAUDE_CONFIG_DIR;
  fs.mkdirSync(path.join(own, 'jobs'), { recursive: true }); fs.mkdirSync(data, { recursive: true });
  Object.assign(process.env, { TEST_LAB_SESSIONS_HOME: home, TEST_LAB_CLAUDE_LOG: log, TEST_LAB_FAKE_STEP_MS: process.env.TEST_LAB_FAKE_STEP_MS ?? '30' });
  delete process.env.TEST_LAB_CLAUDE_CONFIG; delete process.env.TEST_LAB_COORDINATOR_JOB;
  // the stand-in is a script: Windows starts it through an npm-style shim, as the app starts any npm-installed program
  let bin = path.join(__dirname, 'fake-claude-tui.js');
  if (process.platform === 'win32') { const d = path.join(T, `${name}-bin`); fs.mkdirSync(d, { recursive: true }); fs.copyFileSync(bin, path.join(d, 'fake-claude-tui.js')); bin = path.join(d, 'claude.cmd'); fs.writeFileSync(bin, '@node "%~dp0\\fake-claude-tui.js" %*\r\n'); }
  const driver = S.createSessionDriver({ bin: () => bin, home: () => home, dataDir: data, ...times });
  const calls = () => { try { return fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  const jobFile = (job, f) => path.join(own, 'jobs', job, f);
  const state = (job) => { try { return JSON.parse(fs.readFileSync(jobFile(job, 'state.json'), 'utf8')); } catch { return null; } };
  // what the session's shell was handed (the stand-in keeps the env file its start hook wrote)
  const envOf = (job) => { let t = ''; try { t = fs.readFileSync(jobFile(job, 'env.sh'), 'utf8'); } catch { /* none */ } return Object.fromEntries([...t.matchAll(/^export ([A-Za-z_][A-Za-z0-9_]*)='((?:[^']|'\\'')*)'$/gm)].map((m) => [m[1], m[2].replace(/'\\''/g, "'")])); };
  return {
    home, conf: own, data, log, bin, driver, calls, state, envOf,
    // short waits, so a run takes about a second
    timing: { pollMs: 50, goneTries: 40, goneEveryMs: 40, landedMs: 0 },
    // every `claude --bg` so far: { argv, cwd, prompt, resume }
    starts: () => calls().filter((c) => c.argv.includes('--bg')).map((c) => ({ ...c, prompt: c.argv.at(-1), resume: c.argv.includes('--resume') ? c.argv[c.argv.indexOf('--resume') + 1] : null })),
    // the person answering in the session's terminal: here the answer is left where the stand-in reads it
    answer(pipe, pid, key = '1') {
      for (const s of pipe.sessions(pid)) { if (s.state !== 'needs-you') continue; const job = pipe.attachable(pid, s.runId)?.job; if (job && state(job)?.state === 'blocked' && !fs.existsSync(jobFile(job, 'answer'))) fs.writeFileSync(jobFile(job, 'answer'), key); }
      return null;
    },
  };
}
module.exports = { sessionKit };
