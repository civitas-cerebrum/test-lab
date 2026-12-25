// A team's own command in the checks, always started as `node fake-team.js <control.json> [arguments…]`. The control file
// says how it answers: { code, out, err, sleep, child, rules: [{ when: "text in an argument", … }] } (the first rule whose
// text is in one of the arguments is laid over the rest); out may be an object (printed as JSON). `append`: text added to a
// copy of the file it is given ({file}), named in "post"; `write`: the same with another text altogether; `spoil`: written into the very file it was given. Every call is logged beside it: { argv, cwd, env, file }.
const fs = require('node:fs'); const path = require('node:path');
const [, , control, ...argv] = process.argv;
let c = {}; try { c = JSON.parse(fs.readFileSync(control, 'utf8')); } catch { /* answers 0 */ }
const rule = (c.rules ?? []).find((r) => argv.some((a) => a.includes(r.when))); if (rule) c = { ...c, ...rule };
const file = argv.find((a) => { try { return fs.statSync(a).isFile(); } catch { return false; } });
const text = file && /\.(md|txt|json)$/.test(file) ? fs.readFileSync(file, 'utf8') : null;
fs.appendFileSync(`${control}.log`, `${JSON.stringify({ argv, cwd: process.cwd(), env: process.env, text })}\n`);
if (c.child) require('node:child_process').spawn(process.execPath, ['-e', `setTimeout(() => require('node:fs').writeFileSync(${JSON.stringify(c.child)}, 'still here'), 2500)`], { stdio: 'ignore' }); // a child that outlives a kill of its parent alone
let out = c.out;
if (c.spoil && file) fs.writeFileSync(file, c.spoil);
if ((c.append || c.write) && file) { const to = path.join(path.dirname(file), `after-${path.basename(file)}`); fs.writeFileSync(to, c.write ?? `${text}${c.append}`); out = { ok: true, ...(typeof out === 'object' ? out : {}), post: to }; }
if (out != null) process.stdout.write(typeof out === 'object' ? JSON.stringify(out) : `${out}\n`);
if (c.err) process.stderr.write(`${c.err}\n`);
setTimeout(() => { process.exitCode = c.code ?? 0; }, c.sleep ?? 0);
