// A stand-in Jira Cloud for tests: a small project "SHOP" with a workflow, a team and a few tickets.
const http = require('node:http');
const adfLength = (n) => (n?.text?.length ?? 0) + (n?.content ?? []).reduce((k, x) => k + adfLength(x), 0);
module.exports = function startJira() {
  const statuses = [['To Do', 'new'], ['In Progress', 'indeterminate'], ['Rework', 'indeterminate'], ['In Review', 'indeterminate'], ['Ready for QA', 'indeterminate'], ['Tested', 'done'], ['Done', 'done']].map(([name, key]) => ({ name, statusCategory: { key } }));
  const users = [['u1', 'Tess Tester'], ['u2', 'Dev Devlin'], ['u3', 'Pat Product'], ['u4', 'Dana Developer']].map(([accountId, displayName]) => ({ accountId, displayName, active: true, accountType: 'atlassian' }));
  const issues = {}; let changes = 0; const actor = { accountId: 'u2', accountType: 'atlassian' }; // actor: who changes a status now ('app': an automation)
  // every change of a ticket's status, by a write or by a check that sets its name, is in the ticket's history, as in Jira.
  const track = (key, first) => { let name = first; const log = []; const st = { get name() { return name; }, set name(v) { if (v === name) return; log.push({ id: String(10_000 + (changes += 1)), created: jiraNow(), author: { ...actor }, items: [{ field: 'status', fieldId: 'status', fromString: name, toString: v }] }); name = v; if (issues[key]) issues[key].fields.updated = log.at(-1).created; } }; histories[key] = log; return st; };
  const histories = {};
  const add = (n, summary, status, type, who) => { issues[`SHOP-${n}`] = { key: `SHOP-${n}`, fields: { summary, status: track(`SHOP-${n}`, status), issuetype: { name: type }, assignee: users.find((u) => u.accountId === who) ?? null, updated: `2026-12-${10 + (n % 9)}T10:00:00.000+0000`, labels: [], description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: `As a shopper I want ${summary.toLowerCase()}.` }] }, { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Given a cart, when I pay, then the order is confirmed.' }] }] }] }] } } }; };
  add(101, 'Checkout with a saved card', 'Ready for QA', 'Story', 'u1'); add(102, 'Discount codes at checkout', 'Ready for QA', 'Story', 'u1'); add(103, 'Order history page', 'In Progress', 'Story', 'u2');
  add(104, 'Cart badge shows wrong count', 'Ready for QA', 'Bug', 'u1'); add(105, 'Password reset e-mail', 'In Review', 'Story', 'u4'); add(106, 'Guest checkout', 'Done', 'Story', 'u2'); add(107, 'Platform upgrade', 'Ready for QA', 'Epic', 'u3');
  add(108, 'Discount rounding is off', 'In Progress', 'Rework', 'u2'); add(109, 'Saved card not shown', 'Done', 'Rework', 'u4'); add(110, 'Cart icon misaligned', 'To Do', 'Bug', 'u2');
  const writes = []; const seen = []; const denied = []; const nobody = { as: null }; const pulls = {}; let held = null; const jqls = []; const extraFields = []; // jqls: every query asked; extraFields: more of /field, when a check wants them
  // refusals on demand: the next n attachment uploads or moves fail (product checks set them; window checks GET /__fail)
  // (429: not done, for sure). lost.<what>: the write is done but its answer never arrives (the connection is cut)
  // odd.<what>: the write is done and the answer is this, once: a status (500), 'cut' (it breaks off), 'page' (a proxy's), '{}'
  const fails = { attach: 0, transition: 0, comment: 0, issue: 0, search: 0, link: 0, myself: 0, statuses: 0, pulls: 0 }; const lost = { issue: 0, comment: 0, transition: 0, attach: 0, pr: 0, link: 0 }; const odd = {}; let refusal = 429;
  // something other than Jira answers in its place, with status 200: instead.of(method, path, query) gives the body, or a status (undefined: Jira answers)
  const instead = { of: null }; const PAGE = '<!doctype html><title>Sign in</title><p>Sign in to this network</p>';
  const dead = { on: false }; // nobody gets an answer any more, and nothing more is written
  const clock = { off: 0, dated: true }; const jiraNow = () => new Date(Date.now() + clock.off).toISOString(); // clock.off: how far Jira's clock is from this computer's; dated: its answers say the time
  const waiting = {}; const ops = [['Backlog', 'new'], ['Building', 'indeterminate'], ['Ready to test', 'indeterminate'], ['Shipped', 'done']].map(([name, key]) => ({ name, statusCategory: { key } }));
  const slow = { comment: 0 }; /* the next comment is written only after so many ms, whether or not anybody still waits for the answer */ const attached = {}; let onWrite = null; let onLink = null; // onWrite(kind): a check acts in the middle of a post (awaited before the answer)
  const srv = http.createServer((req, res) => {
    const parts = []; req.on('data', (d) => { parts.push(d); }); req.on('end', async () => {
      if (dead.on) return req.socket.destroy(); const raw = Buffer.concat(parts); const body = raw.toString(); if (!clock.dated) res.sendDate = false; else if (clock.off) res.setHeader('date', new Date(jiraNow()).toUTCString());
      const u = new URL(req.url, 'http://x'); const p = u.pathname; seen.push(`${req.method} ${p}`);
      const wrote = async (kind) => { await onWrite?.(kind); if (dead.on) { req.socket.destroy(); return true; } if (lost[kind] > 0) { lost[kind] -= 1; req.socket.destroy(); return true; }
        const how = odd[kind]; if (!how) return false; delete odd[kind];
        if (how === 'cut') { res.writeHead(201, { 'content-type': 'application/json', 'content-length': '500' }); res.write('{"key":"SHO'); setTimeout(() => res.destroy(), 10); }
        else if (typeof how === 'number') { res.writeHead(how); res.end(); } else { res.writeHead(200); res.end(how === 'page' ? '<html>Sign in</html>' : how); }
        return true; };
      const send = (code, obj) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
      if (p === '/__writes') return send(200, writes);
      if (p === '/__tester') { extraFields.splice(0, 9, { id: 'customfield_10060', name: 'Tester', custom: true, schema: { type: 'user' } }); issues[u.searchParams.get('key')].fields.customfield_10060 = users.find((x) => x.accountId === u.searchParams.get('id')) ?? null; return send(200, {}); }
      if (p === '/__hold') { const go = held; held = u.searchParams.get('fields') ? [] : null; for (const f of go ?? []) f(); return send(200, {}); } // the answer about the fields is kept back until this is asked without ?fields
      if (p === '/__wait') { waiting[u.searchParams.get('project')] = [Number(u.searchParams.get('ms')) || 0, u.searchParams.has('fail')]; return send(200, {}); } // ?project=OPS&ms=900: the next answer about its statuses takes so long (&fail: and is a refusal)
      if (p === '/__status') { issues[u.searchParams.get('key')].fields.status.name = u.searchParams.get('name'); return send(200, {}); } // somebody moved it in Jira
      if (p === '/__slow') { slow.comment = Number(u.searchParams.get('comment')) || 0; return send(200, slow); }
      if (p === '/__fail') { for (const k of Object.keys(fails)) if (u.searchParams.has(k)) fails[k] = Number(u.searchParams.get(k)); if (u.searchParams.has('lost')) lost[u.searchParams.get('lost')] = 1; refusal = Number(u.searchParams.get('code')) || 429; return send(200, fails); } // ?lost=comment: written, but no answer; ?code=400: a refusal that is not "busy"
      if (p === '/__instead') { instead.of = u.searchParams.has('page') ? () => PAGE : null; return send(200, {}); } // ?page: a web page for every answer, until it is asked without
      if (p === '/__signin') { res.setHeader('content-type', 'text/html'); return res.end(PAGE); }
      { const x = p.startsWith('/rest/') ? await instead.of?.(req.method, p, u.searchParams) : undefined; if (x !== undefined) { if (typeof x === 'number') { res.writeHead(x); return res.end(); } if (x === 'redirect') { res.writeHead(302, { location: '/__signin' }); return res.end(); } if (x === 'cut') { res.writeHead(200, { 'content-type': 'application/json', 'content-length': '900' }); res.write('{"issues":['); return setTimeout(() => res.destroy(), 10); } res.writeHead(200, { 'content-type': x.startsWith('<') ? 'text/html' : 'application/json' }); return res.end(x); } }
      // a stand-in GitHub for pull-request comments (TEST_LAB_GITHUB_BASE points here)
      const gh = p.match(/^\/repos\/([\w.-]+)\/([\w.-]+)\/issues\/(\d+)\/comments$/);
      if (gh && req.method === 'POST') { if (req.headers.authorization !== 'Bearer gh-stub-token') return send(401, {}); writes.push({ kind: 'pr-comment', pr: `${gh[1]}/${gh[2]}#${gh[3]}`, body: JSON.parse(body).body }); if (await wrote('pr')) return; return send(201, { html_url: `https://github.com/${gh[1]}/${gh[2]}/pull/${gh[3]}#c1` }); }
      // and for reading one: pulls['owner/repo#n'] = { pr, changes: { <commit>: [files] }, contains: [commits that hold the merge], down, slow }
      const gr = p.match(/^\/repos\/([\w.-]+)\/([\w.-]+)\/(pulls\/(\d+)|commits\/(\w+)|compare\/(.+)\.\.\.(\w+))$/);
      if (gr && req.method === 'GET') {
        if (req.headers.authorization !== 'Bearer gh-stub-token') return send(401, {});
        const x = Object.entries(pulls).find(([k]) => k.startsWith(`${gr[1]}/${gr[2]}#`) && (!gr[4] || k.endsWith(`#${gr[4]}`)))?.[1]; if (!x) return send(404, {});
        if (x.slow) await new Promise((r) => { setTimeout(r, x.slow); }); if (x.down === true || (x.down && p.includes(x.down))) return send(500, {});
        if (gr[4]) return send(200, x.pr); if (gr[5]) return send(200, { sha: gr[5], parents: [{ sha: 'ba5e000' }] });
        if (gr[6] === x.pr.merge_commit_sha) return send(200, { status: x.contains?.includes(gr[7]) ? 'ahead' : 'diverged', files: [] });
        const files = x.changes?.[gr[7]]; return files ? send(200, { status: 'diverged', files }) : send(404, {});
      }
      if (!['qa@example.test:stub-token', 'second@example.test:second-token'].some((x) => req.headers.authorization === `Basic ${Buffer.from(x).toString('base64')}`)) {
        denied.push(p); if (!nobody.as || p === '/rest/api/3/myself') return send(401, {});
        // Jira Cloud as reported (JRACLOUD-97088): a token it does not take counts as nobody signed in
        if (nobody.as === 'header') res.setHeader('x-seraph-loginreason', 'AUTHENTICATED_FAILED');
        return nobody.as === '400' ? send(400, { errorMessages: ["The value 'SHOP' does not exist for the field 'project'."] }) : send(200, { issues: nobody.as === 'header' ? [{ key: 'SHOP-900', fields: { summary: 'Open to everybody' } }] : [], values: [] });
      }
      { const of = p.match(/\/project\/(\w+)\/statuses$/)?.[1]; const w = waiting[of]; if (w) { delete waiting[of]; await new Promise((r) => { setTimeout(r, w[0]); }); if (w[1]) return send(503, { errorMessages: ['Jira is busy. Try again later.'] }); } }
      if (fails.statuses > 0 && /\/statuses$/.test(p)) { fails.statuses -= 1; return send(503, { errorMessages: ['Jira is busy. Try again later.'] }); }
      if (p === '/rest/api/3/myself' && fails.myself > 0) { fails.myself -= 1; return send(503, { errorMessages: ['Jira is busy. Try again later.'] }); }
      if (p === '/rest/api/3/myself') return send(200, { accountId: 'u1', displayName: 'Tess Tester', emailAddress: 'qa@example.test' });
      if (p === '/rest/api/3/project/search') {
        // a big site: 150 projects, served in Jira's pages of at most 100; SHOP sorts last by name
        const all = [{ key: 'OPS', name: 'Operations' }, ...Array.from({ length: 148 }, (_, i) => ({ key: `P${i}`, name: `Project ${String(i).padStart(3, '0')}` })), { key: 'SHOP', name: 'Web shop' }];
        if (u.searchParams.get('orderBy') === '-lastIssueUpdatedTime') return send(200, { startAt: 0, isLast: true, values: [all.at(-1), all[0]] }); // worked in lately: SHOP, then OPS
        const at = Number(u.searchParams.get('startAt') ?? 0); const max = Math.min(Number(u.searchParams.get('maxResults') ?? 50), 100);
        const values = all.slice(at, at + max);
        return send(200, { startAt: at, maxResults: max, total: all.length, isLast: at + values.length >= all.length, values });
      }
      if (p === '/rest/api/3/project/SHOP/statuses') return send(200, [{ name: 'Story', subtask: false, statuses }, { name: 'Bug', subtask: false, statuses }, { name: 'Epic', subtask: false, statuses: statuses.slice(0, 2) }, { name: 'Sub-task', subtask: true, statuses }, { name: 'Rework', subtask: true, statuses: statuses.filter((x) => ['To Do', 'In Progress', 'Done'].includes(x.name)) }]);
      if (p === '/rest/api/3/project/OPS/statuses') return send(200, [{ name: 'Task', subtask: false, statuses: ops }, { name: 'Defect', subtask: false, statuses: ops }]); // another team, other words
      if (p === '/rest/api/3/issueLinkType') return send(200, { issueLinkTypes: [{ name: 'Blocks', outward: 'blocks', inward: 'is blocked by' }, { name: 'Relates', outward: 'relates to', inward: 'relates to' }] });
      if (p === '/rest/api/3/field') { const go = () => send(200, [{ id: 'customfield_10050', name: 'Story points', custom: true, schema: { type: 'number' } }, ...extraFields]); if (held) held.push(go); else go(); return; }
      if (p === '/rest/dev-status/latest/issue/detail' && fails.pulls > 0 && u.searchParams.get('applicationType') === 'GitHub') { fails.pulls -= 1; return send(503, { errorMessages: ['Jira is busy. Try again later.'] }); }
      if (p === '/rest/dev-status/latest/issue/detail') return send(200, u.searchParams.get('applicationType') === 'GitHub' && !odd.noPulls ? { detail: [{ pullRequests: [{ url: 'https://github.com/example-shop/web/pull/42', name: 'Discount codes', status: 'OPEN', source: { branch: 'feature/discounts' }, repositoryName: 'example-shop/web' }] }] } : { detail: [] });
      if (p === '/rest/api/3/issue' && req.method === 'POST') {
        const f = JSON.parse(body).fields;
        if (String(f.summary).includes('[stub:refuse]')) return send(400, { errors: { components: 'Component/s is required.' } });
        if (fails.issue > 0) { fails.issue -= 1; return send(429, { errorMessages: ['Jira is busy. Try again.'] }); }
        const n = 500 + writes.filter((w) => w.kind === 'issue').length; const key = `SHOP-${n}`;
        issues[key] = { key, id: String(n), fields: { summary: f.summary, status: { name: 'To Do' }, issuetype: { name: f.issuetype.name }, parent: f.parent ? { key: f.parent.key } : undefined, labels: f.labels ?? [], updated: '2026-12-14T10:00:00.000+0000', created: '2026-12-14T10:00:00.000+0000', assignee: null, description: f.description } };
        writes.push({ kind: 'issue', key, type: f.issuetype.name, parent: f.parent?.key ?? null, summary: f.summary, labels: f.labels ?? [] }); if (await wrote('issue')) return; return send(201, { key, id: String(n) });
      }
      if (p === '/rest/api/3/issueLink' && req.method === 'POST') { const b = JSON.parse(body); await onLink?.(); if (fails.link > 0) { fails.link -= 1; return send(429, { errorMessages: ['Jira is busy. Try again.'] }); } writes.push({ kind: 'link', type: b.type.name, from: b.outwardIssue.key, to: b.inwardIssue.key }); if (await wrote('link')) return; return send(201); }
      const at = p.match(/^\/rest\/api\/3\/issue\/(SHOP-\d+)\/attachments$/);
      if (at && req.method === 'POST' && fails.attach > 0) { fails.attach -= 1; return send(429, { errorMessages: ['Jira is busy. Try again later.'] }); }
      if (at && req.method === 'POST') { const name = (body.match(/filename="([^"]+)"/) ?? [])[1] ?? '?'; writes.push({ kind: 'attachment', key: at[1], name, content: (body.match(/\r\n\r\n([\s\S]*)\r\n--[^\r\n]*--\s*$/) ?? [])[1] ?? null, token: req.headers['x-atlassian-token'] }); const bin = raw.toString('latin1'); const from = bin.indexOf('\r\n\r\n') + 4; const size = bin.lastIndexOf('\r\n--') - from; (attached[at[1]] ??= []).push({ filename: name, size, created: jiraNow() }); if (await wrote('attach')) return; return send(200, [{ filename: name }]); }
      if (p === '/rest/api/3/user/assignable/search') {
        // project BIG has 450 assignable people, served 200 at a time like Jira
        const pool = u.searchParams.get('project') === 'BIG' ? Array.from({ length: 450 }, (_, i) => ({ accountId: `big-${i}`, displayName: `Person ${i}`, active: true, accountType: 'atlassian' })) : users;
        const at = Number(u.searchParams.get('startAt') ?? 0); const max = Number(u.searchParams.get('maxResults') ?? 50);
        return send(200, pool.slice(at, at + max));
      }
      if (p === '/rest/api/3/search/jql') {
        const jql = u.searchParams.get('jql') ?? ''; jqls.push(jql);
        if (/status in \(\s*\)/.test(jql)) return send(400, { errorMessages: ["Error in the JQL Query: Expecting either a value, list or function but got ')'."] }); // as Jira answers a stage without a status
        { const no = jql.match(/"(Gone status[^"]*)"/); if (no) return send(400, { errorMessages: [`The value '${no[1]}' does not exist for the field 'status'.`] }); } // a status nobody has in Jira any more
        if (fails.search > 0 && /summary ~|linkedIssues/.test(jql)) { fails.search -= 1; return send(400, { errorMessages: ['The search is not available.'] }); }
        let list = Object.values(issues);
        if (/statusCategory != Done/.test(jql)) list = list.filter((i) => i.fields.status.name !== 'Done');
        const li = jql.match(/linkedIssues\("([^"]+)"\)/); if (li) list = list.filter((i) => i.key !== li[1]).filter((i) => i.fields.parent?.key === li[1] || writes.some((w) => w.kind === 'link' && [w.from, w.to].includes(li[1]) && [w.from, w.to].includes(i.key)));
        const st = jql.match(/status in \(([^)]*)\)/); if (st) { const names = [...st[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]); list = list.filter((i) => names.includes(i.fields.status.name)); }
        const ty = jql.match(/issuetype in \(([^)]*)\)/); if (ty) { const names = [...ty[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]); list = list.filter((i) => names.includes(i.fields.issuetype.name)); }
        const ty1 = jql.match(/issuetype = "([^"]+)"/); if (ty1) list = list.filter((i) => i.fields.issuetype.name === ty1[1]);
        const st1 = jql.match(/status = "([^"]+)"/); if (st1) list = list.filter((i) => i.fields.status.name === st1[1]);
        const nst = jql.match(/status not in \(([^)]*)\)/); if (nst) { const names = [...nst[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]); list = list.filter((i) => !names.includes(i.fields.status.name)); }
        const tx = jql.match(/text ~ "([^"]+)"/); if (tx) list = list.filter((i) => i.fields.summary.toLowerCase().includes(tx[1].toLowerCase()));
        const k1 = jql.match(/^key = "([^"]+)"$/); if (k1) { if (!issues[k1[1]]) return send(400, { errorMessages: [`An issue with key '${k1[1]}' does not exist for field 'key'.`] }); list = list.filter((i) => i.key === k1[1]); }
        const kr = jql.match(/key >= "([A-Z]+)-(\d+)" AND key <= "[A-Z]+-(\d+)"/); if (kr) list = list.filter((i) => { const [pk, n] = i.key.split('-'); return pk === kr[1] && Number(n) >= Number(kr[2]) && Number(n) <= Number(kr[3]); });
        const nl = jql.match(/labels not in \("([^"]+)"\)/); if (nl) list = list.filter((i) => !(i.fields.labels ?? []).includes(nl[1]));
        const ka = jql.match(/\) AND key = "([^"]+)"$/); if (ka) list = list.filter((i) => i.key === ka[1]);
        const at = Number(u.searchParams.get('nextPageToken') ?? 0); const max = Math.min(Number(u.searchParams.get('maxResults') ?? 50), 100); const last = at + max >= list.length; // in pages of at most 100, as Jira does
        return send(200, { issues: list.slice(at, at + max), isLast: last, ...(last ? {} : { nextPageToken: String(at + max) }) });
      }
      const cl = p.match(/^\/rest\/api\/3\/issue\/(SHOP-\d+)\/changelog$/); if (cl) { const all = histories[cl[1]] ?? []; const startAt = Number(u.searchParams.get('startAt') ?? 0); const values = all.slice(startAt, startAt + Math.min(100, Number(u.searchParams.get('maxResults') ?? 100))); return send(200, { startAt, maxResults: 100, total: all.length, isLast: startAt + values.length >= all.length, values }); } // from the oldest on
      const m = p.match(/^\/rest\/api\/3\/issue\/(SHOP-\d+)(\/comment|\/transitions)?$/);
      if (m && issues[m[1]]) {
        const i = issues[m[1]];
        if (!m[2]) return send(200, { id: i.id ?? m[1].replace(/\D/g, ''), ...i, fields: { ...i.fields, attachment: attached[m[1]] ?? [], issuelinks: writes.filter((w) => w.kind === 'link' && [w.from, w.to].includes(m[1])).map((w) => ({ type: { name: w.type }, ...(w.from === m[1] ? { inwardIssue: { key: w.to } } : { outwardIssue: { key: w.from } }) })) } });
        if (m[2] === '/comment' && req.method === 'GET') return send(200, { comments: [...writes.filter((w) => w.kind === 'comment' && w.key === m[1]).map((w) => ({ author: { displayName: 'Test Lab' }, created: w.created ?? '2026-12-01T10:00:00.000Z', body: w.body })), { author: { displayName: 'Dev Person' }, created: '2026-11-30T09:00:00.000Z', body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Fixed in build 412, please retest the coupon path.' }] }] } }].reverse() });
        if (m[2] === '/comment' && req.method === 'POST' && fails.comment > 0) { fails.comment -= 1; return send(refusal, { errorMessages: ['Jira is busy. Try again.'] }); }
        if (m[2] === '/comment' && req.method === 'POST') { const b = JSON.parse(body); if (adfLength(b.body) > 32_767) return send(400, { errors: { comment: 'The entered text is too long. It exceeds the allowed limit of 32,767 characters.' } }); if (slow.comment) { const ms = slow.comment; slow.comment = 0; await new Promise((r) => { setTimeout(r, ms); }); } writes.push({ kind: 'comment', key: m[1], body: b.body, created: jiraNow() }); if (await wrote('comment')) return; return send(201, { id: String(9000 + writes.length) }); }
        if (m[2] === '/transitions' && req.method === 'GET') return send(200, { transitions: [{ id: '31', name: 'Pass', to: { name: 'Tested', statusCategory: { key: 'done' } } }, { id: '41', name: 'Send back', to: { name: 'Rework', statusCategory: { key: 'indeterminate' } } }, { id: '51', name: 'Close', to: { name: 'Done', statusCategory: { key: 'done' } } }, { id: '61', name: 'To test', to: { name: 'Ready for QA', statusCategory: { key: 'indeterminate' } } }] });
        if (m[2] === '/transitions' && req.method === 'POST' && fails.transition > 0) { fails.transition -= 1; return send(429, { errorMessages: ['Jira is busy. Try again later.'] }); }
        if (m[2] === '/transitions' && req.method === 'POST') { const b = JSON.parse(body); const to = { 31: 'Tested', 41: 'Rework', 51: 'Done', 61: 'Ready for QA' }[b.transition.id] ?? 'Rework'; i.fields.status.name = to; writes.push({ kind: 'move', key: m[1], to }); if (await wrote('transition')) return; return send(204); }
      }
      send(404, { errorMessages: ['not found'] });
    });
  });
  return new Promise((resolve) => srv.listen(Number(process.env.STUB_PORT) || 0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${srv.address().port}`, writes, seen, denied, nobody, jqls, extraFields, issues, fails, slow, lost, odd, instead, PAGE, clock, dead, attached, pulls, histories, actor, during: (fn) => { onWrite = fn; }, beforeLink: (fn) => { onLink = fn; }, close: () => srv.close() })));
};

if (require.main === module) module.exports().then((j) => console.log('stub jira on', j.url));
