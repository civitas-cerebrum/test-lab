/* What counts as a web address, for the page and for the app: http and https, however it is written. The address comes back
   as the browser will have it, so what is shown of a link is what is opened. Anything else is null. */
'use strict';
((root) => {
  function webAddress(x) {
    const s = String(x ?? '').trim(); if (!/^https?:\/\/[^\s/?#]/i.test(s)) return null;
    try { const u = new URL(s); return /^https?:$/.test(u.protocol) && u.hostname ? u : null; } catch { return null; }
  }
  if (typeof module === 'object') module.exports = { webAddress }; else Object.assign(root, { webAddress });
})(this);
