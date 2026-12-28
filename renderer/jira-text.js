// A comment or a bug's text, written in Markdown, as Jira gets it (ADF, Atlassian's document format) and as the window
// shows it before it goes: one conversion for both, so what is approved is what is sent. The Markdown is read by the
// reader the ticket's page uses (marked). What Jira has no form for stays as readable text; nothing is left out.
// Loaded by the window (a plain script, after marked) and by src/product/jira.js.
'use strict';
((root) => {
  const node = typeof module !== 'undefined' && module.exports; const { marked } = node ? require('marked') : root;
  const NAMED = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };
  const plain = (s) => String(s).replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (x) => NAMED[x]);
  // The reader takes a text apart again for every sign that could begin something and goes one call deeper for every quote or
  // list in another: a long row of signs stood the app still for seconds, a deep one broke it off. So what is nested more
  // than DEEP times, or a paragraph with more than SIGNS such signs (LINKS
  // links, which cost most), stays the text it is; one of many lines is read line by line first, and only such a line stays text.
  const DEEP = 12; const SIGNS = 200; const LINKS = 70; const many = (src, re, n) => src.length > n && (src.match(re) ?? []).length > n;
  const tooMany = (src) => many(src, /\*+|_+|~+|`+|\[|\]\(|<|!/g, SIGNS) || many(src, /\]\(/g, LINKS) || /([*_~])\1{199}/.test(src); // (nor one unbroken row of them)
  class Reader extends marked.Lexer {
    deep = 0; inner = 0;
    blockTokens(src, tokens = [], last = false) {
      if (this.deep >= DEEP) { const text = src.trim(); if (text) tokens.push({ type: 'paragraph', raw: src, text, tokens: [{ type: 'text', raw: text, text }] }); return tokens; }
      this.deep += 1; try { return super.blockTokens(src, tokens, last); } finally { this.deep -= 1; }
    }
    inlineTokens(src, tokens = []) {
      if (this.inner < DEEP && src.includes('\n') && tooMany(src)) { src.split('\n').forEach((l, i) => { if (i) tokens.push({ type: 'text', raw: '\n', text: '\n' }); this.inlineTokens(l, tokens); }); return tokens; }
      if (this.inner >= DEEP || tooMany(src)) { if (src) tokens.push({ type: 'text', raw: src, text: src }); return tokens; }
      this.inner += 1; try { return super.inlineTokens(src, tokens); } finally { this.inner -= 1; }
    }
  }
  // any text in Markdown as the window shows it (not yet made safe: DOMPurify does that): read by the same reader, so no text holds it
  const mdHtml = (text) => breaks(marked.parser(new Reader().lex(String(text ?? ''))));
  // a row without a space gets places to break: finding them by itself takes the browser a second for 29,000 signs
  const breaks = (h) => h.replace(/(^|>)[^<]{200,}/g, (x) => x.replace(/[^\s&;<>]{200,}/g, (row) => row.match(/[^]{1,40}/gu).join('<wbr>')));
  const para = (content) => ({ type: 'paragraph', content }); const code = { type: 'code' }; const strong = { type: 'strong' };
  // each line of a text stays a line of its own, as the agent wrote it
  const lines = (s, marks) => s.split('\n').flatMap((x, i) => [...(i ? [{ type: 'hardBreak' }] : []), ...(x ? [{ type: 'text', text: x, ...(marks.length ? { marks } : {}) }] : [])]);
  function inline(tokens, marks = []) {
    const and = (m) => (marks.some((x) => x.type === m.type) ? marks : [...marks, m]);
    return (tokens ?? []).flatMap((t) => {
      const web = /^(?:https?:\/\/[^\s/?#]|mailto:[^\s?])/i.test(t.href ?? '') && URL.canParse(t.href); // (one that leads nowhere is text)
      switch (t.type) {
        case 'strong': return inline(t.tokens, and(strong));
        case 'em': return inline(t.tokens, and({ type: 'em' }));
        case 'del': return t.raw.startsWith('~~') ? inline(t.tokens, and({ type: 'strike' })) : [...lines('~', marks), ...inline(t.tokens, marks), ...lines('~', marks)]; // (one ~ is "about")
        case 'codespan': return lines(t.text.replace(/\n/g, ' '), [...marks.filter((m) => m.type === 'link'), code]); // (Jira takes code with a link, with nothing else)
        case 'link': return web ? inline(t.tokens, and({ type: 'link', attrs: { href: t.href } })) : lines(t.raw, marks);
        case 'image': return web ? lines(plain(t.text) || t.href, and({ type: 'link', attrs: { href: t.href } })) : lines(t.raw, marks);
        case 'br': return [{ type: 'hardBreak' }];
        case 'escape': return lines(plain(t.text), marks);
        case 'html': return /^<br\s*\/?>$/i.test(t.raw.trim()) ? [{ type: 'hardBreak' }] : lines(t.raw, marks);
        default: return t.tokens ? inline(t.tokens, marks) : lines(plain(t.text ?? t.raw ?? ''), marks);
      }
    });
  }
  // neighbours with the same marks are one text; no break at either end
  function tidy(list) {
    const out = []; for (const x of list) { const was = out.at(-1); if (x.type === 'text' && was?.type === 'text' && JSON.stringify(was.marks) === JSON.stringify(x.marks)) was.text += x.text; else out.push({ ...x }); }
    while (out[0]?.type === 'hardBreak') out.shift(); while (out.at(-1)?.type === 'hardBreak') out.pop(); return out;
  }
  const words = (tokens, marks) => tidy(inline(tokens, marks));
  // More cells than the head has: Markdown drops them, here the last column keeps them.
  function cellsOf(row, raw, n) {
    const all = raw.trim().replace(/^\|/, '').replace(/(^|[^\\])\|$/, '$1').split(/(?<!\\)\|/); if (all.length <= n) return row.map((c) => words(c.tokens));
    return [...row.slice(0, n - 1).map((c) => words(c.tokens)), words(new Reader().inlineTokens(all.slice(n - 1).join('|').replace(/\\\|/g, '|').trim()))];
  }
  function rowsOf(t) {
    const raw = t.raw.replace(/\n+$/, '').split('\n').slice(2); const head = t.header.map((c) => words(c.tokens));
    return [head, ...t.rows.map((r, i) => cellsOf(r, raw[i] ?? '', head.length))];
  }
  // A sentence on the line right under a table is no row of it, though Markdown takes it for one: it follows the table. (In
  // a table of one column a line without a bar may well be a row.)
  function endOf(t, rows, where) {
    const raw = t.raw.replace(/\n+$/, '').split('\n'); let n = raw.length; if (t.header.length > 1) while (n > 2 && !/(?<!\\)\|/.test(raw[n - 1])) n -= 1;
    return n === raw.length ? [rows, []] : [rows.slice(0, n - 1), blocks(new Reader().lex(raw.slice(n).join('\n')), where)];
  }
  const cell = (type) => (content) => ({ type, attrs: {}, content: [para(content)] });
  // where: 'item' or 'quote', which take fewer kinds of blocks in Jira than the page does
  function blocks(tokens, where = null) {
    return (tokens ?? []).flatMap((t) => {
      switch (t.type) {
        case 'space': return [];
        case 'heading': { const c = words(t.tokens, where ? [strong] : []); return !c.length ? [] : where ? [para(c)] : [{ type: 'heading', attrs: { level: t.depth }, content: c }]; }
        case 'code': return [{ type: 'codeBlock', attrs: /^[\w+#.-]{1,40}$/.test(t.lang ?? '') ? { language: t.lang } : {}, content: t.text ? [{ type: 'text', text: t.text }] : [] }];
        case 'hr': return where ? [] : [{ type: 'rule' }];
        case 'blockquote': { const c = blocks(t.tokens, where ?? 'quote'); return where || !c.length ? c : [{ type: 'blockquote', content: c }]; }
        case 'list': return [{ type: t.ordered ? 'orderedList' : 'bulletList', ...(t.ordered ? { attrs: { order: Number(t.start) || 1 } } : {}), content: t.items.map((i) => {
          const c = blocks(i.tokens, 'item'); if (i.task) { const box = `${i.checked ? '☑' : '☐'} `; if (c[0]?.type === 'paragraph') c[0] = para(tidy([{ type: 'text', text: box }, ...c[0].content])); else c.unshift(para([{ type: 'text', text: box }])); }
          return { type: 'listItem', content: ['paragraph', 'codeBlock'].includes(c[0]?.type) ? c : [para([]), ...c] };
        }) }];
        case 'table': { const [rows, after] = endOf(t, rowsOf(t), where); if (where) return [...rows.map((r) => para(tidy(r.flatMap((c, i) => [...(i ? [{ type: 'text', text: ' | ' }] : []), ...c])))), ...after]; return [{ type: 'table', attrs: { isNumberColumnEnabled: false, layout: 'default' }, content: rows.map((r, i) => ({ type: 'tableRow', content: r.map(cell(i ? 'tableCell' : 'tableHeader')) })) }, ...after]; }
        case 'paragraph': case 'text': { const c = t.tokens ? words(t.tokens) : tidy(lines(plain(t.text), [])); return c.length ? [para(c)] : []; }
        default: { const c = tidy(lines(String(t.raw ?? '').trim(), [])); return c.length ? [para(c)] : []; } // (HTML, a link's definition: shown as written)
      }
    });
  }
  function markdownToAdf(md) {
    const text = String(md ?? '').replace(/\r\n?/g, '\n'); let content;
    try { content = blocks(new Reader().lex(text)); } catch { const c = tidy(lines(text, [])); content = c.length ? [para(c)] : []; } // whatever the reader trips over is sent as it was written
    return { type: 'doc', version: 1, content: content.length ? content : [para([{ type: 'text', text: ' ' }])] };
  }

  const safe = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const TAG = { paragraph: 'p', bulletList: 'ul', listItem: 'li', blockquote: 'blockquote', table: 'table', tableRow: 'tr', tableHeader: 'th', tableCell: 'td' }; const MARK = { strong: 'strong', em: 'em', strike: 'del', code: 'code' };
  function html(n) {
    const inner = () => (n.content ?? []).map(html).join('');
    if (n.type === 'text') return (n.marks ?? []).reduceRight((x, m) => (m.type === 'link' ? `<a href="${safe(m.attrs.href)}">${x}</a>` : `<${MARK[m.type]}>${x}</${MARK[m.type]}>`), safe(n.text));
    if (n.type === 'hardBreak') return '<br>'; if (n.type === 'rule') return '<hr>'; if (n.type === 'doc') return inner();
    if (n.type === 'heading') return `<h${n.attrs.level}>${inner()}</h${n.attrs.level}>`; if (n.type === 'codeBlock') return `<pre><code>${inner()}</code></pre>`;
    if (n.type === 'orderedList') return `<ol${n.attrs.order === 1 ? '' : ` start="${n.attrs.order}"`}>${inner()}</ol>`;
    // a list's or a cell's only paragraph, as Jira sets it: without room around it
    if ((n.type === 'listItem' || n.type.startsWith('tableC') || n.type === 'tableHeader') && n.content[0]?.type === 'paragraph') return `<${TAG[n.type]}>${(n.content[0].content ?? []).map(html).join('')}${n.content.slice(1).map(html).join('')}</${TAG[n.type]}>`;
    return `<${TAG[n.type]}>${inner()}</${TAG[n.type]}>`;
  }
  const jiraText = (md) => breaks(html(markdownToAdf(md)));
  // What a reader of the ticket sees, as text: a word is whole again whatever marks it was written with, a cell stands in its
  // row ("| a | b |", as Markdown has it), and where links lead is at the end. For the check for secrets (src/product/secrets.js).
  function shownText(md) {
    const links = []; const row = (cells) => `| ${cells.join(' | ')} |`;
    const say = (n) => {
      for (const m of n.marks ?? []) if (m.type === 'link') links.push(m.attrs.href);
      if (n.type === 'text') return n.text; if (n.type === 'hardBreak') return '\n'; const inner = (n.content ?? []).map(say);
      if (n.type === 'table') return inner.map((r, i) => (i ? r : `${r}\n${row(n.content[0].content.map(() => '---'))}`)).join('\n');
      return n.type === 'tableRow' ? row(inner.map((c) => c.replace(/\n/g, ' '))) : ['paragraph', 'heading', 'codeBlock'].includes(n.type) ? inner.join('') : inner.join('\n');
    };
    return [say(markdownToAdf(md)), ...new Set(links)].join('\n');
  }
  if (node) module.exports = { mdHtml, jiraText, markdownToAdf, shownText };
  else Object.assign(root, { mdHtml, jiraText });
})(this);
