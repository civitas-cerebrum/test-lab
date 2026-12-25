#!/usr/bin/env node
// The phone check of a tester session, run by Claude Code before every shell command (the run's settings file names it):
//   node run-phone.js pre <session folder>
// Test Lab copies it into its data folder with phones.js, device.js and device-leases.js, which hold the rule itself.
// It only ever refuses: a command it lets by is decided by Claude Code and the other guards as before.
'use strict';
const fs = require('node:fs');
if (require.main === module) {
  let input = null; try { input = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { /* the first guard says so */ }
  const say = (r) => { process.stdout.write(JSON.stringify(r?.deny ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: r.deny } } : {}), () => process.exit(0)); };
  Promise.resolve().then(() => require('./phones').guard(String(process.argv[3] ?? ''), input)).then(say, (err) => say({ deny: `Test Lab could not check whether this command uses a phone (${String(err.message ?? err).slice(0, 160)}), so it did not run.` }));
}
