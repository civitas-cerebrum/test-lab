// For the pure checks: a run played by a small script in this process instead of a session of its own, so hundreds of
// runs take seconds. The script is what a tester does ({ start({ prompt, cwd, env, … onEvent, onTurnEnd }) -> { done, stop } });
// engineDriver() gives the pipeline the session driver's calls over it (src/product/sessions.js has the real one, which
// tests/sessions.test.js runs against the stand-in `claude`). What a session "says" goes through the real transcript
// reader, line by line as Claude Code writes them, so how a run ended is read here by the code that reads it for real.
const crypto = require('node:crypto');
const S = require('../src/product/sessions.js');

const drivers = new WeakMap(); // the sessions outlive a Test Lab: the same script gives the same sessions to the next one
function engineDriver(engine) {
  if (drivers.has(engine)) return drivers.get(engine);
  const all = []; // { job, sid, cwd, state, listed, lines, next, handle }
  const line = (s, type, content, more = {}) => s.lines.push(JSON.stringify({ type, timestamp: new Date().toISOString(), ...(more.apiError ? { isApiErrorMessage: true } : {}), message: type === 'assistant' ? { role: 'assistant', content: [{ type: 'text', text: content }], stop_reason: more.stop ?? 'end_turn' } : { role: 'user', content } }));
  const at = (job) => all.find((s) => s.job === job && s.listed) ?? null; const newJob = () => crypto.randomBytes(4).toString('hex');
  let protect = null;
  function begin(s, prompt, secrets, resume = null) {
    s.state = 'working'; s.next = null; line(s, 'user', prompt); const mine = {}; s.turn = mine; // (a script whose session was stopped and continued says nothing more)
    const o = { prompt, cwd: s.cwd, env: secrets, autonomy: s.autonomy, resume, protect, spend(usd) { s.usd = usd; },
      onEvent(ev) {
        if (s.turn !== mine) return;
        if (ev.kind === 'question' || ev.kind === 'permission') setTimeout(() => s.handle.answer(ev.id, ev.kind === 'permission' ? { allow: true } : { x: 'staging' }), 0); // the person, in its terminal
        else if (ev.kind === 'you' && ev.text !== prompt.slice(0, 4000)) { line(s, 'user', ev.text); s.state = /^\[Request interrupted/.test(ev.text) ? 'done' : 'working'; }
        else if (ev.kind === 'say' && ev.text) line(s, 'assistant', ev.text, { stop: 'tool_use' });
      },
      // a turn that ended: what comes next is what the session is told when it is continued ({ say }), if it ever is
      onTurnEnd(turn) { if (s.turn !== mine) return new Promise(() => {}); s.told = false; line(s, 'assistant', turn.ok ? 'VERDICT' : turn.text || turn.subtype || 'an error', { apiError: !turn.ok }); s.state = 'done'; return new Promise((r) => { s.next = (x) => { s.told = true; r(x); }; }); } };
    s.handle = engine.start(o);
    s.handle.done.then((r) => { if (s.turn !== mine) return; if (r?.ok === false) line(s, 'assistant', String(r.error ?? 'an error'), { apiError: true }); else if (s.told) line(s, 'assistant', 'Nothing to add.'); s.listed = false; }); // (a script that does nothing with what it was told: that turn ends well too)
  }
  const driver = {
    all,
    find: async ({ sessionId }) => { const s = all.find((x) => x.listed && x.sid === sessionId); return { job: s?.job ?? null, sessionId: s?.sid ?? null, at: null }; },
    list: async () => all.filter((s) => s.listed).map((s) => ({ id: s.job, sessionId: s.sid, cwd: s.cwd, name: null, state: s.state, status: s.state === 'done' ? 'idle' : 'busy', waitingFor: null })),
    async start({ cwd, args, secrets = {} }) { const s = { job: newJob(), sid: crypto.randomUUID(), cwd, listed: true, lines: [], autonomy: args[args.indexOf('--permission-mode') + 1] === 'acceptEdits' ? 'autonomous' : 'auto' }; all.push(s); begin(s, args.at(-1), secrets); return { ok: true, job: s.job, left: [] }; },
    async resume({ sessionId, prompt, secrets = {} }) {
      const s = all.find((x) => x.sid === sessionId); if (!s) return { ok: false, error: 'No such session' }; if (s.listed) return { ok: false, copy: 'unknown', error: 'a copy' };
      s.job = newJob(); s.listed = true;
      if (s.next) { const next = s.next; s.next = null; s.state = 'working'; line(s, 'user', prompt); next({ say: prompt }); } else begin(s, prompt, secrets, sessionId);
      return { ok: true, job: s.job, left: [] };
    },
    async stop(job) { const s = at(job); if (!s) return { ok: false, error: 'No such session' }; s.listed = false; if (!s.next) { s.turn = null; s.handle.stop(); } return { ok: true }; },
    gone: async (job) => !at(job), needsOf: () => null, ownFiles: () => null, dropSecrets: () => false,
    prepare(o) { protect = o.protect ?? null; return { ok: true, settingsFile: 'settings.json' }; }, setRoots() {},
    size: ({ sessionId }) => all.find((x) => x.sid === sessionId)?.lines.length ?? 0,
    reader({ sessionId, from = 0 }) {
      const s = all.find((x) => x.sid === sessionId); let pos = from; const carry = { first: true, tasks: new Map() };
      return { events() { const l = s ? s.lines.slice(pos) : []; pos += l.length; return S.transcriptEvents(l, carry); }, spent: () => s?.usd ?? 0, blind: () => null, turn: () => carry.turn ?? null, newTurn() { carry.turn = null; } };
    },
  };
  drivers.set(engine, driver); return driver;
}
// quick looks, so a run is over soon after its script is
const quick = { pollMs: 12, goneTries: 40, goneEveryMs: 10, endLooks: 6 };

// A scripted stand-in for tests and demos: the same events and requests, no model and no cost.
function createFakeEngine({ fs = require('node:fs') } = {}) {
  let sessions = 0;
  function start({ prompt, cwd = null, autonomy, env = {}, resume = null, onEvent, onTurnEnd }) {
    let stopped = false; const pending = new Map(); let seq = 0;
    const emit = (ev) => onEvent({ at: new Date().toISOString(), ...ev });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const ask = (kind, payload) => new Promise((resolve) => { if (stopped) return resolve(null); const id = `r${++seq}`; pending.set(id, resolve); emit({ kind, id, ...payload }); });
    const key = prompt.match(/\b[A-Z][A-Z0-9]+-\d+\b/)?.[0] ?? 'TICKET-1';
    const out = prompt.match(/write the verdict file at:?\s*(\S+verdict\.json)/i)?.[1];
    const fail = /\[fake:fail\]/.test(prompt);
    const leak = /\[fake:leak\]/.test(prompt); // a careless agent: prints its environment and quotes a secret in the comment
    const done = (async () => {
      emit({ kind: 'you', text: prompt.slice(0, 4000), system: true });
      emit({ kind: 'status', text: resume ? `Session resumed · demo engine (${resume})` : 'Session started · demo engine', plugin: true, sessionId: resume ?? `demo-session-${++sessions}` });
      await wait(150); emit({ kind: 'say', agent: null, text: `Handing ${key} to the Achilles orchestrator.` });
      emit({ kind: 'tool', agent: null, tool: 'mcp__achilles__delegate_qa', text: `Verify ${key}`, id: 't1' });
      emit({ kind: 'task', state: 'started', task: 'a1', agent: 'orchestrator', text: `achilles ${key}` });
      await wait(150); emit({ kind: 'task', state: 'started', task: 'a2', agent: 'inspector', text: 'Reading the change and the running app' });
      if (autonomy !== 'autonomous') { const ok = await ask('permission', { tool: 'Bash', text: autonomy === 'auto' ? 'Seed staging with a test order · npm run seed:staging -- --market uk' : 'Run the checkout flow tests · npx playwright test checkout' }); if (stopped) return { ok: true }; emit({ kind: 'say', agent: 'author', text: ok?.allow ? 'Running the tests.' : 'Not running them; reporting what was read.' }); }
      const answers = await ask('question', { questions: [{ question: 'Which environment should this be verified on?', header: 'Environment', multi: false, options: [{ label: 'staging', description: '' }, { label: 'production', description: '' }] }] });
      if (stopped) return { ok: true };
      if (leak) emit({ kind: 'tool-result', id: 'leak', error: false, text: Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') });
      emit({ kind: 'say', agent: 'orchestrator', text: `Verifying on ${Object.values(answers ?? {})[0] ?? 'staging'}.` });
      await wait(150); emit({ kind: 'task', state: 'completed', task: 'a1', agent: 'orchestrator', text: 'done' });
      emit({ kind: 'note', agent: null, text: `Achilles hand-back: ${fail ? 'DONE_WITH_CONCERNS' : 'DONE'}` });
      // evidence in the run's own folder, and a path outside it the pipeline must refuse to attach
      let shot = null; if (out) { shot = require('node:path').join(require('node:path').dirname(out), 'step-1.png'); fs.writeFileSync(shot, Buffer.from('89504e470d0a1a0a', 'hex')); }
      if (out) fs.writeFileSync(out, JSON.stringify({ build: 'build 4242424 (abc1234)', verdict: fail ? 'fail' : 'pass', summary: fail ? 'Discount is applied twice at checkout.' : 'Works as described.', comment: (leak ? `Logged in with ${Object.values(env).join(' / ')}. ` : '') + (/\[fake:path\]/.test(prompt) ? 'Evidence in /Users/someone/run/step-1.png. ' : '') + (fail ? `**Fails on staging.**\n\n- Applying a code twice doubles the discount.\n- Expected one application per order.` : `**Works on staging.**\n\n- Checked the happy path and two refusals.\n- No regressions in the cart.`), bugs: fail ? [{ title: 'Discount code applies twice', severity: 'high', body: 'Steps: apply SAVE10, then apply it again.\nExpected: one discount.\nActual: two.' }, { title: 'Total not rounded', severity: 'low', body: 'Steps: add three items at 0.333.\nExpected: 1.00.\nActual: 0.999.' }] : [], attachments: shot ? [shot, '/etc/hosts'] : [], prComment: `Checked on the branch: ${fail ? 'fails' : 'works'}.` }));
      // [fake:confirmed]: each bug has its defect id and the reproducer's record of it, as Achilles leaves them in the project
      if (out && cwd && /\[fake:confirmed\]/.test(prompt)) {
        const nodePath = require('node:path'); const v = JSON.parse(fs.readFileSync(out, 'utf8')); const at = nodePath.join(cwd, '.achilles', 'defect-confirmations', key); fs.mkdirSync(at, { recursive: true });
        v.bugs.forEach((b, i) => { b.id = `D${i + 1}`; fs.writeFileSync(nodePath.join(at, `${key}-${b.id}.json`), JSON.stringify({ ticket: key, 'defect-id': `${key}-${b.id}`, verdict: 'bug', actual: b.title, evidence: [shot], recordedAt: new Date().toISOString() })); });
        fs.writeFileSync(out, JSON.stringify(v));
      }
      emit({ kind: 'turn', ok: true, subtype: 'success', cost: 0, text: `VERDICT: ${fail ? 'fail' : 'pass'}` });
      await onTurnEnd?.({ ok: true, subtype: 'success', cost: 0, background: 0, text: '' });
      return { ok: true };
    })();
    return {
      done,
      send(text) { emit({ kind: 'you', text }); emit({ kind: 'say', agent: null, text: 'Noted.' }); return true; },
      answer(id, payload) { const r = pending.get(id); if (!r) return false; pending.delete(id); emit({ kind: 'request-closed', id, answered: true }); r(payload); return true; },
      pending: () => [...pending.keys()], finish() {},
      async stop() { stopped = true; for (const [, r] of pending) r(null); pending.clear(); },
    };
  }
  return { start };
}

module.exports = { engineDriver, createFakeEngine, quick };
