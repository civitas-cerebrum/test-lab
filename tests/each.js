#!/usr/bin/env node
// The files of `npm test`, one after the other, going on after one that fails; the last lines name every one that did.
// For CI, where another look costs a whole run. npm test itself stops at the first.   node tests/each.js
const path = require('node:path'); const { spawnSync } = require('node:child_process');
const APP = path.join(__dirname, '..'); const files = require('../package.json').scripts.test.split('&&').map((x) => /^\s*node (tests\/[\w.-]+\.js)\s*$/.exec(x)?.[1] ?? null);
if (!files.length || files.includes(null)) { console.error('npm test is no longer a plain list of files: read it here too'); process.exit(1); }
const failed = files.filter((f) => { console.log(`\n== ${f}`); return spawnSync(process.execPath, [path.join(APP, f)], { cwd: APP, stdio: 'inherit' }).status !== 0; });
console.log(failed.length ? `\n${failed.length} of ${files.length} files failed: ${failed.join(', ')}` : `\nall ${files.length} files passed`); process.exitCode = failed.length ? 1 : 0;
