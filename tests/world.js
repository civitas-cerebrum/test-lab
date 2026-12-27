// A project with a pipeline of its own, for the checks of the team's rules: the real pipeline, project file, vault and seal,
// against the stand-in Claude Code (tests/session-kit.js) and Jira. Fictional data only.
const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path');
const APP = path.join(__dirname, '..');
const P = require(`${APP}/src/product/projects.js`); const PL = require(`${APP}/src/product/pipeline.js`);
const { createVault } = require(`${APP}/src/product/vault.js`); const { createJiraClient } = require(`${APP}/src/product/jira.js`); const { sessionKit } = require('./session-kit.js');
const { createApprovals } = require(`${APP}/src/product/approvals.js`); const { createTeam } = require(`${APP}/src/product/team.js`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out waiting'); await wait(40); } };
const BASE = { name: 'Web shop', repo: '/work/web-shop', jira: { site: 'shop.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, workflow: { trigger: ['Ready for QA'], onPass: 'Tested', onFail: 'Rework' }, environments: [{ name: 'staging', url: 'https://staging.shop.example.test' }], accounts: [{ label: 'Admin', username: 'admin@example.test', env: 'ADMIN' }] };
// T: the folder everything is made in. jira(): the stand-in Jira, asked for when a world is made
module.exports = (T, jira) => {
  // One project with a pipeline of its own against the stand-in Claude Code and Jira. over: laid over the project.
  const plainStorage = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString() };
  const sealFor = (vault, kind) => ({ has: (id) => vault.has(`${kind}:${id}`), get: (id) => vault.get(`${kind}:${id}`), set: (id, x) => vault.set(`${kind}:${id}`, x), delete: (id) => vault.delete(`${kind}:${id}`) }); // as src/product/index.js makes them
  function world(name, over = {}, opts = {}) {
    const kit = sessionKit(T, name, opts.driver); const repo = path.join(T, `${name}-repo`); fs.rmSync(repo, { recursive: true, force: true }); fs.mkdirSync(repo, { recursive: true });
    let vault = createVault({ file: path.join(kit.data, 'vault.json'), safeStorage: plainStorage }); vault.set('account:x:none', 'unused-value');
    let projects; const open = () => P.createProjects({ file: path.join(kit.data, 'projects.json'), seal: { get: (id) => vault.get(`permissions:${id}`), set: (id, x) => vault.set(`permissions:${id}`, x), delete: (id) => vault.delete(`permissions:${id}`) }, rulesSeal: sealFor(vault, 'rules') }); projects = open();
    if (opts.asPerson !== false) { const save = projects.save; projects.save = (x, o) => save(x, { rules: true, ...o }); } // what a check saves, the person saved in Settings
    const r = projects.save({ ...BASE, repo, ...over, workflow: { ...BASE.workflow, ...over.workflow }, agent: { ...over.agent } }); if (!r.ok) throw new Error(r.problems.join('; '));
    const told = []; const J = opts.jira ?? jira();
    const approvals = createApprovals({ file: path.join(kit.data, 'command-approvals.json'), seal: sealFor(vault, 'commands') });
    const newTeam = () => createTeam({ dir: kit.data, approvals, ...opts.team }); let team = newTeam();
    const make = () => PL.createPipeline({ team, dir: path.join(kit.data, 'projects'), projects, vault, sessions: kit.driver, timing: { ...kit.timing, ...opts.timing }, pluginDir: () => '/plugins/achilles', pluginVersion: () => '0.3.1', authFor: () => ({ claudePath: 'x' }), jiraFor: (p) => createJiraClient({ ...p.jira, token: 'stub-token', baseUrl: J.url }), onChange: () => {}, notify: (e) => told.push(e), ...opts.pipeline });
    const w = { approvals, team, kit, repo, vault, projects, told, pid: r.project.id, pipe: make(), jira: J,
      ticket: (key) => w.pipe.status(w.pid).tickets.find((t) => t.key === key) ?? null,
      may: (change) => { const r = projects.setPermissions(w.pid, change); assert(r.ok, r.error); },
      run: (key, o) => w.pipe.run(w.pid, key, o),
      // answers what the stand-in asks until the ticket is neither running nor asking
      settled: (key, ms = 20000) => until(() => { const t = w.ticket(key); if (t && !['running', 'needs-you', 'queued', 'posting'].includes(t.state)) return t; w.kit.answer(w.pipe, w.pid); return null; }, ms),
      // Test Lab closed and started again: on the tickets' records alone, or with every data file read anew
      reopen() { w.pipe.close(); w.team = team = newTeam(); w.pipe = make(); }, restart() { w.pipe.close(); w.team = team = newTeam(); w.vault = vault = createVault({ file: path.join(kit.data, 'vault.json'), safeStorage: plainStorage }); w.projects = projects = open(); w.pipe = make(); },
      async close() { try { await w.pipe.stop(w.pid); } catch { /* none */ } w.pipe.close(); } };
    return w;
  }
  return { world, wait, until, BASE, plainStorage, sealFor };
};
