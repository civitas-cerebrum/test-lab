// An install that runs Achilles' install script must not see the owner's home: that script registers its folder in Claude
// Code's settings. Throws unless HOME and CLAUDE_CONFIG_DIR both lie in base, read through any link on the way.
const fs = require('node:fs'); const path = require('node:path');
const through = (p) => { try { return fs.realpathSync(p); } catch { const up = path.dirname(p); return up === p ? p : path.join(through(up), path.basename(p)); } };
function ownHome(env, base) {
  for (const k of ['HOME', 'CLAUDE_CONFIG_DIR']) {
    if (!env[k]) throw new Error(`${k} is not set for the install, so it would use the real home`);
    const r = path.relative(through(base), through(env[k])); if (r.startsWith('..') || path.isAbsolute(r)) throw new Error(`${k} of the install (${env[k]}) is outside its own folder: never the real home`);
  }
  return env;
}
module.exports = { ownHome };
