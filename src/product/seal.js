// What a person confirmed, read from its seal (the keychain-backed vault) once and kept. A keychain that is locked or
// refuses gives nothing: that counts as not confirmed, but it is no answer about what was confirmed. So it is not kept as
// one: it is asked for again when the vault gives something else once more, after a minute, and whenever the person
// changes it (fresh).
// seal: { get(id) } and, where there are such, has(id), turn() (another number: the keychain answers again) and works().
'use strict';
const AGAIN_MS = 60_000;
// parse(json, id): the value, or null when it is no confirmation for this id
function createSealed(seal, parse, { clock = Date.now } = {}) {
  const kept = new Map(); const turn = () => seal.turn?.() ?? 0;
  // { value, refused }
  function read(id) {
    const was = kept.get(id); if (was && (!was.refused || (was.turn === turn() && clock() - was.at < AGAIN_MS))) return was;
    let text = null; let refused = false; try { text = seal.get(id); refused = text == null && !!seal.has?.(id); } catch { refused = true; }
    let value = null; if (text != null) try { value = parse(JSON.parse(text), id); } catch { /* not a seal of ours */ }
    const x = { value, refused, turn: turn(), at: clock() }; kept.set(id, x); return x;
  }
  return {
    read, put: (id, value) => kept.set(id, { value, refused: false }), drop: (id) => kept.delete(id),
    fresh: (id) => { if (kept.get(id)?.refused) kept.delete(id); return read(id); },
    // it gives nothing for this one, though the keychain works (the entry is from another computer's, say): a new yes may
    // take its place. While the keychain refuses, writing over it would lose what is in it.
    replaceable: (id) => { const x = read(id); return !x.refused || !seal.works || seal.works(); },
  };
}
const REFUSED = "this computer's keychain is locked, or refused Test Lab. Unlock it and try again";
module.exports = { createSealed, REFUSED };
