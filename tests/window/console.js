// Driven by tests/window.js; fictional data only. The coordinator is a stand-in session
// (tests/fake-claude-tui.js) read from a throwaway sessions folder, so no real loop is ever seen or attached to.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const until = async (code, ms = 30_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code); if (v) return v; await wait(120); } throw new Error(`timed out: ${code.slice(0, 80)}`); };
    const nudges = () => js("JSON.stringify(con.nudges.slice(-4).map((x) => x.why + ' ' + x.cols + 'x' + x.rows + ' ' + (Date.now() - x.at) + 'ms'))");
  const sizes = () => { try { return fs.readFileSync(process.env.TEST_LAB_TUI_LOG, 'utf8').trim().split('\n').filter(Boolean); } catch { return []; } };
  // the stand-in redraws on each size it is given; a repaint is a size message after `since`
  const repainted = async (since, ms = 1500) => { const t = Date.now(); while (Date.now() - t < ms) { if (sizes().length > since) return true; await wait(100); } return false; };
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      await wait(1500);
      // c from Projects opens the console, and it attaches by itself (no button to press); Esc outside the terminal closes it
      await until(`studio.open && !!chat.health?.coordinator`, 10000);
      // (this harness has no project, so Projects shows the setup, where letters type: c is pressed on the board)
      await js(`closeStudio()`); await wait(200);
      await js(`(document.activeElement ?? document).dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }))`); await until(`chat.open`); await until(`con.attached`, 8000);
      // Esc outside the terminal: beside a docked panel it is the page's own and the panel stays; from inside the
      // panel, and where the panel lies over the page (a narrow window), it closes the panel
      const esc = (sel) => js(`(async () => { document.activeElement?.blur(); (${sel ? `document.querySelector(${JSON.stringify(sel)})` : 'document'}).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await new Promise((r) => setTimeout(r, 300)); return chat.open; })()`);
      const docked = await js(`document.body.classList.contains('docked')`); const afterPage = await esc(null);
      if (afterPage) await esc('#chat .c-head'); const escClosed = await js(`!chat.open`);
      const [w0, h0] = win.getContentSize(); win.setContentSize(1000, h0); for (let i = 0; i < 40 && (await js('innerWidth')) !== 1000; i += 1) await wait(50); await js(`window.dispatchEvent(new Event('resize'))`);
      await js('openChat()'); await until(`chat.open && !document.body.classList.contains('docked')`, 5000); const over = await esc(null);
      win.setContentSize(w0, h0); for (let i = 0; i < 40 && (await js('innerWidth')) !== w0; i += 1) await wait(50); await js(`window.dispatchEvent(new Event('resize'))`); await wait(200);
      log('10 c opens the console and attaches; Esc on the page beside a docked panel keeps it:', docked ? afterPage : 'not docked here', '| Esc inside the panel closes it:', escClosed, '| Esc with the panel over the page (1000 px) closes it:', !over);
      if ((docked && !afterPage) || !escClosed || over) throw new Error(`Esc and the console: ${JSON.stringify({ docked, afterPage, escClosed, over })}`);
      await js(`openStudio()`); await js(`openChat()`); await until(`con.attached`, 8000); await wait(900);
      // 9p Projects is home and stays open behind the console: the console is on top of it, and a key typed in the
      // console reaches the session (Projects does not take the keyboard from it)
      { await until(`studio.open`);
        const top = await js(`(() => { const r = document.querySelector('#chat-console').getBoundingClientRect(); const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!el?.closest('#chat-console'); })()`);
        await js(`con.term.focus()`); await wait(150);
        for (const k of ['z', 'q']) { win.webContents.sendInputEvent({ type: 'keyDown', keyCode: k }); win.webContents.sendInputEvent({ type: 'char', keyCode: k }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: k }); }
        let got = ''; for (let i = 0; i < 30 && !/zq/.test(got); i++) { await wait(100); try { got = fs.readFileSync(process.env.TEST_LAB_TUI_KEYS, 'utf8'); } catch { /* not yet */ } }
        log('9p console over Projects on top:', top, '| keys reached the session:', JSON.stringify(got));
        if (!top || !/zq/.test(got)) throw new Error(`the console opened from Projects is not on top, or its keys do not reach the session: top=${top} keys=${JSON.stringify(got)}`); }
      // 10 the console is the session's terminal and nothing else: one .xterm, no other text input, an icon-only header
      // (each button named), the pill says running, and every key typed goes to the session (none is a Test Lab shortcut)
      {
        const shape = JSON.parse(await js(`JSON.stringify({ xterms: document.querySelectorAll('#chat-console .xterm').length, inputs: [...document.querySelectorAll('#chat input, #chat textarea, #chat-console input, #chat-console textarea')].filter((x) => !x.closest('.xterm')).length, buttons: [...document.querySelectorAll('#chat .c-head button')].map((b) => [b.getAttribute('aria-label'), !b.textContent.trim(), b.classList.contains('danger') ? getComputedStyle(b).color : '']), pill: document.querySelector('#health')?.textContent ?? '', headPill: document.querySelector('#chat .c-head .pill')?.textContent ?? '', banner: !!document.querySelector('#chat .c-banner, #run-con-log') })`));
        log('10 console shape:', JSON.stringify(shape));
        const labels = shape.buttons.map((b) => b[0]);
        const red = await js(`(() => { const d = document.createElement('span'); d.style.color = 'var(--red)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; })()`); // the theme's red: light and dark differ
        if (shape.xterms !== 1 || shape.inputs !== 0 || shape.banner || JSON.stringify(labels) !== JSON.stringify(['Open in its own window', 'Restart coordinator', 'Stop coordinator', 'Close the panel (the session keeps running)']) || !shape.buttons.every((b) => b[1]) || shape.buttons[2][2] !== red || shape.pill !== '● coordinator running' || shape.headPill !== '● coordinator running') throw new Error(`the console is not the terminal with an icon-only header: ${JSON.stringify(shape)}`);
        const keysOf = () => { try { return fs.readFileSync(process.env.TEST_LAB_TUI_KEYS, 'utf8'); } catch { return ''; } };
        const k0 = keysOf().length;
        await js(`con.term.focus()`); await wait(150);
        for (const k of ['Escape', '/', '1', '?', 'c', ',', 'r', 'j']) { win.webContents.sendInputEvent({ type: 'keyDown', keyCode: k }); if (k.length === 1) win.webContents.sendInputEvent({ type: 'char', keyCode: k }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: k }); await wait(60); }
        let got = ''; for (let i = 0; i < 30 && got.length < 8; i++) { await wait(100); got = keysOf().slice(k0); }
        const after = JSON.parse(await js(`JSON.stringify({ open: chat.open, sheet: !!sheet.mode, help: !!document.querySelector('#overlay .dialog, #shortcuts:not([hidden])'), studio: studio.open })`));
        log('10 keys reached the session:', JSON.stringify(got), '| after:', JSON.stringify(after));
        if (got !== '\x1b/1?c,rj' || !after.open || after.sheet || after.help || !after.studio) throw new Error(`keys typed in the console did not all go to the session: ${JSON.stringify({ got, after })}`);
        const tiny = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('#chat button')].filter((b) => b.offsetParent).map((b) => [b.getAttribute('aria-label') || b.textContent.trim(), b.getBoundingClientRect().height]).filter(([, h]) => h < 28))`));
        log('10 controls under 28px in the console:', JSON.stringify(tiny)); if (tiny.length) throw new Error(`controls under 28px in the console: ${JSON.stringify(tiny)}`);
      }
      const first = sizes(); log('9a attached, the session drew at:', first.at(-1), '| console', await js(`con.term.cols + 'x' + con.term.rows`));
      if (!first.length) throw new Error('the stand-in session never drew');
      // 9b hidden and shown again: the session repaints, though the size is the same
      let n = sizes().length;
      await js(`(() => { chat.open = false; renderChat(); })()`); await wait(400); await js(`(() => { chat.open = true; renderChat(); })()`);
      const shown = await repainted(n); log('9b shown again → repaint:', shown);
      if (!shown) throw new Error('showing the console again did not repaint the session');
      // 9c a local resize that ends where it began (a banner coming and going) still repaints
      await wait(500); n = sizes().length;
      await js(`(() => { const c = con.term.cols, r = con.term.rows; con.term.resize(c - 6, r - 2); setTimeout(() => con.term.resize(c, r), 40); })()`);
      const back = await repainted(n); log('9c resize and back → repaint:', back);
      if (!back) throw new Error(`a local resize that ended at the same size left the rewrapped text: ${await nudges()}`);
      // 9d back to the window after a while away repaints; a quick click away and back does not
      await js(`window.dispatchEvent(new Event('focus'))`); await wait(700); n = sizes().length; // settle any real focus change first
      await js(`(() => { window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus')); })()`);
      const quick = await repainted(n, 800); if (quick) log('   sizes the session got:', sizes().slice(n).join(' '), '| host', await js(`JSON.stringify([document.querySelector('#chat-console').style.width, document.querySelector('#chat-console').style.height, !!document.querySelector('#chat .c-banner')])`)); log('9d quick blur and focus → repaint:', quick);
      if (quick) throw new Error(`a quick click away and back repainted the session: ${await nudges()}`);
      await js(`window.dispatchEvent(new Event('blur'))`); await wait(1200); n = sizes().length;
      await js(`window.dispatchEvent(new Event('focus'))`);
      const focus = await repainted(n); log('9d back after a second away → repaint:', focus);
      if (!focus) throw new Error('coming back to the window did not repaint the session');
      // 9e a steady console sends nothing on its own
      await wait(600); n = sizes().length; await wait(1200);
      log('9e idle → size messages:', sizes().length - n);
      if (sizes().length !== n) throw new Error(`the console resized the session while nothing changed: ${await nudges()} | session sizes ${sizes().slice(n - 1).join(' ')} | banner ${await js(`document.querySelector('#chat .c-banner')?.className ?? 'none'`)}`);
      // 10 close kills only the attach: the drawer goes, the session stays listed; reopening attaches again by itself
      {
        const listed = () => js(`window.lab.coordination().then((c) => c.coordinator?.job ?? null)`);
        await js(`document.querySelector('#chat [aria-label="Close the panel (the session keeps running)"]').click()`); await wait(500);
        const closed = JSON.parse(await js(`JSON.stringify({ open: chat.open, attached: con.attached })`)); const still = await listed();
        await js(`openChat()`); await until(`con.attached`, 8000);
        log('10 close → drawer:', closed.open, '| attached:', closed.attached, '| session still listed:', still, '| reopened attaches by itself: true');
        if (closed.open || closed.attached || !still) throw new Error(`close did more than detach: ${JSON.stringify({ closed, still })}`);
        // popout: the panel lets go, then a terminal window attaches to the same session
        await js(`document.querySelector('#chat [aria-label="Open in its own window"]').click()`);
        let term = ''; for (let i = 0; i < 30 && !term; i++) { await wait(100); try { term = fs.readFileSync(process.env.TEST_LAB_TERMINAL_LOG, 'utf8').trim(); } catch { /* not yet */ } }
        const pop = JSON.parse(await js(`JSON.stringify({ attached: con.attached, open: chat.open })`));
        log('10 popout → terminal ran:', term, '| panel attached:', pop.attached);
        const argv = term ? JSON.parse(term.split('\n').at(-1)) : [];
        if (pop.attached || argv.slice(-2).join(' ') !== `attach ${await listed()}`) throw new Error(`popout did not detach the panel and attach a terminal: ${JSON.stringify({ term, pop })}`);
      }
    } catch (err) { log('FAILED', err.message); }
    app.quit();
  });
};
