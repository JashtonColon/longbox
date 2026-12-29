'use strict';
/* Comic Scraper: downloads a comic's page images and saves them as one .cbz (twin of Grab.java). */
const fs = require('fs'), path = require('path');
const { Writer } = require('./zip'), { safeName, renameHeld } = require('./core');
const WORKERS = 6, TRIES = 3, nap = ms => new Promise(r => setTimeout(r, ms));

function sniffPic(d) {
  if (!d || d.length < 12) return null;
  if (d[0] === 0xff && d[1] === 0xd8 && d[2] === 0xff) return 'jpg';
  const s = d.toString('latin1', 0, 12);
  return s.startsWith('\x89PNG') ? 'png' : s.startsWith('RIFF') && s.endsWith('WEBP') ? 'webp' : s.startsWith('GIF') ? 'gif' : s.slice(4, 11) === 'ftypavi' ? 'avif' : null;
}
/** What a download that isn't a picture starts with, for the debug log. */
function describe(b) {
  if (!b || !b.length) return 'empty';
  const h = b.subarray(0, 80);
  return h.every(c => (c >= 9 && c <= 13) || (c >= 32 && c <= 126)) ? `${b.length} bytes, "${h.toString('latin1').replace(/\s+/g, ' ').trim()}"` : `${b.length} bytes starting ${h.subarray(0, 16).toString('hex')}`;
}
/* Pages some uploads add that aren't part of the comic (same list and rules as Grab.java and Comic
   Scraper's scraper.py): a 12x16 grid of grey levels of a shrunk copy. A page with the same shape after
   evening out brightness and contrast is left out. Only the first page and the last two are checked,
   and never in a comic of fewer than 5 pages. */
const ADS = [['Newcomic.org', [168,168,168,168,168,168,168,168,168,168,168,168,182,158,170,157,158,158,167,166,160,168,158,178,220,219,185,188,190,191,186,204,196,191,217,219,242,242,233,229,229,229,229,229,230,219,241,242,254,254,254,254,254,254,254,254,254,254,254,254,142,148,165,163,153,160,169,150,157,158,135,145,46,84,67,101,115,86,117,71,95,74,75,74,83,89,55,81,80,102,102,65,76,65,53,57,39,57,54,115,99,68,88,84,125,101,73,80,209,205,197,203,211,221,214,214,214,213,213,223,161,111,157,186,189,146,177,159,171,186,187,171,96,96,111,134,132,91,112,86,96,86,78,110,79,92,120,109,81,91,73,91,100,71,81,148,55,61,78,61,79,63,67,61,99,63,76,79,59,66,65,88,63,66,62,62,87,111,87,101,54,79,92,140,79,82,39,60,82,97,177,127]],
  ['Newcomic.org', [147,147,147,147,147,147,147,147,147,147,147,147,171,171,171,171,171,171,170,171,171,171,171,171,193,174,177,173,174,173,180,179,176,181,174,189,232,231,202,194,195,196,195,207,202,188,228,232,252,252,252,252,252,252,252,252,252,252,252,252,165,167,184,181,174,179,185,169,178,178,158,167,47,80,68,98,113,86,116,72,95,73,73,73,72,86,59,86,77,88,93,71,76,70,54,58,136,141,137,186,178,153,168,157,192,176,159,163,175,142,159,171,192,178,187,177,190,192,191,182,104,91,109,144,141,91,118,91,100,100,92,128,77,90,121,111,81,91,79,85,97,71,78,137,53,64,76,60,77,58,65,63,94,76,72,81,53,71,86,127,75,80,53,56,90,108,123,116,91,83,82,118,68,65,41,61,72,96,165,115,82,113,128,138,100,117,106,105,137,124,127,71]],   // with "www.comicsall.net" along the bottom
  ['Newcomic.org', [147,147,147,147,147,147,147,147,147,147,147,147,172,171,173,172,172,172,170,173,171,173,171,173,198,178,176,175,176,176,182,182,179,183,178,192,235,235,209,198,200,201,200,212,206,194,231,235,253,253,253,253,253,253,253,253,253,253,253,253,128,140,154,150,145,150,163,143,151,146,131,134,57,79,60,99,117,91,110,62,90,70,61,74,61,77,58,94,74,75,92,78,87,81,58,60,169,171,164,193,201,188,189,186,206,197,191,197,157,111,144,177,182,144,168,152,162,175,172,168,91,99,119,129,125,82,106,85,92,77,66,113,70,75,97,85,75,89,68,75,112,69,83,115,51,66,64,74,65,59,66,66,83,99,78,100,57,76,91,133,78,83,43,58,85,98,168,121,100,97,102,127,76,84,63,73,97,117,139,95,37,59,87,91,78,81,82,82,94,64,64,27]]], AD_LIMIT = 0.35;   // ... and "Read more FREE comics on ReadComicOnline"
function grid([w, h, ...g]) {
  const out = [];
  for (let gy = 0; gy < 16; gy++) for (let gx = 0; gx < 12; gx++) {
    const x0 = Math.floor(gx * w / 12), x1 = Math.max(Math.floor((gx + 1) * w / 12), x0 + 1), y0 = Math.floor(gy * h / 16), y1 = Math.max(Math.floor((gy + 1) * h / 16), y0 + 1);
    let s = 0, n = 0; for (let y = y0; y < y1 && y < h; y++) for (let x = x0; x < x1 && x < w; x++) { s += g[y * w + x]; n++; }
    out.push(n ? s / n : 0);
  }
  return out;
}
const evened = v => { const m = v.reduce((a, b) => a + b, 0) / v.length, sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) || 1; return v.map(x => (x - m) / sd); };
/** Batcave's placeholder pages: grey horizontal stripes sent instead of the artwork (after a lot of
    downloads in a row). Rows barely change across but differ from each other. Same as Grab.java. */
const DECOY_FLAT = 9, DECOY_ROWS = 10, DECOY_WHY = 'Batcave sent placeholder pages (grey stripes) instead of this comic';
function decoy(grey) {
  if (!grey || grey.length < 3) return false;
  const [w, h] = grey; if (w < 8 || h < 8 || grey.length < 2 + w * h) return false;
  let within = 0; const means = [];
  for (let y = 0; y < h; y++) {
    let m = 0; for (let x = 0; x < w; x++) m += grey[2 + y * w + x]; m /= w; means.push(m);
    let v = 0; for (let x = 0; x < w; x++) v += (grey[2 + y * w + x] - m) ** 2; within += Math.sqrt(v / w);
  }
  const M = means.reduce((a, b) => a + b, 0) / h;
  return within / h < DECOY_FLAT && Math.sqrt(means.reduce((a, b) => a + (b - M) ** 2, 0) / h) > DECOY_ROWS;
}
/** Which ad a shrunk picture ([width, height, grey levels...]) is, or null. */
function ad(grey) {
  if (!grey || grey[0] < 12 || grey[1] < 16 || grey.length < 2 + grey[0] * grey[1]) return null;
  const mine = evened(grid(grey));
  for (const [name, ref] of ADS) { const r = evened(ref); if (r.reduce((d, x, i) => d + Math.abs(mine[i] - x), 0) / r.length < AD_LIMIT) return name; }
  return null;
}
/** Saves comics/dir/name.cbz; get(url, referer) fetches one picture. Pages that fail are left out and counted.
    shrink(bytes) gives [width, height, grey...] of a small copy, for leaving out ad pages (optional). */
async function run({ dir, name, pages, refs, info }, comics, get, step, shrink) {
  const into = dir && dir.trim() ? path.join(comics, safeName(dir)) : comics; fs.mkdirSync(into, { recursive: true });
  const out = path.join(into, safeName(name + '.cbz')), n = pages.length;
  if (fs.existsSync(out) && fs.statSync(out).size) return { file: out, missing: 0 };
  if (!n) throw new Error('No pages found.');
  const got = new Array(n).fill(null); let at = 0, done = 0, why = '';
  await Promise.all(Array.from({ length: Math.min(WORKERS, n) }, async () => {
    while (at < n) {
      const k = at++;
      for (let t = 0; t < TRIES && !got[k]; t++) {
        try { const b = await get(pages[k], refs[k]); if (sniffPic(b)) got[k] = b; else why = why || `page ${k + 1} isn't a picture: ${describe(b)}`; } catch (e) { why = why || `page ${k + 1}: ${e.message}`; }
        if (!got[k]) await nap(600 * (t + 1));
      }
      step(++done, n);
    }
  }));
  if (!got.some(Boolean)) throw new Error(`None of the ${n} pages would download${why ? ` (${why})` : ''}.`);
  const missing = got.filter(b => !b).length, dropped = [], real = got.map((b, i) => b ? i : -1).filter(i => i >= 0);
  if (shrink && real.length > 1) {          // placeholder pages: sample up to 6 (not the cover, which usually comes through)
    const m = real.length, pick = [...new Set([1, 2, 3, 4, 5, 6].map(k => real[Math.min(m - 1, Math.max(1, Math.floor(k * (m - 1) / 6)))]))];
    let bad = 0; for (const k of pick) { try { if (decoy(await shrink(got[k]))) bad++; } catch (e) { /* can't tell */ } }
    if (bad >= 2 || (pick.length === 1 && bad === 1)) throw new Error(`${DECOY_WHY} (${bad} of ${pick.length} pages checked). It does this after a lot of downloads in a row.`);
  }
  if (shrink && real.length >= 5) for (const k of [real[0], real[real.length - 2], real[real.length - 1]]) {
    let which = null; try { which = ad(await shrink(got[k])); } catch (e) { /* can't tell: keep it */ }
    if (which) { got[k] = null; dropped.push(`page ${k + 1} (the ${which} ad)`); }
  }
  const have = got.filter(Boolean);
  const w = new Writer(path.join(into, `.${path.basename(out)}.part`)), wide = Math.max(3, String(have.length).length);
  try {
    have.forEach((b, i) => w.add(String(i + 1).padStart(wide, '0') + '.' + sniffPic(b), b));
    if (info && info.length < 65536 && info.trim().startsWith('<')) w.add('ComicInfo.xml', Buffer.from(info, 'utf8'));
    w.close(); await renameHeld(w.file, out);
  } catch (e) { w.abort(); throw new Error(`Couldn't save ${path.basename(out)}. ${e.code === 'ENOSPC' ? 'The disk is full.' : ''}`.trim()); }
  return { file: out, missing, dropped };
}
module.exports = { run, sniffPic, describe, ad, decoy, DECOY_WHY };
