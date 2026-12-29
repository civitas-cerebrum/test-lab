// A Jira Cloud client for any site: what the onboarding needs to learn a team's setup, what the pipeline needs
// to find work, and the two writes it may make after an approval (a comment and a status move).
const clip = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n)}…` : t; };

function baseFor(site, override) {
  if (override) return override.replace(/\/$/, '');
  const host = String(site ?? '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(host)) throw new Error('Enter your Jira site, for example yourteam.atlassian.net');
  return `https://${host}`;
}

// Atlassian Document Format -> plain text, enough for a ticket description to be read by the agent.
function adfText(node, depth = 0) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map((n) => adfText(n, depth)).join('');
  const kids = () => adfText(node.content ?? [], depth);
  switch (node.type) {
    case 'text': return node.text ?? '';
    case 'hardBreak': return '\n';
    case 'mention': return node.attrs?.text ?? '@someone';
    case 'emoji': return node.attrs?.text ?? '';
    case 'inlineCard': case 'blockCard': return node.attrs?.url ?? '';
    case 'paragraph': return `${kids()}\n\n`;
    case 'heading': return `${'#'.repeat(node.attrs?.level ?? 2)} ${kids()}\n\n`;
    case 'bulletList': return `${(node.content ?? []).map((li) => `${'  '.repeat(depth)}- ${adfText(li.content ?? [], depth + 1).trim()}`).join('\n')}\n\n`;
    case 'orderedList': return `${(node.content ?? []).map((li, i) => `${'  '.repeat(depth)}${(node.attrs?.order ?? 1) + i}. ${adfText(li.content ?? [], depth + 1).trim()}`).join('\n')}\n\n`;
    case 'codeBlock': return `\`\`\`\n${kids()}\n\`\`\`\n\n`;
    case 'rule': return '---\n\n';
    case 'table': return `${kids()}\n`;
    case 'tableRow': return `${(node.content ?? []).map((c) => adfText(c.content ?? [], depth).trim()).join(' | ')}\n`;
    default: return kids();
  }
}

// Markdown the agent wrote -> ADF: the same conversion the window shows before anything goes.
const { markdownToAdf } = require('../../renderer/jira-text.js');

// A write whose answer never came may still have been done: the error says so (unsure), and nobody sends it again
// without looking first. A connection that was never made cannot have done anything.
const NEVER_LEFT = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT'];
const lostAnswer = (err) => !NEVER_LEFT.includes(err?.cause?.code ?? err?.code);
// kind: what the header says and where it leads ('signin': the token; 'site': the address; 'unreachable': Jira did not answer; 'server': it answered with an error of its own, 5xx)
const refusedSignIn = () => Object.assign(new Error('Jira refused the sign-in: check the e-mail and the API token'), { kind: 'signin' });
const unsureError = (message, unsure, kind = null) => Object.assign(new Error(message), unsure ? { unsure: true } : {}, kind ? { kind } : {});
// A server error (any 5xx) may come after the work was done, and so may a "yes" that does not say what was made.
const unreadable = (who = 'Jira') => Object.assign(unsureError(`${who}'s answer does not say whether it was done`, true), { answered: true });

// Something else can answer in Jira's place, also with status 200: the sign-in page of a network, a proxy, a maintenance
// page. That is no answer, and never "none": what each read must get back stands here, and all of them go through it.
const ODD = 'Something other than Jira answered (a network sign-in, a proxy, a maintenance page?)';
const oddAnswer = () => Object.assign(new Error(ODD), { kind: 'other' });
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x); const isWord = (x) => typeof x === 'string' && x !== ''; const wordOrNone = (x) => x == null || typeof x === 'string';
const listOf = (x, ok) => Array.isArray(x) && x.every(ok);
const isIssue = (i) => isObj(i) && isWord(i.key) && isObj(i.fields) && isWord(i.fields.status?.name) && wordOrNone(i.fields.summary) && listOrNone(i.fields.labels, isWord); // (its status is always asked for)
const NOTHING = Symbol('Jira said yes, without a word'); // how a write is told apart from an answer that is empty for another reason
// (a ticket with its key and its fields is Jira's own answer: a field an admin switched off is left out of it, and that is none)
const isTicket = (r) => isObj(r) && isWord(r.key) && isObj(r.fields); const listOrNone = (x, ok) => x == null || listOf(x, ok);
const MUST = {
  me: (r) => isWord(r?.accountId),
  projects: (r) => listOf(r?.values, (p) => isObj(p) && isWord(p.key)),
  statuses: (r) => listOf(r, (t) => isObj(t) && isWord(t.name) && listOf(t.statuses, (s) => isWord(s?.name))),
  people: (r) => listOf(r, (u) => isWord(u?.accountId)),
  fields: (r) => listOf(r, (f) => isWord(f?.id)),
  // (one that says more are to come and not where they start is a part of the list)
  found: (r) => listOf(r?.issues, isIssue) && (r.nextPageToken == null || isWord(r.nextPageToken)) && !(r.isLast === false && !r.nextPageToken),
  issue: isIssue,
  comments: (r) => listOf(r?.comments, isObj),
  moves: (r) => listOf(r?.transitions, (t) => isObj(t) && (isWord(t.id) || Number.isFinite(t.id))),
  changes: (r) => listOf(r?.values, (h) => isObj(h) && Number.isFinite(Date.parse(h.created)) && listOf(h.items, isObj)) && (Number.isFinite(r.total) || r.isLast === true), // (one of the two must be there: without it nobody can say that the list is whole, and a wait hangs on it)
  links: (r) => isTicket(r) && listOrNone(r.fields.issuelinks, isObj),
  files: (r) => isTicket(r) && listOrNone(r.fields.attachment, (a) => isWord(a?.filename)),
  linkTypes: (r) => listOf(r?.issueLinkTypes, (t) => isWord(t?.name)),
  ticket: isTicket, // asked for one field, which may be a field this Jira does not have
  pulls: (r) => listOf(r?.detail, (d) => isObj(d) && listOrNone(d.pullRequests, isObj)),
};

// How long Jira asks to be left alone (429, also some 503): seconds, or a date as HTTP allows; 0 when it does not say.
const retryAfter = (res) => { const v = res.headers.get('retry-after')?.trim(); if (!v) return 0; const ms = /^\d+$/.test(v) ? Number(v) * 1000 : Date.parse(v) - Date.now(); return ms > 0 ? ms : 0; };

const { onlyThere } = require('./one-host');
// It answered with another host, and nothing went there. A page to sign in at (a network's, a company's) is something else
// answering in Jira's place, and passes by itself; any other host may be the site's new address, which the person can put right
const SIGN_IN_PAGE = /(?:^|[./_-])(?:log-?[io]n|sign-?in|sso|saml2?|oauth2?|auth|authorize|authenticate|adfs|idp|captive|hotspot|(?:captive|guest|wifi)-?portal|portal)(?=$|[./_-])/i;
const signInPage = (u) => !!u && SIGN_IN_PAGE.test(`${u.hostname}${u.pathname}`);
const sentOn = (err) => Object.assign(signInPage(err.to) ? unsureError(`${ODD.slice(0, -1)}; it sends on to ${err.there}, and Test Lab did not go there)`, err.unsure, 'other') : unsureError(err.message, err.unsure, 'site'), { elsewhere: true });

function createJiraClient({ site, email, token, baseUrl = null, timeoutMs = 15000 }) {
  const base = baseFor(site, baseUrl);
  const auth = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
  // A kept-alive connection can be closed by Jira (or a proxy) just as the next call goes out on it: the call fails
  // before it reaches Jira. A read is sent again once, on a new connection; a write never (it may have been done).
  let ahead = 0; // how far Jira's clock is ahead of this computer's, by its last answer (0: it did not say)
  async function call(method, path, body, again = method === 'GET' ? 6 : 0) {
    let res;
    try {
      res = await onlyThere(`${base}${path}`, { method, headers: { authorization: auth, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      if (err.elsewhere) throw sentOn(err);
      // a kept-alive connection the server had closed: there can be several, so a read goes on until it gets a new one. The
      // pause lets the closes that already arrived be noticed. A server that is not there is asked once more only.
      if (again && err.name !== 'TimeoutError' && err.name !== 'AbortError') { await new Promise((r) => { setTimeout(r, 25); }); return call(method, path, body, lostAnswer(err) ? again - 1 : 0); }
      throw unsureError(err.name === 'TimeoutError' ? 'Jira did not answer in time' : 'Jira could not be reached', method !== 'GET' && lostAnswer(err), 'unreachable'); }
    { const at = Date.parse(res.headers?.get?.('date') ?? ''); if (Number.isFinite(at)) ahead = at - Date.now(); }
    // Jira Cloud may take a token it does not accept as nobody signed in, and answer 200 with an empty list or a 400/404:
    // this header then says so. (A write it answered with yes was done, so that stays a yes.)
    if ((method === 'GET' || !res.ok) && /AUTHENTICATED_FAILED|AUTHENTICATION_DENIED/.test(res.headers?.get?.('x-seraph-loginreason') ?? '')) throw refusedSignIn();
    if (res.status === 401 || res.status === 403) throw res.status === 401 ? refusedSignIn() : Object.assign(new Error('Jira says this account may not do that'), { status: 403 });
    if (res.status === 404) throw Object.assign(new Error('Jira does not know that address: check the site name'), { status: 404, kind: 'site', page: !(await res.json().then((j) => isObj(j), () => false)) });
    if (!res.ok) { let msg = ''; try { const j = await res.json(); if (res.status === 400 && !isObj(j)) throw oddAnswer(); msg = (j.errorMessages ?? []).concat(Object.values(j.errors ?? {})).join('; '); } catch { if (res.status === 400) throw oddAnswer(); /* (Jira says what is wrong with a question; the others may come without a word) */ } throw Object.assign(unsureError(`Jira answered ${res.status}${msg ? `: ${clip(msg, 200)}` : ''}`, method !== 'GET' && res.status >= 500, res.status >= 500 ? 'server' : null), { retryAfterMs: retryAfter(res) }); }
    if (res.status === 204) return method === 'GET' ? null : NOTHING;
    // (a zero byte in a ticket's text can be in no program argument and no file name: it is left out, as Jira shows nothing for it)
    if (method === 'GET') { try { return JSON.parse(await res.text(), (_k, v) => (typeof v === 'string' && v.includes('\0') ? v.replaceAll('\0', '') : v)); } catch { return null; } }
    // Jira says yes to a move with 204 and to a link with 201, both without a word; an empty 200 is not from Jira. One that breaks off or is no JSON (a proxy's page) says nothing
    try { const t = await res.text(); return t.trim() ? JSON.parse(t) : res.status === 201 ? NOTHING : null; } catch { throw unreadable(); }
  }
  // the one way to read from Jira: what: which of the answers above it must be
  const read = async (path, what) => { const x = await call('GET', path); if (!MUST[what](x)) throw oddAnswer(); return x; };
  const said = (x) => { if (x !== NOTHING) throw unreadable(); return null; }; // a yes without a word, and nothing else
  const q = (o) => new URLSearchParams(o).toString();
  // a 404 of a call about one ticket is about that ticket, not about the site: it was moved or deleted, or this account no longer sees it
  const gone = (key) => Object.assign(new Error(`Jira has no ticket ${key}, or this account may not see it`), { status: 404 });
  const about = (key, asked) => asked.catch((err) => { throw err.status !== 404 ? err : err.page ? oddAnswer() : gone(key); });
  const shape = (i) => ({
    key: i.key, summary: i.fields?.summary ?? '', status: i.fields?.status?.name ?? null, type: i.fields?.issuetype?.name ?? null,
    assignee: i.fields?.assignee?.displayName ?? null, assigneeId: i.fields?.assignee?.accountId ?? null, parent: i.fields?.parent?.key ?? null,
    updated: i.fields?.updated ?? null, labels: i.fields?.labels ?? [],
  });
  return {
    base,
    myself: async () => { const m = await read('/rest/api/3/myself', 'me'); return { accountId: m.accountId, name: m.displayName, email: m.emailAddress ?? null }; },
    // Jira pages project search at 100; a site with more projects needs every page, or the picker stops partway.
    projects: async () => {
      const all = [];
      for (let startAt = 0, page = 0; page < 50; page += 1) {
        const r = await read(`/rest/api/3/project/search?${q({ startAt, maxResults: 100, orderBy: 'name' })}`, 'projects');
        const v = r.values; all.push(...v);
        if (r.isLast !== false || !v.length) break;
        startAt += v.length;
      }
      return all.map((p) => ({ key: p.key, name: p.name }));
    },
    // the projects worked in lately, most recent first, to put at the top of a long list; a Jira that does not sort this
    // way costs the hint, never the sign-in
    recentProjects: async () => { try { return (await read(`/rest/api/3/project/search?${q({ maxResults: 5, orderBy: '-lastIssueUpdatedTime' })}`, 'projects')).values.map((p) => p.key); } catch { return []; } },
    statuses: async (project) => (await read(`/rest/api/3/project/${encodeURIComponent(project)}/statuses`, 'statuses')).map((t) => ({ type: t.name, subtask: !!t.subtask, statuses: t.statuses.map((s) => ({ name: s.name, category: s.statusCategory?.key ?? null })) })),
    // assignable search returns a plain list, one page at a time: keep asking until a short page
    team: async (project) => {
      const all = [];
      for (let startAt = 0, page = 0; page < 25; page += 1) {
        const v = await read(`/rest/api/3/user/assignable/search?${q({ project, startAt, maxResults: 200 })}`, 'people');
        all.push(...v); if (v.length < 200) break; startAt += v.length;
      }
      return all.filter((u) => u.active !== false && u.accountType !== 'app').map((u) => ({ accountId: u.accountId, name: u.displayName }));
    },
    // Custom fields that hold a person (a "Tester" or "QA" picker), which some teams use instead of the assignee.
    userFields: async () => (await read('/rest/api/3/field', 'fields')).filter((f) => f.custom && f.schema?.type === 'user' && /^customfield_\d+$/.test(f.id ?? '')).map((f) => ({ id: f.id, name: clip(f.name, 60) })),
    // nothing found, or a query Jira does not take, can also mean that it took nobody as signed in: /myself answers that
    // fresh: ids of issues Jira answers about as they are now (its search otherwise runs a little behind a change)
    search: async (jql, max = 50, { fresh = [] } = {}) => {
      const who = () => read('/rest/api/3/myself', 'me'); let r;
      try { r = await read(`/rest/api/3/search/jql?${q({ jql, maxResults: max, fields: 'summary,status,issuetype,assignee,parent,updated,labels', ...(/^\d+$/.test(fresh[0] ?? '') ? { reconcileIssues: fresh[0] } : {}) })}`, 'found'); } catch (err) { if (/^Jira answered 400/.test(err.message)) await who(); throw err; }
      const found = r.issues.map(shape); if (!found.length) await who(); return found;
    },
    // What a query finds, page by page, up to max: { issues, more }. more: Jira has others beyond these, so a ticket that is
    // not among them may still match. An issue that moved to a later page while they were read is there once.
    upTo: async (jql, max = 500) => {
      const who = () => read('/rest/api/3/myself', 'me'); const all = new Map(); let next = null; let more = false;
      do {
        let r; try { r = await read(`/rest/api/3/search/jql?${q({ jql, maxResults: 100, fields: 'summary,status,issuetype,assignee,parent,updated,labels', ...(next ? { nextPageToken: next } : {}) })}`, 'found'); } catch (err) { if (/^Jira answered 400/.test(err.message)) await who(); throw err; }
        const had = all.size; for (const i of r.issues.map(shape)) all.set(i.key, i);
        next = r.isLast === true ? null : r.nextPageToken ?? null; more = !!next;
        if (all.size === had) break; // a page with nothing new: asking on would not end
      } while (next && all.size < max);
      if (!all.size) await who(); return { issues: [...all.values()].slice(0, max), more: more || all.size > max };
    },
    // who a ticket names in one of its people fields: [{ id, name }] (none: nobody)
    issueUsers: async (key, field) => { const i = await read(`/rest/api/3/issue/${encodeURIComponent(key)}?${q({ fields: field })}`, 'ticket'); return [i.fields[field] ?? []].flat().filter((u) => u?.accountId).map((u) => ({ id: u.accountId, name: clip(u.displayName ?? '', 80) })); },
    // every issue a query finds; more than max is an error, so nobody takes a part for the whole
    searchAll: async (jql, max = 500) => {
      const all = []; let next = null;
      do {
        const r = await read(`/rest/api/3/search/jql?${q({ jql, maxResults: 100, fields: 'summary,status,issuetype,parent', ...(next ? { nextPageToken: next } : {}) })}`, 'found');
        all.push(...r.issues.map(shape)); next = r.nextPageToken ?? null;
        if (all.length > max || (next && all.length >= max)) throw new Error(`more than ${max} issues match`);
      } while (next);
      return all;
    },
    issue: async (key) => {
      // without its status nobody can say that the team's never-touch rules allow a write
      const i = await about(key, read(`/rest/api/3/issue/${encodeURIComponent(key)}?${q({ fields: 'summary,status,issuetype,assignee,parent,updated,labels,description' })}`, 'issue'));
      return { ...shape(i), id: i.id ?? null, description: clip(adfText(i.fields?.description).trim(), 20000) };
    },
    // The latest comments, oldest first, as plain text: read to find out whether a comment had arrived.
    comments: async (key, max = 20) => (await about(key, read(`/rest/api/3/issue/${encodeURIComponent(key)}/comment?${q({ orderBy: '-created', maxResults: max })}`, 'comments'))).comments
      .map((c) => ({ author: c.author?.displayName ?? null, created: c.created ?? null, text: clip(adfText(c.body).trim(), 4000) })).reverse(),
    transitions: async (key) => (await about(key, read(`/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, 'moves'))).transitions.map((t) => ({ id: t.id, name: t.name, to: t.to?.name ?? null, toId: t.to?.id ?? null, category: t.to?.statusCategory?.key ?? null })),
    // Where a ticket is now, and its last changes of status, oldest first, each with Jira's own time: read from the ticket
    // itself, not from the search, which can run a minute behind a move. (Jira lists a ticket's changes from the oldest on, so the last page is what is read.)
    clockAhead: () => (Math.abs(ahead) > 5000 ? ahead : 0), // (its answers name whole seconds, and take some time to arrive)
    statusHistory: async (key) => {
      const at = `/rest/api/3/issue/${encodeURIComponent(key)}`; const f = (await about(key, read(`${at}?${q({ fields: 'status' })}`, 'issue'))).fields.status;
      const page = (startAt) => about(key, read(`${at}/changelog?${q({ startAt, maxResults: 100 })}`, 'changes'));
      let r = await page(0); let had = r.values; for (let n = 0; n < 3 && r.total > (r.startAt ?? 0) + r.values.length && r.values.length; n += 1) { r = await page(Math.max((r.startAt ?? 0) + r.values.length, r.total - 100)); had = [...had, ...r.values]; }
      const all = had.flatMap((h) => h.items.filter((x) => (x.fieldId ?? x.field) === 'status').map((x) => ({ at: Date.parse(h.created), n: Number(h.id) || 0, to: x.toString, toId: x.to ?? null, app: h.author?.accountType === 'app', who: h.author?.accountId ?? null })));
      return { status: f.name, statusId: f.id ?? null, changes: all.sort((x, y) => x.at - y.at || x.n - y.n) };
    },
    transition: async (key, id) => said(await about(key, call('POST', `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, { transition: { id } }))),
    // Defect reporting, after approval only: a sub-task under the ticket or an issue of its own, linked back.
    // a summary up to Jira's 255 characters goes whole (proposed and edited bugs are refused above it, never cut)
    createIssue: async ({ project, type, summary, markdown, parent = null, labels = [] }) => {
      const fields = { project: { key: project }, issuetype: { name: type }, summary: String(summary ?? '').length > 255 ? clip(summary, 254) : String(summary ?? ''), description: markdownToAdf(markdown), ...(labels.length ? { labels } : {}), ...(parent ? { parent: { key: parent } } : {}) };
      const r = await call('POST', '/rest/api/3/issue', { fields }); if (!r?.key) throw unreadable();
      return { key: r.key, url: `${base}/browse/${r.key}` };
    },
    link: async (type, from, to) => said(await about(`${from} or ${to}`, call('POST', '/rest/api/3/issueLink', { type: { name: type }, inwardIssue: { key: to }, outwardIssue: { key: from } }))),
    // What a ticket is linked to, to look before a link whose answer was lost is sent again.
    linked: async (key) => ((await about(key, read(`/rest/api/3/issue/${encodeURIComponent(key)}?${q({ fields: 'issuelinks' })}`, 'links'))).fields.issuelinks ?? []).map((l) => ({ type: l.type?.name ?? null, key: (l.inwardIssue ?? l.outwardIssue)?.key ?? null })),
    linkTypes: async () => (await read('/rest/api/3/issueLinkType', 'linkTypes')).issueLinkTypes.map((t) => ({ name: t.name, outward: t.outward, inward: t.inward })),
    attach: async (key, file, bytes = null) => { // bytes: the file as it was looked through, whatever lies there by now
      const fs = require('node:fs'); const path = require('node:path');
      const form = new FormData(); form.append('file', new Blob([bytes ?? fs.readFileSync(file)]), path.basename(file));
      let res;
      try { res = await onlyThere(`${base}/rest/api/3/issue/${encodeURIComponent(key)}/attachments`, { method: 'POST', headers: { authorization: auth, accept: 'application/json', 'X-Atlassian-Token': 'no-check' }, body: form, signal: AbortSignal.timeout(120000) }); }
      catch (err) { throw err.elsewhere ? sentOn(err) : unsureError('Jira could not be reached', lostAnswer(err)); }
      if (res.status === 404) throw gone(key); if (!res.ok) throw unsureError(`Jira refused the attachment ${path.basename(file)} (${res.status})`, res.status >= 500);
      let made = null; try { made = await res.json(); } catch { made = null; }
      if (!listOf(made, isObj) || !made.length || !(made[0].id || made[0].filename)) throw unreadable();
      return true;
    },
    // What a ticket has attached, to look before an upload whose answer was lost is sent again.
    attachments: async (key) => ((await about(key, read(`/rest/api/3/issue/${encodeURIComponent(key)}?${q({ fields: 'attachment' })}`, 'files'))).fields.attachment ?? []).map((a) => ({ name: a.filename, size: a.size ?? null, created: a.created ?? null })),
    // The pull requests Jira's development panel shows for a ticket (read-only; empty where nothing is connected). unread: the
    // places it could not be asked about now. That is not the same as none; a clear no (not connected, not allowed) is.
    pullRequests: async (issueId) => {
      if (!issueId) return [];
      const out = []; const unread = [];
      for (const app of ['GitHub', 'githube', 'bitbucket', 'gitlab']) {
        let r; try { r = await read(`/rest/dev-status/latest/issue/detail?${q({ issueId, applicationType: app, dataType: 'pullrequest' })}`, 'pulls'); } catch (err) { if (err.page || ![403, 404].includes(err.status) && !/^Jira answered 4(?!08|29)/.test(err.message)) unread.push(app); continue; }
        for (const d of r.detail) for (const pr of d.pullRequests ?? []) out.push({ url: pr.url, name: clip(pr.name, 200), status: pr.status, branch: pr.source?.branch ?? null, repo: pr.repositoryName ?? null });
      }
      return Object.assign(out.slice(0, 10), { unread });
    },
    comment: async (key, markdown) => { const c = await about(key, call('POST', `/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { body: markdownToAdf(markdown) })); if (!c?.id) throw unreadable(); return { id: c.id, url: `${base}/browse/${key}?focusedCommentId=${c.id}` }; },
  };
}

module.exports = { createJiraClient, adfText, markdownToAdf, baseFor, lostAnswer, unsureError, unreadable, oddAnswer };
