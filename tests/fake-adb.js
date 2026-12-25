// A stand-in for adb in the window checks: `adb devices` lists what the file TEST_LAB_ADB_LIST holds (udid<TAB>state
// lines). It reaches no phone and starts no server.
'use strict';
const fs = require('node:fs'); if (process.argv[2] !== 'devices') process.exit(2);
let list = ''; try { list = fs.readFileSync(process.env.TEST_LAB_ADB_LIST, 'utf8'); } catch { /* none */ }
process.stdout.write(`List of devices attached\n${list}`);
