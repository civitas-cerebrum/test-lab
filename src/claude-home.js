// Where Claude Code keeps its things: sessions (jobs), transcripts (projects), plugins and its settings file. The one place
// that knows: CLAUDE_CONFIG_DIR moves all of it, and a session looked for in ~/.claude then shows no activity, no cost, and
// never meets its limit.
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');

const claudeDir = (home = os.homedir(), { env = process.env, P = path } = {}) => env.CLAUDE_CONFIG_DIR || P.join(home, '.claude');
const claudeConfigFile = () => path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json');
const jobDir = (job, home) => path.join(claudeDir(home), 'jobs', job);

// Claude Code names a project's folder after the real path of the folder it runs in, so a path reached another way
// (/var for /private/var on macOS, a junction, a short or differently cased name on Windows) must give the same folder,
// or the transcript is looked for where it is not and the run shows no activity, no cost and never meets its limit.
const realFolder = (p) => { try { return fs.realpathSync.native(String(p)); } catch { return path.resolve(String(p)); } };
// (the real path first; when no such folder is there and one named after the path as it was given is, that one: a
// Claude Code that names the folder after its working directory as started, a Windows short name say, is still found)
const projectDir = (cwd, home) => {
  const at = (p) => path.join(claudeDir(home), 'projects', String(p).replace(/[^A-Za-z0-9]/g, '-'));
  const real = at(realFolder(cwd)); if (fs.existsSync(real)) return real;
  const given = at(path.resolve(String(cwd))); return given !== real && fs.existsSync(given) ? given : real;
};

module.exports = { claudeDir, claudeConfigFile, jobDir, projectDir, realFolder };
