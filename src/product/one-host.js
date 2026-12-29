// A request that carries a sign-in, and what it brings along (a comment, a file of evidence), goes to the host it was meant for
// and to no other. Node's fetch follows a redirect anywhere: it leaves the sign-in out there, and sends the content all the same.
// So a redirect is followed here, by hand: on the same address (scheme, host and port), up to five times.
// Of a write only 307 and 308 are followed: those say that nothing was done yet. After any other one nobody knows (unsure).
'use strict';
const MOVED = [301, 302, 303, 307, 308];
async function onlyThere(url, opts = {}) {
  const home = new URL(url); let at = home; const reads = (opts.method ?? 'GET') === 'GET';
  for (let i = 0; ; i += 1) {
    const res = await fetch(at, { ...opts, redirect: 'manual' }); const to = MOVED.includes(res.status) ? res.headers.get('location') : null; if (!to) return res;
    res.body?.cancel().catch(() => {}); let next = null; try { next = new URL(to, at); } catch { /* no address */ }
    const asked = reads || res.status >= 307; const stays = next?.origin === home.origin && i < 5;
    if (asked && stays) { at = next; continue; }
    const where = !next ? 'an address that is none' : next.origin === home.origin ? 'another of its pages' : next.host === home.host ? `${next.protocol}//${next.host}` : next.host;
    throw Object.assign(new Error(`${home.host} sends on to ${where}. Test Lab signs in to ${home.host} only, so it did not go there`), { elsewhere: true, to: next, there: where, unsure: !asked });
  }
}
module.exports = { onlyThere };
