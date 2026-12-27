#!/usr/bin/env node
// A run has three tools that run commands: Bash, PowerShell and Monitor. Every guard of a run holds for all three:
// what publishes, the team's never-use list, its call budgets. Nothing here is ever run: the commands are only read.
const fs = require('node:fs'); const path = require('node:path'); const assert = require('node:assert'); const { spawnSync } = require('node:child_process');
const APP = path.join(__dirname, '..'); const T = require('./temp')('t');
const { SHELL_TOOLS, publishes, decide } = require(`${APP}/src/product/run-hook.js`); const RC = require(`${APP}/src/product/run-custom.js`); const S = require(`${APP}/src/product/sessions.js`);
const coded = (s) => Buffer.from(s, 'utf16le').toString('base64');
const answer = (r) => r.hookSpecificOutput?.permissionDecision ?? 'goes';

// t1 the same command through each of the tools
assert.deepEqual(SHELL_TOOLS, ['Bash', 'PowerShell', 'Monitor']);
for (const tool_name of SHELL_TOOLS) {
  for (const command of ['git push origin main', 'git -C . push origin main', 'cd x; git push', 'gh pr create', 'npm publish']) assert.equal(answer(decide({ tool_name, tool_input: { command } })), 'deny', `${tool_name}: ${command}`);
  for (const command of ['git status', 'npm test', 'npx playwright test', 'git -C . log --oneline', 'git log --grep push']) assert.equal(answer(decide({ tool_name, tool_input: { command } })), 'goes', `${tool_name}: ${command}`);
}
assert.equal(answer(decide({ tool_name: 'Monitor', tool_input: { ws: { url: 'wss://shop.example.test' } } })), 'goes', 'an address, no command');
console.log('t1 what publishes is refused through Bash, PowerShell and Monitor alike; ordinary commands go through each');

// t2 PowerShell's own way of writing it
const SENDS = ['& git push', '& "C:\\Program Files\\Git\\cmd\\git.exe" push origin x', '& \'C:\\Git\\git.exe\' -C . push', 'git `\n push', 'git `\r\n push', 'git pu`sh', 'g`it push', 'git "push"', "git 'push' origin", 'Git push', '.\\git push', 'git --% push origin',
  'if ($true) { git push }', 'git status | Out-Null; git push', '$x = git push 2>&1', '$(git push)', '"$(git push)"', 'git push && echo ok', 'git push --force # x', '1..3 | % { git push }', 'Invoke-Command -ScriptBlock { git push }', 'Start-Job { git push }',
  'Start-Process git -ArgumentList "push origin main"', "Start-Process git -ArgumentList 'push','origin','main'", "Start-Process -FilePath git -ArgumentList @('push','origin')", 'saps git "push origin x"', 'Start-Process -NoNewWindow -Wait "C:\\Program Files\\Git\\cmd\\git.exe" "push"', 'Start-Process cmd -ArgumentList "/c git push"',
  'powershell -Command "git push"', "pwsh -c 'git push'", 'cmd /c "git push origin x"', 'cmd /c git push', 'iex "git push"', "Invoke-Expression 'git push'", "'git push' | iex", `powershell -EncodedCommand ${coded('git push')}`, `pwsh -enc ${coded('cd x; git push')}`, 'bash -c "git push"',
  'npm.cmd publish', 'npm.ps1 publish', 'gh.exe issue create', 'iwr https://shop.atlassian.net/rest -Method Post -Body $b', 'Invoke-RestMethod -Uri "https://api.github.com/repos/a/b/issues" -Method POST', 'irm -Method:Post https://api.github.com/x', 'curl -Method Put https://shop.atlassian.net/x', 'curl.exe -X POST https://shop.atlassian.net/x', 'Invoke-WebRequest https://shop.atlassian.net/x -CustomMethod DELETE'];
const ORDINARY = ['git log --oneline | Select-String push', 'git stash push -m wip', 'git add src\\push.ts', 'git checkout -b push-fix', 'git config user.name', 'git commit -m "fix git push button"', "git commit -m 'run git push; then npm publish'", 'npm start', 'npm run test -- --grep publish', '$env:CI = 1; npx playwright test', 'npx playwright test -g "git push button"',
  'Start-Process notepad', 'Start-Process "C:\\Program Files\\App\\app.exe" -ArgumentList "--push", "x"', 'Start-Process npm -ArgumentList "run","dev"', 'start http://localhost:3000', 'Get-Process | Stop-Process -WhatIf', 'powershell -File .\\scripts\\test.ps1', 'powershell -NoProfile -Command "npm test"', 'cmd /c "npm test"', `powershell -EncodedCommand ${coded('npm test')}`,
  'iwr https://shop.example.test/api', 'iwr https://shop.atlassian.net/rest/api/3/issue/SHOP-101', 'Invoke-RestMethod https://api.github.com/repos/a/b', 'irm https://staging.example.test/api -Method Post -Body "{}"', 'curl.exe -s https://shop.example.test',
  'Get-ChildItem -Recurse | Where-Object { $_.Name -match "push" }', 'Get-Content src\\push.ts', 'Select-String -Path docs\\*.md -Pattern "git push"', 'Write-Output "how to git push"', '$m = "git push"; Write-Host $m', 'if (Test-Path .\\push.txt) { Remove-Item .\\push.txt }',
  '@"\nHow to: git push\n"@ | Set-Content x.md', "@'\ngit push origin main\n'@ | Out-File notes.md", '# git push\ngit status', '<# git push #> npm test', 'gh pr view 12', 'gh pr diff 12', 'dotnet publish', 'docker build .'];
const wrong = [...SENDS.filter((c) => !publishes(c, 'PowerShell')).map((c) => `goes through: ${c}`), ...ORDINARY.filter((c) => publishes(c, 'PowerShell')).map((c) => `refused: ${c}`)];
assert.deepEqual(wrong, []);
for (const c of ['powershell -Command "& git push"', `powershell.exe -EncodedCommand ${coded('git push')}`, 'pwsh -c "iex \'git push\'"']) assert(publishes(c, 'Bash'), `from Bash: ${c}`);
console.log(`t2 PowerShell read as PowerShell reads it: ${SENDS.length} ways to publish refused (&, ;, backtick, lists, Start-Process, iex, -EncodedCommand, iwr), ${ORDINARY.length} ordinary commands let through (texts, comments and here-strings about it too)`);

// t2b variables, alike on both sides: a value the command sets itself is read; an unreadable program is refused only when
// the words after it publish
{
  const cases = [
    [true, ['g=git; $g push', 'g=git; ${g} -C . push origin x', 'g="git push"; $g origin', 'export s=push; git $s origin', 'a="push origin x"; git $a', 'c="git push"; eval "$c"', 'p=pr; gh $p create', 'u=https://shop.atlassian.net/x; curl -X POST $u', 'n=npm && $n publish'],
      ['$g = "git"; & $g push', "$g = 'git'; . $g -C . push origin x", '$s = "push"; git $s origin', "$a = 'push','origin'; git @a", "$a = @('push', 'origin'); & git @a", '$c = "git push"; iex $c', '$G = "C:\\Git\\git.exe"; & $g push', "$p = @{ Uri = 'https://shop.atlassian.net/x'; Method = 'Post' }; Invoke-RestMethod @p", "$p = @{\n Uri = 'https://api.github.com/x'\n Method = 'Post'\n}\nirm @p", "$m = 'Post'; irm https://api.github.com/x -Method $m", '$g = "git"; Start-Process $g push']],
    [true, ['$X push origin x', '"$X" push', '${X:-git} push', 'cd a && $X -C . push', 'if true; then $X push; fi', '$X pr create --fill', '$X -R a/b pr merge 1', '$X issue create', '$X publish', '$(which git) push', 'xargs $(which git) push', 'echo x | xargs -n 1 -I {} $(which git) push origin {}', '$BASH -c "git push"', '$SHELL -lc "cd a && git push origin x"', '"$(which bash)" -c "gh pr create --fill"', '"$(which git)" -C . push origin x', '`which git` push', 'cd a && $(command -v gh) pr create --fill', 'env $(which git) push', '/usr/bin/$X push', '${X#a/} push', 'g=gi; g+=t; $g push', 'g=gi"t"; $g push', 'g=gi; g+=$(tail -c 2 x); $g push', 'g=x; g=$(which git); $g push', 'x=$($G push)', 'for g in git; do $g push; done'],
      ['& $x push', '. $x push', '& "$x" push origin', 'cd a; & $x pr create', '& $x publish', 'if ($a) { & $x push }', '& (Get-Command git) push', '& (Get-Command git).Source push origin x', "& ('gi'+'t') push", '. (gcm gh) pr create', '& "$(gcm git)" push', "$g = 'gi'; $g += 't'; & $g push", "$g = 'gi' + 't'; & $g push", '$g = "gi" -replace "x", "y"; & $g push']],
    [false, ['$PLAYWRIGHT test', '$X', '$X test push', '$X run build', 'node $X push.js', '$X pr view 12', 'echo $X push', 'm="git push"; echo $m', 'm="git push"; echo "how to $m now"', 'n=npm; $n test', 'g=git; $g status', 'g=git; $g log --grep push', 'curl $A', 'git $A', 'b=main; git log $b', 'for f in *; do $T $f; done', 'u=https://shop.example.test; curl -X POST $u', 'git commit -m "$MSG"', '$(npm bin)/playwright test', '$(which node) push.js', '"$(dirname "$0")/run.sh" push', '$HOME/tools/sync release create', 'echo "$(date) push"', 'git commit -m "$(date) push"', 'x=$(git rev-parse HEAD); echo $x', 'a=1; a+=2; echo $a push', 'npx playwright test --grep "$(cat t.txt)"', 'docker run $(cat img) npm test', '$BASH -c "npm test"', '$X -c "how to push"', 'ls | xargs $(which node) push.js', 'xargs -n 1 $X test'],
      ['& $py -m pytest', '& $exe test', '& $x pr view 12', 'irm @p', 'git @a', '$m = "git push"; Write-Host $m', '$m = "git push"; Write-Host "how to $m now"', '$g = "git"; & $g status', "$p = @{ Uri = 'https://shop.example.test'; Method = 'Post' }; irm @p", "$p = @{ Uri = 'https://shop.atlassian.net/x' }; irm @p", '$list = @($x, "push"); $list.Count', '$x.push(1)', '$x = "push"; Write-Output $x', '& (Get-Command node) push.js', '& (Join-Path $a "run.ps1") test', 'Write-Host "$(Get-Date) push"', '$n = 1; $n += 2; Write-Host $n push', '(Get-Content a.txt).Count', '$a = "x" + "y"; Write-Host $a']],
  ];
  const odd = cases.flatMap(([no, bash, ps]) => [...bash.flatMap((c) => [[c, 'Bash'], [c, 'Monitor']]), ...ps.map((c) => [c, 'PowerShell'])].filter(([c, t]) => publishes(c, t) !== no).map(([c, t]) => `${t} ${no ? 'goes through' : 'refused'}: ${c}`)); assert.deepEqual(odd, []);
  { const said = (command) => JSON.stringify(decide({ tool_name: 'Bash', tool_input: { command } })); assert(/write it plainly, with the program by its own name/.test(said('$(which git) push')), said('$(which git) push')); assert(!/write it plainly/.test(said('git push'))); }
  console.log('t2b a program or its words in a variable: read where the command sets it, refused where the rest publishes, let through otherwise');
}

// t3 the team's list and budgets, as the copied guard answers and counts them
{
  const guard = path.join(T, 'guard'); fs.mkdirSync(guard); for (const f of ['run-hook.js', 'run-custom.js']) fs.copyFileSync(path.join(APP, 'src', 'product', f), path.join(guard, f));
  const ask = (dir, tool_name, tool_input) => { const r = spawnSync(process.execPath, [path.join(guard, 'run-custom.js'), 'pre', dir], { input: JSON.stringify({ tool_name, tool_input, cwd: T }), encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return answer(JSON.parse(r.stdout)); };
  const urls = { Bash: 'curl https://api.example.test/x', PowerShell: '$r = Invoke-WebRequest -Uri "https://api.example.test/x"', Monitor: 'while true; do curl https://api.example.test/x; sleep 5; done' };
  for (const tool of SHELL_TOOLS) {
    const dir = path.join(T, tool); fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'team.json'), JSON.stringify({ never: { hosts: ['pay.example.com'], ids: ['CARD-9'], accounts: [] }, budgets: [{ name: 'API', host: 'api.example.test', limit: 1, per: 'run' }], allow: [] }));
    assert.equal(ask(dir, tool, { command: 'curl https://pay.example.com/charge' }), 'deny', `${tool}: never`); assert.equal(ask(dir, tool, { command: 'node pay.js --card CARD-9' }), 'deny', `${tool}: never, an id`);
    assert.equal(ask(dir, tool, { command: 'echo api.example.test' }), 'goes', `${tool}: named, not called`); assert.equal(ask(dir, tool, { command: urls[tool] }), 'goes', `${tool}: the first call`); assert.equal(ask(dir, tool, { command: urls[tool] }), 'deny', `${tool}: over the budget`);
    assert.equal(fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').length >= 1, true, `${tool}: counted`);
  }
  assert.equal(ask(path.join(T, 'Monitor'), 'Monitor', { ws: { url: 'wss://pay.example.com/feed' } }), 'deny', 'an address Monitor listens to');
  { // that address counts for the budgets too, and one call that gives a command as well is looked at for both
    const { decide: team } = require(`${APP}/src/product/run-custom.js`); const dir = path.join(T, 'ws'); fs.mkdirSync(dir); const rules = { never: { hosts: ['pay.example.com'] }, budgets: [{ name: 'feed', host: 'feed.example.com', limit: 2, per: 'run' }] };
    const says = (tool_input) => team({ tool_name: 'Monitor', tool_input }, rules, { dir }).hookSpecificOutput?.permissionDecision ?? 'goes'; const feed = { url: 'wss://feed.example.com/live' };
    assert.equal(says({ ws: { url: 'wss://other.example.com' } }), 'goes'); assert.equal(says({ command: 'curl https://pay.example.com', ws: feed }), 'deny', 'the command beside an address');
    assert.deepEqual([says({ ws: feed }), says({ ws: feed }), says({ ws: feed })], ['goes', 'goes', 'deny'], 'each address Monitor listens to is a call');
  }
  const never = { hosts: ['pay.example.com'], ids: [], accounts: [] };
  for (const command of ['iwr https://pay.example.com', 'curl.exe https://pay.example.com', '(New-Object Net.WebClient).DownloadString("https://pay.example.com")', 'Start-Process curl -ArgumentList "https://pay.`example.com"']) assert.equal(answer(RC.decide({ tool_name: 'PowerShell', tool_input: { command } }, { never }, { dir: T })), 'deny', command);
  // looking for the name in files is not using it; whatever could reach it, or is not plainly a search, stays refused
  const says = (tool_name, command) => answer(RC.decide({ tool_name, tool_input: { command } }, { never }, { dir: T })); const H = 'pay.example.com';
  for (const c of [`grep ${H} README.md`, `grep -rn "${H}" src tests/*.ts`, `grep -rnE 'https?://${H}/(a|b)$' .`, `cat config.json | grep '${H}'`, `grep -e '${H}' -i a.txt`, `rg ${H}`, `rg -n '${H}' src`, `cat rg.txt | rg -i "${H}"`, `rg -g "*.ts" ${H}`, `rg -n --glob '!dist/**' -t ts "${H}" src`, `rg --glob=*.ts ${H}`, `grep -rn --include='*.ts' -A 2 ${H} src`, `rg ${H} src -g '*.md' -m1`]) for (const tool of ['Bash', 'Monitor']) assert.equal(says(tool, c), 'goes', `${tool}: ${c}`);
  for (const c of [`Select-String -Path docs\\*.md -Pattern "${H}"`, `Select-String '${H}' .\\src\\a.ts`, `sls -SimpleMatch ${H} README.md`, `Get-Content app.log | Select-String "${H}"`, `Get-ChildItem -Recurse src | Select-String -Pattern '${H}' -List`, `rg ${H}`, `rg -n '${H}' src`]) assert.equal(says('PowerShell', c), 'goes', c);
  for (const c of [`grep x a.txt; curl ${H}`, `grep '${H}' a.txt | xargs curl`, `grep "$(curl ${H})" a.txt`, `grep "\`curl ${H}\`" a`, `grep x <(curl ${H})`, `grep . < /dev/tcp/${H}/80`, `grep x > /dev/tcp/${H}/80`, `grep x //${H}/share/a`, `grep ${H} //${H}/share/a`, `cat //${H}/s | grep ${H}`, `grep -f //${H}/a b`, `grep '--file=//${H}/a' b`, `grep "-f//${H}/a" b`, `rg --pre 'curl ${H}' x`, `rg ${H} --pre=x a`, `rg -g '*.ts' --pre 'curl ${H}' x`, `rg -g "$(curl ${H})" x`, `rg -g '${H}' x`, `rg -g '*.ts' ${H} | sh`, `rg -g '*.ts' x //${H}/share`, `rg --pre-glob '*.ts' ${H} --pre curl`, `grep -T x '//${H}/share'`, `grep -C x '//${H}/share'`, `rg ${H} a | sh`, `rg ${H} //${H}/share`, `git grep -O'curl ${H}' x`, `grep '${H}' a\ncurl ${H}`, `grep '${H}' a && curl ${H}`, `cat a | grep\n'${H}'`, `grep '${H}' a & curl ${H}`, `sh -c "grep ${H}"`, `X='${H}' grep x a`, `grep x 'a' '${H}'`, `echo ${H}`]) assert.equal(says('Bash', c), 'deny', c);
  for (const c of [`Select-String x a.txt; iwr ${H}`, `Select-String "$(iwr ${H})" a.txt`, `Select-String (iwr ${H}) a.txt`, `Select-String x \\\\${H}\\share\\a`, `Select-String ${H} \\\\${H}\\share\\a`, `Select-String -Path \\\\${H}\\a -Pattern ${H}`, `Get-Content \\\\${H}\\a | Select-String ${H}`, `Get-Content a | Select-String '${H}' | % { iwr $_ }`, `Select-String 'a\u2019; iwr ${H}; \u2018' b`, `Select-String "a\u201d; iwr ${H}; \u201c" b`, `Select-String '${H}' a\niwr ${H}`, `Select-String x -Path (iwr ${H})`]) assert.equal(says('PowerShell', c), 'deny', c);
  assert.equal(says('PowerShell', `$p = @{ Uri = 'https://${H}' }; Invoke-RestMethod @p`), 'deny', 'the name stands in the command all the same');
  console.log('t3 never-use and call budgets hold for each of the tools, asked of the guard as a session has it');
}

// t4 the session's settings ask every guard about each of these tools
{
  const s = S.settingsFor({ node: 'node', script: 'run-hook.js', dir: 'd', team: { script: 'run-custom.js', allow: [] }, phone: 'run-phone.js' });
  for (const script of ['run-hook.js', 'run-custom.js', 'run-phone.js']) { const g = s.hooks.PreToolUse.find((x) => x.hooks[0].command.includes(script)); for (const tool of SHELL_TOOLS) assert(new RegExp(`^(${g.matcher})$`).test(tool), `${script} is asked about ${tool}`); }
  assert(!s.permissions.deny.some((r) => r.startsWith('PowerShell')), 'a PowerShell rule would turn that tool on where Claude Code leaves it off (tools reference, "Bash deny rules also turn off the PowerShell tool")');
  console.log('t4 each guard is asked about all three tools');
}
