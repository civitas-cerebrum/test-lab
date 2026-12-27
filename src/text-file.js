// A text file somebody else wrote: a session, the coordinator, a person. Windows PowerShell and some editors put a byte order
// mark before the text or write it as UTF-16, with or without that mark; it is the same text, and JSON.parse takes neither.
const fs = require('node:fs'); const guard = require('./product/run-hook'); // (which tells UTF-16 apart: the guard is copied out alone, so it is there)

const textOf = (buf) => guard.textOf(buf).replace(/^\uFEFF/, '');
const readTextFile = (file) => textOf(fs.readFileSync(file));
const readJsonFile = (file) => JSON.parse(readTextFile(file)); // throws like the two calls it stands for

// How many bytes at the start of a piece of a UTF-8 file are whole letters: one that the end of the piece cuts through is
// left for the next piece (each half alone would be shown as a broken sign).
function wholeLetters(buf) {
  let i = buf.length - 1; for (let n = 0; i >= 0 && n < 3 && (buf[i] & 0xc0) === 0x80; n += 1) i -= 1;
  if (i < 0) return buf.length; const b = buf[i]; const needs = b >= 0xf0 && b < 0xf8 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1;
  return b < 0xf8 && needs > buf.length - i ? i : buf.length;
}

module.exports = { wholeLetters, textOf, readTextFile, readJsonFile };
