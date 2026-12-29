// Real mouse and key events for the window checks, so focus, covered buttons, lost clicks and keyboard routing are
// tested as a person meets them: element.click() and dispatched events skip the mousedown, the `change` before it and
// the focus. Nothing leaves the window: what would open outside it (a browser, Finder, a file dialog) is recorded
// instead. Two ways in, one file:
//   require('./real.js')(win)                       through the debugger protocol (Input.dispatch…): the clicks step
//   require('./real.js')(win, { input: 'events' })  as the system sends them (webContents.sendInputEvent), with the
//                                                   terminal-aware helpers of the sessions steps
'use strict';
const { shell } = require('electron');
// the rows of a list have just moved: a press now would count for what stood there before (renderer/steady.js)
const MOVED = `typeof moves !== 'undefined' && moves.some((m) => Date.now() - m.at < SEEN_MS)`;
const viaProtocol = (win) => {
  const sealed = []; for (const k of ['openExternal', 'openPath', 'showItemInFolder']) shell[k] = (what) => { sealed.push([k, what]); return Promise.resolve(''); };
  const wc = win.webContents; const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const js = (c) => wc.executeJavaScript(c, true);
  // a window that takes no input never answers: said after a while instead of hanging the whole run, with what tells a page
  // that hangs from a window that no longer draws (a move of the mouse waits for the next frame)
  const looks = () => Promise.race([js(`new Promise((ok) => { let n = 0; const f = () => { n += 1; requestAnimationFrame(f); }; requestAnimationFrame(f); setTimeout(() => ok('page scripts answer, ' + n + ' frames in a second, the page is ' + document.visibilityState + (document.querySelector('#overlay .dialog, #coord-dialog') ? ', a question is open' : '')), 1000); })`).catch((err) => `page scripts fail: ${err.message}`), wait(5000).then(() => 'page scripts do not answer either')]);
  const cdp = (m, p) => { let t; return Promise.race([wc.debugger.sendCommand(m, p), new Promise((_, no) => { t = setTimeout(async () => { const what = await looks(); no(new Error(`the window does not answer ${m} (${what}, the window is ${win.isDestroyed() ? 'gone' : win.isVisible() ? 'shown' : 'not shown'})`)); }, 20000); })]).finally(() => clearTimeout(t)); };
  const until = async (code, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code).catch(() => null); if (v) return v; await wait(60); } throw new Error(`timed out: ${code.slice(0, 140)}`); };
  const start = async () => { wc.debugger.attach('1.3'); await cdp('Emulation.setFocusEmulationEnabled', { enabled: true }); };
  // the middle of a visible element, once it is there, has stopped moving and nothing covers it (a slow machine draws later)
  const find = async (sel, ms = 8000) => {
    const look = () => js(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.checkVisibility()); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2; const at = document.elementFromPoint(x, y); return { x, y, covered: !(at && (e.contains(at) || at.contains(e))) }; })()`).catch(() => null);
    const t = Date.now(); let was = null;
    for (;;) {
      const p = await look(); if (p && !p.covered && was && was.x === p.x && was.y === p.y && !(await js(MOVED))) return p;
      if (Date.now() - t > ms) throw new Error(`${!p ? 'nothing visible to click' : p.covered ? 'something covers' : 'it never stops moving'} after ${ms / 1000} s: ${sel}`);
      was = p; await wait(40);
    }
  };
  const at = async (x, y, { times = 1, hold = 80 } = {}) => { await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); for (let i = 1; i <= times; i++) { await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: i }); await wait(hold); await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: i }); } await wait(150); };
  // the pointer goes there first, and the press comes where the element is then, as a hand does it: what came in between the
  // look and the press moved it away
  const click = async (sel, o) => { const p = await find(sel); await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y }); const q = await find(sel); await at(q.x, q.y, o); };
  const KEYS = { Enter: [13, '\r'], Tab: [9], Escape: [27], ' ': [32, ' '], Backspace: [8] };
  const key = async (k) => { const [vk, text] = KEYS[k] ?? [k.toUpperCase().charCodeAt(0), k]; const o = { key: k, code: k === ' ' ? 'Space' : k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: vk }; await cdp('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...o, ...(text ? { text, unmodifiedText: text } : {}) }); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...o }); await wait(90); };
  const insert = (text) => cdp('Input.insertText', { text });
  // click into a box, replace what is in it; focus stays there, as it does for a person
  const type = async (sel, v) => { await click(sel); await js('document.activeElement.select?.()'); if (v === '') await key('Backspace'); else await insert(v); await wait(50); };
  // choose in a dropdown with the keyboard's focus on it, as the native list does when it closes
  const pick = async (sel, v) => { await js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.focus(); e.value = ${JSON.stringify(String(v))}; if (e.value !== ${JSON.stringify(String(v))}) throw new Error('no such option'); for (const n of ['input', 'change']) e.dispatchEvent(new Event(n, { bubbles: true })); })()`); await wait(200); };
  const focus = () => js(`(() => { const e = document.activeElement; if (!e || e === document.body) return 'page'; return e.id || e.dataset.b || e.dataset.access || e.dataset.part || (e.dataset.s ?? e.dataset.sheet ?? e.dataset.q ?? e.tagName.toLowerCase()) + (e.dataset.name ?? e.dataset.key ? ':' + (e.dataset.name ?? e.dataset.key) : ''); })()`);
  const text = (sel) => js(`([...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.checkVisibility())?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
  return { sealed, wait, js, cdp, until, start, find, at, click, key, insert, type, pick, focus, text };
};
const viaEvents = (win) => {
  const electron = require('electron');
  const wc = win.webContents; const opened = [];
  for (const k of ['openExternal', 'openPath', 'showItemInFolder']) electron.shell[k] = (...a) => { opened.push([k, ...a]); return Promise.resolve(''); };
  for (const k of ['showOpenDialog', 'showSaveDialog', 'showMessageBox']) electron.dialog[k] = () => { opened.push([k]); return Promise.resolve({ canceled: true, filePaths: [], response: 0 }); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => wc.executeJavaScript(code, true);
  // a window that is never shown has no focus of its own: the page is told it has it, or no key would land anywhere
  let on = false;
  const focusOn = async () => { if (on) return; const d = wc.debugger; if (!d.isAttached()) d.attach('1.3'); await d.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }); on = true; };
  const done = () => { try { if (wc.debugger.isAttached()) wc.debugger.detach(); } catch { /* window gone */ } };
  // the centre of the first visible match, and what is on top there (hit: the element itself or something inside it)
  const rect = (sel, nth = 0) => js(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].filter((x) => x.getClientRects().length)[${nth}]; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); const x = Math.round(r.left + r.width / 2); const y = Math.round(r.top + r.height / 2); const top = document.elementFromPoint(x, y); return { x, y, left: r.left, right: r.right, top: r.top, bottom: r.bottom, hit: !!top && (top === e || e.contains(top)), topIs: top ? (top.id ? '#' + top.id : top.tagName + '.' + String(top.className).slice(0, 30) + (top.closest('[id]') ? ' in #' + top.closest('[id]').id : '')) + ' at ' + x + ',' + y + ' of ' + innerWidth : null }; })()`);
  const mouseAt = async (x, y) => { wc.sendInputEvent({ type: 'mouseMove', x, y }); await wait(20); wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 }); wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 }); await wait(80); };
  // a click where the element is; refuses when something else covers that point (a person could not click it either)
  const click = async (sel, { nth = 0 } = {}) => { await focusOn(); for (let i = 0; i < 40 && await js(MOVED); i += 1) await wait(50); const r = await rect(sel, nth); if (!r) throw new Error(`nothing to click: ${sel}`); if (!r.hit) throw new Error(`${sel} is covered by ${r.topIs}`); await mouseAt(r.x, r.y); return r; };
  const key = async (k, modifiers = []) => { await focusOn(); wc.sendInputEvent({ type: 'keyDown', keyCode: k, modifiers }); if (k.length === 1 && !modifiers.some((m) => ['control', 'meta', 'alt'].includes(m))) wc.sendInputEvent({ type: 'char', keyCode: k, modifiers }); wc.sendInputEvent({ type: 'keyUp', keyCode: k, modifiers }); await wait(60); };
  const type = async (text) => { for (const ch of text) await key(ch); };
  // where the keyboard is
  const focusIs = () => js(`(() => { const a = document.activeElement; return a?.closest?.('#session-console') ? 'session terminal' : a?.closest?.('#chat-console') ? 'coordinator console' : (a?.tagName ?? 'none') + (a?.id ? '#' + a.id : ''); })()`);
  const size = async (w, h = 900) => { win.setContentSize(w, h); for (let i = 0; i < 40 && (await js('innerWidth')) !== w; i += 1) await wait(50); await js(`window.dispatchEvent(new Event('resize'))`); await wait(350); };
  return { focusOn, done, rect, mouseAt, click, key, type, focusIs, size, opened, wait, js };
};
module.exports = (win, { input = 'protocol' } = {}) => (input === 'events' ? viaEvents(win) : viaProtocol(win));
