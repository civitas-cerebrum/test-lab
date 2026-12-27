// Which of the programs a check has opened are still there. A process number alone does not say it: once a program has
// ended, the system may give its number to another one (Windows does so within seconds), and that one was counted as a
// terminal left behind. A program seen ended is not there any more, whoever has its number now. So the numbers are looked
// at all the time, not only when the check asks. One that has never been seen ended counts as there.
'use strict';
const { execFileSync } = require('node:child_process');
const lives = (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };
function watch({ alive = lives, everyMs = 20 } = {}) {
  const all = []; const look = () => { for (const p of all) if (!p.ended && !alive(p.pid)) p.ended = Date.now(); };
  const clock = setInterval(look, everyMs); clock.unref?.();
  return {
    all, add(pid) { all.push({ pid, ended: 0 }); }, stop: () => clearInterval(clock),
    left() { look(); return all.filter((p) => !p.ended).map((p) => p.pid); },
    // ended, and its number is another program's now (or it is on the list again, as a later one of ours)
    givenAway() { look(); return all.filter((p) => p.ended && alive(p.pid)).map((p) => p.pid); },
  };
}
// the program that has this number now, for the log
function nameOf(pid) {
  try { return (process.platform === 'win32' ? execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', timeout: 5000, windowsHide: true }) : execFileSync('ps', ['-o', 'comm=', '-p', String(pid)], { encoding: 'utf8', timeout: 5000 })).trim().split(/[\r\n]/)[0].split(/[\\/]/).at(-1).slice(0, 60) || 'gone by now'; } catch { return 'gone by now'; }
}
module.exports = { watch, nameOf, lives };
