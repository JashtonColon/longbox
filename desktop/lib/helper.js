'use strict';
/* Runs jobs in the hidden helper page (screen/helper.js); starts it again if it ever crashes. */
const { BrowserWindow, ipcMain } = require('electron'), fs = require('fs'), path = require('path'), zip = require('./zip');
class Helper {
  constructor(root) {
    this.root = root; this.wait = new Map(); this.queue = []; this.running = 0; this.n = 0; this.keys = new Map();
    const mine = e => this.win && e.sender === this.win.webContents;
    ipcMain.on('helper-ready', e => { if (mine(e)) this.up(); });
    ipcMain.on('job-done', (e, id, ok, v) => { if (mine(e)) this.end(id, ok, v); });
    ipcMain.handle('helper-read', async (e, key, a, b) => {
      const f = mine(e) && this.keys.get(key); if (!f) throw new Error('No such file');
      const fh = await fs.promises.open(f, 'r'); try { return new Uint8Array(await zip.readAt(fh, a, Math.min(b - a, 64 << 20))); } finally { await fh.close(); }
    });
    this.start();
  }
  start() {
    this.ready = new Promise(r => { this.up = r; });
    this.win = new BrowserWindow({ show: false, width: 400, height: 300, webPreferences: { preload: path.join(this.root, 'helper-preload.js'), partition: 'helper', sandbox: true, contextIsolation: true, backgroundThrottling: false } });
    this.win.webContents.on('render-process-gone', () => { const old = this.win; for (const id of [...this.wait.keys()]) this.end(id, false, 'That page couldn\u2019t be drawn.'); this.start(); old.destroy(); });
    this.win.loadURL('longbox://helper/screen/helper.html');
  }
  end(id, ok, v) { const w = this.wait.get(id); if (!w) return; this.wait.delete(id); clearTimeout(w.t); this.running--; ok ? w.ok(v) : w.no(new Error(v)); this.next(); }
  run(op, arg) { return new Promise((ok, no) => { this.queue.push({ op, arg, ok, no }); this.next(); }); }
  async next() {
    await this.ready;
    while (this.running < 3 && this.queue.length) {
      const j = this.queue.shift(), id = ++this.n; this.running++; this.wait.set(id, j);
      j.t = setTimeout(() => { this.end(id, false, 'That took too long.'); this.win.webContents.forcefullyCrashRenderer(); }, 45000);
      this.win.webContents.send('job', id, j.op, j.arg);
    }
  }
  async grey(bytes) { const r = await this.run('grey', { bytes }).catch(() => null); return r && r.g ? [r.w, r.h, ...r.g] : null; }
  async shrink(bytes, width) { const r = await this.run('shrink', { bytes, width }).catch(() => null); return r && Buffer.from(r); }
  async file(f) { const s = await fs.promises.stat(f), key = `${f}|${s.size}|${s.mtimeMs}`; this.keys.set(key, f); if (this.keys.size > 200) this.keys.delete(this.keys.keys().next().value); return { key, size: s.size }; }
  async pdfPages(f) { return this.run('pdfPages', await this.file(f)); }
  async pdfPage(f, n, width) { return Buffer.from(await this.run('pdfPage', { ...await this.file(f), n, width })); }
}
module.exports = { Helper };
