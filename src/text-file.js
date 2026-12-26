// A text file somebody else wrote: a session, the coordinator, a person. Windows PowerShell and some editors put a byte order
// mark before the text or write it as UTF-16; it is the same text, and JSON.parse takes neither.
const fs = require('node:fs');

function textOf(buf) {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.toString('utf8', 3);
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.toString('utf16le', 2);
  if (buf[0] === 0xfe && buf[1] === 0xff) return Buffer.from(buf.subarray(2, buf.length - (buf.length % 2))).swap16().toString('utf16le');
  return buf.toString('utf8');
}
const readTextFile = (file) => textOf(fs.readFileSync(file));
const readJsonFile = (file) => JSON.parse(readTextFile(file)); // throws like the two calls it stands for

module.exports = { textOf, readTextFile, readJsonFile };
