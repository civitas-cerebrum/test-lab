// One of Test Lab's own data files (JSON). It is never written over when it could not be read: a file that is damaged,
// empty, of the wrong shape or not readable is put aside under a dated name, and the last good copy (kept beside it after
// every good write) takes its place. Whoever listens (heard) is told what happened, so that nothing goes on by itself on
// a record that may be old or gone. A file that cannot even be put aside is left alone: it is read-only until it can.
'use strict';
const fs = require('node:fs'); const path = require('node:path');

// A virus scanner or a backup can hold a file for a moment (Windows then refuses to read it or to put the new one in its
// place): tried again for a quarter of a second.
const HELD = ['EPERM', 'EACCES', 'EBUSY']; const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const patient = (fn) => { for (let i = 0; ; i += 1) { try { return fn(); } catch (err) { if (i >= 10 || !HELD.includes(err.code)) throw err; pause(25); } } };
const plain = (j) => !!j && typeof j === 'object' && !Array.isArray(j);
const stamp = () => new Date().toISOString().replace(/\.\d+Z$/, '').replace(/[:T]/g, '-');

// what: the file in plain words. ok(j): whether this is the file's shape. space: how it is laid out.
// read(): the content, null when there is none. write(j). heard(fn): fn({ what, file, restored, copyAt, aside, stuck }).
function createSafeFile({ file, what, ok = plain, mode, space = 0 }) {
  const bak = `${file}.bak`; let last = null; let copied = false; let stuck = null; let blind = false; const queue = []; let listener = null;
  const good = (text) => { try { const j = JSON.parse(text); return ok(j) ? j : null; } catch { return null; } };
  const put = (to, text) => { const tmp = `${to}.${process.pid}.tmp`; patient(() => fs.writeFileSync(tmp, text, mode ? { mode } : undefined)); patient(() => fs.renameSync(tmp, to)); };
  const copy = (text) => { try { put(bak, text); copied = true; } catch { /* the file itself is fine; the next write tries again */ } };
  const tell = (x) => { const e = { what, file, ...x }; if (listener) listener(e); else queue.push(e); };
  function recover(gone) {
    let aside = null;
    if (!gone) {
      for (let i = 1; !aside || fs.existsSync(aside); i += 1) aside = `${file}.broken-${stamp()}${i > 1 ? `-${i}` : ''}`;
      try { patient(() => fs.renameSync(file, aside)); } catch (err) { if (!stuck) { stuck = err.code ?? 'error'; tell({ stuck, restored: false, aside: null }); } return last ? good(last) : null; }
    }
    let text = last; let copyAt = null; if (text == null) { try { text = patient(() => fs.readFileSync(bak, 'utf8')); copyAt = fs.statSync(bak).mtime.toISOString(); } catch { text = null; } if (text != null && !good(text)) text = null; }
    const quiet = gone && last != null; stuck = null;
    if (text != null) { last = text; try { put(file, text); } catch { /* it is in memory and in the copy: the next read or write tries again */ } }
    if (!quiet) tell({ restored: text != null, copyAt, aside: aside && path.basename(aside) });
    return text == null ? null : good(text);
  }
  function read() {
    let text;
    try { text = patient(() => fs.readFileSync(file, 'utf8')); } catch (err) {
      if (err.code === 'ENOENT') { blind = false; if (fs.existsSync(bak)) return recover(true); last = null; return null; }
      if (last != null) { blind = true; return good(last); } // held for longer than a moment: as it was last read
      return recover(false);
    }
    const j = good(text); if (!j) return recover(false);
    last = text; stuck = null; blind = false; if (!copied) copy(text); return j;
  }
  return {
    read, stuck: () => stuck,
    write(j) {
      if (stuck) { read(); if (stuck) throw Object.assign(new Error(`Test Lab cannot read ${what} (${stuck}), so nothing is written over it: ${file}`), { code: stuck }); }
      // it could not be read a moment ago, and still cannot: what is there is put aside before anything takes its place
      if (blind) { read(); if (blind) { blind = false; recover(false); if (stuck) { blind = true; throw Object.assign(new Error(`Test Lab cannot read ${what} (${stuck}), so nothing is written over it: ${file}`), { code: stuck }); } } }
      const text = JSON.stringify(j, null, space); fs.mkdirSync(path.dirname(file), { recursive: true }); put(file, text); last = text; copy(text);
    },
    heard(fn) { listener = fn; for (const e of queue.splice(0)) fn(e); },
  };
}

module.exports = { createSafeFile, plain, patient };
