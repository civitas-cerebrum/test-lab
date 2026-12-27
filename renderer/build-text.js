// What a build is, read from free text: a run's notes, a comment's header, a cache path. Gives the PR number, the build
// number (7+ digits) and the short commit, and "build <number> (<commit>)" to show; never the text or a path itself.
// null when nothing in it identifies a build. Loaded by the window (a plain script) and by the pipeline (CommonJS).
(function (root) {
  // a date (20261226, 26122026) or a number somebody calls something else (order 1234567) is no build
  const isDate = (n) => { const ok = (y, m, d) => y >= 1990 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31; const at = (a, b) => Number(n.slice(a, b)); return (n.length === 8 && (ok(at(0, 4), at(4, 6), at(6, 8)) || ok(at(4, 8), at(2, 4), at(0, 2)) || ok(at(4, 8), at(0, 2), at(2, 4)))) || (n.length === 12 && ok(at(0, 4), at(4, 6), at(6, 8)) && at(8, 10) < 24 && at(10, 12) < 60); };
  const OTHER = /\b(?:orders?|invoices?|customers?|accounts?|articles?|products?|sku|ean|phone|tel|vouchers?|coupons?|receipts?|payments?|tracking|parcels?|bookings?|users?|ids?|cases?)\b[\s:#=`'"]*(?:(?:no|nr|number|id)\b\.?[\s:#=`'"]*)?$/i;
  // The number that is called the build ("Build: shop-5.2.0.1720033441-uk", "build under test: 4242424", "4242424 build"), or
  // is the last part of a version; without one, and only where the whole text is about the build (not in prose), any other
  const named = [/\bbuilds?\b(?:[^\n\d:|]{0,30}[:|])?[\s:#=`*"'(|]*(?:(?:no|nr|number|version)\b\.?[\s:#=`*"']*)?(?:[\w.+-]*[._-])?(?<!\d)(\d{7,12})(?!\d)/gi, /(?<![\d.])\d{1,4}(?:\.\d{1,5}){1,3}\.(\d{7,12})(?!\d)/g, /(?<!\d)(\d{7,12})[\s`*"')]+builds?\b/gi];
  function numberIn(s, prose) {
    const l = named.flatMap((re) => [...s.matchAll(re)].map((m) => m[1])); const own = l.find((n) => !isDate(n)) ?? l[0]; if (own || prose) return own ?? null;
    return [...s.matchAll(/(?<!\d)(\d{7,12})(?!\d)/g)].find((m) => !isDate(m[1]) && !OTHER.test(s.slice(Math.max(0, m.index - 40), m.index)))?.[1] ?? null;
  }
  // prose: a comment or a summary, which has other numbers too
  function buildOf(text, { prose = false } = {}) {
    const s = String(text ?? '');
    const number = numberIn(s, prose);
    // a commit named as the baseline ("main, commit 1a2b3c4d5", "main @1a2b3c4", "baseline commit …") is never the build tested
    const base = new Set([...s.matchAll(/\b(?:main|master|baseline|base|trunk)\b[\s,:@=`'"]*(?:(?:commit|sha|head)\b[\s:=`'"]*)?@?([0-9a-f]{7,40})(?![0-9a-z])/gi)].map((m) => m[1].toLowerCase()));
    const ok = (h) => h && !base.has(h.toLowerCase());
    const by = (re) => [...s.matchAll(re)].map((m) => m[1]).find(ok);
    // the PR's head first, then any commit or sha named, then a loose hex with a letter and a digit
    const named = by(/\bhead\b[\s:=`'"]*([0-9a-f]{7,40})(?![0-9a-z])/gi) ?? by(/\b(?:commit|sha)\b[\s:=`'"]*([0-9a-f]{7,40})(?![0-9a-z])/gi);
    const loose = [...s.matchAll(/(?<![0-9a-z])([0-9a-f]{7,40})(?![0-9a-z])/gi)].map((m) => m[1]).find((h) => /[a-f]/i.test(h) && /\d/.test(h) && ok(h));
    const sha = (named ?? loose ?? null)?.slice(0, 8)?.toLowerCase() ?? null;
    const pr = /\bPR\b[^#\n|]{0,60}#(\d{1,7})\b/i.exec(s)?.[1] ?? /\bpull\/(\d{1,7})\b/.exec(s)?.[1] ?? null;
    if (!number && !sha) return null;
    return { pr: pr ? `#${pr}` : null, number, sha, text: number ? `build ${number}${sha ? ` (${sha})` : ''}` : `commit ${sha}` };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { buildOf };
  else root.buildOf = buildOf;
})(this);
