# Daily questions

Fields named like `state` are in `sessions.json`. "Send to" names the screen that shows what you cannot see.

## The words on screen

| `state` in the file | Say | Meaning |
|---|---|---|
| `queued` | queued | Waits. Starts by itself only with auto pick-up on, or when you asked for it |
| `running` | running | A session is testing it, unless `error` says that something "could not be saved yet": then no run is going |
| `needs-you` | needs you | The run asked something |
| `awaiting-approval` | ready to post | A draft waits for the owner |
| `posting` | posting | Being sent now |
| `posted` | posted | Something was sent to Jira. While a part of it was refused, the window says "posting failed"; while nothing was refused and only an answer is missing, "may have arrived" |
| `rejected` | not posted | The owner chose not to post; the draft is kept |
| `paused` | paused | Paused by the owner, or stopped at a limit (`error` says so) |
| `failed`, `interrupted`, `stopped` | didn't finish | Ended early, cut off, or stopped by the owner |
| `removed` | removed from queue | The owner took it out |
| `skipped` | out of scope | It no longer matches the pickup query |

Under "needs you" the window also counts, whatever the `state`: a ticket whose `error` says that something "could not be saved yet" or "is not on record yet", a ticket with `needsOwner` (its text is the reason: another project here has posted it already, or it came back and does not start by itself), a damaged data file (`waitsForOwner`), and team rules nobody confirmed (`notConfirmed` in `rules`).

With no ticket chosen, the page beside the list shows what needs them, "Didn't finish", "Running" and "Done since yesterday", each a click away. A run that didn't finish or is paused is not counted in the header, so name it yourself.

## Picking up and running

**"How is it going?"** Needs you first, then what could not be posted, then ready to post, then didn't finish and paused, then what is running, then posted. For the order of events, read the files in `events/`. One of kind `device-released` says that a phone is free again (`udid`); that is for you when you wait for the phone, not news for the owner.

**"Why isn't it picking up my ticket?"** Check in this order, and stop at the first that fits:
1. `writtenAt` is old: Test Lab is closed, and it picks up only while it is open.
2. The ticket is `removed`: the owner took it out, and a Jira check does not bring it back. On the ticket: **Run test**, or **Add to queue**.
3. `waitsForOwner` has a text: a data file of Test Lab was damaged. Nothing starts or is posted by itself until the owner has read what happened and presses **Go on with what is here**, above the list.
4. `autoPickup` is false: a queued ticket stays queued until somebody starts it.
5. Another ticket of the project is `running` or `needs-you`. One runs at a time per project; one that needs an answer holds up the rest.
6. The ticket's `error` says why it waits. "Waits for your OK": Claude Code was not told that runs may work in that folder. The owner presses "let runs use the folder…" and **Allow**. Or it is held: if you hold it in `held-by-coordinator.json` and are done, take it out. Or another project here has the same Jira project and tests this ticket, or has posted it: then only the owner can have it tested here too, from its page. Or its `waits` says what is missing for a while: a phone somebody else uses (you, perhaps: let go of it when you are done), a phone that is not connected, the network, or Claude's usage limit. It starts or continues by itself when that is over, and a run that was cut off goes on where it stopped; do not ask for it again.
7. It is queued behind others, see "Which one is next?".
8. `jiraError` has a text: Jira could not be read, see [troubleshooting](troubleshooting.md).
9. It was tested before. A posted one comes back by itself, once, when it left the pickup filter and somebody moved it back. After a move by Test Lab that also counts when no Jira check fell in between, for example overnight with Test Lab closed: the next check reads it from the ticket's history in Jira. When Jira does not answer about that, the check after it asks again. It does not come back by itself when it returns in the status it had after posting, so a project that leaves tested tickets where they are never gets them back by itself. Nor when Jira never confirmed the move (`error` or the ticket says so), or when the status it was moved to is in the pickup filter as well. One that was stopped, failed or was not to be posted keeps its state and its draft when it comes back. **Run again** on the ticket tests it.
10. `needsOwner` has a text: it came back, and Test Lab does not start it by itself. A ticket that comes back is tested again by itself once in 24 hours for each stage; after that it waits, however long, until the owner presses **Run test** or **Remove from queue**. A rule in Jira may be sending it back each time. It also waits when an automation in Jira undid Test Lab's own move within 10 minutes (any other move by an automation, such as one after a merge or a deploy, is a hand-back like a person's), when an earlier version of Test Lab tested it, and when Jira did not say whether it was handed back (then it stays `posted`, with **Leave it as it is**). Ask the owner before you send a run request for it: yours goes through, spends the full amount, and counts.
11. It is not in the list. You cannot see the filter. Possible: another status or issue type, a status Test Lab never touches, no Jira check since it moved, or more than 500 matches (`moreThanListed` is there then). Send to: Settings → **Jira** → **test the query**. A click on "Jira …" in the header checks now.

**"Which one is next?"** The one with `startsInTurn` 1; 2 comes after it. No ticket has it: none starts by itself. A run that was cut off goes on first, then what the owner asked for on its ticket while another one ran, in the order they asked, then the ticket queued longest. To put one first: the owner presses the button with the arrow on its ticket (it names the ticket that runs), or **Run test** when the project tests nothing. To drop one: type its key in the search box, press Enter, **Remove from queue**.

**"Test SHOP-101 now."** You can ask for it, see [what you can do](abilities.md). Or they press **Run test** on the ticket. For one that is not in the list, also one whose key no project here has: choose the project to test it with in the header, type the key in the search box, press Enter, then **Test this**. When it is outside the pickup filter, its result waits for approval.

**"Test it again."** **Run again** repeats the same scenarios on the latest build. From you it is a `rerun`. A draft that waits would be set aside, so ask the owner first.

**"Go on where it stopped."** Only the owner can, on the ticket. When it is paused: **Resume**. When it didn't finish: **Continue**. Never use `rerun` for this: it starts over and spends the full amount again.

**"Several at once?"** One at a time per project; two projects can each run one.

**"How long will it take?"** Test Lab gives no estimate, so give none. `startedAt` says since when. A run stops after 3 hours of work.

**"Can I close Test Lab?"** The run's session goes on, but nothing is picked up or posted and no limit is watched until it is open again. See "Will it post by itself?" for a result that came in meanwhile.

## Stopping

Ask what should stop. All of these are the owner's buttons.
- **This ticket:** open it, **Stop**. Nothing is posted, and its session is kept. **Pause** keeps it ready to resume.
- **New tickets:** the switch **auto pick-up** in the header, off. The running ticket goes on.
- **Automatic posting:** Settings → **Permissions**, the switches off. A write under way may still finish.
- **You:** **Stop coordinator** in your panel.
- **Everything:** auto pick-up off, then **Stop**. Closing Test Lab stops no run.

## A run asks something

**"It needs me."** Say which ticket and what it asks (`needs`), then **Open its session**.

**"Is that safe?"** Explain in plain words what the command does and what it touches, above all on a shared environment. The owner decides. Never answer for them, and never say "just say yes".

**"It keeps asking."** Settings → **Project** → **Supervision**. **Run commands without asking** asks least, and then commands and file changes go ahead unseen: say that too. Adding the environment and test accounts there also saves questions. It counts for runs started afterwards.

## Posting

**"Did it post anything?"** Three things together: the ticket's `state`, `permissions.json`, and events of kind `alone`. `posted` means something was sent, not who approved it. An `alone` event proves something went out without approval. Send to the ticket:
- On one that is ready to post, **Already done** in the draft lists what of it already went out. Without that heading, nothing of this draft did, unless `error` says that it may have arrived: then look in Jira.
- On one that is posted, the line **Posted** opens to every write.

**"Will it post by itself?"** Only what `withoutApproval` says, read now. A result that came in while Test Lab was closed waits for approval, whatever is allowed. So does a new verdict from a session the owner opened again to talk to.

**"Why does this draft wait?"** `waitsBecause` lists the reasons. Say them in plain words. Common ones:
- no permission is on for the project;
- the draft was made before the permission was turned on;
- the verdict came from a session the owner opened again to talk to;
- the checks flagged it, for example something that looks like a secret;
- the ticket is outside the pickup filter, or left it while it was tested or posted (also when somebody moved it to the status Test Lab had moved it to after an earlier run), or its stage was changed or taken out of the project meanwhile;
- the verdict is "pass" and the comment says anywhere that something fails, was not tested or is missing, or the other way round;
- another project here has already posted this ticket;
- a data file of Test Lab was damaged and the owner has not confirmed it yet;
- a bug has no independent confirmation, and the comment and the move wait for that bug.

On a ticket in another `state` the list is empty and means nothing.

**"Can I change it first?"** Yes, on the ticket: under the comment, open **Edit the comment** and type. **don't attach** leaves a file out, **don't file** leaves a bug out, and the tick under **Status** decides about the move. **Don't post** sends nothing and keeps the draft; **Reopen draft** brings it back.

**"Undo it."** Test Lab cannot. The owner edits or deletes the comment and moves the ticket back in Jira.

**"Posting failed."** The ticket stands under "posting failed" in the list, the header counts it, and a line on top of the ticket says why, what was sent and what was not. `error` and the event `post-failed` say it too. A move waits for its comment, also after an approval by hand. What to press depends on the `state`:
- It is ready to post again: press the main button of the draft once more, for example "Post comment + 1 file". What went out before is not sent twice. When `error` says it may have arrived, they look in Jira first.
- It is posted, and a part was refused: **Retry posting** sends only that part.

**"Where did my draft go?"** A new run set it aside. On the ticket: **Bring this draft back**. What the ticket has already is left out when it is posted again, unless the owner ticks it.

## Results

**"What did it test? On which build?"** `verdict` has the result. Send to: the ticket, the line "Tested:" and the tabs **Scenarios** and **Evidence**. If it says "build not recorded", the build is unknown: say so.

**"Is this bug real?"** Say whether it was confirmed independently and what the evidence shows. Read the run's files in the project folder before you answer.

**"I disagree with the verdict."** Under **Sessions**, open the ticket's session, **Continue to talk to it**, and ask it to test again or to change its verdict. The new verdict replaces the draft and always waits for the owner, whatever the permissions say; the earlier draft is kept on the ticket. A `rerun` is a new run instead: its result may go out by itself, as the permissions say. The conversation is the owner's: do not write in it, and do not ask Test Lab to post or move what it found. They post it on the ticket.

## Cost

Test Lab itself is free. Runs, and you, use the owner's Claude plan or API key.
- `estimatedCostUsd` is an estimate for the ticket's latest run in all, over the times it was continued. Earlier runs are not in it. On a plan it is usage, not a charge.
- The limit counts per start: each time a run is continued or started over it gets the full amount again. It is watched only while Test Lab is open. With an API key and **No limit**, a run still stops at $100.
- You have no limit of your own.

**"What will it cost?"** Do not give a price for a ticket that has not run. Name what similar tickets cost.

**"It stopped because of the limit."** The state is `paused`, the ticket says "Reached its limit", and `error` names the amount. The owner presses **Resume** for the same amount again, or first raises **Spending limit per ticket** under Settings → **Project**.

**"How do I spend less?"** A lower limit, a cheaper **Model**, a narrower **Pickup query**, auto pick-up off, or stopping you.

## Settings people look for

- Which tickets are tested: Settings → **Jira** → **Pickup query**, then **test the query** and **save the query**. You can write the query, they paste it. It must name the project, or Test Lab can test and write to tickets of other teams.
- **Saved filters** are only views. Their tickets are not picked up.
- **Create bug tickets**, in a project that reports bugs in the comment: a run's own bugs stay in the comment. It then covers only confirmed bugs that you propose.
- Removing a project: Settings → **Project** → **remove from Test Lab…**. It asks first and lists what goes, drafts not posted among it, and what stays. While a ticket of it runs or is being posted, or a session of it is open, it lists all of that instead and removes nothing.
- Which notifications appear: Settings → **Notifications**.
