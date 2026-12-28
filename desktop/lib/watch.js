'use strict';
/* Notices new, renamed or deleted books in the library's folders, so the library updates by itself. */
const fs = require('fs'), path = require('path'), { BOOK, extOf } = require('./core');
class Watch {
  constructor(changed) { this.changed = changed; this.on = new Map(); }
  soon(why) { clearTimeout(this.t); this.t = setTimeout(() => this.changed(why), 1500); }
  watch(folders) {
    const want = new Set(folders.map(f => path.resolve(f)));
    for (const f of want) for (const g of want) if (f !== g && f.startsWith(g + path.sep)) want.delete(f);          // already inside another one
    for (const [f, w] of this.on) if (!want.has(f)) { w.close(); this.on.delete(f); }
    for (const f of want) {
      if (this.on.has(f)) continue;
      try {
        const w = fs.watch(f, { recursive: true }, (ev, name) => {
          if (!name) return this.soon('a folder changed');
          const base = path.basename(name); if (base.startsWith('.')) return;                                    // our own half-saved files
          if (BOOK.has(extOf(base)) || (ev === 'rename' && !extOf(base))) this.soon(base);
        });
        w.on('error', () => { w.close(); this.on.delete(f); }); this.on.set(f, w);
      } catch { /* the folder isn't there (yet) */ }
    }
  }
  stop() { clearTimeout(this.t); for (const w of this.on.values()) w.close(); this.on.clear(); }
}
module.exports = { Watch };
