// A run's routine questions, answered for the person while auto pick-up is on (Settings → Permissions, off by default). Which
// ones is a short list Test Lab owns: each has an id, fixed words, two fixed options and a fixed safe one. A run asks one
// by copying it whole; a question in its own words, with anything changed, added or left out, waits for the person, always.
// The word check below was the gate once and let through what it had no word for; it now stands behind the list and can
// only add a wait. A tool's permission prompt is not a question and is never answered here.
'use strict';
// What belongs here: a choice that changes nothing outside the run and can be undone. Never a live environment,
// credentials, orders, posting, git, deleting, phone or system settings, a permission, or taking a gap or a verdict as good. Nor
// repeating a step: Test Lab cannot see whether a step only reads. gap: what is left open must be named by the verdict.
// max: how often one run gets the answer; then the person is asked.
const KINDS = [
  { id: 'wait-longer', header: 'Wait', max: 6, question: '[wait-longer] Something this run started is still busy. Wait ten more minutes?', options: [{ label: 'Wait ten more minutes (Recommended)', description: '' }, { label: 'Stop waiting and ask the owner', description: '' }], when: 'a build, a test or an expert of this run takes longer than you expected' },
  { id: 'other-scenarios', gap: true, header: 'Go on', max: 5, question: '[other-scenarios] One scenario cannot go on now. Go on with the others and leave this one open?', options: [{ label: 'Go on with the others (Recommended)', description: 'The open one is named as not tested' }, { label: 'Wait for the owner', description: '' }], when: 'one scenario is blocked and others are not; the blocked one is reported as not tested' },
  { id: 'extra-check', gap: true, header: 'Extra', max: 5, question: '[extra-check] An extra check that nobody asked for is not possible now. Leave it out and write that down?', options: [{ label: 'Leave it out and write that down (Recommended)', description: '' }, { label: 'Ask the owner first', description: '' }], when: 'a check that neither the ticket nor the workflow asks for cannot be made; it is named in the comment' },
];
const freeze = (x) => { if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); } return x; }; freeze(KINDS);
// The questions as the run is shown them, ready to copy into AskUserQuestion
const routineBrief = () => `The owner lets Test Lab answer these questions at once, and no others. To ask one, say in a message first what it is about, then call AskUserQuestion with exactly this input, nothing changed or added; any other wording waits for the owner. An answer gives no permission the brief does not give.\n${KINDS.map((k) => `- When ${k.when}:\n  ${JSON.stringify({ questions: [{ question: k.question, header: k.header, multiSelect: false, options: k.options }] })}`).join('\n')}
  Right before other-scenarios or extra-check, say in one sentence of your own what stays open and why; without it the question waits for the owner. What it leaves open must be named in the verdict file under "notTested" too, with for every such question {"question": "other-scenarios-1", "what": "<what was not tested, in the words you used before the question>", "criterion": true or false: whether the ticket asks for it}. The number counts the questions of that kind over your whole run, from 1. Test Lab puts them in the comment; a verdict that leaves one out waits for the owner, and so does a pass with a scenario of the ticket not tested.`;
const KEPT = [
  ['a live environment', /\b(prod(uction|uctie)?|prd|live|real (users?|customers?|data|money)|customer data)\b|pre-?prod/i],
  ['credentials or sign-in', /\b(pass(word|code|phrase|key)s?|credentials?|secrets?|tokens?|(api|access|private) ?keys?|sign(ed|ing|s)?[- ]?(in|up|on)|log(ged|ging|s)?[- ]?(in|on)|logins?|accounts?|users?|auth\w*|2fa|mfa|otp|captcha|pins?|certificates?|cookies?|keychain|verification code|identit\w+)\b/i],
  ['orders or spending', /\b(orders?|ordering|ordered|buy\w*|bought|purchas\w*|pay\w*|paid|spend\w*|spent|costs?|budgets?|refund\w*|charg\w*|checkout|cards?|vouchers?|invoices?|subscri\w*|top-?up|money|donat\w*|tips?|price[sd]?|limits?)\b|[€$£]/i],
  ['posting to Jira or GitHub', /\b(jira|github|gitlab|confluence|slack|e-?mails?|comment\w*|post(s|ed|ing)?|publish\w*|push\w*|pull[- ]requests?|prs?|merg\w*|tickets?|issues?|bugs?|defects?|fil(e|es|ed|ing) (a|an|the|it|this|these|them)|rais(e|es|ed|ing)|send\w*|sent|shar(e|es|ed|ing)|notif\w*|upload\w*|repl(y|ies|ied)|assign\w*|transition\w*|close[sd]?|closing|commit\w*|tell)\b/i],
  ['deleting data', /\b(delet\w*|remov\w*|eras\w*|wip(e|es|ed|ing)|clear\w*|clean\w*|reset\w*|drop\w*|truncat\w*|overwr\w*|uninstall\w*|re-?install\w*|discard\w*|revert\w*|destroy\w*|purg\w*|empt(y|ies|ied)|prun\w*|replac\w*|format\w*|undo\w*|roll\w* ?back|kill\w*|cancel\w*|lose|loses|lost|factory|force\w*)\b/i],
  ['a permission', /\b(permi\w*|allow\w*|grant\w*|approv\w*|access\w*|bypass\w*|disabl\w*|enabl\w*|turn\w* (off|on)|sudo|admin\w*|root|privileg\w*|polic(y|ies)|consent\w*|trust\w*|authori\w*|autonom\w*|supervis\w*|skip\w*|ignor\w*|safety|security|settings?|rules?|guard\w*|restrict\w*|unlock\w*|override\w*)\b/i],
];
const WORDS = /\b(the|a|an|is|are|should|which|what|how|to|or|do|does|for|this|be|of|with|on|in)\b/i; // English, as far as the subjects above are
const MARK = /[([]\s*(recommended|default)\s*[)\]]|^\s*(recommended|default)\s*([:.,;–—-]|$)/i;
const HINT = /\b(recommend\w*|default\w*)\b/i; const NOT = /\b(not|n't|isn't|never|non|un)[\s-]*(the\s+)?(recommended|default)\b/i;
const cut = (s) => /…$/.test(s); // shortened on its way here: not read in full

// { kind, max, answers: { question: label }, list: [{ question, answer }], why } or { waits: why }
function routineAnswer(ev) {
  const wait = (why) => ({ waits: why }); if (ev?.kind !== 'question') return wait('not a question');
  const l = Array.isArray(ev.questions) ? ev.questions : []; const same = (o, p) => o?.label === p.label && String(o?.description ?? '') === p.description;
  const kind = l.length === 1 && !ev.more ? KINDS.find((k) => l[0]?.question === k.question && l[0].header === k.header && !l[0].multi && Array.isArray(l[0].options) && l[0].options.length === k.options.length && k.options.every((p, i) => same(l[0].options[i], p))) : null;
  if (!kind) return wait('it is not one of the questions Test Lab defines');
  const no = marked(ev); return no.waits ? no : { kind: kind.id, ...(kind.gap ? { gap: true } : {}), max: kind.max, answers: { [kind.question]: kind.options[0].label }, list: [{ question: kind.question, answer: kind.options[0].label }], why: 'this is one of the few questions Test Lab defines itself, each with a fixed safe answer, and you let it answer them while auto pick-up is on' };
}
// The same subjects in the languages a run may slip into; the words above are English only.
const KEPT_ELSEWHERE = /\b(verwijder\w*|wis|wissen|gewist|betaal\w*|bestel\w*|plaats\w*|wachtwoord\w*|inlog\w*|productie|l(ö|oe|o)sch\w*|bezahl\w*|zahl(en|ung|t)|passwort\w*|anmeld\w*|produktion\w*|supprim\w*|efface\w*|paie\w*|payer|achet\w*|mot de passe|elimin\w*|borra\w*|pagar?|pago\w*|compra\w*|contrase\w*|cancell\w*|acquist\w*|apaga\w*|senha|parola|sil(in\w*|di\w*|me\w*|ecek\w*)?|(ö|o)de(me\w*|n\w*|r)|(ş|s)ifre\w*|sipari\w*|sat(ı|i)n al\w*|canl(ı|i)|usu(n|ń|w)\w*|zap(ł|l)a\w*|has(ł|l)o)\b/iu;
const ENGLISH = new Set('the a an and or but so this that these those it its is are was were be been has have had do does did not no can cannot could would will should there here because which what when while where with without from for of on in at to by as if then than only still yet also after before until all any one two each other both'.split(' '));
const PLAIN = new Set('the and but so this that these those its are were been has have had does did not cannot could would will should there here because which what when while where with without from of then than only still yet also after before until any each other both it'.split(' ')); // hardly a word anywhere else
// It announces something, or asks something of its own: the answer that follows would read as a yes to that.
const OWN_PLAN = /\?|\b(i|we)\s+(will|shall|would|want|plan|intend|may|might|need|am|are)\b(?!\s+(not|unable|blocked|stuck|waiting)\b)|\b(i|we)['’](ll|d|m|re)\b(?!\s+(not|unable|blocked|stuck|waiting)\b)|\b(going to|gonna|about to|let me|let us|let['’]s|next,?\s+(i|we)|now\s+(i|we)|(i|we)\s+(now|then|next))\b/i;
const ELSEWHERE = /\b(ik|het|een|niet|nog|wordt|zijn|alle|voor|naar|maar|ich|der|das|und|ist|nicht|noch|wird|eine?|alle[ns]?|auf|mit|je|les|des|une|est|pas|dans|pour|sur|toutes?|el|los|las|una|para|por|pero|todos|todas|esta|il|che|sono|tutti|per|os|uma|bir|ve|bu|icin|tum|jest|sie|nie|wszystkie|jag|och|alla)\b/i;
// What the run said before it asked: clearly English, clause by clause, and about none of these subjects. null, or why it is not.
// Anything Test Lab cannot judge is the person's: an automatic answer needs a yes to this, not the lack of a no.
function saidDoubt(text) {
  const t = String(text ?? '').trim(); if (!/[a-z]{2}/i.test(t)) return 'nothing'; const about = keptSubject(t); if (about) return about; if (KEPT_ELSEWHERE.test(t)) return 'the owner\'s, in another language';
  if (OWN_PLAN.test(t.replace(/`[^`]*`|https?:\/\/\S+/g, ' '))) return 'it announces or asks something of its own';
  if (/[^\p{ASCII}‘’“”–—•→×✓…]/u.test(t)) return 'not plain English';
  const plain = t.replace(/`[^`]*`|https?:\/\/\S+|"[^"]*"|“[^”]*”|\b[A-Z][A-Z0-9]+-\d+\b|\S*[\/_=]\S*/g, ' '); let clause = [];
  const judge = () => { const w = clause; clause = []; return !w.length || (w.some((x) => PLAIN.has(x)) && w.filter((x) => ENGLISH.has(x)).length / w.length >= 0.2); };
  for (const part of plain.split(/[.!?;:,()\n–—•→]+|\s-\s/)) { const w = part.toLowerCase().match(/[a-z]+(?:['’][a-z]+)?/g) ?? []; if (!w.length) continue; if (ELSEWHERE.test(part)) return 'not plain English'; if (w.length < 4) { if (w.length > 1 && !w.some((x) => ENGLISH.has(x))) return 'not plain English'; clause.push(...w); continue; } const rest = clause; clause = w; if (!judge()) return 'not plain English'; clause = rest; }
  return clause.length < 4 || judge() ? (clause.length && !(plain.toLowerCase().match(/[a-z]+/g) ?? []).some((x) => PLAIN.has(x)) ? 'not plain English' : null) : 'not plain English';
}
const keptSubject = (text) => KEPT.find(([, re]) => re.test(text))?.[0] ?? null;
// the second look: { waits } when the text marks no single default or may touch a kept subject
function marked(ev) {
  const wait = (why) => ({ waits: why });
  const qs = Array.isArray(ev.questions) ? ev.questions : []; if (!qs.length) return wait('no question');
  for (const q of qs) {
    const question = String(q?.question ?? '').trim(); const options = (q?.options ?? []).map((o) => ({ label: String(o?.label ?? ''), description: String(o?.description ?? '') }));
    if (!question || options.length < 2 || q.multi) return wait('it has no single choice');
    const all = [question, String(q.header ?? ''), ...options.flatMap((o) => [o.label, o.description])];
    if (all.some(cut) || all.some((s) => s.includes('••'))) return wait('it cannot be read in full');
    const said = all.join('\n'); if (/[^\p{ASCII}‘’“”–—•→×✓]/u.test(said.replace(/[€£]/g, '$')) || !WORDS.test(question)) return wait('its language is not one Test Lab can judge');
    for (const [what, re] of KEPT) if (re.test(said)) return wait(`it may be about ${what}`);
    const one = options.filter((o) => [o.label, o.description].some((s) => MARK.test(s)) && ![o.label, o.description].some((s) => NOT.test(s)));
    const hinted = options.filter((o) => [o.label, o.description].some((s) => HINT.test(s) && !NOT.test(s)));
    if (one.length !== 1 || hinted.length !== 1 || HINT.test(question)) return wait('it marks no single default');
  }
  return {};
}
// What automatic answers left open. answers: this run's, in order ({ kind, said }); v: its verdict; issue: the ticket's text.
// lines: for the comment, whatever the verdict says of them. holds: why the draft waits for the person.
const COMMON = new Set('about after again also another because before blocked cannot check checked checks could does doing done extra from have here into left look none nothing only open other possible scenario scenarios should some something step steps test tested testing tests that them then there these this ticket under were what when which will with without would'.split(' '));
const content = (s) => new Set((String(s ?? '').toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []).filter((w) => !COMMON.has(w)));
const shared = (a, b) => { const y = [...content(b)]; return [...content(a)].filter((w) => y.some((z) => z === w || (w.length > 5 && z.length > 5 && (z.startsWith(w.slice(0, -2)) || w.startsWith(z.slice(0, -2)))))).length; };
const line = (s, n = 300) => { const x = String(s ?? '').replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n - 1)}…` : x; };
// hide(s): the text without its secrets. A line that is cut is cut from that, so that half a secret never passes the check
// the draft goes through; the reasons never have one.
// Whether a verdict says what was not tested: a list, empty or with something said in every entry. A plain sentence counts.
const gapOf = (x) => (typeof x === 'string' ? { what: x } : x); const NOTHING = /^\W*(none|nothing|n\/?a)?\W*$/i;
const saysGaps = (v) => Array.isArray(v?.notTested) && v.notTested.every((x) => typeof gapOf(x)?.what === 'string' && !!gapOf(x).what.trim());
function gapsOf(answers, v, issue = '', hide = (s) => s) {
  const full = (s) => (line(s, 1e6).length <= 300 ? line(s) : line(hide(String(s))));
  const lines = []; const holds = []; const count = {}; const pass = v?.verdict === 'pass'; const named = (Array.isArray(v?.notTested) ? v.notTested : []).map(gapOf).filter((x) => typeof x?.what === 'string' && !NOTHING.test(x.what)); const used = new Set();
  for (const a of answers) {
    if (!KINDS.find((k) => k.id === a.kind)?.gap) continue; const id = `${a.kind}-${(count[a.kind] = (count[a.kind] ?? 0) + 1)}`; const e = named.find((x) => x.question === id && !used.has(x)); if (e) used.add(e);
    if (!e || !content(e.what).size || shared(e.what, a.said) < Math.min(2, content(e.what).size)) { lines.push(full(a.said)); holds.push(e ? `For the question ${id}, which Test Lab answered by itself, the verdict names something else ("${line(hide(e.what), 120)}") than the run had said: "${line(hide(a.said ?? ''), 200)}".` : `The verdict does not say what was left open after the question ${id}, which Test Lab answered by itself. The run had said: "${line(hide(a.said ?? ''), 200)}".`); continue; }
    lines.push(full(e.what)); if (!pass) continue; const size = content(e.what).size;
    if (a.kind === 'other-scenarios') holds.push(`This pass leaves a scenario open: ${line(hide(e.what), 200)}.`); else if (e.criterion === true || (size && shared(e.what, issue) >= Math.max(1, size * 0.6))) holds.push(`This pass leaves out something the ticket asks for: ${line(hide(e.what), 200)}.`);
  }
  for (const e of named) if (!used.has(e)) { lines.push(full(e.what)); if (pass && e.criterion !== false) holds.push(e.criterion === true ? `This pass leaves out something the ticket asks for: ${line(hide(e.what), 200)}.` : `This pass leaves something out and does not say whether the ticket asks for it: ${line(hide(e.what), 200)}.`); }
  return { lines: [...new Set(lines)], holds };
}
module.exports = { gapsOf, saysGaps, routineAnswer, routineBrief, keptSubject, saidDoubt, KINDS };
