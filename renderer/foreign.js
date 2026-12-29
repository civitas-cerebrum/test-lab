/* Text that is not Test Lab's own: documents, comments, what a session says, tickets, evidence. It is shown, and it is
   never a part of the window that does something. Two walls, neither of which counts on the other:
   1. safeHtml() is the one place that turns such a text into HTML. Of it stay words, their form, links to web pages and,
      in a document, pictures that are in the document itself. No other file cleans HTML or reads Markdown for the page
      (tests/foreign.test.js looks).
   2. What it gives stands in an element marked data-foreign, and nothing in the window takes an element inside such a one
      for its own: every event from there reaches the handlers as one of the marked element, which is ours. A link is opened
      here, a web address only. This file is loaded before every file with a handler, so it is asked first.
   Text that is not Markdown goes through esc(), as everywhere. */
'use strict';
((root) => {
  const TAGS = ['a', 'b', 'blockquote', 'br', 'code', 'dd', 'del', 'details', 'div', 'dl', 'dt', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'mark', 'ol', 'p', 'pre', 's', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul', 'wbr'];
  const ATTRS = ['align', 'alt', 'colspan', 'href', 'rowspan', 'src', 'start'];
  // where a link leads, said by us: the computer first, as an address can begin with the name of another one
  const leads = (u) => { const all = u.href; return `${u.host}: ${all.length > 300 ? `${all.slice(0, 300)}…` : all}`; };
  const PICTURE = /^data:image\/(?:png|jpe?g|gif|webp|bmp|avif);base64,/i;
  let own = null; // an instance of its own: nobody else's settings or hooks count here
  function clean(html, pictures) {
    own ??= root.DOMPurify(root);
    const box = document.createElement('template'); // (inert: a picture that goes is not even asked for)
    box.innerHTML = html; for (const i of box.content.querySelectorAll('input[type=checkbox]')) i.replaceWith(i.hasAttribute('checked') ? '\u2611' : '\u2610'); // (a list of tasks: done or not is part of what it says)
    box.innerHTML = own.sanitize(box.innerHTML, { ALLOWED_TAGS: TAGS, ALLOWED_ATTR: ATTRS, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false });
    for (const img of box.content.querySelectorAll('img')) if (!pictures || !PICTURE.test(img.getAttribute('src') ?? '')) img.remove();
    for (const a of box.content.querySelectorAll('a')) { const u = root.webAddress(a.getAttribute('href')); if (u) a.title = leads(u); else a.replaceWith(...a.childNodes); } // (its words stay)
    return box.innerHTML;
  }
  // jira: as Jira will show it (jira-text.js), else as Markdown. pictures: those in the document itself may stay. cls, attrs:
  // of the element around it, written by Test Lab.
  const inner = (text, { jira = false, pictures = false } = {}) => clean(jira ? root.jiraText(text ?? '') : root.mdHtml(text ?? ''), pictures);
  const safeHtml = (text, o = {}) => `<div class="md${o.cls ? ` ${o.cls}` : ''}" ${o.attrs ? `${o.attrs} ` : ''}data-foreign>${inner(text, o)}</div>`;
  const safeInto = (el, text, o) => { el.setAttribute('data-foreign', ''); el.innerHTML = inner(text, o); };

  // the marked element around it, the outermost; null for one of ours (the marked element itself is)
  const boxOf = (t) => { let box = null; for (let el = t?.nodeType === 1 ? t : t?.parentElement; el; el = el.parentElement) if (el.hasAttribute?.('data-foreign')) box = el; return box === t ? null : box; };
  const as = (e, box) => Object.defineProperty(e, 'target', { value: box, configurable: true });
  const press = (e) => {
    const t = e.target; const box = boxOf(t); if (!box) return;
    const a = t.closest('a[href]'); const link = a && box.contains(a) ? a.getAttribute('href') : null;
    // a fold may be opened; anything else a press could do of itself (a form, a label's box, a link) is not done
    if (link || !t.closest('summary') || t.closest('button, input, select, textarea, label, option')) e.preventDefault();
    const u = root.webAddress(link); if (u && (e.type === 'click' || e.button === 1)) root.lab.openExternal(u.href);
    as(e, box);
  };
  const seen = (e) => { const t = e.target; const box = boxOf(t); if (!box) return; if (e.type.startsWith('key') && t.matches('input, select, textarea, [contenteditable]')) { e.stopImmediatePropagation(); return; } as(e, box); };
  const none = (e) => { if (!boxOf(e.target)) return; e.stopImmediatePropagation(); if (['submit', 'reset', 'drop', 'beforeinput'].includes(e.type)) e.preventDefault(); };
  const on = (kinds, act) => { for (const k of kinds) root.addEventListener(k, act, { capture: true }); };
  on(['click', 'auxclick'], press);
  on(['dblclick', 'contextmenu', 'pointerdown', 'pointerup', 'pointermove', 'pointercancel', 'mousedown', 'mouseup', 'mousemove', 'mouseover', 'mouseout', 'wheel', 'touchstart', 'touchend', 'keydown', 'keyup', 'keypress', 'focusin', 'focusout', 'toggle', 'beforetoggle', 'scroll', 'selectstart'], seen);
  on(['change', 'input', 'beforeinput', 'invalid', 'submit', 'reset', 'formdata', 'drag', 'dragstart', 'dragend', 'dragenter', 'dragleave', 'dragover', 'drop', 'paste', 'compositionstart', 'compositionend', 'command'], none);
  Object.assign(root, { safeHtml, safeInto });
})(window);
