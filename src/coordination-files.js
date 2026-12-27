// The rules for phones Test Lab shares with the QA coordinator, and the command both use, in <workspace>/.testlab/coordination
// beside the leases (src/device-leases.js). The rules are in the coordinator's prompt; the held tickets file, which a
// coordinator reads before it takes a ticket, names the copy here for one that was running before they existed.
'use strict';
const fs = require('node:fs'); const path = require('node:path');
const { installCommand, FILE, COMMAND } = require('./device-leases'); const { patient } = require('./product/safe-file');

// A path in a command somebody copies into a shell: as one word in sh, Git Bash and PowerShell alike, whatever is in it.
// Between single quotes all three read it as it is. One with an apostrophe goes between double ones (PowerShell takes the
// curly ones for the same), with / on Windows, where it can stand for \\, and only when nothing in it means something there;
// one with both kinds is written for sh and Git Bash (which every run needs on Windows)
const shellWord = (p, win = process.platform === 'win32') => { if (!/['\u2018-\u201b]/.test(p)) return `'${p}'`; const q = win ? p.replace(/\\/g, '/') : p; return /[$`"\\!\u201c-\u201e]/.test(q) ? `'${q.replace(/'/g, "'\\''")}'` : `"${q}"`; };
function putNew(file, body) {
  let was = null; try { was = fs.readFileSync(file, 'utf8'); } catch { /* not yet */ } if (was === body) return false;
  const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, body); patient(() => fs.renameSync(tmp, file)); return true;
}
function rules(dir) {
  const cmd = `node ${shellWord(path.join(dir, COMMAND))}`;
  return [
    `- Phones: one phone, one holder. Test Lab's runs and you share the phones on this computer through ${path.join(dir, FILE)}, keyed by udid: {"<udid>": {"holder": "<project run id>" or "coordinator:<token>", "ticket", "since", "heartbeat"}}. Before anything that touches a phone or emulator (adb, an Appium or wdio session, a device test, also by a subagent), take it; keep the heartbeat while you use it; release it when you are done, also after a failure. Never use a phone somebody else holds: wait, or do work that needs no phone. That goes for your own agents too: each agent takes the phone it uses itself, under its own token, and lets go of no other. A lease ends after 10 minutes without a heartbeat; if yours ended, stop using the phone and take it again first.`,
    `  Use the command, never edit the file: \`${cmd} take <udid> <ticket>\` (exit code 0: it is yours, and it prints a token; 1: refused, with the reason), \`${cmd} beat <udid> <token>\` at least every 5 minutes, \`${cmd} release <udid> <token>\`, \`${cmd} status\` (who has which phone now; look again when you wait for one). When a run of Test Lab lets a phone go, the event "device-released" names it in "udid" (wait-events.js prints it like the others): take the phone then if you wait for it; the owner need not hear of it. Simplest for one command: \`${cmd} hold <udid> <ticket> -- <command>\` takes the phone, keeps the heartbeat, stops the command when the phone is lost, and releases it at the end (no token needed). A file that cannot be read counts as in use: tell the owner, do not repair it by guessing.`,
  ].join('\n');
}
// the command and the rules, beside the leases
function prepare(dir) { try { fs.mkdirSync(dir, { recursive: true }); installCommand(dir); putNew(path.join(dir, 'phone-rules.txt'), `Rules for the QA coordinator, written by Test Lab.\n\n${rules(dir)}\n`); return true; } catch { return false; } }
module.exports = { rules, prepare, shellWord };
