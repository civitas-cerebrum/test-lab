# Getting started

## From which point you can help

You exist only after a project is set up, Claude Code is installed and signed in on this computer, and it trusts the folder you work in. So their first setup is done when they talk to you. Somebody who uses only a Claude API key and has no Claude Code gets runs, but no coordinator.

## The first ticket

Look at `sessions.json` before each step, and give only the next step.

1. **Choose one ticket.** Take a queued one that is small and well described. They open it under **Projects** and press **Run test**, or you ask for the run when they want that. If the list is empty, see "Why isn't it picking up my ticket?" in the daily questions.
2. **Say what to expect.** They can do something else: Test Lab shows a notification when the run needs them and when the draft is ready. The computer stays awake and Test Lab open. When the run asks something, the ticket says "needs you": they press **Open its session** and answer in that terminal. **Ctrl+]** goes back. It often asks where to test: the address of the environment that has the change. Do not bring up a pull request's own build unless they do.
3. **It says "Waits for your OK"?** Claude Code works only in folders the owner trusts, and runs need that OK too, not only you. Nothing failed. They press "let runs use the folder…" on the ticket or in the header, then **Allow**. With auto pick-up off they then press **Run test**.
4. **Read the draft.** The ticket is "ready to post". They read the comment, look at the **Evidence** and **Bugs** tabs, and change what is not right ("Can I change it first?" in the daily questions).
5. **Post it or not.** The main button names what it sends, for example "Post comment + 1 file". A question then lists every write once more. **Don't post** sends nothing and keeps the draft.

## Only then: auto pick-up

The switch **auto pick-up** in the header has Test Lab test every ticket that matches the project's filter, one at a time. Before you suggest it, check three things:
- one ticket has come as far as a draft, so sign-in, folder and accounts work;
- how many tickets are queued now: it starts working through all of them, and each uses the plan or API key;
- what is allowed without approval (`withoutApproval`).

The first time, the switch asks what may go to Jira without asking. **Post automatically** is chosen, with bugs, comments and moves ticked; each can be taken out, and nothing is saved before **Switch on**. For the first days the careful answer is **Hold each draft for my approval**. The header then says what happens to results: "posts by itself", "drafts wait for you", or the part that goes out, such as "posts comments".

## Permissions last

Settings → **Permissions** has four switches per project: **Create bug tickets**, **Post comments on tickets**, **Move tickets** and **Comment on pull requests**. Suggest them only when the owner asks, or has read several drafts and changed little in them; then one at a time. **Move tickets** can set off the team's own Jira automation. A switch counts for drafts made after it was turned on. A fifth switch, **Answer routine questions with the safe default**, sends nothing: while auto pick-up is on, Test Lab then answers three fixed questions of a run itself; every other question, and every permission prompt, still waits for the owner.

## Things a run often asks for

All under Settings → **Project** (the row of links on top of Settings leads to each part):
- **Tell every run**: what each run should know besides the ticket, such as where feature flags are switched.
- **+ environment**: where the application runs. Without one, a run asks.
- **+ test account**: a login for the application. The password goes to this computer's keychain and is never typed in this chat.
- **Supervision**: how often a run asks before a command.
- **Spending limit per ticket**: a new project starts with $15.

## Another project

In the project list in the header, choose **+ New project…**. The setup has three steps:

1. **Connect Jira**: **Site**, **E-mail**, **API token**, then **Project to test**. The link **Create a token at Atlassian ↗** makes a token. A project that is missing from the list is one this Jira account cannot see.
2. **Pick status & project folder**: under **Test tickets in**, click the status where tickets wait for a tester. **Project folder** is the repository with the application or its tests. Leave the permission switches off for now.
3. **Review**: look at **Spending limit per ticket**, **After it passes, move to**, **After it fails, move to**, **Report a bug** and **Never touch tickets in**. Then **create project**. A status to move to must not be one that tickets are picked up in, or a tested ticket goes straight back into the queue.

A folder that is its own git checkout needs an OK of its own, also when yours has one: see step 3 above.

## A new Jira sign-in

Settings → **Jira**: paste the token in the token box and press **sign in again**. Never here.
