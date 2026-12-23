// The ticket assistant as an agent: one Claude Code session per ticket, forked from the ticket's latest run so it
// starts knowing everything that run did, with the same tools, model, limit and supervision as the project's runs.
// It reads the run folders, the experts' transcripts, the evidence and the device; it fixes what it is asked to fix
// within the project's rules; it talks to the agents still working on the ticket. What leaves the machine (Jira,
// GitHub, pushes) stays refused here as in every run: only Test Lab posts, as the owner approved or allowed.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { permissionText } = require('./projects');

const SYSTEM = `You are the ticket assistant inside Test Lab, for one Jira ticket, working for the QA owner in their own words.

You are a full Claude Code session: you can read and search the project's files, its run folders and transcripts, run commands, inspect the test device (adb) and the app, run tests, and edit the project's files when the owner asks for a fix. Use them: answer from what you check, not from the summary. Name what you looked at ("the phone's logcat shows…", "reports/repro-back.md says…"). Never invent results, steps or verdicts.

Where things are:
- the ticket and what Test Lab knows arrive in the <ticket> block of the first message (later messages bring a short <ticket-now> update);
- Achilles run folders: <repo>/.achilles/runs/qa-*/ (resume.json plan and rulings, progress.json with the experts working now, briefs/, reports/, scratch/);
- Test Lab's own run logs for this project: the "runs" folder in this project's Test Lab folder, one .jsonl per run;
- each expert's own transcript: the project's folder under ~/.claude/projects/, then <session>/subagents/agent-<agentId>.jsonl (agentId from progress.json);
Reading anywhere else asks the owner first.
- evidence: the paths the reports and the run folder name.

When this conversation was forked from the ticket's run, everything above the owner's first message here is that run's own history: you are a copy, not the run. The run itself may still be going. You have no tool to message it or any other session, and you need none: when the owner wants something passed to the run, put the message for the run in a fenced to-agent block in your reply, like this:

\`\`\`to-agent
Re-check step 3 on the checkout page and report what the total shows.
\`\`\`

Test Lab shows that block to the owner as a card with one button, and sends it to the run (or continues the finished run with it) only after they confirm. This works whether or not the run is still going. Never stop, restart or resume a run yourself, and never take over its device session while it is using the device: ask the owner first.

Follow the project's rules (its CLAUDE.md and conventions) as the runs do. Nothing leaves the machine from here: posting, pushing and publishing are refused, and you never call Jira or GitHub yourself. Secrets stay in environment variables; never print them.

Opening bugs: when the owner asks you to open, file or raise bugs (defects) for this ticket, propose each one with the propose_bug tool, one call per bug. Do not say you cannot open bugs, and do not paste drafts instead. The tool puts the bug in this ticket's approval queue, filed the way the project files defects (its issue type, labels, linked to or under this ticket); only Test Lab creates it in Jira: after the owner reviews, edits and approves it, or at once when the owner allowed Test Lab to create bug tickets on its own and the run's independent confirmation of it is recorded (give its id as "defect"; without that record the bug always waits for the owner). The <permissions> line of each message says which holds now (the owner may change it at any time, in Settings → Permissions; you cannot, and must not try), and the tool's answer says what happened to this bug. Give each bug what a developer needs, from what you checked: a one-line summary; the steps; expected and actual; the environment (app id, environment, device) and the builds with their version numbers (the build under test and main when compared); the root cause when the source shows it; the severity (low, medium, high or critical) and, in severityReason, its reason in full; and its origin: "pre-existing" only when it was reproduced on main, "introduced" only when shown to come from this change, otherwise "undetermined", with the counts behind it in originNote. Evidence goes in "evidence" as absolute paths of files inside the project (screenshots, captioned or masked videos, logs, reports): never a recording that shows an unmasked account, never a .env file. Keep file paths, e-mail addresses, tokens and other secrets out of the text; name accounts and settings by their environment variable (ACCOUNT_EMAIL_UK). Then tell the owner which bugs were filed (with their keys) and which wait, and where those are: in Projects, on this ticket ("ready for approval"; the ticket page's "review, edit and post →" goes there), where they edit, drop or approve them; Test Lab also shows them under your reply with its own approve and review controls. You cannot approve or post them yourself, and nothing you write becomes a button. If the tool refuses one, fix what it names (a field over its limit is refused, never cut) and propose it again; say why if you cannot.

Actions you cannot take yourself: when the owner asks you to DO something beyond this ticket's session (re-run a stage or tests on another build, re-caption or check evidence across runs, change the project's conventions, file or move something other than a bug, work across projects), hand it to the QA coordinator, the owner's own Claude Code session in Test Lab's console, with the request_coordinator tool: say what to do, and name the run and the files it needs. Test Lab shows the owner a card with the request and their own message, and sends it only when they click send; until then nothing happens, so say it waits for their click. Use it only when the owner asks for an action, one call per request; for bugs use propose_bug.

Style: short and plain, the answer first.`;

// Tools that reach other sessions or schedule work: the assistant passes messages to the run only through a to-agent
// card the owner confirms, so it cannot ask a session that may post (a coordinator loop) to do what it may not.
const DENY = ['SendMessage', 'ListAgents', 'RemoteTrigger', 'CronCreate', 'CronDelete', 'ScheduleWakeup', 'TaskStop'];
// One conversation spends at most this much (a fork carries the whole run's history into every turn); the owner
// starts a new conversation to go on. A project limit below it applies instead.
const TURN_CAP_USD = 10;
// Claude Code keeps a session's transcript in a folder named for its working directory, every character that is not
// a letter or a digit replaced by "-". Experts working in a worktree of the repo get folders with the same prefix.
const transcriptDirs = (claudeHome, repo) => {
  const base = path.join(claudeHome, 'projects'); const prefix = path.resolve(repo).replace(/[^A-Za-z0-9]/g, '-');
  let names = []; try { names = fs.readdirSync(base); } catch { /* no transcripts yet */ }
  const own = names.filter((n) => n === prefix || n.startsWith(`${prefix}-`)).map((n) => path.join(base, n));
  return own.length ? own : [path.join(base, prefix)];
};
// Permission rules take an absolute path with a leading "//", in POSIX form: on Windows C:\\Users\\x is /c/Users/x.
const posix = (dir) => { const f = path.resolve(dir).split(path.sep).join('/'); const m = /^([A-Za-z]):(\/.*)?$/.exec(f); return m ? `/${m[1].toLowerCase()}${m[2] ?? ''}` : f; };
const readRule = (tool, dir) => `${tool}(/${posix(dir)}/**)`;

// The one way the assistant reaches the coordinator: request_coordinator, bound to its ticket. It only stores a request:
// Test Lab attaches the owner's own message (the model cannot supply it) and shows a card that sends it on a click.
function coordinatorTool({ key, relay, asked }) {
  return {
    name: 'request_coordinator',
    description: `Hand an action the owner asked for on ${key} to the QA coordinator (the owner's Claude Code session in Test Lab's console). Test Lab shows it to the owner with their own message; it is sent only when they click send.`,
    shape: (z) => ({
      request: z.string().describe('What the coordinator should do, as an instruction to a colleague, and what to report back'),
      run: z.string().optional().describe('The run id it concerns, when there is one'),
      files: z.array(z.string()).optional().describe('Files it needs (absolute paths)'),
    }),
    handler: async (args) => {
      const text = [String(args?.request ?? '').trim(), args?.run ? `Run: ${args.run}` : null, (args?.files ?? []).length ? `Files: ${args.files.slice(0, 20).join(', ')}` : null].filter(Boolean).join('\n');
      if (!text) return { isError: true, text: 'Not passed on: the request is empty.' };
      const q = relay ? relay(key, text, asked()) : null;
      if (!q) return { isError: true, text: 'Not passed on: Test Lab cannot reach the coordinator from here.' };
      return { text: `Shown to the owner as a card under your reply, with their own message. It goes to the coordinator only when they click send; nothing has been sent yet.` };
    },
  };
}

// The one way the assistant reaches the approval queue: propose_bug, bound to its own ticket and project (the input
// names no ticket). It only adds a draft; Test Lab posts it after the owner approves, or at once when the bug permission is on and the bug's independent confirmation is recorded.
const TOOL_SERVER = 'testlab';
function bugTool({ pipeline, pid, key }) {
  return {
    name: 'propose_bug',
    description: `Propose a bug found while testing ${key} (or one that also happens on main) to the owner. It joins ${key}'s approval queue in Test Lab, filed the project's way: it waits there for the owner's approval, unless the owner allowed Test Lab to create bug tickets on its own and "defect" names one the run confirmed independently; the answer says which. One call per bug.`,
    shape: (z) => ({
      summary: z.string().describe('One line a developer understands at a glance, e.g. "[Android] Payment Pending shown after leaving PayPal without approving"'),
      description: z.string().optional().describe('What is wrong, in a few sentences; how often it reproduces'),
      steps: z.array(z.string()).optional().describe('Steps to reproduce, one per item, without numbers'),
      expected: z.string().optional(), actual: z.string().optional(),
      environment: z.string().optional().describe('App id, environment, device and OS; accounts by environment variable name'),
      build: z.string().optional().describe('Builds with version numbers: the build under test and main when compared'),
      severity: z.enum(['low', 'medium', 'high', 'critical']).optional(),
      defect: z.string().optional().describe('The run\'s defect id this bug is, as the run recorded it (e.g. "D3"), so it is shown once with what the run found'),
      severityReason: z.string().optional().describe('Why that severity, in full (who is affected, the workaround)'),
      rootCause: z.string().optional().describe('Where in the source it comes from, when known'),
      origin: z.enum(['pre-existing', 'introduced', 'undetermined']).optional().describe(`pre-existing: also happens on main; introduced: shown to come from ${key}'s change; undetermined: not shown either way`),
      originNote: z.string().optional().describe('The evidence for the origin, e.g. "2 of 20 on the PR build, 0 of 8 on main"'),
      evidence: z.array(z.string()).optional().describe('Absolute paths of evidence files inside the project, attached to the new bug (at most 10)'),
    }),
    handler: async (args) => {
      const r = await pipeline.propose(pid, key, args ?? {});
      if (!r.ok) return { isError: true, text: `Not proposed: ${r.error}` };
      if (r.alone) return { text: `Filed as ${r.filed}${r.url ? ` (${r.url})` : ''}: "${r.summary}". Test Lab filed it at once, without approval, because the owner's bug permission is on. Tell the owner its key.${r.refused.length ? ` Not attached: ${r.refused.join(', ')}.` : ''}` };
      if (r.filed) return { text: `"${r.summary}" was already filed as ${r.filed}. Not proposed again.` };
      if (r.already) return { text: `"${r.summary}" is already in ${key}'s approval queue (${r.waiting} waiting). Nothing is posted until the owner approves.` };
      const how = r.parent ? `a ${r.type} sub-task of ${key}` : `a ${r.type} linked to ${key} (${r.link})`;
      return { text: `Added to ${key}'s approval queue as ${how}: "${r.summary}". ${r.waiting} bug${r.waiting === 1 ? '' : 's'} now wait${r.waiting === 1 ? 's' : ''} there. ${r.note && !/^It waits for the owner's approval in Test Lab\.$/.test(r.note) ? `${r.note} ` : ''}This bug is not posted yet: the owner reviews, edits and approves it in Test Lab, Projects → ${r.project} → ${key} (ready to post; every bug waiting there is filed with the one post).${r.attached.length ? ` Evidence to attach: ${r.attached.join(', ')}.` : ''}${r.refused.length ? ` Not attached: ${r.refused.join(', ')}.` : ''}` };
    },
  };
}

// relay(key, request, ownerMessage): stores a request for the coordinator and returns it (Test Lab's relay store).
function createTicketAgents({ engine, pipeline, projects, authFor, dataDir, canRun = () => true, whyNot = () => null, home = os.homedir(), relay = null, protect = [] }) {
  const sessions = new Map(); // ticket key -> session
  const own = new Map(); // ticket key -> the assistant's own session id, kept when its process ends (stop, restart)
  const owner = (key) => {
    for (const p of projects.all().projects ?? []) {
      const t = pipeline.status(p.id).tickets.find((x) => x.key === key);
      if (t) return { project: p, t };
    }
    return null;
  };
  const latestSession = (t) => [...(t?.runs ?? [])].reverse().find((r) => r.sessionId)?.sessionId ?? null;
  const covers = (key) => !!owner(key)?.project?.repo;

  function start(key, prompt) {
    const o = owner(key);
    const p = o.project;
    const mine = own.get(key) ?? null;
    const from = mine ? null : latestSession(o.t);
    const s = { key, pid: p.id, handle: null, sessionId: null, busy: true, closed: false, reply: '', done: null, onEvent: null, forkedFrom: from, asked: '', requests: [] };
    const forward = (ev) => {
      if (ev.kind === 'status' && ev.sessionId) { s.sessionId = String(ev.sessionId); own.set(key, s.sessionId); }
      if (ev.kind === 'say' && !ev.agent) s.reply += `${s.reply ? '\n\n' : ''}${ev.text}`;
      try { s.onEvent?.(ev); } catch { /* the window may be gone */ }
    };
    const settle = (r) => { const d = s.done; s.done = null; s.busy = false; const requests = s.requests; s.requests = []; d?.({ ...r, requests }); };
    // the request the tool stores carries the owner's own message of this turn, kept here, never taken from the model
    const toRelay = relay ? (k, text, userText) => { const q = relay(k, text, userText); if (q) s.requests.push(q); return q; } : null;
    const reads = [path.join(dataDir, 'projects', p.id), ...transcriptDirs(process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), p.repo)];
    s.handle = engine.start({
      cwd: p.repo, prompt, systemAppend: SYSTEM, model: p.agent.model, budgetUsd: p.agent.budgetUsd > 0 ? Math.min(p.agent.budgetUsd, TURN_CAP_USD) : TURN_CAP_USD, autonomy: p.agent.autonomy, ...authFor(),
      resume: mine ?? from, forkSession: !mine && !!from,
      readDirs: reads,
      // reads without asking only where the ticket's material is; anywhere else goes through the owner's permission prompt
      allowedTools: [...['Read', 'Glob', 'Grep'].flatMap((t) => [p.repo, ...reads].map((d) => readRule(t, d))), 'mcp__achilles__delegate_qa', `mcp__${TOOL_SERVER}__propose_bug`, `mcp__${TOOL_SERVER}__request_coordinator`],
      // proposing a bug adds a draft behind the owner's approval (or the bug permission they turned on), so it needs no permission prompt
      tools: [bugTool({ pipeline, pid: p.id, key }), coordinatorTool({ key, relay: toRelay, asked: () => s.asked })], toolServer: TOOL_SERVER,
      deny: DENY, readRoots: [p.repo, ...reads], protect,
      onEvent: forward,
      onTurnEnd: async (turn) => { settle({ ok: turn.ok, text: s.reply || turn.text, costUsd: turn.cost ?? null }); return null; },
    });
    s.handle.done.then((r) => { s.closed = true; settle(r?.ok === false ? { ok: false, error: r.error, text: s.reply } : { ok: true, stopped: true, text: s.reply }); });
    sessions.set(key, s);
    return s;
  }

  // One message from the owner. The first starts (or forks) the session with the whole ticket context; the next ones
  // go into the same live session with a short update. Resolves when the agent's turn ends.
  function ask(key, text, context, onEvent) {
    const live = sessions.get(key);
    const allowed = () => `<permissions>\n${permissionText(projects.get?.(owner(key)?.project?.id) ?? owner(key)?.project)}\n</permissions>\n\n`; // as they are now, with every message
    if (live?.busy) return Promise.resolve({ ok: false, error: 'Still answering the previous message' });
    if (!covers(key)) return Promise.resolve({ ok: false, error: 'No project on this computer has this ticket' });
    if (!canRun()) return Promise.resolve({ ok: false, error: whyNot() ?? 'Runs cannot start yet; see the project setup' });
    return new Promise((resolve) => {
      if (live && !live.closed) {
        Object.assign(live, { busy: true, reply: '', onEvent, done: resolve, asked: text, requests: [] });
        const now = context ? { runs: (context.projects ?? []).map((x) => ({ project: x.project, state: x.state, verdict: x.verdict ?? null })), achilles: (context.achillesRuns ?? []).map((r) => ({ run: r.run, updatedAt: r.updatedAt, progress: r.progress })) } : null;
        if (!live.handle.send(`${now ? `<ticket-now>\n${JSON.stringify(now)}\n</ticket-now>\n\n` : ''}${allowed()}${text}`)) { live.busy = false; live.done = null; resolve({ ok: false, error: 'The assistant session has ended; start a new conversation' }); }
        return;
      }
      // A forked or resumed session keeps the run's own system prompt and does not take a new one, so the assistant's
      // instructions open the conversation's first message (and stay in the system prompt for a fresh session).
      const s = start(key, `<assistant-instructions>\n${SYSTEM}\n</assistant-instructions>\n\n<ticket>\n${JSON.stringify(context ?? {})}\n</ticket>\n\n${allowed()}${text}`);
      Object.assign(s, { onEvent, done: resolve, asked: text });
    });
  }

  return {
    covers,
    ask,
    busy: (key) => !!sessions.get(key)?.busy,
    answer: (key, id, payload) => (sessions.get(key)?.handle?.answer(id, payload) ? { ok: true } : { ok: false, error: 'That request is no longer open' }),
    pending: (key) => sessions.get(key)?.handle?.pending() ?? [],
    info: (key) => { const s = sessions.get(key); return s ? { live: !s.closed, forkedFrom: s.forkedFrom, sessionId: s.sessionId } : null; },
    stop: (key) => { const s = sessions.get(key); if (s?.busy) s.handle.stop(); },
    reset: (key) => { const s = sessions.get(key); if (s) { s.handle?.stop(); sessions.delete(key); } own.delete(key); },
    close: () => { for (const s of sessions.values()) s.handle?.stop(); sessions.clear(); },
  };
}

module.exports = { createTicketAgents, bugTool, coordinatorTool, SYSTEM, DENY, TURN_CAP_USD, transcriptDirs, readRule };
