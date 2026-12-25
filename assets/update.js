'use strict';
/* ---- The built-in updater: asks GitHub for Longbox's latest release (Native.checkUpdate), and on
   "Update now" the phone downloads its APK and opens Android's installer (Native.installUpdate).
   Checks by itself once a day when Longbox opens, unless that's turned off in Settings. ---- */

const UPD = (() => {
  const N = window.Native, can = !!(N && N.checkUpdate);
  const U = { rel: null, state: '', why: '', done: 0, total: 0, manual: false, waiting: false };
  // state: '' | checking | latest | found | starting | allow | getting | ready | failed | broken (check failed)
  const mine = () => (can && N.appVersion()) || '';
  const nums = v => String(v || '').replace(/^[^0-9]*/, '').split(/[^0-9]+/).filter(Boolean).map(Number);
  const newer = (a, b) => { const x = nums(a), y = nums(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; } return false; };
  const ver = () => U.rel ? nums(U.rel.tag).join('.') || U.rel.tag : '';
  const mb = n => n > 0 ? (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB' : '';

  /* release notes are Markdown; show them as plain text with headings, bullets and bold kept */
  const notes = md => esc(String(md || '').slice(0, 2500)).replace(/\r/g, '').split('\n').map(l => {
    const h = l.match(/^#{1,6}\s+(.*)/); if (h) return `<b>${h[1]}</b>`;
    const b = l.match(/^\s*[-*]\s+(.*)/); if (b) return '\u2022 ' + b[1];
    return l;
  }).join('<br>').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '$1').replace(/(<br>){3,}/g, '<br><br>');

  /* the moving part of the update sheet */
  function doing() {
    const r = U.rel || {}, page = `<button class="btn quiet" data-act="uppage">Open the release page</button>`;
    if (U.state === 'allow') return `<p class="scr-note">Android needs your OK first. On the screen that opened, turn on <b>Allow from this source</b>, then come back to Longbox and the update will start.</p>
      <div class="btns" style="margin-top:14px"><button class="btn hot" data-act="upget">I turned it on</button><button class="btn quiet" data-act="upcancel">Cancel</button></div>`;
    if (U.state === 'starting' || U.state === 'getting') {
      const pct = U.total > 0 ? Math.min(100, Math.round(U.done * 100 / U.total)) : 0;
      return `<p class="scr-note" role="status">Downloading Longbox ${esc(ver())}${U.total > 0 ? ` \u00b7 ${pct}% of ${mb(U.total)}` : '\u2026'}</p><div class="upd-bar"><i style="width:${pct}%"></i></div>`;
    }
    if (U.state === 'ready') return `<p class="scr-note" role="status">Android\u2019s installer is open. Tap <b>Update</b> there. Longbox restarts on the new version, with your library and reading progress kept.</p>
      <div class="btns" style="margin-top:14px"><button class="btn quiet" data-act="upget">Open the installer again</button></div>`;
    const fail = U.state === 'failed' ? `<p class="scr-bad" role="alert">${esc(U.why)}</p>` : '';
    if (!r.apk) return `${fail}<p class="scr-note">This release has no app file to install. You can get it from the release page.</p><div class="btns" style="margin-top:14px">${page}</div>`;
    return `${fail}<button class="btn hot wide" data-act="upget" style="margin-top:16px">${U.state === 'failed' ? 'Try again' : 'Update now'}${r.size ? ` \u00b7 ${mb(r.size)}` : ''}</button>
      <div class="btns" style="margin-top:6px;justify-content:center"><button class="btn quiet" data-act="uplater">Later</button><button class="btn quiet" data-act="upskip">Skip this version</button></div>`;
  }
  function offer() {
    const r = U.rel; if (!r) return;
    open(`<h2>Longbox ${esc(ver())} is out</h2><p class="soft" style="margin-top:6px">You have version ${esc(mine())}.</p>
      ${r.notes ? `<div class="upd-notes">${notes(r.notes)}</div>` : ''}<div id="updo">${doing()}</div>`, 'update');
  }

  /* the Updates part of Settings */
  function status() {
    if (U.state === 'checking') return 'Checking\u2026';
    if (U.state === 'latest') return 'Up to date';
    if (U.state === 'broken') return '';
    if (U.rel && newer(U.rel.tag, mine())) return `${esc(ver())} is out`;
    return '';
  }
  function inner() {
    const found = U.rel && newer(U.rel.tag, mine());
    return `<div class="line"><span>Version ${esc(mine())}</span><span class="soft" style="font-weight:400">${status()}</span></div>
      ${U.state === 'broken' ? `<p class="scr-bad" role="alert" style="margin:0 0 6px">Couldn\u2019t check: ${esc(U.why)}</p>` : ''}
      ${found ? `<button data-act="upshow">${ic('get')}Get Longbox ${esc(ver())}</button>` : `<button data-act="upcheck" ${U.state === 'checking' ? 'disabled' : ''}>${ic('again')}Check for updates</button>`}`;
  }
  function row() {
    if (!can) return '';
    return `<div class="menu"><b style="display:block;padding-top:14px">Updates</b><div id="upd">${inner()}</div>
      <button class="line" role="switch" aria-checked="${set.upAuto !== false}" data-act="upauto"><span>Check for updates automatically<small class="soft" style="display:block;font-weight:400">Once a day, when Longbox opens</small></span><span class="sw"></span></button></div>`;
  }

  function refresh() {
    const s = sheet.classList.contains('open') && sheet.dataset.name;
    if (s === 'update' && $('#updo')) $('#updo').innerHTML = doing();
    if (s === 'settings' && $('#upd')) $('#upd').innerHTML = inner();
  }
  /* an update found by the daily check waits until you're not reading and no other sheet is open */
  function offerWhenFree() {
    if (U.waiting) return;
    if (!R && !sheet.classList.contains('open')) return offer();
    U.waiting = true;
    const t = setInterval(() => {
      if (R || sheet.classList.contains('open')) return;
      clearInterval(t); U.waiting = false; if (U.state === 'found') offer();
    }, 2000);
  }

  function check(manual) {
    if (!can || U.state === 'checking') return;
    U.manual = manual; U.state = 'checking'; refresh(); N.checkUpdate(manual ? 'manual' : 'auto');
  }

  Object.assign(act, {
    upcheck: () => check(true),
    upauto: () => { set.upAuto = set.upAuto === false; saveSet(); settings(); },
    upshow: offer,
    upget: () => { if (!U.rel || !U.rel.apk) return; U.state = 'starting'; U.done = U.total = 0; refresh(); N.installUpdate(U.rel.apk, ver()); },
    upcancel: () => { N.cancelUpdate(); U.state = 'found'; refresh(); },
    uplater: close,
    upskip: () => { if (U.rel) { set.upSkip = U.rel.tag; saveSet(); } close(); toast('You won\u2019t be asked about this version again. It stays in Settings.'); },
    uppage: () => N.openReleases((U.rel && U.rel.page) || '')
  });

  const prev = LB.on;
  LB.on = (n, d) => {
    if (n === 'update') {
      const manual = U.manual; U.manual = false;
      if (!d.ok) { U.state = manual ? 'broken' : ''; U.why = d.why; return refresh(); }
      set.upAt = Date.now(); saveSet();
      U.rel = d;
      if (!newer(d.tag, mine())) { U.state = 'latest'; refresh(); if (manual) toast('You have the latest Longbox.'); return; }
      U.state = 'found'; refresh();
      if (manual) offer(); else if (set.upSkip !== d.tag) offerWhenFree();
      return;
    }
    if (n === 'uallow') { U.state = 'allow'; return refresh(); }
    if (n === 'uprogress') { U.state = 'getting'; U.done = d.done; U.total = d.total; return refresh(); }
    if (n === 'uready') { U.state = 'ready'; return refresh(); }
    if (n === 'ufail') { U.state = 'failed'; U.why = d.why; if (!(sheet.classList.contains('open') && sheet.dataset.name === 'update')) offer(); return refresh(); }
    return prev(n, d);
  };

  if (can && set.upAuto !== false && Date.now() - (set.upAt || 0) > 20 * 3600e3) setTimeout(() => check(false), 4000);
  return { row, check, newer, U };
})();
