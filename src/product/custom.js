// "Your team's rules and tools": what a team adds to a project without changing Test Lab. One optional key in the
// project file, `custom`; a project that uses none of it has no such key and behaves as if this file did not exist.
// Here: the shape, what is refused (each with a sentence), and the pure rules (quiet hours, what a brief says).
// The file is checked again every time it is used, not only when it is saved: it can be edited outside Test Lab.
const path = require('node:path');
const { repoProblem, remoteProblem, branchGlobProblem } = require('./publish-rules');
const { allowProblem } = require('./allow-rules');

const str = (v, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const list = (v, max = 50) => (Array.isArray(v) ? v.slice(0, max) : []);
const pick = (v, allowed, dflt) => (allowed.includes(v) ? v : dflt);
const whole = (v, min, max, dflt) => { const n = Math.round(Number(v)); return Number.isFinite(n) && v !== '' && v != null ? Math.max(min, Math.min(max, n)) : dflt; };

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DAY_NAME = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const HOST = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
const PER = ['hour', 'day', 'run'];
// the parts Settings saves one at a time
const PARTS = ['plugins', 'rules', 'gate', 'moveProof', 'admission.command', 'admission.blackouts', 'admission.never', 'budgets', 'publish', 'allow', 'achilles', 'report', 'signoff'];
// The commands Test Lab itself runs for a team, and what each may be told. A value from Jira (a type, a status) only
// ever becomes one argument of the program, never part of a command line.
const COMMANDS = {
  gate: { part: 'gate', name: 'Check before anything is posted', when: 'before anything of a draft is sent, once for each thing that would be sent', values: ['kind', 'file', 'key', 'type', 'from', 'to', 'run'] },
  moveProof: { part: 'moveProof', name: 'Proof before the sign-off move', when: 'before a passed ticket is moved', values: ['key', 'type', 'from', 'to', 'run', 'file'] },
  admission: { part: 'admission.command', name: 'Check before a run starts', when: 'before a run of a ticket starts or continues', values: ['key', 'type', 'from'] },
};
const PLACEHOLDER = /\{([a-z]+)\}/g;
const SHELL = /^(sh|bash|zsh|dash|ksh|fish|cmd|powershell|pwsh)(\.exe)?$/i;

// (an argument is kept as typed: a space at its end can matter to a program; only the whole list is bounded)
const cleanCommand = (x, timeoutSec, more = {}) => ({ argv: list(x?.argv, 40).filter((a) => typeof a === 'string').map((a) => a.slice(0, 1000)).filter((a, i, all) => i <= all.findLastIndex((x) => x !== '')), cwd: str(x?.cwd, 1000), timeoutSec: whole(x?.timeoutSec, 1, 600, timeoutSec), ...more });
const strings = (v, n = 50, max = 200) => [...new Set(list(v, n).map((x) => str(x, max)).filter(Boolean))];
function shape(x = {}) {
  const ad = x?.admission ?? {}; const nv = ad.never ?? {}; const pb = x?.publish ?? {};
  return {
    plugins: { dirs: strings(x?.plugins?.dirs, 8, 1000), ownSettings: x?.plugins?.ownSettings === true },
    rules: { source: str(x?.rules?.source, 1000) },
    gate: cleanCommand(x?.gate, 60),
    moveProof: cleanCommand(x?.moveProof, 60),
    admission: {
      command: cleanCommand(ad.command, 30, { deferCode: whole(ad.command?.deferCode, 1, 255, 75) }),
      blackouts: list(ad.blackouts, 20).map((b) => ({ days: DAYS.filter((d) => list(b?.days, 7).includes(d)), from: str(b?.from, 5), to: str(b?.to, 5) })),
      never: { accounts: strings(nv.accounts), ids: strings(nv.ids), hosts: strings(nv.hosts).map((h) => h.toLowerCase()) },
    },
    budgets: list(x?.budgets, 20).map((b) => ({ name: str(b?.name, 80), limit: whole(b?.limit, 0, 100000, 0), per: pick(b?.per, PER, 'hour'), host: str(b?.host, 253).toLowerCase() })),
    publish: { push: list(pb.push, 20).map((r) => ({ remote: str(r?.remote, 80), repo: str(r?.repo, 200), branch: str(r?.branch, 200) })), pr: list(pb.pr, 20).map((r) => ({ repo: str(r?.repo, 200) })) },
    allow: list(x?.allow, 40).map((r) => ({ rule: str(r?.rule, 300), reason: str(r?.reason, 300) })),
    achilles: { follow: pick(x?.achilles?.follow, ['latest', 'bundled', 'pin'], 'latest'), version: x?.achilles?.follow === 'pin' ? str(x.achilles.version, 20) : '' },
    report: { at: str(x?.report?.at, 5), dir: str(x?.report?.dir, 1000) },
    signoff: { onlyWhenIAm: str(x?.signoff?.onlyWhenIAm, 40) },
  };
}
const NOTHING = shape();
const PLAIN = JSON.stringify(NOTHING);
// what is stored: null when nothing differs from the defaults, so the key stays out of the file
function cleanCustom(x) { if (!x || typeof x !== 'object') return null; const c = shape(x); return JSON.stringify(c) === PLAIN ? null : c; }
// what is used: always whole (the defaults where the project says nothing), null for a project without any of it
const customOf = (project) => cleanCustom(project?.custom);
const partOf = (c, part) => part.split('.').reduce((o, k) => o?.[k], c);
function withPart(stored, part, value) {
  if (!PARTS.includes(part)) throw new Error('No such setting');
  const c = JSON.parse(JSON.stringify(shape(stored ?? {}))); const [a, b] = part.split('.');
  if (b) c[a][b] = value; else c[a] = value;
  return c;
}

function commandProblem(id, c) {
  if (!c.argv.length) return c.cwd ? 'Give the command, one argument on each line, or empty its folder' : null;
  const known = COMMANDS[id].values; const [bin, ...args] = c.argv;
  if (!bin.trim()) return 'The first line is the program to start; it is empty';
  if (/\{[a-z]+\}/.test(bin)) return 'The program itself (the first line) cannot hold a {value}';
  if (c.argv.some((a) => /[\0\r\n]/.test(a))) return 'An argument cannot hold a line break';
  if (c.cwd && !path.isAbsolute(c.cwd)) return 'Give the full path of the folder the command runs in, or leave it empty for the project folder';
  for (const a of args) for (const [, name] of a.matchAll(PLACEHOLDER)) if (!known.includes(name)) return `{${name}} has no meaning here. This command can use ${known.map((k) => `{${k}}`).join(', ')}`;
  // sh -c "check {type}" would let a value from Jira be read as shell code
  if (SHELL.test(path.win32.basename(bin)) && args.some((a) => /^(-[a-z]*c|\/c|\/k|-command|-encodedcommand)$/i.test(a))) return 'Start the program or script itself, not a line for a shell to read (sh -c, cmd /c): values from Jira must never be read as commands';
  return null;
}
// Every reason this part of the project file is refused: [{ part, text }]. Nothing here looks at the disk (whether a
// folder exists is said when it is saved, and again when a run needs it).
function customProblems(c) {
  const out = []; if (!c) return out;
  const say = (part, text) => { if (text) out.push({ part, text }); };
  for (const d of c.plugins.dirs) if (!path.isAbsolute(d)) say('plugins', `Give the full path of the plugin folder "${d}"`);
  say('rules', sourceProblem(c.rules.source));
  for (const [id, k] of Object.entries(COMMANDS)) { const why = commandProblem(id, partOf(c, k.part)); say(k.part, why && `${k.name}: ${why}`); }
  for (const b of c.admission.blackouts) say('admission.blackouts', !b.days.length ? 'Quiet hours: choose at least one day' : !TIME.test(b.from) || !TIME.test(b.to) ? 'Quiet hours: give both times as HH:MM, such as 22:00' : b.from === b.to ? 'Quiet hours: the start and the end are the same time' : null);
  const nv = c.admission.never;
  // a short word would match in the middle of ordinary commands and stop every run
  for (const v of [...nv.accounts, ...nv.ids]) say('admission.never', v.length < 3 ? `Never use: "${v}" is too short to look for; give at least 3 characters` : null);
  for (const h of nv.hosts) say('admission.never', HOST.test(h) ? null : `Never use: "${h}" is not a host name. Give it without https:// and without a path, such as pay.example.com`);
  const seen = new Set();
  for (const b of c.budgets) {
    say('budgets', !b.name ? 'Budget: say what it is for, such as "payment sandbox"' : b.limit < 1 ? `Budget "${b.name}": give the number of calls, 1 or more` : b.host && !HOST.test(b.host) ? `Budget "${b.name}": "${b.host}" is not a host name. Give it without https:// and without a path` : seen.has(b.name.toLowerCase()) ? `Two budgets are called "${b.name}"` : null);
    seen.add(b.name.toLowerCase());
  }
  for (const r of c.publish.push) say('publish', remoteProblem(r.remote) ?? repoProblem(r.repo) ?? branchGlobProblem(r.branch));
  for (const r of c.publish.pr) say('publish', repoProblem(r.repo));
  for (const r of c.allow) say('allow', allowProblem(r.rule) ?? (r.reason.length < 5 ? `Say why "${r.rule}" is allowed: the reason stands in the log beside every use` : null));
  if (c.achilles.follow === 'pin') say('achilles', /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(c.achilles.version) ? null : 'Give the exact Achilles version, such as 0.2.7');
  if (c.report.at || c.report.dir) say('report', !TIME.test(c.report.at) ? 'Daily report: give the time as HH:MM, such as 18:00' : !c.report.dir ? 'Daily report: give the folder it is written to' : !path.isAbsolute(c.report.dir) ? 'Daily report: give the full path of the folder' : null);
  if (c.signoff.onlyWhenIAm) say('signoff', /^(assignee|reporter|customfield_\d{1,8})$/.test(c.signoff.onlyWhenIAm) ? null : 'Choose the Jira field that must name you');
  return out;
}
function sourceProblem(s) {
  if (!s) return null;
  if (/^[a-z][a-z0-9+.-]+:\/\//i.test(s)) {
    let u; try { u = new URL(s); } catch { return `"${s}" is not a web address`; }
    if (u.protocol !== 'https:') return 'The rules address must start with https://';
    if (u.username || u.password) return 'The rules address cannot hold a user name or password: it would be stored in the project file';
    return null;
  }
  if (/(^|[\\/])\.env[^\\/]*$/i.test(s)) return 'A .env file cannot be the rules file: its text would be given to Claude';
  return null;
}

// Quiet hours: is `at` inside one, and when does it end (hours that follow on each other count as one). A window that
// ends before it starts runs into the next day and belongs to the day it starts on. The computer's own clock.
function blackoutNow(blackouts, at = new Date()) {
  const on = (list, now) => {
    let end = null;
    for (const b of list) for (const back of [0, 1]) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back); if (!b.days.includes(DAYS[(day.getDay() + 6) % 7])) continue;
      const time = (hm, plus = 0) => { const [h, m] = hm.split(':').map(Number); return new Date(day.getFullYear(), day.getMonth(), day.getDate() + plus, h, m); };
      const from = time(b.from); const to = time(b.to, b.to <= b.from ? 1 : 0);
      if (now >= from && now < to && (!end || to > end)) end = to;
    }
    return end;
  };
  let until = on(blackouts ?? [], at); if (!until) return null;
  for (let i = 0; i < 14; i += 1) { const next = on(blackouts, until); if (!next) break; until = next; }
  return { until };
}

module.exports = { blackoutNow, shape, cleanCustom, customOf, customProblems, withPart, partOf, commandProblem, PARTS, COMMANDS, DAYS, DAY_NAME, TIME, HOST, NOTHING };
