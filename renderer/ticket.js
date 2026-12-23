/* The ticket's own Assistant and Activity tabs, in the ticket pane.
   Assistant: a conversation about this ticket. Every question is answered from everything Test Lab knows about it
   (the Jira ticket, the project's runs and drafts, what the testing agent said, the Achilles reports), and the person
   acts through it: a message for the testing agent goes to the running run, or continues the finished run in its own
   session; a fresh run can be started. Each of those waits for a yes here, and what the run drafts for Jira waits for
   approval, except what the project's permissions let Test Lab send on its own.
   Activity: what the agents that tested this ticket said and did, run by run. */
'use strict';

const tk = { relays: new Map(), relayTimer: null, chats: new Map(), ctx: new Map(), cards: new Map(), act: { key: null, pid: null, project: null, runs: [], runId: null, events: [], live: false, coordinator: null, experts: [], agent: null, timer: null }, showTools: false };
const chatOf = (key) => { if (!tk.chats.has(key)) tk.chats.set(key, { msgs: [], busy: false, draft: '', confirm: null, acting: false }); return tk.chats.get(key); };
// the ticket an assistant control belongs to: its own pane (board or Projects view), else the board's open ticket
const tkey = (el) => el?.closest?.('.t-chat')?.dataset.key ?? state.ticket;
const paneOf = (key) => document.querySelector(`.t-chat[data-key="${CSS.escape(key)}"]`);
const panesOf = (key) => [...document.querySelectorAll(`.t-chat[data-key="${CSS.escape(key)}"]`)];
// the model's words are text only: no buttons or forms, and no class, id, style or data attribute, so a reply can
// neither act nor dress up as one of Test Lab's own cards, chips or buttons
const MD_SAFE = { FORBID_TAGS: ['img', 'style', 'form', 'input', 'button', 'iframe'], FORBID_ATTR: ['class', 'id', 'style'], ALLOW_DATA_ATTR: false };
const MD = (t) => window.DOMPurify.sanitize(window.marked.parse(t ?? ''), MD_SAFE);
// the [[do:…]] / [[open:…]] markers the assistant may write: anything else stays plain text
const ACTS = new Set(['do:replay', 'open:project', 'open:evidence', 'open:settings']);

// ── assistant ──

function reachLine(x) {
  const r = x?.reach;
  if (!x) return '<span class="dim">reading what Test Lab knows about this ticket…</span>';
  const src = (x.sources ?? []).length ? `Reads: ${x.sources.map((s) => `<span class="chip">${esc(s)}</span>`).join(' ')}` : '<span class="dim">Test Lab has nothing on this ticket yet beyond its key.</span>';
  const jira = x.jiraError ? `<div class="faint">${esc(x.jiraError)}</div>` : '';
  const talk = !r ? '' : r.pid
    ? r.running ? `Messages for the testing agent go to <b>${esc(r.project)}</b>'s run, which is going now.`
      : r.resumable ? `Messages for the testing agent continue <b>${esc(r.project)}</b>'s last run in its own session.`
        : r.busyWith ? `${esc(r.project)} is running another ticket; a message for this ticket's agent can be sent when it finishes.`
          : `${esc(r.project)} has no run of this ticket to continue; a fresh run can be started.`
    : r.coordinator ? 'Messages for the testing agent go to the coordinator session as a note.' : 'No project or coordinator tested this ticket on this computer, so there is no agent to message.';
  return `<div>${src}</div>${jira}<div class="dim">${talk}</div>`;
}

// to-agent blocks become a card with one button; [[do:…]] and [[open:…]] markers become buttons
// A request for the coordinator. Drawn only from what Test Lab stored for this reply (relayGet), never from the
// reply's text: the request, the owner's own message, and the send / edit / cancel buttons.
function relayCardHtml(id) {
  const q = tk.relays.get(id); if (!q) return '';
  const co = q.coordinator ?? {};
  const prog = q.progress?.status ? ` · ${esc(q.progress.status)}${q.progress.summary ? `: ${esc(q.progress.summary)}` : ''}` : '';
  const words = `<blockquote>${esc(q.userText)}</blockquote>`;
  const asks = `<div class="faint">what the assistant asks it to do</div><pre class="dim">${esc(q.text)}</pre>`;
  if (q.state === 'sent') return `<div class="t-agent t-coord ccard relay" data-id="${esc(id)}"><div class="h"><span class="g pass">✓</span> <b>Sent to the coordinator</b><span class="dim">${esc(ago(q.sentAt))}${q.via && q.via !== 'message' ? ` (${esc(q.via)})` : ''}${prog || ' · waiting for it to take it up'}</span></div>${words}<div><button class="btn" data-tc="coord-console">see it in the console</button></div></div>`;
  if (q.state === 'cancelled') return `<div class="t-agent t-coord ccard" data-id="${esc(id)}"><div class="h"><span class="faint">Not sent.</span></div>${words}</div>`;
  const off = q.state === 'pending' && co.off;
  const btns = q.state === 'sending' ? '<span class="faint">sending…</span>'
    : off ? `<div class="faint">The coordinator is not running. ${esc(co.why ?? '')}</div><button class="btn primary" data-tc="coord-start" data-id="${esc(id)}">Start the coordinator</button><button class="btn" data-tc="coord-cancel" data-id="${esc(id)}">Don't send</button>`
      : `<button class="btn primary" data-tc="coord-send" data-id="${esc(id)}">Send to coordinator</button><button class="btn" data-tc="coord-cancel" data-id="${esc(id)}">Don't send</button>${co.up ? '' : '<span class="faint"> · Test Lab starts or continues the coordinator with it</span>'}`;
  return `<div class="t-agent t-coord ccard relay" data-id="${esc(id)}"><div class="h"><b>For the coordinator</b><span class="dim">your words, unchanged · sent only when you press Send</span></div>${words}${asks}${q.error && q.state === 'pending' ? `<div class="g fail" style="width:auto">${esc(q.error)}</div>` : ''}<div class="actions">${btns}</div></div>`;
}
async function refreshRelays(key) {
  clearTimeout(tk.relayTimer);
  const ids = [...tk.relays.values()].filter((q) => q.key === key && q.state !== 'cancelled' && q.progress?.status !== 'done' && q.progress?.status !== 'failed').map((q) => q.id);
  if (!ids.length) return;
  for (const q of await window.lab.relayGet(ids)) tk.relays.set(q.id, q);
  paintAssistant(key, { stick: false });
  if ([...tk.relays.values()].some((q) => q.key === key && (q.state === 'sent' || q.state === 'pending') && !['done', 'failed'].includes(q.progress?.status))) tk.relayTimer = setTimeout(() => refreshRelays(key), 4000);
}
function botHtml(m, i) {
  const blocks = []; const acts = [];
  // a to-coordinator block is the assistant asking Test Lab for a request card; the card comes from Test Lab, not this text
  let body = (m.text || '').replace(/```to-coordinator[^\n]*\n[\s\S]*?(```|$)/g, '').replace(/```to-agent[^\n]*\n([\s\S]*?)(```|$)/g, (_x, inner) => { blocks.push(inner.trim()); return `\n\n@@AGENT${blocks.length - 1}@@\n\n`; });
  body = body.replace(/\[\[(do|open):([a-z]+)(?::([A-Za-z0-9-]+))?\]\]/g, (x, kind, what, arg) => { if (!ACTS.has(`${kind}:${what}`)) return x; acts.push([kind, what, arg ?? '']); return ''; });
  let html = body.trim() ? MD(body) : '';
  const r = tk.ctx.get(m.key)?.reach;
  const how = !r ? null : r.pid ? (r.running ? 'send to the running agent' : r.resumable ? 'continue the run with this' : null) : r.coordinator ? 'send as a note to the coordinator' : null;
  html = html.replace(/(<p>)?@@AGENT(\d+)@@(<\/p>)?/g, (_x, _a, j) => `<div class="t-agent"><div class="faint">for the testing agent</div><pre>${esc(blocks[Number(j)])}</pre>${m.streaming ? '' : how ? `<button class="btn primary" data-tc="send-agent" data-i="${i}" data-j="${j}">${how} →</button>` : '<span class="faint">no agent to send it to right now</span>'}</div>`);
  const label = ([kind, what, arg]) => (kind === 'do' ? (what === 'replay' ? 'start a fresh run' : what) : what === 'settings' ? `open settings${arg ? `: ${arg}` : ''}` : `open ${what === 'project' ? 'in Projects' : what}`);
  const think = m.streaming ? `<div class="c-think" role="status"><span class="spin" aria-hidden="true">…</span><span class="lbl">${html ? '' : 'reading the ticket'}</span></div>` : '';
  const steps = (m.steps ?? []).length ? `<div class="t-steps faint">${m.steps.slice(-8).map((x) => `<div>› ${esc(x)}</div>`).join('')}${m.steps.length > 8 ? `<div>… ${m.steps.length - 8} earlier</div>` : ''}</div>` : '';
  const relayCards = m.streaming ? '' : (m.requests ?? []).map((id) => relayCardHtml(id, chatOf(m.key).editing)).join('');
  return `<div class="msg bot">${steps}${html ? `<div class="md">${html}</div>` : ''}${m.proposes ? cardHtml(m.key, i) : ''}${relayCards}${think}${m.streaming ? '' : acts.map((a) => `<button class="btn" data-tc="act" data-kind="${a[0]}" data-what="${esc(a[1])}" data-arg="${esc(a[2])}">${esc(label(a))} →</button>`).join(' ')}</div>`;
}
// The bugs the assistant proposed in a reply: Test Lab's own card, drawn from the ticket's stored draft (never from the
// model's text), with the approval pane's controls. Approving here is the pane's approval: the same post, the same
// fingerprint, the draft exactly as shown. Only the newest card of a conversation has controls, and only while its
// draft waits; a run on the ticket, a never-touch status or unsaved edits in Projects disable them with the reason.
const RUN_HOLDS = ['running', 'needs-you', 'posting', 'queued', 'paused'];
function cardHtml(key, i) {
  const d = tk.cards.get(key);
  if (!d) return '<div class="t-card" data-card><div class="faint">reading the approval queue…</div></div>';
  const t = d.t; const waiting = t?.state === 'awaiting-approval' ? (t.draft?.defects ?? []).map((x, at) => ({ ...x, at })).filter((x) => x.by === 'assistant') : [];
  // filed: in the ticket's record, and those filed one at a time from the draft that still waits
  const early = t?.state === 'awaiting-approval' ? (t.draft?.filed ?? []).filter((f) => f.by === 'assistant').map((f) => ({ ok: true, key: f.key, url: f.url, title: f.summary, auto: f.auto })) : [];
  const filed = [...(t?.posted?.writes ?? []).filter((w) => w.kind === 'defect' && w.by === 'assistant'), ...early];
  const newest = chatOf(key).msgs.findLastIndex((m) => m.role === 'bot' && m.proposes) === i;
  const why = !t ? 'No project has this ticket.' : d.active || RUN_HOLDS.includes(t.state) ? `A run has ${key} (${t.state}); approve when it has finished.`
    : (d.never ?? []).includes(t.status) ? `${key} is in "${t.status}", which the project says Test Lab never touches.`
      : Object.keys(studio.defectEdits ?? {}).some((k) => k.startsWith(`${key}:`)) ? 'You have unsaved edits to these bugs in Projects: approve them there.' : null;
  const live = newest && waiting.length;
  // the card only summarises: the bugs are reviewed, edited, set aside and posted in the draft (one post files them all)
  const row = (x) => `<div class="t-card-row"><b>${esc(x.summary)}</b> <span class="faint">${esc(x.severity ?? 'no severity')} · ${esc(x.origin && x.origin !== 'unknown' ? x.origin : 'origin not given')} · ${(x.attachments ?? []).length} evidence file${(x.attachments ?? []).length === 1 ? '' : 's'}</span></div>`;
  const setAside = t?.state === 'awaiting-approval' ? (t.draft?.dropped ?? []).filter((x) => x.by === 'assistant') : [];
  const sev = Object.entries(waiting.reduce((m, x) => { const k = x.severity ?? 'no severity'; m[k] = (m[k] ?? 0) + 1; return m; }, {})).map(([k, n]) => `${n} ${k}`).join(' · ');
  const head = waiting.length || setAside.length ? `<div class="t-card-sum"><b>Proposed ${waiting.length} bug${waiting.length === 1 ? '' : 's'}</b>${sev ? ` · ${esc(sev)}` : ''} <span class="faint">· filed with the post in ${esc(d.project)}; ${waiting.length === 1 ? 'it waits' : 'they wait'} for you</span></div>${waiting.map(row).join('')}${setAside.map((x) => `<div class="t-card-row"><span class="faint">${esc(x.summary)} · Not filed</span></div>`).join('')}` : '<div class="faint">No proposed bug of this ticket waits for approval now.</div>';
  const done = filed.length ? `<div class="faint">Filed:</div>${filed.map((w) => `<div class="t-card-row">${w.ok ? `filed · <a class="jira" data-href="${esc(w.url ?? '')}">open ${esc(w.key)} in Jira</a>${w.auto ? ` <span class="faint">${esc(w.auto)}</span>` : ''}` : '<span class="g fail">not filed</span>'} <span class="faint">${esc(w.title ?? '')}${w.ok ? '' : `: ${esc(w.error ?? '')}`}</span></div>`).join('')}` : '';
  const btns = live || (newest && setAside.length) ? `<div class="frow2"><button class="btn" data-tc="card" data-do="review">review / edit →</button></div>${why ? `<div class="g warn">${esc(why)}</div>` : ''}` : '';
  return `<div class="t-card" data-card>${head}${done}${btns}${d.note ? `<div class="g fail">${esc(d.note)}</div>` : ''}</div>`;
}
// the stored draft behind a ticket's cards, read again whenever Test Lab's state changes
async function refreshCard(key) {
  if (!chatOf(key).msgs.some((m) => m.role === 'bot' && m.proposes)) return;
  const S = window.lab.studio; const st = await S.state();
  let found = null;
  for (const p of st?.projects ?? []) {
    const s = await S.status(p.id); const t = s?.tickets?.find((x) => x.key === key);
    if (t) { found = { pid: p.id, project: p.name, never: p.practices?.moves?.never ?? [], t, active: s.active?.key === key }; break; }
  }
  const was = tk.cards.get(key);
  tk.cards.set(key, found ? { ...found, busy: was?.busy ?? false, note: was?.note ?? null } : { t: null });
  paintAssistant(key, { stick: false });
}
// a filed issue's link in a card opens in the browser, in the board's pane and the Projects view alike (once)
document.addEventListener('click', (e) => { const l = e.target.closest?.('.t-card[data-card] a[data-href]'); if (!l) return; e.preventDefault(); e.stopImmediatePropagation(); if (/^https:\/\//.test(l.dataset.href)) window.lab.openExternal(l.dataset.href); }, true);
let cardTimer = null;
window.lab.studio.onChanged(({ event }) => { if (event) return; clearTimeout(cardTimer); cardTimer = setTimeout(() => { for (const key of tk.chats.keys()) refreshCard(key); }, 150); });
// the card's one control opens the draft, where the bugs are reviewed and the one post is made
async function cardAct(key, b) {
  const d = tk.cards.get(key); if (!d?.pid) return;
  if (b.dataset.do === 'review') { await openProjectTicket(d.pid, key); studio.pane = 'overview'; renderStudio(); document.querySelector('#studio .s-draft')?.scrollIntoView({ block: 'start' }); }
}
function msgHtml2(m, i) {
  if (m.role === 'user') return `<div class="msg user">${esc(m.text)}</div>`;
  if (m.role === 'note') return `<div class="msg note ${m.bad ? 'bad' : ''}">${esc(m.text)}</div>`;
  if (m.role === 'sent') return `<div class="msg sent"><span class="faint">${esc(m.how ?? 'sent to the testing agent')}</span>${esc(m.text)}</div>`;
  return botHtml(m, i);
}
function confirmHtml(key, c) {
  const q = c.confirm; if (!q) return '';
  const r = tk.ctx.get(key)?.reach ?? {};
  const what = q.kind === 'replay'
    ? `<b>Start a fresh run of ${esc(key)} in ${esc(r.project ?? 'its project')}?</b><div class="dim">A new session tests the ticket from the start, with the project's brief. It ends with a draft${r.hasDraft ? ', which replaces the draft waiting now' : ''}. ${esc(thenWhat(r.may, r.practices))}</div>`
    : r.pid && r.running ? `<b>Send this to the running agent?</b><div class="dim">It reads it between its steps, as from you.</div>`
      : r.pid ? `<b>Continue ${esc(r.project)}'s last run of ${esc(key)} with this?</b><div class="dim">The run's own Claude Code session picks up with your message, knowing everything it did, and resumes its Achilles run rather than starting over. It ends with a new verdict and draft${r.hasDraft ? ', which replaces the draft waiting now' : ''}. ${esc(thenWhat(r.may, r.practices))}</div>`
        : `<b>Send this to the coordinator session as a note?</b><div class="dim">It receives it between steps as information, not as an instruction.</div>`;
  return `<div class="c-confirm">${what}${q.text ? `<pre>${esc(q.text)}</pre>` : ''}<div class="frow2"><button class="btn primary" data-tc="yes" ${c.acting ? 'disabled' : ''}>${c.acting ? 'working…' : q.kind === 'replay' ? 'start it' : 'send it'}</button><button class="btn" data-tc="no">cancel</button></div></div>`;
}
// a permission or a question from the assistant's session waits here for the owner
function ticketRequestHtml(c) {
  const q = c.request; if (!q) return '';
  if (q.kind === 'permission') return `<div class="c-confirm"><b>The assistant asks to run ${esc(q.tool ?? 'a tool')}</b><pre>${esc(q.text ?? '')}</pre><div class="frow2"><button class="btn primary" data-tc="req-allow">allow</button><button class="btn" data-tc="req-deny">deny</button></div></div>`;
  const picked = c.picked ?? {};
  return `<div class="c-confirm">${(q.questions ?? []).map((x, i) => `<div style="margin-bottom:8px"><b>${esc(x.question)}</b><div class="frow2">${(x.options ?? []).map((o) => `<button class="btn ${picked[x.question] === o.label ? 'primary' : ''}" data-tc="req-opt" data-q="${i}" data-o="${esc(o.label)}" title="${esc(o.description ?? '')}">${esc(o.label)}</button>`).join('')}</div></div>`).join('')}</div>`;
}
function tabAssistant() { return assistantHtml(state.ticket); }
function assistantHtml(key) {
  const c = chatOf(key);
  return `<div class="t-chat" data-key="${esc(key)}">
    <div class="t-ctx" id="t-ctx">${reachLine(tk.ctx.get(key))}</div>
    <div class="c-log t-log" id="t-log">${c.msgs.length ? c.msgs.map(msgHtml2).join('') : `<div class="c-empty"><p class="dim">Ask about ${esc(key)}: what the run found, why it stopped, what a report says. The assistant reads the ticket, its runs and the Achilles reports each time you ask. To have the testing agent do more, ask the assistant to write it a message.</p>${['What did the testing find?', 'Why did the run stop?', 'What would you ask the agent to check next?'].map((x) => `<button class="btn" data-tc="hint">${esc(x)}</button>`).join('')}</div>`}</div>
    ${ticketRequestHtml(c)}
    ${confirmHtml(key, c)}
    <div class="c-input"><textarea id="ticket-in" rows="2" placeholder="Ask about ${esc(key)}…  (Enter to send, Shift+Enter for a new line)" spellcheck="false">${esc(c.draft)}</textarea>
      <div class="c-btns"><button class="btn primary" data-tc="${c.busy ? 'stop' : 'ask'}">${c.busy ? 'stop' : 'ask'}</button><button class="btn" data-tc="reset" title="Forget this conversation">new conversation</button></div></div></div>`;
}
// redraws only the assistant's own box, wherever it is shown
// The same ticket's assistant can be on screen twice (the board's ticket pane and the Projects view): repaint each,
// keeping its scroll and, where the person is typing, the cursor.
// force: the person just sent a message, so the log goes to its end even if they had scrolled up in it
function paintAssistant(key, { stick = true, force = false } = {}) {
  for (const box of panesOf(key)) {
    const log = box.querySelector('.t-log');
    const away = !force && !!log?.dataset.away; const top = log?.scrollTop ?? 0;
    const atEnd = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    const input = box.querySelector('#ticket-in');
    const caret = input && document.activeElement === input ? caretOf(input) : null;
    const tpl = document.createElement('template'); tpl.innerHTML = assistantHtml(key).trim();
    const nb = tpl.content.firstElementChild; box.replaceWith(nb);
    const l2 = nb.querySelector('.t-log');
    if (l2 && away) { l2.dataset.away = '1'; l2.scrollTop = top; } else if (l2 && (atEnd || stick)) l2.scrollTop = l2.scrollHeight;
    if (caret) restoreCaret(nb.querySelector('#ticket-in'), caret);
  }
}
async function loadCtx(key) {
  const r = await window.lab.ticketContext(key);
  if (r?.ok) tk.ctx.set(key, r);
  for (const box of panesOf(key)) { const el = box.querySelector('.t-ctx'); if (el) el.innerHTML = reachLine(tk.ctx.get(key)); }
}
async function askTicket(key, text) {
  const c = chatOf(key);
  const body = (text ?? c.draft).trim();
  if (!body || c.busy) return;
  c.draft = ''; c.busy = true;
  c.msgs.push({ role: 'user', text: body }, { role: 'bot', key, text: '', streaming: true });
  paintAssistant(key, { force: true });
  const r = await window.lab.ticketAsk(key, body);
  const bot = c.msgs.findLast((m) => m.role === 'bot');
  bot.streaming = false; c.busy = false;
  if (r.ok && r.stopped) { if (!bot.text) c.msgs.splice(c.msgs.indexOf(bot), 1); c.msgs.push({ role: 'note', text: 'Stopped.' }); }
  else if (r.ok) { if (!bot.text) bot.text = r.text; for (const q of r.requests ?? []) tk.relays.set(q.id, q); bot.requests = (r.requests ?? []).map((q) => q.id); if (bot.requests.length) setTimeout(() => refreshRelays(key), 4000); }
  else { if (!bot.text) c.msgs.splice(c.msgs.indexOf(bot), 1); c.msgs.push({ role: 'note', bad: true, text: r.error }); }
  await loadCtx(key);
  paintAssistant(key);
  // back to the box for the next question, unless the person is already typing somewhere
  if (!document.activeElement || document.activeElement === document.body) paneOf(key)?.querySelector('#ticket-in')?.focus();
}
window.lab.onTicketChat((ev) => {
  const c = tk.chats.get(ev.key); if (!c) return;
  // the agent session (a project has the ticket): requests, its own words and what it runs
  if (ev.kind === 'question' || ev.kind === 'permission') { c.request = ev; c.picked = {}; paintAssistant(ev.key); return; }
  if (ev.kind === 'request-closed') { if (c.request?.id === ev.id) { c.request = null; paintAssistant(ev.key); } return; }
  const bot = c.msgs.findLast((m) => m.role === 'bot' && m.streaming);
  if (!bot) return;
  if (ev.type === 'delta') bot.text += ev.text;
  else if (ev.kind === 'say' && !ev.agent) bot.text += `${bot.text ? '\n\n' : ''}${ev.text}`;
  else if (ev.kind === 'tool-result' && bot.proposes) { refreshCard(ev.key); return; }
  else if (ev.kind === 'tool' && !ev.agent && /__propose_bug$/.test(String(ev.tool))) { bot.proposes = true; (bot.steps ??= []).push(`propose_bug: ${ev.text ?? ''}`.slice(0, 200)); refreshCard(ev.key); }
  else if (ev.kind === 'tool' && !ev.agent && ev.tool !== 'AskUserQuestion') (bot.steps ??= []).push(`${String(ev.tool).replace(/^mcp__[^_]+__/, '')}${ev.text ? `: ${ev.text}` : ''}`.slice(0, 200));
  else if (ev.kind === 'task' && ev.state === 'started') (bot.steps ??= []).push(`expert ${ev.agent ?? ''}: ${ev.text ?? ''}`.slice(0, 200));
  else return;
  for (const box of panesOf(ev.key)) {
    const log = box.querySelector('.t-log'); const last = log?.querySelector('.msg.bot:last-of-type');
    if (last) { const stick = !log.dataset.away && log.scrollHeight - log.scrollTop - log.clientHeight < 60; last.outerHTML = botHtml(bot, c.msgs.indexOf(bot)); if (stick) log.scrollTop = log.scrollHeight; }
  }
});

async function confirmYes(key) {
  const c = chatOf(key); const q = c.confirm; if (!q) return;
  const r = tk.ctx.get(key)?.reach ?? {};
  const S = window.lab.studio;
  c.acting = true; paintAssistant(key);
  let res; let how;
  if (q.kind === 'replay') { if (r.pid) { await S.requeue(r.pid, key); res = await S.run(r.pid, key); how = 'started a fresh run'; } else res = { ok: false, error: 'No project has this ticket.' }; }
  else if (r.pid && r.running) { res = await S.send(r.pid, q.text); how = 'sent to the running agent'; }
  else if (r.pid) { res = await S.followUp(r.pid, key, q.text); how = 'continued the run with this'; }
  else { res = await window.lab.sendToCoordinator(q.text); how = 'sent to the coordinator as a note'; }
  c.acting = false; c.confirm = null;
  if (res?.ok) { if (q.text) c.msgs.push({ role: 'sent', text: q.text, how }); c.msgs.push({ role: 'note', text: q.kind === 'replay' ? 'The run started. The Activity tab follows it.' : r.pid && !r.running ? 'The run continues in its own session; the Activity tab follows it. ' + thenWhat(r.may, r.practices) : 'Delivered. It reads it between its steps.' }); }
  else c.msgs.push({ role: 'note', bad: true, text: `Not done: ${res?.error ?? 'that did not work'}` });
  await loadCtx(key);
  if (typeof refreshRunCtl === 'function') refreshRunCtl(key);
  paintAssistant(key);
}

// ── activity ──

const ACT_LINE = { say: ['say', (e) => e.agent ?? 'agent'], note: ['peer', () => 'hand-back'], you: ['you', (e) => (e.system ? 'test lab' : 'you')], tool: ['tool', (e) => (e.tool === 'mcp__achilles__delegate_qa' ? 'delegated' : String(e.tool ?? 'ran').replace(/^mcp__.*__/, ''))], task: ['task', (e) => `${e.agent ?? 'expert'} ${e.state ?? ''}`.trim()], permission: ['peer', () => 'needs you'], question: ['peer', () => 'needs you'], error: ['bad', () => 'error'], peer: ['peer', (e) => e.from ?? 'session'], plugin: ['peer', () => 'achilles'] };
function actEventHtml(e) {
  const f = ACT_LINE[e.kind]; if (!f) return '';
  if (e.kind === 'tool' && !tk.showTools && e.tool !== 'mcp__achilles__delegate_qa' && e.tool !== 'AskUserQuestion') return '';
  if (e.kind === 'task' && e.state === 'progress' && !tk.showTools) return '';
  const [cls, who] = f;
  const text = e.kind === 'question' ? (e.questions ?? []).map((q) => q.question).join(' / ') : e.kind === 'permission' ? `may it run ${e.tool ?? 'a tool'}: ${e.text ?? ''}` : e.kind === 'you' && e.system && !tk.showTools ? 'Started the run with the ticket, environments and accounts.' : e.text ?? '';
  const h = `<span class="who">${esc(who(e))}</span><span class="faint">${esc(e.at ? ago(e.at) : '')}</span>`;
  return e.kind === 'say' || e.kind === 'note' ? `<div class="ev ${cls}">${h}<div class="md">${MD(text)}</div></div>` : `<div class="ev ${cls}">${h}<div class="tx">${lk(text)}</div></div>`;
}
function tabActivity() {
  const a = tk.act; const key = tkey();
  if (a.key !== key) return '<div class="dim">reading this ticket\'s runs…</div>';
  const tools = `<span class="grow"></span><button class="${tk.showTools ? 'on' : ''}" data-tc="tools">${tk.showTools ? 'hide' : 'show'} commands</button>`;
  if (a.pid) {
    const picks = `<div class="filters">${a.runs.map((r, n) => `<button class="${r.id === a.runId ? 'on' : ''}" data-tc="run" data-run="${esc(r.id)}" title="${esc(r.id)}">run ${n + 1}${r.resumedFrom ? ' (continued)' : ''} <span class="faint">${esc(ago(r.startedAt))}${r.verdict ? ` · ${esc(r.verdict)}` : ''}${!r.endedAt && a.live && r.id === a.runId ? ' · now' : ''}</span></button>`).join('')}${tools}</div>`;
    const evs = a.events.map(actEventHtml).join('');
    return `<div class="t-act"><div class="faint">${esc(a.project)} · the runs of ${esc(key)}</div>${picks}<div class="c-log act t-actlog" id="t-actlog">${evs || '<div class="dim">This run has not said anything yet.</div>'}</div></div>`;
  }
  if (a.coordinator) {
    const picks = `<div class="filters"><button class="${a.agent ? '' : 'on'}" data-tc="agent" data-agent="">coordinator</button>${a.experts.map((x) => `<button class="${a.agent === x.agentId ? 'on' : ''}" data-tc="agent" data-agent="${esc(x.agentId)}" title="${esc(x.task ?? '')}">${esc(x.role ?? 'expert')}</button>`).join('')}${tools}</div>`;
    return `<div class="t-act"><div class="faint">The coordinator's work on ${esc(key)}${a.agent ? '' : ' (its messages that name the ticket)'}</div>${picks}<div class="c-log act t-actlog" id="t-actlog">${a.events.map(actEventHtml).join('') || '<div class="dim">Nothing about this ticket in the part of the transcript that was read.</div>'}</div></div>`;
  }
  return `<div class="dim">No run of ${esc(key)} on this computer yet. A project that has the ticket can start one with ▶ above.</div>`;
}
async function refreshTicketActivity() {
  clearTimeout(tk.act.timer);
  const key = tkey(); if (!key || state.tab !== 'activity') return;
  const a = tk.act; const fresh = a.key !== key; if (fresh) Object.assign(a, { key, runId: null, agent: null, events: [] });
  if (!tk.ctx.get(key)) await loadCtx(key);
  const r = tk.ctx.get(key)?.reach;
  if (r?.pid) {
    const st = await window.lab.studio.status(r.pid); const t = st?.tickets?.find((x) => x.key === key);
    a.pid = r.pid; a.project = r.project; a.coordinator = null; a.runs = t?.runs ?? [];
    a.live = st?.active?.key === key; if (a.live) a.runId = st.active.runId; else if (!a.runId || !a.runs.some((x) => x.id === a.runId)) a.runId = a.runs.at(-1)?.id ?? null;
    const ev = a.runId ? await window.lab.studio.events(r.pid, a.runId) : null; a.events = ev?.ok ? ev.events : [];
  } else {
    a.pid = null;
    const tr = await window.lab.loopTranscript(a.agent);
    a.experts = (tr?.experts ?? []).filter((x) => x.ticket === key);
    a.coordinator = !!(tr && !tr.missing && (a.experts.length || tk.ctx.get(key)?.reach?.coordinator));
    a.events = (tr?.events ?? []).filter((e) => a.agent || JSON.stringify(e).includes(key));
  }
  if (tkey() !== key || state.tab !== 'activity') return;
  const log = $('#t-actlog'); const stick = !log || (!log.dataset.away && log.scrollHeight - log.scrollTop - log.clientHeight < 80);
  renderDetail();
  const l2 = $('#t-actlog'); if (l2 && (stick || fresh)) l2.scrollTop = l2.scrollHeight;
  if (!a.pid && a.coordinator) a.timer = setTimeout(refreshTicketActivity, 8000);
}
// a project run's events arrive one by one: the ticket's Activity tab appends the ones of the run it shows
window.lab.studio.onChanged(({ pid, runId, event }) => {
  const a = tk.act;
  if (!event || state.tab !== 'activity' || a.key !== tkey() || pid !== a.pid) return;
  if (runId !== a.runId) { if (!a.runs.some((r) => r.id === runId)) setTimeout(refreshTicketActivity, 300); return; }
  a.events.push(event);
  const log = $('#t-actlog'); const html = actEventHtml(event);
  if (log && html) { const stick = !log.dataset.away && log.scrollHeight - log.scrollTop - log.clientHeight < 80; if (a.events.length === 1) log.innerHTML = ''; log.insertAdjacentHTML('beforeend', html); if (stick) log.scrollTop = log.scrollHeight; }
});

// called by the ticket pane when a tab is chosen
function onTicketTab() {
  const key = tkey(); if (!key) return;
  if (state.tab === 'assistant') { loadCtx(key); const l = paneOf(key)?.querySelector('.t-log'); if (l) l.scrollTop = l.scrollHeight; paneOf(key)?.querySelector('#ticket-in')?.focus(); }
  if (state.tab === 'activity') refreshTicketActivity();
}

document.addEventListener('input', (e) => { if (e.target.id === 'ticket-in' && tkey(e.target)) chatOf(tkey(e.target)).draft = e.target.value; });
document.addEventListener('keydown', (e) => {
  if (e.target.id !== 'ticket-in') return;
  const key = tkey(e.target);
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.stopPropagation(); askTicket(key); }
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); const c = chatOf(key); if (c.confirm) { c.confirm = null; paintAssistant(key); } else e.target.blur(); }
}, true);
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('[data-tc]'); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const key = tkey(b); if (!key) return;
  const c = chatOf(key); const a = b.dataset.tc;
  if (a === 'ask') askTicket(key);
  else if (a === 'hint') askTicket(key, b.textContent);
  else if (a === 'stop') window.lab.ticketStop(key);
  else if (a === 'reset') { await window.lab.ticketReset(key); Object.assign(c, { msgs: [], busy: false, confirm: null }); paintAssistant(key); }
  else if (a === 'send-agent') { const m = c.msgs[Number(b.dataset.i)]; const blocks = [...(m?.text ?? '').matchAll(/```to-agent[^\n]*\n([\s\S]*?)(```|$)/g)].map((x) => x[1].trim()); const text = blocks[Number(b.dataset.j)]; if (text) { c.confirm = { kind: 'message', text }; paintAssistant(key); } }
  else if (a === 'yes') confirmYes(key);
  else if (a === 'coord-edit') { c.editing = b.dataset.id; paintAssistant(key, { stick: false }); }
  else if (a === 'coord-cancel') { const r = await window.lab.relayCancel(b.dataset.id); if (r?.request) tk.relays.set(r.request.id, r.request); c.editing = null; paintAssistant(key, { stick: false }); }
  else if (a === 'coord-console') { if (typeof openChat === 'function') openChat(); }
  else if (a === 'coord-start') { b.disabled = true; const r = await window.lab.loopControl('start'); if (!r.ok) c.msgs.push({ role: 'note', bad: true, text: `The coordinator did not start: ${r.error}` }); await new Promise((res) => setTimeout(res, 1500)); for (const q of await window.lab.relayGet([b.dataset.id])) tk.relays.set(q.id, q); paintAssistant(key, { stick: false }); }
  else if (a === 'coord-send') {
    // the owner confirms with the words in front of them: exactly what the coordinator gets
    const id = b.dataset.id; const q1 = tk.relays.get(id); if (!q1 || q1.state !== 'pending') return;
    const yes = await confirmDialog(`<h3>Send to the coordinator?</h3><blockquote>${esc(q1.userText)}</blockquote><div class="dim">It may start a new run on ${esc(q1.key ?? key)}.</div>`, [['back', 'Back'], ['send', 'Send', 'primary']]);
    if (yes !== 'send' || tk.relays.get(id)?.state !== 'pending') return;
    const edited = undefined;
    const q0 = tk.relays.get(id); if (q0) tk.relays.set(id, { ...q0, state: 'sending' }); c.editing = null; paintAssistant(key, { stick: false });
    const r = await window.lab.relaySend(id, edited);
    if (r?.request) tk.relays.set(id, r.request);
    if (!r?.ok) c.msgs.push({ role: 'note', bad: true, text: `Not sent: ${r?.error ?? 'that did not work'}` });
    paintAssistant(key, { stick: false }); refreshRelays(key);
  }
  else if (a === 'req-allow' || a === 'req-deny') { const q = c.request; if (q) { c.request = null; paintAssistant(key); await window.lab.ticketAnswer(key, q.id, { allow: a === 'req-allow' }); } }
  else if (a === 'req-opt') {
    const q = c.request; if (!q) return;
    const x = q.questions[Number(b.dataset.q)]; c.picked = { ...(c.picked ?? {}), [x.question]: b.dataset.o };
    if (q.questions.every((y) => c.picked[y.question])) { const answers = c.picked; c.request = null; c.picked = {}; paintAssistant(key); await window.lab.ticketAnswer(key, q.id, answers); } else paintAssistant(key);
  }
  else if (a === 'no') { c.confirm = null; paintAssistant(key); }
  else if (a === 'act') {
    const { kind, what, arg } = b.dataset;
    if (kind === 'do' && what === 'replay') { c.confirm = { kind: 'replay', text: '' }; paintAssistant(key); }
    else if (what === 'project') { const r = tk.ctx.get(key)?.reach; if (r?.pid && typeof openProjectTicket === 'function') openProjectTicket(r.pid, key); }
    else if (what === 'evidence') { if (b.closest('#studio')) setPane('evidence'); else { state.tab = 'evidence'; renderDetail(); } }
    else if (what === 'settings') { await openSettings(); if (arg) document.querySelector(`#sheet [data-group="${CSS.escape(arg)}"]`)?.scrollIntoView({ block: 'start' }); }
  }
  else if (a === 'card') { if (b.closest('.t-card[data-card]') && !b.closest('.md')) cardAct(key, b); }
  else if (a === 'tools') { tk.showTools = !tk.showTools; renderDetail(); }
  else if (a === 'run') { tk.act.runId = b.dataset.run; tk.act.events = []; renderDetail(); refreshTicketActivity(); }
  else if (a === 'agent') { tk.act.agent = b.dataset.agent || null; tk.act.events = []; renderDetail(); refreshTicketActivity(); }
});
