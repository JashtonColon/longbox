'use strict';
/* The built-in updater. Looks through Longbox's GitHub releases for the newest one that has the
   Windows installer (Longbox-Setup.exe), downloads it, checks it against the SHA-256 GitHub lists
   for it, and runs it. Phone-only releases are ignored. */
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process');
const { get, Plain, AGENT, why } = require('./net');
const REPO = 'JashtonColon/longbox', PAGE = `https://github.com/${REPO}/releases`, ASSETS = `${PAGE}/download/`, LIST = `https://api.github.com/repos/${REPO}/releases?per_page=30`;
const nums = v => String(v).replace(/^\D*/, '').split(/\D+/).filter(Boolean).map(Number);
const cmp = (a, b) => { const x = nums(a), y = nums(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };
/** The newest release with a Windows installer, or null. */
function pick(list) {
  let best = null;
  for (const r of Array.isArray(list) ? list : []) {
    if (r.draft || r.prerelease) continue;
    const a = (r.assets || []).find(x => /^Longbox.*Setup.*\.exe$/i.test(x.name || '') && String(x.browser_download_url).startsWith(ASSETS));
    if (a && (!best || cmp(r.tag_name, best.tag) > 0)) best = { tag: r.tag_name, name: r.name || '', notes: r.body || '', page: String(r.html_url).startsWith(PAGE) ? r.html_url : PAGE, apk: a.browser_download_url, size: a.size || 0, digest: a.digest || '' };
  }
  return best;
}
class Updater {
  constructor(ses, dir, version, emit, quit) { Object.assign(this, { ses, dir, version, emit, quit, found: null, busy: false }); }
  async check(req) {
    try {
      const r = await get(this.ses, LIST, { headers: { 'User-Agent': AGENT, Accept: 'application/vnd.github+json' } });
      if (r.code === 403 || r.code === 429) throw new Plain('GitHub is busy. Try again in a few minutes.'); if (r.code >= 400) throw new Plain(`GitHub answered with error ${r.code}.`);
      this.found = pick(JSON.parse(r.body.toString('utf8')));
      this.emit('update', { req, ok: true, ...(this.found || { tag: 'v' + this.version, name: '', notes: '', page: PAGE, apk: '', size: 0 }) });
    } catch (e) { this.emit('update', { req, ok: false, why: why(e) }); }
  }
  async install(url) {
    const f = this.found; if (this.busy) return;
    if (!f || f.apk !== url) return this.emit('ufail', { why: 'That isn\u2019t a Longbox update.' });
    this.busy = true; const file = path.join(this.dir, 'Longbox-Setup.exe'); let fd = null;
    try {
      fs.mkdirSync(this.dir, { recursive: true }); fd = fs.openSync(file, 'w'); const h = crypto.createHash('sha256'); let done = 0, last = 0;
      this.emit('uprogress', { done: 0, total: f.size });
      const r = await get(this.ses, url, { headers: { 'User-Agent': AGENT }, onStart: x => x.code >= 400 ? null : b => { let n = 0; while (n < b.length) n += fs.writeSync(fd, b, n); h.update(b); done += b.length; if (Date.now() - last > 300) { last = Date.now(); this.emit('uprogress', { done, total: f.size }); } } });
      fs.closeSync(fd); fd = null;
      if (r.code >= 400) throw new Plain(`GitHub answered with error ${r.code}.`);
      if (f.digest !== 'sha256:' + h.digest('hex')) throw new Plain('The download doesn\u2019t match the one on GitHub, so it wasn\u2019t opened. Try again.');
      this.emit('uready', {});
      setTimeout(() => this.quit(() => spawn(file, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref()), 1500);
    } catch (e) { fs.rmSync(file, { force: true }); this.emit('ufail', { why: why(e) }); }
    finally { if (fd != null) fs.closeSync(fd); this.busy = false; }
  }
}
module.exports = { Updater, pick, cmp, PAGE };
