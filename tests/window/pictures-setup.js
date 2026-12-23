// Driven by tests/window.js, only when named (node tests/window.js pictures-setup); fictional data only. Not a check:
// the website's pictures of the three-step setup and of Settings, from the app as it is. See tests/window/pictures.js
// for the other pictures and for how a PNG becomes a webp.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const T = process.env.T; const repo = `${T}/prod1/repo`;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const until = async (code, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code); if (v) return v; await wait(100); } throw new Error(`timed out: ${code.slice(0, 120)}`); };
  const click = async (sel) => { await until(`!!document.querySelector(${JSON.stringify(sel)})?.checkVisibility()`); await js(`document.querySelector(${JSON.stringify(sel)}).click()`); };
  const fill = (sel, v, ev = 'input') => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.focus(); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input', { bubbles: true })); if (${JSON.stringify(ev)} !== 'input') e.dispatchEvent(new Event(${JSON.stringify(ev)}, { bubbles: true })); })()`);
  // a temporary folder's path says nothing to a reader: shown as a folder a person would have
  const tidy = () => js(`(() => { const at = ${JSON.stringify(repo)}; const as = '~/work/web-shop'; for (const e of document.querySelectorAll('input')) if (e.value.includes(at)) e.value = e.value.replace(at, as);
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (n.nodeValue.includes(at)) n.nodeValue = n.nodeValue.replace(at, as); document.activeElement?.blur?.(); return true; })()`);
  const shot = async (name) => { await tidy(); await wait(300); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `site-${name}.png`), (await win.webContents.capturePage()).toPNG()); log('picture', name); };
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      win.setContentSize(1480, 940);
      // the folder is a git repository, as a project's folder normally is
      try { require('node:child_process').execFileSync('git', ['init', '-q', repo]); } catch { /* no git: the picture then shows what the setup says about that */ }
      await until(`typeof studio !== 'undefined' && !!studio.builder && !!document.querySelector('[data-b="jira.site"]')`, 20000);
      // the line a computer with Claude Code shows (the checks run on a stand-in, which the line would name)
      const ready = `(() => { Object.assign(studio.data, { demo: false, canRun: true, engine: { mode: 'claude-code', keySet: false, claude: { checked: true, installed: true, version: '2.1.355', old: false, signedIn: true, problem: null } } }); renderStudio(); return true; })()`;
      await js(ready); await fill('[data-b="jira.site"]', 'web-shop.atlassian.net'); await fill('[data-b="jira.email"]', 'qa@example.test'); await fill('[data-b="jira.token"]', 'stub-token');
      await click('[data-s=next]'); await until(`!!studio.builder.jira.me`); await js(ready); await wait(300);
      await js(`(() => { const s = document.querySelector('[data-b=projectKey]'); s.value = 'SHOP'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await wait(300); await until(`!!studio.prereqs && !studio.prereqs.busy`, 40000); await js(ready); await wait(300); if (!(await js(`/ready/.test(document.querySelector('#s-ready')?.innerText ?? '')`))) throw new Error('the picture of the first step does not say that this computer is ready'); await shot('setup-jira');
      await click('[data-s=next]'); await until(`!!studio.builder.disc`); await wait(200);
      await fill('[data-b="repo"]', repo, 'change'); await until(`studio.builder.environments.length > 0`); await wait(200);
      if (!(await js(`!!document.querySelector('.s-status.on[data-name="Ready for QA"]')`))) await click('.s-status[data-name="Ready for QA"]');
      await wait(300); await shot('setup-pick');
      await click('[data-s=next]'); await until(`/Review/.test(document.querySelector('.s-steps .on').textContent)`); await wait(300); await shot('setup-review');
      await click('[data-s=create]'); await until(`!studio.builder && studio.status?.tickets.length > 0`, 20000); await wait(500);
      await js(`openSettings?.()`); await until(`sheet.mode === 'settings' && !!document.querySelector('#sheet [data-group=jira]')`);
      await js(`document.querySelector('#sheet [data-sheet="q-test"]')?.click()`); await wait(1200);
      await js(`document.querySelector('#sheet .s-body').scrollTop = 0`); await shot('settings-jql');
    } catch (err) { log('FAILED', err.stack || String(err)); }
    app.quit();
  });
};
