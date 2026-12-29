// What Test Lab writes for the QA coordinator about phones: the rules in its prompt and in the coordination folder, the
// command, and the tickets it leaves alone. Throwaway folders only. Run: npm test
const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path'); const { spawnSync } = require('node:child_process');
const C = require('../src/coordination-files.js'); const coord = require('../src/coordinator.js'); const L = require('../src/device-leases.js');
const temp = require('./temp.js'); const T = fs.realpathSync(temp('t')); const dir = path.join(T, 'ws', '.testlab', 'coordination'); const read = (n) => JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); const heldFile = path.join(dir, 'held-by-projects.json');
for (const mode of [coord.READY, coord.WATCHING]) for (const resume of [false, true]) { const p = coord.coordinatorPrompt({ mode, resume, cwd: path.join(T, 'ws'), heldFile }); for (const w of [path.join(dir, 'device-leases.json'), path.join(dir, 'device-lease.cjs'), 'take <udid>', 'beat <udid> <token>', 'release <udid> <token>', 'hold <udid>', '10 minutes', '"coordinator:<token>"', 'each agent takes']) assert(p.includes(w), `the prompt names ${w}`); assert.match(p, /never use a phone (that )?(somebody|someone) else holds/i); }
assert(C.prepare(dir)); const files = fs.readdirSync(dir).sort(); assert.deepEqual(files, [L.COMMAND, 'phone-rules.txt', 'start-program.cjs'], 'no half-written file left'); assert(fs.readFileSync(path.join(dir, 'phone-rules.txt'), 'utf8').includes('device-lease.cjs')); coord.writeHolds(heldFile, []); assert.match(read('held-by-projects.json').note, /phone-rules\.txt/, 'a coordinator that reads the held tickets finds the rules');
{ const run = (...a) => spawnSync(process.execPath, [path.join(dir, L.COMMAND), ...a], { encoding: 'utf8' }); const got = run('take', 'FAKE0PIXEL01', 'SHOP-9'); assert.equal(got.status, 0, got.stdout); assert.match(L.look(dir, 'FAKE0PIXEL01').text, /QA coordinator \(SHOP-9\)/, 'both sides read the same file'); assert.equal(run('take', 'FAKE0PIXEL01', 'SHOP-8').status, 1); }
// Every file Test Lab copies out of its place starts with only its own copies beside it: the phone command, the event waiter,
// and the guards of a run (each group in a folder of its own, as the first run that needs it makes it). What they name
// is there too, also what only Windows or a rare case loads
{ const { createSessionDriver } = require('../src/product/sessions.js'); const copies = { coordination: dir }; coord.prepareCoordDir(path.join(T, 'ws'));
  for (const kind of ['run', 'team', 'phone', 'routine']) {
    const data = path.join(T, `data ${kind}`); const repo = path.join(T, 'repo'); fs.mkdirSync(repo, { recursive: true }); const at = path.join(data, 's 1'); fs.mkdirSync(at, { recursive: true }); if (kind === 'phone') fs.writeFileSync(path.join(at, 'phones.json'), '{}'); if (kind === 'routine') fs.writeFileSync(path.join(at, 'routine.json'), '{"hook":true}');
    const D = createSessionDriver({ bin: () => 'claude', dataDir: data, home: () => T, node: () => process.execPath }); const r = D.prepare({ dir: at, cwd: repo, roots: [repo], autonomy: 'auto', ...(kind === 'team' ? { team: { allow: [] } } : {}) }); assert(r.ok, r.error); copies[kind] = path.join(data, 'guard');
  }
  const has = Object.fromEntries(Object.entries(copies).map(([k, d]) => [k, fs.readdirSync(d).filter((f) => /\.c?js$/.test(f)).sort()]));
  assert.deepEqual(has, { coordination: ['device-lease.cjs', 'start-program.cjs', 'wait-events.js'], run: ['run-hook.js'], team: ['run-custom.js', 'run-hook.js'], phone: ['device-leases.js', 'device.js', 'phones.js', 'run-hook.js', 'run-phone.js'], routine: ['routine.js', 'run-hook.js', 'run-routine.js'] }, 'another file is copied out: is what it loads there too?');
  // named, and rightly not there: the same file at its place in Test Lab, or asked for where a missing one is caught and the copy never comes
  // (run-custom.js: only asked once the team made rules during the run, and copied before that, custom.test.js c6b)
  const FINE = { 'run-hook.js': ['./run-custom'], 'start-program.cjs': ['./text-file'], 'device-lease.cjs': ['./winbin'], 'device-leases.js': ['./winbin'], 'phones.js': ['../device-leases'] };
  for (const [k, files] of Object.entries(has)) for (const f of files) {
    const file = path.join(copies[k], f); const src = fs.readFileSync(file, 'utf8'); for (const [, m] of src.matchAll(/(?:require|import)\(\s*['"`]([^'"`$]+)['"`]/g)) { if (/^(node:|fs$|path$)/.test(m) || FINE[f]?.includes(m)) continue; assert(m.startsWith('./') && [m, `${m}.js`].some((x) => fs.existsSync(path.join(copies[k], x))), `${k}: ${f} loads ${m}, which is not beside it`); }
    if (f === 'wait-events.js') { const r = spawnSync(process.execPath, [file, '0', '1'], { encoding: 'utf8', timeout: 20000 }); assert.equal(r.status, 0, r.stderr); continue; }
    for (const platform of [process.platform, 'win32']) { const r = spawnSync(process.execPath, ['-e', `Object.defineProperty(process, 'platform', { value: ${JSON.stringify(platform)} }); require(${JSON.stringify(file)});`], { encoding: 'utf8', input: '{}', timeout: 20000 }); assert(!/Cannot find module|MODULE_NOT_FOUND/.test(r.stderr), `${k}: ${f} does not start alone (${platform}): ${r.stderr.slice(0, 400)}`); assert.equal(r.status, 0, `${k}: ${f}: ${r.stderr.slice(0, 400)}`); }
  } }
console.log('C3 the phone rules: in every prompt, in the folder with the command, and named in the held tickets file');
// the commands it is told, as they are printed, run in a shell in folders of any name (tests/windows.test.js: PowerShell and Git Bash)
if (process.platform !== 'win32') for (const name of ['QA work', "Dana's shop", 'a "b" $HOME `x` & (c)', "it's $5"]) {
  const d = path.join(T, name, '.testlab', 'coordination'); fs.mkdirSync(d, { recursive: true }); assert(C.prepare(d)); fs.writeFileSync(path.join(d, 'wait-events.js'), coord.WAIT_EVENTS);
  const said = `${coord.coordinatorPrompt({ mode: coord.READY, cwd: path.join(T, name), heldFile: path.join(d, 'held-by-projects.json') })}\n${fs.readFileSync(path.join(d, 'phone-rules.txt'), 'utf8')}`; const sh = (c) => spawnSync('/bin/sh', ['-c', c], { cwd: T, encoding: 'utf8' });
  const wait = said.slice(said.indexOf('run `node ') + 5).split(' <after>')[0]; const w = sh(`${wait} 0 1`); assert(w.status === 0 && !/Cannot find module/.test(w.stderr), `${wait}: ${w.stderr}`);
  const upTo = (end) => { const at = said.indexOf(` ${end}\``); return said.slice(said.lastIndexOf('`node ', at) + 1, at + end.length + 1); }; const st = upTo('status'); const s = sh(st); assert.equal(s.status, 0, `${st}: ${s.stderr}`);
}
console.log('C5 the commands the coordinator is told run as they are printed, whatever its folder is called');
const keys = (tickets) => coord.projectHolds([{ name: 'Web shop', status: { tickets } }]).map((x) => x.key);
assert.deepEqual(keys([{ key: 'SHOP-1', state: 'queued', deferred: { resume: true } }, { key: 'SHOP-2', state: 'queued' }, { key: 'SHOP-3', state: 'needs-you' }, { key: 'SHOP-4', state: 'queued', deferred: { reason: 'x' } }, { key: 'SHOP-5', state: 'removed' }]), ['SHOP-1', 'SHOP-3'], 'a run that continues by itself still has its ticket');
console.log('C4 a ticket whose run was cut off and continues by itself is still held');
console.log('all coordination checks passed');
