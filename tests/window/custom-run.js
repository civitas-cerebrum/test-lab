// Driven by tests/window.js; fictional data only. What a ticket shows of the team's rules and tools: that it waits and
// why, that a check stopped its draft, what the check changed, and that only what was read is posted. Real mouse and key
// events; its own data folder and Jira; the team's commands are tests/fake-team.js, told by a file what to answer.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const T = process.env.T; const repo = `${T}/custom-run-repo`; const real = require('./real.js')(win); const { wait, js, until, click, type, text } = real;
  const log = (...a) => console.log('[h]', ...a); const check = (ok, msg) => { if (!ok) throw new Error(msg); };
  const shot = async (name) => { await wait(120); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `custom-run-${name}.png`), (await win.webContents.capturePage()).toPNG()); };
  const until2 = async (fn, what, ms = 20000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error(`timed out: ${what}`); await wait(100); } };
  const TEAM = path.join(__dirname, '..', 'fake-team.js'); const file = (n) => path.join(T, `team-${n}.json`); const say = (n, v) => fs.writeFileSync(file(n), JSON.stringify(v));
  const cmd = (n, ...a) => ({ argv: ['node', TEAM, file(n), ...a], timeoutSec: 30 });
  const jobs = path.join(process.env.TEST_LAB_SESSIONS_HOME, '.claude', 'jobs');
  const answer = () => { for (const id of fs.readdirSync(jobs)) { try { const st = JSON.parse(fs.readFileSync(path.join(jobs, id, 'state.json'), 'utf8')); if (st.state === 'blocked' && !fs.existsSync(path.join(jobs, id, 'answer'))) fs.writeFileSync(path.join(jobs, id, 'answer'), '1'); } catch { /* being written */ } } };
  const writes = async () => (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json();
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  let done = false; app.on('will-quit', () => { if (!done) log('FAILED Test Lab quit before the checks were through'); });
  win.webContents.once('did-finish-load', async () => {
    try {
      fs.mkdirSync(repo, { recursive: true }); await real.start(); win.setContentSize(1280, 900); await until(`!!studio.data`, 40000);
      const made = await js(`(async () => { const c = await S().jiraConnect({ site: 'shop.atlassian.net', email: 'qa@example.test', token: 'stub-token' }); if (!c.ok) return c; return S().saveProject({ project: { name: 'Web shop', repo: ${JSON.stringify(repo)}, jira: { site: 'shop.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, workflow: { trigger: ['Ready for QA'], types: [], onPass: 'Tested', onFail: null }, agent: { autonomy: 'autonomous' } } }); })()`);
      check(made.ok, `no project: ${JSON.stringify(made).slice(0, 300)}`);
      const pid = await js(`(async () => { studio.builder = null; await loadStudio(); renderStudio(); return studio.data.projects[0].id; })()`);
      const put = async (part, v, id) => { const r = await js(`(async () => { const r = await S().saveCustom(${JSON.stringify(pid)}, ${JSON.stringify(part)}, ${JSON.stringify(v)}); if (!r.ok || !${JSON.stringify(id ?? null)}) return r; const i = await S().customInfo(${JSON.stringify(pid)}); return S().confirmCommand(${JSON.stringify(pid)}, ${JSON.stringify(id ?? '')}, i.commands[${JSON.stringify(id ?? '')}].hash); })()`); check(r.ok, `${part}: ${JSON.stringify(r).slice(0, 300)}`); };
      const ticket = () => js(`S().status(${JSON.stringify(pid)}).then((s) => s.tickets.find((t) => t.key === 'SHOP-101') ?? null)`);
      const show = async () => { await js(`(async () => { await loadStatus(); renderStudio(); })()`); };
      await js(`S().poll(${JSON.stringify(pid)})`); await show(); await until(`!!document.querySelector('.s-ticket[data-key="SHOP-101"]')`);

      // r1 "later": the ticket waits in the queue and says why and until when
      say('admit', { code: 0, sleep: 2500, out: { defer: 1800, reason: 'Staging is being deployed' } }); await put('admission.command', cmd('admit', '{key}'), 'admission'); await click('.s-ticket[data-key="SHOP-101"]');
      // r0 while the team's check is asked, the ticket says so and offers no second start
      await click('#studio [data-s=run]'); await until(`!!document.querySelector('#studio [data-asking]')`, 10000); const asks = await text('#studio [data-asking]'); log('r0', asks); await shot('0-asking'); check(/Your team's check is asked whether this run may start/.test(asks) && !(await js(`!!document.querySelector('#studio [data-s=run]')`)), `Run test is offered while the check works: ${asks}`);
      await until(`!!document.querySelector('#studio [data-deferred]')`, 20000); const waits = await text('#studio [data-deferred]'); log('r1', waits); await shot('1-waits');
      check(/^Waits: Staging is being deployed\. Tried again .* or press ▶ to ask now\.$/.test(waits) && (await ticket()).state === 'queued', `the wait is not explained: ${waits}`);
      // r2 a check that says no to the move: the draft shows what and why, before anything is pressed
      say('admit', { code: 0 }); say('gate', { rules: [{ when: 'kind=transition', code: 1, out: { ok: false, problems: ['The release notes are missing <b>here</b>'] } }] }); await put('gate', cmd('gate', 'kind={kind}', '{file}'), 'gate');
      await put('publish', { push: [{ remote: 'origin', repo: 'example-shop/web', branch: 'qa/*' }], pr: [{ repo: 'example-shop/web' }] }); fs.writeFileSync(process.env.TEST_LAB_FAKE_GIT, JSON.stringify({ map: {}, log: path.join(T, 'fake-git.log') }));
      await click('#studio [data-s=run]'); await until2(async () => (await ticket())?.state === 'needs-you', 'the question of the run', 30000);
      // p1 what the run asks to publish is done or refused while it is live, and both stand on the ticket
      const folder = path.join(repo, '.testlab', 'runs', (await ticket()).runs.at(-1).id); fs.mkdirSync(path.join(folder, 'publish-requests')); fs.writeFileSync(path.join(folder, 'pr.md'), 'What was tested.'); fs.writeFileSync(path.join(folder, 'publish-requests', '1.json'), JSON.stringify({ kind: 'push', remote: 'origin', branch: 'main' }));
      say('gate', { code: 0 }); fs.writeFileSync(path.join(folder, 'publish-requests', '2.json'), JSON.stringify({ kind: 'pr', repo: 'example-shop/web', head: 'qa/SHOP-101', base: 'main', title: 'Tests <i>for</i> SHOP-101', bodyFile: 'pr.md' }));
      await until2(async () => fs.existsSync(path.join(folder, 'publish-requests', '2.result.json')), 'the answers to both requests'); await show(); await until(`!!document.querySelector('#studio [data-published]')`); const pub = await text('#studio [data-published]'); log('p1', pub); await shot('0-published');
      check(/not published: push main to origin: runs never push to main/.test(pub) && /✓ opened PR https:\/\/github\.com\/example-shop\/web\/pull\/77/.test(pub), `what was published is not on the ticket: ${pub}`); say('gate', { rules: [{ when: 'kind=transition', code: 1, out: { ok: false, problems: ['The release notes are missing <b>here</b>'] } }] });
      await until2(async () => { answer(); const t = await ticket(); return t?.state === 'awaiting-approval' && t.draft.gate && !t.draft.gate.checking; }, 'the run and its check', 40000); await show();
      await until(`!!document.querySelector('#studio [data-gate=blocked]')`); const no = await text('#studio [data-gate=blocked]'); log('r2', no); await shot('2-stopped');
      check(/stopped this draft\. Nothing of it was sent\./.test(no) && /the move to "Tested"/.test(no) && no.includes('<b>here</b>'), `what was stopped is not said: ${no}`);
      const named = (k = 'SHOP-101') => js(`(() => { const row = document.querySelector('.s-ticket[data-key="${k}"]'); let g = row; while (g && !g.classList.contains('s-group')) g = g.previousElementSibling; return [g?.textContent, row.querySelector('.g').title, document.querySelector('#studio .s-thead [data-state]').textContent, document.querySelector('#studio #s-tab-overview').getAttribute('aria-label'), document.querySelector('#studio .pin-h .what').textContent, document.querySelector('#status').innerText.replace(/\\s+/g, ' ')].join(' | '); })()`);
      { const n = await named(); log('r2b', n); check(!/ready to post/i.test(n) && /STOPPED BY THE TEAM'S CHECK/.test(n) && /1 held by the team's check/.test(n), `a stopped draft is called ready: ${n}`); }
      const w0 = (await writes()).length; const post = async () => { await click('#studio [data-s=approve]'); await until(`!!document.querySelector('#overlay .dialog')`); await click('#overlay [data-dlg=post]'); await until(`!document.querySelector('#overlay .dialog') && !studio.busy`, 20000); };
      await post(); check((await writes()).length === w0 && /Not posted: the team's check stopped/.test(await text('#studio')), 'a stopped draft was sent, or the refusal is not shown');
      // r3 put right, "check again" clears it
      say('gate', { rules: [{ when: 'kind=jira-comment', append: '\nChecked by the shop team.' }] }); await click('#studio [data-s=recheck]'); await until(`!!document.querySelector('#studio [data-gate=passed]')`, 20000);
      // r4 the person edits; the check changes the text at the post: nothing goes, the new text is shown, then exactly that is sent
      await click('#studio .s-edit > summary'); await type('#studio [data-draft]', 'Works on staging, says the tester.'); await post(); await until(`document.querySelector('#studio [data-draft]')?.value.includes('Checked by the shop team.')`); const ch = await text('#studio [data-gate]'); log('r4', ch); await shot('3-changed');
      check((await writes()).length === w0 && /It changed the comment/.test(ch) && /Read the draft again, then post it/.test(await text('#studio')), 'text nobody read was sent, or the change is not said');
      await click('#studio [data-gate] details summary'); await until(`Object.entries(studio.kept).some(([k, v]) => v && k.startsWith('gate:'))`); await js(`renderStudio()`); await until(`document.querySelector('#studio [data-gate] details')?.open`); check(/Works on staging, says the tester\./.test(await text('#studio [data-gate] pre')), 'the text before the check cannot be read'); const seen = await js(`document.querySelector('#studio [data-draft]').value`);
      say('proof', { code: 3, out: 'No receipt for SHOP-101' }); await put('moveProof', cmd('proof', '{key}'), 'moveProof'); await show();
      await post(); await until(`!!document.querySelector('#studio [data-pin=posted]')`, 20000); const sent = (await writes()).slice(w0); const body = JSON.stringify(sent.find((x) => x.kind === 'comment')?.body ?? '');
      check(seen.split('\n').every((l) => body.includes(l)) && !sent.some((x) => x.kind === 'move'), `what was sent is not what was shown: ${body.slice(0, 200)} ${JSON.stringify(sent.map((x) => x.kind))}`);
      // r5 the proof kept the ticket where it is, and says so beside Retry
      const kept = await text('#studio [data-pin=posted]'); log('r5', kept); await shot('4-proof'); check(/not moved: the team's proof said no \(code 3\): No receipt for SHOP-101/.test(kept), 'why the ticket was not moved is not said');
      say('proof', { code: 0 }); await click('#studio [data-s=retry-post]'); await until2(async () => (await writes()).some((x) => x.kind === 'move' && x.to === 'Tested'), 'the move after the proof'); log('r5b moved once proved');
      // s1 a ticket whose Tester is someone else: the draft says it will not be moved and why, and the tick does not change that
      await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__tester?key=SHOP-102&id=u4`); await put('signoff', { onlyWhenIAm: 'customfield_10060' }); say('gate', { code: 0 }); await click('.s-ticket[data-key="SHOP-102"]'); await until(`ticket()?.key === 'SHOP-102'`); await click('#studio [data-s=run]');
      await until2(async () => { answer(); const t = await js(`S().status(${JSON.stringify(pid)}).then((s) => s.tickets.find((t) => t.key === 'SHOP-102') ?? null)`); return t?.state === 'awaiting-approval' && t.draft.moveBarred && t.draft.gate && !t.draft.gate.checking; }, 'the draft of someone else\'s ticket', 40000); await show(); const barred = await text('#studio [data-barred]'); log('s1', barred, '|', await text('#studio [data-s=approve]')); await js(`document.querySelector('#studio [data-barred]').scrollIntoView({ block: 'center' })`); await shot('6-signoff');
      check(/^SHOP-102 is not moved: the Tester is Dana Developer, and this project signs off only tickets where you are the Tester\.$/.test(barred) && !/move/i.test(await text('#studio [data-s=approve]')), 'the draft does not say that the ticket stays, or the button still says it moves');
      await click('#studio [data-draft-move]'); await until(`/is not moved: the Tester/.test(document.querySelector('#studio .s-msg')?.innerText ?? '') && !document.querySelector('#studio [data-draft-move]').checked`);
      // r6 a hold: what to look at, in the draft and again before it is sent; nothing about "no objection", and not "ready to post"
      say('gate', { rules: [{ when: 'kind=jira-comment', out: { hold: 'the amounts in the second table' } }] }); const w6 = (await writes()).length; await js(`document.querySelector('.s-edit:not([open]) > summary')?.click()`); await type('#studio [data-draft]', 'The amounts are right.'); await post(); await until(`!!document.querySelector('#studio [data-gate=held]')`, 20000);
      { const h = await text('#studio [data-gate=held]'); const n = await named('SHOP-102'); log('r6', h, '|', n); await shot('7-held'); check(/^The check asks you to look first: the amounts in the second table/.test(h) && !/no objection/.test(h) && !/ready to post/i.test(n) && /LOOK FIRST/.test(n) && (await writes()).length === w6, `the hold is not said: ${h} | ${n}`);
        await click('#studio [data-s=approve]'); await until(`!!document.querySelector('#overlay .dialog')`); const dlg = await text('#overlay .dialog'); await shot('8-hold-dialog'); check(/The check asks you to look first: the amounts in the second table/.test(dlg), `the Post dialog does not repeat it: ${dlg}`); await click('#overlay [data-dlg=back]'); await until(`!document.querySelector('#overlay .dialog')`); }
      // l1 the log: what was published, newest first, and the file itself through the main process
      await click('#gear'); await until(`!!document.querySelector('#sheet [data-custom-fold] summary')`); await click('#sheet [data-custom-fold] summary'); await until(`[...document.querySelectorAll('#sheet [data-custom="signoff.onlyWhenIAm"] option')].some((o) => o.textContent === 'Tester' && o.selected)`); await click('#sheet [data-sheet=custom-log]'); await until(`!!document.querySelector('#overlay .c-audit')`); const lg = await text('#overlay .dialog'); log('l1', lg); await shot('5-log');
      check(/opened PR https/.test(lg) && /refused: push main to origin/.test(lg) && lg.indexOf('opened PR') < lg.indexOf('refused: push'), 'the log does not say what was published'); await click('#overlay [data-dlg=reveal]'); await until2(async () => (global.testLabOpened ?? []).some((f) => /audit\.jsonl$/.test(f)), 'the file is shown (recorded only: a check opens nothing)');
      check(!real.sealed.length, `something was opened outside the window: ${JSON.stringify(real.sealed)}`);
    } catch (err) { await shot('failed').catch(() => {}); log('FAILED', err.stack ?? err); }
    done = true; app.quit();
  });
};
