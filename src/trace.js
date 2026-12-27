// Reads the executed steps of one test from its Playwright trace archive (test.trace inside the zip).
const yauzl = require('yauzl');

const strip = (s) => String(s ?? '').replace(/\u001b\[[0-9;]*m/g, '');

function readEntry(zipPath, wanted, maxBytes = 40e6) {
  return new Promise((resolve) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err) return resolve(null);
      let done = false;
      const finish = (v) => { if (!done) { done = true; try { zip.close(); } catch { /* closed */ } resolve(v); } };
      zip.on('entry', (entry) => {
        if (entry.fileName !== wanted) return zip.readEntry();
        if (entry.uncompressedSize > maxBytes) return finish(null);
        zip.openReadStream(entry, (e, stream) => {
          if (e) return finish(null);
          const chunks = [];
          stream.on('data', (c) => chunks.push(c)).on('end', () => finish(Buffer.concat(chunks).toString('utf8'))).on('error', () => finish(null));
        });
      });
      zip.on('end', () => finish(null)).on('error', () => finish(null));
      zip.readEntry();
    });
  });
}

async function readSteps(zipPath) {
  const text = await readEntry(zipPath, 'test.trace');
  if (text == null) return null;
  const byId = new Map();
  const order = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (!e || typeof e !== 'object') continue;
    if (e.type === 'before' && e.callId) {
      const at = Array.isArray(e.stack) ? e.stack[0] : null;
      const step = {
        id: e.callId, parent: e.parentId ?? null, title: String(e.title ?? e.apiName ?? e.method ?? '').slice(0, 400), kind: e.method ?? e.class ?? '',
        start: e.startTime ?? null, ms: null, error: null,
        at: at?.file ? `${String(at.file).split(/[\\/]/).slice(-1)[0]}:${at.line}` : null,
      };
      byId.set(step.id, step); order.push(step);
    } else if (e.type === 'after' && byId.has(e.callId)) {
      const step = byId.get(e.callId);
      if (e.endTime != null && step.start != null) step.ms = Math.round(e.endTime - step.start);
      if (e.error) step.error = strip(e.error.message ?? e.error.name ?? 'failed').slice(0, 3000);
    }
    if (order.length > 6000) break;
  }
  return order.map(({ start, ...s }) => s);
}

module.exports = { readSteps, strip };
