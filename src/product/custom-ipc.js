// The calls behind Settings → Project → "Advanced: plugins and checks". One part is saved at a time, checked here in the
// main process; the window only shows what is refused and why. A command is confirmed by its fingerprint: the window
// can say yes to what is stored and was shown, never to something of its own.
const fs = require('node:fs');
const { shape, withPart, customProblems, PARTS, COMMANDS, NOTHING, minutesLeft } = require('./custom');

function setupCustom({ ipcMain, P, projects, pub, approvals, audit = null, reveal = () => {}, before = () => {}, onSaved = () => {}, checks = {}, more = () => ({}) }) {
  const info = (pid) => {
    const p = projects.get(pid); const c = shape(p.custom ?? {});
    const wrong = {}; for (const x of p.custom ? customProblems(c) : []) wrong[x.part] ??= x.text; // what stands in the file and could not be saved here: no run starts with it (team.js)
    return { custom: c, plain: NOTHING, wrong, used: !!p.custom, neverRuns: minutesLeft(c.admission.blackouts) < 60, open: p.customOpen ?? null, commands: approvals.states(p), values: Object.fromEntries(Object.entries(COMMANDS).map(([id, k]) => [id, k.values])), ...more(p, c) };
  };
  ipcMain.handle('studio-custom-info', P((pid) => ({ ok: true, ...info(pid) })));
  ipcMain.handle('studio-save-custom', P(async (pid, part, value) => {
    if (!PARTS.includes(part)) return { ok: false, error: 'No such setting' };
    const p = projects.get(pid); const custom = withPart(p.custom, part, value);
    const bad = customProblems(shape(custom)).filter((x) => x.part === part); if (bad.length) return { ok: false, error: bad[0].text };
    // what can only be seen on this computer (a folder that is not there) is refused here, not when any other setting is saved
    const why = await checks[part]?.(p, shape(custom)); if (why) return { ok: false, error: why };
    before(p); const r = projects.save({ ...projects.get(pid), custom }, { rules: true }); if (!r.ok) return { ok: false, error: (r.problems ?? []).join(' ') || r.error };
    onSaved(pid, part);
    return { ok: true, project: pub(r.project), ...info(pid) };
  }));
  // rules changed outside Test Lab: the person saw them (hash) and keeps them, or goes back to the confirmed ones
  ipcMain.handle('studio-settle-rules', P((pid, hash, keep) => { before(projects.get(pid)); const r = projects.settleRules(pid, String(hash), keep === true); if (r.ok) onSaved(pid, 'rules'); return { ...r, project: pub(projects.get(pid)), ...info(pid) }; }));
  ipcMain.handle('studio-confirm-command', P((pid, id, hash) => { const r = approvals.confirm(projects.get(pid), String(id), String(hash)); if (r.ok) onSaved(pid, String(id)); return { ...r, ...info(pid) }; }));
  ipcMain.handle('studio-forget-command', P((pid, id) => { approvals.forget(pid, String(id)); return { ok: true, ...info(pid) }; }));
  ipcMain.handle('studio-audit', P((pid) => ({ ok: true, entries: audit?.tail(pid, 200) ?? [] })));
  // the file's place comes from here, never from the window
  ipcMain.handle('studio-audit-reveal', P((pid) => { const f = audit?.file(pid); if (!f || !fs.existsSync(f)) return { ok: false, error: 'Nothing has been noted yet' }; reveal(f); return { ok: true }; }));
  return { info };
}
module.exports = { setupCustom };
