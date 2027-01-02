/* What Test Lab may do on its own, in words: the switches of Settings → Permissions and of the setup, and the two lists
   (without asking, after you approve) of the setup's Review. The setting itself lives in src/product/projects.js. */
'use strict';

const PERMS = [
  ['defects', 'Create bug tickets', 'create bug tickets', 'Confirmed bugs, found by a run or proposed by the coordinator, are filed in Jira at once. One without an independent confirmation waits for you.'],
  ['comment', 'Post comments on tickets', 'post comments on tickets', "The run's comment and its evidence go on the ticket, once none of its bugs waits for you."],
  ['move', 'Move tickets', 'move tickets', 'The ticket moves when the run ends, after the comment; while the comment waits, the move waits too.'],
  ['pr', 'Comment on pull requests', 'comment on pull requests', "The run's note goes to GitHub, on the ticket's pull request, as soon as the run ends and none of its bugs waits for you."],
];
// Not something that leaves the computer, so not in the lists of what is sent: a run's question answered by itself
const ROUTINE = ['routine', 'Answer routine questions with the safe default', 'Three fixed questions only: wait ten more minutes, go on with the other scenarios while one is blocked, leave out an extra check nobody asked for. What was left open is in the comment, and a pass with a scenario left open waits for you. Every other question waits for you, whatever it says (a live site, a sign-in, orders, posting, deleting), and so does every permission prompt. Each answer is shown on the ticket.'];
const switchHtml = (on, attr, a, label) => `<button type="button" class="toggle ${on?.[a] ? 'on' : ''}" id="perm-${attr}-${a}" data-${attr}="${a}" aria-pressed="${on?.[a] ? 'true' : 'false'}" aria-label="${esc(label)}" aria-describedby="perm-${attr}-${a}-d"><span class="sw" aria-hidden="true"></span><span class="pw-on">${on?.[a] ? 'on' : 'off'}</span></button>`;
const routineRow = (on, attr) => `<div class="perm" data-perm-row="routine">${switchHtml(on, attr, 'routine', ROUTINE[1])}
      <div><b>${ROUTINE[1]}</b><div class="dim" id="perm-${attr}-routine-d">${esc(ROUTINE[2])}</div></div></div>`;
// A project that reports bugs in the comment: runs file none, whatever the switch says; only proposed bugs become tickets
const inComment = (practices) => practices?.defects?.mode === 'comment';
const PROPOSED_ONLY = 'create tickets for bugs the coordinator proposes';
const permWords = (on, want, practices) => PERMS.filter(([a]) => !!on?.[a] === want).map(([a, , w]) => (a === 'defects' && inComment(practices) ? PROPOSED_ONLY : w));
const bugLine = 'This project reports bugs in the ticket comment, so the bugs a run finds are not filed as tickets. Only a confirmed bug the coordinator proposes is filed at once; one without an independent confirmation waits for you.';
// "a, b and c"
const andList = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0] ?? '');
// what the project's stages send at all: a switch never adds to it
function permSends({ workflow, stages = [], practices }) {
  const all = [{ posts: workflow.posts, onPass: workflow.onPass, onFail: workflow.onFail }, ...stages];
  return { defects: all.some((s) => s.posts?.defects) && !(inComment(practices) && !practices.defects.issueType), comment: all.some((s) => s.posts?.comment), move: all.some((s) => s.posts?.move && (s.onPass || s.onFail)), pr: !!practices?.github?.prComments && all.some((s) => s.posts?.pr) };
}
// What of it goes out, and when: alone (as soon as a run ends), after (by itself too, but the comment before it waits for the
// person), ask (each after a yes). held: a run that found bugs keeps the rest back until the person dealt with them
function permPlan(on, p) {
  const s = permSends(p); const word = (a) => permWords({ [a]: true }, true, p.practices)[0]; const sent = PERMS.map(([a]) => a).filter((a) => s[a]);
  const late = !!on?.move && s.comment && !on?.comment; const alone = sent.filter((a) => on?.[a] && !(a === 'move' && late));
  return { alone: alone.map(word), after: sent.filter((a) => a === 'move' && late).map(word), ask: sent.filter((a) => !on?.[a]).map(word), held: s.defects && !on?.defects && !inComment(p.practices) && alone.length > 0 };
}
// the same in one line, for the question the first auto pick-up asks
function permSays(on, p) {
  const { alone, after, ask } = permPlan(on, p); if (!alone.length && !after.length) return '<b>Every draft waits for your approval.</b>';
  return [alone.length ? `<b>Without asking you:</b> ${esc(andList(alone))}; a draft or bug the checks flag still waits.` : '', after.length ? `<b>By itself, once you approved the comment:</b> ${esc(andList(after))}.` : '', ask.length ? `<b>Only after you approve:</b> ${esc(andList(ask))}.` : ''].filter(Boolean).join(' ');
}
// Comments on pull requests, on or off for the project: where no stage sends one yet, the main one does from then on
// (the same as sendPrs in src/product/projects.js)
function sendPrsIn(b, on) { b.practices.github = { ...b.practices.github, prComments: on }; if (on && ![b.wf, ...b.stages].some((s) => s.posts?.pr)) b.wf.posts = { ...b.wf.posts, pr: true }; }
// What "Post automatically" stands for in this project: everything its runs send (pull requests only where it uses them)
const fullFlow = (p) => { const s = permSends(p); return PERMS.map(([a]) => a).filter((a) => s[a] && !(a === 'defects' && inComment(p.practices))); };
// attr: how the switch says which one it is to the page it is on
// ticketsAttr: the attribute of the button that makes the project file its bugs as tickets; without one it is not offered
// only: the switches to show, where not all of them mean something
function permRows(on, sends, attr, practices, ticketsAttr = '', only = null) {
  const offer = `<div class="s-warn" data-perm-tickets>With this on, the bugs a run finds still go in the comment only. As tickets, each run's confirmed bugs are filed and the comment names their keys. <button type="button" class="btn" id="perm-${attr}-tickets" ${ticketsAttr}>file them as tickets</button></div>`;
  return PERMS.filter(([a]) => !only || only.includes(a)).map(([a, label, , line]) => `<div class="perm" data-perm-row="${a}">${switchHtml(on, attr, a, label)}
      <div><b>${esc(label)}</b><div class="dim" id="perm-${attr}-${a}-d">${esc(a === 'defects' && inComment(practices) ? bugLine : line)}${sends[a] ? '' : ` <span class="faint">${a === 'pr' ? (on?.pr ? `It is on, but this project sends no such comments, so nothing goes to GitHub. They begin with your yes: choose it under "Comment on pull requests" in the team's rules, or turn this off and on again.` : 'This project sends none now. Turning this on begins them.') : a === 'defects' && inComment(practices) && !practices.defects.issueType ? 'No issue type for bugs is chosen, so none can be filed yet.' : "This project's setup sends none, so the switch changes nothing yet."}</span>`}</div>${a === 'defects' && on?.[a] && ticketsAttr && inComment(practices) ? offer : ''}</div></div>`).join('');
}
// What happens to the draft of a run that is about to start (said in "Run again?")
const thenWhat = (may, practices) => { const on = permWords(inComment(practices) ? { ...may, defects: false } : may, true); return on.length ? `As you allowed, Test Lab will then ${andList(on)} without asking, where the checks find nothing; the rest waits for your approval.` : 'Nothing reaches Jira until you approve that draft.'; };
