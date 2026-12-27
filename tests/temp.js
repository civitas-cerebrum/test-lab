// The folders a test makes. Every one of them lies in one folder of the process that asked, and that folder goes when the
// process ends well, or is stopped with Ctrl+C. When it fails the folder stays, and the last line says where it is.
// Only what this process made is ever removed: nothing is looked up by its name, and a folder somebody handed in (T=…) is
// theirs. TEST_LAB_KEEP=1 keeps the folder of a run that passed as well (the screenshots of the window checks).
//   temp('t')          a new folder; asked for the same name again it gives t2, t3, …
//   temp.keep()        this run's folder is its result: it stays
//   temp.first(fn)     on Ctrl+C, before the folder goes: end what still writes there (may be a promise)
//   temp.always(dir)   a folder this run caused somewhere else, or one nobody wants to look at: it goes also after a failure
//   temp.remove(dir)   true when it is gone. Never throws
'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');

const PATIENCE_MS = 8000; // Windows does not delete what a program that is just ending still has open
let root = null; let kept = process.env.TEST_LAB_KEEP === '1'; let stopped = false; const firsts = []; const always = new Set();
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const say = (s) => { try { fs.writeSync(2, `${s}\n`); } catch { /* nobody listens any more */ } };
function remove(dir, patience = PATIENCE_MS) {
  for (const end = Date.now() + patience; ;) {
    let why; try { fs.rmSync(dir, { recursive: true, force: true }); if (!fs.existsSync(dir)) return true; why = 'something was written there again'; } catch (err) { why = err.code ?? err.message; }
    if (Date.now() >= end) { say(`(${dir} could not be removed: ${why})`); return false; }
    nap(200);
  }
}
function atEnd(code) {
  for (const dir of always) remove(dir);
  if (stopped || (code === 0 && !kept)) { try { process.chdir(os.tmpdir()); } catch { /* not in there */ } remove(root); } else say(`What this run made is kept in ${root}`);
}
async function stop(code) {
  if (stopped) return; stopped = true; const late = new Promise((r) => { setTimeout(r, PATIENCE_MS); });
  await Promise.race([Promise.allSettled(firsts.map(async (fn) => fn())), late]); process.exit(code);
}
function temp(name = 't') {
  if (!root) {
    root = fs.mkdtempSync(path.join(os.tmpdir(), `testlab-${path.basename(process.argv[1] ?? 'run').replace(/(\.test)?\.m?js$/, '')}-`));
    process.on('exit', atEnd); for (const [s, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129], ...(process.platform === 'win32' ? [['SIGBREAK', 130]] : [])]) process.on(s, () => { stop(code); });
  }
  for (let n = 1; ; n += 1) { const dir = path.join(root, n === 1 ? name : `${name}${n}`); try { fs.mkdirSync(dir); return dir; } catch (err) { if (err.code !== 'EEXIST') throw err; } }
}
module.exports = Object.assign(temp, { keep: () => { kept = true; }, first: (fn) => { firsts.push(fn); }, always: (dir) => { always.add(dir); }, remove, stopping: () => stopped });
