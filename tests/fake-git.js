// A stand-in `git` for the checks: nothing ever leaves this computer. It runs the real git for what stays in folders and
// puts a folder in place of every address (TEST_LAB_FAKE_GIT names a JSON file { map: { address: folder }, log }); an
// address it does not know is refused. Nobody's own git settings take part ({ global: file } stands in for them).
// { holds: ms }: a push leaves a program behind that is in its folder for so long. Every call is logged: { argv, cwd,
// git: the GIT_… variables it got }.
const fs = require('node:fs');
const c = JSON.parse(fs.readFileSync(process.env.TEST_LAB_FAKE_GIT, 'utf8')); const argv = process.argv.slice(2);
fs.appendFileSync(c.log, `${JSON.stringify({ argv, cwd: process.cwd(), git: Object.fromEntries(Object.entries(process.env).filter(([k]) => /^GIT_/.test(k))) })}\n`);
if (c.slow && argv.includes('ls-remote')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, c.slow); // the far end takes its time
const args = argv.map((a) => { if (argv.includes('config') || !/^(https?|ssh|git):|^[\w.-]+@/.test(a)) return a; if (!c.map[a]) { process.stderr.write(`fatal: no such place in a check: ${a}\n`); process.exit(128); } return c.map[a]; });
const r = require('node:child_process').spawnSync('git', args, { stdio: 'inherit', env: { ...process.env, GIT_CONFIG_GLOBAL: c.global ? c.global : process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
if (c.holds && argv.includes('push')) require('node:child_process').spawn(process.execPath, ['-e', `setTimeout(() => {}, ${Number(c.holds)})`], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); // still in this folder for a while
if (c.pushSlow && argv.includes('push')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, c.pushSlow); // it went through; the answer takes its time
process.exitCode = c.pushCut && argv.includes('push') ? 128 : r.status ?? 1; // (pushCut: it went through, and the line was cut before the answer)
