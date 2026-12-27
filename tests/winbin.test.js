#!/usr/bin/env node
// Starting programs on Windows: npm's launchers are resolved to what they start, text from a ticket never goes through
// cmd.exe, and a brief that is too long for a command line goes by a file. All of it as Windows does it, on any system;
// tests/windows.test.js does the same with the real thing.
const fs = require('node:fs'); const path = require('node:path'); const assert = require('node:assert');
const APP = path.join(__dirname, '..'); const T = require('./temp')('t');
const W = require(`${APP}/src/winbin.js`); const S = require(`${APP}/src/product/sessions.js`); const win = { platform: 'win32' };
const put = (f, text = '') => { const p = path.join(T, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };

// w1 npm.cmd and npx.cmd as Node.js 20 to 24 brings them: the script is in a variable, and there is a second one to find npm's folder
const own = (name) => { const V = `${name.toUpperCase()}_CLI_JS`; return [':: Created by npm, please don\'t edit manually.', '@ECHO OFF', '', 'SETLOCAL', '', 'SET "NODE_EXE=%~dp0\\node.exe"', 'IF NOT EXIST "%NODE_EXE%" (', '  SET "NODE_EXE=node"', ')', '',
  'SET "NPM_PREFIX_JS=%~dp0\\node_modules\\npm\\bin\\npm-prefix.js"', `SET "${V}=%~dp0\\node_modules\\npm\\bin\\${name}-cli.js"`, 'FOR /F "delims=" %%F IN (\'CALL "%NODE_EXE%" "%NPM_PREFIX_JS%"\') DO (', `  SET "NPM_PREFIX_${V}=%%F\\node_modules\\npm\\bin\\${name}-cli.js"`, ')', `IF EXIST "%NPM_PREFIX_${V}%" (`, `  SET "${V}=%NPM_PREFIX_${V}%"`, ')', '', `"%NODE_EXE%" "%${V}%" %*`, ''].join('\r\n'); };
{
  const node = put('nodejs/node.exe'); for (const f of ['npm-prefix.js', 'npm-cli.js', 'npx-cli.js']) put(`nodejs/node_modules/npm/bin/${f}`);
  for (const name of ['npm', 'npx']) { const js = path.join(T, 'nodejs', 'node_modules', 'npm', 'bin', `${name}-cli.js`); assert.deepEqual(W.launcher(put(`nodejs/${name}.cmd`, own(name)), win), { file: node, pre: [js], kind: 'node', script: js }, name); }
  // a program a project installed: npm's other launcher, as before
  put('p/node_modules/wdio/bin/wdio.js'); put('p/node_modules/.bin/node.exe'); const js = path.join(T, 'p', 'node_modules', 'wdio', 'bin', 'wdio.js');
  const shim = put('p/node_modules/.bin/wdio.cmd', '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\..\\wdio\\bin\\wdio.js" %*\r\n');
  assert.deepEqual(W.launcher(shim, win).pre, [js]);
  console.log('w1 npm, npx and what npm installed start as node with their script, never through cmd.exe');
}

// w2 a launcher that only cmd.exe can read: fixed words may go, text may not, and the reason is said
{
  const cmd = put('bin/claude.cmd', '@echo off\r\nversion-manager run claude %*\r\n');
  for (const args of [['--version'], ['agents', '--json'], ['stop', 'abcdef12'], ['auth', 'status', '--json']]) assert.equal(W.launchWith(cmd, args, win).kind, 'shell', args.join(' '));
  assert.deepEqual(W.launcher(cmd, win).pre, ['/d', '/s', '/c', 'call', cmd], 'cmd.exe takes the quotes of a line that begins with one');
  for (const text of ['Verify SHOP-101\nand more', 'A & B', '100%PATH%', 'say "x"', 'two words', 'a|b', 'a^b', '']) assert.throws(() => W.launchWith(cmd, ['--bg', text], win), /only be started through cmd\.exe.*nothing was started.*claude\.com\/code/s, JSON.stringify(text));
  put('only/node_modules/x/cli.js'); const noNode = put('only/x.cmd', '@node "%~dp0\\node_modules\\x\\cli.js" %*\r\n'); const was = process.env.PATH; process.env.PATH = T;
  try { assert.throws(() => W.launchWith(noNode, ['two words'], win), /runs with Node\.js, which was not found/); } finally { process.env.PATH = was; }
  // the launcher's own path is read by cmd.exe too: quoted only when it has a space
  const body = '@echo off\r\nversion-manager run claude %*\r\n'; for (const d of ['R&D', 'a,b', '100%PATH%', 'x^y z']) assert.throws(() => W.launchWith(put(`${d}/claude.cmd`, body), ['--version'], win), /part of its folder's name as a command.*nothing was started/, d);
  for (const d of ['R & D', 'QA work', '100% done']) assert.equal(W.launchWith(put(`${d}/claude.cmd`, body), ['--version'], win).kind, 'shell', d);
  // one that names its script does not go through cmd.exe, whatever its folder is called
  put('R&D/node_modules/c/cli.exe'); assert.equal(W.launchWith(put('R&D/named.cmd', '@"%~dp0\\node_modules\\c\\cli.exe" %*\r\n'), ['--version'], win).kind, 'direct');
  // nobody starts a program past this
  for (const f of ['main', 'loop', 'product/claude', 'product/sessions']) assert(!/\blauncher\b/.test(fs.readFileSync(path.join(__dirname, `../src/${f}.js`), 'utf8').replace(/\/\/.*$/gm, '')), `${f}.js starts a program without looking at its arguments`);
  assert.equal(W.launchWith('/usr/local/bin/claude', ['two words\n&'], { platform: 'darwin' }).kind, 'direct');
  console.log('w2 where only cmd.exe could start it, nothing with a ticket\'s text is started, and it says what to do');
}

// w3 a brief that does not fit
{
  const file = path.join(T, 'brief.md'); const o = { file, outFile: '/w/.testlab/runs/r/verdict.json', beside: ['/w/api'] };
  const short = `${'x'.repeat(25000)}\n"a" \\ b`; assert.equal(S.fitBrief(short, o), short); assert(!fs.existsSync(file), 'one that fits goes as it did');
  // the bug's own case: a description of 20,000 characters, notes, templates; and one that only its quotes make too long
  for (const long of [`Ticket SHOP-101\n${'word '.repeat(7600)}\nlast line`, '"'.repeat(16000)]) {
    const said = S.fitBrief(long, o); assert.equal(fs.readFileSync(file, 'utf8'), `${long}\n`, 'whole, in the file'); assert(said.length < 1500 && said.includes(file) && said.includes(o.outFile) && /post nothing/.test(said) && /VERDICT line/.test(said), said);
    const line = S.testerArgs({ name: 'SHOP-101 · Test', model: 'claude-opus-5-5', autonomy: 'auto', settingsFile: '/w/settings.json', prompt: said }).join('" "'); assert(line.length < 32767); fs.rmSync(file);
  }
  const many = Array.from({ length: 60 }, (_, i) => `/work/${'folder/'.repeat(15)}${i}`); assert.notEqual(S.fitBrief('x'.repeat(24000), { ...o, beside: many }), 'x'.repeat(24000), 'the folders beside it count too');
  console.log('w3 a brief too long for a Windows command line goes by a file, with the rules that hold from the start said at once');
}
