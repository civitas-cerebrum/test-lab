/* What holds a project up until the person does something: Claude Code was not told that runs may work in the folder,
   or Jira cannot be read. Said in the header at every width, above the ticket list, and on the ticket. */
'use strict';

/* ---------- the OK runs need for a folder ---------- */
const runsNeed = () => studio.status?.trust?.folders ?? [];
// the coordinator waits for the same OK (its record is one of these folders): it is asked once, for both
function coordWaitsToo() { const pr = typeof coordProblem === 'function' ? coordProblem() : null; return pr?.kind === 'trust' && runsNeed().some((f) => f.record === (pr.recordAt ?? pr.folder)); }
const folderWords = (fs) => `${fs.length === 1 ? 'the folder' : `${fs.length} folders`}`;
const folderCodes = (fs) => fs.map((f) => `<code>${esc(f.dir)}</code>`).join(' and ');
const HOME_WORDS = 'Claude Code never keeps this OK for your home folder. Choose a project folder inside it: "Edit this project\'s setup…" in the project menu.';
const homeOnly = (fs) => fs.some((f) => f.home); // no OK can be given for one of these: another folder is needed
// Test Lab's own question. Only Allow records anything: the person's OK, in Claude Code's settings, for the folders shown.
async function allowRuns(pid, key = null, folders = runsNeed()) {
  if (!folders.length) return true;
  if (folders.some((f) => f.home)) { await confirmDialog(`<h3>Runs cannot work in your home folder</h3><div>${esc(HOME_WORDS)}</div>`, [['no', 'Close']]); return false; }
  const inside = folders.filter((f) => f.shown !== f.dir); const code = folders.filter((f) => !f.own); let error = null;
  for (;;) {
    const yes = await confirmDialog(`<div id="runs-allow"><h3>Let runs work in ${folders.length === 1 ? 'this folder' : 'these folders'}?</h3>
      ${[...new Map(folders.map((f) => [f.record, f.shown])).values()].map((d) => `<code class="cd-path">${esc(d)}</code>`).join('')}
      ${inside.length ? `<p class="dim">${folderCodes(inside)} ${inside.length === 1 ? 'is' : 'are'} inside that git checkout; Claude Code keeps its OK for the whole checkout.</p>` : ''}
      <p>Every test is a Claude Code session ${code.length === folders.length ? 'that reads this code folder' : 'in the project\'s folder'}, and Claude Code has not been told yet that you trust ${folders.length === 1 ? 'it' : 'them'}. Trusting a folder lets Claude Code sessions read and act on files in it.</p>
      <p class="dim">On Allow, Test Lab records your OK in Claude Code's settings for ${folders.length === 1 ? 'this folder' : 'these folders'} only, after keeping a copy of those settings.${coordWaitsToo() ? ' The coordinator works here too: the same OK counts for it.' : ''} Tickets that wait in the queue then go on by themselves if auto pick-up is on.</p>
      ${studio.status?.trust?.refused ? '<p class="g warn" style="width:auto">Claude Code refused the last start although its settings have your OK. Allow tries again.</p>' : ''}
      ${error ? `<p class="g fail" style="width:auto" role="alert">${esc(error)}</p>` : ''}</div>`, [['no', 'Not now'], ['allow', error ? 'Try again' : 'Allow', 'primary']]);
    if (yes !== 'allow') return false;
    const r = await S().allowRuns(pid, key, folders.map((f) => f.dir));
    if (r?.ok) break; error = r?.error ?? 'That did not work.';
  }
  await loadStatus(); if (typeof refreshHealth === 'function') refreshHealth().catch(() => {});
  if (studio.open) renderStudio(); else renderStatus();
  return true;
}
// Every way to start or continue a run goes through here: the OK is asked first, and nothing has happened to the ticket
// when the person says "Not now". Claude Code itself can still refuse a start: then it is asked once more.
async function withOk(pid, key, opts, fn) {
  const need = await S().needsOk(pid, key, opts); if (need?.places && !await lookAtOurs(pid, need.places, true)) return null; if (need?.folders?.length && !await allowRuns(pid, key, need.folders)) return null;
  const r = await fn(); if (!r?.trust) return r;
  await loadStatus(); const more = await S().needsOk(pid, key, opts); return more?.folders?.length && await allowRuns(pid, key, more.folders) ? fn() : r;
}
/* ---------- the addresses runs sign in at ---------- */
// One question for all that another program may have changed or that was never confirmed: the addresses, the team's rules
// and a Jira token that is missing are in one list. "These are ours" says yes to the addresses and rules shown, nothing else.
const NO_KEYCHAIN = "this computer's keychain is locked, or refused Test Lab"; // (as the ticket says it: src/product/places.js)
const lookalike = (url) => /(?:\/\/|\.)xn--/.test(url);
const placesList = (list) => `<ul class="c-audit">${list.map((x) => `<li>${esc(x.name)}: <code>${esc(x.url)}</code>${lookalike(x.url) ? ' <span class="g warn" style="width:auto">This name has letters that are not a to z. They can look like others, so it is written as computers read it (xn--).</span>' : ''}</li>`).join('')}</ul>`;
// starting: a run was pressed; it may also start without the sign-in. true: go on
async function lookAtOurs(pid, places = studio.status?.places, starting = false) {
  let error = null; const p = studio.data?.projects.find((x) => x.id === pid); const own = (starting && places?.ownFiles) || [];
  for (;;) {
    const rules = p?.customOpen ? await S().customInfo(pid).catch(() => null) : null; const jira = pid === studio.pid && jiraTrouble(studio.status)?.s === 'jira-signin' ? jiraTrouble(studio.status) : null;
    if (!places && !rules?.open) return true;
    const go = await confirmDialog(`<div id="ours"><h3>Are these yours?</h3>${places ? `<div>Runs of this project sign in at these addresses, with its test accounts and secret properties. ${places.unread ? `Your yes to ${places.list.length === 1 ? 'it' : 'them'} cannot be read now: ${NO_KEYCHAIN}. Unlock it, and nothing is asked here if that yes covers ${places.list.length === 1 ? 'it' : 'them'}.` : `Test Lab has no yes from you for ${places.list.length === 1 ? 'this one' : 'these'}: ${places.list.length === 1 ? 'it was' : 'they were'} saved by an earlier version, or changed by another program.`}</div>${placesList(places.list)}` : ''}
      ${rules?.open ? `<div><b>Plugins and checks</b> ${rules.open.why === 'removed' ? 'are gone from the project file.' : 'are not the ones you confirmed.'}</div><div class="c-diff">${rulesDiffHtml(rules)}</div>` : ''}
      ${jira ? `<div><b>Jira:</b> ${esc(jira.b)} You enter the token after this, in Settings.</div>` : ''}
      <p class="dim">"These are ours" says yes to ${places ? `the address${places.list.length === 1 ? '' : 'es'}` : ''}${places && rules?.open ? ' and ' : ''}${rules?.open ? 'the plugins and checks' : ''} above. If one is not yours, change it in Settings → Project.</p>${own.length ? `<p id="ours-own">"Start without the sign-in" holds back only what Test Lab keeps. Passwords in the project's own files (${own.slice(0, 5).map((f) => `<code>${esc(f)}</code>`).join(', ')}${own.length > 5 ? ` and ${own.length - 5} more` : ''}) can still be read by the run.</p>` : ''}${error ? `<p class="g fail" style="width:auto" role="alert">${esc(error)}</p>` : ''}</div>`,
    [['no', 'Not now'], ...(starting ? [['without', 'Start without the sign-in']] : []), ['yes', 'These are ours', 'primary']]);
    if (go === 'without') return true; if (go !== 'yes') return false;
    const a = places ? await S().settlePlaces(pid, places.hash) : { ok: true }; const b = a?.ok && rules?.open ? await S().settleRules(pid, rules.open.hash, true) : a; await loadStudio(); await loadStatus(); if (typeof sheet !== 'undefined' && sheet.custom) delete sheet.custom[pid];
    if (a?.ok && b?.ok) { if (studio.open) renderStudio(); else renderStatus(); if (jira && !starting) await openJiraToken(); return true; }
    error = (a?.ok ? b : a)?.error ?? 'That did not work.'; places = (await S().status(pid))?.places ?? null;
  }
}
function oursAskHtml() {
  const st = studio.status; if (!st?.places || studio.builder || studio.view === 'sessions') return ''; const l = st.places.list; const n = st.tickets.filter((t) => t.needsPlace).length; const jira = jiraTrouble(st)?.s === 'jira-signin';
  return `<div class="s-note need coord-ask" id="ours-ask" role="status"><div class="ca-text"><b>${st.places.unread ? 'The keychain cannot be read.' : 'Are these addresses yours?'}</b> Runs sign in at ${[...new Set(l.map((x) => x.url))].map((u) => `<code>${esc(u)}</code>`).join(' and ')}, and ${st.places.unread ? `your yes to that cannot be read: ${NO_KEYCHAIN}` : 'Test Lab has no yes from you for that'}. Until then no run gets the test accounts or secret properties there${n ? `, and ${n === 1 ? '1 ticket waits' : `${n} tickets wait`} in the queue` : ''}.${st.notConfirmed ? ' The plugins and checks wait for your look too.' : ''}${jira ? ' Jira needs a token too.' : ''}</div><span class="frow2"><button type="button" class="btn primary" data-s="ours">look at ${l.length === 1 && !st.notConfirmed && !jira ? 'it' : 'them'}…</button></span></div>`;
}
// above the list, beside the coordinator's own ask (one box when both wait for the same folder)
function runsAskHtml() {
  const fs = runsNeed(); if (!fs.length || studio.builder || studio.view === 'sessions') return '';
  const both = coordWaitsToo(); const n = (studio.status.tickets ?? []).filter((t) => t.needsOk).length;
  const home = fs.some((f) => f.home);
  return `<div class="s-note need coord-ask" id="runs-ask" role="status"><div class="ca-text"><b>${home ? 'Runs need another project folder.' : both ? 'Runs and the coordinator need your OK.' : 'Runs need your OK.'}</b> ${home ? esc(HOME_WORDS) : `Claude Code asks before it works in a folder. ${fs.some((f) => f.own) ? 'Every test runs' : 'These tests read code'} in ${folderCodes(fs)}.`} ${fs.some((f) => f.own) ? 'Until then no test starts' : 'Until then they do not start; other tests do'}${n ? `; ${n === 1 ? '1 ticket waits' : `${n} tickets wait`} in the queue` : ''}.</div>${home ? '' : `<span class="frow2"><button type="button" class="btn primary" data-s="allow-runs">let runs use ${folderWords(fs)}…</button></span>`}</div>`;
}
// on the ticket that waits
function needsOkHtml(t) {
  const fs = runsNeed().filter((f) => t.needsOk.includes(f.dir)); const own = fs.some((f) => f.own); const home = fs.some((f) => f.home);
  return `<section class="pin q" id="pin" tabindex="-1" data-pin="ok"><div class="pin-h"><span class="what warn">${home ? 'Needs another folder' : 'Waits for your OK'}</span><span class="aside">nothing was started; it stays in the queue</span></div>
    <div>${home ? esc(HOME_WORDS) : `Claude Code has not been told that it may work in ${folderCodes(fs)}${own ? '' : ', a code folder this project\'s runs read'}.`}</div>
    <div class="frow2">${home ? '' : `<button type="button" class="btn primary" data-s="allow-runs">let runs use ${folderWords(fs)}…</button>`}${own ? '' : `<button type="button" class="btn" data-s="run-without" title="Starts the run without ${esc(t.needsOk.join(', '))}. The session cannot read that folder; nothing about Claude Code's trust is changed.">Run without that folder</button>`}</div></section>`;
}

/* ---------- Jira cannot be read ---------- */
// What the header says, and where its click leads: the token's field, the address's field, or another try.
// (Jira's own message may end with a full stop, or not)
const jiraSaid = (st) => { const s = String(st.lastError).trim(); return /[.!?…]$/.test(s) ? s : `${s}.`; };
function jiraTrouble(st) {
  if (!st?.lastError) return null; const why = st.lastError;
  if (st.lastErrorKind === 'signin' && /^This computer's QA pipeline has a Jira token/.test(why)) return { s: 'jira-signin', words: 'Jira needs a token: enter it…', short: 'Jira token…', b: `${why.replace(/\. Enter the API token in Settings → Jira$/, '')}.`, next: 'Enter the API token in Settings → Jira.' };
  if (st.lastErrorKind === 'signin') return /^No Jira token/.test(why) ? { s: 'jira-signin', words: 'No Jira token: enter it…', short: 'Jira token…', b: 'No Jira token is saved for this project.', next: 'Enter it in Settings → Jira.' } : { s: 'jira-signin', words: 'Jira refused the sign-in…', short: 'Jira sign-in…', b: 'Jira refused the sign-in.', next: 'The API token has expired, was withdrawn, or belongs to another e-mail. Enter a new one in Settings → Jira.' };
  if (st.lastErrorKind === 'keychain') return { s: 'poll', words: 'Jira token cannot be read', short: 'Jira token…', b: 'The saved Jira token cannot be read now.', next: 'This computer\'s keychain is locked, or refused Test Lab. Unlock it, then try again. If that does not help, enter the token again in Settings → Jira.', retry: true };
  if (st.lastErrorKind === 'site') return { s: 'jira-site', words: 'No Jira at this address…', short: 'Jira address…', b: 'There is no Jira at this project\'s address.', next: 'Check the site in the project\'s setup.' };
  if (st.lastErrorKind === 'unreachable') return { s: 'poll', words: 'Jira not reachable', short: 'Jira not reachable', b: 'Jira could not be reached.', next: 'Check the network or VPN. The sign-in is not the problem; Test Lab tries again by itself while auto pick-up is on.', retry: true };
  if (st.lastErrorKind === 'other') return { s: 'poll', words: 'Something other than Jira answered', short: 'Not Jira\'s answer', b: 'Something other than Jira answered.', next: 'A network that wants you to sign in, a proxy or a maintenance page can do that: open Jira in your browser to see. Nothing in the list was changed; Test Lab tries again by itself while auto pick-up is on.', retry: true };
  if (st.lastErrorKind === 'server') return { s: 'poll', words: 'Jira answered with an error', short: 'Jira error', b: jiraSaid(st), next: 'Jira itself, or something in front of it, has trouble; your network and the sign-in are not the problem. Test Lab tries again by itself while auto pick-up is on.', retry: true };
  return { s: 'poll', words: 'Jira answered with an error', short: 'Jira error', b: 'Jira answered with an error.', next: '', retry: true };
}
const jiraTroubleTitle = (st, x) => `Jira: ${jiraSaid(st)} ${x.retry ? 'Click to try again.' : x.s === 'jira-site' ? 'Click to open the setup.' : 'Click to open Settings → Jira.'}`;
function jiraAskHtml() {
  const st = studio.status; const x = jiraTrouble(st); if (st?.places && x?.s === 'jira-signin') return ''; /* (in the one list, above) */ if (!x || studio.builder || studio.view === 'sessions') return '';
  return `<div class="s-note need coord-ask" id="jira-ask" role="status"><div class="ca-text"><b>${esc(x.b)}</b> ${x.next ? esc(x.next) : ''}${x.s === 'poll' && !x.next ? ` ${esc(jiraSaid(st))}` : ''} ${st.lastPoll ? `The list is from the last check that worked, ${esc(ago(st.lastPoll))}; no` : 'No'} new ticket comes in until this is fixed.</div><span class="frow2"><button type="button" class="btn ${x.retry ? '' : 'primary'}" data-s="${x.s}">${x.retry ? 'try again' : x.s === 'jira-site' ? 'check the site…' : 'open Settings → Jira'}</button></span></div>`;
}
// What is picked up was changed, and Jira has given no list for it yet: the tickets in the queue are the old query's
function listWaitsHtml() {
  const st = studio.status; if (!st?.listWaits || studio.builder || studio.view === 'sessions' || !st.tickets.some((t) => t.state === 'queued' && !t.asked)) return '';
  return `<div class="s-note need coord-ask" id="list-waits" role="status"><div class="ca-text"><b>Auto pick-up waits for Jira's list.</b> What is picked up was changed, and Jira has not given the new list yet. Until it is here, no ticket starts from the queue by itself; one you press "Run test" on does.</div></div>`;
}
// a stage that could not be asked for its tickets: named, with what mends it
function stagesAskHtml() {
  const l = studio.status?.lastError ? [] : studio.status?.stagesAside ?? []; if (!l.length || studio.builder || studio.view === 'sessions') return '';
  return `<div class="s-note need coord-ask" id="stages-aside" role="status"><div class="ca-text">${l.map((x) => `<div><b>The stage "${esc(x.name)}" could not be asked for its tickets.</b> ${esc(x.why)}</div>`).join('')}</div></div>`;
}
// more tickets match than Test Lab reads from Jira
function moreAskHtml() {
  const n = studio.status?.more; if (!n || studio.builder || studio.view === 'sessions') return '';
  return `<div class="s-note" id="more-ask" role="status">More than ${n} tickets match a pickup filter of this project. The list has the ${n} that were changed longest ago; the others are not tested until the filter is narrower or these have moved on.</div>`;
}
// The project was given another Jira address and has tickets from the one before: the person says whether it is the same Jira.
// The button is never the one Enter presses by itself, and names both addresses, so that the press counts for these two only
function siteAskHtml() {
  const l = studio.status?.sites ?? []; if (!l.length || studio.builder || studio.view === 'sessions') return '';
  return l.map((x) => { const one = x.n === 1; const shut = x.shut ?? []; const some = shut.slice(0, 5).join(', ') + (shut.length > 5 ? ` and ${shut.length - 5} more` : '');
    return `<div class="s-note need coord-ask" data-site-ask="${esc(x.site)}" role="status" tabindex="-1"><div class="ca-text"><div><b>${one ? '1 ticket here comes' : `${x.n} tickets here come`} from ${esc(x.site)}. This project now uses ${esc(x.here)}.</b> Nothing of ${one ? 'it' : 'them'} starts or is sent until this is clear.</div>
      <div>${shut.length ? `${shut.length === 1 ? `1 ticket of ${esc(x.here)} is not taken in, because a ticket from ${esc(x.site)} has its key` : `${shut.length} tickets of ${esc(x.here)} are not taken in, because tickets from ${esc(x.site)} have their keys`}: ${esc(some)}.` : `A ticket of ${esc(x.here)} that has the key of one of these is not taken in.`}</div>
      <div><b>Is it the same Jira under a new address?</b> Then ${one ? 'it goes on, and its result is' : 'they go on, and their results are'} posted to ${esc(x.here)}.</div>
      <div><b>Is it another Jira?</b> Set it up as a new project, and put ${esc(x.site)} back in this one to go on with ${one ? 'this ticket' : 'these tickets'}${x.noToken ? '; its token is asked for again' : ''}.</div></div>
      <span class="frow2"><button type="button" class="btn" data-s="same-jira" data-from="${esc(x.site)}" data-to="${esc(x.here)}" title="The results of ${one ? 'this ticket' : `these ${x.n} tickets`} will be posted to ${esc(x.here)}">Same Jira, new address</button></span></div>`; }).join('');
}
// a data file was damaged: what happened, and the person's word that the project may go on
function damageAskHtml() {
  const st = studio.status; if (!st || studio.builder || studio.view === 'sessions') return ''; return engineAskHtml(st) + damageHtml(st);
}
// nobody knows any more whether runs use the person's own Claude Code or an API key
const engineAskHtml = (st) => (st.noEngine ? `<div class="s-note need coord-ask" id="engine-ask" role="alert"><div class="ca-text"><b>No run starts until you choose what runs use.</b> ${esc(st.noEngine.replace(/ No run starts until .*$/, ''))}</div><span class="frow2"><button type="button" class="btn primary" data-s="choose-engine">Choose in Settings</button></span></div>` : '');
function damageHtml(st) {
  if (st.unreadable) return `<div class="s-note need coord-ask" id="damage-ask" role="alert"><div class="ca-text"><b>This project's list of tickets cannot be read.</b> Nothing is started, posted or saved until it can: close the program that holds <code>${esc(st.unreadable)}</code>, or make the file readable.</div></div>`;
  return st.doubtful ? `<div class="s-note need coord-ask" id="damage-ask" role="alert"><div class="ca-text"><b>Nothing starts or is posted by itself until you confirm.</b> ${esc(st.doubtful)} Look through the tickets and Settings first.</div><span class="frow2"><button type="button" class="btn primary" data-s="confirm-damage">Go on with what is here</button></span></div>` : '';
}
// What the whole project waits for, one row each on the start page. count: the header counts it with the tickets that need
// the person; the others (an OK for a folder, Jira, the coordinator) have a place of their own in the header.
function projectAsks() {
  const st = studio.status; if (!st) return []; const out = []; const add = (who, says, go, at, count = false) => out.push({ who, says, go, at, count });
  if (st.unreadable) add('Test Lab', "This project's list of tickets cannot be read", 'see what to do', 'data-act="needs" data-what="damage"', true);
  else if (st.doubtful) add('Test Lab', 'A data file was damaged: nothing goes on by itself until you confirm', 'read and confirm', 'data-act="needs" data-what="damage"', true);
  for (const x of st.sites ?? []) add('Test Lab', `${x.n === 1 ? '1 ticket waits: it comes' : `${x.n} tickets wait: they come`} from ${x.site}, and this project now uses ${x.here}`, 'say which it is', 'data-act="needs" data-what="site"', true);
  if (st.noEngine) add('Test Lab', 'No run starts until you choose what runs use', 'choose', 'data-s="choose-engine"');
  if (st.places) add('Test Lab', `${st.places.unread ? `Your yes to the addresses runs sign in at cannot be read: ${NO_KEYCHAIN}.` : 'Are the addresses runs sign in at yours?'}${st.notConfirmed ? ' And the plugins and checks?' : ''}${jiraTrouble(st)?.s === 'jira-signin' ? ' Jira needs a token too' : ''}`, 'look at them', 'data-s="ours"', true);
  else if (st.notConfirmed) add('Test Lab', `No run starts and nothing is posted: ${st.notConfirmed}`, 'open Settings', 'data-act="needs" data-what="rules"', true);
  if (st.noAchilles) add('Test Lab', `No test starts: ${st.noAchilles.replace(', which this project always uses,', '')}`, 'choose another version', 'data-act="needs" data-what="achilles"', true);
  if (studio.data?.projects.find((p) => p.id === studio.pid)?.repoUnsure) add('Test Lab', 'No test starts: the project folder was saved without its full path, so which one it means is not known', 'choose it again', 'data-s="other-folder"');
  const fs = runsNeed(); if (homeOnly(fs)) add('Runs', 'They cannot work in your home folder: another project folder is needed', 'choose it', 'data-s="other-folder"');
  else if (fs.length) add('Runs', `Claude Code needs your OK for ${folderWords(fs)}`, 'give the OK', 'data-s="allow-runs"');
  const x = jiraTrouble(st); if (x && !(st.places && x.s === 'jira-signin')) add('Jira', x.b, x.retry ? 'try again' : 'put it right', `data-s="${x.s}"`);
  const pr = typeof coordProblem === 'function' ? coordProblem() : null; const asked = typeof coordWord === 'function' && coordWord()?.[0] === 'need';
  if (pr && !coordWaitsToo()) add('Coordinator', pr.kind === 'trust' ? 'It needs your OK for the folder it works in' : 'It could not start', 'see why', 'data-act="coord-ok"');
  else if (asked) add('Coordinator', needsLine(ownOf(chat.health)) || 'It asks you something', // (its own words, as in its panel: what a run asks stands with its ticket)
     'answer', 'data-act="coord-ok"');
  return out;
}
async function openJiraToken() {
  await openSettings(); document.querySelector('#sheet [data-group=jira]')?.scrollIntoView({ block: 'start' });
  document.querySelector('#sheet [data-sheet-jira-token]')?.focus({ preventScroll: true });
}
async function attentionClick(a, el = null) {
  if (a === 'ours') { await lookAtOurs(studio.pid); return true; }
  if (a === 'allow-runs') { const t = ticket(); await allowRuns(studio.pid, t?.needsOk ? t.key : null); return true; }
  if (a === 'other-folder') { if (typeof leaveSheet === 'function' && sheet.mode && !await leaveSheet()) return true; await startEdit({ anew: true, at: 'pick' }); const box = document.querySelector('#studio [data-b="repo"]'); box?.focus(); box?.scrollIntoView({ block: 'center' }); return true; }
  if (a === 'same-jira') { const r = await S().sameJira(studio.pid, el?.dataset.from, el?.dataset.to); if (!r?.ok) studio.note = r?.error ?? 'That did not work.'; await loadStatus(); renderStudio(); return true; }
  if (a === 'confirm-damage') { const r = await S().confirmDamage(studio.pid); if (!r?.ok) studio.note = r?.error ?? 'That did not work.'; await loadStatus(); renderStudio(); return true; }
  if (a === 'choose-engine') { await openSettings(); const s = document.querySelector('#sheet [data-engine-mode]'); s?.scrollIntoView({ block: 'center' }); s?.focus({ preventScroll: true }); return true; }
  if (a === 'achilles-newest') {
    const pid = studio.pid; const key = studio.sel; const done = begin('achilles'); renderStudio(); let r; try { r = await S().saveCustom(pid, 'achilles', { follow: 'latest', version: '' }); } catch (err) { r = broke(err); } finally { done(); }
    if (sheet.custom) delete sheet.custom[pid]; // (Settings reads it again)
    if (!r?.ok) say(`The Achilles version was not changed: ${r?.error ?? 'no answer'}`, key, pid); await loadStudio(); renderStudio(); return true;
  }
  if (a === 'jira-signin') { await openJiraToken(); return true; }
  if (a === 'jira-site') { if (typeof leaveSheet === 'function' && sheet.mode && !await leaveSheet()) return true; await startEdit({ anew: true, at: 'jira' }); document.querySelector('#studio [data-b="jira.site"]')?.focus(); return true; }
  return false;
}

// Settings → Jira: why the token is asked for, beside its box; and once Jira took it, the header and the list follow at once
function jiraTokenLine(p, j) {
  if (j?.me || j?.busy) return ''; const x = studio.pid === p.id ? jiraTrouble(studio.status) : null;
  if (p.jiraTokenSet && p.jiraTokenFromPipeline && !x) return '<div class="faint" id="jira-token-from">Signed in with the Jira token the QA pipeline has on this computer; nothing was copied.</div>';
  if (!p.jiraTokenSet && p.jiraTokenLocked) return '<div class="warnline" id="jira-token-why">The saved Jira token cannot be read now: this computer\'s keychain is locked, or refused Test Lab. So nothing can be read from Jira. Unlock it, or paste a token and press "sign in again".</div>';
  const why = !p.jiraTokenSet && p.jiraTokenWhy ? `${esc(p.jiraTokenWhy)} So nothing can be read from Jira.` : !p.jiraTokenSet ? 'No API token is saved for this project, so nothing can be read from Jira.' : x?.s === 'jira-signin' ? 'Jira refused the saved token: it has expired, was withdrawn, or belongs to another e-mail.' : '';
  return why ? `<div class="warnline" id="jira-token-why">${why} Paste a token and press "sign in again".</div>` : '';
}
async function jiraSignedIn(pid) {
  await S().poll(pid); await loadStudio(); sheet.projects = studio.data?.projects ?? sheet.projects;
  if (sheet.mode === 'settings') { renderSheet(); if (sheetProject()?.id === pid) await loadStatuses(true); } if (studio.open) renderStudio(); else renderStatus();
}

/* ---------- Settings → Project: remove it from Test Lab ---------- */
const leftHtml = (list) => list.map((x) => `<li>${esc(x)}</li>`).join('');
const removeHtml = (p) => `<h4>Remove</h4>${kv('This project', `<span class="frow2"><button type="button" class="btn danger" data-sheet="project-remove" data-pid="${esc(p.id)}">remove from Test Lab…</button></span>${sheet.removeNote?.pid === p.id ? `<div class="g fail" id="remove-note" style="width:auto;text-align:left" role="alert">It cannot be removed yet:<ul>${leftHtml(sheet.removeNote.list)}</ul></div>` : ''}<div class="faint">Takes the project out of Test Lab. The code folder and Jira are not touched.</div>`)}`;
// what was in the way is looked at again as long as it stands there: it goes with its reason, without a press
const STANDS_MS = 2500;
function watchRemoveNote(note) {
  setTimeout(async () => {
    if (sheet.removeNote !== note || sheet.mode !== 'settings') return; const can = await S().projectInUse(note.pid).catch(() => null); if (sheet.removeNote !== note) return;
    const el = document.getElementById('remove-note'); if (can?.ok && !can.inUse.length) { sheet.removeNote = null; const stood = standing('sheet'); el?.remove(); partMoved('sheet', stood); return; }
    if (can?.ok && can.inUse.join('\n') !== note.list.join('\n')) { note.list = can.inUse; const ul = el?.querySelector('ul'); if (ul) ul.innerHTML = leftHtml(note.list); }
    watchRemoveNote(note);
  }, STANDS_MS);
}
async function removeProject(p) {
  if (!p) return; sheet.removeNote = null;
  // what is in the way is said before anything is asked, all of it at once
  const stop = (r) => { sheet.removeNote = { pid: p.id, list: r?.inUse ?? [r?.error ?? 'It was not removed.'] }; renderSheet(); if (r?.inUse?.length) watchRemoveNote(sheet.removeNote); document.getElementById('remove-note')?.scrollIntoView({ block: 'center' }); };
  const can = await S().projectInUse(p.id); if (!can?.ok || can.inUse.length) return stop(can);
  const st = await S().status(p.id); const ts = st?.tickets ?? [];
  const drafts = ts.filter((t) => t.state === 'awaiting-approval').length; const name = esc(p.name || p.jira.projectKey);
  const others = (sheet.projects ?? []).filter((x) => x.id !== p.id); const at = (x) => x.jira.site.toLowerCase().replace(/:443$/, '').replace(/\.+$/, ''); const same = others.some((x) => at(x) === at(p) && x.jira.email.toLowerCase() === p.jira.email.toLowerCase());
  const left = can.left ?? []; const may = left.length ? `<div class="g warn" id="remove-left" style="width:auto;text-align:left">${left.length === 1 ? `The session of ${esc(left[0])} could not be stopped and may still work.` : `The sessions of ${esc(left.join(', '))} could not be stopped and may still work.`} Test Lab goes on trying to stop ${left.length === 1 ? 'it' : 'them'} after the project is removed, and shows ${left.length === 1 ? 'it' : 'them'} under Sessions until ${left.length === 1 ? 'it has' : 'they have'} ended.</div>` : '';
  const yes = await confirmDialog(`<div id="project-remove"><h3>Remove ${name} from Test Lab?</h3>${may}
    <p><b>What goes</b>, and cannot be brought back:</p><ul>
      <li>Test Lab's settings for it: stages, rules, environments, permissions, saved filters.</li>
      <li>Saved sign-ins: test accounts' passwords and secret values${same ? '. The Jira token stays, another project uses it' : ', and the Jira token'}.</li>
      <li>${drafts ? `<b>${drafts === 1 ? '1 draft that is not posted' : `${drafts} drafts that are not posted`}</b>, and the ticket list with its run records` : 'The ticket list with its run records and drafts'}. Its sessions${left.length ? ' that have ended' : ''} leave the Sessions list.</li>${p.custom || p.customOpen ? `<li>Its plugins and checks (Advanced): the settings, the commands you confirmed, and the log of what they did.</li>` : ''}</ul>
    <p><b>What stays:</b></p><ul>
      <li>The code folder <code>${esc(p.repo)}</code>, with the tests and run files in it.</li>
      <li>Jira: tickets, and everything already posted.</li>
      <li>Past sessions, in Claude Code itself.</li>${p.custom || p.customOpen ? `<li>Your team's own files: its rules file, scripts and plugins, and the daily reports already written.</li>` : ''}</ul></div>`, [['no', 'Keep it'], ['yes', 'Remove the project', 'danger']]);
  if (yes !== 'yes') return;
  const r = await S().projectRemove(p.id);
  if (!r?.ok) return stop(r);
  localStorage.removeItem(`autoPickupAsked:${p.id}`);
  setupsAside.delete(p.id); closeSheet(); Object.assign(studio, { pid: null, sel: null, filter: null, q: '', jira: null, builder: null, foreign: null, view: 'tickets', status: null });
  await openStudio(); if (r.left) { studio.note = `${p.name} was removed. ${r.left}`; renderStudio(); }
}
