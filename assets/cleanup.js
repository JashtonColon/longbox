'use strict';
/* ---- Remove ad pages from comics already in the library (Settings > Remove ad pages). New downloads
   leave the Newcomic.org page out by themselves (Grab.java / grab.js); this cleans the ones from before.
   First it only looks (Native.adCheck), then it changes the files you agree to (Native.adRemove).
   Taking a page out changes a file's size and so its id: reading progress moves to the new id. ---- */

const ADS = (() => {
  const A = { st: 'idle', done: 0, total: 0, found: [], fixed: [], failed: [], why: '', req: '' };
  const can = () => typeof Native.adCheck === 'function';
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const pageWords = (f) => f.pages.map(p => p === 0 ? 'first page' : p === f.count - 1 ? 'last page' : 'second to last page').join(' and ');
  const bar = () => `<div class="meter" style="margin:6px var(--pad) 0"><b style="width:${A.total ? Math.max(2, 100 * A.done / A.total) : 2}%"></b></div><p class="soft" style="padding:6px var(--pad) 0">${A.done} of ${A.total}</p>`;
  const book = f => `<div class="src"><div class="item" style="cursor:default">${ic('x')}<div><b>${esc(f.name.replace(/\.\w{2,4}$/, ''))}</b><small>${esc(f.why ? f.why : `${f.which || 'Ad'} page: the ${pageWords(f)}`)}</small></div></div></div>`;

  screens.adclean = () => {
    const head = title('Remove ad pages', 1);
    if (!can()) return head + '<p class="empty soft">This version of Longbox can\u2019t do this yet.</p>';
    if (A.st === 'idle') return head + `<p class="soft" style="padding:0 var(--pad) 14px">Some comics have a \u201cComics downloaded from the website Newcomic.org\u201d page at the start or end. New downloads leave it out. This finds it in the ${plural(books.length, 'comic')} already in your library.</p>
      <p class="soft" style="padding:0 var(--pad) 14px">First it only looks. Nothing changes until you say so. It checks .cbz files (not .cbr or PDF), only their first page and last two, and never a comic shorter than 5 pages.</p>
      <div class="btns"><button class="btn" data-act="adgo">Look for ad pages</button></div>`;
    if (A.st === 'checking') return head + '<p style="padding:0 var(--pad)">Looking through your comics\u2026</p>' + bar() + '<div class="btns"><button class="btn quiet" data-act="adstop">Stop</button></div>';
    if (A.st === 'checked') {
      if (A.why) return head + `<p class="empty soft">Couldn\u2019t look: ${esc(A.why)}</p><div class="btns"><button class="btn" data-act="adgo">Try again</button></div>`;
      if (!A.found.length) return head + `<div class="empty">${ic('ok')}<h2>No ad pages</h2><p>Checked ${plural(A.done, 'comic')}.</p></div><div class="btns"><button class="btn quiet" data-act="adgo">Look again</button></div>`;
      return head + `<p style="padding:0 var(--pad) 14px"><b>${plural(A.found.length, 'comic')}</b> ${A.found.length === 1 ? 'has' : 'have'} the ad page (checked ${A.done}).</p>
        <div class="btns"><button class="btn" data-act="adremove">Remove from ${plural(A.found.length, 'comic')}</button></div>
        <p class="soft" style="padding:8px var(--pad) 10px;font-size:13px">The files are changed in place. Your place in each comic is kept.</p>
        <div>${A.found.map(book).join('')}</div>`;
    }
    if (A.st === 'removing') return head + '<p style="padding:0 var(--pad)">Taking out the ad pages\u2026</p>' + bar();
    // done
    return head + `<div class="empty">${ic(A.failed.length ? 'info' : 'ok')}<h2>${A.fixed.length ? `Removed from ${plural(A.fixed.length, 'comic')}` : 'Nothing was changed'}</h2>${A.failed.length ? `<p>${plural(A.failed.length, 'comic')} couldn\u2019t be changed:</p>` : ''}</div>
      ${A.failed.length ? `<div>${A.failed.map(book).join('')}</div>` : ''}<div class="btns"><button class="btn quiet" data-act="adgo">Look again</button></div>`;
  };

  Object.assign(act, {
    adclean: () => { close(); if (A.st === 'done' || A.st === 'checked' && !A.found.length) A.st = 'idle'; push('adclean', {}); },
    adgo: () => { A.st = 'checking'; A.done = 0; A.total = books.length; A.found = []; A.why = ''; A.req = 'ad' + Date.now(); dbg('ads', 'Looking for ad pages in the library'); Native.adCheck(A.req); render(); },
    adstop: () => { Native.adStop(A.req); },
    adremove: () => { A.st = 'removing'; A.done = 0; A.total = A.found.length; A.req = 'ad' + Date.now(); Native.adRemove(A.req, JSON.stringify(A.found.map(f => f.id))); render(); },
  });

  /** Reading progress follows a book to its new id; a page taken out before your place moves it back one. */
  function move(f) {
    const was = state.books[f.old]; if (!was || f.old === f.id) return;
    const now = Object.assign({}, was), before = f.pages.filter(p => p <= (was.p || 0)).length;
    if (now.p) now.p = Math.max(0, now.p - before);
    if (now.n) { now.n = Math.max(1, now.n - f.pages.length); if (now.p > now.n - 1) now.p = now.n - 1; }
    now.up = Date.now(); state.books[f.id] = now; delete state.books[f.old];
  }

  const here = () => { const t = stack[stack.length - 1]; if (t && t.s === 'adclean') render(); };
  const prev = LB.on;
  LB.on = (n, d) => {
    if ((n === 'adprog' || n === 'addone' || n === 'adfixed') && d && d.req === A.req) {
      if (n === 'adprog') { A.done = d.done; A.total = d.total; here(); return; }
      if (n === 'addone') { A.st = 'checked'; A.done = d.checked || A.done; A.found = d.found || []; A.why = d.why || ''; dbg('ads', d.why ? `Couldn\u2019t look for ad pages: ${d.why}` : `Ad pages: ${A.found.length} of ${A.done} comics have one${A.found.length ? ': ' + A.found.slice(0, 20).map(f => f.name).join(', ') : ''}`); here(); return; }
      A.st = 'done'; A.fixed = d.fixed || []; A.failed = d.failed || [];
      for (const f of A.fixed) move(f);
      if (A.fixed.length) { Native.save('state', JSON.stringify(state)); rescan(); }
      dbg('ads', `Removed ad pages from ${A.fixed.length} comics${A.failed.length ? `; ${A.failed.length} failed: ${A.failed.map(f => f.name + ' (' + f.why + ')').join(', ')}` : ''}`);
      here(); return;
    }
    return prev(n, d);
  };

  return { button: () => can() ? `<button data-act="adclean">${ic('x')}Remove ad pages</button>` : '', A };
})();
