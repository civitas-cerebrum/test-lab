// The commands of a team that a person on this computer said yes to. A project file can be edited outside Test Lab, or
// come from someone else, so a command in it is only run once the person has seen exactly what it is (the program, every
// argument, the folder) and agreed. What was agreed to is kept here, in Test Lab's own data folder, never in the
// project file: { [project]: { [command]: { hash, argv, cwd, at } } }. Another program, argument or folder is another
// hash, and asks again. The same yes is kept in the seal (the keychain-backed vault): a line written into this file by
// another program is no yes, and neither is one from before there was a seal. What a script does when it is started is not covered: only its name and arguments are.
const { createSafeFile } = require('./safe-file'); const { createSealed, REFUSED } = require('./seal'); const path = require('node:path'); const crypto = require('node:crypto');
const { COMMANDS, customOf, partOf } = require('./custom');

// The command as it would be started: the project folder stands in for an empty one.
function commandOf(project, id) {
  const c = customOf(project); const k = COMMANDS[id]; const x = c && k ? partOf(c, k.part) : null;
  if (!x?.argv.length) return null;
  const cwd = x.cwd || project.repo;
  return { id, name: k.name, when: k.when, values: k.values, argv: x.argv, cwd, timeoutSec: x.timeoutSec, deferCode: x.deferCode, hash: crypto.createHash('sha256').update(JSON.stringify([x.argv, path.resolve(cwd)])).digest('hex') };
}

// seal: { get(project), set(project, text), delete(project) }; without one the file is taken
function createApprovals({ file, seal = null }) {
  const store = createSafeFile({ file, what: "the commands you said yes to", space: 2 }); const read = () => store.read() ?? {}; const write = (all) => store.write(all);
  const kept = seal && createSealed(seal, (x, pid) => (x?.project === pid && x.commands && typeof x.commands === 'object' ? x.commands : null)); // project -> { command: hash }, read from the seal once
  const sealed = (pid) => kept.read(pid).value ?? {};
  const setSealed = (pid, commands) => { if (!seal) return; if (Object.keys(commands).length) seal.set(pid, JSON.stringify({ project: pid, commands })); else seal.delete(pid); kept.put(pid, commands); };
  // null: no such command. Otherwise the command, and whether it may run: the file and the seal both say yes to exactly
  // this one, and the rules it stands in are the person's. unsealed: only the file says yes. unread: the keychain does not
  // give the seal now, so it is no yes at the moment.
  const state = (project, id) => { const c = commandOf(project, id); if (!c) return null; const a = read()[project.id]?.[id]; const said = a?.hash === c.hash; const ours = said && (!seal || sealed(project.id)[id] === c.hash); const yes = ours && !project.customOpen; return { ...c, confirmed: yes, at: yes ? a.at : null, changed: !!a && !said, ...((no) => ({ unsealed: said && !ours && !no, unread: said && !ours && no }))(!!seal && said && !ours && kept.read(project.id).refused) }; };
  return {
    state, heard: store.heard,
    states: (project) => Object.fromEntries(Object.keys(COMMANDS).map((id) => [id, state(project, id)])),
    // `hash` is what the person was shown: when the stored command is another one by now, nothing is confirmed
    confirm(project, id, hash) {
      const c = commandOf(project, id); if (!c) return { ok: false, error: 'There is no such command any more.' };
      if (c.hash !== hash) return { ok: false, error: 'The command changed since it was shown. Read it again.' };
      if (project.customOpen) return { ok: false, error: "Look at your team's rules first: they were changed outside Test Lab." };
      if (seal) { kept.fresh(project.id); if (!kept.replaceable(project.id)) return { ok: false, error: `Your yes could not be kept safely, so the command does not run: ${REFUSED}.` }; }
      try { setSealed(project.id, { ...(seal ? sealed(project.id) : {}), [id]: c.hash }); } catch (err) { return { ok: false, error: `Your yes could not be kept safely, so the command does not run: ${err.message}` }; }
      const all = read(); (all[project.id] ??= {})[id] = { hash: c.hash, argv: c.argv, cwd: c.cwd, at: new Date().toISOString() }; write(all); return { ok: true };
    },
    forget(pid, id) { try { if (seal && !kept.fresh(pid).refused) { const { [id]: _gone, ...rest } = sealed(pid); setSealed(pid, rest); } } catch { /* the file alone holds it off */ } const all = read(); if (all[pid]) { delete all[pid][id]; if (!Object.keys(all[pid]).length) delete all[pid]; write(all); } return { ok: true }; },
    forgetProject(pid) { try { if (seal) setSealed(pid, {}); } catch { /* no keychain */ } const all = read(); if (all[pid]) { delete all[pid]; write(all); } },
  };
}
module.exports = { createApprovals, commandOf };
