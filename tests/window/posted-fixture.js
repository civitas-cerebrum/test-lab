// An anonymised replica of a ticket the owner had posted with an earlier build: the same structure and field names as
// the real record, every value invented (no real names, keys, text, paths, order ids or accounts). SHOP-3357, posted
// 19 hours ago. What the record holds, and the traps in it:
// - the ticket: away and manual, 11 runs (two never started, some resumed, one without a verdict); no PR on the ticket
//   and no target or build on any run. The comment opens with "## QA: KEY" (no verdict line); its header names the PR,
//   "head `<sha>`" in backticks, the build and "Backend: UK staging"; further down "main, commit <9 hex>" (the baseline,
//   never the build tested), the main build's number in file names and 8-digit staging order ids.
// - the comment's bugs: title, severity and body only, no defect id; their D-ids are tags in the comment's prose,
//   "(D1, low)", "(D8, low, no behaviour change)". No draft defects and no filed list.
// - 4 bugs filed afterwards by the ticket assistant: { kind, ok, key, url, title, by } only, no defect id, no severity;
//   two titled differently from the comment's, the crash not in the comment at all. Their files went with them (19
//   attachment writes with key), 4 of them already on the ticket: 29 attachments, 25 files. The link from a filed bug
//   to the run's defect is nowhere in the record: only the files it carries (the defect's evidence) and its words.
// - the run's defect records KEY-Dn.json: severity { level, reason }; D7, D8 real-in-source; D5 not a bug. D2.json is
//   the Payment Pending record under a provisional id (renumberedTo D3, a copy of D3.json, which says renumbering.from
//   D2); the real D2 (not a bug, info) is only a row of docs/evidence/KEY/defect-audit.md.
// - Added for the window checks, not in the real record: one file attached to a bug is gone from disk.
const fs = require('node:fs'); const path = require('node:path');
const KEY = 'SHOP-3357'; const PR = '40217'; const HEAD = 'b7c41d2e'; const HEAD_FULL = 'b7c41d2e90f13a6c5d82e4f07a19b3c6d5e8f201';
const MAIN = '9d0e3a71f'; const BUILD = '1720033441'; const MAIN_BUILD = '1720033449';
const BUNDLE = `${KEY}-pr${PR}-${HEAD}-20261216`; const QA = 'qa-m1shop02'; const QA_OLD = 'qa-m1shop01';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const pr = (s) => `${s}-pr${PR}-${BUILD}`;
// files: [folder in the bundle, name]
const F = {
  ac1: ['fix-asserts', `SHOP-T117-ac1-pr${PR}-${BUILD}.captioned.mp4`], ac1main: ['fix-asserts', `SHOP-T117-ac1-main-${MAIN_BUILD}-red.captioned.mp4`],
  order: ['repro-px-newpp', `13-pr-remember-off-order-31200071-tracking-pr${PR}-${BUILD}.png`], saved: ['fix-asserts', `${pr('SHOP-T119-saved-methods')}.captioned.mp4`],
  d1: ['', `${pr('02-d1-scheme-SHOP-T110')}.captioned.mp4`], back: ['', `${pr('04-wallet-back-SHOP-T102')}.captioned.mp4`], backPng: ['', `${pr('04-wallet-back-payment-pending')}.png`],
  d4vid: ['repro-px-newpp', `${KEY}-D4-D5-new-wallet-remember-on-pr${PR}-${BUILD}.captioned.mp4`], d4png: ['repro-px-newpp', `${pr('03-pr-wallet-something-went-wrong')}.png`],
  d6vid: ['repro-trash', `${pr('04-D6-trash-no-name')}.captioned.mp4`],
  pend: ['repro-pending', `${pr('repro-pending')}.captioned.mp4`], back3: ['repro-pending', `${pr('back-3-pr-payment-pending')}.png`], x1: ['repro-pending', `${pr('x-1-pr-payment-pending')}.png`],
  back1main: ['repro-pending', `back-1-main-payment-pending-main${MAIN.slice(0, 8)}-${MAIN_BUILD}.png`], http: ['repro-pending', 'http-per-attempt.txt'],
  sent114: ['fix-sentinels', `${pr('SHOP-T114-d3-x-close-sentinel')}.captioned.mp4`], quick: ['fix-sentinels', `${pr('10-quickpay-SHOP-T108')}.captioned.mp4`],
  main23: ['repro-px-newpp', `23-main-wallet-something-went-wrong-main-${MAIN_BUILD}.png`], sent115: ['fix-sentinels', `${pr('SHOP-T115-d4-new-wallet-remember-on-sentinel')}.captioned.mp4`],
  chooser: ['repro-px-newpp', `${pr('04-pr-return-chooser')}.png`], select: ['repro-trash', `${pr('01-select-payment-method')}.png`],
  crashA: ['repro-crash-video', `${pr('pr-a3-crash-WalletTabActivity')}.txt`], crashX: ['repro-crash-video', `${pr('pr-x-3-crash-WalletTabActivity')}.txt`],
  httpA: ['repro-crash-video', `${pr('pr-a3-immediate-http')}.txt`], vsMain: ['repro-crash-video', `attempts-pr${PR}-${BUILD}-vs-main${MAIN.slice(0, 8)}.txt`],
  summary: ['repro-crash-video', `${pr('attempts-summary')}.json`],
};
// the records are of the last run, whose times count back from now (ticketRecord): so do theirs, as far apart as they were
const during = (at) => new Date(Date.now() - 22 * 3600e3 - (Date.parse('2026-12-17T09:00:00Z') - Date.parse(at))).toISOString();
const GONE = 'http'; // attached to SHOP-4868, no longer on disk
const rel = (k) => path.posix.join('tests/platform/evidence', BUNDLE, ...F[k][0] ? [F[k][0]] : [], F[k][1]);
// the comment's bugs, as the run listed them: title, severity, body; [D-id it is (only the prose says), title, severity, body]
const COMMENT = [
  ['D1', '[Android] Legacy OldPay return link customer-details-shop.oldpay still opens Checkout', 'low', `Build: PR #${PR} (${BUILD}), Pixel 7, UK staging. Also on main.\n\nSteps:\n1. Install the app.\n2. Open \`customer-details-shop.oldpay://return\` from outside the app.\n\nExpected: the link is not handled (legacy OldPay flow removed).\nActual: CustomerDetailsActivity opens Checkout.`],
  ['D8', '[Android] Unused legacy OldPay wallet code left in Checkout and Payments', 'low', `Steps: read PR #${PR} head ${HEAD} (Checkout and Payments modules).\n\nExpected: all legacy wallet / OldPay code paths removed, as the ticket asks.\nActual: unused legacy wallet code (authorise plumbing, OldPay client-token parsing) remains. No behaviour change.`],
  ['D3', '[Android] "Payment Pending" shown after leaving WalletPay or QuickPay without approving', 'medium', `Pre-existing (also on main). Build ${BUILD}, Pixel 7, UK staging.\n\nSteps:\n1. Checkout, pick WalletPay (or QuickPay), tap the final pay button.\n2. On the provider page press Android back (or close the WalletPay tab with X).\n\nExpected: back on Checkout with no payment claim.\nActual: "Payment Pending – Your payment might have been processed…".`],
  ['D4', '[Android] New WalletPay with "Remember me" on is refused after "Agree and Pay"', 'medium', 'Pre-existing (also on main); may be caused by the sandbox account\'s existing billing agreement.\n\nSteps:\n1. Checkout, choose a new WalletPay.\n2. Turn "Remember me" on.\n3. Log in to the WalletPay sandbox and tap "Agree and Pay".\n\nExpected: the order is placed.\nActual: "Something went wrong".'],
  ['D6', '[Android] Remove icons for saved payment methods have no accessible name', 'low', 'Pre-existing (also on main). Accessibility.\n\nSteps: open Select payment method with saved methods; inspect the trash icons or use TalkBack.\n\nExpected: each remove control has a name (e.g. "Remove WalletPay").\nActual: no content description; TalkBack announces "Button".'],
];
// filed afterwards by the ticket assistant: [key, title, the files that went with it]
const FILED = [
  ['SHOP-4868', '[Android] "Payment Pending" shown after leaving WalletPay or QuickPay without approving', ['pend', 'back3', 'x1', 'back1main', 'http', 'sent114', 'quick']],
  ['SHOP-4869', '[Android] New WalletPay with "Remember me" on is refused by WalletPay after "Agree and Pay"', ['d4vid', 'd4png', 'main23', 'order', 'sent115']],
  ['SHOP-4870', '[Android] Remove (trash) icons for saved payment methods have no accessible name', ['d6vid', 'select']],
  ['SHOP-4871', '[Android] Intermittent crash when the WalletPay tab is closed with X (WalletTabActivity)', ['crashA', 'crashX', 'httpA', 'vsMain', 'summary']],
];
// what each bug is, for the checks: D-id -> [state, severity]
const EXPECT = { D1: ['in the comment', 'low'], D2: ['not a bug', 'info'], D3: ['filed SHOP-4868', 'medium'], D4: ['filed SHOP-4869', 'medium'], D5: ['not a bug', 'low'], D6: ['filed SHOP-4870', 'low'], D7: ['filed SHOP-4871', 'high'], D8: ['in the comment', 'low'] };
const ATTACHED = ['ac1', 'ac1main', 'order', 'saved', 'd1', 'back', 'backPng', 'd4vid', 'd4png', 'd6vid'];

const text = `## QA: ${KEY}

**PR:** [shop/app #${PR}](https://git.example.test/shop/app/pull/${PR}), head \`${HEAD}\` | **Build:** shop-5.2.0.${BUILD}-appUk-debug | **Device:** Pixel 7, Android 17, portrait | **Backend:** UK staging | **Date:** 2026-12-17

### What was tested

- **AC1 (legacy OldPay wallet removed): met, with two leftovers.** The installed PR build no longer contains the OldPay SDK, the \`:oldpay\` module or its resources (the same check finds 96 legacy OldPay classes on main). Left behind: the OldPay return link \`customer-details-shop.oldpay\` is still registered on \`CustomerDetailsActivity\` and still opens Checkout from outside the app (D1, low), and some unused legacy wallet code remains in Checkout and Payments (D8, low, no behaviour change).
- **AC2 (WalletPay): works as before the change.** Saved WalletPay and new WalletPay ("Remember me" off) each placed orders; "Cancel and return to Shop" returns to Checkout with "Payment cancelled". Two issues that main has too: leaving WalletPay (or QuickPay) with back or X shows "Payment Pending – Your payment might have been processed…" although the payment was cancelled (D3, medium), and a new WalletPay with "Remember me" on is refused by the WalletPay sandbox after "Agree and Pay" (D4, medium, may be sandbox account data).
- **AC3 (other payment methods): no regression seen.** Card and cash reach "Order and pay"; the express sheet, bank selection and QuickPay sign-in open and return; saved methods are listed with no OldPay text. The saved-method remove icons have no accessible name (D6, low, also on main).

### Evidence (attached)

- \`${F.ac1[1]}\` / \`${F.ac1main[1]}\`: AC1 build check, passes on the PR, fails on main
- \`${F.order[1]}\`: AC2, order 31200071 placed with a new WalletPay
- \`${F.saved[1]}\`: AC3, saved payment methods
- \`${F.d1[1]}\`: D1, the legacy OldPay return link opens Checkout
- \`${F.back[1]}\` and \`${F.backPng[1]}\`: D3, "Payment Pending" after Android back on WalletPay
- \`${F.d4vid[1]}\` and \`${F.d4png[1]}\`: D4
- \`${F.d6vid[1]}\`: D6

### Negative control

The same tests ran on a main build without this PR (main, commit ${MAIN}) on the same phone. The build check fails on main (96 legacy OldPay classes found), so AC1 is shown to come from this PR. Every AC2 and AC3 test also passes on main; D1, D3, D4 and D6 all reproduce on main.

### Verdict

**Pass with notes. Recommendation: needs fixes before merge.**

- AC1: legacy OldPay SDK, \`:oldpay\` module and resources are gone from the installed build.
- AC2: saved and new WalletPay (remember off) place orders; cancel returns to Checkout. D3 and D4 occur on main too.
- AC3: card, cash, express pay, bank pay and QuickPay behave as on main.

**Fixes before merge:** rebase on main, and remove the D1 intent-filter (and ideally the D8 unused code). D3, D4 and D6 are pre-existing and not caused by this PR; separate tickets are proposed for them.

Caveats:
- One device (Pixel 7, portrait), UK staging only.
- Closing the WalletPay tab with X crashed the app 2 times in 20 on the PR build (0 in 8 on main, in a class the PR does not touch); not attributed, no recording.

Staging orders placed (UK): 31200001, 31200059, 31200071, 31200089, 31200090, 31200134, 31200135 (31200134 and 31200135 on the main build).`;

// the run's defect records, key for key as the real ones are written
function records(root) {
  const runDir = path.join(root, '.achilles', 'runs');
  const hand = (next) => ({ role: 'reproducer', cycle: 1, status: 'verdict-reached', 'next-action': next });
  const by = (agentId, run = QA) => ({ agentId, run });
  const sev = (level, reason) => ({ level, reason });
  const pending = {
    handover: hand('Record as a bug against AC2, pre-existing on main (not introduced by the PR).'), ticket: KEY, 'defect-id': `${KEY}-D2`, verdict: 'bug', surface: 'ui',
    reproduction: { attempts: 10, observed: 9, varied: `PR build vc${BUILD}: Android back 2/2, tab X 3/4 (the 4th X close crashed the app instead: IllegalStateException in WalletTabActivity)` },
    'root-cause': [{ layer: 'frontend (checkout-ui resources)', location: 'string/customer_details_pay_error_unsettled_title', explanation: 'The unsettled-payment copy is shown for a cancelled payment.' }],
    severity: sev('medium', 'The user is falsely told that money may have been taken after leaving WalletPay.'),
    steps: ['Install the debug app, set its API server to staging and sign in with the test account.', 'Checkout, pick WalletPay, tap the final pay button.', 'On the WalletPay page press Android back, or close the tab with X.'],
    expected: 'Leaving WalletPay without approving returns to Checkout cleanly, as AC2 requires: no claim that a payment might have been processed.',
    actual: "Every time, a 'Payment Pending' dialog says 'Your payment might have been processed, but we couldn't confirm it yet.' although the app cancelled the payment.",
    evidence: [rel('back3'), rel('x1'), rel('back1main'), rel('http'), rel('vsMain')], video: rel('pend'),
    cleanup: { created: ['staging order 31200059 (auto-cancels)'], deleted: ['basket emptied'] }, 'budget-spent': 'About 40 min of device time; 12 attempts (10 valid).',
    summary: "Bug against AC2, pre-existing (main shows it too). Leaving WalletPay by Android back or the tab's X shows 'Payment Pending ... might have been processed'.",
    report: path.join(runDir, QA, 'reports', 'repro-pending.md'), recordedBy: by('a0000000000000d2'), recordedAt: during('2026-12-16T18:52:31.216Z'),
  };
  return {
    D1: { handover: hand('record D1 as a confirmed low bug against AC1; the fix is deleting the intent-filter'), ticket: KEY, 'defect-id': `${KEY}-D1`, verdict: 'bug', surface: 'data',
      reproduction: { attempts: 1, observed: 1, varied: 'deterministic: static manifest registration' },
      'root-cause': [{ layer: 'android-manifest', location: `shop/app@${HEAD} checkout-ui/src/main/AndroidManifest.xml:32-39`, explanation: 'The OldPay return-URL intent-filter was left on CustomerDetailsActivity.' }],
      severity: sev('low', 'No user loses a function; the build exposes a dead entry point into Checkout.'),
      steps: [`Install the PR #${PR} head build shop-5.2.0.${BUILD}-appUk-debug.apk.`, 'Open customer-details-shop.oldpay://return from outside the app.'],
      expected: 'With the legacy OldPay flow removed (AC1), no component registers customer-details-shop.oldpay.', actual: 'The head build still ships the exported BROWSABLE filter; the scheme opens CustomerDetailsActivity.',
      evidence: [path.join(runDir, QA_OLD, 'evidence', 'repro-f1', 'apk-manifest.txt')], cleanup: { created: [], deleted: [] }, 'budget-spent': '1 of 1 permitted start; read-only queries',
      summary: 'AC1 residue confirmed: the OldPay return-URL scheme customer-details-shop.oldpay stays exported and BROWSABLE on CustomerDetailsActivity at PR head.',
      report: path.join(runDir, QA_OLD, 'reports', 'repro-f1.md'), recordedBy: by('a0000000000000d1', QA_OLD), recordedAt: during('2026-12-15T18:18:26.160Z') },
    D2: { ...pending, renumberedTo: `${KEY}-D3`, renumberingNote: `This record (Payment Pending, bug) was recorded under a provisional id. It is ${KEY}-D3; ${KEY}-D2 in the defect audit is the 2026-12-15 not-a-bug metadata-id entry.` },
    D3: { ...pending, 'defect-id': `${KEY}-D3`, renumbering: { from: `${KEY}-D2`, reason: `D2 is the 2026-12-15 not-a-bug metadata-id entry in docs/evidence/${KEY}/defect-audit.md; the reproducer used D2 provisionally.` } },
    D4: { handover: hand('Pre-existing on main, not caused by the PR: file to the payments backend team.'), ticket: KEY, 'defect-id': `${KEY}-D4`, verdict: 'bug', surface: 'ui',
      summary: "New WalletPay with 'Remember me' on (billing-with-purchase) fails at WalletPay with 'Something went wrong ... WalletPay isn't available at this time'.",
      reproduction: { attempts: 4, observed: 3, varied: `Remember on failed 3/3 (PR vc${BUILD} 2/2, main vc${MAIN_BUILD} 1/1); Remember off placed order 31200071` },
      'root-cause': [{ layer: 'app (shop/app)', location: 'not changed by the PR', explanation: 'The billing-with-purchase call is refused by the provider sandbox.' }],
      severity: sev('medium', "A customer paying with new WalletPay with the default 'Remember me' cannot complete."),
      steps: [`Install the PR #${PR} build.`, 'Sign in, add an item, open Checkout.', "Choose a new WalletPay with 'Remember me' ticked and tap 'Agree and Pay'."],
      expected: "WalletPay accepts 'Agree and Pay', the order is placed and order tracking opens (AC2).", actual: "WalletPay shows 'Something went wrong. Please go back to Shop and choose another way to pay.' No order is placed.",
      evidence: [rel('d4png'), rel('main23'), rel('order')], video: rel('d4vid'), cleanup: { created: ['staging order 31200071 (auto-cancels)', 'basket items'], deleted: ['basket emptied'] },
      'budget-spent': '4 of 4 Agree-and-Pay attempts (3 refused, 1 order: 31200071)', report: path.join(runDir, QA, 'reports', 'repro-newwallet.md'), recordedBy: by('a0000000000000d4'), recordedAt: during('2026-12-16T19:15:40.960Z') },
    D5: { handover: hand('No app change for the PR; pass the misleading cancel copy to the backend team.'), ticket: KEY, 'defect-id': `${KEY}-D5`, verdict: 'not-a-bug', surface: 'ui',
      summary: "The app says 'You cancelled your payment' because WalletPay's error page 'Return to Merchant' returns via the cancel URL.",
      reproduction: { attempts: 3, observed: 3, varied: 'None: every return came back with action=cancel' },
      'root-cause': [{ layer: 'PSP / backend', location: 'source not available', explanation: 'The provider returns through the cancel URL after its own error.' }],
      severity: sev('low (if ruled a bug)', 'Copy only; the user is not charged and can retry.'),
      steps: [`Follow ${KEY}-D4 steps 1 to 3 (new WalletPay, 'Remember me' ticked, 'Agree and Pay').`, "On WalletPay's 'Something went wrong' page, tap 'Return to Merchant'."],
      expected: 'No written criterion; ideally a failure message, not a cancel message.', actual: "'Payment cancelled - You cancelled your payment.' on Checkout.",
      evidence: [rel('chooser')], video: rel('d4vid'), cleanup: { created: [], deleted: [] }, 'budget-spent': `shared with ${KEY}-D4 (no extra attempts)`,
      report: path.join(runDir, QA, 'reports', 'repro-newwallet.md'), recordedBy: by('a0000000000000d4'), recordedAt: during('2026-12-16T19:15:40.964Z') },
    D6: { handover: hand('Record D6 as a confirmed pre-existing accessibility bug.'), ticket: KEY, 'defect-id': `${KEY}-D6`, verdict: 'bug', surface: 'ui',
      reproduction: { attempts: 4, observed: 4, varied: `Build only: 3 of 3 on PR vc${BUILD} and 1 of 1 on main @${MAIN} vc${MAIN_BUILD}` },
      'root-cause': [{ layer: 'frontend (payments-ui)', location: 'payments-ui/src/main/kotlin/SavedMethodRow.kt', explanation: 'The trash IconButton has no contentDescription.' }],
      severity: sev('low', 'Sighted users are unaffected; a TalkBack user hears an unnamed button beside each saved method.'),
      steps: ['Open the debug app signed in with the test account.', 'Open Checkout, then Select payment method.', 'Inspect the trash buttons, or use TalkBack.'],
      expected: 'Each trash (remove) button has an accessible name, for example Remove WalletPay.', actual: 'All three trash buttons are clickable, focusable Views with an empty content description.',
      evidence: [rel('select')], video: rel('d6vid'), cleanup: { created: ['basket item'], deleted: ['basket emptied'] }, 'budget-spent': '0 orders, 0 payments, 2 installs',
      summary: 'Confirmed live on both builds: the saved-method remove buttons on Select payment method have no accessible name.',
      report: path.join(runDir, QA, 'reports', 'repro-trash.md'), recordedBy: by('a0000000000000d6'), recordedAt: during('2026-12-16T19:26:09.182Z') },
    D7: { handover: hand(`Record D7 as real-in-source (0 of 12 live crashes on PR build ${BUILD}).`), ticket: KEY, 'defect-id': `${KEY}-D7`, verdict: 'real-in-source', surface: 'ui',
      reproduction: { attempts: 12, observed: 0, varied: 'X tap time after Pay with WalletPay: 3.1-4.1 s (8 attempts) and 7.2-8.7 s (4 attempts)' },
      'root-cause': [{ layer: 'frontend (payments-ui)', location: 'payments-ui/src/main/kotlin/WalletTabActivity.kt:88', explanation: 'IllegalStateException: ViewTreeLifecycleOwner not found from DecorView[WalletTabActivity] when the tab is closed early.' }],
      severity: sev('high', 'If it happens, the app process dies mid-payment and the shopper loses Checkout with the payment uncancelled.'),
      steps: ['Open the debug app on staging, signed in with the test account.', 'Add an item, open Checkout, tap Pay with WalletPay.', 'Close the WalletPay tab with X as soon as it shows.'],
      expected: 'AC2: the app returns to Checkout cleanly, keeps running, and the payment cancel call is sent.', actual: 'In 12 of 12 attempts the app returned to Checkout with a "Payment Pending" dialog; no crash this time.',
      evidence: [rel('summary')], cleanup: { created: ['basket item', '12 payment attempts (each cancelled by the app)'], deleted: ['basket emptied'] }, 'budget-spent': '12 of 12 PR-build attempts',
      summary: `Fresh reproduction on video did not trigger the D7 crash in 12 X closes on PR build ${BUILD}; the code path is real.`,
      report: path.join(runDir, QA, 'reports', 'repro-crash-video.md'), recordedBy: by('a0000000000000d7'), recordedAt: during('2026-12-17T00:27:20.598Z') },
    D8: { handover: hand('Record D8 as real-in-source (low). Raise it as a non-blocking clean-up.'), ticket: KEY, 'defect-id': `${KEY}-D8`, verdict: 'real-in-source',
      reproduction: { attempts: 1, observed: 0, varied: `Static only. The leftovers were confirmed in source at head ${HEAD}.` },
      'root-cause': [{ layer: 'frontend (checkout-ui)', location: 'checkout-ui/src/main/kotlin/CustomerDetailsViewModel.kt', explanation: 'Dead OldPay plumbing: the unreachable wallet branch in authorizePayment and unused request models.' }],
      severity: sev('low', 'No user loses anything; dead code stays.'),
      steps: [`Check out shop/app at commit ${HEAD_FULL} (head of PR #${PR}).`, 'Open CustomerDetailsViewModel.kt and find the wallet branch in authorizePayment.'],
      expected: "Per the ticket ('cleaning up all related code in Checkout, Payments'), no legacy OldPay code paths remain.", actual: 'Dead OldPay wallet plumbing remains at head in Checkout and Payments.',
      evidence: [path.join(runDir, QA, 'repro-deadcode', 'head-source-excerpts.txt')], cleanup: { created: ['sparse read-only clone'], deleted: ['clone removed'] }, 'budget-spent': 'No metered services.',
      summary: "Items 1-6 are dead legacy OldPay code still at head and fall under 'all related code' (real-in-source, low).",
      report: path.join(runDir, QA, 'reports', 'repro-deadcode.md'), recordedBy: by('a0000000000000d8'), recordedAt: during('2026-12-17T00:48:04.278Z') },
  };
}
const AUDIT = `# ${KEY} defect audit

Ticket: ${KEY} "[Android] Clean up the legacy OldPay wallet after the WalletPay rollout".
Change under test: shop/app PR #${PR}, head \`${HEAD_FULL}\`, base \`main\`.

## Verdict table

| Id | Ticket / AC | Verdict | Severity | One line |
|---|---|---|---|---|
| ${KEY}-D1 | ${KEY} / AC1 | bug | low | The OldPay return-URL scheme \`customer-details-shop.oldpay\` is still an exported, BROWSABLE intent-filter on \`CustomerDetailsActivity\`. |
| ${KEY}-D2 | ${KEY} / AC2 | not-a-bug | info | The WalletPay client metadata id now comes from the Application context instead of the Activity. The vendor's own client already works on the Application context. |
| ${KEY}-D3 | ${KEY} / AC2 | bug | medium | Leaving the WalletPay page without approving (Android back or the tab's X) shows "Payment Pending – Your payment might have been processed…". |
| ${KEY}-D4 | ${KEY} / AC2 | bug | medium | A new WalletPay with "Remember me" ticked is refused by WalletPay after "Agree and Pay"; no order. |
| ${KEY}-D5 | ${KEY} / AC2 | not-a-bug | low (if ruled a bug) | After D4's error page, "Return to Merchant" comes back through the cancel URL, so the app says "You cancelled your payment". |
| ${KEY}-D6 | ${KEY} / AC3 | bug | low | On "Select payment method" the remove (trash) control beside each saved method has no accessible name. |
| ${KEY}-D7 | ${KEY} / AC2 | real-in-source | high (if it occurs) | Closing the WalletPay tab with X can crash the app (\`IllegalStateException\` in \`WalletTabActivity\`). |
| ${KEY}-D8 | ${KEY} / AC1 | real-in-source | low | Dead legacy OldPay wallet plumbing stays in Checkout and Payments at head. |

Defect numbering: the Payment Pending reproduction first recorded its defect as \`${KEY}-D2\`. D2 was already this
audit's metadata-id entry, so the record was renumbered to ${KEY}-D3 on 2026-12-17.
`;

// the defect records, the audit and the evidence on disk under a workspace root
function seedRepo(repo) {
  const ev = path.join(repo, 'tests', 'platform', 'evidence', BUNDLE);
  for (const [k, [dir, name]] of Object.entries(F)) {
    if (k === GONE) continue;
    const p = path.join(ev, dir, name); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, name.endsWith('.png') ? PNG : `${name}\n`);
  }
  // the rest of the run's evidence: screenshots and logs of every step
  for (let i = 1; i <= 100; i++) { const p = path.join(ev, 'steps', `step-${String(i).padStart(3, '0')}-pr${PR}-${BUILD}.png`); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, PNG); }
  for (let i = 1; i <= 15; i++) fs.writeFileSync(path.join(ev, 'steps', `log-${String(i).padStart(2, '0')}.txt`), 'log\n');
  const runs = path.join(repo, '.achilles', 'runs');
  for (const [qa, files] of [[QA_OLD, [['evidence', 'repro-f1', 'apk-manifest.txt'], ['reports', 'repro-f1.md']]], [QA, [['reports', 'repro-pending.md'], ['reports', 'repro-newwallet.md'], ['reports', 'repro-trash.md'], ['reports', 'repro-crash-video.md'], ['repro-deadcode', 'head-source-excerpts.txt']]]]) {
    for (const f of files) { const p = path.join(runs, qa, ...f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, `${f.at(-1)}\n`); }
  }
  fs.writeFileSync(path.join(runs, QA, 'resume.json'), JSON.stringify({ run: QA, workflow: 'verify-change (entry A, full, Test stage)', ticket: KEY, previousRuns: [QA_OLD],
    pr: `shop/app #${PR} OPEN, head ${HEAD_FULL}`, build: `PR head CI build shop-5.2.0.${BUILD}-appUk-debug.apk (~/Library/Caches/shop-app/apks/${HEAD}.../Uk/app/build/outputs/apk/appUk/debug/)`,
    negativeControlBuild: `main @${MAIN} shop-5.2.0.${MAIN_BUILD}-appUk-debug.apk`, evidenceDir: `tests/platform/evidence/${KEY}-pr${PR}-${HEAD}-<UTC>/`, next: 'closed', questionsOpen: [],
    defects: { [`${KEY}-D1`]: 'return-link intent-filter (bug low)', [`${KEY}-D3`]: 'Payment Pending after back/X (bug medium; provisional D2 renumbered D3)', [`${KEY}-D7`]: 'crash on X close (real-in-source)' } }));
  const dc = path.join(repo, '.achilles', 'defect-confirmations', KEY); fs.mkdirSync(dc, { recursive: true });
  for (const [id, j] of Object.entries(records(repo))) fs.writeFileSync(path.join(dc, `${KEY}-${id}.json`), JSON.stringify(j, null, 2));
  const audit = path.join(repo, 'docs', 'evidence', KEY); fs.mkdirSync(audit, { recursive: true }); fs.writeFileSync(path.join(audit, 'defect-audit.md'), AUDIT);
  return ev;
}

// the ticket's record in Test Lab's state, as the earlier build wrote it
function ticketRecord(repo, now = Date.now()) {
  const iso = (msAgo) => new Date(now - msAgo).toISOString(); const H = 3600e3;
  const ev = path.join(repo, 'tests', 'platform', 'evidence', BUNDLE); const at = (k) => path.join(ev, F[k][0], F[k][1]);
  const attachments = ATTACHED.map((k) => ({ path: at(k), name: F[k][1], size: 70 }));
  const writes = [{ kind: 'comment', ok: true, url: `https://jira.example.test/browse/${KEY}?focusedCommentId=1` }, ...attachments.map((a) => ({ kind: 'attachment', ok: true, name: a.name }))];
  for (const [key, title, files] of FILED) writes.push({ kind: 'defect', ok: true, key, url: `https://jira.example.test/browse/${key}`, title, by: 'assistant' }, ...files.map((k) => ({ kind: 'attachment', ok: true, name: F[k][1], key })));
  const sid = (n) => `00000000-0000-4000-8000-0000000003${String(n).padStart(2, '0')}`;
  const runs = [
    { id: `${KEY}-m1a00001`, startedAt: iso(90 * H), stage: 'main' },
    { id: `${KEY}-m1a00002`, startedAt: iso(90 * H - 1000), stage: 'main' },
    { id: `${KEY}-m1a00003`, startedAt: iso(89 * H), stage: 'main', endedAt: iso(88.8 * H), cost: 1.53, verdict: 'blocked' },
    { id: `${KEY}-m1a00004`, startedAt: iso(85 * H), stage: 'main', sessionId: sid(4), endedAt: iso(84.3 * H), cost: 14.01, verdict: 'fail' },
    { id: `${KEY}-m1a00005`, startedAt: iso(66 * H), stage: 'main', sessionId: sid(5), endedAt: iso(66 * H - 7000), cost: 0, verdict: null },
    { id: `${KEY}-m1a00006`, startedAt: iso(65 * H), stage: 'main', sessionId: sid(6), endedAt: iso(64.4 * H), cost: 7.52, verdict: null },
    { id: `${KEY}-m1a00007`, startedAt: iso(64.4 * H), stage: 'main', sessionId: sid(7), endedAt: iso(64.2 * H), cost: 5.54, verdict: null },
    { id: `${KEY}-m1a00008`, startedAt: iso(63.4 * H), stage: 'main', resumedFrom: `${KEY}-m1a00007`, sessionId: sid(7), endedAt: iso(62.3 * H), cost: 17.15, verdict: 'fail' },
    { id: `${KEY}-m1a00009`, startedAt: iso(62.2 * H), stage: 'main', resumedFrom: `${KEY}-m1a00008`, sessionId: sid(7), endedAt: iso(62.1 * H), cost: 18.21, verdict: 'fail' },
    { id: `${KEY}-m1a00010`, startedAt: iso(61.9 * H), stage: 'main', sessionId: sid(10) },
    { id: `${KEY}-m1a00011`, startedAt: iso(42 * H), stage: 'main', resumedFrom: `${KEY}-m1a00010`, sessionId: sid(10), endedAt: iso(22 * H), cost: 160.11, verdict: 'pass' },
  ];
  return {
    key: KEY, summary: '[Android] Clean up the legacy OldPay wallet after the WalletPay rollout', status: 'Testing', type: 'Task', assignee: 'Dev Example', stage: 'main', stageName: 'Test',
    state: 'posted', queuedAt: iso(62 * H), runs, history: [], away: true, manual: true, error: null,
    draft: { text, defects: [], attachments, move: null, pr: null, warnings: [], notes: [], verdict: 'pass',
      summary: `On PR #${PR} (build ${BUILD}, Pixel 7, UK staging) the legacy OldPay wallet code is gone and WalletPay and the other payment methods work as on main; pass with notes, with two cleanup leftovers (OldPay return link, unused code) and a rebase needed before merge.`,
      bugs: COMMENT.map(([, title, severity, body]) => ({ title, severity, body })), at: iso(22 * H), runId: runs.at(-1).id, stage: 'main', stageName: 'Test', sha: 'a3570000c0ffee00' },
    prs: [],
    posted: { url: `https://jira.example.test/browse/${KEY}?focusedCommentId=1`, at: iso(19 * H), sha: 'a3570000c0ffee00', movedTo: null, auto: false, status: 'Testing', writes },
  };
}

// the last run's log: about 250 phases, going back and forth between running the tests and reviewing
function events(now = Date.now()) {
  const evs = []; let t = 42 * 3600e3; const at = () => new Date(now - (t -= 20e3)).toISOString();
  evs.push({ kind: 'you', system: true, text: 'brief', at: at() });
  evs.push({ kind: 'task', agent: 'inspector', state: 'started', text: 'read the change', at: at() });
  evs.push({ kind: 'task', agent: 'author', state: 'started', text: 'plan the scenarios', at: at() });
  for (let i = 1; i <= 110; i++) {
    evs.push({ kind: 'tool', tool: 'Bash', text: `running scenario ${(i % 15) + 1}/15`, at: at() });
    evs.push({ kind: 'task', agent: 'reviewer', state: 'started', text: 'review', at: at() });
    if (i % 9 === 0) evs.push({ kind: 'task', agent: 'author', state: 'started', text: `install the build ${BUILD} apk`, at: at() });
    if (i % 13 === 0) evs.push({ kind: 'task', agent: 'doc-writer', state: 'started', text: 'write the report', at: at() });
    if (i % 17 === 0) evs.push({ kind: 'task', agent: 'reproducer', state: 'started', text: `confirm a suspected bug (${i})`, at: at() });
  }
  evs.push({ kind: 'task', agent: 'doc-writer', state: 'started', text: 'write the report', at: at() });
  evs.push({ kind: 'turn', ok: true, cost: 160.11, at: at() });
  return evs;
}

function seed(userdata, repo) {
  seedRepo(repo); const ticket = ticketRecord(repo); const evs = events();
  const projects = path.join(userdata, 'projects');
  for (const pid of fs.readdirSync(projects)) {
    const f = path.join(projects, pid, 'state.json'); let st = {}; try { st = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* none yet */ }
    st.tickets = { ...(st.tickets ?? {}), [KEY]: ticket }; st.on = false;
    fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(st));
    fs.mkdirSync(path.join(projects, pid, 'runs'), { recursive: true });
    fs.writeFileSync(path.join(projects, pid, 'runs', `${ticket.runs.at(-1).id}.jsonl`), evs.map((e) => JSON.stringify(e)).join('\n') + '\n');
  }
  return { key: KEY };
}
// the files that went to each filed bug, by name: what its row lists, not the run defect's evidence
const FILED_FILES = Object.fromEntries(FILED.map(([key, , files]) => [key, files.map((k) => F[k][1])]));
module.exports = { seed, seedRepo, ticketRecord, KEY, PR, HEAD, BUILD, MAIN, COMMENT, FILED, FILED_FILES, EXPECT, GONE_NAME: F[GONE][1] };
