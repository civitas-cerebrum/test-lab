/* What Test Lab may do on its own, in words: the switches of Settings → Permissions and of the setup, and the two lists
   (without asking, after you approve) of the setup's Review. The setting itself lives in src/product/projects.js. */
'use strict';

const PERMS = [
  ['defects', 'Create bug tickets', 'create bug tickets', 'Confirmed bugs, found by a run or proposed by the coordinator, are filed in Jira at once. One without an independent confirmation waits for you.'],
  ['comment', 'Post comments on tickets', 'post comments on tickets', "The run's comment and its evidence go on the ticket, once none of its bugs waits for you."],
  ['move', 'Move tickets', 'move tickets', 'The ticket moves when the run ends, after the comment; while the comment waits, the move waits too.'],
  ['pr', 'Comment on pull requests', 'comment on pull requests', "The run's note goes on the ticket's pull request, once none of its bugs waits for you."],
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
  return { defects: all.some((s) => s.posts?.defects), comment: all.some((s) => s.posts?.comment), move: all.some((s) => s.posts?.move && (s.onPass || s.onFail)), pr: !!practices?.github?.prComments && all.some((s) => s.posts?.pr) };
}
// What "Post automatically" stands for in this project: everything its runs send (pull requests only where it uses them)
const fullFlow = (p) => { const s = permSends(p); return PERMS.map(([a]) => a).filter((a) => s[a] && !(a === 'defects' && inComment(p.practices))); };
// attr: how the switch says which one it is to the page it is on
// ticketsAttr: the attribute of the button that makes the project file its bugs as tickets; without one it is not offered
// only: the switches to show, where not all of them mean something
function permRows(on, sends, attr, practices, ticketsAttr = '', only = null) {
  const offer = `<div class="s-warn" data-perm-tickets>With this on, the bugs a run finds still go in the comment only. As tickets, each run's confirmed bugs are filed and the comment names their keys. <button type="button" class="btn" id="perm-${attr}-tickets" ${ticketsAttr}>file them as tickets</button></div>`;
  return PERMS.filter(([a]) => !only || only.includes(a)).map(([a, label, , line]) => `<div class="perm" data-perm-row="${a}">${switchHtml(on, attr, a, label)}
      <div><b>${esc(label)}</b><div class="dim" id="perm-${attr}-${a}-d">${esc(a === 'defects' && inComment(practices) ? bugLine : line)}${sends[a] ? '' : ` <span class="faint">This project's setup sends none, so the switch changes nothing yet.</span>`}</div>${a === 'defects' && on?.[a] && ticketsAttr && inComment(practices) ? offer : ''}</div></div>`).join('');
}
// What happens to the draft of a run that is about to start (said in "Run again?")
const thenWhat = (may, practices) => { const on = permWords(inComment(practices) ? { ...may, defects: false } : may, true); return on.length ? `As you allowed, Test Lab will then ${andList(on)} without asking, where the checks find nothing; the rest waits for your approval.` : 'Nothing reaches Jira until you approve that draft.'; };
