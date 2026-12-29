// A small file with choices the person made in Settings (JSON). A damaged one is put aside and its last good copy takes its
// place (src/product/safe-file.js). Is there none, the choices are gone: that is kept in the new file (lost) until the
// person chooses again, so that Settings can say it, also after a restart. One that is there and cannot be read now
// counts as it was last read, and nothing is written over it. restored(e): told when the copy took its place.
'use strict';
const fs = require('node:fs');
const { createSafeFile, plain } = require('./product/safe-file');

// what: the file in plain words. note(): what the person has to know about it, or null. write(patch): throws when it cannot be saved.
function createChoices({ file, what, ok = () => true, restored = () => {} }) {
  const safe = createSafeFile({ file, what, space: 2, ok: (j) => plain(j) && ok(j) }); let last = null; let lost = null;
  safe.heard((e) => { if (e.restored) restored(e); else lost = e.aside ?? file; });
  const held = () => { try { fs.readFileSync(file); return null; } catch (err) { return err.code === 'ENOENT' ? null : err.code ?? 'error'; } };
  const read = () => {
    if (held()) return last ?? {};
    let j = null; try { j = safe.read(); } catch { /* as if there were none */ }
    if (!j && lost) { j = { lost }; try { safe.write(j); } catch { /* it is said for as long as Test Lab runs */ return last = j; } }
    lost = null; if (!j && last?.lost) return last; last = j; return j ?? {};
  };
  return {
    read,
    note() { const no = held(); if (no) return last ? null : `${what} cannot be read (${no}): ${file}`; const l = read().lost; return typeof l === 'string' ? `${what} were damaged${l === file ? '' : ` (kept as ${l})`}, so your choices are gone` : null; },
    write(patch) {
      const no = held(); if (no) throw new Error(`Your choices could not be read (${no}), so nothing was saved: ${file}`);
      const { lost: _, ...kept } = read(); const next = { ...kept, ...patch };
      try { safe.write(next); } catch (err) { throw new Error(`${file} cannot be written (${err.code ?? err.message})`); } last = next; return next;
    },
  };
}
module.exports = { createChoices };
