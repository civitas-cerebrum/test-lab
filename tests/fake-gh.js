// A stand-in `gh` for the checks: it opens nothing. It logs what it was asked (with the body's text) and answers with a
// made-up address, or fails when TEST_LAB_FAKE_GIT's file says { ghFails: "why" }. { ghSlow: ms }: it has done it, and
// answers so much later. `pr list` answers { prs }.
const fs = require('node:fs');
const c = JSON.parse(fs.readFileSync(process.env.TEST_LAB_FAKE_GIT, 'utf8')); const argv = process.argv.slice(2); const of = (k) => argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
if (argv[1] === 'list') { fs.appendFileSync(c.log, `${JSON.stringify({ gh: argv })}\n`); process.stdout.write(JSON.stringify(c.prs ?? [])); process.exit(0); }
fs.appendFileSync(c.log, `${JSON.stringify({ gh: argv, body: fs.readFileSync(of('body-file'), 'utf8') })}\n`);
if (c.ghSlow) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, c.ghSlow);
if (c.ghFails) { process.stderr.write(`${c.ghFails}\n`); process.exitCode = 1; } else process.stdout.write(`https://${of('repo')}/pull/77\n`);
