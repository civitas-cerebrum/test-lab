# When something is wrong

Read the ticket's `error` first: it usually has the reason, and often the fix. When nothing runs at all, use the order under "Why isn't it picking up my ticket?" in the [daily questions](daily-questions.md).

| What they see | Likely cause | What to do |
|---|---|---|
| "Waits for your OK", `foldersNeedOk` is not empty | Claude Code was not told that runs may work in that folder. The tickets stay queued; nothing failed | They press "let runs use the folder…", then **Allow**. It records the OK for that folder only. A code folder a run only reads can be left out: **Run without that folder**. The home folder itself can never be used |
| "didn't finish", other text | The session ended early, was stopped, or Claude Code is signed out or at its plan's limit | **Continue**, else **Start over**. The **Activity** tab shows how far it came |
| "running", but `error` says "The run has ended, but its result could not be saved yet" | The disk is full, or another program holds the file. The run is over, never call it still running | Free some disk space. Test Lab saves it by itself; until then nothing else of the project starts |
| Another `error` with "could not be saved yet" | The same, for a start that came to nothing or a new verdict of a reopened session. A ticket that reads "running" with it is not running | The same |
| "needs you", but no question to be seen | Its turn ended without a result | **Open its session** and tell it to finish and write its verdict |
| `jiraErrorKind` is `signin` | No token is saved, or Jira refused it: expired, withdrawn, or of another e-mail. `jiraError` says which | Settings → **Jira**: the token box, then **sign in again** |
| `jiraErrorKind` is `keychain` | A token is saved, but this computer's keychain is locked or refused Test Lab | Unlock the keychain, then a click on the header checks again. If that does not help: Settings → **Jira**, enter the token again |
| `jiraErrorKind` is `site` | There is no Jira at the project's address | **Edit this project's setup…**: check **Site** |
| `jiraErrorKind` is `unreachable`, the header says **Jira not reachable** | Network, VPN, or Jira is down. Not the sign-in | Check the network. With auto pick-up on, Test Lab tries again by itself: after a minute, or as long as Jira asks, at most an hour. A click on the header checks at once |
| "The draft changed after you read it." | It was edited in between | Read it again and post again |
| Not posted, because the ticket moved | Somebody moved it to a status Test Lab never touches | Move it back in Jira, or change **Never touch tickets in** |
| Jira offers no such move, or wants a field | The team's own workflow in Jira | Put it right there. Then, on a ticket that is posted: **Retry posting**. On one that is ready to post: the main button again. Or choose another status under Settings → **Project** for later runs |
| The same ticket is tested again and again | **After it passes, move to** or **After it fails, move to** is a status that tickets are picked up in | Choose another status |
| Runs do not know the login | No test account, or it was added after the run began | **+ test account** under Settings → **Project**, then start the run again |
| No notifications | The computer has them off for Test Lab | Settings → **Notifications** → **send a test notification** |

## What you cannot see

Say so, and name the screen:
- the pickup query: Settings → **Jira**
- the statuses it was built from: **Edit this project's setup…** in the project list in the header
- the statuses that are never touched: Settings → **Project**
- the spending limit, the model, supervision, environments and test accounts: Settings → **Project**
- a draft as the owner changed it, its files, its earlier versions, and the build: the ticket
- whether Jira works right now: `checkedJiraAt` is the last check that Jira answered. With auto pick-up off nothing checks by itself

## Before you advise something with consequences

- **Run commands without asking** and an OK for a folder give Claude Code real power there. Say what they do.
- A comment in Jira notifies other people, and Test Lab cannot take it back.
- **Start over** loses the progress of the run; **Continue** keeps it. Both may spend the full limit again.
- A pass says that what was tested works, on that build. It does not say that everything works.
