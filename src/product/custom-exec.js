// Runs one of a team's commands: the program itself with its arguments, never a line for a shell. A value ({key},
// {type}…) comes from Jira or a draft, so it only ever becomes text inside one argument, and may not turn an argument
// into an option. It gets what a run gets, and no Claude or Jira sign-in; it has a time limit, and what it prints is
// cut and masked before anyone sees or keeps it.
const path = require('node:path'); const fs = require('node:fs'); const { spawn, spawnSync } = require('node:child_process');
const { launcher, onPath } = require('../winbin');
const { runEnv } = require('./sessions');

const KEEP = 256 * 1024; // of each stream; the rest is read and dropped
const WIN = process.platform === 'win32';

// The program a first line names: by full path, by a path from the folder it runs in, or looked up as a terminal would.
function program(name, cwd) {
  if (path.isAbsolute(name) || /[\\/]/.test(name)) { const p = path.resolve(cwd, name); return fs.existsSync(p) ? p : null; }
  return onPath(name, WIN ? ['.exe', '.cmd', '.bat', '.com', ''] : ['']);
}
function fill(argv, values) {
  const out = [];
  for (const [i, a] of argv.entries()) {
    const b = i ? a.replace(/\{([a-z]+)\}/g, (m, k) => (k in values ? String(values[k] ?? '').replace(/[\0\r\n]+/g, ' ') : m)) : a;
    if (b !== a && b.startsWith('-') && !a.startsWith('-')) return { error: `the value for "${a}" starts with "-", which the program would read as an option` };
    out.push(b);
  }
  return { argv: out };
}
// at once: Test Lab is closing and does not wait for it
function killNow(child) { if (WIN) { try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 3000 }); } catch { /* gone */ } } else kill(child); }
function kill(child) {
  try { if (WIN) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => {}); else process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } }
}

// a terminal's colours and other codes, which are no part of the text: taken out before a secret is looked for in it
const plain = (s) => String(s ?? '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b[\]P^_][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g, '');

// { ran, code, said, unread, lines, error }: ran is false when it could not be started or did not end in time (error says why).
// said: the answer it printed as JSON (`fields`: what it may hold), null when it gave none; unread: why an answer cannot be told.
// alive: a Set the running programs are kept in, so that closing Test Lab can stop them.
// lines: what it printed, masked and short enough to show (errLines: only what it wrote as errors).
function runCommand({ argv, cwd, timeoutSec, values = {}, env = {}, mask: hide = (x) => x, fields = {}, alive = null }) {
  const mask = (s) => hide(plain(s));
  return new Promise((resolve) => {
    const no = (error, more = {}) => resolve({ ran: false, code: null, stdout: '', said: null, unread: null, lines: [], error, ...more });
    try { if (!fs.statSync(cwd).isDirectory()) return no(`its folder ${cwd} is not a folder`); } catch { return no(`its folder ${cwd} does not exist`); }
    if (alive?.closed) return no('Test Lab was closing');
    const f = fill(argv, values); if (f.error) return no(f.error);
    const bin = program(argv[0], cwd); if (!bin) return no(`"${argv[0]}" was not found on this computer`);
    const l = launcher(bin);
    if (l.kind === 'shell') return no(`"${argv[0]}" can only be started through cmd.exe, which would read its arguments again. Name the program or script it starts instead`);
    let child; const out = { stdout: [], stderr: [] }; const size = { stdout: 0, stderr: 0 }; let late = false; let done = false;
    try { child = spawn(l.file, [...l.pre, ...f.argv.slice(1)], { cwd, env: { ...runEnv({ claudePath: 'none' }), ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: !WIN, shell: false }); } catch (err) { return no(`it could not be started (${err.code ?? err.message})`); }
    alive?.add(child);
    const finish = (r) => { alive?.delete(child); if (done) return; done = true; clearTimeout(timer); clearTimeout(hard); resolve(r); };
    const text = (k) => mask(Buffer.concat(out[k]).toString('utf8'));
    const shown = (raw) => { const all = raw.split(/\r?\n/).map((x) => x.trimEnd()).filter((x) => x.trim()); return [...all.slice(0, 12).map((x) => (x.length > 300 ? `${x.slice(0, 300)}…` : x)), ...(all.length > 12 ? [`(${all.length - 12} more lines)`] : [])]; };
    const lines = () => shown(`${text('stdout')}\n${text('stderr')}`);
    const timedOut = () => finish({ ran: false, code: null, stdout: text('stdout'), lines: lines(), error: `it did not finish within ${timeoutSec} second${timeoutSec === 1 ? '' : 's'} and was stopped` });
    let hard = null; const timer = setTimeout(() => { late = true; kill(child); hard = setTimeout(timedOut, 2000); }, timeoutSec * 1000);
    for (const k of ['stdout', 'stderr']) child[k].on('data', (d) => { if (size[k] < KEEP) { out[k].push(d.subarray(0, KEEP - size[k])); } size[k] += d.length; });
    child.on('error', (err) => finish({ ran: false, code: null, stdout: '', lines: [], error: err.code === 'EACCES' ? `"${argv[0]}" is not a program that can be started` : `it could not be started (${err.code ?? err.message})` }));
    child.on('close', (code, signal) => (late ? timedOut() : code == null ? finish({ ran: false, code: null, stdout: text('stdout'), lines: lines(), error: `it was ended by ${signal}` }) : finish({ ran: true, code, stdout: text('stdout'), ...answerIn(text('stdout'), { fields, cut: size.stdout > KEEP, mask }), lines: lines(), errLines: shown(text('stderr')), error: null })));
  });
}
// What a check answers. Nothing, or plain words: its exit code says it all. As soon as there is a { or [ in it, it means to
// say more, and all of it has to be readable: one JSON object, only fields the check may use, each of its type. Anything
// else is not taken for a yes, whatever the code was: a "no" may be in the part that cannot be read.
const IS = {
  flag: [(v) => typeof v === 'boolean', 'true or false'], text: [(v) => typeof v === 'string' && !!v.trim(), 'a text'], texts: [(v) => Array.isArray(v) && v.every((x) => typeof x === 'string'), 'a list of texts'],
  seconds: [(v) => typeof v === 'number' && Number.isFinite(v) && v >= 0, 'a number of seconds'], reason: [(v) => typeof v === 'boolean' || (typeof v === 'string' && !!v.trim()), 'a text, true or false'],
};
function answerIn(stdout, { fields, cut = false, mask = (x) => x }) {
  const t = String(stdout ?? '').trim(); const no = (why) => ({ said: null, unread: `the check's answer could not be read: ${why}` });
  if (cut) return no(`it is longer than ${KEEP / 1024} kB`);
  if (!/[{[]/.test(t)) return { said: null, unread: null };
  let j; try { j = JSON.parse(t); } catch { return no('it is not one JSON object and nothing else'); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return no('it is not one JSON object');
  const said = {};
  for (const [k, v] of Object.entries(j)) {
    if (!Object.hasOwn(fields, k)) return no(`"${mask(k).slice(0, 40)}" is not a field it may use (they are ${Object.keys(fields).join(', ')})`);
    if (v === null && k !== 'ok') continue; // as if it was not there
    const [is, name] = IS[fields[k]]; if (!is(v)) return no(`"${k}" must be ${name}`);
    said[k] = typeof v === 'string' ? mask(v) : Array.isArray(v) ? v.map(mask) : v;
  }
  return { said, unread: null };
}

module.exports = { runCommand, killNow, answerIn, fill };
