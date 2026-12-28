'use strict';
/* Reading and writing zip files (CBZ, EPUB) with nothing but Node. Files are opened only while a
   page is being read, so Windows never says a comic is "in use" when you move or delete it. */
const fs = require('fs'), zlib = require('zlib'), { promisify } = require('util');
const inflate = promisify(zlib.inflateRaw);
const MAX_ENTRY = 400 * 1024 * 1024;

async function readAt(fh, at, len) {
  const b = Buffer.alloc(len); let n = 0;
  while (n < len) { const r = await fh.read(b, n, len - n, at + n); if (!r.bytesRead) break; n += r.bytesRead; }
  return n === len ? b : b.subarray(0, n);
}
const utf8 = new TextDecoder('utf-8', { fatal: true });
const nameOf = b => { try { return utf8.decode(b); } catch { return b.toString('latin1'); } };   // names saved in an old encoding

/** Every file in the zip: Map name -> {name, method, csize, size, at, locked}. */
async function list(file) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const { size } = await fh.stat(), tailLen = Math.min(size, 65557 + 20), tail = await readAt(fh, size - tailLen, tailLen);
    let e = tail.length - 22; while (e >= 0 && tail.readUInt32LE(e) !== 0x06054b50) e--;
    if (e < 0) throw new Error('Damaged zip');
    let count = tail.readUInt16LE(e + 10), cdSize = tail.readUInt32LE(e + 12), cdAt = tail.readUInt32LE(e + 16), end = size - tailLen + e;
    if (e >= 20 && tail.readUInt32LE(e - 20) === 0x07064b50) {                                     // zip64
      const r = await readAt(fh, Number(tail.readBigUInt64LE(e - 12)), 56);
      if (r.length === 56 && r.readUInt32LE(0) === 0x06064b50) { count = Number(r.readBigUInt64LE(32)); cdSize = Number(r.readBigUInt64LE(40)); cdAt = Number(r.readBigUInt64LE(48)); end = Number(tail.readBigUInt64LE(e - 12)); }
    }
    if (cdSize > 200 * 1024 * 1024 || cdSize > size) throw new Error('Damaged zip');
    const shift = Math.max(0, end - cdSize - cdAt);                                                // something stuck in front of the zip
    const cd = await readAt(fh, cdAt + shift, cdSize), out = new Map();
    for (let p = 0, i = 0; i < count && p + 46 <= cd.length && cd.readUInt32LE(p) === 0x02014b50; i++) {
      const nl = cd.readUInt16LE(p + 28), xl = cd.readUInt16LE(p + 30), cl = cd.readUInt16LE(p + 32);
      const x = { name: nameOf(cd.subarray(p + 46, p + 46 + nl)).replace(/\\/g, '/'), locked: !!(cd.readUInt16LE(p + 8) & 1), method: cd.readUInt16LE(p + 10), csize: cd.readUInt32LE(p + 20), size: cd.readUInt32LE(p + 24), at: cd.readUInt32LE(p + 42) };
      for (let q = p + 46 + nl, qe = q + xl; q + 4 <= qe && qe <= cd.length;) {
        const id = cd.readUInt16LE(q), l = cd.readUInt16LE(q + 2);
        if (id === 1) { let o = q + 4; const big = () => { const v = Number(cd.readBigUInt64LE(o)); o += 8; return v; };
          if (x.size === 0xffffffff) x.size = big(); if (x.csize === 0xffffffff) x.csize = big(); if (x.at === 0xffffffff) x.at = big(); }
        q += 4 + l;
      }
      x.at += shift;
      if (!x.name.endsWith('/')) out.set(x.name, x);
      p += 46 + nl + xl + cl;
    }
    return out;
  } finally { await fh.close(); }
}

async function read(file, x) {
  if (x.locked) throw new Error('Locked with a password');
  if (x.csize > MAX_ENTRY || x.size > MAX_ENTRY) throw new Error('Too big');
  const fh = await fs.promises.open(file, 'r');
  try {
    const h = await readAt(fh, x.at, 30);
    if (h.length < 30 || h.readUInt32LE(0) !== 0x04034b50) throw new Error('Damaged zip');
    const d = await readAt(fh, x.at + 30 + h.readUInt16LE(26) + h.readUInt16LE(28), x.csize);
    if (x.method === 0) return d;
    if (x.method === 8) return await inflate(d, { maxOutputLength: MAX_ENTRY });
    throw new Error('Unknown compression');
  } finally { await fh.close(); }
}

/** Writes a zip of already-compressed pictures, one entry at a time (stored, not squeezed again). */
class Writer {
  constructor(file) { this.file = file; this.fd = fs.openSync(file, 'w'); this.at = 0; this.cd = []; }
  put(b) { let n = 0; while (n < b.length) n += fs.writeSync(this.fd, b, n); this.at += b.length; }
  add(name, data) {
    const n = Buffer.from(name, 'utf8'), crc = zlib.crc32(data) >>> 0, h = Buffer.alloc(30), at = this.at;
    if (at + data.length > 0xf0000000 || this.cd.length > 65000) throw new Error('Too big');
    const d = new Date(), time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, date = (d.getFullYear() - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate();
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    this.put(h); this.put(n); this.put(data);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 30); c.writeUInt32LE(at, 42);
    this.cd.push(c, n);
  }
  close() {
    const cd = Buffer.concat(this.cd), at = this.at, e = Buffer.alloc(22), n = this.cd.length / 2; this.put(cd);
    e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(n, 8); e.writeUInt16LE(n, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(at, 16); this.put(e);
    fs.closeSync(this.fd); this.fd = null;
  }
  abort() { if (this.fd != null) try { fs.closeSync(this.fd); } catch { /* closed */ } this.fd = null; fs.rmSync(this.file, { force: true }); }
}
module.exports = { list, read, Writer, readAt };
