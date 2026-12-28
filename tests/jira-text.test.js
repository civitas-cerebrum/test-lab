// What Jira is sent for a comment or a bug, and what the ticket's page shows of it, are one thing (renderer/jira-text.js):
// one conversion for both. More of it: tests/usability.test.js (u11 to u14). Run: npm test
const assert = require('node:assert');
const { markdownToAdf, jiraText, mdHtml } = require('../renderer/jira-text.js'); const { adfText, markdownToAdf: sent } = require('../src/product/jira.js');
assert.equal(sent, markdownToAdf, 'Jira is sent what the page draws');
const text = (t, ...m) => ({ type: 'text', text: t, ...(m.length ? { marks: m.map((type) => ({ type })) } : {}) }); const p = (...c) => ({ type: 'paragraph', content: c }); const kinds = (md) => markdownToAdf(md).content.map((x) => x.type).join(' ');
// 1 headings, bullets, bold, code, lines
assert.deepEqual(markdownToAdf('## Checked\n\n- one **two**\n- `three`\n\nThen `code`.').content, [{ type: 'heading', attrs: { level: 2 }, content: [text('Checked')] }, { type: 'bulletList', content: [{ type: 'listItem', content: [p(text('one '), text('two', 'strong'))] }, { type: 'listItem', content: [p(text('three', 'code'))] }] }, p(text('Then '), text('code', 'code'), text('.'))]);
assert.equal(jiraText('**Failed:** it is `off`.\n\n## Checked\n- a\n- b'), '<p><strong>Failed:</strong> it is <code>off</code>.</p><h2>Checked</h2><ul><li>a</li><li>b</li></ul>'); assert.equal(markdownToAdf('').content.length, 1);
// 2 a table is a table in Jira too, not lines of pipes; the sentence right under it is no row
const T = markdownToAdf('Seen:\n| Step | Total |\n|---|:--:|\n| Remove \\| undo | **42.00** |\n| Reload |\nAfter it.\nAnd **this**.');
assert.deepEqual(T.content.map((x) => x.type), ['paragraph', 'table', 'paragraph']); assert.deepEqual(T.content[1].content[0].content.map((c) => [c.type, c.content[0].content[0].text]), [['tableHeader', 'Step'], ['tableHeader', 'Total']]); assert.deepEqual(T.content[1].content.map((r) => r.content.length), [2, 2, 2], 'a short row is filled up: Jira refuses one that is not');
assert.deepEqual(T.content[2], p(text('After it.'), { type: 'hardBreak' }, text('And '), text('this', 'strong'), text('.')));
assert.equal(jiraText('| Step | Total |\n|---|:--:|\n| Remove \\| undo | **42.00** |\n| Reload |\nAfter it.'), '<table><tr><th>Step</th><th>Total</th></tr><tr><td>Remove | undo</td><td><strong>42.00</strong></td></tr><tr><td>Reload</td><td></td></tr></table><p>After it.</p>');
assert.match(adfText(T), /Seen:\n\nStep \| Total\nRemove \| undo \| 42\.00\nReload \| ?\n+After it\./, 'read back, to look for a comment whose answer was lost');
assert.equal(kinds('a | b\nc'), 'paragraph', 'a pipe in a sentence is no table'); assert.equal(kinds('| a | b |\nno line under it'), 'paragraph'); assert.equal(kinds('| a |\n|---|'), 'table'); assert.equal(markdownToAdf('| a |\n|---|\n| 1 |\ntwo').content[0].content.length, 3, 'one column: a line without a bar is a row');
assert.match(jiraText('- in a list\n\n  | a | b |\n  |---|---|\n  | 1 | 2 |\n  under it'), /1 \| 2[\s\S]*under it/);
// 3 nothing is run or left out: a link and a strike-through are sent as such, HTML is shown as it is written
assert.deepEqual(['[a link](https://example.invalid)', '~~old~~', '<b>bold</b><img src=x onerror=alert(1)>', '![p](x.png)'].map(jiraText), ['<p><a href="https://example.invalid">a link</a></p>', '<p><del>old</del></p>', '<p>&lt;b&gt;bold&lt;/b&gt;&lt;img src=x onerror=alert(1)&gt;</p>', '<p>![p](x.png)</p>']);
// 4 no text holds the window: long rows of signs, wherever Markdown is drawn; and what people write is drawn as Markdown has it
for (const f of [jiraText, mdHtml]) for (const before of ['', 'words ', 'a\n', '**Passed.** ', '- ', '| a |\n|---|\n| ']) for (const sign of ['*', '_', '~', '!', '>', '__a ', 'a_']) { const t = Date.now(); f(before + sign.repeat(Math.ceil(29000 / sign.length))); const ms = Date.now() - t; assert(ms < 4000, `${JSON.stringify(before + sign)}: ${ms} ms`); }
{ const { marked } = require('marked'); for (const x of [require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'docs', 'guide.md'), 'utf8'), '# A\n\n1. one\n2. **two** `c`\n\n> said\n\n| a | b |\n|---|---|\n| 1 | [x](https://example.invalid) |\n\n```js\nlet a\n```', '']) assert.equal(mdHtml(x), marked.parse(x)); assert.equal(mdHtml(null), ''); }
for (const f of [jiraText, mdHtml]) { const row = '\u{1F600}x&y'.repeat(100) + '*'.repeat(500); const h = f(`Seen: ${row}`); assert(h.includes('<wbr>') && !/[^<>&;]{300}/.test(h)); assert.equal(h.replace(/<wbr>/g, '').replace(/&amp;/g, '&').replace(/<[^>]*>/g, '').trim(), `Seen: ${row}`, 'nothing of it is changed'); }
for (const f of require('node:fs').readdirSync(require('node:path').join(__dirname, '..', 'renderer')).filter((x) => x.endsWith('.js') && x !== 'jira-text.js')) assert(!/marked\.parse/.test(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'renderer', f), 'utf8')), `${f} draws Markdown without the limits`);
console.log('all jira-text checks passed');
