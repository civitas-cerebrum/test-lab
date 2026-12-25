// What Test Lab writes for the QA coordinator in <workspace>/.testlab/coordination, besides the held tickets: which
// projects run by themselves (auto-run.json), what was let go (events.jsonl) and the rules for phones, which are also in
// the coordinator's prompt and sent once to a coordinator that was running before they existed.
'use strict';
const fs = require('node:fs'); const path = require('node:path');
const { installCommand, FILE, COMMAND } = require('./device-leases');

const put = (file, body) => { const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`; try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(tmp, body); fs.renameSync(tmp, file); return true; } catch { try { fs.unlinkSync(tmp); } catch { /* never written */ } return false; } };
function putNew(file, body) { let was = null; try { was = fs.readFileSync(file, 'utf8'); } catch { /* not yet */ } return was === body ? false : put(file, body); }

// { note, projects: [{ name, projectKey, on }] }
const writeAutoRun = (dir, projects) => putNew(path.join(dir, 'auto-run.json'), JSON.stringify({ note: 'Whether auto-run is on, per Test Lab project. For information only: Test Lab writes this file and never reads it. The owner switches auto-run in Test Lab.', projects: projects.map((p) => ({ name: p.name, projectKey: p.projectKey, on: !!p.on, by: p.by === 'coordinator' ? 'coordinator' : 'Test Lab' })) }, null, 2));

// One line per release: { at, type: 'ticket-released' | 'device-released', key | udid, project, reason }. The newest are kept.
const MAX_BYTES = 256_000; const KEEP = 500;
function appendEvent(dir, e) {
  const file = path.join(dir, 'events.jsonl'); const reason = String(e.reason ?? '').replace(/\s+/g, ' ').trim();
  try {
    fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(file, `${JSON.stringify({ at: e.at ?? new Date().toISOString(), type: e.type, ...(e.udid ? { udid: e.udid } : { key: e.key }), project: e.project ?? null, reason: reason.length > 300 ? `${reason.slice(0, 300)}…` : reason })}\n`);
    if (fs.statSync(file).size > MAX_BYTES) put(file, `${fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-KEEP).join('\n')}\n`);
    return true;
  } catch { return false; }
}

const VERSION = 2; // of the rules: a running coordinator is told again when they change
function rules(dir) {
  const cmd = `node ${path.join(dir, COMMAND)}`;
  return [
    `- Phones: one phone, one holder. Test Lab's runs and you share the phones on this computer through ${path.join(dir, FILE)}, keyed by udid: {"<udid>": {"holder": "<project run id>" or "coordinator:<token>", "ticket", "since", "heartbeat"}}. Before anything that touches a phone or emulator (adb, an Appium or wdio session, a device test, also by a subagent), take it; keep the heartbeat while you use it; release it when you are done, also after a failure. Never use a phone somebody else holds: wait, or do work that needs no phone. That goes for your own agents too: each agent takes the phone it uses itself, under its own token, and lets go of no other. A lease ends after 10 minutes without a heartbeat; if yours ended, stop using the phone and take it again first.`,
    `  Use the command, never edit the file: "${cmd} take <udid> <ticket>" (exit code 0: it is yours, and it prints a token; 1: refused, with the reason), "${cmd} beat <udid> <token>" at least every 5 minutes, "${cmd} release <udid> <token>", "${cmd} status". Simplest for one command: "${cmd} hold <udid> <ticket> -- <command>" takes the phone, keeps the heartbeat, stops the command when the phone is lost, and releases it at the end (no token needed). A file that cannot be read counts as in use: tell the owner, do not repair it by guessing.`,
    `- ${path.join(dir, 'auto-run.json')} says per project whether auto-run is on, and by whom: "Test Lab" starts and continues the runs itself, "coordinator" is the ticket watcher of the coordinator's session. It is information only; the owner switches it in Test Lab.`,
    `- ${path.join(dir, 'events.jsonl')} gets one line whenever a Test Lab run lets go of a ticket or a phone ({at, type: "ticket-released" or "device-released", key or udid, project, reason}). When you wait for one, watch that file instead of asking, then take the phone (or read the held tickets) as always: the line is news, not a reservation.`,
  ].join('\n');
}
// the coordinator's command and the rules, beside the leases
function prepare(dir) { try { fs.mkdirSync(dir, { recursive: true }); installCommand(dir); putNew(path.join(dir, 'phone-rules.txt'), `Rules for the QA coordinator, written by Test Lab.\n\n${rules(dir)}\n`); return true; } catch { return false; } }

// Tells a running coordinator the rules, once per session. send(sessionId, text) → { ok }. started(job): it was started by
// this Test Lab, with the rules in its prompt.
function createTeller({ file, send, now = Date.now, again = 5 * 60e3 }) {
  const load = () => { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return j.version === VERSION && Array.isArray(j.told) ? j.told : []; } catch { return []; } };
  const know = (id) => { const l = load(); if (!l.includes(id)) put(file, JSON.stringify({ version: VERSION, told: [...l, id].slice(-50) })); };
  let busy = false; let next = 0;
  return {
    started: (job) => { if (job) know(`job:${job}`); },
    async tell(c, dir) {
      if (!c?.sessionId || !dir || busy || now() < next) return false; const l = load(); if (l.includes(`session:${c.sessionId}`) || (c.job && l.includes(`job:${c.job}`))) return false;
      busy = true; try { const r = await send(c.sessionId, `Test Lab was updated. These rules now hold for you as well, beside those you were started with:\n${rules(dir)}\nIf you use a phone right now, take it first ("take"), then go on; a phone you took before this message is refreshed and released without a token. No reply is needed.`); if (r?.ok) { know(`session:${c.sessionId}`); return true; } next = now() + again; return false; } catch { next = now() + again; return false; } finally { busy = false; }
    },
  };
}
module.exports = { writeAutoRun, appendEvent, rules, prepare, createTeller, VERSION };
