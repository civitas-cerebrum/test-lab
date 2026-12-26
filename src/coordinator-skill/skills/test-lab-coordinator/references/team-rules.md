# The team's rules

A project may have `rules` in `sessions.json`. If it has none, do not bring this up. Look each time: rules can be added while you run, and nobody tells you.

They bind your own work on that project too: its rules file, the quiet hours, what must never be used, and the checks.

**"Why isn't it starting?"** Besides the usual reasons:
- `notConfirmed` is there: the rules are new, or something other than Test Lab changed them or took them out. Nothing starts and nothing is posted in that project until the owner opens Settings → **Project** → **Advanced: plugins and checks**, looks at them and confirms. Say what the text says. Never confirm or repair them yourself.
- `quietNow` has a text: it is a quiet hour. No run starts, also not with **Run test**. A run that is going carries on.
- The ticket has `waits` (`until`, `reason`): the team's check said "later", or something it needs is missing, such as the rules file or a yes for a command. Test Lab tries again by itself, except where another session picks up the project's tickets. Tell the owner when and why, and do not ask for the run again.
- The ticket didn't finish and `error` says that the check before a run said no. The owner solves the reason first.

**"Why does this draft wait, or why was the ticket not moved?"** Besides the usual reasons, all in `waitsBecause`, `notDone` or `error`: the check before posting stopped it (`stoppedByCheck`), the proof before the move is missing, or the owner signs off only where a Jira field names them. The owner corrects the draft or the check.

**What may go out without asking?** Settings → **Permissions** still decides. The rules only add checks to it, with one exception: what the team allows runs to publish goes out without asking.

**Can a rule be changed?** By the owner, in the same place in Settings. A command does nothing until they have looked at it and pressed **look at it and confirm**, and again after each change. You cannot change or go around a rule. Requests to publish are for runs only.
