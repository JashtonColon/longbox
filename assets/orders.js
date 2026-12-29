'use strict';
/* ---- Reading orders: your own list of books across series and folders (an event like House of X
   then Powers of X), read in that order. A downloaded reading list becomes one when it downloads.
   Saved in orders.json: [{id, name, items: [key], up}], a key being "<folder>/<file name>", so a
   book is found again after rescans, or once it's downloaded. An imported order (a JSON file) names
   comics, not files: its keys are "?/<series> (<year>) #<number>", matched to the library each time
   it changes. ---- */

const ORDERS = (() => {
  let list = []; try { list = JSON.parse(Native.load('orders') || '[]'); } catch (e) { list = []; }
  const O = { edit: false };
  const save = () => { for (const o of list) o.items = [...new Set(o.items)]; Native.save('orders', JSON.stringify(list)); };
  const keyOf = b => b.dir.split('/').pop() + '/' + b.name;
  let idx = null, idxFor = null;
  const byKey = k => {
    if (idxFor !== books) { idx = new Map(books.map(b => [keyOf(b), b])); idxFor = books; shelfOf = null; }
    if (!idx.has(k) && k.startsWith('?/')) idx.set(k, match(k.slice(2)));
    return idx.get(k);
  };
  /** Where a book is in an order, by its file or as an imported comic. */
  const spot = (o, b) => { const at = o.items.indexOf(keyOf(b)); return at >= 0 ? at : o.items.findIndex(k => byKey(k) === b); };

  /* ---- imported orders: find "Batman (2011) #1" among the books ---- */
  let shelfOf = null;                                             // plain series name -> its books
  const plain = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\[(][^\])]*[\])]/g, ' ').replace(/\bvol(ume)?\.?\s*\d+/g, ' ').replace(/&/g, ' and ').replace(/['\u2019.]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\b(the|a)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const yearIn = t => { const m = t.match(/[\[(]((?:19|20)\d\d)\b/); return m ? +m[1] : 0; };
  function facts(b) {
    const raw = b.name.replace(/\.\w{2,4}$/, '').replace(/^\d{3,4} - (?=\D)/, ''), bare = raw.replace(/[\[(][^\])]*[\])]/g, ' ').trim(), digits = /^#?\d+(\.\d+)?$/.test(bare);
    const c = digits ? { run: seriesFolder(b.dir), no: +bare.replace('#', '') } : clean(raw), inner = b.dir.split('/').pop(), tag = (raw.match(/#(\S+)/) || [])[1] || '';
    if (/^\d+(\.\d+)?\.[a-z]+$/i.test(tag)) { c.run = raw.slice(0, raw.indexOf('#')); c.no = /\.(now|inh)$/i.test(tag) ? parseFloat(tag) : null; }   // #24.NOW is #24, #1.MU is its own
    const annual = /^annuals?$/i.test(inner) && !/annual/i.test(c.run) ? ' annual' : '';
    return { b, name: plain(c.run + annual), no: c.no, tag, book: !/#/.test(raw) && /\b(v|vol|volume|tpb)\.?\s*\d+$/i.test(bare) || /^(trades?|tpbs?)$/i.test(inner), fy: yearIn(raw), dy: yearIn(seriesFolder(b.dir)) };
  }
  function match(text) {
    const m = text.match(/^(.*?)(?: \(((?:19|20)\d\d)\))?(?: #(\S+))?$/), year = +m[2] || 0;
    const want = m[3] == null ? null : m[3].replace(/\.(now|inh)$/i, ''), no = want != null && /^\d+(\.\d+)?$/.test(want) ? +want : null;
    if (!shelfOf) { shelfOf = new Map(); for (const b of books) { const f = facts(b); if (!shelfOf.has(f.name)) shelfOf.set(f.name, []); shelfOf.get(f.name).push(f); } }
    const sub = m[1].includes(':') ? plain(m[1].slice(m[1].indexOf(':') + 1)) : '';   // "Batman: The Long Halloween" kept as "Long Halloween"
    for (const name of [plain(m[1]), sub.includes(' ') ? sub : '']) {
      if (!name) continue;
      let best = null, top = 0;
      for (const f of shelfOf.get(name) || []) {
        if (want == null ? f.no != null : f.book || (no != null ? f.no !== no || /[a-z\u00bd]/i.test(f.tag.replace(/\.(now|inh)$/i, '')) || f.tag.startsWith('-') : f.tag.toLowerCase() !== want.toLowerCase())) continue;
        // the year a series began, or a file's own year, which can be later (about 12 issues a year)
        const good = !year || !f.fy && !f.dy ? 1 : f.dy === year || f.fy === year ? 3 : / annual$/.test(name) && f.dy && f.dy < year && year < f.dy + 10 ? 2 : !f.dy && f.fy > year && f.fy <= year + 1 + (no || 0) / 10 ? 2 : 0;
        if (good > top) { top = good; best = f.b; }
      }
      if (best) return best;
    }
    return undefined;
  }
  /** Reads an import: {name, issues: [{series, year, number}]}. An issue can also be "Batman (2011) #1". */
  function parse(text, fallback) {
    let d; try { d = JSON.parse(text.replace(/^\uFEFF/, '').trim().replace(/^```\w*\s*|\s*```$/g, '')); } catch (e) { throw new Error('That isn\u2019t a JSON reading order. Copy all of it, from the first { to the last }.'); }
    const l = Array.isArray(d) ? d : d && d.issues;
    if (!Array.isArray(l) || !l.length) throw new Error('There are no issues in that file. It needs an "issues" list.');
    if (l.length > 5000) throw new Error('That list is too long. The most is 5000 issues.');
    const tidy = v => ['string', 'number'].includes(typeof v) ? String(v).replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    const keys = l.map((x, i) => {
      let t = '';
      if (typeof x === 'string') t = tidy(x);
      else if (x && tidy(x.series)) { const y = tidy(x.year), n = tidy(x.number).replace(/^#/, ''), a = n.match(/^(annual|special)\s*#?(\S+)$/i);
        t = tidy(x.series) + (a ? ' ' + a[1] : '') + (/^(19|20)\d\d$/.test(y) ? ` (${y})` : '') + (n ? ' #' + (a ? a[2] : n.replace(/ /g, '')) : ''); }
      if (!t) throw new Error(`Issue ${i + 1} in the list has no series name.`);
      return '?/' + t.replace(/\//g, '\u2215');                    // "/" splits a key
    });
    return { name: (!Array.isArray(d) && tidy(d.name)) || fallback || 'Reading order', keys: [...new Set(keys)] };
  }
  function bring(text, fallback) {
    const { name, keys } = parse(text, fallback), id = 'json:' + name, o = get(id);
    if (o) { o.items = keys; touch(o); } else make(name, keys, id);
    const have = keys.filter(byKey).length;
    close(); if (stack.length && stack[stack.length - 1].s === 'order') pop(); O.edit = false; push('order', id);
    toast(`${o ? 'Updated' : 'Imported'}: you have ${have} of ${keys.length}`);
  }
  function importSheet() {
    open(`<h2>Import reading order</h2><p class="soft" style="margin:6px 0 14px">Choose a .json file, or paste what\u2019s in it. Longbox puts the comics you already have in that order and shows which ones are missing.</p>
      <label class="btn hot ord-file">Choose a file<input type="file" id="ordfile" accept=".json,application/json,text/plain"></label>
      <form id="ordpaste"><textarea name="t" rows="6" aria-label="Reading order JSON" placeholder='{"name": "\u2026", "issues": [\u2026]}' autocomplete="off" autocapitalize="off" spellcheck="false"></textarea><p class="ord-err" role="alert"></p><button class="btn">Import what I pasted</button></form>`, 'orders');
  }
  const attempt = (text, fallback) => { try { bring(text, fallback); } catch (e) { const p = $('.ord-err'); if (p) p.textContent = e.message; else toast(e.message); } };
  const get = id => list.find(o => o.id === id);
  const touch = o => { o.up = Date.now(); save(); };
  const label = k => k.split('/').pop();

  function make(name, keys, id) {
    const o = { id: id || 'o' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: name.trim() || 'Reading order', items: keys || [], up: Date.now() };
    list.unshift(o); save(); return o;
  }
  /** From a downloaded reading list: its folder, files named "0001 - Title #1". */
  function fromList(p, dir, files) {
    const id = 'list:' + p.name, keys = files.map(f => dir + '/' + f), o = get(id);
    if (o) { o.items = keys; o.name = p.name; touch(o); } else make(p.name, keys, id);
  }
  /** The next book after b in an order, skipping ones not on the phone. */
  function next(id, b) {
    const o = get(id); if (!o || !b) return null;
    const at = spot(o, b);
    for (let i = at + 1; i < o.items.length; i++) { const n = byKey(o.items[i]); if (n) return n; }
    return null;
  }
  const inOrders = b => list.filter(o => spot(o, b) >= 0);

  screens.orders = () => title('Reading orders', 1) + `<p class="soft" style="padding:0 var(--pad) 14px">Read across series in your own order, like an event. Add books from their info card.</p>
    <div class="btns" style="padding:0 var(--pad) 12px"><button class="btn hot" data-act="ordnew">New reading order</button><button class="btn quiet" data-act="ordimport">Import reading order</button></div>
    ${list.map(o => { const bs = o.items.map(byKey).filter(Boolean), read = bs.filter(b => st(b.id).done).length;
      return row('list', o.name, `${o.items.length} book${o.items.length === 1 ? '' : 's'}${bs.length < o.items.length ? `, ${o.items.length - bs.length} not on this phone` : ''} \u00b7 ${read} read`, `data-act="ordopen" data-o="${esc(o.id)}"`); }).join('') || '<p class="empty soft">No reading orders yet.</p>'}`;
  screens.order = id => {
    const o = get(id); if (!o) return title('Reading orders', 1) + '<p class="empty soft">This reading order was removed.</p>';
    const bs = o.items.map(k => ({ k, b: byKey(k) })), first = bs.find(x => x.b && st(x.b.id).at && !st(x.b.id).done) || bs.find(x => x.b && !st(x.b.id).done);
    const gone = bs.filter(x => !x.b).length;
    const rows = bs.map(({ k, b }, i) => `<div class="src ord"><button class="item" ${b ? `data-act="read" data-id="${b.id}" data-o="${esc(o.id)}"` : 'disabled'}>${b ? cover(b) : `<span class="cover"><span class="blank">?</span></span>`}<div><b>${i + 1}. ${esc(b ? b.title : label(k))}</b><small>${b ? (st(b.id).done ? 'Finished' : st(b.id).at ? place(b) : esc(b.series)) : 'Not on this phone'}</small></div></button>${O.edit ? `<span class="ord-tools"><button class="icon" data-act="ordmove" data-o="${esc(o.id)}" data-i="${i}" data-d="-1" aria-label="Move up" ${i ? '' : 'disabled'}>${ic('up')}</button><button class="icon" data-act="ordmove" data-o="${esc(o.id)}" data-i="${i}" data-d="1" aria-label="Move down" ${i < bs.length - 1 ? '' : 'disabled'}>${ic('down')}</button><button class="icon" data-act="orddrop" data-o="${esc(o.id)}" data-i="${i}" aria-label="Remove">${ic('x')}</button></span>` : ''}</div>`).join('');
    return title(o.name, 1) + `<div class="bar2" style="margin-bottom:12px">${first ? `<button class="btn hot" data-act="read" data-id="${first.b.id}" data-o="${esc(o.id)}">${st(first.b.id).at ? 'Continue' : 'Read'} ${esc(first.b.title)}</button>` : ''}<button class="btn quiet" data-act="ordedit">${O.edit ? 'Done' : 'Edit'}</button></div>
      ${gone && rows ? `<p class="soft" style="padding:0 var(--pad) 10px">You have ${bs.length - gone} of ${bs.length}. Missing ones are marked.</p>` : ''}
      ${rows || '<p class="empty soft">Nothing in here yet. Open a book\u2019s info card and tap Add to a reading order.</p>'}
      ${O.edit ? `<div class="btns" style="padding:16px var(--pad)"><button class="btn quiet" data-act="ordrename" data-o="${esc(o.id)}">Rename</button><button class="btn quiet" data-act="ordkill" data-o="${esc(o.id)}">Delete this reading order</button></div>` : ''}`;
  };
  /* the info card's button, and the sheet it opens */
  const button = b => `<button data-act="ordadd" data-id="${b.id}">${ic('list')}Add to a reading order${inOrders(b).length ? `<small class="soft" style="margin-left:auto;font-weight:400">in ${inOrders(b).length}</small>` : ''}</button>`;
  function addSheet(id) {
    const b = byId[id]; if (!b) return;
    open(`<h2>Add to a reading order</h2><p class="soft" style="margin:6px 0 10px">${esc(b.title)}</p><div class="menu">${list.map(o => `<button data-act="ordput" data-o="${esc(o.id)}" data-id="${id}"><span style="flex:1">${esc(o.name)}</span>${spot(o, b) >= 0 ? ic('ok') : ''}</button>`).join('')}</div>
      <form id="ordform" class="scr-form" style="padding:12px 0 0" data-id="${id}"><input name="n" placeholder="New reading order" autocomplete="off" required><button class="btn">Make</button></form>`, 'orders');
  }
  function nameSheet(o) {
    open(`<h2>${o ? 'Rename' : 'New reading order'}</h2><form id="ordform" class="scr-form" style="padding:12px 0 0" ${o ? `data-o="${esc(o.id)}"` : ''}><input name="n" value="${o ? esc(o.name) : ''}" placeholder="House of X and Powers of X" autocomplete="off" required><button class="btn hot">${o ? 'Save' : 'Make'}</button></form>`, 'orders');
  }
  Object.assign(act, {
    orders: () => push('orders', {}),
    ordopen: d => { O.edit = false; push('order', d.o); },
    ordnew: () => nameSheet(null),
    ordimport: () => importSheet(),
    ordedit: () => { O.edit = !O.edit; render(true); },
    ordrename: d => { const o = get(d.o); if (o) nameSheet(o); },
    ordkill: d => { list = list.filter(o => o.id !== d.o); save(); pop(); toast('Reading order deleted. The books stay in your library.'); },
    ordmove: d => { const o = get(d.o), i = +d.i, j = i + +d.d; if (!o || j < 0 || j >= o.items.length) return; [o.items[i], o.items[j]] = [o.items[j], o.items[i]]; touch(o); render(true); },
    orddrop: d => { const o = get(d.o); if (!o) return; o.items.splice(+d.i, 1); touch(o); render(true); },
    ordadd: d => addSheet(d.id),
    ordput: d => { const o = get(d.o), b = byId[d.id]; if (!o || !b) return; const k = keyOf(b), at = spot(o, b);
      if (at >= 0) { o.items.splice(at, 1); toast(`Taken out of ${o.name}`); } else { o.items.push(k); toast(`Added to ${o.name}`); } touch(o); addSheet(d.id); }
  });
  document.addEventListener('change', async e => {
    if (e.target.id !== 'ordfile') return;
    const f = e.target.files[0]; if (!f) return;
    e.target.value = '';                                          // so the same file can be chosen again
    if (f.size > 2e6) { $('.ord-err').textContent = 'That file is too big to be a reading order.'; return; }
    let t; try { t = await f.text(); } catch (x) { $('.ord-err').textContent = 'Couldn\u2019t read that file.'; return; }
    attempt(t, f.name.replace(/\.\w+$/, ''));
  });
  document.addEventListener('submit', e => {
    if (e.target.id === 'ordpaste') { e.preventDefault(); e.stopImmediatePropagation(); attempt(String(new FormData(e.target).get('t') || '')); return; }
    if (e.target.id !== 'ordform') return; e.preventDefault(); e.stopImmediatePropagation();
    const n = String(new FormData(e.target).get('n') || '').trim(); if (!n) return;
    const f = e.target.dataset;
    if (f.o) { const o = get(f.o); if (o) { o.name = n; touch(o); } close(); render(true); return; }
    const o = make(n, f.keys ? JSON.parse(f.keys) : []);
    if (f.id && byId[f.id]) { o.items.push(keyOf(byId[f.id])); touch(o); close(); toast(`Added to ${o.name}`); render(true); return; }
    close(); push('order', o.id);
  }, true);
  return { next, button, fromList, list: () => list, set: l => { list = l; save(); }, keyOf, find: byKey };
})();
