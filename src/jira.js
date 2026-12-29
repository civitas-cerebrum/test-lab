const legacy = require('./legacy');
// Ticket titles from Jira. Optional: read-only GET requests with the user's own token, a short
// timeout, and every failure swallowed, so without a network the app behaves exactly as before.
const fs = require('node:fs');
const path = require('node:path');
const { plain, obj, when, wordsOf, parsed } = require('./shape');

const TIMEOUT_MS = 8000;
const BATCH = 60;

function createJira({ cacheFile, site, credentials, baseUrl = null }) {
  let cache = { issues: {}, fetchedAt: null };
  // (only what has the right form: the loop's titles come from here)
  try { const j = parsed(fs.readFileSync(cacheFile, 'utf8')); cache = { fetchedAt: when(j?.fetchedAt), issues: Object.fromEntries(Object.entries(obj(j?.issues) ?? {}).filter(([, i]) => plain(i)).map(([k, i]) => [k, { ...wordsOf(i, ['summary', 'status', 'type', 'parent']), at: when(i.at) }])) }; } catch { /* no cache yet */ }
  const status = { state: 'idle', lastError: null, lastOk: cache.fetchedAt, busy: false };
  const base = () => baseUrl ?? (site() ? `https://${site()}` : null);

  async function call(url, { email, token }) {
    const res = await fetch(url, {
      headers: { Authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error',
    });
    if (!res.ok) { const err = new Error(`Jira answered ${res.status}`); err.status = res.status; throw err; }
    return res.json();
  }

  // One unknown key fails a whole "key in (…)" search, so a failing batch is halved until the bad key is alone.
  async function batch(keys, creds, out) {
    if (!keys.length) return;
    const q = new URLSearchParams({ jql: `key in (${keys.join(',')})`, fields: 'summary,status,issuetype,parent', maxResults: '100' });
    try {
      const page = await call(`${base()}/rest/api/3/search/jql?${q}`, creds);
      if (!Array.isArray(page?.issues) || !page.issues.every((i) => typeof i?.key === 'string')) throw new Error('that is not Jira\'s answer'); // (a page of a proxy or a network: nothing is taken from it)
      for (const i of page.issues) {
        out[i.key] = { summary: i.fields?.summary ?? null, status: i.fields?.status?.name ?? null, type: i.fields?.issuetype?.name ?? null, parent: i.fields?.parent?.key ?? null, at: new Date().toISOString() };
      }
    } catch (err) {
      if (err.status !== 400) throw err;
      if (keys.length === 1) { if ((out.__rejected = (out.__rejected ?? 0) + 1) > 12) throw err; return; } // many rejections: the query itself is at fault

      await batch(keys.slice(0, keys.length >> 1), creds, out);
      await batch(keys.slice(keys.length >> 1), creds, out);
    }
  }

  // Resolves to the number of tickets updated; never rejects.
  async function refresh(keys, { force = false } = {}) {
    const creds = credentials();
    if (status.busy) return 0;
    if (!base() || !creds.email || !creds.token) { status.state = 'not set up'; return 0; }
    const day = Date.now() - 24 * 3600e3;
    const want = [...new Set(keys)].filter((k) => /^[A-Z][A-Z0-9]+-\d+$/.test(k) && (force || !cache.issues[k] || !(Date.parse(cache.issues[k].at) >= day)));
    if (!want.length) return 0;
    status.busy = true;
    const got = {};
    try {
      for (let i = 0; i < want.length; i += BATCH) await batch(want.slice(i, i + BATCH), creds, got);
      status.state = 'ok'; status.lastError = null; status.lastOk = new Date().toISOString();
    } catch (err) {
      status.state = 'unreachable';
      status.lastError = err.status === 401 || err.status === 403 ? 'Jira refused the email or token' : err.name === 'TimeoutError' ? 'Jira did not answer in time' : 'Jira could not be reached';
    } finally { status.busy = false; }
    delete got.__rejected;
    const n = Object.keys(got).length;
    if (n) {
      Object.assign(cache.issues, got);
      cache.fetchedAt = status.lastOk;
      try { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify(cache)); } catch { /* the cache is a convenience */ }
    }
    return n;
  }

  async function test({ email, token } = {}) {
    const creds = { ...credentials(), ...(email ? { email } : {}), ...(token ? { token } : {}) };
    if (!base()) return { ok: false, error: `The Jira site is not known: the ${legacy.NAME} plugin is not installed` };
    if (!creds.email || !creds.token) return { ok: false, error: 'Enter the email and the token first' };
    try { const me = await call(`${base()}/rest/api/3/myself`, creds); if (typeof me?.accountId !== 'string') throw new Error('that is not Jira\'s answer'); return { ok: true, name: me.displayName ?? me.emailAddress ?? 'signed in' }; }
    catch (err) { return { ok: false, error: err.status === 401 || err.status === 403 ? 'Jira refused this email and token' : err.name === 'TimeoutError' ? 'Jira did not answer in time' : 'Jira could not be reached' }; }
  }

  return { refresh, test, issues: () => cache.issues, status: () => ({ ...status, cached: Object.keys(cache.issues).length, site: site() }) };
}

module.exports = { createJira };
