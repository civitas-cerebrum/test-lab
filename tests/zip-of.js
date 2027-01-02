// A zip made here, for the checks of what is in one: zip({ name: text or bytes }). stored: not packed; flags: 1 says it is locked
const zlib = require('node:zlib');
function zip(files, { stored = false, flags = 0 } = {}) {
  const parts = []; const list = []; let at = 0;
  for (const [name, body] of Object.entries(files)) {
    const n = Buffer.from(name); const raw = Buffer.from(body); const data = stored ? raw : zlib.deflateRawSync(raw); const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(flags, 6); h.writeUInt16LE(stored ? 0 : 8, 8); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(flags, 8); c.writeUInt16LE(stored ? 0 : 8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, data); list.push(c, n); at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(list); const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(list.length / 2, 8); e.writeUInt16LE(list.length / 2, 10); e.writeUInt32LE(dir.length, 12); e.writeUInt32LE(at, 16); return Buffer.concat([...parts, dir, e]);
}
module.exports = { zip };
