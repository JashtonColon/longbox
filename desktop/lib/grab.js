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
const ADS = [['Newcomic.org', [168,168,168,168,168,168,168,168,168,168,168,168,182,158,170,157,158,158,167,166,160,168,158,178,220,219,185,188,190,191,186,204,196,191,217,219,242,242,233,229,229,229,229,229,230,219,241,242,254,254,254,254,254,254,254,254,254,254,254,254,142,148,165,163,153,160,169,150,157,158,135,145,46,84,67,101,115,86,117,71,95,74,75,74,83,89,55,81,80,102,102,65,76,65,53,57,39,57,54,115,99,68,88,84,125,101,73,80,209,205,197,203,211,221,214,214,214,213,213,223,161,111,157,186,189,146,177,159,171,186,187,171,96,96,111,134,132,91,112,86,96,86,78,110,79,92,120,109,81,91,73,91,100,71,81,148,55,61,78,61,79,63,67,61,99,63,76,79,59,66,65,88,63,66,62,62,87,111,87,101,54,79,92,140,79,82,39,60,82,97,177,127]]], AD_LIMIT = 0.35;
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
module.exports = { run, sniffPic, describe, ad };
