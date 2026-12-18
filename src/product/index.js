// Wires the product into the app: the vault, projects, the engine, the pipeline, and the calls the window makes.
// Secret values go one way only, from a form field into the vault; no call returns one.
const path = require('node:path');
const { pkgDir } = require('../pkgdir');
const { createVault } = require('./vault');
const { createProjects, triggerJql, generatedJql, tokenName } = require('./projects');
const { createJiraClient } = require('./jira');
const { discoverJira, discoverRepo } = require('./discover');
const { createEngine, createFakeEngine } = require('./engine');
const { createPipeline } = require('./pipeline');
const { createTicketAgents } = require('./ticket-agent');
const { createGithub } = require('./github');
const { createAchilles } = require('./achilles');
const { widenPath, claudeStatus } = require('./claude');


async function checkClaudeKey(key) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey: key, maxRetries: 0, timeout: 15_000 });
  try { await client.models.list({ limit: 1 }); return { ok: true }; }
  catch (err) {
    if (err instanceof Anthropic.AuthenticationError) return { ok: false, error: 'Claude did not accept this key.' };
    if (err instanceof Anthropic.PermissionDeniedError) return { ok: false, error: 'This key may not use the API.' };
    if (err instanceof Anthropic.APIConnectionError) return { ok: false, error: 'The Claude API could not be reached.' };
    if (err instanceof Anthropic.APIError) return { ok: false, error: `The Claude API answered ${err.status}.` };
    return { ok: false, error: 'The key could not be checked.' };
  }
}

function setupProduct({ app, ipcMain, safeStorage, Notification, send, onProjectsChanged = () => {} }) {
  const data = app.getPath('userData');
  const dev = !app.isPackaged;
  const vault = createVault({ file: path.join(data, 'vault.json'), safeStorage });
  const projects = createProjects({ file: path.join(data, 'projects.json') });
  const demo = dev && process.env.TEST_LAB_ENGINE === 'fake';
  const pluginPath = pkgDir('@civitas-cerebrum/achilles');
  // New runs use the newest verified Achilles; a run in flight keeps the copy it started with.
  const achilles = createAchilles({ bundledDir: pluginPath, dataDir: path.join(data, 'achilles'), ...(dev && process.env.TEST_LAB_NPM_REGISTRY ? { registry: process.env.TEST_LAB_NPM_REGISTRY } : {}) });
  const autoUpdate = () => { try { return JSON.parse(require('node:fs').readFileSync(path.join(data, 'achilles', 'settings.json'), 'utf8')).auto !== false; } catch { return true; } };
  if (autoUpdate()) achilles.update().then((r) => { send('studio-changed', { achilles: true }); if (r.updated) notify({ title: 'Achilles was updated', body: r.note }); }).catch(() => {});
  const engine = demo ? createFakeEngine() : createEngine({ pluginPath: () => achilles.current().dir });
  const jiraBase = dev ? process.env.TEST_LAB_JIRA_BASE ?? null : null;
  const jiraWith = ({ site, email, token }) => createJiraClient({ site, email, token, baseUrl: jiraBase });
  // A project's own token, or else the token the terminal QA pipeline already has on this computer for the same
  // Jira e-mail (read from the pipeline's own settings file, never copied into the vault).
  const pipelineToken = (email) => { try { const c = require('../settings').jiraCredentials(); return c.token && c.email && String(c.email).trim().toLowerCase() === String(email ?? '').trim().toLowerCase() ? c.token : null; } catch { return null; } };
  const tokenFor = (site, email) => vault.get(tokenName(site, email)) ?? pipelineToken(email);
  const jiraFor = (p) => { const token = tokenFor(p.jira.site, p.jira.email); if (!token) throw new Error('The Jira token for this project is not stored. Open the project setup and enter it.'); return jiraWith({ ...p.jira, token }); };
  const notify = ({ title, body }) => { try { if (Notification.isSupported() && !(dev && process.env.TEST_LAB_HARNESS)) new Notification({ title, body: String(body ?? '').slice(0, 220) }).show(); } catch { /* no notifications here */ } };
  const githubFor = () => { const token = vault.get('github:token'); return token ? createGithub({ token }) : null; };
  const pipeline = createPipeline({ dir: path.join(data, 'projects'), projects, vault, engine, jiraFor, githubFor, notify, authFor: () => authFor(), onChange: (pid, extra) => send('studio-changed', { pid, ...(extra ?? {}) }) });
  // How runs reach Claude. 'claude-code' (the default): the person's installed Claude Code and its sign-in, normally
  // their Claude plan. 'api-key': the bundled runtime with a key from the vault, billed to that key's organisation.
  const engineFile = path.join(data, 'engine.json');
  const readEngine = () => { try { const j = JSON.parse(require('node:fs').readFileSync(engineFile, 'utf8')); return j.mode === 'api-key' ? 'api-key' : 'claude-code'; } catch { return 'claude-code'; } };
  const claudeOverride = dev ? process.env.TEST_LAB_CLAUDE_BIN ?? null : null;
  let claude = { installed: false, checked: false };
  const pathReady = widenPath().catch(() => {});
  const recheckClaude = async () => { await pathReady; claude = { ...(await claudeStatus(claudeOverride)), checked: true }; return claude; };
  recheckClaude().then(() => send('studio-changed', { engine: true })).catch(() => {});
  const engineInfo = () => ({ mode: readEngine(), claude: { installed: claude.installed, checked: claude.checked, version: claude.version ?? null, old: !!claude.old, signedIn: !!claude.signedIn, method: claude.method ?? null, plan: claude.plan ?? null }, keySet: vault.has('claude:api-key') });
  const whyNot = () => {
    if (demo) return null;
    if (readEngine() === 'api-key') return vault.has('claude:api-key') ? null : 'Add a Claude API key in the project setup, or switch to Claude Code.';
    if (!claude.installed) return 'Claude Code is not installed on this computer. Install it, or use an API key in the project setup.';
    if (claude.old) return `Claude Code ${claude.version} is too old; update it (claude update).`;
    if (!claude.signedIn) return 'Claude Code is not signed in. Run "claude auth login" in a terminal, then check again in the project setup.';
    return null;
  };
  const canRun = () => !whyNot();
  const authFor = () => (readEngine() === 'api-key' ? { apiKey: vault.get('claude:api-key'), claudePath: null } : { apiKey: null, claudePath: claude.path });

  const safe = (fn) => async (_e, ...args) => { try { return await fn(...args); } catch (err) { return { ok: false, error: String(err?.message ?? err).slice(0, 400) }; } };
  const pub = (p) => ({ ...p, jiraTokenSet: vault.has(tokenName(p.jira.site, p.jira.email)) || !!pipelineToken(p.jira.email), accounts: p.accounts.map((a) => ({ ...a, passwordSet: vault.has(`account:${p.id}:${a.env}`) })), properties: (p.properties ?? []).map((x) => ({ ...x, valueSet: x.secret ? vault.has(`prop:${p.id}:${x.name}`) : !!x.value })), githubSet: vault.has('github:token') });

  ipcMain.handle('studio-state', safe(() => { const all = projects.all(); const active = projects.active(); return { ok: true, projects: all.projects.map((p) => ({ ...pub(p), pickupJql: triggerJql(p), builtJql: generatedJql(p) })), active: active?.id ?? null, claudeKeySet: vault.has('claude:api-key'), keychain: vault.ready(), dev, demo, canRun: canRun(), engine: engineInfo(), achilles: { ...achilles.status(), dir: undefined, auto: autoUpdate() } }; }));
  ipcMain.handle('studio-achilles-auto', safe((on) => { require('node:fs').writeFileSync(path.join(data, 'achilles', 'settings.json'), JSON.stringify({ auto: !!on })); return { ok: true }; }));
  ipcMain.handle('studio-achilles-check', safe(async () => ({ ok: true, ...(await achilles.update()), dir: undefined })));
  ipcMain.handle('studio-claude-key', safe(async (key) => {
    const k = String(key ?? '').trim();
    if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(k)) return { ok: false, error: 'That does not look like a Claude API key (it starts with sk-ant-).' };
    const r = demo ? { ok: true } : await checkClaudeKey(k);
    if (r.ok) vault.set('claude:api-key', k);
    return r;
  }));
  ipcMain.handle('studio-engine', safe(async ({ mode, recheck } = {}) => {
    if (mode === 'claude-code' || mode === 'api-key') require('node:fs').writeFileSync(engineFile, JSON.stringify({ mode }));
    if (recheck) await recheckClaude();
    return { ok: true, ...engineInfo() };
  }));
  ipcMain.handle('studio-claude-key-remove', safe(() => { vault.delete('claude:api-key'); return { ok: true }; }));
  ipcMain.handle('studio-jira-connect', safe(async ({ site, email, token }) => {
    const name = tokenName(site, email);
    const typed = String(token ?? '').trim(); const fromPipeline = !typed && !vault.get(name) && !!pipelineToken(email);
    const t = typed || tokenFor(site, email);
    if (!t) return { ok: false, error: 'Enter the API token.' };
    const client = jiraWith({ site, email: String(email ?? '').trim(), token: t });
    const me = await client.myself();
    const list = await client.projects();
    if (String(token ?? '').trim()) vault.set(name, t);
    return { ok: true, me: { name: me.name }, projects: list, fromPipeline };
  }));
  ipcMain.handle('studio-jira-discover', safe(async ({ site, email, projectKey }) => {
    const token = tokenFor(site, email);
    if (!token) return { ok: false, error: 'Connect to Jira first.' };
    return { ok: true, ...(await discoverJira(jiraWith({ site, email, token }), String(projectKey))) };
  }));
  ipcMain.handle('studio-jql-test', safe(async ({ site, email, jql }) => {
    const token = tokenFor(site, email);
    if (!token) return { ok: false, error: 'Connect to Jira first.' };
    if (!String(jql ?? '').trim()) return { ok: false, error: 'The query is empty.' };
    const found = await jiraWith({ site, email, token }).search(String(jql).slice(0, 2000), 50);
    return { ok: true, count: found.length, capped: found.length >= 50, sample: found.slice(0, 5).map((i) => ({ key: i.key, summary: i.summary, status: i.status })) };
  }));
  // What a run needs on this computer besides the app: Node.js and npm for the project's tests, git for its history.
  ipcMain.handle('studio-prereqs', safe(async () => {
    await pathReady;
    const { execFile } = require('node:child_process');
    const ask = (cmd) => new Promise((res) => execFile(cmd, ['--version'], { timeout: 8000, shell: process.platform === 'win32' }, (err, out) => res(err ? null : String(out).trim().split('\n')[0].slice(0, 40))));
    const [node, npm, git] = await Promise.all([ask('node'), ask('npm'), ask('git')]);
    return { ok: true, node, npm, git };
  }));
  ipcMain.handle('studio-repo-discover', safe((dir) => discoverRepo(String(dir ?? ''))));
  ipcMain.handle('studio-save-project', safe(({ project, passwords = {}, secrets = {}, githubToken = '' }) => {
    const before = project.id ? projects.get(String(project.id)) : null;
    const r = projects.save(project);
    if (!r.ok) return r;
    const keep = new Set(r.project.properties.filter((x) => x.secret).map((x) => x.name));
    for (const x of before?.properties ?? []) if (x.secret && !keep.has(x.name)) vault.delete(`prop:${r.project.id}:${x.name}`);
    for (const x of r.project.properties) { const v = secrets[x.name]; if (x.secret && typeof v === 'string' && v) vault.set(`prop:${r.project.id}:${x.name}`, v); }
    for (const a of r.project.accounts) { const pw = passwords[a.env]; if (typeof pw === 'string' && pw) vault.set(`account:${r.project.id}:${a.env}`, pw); }
    if (typeof githubToken === 'string' && githubToken.trim()) vault.set('github:token', githubToken.trim().slice(0, 300));
    onProjectsChanged();
    // an edit can change what each stage picks up: check Jira now, so tickets the old queries queued are skipped
    if (before) Promise.resolve().then(() => pipeline.poll(r.project.id)).catch(() => {});
    return { ok: true, project: pub(r.project) };
  }));
  // Settings edits only the queries: the pickup query (empty = built from the workflow) and the saved filters.
  ipcMain.handle('studio-save-queries', safe(({ pid, jql, filters }) => {
    const p = projects.get(String(pid)); if (!p) return { ok: false, error: 'No such project' };
    const r = projects.save({ ...p, workflow: { ...p.workflow, jql: String(jql ?? '') }, filters: Array.isArray(filters) ? filters : p.filters });
    if (!r.ok) return { ok: false, error: (r.problems ?? []).join(' ') || r.error };
    onProjectsChanged();
    Promise.resolve().then(() => pipeline.poll(r.project.id)).catch(() => {});
    return { ok: true, project: { ...pub(r.project), pickupJql: triggerJql(r.project) } };
  }));
  ipcMain.handle('studio-project-remove', safe((id) => { const p = projects.get(String(id)); if (p) { pipeline.setOn(p.id, false); for (const a of p.accounts) vault.delete(`account:${p.id}:${a.env}`); for (const x of p.properties ?? []) vault.delete(`prop:${p.id}:${x.name}`); projects.remove(p.id); onProjectsChanged(); } return { ok: true }; }));
  ipcMain.handle('studio-set-active', safe((id) => { projects.setActive(String(id)); onProjectsChanged(); return { ok: true }; }));
  const P = (fn) => safe((pid, ...rest) => { if (!projects.get(String(pid))) return { ok: false, error: 'No such project' }; return fn(String(pid), ...rest); });
  ipcMain.handle('studio-status', P((pid) => ({ ok: true, ...pipeline.status(pid) })));
  ipcMain.handle('studio-poll', P((pid) => pipeline.poll(pid)));
  ipcMain.handle('studio-on', P((pid, on) => { if (on && !canRun()) return { ok: false, error: whyNot() }; return pipeline.setOn(pid, !!on); }));
  ipcMain.handle('studio-run', P((pid, key) => { if (!canRun()) return { ok: false, error: whyNot() }; if (!/^[A-Z][A-Z0-9]+-\d+$/.test(String(key))) return { ok: false, error: 'That is not a ticket key' }; return pipeline.run(pid, String(key)); }));
  ipcMain.handle('studio-stop', P((pid) => pipeline.stop(pid)));
  ipcMain.handle('studio-pause', P((pid) => pipeline.pause(pid)));
  ipcMain.handle('studio-send', P((pid, text) => pipeline.send(pid, text)));
  ipcMain.handle('studio-answer', P((pid, id, payload) => pipeline.answer(pid, String(id), payload)));
  ipcMain.handle('studio-events', P((pid, runId) => ({ ok: true, events: pipeline.events(pid, runId) })));
  ipcMain.handle('studio-draft-edit', P((pid, key, text) => pipeline.editDraft(pid, String(key), text)));
  ipcMain.handle('studio-draft-drop-defect', P((pid, key, i) => pipeline.dropDefect(pid, String(key), Number(i))));
  ipcMain.handle('studio-draft-restore-defect', P((pid, key, j) => pipeline.restoreDefect(pid, String(key), Number(j))));
  ipcMain.handle('studio-file-defects', P((pid, key, picks) => pipeline.fileDefects(pid, String(key), (Array.isArray(picks) ? picks : []).slice(0, 20).map((p) => ({ i: Number(p?.i), sha: String(p?.sha ?? '') })))));
  ipcMain.handle('studio-draft-drop-defect-attachment', P((pid, key, i, j) => pipeline.dropDefectAttachment(pid, String(key), Number(i), Number(j))));
  ipcMain.handle('studio-draft-edit-defect', P((pid, key, i, change) => pipeline.editDefect(pid, String(key), Number(i), { summary: String(change?.summary ?? ''), body: String(change?.body ?? '') })));
  ipcMain.handle('studio-draft-drop-attachment', P((pid, key, i) => pipeline.dropAttachment(pid, String(key), Number(i))));
  ipcMain.handle('studio-approve', P((pid, key, fingerprint) => pipeline.post(pid, String(key), String(fingerprint))));
  ipcMain.handle('studio-reject', P((pid, key) => pipeline.reject(pid, String(key))));
  ipcMain.handle('studio-filter', P(async (pid, index) => { const p = projects.get(pid); const f = p.filters[Number(index)]; if (!f) return { ok: false, error: 'No such filter' }; return { ok: true, name: f.name, tickets: await jiraFor(p).search(f.jql, 50) }; }));
  // Built-in tabs beside the saved filters: the project's open sprint, and a search by key, number or words.
  ipcMain.handle('studio-find', P(async (pid, kind, text) => {
    const p = projects.get(pid); const pk = p.jira.projectKey;
    if (kind === 'sprint') return { ok: true, name: 'Sprint', tickets: await jiraFor(p).search(`project = "${pk}" AND sprint in openSprints() ORDER BY status ASC, updated DESC`, 100) };
    const t = String(text ?? '').trim().slice(0, 100);
    if (!t) return { ok: false, error: 'Type a ticket key, a number or some words.' };
    const key = /^\d+$/.test(t) ? `${pk}-${t}` : /^[A-Za-z][A-Za-z0-9]+-\d+$/.test(t) ? t.toUpperCase() : null;
    const jql = key ? `key = "${key}"` : `project = "${pk}" AND text ~ "${t.replace(/["\\]/g, ' ')}" ORDER BY updated DESC`;
    const name = `Search: ${t}`;
    const words = async () => jiraFor(p).search(`project = "${pk}" AND text ~ "${t.replace(/["\\]/g, ' ')}" ORDER BY updated DESC`, 50);
    try {
      if (!key) return { ok: true, name, tickets: await words() };
      const hit = await jiraFor(p).search(jql, 1).catch(() => []);
      if (hit.length) return { ok: true, name, tickets: hit };
      // no such ticket: say so, and for a bare number also list tickets that mention it (a PR or board number)
      const note = `${key} does not exist, or you cannot see it.`;
      const mention = /^\d+$/.test(t) ? await words() : [];
      return { ok: true, name, note: !/^\d+$/.test(t) ? note : mention.length ? `${note} Tickets in ${pk} that mention ${t}:` : `${note} No ticket in ${pk} mentions ${t} either.`, tickets: mention };
    } catch (err) { return { ok: false, error: String(err?.message ?? err).slice(0, 300) }; }
  }));
  ipcMain.handle('studio-enqueue', P((pid, key) => (/^[A-Z][A-Z0-9]+-\d+$/.test(String(key)) ? pipeline.enqueue(pid, String(key)) : { ok: false, error: 'That is not a ticket key' })));
  ipcMain.handle('studio-resume', P((pid, key) => { if (!canRun()) return { ok: false, error: whyNot() }; return pipeline.resume(pid, String(key)); }));
  ipcMain.handle('studio-requeue', P((pid, key) => pipeline.requeue(pid, String(key))));
  // the ticket assistant's "continue the run with this": the run's own session takes the message; posting still waits for approval
  ipcMain.handle('studio-follow-up', P((pid, key, text) => { if (!canRun()) return { ok: false, error: whyNot() }; if (!/^[A-Z][A-Z0-9]+-\d+$/.test(String(key))) return { ok: false, error: 'That is not a ticket key' }; return pipeline.followUp(pid, String(key), String(text ?? '').slice(0, 8000)); }));

  const ticketAgents = createTicketAgents({ engine, pipeline, projects, authFor: () => authFor(), dataDir: data, canRun, whyNot });
  return { projects, pipeline, jiraFor, ticketAgents, close: () => { ticketAgents.close(); pipeline.close(); } };
}

module.exports = { setupProduct, tokenName };
