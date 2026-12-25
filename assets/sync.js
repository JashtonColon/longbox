'use strict';
/* ---- Google Drive sync: your place in each book, finished marks, ratings and reading orders are
   kept in a hidden Longbox folder in your Google Drive, so they follow you to another phone and
   survive reinstalling. For each book the newest change wins (books[id].up). The phone side
   (Sync.java) only moves the file; the merging is here. ---- */

const SYNC = (() => {
  const can = !!(window.Native && Native.driveStatus);
  const Y = { step: '', code: '', url: '', why: '', busy: false };
  const status = () => { try { return JSON.parse(Native.driveStatus()); } catch (e) { return { setup: false, connected: false }; } };
  const calls = {}; let n = 0;
  const call = (fire) => new Promise((ok, no) => { const r = 'd' + ++n; calls[r] = { ok, no }; fire(r); });
  const when = t => { if (!t) return 'never'; const m = Math.round((Date.now() - t) / 60000); return m < 2 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : new Date(t).toLocaleDateString(); };

  /** Newest change wins, book by book; reading orders likewise. */
  function merge(remote) {
    let changed = 0;
    for (const [id, r] of Object.entries(remote.books || {})) {
      const l = state.books[id];
      if (!l || (r.up || 0) > (l.up || 0)) { state.books[id] = r; changed++; }
    }
    if (Array.isArray(remote.orders) && typeof ORDERS === 'object') {
      const mine = ORDERS.list().slice(), gone = new Set(remote.gone || []);
      for (const o of remote.orders) { const i = mine.findIndex(x => x.id === o.id); if (i < 0) { if (!gone.has(o.id)) mine.push(o); } else if ((o.up || 0) > (mine[i].up || 0)) mine[i] = o; }
      ORDERS.set(mine);
    }
    return changed;
  }
  async function now(manual) {
    if (!can || Y.busy || !status().connected) return;
    Y.busy = true; paint();
    try {
      flush();
      const got = await call(r => Native.driveGet(r));
      let remote = {}; try { remote = got ? JSON.parse(got) : {}; } catch (e) { remote = {}; }
      const changed = merge(remote);
      if (changed) { Native.save('state', JSON.stringify(state)); if (!R) render(true); }
      const out = { v: 1, at: Date.now(), books: state.books, orders: typeof ORDERS === 'object' ? ORDERS.list() : [] };
      await call(r => Native.drivePut(r, JSON.stringify(out)));
      set.syncAt = Date.now(); set.syncWhy = ''; saveSet();
      if (manual) toast(changed ? `Synced: ${changed} book${changed === 1 ? '' : 's'} updated from Drive` : 'Synced with Google Drive');
    } catch (e) { set.syncWhy = String(e && e.message || e); saveSet(); if (manual) toast('Couldn\u2019t sync: ' + set.syncWhy); }
    finally { Y.busy = false; paint(); }
  }
  let soon; const later = ms => { clearTimeout(soon); soon = setTimeout(() => now(false), ms); };

  function row() {
    if (!can) return '';
    const s = status();
    const line = !s.setup ? 'Not set up' : !s.connected ? 'Not connected' : Y.busy ? 'Syncing\u2026' : 'Last synced ' + when(set.syncAt);
    return `<div class="menu"><b style="display:block;padding-top:14px">Google Drive sync</b><div id="drv">
      <div class="line"><span>Progress, ratings and reading orders</span><span class="soft" style="font-weight:400">${esc(line)}</span></div>
      ${set.syncWhy && s.connected ? `<p class="scr-bad" style="margin:0 0 6px">${esc(set.syncWhy)}</p>` : ''}
      ${!s.setup ? `<button data-act="drvsetup">${ic('drive')}Set up Google Drive</button>` : !s.connected ? `<button data-act="drvgo">${ic('drive')}Connect Google Drive</button><button data-act="drvsetup">${ic('gear')}Change the Google client</button>`
        : `<button data-act="drvnow" ${Y.busy ? 'disabled' : ''}>${ic('again')}Sync now</button><button data-act="drvoff">${ic('x')}Disconnect</button>`}</div></div>`;
  }
  const paint = () => { const s = sheet.classList.contains('open') && sheet.dataset.name; if (s === 'settings' && $('#drv')) { const c = $('#sheet .card'), y = c.scrollTop; settings(); $('#sheet .card').scrollTop = y; } };

  function setupSheet() {
    open(`<h2>Set up Google Drive</h2><p class="soft" style="margin:8px 0 6px">Google needs you to make a free "client" once, so Longbox can ask for your OK. About five minutes:</p>
      <ol class="steps"><li>On a computer, open <b>console.cloud.google.com</b> and make a project (any name).</li><li>Turn on the <b>Google Drive API</b> for it.</li>
      <li>Under <b>OAuth consent screen</b>, choose External, fill in the app name and your email, add the scope <b>.../auth/drive.appdata</b>, then <b>Publish app</b>.</li>
      <li>Under <b>Credentials</b>, make an <b>OAuth client ID</b> of type <b>TVs and Limited Input devices</b>.</li><li>Paste its client ID and secret here.</li></ol>
      <form id="drvform"><label class="field">Client ID<input name="cid" autocomplete="off" autocapitalize="off" placeholder="1234-abc.apps.googleusercontent.com" value="${esc(Y.cid || '')}" required></label>
      <label class="field">Client secret<input name="secret" autocomplete="off" autocapitalize="off" value="${esc(Y.secret || '')}" required></label>${Y.why ? `<p class="scr-bad">${esc(Y.why)}</p>` : ''}<button class="btn hot wide" style="margin-top:16px">Save and connect</button></form>`, 'drivesetup');
  }
  function codeSheet() {
    const body = Y.step === 'code' ? `<p class="soft" style="margin:8px 0 14px">On any phone or computer, open <b>${esc(Y.url.replace(/^https?:\/\//, ''))}</b> and enter this code:</p><p class="drv-code">${esc(Y.code)}</p>
        <div class="btns"><button class="btn hot" data-act="drvopen">Open it here</button><button class="btn quiet" data-act="drvcancel">Cancel</button></div><p class="soft" style="margin-top:12px;font-size:14px">Longbox asks only for its own hidden folder in your Drive. It can\u2019t see your other files.</p>`
      : Y.step === 'failed' ? `<p class="scr-bad" style="margin:12px 0">${esc(Y.why)}</p><div class="btns"><button class="btn hot" data-act="drvgo">Try again</button><button class="btn quiet" data-act="drvsetup">Change the Google client</button></div>`
      : `<p class="soft" style="margin:12px 0">Asking Google for a code\u2026</p>`;
    const html = `<h2>Connect Google Drive</h2>${body}`;
    if (sheet.classList.contains('open') && sheet.dataset.name === 'drive') $('#sheet .card').innerHTML = html; else open(html, 'drive');
  }
  Object.assign(act, {
    drvsetup: () => { Y.why = ''; setupSheet(); },
    drvgo: () => { Y.step = ''; Y.code = ''; codeSheet(); Native.driveConnect(); },
    drvopen: () => Native.driveOpen(Y.url),
    drvcancel: () => { Native.driveCancel(); close(); },
    drvnow: () => now(true),
    drvoff: () => { Native.driveForget(); toast('Google Drive disconnected. Your progress on this phone stays.'); settings(); }
  });
  document.addEventListener('submit', e => {
    if (e.target.id !== 'drvform') return; e.preventDefault(); e.stopImmediatePropagation();
    const v = Object.fromEntries(new FormData(e.target)), why = Native.driveSetup(String(v.cid || ''), String(v.secret || ''));
    if (why) { Y.why = why; Y.cid = String(v.cid || ''); Y.secret = String(v.secret || ''); return setupSheet(); }
    Y.cid = Y.secret = ''; act.drvgo();
  }, true);

  const prev = LB.on;
  LB.on = (name, d) => {
    if (name === 'drive') {
      Y.step = d.step; Y.code = d.code || Y.code; Y.url = d.url || Y.url; Y.why = d.why || '';
      if (d.step === 'connected') { close(); toast('Google Drive connected'); now(true); return; }
      if (sheet.classList.contains('open') && sheet.dataset.name === 'drive') codeSheet();
      return;
    }
    if (name === 'drivedata') { const c = calls[d.req]; delete calls[d.req]; if (c) d.ok ? c.ok(d.text) : c.no(new Error(d.why)); return; }
    return prev(name, d);
  };
  // sync a little after opening, after closing a book, when Longbox goes to the background, and every 10 minutes
  const lbFlush = LB.flush;
  LB.flush = () => { lbFlush(); if (can && status().connected) later(500); };
  if (can) { setTimeout(() => now(false), 5000); setInterval(() => { if (!R) now(false); }, 600000); }
  return { row, now, merge };
})();
