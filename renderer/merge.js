/* The setup is filled in for a while, and Settings can save the same project meanwhile. What was not touched in the setup is
   as it is saved now; what was, is as it was typed. Lists are taken item by item, so an account added in one place and a
   name changed in the other are both kept. */
'use strict';
(function (root) {
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const plain = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  const nameOf = (x) => (plain(x) ? x.accountId || x.env || x.id || x.name || null : x); // what an item is known by; one without a name yet is new
  // was: what the setup started from. mine: what it has now. stored: what is saved now.
  function merge3(was, mine, stored) {
    if (same(mine, was)) return stored; if (same(stored, was)) return mine;
    if (plain(mine) && plain(stored)) return Object.fromEntries([...new Set([...Object.keys(stored), ...Object.keys(mine)])].map((k) => [k, merge3(was?.[k], mine[k], stored[k])]));
    if (!Array.isArray(mine) || !Array.isArray(stored)) return mine;
    const find = (l, x) => (nameOf(x) == null ? undefined : (l ?? []).find((y) => nameOf(y) === nameOf(x))); const out = [];
    // the same one added in both places (a folder's env file names an account that was filled in in Settings): what is saved counts, a password typed here is kept
    for (const x of mine) { const w = find(was, x); const s = find(stored, x); if (w === undefined) out.push(plain(x) && plain(s) ? { ...x, ...Object.fromEntries(Object.entries(s).filter(([, v]) => v !== '' && v != null)) } : x); else if (s !== undefined) out.push(merge3(w, x, s)); else if (!same(x, w)) out.push(x); } // (taken away in Settings, untouched here: gone)
    for (const s of stored) if (find(mine, s) === undefined && find(was, s) === undefined) out.push(s); // added in Settings
    return out;
  }
  const api = { merge3 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else Object.assign(root, api);
})(this);
