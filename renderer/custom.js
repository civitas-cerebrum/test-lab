/* Settings → Project → "Advanced: plugins and checks": what a team adds to a project. Every choice is saved as it
   changes; what is not complete stays in this window and says why (the reason comes from the main process, which does
   the checking). A command is shown exactly as it would be started, and runs only after a yes. */
'use strict';

// what is on screen for one project: c, the values as typed; info, what the main process said last; why/ok, per part
const cust = (p) => (sheet.custom ??= {})[p.id] ??= { c: null, info: null, why: {}, ok: null };
async function loadCustom() {
  const p = sheetProject(); if (!p) return; const x = cust(p); if (x.info) return;
  const r = await S().customInfo(p.id).catch(() => null); if (!r?.ok) return;
  x.info = r; x.c = structuredClone(r.custom); if (sheet.mode === 'settings') renderSheet();
  // the fields of this Jira that hold a person, for the sign-off rule. They come later than the section, which someone may
  // be clicking in by then: only their own row is changed, never the section drawn anew
  const f = await S().userFields(p.id).catch(() => null); if (f?.ok) x.fields = f.fields; else x.fieldsError = f?.error ?? 'no answer';
  if (sheet.mode !== 'settings' || sheetProject()?.id !== p.id) return;
  const el = document.querySelector('#sheet select[data-custom="signoff.onlyWhenIAm"]'); if (el) { const v = el.value; el.innerHTML = optionsHtml(signFields(p, v), v); }
  const say = document.querySelector('#sheet [data-fields-error]'); if (say) say.innerHTML = fieldsErrorHtml(x) + goneFieldHtml(x);
}
const optionsHtml = (options, cur) => options.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`).join('');
const fieldsErrorHtml = (x) => (x.fieldsError ? `<div class="g warn s-why" style="width:auto">Jira's own people fields could not be read: ${esc(x.fieldsError)}</div>` : '');
// a rule that names a field this Jira does not have holds every move: nobody can be the person in it
const goneField = (x) => { const v = x.c?.signoff.onlyWhenIAm; return x.fields && /^customfield/.test(v ?? '') && !x.fields.some((f) => f.id === v) ? v : null; };
const goneFieldHtml = (x) => (goneField(x) ? `<div class="g warn s-why" style="width:auto" data-gone-field>This is not one of the person fields Jira lists (${esc(goneField(x))}), so no passed ticket is moved. Choose another one.</div>` : '');
const cAt = (c, path) => path.split('.').reduce((o, k) => o?.[k], c);
function cPut(c, path, v) { const keys = path.split('.'); const last = keys.pop(); cAt(c, keys.join('.') || '')[last] = v; }
// rows that hold nothing yet are no answer to anything: they are neither sent nor complained about
const CUST_EMPTY = { 'admission.blackouts': (b) => !b.days.length && !b.from && !b.to, budgets: (b) => !b.name && !b.host && !b.limit, 'publish.push': (r) => !r.repo && !r.branch, 'publish.pr': (r) => !r.repo, allow: (r) => !r.rule && !r.reason };
const CUST_NEW = { 'admission.blackouts': () => ({ days: [], from: '', to: '' }), budgets: () => ({ name: '', limit: '', per: 'hour', host: '' }), 'publish.push': () => ({ remote: 'origin', repo: '', branch: '' }), 'publish.pr': () => ({ repo: '' }), allow: () => ({ rule: '', reason: '' }) };
function custValue(c, part) {
  const v = structuredClone(cAt(c, part));
  for (const [path, empty] of Object.entries(CUST_EMPTY)) if (path === part) return v.filter((r) => !empty(r)); else if (path.startsWith(`${part}.`)) v[path.slice(part.length + 1)] = v[path.slice(part.length + 1)].filter((r) => !empty(r));
  return v;
}
// ordered as in the file and with the same types, so what is typed can be compared with what is stored
const custSame = (p, part) => { const x = cust(p); const flat = (v) => JSON.stringify(v, (k, y) => (typeof y === 'number' ? String(y) : typeof y === 'string' ? y.trim() : y)); return flat(custValue(x.c, part)) === flat(cAt(x.info.custom, part)); };
const CUST_NAME = { plugins: 'The plugin folders', rules: 'The rules file', gate: 'The check before posting', moveProof: 'The proof before the move', 'admission.command': 'The check before a run', 'admission.blackouts': 'The quiet hours', 'admission.never': 'The never-use list', budgets: 'The budgets', publish: 'What runs may publish', allow: 'What is allowed without asking', achilles: 'The Achilles version', report: 'The daily report', signoff: 'The sign-off rule' };
function customUnsaved(p) {
  const x = sheet.custom?.[p.id]; if (!x?.info) return [];
  return Object.keys(CUST_NAME).filter((part) => !custSame(p, part)).map((part) => [CUST_NAME[part], '', x.why[part] ?? 'It could not be saved.']);
}

const DAY_SHORT = [['mon', 'Mon'], ['tue', 'Tue'], ['wed', 'Wed'], ['thu', 'Thu'], ['fri', 'Fri'], ['sat', 'Sat'], ['sun', 'Sun']];
function customHtml(p) {
  const x = cust(p); if (!x.info) return `<h4 id="sheet-custom">Advanced: plugins and checks</h4><p class="dim">Reading them…</p>`;
  const { c, info } = x; const e = (v) => esc(v ?? '');
  // as it stands on the page: the browser tells of a fold only a moment after the click, and a redraw may come in between
  const now = document.querySelector('#sheet [data-custom-fold]'); if (now?.dataset.customFold === p.id) x.open = now.open;
  const box = (path, ph, label, style = '', type = 'text') => `<input type="${type}" data-custom="${path}" value="${e(cAt(c, path))}" placeholder="${e(ph)}" aria-label="${e(label)}" autocomplete="off" spellcheck="false" style="${style}">`;
  const lines = (path, ph, label, rows = 2) => `<textarea data-custom="${path}" data-lines rows="${Math.max(rows, Math.min(10, cAt(c, path).length + 1))}" placeholder="${e(ph)}" aria-label="${e(label)}" spellcheck="false">${e(cAt(c, path).join('\n'))}</textarea>`;
  const sel = (path, options, label) => `<span class="sel"><select data-custom="${path}" aria-label="${e(label)}">${optionsHtml(options, cAt(c, path))}</select>${icon('chevron')}</span>`;
  const tick = (path, label) => `<label class="s-chk"><input type="checkbox" data-custom="${path}" ${cAt(c, path) ? 'checked' : ''}> <span>${label}</span></label>`;
  const tell = (part) => (x.why[part] && !x.quiet ? `<div class="g warn s-why" style="width:auto" role="status" data-why="${part}">Not saved yet: ${e(x.why[part])}</div>` : x.info.wrong?.[part] && custSame(p, part) ? `<div class="g warn s-why" style="width:auto" role="status" data-wrong="${part}">No run starts in this project with this: ${e(x.info.wrong[part])}</div>` : x.ok === part ? `<div class="dim" role="status" data-ok="${part}">saved</div>` : '');
  const faint = (t) => `<div class="dim">${t}</div>`; // (an explanation is read: the faint colour of the app is too weak for that)
  const safe = (t) => `<div class="c-safe">${t}</div>`; // what it cannot do, or does without asking: in the colour of the text
  const del = (path, i, what) => `<button type="button" class="btn" data-sheet="custom-del" data-path="${path}" data-i="${i}" aria-label="Remove ${e(what)}">remove</button>`;
  // a change by another program that nobody has looked at: the boxes show it, and the runs are held to more than that
  const both = () => (info.open && info.open.why !== 'before' ? `<div class="g warn s-why" style="width:auto" data-both>${info.open.why === 'removed' ? 'This was taken out by another program' : 'What stands here may have been changed by another program'}: until you have looked at it above, a run that is going is held to what you confirmed and to everything that was set here since, not only to what is shown.</div>` : '');
  // the runs at work that a change does not hold for yet, and what helps
  const late = () => ['commands', 'not'].map((how) => { const l = (info.late ?? []).filter((r) => r.how === how).map((r) => r.key); if (!l.length) return ''; const it = l.length > 1 ? 'them' : 'it';
    return `<div class="g warn s-why" style="width:auto" role="status" data-late="${how}">${e(andList(l))} ${how === 'commands' ? `${l.length > 1 ? 'were' : 'was'} started by an earlier version of Test Lab: commands are held to this now, page fetches only after you pause and resume ${it}.` : `${l.length > 1 ? 'work' : 'works'} on with what was set before: the change could not be written down for ${it}. Test Lab tries again by itself; to be sure, pause and resume ${it}.`}</div>`; }).join('');
  const add = (path, label) => `<span class="frow2"><button type="button" class="btn" data-sheet="custom-add" data-path="${path}">+ ${label}</button></span>`;
  const row = (label, part, body) => kv(label, `<div class="c-part" data-custom-part="${part}">${body}${tell(part)}</div>`);
  // one command: its lines, its folder and time limit, and whether it may run
  const command = (id, path, label, ph, what, waits) => {
    const s = info.commands[id];
    const say = !s || info.open ? '' : s.confirmed ? `<span class="frow2"><span class="dim">Confirmed ${e(new Date(s.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))}: Test Lab runs this command.</span><button type="button" class="link-btn" data-sheet="custom-show" data-id="${id}">show it</button><button type="button" class="link-btn" data-sheet="custom-forget" data-id="${id}">forget the yes</button></span>`
      : `<div class="g warn s-why" style="width:auto">${s.changed ? 'This is not the command you confirmed.' : s.unread ? "Your yes cannot be read now: this computer's keychain is locked, or refused Test Lab. Unlock it." : s.unsealed ? 'Needs your yes once more: it was given before Test Lab kept it safe, or another program wrote it.' : 'Not confirmed yet.'} Test Lab does not run it, and ${waits}.</div><span class="frow2"><button type="button" class="btn primary" data-sheet="custom-confirm" data-id="${id}">look at it and confirm</button></span>`;
    return row(label, path, `${faint(what)}${lines(`${path}.argv`, ph, `${label}: the program, then one argument on each line`, 3)}
      <span class="s-row c-row">${box(`${path}.cwd`, `folder it runs in (empty: ${p.repo ?? 'the project folder'})`, `${label}: the folder it runs in`, 'flex:1;width:auto')}<label class="frow2 dim">at most ${box(`${path}.timeoutSec`, '60', `${label}: time limit in seconds`, 'width:64px', 'number')} seconds</label></span>
      ${faint(`The program on the first line, then one argument on each line. No shell reads them. It can use ${info.values[id].map((v) => `<code>{${v}}</code>`).join(' ')}.`)}${say}`);
  };
  const on = ['plugins', 'rules', 'gate', 'moveProof', 'admission.command', 'admission.blackouts', 'admission.never', 'budgets', 'publish', 'allow', 'achilles', 'report', 'signoff'].filter((part) => JSON.stringify(cAt(info.custom, part)) !== JSON.stringify(cAt(info.plain, part)) && cAt(info.custom, part)?.argv?.length !== 0); // (a check without a command does nothing, whatever its folder and time limit say)
  // what is wrong in the file is said before the fold is opened, and the fold is open the first time
  const bad = Object.keys(info.wrong ?? {}); if (bad.length && x.open === undefined) x.open = true; const wrong = !bad.length ? '' : `<div class="g warn s-why" style="width:auto" role="status" data-custom-wrong><b>No run starts in this project until this is corrected below:</b> ${e(andList(bad.map((k) => (CUST_NAME[k] ?? k).replace(/^T/, 't').replace(/^W/, 'w'))))}.</div>`;
  const o = info.open; const OPEN = { before: "These rules are not confirmed yet. Test Lab now keeps what you confirm safe from other programs, and these were there before, or another program wrote them.", changed: 'Something other than Test Lab changed these rules.', removed: 'Something other than Test Lab took your rules out of the project file.', unread: "What you confirmed cannot be read now: this computer's keychain is locked, or refused Test Lab. Unlock it; then what you confirmed counts again." };
  const ask = !o ? '' : `<div class="g warn s-why" style="width:auto" role="status" data-rules-open="${o.why}"><b>No run starts and nothing is posted in this project until ${o.why === 'unread' ? 'the keychain answers' : 'you have looked'}.</b> ${OPEN[o.why]}</div><span class="frow2"><button type="button" class="btn primary" data-sheet="custom-look">${o.why === 'removed' ? 'look at what is gone' : 'look at them and confirm'}</button></span>${x.why.open ? `<div class="g warn s-why" style="width:auto">${e(x.why.open)}</div>` : ''}`;
  return `<h4 id="sheet-custom">Advanced: plugins and checks</h4>${ask}${wrong}
    <details class="c-all" data-custom-fold="${e(p.id)}"${x.open ? ' open' : ''}><summary>${on.length ? `In use: ${on.map((k) => e(CUST_NAME[k].replace(/^The |^What /, '').replace(/^./, (l) => l.toUpperCase()))).join(', ')}` : 'None in use. Everything here is optional'}</summary>
    ${row('Plugins for runs', 'plugins', `${lines('plugins.dirs', '/full/path/to/a/plugin/folder', 'Plugin folders, one on each line')}
      ${faint('One folder on each line. Every run loads these Claude Code plugins beside Achilles.')}${safe('What is in a plugin can steer the run.')}${info.plugins.some((y) => y.error || y.name) ? `<div class="${info.plugins.some((y) => y.error) ? 'g warn s-why' : 'dim'}" style="width:auto">${info.plugins.map((y) => e(y.error ?? y.name)).join(', ')}</div>` : ''}
      ${tick('plugins.ownSettings', 'Also load my own Claude Code settings and plugins')}
      ${faint('Off: runs behave the same on every computer.')}${safe('On: your personal settings, hooks and plugins take part in every run here. Pushes and publishing stay refused.')}`)}
    ${row('Rules file', 'rules', `${box('rules.source', 'docs/qa-rules.md or https://…', 'Rules file: a path or an https address', 'width:100%')}
      ${faint('Its text is given to Claude at the start of every run. A path is read from the project folder; an address is fetched before each run, and a run does not start without its rules. The first 20,000 characters are used.')}${rulesSays(info.rules)}`)}
    ${command('gate', 'gate', 'Check before posting', 'node\nscripts/check-post.js\n{kind}\n{file}', 'Your own check sees each comment, bug, file, status move and pull request text before it is sent. When it says no, nothing of that draft is sent and you see why.', 'nothing is posted from this project')}
    ${command('moveProof', 'moveProof', 'Proof before the move', 'node\nscripts/prove-done.js\n{key}', 'Runs before a passed ticket is moved. When it says no, the comment is sent, the ticket stays where it is, and the draft says why.', 'passed tickets are not moved')}
    ${command('admission', 'admission.command', 'Check before a run', 'node\nscripts/may-run.js\n{key}', 'Runs before a ticket\'s run starts or continues. It can say no, or "later": the ticket then waits in the queue with the reason.', 'no run starts in this project')}
    ${c.admission.command.argv.length ? kv('"Later" is code', `<div class="c-part"><span class="frow2">${box('admission.command.deferCode', '75', 'The exit code that means later', 'width:64px', 'number')}<span class="dim">The command ends with this code, or prints {"defer": 600, "reason": "…"}.</span></span></div>`) : ''}
    ${row('Quiet hours', 'admission.blackouts', `${faint(`No run starts or continues in these hours (this computer's time), not even with ▶. A run that is going carries on.`)}${c.admission.blackouts.map((b, i) => `<div class="s-row c-row"><span class="s-flow" role="group" aria-label="Days">${DAY_SHORT.map(([d, l]) => `<button type="button" class="s-status ${b.days.includes(d) ? 'on' : ''}" data-sheet="custom-day" data-i="${i}" data-name="${d}" aria-pressed="${b.days.includes(d)}">${l}</button>`).join('')}</span><span class="frow2">from ${box(`admission.blackouts.${i}.from`, '22:00', 'From', 'width:70px')} to ${box(`admission.blackouts.${i}.to`, '06:00', 'To', 'width:70px')}</span>${del('admission.blackouts', i, 'these hours')}</div>`).join('')}${info.neverRuns ? '<div class="g warn s-why" style="width:auto" data-never-runs>These hours cover the whole week, or all but a few minutes of it, so runs of this project practically never start.</div>' : ''}${add('admission.blackouts', 'quiet hours')}`)}
    ${row('Never use', 'admission.never', `<div class="c-three"><label>Accounts${lines('admission.never.accounts', 'one on each line', 'Accounts runs never use')}</label><label>Ids${lines('admission.never.ids', 'one on each line', 'Ids runs never use')}</label><label>Hosts${lines('admission.never.hosts', 'pay.example.com', 'Hosts runs never use')}</label></div>
      ${faint('Every run is told never to use these, and Test Lab refuses a command or a page fetch that names one. A change holds at once, also for a run that is going.')}${safe('It cannot see what a test types into a page, reads from a file or opens in its own browser: there it is an instruction only, and a run that is going was told the list as it was when it started.')}${both()}${late()}`)}
    ${row('Call budgets', 'budgets', `${c.budgets.map((b, i) => `<div class="s-row c-row">${box(`budgets.${i}.name`, 'what, e.g. payment sandbox', 'What the budget is for')}${box(`budgets.${i}.limit`, '20', 'Number of calls', 'width:64px', 'number')}<span class="dim">calls per</span>${sel(`budgets.${i}.per`, [['hour', 'hour'], ['day', 'day'], ['run', 'run']], 'Per')}${box(`budgets.${i}.host`, 'host to count (optional)', 'Host to count', '', 'text')}${del('budgets', i, b.name || 'this budget')}</div>`).join('')}${add('budgets', 'budget')}
      ${faint('An instruction to every run. With a host, Test Lab also counts commands such as curl that name it, and refuses them once the budget is used. For these a change holds at once, also for a run that is going.')}${safe('Calls made by tests, scripts or a browser are not seen and not counted.')}${both()}${late()}`)}
    ${row('Publishing', 'publish', `${c.publish.push.map((r, i) => `<div class="s-row c-row"><span class="dim">push to</span>${box(`publish.push.${i}.remote`, 'origin', 'Remote', 'width:80px')}<span class="dim">of</span>${box(`publish.push.${i}.repo`, 'owner/name', 'Repository')}<span class="dim">branch</span>${box(`publish.push.${i}.branch`, 'qa/*', 'Branches', 'width:120px')}${del('publish.push', i, 'this push')}</div>`).join('')}${c.publish.pr.map((r, i) => `<div class="s-row c-row"><span class="dim">open pull requests in</span>${box(`publish.pr.${i}.repo`, 'owner/name', 'Repository')}${del('publish.pr', i, 'this repository')}</div>`).join('')}
      <span class="frow2"><button type="button" class="btn" data-sheet="custom-add" data-path="publish.push">+ push</button><button type="button" class="btn" data-sheet="custom-add" data-path="publish.pr">+ pull requests</button></span>
      ${safe('A run can never push or open a pull request itself. What you list here it may ask Test Lab for, and Test Lab does it <b>without asking you</b>, with your git and gh sign-in, and notes it on the ticket. Never the main branch, tags, releases, packages, a forced push or a deletion.')}`)}
    ${row('Allow without asking', 'allow', `${c.allow.map((r, i) => `<div class="s-row c-row">${box(`allow.${i}.rule`, 'Bash(npm run test:*)', 'Rule', 'width:230px')}${box(`allow.${i}.reason`, 'why this is safe', 'Reason', 'flex:1;width:auto')}${del('allow', i, r.rule || 'this rule')}</div>`).join('')}${add('allow', 'rule')}
      ${faint('Claude Code permission rules for runs that work without you. With "Ask me before every command" they do nothing. A change counts for runs that start or continue after it.')}${safe('A rule is trusted as it is written: Test Lab does not look at what the script or tool behind it does. Rules that would let a run push, publish or write outside the project are not taken.')}${c.allow.some((r) => /^mcp__/.test(r.rule)) ? safe('A rule for a tool (mcp__…) trusts that tool by its name, and it may write.') : ''}`)}
    ${kv('Log', `<span class="frow2"><button type="button" class="btn" data-sheet="custom-log">Show the log</button>${faint("What was published for runs, and each call one of your rules let through. This project's own passwords and tokens are masked; others are shown as they were written.")}</span>`)}
    ${row('Achilles version', 'achilles', `<span class="frow2">${sel('achilles.follow', [['latest', 'The newest one'], ['bundled', 'The one that came with Test Lab'], ['pin', 'Always this version']], 'Achilles version')}${c.achilles.follow === 'pin' ? box('achilles.version', sheet.studio?.achilles?.bundled ?? '', 'Exact version', 'width:90px') : ''}</span>
      ${((v) => (v ? `<div class="g warn s-why" style="width:auto" role="status" data-achilles-cannot>${esc(v)}. No test of this project starts until you choose another version here.</div>` : ''))(c.achilles.follow === 'pin' ? sheet.studio?.achilles?.cannot?.[c.achilles.version.trim()] : null)}
      ${faint(`${c.achilles.follow === 'pin' ? 'It is fetched before the first run that needs it; when that fails, the run does not start. A version made for other libraries than this Test Lab carries cannot be used.' : 'For new runs of this project.'} A ticket that continues keeps the version it started with. If that was the one that came with Test Lab, an update of Test Lab replaces it, and the ticket goes on with the new one.`)}`)}
    ${row('Daily report', 'report', `<span class="s-row c-row">${box('report.at', '18:00', 'Time of the daily report', 'width:70px')}${box('report.dir', '/full/path/to/a/folder', 'Folder for the daily report', 'flex:1;width:auto')}</span>
      ${faint('One file a day: what was tested, posted and is waiting. Only while Test Lab is open; a missed day is written at the next start. It is a file; mail it with your own tools.')}${x.info.report?.note ? `<div class="g warn s-why" data-report-note style="width:auto">${esc(x.info.report.note)}</div>` : ''}${x.info.report?.unsaved ? `<div class="g warn s-why" data-report-unsaved style="width:auto">Which day was reported last could not be saved: ${esc(x.info.report.unsaved)}. The reports go on while Test Lab is open; after a restart the last one may be written once more. It is tried again by itself.</div>` : ''}${x.info.report?.error ? `<div class="g warn s-why" style="width:auto">The last one could not be written: ${esc(x.info.report.error)}. It is tried again by itself.</div>` : x.info.report?.last ? `<div class="dim">Last written ${esc(new Date(x.info.report.last.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))}: ${esc(x.info.report.last.file)}</div>` : ''}`)}
    ${row('Sign off only when', 'signoff', `<span class="frow2">I am the ${sel('signoff.onlyWhenIAm', signFields(p, c.signoff.onlyWhenIAm), 'The Jira field that must name you')}</span>
      ${faint('Other tickets still get their comment, but are not moved after a pass; the draft says so before you post.')}<div data-fields-error>${fieldsErrorHtml(x)}${goneFieldHtml(x)}</div>`)}
    </details>`;
}
const rulesSays = (r) => (!r ? '' : r.error ? `<div class="g warn s-why" style="width:auto">${esc(r.error)}. No run starts until it is there.</div>` : r.chars == null ? '<div class="dim">Not fetched yet; it is fetched when a run starts.</div>'
  : `<div class="${r.chars > r.max ? 'g warn s-why' : 'dim'}" style="width:auto">${r.fetchedAt ? `Last fetched ${esc(new Date(r.fetchedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))}. ` : ''}${r.chars > r.max ? `It has ${r.chars.toLocaleString('en-US')} characters; what comes after ${r.max.toLocaleString('en-US')} is not given to Claude.` : `${r.chars.toLocaleString('en-US')} characters, all used.`}</div>`);
const signFields = (p, cur) => withStored([['', '(no such rule)'], ['assignee', 'assignee'], ['reporter', 'reporter'], ...(cust(p).fields ?? []).map((f) => [f.id, f.name])], cur, () => (goneField(cust(p)) ? 'not a person field in Jira' : cur));

// the Achilles version of the project, in view and under the keyboard
async function openAchillesChoice() {
  await openSettings(); const p = sheetProject(); if (!p) return; cust(p).open = true; await loadCustom(); renderSheet();
  document.querySelector('#sheet [data-custom-part="achilles"]')?.scrollIntoView({ block: 'center' }); document.querySelector('#sheet [data-custom="achilles.follow"]')?.focus({ preventScroll: true });
}
// One part, sent as it is on screen. Answers whether it was saved.
async function saveCust(p, part) {
  const x = cust(p); const r = await S().saveCustom(p.id, part, custValue(x.c, part));
  x.ok = r.ok ? part : null;
  if (!r.ok) { x.why[part] = r.error; x.quiet = !!document.activeElement?.closest?.('#sheet .c-row') && !document.activeElement.closest('.c-row').matches('span'); renderSheet(); return false; }
  delete x.why[part]; x.info = r;
  // the stored form comes back (a host in lower case, a number within its bounds); rows not complete yet stay
  const kept = custValue(x.c, part); const same = JSON.stringify(kept) === JSON.stringify(cAt(x.c, part)); if (same) { const [a, b] = part.split('.'); if (b) x.c[a][b] = structuredClone(r.custom[a][b]); else x.c[a] = structuredClone(r.custom[a]); }
  await loadAppInfo(); renderSheet();
  const id = { gate: 'gate', moveProof: 'moveProof', 'admission.command': 'admission' }[part]; const cmd = id && x.info.commands[id];
  if (cmd && !cmd.confirmed && !x.info.open) await confirmCommand(p, id);
  return true;
}
// what differs between the rules the person confirmed and those in the file, part by part, each value as it is written
const flatRule = (v) => (Array.isArray(v) ? v.map((y) => (y && typeof y === 'object' ? flatRule(y) : JSON.stringify(y))).join(', ') : v && typeof v === 'object' ? Object.entries(v).filter(([, y]) => y !== '' && y != null && y !== false && !(Array.isArray(y) && !y.length)).map(([k, y]) => `${k}: ${flatRule(y)}`).join(', ') : String(v));
const ruleText = (v) => (Array.isArray(v) ? v.map(flatRule) : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, y]) => (Array.isArray(y) && y.some((z) => z && typeof z === 'object') ? y.map((z) => `${k}: ${flatRule(z)}`) : flatRule({ [k]: y }) || [])) : v ? [String(v)] : []);
function rulesDiffHtml(info) {
  const was = info.open.was ?? info.plain; const now = info.open.why === 'removed' ? info.plain : info.custom;
  const side = (title, v) => `<div class="s-part">${title}</div>${ruleText(v).length ? `<ul class="c-audit">${ruleText(v).map((l) => `<li><code>${esc(l)}</code></li>`).join('')}</ul>` : '<div>nothing</div>'}`;
  return Object.keys(CUST_NAME).filter((k) => JSON.stringify(cAt(was, k)) !== JSON.stringify(cAt(now, k))).map((k) => `<div data-diff="${k}"><b>${esc(CUST_NAME[k])}</b>${info.open.was ? side('You confirmed', cAt(was, k)) : ''}${side('In the project file now', cAt(now, k))}</div>`).join('');
}
async function lookAtRules(p) {
  const x = cust(p); const o = x.info?.open; if (!o || document.querySelector('#overlay .dialog')) return;
  const go = await confirmDialog(`<h3>${o.why === 'removed' ? 'Your rules are gone from the project file' : "Are these your team's rules?"}</h3><div>${o.was ? 'Only what differs is shown.' : 'Everything in use is shown.'} ${o.why === 'unread' ? 'What you confirmed before cannot be read from the keychain, so it cannot be compared.' : 'If you did not make this change, another program did.'}</div><div class="c-diff">${rulesDiffHtml(x.info)}</div><div class="dim">Commands ask for a yes of their own after this.</div>`,
    [['no', 'Not now'], ...(o.was ? [['back', 'Go back to what I confirmed']] : []), ['yes', o.why === 'removed' ? 'Go on without them' : 'These are ours', 'primary']]);
  if (go !== 'yes' && go !== 'back') return;
  const r = await S().settleRules(p.id, o.hash, go === 'yes'); if (r.custom) { x.info = r; x.c = structuredClone(r.custom); } x.why = r.ok ? {} : { open: r.error }; await loadAppInfo(); renderSheet();
}
// the exact program, arguments and folder, as the main process will start them
const commandHtml = (c) => `<div class="s-part">Program and arguments</div><ol class="c-argv">${c.argv.map((a) => `<li><code>${esc(a) || '<i>empty</i>'}</code></li>`).join('')}</ol><div class="s-part">Folder</div><code>${esc(c.cwd)}</code>`;
async function confirmCommand(p, id) {
  const c = cust(p).info?.commands[id]; if (!c || document.querySelector('#overlay .dialog')) return;
  const yes = await confirmDialog(`<h3>Run this command from now on?</h3><div>Test Lab runs it on this computer, as you, ${esc(c.when)}. It stops it after ${esc(c.timeoutSec)} second${c.timeoutSec === 1 ? '' : 's'}.</div>${commandHtml(c)}<div class="dim">Another program, argument or folder asks again. A change inside a script does not: only confirm one you trust.</div>`, [['no', 'Not now'], ['yes', 'Run it from now on', 'primary']]);
  if (yes !== 'yes') return;
  const r = await S().confirmCommand(p.id, id, c.hash); const x = cust(p); if (r.commands) x.info = r; if (!r.ok) x.why[{ admission: 'admission.command' }[id] ?? id] = r.error; renderSheet();
}

document.addEventListener('input', (e) => {
  const path = e.target.dataset?.custom; const p = path && sheetProject(); if (!p) return; const x = cust(p); if (!x.c) return;
  const v = e.target.type === 'checkbox' ? e.target.checked : e.target.hasAttribute('data-lines') ? e.target.value.split('\n').map((l) => l.replace(/\r$/, '')) : e.target.value;
  cPut(x.c, path, Array.isArray(v) ? v.filter((l, i) => l.trim() || (path.endsWith('.argv') && i < v.findLastIndex((y) => y.trim()))) : v);
});
const partOfPath = (path) => Object.keys(CUST_NAME).find((k) => path === k || path.startsWith(`${k}.`));
document.addEventListener('change', (e) => { const path = e.target.dataset?.custom; const p = path && sheetProject(); if (p) saving(saveCust(p, partOfPath(path))); });
// leaving a row that is not complete says what it still needs (not while its next box is being filled in)
document.addEventListener('focusout', (e) => {
  if (sheet.drawing) return; const r = e.target.closest?.('#sheet .c-row'); if (!r || r.contains(e.relatedTarget)) return;
  const x = sheet.custom?.[sheetProject()?.id]; if (x?.quiet) { x.quiet = false; setTimeout(() => { if (sheet.mode === 'settings') renderSheet(); }, 0); }
});
document.addEventListener('toggle', (e) => { if (e.target.matches?.('[data-custom-fold]')) { const p = sheetProject(); if (p) cust(p).open = e.target.open; } }, true);
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('#sheet [data-sheet^="custom-"]'); const p = b && sheetProject(); if (!p) return; const x = cust(p); const act = b.dataset.sheet; const path = b.dataset.path; const i = Number(b.dataset.i);
  if (act === 'custom-add') { const rows = cAt(x.c, path); rows.push(CUST_NEW[path]()); x.ok = null; renderSheet(); (document.querySelector(`#sheet [data-custom^="${path}.${rows.length - 1}."]:not([data-custom$=".remote"])`))?.focus(); }
  else if (act === 'custom-del') { cAt(x.c, path).splice(i, 1); x.quiet = false; await saving(saveCust(p, partOfPath(path))); document.querySelector(`#sheet [data-sheet=custom-add][data-path="${path}"]`)?.focus({ preventScroll: true }); }
  else if (act === 'custom-day') { const row = x.c.admission.blackouts[i]; const d = b.dataset.name; row.days = row.days.includes(d) ? row.days.filter((y) => y !== d) : DAY_SHORT.map(([k]) => k).filter((k) => k === d || row.days.includes(k)); await saving(saveCust(p, 'admission.blackouts')); }
  else if (act === 'custom-log') {
    const r = await S().audit(p.id); const line = (e) => `<li><span class="faint">${esc(new Date(e.at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }))} · ${esc(e.key ?? '')}</span> ${e.what === 'publish' ? `<b>${esc(e.ok ? e.text : e.state === 'started' ? `started, no answer yet: ${e.asked}` : `${e.unsure ? 'may have been published' : 'refused'}: ${e.asked}:`)}</b>${e.reason ? ` <span class="dim">${esc(e.reason)}</span>` : ''}` : `<code>${esc(e.call)}</code> <span class="dim">${esc(e.rule)}: ${esc(e.reason)}</span>`}</li>`;
    const go = await confirmDialog(`<h3>Log of ${esc(p.name)}</h3><div class="dim">Newest first, the last ${r.entries?.length ?? 0}. A call is noted when Claude Code was about to make it.</div>${r.entries?.length ? `<ul class="c-audit">${r.entries.map(line).join('')}</ul>` : '<div>Nothing yet.</div>'}`, [...(r.entries?.length ? [['reveal', 'Reveal file']] : []), ['ok', 'Close']]);
    if (go === 'reveal') await S().revealAudit(p.id);
  }
  else if (act === 'custom-look') await lookAtRules(p);
  else if (act === 'custom-confirm') await confirmCommand(p, b.dataset.id);
  else if (act === 'custom-show') { const c = x.info.commands[b.dataset.id]; await confirmDialog(`<h3>${esc(c.name)}</h3><div>Confirmed ${esc(new Date(c.at).toLocaleString())}.</div>${commandHtml(c)}`, [['ok', 'Close']]); }
  else if (act === 'custom-forget') { const r = await S().forgetCommand(p.id, b.dataset.id); if (r.ok) x.info = r; renderSheet(); if (r.ok) document.querySelector(`#sheet [data-sheet=custom-confirm][data-id="${b.dataset.id}"]`)?.focus({ preventScroll: true }); /* the button that stands there now */ }
});
