<p align="center"><img src="build/icon.png" alt="Test Lab" width="128" height="128"></p>

# Test Lab

**Jira in. Tested tickets with evidence out. You approve what is posted.**

![Version 0.1.2](https://img.shields.io/badge/version-0.1.2-e08a5b)
![macOS: drag to Applications](https://img.shields.io/badge/macOS-drag%20to%20Applications-4d5661)
![npx @civitas-cerebrum/test-lab](https://img.shields.io/badge/npx-%40civitas--cerebrum%2Ftest--lab-cb3837)
![Windows and Linux: npx or build from source](https://img.shields.io/badge/Windows%20%7C%20Linux-npx%20or%20source-4d5661)
![Electron 45](https://img.shields.io/badge/Electron-45-47848f)
![Jira Cloud](https://img.shields.io/badge/Jira-Cloud-2684ff)
![Powered by Claude and Achilles](https://img.shields.io/badge/powered%20by-Claude%20%2B%20Achilles-cc785c)

Test Lab is a desktop app for autonomous, agentic QA. It picks up the tickets your team marks ready for testing, has Claude drive the [Achilles](https://github.com/civitas-cerebrum/achilles) testing method against your application, and hands you a verdict with test scenarios, screenshots, videos and a drafted Jira comment. Nothing reaches Jira until you approve it, unless you turn on a permission for it.

**Website:** https://civitas-cerebrum.github.io/test-lab/ · **Download:** [Releases](https://github.com/civitas-cerebrum/test-lab/releases) (macOS `.dmg`) · **Or:** `npx @civitas-cerebrum/test-lab`

![The projects board: SHOP-104 passed and its drafted comment, attachment and status move wait for approval](site/img/board-draft.webp)

*The projects board with a demo project and fictional data.*

```text
SHOP-101  Checkout with a saved card                      ready to post
          TEST LAB   Started the run with the ticket, environments and accounts.
          AGENT      Handing SHOP-101 to the Achilles orchestrator.
          ASKS YOU   May it run: npx playwright test checkout?          [allow]
          HAND-BACK  Achilles hand-back: DONE
          VERDICT    pass · 1 attachment · move to "Tested"
          WAITING    [Post comment + 1 file, move to Tested]
```

*An illustration of a run's activity; real runs vary.*

## Contents

- [What it is](#what-it-is)
- [Features](#features)
- [How it works](#how-it-works)
- [Quick start](#quick-start)
- [Onboarding: three steps](#onboarding-three-steps)
- [The board](#the-board)
- [Safety](#safety)
- [Attach to an existing QA loop](#attach-to-an-existing-qa-loop)
- [Notifications](#notifications)
- [Configuration](#configuration)
- [Advanced: plugins and checks](#advanced-plugins-and-checks)
- [Development](#development)
- [License](#license)

## What it is

One window, three places, and a fourth for teams with a QA pipeline:

- **Projects.** Start here. It is the first tab, and on a computer with no project yet the setup opens by itself. It needs no QA pipeline: it brings the Achilles testing method, talks to Jira itself, and keeps its own state. The testing runs in Claude Code (2.1.326 or newer, signed in, or with an API key): one ticket at a time, each in a Claude Code background session of its own, and everything it wants to post is held behind your approval, unless you turned on a permission for it. With **auto pick-up** on (the header switch) that happens for every ticket that matches the project's filter, and the same [permissions](#safety) say what goes to Jira without asking; switching it on for the first time shows them.
- **Sessions** (`s`). Every session Test Lab started for a ticket, with what it is doing: one row per ticket, its earlier sessions folded under the latest. Each one opens as its own terminal, where you see where it is, answer it and talk to it, as you would in Claude Code.
- **The coordinator** (`c`). One more Claude Code session, in a panel beside the page: the place to ask how the testing is going. It reads where every ticket stands, tells you what happened, can ask Test Lab to run a ticket, proposes bugs for your approval, and helps you set up and use Test Lab. It never writes to Jira or GitHub itself.
- **Loop.** There when the project's folder has a QA pipeline of its own (`.achilles/pipeline`). Lanes by stage and, per ticket, scenarios, evidence, bugs, documents and posts, read from files on disk with no model involved. They show the active project's folder, so a ticket whose run left files under `.achilles/` or `docs/evidence/` can be opened here (its page then has them on two tabs, **Scenarios** and **Evidence**). They also follow an existing QA loop that runs in a Claude Code terminal, when you attach one: see [Attach to an existing QA loop](#attach-to-an-existing-qa-loop).

**What it costs.** Test Lab is free to use. Every run, and the coordinator, use your own Claude Code plan or Anthropic API key. The spending limit stops a run when its **estimated** cost reaches it: the figure is an estimate worked out from the session's transcript, watched while Test Lab is open, so it can be off, and on a Claude plan it is usage, not a charge. The amount is for one start: starting a ticket over, and each **Continue**, gives it again. With "No limit" a run on an API key still stops at $100; on a Claude plan it goes on until the work is done. Every run also stops after 3 hours of work, and ▶ gives it another 3. Only time worked while Test Lab is open counts, added up across restarts. A session that goes on while Test Lab is closed is not stopped meanwhile; at the next start its cost so far, including what it used while Test Lab was closed, is checked against the limit. The coordinator has no spending limit of its own. It works when you ask it something and when an event arrives (a run needs you, a draft is ready, a run stopped, Test Lab posted something by itself); between events it waits, and about every 25 minutes it takes one short turn to go on waiting. Stop it in its panel, or switch **Keep running** off under Settings → Coordinator, when you do not want that.

## Features

| | |
|---|---|
| **Watches Jira** | With **auto pick-up** on (the header switch), checks the pickup query of every stage every 5, 10 or 30 minutes or every hour, queues what is ready and tests it one ticket at a time, each in a Claude Code session of its own. With it off, Jira is checked when you click "Jira …" in the header, and nothing runs until you press **Run test**. |
| **Tests like a QA team** | Each ticket goes to the Achilles orchestrator, which dispatches an inspector, an author, a reviewer and, per suspected defect, an independent reproducer. Tests land in your repository as plain Playwright. |
| **Evidence for every verdict** | Scenarios, step results from the Playwright trace, screenshots, videos and reports per ticket, in a built-in viewer, attachable to the Jira comment. |
| **One approval for everything** | The comment, the defects, the attachments, the status move and an optional pull-request comment wait in one draft you can edit. What you approve is exactly what is sent. |
| **Learns your workflow** | Setup reads your Jira project and repository and proposes the status to test, ticket moves, bug style and never-touch statuses. You correct what is wrong. |
| **Stages** | Test planning, pre-merge testing on a pull-request preview or locally, the main test, confirming fixes, sign-off. Each stage has its own pickup, moves and permissions and carries what earlier stages found. A new project starts with the main test; the others cannot be added in the setup at the moment. |
| **Secrets stay local** | Passwords, tokens and secret properties live in the OS keychain, reach a run as environment variables, and are masked as `••••••` in everything Test Lab stores, shows or posts. |
| **Achilles stays current** | A newer Achilles is downloaded at launch, checked against the npm registry's checksum, and used for the next run. |
| **Sessions you can talk to** | Every ticket's run is a Claude Code background session. It keeps working when Test Lab is closed, opens as a terminal under **Sessions**, and can be reopened after its verdict to ask it something or for a new verdict. |
| **A coordinator to ask** | One Claude Code session beside the page that knows where every ticket stands and tells you when something needs you. |
| **Conveniences** | "needs you" badges, JQL pickup query tested in place, saved filters as chips above the ticket list, custom properties for integrations, desktop notifications, keyboard shortcuts, a spending limit for each run. |

## How it works

```text
 Jira ticket          Stage                 Claude Code session + Achilles  Evidence                You
 ───────────          ─────                 ──────────────────────          ────────                ───
 status matches  ──▶  plan, pre-merge,  ──▶  delegate_qa → orchestrator  ──▶  verdict, comment,  ──▶  approve: Test Lab
 a stage's query      test, confirm,         inspector · author ·            defects in your         posts the comment,
 (never-touch and     sign-off; brief        reviewer · reproducer           format, screenshots,    files defects,
 skip label out)      with envs, accounts,   writes and runs Playwright      videos, reports         attaches evidence,
                      test data, history                                                             moves the ticket
```

1. **Pickup.** Every stage has its own query, asked of Jira at the interval you chose while auto pick-up is on, and when you check by hand. The main stage's query is built from the workflow you confirmed, or is your own JQL. Never-touch statuses and the skip label are excluded from every query.
2. **Brief.** The run gets the ticket, the stage's purpose (plan, pre-merge, test, confirm fixes, sign off, or your own instructions), the environments, test accounts by environment variable name, integration properties by name and description, earlier stages' verdicts and defects, and how your team works.
3. **Testing.** Test Lab starts a Claude Code background session for the ticket (`claude --bg`), in the project's folder, with the Achilles plugin and a guard on what it may read and publish. Claude calls the Achilles orchestrator once through `delegate_qa`, answers its questions from the brief or asks you, and writes a verdict file: pass, fail or blocked, a summary, the comment, defects and the evidence worth attaching. A question waits in the session: the ticket shows it with **Open its session**, a notification follows after a minute, and you answer in the session's own terminal. The session keeps working when Test Lab is closed; the next start reads its result.
4. **Draft.** Test Lab masks secrets, checks the comment against your rules, vets attachments, and fingerprints everything one approval would send.
5. **Post.** After you approve (or at once, for each action you turned on under Permissions) Test Lab re-reads the ticket, checks the never-touch rules again, and posts. Only Test Lab writes to Jira or GitHub. A ticket the pickup filter did not bring (one you ran by hand, or the coordinator asked for) is never posted automatically: its draft always waits for you.
6. **Ask.** The coordinator, in the panel beside the page, reads where every ticket stands from a file Test Lab keeps for it and tells you when a run needs you, a draft is ready, a run stopped, or something was posted without your approval as you allowed. It can ask Test Lab to run a ticket; it cannot answer a run, post, or change a setting.

## Quick start

**Which download?** Take `Test-Lab-<version>-arm64.dmg`, the full app. `Test-Lab-Launcher-<version>.dmg` is a small macOS app that installs and opens the newest published version each time you start it, and needs Node.js 20 or newer.

**Windows and Linux:** `npx` should work there, but only macOS has been run so far.

You need a Jira Cloud site with an API token, Node.js, npm and git, and Claude Code 2.1.326 or newer signed in (or an Anthropic API key).

**Download** `Test-Lab-<version>-arm64.dmg` (macOS, Apple silicon) from [Releases](https://github.com/civitas-cerebrum/test-lab/releases), open it and drag **Test Lab** onto **Applications**. The app is not signed with an Apple Developer ID, so the first launch needs one extra step: right-click Test Lab in Applications and choose **Open**, or allow it under System Settings → Privacy & Security.

**Or run it with npx** (macOS, Windows or Linux, with Node.js 20 or newer). The first run downloads Electron:

```bash
npx @civitas-cerebrum/test-lab
```

To keep a `test-lab` command around: `npm install -g @civitas-cerebrum/test-lab`, then `test-lab`.

**Or build from source** (any platform):

```bash
git clone https://github.com/civitas-cerebrum/test-lab.git
cd test-lab
npm install
npm start
```

The three-step setup opens by itself. Choose a ticket, press **Run test**, answer the run in its session if it asks, read the draft and approve it. When that went well, switch **auto pick-up** on in the header: Test Lab first says how many tickets are queued and that every run uses your Claude plan or API key, and shows what goes to Jira without asking: **Post automatically** has bugs, comments and moves ticked, and you can take each out or choose **Hold each draft for my approval**. Nothing is saved before **Switch on**.

## Onboarding: three steps

The setup opens by itself on a computer with no project yet. Later, choose "+ New project…" in the header's project list.

1. **Connect Jira.** The first line says whether this computer is ready: Claude Code found and signed in, Node.js and git present, or the one thing to do when something is missing. Then give your Jira site, e-mail and an [API token](https://id.atlassian.com/manage-profile/security/api-tokens), and choose the project to test. A second project signs in with the token you already saved.
2. **Pick status & project folder.** Choose the status (one or more) your tickets wait in when they are ready to test; Test Lab proposes one from what it read in Jira. Choose the folder with your application or its tests. Test Lab names the test environment and account names it finds there, never their values. The folder must exist. One that is not a git repository works, but a run then cannot read what a ticket changed, compare with the version before it, or commit the tests it writes. The folder may be typed with `~` for your home folder. "advanced" shows the pickup query (read-only here) and holds how often Jira is checked and the test environment's name. **May Test Lab do these on its own?** has the four permission switches, all off (see [Permissions](#safety)).
3. **Review.** What leaves the computer, and what you can still change before anything runs:
   - **Every run**: **Spending limit per ticket** ($15 for a new project, for each start or continuation of a run; an estimate, watched while Test Lab is open; a run whose cost cannot be read is stopped after a minute, and says why), when a run asks you before a command, and the Claude model.
   - **Your team's rules**: where a ticket moves after a pass and after a fail, how a bug is reported (in the ticket comment, as a sub-task, or as its own linked issue), the statuses Test Lab never touches, and where test data comes from.

The last line on Review says that auto pick-up starts switched off: run a single ticket first, then switch it on in the header. Every run is a Claude Code session of its own and uses your Claude plan or API key.

Everything on Review can be changed later under **Settings → Project**, where each choice is saved as you make it. **Environments and test accounts** are there too; passwords go to the operating system's keychain. The pickup query and saved filters are under **Settings → Jira**, and the choice between Claude Code and an API key under **Settings → App**.

**Runs need your OK for the project's folder.** Every test is a Claude Code session in that folder, and Claude Code works only in folders you trust. While it has not been told, no test starts and none fails: the tickets stay queued as "waits for your OK", and auto pick-up leaves them alone. The header, the box above the list and the ticket have the button; **Allow** records the OK in Claude Code's settings for that folder only (after a copy of them), and the queue goes on by itself if auto pick-up is on. A coordinator that works in the same folder needs no second OK. Nothing is trusted without that click.

**When Jira does not answer**, the header says which of these it is: no token is saved, Jira refused the sign-in (both lead to the token box in **Settings → Jira**), the saved token cannot be read now because the computer's keychain is locked, there is no Jira at the address, or Jira is not reachable (network or VPN; the sign-in is not the problem).

**Removing a project.** **Settings → Project → remove from Test Lab…** asks first and lists what goes (Test Lab's settings for it, saved sign-ins, the ticket list with drafts not posted, your team's rules for it, with the commands you confirmed and their log) and what stays (the code folder, Jira, past sessions in Claude Code). The Jira token stays if another project uses it. While a ticket runs or is being posted, or a finished session of it is open again, it names everything that is in the way instead of asking.

**Claude Code or an API key.** By default runs use the Claude Code installed on this computer and its sign-in, shared with your other Claude Code sessions. If it is not signed in, run `claude auth login` in a terminal and press "check again". Test Lab never shows a sign-in of its own and never sees the account's e-mail. With an API key, runs use the Claude Code that comes inside Test Lab, billed to the key's Claude Console organization. Claude Code asks once whether to use a key it finds, so the first run may wait for that answer in its session. The QA coordinator needs Claude Code installed, so without it there is none. If the copy inside Test Lab does not start on this computer, the setup's first screen says so. In Claude Code mode any `ANTHROPIC_API_KEY` in the environment is removed from runs, so the sign-in is used, not the key.

**Not in the three steps.** Extra stages (test planning, pre-merge, confirming fixes, sign-off), custom properties, bug labels, a skip label and comment rules cannot be added in the setup at the moment. A project that already has them keeps them.

## The board

Test Lab reads up to 500 matching tickets of each stage and says when there are more; a ticket beyond them has not left the filter, and when you or the coordinator ask for it, Jira is asked whether the filter brings it. A posted ticket that leaves the filter and comes back is tested again, once each time. That also holds when it was handed back before Test Lab checked Jira again, or while it was closed: the ticket's own history in Jira must then show Test Lab's move and a later change of status (the search alone can be a minute behind). It is not tested again by itself when it comes back in the status it had after posting (as when Test Lab did not move it), when Jira never confirmed the move, or when the status it was moved to is in the pickup filter too. A ticket that comes back is tested again by itself once in 24 hours for each stage, whatever brings it back; after that it waits under "needs you" until you press **Run test** or **Remove from queue**. It waits the same way when an automation account in Jira undid Test Lab's own move within 10 minutes (any other move by an automation, such as one after a merge or a deploy, counts as a hand-back), when an earlier version of Test Lab had tested it, and when Jira gives no history to tell by. One that failed, was stopped or was not to be posted keeps its state and its draft. When two projects here use the same Jira project, a ticket that one is testing or has posted waits in the other and says so.

The board lists tickets by state: needs you, posting failed (a part of a post was refused, waits, or got no answer: the ticket says why, what was sent, what was not and what is not known), ready to post (or, when the team's own check held the draft, stopped by the check or look first), running, paused, queued, didn't finish, posted, not posted (you chose **Don't post**; the draft is kept), removed from queue, and out of scope. A ticket that needs your answer shows a blinking sign and a **needs you** badge. So does one that goes no further without you for another reason: something of it could not be saved, or another project here has posted it already. The header counts these, a damaged data file and team rules nobody confirmed as "needs you". With no ticket chosen, the page beside the list shows what needs you, what didn't finish, what runs and what was done since yesterday. For the chosen ticket you see the agent's activity live, stop or pause it, and read the draft. When the run needs you, the ticket shows what it asks and **Open its session**: you answer in the session's own terminal (under **Sessions**), where you can also tell it anything else. The button under the draft names what it sends, for example **Post comment + 1 file, move to Tested**. It lists every write once more and, after your yes, sends exactly what is in the draft (your edits included); until then nothing reaches Jira. **Auto pick-up**, the switch in the header, makes Test Lab test every ticket that matches the filter, one at a time; switching it off starts no new run and leaves the running one alone. **Don't post** keeps a draft with the ticket (**Reopen draft** brings it back), and a draft that a new run or a new verdict sets aside is kept too: the ticket lists its earlier drafts, newest first, each with **Bring this draft back**. What you type into a draft is saved as you type. Quitting Test Lab during a run asks first and says what happens: the session keeps testing, and nothing is posted and no limit is watched until you open Test Lab again. Something typed in Settings and not saved is named in the same question. Saved filters appear as chips above the ticket list.

**Settings → App** shows the Achilles version in use and an **auto-update** switch.

**Achilles updates itself.** Each launch asks the npm registry for the latest `@civitas-cerebrum/achilles`. A newer release is downloaded, checked against the registry's checksum and used for the next run; a run in flight keeps the copy it started with. A release that needs other libraries than this Test Lab carries is not adopted (Settings → App says a Test Lab update is needed). On any failure the copy that shipped with the app is used.

## Safety

**What leaves the computer**

| To | What |
|---|---|
| Claude (through Claude Code: your sign-in, or your API key) | Ticket text, what the agent reads while testing (files, pages, command output) and its own notes. With an API key, billed to the key's organization. If a command prints a secret, that output is sent too: the agent is told not to print them, and Test Lab masks known secrets in what it stores, shows and posts, but cannot recall what was already sent. |
| Your Jira site | Reads of the project and tickets. After approval (or at once, for each action you turned on under Permissions): one comment, the defects filed the team's way, evidence attachments and one status move per ticket. |
| GitHub | Only when a stage may comment on pull requests and a GitHub token is saved: one comment per draft, approved by you or sent under the pull-request permission, on the pull request Jira links to the ticket. |
| registry.npmjs.org | At launch, one request for the latest Achilles version, and its download when newer. No project data. Switch off with "auto-update" under Settings → App. |

**Permissions.** Four switches per project, all off unless you turn them on in the setup, in **Settings → Permissions** or in the question the first **auto pick-up** asks (the same switches; there bugs, comments and moves are ticked, and **Hold each draft** is all off): create bug tickets, post comments on tickets, move tickets, comment on pull requests. When a run ends, Test Lab sends what is switched on and leaves the rest in the approval box, which lists what is already done. Bugs go first, because the comment names their keys: while a bug waits for you, the comment, the move and the pull-request comment wait too, and the move also waits for a waiting comment. A switch counts for what is drafted after you turned it on, never for what already waits, and a draft its checks flag always waits. So does the draft of a run that was stopped or paused, broke off, was interrupted or reached a limit, and everything on a ticket the pickup filter does not bring. A run that ended while Test Lab was closed waits for you, and says so. Right before each part goes on its own, Jira is asked whether the ticket still matches the pickup query: if it does not, or Jira gives no answer, the rest waits and says so. (Where Test Lab's own move just put it does not count as having left.) When you post by hand, you are told once that the ticket has left the filter or changed its status, and decide. A bug proposed after its ticket left the pickup filter waits for you too. When Jira gave no answer to a bug, it may be there all the same: a later draft of the ticket names it by its title and asks you whether it is in Jira, and until you have said so nothing of a draft with bugs is sent, on its own or by hand. Test Lab does not guess whether a new bug is the same one. Closing Test Lab stops everything that is being sent, on its own, by your **Post** or by **Retry posting**: a write already on its way may finish, no other starts, and after the next start the rest waits and says why. A write that got no answer (a bug, a comment, a file, a move, a link or a pull-request comment) may be there although nobody was told. It stays on its ticket as not known, also when you do not post the draft or test the ticket again, until Test Lab finds it or you say **It is there** or **It is not there**; it is not sent a second time before that. When the sign-off rule or the proof keeps a passed ticket from moving, the ticket, a notification and the coordinator say so and why. When the disk is full while something is sent, nothing more goes until what went out is on record. On its own Test Lab files only a bug, found by a run or proposed, that was confirmed independently in the ticket's own last run in Test Lab (Achilles's record, found by the bug's defect id, says "bug", is about this bug and its evidence exists), whose text passes the checks (steps to reproduce, no local path, no file that does not go along, no mention of a tool or AI), and that Jira has no near-identical open issue for, nor one like it on this ticket; any other bug waits, with the reason on its row: one without a defect id (a run is asked once for those it left out, and from that answer only the missing ids are taken: if anything else in it is different, the first verdict stands and the draft waits, saying what differed; bugs from other tools have none), a second bug naming the same defect id, one that any run or stage of the ticket, or the coordinator, already filed (found by its defect id; for a bug filed without one, by what the defect's record says, whatever its title), one whose record contradicts its own verdict (it calls the bug unconfirmed, or the cause may be the account, the data or the environment and nothing shows that this was tried or ruled out; how often it was seen does not settle that; a record that says so in fields, `failing-party` and `other-causes`, is read by those first), one whose check reached no verdict (the row says what it still needs), one without a video (`not-captured` or `skipped`, with the record's reason), and every bug past the first 20 of a draft. This holds for the bugs of a passing or blocked run too. Right before anything goes on its own, Test Lab looks up the ticket's pull request (reading only, ten seconds at most) and compares what it changes now with what it changed at the tested commit. A rebase, a merge from the main branch, or a difference in the pull request's own tests only does not count, and one merged with the tested change goes out, with a line on the draft that says so. If the change is another one, if the pull request was closed without a merge, or if its last commit moved and the two cannot be compared, the whole draft waits and names both commits. If there is no pull request, no commit named by the run or no answer, nothing is held, and the draft says it was not checked; what an earlier look made wait goes on waiting. github.com is asked with the GitHub token you saved, any other GitHub through your own `gh` sign-in, if you have one. A waiting bug holds the comment, and so does a comment that names evidence which is not attached. If the comment or the pull-request text says another verdict than the run's ("do not merge" on a pass, "ready to merge" on a fail), both texts and the move wait, and the draft quotes the words. A pass also waits when its comment, its summary or its pull-request text says anywhere that something fails, is wrong, broken, blocked, missing or not tested, unless that is denied ("no errors") or was so before and is fixed, or when it nowhere says that something works; a fail waits when it reads as a pass. This holds more than it has to: "a wrong password shows an error" waits too. It goes by words, so a failure told without one ("the total shows 24, not the 20 of the cart" is seen, "the total shows 24" is not) gets through. You can still approve each by hand. A switch does not add to what a stage posts, and the never-touch statuses, the skip label and the allowed moves still apply. Only you turn a switch on: nothing an agent, a ticket or the coordinator writes to Test Lab is read as one, sessions may not edit Test Lab's own files, and the setting is sealed in the keychain-backed vault, so a change made to the project file alone counts as off. A project that posted automatically before this version starts with all four off like any other, and one notice says so. Where the team reports bugs in the ticket comment (Settings → Project → **Report a bug**), the bugs a run finds are not filed as tickets even with the bug switch on; Settings says so beside the switch and offers **file them as tickets**, which changes the practice for that project from the next run on.

**The approval gate.** Everything one approval sends (the comment, the defects, the attachments, the status move and the pull-request comment) is fingerprinted together. The comment and each bug are shown as Jira will show them: tables, lists, links and code become Jira's own (a pull-request comment stays Markdown). A run's files go on the ticket it tested, and a bug that names one says where it is kept, and on which ticket it is once posted there. Approving checks the fingerprint: if the draft changed after you read it, nothing is posted. The draft is claimed in one step, so a second approval finds it taken and posts nothing. Right before posting Test Lab re-reads the ticket: if it is now in a never-touch status or carries the skip label, nothing is posted. A move is made only if it is one the stage may make. Attachments must be evidence files inside the project or the run's folder (at most ten, 25 MB each).

A fifth switch, also off, lets Test Lab answer three fixed **routine questions** of a run while auto pick-up is on, each with its safe option: wait ten more minutes, go on with the other scenarios while one is blocked (that one is reported as not tested), leave out an extra check nobody asked for (that is written down). A run asks one by copying it word for word. It is answered only when what the run said right before it is plain English, announces and asks nothing itself, and is clearly not about something of yours (another language, orders, sign-ins, deleting, posting, permissions, a live site: it waits). Every other question waits for you, whatever it says, and so does every permission prompt of Claude Code. The answers are shown on the ticket. While auto pick-up is on, a run is also asked to decide small, reversible things itself (**Decided by the run**) and to list what is yours to decide with its verdict (**For you to decide**) instead of asking; a pass or a blocked verdict with such a point waits for you. It names what it did not test, and Test Lab puts that in the comment as **Not tested**: a verdict that does not say is asked for it once and then waits for you, and so does a pass with a scenario of the ticket left open.

**Auto pick-up keeps going.** A run that is stopped by something that passes (its phone is in use or not connected, no network) goes back in the queue with the reason and continues in its own session when that is over, each further try a little later; after eight tries without a connection, or when its phone was lost three times in a row before it got on, it stops trying and says so. When Claude's usage limit is reached, the whole queue waits until it resets (no ticket fails), you are told once, and it goes on by itself. When Claude's words do not say when that is in a way Test Lab understands, it says so instead of naming a time, tries again after 15 minutes, 30 minutes, 1 hour and 2 hours, and then the queue waits for you: press **Run test** on a ticket, or turn auto pick-up off and on. A run cut off this way has no verdict yet, whatever it had already written down: nothing is posted until it has finished. With auto pick-up off, only what you asked for starts: **Run after …** and **Continue after …** on a ticket put it next while another one runs.

**Secrets.** Passwords, secret properties, the Jira token, the GitHub token and the Claude key are encrypted with the operating system's keychain and never shown again. They reach a run as environment variables, not in the prompt; any of them appearing in the agent's output is replaced with `••••••` before it is written to the run log, shown in the window or put in a draft. What would go out is checked once more for secrets Test Lab does not know: comments, bugs (a run's and proposed ones), pull-request comments (as written, and as Jira or GitHub will show them), and attached text files (.log, .json, .txt, .html, and .har, .md, .csv, .xml should they ever go along). It looks for a value next to a key whose name says password, secret, token, key, auth, cookie, session or PIN (as `KEY=value`, JSON, YAML, a header, a URL query or a command-line flag, or on the line after it, in a filled-in form field or a table), for a user name with its password (`login a / …`), for a signed link and a link that signs in or resets a password, for a one-time code, for known token shapes and private keys, for a card number with its code (not a payment provider's public test card that is called a test card), and for the secret values of the project's own env files (`.env*` and `NAME.env`, in nested folders too), also in capitals, URL-encoded, in base64 or hex, escaped for Markdown or a page, or with spaces or line breaks inside it (unless it then reads as plain words and numbers, such as "iPhone 15 Pro"); those files are read for the check and kept nowhere. A value that is an ordinary word is not looked for. An env file that cannot be read, a project with more than 4,000 folders (env files in the rest are not looked for), or a text or attachment that is too long to look through in two seconds, makes the draft wait. When you post, all of it is looked at once more, and what the draft did not say yet is shown before anything goes. What has one waits for you, whatever is switched on, with the key's name and never the value. **Not read: images, videos, PDFs and archives such as a zipped trace**; nor are card numbers alone, email addresses and values that stand alone without a key's name.

**Publish refusal.** Commands that publish (git push in any spelling Test Lab recognises, GitHub CLI pull requests, issues, releases and API calls, package publishing, direct writes to Jira) are refused in both supervised and autonomous mode. Reading a pull request with the GitHub CLI is allowed, since that is how a pre-merge stage finds the change. This is a pattern check on the command line, not a sandbox: a determined script could still reach the network, so run Test Lab with credentials that cannot push to protected branches.

## Attach to an existing QA loop

The Loop page, its ticket detail and the coordinator's panel also follow an existing QA loop run from a Claude Code terminal, once its session is attached as the coordinator (Settings → Coordinator). Here Test Lab never writes under `.achilles/` and never posts to Jira or GitHub itself: posting stays the loop's job. It does two things beyond reading the loop's files:

- **Ticket titles from Jira.** When Jira answers, Test Lab reads each ticket's title, status and parent with your own Atlassian token (GET requests only, to the site named in the plugin's `pipeline.json`) and remembers them in its own app-data folder. When Jira does not answer, or no token is set, nothing changes: titles come from the files on disk.
- **Settings.** The Settings screen writes only the values you type, into the files the workflow already reads.

### Where the data comes from

Test Lab reads the checkout the loop tests from. It finds it in this order:

1. `TEST_LAB_WORKSPACE`
2. `workspace` in `~/.config/test-lab/config.json`
3. `<PIPELINE>_WORKSPACE` (environment, then `~/.config/<pipeline>/env`; the pipeline's name comes from `~/.config/test-lab/legacy-local.json` (`{ "name": "..." }`) or `TEST_LAB_PIPELINE_NAME`; a pipeline's own Settings groups can sit beside it in `~/.config/test-lab/legacy-groups.js`, outside the project)
4. With no loop attached, the active project's folder.

Sibling folders of the workspace that hold `.achilles/` or `docs/evidence/` are read too, because runs keep evidence in other checkouts. Add more with `"roots": ["/path", ...]` in the config file.

| Shown | Read from |
| --- | --- |
| In progress | `.achilles/pipeline/current.json`, joined to its run in `.achilles/runs/qa-*/progress.json` |
| Upcoming | unread lines of `pipeline/inbox.jsonl` (after `cursor.json`), statuses from `watch.json` |
| Done | `pipeline/tickets/<KEY>.json` stages, `moves.md`, and runs no stage names (lane "Ad hoc") |
| Scenarios | `tests/e2e/*<key>*.spec.ts` (header table and test titles), `result.json` in evidence bundles, `adversarial-verification/<KEY>.json` criteria |
| Evidence | `docs/evidence/<KEY>/`, `tests/e2e/evidence/`, the ticket's run folders |
| Bugs | `defect-confirmations/<KEY>/*.json` (in the project's folder and, for a git worktree or a folder inside a repository, at the root of the checkout that owns it, where Achilles writes them), plus the Rework a ticket's `writes` name and its `fixed` list |

Lanes are the pipeline's stages, named as the app shows them: Pre-work, Draft PR, Fix on PR, the test environment's own name (for example "staging"; "test env" when none is set), Rework on that environment ("Rework on staging"), Sign-off, then Ad hoc (runs started outside the stages) and Unrouted (queued events with no stage predicted). The lane of an upcoming item is a prediction from local files (marked `?`); the loop itself decides with live Jira and GitHub. Without Jira, ticket titles appear only when a run or brief on disk quotes them.

**Scenario steps.** Opening a scenario shows the steps of its latest run, read from the Playwright trace kept in the evidence bundle: all green checks, or the step it failed at with the error. Runs without a trace show the reported error only.

**Evidence count.** The evidence tab counts curated evidence: `docs/evidence`, `tests/e2e/evidence` bundles and each run's `evidence/` folder. Trace frames, mutation-test output and scratch files inside run folders are hidden until you press "include run working files".

### The coordinator's panel

The **● coordinator running** pill in the header (or `c`) opens the coordinator's panel: its Claude Code session as a terminal, with pop-out, restart, stop and close in its head. Pressing `c` while it is open puts the keyboard in the console. Its width can be changed by dragging its left edge (remembered; double-click resets).

**Working with the coordinator.**

| You want to | Where |
|---|---|
| Ask how the testing is going, or tell it what to do | The panel's console: the session's own terminal (`claude attach <id>`) inside the window. What you type there reaches the session as you, exactly as in a terminal. |
| See that it asks you something | The line "The coordinator asks: …" at the top of the panel, the status pill in the header, and a desktop notification after a minute. A run's question is a different thing: it is on its ticket and its session, with its own notification, and is never shown as the coordinator's. |
| See what a ticket's run is doing | The ticket's **Activity** tab, or the run's own terminal under **Sessions**. |
| Start, stop, restart it | Buttons in the panel head, each behind a confirmation that says what will happen. |

**The persistent coordinator (on by default).** Test Lab keeps one coordinator session running, so the console always has someone to work with, even when there is no ticket to test. At launch and on every 20-second check, if none is running, it continues the remembered coordinator with its conversation, and starts a new one only on a machine that has none. It acts only when two checks in a row agree, so a coordinator that is restarting, or Test Lab starting up again, is not mistaken for a missing one. The coordinator is a separate Claude Code background session: it keeps running when Test Lab quits or restarts, and Test Lab finds it again.

- **It is your own Claude Code.** It starts as `claude` on your account, so your user settings, `CLAUDE.md` files, memory, hooks and plugins apply. It runs in the folder that holds your projects: the highest folder below your home folder that has Claude Code memory or a `CLAUDE.md` and contains the checkout and every project's folder (else the folder they share). That way your project memory applies, and each project's own `CLAUDE.md` and skills apply when it works in that project. Project folders outside it are passed with `--add-dir`. To pin a folder, set `"folder"` in `coordinator-settings.json`; it is used only if it contains every project. Its instructions are in one place, `src/coordinator.js`.
- **Where it exchanges files with Test Lab.** The requests you send the coordinator, the status files it writes back, the bugs it proposes and the tickets each side holds live in `<the coordinator's folder>/.testlab/coordination/`, inside the folder it runs in, so it needs no `--add-dir`. The folder is created when first needed; in a git checkout it is excluded locally (`.git/info/exclude`, never a tracked `.gitignore`). Files from the old place (`coordination/` in Test Lab's data folder) are moved there once.
- **Its handbook.** `src/coordinator-skill` is a small Claude Code plugin with one skill: how Test Lab works, how to help somebody set it up and use it, and the exact file formats. Before each start, continue and restart Test Lab makes `.testlab/coordination/plugin/` equal to it (anything added there is removed, links are not followed) and a new session loads it with `--plugin-dir`; when the copy fails the coordinator starts without it and Test Lab says so. The rules themselves stay in the start message, and `tests/handbook.test.js` checks every button, field and file the handbook names against the app.
- **Claude Code must trust that folder.** Test Lab reads trust the way Claude Code does: a folder inside a git checkout counts only by the checkout root's own entry (a trusted folder above the checkout does not count), a plain folder by its own entry or one above it, and the home folder never. When it already trusts it, the coordinator starts with no question. When it does not, Test Lab asks in its own dialog (from the setup's Review step, the header line, Projects or the console): the folder, what trusting means (Claude Code sessions may read and act on files in it), Allow and Not now. On Allow, and only for that folder, Test Lab records your OK in Claude Code's settings as its trust prompt would: it keeps a copy of `~/.claude.json` in `claude-config-backups/` in Test Lab's data folder, sets only `projects[<folder>].hasTrustDialogAccepted`, writes the file atomically, reads it back, and starts over once from a fresh read if the file changed meanwhile. Settings it cannot read safely are left alone, with the reason shown. Not now changes nothing and keeps the ask in view. Both answers are kept with time and folder in `coordinator-settings.json` (`trustAllowed`, `trustNotNow`). Test Lab never records trust by itself and never for another folder. Before every start it checks the folder is trusted and does not try a start that would be refused. Claude Code has the last word: when it refuses a start as not trusted, Test Lab asks the same question for the folder it named (one the start needs) and does not retry by itself; Allow and "try again" are one real attempt each.
- **When a start fails, it says why.** Its panel and the pill show Claude Code's reason in plain words with the next step (sign in, install, trust a folder), and "try again" starts it at once instead of waiting.
- **What it is for**: the coordinator is where you check on the testing. It picks up no Jira ticket by itself and waits for you in its panel. There you can do with it what you do in a Claude Code terminal:
  - delegate to subagents, including a developer and a separate live tester for changes to Achilles or Test Lab;
  - run or target web and device tests through the project's own scripts, on the pull request's build;
  - check and re-caption evidence videos;
  - discuss failures and defects;
  - improve the project's workflow conventions (its `CLAUDE.md`, skills and conventions documents) through the project's own change process;
  - open pull requests only after a live test, and never merge one;
  - install a tested Test Lab update only when you say go, and never restart Test Lab while one of its project runs is in progress.

  It never writes to Jira or GitHub itself. It proposes bugs by writing them to `.testlab/coordination/proposals/` in its own folder, and Test Lab puts each one in its ticket's approval queue, or files it at once when the bug permission is on, the ticket is one the pickup filter brought, and the ticket's own last run recorded the bug's independent confirmation (a bug on a ticket Test Lab never ran waits). The answer to each proposal is written next to it. While it waits for you the pill reads `● coordinator running`, not a warning.
- **One switch.** Tickets are picked up by Test Lab's **auto pick-up** (the header switch), never by a ticket watcher of the coordinator's own: Test Lab's coordinator has no such mode and Settings offers none. A session you started yourself and attached (Settings, Coordinator) is different when its checkout has a QA pipeline of its own: there the switch sends that session one message asking it to start or stop its own ticket watcher, and shows what it answers. The first time you use the switch for such a session, Test Lab shows the message it is about to send and sends nothing on **Not now**. Test Lab never stops or restarts an attached session by itself; the Stop and Restart buttons ask first, naming it ("My loop was not started by Test Lab. Stop it anyway?").
- **Off switch**: **Keep running** under Settings → Coordinator. With it off, Test Lab starts the coordinator only when you press start. Stopping the coordinator from Test Lab also counts: it stays stopped until you start it again (or switch **Keep running** off and on), and the status says `○ coordinator stopped`.
- **No double work.** A project run (the Projects view) does not start on a ticket the coordinator holds, meaning the QA pipeline's claim in `.achilles/pipeline/current.json`, or a ticket the coordinator lists as its own in `.testlab/coordination/held-by-coordinator.json` (it is told to keep that list). "Run" says which coordinator holds it, and the queue skips it with that reason. The other way round, Test Lab writes the tickets its project runs hold to `held-by-projects.json` in the same folder, and the coordinator is told to read that file before it claims or tests any ticket. That direction is an instruction to the coordinator, not a lock.

**The coordinator and the runs.** Every ticket run is a Claude Code background session of its own, running the Achilles orchestrator. The coordinator is where you ask how the testing is going; it drives the loop through files in `.testlab/coordination/` in its own folder and never through a run's session:

- `sessions.json`: written by Test Lab. For every project: whether auto pick-up is on, what the project's permissions let Test Lab post without approval, the last Jira error and its kind (sign-in, address, not reachable), the folders that wait for your OK, and each ticket's state, verdict, why its draft waits and what its session needs. It is there before the coordinator is started and rewritten on every change and every 20-second look (`writtenAt`: an old time means Test Lab is closed), so the coordinator answers "how is it going" from it at any time, also before the first run. No session ids; the project's secrets are masked the way they are in a run's own output.
- `events/<n>-<kind>-<TICKET>.json`: one numbered file per thing worth telling you (a run needs you, a draft is ready, a run stopped before a result, something was posted without approval or could not be posted; a post you approved makes none). The coordinator waits for them with `node wait-events.js <after> <seconds>` and tells you in its panel. An event is written at once, also where the desktop notification first waits a minute for your answer. The newest 200 are kept.
- `run-requests/<TICKET>-<name>.json` with `{"ticket":"SHOP-101","action":"run"}` (or `"rerun"`): Test Lab starts that run in a session of its own, or queues it, and writes the outcome in plain words next to it as `<name>.result.json`. A request is an explicit ask, like a click on Run: a queued one starts when the project is free, also with auto pick-up off. It follows the project's rules: a ticket in a status the team said Test Lab never touches is refused; a ticket outside the pickup filter is tested but its result is never posted automatically (the draft waits for your approval, and the result says so); a ticket that was already tested needs `"rerun"`; and while a draft waits for your approval a rerun is refused unless the request says `"discardDraft": true`. A rerun asked for while another ticket runs leaves the waiting draft as it is, still approvable, until the new run really starts. Every draft a new run or a new verdict sets aside is kept with the ticket (the last six, newest first, with your edits): **Bring this draft back** restores one; what the ticket has already is listed when you post it and left out unless you tick it. A request is handled once: it is moved to `done/` before anything is done for it, and one that cannot be moved is refused, with a notification. A request for a ticket Jira does not have is answered "Jira has no ticket <KEY>".
- `jira-requests/<TICKET>-<name>.json`: a comment, a status move, or a comment and the move that follows it, that you want the coordinator to have posted. It never writes to Jira itself. What it asks for becomes a draft of its own on the ticket and goes the way every draft goes: after your click on exactly what you saw, or at once where **Post comments on tickets** and **Move tickets** are on and no check finds anything. It always waits for you when the move goes to a Done status or to one this project does not move a tested ticket to, when only one of the two permissions is on, when the ticket is outside the pickup filter, when a run of the ticket is going on or its draft waits, when a file was not marked as looked at (`<file>.reviewed.json`), when the comment has a warning, and after 20 that went out without a click in an hour. The comment goes first, and the ticket moves only once the comment and its files are there. A request works once, is not taken when older than a day or when the ticket's status changed since, and never touches a ticket in a never-touch status. The bytes that were checked are the bytes that go. When Jira gave no answer, your next click first looks for up to 45 seconds whether the comment, file or move arrived. The outcome is written next to the file as `<name>.result.json`.
- **Who may ask.** Any program running as you can write such a file, so to go out without a click it needs two things. It carries a proof: a random value Test Lab gives the coordinator in its start message (Test Lab keeps only its hash). And the coordinator's own conversation, as Claude Code records it, shows it writing exactly this request with its Write tool, to this file, in the last 15 minutes; so a proof somebody read elsewhere opens nothing, and a request works once. Anything else waits for your click with the reason, whatever is switched on: a request from a coordinator you started yourself, one that a command, a script or an expert wrote, one that was changed afterwards. Runs are also refused when they read, write or name that folder or the record of the coordinator's session, or go through a folder above them, in a command too. The limit: a program with your rights that forges Claude Code's own record of that conversation is not stopped. If that matters to you, leave the two permissions off: then every request waits for your click.
- **One phone, one holder.** Runs and the coordinator share `device-leases.json` in the same folder, one entry per phone (udid). Test Lab takes a phone before a run uses it, and refuses the run's device commands while somebody else has it; a command that only may use a phone (WebdriverIO, a script that mentions adb) is no reason to refuse where neither the project nor the ticket has to do with phones; the coordinator uses `node device-lease.cjs take|beat|release|hold|status` (its rules are in `phone-rules.txt`). A lease ends after 10 minutes without a heartbeat, and a file that cannot be read counts as in use. A heartbeat that lies in the future (the computer's clock was set back) counts for 10 minutes from when it was first seen. When a run lets a phone go, the coordinator gets an event (`device-released`). A run that waits for your answer for 10 minutes without a command that uses the phone lets it go; one at a permission prompt keeps it. On macOS and Linux a run also gets an `adb` of its own, first on its PATH, that goes on to the real one only for a phone the run has, and what a run left running in the background is stopped when it ends. On Windows its commands are read and refused by their text only. Not covered anywhere: an Appium server that was already running, and an adb called by its full path from inside a program. A command that takes longer than 10 minutes while Test Lab is closed can lose its phone.
- A run that needs you is answered by you, in **Sessions**: that session's own terminal. The coordinator does not attach to, message, stop or resume a run's session, and it cannot change the auto pick-up switch or a project's permissions.

**What a run reads, and what the guard does not see.** With Claude Code's file tools (Read, Glob, Grep) a run reads the project, the code folders it is given, its plugins and its own session's saved output without a question. Anything else asks you, and the run waits for the answer. A run that works without you (default or autonomous) also reads, without asking:
- what was made or written in the system's temp folders since its session began, by your user: `/tmp` and `$TMPDIR` on macOS and Linux, `%TEMP%` on Windows. Test Lab goes by the time and the owner, so a file another program of yours makes or changes there meanwhile counts too, if the run knows its name. Older files (also in a folder that was moved there since), other users' files and the output of other Claude Code sessions still ask. On Windows the owner is not looked at, because that folder is your user's own;
- installed packages: `node_modules` folders above the project and around Achilles, and Achilles itself where you installed it in Claude Code too;
- the browsers Playwright downloaded, but not the browser profiles beside them.

A link is judged by where it leads. A supervised run asks for all of these.

**Commands are different.** The guard looks at a Bash command only for publishing (and, with your team's rules, for what is never used and for call budgets). It does not look at which files a command reads or writes: `cat` on a file outside the project is not stopped by it. There, only Claude Code's own permission mode decides: supervised asks, the default lets Claude Code judge, and autonomous allows commands. The same goes for where files are written: apart from Test Lab's own files, that is Claude Code's permission mode, not the guard. Nor does it see a program or an argument that a command hides altogether: in a variable set earlier, in a script or another program, in a file. It reads a variable the same command sets to a plain text, and refuses a program in a variable it cannot read only when the words after it publish (`$X push`, `$X pr create`). So the guard keeps a run from wandering; it is not a wall around it. Do not run tickets you do not trust on a computer whose files they must not see.

**What a run's session may do.** It is started with `--permission-mode` from the project's autonomy (supervised: `manual`; default: `auto`; autonomous: `acceptEdits` with allow rules; never bypass), with a settings file of its own and a guard that runs before each tool call: `git push`, package publishing and Jira or GitHub writes are refused, Test Lab's own files are not edited, and a read outside the run's folders asks you first (above). The project's accounts reach its commands only through the session's environment. Code folders a pre-merge run reads are passed with `--add-dir`, and Claude Code refuses a start with a folder it does not trust: Test Lab checks first, starts nothing, names the folder on the ticket and offers **Run without that folder**; it never records trust for such a folder itself. The spending limit applies to each start or continuation, as an **estimate** from the session's transcript, watched while Test Lab is open (with "No limit" and an API key it is $100); over it the session is stopped and can be continued with the same amount again. A run is stopped after 3 hours of work done while Test Lab is open; the time is kept with the run across restarts of Test Lab. Both stops are said as a limit, with the amount, on the ticket and on its session. A run that never started says "Did not start" with the reason; a code folder of the project that does not exist, or that Claude Code does not trust and you ran without, is named on the ticket and not given to the session. A session whose turn ended without a usable result is flagged after a minute ("open its session to see why"). What a session leaves in its run folder is masked when the run ends, however it ends: every text-like file, judged by its content, with binaries left alone. Sessions keep running when Test Lab quits (the quit question says so) and are picked up again at its next start; a finished session is stopped when its verdict is read, and **Continue to talk to it** reopens it.


Where it is kept: `coordinator-settings.json` in Test Lab's data folder (`keepRunning`, `stoppedByUser`, optional `folder`; for an attached session also what it was last asked), next to `coordinator.json` (which session is the coordinator). Held tickets, proposals, events and run requests are not there but in `.testlab/coordination/` in the coordinator's folder; a request that was handled is kept in its `done/` folder with every project's secrets masked.

**Status.** The pill in the header and in the panel's head says how the coordinator is: `● coordinator running` (up; idle or working), `● coordinator: 1 question` (its own session says it is blocked, or it asked a question nobody has answered; a run that needs you shows on its ticket and under Sessions instead), `○ coordinator starting`, `○ coordinator stopped`, and `△ coordinator …` with what is wrong: a start that failed (with Claude Code's reason), and for an attached session that watches tickets itself `watcher not running` or `not polling` (Jira last polled over 45 minutes ago). With no coordinator session there is no pill. Whether the session is up comes from `claude agents --json`.

**The panel and Sessions.** The coordinator's panel is a column beside the page from 1200 px of window width (the page reflows; nothing is under it), and lies over the right of the page below that. Every page lays out beside the docked panel, the setup pages included; Settings covers it. Whether it is open and how wide is remembered; once there is a coordinator it opens by itself in a window of 1200 px or wider, without taking the keyboard. In a narrower window it waits until you ask for it, and gives way when you go to a ticket or a session. A session's terminal takes the keyboard when it opens, and every key is the session's, Esc included: **Ctrl+]** goes back to the list. When a terminal ends (Ctrl+C in it, or `claude attach` failed) the page shows Claude Code's last line and **Open terminal again**; the session itself goes on. A paste can be up to 4,000,000 characters and is written in pieces: one over that is not sent and the line above the terminal says so, a second paste waits behind the first, and one still being written when you leave the terminal is finished in the background. One that quitting Test Lab cut is said when that terminal is next opened. When a project has secrets, both terminals say that their output is live: Test Lab masks known secrets as the output arrives, also when one arrives in pieces or with colour codes in between (the first piece may show, the rest is masked), but a secret a program draws out of order or over several lines can still show.

**Console.** Opening it sends nothing. Everything typed in it goes to the session, app shortcuts included, and the panel stays open on Esc while the terminal has the keyboard (Esc and Ctrl+C interrupt the loop, as they do in a terminal). Closing the panel, or opening the console in its own window, leaves the session running. The command is fixed in the main process; the window can only send keystrokes to it. There is no "yes" button outside the console on purpose: a yes pressed late would approve whatever the loop is asking by then.

**Start, stop, restart.** Stop is `claude stop <id>`: the conversation is kept, a ticket stage in flight stays claimed, and Test Lab does not start the coordinator again until you do. Restart stops the session Test Lab started and continues it with its conversation, on the installed version, with a new proof for what it asks for. A session you attached is restarted with `claude respawn <id>` and gets no message. Start continues the loop's stopped session when there is one (`claude --bg --resume <session> "<its instructions>"`), and only otherwise starts a new one (`claude --bg --plugin-dir <its handbook> --name "QA Loop" --permission-mode auto "<its instructions>"`, with `--add-dir` only for a project folder outside its folder). The permission mode is `auto`, which is what Test Lab's start has always used; a continued session keeps the options it was started with. It refuses when the loop is already running, when another loop-like session exists in, above or inside the folder, or when Claude Code's session list cannot be read, since two loops would claim and post twice. Test Lab remembers which session is the loop (`coordinator.json` in its data folder), and otherwise looks for a stopped session named like the loop in the folder, so that a stopped loop is continued and not doubled. The app asks Claude Code for its session list every 20 seconds while it is open. Right after a stop Claude Code can still count the session as running and open a copy instead of continuing it: Test Lab stops that copy (only that one), waits, and tries again a few times; if it stays that way it says so and starts nothing else.

**Console limits.** The terminal uses `node-pty`, which ships ready-made for macOS and Windows; on Linux it is compiled at install and needs build tools. Only macOS has been run. The console and every session's terminal are `claude attach`, part of the Claude Code background sessions Test Lab needs (2.1.326 or newer).

## Notifications

Test Lab tells you, once per event, when a run has waited a minute for your answer, when the coordinator has (its own notification: both come when both wait), a draft (or a bug the coordinator proposed) is ready for your approval, a run did not finish, posting to Jira or GitHub failed, the coordinator stopped or needs your OK, and when Achilles was updated. Clicking a notification opens that ticket in Projects, the session of a run that needs you, or the console for the coordinator. Each kind can be switched off in Settings → Notifications (all are on by default; kept in `notifications.json` in Test Lab's data folder).

macOS decides whether an app may notify and does not tell the app. "send a test notification" in Settings shows what macOS did with one: taken (if you still saw nothing, notifications for Test Lab are off or a Focus mode is on), refused, or no answer. "open System Settings → Notifications → Test Lab" opens that pane.

In development the app runs from Electron's own bundle, which `scripts/dev-name.js` (run at install and before `npm start`) renames to "Test Lab" and gives its own bundle id, `com.civitas-cerebrum.testlab.dev`, re-signing it ad hoc so its signature covers the change. macOS then lists, asks about and remembers notifications for Test Lab itself instead of the shared `com.github.Electron`. Anything that knew the app by its old id needs it again: macOS asks once for notification permission, and a tool that was given access to the app by bundle id (computer use, for example) needs that access again for `com.civitas-cerebrum.testlab.dev`. The window checks' headless clone of the bundle gets yet another id, `com.civitas-cerebrum.testlab.windowcheck`, so a test run never registers as your Test Lab, and its notifications are recorded, never shown.

## Configuration

**Keys** (press `?` in the app for this list). `/` find a ticket · `j`/`k` or `↓`/`↑` next / previous ticket · `1`–`6` ticket tabs · `s` Sessions · `Ctrl+]` leave a session's terminal for the list · `←`/`→`, `Home`/`End` move in the tab row · `r` go to the run button, `Enter` presses it · `c` the coordinator (again: its console) · `,` Settings · `Esc` close or clear · `?` these shortcuts

**Settings for an attached loop.** When a QA pipeline is set up on this computer, **Settings** (the gear in the header, or `,`) also shows its groups. They edit the files the QA workflow already reads; Test Lab keeps no copy of its own. **Settings → Coordinator** is where a Claude Code session you started yourself is attached as the coordinator (it lists the sessions in, above or inside the project's folders) and where **Keep running** is switched; an attached session keeps its own instructions and is never stopped, restarted or continued by Test Lab without your yes.

| Section | File |
| --- | --- |
| Role, test-automation checkout, Atlassian email | `~/.config/<pipeline>/env` |
| Atlassian API token | the file `JIRA_API_TOKEN_FILE` names (default `~/.config/<pipeline>/jira-token`) |
| Shared test environment accounts and service keys | `.env.<environment>` in the checkout |
| Local environment | `.env` in the checkout |

Only the keys you change are rewritten; every other line and comment stays as it was, and the files end up readable by you alone (mode 600). An empty field means "keep what is saved". Saved secrets are never sent back to the window: a secret field shows only whether something is saved. The app refuses to display or open `.env*` and token files.

**File → Project setup…** in the menu bar opens the three-step setup of the active project (or a new one). The older six-step wizard for an attached loop is no longer offered; installing the loop's plugins stays `node scripts/onboard.mjs` in its checkout.

**Where Test Lab keeps its data.** Projects (`projects.json`), the encrypted vault (`vault.json`), per-project state and run logs (`projects/`), downloaded Achilles releases (`achilles/`) and the Jira title cache live in the app's user-data folder. No secret is stored in `projects.json`. Beside each of the data files is its last good copy (`….bak`). A file that is damaged or cannot be read is never written over: it is kept as `….broken-<date>`, the copy takes its place, and you are told. After that nothing starts or is posted by itself until you press **Go on with what is here**; without a good copy Test Lab says what it no longer knows, once, and keeps the damaged copy too (for the list of projects the setup page says it, and names the file). A save is on the disk itself before it replaces the last one, the file first and its copy after it, so a power cut can cost the last save, not both. A file that cannot even be moved is left alone, and its project waits until it can be read.

## Advanced: plugins and checks

A team with its own way of testing can plug it in per project, without changing Test Lab: **Settings → Project → Advanced: plugins and checks**. Everything is optional and off until you fill it in; a project that uses none of it runs exactly as before. The rules are kept in the project file (`projects.json`), so they hold no secrets. What you save or confirm in Settings is also sealed with this computer's keychain: when the rules in the file are not the ones you gave, or were never confirmed in this Test Lab, **no run starts and nothing is posted** in that project until you have looked at the difference in Settings and said that it is yours, or gone back.

The examples are about a fictional web shop: tickets `SHOP-…`, repository `example-shop/web`.

**Commands of your own** (3, 4 and 5) are given as a program and its arguments, one on each line. Test Lab starts the program itself, never through a shell, in the project folder unless you name another, stops it after its time limit, and masks and shortens what it prints. A list or text that is longer than its limit is refused with that limit and not saved. A `{value}` stands as an argument of its own script, never in program code on the line (`node -e`, `python3 -c`, `sh -c`) and never as the name of what is started. A command answers with its exit code. Exit code 0 is yes when it prints nothing or plain words; once there is a `{` or `[` in what it prints, that has to be one JSON object and nothing else, with only the fields named below. An answer that cannot be read is not a yes: the thing it guards waits. Nothing runs before you have looked at the exact command and confirmed it; another program, argument or folder asks again. A change *inside* a script does not ask again, and a run can write in the project folder: keep a script you rely on outside it. While a command is missing, unconfirmed or too slow, nothing it guards happens: no run starts, nothing is posted, no ticket is moved.

**1. Plugins and your own settings.** Folders of Claude Code plugins that every run loads beside Achilles. A folder that is not a plugin keeps tickets waiting, with the reason. *Also load my own Claude Code settings* is off, so that runs behave the same on every computer.
> `/Users/sam/qa/shop-plugin`, a folder with `.claude-plugin/plugin.json`, gives each run the team's skill for making test orders.

**2. Rules file.** A path in the project, or an `https://` address, whose text (the first 20,000 characters) every run is given at its start. An address is fetched by Test Lab, not by Claude, never follows a redirect to another host, and a copy at most 24 hours old stands in when it does not answer. No rules, no run.
> `docs/qa-rules.md`: "Test with the customer *Robin Example*. Prices are shown with VAT."

**3. Check before posting.** Your command is asked about each thing a draft would send: `{kind}` is `jira-comment`, `jira-issue`, `attachment`, `pr-body` or `transition`, and `{file}` holds its text or is the file (for a bug and for a new pull request: the title, an empty line, the text). Also available: `{key}` `{type}` `{from}` `{to}` `{run}`. All are asked before the first is sent, so one "no" means nothing of the draft is sent. Exit code 0 is yes. Or it prints JSON: `{"ok": false, "problems": ["…"]}`, `{"post": "/full/path"}` to send another text or file instead (you see what changed), `{"transition": "Tested"}` to choose between the stage's own two statuses, or `{"hold": "why"}` to have a person look first.

The check can stop, hold or change what would go; a yes from it never sends what **Settings → Permissions** or Test Lab's own checks keep waiting. What it changed is looked through again for doubts and secrets, a move it adds (or the pass move for a run that did not pass) waits for you, and a draft that waited before still waits when the check took the cause away. When you press Post, the check is asked about whatever changed since its last yes; what it changes then, or a new reason to look first, is shown before anything goes, and the next press sends it. A check that writes into the very file it was given stops the draft: name another file in `post`.
> `node`, `/Users/sam/qa/check-post.js`, `{kind}`, `{file}`. The script ends with code 1 and prints `The build number is missing`; the draft of SHOP-101 stays in Test Lab with that line and a *Check again* button.

**4. Proof before the move.** Runs before a passed ticket is moved. Exit code 0 is yes; it may print `{"ok": false, "reason": "…"}` too. On "no" the comment is sent, the ticket stays, and the ticket says why; *Retry* asks again.
> `node`, `/Users/sam/qa/prove-done.js`, `{key}`. It looks for a receipt of SHOP-101; without one: `not moved: the team's proof said no (code 3): No receipt for SHOP-101`.

**5. When a run may start.** A command (0 is yes; code 75 or `{"defer": 600, "reason": "…"}` is "later"; any other code or `{"ok": false}` is no), quiet hours, and accounts, ids and hosts that are never used. They hold for ▶, for continuing and for what the coordinator asks too, not for a finished ticket whose session you reopen to talk: that starts at once, with today's never-use list. After the check, Test Lab looks again whether the ticket, the project and the quiet hours still are as they were. When quiet hours are shortened or removed, what waited for them goes on. A ticket told "later" waits in the queue with the reason and is asked about again by itself. Test Lab does **one run at a time**; that is fixed and has no setting.
> Quiet hours Monday to Friday, 22:00 to 06:00, while the nightly import runs. Never use the host `pay.example.com`.

*Never use* is an instruction to every run, and Test Lab refuses a command or page fetch that names one. It cannot see what a test types into a page, reads from a file or opens in its own browser.

**6. Call budgets.** How often runs may call something another party pays for or limits. An instruction; with a host, commands such as `curl` that name it are also counted, and refused once the budget is used. A loop in one command counts once, and calls made by tests, scripts or a browser are not seen.
> *payment sandbox*, 20 calls per hour, host `sandbox.pay.example.com`.

**7. Publishing.** A run can never push or open a pull request itself. What you list here it may ask Test Lab for, and Test Lab then does it **without asking you**, with your own `git` (2.31 or newer) and `gh` sign-in, and notes it on the ticket and in the log. It goes by the list as it is at the moment the push or the pull request goes out: what is not on it then is refused at once, and not done later either. One that was cut off, by quitting for example, is noted as one that may have gone through. Never the main branch, tags, releases, packages, a forced push or a deletion. This does not depend on the switches under Permissions; the title and text of a pull request are looked through for secrets and local paths, and refused when they have one. The project's own git hooks and git settings do not take part, so a pre-push hook of yours does not run.
> Push `qa/*` to `origin` of `example-shop/web`, and open pull requests there: the run for SHOP-101 puts its new test on `qa/shop-101`.

**8. Allow without asking.** Claude Code permission rules, each with your reason, for runs that work without you. A rule is trusted as it is written: Test Lab does not look at what the script or tool behind it does. With `:*` at the end ("and whatever follows") it takes `npm`, `pnpm` or `yarn run <script>`, `npx playwright test`, and a script of the project by its path; any other program only as one exact command. A path begins with the plain name of a folder (`tests/**`). A tool of an MCP server is given by its full name, and may write. Rules that would let a run push, publish or write outside the project are refused. *Show the log* lists each call such a rule let through and everything published, and shows you the file. A call is noted when Claude Code is about to make it.
> `Bash(npm run test:*)`, because "only runs our own specs".

**9. Achilles version.** The newest one, the one that came with Test Lab, or always the same one. A chosen version is fetched and verified before the first run that needs it. One made for other libraries than your Test Lab carries cannot be used.
> *Always this version*, `0.3.1`, until the team has tried the next.

**10. Daily report.** One Markdown file a day in a folder of yours: tested, posted, bugs, waiting for approval, stopped by a limit or a check, had to wait, published, and the estimated cost. It is written only while Test Lab is open; missed days are written at the next start, seven at most. There is **no e-mail**: it is a file; mail it with your own tools.
> 18:00, `/Users/sam/reports` gives `test-lab-report-web-shop-2026-03-02.md`.

**11. Which tickets, and which you sign off.** The pickup query (Settings → Project) is your own JQL and may use `OR`; the statuses and label Test Lab must never touch are kept around all of it. *Sign off only when I am the …* moves a passed ticket only when that Jira field names you. Others get their comment and stay, and the draft says so before you post.
> `status = "In test" OR Tester = currentUser() OR reporter = currentUser()`, and *sign off only when I am the* **Tester**.

**The coordinator** is told which rules a project has, which ticket waits and why, and what was stopped or published. It is told not to change them, and nothing it can ask of Test Lab changes them. Unlike a run, it is your own Claude Code session without Test Lab's guard, so Test Lab does not keep it from editing files on this computer. Writing into Test Lab's files gives it nothing here, though: a command it confirms that way does not run, and rules it changes stop the project until you have looked. The seal is for these rules, your yes to a command and the four permissions; the rest of a project's settings and the auto pick-up switch are not sealed. The publishing list is not for its use.

The same rules in the project file (Settings writes this for you; rules you write there yourself are asked about once):

```json
{
  "plugins": { "dirs": ["/Users/sam/qa/shop-plugin"], "ownSettings": false },
  "rules": { "source": "docs/qa-rules.md" },
  "gate": { "argv": ["node", "/Users/sam/qa/check-post.js", "{kind}", "{file}"], "timeoutSec": 60 },
  "moveProof": { "argv": ["node", "/Users/sam/qa/prove-done.js", "{key}"], "timeoutSec": 60 },
  "admission": {
    "command": { "argv": ["node", "/Users/sam/qa/may-run.js", "{key}"], "timeoutSec": 30, "deferCode": 75 },
    "blackouts": [{ "days": ["mon", "tue", "wed", "thu", "fri"], "from": "22:00", "to": "06:00" }],
    "never": { "accounts": ["robin-live"], "ids": [], "hosts": ["pay.example.com"] }
  },
  "budgets": [{ "name": "payment sandbox", "limit": 20, "per": "hour", "host": "sandbox.pay.example.com" }],
  "publish": { "push": [{ "remote": "origin", "repo": "example-shop/web", "branch": "qa/*" }], "pr": [{ "repo": "example-shop/web" }] },
  "allow": [{ "rule": "Bash(npm run test:*)", "reason": "only runs our own specs" }],
  "achilles": { "follow": "pin", "version": "0.3.1" },
  "report": { "at": "18:00", "dir": "/Users/sam/reports" },
  "signoff": { "onlyWhenIAm": "customfield_10060" }
}
```

## Development

```bash
npm install          # on macOS also renames the dev Electron bundle to "Test Lab.app", so the Dock and menu bar say Test Lab
npm start            # run the app
npm test             # logic tests (tests/product.test.js, tests/sessions.test.js, tests/usability.test.js, tests/onboarding.test.js)
npm run test:window  # drives the real window against a stand-in Jira and a stand-in Claude Code (`tests/fake-claude-tui.js`)
npm run index        # what the loop reader sees, without the window
```

The window checks run headless: the window is never shown and takes no focus, and on macOS the app is not a Dock or ⌘Tab app (it starts from a clone of the Electron bundle marked `LSUIElement`); screenshots still go to the `shots` folder. Set `TEST_LAB_SHOW_WINDOW=1` to watch a run (the window then opens behind your own, without focus). Headless mode is verified on macOS only.

**The website's pictures** (`site/img`) are made from the app itself, with fictional data: `node tests/window.js pictures pictures-setup` writes `site-<name>.png` into the `shots` folder, and `cwebp -q 82 -resize 1600 0 site-<name>.png -o site/img/<name>.webp` turns each into the file the site uses (`pictures` needs `ffmpeg` for the picture of a video; `site-og.png` becomes `site/img/og.jpg` as a JPEG of the same size). In these pictures the temporary project folder is shown as `~/work/web-shop`, the setup's readiness line shows what a computer with Claude Code says, and the coordinator's terminal shows an example exchange. These two steps are not checks and run only when named. The terminals in the pictures show the stand-in Claude Code with example text.

`bin/test-lab.js` is the `test-lab` command the npm package installs: it downloads Electron on first run if npm skipped Electron's install script (newer npm versions skip install scripts by default), then starts the app. `src/pkgdir.js` finds dependencies whether they sit in the app's own `node_modules` or, after an npm install, in a parent one.

Build installers with electron-builder:

```bash
npm run pack         # unpacked app for this OS, in dist/
npm run dist         # installer for this OS (macOS: a drag-to-Applications .dmg and a .zip, in dist/)
npm run dist:all     # macOS, Windows and Linux targets
```

**Releases.** Electron stays a dev dependency in the repository (electron-builder requires it); `npm run prepare:npm` makes it a regular dependency just before `npm publish`, since the npm package launches the app with it. Publishing a GitHub release runs `.github/workflows/publish.yml`: the tag (`v1.2.3`) becomes the version, the package goes to npm as `@civitas-cerebrum/test-lab` (with provenance), and the macOS `.dmg` and `.zip` are built on an Apple silicon runner and attached to the release.

Only the macOS build has been run. The macOS app is ad-hoc signed, not signed with an Apple Developer ID or notarized, so the first launch needs right-click → Open.

**Environment variables for development and tests.** Most are honoured only when the app is not packaged.

| Variable | Effect |
|---|---|
| `TEST_LAB_USERDATA` | Use this folder as the app's data folder (unpackaged only). Only one Test Lab runs per data folder: a second launch brings the first one's window to the front and quits. A launch that sets any other `TEST_LAB_` test variable without this one does not start (exit code 3), and neither does the window checks' copy of the app, so a test run never works on your own data. |
| `TEST_LAB_SESSION_POLL_MS` | How often run sessions are looked at, in ms (unpackaged only; the window checks use 250). |
| `TEST_LAB_STALL_MS`, `TEST_LAB_MAX_WORK_MS`, `TEST_LAB_NEED_DELAY_MS` | For checks (unpackaged only): how long a turn that ended without a result sits before it is flagged (default 60000), how long a run may work (default 3 hours), and how long a waiting run waits before its notification (default 60000). |
| `TEST_LAB_ADB`, `TEST_LAB_AGAIN_MS`, `TEST_LAB_PHONE_GRACE_MS` | For checks (unpackaged only): a stand-in for adb, how soon a ticket that waits for a phone or the network is tried again, and how long a phone that is off adb is given to come back, in ms. |
| `TEST_LAB_FAKE_STEP_MS` | How long the stand-in Claude Code (`tests/fake-claude-tui.js`) takes per step of a run, in ms. |
| `TEST_LAB_CLAUDE_LOG` | The stand-in Claude Code writes every call it gets to this file, one JSON line each. |
| `TEST_LAB_AUTO_COORDINATOR=0` | With `TEST_LAB_HARNESS` and a stand-in `TEST_LAB_CLAUDE_BIN`: start no coordinator by itself. |
| `TEST_LAB_JIRA_BASE` | Send Jira requests to this base URL, for example `tests/jira-stub.js` (unpackaged only). |
| `TEST_LAB_GITHUB_BASE` | Send pull-request comments to this GitHub API base. |
| `TEST_LAB_NPM_REGISTRY` | Ask this registry for Achilles updates (unpackaged only). |
| `TEST_LAB_CLAUDE_BIN` | Use this `claude` binary. |
| `TEST_LAB_LETS_CODE_BIN` | Use this `lets-code` binary for the message the auto pick-up switch sends an attached session. |
| `TEST_LAB_HARNESS` | Load this script with the window, to drive it (unpackaged only). |
| `TEST_LAB_PIPELINE_NAME` | The name of the terminal QA pipeline the loop views look for. |
| `TEST_LAB_WORKSPACE` | The checkout the loop views read. |
| `TEST_LAB_COORDINATOR_JOB` | Treat this Claude Code job as the loop's coordinator (unpackaged only). |
| `TEST_LAB_SESSIONS_HOME` | Read Claude Code's background sessions from this folder instead of the home folder (unpackaged only). |
| `TEST_LAB_BIN_DRY`, `TEST_LAB_ELECTRON_DIR`, `TEST_LAB_PTY_DIR` | Product checks: `bin/test-lab.js` runs its setup step (app name and id, terminal helper) on these stand-in folders and stops before starting Electron. |
| `TEST_LAB_NOTIFY_FAIL` | Window checks: the recorded notifications report this refusal instead of being taken. |
| `TEST_LAB_HEALTH_MS` | Check the coordinator this often instead of every 20 seconds (unpackaged only; the window checks). |

Window checks never start a real coordinator. With `TEST_LAB_HARNESS` set, Test Lab starts one only when `TEST_LAB_CLAUDE_BIN` names a stand-in: `tests/fake-claude-tui.js` keeps its sessions in `TEST_LAB_SESSIONS_HOME` and logs each call to `TEST_LAB_CLAUDE_LOG`, and `tests/fake-lets-code.js` logs relayed messages to `TEST_LAB_LETS_CODE_LOG`. `TEST_LAB_CLAUDE_CONFIG` stands in for `~/.claude.json` (unpackaged only): the stand-in refuses `--bg` in or with an untrusted folder, refuses every start while a `refuse-trust` file is in its sessions folder, and fails a start with the text of a `fail-start` file in its sessions folder.

The website lives in [`site/`](site/) and is published to GitHub Pages by [`.github/workflows/pages.yml`](.github/workflows/pages.yml) on every push to `main` that changes it.

With Claude Code, a contributor-only hook (`.claude/hooks/release-guard.mjs`) asks before anything is released. It only loads when Claude Code is started in the repository's root folder, not in a subfolder.

## License

Not decided yet: `package.json` marks the package `UNLICENSED`. Test Lab is powered by Claude and built on the Claude Agent SDK and [Achilles](https://github.com/civitas-cerebrum/achilles). Third-party licences: [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md) (`node scripts/notices.js` regenerates it).
