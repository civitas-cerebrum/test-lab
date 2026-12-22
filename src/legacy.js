// Names of the terminal QA pipeline the older views read (attach-to-an-existing-loop mode). A computer that has
// such a pipeline names it in ~/.config/test-lab/legacy-local.json ({ "name": "..." }), outside the project; without
// that file (or TEST_LAB_PIPELINE_NAME) the generic name below is used and no such pipeline is found.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// TEST_LAB_CONFIG names another config file (the window checks' own): its folder is then the local folder, so a test
// run never reads the person's names file or loads their legacy-groups.js
const LOCAL_DIR = process.env.TEST_LAB_CONFIG ? path.dirname(process.env.TEST_LAB_CONFIG) : path.join(os.homedir(), '.config', 'test-lab');
let local = {};
try { local = JSON.parse(fs.readFileSync(path.join(LOCAL_DIR, 'legacy-local.json'), 'utf8')); } catch { /* no local pipeline */ }
const NAME = /^[a-z0-9-]{2,40}$/.test(process.env.TEST_LAB_PIPELINE_NAME ?? '') ? process.env.TEST_LAB_PIPELINE_NAME : (local.name ?? 'qa-pipeline');
const PREFIX = NAME.toUpperCase().replace(/-/g, '_');

// Whether this computer has such a pipeline at all: the local names file, a name given in the environment, or its settings file.
const present = !!local.name || !!process.env.TEST_LAB_PIPELINE_NAME || fs.existsSync(path.join(require('node:os').homedir(), '.config', NAME, 'env'));

module.exports = {
  NAME, PREFIX, present, LOCAL_DIR,
  envKey: (k) => `${PREFIX}_${k}`, // e.g. <PREFIX>_WORKSPACE
  scriptPattern: new RegExp(`${NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.mjs\\s+(watch|next)`),
};
