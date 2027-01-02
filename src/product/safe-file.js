// One of Test Lab's own data files (JSON). It is never written over when it could not be read: a file that is damaged,
// empty, of the wrong shape or not readable is put aside under a dated name, and the last good copy (kept beside it after
// every good write) takes its place. Whoever listens (heard) is told what happened, so that nothing goes on by itself on
// a record that may be old or gone; once for each damage, and only when everything is settled, so it may read again. A copy
// that is damaged too is put aside as well. A file that is sound but for some of its records (sift) is kept aside whole; those
// records come from the last good copy, or are left out, and that is told too. It never takes the place of the good copy. A file that cannot even be put aside is left alone: it is read-only until it can.
'use strict';
const fs = require('node:fs'); const path = require('node:path');

// A virus scanner or a backup can hold a file for a moment (Windows then refuses to read it or to put the new one in its
// place): tried again for a quarter of a second.
const HELD = ['EPERM', 'EACCES', 'EBUSY']; const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const patient = (fn) => { for (let i = 0; ; i += 1) { try { return fn(); } catch (err) { if (i >= 10 || !HELD.includes(err.code)) throw err; pause(25); } } };
// On the disk itself before it takes the place of what was there (flush), the file first and its copy after it: a power cut
// can cost the last save, never both. (A disk that cannot be told to: written as before.)
const toDisk = (tmp, text, mode) => { const o = { ...(mode ? { mode } : {}) }; try { fs.writeFileSync(tmp, text, { ...o, flush: true }); } catch (err) { if (!['EINVAL', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'].includes(err.code)) throw err; fs.writeFileSync(tmp, text, o); } };
const plain = (j) => !!j && typeof j === 'object' && !Array.isArray(j);
const frozen = (x) => { if (x && typeof x === 'object' && !Object.isFrozen(x)) { Object.freeze(x); for (const k in x) frozen(x[k]); } return x; };
const stamp = () => new Date().toISOString().replace(/\.\d+Z$/, '').replace(/[:T]/g, '-');

// what: the file in plain words. ok(j): whether this is the file's shape. space: how it is laid out.
// read(): the content, null when there is none, a copy of its own for each caller. view(): the same for looking only: one
// frozen object for all, taken from the file again when that is another one than before (its time, size or number). write(j). heard(fn): fn({ what, file, restored, copyAt, aside, stuck }).
// sift(j): { j: the content without its odd records, odd: [{ name, field }] }, or null when all are sound; mend(j, copy, odd):
// { j, back: [names] }, with those the copy has.
function createSafeFile({ file, what, ok = plain, mode, space = 0, sift = () => null, mend = (j) => ({ j, back: [] }) }) {
  const bak = `${file}.bak`; let last = null; let copied = false; let stuck = null; let blind = false; const queue = []; let listener = null; let telling = false;
  let lost = false; // it was told that nothing good is left, and nothing good was read or written since
  let noCopy = false; // the copy is damaged and could not be put aside: there is none until the next good write
  const good = (text) => { try { const j = JSON.parse(text); return ok(j) ? j : null; } catch { return null; } };
  const put = (to, text) => { const tmp = `${to}.${process.pid}.tmp`; patient(() => toDisk(tmp, text, mode)); patient(() => fs.renameSync(tmp, to)); };
  // a long file is copied from the one just written, which the system does without moving its content again (megabytes, at every save).
  // The app does not wait until that copy is on the disk itself: the file is, at every save, before it takes its place, so a power cut costs the copy at most
  const twin = () => { const tmp = `${bak}.${process.pid}.tmp`; try { fs.copyFileSync(file, tmp, fs.constants.COPYFILE_FICLONE); fs.renameSync(tmp, bak); } catch { return false; } try { const fd = fs.openSync(bak, 'r+'); fs.fsync(fd, () => fs.close(fd, () => {})); } catch { /* the system writes it in its own time */ } return true; };
  const copy = (text) => { try { if (text.length < 200_000 || !twin()) put(bak, text); copied = true; noCopy = false; } catch { /* the file itself is fine; the next write tries again */ } };
  // one at a time: what a listener's own reading finds is told after it
  const deliver = () => { if (!listener || telling) return; telling = true; try { while (queue.length) { const e = queue.shift(); try { listener(e); } catch (err) { console.error(what, err.message); } } } finally { telling = false; } };
  const tell = (x) => { queue.push({ what, file, ...x }); deliver(); };
  const asideName = (f) => { for (let i = 1; ; i += 1) { const to = `${f}.broken-${stamp()}${i > 1 ? `-${i}` : ''}`; if (!fs.existsSync(to)) return to; } };
  const keepAside = (f) => { const to = asideName(f); patient(() => fs.copyFileSync(f, to)); return path.basename(to); };
  // the last good copy, without what is odd in it (an earlier version could save such a one as good)
  const copyNow = () => { try { const j = good(fs.readFileSync(bak, 'utf8')); return j && (sift(j)?.j ?? j); } catch { return null; } };
  // some records are odd: the file is kept aside as it is before anything is written in its place
  function mended(j, found) {
    let aside = null; const m = mend(found.j, copyNow(), found.odd); const text = JSON.stringify(m.j, null, space);
    try { aside = keepAside(file); } catch (err) { last = text; same = null; if (!stuck) { stuck = err.code ?? 'error'; tell({ stuck, restored: false, aside: null }); } return m.j; } // (nothing is written over it until it can be kept)
    last = text; stuck = null; blind = false; lost = false; let at = null; try { at = fs.statSync(bak).mtime.toISOString(); } catch { /* there is none */ }
    try { put(file, text); same = markOf(); copy(text); } catch { same = null; } // (it is in memory, the odd one is kept aside; the next write tries again)
    tell({ odd: found.odd.map((x) => ({ ...x, back: m.back.includes(x.name) })), restored: m.back.length > 0, copyAt: at, aside }); return good(text);
  }
  function fromCopy() {
    if (noCopy) return null; let text;
    try { text = patient(() => fs.readFileSync(bak, 'utf8')); } catch (err) { if (err.code === 'ENOENT') return null; text = null; }
    const kept = text != null ? good(text) : null; const odd = kept && sift(kept); if (odd) { try { keepAside(bak); } catch { /* it is only the copy */ } text = JSON.stringify(odd.j, null, space); }
    if (kept) { let at = null; try { at = fs.statSync(bak).mtime.toISOString(); } catch { /* gone again */ } return { text, at, odd: odd?.odd ?? [] }; }
    try { patient(() => fs.renameSync(bak, asideName(bak))); } catch { noCopy = true; }
    return null;
  }
  function recover(gone) {
    let aside = null;
    if (!gone) {
      aside = asideName(file);
      try { patient(() => fs.renameSync(file, aside)); } catch (err) { if (!stuck) { stuck = err.code ?? 'error'; tell({ stuck, restored: false, aside: null }); } return last ? good(last) : null; }
    }
    let text = last; let copyAt = null; let odd = []; if (text == null) { const c = fromCopy(); text = c?.text ?? null; copyAt = c?.at ?? null; odd = c?.odd ?? []; }
    const quiet = (gone && last != null) || (text == null && lost); stuck = null; lost = text == null;
    if (text != null) { last = text; try { put(file, text); } catch { /* it is in memory and in the copy: the next read or write tries again */ } }
    if (!quiet) tell({ restored: text != null, copyAt, aside: aside && path.basename(aside), ...(odd.length ? { out: odd.map((x) => x.name) } : {}) });
    return text == null ? null : good(text);
  }
  // the file as this last read or wrote it: what it holds is known, so a save does not read it from the disk first
  let same = null; const markOf = () => { try { const s = fs.statSync(file, { bigint: true }); return `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`; } catch { return null; } };
  function read() {
    const mark = markOf(); if (last != null && mark && mark === same) return good(last); same = null;
    let text;
    try { text = patient(() => fs.readFileSync(file, 'utf8')); } catch (err) {
      if (err.code === 'ENOENT') { blind = false; if (!noCopy && fs.existsSync(bak)) return recover(true); last = null; return null; }
      if (last != null) { blind = true; return good(last); } // held for longer than a moment: as it was last read
      return recover(false);
    }
    const j = good(text); if (!j) return recover(false);
    const found = sift(j); if (found) return mended(j, found);
    last = text; stuck = null; blind = false; lost = false; if (!copied) copy(text); same = copied ? mark : null; return j;
  }
  let seen = null; // { mark, j }: what view() gave last, and the file it was read from
  function view() {
    const mark = markOf(); if (seen && mark && seen.mark === mark) return seen.j;
    const j = frozen(read()); seen = j && !stuck && !blind && mark && mark === markOf() ? { mark, j } : null; return j; // (not readable now, put back or changed meanwhile: read again the next time)
  }
  return {
    read, view, stuck: () => stuck,
    // whether what read() gives is all there is: 'held' (it cannot be read now), 'lost' (nothing good was left), or null
    gap: () => { read(); return stuck || blind ? 'held' : lost ? 'lost' : null; },
    write(j) {
      if (stuck) { read(); if (stuck) throw Object.assign(new Error(`Test Lab cannot read ${what} (${stuck}), so nothing is written over it: ${file}`), { code: stuck }); }
      // it could not be read a moment ago, and still cannot: what is there is put aside before anything takes its place
      if (blind) { read(); if (blind) { blind = false; recover(false); if (stuck) { blind = true; throw Object.assign(new Error(`Test Lab cannot read ${what} (${stuck}), so nothing is written over it: ${file}`), { code: stuck }); } } }
      const text = JSON.stringify(j, null, space); if (text === last && copied && same && same === markOf()) return; // (nothing changed, and the file is the one this wrote)
      fs.mkdirSync(path.dirname(file), { recursive: true }); seen = null; put(file, text); last = text; lost = false; same = markOf(); copy(text);
    },
    heard(fn) { listener = fn; deliver(); },
  };
}

// Choices from Settings that their last good copy brought back: the word about it. They are there, so nothing waits for an answer.
const broughtBack = (e) => ({ kind: 'needs-you', always: true, id: `restored:${path.basename(e.file)}:${e.aside ?? ''}:${e.copyAt ?? ''}`, target: { screen: 'settings' }, title: `${e.what[0].toUpperCase()}${e.what.slice(1)} were ${e.aside ? 'damaged' : 'gone'} and are restored`,
  body: `Their last good copy took their place${e.copyAt ? ` (from ${new Date(e.copyAt).toLocaleString()})` : ''}. Look in Settings whether a later choice is missing.${e.aside ? ` The damaged file is kept as ${e.aside}.` : ''}` });

module.exports = { createSafeFile, plain, patient, broughtBack };
