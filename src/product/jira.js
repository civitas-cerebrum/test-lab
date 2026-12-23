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
    case 'orderedList': return `${(node.content ?? []).map((li, i) => `${'  '.repeat(depth)}${i + 1}. ${adfText(li.content ?? [], depth + 1).trim()}`).join('\n')}\n\n`;
    case 'codeBlock': return `\`\`\`\n${kids()}\n\`\`\`\n\n`;
    case 'rule': return '---\n\n';
    case 'tableRow': return `${(node.content ?? []).map((c) => adfText(c.content ?? [], depth).trim()).join(' | ')}\n`;
    default: return kids();
  }
}

// Markdown the agent wrote -> ADF: headings, bullets, bold, inline code, paragraphs. Anything else stays text.
function inline(text) {
  const out = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`/g;
  let last = 0; let m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ type: 'text', text: text.slice(last, m.index) });
    out.push(m[1] != null ? { type: 'text', text: m[1], marks: [{ type: 'strong' }] } : { type: 'text', text: m[2], marks: [{ type: 'code' }] });
    last = re.lastIndex;
  }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) });
  return out.length ? out : [{ type: 'text', text: ' ' }];
}
function markdownToAdf(md) {
  const content = [];
  let list = null;
  for (const block of String(md ?? '').replace(/\r/g, '').split(/\n{2,}/)) {
    for (const line of block.split('\n')) {
      const t = line.trimEnd();
      if (!t.trim()) continue;
      const bullet = t.match(/^\s*[-*]\s+(.*)$/);
      const head = t.match(/^(#{1,6})\s+(.*)$/);
      if (bullet) {
        if (!list) { list = { type: 'bulletList', content: [] }; content.push(list); }
        list.content.push({ type: 'listItem', content: [{ type: 'paragraph', content: inline(bullet[1]) }] });
        continue;
      }
      list = null;
      if (head) content.push({ type: 'heading', attrs: { level: Math.min(6, head[1].length) }, content: inline(head[2]) });
      else content.push({ type: 'paragraph', content: inline(t) });
    }
    list = null;
  }
  return { type: 'doc', version: 1, content: content.length ? content : [{ type: 'paragraph', content: [{ type: 'text', text: ' ' }] }] };
}

function createJiraClient({ site, email, token, baseUrl = null, timeoutMs = 15000 }) {
  const base = baseFor(site, baseUrl);
  const auth = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
  // A kept-alive connection can be closed by Jira (or a proxy) just as the next call goes out on it: the call fails
  // before it reaches Jira. A read is sent again once, on a new connection; a write never (it may have been done).
  async function call(method, path, body, again = method === 'GET') {
    let res;
    try {
      res = await fetch(`${base}${path}`, { method, headers: { authorization: auth, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      if (again && err.name !== 'TimeoutError' && err.name !== 'AbortError') return call(method, path, body, false);
      throw new Error(err.name === 'TimeoutError' ? 'Jira did not answer in time' : 'Jira could not be reached'); }
    if (res.status === 401 || res.status === 403) throw new Error(res.status === 401 ? 'Jira refused the sign-in: check the e-mail and the API token' : 'Jira says this account may not do that');
    if (res.status === 404) throw Object.assign(new Error('Jira does not know that address: check the site name'), { status: 404 });
    if (!res.ok) { let msg = ''; try { const j = await res.json(); msg = (j.errorMessages ?? []).concat(Object.values(j.errors ?? {})).join('; '); } catch { /* no body */ } throw new Error(`Jira answered ${res.status}${msg ? `: ${clip(msg, 200)}` : ''}`); }
    if (res.status === 204) return null;
    try { return await res.json(); } catch { return null; }
  }
  const q = (o) => new URLSearchParams(o).toString();
  const shape = (i) => ({
    key: i.key, summary: i.fields?.summary ?? '', status: i.fields?.status?.name ?? null, type: i.fields?.issuetype?.name ?? null,
    assignee: i.fields?.assignee?.displayName ?? null, assigneeId: i.fields?.assignee?.accountId ?? null, parent: i.fields?.parent?.key ?? null,
    updated: i.fields?.updated ?? null, labels: i.fields?.labels ?? [],
  });
  return {
    base,
    myself: async () => { const m = await call('GET', '/rest/api/3/myself'); return { accountId: m.accountId, name: m.displayName, email: m.emailAddress ?? null }; },
    // Jira pages project search at 100; a site with more projects needs every page, or the picker stops partway.
    projects: async () => {
      const all = [];
      for (let startAt = 0, page = 0; page < 50; page += 1) {
        const r = await call('GET', `/rest/api/3/project/search?${q({ startAt, maxResults: 100, orderBy: 'name' })}`);
        const v = r?.values ?? []; all.push(...v);
        if (r?.isLast !== false || !v.length) break;
        startAt += v.length;
      }
      return all.map((p) => ({ key: p.key, name: p.name }));
    },
    // the projects worked in lately, most recent first, to put at the top of a long list; a Jira that does not sort this
    // way costs the hint, never the sign-in
    recentProjects: async () => { try { return ((await call('GET', `/rest/api/3/project/search?${q({ maxResults: 5, orderBy: '-lastIssueUpdatedTime' })}`))?.values ?? []).map((p) => p.key); } catch { return []; } },
    statuses: async (project) => (await call('GET', `/rest/api/3/project/${encodeURIComponent(project)}/statuses`) ?? []).map((t) => ({ type: t.name, subtask: !!t.subtask, statuses: (t.statuses ?? []).map((s) => ({ name: s.name, category: s.statusCategory?.key ?? null })) })),
    // assignable search returns a plain list, one page at a time: keep asking until a short page
    team: async (project) => {
      const all = [];
      for (let startAt = 0, page = 0; page < 25; page += 1) {
        const v = (await call('GET', `/rest/api/3/user/assignable/search?${q({ project, startAt, maxResults: 200 })}`)) ?? [];
        all.push(...v); if (v.length < 200) break; startAt += v.length;
      }
      return all.filter((u) => u.active !== false && u.accountType !== 'app').map((u) => ({ accountId: u.accountId, name: u.displayName }));
    },
    // Custom fields that hold a person (a "Tester" or "QA" picker), which some teams use instead of the assignee.
    userFields: async () => ((await call('GET', '/rest/api/3/field')) ?? []).filter((f) => f.custom && f.schema?.type === 'user' && /^customfield_\d+$/.test(f.id ?? '')).map((f) => ({ id: f.id, name: clip(f.name, 60) })),
    search: async (jql, max = 50) => ((await call('GET', `/rest/api/3/search/jql?${q({ jql, maxResults: max, fields: 'summary,status,issuetype,assignee,parent,updated,labels' })}`))?.issues ?? []).map(shape),
    // who a ticket names in one of its people fields: [{ id, name }] (none: nobody)
    issueUsers: async (key, field) => { const i = await call('GET', `/rest/api/3/issue/${encodeURIComponent(key)}?${q({ fields: field })}`); return [i.fields?.[field] ?? []].flat().filter((u) => u?.accountId).map((u) => ({ id: u.accountId, name: clip(u.displayName ?? '', 80) })); },
    issue: async (key) => {
      let i; try { i = await call('GET', `/rest/api/3/issue/${encodeURIComponent(key)}?${q({ fields: 'summary,status,issuetype,assignee,parent,updated,labels,description' })}`); }
      catch (err) { if (err.status !== 404) throw err; throw Object.assign(new Error(`Jira has no ticket ${key}, or this account may not see it`), { status: 404 }); } // (the site is known to answer by now: it is the ticket that is not there)
      return { ...shape(i), id: i.id ?? null, description: clip(adfText(i.fields?.description).trim(), 20000) };
    },
    // The latest comments, oldest first, as plain text: read for the ticket assistant, never written from it.
    comments: async (key, max = 20) => ((await call('GET', `/rest/api/3/issue/${encodeURIComponent(key)}/comment?${q({ orderBy: '-created', maxResults: max })}`))?.comments ?? [])
      .map((c) => ({ author: c.author?.displayName ?? null, created: c.created ?? null, text: clip(adfText(c.body).trim(), 4000) })).reverse(),
    transitions: async (key) => ((await call('GET', `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`))?.transitions ?? []).map((t) => ({ id: t.id, name: t.name, to: t.to?.name ?? null })),
    transition: (key, id) => call('POST', `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, { transition: { id } }),
    // Defect reporting, after approval only: a sub-task under the ticket or an issue of its own, linked back.
    // a summary up to Jira's 255 characters goes whole (proposed and edited bugs are refused above it, never cut)
    createIssue: async ({ project, type, summary, markdown, parent = null, labels = [] }) => {
      const fields = { project: { key: project }, issuetype: { name: type }, summary: String(summary ?? '').length > 255 ? clip(summary, 254) : String(summary ?? ''), description: markdownToAdf(markdown), ...(labels.length ? { labels } : {}), ...(parent ? { parent: { key: parent } } : {}) };
      const r = await call('POST', '/rest/api/3/issue', { fields });
      return { key: r?.key ?? null, url: r?.key ? `${base}/browse/${r.key}` : null };
    },
    link: (type, from, to) => call('POST', '/rest/api/3/issueLink', { type: { name: type }, inwardIssue: { key: to }, outwardIssue: { key: from } }),
    linkTypes: async () => ((await call('GET', '/rest/api/3/issueLinkType'))?.issueLinkTypes ?? []).map((t) => ({ name: t.name, outward: t.outward, inward: t.inward })),
    attach: async (key, file) => {
      const fs = require('node:fs'); const path = require('node:path');
      const form = new FormData(); form.append('file', new Blob([fs.readFileSync(file)]), path.basename(file));
      let res;
      try { res = await fetch(`${base}/rest/api/3/issue/${encodeURIComponent(key)}/attachments`, { method: 'POST', headers: { authorization: auth, accept: 'application/json', 'X-Atlassian-Token': 'no-check' }, body: form, signal: AbortSignal.timeout(120000) }); }
      catch { throw new Error('Jira could not be reached'); }
      if (!res.ok) throw new Error(`Jira refused the attachment ${path.basename(file)} (${res.status})`);
      return true;
    },
    // The pull requests Jira's development panel shows for a ticket (read-only; empty where nothing is connected).
    pullRequests: async (issueId) => {
      if (!issueId) return [];
      const out = [];
      for (const app of ['GitHub', 'githube', 'bitbucket', 'gitlab']) {
        let r; try { r = await call('GET', `/rest/dev-status/latest/issue/detail?${q({ issueId, applicationType: app, dataType: 'pullrequest' })}`); } catch { continue; }
        for (const d of r?.detail ?? []) for (const pr of d.pullRequests ?? []) out.push({ url: pr.url, name: clip(pr.name, 200), status: pr.status, branch: pr.source?.branch ?? null, repo: pr.repositoryName ?? null });
      }
      return out.slice(0, 10);
    },
    comment: async (key, markdown) => { const c = await call('POST', `/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { body: markdownToAdf(markdown) }); return { id: c?.id ?? null, url: c?.id ? `${base}/browse/${key}?focusedCommentId=${c.id}` : `${base}/browse/${key}` }; },
  };
}

module.exports = { createJiraClient, adfText, markdownToAdf, baseFor };
