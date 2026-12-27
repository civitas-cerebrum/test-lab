// Plain activity: a run's engine events as a short list of plain steps (reading the change, planning, getting the build
// ready, running the tests n of m, checking suspected bugs, finished or didn't finish). No expert names and no commands
// in the list; every event is kept under its step, for "show details". An event of an unknown kind still shows, as a
// plain line. Loaded by the window (a plain script) and by the product checks (CommonJS).
(function (root) {
  const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
  const KNOWN = new Set(['you', 'status', 'say', 'note', 'task', 'tool', 'tool-result', 'turn', 'error', 'question', 'permission', 'request-closed']);
  // What Test Lab itself writes into a session that is at work: it asks once for what the verdict file left out (askIds in
  // src/product/pipeline.js). The transcript has it as a message like the person's.
  const ownAsk = (e) => e.kind === 'you' && !e.system && /^The verdict file (?:lists (?:a bug|bugs) without the defect id:|does not say what was not tested\.)/.test(e.text ?? '');
  // which plain step an event starts, or null when it belongs to the step already open
  function stepOf(e) {
    if (!KNOWN.has(e.kind)) return 'Working on the ticket';
    if (ownAsk(e)) return 'Asking for what the verdict left out';
    if (e.kind === 'you') return e.system ? 'Started the run' : `You: ${clip(e.text, 80)}`;
    if (e.kind === 'status') return e.live ? null : /resumed/i.test(e.text ?? '') ? 'Resumed the run' : /started/i.test(e.text ?? '') ? 'Started the run' : null;
    if (e.kind === 'error') return 'Something went wrong';
    const text = `${e.text ?? ''}`; const agent = String(e.agent ?? '');
    if (e.kind === 'task' || e.kind === 'tool') {
      if (agent === 'reproducer' || /\b(confirm|reproduc)/i.test(text)) return 'Checking suspected bugs';
      if (agent === 'inspector') return 'Reading the change';
      if (agent === 'reviewer') return 'Reviewing the results';
      if (agent === 'doc-writer') return 'Writing the report';
      if (/\bbuild\b|\binstall\b|\.apk\b|\.ipa\b|\bdeploy/i.test(text)) return 'Getting the build ready';
      if (/\brunning\b|\bscenario \d+\s*\/\s*\d+|\btests? run\b|playwright test/i.test(text)) return 'Running the tests';
      if (/\bplan|\bdesign/i.test(text)) return 'Planning the tests';
    }
    return null;
  }
  // what went wrong, in its own first sentence ("over the $5.00 limit" has no end in its middle)
  const whyOf = (e) => (e.kind === 'error' && String(e.text ?? '').trim() ? clip(String(e.text).trim().split(/[.!?](?=\s)/)[0].replace(/[.\s]+$/, ''), 160) : null);
  const FINISHED = ['awaiting-approval', 'posted', 'rejected'];
  const DIDNT = ['failed', 'interrupted', 'stopped'];
  function plainSteps(events, { state, bugs } = {}) {
    const steps = []; let turn = [];
    // a phase's name without its progress ("Running the tests, 3 of 5" is "Running the tests")
    const phase = (label) => String(label ?? '').replace(/, \d+ of \d+$/, '');
    for (const e of events ?? []) {
      if (e.kind === 'turn') { turn.push(e); continue; }
      const last = steps.at(-1); const why = whyOf(e); let label = stepOf(e); if (label === 'Started the run' && last?.label === 'Resumed the run') label = null; // (the message a continued session is given)
      // a phase that starts again right after itself stays one row, counted (count is a field: the label stays plain)
      if (label && last && phase(last.label) === label && (last.why ?? null) === why) { if (label !== 'Started the run') last.count += 1; last.raw.push(...turn, e); } // (a session's start and its status line are one start)
      else if (label) steps.push({ label, ...(why ? { why } : {}), at: e.at ?? null, raw: [...turn, e], count: 1 });
      else if (last) last.raw.push(...turn, e);
      else steps.push({ label: 'Started the run', at: e.at ?? null, raw: [...turn, e], count: 1 });
      turn = [];
      const run = steps.at(-1);
      if (run.label.startsWith('Running the tests')) { const m = /(\d+)\s*\/\s*(\d+)/.exec(e.text ?? ''); if (m) run.label = `Running the tests, ${m[1]} of ${m[2]}`; }
    }
    if (!steps.length && !turn.length) return [];
    for (const x of steps) x.state = 'done';
    if (FINISHED.includes(state)) { /* (a caller that does not know the number says none) */ const n = Number(bugs) || 0; steps.push({ label: bugs == null ? 'Finished' : `Finished: ${n ? `${n} bug${n === 1 ? '' : 's'}` : 'no bugs'} found`, at: turn.at(-1)?.at ?? null, raw: turn, state: 'done', count: 1 }); }
    else if (DIDNT.includes(state)) steps.push({ label: "Didn't finish", at: turn.at(-1)?.at ?? null, raw: turn, state: 'failed', count: 1 });
    else { if (turn.length && steps.length) steps.at(-1).raw.push(...turn); if (steps.length && ['running', 'needs-you', 'posting'].includes(state)) steps.at(-1).state = 'now'; }
    return steps;
  }
  // The run as stage blocks: every phase belongs to a stage of the pipeline (setup, scenarios, build, testing, bug checks,
  // report), and a stage is one row however often the run went back to it, in the order the stages first appear; the
  // row names its phases with their counts ("Testing: run ×12, review ×9"). Your messages and problems are blocks too;
  // finished / didn't finish stays the last row. Each block keeps its phases (steps) and every event (raw).
  const STAGES = [['Started the run', 'Setup', 'started the run'], ['Resumed the run', 'Setup', 'resumed it'], ['Reading the change', 'Scenarios', 'reading the change'], ['Planning the tests', 'Scenarios', 'planning the tests'],
    ['Getting the build ready', 'Build', 'getting the build ready'], ['Running the tests', 'Testing', 'run'], ['Reviewing the results', 'Testing', 'review'],
    ['Checking suspected bugs', 'Bug checks', 'checking suspected bugs'], ['Writing the report', 'Report', 'writing the report'], ['Asking for what the verdict left out', 'Report', 'asking for what the verdict left out'], ['Something went wrong', 'Problems', 'something went wrong']];
  function stageBlocks(steps) {
    const blocks = []; const by = new Map();
    for (const x of steps ?? []) {
      const base = String(x.label).replace(/, \d+ of \d+$/, '');
      const known = STAGES.find(([l]) => l === base);
      const end = /^Finished|^Didn't finish/.test(x.label);
      const stage = end ? null : known ? known[1] : /^You: /.test(x.label) ? 'Your messages' : null;
      let b = end ? null : stage ? by.get(stage) : blocks.filter((y) => !y.end).at(-1); // an unknown phase joins the block before it
      if (!b) {
        b = { stage: stage ?? (end ? x.label : 'Working'), end, steps: [], raw: [], parts: new Map(), at: null, state: 'done' };
        blocks.push(b); if (stage) by.set(stage, b);
      }
      b.steps.push(x); b.raw.push(...x.raw); b.at = x.at ?? b.at;
      const part = end ? null : x.why ? x.why : known ? known[2] : stage === 'Your messages' ? 'message' : null;
      if (part) b.parts.set(part, (b.parts.get(part) ?? 0) + (x.count ?? 1));
      if (x.state === 'now') b.state = 'now'; else if (x.state === 'failed') b.state = 'failed';
    }
    for (const b of blocks) {
      const all = [...b.parts]; const parts = (b.stage === 'Problems' ? all.slice(-1) : all).map(([n, c]) => `${n}${c > 1 ? ` ×${c}` : ''}`).join(', ');
      const said = b.stage === 'Your messages' ? b.steps.reduce((n, x) => n + (x.count ?? 1), 0) : 0;
      b.label = b.end ? b.stage : said ? (said === 1 ? 'Your message' : `Your messages ×${said}`) : parts ? `${b.stage}: ${parts}${b.stage === 'Problems' && all.length > 1 ? ` (and ${all.length - 1} more)` : ''}` : b.stage;
      delete b.parts;
    }
    return blocks;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { plainSteps, stageBlocks, ownAsk };
  else { root.plainSteps = plainSteps; root.stageBlocks = stageBlocks; root.ownAsk = ownAsk; }
})(this);
