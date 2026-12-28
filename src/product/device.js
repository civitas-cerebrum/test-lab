// Which phone a run needs. Before it starts: the ticket's platform ("[Android] …") and the project's capabilities files
// (tests/capabilities/*.json, one per device, the only place Achilles lets a device be named). While it runs: every shell
// command is read before it is given, through npm scripts and script files, for whether it uses a phone and which one.
// A command that only mentions one (grep, git, echo) does not count. "sure" says that it addresses adb, a device or an
// emulator itself. What only may (WebdriverIO, a word in a script) counts where the project or its ticket has to do with
// phones (phonesIn, phones.js) and nowhere else: a website's tests are never held up for a phone. WebdriverIO settings that
// name a phone are sure too.
'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { execFile } = require('node:child_process'); const { textOf } = require('./run-hook'); // (both are copied out for a run's guard, without ../text-file)

const text = (f, max = 5_000_000) => { try { return fs.statSync(f).size <= max ? textOf(fs.readFileSync(f)).replace(/^\uFEFF/, '') : null; } catch { return null; } };
const json = (f) => { try { return JSON.parse(text(f)); } catch { return null; } };
const uniq = (l) => [...new Set(l)];

/* ---------- the project's phones ---------- */
// "${NAME}" is taken from the run's environment; what stays unknown is null
function fill(v, env = {}) { let missing = false; const s = String(v ?? '').replace(/\$\{(\w+)\}|\$(\w+)/g, (_, a, b) => { const x = env[a ?? b]; if (!x) missing = true; return x ?? ''; }).trim(); return missing || !s ? null : s; }
function readCapabilities(file, env) {
  const j = json(file); if (!j || typeof j !== 'object' || Array.isArray(j)) return null; const platform = String(j.platformName ?? '').toLowerCase();
  const said = j['appium:udid'] ?? j.udid ?? j['appium:options']?.udid ?? null; if (!['android', 'ios'].includes(platform)) return null; if (said == null || said === '') return { platform, udid: null };
  const udid = fill(said, env); return udid ? { platform, udid } : null;
}
function capabilities(repo, env = {}) {
  const dir = path.join(repo ?? '', 'tests', 'capabilities'); let names = []; try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort(); } catch { return []; }
  return names.map((n) => { const c = readCapabilities(path.join(dir, n), env); return c?.udid ? { ...c, file: `tests/capabilities/${n}` } : null; }).filter(Boolean);
}
// What a run of this ticket needs before it starts: { platform, phones: [{ udid, file, platform }] } (any one of them), or
// null: none, or not known until it uses one. known: the phone an earlier run of the ticket used.
function needOf({ repo, summary = '', purpose = null, known = null, env = {} }) {
  if (purpose === 'prepare') return null;
  const all = capabilities(repo, env); const one = (l) => l.filter((c, i) => l.findIndex((x) => x.udid === c.udid) === i);
  if (known) { const c = all.find((x) => x.udid === known); return { platform: c?.platform ?? null, phones: [c ?? { udid: known, file: null, platform: null }] }; }
  const tag = /^\s*\[([A-Za-z]+)\]/.exec(String(summary))?.[1]?.toLowerCase() ?? null; const forced = String(env.E2E_PLATFORM ?? '').toLowerCase();
  const web = () => { try { return fs.readdirSync(repo).some((n) => /^(playwright|cypress)\.config\./.test(n)); } catch { return true; } };
  const platform = ['android', 'ios'].includes(tag) ? tag : ['web', 'api', 'desktop'].includes(tag) ? null : ['android', 'ios'].includes(forced) ? forced : all.length && !web() ? all[0].platform : null;
  const phones = platform ? one(all.filter((c) => c.platform === platform)) : []; return phones.length ? { platform, phones } : null;
}

// Whether this project has to do with phones at all: a phone among its capabilities (with or without a udid), Achilles'
// platform tests, or an app of its own beside them.
function phonesIn(repo, env = {}) {
  const has = (...p) => fs.existsSync(path.join(repo ?? '', ...p)); const list = (d) => { try { return fs.readdirSync(path.join(repo ?? '', d)); } catch { return []; } };
  return /^(android|ios)$/i.test(env.E2E_PLATFORM ?? '') || list('tests/capabilities').some((n) => n.endsWith('.json') && /^(android|ios)$/i.test(json(path.join(repo, 'tests', 'capabilities', n))?.platformName ?? '')) || has('tests', 'platform') || list('.').some((n) => /^playwright\.platform\.config\./.test(n))
    || ['', 'app', 'android/app'].some((d) => has(d, 'src', 'main', 'AndroidManifest.xml')) || list('ios').some((n) => /\.xc(odeproj|workspace)$/.test(n));
}
const askedForPhone = (summary) => /^\s*\[(android|ios)\]/i.test(String(summary ?? ''));

/* ---------- a command ---------- */
const READS = /^(grep|egrep|fgrep|rg|ag|cat|bat|less|more|head|tail|sed|echo|printf|ls|find|which|type|whereis|man|git|wc|diff|jq|test|\[|\[\[|stat|file|cp|mv|mkdir|touch|chmod|rm|tee|cd|export|curl|open|code|unzip|tar)$/;
const ADB = /(?:^|[\s"'=(/\\])adb(?:\.exe)?["']?(?=\s|$|["'])|\$\{?\w*ADB\w*\}?/;
const OTHER = /\bwdio\s+session\b(?!.*\s(--help|--version)\b)|\bwdio\s+run\b|(^|[\s/])(scrcpy|fastboot|maestro|ios-deploy|idevice\w+)\b|\bdevicectl\b|gradlew?\b.*\b(connected\w*Test\b|install[A-Z]\w*|:install\w+)|\bflutter\s+(run|drive|install)\b|\bdetox\s+test\b/;
// adb told to do something, in a command line or in a program's list of words ('adb', ['shell', …]); not the word alone
const ADB_CALL = /\badb(?:\.exe)?["'`]?(?:[\s,"'`[(]+-(?:[deat]|[stHPL][\s,"'`]+[^\s,"'`]+))*[\s,"'`[(]+(?:shell|install(?:-multiple)?|uninstall|push|pull|logcat|reboot|root|unroot|remount|forward|reverse|exec-out|emu|wait-for-\w+|reconnect|tcpip|usb|disconnect|sideload|bugreport|kill-server|jdwp)\b/;
const SURE_FILE = /\bE2E_PLATFORM["'\]]*\s*[=:]\s*["']?(?:android|ios)\b|\bplatformName["']?\s*:\s*["'](?:android|ios)\b|\bdevicectl\b|\bidevice(?:info|installer|_id|syslog)\b|\bfastboot\s+(?:-s|flash|boot|reboot|devices|erase)\b|:4723\b/i;
const sureText = (t) => ADB_CALL.test(t) || SURE_FILE.test(t);
const SURE = /(^|[\s/])(scrcpy|fastboot|maestro|ios-deploy|idevice\w+)\b|\bdevicectl\b|gradlew?\b.*\b(connected\w*Test|:?install\w*(Debug|Release|AndroidTest))\b|\bflutter\s+(drive|install)\b|\bdetox\s+test\b|\bwdio\s+session\b.*\s(android|ios)\b|\breact-native\s+run-(android|ios)\b|\bflutter\b(?=.*\s(test|run)\b).*\s(-d|--device-id)[\s=]/;
// an app of Flutter on this computer or in a browser
const FLUTTER_HERE = /\bflutter\b.*\s(?:-d|--device-id)[\s=]+["']?(?:chrome|edge|web-server|macos|linux|windows|flutter-tester)\b/;
// What WebdriverIO settings say of a phone: a platform, an automation or a service of Appium's that is not a desktop's
const PHONE_SET = /\bplatformName["'`]?\s*[:=][^,;}\n]*["'`](?:android|ios)["'`]|\bautomationName["'`]?\s*[:=](?!\s*["'`](?:mac2?|windows|chromium|gecko|safari|novawindows)["'`])|["'`]appium:(?!automationName)|\budid["'`]?\s*:|\bservices["'`]?\s*[:=][\s\S]{0,400}?["'`]appium["'`]|@wdio\/appium-service/i;
const DESKTOP_SET = /\bplatformName["'`]?\s*[:=]\s*["'`](?:mac|windows|linux)|\bautomationName["'`]?\s*[:=]\s*["'`](?:mac2?|windows|chromium|gecko|safari|novawindows)["'`]/i;
const phoneSet = (t) => PHONE_SET.test(t) && !(DESKTOP_SET.test(t) && !/["'`](?:android|ios|uiautomator2|xcuitest|espresso)["'`]/i.test(t));
// phones rented at a service: none of this computer's, so none to share. An Appium service of its own beside it is one here.
const CLOUD = /browserstack|\bbstack:|saucelabs|\bsauce(?::options|_username)|["'`]sauce["'`]|lambdatest|\blt(?::options|_username)|testingbot|perfectomobile|kobiton|headspin|\bdevicefarm\b/i;
const cloudSet = (t) => CLOUD.test(t) && !/\bservices["'`]?\s*[:=][\s\S]{0,400}?["'`]appium["'`]|@wdio\/appium-service/i.test(t);
const bare = (t) => t.replace(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (_, s) => s ?? ' '); // without comments; "//" in an address stays
// tests of a website: they name a browser and nothing of a phone
const WEB_ONLY = (t) => /\bbrowserName\b/.test(t) && !phoneSet(t) && !/\bplatformName["'`]?\s*:\s*[^\s"'`]/.test(t);
// "capabilities: [ … ]" written out in these settings, with nothing brought in from elsewhere; or null
function ownCaps(t) { const m = /\bcapabilities["'`]?\s*[:=]\s*(?=\[)/.exec(t); if (!m) return null; let d = 0; for (let i = m.index + m[0].length, from = i; i < t.length; i += 1) { if (/[[{]/.test(t[i])) d += 1; else if (/[\]}]/.test(t[i]) && !(d -= 1)) { const c = t.slice(from, i + 1); return /\.\.\.|[[,]\s*[A-Za-z_$][\w.$]*(?:\([^)]*\))?\s*(?=[,\]])/.test(c) ? null : c; } } return null; }
const PULLS = /(?:from|import|require\(|import\()\s*["'](\.[^"']+)["']/g;
const beside = (from, rel) => { const base = path.resolve(path.dirname(from), rel); return [base, ...['.ts', '.js', '.mjs', '.cjs', '.json', '/index.ts', '/index.js'].map((e) => base + e), base.replace(/\.js$/, '.ts')].find((x) => { try { return fs.statSync(x).isFile(); } catch { return false; } }) ?? null; };
// 'phone', 'web' (no phone of this computer) or null (not known) of a settings file, with the files beside it that it pulls in, a few levels deep.
// Capabilities it writes out itself for a browser are what runs, whatever a shared file has for others.
function settingsOf(file) {
  const seen = new Set(); const read = (f, depth) => { if (!f || seen.has(f) || seen.size >= 20) return ''; seen.add(f); const t = text(f, 1_000_000); if (t == null) return ''; const code = bare(t); return [code, ...(depth < 5 ? [...code.matchAll(PULLS)].map((m) => read(beside(f, m[1]), depth + 1)) : [])].join('\n'); };
  const t = text(file, 1_000_000); if (t == null) return null; const own = bare(t); const all = read(file, 0); if (cloudSet(own) || (cloudSet(all) && !/\budid\b/.test(own))) return 'web'; if (phoneSet(own)) return 'phone'; const caps = ownCaps(own); if (caps && WEB_ONLY(caps)) return 'web'; return phoneSet(all) ? 'phone' : WEB_ONLY(all) ? 'web' : null;
}
const IN_FILE = /\badb\b|\bE2E_PLATFORM\b|\bwdio\s+session\b|playwright\.platform|\bwebdriverio\b|\bdevicectl\b|\bidevice\w+|\bfastboot\b/;
const APPIUM = /:4723\/(?!status\b)/; // a session on an Appium server, which uses its own adb
const SCRIPT = /\.(sh|bash|zsh|command|[cm]?[jt]s|py|rb|pl)$/;
const strip = (w) => w.replace(/^["']|["']$/g, '');
function deviceUse(command, { cwd, repo = cwd, env = {} } = {}, depth = 0) {
  let c = String(command ?? ''); if (depth > 4) return null;
  c = c.replace(/"?(?:\$\(|`)\s*(?:which|command\s+-v|type\s+-p)\s+([\w.-]+)\s*(?:\)|`)"?/g, '$1');
  // the text a heredoc, echo or printf writes into a file is not a command, unless this same command runs the file
  const wrote = new Map(); const put = (f, body) => wrote.set(path.resolve(cwd ?? repo, strip(f)), body);
  for (const m of c.matchAll(/^\s*(?:cat|tee)\b([^\n|]*<<-?\s*["']?(\w+)["']?[^\n|]*)\n([\s\S]*?)\n\s*\2\b/gm)) { const f = />>?\s*("[^"]*"|'[^']*'|[^\s<>]+)/.exec(m[1])?.[1] ?? /^\s+(?:-a\s+)?([^\s<>-][^\s<>]*)/.exec(m[1])?.[1]; if (f) put(f, m[3]); }
  for (const m of c.matchAll(/(?:^|[\s;&(])(?:echo|printf)\s+(?:-\w+\s+)?("(?:[^"\\]|\\.)*"|'[^']*')[^;&|\n]*?>>?\s*("[^"]*"|'[^']*'|[^\s;&|]+)/g)) put(m[2], strip(m[1]));
  c = c.replace(/^(\s*(?:cat|tee)\b[^\n|]*<<-?\s*["']?(\w+)["']?[^\n|]*)\n[\s\S]*?\n\s*\2\b/gm, '$1');
  const set = { ...env }; for (const m of c.matchAll(/(?:^|[\s;&(])([A-Za-z_]\w*)=("[^"]*"|'[^']*'|[^\s;&|)]+)/g)) if (!/^\$\(/.test(m[2])) set[m[1]] = strip(m[2]);
  const out = { udids: [], platform: null, unsure: false, recovers: true, sure: false }; let found = false;
  const name = (raw) => { const v = fill(strip(raw), set); if (v && /^[\w.:-]+$/.test(v)) out.udids.push(v); else out.unsure = true; };
  const capsFile = (raw) => { const v = fill(strip(raw), set); const f = v && [path.resolve(cwd ?? repo, v), path.resolve(repo, v), path.join(repo, 'tests', 'capabilities', path.basename(v))].map((x) => readCapabilities(x, set)).find(Boolean); if (f) { if (f.udid) out.udids.push(f.udid); out.platform = f.platform; } else out.unsure = true; };
  const add = (seg, recovers = false, sure = false) => { found = true; out.sure ||= sure; if (!recovers) out.recovers = false; for (const m of seg.matchAll(/(?:\s-s|\s--udid|\s--serial|\s--device-id)[\s=]+("[^"]*"|'[^']*'|\S+)/g)) if (!/wdio|flutter/.test(seg)) name(m[1]); const fl = /\bflutter\b.*\s(?:-d|--device-id)[\s=]+["']?((?=[\w.:-]*\d)[\w.:-]{8,})/.exec(seg); if (fl) name(fl[1]); const cf = /--capabilities[\s=]+("[^"]*"|'[^']*'|\S+)/.exec(seg); if (cf) capsFile(cf[1]); else if (!/\badb\b/i.test(seg) && set.E2E_CAPABILITIES) capsFile(set.E2E_CAPABILITIES); if (/\bios\b|devicectl|idevice|ios-deploy/i.test(seg)) out.platform ??= 'ios'; };
  const inner = (u) => { if (!u) return; found = true; out.udids.push(...u.udids); out.unsure ||= u.unsure; out.sure ||= u.sure; out.platform ??= u.platform; if (!u.recovers) out.recovers = false; };
  let at = cwd ?? repo; // follows cd
  const file = (rel) => { const made = wrote.get(path.resolve(at, rel)); if (made != null) { if (IN_FILE.test(made)) add(' ', false, sureText(made)); return; } const f = [path.resolve(at, rel), path.resolve(cwd ?? repo, rel), path.resolve(repo, rel)].find((x) => { try { return fs.statSync(x).isFile(); } catch { return false; } }); const u = f && usesInFile(f, new Set(), [at, cwd ?? repo, repo]); if (u) add(' ', false, u.sure); };
  for (const seg of c.split(/;|&&|\|\||\||\n|\$\(|`|(?<=\s)&(?=\s)/)) {
    const words = seg.match(/"[^"]*"|'[^']*'|[^\s]+/g) ?? []; let i = 0;
    while (i < words.length && (/^[A-Za-z_]\w*=/.test(words[i]) || /^(sudo|env|time|nohup|exec|xargs|then|do|if|while|!|\(|\{)$/.test(words[i]) || (words[i] === 'timeout' && ++i))) i += 1;
    if (words[i - 1] === 'xargs') while (i < words.length && /^(-|\{\}|\d+$|[A-Z%]$)/.test(words[i])) i += 1;
    // a variable in front is what it stands for, when that is known here
    if (/^["']?\$/.test(words[i] ?? '')) { const v = fill(strip(words[i]), set); if (v && !/\s/.test(v)) words[i] = v; }
    const first = path.basename(strip(words[i] ?? '').replace(/^\(/, '')); if (first === 'cd') { const to = fill(strip(words[i + 1] ?? '').replace(/\)$/, ''), set); if (to) at = path.resolve(at, to); continue; }
    if (first === 'find') { const k = words.findIndex((w) => /^-(exec|execdir|ok|okdir)$/.test(w)); if (k > 0) inner(deviceUse(words.slice(k + 1).filter((w) => !/^(\\|\+)$/.test(w)).join(' '), { cwd: at, repo, env: set }, depth + 1)); continue; }
    if (first === 'curl' && APPIUM.test(seg)) { add(' ', false, true); continue; }
    if (first === 'make' || first === 'gmake') { const C = words.indexOf('-C'); const body = [C > 0 ? path.resolve(at, strip(words[C + 1] ?? '')) : at, repo].flatMap((d) => ['GNUmakefile', 'makefile', 'Makefile'].map((n) => text(path.join(d, n)))).find(Boolean); if (body && targetUses(body, words.slice(i + 1).map(strip).filter((w, n, l) => !w.startsWith('-') && l[n - 1] !== '-C' && !w.includes('=')))) add(' ', false, sureText(body)); continue; }
    if (!first || READS.test(first) || (first === 'command' && /^-/.test(words[i + 1] ?? ''))) continue;
    words[words.length - 1] = words.at(-1).replace(/(?<=[\w.])\)+$/, ''); // the end of ( … )
    const s = ` ${words.slice(i).join(' ')}`;
    if (ADB.test(s)) {
      const after = s.slice(s.search(ADB)).replace(ADB, ' ').trim().split(/\s+/); while (after.length && /^-/.test(after[0])) after.splice(0, /^-(s|t|H|P|L)$/.test(after[0]) ? 2 : 1); const sub = strip(after[0] ?? '');
      if (/^(devices|version|help|start-server|connect|mdns|)$/.test(sub)) continue; add(s, /^(wait-for-|reconnect)/.test(sub), first === 'adb' || first === 'adb.exe' || /^["']?\$/.test(words[i]) || ADB_CALL.test(s)); if (set.ANDROID_SERIAL && !/\s-s\s/.test(s)) name(set.ANDROID_SERIAL); continue;
    }
    if (WDIO.test(s)) { if (/\s--?(help|version)\b/.test(s)) continue; const k = wdioSettings(s, set, at, cwd ?? repo, repo); if (k === 'web') continue; if (k === 'phone') { add(s, false, true); continue; } }
    if (FLUTTER_HERE.test(s)) continue;
    if (OTHER.test(s) || SURE.test(s)) { add(s, false, SURE.test(s)); continue; }
    if (/\bplaywright\s+test\b/.test(s) && !/\s--(list|help)\b/.test(s) && (/^(android|ios)$/i.test(set.E2E_PLATFORM ?? '') || /playwright\.platform\.config|tests\/platform(\/|\s|$)/.test(s))) { out.platform ??= /^(android|ios)$/i.test(set.E2E_PLATFORM ?? '') ? set.E2E_PLATFORM.toLowerCase() : null; add(s, false, !!out.platform); continue; }
    const rest = words.slice(i + 1).map(strip); const args = rest.filter((w) => !w.startsWith('-'));
    if (/^(npm|pnpm|yarn|bun)$/.test(first)) { const k = args.findIndex((w) => /^(run|run-script)$/.test(w)); const script = k >= 0 ? args[k + 1] : args[0] === 't' ? 'test' : args[0]; const line = [at, cwd, repo].map((d) => json(path.join(d ?? '', 'package.json'))?.scripts?.[script]).find((x) => typeof x === 'string'); if (line) { const extra = rest.includes('--') ? ` ${rest.slice(rest.indexOf('--') + 1).join(' ')}` : ''; inner(deviceUse(line + extra, { cwd: at, repo, env: set }, depth + 1)); } continue; }
    if (SCRIPT.test(strip(words[i])) || /^\.{0,2}\//.test(words[i])) file(strip(words[i])); else if (/^(bash|sh|zsh|node|bun|deno|tsx|ts-node|npx|python3?|ruby|perl|source|\.)$/.test(first)) { const f = args.find((w) => SCRIPT.test(w)); if (f) file(f); }
  }
  return found ? { ...out, udids: uniq(out.udids) } : null;
}
// the settings of "wdio [run] [file]" (without a file the usual one): 'phone', 'web', or null
const WDIO = /\bwdio(?:\.cmd)?["']?\s+run\b|(?<=^\s*(?:(?:npx|bunx|pnpx|node|yarn|pnpm|bun|npm(?=\s+(?:exec|x)\b))\s+(?:(?:exec|x|dlx)\s+)?(?:-\S*\s+)*)?["']?(?:[^\s"']*\/)?)wdio(?:\.cmd)?["']?(?=\s*$|\s+(?!(?:config|install|repl|session|--?help|-h|--version|-v)\b))/;
function wdioSettings(s, env, ...dirs) {
  const words = (s.slice(s.search(WDIO)).match(/"[^"]*"|'[^']*'|\S+/g) ?? []).slice(1).map((w) => fill(strip(w), env) ?? ''); const files = words.filter((w) => /\.[cm]?[jt]s$/.test(w)); const said = files.find((w) => /conf/i.test(w)) ?? files.find((w) => !/^-/.test(words[words.indexOf(w) - 1] ?? ''));
  for (const d of dirs) for (const n of said ? [said] : ['ts', 'js', 'mjs', 'cjs'].map((e) => `wdio.conf.${e}`)) { const f = path.resolve(d, n); if (fs.existsSync(f)) return settingsOf(f); } return null;
}
// whether a make target, or one it asks for first, uses a phone
function targetUses(body, goals) {
  const rules = new Map(); let now = []; for (const l of body.split('\n')) { const m = /^([^\s#:=][^:=#]*):(?!=)([^#]*)/.exec(l); if (m) { now = m[1].trim().split(/\s+/); for (const t of now) { const r = rules.get(t) ?? { needs: [], text: '' }; r.needs.push(...m[2].trim().split(/\s+/).filter(Boolean)); rules.set(t, r); } } else if (/^\t/.test(l)) for (const t of now) rules.get(t).text += `${l}\n`; else if (l.trim()) now = []; }
  const seen = new Set(); const look = (t) => { if (seen.has(t)) return false; seen.add(t); const r = rules.get(t); return !!r && (IN_FILE.test(r.text) || r.needs.some(look)); };
  return (goals.length ? goals : [[...rules.keys()].find((k) => !k.startsWith('.'))]).some((t) => t && look(t));
}
// a script and what it pulls in from beside it, comments left out: null, or { sure }
function usesInFile(file, seen = new Set(), dirs = []) {
  if (seen.size > 40 || seen.has(file)) return null; seen.add(file); const body = text(file); if (body == null) return null; let use = null;
  const code = body.split('\n').filter((l) => !/^\s*(#|\/\/|\*|\/\*)/.test(l)).join('\n'); if (IN_FILE.test(code) && !((WEB_ONLY(code) || cloudSet(code)) && !/\badb\b/.test(code))) { use = { sure: sureText(code) }; if (use.sure) return use; }
  for (const l of code.split(/\n|;|&&|\|\|/)) if (/\bwdio\s+run\b/.test(l) && wdioSettings(l, {}, ...dirs, path.dirname(file)) === 'phone') return { sure: true };
  for (const m of code.matchAll(/(?:from|import|require\(|import\()\s*["'](\.[^"']+)["']|(?:^|\n)\s*(?:source|\.|bash|sh)\s+["']?([^\s"';]+)/g)) { const base = path.resolve(path.dirname(file), m[1] ?? m[2]); const f = [base, ...['.ts', '.js', '.mjs', '.cjs', '/index.ts', '/index.js'].map((e) => base + e), base.replace(/\.js$/, '.ts')].find((x) => { try { return fs.statSync(x).isFile(); } catch { return false; } }); const u = f && usesInFile(f, seen, dirs); if (u) { use = u; if (u.sure) return u; } }
  return use;
}
// The phones a command means: those it names, else the one the run holds, else the only one there is. { udids } | { unknown }
function which(use, { held = [], phones = [], states = null }) {
  if (use.udids.length && !use.unsure) return { udids: use.udids };
  if (held.length === 1 && !use.unsure) return { udids: [...held] };
  const known = uniq(phones.filter((p) => !use.platform || p.platform === use.platform).map((p) => p.udid)); if (known.length === 1) return { udids: uniq([...use.udids, ...known]) };
  const on = states && use.platform !== 'ios' ? [...states.keys()] : []; if (!known.length && on.length === 1 && !use.unsure) return { udids: on };
  return { unknown: true };
}

/* ---------- adb ---------- */
// Test Lab only ever asks adb which phones it sees. Window checks name a stand-in (TEST_LAB_ADB) or have none.
function findAdb(env = process.env) {
  if (env.TEST_LAB_ADB) return env.TEST_LAB_ADB.endsWith('.js') ? { file: process.execPath, pre: [env.TEST_LAB_ADB], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } } : env.TEST_LAB_ADB; if (env.TEST_LAB_HARNESS) return null;
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb'; const home = env.HOME ?? os.homedir();
  const dirs = [...[env.ANDROID_HOME, env.ANDROID_SDK_ROOT, path.join(home, 'Library', 'Android', 'sdk'), path.join(home, 'Android', 'Sdk'), env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Android', 'Sdk')].filter(Boolean).map((d) => path.join(d, 'platform-tools')), ...String(env.PATH ?? '').split(path.delimiter).filter(Boolean)];
  return dirs.map((d) => path.join(d, exe)).find((f) => { try { return fs.statSync(f).isFile(); } catch { return false; } }) ?? null;
}
// () → Map(serial → state), or null when adb gives no answer
function createAdb(bin, { timeout = 8000 } = {}) {
  const b = typeof bin === 'function' ? bin : () => bin;
  return () => new Promise((resolve) => { const x = b(); if (!x) { resolve(null); return; } const { file, pre = [], timeout: t = timeout, env } = typeof x === 'string' ? { file: x } : x; execFile(file, [...pre, 'devices'], { timeout: t, windowsHide: true, ...(env ? { env } : {}) }, (err, out) => resolve(err || !/List of devices/.test(out) ? null : new Map([...String(out).matchAll(/^(\S+)\t(\S+)/gm)].map((m) => [m[1], m[2]])))); });
}
const offAdb = (states, udid) => !!states && !/^emulator-\d+$/.test(udid) && !/^[0-9A-F]{8}-[0-9A-F]{16}$|^[0-9a-f]{40}$/i.test(udid) && states.get(udid) !== 'device';

module.exports = { capabilities, phonesIn, askedForPhone, needOf, deviceUse, which, findAdb, createAdb, offAdb };
