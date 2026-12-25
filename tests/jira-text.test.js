// What Jira is sent for a comment or a bug, and what the ticket's page shows of it, are one thing (renderer/jira-text.js):
// one conversion for both. More of it: tests/usability.test.js (u11 to u14). Run: npm test
const assert = require('node:assert');
const { markdownToAdf, jiraText } = require('../renderer/jira-text.js'); const { adfText, markdownToAdf: sent } = require('../src/product/jira.js');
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
console.log('all jira-text checks passed');
