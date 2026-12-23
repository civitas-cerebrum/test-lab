// Runs one of a team's commands: the program itself with its arguments, never a line for a shell. A value ({key},
// {type}…) comes from Jira or a draft, so it only ever becomes text inside one argument, and may not turn an argument
// into an option. It gets what a run gets, and no Claude or Jira sign-in; it has a time limit, and what it prints is
// cut and masked before anyone sees or keeps it.
const path = require('node:path'); const fs = require('node:fs'); const { spawn } = require('node:child_process');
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
function kill(child) {
  try { if (WIN) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => {}); else process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } }
}

// { ran, code, stdout, lines, error }: ran is false when it could not be started or did not end in time (error says why).
// lines: what it printed, masked and short enough to show (errLines: only what it wrote as errors).
function runCommand({ argv, cwd, timeoutSec, values = {}, env = {}, mask = (x) => x }) {
  return new Promise((resolve) => {
    const no = (error, more = {}) => resolve({ ran: false, code: null, stdout: '', lines: [], error, ...more });
    try { if (!fs.statSync(cwd).isDirectory()) return no(`its folder ${cwd} is not a folder`); } catch { return no(`its folder ${cwd} does not exist`); }
    const f = fill(argv, values); if (f.error) return no(f.error);
    const bin = program(argv[0], cwd); if (!bin) return no(`"${argv[0]}" was not found on this computer`);
    const l = launcher(bin);
    if (l.kind === 'shell') return no(`"${argv[0]}" can only be started through cmd.exe, which would read its arguments again. Name the program or script it starts instead`);
    let child; const out = { stdout: [], stderr: [] }; const size = { stdout: 0, stderr: 0 }; let late = false; let done = false;
    try { child = spawn(l.file, [...l.pre, ...f.argv.slice(1)], { cwd, env: { ...runEnv({ claudePath: 'none' }), ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: !WIN, shell: false }); } catch (err) { return no(`it could not be started (${err.code ?? err.message})`); }
    const finish = (r) => { if (done) return; done = true; clearTimeout(timer); clearTimeout(hard); resolve(r); };
    const text = (k) => mask(Buffer.concat(out[k]).toString('utf8'));
    const shown = (raw) => { const all = raw.split(/\r?\n/).map((x) => x.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trimEnd()).filter((x) => x.trim()); return [...all.slice(0, 12).map((x) => (x.length > 300 ? `${x.slice(0, 300)}…` : x)), ...(all.length > 12 ? [`(${all.length - 12} more lines)`] : [])]; };
    const lines = () => shown(`${text('stdout')}\n${text('stderr')}`);
    const timedOut = () => finish({ ran: false, code: null, stdout: text('stdout'), lines: lines(), error: `it did not finish within ${timeoutSec} second${timeoutSec === 1 ? '' : 's'} and was stopped` });
    let hard = null; const timer = setTimeout(() => { late = true; kill(child); hard = setTimeout(timedOut, 2000); }, timeoutSec * 1000);
    for (const k of ['stdout', 'stderr']) child[k].on('data', (d) => { if (size[k] < KEEP) { out[k].push(d.subarray(0, KEEP - size[k])); } size[k] += d.length; });
    child.on('error', (err) => finish({ ran: false, code: null, stdout: '', lines: [], error: err.code === 'EACCES' ? `"${argv[0]}" is not a program that can be started` : `it could not be started (${err.code ?? err.message})` }));
    child.on('close', (code, signal) => (late ? timedOut() : code == null ? finish({ ran: false, code: null, stdout: text('stdout'), lines: lines(), error: `it was ended by ${signal}` }) : finish({ ran: true, code, stdout: text('stdout'), lines: lines(), errLines: shown(text('stderr')), error: null })));
  });
}
// what it printed read as one JSON object, or null
function said(stdout) { const t = String(stdout ?? '').trim(); if (!t.startsWith('{')) return null; try { const j = JSON.parse(t); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { return null; } }

module.exports = { runCommand, said, fill };
