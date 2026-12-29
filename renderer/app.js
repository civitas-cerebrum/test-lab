/* Test Lab window. Everything shown comes from files on disk and is treated as untrusted text:
   every value goes through esc(), markdown through DOMPurify. */
'use strict';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fileUrl = (p) => `lab://file/?p=${encodeURIComponent(p)}`;

const state = {
  model: null, view: 'list', status: 'all', lane: null, query: '', sel: null, showUnrouted: false, expanded: new Set(),
  ticket: null, hit: null, tab: 'overview', detail: null, detailSig: '', kind: 'all',
  open: new Set(), lazy: {}, lists: {}, viewer: null, showWorking: false, stepInfo: {}, stepsCache: new Map(), onboarded: false,
};
const TABS = ['overview', 'scenarios', 'evidence', 'bugs', 'docs', 'posts', 'activity'];

// ---------- formatting ----------
function ago(iso) {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 90) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m ago`;
  const d = Math.floor(h / 24);
  return d < 14 ? `${d}d ago` : new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
const minutesSince = (iso) => (iso ? (Date.now() - Date.parse(iso)) / 60000 : Infinity);
const when = (iso) => (iso && !Number.isNaN(Date.parse(iso)) ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const bytes = (n) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n > 1e3 ? `${Math.round(n / 1e3)} kB` : `${n} B`);
const lane = (id) => state.model.lanes.find((l) => l.id === id) ?? { id, name: id };
// a lane's stage number as shown: the stored ids 3-pr and 3-trunk both read 3 (their names tell them apart)
const laneTag = (id) => String(id).replace(/^3-(pr|trunk)$/, '3');
const laneChip = (id, predicted) => `<span class="chip lane" data-lane="${esc(id)}" title="${esc(lane(id).hint ?? '')}">${esc(id.length <= 7 && id !== 'adhoc' && id !== 'unrouted' ? `${laneTag(id)} · ` : '')}${esc(lane(id).name)}${predicted ? ' ?' : ''}</span>`;

function glyph(it) {
  if (it.status === 'active') return { cls: 'active', ch: '●', label: 'in progress' };
  if (it.status === 'upcoming') return it.likely ? { cls: 'upcoming', ch: '◇', label: 'queued' } : { cls: 'idle', ch: '·', label: 'no stage predicted' };
  const o = it.outcome;
  if (o === 'pass' || o === 'done') return { cls: 'pass', ch: '✓', label: o === 'pass' ? 'pass' : 'done' };
  if (o === 'fail') return { cls: 'fail', ch: '✗', label: 'fail' };
  if (o === 'done_with_concerns') return { cls: 'warn', ch: '✓', label: 'done, concerns' };
  if (o === 'blocked') return { cls: 'warn', ch: '⊘', label: 'blocked' };
  if (o === 'needs_context') return { cls: 'warn', ch: '?', label: 'needs context' };
  if (o === 'unfinished') return { cls: 'idle', ch: '◌', label: 'no hand-back' };
  return { cls: 'idle', ch: '•', label: o ?? '' };
}
const stepGlyph = { done: ['pass', '✓'], active: ['active', '●'], pending: ['idle', '○'], skipped: ['idle', '⊘'], blocked: ['warn', '⊘'], other: ['warn', '◐'] };
const bar = (done, total) => `<span class="bar" title="${done} of ${total} steps done">${Array.from({ length: Math.min(total, 14) }, (_, i) => `<i class="${i < done ? 'on' : ''}"></i>`).join('')}</span>`;

// ---------- filtering ----------
function matchesQuery(it) {
  const q = state.query.trim().toLowerCase();
  if (!q) return true;
  return [it.ticket, it.subtask, it.title, it.ticketTitle, it.runId, it.outcome, lane(it.lane).name].some((v) => v && String(v).toLowerCase().includes(q));
}
function visible({ ignoreStatus = false, ignoreLane = false } = {}) {
  return state.model.items.filter((it) => (ignoreStatus || state.status === 'all' || it.status === state.status)
    && (ignoreLane || !state.lane || it.lane === state.lane) && matchesQuery(it));
}

// ---------- top and side ----------
function renderLoop() {
  if (!$('#loop')) return; // the old board bar is retired
  const { loop, error } = state.model;
  if (error) { $('#loop').innerHTML = `<span class="warn">${esc(error)}</span>`; return; }
  const parts = [];
  if (loop.current) {
    const quiet = minutesSince(loop.current.activityAt) > 30;
    parts.push(`<span><span class="g active">●</span><b>${esc(loop.current.subtask ?? loop.current.ticket)}</b> in ${esc(lane(loop.current.lane).name)} · <span class="${quiet ? 'warn' : ''}">${quiet ? 'quiet since' : 'active'} ${esc(ago(loop.current.activityAt))}</span></span>`);
  } else parts.push('<span><span class="g idle">○</span>nothing in flight</span>');
  // the coordinator: ready (waits for you, picks up no ticket) or watching Jira
  const ch = typeof chat !== 'undefined' ? chat.health : null;
  if (ch?.coordinator && ['ready', 'idle', 'working', 'stale', 'needs-you'].includes(ch.status) && !ch.product) parts.push(`<span id="loop-mode" title="${esc(ch.reason ?? '')}">coordinator ${ch.status === 'ready' ? 'ready · watcher off' : ch.mode === 'watching' ? 'watching Jira' : esc(ch.label ?? '')}</span>`);
  parts.push(`<span><b>${loop.queued ?? 0}</b> events queued</span>`);
  const stale = minutesSince(loop.lastPoll) > 45;
  parts.push(`<span class="${stale ? 'warn' : ''}">${loop.lastPoll ? `${stale ? 'no poll since' : 'polled'} ${esc(ago(loop.lastPoll))}` : 'never polled'}</span>`);
  $('#loop').innerHTML = parts.join('<span class="faint">│</span>');
}

function renderSide() {
  const all = visible({ ignoreStatus: true, ignoreLane: true });
  const count = (f) => all.filter(f).length;
  const row = (attr, val, label, n, on, g = '') => `<button class="side-row ${on ? 'on' : ''}" ${attr}="${esc(val)}">${g}<span>${esc(label)}</span><span class="n">${n}</span></button>`;
  const inStatus = (it) => state.status === 'all' || it.status === state.status;
  const inLane = (it) => !state.lane || it.lane === state.lane;
  let html = '<div class="side-h">STATUS</div>';
  html += row('data-status', 'all', 'All work', count(inLane), state.status === 'all', '<span class="g idle">∗</span>');
  html += row('data-status', 'active', 'In progress', count((i) => i.status === 'active' && inLane(i)), state.status === 'active', '<span class="g active">●</span>');
  html += row('data-status', 'upcoming', 'Upcoming', count((i) => i.status === 'upcoming' && inLane(i)), state.status === 'upcoming', '<span class="g upcoming">◇</span>');
  html += row('data-status', 'done', 'Done', count((i) => i.status === 'done' && inLane(i)), state.status === 'done', '<span class="g pass">✓</span>');
  html += '<div class="side-h">LANES</div>';
  html += row('data-lane', '', 'Every lane', count(inStatus), !state.lane, '<span class="g idle">∗</span>');
  for (const l of state.model.lanes) {
    const n = count((i) => i.lane === l.id && inStatus(i));
    html += `<button class="side-row ${state.lane === l.id ? 'on' : ''}" data-lane="${esc(l.id)}" title="${esc(l.hint)}"><span class="chip lane" data-lane="${esc(l.id)}">${esc(l.id.length <= 7 && !['adhoc', 'unrouted'].includes(l.id) ? laneTag(l.id) : '~')}</span><span>${esc(l.name)}</span><span class="n">${n}</span></button>`;
  }
  const t = Object.values(state.model.tickets);
  html += '<div class="side-h">TOTALS</div>';
  html += `<div class="side-note">${t.filter((x) => x.hasState).length} tickets touched<br>${t.reduce((a, x) => a + x.defects.bug, 0)} bugs confirmed<br>${t.reduce((a, x) => a + x.filed.total, 0)} issues filed, ${t.reduce((a, x) => a + x.filed.fixed, 0)} re-tested as fixed<br>${t.filter((x) => x.signedOff).length} signed off</div>`;
  html += '<div class="side-note">Upcoming lanes marked ? are predicted from local files; the loop decides with live Jira and GitHub.</div>';
  if ($('#side')) $('#side').innerHTML = html;
}

// ---------- list and board ----------
// A ticket key that opens the ticket in Jira. Clicking anywhere else on a row still opens it in Test Lab.
function jiraUrl(key) { return state.model?.jiraSite && /^[A-Z][A-Z0-9]+-\d+$/.test(key ?? '') ? `https://${state.model.jiraSite}/browse/${key}` : null; }
function keyLink(key, tag = 'b') {
  const url = jiraUrl(key);
  return url ? `<${tag} class="jira" data-ext="${esc(url)}" title="Open ${esc(key)} in Jira">${esc(key)}</${tag}>` : `<${tag}>${esc(key)}</${tag}>`;
}
// Escaped text in which every ticket key opens that ticket in Jira. A defect id such as ABC-1-D2 is not a ticket.
function lk(text) {
  const out = esc(text);
  if (!state.model?.jiraSite) return out;
  return out.replace(/\b[A-Z][A-Z0-9]+-\d+\b(?!-D\d)/g, (key) => `<span class="jira" data-ext="${esc(jiraUrl(key))}" title="Open ${key} in Jira">${key}</span>`);
}
function itemKeys(it) {
  return it.subtask ? `${keyLink(it.subtask)} <span class="faint">‹ ${keyLink(it.ticket, 'span')}</span>` : keyLink(it.ticket);
}
function itemMeta(it) {
  const g = glyph(it);
  if (it.status === 'active') {
    const quiet = minutesSince(it.activityAt) > 30;
    return `${it.run ? `${bar(it.run.done, it.run.total)} <span>${it.run.done}/${it.run.total}</span>` : ''}<span class="${quiet ? 'g warn' : ''}" style="width:auto">${quiet ? 'quiet since' : 'active'} ${esc(ago(it.activityAt))}</span>`;
  }
  if (it.status === 'upcoming') return `${it.elsewhere ? `<span class="chip">${esc(it.elsewhere)} machine</span>` : ''}<span>${esc(it.event?.status ?? it.event?.kind ?? '')}</span><span class="faint">queued ${esc(ago(it.at))}</span>`;
  return `<span class="g ${g.cls}" style="width:auto">${esc(g.label)}</span><span class="faint">${esc(ago(it.at))}</span>`;
}
function rowHtml(it) {
  const g = glyph(it);
  const need = it.status === 'active' && (state.waiting ?? []).includes(it.id);
  const title = it.title ?? (it.status === 'upcoming' && it.why ? it.why : null);
  return `<div class="row ${need ? 'needs-action' : ''} ${state.sel === it.id ? 'sel' : ''} ${state.hit === it.id ? 'open' : ''} ${it.status === 'upcoming' && !it.likely ? 'unlikely' : ''}" data-item="${esc(it.id)}">
    ${need ? '<span class="g need-sign" title="needs you">⚠</span>' : `<span class="g ${g.cls}" title="${esc(g.label)}">${g.ch}</span>`}
    <span>${laneChip(it.lane, it.predicted && it.likely)}</span>
    <span class="keys">${itemKeys(it)}</span>
    <span class="title ${title ? '' : 'none'}" title="${esc(title ?? '')}">${it.titleInherited ? '<span class="faint">parent: </span>' : ''}${esc(title ?? 'no title yet')}</span>
    <span class="meta">${need ? '<button class="need-badge" data-act="health" title="Open it to answer">needs you</button>' : ''}${it.earlierRuns ? `<span class="faint" title="Earlier runs of this ticket are folded into this row; the ticket's page lists them">+${it.earlierRuns} earlier</span> ` : ''}${itemMeta(it)}</span>
  </div>`;
}

function renderList() {
  const items = visible();
  const groups = [['active', 'IN PROGRESS'], ['upcoming', 'UPCOMING'], ['done', 'DONE']];
  let html = '';
  for (const [status, label] of groups) {
    let rows = items.filter((i) => i.status === status);
    if (!rows.length) continue;
    let tail = '';
    if (status === 'upcoming' && !state.showUnrouted && state.lane !== 'unrouted' && !state.query) {
      const hidden = rows.filter((i) => !i.likely).length;
      rows = rows.filter((i) => i.likely);
      if (hidden) tail = `<button class="more" data-act="unrouted">▸ ${hidden} more queued events the loop will most likely skip (no stage for their status)</button>`;
    } else if (status === 'upcoming' && state.showUnrouted) tail = '<button class="more" data-act="unrouted">▾ hide the events with no stage predicted</button>';
    html += `<div class="group-h"><b>${label}</b><span>${rows.length}</span></div>${rows.map(rowHtml).join('')}${tail}`;
  }
  return html || '<div class="empty">Nothing matches these filters.</div>';
}

function cardHtml(it) {
  const g = glyph(it);
  return `<div class="card ${it.status === 'done' ? g.cls : it.status} ${state.sel === it.id ? 'sel' : ''}" data-item="${esc(it.id)}">
    <div><span class="g ${g.cls}">${g.ch}</span>${itemKeys(it)}</div>
    <div class="t">${it.titleInherited ? '<span class="faint">parent: </span>' : ''}${esc(it.title ?? it.why ?? '')}</div>
    <div class="m">${it.status === 'active' && it.run ? bar(it.run.done, it.run.total) : ''}<span>${esc(it.status === 'done' ? g.label : it.status === 'active' ? 'active' : `${it.event?.status ?? 'queued'}${it.elsewhere ? ` · ${it.elsewhere} machine` : ''}`)}</span><span class="grow"></span><span>${esc(ago(it.status === 'active' ? it.activityAt : it.at))}</span></div>
  </div>`;
}
function renderBoard() {
  const items = visible({ ignoreLane: true });
  const lanes = state.model.lanes.filter((l) => l.id !== 'unrouted' || state.showUnrouted || state.lane === 'unrouted');
  const cols = lanes.map((l) => {
    const mine = items.filter((i) => i.lane === l.id);
    const part = (status, label) => {
      const rows = mine.filter((i) => i.status === status);
      if (!rows.length) return '';
      const key = `${l.id}:${status}`;
      const cap = state.expanded.has(key) ? rows.length : 10;
      return `<div class="col-sub">${label} · ${rows.length}</div>${rows.slice(0, cap).map(cardHtml).join('')}${rows.length > cap ? `<button class="more" style="margin:2px" data-act="expand" data-key="${esc(key)}">▸ ${rows.length - cap} more</button>` : ''}`;
    };
    return `<section class="col"><div class="col-h">${laneChip(l.id)}<span class="grow"></span><span class="faint">${mine.length}</span></div>
      <div class="col-body">${part('active', 'IN PROGRESS') + part('upcoming', 'UPCOMING') + part('done', 'DONE') || '<span class="faint">empty</span>'}</div></section>`;
  });
  return `<div class="board">${cols.join('')}</div>`;
}

// The Loop: read-only. Every lane with its hint and count, its tickets (keys open the ticket page) and one "this
// week" line. j/k move between keys, Enter opens; the board and its list are gone (step 12).
// the projects of its Jira project, the chosen one first
function loopOwners(key) { const k = String(key ?? '').split('-')[0]; return (studio.data?.projects ?? []).filter((p) => p.jira?.projectKey === k).sort((a, b) => Number(b.id === studio.pid) - Number(a.id === studio.pid)); }
// The loop tests tickets that no pickup query found: only a project that has the ticket in its list has a page for it.
// Any other opens read-only, and the chosen project stays.
async function openLoopTicket(item) { // an item of the model, or its id
  const it = typeof item === 'string' ? state.model.items.find((i) => i.id === item) : item; if (!it) return;
  const owners = loopOwners(it.ticket); const ask = studio.opening = {};
  for (const p of owners) { const r = await S().status(p.id).catch(() => null); if (studio.opening !== ask) return; if (r?.ok && r.tickets.some((t) => t.key === it.ticket)) return openProjectTicket(p.id, it.ticket); }
  openForeignTicket(it, owners[0] ?? null);
}
function renderLanes() {
  const items = visible({ ignoreLane: true });
  const week = Date.now() - 7 * 864e5; const recent = (i) => !i.at || Date.parse(i.at) >= week;
  const n = (st) => items.filter((i) => i.status === st && (st !== 'done' || recent(i))).length;
  const lanes = state.model.lanes.filter((l) => l.id !== 'unrouted');
  const row = (it) => `<div class="lane-t ${state.sel === it.id ? 'on' : ''}"><span class="g ${glyph(it).cls}">${glyph(it).ch}</span><button type="button" class="link-btn ${state.sel === it.id ? 'sel' : ''}" data-item="${esc(it.id)}" data-open-key="${esc(it.ticket)}">${esc(it.ticket)}</button> <span class="t">${esc(it.title ?? it.why ?? '')}</span> <span class="faint">${esc(it.status === 'active' ? 'in progress' : it.status === 'done' ? glyph(it).label : 'waiting')}</span></div>`;
  return `<div class="lanes-v"><div class="week">This week: ${n('done')} done · ${n('active')} in progress · ${n('upcoming')} waiting</div>
    ${lanes.map((l) => { const mine = items.filter((i) => i.lane === l.id); return `<section class="lane-v ${state.lane === l.id ? 'on' : ''}" data-lane="${esc(l.id)}"><div class="lane-h"><span class="chip lane" data-lane="${esc(l.id)}">${esc(laneTag(l.id))}</span><b class="lane-name">${esc(l.name)}</b><span class="lane-hint dim">${esc(l.hint ?? '')}</span><span class="grow"></span><span class="lane-n faint">${mine.length}</span></div>${mine.map(row).join('')}</section>`; }).join('')}</div>`;
}
function renderMain() {
  const main = $('#main'); if (!main) return; // the old lanes board is retired (the Loop page replaced it)
  if (state.model.error) {
    main.innerHTML = `<div class="empty"><p>${esc(state.model.error)}</p><p>Point Test Lab at the checkout your QA loop works in:</p><pre>${esc(state.model.settings.configPath)}\n{ "workspace": "/path/to/test-automation", "roots": [] }</pre></div>`;
    return;
  }
  const top = main.scrollTop;
  const left = main.scrollLeft;
  main.innerHTML = renderLanes();
  if (state.lane) main.querySelector(`.lane-v[data-lane="${CSS.escape(state.lane)}"]`)?.scrollIntoView({ block: 'nearest' }); // the ticket's lane link lands here
  main.scrollTop = top; main.scrollLeft = left;
}

// ---------- detail ----------
function det(key, cls, summary, inner, openByDefault = false) {
  state.lazy[key] = inner;
  if (openByDefault && !state.open.has(`!${key}`)) state.open.add(key);
  const open = state.open.has(key);
  return `<details class="${cls}" data-k="${esc(key)}" ${open ? 'open' : ''}><summary>${summary}</summary><div class="inner">${open ? inner() : ''}</div></details>`;
}
function mediaList(key, files) { state.lists[key] = files; return key; }
function tile(listKey, i, f) {
  if (f.kind === 'image') return `<button type="button" class="tile" data-list="${esc(listKey)}" data-i="${i}" title="${esc(f.rel ?? f.name)}"><img loading="lazy" decoding="async" src="${esc(fileUrl(f.path))}" alt=""><div class="cap">${esc(f.name)}</div></button>`;
  return `<button type="button" class="tile video" data-list="${esc(listKey)}" data-i="${i}" title="${esc(f.rel ?? f.name)}"><div class="ph" aria-hidden="true">▶</div><div class="cap">${esc(f.name)} · ${bytes(f.size)}</div></button>`;
}
// a picture that cannot be read (empty, cut short, not an image) becomes a file tile: the file glyph and its name,
// never the browser's broken-image icon; it still opens in the viewer
// (a video that cannot be played says so in the viewer too, with the two ways to it: a good one can be of a kind this window does not know)
document.addEventListener('error', (e) => {
  const film = e.target; if (film?.tagName === 'VIDEO' && film.closest('.v-body')) { const f = state.viewer?.list[state.viewer.i]; if (!f) return; const no = document.createElement('div'); no.id = 'no-film'; no.className = 'dim'; no.style.textAlign = 'center'; no.innerHTML = `<span role="status">This video cannot be played here: it is damaged, empty or of a kind Test Lab does not play. Another program may play it.</span><br><br><button class="btn" data-openpath="${esc(f.path)}">open externally</button> <button class="btn" data-reveal="${esc(f.path)}">reveal in folder</button>`; const had = document.activeElement === film; film.replaceWith(no); if (had) no.querySelector('button').focus(); return; }
  const img = e.target; if (img?.tagName !== 'IMG') return; if (img.closest('.v-body')) { const no = document.createElement('div'); no.className = 'dim'; no.setAttribute('role', 'status'); no.style.padding = '16px'; no.textContent = 'This file cannot be shown as a picture: it is empty, damaged or not a picture. "open externally" opens it in another program.'; img.replaceWith(no); return; }
  const t = img.closest('.tile'); if (!t || t.classList.contains('broken')) return;
  // (not while the button is down on it: with the pressed picture gone the browser sends no click, and the preview stays shut)
  const swap = () => { if (redrawLater(img, swap)) return; if (!img.isConnected) return;
    t.classList.add('broken'); t.title = `${t.title} (cannot be shown as a picture)`;
    const ph = document.createElement('div'); ph.className = 'ph'; ph.setAttribute('aria-hidden', 'true'); ph.textContent = KIND_ICON.file; img.replaceWith(ph); };
  swap();
}, true);
const KIND_ICON = { video: '▶', image: '▣', doc: '¶', text: '≡', file: '◫', missing: '∅' };
function fileRow(listKey, i, f) {
  if (!f.path) return `<div class="frow faint"><span class="g">∅</span><span class="nm" style="cursor:default" title="${esc(f.ref)}">${esc(f.name)} (not on disk)</span><span></span><span></span></div>`;
  return `<div class="frow"><span class="g idle">${KIND_ICON[f.kind] ?? '◫'}</span><button type="button" class="nm" data-list="${esc(listKey)}" data-i="${i}" title="${esc(f.path)}">${esc(f.rel ?? f.name)}</button><span class="faint">${f.size != null ? bytes(f.size) : ''}</span><button class="btn" data-reveal="${esc(f.path)}">reveal</button></div>`;
}
function filesBlock(listKey, files, cap = 400) {
  mediaList(listKey, files);
  const shown = files.slice(0, state.expanded.has(listKey) ? files.length : cap);
  const media = shown.map((f, i) => [f, i]).filter(([f]) => f.kind === 'image' || f.kind === 'video');
  const rest = shown.map((f, i) => [f, i]).filter(([f]) => f.kind !== 'image' && f.kind !== 'video');
  return `${media.length ? `<div class="grid">${media.map(([f, i]) => tile(listKey, i, f)).join('')}</div>` : ''}
    ${rest.length ? `<div class="flist">${rest.map(([f, i]) => fileRow(listKey, i, f)).join('')}</div>` : ''}
    ${files.length > shown.length ? `<button class="more" style="margin-left:0" data-act="expand" data-key="${esc(listKey)}">▸ show all ${files.length} files</button>` : ''}`;
}

function runBox(r, live) {
  const steps = r.stages.map((s) => {
    const [cls, ch] = stepGlyph[s.state] ?? stepGlyph.other;
    return `<li><span class="g ${cls}">${ch}</span><div>${esc(s.name)}${s.note ? `<div class="note">${esc(s.note)}</div>` : ''}</div></li>`;
  }).join('');
  const done = r.stages.filter((s) => s.state === 'done').length;
  const head = `<span class="g ${live ? 'active' : r.ended ? 'pass' : 'idle'}">${live ? '●' : r.ended ? '✓' : '◌'}</span><b>${esc(r.id)}</b> <span class="dim">${esc(when(r.startedAt))}</span> ${r.stages.length ? bar(done, r.stages.length) : ''} <span class="chip ${r.ended === 'BLOCKED' || r.ended === 'NEEDS_CONTEXT' ? 'warn' : r.ended ? 'ok' : ''}">${esc(live ? 'running' : r.ended ?? 'no hand-back')}</span>`;
  const inner = () => `<dl class="kv" style="margin:8px 0 0">
      <dt>task</dt><dd>${esc(r.task)}</dd>
      ${r.workflow ? `<dt>workflow</dt><dd>${esc(r.workflow)}</dd>` : ''}
      ${r.prs.length ? `<dt>pull requests</dt><dd>${r.prs.map((p) => { const m = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(p); return m ? `<a data-ext="https://github.com/${esc(m[1])}/pull/${esc(m[2])}">${esc(p)}</a>` : esc(p); }).join(', ')}</dd>` : ''}
      <dt>last activity</dt><dd>${esc(when(r.activityAt))} (${esc(ago(r.activityAt))})</dd>
      ${(r.experts ?? []).length ? `<dt>working now</dt><dd>${r.experts.map((x) => `${esc(x.role)} <b>${esc(x.slug)}</b> <span class="dim">since ${esc(ago(x.since))}${x.lastAt ? ` · active ${esc(ago(x.lastAt))}` : ''}</span>`).join('<br>')}</dd>` : ''}
      <dt>folder</dt><dd><a data-reveal="${esc(r.dir)}" class="path">${esc(r.dir)}</a></dd>
    </dl>
    ${steps ? `<ul class="steps">${steps}</ul>` : ''}
    ${r.rulings.length ? `<div class="sec" style="margin-top:12px">RULINGS</div>${r.rulings.map((x) => `<p class="dim" style="margin:0 0 6px">${esc(x)}</p>`).join('')}` : ''}`;
  return det(`run:${r.id}`, `box ${live ? 'live' : ''}`, head, inner, live);
}

// A subtask's row opens its parent's panel (the testing history and evidence live there), focused on the subtask.
function focusSub(d) {
  const hit = state.model.items.find((i) => i.id === state.hit);
  return hit && hit.ticket === d.key && hit.subtask && hit.subtask !== d.key ? { key: hit.subtask, hit, tk: state.model.tickets[hit.subtask] ?? null } : null;
}
function subFocusHtml(d, f) {
  const rows = state.model.items.filter((i) => i.subtask === f.key).sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));
  const label = (i) => (i.status === 'upcoming' ? `queued ${ago(i.at)}${i.why ? ` · ${i.why}` : ''}` : i.status === 'active' ? `in progress since ${ago(i.at)}` : `${glyph(i).label} · ${ago(i.at)}`);
  return `<div class="sec">THIS SUBTASK</div><div class="box sub-focus">
      ${rows.map((i) => `<div class="sf-row">${laneChip(i.lane, i.predicted && i.likely)} <span class="g ${glyph(i).cls}">${glyph(i).ch}</span> <span>${esc(label(i))}</span></div>`).join('') || '<div class="dim">Nothing recorded for this subtask yet.</div>'}
      <div class="dim" style="margin-top:8px">The rest of this panel is the parent, ${keyLink(d.key, 'span')}: the testing history, scenarios and evidence are kept there. <button class="more" style="margin-left:0" data-act="parent-only">show ${esc(d.key)} alone</button></div>
    </div>`;
}
function tabOverview(d) {
  const tk = d.ticket;
  const focus = focusSub(d);
  const liveItems = state.model.items.filter((i) => i.ticket === d.key && i.status === 'active');
  const liveRuns = new Set(liveItems.map((i) => i.runId));
  let html = focus ? subFocusHtml(d, focus) : '';
  if (liveItems.length) {
    html += '<div class="sec">IN PROGRESS NOW</div>';
    for (const it of liveItems) {
      const r = d.runs.find((x) => x.id === it.runId);
      html += `<div style="margin-bottom:6px">${laneChip(it.lane)} ${itemKeys(it)} <span class="dim">claimed ${lk(ago(it.at))}</span></div>`;
      html += r ? runBox(r, true) : '<div class="box dim">The stage is claimed; no run folder has appeared for it yet.</div>';
    }
  }
  const queued = state.model.items.filter((i) => i.ticket === d.key && i.status === 'upcoming');
  if (queued.length) {
    html += `<div class="sec">UPCOMING</div><div class="box">${queued.map((it) => `<div class="tl"><span class="g ${glyph(it).cls}">${glyph(it).ch}</span>${laneChip(it.lane, it.likely)}<span>${lk(it.subtask ?? it.ticket)}</span><span class="dim">${lk(it.likely ? `${it.event?.status ?? it.event?.kind ?? 'event'}, predicted lane` : it.why ?? '')}</span><span class="faint">${lk(ago(it.at))}</span></div>`).join('')}</div>`;
  }
  html += '<div class="sec">STAGE HISTORY</div>';
  if (d.stages.length || d.blocked.count) {
    html += `<div class="box">${[...d.stages].reverse().map((s) => {
      const g = glyph({ status: 'done', outcome: s.outcome });
      const hit = state.hit && state.model.items.find((i) => i.id === state.hit && i.runId && i.runId === s.runId && i.lane === String(s.stage));
      return `<div class="tl ${hit ? 'hit' : ''}"><span class="g ${g.cls}">${g.ch}</span>${laneChip(String(s.stage))}<span>${lk(s.subtask ?? d.key)}</span><span class="dim">${lk(g.label)}${s.env ? ` on ${lk(s.env)}` : ''}${s.runId ? ` · ${lk(s.runId)}` : ''}</span><span class="faint">${lk(when(s.at))}</span></div>`;
    }).join('')}
    ${d.blocked.count ? `<div class="faint" style="margin-top:4px">⊘ ${d.blocked.count} attempts ended blocked before a run started (last ${lk(when(d.blocked.last))}); the loop counts those as not run.</div>` : ''}</div>`;
  } else html += '<div class="box dim">No pipeline stage is recorded for this ticket.</div>';
  for (const m of d.moves) html += `<div class="box"><span class="g pass">✓</span>Signed off: <b>${lk(m.from)} → ${lk(m.to)}</b> <span class="dim">by run ${lk(m.run)} · receipt ${lk(m.receipt)} · ${lk(when(m.at))}</span></div>`;
  if (tk.subtasks.length) {
    html += `<div class="sec">SUBTASKS</div><div class="box"><table class="t">${tk.subtasks.map((s) => `<tr><td style="white-space:nowrap">${tk.url ? `<a data-ext="${esc(tk.url.replace(d.key, s))}">${lk(s)}</a>` : esc(s)}</td><td>${lk(tk.subtaskTitles[s] ?? '')}</td><td class="dim" style="white-space:nowrap">${lk(tk.subtaskStatus[s] ?? '')}</td><td>${d.reworks.find((r) => r.key === s)?.state === 'fixed' ? '<span class="chip ok">fixed</span>' : ''}</td></tr>`).join('')}</table></div>`;
  }
  const rest = d.runs.filter((r) => !liveRuns.has(r.id));
  if (rest.length) html += `<div class="sec">RUNS · ${rest.length}</div>${rest.map((r) => runBox(r, false)).join('')}`;
  return html;
}

function resultGlyph(r) {
  if (r.status === 'skipped') return ['idle', '⊘', 'skipped'];
  if (r.expected && r.status !== r.expected) return ['fail', '✗', `${r.status}, expected ${r.expected}`];
  if (r.status === 'failed') return ['warn', '✗', 'failed as expected (known bug)'];
  if (r.status === 'passed') return ['pass', '✓', 'passed'];
  return ['idle', '•', r.status];
}
// What the tester does and checks, in plain language: the steps the composing stage wrote with the test, or, for a
// test written before it did, the steps read from the spec's step captions (labelled so).
function scenarioSteps(s) {
  const steps = s.steps?.length ? `<ol class="scn-steps">${s.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>${s.stepsFrom === 'derived' ? '<div class="faint">Derived from the step captions in the spec; the steps were not recorded when the test was written.</div>' : ''}`
    : '<span class="dim">Steps not recorded.</span>';
  return `<dt>steps</dt><dd>${steps}</dd><dt>expected</dt><dd>${s.expected ? esc(s.expected) : '<span class="dim">Expected result not recorded.</span>'}</dd>`;
}
function tabScenarios(d) {
  const sep = state.model.platform === 'win32' ? '\\' : '/';
  let html = '';
  if (d.criteria.length) {
    html += `<div class="sec">ACCEPTANCE CRITERIA · ${esc(d.verification.key)}</div><div class="box"><table class="t">${d.criteria.map((c) => {
      const cls = c.verdict === 'pass' ? 'pass' : c.verdict === 'fail' ? 'fail' : c.verdict === 'note' ? '' : 'warn';
      return `<tr><td style="white-space:nowrap"><b>${esc(c.id)}</b></td><td><span class="chip ${cls}">${esc(c.verdict)}</span></td><td>${esc(c.text)}</td></tr>`;
    }).join('')}</table></div>`;
    if (d.verification.coverageGaps.length) html += `<div class="sec">COVERAGE GAPS</div><div class="box">${d.verification.coverageGaps.map((g) => `<div><span class="g warn">△</span>${esc(g)}</div>`).join('')}</div>`;
  }
  html += `<div class="sec">TEST SCENARIOS · ${d.scenarios.length}</div>`;
  if (!d.scenarios.length) return `${html}<div class="box dim">No spec file or recorded test result names this ticket.</div>`;
  html += d.scenarios.map((s) => {
    const last = s.results?.[0];
    const [cls, ch, label] = last ? resultGlyph(last) : ['idle', '○', 'no recorded result'];
    const summary = `<span class="g ${cls}" title="${esc(label)}">${ch}</span><b>${esc(s.id)}</b><span>${esc(s.title ?? s.oracle ?? '')}</span><span class="dim">${s.tags.map((t) => `<span class="chip">${esc(t)}</span>`).join(' ')} ${s.results ? `${s.results.length} run${s.results.length > 1 ? 's' : ''}` : ''}</span>`;
    const inner = () => `<dl class="kv">
        ${scenarioSteps(s)}
        ${s.oracle ? `<dt>checks</dt><dd>${esc(s.oracle)}</dd>` : ''}
        ${s.note ? `<dt>source</dt><dd>${esc(s.note)}</dd>` : ''}
        ${s.spec ? `<dt>spec</dt><dd><button type="button" class="link-btn path" data-view-path="${esc(s.specPath)}">${esc(s.spec)}</button></dd>` : ''}
      </dl>
      ${(s.results ?? []).map((r, i) => {
        const [c2, g2, l2] = resultGlyph(r);
        const files = d.files.filter((f) => f.path.startsWith(r.dir + sep)).map((f) => ({ ...f, rel: f.path.slice(r.dir.length + 1) }));
        state.stepInfo[r.dir] = r;
        const steps = `<div class="stepsbox" data-steps="${esc(r.dir)}" ${i === 0 ? 'data-auto' : ''}>${i === 0 ? '<span class="dim">reading the steps…</span>' : '<button class="btn" data-act="steps">show the steps of this run</button>'}</div>`;
        return `<div class="res"><span class="g ${c2}">${g2}</span><b>${i === 0 ? 'Latest run' : 'Earlier run'}</b><span>${esc(l2)}</span><span class="dim">${r.durationMs != null ? `${(r.durationMs / 1000).toFixed(1)}s` : ''}</span><span class="dim">${esc(when(r.at))}</span><span class="faint">${esc(r.bundle)}</span></div>${steps}${det(`scnfiles:${s.id}:${i}`, 'plain', `<span class="dim">Evidence of this run · ${files.length} files</span>`, () => filesBlock(`scn:${s.id}:${i}`, files, 60), i === 0 && files.length <= 40)}`;
      }).join('') || '<div class="dim">Written in the spec; no result bundle found for it.</div>'}`;
    return det(`scn:${s.id}`, 'scn', summary, inner);
  }).join('');
  return html;
}

// The steps a test really executed, from its trace: green checks, or the step it failed at.
function stepsHtml(steps, r, dir) {
  const failed = r && r.status !== 'passed' && r.status !== 'skipped';
  const known = failed && r.expected === 'failed'; // a test marked to fail: it documents a known bug
  const surprise = r && r.status === 'passed' && r.expected === 'failed';
  const firstLine = (t) => String(t ?? '').split('\n')[0].replace(/^Error:\s*/, '').trim();
  const errorBlock = (text) => `<pre class="err">${esc(text)}</pre>`;
  if (!steps) {
    if (failed && r.errors?.length) return `<div class="steps-h fail">✗ Failed. No step trace was kept for this run; this is the error it reported:</div>${errorBlock(r.errors[0])}`;
    return `<div class="dim">No step trace was kept for this run${r?.status === 'passed' ? '; it passed.' : '.'}</div>`;
  }
  const kids = new Map();
  for (const st of steps) (kids.get(st.parent) ?? kids.set(st.parent, []).get(st.parent)).push(st);
  const byId = new Map(steps.map((st) => [st.id, st]));
  // the failure point: the last step whose error is the one the test reported
  let point = null;
  if (failed) {
    const want = firstLine(r.errors?.[0]);
    const errored = steps.filter((st) => st.error && !(kids.get(st.id) ?? []).some((k) => k.error));
    point = [...errored].reverse().find((st) => want && firstLine(st.error) === want) ?? errored.at(-1) ?? null;
  }
  const onPath = new Set();
  for (let st = point; st; st = byId.get(st.parent)) onPath.add(st.id);
  const hidden = (st) => (st.kind === 'fixture' || st.kind === 'test.attach' || st.kind === 'hook') && !onPath.has(st.id) && !(kids.get(st.id) ?? []).length;
  let rows = 0;
  const render = (list, depth) => {
    const out = [];
    const shown = list.filter((st) => !hidden(st));
    for (let i = 0; i < shown.length; i += 1) {
      let st = shown[i];
      let times = 1;
      while (i + 1 < shown.length && shown[i + 1].title === st.title && !onPath.has(st.id)) { i += 1; st = shown[i]; times += 1; } // retries of one check
      if (rows > 500) break;
      rows += 1;
      const isPoint = point && st.id === point.id;
      const [cls, ch] = isPoint || onPath.has(st.id) ? ['fail', '✗'] : st.error ? ['warn', '↻'] : ['pass', '✓'];
      const children = kids.get(st.id) ?? [];
      const open = onPath.has(st.id) || st.kind === 'test.step';
      const kind = st.kind === 'expect' ? 'check' : st.kind === 'pw:api' ? 'action' : st.kind === 'test.step' ? 'step' : st.kind;
      out.push(`<div class="st ${isPoint ? 'point' : ''} k-${esc(kind)}" style="padding-left:${depth * 18}px"><span class="g ${cls}">${ch}</span><span class="stt">${esc(st.title)}${times > 1 ? ` <span class="faint">×${times}</span>` : ''}${st.error && !onPath.has(st.id) ? ' <span class="faint">failed here, then the test carried on</span>' : ''}</span><span class="faint">${esc(kind)}${st.ms != null ? ` · ${st.ms < 1000 ? `${st.ms}ms` : `${(st.ms / 1000).toFixed(1)}s`}` : ''}</span></div>`);
      if (isPoint) out.push(`<div class="faint" style="padding-left:${depth * 18 + 28}px">↑ the test failed here; the steps below ran afterwards (soft checks and clean-up)</div>`);
      if (children.length && (open || depth < 1)) out.push(render(children, depth + 1));
    }
    return out.join('');
  };
  const roots = kids.get(null) ?? [];
  const isHook = (st) => /^(Before Hooks|After Hooks|Worker Cleanup)$/.test(st.title);
  const body = roots.filter((st) => !isHook(st));
  const section = (label, list) => {
    if (!list.length) return '';
    const bad = list.some((st) => onPath.has(st.id));
    const n = list.reduce((a, st) => a + (kids.get(st.id) ?? []).length, 0);
    const id = `steps:${dir}:${label}`; // (data-keep: renderer/studio.js)
    return `<details class="plain" data-keep="${esc(id)}"${studio.kept[id] ?? bad ? ' open' : ''}><summary><span class="g ${bad ? 'fail' : 'pass'}">${bad ? '✗' : '✓'}</span><span class="dim">${label} · ${n} steps</span></summary>${render(list.flatMap((st) => kids.get(st.id) ?? []), 1)}</details>`;
  };
  const count = body.length;
  const before = point ? steps.indexOf(point) : 0;
  const ended = point && /Test ended|Target .*closed/i.test(point.error ?? '');
  const reported = ended && r.errors?.[0] && firstLine(r.errors[0]) !== firstLine(point.error) ? errorBlock(r.errors[0]) : '';
  const tone = known ? 'known' : 'fail';
  const lead = known ? '✗ Fails as expected (known bug) at' : ended ? '✗ Failed: this step was still running when the test ended' : '✗ Failed at';
  const head = point ? `<div class="steps-h ${tone}">${lead}${ended ? '' : ':'} ${ended ? '' : esc(point.title)}</div>${ended ? `<div><b>${esc(point.title)}</b></div>` : ''}<div class="dim">${point.at ? `${esc(point.at)} · ` : ''}${steps.slice(0, before).filter((st) => !st.error).length} steps passed before it${r.errors?.length > 1 ? ` · ${r.errors.length} errors reported in all` : ''}</div>${reported}${errorBlock(point.error)}`
    : failed ? `<div class="steps-h ${tone}">✗ Failed${known ? ' as expected (known bug)' : ''}; the trace does not single out the step.</div>${r.errors?.[0] ? errorBlock(r.errors[0]) : ''}`
      : surprise ? `<div class="steps-h fail">✗ All ${count} steps green, but this test is marked to fail: the known bug no longer shows</div>`
        : `<div class="steps-h ok">✓ All ${count} steps green</div>`;
  return `${head}${section('Setup', roots.filter((st) => st.title === 'Before Hooks'))}${render(body, 0)}${section('Teardown', roots.filter((st) => isHook(st) && st.title !== 'Before Hooks'))}`;
}
async function loadSteps(el) {
  if (el.dataset.loaded) return;
  el.dataset.loaded = '1';
  const dir = el.dataset.steps;
  if (!state.stepsCache.has(dir)) { el.innerHTML = '<span class="dim">reading the steps…</span>'; state.stepsCache.set(dir, await window.lab.steps(dir)); }
  if (!el.isConnected) return;
  el.innerHTML = stepsHtml(state.stepsCache.get(dir)?.steps ?? null, state.stepInfo[dir], dir);
}
function hydrateSteps() { for (const el of document.querySelectorAll('#detail .stepsbox[data-auto], #studio .stepsbox[data-auto]')) loadSteps(el); }

// Evidence is shown for one ticket at a time: the ticket itself, or one of its subtasks.
function evidenceScopes(d) {
  const media = (f) => !f.working && !f.foreign;
  const n = new Map();
  // counted like the tab: screenshots and videos
  for (const f of d.files) if (media(f)) n.set(f.owner, (n.get(f.owner) ?? 0) + (f.kind === 'image' || f.kind === 'video' ? 1 : 0));
  return [...n].sort((a, b) => (a[0] === d.key ? -1 : b[0] === d.key ? 1 : b[1] - a[1]));
}
function evidenceScope(d) {
  const scopes = evidenceScopes(d);
  if (state.scope === 'all' || scopes.some(([k]) => k === state.scope)) return state.scope;
  const hit = state.model.items.find((i) => i.id === state.hit);
  const want = hit?.subtask ?? d.key;
  return scopes.some(([k]) => k === want) ? want : d.key;
}
function scopedFiles(d) {
  const scope = evidenceScope(d);
  return d.files.filter((f) => !f.foreign && (scope === 'all' || f.owner === scope));
}
function tabEvidence(d00) {
  const scope = evidenceScope(d00);
  const scopes = evidenceScopes(d00);
  const d0 = { ...d00, files: scopedFiles(d00) };
  const workingCount = d0.files.filter((f) => f.working || f.runNote).length;
  const d = state.showWorking ? d0 : { ...d0, files: d0.files.filter((f) => !f.working && !f.runNote) };
  const scopeBar = scopes.length > 1 || (scopes[0] && scopes[0][0] !== d00.key)
    ? `<div class="filters scopes"><span class="faint">evidence of</span>${scopes.map(([k, n]) => `<button class="${scope === k ? 'on' : ''}" data-scope="${esc(k)}">${esc(k)}${k === d00.key ? ' itself' : ''} <span class="faint">${n}</span></button>`).join('')}<button class="${scope === 'all' ? 'on' : ''}" data-scope="all">all together <span class="faint">${scopes.reduce((a, [, n]) => a + n, 0)}</span></button></div>` : '';
  const counts = d.files.reduce((a, f) => { a[f.kind] = (a[f.kind] ?? 0) + 1; return a; }, {});
  const kinds = [['all', 'Everything', d.files.length], ['video', '▶ Videos', counts.video ?? 0], ['image', '▣ Screenshots', counts.image ?? 0], ['doc', '¶ Documents', counts.doc ?? 0], ['other', '◫ Traces, logs, data', (counts.text ?? 0) + (counts.file ?? 0)]];
  const pick = (f) => state.kind === 'all' || f.kind === state.kind || (state.kind === 'other' && (f.kind === 'text' || f.kind === 'file'));
  const files = d.files.filter(pick);
  let html = `${scopeBar}<div class="filters">${kinds.map(([k, label, n]) => `<button class="${state.kind === k ? 'on' : ''}" data-kind="${k}">${label} <span class="faint">${n}</span></button>`).join('')}
    ${workingCount ? `<span class="grow"></span><button class="${state.showWorking ? 'on' : ''}" data-act="working" title="Trace frames, mutation-test output and scratch files inside run folders">${state.showWorking ? 'hide' : 'include'} run working files <span class="faint">${workingCount}</span></button>` : ''}</div>`;
  if (!files.length) return `${html}<div class="box dim">No files of this kind were found for this ticket.</div>`;
  if (state.kind === 'all' || state.kind === 'video') {
    const vids = d.files.filter((f) => f.kind === 'video').sort((a, b) => b.mtime.localeCompare(a.mtime));
    if (vids.length) {
      const cap = state.expanded.has('vids') ? vids.length : 24;
      mediaList('vids', vids);
      html += `<div class="sec">VIDEOS · ${vids.length}</div><div class="grid">${vids.slice(0, cap).map((f, i) => tile('vids', i, { ...f, name: `${f.rel.split(/[\\/]/).slice(-2).join('/')}` })).join('')}</div>${vids.length > cap ? `<button class="more" style="margin-left:0" data-act="expand" data-key="vids">▸ show all ${vids.length} videos</button>` : ''}`;
    }
    if (state.kind === 'video') return html;
  }
  const groups = new Map();
  for (const f of files) (groups.get(f.group) ?? groups.set(f.group, []).get(f.group)).push(f);
  const sorted = [...groups].map(([name, fs]) => ({ name, fs, latest: fs.reduce((m, f) => (f.mtime > m ? f.mtime : m), '') })).sort((a, b) => b.latest.localeCompare(a.latest));
  html += `<div class="sec">BY SOURCE · ${sorted.length}</div>`;
  html += sorted.map((g) => {
    const c = g.fs.reduce((a, f) => { a[f.kind] = (a[f.kind] ?? 0) + 1; return a; }, {});
    const summary = `<span class="gname"><b>${esc(g.name)}</b></span><span class="grow"></span><span class="dim" style="white-space:nowrap">${c.video ? `▶ ${c.video}  ` : ''}${c.image ? `▣ ${c.image}  ` : ''}${g.fs.length} files · ${esc(ago(g.latest))}</span>`;
    return det(`ev:${g.name}`, 'fgroup', summary, () => filesBlock(`ev:${g.name}`, [...g.fs].sort((a, b) => a.rel.localeCompare(b.rel)), 150));
  }).join('');
  if (d.truncated) html += '<div class="faint">Only the first 6000 files are listed.</div>';
  return html;
}

function tabBugs(d) {
  let html = '';
  if (!d.bugs.length && !d.reworks.length) return '<div class="box dim">No bug was sent for confirmation on this ticket.</div>';
  const real = d.bugs.filter((b) => b.verdict === 'bug' || b.verdict === 'real-in-source');
  const elsewhere = real.filter((b) => b.build?.same === false).length;
  html += `<div class="sec">BUGS · ${real.length} confirmed of ${d.bugs.length} examined${elsewhere ? ` · ${elsewhere} on another build than the one under test` : ''}</div>`;
  html += d.bugs.map((b) => {
    const isBug = b.verdict === 'bug' || b.verdict === 'real-in-source';
    const life = isBug
      ? `<span class="life"><span class="on">confirmed</span>→<span class="${b.filed ? 'on' : ''}">${b.filed ? `filed ${keyLink(b.filed.key, 'span')}` : 'no filing recorded'}</span>${b.filed ? `→<span class="${b.filed.state === 'fixed' ? 'on' : 'cur'}">${b.filed.state === 'fixed' ? 'fixed' : b.filed.state === 'not fixed' ? 're-test: not fixed' : 'no re-test yet'}</span>` : ''}</span>`
      : '<span class="life">closed without a bug</span>';
    const summary = `<div class="hd">${b.filed?.url ? `<b class="jira" data-ext="${esc(b.filed.url)}" title="Open ${esc(b.filed.key)} in Jira">${esc(b.id)}</b>` : `<b>${esc(b.id)}</b>`}<span class="chip ${isBug ? 'fail' : b.verdict === 'spec-ambiguity' ? 'warn' : ''}">${lk(b.verdict)}</span><span class="chip ${esc(b.severity)}">${lk(b.severity)}</span>${b.surface ? `<span class="chip">${lk(b.surface)}</span>` : ''}${life}</div><div class="ttl">${lk(b.title)}</div>${b.build?.same === false ? `<div class="warnline">⚠ Confirmed on another build, not on the build under test. Found on: ${lk(b.build.foundOn)}${b.build.run ? ` (run ${lk(b.build.run)})` : ''}. Under test: ${lk(b.build.current)}${b.build.currentRun ? ` (run ${lk(b.build.currentRun)})` : ''}. Re-check it on the build under test before reporting it.</div>` : b.build?.foundOn ? `<div class="faint">Found on: ${lk(b.build.foundOn)}</div>` : ''}`;
    const inner = () => {
      const ev = b.evidence.filter((e) => e.path);
      const missing = b.evidence.filter((e) => !e.path);
      return `${b.severityReason ? `<h4>WHY THIS SEVERITY</h4><p>${lk(b.severityReason)}</p>` : ''}
        ${b.question ? `<h4>QUESTION</h4><p>${lk(b.question)}</p>` : ''}
        ${b.steps.length ? `<h4>STEPS</h4><ol>${b.steps.map((s) => `<li>${lk(s)}</li>`).join('')}</ol>` : ''}
        ${b.expected ? `<h4>EXPECTED</h4><p>${lk(b.expected)}</p>` : ''}
        ${b.actual ? `<h4>ACTUAL</h4><p>${lk(b.actual)}</p>` : ''}
        ${b.rootCause.length ? `<h4>ROOT CAUSE</h4>${b.rootCause.map((r) => `<p>${r.layer ? `<span class="chip">${lk(r.layer)}</span> ` : ''}${lk(r.explanation ?? '')}${r.location ? `<br><code>${lk(r.location)}</code>` : ''}</p>`).join('')}` : ''}
        ${b.reproduction ? `<h4>REPRODUCTION</h4><p>${lk(Object.entries(b.reproduction).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join(' · '))}</p>` : ''}
        ${b.nextAction ? `<h4>NEXT ACTION</h4><p>${lk(b.nextAction)}</p>` : ''}
        ${ev.length ? `<h4>EVIDENCE</h4>${filesBlock(`bug:${b.id}`, ev)}` : ''}
        ${missing.length ? `<div class="faint">${missing.length} referenced file${missing.length > 1 ? 's are' : ' is'} no longer on disk: ${lk(missing.map((m) => m.name).join(', '))}</div>` : ''}
        <div style="margin-top:10px;display:flex;gap:8px">
          ${b.report?.path ? `<button class="btn" data-view-path="${esc(b.report.path)}">reproduction report</button>` : ''}
          ${b.filed?.url ? `<button class="btn" data-ext="${esc(b.filed.url)}">open ${lk(b.filed.key)} in Jira</button>` : ''}
          <button class="btn" data-view-path="${esc(b.file)}">raw record</button>
        </div>`;
    };
    return det(`bug:${b.id}`, `bug ${lk(b.severity)} ${isBug ? '' : 'notbug'}`, summary, inner);
  }).join('');
  if (d.reworks.length) {
    const base = d.ticket.url ? d.ticket.url.replace(d.key, '') : null;
    html += `<div class="sec">FILED IN JIRA · ${d.reworks.length}</div><div class="box"><table class="t">${d.reworks.map((r) => `<tr><td style="white-space:nowrap">${r.url || base ? `<a data-ext="${esc(r.url ?? base + r.key)}">${lk(r.key)}</a>` : esc(r.key)}</td><td class="dim">${lk(r.type)}${r.defect ? ` · ${lk(r.defect)}` : ''}</td><td>${lk(r.title ?? '')}</td><td style="white-space:nowrap">${r.state === 'fixed' ? '<span class="chip ok">fixed</span>' : r.state === 'not fixed' ? '<span class="chip fail">re-test: not fixed</span>' : '<span class="chip">no re-test yet</span>'}</td><td class="dim" style="white-space:nowrap">${lk(when(r.at))}</td></tr>`).join('')}</table></div>`;
  }
  return html;
}

function docsOf(d) {
  const docs = d.files.filter((f) => f.kind === 'doc');
  return {
    ticket: docs.filter((f) => !f.run).sort((a, b) => b.mtime.localeCompare(a.mtime)),
    reports: docs.filter((f) => f.run && /^(reports|drafts)[\\/]/.test(f.rel)).sort((a, b) => b.mtime.localeCompare(a.mtime)),
    briefs: docs.filter((f) => f.run && !/^(reports|drafts)[\\/]/.test(f.rel)),
  };
}
function tabDocs(d) {
  const { ticket, reports, briefs } = docsOf(d);
  const rows = (key, files) => { mediaList(key, files); return `<div class="box">${files.map((f, i) => `<div class="frow"><span class="g idle">¶</span><button type="button" class="nm" data-list="${esc(key)}" data-i="${i}" title="${esc(f.path)}">${esc(f.run ? `${f.run} / ${f.rel}` : `${f.group.split('/').pop()} / ${f.rel}`)}</button><span class="faint">${bytes(f.size)}</span><span class="faint">${esc(ago(f.mtime))}</span></div>`).join('')}</div>`; };
  let html = '';
  if (ticket.length) html += `<div class="sec">TICKET DOCUMENTS · ${ticket.length}</div>${rows('docs:ticket', ticket)}`;
  if (reports.length) html += `<div class="sec">RUN REPORTS · ${reports.length}</div>${rows('docs:reports', reports)}`;
  if (briefs.length) html += det('docs:briefs', '', `<span class="dim">Briefs handed to the experts and other run notes · ${briefs.length}</span>`, () => rows('docs:briefs', briefs));
  return html || '<div class="box dim">No documents were written for this ticket.</div>';
}

function tabPosts(d) {
  let html = `<div class="sec">POSTED · ${d.writes.length}</div>`;
  html += d.writes.length ? `<div class="box"><table class="t"><tr><th>WHEN</th><th>WHAT</th><th>WHERE</th><th>RUN</th></tr>${d.writes.map((w) => {
    const url = String(w.where ?? '').split(' ')[0];
    return `<tr><td class="dim" style="white-space:nowrap">${esc(when(w.at))}</td><td>${esc(w.what)}</td><td>${/^https?:\/\//.test(url) ? `<a data-ext="${esc(url)}">open</a>` : esc(w.where)}</td><td class="dim">${esc(w.runId ?? '')}</td></tr>`;
  }).join('')}</table></div>` : '<div class="box dim">Nothing has been posted for this ticket.</div>';
  if (d.drafts.length) {
    mediaList('drafts', d.drafts.map((f) => ({ ...f, kind: 'doc' })));
    html += `<div class="sec">DRAFTS ON DISK · ${d.drafts.length}</div><div class="box">${d.drafts.map((f, i) => `<div class="frow"><span class="g idle">¶</span><button type="button" class="nm" data-list="drafts" data-i="${i}">${esc(f.name)}</button><span></span><span class="faint">${esc(ago(f.mtime))}</span></div>`).join('')}</div>`;
  }
  if (d.answered.length) html += `<div class="sec">QUESTIONS ANSWERED</div><div class="box">${d.answered.map((a) => `<div>${esc(typeof a === 'string' ? a : JSON.stringify(a))}</div>`).join('')}</div>`;
  return html;
}

function renderDetail() { return holdScroll($('#detail'), drawDetail); }
function drawDetail() {
  const el = $('#detail');
  document.body.classList.toggle('has-detail', !!state.ticket);
  if (!state.ticket) { el.hidden = true; return; }
  el.hidden = false;
  const d = state.detail;
  const tk = state.model.tickets[state.ticket];
  if (d?.projectOnly) {
    // a ticket a project tested that has no folders on the board: only its runs
    state.tab = 'activity';
    const only = ['activity'];
    el.innerHTML = `<div class="d-head">
      <div class="d-top"><span class="d-key">${keyLink(d.key, 'span')}</span><span id="d-runctl">${(state.runCtlHtml = runCtlHtml())}</span><span class="dim">${esc(d.project ?? '')}</span>
        <button class="x" data-act="close">esc ✕</button></div>
      <div class="d-title">${esc(d.summary ?? '')}</div>
      <div id="d-ask">${(state.askHtml = askHtml())}</div>
      <div id="d-verdict">${(state.verdictHtml = verdictHtml())}</div>
      <div class="tabs">${only.map((t) => `<button class="${state.tab === t ? 'on' : ''}" data-tab="${t}"><span class="faint">${TABS.indexOf(t) + 1}</span> ${t}</button>`).join('')}</div>
    </div>
    <div class="d-body" data-tab="${state.tab}">${tabActivity()}</div>`;
    return;
  }
  if (!d || !tk) { el.innerHTML = `<div class="d-head"><div class="d-top"><span class="d-key">${esc(state.ticket)}</span><button class="x" data-act="close">esc ✕</button></div><div class="d-title dim">reading files…</div></div>`; return; }
  const body = $('.d-body', el);
  const top = body?.dataset.tab === state.tab ? body.scrollTop : 0;
  state.lazy = {}; state.lists = {};
  const docs = docsOf(d);
  const counts = {
    scenarios: d.scenarios.length, evidence: scopedFiles(d).filter((f) => !f.working && (f.kind === 'image' || f.kind === 'video')).length,
    bugs: Math.max(d.bugs.filter((b) => b.verdict === 'bug' || b.verdict === 'real-in-source').length, d.reworks.length), docs: docs.ticket.length + docs.reports.length, posts: d.writes.length,
  };
  const content = { overview: tabOverview, scenarios: tabScenarios, evidence: tabEvidence, bugs: tabBugs, docs: tabDocs, posts: tabPosts, activity: tabActivity }[state.tab](d);
  const focus = focusSub(d);
  if (focus) {
    const ft = focus.tk;
    el.innerHTML = `<div class="d-head">
      <div class="d-top"><span class="d-key">${keyLink(focus.key, 'span')}</span>
        ${ft?.jiraStatus ? `<span class="chip info">${esc(ft.jiraStatus)}</span>` : ''}
        <span class="dim">subtask of ${keyLink(d.key, 'span')}</span>
        ${ft?.url ? `<a data-ext="${esc(ft.url)}">open in Jira ↗</a>` : ''}
        <button class="x" data-act="close">esc ✕</button></div>
      <div class="d-title">${esc(ft?.title ?? (focus.hit.titleInherited ? null : focus.hit.title) ?? 'No title yet for this subtask')}</div>
      <div class="d-parent dim">${esc(tk.title ?? '')}</div>
      <div class="tabs">${TABS.map((t, i) => `<button class="${state.tab === t ? 'on' : ''}" data-tab="${t}"><span class="faint">${i + 1}</span> ${t}${counts[t] != null ? `<span class="n">${counts[t]}</span>` : ''}</button>`).join('')}</div>
    </div>
    <div class="d-body" data-tab="${state.tab}">${content}</div>`;
    $('.d-body', el).scrollTop = top;
    hydrateSteps();
    return;
  }
  el.innerHTML = `<div class="d-head">
      <div class="d-top"><span class="d-key">${keyLink(d.key, 'span')}</span><span id="d-runctl">${(state.runCtlHtml = runCtlHtml())}</span>
        ${tk.jiraStatus ? `<span class="chip info">${esc(tk.jiraStatus)}</span>` : ''}
        ${tk.signedOff ? '<span class="chip ok">signed off</span>' : ''}
        ${tk.filed.total ? `<span class="chip ${tk.filed.notFixed ? 'fail' : tk.filed.fixed === tk.filed.total ? 'ok' : 'warn'}">${tk.filed.total} filed · ${tk.filed.fixed} fixed</span>` : ''}
        ${tk.url ? `<a data-ext="${esc(tk.url)}">open in Jira ↗</a>` : ''}
        <button class="x" data-act="close">esc ✕</button></div>
      <div class="d-title ${tk.titleFromRun ? 'dim' : ''}">${esc(tk.title ?? 'No title yet for this ticket')}</div>
      <div id="d-ask">${(state.askHtml = askHtml())}</div>
      <div id="d-verdict">${(state.verdictHtml = verdictHtml())}</div>
      <div class="tabs">${TABS.map((t, i) => `<button class="${state.tab === t ? 'on' : ''}" data-tab="${t}"><span class="faint">${i + 1}</span> ${t}${counts[t] != null ? `<span class="n">${counts[t]}</span>` : ''}</button>`).join('')}</div>
    </div>
    <div class="d-body" data-tab="${state.tab}">${content}</div>`;
  $('.d-body', el).scrollTop = top;
  hydrateSteps();
}

// Run controls in the board's ticket pane: the same play / pause / stop / replay as the Projects view, for the
// project that owns this ticket (a board item comes from .achilles/runs, not from a project). Looked up
// asynchronously and cached, so renderDetail stays synchronous; no owning project, no controls.
async function refreshRunCtl(key = state.ticket) {
  if (!key) { state.runCtl = null; return; }
  let found = null;
  const st = await window.lab.studio.state();
  for (const p of st?.projects ?? []) {
    const s = await window.lab.studio.status(p.id);
    const t = s?.tickets?.find((x) => x.key === key);
    if (!t) continue;
    const active = s.active?.key === key ? s.active : null;
    // the first project that has the ticket, unless a later one is running it
    if (!found || active) found = { key, pid: p.id, t, active, canRun: !s.active && !s.asking && !['running', 'needs-you', 'posting'].includes(t.state) };
    if (active) break;
  }
  if (state.ticket !== key) return;
  state.runCtl = found;
  const vh = verdictHtml(); const vEl = $('#d-verdict');
  if (vEl && vh !== state.verdictHtml) vEl.innerHTML = vh;
  state.verdictHtml = vh;
  const ask = askHtml(); const askEl = $('#d-ask');
  // never redraw under the person typing an answer
  if (askEl && ask !== state.askHtml) askEl.innerHTML = ask;
  state.askHtml = ask;
  // replace the buttons only when they change: a run sends many events, and swapping a button between mousedown and
  // mouseup swallows the click
  const html = runCtlHtml(); const el = $('#d-runctl');
  if (el && html !== state.runCtlHtml) el.innerHTML = html;
  state.runCtlHtml = html;
}
// What the ticket's run is waiting on, on the ticket itself: the session's own words and the way to its terminal,
// where the answer is given (the same as the Projects view shows).
function askHtml() {
  const c = state.runCtl; const w = c && c.key === state.ticket ? c.active?.waiting : null;
  if (!w) return '';
  return `<div class="s-req ask"><b>⚠ The run needs you</b><div class="q">${esc(w)}</div><div class="frow2"><button class="btn primary" data-act="open-session" data-pid="${esc(c.pid)}" data-key="${esc(c.key)}">Open its session</button><span class="dim">You answer in the session's own terminal.</span></div></div>`;
}
// The run's verdict on the ticket page: the draft waiting for approval (verdict, summary, what would be posted), or the
// verdict that was posted. Approving and editing stay in the Projects view, one click away.
function verdictHtml() {
  const c = state.runCtl; if (!c || c.key !== state.ticket) return '';
  const asks = requestsWaiting(c.t).length;
  return `${asks ? `<div class="s-draft verdict" data-asks>The coordinator asks for ${asks === 1 ? 'a Jira action' : `${asks} Jira actions`} on this ticket. Nothing is sent until you approve it. <button class="btn" data-act="open-project" data-pid="${esc(c.pid)}" data-key="${esc(c.key)}">open in Projects →</button></div>` : ''}${runVerdictHtml(c)}`;
}
function runVerdictHtml(c) {
  const t = c.t; const d = t?.draft;
  const glyph = (v) => v === 'pass' ? '<span class="g v-badge pass">✓ Passed</span>' : v === 'fail' ? '<span class="g v-badge fail">✗ Failed</span>' : '<span class="g v-badge warn">⊘ Blocked</span>';
  const open = `<button class="btn" data-act="open-project" data-pid="${esc(c.pid)}" data-key="${esc(c.key)}">${d ? 'review, edit and post →' : 'open in Projects →'}</button>`;
  // only a draft that waits is "waiting for your approval": a posted ticket keeps its draft as the record of what went out
  const waiting = t?.state === 'awaiting-approval' ? d : null; const openPosted = open.replace('review, edit and post →', 'open in Projects →');
  const went = waiting ? postRecord.wentOf(t, waiting).filter((w) => w.kind !== 'attachment' && !w.past).map((w) => (w.kind === 'defect' ? (w.key ? `filed ${w.key}` : 'a bug is in Jira') : w.kind === 'move' ? `moved to ${w.to}` : w.kind === 'comment' ? 'posted the comment' : 'commented on the pull request')) : [];
  const soFar = went.length ? `Partly done: ${esc(went.join(', '))}. The rest waits for you.` : `${gateWaits(t) ? `${gateWaits(t).replace(/^./, (l) => l.toUpperCase())}: nothing is posted yet.` : 'Ready to post: nothing is posted yet.'}`;
  if (waiting?.by === 'assistant') {
    const n = d.defects?.length ?? 0;
    return `<div class="s-draft verdict" data-by="assistant"><b>BUGS PROPOSED BY THE COORDINATOR</b> <span>${n} bug ${n === 1 ? 'ticket' : 'tickets'}: ${(d.defects ?? []).map((x) => esc(x.summary)).join(' · ')}</span>
      <div class="dim" style="margin-top:6px">${soFar} On approval Test Lab files ${n === 1 ? 'it' : 'each'} as ${esc(d.defects?.[0]?.type ?? 'an issue')}${d.defects?.[0]?.parent ? ` under ${esc(c.key)}` : ` linked to ${esc(c.key)}`}.</div><div class="frow2">${open}</div></div>`;
  }
  if (waiting) {
    const proposed = (d.defects ?? []).filter((x) => x.by === 'assistant').length;
    const parts = [d.text != null ? 'a comment' : null, (() => { const n = d.defects?.length ? d.defects.length : (d.bugs ?? []).length; return n ? `${n} ${n === 1 ? 'bug' : 'bugs'}${proposed ? ` (${proposed} proposed by the coordinator)` : ''}` : null; })(), d.attachments?.length ? `${d.attachments.length} attachments` : null, d.move ? `a move to ${d.move.to ?? d.move}` : null].filter(Boolean);
    const comment = d.text ? `<details class="v-comment" data-keep="loop-comment:${esc(c.key)}"${studio.kept[`loop-comment:${c.key}`] ? ' open' : ''}><summary class="dim">the comment it would post</summary><div class="md">${window.DOMPurify.sanitize(window.mdHtml(d.text), { FORBID_TAGS: ['img', 'style', 'form', 'input', 'button', 'iframe'], FORBID_ATTR: ['class', 'id', 'style'], ALLOW_DATA_ATTR: false })}</div></details>` : '';
    return `<div class="s-draft verdict"><b>VERDICT</b> ${glyph(d.verdict)} <span>${esc(d.summary ?? '')}</span>
      <div class="dim" style="margin-top:6px">${soFar}${parts.length ? ` On approval Test Lab posts ${parts.join(', ')}.` : ''}</div>${comment}<div class="frow2">${open}</div></div>`;
  }
  const last = (t?.draft?.verdict ? t.draft : null) ?? [...(t?.history ?? [])].reverse().find((h) => h.verdict);
  if (t?.state === 'posted' && last) return `<div class="s-draft verdict"><b>VERDICT</b> ${glyph(last.verdict)} <span>${esc(last.summary ?? '')}</span> <span class="faint">· posted</span><div class="frow2">${openPosted}</div></div>`;
  return '';
}
function runCtlHtml() {
  const c = state.runCtl; if (!c || c.key !== state.ticket) return '';
  return playHtml(c.t, c.active, c.canRun, (act) => `data-act="runctl" data-do="${act}" data-pid="${esc(c.pid)}" data-key="${esc(c.key)}"`)
    + (state.runCtlNote && !(state.runCtlWaits && !c.t?.deferred) ? `<span class="g fail" style="margin-left:8px">${esc(state.runCtlNote)}</span>` : '');
}
async function runCtl(el) {
  const { do: what, pid, key } = el.dataset;
  const S = window.lab.studio;
  const ok = (opts, fn) => withOk(pid, key, opts, fn); // a start asks for the folder's OK first, as on the ticket page
  const r = what === 'pause' ? await S.pause(pid) : what === 'enqueue' ? await S.enqueue(pid, key) : what === 'stop' ? await S.stop(pid, key) : what === 'resume' ? await ok({ resume: true }, () => S.resume(pid, key)) : what === 'again' ? await ok({}, () => S.requeue(pid, key).then(() => S.run(pid, key, { again: true }))) : await ok({}, () => S.run(pid, key));
  state.runCtlNote = r && r.ok === false && !r.calledOff ? r.error ?? 'That did not work.' : null; state.runCtlWaits = !!r?.deferred; // (said only as long as it waits)
  await refreshRunCtl(key);
}
// project events arrive one per run event: refresh at most every 300 ms, after the burst
let runCtlTimer = null;
window.lab.studio.onChanged(() => { clearTimeout(runCtlTimer); if (state.ticket) runCtlTimer = setTimeout(() => refreshRunCtl(), 300); });

// "needs you" (the pill, a card's needs-you badge): straight to the ticket whose run is asking, with the question
// at the top; the loop's own questions still open in the console.
async function openWaiting() {
  const h = await window.lab.loopStatus();
  if (h?.status === 'needs-you' && h.product?.key) { await openSessionOf(h.product.pid, h.product.key, h.product.runId ?? null); return; } // a waiting tester: its own terminal
  openChat();
}
async function openTicket(key, hit = null) {
  if (state.ticket !== key) { state.detail = null; state.tab = 'overview'; state.kind = 'all'; }
  state.scope = null;
  state.ticket = key; state.hit = hit;
  renderMain(); renderDetail();
  refreshRunCtl(key);
  await loadDetail(true);
}
async function loadDetail(force = false) {
  if (!state.ticket) return;
  const key = state.ticket;
  const sig = JSON.stringify([state.model.tickets[key], state.model.items.filter((i) => i.ticket === key)]);
  if (!force && sig === state.detailSig && state.detail) return;
  let d = await window.lab.ticket(key);
  if (!d && !state.model.tickets[key]) {
    // not on the board: a project's ticket still opens, with its activity
    const c = await window.lab.ticketContext(key);
    if (c?.ok && c.reach?.pid) { tk.ctx.set(key, c); d = { key, projectOnly: true, project: c.reach.project, summary: c.reach.summary ?? '' }; }
  }
  if (state.ticket !== key) return;
  state.detailSig = sig; state.detail = d;
  if (!d) { state.ticket = null; }
  renderDetail();
  if (d?.projectOnly) onTicketTab();
}
function closeDetail() { state.ticket = null; state.hit = null; state.detail = null; renderDetail(); renderMain(); }

// ---------- viewer ----------
// On Projects the preview opens in place, over the ticket's panel (#preview, outside the redrawn page, so a playing
// video survives a redraw); elsewhere the full-window viewer
function placePreview() {
  const p = $('#preview'); if (!p) return; const panel = $('#studio #s-panel'); if (panel) panel.inert = !p.hidden; if (p.hidden) return; // (what the preview covers takes neither Tab nor Enter)
  if (!panel || !studio.open) { state.viewer = null; opener = null; p.hidden = true; p.innerHTML = ''; return; }
  // (as much of the panel as shows: what is scrolled away lies under the header)
  const r = panel.getBoundingClientRect(); const pane = panel.closest('.s-pane')?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight }; const top = Math.max(r.top, pane.top, 0); const bottom = Math.min(r.bottom, pane.bottom, innerHeight);
  Object.assign(p.style, { left: `${r.left}px`, top: `${top}px`, width: `${r.width}px`, height: `${Math.max(120, bottom - top)}px` });
}
addEventListener('resize', () => placePreview());
async function showViewer() {
  const v = state.viewer; const had = document.activeElement; const inside = !!had?.closest?.('#preview, #viewer'); const act = inside ? had.dataset.act : null;
  const inPlace = typeof studio !== 'undefined' && studio.open && !!$('#studio #s-panel');
  const el = inPlace ? $('#preview') : $('#viewer');
  const other = inPlace ? $('#viewer') : $('#preview'); if (other) { other.hidden = true; other.innerHTML = ''; }
  if (!v) {
    el.hidden = true; el.innerHTML = ''; placePreview();
    // back to what opened it, unless the person is somewhere else already
    if (inside || had === document.body) { if (opener?.mark && studio.open) refocus($('#studio'), opener.mark); else if (opener?.el?.isConnected) opener.el.focus({ preventScroll: true }); }
    opener = null; return;
  }
  if (!opener) opener = { el: had, mark: focusMark($('#studio')) };
  const f = v.list[v.i];
  el.hidden = false; if (inPlace) placePreview();
  const nav = v.list.length > 1 ? `<button class="btn" data-act="prev">← prev</button><span class="dim">${v.i + 1} / ${v.list.length}</span><button class="btn" data-act="next">next →</button>` : '';
  el.innerHTML = `<span tabindex="0" data-edge="last"></span><div class="v-head"><span class="nm" title="${esc(f.name)}">${esc(f.name)}</span><span class="pth" title="${esc(f.path)}">${esc(f.path)}</span>${nav}
      <button class="btn" data-reveal="${esc(f.path)}">reveal</button><button class="btn" data-openpath="${esc(f.path)}">open externally</button><button class="x" style="margin-left:0" data-act="close-viewer">esc ✕</button></div>
    <div class="v-body" id="vbody"></div><span tabindex="0" data-edge="first"></span>`;
  // the keyboard goes along: into the preview when it opens, and it stays on "next" while stepping
  if (act) el.querySelector(`[data-act="${act}"]`)?.focus({ preventScroll: true }); if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
  if (inPlace) { el.querySelector('.v-head').classList.add('p-head'); const b = el.querySelector('.v-body'); b.id = 'pbody'; b.classList.add('p-body'); placePreview(); }
  const body = el.querySelector('.v-body');
  if (f.kind === 'image') body.innerHTML = `<img src="${esc(fileUrl(f.path))}" alt="">`;
  // the video exactly as a tracker's player shows it: no caption track or .vtt sidecar is added, so a video whose
  // captions are not in the picture looks uncaptioned here too, as it will once attached
  else if (f.kind === 'video') body.innerHTML = `<video src="${esc(fileUrl(f.path))}" controls autoplay></video>`;
  else if (f.kind === 'doc' || f.kind === 'text') {
    body.classList.add('text');
    body.innerHTML = '<span class="dim">reading…</span>';
    const r = await window.lab.readText(f.path);
    if (state.viewer !== v || v.list[v.i] !== f) return;
    if (r.error) { body.innerHTML = `<span class="dim">${esc(r.error)}</span>`; return; }
    const cut = r.truncated ? `<p class="dim">Showing the first 600 kB of ${bytes(r.size)}.</p>` : '';
    if (f.kind === 'doc') {
      body.innerHTML = `<div class="md">${window.DOMPurify.sanitize(window.mdHtml(r.text), { FORBID_TAGS: ['style', 'form', 'input', 'iframe'], FORBID_ATTR: ['style'] })}${cut}</div>`;
      for (const img of body.querySelectorAll('img')) if (!/^data:/.test(img.getAttribute('src') ?? '')) img.remove();
    } else {
      let text = r.text;
      if (/\.json$/i.test(f.name) && !r.truncated) { try { text = JSON.stringify(JSON.parse(text), null, 2); } catch { /* shown as written */ } }
      body.innerHTML = `<pre>${esc(text)}</pre>${cut}`;
    }
  } else {
    const no = await window.lab.noFile(f.path); if (state.viewer !== v || v.list[v.i] !== f) return;
    body.innerHTML = no ? `<div class="dim" id="no-file" style="text-align:center">${esc(no)}</div>` : `<div class="dim" style="text-align:center">Test Lab does not render this file type (${bytes(f.size ?? 0)}).<br><br><button class="btn" data-openpath="${esc(f.path)}">open externally</button> <button class="btn" data-reveal="${esc(f.path)}">reveal in folder</button></div>`;
  }
}
// why a press on "reveal" or "open externally" did nothing: in the preview, or else in the line for notes
function sayNoFile(why) {
  if (!why) return; const body = state.viewer ? document.querySelector('#viewer:not([hidden]) .v-body, #preview:not([hidden]) .v-body') : null; if (!body) { say(why); return; }
  const n = body.querySelector('#no-file') ?? body.insertBefore(Object.assign(document.createElement('div'), { id: 'no-file', className: 'g warn' }), body.firstChild); n.setAttribute('role', 'alert'); n.style.width = 'auto'; n.textContent = why;
}
let opener = null; // what had the focus when the preview opened
// Tab stays in the preview: past its last control comes the first one, and the other way round
document.addEventListener('focusin', (e) => {
  const to = e.target.dataset?.edge; if (!to) return; const all = [...e.target.parentElement.querySelectorAll('button, a[href], video, [tabindex="0"]:not([data-edge])')]; (to === 'first' ? all[0] : all.at(-1))?.focus();
});
// (from the preview itself, where the keyboard is when it opens, the first Tab goes to its first control and Shift+Tab to its last;
// caught on its way down, as the projects view keeps its keys to itself)
window.addEventListener('keydown', (e) => { if (e.key !== 'Tab' || !['preview', 'viewer'].includes(e.target.id)) return; e.preventDefault(); const all = [...e.target.querySelectorAll('button, a[href], video, [tabindex="0"]:not([data-edge])')]; (e.shiftKey ? all.at(-1) : all[0])?.focus(); }, true);
function openViewer(list, i) { state.viewer = { list, i }; showViewer(); }
function stepViewer(n) { const v = state.viewer; if (!v) return; v.i = (v.i + n + v.list.length) % v.list.length; showViewer(); }
function viewPath(p) { const name = p.split(/[\\/]/).pop(); const ext = name.split('.').pop().toLowerCase(); openViewer([{ path: p, name, kind: ext === 'md' ? 'doc' : ['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext) ? 'image' : ['mp4', 'webm', 'mov'].includes(ext) ? 'video' : 'text' }], 0); }

// ---------- events ----------
function stamp() {
  const j = state.model.jira ?? {};
  const titles = j.state === 'ok' ? `titles from Jira (${j.cached})` : j.state === 'unreachable' ? `Jira not reachable · ${j.cached ? `${j.cached} titles remembered` : 'titles from disk'}` : j.cached ? `${j.cached} titles remembered` : 'titles from disk';
  if ($('#stamp')) $('#stamp').textContent = state.model.workspace ? `${state.model.workspace} · ${state.model.roots.length} folders · ${titles}` : '';
}

// the evidence viewer: a click on the empty space around the picture, video or text closes it, as esc does (the media
// and the toolbar are not empty space)
document.addEventListener('click', (e) => { if (state.viewer && (e.target.id === 'viewer' || e.target.id === 'vbody' || e.target.id === 'pbody')) { state.viewer = null; showViewer(); } });
document.addEventListener('click', (e) => {
  const t = e.target;
  const at = (sel) => t.closest(sel);
  let el;
  // a ticket key inside a file link, a tile or a button belongs to that control, not to Jira
  if ((el = at('.jira')) && el.parentElement?.closest('[data-view-path], [data-list], [data-reveal], [data-openpath], button, a[data-ext]')) { /* fall through to the outer control */ }
  else if ((el = at('[data-ext]'))) { e.preventDefault(); window.lab.openExternal(el.dataset.ext); return; }
  if ((el = t.closest('a[data-ext], button[data-ext]')) && at('.jira') && at('.jira') !== el) { e.preventDefault(); window.lab.openExternal(el.dataset.ext); return; }
  if ((el = at('[data-reveal]'))) { e.preventDefault(); e.stopPropagation(); window.lab.reveal(el.dataset.reveal).then(sayNoFile); return; }
  if ((el = at('[data-openpath]'))) { window.lab.openPath(el.dataset.openpath).then(sayNoFile); return; }
  if ((el = at('[data-act="runctl"]'))) { runCtl(el); return; }
  if ((el = at('[data-view-path]'))) { e.preventDefault(); viewPath(el.dataset.viewPath); return; }
  if ((el = at('.md a, .v-body a'))) { e.preventDefault(); const href = el.getAttribute('href') ?? ''; if (/^https?:\/\//.test(href)) window.lab.openExternal(href); return; }
  if ((el = at('[data-list]'))) { e.preventDefault(); const list = state.lists[el.dataset.list]; if (list) openViewer(list, Number(el.dataset.i)); return; }
  if ((el = at('[data-act]'))) {
    const act = el.dataset.act;
    // the header's other pages are behind Settings: it closes first, through its own question
    if (sheet.mode === 'settings' && ['loop', 'studio', 'sessions', 'needs', 'ready', 'requests', 'coord-ok', 'console', 'health'].includes(act)) { leaveSheet().then((ok) => { if (ok) (el.isConnected ? el : document.querySelector(`header [data-act="${act}"]`))?.click(); }); return; }
    if (act === 'close') closeDetail();
    else if (act === 'parent-only') { state.hit = null; state.scope = null; renderMain(); renderDetail(); }
    else if (act === 'close-viewer') { state.viewer = null; showViewer(); }
    else if (act === 'prev') stepViewer(-1);
    else if (act === 'next') stepViewer(1);
    else if (act === 'working') { state.showWorking = !state.showWorking; renderDetail(); }
    else if (act === 'steps') { const box = el.closest('.stepsbox'); if (box) loadSteps(box); }
    else if (act === 'settings') { if (sheet.mode === 'settings') leaveSheet(); else if (sheet.mode) closeSheet(); else openSettings(); }
    else if (act === 'loop') showLoop();
    else if (act === 'sessions') showSessions();
    else if (act === 'help') toggleHelp();
    else if (act === 'needs') openNeeds(el.dataset.what);
    else if (act === 'ready' || act === 'requests') openOldest(act);
    else if (act === 'coord-ok') openCoordinatorAsk();
    else if (act === 'studio') { panelGivesWay(); studio.view = 'tickets'; studio.foreign = null; openStudio({ tickets: true }); }
    else if (act === 'console' || act === 'health') { if (chat.open && !el.classList.contains('ss-row') && !(act === 'health' && coordWord()?.[0] === 'need')) closeChat(); else openCoordinator(); } // the Sessions list's row only ever opens it; so does the pill while a question waits
    else if (act === 'open-project') { if (typeof openProjectTicket === 'function') openProjectTicket(el.dataset.pid, el.dataset.key); }
    else if (act === 'open-session') openSessionOf(el.dataset.pid, el.dataset.key);
    else if (act === 'unrouted') { state.showUnrouted = !state.showUnrouted; renderMain(); }
    else if (act === 'expand') { state.expanded.add(el.dataset.key); if (at('#detail')) renderDetail(); else if (at('#studio')) renderStudio(); else renderMain(); }
    return;
  }
  if ((el = at('.tabs [data-tab]'))) { state.tab = el.dataset.tab; renderDetail(); onTicketTab(); return; }
  if ((el = at('button[data-scope]'))) { state.scope = el.dataset.scope; renderDetail(); return; }
  if ((el = at('button[data-kind]'))) { state.kind = el.dataset.kind; renderDetail(); return; }
  if ((el = at('[data-status]'))) { state.status = el.dataset.status; renderSide(); renderMain(); return; }
  if ((el = at('[data-lane].side-row'))) { state.lane = el.dataset.lane || null; renderSide(); renderMain(); return; }
  if ((el = at('[data-view]'))) { setView(el.dataset.view); return; }
  if ((el = at('[data-item]'))) { const it = state.model.items.find((i) => i.id === el.dataset.item); if (it) { state.sel = it.id; openLoopTicket(it.id); } }
});

// <details> fill their body the first time they open, and remember being open across refreshes
document.addEventListener('toggle', (e) => {
  const el = e.target;
  const key = el.dataset?.k;
  if (!key) return;
  if (el.open) {
    state.open.add(key); state.open.delete(`!${key}`);
    const inner = el.querySelector(':scope > .inner');
    if (inner && !inner.innerHTML.trim() && state.lazy[key]) inner.innerHTML = state.lazy[key]();
    hydrateSteps();
  } else { state.open.delete(key); state.open.add(`!${key}`); }
}, true);

function setView(v) { state.view = v; for (const b of document.querySelectorAll('#view button')) b.classList.toggle('on', b.dataset.view === v); renderMain(); }
function moveSel(n) {
  const ids = [...new Set([...document.querySelectorAll('#main [data-item]')].map((x) => x.dataset.item))];
  if (!ids.length) return;
  const i = ids.indexOf(state.sel);
  state.sel = ids[Math.max(0, Math.min(ids.length - 1, i < 0 ? 0 : i + n))];
  renderMain();
  document.querySelector(`#main [data-item="${CSS.escape(state.sel)}"]`)?.scrollIntoView({ block: 'nearest' });
}

$('#search')?.addEventListener('input', (e) => { state.query = e.target.value; renderSide(); renderMain(); });
document.addEventListener('keydown', (e) => {
  const typing = !!$('#search') && document.activeElement === $('#search');
  if (sheet.mode) { if (e.key === 'Escape' && !document.querySelector('#overlay .dialog')) leaveSheet(); return; }
  if (!typing && /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName ?? '') && !deadTerm(document.activeElement)) return;
  if (e.key === 'Escape') {
    if (state.viewer) { state.viewer = null; showViewer(); } else if (typing) { $('#search').blur(); if (state.query) { state.query = ''; $('#search').value = ''; renderSide(); renderMain(); } } else if (state.ticket) closeDetail();
    return;
  }
  if (typing) { if (e.key === 'Enter') { $('#search').blur(); moveSel(0); } return; }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (state.viewer) { if (e.key === 'ArrowLeft') stepViewer(-1); if (e.key === 'ArrowRight') stepViewer(1); return; }
  if (e.key === '/') { if ($('#search')) { e.preventDefault(); $('#search').focus(); $('#search').select(); } }
  else if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); moveSel(1); }
  else if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); moveSel(-1); }
  else if (e.key === 'Enter') { if (state.sel) openLoopTicket(state.sel); }
  else if (e.key === ',') openSettings();
  else if (e.key === 'p') { panelGivesWay(); openStudio({ tickets: true }); }
  else if (e.key === 'c') { e.preventDefault(); openCoordinator(); }
  else if (state.ticket && /^[1-7]$/.test(e.key) && (!state.detail?.projectOnly || Number(e.key) === 7)) { state.tab = TABS[Number(e.key) - 1]; renderDetail(); onTicketTab(); }
});

async function load() {
  // Projects needs nothing of the loop's model: it opens also when that cannot be had
  try { state.model = await window.lab.model(); } catch (err) { console.error('the loop could not be read', err); if (!state.model) { if (!state.onboarded) { state.onboarded = true; openStudio(); } return; } }
  document.body.classList.toggle('plain-titlebar', state.model.platform !== 'darwin');
  if (state.ticket && !state.model.tickets[state.ticket]) { state.ticket = null; state.detail = null; }
  renderLoop(); renderSide(); renderMain();
  stamp();
  // its folder is gone (deleted, or another project's): there is no Loop page any more, and the tickets are home
  if (studio.open && studio.view === 'loop' && !studio.builder && !hasLoop() && !state.model.failed) { closeStudio(); say("This project's folder has no QA pipeline any more, so the Loop page was closed."); renderStudio(); }
  // the Loop page shows this model: an open one is redrawn with it
  if (studio.open && studio.view === 'loop' && !studio.builder) renderStudio();
  // the open ticket page's lane link follows the model (a renamed test env, a ticket changing lane)
  if (studio.open && studio.pane === 'overview' && typeof laneLinkHtml === 'function') { const n = document.querySelector('#studio [data-s=lane]'); const w = document.createElement('div'); w.innerHTML = studio.sel ? laneLinkHtml(studio.sel) : ''; const m = w.querySelector('[data-s=lane]'); if (`${n?.dataset.lane}|${n?.textContent}` !== `${m?.dataset.lane}|${m?.textContent}`) renderStudio(); }
  // Projects is home: it opens at launch (the first launch starts the project setup there)
  if (!state.onboarded) { state.onboarded = true; openStudio(); }
  if (state.ticket) await loadDetail(); else renderDetail();
}
window.lab.onChanged(() => { load(); if (studio.open && studio.det?.key === shownKey()) readShown(); /* a run's files changed: the counts on the ticket's tabs too */ if (chat.open) refreshCo().then(renderChat); });
window.lab.onJira(async () => { if (state.model) { state.model.jira = (await window.lab.model()).jira; stamp(); } });
window.lab.onOpenSettings(() => openSettings());
// the app menu's setup entry: the 3-step setup (the old onboarding sheet only behind the development flag)
window.lab.onOpenOnboarding(() => { if (studio.data?.legacySetup) openOnboarding(); else openSetup(); });
setInterval(() => { if (state.model) renderLoop(); }, 30_000);
load();
// a typed answer on the board's question panel is kept across redraws
