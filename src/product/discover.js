// The workflow builder's eyes: what a team's Jira project and repository already say about how they work, turned
// into a proposed testing workflow the person confirms or corrects. Reads only; nothing here writes anywhere.
const fs = require('node:fs');
const path = require('node:path'); const { isFull, notFull, folderOf } = require('../full-path');
const { execFile } = require('node:child_process');

const exists = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };
const text = (p, max = 200_000) => { try { return require('../text-file').readTextFile(p).slice(0, max); } catch { return null; } };
const names = (p) => { try { return fs.readdirSync(p); } catch { return []; } };

const first = (list, patterns) => { for (const re of patterns) { const hit = list.find((s) => re.test(s)); if (hit) return hit; } return null; };

async function discoverJira(client, project) {
  // what cannot be read is left out of the proposal; where something else answers for Jira, nothing is proposed from it
  const orElse = (none) => (err) => { if (err?.kind === 'other' || err?.elsewhere) throw err; return none; };
  const [types, team, recent] = await Promise.all([
    client.statuses(project),
    client.team(project).catch(orElse([])),
    client.search(`project = "${project}" ORDER BY updated DESC`, 100).catch(orElse([])),
  ]);
  const order = { new: 0, indeterminate: 1, done: 2 };
  const seen = new Map();
  for (const t of types) for (const s of t.statuses) if (!seen.has(s.name)) seen.set(s.name, s.category);
  const statuses = [...seen].map(([name, category]) => ({ name, category, count: recent.filter((i) => i.status === name).length }))
    .sort((a, b) => (order[a.category] ?? 1) - (order[b.category] ?? 1));
  const all = statuses.map((s) => s.name);
  const mid = statuses.filter((s) => s.category === 'indeterminate').map((s) => s.name);
  const done = statuses.filter((s) => s.category === 'done').map((s) => s.name);
  const trigger = first(mid, [/ready for (test|qa)/i, /^(in )?(test|testing|qa)\b/i, /\b(test|qa)\b/i, /review/i]) ?? first(all, [/\b(test|qa)\b/i]);
  // where a pass goes: a status named for it. With no such name, propose none: falling back to the first done
  // status ("Done") would propose closing tickets and drop that status from the never-touch list below.
  const pass = first(all.filter((s) => s !== trigger), [/^tested$/i, /\btested\b/i, /ready (for|to) (release|deploy|prod)/i, /accept/i, /verified/i, /\bapproval\b/i]);
  // a status a failed ticket goes back to: named like it, and actually used lately (or named for rework outright)
  const used = (name) => (statuses.find((s) => s.name === name)?.count ?? 0) > 0;
  const reworkSubtask = types.find((t) => t.subtask && /rework|defect|bug/i.test(t.type))?.type ?? null;
  const failCandidates = all.filter((s) => s !== trigger && (/rework|reopen|changes requested/i.test(s) || used(s)));
  const fail = reworkSubtask && !failCandidates.some((s) => /rework|reopen|changes requested/i.test(s)) ? null
    : first(failCandidates, [/rework/i, /reopen/i, /changes requested/i, /^in progress$/i, /in dev/i, /to ?do/i]);
  // which issue types are in the testing status now, and how many of each
  const standard = types.filter((t) => !t.subtask && !/epic|initiative/i.test(t.type)).map((t) => t.type);
  const typeCounts = {};
  if (trigger) {
    const inTrigger = await client.search(`project = "${project}" AND status = "${trigger.replace(/"/g, '')}" ORDER BY updated DESC`, 100).catch(orElse([]));
    for (const i of inTrigger) if (i.type) typeCounts[i.type] = (typeCounts[i.type] ?? 0) + 1;
  }
  const seenTypes = standard.filter((t) => typeCounts[t] > 0);
  const testable = seenTypes.length ? seenTypes : standard;
  // a person-picker field named for testing, used on tickets in the testing status, instead of the assignee
  let testerField = null;
  if (trigger && client.userFields) {
    const fields = (await client.userFields().catch(orElse([]))).filter((f) => /\b(tester|qa|test(ed)? by|verifier)\b/i.test(f.name));
    for (const f of fields) {
      const n = await client.search(`project = "${project}" AND status = "${trigger.replace(/"/g, '')}" AND cf[${f.id.replace('customfield_', '')}] is not EMPTY`, 100).catch(orElse(null));
      if (n && n.length) { testerField = { id: f.id, name: f.name, used: n.length }; break; }
    }
  }
  // how the team reports defects: count what was filed lately as each candidate type
  const q = (x) => `"${String(x).replace(/"/g, '')}"`;
  const recentOf = async (type) => (await client.search(`project = ${q(project)} AND issuetype = ${q(type)} AND created >= -90d ORDER BY created DESC`, 100).catch(orElse([]))).length;
  const subCands = types.filter((t) => t.subtask && /rework|defect|bug|fix|issue found/i.test(t.type)).map((t) => t.type);
  const stdCands = types.filter((t) => !t.subtask && /^(bug|defect)s?$/i.test(t.type)).map((t) => t.type);
  const counts = {};
  const many = (n) => (n >= 100 ? '100 or more' : String(n)); // the search reads at most 100
  for (const ty of [...subCands, ...stdCands]) counts[ty] = await recentOf(ty);
  const linkTypes = client.linkTypes ? await client.linkTypes().catch(orElse([])) : [];
  const linkType = linkTypes.find((l) => /^relates?$/i.test(l.name))?.name ?? linkTypes.find((l) => /block/i.test(l.name))?.name ?? linkTypes[0]?.name ?? 'Relates';
  const bestSub = subCands.sort((a, b) => counts[b] - counts[a])[0] ?? null; const bestStd = stdCands.sort((a, b) => counts[b] - counts[a])[0] ?? null;
  let defects;
  if (bestSub && counts[bestSub] >= (bestStd ? counts[bestStd] : 0) && counts[bestSub] > 0) defects = { mode: 'subtask', issueType: bestSub, linkType, reason: `${many(counts[bestSub])} "${bestSub}" sub-task${counts[bestSub] === 1 ? ' was' : 's were'} created in the last 90 days${bestStd ? `, against ${many(counts[bestStd])} "${bestStd}" issue${counts[bestStd] === 1 ? '' : 's'}` : ''}, so defects look like they are filed as sub-tasks of the ticket.` };
  else if (bestStd && counts[bestStd] > 0) defects = { mode: 'issue', issueType: bestStd, linkType, reason: `${many(counts[bestStd])} "${bestStd}" issue${counts[bestStd] === 1 ? ' was' : 's were'} created in the last 90 days${bestSub ? ` and ${many(counts[bestSub])} "${bestSub}" sub-tasks` : ''}, so defects look like their own issues, linked to the ticket.` };
  else defects = { mode: 'comment', issueType: bestSub ?? bestStd ?? '', linkType, reason: 'No bug type was used lately, so bugs are proposed to go in the comment. Choose how your team reports them.' };
  // statuses a ticket has left the team's hands in: never picked up, commented on or moved, except where a pass goes
  const never = done.filter((x) => x !== pass);
  // other stages the status names suggest, offered as templates the person can add
  const suggest = [];
  const findAll = (re) => all.filter((x) => re.test(x) && x !== trigger && x !== pass);
  const review = findAll(/review|\bpr\b|pull request|awaiting merge/i);
  if (review.length) suggest.push({ name: 'Before merge', purpose: 'pre-merge', statuses: review, reason: `"${review.join('", "')}" ${review.length === 1 ? 'reads' : 'read'} like the change is still open, so it can be tested on its branch before it merges.` });
  const shared = findAll(/merged|staging|deployed|acceptance|\buat\b|release candidate|test env/i);
  if (shared.length) suggest.push({ name: 'Confirm on a shared environment', purpose: 'confirm', statuses: shared, reason: `"${shared.join('", "')}" ${shared.length === 1 ? 'reads' : 'read'} like the change has reached a shared environment, where fixes can be confirmed.` });
  const prep = findAll(/refined|ready for dev|ready for development|groomed|selected for development/i);
  if (prep.length) suggest.push({ name: 'Plan the testing', purpose: 'prepare', statuses: prep, reason: `"${prep.join('", "')}" ${prep.length === 1 ? 'reads' : 'read'} like work is refined but not built yet: a good time for a test plan and questions.` });

  // who usually holds tickets in the testing status, and who holds them before it
  const tally = (pred) => { const m = new Map(); for (const i of recent.filter(pred)) if (i.assigneeId) m.set(i.assigneeId, (m.get(i.assigneeId) ?? 0) + 1); return m; };
  const inTest = tally((i) => i.status === trigger);
  const building = tally((i) => i.status !== trigger && seen.get(i.status) === 'indeterminate');
  const people = team.map((u) => {
    const t = inTest.get(u.accountId) ?? 0; const b = building.get(u.accountId) ?? 0;
    return { ...u, role: t > 0 && t >= b ? 'tester' : b > 0 ? 'developer' : 'other', seen: t + b };
  }).sort((a, b) => b.seen - a.seen || a.name.localeCompare(b.name));
  return {
    project, types: types.map((t) => ({ type: t.type, subtask: t.subtask, statuses: t.statuses.map((s) => s.name), inTrigger: typeCounts[t.type] ?? 0 })), statuses, team: people, sampled: recent.length, testerField, reworkSubtask,
    proposal: { trigger: trigger ? [trigger] : [], types: testable, onPass: pass, onFail: fail ?? null, assignedTo: testerField ? `field:${testerField.id}` : 'anyone' },
    practices: { defects, never, linkTypes: linkTypes.map((l) => l.name), defectCounts: counts }, stageSuggestions: suggest,
    reasons: {
      trigger: trigger ? `"${trigger}" reads like the status where work waits for testing${statuses.find((s) => s.name === trigger)?.count ? ` (${statuses.find((s) => s.name === trigger).count} of the last ${recent.length} updated tickets are in it)` : ''}.` : 'No status name mentions testing or QA, so choose where tickets wait for a tester.',
      onPass: pass ? `"${pass}" looks like where a ticket goes once it is tested.` : 'Choose where a passed ticket should go, or leave it where it is.',
      onFail: fail ? `"${fail}" looks like where a ticket goes back to when something is wrong.` : reworkSubtask ? `The project has a "${reworkSubtask}" sub-task type, so failures are probably filed as sub-tasks and the ticket stays where it is. Test Lab files them that way (set on the "How you work" step).` : 'Choose where a failed ticket should go, or leave it where it is.',
      types: Object.keys(typeCounts).length ? `In "${trigger}" now: ${Object.entries(typeCounts).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t} ${n}`).join(', ')}.` : '',
      never: never.length ? `"${never.join('", "')}" ${never.length === 1 ? 'is' : 'are'} in Jira's done category: work there has left the team's hands, so Test Lab is proposed to leave it alone.` : '',
      assignedTo: testerField ? `Tickets in "${trigger}" have a "${testerField.name}" field (${testerField.used} set), so it is proposed to pick up only tickets where you are the ${testerField.name}.` : '',
    },
  };
}

// (never waited for by the whole app: on a slow disk each answer takes seconds, and every click made meanwhile would be kept for what comes after)
const git = (dir, args) => new Promise((done) => { execFile('git', ['-C', dir, ...args], { encoding: 'utf8', timeout: 5000, windowsHide: true }, (err, out) => done(err ? null : out.trim())); });

async function discoverRepo(typed, home) {
  const dir = folderOf(typed, home);
  if (dir && !isFull(dir)) return { ok: false, error: notFull(dir) };
  if (!dir || !exists(dir)) return { ok: false, error: 'That folder does not exist' };
  let st; try { st = fs.statSync(dir); } catch { st = null; }
  if (!st?.isDirectory()) return { ok: false, error: 'That is not a folder' };
  let pkg = null; try { pkg = JSON.parse(text(path.join(dir, 'package.json')) ?? 'null'); } catch { pkg = null; }
  const deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };
  const frameworks = [['@playwright/test', 'Playwright'], ['cypress', 'Cypress'], ['webdriverio', 'WebdriverIO'], ['appium', 'Appium'], ['vitest', 'Vitest'], ['jest', 'Jest'], ['@civitas-cerebrum/element-interactions', 'Achilles element interactions']].filter(([d]) => d in deps).map(([, n]) => n);
  const top = names(dir);
  const pwConfig = top.find((n) => /^playwright\.config\.(ts|js|mjs|cjs)$/.test(n)) ?? null;
  const urls = new Set(); const from = new Map(); // each address, and the file it was read from
  const addUrl = (url, file) => { urls.add(url); if (!from.has(url)) from.set(url, file); };
  const cfg = pwConfig ? text(path.join(dir, pwConfig)) ?? '' : '';
  for (const m of cfg.matchAll(/baseURL\s*:\s*['"`](https?:\/\/[^'"`\s]+)['"`]/g)) addUrl(m[1], pwConfig);
  // env files: names of the variables only, never their values
  const envNames = new Set(); const envFiles = [];
  for (const n of top.filter((x) => /^\.env(\..+)?$/.test(x))) {
    envFiles.push(n);
    for (const line of (text(path.join(dir, n), 50_000) ?? '').split('\n')) {
      const m = line.match(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/);
      if (!m) continue;
      envNames.add(m[1]);
      if (/\.env\.(example|sample|template)$/.test(n) && /(URL|HOST)$/.test(m[1])) { const v = m[2].trim().replace(/^['"]|['"]$/g, ''); if (/^https?:\/\/[^\s]+$/.test(v) && !/[@]/.test(v)) addUrl(v, n); }
    }
  }
  // per-environment env files (.env.staging and the like): the environment's address only, never another value
  const envEnvironments = [];
  for (const n of envFiles.filter((x) => /^\.env\.[\w-]+$/.test(x) && !/\.(example|sample|template|dist|defaults?)$/.test(x))) {
    let url = null;
    for (const line of (text(path.join(dir, n), 50_000) ?? '').split('\n')) {
      const m = line.match(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]*(?:_URL|_HOST)|BASE_URL)\s*=\s*(.*)$/); if (!m) continue;
      const v = m[2].trim().replace(/^['"]|['"]$/g, '');
      if (/^https?:\/\/[^\s@]+$/.test(v)) { url = v; break; }
    }
    envEnvironments.push({ name: n.slice(5), file: n, url, tracked: false });
  }
  const [tracked, origin, inside, branch] = await Promise.all([Promise.all(envEnvironments.map((e) => git(dir, ['ls-files', '--', e.file]))), git(dir, ['remote', 'get-url', 'origin']), git(dir, ['rev-parse', '--is-inside-work-tree']), git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])]);
  envEnvironments.forEach((e, i) => { e.tracked = !!tracked[i]; });
  const seedScripts = Object.entries(pkg?.scripts ?? {}).filter(([k]) => /seed|fixture|reset|db:/i.test(k)).map(([k]) => `npm run ${k}`).slice(0, 6);
  const testDirs = ['tests', 'test', 'e2e', 'cypress', 'spec', '__tests__'].filter((d) => exists(path.join(dir, d)));
  const remote = (origin ?? '').replace(/\/\/[^@/]*@/, '//').replace(/\.git$/, '') || null;
  const ci = [exists(path.join(dir, '.github', 'workflows')) && 'GitHub Actions', exists(path.join(dir, '.gitlab-ci.yml')) && 'GitLab CI', exists(path.join(dir, 'Jenkinsfile')) && 'Jenkins', exists(path.join(dir, '.circleci')) && 'CircleCI', exists(path.join(dir, 'azure-pipelines.yml')) && 'Azure Pipelines'].filter(Boolean);
  const accountVars = [...envNames].filter((n) => /(USER|USERNAME|EMAIL|LOGIN|PASSWORD|PASS)(_|$)/.test(n)).slice(0, 40);
  return {
    ok: true, dir, name: pkg?.name ?? path.basename(dir), isGit: inside === 'true', branch, remote,
    frameworks, playwrightConfig: pwConfig, testDirs, ci, scripts: Object.keys(pkg?.scripts ?? {}).filter((s) => /test|e2e|spec|lint/.test(s)).slice(0, 12),
    envEnvironments, seedScripts, envFiles, envNames: [...envNames].slice(0, 80), accountVars, urls: [...urls].slice(0, 8), urlFiles: Object.fromEntries([...from].slice(0, 8)),
    achilles: { runs: require('../checkout').recordRoots(dir).some((d) => exists(path.join(d, '.achilles', 'runs'))), journeyMap: exists(path.join(dir, 'tests', 'e2e', 'docs', 'journey-map.md')) },
    hasPackage: !!pkg,
  };
}

module.exports = { folderOf, discoverJira, discoverRepo };
