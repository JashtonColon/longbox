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
/** Saves comics/dir/name.cbz; get(url, referer) fetches one picture. Pages that fail are left out and counted. */
async function run({ dir, name, pages, refs, info }, comics, get, step) {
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
  const have = got.filter(Boolean); if (!have.length) throw new Error(`None of the ${n} pages would download${why ? ` (${why})` : ''}.`);
  const w = new Writer(path.join(into, `.${path.basename(out)}.part`)), wide = Math.max(3, String(have.length).length);
  try {
    have.forEach((b, i) => w.add(String(i + 1).padStart(wide, '0') + '.' + sniffPic(b), b));
    if (info && info.length < 65536 && info.trim().startsWith('<')) w.add('ComicInfo.xml', Buffer.from(info, 'utf8'));
    w.close(); await renameHeld(w.file, out);
  } catch (e) { w.abort(); throw new Error(`Couldn't save ${path.basename(out)}. ${e.code === 'ENOSPC' ? 'The disk is full.' : ''}`.trim()); }
  return { file: out, missing: n - have.length };
}
module.exports = { run, sniffPic, describe };
