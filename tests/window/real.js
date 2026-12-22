// Real mouse and key events for the window checks, through the debugger protocol: element.click() skips the mousedown and
// the `change` before it, so it cannot see a click that the page loses. Nothing leaves the window: the openers are sealed.
const { shell } = require('electron');
module.exports = (win) => {
  const sealed = []; for (const k of ['openExternal', 'openPath', 'showItemInFolder']) shell[k] = (what) => { sealed.push([k, what]); return Promise.resolve(''); };
  const wc = win.webContents; const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const js = (c) => wc.executeJavaScript(c, true);
  // a window that takes no input never answers: said after a while instead of hanging the whole run
  const cdp = (m, p) => { let t; return Promise.race([wc.debugger.sendCommand(m, p), new Promise((_, no) => { t = setTimeout(() => no(new Error(`the window does not answer ${m}`)), 20000); })]).finally(() => clearTimeout(t)); };
  const until = async (code, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code).catch(() => null); if (v) return v; await wait(60); } throw new Error(`timed out: ${code.slice(0, 140)}`); };
  const start = async () => { wc.debugger.attach('1.3'); await cdp('Emulation.setFocusEmulationEnabled', { enabled: true }); };
  // the middle of a visible element, once it is there, has stopped moving and nothing covers it (a slow machine draws later)
  const find = async (sel, ms = 8000) => {
    const look = () => js(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.checkVisibility()); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2; const at = document.elementFromPoint(x, y); return { x, y, covered: !(at && (e.contains(at) || at.contains(e))) }; })()`).catch(() => null);
    const t = Date.now(); let was = null;
    for (;;) {
      const p = await look(); if (p && !p.covered && was && was.x === p.x && was.y === p.y) return p;
      if (Date.now() - t > ms) throw new Error(`${!p ? 'nothing visible to click' : p.covered ? 'something covers' : 'it never stops moving'} after ${ms / 1000} s: ${sel}`);
      was = p; await wait(40);
    }
  };
  const at = async (x, y, { times = 1, hold = 80 } = {}) => { await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); for (let i = 1; i <= times; i++) { await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: i }); await wait(hold); await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: i }); } await wait(150); };
  const click = async (sel, o) => { const p = await find(sel); await at(p.x, p.y, o); };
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
