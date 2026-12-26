'use strict';
// A file that parses is not yet a file that holds what it should: a list may hold null, a field may be a list where a
// text belongs. What is read from disk goes through these, so one damaged file costs what it holds and nothing else.
const plain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const obj = (v) => (plain(v) ? v : null);
const objs = (v) => (Array.isArray(v) ? v.filter(plain) : []);
const word = (v) => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : null);
const words = (v) => (Array.isArray(v) ? v.map(word).filter(Boolean) : []);
// a date as text; anything else would break the first comparison with another one
const when = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);
// a text to show, whatever it is
const shown = (v) => (v == null ? null : word(v) ?? JSON.stringify(v));
// only the named fields, as texts, and only the entries that are texts
const wordsOf = (o, names) => Object.fromEntries(names.map((n) => [n, word(o[n])]));
const wordMap = (v) => Object.fromEntries(Object.entries(obj(v) ?? {}).filter(([, x]) => word(x) != null).map(([k, x]) => [k, word(x)]));
// one JSON object from a text, or null
const parsed = (text) => { try { return obj(JSON.parse(text)); } catch { return null; } };

module.exports = { plain, obj, objs, word, words, when, shown, wordsOf, wordMap, parsed };
