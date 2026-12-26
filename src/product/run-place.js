// A run's own place on this computer. Two things the text of a command cannot settle:
// - which adb it reaches. The run finds another adb first, on its PATH and in its Android SDK folder (links to the owner's
//   SDK, which is not touched). It hands a call on only for a phone this run has (phones.js marks those), so a script, a
//   variable or a tool that starts adb itself is held to the lease as well.
// - what it leaves running. Every shell command writes down its process group, and every process carries the place's
//   name in its environment; at the end of the run those are stopped, before its phones are let go. The adb server, which
//   everybody shares, stays.
// The lines (shell) go into the session's CLAUDE_ENV_FILE by its start hook. Claude Code sources that before each command,
// after the owner's own shell profile: a profile that puts the SDK first on the PATH does not get around it. Not on
// Windows: there only the text of the commands is checked, and nothing is written (a line that is no plain NAME=value
// would keep the file's other values from Claude Code's PowerShell commands).
// A session lives on while Test Lab is closed, and so does its place: at() finds it again.
'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const { createHash } = require('node:crypto'); const { execFile, spawnSync } = require('node:child_process');

const MARK = 'TEST_LAB_PLACE'; const FRESH_MIN = 10; // as long as a lease lives without a heartbeat (device-leases.js)
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const NAME = /^[A-Za-z0-9_][A-Za-z0-9._:-]*$/; // a udid as a file name; the script below asks the same

const script = ({ held, real }) => `#!/bin/sh
# Written by Test Lab: adb for one run. It goes on to the real adb for a phone this run has.
held=${q(held)}
serial=; named=; other=; sub=; skip=
for a in "$@"; do
  case "$skip" in s) serial=$a; skip=; continue;; x) skip=; continue;; esac
  case "$a" in
    -s) named=1; skip=s;; -s?*) named=1; serial=\${a#-s};;
    -d|-e) other=1;; -t) other=1; skip=x;; -t?*) other=1;;
    -H|-P|-L) skip=x;; -*) sub=\${sub:-$a};;
    *) sub=$a; break;;
  esac
done
case "$sub" in
  ''|devices|version|help|start-server|connect|pair|mdns|keygen|host-features|track-devices|--version|--help) exec ${real} "$@";;
esac
no() { echo "Test Lab: adb did not run. $1 One phone is used by one run at a time. Name the phone in a command of its own, adb -s <udid> get-state: Test Lab gives it to this run when it is free." >&2; exit 1; }
[ -z "$other" ] || no "-d, -e and -t do not say which phone is meant."
if [ -z "$named" ]; then serial=\${ANDROID_SERIAL:-}; fi
if [ -z "$named$serial" ]; then
  n=0; for f in "$held"/*; do [ -f "$f" ] && [ -n "$(find "$f" -mmin -${FRESH_MIN} 2>/dev/null)" ] && { n=$((n + 1)); serial=\${f##*/}; }; done
  [ "$n" -eq 1 ] || no "The command does not say which phone it means, and this run has $n."
fi
case "$serial" in ''|[!A-Za-z0-9_]*|*[!A-Za-z0-9._:-]*) no "That is not the name of a phone.";; esac
[ -f "$held/$serial" ] && [ -n "$(find "$held/$serial" -mmin -${FRESH_MIN} 2>/dev/null)" ] || no "This run does not have the phone $serial."
ANDROID_SERIAL=$serial; export ANDROID_SERIAL
exec ${real} "$@"
`;

/* ---------- the processes ---------- */
const PS = ['-Aww', ...(process.platform === 'darwin' ? ['-E'] : []), '-o', 'pid=,ppid=,pgid=,lstart=,command=']; const PS_OPTS = { env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, encoding: 'utf8', maxBuffer: 128 << 20, timeout: 8000 };
function parse(out) { return String(out ?? '').split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/.exec(l)).filter(Boolean).map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), at: Date.parse(m[4]) / 1000, text: m[5] })); }
const carries = (p, id) => { if (process.platform === 'darwin') return `${p.text} `.includes(` ${MARK}=${id} `); try { return `\0${fs.readFileSync(`/proc/${p.pid}/environ`, 'latin1')}`.includes(`\0${MARK}=${id}\0`); } catch { return false; } };
const SERVER = /\badb\b.*\bfork-server\b/;
// The processes of one place. A group counts while its first process is the one that was written down: the system may have
// given the number to somebody else since. The runtime itself (a child of this process) is ended by the SDK, not here.
function ours(list, id, groups) {
  const by = new Map(list.map((p) => [p.pid, p])); const of = new Set(groups.filter(([g, at]) => { const lead = by.get(g); return !lead || (lead.pgid === g && lead.at <= at + 3); }).map(([g]) => g));
  const mine = new Set(list.filter((p) => of.has(p.pgid) || carries(p, id)).map((p) => p.pid)); for (let more = true; more;) { more = false; for (const p of list) if (!mine.has(p.pid) && mine.has(p.ppid)) { mine.add(p.pid); more = true; } }
  return [...mine].filter((pid) => { const p = by.get(pid); return pid > 1 && pid !== process.pid && p.ppid !== process.pid && !SERVER.test(p.text.split(` ${MARK}=`)[0]); });
}
const signal = (pids, s) => { for (const pid of pids) { try { process.kill(pid, s); } catch { /* gone */ } } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const groupsOf = (file) => { try { return fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter(([g, at]) => g > 1 && at > 0); } catch { return []; } };
const list = () => new Promise((r) => { execFile('ps', PS, PS_OPTS, (_, out) => r(parse(out))); });
const listNow = () => parse(spawnSync('ps', PS, PS_OPTS).stdout);
async function stopAll(id, file) {
  for (const s of ['SIGTERM', 'SIGKILL', 'SIGKILL']) { const l = ours(await list(), id, groupsOf(file)); if (!l.length) return; signal(l, s); for (const end = Date.now() + 1500; l.some(alive) && Date.now() < end;) await wait(25); }
}
function stopAllNow(id, file) { const nap = new Int32Array(new SharedArrayBuffer(4)); for (const s of ['SIGTERM', 'SIGKILL']) { const l = ours(listNow(), id, groupsOf(file)); if (!l.length) return; signal(l, s); for (let i = 0; i < 16 && l.some(alive); i += 1) Atomics.wait(nap, 0, 0, 25); } }

// root: Test Lab's own folder for these. adb(): the real one (device.js findAdb). env: what a run starts from
function createPlaces({ root, adb = () => null, env: base = process.env } = {}) {
  const none = { env: {}, hold() {}, drop() {}, end: async () => {}, endNow() {} }; if (!root || process.platform === 'win32') return { open: () => none, at: () => none, names: () => [], sweep: async () => {} };
  // env: the project's own variables; an SDK it names is the one its runs use. The rest is findAdb's to say, which in a
  // window check is only ever the stand-in
  const real = (env) => { const said = (base.TEST_LAB_ADB || base.TEST_LAB_HARNESS ? [] : [env.ANDROID_HOME, env.ANDROID_SDK_ROOT]).filter(Boolean).map((d) => path.join(d, 'platform-tools', 'adb')).find(isFile); const x = said ?? adb(); if (!x) return null; const file = typeof x === 'string' ? x : x.file; return { file, line: typeof x === 'string' ? q(x) : `env ELECTRON_RUN_AS_NODE=1 ${[x.file, ...(x.pre ?? [])].map(q).join(' ')}` }; };
  const isOurs = () => { try { const s = fs.lstatSync(root); return s.isDirectory() && (!process.getuid || s.uid === process.getuid()); } catch { return false; } };
  const gone = () => { try { fs.rmdirSync(root); } catch { /* another run has a place in it */ } }; // the last place takes the folder of the places along
  function open(name, { env: own = {}, adb: withAdb = true } = {}) { // adb: false: phones are not shared here, so adb is left alone
    if (!/^[\w.-]+$/.test(name)) return none;
    // a temp folder that is not ours alone: no place, and the text of the commands is still checked
    try { fs.mkdirSync(root, { recursive: true, mode: 0o700 }); if (!isOurs()) return none; return make(name, own, withAdb); } catch { return none; }
  }
  function make(name, own, withAdb) {
    const dir = path.join(root, name); const held = path.join(dir, 'held'); const groups = path.join(dir, 'groups'); const from = { ...base, ...own }; const env = { [MARK]: name, CLAUDE_ENV_FILE: path.join(dir, 'env.sh') };
    fs.mkdirSync(held, { recursive: true, mode: 0o700 }); const lines = []; const a = withAdb ? real(own) : null;
    if (a) {
      const sdk = path.basename(path.dirname(a.file)) === 'platform-tools' ? path.dirname(path.dirname(a.file)) : null; const home = path.join(dir, 'sdk'); const bin = path.join(home, 'platform-tools'); fs.mkdirSync(bin, { recursive: true });
      const link = (at, to, not) => { for (const n of fs.readdirSync(at)) if (n !== not) { try { fs.symlinkSync(path.join(at, n), path.join(to, n)); } catch { /* there already */ } } };
      if (sdk) { link(sdk, home, 'platform-tools'); link(path.join(sdk, 'platform-tools'), bin, 'adb'); env.ANDROID_HOME = home; env.ANDROID_SDK_ROOT = home; }
      fs.writeFileSync(path.join(bin, 'adb'), script({ held, real: a.line }), { mode: 0o755 }); env.PATH = `${bin}${path.delimiter}${from.PATH ?? '/usr/bin:/bin'}`;
      lines.push('unalias adb 2>/dev/null', 'unset -f adb 2>/dev/null', `export PATH=${q(bin)}:"$PATH"`, ...(sdk ? [`export ANDROID_HOME=${q(home)} ANDROID_SDK_ROOT=${q(home)}`] : []));
    }
    const shell = `${[`export ${MARK}=${q(name)}`, ...lines, `echo "$$ $(date +%s)" >> ${q(groups)} 2>/dev/null`, 'true'].join('\n')}\n`; fs.writeFileSync(path.join(dir, 'env.sh'), shell);
    return { env, shell, ...handle(name) };
  }
  function handle(name) {
    const dir = path.join(root, name); const held = path.join(dir, 'held'); const groups = path.join(dir, 'groups');
    const file = (udid) => (NAME.test(udid) ? path.join(held, udid) : null); const clear = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* the next start clears it */ } gone(); };
    return {
      held, hold(udid) { const f = file(udid); try { if (f) fs.writeFileSync(f, ''); } catch { /* the place is gone: adb refuses */ } }, drop(udid) { const f = file(udid); if (f) fs.rmSync(f, { force: true }); },
      // no phone any more at once, then what still runs, then the folder
      async end() { fs.rmSync(held, { recursive: true, force: true }); await stopAll(name, groups).catch(() => {}); clear(); }, endNow() { try { fs.rmSync(held, { recursive: true, force: true }); stopAllNow(name, groups); } catch { /* the next start does it */ } clear(); },
      marksForTest: () => fs.readdirSync(held).map((n) => path.join(held, n)), groupsForTest: () => groups,
    };
  }
  const names = () => { try { return isOurs() ? fs.readdirSync(root).filter((n) => /^[\w.-]+$/.test(n)) : []; } catch { return []; } };
  const at = (name) => (names().includes(name) ? handle(name) : none);
  // what a Test Lab that crashed left: its places, with what still runs in them
  async function sweep(keep = []) { if (!isOurs()) return; let names = []; try { names = fs.readdirSync(root); } catch { return; } for (const n of names) if (!keep.includes(n)) { fs.rmSync(path.join(root, n, 'held'), { recursive: true, force: true }); await stopAll(n, path.join(root, n, 'groups')).catch(() => {}); fs.rmSync(path.join(root, n), { recursive: true, force: true }); } gone(); }
  return { open, at, names, sweep };
}
// Where the places of the Test Lab with this data folder are
const placesOf = (data) => path.join(os.tmpdir(), `test-lab-runs-${createHash('sha256').update(data).digest('hex').slice(0, 12)}`);
module.exports = { createPlaces, placesOf };
