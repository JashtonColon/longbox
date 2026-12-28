'use strict';
/* What a computer adds to the phone's screens: Windows' own folder window, mouse wheel, keyboard,
   fullscreen, drag and drop, and opening books from Explorer. */
(() => {
  /* ---- folders ---- */
  where = p => String(p || '').replace(/\//g, '\\');
  act.folders = async () => {
    const p = await Native.pickFolder('Choose a folder with your books'); if (!p) return;
    addFolder(p);
  };
  function addFolder(p) { if (!set.folders.includes(p)) set.folders.push(p); saveSet(); close(); toast('Folder added'); rescan(); }
  act.savewhere = async () => { const p = await Native.pickFolder('Save downloads in', Native.saveRoot()); if (p) saveTo(p); };

  /* ---- the card for a book also shows where its file is ---- */
  const info0 = info; info = id => { info0(id); const bad = $('#sheet .menu .bad'); if (bad && byId[id]) bad.insertAdjacentHTML('beforebegin', `<button data-act="showfile" data-id="${id}">${ic('folder')}Show in folder</button>`); };
  act.info = d => info(d.id); act.showfile = d => Native.showFile(d.id);

  /* ---- messages only the desktop sends ---- */
  let full = false, lookAt = Date.now();
  Native.listen((n, d) => {
    if (n === 'hidden') { if (WINDOW_HIDDEN !== d) { WINDOW_HIDDEN = d; document.dispatchEvent(new Event('visibilitychange')); if (d) LB.flush(); } return; }
    if (n === 'full') { full = d; return; }
    if (n === 'addfolder') return addFolder(d);
    if (n === 'openbook') { if (!byId[d.id]) shelve([...books, d]); if (R) leave(); return read(d.id); }
    LB.on(n, d);
  });
  Native.ready();
  // folders on a network drive don't always say when they change: look again when you come back to Longbox
  addEventListener('focus', () => { if (Date.now() - lookAt > 60000 && !R) { lookAt = Date.now(); LB.on('changed', 'Longbox came back'); } });

  /* ---- drag and drop ---- */
  for (const e of ['dragover', 'drop']) addEventListener(e, ev => ev.preventDefault());
  addEventListener('dragover', () => document.body.classList.add('dropping')); addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('dropping'); });
  addEventListener('drop', e => { document.body.classList.remove('dropping'); if (e.dataTransfer.files.length) Native.dropped(e.dataTransfer.files); });

  /* ---- reader: wheel, keyboard, controls near the edges ---- */
  const paged = () => R && R.n && !R.epub && R.mode !== 'scroll' && !$('.over') && !sheet.classList.contains('open');
  const pic = () => { const p = reader.querySelector(`.pg[data-i="${Math.floor(R.i)}"]`); return p && (p.querySelector('.sp') || p.querySelector('img')); };
  function zoomTo(z, cx, cy) {
    const m = pic(); if (!m) return; z = Math.min(6, Math.max(1, z));
    R.x = cx - (cx - R.x) * z / R.z; R.y = cy - (cy - R.y) * z / R.z; R.z = z; place2(m);
  }
  function place2(m) {
    const w = innerWidth, h = innerHeight; if (R.z < 1.02) { R.z = 1; R.x = R.y = 0; }
    R.x = Math.min(0, Math.max(w - w * R.z, R.x)); R.y = Math.min(0, Math.max(h - h * R.z, R.y)); m.style.transition = ''; m.style.transform = `translate(${R.x}px,${R.y}px) scale(${R.z})`;
  }
  let sum = 0, last = 0;
  reader.addEventListener('wheel', e => {
    if (!paged() || e.target.closest('.chrome')) return; e.preventDefault();
    if (e.ctrlKey) return zoomTo(R.z * Math.exp(-e.deltaY / (Math.abs(e.deltaY) < 40 ? 80 : 400)), e.clientX, e.clientY);
    if (R.z > 1) { R.x -= e.shiftKey ? e.deltaY : e.deltaX; R.y -= e.shiftKey ? 0 : e.deltaY; const m = pic(); if (m) place2(m); return; }
    const now = Date.now(); if (now - last > 400) sum = 0; sum += e.deltaY || e.deltaX * dirn();
    if (Math.abs(sum) >= 60 && now - last > 260) { turn(sum > 0 ? 1 : -1); sum = 0; last = now; }
  }, { passive: false });
  let peekT; reader.addEventListener('pointermove', e => {
    if (!R || !R.n || e.buttons || e.pointerType !== 'mouse') return;
    const edge = e.clientY < 70 || e.clientY > innerHeight - 90 || !!e.target.closest('.chrome');
    if (edge) { clearTimeout(peekT); peekT = 0; if (R.bare) { R.peek = true; chrome(false); } } else if (R.peek && !R.bare && !peekT) { const me = R; peekT = setTimeout(() => { peekT = 0; if (R === me && me.peek) { me.peek = false; chrome(true); } }, 500); }
  });
  const goTo = i => { R.i = Math.max(0, Math.min(R.n - 1, i)); R.fin = false; show(); };
  addEventListener('keydown', e => {
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'range', k = e.key, stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (k === 'F11' || (k.toLowerCase() === 'f' && R && !typing && !e.ctrlKey && !e.altKey)) { stop(); return Native.fullscreen(); }
    if (k === 'Escape' && full && !sheet.classList.contains('open')) { stop(); return Native.fullscreen(false); }
    if (e.ctrlKey && k.toLowerCase() === 'f' && !R) { stop(); close(); stack = []; tab = 'library'; render(); const q = $('#q'); if (q) { q.focus(); q.select(); } return; }
    if (k === 'F5' && !R) { stop(); return act.rescan(); }
    if (e.altKey && k === 'ArrowLeft') { stop(); return LB.back(); }
    if (!R || typing || sheet.classList.contains('open') || e.ctrlKey && !'+=-0'.includes(k)) return;
    const over = $('.over');
    if (k === ' ' && over) return;                               // the button in focus
    if (k === ' ' || k === 'PageDown' || k === 'PageUp') { stop(); return turn(k === 'PageUp' || e.shiftKey ? -1 : 1); }
    if (over) return;
    if (k === 'Home' || k === 'End') { stop(); return goTo(k === 'Home' ? 0 : R.n - 1); }
    if (k === 'ArrowDown' || k === 'ArrowUp') { const d = k === 'ArrowDown' ? 1 : -1; if (R.mode === 'scroll' && !R.epub) { stop(); return $('#roll').scrollBy({ top: d * 120 }); } if (paged() && R.z > 1) { stop(); R.y -= d * 80; const m = pic(); if (m) place2(m); return; } if (paged()) { stop(); turn(d); } return; }
    if (paged() && (k === '+' || k === '=')) { stop(); return zoomTo(R.z * 1.25, innerWidth / 2, innerHeight / 2); }
    if (paged() && k === '-') { stop(); return zoomTo(R.z / 1.25, innerWidth / 2, innerHeight / 2); }
    if (paged() && k === '0') { stop(); return zoomTo(1, 0, 0); }
  }, true);
  // the mouse's own Back button
  addEventListener('mouseup', e => { if (e.button === 3) { e.preventDefault(); LB.back(); } });
  // right-click a cover: its card
  addEventListener('contextmenu', e => { const b = e.target.closest('[data-act="read"][data-id].panel, .book[data-id]'); e.preventDefault(); if (b && !R) info(b.dataset.id); });

  /* a fullscreen button in the reader */
  const frame0 = frame; frame = () => { frame0(); const h = $('.chrome.t h3'); if (h) h.insertAdjacentHTML('afterend', `<button class="icon" data-act="full" aria-label="Fullscreen (F)" title="Fullscreen (F)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg></button>`); const m = $('.chrome [data-act=mode]'); if (m) m.title = 'Reading direction'; };
  act.full = () => Native.fullscreen();
  const leave0 = leave; leave = () => { if (full) Native.fullscreen(false); leave0(); }; act.leave = () => leave();

  /* ---- shelves scroll sideways: arrows for the mouse ---- */
  const arrows = () => document.querySelectorAll('#view .shelf').forEach(s => {
    const h = s.previousElementSibling; if (!h || h.querySelector('.shelf-go') || s.scrollWidth <= s.clientWidth + 4) return;
    h.insertAdjacentHTML('beforeend', `<span class="shelf-go"><button class="icon" data-act="shelfgo" data-d="-1" aria-label="Scroll back">${ic('back')}</button><button class="icon" data-act="shelfgo" data-d="1" aria-label="Scroll on">${ic('back')}</button></span>`);
  });
  act.shelfgo = (d, el) => { const s = el.closest('section').querySelector('.shelf'); s.scrollBy({ left: d.d * s.clientWidth * .8, behavior: 'smooth' }); };
  new MutationObserver(arrows).observe(view, { childList: true }); addEventListener('resize', arrows); arrows();
})();
