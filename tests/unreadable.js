// Makes a file unreadable for real, on macOS, Linux and Windows (where chmod does nothing); returns how to undo it.
const fs = require('node:fs'); const { execFileSync } = require('node:child_process');
const EVERYONE = '*S-1-1-0';
module.exports = (file) => {
  const win = process.platform === 'win32'; const acl = (...a) => execFileSync('icacls', [file, ...a], { stdio: 'pipe' });
  if (win) acl('/deny', `${EVERYONE}:(R)`); else fs.chmodSync(file, 0);
  const undo = () => { if (win) acl('/remove:d', EVERYONE); else fs.chmodSync(file, 0o600); };
  let open = true; try { fs.readFileSync(file); } catch { open = false; }
  if (open) { undo(); throw new Error(`${file} can still be read, so nothing is tested (root?)`); }
  return undo;
};
