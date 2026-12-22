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

Test Lab is a desktop app for autonomous, agentic QA. It picks up the tickets your team marks ready for testing, has Claude drive the [Achilles](https://github.com/civitas-cerebrum/achilles) testing method against your application, and hands you a verdict with test scenarios, screenshots, videos and a drafted Jira comment. Nothing reaches Jira until you approve it.

**Website:** https://civitas-cerebrum.github.io/test-lab/ · **Download:** [Releases](https://github.com/civitas-cerebrum/test-lab/releases) (macOS `.dmg`) · **Or:** `npx @civitas-cerebrum/test-lab`

![The projects board: SHOP-101 passed and its drafted comment, attachment and status move wait for approval](site/img/board-draft.webp)

*The projects board with a demo project and fictional data.*

```text
SHOP-101  Checkout with a saved card                      ready for approval
          TEST LAB   Started the run with the ticket, environments and accounts.
          AGENT      Handing SHOP-101 to the Achilles orchestrator.
          ASKS YOU   May it run: npx playwright test checkout?          [allow]
          HAND-BACK  Achilles hand-back: DONE
          VERDICT    pass · 1 attachment · move to "Tested"
          WAITING    approve and send to SHOP-101
```

*An illustration of a run's activity; real runs vary.*

## Contents

- [What it is](#what-it-is)
- [Features](#features)
- [How it works](#how-it-works)
- [Quick start](#quick-start)
- [Onboarding: the workflow builder](#onboarding-the-workflow-builder)
- [The board](#the-board)
- [Safety](#safety)
- [Attach to an existing QA loop](#attach-to-an-existing-qa-loop)
- [Notifications](#notifications)
- [Configuration](#configuration)
- [Development](#development)
- [License](#license)

## What it is

Two things in one window:

- **Projects (the product mode).** Press `p` (or **◆ projects**). It brings the Achilles testing method, talks to Jira itself, and keeps its own state; the testing runs in Claude Code (2.1 or newer, signed in or with an API key). With **auto pick-up** on, it tests every ticket that matches the project's filter, one at a time, each in a Claude Code background session of its own, and holds everything it wants to post behind your approval (or posts by itself, if you chose that when you switched auto pick-up on). **Sessions** (`s`) lists those sessions; each one opens as its own terminal, where you answer it or talk to it. On a computer with no project yet, it opens by itself.
- **The loop views.** A ticket list with lanes, a ticket detail with scenarios, evidence, bugs, documents and posts, and a QA loop panel. They were built to follow an existing QA loop that runs in a Claude Code terminal and show what is in progress, queued and done. With no loop attached they read the active project's folder, so a ticket whose run left files under `.achilles/` or `docs/evidence/` can be opened here; the board's "scenarios and evidence" button does that.

Runs go through Claude Code on your computer (your Claude Code sign-in) or an Anthropic API key.

## Features

| | |
|---|---|
| **Watches Jira** | Polls the pickup query for every stage every 2 to 120 minutes and queues what is ready. "Turn the loop on" runs tickets one at a time; otherwise nothing runs until you press run. |
| **Tests like a QA team** | Each ticket goes to the Achilles orchestrator, which dispatches an inspector, an author, a reviewer and, per suspected defect, an independent reproducer. Tests land in your repository as plain Playwright. |
| **Evidence for every verdict** | Scenarios, step results from the Playwright trace, screenshots, videos and reports per ticket, in a built-in viewer, attachable to the Jira comment. |
| **One approval for everything** | The comment, the defects, the attachments, the status move and an optional pull-request comment wait in one draft you can edit. What you approve is exactly what is sent. |
| **Learns your workflow** | Setup reads your Jira project and repository and proposes statuses, issue types, stages, defect style and test data rules. You correct what is wrong. |
| **Stages** | Test planning, pre-merge testing on a pull-request preview or locally, the main test, confirming fixes, sign-off. Each stage has its own pickup, moves and permissions and carries what earlier stages found. |
| **Secrets stay local** | Passwords, tokens and secret properties live in the OS keychain, reach a run as environment variables, and are masked as `••••••` in everything Test Lab stores, shows or posts. |
| **Achilles stays current** | A newer Achilles is downloaded at launch, checked against the npm registry's checksum, and used for the next run. |
| **Conveniences** | ACTION NEEDED badges, JQL pickup query tested in place, saved filters as board tabs, custom properties for integrations, desktop notifications, keyboard shortcuts, a spending limit per ticket. |

## How it works

```text
 Jira ticket          Stage                 Claude Code + Achilles          Evidence                You
 ───────────          ─────                 ──────────────────────          ────────                ───
 status matches  ──▶  plan, pre-merge,  ──▶  delegate_qa → orchestrator  ──▶  verdict, comment,  ──▶  approve: Test Lab
 a stage's query      test, confirm,         inspector · author ·            defects in your         posts the comment,
 (never-touch and     sign-off; brief        reviewer · reproducer           format, screenshots,    files defects,
 skip label out)      with envs, accounts,   writes and runs Playwright      videos, reports         attaches evidence,
                      test data, history                                                             moves the ticket
```

1. **Pickup.** Every stage polls Jira with its own query. The main stage's query is built from the workflow you confirmed, or is your own JQL. Never-touch statuses and the skip label are excluded from every query.
2. **Brief.** The run gets the ticket, the stage's purpose (plan, pre-merge, test, confirm fixes, sign off, or your own instructions), the environments, test accounts by environment variable name, integration properties by name and description, earlier stages' verdicts and defects, and how your team works.
3. **Testing.** Claude calls the Achilles orchestrator once through `delegate_qa`, answers its questions from the brief or asks you, and writes a verdict file: pass, fail or blocked, a summary, the comment, defects and the evidence worth attaching.
4. **Draft.** Test Lab masks secrets, checks the comment against your rules, vets attachments, and fingerprints everything one approval would send.
5. **Post.** After you approve (or at once, if you chose automatic posting) Test Lab re-reads the ticket, checks the never-touch rules again, and posts. Only Test Lab writes to Jira or GitHub.

## Quick start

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

The workflow builder opens by itself. Run one ticket from the board, read the draft, approve it, then turn the loop on.

## Onboarding: the workflow builder

Seven short steps:

1. **Welcome** says what leaves the computer (see [Safety](#safety)).
2. **Claude.** Runs are driven by Claude Code. By default Test Lab uses **the Claude Code installed on this computer and its sign-in**, shared with your other Claude Code sessions (a QA loop running in a terminal included). The step shows the version and whether it is signed in; if not, run `claude auth login` in a terminal and press "check again". Test Lab never shows a sign-in of its own and never sees the account's e-mail. Alternatively choose **an API key**: Test Lab then uses the Claude Code runtime it ships with and the key, billed to the key's Claude Console organization. In Claude Code mode any `ANTHROPIC_API_KEY` in the environment is removed from runs, so the Claude Code sign-in is used, not the key.
3. **Jira**: site, e-mail and API token. Test Lab signs in and lists your projects.
4. **Workflow.** Test Lab reads the project's statuses (grouped by Jira's own category), issue types, people and recent tickets and proposes where tickets wait for a tester, which types to test, where a pass and a fail should move the ticket, and who is a tester or a developer. You correct what is wrong.
   - **Pickup query**: the Jira query (JQL) built from those choices is shown. "Write my own" turns it into a text box, "test the query" shows how many tickets match.
   - **Saved filters**: extra named queries that appear as tabs on the board. Their tickets are never picked up by themselves; you add them to the queue with "+ queue".
   - Both can also be edited, tested and saved in place under **Settings → Jira queries**.
5. **Application**: the project folder. Test Lab reads it for test tools, environment URLs and account variable names (never values), checks that Node.js, npm and git are present, and lets you name environments, test accounts and **custom properties** (platform API keys, hosts, tenant ids: each becomes an environment variable for every run and everything it starts; secret ones are kept in the keychain and the agent is told only their names and your descriptions), the model, a spending limit per ticket and whether the agent asks before running commands.
6. **How you work.** Your team's conventions, proposed from what Test Lab read in Jira and the repository. The run is told all of it, and Test Lab itself enforces what it posts and moves.
   - **Stages**: the main test plus any of test planning, pre-merge testing, confirming fixes and sign-off (or a custom stage with your own instructions). Each picks up its own statuses, has its own pass and fail moves and environment, and may send a comment, defects, the status move and a pull-request comment, each switchable.
   - **Pre-merge**: on a preview environment per pull request (an address pattern with `{number}` or `{branch}`), or on this computer from the code repositories, checked out in a new git worktree that never switches, resets or changes your own checkouts.
   - **Defects**: in the ticket comment, as a sub-task of the ticket (for example "Rework"), or as their own issue linked to the ticket, with labels, a format template, and evidence attached.
   - **Ticket moves**: statuses Test Lab never picks up, comments on or moves into, and a skip label that keeps any ticket out.
   - **Test data**: use what exists, create and clean up, create with a prefix and keep, or seed with the team's command.
   - **Credentials**: the test accounts from the Application step (keychain), the repository's own env files per environment, or somewhere you describe.
   - **Comments**: a word limit, a house style and an optional closing line. A draft over the limit, with a local file path, or mentioning a tool or AI (without a closing line that does) is flagged before you approve it, and never posted automatically.
   - **Pull-request comments**: pre-merge stages may comment on the GitHub pull request Jira links to the ticket, with a GitHub token kept in the keychain.
7. **Review** states in a few sentences what will happen.

## The board

The board lists tickets by state: needs you, ready for approval, running, queued, did not finish, posted. A ticket waiting for an answer or an approval shows a blinking sign and an **ACTION NEEDED** badge. For the chosen ticket you see the agent's activity live, answer its questions, allow or refuse a command, send it a message, stop it, and read the draft. **Approve and send** sends exactly what is in the draft (your edits included); until then nothing reaches Jira. "Turn the loop on" makes Test Lab check Jira on its own and run tickets one at a time. Saved filters appear as tabs.

The projects header shows the Achilles version in use and an **auto-update** switch.

**Achilles updates itself.** Each launch asks the npm registry for the latest `@civitas-cerebrum/achilles`. A newer release is downloaded, checked against the registry's checksum and used for the next run; a run in flight keeps the copy it started with. A release that needs other libraries than this Test Lab carries is not adopted (the header says a Test Lab update is needed). On any failure the copy that shipped with the app is used.

## Safety

**What leaves the computer**

| To | What |
|---|---|
| Claude (through Claude Code: your sign-in, or your API key) | Ticket text, what the agent reads while testing (files, pages, command output) and its own notes. With an API key, billed to the key's organization. If a command prints a secret, that output is sent too: the agent is told not to print them, and Test Lab masks known secrets in what it stores, shows and posts, but cannot recall what was already sent. |
| Your Jira site | Reads of the project and tickets. After approval (or at once, if you chose automatic posting): one comment, the defects filed the team's way, evidence attachments and one status move per ticket. |
| GitHub | Only when a stage may comment on pull requests and a GitHub token is saved: one comment per approved draft, on the pull request Jira links to the ticket. |
| registry.npmjs.org | At launch, one request for the latest Achilles version, and its download when newer. No project data. Switch off with "auto-update" in the projects header. |

**The approval gate.** Everything one approval sends (the comment, the defects, the attachments, the status move and the pull-request comment) is fingerprinted together. Approving checks the fingerprint: if the draft changed after you read it, nothing is posted. The draft is claimed in one step, so a second approval finds it taken and posts nothing. Right before posting Test Lab re-reads the ticket: if it is now in a never-touch status or carries the skip label, nothing is posted. A move is made only if it is one the stage may make. Attachments must be evidence files inside the project or the run's folder (at most ten, 25 MB each).

**Secrets.** Passwords, secret properties, the Jira token, the GitHub token and the Claude key are encrypted with the operating system's keychain and never shown again. They reach a run as environment variables, not in the prompt; any of them appearing in the agent's output is replaced with `••••••` before it is written to the run log, shown in the window or put in a draft.

**Publish refusal.** Commands that publish (git push in any spelling Test Lab recognises, GitHub CLI pull requests, issues, releases and API calls, package publishing, direct writes to Jira) are refused in both supervised and autonomous mode. Reading a pull request with the GitHub CLI is allowed, since that is how a pre-merge stage finds the change. This is a pattern check on the command line, not a sandbox: a determined script could still reach the network, so run Test Lab with credentials that cannot push to protected branches.

## Attach to an existing QA loop

The list, lanes, ticket detail and QA loop panel also read an existing QA loop run from a Claude Code terminal. Here Test Lab never writes under `.achilles/` and never posts to Jira or GitHub itself: posting stays the loop's job. It does two things beyond reading the loop's files:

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
| Bugs | `defect-confirmations/<KEY>/*.json`, plus the Rework a ticket's `writes` name and its `fixed` list |

Lanes are the pipeline's stages: 0 Pre-work, 1 Draft PR, 3-pr Fix on PR, 2 Trunk, 3-trunk Rework on trunk, 4 Sign-off. The lane of an upcoming item is a prediction from local files (marked `?`); the loop itself decides with live Jira and GitHub. Without Jira, ticket titles appear only when a run or brief on disk quotes them.

**Scenario steps.** Opening a scenario shows the steps of its latest run, read from the Playwright trace kept in the evidence bundle: all green checks, or the step it failed at with the error. Runs without a trace show the reported error only.

**Evidence count.** The evidence tab counts curated evidence: `docs/evidence`, `tests/e2e/evidence` bundles and each run's `evidence/` folder. Trace frames, mutation-test output and scratch files inside run folders are hidden until you press "include run working files".

### The QA loop panel

`✦ chat` (or `c`) opens the loop panel: the tickets in flight on top and, under them, the coordinator's console. Its width, in-flight area and banner can be resized by dragging (remembered; double-click resets).

**In flight** is read from disk, with no model involved: the coordinator session and what it says it is doing, and for every ticket in progress the workflow, the stage in hand, the plan with a mark per stage, the expert it is delegated to (inspector, author, reviewer, reproducer, doc-writer) with its task, and what the orchestrator will do next. The plan is the orchestrator's own free text (`resume.json`); a stage is tied to a verify-change step when its name starts with the step id (`7a`, `8b/8c`). Otherwise Test Lab shows the closest step with a `≈`, as a reading of the name.

**Running the loop without a terminal.**

| In the terminal | In Test Lab |
|---|---|
| Reading what the coordinator says and does | **activity** tab: the coordinator's conversation, and each expert's, read from the session transcript and kept up to date. "show commands" adds every command and its output. |
| Telling it what to do, answering its questions, saying yes to a held draft | **console** tab: the session's own terminal (`claude attach <id>`) inside the window. What you type there reaches the loop as you, exactly as in a terminal. |
| Noticing it stopped or is waiting | The status pill in the header, a banner in the panel, an ACTION NEEDED badge on the row, and a desktop notification when the loop goes down or starts waiting for you. |
| Starting, stopping, restarting | Buttons in the panel header, each behind a confirmation that shows the command. |

**The persistent coordinator (on by default).** Test Lab keeps one coordinator session running, so the console always has someone to work with, even when there is no ticket to test. At launch and on every 20-second check, if none is running, it continues the remembered coordinator with its conversation, and starts a new one only on a machine that has none. It acts only when two checks in a row agree, so a coordinator that is restarting, or Test Lab starting up again, is not mistaken for a missing one. The coordinator is a separate Claude Code background session: it keeps running when Test Lab quits or restarts, and Test Lab finds it again.

- **It is your own Claude Code.** It starts as `claude` on your account, so your user settings, `CLAUDE.md` files, memory, hooks and plugins apply. It runs in the folder that holds your projects: the highest folder below your home folder that has Claude Code memory or a `CLAUDE.md` and contains the checkout and every project's folder (else the folder they share). That way your project memory applies, and each project's own `CLAUDE.md` and skills apply when it works in that project. Project folders outside it are passed with `--add-dir`. To pin a folder, set `"folder"` in `coordinator-settings.json`; it is used only if it contains every project. Its instructions are in one place, `src/coordinator.js`.
- **Where it exchanges files with Test Lab.** The requests you send the coordinator, the status files it writes back, the bugs it proposes and the tickets each side holds live in `<the coordinator's folder>/.testlab/coordination/`, inside the folder it runs in, so it needs no `--add-dir`. The folder is created when first needed; in a git checkout it is excluded locally (`.git/info/exclude`, never a tracked `.gitignore`). Files from the old place (`coordination/` in Test Lab's data folder) are moved there once.
- **Claude Code must trust that folder.** Test Lab reads trust the way Claude Code does: a folder inside a git checkout counts only by the checkout root's own entry (a trusted folder above the checkout does not count), a plain folder by its own entry or one above it, and the home folder never. When it already trusts it, the coordinator starts with no question. When it does not, Test Lab asks in its own dialog (from the setup's Review step, the header line, Projects or the console): the folder, what trusting means (Claude Code sessions may read and act on files in it), Allow and Not now. On Allow, and only for that folder, Test Lab records your OK in Claude Code's settings as its trust prompt would: it keeps a copy of `~/.claude.json` in `claude-config-backups/` in Test Lab's data folder, sets only `projects[<folder>].hasTrustDialogAccepted`, writes the file atomically, reads it back, and starts over once from a fresh read if the file changed meanwhile. Settings it cannot read safely are left alone, with the reason shown. Not now changes nothing and keeps the ask in view. Both answers are kept with time and folder in `coordinator-settings.json` (`trustAllowed`, `trustNotNow`). Test Lab never records trust by itself and never for another folder. Before every start it checks the folder is trusted and does not try a start that would be refused. Claude Code has the last word: when it refuses a start as not trusted, Test Lab asks the same question for the folder it named (one the start needs) and does not retry by itself; Allow and "try again" are one real attempt each.
- **When a start fails, it says why.** The console and the pill show Claude Code's reason in plain words with the next step (sign in, install, trust a folder), and "try again" starts it at once instead of waiting.
- **What it is for**: the coordinator picks up no Jira ticket by itself and waits for you in the console. There you can do with it what you do in a Claude Code terminal:
  - delegate to subagents, including a developer and a separate live tester for changes to Achilles or Test Lab;
  - run or target web and device tests through the project's own scripts, on the pull request's build;
  - check and re-caption evidence videos;
  - discuss failures and defects;
  - improve the project's workflow conventions (its `CLAUDE.md`, skills and conventions documents) through the project's own change process (for example payment-regression's `factory-change`);
  - open pull requests only after a live test, and never merge one;
  - install a tested Test Lab update only when you say go, and never restart Test Lab while one of its project runs is in progress.

  It never writes to Jira or GitHub itself. It proposes bugs by writing them to `coordination/proposals/` in Test Lab's data folder, and Test Lab puts each one in its ticket's approval queue. The answer to each proposal is written next to it. The status reads `● coordinator ready`, not a warning.
- **One switch.** Tickets are picked up by Test Lab's **auto pick-up** (the header switch), never by a ticket watcher of the coordinator's own: Test Lab's coordinator has no such mode and Settings offers none. A session you started yourself and attached (Settings, Coordinator) is different: there the switch sends that session one message asking it to start or stop its own ticket watcher, and shows what it answers. Test Lab never stops or restarts an attached session by itself; the Stop and Restart buttons ask first, naming it ("My loop was not started by Test Lab. Stop it anyway?").
- **Off switch**: **keep running** in the console header. With it off, Test Lab starts the coordinator only when you press start. Stopping the coordinator from Test Lab also counts: it stays stopped until you start it again (or switch keep running off and on), and the status says `○ coordinator stopped`.
- **No double work.** A project run (the Projects view) does not start on a ticket the coordinator holds, meaning the QA pipeline's claim in `.achilles/pipeline/current.json`, or a ticket the coordinator lists as its own in `coordination/held-by-coordinator.json` (it is told to keep that list). "Run" says which coordinator holds it, and the queue skips it with that reason. The other way round, Test Lab writes the tickets its project runs hold to `coordination/held-by-projects.json` in its data folder, and the coordinator is told to read that file before it claims or tests any ticket. That direction is an instruction to the coordinator, not a lock.

**The coordinator and the runs.** Every ticket run is a Claude Code background session of its own, running the Achilles orchestrator. The coordinator is where you ask how the testing is going; it drives the loop through files in its `coordination/` folder and never through a run's session:

- `sessions.json`: written by Test Lab. For every project: whether auto pick-up is on, whether results are posted by themselves or wait for your approval, and each ticket's state, verdict and what its session needs. It is there before the coordinator is started and rewritten on every change, so the coordinator answers "how is it going" from it at any time, also before the first run. No session ids; the project's secrets are masked the way they are in a run's own output.
- `events/<n>-<kind>-<TICKET>.json`: one numbered file per thing worth telling you (a run needs you, a draft is ready, a run stopped before a result, results were posted). The coordinator waits for them with `node wait-events.js <after> <seconds>` and tells you in the console. An event is written at once, also where the desktop notification first waits a minute for your answer. The newest 200 are kept.
- `run-requests/<TICKET>-<name>.json` with `{"ticket":"SHOP-101","action":"run"}` (or `"rerun"`): Test Lab starts that run in a session of its own, or queues it, and writes the outcome in plain words next to it as `<name>.result.json`. A request is an explicit ask, like a click on Run: a queued one starts when the project is free, also with auto pick-up off. It follows the project's rules: a ticket in a status the team said Test Lab never touches is refused; a ticket outside the pickup filter is tested but its result is never posted automatically (the draft waits for your approval, and the result says so); a ticket that was already tested needs `"rerun"`; and while a draft waits for your approval a rerun is refused unless the request says `"discardDraft": true`. The draft a new run or a new verdict replaces is kept (one deep): the ticket says "The draft was replaced" and **Bring the earlier draft back** restores it.
- A run that needs you is answered by you, in **Sessions**: that session's own terminal. The coordinator does not attach to, message, stop or resume a run's session, and it cannot change the auto pick-up switch or a project's posting setting.

**What a run's session may do.** It is started with `--permission-mode` from the project's autonomy (supervised: `manual`; default: `auto`; autonomous: `acceptEdits` with allow rules; never bypass), with a settings file of its own and a guard that runs before each tool call: reading and writing stay inside the project's folders, `git push`, package publishing and Jira or GitHub writes are refused, and the project's accounts reach its commands only through the session's environment. Code folders a pre-merge run reads are passed with `--add-dir`, and Claude Code refuses a start with a folder it does not trust: Test Lab checks first, starts nothing, names the folder on the ticket and offers **Run without that folder**; it never records trust for such a folder itself. A spending limit applies as an **estimate** from the session's transcript (with an API key the limit is at most $100 per run); over it the session is stopped and can be continued. A run is stopped after 3 hours of work. Both stops are said as a limit, with the amount, on the ticket and on its session. A session whose turn ended without a usable result is flagged after a minute ("open its session to see why"). Sessions keep running when Test Lab quits and are picked up again at its next start; a finished session is stopped when its verdict is read, and **Continue to talk to it** reopens it.


Where it is kept: `coordinator-settings.json` in Test Lab's data folder (`keepRunning`, `stoppedByUser`, optional `folder`), next to `coordinator.json` (which session is the coordinator) and the `coordination/` folder (held tickets, proposals, relayed requests).

**Status.** `● coordinator ready` (up and waiting), `● loop watching` (an attached session that runs its own ticket watcher), `● loop working`, `● waiting for you` (the session says it is blocked, or it asked a question nobody has answered), `△ watcher not running` (only for an attached session asked to watch), `△ not polling` (Jira last polled over 45 minutes ago), `△ quiet` (nothing moved for 90 minutes) and `○ loop not running`. Whether the session is up comes from `claude agents --json`.

**The panel and Sessions.** The coordinator's panel is a column beside the page from 1200 px of window width (the page reflows; nothing is under it), and lies over the right of the page below that. Whether it is open and how wide is remembered; once there is a coordinator it opens by itself, without taking the keyboard. A session's terminal takes the keyboard when it opens, and every key is the session's, Esc included: **Ctrl+]** goes back to the list. When a terminal ends (Ctrl+C in it, or `claude attach` failed) the page shows Claude Code's last line and **Open terminal again**; the session itself goes on.

**Console.** Opening it sends nothing. Everything typed in it goes to the session, app shortcuts included, and the panel stays open on Esc while the terminal has the keyboard (Esc and Ctrl+C interrupt the loop, as they do in a terminal). "detach" and closing the panel leave the session running. The command is fixed in the main process; the window can only send keystrokes to it. There is no "yes" button outside the console on purpose: a yes pressed late would approve whatever the loop is asking by then.

**Start, stop, restart.** Stop is `claude stop <id>`: the conversation is kept, a ticket stage in flight stays claimed, and Test Lab does not start the coordinator again until you do. Restart is `claude respawn <id>`: the session comes back with its conversation but does nothing by itself. In ready mode that is all it needs; with the watcher on, type "resume the QA pipeline" in the console afterwards. Start continues the loop's stopped session when there is one (`claude --bg --resume <session> "<prompt for the mode>"`), and only otherwise starts a new one (`claude --bg --name "QA Loop" --permission-mode auto "<prompt for the mode>"`, with `--add-dir` only for a project folder outside its folder). The permission mode is `auto`, which is what Test Lab's start has always used; a continued session keeps the options it was started with. It refuses when the loop is already running, when another loop-like session exists in, above or inside the folder, or when Claude Code's session list cannot be read, since two loops would claim and post twice. Test Lab remembers which session is the loop (`coordinator.json` in its data folder), and otherwise looks for a stopped session named like the loop in the folder, so that a stopped loop is continued and not doubled. The app asks Claude Code for its session list every 20 seconds while it is open.

**Console limits.** The terminal uses `node-pty`, which ships ready-made for macOS and Windows; on Linux it is compiled at install and needs build tools. Only macOS has been run. The console needs Claude Code 2.1 or later (`claude attach`).

## Notifications

Test Lab tells you, once per event, when a run has waited a minute for your answer, a draft (or a bug the coordinator proposed) is ready for your approval, a run did not finish, posting to Jira or GitHub failed, the QA coordinator stopped or needs your OK, and when Achilles was updated. Clicking a notification opens that ticket in Projects, the session of a run that needs you, or the console for the coordinator. Each kind can be switched off in Settings → Notifications (all are on by default; kept in `notifications.json` in Test Lab's data folder).

macOS decides whether an app may notify and does not tell the app. "send a test notification" in Settings shows what macOS did with one: taken (if you still saw nothing, notifications for Test Lab are off or a Focus mode is on), refused, or no answer. "open System Settings → Notifications → Test Lab" opens that pane.

In development the app runs from Electron's own bundle, which `scripts/dev-name.js` (run at install and before `npm start`) renames to "Test Lab" and gives its own bundle id, `com.civitas-cerebrum.testlab.dev`, re-signing it ad hoc so its signature covers the change. macOS then lists, asks about and remembers notifications for Test Lab itself instead of the shared `com.github.Electron`. Anything that knew the app by its old id needs it again: macOS asks once for notification permission, and a tool that was given access to the app by bundle id (computer use, for example) needs that access again for `com.civitas-cerebrum.testlab.dev`. The window checks' headless clone of the bundle gets yet another id, `com.civitas-cerebrum.testlab.windowcheck`, so a test run never registers as your Test Lab, and its notifications are recorded, never shown.

## Configuration

**Keys.** `j`/`k` move · `Enter` open · `Esc` close · `/` search · `b` board · `1`–`6` tabs · `r` refresh · `←`/`→` in the viewer · `p` projects · `c` chat · `,` settings

**Settings and onboarding for an attached loop.** `⚙ settings` (or `,`) edits the files the QA workflow already reads; Test Lab keeps no copy of its own. Its **Jira queries** section edits a project's pickup query and saved filters.

| Section | File |
| --- | --- |
| Role, test-automation checkout, Atlassian email | `~/.config/<pipeline>/env` |
| Atlassian API token | the file `JIRA_API_TOKEN_FILE` names (default `~/.config/<pipeline>/jira-token`) |
| Shared test environment accounts and service keys | `.env.<environment>` in the checkout |
| Local environment | `.env` in the checkout |

Only the keys you change are rewritten; every other line and comment stays as it was, and the files end up readable by you alone (mode 600). An empty field means "keep what is saved". Saved secrets are never sent back to the window: a secret field shows only whether something is saved. The app refuses to display or open `.env*` and token files.

On a machine with no pipeline settings file, a six-step **Getting started** wizard opens by itself (also under File → Onboarding…). It asks for the checkout, your Atlassian sign-in, the trunk test accounts and the service tokens, says where each comes from, and ends with a ready message listing what is still missing, to send to the QA lead. It does not install the plugins: it points to `node scripts/onboard.mjs` for that.

**Where Test Lab keeps its data.** Projects (`projects.json`), the encrypted vault (`vault.json`), per-project state and run logs (`projects/`), downloaded Achilles releases (`achilles/`) and the Jira title cache live in the app's user-data folder. No secret is stored in `projects.json`.

## Development

```bash
npm install          # on macOS also renames the dev Electron bundle to "Test Lab.app", so the Dock and menu bar say Test Lab
npm start            # run the app
npm test             # product tests (node tests/product.test.js)
npm run test:window  # drives the real window against a stand-in Jira and a stand-in Claude Code (`tests/fake-claude-tui.js`)
npm run index        # what the loop reader sees, without the window
```

The window checks run headless: the window is never shown and takes no focus, and on macOS the app is not a Dock or ⌘Tab app (it starts from a clone of the Electron bundle marked `LSUIElement`); screenshots still go to the `shots` folder. Set `TEST_LAB_SHOW_WINDOW=1` to watch a run (the window then opens behind your own, without focus). Headless mode is verified on macOS only.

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
| `TEST_LAB_FAKE_STEP_MS` | How long the stand-in Claude Code (`tests/fake-claude-tui.js`) takes per step of a run, in ms. |
| `TEST_LAB_CLAUDE_LOG` | The stand-in Claude Code writes every call it gets to this file, one JSON line each. |
| `TEST_LAB_AUTO_COORDINATOR=0` | With `TEST_LAB_HARNESS` and a stand-in `TEST_LAB_CLAUDE_BIN`: start no coordinator by itself. |
| `TEST_LAB_JIRA_BASE` | Send Jira requests to this base URL, for example `tests/jira-stub.js` (unpackaged only). |
| `TEST_LAB_GITHUB_BASE` | Send pull-request comments to this GitHub API base. |
| `TEST_LAB_NPM_REGISTRY` | Ask this registry for Achilles updates (unpackaged only). |
| `TEST_LAB_CLAUDE_BIN` | Use this `claude` binary. |
| `TEST_LAB_LETS_CODE_BIN` | Use this `lets-code` binary for "send as a note". |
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

## License

Not decided yet: `package.json` marks the package `UNLICENSED`. Test Lab is powered by Claude and built on the Claude Agent SDK and [Achilles](https://github.com/civitas-cerebrum/achilles). Third-party licences: [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md) (`node scripts/notices.js` regenerates it).
