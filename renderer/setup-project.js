/* What of the setup belongs to one Jira project: its statuses, moves, issue types, never-touch list, extra stages, its own
   pickup query and the saved filters that name it. When another Jira project is chosen, all of it is put away with the
   project it was set for, and comes back when that one is chosen again. Nothing here talks to Jira or to the window. */
'use strict';
(function (root) {
  const copy = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
  // which Jira project the setup is about now; asked: and as whom (an answer of Jira is for that, and for no other)
  const projectAt = (b) => `${String(b.jira.site ?? '').trim().toLowerCase()}|${b.projectKey ?? ''}`;
  const askedAt = (b) => `${projectAt(b)}|${String(b.jira.email ?? '').trim().toLowerCase()}`;
  const keyOf = (at) => String(at ?? '').split('|')[1] ?? '';
  const WF = ['trigger', 'types', 'onPass', 'onFail', 'assignedTo', 'jql']; const BUGS = ['mode', 'issueType', 'linkType'];
  const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, copy(o[k])]));
  const takeRules = (b) => ({ wf: pick(b.wf, WF), stages: copy(b.stages), customJql: !!b.customJql, defects: pick(b.practices.defects, BUGS), never: copy(b.practices.moves.never), filters: copy(b.filters), unNever: copy(b.unNever ?? []), bugTypeOf: copy(b.bugTypeOf ?? {}), propose: copy(b.propose ?? null) });
  function putRules(b, r) {
    const x = copy(r); Object.assign(b.wf, x.wf); Object.assign(b.practices.defects, x.defects); b.practices.moves.never = x.never;
    Object.assign(b, { stages: x.stages, customJql: x.customJql, filters: x.filters, unNever: x.unNever, bugTypeOf: x.bugTypeOf, propose: x.propose });
  }
  const names = (key) => { const re = new RegExp(`(^|[^A-Za-z0-9_])${key.replace(/[^A-Za-z0-9_]/g, '')}(?![A-Za-z0-9_])`, 'i'); return (f) => !!key && re.test(f.jql ?? ''); };
  // nothing chosen yet: what Jira proposes for the project is taken once, when it has answered
  const blank = (b, from) => ({ wf: { trigger: [], types: [], onPass: '', onFail: '', assignedTo: 'anyone', jql: '' }, stages: [], customJql: false, defects: { mode: 'comment', issueType: '', linkType: 'Relates' }, never: [], filters: b.filters.filter((f) => !names(keyOf(from))(f)), unNever: [], bugTypeOf: {}, propose: { wf: true, practices: true } });
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  // in words, what was set for the project that is not used for the one chosen now
  const said = (r, key) => [r.wf.trigger.length ? 'statuses' : '', r.wf.onPass || r.wf.onFail ? 'moves' : '', r.defects.issueType ? 'bug type' : '', r.never.length ? 'never-touch list' : '', r.customJql && String(r.wf.jql ?? '').trim() ? 'own pickup query' : '',
    r.stages.length ? plural(r.stages.length, 'more stage', 'more stages') : '', ((n) => (n ? plural(n, 'saved filter', 'saved filters') : ''))(r.filters.filter(names(key)).length)].filter(Boolean);
  // Another Jira project was chosen: its rules, not those of the one before. Called wherever the setup goes on.
  function followProject(b) {
    const at = projectAt(b); if (b.rulesOf === at) return false;
    (b.putBy ??= {})[b.rulesOf] = takeRules(b); const was = b.rulesOf; const back = b.putBy[at];
    putRules(b, back ?? blank(b, was)); b.rulesOf = at; b.disc = null; b.discError = null;
    return true;
  }
  // what the saved project had and the one chosen now does not use: said on the screen
  const leftBehind = (b) => { const home = b.start?.rulesOf; const r = home && b.rulesOf !== home ? b.putBy?.[home] : null; const what = r ? said(r, keyOf(home)) : []; return what.length ? { from: keyOf(home), to: keyOf(b.rulesOf), what } : null; };
  // Settings saved the same project meanwhile: that is about the rules of the project it is saved for, which may be put away
  // now. fn works on those, and the ones chosen here are laid back over them.
  function atHome(b, fn) {
    const home = b.start?.rulesOf; if (!home || b.rulesOf === home || !b.putBy?.[home]) return fn();
    const mine = takeRules(b); putRules(b, b.putBy[home]); try { return fn(); } finally { b.putBy[home] = takeRules(b); putRules(b, mine); }
  }
  const api = { projectAt, askedAt, takeRules, putRules, followProject, leftBehind, atHome };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else Object.assign(root, api);
})(this);
