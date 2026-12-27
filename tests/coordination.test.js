// What Test Lab writes for the QA coordinator about phones: the rules in its prompt and in the coordination folder, the
// command, and the tickets it leaves alone. Throwaway folders only. Run: npm test
const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path'); const { spawnSync } = require('node:child_process');
const C = require('../src/coordination-files.js'); const coord = require('../src/coordinator.js'); const L = require('../src/device-leases.js');
const temp = require('./temp.js'); const T = fs.realpathSync(temp('t')); const dir = path.join(T, 'ws', '.testlab', 'coordination'); const read = (n) => JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); const heldFile = path.join(dir, 'held-by-projects.json');
for (const mode of [coord.READY, coord.WATCHING]) for (const resume of [false, true]) { const p = coord.coordinatorPrompt({ mode, resume, cwd: path.join(T, 'ws'), heldFile }); for (const w of [path.join(dir, 'device-leases.json'), path.join(dir, 'device-lease.cjs'), 'take <udid>', 'beat <udid> <token>', 'release <udid> <token>', 'hold <udid>', '10 minutes', '"coordinator:<token>"', 'each agent takes']) assert(p.includes(w), `the prompt names ${w}`); assert.match(p, /never use a phone (that )?(somebody|someone) else holds/i); }
assert(C.prepare(dir)); const files = fs.readdirSync(dir).sort(); assert.deepEqual(files, [L.COMMAND, 'phone-rules.txt', 'start-program.cjs'], 'no half-written file left'); assert(fs.readFileSync(path.join(dir, 'phone-rules.txt'), 'utf8').includes('device-lease.cjs')); coord.writeHolds(heldFile, []); assert.match(read('held-by-projects.json').note, /phone-rules\.txt/, 'a coordinator that reads the held tickets finds the rules');
{ const run = (...a) => spawnSync(process.execPath, [path.join(dir, L.COMMAND), ...a], { encoding: 'utf8' }); const got = run('take', 'FAKE0PIXEL01', 'SHOP-9'); assert.equal(got.status, 0, got.stdout); assert.match(L.look(dir, 'FAKE0PIXEL01').text, /QA coordinator \(SHOP-9\)/, 'both sides read the same file'); assert.equal(run('take', 'FAKE0PIXEL01', 'SHOP-8').status, 1); }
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
