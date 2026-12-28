'use strict';
/* Finding books, opening them and answering the screens' requests: the Windows twin of the
   Android app's Core.java and Book.java. No Electron in here, so it can be tested with Node alone.
   Paths are given to the screens with forward slashes (C:/Users/...), which Windows accepts too. */
const fs = require('fs'), fsp = fs.promises, path = require('path'), crypto = require('crypto');
const zip = require('./zip');

const COMIC = new Set(['cbz', 'cbr', 'cbt']), BOOK = new Set(['cbz', 'cbr', 'cbt', 'zip', 'rar', 'tar', 'pdf', 'epub']);
const SKIP = new Set(['appdata', 'application data', 'node_modules', '$recycle.bin', 'system volume information', 'windows', '__pycache__', '_to_delete']);
const RAR_CACHE_LIMIT = 1500 * 1024 * 1024;
const fwd = p => p.replace(/\\/g, '/');
const extOf = n => { const d = n.lastIndexOf('.'); return d < 0 ? '' : n.slice(d + 1).toLowerCase(); };
const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;
const isImage = n => { const b = n.slice(n.lastIndexOf('/') + 1); return !b.startsWith('.') && !n.startsWith('__MACOSX') && /\.(jpe?g|png|webp|gif|avif|bmp)$/i.test(n); };
/** Same file name + size gives the same id on the phone and here, so progress matches up when syncing. */
const idOf = (name, size) => crypto.createHash('sha1').update(`${name}|${size}`, 'utf8').digest('hex').slice(0, 16);

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml', html: 'text/html', htm: 'text/html', xhtml: 'application/xhtml+xml',
  xml: 'application/xml', opf: 'application/xml', ncx: 'application/xml', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf', wasm: 'application/wasm', json: 'application/json' };
const mime = n => MIME[extOf(n)] || 'application/octet-stream';

/** What a file really is, from its contents: plenty of ".cbr" files are really zips. */
async function sniff(file) {
  const fh = await fsp.open(file, 'r'); let h;
  try { h = await zip.readAt(fh, 0, 512); } finally { await fh.close(); }
  if (h.length > 4 && h[0] === 0x50 && h[1] === 0x4b) return 'zip';
  const s = h.toString('latin1');
  if (s.startsWith('Rar!')) return 'rar';
  if (s.includes('%PDF-')) return 'pdf';
  if (s.startsWith('ustar', 257)) return 'tar';
  return null;
}

async function readTar(file) {
  const fh = await fsp.open(file, 'r'), out = new Map(), cut = (b, a, l) => { let e = a; while (e < a + l && b[e]) e++; return b.toString('utf8', a, e); };
  try {
    const { size: total } = await fh.stat(); let pos = 0, long = null;
    while (pos + 512 <= total) {
      const h = await zip.readAt(fh, pos, 512); if (h.length < 512 || !h[0]) break;
      const size = parseInt(cut(h, 124, 12).trim() || '0', 8); if (!(size >= 0)) break;
      if (h[156] === 0x4c) { const b = await zip.readAt(fh, pos + 512, Math.min(size, 4096)); long = cut(b, 0, b.length); }
      else {
        const pre = cut(h, 345, 155), full = long || (pre && !h[262] ? pre + '/' : '') + cut(h, 0, 100); long = null;
        if ((h[156] === 0x30 || !h[156]) && isImage(full)) out.set(full, { at: pos + 512, size });
      }
      pos += 512 + Math.ceil(size / 512) * 512;
    }
  } finally { await fh.close(); }
  return out;
}

/** One opened file: its kind and its pages in order. */
class Book {
  static async open(file, plat, id) {
    const b = new Book(); b.file = file; b.plat = plat; b.id = id; b.names = []; b.kind = await sniff(file);
    if (!b.kind) throw new Error('Not a book');
    if (b.kind === 'zip') { b.map = await zip.list(file); if (b.map.has('META-INF/container.xml')) b.kind = 'epub'; b.names = [...b.map.keys()].filter(isImage); }
    else if (b.kind === 'tar') { b.map = await readTar(file); b.names = [...b.map.keys()]; }
    else if (b.kind === 'pdf') b.count = await plat.pdfPages(file);
    b.names.sort((x, y) => natural(x, y) || (x < y ? -1 : 1));
    if (b.kind !== 'pdf') b.count = b.names.length;
    return b;
  }
  async entry(name) {
    const x = this.map && this.map.get(name); if (!x) return null;
    if (this.kind !== 'tar') return zip.read(this.file, x);
    const fh = await fsp.open(this.file, 'r'); try { return await zip.readAt(fh, x.at, x.size); } finally { await fh.close(); }
  }
  async page(n) { if (this.kind === 'pdf') return this.plat.pdfPage(this.file, n, 1600); if (!this.names[n]) throw new Error('No such page'); return this.entry(this.names[n]); }
  pageMime(n) { return this.kind === 'pdf' ? 'image/jpeg' : mime(this.names[n]); }
  async cover() {
    if (this.kind === 'pdf') return this.plat.pdfPage(this.file, 0, 420);
    if (!this.names.length) return null;
    return this.entry((this.kind === 'epub' && this.names.find(n => /cover/i.test(n))) || this.names[0]);
  }
}

class Core {
  /** plat: {asset(name), shrink(buf, w), pdfPages(file), pdfPage(file, n, w), net(url)} */
  constructor(plat, cache) {
    this.plat = plat; this.cache = cache; this.files = new Map(); this.extra = new Map(); this.open = new Map(); this.making = new Map(); this.scans = Promise.resolve();
    for (const d of ['thumbs', 'peek', 'rar']) fs.mkdirSync(path.join(cache, d), { recursive: true });
  }

  /* ---- finding books ---- */
  record(file, s) { const base = path.basename(file), d = base.lastIndexOf('.'); return { id: idOf(base, s.size), name: base.slice(0, d), ext: extOf(base), dir: fwd(path.dirname(file)), size: s.size, added: Math.round(s.mtimeMs) }; }
  /** everywhere: folders searched for comic files only. picked: folders where every book type counts. */
  scan(everywhere, picked) { return (this.scans = this.scans.catch(() => {}).then(() => this.doScan(everywhere, picked))); }
  async doScan(everywhere, picked) {
    const found = new Map(), out = [], seen = new Set();
    for (const f of picked) await this.walk(f, BOOK, 0, seen, found, out);
    for (const f of everywhere) await this.walk(f, COMIC, 0, seen, found, out);
    this.files = new Map([...this.extra, ...found]);
    return out;
  }
  async walk(dir, exts, depth, seen, found, out) {
    if (depth > 12) return;
    let kids; try { kids = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    const files = kids.filter(k => k.isFile() && !k.name.startsWith('.') && exts.has(extOf(k.name)));
    const stats = await Promise.all(files.map(k => fsp.stat(path.join(dir, k.name)).catch(() => null)));
    files.forEach((k, i) => {
      const f = path.join(dir, k.name), s = stats[i], key = f.toLowerCase();
      if (!s || !s.size || seen.has(key)) return; seen.add(key);
      const r = this.record(f, s); if (found.has(r.id)) return;
      found.set(r.id, f); out.push(r);
    });
    for (const k of kids) if (k.isDirectory() && !k.name.startsWith('.') && !SKIP.has(k.name.toLowerCase())) await this.walk(path.join(dir, k.name), exts, depth + 1, seen, found, out);
  }
  /** A book opened from Explorer that may not be in the library. */
  async addFile(file) {
    file = path.resolve(file); if (!BOOK.has(extOf(file))) return null;
    const s = await fsp.stat(file).catch(() => null); if (!s || !s.isFile() || !s.size) return null;
    const r = this.record(file, s); if (!this.files.has(r.id)) { this.files.set(r.id, file); this.extra.set(r.id, file); }
    return r;
  }
  forget(id) {
    this.files.delete(id); this.extra.delete(id); this.open.delete(id);
    fs.rmSync(this.rarFile(id), { force: true }); fs.rmSync(path.join(this.cache, 'thumbs', id + '.jpg'), { force: true });
  }

  /* ---- answering the screens: {status, mime, body, cache, untrusted} ---- */
  async handle(p) {
    const missing = { status: 404, mime: 'text/plain', body: 'Not found' }, img = b => b ? { status: 200, mime: 'image/jpeg', body: b, cache: true } : missing, json = o => ({ status: 200, mime: 'application/json', body: JSON.stringify(o) });
    try {
      if (p === '/') p = '/index.html';
      const [, kind, id, n] = p.split('/');
      if (kind === 'thumb') return img(await this.thumb(id));
      if (kind === 'peek') return img(await this.peek(id, parseInt(n, 10) || 0));
      if (kind === 'pages') return json(await this.pages(id));
      if (kind === 'meta') { const x = await this.meta(id); return x ? { status: 200, mime: 'text/plain; charset=utf-8', body: x } : missing; }
      if (kind === 'page') { const b = await this.book(id), i = parseInt(n, 10); return { status: 200, mime: b.pageMime(i), body: await b.page(i), cache: true }; }
      if (kind === 'epub') { const inner = p.slice(`/epub/${id}/`.length), b = await (await this.book(id)).entry(inner); return b ? { status: 200, mime: mime(inner), body: b, untrusted: true } : missing; }
      if (kind === 'raw') { const f = this.files.get(id); return f ? { status: 200, mime: 'application/octet-stream', file: f } : missing; }
      if (kind === 'net') return img(await this.plat.net(Buffer.from(id, 'hex').toString('utf8')));
      if (p.includes('..') || p.includes('\\')) return missing;
      const a = await this.plat.asset(p.slice(1)); if (a == null) return missing;
      const m = mime(p); return { status: 200, mime: /^text|json|xml/.test(m) ? m + '; charset=utf-8' : m, body: a };
    } catch (e) { return { status: 404, mime: 'text/plain', body: String(e && e.message || e) }; }
  }
  async pages(id) {
    if (!this.files.has(id)) return { kind: 'error', why: 'This file has been moved or deleted.' };
    try {
      const b = await this.book(id);
      if (b.kind === 'rar') return { kind: 'rar' }; if (b.kind === 'epub') return { kind: 'epub' };
      if (!b.count) return { kind: 'error', why: 'There are no pictures inside this file.' };
      return { kind: 'images', n: b.count };
    } catch (e) { return { kind: 'error', why: e.code === 'ENOENT' ? 'This file has been moved or deleted.' : 'This file is damaged or isn\u2019t really a book.' }; }
  }
  rarFile(id) { return path.join(this.cache, 'rar', id + '.cbz'); }
  source(id) { const un = this.rarFile(id); return fs.existsSync(un) ? un : this.files.get(id); }
  async book(id) {
    const f = this.source(id); if (!this.files.has(id) || !f) throw new Error('File is gone');
    let b = this.open.get(id);
    if (!b || b.file !== f) { b = await Book.open(f, this.plat, id); if (f === this.rarFile(id)) fsp.utimes(f, new Date(), new Date()).catch(() => {}); }
    this.open.delete(id); this.open.set(id, b);
    while (this.open.size > 4) this.open.delete(this.open.keys().next().value);
    return b;
  }
  /** ComicInfo.xml from a zip comic (any letter case, top level), or null. */
  async meta(id) {
    const f = this.source(id); if (!f || !this.files.has(id) || await sniff(f) !== 'zip') return null;
    const m = await zip.list(f), k = [...m.keys()].find(n => n.toLowerCase() === 'comicinfo.xml');
    return k && m.get(k).size < 1 << 20 ? zip.read(f, m.get(k)) : null;
  }
  thumb(id) {
    const out = path.join(this.cache, 'thumbs', path.basename(id) + '.jpg');
    if (!this.making.has(id)) this.making.set(id, (async () => {
      try { return await fsp.readFile(out); } catch { /* make it */ }
      if (!this.files.has(id)) return null;
      const b = await Book.open(this.source(id), this.plat, id), pic = await b.cover(), small = pic && await this.plat.shrink(pic, 420);
      if (small) await write(out, small);
      return small;
    })().finally(() => this.making.delete(id)));
    return this.making.get(id);
  }
  async saveThumb(id, buf) { if (!this.files.has(id)) return false; const s = await this.plat.shrink(buf, 420); if (!s) return false; await write(path.join(this.cache, 'thumbs', id + '.jpg'), s); return true; }
  /** The page you stopped on, for the home screen. */
  async peek(id, n) {
    const dir = path.join(this.cache, 'peek'), out = path.join(dir, `${path.basename(id)}-${n}.jpg`);
    try { return await fsp.readFile(out); } catch { /* make it */ }
    const b = await this.book(id); if (b.kind === 'rar' || b.kind === 'epub') return null;
    const s = await this.plat.shrink(await b.page(n), 1400);
    if (s) { const old = await fsp.readdir(dir); for (const o of old) if (o.startsWith(id) || old.length > 60) await fsp.rm(path.join(dir, o), { force: true }); await write(out, s); }
    return s;
  }

  /* ---- RAR: unpacked by the screens, stored here as a plain zip ---- */
  rarBegin(id) { this.rarAbort(); if (!/^[0-9a-f]{16}$/.test(id)) return false; this.rarId = id; this.rarOut = new zip.Writer(path.join(this.cache, 'rar', id + '.part')); return true; }
  rarPage(id, name, data) { if (!this.rarOut || id !== this.rarId) return false; this.rarOut.add(name.replace(/\\/g, '/'), data); return true; }
  rarEnd(id) {
    if (!this.rarOut || id !== this.rarId) return false;
    const w = this.rarOut, keep = this.rarFile(id); w.close(); this.rarOut = null; renameHeldSync(w.file, keep); this.open.delete(id);
    const dir = path.join(this.cache, 'rar'); let total = 0;
    for (const f of fs.readdirSync(dir).map(n => { const p = path.join(dir, n); return { p, s: fs.statSync(p) }; }).sort((a, b) => b.s.mtimeMs - a.s.mtimeMs)) { total += f.s.size; if (total > RAR_CACHE_LIMIT && f.p !== keep) fs.rmSync(f.p, { force: true }); }
    return true;
  }
  rarAbort() { if (this.rarOut) this.rarOut.abort(); this.rarOut = null; }
}

/* ---- saving ---- */
let tmpN = 0;
/** Writes to a temporary file first, so a crash or power cut never leaves half a file. */
/** Antivirus can hold a new file for a moment on Windows: try a few times. */
const HELD = new Set(['EPERM', 'EACCES', 'EBUSY']), hold = new Int32Array(new SharedArrayBuffer(4));
async function renameHeld(a, b) { for (let i = 0; ; i++) try { return await fsp.rename(a, b); } catch (e) { if (i >= 6 || !HELD.has(e.code)) throw e; await new Promise(r => setTimeout(r, 60 * (i + 1))); } }
function renameHeldSync(a, b) { for (let i = 0; ; i++) try { return fs.renameSync(a, b); } catch (e) { if (i >= 6 || !HELD.has(e.code)) throw e; Atomics.wait(hold, 0, 0, 40 * (i + 1)); } }
async function write(f, b) { const t = `${f}.${process.pid}.${++tmpN}.tmp`; try { await fsp.writeFile(t, b, { flush: true }); await renameHeld(t, f); } catch (e) { await fsp.rm(t, { force: true }).catch(() => {}); throw e; } }
function writeSync(f, b) { const t = `${f}.${process.pid}.${++tmpN}.tmp`; try { fs.writeFileSync(t, b, { flush: true }); renameHeldSync(t, f); } catch (e) { fs.rmSync(t, { force: true }); throw e; } }

/** A name Windows accepts, for a file or one folder. */
function safeName(n) {
  n = String(n).replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  if (n.length > 120) { const d = n.lastIndexOf('.'), ext = d > 0 && n.length - d < 6 ? n.slice(d) : ''; n = n.slice(0, 120 - ext.length).trim() + ext; }
  n = n.replace(/[. ]+$/, '');                                    // Windows drops these silently, and then can't find the file
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = '_' + n;
  return n || 'comic';
}
/** Moves a finished download into dir under its real type. Not a book: it's thrown away. */
async function place(part, dir, name) {
  const k = await sniff(part), ext = k === 'zip' ? (/\.epub$/i.test(name) || (await zip.list(part).catch(() => new Map())).has('META-INF/container.xml') ? 'epub' : 'cbz') : { rar: 'cbr', pdf: 'pdf', tar: 'cbt' }[k];
  if (!ext) { await fsp.rm(part, { force: true }); throw new Error('That link gave a web page, not a comic. You may need to sign in on the site first.'); }
  const d = name.lastIndexOf('.'), base = safeName(d > 0 && name.length - d <= 5 ? name.slice(0, d) : name), size = (await fsp.stat(part)).size;
  let out = path.join(dir, `${base}.${ext}`);
  for (let i = 2; fs.existsSync(out); i++) { if ((await fsp.stat(out)).size === size) { await fsp.rm(part, { force: true }); return out; } out = path.join(dir, `${base} (${i}).${ext}`); }
  await renameHeld(part, out); return out;
}
/** Names of the comics already in comics/dirName (and folders inside it). */
function comicsIn(comics, dirName) {
  const out = [], walk = (d, depth) => { let l; try { l = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const f of l) { if (f.isDirectory()) { if (depth < 2) walk(path.join(d, f.name), depth + 1); } else if (!f.name.startsWith('.')) out.push(f.name); } };
  walk(path.join(comics, safeName(dirName)), 0); return out;
}
module.exports = { Core, Book, BOOK, COMIC, sniff, natural, idOf, fwd, extOf, mime, safeName, place, comicsIn, write, writeSync, renameHeld };
