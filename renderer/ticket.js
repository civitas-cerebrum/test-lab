/* The ticket's own Activity tab, in the board's ticket pane: what the agents that tested this ticket said and did,
   run by run (a project's runs), or the coordinator's work on it when no project here has the ticket. */
'use strict';

const tk = { ctx: new Map(), act: { key: null, pid: null, project: null, runs: [], runId: null, events: [], live: false, coordinator: null, experts: [], agent: null, timer: null }, showTools: false };
const tkey = () => state.ticket;
// the model's words are text only: no buttons or forms, and no class, id, style or data attribute, so what an agent
// wrote can neither act nor dress up as one of Test Lab's own cards, chips or buttons
const MD_SAFE = { FORBID_TAGS: ['img', 'style', 'form', 'input', 'button', 'iframe'], FORBID_ATTR: ['class', 'id', 'style'], ALLOW_DATA_ATTR: false };
const MD = (t) => window.DOMPurify.sanitize(window.marked.parse(t ?? ''), MD_SAFE);
// which project has the ticket (or whether the coordinator does): read once per ticket
async function loadCtx(key) { const r = await window.lab.ticketContext(key); if (r?.ok) tk.ctx.set(key, r); }

// ── activity ──

const ACT_LINE = { say: ['say', (e) => e.agent ?? 'agent'], note: ['peer', () => 'hand-back'], you: ['you', (e) => (e.system || ownAsk(e) ? 'test lab' : 'you')], tool: ['tool', (e) => (e.tool === 'mcp__achilles__delegate_qa' ? 'delegated' : String(e.tool ?? 'ran').replace(/^mcp__.*__/, ''))], task: ['task', (e) => `${e.agent ?? 'expert'} ${e.state ?? ''}`.trim()], permission: ['peer', () => 'needs you'], question: ['peer', () => 'needs you'], error: ['bad', () => 'error'], peer: ['peer', (e) => e.from ?? 'session'], plugin: ['peer', () => 'achilles'] };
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
    const st = await window.lab.studio.status(r.pid); const t = st?.tickets?.find((x) => x.key === key); if (a.key !== key) return; // another ticket was opened meanwhile
    a.pid = r.pid; a.project = r.project; a.coordinator = null; a.runs = t?.runs ?? [];
    a.live = st?.active?.key === key; if (a.live) a.runId = st.active.runId; else if (!a.runId || !a.runs.some((x) => x.id === a.runId)) a.runId = a.runs.at(-1)?.id ?? null;
    const run = a.runId; const ev = run ? await window.lab.studio.events(r.pid, run) : null; if (a.key !== key || a.runId !== run) return; a.events = ev?.ok ? ev.events : [];
  } else {
    a.pid = null;
    const agent = a.agent; const tr = await window.lab.loopTranscript(agent); if (a.key !== key || a.agent !== agent) return;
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
  if (state.tab === 'activity') refreshTicketActivity();
}

document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-tc]'); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const a = b.dataset.tc;
  if (a === 'tools') { tk.showTools = !tk.showTools; renderDetail(); }
  else if (a === 'run') { tk.act.runId = b.dataset.run; tk.act.events = []; renderDetail(); refreshTicketActivity(); }
  else if (a === 'agent') { tk.act.agent = b.dataset.agent || null; tk.act.events = []; renderDetail(); refreshTicketActivity(); }
});
