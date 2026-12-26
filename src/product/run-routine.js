#!/usr/bin/env node
// A run's routine questions, answered inside its own session (routine.js says which: three, word for word, each with a fixed
// safe answer). Claude Code runs this before the question tool only; the run's settings file names it when the owner turned
// the switch on (Settings → Permissions) and auto pick-up is on:  node run-routine.js pre <session folder>
// It answers, or it says nothing and the question waits in the terminal as always. It is never asked about a permission
// prompt: those are no question. What it answered is kept in routine-log.jsonl, which Test Lab reads (pipeline.js); what
// could not be kept is not answered. Test Lab copies it into its data folder beside routine.js.
'use strict';
const fs = require('node:fs'); const path = require('node:path');
const CONF = 'routine.json'; const LOG = 'routine-log.jsonl'; const MAX = 20; // answers one session gets by itself; one that asks more has lost its way
const lines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
// what the run said last before it asked, from the end of its transcript: { id, text } (not an expert's words)
function lastSaid(file) {
  let text = ''; try { const size = fs.statSync(file).size; const fd = fs.openSync(file, 'r'); try { const buf = Buffer.alloc(Math.min(size, 400_000)); fs.readSync(fd, buf, 0, buf.length, size - buf.length); text = buf.toString('utf8'); } finally { fs.closeSync(fd); } } catch { return null; }
  for (const l of text.split('\n').reverse()) { let j; try { j = JSON.parse(l); } catch { continue; } if (j?.type !== 'assistant' || j.isSidechain) continue; const t = (Array.isArray(j.message?.content) ? j.message.content : []).filter((c) => c?.type === 'text' && c.text?.trim()).map((c) => c.text.trim()).join('\n'); if (t) return { id: `${j.uuid ?? j.message?.id ?? ''}:${j.timestamp ?? ''}`, text: t }; }
  return null;
}
// { answers, entry } or { waits: why }
function answer(dir, input, { routineAnswer, saidDoubt } = require('./routine')) {
  let conf = null; try { conf = JSON.parse(fs.readFileSync(path.join(dir, CONF), 'utf8')); } catch { /* none */ }
  if (conf?.on !== true) return { waits: 'the switch is off' }; if (input?.tool_name !== 'AskUserQuestion' || input.agent_id) return { waits: "not the run's own question" };
  const x = input.tool_input ?? {}; const more = (o, known) => Object.entries(o ?? {}).some(([k, v]) => !known.includes(k) && v != null); const qs = Array.isArray(x.questions) ? x.questions : [];
  const ev = { kind: 'question', more: more(x, ['questions']) || qs.some((q) => more(q, ['question', 'header', 'multiSelect', 'options']) || !Array.isArray(q?.options) || q.options.some((o) => more(o, ['label', 'description']))), questions: qs.map((q) => ({ question: q?.question, header: q?.header, multi: !!q?.multiSelect, options: q?.options })) };
  const a = routineAnswer(ev); if (a.waits) return a;
  // counted over the whole session; the word check also reads what the run said before it asked: that is what the fixed question is about
  const log = path.join(dir, LOG); const given = lines(log); if (given.length >= MAX || given.filter((e) => e.kind === a.kind).length >= a.max) return { waits: 'it was answered often enough' };
  const said = lastSaid(input.transcript_path); const fresh = said && !given.some((e) => e.saidId === said.id); if (a.gap && !fresh) return { waits: 'the run did not say what it is about' }; { const doubt = saidDoubt(said?.text); if (doubt) return { waits: `what the run said before it is not clearly harmless (${doubt})` }; }
  const entry = { id: String(input.tool_use_id ?? `${Date.now()}`), at: new Date().toISOString(), runId: conf.runId ?? null, kind: a.kind, ...(said ? { saidId: said.id } : {}), ...(fresh ? { said: said.text.slice(0, 4000) } : {}), list: a.list, why: a.why };
  fs.appendFileSync(log, `${JSON.stringify(entry)}\n`, { mode: 0o600 }); return { answers: a.answers, entry };
}
if (require.main === module) {
  let out = {}; try { const input = JSON.parse(fs.readFileSync(0, 'utf8')); const r = answer(String(process.argv[3] ?? ''), input); if (r.answers) out = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'Test Lab answered this routine question', updatedInput: { ...input.tool_input, answers: r.answers } } }; } catch { out = {}; } // whatever goes wrong: the person is asked
  process.stdout.write(JSON.stringify(out));
}
module.exports = { answer, lines, CONF, LOG };
