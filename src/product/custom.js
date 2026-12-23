// "Advanced: plugins and checks": what a team adds to a project without changing Test Lab. One optional key in the
// project file, `custom`; a project that uses none of it has no such key and behaves as if this file did not exist.
// Here: the shape, what is refused (each with a sentence), and the pure rules (quiet hours, what a brief says).
// The file is checked again every time it is used, not only when it is saved: it can be edited outside Test Lab.
const path = require('node:path');
const { repoProblem, remoteProblem, branchGlobProblem } = require('./publish-rules');
const { allowProblem } = require('./allow-rules');
const { codeIn, base } = require('./inline-code');

// (nothing is cut to size here: what is too long or too much is refused with its limit, see customProblems)
const str = (v) => (typeof v === 'string' ? v.trim() : '');
const list = (v) => (Array.isArray(v) ? v : []);
const pick = (v, allowed, dflt) => (allowed.includes(v) ? v : dflt);
const num = (v, dflt) => (v === '' || v == null ? dflt : Number.isFinite(Number(v)) ? Number(v) : String(v));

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
const SHELL = /^(sh|bash|rbash|zsh|dash|ksh|mksh|fish|ash|csh|tcsh|cmd|powershell|pwsh)$/;
// how much of each a project may hold
const MAX = { plugins: 8, args: 40, seconds: 600, never: 500, quiet: 20, budgets: 20, publish: 20, allow: 40, calls: 100000 };

// (an argument is kept as typed: a space at its end can matter to a program; empty ones at the end are dropped)
const cleanCommand = (x, timeoutSec, more = {}) => ({ argv: list(x?.argv).filter((a) => typeof a === 'string').filter((a, i, all) => i <= all.findLastIndex((x) => x !== '')), cwd: str(x?.cwd), timeoutSec: num(x?.timeoutSec, timeoutSec), ...more });
const strings = (v) => [...new Set(list(v).map(str).filter(Boolean))];
function shape(x = {}) {
  const ad = x?.admission ?? {}; const nv = ad.never ?? {}; const pb = x?.publish ?? {};
  return {
    plugins: { dirs: strings(x?.plugins?.dirs), ownSettings: x?.plugins?.ownSettings === true },
    rules: { source: str(x?.rules?.source) },
    gate: cleanCommand(x?.gate, 60),
    moveProof: cleanCommand(x?.moveProof, 60),
    admission: {
      command: cleanCommand(ad.command, 30, { deferCode: num(ad.command?.deferCode, 75) }),
      blackouts: list(ad.blackouts).map((b) => ({ days: DAYS.filter((d) => list(b?.days).includes(d)), from: str(b?.from), to: str(b?.to) })),
      never: { accounts: strings(nv.accounts), ids: strings(nv.ids), hosts: strings(nv.hosts).map((h) => h.toLowerCase()) },
    },
    budgets: list(x?.budgets).map((b) => ({ name: str(b?.name), limit: num(b?.limit, 0), per: pick(b?.per, PER, 'hour'), host: str(b?.host).toLowerCase() })),
    publish: { push: list(pb.push).map((r) => ({ remote: str(r?.remote), repo: str(r?.repo), branch: str(r?.branch) })), pr: list(pb.pr).map((r) => ({ repo: str(r?.repo) })) },
    allow: list(x?.allow).map((r) => ({ rule: str(r?.rule), reason: str(r?.reason) })),
    achilles: { follow: pick(x?.achilles?.follow, ['latest', 'bundled', 'pin'], 'latest'), version: x?.achilles?.follow === 'pin' ? str(x.achilles.version) : '' },
    report: { at: str(x?.report?.at), dir: str(x?.report?.dir) },
    signoff: { onlyWhenIAm: str(x?.signoff?.onlyWhenIAm) },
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
  if (c.argv.length > MAX.args) return `It has ${c.argv.length} lines; at most ${MAX.args} (the program and its arguments) are taken`;
  if (c.argv.some((a) => a.length > 1000)) return 'An argument is longer than 1,000 characters';
  if (!Number.isInteger(c.timeoutSec) || c.timeoutSec < 1 || c.timeoutSec > MAX.seconds) return `The time limit must be a whole number of seconds from 1 to ${MAX.seconds}`;
  if (c.deferCode !== undefined && (!Number.isInteger(c.deferCode) || c.deferCode < 1 || c.deferCode > 255)) return 'The exit code for "later" must be a whole number from 1 to 255';
  for (const a of args) for (const [, name] of a.matchAll(PLACEHOLDER)) if (!known.includes(name)) return `{${name}} has no meaning here. This command can use ${known.map((k) => `{${k}}`).join(', ')}`;
  // sh -c "check {type}" or node -e "…{type}…" would let a value from Jira be read as program code; so would a value that
  // names the script itself, or an option of the program that reads it
  const at = codeIn(c.argv); const held = (a) => /\{[a-z]+\}/.test(a);
  if (at.code != null && SHELL.test(base(c.argv[at.from]))) return 'Start the program or script itself, not a line for a shell to read (sh -c, cmd /c): values from Jira must never be read as commands';
  if (at.code != null && args.some(held)) return `A {value} cannot stand in or after program code given on the line (${c.argv[at.code].slice(0, 30)}): values from Jira must never be read as code. Put the code in a script and give it the {value} as an argument`;
  if (c.argv.slice(1, (at.script ?? at.program ?? 0) + 1).some(held)) return `A {value} cannot name what ${base(c.argv[at.from])} starts, or stand among its own options. Name the script first, then give it the {value} as an argument`;
  return null;
}
// Every reason this part of the project file is refused: [{ part, text }]. Nothing here looks at the disk (whether a
// folder exists is said when it is saved, and again when a run needs it).
function customProblems(c) {
  const out = []; if (!c) return out;
  const say = (part, text) => { if (text) out.push({ part, text }); };
  const many = (part, name, l, max) => say(part, l.length > max ? `${name}: ${l.length} are given; at most ${max} are taken` : null);
  const long = (part, name, v, max) => say(part, v.length > max ? `${name}: "${v.slice(0, 40)}…" has ${v.length.toLocaleString('en')} characters; at most ${max.toLocaleString('en')} are taken` : null);
  many('plugins', 'Plugins', c.plugins.dirs, MAX.plugins); for (const d of c.plugins.dirs) long('plugins', 'Plugins', d, 1000); long('rules', 'Rules file', c.rules.source, 1000);
  for (const k of Object.values(COMMANDS)) long(k.part, `${k.name}, its folder`, partOf(c, k.part).cwd, 1000);
  many('admission.blackouts', 'Quiet hours', c.admission.blackouts, MAX.quiet); many('budgets', 'Budgets', c.budgets, MAX.budgets); many('publish', 'Publishing, pushes', c.publish.push, MAX.publish); many('publish', 'Publishing, pull requests', c.publish.pr, MAX.publish); many('allow', 'Allow without asking', c.allow, MAX.allow);
  for (const [k, name] of [['accounts', 'accounts'], ['ids', 'ids'], ['hosts', 'hosts']]) { many('admission.never', `Never use, ${name}`, c.admission.never[k], MAX.never); for (const v of c.admission.never[k]) long('admission.never', 'Never use', v, 200); }
  for (const b of c.budgets) { long('budgets', 'Budget, what it is for', b.name, 80); say('budgets', b.limit !== 0 && (!Number.isInteger(b.limit) || b.limit > MAX.calls) ? `Budget "${b.name.slice(0, 80)}": the number of calls must be a whole number from 1 to ${MAX.calls.toLocaleString('en')}` : null); }
  for (const x of c.publish.push) { long('publish', 'Publishing, remote', x.remote, 80); long('publish', 'Publishing, repository', x.repo, 200); long('publish', 'Publishing, branch', x.branch, 200); } for (const x of c.publish.pr) long('publish', 'Publishing, repository', x.repo, 200);
  for (const x of c.allow) { long('allow', 'Allow without asking', x.rule, 300); long('allow', 'Allow without asking, the reason', x.reason, 300); }
  long('report', 'Daily report, its folder', c.report.dir, 1000);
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

// How many minutes of a week are left for a run to start in. A window set to 23:59 is meant to reach midnight, so what is
// left can be a few minutes and still mean "never".
function minutesLeft(blackouts) {
  const WEEK = 7 * 1440; const shut = new Uint8Array(WEEK); const min = (hm) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
  for (const b of blackouts ?? []) { if (!TIME.test(b.from) || !TIME.test(b.to)) continue; const from = min(b.from); const to = min(b.to) + (b.to <= b.from ? 1440 : 0); for (const d of b.days) { const day = DAYS.indexOf(d) * 1440; for (let i = from; i < to; i += 1) shut[(day + i) % WEEK] = 1; } }
  return shut.reduce((n, x) => n - x, WEEK);
}

module.exports = { blackoutNow, minutesLeft, shape, cleanCustom, customOf, customProblems, withPart, partOf, commandProblem, PARTS, COMMANDS, DAYS, DAY_NAME, TIME, HOST, NOTHING };
