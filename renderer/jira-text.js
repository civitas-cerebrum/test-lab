// A draft's comment as Jira will show it: the same few marks src/product/jira.js (markdownToAdf) turns into Jira's own
// format (headings, bullets, bold, code), and everything else as the text it is. Loaded by the window (a plain script)
// and by the tests, which hold it against what is really sent.
'use strict';
((root) => {
  const safe = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const inline = (t) => t.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((x) => (/^\*\*[^*]+\*\*$/.test(x) ? `<strong>${safe(x.slice(2, -2))}</strong>` : /^`[^`]+`$/.test(x) ? `<code>${safe(x.slice(1, -1))}</code>` : safe(x))).join('');
  function jiraText(md) {
    let out = ''; let list = false; const close = () => { if (list) out += '</ul>'; list = false; };
    for (const block of String(md ?? '').replace(/\r/g, '').split(/\n{2,}/)) {
      for (const line of block.split('\n')) {
        const t = line.trimEnd(); if (!t.trim()) continue;
        const bullet = t.match(/^\s*[-*]\s+(.*)$/); const head = t.match(/^(#{1,6})\s+(.*)$/);
        if (bullet) { if (!list) out += '<ul>'; list = true; out += `<li>${inline(bullet[1])}</li>`; continue; }
        close(); out += head ? `<h${head[1].length}>${inline(head[2])}</h${head[1].length}>` : `<p>${inline(t)}</p>`;
      }
      close();
    }
    return out;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { jiraText };
  else Object.assign(root, { jiraText });
})(this);
