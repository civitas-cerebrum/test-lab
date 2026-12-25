// What a run can be without for a while: its phone, the network, Claude itself (the plan's usage limit). A run that ends
// on one of those has not failed: with auto pick-up on it goes back in the queue and continues in its own session later
// (pipeline.js). This file reads what Claude Code says about it, and holds the times and the words.
'use strict';
const clip = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n)}…` : t; };
// again: when a phone in use is looked at once more (at once when its run lets it go); beat: a held phone's heartbeat;
// backoff: the wait before each further try of a run that lost its connection, and after giveUp of them it stops; steady: a
// run that lived this long starts that count again; tellWait: the person hears once after so long a wait; idle: a phone is
// let go while its run waits for an answer this long; limitFloor, limitCalm: a limit that comes back within "calm" of its
// reset is the same one, asked about later each time; offline: how often it is looked whether the network is back.
const WAIT = { againMs: 25e3, beatMs: 60e3, backoff: [60e3, 120e3, 300e3, 900e3, 1800e3, 3600e3], giveUp: 8, steadyMs: 10 * 60e3, tellWaitMs: 30 * 60e3, phoneIdleMs: 10 * 60e3, limitFloor: [0, 60e3, 300e3, 900e3, 1800e3], limitCalm: 10 * 60e3, blindMs: 30 * 60e3 };

// The network, or Claude, was out of reach. Only Claude Code's own error line counts (a turn that ended on one), not what
// the run says about the application it tests.
const NET = /ENOTFOUND|EAI_AGAIN|ECONNRE(FUSED|SET)|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|getaddrinfo|fetch failed|could not be reached|unable to connect|connection (error|refused|reset|closed)|network error|socket hang up/i;
const netTurn = (text) => { const m = /^\s*API Error\b:?\s*([^\n]*)/i.exec(String(text ?? '')); return m && (NET.test(m[1]) || /\b(5\d\d|overloaded|timed? ?out)\b/i.test(m[1])) ? clip(m[0].trim(), 200) : null; };

// Claude's usage limit: the plan is used up until a set time, for every run on this computer. When it resets is read from
// the same line, else it is asked again in half an hour. A key's own limit (429) names no time and is over soon.
// { until, short: the time says little, so the first wait is a minute; api } or null
const LIMITED = /^\s*(you['’]ve hit your\b[^\n]{0,60}\blimit|you['’]re out of (extra )?usage|claude (ai |code )?usage limit reached|(5-hour|weekly|usage|session) limit reached)/i;
const LIMITED_KEY = /^\s*API Error\b[^\n]{0,40}(\b429\b|rate.?limit)/i;
function limitTurn(said, at = Date.now()) {
  const text = String(said ?? ''); const says = LIMITED.test(text) && text.length <= 600;
  if (!says) return LIMITED_KEY.test(text) ? { until: at, short: true, api: true } : null;
  let until = Number(/\|\s*(\d{10,13})\b/.exec(text)?.[1]) || 0; if (until && until < 1e11) until *= 1000;
  if (!until) {
    const m = /\bresets?\s+(?:at\s+)?(\d{1,2})(?::(\d\d))?\s*(am|pm)?\s*(?:\(|$)/i.exec(text);
    if (m) { const d = new Date(at); d.setHours((Number(m[1]) % (m[3] ? 12 : 24)) + (/pm/i.test(m[3] ?? '') ? 12 : 0), Number(m[2] ?? 0), 0, 0); if (d.getTime() <= at && at - d.getTime() < 60 * 60e3) return { until: d.getTime(), short: true }; if (d.getTime() <= at) d.setDate(d.getDate() + 1); until = d.getTime(); } // a time that has just gone by is today's
  }
  return { until: until > at && until < at + 8 * 86400e3 ? until : at + 30 * 60e3 };
}
const clock = (ms) => { const d = new Date(ms); const p = (n) => String(n).padStart(2, '0'); return `${p(d.getHours())}:${p(d.getMinutes())}${d.toDateString() === new Date().toDateString() ? '' : ` on ${d.getDate()}-${d.getMonth() + 1}`}`; };
const limitText = ({ until, api }) => (api ? `Claude takes no more requests with this key for now (429). The queue tries again at ${clock(until)}.` : `Claude's usage limit is reached. The queue goes on when it resets, at ${clock(until)}.`);

module.exports = { WAIT, NET, netTurn, limitTurn, limitText };
