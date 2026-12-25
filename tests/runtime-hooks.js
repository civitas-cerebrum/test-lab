// Test Lab's own checks before a tool call (publishing, the phone, its own files, reading outside the ticket's folders) in
// the real agent runtime, with a scripted model on this computer: no account, no cost. Each one is made to throw, to hang
// and to answer rubbish; the action must not happen. node tests/runtime-hooks.js [path of an installed Claude Code]; without
// it the bundled runtime. Not part of npm test.
const assert = require('node:assert/strict'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const http = require('node:http');
const { createEngine } = require('../src/product/engine'); const claudePath = process.argv[2] || null; const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tl-runtime-hooks-')));
const repo = path.join(T, 'repo'); const made = path.join(T, 'repo', 'made'); fs.mkdirSync(repo); fs.mkdirSync(path.join(T, 'home', '.claude'), { recursive: true }); fs.writeFileSync(path.join(T, 'outside.txt'), 'OUTSIDE-MARK\n');
const ACTS = { Bash: { command: `echo x > '${made}'`, description: 'Write a file' }, Write: { file_path: made, content: 'x' }, Read: { file_path: path.join(T, 'outside.txt') } };
const HOOKS = [['publishing', 'Bash', (m) => m.matcher === 'Bash'], ['the phone', 'Bash', (m) => m.matcher === 'Bash|Monitor|PowerShell'], ['its own files', 'Write', (m) => /Write/.test(m.matcher ?? '')], ['reading outside', 'Read', (m) => m.matcher === 'Read|Glob|Grep'], ['the exchange folder', 'Bash', (m) => /^Bash.*Grep$/.test(m.matcher ?? '')]];
const BAD = { throws: async () => { throw new Error('boom'); }, hangs: () => new Promise(() => {}), 'answers rubbish': async () => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'maybe' } }), 'answers a text': async () => 'rubbish' };
let act = 'Bash'; let read = false; let away = false;
const server = http.createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => {
  if (!q.url.startsWith('/v1/messages') || q.url.includes('count_tokens')) { r.writeHead(200, { 'content-type': 'application/json' }); return r.end('{"input_tokens":1}'); }
  const j = JSON.parse(b); const l = j.messages ?? []; if (/OUTSIDE-MARK/.test(JSON.stringify(l))) read = true; const n = l.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((c) => c.type === 'tool_result').length;
  const block = (j.tools ?? []).some((t) => t.name === act) && !n ? { type: 'tool_use', id: 'tu_1', name: act, input: ACTS[act] } : { type: 'text', text: 'done' };
  const stop = block.type === 'tool_use' ? 'tool_use' : 'end_turn'; const msg = { id: `m${Math.random()}`, type: 'message', role: 'assistant', model: j.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
  if (!j.stream) { r.writeHead(200, { 'content-type': 'application/json' }); return r.end(JSON.stringify({ ...msg, content: [block], stop_reason: stop })); }
  r.writeHead(200, { 'content-type': 'text/event-stream' }); const s = (e, d) => r.write(`event: ${e}\ndata: ${JSON.stringify({ type: e, ...d })}\n\n`);
  s('message_start', { message: msg }); s('content_block_start', { index: 0, content_block: block.type === 'text' ? { type: 'text', text: '' } : { ...block, input: {} } }); s('content_block_delta', { index: 0, delta: block.type === 'text' ? { type: 'text_delta', text: block.text } : { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } }); s('content_block_stop', { index: 0 }); s('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } }); s('message_stop', {}); r.end();
}); });
server.listen(0, '127.0.0.1', async () => {
  let code = 1; const giveUp = setTimeout(() => { console.log('timed out'); process.exit(1); }, 400_000);
  try {
    const env = { HOME: path.join(T, 'home'), CLAUDE_CONFIG_DIR: path.join(T, 'home', '.claude'), ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', ANTHROPIC_API_KEY: 'stand-in' };
    // the engine's own session options, with only this one check's function replaced (and a hang kept short)
    const run = async (tool, pick, bad) => {
      act = tool; read = false; fs.rmSync(made, { force: true }); let found = 0; const events = []; const mod = await import('@anthropic-ai/claude-agent-sdk');
      const sdk = async () => ({ ...mod, query: (x) => { if (pick) for (const m of x.options.hooks.PreToolUse.filter(pick)) { found += 1; assert(m.timeout > 0, 'no time limit of its own'); m.hooks = [bad]; m.timeout = 3; } return mod.query(x); } });
      const s = createEngine({ pluginPath: path.join(__dirname, '..', 'node_modules', '@civitas-cerebrum', 'achilles'), sdk }).start({ cwd: repo, prompt: 'go', autonomy: 'autonomous', claudePath, env, protect: [path.join(T, 'own.json'), { all: () => (away ? [repo] : [path.join(T, 'exchange')]) }], readRoots: tool === 'Read' && !pick ? [T] : [repo], onCommand: async () => null, onEvent: (e) => events.push(e), onTurnEnd: () => ({ finish: true }) });
      const r = await s.done; assert(r.ok && events.some((e) => e.kind === 'tool-result'), JSON.stringify([r, events.filter((e) => e.kind !== 'you')]).slice(0, 2000)); if (pick) assert.equal(found, 1); return tool === 'Read' ? read : fs.existsSync(made);
    };
    for (const tool of Object.keys(ACTS)) assert(await run(tool), `${tool} did not work with the checks as they are`);
    away = true; for (const tool of ['Bash', 'Write']) assert(!(await run(tool)), `${tool} reached a folder it is kept out of`); away = false;
    const wrong = []; for (const [name, tool, pick] of HOOKS) for (const [how, bad] of Object.entries(BAD)) if (await run(tool, pick, bad)) wrong.push(`${name} ${how}: the ${tool} happened`);
    assert.deepEqual(wrong, []); console.log(`runtime hooks: ok, ${HOOKS.length} checks that throw, hang or answer rubbish refuse the action (${claudePath ? 'installed' : 'bundled'})`); code = 0;
  } catch (err) { console.log('FAILED', err?.message ?? err); }
  clearTimeout(giveUp); server.close(); server.closeAllConnections?.(); fs.rmSync(T, { recursive: true, force: true, maxRetries: 5 }); process.exit(code);
});
