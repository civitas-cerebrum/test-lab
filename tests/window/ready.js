// What a window step needs of the project the studio step made, whatever the step before it did: one that stopped half way (on a
// slow computer) left its run going and its settings changed, and each step after it failed for that alone.
const fs = require('node:fs'); const path = require('node:path');
module.exports = {
  // Before the app starts on this data: no run holds the project's place, and none that was asked for starts by itself
  freePlace(userdata) {
    const root = path.join(userdata, 'projects'); if (!fs.existsSync(root)) return [];
    const freed = []; const at = new Date().toISOString();
    for (const pid of fs.readdirSync(root)) for (const name of ['state.json', 'state.json.bak']) {
      const file = path.join(root, pid, name); let st; try { st = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; } let touched = false;
      for (const t of Object.values(st.tickets ?? {})) {
        if (['running', 'needs-you'].includes(t.state)) { t.state = 'interrupted'; t.error = 'Stopped for the next step of the checks.'; delete t.waiting; for (const r of t.runs ?? []) r.endedAt ??= at; touched = true; if (name === 'state.json') freed.push(t.key); }
        if (t.asked) { delete t.asked; touched = true; }
      }
      if (touched) fs.writeFileSync(file, JSON.stringify(st));
    }
    return freed;
  },
  // In the app: "Done" is among the statuses never touched, as in a new project
  neverDone: (js) => js(`S().savePart({ pid: studio.pid, part: { neverTouch: { name: 'Done', on: true } } }).then(() => loadStudio())`),
};
