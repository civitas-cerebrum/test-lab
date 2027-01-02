// The coordinator's handbook (src/coordinator-skill): its copy into the coordinator's folder, how a start names it, and
// that what it says is true: every button, field, file and state it names is looked up in the app. Run: npm test
const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path'); const vm = require('node:vm');
const APP = path.join(__dirname, '..'); const temp = require('./temp.js'); const T = fs.realpathSync(temp('t'));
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
    // holds and events are explained there only: its example is one the app takes, and each kind of event is described
    const hf = path.join(T, 'held.json'); fs.writeFileSync(hf, /\((\{"tickets":.*?\]\})\)/.exec(p)[1]); assert(coord.listedHold(hf, 'SHOP-101') && !coord.listedHold(hf, 'SHOP-102')); assert(/wait-events\.js/.test(p) && /"lastEvent"/.test(p));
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
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); const onScreen = (label) => new RegExp(`[>'"\`}]\\s*${esc(label)}(?: · \\$\\{[^}]+\\})?\\s*[<'"\`]`).test(window_); // (a heading may end with a number)
  // bold is a name on screen; bold that ends a sentence, a question or a lead-in is not one
  const labelsOf = (t) => [...new Set([...t.matchAll(/\*\*([^*\n]+)\*\*/g)].map((m) => m[1]).filter((b) => !/[.:?,]"?$/.test(b) && b !== 'Ctrl+]'))];
  await check('every button, field and setting it names is in the window, by its whole name', () => {
    const names = labelsOf(all); assert(names.length > 50, `only ${names.length} names were found: the marking changed`); assert.equal(names.filter((x) => !onScreen(x)).join(' | '), '');
    for (const x of ['Approve all', 'Stop coordinato', 'Permission', 'Run tests']) assert(!onScreen(x), `the check would accept "${x}"`);
    assert(/Ctrl\+\]/.test(window_), 'the way back from a session changed');
  });
  await check('the words on screen quoted in the text are in the app', () => {
    const quotes = ["The draft changed after you read it.", 'build not recorded', 'Tested:', 'Waits for your OK', 'Reached its limit', 'The run has ended, but its result could not be saved yet', 'could not be saved yet']; for (const x of ['The run did not start: ${error', 'The new verdict of its reopened session']) assert(new RegExp(`${esc(x)}.{0,60}could not be saved yet`).test(code), `another text now: ${x}`); for (const q of quotes) { assert(all.includes(q), `no longer quoted: ${q}`); assert((window_ + code).includes(q), `not in the app: ${q}`); }
    assert(/let runs use \$\{folderWords\(fs\)\}…/.test(window_) && /'the folder'/.test(window_) && all.includes('"let runs use the folder…"'), 'the button for the folder\'s OK is worded otherwise now');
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
  // the same with rules of the team, as the app words them: one project whose rules are used, one nobody confirmed
  const inRules = (() => {
    const { cleanCustom } = require('../src/product/custom.js'); const team = require('../src/product/team.js').createTeam({ dir: T, now: () => new Date(2026, 11, 4, 23) }); // (a Friday night)
    const custom = cleanCustom({ rules: { source: 'docs/qa-rules.md' }, gate: { argv: ['node', 'check.js'] }, admission: { blackouts: [{ days: ['fri'], from: '22:00', to: '06:00' }] } });
    return coord.sessionsBody([{ name: 'Web shop', rules: team.forCoordinator({ id: 'p', name: 'Web shop', repo: T, custom }), status: { on: true, more: 500, stagesAside: [{ id: 'rev1', name: 'Before merge', why: 'No status is chosen for it.' }], doubtful: 'The list of tickets could not be read.', tickets: [{ key: 'SHOP-101', state: 'awaiting-approval', decide: 'It came back again.', place: 1, deferred: { until: at, reason: 'nightly import' }, draft: { text: 'c', tried: { comment: { at } }, gate: { blocked: { what: 'the comment', why: 'it said no' } } } }] }, sessions: [{ key: 'SHOP-101', state: 'working', startedAt: at }] },
      { name: 'Back office', rules: team.forCoordinator({ id: 'q', name: 'Back office', repo: T, customOpen: { why: 'changed' } }), status: { tickets: [] } }]);
  })();
  await check('the fields of sessions.json are the ones it lists, no more and no fewer', () => {
    const p = /### sessions\.json\n\n([^\n]+)/.exec(text['references/abilities.md'])[1]; const [top, project, tick, session] = p.split(/Per project:|Per ticket:|The session, when/).map((x) => [...x.matchAll(/`([^`]+)`/g)].map((m) => m[1]).sort());
    const keys = (o) => Object.keys(o).filter((k) => k !== 'note').sort(); const P = inRules.projects[0]; assert(!['rules', 'moreThanListed', 'stagesNotAsked', 'waitsForOwner'].some((k) => k in body.projects[0]) && !('waits' in body.projects[0].tickets[0]) && !('stoppedByCheck' in body.projects[0].tickets[0]) && !('notDone' in body.projects[0].tickets[0]) && !('needsOwner' in body.projects[0].tickets[0]), 'said to be there only when it applies'); const t = P.tickets[0];
    assert.deepEqual(top, keys(body)); assert.deepEqual(project, keys(P)); assert.deepEqual(tick, keys(t)); assert.deepEqual(session, keys(t.session));
  });
  await check('what it says about the team\'s rules is so', () => {
    const page = text['references/team-rules.md']; assert(/look at it and confirm/.test(page)); const [used, open] = inRules.projects.map((p) => p.rules); assert(/^quiet hours until /.test(used.quietNow) && /no run starts and nothing is posted in this project/.test(open.notConfirmed), JSON.stringify([used, open]));
    // the start message says it too, only where a project has rules, with the kinds of events the app records
    const o = { cwd: '/w', heldFile: '/w/held.json' }; const own = coord.coordinatorPrompt({ ...o, teamRules: true }).split('\n').filter((l) => !coord.coordinatorPrompt(o).includes(l)).join('\n'); for (const w of ['deferred', 'gate-blocked', 'published', 'publish-refused']) assert(own.includes(w) && code.includes(`'${w}'`), `no event ${w}`);
    assert(/"notConfirmed"/.test(own) && /Settings → Project/.test(own) && !/posting setting|Settings, /.test(own + page), 'the old names of the settings');
  });
  // The ticket page as the window draws it, from the window's own scripts: a backend that never answers, no page behind
  // it, and one and the same ticket in every state. What differs is what the state itself shows.
  const drawn = (() => {
    const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : k === Symbol.iterator ? function* () {} : any()), apply: () => any(), construct: () => any(), set: () => true });
    const silent = new Proxy(function () {}, { get: (t, k) => (k === 'then' ? undefined : silent), apply: () => new Promise(() => {}) }); const Watch = function () { return { observe() {}, disconnect() {} }; };
    const w = { console, setInterval() {}, setTimeout() {}, clearTimeout() {}, clearInterval() {}, requestAnimationFrame() {}, addEventListener() {}, document: any(), localStorage: any(), matchMedia: any(), navigator: { platform: '' }, location: {}, CSS: { escape: (x) => x }, ResizeObserver: Watch, MutationObserver: Watch, IntersectionObserver: Watch, lab: silent, marked: require('marked').marked }; w.window = w; vm.createContext(w);
    for (const [, f] of read(APP, 'renderer', 'index.html').matchAll(/<script src="([^"/]+)"/g)) vm.runInContext(read(APP, 'renderer', f), w, { filename: f });
    w.safeHtml = (text) => `<div class="md" data-foreign>${text ?? ''}</div>`; // (there is no document here for the real one to work in)
    vm.runInContext("studio.data = { projects: [{ id: 'p', name: 'Web shop', jira: { site: 'x', projectKey: 'SHOP' }, workflow: { jql: '', trigger: [], posts: { comment: true, defects: true, move: true } }, practices: { defects: { mode: 'issue' }, github: {} }, stages: [], filters: [], agent: {} }] }; studio.pid = 'p'; studio.sel = 'SHOP-101'; studio.pane = 'overview'; studio.texts = { 'SHOP-101': { text: 'x' } };", w);
    const page = (state, posted) => { w.T = { key: 'SHOP-101', summary: 'Checkout', state, resumable: true, waits: [], runs: [{ id: 'SHOP-101-a', sessionId: 's', startedAt: at }], earlier: [{ verdict: 'pass', why: 'a new run started' }], posted: posted ? { at, writes: [{ kind: 'comment', ok: true }, { kind: 'move', ok: false, retry: true, to: 'Done', error: 'no' }] } : undefined,
      draft: { text: 'c', summary: 'x', sha: 'abc', verdict: 'fail', warnings: [], attachments: [{ name: 'a.png', path: '/a.png', size: 1 }], defects: [{ title: 'b', summary: 'b', id: 'D1', body: 'x', attachments: [] }], filed: [{ key: 'SHOP-109', summary: 'f', attachments: [] }], done: [{ kind: 'comment', at }], move: 'Done' } };
      return vm.runInContext("studio.status = { tickets: [T], active: ['running', 'needs-you'].includes(T.state) ? { key: T.key, runId: 'SHOP-101-a', waiting: T.state === 'needs-you' ? 'Which one?' : null } : null }; ticketPane()", w); };
    return Object.fromEntries(Object.entries(vm.runInContext('STATE_LABEL', w)).map(([s, word]) => { const posted = page(s, true); const never = page(s, false); return [s, { word, posted, never, html: posted + never }]; }));
  })();
  // the words (on screen) of the states whose page has this name on it: a button, a heading (with a number) or a line
  const wordsWith = (label) => [...new Set(Object.values(drawn).filter((x) => new RegExp(`[>"]\\s*${esc(label).replace(/'/g, "(?:'|&#39;)")}(?: · \\d+)?\\s*[<"]`).test(x.html)).map((x) => x.word))];
  const everyWord = [...new Set(Object.values(drawn).map((x) => x.word))].sort((a, b) => b.length - a.length);
  // A sentence that sends somebody to a name only some states have: the states it speaks of must have it. For these three
  // it must say the state as well, since they were once named for a ticket that does not show them.
  const BOUND = ['Retry posting', 'Posted', 'Already done'];
  const misplaced = (t) => t.replace(/```[\s\S]*?```/g, '').split(/\n|(?<=[.!?|;]\*{0,2})\s+/).flatMap((s) => labelsOf(s).flatMap((label) => {
    const has = wordsWith(label); if (!has.length || has.length === everyWord.length) return [];
    let rest = s.replace(/\*\*[^*]+\*\*/g, ' '); const said = everyWord.filter((word) => { const re = new RegExp(`(?<![\\w-])${esc(word)}(?![\\w-])`, 'g'); const hit = re.test(rest); rest = rest.replace(re, ' '); return hit; });
    const wrong = said.filter((x) => !has.includes(x)); return wrong.length ? [`"${label}" is not there when a ticket is ${wrong.join(', ')}: ${s}`] : !said.length && BOUND.includes(label) ? [`"${label}" is named without the state that has it: ${s}`] : [];
  }));
  await check('a button or line named for a state is on the ticket page in that state', () => {
    assert.deepEqual(wordsWith('Retry posting'), ['posted', 'not posted']); assert.deepEqual(wordsWith('Already done'), ['ready to post']); assert(wordsWith('Posted').includes('posted') && !wordsWith('Posted').includes('ready to post'), wordsWith('Posted').join(', '));
    assert.deepEqual([wordsWith('Resume'), wordsWith("Don't post"), wordsWith('Continue'), wordsWith('Reopen draft'), wordsWith('Add to queue')], [['paused'], ['ready to post'], ["didn't finish"], ['not posted'], ['removed from queue']]);
    assert.deepEqual(misplaced(all), []); for (const label of BOUND) assert(all.includes(`**${label}**`), `no longer named: ${label}`);
    // what the handbook said before, and other ways to say it wrong
    for (const x of ['**Retry posting** on the ticket sends only what was refused.', 'Send to: the ticket, where the line **Posted** opens to every write.', 'On one that is ready to post, open **Posted**.', 'It is posted: look for **Already done**.', 'The ticket is ready to post again: **Retry posting**.', 'When it is paused, press **Continue**.']) assert.equal(misplaced(x).length, 1, `the check would accept: ${x}`);
  });
  await check('a ticket that was posted before keeps every way to go on, whatever its later run came to', () => {
    // each of the two pages by itself: joined, one hides what the other lacks
    const buttons = (html) => [...new Set([...html.matchAll(/data-s="([\w-]+)"/g)].map((m) => m[1]))]; const has = (html, label) => new RegExp(`[>"]\\s*${esc(label)}\\s*[<"]`).test(html);
    for (const [s, x] of Object.entries(drawn)) assert.deepEqual(buttons(x.never).filter((b) => !buttons(x.posted).includes(b)), [], `${s}: lost because the ticket was posted before`);
    for (const s of ['failed', 'interrupted', 'stopped']) { for (const label of ['Continue', 'Start over', 'Posted']) assert(has(drawn[s].posted, label), `${s}, posted before: no ${label}`); assert.equal(drawn[s].posted.match(/id="pin"/g).length, 1); assert(!has(drawn[s].never, 'Posted')); }
  });
  await check('the numbers it gives are the app\'s', () => {
    assert(/still stops at \$100/.test(all) && /API_KEY_CAP_USD = 100;/.test(code)); assert(/`\.testlab\/runs\/<run>\/verdict\.json`/.test(all) && /runDir = \(project, runId\) => path\.join\(project\.repo, '\.testlab', 'runs', runId\)/.test(code) && /path\.join\(outDir, 'verdict\.json'\)/.test(code), 'a run\'s verdict is somewhere else');
  });
  await check('every file, field and word in code marks exists', () => {
    const known = new Set([...JSON.stringify([body, inRules]).matchAll(/"(\w+)":/g)].map((m) => m[1])); const pipeline = read(APP, 'src', 'product', 'pipeline.js'); const own = read(APP, 'src', 'coordinator.js'); const main = read(APP, 'src', 'main.js');
    const states = Object.keys(new Function(`return ${/const STATE_LABEL = (\{[^}]+\})/.exec(window_)[1]}`)());
    const ok = (w) => known.has(w) || states.includes(w) || (/^[\w-]+(\.js|\.json)$/.test(w) && (own + main).includes(w)) || (/^[\w-]+\/$/.test(w) && new RegExp(`'${w.slice(0, -1)}'`).test(own + main)) || new RegExp(`input\\??\\.${esc(w)}\\b`).test(pipeline + own)
      || (/^[a-z-]+$/.test(w) && new RegExp(`(kind: |[[ (=] ?)'${esc(w)}'`).test(pipeline + own)) || new RegExp(`\\b${esc(w)}[:,]`).test(/const e?v? ?= |addEvent[\s\S]{0,1400}/.exec(own)?.[0] ?? '');
    // made of parts, or not the app's: a path, a command, a tool of Claude Code
    const others = ['.testlab/coordination', '.testlab/runs/<run>/verdict.json', '<run>', 'date -u', 'claude', 'run-requests/SHOP-101-1.json', 'run-requests/SHOP-101-1.result.json', 'proposals/SHOP-101-total-wrong.json', 'proposals/SHOP-101-total-wrong.result.json', 'message', 'ok', 'started', 'queued', 'introduced'];
    assert(/^\s*undetermined: \(key/m.test(pipeline)); others.push('undetermined');
    { const ask = read(APP, 'src', 'product', 'requests.js'); for (const k of ['from', 'to', 'at', 'id', 'text', 'attachments', 'move', 'done', 'waiting', 'declined', 'reviewed', 'sha256', 'note', 'state', 'error']) { assert(new RegExp(`(input|mv|m)\\??\\.${k}\\b|'${k}'|\\b${k}[:,]`).test(ask), `requests.js does not know ${k}`); others.push(k); } assert(/const \{ ticket, proof, \.\.\.rest \}/.test(own)); others.push('proof', 'false', '<file>.reviewed.json', 'jira-requests/SHOP-101-1.json', 'jira-requests/SHOP-101-1.result.json', 'Not a bug: …'); }
    { const jira = read(APP, 'src', 'product', 'jira.js'); assert(/kind: 'keychain'/.test(read(APP, 'src', 'product', 'index.js'))); others.push('keychain'); for (const k of ['signin', 'site', 'unreachable', 'server']) { assert(new RegExp(`'${k}'`).test(jira), `no Jira error of kind ${k}`); others.push(k); } }
    const words = [...new Set([...all.replace(/```[\s\S]*?```/g, '').matchAll(/`([^`\n]+)`/g)].map((m) => m[1]))]; assert(words.length > 50); assert.deepEqual(words.filter((w) => !others.includes(w) && !ok(w)), []);
    for (const w of ['checkedAt', 'run-request.json', 'discard', 'cancel']) assert(!ok(w), `the check would accept ${w}`);
  });
  await check('its examples are accepted as written', async () => {
    const blocks = (k) => [...all.matchAll(new RegExp(`\`\`\`json ${k}\\n([\\s\\S]*?)\`\`\``, 'g'))].map((m) => m[1]); const dir = path.join(T, 'x'); fs.mkdirSync(dir);
    const asked = []; assert.equal(blocks('run-request').length, 2); blocks('run-request').forEach((b, i) => fs.writeFileSync(path.join(dir, `SHOP-101-${i}.json`), b)); await coord.takeRunRequests(dir, async (k, { req, ...o }) => { assert(req, 'which request it is'); asked.push([k, o]); return { ok: true }; });
    assert.deepEqual(asked, [['SHOP-101', { action: 'run', discardDraft: false }], ['SHOP-101', { action: 'rerun', discardDraft: true }]]);
    const pd = path.join(T, 'p'); fs.mkdirSync(pd); const got = []; const [bug] = blocks('proposal'); fs.writeFileSync(path.join(pd, 'SHOP-101-a.json'), bug); await coord.takeProposals(pd, async (k, b) => { got.push([k, b]); return { ok: true }; }); assert.equal(got[0][0], 'SHOP-101');
    const jd = path.join(T, 'j'); fs.mkdirSync(jd); const sent = []; const [jr] = blocks('jira-request'); fs.writeFileSync(path.join(jd, 'SHOP-101-1.json'), jr); await coord.takeJiraRequests(jd, async (k, b) => { sent.push([k, Object.keys(b).join()]); return { ok: true }; }, { settleMs: 0 }); assert.deepEqual(sent, [['SHOP-101', 'id,at,action,text,attachments,move']]);
    const pipeline = read(APP, 'src', 'product', 'pipeline.js'); assert.deepEqual(Object.keys(got[0][1]).filter((f) => !new RegExp(`input\\.${f}\\b`).test(pipeline)), [], 'a field of the example nobody reads'); assert(/SEVERITIES = \['low', 'medium', 'high', 'critical'\]/.test(pipeline)); assert(/evidence: 10 \}/.test(pipeline));
  });
  await check('its pages are linked, and Claude Code can read the head', () => {
    for (const [f, t] of Object.entries(text)) for (const [, to] of t.matchAll(/\]\(([^)]+)\)/g)) assert(fs.existsSync(path.join(S, path.dirname(f), to)), `${f} links to ${to}`);
    for (const p of pages.slice(1)) assert(text['SKILL.md'].includes(`(${p})`), `SKILL.md does not say when to read ${p}`);
    const head = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(text['SKILL.md']); assert.equal(head[1], SKILL); assert(head[2].length <= 1024 && !/: /.test(head[2]) && /Test Lab/.test(head[2]), `the description has ${head[2].length} characters`); assert.equal(JSON.parse(read(SOURCE, '.claude-plugin', 'plugin.json')).name, PLUGIN);
    assert.deepEqual(list(SOURCE).filter((f) => !f.endsWith('/') && !/\.md$|^\.claude-plugin\/plugin\.json$/.test(f)), [], 'the handbook holds text only, nothing that runs');
  });

  if (failed.length) { console.log(`\n${failed.length} failed: ${failed.join(' · ')}`); process.exit(1); }
  console.log('all handbook checks passed');
})().catch((err) => { console.error(err); process.exit(1); });
