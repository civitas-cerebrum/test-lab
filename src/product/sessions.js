// A run is a Claude Code background session. This file is the only place that starts, continues, stops and reads one:
// the command lines (`claude --bg …`, `claude stop`, `claude agents --json`), the settings file that carries the run's
// guards into the session, the session's transcript read as the run's events, and the estimate of what it has spent.
// Test Lab acts only on sessions it started: the job ids it recorded on its own run records.
const fs = require('node:fs');
const { obj, objs } = require('../shape'); const { wholeLetters } = require('../text-file');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { launchWith, onPath } = require('../winbin'); const { excludeLocally } = require('../git-exclude');
const { claudeDir, jobDir, projectDir, realFolder, sameFolder } = require('../claude-home'); const { NEVER } = require('./run-hook'); const { markOld } = require('./run-custom'); const { patient } = require('./safe-file');

const clip = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n)}…` : t; };

// ── what a session costs, estimated ──
// Dollars per million tokens: input, output, cache write, cache read. One table, used for every estimate Test Lab
// shows ("estimated"): Claude Code gives a background session no spending limit of its own, so Test Lab adds up the
// usage the session's transcript records and prices it here. A model that is not listed is priced as the dearest row.
const PRICES = [
  [/(fable|mythos)-5-2/, { in: 8, out: 40, write: 10, read: 0.2 }],
  [/fable|mythos/, { in: 10, out: 50, write: 12.5, read: 1 }],
  [/opus-5-[56]/, { in: 4, out: 20, write: 5, read: 0.2 }],
  [/opus/, { in: 5, out: 25, write: 6.25, read: 0.5 }],
  [/sonnet-5/, { in: 2, out: 10, write: 2.5, read: 0.1 }],
  [/sonnet/, { in: 3, out: 15, write: 3.75, read: 0.3 }],
  [/haiku-5/, { in: 0.1, out: 0.5, write: 0.125, read: 0.01 }],
  [/haiku/, { in: 1, out: 5, write: 1.25, read: 0.1 }],
];
const DEAREST = PRICES[1][1];
const priceOf = (model) => PRICES.find(([re]) => re.test(String(model ?? '').toLowerCase()))?.[1] ?? DEAREST;
// usage: [{ model, input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens }]
function estimateUsd(usages) {
  let usd = 0;
  for (const u of usages ?? []) {
    const p = priceOf(u.model);
    usd += ((u.input_tokens ?? 0) * p.in + (u.output_tokens ?? 0) * p.out + (u.cache_creation_input_tokens ?? 0) * p.write + (u.cache_read_input_tokens ?? 0) * p.read) / 1e6;
  }
  return Math.round(usd * 100) / 100;
}

// ── the session's options ──
// The project's supervision choice as Claude Code's permission mode. "Without asking" is acceptEdits plus allow rules
// (see settingsFor), never bypassPermissions: the deny rules and the guard hook must keep deciding.
const permissionModeOf = (autonomy) => (autonomy === 'supervised' ? 'manual' : autonomy === 'autonomous' ? 'acceptEdits' : 'auto');

// The guard as a hook command. Claude Code runs it through a shell, and the session's environment is not the one Test
// Lab started `claude` with, so the command names Node and the script by full path. Forward slashes and double quotes
// read the same in sh, Git Bash and cmd.
const q = (p) => `"${String(p).replace(/\\/g, '/').replace(/(["$`])/g, '\\$1')}"`;
const hookCommand = (node, script, mode, dir) => `${q(node)} ${q(script)} ${mode} ${q(dir)}`;

// What the guard lets an unattended run read outside its folders (run-hook.js, its): where it may be, for this computer.
// (/tmp is where Achilles and most tools put things on macOS and Linux, whatever TMPDIR says.) A temp folder that has the
// home folder in it is none.
function madeBy({ cwd, roots, home, env = process.env, platform = process.platform, tmp = os.tmpdir(), user = os.homedir(), P = path }) {
  const holdsHome = (d) => { const r = P.relative(d, user); return r === '' || (!r.startsWith('..') && !P.isAbsolute(r)); };
  const temp = [...new Set([tmp, ...(platform === 'win32' ? [] : ['/tmp'])])].filter((d) => P.isAbsolute(d) && !holdsHome(d));
  const above = (d) => { const out = []; for (let at = P.resolve(d); ; at = P.dirname(at)) { out.push(P.basename(at) === 'node_modules' ? at : P.join(at, 'node_modules')); if (P.dirname(at) === at) return out; } };
  const cache = platform === 'win32' ? env.LOCALAPPDATA || P.join(home, 'AppData', 'Local') : platform === 'darwin' ? P.join(home, 'Library', 'Caches') : env.XDG_CACHE_HOME || P.join(home, '.cache');
  const set = env.PLAYWRIGHT_BROWSERS_PATH;
  return { temp, ...(cwd ? { session: projectDir(cwd, home) } : {}), libraries: [...new Set(roots.filter(Boolean).flatMap(above)), ...['marketplaces', 'cache'].map((d) => P.join(claudeDir(home, { env, P }), 'plugins', d, 'achilles'))], browsers: set && P.isAbsolute(set) ? set : P.join(cache, 'ms-playwright') };
}

// The run's settings file (--settings). It holds no secret and no value of the project: rules and the hook only.
//   deny   publishing, in every mode (deny rules hold whatever the permission mode)
//   allow  the run's own folder (the verdict and its evidence), the tools every run starts with; "without asking"
//          adds commands and the experts
//   hooks  PreToolUse: the guard (publishing in any spelling, a change to Test Lab's own files, reads outside the run's
//          folders);
//          SessionStart: the run's secrets handed to the session's shell
//   team     a project with a never-use list, call budgets or allow rules of its own: a second guard beside the first
//            (run-custom.js), for the tools those can name. Without one, nothing of it is in the file.
//   phone    a run that shares phones (phones.js): a guard of its own for shell commands. Its time is longer than any wait inside it
//   bash     (Windows) Git Bash, which runs the hooks: named, so that Claude Code takes the one Test Lab found. Its PowerShell tool
//            stays off then, whatever the project's own settings say: Claude Code hands it no value with a slash in it (every web
//            address), so a run would test without its settings. A script for PowerShell can be started from Bash, with all of them.
//   routine  the owner lets Test Lab answer a run's few routine questions (run-routine.js): asked for the question tool only
const { gitBash } = require('../winbin'); const { SHELL_TOOLS } = require('./run-hook'); const SHELLS = SHELL_TOOLS.join('|'); // which tools run commands
function settingsFor({ node, script, dir, autonomy = 'auto', team = null, phone = null, routine = null, bash = null }) {
  const deny = NEVER.map((r) => r.replace(/ \*\)$/, ':*)'));
  const allow = ['Write(.testlab/runs/**)', 'Edit(.testlab/runs/**)', 'Read', 'Glob', 'Grep', 'mcp__achilles__delegate_qa',
    ...(autonomy === 'autonomous' ? ['Bash', 'Agent', 'Task', 'Skill', 'mcp__achilles'] : []), ...(team?.allow ?? [])];
  return {
    ...(bash ? { env: { CLAUDE_CODE_GIT_BASH_PATH: bash, CLAUDE_CODE_USE_POWERSHELL_TOOL: '0' } } : {}),
    permissions: { deny, allow },
    hooks: {
      PreToolUse: [{ matcher: `${SHELLS}|Read|Glob|Grep|Write|Edit|MultiEdit|NotebookEdit|WebFetch`, hooks: [{ type: 'command', command: hookCommand(node, script, 'pre', dir) }] }, ...(team ? [{ matcher: `${SHELLS}|WebFetch|Read|Edit|Write|mcp__.*`, hooks: [{ type: 'command', command: hookCommand(node, team.script, 'pre', dir) }] }] : []), ...(phone ? [{ matcher: SHELLS, hooks: [{ type: 'command', command: hookCommand(node, phone, 'pre', dir), timeout: 180 }] }] : []), ...(routine ? [{ matcher: 'AskUserQuestion', hooks: [{ type: 'command', command: hookCommand(node, routine, 'pre', dir) }] }] : [])],
      SessionStart: [{ hooks: [{ type: 'command', command: hookCommand(node, script, 'env', dir) }] }],
    },
  };
}

// The command line of a new tester session. One line per option, so each can be checked (or dropped) on its own:
// --add-dir takes several folders, so it comes first and the brief comes last, after an option that takes one value.
//   isolated  the session reads the project's own Claude Code settings, not the person's user settings and plugins
//             (what a run had before it was a session); Achilles comes from Test Lab's copy either way
//   plugins   the team's own plugin folders, each with an option of its own after Achilles
function testerArgs({ name, model, autonomy, settingsFile, pluginDir = null, plugins = [], addDirs = [], isolated = true, prompt }) {
  return ['--bg',
    ...(addDirs.length ? ['--add-dir', ...addDirs] : []), // each must be a folder Claude Code trusts, or it refuses the start
    ...(isolated ? ['--setting-sources', 'project,local'] : []), // unverified against real Claude Code together with --bg
    ...(pluginDir ? ['--plugin-dir', pluginDir] : []), ...plugins.flatMap((d) => ['--plugin-dir', d]), // unverified beside an Achilles the person installed themselves
    '--model', model,
    '--permission-mode', permissionModeOf(autonomy),
    '--settings', settingsFile,
    '--name', name,
    prompt];
}
// The brief goes in as the last word of a command line, and Windows takes 32,767 characters for the whole line: a long ticket
// in a project with much written about it does not fit. One that is too long is put in a file of the run's folder and the
// session is told to read it; what must hold even before it did is in what it is told. The same on every system.
// beside: the other words of the line that can be long
const LINE_MAX = 30000; const onLine = (s) => s.length + (s.match(/["\\]/g)?.length ?? 0) + 3; // (a quote gets a backslash there, and so may a backslash)
function fitBrief(text, { file, outFile, beside = [], max = LINE_MAX }) {
  if (onLine(text) + beside.reduce((n, x) => n + onLine(String(x)), 1500) <= max) return text;
  fs.writeFileSync(file, `${text}\n`);
  return `You verify one Jira ticket for Test Lab, a desktop QA tool. The whole message to you, with the ticket and what to do, is too long for a command line, so it is in a file: read ${file} first, all of it to its last line (in parts, when one read does not show the end), before anything else, and do what it says as if it stood here.\n\nWhat holds from the start: post nothing anywhere and push nothing; only Test Lab posts. Never print, log or write the value of a password or a secret. Write the verdict file at: ${outFile}\nand end with the VERDICT line, both as the file says.`;
}
// Continuing a stopped session: no option but the session and what to tell it. Claude Code keeps the options the
// session was started with; any other option here makes it start a copy under a new id instead.
const resumeArgs = ({ sessionId, prompt }) => ['--bg', '--resume', sessionId, prompt];

// The environment `claude` itself starts with. Claude Code mode signs in the way the person's own Claude Code does,
// so any API key or token in the app's environment is removed (it would be billed instead of the plan), and so are the
// variables of a Claude Code session the app may itself have been started from. The run's own secrets are NOT here:
// a background session does not get this environment (they go through the SessionStart hook).
function runEnv({ claudePath, apiKey }) {
  const base = { ...process.env };
  for (const k of Object.keys(base)) if (/^(CLAUDE_?CODE|CLAUDECODE|CLAUDE_AGENT|CLAUDE_JOB|CLAUDE_SESSION|CLAUDE_PROJECT|CLAUDE_ENV|CLAUDE_CONFIG_DIR_OVERRIDE)/.test(k)) delete base[k];
  if (claudePath || !apiKey) { delete base.ANTHROPIC_API_KEY; delete base.ANTHROPIC_AUTH_TOKEN; }
  return { ...base, ACHILLES_SKIP_CLAUDE_REGISTRATION: '1', ...(!claudePath && apiKey ? { ANTHROPIC_API_KEY: apiKey } : {}) };
}

// ── what a session says about itself ──
// Claude Code's word on a live session, as a ticket state: working, waiting for the person, or its turn is over.
function phaseOf(s) {
  if (!s) return 'gone';
  if (/^(failed|stopped|exited|dead)$/.test(s.state ?? '')) return 'gone';
  if (s.state === 'blocked' || s.status === 'waiting' || s.waitingFor) return 'waiting';
  if (s.state === 'working' || s.status === 'busy') return 'working';
  return 'idle'; // done: the turn finished and it waits for the next message
}
// What a session's own job file says: 'works' (or waits, or rests between two turns), 'over' (its turn is done: Claude Code lists it
// no more after a while), 'stopped' (or it failed), or null when there is none to read.
function jobSays(job, home) {
  if (!JOB.test(String(job ?? ''))) return null; let s = null; try { s = JSON.parse(fs.readFileSync(path.join(jobDir(job, home), 'state.json'), 'utf8')).state; } catch { return null; }
  return typeof s !== 'string' || !s ? null : phaseOf({ state: s }) === 'gone' ? 'stopped' : /^(done|completed)$/.test(s) ? 'over' : 'works';
}
// How much a session has written, its experts' own records with it (they write there while it waits for them): it only grows. ids: the
// session's, and the one its start hook named. null: nobody knows yet which session it is, so nothing is known of what it writes.
function writtenIn({ cwd, ids }, home) {
  const l = [...new Set((ids ?? []).filter(Boolean))]; if (!cwd || !l.length) return null; const dir = projectDir(cwd, home); let n = 0; const add = (f) => { try { n += fs.statSync(f).size; } catch { /* not there yet */ } };
  for (const id of l) { add(path.join(dir, `${id}.jsonl`)); const sub = path.join(dir, id, 'subagents'); try { for (const f of fs.readdirSync(sub)) if (f.endsWith('.jsonl')) add(path.join(sub, f)); } catch { /* none */ } }
  return n;
}
// The only place that counts how long a session is missed, toward giving it up (a run, a start nobody saw the end of, one being
// reopened, a stray, the coordinator). Only silence counts: one that wrote since the last look is alive, whatever a list says, and its wait begins
// again. w: { at, ms, size }, as it was at the last look, also before Test Lab was closed ({ ms, size } on record). size: writtenIn.
// most: what one look may add (a computer that slept in between did not look). -> whether it wrote
function missed(w, { size = null, most = Infinity, at = Date.now(), count = true } = {}) {
  const wrote = size !== null && size > (w.size ?? -1); if (size !== null) w.size = Math.max(size, w.size ?? 0);
  if (wrote) { w.ms = 0; w.at = at; } else if (count) { w.ms = (w.ms ?? 0) + Math.min(Math.max(0, at - (w.at ?? at)), most); w.at = at; } else if (at < w.at) w.at = at; // (the clock was put back)
  return wrote;
}
// When Test Lab believes that a session is gone. Asked everywhere it matters (a run, a stop, a talk, the coordinator, after a
// restart), with the list Claude Code gave: 'here', 'gone', or 'doubt', from which nothing is concluded.
//   gone: Claude Code lists it as ended. Or two lists in a row leave it out while its own job file says that it was stopped or
//   failed, or while they show other sessions and that file does not say that it works. Or it has been left out for goneMs. A
//   list that leaves it out from one moment to the next is no proof: Claude Code gives one now and then, with its sessions at work.
//   says: what its job file says (jobSays). A computer that went off leaves "working" there for good, so it is not waited for longer.
//   It wrote on (size: writtenIn, or a function that says it): then it is there, whatever the list says, and the wait begins again (missed).
//   ended: it is known to have ended already, so one list without it is enough.
//   before: { ms, size } how long it was missed before Test Lab was closed. That counts on, unless it wrote since: begun anew at
//   each start, the wait never came to an end for somebody who has Test Lab open for less than that each time.
// Once gone it stays so, until it is listed again or started again (forget).
function createSight({ everyMs = 500, goneMs = 60e3 } = {}) {
  const all = new Map(); // job -> { at, ms, size, list, lists, others }
  return {
    forget: (job) => { all.delete(job); }, missed: (job) => { const m = all.get(job); return m ? { ms: m.ms, size: m.size ?? null, at: m.at } : null; },
    ask(list, job, { ended = false, says = () => null, size = null, before = null } = {}) {
      if (!list) return 'doubt'; const s = list.find((x) => x.id === job); if (s) { all.delete(job); return phaseOf(s) === 'gone' ? 'gone' : 'here'; }
      if (ended) return 'gone'; const at = Date.now(); let m = all.get(job); const first = !m; if (first) all.set(job, m = { at, ms: before?.ms ?? 0, size: before?.size ?? null });
      const next = first || (m.list !== list && at - m.at >= everyMs * 0.8); const wrote = missed(m, { size: typeof size === 'function' ? size() : size, most: goneMs / 3, at, count: next });
      if (first || wrote) { Object.assign(m, { list, lists: 1, others: list.length ? 1 : 0, gone: false }); return 'doubt'; } if (next) Object.assign(m, { list, lists: m.lists + 1, others: list.length ? m.others + 1 : 0 });
      if (!m.gone && m.lists >= 2) { const x = says(); m.gone = m.ms >= goneMs || x === 'stopped' || (x !== 'works' && m.others >= 2); } return m.gone ? 'gone' : 'doubt';
    },
  };
}
// The entries of Claude Code's list of sessions, or null when it is no list, or has entries and none that names a session: read
// as an empty list, that would say that none of Test Lab's sessions runs. A single entry of a kind not known here (another
// version's) is passed over, and said once: the others are still what they are.
let passedOver = false; const names = (y) => (typeof y === 'string' && y !== '') || Number.isFinite(y);
function sessionEntries(x) {
  if (!Array.isArray(x)) return null; const l = x.filter((a) => !!a && typeof a === 'object' && (names(a.id) || names(a.sessionId)));
  if (l.length < x.length && !passedOver) { passedOver = true; console.error(`${x.length - l.length} of ${x.length} entries in Claude Code's list of sessions name no session: passed over`); }
  return x.length && !l.length ? null : l;
}
// Ends a session: asks Claude Code to stop it, then looks whether it still lists it. { ok: true } only when it has ended;
// blind: Claude Code said so, and gave no list to see it in. { ok: false, error, unread }: still there, or, with unread, nobody
// can tell. (Right after a stop a session may be listed as working a moment longer.) Used for every session Test Lab ends.
// refused: it did not, as the session had ended. see(list): whether it is there (createSight). empty: Claude Code said that it stopped it, and lists nothing at all: its word
// counts, and whoever can looks once more.
async function endSession({ stop, list, job, tries = 4, everyMs = 500, see = ((sight) => (l) => sight.ask(l, job))(createSight({ everyMs })) }) {
  const out = await stop(job); let l = await list(); const at = () => phaseOf(l.find((x) => x.id === job)); let is = see(l);
  // (refused, and not in the list: it had ended before, or this one list left it out. Taken for ended at once, a session that
  // works on was forgotten: nobody watched it or stopped it, and the next run started beside it. So it is looked for twice)
  if (!out.ok && l && is === 'doubt') { await new Promise((r) => setTimeout(r, everyMs)); l = await list(); is = see(l); }
  if (!out.ok) return is === 'gone' ? { ok: true, refused: true } : { ok: false, unread: is === 'doubt', phase: is === 'here' ? at() : null, error: out.error };
  for (let i = 0; l && ['working', 'waiting'].includes(at()); i += 1) { if (i >= tries) return { ok: false, unread: false, phase: at(), error: 'it said that it had, and still lists the session as working' }; await new Promise((r) => setTimeout(r, everyMs)); l = await list(); }
  return { ok: true, ...(!l ? { blind: true } : l.length ? {} : { empty: true }) };
}
// What it waits for, in plain words: the session's own line when it has one ("approve Write: …"), else Claude Code's kind.
const WAITS = { 'permission prompt': 'It asks permission for an action.', 'input needed': 'It asked a question.', 'sandbox request': 'It asks to run something outside its sandbox.', 'worker request': 'One of its experts asks for something.', 'dialog open': 'A dialog is open in its terminal.' };
function waitText(s, needs = null) {
  const own = String(needs ?? '').replace(/\s+/g, ' ').trim();
  if (own) return clip(own.charAt(0).toUpperCase() + own.slice(1), 300);
  return WAITS[s?.waitingFor] ?? (s?.waitingFor ? `It needs you: ${clip(s.waitingFor, 120)}.` : 'It needs your answer.');
}

// ── the transcript as events ──
function toolBrief(name, given) {
  const input = obj(given) ?? {};
  if (SHELL_TOOLS.includes(name) && input.command != null) return clip(input.description ? `${input.description} · ${input.command ?? ''}` : input.command, 400);
  if (name === 'mcp__achilles__delegate_qa') return clip(input.task, 500);
  if (name === 'AskUserQuestion') return clip((input.questions ?? []).map((x) => x.question).join(' / '), 600);
  if (name === 'Agent' || name === 'Task') return clip(`${input.subagent_type ?? 'agent'}: ${input.description ?? ''}`, 300);
  if (/^(Read|Edit|Write|NotebookEdit)$/.test(name)) return clip(input.file_path, 300);
  if (name === 'Skill') return clip(`${input.skill ?? ''} ${input.args ?? ''}`, 200);
  const s = JSON.stringify(input); return clip(s === '{}' ? '' : s, 300);
}
const resultText = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? objs(c).filter((x) => x.type === 'text').map((x) => x.text).join('\n') : '');
const roleOf = (t) => String(t ?? 'expert').replace(/^achilles:achilles-/, '').replace(/^achilles[:-]/, '');

// Transcript lines -> the run's events, in the kinds the Activity tab has always shown (you, say, tool, tool-result,
// task, note). carry keeps what must be remembered between reads: whether the brief was seen, the experts started, and
// how the last turn stands (turn: { state, at, why }), which decides whether a run came to its own end:
//   ended        the model finished its turn (stop_reason end_turn) and nothing was said to it since
//   open         it is in a turn: a message, a result or a call to a tool came last
//   broke        the turn ended on an error (Claude Code writes those as an answer too), a cut answer or a refusal
//   interrupted  the person pressed Esc
// A line that does not say how it stopped leaves the turn open: what nobody can tell is not called a good end.
const CUT_OFF = { max_tokens: 'its answer was cut off at the length limit', model_context_window_exceeded: 'its conversation had become too long', refusal: 'Claude declined to go on' };
const INTERRUPTED = /^\s*\[Request interrupted by user/;
function turnAfter(j, content) {
  const at = j.timestamp ?? null;
  if (j.type === 'user') {
    const said = typeof content === 'string' ? content : Array.isArray(content) ? content.find((c) => c?.type === 'text')?.text ?? '' : '';
    return { state: INTERRUPTED.test(said) ? 'interrupted' : 'open', at, why: null };
  }
  if (j.isApiErrorMessage) return { state: 'broke', at, why: clip(resultText(content).replace(/\s+/g, ' ').trim(), 200) || 'an error' };
  const stop = j.message?.stop_reason;
  if (CUT_OFF[stop]) return { state: 'broke', at, why: CUT_OFF[stop] };
  return { state: (stop === 'end_turn' || stop === 'stop_sequence') && !(Array.isArray(content) && content.some((c) => c?.type === 'tool_use')) ? 'ended' : 'open', at, why: null };
}
function transcriptEvents(lines, carry = { first: true, tasks: new Map() }) {
  const out = [];
  for (const line of lines) {
    if (!line || line[0] !== '{' || line.length > 2_000_000) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    if ((j.type !== 'user' && j.type !== 'assistant') || j.isSidechain) continue;
    const at = j.timestamp ?? new Date().toISOString(); const content = j.message?.content;
    carry.turn = turnAfter(j, content);
    if (j.type === 'assistant') {
      for (const c of objs(content)) {
        if (c.type === 'text' && c.text?.trim()) out.push({ at, kind: 'say', agent: null, text: clip(c.text, 8000) });
        else if (c.type === 'tool_use') {
          out.push({ at, kind: 'tool', agent: null, tool: c.name, text: toolBrief(c.name, c.input), id: c.id });
          const agent = c.name === 'mcp__achilles__delegate_qa' ? 'orchestrator' : c.name === 'Agent' || c.name === 'Task' ? roleOf(c.input?.subagent_type) : null;
          if (agent) { carry.tasks.set(c.id, agent); out.push({ at, kind: 'task', state: 'started', task: c.id, agent, text: clip(c.input?.description ?? c.input?.task ?? '', 300) }); }
        }
      }
    } else if (typeof content === 'string') {
      const kind = j.origin?.kind ?? 'human';
      if (kind === 'human') { out.push({ at, kind: 'you', text: clip(content, 4000), ...(carry.first ? { system: true } : {}) }); carry.first = false; }
      else out.push({ at, kind: 'note', agent: null, text: clip(content.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] ?? content, 3000) });
    } else if (Array.isArray(content)) {
      for (const c of objs(content)) {
        if (c.type === 'tool_result') {
          out.push({ at, kind: 'tool-result', id: c.tool_use_id, error: !!c.is_error, text: clip(resultText(c.content), 1500) });
          // delegate_qa returns at once (the orchestrator works on); an expert's own call returns when it is done
          const agent = carry.tasks.get(c.tool_use_id);
          if (agent && agent !== 'orchestrator') { carry.tasks.delete(c.tool_use_id); out.push({ at, kind: 'task', state: c.is_error ? 'failed' : 'completed', task: c.tool_use_id, agent, text: '' }); }
        } else if (c.type === 'text' && c.text?.trim()) { out.push({ at, kind: 'you', text: clip(c.text, 4000), ...(carry.first ? { system: true } : {}) }); carry.first = false; }
      }
    }
  }
  return out;
}
// The usage a transcript records, once per message (a message written in parts repeats its id; the last part counts).
function usageInto(lines, seen) {
  for (const line of lines) {
    if (!line || line[0] !== '{' || !line.includes('"usage"')) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    const u = j.message?.usage; if (j.type !== 'assistant' || !u) continue;
    seen.set(j.message.id ?? `${j.uuid ?? seen.size}`, { model: j.message.model ?? null, input_tokens: u.input_tokens ?? 0, output_tokens: u.output_tokens ?? 0, cache_creation_input_tokens: u.cache_creation_input_tokens ?? 0, cache_read_input_tokens: u.cache_read_input_tokens ?? 0 });
  }
  return seen;
}

// What was added to a file since the last read, whole lines only.
function tail(file, st, upTo = Infinity) {
  let size; try { size = Math.min(fs.statSync(file).size, upTo); } catch { return []; }
  if (size < st.pos) { st.pos = 0; st.rest = ''; } // replaced by a shorter file: from the start
  if (size === st.pos) return [];
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(Math.min(size - st.pos, 8_000_000)); fs.readSync(fd, buf, 0, buf.length, st.pos); const whole = wholeLetters(buf); st.pos += whole;
    const text = st.rest + buf.toString('utf8', 0, whole); const cut = text.lastIndexOf('\n');
    st.rest = text.slice(cut + 1);
    return cut < 0 ? [] : text.slice(0, cut).split('\n');
  } finally { fs.closeSync(fd); }
}


const { createStops, apart } = require('../stops');
function exec(bin, args, { cwd, env, timeoutMs = 30000, born = () => {}, start = spawn } = {}) {
  return new Promise((resolve) => {
    let out = ''; let child;
    try { const l = launchWith(bin, args); child = start(l.file, [...l.pre, ...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); born(child); } catch (e) { return resolve({ code: -1, out: e.message }); }
    // (answered here too: a program it started can keep its output open after it is killed, and `close` then never comes)
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } resolve({ code: -1, late: true, out: 'Claude Code did not answer in time' }); }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out: e.code === 'ENOENT' ? 'Claude Code is not installed on this computer' : String(e.message) }); });
    child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out: out.trim() }); });
  });
}
// The id `claude --bg` prints: "backgrounded · <job> · <name>" (older builds: any line with the id and `claude attach <id>`).
const jobOf = (out) => /backgrounded\s*·\s*([a-f0-9]{8})\b/.exec(String(out ?? ''))?.[1] ?? [...String(out ?? '').matchAll(/(?<![\w-])([a-f0-9]{8})(?![\w-])/g)].map((m) => m[1]).at(-1) ?? null;
const copyOf = (out) => (/started a copy/i.test(String(out ?? '')) ? /copy as ([a-f0-9]{8})\b/i.exec(String(out))?.[1] ?? 'unknown' : null);
const JOB = /^[a-f0-9]{6,12}$/;

const NO_BASH = 'Git for Windows was not found on this computer. A run needs its Bash: Claude Code starts Test Lab\'s guard with it and hands the run its accounts and settings through it. Install Git for Windows (git-scm.com/downloads/win), then run again. If it is installed in a folder of your own, set the environment variable CLAUDE_CODE_GIT_BASH_PATH to its bash.exe and start Test Lab again.';

// bin(): the `claude` to run (the person's own, or the one bundled with Test Lab in API-key mode)
// home(): where Claude Code keeps its sessions (~, or a throwaway folder in the checks)
// dataDir: Test Lab's own folder; the guard script and each session's settings live there, outside what a run may write
// startMs, lateMs: how long a start may take, and how long its session is looked for after that
function createSessionDriver({ startMs = 60000, lateMs = 30000, bin, home = () => os.homedir(), dataDir, node = () => (process.versions.electron ? onPath('node', process.platform === 'win32' ? ['.exe'] : ['']) : process.execPath) }) {
  const stops = createStops(path.join(dataDir, 'stops')); const guard = path.join(dataDir, 'guard', 'run-hook.js');
  // the guard is copied out of the app (a packaged app's files are inside an archive Node cannot run from)
  const putFile = (from) => { const file = path.join(dataDir, 'guard', path.basename(from)); const src = fs.readFileSync(path.join(__dirname, from)); fs.mkdirSync(path.dirname(file), { recursive: true }); let had = null; try { had = fs.readFileSync(file); } catch { /* first time */ } if (!had || !had.equals(src)) fs.writeFileSync(file, src); return file; };
  const putGuard = () => putFile('run-hook.js'); const putTeamGuard = () => { putFile('run-hook.js'); return putFile('run-custom.js'); }; // (it asks the first one which tools run commands)
  const putPhoneGuard = () => { for (const f of ['../device-leases.js', 'run-hook.js', 'device.js', 'phones.js']) putFile(f); return putFile('run-phone.js'); }; // (the rule itself first, the guard that asks it last)
  const heldRoutine = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'routine.json'), 'utf8')).hook === true; } catch { return false; } }; const putRoutine = () => { putFile('routine.js'); return putFile('run-routine.js'); };
  const secretsFile = (dir) => path.join(dir, 'secrets.json');
  // true when the file was still there (the session's start hook had not taken it)
  const goneFile = (dir) => path.join(dir, 'gone.json'); // names only: what the session's shell is to have no more (run-hook.js, handEnv)
  const dropSecrets = (dir) => { let was = false; for (const f of [secretsFile(dir), goneFile(dir)]) try { was = fs.existsSync(f) || was; fs.rmSync(f, { force: true }); } catch { /* the next look */ } return was; };
  // what the start hook could not hand to the session's commands: { missing: [names] } (run-hook.js, handEnv), or null
  const handed = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'handed.json'), 'utf8')); } catch { return null; } };
  // Before every start and every continue: the secrets, for the SessionStart hook to pick up, in a file only this user reads
  // names: the project's accounts and secret properties; those that are not handed over now are taken out of a session that goes on
  function putSecrets(dir, secrets, names = null) {
    dropSecrets(dir); fs.rmSync(path.join(dir, 'handed.json'), { force: true });
    const safe = Object.fromEntries(Object.entries(secrets ?? {}).filter(([k, v]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && typeof v === 'string' && v && !/[\r\n\0]/.test(v)));
    const left = Object.keys(secrets ?? {}).filter((k) => !(k in safe));
    if (Object.keys(safe).length || left.length) fs.writeFileSync(secretsFile(dir), JSON.stringify({ ...safe, ...Object.fromEntries(left.map((k) => [k, null])) }), { mode: 0o600 }); // (null: the session is told that it has no such value)
    if (names) fs.writeFileSync(goneFile(dir), JSON.stringify(names.filter((n) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(n) && !(n in safe))), { mode: 0o600 });
    return left; // names that could not be handed over (a value with a line break)
  }
  // the folders a run reads without a question; the guard reads this file at every call, so it can be widened later
  // protect: Test Lab's own files, which no session edits (run-hook.js, own)
  // made: what else it reads without a question, unless it is supervised (run-hook.js, its); decided at a start, kept after it
  const heldOf = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'hook.json'), 'utf8')) ?? {}; } catch { return {}; } };
  // (written beside it and put in its place: a call the guard decides meanwhile reads the old rules or the new ones, never none)
  const putRules = (dir, rules) => { const file = path.join(dir, 'hook.json'); fs.writeFileSync(`${file}.tmp`, JSON.stringify(rules, null, 1)); patient(() => fs.renameSync(`${file}.tmp`, file)); };
  const setRoots = (dir, roots, protect = [], made = heldOf(dir).made) => { fs.mkdirSync(dir, { recursive: true }); putRules(dir, { roots: [...new Set(roots.filter(Boolean))], protect: [...protect, { tree: path.join(dataDir, 'guard') }], ...(made ? { made } : {}), ...(heldOf(dir).team ? { team: true } : {}) }); }; // (team: renewTeam)
  // what no run touches (run-hook.js, touches) can change while it goes on: the coordinator may be started anew
  const setShut = (dir, list) => { const h = heldOf(dir); if (!h.roots) return false; putRules(dir, { ...h, protect: [...(h.protect ?? []).filter((x) => !x?.shut), ...list] }); return true; };
  // where Claude Code keeps a session's own files (large tool results it spills to disk and reads back)
  const ownFiles = ({ cwd, sessionId }) => path.join(projectDir(cwd, home()), sessionId);
  // Written once per session and kept at the same path: a continued session reads the path it was started with.
  // team: what the second guard goes by (never-use, budgets, allow rules), or null
  // bash: Windows only; settings written anew for a session keep the one it has
  const bashIn = (cwd) => (process.platform === 'win32' ? gitBash({ files: ['settings.local.json', 'settings.json'].map((f) => path.join(cwd ?? '.', '.claude', f)) }) : null);
  // Before other limits take the place of the ones in team.json: the calls an earlier Test Lab wrote were held to those
  const markHeld = (dir) => { let was = null; try { was = JSON.parse(fs.readFileSync(path.join(dir, 'team.json'), 'utf8')); } catch { return; } if (!was?.budgets?.length) return;
    for (const [f, mine] of [[path.join(dir, 'calls.jsonl'), was.budgets.filter((b) => b.per === 'run')], [was.calls, was.budgets.filter((b) => b.per !== 'run')]]) if (f && mine.length) try { markOld(f, mine); } catch (err) { console.error('calls', err.message); } };
  function setTeam({ dir, autonomy, team = null, bash = null }) {
    const n = node(); const script = putGuard(); { const h = heldOf(dir); if (h.team) putRules(dir, { ...h, team: undefined }); } // (these settings name the second guard themselves, or there is nothing for it to do)
    if (team) { markHeld(dir); const f = path.join(dir, 'team.json'); fs.writeFileSync(`${f}.tmp`, JSON.stringify(team, null, 1)); patient(() => fs.renameSync(`${f}.tmp`, f)); }
    const settingsFile = path.join(dir, 'settings.json'); if (!bash) try { bash = JSON.parse(fs.readFileSync(settingsFile, 'utf8')).env?.CLAUDE_CODE_GIT_BASH_PATH ?? null; } catch { /* the first time */ }
    fs.writeFileSync(settingsFile, JSON.stringify(settingsFor({ node: n, script, dir, autonomy, team: team ? { script: putTeamGuard(), allow: (team.allow ?? []).map((r) => r.rule) } : null, phone: fs.existsSync(path.join(dir, 'phones.json')) ? putPhoneGuard() : null, routine: heldRoutine(dir) ? putRoutine() : null, bash }), null, 1));
    return settingsFile;
  }
  // The never-use list and the budgets as they are now, for a session at work: its guard reads them anew at every call. One
  // that was started without such rules has no second guard in its settings, which Claude Code read at its start; the first
  // one asks it then. What the session may do without a question stays as it was started (its settings again), and so does
  // the list its log goes by. Answers 'now', or 'commands' when its page fetches are not seen: an earlier Test Lab started it.
  // open: another program changed the rules and nobody has confirmed that (nor can the confirmed ones always be read, with
  // the keychain locked): nothing this session is held to is taken off until then, new rules are only added.
  function renewTeam(dir, team, { open = false } = {}) {
    const held = heldOf(dir); const file = path.join(dir, 'team.json'); if (!held.roots || (!team && !fs.existsSync(file))) return 'now'; // (being prepared, or nothing to hold it to)
    let was = null; try { was = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none yet, or damaged */ }
    const pre = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')).hooks.PreToolUse; const second = pre.some((x) => x.hooks.some((h) => h.command.includes('run-custom.js')));
    const none = { never: { accounts: [], ids: [], hosts: [] }, budgets: [] }; const { allow: _, ...rules } = team ?? { ...none, ...(open && was?.calls ? { calls: was.calls } : {}) };
    if (open && was) { const both = (a, b) => [...new Map([...(a ?? []), ...(b ?? [])].map((v) => [JSON.stringify(v), v])).values()]; rules.never = Object.fromEntries(Object.keys(none.never).map((k) => [k, both(was.never?.[k], rules.never[k])])); rules.budgets = both(was.budgets, rules.budgets); }
    const want = JSON.stringify({ ...rules, ...(was?.allow ? { allow: was.allow } : {}) }, null, 1);
    if (JSON.stringify(was, null, 1) !== want) {
      putTeamGuard(); markHeld(dir);
      fs.writeFileSync(`${file}.tmp`, want); patient(() => fs.renameSync(`${file}.tmp`, file)); }
    if (!second && !held.team) { putTeamGuard(); putRules(dir, { ...held, team: true }); }
    return second || pre.some((x) => /\bWebFetch\b/.test(x.matcher)) ? 'now' : 'commands';
  }
  // a session that is continued keeps the moment it began: what it made before that is still its own
  function prepare({ dir, cwd = null, roots, protect = [], autonomy, team = null }) {
    const n = node(); if (!n) return { ok: false, error: 'Node.js was not found on this computer. A run needs it (for the project\'s tests and for Test Lab\'s own guard): install Node.js, then run again.' };
    const bash = bashIn(cwd); if (process.platform === 'win32' && !bash) return { ok: false, error: NO_BASH };
    fs.mkdirSync(dir, { recursive: true });
    setRoots(dir, roots, protect, autonomy === 'supervised' ? null : { since: heldOf(dir).made?.since ?? Date.now(), ...madeBy({ cwd, roots, home: home() }) });
    const settingsFile = setTeam({ dir, autonomy, team, bash });
    return { ok: true, settingsFile };
  }

  async function list() {
    const r = await exec(bin(), ['agents', '--json'], { timeoutMs: 15000 });
    try { const all = r.code === 0 ? sessionEntries(JSON.parse(r.out)) : null; if (!all) return null; return all.map((a) => ({ id: String(a.id ?? ''), pid: a.pid ?? null, name: a.name ?? null, state: a.state ?? null, status: a.status ?? null, waitingFor: a.waitingFor ?? null, cwd: a.cwd ?? null, sessionId: a.sessionId ?? null, startedAt: a.startedAt ?? null })); } catch { return null; }
  }
  const fail = (r) => { const e = clip(r.out, 400) || `claude stopped with code ${r.code}`; return { ok: false, error: e, trust: /not trusted|trust prompt/i.test(e) }; };
  // The session a start of this run began, by the id its own start hook left in the run's folder (run-hook.js, sayWho), so
  // never a session of the person's. since: when that start was made. sessionId: the one that was to be continued.
  // null: Claude Code did not say what runs. job: null when it lists none; at: when the hook ran.
  const idFile = (dir) => path.join(dir, 'session.json'); const forget = (dir) => { try { fs.rmSync(idFile(dir), { force: true }); } catch { /* its time tells that it is an older one */ } };
  const named = (dir, since = 0) => { try { const x = JSON.parse(fs.readFileSync(idFile(dir), 'utf8')); return x?.at >= since && /^[a-f0-9-]{36}$/.test(String(x.sessionId)) ? x : null; } catch { return null; } }; // (null: none yet)
  async function find({ dir, sessionId = null, since = 0 }) {
    const l = await list(); if (!l) return null; const own = named(dir, since);
    const by = (id) => (id ? l.find((x) => x.sessionId === id && JOB.test(x.id)) : null); const s = by(own?.sessionId) ?? by(sessionId);
    return { job: s?.id ?? null, sessionId: s?.sessionId ?? null, at: own?.at ?? null, ...(l.length ? {} : { empty: true }) };
  }
  // Claude Code was too slow to say what it started, or said it in words not known here: the session may be there all the same
  async function lookFor(o) { for (const end = Date.now() + lateMs; ;) { const f = await find(o); if (f?.job) return f; if (Date.now() >= end) return null; await new Promise((r) => setTimeout(r, Math.min(1000, lateMs / 5))); } }
  // secrets: { NAME: value } for the session's shell; never part of args, env or the settings file
  async function start({ cwd, args, auth = {}, dir, secrets = {} }) {
    const left = putSecrets(dir, secrets); forget(dir); const since = Date.now();
    try {
      const r = await exec(bin(), args, { cwd, env: runEnv(auth), timeoutMs: startMs });
      let job = r.code === 0 ? jobOf(r.out) : null; const unsure = !job && (r.late || r.code === 0);
      if (unsure) job = (await lookFor({ dir, since }))?.job ?? null;
      if (!job) { dropSecrets(dir); return r.code === 0 ? { ok: false, late: true, error: `Claude Code did not say which session it started: ${clip(r.out, 200)}` } : { ...fail(r), ...(unsure ? { late: true } : {}) }; }
      return { ok: true, job, left };
    } catch (err) { dropSecrets(dir); return { ok: false, error: String(err.message ?? err) }; }
  }
  async function resume({ cwd, sessionId, prompt, auth = {}, dir, secrets = {}, names = [] }) {
    if (!/^[a-f0-9-]{36}$/.test(String(sessionId ?? ''))) return { ok: false, error: 'This run has no session to continue.' };
    putGuard(); const left = putSecrets(dir, secrets, names); // (the guard of this Test Lab: the one an earlier one left only adds)
    forget(dir); const since = Date.now();
    const r = await exec(bin(), resumeArgs({ sessionId, prompt }), { cwd, env: runEnv(auth), timeoutMs: startMs });
    let copy = copyOf(r.out); let job = r.code === 0 && !copy ? jobOf(r.out) : null; const unsure = !copy && !job && (r.late || r.code === 0);
    if (unsure) { const f = await lookFor({ dir, sessionId, since }); if (f && f.sessionId !== sessionId) copy = f.job; else job = f?.job ?? null; }
    if (copy) {
      // Claude Code started a second session instead of continuing this one: that copy is Test Lab's own doing, so it is stopped
      dropSecrets(dir);
      const said = 'Claude Code started a copy of the session instead of continuing it (the session was still running, or its options changed).';
      if (!JOB.test(copy)) return { ok: false, copy, error: `${said} It did not say which one, so the copy goes on using your Claude plan or API key: run "claude agents" in a terminal and stop the newest session of that name.` };
      copies.add(copy); await endCopies();
      return { ok: false, copy, error: copies.has(copy) ? `${said} The copy could not be stopped, and it goes on using your Claude plan or API key. Test Lab tries again by itself; if that does not help, run "claude stop ${copy}" in a terminal.` : `${said} The copy was stopped; try again in a moment.` };
    }
    if (!job) { dropSecrets(dir); return r.code === 0 ? { ok: false, late: true, error: `Claude Code did not say which session it continued: ${clip(r.out, 200)}` } : { ...fail(r), ...(unsure ? { late: true } : {}) }; }
    return { ok: true, job, left };
  }
  async function stop(job) {
    if (!JOB.test(String(job ?? ''))) return { ok: false, error: 'No session to stop' };
    const r = await stops.asked(job, (born) => exec(bin(), ['stop', job], { born, start: apart }));
    return r.code === 0 ? { ok: true } : { ok: false, error: clip(r.out, 300) || `claude stopped with code ${r.code}` };
  }
  // copies Test Lab caused and Claude Code did not stop yet: tried again until it says so, or lists them no more
  const copies = new Set();
  const sight = createSight(); async function endCopies() { for (const id of [...copies]) if ((await endSession({ stop, list, job: id, see: (l) => sight.ask(l, id, { says: () => says(id) }) })).ok) copies.delete(id); }
  // its own job file says that it ended (that it does not say so proves nothing)
  const says = (job) => jobSays(job, home()); const ended = (job) => says(job) === 'stopped';
  // gone from Claude Code's list (a continue of a session still listed would start a copy)
  async function gone(job, { tries = 40, everyMs = 500 } = {}) {
    for (let i = 0; i < tries; i += 1) { const l = await list(); if (l && !l.some((x) => x.id === job)) return true; await new Promise((r) => setTimeout(r, everyMs)); }
    return false;
  }
  // the session's own line about what it needs ("approve Write: …"), from its job file
  function needsOf(job) {
    if (!JOB.test(String(job ?? ''))) return null;
    try { const s = JSON.parse(fs.readFileSync(path.join(jobDir(job, home()), 'state.json'), 'utf8')); return typeof s.needs === 'string' && s.needs.trim() ? s.needs : null; } catch { return null; }
  }
  const transcript = ({ cwd, sessionId }) => path.join(projectDir(cwd, home()), `${sessionId}.jsonl`);
  // how much of a session's transcript is written: where a continued run's own part starts
  const size = (at) => { try { return fs.statSync(transcript(at)).size; } catch { return 0; } };
  // what it and its experts have written so far (writtenIn). dir: the run's folder, for one whose start nobody saw the end of
  const written = ({ cwd, sessionId = null, dir = null, since = 0 }) => writtenIn({ cwd, ids: [sessionId, dir ? named(dir, since)?.sessionId : null] }, home());
  // Reads one session's transcript as it grows: its events, and the usage of it and of its experts. from: where this
  // run's part of the transcript starts (a continued session carries its earlier runs); what is before it is read for
  // the usage and for what the later lines refer to, and gives no events.
  function reader({ cwd, sessionId, from = 0 }) {
    const file = transcript({ cwd, sessionId });
    const main = { pos: 0, rest: '' }; const carry = { first: true, tasks: new Map() };
    const usage = new Map(); const subs = new Map(); const here = { said: 0, priced: 0 }; let broken = null; // here: answers in this run's part, and those that say what they used
    while (main.pos < from) { const lines = tail(file, main, from); if (!lines.length && main.pos < from) break; usageInto(lines, usage); transcriptEvents(lines, carry); }
    if (from > 0) { main.pos = Math.max(main.pos, Math.min(from, size({ cwd, sessionId }))); main.rest = ''; carry.first = true; carry.turn = null; }
    return {
      events() {
        const lines = tail(file, main);
        usageInto(lines, usage); for (const l of lines) if (l.includes('"assistant"')) try { const j = JSON.parse(l); if (j.type === 'assistant' && !j.isApiErrorMessage) { here.said += 1; if (Object.entries(j.message?.usage ?? {}).some(([k, v]) => /_tokens$/.test(k) && v > 0)) here.priced += 1; } } catch { /* no line of the transcript */ }
        return transcriptEvents(lines, carry);
      },
      // how the last turn stands (see transcriptEvents); null when this run's part of the transcript has none yet
      turn: () => carry.turn ?? null,
      // the session is about to be told something more: only what comes after this counts as its end
      newTurn() { carry.turn = null; },
      // estimated: this session's messages and its experts' (their transcripts sit beside it)
      spent() {
        let names = []; const sub = path.join(path.dirname(file), sessionId, 'subagents');
        try { names = fs.readdirSync(sub).filter((n) => n.endsWith('.jsonl')); } catch { names = []; }
        broken = null; for (const n of names) { if (!subs.has(n)) subs.set(n, { pos: 0, rest: '' }); try { usageInto(tail(path.join(sub, n), subs.get(n)), usage); } catch (err) { broken = err; } }
        return estimateUsd([...usage.values()]);
      },
      at: file,
      // why what it spends cannot be told from its transcript, or null when it can (nothing said yet is nothing spent)
      blind() {
        try { const fd = fs.openSync(file, 'r'); try { fs.readSync(fd, Buffer.alloc(1), 0, 1, 0); } finally { fs.closeSync(fd); } } catch (err) { return err.code === 'ENOENT' ? 'Claude Code keeps no record of its session' : `the record of its session cannot be read (${err.code ?? err.message})`; }
        try { fs.readdirSync(path.join(path.dirname(file), sessionId, 'subagents')); } catch (err) { if (err.code !== 'ENOENT') broken = err; }
        if (broken) return `the record of one of its experts cannot be read (${broken.code ?? broken.message})`;
        return (here.said && !here.priced) || !Number.isFinite(estimateUsd([...usage.values()])) ? 'the record of its session does not say what it used' : null;
      },
    };
  }
  return { list, start, resume, find, stop, settle: stops.settle, endCopies, gone, ended, says, needsOf, reader, size, written, prepare, setTeam, renewTeam, setRoots, setShut, ownFiles, handed, dropSecrets, guard: () => guard };
}

// A terminal's output is masked piece by piece, as it comes. A secret cut in two by the pty would pass, so the end of a
// piece that could be the start of a secret is held back until the next piece arrives. It is held a moment only (a
// prompt that ends in such letters must not freeze; one that matches four characters or more is held longer), then
// shown as it is and remembered: when what follows makes it a secret after all, the rest of it is masked, so a secret
// is never on the screen whole, however slowly it is written. The terminal's own codes are not part of the text: one
// that only erases what follows or shows the cursor goes out at once, ahead of what is held (Windows' console draws a
// line again and erases its rest in the middle of a write); any other (a colour, a cursor move) lets go of what is
// held first, so the start of a secret may show, and its rest is masked. The limit, said in the line above the
// terminal: a secret drawn out of order, or over several lines, still shows.
const HOLD_MS = 150; const HOLD_LONG_MS = 1000;
// Every kind of code counts, as the terminal reads them: a string (a title, a link; its own text is masked by itself), a
// sequence of any form, the short ones (a character set, as in the reset of "tput sgr0"), and single control characters.
const STRING = '(?:\\x1b[\\]PX^_]|[\\x90\\x98\\x9d-\\x9f])[^\\x07\\x18\\x1a\\x1b\\x9c]*'; const SEQUENCE = '(?:\\x1b\\[|\\x9b)[\\x00-\\x17\\x19\\x1c-\\x3f\\x7f]*'; const SHORT = '\\x1b[ -/]*';
const CODE = new RegExp(`(${STRING}(?:\\x1b\\\\|[\\x07\\x18\\x1a\\x9c]|(?=\\x1b[^\\\\]))|${SEQUENCE}[@-~\\x18\\x1a]|\\x1b[ -/]+[0-~]|\\x1b[0-OQ-WYZ\\\\\`-~]|[\\x00-\\x07\\x0e-\\x1a\\x1c-\\x1f\\x7f-\\x8f\\x91-\\x97\\x99\\x9a\\x9c])`);
const CUT_CODE = new RegExp(`(?:${STRING}\\x1b?|${SEQUENCE}|${SHORT})$`); const IS_STRING = new RegExp(`^${STRING}`); const STRING_END = /\x1b\\?|[\x07\x18\x1a\x9c]/; const STRING_MAX = 64_000;
const QUIET_CODE = /^(?:(?:\x1b\[|\x9b)(?:0?[KJ]|\?25[hl])|[\x00-\x07\x7f])$/;
function streamMask(mask, tailOf, out, holdMs = HOLD_MS, longMs = HOLD_LONG_MS) {
  let shown = ''; let held = ''; let cut = ''; let timer = null; // shown: let go of, still the start of a possible secret; cut: a code whose end has not come
  let sent = 0; let inside = false; // sent: how much of that code is out already; inside: a string too long to be kept is going out
  // (what was shown and what is let go of may together be a shorter secret that starts a longer one)
  const letGo = () => { if (!held) return ''; const all = shown + held; const m = mask(all); const now = m.startsWith(shown) ? m.slice(shown.length) : m; shown = all; held = ''; return now; };
  const text = (d) => {
    const buf = shown + held + d; let n = 0; try { n = tailOf(buf); } catch { n = 0; }
    const ready = n ? buf.slice(0, -n) : buf;
    if (ready.length < shown.length || (shown && !ready.length)) { held = buf.slice(shown.length); shown = shown.slice(ready.length); return ''; } // still only the start of one
    const m = mask(ready); const now = m.startsWith(shown) ? m.slice(shown.length) : m; // (not: a secret began in what was shown)
    shown = ''; held = n ? buf.slice(-n) : ''; return now;
  };
  return (d) => {
    clearTimeout(timer); timer = null;
    let now = '';
    if (inside) { const e = STRING_END.exec(d); const n = e ? e.index + e[0].length : d.length; now = mask(d.slice(0, n)); d = d.slice(n); inside = !e; }
    let all = cut + d; let gone = sent; const c = CUT_CODE.exec(all); cut = c ? c[0] : ''; if (c) all = all.slice(0, c.index); if (all) sent = 0;
    if (all) all.split(CODE).forEach((x, i) => {
      if (!x) return; const skip = gone; const rest = x.slice(skip); gone = 0; // (the first piece is the code that was cut)
      now += i % 2 ? (QUIET_CODE.test(x) ? rest : letGo() + (IS_STRING.test(x) ? mask(x).slice(skip) : rest)) : text(rest);
    });
    if (cut.length > STRING_MAX && IS_STRING.test(cut)) { now += letGo() + mask(cut); cut = ''; inside = true; }
    if (now) out(now);
    const part = () => (IS_STRING.test(cut) ? '' : cut.slice(sent)); // (a terminal shows nothing of a string before its end: it may wait)
    if (held || part()) timer = setTimeout(() => { timer = null; const more = part(); const last = letGo() + more; sent += more.length; if (last) out(last); }, held && shown.length + held.length >= 4 ? longMs : holdMs);
  };
}

module.exports = { exec, endSession, sessionEntries, createSight, missed, writtenIn, jobSays, streamMask, createSessionDriver, testerArgs, fitBrief, resumeArgs, settingsFor, hookCommand, permissionModeOf, runEnv, phaseOf, waitText, transcriptEvents, usageInto, estimateUsd, priceOf, jobOf, copyOf, projectDir, realFolder, sameFolder, tail, excludeLocally, madeBy };
