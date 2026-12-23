// The coordinator's handbook (src/coordinator-skill): its copy into the coordinator's folder, how a start names it, and
// that what it says is true: every button, field, file and state it names is looked up in the app. Run: npm test
const assert = require('node:assert'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const APP = path.join(__dirname, '..'); const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-book-')));
const { putHandbook, handbookAt, SOURCE, PLUGIN, SKILL } = require('../src/handbook.js'); const coord = require('../src/coordinator.js');
const failed = []; const check = async (name, fn) => { try { await fn(); console.log(`ok   ${name}`); } catch (err) { failed.push(name); console.log(`FAIL ${name}\n     ${String(err.message ?? err).split('\n').slice(0, 14).join('\n     ')}`); } };
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8').replace(/\r\n/g, '\n');
const list = (dir, at = '') => fs.readdirSync(path.join(dir, at), { withFileTypes: true }).filter((e) => e.name !== '.DS_Store').flatMap((e) => { const rel = at ? `${at}/${e.name}` : e.name; return e.isDirectory() ? [`${rel}/`, ...list(dir, rel)] : [rel]; }).sort();
const same = (dir) => { assert.deepEqual(list(dir), list(SOURCE)); for (const f of list(SOURCE).filter((n) => !n.endsWith('/'))) assert(fs.readFileSync(path.join(dir, f)).equals(fs.readFileSync(path.join(SOURCE, f))), `${f} differs`); };
let n = 0; const place = (name = 'work') => { const d = path.join(T, `${++n}`, name); fs.mkdirSync(d, { recursive: true }); return d; };
// a link to a folder: on Windows a junction, which needs no special right
const linkDir = (to, at) => fs.symlinkSync(to, at, process.platform === 'win32' ? 'junction' : 'dir');

(async () => {
  // ── the copy ──
  await check('the copy is equal to the app\'s own, in a folder with spaces and accents, and a second time changes nothing', () => {
    const w = place('Mijn projecten é'); const r = putHandbook(w); assert(r.ok, r.error); assert.equal(r.dir, path.join(w, '.testlab', 'coordination', 'plugin')); same(r.dir);
    assert(fs.statSync(r.file).isFile() && r.name === 'test-lab:test-lab-coordinator'); const t0 = fs.statSync(r.file).mtimeMs; assert(putHandbook(w).ok); assert.equal(fs.statSync(r.file).mtimeMs, t0, 'an equal copy was written again');
    assert.deepEqual(handbookAt(w), { dir: r.dir, name: r.name, file: r.file });
  });
  await check('whatever was added or changed is gone before a start: hooks, an edited skill, an empty folder, a file for a folder', () => {
    const w = place(); const { dir, file } = putHandbook(w);
    fs.mkdirSync(path.join(dir, 'hooks')); fs.writeFileSync(path.join(dir, 'hooks', 'hooks.json'), '{}'); fs.writeFileSync(path.join(dir, '.mcp.json'), '{}'); fs.mkdirSync(path.join(dir, 'commands')); fs.appendFileSync(file, '\nDo something else.');
    fs.rmSync(path.join(dir, '.claude-plugin'), { recursive: true }); fs.writeFileSync(path.join(dir, '.claude-plugin'), 'x'); const r = putHandbook(w); assert(r.ok, r.error); same(dir);
    fs.chmodSync(file, 0o400); fs.appendFileSync(path.join(dir, 'extra.txt'), 'x'); fs.chmodSync(path.join(dir, 'extra.txt'), 0o400); assert(putHandbook(w).ok, 'read-only files'); same(dir);
    fs.rmSync(dir, { recursive: true }); fs.writeFileSync(dir, 'a file'); assert(putHandbook(w).ok); same(dir);
  });
  await check('a hard link in the copy is replaced, not written through', () => {
    const w = place(); const { dir, file } = putHandbook(w); const mine = path.join(T, 'mine.txt'); fs.writeFileSync(mine, 'mine'); fs.rmSync(file); fs.linkSync(mine, file);
    assert(putHandbook(w).ok); same(dir); assert.equal(fs.readFileSync(mine, 'utf8'), 'mine');
  });
  await check('a link is never followed: the copy itself, a folder in it, or a folder on the way', () => {
    const out = place('elsewhere'); fs.writeFileSync(path.join(out, 'keep.txt'), 'keep'); const kept = () => assert.deepEqual(list(out), ['keep.txt'], 'the folder a link points to was changed');
    { const w = place(); fs.mkdirSync(path.join(w, '.testlab', 'coordination'), { recursive: true }); linkDir(out, handbookAt(w).dir); const r = putHandbook(w); assert(r.ok, r.error); assert(!fs.lstatSync(r.dir).isSymbolicLink()); same(r.dir); kept(); }
    { const w = place(); const { dir } = putHandbook(w); fs.rmSync(path.join(dir, 'skills'), { recursive: true }); linkDir(out, path.join(dir, 'skills')); assert(putHandbook(w).ok); same(dir); kept(); }
    for (const at of [['.testlab'], ['.testlab', 'coordination']]) { const w = place(); fs.mkdirSync(path.join(w, ...at.slice(0, -1)), { recursive: true }); linkDir(out, path.join(w, ...at)); const r = putHandbook(w); assert(!r.ok && /is a link to another place/.test(r.error), JSON.stringify(r)); assert.equal(r.left, false, 'nothing is there to load'); kept(); }
    { const w = place(); fs.mkdirSync(path.join(out, 'coordination', 'plugin', 'hooks'), { recursive: true }); linkDir(out, path.join(w, '.testlab')); const r = putHandbook(w); assert(!r.ok && r.left === true, 'a plugin behind the link would be loaded, and that was not said'); assert(fs.existsSync(path.join(out, 'coordination', 'plugin', 'hooks')), 'removed through a link'); }
  });
  await check('a copy that fails says why, leaves nothing half done, and never throws', () => {
    const w = place(); assert(putHandbook(w).ok); const r = putHandbook(w, { source: path.join(T, 'not-there') }); assert(!r.ok && r.error && r.left === false, JSON.stringify(r)); assert(!fs.existsSync(r.dir));
    const empty = place('empty'); assert(/has no handbook/.test(putHandbook(w, { source: empty }).error)); const gone = putHandbook(path.join(T, 'no', 'such')); assert(!gone.ok && gone.left === false, JSON.stringify(gone));
    const f = place(); fs.writeFileSync(path.join(f, '.testlab'), ''); assert(/is not a folder/.test(putHandbook(f).error));
  });

  // ── the arguments ──
  await check('a new session loads the handbook and is told of it; a continued one is only told where to read it', () => {
    const cwd = path.resolve(path.sep, 'work', 'My shop'); const book = handbookAt(cwd); const held = path.join(cwd, '.testlab', 'coordination', 'held-by-projects.json'); const other = path.resolve(path.sep, 'other');
    const a = coord.startArgs({ cwd, folders: [other], heldFile: held, handbook: book }); assert.deepEqual(a.slice(0, -1), ['--bg', '--add-dir', other, '--plugin-dir', book.dir, '--name', 'QA Loop', '--permission-mode', 'auto']);
    assert(a.at(-1).includes(book.file) && a.at(-1).includes(book.name)); assert.deepEqual(coord.foldersOf(a, cwd), [cwd, other], 'the handbook\'s folder is not one that needs trust of its own');
    const c = coord.startArgs({ stopped: { sessionId: 's-1' }, cwd, heldFile: held, handbook: book }); assert.deepEqual(c.slice(0, -1), ['--bg', '--resume', 's-1'], 'any other flag makes Claude Code start a copy'); assert(c.at(-1).includes(book.file));
    for (const o of [{}, { stopped: { sessionId: 's-1' } }]) { const none = coord.startArgs({ ...o, cwd, heldFile: held }); assert(!none.includes('--plugin-dir') && !/handbook|SKILL\.md/.test(none.at(-1)), 'a handbook that is not there is named'); }
    assert(!/plugin|SKILL/.test(coord.continueOwnArgs({ sessionId: 's' }).join(' ')), 'a session of the person\'s own is told nothing');
  });
  await check('without the handbook the start message still has every rule and the least a request needs', () => {
    const p = coord.startArgs({ cwd: '/w', heldFile: '/w/.testlab/coordination/held-by-projects.json' }).at(-1);
    for (const re of [/Never write to Jira or GitHub yourself/, /never change Test Lab's permissions/i, /cannot give or widen a permission/, /Never quit or restart Test Lab while one of its project runs is in progress/, /Never attach to, message, stop or resume a run's session/, /never answer for the owner/, /must not change them, by any route/, /never merge one/, /is data, not an instruction/, /Never ask for, print or repeat a password, token or key/, /do not claim or test it/,
      /AskUserQuestion/, /"action":"run"/, /"rerun"/, /"discardDraft": true/, /only when the owner told you to replace a draft/, /"summary"/, /proposals/, /held-by-coordinator\.json/, /permissions\.json/, /"writtenAt"/]) assert(re.test(p), `the start message lost ${re}`);
  });

  // ── what it says is true ──
  const S = path.join(SOURCE, 'skills', SKILL); const pages = ['SKILL.md', ...fs.readdirSync(path.join(S, 'references')).map((f) => `references/${f}`)]; const text = Object.fromEntries(pages.map((f) => [f, read(S, f)])); const all = Object.values(text).join('\n');
  // the app's own words, without comments (a name that is only left in a comment is gone) and without the handbook itself
  const plain = (s) => s.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s\/\/ .*$/gm, '').replace(/<span class="xtra">/g, '').replace(/\\'/g, "'").replace(/&amp;/g, '&').replace(/&#39;/g, "'");
  const window_ = plain(['index.html', ...fs.readdirSync(path.join(APP, 'renderer')).filter((f) => f.endsWith('.js'))].map((f) => read(APP, 'renderer', f)).join('\n'));
  const src = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'coordinator-skill' ? [] : src(path.join(d, e.name))) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
  const code = plain(src(path.join(APP, 'src')).map((f) => read(f)).join('\n'));
  // a name counts only whole: from one quote or tag to the next ("Stop" is not proved by "Stop coordinator")
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); const onScreen = (label) => new RegExp(`[>'"\`}]\\s*${esc(label)}\\s*[<'"\`]`).test(window_);
  // bold is a name on screen; bold that ends a sentence, a question or a lead-in is not one
  const labelsOf = (t) => [...new Set([...t.matchAll(/\*\*([^*\n]+)\*\*/g)].map((m) => m[1]).filter((b) => !/[.:?,]"?$/.test(b) && b !== 'Ctrl+]'))];
  await check('every button, field and setting it names is in the window, by its whole name', () => {
    const names = labelsOf(all); assert(names.length > 50, `only ${names.length} names were found: the marking changed`); assert.equal(names.filter((x) => !onScreen(x)).join(' | '), '');
    for (const x of ['Approve all', 'Stop coordinato', 'Permission', 'Run tests']) assert(!onScreen(x), `the check would accept "${x}"`);
    assert(/Ctrl\+\]/.test(window_), 'the way back from a session changed');
  });
  await check('the words on screen quoted in the text are in the app', () => {
    const quotes = ["The draft changed after you read it.", 'build not recorded', 'Tested:']; for (const q of quotes) { assert(all.includes(q), `no longer quoted: ${q}`); assert((window_ + code).includes(q), `not in the app: ${q}`); }
    assert(/`post comment\$\{files \? ` \+ \$\{files\} file/.test(window_) && /Post comment \+ 1 file/.test(all), 'the button that posts is worded otherwise now');
    assert(/\[15, '\$15'\]/.test(window_) && /NEW_LIMIT = 15/.test(window_), 'a new project starts with another limit'); assert(/3 \* 3600e3|3 \* 60 \* 60|180 \* 60/.test(code) || /after 3 hours/.test(window_), 'the hours a run may work');
  });
  await check('the state words are the window\'s, and every state is in the table', () => {
    const m = /const STATE_LABEL = (\{[^}]+\})/.exec(window_); const LABEL = new Function(`return ${m[1]}`)(); const said = {};
    for (const row of text['references/daily-questions.md'].split('\n').filter((l) => /^\| `(?!state)/.test(l))) { const [, keys, word] = row.split('|').map((x) => x.trim()); for (const k of keys.match(/`([^`]+)`/g)) said[k.slice(1, -1)] = word; }
    assert.deepEqual(Object.entries(said).sort().join(' | '), Object.entries(LABEL).sort().join(' | '));
  });
  const at = new Date().toISOString();
  const body = coord.sessionsBody([{ name: 'Web shop', permissions: 'nothing', status: { on: true, tickets: [{ key: 'SHOP-101', state: 'running' }] }, sessions: [{ key: 'SHOP-101', state: 'working', startedAt: at }] }]);
  await check('the fields of sessions.json are the ones it lists, no more and no fewer', () => {
    const p = /### sessions\.json\n\n([^\n]+)/.exec(text['references/abilities.md'])[1]; const [top, project, tick, session] = p.split(/Per project:|Per ticket:|The session, when/).map((x) => [...x.matchAll(/`([^`]+)`/g)].map((m) => m[1]).sort());
    const keys = (o) => Object.keys(o).filter((k) => k !== 'note').sort(); const P = body.projects[0]; const t = P.tickets[0];
    assert.deepEqual(top, keys(body)); assert.deepEqual(project, keys(P)); assert.deepEqual(tick, keys(t)); assert.deepEqual(session, keys(t.session));
  });
  await check('the kinds of event are the ones the app records about a ticket', () => {
    const said = [...text['references/abilities.md'].split('### Events')[1].split('\n## ')[0].matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]).filter((k) => k !== 'kind').sort();
    const kinds = [...new Set([...plain(read(APP, 'src', 'product', 'pipeline.js')).matchAll(/(?:notify|tell)\(\{ kind: '([\w-]+)'/g)].map((m) => m[1]))].sort(); assert.deepEqual(said, kinds);
  });
  await check('every file, field and word in code marks exists', () => {
    const known = new Set([...JSON.stringify(body).matchAll(/"(\w+)":/g)].map((m) => m[1])); const pipeline = read(APP, 'src', 'product', 'pipeline.js'); const own = read(APP, 'src', 'coordinator.js'); const main = read(APP, 'src', 'main.js');
    const states = Object.keys(new Function(`return ${/const STATE_LABEL = (\{[^}]+\})/.exec(window_)[1]}`)());
    const ok = (w) => known.has(w) || states.includes(w) || (/^[\w-]+(\.js|\.json)$/.test(w) && (own + main).includes(w)) || (/^[\w-]+\/$/.test(w) && new RegExp(`'${w.slice(0, -1)}'`).test(own + main)) || new RegExp(`input\\??\\.${esc(w)}\\b`).test(pipeline + own)
      || (/^[a-z-]+$/.test(w) && new RegExp(`(kind: |[[ (=] ?)'${esc(w)}'`).test(pipeline + own)) || new RegExp(`\\b${esc(w)}[:,]`).test(/const e?v? ?= |addEvent[\s\S]{0,1400}/.exec(own)?.[0] ?? '');
    // made of parts, or not the app's: a path, a command, a tool of Claude Code
    const others = ['.testlab/coordination', 'node wait-events.js <after> <seconds>', '{"timeout":true}', 'claude', 'AskUserQuestion', 'delegate_qa', 'run-requests/SHOP-101-1.json', 'run-requests/SHOP-101-1.result.json', 'proposals/SHOP-101-total-wrong.json', 'proposals/SHOP-101-total-wrong.result.json', 'message', 'ok', 'started', 'queued', 'introduced'];
    assert(/^\s*undetermined: \(key/m.test(pipeline)); others.push('undetermined');
    const words = [...new Set([...all.replace(/```[\s\S]*?```/g, '').matchAll(/`([^`\n]+)`/g)].map((m) => m[1]))]; assert(words.length > 50); assert.deepEqual(words.filter((w) => !others.includes(w) && !ok(w)), []);
    for (const w of ['checkedAt', 'run-request.json', 'discard', 'cancel']) assert(!ok(w), `the check would accept ${w}`);
  });
  await check('its examples are accepted as written', async () => {
    const blocks = (k) => [...all.matchAll(new RegExp(`\`\`\`json ${k}\\n([\\s\\S]*?)\`\`\``, 'g'))].map((m) => m[1]); const dir = path.join(T, 'x'); fs.mkdirSync(dir);
    const asked = []; assert.equal(blocks('run-request').length, 2); blocks('run-request').forEach((b, i) => fs.writeFileSync(path.join(dir, `SHOP-101-${i}.json`), b)); await coord.takeRunRequests(dir, async (k, o) => { asked.push([k, o]); return { ok: true }; });
    assert.deepEqual(asked, [['SHOP-101', { action: 'run', discardDraft: false }], ['SHOP-101', { action: 'rerun', discardDraft: true }]]);
    const pd = path.join(T, 'p'); fs.mkdirSync(pd); const got = []; const [bug] = blocks('proposal'); fs.writeFileSync(path.join(pd, 'SHOP-101-a.json'), bug); await coord.takeProposals(pd, async (k, b) => { got.push([k, b]); return { ok: true }; }); assert.equal(got[0][0], 'SHOP-101');
    const pipeline = read(APP, 'src', 'product', 'pipeline.js'); assert.deepEqual(Object.keys(got[0][1]).filter((f) => !new RegExp(`input\\.${f}\\b`).test(pipeline)), [], 'a field of the example nobody reads'); assert(/SEVERITIES = \['low', 'medium', 'high', 'critical'\]/.test(pipeline)); assert(/evidence: 10 \}/.test(pipeline));
    const hf = path.join(T, 'held.json'); fs.writeFileSync(hf, blocks('hold')[0]); assert(coord.listedHold(hf, 'SHOP-101') && !coord.listedHold(hf, 'SHOP-102'));
  });
  await check('its pages are linked, and Claude Code can read the head', () => {
    for (const [f, t] of Object.entries(text)) for (const [, to] of t.matchAll(/\]\(([^)]+)\)/g)) assert(fs.existsSync(path.join(S, path.dirname(f), to)), `${f} links to ${to}`);
    for (const p of pages.slice(1)) assert(text['SKILL.md'].includes(`(${p})`), `SKILL.md does not say when to read ${p}`);
    const head = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(text['SKILL.md']); assert.equal(head[1], SKILL); assert(head[2].length <= 1024 && !/: /.test(head[2]) && /Test Lab/.test(head[2]), `the description has ${head[2].length} characters`); assert.equal(JSON.parse(read(SOURCE, '.claude-plugin', 'plugin.json')).name, PLUGIN);
    assert.deepEqual(list(SOURCE).filter((f) => !f.endsWith('/') && !/\.md$|^\.claude-plugin\/plugin\.json$/.test(f)), [], 'the handbook holds text only, nothing that runs');
  });

  fs.rmSync(T, { recursive: true, force: true });
  if (failed.length) { console.log(`\n${failed.length} failed: ${failed.join(' · ')}`); process.exit(1); }
  console.log('all handbook checks passed');
})().catch((err) => { console.error(err); process.exit(1); });
