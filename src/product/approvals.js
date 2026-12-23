// The commands of a team that a person on this computer said yes to. A project file can be edited outside Test Lab, or
// come from someone else, so a command in it is only run once the person has seen exactly what it is (the program, every
// argument, the folder) and agreed. What was agreed to is kept here, in Test Lab's own data folder, never in the
// project file: { [project]: { [command]: { hash, argv, cwd, at } } }. Another program, argument or folder is another
// hash, and asks again. What a script does when it is started is not covered: only its name and arguments are.
const fs = require('node:fs'); const path = require('node:path'); const crypto = require('node:crypto');
const { COMMANDS, customOf, partOf } = require('./custom');

// The command as it would be started: the project folder stands in for an empty one.
function commandOf(project, id) {
  const c = customOf(project); const k = COMMANDS[id]; const x = c && k ? partOf(c, k.part) : null;
  if (!x?.argv.length) return null;
  const cwd = x.cwd || project.repo;
  return { id, name: k.name, when: k.when, values: k.values, argv: x.argv, cwd, timeoutSec: x.timeoutSec, deferCode: x.deferCode, hash: crypto.createHash('sha256').update(JSON.stringify([x.argv, path.resolve(cwd)])).digest('hex') };
}

function createApprovals({ file }) {
  const read = () => { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { return {}; } };
  const write = (all) => { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(all, null, 2)); fs.renameSync(tmp, file); };
  // null: no such command. Otherwise the command, and whether it may run.
  const state = (project, id) => { const c = commandOf(project, id); if (!c) return null; const a = read()[project.id]?.[id]; return { ...c, confirmed: a?.hash === c.hash, at: a?.hash === c.hash ? a.at : null, changed: !!a && a.hash !== c.hash }; };
  return {
    state,
    states: (project) => Object.fromEntries(Object.keys(COMMANDS).map((id) => [id, state(project, id)])),
    // `hash` is what the person was shown: when the stored command is another one by now, nothing is confirmed
    confirm(project, id, hash) {
      const c = commandOf(project, id); if (!c) return { ok: false, error: 'There is no such command any more.' };
      if (c.hash !== hash) return { ok: false, error: 'The command changed since it was shown. Read it again.' };
      const all = read(); (all[project.id] ??= {})[id] = { hash: c.hash, argv: c.argv, cwd: c.cwd, at: new Date().toISOString() }; write(all); return { ok: true };
    },
    forget(pid, id) { const all = read(); if (all[pid]) { delete all[pid][id]; if (!Object.keys(all[pid]).length) delete all[pid]; write(all); } return { ok: true }; },
    forgetProject(pid) { const all = read(); if (all[pid]) { delete all[pid]; write(all); } },
  };
}
module.exports = { createApprovals, commandOf };
