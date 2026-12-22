const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path'); const os = require('node:os'); const crypto = require('node:crypto');
// "Your team's rules and tools": the project-level customisation points. Fictional data only; stand-in commands are node
// scripts started as `node <script>`. Run: node tests/custom.test.js (part of npm test)
const APP = path.join(__dirname, '..'); const T = fs.realpathSync(process.env.T || fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-c-')));
const P = require(`${APP}/src/product/projects.js`);
const S = require(`${APP}/src/product/sessions.js`);
const PL = require(`${APP}/src/product/pipeline.js`);
const CO = require(`${APP}/src/coordinator.js`);
const { createVault } = require(`${APP}/src/product/vault.js`);
const { createJiraClient } = require(`${APP}/src/product/jira.js`);
const { sessionKit } = require('./session-kit.js');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out waiting'); await wait(40); } };
const slash = (s) => String(s).replace(/\\/g, '/');
const BASE = { name: 'Web shop', repo: '/work/web-shop', jira: { site: 'shop.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, workflow: { trigger: ['Ready for QA'], onPass: 'Tested', onFail: 'Rework' }, environments: [{ name: 'staging', url: 'https://staging.shop.example.test' }], accounts: [{ label: 'Admin', username: 'admin@example.test', env: 'ADMIN' }] };
const OLD = { id: 'abcde12345', createdAt: '2026-12-01T00:00:00.000Z' };
const ISSUE = { key: 'SHOP-101', type: 'Story', status: 'Ready for QA', summary: 'Checkout with a saved card', description: 'As a shopper I pay with a saved card.' };

(async () => {
  { // c0 with the section untouched, a run is what it was before the section existed: the same command line, the same
    // settings file, the same guard configuration, the same brief, and the coordinator is told the same. The literal
    // values below were captured from the code before any customisation point was added (commit 1893a71). When the
    // brief or a prompt is reworded on purpose, capture its new fingerprint; nothing else here should ever move.
    const project = P.clean(BASE, OLD);
    assert(!('custom' in project), 'an untouched project file has no "custom" key');
    assert.equal(sha(JSON.stringify(project)), 'ec6de717ddc78e52ad98770ddb5053e9d7ee2147d8a67090065468d23c084c76', 'the stored project');
    assert.deepEqual(S.testerArgs({ name: 'SHOP-101 · Test', model: 'claude-opus-5-5', autonomy: 'auto', settingsFile: '/data/s/settings.json', pluginDir: '/data/achilles', addDirs: [], prompt: 'BRIEF' }),
      ['--bg', '--setting-sources', 'project,local', '--plugin-dir', '/data/achilles', '--model', 'claude-opus-5-5', '--permission-mode', 'auto', '--settings', '/data/s/settings.json', '--name', 'SHOP-101 · Test', 'BRIEF']);
    const deny = ['Bash(git push:*)', 'Bash(gh pr create:*)', 'Bash(gh pr comment:*)', 'Bash(gh pr merge:*)', 'Bash(gh pr review:*)', 'Bash(gh pr edit:*)', 'Bash(gh pr close:*)', 'Bash(gh pr reopen:*)', 'Bash(gh pr ready:*)', 'Bash(gh issue:*)', 'Bash(gh release:*)', 'Bash(gh api:*)', 'Bash(npm publish:*)'];
    const allow = ['Write(.testlab/runs/**)', 'Edit(.testlab/runs/**)', 'Read', 'Glob', 'Grep', 'mcp__achilles__delegate_qa'];
    const hooks = { PreToolUse: [{ matcher: 'Bash|Read|Glob|Grep', hooks: [{ type: 'command', command: '"/usr/bin/node" "/data/guard/run-hook.js" pre "/data/s"' }] }], SessionStart: [{ hooks: [{ type: 'command', command: '"/usr/bin/node" "/data/guard/run-hook.js" env "/data/s"' }] }] };
    const at = { node: '/usr/bin/node', script: '/data/guard/run-hook.js', dir: '/data/s' };
    for (const a of ['supervised', 'auto']) assert.equal(JSON.stringify(S.settingsFor({ ...at, autonomy: a })), JSON.stringify({ permissions: { deny, allow }, hooks }), `settings, ${a}`);
    assert.equal(JSON.stringify(S.settingsFor({ ...at, autonomy: 'autonomous' })), JSON.stringify({ permissions: { deny, allow: [...allow, 'Bash', 'Agent', 'Task', 'Skill', 'mcp__achilles'] }, hooks }), 'settings, without asking');
    assert.equal(sha(PL.runPrompt({ project, issue: ISSUE, outFile: '/work/web-shop/.testlab/runs/SHOP-101-x/verdict.json' })), '1a1904c08848954e3418310f46257904e59910d3a98f2f10ac6a33d5980c94e6', 'the brief');
    assert.equal(sha(slash(CO.coordinatorPrompt({ cwd: '/work/web-shop', folders: [], heldFile: '/work/web-shop/.testlab/coordination/held.json' }))), '781cc11515c24a45d741e0872bc5f525cccd97afde1590d681e69343b524516c', 'the coordinator\'s prompt');
    assert.equal(JSON.stringify(CO.sessionsBody([{ name: 'Web shop', posting: 'confirm', status: { on: false, tickets: [{ key: 'SHOP-101', summary: 's', state: 'queued', stageName: 'Test' }] }, sessions: [] }])),
      '{"note":"Written by Test Lab. Read-only: ask for a run with run-requests/, never change this file.","lastEvent":0,"projects":[{"project":"Web shop","autoPickup":false,"posting":"waits for the owner\'s approval","checkedJiraAt":null,"tickets":[{"ticket":"SHOP-101","summary":"s","state":"queued","stage":"Test","verdict":null,"error":null,"session":null}]}]}', 'sessions.json');
    console.log('c0 untouched section: project file, command line, settings (three supervision modes), brief, coordinator prompt and sessions.json are what they were');
  }
  console.log('all customisation checks passed');
})().catch((e) => { console.error('FAILED', e.stack ?? e); process.exit(1); });
