const legacy = require('./legacy');
// Settings and onboarding: reads and edits the files the QA workflow already reads.
//   pipeline env   ~/.config/<pipeline>/env          role, workspace, Jira email, where the token is
//   Jira token     the file JIRA_API_TOKEN_FILE names  (default ~/.config/<pipeline>/jira-token)
//   .env.trunk     in a test-automation checkout       the pipeline's test accounts and service tokens (groups in ~/.config/test-lab/legacy-groups.js)
//   .env           in a test-automation checkout       local sandbox
// Secret values never leave this module towards the window: the window is told "set" or "not set".
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path'); const { isFull, notFull } = require('./full-path');


// Groups that only the local pipeline knows (its accounts and service tokens) live in legacy-groups.js, which built
// applications leave out.
const LOCAL = (() => { try { return require(path.join(legacy.LOCAL_DIR, 'legacy-groups.js')); } catch { return { groups: [], checks: () => [] }; } })();

const GROUPS = [
  {
    id: 'machine', title: 'This machine', file: 'qa',
    intro: 'Which part of the pipeline this computer runs, and the checkout it tests from.',
    fields: [
      { key: legacy.envKey('ROLE'), label: 'Role', options: ['tester', 'developer'], hint: 'tester: the test environment, Jira and sign-off. developer: your own draft pull requests.' },
      { key: legacy.envKey('WORKSPACE'), workspace: true, label: 'Test-automation checkout', folder: true, hint: 'The folder of your test-automation clone. The QA loop keeps its state there.' },
    ],
  },
  {
    id: 'atlassian', title: 'Atlassian', file: 'qa',
    intro: 'Your own Atlassian account. The pipeline reads tickets with it, and Test Lab uses it to show ticket titles.',
    ask: 'Create the token yourself: id.atlassian.com → Security → API tokens → Create API token.',
    link: 'https://id.atlassian.com/manage-profile/security/api-tokens',
    fields: [
      { key: 'JIRA_EMAIL', label: 'Atlassian email' },
      { key: 'JIRA_API_TOKEN', label: 'API token', secret: true, hint: 'Kept in its own file that only you can read.' },
    ],
  },
  ...LOCAL.groups,
];

const home = (p) => (typeof p === 'string' ? p.replace(/^~(?=\/|\\|$)/, os.homedir()) : p);
const readText = (p) => { try { return require('./text-file').readTextFile(p); } catch { return null; } };
// The text of a file that is about to be changed. null only when there is none: one that is there and cannot be read, or
// that this would not write back as it was (another encoding), is refused, so nothing takes its place.
function textToChange(file) {
  let raw; const no = (why) => Object.assign(new Error(`${file} ${why}, so nothing was saved and the file was left as it is.`), { why });
  try { raw = require('./product/safe-file').patient(() => fs.readFileSync(file)); } catch (err) {
    if (err.code === 'EISDIR' || isDir(file)) throw no('is a folder, not a file'); // (Windows calls it EPERM)
    if (err.code !== 'ENOENT') throw no(`could not be read (${err.code ?? err.message})`);
    let link = false; try { link = fs.lstatSync(file).isSymbolicLink(); } catch { /* nothing there */ }
    if (link) throw no('is a link to a file that is not there now');
    return null;
  }
  const text = raw.toString('utf8'); if (text.includes('\0') || !Buffer.from(text, 'utf8').equals(raw)) throw no('is not written as UTF-8 text');
  return text;
}
// why nothing can be saved in a file, or null: the same reasons as for saving, told before anything is typed
const unreadable = (p) => { if (!p) return null; try { textToChange(p); return null; } catch (err) { return err.why ?? `could not be read (${err.code ?? err.message})`; } };
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

// Same reading as the pipeline's own parseEnv.
function parseEnv(text) {
  const out = {};
  for (const line of (text ?? '').split('\n')) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

// Written so that every reader gets the value back unchanged: the pipeline's parseEnv and dotenv strip one
// pair of matching quotes and unescape nothing, and a shell that sources the file must not run any of it.
// A value no quoting can carry safely is refused rather than written in a form one reader would misread.
function quote(v) {
  if (!/[\s#"'`$\\=;&|<>()*?~!]/.test(v)) return v;
  if (!v.includes("'")) return `'${v}'`;
  if (!/["\\$`]/.test(v)) return `"${v}"`;
  throw new Error("This value has an apostrophe together with a quote, $, backslash or backtick, which an env file cannot hold safely");
}

// Changes only the named keys; every other line, comment and blank stays as it was, and so do the file's line ends: a changed
// line keeps its own, an added one gets the file's.
function editEnv(text, changes) {
  const cr = /\r\n/.test(text ?? '') ? '\r' : ''; const lines = (text ?? '').split('\n');
  const left = new Map(Object.entries(changes));
  const keyOf = (line) => line.match(/^(\s*(?:export\s+)?)([A-Z0-9_]+)(\s*=\s*)/);
  // Readers take the last line that sets a key, so that is the one to rewrite.
  const last = new Map();
  lines.forEach((line, i) => { const m = keyOf(line); if (m && left.has(m[2])) last.set(m[2], i); });
  const out = lines.map((line, i) => {
    const m = keyOf(line);
    if (!m || last.get(m[2]) !== i) return line;
    const v = left.get(m[2]);
    left.delete(m[2]);
    return `${m[1]}${m[2]}${m[3]}${quote(v)}${line.endsWith('\r') ? '\r' : ''}`;
  });
  if (left.size) {
    while (out.length && /^\r?$/.test(out.at(-1))) out.pop();
    if (cr && out.length && !out.at(-1).endsWith('\r')) out.push(`${out.pop()}\r`); // (its last line had no end yet)
    for (const [k, v] of left) out.push(`${k}=${quote(v)}${cr}`);
    out.push('');
  }
  return out.join('\n');
}

// Several files, all or none: every text is written next to its file first, then they take their places one after the other.
// When one cannot, those before it get back what they held; what could not be put back is named, so nobody has to guess.
function writeAll(todo) {
  const { patient } = require('./product/safe-file'); const why = (err) => (err.code ? `${err.code}` : String(err.message ?? err)); const ready = [];
  const put = (target, text, mode) => { const tmp = `${target}.test-lab.tmp`; try { fs.rmSync(tmp, { force: true }); fs.writeFileSync(tmp, text, { mode }); } catch (err) { fs.rmSync(tmp, { force: true }); throw err; } return tmp; }; // (it holds the secret as text: never left behind)
  const drop = () => { for (const x of ready) try { fs.rmSync(x.tmp, { force: true }); } catch { /* its folder does not let it go; nothing more can be done */ } };
  let at = null;
  try {
    for (const [file, text] of todo) {
      at = file; if (isDir(file)) throw Object.assign(new Error(`${file} is a folder, and Test Lab saves a file there. Nothing was saved: move the folder away, then save again.`), { said: true });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const there = fs.existsSync(file); const target = there ? fs.realpathSync(file) : file; // a linked .env keeps pointing where it did
      ready.push({ file, target, was: there ? patient(() => fs.readFileSync(target)) : null, mode: there ? fs.statSync(target).mode & 0o777 : 0o600, tmp: put(target, text, 0o600) });
    }
    for (const x of ready) { at = x.file; patient(() => fs.renameSync(x.tmp, x.target)); x.done = true; } // (Windows refuses while somebody reads it)
  } catch (err) {
    drop(); const changed = [];
    for (const x of ready.filter((y) => y.done).reverse()) try {
      if (x.was == null) fs.rmSync(x.target); else { const tmp = put(x.target, x.was, x.mode); try { patient(() => fs.renameSync(tmp, x.target)); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; } }
    } catch { changed.unshift(x.file); }
    if (err.said) throw err;
    throw new Error(`${at} could not be written (${why(err)}). ${changed.length ? `${changed.join(' and ')} ${changed.length > 1 ? 'were' : 'was'} already changed and could not be put back: what you typed is in there. Nothing else was saved.` : 'Nothing was saved: every file is as it was.'}`);
  }
  for (const x of ready) try { fs.chmodSync(x.target, 0o600); } catch { /* not every file system has modes */ }
  return ready.map((x) => x.target);
}

function paths(env = process.env) {
  const qa = home(env[legacy.envKey('ENV')] ?? path.join(os.homedir(), '.config', legacy.NAME, 'env'));
  const values = parseEnv(readText(qa));
  const inline = values.JIRA_API_TOKEN !== undefined;
  const tokenFile = home(values.JIRA_API_TOKEN_FILE) ?? path.join(path.dirname(qa), 'jira-token');
  return { qa, values, inline, tokenFile };
}

function jiraCredentials(env = process.env) {
  const p = paths(env);
  const token = p.inline ? p.values.JIRA_API_TOKEN : (readText(p.tokenFile) ?? '').trim();
  return { email: p.values.JIRA_EMAIL ?? null, token: token || null };
}

// Which Jira site the pipeline's sign-in is for, as its plugin says (config/pipeline.json, in every copy and version of it on this
// computer). { site } only when all that name one name the same; else { site: null, why }. A file that cannot be read may name
// another. (siteOf: a link, capitals, the port and the dot that change nothing; http is another address than https)
function pipelineSite() {
  const { siteOf } = require('./product/projects'); const { claudeDir } = require('./claude-home'); const { readJsonFile } = require('./text-file');
  const cache = path.join(claudeDir(), 'plugins', 'cache'); const named = new Set(); let unread = false; const none = (err) => { if (!['ENOENT', 'ENOTDIR'].includes(err.code)) unread = true; };
  const under = (d) => { try { return fs.readdirSync(d); } catch (err) { none(err); return []; } };
  for (const market of under(cache)) for (const version of under(path.join(cache, market, legacy.NAME))) {
    let said; try { said = readJsonFile(path.join(cache, market, legacy.NAME, version, 'config', 'pipeline.json'))?.jira?.site ?? null; } catch (err) { none(err); continue; } if (said === null || said === '') continue;
    const site = typeof said === 'string' && !/^\s*http:/i.test(said) ? siteOf(said) : ''; if (site) named.add(site); else unread = true;
  }
  if (named.size === 1 && !unread) return { site: [...named][0], why: null };
  return { site: null, why: named.size > 1 ? `names more than one Jira site (${[...named].slice(0, 3).join(', ')})` : unread ? 'has a settings file that cannot be read, so its Jira site is not known' : 'does not say which Jira site it is for' };
}

// Files the window must never be served, wherever they sit.
function isSecretFile(file, env = process.env) {
  const base = path.basename(file);
  if (require('./product/secrets').isEnvFile(base) || /\.(pem|key|p12)$/i.test(base) || /^jira-token$/i.test(base)) return true; // (capitals or not: on most computers it is the same file)
  const p = paths(env);
  return [p.qa, p.tokenFile].some((s) => s && path.resolve(s).toLowerCase() === path.resolve(file).toLowerCase());
}

// Checkouts that could hold the test env files: the workspace first.
function checkouts(workspace, roots = []) {
  const out = [];
  for (const dir of [workspace, ...roots]) {
    if (!dir || out.includes(dir) || !isDir(dir)) continue;
    const own = (f) => { try { return fs.lstatSync(path.join(dir, f)).isFile(); } catch { return false; } };
    if (dir === workspace || own('.env.trunk') || own('.env')) out.push(dir);
  }
  return out;
}

function describe({ workspace, roots = [], target, env = process.env } = {}) {
  const p = paths(env);
  const dir = target && checkouts(workspace, roots).includes(target) ? target : workspace;
  const files = {
    qa: { path: p.qa, values: p.values },
    trunk: { path: dir ? real(path.join(dir, '.env.trunk')) : null, values: dir ? parseEnv(readText(path.join(dir, '.env.trunk'))) : {} },
    sandbox: { path: dir ? real(path.join(dir, '.env')) : null, values: dir ? parseEnv(readText(path.join(dir, '.env'))) : {} },
  };
  const creds = jiraCredentials(env);
  const groups = GROUPS.map((g) => ({
    id: g.id, title: g.title, intro: g.intro, ask: g.ask ?? null, link: g.link ?? null, advanced: !!g.advanced,
    file: files[g.file].path, fileExists: !!files[g.file].path && isFile(files[g.file].path), unreadable: unreadable(files[g.file].path),
    fields: g.fields.map((f) => {
      const raw = f.key === 'JIRA_API_TOKEN' ? creds.token : files[g.file].values[f.key];
      const set = raw !== undefined && raw !== null && raw !== '';
      return {
        id: `${g.file}:${f.key}`, key: f.key, label: f.label, hint: f.hint ?? null, secret: !!f.secret, optional: !!f.optional,
        options: f.options ?? null, folder: !!f.folder, workspace: !!f.workspace, set, value: f.secret ? null : (set ? String(raw) : ''),
      };
    }),
  }));
  const ws = p.values[legacy.envKey('WORKSPACE')] ? home(p.values[legacy.envKey('WORKSPACE')]) : null;
  const checks = [
    ...LOCAL.checks(files),
    { id: 'env', ok: isFile(p.qa), label: 'Pipeline settings file', detail: p.qa },
    { id: 'workspace', ok: !!ws && isFile(path.join(ws, 'package.json')), label: 'Test-automation checkout', detail: ws ?? 'not chosen yet' },
    { id: 'deps', ok: !!ws && isDir(path.join(ws, 'node_modules')), label: 'Dependencies installed in the checkout (npm ci)', detail: ws ? path.join(ws, 'node_modules') : '' },
    { id: 'jira', ok: !!creds.email && !!creds.token, label: 'Atlassian email and token', detail: p.inline ? p.qa : p.tokenFile },
  ];
  return {
    groups, checks, pipelineName: legacy.NAME, legacy: legacy.present, tokenFolder: !p.inline && isDir(p.tokenFile), target: dir, targets: checkouts(workspace, roots), tokenFile: p.inline ? null : p.tokenFile,
    needsOnboarding: !checks[0].ok || !checks[1].ok,
  };
}

// values: { '<file>:<KEY>': 'text' }. Empty text means "leave as it is", never "clear".
function save({ values = {}, workspace, roots = [], target, env = process.env }) {
  const p = paths(env);
  const byFile = { qa: {}, trunk: {}, sandbox: {} };
  const known = new Map(GROUPS.flatMap((g) => g.fields.map((f) => [`${g.file}:${f.key}`, { file: g.file, ...f }])));
  let token = null;
  for (const [id, rawValue] of Object.entries(values)) {
    const f = known.get(id);
    const v = typeof rawValue === 'string' ? rawValue.trim() : '';
    if (!f || !v) continue;
    if (/[\r\n]/.test(v)) throw new Error(`${f.label} holds a line break`);
    if (f.options && !f.options.includes(v)) throw new Error(`${f.label} must be one of ${f.options.join(', ')}`);
    if (f.key === 'JIRA_API_TOKEN') token = v;
    else if (f.folder && !isFull(home(v))) throw new Error(`${f.label}: ${notFull(v)}. Which folder it means is not known`);
    else byFile[f.file][f.key] = f.folder ? path.resolve(home(v)) : v;
  }
  const newWorkspace = byFile.qa[legacy.envKey('WORKSPACE')] ?? null;
  if (newWorkspace && !isDir(newWorkspace)) throw new Error(`${newWorkspace} is not a folder`);
  // Work out every file's new text first, so a value that cannot be written stops the save before anything changes.
  const todo = [];
  if (token) {
    if (p.inline) byFile.qa.JIRA_API_TOKEN = token;
    else {
      todo.push([p.tokenFile, `${token}${/\r\n$/.test(readText(p.tokenFile) ?? '') ? '\r\n' : '\n'}`]);
      if (!p.values.JIRA_API_TOKEN_FILE) byFile.qa.JIRA_API_TOKEN_FILE = p.tokenFile;
    }
  }
  if (token) textToChange(p.qa); // (it names the token's file: unread, the token would go to the wrong place)
  if (Object.keys(byFile.qa).length) todo.push([p.qa, editEnv(textToChange(p.qa), byFile.qa)]);
  const base = newWorkspace ?? workspace;
  const dir = target && checkouts(base, roots).includes(target) ? target : base;
  for (const [kind, name] of [['trunk', '.env.trunk'], ['sandbox', '.env']]) {
    if (!Object.keys(byFile[kind]).length) continue;
    if (!dir) throw new Error('Choose the test-automation checkout first: the test accounts and tokens are saved inside it');
    const file = path.join(dir, name);
    todo.push([file, editEnv(textToChange(file), byFile[kind])]);
  }
  return { written: writeAll(todo) };
}

module.exports = { GROUPS, describe, save, jiraCredentials, pipelineSite, isSecretFile, parseEnv, editEnv, paths };
