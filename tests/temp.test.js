// What a test makes goes when it passes, and stays, with its place said, when it fails (tests/temp.js). Every case is a
// process of its own with a temp folder of its own, so what it leaves can be counted. Run: npm test
const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path'); const { spawn } = require('node:child_process');
const temp = require('./temp.js'); const T = fs.realpathSync(temp('t')); const HELPER = path.join(__dirname, 'temp.js'); const WIN = process.platform === 'win32'; let n = 0;
const START = `const temp = require(${JSON.stringify(HELPER)}); const fs = require('fs'); const path = require('path'); const put = (d) => { fs.mkdirSync(path.join(d, 'a', 'b'), { recursive: true }); fs.writeFileSync(path.join(d, 'a', 'b', 'f.txt'), 'x'); return d; };`;
// → { code, err, left: what is in the temp folder afterwards }
const run = (body, { env = {}, neighbour = null, when = null } = {}) => new Promise((done) => {
  const box = path.join(T, `box${n += 1}`); const tmp = path.join(box, 'tmp'); fs.mkdirSync(tmp, { recursive: true }); if (neighbour) fs.mkdirSync(path.join(tmp, neighbour)); const js = path.join(box, 'case.test.js'); fs.writeFileSync(js, `${START}\n${body}`);
  const clean = { ...process.env }; delete clean.TEST_LAB_KEEP; const c = spawn(process.execPath, [js], { env: { ...clean, TMPDIR: tmp, TEMP: tmp, TMP: tmp, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; let err = '';
  c.stdout.on('data', (d) => { out += d; if (when && out.includes('ready')) { when(c); when = null; } }); c.stderr.on('data', (d) => { err += d; });
  c.on('close', (code) => done({ code, err, tmp, left: fs.readdirSync(tmp) }));
});
(async () => {
  { const r = await run("put(temp()); put(temp()); put(temp('other'));"); assert.deepEqual([r.code, r.left, r.err], [0, [], ''], JSON.stringify(r)); const e = await run('put(temp()); setInterval(() => {}, 1000); process.exit(0);'); assert.deepEqual([e.code, e.left], [0, []]); }
  console.log('t1 a test that passes leaves nothing, also one that ends itself');
  for (const [how, body] of [['an error nobody caught', "put(temp()); put(temp('other')); throw new Error('no')"], ['a check that failed', 'put(temp()); (async () => { throw new Error("no"); })().catch(() => process.exit(1));'], ['an exit code', 'put(temp()); process.exitCode = 3;']]) {
    const r = await run(body); assert(r.code > 0, how); assert.equal(r.left.length, 1, `${how}: one folder, whatever it made: ${r.left}`); assert.match(r.left[0], /^testlab-case-/, 'named after its test'); assert(r.err.includes(`kept in ${path.join(r.tmp, r.left[0])}`), `${how}: ${r.err}`); assert(fs.existsSync(path.join(r.tmp, r.left[0], 't', 'a', 'b', 'f.txt')));
  }
  { const r = await run("const d = temp(); put(d); fs.mkdirSync(path.join(d, 'big')); const e = path.join(require('os').tmpdir(), 'elsewhere'); fs.mkdirSync(e); temp.always(path.join(d, 'big')); temp.always(e); process.exitCode = 1;"); assert.equal(r.left.length, 1, r.left.join()); assert.deepEqual(fs.readdirSync(path.join(r.tmp, r.left[0], 't')), ['a'], 'what nobody wants to look at goes'); }
  console.log('t2 one that fails keeps its one folder and says where it is');
  { const r = await run(`put(temp()); put(${JSON.stringify(path.join(T, 'theirs'))});`, { neighbour: 'testlab-case-aB3xYz' }); assert.deepEqual([r.code, r.left], [0, ['testlab-case-aB3xYz']], 'only what this run made'); assert(fs.existsSync(path.join(T, 'theirs', 'a')));
    const k = await run('put(temp());', { env: { TEST_LAB_KEEP: '1' } }); assert(k.code === 0 && k.left.length === 1 && /kept in/.test(k.err)); const k2 = await run('temp.keep(); put(temp());'); assert(k2.code === 0 && k2.left.length === 1 && /kept in/.test(k2.err)); }
  console.log('t3 another run\'s folder with the same kind of name is left alone; a run can be told to keep its own');
  { // Windows: a file somebody still has open cannot be deleted. Held for a moment, then for good
    const held = (ms) => `const real = fs.rmSync; const t0 = Date.now(); fs.rmSync = (...a) => { if (Date.now() - t0 < ${ms}) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }); return real(...a); }; put(temp());`;
    const r = await run(held(900)); assert.deepEqual([r.code, r.left, r.err], [0, [], '']); const f = await run(held(1e9)); assert.equal(f.code, 0, 'a passing test stays one that passed'); assert.equal(f.left.length, 1); assert.match(f.err, /could not be removed: EBUSY/);
    if (WIN) { const real = await run("const d = put(temp()); require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 2500)'], { cwd: d, stdio: 'ignore', detached: true }).unref(); setTimeout(() => {}, 300);"); assert.deepEqual([real.code, real.left], [0, []], `a program that still runs in it: ${real.err}`); } }
  console.log('t4 a file still in use is tried again for a while, and never fails a test that passed');
  { // Ctrl+C. Windows has no way to send it to one process, so there the process gets the event itself
    const body = (more = '') => `put(temp()); ${more} setInterval(() => {}, 1000); process.stdout.write('ready'); ${WIN ? "setTimeout(() => process.emit('SIGINT'), 200);" : ''}`; const when = WIN ? null : (c) => c.kill('SIGINT');
    const r = await run(body(), { when }); assert.deepEqual([r.code, r.left], [130, []], JSON.stringify(r));
    const w = await run(body(`const c = require('child_process').spawn(process.execPath, ['-e', 'const fs = require("fs"); process.on("SIGINT", () => {}); setInterval(() => { fs.mkdirSync("w", { recursive: true }); fs.writeFileSync("w/" + Date.now(), "x"); }, 2)'], { cwd: temp('w'), stdio: 'ignore' }); temp.first(() => new Promise((r) => { c.once('exit', r); c.kill('SIGKILL'); }));`), { when }); assert.deepEqual([w.code, w.left], [130, []], `what still writes there is ended first: ${JSON.stringify(w)}`); }
  console.log('t5 Ctrl+C removes it too, after what still writes there was ended');
  { // the one place that makes such folders: one made past it would be left behind again
    const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : /\.m?js$/.test(e.name) ? [path.join(d, e.name)] : [])); const hooks = path.join(__dirname, '..', '.claude', 'hooks');
    const past = [...files(__dirname), ...(fs.existsSync(hooks) ? files(hooks) : [])].filter((f) => ![HELPER, __filename].includes(f) && /mkdtemp(Sync)?\([^;]*tmpdir\(\)/.test(fs.readFileSync(f, 'utf8'))); assert(!past.length, `makes a folder in the temp folder without tests/temp.js: ${past.join(', ')}`); }
  console.log('t6 no test makes a folder in the temp folder past tests/temp.js');
  console.log('all temp-folder checks passed');
})().catch((e) => { console.error('FAILED', e.stack ?? e); process.exit(1); });
