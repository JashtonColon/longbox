'use strict';
/* Finds and takes out ad pages (grab.js ADS: the Newcomic.org page) in comics already in the library.
   Same rules as a new download: .cbz files only, the first page and the last two, never a comic of
   fewer than 5 pages. Same as the phone's Ads.java. shrink(bytes) -> [width, height, grey...]. */
const fs = require('fs'), path = require('path');
const zip = require('./zip'), { ad } = require('./grab'), { natural, renameHeld } = require('./core');

const isPic = n => { const b = n.slice(n.lastIndexOf('/') + 1); return !b.startsWith('.') && !n.startsWith('__MACOSX') && /\.(jpe?g|png|webp|gif|avif|bmp)$/i.test(n); };
const zipLike = f => /\.(cbz|zip)$/i.test(f);
const pictures = map => [...map.keys()].filter(isPic).sort((x, y) => natural(x, y) || (x < y ? -1 : 1));

/** The ad pages in one comic: { names, pages, which, count }, or null. */
async function find(file, shrink) {
  if (!zipLike(file)) return null;
  const map = await zip.list(file);
  if (map.has('META-INF/container.xml')) return null;                 // an epub
  const pics = pictures(map), n = pics.length;
  if (n < 5) return null;
  const out = { names: [], pages: [], which: [], count: n };
  for (const i of [0, n - 2, n - 1]) {
    let which = null; try { which = ad(await shrink(await zip.read(file, map.get(pics[i])))); } catch (e) { /* can't tell: keep it */ }
    if (which) { out.names.push(pics[i]); out.pages.push(i); out.which.push(which); }
  }
  return out.names.length ? out : null;
}

/** Writes the comic again without the given pictures, in place, keeping its date. */
async function remove(file, drop) {
  const map = await zip.list(file), st = fs.statSync(file), tmp = file + '.lbtmp', w = new zip.Writer(tmp), skip = new Set(drop);
  try { for (const [name, x] of map) if (!skip.has(name)) w.add(name, await zip.read(file, x)); w.close(); }
  catch (e) { w.abort(); throw e; }
  const kept = pictures(await zip.list(tmp)).length, before = pictures(map).length;
  if (kept !== before - skip.size) { fs.rmSync(tmp, { force: true }); throw new Error('The new copy came out wrong, so the comic was left as it was.'); }
  try { await renameHeld(tmp, file); } catch (e) { fs.rmSync(tmp, { force: true }); throw new Error('Couldn\u2019t replace the file. Is it open somewhere else?'); }
  fs.utimesSync(file, st.atime, st.mtime);
  return file;
}
module.exports = { find, remove, pictures };
