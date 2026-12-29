// Pull-request comments, for teams whose pre-merge results go on the pull request. Posts only after the approval,
// with a token the person gave (kept in the vault), to the pull request Jira linked to the ticket.
const { lostAnswer, unsureError, unreadable } = require('./jira'); const { onlyThere } = require('./one-host');
const API = 'https://api.github.com'; // (another one is given by a check only)
const PR_URL = /^https:\/\/([a-z\d][a-z\d.-]*)\/(\w[\w.-]*)\/(\w[\w.-]*)\/pull\/(\d+)(?:[/?#].*)?$/i;
// A 403 is also how GitHub says "too many requests": that is no word about the token, and nothing of what was asked for. From
// when it answers again ("after 10:05", or "later" when it does not say), or null: it is not that.
const LIMIT = 'GitHub takes no more requests for now (its rate limit)';
async function limited(res) {
  if (res.status !== 403 && res.status !== 429) return null; const h = (n) => res.headers.get(n); const said = await res.json().then((j) => String(j?.message ?? ''), () => '');
  if (res.status !== 429 && h('x-ratelimit-remaining') !== '0' && !h('retry-after') && !/rate limit|abuse/i.test(said)) return null;
  const s = Number(h('retry-after')); const at = s > 0 ? Date.now() + s * 1000 : Number(h('x-ratelimit-reset')) * 1000; return at > Date.now() ? `after ${new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'later';
}
function createGithub({ token, base = API }) {
  const parse = (url) => { const m = PR_URL.exec(String(url ?? '').trim()); return m && /^(?:www\.)?github\.com$/i.test(m[1]) ? { owner: m[2], repo: m[3], number: Number(m[4]) } : null; };
  return {
    parse,
    async comment(prUrl, markdown) {
      const pr = parse(prUrl); if (!pr) throw new Error('That is not a GitHub pull request address');
      let res;
      try { res = await onlyThere(`${base}/repos/${pr.owner}/${pr.repo}/issues/${pr.number}/comments`, { method: 'POST', headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'test-lab' }, body: JSON.stringify({ body: markdown }), signal: AbortSignal.timeout(20000) }); }
      catch (err) { throw err.elsewhere ? unsureError(err.message, err.unsure) : unsureError('GitHub could not be reached', lostAnswer(err)); }
      { const again = await limited(res); if (again) throw new Error(`${LIMIT}, so the comment was not sent. Send it again ${again}`); }
      if (res.status === 401 || res.status === 403) throw new Error('GitHub refused the token for that repository');
      if (!res.ok) throw unsureError(`GitHub answered ${res.status}`, res.status >= 500);
      const j = await res.json().catch(() => null); if (!j?.html_url) throw unreadable('GitHub');
      return { url: j.html_url };
    },
  };
}

// Where a pull request stands since the build under test was made. Reads only. What it changes is compared, not only its
// last commit: a rebase, or main merged into it, leaves the change as it was tested. Gives { said, hold? }: said is for
// the draft either way, hold is why a person looks first. Not being able to look holds nothing, and is said; once the
// last commit is known to be another one, not being able to compare the two holds.
// github.com is asked with the token the person saved, which goes nowhere else; any other GitHub, or github.com without
// a token, through the person's own gh (its stored sign-in for that host), when there is one.
const runGh = (args, opts) => new Promise((resolve, reject) => { require('node:child_process').execFile('gh', args, { maxBuffer: 64 * 1024 * 1024, windowsHide: true, ...opts }, (err, out) => (err ? reject(err) : resolve(out))); });
const HEX = /^[0-9a-f]{7,40}$/i;
function createPullState({ token = () => null, base = API, gh = null, ms = 10_000 } = {}) {
  // a token in the environment is not tied to a host: gh would send it to whichever one is asked
  const ghEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GH|GITHUB)_(ENTERPRISE_)?TOKEN$/i.test(k)));
  return async ({ url, sha }) => {
    const m = PR_URL.exec(String(url ?? '')); const not = (why) => ({ said: `The pull request was not checked: ${why}.`, unseen: true }); if (!m) return not('its address is not one of GitHub');
    const [, host, owner, repo, n] = m; const own = host.toLowerCase() === 'github.com' ? token() : null; if (!own && !gh) return not('there is no GitHub sign-in to look with');
    const signal = AbortSignal.timeout(ms);
    const inTime = (x) => Promise.race([x, new Promise((_, no) => { const late = () => no(new Error('no answer in time')); if (signal.aborted) late(); else signal.addEventListener('abort', late, { once: true }); })]);
    const get = (what) => inTime((async () => {
      const at = `/repos/${owner}/${repo}/${what}`;
      if (!own) return JSON.parse(await gh(['api', '--method', 'GET', '--hostname', host, at.slice(1)], { env: ghEnv(), signal }).catch((err) => { throw /rate limit/i.test(`${err?.stderr ?? ''} ${err?.message ?? ''}`) ? Object.assign(err, { again: 'later' }) : err; }));
      const res = await onlyThere(`${base}${at}`, { headers: { authorization: `Bearer ${own}`, accept: 'application/vnd.github+json', 'user-agent': 'test-lab' }, signal });
      if (!res.ok) throw Object.assign(new Error(`GitHub answered ${res.status}`), { again: await limited(res) });
      return res.json();
    })());
    let pr; try { pr = await get(`pulls/${n}`); } catch (err) { return not(err.again ? `${LIMIT}. It answers again ${err.again}` : signal.aborted ? 'GitHub gave no answer in time' : `GitHub could not give PR #${n}`); }
    const head = String(pr?.head?.sha ?? '').toLowerCase(); if (!HEX.test(head) || !['open', 'closed'].includes(pr.state)) return not(`GitHub could not give PR #${n}`);
    const tested = HEX.test(sha ?? '') ? sha.toLowerCase() : null; const is = (x) => !!x && !!tested && (x.startsWith(tested) || tested.startsWith(x));
    const name = `PR #${n}`; const short = (x) => x.slice(0, 7); const day = (x) => (x ? ` on ${String(x).slice(0, 10)}` : ''); const wait = (why) => ({ said: why, hold: why });
    const merge = pr.merged && HEX.test(pr.merge_commit_sha ?? '') ? pr.merge_commit_sha.toLowerCase() : null; const mergedOn = pr.merged ? day(pr.merged_at) : '';
    const both = `the tested commit is ${tested ? short(tested) : 'not known'}, its last one is now ${short(head)}`;
    if (pr.state === 'closed' && !pr.merged) return wait(`${name} was closed without a merge${day(pr.closed_at)}: ${both}.`);
    if (!tested) return not(`the run does not say which commit it tested${pr.merged ? `; ${name} was merged${mergedOn}` : ''}`);
    if (is(head)) return { said: pr.merged ? `${name} was merged${mergedOn} with the tested commit ${short(tested)}.` : `${name} is still at the tested commit ${short(tested)}.` };
    const holdsMerge = { said: `The tested build contains the merge of ${name}.` }; if (is(merge)) return holdsMerge;
    try {
      if (merge && ['ahead', 'identical'].includes((await get(`compare/${merge}...${tested}`))?.status)) return holdsMerge;
      // merged: against what it was merged into, for afterwards the branch holds it and nothing is left to compare
      const onto = pr.merged ? (merge ? (await get(`commits/${merge}`))?.parents?.[0]?.sha : null) : encodeURIComponent(pr.base?.ref ?? ''); if (!onto) throw new Error('nothing to compare with');
      const [was, is_] = (await Promise.all([tested, head].map((x) => get(`compare/${onto}...${x}`)))).map(changeOf);
      const but = was.tests === is_.tests ? '' : ', apart from its own tests';
      if (was.product === is_.product) return { said: pr.merged ? `${name} was merged${mergedOn} with the tested change${but} (tested at ${short(tested)}, merged at ${short(head)}).` : `${name} moved from ${short(tested)} to ${short(head)}; what it changes is the same as tested${but}.` };
      return wait(`What ${name} changes is no longer what was tested${pr.merged ? `; it was merged${mergedOn}` : ''}: ${both}.`);
    } catch (err) { return wait(`${name} moved after the tested build${pr.merged ? ` and was merged${mergedOn}` : ''}, and the two could not be compared: ${both}.${err.again ? ` ${LIMIT}. It answers again ${err.again}.` : ''}`); }
  };
}
// What a comparison changes: per file the lines taken out and put in, without where they stand and what is around them.
// The change's own tests are kept apart: they are not in the build, and a rebase often has to adapt them. It throws when
// GitHub leaves something out (300 files are its most; a long file comes without its lines).
const TEST_FILE = /(?:^|\/)(?:tests?|__tests__|androidTest|e2e|specs?)\/|(?:[a-z\d](?:Test|Tests|Spec)|[._-](?:test|spec))\.\w+$/;
function changeOf(r) {
  if (!Array.isArray(r?.files) || r.files.length >= 300) throw new Error('not all of the change was given');
  const lines = (f) => { if (typeof f.patch === 'string') return f.patch.split('\n').filter((l) => /^[+-]/.test(l)); if (f.changes > 0 && !TEST_FILE.test(f.filename)) throw new Error('a file is too large to compare'); return f.status === 'renamed' ? null : f.sha ?? null; };
  const text = (l) => JSON.stringify(l.map((f) => [f.filename, f.status, f.previous_filename ?? null, lines(f)]).sort((x, y) => (x[0] < y[0] ? -1 : 1)));
  return { product: text(r.files.filter((f) => !TEST_FILE.test(f.filename))), tests: text(r.files.filter((f) => TEST_FILE.test(f.filename))) };
}
module.exports = { createGithub, createPullState, runGh };
