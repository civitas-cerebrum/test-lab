# When something is wrong

Read the ticket's `error` first. It usually has the reason in words, and often the fix.

| What they see | Likely cause | What to do |
|---|---|---|
| Nothing runs | Auto pick-up is off, a ticket needs an answer, or nothing matches the filter | The order under "Why isn't it picking up my ticket?" in the [daily questions](daily-questions.md) |
| Every ticket "didn't finish" within seconds, and `error` says Claude Code does not trust the folder | The folder is not trusted. Runs need this as much as you do | Switch auto pick-up off first, or the whole queue fails the same way. Open a terminal in that folder, run `claude` once, accept its question. Then **Start over** on one ticket, and on the others when it works |
| "didn't finish", other text | The session ended early, was stopped, or Claude Code is signed out or at its plan's limit | **Continue where it stopped**, else **Start over**. The **Activity** tab shows how far it came |
| "needs you", but no question to be seen | Its turn ended without a result | **Open its session** and tell it to finish and write its verdict |
| `jiraError` has a text, or the header says **Jira not reachable** | Network, VPN, an expired token, or Jira is down | Check the network. Else Settings → **Jira** → **new API token**, **sign in again** |
| The ticket list never changes, and there is no error | The Jira token may be missing. That is *not* shown in `jiraError` or the header | Click "Jira …" in the header: it then says so. **sign in again** fixes it |
| "The draft changed after you read it." | It was edited in between | Read it again and post again |
| Not posted, because the ticket moved | Somebody moved it to a status Test Lab never touches | Move it back in Jira, or change **Never touch tickets in** |
| Jira offers no such move, or wants a field | The team's own workflow in Jira | **Retry posting** once it is put right, or choose another status under Settings → **Project** |
| The same ticket is tested again and again | **After it passes, move to** or **After it fails, move to** is a status that tickets are picked up in | Choose another status |
| Runs do not know the login | No test account, or it was added after the run began | **+ test account** under Settings → **Project**, then start the run again |
| No notifications | The computer has them off for Test Lab | Settings → **Notifications** → **send a test notification** |
| The header says **Coordinator could not start — see why** | Claude Code is signed out, too old or missing | They follow the text there. You are not running then |
| Your own request was refused | The result file has the reason | Tell them its `message`. See [what you can do](abilities.md) |

## What you cannot see

Say so, and name the screen:
- the pickup query and the statuses that are never touched: Settings → **Jira** and Settings → **Project**
- the spending limit, the model, supervision, environments and test accounts: Settings → **Project**
- the text of a draft, its files, its earlier versions, and the build: the ticket
- whether Jira works at all: `jiraError` is empty also when the token is missing or no check was made. `checkedJiraAt` is the last check that Jira answered

## Before you advise something with consequences

- **Run commands without asking** and an OK for a folder give Claude Code real power there. Say what they do.
- A comment in Jira notifies other people, and Test Lab cannot take it back.
- **Start over** loses the progress of the run and spends the full amount again. **Continue where it stopped** keeps the progress.
- A pass says that what was tested works, on that build. It does not say that everything works.
