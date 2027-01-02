// Running the loop without the terminal: what the coordinator is saying (its transcript, read from the end),
// whether it is up, stuck or waiting for a person, and the commands that start, stop and restart it.
// Reads only the session's transcript and job files. It never touches the daemon's sockets or keys.
const fs = require('node:fs');
const { launchWith } = require('./winbin'); const { wholeLetters } = require('./text-file');
const { SHELL_TOOLS } = require('./product/run-hook');
const { copyOf, endSession, sessionEntries, createSight, jobSays, writtenIn } = require('./product/sessions'); const { createStops, apart } = require('./stops');
const os = require('node:os');
const path = require('node:path');
const { obj, objs, parsed } = require('./shape');
const { spawn } = require('node:child_process');

const json = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const clip = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n)}…` : t; };
const { jobDir, projectDir, inside, sameFolder } = require('./claude-home');

// The last part of a file, whole lines only. Transcripts run to tens of megabytes; they are never read whole.
function tailLines(file, bytes) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return null; }
  try {
    const size = fs.fstatSync(fd).size;
    const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const text = buf.toString('utf8');
    const lines = text.split('\n');
    if (start > 0) lines.shift(); // the first line is cut somewhere in the middle
    return { lines, size, from: start };
  } finally { fs.closeSync(fd); }
}

function toolBrief(name, given) {
  const input = obj(given) ?? {};
  if (SHELL_TOOLS.includes(name) && input.command != null) return clip(input.description ? `${input.description} · ${input.command ?? ''}` : input.command, 400);
  if (name === 'mcp__achilles__delegate_qa') return clip(input.task, 500);
  if (name === 'SendMessage') return clip(`to ${input.to ?? input.recipient ?? '?'}: ${input.summary ?? input.message ?? input.content ?? ''}`, 400);
  if (name === 'AskUserQuestion') return clip(objs(input.questions).map((q) => q.question).join(' / '), 600);
  if (name === 'Agent' || name === 'Task') return clip(`${input.subagent_type ?? 'agent'}: ${input.description ?? ''}`, 300);
  if (/^(Read|Edit|Write)$/.test(name)) return clip(input.file_path, 300);
  if (name === 'Skill') return clip(`${input.skill ?? ''} ${input.args ?? ''}`, 200);
  const s = JSON.stringify(input);
  return clip(s === '{}' ? '' : s, 300);
}

const resultText = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? objs(c).filter((x) => x.type === 'text').map((x) => x.text).join('\n') : '');

// Transcript lines -> what a reader of the terminal would have seen, in order.
function parseTranscript(lines, open = new Map()) { // open: tool calls still waiting for their result
  const events = [];
  for (const line of lines) {
    if (!line || line.length > 2_000_000 || line[0] !== '{') continue;
    if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (j.type !== 'user' && j.type !== 'assistant') continue;
    const at = j.timestamp ?? null;
    const content = j.message?.content;
    if (j.type === 'assistant') {
      for (const c of objs(content)) {
        if (c.type === 'text' && c.text?.trim()) events.push({ at, kind: 'say', text: clip(c.text, 6000) });
        else if (c.type === 'tool_use') {
          const ev = { at, kind: 'tool', tool: c.name, text: toolBrief(c.name, c.input), id: c.id, done: false };
          if (c.name === 'AskUserQuestion') ev.questions = objs(c.input?.questions).map((q) => ({ question: clip(q.question, 600), options: objs(q.options).map((o) => clip(o.label, 120)) }));
          events.push(ev); open.set(c.id, ev);
        }
      }
    } else if (typeof content === 'string') {
      const kind = j.origin?.kind ?? 'human';
      if (kind === 'human') events.push({ at, kind: 'you', text: clip(content, 4000) });
      else if (kind === 'task-notification') events.push({ at, kind: 'task', text: clip(content.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] ?? content, 400) });
      else events.push({ at, kind: kind === 'plugin' ? 'plugin' : 'peer', from: j.origin?.name ?? null, text: clip(String(j.origin?.body ?? content).replace(/^Another Claude session sent a message:\s*/, '').replace(/<\/?agent-message[^>]*>/g, '').replace(/<artifact-content-authored-by-others\/>[\s\S]*$/, '').trim(), 3000) });
    } else if (Array.isArray(content)) {
      for (const c of objs(content)) {
        if (c.type === 'tool_result') { const ev = open.get(c.tool_use_id); if (ev) { ev.done = true; ev.error = !!c.is_error; ev.result = clip(resultText(c.content), 1200); open.delete(c.tool_use_id); } }
        else if (c.type === 'text' && c.text?.trim()) events.push({ at, kind: 'you', text: clip(c.text, 4000) });
      }
    }
  }
  return events;
}

function readRange(file, from, to) {
  const fd = fs.openSync(file, 'r');
  try { const buf = Buffer.alloc(to - from); fs.readSync(fd, buf, 0, buf.length, from); return buf; } finally { fs.closeSync(fd); }
}

// Transcripts run to tens of megabytes and most of their lines are bookkeeping, so the first read walks back
// from the end in pieces until there is enough conversation, and later reads only take what was added.
const WANT = 250; // spoken events (not commands) to show
const PIECE = 6_000_000;
const DEEPEST = 60_000_000;
const cache = new Map();
function readTranscript(file) {
  let size;
  try { size = fs.statSync(file).size; } catch { return null; }
  const had = cache.get(file);
  if (had && size === had.size) return had;
  if (had && size > had.size) {
    const buf = readRange(file, had.size, size); const whole = wholeLetters(buf); const text = had.rest + buf.toString('utf8', 0, whole);
    const cut = text.lastIndexOf('\n');
    had.events.push(...parseTranscript(text.slice(0, cut + 1).split('\n'), had.open));
    if (had.events.length > 4000) had.events.splice(0, had.events.length - 3000);
    had.rest = text.slice(cut + 1); had.size += whole; // (what is not a whole letter yet is read with the next piece)
    return had;
  }
  let from = size;
  let carry = Buffer.alloc(0); // the cut-off start of the piece after this one
  const pieces = [];
  let spoken = 0;
  while (from > 0 && spoken < WANT && size - from < DEEPEST) {
    const start = Math.max(0, from - PIECE);
    const buf = Buffer.concat([readRange(file, start, from), carry]);
    const nl = start === 0 ? -1 : buf.indexOf(10);
    carry = start === 0 ? Buffer.alloc(0) : buf.subarray(0, nl + 1);
    const lines = buf.subarray(nl + 1).toString('utf8').split('\n');
    pieces.unshift(lines);
    spoken += lines.reduce((n, l) => n + (l.length < 2_000_000 && (l.includes('"type":"text"') || (l.includes('"type":"user"') && l.includes('"promptSource"'))) ? 1 : 0), 0);
    from = start;
  }
  const open = new Map();
  const all = pieces.flat();
  const rest = all.length && !all[all.length - 1].endsWith('}') ? all.pop() : ''; // a line still being written
  const entry = { size, events: parseTranscript(all, open), open, rest, partial: from > 0 };
  cache.set(file, entry);
  if (cache.size > 6) cache.delete(cache.keys().next().value);
  return entry;
}

function transcript({ coordinator, agentId = null, home = os.homedir() }) {
  if (!coordinator?.sessionId || !coordinator.cwd) return { events: [], missing: true };
  if (agentId != null && !/^[a-f0-9]{6,40}$/.test(agentId)) return { events: [], missing: true };
  const dir = projectDir(coordinator.cwd, home);
  const file = agentId ? path.join(dir, coordinator.sessionId, 'subagents', `agent-${agentId}.jsonl`) : path.join(dir, `${coordinator.sessionId}.jsonl`);
  let t;
  try { t = readTranscript(file); } catch { t = null; }
  if (!t) return { events: [], missing: true };
  // the last WANT spoken events and the commands between them
  let i = t.events.length; let spoken = 0;
  while (i > 0 && spoken < WANT) { i -= 1; if (t.events[i].kind !== 'tool') spoken += 1; }
  return { events: t.events.slice(Math.max(i, t.events.length - 1500)), size: t.size, partial: t.partial || i > 0 };
}

// A question the loop has put to a person and nobody has answered yet.
function pendingQuestion(events) {
  for (let i = events.length - 1; i >= 0 && i > events.length - 80; i -= 1) {
    const e = events[i];
    if (e.kind === 'you') return null;
    if (e.kind === 'tool' && e.tool === 'AskUserQuestion') return e.done ? null : { at: e.at, questions: e.questions ?? [] };
  }
  return null;
}

// What a session waits for, when it does not say so itself.
const WAITS = { 'permission prompt': 'It asks permission for an action: see its terminal below.', 'input needed': 'It asked a question: see its terminal below.' };

// Up, working, waiting for a person, or not there at all.
// mode: what the person chose for the coordinator, 'ready' (waits in the console, picks up no ticket) or 'watching'.
// seeWatcher: whether Test Lab can see a running watcher at all (it knows the QA pipeline's script name).
function health({ model, coordinator, events = [], running = null, now = Date.now(), home = os.homedir(), mode = 'watching', seeWatcher = true }) {
  if (!coordinator) return { status: 'down', label: 'not running', reason: 'No coordinator session is running on this machine.' };
  // Claude Code's own list of live sessions decides whether it is up; the job file can be stale.
  const live = running?.get?.(coordinator.job) ?? null; // Claude Code's own, freshest word on the session
  if (running && !running.has(coordinator.job)) return { status: 'down', stopped: true, label: 'stopped', reason: `${called(coordinator.name)} is stopped. Its conversation is kept and it can be continued.`, detail: coordinator.detail, at: coordinator.updatedAt };
  const timeline = tailLines(path.join(jobDir(coordinator.job, home), 'timeline.jsonl'), 20_000);
  let last = null;
  for (const l of (timeline?.lines ?? []).reverse()) { last = parsed(l); if (last) break; /* (a cut line, or no entry at all) */ }
  // The list of live sessions is asked only now and then; the job file changes at once. A session that is active and
  // needs nothing has its answer already, whatever the older list still says.
  const answered = coordinator.tempo === 'active' && !coordinator.needs;
  const listed = live?.state ?? last?.state ?? coordinator.state;
  const state = answered && listed === 'blocked' ? 'working' : listed;
  // a timeline line without text is a turn's start: its detail is the message that started it, not the session's words
  const words = last?.text === '' && last.detail ? last.detail : null; const own = (d) => (d && d !== words ? d : '');
  const detail = own(last?.detail) || own(coordinator.detail) || '';
  // the newest sign of life: Claude Code writes the timeline only now and then, the conversation at every step
  const at = [last?.at, coordinator.updatedAt, events.at(-1)?.at].filter((x) => Number.isFinite(Date.parse(x))).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
  const quietMin = at ? Math.round((now - Date.parse(at)) / 60e3) : null;
  const ask = pendingQuestion(events);
  if (/^(stopped|failed|exited|dead)$/.test(state ?? '')) return { status: 'down', label: state, reason: `The coordinator session is ${state}.`, detail, at };
  if (ask) return { status: 'needs-you', label: 'needs your answer', reason: 'The coordinator asked a question and is waiting for the answer.', questions: ask.questions, detail, at: ask.at ?? at };
  if (state === 'blocked' || coordinator.needs) return { status: 'needs-you', label: 'needs your answer', reason: clip(String(coordinator.needs ?? '').replace(/^\s*answer:\s*/i, '') || (last?.state === 'blocked' && detail) || WAITS[live?.waitingFor] || 'It waits for you: what it asks is in its terminal below.', 600), text: last?.state === 'blocked' ? clip(last?.text, 1500) : '', detail, at };
  const pollMin = model.loop?.lastPoll ? Math.round((now - Date.parse(model.loop.lastPoll)) / 60e3) : null;
  // ready: up and waiting for the person; no watcher is expected, so its absence is not a warning
  if (!coordinator.watching && mode !== 'watching') return { status: 'ready', mode: 'ready', label: state === 'working' ? 'ready · working' : 'ready', reason: 'The coordinator is up and waiting for you in its panel. It picks up no Jira ticket by itself: auto pick-up, in the header of a project, has its tickets tested.', detail, at };
  if (!coordinator.watching && seeWatcher) return { status: 'stale', mode: 'watching', label: 'watcher not running', reason: 'The session is up, but it is not running the ticket watcher, so no new work will arrive.', detail, at };
  if (pollMin != null && pollMin > 45) return { status: 'stale', mode: 'watching', label: 'not polling', reason: `Jira was last polled ${pollMin} minutes ago.`, detail, at };
  // a long step (a test suite, its experts at work) writes nothing for a while: said in the reason, no warning
  if (state === 'working' && quietMin != null && quietMin > 90) return { status: 'working', mode: 'watching', label: 'working', reason: `It is working. Its last new line was ${quietMin} minutes ago.`, detail, at };
  return { status: state === 'working' ? 'working' : 'idle', mode: 'watching', label: state === 'working' ? 'working' : 'watching', reason: detail || (state === 'working' ? 'It is working.' : 'The coordinator watches Jira for tickets to test.'), detail, at };
}

function run(bin, args, { cwd, timeoutMs = 30000, born = () => {}, start = spawn } = {}) {
  return new Promise((resolve) => {
    let out = '';
    let child;
    try { const l = launchWith(bin, args); child = start(l.file, [...l.pre, ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] }); born(child); } catch (e) { return resolve({ code: -1, out: e.message }); }
    // (answered here too: a program it started can keep its output open after it is killed, and `close` then never comes)
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } resolve({ code: -1, late: true, out: 'Claude Code did not answer in time' }); }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out: e.code === 'ENOENT' ? 'Claude Code is not installed on this machine' : String(e.message) }); });
    child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out: out.trim() }); });
  });
}

async function listSessions(claudeBin) {
  const r = await run(claudeBin, ['agents', '--json'], { timeoutMs: 15000 });
  try { const all = r.code === 0 ? sessionEntries(JSON.parse(r.out)) : null; if (!all) return null; return all.map((a) => ({ id: String(a.id ?? ''), pid: a.pid ?? null, name: a.name ?? null, state: a.state ?? a.status ?? null, status: a.status ?? null, waitingFor: a.waitingFor ?? null, cwd: a.cwd ?? null, sessionId: a.sessionId ?? null })); } catch { return null; }
}

// Whether a session is there, by a list of Claude Code: 'here', 'gone' or 'doubt' (product/sessions.js, createSight). One this
// Test Lab never saw at work is not missed when a list leaves it out: only for one that was there a moment ago is that no proof.
// everyMs: how often the caller looks; three of those with nothing listed, and never more than a minute, are enough
// What its own job file says counts too (sessions.js, jobSays): filesIn, where those are, is told by main.js
let sight = createSight(); const wasHere = new Set(); const wasEnded = new Set(); let files = null; const filesIn = (home) => { files = home; }; const says = (job) => (files ? jobSays(job, files) : null); const looksEvery = (everyMs) => { sight = createSight({ goneMs: Math.min(60e3, 3 * everyMs) }); };
const where = new Map(); // job -> where it writes, as the last list that showed it said
// who: { sessionId, cwd } as it is on record: after a restart no list may have shown it yet
function seen(list, job, who = null) { const s = list?.find((x) => x.id === job); if (s?.sessionId && s.cwd) where.set(job, { cwd: s.cwd, ids: [s.sessionId] }); else if (who?.sessionId && who.cwd && !where.has(job)) where.set(job, { cwd: who.cwd, ids: [who.sessionId] }); const is = sight.ask(list, job, { size: () => (files && where.has(job) ? writtenIn(where.get(job), files) : null), ended: wasEnded.has(job) || (!wasHere.has(job) && says(job) !== 'works'), says: () => says(job) }); if (is === 'here') { wasHere.add(job); wasEnded.delete(job); } else if (is === 'gone') wasHere.delete(job); return is; }
// left out of this list, while its own file says that it works: nothing is started, stopped or continued on such a list
const hidden = (list, job) => !!list && !list.some((x) => x.id === job) && says(job) === 'works';
const NOT_SURE = (name) => `Claude Code does not list ${name} just now, so Test Lab cannot tell whether it still runs. Nothing was changed. Try again in a minute.`;

// Sessions in or above the checkout: a loop that exists, running or not, must be reopened, never doubled.
function sessionsNear(sessions, workspace) {
  return sessions.filter((s) => inside(workspace, s.cwd));
}

// The short id `claude --bg` prints for the session it started (eight hex digits, not part of a session uuid).
const printedJob = (out) => [...String(out ?? '').matchAll(/(?<![\w-])([a-f0-9]{8})(?![\w-])/g)].map((m) => m[1]).at(-1) ?? null;

// args(stopped): the command line for continuing the stopped coordinator, or (null) for starting a new one.
// What Start may do, from Claude Code's own session list: one loop at a time. refuse (with the reason), continue the
// stopped coordinator, or start a new one.
// Test Lab's own session is called "QA Loop" in Claude Code; Test Lab's texts call it the coordinator. A session the
// person attached keeps the name they gave it.
const called = (name, own = 'The coordinator') => (!name || name === 'QA Loop' ? own : name);
// runs: the ids of the sessions Test Lab started for tickets. They are named after the ticket and its stage, so a project
// called QAS or a stage called QA must not make one look like a loop.
function startDecision({ live, coordinator = null, workspace, cwd = workspace, runs = [] }) {
  if (!workspace) return { do: 'refuse', error: 'Choose the test-automation checkout in Settings first' };
  if (!live) return { do: 'refuse', error: 'Claude Code did not give its list of sessions, so Test Lab cannot tell whether a loop is already running. Nothing was started.' };
  if (coordinator && live.some((s) => s.id === coordinator.job)) return { do: 'refuse', error: `${called(coordinator.name)} is already running` };
  if (coordinator?.sessionId && /^[a-f0-9-]{36}$/.test(coordinator.sessionId)) return { do: 'continue' };
  const near = [...new Set([...sessionsNear(live, workspace), ...sessionsNear(live, cwd), ...live.filter((s) => inside(s.cwd, cwd))])].filter((s) => /qa|loop|pipeline/i.test(s.name ?? '') && !runs.includes(s.id));
  if (near.length) return { do: 'refuse', error: `A loop session already exists here (${near.map((s) => `${s.name} · ${s.state}`).join(', ')}), and two loops would claim and post twice.`, next: 'Attach it with "use another session…" in Settings → Coordinator, or stop it and press try again.' };
  return { do: 'start' };
}
// Continuing a session that Claude Code still counts as running starts a copy of it: a second coordinator. The session
// list is no proof against that (right after a stop it can say "stopped" too early), only Claude Code's answer is. So the
// copy, which is Test Lab's own doing, is stopped, by the id that answer names and never any other, and the continue is
// tried again after a wait. The session itself is never stopped here.
//   { ok, job } · { ok: false, copy: true, error, next } when it stayed a copy, or one could not be stopped
const COPY_WAITS = [1500, 3000, 6000]; // before the second, third and fourth try
const strays = new Set(); // copies that could not be stopped: nothing is continued while one of them may run
let stops = createStops(); const stopsIn = (dir) => { stops = createStops(dir); }; // (where they are noted is told by main.js)
const ending = (claudeBin, job, more = {}) => endSession({ job, list: () => listSessions(claudeBin), stop: async (id) => { const r = await stops.asked(id, (born) => run(claudeBin, ['stop', id], { born, start: apart })); return r.code === 0 ? { ok: true } : { ok: false, error: clip(r.out, 300) || `claude stopped with code ${r.code}` }; }, see: (l) => seen(l, job), ...more }).then((x) => { if (x.ok) { wasHere.delete(job); wasEnded.add(job); } return x; });
async function stopCopy(claudeBin, id) {
  strays.add(id);
  for (let i = 0; i < 3; i += 1) {
    if ((await ending(claudeBin, id)).ok) { strays.delete(id); return true; }
    await new Promise((res) => setTimeout(res, 300));
  }
  return false;
}
async function continueSession({ claudeBin, coordinator: c, args, waits = COPY_WAITS }) {
  const name = called(c.name, 'the coordinator'); let up = false;
  const second = (id) => ({ ok: false, copy: true, error: `Claude Code opened a second session (${id}) instead of continuing ${name}, and Test Lab could not stop it.`, next: `Run "claude stop ${id}" in a terminal, then start the coordinator again. Its own conversation is kept.` });
  for (const id of [...strays]) if (!(await stopCopy(claudeBin, id))) return second(id);
  for (let i = 0; i <= waits.length; i += 1) {
    if (i) {
      await new Promise((res) => setTimeout(res, waits[i - 1]));
      up = !!(await listSessions(claudeBin))?.some((s) => s.id === c.job); if (up) continue; // it is still ending, or somebody started it
    }
    const r = await run(claudeBin, args, { cwd: c.cwd, timeoutMs: 60000 }); const copy = copyOf(r.out);
    if (!copy && r.code === 0) wasEnded.delete(c.job);
    if (!copy) return r.code === 0 ? { ok: true, note: clip(r.out, 400) || 'Continued.', job: printedJob(r.out) } : { ok: false, error: clip(r.out, 400) || `claude stopped with code ${r.code}` };
    if (!/^[a-f0-9]{8}$/.test(copy) || copy === c.job) return { ok: false, copy: true, error: `Claude Code opened a second session instead of continuing ${name}, and did not say which one.`, next: 'Run "claude agents" in a terminal, stop the newest session of that name, then start the coordinator again.' };
    if (!(await stopCopy(claudeBin, copy))) return second(copy);
    // it works on, and this list does not show it: each further try would open one more
    if (hidden(await listSessions(claudeBin), c.job)) return { ok: false, copy: true, error: `Claude Code does not list ${name} just now, and it still runs: the try to continue it opened a second session, which Test Lab stopped at once. The conversation of ${name} is kept.`, next: 'Wait a minute, then start it again.' };
  }
  if (up) return { ok: false, error: `${name} is already running` };
  return { ok: false, copy: true, error: `Claude Code still counts ${name} as running, so each try to continue it opened a second session. Test Lab stopped those at once; the conversation of ${name} is kept.`, next: 'Wait a minute, then start it again.' };
}
// cwd: the folder a new coordinator runs in (the workspace, or a folder that contains it).
// A start that was not answered in time may have started its session all the same: the one session of that name in that
// folder that was not there before. Watched as the coordinator, or the next start would find a loop nobody knows.
async function startedLate(claudeBin, before, line, cwd) {
  const name = line[line.indexOf('--name') + 1];
  for (let i = 0; i < 3; i += 1) {
    if (i) await new Promise((res) => setTimeout(res, 1000));
    const fresh = ((await listSessions(claudeBin)) ?? []).filter((s) => s.name === name && sameFolder(s.cwd, cwd) && !before.some((x) => x.id === s.id));
    if (fresh.length) return fresh.length === 1 ? fresh[0].id : null;
  }
  return null;
}
async function control({ action, claudeBin, workspace, cwd = workspace, job, coordinator = null, args, waits = null, runs = [], timeoutMs = 60000, onOldStop = null }) {
  const ok = (r, done) => (r.code === 0 ? { ok: true, note: clip(r.out, 400) || done, job: printedJob(r.out) } : { ok: false, error: clip(r.out, 400) || `claude stopped with code ${r.code}` });
  // (one of an earlier Test Lab may be on its way still)
  if ((action === 'start' || action === 'restart') && job && !(await stops.settle(job, onOldStop))) return { ok: false, own: true, error: `An earlier stop of ${called(coordinator?.name, 'the coordinator')} is still under way and would end it again. Nothing was started.`, next: 'Try again in a minute.' };
  if (action === 'start') {
    const live = workspace ? await listSessions(claudeBin) : []; const d = startDecision({ live, coordinator, workspace, cwd, runs });
    if (live && coordinator && seen(live, coordinator.job, coordinator) === 'doubt') return { ok: false, own: true, unsure: true, error: NOT_SURE(called(coordinator.name, 'the coordinator')) };
    if (d.do === 'refuse') return { ok: false, own: true, error: d.error, ...(d.next ? { next: d.next } : {}) }; // own: Test Lab's word; Claude Code was not asked
    if (d.do === 'continue') return continueSession({ claudeBin, coordinator, args: args(coordinator), ...(waits ? { waits } : {}) });
    const line = args(null); const r = await run(claudeBin, line, { cwd, timeoutMs }); const late = r.late ? await startedLate(claudeBin, live, line, cwd) : null;
    return late ? { ok: true, note: 'Started; Claude Code took long to answer.', job: late } : ok(r, 'Started.');
  }
  if (!/^[a-f0-9]{6,12}$/.test(String(job ?? ''))) return { ok: false, error: 'No coordinator session to act on' };
  { const l = await listSessions(claudeBin); if (l && !l.some((s) => s.id === job) && seen(l, job, coordinator) === 'gone') return { ok: false, error: 'That session is not in Claude Code\'s list any more' }; } // (no list says nothing)
  if (action === 'stop') { // stopped only when Claude Code says so; still: it may work on (src/main.js tries again)
    const x = await ending(claudeBin, job); if (x.ok) return { ok: true, note: 'Stopped. Its conversation is kept.' };
    return { ok: false, still: true, error: `Claude Code did not stop ${called(coordinator?.name, 'the coordinator')}: ${String(x.error).replace(/[.\s]+$/, '')}. ${x.unread ? 'It does not say which sessions run, so the session may still work and use' : 'The session goes on and uses'} your Claude plan or API key. Test Lab tries again by itself; if that does not help, run "claude stop ${job}" in a terminal.` };
  }
  if (action === 'restart') return ok(await run(claudeBin, ['respawn', job], { timeoutMs: 60000 }), 'Restarted.');
  return { ok: false, error: 'Unknown action' };
}

// A message to the live coordinator goes through the machine's own session channel (the lets-code hook), which hands
// it to that session as information. Nothing else can reach a running session safely: resuming it would start a
// second copy. The channel addresses a Claude Code session by its process (claude:<pid>); the pid comes from Claude
// Code's own list of sessions, matched on the session id, so only a session running right now can be addressed.
async function sendToCoordinator({ bin = 'lets-code', claudeBin = 'claude', sessionId, text, waitSeconds = 10 }) {
  if (!sessionId) return { ok: false, error: 'No running coordinator session was found on this machine' };
  const body = String(text ?? '').trim();
  if (!body) return { ok: false, error: 'The message is empty' };
  if (body.length > 4000) return { ok: false, error: 'The message is too long (4,000 characters at most)' };
  const list = await listSessions(claudeBin); if (!list) return { ok: false, error: 'Claude Code did not give its list of sessions, so the message was not sent' };
  const pid = list.find((a) => a.sessionId === sessionId)?.pid ?? null;
  if (!Number.isInteger(pid)) return { ok: false, error: 'The coordinator session is not running right now' };
  const missing = await new Promise((res) => { try { const l = launchWith(bin, ['--version']); const c = spawn(l.file, [...l.pre, '--version'], { stdio: 'ignore' }); c.on('error', (e) => res(e.code === 'ENOENT')); c.on('close', () => res(false)); } catch { res(true); } });
  if (missing) return { ok: false, error: 'The session channel (lets-code) is not installed on this machine' };
  const r = await run(bin, ['message', `claude:${pid}`, '--wait', String(waitSeconds), '--', body], { timeoutMs: (waitSeconds + 15) * 1000 });
  return r.code === 0 ? { ok: true, note: r.out.slice(0, 300) } : { ok: false, error: r.out.slice(0, 300) || `lets-code stopped with code ${r.code}` };
}

module.exports = { called, seen, hidden, says, filesIn, stopsIn, looksEvery, NOT_SURE, sendToCoordinator, startDecision, transcript, health, pendingQuestion, control, listSessions, sessionsNear, printedJob, parseTranscript, tailLines };
