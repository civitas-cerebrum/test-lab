// Whether this launch may start at all. A test launch (window checks, live tests) must bring its own data folder
// (TEST_LAB_USERDATA): one that sets part of a test setup without it would run on the owner's own projects, state and
// keychain, next to their running Test Lab. The window checks' copy of the app (bundle id ...windowcheck) never runs
// on the owner's data. A packaged app ignores test variables, so they cannot do this to it.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const TEST_VARS = ['TEST_LAB_HARNESS', 'TEST_LAB_ENGINE', 'TEST_LAB_CLAUDE_BIN', 'TEST_LAB_SESSIONS_HOME', 'TEST_LAB_JIRA_BASE', 'TEST_LAB_GITHUB_BASE', 'TEST_LAB_CLAUDE_CONFIG', 'TEST_LAB_COORD_CASE', 'TEST_LAB_SHOTS', 'TEST_LAB_ASSISTANT_BIN', 'TEST_LAB_LETS_CODE_BIN', 'TEST_LAB_NPM_REGISTRY', 'TEST_LAB_PIPELINE_NAME', 'TEST_LAB_HEALTH_MS', 'TEST_LAB_COORDINATOR_JOB', 'TEST_LAB_NOTIFY_FAIL'];

function startRefusal({ env, packaged, bundleId = null }) {
  if (packaged || env.TEST_LAB_USERDATA) return null;
  const set = TEST_VARS.filter((v) => env[v]);
  if (set.length) return `this launch sets ${set.join(', ')} but not TEST_LAB_USERDATA, so it would run on your own Test Lab data. Test launches need their own data folder; Test Lab did not start.`;
  if (/\.windowcheck$/.test(bundleId ?? '')) return 'this is a window-check copy of Test Lab, which runs only with its own data folder (TEST_LAB_USERDATA). Test Lab did not start.';
  return null;
}
// The bundle id of the app this process runs from (macOS), read from its Info.plist
function bundleIdOf(execPath) {
  const i = execPath.indexOf('.app/Contents/');
  if (i < 0) return null;
  try { return /<key>CFBundleIdentifier<\/key>\s*<string>([^<]*)<\/string>/.exec(fs.readFileSync(path.join(execPath.slice(0, i + 4), 'Contents', 'Info.plist'), 'utf8'))?.[1] ?? null; } catch { return null; }
}

module.exports = { startRefusal, bundleIdOf, TEST_VARS };
