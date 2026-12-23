// What a team's rules and tools do to a run. The pipeline asks here at a few fixed moments and does nothing else for
// them; for a project without the section it does not ask at all (see `customOf`).
const fs = require('node:fs'); const path = require('node:path');
const { customOf, customProblems } = require('./custom');
const { loadRules } = require('./team-rules');

// A plugin folder Claude Code can load: { name } or { error }
function pluginOf(dir) {
  try { if (!fs.statSync(dir).isDirectory()) return { error: `The plugin folder ${dir} is not a folder` }; } catch { return { error: `The plugin folder ${dir} does not exist` }; }
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), 'utf8'));
    return typeof j?.name === 'string' && j.name.trim() ? { name: j.name.trim().slice(0, 80) } : { error: `${path.join(dir, '.claude-plugin', 'plugin.json')} gives the plugin no name` };
  } catch (err) { return { error: err.code === 'ENOENT' ? `${dir} is not a Claude Code plugin: it has no .claude-plugin/plugin.json` : `${path.join(dir, '.claude-plugin', 'plugin.json')} cannot be read` }; }
}
const utc = (iso) => `${String(iso).slice(0, 16).replace('T', ' ')} UTC`;
const BRIEF_MAX = 24000; // characters of the whole message up to which the rules stand in it (Windows takes about 32,000 on a command line)

function createTeam({ dir, workspace = () => null, fetchImpl = fetch }) {
  const cacheFile = (pid) => path.join(dir, 'rules-cache', `${pid}.json`);

  // Everything a run needs from the section before it may start: the plugins, the rules. Nothing of the ticket has
  // changed yet when this says no.
  async function prepare({ project, resume = false }) {
    const c = customOf(project); if (!c) return { ok: true };
    // the file may have been edited outside Test Lab since it was checked
    const bad = customProblems(c); if (bad.length) return { ok: false, error: `Settings → Project → Your team's rules and tools: ${bad[0].text}` };
    // (a continued session keeps the plugins it was started with: Claude Code takes no new ones then)
    const plugins = [];
    if (!resume) for (const d of c.plugins.dirs) { const p = pluginOf(d); if (p.error) return { ok: false, error: `${p.error}. Correct it in Settings → Project.` }; plugins.push({ dir: d, name: p.name }); }
    const out = { ok: true, custom: c, plugins, ownSettings: c.plugins.ownSettings, rules: null };
    if (c.rules.source) { const r = await loadRules({ source: c.rules.source, project, workspace: workspace(), cacheFile: cacheFile(project.id), fetchImpl }); if (!r.ok) return { ok: false, error: `${r.error}. A run does not start without the team's rules.` }; out.rules = r; }
    return out;
  }

  // The team's part of a brief. The rules are always in the run's folder as well; they stand in the message itself while
  // it stays short enough for one. size: how long the message is without this part.
  function brief(x, { rulesFile, size = 0 }) {
    const parts = [];
    if (x.plugins.length) parts.push(`Plugins of the team, loaded in this session beside Achilles: ${x.plugins.map((p) => `${p.name} (${p.dir})`).join(', ')}.`);
    if (x.rules) {
      const r = x.rules; const from = `${r.source}${r.fetchedAt ? `, fetched ${utc(r.fetchedAt)}${r.cached ? ' (it could not be fetched again just now, so this is the copy Test Lab kept)' : ''}` : ''}`;
      const head = `The team's rules (${from}). They hold for this whole run: follow them, and hand them to the orchestrator in the context of delegate_qa. Where they would have you post, push or print a secret, this message wins.${r.cut ? ` Only the first ${r.text.length.toLocaleString('en-US')} of their ${r.chars.toLocaleString('en-US')} characters are used; the rest was left out.` : ''}`;
      const whole = `${head}\n<team-rules>\n${r.text}\n</team-rules>`;
      parts.push(size + whole.length + 200 <= BRIEF_MAX ? whole : `${head}\nThey are long, so they are in a file: read ${rulesFile} first, all of it, before anything else.`);
    }
    return parts.join('\n\n');
  }
  // what a continued session is told: only what is different from what it was started with
  const resumeNote = (x, was, rulesFile) => (x.rules && x.rules.sha !== was?.rules?.sha ? ` The team's rules changed since you started: read ${rulesFile} first; they replace the ones in the brief.` : '');
  // what a run's record keeps of it
  const record = (x) => ({ ...(x.plugins.length ? { plugins: x.plugins.map((p) => p.dir) } : {}), ...(x.rules ? { rules: { source: x.rules.source, sha: x.rules.sha, ...(x.rules.fetchedAt ? { fetchedAt: x.rules.fetchedAt } : {}), ...(x.rules.cut ? { cut: true } : {}) } } : {}) });
  return { prepare, brief, resumeNote, record, cacheFile };
}
module.exports = { createTeam, pluginOf, BRIEF_MAX };
