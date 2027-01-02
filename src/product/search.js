// Ticket search for the list on Projects: a key, a number, a key prefix or words, the open sprint, or a saved filter,
// asked of the project's Jira. Each result says whether the project already has the ticket (its state) and what a run
// of it would test. Searching only reads: it never queues or starts anything.
'use strict';

const { runTarget } = require('./pipeline.js'); const { allStages } = require('./projects.js');

const SIGN_IN = 'Jira needs you to sign in again.';
const LIST_MAX = 500; const WORDS_MAX = 50; // more than that is said (`more`), so nobody takes the first ones for all
const q = (s) => `"${String(s).replace(/["\\]/g, ' ')}"`;

function createSearch({ projects, pipeline, jiraFor }) {
  // the stage that would test it: the one it is in, else the one whose status it has, else the first (as a run by hand does)
  const stageFor = (project, k, t) => { const all = allStages(project); return all.find((s) => k && s.id === (k.stage ?? 'main')) ?? all.find((s) => (s.statuses ?? []).includes(t.status)) ?? (k?.stage && k.stage !== 'main' ? {} : all[0]); }; // (never the first for one whose own stage was taken out)
  const mark = (pid, project, tickets) => {
    const known = new Map((pipeline.status(pid)?.tickets ?? []).map((t) => [t.key, t]));
    return tickets.map((t) => { const k = ((x) => (x?.otherSite ? null : x))(known.get(t.key)); /* (the same key on another site is another ticket) */ return { ...t, known: k && k.state !== 'skipped' ? k.state : null, target: runTarget(project, { ...k, ...t }, stageFor(project, k, t)) }; });
  };
  // an expired or refused sign-in reads as "sign in again", never as an empty list
  const failed = (err) => {
    const msg = String(err?.message ?? err);
    if (/refused the sign-in|token for this project is not stored/i.test(msg)) return { ok: false, signIn: true, error: SIGN_IN };
    return { ok: false, error: err?.name === 'TimeoutError' ? 'Jira did not answer in time.' : msg.slice(0, 300) };
  };

  async function find(pid, kind, text) {
    const p = projects.get(pid); if (!p) return { ok: false, error: 'No such project' };
    const pk = p.jira.projectKey;
    try {
      const jira = jiraFor(p);
      const list = async (jql, max) => { const r = await jira.upTo(jql, max); return { tickets: mark(pid, p, r.issues), ...(r.more ? { more: true } : {}) }; };
      if (kind === 'sprint') return { ok: true, name: 'Sprint', ...(await list(`project = ${q(pk)} AND sprint in openSprints() ORDER BY status ASC, updated DESC`, LIST_MAX)) };
      const t = String(text ?? '').trim().slice(0, 100);
      if (!t) return { ok: false, error: 'Type a ticket key, a number or some words.' };
      const name = `Search: ${t}`;
      const empty = `No ${pk} ticket matches "${t}". Try a key (${pk}-${/^\d+$/.test(t) ? t : '101'}), a number (${/^\d+$/.test(t) ? t : '101'}) or other words.`;
      const words = async () => list(`project = ${q(pk)} AND text ~ ${q(t)} ORDER BY updated DESC`, WORDS_MAX);
      const key = /^\d+$/.test(t) ? `${pk}-${t}` : /^[A-Za-z][A-Za-z0-9]+-\d+$/.test(t) ? t.toUpperCase() : null;
      if (!key) { const found = await words(); return { ok: true, name, ...found, ...(found.tickets.length ? {} : { empty }) }; }
      // the key itself, then the keys that continue it (SHOP-10 → SHOP-100 … SHOP-109): Jira compares keys by number
      // Jira says that there is no such ticket with a 400 or a 404. Any other failure says nothing about the ticket: it is told as it is
      const none = (err) => { if (/^Jira answered 40[04]\b/.test(String(err?.message))) return []; throw err; };
      const exact = await jira.search(`key = ${q(key)}`, 1).catch(none);
      const [proj, n] = key.split('-');
      const more = proj === pk ? await jira.search(`project = ${q(pk)} AND key >= ${q(`${pk}-${n}0`)} AND key <= ${q(`${pk}-${n}9`)} ORDER BY key ASC`, 20).catch(none) : [];
      const found = mark(pid, p, [...exact, ...more.filter((x) => !exact.some((e) => e.key === x.key))]);
      if (found.length) return { ok: true, name, tickets: found };
      // no such ticket: say so, and for a bare number also list tickets that mention it (a PR or board number)
      const note = `${key} does not exist, or you cannot see it.`;
      const mention = /^\d+$/.test(t) ? await words() : { tickets: [] };
      return { ok: true, name, note: !/^\d+$/.test(t) ? note : mention.tickets.length ? `${note} Tickets in ${pk} that mention ${t}:` : `${note} No ticket in ${pk} mentions ${t} either.`, ...mention };
    } catch (err) { return failed(err); }
  }

  async function filter(pid, index) {
    const p = projects.get(pid); if (!p) return { ok: false, error: 'No such project' };
    const f = p.filters?.[Number(index)]; if (!f) return { ok: false, error: 'No such filter' };
    try { const r = await jiraFor(p).upTo(f.jql, LIST_MAX); return { ok: true, name: f.name, tickets: mark(pid, p, r.issues), ...(r.more ? { more: true } : {}) }; } catch (err) { return failed(err); }
  }

  return { find, filter };
}

module.exports = { createSearch, SIGN_IN };
