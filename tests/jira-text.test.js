// What Jira is sent for a comment or a bug, and what the draft card shows of it, are one thing (renderer/jira-text.js):
// the card draws the very document that goes out. Run: npm test
const assert = require('node:assert');
const { markdownToAdf, adfToHtml } = require('../renderer/jira-text.js'); const { adfText, markdownToAdf: sent } = require('../src/product/jira.js');
assert.equal(sent, markdownToAdf, 'Jira is sent what the card draws');
const html = (md) => adfToHtml(markdownToAdf(md)); const text = (t, ...m) => ({ type: 'text', text: t, ...(m.length ? { marks: m.map((type) => ({ type })) } : {}) }); const p = (...c) => ({ type: 'paragraph', content: c });
// 1 as before: headings, bullets, bold, code, lines
assert.deepEqual(markdownToAdf('## Checked\n\n- one **two**\n- `three`\nThen `code`.').content, [{ type: 'heading', attrs: { level: 2 }, content: [text('Checked')] }, { type: 'bulletList', content: [{ type: 'listItem', content: [p(text('one '), text('two', 'strong'))] }, { type: 'listItem', content: [p(text('three', 'code'))] }] }, p(text('Then '), text('code', 'code'), text('.'))]);
assert.equal(html('**Failed:** it is `off`.\n\n## Checked\n- a\n- b'), '<p><strong>Failed:</strong> it is <code>off</code>.</p><h2>Checked</h2><ul><li><p>a</p></li><li><p>b</p></li></ul>'); assert.equal(markdownToAdf('').content.length, 1);
// 2 a table is a table in Jira too, not lines of pipes
const T = markdownToAdf('Seen:\n| Step | Total |\n|---|:--:|\n| Remove \\| undo | **42.00** |\n| Reload |\nAfter it.');
assert.deepEqual(T.content.map((x) => x.type), ['paragraph', 'table', 'paragraph']); assert.deepEqual(T.content[1].content[0].content.map((c) => [c.type, c.content[0].content[0].text]), [['tableHeader', 'Step'], ['tableHeader', 'Total']]); assert.deepEqual(T.content[1].content.map((r) => r.content.length), [2, 2, 2], 'a short row is filled up: Jira refuses one that is not');
assert.equal(adfToHtml({ content: [T.content[1]] }), '<table><tbody><tr><th><p>Step</p></th><th><p>Total</p></th></tr><tr><td><p>Remove | undo</p></td><td><p><strong>42.00</strong></p></td></tr><tr><td><p>Reload</p></td><td><p> </p></td></tr></tbody></table>');
assert.match(adfText(T), /Seen:\n\nStep \| Total\nRemove \| undo \| 42\.00\nReload \| ?\n+After it\./, 'read back, to look for a comment whose answer was lost');
assert.deepEqual(markdownToAdf('a | b\nc').content.map((x) => x.type), ['paragraph', 'paragraph'], 'a pipe in a sentence is no table'); assert.deepEqual(markdownToAdf('| a | b |\nno line under it').content.map((x) => x.type), ['paragraph', 'paragraph']); assert.deepEqual(markdownToAdf('| a |\n|---|').content.map((x) => x.type), ['table']);
// 3 what Jira gets as plain text is shown as plain text: no link, picture, script or strike-through that is not sent
for (const x of ['[a link](https://example.invalid)', '~~old~~ and _soft_', '1. first', '> said', '<b>bold</b><img src=x onerror=alert(1)>', '![p](x.png)']) assert.equal(html(x), `<p>${x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`);
console.log('all jira-text checks passed');
