// What a step that hangs was doing, for the runner to print before it ends it: how long the main process has been
// silent and what it did last, and on Windows, where its debugger is installed,
// what each of its threads waits for.
'use strict';
const fs = require('node:fs'); const { spawnSync } = require('node:child_process');
const run = (file, args, ms) => { const r = spawnSync(file, args, { encoding: 'utf8', timeout: ms, windowsHide: true, maxBuffer: 32e6 }); return r.stdout ?? ''; };
function threads(pid) {
  const cdb = ['C:\\Program Files (x86)\\Windows Kits\\10\\Debuggers\\x64\\cdb.exe'].find((f) => fs.existsSync(f)); if (!cdb) return [];
  // only the frames: which system call each thread sits in, and which module called it
  return run(cdb, ['-p', String(pid), '-pv', '-c', '~*k 14;qd'], 90_000).split('\n').map((l) => l.trim()).filter((l) => /^[.#]?\s*\d+\s+Id:|^[0-9a-f`]{8,}\s+[0-9a-f`]{8,}\s|^[0-9a-f]{2}\s+[0-9a-f`]{8,}/.test(l)).map((l) => l.replace(/^([0-9a-f]{2}\s+)?[0-9a-f`]{8,}\s+[0-9a-f`]{8,}\s+/, '    '));
}
// the lines for the runner (the programs still alive are listed by tests/window.js, stillThere)
function report(pid, beatFile) {
  let b = null; try { b = JSON.parse(fs.readFileSync(beatFile, 'utf8')); } catch { /* it never got that far */ }
  const old = b ? Math.round((Date.now() - b.at) / 1000) : null; const alive = b && old <= 5;
  const say = [!b ? 'the main process never said that it runs' : `the main process ${alive ? 'is alive' : `has been silent for ${old} s`}; last: ${b.phase}; ${b.page}`];
  if (process.platform === 'win32' && !alive) { const t = threads(pid); say.push(t.length ? 'its threads:' : 'its threads: no debugger here'); say.push(...t.slice(0, 500)); }
  return say.map((l) => `[h] hang: ${l}`);
}
module.exports = { report };
