const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path');
// A run as a Claude Code background session: the command lines, the guard hook, the settings file, the transcript read
// as events and the cost estimate, against the stand-in `claude` (tests/fake-claude-tui.js). Never a real session.
// Fictional data only. Run: node tests/sessions.test.js (part of npm test)
const { spawnSync } = require('node:child_process');
const APP = path.join(__dirname, '..'); const newFolder = require('./temp.js'); const T = process.env.T || newFolder('t');
const hookFile = `${APP}/src/product/run-hook.js`;
const { publishes, decide, exportLine, handEnv, NEVER } = require(hookFile);
const S = require(`${APP}/src/product/sessions.js`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out waiting'); await wait(40); } };
// the stand-in is a script: Windows starts it through an npm-style shim, as the app starts any npm-installed program
function standIn(dir) {
  const file = path.join(__dirname, 'fake-claude-tui.js'); if (process.platform !== 'win32') return file;
  fs.mkdirSync(dir, { recursive: true }); fs.copyFileSync(file, path.join(dir, 'fake-claude-tui.js'));
  const shim = path.join(dir, 'claude.cmd'); fs.writeFileSync(shim, '@node "%~dp0\\fake-claude-tui.js" %*\r\n'); return shim;
}
const okay = (r) => assert(r?.ok, `refused: ${JSON.stringify(r)}`); // (what was answered, for a computer one cannot look at)
(async () => {
  const base = `${T}/sess1`; fs.rmSync(base, { recursive: true, force: true });
  const repo = `${base}/repo`; const home = `${base}/home`; const data = `${base}/data`;
  for (const d of [repo, `${home}/.claude/jobs`, data, `${base}/other`]) fs.mkdirSync(d, { recursive: true });

  // s1 the guard's rule, in one place
  for (const c of ['git push origin main', 'git -C . push', '/usr/bin/git push -f', 'cd x && git  push', 'gh pr create', 'npm publish', 'GIT_TRACE=1 git push', 'npm test && git push origin HEAD', 'git -c core.x=1 push', 'echo $(git push)', 'C:\\Git\\cmd\\git.exe push', 'gh issue create -t x', 'gh api repos/x/y/issues -f title=x']) assert(publishes(c), c);
  for (const c of ['git status', 'npx playwright test', 'echo pushed', 'gh --version', 'git stash push -m wip', 'git add src/push.ts', 'git commit -m "fix push button"', 'git log --grep push', 'gh pr view 12', 'gh pr diff 12', 'gh pr checkout 12']) assert(!publishes(c), c);
  // read the way a shell reads it: quotes, brackets, aliases, options before the subcommand, a line handed to another shell
  for (const c of ['git send-pack https://github.com/a/b refs/heads/x','git subtree push --prefix=a origin x','git lfs push origin x','git remote-https origin','npm --prefix . publish','lerna publish','git pu"sh" origin x','g\\it push','git p\\ush origin x','bash -c "git push origin x"','bash -lc \'cd a && git push\'','bun publish','(git push)','git push&','git -c alias.x=push x origin','git config alias.p push && git p','git -c "alias.x=!git push" x','gh --repo a/b pr create','gh -R a/b issue create','gh pr -R a/b create','gh alias set x "pr create"','curl -d x https://shop.atlassian.net','curl --request POST https://shop.atlassian.net','C:\\Git\\cmd\\git.exe push','"C:\\Program Files\\Git\\bin\\git.exe" push','echo "$(git push)"','echo `git push`','env sh -c "git push"','yarn workspace a publish','pnpm -r publish','yarn npm publish','{ git push; }','if true; then git push; fi','git submodule foreach "git push"','xargs -I{} sh -c "git push {}"','ssh h "git push"','docker push a/b']) assert(publishes(c), `not refused: ${c}`);
  for (const c of ['git status','npx playwright test','echo pushed','gh --version','git stash push -m wip','git add src/push.ts','git commit -m "fix push button"','git log --grep push','gh pr view 12','gh pr diff 12 -R a/b','gh -R a/b pr view 12','npm run test -- --grep publish','npm test -- publish.spec.js','npx playwright test -g "git push button"','git commit -m "fix; then (git) push"','bash -c "npm test"','sh scripts/x.sh push','npm --prefix e2e run test','npm --prefix e2e ci','git -c core.pager=cat log','git config user.name','git lfs pull','git subtree pull --prefix=a o x','git fetch origin','git clone https://github.com/a/b','curl https://shop.atlassian.net/x','curl -d a=1 https://staging.shop.example.test/api','docker build .','yarn install','node -e "console.log(1)"','for f in a b; do echo $f; done','cat <<EOF > x.md\nHow to push\nEOF','echo "a \\" b"','grep -rn "git push" docs','git log --oneline | head -5','ls (x','yarn workspace a test']) assert(!publishes(c), `refused: ${c}`);
  assert.equal(decide({ tool_name: 'Bash', tool_input: { command: 'git -C . push' } }).hookSpecificOutput.permissionDecision, 'deny');
  assert.deepEqual(decide({ tool_name: 'Bash', tool_input: { command: 'npm test' } }), {});
  fs.writeFileSync(`${base}/other/notes.txt`, 'x'); fs.writeFileSync(`${repo}/a.txt`, 'x');
  const roots = [repo];
  assert.deepEqual(decide({ tool_name: 'Read', tool_input: { file_path: `${repo}/a.txt` }, cwd: repo }, { roots }), {}, 'inside the project: no question');
  assert.deepEqual(decide({ tool_name: 'Grep', tool_input: { pattern: 'x' }, cwd: repo }, { roots }), {}, 'no path named: the session\'s own folder');
  assert.equal(decide({ tool_name: 'Read', tool_input: { file_path: `${base}/other/notes.txt` }, cwd: repo }, { roots }).hookSpecificOutput.permissionDecision, 'ask', 'outside: the person is asked');
  assert.equal(decide({ tool_name: 'Glob', tool_input: { path: '../other', pattern: '*' }, cwd: repo }, { roots }).hookSpecificOutput.permissionDecision, 'ask', 'a relative path out of the project');
  if (process.platform !== 'win32') { // a link inside the project that leads out of it counts as outside
    fs.symlinkSync(`${base}/other`, `${repo}/link`);
    assert.equal(decide({ tool_name: 'Read', tool_input: { file_path: `${repo}/link/notes.txt` }, cwd: repo }, { roots }).hookSpecificOutput.permissionDecision, 'ask');
    fs.rmSync(`${repo}/link`);
  }
  console.log('s1 guard rule: publishing refused in every spelling (git -C, full path, chained, substituted, gh, npm), reading a pull request is not; a read outside the run\'s folders asks, also through a link or a relative path');

  // a script a run wrote is read before it runs, in UTF-16 too: with its mark or without
  { const shut = `${base}/shut/.testlab/jira`; fs.mkdirSync(shut, { recursive: true }); const line = `Get-Content ${path.resolve(shut).replace(/\\/g, '/')}/a.json\r\n`; const le = Buffer.from(line, 'utf16le'); const be = Buffer.from(line, 'utf16le').swap16();
    for (const [name, b] of [['utf8', Buffer.from(line)], ['le', le], ['le-mark', Buffer.concat([Buffer.from([0xff, 0xfe]), le])], ['be', be], ['be-mark', Buffer.concat([Buffer.from([0xfe, 0xff]), be])]]) { fs.writeFileSync(`${repo}/${name}.ps1`, b); assert.equal(decide({ tool_name: 'PowerShell', cwd: repo, tool_input: { command: `powershell -File ./${name}.ps1` } }, { roots, protect: [{ tree: shut, shut: true }] }).hookSpecificOutput?.permissionDecision, 'deny', `a script in ${name}`); fs.rmSync(`${repo}/${name}.ps1`); } }

  // s1b what an unattended run made itself, and programs' public files: read without a question; all else there still asks
  {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const { its } = require(hookFile); const win = process.platform === 'win32';
    const temp = `${base}/temp`; const sid = '8c240205-d89d-481a-9eb5-daeca52e805b'; const other = '11111111-2222-4333-8444-555555555555'; const put = (f, text = 'x') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
    const old = put(`${temp}/old/notes.txt`); const oldFile = put(`${temp}/old.log`); fs.mkdirSync(`${temp}/results-101`); const again = put(`${temp}/shop101-assert/shot.png`); const beside = put(`${temp}/shop101-assert/older.png`); const kit = `${base}/plugins/marketplaces/achilles`; put(`${kit}/skills/a.md`); put(`${base}/plugins/marketplaces/another/b.md`); const mine = `${temp}/shop101-coverage/cart-1/test-failed-1.png`;
    const libs = `${base}/up/node_modules`; put(`${libs}/@example/kit/README.md`); const browsers = `${base}/ms-playwright`; put(`${browsers}/chromium_headless_shell-1260/LICENSE`); put(`${browsers}/mcp-chrome-ab12/Default/Cookies`); const saved = `${base}/claude/projects/-work-shop`; put(`${saved}/${sid}/tool-results/b1.txt`); put(`${saved}/${other}/tool-results/b1.txt`);
    await wait(60); const made = { since: Date.now(), temp: [temp], session: saved, libraries: [libs, kit], browsers }; await wait(20);
    put(again, 'written anew'); put(`${browsers}/webkit_mac14_arm64_special-2251/LICENSE`); put(mine); put(`${temp}/results-101/cart-1/shot.png`); put(`${temp}/claude-501/-work-shop/${sid}/tasks/b1.output`); put(`${temp}/claude/-work-shop/${sid}/tasks/b1.output`); put(`${temp}/claude-501/-work-shop/${other}/tasks/b1.output`); const kept = put(`${temp}/shop101-copy/kept.txt`); fs.utimesSync(kept, new Date(2020, 1, 1), new Date(2020, 1, 1));
    const ask = (tool, tool_input, how = {}) => decide({ tool_name: tool, tool_input, cwd: repo, session_id: sid }, { roots, made, ...how }).hookSpecificOutput?.permissionDecision ?? 'goes'; const read = (f, how) => ask('Read', { file_path: f }, how);
    for (const [f, why] of [[mine, 'a picture its own test made'], [`${temp}/results-101/cart-1/shot.png`, 'made by this run in a folder an earlier one left'], [again, 'written over the file an earlier run of the same ticket left'], [`${kit}/skills/a.md`, 'the person\'s own copy of Achilles'], [`${browsers}/webkit_mac14_arm64_special-2251/LICENSE`, 'a browser for one system'], [kept, 'a copy that kept its old date, in a folder it made'], [`${temp}/not-there/x.png`, 'nothing there: Claude Code says so, nobody is asked'],
      [`${temp}/claude-501/-work-shop/${sid}/tasks/b1.output`, 'the output of its own background command'], [`${temp}/claude/-work-shop/${sid}/tasks/b1.output`, 'the same as Windows names it'], [`${saved}/${sid}/tool-results/b1.txt`, 'its own saved tool output'], [`${libs}/@example/kit/README.md`, 'a package above the project'], [`${browsers}/chromium_headless_shell-1260/LICENSE`, 'Playwright\'s browser']]) assert.equal(read(f), 'goes', why);
    for (const [f, why] of [[old, 'older than the run'], [oldFile, 'an older file'], [beside, 'an older file beside one it wrote'], [`${temp}/shop101-assert`, 'an older folder'], [`${temp}/results-101`, 'an older folder something was added to'], [`${base}/plugins/marketplaces/another/b.md`, 'another plugin'], [`${temp}/claude-501/-work-shop/${other}/tasks/b1.output`, 'another session\'s output'], [`${temp}/claude-501`, 'every session\'s output'], [`${saved}/${other}/tool-results/b1.txt`, 'another session\'s tool output'], [`${saved}/${other}.jsonl`, 'another session\'s transcript'], [temp, 'the temp folder itself'], [`${browsers}/mcp-chrome-ab12/Default/Cookies`, 'a browser profile has sign-ins'], [`${base}/other/notes.txt`, 'anywhere else'], [`${temp}/shop101-coverage/../old/notes.txt`, 'a way round']]) assert.equal(read(f), 'ask', why);
    assert.equal(ask('Grep', { pattern: 'x', path: `${temp}/shop101-coverage` }), 'goes'); assert.equal(ask('Grep', { pattern: 'x', path: temp }), 'ask'); assert.equal(ask('Glob', { pattern: 'chromium*', path: browsers }), 'goes'); assert.equal(ask('Grep', { pattern: 'x', path: browsers }), 'ask', 'the profiles are in there');
    // a Glob that names its folder in the pattern is held to the same
    assert.equal(ask('Glob', { pattern: `${path.resolve(base)}/other/**` }), 'ask'); assert.equal(ask('Glob', { pattern: '../other/*' }), 'ask'); assert.equal(ask('Glob', { pattern: 'src/*/../../../other/*' }), 'ask'); assert.equal(ask('Glob', { pattern: `${path.resolve(temp)}/shop101-coverage/**/*.png` }), 'goes'); assert.equal(ask('Glob', { pattern: '**/*.ts' }), 'goes'); assert.equal(ask('Glob', { pattern: `${path.resolve(repo)}/src/**` }), 'goes'); assert.equal(read('~/notes.txt'), 'ask', 'the home folder, not a folder named ~');
    assert.equal(ask('Read', { file_path: mine }, { made: null }), 'ask', 'supervised: asked, as before'); assert.equal(read(mine, { protect: [{ tree: temp }] }), 'ask', 'Test Lab\'s own files');
    // a path as Git Bash writes it is the same place; its /tmp is not, for a file tool: only what is not there is let go
    const { native } = require(hookFile); assert.deepEqual(['/c/work/shop', '/C', '\\d\\x', '/tmp/x', 'C:\\work', 'src/a', '/cd/x'].map((p) => native(p, 'win32')), ['C:/work/shop', 'C:\\', 'D:\\x', '/tmp/x', 'C:\\work', 'src/a', '/cd/x']); assert.equal(native('/c/work', 'darwin'), '/c/work'); assert.equal(native(undefined, 'win32'), undefined);
    if (win) { const bash = (p) => path.resolve(p).replace(/^([A-Za-z]):/, (_m, d) => `/${d.toLowerCase()}`).replace(/\\/g, '/'); assert.equal(read(bash(mine)), 'goes'); assert.equal(read(bash(`${repo}/a.txt`)), 'goes'); assert.equal(read(bash(`${base}/other/notes.txt`)), 'ask'); assert.equal(read('/tmp/testlab-not-there/x.png'), 'goes'); assert.equal(read('/tmp/testlab-not-there/x.png', { made: null }), 'ask'); }
    if (!win) { // links that lead out, a second name of an older file, somebody else's file (one of this user, asked about as another)
      fs.symlinkSync(old, `${temp}/shop101-coverage/link.txt`); fs.symlinkSync(`${temp}/old`, `${temp}/linked`); fs.symlinkSync(`${base}/gone`, `${temp}/shop101-coverage/nowhere`); fs.linkSync(old, `${temp}/shop101-coverage/hard.txt`); fs.mkdirSync(`${base}/up2`); fs.symlinkSync(`${base}/other`, `${base}/up2/node_modules`); fs.symlinkSync(`${base}/other`, `${libs}/out`);
      for (const f of [`${temp}/shop101-coverage/link.txt`, `${temp}/linked/notes.txt`, `${temp}/shop101-coverage/nowhere`, `${temp}/shop101-coverage/hard.txt`, `${libs}/out/notes.txt`]) assert.equal(read(f), 'ask', f); assert.equal(read(`${base}/up2/node_modules/notes.txt`, { made: { ...made, libraries: [`${base}/up2/node_modules`] } }), 'ask', 'a folder of packages that is a link to something else');
      assert(its(mine, made, { cwd: repo }) && !its(mine, made, { cwd: repo, uid: process.getuid() + 1 }), 'made by somebody else');
    }
    // where these are, on each system; the project cannot move them, for Test Lab writes them down before the session starts
    const W = path.win32; const w = S.madeBy({ cwd: null, roots: ['C:\\work\\shop\\web'], home: 'C:\\Users\\tess', user: 'C:\\Users\\tess', platform: 'win32', env: { LOCALAPPDATA: 'C:\\Users\\tess\\AppData\\Local' }, tmp: 'C:\\Users\\tess\\AppData\\Local\\Temp', P: W });
    assert.deepEqual(w, { temp: ['C:\\Users\\tess\\AppData\\Local\\Temp'], libraries: ['C:\\work\\shop\\web\\node_modules', 'C:\\work\\shop\\node_modules', 'C:\\work\\node_modules', 'C:\\node_modules', 'C:\\Users\\tess\\.claude\\plugins\\marketplaces\\achilles', 'C:\\Users\\tess\\.claude\\plugins\\cache\\achilles'], browsers: 'C:\\Users\\tess\\AppData\\Local\\ms-playwright' });
    const m = S.madeBy({ cwd: null, roots: ['/work/shop', '/apps/tl/node_modules/@example/achilles'], home: '/Users/tess', user: '/Users/tess', platform: 'darwin', env: {}, tmp: '/var/folders/a/T', P: path.posix }); assert.deepEqual([m.temp, m.browsers], [['/var/folders/a/T', '/tmp'], '/Users/tess/Library/Caches/ms-playwright']); assert(m.libraries.includes('/apps/tl/node_modules') && m.libraries.includes('/work/node_modules'));
    for (const tmp of ['/Users/tess', '/Users', '/']) assert.deepEqual(S.madeBy({ cwd: null, roots: [], home: '/Users/tess', user: '/Users/tess', platform: 'linux', env: {}, tmp, P: path.posix }).temp, ['/tmp'], `a temp folder with the home folder in it: ${tmp}`);
    // from the start of a run to the guard's answer, as Claude Code asks it: unattended goes, supervised asks, and a
    // continued run keeps the moment its session began
    const D = S.createSessionDriver({ bin: () => 'claude', home: () => home, dataDir: data }); const real = newFolder('made');
    try {
      for (const [autonomy, want] of [['auto', 'goes'], ['autonomous', 'goes'], ['supervised', 'ask']]) {
        const dir = `${data}/projects/p1/sessions/made-${autonomy}`; assert(D.prepare({ dir, cwd: repo, roots, autonomy }).ok); const conf = () => JSON.parse(fs.readFileSync(`${dir}/hook.json`, 'utf8')); await wait(20);
        const shot = put(`${real}/${autonomy}/test-failed-1.png`); const say = (f) => { const r = spawnSync(process.execPath, [D.guard(), 'pre', dir], { input: JSON.stringify({ tool_name: 'Read', tool_input: { file_path: f }, cwd: repo, session_id: sid }), encoding: 'utf8', env: { PATH: process.env.PATH, TMPDIR: base, TEMP: base, TMP: base } }); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout).hookSpecificOutput?.permissionDecision ?? 'goes'; };
        assert.equal(say(shot), want, `${autonomy}: what its own test made`); assert.equal(say(`${base}/other/notes.txt`), 'ask', `${autonomy}: outside`); const was = conf().made; assert.equal(!!was, autonomy !== 'supervised');
        D.setRoots(dir, [...roots, `${base}/more`]); assert.deepEqual(conf().made, was, 'gone once the session was known'); await wait(20); assert(D.prepare({ dir, cwd: repo, roots, autonomy }).ok); assert.equal(conf().made?.since, was?.since, 'a continued run lost what it made before'); assert.equal(say(shot), want);
      }
    } finally { fs.rmSync(real, { recursive: true, force: true }); }
    console.log('s1b what an unattended run made itself in the temp folders, its own saved output, packages and Playwright\'s browsers are read without a question; older files, other sessions, browser profiles and links that lead out still ask, and supervised asks as before');
  }

  // s2 the guard as Claude Code runs it: a command, the call on stdin, the decision on stdout
  const sdir = `${data}/projects/p1/sessions/r1`; fs.mkdirSync(sdir, { recursive: true });
  fs.writeFileSync(`${sdir}/hook.json`, JSON.stringify({ roots }));
  const hook = (mode, input, env = {}) => spawnSync(process.execPath, [hookFile, mode, sdir], { input: input === undefined ? '' : typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
  assert.equal(JSON.parse(hook('pre', { tool_name: 'Bash', tool_input: { command: '/usr/bin/git push' } }).stdout).hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(hook('pre', { tool_name: 'Bash', tool_input: { command: 'git status' } }).stdout, '{}');
  assert.equal(JSON.parse(hook('pre', { tool_name: 'Read', tool_input: { file_path: `${base}/other/notes.txt` }, cwd: repo }).stdout).hookSpecificOutput.permissionDecision, 'ask');
  assert.equal(JSON.parse(hook('pre', 'not json').stdout).hookSpecificOutput.permissionDecision, 'ask', 'a call the guard cannot read is not waved through');
  { // rules that cannot be read refuse, whatever the call is; and while they are written anew the guard never sees a file without them
    const file = `${sdir}/hook.json`; const were = fs.readFileSync(file, 'utf8');
    for (const [n, body] of [['empty', ''], ['cut off', were.slice(0, 12)], ['not rules', '[]'], ['no folders', '{}'], ['gone', null]]) { if (body === null) fs.rmSync(file); else fs.writeFileSync(file, body); for (const c of [{ tool_name: 'Read', tool_input: { file_path: `${base}/other/notes.txt` }, cwd: repo }, { tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: repo }]) { const o = JSON.parse(hook('pre', c).stdout).hookSpecificOutput; assert.equal(o?.permissionDecision, 'deny', `${n}: ${c.tool_name} goes`); assert.match(o.permissionDecisionReason, /rules for this run could not be read/); } }
    fs.writeFileSync(file, were); const W = S.createSessionDriver({ bin: () => 'claude', home: () => home, dataDir: data }); const seen = []; const look = (f) => { if (String(f) === file) seen.push(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : 'gone'); };
    const real = { writeFileSync: fs.writeFileSync, openSync: fs.openSync }; const cut = (f) => { if (String(f) === file) { real.writeFileSync(file, ''); look(f); } }; fs.writeFileSync = (f, ...a) => { cut(f); return real.writeFileSync(f, ...a); }; try { W.setRoots(sdir, roots); assert(W.setShut(sdir, [])); } finally { Object.assign(fs, real); } assert.deepEqual(seen, [], 'the rules were empty while they were written'); assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).roots, [...new Set(roots.filter(Boolean))]); assert(!fs.existsSync(`${file}.tmp`));
    fs.writeFileSync(file, were); console.log('s2b rules the guard cannot read refuse every call, and a rewrite of them is never seen half done');
  }
  // the secrets: from Test Lab's file into the session's env file, quoted so the shell reads every character as it is
  const secret = { ADMIN_PASSWORD: "p'a$s`w\\o\"rd !", APP_URL: 'https://staging.shop.example.test', 'BAD NAME': 'x', MULTI: 'a\nb' };
  fs.writeFileSync(`${sdir}/secrets.json`, JSON.stringify(secret)); const envFile = `${base}/env.sh`; fs.writeFileSync(envFile, '');
  assert.equal(hook('env', undefined, { CLAUDE_ENV_FILE: envFile }).status, 0);
  assert(!fs.existsSync(`${sdir}/secrets.json`), 'the secrets file is removed the moment it was read');
  const written = fs.readFileSync(envFile, 'utf8');
  assert.equal(written.trim().split('\n').length, 2, 'a name that is no variable name and a value with a line break are left out');
  if (process.platform !== 'win32') {
    const got = spawnSync('sh', ['-c', `. "${envFile}"; printf '%s|%s' "$ADMIN_PASSWORD" "$APP_URL"`], { encoding: 'utf8' }).stdout;
    assert.equal(got, `${secret.ADMIN_PASSWORD}|${secret.APP_URL}`, 'the shell reads back exactly what was stored');
  }
  assert.equal(hook('env', undefined, { CLAUDE_ENV_FILE: envFile }).status, 0, 'run again on a continue with nothing to hand over: no error');
  assert.equal(fs.readFileSync(envFile, 'utf8'), written, 'nothing is taken out when Claude Code runs it in the middle of a session');
  // a continued session: what is not handed over now is gone from every file of it, a name deleted since too; what is not ours stays
  { const sid = '11111111-2222-4333-8444-555555555555'; const own = `${base}/session-env/${sid}`; fs.mkdirSync(own, { recursive: true }); const f = `${own}/sessionstart-hook-1.sh`; const other = `${own}/sessionstart-hook-0.sh`; const d = `${base}/held`; fs.mkdirSync(d); const alien = `${base}/session-env/other`; fs.mkdirSync(alien); fs.writeFileSync(`${alien}/sessionstart-hook-0.sh`, "export SHOP_PASSWORD='of-another'\n");
    const go = (secrets, gone) => { if (secrets) fs.writeFileSync(`${d}/secrets.json`, JSON.stringify(secrets)); if (gone) fs.writeFileSync(`${d}/gone.json`, JSON.stringify(gone)); const r = spawnSync(process.execPath, [hookFile, 'env', d], { input: JSON.stringify({ session_id: sid }), env: { ...process.env, CLAUDE_ENV_FILE: f }, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return fs.readFileSync(f, 'utf8'); };
    fs.writeFileSync(f, ''); go({ SHOP_PASSWORD: "one-it's", SHOP_KEY: 'two-key', REGION: 'eu' }); fs.appendFileSync(f, 'export PATH="/x:$PATH"\n'); fs.writeFileSync(other, "export SHOP_PASSWORD='one-old'\nexport THEIRS='stays'\n");
    const t = go({ REGION: 'us' }, ['SHOP_PASSWORD']); const all = t + fs.readFileSync(other, 'utf8'); assert(!/one-it|one-old|two-key|'eu'/.test(all), all); assert(/THEIRS='stays'/.test(all) && /PATH="\/x/.test(all) && /REGION='us'/.test(all), all); assert.match(fs.readFileSync(`${alien}/sessionstart-hook-0.sh`, 'utf8'), /of-another/, 'another session is left alone');
    if (process.platform === 'win32') assert(!/unset/.test(t), 'PowerShell would lose every value'); else assert.equal(spawnSync('sh', ['-c', `. "${other}"; . "${f}"; printf '%s|%s|%s' "\${SHOP_PASSWORD-none}" "\${SHOP_KEY-none}" "$REGION"`], { encoding: 'utf8', env: { ...process.env, SHOP_PASSWORD: 'from-before', SHOP_KEY: 'from-before' } }).stdout, 'none|from-before|us', 'the sign-in is unset; a name that is only deleted is the system\'s again');
    const back = go({ REGION: 'us', SHOP_PASSWORD: 'three' }, []); assert(/SHOP_PASSWORD='three'/.test(back) && !/unset SHOP_PASSWORD/.test(back), back); assert(!/three|one-|two-/.test(fs.readFileSync(`${d}/given.json`, 'utf8')) && !fs.existsSync(`${d}/gone.json`)); assert(!/three|'us'/.test(go(null, ['SHOP_PASSWORD'])), 'also when nothing at all is handed over'); }
  assert.equal(exportLine('A', "it's"), `export A='it'"'"'s'`); assert.equal(exportLine('A', 'x\ny'), null); assert.equal(exportLine('A;rm', 'x'), null);
  assert.deepEqual(handEnv(`${base}/nowhere`, envFile), { ok: false, why: 'none' });
  // Claude Code reads the file itself for PowerShell commands, and gives them nothing when one line is of a kind it does not
  // know. Its rule, as its hooks reference writes it down: NAME=value of plain text, '…' and "…" with \\ before $ ` "
  { const PLAIN = /^(?:(?:export |declare -x )?[A-Za-z_]\w*=(?:[A-Za-z0-9_@%+=:,.\/-]|'[^']*'|"(?:[^"$`\\]|\\[\s\S])*")*|\s*|#.*)$/;
    assert(!PLAIN.test("export A='it'\\''s'") && !PLAIN.test('export A="$PATH:x"'), 'the rule knows what it refuses');
    for (const v of ["it's-101", "'", "''", `a'"b`, "p'a$s`w\\o\"rd !", 'https://shop.example.test/?a=1&b=2', 'C:\\work\\', '%PATH%', ' ', '#x']) { const l = exportLine('A', v); assert.match(l, PLAIN, `PowerShell commands lose every value over ${v}`); if (process.platform !== 'win32') assert.equal(spawnSync('sh', ['-c', `${l}; printf %s "$A"`], { encoding: 'utf8' }).stdout, v, 'and a shell reads it as it was'); } }
  // what does not get there is said, by name: to the session, and to Test Lab when it was all of it
  { fs.writeFileSync(`${sdir}/secrets.json`, JSON.stringify({ APP_URL: 'https://shop.example.test', MULTI: null })); const r = hook('env', undefined, { CLAUDE_ENV_FILE: envFile }); assert.match(r.stdout, /could not be set in this session: MULTI\./); assert(!fs.existsSync(`${sdir}/handed.json`)); assert.equal(/Bash tool only.*APP_URL/.test(r.stdout), process.platform === 'win32'); assert(!r.stdout.includes('shop.example'), 'names, never values');
    fs.writeFileSync(`${sdir}/secrets.json`, JSON.stringify({ A: 'x', B: 'y' })); const n = hook('env', undefined, {}); assert.equal(n.status, 0); assert.match(n.stdout, /could not be set in this session: A, B\./); assert.deepEqual(JSON.parse(fs.readFileSync(`${sdir}/handed.json`, 'utf8')), { missing: ['A', 'B'] }); assert(!fs.existsSync(`${sdir}/secrets.json`)); fs.rmSync(`${sdir}/handed.json`); }
  console.log('s2 guard as a command: deny / ask / nothing on stdout; secrets reach the session\'s env file quoted and whole, their file is removed, a second run is harmless');

  // s3 the command lines and the settings file
  const args = S.testerArgs({ name: 'SHOP-101 · after merge', model: 'claude-opus-5-5', autonomy: 'auto', settingsFile: `${sdir}/settings.json`, pluginDir: `${base}/achilles`, addDirs: [`${base}/api`, `${base}/web`], prompt: 'Verify SHOP-101' });
  assert.equal(args[0], '--bg'); assert.equal(args.at(-1), 'Verify SHOP-101', 'the brief is last');
  assert.deepEqual(args.slice(1, 4), ['--add-dir', `${base}/api`, `${base}/web`], 'the option that takes several folders comes first');
  assert(!args.at(-2).startsWith('--') && args.at(-3).startsWith('--'), 'the brief follows an option that takes exactly one value');
  for (const [flag, value] of [['--permission-mode', 'auto'], ['--model', 'claude-opus-5-5'], ['--settings', `${sdir}/settings.json`], ['--setting-sources', 'project,local'], ['--plugin-dir', `${base}/achilles`], ['--name', 'SHOP-101 · after merge']]) assert.equal(args[args.indexOf(flag) + 1], value, flag);
  assert(!S.testerArgs({ name: 'n', model: 'm', autonomy: 'auto', settingsFile: 'f', isolated: false, prompt: 'p' }).some((a) => /--setting-sources|--plugin-dir|--add-dir/.test(a)), 'each optional option is left out on its own');
  assert.deepEqual([S.permissionModeOf('supervised'), S.permissionModeOf('auto'), S.permissionModeOf('autonomous'), S.permissionModeOf(undefined)], ['manual', 'auto', 'acceptEdits', 'auto']);
  assert(!args.includes('bypassPermissions') && !args.includes('--dangerously-skip-permissions'));
  assert.deepEqual(S.resumeArgs({ sessionId: 'sid', prompt: 'go on' }), ['--bg', '--resume', 'sid', 'go on'], 'a continue passes no other option (any other makes Claude Code start a copy)');
  const settings = S.settingsFor({ node: 'C:\\Program Files\\nodejs\\node.exe', script: 'C:\\Users\\tess\\data\\guard\\run-hook.js', dir: 'C:\\Users\\tess\\data\\s 1', autonomy: 'auto' });
  assert.equal(settings.permissions.deny.length, NEVER.length); assert(settings.permissions.deny.includes('Bash(git push:*)'));
  assert(settings.permissions.allow.includes('Write(.testlab/runs/**)') && !settings.permissions.allow.includes('Bash'), 'asking is the default for commands');
  assert(S.settingsFor({ node: 'n', script: 's', dir: 'd', autonomy: 'autonomous' }).permissions.allow.includes('Bash'), '"without asking" allows commands by rule, in acceptEdits mode');
  assert.equal(settings.hooks.PreToolUse[0].hooks[0].command, '"C:/Program Files/nodejs/node.exe" "C:/Users/tess/data/guard/run-hook.js" pre "C:/Users/tess/data/s 1"', 'full paths, forward slashes, quoted: the same in sh, Git Bash and cmd');
  assert(settings.hooks.SessionStart[0].hooks[0].command.includes(' env '));
  assert.equal(settings.env, undefined, 'the settings file carries no values of the project');
  // Windows: the Git Bash that was found is named, and the PowerShell tool, which gets no value with a slash, stays off
  assert.deepEqual(S.settingsFor({ node: 'n', script: 's', dir: 'd', bash: 'D:\\Git\\bin\\bash.exe' }).env, { CLAUDE_CODE_GIT_BASH_PATH: 'D:\\Git\\bin\\bash.exe', CLAUDE_CODE_USE_POWERSHELL_TOOL: '0' });
  { const { gitBash } = require(`${APP}/src/winbin.js`); const on = (...files) => (p) => files.some((f) => f.toLowerCase() === p.toLowerCase()); const G = 'C:\\Program Files\\Git'; const own = `${base}/own-settings.json`; fs.writeFileSync(own, JSON.stringify({ env: { CLAUDE_CODE_GIT_BASH_PATH: 'E:\\g\\bash.exe' } }));
    for (const [env, files, want, why] of [
      [{ ProgramFiles: 'C:\\Program Files' }, [`${G}\\bin\\bash.exe`], `${G}\\bin\\bash.exe`, 'the usual folder'], [{ Path: 'C:\\x;D:\\Tools\\Git\\cmd' }, ['D:\\Tools\\Git\\cmd\\git.exe', 'D:\\Tools\\Git\\bin\\bash.exe'], 'D:\\Tools\\Git\\bin\\bash.exe', 'beside the git on the PATH'],
      [{ PATH: 'D:\\Git\\mingw64\\bin' }, ['D:\\Git\\mingw64\\bin\\git.exe', 'D:\\Git\\usr\\bin\\bash.exe'], 'D:\\Git\\usr\\bin\\bash.exe', 'a small Git'], [{ LOCALAPPDATA: 'C:\\Users\\tess\\AppData\\Local' }, ['C:\\Users\\tess\\AppData\\Local\\Programs\\Git\\bin\\bash.exe'], 'C:\\Users\\tess\\AppData\\Local\\Programs\\Git\\bin\\bash.exe', 'installed for one user'],
      [{ CLAUDE_CODE_GIT_BASH_PATH: 'D:\\g\\bash.exe', ProgramFiles: 'C:\\Program Files' }, ['D:\\g\\bash.exe', `${G}\\bin\\bash.exe`], 'D:\\g\\bash.exe', 'where it is told'], [{ CLAUDE_CODE_GIT_BASH_PATH: 'D:\\gone\\bash.exe', ProgramFiles: 'C:\\Program Files' }, [`${G}\\bin\\bash.exe`], `${G}\\bin\\bash.exe`, 'told wrong'],
      [{}, ['E:\\g\\bash.exe'], 'E:\\g\\bash.exe', 'told in the project\'s settings'], [{ PATH: 'C:\\Windows\\System32', SystemRoot: 'C:\\Windows' }, ['C:\\Windows\\System32\\bash.exe'], null, 'Windows\' own bash.exe is WSL'], [{ PATH: 'C:\\x' }, [], null, 'none']]) assert.equal(gitBash({ env, files: [own], exists: on(...files) }), want, why); }
  console.log('s3 command lines: --add-dir first, brief last after a one-value option, permission mode from the supervision choice, never bypass; a continue passes nothing but the session; settings: deny rules, run-folder allow rule, the two hooks');

  // s4 the estimate
  assert.equal(S.estimateUsd([{ model: 'claude-opus-5-5', input_tokens: 1e6, output_tokens: 1e6, cache_creation_input_tokens: 1e6, cache_read_input_tokens: 1e6 }]), 29.2);
  // every model a project can choose has a price of its own (5.6: $4/$20/$5/$0.20 and $2/$10/$2.50/$0.10)
  const all = (model) => S.estimateUsd([{ model, input_tokens: 1e6, output_tokens: 1e6, cache_creation_input_tokens: 1e6, cache_read_input_tokens: 1e6 }]);
  assert.deepEqual(['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-sonnet-5-5', 'claude-fable-5-2'].map(all), [29.2, 14.6, 14.6, 58.2]);
  assert.equal(S.estimateUsd([{ model: 'claude-haiku-5-5', input_tokens: 1e6, output_tokens: 1e6 }]), 0.6);
  assert.equal(S.estimateUsd([{ model: 'something-new', input_tokens: 1e6, output_tokens: 0 }]), 10, 'a model that is not in the table is priced as the dearest');
  const seen = new Map();
  const line = (id, out) => JSON.stringify({ type: 'assistant', message: { id, model: 'claude-sonnet-5-6', usage: { input_tokens: 100, output_tokens: out } } });
  S.usageInto([line('m1', 10), line('m1', 500000), line('m2', 500000), 'not json', JSON.stringify({ type: 'user', message: { content: 'x' } })], seen);
  assert.equal(seen.size, 2); assert.equal(S.estimateUsd([...seen.values()]), 10, 'a message written in parts counts once, with its last numbers');
  console.log('s4 estimate: one price table, cache writes and reads priced, an unknown model priced as the dearest, a message counted once');

  // s5 what a session says, as a state
  assert.deepEqual([{ state: 'working', status: 'busy', waitingFor: null }, { state: 'blocked', status: 'waiting', waitingFor: 'permission prompt' }, { state: 'working', status: 'waiting', waitingFor: 'input needed' }, { state: 'done', status: 'idle' }, { state: 'failed' }, { state: 'stopped' }, null].map(S.phaseOf), ['working', 'waiting', 'waiting', 'idle', 'gone', 'gone', 'gone']);
  assert.equal(S.waitText({ waitingFor: 'permission prompt' }, 'approve Write: /x/y.txt'), 'Approve Write: /x/y.txt', 'the session\'s own line when it has one');
  assert.equal(S.waitText({ waitingFor: 'input needed' }), 'It asked a question.'); assert.equal(S.waitText({ waitingFor: 'something new' }), 'It needs you: something new.');
  assert.equal(S.jobOf('backgrounded · 1a2b3c4d · SHOP-101 · after merge\n  claude attach 1a2b3c4d   open it'), '1a2b3c4d');
  assert.equal(S.copyOf('background session 1a2b3c4d keeps its own saved options, so the flags you passed started a copy as 9f8e7d6c'), '9f8e7d6c'); assert.equal(S.copyOf('backgrounded · 1a2b3c4d · x'), null);
  console.log('s5 a session\'s word as a state: working, waiting (with its own line about what it needs), turn over, gone; the id a start prints; a copy is recognised');

  // s6 a whole run against the stand-in: start, the two waits, the verdict, stop, continue
  const log = `${base}/claude.log`;
  Object.assign(process.env, { TEST_LAB_SESSIONS_HOME: home, TEST_LAB_CLAUDE_LOG: log, TEST_LAB_FAKE_STEP_MS: '60' });
  delete process.env.TEST_LAB_CLAUDE_CONFIG; delete process.env.TEST_LAB_COORDINATOR_JOB;
  const bin = standIn(`${base}/bin`);
  const driver = S.createSessionDriver({ bin: () => bin, home: () => home, dataDir: data });
  const outDir = `${repo}/.testlab/runs/r1`; const verdict = `${outDir}/verdict.json`;
  const prep = driver.prepare({ dir: sdir, roots: [repo, outDir], autonomy: 'supervised' });
  assert(prep.ok); assert(fs.existsSync(driver.guard()), 'the guard is copied into Test Lab\'s own folder');
  const secrets = { ADMIN_PASSWORD: 'hunter2-s3cret', APP_URL: 'https://staging.shop.example.test' };
  const brief = `Verify SHOP-101 [fake:push]. When you are done, write the verdict file at: ${verdict}`;
  const started = await driver.start({ cwd: repo, dir: sdir, secrets, args: S.testerArgs({ name: 'SHOP-101 · after merge', model: 'claude-opus-5-5', autonomy: 'supervised', settingsFile: prep.settingsFile, prompt: brief }) });
  assert(started.ok, JSON.stringify(started)); assert.match(started.job, /^[a-f0-9]{8}$/);
  const job = started.job; const jobDir = `${home}/.claude/jobs/${job}`;
  assert(!fs.existsSync(`${sdir}/secrets.json`), 'the session took the secrets and their file is gone');
  assert(fs.readFileSync(`${jobDir}/env.sh`, 'utf8').includes("export ADMIN_PASSWORD='hunter2-s3cret'"), 'the session\'s shell has them');
  for (const f of [log, prep.settingsFile, `${sdir}/hook.json`, `${jobDir}/state.json`]) assert(!fs.readFileSync(f, 'utf8').includes('hunter2-s3cret'), `no secret in ${path.basename(f)}`);
  const mine = async () => (await driver.list())?.find((x) => x.id === job) ?? null;
  const first = await mine(); assert(first && /^[a-f0-9-]{36}$/.test(first.sessionId)); assert(S.sameFolder(first.cwd, repo), 'listed in the project folder (Claude Code gives its real path)');
  const blocked = await until(async () => { const s = await mine(); return S.phaseOf(s) === 'waiting' ? s : null; });
  assert.equal(blocked.waitingFor, 'permission prompt'); assert.equal(S.waitText(blocked, driver.needsOf(job)), 'Approve Bash: npx playwright test checkout');
  fs.writeFileSync(`${jobDir}/answer`, '1');
  const asked = await until(async () => { const s = await mine(); return s?.waitingFor === 'input needed' ? s : null; });
  assert.match(S.waitText(asked, driver.needsOf(job)), /Which environment/);
  fs.writeFileSync(`${jobDir}/answer`, '1');
  await until(async () => S.phaseOf(await mine()) === 'idle');
  const v = JSON.parse(fs.readFileSync(verdict, 'utf8')); assert.equal(v.verdict, 'pass');
  const reader = driver.reader({ cwd: repo, sessionId: first.sessionId });
  const events = reader.events();
  assert.equal(events[0].kind, 'you'); assert.equal(events[0].system, true, 'the brief is marked as Test Lab\'s own message');
  assert(events.some((e) => e.kind === 'task' && e.agent === 'orchestrator' && e.state === 'started') && events.some((e) => e.kind === 'task' && e.agent === 'inspector'), 'the orchestrator and its experts show as tasks');
  assert(events.some((e) => e.kind === 'say' && /VERDICT: pass/.test(e.text)));
  // the session tried to publish twice: the deny rule caught the plain form, the guard hook the other
  const refused = events.filter((e) => e.kind === 'tool-result' && e.error);
  assert.equal(refused.length, 2); assert.match(refused[0].text, /denied/); assert.match(refused[1].text, /Publishing .* is not available to a run/);
  assert.deepEqual(reader.events(), [], 'a second read gives only what is new');
  assert(reader.spent() > 0 && reader.spent() < 1, `an estimate from the transcript's usage (${reader.spent()})`);
  // the same project folder reached through a link (/var and /private/var on macOS, a junction on Windows): the same
  // transcript, so the same activity and cost; found by name alone the run would show nothing and never meet its limit
  { const link = `${T}/repo-through-a-link`; fs.symlinkSync(repo, link, 'junction'); const viaLink = driver.reader({ cwd: link, sessionId: first.sessionId });
    assert.equal(S.projectDir(link, home), S.projectDir(repo, home)); assert.equal(viaLink.events().length, events.length, 'a project reached through a link shows no activity'); assert(viaLink.spent() > 0, 'nor a cost');
    assert.equal(driver.ownFiles({ cwd: link, sessionId: first.sessionId }), driver.ownFiles({ cwd: repo, sessionId: first.sessionId })); }
  // continuing a session that is still listed would start a copy: the copy is recognised and stopped, never kept
  const tooEarly = await driver.resume({ cwd: repo, dir: sdir, sessionId: first.sessionId, prompt: 'go on', secrets });
  assert(!tooEarly.ok && /copy/.test(tooEarly.error), JSON.stringify(tooEarly)); assert.match(tooEarly.copy, /^[a-f0-9]{8}$/);
  assert(!(await driver.list()).some((x) => x.id === tooEarly.copy), 'the copy was stopped');
  { // a copy Claude Code does not stop: said, not told as stopped, and tried again until it is
    const no = path.join(home, 'fail-stop'); fs.writeFileSync(no, ''); const kept = await driver.resume({ cwd: repo, dir: sdir, sessionId: first.sessionId, prompt: 'go on', secrets }); const there = async () => (await driver.list()).some((x) => x.id === kept.copy);
    assert(!kept.ok && /could not be stopped, and it goes on using your Claude plan/.test(kept.error) && kept.error.includes(`claude stop ${kept.copy}`), kept.error); assert(await there()); await driver.endCopies(); assert(await there()); fs.rmSync(no); await driver.endCopies(); assert(!(await there()), 'the copy is tried again'); }
  assert(!fs.existsSync(`${sdir}/secrets.json`), 'a failed continue leaves no secrets file behind');
  okay(await driver.stop(job)); assert(await driver.gone(job, { tries: 10, everyMs: 50 }));
  assert(!(await driver.stop('../../etc')).ok && !(await driver.stop('')).ok, 'only a job id is ever handed to claude stop');
  const again = await driver.resume({ cwd: repo, dir: sdir, sessionId: first.sessionId, prompt: `Run it again. Write the verdict file at: ${outDir}/verdict-2.json`, secrets });
  assert(again.ok, JSON.stringify(again)); assert.equal(again.job, job, 'the same session, not a copy');
  await until(async () => S.phaseOf(await mine()) === 'idle'); assert(fs.existsSync(`${outDir}/verdict-2.json`));
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l).argv);
  assert.deepEqual(calls.filter((a) => a.includes('--resume')).map((a) => a.length), [4, 4, 4], 'every continue: --bg --resume <session> <message>, nothing else');
  assert(!fs.readFileSync(log, 'utf8').includes('hunter2-s3cret'), 'no secret on any command line');
  okay(await driver.stop(job));
  // a start that fails says why, and leaves no secrets file
  fs.writeFileSync(`${home}/fail-start`, 'Error: Workspace not trusted. Run `claude` in /x once and accept the trust prompt, then retry.\n');
  const failed = await driver.start({ cwd: repo, dir: sdir, secrets, args: S.testerArgs({ name: 'n', model: 'm', autonomy: 'auto', settingsFile: prep.settingsFile, prompt: 'p' }) });
  assert(!failed.ok && failed.trust && /not trusted/.test(failed.error)); assert(!fs.existsSync(`${sdir}/secrets.json`));
  fs.rmSync(`${home}/fail-start`);
  assert.deepEqual((await driver.list()).filter((x) => x.cwd === repo), [], 'nothing left running');
  console.log('s6 a run as a session: started with its options, secrets only through the start hook (not in argv, settings or state), permission then question shown with the session\'s own words, verdict read, publishing refused by rule and by guard, a copy never kept, stop, continue as the same session');
  // a misspelt window step is an error, not "all window checks passed" (it stops before anything is launched)
  { const r = require('node:child_process').spawnSync(process.execPath, [path.join(__dirname, 'window.js'), 'no-such-step'], { encoding: 'utf8', timeout: 20000 });
    assert.equal(r.status, 2, `an unknown window step ended with ${r.status}: ${r.stdout}`); assert(/Unknown step: no-such-step/.test(r.stderr) && !/passed/.test(r.stdout)); console.log('s7 an unknown window step is an error'); }
  // s8 a terminal's output is masked as it comes: a secret cut in two by the pty is held together, the order of
  // everything else is kept, and an end that only looks like the start of a secret is shown after a moment
  {
    const SECRETS = ['hunter2-fixture', 'bs-secret-fixture']; const mask = (t) => SECRETS.reduce((x, s) => x.split(s).join('••••••'), t);
    const tailOf = (text) => { let n = 0; for (const s of SECRETS) for (let k = Math.min(s.length - 1, text.length); k > n; k--) if (text.endsWith(s.slice(0, k))) { n = k; break; } return n; };
    const got = []; const feed = S.streamMask(mask, tailOf, (x) => got.push(x), 60, 60);
    feed('login as qa with hun'); assert.deepEqual(got, ['login as qa with '], 'the start of a secret was shown before the rest came');
    feed('ter2-fix'); feed('ture ok\r\n'); assert.equal(got.join(''), 'login as qa with •••••• ok\r\n', `a secret split over three writes shows: ${got.join('')}`);
    feed('whole hunter2-fixture and bs-secret-fixture.'); assert.equal(got.join('').includes('fixture'), false);
    got.length = 0; feed('the hunt'); assert.deepEqual(got, ['the ']); await new Promise((r) => setTimeout(r, 140)); assert.deepEqual(got, ['the ', 'hunt'], 'a held end is never shown');
    got.length = 0; feed('b'); feed('s-'); feed('x'); assert.equal(got.join(''), 'bs-x', 'characters were lost or reordered');
    // the halves further apart than the wait: what was shown stays, the rest of the secret is masked; also in three pieces, and when it was no secret
    const slow = async (...parts) => { got.length = 0; feed('\r\n'); for (const x of parts) { feed(x); await new Promise((r) => setTimeout(r, 90)); } return got.join('').trim(); };
    assert.equal(await slow('pw hunter', '2-fixture ok'), 'pw hunter•••••• ok', 'a secret written slowly shows whole'); assert.equal(await slow('pw hunt', 'er2-', 'fixture ok'), 'pw hunter2-•••••• ok');
    assert.equal(await slow('pw hunt', 'ing season'), 'pw hunting season'); assert.equal(await slow('hunt', 'hunter2-fixture.'), 'hunt••••••.'); assert.equal(await slow('hunt', 'hunt', 'er2-fixture'), 'hunthunt••••••'); assert.equal(await slow('b', 's', '-', 'secret-fixture!'), 'bs-••••••!');
    // a secret that another one starts with: whole in what was shown and let go of, before the longer one is ruled out
    { const two = ['Passw0rd1', 'Passw0rd']; const g3 = []; const f3 = S.streamMask((t) => two.reduce((x, s) => x.split(s).join('••••••'), t), (text) => { let n = 0; for (const s of two) for (let k = Math.min(s.length - 1, text.length); k > n; k--) if (text.endsWith(s.slice(0, k))) { n = k; break; } return n; }, (x) => g3.push(x), 40, 40);
      for (const x of ['Passw0r', 'd', ' ok']) { f3(x); await new Promise((r) => setTimeout(r, 80)); } assert(!g3.join('').includes('Passw0rd') && / ok$/.test(g3.join('')), `a short secret inside a longer one shows: ${g3.join('')}`); }
    // the terminal's own codes between two pieces (Windows' console draws a line again and erases its rest in the middle
    // of a write): seen past, also when a code is itself cut in two; what is not a secret comes through unchanged
    for (const parts of [['x:hunter2\x1b[K', '-fixture ='], ['x:hunter2', '\x1b[K-fixture ='], ['x:hunter2\x1b[?25h\x1b', '[K-fixture ='], ['x:hunter2\x1b[K-fixture =']]) { const g = []; const f = S.streamMask(mask, tailOf, (x) => g.push(x), 40, 40); for (const x of parts) f(x); assert.equal(g.join('').replace(/\x1b\[[?\d]*[A-Za-z]/g, ''), 'x:•••••• =', JSON.stringify([parts, g])); }
    for (const seq of ['\x1b[5;12H', '\x1b[1m']) { const g = []; const f = S.streamMask(mask, tailOf, (x) => g.push(x), 40, 40); f(`x:hunter2${seq}`); f('-fixture ='); assert.equal(g.join(''), `x:hunter2${seq}•••••• =`, JSON.stringify([seq, g])); }
    { const g = []; const f = S.streamMask(mask, tailOf, (x) => g.push(x), 40, 40); const plain = '\x1b[1mh\x1b[0m hun\x1b[K\r\n\x1b]0;hunt\x07hu\x1b[2;3Hh\x1b[31mm\x1b[0m end\x1b'; for (const c of [plain.slice(0, 9), plain.slice(9, 20), plain.slice(20)]) f(c); await new Promise((r) => setTimeout(r, 90)); assert.equal(g.join('').replace(/\x1b\[K/g, ''), plain.replace(/\x1b\[K/g, ''), JSON.stringify(g)); }
    // every kind of code, whole and cut in two anywhere, at once and after a pause: the secret is never there whole, and all the codes come through
    { const ALL = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\|(?:\x1b\[|\x9b)[\x07 -?]*[@-~]|\x1b[ -/]*[0-~]|[\x00-\x07\x0e\x0f]/g; const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const codes = { 'tput sgr0': '\x1b(B\x1b[m', 'a colour with colons': '\x1b[38:2::1:2:3m', 'a private one': '\x1b[>4;2m', 'a title': '\x1b]0;a title\x07', 'a link': '\x1b]8;;https://shop.example.test\x1b\\', 'a string': '\x1bP1$r0m\x1b\\', 'save the cursor': '\x1b7', 'keypad': '\x1b=', 'shift in': '\x0f', bell: '\x07', nothing: '\x00', 'an 8-bit colour': '\x9b1m', 'a bell inside a code': '\x1b[3\x071m' };
      await Promise.all(Object.entries(codes).map(async ([name, code]) => { const whole = `x:hunter2${code}-fixture =`; for (let i = 9; i <= 9 + code.length; i += 1) for (const pause of [0, 70]) { const g = []; const f = S.streamMask(mask, tailOf, (x) => g.push(x), 30, 30); f(whole.slice(0, i)); if (pause) await wait(pause); f(whole.slice(i)); await wait(70); const all = g.join(''); const seen = all.replace(ALL, ''); assert(!seen.includes('hunter2-fixture') && /^x:(?:hunter2)?•••••• =$/.test(seen), `${name}, cut at ${i}, ${pause} ms: ${JSON.stringify(g)}`); assert(all.includes(code), `${name}: the code is lost: ${JSON.stringify(g)}`); } }));
      const g = []; const f = S.streamMask(mask, tailOf, (x) => g.push(x), 30, 30); f('\x1b]0;hunter2-'); await wait(70); f('fixture\x07ok'); assert.equal(g.join(''), '\x1b]0;••••••\x07ok', 'a secret in a title'); g.length = 0; const long = `\x1b]1337;${'A'.repeat(200_000)}\x07`; const t = Date.now(); for (let i = 0; i < long.length; i += 1000) f(long.slice(i, i + 1000)); f('done'); assert.equal(g.join(''), `${long}done`, 'a picture comes through'); assert(Date.now() - t < 3000, `${Date.now() - t} ms`); }
    // a longer start is held longer
    { const g2 = []; const f2 = S.streamMask(mask, tailOf, (x) => g2.push(x), 30, 400); f2('hun'); await new Promise((r) => setTimeout(r, 90)); assert.equal(g2.join(''), 'hun'); f2(' hunt'); await new Promise((r) => setTimeout(r, 90)); assert.equal(g2.join(''), 'hun '); f2('er2-fixture'); assert.equal(g2.join(''), 'hun ••••••'); }
    console.log('s8 terminal masking as a stream: a secret split across writes is masked however far apart, a false start is shown after a moment, order kept');
  }
  // s9 with every permission on, against the stand-in and through its real transcript: a run that ended well goes out by
  // itself, and one that broke off, was interrupted, never said it was done, or ended while Test Lab was closed waits
  {
    const ALL = { defects: true, comment: true, move: true, pr: true }; const kit9 = require('./session-kit.js').sessionKit(T, 's9'); const jira9 = await require('./jira-stub.js')(); const repo9 = `${T}/s9-repo`; fs.mkdirSync(repo9, { recursive: true });
    const safe = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${s}`), decryptString: (b) => b.toString().replace(/^enc:/, '') }; const { createVault } = require('../src/product/vault.js');
    const vault9 = createVault({ file: `${T}/s9-vault.json`, safeStorage: safe }); vault9.set('jira:token', 'stub-token'); const seal = { get: (id) => vault9.get(`permissions:${id}`), set: (id, x) => vault9.set(`permissions:${id}`, x), delete: () => {} };
    const projects9 = require('../src/product/projects.js').createProjects({ file: `${T}/s9-projects.json`, seal }); const { createPipeline } = require('../src/product/pipeline.js'); const client = require('../src/product/jira.js').createJiraClient({ site: 'x.atlassian.net', email: 'qa@example.test', token: 'stub-token', baseUrl: jira9.url });
    const sv = projects9.save({ name: 'Web shop', repo: repo9, jira: { site: 'x.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, agent: { autonomy: 'autonomous' }, environments: [], workflow: { trigger: ['Ready for QA'], types: ['Story', 'Bug'], onPass: 'Tested', onFail: 'Rework', posts: { comment: true, defects: true, move: true, pr: false } }, practices: { defects: { mode: 'subtask', issueType: 'Rework', linkType: 'Relates', labels: [] }, moves: { never: ['Done'], skipLabel: '' }, comments: { maxWords: 0 } } }, { permissions: ALL }); assert(sv.ok, JSON.stringify(sv)); const P9 = sv.project.id;
    const until9 = async (fn, why, ms = 15_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 30)); } throw new Error(`timed out: ${why}`); };
    let looks9 = 0; { const list = kit9.driver.list; kit9.driver.list = (...a) => { looks9 += 1; return list(...a); }; } // each look at the sessions begins with their list, and the next begins only when that one is over
    let changed9 = null; const open = () => createPipeline({ dir: `${T}/s9-state`, projects: projects9, vault: vault9, sessions: kit9.driver, timing: kit9.timing, jiraFor: () => client, githubFor: () => null, onChange: () => changed9?.() });
    const K = 'SHOP-101'; let pipe = open(); const t9 = () => pipe.status(P9).tickets.find((x) => x.key === K); const said = [];
    const go = async (notes, during = null) => {
      assert(projects9.save({ ...projects9.get(P9), notes }).ok); jira9.issues[K].fields.status.name = 'Ready for QA'; await pipe.poll(P9); pipe.requeue(P9, K); const n = jira9.writes.length; const r = await pipe.run(P9, K); assert(r.ok, JSON.stringify(r));
      await until9(() => t9().state === 'needs-you', 'the question'); await during?.(); await until9(() => { kit9.answer(pipe, P9); return ['posted', 'awaiting-approval'].includes(t9().state); }, `the end of ${notes}`); await new Promise((x) => setTimeout(x, 150)); await until9(() => t9().state !== 'posting' && (!t9().draft?.due || notes === 'closed at the draft'), `what goes by itself after ${notes}`); // (each save is on the disk before the next write: slow on some)
      return { state: t9().state, hold: (t9().hold ?? []).join(' '), sent: jira9.writes.slice(n).map((w) => w.kind) };
    };
    const waits = (r, why, name) => { assert.equal(r.state, 'awaiting-approval', `${name} was posted by itself: ${JSON.stringify(r)}`); assert.deepEqual(r.sent, [], name); assert.match(r.hold, why, name); said.push(name); };
    { const r = await go('ended well'); assert.equal(r.state, 'posted', JSON.stringify(r)); assert.deepEqual(r.sent, ['comment', 'attachment', 'move']); }
    waits(await go('[fake:broke]'), /broke off \(API Error: 529 overloaded\)/, 'an error of the API'); waits(await go('[fake:esc]'), /was interrupted/, 'the Esc key'); waits(await go('[fake:mute]'), /broke off/, 'no word that it was done');
    // closed while it waits, answered and found again at work: it is seen to its end and goes out
    { const r = await go('found again', async () => { pipe.close(); await new Promise((x) => setTimeout(x, 100)); const n = looks9; pipe = open(); /* seen at work, not only on record as waiting: answered before the first look, it would have ended while closed */ await until9(() => t9()?.state === 'needs-you' && looks9 >= n + 2, 'found again'); }); assert.equal(r.state, 'posted', `a run found again at work waits for ever: ${JSON.stringify(r)}`); }
    // closed while it waits, and it ends before the next start: nobody here saw how, so it waits
    waits(await go('ended while closed', async () => {
      const job = pipe.attachable(P9, t9().runs.at(-1).id).job; pipe.close(); fs.writeFileSync(path.join(kit9.home, '.claude', 'jobs', job, 'answer'), '1');
      for (let i = 0; i < 200 && kit9.state(job)?.state !== 'done'; i += 1) { await kit9.driver.list(); await new Promise((x) => setTimeout(x, 40)); } assert.equal(kit9.state(job)?.state, 'done'); pipe = open();
    }), /Test Lab was closed/, 'an end while Test Lab was closed');
    // closed the moment its draft is made: nothing starts after that, and the next start says why it waits, once
    { const n = jira9.writes.length; let shut = false; const r = await go('closed at the draft', () => { const p = pipe; const runs = t9().runs.length; changed9 = () => { const t = p.status(P9).tickets.find((x) => x.key === K); if (!shut && t?.state === 'awaiting-approval' && t.runs.length === runs) { shut = true; p.close(); } }; });
      changed9 = null; assert(shut); assert.deepEqual(r.sent, [], 'sent after Test Lab was closed'); for (let i = 0; i < 2; i += 1) { pipe.close(); pipe = open(); await new Promise((x) => setTimeout(x, 300)); assert.equal(t9().state, 'awaiting-approval'); assert.equal((t9().hold ?? []).filter((x) => /closed before this could go out by itself/.test(x)).length, 1); } assert.equal(jira9.writes.length, n); said.push('a close as its draft is made'); }
    // bugs without their ids are asked for once, in the same session; the run is confirmed, so with its ids both are filed
    { const n = kit9.starts().length; const r = await go('[fake:fail]'); const more = kit9.starts().slice(n); assert.equal(more.length, 2, 'asked once'); assert(more[1].resume && /without the defect id/.test(more[1].prompt)); assert.equal(r.state, 'awaiting-approval'); assert.deepEqual(r.sent, []); assert(t9().draft.defects.every((x) => /it has no defect id/.test(x.hold))); assert(!/changed more/.test(r.hold), r.hold); }
    { const n = kit9.starts().length; const r = await go('[fake:fail] [fake:confirmed]'); assert.equal(kit9.starts().length, n + 1, 'nothing to ask'); assert.equal(r.sent.filter((k) => k === 'issue').length, 2, JSON.stringify([r, t9().draft?.defects])); }
    pipe.close(); jira9.close?.(); console.log(`s9 every permission on: a run that ended well goes out by itself, also one found again after a restart; it waits after ${said.join(', ')}; missing defect ids are asked for once`);
  }
  // s10 a start whose answer nobody got: its session is the run's own again, or it is ended; never two at work on one ticket,
  // and a session of the person's with the same name in the same folder is left alone
  {
    const jira = await require('./jira-stub.js')(); const { world, until, wait } = require('./world.js')(T, () => jira); const said = []; const K = 'SHOP-101';
    const open = (name, over = {}) => { const w = world(name, over, { driver: { startMs: 5000, lateMs: 1500 }, jira }); w.kit.timing.seekMs = 2500; jira.issues[K].fields.status.name = 'Ready for QA'; const jobs = path.join(w.kit.home, '.claude', 'jobs');
      const own = { sessionId: '00000000-0000-4000-8000-00000000abcd', cwd: w.repo, name: `${K} · Test`, state: 'idle', startedAt: new Date().toISOString() }; fs.mkdirSync(path.join(jobs, 'abcdabcd')); fs.writeFileSync(path.join(jobs, 'abcdabcd', 'state.json'), JSON.stringify(own));
      return Object.assign(w, { late: (o = {}) => fs.writeFileSync(path.join(w.kit.home, 'late-start'), JSON.stringify({ ms: 9000, ...o })), list: (on) => { const f = path.join(w.kit.home, 'fail-list'); if (on) fs.rmSync(f, { force: true }); else fs.writeFileSync(f, ''); },
        mine: () => fs.readdirSync(jobs).filter((j) => j !== 'abcdabcd' && w.kit.state(j)), working: () => w.mine().filter((j) => !['stopped', 'done'].includes(w.kit.state(j).state)), job: () => w.ticket(K)?.runs.at(-1)?.job ?? null,
        over: async (name_) => { await w.close(); assert.equal(w.kit.state('abcdabcd').state, 'idle', `${name_}: the person's own session was touched`); said.push(name_); } }); };
    { // answered too late: the session is found and seen to its end; so is one that is continued
      const w = open('s10a'); await w.pipe.poll(w.pid); w.late(); const r = await w.run(K); assert(r.ok, JSON.stringify(r)); assert.deepEqual(w.mine(), [w.job()], 'the session is not the run\'s'); await until(() => w.ticket(K).state === 'needs-you');
      await w.pipe.pause(w.pid); assert.equal(w.ticket(K).state, 'paused'); w.late(); const c = await w.run(K, { resume: true }); assert(c.ok, JSON.stringify(c)); assert.deepEqual(w.mine(), [w.job()]); const t = await w.settled(K); assert.equal(t.state, 'awaiting-approval', t.error); await w.over('a late answer, at a start and at a continue');
    }
    { // no answer, and no list to find it in: said; found later it is stopped, also when the next start is what finds it
      const w = open('s10b'); await w.pipe.poll(w.pid); w.list(false); w.late(); const r = await w.run(K); assert(!r.ok && /did not answer in time/.test(r.error), JSON.stringify(r)); assert.equal(w.ticket(K).state, 'failed'); assert.equal(w.working().length, 1); const [first] = w.mine();
      w.reopen(); w.list(true); await until(() => w.kit.state(first).state === 'stopped'); await until(() => /found later and stopped/.test(w.ticket(K).error));
      w.list(false); w.late(); assert(!(await w.run(K)).ok); assert.equal(w.working().length, 1); const [second] = w.working(); { const no = await w.run(K); assert(!no.ok && /does not say what runs/.test(no.error), JSON.stringify(no)); assert.equal(w.mine().length, 2, 'started beside one that may be at work'); } const slow = path.join(w.kit.home, 'slow-stopped'); fs.writeFileSync(slow, '800'); w.list(true); await until(() => w.kit.state(second).state === 'stopped'); /* (the background's look has stopped it and has not heard so yet, as on a slow computer: the start waits for that) */ okay(await w.run(K)); fs.rmSync(slow); assert.equal(w.kit.state(second).state, 'stopped', 'the next start leaves the earlier one at work'); await until(() => w.job()); assert.deepEqual(w.working(), [w.job()]); await w.over('no answer and no list');
    }
    { // closed while Claude Code starts it; closed before its session's id is known; closed and then stopped by the person
      const w = open('s10c'); await w.pipe.poll(w.pid); w.late({ ms: 3000 }); const p = w.run(K); await until(() => w.working().length === 1 && fs.existsSync(path.join(w.ticket(K).runs.at(-1).sdir, 'session.json'))); w.reopen(); await until(() => w.job()); assert.deepEqual(w.mine(), [w.job()]); await p; const t = await w.settled(K); assert.equal(t.state, 'awaiting-approval', t.error); assert.equal(w.mine().length, 1);
      w.list(false); const q = w.run(K, { again: true }); await until(() => w.ticket(K).runs.length === 2 && w.job()); const job = w.job(); w.reopen(); w.list(true); await until(() => w.ticket(K).state === 'needs-you'); assert.equal(w.job(), job); await q; await w.pipe.stop(w.pid); assert.equal(w.kit.state(job).state, 'stopped'); await w.over('a close in between');
    }
    for (const how of ['stop', 'pause']) { // stopped while Claude Code is still starting it: said at once, and gone when it is over
      const w = open(`s10h-${how}`); await w.pipe.poll(w.pid); w.late({ ms: 2500 }); const p = w.run(K); await until(() => w.ticket(K)?.state === 'running'); const seen = () => w.pipe.status(w.pid).tickets.find((t) => t.key === K); assert(!seen().stopping); okay(await w.pipe[how](w.pid)); assert.equal(seen().state, 'running'); assert.equal(seen().stopping, how, 'nothing says that it is stopping'); await p; await until(() => w.ticket(K).state === (how === 'stop' ? 'stopped' : 'paused')); assert(!seen().stopping); await until(() => !w.working().length); await w.over(`a ${how} while it starts`);
    }
    { // Claude Code refuses the stop: the run goes on, and the window is told that it is not stopping any more
      const heard = []; let w = null; const seen = () => w?.pipe?.status(w.pid).tickets.find((t) => t.key === K); w = world('s10i', { notes: '[fake:slow]' }, { jira, pipeline: { onChange: () => heard.push(seen()?.stopping ?? null) } }); jira.issues[K].fields.status.name = 'Ready for QA'; await w.pipe.poll(w.pid); okay(await w.run(K)); await until(() => w.ticket(K).runs.at(-1).job);
      const f = path.join(w.kit.home, 'fail-stop'); fs.writeFileSync(f, ''); heard.length = 0; const no = await w.pipe.stop(w.pid); assert(!no.ok && /did not stop the session/.test(no.error), JSON.stringify(no)); assert.equal(heard[0], 'stop'); assert.equal(heard.at(-1), null, 'the window still says that it is stopping'); assert.equal(seen().state, 'needs-you'); assert(seen().waiting.unstopped, 'and says that it could not be stopped'); const up = () => w.kit.state(w.ticket(K).runs.at(-1).job)?.state !== 'stopped'; assert(up(), 'its session works on'); fs.rmSync(f); await until(() => seen().state === 'stopped' && !up()); /* (tried again by itself) */ await w.close(); said.push('a stop Claude Code refuses');
    }
    { const w = open('s10d'); await w.pipe.poll(w.pid); w.late({ ms: 3000 }); const p = w.run(K); await until(() => w.working().length === 1); w.list(false); w.reopen(); okay(await w.pipe.stop(w.pid)); assert.equal(w.ticket(K).state, 'stopped'); w.list(true); await until(() => !w.working().length); await p; await w.over('a stop before it is found'); }
    { // found again after a close, it has the code folders and the spending its run was started with
      const code = path.join(T, 's10-code'); fs.mkdirSync(code, { recursive: true }); const w = open('s10f', { practices: { preMerge: { where: 'local', codeRepos: [code] } }, workflow: { trigger: ['In QA'] }, stages: [{ id: 'pre', name: 'Before merge', statuses: ['Ready for QA'], purpose: 'pre-merge' }] }); const roots = () => JSON.parse(fs.readFileSync(path.join(w.ticket(K).runs.at(-1).sdir, 'hook.json'), 'utf8')).roots; await w.pipe.poll(w.pid);
      w.list(false); const p = w.run(K); await until(() => w.job()); assert(roots().includes(code), JSON.stringify([w.ticket(K).stage, roots()])); w.reopen(); w.list(true); await until(() => w.ticket(K).state === 'needs-you'); assert(roots().includes(code), 'closed before its id was known: its code folder is lost'); await p; await w.pipe.pause(w.pid);
      w.late({ ms: 3000 }); const c = w.run(K, { resume: true }); await until(() => w.working().length === 1); const r0 = w.ticket(K).runs.at(-1); const { cwd } = w.kit.state(w.mine()[0]); const sub = path.join(require('../src/product/sessions.js').projectDir(cwd, w.kit.home), r0.sessionId, 'subagents'); fs.mkdirSync(sub, { recursive: true }); fs.writeFileSync(path.join(sub, 'agent-1.jsonl'), `${JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { id: 'spent-meanwhile', model: 'claude-opus-5-5', usage: { input_tokens: 0, output_tokens: 1e6 }, content: [] } })}\n`);
      w.reopen(); await until(() => w.job()); assert(roots().includes(code), 'closed during a continue: its code folder is lost'); const r = w.ticket(K).runs.at(-1); assert(r.base < 1, `what its experts spent while Test Lab was closed is not counted: ${r.base}`); await c; await w.pipe.stop(w.pid); await w.over('a close, with its folders and its spending');
    }
    { // reopened to talk to, and no answer: the session that came of it is stopped
      const w = open('s10g'); await w.pipe.poll(w.pid); okay(await w.run(K)); await w.settled(K); const job = w.job(); await until(() => w.kit.state(job).state === 'stopped'); w.list(false); w.late(); const pend = w.pipe.continueSession(w.pid, w.ticket(K).runs.at(-1).id); await wait(300); void pend; w.list(true); await until(() => w.kit.state(job).state !== 'stopped'); w.list(false); const r = await pend; assert(!r.ok, JSON.stringify(r)); w.list(true); await until(() => w.kit.state(job).state === 'stopped'); await w.over('a conversation that was not answered');
    }
    { // closed, and no session ever came: the ticket says so, and can be started again
      const w = open('s10e'); await w.pipe.poll(w.pid); w.late({ ms: 2000, session: false }); const p = w.run(K); await until(() => w.ticket(K)?.state === 'running'); w.reopen(); await until(() => w.ticket(K).state === 'interrupted'); await p; assert.equal(w.pipe.status(w.pid).active, null); okay(await w.run(K)); await until(() => w.job()); assert.deepEqual(w.working(), [w.job()]); await w.over('a close with no session');
    }
    jira.close?.(); console.log(`s10 a start nobody saw the end of: its session is watched or stopped, after ${said.join('; ')}`);
  }
  // s11 with CLAUDE_CONFIG_DIR set, a run is followed, costed and stopped at its limit as without it, and the coordinator is found
  {
    const jira = await require('./jira-stub.js')(); const { world, until, wait } = require('./world.js')(T, () => jira); const K = 'SHOP-101'; const open = async (name, notes, o = {}, driver = {}) => { const w = world(name, { notes, agent: { autonomy: 'autonomous', budgetUsd: 5, ...o } }, { driver, jira, timing: { blindCostMs: 400 } }); jira.issues[K].fields.status.name = 'Ready for QA'; await w.pipe.poll(w.pid); const r = await w.run(K); assert(r.ok, r.error); return w; };
    const texts = (w) => { try { return fs.readFileSync(path.join(w.kit.data, 'projects', w.pid, 'runs', `${w.ticket(K).runs.at(-1).id}.jsonl`), 'utf8'); } catch { return ''; } };
    for (const conf of [null, path.join(T, 's11-moved')]) {
      const w = await open(conf ? 's11b' : 's11a', '[fake:spend]', {}, { conf }); await until(() => w.ticket(K).state === 'paused'); assert.match(w.ticket(K).error, /over the \$5\.00 limit/); assert(w.ticket(K).runs.at(-1).cost > 5, 'cost'); assert(/Handing|achilles|SHOP-101/i.test(texts(w))); assert.equal(w.kit.state(w.ticket(K).runs.at(-1).job).state, 'stopped');
      const j = path.join(w.kit.conf, 'jobs', 'c0c0c0c0'); fs.mkdirSync(j, { recursive: true }); const st = { sessionId: '00000000-0000-4000-8000-0000000000c0', cwd: w.repo, name: 'QA Loop', state: 'idle' }; fs.writeFileSync(path.join(j, 'state.json'), JSON.stringify(st));
      const { sessions } = require('../src/coordination.js'); const seen = sessions(w.kit.home).find((x) => x.job === 'c0c0c0c0'); assert(seen && seen.subagents.startsWith(w.kit.conf), 'the coordinator is not found'); const { projectDir } = require('../src/claude-home.js'); fs.mkdirSync(projectDir(w.repo, w.kit.home), { recursive: true }); fs.writeFileSync(path.join(projectDir(w.repo, w.kit.home), `${st.sessionId}.jsonl`), `${JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'Watching.' }] } })}\n`);
      assert(/Watching\./.test(JSON.stringify(require('../src/loop.js').transcript({ coordinator: { ...st, job: 'c0c0c0c0' }, home: w.kit.home }))), 'its conversation is not found'); const shut = require('../src/coordinator.js').privateOf({ coordinator: { ...st, job: 'c0c0c0c0' }, home: w.kit.home, projectDir }); const trees = shut.map((x) => x.tree); assert(trees.length === 3 && trees.every((d) => d.startsWith(w.kit.conf)), `what no run touches: ${trees}`);
      const { decide } = require('../src/product/run-hook.js'); const may = (command) => decide({ tool_name: 'Bash', tool_input: { command }, cwd: w.repo }, { roots: [w.repo], protect: shut })?.hookSpecificOutput?.permissionDecision; const u = (d) => d.replace(/\\/g, '/'); const rec = u(trees.find((d) => d.endsWith('.jsonl'))); const C = u(w.kit.conf); const V = conf ? '$CLAUDE_CONFIG_DIR' : C;
      for (const c of [`cat "${rec}"`, `cat ${C}/projects/*/*.jsonl`, `grep -rh proof ${C}/projects`, `grep -rh proof ${C}`, `cd ${C}/projects && cat -- */*`, `cd ${C}/projects && grep -r proof`, `cat "${V}"/projects/*/*.jsonl`, `grep -r proof ${V}`, `find ${C} -name '*.jsonl' -exec cat {} +`, `tar cf - ${C}/projects | strings`]) assert.equal(may(c), 'deny', `a run may read the coordinator's record: ${c}`); assert.notEqual(may('grep -r proof src'), 'deny'); assert.notEqual(may('cat a.json'), 'deny'); await w.close();
    }
    // what a run costs cannot be read: with a limit it is stopped and says why; without one it goes on and says so; a stop Claude Code refuses is tried again
    const record = (w) => { const r = w.ticket(K).runs.at(-1); const d = path.join(w.kit.conf, 'projects'); return path.join(d, fs.readdirSync(d)[0], `${r.sessionId}.jsonl`); }; const file = (w) => until(() => { try { return w.kit.state(w.ticket(K).runs.at(-1).job).tester.step === 'slow' && fs.existsSync(record(w)) && record(w); } catch { return null; } });
    const bad = { 'no record': (f) => fs.rmSync(f), 'a record without usage': () => {}, 'a record that cannot be opened': (f) => { fs.rmSync(f); fs.mkdirSync(f); } };
    let n = 0; for (const [name, spoil] of Object.entries(bad)) { const w = await open(`s11c${n += 1}`, `[fake:slow]${/usage/.test(name) ? ' [fake:mute]' : ''}`); spoil(await file(w)); await until(() => w.ticket(K).state === 'paused').catch(() => { throw new Error(`${name}: ${w.ticket(K).state} goes on with a limit nobody can keep`); }); assert.match(w.ticket(K).error, /what it costs cannot be read: .*\$5\.00 limit could not be kept/); assert(!w.ticket(K).error.includes(w.kit.conf) && !/\.jsonl/.test(w.ticket(K).error), `a file path in the sentence: ${w.ticket(K).error}`); assert(/Its record would be at .*\.jsonl/.test(texts(w)), 'the details do not say which file'); assert.equal(w.kit.state(w.ticket(K).runs.at(-1).job).state, 'stopped'); await w.close(); }
    { // its first answer takes long: the record is there and nothing is said yet, so nothing is spent
      const w = await open('s11g', '[fake:slow]'); fs.writeFileSync(await file(w), `${JSON.stringify({ type: 'user', message: { content: 'x' } })}\n${' '.repeat(200_000)}\n`); await wait(2500); assert.equal(w.ticket(K).state, 'running', w.ticket(K).error); assert(!/cannot be read/.test(texts(w))); await w.close(); }
    { const w = await open('s11d', '[fake:slow]', { budgetUsd: 0 }); fs.rmSync(await file(w)); await until(() => /costs cannot be read/.test(texts(w))); assert.equal(w.ticket(K).state, 'running'); await w.close(); }
    { const w = await open('s11e', '[fake:slow]'); await file(w); fs.writeFileSync(path.join(w.kit.home, 'fail-stop'), ''); fs.rmSync(await file(w)); await until(() => w.ticket(K).state === 'needs-you'); assert.match(w.ticket(K).waiting.text, /could not be stopped, and it goes on using your Claude plan or API key\. It has to stop, because its cost could not be read\. Claude Code did not stop it/); const { job } = w.ticket(K).runs.at(-1); fs.rmSync(path.join(w.kit.home, 'fail-stop')); await until(() => w.ticket(K).state === 'paused'); assert.equal(w.kit.state(job).state, 'stopped'); await w.close(); }
    { const w = await open('s11f', '[fake:slow]'); await wait(300); const f = await file(w); fs.writeFileSync(path.join(w.kit.home, 'fail-list'), ''); fs.rmSync(f); const { job } = w.ticket(K).runs.at(-1); await until(() => w.kit.state(job).state === 'stopped').catch(() => { throw new Error('with no list of sessions nobody looks at the cost'); }); fs.rmSync(path.join(w.kit.home, 'fail-list')); await until(() => w.ticket(K).state === 'paused'); await w.close(); }
    delete process.env.CLAUDE_CONFIG_DIR; jira.close?.(); console.log('s11 with CLAUDE_CONFIG_DIR set a run is followed and stopped at its limit, and the coordinator is found; a run with a limit whose cost cannot be read is stopped, whatever the reason; without a limit it says so');
  }
  // s12 a file with a byte order mark, or in UTF-16 as Windows PowerShell writes it, is the same file: a verdict, a defect's
  // record, a request to publish, and what the coordinator asks for; what is kept of it is masked
  {
    const mark = '\uFEFF'; const be = (t) => Buffer.from(mark + t, 'utf16le').swap16(); const FORMS = { plain: (t) => Buffer.from(t), 'UTF-8 with a mark': (t) => Buffer.from(mark + t), 'UTF-16': (t) => Buffer.from(mark + t, 'utf16le'), 'UTF-16, the other way round': be, 'UTF-16 without a mark': (t) => Buffer.from(t, 'utf16le') };
    const jira = await require('./jira-stub.js')(); const { world, until } = require('./world.js')(T, () => jira); const K = 'SHOP-101'; const coord = require('../src/coordinator.js'); const { recordOf } = require('../src/product/doubts.js'); const { readRequest } = require('../src/product/publish.js'); let n = 0;
    for (const [name, as] of Object.entries(FORMS)) {
      const w = world(`s12${n += 1}`, { notes: '[fake:hand]' }, { jira }); jira.issues[K].fields.status.name = 'Ready for QA'; await w.pipe.poll(w.pid); okay(await w.run(K)); const r = w.ticket(K).runs.at(-1); await until(() => w.kit.state(r.job).tester.step === 'hand');
      fs.writeFileSync(path.join(w.repo, '.testlab', 'runs', r.id, 'verdict.json'), as(JSON.stringify({ verdict: 'pass', summary: 'Works: 5 €.', comment: 'Works as described: 5 €.', bugs: [], attachments: [], notTested: [] }))); fs.writeFileSync(path.join(w.kit.conf, 'jobs', r.job, 'cue.json'), JSON.stringify([{ end: 'VERDICT: pass', fine: true }]));
      await until(() => w.ticket(K).state === 'awaiting-approval').catch(() => { throw new Error(`${name}: the verdict is not read (${w.ticket(K).state})`); }); assert.match(w.ticket(K).draft.text, /Works as described: 5 €\./); await w.close();
      const at = path.join(w.repo, '.achilles', 'defect-confirmations', K); fs.mkdirSync(at, { recursive: true }); fs.writeFileSync(path.join(at, `${K}-D1.json`), as(JSON.stringify({ ticket: K, 'defect-id': `${K}-D1`, verdict: 'bug', actual: 'Total wrong', evidence: [], recordedAt: new Date().toISOString() }))); assert(recordOf({ repo: w.repo, key: K }, 'D1'), `${name}: the defect's record is not read`);
      const dir = path.join(w.kit.data, 'asked'); fs.mkdirSync(dir); const put = (o) => fs.writeFileSync(path.join(dir, `${K}-1.json`), as(JSON.stringify(o))); const mask = (x) => String(x).split('hunter2-value').join('••••••'); let got = null;
      put({ ticket: K, action: 'run', note: 'hunter2-value' }); await coord.takeRunRequests(dir, async (k) => { got = k; return { ok: true }; }, 20, mask); assert.equal(got, K, `${name}: a request for a run`); const kept = fs.readFileSync(path.join(dir, 'done', `${K}-1.json`), 'utf8'); assert(/SHOP-101/.test(kept) && !/hunter2/.test(kept.replace(/\0/g, '')), `${name}: kept as ${JSON.stringify(kept)}`);
      got = null; put({ ticket: K, summary: 'Total wrong' }); await coord.takeProposals(dir, async (k) => { got = k; return { ok: true }; }, 20, mask); assert.equal(got, K, `${name}: a proposed bug`); got = null; put({ ticket: K, action: 'comment', text: 'x' }); await coord.takeJiraRequests(dir, async (k) => { got = k; return { ok: true }; }, { settleMs: 0, calledMs: 0, mask }); assert.equal(got, K, `${name}: a request for Jira`);
      // the loop's claim, and the coordinator's own list: a ticket that is held is not taken for a free one
      { const ws = path.join(w.kit.data, 'loop'); const cur = path.join(ws, '.achilles', 'pipeline', 'current.json'); fs.mkdirSync(path.dirname(cur), { recursive: true }); fs.writeFileSync(cur, as(JSON.stringify({ run: 'pipe-1', ticket: K, stage: '2', claimedAt: '2026-12-20T10:00:00.000Z' })));
        const { coordination } = require('../src/coordination.js'); const model = require('../src/indexer.js').buildModel({ workspace: ws, extraRoots: [], configPath: path.join(ws, 'none.json'), testEnv: null, role: null }, {}); assert.match(coord.coordinatorHold({ ...coordination(model, { home: ws }), runs: false }, K) ?? '', /SHOP-101 is held by/, `${name}: the loop's claim is not read`);
        const list = path.join(ws, 'held-by-coordinator.json'); fs.writeFileSync(list, as(JSON.stringify({ tickets: [{ key: K }] }))); assert.match(coord.listedHold(list, K) ?? '', /SHOP-101 is held by/, `${name}: the coordinator's list is not read`);
        const cap = path.join(ws, 'tests', 'capabilities', 'pixel.json'); fs.mkdirSync(path.dirname(cap), { recursive: true }); fs.writeFileSync(cap, as(JSON.stringify({ platformName: 'Android', 'appium:udid': 'FAKE0PIXEL01' }))); assert.deepEqual(require('../src/product/device.js').capabilities(ws).map((c) => c.udid), ['FAKE0PIXEL01'], `${name}: a phone's capabilities`);
        const cs = path.join(ws, 'settings.json'); fs.writeFileSync(cs, as(JSON.stringify({ env: { CLAUDE_CODE_GIT_BASH_PATH: 'D:\\Git\\bin\\bash.exe' } }))); assert.equal(require('../src/winbin.js').gitBash({ env: {}, files: [cs], exists: (p) => p === 'D:\\Git\\bin\\bash.exe' }), 'D:\\Git\\bin\\bash.exe', `${name}: Claude Code's settings`); }
      const f = path.join(dir, 'p.json'); fs.writeFileSync(f, as(JSON.stringify({ kind: 'nonsense' }))); fs.utimesSync(f, 1, 1); assert.match(readRequest(f).reason, /"kind" must be/, `${name}: a request to publish`);
    }
    jira.close?.(); console.log(`s12 ${Object.keys(FORMS).join(', ')}: a verdict, a defect's record, a request to publish and the coordinator's requests are read alike`);
  }
  console.log('all session checks passed');
})().catch((e) => { console.error('FAILED', e.stack ?? e); process.exit(1); });
