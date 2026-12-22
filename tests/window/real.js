// Real input for the window checks: mouse and key events sent to the hidden window as the system would send them
// (webContents.sendInputEvent), so focus, covered buttons and keyboard routing are tested as a person meets them.
// element.click() and dispatched events skip all three. Nothing leaves the window: what would open outside it
// (a browser, Finder, a file dialog) is recorded instead.
'use strict';
module.exports = (win) => {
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
  const click = async (sel, { nth = 0 } = {}) => { await focusOn(); const r = await rect(sel, nth); if (!r) throw new Error(`nothing to click: ${sel}`); if (!r.hit) throw new Error(`${sel} is covered by ${r.topIs}`); await mouseAt(r.x, r.y); return r; };
  const key = async (k, modifiers = []) => { await focusOn(); wc.sendInputEvent({ type: 'keyDown', keyCode: k, modifiers }); if (k.length === 1 && !modifiers.some((m) => ['control', 'meta', 'alt'].includes(m))) wc.sendInputEvent({ type: 'char', keyCode: k, modifiers }); wc.sendInputEvent({ type: 'keyUp', keyCode: k, modifiers }); await wait(60); };
  const type = async (text) => { for (const ch of text) await key(ch); };
  // where the keyboard is
  const focusIs = () => js(`(() => { const a = document.activeElement; return a?.closest?.('#session-console') ? 'session terminal' : a?.closest?.('#chat-console') ? 'coordinator console' : (a?.tagName ?? 'none') + (a?.id ? '#' + a.id : ''); })()`);
  const size = async (w, h = 900) => { win.setContentSize(w, h); for (let i = 0; i < 40 && (await js('innerWidth')) !== w; i += 1) await wait(50); await js(`window.dispatchEvent(new Event('resize'))`); await wait(350); };
  return { focusOn, done, rect, mouseAt, click, key, type, focusIs, size, opened, wait, js };
};
