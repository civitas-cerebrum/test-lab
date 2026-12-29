// Which files Test Lab hands to the system to open: what is looked at, never what would run. A file is asked about by the
// name it really has (links resolved). Everything else is shown in its folder, whoever asks: a program, a script, an
// installer, a shortcut, a web page, and every kind nobody has thought of. A list of what may, not of what may not.
const path = require('node:path'); const fs = require('node:fs');
const OPENS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'heic', 'avif', 'mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi', 'pdf', 'txt', 'log', 'md', 'json']);
const TEXTS = new Set(['txt', 'log', 'md', 'json']);
function mayOpen(file, platform = process.platform) {
  const name = path.basename(String(file)); const ext = /[^.]\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase(); if (!ext || !OPENS.has(ext)) return false;
  if (platform === 'win32' && name.includes(':')) return false; // (a stream of another file)
  let st; try { st = fs.statSync(file); } catch { return false; }
  // marked as a program, a text can be one whatever its name says (Windows has no such mark; a picture from a stick may carry it)
  return st.isFile() && (platform === 'win32' || !TEXTS.has(ext) || !(st.mode & 0o111));
}
const NOT_OPENED = 'Test Lab opens pictures, videos, PDF and text files only. This one is shown in its folder instead.';
module.exports = { mayOpen, NOT_OPENED, OPENS };
