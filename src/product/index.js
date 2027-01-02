// Wires the product into the app: the vault, projects, the session driver, the pipeline, and the calls the window makes.
// Secret values go one way only, from a form field into the vault; no call returns one.
const path = require('node:path');
const { pkgDir } = require('../pkgdir');
const { createVault } = require('./vault');
const { createProjects, patched, asTickets, sendPrs, sendsPrs, SWITCHES, triggerJql, generatedJql, tokenName, cutToken, strayToken, unusedTokens, siteOf, emailOf, jqlProblem } = require('./projects');
const { createJiraClient } = require('./jira');
const { discoverJira, discoverRepo } = require('./discover'); const { isFull } = require('../full-path');
const { createSearch } = require('./search.js');
const { createPipeline } = require('./pipeline');
const { createSessionDriver } = require('./sessions'); const { claudeConfigFile } = require('../claude-home'); const { createPhones } = require('./phones'); const { createPlaces, placesOf } = require('./run-place'); const { createAdb, findAdb } = require('./device');
const { createGithub, createPullState, runGh } = require('./github');
const { createAchilles } = require('./achilles');
const { widenPath, claudeStatus, versionOf } = require('./claude');
const { createApprovals } = require('./approvals');
const { setupCustom } = require('./custom-ipc');
const { createTeam, pluginOf } = require('./team'); const { customOf } = require('./custom');
const { createPublisher } = require('./publish');
const { createReports } = require('./report'); const { broughtBack } = require('./safe-file');
const { rulesFile, cachedRules, isUrl, RULES_MAX } = require('./team-rules');
const coord = require('../coordinator.js');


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

// notifyEvent: Test Lab's notifier (src/notify.js); without one, a plain notification as before
const ENGINES = ['claude-code', 'api-key'];
function setupProduct({ app, ipcMain, safeStorage, Notification, send, sessionsHome = () => require('node:os').homedir(), onProjectsChanged = () => {}, onTrusted = () => {}, heldElsewhere = () => null, notifyEvent = null, autoRunner = () => null, setAutoRunner = null, workspace = () => null, reveal = () => {}, leaseDir = () => null, online = async () => true, onRequest = () => true, onPhoneFree = () => {}, coordPrivate = () => [] }) {
  const data = app.getPath('userData');
  const dev = !app.isPackaged;
  const vault = createVault({ file: path.join(data, 'vault.json'), safeStorage });
  // what Test Lab may do on its own is sealed in the vault: a switch only a person can turn on (Settings or the setup);
  // and so are the team's rules and the commands the person said yes to: a program that can write files (the coordinator
  // reads Jira text) can neither loosen the first nor confirm the second
  const sealFor = (kind) => ({ has: (id) => vault.has(`${kind}:${id}`), get: (id) => vault.get(`${kind}:${id}`), set: (id, text) => vault.set(`${kind}:${id}`, text), delete: (id) => vault.delete(`${kind}:${id}`), turn: vault.turn, works: vault.works });
  const projects = createProjects({ file: path.join(data, 'projects.json'), seal: sealFor('permissions'), rulesSeal: sealFor('rules'), placesSeal: sealFor('places') });
  const approvals = createApprovals({ file: path.join(data, 'command-approvals.json'), seal: sealFor('commands') });
  const protect = ownFiles(data);
  const demo = dev && process.env.TEST_LAB_ENGINE === 'fake';
  const pluginPath = pkgDir('@civitas-cerebrum/achilles');
  // New runs use the newest verified Achilles; a run in flight keeps the copy it started with.
  const achilles = createAchilles({ bundledDir: pluginPath, dataDir: path.join(data, 'achilles'), inUse: () => pipeline.achillesInUse(), restored: (e) => setImmediate(() => notify(broughtBack(e))), /* (read right below, before anything can be told) */ ...(dev && process.env.TEST_LAB_NPM_REGISTRY ? { registry: process.env.TEST_LAB_NPM_REGISTRY } : {}) });
  if (achilles.auto()) achilles.update().then((r) => { send('studio-changed', { achilles: true }); if (r.updated) notify({ kind: 'update', id: `achilles:${r.version ?? r.note ?? Date.now()}`, target: { screen: 'studio' }, title: 'Achilles was updated', body: r.note }); }).catch(() => {});
  const claudeOverride = dev ? process.env.TEST_LAB_CLAUDE_BIN ?? null : null;
  const jiraBase = dev ? process.env.TEST_LAB_JIRA_BASE ?? null : null;
  const jiraWith = ({ site, email, token }) => createJiraClient({ site: siteOf(site), email: emailOf(email), token, baseUrl: jiraBase });
  // A project's own token, or else the token the terminal QA pipeline already has on this computer for the same
  // Jira e-mail (read from the pipeline's own settings file, never copied into the vault), and only for the site that pipeline is
  // set up for (settings.js, pipelineSite). why: it is there, and not used for this site. Whoever needs a sign-in asks signInFor.
  const pipelineFor = (site, email) => { try {
    const S = require('../settings'); const c = S.jiraCredentials(); if (!c.token || !c.email || String(c.email).trim().toLowerCase() !== String(email ?? '').trim().toLowerCase()) return { token: null, why: null };
    const at = S.pipelineSite(); const here = /^\s*http:/i.test(String(site ?? '')) ? null : siteOf(site); if (at.site && here && at.site === here) return { token: c.token, why: null };
    return { token: null, why: `This computer's QA pipeline has a Jira token for this e-mail. It is not used for ${siteOf(site)}, because the pipeline ${at.site ? `is set up for ${at.site}` : at.why}` };
  } catch { return { token: null, why: null }; } };
  const signInFor = (site, email) => { const own = vault.get(tokenName(site, email)); return own ? { token: own, from: 'vault', why: null } : { from: 'pipeline', ...pipelineFor(site, email) }; };
  const tokenFor = (site, email) => signInFor(site, email).token;
  // a token an earlier Test Lab stored under the text as it was typed goes under the name its project looks for
  for (const p of projects.all().projects) { const name = tokenName(p.jira.site, p.jira.email); if (vault.has(name)) continue; const old = cutToken(vault.names(), p.jira.site, p.jira.email, projects.all().projects) ?? strayToken(vault.names(), p.jira.site, p.jira.email); const token = old && vault.get(old); if (token) try { vault.set(name, token); vault.delete(old); } catch { /* no keychain now: the next start tries again */ } }
  const NO_TOKEN = 'No Jira token is saved for this project: enter it in Settings → Jira';
  const LOCKED = "The saved Jira token cannot be read now: this computer's keychain is locked, or refused Test Lab. Unlock it and try again. If that does not help, enter the token again in Settings → Jira";
  const noTokenOf = (site, email) => (vault.locked(tokenName(site, email)) ? { error: LOCKED, kind: 'keychain' } : { error: ((why) => (why ? `${why}. Enter the API token in Settings → Jira` : NO_TOKEN))(pipelineFor(site, email).why), kind: 'signin' });
  const jiraFor = (p) => { const token = tokenFor(p.jira.site, p.jira.email); if (!token) { const no = noTokenOf(p.jira.site, p.jira.email); throw Object.assign(new Error(no.error), { kind: no.kind }); } return jiraWith({ ...p.jira, token }); };
  const notify = (ev) => { if (notifyEvent) { notifyEvent(ev); return; } try { if (Notification.isSupported() && !(dev && process.env.TEST_LAB_HARNESS)) new Notification({ title: ev.title, body: String(ev.body ?? '').slice(0, 220) }).show(); } catch { /* no notifications here */ } };
  const githubFor = () => { const token = vault.get('github:token'); return token ? createGithub({ token, ...githubAt }) : null; };
  const githubAt = dev && process.env.TEST_LAB_GITHUB_BASE ? { base: process.env.TEST_LAB_GITHUB_BASE } : {}; // (checks only: the token goes to GitHub)
  // A ticket's run is a Claude Code background session. Claude Code mode: the person's installed Claude Code and its
  // sign-in. API-key mode: the same program as it ships inside Test Lab (the Agent SDK's copy), with the key.
  const bundledClaude = () => path.join(pkgDir(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`), process.platform === 'win32' ? 'claude.exe' : 'claude');
  const sessionBin = () => (claudeOverride ?? (readEngine() === 'api-key' ? bundledClaude() : claude.path ?? 'claude'));
  const sessions = createSessionDriver({ bin: sessionBin, home: sessionsHome, dataDir: data });
  // under the window checks the stand-in's runs take seconds, so they are looked at more often
  // how often sessions are looked at, and (for the checks) how long an ended turn without a result may sit before it is
  // flagged and how long a run may work: TEST_LAB_SESSION_POLL_MS, TEST_LAB_STALL_MS, TEST_LAB_MAX_WORK_MS, TEST_LAB_NEED_DELAY_MS (unpackaged only)
  const envMs = (name) => (dev && Number(process.env[name]) > 0 ? Number(process.env[name]) : null);
  const timing = { ...(envMs('TEST_LAB_AGAIN_MS') ? { againMs: envMs('TEST_LAB_AGAIN_MS'), backoff: [envMs('TEST_LAB_AGAIN_MS')] } : {}), ...(envMs('TEST_LAB_SESSION_POLL_MS') ? { pollMs: envMs('TEST_LAB_SESSION_POLL_MS'), goneEveryMs: 100, landedMs: 300 } : {}), ...(envMs('TEST_LAB_STALL_MS') ? { stallMs: envMs('TEST_LAB_STALL_MS') } : {}), ...(envMs('TEST_LAB_MAX_WORK_MS') ? { maxWorkMs: envMs('TEST_LAB_MAX_WORK_MS') } : {}), ...(envMs('TEST_LAB_NEED_DELAY_MS') ? { needDelayMs: envMs('TEST_LAB_NEED_DELAY_MS') } : {}) };
  // Claude Code's own settings, the file main.js reads and the person's Allow writes
  const claudeConfig = () => (dev && process.env.TEST_LAB_CLAUDE_CONFIG) || claudeConfigFile();
  // asked at every look at a project: read again only when the file changed (or after two seconds: a folder can become a checkout)
  const trustMemo = new Map(); const trustedNow = (d) => {
    let mark = ''; try { const s = require('node:fs').statSync(claudeConfig()); mark = `${s.mtimeMs}:${s.size}:${s.ino}`; } catch { /* no file: nothing is trusted */ }
    const m = trustMemo.get(d); if (m && m.mark === mark && Date.now() - m.at < 2000) return m.yes;
    const yes = coord.trusted(claudeConfig(), d); trustMemo.set(d, { mark, yes, at: Date.now() }); return yes; };
  // a folder a run is given to read (--add-dir) must be one Claude Code trusts, read the way it reads it; a folder
  // inside the project's own (trusted) folder needs no entry of its own
  const trustedDir = (d, cwd) => { const rel = path.relative(path.resolve(cwd), path.resolve(d)); if (!rel.startsWith('..') && !path.isAbsolute(rel)) return true; return trustedNow(d); };
  // the folder a run works in: trusted by its own record, never by being inside itself};
  // under the window checks nothing is fetched: a stand-in answers from a file of { address: { status, type, body, location } }
  const rulesFetch = dev && process.env.TEST_LAB_HARNESS ? async (url) => { let all = {}; try { all = JSON.parse(require('node:fs').readFileSync(process.env.TEST_LAB_RULES_STUB, 'utf8')); } catch { /* none */ } const a = all[url]; if (!a) throw new Error('no network in a check'); return new Response(a.body ?? null, { status: a.status ?? 200, headers: { 'content-type': a.type ?? 'text/plain', ...(a.location ? { location: a.location } : {}) } }); } : fetch;
  // and nothing is ever pushed or opened: git and gh are the stand-ins a check names, or there are none
  const publisher = createPublisher({ home: path.join(data, 'publishing'), ...(process.env.TEST_LAB_HARNESS ? { bins: dev && process.env.TEST_LAB_GIT_BIN && process.env.TEST_LAB_GH_BIN ? { git: ['node', process.env.TEST_LAB_GIT_BIN], gh: ['node', process.env.TEST_LAB_GH_BIN] } : null } : {}) }); publisher.tidy().catch(() => {});
  const team = createTeam({ dir: data, approvals, publisher, achilles: (c) => achilles.choose(c), achillesCannot: (v) => achilles.cannot(v), workspace, fetchImpl: rulesFetch });
  // with a stand-in Jira (checks) nothing outside is asked
  const pullState = jiraBase && !githubAt.base ? null : createPullState({ ...githubAt, token: () => vault.get('github:token') ?? null, gh: jiraBase ? null : runGh });
  // automatic posting from an earlier Test Lab is off now: said once, by name, also to someone who turned approval
  // notifications off (they had nothing to approve until now)
  if (projects.askAgain.length) notify({ kind: 'approval', always: true, id: `ask-again:${projects.askAgain.map((p) => p.id).join()}:${Date.now()}`, target: { screen: 'settings' }, title: 'Automatic posting is off: Test Lab asks first now', body: `${projects.askAgain.map((p) => p.name).join(', ')}: every draft waits for you. Turn on what Test Lab may do without asking in Settings → Permissions.` });
  // The phones runs share with each other and with the QA coordinator (phones.js). Window checks name a stand-in adb or have
  // none. A run's own adb, and the marks on what it starts, are in a folder of this Test Lab in the temp folder (run-place.js).
  const adbBin = findAdb; const phones = createPhones({ onRelease: (e) => { try { onPhoneFree(e); } catch { /* the lease is gone all the same; the coordinator's own look shows it */ } }, dir: leaseDir, adb: createAdb(adbBin), adbBin, ...(envMs('TEST_LAB_PHONE_GRACE_MS') ? { graceMs: envMs('TEST_LAB_PHONE_GRACE_MS') } : {}), places: createPlaces({ root: placesOf(data), adb: adbBin }) });
  const pipeline = createPipeline({ phones, online, onRequest, coordPrivate, team, trustedDir, trustedRepo: (d) => (demo && !process.env.TEST_LAB_CLAUDE_CONFIG) || trustedNow(d), dir: path.join(data, 'projects'), projects, vault, sessions, timing, pluginDir: () => achilles.current().dir, pluginVersion: () => achilles.current().version, jiraFor, jiraToken: (p) => tokenFor(p.jira.site, p.jira.email), pipelineToken: () => { try { return require('../settings').jiraCredentials().token; } catch { return null; } }, githubFor, pullState, notify, authFor: () => authFor(), heldElsewhere, autoRunner, protect, noEngine: () => noEngine(), onChange: (pid, extra) => send('studio-changed', { pid, ...(extra ?? {}) }) });
  // the daily report of each project that has one: looked at a moment after the start (what was missed) and every half minute
  const reports = createReports({ dir: data, projects, journal: team.journal, ticketsOf: (pid) => pipeline.glance(pid).tickets, mask: (pid, x) => pipeline.mask(pid, x), notify });
  approvals.heard((e) => pipeline.damaged(e)); reports.heard((e) => pipeline.damaged({ ...e, hold: false })); // (only which day was reported last: nothing has to wait for it)
  const reportCheck = () => { try { reports.check(); } catch (err) { console.error('daily report:', err.message); } }; setTimeout(reportCheck, 3000).unref?.(); setInterval(reportCheck, 30_000).unref?.();
  // How runs reach Claude. 'claude-code' (the default): the person's installed Claude Code and its sign-in, normally
  // their Claude plan. 'api-key': the bundled runtime with a key from the vault, billed to that key's organisation.
  // A damaged choice comes back from its last good copy. Without one nobody knows whose sign-in runs may use, so none starts
  // until the person has chosen again (noEngine: why, in words).
  const engineChoice = require('../choices').createChoices({ file: path.join(data, 'engine.json'), what: 'The settings of how runs use Claude', ok: (j) => ENGINES.includes(j.mode) || typeof j.lost === 'string', restored: (e) => notify(broughtBack(e)) });
  const noEngine = () => { const why = engineChoice.note(); return why ? `${why}. No run starts until you choose in Settings → App what runs use: Claude Code or an API key.` : null; };
  const readEngine = () => (noEngine() ? null : engineChoice.read().mode ?? 'claude-code');
  { const why = noEngine(); if (why) notify({ kind: 'needs-you', always: true, id: `engine:${why}`, target: { screen: 'settings' }, title: 'No run starts: choose what runs use', body: why }); }
  let claude = { installed: false, checked: false };
  let own = { checked: false, version: null }; // Test Lab's own copy, which runs use with an API key: looked at before the first run, not by it
  const pathReady = widenPath().catch(() => {});
  const recheckClaude = async () => { await pathReady; claude = { ...(await claudeStatus(claudeOverride).catch(() => ({ installed: true, path: null, problem: 'start' }))), checked: true }; if (readEngine() === 'api-key') own = { checked: true, version: await versionOf(claudeOverride ?? bundledClaude(), 20000).catch(() => null) }; return claude; };
  recheckClaude().then(() => send('studio-changed', { engine: true })).catch(() => {});
  // (the person's own setting, a company's proxy say: Claude's requests and its key go there. The host is said, never a sign-in in it)
  const claudeAt = () => { const x = process.env.ANTHROPIC_BASE_URL; if (!x) return null; try { return new URL(x).host || 'an address that cannot be read'; } catch { return 'an address that cannot be read'; } };
  const engineInfo = () => ({ mode: readEngine(), claudeAt: claudeAt(), unsure: noEngine(), claude: { installed: claude.installed, checked: claude.checked, version: claude.version ?? null, old: !!claude.old, signedIn: !!claude.signedIn, problem: claude.problem ?? null, method: claude.method ?? null, plan: claude.plan ?? null }, own, keySet: vault.has('claude:api-key') });
  const OWN_BROKEN = 'The Claude Code that comes inside Test Lab does not start on this computer, so no run can start with an API key. Install Test Lab again, or install Claude Code, sign in and choose it in Settings → App.';
  // A project that always uses one Achilles: whether that one can run in this Test Lab is found out now, and said, not only
  // at the first run it refuses (an update of Test Lab may have brought other libraries)
  // with auto-update off nothing is asked of the registry at the start: then only a copy that is here already is looked at
  async function checkPins({ tell = false, again = false } = {}) {
    let any = false;
    for (const p of projects.all().projects) {
      const a = customOf(p)?.achilles; if (a?.follow !== 'pin') continue; any = true; const r = await achilles.check(a.version, { again, ask: again || autoUpdate() }).catch(() => null);
      if (r?.never && tell) notify({ kind: 'unfinished', id: `achilles-pin:${p.id}:${a.version}:${Date.now()}`, target: { screen: 'studio', pid: p.id }, title: `${p.name}: no test starts`, body: `${r.error}. Choose another version in Settings → Project.` });
    }
    if (any) send('studio-changed', { achilles: true });
  }
  checkPins({ tell: true }).catch(() => {});

  const whyNot = () => {
    { const no = noEngine(); if (no) return no; }
    if (demo) return null;
    if (readEngine() === 'api-key') return !vault.has('claude:api-key') ? 'No Claude API key is saved. Add it in Settings → App, or switch to Claude Code there.' : own.checked && !own.version ? OWN_BROKEN : null;
    if (!claude.installed) return 'Claude Code is not installed on this computer. Install it, or use an API key: Settings → App.';
    if (claude.problem === 'start') return 'Claude Code was found but did not start. Run "claude --version" in a terminal to see why, then press "check again" in Settings → App.';
    if (claude.problem === 'signin') return 'Claude Code did not say whether it is signed in. Run "claude auth status" in a terminal, then press "check again" in Settings → App.';
    if (claude.old) return `Claude Code ${claude.version} is too old; update it (claude update).`;
    if (!claude.signedIn) return 'Claude Code is not signed in. Run "claude auth login" in a terminal, then press "check again" in Settings → App.';
    return null;
  };
  const canRun = () => !whyNot();
  const authFor = () => { const no = noEngine(); if (no) throw new Error(no); return authOf(); }; // (no session is ever started on a guess)
  const authOf = () => (readEngine() === 'api-key' ? { apiKey: vault.get('claude:api-key'), claudePath: null } : { apiKey: null, claudePath: claude.path });

  const safe = (fn) => async (_e, ...args) => { try { return await fn(...args); } catch (err) { return { ok: false, error: String(err?.message ?? err).slice(0, 400) }; } };
  // set: there is one that can be used now. One that the keychain does not give is none, and the page says so
  const jiraSet = (p) => { const x = signInFor(p.jira.site, p.jira.email); if (x.token) return { jiraTokenSet: true, ...(x.from === 'pipeline' ? { jiraTokenFromPipeline: true } : {}) }; return { jiraTokenSet: false, ...(vault.locked(tokenName(p.jira.site, p.jira.email)) ? { jiraTokenLocked: true } : x.why ? { jiraTokenWhy: `${x.why}.` } : {}) }; };
  const pub = (p) => ({ ...p, repoUnsure: !!p.repo && !isFull(p.repo), repoGone: isFull(p.repo) && !require('node:fs').existsSync(p.repo), ...jiraSet(p), accounts: p.accounts.map((a) => ({ ...a, passwordSet: vault.has(`account:${p.id}:${a.env}`) })), properties: (p.properties ?? []).map((x) => ({ ...x, ...(x.secret && projects.inPlain(p.id).some((y) => y.name === x.name) ? { plain: true } : {}), valueSet: x.secret ? vault.has(`prop:${p.id}:${x.name}`) : !!x.value })), githubSet: vault.has('github:token'), githubLocked: vault.locked('github:token') });

  // The list of projects was damaged, its copy too: a first start again, unless it is said. The file that was put aside, until
  // a project is saved (a list from which every project was removed is there, and empty).
  const lostList = () => { const fs = require('node:fs'); try { if (fs.existsSync(path.join(data, 'projects.json'))) return null; const kept = fs.readdirSync(data).filter((n) => /^projects\.json(?:\.bak)?\.broken-/.test(n)); const of = (own) => kept.filter((n) => n.startsWith('projects.json.broken-') === own).sort().at(-1); const name = of(true) ?? of(false); return name ? { name, folder: data } : null; } catch { return null; } };
  ipcMain.handle('studio-state', safe(() => { const all = projects.all(); const active = projects.active(); return { ok: true, ...(all.projects.length ? {} : { lost: lostList() }), projects: all.projects.map((p) => ({ ...pub(p), pickupJql: triggerJql(p), builtJql: generatedJql(p) })), active: active?.id ?? null, legacySetup: !app.isPackaged && process.env.TEST_LAB_LEGACY_SETUP === '1', claudeKeySet: vault.has('claude:api-key'), githubSet: vault.has('github:token'), keychain: vault.ready(), dev, demo, canRun: canRun(), engine: engineInfo(), achilles: { ...achilles.status(), dir: undefined } }; }));
  ipcMain.handle('studio-achilles-auto', safe((on) => { achilles.setAuto(on); return { ok: true }; }));
  ipcMain.handle('studio-achilles-check', safe(async () => ({ ok: true, ...(await achilles.update()), dir: undefined })));
  ipcMain.handle('studio-claude-key', safe(async (key) => {
    const k = String(key ?? '').trim();
    if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(k)) return { ok: false, error: 'That does not look like a Claude API key (it starts with sk-ant-).' };
    const r = demo ? { ok: true } : await checkClaudeKey(k);
    if (r.ok) vault.set('claude:api-key', k);
    return r;
  }));
  ipcMain.handle('studio-engine', safe(async ({ mode, recheck } = {}) => {
    if (ENGINES.includes(mode)) { engineChoice.write({ mode }); send('studio-changed', { engine: true }); pipeline.trustGiven(); } // (what waited for the choice goes on)
    if (recheck || (mode === 'api-key' && !own.checked)) await recheckClaude();
    return { ok: true, ...engineInfo() };
  }));
  ipcMain.handle('studio-claude-key-remove', safe(() => { vault.delete('claude:api-key'); return { ok: true }; }));
  // A sign-in no project uses any more takes its token with it: the one a project had before, and one a setup brought that
  // was not saved. Only those are looked at here: with a damaged list of projects every token would look unused.
  const setupTokens = new Set();
  // No token goes while the list cannot be read or was lost: every one would look unused, also one a project needs.
  const listGap = () => projects.gap() ?? (lostList() ? 'lost' : null);
  const onceLost = () => { try { return require('node:fs').readdirSync(data).some((n) => /^projects\.json(?:\.bak)?\.broken-/.test(n)); } catch { return true; } }; // (a list made anew since does not know what the old one used)
  const dropTokens = (names) => { if (listGap()) return; const gone = unusedTokens(vault.names(), projects.all().projects).filter((n) => names.has(n)); for (const n of gone) vault.delete(n); };
  // What a setup brought is also noted in the vault (by a digest, never the value), until it is saved or given up: when Test Lab
  // is quit in the middle of one, the next start finds it, and no setup is open then. After a loss of the list the notes are dropped, and the tokens stay.
  const noteOf = (name) => `setup:${require('node:crypto').createHash('sha256').update(name).digest('hex').slice(0, 32)}`;
  const setupOver = () => { const gap = listGap(); if (gap === 'held') return; if (!gap) dropTokens(setupTokens); for (const n of setupTokens) vault.delete(noteOf(n)); setupTokens.clear(); };
  try { const names = vault.names(); for (const n of names) if (n.startsWith('jira:') && names.includes(noteOf(n))) setupTokens.add(n); if (setupTokens.size) setupOver(); } catch (err) { console.error('a sign-in of a setup that was not finished could not be removed:', err.code ?? err.message); }
  ipcMain.handle('studio-setup-left', safe(() => { setupOver(); return { ok: true }; }));
  ipcMain.handle('studio-jira-connect', safe(async ({ site: typedSite, email: typedEmail, token }) => {
    const site = siteOf(typedSite); const email = emailOf(typedEmail); const name = tokenName(site, email); // cleaned once, here: the window goes on with what this answers
    const typed = String(token ?? '').trim(); const kept = typed ? null : signInFor(typedSite, email); const fromPipeline = !!kept?.token && kept.from === 'pipeline';
    const t = typed || kept.token;
    if (!t) return { ok: false, error: vault.locked(name) ? `${LOCKED}.` : `${kept.why ? `${kept.why}. ` : ''}Enter the API token.` };
    const client = jiraWith({ site, email, token: t });
    let me; let list; try { me = await client.myself(); list = await client.projects(); } catch (err) { return { ok: false, error: String(err?.message ?? err).slice(0, 400), kind: err?.kind ?? null }; } // (kind: the setup leads to the sign-in only when that can help)
    if (String(token ?? '').trim()) { vault.set(noteOf(name), 'setup'); vault.set(name, t); setupTokens.add(name); }
    return { ok: true, site, email, me: { name: me.name }, projects: list, recent: await client.recentProjects(), fromPipeline };
  }));
  const connectFirst = (site, email) => { if (vault.locked(tokenName(site, email))) return `${LOCKED}.`; const { why } = pipelineFor(site, email); return `${why ? `${why}. ` : ''}Connect to Jira first.`; };
  ipcMain.handle('studio-jira-discover', safe(async ({ site, email, projectKey }) => {
    const token = tokenFor(site, email);
    if (!token) return { ok: false, error: connectFirst(site, email) };
    return { ok: true, ...(await discoverJira(jiraWith({ site, email, token }), String(projectKey))) };
  }));
  ipcMain.handle('studio-jql-test', safe(async ({ site, email, jql }) => {
    const token = tokenFor(site, email);
    if (!token) return { ok: false, error: connectFirst(site, email) };
    if (!String(jql ?? '').trim()) return { ok: false, error: 'The query is empty.' };
    const long = jqlProblem(jql); if (long) return { ok: false, error: long }; // asked as a whole, as it is saved, or not at all
    const found = await jiraWith({ site, email, token }).search(String(jql), 50);
    return { ok: true, count: found.length, capped: found.length >= 50, sample: found.slice(0, 5).map((i) => ({ key: i.key, summary: i.summary, status: i.status })) };
  }));
  // What a run needs on this computer besides the app: Node.js and npm for the project's tests, git for its history.
  ipcMain.handle('studio-prereqs', safe(async () => {
    await pathReady;
    const { execFile } = require('node:child_process');
    const ask = (cmd) => new Promise((res) => { try { execFile(cmd, ['--version'], { timeout: 8000, shell: process.platform === 'win32' }, (err, out) => res(err ? null : String(out).trim().split('\n')[0].slice(0, 40))); } catch { res(null); } });
    const [node, npm, git] = await Promise.all([ask('node'), ask('npm'), ask('git')]);
    return { ok: true, node, npm, git };
  }));
  ipcMain.handle('studio-repo-discover', safe(async (dir) => { const r = await discoverRepo(String(dir ?? '')); return r.ok ? { ...r, home: atHome(r.dir), homeDir: homeDir() } : r; }));
  // the password of an account that is gone goes with it: a later account of the same name must not inherit it
  // "undo" beside it brings the account back with its password: for that short while the password is kept here, in memory
  const removedPw = new Map(); const UNDO_KEEPS = 60_000; const heldKey = (pid, id) => `${pid}:${String(id).slice(0, 40)}`;
  const dropPasswords = (before, after, removed = null) => {
    const keep = new Set(after.accounts.map((a) => a.env));
    for (const a of before?.accounts ?? []) if (!keep.has(a.env)) {
      const k = `account:${after.id}:${a.env}`; const was = removed?.id && removed.env === a.env ? vault.get(k) : null;
      if (was) { const h = heldKey(after.id, removed.id); const timer = setTimeout(() => removedPw.delete(h), UNDO_KEEPS); timer.unref?.(); removedPw.set(h, { was, timer }); }
      vault.delete(k);
    }
  };
  ipcMain.handle('studio-save-project', safe(({ project, passwords = {}, secrets = {}, githubToken = '', permissions = null, more = false }) => {
    if (String(githubToken ?? '').trim().length > 300) return { ok: false, problems: ['The GitHub token has more than 300 characters, so it is not one: paste the token only'] };
    const before = project.id ? projects.get(String(project.id)) : null;
    // the setup knows nothing of the team's rules and tools: they stay as stored, whatever it sends
    const r = projects.save({ ...project, custom: before?.custom }, { permissions });
    if (!r.ok) return r;
    if (before && before.repo !== r.project.repo) pipeline.leftFolder(r.project.id, before.repo);
    const keep = new Set(r.project.properties.filter((x) => x.secret).map((x) => x.name));
    for (const x of before?.properties ?? []) if (x.secret && !keep.has(x.name)) vault.delete(`prop:${r.project.id}:${x.name}`);
    for (const x of r.project.properties) { const v = secrets[x.name]; if (x.secret && typeof v === 'string' && v) { vault.set(`prop:${r.project.id}:${x.name}`, v); projects.dropPlain(r.project.id, x.name); } }
    dropPasswords(before, r.project); { const had = before && tokenName(before.jira.site, before.jira.email); if (more) { if (had) dropTokens(new Set([had])); } else { if (had) setupTokens.add(had); setupOver(); } } // (more: another setup waits to be gone on with, and may use what it stored)
    for (const a of r.project.accounts) { const pw = passwords[a.env]; if (typeof pw === 'string' && pw) vault.set(`account:${r.project.id}:${a.env}`, pw); }
    if (typeof githubToken === 'string' && githubToken.trim()) vault.set('github:token', githubToken.trim());
    onProjectsChanged();
    // an edit can change what each stage picks up: check Jira now, so tickets the old queries queued are skipped
    if (before) { Promise.resolve().then(() => pipeline.poll(r.project.id)).catch(() => {}); pipeline.retryWaiting(r.project.id); }
    return { ok: true, project: pub(r.project), ...(r.warnings ? { warnings: r.warnings } : {}) };
  }));
  // Settings edits only the queries: the pickup query (empty = built from the workflow) and the saved filters.
  // Settings → Project → "Choose it again": the folder alone, where the one that is saved is not there or not known. The
  // same follows as after the setup: the runs so far keep the folder they ran in, and what waited for it goes on.
  ipcMain.handle('studio-save-folder', safe(async ({ pid, repo }) => {
    const found = await discoverRepo(String(repo ?? '')); if (!found.ok) return { ok: false, error: found.error }; if (atHome(found.dir)) return { ok: false, error: 'Runs cannot work in your home folder' };
    const p = projects.get(String(pid)); if (!p) return { ok: false, error: 'No such project' };
    const r = projects.save({ ...p, repo: found.dir }); if (!r.ok) return { ok: false, error: (r.problems ?? []).join(' ') || r.error };
    if (p.repo !== r.project.repo) pipeline.leftFolder(r.project.id, p.repo);
    onProjectsChanged(); Promise.resolve().then(() => pipeline.poll(r.project.id)).catch(() => {}); pipeline.retryWaiting(r.project.id);
    return { ok: true, project: pub(r.project) };
  }));
  ipcMain.handle('studio-save-test-env', safe(({ pid, name }) => {
    const p = projects.get(String(pid)); if (!p) return { ok: false, error: 'No such project' };
    const r = projects.save({ ...p, testEnv: String(name ?? '').trim() });
    if (!r.ok) return { ok: false, error: (r.problems ?? []).join(' ') || r.error };
    onProjectsChanged();
    return { ok: true, project: pub(r.project) };
  }));
  // Settings → Permissions: one switch, { pid, action: 'defects' | 'comment' | 'move' | 'pr', on }, or the ones the auto
  // pick-up dialog changed, { pid, permissions: { [action]: on } }, saved together. Nothing that waits is sent by it.
  ipcMain.handle('studio-save-permission', safe(({ pid, action, on, permissions = { [action]: on } }) => {
    const p = projects.get(String(pid)); if (!p) return { ok: false, error: 'No such project' };
    const change = Object.entries(permissions ?? {}); if (!change.length || change.some(([a, x]) => !SWITCHES.includes(a) || typeof x !== 'boolean')) return { ok: false, error: 'No such permission' };
    const r = projects.setPermissions(p.id, Object.fromEntries(change));
    if (!r.ok) return r; let to = r.project;
    if (action === 'pr' && on === true && !sendsPrs(to)) { const s = projects.save(sendPrs(to, true)); if (!s.ok) return { ok: false, error: (s.problems ?? []).join(' ') || s.error }; to = s.project; } // (the project sent none: a press on this very switch is the person's yes to it. Nothing else begins them, not an update and not another question that saves switches)
    onProjectsChanged();
    return { ok: true, project: pub(to) };
  }));
  // The GitHub token, one for all projects: into the vault, or out of it. It is never given back to the window.
  ipcMain.handle('studio-github-token', safe(({ token = '', remove = false } = {}) => {
    const t = String(token ?? '').trim(); const no = remove ? null : !t ? 'Paste the token first.' : t.length > 300 || /\s/.test(t) ? 'That is not a GitHub token: paste the token only.' : null; if (no) return { ok: false, error: no };
    if (remove) vault.delete('github:token'); else vault.set('github:token', t);
    onProjectsChanged(); return { ok: true };
  }));
  // Settings → Permissions, in a project that reports bugs in the comment: "file them as tickets" from now on
  ipcMain.handle('studio-file-as-tickets', safe(async (pid) => {
    const p = projects.get(String(pid)); if (!p) return { ok: false, error: 'No such project' };
    const c = asTickets(p, await jiraFor(p).statuses(p.jira.projectKey)); if (!c.ok) return c;
    const r = projects.save(c.project); if (!r.ok) return { ok: false, error: (r.problems ?? []).join(' ') || r.error };
    onProjectsChanged();
    return { ok: true, project: pub(r.project) };
  }));
  // Settings → Project: one part of the project, saved as it changes (what may change is in projects.js, patched). A
  // password typed for a test account goes into the vault under the account's own name and is never sent back.
  // Settings sends its whole list; what it never saw (known), such as an account the setup added since, stays, after the rest
  // (and what it had seen and is not there any more was taken away elsewhere: it does not come back with a save of the rest)
  const goneOf = (list, known, now, id) => (Array.isArray(list) && Array.isArray(known) ? list.filter((x) => !x?.restore && id(x) && known.includes(id(x)) && !now.some((y) => id(y) === id(x))).map(id) : []);
  const since = (list, known, now, id) => (Array.isArray(known) ? [...list, ...now.filter((x) => !known.includes(id(x)) && !list.some((y) => id(y) === id(x)))] : list);
  const lately = (p, x) => ({ ...(Array.isArray(x.environments) ? { environments: since(x.environments, x.known, p.environments, (e) => e?.name) } : {}), ...(Array.isArray(x.accounts) ? { accounts: since(x.accounts, x.known, p.accounts, (a) => a?.env) } : {}),
    ...(x.neverTouch?.name ? { never: [...p.practices.moves.never.filter((n) => n !== String(x.neverTouch.name)), ...(x.neverTouch.on ? [String(x.neverTouch.name)] : [])] } : {}) });
  ipcMain.handle('studio-save-part', safe(({ pid, part = {} }) => {
    const p = projects.get(String(pid)); if (!p) return { ok: false, error: 'No such project' };
    const gone = [...goneOf(part.environments, part.known, p.environments, (e) => e?.name), ...goneOf(part.accounts, part.known, p.accounts, (a) => a?.env)];
    if (gone.length) part = { ...part, ...(Array.isArray(part.environments) ? { environments: part.environments.filter((e) => !gone.includes(e?.name)) } : {}), ...(Array.isArray(part.accounts) ? { accounts: part.accounts.filter((a) => a?.restore || !gone.includes(a?.env)) } : {}) };
    // two of the same name cannot be told apart in a run
    for (const [list, key, what] of [[part.environments, 'name', 'environments'], [part.accounts, 'label', 'test accounts']]) { const seen = new Set(); for (const x of Array.isArray(list) ? list : []) { const n = String(x?.[key] ?? '').trim(); if (n && seen.has(n.toLowerCase())) return { ok: false, error: `Two ${what} are called "${n.slice(0, 60)}". Give one of them another name.` }; seen.add(n.toLowerCase()); } }
    // an account taken back keeps its own password under a name of its own: a newer account may hold the name it had
    if (Array.isArray(part.accounts)) { const env = (a) => String(a?.env ?? '').toUpperCase(); part = { ...part, accounts: part.accounts.map((a) => (a?.restore && part.accounts.some((o) => o !== a && !o?.restore && env(o) && env(o) === env(a)) ? { ...a, env: '' } : a)) }; }
    part = { ...part, ...lately(p, part) }; const next = patched(p, part);
    const r = projects.save(next);
    if (!r.ok) return { ok: false, error: (r.problems ?? []).join(' ') || r.error };
    if (Array.isArray(part.accounts)) {
      dropPasswords(p, r.project, part.removed);
      part.accounts.forEach((a, i) => { const env = next.accounts[i].env; const k = `account:${r.project.id}:${env}`; const h = a?.restore ? heldKey(r.project.id, a.restore) : null; if (h && removedPw.has(h)) { vault.set(k, removedPw.get(h).was); clearTimeout(removedPw.get(h).timer); removedPw.delete(h); } if (typeof a?.password === 'string' && a.password && r.project.accounts.some((x) => x.env === env)) vault.set(`account:${r.project.id}:${env}`, a.password); });
    }
    onProjectsChanged();
    if (part.never) Promise.resolve().then(() => pipeline.poll(r.project.id)).catch(() => {}); // what is picked up changed
    if (part.environments || part.stageEnvironment) pipeline.retryWaiting(r.project.id); // a ticket may have waited for its environment
    return { ok: true, project: pub(r.project), ...(gone.length ? { gone } : {}) };
  }));
  // Settings → Project: a secret property whose value stands in the project file in plain text, typed by the person: { name, value }.
  // First into the vault, then out of the file
  ipcMain.handle('studio-save-secret', safe(({ pid, name, value }) => {
    const p = projects.get(String(pid)); if (!p) return { ok: false, error: 'No such project' };
    if (!p.properties.some((x) => x.secret && x.name === name)) return { ok: false, error: 'No such secret property' }; if (typeof value !== 'string' || !value.trim()) return { ok: false, error: 'Type its value' };
    vault.set(`prop:${p.id}:${name}`, value); projects.dropPlain(p.id, name); onProjectsChanged();
    return { ok: true, project: pub(projects.get(p.id)) };
  }));
  ipcMain.handle('studio-save-queries', safe(({ pid, jql, filters, known }) => {
    const p = projects.get(String(pid)); if (!p) return { ok: false, error: 'No such project' };
    const gone = goneOf(filters, known, p.filters ?? [], (f) => f?.name); if (gone.length) filters = filters.filter((f) => !gone.includes(f?.name));
    const r = projects.save({ ...p, workflow: { ...p.workflow, jql: jql === undefined ? p.workflow.jql : String(jql ?? '') }, filters: Array.isArray(filters) ? since(filters, known, p.filters ?? [], (f) => f?.name) : p.filters });
    if (!r.ok) return { ok: false, error: (r.problems ?? []).join(' ') || r.error };
    onProjectsChanged();
    Promise.resolve().then(() => pipeline.poll(r.project.id)).catch(() => {});
    return { ok: true, project: { ...pub(r.project), pickupJql: triggerJql(r.project) }, ...(gone.length ? { gone } : {}) };
  }));
  // what Settings says about the rules file: whether it is there, when it was fetched, and whether all of it is used
  const rulesInfo = (p, source) => {
    if (!source) return null;
    if (isUrl(source)) { const c = cachedRules(team.cacheFile(p.id), source); return { fetchedAt: c?.at ?? null, chars: c?.text.length ?? null, max: RULES_MAX }; }
    const f = rulesFile(source, p, workspace()); if (f.error) return { error: f.error };
    try { return { chars: require('node:fs').readFileSync(f.file, 'utf8').trim().length, max: RULES_MAX }; } catch { return { error: 'It could not be read' }; }
  };
  const P = (fn) => safe((pid, ...rest) => { if (!projects.get(String(pid))) return { ok: false, error: 'No such project' }; return fn(String(pid), ...rest); });
  setupCustom({ ipcMain, P, projects, pub, approvals, audit: team.audit, reveal, before: (p) => team.beforeBudgets(p), onSaved: (pid, part) => { onProjectsChanged(); if (part === 'report') reportCheck(); if (part === 'achilles') checkPins({ again: true }).catch(() => {}); pipeline.retryWaiting(pid); },
    checks: {
      report: (_p, c) => { if (!c.report.dir) return null; try { return require('node:fs').statSync(c.report.dir).isDirectory() ? null : `${c.report.dir} is not a folder`; } catch { return `The folder ${c.report.dir} does not exist`; } },
      plugins: (_p, c) => c.plugins.dirs.map((d) => pluginOf(d).error).find(Boolean) ?? null,
      rules: (p, c) => (c.rules.source && !isUrl(c.rules.source) ? rulesFile(c.rules.source, p, workspace()).error ?? null : null),
    },
    more: (p, c) => ({ late: pipeline.keepRules(p.id), plugins: c.plugins.dirs.map((d) => pluginOf(d)), rules: rulesInfo(p, c.rules.source), report: reports.status(p.id) }) });
  ipcMain.handle('studio-user-fields', P(async (pid) => ({ ok: true, fields: await jiraFor(projects.get(pid)).userFields() })));
  // Settings → Project → "remove this project": Test Lab's own things for it go (its settings, its secrets, its list,
  // drafts and run records, its team's rules with every yes given for them), nothing else. Refused while one of its
  // sessions works, a draft is being posted or the team's check is being asked.
  // what is in the way of removing it: read only, asked before the person is
  ipcMain.handle('studio-project-in-use', P((id) => ({ ok: true, inUse: pipeline.inUse(id), left: pipeline.leftOn(id) })));
  ipcMain.handle('studio-project-remove', P(async (id) => {
    if (!pipeline.inUse(id).length) await pipeline.endAll(id);
    const p = projects.get(id); if (!p) return { ok: false, error: 'No such project' }; const why = pipeline.inUse(id); if (why.length) return { ok: false, inUse: why, error: why.join(' ') };
    const kept = pipeline.handOver(id); if (!kept.ok) return kept; // (its sessions that may still work are looked after without it)
    projects.remove(id); approvals.forgetProject(id); const gone = pipeline.forget(id); reportCheck();
    for (const [h, x] of removedPw) if (h.startsWith(`${id}:`)) { clearTimeout(x.timer); removedPw.delete(h); } // (a password kept for "undo")
    for (const name of vault.names()) if (name.startsWith(`account:${id}:`) || name.startsWith(`prop:${id}:`) || ['permissions', 'rules', 'commands'].some((k) => name === `${k}:${id}`)) vault.delete(name);
    const token = tokenName(p.jira.site, p.jira.email); const shared = projects.all().projects.some((x) => tokenName(x.jira.site, x.jira.email) === token);
    // with it every token no project uses, such as one it had before; not the one a setup that is open has just brought
    dropTokens(new Set(onceLost() ? [token] : vault.names().filter((n) => n === token || !setupTokens.has(n))));
    onProjectsChanged(); send('studio-changed', { pid: id }); return { ok: true, tokenKept: shared, ...(gone.ok ? {} : { left: gone.error }) };
  }));
  ipcMain.handle('studio-set-active', safe((id) => { projects.setActive(String(id)); onProjectsChanged(); return { ok: true }; }));
  // the folders runs need the person's OK for, with where Claude Code keeps it (a checkout's root) and whether it can be kept at all
  const homeDir = () => { try { return require('node:fs').realpathSync(require('node:os').homedir()); } catch { return require('node:os').homedir(); } };
  const atHome = (dir) => coord.sameFolder(coord.trustRecord(dir), homeDir()); // Claude Code keeps no OK for the home folder, nor for one whose git repository is the home folder
  const folderInfo = (pid, dirs) => dirs.map((dir) => ({ dir, record: coord.trustRecord(dir), shown: coord.askedAt(dir), home: atHome(dir), own: coord.sameFolder(dir, projects.get(pid)?.repo) }));
  // a token that is not there is known without asking Jira, also when nothing asks (auto pick-up off)
  const noToken = (pid) => { const p = projects.get(pid); if (!p || tokenFor(p.jira.site, p.jira.email)) return {}; const no = noTokenOf(p.jira.site, p.jira.email); return { lastError: no.error, lastErrorKind: no.kind }; };
  const statusOf = (pid, how) => ({ ...pipeline.status(pid, how), ...noToken(pid) }); // for the window and for the coordinator's file: both are told the same
  ipcMain.handle('studio-status', P((pid) => { const st = statusOf(pid); return { ok: true, ...st, trust: st.trust ? { ...st.trust, folders: folderInfo(pid, st.trust.dirs) } : null }; }));
  ipcMain.handle('studio-needs-ok', P((pid, key, opts) => ({ ok: true, folders: folderInfo(pid, pipeline.needsOk(pid, String(key), { resume: opts?.resume === true, withoutUntrusted: opts?.withoutUntrusted === true })), places: pipeline.needsPlaces(pid, String(key)) })));
  // "These are ours": the person saw these addresses (hash)
  ipcMain.handle('studio-settle-places', P((pid, hash) => { const r = projects.settlePlaces(pid, String(hash)); if (r.ok) { onProjectsChanged(); pipeline.retryWaiting(pid); } return { ...r, project: pub(projects.get(pid)) }; }));
  // The person's Allow, and nothing else: their OK for the folders this project's runs wait for is recorded in Claude
  // Code's own settings, after a copy of those. shown: the folders the question named; one that no run of this project
  // waits for is never recorded, whatever the window says, nor one that was not shown.
  ipcMain.handle('studio-allow-runs', P((pid, key, shown) => {
    const dirs = [...new Set([...(pipeline.trustOf(pid)?.dirs ?? []), ...(key ? pipeline.needsOk(pid, String(key)) : [])])].filter((d) => Array.isArray(shown) && shown.includes(d));
    if (!dirs.length) return { ok: true, folders: 0 };
    for (const dir of dirs) { const r = coord.allowTrust({ configFile: claudeConfig(), folder: dir, backupDir: path.join(data, 'claude-config-backups') }); if (!r.ok) return { ok: false, error: r.error }; }
    trustMemo.clear(); pipeline.trustGiven({ soon: !!key }); onTrusted(); return { ok: true, folders: dirs.length };
  }));
  ipcMain.handle('studio-poll', P((pid) => pipeline.poll(pid)));
  ipcMain.handle('studio-same-jira', P((pid, from, to) => pipeline.sameJira(pid, String(from), String(to))));
  ipcMain.handle('studio-confirm-damage', P((pid) => pipeline.confirmDamage(pid)));
  ipcMain.handle('studio-on', P((pid, on, told = null) => {
    // told: the attached session the person was shown the message for (null: none). Whoever stands for the switch now may
    // be another one than the window showed; then nothing is switched and nothing sent (main asks the same before it sends)
    if (told && pipeline.auto(pid)?.job !== told) return { ok: false, error: 'Another session or Test Lab itself picks up the tickets here now, so nothing was switched and nothing was sent. Press the switch again.' };
    // one switch: where the coordinator works this project's tickets, auto pick-up is that session's ticket watcher
    if (setAutoRunner && pipeline.auto(pid)) { pipeline.setOn(pid, false); return setAutoRunner(!!on, told); }
    if (on && !canRun()) return { ok: false, error: whyNot() };
    return pipeline.setOn(pid, !!on); }));
  ipcMain.handle('studio-run', P((pid, key, opts) => { if (!canRun()) return { ok: false, error: whyNot() }; if (!/^[A-Z][A-Z0-9]+-\d+$/.test(String(key))) return { ok: false, error: 'That is not a ticket key' }; return pipeline.run(pid, String(key), { again: opts?.again === true, withoutUntrusted: opts?.withoutUntrusted === true }); }));
  ipcMain.handle('studio-restore-draft', P((pid, key, i) => pipeline.restoreDraft(pid, String(key), refOf(i ?? 0))));
  ipcMain.handle('studio-stop', P((pid, key) => pipeline.stop(pid, key == null ? null : String(key))));
  ipcMain.handle('studio-pause', P((pid) => pipeline.pause(pid)));
  ipcMain.handle('studio-events', P((pid, runId) => ({ ok: true, events: pipeline.wholeEvents(pid, runId) })));
  // what names a bug, a file or an earlier draft (its uid, its path, when it was set aside); a number is its place
  const refOf = (v) => (typeof v === 'string' ? v : Number(v));
  ipcMain.handle('studio-draft-edit', P((pid, key, text) => pipeline.editDraft(pid, String(key), text)));
  ipcMain.handle('studio-draft-edit-pr', P((pid, key, text) => pipeline.editPr(pid, String(key), text)));
  ipcMain.handle('studio-draft-look-pr', P((pid, key) => pipeline.lookPr(pid, String(key))));
  ipcMain.handle('studio-draft-hide', P((pid, key) => pipeline.hideTyped(pid, String(key))));
  ipcMain.handle('studio-draft-drop-pr', P((pid, key) => pipeline.dropPr(pid, String(key))));
  ipcMain.handle('studio-draft-restore-pr', P((pid, key) => pipeline.restorePr(pid, String(key))));
  ipcMain.handle('studio-draft-drop-defect', P((pid, key, i) => pipeline.dropDefect(pid, String(key), refOf(i))));
  ipcMain.handle('studio-draft-answer-maybe', P((pid, key, id, there) => (typeof there === 'boolean' ? pipeline.answerMaybe(pid, String(key), String(id), there) : { ok: false, error: 'Say whether it is there.' })));
  ipcMain.handle('studio-draft-restore-defect', P((pid, key, j) => pipeline.restoreDefect(pid, String(key), refOf(j))));
  ipcMain.handle('studio-draft-drop-defect-attachment', P((pid, key, i, j) => pipeline.dropDefectAttachment(pid, String(key), refOf(i), refOf(j))));
  ipcMain.handle('studio-draft-edit-defect', P((pid, key, i, change) => pipeline.editDefect(pid, String(key), refOf(i), { summary: change?.summary, body: change?.body })));
  ipcMain.handle('studio-draft-attach-to-defect', P((pid, key, i, file) => pipeline.attachToDefect(pid, String(key), refOf(i), String(file ?? ''))));
  ipcMain.handle('studio-draft-attach-file', P((pid, key, file) => pipeline.attachFile(pid, String(key), String(file ?? ''))));
  ipcMain.handle('studio-draft-drop-attachment', P((pid, key, i) => pipeline.dropAttachment(pid, String(key), refOf(i))));
  ipcMain.handle('studio-approve', P((pid, key, fingerprint, again) => pipeline.post(pid, String(key), String(fingerprint), { again: Array.isArray(again) ? again.map(String) : [] })));
  ipcMain.handle('studio-retry-post', P((pid, key, of) => pipeline.retryPost(pid, String(key), typeof of === 'string' ? of : null)));
  ipcMain.handle('studio-leave-kept', P((pid, key, of) => pipeline.leaveKept(pid, String(key), String(of))));
  ipcMain.handle('studio-recheck', P((pid, key) => pipeline.recheck(pid, String(key))));
  // a comment or a move the coordinator asked for: sha is what the person was shown, to the status the button named
  ipcMain.handle('studio-request-decide', P((pid, key, id, d) => pipeline.decideRequest(pid, String(key), String(id), { approve: d?.approve === true, sha: d?.sha ?? null, to: d?.to ?? null })));
  ipcMain.handle('studio-reject', P((pid, key) => pipeline.reject(pid, String(key))));
  ipcMain.handle('studio-reopen', P((pid, key, what) => pipeline.reopen(pid, String(key), what === 'bugs' ? 'bugs' : 'draft')));
  ipcMain.handle('studio-draft-stage', P((pid, key, id) => pipeline.setDraftStage(pid, String(key), String(id))));
  ipcMain.handle('studio-draft-move', P((pid, key, on) => pipeline.setMove(pid, String(key), !!on)));
  // the ticket's own description, read from Jira when the ticket is opened (read-only, kept nowhere)
  ipcMain.handle('studio-ticket-text', P(async (pid, key) => { if (!/^[A-Z][A-Z0-9]+-\d+$/.test(String(key))) return { ok: false, error: 'That is not a ticket key' }; const i = await pipeline.jiraOf(projects.get(pid), String(key)).issue(String(key)); pipeline.issueRead(pid, String(key), i); return { ok: true, text: i.description ?? '' }; }));
  // the list's search box, the open sprint and saved filters: read-only searches, each result marked known or not
  const search = createSearch({ projects, pipeline, jiraFor });
  ipcMain.handle('studio-filter', P((pid, index) => search.filter(pid, Number(index))));
  ipcMain.handle('studio-find', P((pid, kind, text) => search.find(pid, kind === 'sprint' ? 'sprint' : 'search', String(text ?? ''))));
  ipcMain.handle('studio-dequeue', P((pid, key) => pipeline.dequeue(pid, String(key))));
  ipcMain.handle('studio-enqueue', P((pid, key) => (/^[A-Z][A-Z0-9]+-\d+$/.test(String(key)) ? pipeline.enqueue(pid, String(key)) : { ok: false, error: 'That is not a ticket key' })));
  // ▶ while another ticket runs: this one is next, by the person's word
  ipcMain.handle('studio-run-after', P((pid, key) => pipeline.runAfter(pid, String(key))));
  ipcMain.handle('studio-resume', P((pid, key) => { if (!canRun()) return { ok: false, error: whyNot() }; return pipeline.resume(pid, String(key)); }));
  ipcMain.handle('studio-requeue', P((pid, key) => pipeline.requeue(pid, String(key))));
  // The Sessions view. The window names a session by Test Lab's own key for it ("run:<project>:<run>"), never by a
  // Claude Code job id: which session that is, and whether Test Lab started it, is decided here from the run records.
  const runKey = (k) => { const m = /^run:([a-z0-9-]{1,64}):([A-Z][A-Z0-9]+-\d+-[a-z0-9]+)$/.exec(String(k ?? '')); return m && (projects.get(m[1]) || pipeline.hasLeft(m[1])) ? { pid: m[1], runId: m[2] } : null; };
  const allSessions = () => [...projects.all().projects.flatMap((p) => pipeline.sessions(p.id)), ...pipeline.leftSessions()];
  ipcMain.handle('sessions-list', safe(() => ({ ok: true, sessions: allSessions() })));
  ipcMain.handle('session-stop', safe((k) => { const r = runKey(k); return r ? pipeline.stopSession(r.pid, r.runId) : { ok: false, error: 'No such session' }; }));
  ipcMain.handle('session-closed-by-hand', safe((k, sure) => { const r = runKey(k); return r ? pipeline.closedByHand(r.pid, r.runId, { sure: sure === true }) : { ok: false, error: 'No such session' }; }));
  ipcMain.handle('session-go-on', safe((k) => { const r = runKey(k); return r ? pipeline.goOn(r.pid, r.runId) : { ok: false, error: 'No such session' }; }));
  ipcMain.handle('session-continue', safe((k) => { const r = runKey(k); if (!r) return { ok: false, error: 'No such session' }; if (!canRun()) return { ok: false, error: whyNot() }; return pipeline.continueSession(r.pid, r.runId); }));

  // for the session terminals (src/main.js): the live job behind a key, the program to attach with, the project's mask
  const sessionFor = (k) => { const r = runKey(k); const a = r ? pipeline.attachable(r.pid, r.runId) : null; return a ? { ...a, pid: r.pid, runId: r.runId, bin: sessionBin(), masking: pipeline.terminalMask(r.pid) } : null; };
  // the runs in flight when the app quits (one per project at most): their sessions go on, the quit question says so
  const inFlight = () => projects.all().projects.map((p) => pipeline.glance(p.id).active).filter(Boolean).map((a) => ({ key: a.key, waiting: !!a.waiting }));
  const sending = () => projects.all().projects.flatMap((p) => pipeline.sending(p.id)); // what is being posted then: the rest of it is not sent
  return { projects, pipeline, shut: coordPrivate, statusOf, jiraFor, sessionFor, allSessions, inFlight, sending, whyNot: () => (canRun() ? null : whyNot()), close: () => pipeline.close() };
}

// Test Lab's own files, which no session may edit (run-hook.js, own): the projects with their permissions, the vault, the
// tickets' records; what a person said yes to, the team's rules as last read, and the records of what the runs did
const ownFiles = (data) => [path.join(data, 'projects.json'), path.join(data, 'vault.json'), path.join(data, 'command-approvals.json'), path.join(data, 'reports.json'), path.join(data, 'requests-handled.json'), path.join(data, 'left-sessions.json'), { tree: path.join(data, 'rules-cache') }, ...['state.json', 'runs', 'sessions', 'audit.jsonl', 'journal.jsonl'].map((name) => ({ under: path.join(data, 'projects'), name }))];

module.exports = { setupProduct, tokenName, ownFiles };
