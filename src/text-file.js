// A text file somebody else wrote: a session, the coordinator, a person. Windows PowerShell and some editors put a byte order
// mark before the text or write it as UTF-16, with or without that mark; it is the same text, and JSON.parse takes neither.
const fs = require('node:fs'); const guard = require('./product/run-hook'); // (which tells UTF-16 apart: the guard is copied out alone, so it is there)

const textOf = (buf) => guard.textOf(buf).replace(/^\uFEFF/, '');
const readTextFile = (file) => textOf(fs.readFileSync(file));
const readJsonFile = (file) => JSON.parse(readTextFile(file)); // throws like the two calls it stands for

module.exports = { textOf, readTextFile, readJsonFile };
