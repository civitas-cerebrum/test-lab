// A folder is only known by its full path. "work/shop" means one folder when Test Lab is started from a terminal there and
// another one, or none, when it is started from the Dock; Windows has two more of the kind: "C:work" (in the folder drive
// C was last used in) and "\work" (on the drive that is in use). None of them is guessed: the person says which one it is.
'use strict';
const path = require('node:path'); const os = require('node:os');
const isFull = (p, P = path) => typeof p === 'string' && P.isAbsolute(p) && (P.sep !== '\\' || /^(?:[a-z]:[\\/]|[\\/]{2}[^\\/])/i.test(p));
const EXAMPLE = { win32: 'C:\\work\\web-shop', darwin: '/Users/you/work/web-shop' }[process.platform] ?? '/home/you/work/web-shop';
const notFull = (p) => `"${String(p).slice(0, 200)}" is not a full path, such as ${EXAMPLE}`;
// A folder as people type it: spaces around it do not count, and ~ is the home folder on every system (~\ on Windows)
function folderOf(typed, home = os.homedir()) {
  const p = String(typed ?? '').trim(); return p === '~' ? home : /^~[\\/]/.test(p) ? path.join(home, ...p.slice(2).split(/[\\/]+/)) : p;
}
module.exports = { isFull, notFull, folderOf };
