// What was done for a project without a person's click: pushes and pull requests a run asked for, and tool calls one of
// the team's own rules let through. One JSON line each, only ever added to, masked before it is written, in Test Lab's
// data folder (a run cannot write there).
const fs = require('node:fs'); const path = require('node:path');

function createAudit({ dir }) {
  const file = (pid) => path.join(dir, 'projects', pid, 'audit.jsonl');
  return {
    file,
    append(pid, entry) { fs.mkdirSync(path.dirname(file(pid)), { recursive: true }); fs.appendFileSync(file(pid), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`); },
    // the last entries, newest first; only the end of a long log is read
    tail(pid, max = 100) {
      let fd; try {
        fd = fs.openSync(file(pid), 'r'); const size = fs.fstatSync(fd).size; const n = Math.min(size, 512 * 1024); const b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, size - n);
        const lines = b.toString('utf8').split('\n'); if (n < size) lines.shift();
        const all = lines.filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
        // a request to publish is written when it starts and when it is over: shown once, by how it ended when that is known
        const id = (e) => (e.what === 'publish' && e.run && e.n ? `${e.run} ${e.n}` : null); const over = new Set(all.filter((e) => e.state !== 'started').map(id));
        return all.filter((e) => e.state !== 'started' || !over.has(id(e))).slice(-max).reverse();
      } catch { return []; } finally { if (fd != null) fs.closeSync(fd); }
    },
  };
}
module.exports = { createAudit };
