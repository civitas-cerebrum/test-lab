// Which files Test Lab hands to the system to open: what is looked at, never what would run. A file is asked about by the
// name it really has (links resolved). Everything else is shown in its folder, whoever asks: a program, a script, an
// installer, a shortcut, a web page, and every kind nobody has thought of. A list of what may, not of what may not.
// Not .csv: a spreadsheet program can work out formulas that stand in one; the preview shows it as text.
const path = require('node:path'); const fs = require('node:fs');
const OPENS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'heic', 'avif', 'mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi', 'pdf', 'txt', 'log', 'md', 'json']);
const TEXTS = new Set(['txt', 'log', 'md', 'json']);
// and it is what its name says, by its first bytes: a Finder alias can have any name and leads to any file. Pictures and
// videos by one of their own marks (one saved under another picture's ending still opens); a text has no NUL, or says UTF-16
const at = (b, i, s) => b.toString('latin1', i, i + s.length) === s;
const MEDIA = (b) => at(b, 0, '\x89PNG') || at(b, 0, '\xff\xd8\xff') || at(b, 0, 'GIF8') || at(b, 0, 'BM') || at(b, 0, 'II*\0') || at(b, 0, 'MM\0*') || at(b, 0, 'II+\0') || at(b, 0, 'MM\0+')
  || (at(b, 0, 'RIFF') && (at(b, 8, 'WEBP') || at(b, 8, 'AVI '))) || at(b, 0, '\x1a\x45\xdf\xa3') || ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].some((k) => at(b, 4, k));
// an older alias keeps where it leads beside what is in it (the file's resource fork, on a Mac only)
const leadsAway = (file) => { if (process.platform !== 'darwin') return false; try { return fs.statSync(`${file}/..namedfork/rsrc`).size > 0; } catch (err) { return !['ENOENT', 'ENOTDIR', 'EINVAL', 'ENOTSUP', 'EOPNOTSUPP'].includes(err.code); } };
function isWhatItSays(file, ext) {
  const b = Buffer.alloc(1024); let n; const fd = fs.openSync(file, 'r'); try { n = fs.readSync(fd, b, 0, 1024, 0); } finally { fs.closeSync(fd); } const head = b.subarray(0, n);
  if (at(head, 0, 'book\0\0\0\0mark') || leadsAway(file)) return false; if (!n) return TEXTS.has(ext); // (an empty log is one)
  if (ext === 'pdf') return head.includes('%PDF-'); if (!TEXTS.has(ext)) return MEDIA(head);
  return at(head, 0, '\xff\xfe') || at(head, 0, '\xfe\xff') || !head.includes(0);
}
function mayOpen(file, platform = process.platform) {
  const name = path.basename(String(file)); const ext = /[^.]\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase(); if (!ext || !OPENS.has(ext)) return false;
  if (platform === 'win32' && name.includes(':')) return false; // (a stream of another file)
  let st; try { st = fs.statSync(file); } catch { return false; }
  // marked as a program, a text can be one whatever its name says (Windows has no such mark; a picture from a stick may carry it)
  if (!st.isFile() || (platform !== 'win32' && TEXTS.has(ext) && st.mode & 0o111)) return false;
  try { return isWhatItSays(file, ext); } catch { return false; }
}
const NOT_OPENED = 'Test Lab opens pictures, videos, PDF and text files only. By its name or by what is in it this file is something else, so it is shown in its folder instead.';
module.exports = { mayOpen, NOT_OPENED, OPENS };
