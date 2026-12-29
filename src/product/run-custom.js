// The second guard of a session: a team's never-use list, its call budgets, and the log of what its allow rules let
// through. It stands beside run-hook.js (publishing, reads outside the project), which is the same for every run; this one
// is only in the settings of a run whose project asks for it (for a run that was started before it did, run-hook.js asks it). Claude Code starts it with Node before a tool call, gives
// it the call on stdin and takes the strictest answer of the two. Copied out of the app: it needs only Node itself and
// run-hook.js beside it, which says what tools run commands.
//   node run-custom.js pre <the session's folder>
// The folder holds team.json, written by Test Lab before every start and again when the rules change while the run works,
// so it is read anew at every call. When that cannot be read the call is refused:
// better a run that stops than one that quietly lost its rules.
const fs = require('node:fs'); const path = require('node:path'); const crypto = require('node:crypto');
const { commandOf } = require('./run-hook');

const deny = (why) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } });
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// what a command says once its quotes and escapes are gone too: pay".example".com names pay.example.com
const readings = (text) => { const t = String(text ?? '').toLowerCase(); const out = [t, t.replace(/["'`\\]|\$(?=["'])/g, '')]; try { out.push(decodeURIComponent(t.replace(/%(?![0-9a-f]{2})/g, '%25'))); } catch { /* as it is */ } return out; };
const word = (v) => new RegExp(`(?<![a-z0-9])${esc(v.toLowerCase())}(?![a-z0-9])`);
// the host itself and any name under it; not a longer name that only begins with it
const hostRe = (h) => new RegExp(`(?<![a-z0-9-])${esc(h.toLowerCase())}(?![a-z0-9-]|\\.[a-z0-9])`);

function neverUsed(text, never = {}) {
  const all = readings(text);
  for (const [what, list, re] of [['account', never.accounts, word], ['id', never.ids, word], ['host', never.hosts, hostRe]]) for (const v of list ?? []) if (all.some((t) => re(v).test(t))) return { what, value: v };
  return null;
}

// Looking for a name in files is not using it. Only the plainest search counts as one: grep or Select-String as the only
// command (what it reads may come from cat or Get-Content), its search text one plain word or a text in quotes that no shell
// changes. Answers the command without that text, so the name is still found anywhere else, as in \\\\host\\share; null: not such
// a search. No option that names a file or starts a program (grep -f, rg --pre), no redirect (/dev/tcp/host), no second command.
const TEXT = String.raw`('[\x20-\x26\x28-\x7e]+'|"[\x20\x23\x25-\x5b\x5d-\x5f\x61-\x7e]+"|\w[\w.@-]*)`; const FILES = String.raw`(?:\s+[\w.*/~][\w.*/~-]*)`; const PS_FILES = String.raw`(?:\s+(?:-[a-z]+\s+)?[\w.*\\/~][\w.*\\/~:,-]*)`;
const VALUED = String.raw`(?:\s+(?:-[mABC]|--max-count(?=[\s=]))(?:\s+|=)?\d+|\s+(?:-[gt]|--(?:glob|iglob|type|type-not|include|exclude|exclude-dir)(?=[\s=]))(?:\s+|=)?(?:'[\x20-\x26\x28-\x7e]+'|"[\x20\x23\x25-\x5b\x5d-\x5f\x61-\x7e]+"|[\w.*/][\w.*/-]*))`; // which files, how many lines (rg -g "*.ts"): only looked with, and the name is still found in it
const GREP = new RegExp(String.raw`^\s*(?:cat${FILES}+\s*\|\s*)?(?:[ef]?grep|rg)(?:${VALUED}|\s+-[rRnNiIlLcowhHsEFPvxq]+)*(?:\s+-e)?\s+${TEXT}(?:${FILES}|${VALUED}|\s+-[rRnNiIlLcowhHsEFPvxq]+)*\s*$`, 'd');
const SELECT = new RegExp(String.raw`^\s*(?:(?:get-content|gc|get-childitem|gci)(?:${PS_FILES}|\s+-(?:recurse|file|raw))*\s*\|\s*)?(?:select-string|sls)(?:\s+-path\s+[\w.*\\/~][\w.*\\/~:,-]*|\s+-(?:simplematch|casesensitive|list|quiet|allmatches|notmatch))*(?:\s+-pattern)?\s+${TEXT}(?:\s+-path(?=\s+[^-])|\s+-(?:simplematch|casesensitive|list|quiet|allmatches|notmatch)|\s+[\w.*\\/~][\w.*\\/~:,-]*)*\s*$`, 'di');
function besideSearch(command, tool) {
  const m = (tool === 'PowerShell' ? SELECT.exec(command) : null) ?? GREP.exec(command); if (!m || /[\r\n]/.test(command.trim()) || /^['"]?-/.test(m[1])) return null; // (a text that begins with - is an option)
  const [from, to] = m.indices[1]; return command.slice(0, from) + command.slice(to);
}

// How many calls a command makes to a host: the simple commands in it that start curl or one like it and name the host,
// each once for every address it gives. A loop counts once; what a script or a test sends is not seen here.
const CALLERS = /^(curl|wget|http|https|xh|xhs|httpie|iwr|irm|invoke-webrequest|invoke-restmethod|start-bitstransfer)(\.exe)?$/;
const CALLS = /\b(curl|wget|xh|iwr|irm|invoke-webrequest|invoke-restmethod|start-bitstransfer|webclient|httpclient)\b/; // … anywhere in it
const PS_SET = /^\s*(\[[\w.]+\]\s*)*\$[\w:]+\s*[-+*/]?=\s*/; // $r = iwr …
const SKIP = /^(sudo|env|command|time|nohup|exec|then|do|else|if|while|until|!|\{|\w+=.*)$/;
function callsTo(command, host) {
  const re = hostRe(host); let n = 0; let caller = false;
  for (const part of readings(command)[1].split(/[;&|\n(){}]+/)) {
    const words = part.replace(PS_SET, '').trim().split(/\s+/).filter(Boolean); while (words.length && SKIP.test(words[0])) words.shift();
    if (!words.length || !CALLERS.test(words[0].split(/[\\/]/).at(-1))) continue;
    caller = true; n += words.slice(1).filter((w, i, a) => re.test(w) && !/^(-h|--header)$/.test(a[i - 1] ?? '') && !w.startsWith('host:')).length;
  }
  // the host stands elsewhere in the command (in a variable, say) than in the call: one call at least
  return n || ((caller || CALLS.test(readings(command)[1])) && readings(command).some((t) => re.test(t)) ? 1 : 0);
}

const WINDOW = { hour: 3600e3, day: 24 * 3600e3, run: Infinity };
// Every call is one line added to a file, in the order they came, with the limits it was held to:
//   { t, id, run, of: [{ name, n, had, max: [[limit, per], …] }] }      had: calls of this run counted by an earlier Test Lab
// Which calls went follows from the file alone, for whoever reads it and whenever: two calls at the same moment cannot both
// take the last place, a refused one never counts, and a limit changed later changes nothing about the calls before it.
// ok: what became of it, written when older lines are taken out (tidy).
// An earlier Test Lab wrote { t, id, name, n }, one for each budget and without the limit. { old: { name: [[limit, per]] } } is
// the limit those lines were held to, as far as it is known; the first one that names a budget counts.
const parsed = (lines) => lines.flatMap((l) => { try { const j = JSON.parse(l); return j && typeof j === 'object' ? [j] : []; } catch { return []; } });
const oldLine = (j) => !j.of && !j.old && typeof j.name === 'string' && j.n > 0;
function oldLimits(all) { const m = new Map(); for (const j of all) for (const [name, max] of Object.entries(j.old ?? {})) if (!m.has(name)) m.set(name, max); return m; }
function replay(all) {
  const limits = oldLimits(all); const taken = new Map(); const out = [];
  for (const j of all) {
    const of = Array.isArray(j.of) ? j.of : oldLine(j) ? [{ name: j.name, n: j.n, max: limits.get(j.name) ?? [] }] : null; if (!of) { out.push({ j, ok: null }); continue; }
    let no = null;
    if (typeof j.ok !== 'boolean') for (const a of of) for (const [limit, per] of a.max ?? []) {
      const before = (taken.get(a.name) ?? []).filter((x) => (per === 'run' ? x.run === j.run : j.t - x.t < WINDOW[per])); let used = before.reduce((s, x) => s + x.n, per === 'run' ? a.had ?? 0 : 0);
      if (used + a.n <= limit || no) continue; no = { name: a.name, limit, per, used, n: a.n, again: null };
      if (per !== 'run' && a.n <= limit) for (const x of before.sort((p, q) => p.t - q.t)) { used -= x.n; if (used + a.n <= limit) { no.again = x.t + WINDOW[per]; break; } } // (when enough of them are out of the window)
    }
    const ok = typeof j.ok === 'boolean' ? j.ok : !no; if (ok) for (const a of of) (taken.get(a.name) ?? taken.set(a.name, []).get(a.name)).push({ t: j.t, n: a.n, run: j.run });
    out.push({ j, ok, no });
  }
  return out;
}
const linesOf = (file) => { try { return parsed(fs.readFileSync(file, 'utf8').split('\n')); } catch (err) { if (err.code === 'ENOENT') return []; throw err; } };
// Says once under which limits the lines of an earlier Test Lab were written: before those limits change, or at the next call.
// Of two limits on one name (a change nobody has confirmed) the larger one: rather a refused call counted than one that went
// forgotten. Two that cannot be compared say nothing, and without a limit every line counts.
function markOld(file, budgets, now = Date.now()) {
  const all = linesOf(file); const known = oldLimits(all); const old = {};
  for (const name of new Set(all.filter(oldLine).map((j) => j.name))) { const mine = budgets.filter((b) => b.name === name); if (!known.has(name) && mine.length && mine.every((b) => b.per === mine[0].per)) old[name] = [[Math.max(...mine.map((b) => b.limit)), mine[0].per]]; }
  if (Object.keys(old).length) fs.appendFileSync(file, `${JSON.stringify({ t: now, old })}\n`);
}
// The file made shorter. Calls older than two days matter to no hour and no day any more, only to a budget per run: they
// become one line for each run, with their sum, which goes after a month. Every other line keeps what became of it, for
// that may hang on a line that goes. null: nothing to take out
function tidy(text, now) {
  const lines = parsed(text.split('\n')); const sums = new Map(); const kept = [];
  for (const { j, ok } of replay(lines)) {
    if (now - j.t < 48 * 3600e3) { kept.push(ok === null ? j : { ...j, ok }); continue; }
    if (!ok || !j.run || now - j.t >= 30 * 24 * 3600e3) continue;
    const s = sums.get(j.run) ?? sums.set(j.run, { t: j.t, run: j.run, ok: true, of: [] }).get(j.run); s.t = Math.max(s.t, j.t);
    for (const { name, n } of j.of) { const x = s.of.find((y) => y.name === name); if (x) x.n += n; else s.of.push({ name, n }); }
  }
  const out = [...sums.values(), ...kept]; return out.length < lines.length ? out.map((j) => `${JSON.stringify(j)}\n`).join('') : null;
}
const PER = { hour: 'in any hour', day: 'in any 24 hours', run: 'in this run' };

// Which of the team's own rules a call falls under, for the log (parsed by src/product/allow-rules.js, given in team.json).
// Claude Code decides by the rule itself; this only reads it back, a compound command by each of its parts.
const glob = (g) => new RegExp(`^${g.replace(/^\.\//, '').split(/(\*\*\/|\*\*|\*|\?)/).map((x) => ({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' }[x] ?? esc(x))).join('')}$`);
function allowedBy(input, rules = []) {
  const tool = String(input?.tool_name ?? ''); const t = input?.tool_input ?? {};
  return rules.find((r) => {
    if (r.tool !== (tool === 'Monitor' ? 'Bash' : tool)) return false; // (Claude Code holds Monitor to the rules for Bash)
    if (r.kind === 'tool') return true;
    if (r.kind === 'domain') { try { return new URL(String(t.url)).hostname.toLowerCase() === r.text; } catch { return false; } }
    if (r.kind === 'path') { const f = path.relative(String(input.cwd ?? '.'), path.resolve(String(input.cwd ?? '.'), String(t.file_path ?? ''))).split(path.sep).join('/'); return !f.startsWith('..') && glob(r.text).test(f); }
    const parts = String(t.command ?? '').split(/&&|\|\||[;|&\n]/).map((x) => x.trim()); return parts.some((c) => (r.kind === 'exact' ? c === r.text : c === r.text || c.startsWith(`${r.text} `)));
  }) ?? null;
}

function decide(input, team, { now = Date.now(), dir = '.' } = {}) {
  const tool = String(input?.tool_name ?? ''); const t = input?.tool_input ?? {};
  const note = () => { const r = allowedBy(input, team.allow); if (r) try { fs.appendFileSync(path.join(dir, 'allowed.jsonl'), `${JSON.stringify({ at: new Date(now).toISOString(), rule: r.rule, reason: r.reason, tool, call: String(t.command ?? t.file_path ?? t.url ?? JSON.stringify(t)).slice(0, 2000) })}\n`); } catch { /* the call is not stopped for its log line */ } };
  const url = tool === 'WebFetch' ? String(t.url ?? '') : tool === 'Monitor' && t.ws ? String(t.ws.url ?? '') : null; const command = tool === 'WebFetch' ? null : commandOf(input); // (Monitor runs a command, or listens to an address)
  if (url == null && command == null) { note(); return {}; }
  const bad = neverUsed([url, command == null ? null : besideSearch(command, tool) ?? command].filter((x) => x != null).join('\n'), team.never);
  if (bad) return deny(`The team said never to use the ${bad.what} "${bad.value}". Do not try it another way: go on without it, or report that part blocked with this reason.`);
  // one call is one line, whatever number of budgets it falls under: refused by one of them, it counts for none
  const of = new Map(); for (const b of team.budgets ?? []) {
    const n = !b.host ? 0 : (command == null ? 0 : callsTo(command, b.host)) + (url != null && hostRe(b.host).test(readings(url)[1]) ? 1 : 0); if (!n) continue;
    const a = of.get(b.name) ?? of.set(b.name, { name: b.name, n: 0, max: [] }).get(b.name); a.n = Math.max(a.n, n); a.max.push([b.limit, b.per]);
  }
  if (of.size) {
    const mine = team.budgets.filter((b) => of.has(b.name)); const id = crypto.randomBytes(8).toString('hex'); const own = path.join(dir, 'calls.jsonl'); const file = team.calls ?? path.join(dir, 'counted.jsonl'); let no;
    try {
      // (an earlier Test Lab kept the calls of a budget per run in the run's own folder)
      const perRun = mine.filter((b) => b.per === 'run'); if (perRun.length) { markOld(own, perRun, now); const went = replay(linesOf(own)).filter((x) => x.ok); for (const a of of.values()) { const had = went.filter((x) => x.j.name === a.name).reduce((s, x) => s + x.j.n, 0); if (had) a.had = had; } }
      markOld(file, mine.filter((b) => b.per !== 'run'), now); fs.appendFileSync(file, `${JSON.stringify({ t: now, id, run: path.basename(path.resolve(dir)), of: [...of.values()] })}\n`);
      const r = replay(linesOf(file)).find((x) => x.j.id === id); if (!r) throw new Error('the line is not there'); no = r.ok ? null : r.no;
    } catch { return deny(`Test Lab could not count this call against the team's budget "${mine[0].name}", so it is not made. Report that part blocked with this reason.`); }
    if (no) { const day = (t) => new Date(t).toISOString().slice(0, 10); return deny(`The team's budget "${no.name}" allows ${no.limit} call${no.limit === 1 ? '' : 's'} to ${mine.find((b) => b.name === no.name && b.limit === no.limit && b.per === no.per).host} ${PER[no.per]}; ${no.used} ${no.used === 1 ? 'is' : 'are'} used and this would make ${no.n} more.${no.again ? ` The next is free at ${new Date(no.again).toISOString().slice(day(no.again) === day(now) ? 11 : 0, 16).replace('T', ' ')} UTC.` : ''} Do not go around it: wait, or report that part blocked with this reason.`); }
  }
  note(); return {};
}

// a moment's patience: Windows refuses a file that is just being put in its place
function rulesIn(dir) {
  for (let i = 0; i < 5; i += 1) { try { const j = JSON.parse(fs.readFileSync(path.join(dir, 'team.json'), 'utf8')); if (j && typeof j === 'object') return j; } catch { /* once more */ } Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40); }
  return null;
}
function answer(input, dir) { const team = rulesIn(dir); return team ? decide(input, team, { dir }) : deny("Test Lab could not read the team's rules for this run, so nothing is run or fetched. Report the ticket blocked with this reason."); }

if (require.main === module) {
  const [, , mode, dir] = process.argv;
  if (mode === 'pre') {
    let raw = ''; try { raw = fs.readFileSync(0, 'utf8'); } catch { /* none */ }
    let out;
    try { out = answer(JSON.parse(raw), dir);
    } catch { out = deny("Test Lab could not check this call against the team's rules, so it is refused."); }
    process.stdout.write(JSON.stringify(out));
  }
}
module.exports = { answer, decide, allowedBy, neverUsed, callsTo, replay, markOld, tidy };
