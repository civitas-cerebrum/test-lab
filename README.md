<p align="center"><img src="build/icon.png" alt="Test Lab" width="112" height="112"></p>

<h1 align="center">Test Lab</h1>

<p align="center"><b>Your Jira tickets, tested. With the evidence to show for it.</b></p>

<p align="center">
  <a href="https://github.com/civitas-cerebrum/test-lab/releases/latest"><b>Download for macOS</b></a> ·
  <a href="https://civitas-cerebrum.github.io/test-lab/">Website</a> ·
  <a href="https://github.com/civitas-cerebrum/test-lab/blob/main/docs/guide.md">Guide</a>
</p>

Test Lab picks up the tickets your team marks ready for testing, tests them in your application, and hands you a verdict with screenshots, videos and a Jira comment ready to send. You read it, approve it, and the ticket moves on.

![A tested ticket on the projects board, with its Jira comment, attachment and status move waiting for approval](site/img/board-draft.webp)

## What you get

- **Testing that starts by itself.** Switch on auto pick-up, and ready tickets are tested one after another while you do something else.
- **Proof with every verdict.** Scenarios, screenshots and videos show what was tested and what happened.
- **The last word.** Nothing goes to Jira without your approval, unless you decide that it may.
- **Bugs already written up.** What fails comes back as a drafted bug, in the format your team uses.
- **Tests you keep.** They are plain Playwright, saved in your own repository.
- **Your secrets stay with you.** Passwords and tokens are kept in your computer's secure storage and hidden in what Test Lab shows and posts.

## Get started

1. [Download Test Lab](https://github.com/civitas-cerebrum/test-lab/releases/latest) for macOS (Apple silicon), or run it on macOS or Windows with `npx @civitas-cerebrum/test-lab`.
2. Connect Jira and choose your project. Test Lab reads how your team works and proposes the settings.
3. Pick a ticket and press **Run test**.

You need Jira Cloud, Node.js 20 or newer, git, and [Claude Code](https://code.claude.com/docs) with a Claude plan or an Anthropic API key. Test Lab is free; the testing uses your own plan or key.

On the first start, macOS asks for one extra step: right-click Test Lab in Applications and choose **Open**.

---

Powered by Claude and [Achilles](https://github.com/civitas-cerebrum/achilles). Every feature and setting is in the [guide](https://github.com/civitas-cerebrum/test-lab/blob/main/docs/guide.md).
