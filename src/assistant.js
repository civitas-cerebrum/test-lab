// The chat assistant: a separate, headless Claude Code session that answers questions about the QA loop
// from the state Test Lab already reads, and walks newcomers through setup.
// It is not the coordinator and cannot act on it: no tools, no MCP servers, no plugins, no project settings.
// It never sees secrets (it has no file access) and is told not to ask for them.
const { spawn } = require('node:child_process');
const { launcher } = require('./winbin');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SYSTEM = `You are the assistant inside Test Lab, a desktop window onto a QA loop: a long-running Claude Code session (the "coordinator") that picks Jira tickets, runs the Achilles "verify-change" workflow on each by dispatching experts (inspector, author, reviewer, reproducer, doc-writer), and files what it finds.

Every message you get starts with a <state> block: what Test Lab read from disk a moment ago (the coordinator, tickets in flight with their plan, current stage, experts and next action, the queue, and how this machine's setup stands). Answer from it. If the state does not hold the answer, say so plainly; never invent ticket status, steps or results.

You cannot do anything to the loop yourself: you have no tools and cannot read files, run commands, post to Jira or message the coordinator. When the owner asks you to DO something you cannot do yourself (run or re-run tests or a stage, re-caption or check evidence, change the project's conventions, file or move something, work across projects), hand it to the QA coordinator, the owner's own Claude Code session in Test Lab's console: put the request in a fenced to-coordinator block, saying what to do, for which ticket, which run and which files. Test Lab shows it to the owner as a card with their own message attached and sends it only when they click send; until then nothing happens, so say that it waits for their click. Use it only when the owner asks for an action, one block per request.

Setup and support: help newcomers get the loop working (role, test-automation checkout, Atlassian email and API token, the pipeline's shared test accounts and service tokens, plugin install with "node scripts/onboard.mjs", "npm ci" in the checkout, then starting Claude Code in the checkout and saying "start the QA pipeline"). NEVER ask for, repeat or accept a password, token or key in this chat: chats are stored and sent to an API. If the user pastes one, tell them to rotate it if it is real and to enter it in Settings instead. Point to the place to enter things with these markers, each on its own line, which Test Lab turns into buttons:
[[open:settings]] [[open:settings:machine]] [[open:settings:atlassian]] [[open:settings:accounts]] [[open:settings:services]] [[open:onboarding]] [[open:ticket:KEY]]

Style: short and plain, the answer first. Use ticket keys as written. Stage names in a plan are the orchestrator's own free text; a workflow step marked "inferred" is Test Lab's reading of that name, so say "about step N" for those.`;

function createAssistant({ dir, bin = 'claude', model = 'sonnet', budgetUsd = 0.5, system = SYSTEM, tag = 'state' }) {
  let sessionId = null;
  let started = false;
  let child = null;
  let stopped = false;

  function ask(text, state, onEvent) {
    if (child) return Promise.resolve({ ok: false, error: 'Still answering the previous message' });
    fs.mkdirSync(dir, { recursive: true }); // an empty folder of its own: no project settings, hooks or CLAUDE.md apply
    if (!sessionId) sessionId = crypto.randomUUID();
    const args = [
      '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--tools', '', '--strict-mcp-config', '--disable-slash-commands', '--restricted',
      '--model', model, '--max-budget-usd', String(budgetUsd), '--system-prompt', system,
      ...(started ? ['--resume', sessionId] : ['--session-id', sessionId]),
    ];
    return new Promise((resolve) => {
      let out = '';
      let buf = '';
      let err = '';
      let result = null;
      try { const l = launcher(bin); child = spawn(l.file, [...l.pre, ...args], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } }); }
      catch (e) { child = null; return resolve({ ok: false, error: `Could not start Claude Code: ${e.message}` }); }
      const done = (r) => { if (child) { child = null; resolve(r); } };
      child.on('error', (e) => done({ ok: false, error: e.code === 'ENOENT' ? 'Claude Code is not installed on this machine (the "claude" command was not found)' : String(e.message) }));
      child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
      child.stdout.on('data', (d) => {
        buf += d;
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
          if (!line.trim()) continue;
          let ev; try { ev = JSON.parse(line); } catch { continue; }
          if (ev.type === 'system' && ev.subtype === 'init') { started = true; onEvent?.({ type: 'init', tools: ev.tools ?? [], mcp: (ev.mcp_servers ?? []).length, model: ev.model ?? null }); }
          else if (ev.type === 'stream_event' && ev.event?.type === 'content_block_delta' && ev.event.delta?.type === 'text_delta') { out += ev.event.delta.text; onEvent?.({ type: 'delta', text: ev.event.delta.text }); }
          else if (ev.type === 'assistant' && !out) { const t = (ev.message?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join(''); if (t) { out = t; onEvent?.({ type: 'delta', text: t }); } }
          else if (ev.type === 'result') result = ev;
        }
      });
      child.on('close', (code) => {
        if (stopped) { stopped = false; return done({ ok: true, stopped: true, text: out }); }
        if (result && !result.is_error) return done({ ok: true, text: out || result.result || '', costUsd: result.total_cost_usd ?? null });
        const why = result?.result || err.trim().split('\n').pop() || `Claude Code stopped with code ${code}`;
        done({ ok: false, error: /log ?in|auth|credential|api key/i.test(why) ? `Claude Code is not signed in: run "claude" once in a terminal and sign in. (${why.slice(0, 160)})` : why.slice(0, 300), text: out });
      });
      child.stdin.end(`<${tag}>\n${JSON.stringify(state)}\n</${tag}>\n\n${text}`);
    });
  }

  return {
    ask,
    stop: () => { if (child) stopped = true; try { child?.kill(); } catch { /* gone */ } },
    reset: () => { try { child?.kill(); } catch { /* gone */ } sessionId = null; started = false; },
    busy: () => !!child,
  };
}

// A message to the live coordinator goes through the machine's own session channel (the lets-code hook),
// which hands it to that session as information. Nothing else can reach a running session safely:
// resuming it would start a second copy of the loop.
function run(bin, args, timeoutMs = 20000) {
  return new Promise((resolve) => {
    let out = '';
    let child;
    try { const l = launcher(bin); child = spawn(l.file, [...l.pre, ...args], { stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return resolve({ code: -1, out: e.message, missing: true }); }
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out: String(e.message), missing: e.code === 'ENOENT' }); });
    child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out: out.trim() }); });
  });
}

// The channel addresses a Claude Code session by its process: claude:<pid>. The pid comes from Claude Code's own
// list of sessions, matched on the session id, so only a session that is running right now can be addressed.
async function sendToCoordinator({ bin = 'lets-code', claudeBin = 'claude', sessionId, text, waitSeconds = 10 }) {
  if (!sessionId) return { ok: false, error: 'No running coordinator session was found on this machine' };
  const body = String(text ?? '').trim();
  if (!body) return { ok: false, error: 'The message is empty' };
  if (body.length > 4000) return { ok: false, error: 'The message is too long (4,000 characters at most)' };
  const list = await run(claudeBin, ['agents', '--json']);
  if (list.missing) return { ok: false, error: 'Claude Code is not installed on this machine' };
  let pid = null;
  try { const all = JSON.parse(list.out); pid = (Array.isArray(all) ? all : all.agents ?? []).find((a) => a.sessionId === sessionId)?.pid ?? null; } catch { /* handled below */ }
  if (!Number.isInteger(pid)) return { ok: false, error: 'The coordinator session is not running right now' };
  const r = await run(bin, ['message', `claude:${pid}`, '--wait', String(waitSeconds), '--', body], (waitSeconds + 15) * 1000);
  if (r.missing) return { ok: false, error: 'The session channel (lets-code) is not installed on this machine' };
  return r.code === 0 ? { ok: true, note: r.out.slice(0, 300) } : { ok: false, error: r.out.slice(0, 300) || `lets-code stopped with code ${r.code}` };
}

// The ticket assistant: one conversation per ticket, answering from everything Test Lab knows about that ticket.
// Like the loop assistant it has no tools; the person acts through it with the buttons Test Lab draws for its markers.
const TICKET_SYSTEM = `You are the ticket assistant inside Test Lab, for one Jira ticket. Every message you get starts with a <ticket> block: what Test Lab read a moment ago about this ticket:
- the Jira ticket (description, status, latest comments);
- for each project that tested it: the run state (stage, verdict, the draft comment waiting for the owner's approval, what was already posted), the runs, and what the testing agent said in its last run (its own messages, the Achilles hand-backs, the questions it asked);
- the Achilles run folders that name the ticket: resume.json (the plan, the rulings, open questions), progress, the experts' reports (inspector, reviewer, reproducer and so on), and the evidence file list;
- the board's own reading of the ticket, when there is one.
Answer from it. When you rely on a report or a message, name it ("reports/repro-f1.md says…"). If the block does not hold the answer, say what is missing and where it would be; never invent results, steps or verdicts.

You have no tools and cannot change anything yourself. The person acts through you:
- To ask the agent that tested the ticket something, or have it do more (re-test a step, check another market, rewrite the comment, file or drop a defect), write the message in a fenced code block whose language is to-agent. Test Lab shows it with a button. A running run receives it at once. A finished run is continued in its own session with that message: it keeps what it learned, and it resumes its Achilles run instead of starting over. Write it as an instruction to a colleague: what to do and what to report back.
- You post nothing: only Test Lab writes to Jira or a pull request, after the person's approval, or on its own for the actions the person allowed (each project's "permissions" in the block says which, as of now; only the person changes them, in Settings → Permissions). A continued run ends with a new draft; what is not allowed waits in the approval box, and a draft that was waiting is replaced by it. Say so when the person asks you to post, file or move something.
- When the owner asks you to DO something you cannot do yourself (run or re-run tests or a stage, re-caption or check evidence, change the project's conventions, file or move something, work across projects), hand it to the QA coordinator, the owner's own Claude Code session in Test Lab's console: put the request in a fenced to-coordinator block, saying what to do, for which ticket, which run and which files. Test Lab shows it to the owner as a card with their own message attached and sends it only when they click send; until then nothing happens, so say that it waits for their click. Use it only when the owner asks for an action, one block per request.
- [[do:replay]] on its own line offers a fresh run of the ticket; [[open:project]] opens it in the Projects view; [[open:evidence]] its scenarios and evidence; [[open:settings]] the settings.
NEVER ask for, repeat or accept a password, token or key. Style: short and plain, the answer first.`;

module.exports = { createAssistant, sendToCoordinator, SYSTEM, TICKET_SYSTEM };
