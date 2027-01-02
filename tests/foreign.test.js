// Text that is not Test Lab's own is made safe in one place, and only files that are looked at are opened. The window's side
// of both is tests/window/foreign.js; this looks at the source, so that a new place is seen before it is used.
const fs = require('node:fs'); const path = require('node:path'); const assert = require('node:assert/strict');
const temp = require('./temp.js'); const ROOT = path.join(__dirname, '..'); const RENDERER = path.join(ROOT, 'renderer'); const files = fs.readdirSync(RENDERER).filter((f) => f.endsWith('.js')); const read = (f) => fs.readFileSync(path.join(RENDERER, f), 'utf8').replace(/\r\n/g, '\n'); // (Windows checks out with CRLF)
const bare = (s) => s.split('\n').map((l) => l.replace(/^\s*(?:\/\/|\*|\/\*).*$/, '').replace(/ \/\/ .*$/, '')).join('\n'); // (without the notes)

// 1 one file cleans and one reads Markdown; every other calls safeHtml or safeInto
for (const f of files) if (!['foreign.js', 'jira-text.js'].includes(f)) assert.doesNotMatch(bare(read(f)), /\bDOMPurify\b|\.sanitize\(|\bmdHtml\b|\bjiraText\b|\bmarked\b\s*[.(]|FORBID_(?:TAGS|ATTR)/, `${f} makes HTML of a text itself: call safeHtml (foreign.js)`);
assert.equal((bare(read('foreign.js')).match(/\.sanitize\(/g) ?? []).length, 1); assert.match(read('foreign.js'), /ALLOWED_TAGS: TAGS, ALLOWED_ATTR: ATTRS, ALLOW_DATA_ATTR: false/);
const list = (name) => JSON.parse(new RegExp(`const ${name} = (\\[[^\\]]*\\])`).exec(read('foreign.js'))[1].replaceAll("'", '"'));
assert.deepEqual(list('ATTRS'), ['align', 'alt', 'colspan', 'href', 'rowspan', 'src', 'start']); for (const t of ['map', 'area', 'button', 'form', 'input', 'select', 'textarea', 'label', 'style', 'iframe', 'svg', 'math', 'video', 'object', 'link', 'meta', 'base', 'template', 'slot', 'dialog']) assert(!list('TAGS').includes(t), t);
// it is asked before every file that has a handler
{ const order = [...fs.readFileSync(path.join(RENDERER, 'index.html'), 'utf8').matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]); const own = order.filter((s) => !s.includes('vendor/') && !s.includes('node_modules') && files.includes(s) && /addEventListener/.test(read(s))); assert.equal(own[0], 'foreign.js', `the first file with a handler: ${own[0]}`); }

// 2 the places that write HTML into the page. One more, or one less: look whether each value in it goes through esc() or
// safeHtml(), then change the number
const WRITES = /\.(?:innerHTML|outerHTML|srcdoc)\s*\+?=(?!=)|insertAdjacentHTML\(|document\.write|createContextualFragment|setHTMLUnsafe|parseFromString/g;
const KNOWN = { 'app.js': 28, 'attention.js': 1, 'chat.js': 3, 'custom.js': 2, 'foreign.js': 3, 'header.js': 7, 'icons.js': 2, 'settings.js': 3, 'setup-fields.js': 1, 'studio.js': 7, 'ticket.js': 2 };
assert.deepEqual(Object.fromEntries(files.map((f) => [f, (bare(read(f)).match(WRITES) ?? []).length]).filter(([, n]) => n)), KNOWN, 'a place that writes HTML came or went');

// 3 a field put into HTML as it is, without esc(): each of these is Test Lab's own word or number, or stands inside esc()
const FIELD = /\$\{([\w$]+(?:\??\.[\w$]+|\[\w+\])+)(?: \?\? [^}]{0,12})?\}/g;
const OWN = new Set(['app.js g.cls', 'app.js g.ch', 'app.js it.event?.status', 'app.js it.elsewhere', 'app.js s.id', 'app.js st.ms', 'app.js c.video', 'app.js c.image', 'app.js b.id', 'app.js f.run', 'app.js f.rel', 'app.js state.tab', 'attention.js x.s', 'chat.js w[0]', 'custom.js o.why', 'custom.js e.asked', 'foreign.js o.cls', 'foreign.js o.attrs', 'header.js st.auto.name', 'header.js trouble.s', 'icons.js ICON[name]', 'jira-text.js n.attrs.level', 'jira-text.js n.attrs.order', 'permissions.js ROUTINE[1]', 'sessions.js x.at', 'sessions.js t.stays.pid', 'sessions.js t.stays.runId', 'setup-fields.js p.key', 'setup-fields.js p.name', 'setup-fields.js x.i', 'setup-fields.js s.id', 'studio.js p.key', 'studio.js p.name', 'studio.js x.name', 'studio.js x.url', 'studio.js lost.folder', 'studio.js lost.name', 'studio.js studio.pid', 'studio.js t.waiting.runId', 'studio.js b.state', 'studio.js e.subtype', 'studio.js x.envOpen', 'studio.js t.key', 'studio.js h.at', 'studio.js x.title', 'studio.js x.to', 'studio.js w.to', 'studio.js w.key', 'studio.js w.title', 'studio.js w.name', 'studio.js r.error', 'studio.js x.at', 'studio.js m[0]', 'studio.js m[1]', 'studio.js a.j', 'studio.js x.i', 'studio.js studio.sel', 'studio.js x.before.summary', 'studio.js x.before.body', 'studio.js p.jira.projectKey']);
for (const f of files) for (const [i, l] of read(f).split('\n').entries()) if (/<\/?[a-z]/.test(l)) for (const m of l.matchAll(FIELD)) if (!/\.length$/.test(m[1])) assert(OWN.has(`${f} ${m[1]}`), `renderer/${f}:${i + 1} puts ${m[1]} into HTML as it is: write esc(${m[1]}), or name it here when it is Test Lab's own`);

// 4 what is opened, by the name a file really has; every other kind is shown in its folder
const { mayOpen } = require('../src/open-file.js'); const dir = temp('open');
{
  const HEAD = { png: '\x89PNG\r\n', jpg: '\xff\xd8\xff\xe0', webm: '\x1a\x45\xdf\xa3', mp4: '\0\0\0\x18ftypmp42', pdf: '%PDF-1.7' };
  const put = (n, mode = 0o644, what = HEAD[/\.(\w+)$/.exec(n)?.[1].toLowerCase()] ?? 'x') => { const f = path.join(dir, n); fs.writeFileSync(f, what, 'latin1'); fs.chmodSync(f, mode); return f; };
  for (const n of ['a.png', 'b.JPG', 'c.webm', 'd.mp4', 'e.pdf', 'f.txt', 'g.log', 'h.md', 'i.json']) for (const p of ['darwin', 'win32', 'linux']) assert.equal(mayOpen(put(n), p), true, `${n} on ${p}`);
  for (const n of ['a.command', 'a.tool', 'a.sh', 'a.scpt', 'a.workflow', 'a.exe', 'a.bat', 'a.cmd', 'a.ps1', 'a.lnk', 'a.url', 'a.js', 'a.vbs', 'a.hta', 'a.jar', 'a.desktop', 'a.pkg', 'a.dmg', 'a.msi', 'a.webloc', 'a.html', 'a.svg', 'a.xml', 'a.csv', 'a.docm', 'a.zip', 'a.terminal', 'a.fileloc', 'a.png.command', 'a.command ', 'noend', '.png', 'a.']) for (const p of ['darwin', 'win32', 'linux']) assert.equal(mayOpen(put(n), p), false, `${JSON.stringify(n)} on ${p}`);
  if (process.platform !== 'win32') { assert.equal(mayOpen(put('run.txt', 0o755)), false, 'a text marked as a program'); assert.equal(mayOpen(put('stick.png', 0o755)), true, 'a picture from a disk that marks everything'); assert.equal(mayOpen(path.join(dir, 'a.png:x.txt'), 'win32'), false); }
  // by what is in it: a Finder alias, a program, or nothing, under a good name
  for (const n of ['p.png', 'p.mp4', 'p.pdf', 'p.txt', 'p.md', 'p.json']) for (const what of ['book\0\0\0\0mark\0\0\0\0', '\xcf\xfa\xed\xfe\0\0', 'MZ\x90\0', ...(/txt|md|json/.test(n) ? [] : [''])]) assert.equal(mayOpen(put(n, 0o644, what)), false, `${n} with ${JSON.stringify(what)} in it`);
  assert.equal(mayOpen(put('p.png', 0o644, '\xff\xd8\xff\xe0')), true, 'a JPEG saved as .png'); assert.equal(mayOpen(put('p.txt', 0o644, '\xff\xfea\0')), true, 'a text of Windows (UTF-16)');
  assert.equal(mayOpen(put('empty.log', 0o644, '')), true, 'an empty log');
  if (process.platform === 'darwin') for (const n of ['o.png', 'o.txt', 'o.log']) { const f = put(n); assert.equal(mayOpen(f), true, n); fs.writeFileSync(`${f}/..namedfork/rsrc`, 'leads elsewhere'); assert.equal(mayOpen(f), false, `an older alias named ${n}`); }
  fs.mkdirSync(path.join(dir, 'app.png')); assert.equal(mayOpen(path.join(dir, 'app.png')), false, 'a folder'); assert.equal(mayOpen(path.join(dir, 'gone.png')), false, 'a file that is gone');
}
// the app asks for it, and the system opens nothing else
{ const main = fs.readFileSync(path.join(ROOT, 'src', 'main.js'), 'utf8'); assert.equal((main.match(/desk\.openPath\(/g) ?? []).length, 1); assert.match(main, /if \(mayOpen\(file\)\) return desk\.openPath\(file\);/); const asks = fs.readdirSync(path.join(ROOT, 'src'), { recursive: true }).map(String).filter((x) => x.endsWith('.js')).flatMap((f) => (fs.readFileSync(path.join(ROOT, 'src', f), 'utf8').match(/shell\.openPath/g) ?? []).map(() => f)); assert.deepEqual(asks, ['main.js'], 'the system is asked to open a file in one place only'); }
// 5 one rule for a web address, for the page and the app
{ const { webAddress } = require('../renderer/web-address.js'); assert.equal(webAddress('HTTPS://Shop.example.test/A').href, 'https://shop.example.test/A'); assert.equal(webAddress(' http://shop.example.test ').host, 'shop.example.test'); assert.equal(webAddress('https://qa.example.test@away.example.test/x').host, 'away.example.test');
  for (const x of [null, '', 'https://', 'https:///x', 'https:shop.example.test', 'shop.example.test', 'file:///x', 'mailto:a@example.test', 'lab://app/', '//shop.example.test', 'https:// x']) assert.equal(webAddress(x), null, String(x));
  for (const f of ['src/main.js', 'renderer/foreign.js']) assert.doesNotMatch(fs.readFileSync(path.join(ROOT, f), 'utf8'), /\^https\?:/, `${f} has a rule of its own for a web address`); }
console.log('all foreign-text checks passed');
