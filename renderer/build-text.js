// What a build is, read from free text: a run's notes, a comment's header, a cache path. Gives the PR number, the build
// number (7+ digits) and the short commit, and "build <number> (<commit>)" to show; never the text or a path itself.
// null when nothing in it identifies a build. Loaded by the window (a plain script) and by the pipeline (CommonJS).
(function (root) {
  function buildOf(text) {
    const s = String(text ?? '');
    const number = /(?<!\d)(\d{7,12})(?!\d)/.exec(s)?.[1] ?? null;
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
