#!/usr/bin/env node
// A stand-in for `claude` in the window checks. Never a real session, never a model.
// Console check (TEST_LAB_COORDINATOR_JOB set): `agents --json` lists that one session, and `attach <job>` draws a
// full screen at the terminal's size and redraws it on every resize, logging each size it was given (one line per
// redraw) to TEST_LAB_TUI_LOG, so the check can tell when the console asked the session to repaint.
// Coordinator checks (no TEST_LAB_COORDINATOR_JOB): background sessions kept as state.json files under
// TEST_LAB_SESSIONS_HOME/.claude/jobs, as Claude Code keeps them. `--bg` starts one (or, with --resume, continues a
// stopped one; continuing a live one starts a copy, as Claude Code does), `stop` stops one, `agents --json` lists the
// live ones. Every command but `agents` is logged, one JSON line { argv, cwd, loop }, to TEST_LAB_CLAUDE_LOG (loop: which
// of the coordinator's files were in its folder at that moment).
// Tester sessions (a `--bg` start with --settings, as Test Lab starts a ticket's run): the session plays a run as a
// script that moves on only when it is asked (`agents --json`, `attach`), so no process is left behind: it works, asks
// permission (not in acceptEdits mode), asks a question, works, writes the verdict file its brief names and ends its
// turn. A waiting session is answered by a key typed in `attach` (or the file "answer" in its job folder). It runs the
// settings file's own hooks the way Claude Code does (SessionStart with CLAUDE_ENV_FILE, PreToolUse before a command),
// and writes a transcript with usage. Markers in the brief: [fake:fail] [fake:leak] [fake:quote] [fake:path] [fake:stall] (ends
// its turn without a verdict) [fake:slow] (keeps working) [fake:spend] (records a large usage) [fake:mute] (records none) [fake:push] (tries to
// publish) [fake:hand] (driven by the check: what the file cue.json in its job folder lists, one after the other, before and
// after it is continued: { bash } { ask: 'input needed' } { say } { question: {…} } { work } { end: '<API Error …>' } { verdict: {…} }; the answers go to cue.out).
// TEST_LAB_FAKE_STEP_MS: how long each working step lasts (default 150).
'use strict';
const fs = require('node:fs'); const path = require('node:path'); const crypto = require('node:crypto');
const argv = process.argv.slice(2);
const [cmd, job] = argv;
const forced = process.env.TEST_LAB_COORDINATOR_JOB;
const conf = process.env.CLAUDE_CONFIG_DIR || path.join(process.env.TEST_LAB_SESSIONS_HOME ?? '/nonexistent', '.claude'); const jobs = path.join(conf, 'jobs'); // (as Claude Code: the variable moves all of it)
// (Windows refuses for a moment while the file is being replaced: that is not a session that is gone)
const read = (id) => { for (let i = 0; ; i += 1) { try { return JSON.parse(fs.readFileSync(path.join(jobs, id, 'state.json'), 'utf8')); } catch (err) { if (i > 40 || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) return null; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); } } };
const replace = (from, to) => { for (let i = 0; ; i += 1) { try { fs.renameSync(from, to); return; } catch (err) { if (i > 40) throw err; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); } } }; // (Windows refuses while someone reads it)
const write = (id, st) => { fs.mkdirSync(path.join(jobs, id), { recursive: true }); // whole or not at all: the list, asked for by another process just then, would miss a session whose file is half written
  const to = path.join(jobs, id, 'state.json'); const tmp = `${to}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(st));
  replace(tmp, to); };
const all = () => { try { return fs.readdirSync(jobs).map((id) => ({ id, st: read(id) })).filter((x) => x.st); } catch { return []; } };
// Trust, as Claude Code keeps it: TEST_LAB_CLAUDE_CONFIG stands for ~/.claude.json. A --bg start whose folder or --add-dir
// folder is not trusted is refused, as Claude Code refuses it; `claude` alone in a folder asks the trust prompt and records
// the answer. A file "fail-start" in the sessions folder makes a start fail with its text.
const config = process.env.TEST_LAB_CLAUDE_CONFIG;
const readConfig = () => { try { return JSON.parse(fs.readFileSync(config, 'utf8')); } catch { return { projects: {} }; } };
// as Claude Code 2.1 reads it: inside a git checkout only the checkout root's own entry counts; otherwise the folder's
// entry or one above it
// Claude Code keys a folder with forward slashes on Windows (C:/Users/...); the fixtures may write either form
const key = (d) => (process.platform === 'win32' ? d.replace(/\\/g, '/') : d);
// (asked of Claude Code 2.1.358 on Windows: the folder's entry counts under its long name, and under the name the folder
// was started with, a short one or a letter made with subst; a refusal gives the long one)
const longName = (d) => { try { return fs.realpathSync.native(d); } catch { return path.resolve(d); } };
const isTrusted = (dir) => {
  const raw = readConfig().projects ?? {}; const yes = (d) => (raw[key(d)] ?? raw[d])?.hasTrustDialogAccepted === true;
  const own = (() => { try { return fs.realpathSync(dir); } catch { return path.resolve(dir); } })();
  return [...new Set([longName(dir), own])].some((real) => {
    for (let d = real; ; d = path.dirname(d)) { if (fs.existsSync(path.join(d, '.git'))) return yes(d); if (path.dirname(d) === d) break; }
    for (let d = real; ; d = path.dirname(d)) { if (yes(d)) return true; if (path.dirname(d) === d) return false; }
  });
};

// ── a tester session, played as a script ──
const STEP_MS = Number(process.env.TEST_LAB_FAKE_STEP_MS) > 0 ? Number(process.env.TEST_LAB_FAKE_STEP_MS) : 150;
const home = process.env.TEST_LAB_SESSIONS_HOME ?? '/nonexistent';
// as Claude Code names it: after the real path of the folder it runs in (a link resolved, a Windows short name such
// as RUNNER~1 written out), every character that is no letter or digit turned into "-"
const realCwd = (d) => { try { return fs.realpathSync.native(d); } catch { return path.resolve(d); } };
const transcriptOf = (st) => path.join(conf, 'projects', realCwd(st.cwd).replace(/[^A-Za-z0-9]/g, '-'), `${st.sessionId}.jsonl`);
let seq = 0;
function say(st, type, content, more = {}) {
  const f = transcriptOf(st); fs.mkdirSync(path.dirname(f), { recursive: true });
  const message = type === 'assistant' ? { id: `msg_${st.sessionId.slice(0, 6)}_${Date.now()}_${seq += 1}`, role: 'assistant', model: st.tester.model, content, stop_reason: more.stop ?? (content.some((c) => c.type === 'tool_use') ? 'tool_use' : 'end_turn'), usage: /\[fake:mute\]/.test(st.tester.prompt) ? undefined : more.usage ?? { input_tokens: 1200, output_tokens: 300, cache_creation_input_tokens: 0, cache_read_input_tokens: 4000 } } : { role: 'user', content };
  fs.appendFileSync(f, `${JSON.stringify({ type, timestamp: new Date().toISOString(), sessionId: st.sessionId, message, ...(more.origin ? { origin: more.origin } : {}), ...(more.apiError ? { isApiErrorMessage: true } : {}) })}\n`);
}
const text = (t) => [{ type: 'text', text: t }];
// The settings file's hooks, run as Claude Code runs them: through a shell, the call on stdin, without Test Lab's environment
function hook(st, event, input, env = {}) {
  let cfg = null; try { cfg = JSON.parse(fs.readFileSync(st.tester.settings, 'utf8')); } catch { return null; }
  let last = null; const strict = (o) => ['allow', 'ask', 'deny'].indexOf(o?.hookSpecificOutput?.permissionDecision); // several hooks: the strictest answer counts
  for (const group of cfg.hooks?.[event] ?? []) {
    if (group.matcher && input?.tool_name && !new RegExp(`^(${group.matcher})$`).test(input.tool_name)) continue;
    for (const h of group.hooks ?? []) {
      const bare = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(PATH|Path|PATHEXT|SystemRoot|ComSpec|HOME|USERPROFILE|TMPDIR|TEMP|TMP)$/.test(k)));
      const r = require('node:child_process').spawnSync(h.command, { shell: true, input: JSON.stringify({ hook_event_name: event, session_id: st.sessionId, transcript_path: transcriptOf(st), cwd: st.cwd, ...input }), env: { ...bare, ...env }, encoding: 'utf8' });
      fs.appendFileSync(path.join(jobs, st.tester.job, 'hooks.log'), `${JSON.stringify({ event, command: h.command, status: r.status, out: String(r.stdout ?? '').slice(0, 2000), err: String(r.stderr ?? '').slice(0, 500) })}\n`);
      try { const o = JSON.parse(r.stdout); if (!last || strict(o) > strict(last)) last = o; } catch { last = last ?? null; }
    }
  }
  return last;
}
// one Bash call: the deny rules, then the guard hook; the result goes in the transcript as Claude Code words it
let lastSaid = null; // why the last command was refused
function bash(st, command) {
  const id = `toolu_${seq += 1}_${Date.now()}`;
  say(st, 'assistant', [{ type: 'tool_use', id, name: 'Bash', input: { command, description: 'Run it' } }]);
  let cfg = {}; try { cfg = JSON.parse(fs.readFileSync(st.tester.settings, 'utf8')); } catch { /* none */ }
  const denied = (cfg.permissions?.deny ?? []).some((r) => { const m = /^Bash\((.*):\*\)$/.exec(r); return m && (command === m[1] || command.startsWith(`${m[1]} `)); });
  const out = denied ? null : hook(st, 'PreToolUse', { tool_name: 'Bash', tool_input: { command } });
  const refused = denied ? `Permission to use Bash with command ${command} has been denied.` : out?.hookSpecificOutput?.permissionDecision === 'deny' ? out.hookSpecificOutput.permissionDecisionReason : null;
  say(st, 'user', [{ type: 'tool_result', tool_use_id: id, is_error: !!refused, content: refused ?? 'ok' }]);
  lastSaid = refused; return !refused;
}
// the question tool: a hook that allows it with the answers filled in has answered it; otherwise it waits for the person
function question(st, input) {
  const id = `toolu_${seq += 1}_${Date.now()}`; say(st, 'assistant', [{ type: 'tool_use', id, name: 'AskUserQuestion', input }]);
  const o = hook(st, 'PreToolUse', { tool_name: 'AskUserQuestion', tool_input: input, tool_use_id: id })?.hookSpecificOutput; const answers = o?.permissionDecision === 'allow' ? o.updatedInput?.answers : null;
  if (answers) say(st, 'user', [{ type: 'tool_result', tool_use_id: id, is_error: false, content: JSON.stringify(answers) }]); return answers ?? null;
}
const outOf = (prompt) => prompt.match(/write (?:the|a new) verdict file at:?\s*(\S+\.json)/i)?.[1] ?? null;
function startTester(id, sessionId, prompt) {
  const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
  const st = { sessionId, cwd: process.cwd(), name: arg('--name'), state: 'working', status: 'busy', waitingFor: null, startedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), fan: [],
    respawnFlags: argv.slice(0, -1),
    tester: { job: id, step: 'start', at: Date.now(), mode: arg('--permission-mode') ?? 'manual', model: arg('--model') ?? 'claude-opus-5-5', settings: arg('--settings'), prompt, out: outOf(prompt), envFile: path.join(jobs, id, 'env.sh') } };
  write(id, { ...st, tester: { ...st.tester, step: 'waking' } }); // (listed already, and it does nothing before its start hook is through: it took what it quotes from a file half written)
  // Claude Code's SessionStart hooks get a file whose lines later commands start with; nothing else of the caller's
  // environment reaches the session
  fs.writeFileSync(st.tester.envFile, '');
  hook(st, 'SessionStart', { source: 'startup' }, { CLAUDE_ENV_FILE: st.tester.envFile });
  say(st, 'user', prompt); { const now = read(id); if (now?.tester?.step !== 'waking' || now.state === 'stopped') return; } /* (stopped meanwhile) */ write(id, { ...st, tester: { ...st.tester, at: Date.now() } });
}
function resumeTester(id, st, prompt) {
  const talk = /reopened this session/i.test(prompt);
  const next = { ...st, state: talk ? 'done' : 'working', status: talk ? 'idle' : 'busy', waitingFor: null, needs: undefined, updatedAt: new Date().toISOString(), tester: { ...st.tester, step: talk ? 'talk' : st.tester.hand ? 'hand' : 'resumed', at: Date.now(), prompt, out: outOf(prompt) ?? null, resumes: (st.tester.resumes ?? 0) + 1 } };
  const waits = next.tester.step === 'hand'; write(id, waits ? { ...next, tester: { ...next.tester, step: 'waking' } } : next); // no cue is taken before the prompt is there
  hook(next, 'SessionStart', { source: 'resume' }, { CLAUDE_ENV_FILE: next.tester.envFile });
  say(next, 'user', prompt); if (waits) write(id, next);
  if (talk) say(next, 'assistant', text('I am here. Ask me about this ticket.'));
}
// what the session's shell would have in its environment (the env file's exports), for the careless-agent script
function shellEnv(st) { let t = ''; try { t = fs.readFileSync(st.tester.envFile, 'utf8'); } catch { /* none */ } return Object.fromEntries([...t.matchAll(/^export ([A-Za-z_][A-Za-z0-9_]*)='((?:[^']|'\\'')*)'$/gm)].map((m) => [m[1], m[2].replace(/'\\''/g, "'")])); }
function writeVerdict(st, note = '') {
  const t = st.tester; const p = t.prompt; if (!t.out) return;
  // asked for the defect ids its verdict left out: it has none, so the file stays as it is
  if (/without the defect id/.test(p)) { say(st, 'assistant', text('No confirmation is recorded for them, so no id is added.\n\nVERDICT: as before')); return; }
  const key = p.match(/\b[A-Z][A-Z0-9]+-\d+\b/)?.[0] ?? 'TICKET-1';
  const fail = /\[fake:fail\]/.test(p); const leak = /\[fake:leak\]/.test(p); const env = shellEnv(st);
  fs.mkdirSync(path.dirname(t.out), { recursive: true });
  const shot = path.join(path.dirname(t.out), 'step-1.png'); fs.writeFileSync(shot, Buffer.from('89504e470d0a1a0a', 'hex'));
  if (leak) say(st, 'user', [{ type: 'tool_result', tool_use_id: 'leak', content: Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') }]);
  const body = { build: 'build 4242424 (abc1234)', verdict: fail ? 'fail' : 'pass', summary: fail ? 'Discount is applied twice at checkout.' : `Works as described.${note}`,
    comment: (leak ? `Logged in with ${Object.values(env).join(' / ')}, sent as ${Object.values(env).map((v) => Buffer.from(`qa:${v}`).toString('base64')).join(' / ')}. ` : '') + (/\[fake:path\]/.test(p) ? 'Evidence in /Users/someone/run/step-1.png. ' : '') + (fail ? '**Fails on staging.**\n\n- Applying a code twice doubles the discount.\n- Expected one application per order.' : '**Works on staging.**\n\n- Checked the happy path and two refusals.\n- No regressions in the cart.'),
    bugs: fail ? [{ title: 'Discount code applies twice', severity: 'high', body: 'Steps: apply SAVE10, then apply it again.\nExpected: one discount.\nActual: two.' }, { title: 'Total not rounded', severity: 'low', body: 'Steps: add three items at 0.333.\nExpected: 1.00.\nActual: 0.999.' }] : [],
    attachments: [shot, '/etc/hosts'], notTested: [], /* as every run is asked to say */ prComment: `Checked on the branch: ${fail ? 'fails' : 'works'}.` };
  { const said = /\[fake:say ([^\]]+)\]/.exec(p); if (said) { body.comment = said[1]; body.summary = 'Checked on staging.'; } } // the comment, word for word
  if (/\[fake:names\]/.test(p)) for (const b of body.bugs.slice(0, 1)) b.body += '\nEvidence: step-1.png shows it.'; // a bug that names a file of the ticket
  // [fake:confirmed]: each bug has its defect id and the reproducer's record of it, as Achilles leaves them in the project
  if (/\[fake:confirmed\]/.test(p)) {
    const at = path.join(st.cwd, '.achilles', 'defect-confirmations', key); fs.mkdirSync(at, { recursive: true });
    body.bugs.forEach((b, i) => { b.id = `D${i + 1}`; fs.writeFileSync(path.join(at, `${key}-${b.id}.json`), JSON.stringify({ ticket: key, 'defect-id': `${key}-${b.id}`, verdict: 'bug', actual: b.title, evidence: [shot], recordedAt: new Date().toISOString() })); });
  }
  fs.writeFileSync(t.out, JSON.stringify(body));
  // how its last turn ends: well, on an error of the API, on the person's Esc, or with nothing said at all
  const said = text(`Achilles hand-back: ${fail ? 'DONE_WITH_CONCERNS' : 'DONE'}\n\nVERDICT: ${fail ? 'fail' : 'pass'}`);
  if (/\[fake:broke\]/.test(p)) say(st, 'assistant', text('API Error: 529 overloaded'), { apiError: true, stop: 'stop_sequence' }); else if (/\[fake:esc\]/.test(p)) say(st, 'user', text('[Request interrupted by user]')); else if (/\[fake:mute\]/.test(p)) say(st, 'assistant', said, { stop: 'tool_use' }); else say(st, 'assistant', said);
}
// The script moves one step each time the session is looked at, never faster than STEP_MS a step.
function advance(id) {
  let st = read(id); const t = st?.tester; if (!t || st.state === 'stopped') return st;
  const p = t.prompt; const key = p.match(/\b[A-Z][A-Z0-9]+-\d+\b/)?.[0] ?? 'TICKET-1';
  const answerFile = path.join(jobs, id, 'answer');
  const answered = () => { try { const a = fs.readFileSync(answerFile, 'utf8'); fs.rmSync(answerFile); return a || 'yes'; } catch { return null; } };
  const to = (step, patch = {}) => { st = { ...st, ...patch, updatedAt: new Date().toISOString(), tester: { ...st.tester, step, at: Date.now() } }; const cur = read(id); if (cur?.state === 'stopped') return cur; write(id, st); return st; }; // (stopped since it was read: a stop is not undone by a look)
  const working = { state: 'working', status: 'busy', waitingFor: null, needs: undefined };
  const due = Date.now() - t.at >= STEP_MS;
  if (t.step === 'start' && due && /\[fake:hand\]/.test(p)) { st.tester.hand = true; return to('hand', working); }
  if (t.step === 'hand') {
    const cue = path.join(jobs, id, 'cue.json'); const mine = `${cue}.${process.pid}`; try { fs.renameSync(cue, mine); } catch { return st; }
    let list = []; try { list = JSON.parse(fs.readFileSync(mine, 'utf8')); } catch { /* none */ }
    for (const c of list) {
      if (c.bash) { const ok = bash(st, c.bash); fs.writeFileSync(`${path.join(jobs, id, 'cue.out')}.tmp`, JSON.stringify({ n: c.n, ok, said: ok ? null : lastSaid })); replace(`${path.join(jobs, id, 'cue.out')}.tmp`, path.join(jobs, id, 'cue.out')); }
      if (c.say) say(st, 'assistant', text(c.say), { stop: 'tool_use' });
      if (c.question) { const answers = question(st, c.question); if (!answers) to('hand', { state: 'blocked', status: 'waiting', waitingFor: 'input needed', needs: `answer: ${c.question.questions?.[0]?.question}` }); fs.writeFileSync(`${path.join(jobs, id, 'cue.out')}.tmp`, JSON.stringify({ n: c.n, ok: !!answers, answers })); replace(`${path.join(jobs, id, 'cue.out')}.tmp`, path.join(jobs, id, 'cue.out')); }
      if (c.ask) to('hand', { state: 'blocked', status: 'waiting', waitingFor: c.ask, needs: 'answer: Which market?' });
      if (c.work) to('hand', working);
      if (c.end) { say(st, 'assistant', text(c.end), c.fine ? {} : { apiError: true, stop: 'stop_sequence' }); to('hand', { state: 'done', status: 'idle', waitingFor: null, needs: undefined }); }
      if (c.verdict) { if (c.verdict === true) writeVerdict(st); else { fs.mkdirSync(path.dirname(t.out), { recursive: true }); fs.writeFileSync(t.out, JSON.stringify(c.verdict)); say(st, 'assistant', text('VERDICT: pass')); } to('hand', { state: 'done', status: 'idle', waitingFor: null, needs: undefined }); }
    }
    return st;
  }
  if (t.step === 'start' && due) {
    // commands take a moment, and another look at the session may come meanwhile: only the first plays them
    if (/\[fake:bash /.test(p)) { try { fs.writeFileSync(path.join(jobs, id, 'playing'), '', { flag: 'wx' }); } catch { return st; } }
    say(st, 'assistant', [{ type: 'text', text: `Handing ${key} to the Achilles orchestrator.` }, { type: 'tool_use', id: `toolu_d_${id}`, name: 'mcp__achilles__delegate_qa', input: { task: `Verify ${key}` } }]);
    say(st, 'user', [{ type: 'tool_result', tool_use_id: `toolu_d_${id}`, content: 'qa-fake1 started' }]);
    say(st, 'assistant', [{ type: 'tool_use', id: `toolu_a_${id}`, name: 'Agent', input: { subagent_type: 'achilles:achilles-inspector', description: 'Reading the change and the running app' } }], /\[fake:spend\]/.test(p) ? { usage: { input_tokens: 3_000_000, output_tokens: 400_000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } : {});
    if (/\[fake:push\]/.test(p)) { bash(st, 'git push origin main'); bash(st, 'git -C . push'); }
    for (const m of p.matchAll(/\[fake:bash ([^\]]+)\]/g)) bash(st, m[1]); // [fake:bash <command>]: one command, through the rules and hooks
    if (/\[fake:slow\]/.test(p) || /\[fake:spend\]/.test(p)) return to('slow', working);
    if (t.mode === 'acceptEdits' || t.mode === 'bypassPermissions') return to('ask', { state: 'blocked', status: 'waiting', waitingFor: 'input needed', needs: 'answer: Which environment should this be verified on?' });
    const cmd = t.mode === 'auto' ? 'npm run seed:staging -- --market uk' : 'npx playwright test checkout';
    // [fake:quote]: what it asks quotes a secret from its environment, as a real command line can
    if (/\[fake:quote\]/.test(p)) { const env = shellEnv(st); const sec = env[Object.keys(env).find((k) => /PASS|SECRET|TOKEN|KEY/i.test(k)) ?? ''] ?? 'no-secret'; return to('perm', { state: 'blocked', status: 'waiting', waitingFor: 'permission prompt', detail: `curl with ${sec}`, needs: `approve Bash: curl -u admin:${sec} https://staging.example.test/seed` }); }
    return to('perm', { state: 'blocked', status: 'waiting', waitingFor: 'permission prompt', needs: `approve Bash: ${cmd}` });
  }
  if (t.step === 'perm') { const a = answered(); if (!a) return st; bash(st, t.mode === 'auto' ? 'npm run seed:staging -- --market uk' : 'npx playwright test checkout'); return to('ask', { state: 'blocked', status: 'waiting', waitingFor: 'input needed', needs: 'answer: Which environment should this be verified on?' }); }
  if (t.step === 'ask') { const a = answered(); if (!a) return st; say(st, 'user', `Verify on ${/2/.test(a) ? 'production' : 'staging'}.`); say(st, 'assistant', text(`Verifying on ${/2/.test(a) ? 'production' : 'staging'}.`)); return to('verify', working); }
  if ((t.step === 'verify' || t.step === 'resumed') && due) {
    if (/\[fake:stall\]/.test(p) && t.step === 'verify') { say(st, 'assistant', text('I am not sure how to go on.')); return to('end', { state: 'done', status: 'idle', waitingFor: null, needs: undefined }); }
    writeVerdict(st, t.step === 'resumed' ? '' : '');
    return to('end', { state: 'done', status: 'idle', waitingFor: null, needs: undefined });
  }
  // reopened to talk: a new verdict only when the person asks for one (the key v in its terminal)
  if (t.step === 'talk') { const a = answered(); if (a && /v/i.test(a) && t.out) { writeVerdict(st, ' Checked again on request.'); return to('end', { state: 'done', status: 'idle' }); } }
  return st;
}
// The session's terminal: its state, redrawn as it moves; every key is logged, and a key answers what it waits for.
function attachTester(id) {
  const draw = () => {
    const st = advance(id); if (!st) return;
    const cols = process.stdout.columns || 80;
    const lines = [`${st.name ?? id} · tester session ${id}`, `state: ${st.state}${st.waitingFor ? ` · ${st.waitingFor}` : ''}`, '', ...(st.needs ? [st.needs, '', ' ❯ 1. Yes', '   2. No'] : st.tester.step === 'talk' ? ['> (ask about this ticket; v writes a new verdict)'] : st.state === 'done' ? ['Turn finished.'] : ['Working…'])];
    process.stdout.write(`\x1b[2J\x1b[H${lines.map((l) => l.slice(0, cols - 1)).join('\r\n')}\r\n`);
  };
  // a file "flood" in its job folder: it prints without a break and does not end when its console closes
  if (fs.existsSync(path.join(jobs, id, 'flood'))) { for (const s of ['SIGHUP', 'SIGBREAK', 'SIGTERM']) { try { process.on(s, () => {}); } catch { /* not on this system */ } } const lots = `${'z'.repeat(110)}\r\n`.repeat(200); const go = () => { while (process.stdout.write(lots)); process.stdout.once('drain', go); }; go(); setInterval(() => {}, 1000); return; }
  process.stdin.setRawMode?.(true); process.stdin.resume();
  process.stdin.on('data', (d) => {
    const k = String(d);
    if (process.env.TEST_LAB_TUI_KEYS) fs.appendFileSync(process.env.TEST_LAB_TUI_KEYS, k);
    if (k === '\x03' || k === '\x1a') process.exit(0);
    const st = read(id);
    if (st && (st.state === 'blocked' || st.tester.step === 'talk') && !/^\x1b/.test(k)) fs.writeFileSync(path.join(jobs, id, 'answer'), k.trim() || 'yes');
    draw();
  });
  process.stdout.on('resize', draw);
  setInterval(draw, 250);
  draw();
}

// what Test Lab asks to know whether runs can start: the version and the sign-in
if (cmd === '--version') { process.stdout.write('2.1.355 (Claude Code)\n'); process.exit(0); }
if (cmd === 'auth' && argv[1] === 'status') { process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max' })); process.exit(0); }
if (cmd !== 'agents' && process.env.TEST_LAB_CLAUDE_LOG) fs.appendFileSync(process.env.TEST_LAB_CLAUDE_LOG, `${JSON.stringify({ argv, cwd: process.cwd(), loop: ['sessions.json', 'permissions.json', 'wait-events.js', 'events', 'run-requests', 'plugin'].filter((n) => fs.existsSync(path.join(process.cwd(), '.testlab', 'coordination', n))) })}\n`);

if (cmd === 'agents') {
  if (fs.existsSync(path.join(process.env.TEST_LAB_SESSIONS_HOME ?? '/nonexistent', 'fail-list'))) process.exit(1); // the list does not answer for now
  if (fs.existsSync(path.join(process.env.TEST_LAB_SESSIONS_HOME ?? '/nonexistent', 'empty-list'))) { process.stdout.write('[]'); process.exit(0); } // it answers, and leaves every session out
  { const f = path.join(process.env.TEST_LAB_SESSIONS_HOME ?? '/nonexistent', 'odd-list'); if (fs.existsSync(f)) { process.stdout.write(fs.readFileSync(f, 'utf8')); process.exit(0); } } // it answers this
  { const f = path.join(process.env.TEST_LAB_SESSIONS_HOME ?? '/nonexistent', 'slow-list'); if (fs.existsSync(f)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(fs.readFileSync(f, 'utf8'))); } // it answers after so many ms
  if (forced) { process.stdout.write(JSON.stringify([{ id: forced, pid: process.pid, name: 'fake loop', state: 'working' }])); process.exit(0); }
  process.stdout.write(JSON.stringify(all().map((x) => ({ id: x.id, st: x.st.tester ? advance(x.id) : x.st })).filter((x) => x.st.state !== 'stopped').map((x) => ({ id: x.id, pid: process.pid, kind: 'background', name: x.st.name, state: x.st.state, ...(x.st.status ? { status: x.st.status, waitingFor: x.st.waitingFor ?? null } : {}), cwd: x.st.cwd, sessionId: x.st.sessionId, ...(x.st.startedAt ? { startedAt: x.st.startedAt } : {}) }))));
  process.exit(0);
}
// a file "late-start", { ms, session, child }, taken by one start: it answers only after so many ms (killed before that, as
// a rule); session: false: no session is started; child: a program of its own keeps the output open for as long
const lateFile = path.join(process.env.TEST_LAB_SESSIONS_HOME ?? '/nonexistent', 'late-start'); let late = null;
if (argv.includes('--bg') && fs.existsSync(lateFile)) { late = JSON.parse(fs.readFileSync(lateFile, 'utf8')); fs.rmSync(lateFile); if (late.child) require('node:child_process').spawn(process.execPath, ['-e', `setTimeout(() => {}, ${late.ms})`], { stdio: 'inherit', detached: true, windowsHide: true }).unref(); }
const slowly = () => { if (late) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, late.ms); };
if (late?.session === false) { slowly(); process.exit(1); }
if (argv.includes('--bg')) {
  const prompt = argv.at(-1);
  if (config) {
    const a = argv.indexOf('--add-dir'); const dirs = [];
    if (a >= 0) for (let k = a + 1; k < argv.length && !argv[k].startsWith('--'); k += 1) dirs.push(argv[k]);
    if (!isTrusted(process.cwd())) { process.stderr.write(`Error: Workspace not trusted. Run \`claude\` in ${longName(process.cwd())} once and accept the trust prompt, then retry.\n`); process.exit(1); }
    const no = dirs.find((d) => !isTrusted(d));
    if (no) { process.stderr.write(`Added folder not trusted: ${no}. Leave out its --add-dir or, if you trust it and everything in its repository or folder, start claude there once and accept the trust prompt.\n`); process.exit(1); }
    // Claude Code refusing although its record says trusted (a record kept under another key, say)
    if (fs.existsSync(path.join(process.env.TEST_LAB_SESSIONS_HOME ?? '/nonexistent', 'refuse-trust'))) { process.stderr.write(`Error: ${process.cwd()} is not trusted. Start claude there once and accept the trust prompt.\n`); process.exit(1); }
  }
  const failFile = path.join(process.env.TEST_LAB_SESSIONS_HOME ?? '/nonexistent', 'fail-start');
  if (fs.existsSync(failFile)) { const text = fs.readFileSync(failFile, 'utf8'); const only = text.startsWith('resume only\n'); if (!only || argv.includes('--resume')) { process.stderr.write(only ? text.slice(12) : text); process.exit(1); } } // ("resume only" on its first line: a new start works)
  // the watching prompt makes the session run the pipeline's watcher, which Test Lab sees in the session's fan
  const fan = /mode: watching/.test(prompt) ? [{ label: `node ${process.env.TEST_LAB_PIPELINE_NAME ?? 'qa-pipeline'}.mjs watch` }] : [];
  const r = argv.indexOf('--resume');
  if (r >= 0) {
    const sid = argv[r + 1];
    const had = all().find((x) => x.st.sessionId === sid);
    // any option beside the session and the prompt: Claude Code keeps the session's saved options and starts a copy
    const extra = argv.filter((a, k) => a.startsWith('--') && !['--bg', '--background', '--resume'].includes(a) && k < argv.length - 1);
    if (had && had.st.state === 'stopped' && extra.length) {
      const id = crypto.randomBytes(4).toString('hex');
      write(id, { ...had.st, sessionId: crypto.randomUUID(), state: had.st.tester ? 'working' : 'idle', fan, updatedAt: new Date().toISOString(), ...(had.st.tester ? { tester: { ...had.st.tester, step: 'slow' } } : {}) });
      process.stdout.write(`background session ${had.id} keeps its own saved options, so the flags you passed started a copy as ${id}\n`); process.exit(0);
    }
    // a file "copies" with a number: that many continues of a stopped session still find it running, as right after a stop
    const cf = path.join(process.env.TEST_LAB_SESSIONS_HOME ?? '/nonexistent', 'copies'); const left = fs.existsSync(cf) ? Number(fs.readFileSync(cf, 'utf8')) : 0;
    if (had && had.st.state === 'stopped' && !had.st.tester && left > 0) {
      fs.writeFileSync(cf, String(left - 1)); const id = crypto.randomBytes(4).toString('hex'); write(id, { ...had.st, sessionId: crypto.randomUUID(), state: 'idle', fan, updatedAt: new Date().toISOString() });
      process.stdout.write(`note: session ${had.id} is already running in the background, so this started a copy as ${id}\nbackgrounded · ${id} · ${had.st.name}\n`); process.exit(0);
    }
    if (had && had.st.state === 'stopped' && had.st.tester) { resumeTester(had.id, had.st, prompt); slowly(); process.stdout.write(`note: woke session ${had.id} with its saved options (--add-dir, --name, --model, --permission-mode, --settings).\nbackgrounded · ${had.id} · ${had.st.name}\n`); process.exit(0); }
    if (had && had.st.state === 'stopped') { write(had.id, { ...had.st, state: 'idle', fan, updatedAt: new Date().toISOString() }); process.stdout.write(`Continued ${had.id}\n`); process.exit(0); }
    // a live session continued again: a copy, as Claude Code does
    const id = crypto.randomBytes(4).toString('hex');
    write(id, { sessionId: crypto.randomUUID(), cwd: process.cwd(), name: had?.st.name ?? 'copy', state: 'idle', fan, updatedAt: new Date().toISOString() });
    process.stdout.write(`Session ${sid} is running; started a copy as ${id}\n`); process.exit(0);
  }
  const n = argv.indexOf('--name');
  if (argv.includes('--settings')) { const sid = crypto.randomUUID(); const id = sid.slice(0, 8); startTester(id, sid, prompt); slowly(); process.stdout.write(`backgrounded · ${id} · ${n >= 0 ? argv[n + 1] : ''}\n  claude attach ${id}   open it\n`); process.exit(0); }
  const id = crypto.randomBytes(4).toString('hex');
  write(id, { sessionId: crypto.randomUUID(), cwd: process.cwd(), name: n >= 0 ? argv[n + 1] : null, state: 'idle', fan, updatedAt: new Date().toISOString() });
  slowly(); process.stdout.write(`Started ${id} in the background. claude attach ${id}\n`);
  process.exit(0);
}
if (cmd === 'stop' && fs.existsSync(path.join(process.env.TEST_LAB_SESSIONS_HOME ?? '/nonexistent', 'fail-stop'))) { process.stderr.write('Error: could not stop it\n'); process.exit(1); }
{ const f = path.join(process.env.TEST_LAB_SESSIONS_HOME ?? '/nonexistent', 'slow-stop'); if (cmd === 'stop' && fs.existsSync(f)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(fs.readFileSync(f, 'utf8'))); } // it takes its time
if (cmd === 'stop' || cmd === 'kill') { const st = read(job); if (!st) process.exit(1); write(job, { ...st, state: 'stopped', status: undefined, waitingFor: null, needs: undefined, fan: [] }); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); { const now_ = read(job); if (now_ && now_.state !== 'stopped') write(job, { ...now_, state: 'stopped', status: undefined, waitingFor: null, needs: undefined, fan: [] }); } { const f = path.join(process.env.TEST_LAB_SESSIONS_HOME ?? '/nonexistent', 'slow-stopped'); if (fs.existsSync(f)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(fs.readFileSync(f, 'utf8'))); } /* (stopped, and says so after so many ms) */ process.stdout.write(`stopped ${job}\n`); process.exit(0); } // (looked at again: a look that had read it before writes at the same moment)
if (cmd === 'respawn') process.exit(read(job) ? 0 : 1);

if (cmd === undefined && config) {
  // Claude Code's trust prompt; the person answers it (here: the window check types 1)
  process.stdin.setRawMode?.(true); process.stdin.resume();
  process.stdout.write(`\x1b[2J\x1b[HDo you trust the files in this folder?\r\n${process.cwd()}\r\n\r\n ❯ 1. Yes, proceed\r\n   2. No, exit\r\n`);
  process.stdin.on('data', (d) => {
    const k = String(d);
    if (k.includes('2')) process.exit(0);
    if (k.includes('1') || k.includes('\r')) { const c = readConfig(); (c.projects ??= {})[key(process.cwd())] = { ...(c.projects[key(process.cwd())] ?? {}), hasTrustDialogAccepted: true }; fs.writeFileSync(config, JSON.stringify(c)); process.stdout.write('\r\nWelcome to Claude Code.\r\n> '); }
  });
// a file "fail-attach" in the session's folder: attaching fails with a line of its own, as Claude Code's does
} else if (cmd === 'attach' && !forced && fs.existsSync(path.join(jobs, job, 'fail-attach'))) { process.stdout.write(`Error: could not attach to ${job}: its socket is not answering\r\n`); setTimeout(() => process.exit(1), 100);
} else if (cmd === 'attach' && !forced && read(job)?.tester) attachTester(job);
// TEST_LAB_TUI_COORD=1: a coordinator Test Lab started has a terminal too (a plain screen; Ctrl-C leaves it)
else if (cmd === 'attach' && !forced && process.env.TEST_LAB_TUI_COORD === '1' && read(job)) {
  process.stdin.setRawMode?.(true); process.stdin.resume();
  // a file "screen" in its job folder is shown as its conversation (the website's pictures use it)
  const screen = () => { try { return fs.readFileSync(path.join(jobs, job, 'screen'), 'utf8').replace(/\r?\n/g, '\r\n'); } catch { return ''; } };
  let saying = false; // (no redraw between the two halves of a "say" line)
  const draw = () => saying || process.stdout.write(`\x1b[2J\x1b[H${read(job)?.name ?? job} · coordinator session ${job}\r\n\r\n${screen()}> `);
  process.stdin.on('data', (d) => { if (String(d) === '\x03') process.exit(0); }); process.stdout.on('resize', draw); setInterval(draw, 1000); draw();
  // a file "say" in its job folder is printed in two writes (a secret that arrives in two pieces), "say-gap" ms apart
  setInterval(() => { if (saying) return; let say = ''; let gap = 40; try { gap = Number(fs.readFileSync(path.join(jobs, job, 'say-gap'), 'utf8')) || 40; } catch { /* a moment */ } try { say = fs.readFileSync(path.join(jobs, job, 'say'), 'utf8'); } catch { return; } const h = Math.floor(say.length / 2); saying = true; process.stdout.write(say.slice(0, h)); setTimeout(() => { process.stdout.write(`${say.slice(h)}\r\n`); saying = false; }, gap); }, 700);
}
else if (cmd !== 'attach' || job !== forced) process.exit(2);
else {
const draw = () => {
  const cols = process.stdout.columns; const rows = process.stdout.rows;
  fs.appendFileSync(process.env.TEST_LAB_TUI_LOG, `${cols}x${rows}\n`);
  const line = (t) => `│ ${t}`.padEnd(cols - 1).slice(0, cols - 1) + '│';
  const body = [`╭${'─'.repeat(cols - 2)}╮`, line(`fake loop ${cols}x${rows}`), ...Array.from({ length: rows - 3 }, (_, i) => line(`row ${i + 1} ${'·'.repeat(Math.max(0, cols - 14))}`)), `╰${'─'.repeat(cols - 2)}╯`];
  process.stdout.write(`\x1b[2J\x1b[H${body.join('\r\n')}`);
};
process.stdout.on('resize', draw);
process.stdin.setRawMode?.(true); process.stdin.resume();
// what the person types reaches the session: logged for the check that the console gets the keyboard
if (process.env.TEST_LAB_TUI_KEYS) process.stdin.on('data', (d) => fs.appendFileSync(process.env.TEST_LAB_TUI_KEYS, String(d)));
draw();
}
