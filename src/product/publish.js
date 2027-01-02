// Pushes and pull requests a run may ask for. A run itself can never publish: its deny rules and its guard refuse that,
// whatever a project allows. It writes a request, a small file in its own folder, and Test Lab does the publishing,
// building the command from the request's checked parts. Nothing a run writes becomes an argument unread, and nothing a
// run can change on disk takes part: the push is made from an empty repository of Test Lab's own that only borrows the
// project's objects, because the project's .git/config and hooks can name programs to start, and a run can write there.
//   publish-requests/<n>.json          {"kind":"push","remote","branch"} or {"kind":"pr","repo","head","base","title","bodyFile"}
//   publish-requests/<n>.result.json   {"state":"done", …}, {"state":"refused","reason"} or {"state":"unsure","reason"}: it may have gone through
const fs = require('node:fs'); const path = require('node:path'); const os = require('node:os');
const { runCommand } = require('./custom-exec');
const { secretName } = require('./secrets'); const { branchProblem, fits, repoOf, repoOfUrl, MAIN } = require('./publish-rules');

const FIELDS = { push: ['kind', 'remote', 'branch'], pr: ['kind', 'repo', 'head', 'base', 'title', 'bodyFile'] };
const MAX_REQUESTS = 20; const MAX_SIZE = 16 * 1024; const BODY_MAX = 60000; const HALF_WRITTEN_MS = 3000;
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const inside = (child, parent) => { const r = path.relative(parent, child); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
const no = (reason) => ({ ok: false, reason }); const unsure = (reason) => ({ ok: false, unsure: true, reason });
// The folder one push or pull request was made from. On Windows a git that is just ending, or was stopped, still holds it:
// tried again for some seconds. Whatever comes of it, the answer stays what git or GitHub said: a push that went through is
// never told as one that could not be done.
const clear = (dir) => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});

// The requests of a run nobody has answered yet: [{ n, file }]. `known`: the numbers already taken up. A number has one
// way to be written (1.json, never 01.json), so each file is one request on the ticket and one of the run's twenty.
function pending(folder, known = []) {
  const dir = path.join(folder, 'publish-requests');
  try { if (!fs.lstatSync(dir).isDirectory()) return []; return fs.readdirSync(dir).map((f) => /^([1-9]\d{0,3})\.json$/.exec(f)).filter((m) => m && !known.includes(Number(m[1]))).map((m) => ({ n: Number(m[1]), file: path.join(dir, m[0]) })).sort((a, b) => a.n - b.n); } catch { return []; }
}
// One request read and its shape checked: { ok, r } or { ok: false, reason } or { wait } while it may still be being written
function readRequest(file, now = Date.now()) {
  let st; try { st = fs.lstatSync(file); } catch { return { wait: true }; }
  if (!st.isFile()) return no('the request is not a plain file'); if (st.size > MAX_SIZE) return no('the request is larger than 16 kB');
  let r; try { r = require('../text-file').readJsonFile(file); } catch { return now - st.mtimeMs < HALF_WRITTEN_MS ? { wait: true } : no('the request is not JSON'); }
  const fields = r && typeof r === 'object' && !Array.isArray(r) ? Object.hasOwn(FIELDS, r.kind) && FIELDS[r.kind] : null; if (!fields) return no('"kind" must be "push" or "pr"');
  const extra = Object.keys(r).filter((k) => !fields.includes(k)); if (extra.length) return no(`"${extra[0].slice(0, 40)}" is not a field of a ${r.kind} request (they are ${fields.join(', ')}); there is no force, tag or delete`);
  const missing = fields.find((k) => typeof r[k] !== 'string' || !r[k].trim()); if (missing) return no(`"${missing}" is missing`);
  return { ok: true, r };
}
// The answer, beside the request. The folder is the run's: it may have put a link in its place, or something of its own
// where the answer goes. A link is never followed and a folder never removed; then there is no answer, and the ticket still says it.
function answer(folder, n, o) {
  const box = path.join(folder, 'publish-requests'); const to = path.join(box, `${n}.result.json`);
  try {
    const at = real(folder); if (!at || real(box) !== path.join(at, 'publish-requests')) return false;
    let there = null; try { there = fs.lstatSync(to); } catch { /* nothing yet */ } if (there?.isDirectory()) return false; if (there) fs.unlinkSync(to);
    fs.writeFileSync(to, `${JSON.stringify(o, null, 2)}\n`, { flag: 'wx' }); return true;
  } catch { return false; }
}
// In plain words, what a request asks for
const what = (r) => (r.kind === 'push' ? `push ${r.branch} to ${r.remote}` : `open a pull request in ${r.repo} from ${r.head} to ${r.base}`);

// bins: { git: [program, …], gh: [program, …] }, or null when there is nothing to publish with (a test launch without stand-ins)
// home: the folder the working folders are made in. Only Test Lab uses it, so what a quit or a crash left there goes at the next start (tidy)
function createPublisher({ bins = { git: ['git'], gh: ['gh'] }, timeoutSec = 120, home = null } = {}) {
  const workIn = (name) => { if (home) fs.mkdirSync(home, { recursive: true, mode: 0o700 }); return fs.mkdtempSync(path.join(home ?? os.tmpdir(), name)); };
  const tidy = async () => { if (!home) return; let l; try { l = fs.readdirSync(home); } catch { return; } for (const f of l) if (/^testlab-(push|pr)-/.test(f)) await clear(path.join(home, f)); };
  // the person's own sign-in, never a question on a screen nobody sees, and none of the GIT_… settings of whoever started Test Lab
  const env = () => ({ ...Object.fromEntries(Object.keys(process.env).filter((k) => /^GIT_/i.test(k)).map((k) => [k, undefined])), GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', SSH_ASKPASS_REQUIRE: 'never', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' });
  const start = (bin, args, cwd, mask, more = {}) => runCommand({ argv: [...bin, ...args], cwd, timeoutSec, env: { ...env(), ...more }, mask });
  const words = (r) => r.error ?? (r.lines.slice(0, 4).join(' / ') || `code ${r.code}`);

  async function push(r, { allow, rules = () => allow, repo: dir, mask, stopped = () => false }) {
    const bad = branchProblem(r.branch); if (bad) return no(bad); if (MAIN.test(r.branch)) return no(`runs never push to ${r.branch}`);
    const listed = allow.push.filter((x) => x.remote === r.remote && fits(x.branch, r.branch));
    if (!listed.length) return no(`the team does not let runs push ${r.branch} to ${r.remote}`);
    const urls = await start(bins.git, ['remote', 'get-url', '--push', '--all', r.remote], dir, mask); if (!urls.ran || urls.code !== 0) return no(`the remote ${r.remote} could not be read (${words(urls)})`);
    const all = urls.stdout.split(/\r?\n/).map((x) => x.trim()).filter(Boolean); const entry = listed.find((x) => all.length && all.every((u) => repoOfUrl(u) === repoOf(x.repo)));
    if (!entry) return no(`${r.remote} does not lead to ${listed.map((x) => x.repo).join(' or ')} (or also leads elsewhere)`);
    if (all.length > 1) return no(`${r.remote} has more than one address to push to`);
    const at = await start(bins.git, ['rev-parse', '--verify', '--quiet', `refs/heads/${r.branch}^{commit}`], dir, mask); const commit = at.stdout.trim(); if (!at.ran || at.code !== 0 || !/^[0-9a-f]{40,64}$/.test(commit)) return no(`there is no branch ${r.branch} in the project folder`);
    const objects = await start(bins.git, ['rev-parse', '--path-format=absolute', '--git-path', 'objects'], dir, mask); const store = objects.stdout.trim(); if (!objects.ran || objects.code !== 0 || !path.isAbsolute(store)) return no(`the project's repository could not be read (${words(objects)})`);
    const tmp = workIn('testlab-push-');
    try {
      const own = path.join(tmp, 'repo'); const made = await start(bins.git, ['init', '--quiet', '--bare', '--template=', own], tmp, mask, { GIT_DEFAULT_REF_FORMAT: 'files' }); if (!made.ran || made.code !== 0) return no(`git could not be used (${words(made)})`);
      // the person's own settings may rewrite an address (insteadOf), and git does it again for the one it is given here:
      // it must stay the address that was compared with the list. (Their rules are read, and the address is never written
      // down here: it may hold a sign-in. Code 1: there are none.)
      const turns = await start(bins.git, ['config', '-z', '--get-regexp', '^url\\..*\\.(push)?insteadof$'], own, mask); if (!turns.ran || ![0, 1].includes(turns.code)) return no(`your git settings could not be read (${words(turns)})`);
      if (turns.stdout.split('\0').some((x) => { const [, to, from] = /^url\.([^]*)\.(?:push)?insteadof\n([^]*)$/i.exec(x) ?? []; return from != null && all[0].startsWith(from) && to !== from; })) return no(`your git settings send ${entry.repo} to another address (insteadOf), so nothing is pushed`);
      fs.mkdirSync(path.join(tmp, 'no-hooks')); const quiet = ['-c', `core.hooksPath=${path.join(tmp, 'no-hooks')}`, '-c', 'push.followTags=false'];
      const head = await start(bins.git, [...quiet, 'ls-remote', '--symref', all[0], 'HEAD'], own, mask); const main = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(head.stdout)?.[1];
      if (head.ran && head.code === 0 && !head.stdout.trim()) return no(`${entry.repo} has no main branch yet (it is empty, or its main branch was never pushed), so nothing is pushed. Push the first commit yourself, then it can be asked for again`);
      if (!head.ran || head.code !== 0 || !main) return no(`the main branch of ${entry.repo} could not be read, so nothing is pushed (${words(head)})`);
      if (main.toLowerCase() === r.branch.toLowerCase()) return no(`${r.branch} is the main branch of ${entry.repo}; runs never push there`);
      { const why = stopped(); if (why) return no(why === true ? 'the run was stopped' : why); }
      // the rules as they are now: the far end may have taken its time, and the person has changed them meanwhile
      if (!rules()?.push.some((x) => x.remote === r.remote && fits(x.branch, r.branch) && repoOf(x.repo) === repoOf(entry.repo))) return no(`the team does not let runs push ${r.branch} to ${r.remote} any more`);
      // a file that holds passwords or keys is not published with the rest: by its name, in any commit that is new there (one that
      // was taken away again is still in the history). What the repository has already, on any of its branches, is its own matter,
      // also when a merge brings it along; of a merge only what neither side had is new (and with --full-history a side branch that took it away again is not skipped). Its branches as they are now are kept as
      // refs in the empty repository; when its main branch was never fetched here, those this remote was last seen with count too
      const heads = await start(bins.git, [...quiet, 'ls-remote', '--heads', all[0]], own, mask); if (!heads.ran || heads.code !== 0) return no(`the branches of ${entry.repo} could not be read, so nothing is pushed (${words(heads)})`);
      const has = /^([0-9a-f]{40,64})\s+HEAD$/m.exec(head.stdout)?.[1]; const more = { GIT_ALTERNATE_OBJECT_DIRECTORIES: store }; const near = has && (await start(bins.git, [...quiet, 'cat-file', '-e', `${has}^{commit}`], own, mask, more)).code === 0;
      const seen = near ? '' : (await start(bins.git, ['for-each-ref', '--format=%(objectname)', `refs/remotes/${r.remote}/`], dir, mask)).stdout;
      const there = [...new Set([has, ...`${heads.stdout}\n${seen}`.split('\n').map((x) => /^([0-9a-f]{40,64})(?:\s+refs\/heads\/\S+)?\s*$/.exec(x)?.[1])].filter(Boolean))];
      fs.writeFileSync(path.join(own, 'packed-refs'), `# pack-refs with: sorted \n${there.map((x, i) => `${x} refs/far/${String(i).padStart(6, '0')}\n`).join('')}`);
      const news = await start(bins.git, [...quiet, 'log', '-c', '--full-history', '--ignore-missing', '--no-renames', '--diff-filter=AMT', '--format=', '--name-only', '-z', commit, '--not', '--all', '--', ...['.env*', '*.env', '*.env.*', '*npmrc*', '*netrc*', '*credential*', '*client?secret*', '*service*account*', '*kubeconfig*', '*pgpass*', 'id_*', '*.pem', '*.key', '*.p12', '*.pfx', '*.jks', '*.keystore', 'jira-token'].map((x) => `:(icase,glob)**/${x}`)], own, mask, more);
      if (!news.ran || news.code !== 0 || news.stdout.length > 200e3) return no(`what is new on ${r.branch} could not be read, so nothing is pushed (${words(news)})`);
      const held = [...new Set(news.stdout.split('\0').map((x) => x.trim()).filter((x) => x && secretName(x.split('/').at(-1))))]; if (held.length) return no(`${r.branch} has ${held.slice(0, 3).map((x) => mask(x).slice(0, 120)).join(', ')}${held.length > 3 ? ` and ${held.length - 3} more` : ''} in a commit that is new to ${entry.repo}: a file like that can hold passwords or keys, so nothing is pushed. Take it out of the branch's commits, then ask again`);
      const out = await start(bins.git, [...quiet, 'push', '--porcelain', '--no-verify', '--no-follow-tags', '--recurse-submodules=no', all[0], `${commit}:refs/heads/${r.branch}`], own, mask, { GIT_ALTERNATE_OBJECT_DIRECTORIES: store });
      if (!out.ran || out.code !== 0) { // stopped, or its line was cut, it may have gone through all the same: GitHub is asked what is there now
        const there = out.ran || out.begun ? await start(bins.git, [...quiet, 'ls-remote', all[0], `refs/heads/${r.branch}`], own, mask) : null; const seen = !!there?.ran && there.code === 0;
        if (!seen || there.stdout.split(/\s/)[0] !== commit) return out.ran || !out.begun ? no(`git did not push: ${words(out)}`) : unsure(`git was stopped before it had answered (${words(out)}), so the push may or may not have gone through${seen ? '. It was not there when Test Lab looked right after' : ''}. Look at ${r.branch} in ${entry.repo} before asking again`);
      }
      return { ok: true, text: `pushed ${r.branch} to ${r.remote}`, repo: entry.repo, commit, url: `https://${repoOf(entry.repo)}/tree/${r.branch}` };
    } finally { await clear(tmp); }
  }

  async function pr(r, { allow, rules = () => allow, folder, mask, gate, check = () => null, stopped = () => false }) {
    const repo = repoOf(r.repo); if (!repo || !allow.pr.some((x) => repoOf(x.repo) === repo)) return no(`the team does not let runs open pull requests in ${r.repo.slice(0, 100)}`);
    const bad = branchProblem(r.head) ?? branchProblem(r.base); if (bad) return no(bad); if (r.head.toLowerCase() === r.base.toLowerCase()) return no('head and base are the same branch');
    const badTitle = (t) => (!t || /[\0-\x1f]/.test(t) || t.length > 255 ? 'the title must be one line of at most 255 characters' : null);
    let title = r.title.trim(); { const why = badTitle(title); if (why) return no(why); }
    const f = real(path.resolve(folder, r.bodyFile)); const root = real(folder); if (!f || !root || !inside(f, root)) return no("bodyFile must be a file in the run's own folder");
    const st = fs.statSync(f); if (!st.isFile() || st.size > BODY_MAX * 4) return no('bodyFile is not a text file of a sane size');
    let body = fs.readFileSync(f, 'utf8').trim(); if (!body || body.length > BODY_MAX || body.includes('\0')) return no(`the text of a pull request has 1 to ${BODY_MAX.toLocaleString('en')} characters`);
    // looked through for secrets and local paths before the team's check and, when that changed it, once more: as it was
    // written. Masked first, a password would be gone from it, and the pull request opened instead of refused
    const doubt = (text) => check(text) ?? (mask(text) !== text ? 'its text has a password or another secret Test Lab keeps' : null);
    const why = doubt(`${title}\n${body}`); if (why) return no(why);
    if (gate) { const g = await gate(title, body); if (!g.ok) return no(g.reason); const again = g.text !== body || g.title !== title ? badTitle(g.title) ?? doubt(`${g.title}\n${g.text}`) : null; if (again) return no(`as the team's check wrote it: ${again}`); body = g.text; title = g.title; }
    { const why = stopped(); if (why) return no(why === true ? 'the run was stopped' : why); }
    if (!rules()?.pr.some((x) => repoOf(x.repo) === repo)) return no(`the team does not let runs open pull requests in ${r.repo} any more`); // (as they are now: the team's check took its time)
    const tmp = workIn('testlab-pr-');
    try {
      fs.writeFileSync(path.join(tmp, 'body.md'), `${body}\n`);
      const out = await start(bins.gh, ['pr', 'create', `--repo=${repo}`, `--head=${r.head}`, `--base=${r.base}`, `--title=${title}`, `--body-file=${path.join(tmp, 'body.md')}`], tmp, mask);
      let url = /https:\/\/\S+\/pull\/\d+/.exec(out.stdout)?.[0] ?? null;
      if (out.ran ? out.code !== 0 : !out.begun) return no(`gh did not open it: ${words(out)}`);
      if (!out.ran && !url) { // stopped before it had answered: GitHub is asked whether it is open
        const l = await start(bins.gh, ['pr', 'list', `--repo=${repo}`, `--head=${r.head}`, `--base=${r.base}`, '--state=open', '--json=url,title'], tmp, mask); let open = null; if (l.ran && l.code === 0) try { open = JSON.parse(l.stdout); if (!Array.isArray(open) || !open.every((x) => typeof x?.url === 'string' && typeof x.title === 'string')) open = null; } catch { /* no answer */ }
        url = Array.isArray(open) ? open.find((x) => x?.title === title)?.url ?? null : null;
        if (!url) return unsure(`gh was stopped before it had answered (${words(out)}), so the pull request may or may not be open${Array.isArray(open) ? '. It was not there when Test Lab looked right after' : ''}. Look at ${r.repo} before asking again`);
      }
      return { ok: true, text: `opened PR ${url ?? `in ${r.repo}`}`, repo: r.repo, url };
    } finally { await clear(tmp); }
  }

  return { tidy, run: async (r, x) => { if (!bins) return no('this is a test launch: nothing is published'); try { return await (r.kind === 'push' ? push(r, x) : pr(r, x)); } catch (err) { return no(`it could not be done (${err.code ?? err.message})`); } } };
}

module.exports = { createPublisher, pending, readRequest, answer, what, MAX_REQUESTS };
