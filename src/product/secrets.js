// The one check for secrets in anything Test Lab sends: comments, bugs, pull-request comments and the text files that go
// along. It returns what to say about each find, naming the key and never the value; [] when there is nothing. A zip (a
// trace, say) is looked into for the project's own secrets and for keys that are known by their form; so are
// the bytes of a real picture, video or PDF, but not what it shows or has packed. It works in the app's own process, so a long
// text is taken in pieces and given up when its time is over, which is said as a find: what was not looked through waits.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { shownText } = require('../../renderer/jira-text.js');

const SHAPES = [
  [/-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/, 'a private key'], [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/, 'an AWS key'], [/\b(?:gh[pousr]_[A-Za-z0-9]{20,2000}|github_pat_\w{20,2000})/, 'a GitHub token'], [/\bglpat-[\w-]{16,2000}/, 'a GitLab token'],
  [/\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,2000}|\bwhsec_[A-Za-z0-9+/]{16,2000}/, 'a payment provider key'], [/\bsk-[A-Za-z0-9_-]{20,2000}/, 'an API key'], [/\btlp_[\w-]{20,2000}/, 'the coordinator\'s proof'], [/\bnpm_[A-Za-z0-9]{30,2000}/, 'an npm token'], [/\bxox[abeprs]-[\w-]{10,2000}|hooks\.slack\.com\/services\/\w+\/\w+\/\w{8,2000}/, 'a Slack token'],
  [/\bPuTTY-User-Key-File-\d:/, 'a PuTTY key'],
  [/\bATATT[\w=-]{20,2000}/, 'an Atlassian token'], [/\bAIza[\w-]{30,2000}|\bya29\.[\w-]{20,2000}|\bGOCSPX-[\w-]{20,2000}/, 'a Google key'], [/\bSG\.[\w-]{16,2000}\.[\w-]{16,2000}/, 'a mail service key'], [/\bshp(?:at|ss|ca|pa)_[a-f0-9]{24,2000}/i, 'a shop token'],
  [/\bSK[0-9a-f]{32}\b/, 'a Twilio key'], [/(?<!\d)\d{8,10}:AA[\w-]{30,2000}/, 'a Telegram bot token'], [/\bhf_[A-Za-z0-9]{30,2000}/, 'a Hugging Face token'], [/\bdo[opr]_v1_[a-f0-9]{64}\b/, 'a DigitalOcean token'],
  [/[?&;](?:X-(?:Amz|Goog)-(?:Signature|Security-Token)|sig|signature)=(?=[^\s&"'<>]{0,2000}?\d)[\w%+/.=-]{16,2000}/i, 'a signed link'],
  [/\beyJ[\w-]{8,2000}\.[\w-]{8,2000}\.[\w-]{8,2000}/, 'a signed token (JWT)'], [/\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s/:@]{1,200}:(?!\*+@|•+@|\$|<)[^\s/@]{1,200}@/i, 'a sign-in inside a URL'], [/\bcurl\b[^\n]{0,400}?\s(?:-u|--user)[ =]{1,9}["']?[^\s:"']{1,200}:(?!\$|<|\*|•)[^\s"']{3,2000}/i, 'a sign-in for curl'],
];

// A key's name in its parts: WALLET_PASSWORD_EU, accessToken and x-api-key alike.
const partsOf = (key) => key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const PASS = /passw(?:or)?d|passcode|passphrase|^pwd$|wachtwoord|passwort|kennwort|contrase|secret/;
const NOT_KEY = /^(?:monkey|turkey|hockey|jockey|donkey|whiskey|turnkey|hotkey|okey|passkey)$/;
// keys that open something, by the word before them; any other "…Key" is a name for a thing (sortKey, translationKey)
const OPENS = /^(?:api|app|access|secret|private|auth|client|encryption|signing|signature|license|licence|service|master|ssh|account|subscription|shared|admin|server|security|webhook)$/;
// words after the secret's own that make the value something about it, not the secret
const ABOUT = /^(?:type|types|status|state|method|mode|name|names|username|user|users|email|banner|consent|policy|settings|preferences|field|fields|input|label|button|placeholder|text|title|message|error|errors|reset|count|counts|length|size|limit|ttl|timeout|expiry|expires|expired|expiration|expire|url|uri|endpoint|file|path|dir|host|domain|enabled|disabled|required|valid|step|page|flow|provider|version|check|result|id|ids|index|number|at|in|storage|store|refresh|rotation|usage|screen|dialog|form|link|show|visible|strength|rule|rules|format|algorithm|scope|scopes|issuer|audience|duration|age|menu|wait|ms|millis|seconds|minutes|until|states|jar|sheet)$/;
// what kind of key this is: 'pass' a password (any value counts), 'open' another secret, 'weak' only a value that looks
// random counts, null not one
const kinds = new Map(); // the same few names come back all through a log; emptied after each text
function kindOf(key) { let k = kinds.get(key); if (k === undefined) { k = kindOfName(key); kinds.set(key, k); } return k; }
function kindOfName(key) {
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z0-9-]+\.[a-z]{2,6}$/.test(key)) return 'weak'; // a host's or a package's name
  const p = partsOf(key); let kind = null; let at = -1;
  p.forEach((w, i) => {
    let k = null;
    if (PASS.test(w)) k = 'pass'; else if (w === 'pin' || w === 'otp' || w === 'cvc' || w === 'cvv') k = 'pin';
    else if (w === 'pass') k = i > 0 ? 'pass' : p.length === 1 ? 'bare' : null; // on its own mostly "pass: 14/15"
    else if (/tokens?$|cookies?$|^session$|session$|^sid$|^jsessionid$|^o?auth\d?$|^authorization$|^authentication$|^credentials?$/.test(w)) k = 'open';
    else if (/keys?$/.test(w) && !NOT_KEY.test(w)) k = OPENS.test(w.replace(/keys?$/, '')) || (/^keys?$/.test(w) && i > 0 && OPENS.test(p[i - 1])) ? 'open' : 'weak';
    if (k && !(kind && k === 'weak')) { kind = k; at = i; }
  });
  if (!kind) return null;
  if (kind === 'open' && p.length === 1 && /^(?:tokens|cookies|sessions)$/.test(p[0])) return 'weak';
  return p.slice(at + 1).some((w) => ABOUT.test(w)) ? 'weak' : kind;
}
// a value that says something about the secret, or stands for it
const WORDS = new Set(('true false null undefined none nil empty blank yes no on off ok okay unset set missing absent present required optional needed valid invalid correct incorrect wrong right expired active inactive refreshed renewed revoked rejected accepted declined allowed denied refused enabled disabled shown hidden visible invisible masked redacted removed filtered secret password token cookie session key string number boolean object array any unknown default production staging development test local prod dev '
  + 'passed failed pass fail works working broken blocked skipped pending done success successful error unauthorized authorized forbidden kept saved stored cleared deleted reset changed unchanged updated same different new old bearer basic digest cookies tokens sessions n/a tbd todo free strong weak short long once twice card oauth oauth1 oauth2 oauth2.0 oidc saml saml2 sso jwt mfa 2fa totp').split(' '));
const PLACEHOLDER = /^(?:\$\{.*|\$\(.*|\$[A-Z_][A-Z0-9_]*$|%[A-Z_]\w*%?$|\{\{.*|<.*|\[.*|\(.*|process\.env\b.*|os\.environ\b.*|import\.meta\b.*|secrets\.[A-Za-z_]+$|(?:your|the|example|put|insert|replace|redacted|masked|removed|placeholder)[-_ ].*|\.{2,}|…+)$/i;
const isDate = (v) => /^\d{4}-\d\d-\d\d(?:T[\d:.]+Z?)?$/.test(v);
const code = (v) => /^[A-Za-z_$][\w$.]*\(/.test(v) || (/^[a-z]\w*(?:\.[A-Za-z_]+)+$/.test(v) && !/\d/.test(v)); // getToken(user), user.token
const nothing = (v) => code(v) || hollow(v);
const hollow = (v) => v.length < 4 || WORDS.has(v.toLowerCase().replace(/[.,;:!?]+$/, '')) || PLACEHOLDER.test(v) || /^(.)\1*$/.test(v) || /^[*•x.\-_=]+$/i.test(v) || /••|\*\*\*/.test(v)
  || /^[A-Z][A-Z0-9]+-\d+$/.test(v) || isDate(v) || /^(?:https?|file):\/\/[^?]*$/i.test(v) || /^(?:~|\.{1,2})?\/[\w.-]+\//.test(v) && !/[A-Za-z0-9+/]{32,}/.test(v) && !/\d/.test(v);
const mixed = (v) => /\d/.test(v) && /[A-Za-z]/.test(v);
const randomish = (v) => !nothing(v) && ((v.length >= 8 && v.split(/[-_./:%]+/).some((x) => x.length >= 8 && mixed(x) && !/^[a-z]+\d{1,4}$/i.test(x))) || (v.length >= 20 && mixed(v) && !/\s/.test(v) && v.split(/[-_./:%]+/).filter((x) => /^[a-z]+$/i.test(x) || /^\d+$/.test(x)).length === 0) || (/^[A-Za-z0-9+/]{32,}={0,2}$/.test(v) && /[a-z]/.test(v) && /[A-Z]/.test(v)));

// kind and value -> a secret. exact: the value is clearly the key's (quoted, KEY=value, a flag); otherwise it stands in a
// sentence or a YAML line, where a word that follows is usually prose. alone: nothing follows it on its line.
function counts(kind, value, { exact = false, alone = false } = {}) {
  let v = value.trim().replace(/^(?:bearer|basic|digest|token)\s+/i, ''); if (/\s/.test(v)) return v.split(/[\s;,]+/).some((x) => { const m = x.split('='); return randomish(m[m.length - 1]) || randomish(x); });
  if (!exact) v = v.replace(/[.,;:!?)]+$/, '');
  if (kind === 'pin') return /^\d{3,12}$/.test(v) && !/^(.)\1*$/.test(v);
  if (nothing(v)) return false;
  if (kind === 'weak') return randomish(v) && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(v) && !/^\d{8,14}[-_.][0-9a-f]{7,12}$/i.test(v); // an id; a build's time and commit
  if (kind === 'bare') return typed(v) && !hexId(v);
  if (kind === 'open') { if (/^[\d.,]+$/.test(v)) return v.length >= 6 && exact; return exact ? true : randomish(v) || (v.length >= 6 && mixed(v) && alone); }
  if (/^\d{1,3}$/.test(v)) return false;
  return exact || alone || (v.length >= 6 && (mixed(v) || /[^A-Za-z0-9'’"-]/.test(v)));
}

const PAIR = /(?<![A-Za-z0-9_.-])(--?)?([A-Za-z_][\w.-]{0,80})(\\?["'])?([ \t]*)(:=|=>|[:=|])([ \t]*)(\\?["'])?/g;
// the text of a line on its own that could be a value: one word, out of its quotes, no key of its own
const WORD_LINE = /^[ \t]*(?:[-*>][ \t]+)?(\\?["'`])?([^\s"'`\\]{4,2000})(?:\\?["'`])?[ \t]*[}\],;]{0,9}[ \t]*\r?$/;
// looks like something a person signs in with: letters and digits that are no plain name with a number; loose: next to an e-mail address
const typed = (v, loose = false) => { const x = v.replace(/[.,;:)\]]+$/, ''); return x.length >= 6 && !/\/|\.(?:md|js|ts|tsx|json|png|jpe?g|webm|mp4|log|txt|html?|zip|ya?ml|feature)$/i.test(x) && !nothing(x) && !/^[a-z][a-z\d+.-]*:|^[/@#]|@[\w-]+\.|^\d[\d.,:TZ-]*$|^v?\d+(?:\.\d+)+/i.test(x) && !/^(?:iphone|ipad|ios|android|pixel|galaxy|mac|windows|chrome|safari|firefox|edge|node|build|version|step|page|order|ticket|h\d)/i.test(x) && mixed(x) && (randomish(x) || (/[!@#$%^&*?+=]/.test(x) && !/[(){}<>/]/.test(x)) || (loose && !/[/(){}<>]/.test(x))); };
const hexId = (v) => /^(?:[a-z]+[-_])?[0-9a-f-]{6,64}[.,;:)]*$/i.test(v); // a commit, a run's id
const to4 = (v) => /^[a-z]{3,}[24][a-z]{2,}[.,;:)]*$/.test(v); // items2buy, checkout2go
const USER_PASS = /\buser(?:name)?[ \t]{0,3}[:=][ \t]{0,3}[^\s,;|]{1,100}[\s,;|/]{1,5}pass[ \t]{0,3}[:=][ \t]{0,3}["'`]?([^\s"'`|,;]{6,200})/gi;
const ONE_TIME = /\b(OTP|(?:one[- ]time|verification|login|sign-in|sms|2fa|mfa|authenticat(?:or|ion))[ -](?:code|password|passcode|pin))\b[ \t]{0,5}(?:(?:is|was|of|[:=])[ \t]{0,5}){0,2}["'`(]{0,2}(\d{4,8})(?![\w%]|[-/.:,]\d|[ \t]{0,3}(?:ms|s|sec\w*|min\w*|hours?|days?|digits?|char\w*|times?|attempts?|tries|users?|codes?|requests?)\b)/gi;
const madeUp = (v) => /^(.)\1*$/.test(v) || '0123456789'.includes(v) || '9876543210'.includes(v) || /^20[1-4]\d$/.test(v);
// a link that lets its holder in: …/reset/<token>. Not a file's name, not a title written with dashes
const LET_IN = /:\/\/[^\s"'<>]{1,500}?\/(?:(?:password[-_]?)?reset(?:[-_]?password)?|(?:magic|login|sign-?in)[-_]?link|magic|invit(?:e|ation)s?|activat(?:e|ion)|(?:verify|confirm)(?:[-_]?(?:e?mail|account))?|recover(?:y|[-_]?(?:password|account))?|unlock)(?:\/(?:password|e?mail|account|confirm|accept|token|[a-z]{2}))?\/([\w-]{16,500})(?!\w|-|\.\w)/gi;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// the payment providers' public test cards are no secret where the text says it is a test card
const TEST_CARD = /^(?:4242424242424242|4000056655665556|5555555555554444|2223003122003222|5200828282828210|5105105105105100|378282246310005|371449635398431)$/;
const ADDRESS = '[\\w.+-]{1,64}@[\\w-]{1,60}(?:\\.[\\w-]{1,30}){1,4}';
const SIGN_IN = new RegExp(`(?<![\\w./-])(?:log(?:ged)?[ -]?in|sign(?:ed)?[ -]?in|login|creds?|credentials|user(?:name)?|account)(?![\\w./-])[ \\t]*:?[ \\t]*(?:(?:as|is|with|using)[ \\t]+)?([^\\s/:|]{1,100})(?:[ \\t]*/[ \\t]*|[ \\t]+(?:with|using|and)[ \\t]+)([^\\s"'|]{6,200})`, 'gi');
const MAIL_AND = new RegExp(`(?<![\\w.+-])${ADDRESS}(?:(:)|[ \\t]{1,4}(?:[:/|]|with|and)[ \\t]{1,4}|/)([^\\s"'|]{6,200})`, 'gi');
const MAIL_COMMA = new RegExp(`(?<![\\w.+-])${ADDRESS},[ \\t]{1,4}([^\\s"'|=]{8,200})(?![^\\s"'|])`, 'gi');
const SHORT = /(?<![\w./-])(pw|creds?|credentials|logins?|mot de passe|mdp)[ \t]*(?:[:=]|[ \t])[ \t]*["'`]?([^\s"'`|]{6,200})/gi;
const CARD = /(?<![\w.-])\d(?:[ -]?\d){12,18}(?![\w-])/g; const CARD_CODE = /\b(?:cvc2?|cvv2?|csc|cid|security code)\b[^\w\n]{0,8}(?:is |code )?\d{3,4}(?!\d)/i;
const luhn = (v) => { let n = 0; [...v.replace(/\D/g, '')].reverse().forEach((c, i) => { let x = +c; if (i % 2) { x *= 2; if (x > 9) x -= 9; } n += x; }); return n > 0 && n % 10 === 0; };
const attr = (tag, name) => new RegExp(`[\\s"']${name}\\s{0,9}=\\s{0,9}(?:"([^"]{0,2000})"|'([^']{0,2000})'|([^\\s"'>]{1,2000}))`, 'i').exec(tag)?.slice(1).find((x) => x !== undefined) ?? '';
const plainCell = (v) => v.replace(/<[^<>]{0,300}>|\*\*|`/g, '').trim();
const keyCell = (v) => { const w = plainCell(v).replace(/:$/, ''); return /^[\w .-]{2,60}$/.test(w) && w.split(' ').length < 4 ? w : null; };
const cellHas = (kind, v) => !/\s/.test(v) && /\d|[^\w-]/.test(v) && counts(kind, v, { exact: true });
// a table whose heading names a secret: its column
function columns(rows, add) { const heads = (rows[0] ?? []).map((h) => { const k = keyCell(h); return k && kindOf(k.replace(/ /g, '_')); }); heads.forEach((k, i) => { if (k) for (const x of rows.slice(1)) { const v = plainCell(x[i] ?? ''); if (v.length >= 6 && mixed(v) && !/^[\d:.TZ-]+$/.test(v) && cellHas(k, v)) add(keyCell(rows[0][i]), v); } }); }

// add(name, value) for each value that stands beside a key; from, to: only what begins there (the rest is another piece's)
function pairs(text, add0, from = 0, to = Infinity, tick = () => {}) {
  let at = 0; const add = (name, value) => add0(name, value); const all = function* (re) { tick(); for (const m of text.matchAll(re)) { tick(); at = m.index; if (at >= to) return; if (at >= from) yield m; } };
  const found = { add: (name, value) => add(name, value) };
  for (const m of all(PAIR)) {
    const kind = kindOf(m[2]); if (!kind) continue;
    const begin = m.index + m[0].length; const near = text.slice(begin, begin + 4000); const eol = near.indexOf('\n'); const line = eol < 0 ? near : near.slice(0, eol);
    const table = m[5] === '|'; const quote = m[7]; let v;
    if (!quote && !table && eol >= 0 && /^[ \t]*(?:[|>][-+]?)?\**[ \t]*\r?$/.test(line)) { // nothing after it: the line below
      const next = near.slice(eol + 1); const w = WORD_LINE.exec(next.slice(0, (next.indexOf('\n') + 1 || next.length + 1) - 1)); const mine = w && !/^[\w.-]+[:=]/.test(w[2]) && !/^[a-z]+:\/\//i.test(w[2]);
      if (mine && (w[1] ? counts(kind, w[2], { exact: true }) : randomish(w[2]) || (kind === 'pass' && typed(w[2])))) found.add(m[2], w[2]);
      continue;
    } let exact = false; let alone = false;
    if (quote) { const end = line.indexOf(quote); v = end < 0 ? line : line.slice(0, end); exact = true; }
    else if (table) { v = line.split('|')[0].trim(); if (!/\d|[^\w\s-]/.test(v)) continue; exact = !/\s/.test(v); }
    else {
      const rest = line.replace(/\s+#\s.*$/, '').trim(); alone = !/\s/.test(rest);
      if (/cookie|authorization/i.test(m[2]) && m[5] === ':' && !m[3]) { v = rest; } else { const end = rest.search(/[\s&;,"'<>)\]}|]/); v = end < 0 ? rest : rest.slice(0, end); }
      exact = (m[5] !== ':' && !m[4] && !m[6]) || (partsOf(m[2]).length > 1 && alone) || (m[5] === ':' && !m[6] && !!m[3]);
    }
    if (counts(kind, v, { exact, alone })) found.add(m[2], v);
  }
  // --password value, "password is value", "the password value works"
  for (const m of all(/(?<![\w-])--([A-Za-z][\w-]{0,60})[ \t]{1,99}(["']?)([^\s"']{1,2000})\2/g)) { const kind = kindOf(m[1]); if (kind && !m[3].startsWith('-') && counts(kind, m[3], { exact: kind !== 'weak' && (m[2] || mixed(m[3])) })) found.add(m[1], m[3]); }
  for (const m of all(/\b(password|passcode|passwd|secret|token|api key|pin)\s{1,99}(?:is\s{1,99}|was\s{1,99})?["']?([^\s"',;]{4,200})/gi)) if (/^pin$/i.test(m[1]) ? /^\d{4,8}\W?$/.test(m[2]) : mixed(m[2]) && (randomish(m[2].replace(/[.)]+$/, '')) || (PASS.test(m[1].toLowerCase()) && /^[A-Za-z]+[^A-Za-z\s]*\d+\W?$/.test(m[2]) && m[2].length >= 7))) found.add(m[1], m[2]);
  // a header or cookie kept as {"name": …, "value": …}, an XML element
  for (const m of all(/\\?"name\\?"\s{0,99}:\s{0,99}\\?"([\w.-]{1,80})\\?"\s{0,99},\s{0,99}\\?"value\\?"\s{0,99}:\s{0,99}\\?"([^"\\\n]{1,4000})/g)) { const k = kindOf(m[1]); if (k && counts(k, m[2], { exact: true })) found.add(m[1], m[2]); }
  for (const m of all(/\\?"value\\?"\s{0,99}:\s{0,99}\\?"([^"\\\n]{1,4000})\\?"\s{0,99},\s{0,99}\\?"name\\?"\s{0,99}:\s{0,99}\\?"([\w.-]{1,80})/g)) { const k = kindOf(m[2]); if (k && counts(k, m[1], { exact: true })) found.add(m[2], m[1]); }
  for (const m of all(/<([A-Za-z_][\w:.-]{0,80})(?:\s[^<>]{0,500})?>([^<>\n]{4,1000})<\/\1>/g)) { const k = kindOf(m[1]); if (k && counts(k, m[2], { exact: true })) found.add(m[1], m[2]); }
  // what people write for a sign-in: "pw: …", "creds: a/…", "login a / …", "a@b.c:…", "log in as a with …"
  for (const m of all(SHORT)) { const v = m[2].split('/').at(-1); if (typed(v)) found.add(m[1], v); }
  for (const m of all(SIGN_IN)) if (typed(m[2]) && !to4(m[2])) found.add('a sign-in', m[2]);
  for (const m of all(USER_PASS)) if (typed(m[1], true) && !hexId(m[1])) found.add('a sign-in', m[1]);
  for (const m of all(ONE_TIME)) if (!madeUp(m[2])) found.add('\0a one-time code', m[2]);
  if (text.includes('@')) for (const m of all(MAIL_AND)) if (typed(m[2], !!m[1])) found.add('a sign-in', m[2]);
  if (text.includes('@')) for (const m of all(MAIL_COMMA)) if (typed(m[1]) && !hexId(m[1])) found.add('a sign-in', m[1]);
  for (const m of all(CARD)) if (luhn(m[0]) && CARD_CODE.test(text.slice(Math.max(0, m.index - 120), m.index + m[0].length + 120)) && !(TEST_CARD.test(m[0].replace(/\D/g, '')) && /\btest[ -]?cards?\b[^\n]{0,30}$/i.test(text.slice(Math.max(0, m.index - 60), m.index)))) found.add('\0a card number with its code', m[0]);
  // a page: a filled-in field, a cell after its name, a column under its name
  if (text.includes('<')) {
    for (const m of all(/<input\b[^<>]{1,3000}/gi)) { const v = attr(m[0], 'value'); const type = attr(m[0], 'type').toLowerCase(); if (!v || /^(?:submit|button|reset|checkbox|radio|image|range|date)$/.test(type)) continue; for (const n of [attr(m[0], 'name'), attr(m[0], 'id'), type === 'password' ? 'password' : '']) { const k = n && kindOf(n); if (k && counts(k, v, { exact: true })) { found.add(n, v); break; } } }
    for (const m of all(/<(t[dh]|dt)\b[^<>]{0,300}>((?:[^<>]|<\/?(?:b|strong|em|i|code|span|p|div|label)\b[^<>]{0,200}>){1,300}?)<\/\1>\s{0,99}<(t[dh]|dd)\b[^<>]{0,300}>((?:[^<>]|<\/?(?:b|strong|em|i|code|span|p|div|pre)\b[^<>]{0,200}>){1,2000}?)<\/\3>/gi)) { const n = keyCell(m[2]); const k = n && kindOf(n.replace(/ /g, '_')); if (k && cellHas(k, plainCell(m[4]))) found.add(n, plainCell(m[4])); }
    for (const m of all(/<table\b[^<>]{0,300}>/gi)) columns(text.slice(m.index, m.index + 20000).split(/<\/table>/i)[0].split(/<tr\b[^<>]{0,300}>/i).slice(1, 60).map((x) => x.split(/<t[dh]\b[^<>]{0,300}>/i).slice(1).map((c) => c.split(/<\/t[dh]>/i)[0])), (n, v) => found.add(n, v));
  }
  if (text.includes('|')) for (const m of all(/^[ \t]*\|([^\n]{3,1000})\n[ \t]*\|[ \t:|-]{3,1000}\n/gm)) { const cells = (l) => l.replace(/\|\s*$/, '').split('|'); const rest = text.slice(m.index + m[0].length, m.index + m[0].length + 20000).split('\n'); const end = rest.findIndex((l) => !/^[ \t]*\|/.test(l)); columns([cells(m[1]), ...rest.slice(0, end < 0 ? 60 : Math.min(end, 60)).map((l) => cells(l.trim().slice(1)))], (n, v) => found.add(n, v)); }
}
const INVISIBLE = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

// The project's own values and the ways they may be written. A value that is one plain word counts only on its own, or a
// longer word that has it inside would; any other one is found in capitals, inside a longer run, URL-encoded and in base64.
const alnum = (c) => c !== undefined && /[A-Za-z0-9]/.test(c);
// The value with line breaks or spaces inside it, as it stands in the text; null when it is only words and numbers that
// follow one another ("iPhone 15 Pro"), which is ordinary text.
const PLAIN_PART = /^(?:[a-z]?[A-Z]?[a-z]*|[A-Z]+|\d+)$/;
function apart(raw, tight) {
  const re = new RegExp([...tight].map((c) => c.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')).join('[\\s\\\\]*'), 'gi');
  for (const m of raw.matchAll(re)) { const p = m[0].split(GAPS); if (p.length < 2) continue; if (!p.every((x) => PLAIN_PART.test(x)) || m[0].replace(GAPS, '').length / p.length < 2) return m[0]; }
  return null;
}
// what a page's own spelling of a sign stands for (&#95;, &amp;)
const PAGE = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unpage = (t) => t.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|lt|gt|quot|apos|nbsp));/gi, (x, d, h, n) => { if (n) return PAGE[n.toLowerCase()]; const c = d ? Number(d) : parseInt(h, 16); return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : x; });
const forms = new WeakMap(); const GAPS = /[\s\\]+/g;
function formsOf(k) {
  let f = forms.get(k); if (f) return f; const value = k.value.normalize('NFC'); const low = value.toLowerCase(); const strong = k.value.length >= 8 && !/^[A-Za-z]+(?:[ -][A-Za-z]+)*$/.test(k.value) && !/^[\d\W]+$/.test(k.value);
  const json = JSON.stringify(value).slice(1, -1); const parts = [];
  for (const w of new Set([k.value, value, value.normalize('NFD')])) for (const o of [0, 1, 2]) { const b = Buffer.concat([Buffer.alloc(o), Buffer.from(w)]); const c = b.toString('base64').slice([0, 2, 3][o], Math.floor((b.length * 8) / 6)); if (c.length >= 10) { parts.push(c); const u = c.replace(/\+/g, '-').replace(/\//g, '_'); if (u !== c) parts.push(u); } }
  // the value in hex; and without the breaks and spaces somebody may have put into it
  const hex = k.value.length >= 8 ? Buffer.from(k.value).toString('hex') : null; const tight = low.replace(GAPS, '');
  f = { low, strong, hex, tight: strong && tight.length >= 8 ? tight : null, json: json === value ? null : json.toLowerCase(), b64: parts }; forms.set(k, f); return f;
}
const decode = (t) => t.replace(/(?:%[0-9a-f]{2}){1,2000}/gi, (x) => { try { return decodeURIComponent(x); } catch { return x; } });
function knownFinds(raw, known, hit, tick) {
  if (!known.length) return; const low = raw.toLowerCase(); const views = [[low, raw]];
  if (raw.includes('%')) { const one = decode(raw); if (one !== raw) { const two = decode(one); for (const v of new Set([one, two, two.replace(/\+/g, ' ')])) views.push([v.normalize('NFC').toLowerCase(), null]); } } else if (raw.includes('+')) views.push([low.replace(/\+/g, ' '), null]);
  if (/\*\*|`/.test(raw)) views.push([low.replace(/\*\*|`/g, ''), null]);
  if (raw.includes('\\')) views.push([low.replace(/\\(?=[^\w\s])|\\(?=_)/g, ''), null]);
  if (raw.includes('&') && /&(?:#|\w{2,4};)/.test(raw)) views.push([unpage(raw).normalize('NFC').toLowerCase(), null]);
  let tight = null; // made once, when a value asks for it
  for (const k of known) {
    tick(); const f = formsOf(k); let done = false;
    for (const [v, own] of views) { for (const w of f.json ? [f.low, f.json] : [f.low]) for (let i = v.indexOf(w); i >= 0 && !done; i = v.indexOf(w, i + 1)) if (f.strong || (!alnum(v[i - 1]) && !alnum(v[i + w.length]))) { done = true; hit(`the value of ${k.name}`, own ? own.slice(i, i + w.length) : null); } if (done) break; }
    if (!done) for (const b of f.b64) if (raw.includes(b)) { hit(`the value of ${k.name}`, b); done = true; break; }
    if (!done && f.hex) { const i = low.indexOf(f.hex); if (i >= 0) { hit(`the value of ${k.name}`, raw.slice(i, i + f.hex.length)); done = true; } }
    if (!done && f.tight && (tight ??= low.replace(GAPS, '')).includes(f.tight)) { const v = apart(raw, f.tight); if (v) hit(`the value of ${k.name}`, v); }
  }
}
// What is in one piece of text; hit(what, value) per find. from, to: as in pairs.
// tick: called all through the work; it throws OVER when the time is over
function finds(raw, known, hit, from, to, tick = () => {}) {
  tick(); knownFinds(raw, known, hit, tick);
  const url = raw.includes('://');
  for (const [re, what] of SHAPES) { tick(); if (what === 'a sign-in inside a URL' && !url) continue; const m = re.exec(raw); if (m) hit(what, m[0]); }
  for (const m of raw.matchAll(/\bbearer\s{1,99}([\w.~+/-]{8,4000}=*)/gi)) if (randomish(m[1])) { hit('a bearer token', m[1]); break; }
  for (const m of raw.matchAll(/\bbasic\s{1,99}([A-Za-z0-9+/]{8,4000}={0,2})/gi)) if (/^[\x20-\x7e]+:[\x20-\x7e]+$/.test(Buffer.from(m[1], 'base64').toString('latin1'))) { hit('a basic sign-in', m[1]); break; }
  if (url) for (const m of raw.matchAll(LET_IN)) { tick(); if (UUID.test(m[1]) || (mixed(m[1]) && randomish(m[1]))) { hit('a link that signs in or resets a password', m[1]); break; } }
  const bare = (t) => t.replace(/\*\*|`/g, '').replace(/contrase(?:ñ|n\u0303)a/gi, 'contrasena'); const plain = bare(raw).replace(/\uff1a/g, ':'); const moved = (n) => (n && n !== Infinity ? bare(raw.slice(0, n)).length : n);
  const say = (key, value) => {
    if (key[0] === '\0') return hit(key.slice(1), value); if (key === 'a sign-in') return hit('a user name with its password', value);
    const name = known.reduce((t, x) => t.split(x.value).join('••••••'), key).slice(0, 80); if (!secretsNamed(name)) hit(`a value for ${name}`, value);
  };
  pairs(plain, say, moved(from), moved(to), tick);
  if (/\\"\s{0,9}:\s{0,9}(?:\\r)?\\n/.test(plain)) pairs(plain.replace(/\\r/g, '').replace(/\\n/g, '\n').replace(/\\"/g, '"'), say, 0, Infinity, tick); // JSON kept as a string, its value on the next line
}
const PIECE = 32_000; const BEFORE = 200; const AFTER = 4200; const LATE = 'it could not be checked for secrets in time';
const OVER = new Error('the time is over'); const clock = (until, now) => () => { if (now() > until) throw OVER; };
// A text in Markdown is looked at as it was written and as its reader sees it: Sh0p\_pass, Sh0p&amp;pass and Sh0p**pass**
// are a password again on the ticket. GitHub also reads &#95; and shows no HTML tags or comments.
const MARKED = /[\\&*_~`[<]/; const POINT = (n) => { try { return String.fromCodePoint(n); } catch { return ''; } };
const HUB = (t) => t.replace(/<!--[\s\S]*?(?:-->|$)|<\/?[a-z][^<>]*>/gi, '').replace(/&#(?:x([0-9a-f]{1,6})|(\d{1,7}));/gi, (_, x, d) => POINT(x ? parseInt(x, 16) : Number(d))).replace(/&(quot|apos|lt|gt|nbsp|amp|lowbar|ast|hyphen|period|colon|excl|num|dollar|percnt|commat|sol|bsol|plus|equals|quest);/g, (_, n) => ({ quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', amp: '&', lowbar: '_', ast: '*', hyphen: '-', period: '.', colon: ':', excl: '!', num: '#', dollar: '$', percnt: '%', commat: '@', sol: '/', bsol: '\\', plus: '+', equals: '=', quest: '?' })[n]);
function seenAs(raw, as) {
  if (!as || !MARKED.test(raw)) return []; const jira = shownText(raw); const out = new Set([jira]); if (as === 'github') { const t = HUB(raw); out.add(HUB(jira)).add(shownText(t)); for (const re of [/\\([!-/:-@[-`{-~])|\*+|`+|~~|\[\]\([^()\s]*\)/g, /\\([!-/:-@[-`{-~])|\*\*+|`+|~~/g]) out.add(t.replace(re, (_, sign) => sign ?? '')); } // (GitHub has no limit on signs, as jira-text.js has: without them too)
  out.delete(raw); return [...out].filter((x) => x.trim());
}
// known: the values that are secret in this project, [{ name, value }]. until: when to give up, said as a find (now: the clock).
// as: who shows it, 'jira' or 'github' (a pull-request comment), or null for a text that is no Markdown (a file).
function secretsIn(text, known = [], { until = Infinity, now = Date.now, as = 'jira' } = {}) {
  const whole = String(text ?? '').replace(INVISIBLE, '').normalize('NFC'); if (!whole) return []; // (an é is one character or two: the same one here, in the values too)
  const out = new Set(); const hit = (what) => { out.add(what); }; const tick = clock(until, now);
  try {
    for (const raw of [whole, ...seenAs(whole, as).map((x) => x.normalize('NFC'))]) if (raw.length <= PIECE + AFTER) finds(raw, known, hit, 0, Infinity, tick);
    else for (let i = 0; i < raw.length && out.size < 10; i += PIECE) {
      const at = Math.max(0, i - BEFORE);
      finds(raw.slice(at, i + PIECE + AFTER), known, hit, i - at, i - at + PIECE, tick);
    }
  } catch (err) { if (err !== OVER) throw err; out.add(LATE); } finally { kinds.clear(); }
  return [...out].slice(0, 10);
}
// a "key" that is itself a token (a long random run before "=") is not repeated
const secretsNamed = (name) => name.length > 40 && randomish(name);
// A text to show in a line or a notification: the values in it covered; all of it, when what is left still has one or
// there was no time to look.
function hideSecrets(text, known = [], { now = Date.now, until = now() + 500 } = {}) {
  if (typeof text !== 'string' || !secretsIn(text, known, { until, now }).length) return text;
  try { return covered(text, known, { until, now }); } catch (err) { if (err !== OVER) throw err; return '•••••• (not shown: it could not be checked for secrets in time)'; }
}
function covered(text, known, time) {
  let t = text.replace(INVISIBLE, '').normalize('NFC'); for (let n = 0; n < 5; n += 1) { const values = new Set(); finds(t, known, (_, v) => { if (v) values.add(v); }, 0, Infinity, clock(time.until, time.now)); if (!values.size) break; for (const v of [...values].sort((a, b) => b.length - a.length)) t = t.split(v).join('••••••'); }
  return secretsIn(t, known, time).length ? '•••••• (not shown: it has a secret)' : t;
}

// A value in the ways a program writes it down: in JSON (and in JSON inside JSON), in an address, in a form that was sent, in
// a page, and in base64, on its own or inside "user:password". Longest first, so that no part of one is left standing.
// Base64 shifts with what stands before the value, so its core is taken for each of the three places it can begin at: the
// characters that the value alone decides. A short core could be an ordinary word or stand in any long line, so it needs
// six characters that are no plain word; a value of four characters is found in the other ways only. Where the value ends the
// text, its last character is known too: it goes with the core, and so do the = after it, which some programs leave out.
const spelled = new Map(); const PLAIN_WORD = /^(?:[A-Za-z]?[a-z]+|[A-Z]+|\d+)$/;
function spellings(value) {
  let l = spelled.get(value); if (l) return l;
  const json = (v) => JSON.stringify(v).slice(1, -1); const ascii = (v) => json(v).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const url = (v) => { try { return encodeURIComponent(v); } catch { return v; } }; const all = (v) => url(v).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`); const every = (v) => all(v).replace(/[-_.~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const low = (v) => v.replace(/%[0-9A-F]{2}/g, (x) => x.toLowerCase()); const plus = (v) => v.replace(/%20/g, '+');
  const page = (v, quot, apos) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, quot).replace(/'/g, apos);
  const out = new Set([value]); const add = (...v) => { for (const x of v) out.add(x); };
  for (const j of [json(value), ascii(value)]) for (const x of [j, j.replace(/\//g, '\\/')]) add(x, json(x));
  add(json(value).replace(/[<>&']/g, (c) => `\\u00${c.charCodeAt(0).toString(16)}`)); // (as a page's own data is written)
  // (which signs are written with a % differs: a browser does it one way in a sign-in, another in the path, the query and a form)
  const inUrl = []; try { const u = new URL('https://a.test/'); u.password = value; inUrl.push(u.password); u.pathname = `/-${value}`; inUrl.push(u.pathname.slice(2)); u.search = `?-${value}`; inUrl.push(u.search.slice(2)); u.hash = `#-${value}`; inUrl.push(u.hash.slice(2)); inUrl.push(new URLSearchParams([['a', value]]).toString().slice(2), encodeURI(value)); } catch { /* half a character: as it is */ }
  for (const u of [...inUrl.filter((x) => x.length >= value.length), url(value), all(value), every(value)]) for (const x of [u, plus(u)]) add(x, low(x), url(x), low(url(low(x))));
  for (const q of ['&quot;', '&#34;', '&#x22;', '"']) for (const a of ['&#39;', '&#x27;', '&apos;', '&#039;', "'"]) add(page(value, q, a));
  for (const o of [0, 1, 2]) { const b = Buffer.concat([Buffer.alloc(o), Buffer.from(value)]); const whole = b.toString('base64').slice([0, 2, 3][o]); const c = whole.slice(0, Math.floor((b.length * 8) / 6) - [0, 2, 3][o]); if (c.length < 6 || PLAIN_WORD.test(c)) continue;
    for (const x of [c, whole, whole.replace(/=+$/, '')]) for (const y of [x, x.replace(/\+/g, '-').replace(/\//g, '_')]) add(y, url(y), low(url(y))); }
  l = [...out].filter(Boolean).sort((a, b) => b.length - a.length); if (spelled.size > 500) spelled.clear(); spelled.set(value, l); return l;
}
const everySpelling = (values) => [...new Set(values.flatMap(spellings))].sort((a, b) => b.length - a.length);

const HTML = { quot: '"', '#34': '"', '#x22': '"', '#39': "'", '#x27': "'", apos: "'", lt: '<', gt: '>', nbsp: ' ', amp: '&' };
const IN_TIME = 2000; // ms for a file, or for all of a draft's
// A file is what its bytes say, never what its name says: a picture, video, sound, font or PDF is known by how it begins.
const MEDIA = [/^\x89PNG/, /^\xff\xd8\xff/, /^GIF8[79]a/, /^RIFF[^]{4}(?:WEBP|WAVE|AVI )/, /^BM[^]{4}\0\0\0\0/, /^\0\0[\x01\x02]\0[^]\0/, /^[^]{4}ftyp/, /^\x1a\x45\xdf\xa3/, /^ID3[\x02-\x04]/, /^\xff[\xfb\xf3\xf2]/, /^OggS\0/, /^fLaC\0/, /^wOF[F2]/, /^(?:\0\x01\0\0|OTTO|true|ttcf)\0/, /^%PDF-\d/, /^\0asm/];
const isMedia = (b) => { const t = b.subarray(0, 32).toString('latin1'); return MEDIA.some((re) => re.test(t)); };
const { utf16 } = require('./run-hook');
// a file's bytes as text: UTF-16 as some programs on Windows write it, with its mark or without, else UTF-8
function textOf(b) {
  const k = utf16(b); const marked = (b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff); const wide = k ? (k === 'be' ? Buffer.from(b.subarray(0, b.length & ~1)).swap16() : b).toString('utf16le') : ''; if (k && marked) return wide;
  const t = b.toString('utf8').replace(/\0/g, ''); return !k || wide === t ? t : `${t}\n${wide}`; // (without a mark it is a guess, and one zero byte is enough for it: both readings)
}
// neither text nor one of the above (a tar, a database): control characters all through it, or zero bytes in a row that are not all there is
function isBinary(b) {
  if (utf16(b)) return false; let odd = 0; let zeros = 0; let row = 0; for (const x of b) { if (x === 0) { zeros += 1; row = zeros > row ? zeros : row; } else { zeros = 0; if (x < 7 || (x > 13 && x < 27) || (x > 27 && x < 32)) odd += 1; } }
  return row === b.length ? false : row > 2 || odd > b.length / 200;
}
// What a zip has in it (a trace, a report's data): the files it is made of, unpacked one at a time, also a zip or gz in it. A
// trace has the cookies and tokens of the session it shows as a matter of course, so those hold nothing back here; the project's
// own secrets, a key known by its form and a file that is itself a sign-in do. What cannot be looked into is said.
const PASSING = new Set(['a signed link', 'a signed token (JWT)', 'a sign-in inside a URL', 'a sign-in for curl']);
const SHUT = 'it could not be looked into whole for secrets'; const ZIP_FILES = 5000; const ZIP_SIZE = 200e6; const ZIP_DEEP = 4;
// a trace has the page's own scripts in it: the words "BEGIN PRIVATE KEY" of a library, a map key every visitor gets and a name like
// sk-loading-dots-large are no secrets there
const real = (what, text, re) => [...text.matchAll(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`))].some((m) => (what === 'a private key' ? /^(?:\\+[rn]|\s){1,9}[A-Za-z0-9+/=]{40}/.test(text.slice(m.index + m[0].length, m.index + m[0].length + 80)) : what === 'a Google key' ? !m[0].startsWith('AIza') : what === 'an API key' ? randomish(m[0].slice(3)) : true));
// at: what is looked into, all of it together: { known, tick, out, room, files }
// (name: the file in it that is looked at now, null for the whole; shut: those that could not be)
const newLook = (known, tick) => ({ known, tick, out: new Set(), room: ZIP_SIZE, files: 0, name: null, shut: new Set() });
function foundBy(at) {
  const list = [...at.shut].filter(Boolean).map((x) => hideSecrets(x, at.known).replace(/[\x00-\x1f\x7f]/g, ' ').slice(-80)); if (!at.shut.size) return [...at.out];
  return [...at.out, `${SHUT}${list.length ? ` (${list.slice(0, 3).join(', ')}${list.length > 3 ? ` and ${list.length - 3} more` : ''})` : ''}`];
}
// The bytes of a picture, video or PDF as they are: what somebody wrote into its notes or behind its end. All that is looked for
// at once, as a video is long. (What such a file has packed, and what it shows, is not seen)
const KEYS = ['PRIVATE KEY-----', 'PRIVATE KEY BLOCK-----', 'ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_', 'github_pat_', 'glpat-', 'npm_', 'xoxb-', 'xoxp-', 'ATATT', 'AKIA'];
function inBytes(b, at) {
  const { known, out, tick } = at; const ways = new Map(KEYS.map((x) => [x, null])); const bytes = (x, as) => Buffer.from(x, as).toString('latin1');
  for (const k of known) if (k.value.length >= 8) { const wide = Buffer.from(k.value, 'utf16le'); for (const w of [bytes(k.value, 'utf8'), wide.toString('latin1'), Buffer.from(wide).swap16().toString('latin1'), ...formsOf(k).b64]) ways.set(w, [...(ways.get(w) || []), k.name]); } // (two secrets may share a form)
  const t = b.toString('latin1'); const re = new RegExp([...ways.keys()].sort((x, y) => y.length - x.length).map((x) => x.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')).join('|'), 'g');
  for (const m of t.matchAll(re)) { tick(); const names = ways.get(m[0]); if (names) { for (const n of names) out.add(`the value of ${n}`); continue; } const x = t.slice(Math.max(0, m.index - 60), m.index + 2100); for (const [shape, what] of SHAPES) if (!PASSING.has(what) && real(what, x, shape)) out.add(what); }
  tick();
}
const isZip = (b) => b.length > 3 && [0x04034b50, 0x06054b50].includes(b.readUInt32LE(0)); const isGz = (b) => b[0] === 0x1f && b[1] === 0x8b;
// one file, by what it is. name: null for the file itself, whose name is looked at elsewhere
function lookInto(b, name, at, deep = 0) {
  const { known, out, tick } = at; at.name = name; tick(); const say = (what) => out.add(name === null ? what : `${what} in it (${hideSecrets(name.slice(0, 80), known)})`);
  if (name !== null) { knownFinds(name.normalize('NFC'), known, (what) => out.add(what), tick); const why = secretName(name.split(/[\\/]/).at(-1)); if (why) { say(why); return; } }
  if (isZip(b)) { if (deep >= ZIP_DEEP) at.shut.add(at.name); else zipIn(b, at, deep + 1); return; }
  if (isGz(b)) { let one = null; if (deep < ZIP_DEEP) try { one = zlib.gunzipSync(b, { maxOutputLength: Math.max(1, at.room) }); } catch { one = null; } if (!one) { at.shut.add(at.name); return; } at.room -= one.length; lookInto(one, name === null ? null : name.replace(/\.t?gz$/i, ''), at, deep + 1); return; }
  if (isMedia(b)) { inBytes(b, at); return; }
  if (isBinary(b)) at.shut.add(at.name);
  const t = textOf(b).normalize('NFC'); const like = credentialsIn(t); if (like) say(like); lookThrough(t, at, deep);
}
function lookThrough(t, at, deep) {
  const { known, out, tick } = at;
  for (let i = 0; i < t.length && out.size < 10; i += PIECE) { const x = t.slice(Math.max(0, i - BEFORE), i + PIECE + AFTER); knownFinds(x, known, (what) => out.add(what), tick); for (const [re, what] of SHAPES) if (!PASSING.has(what)) { tick(); if (real(what, x, re)) out.add(what); } }
  reportData(t, at, deep);
}
// a page with a zip in it: Playwright's report keeps its tests and their steps so ("Fill "…"")
const DATA = 'data:application/zip;base64,';
function reportData(t, at, deep) {
  for (let i = t.indexOf(DATA); i >= 0; i = t.indexOf(DATA, i + DATA.length)) { at.tick(); const from = i + DATA.length; const to = /[^A-Za-z0-9+/=\s]/g; to.lastIndex = from; const data = t.slice(from, to.exec(t)?.index ?? t.length); if (data.length < 20) continue; // (the words alone, in a script)
    const b = Buffer.from(data, 'base64'); if (!isZip(b) || deep >= ZIP_DEEP) at.shut.add(at.name); else zipIn(b, at, deep + 1); }
}
function zipIn(b, at, deep) {
  const { out, tick, name: own } = at; let end = -1; for (let i = b.length - 22; i >= 0 && i > b.length - 66000; i -= 1) if (b.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) { at.shut.add(own); return; } const count = b.readUInt16LE(end + 10); let pos = b.readUInt32LE(end + 16); if ((at.files += count) > ZIP_FILES || pos === 0xffffffff) { at.shut.add(own); return; } // (more than 4 GB, or damaged)
  { const rest = b.subarray(end + 22); if (rest.length) lookThrough(textOf(rest).normalize('NFC'), at, deep); } // (its note, and what somebody put after it)
  try {
    for (let n = 0; n < count; n += 1) {
      tick(); if (b.readUInt32LE(pos) !== 0x02014b50) { at.shut.add(own); break; }
      const flags = b.readUInt16LE(pos + 8); const how = b.readUInt16LE(pos + 10); const packed = b.readUInt32LE(pos + 20); const size = b.readUInt32LE(pos + 24); const len = b.readUInt16LE(pos + 28); const head = b.readUInt32LE(pos + 42); const name = b.toString('utf8', pos + 46, pos + 46 + len);
      pos += 46 + len + b.readUInt16LE(pos + 30) + b.readUInt16LE(pos + 32); if (name.endsWith('/') && !size) { knownFinds(name, at.known, (what) => out.add(what), tick); continue; }
      if (flags & 1 || ![0, 8].includes(how) || size > at.room) { at.shut.add(name); lookInto(Buffer.alloc(0), name, at, deep); continue; } at.room -= size;
      const from = head + 30 + b.readUInt16LE(head + 26) + b.readUInt16LE(head + 28); const raw = b.subarray(from, from + packed); let one; try { one = how ? zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, size) }) : raw; } catch { at.shut.add(name); continue; }
      lookInto(one, name, at, deep);
    }
  } catch (err) { if (err === OVER) throw err; at.shut.add(own); } // (it says something else than it is)
}
// A file that is a sign-in as a whole, by its name: an env file, or what a tool keeps its keys in. In plain words, or null
const SIGN_IN_FILES = [[/^\.?npmrc(?:\.\w+)?$/i, 'npm\'s sign-in'], [/^[._]?netrc(?:\.\w+)?$/i, 'a netrc file with sign-ins'], [/^\.?(?:pgpass|git-credentials)(?:\.\w+)?$/i, 'a file with sign-ins'], [/^(?:application_default_)?credentials?(?:\.(?:json|txt|csv|ya?ml))?$|^client[-_]secrets?[\w.-]*\.json$/i, 'a file with sign-ins'], [/(?:^|[-_.])service[-_]?account(?:[-_.]?key)?\.json$/i, 'a service account\'s key'], [/^\.?kubeconfig(?:\.\w+)?$|\.kubeconfig$/i, 'a kubeconfig'], [/^id_(?:rsa|dsa|ecdsa|ed25519)(?:\.(?!pub$)\w+)?$|\.(?:pem|key|p12|pfx|jks|keystore)$/i, 'a private key'], [/^jira-token$/i, 'a saved token']];
const isSample = (name) => ENV_SAMPLE.test(name);
function secretName(name) { if (isSample(name)) return null; if (isEnvFile(name)) return 'an env file'; return /\.(?:png|jpe?g|gif|webp|webm|mp4|mov|pdf|html?)$/i.test(name) ? null : SIGN_IN_FILES.find(([re]) => re.test(name))?.[1] ?? null; }
// The same by what is in it: the whole file is one, not a log that quotes a line of one
function credentialsIn(text) {
  const t = text.replace(/^\uFEFF/, '').trimStart(); const top = t.slice(0, 20_000);
  if (/^-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY/.test(top)) return 'a private key';
  if (top[0] === '{' && t.length < 200_000) { let j = null; try { j = JSON.parse(t); } catch { return null; } const has = (...k) => k.every((x) => typeof j?.[x] === 'string' && j[x]);
    if (has('private_key', 'client_email') || (j?.type === 'authorized_user' && has('refresh_token'))) return 'a service account\'s key'; if (has('AccessKeyId', 'SecretAccessKey') || has('access_token', 'refresh_token') && Object.keys(j).length < 12 || [j?.installed, j?.web].some((x) => typeof x?.client_secret === 'string')) return 'a file with sign-ins'; if (j?.kind === 'Config' && Array.isArray(j.users)) return 'a kubeconfig'; return null; }
  const lines = top.split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !/^[#;]/.test(x)); if (!lines.length) return null;
  if (lines.every((x) => /^[^\s=]{1,200}\s{0,9}=/.test(x)) && lines.some((x) => /(?:^|:)_(?:authToken|auth|password)\s{0,9}=\s{0,9}(?!\$\{)\S/.test(x))) return 'npm\'s sign-in';
  if (/^(?:machine\s{1,9}\S{1,200}|default)(?:\s{1,99}(?:login|account)\s{1,9}\S{1,200}){0,2}\s{1,99}password\s{1,9}\S/.test(lines.join('\n'))) return 'a netrc file with sign-ins';
  if (/^\[[\w .-]{1,80}\]$/.test(lines[0]) && lines.some((x) => /^aws_secret_access_key\s{0,9}=\s{0,9}\S/i.test(x))) return 'a file with sign-ins';
  if (/^kind:\s{0,9}Config$/m.test(lines.slice(0, 400).join('\n')) && lines.some((x) => /^users:/.test(x))) return 'a kubeconfig';
  return null;
}
// file: a real path. Why it is never sent as evidence, or null; whether a text in it is a secret is secretsInFile's
function signInFile(file) {
  const named = secretName(path.basename(file)); if (named) return named; if (isSample(path.basename(file))) return null;
  let fd = null; try { fd = fs.openSync(file, 'r'); const b = Buffer.alloc(200_000); const n = fs.readSync(fd, b, 0, b.length, 0); const x = b.subarray(0, n); return isMedia(x) || isZip(x) || isGz(x) ? null : credentialsIn(textOf(x)); } catch { return null; } finally { if (fd !== null) fs.closeSync(fd); } // (one that cannot be read is said by secretsInFile)
}
function secretsInFile(file, known = [], { now = Date.now, until = now() + IN_TIME, bytes = null } = {}) { // bytes: what the file held when it was read, whatever a read gives now
  let b; try { b = bytes ?? fs.readFileSync(file); } catch { return ['it could not be read to look for secrets']; }
  if (now() > until || b.length > 200e6) return [LATE];
  const at = newLook(known, clock(until, now)); const packed = isZip(b) || isGz(b) || isMedia(b);
  try {
    if (/\.zip$/i.test(file) && !isZip(b)) at.shut.add(at.name); if (packed) { lookInto(b, null, at); return foundBy(at); }
    if (isBinary(b)) at.shut.add(at.name);
    // Playwright's report: its own scripts are full of names like "credentials", so it is looked at as what is in a zip is
    if (/\.html?$/i.test(file)) { const page = textOf(b); if (page.includes(DATA) && page.includes('playwrightReportBase64')) { lookThrough(page.normalize('NFC'), at, 0); return foundBy(at); } reportData(page, at, 0); }
  } catch (err) { if (err !== OVER) throw err; return [...foundBy(at), LATE]; }
  let t = textOf(b);
  if (/\.(?:html?|xml)$/i.test(file)) t = t.replace(/&(quot|#34|#x22|#39|#x27|apos|lt|gt|nbsp|amp);/gi, (x, n) => (/^(?:lt|gt)$/i.test(n) ? x : HTML[n.toLowerCase()])); // < and > stay as they are: the page's own tags are told by them
  const out = [...foundBy(at), ...secretsIn(t, known, { until, now, as: null })];
  if (/\.(?:csv|tsv)$/i.test(file)) { // a column of secrets: the key is the heading
    const rows = t.split(/\r?\n/).filter(Boolean); const by = ['\t', ';', ','].find((x) => rows[0]?.includes(x)) ?? ','; const cells = (r) => r.split(by).map((x) => x.trim().replace(/^"|"$/g, ''));
    cells(rows[0] ?? '').forEach((h, i) => { const k = kindOf(h); if (k && rows.slice(1).some((r) => counts(k, cells(r)[i] ?? '', { exact: true }))) out.push(`a value for ${h}`); });
  }
  return [...new Set(out)];
}

// The values of a project's own env files that are secrets: by the variable's name, or because the value looks random.
// Addresses, names, modes, numbers and ordinary words are left out, or an ordinary comment would be held. Read each time,
// kept nowhere. .env* and NAME.env, up to six folders down and 4000 folders in all, the nearest first; links to folders
// are not followed. unread: gets the name of each one that is there and could not be read; unread.more: there are more folders.
// holders: gets the name of each one with a sign-in in it, also one too short or too ordinary to look for in a comment.
const SKIP = new Set(['node_modules', 'bower_components', 'dist', 'build', 'out', 'coverage', 'vendor', 'test-results', 'playwright-report', '.git', '.hg', '.svn', '.achilles', '.claude', '.cache', '.next', '.venv', 'venv', 'Pods', 'DerivedData']);
// An env file by its name: .env and what starts so (.env.local, .envrc), staging.env, staging.env.local. A picture, a video or a
// PDF with .env in its name is none. The window's files and the indexer ask here too.
const isEnvFile = (name) => /^\.env/i.test(name) || (/\.env(?:\.[\w-]+)*$/i.test(name) && !/\.(?:png|jpe?g|gif|webp|bmp|webm|mp4|mov|pdf)$/i.test(name));
const ENV_SAMPLE = /(?:^|[._-])(?:example|sample|template|dist|tpl)(?:[._-]|$)/i;
const ORDINARY = new Set(('about access account accounts address admin administrator amount android apple application banana basket booking brand browser button cancel card cart chrome checkout city click client code company confirm contact continue country coupon courier credit customer customers debit default delivery demo deposit desktop device discount display driver dutch email england english error expected firefox france french germany german google guest guests hello home image invoice ireland iphone italian italy item items klarna language laptop link login logout loyalty manager menu merchant message mobile money netherlands number office online order orders overview page partner payment payments paypal person phone platform please price prices pricing privacy product products profile project promo purchase receipt refund register release request restaurant result results retail return review safari sales sample screen search select seller service settings shipping shop shops sign signin sign-in spain spanish staging start status step stock store stores submit summary support tablet terms test tester testing tests ticket total traveller user users visitor voucher vouchers wallet webshop website welcome window windows world').split(' '));
// more of them, only for a value that is one word (several together are a passphrase): seasons, days, months, colours and
// what shops, tests and forms are full of
const COMMON = new Set(('spring summer autumn winter monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october november december today tomorrow yesterday morning evening weekend black white green yellow orange purple brown silver golden '
  + 'advanced animal answer article author balance birthday bottle bottom branch bridge budget camera campaign catalog category center change checked choose clothes coffee color colour comment common compare computer content copy corner create currency daily dashboard details dialog digital dinner discover doctor document double download example family fashion father feature filter finish flower folder footer format forward friend friends garden gender general gift global group guide header health history holiday hotel house import include inside install internet invite island jacket kitchen label library light listing little local location london lunch magazine market master medium member members minute mirror modern mother mountain museum music network newsletter night normal notice notification option options original outlet package parent paris people photo picture player playground point points popular portal position premium present preview printer private profit program public quality question random reader record remove report reports review reward rewards school season secure section server shirt shoes simple single small social soccer source special standard station street student studio subject subscription success summary sunshine super supplier system table teacher template theme ticket title travel update upload vacation value version video warehouse water weather website weekly winner women').split(' '));
const ordinary = (v) => { const w = v.toLowerCase().split(/[\s_-]+/); return w.every((x) => ORDINARY.has(x) || WORDS.has(x)) || (w.length === 1 && COMMON.has(w[0])); };
// an env file's lines; a quoted value may go on over the next ones
function envPairs(t) {
  const lines = t.replace(/^\uFEFF/, '').split(/\r?\n/); const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*=\s*(.*?)\s*$/.exec(lines[i]); if (!m) continue;
    const q = /^(['"`])(.*?)\1(?:\s+#.*)?$/.exec(m[2]); if (q) { out.push([m[1], q[2]]); continue; }
    const open = /^['"`]/.exec(m[2])?.[0]; let end = -1;
    if (open) for (let k = i + 1; k < lines.length && k < i + 400; k += 1) { if (lines[k].includes(open)) { end = new RegExp(`^[^${open}]*${open}\\s*(?:#.*)?$`).test(lines[k]) ? k : -1; break; } }
    if (end > 0) { out.push([m[1], [m[2].slice(1), ...lines.slice(i + 1, end), lines[end].slice(0, lines[end].indexOf(open))].join('\n')]); i = end; } else out.push([m[1], m[2].replace(/\s+#.*$/, '').replace(/^['"`]/, '')]);
  }
  return out;
}
// what .envrc exports, as a shell reads it: several on one line, after a ; or a condition, over more lines inside quotes
function exported(t) {
  const out = []; const rest = t.replace(/(^|[;&|{(]|\bthen\b|\belse\b)([ \t]*)(?:export|declare[ \t]+-x|typeset[ \t]+-x)[ \t]+((?:[A-Za-z_]\w*=(?:"(?:[^"\\]|\\[^])*"|'[^']*'|[^\s;&|]*)[ \t]*)+)/gm, (_, a, b, all) => {
    for (const m of all.matchAll(/([A-Za-z_]\w*)=(?:"((?:[^"\\]|\\[^])*)"|'([^']*)'|([^\s;&|]*))/g)) out.push([m[1], m[2]?.replace(/\\(["\\$`])/g, '$1').replace(/\\\n/g, '') ?? m[3] ?? m[4]]); return `${a}${b}`; });
  return [...out, ...envPairs(rest)];
}
// The strings of a JSON env file, however deep: by their own key, or in a list or a group by the key that names it
// ("passwords": { "admin": … }), where only what looks like a sign-in counts. null: it is no JSON
function jsonPairs(t) {
  let j; try { j = JSON.parse(t.replace(/^\uFEFF/, '')); } catch { return null; } if (!j || typeof j !== 'object') return null; const out = []; const todo = [[j, '', null]];
  for (let n = 0; todo.length && n < 200_000; n += 1) {
    const [v, key, group] = todo.pop(); if (typeof v === 'string') { const own = kindOf(key); const of = !own && group && typed(v, true) && !/^[a-z]{2}(?:-[a-z]+)+-?\d[a-z]?$/.test(v) ? group : null; out.push([of ? `${of}_${key}` : key, v]); continue; }
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) todo.push(Array.isArray(v) ? [x, key, group] : [x, k, ['pass', 'open'].includes(kindOf(key)) ? key : group]);
  }
  return out;
}
const yamlPairs = (t) => [...t.matchAll(/^[ \t]*(?:-[ \t]+)?["']?([A-Za-z_][\w.-]{0,80})["']?[ \t]*:[ \t]+(?:"([^"\n]*)"|'([^'\n]*)'|([^\n#]+))/gm)].map((m) => [m[1], (m[2] ?? m[3] ?? m[4]).trim()]);
// null: it is one that cannot be made out
function pairsOf(name, t) {
  if (/^\s*[[{]/.test(t.replace(/^\uFEFF/, ''))) return jsonPairs(t) ?? (/\.json$/i.test(name) || !envPairs(t).length ? null : envPairs(t));
  if (/\.json$/i.test(name) && t.trim() && !envPairs(t).length) return null;
  return /\.ya?ml$/i.test(name) ? [...yamlPairs(t), ...envPairs(t)] : /^\.envrc/i.test(name) ? exported(t) : envPairs(t);
}
function envSecrets(repo, unread = [], holders = []) {
  const files = []; let level = repo ? [repo] : []; let seen = 0;
  for (let depth = 0; depth <= 6 && level.length; depth += 1) {
    const next = [];
    for (const dir of level) {
      if ((seen += 1) > 4000) { unread.more = true; break; }
      let list = []; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const e of list) { if (e.isDirectory()) { if (!SKIP.has(e.name)) next.push(path.join(dir, e.name)); } else if (isEnvFile(e.name) && !ENV_SAMPLE.test(e.name)) files.push(path.join(dir, e.name)); }
    }
    level = next;
  }
  const out = new Map();
  const take = (name, value, kind) => { if (value.length < 6 || hollow(value) || ordinary(value) || /^[\d.,:]+$/.test(value) || /^[^\s@]+@[^\s@]+$/.test(value) && kind !== 'pass') return; if (kind === 'pass' || kind === 'open' ? true : randomish(value) && !/_ID$/i.test(name)) if (!out.has(value)) out.set(value, name); };
  for (const f of files) {
    let t = ''; try { const st = fs.statSync(f); if (!st.isFile()) continue; if (st.size > 2e6) throw new Error('too big'); t = fs.readFileSync(f, 'utf8'); } catch (err) { if (err.code !== 'ENOENT') unread.push(path.relative(repo, f).split(path.sep).join('/')); continue; }
    let holds = false; const all = pairsOf(path.basename(f), t); if (!all) { unread.push(path.relative(repo, f).split(path.sep).join('/')); continue; }
    for (const [name, whole] of all.flatMap(([k, v]) => (/^\s*\{/.test(v) ? [[k, v], ...(jsonPairs(v) ?? [])] : [[k, v]]))) { // (a value can be JSON itself: a service account's key)
      let value = whole; const inUrl = /^[a-z][\w+.-]*:\/\/[^\s/:@]+:([^\s/@]+)@/i.exec(value); if (inUrl) value = inUrl[1]; else if (/^[a-z]+:\/\//i.test(value)) continue;
      const kind = inUrl ? 'pass' : kindOf(name); take(name, value, kind); holds ||= out.has(value) || (['pass', 'open'].includes(kind) && !!value && !hollow(value));
      const parts = value.split(/\n|\\n/); if (parts.length > 1) for (const x of parts) if (randomish(x.trim()) && x.trim().length >= 12) take(name, x.trim(), kind); // a key's lines
    }
    if (holds) holders.push(path.relative(repo, f).split(path.sep).join('/'));
  }
  return [...out].map(([value, name]) => ({ name, value }));
}

module.exports = { isEnvFile, signInFile, secretName, secretsIn, secretsInFile, envSecrets, hideSecrets, everySpelling, IN_TIME };
