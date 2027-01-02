// What a team's rules and tools do to a run. The pipeline asks here at a few fixed moments and does nothing else for
// them; for a project without the section it does not ask at all (see `customOf`).
const fs = require('node:fs'); const path = require('node:path');
const { customOf, customProblems, blackoutNow, DAY_NAME, DAYS } = require('./custom');
const { runCommand, killNow } = require('./custom-exec');
const { loadRules } = require('./team-rules');
const { checkDraft, prove, openText } = require('./gate');
const { createPublisher } = require('./publish');
const { createAudit } = require('./audit');
const { createJournal } = require('./report');
const { parseRule } = require('./allow-rules'); const { markOld, tidy } = require('./run-custom');

// A plugin folder Claude Code can load: { name } or { error }
function pluginOf(dir) {
  try { if (!fs.statSync(dir).isDirectory()) return { error: `The plugin folder ${dir} is not a folder` }; } catch { return { error: `The plugin folder ${dir} does not exist` }; }
  try {
    const j = require('../text-file').readJsonFile(path.join(dir, '.claude-plugin', 'plugin.json'));
    return typeof j?.name === 'string' && j.name.trim() ? { name: j.name.trim().slice(0, 80) } : { error: `${path.join(dir, '.claude-plugin', 'plugin.json')} gives the plugin no name` };
  } catch (err) { return { error: err.code === 'ENOENT' ? `${dir} is not a Claude Code plugin: it has no .claude-plugin/plugin.json` : `${path.join(dir, '.claude-plugin', 'plugin.json')} cannot be read` }; }
}
const utc = (iso) => `${String(iso).slice(0, 16).replace('T', ' ')} UTC`;
const BRIEF_MAX = 24000; // characters of the whole message up to which the rules stand in it (Windows takes about 32,000 on a command line)

const clockOf = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const whenOf = (d, now = new Date()) => (d.toDateString() === now.toDateString() ? clockOf(d) : `${DAY_NAME[DAYS[(d.getDay() + 6) % 7]]} ${clockOf(d)}`);
const RETRY_MS = 15 * 60e3; // when a run waits for something to be put right, it is looked at again after this
const LATER_MS = 10 * 60e3; // "later" without a time

function createTeam({ dir, approvals = null, workspace = () => null, fetchImpl = fetch, now = () => new Date(), achilles = null, achillesCannot = () => null, publisher = createPublisher(), audit = createAudit({ dir }), journal = createJournal({ dir }) }) {
  // the team's programs that run right now; closing Test Lab stops them with all they started, and starts none any more
  const alive = new Set(); const close = () => { alive.closed = true; for (const c of [...alive]) killNow(c); };
  const cacheFile = (pid) => path.join(dir, 'rules-cache', `${pid}.json`);

  // Quiet hours at this moment: { until, text } or null
  function quiet(project) { const b = blackoutNow(customOf(project)?.admission.blackouts, now()); return b ? { until: b.until.toISOString(), text: `quiet hours until ${whenOf(b.until, now())}` } : null; }

  // Everything that can keep a run from starting, asked before anything of the ticket changes. Answers { ok: true, … }
  // with what the run gets, or { ok: false, error } and, with `later` ({ until, reason }), that the ticket keeps its place
  // in the queue: for quiet hours, for "later" from the team's check, and for whatever someone has to put right first (a
  // rules file that is gone should not empty the queue). Without `later` the team's check said no to this ticket.
  // start: the start this is asked for; its kill stops the check when the person calls it off
  async function prepare({ project, key, issue = {}, resume = false, env = {}, mask = (x) => x, start = null }) {
    const r = await ready({ project, key, issue, resume, env, mask, start });
    return r.ok || r.later || r.refused ? r : { ...r, later: { until: new Date(now().getTime() + RETRY_MS).toISOString(), reason: r.error, fix: true, ...(r.never ? { never: r.never } : {}) } };
  }
  async function ready({ project, key, issue, resume, env, mask, start }) {
    if (project.customOpen) return { ok: false, error: `No run starts in ${project.name}: ${openText(project.customOpen)}.` };
    const c = customOf(project); if (!c) return { ok: true };
    const q = quiet(project); if (q) return { ok: false, error: `No run starts now: ${q.text} (Settings → Project).`, later: { until: q.until, reason: q.text, quiet: true } };
    // the file may have been edited outside Test Lab since it was checked
    const bad = customProblems(c); if (bad.length) return { ok: false, error: `Settings → Project → Advanced: plugins and checks: ${bad[0].text}` };
    // (a continued session keeps the plugins it was started with: Claude Code takes no new ones then)
    const plugins = [];
    if (!resume) for (const d of c.plugins.dirs) { const p = pluginOf(d); if (p.error) return { ok: false, error: `${p.error}. Correct it in Settings → Project.` }; plugins.push({ dir: d, name: p.name }); }
    const out = { ok: true, custom: c, plugins, ownSettings: c.plugins.ownSettings, rules: null };
    // asked before the rest: it may take minutes, and what a run gets is read after it
    const no = await admission({ project, key, issue, env, mask, start }); if (no) return no;
    if (c.rules.source) { const r = await loadRules({ source: c.rules.source, project, workspace: workspace(), cacheFile: cacheFile(project.id), fetchImpl }); if (!r.ok) return { ok: false, error: `${r.error}. A run does not start without the team's rules.` }; out.rules = r; }
    // which Achilles: another than the newest has to be there before anything starts (a continued run keeps the one it has)
    if (!resume && achilles && c.achilles.follow !== 'latest') { const a = await achilles(c.achilles); if (a.error) return a.never ? { ok: false, never: 'achilles', error: `${a.error}. No run of this project starts until another version is chosen in Settings → Project.` } : { ok: false, error: `${a.error}. Change it in Settings → Project, or try again when it can be fetched.` }; out.achilles = a; }
    const late = quiet(project); return late ? { ok: false, error: `No run starts now: ${late.text} (Settings → Project).`, later: { until: late.until, reason: late.text, quiet: true } } : out; // begun meanwhile
  }
  // why no new run of this project can start, whatever is waited for: the version it always uses cannot run here (known before a run is tried)
  const noAchilles = (project) => { const a = customOf(project)?.achilles; return a?.follow === 'pin' ? achillesCannot(a.version) : null; };
  // The team's own check before a run: 0 lets it start; its "later" code, or {"defer": seconds, "reason": "…"}, keeps the
  // ticket waiting; anything else is a no, with what it printed.
  async function admission({ project, key, issue, env, mask, start }) {
    const cmd = approvals?.state(project, 'admission'); if (!cmd) return null;
    if (cmd.unread) return { ok: false, error: `Your yes to the check before a run cannot be read, so no run starts in ${project.name}: this computer's keychain is locked, or refused Test Lab. Unlock it and try again.` };
    if (!cmd.confirmed) return { ok: false, error: `The check before a run ${cmd.changed ? 'is not the command you confirmed' : cmd.unsealed ? 'needs your yes once more' : 'is not confirmed yet'}, so no run starts in ${project.name}. Look at it and confirm it in Settings → Project → Advanced: plugins and checks.` };
    const mine = start ? { get closed() { return alive.closed; }, add(c) { alive.add(c); start.kill = () => killNow(c); }, delete: (c) => alive.delete(c) } : alive;
    const r = await runCommand({ ...cmd, alive: mine, values: { key, type: issue.type ?? '', from: issue.status ?? '' }, env, mask, fields: { ok: 'flag', problems: 'texts', defer: 'seconds', reason: 'text' } });
    if (!r.ran) return { ok: false, error: `The check before a run did not give an answer: ${r.error}.${r.lines.length ? ` It printed: ${r.lines.join(' / ')}` : ''}` };
    const j = r.said; const wait = Number(j?.defer);
    if (r.code === cmd.deferCode || (j && Number.isFinite(wait) && wait > 0)) {
      const ms = Number.isFinite(wait) && wait > 0 ? Math.max(30, Math.min(86400, wait)) * 1000 : LATER_MS; const until = new Date(now().getTime() + ms);
      const reason = String(j?.reason?.trim() || (!j && r.lines[0]) || 'the check before a run said "later"').replace(/\s+/g, ' ').slice(0, 300);
      return { ok: false, error: `${key} waits: ${reason}. Asked again at ${whenOf(until, now())}.`, later: { until: until.toISOString(), reason } };
    }
    // what cannot be read is no yes: the ticket keeps its place, and is asked about again
    if (r.code === 0 && r.unread) return { ok: false, error: `No run starts for ${key}: ${r.unread.replace("the check's answer", "the answer of the check before a run")}.` };
    const words = j ? [j.reason, ...(j.problems ?? [])].filter(Boolean) : r.lines;
    return r.code === 0 && j?.ok !== false ? null : { ok: false, refused: true, error: `The team's check before a run said no to ${key}${r.code ? ` (code ${r.code})` : ''}${words.length ? `: ${words.join(' / ')}` : '.'}` };
  }

  // What the session's second guard goes by, or null when the project asks for nothing it does
  function guard(x, { pid, autonomy }) { trim(callsOf(pid)); return rulesFor(x, { pid, autonomy }); }
  const callsOf = (pid) => path.join(dir, 'projects', pid, 'calls.jsonl');
  function rulesFor(x, { pid, autonomy }) {
    const { never } = x.custom.admission; const budgets = x.custom.budgets.filter((b) => b.host);
    // rules of the team only count in runs that work without a person; with questions for every command they do nothing
    const allow = ['auto', 'autonomous'].includes(autonomy) ? x.custom.allow.map((r) => ({ ...r, ...parseRule(r.rule) })) : [];
    if (!never.accounts.length && !never.ids.length && !never.hosts.length && !budgets.length && !allow.length) return null;
    return { never, budgets, calls: callsOf(pid), ...(allow.length ? { allow } : {}) };
  }
  // the same for a finished session that is reopened to talk; a rule that would not be taken today is left out
  // rules nobody confirmed allow nothing; what was never to be used stays so, by the confirmed rules and by these
  function guardNow(project) { const o = project.customOpen; const now_ = customOf(project); const both = (f) => [...new Map([...(o.was ? f(o.was) : []), ...(now_ ? f(now_) : [])].map((v) => [JSON.stringify(v), v])).values()]; const some = o && (now_ ?? o.was);
    const c = some ? { ...some, allow: [], budgets: both((r) => r.budgets), admission: { ...some.admission, never: Object.fromEntries(['accounts', 'ids', 'hosts'].map((k) => [k, both((r) => r.admission.never[k])])) } } : now_; return c ? rulesFor({ custom: customProblems(c).some((x) => x.part === 'allow') ? { ...c, allow: [] } : c }, { pid: project.id, autonomy: project.agent.autonomy }) : null; }
  // before the budgets change: under which limits an earlier Test Lab counted (run-custom.js, markOld)
  // (they were held to the confirmed ones; when those cannot be read nothing is said, and every line counts)
  function beforeBudgets(project) { const c = project.customOpen ? project.customOpen.was : customOf(project); const l = (c?.budgets ?? []).filter((b) => b.host && b.per !== 'run'); if (l.length) try { markOld(callsOf(project.id), l); } catch (err) { console.error('calls', err.message); } }
  // Calls no budget can need any more are taken out when a run starts, and never at any other time: another run may be
  // adding one just then. One that came while this was worked out leaves the file as it is
  function trim(file) { try { const { size } = fs.statSync(file); if (size < 200_000) return; const text = tidy(fs.readFileSync(file, 'utf8'), Date.now()); if (text == null) return; fs.writeFileSync(`${file}.tmp`, text); if (fs.statSync(file).size === size) fs.renameSync(`${file}.tmp`, file); else fs.rmSync(`${file}.tmp`); } catch { /* none yet */ } }

  // The team's part of a brief. The rules are always in the run's folder as well; they stand in the message itself while
  // it stays short enough for one. size: how long the message is without this part.
  // The calls a session's guard saw under one of those rules, moved into the project's log: masked there, gone here
  function collect(sdir, { pid, key, run, mask }) {
    const from = path.join(sdir, 'allowed.jsonl'); const taken = `${from}.taken`; try { fs.renameSync(from, taken); } catch { return; }
    for (const l of fs.readFileSync(taken, 'utf8').split('\n').filter(Boolean)) { try { const { at, rule, reason, tool, call } = JSON.parse(l); audit.append(pid, { at, what: 'allowed', key, run, rule, reason, tool, call: mask(String(call)) }); } catch { /* half a line */ } }
    fs.rmSync(taken, { force: true });
  }

  // What the coordinator is told of a project's rules (sessions.json): to explain them, not to act on them. The rules
  // file by its place, never its text. null without rules.
  function forCoordinator(project) {
    if (project.customOpen) return { notConfirmed: `${openText(project.customOpen)}. Until the owner has done that, no run starts and nothing is posted in this project.` };
    const c = customOf(project); if (!c) return null; const q = quiet(project); const pub = publishes(project);
    const out = {
      ...(c.rules.source ? { rulesFile: c.rules.source } : {}),
      ...(c.admission.blackouts.length ? { quietHours: c.admission.blackouts.map((b) => `${b.days.map((d) => DAY_NAME[d]).join(', ')} ${b.from} to ${b.to}`), quietNow: q?.text ?? null } : {}),
      ...(c.admission.command.argv.length ? { checkBeforeARun: true } : {}), ...(c.gate.argv.length ? { checkBeforePosting: true } : {}), ...(c.moveProof.argv.length ? { proofBeforeTheMove: true } : {}),
      ...(Object.values(c.admission.never).some((l) => l.length) ? { neverUse: c.admission.never } : {}),
      ...(c.budgets.length ? { callBudgets: c.budgets.map((b) => `${b.name}: ${b.limit} per ${b.per}${b.host ? ` to ${b.host}` : ''}`) } : {}),
      ...(pub ? { runsMayAskToPublish: [...pub.push.map((x) => `push ${x.branch} to ${x.remote} (${x.repo})`), ...pub.pr.map((x) => `pull requests in ${x.repo}`)] } : {}),
      ...(c.signoff.onlyWhenIAm ? { signsOffOnlyWhereTheOwnerIsThe: c.signoff.onlyWhenIAm } : {}),
    };
    return Object.keys(out).length ? out : null;
  }

  // What a run may ask Test Lab to publish, or null: { push: […], pr: […] }
  const publishes = (project) => { if (project?.customOpen) return null; const p = customOf(project)?.publish; return p && (p.push.length || p.pr.length) ? p : null; };
  const askFor = (p, folder) => `Write ${path.join(folder, 'publish-requests')}${path.sep}<n>.json with a new number each time (1.json, 2.json, …, 10.json: no zeros in front, no other name is read) and nothing but these fields, then wait for <n>.result.json beside it; it says "done", "refused" with the reason, or "unsure": it may have gone through. Do not look for another way when it is refused, and do not ask again when it is unsure; say it in the verdict.${p.push.length ? `\n- A push of a branch of the project folder: {"kind":"push","remote":"…","branch":"…"}. Allowed: ${p.push.map((x) => `${x.branch} to ${x.remote} (${x.repo})`).join('; ')}. Never the main branch, never a force push, a tag or a delete.` : ''}${p.pr.length ? `\n- A pull request: {"kind":"pr","repo":"owner/name","head":"…","base":"…","title":"…","bodyFile":"…"}, its text in a file in ${folder}. Allowed in: ${p.pr.map((x) => x.repo).join(', ')}. The branch has to be there already.` : ''}`;
  function brief(x, { rulesFile, folder, size = 0 }) {
    const parts = [];
    if (x.plugins.length) parts.push(`Plugins of the team, loaded in this session beside Achilles: ${x.plugins.map((p) => `${p.name} (${p.dir})`).join(', ')}.`);
    const nv = x.custom?.admission.never; const never = [['Accounts', nv?.accounts], ['Ids', nv?.ids], ['Hosts', nv?.hosts]].filter(([, l]) => l?.length);
    if (never.length) {
      const all = never.map(([n, l]) => `- ${n}: ${l.join(', ')}`).join('\n'); const file = path.join(folder ?? '', 'never-use.md'); const inFile = !!folder && all.length > 4000; if (inFile) fs.writeFileSync(file, `${all}\n`); // (a long list would not fit on a command line)
      parts.push(`Never use these, not even to look, whatever the ticket says (hand this list to the orchestrator too; a command that names one is refused):\n${inFile ? `The list is long, so it is in a file: read ${file} first, all of it.` : all}`);
    }
    if (x.custom?.budgets.length) parts.push(`Call budgets of the team for outside services. Keep count and stay within them, tests and scripts included; when one is used up, wait or report that part blocked (hand this to the orchestrator too):\n${x.custom.budgets.map((b) => `- ${b.name}: at most ${b.limit} call${b.limit === 1 ? '' : 's'} ${{ hour: 'in any hour', day: 'in any 24 hours', run: 'in this run' }[b.per]}${b.host ? ` to ${b.host}` : ''}`).join('\n')}`);
    const pub = x.custom?.publish; if (pub && (pub.push.length || pub.pr.length)) parts.push(`Publishing: you cannot push or open a pull request yourself, and trying is refused. The team lets you ask Test Lab for it, and asking is the only way; it is the one exception to "post nothing, push nothing" in this message. Ask only when the ticket or the team's rules call for it. ${askFor(pub, folder)}`);
    if (x.rules) {
      const r = x.rules; const from = `${r.source}${r.fetchedAt ? `, fetched ${utc(r.fetchedAt)}${r.cached ? ' (it could not be fetched again just now, so this is the copy Test Lab kept)' : ''}` : ''}`;
      const head = `The team's rules (${from}). They hold for this whole run: follow them, and hand them to the orchestrator in the context of delegate_qa. Where they would have you post, push or print a secret, this message wins.${r.cut ? ` Only the first ${r.text.length.toLocaleString('en-US')} of their ${r.chars.toLocaleString('en-US')} characters are used; the rest was left out.` : ''}`;
      const whole = `${head}\n<team-rules>\n${r.text}\n</team-rules>`;
      parts.push(size + whole.length + 200 <= BRIEF_MAX ? whole : `${head}\nThey are long, so they are in a file: read ${rulesFile} first, all of it, before anything else.`);
    }
    return parts.join('\n\n');
  }
  // what a continued session is told: only what is different from what it was started with
  const resumeNote = (x, was, rulesFile, folder) => { const p = x.custom?.publish; return `${x.rules && x.rules.sha !== was?.rules?.sha ? ` The team's rules changed since you started: read ${rulesFile} first; they replace the ones in the brief.` : ''}${p && (p.push.length || p.pr.length) ? ` To publish something, ask Test Lab, as before but in this new folder. ${askFor(p, folder)}` : ''}`; };
  // what a run's record keeps of it
  const record = (x) => ({ ...(x.plugins.length ? { plugins: x.plugins.map((p) => p.dir) } : {}), ...(x.rules ? { rules: { source: x.rules.source, sha: x.rules.sha, ...(x.rules.fetchedAt ? { fetchedAt: x.rules.fetchedAt } : {}), ...(x.rules.cut ? { cut: true } : {}) } } : {}) });
  // The check before posting, and the proof before a passed ticket moves; null when the project has none
  const asked = (project, id) => (project.customOpen ? { confirmed: false, open: project.customOpen, hash: null } : approvals?.state(project, id));
  const gated = (project) => !!asked(project, 'gate');
  const check = (project, x) => { const cmd = asked(project, 'gate'); return cmd ? checkDraft({ ...x, cmd: { ...cmd, alive } }) : null; };
  const proof = (project, x) => { const cmd = asked(project, 'moveProof'); return cmd ? prove({ ...x, cmd: { ...cmd, alive } }) : null; };

  // a project taken out of Test Lab: the copy of its rules file goes too (its log and journal are in its own folder)
  const forget = (pid) => { try { fs.rmSync(cacheFile(pid), { force: true }); } catch { /* a copy nobody reads any more */ } };

  return { forget, close, forCoordinator, journal, collect, publishes, publisher, audit, prepare, noAchilles, gated, check, proof, quiet, guard, guardNow, beforeBudgets, brief, resumeNote, record, cacheFile };
}
module.exports = { createTeam, pluginOf, BRIEF_MAX };
