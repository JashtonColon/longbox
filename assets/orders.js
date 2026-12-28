'use strict';
/* ---- Reading orders: your own list of books across series and folders (an event like House of X
   then Powers of X), read in that order. A downloaded reading list becomes one when it downloads.
   Saved in orders.json: [{id, name, items: [key], up}], a key being "<folder>/<file name>", so a
   book is found again after rescans, or once it's downloaded. ---- */

const ORDERS = (() => {
  let list = []; try { list = JSON.parse(Native.load('orders') || '[]'); } catch (e) { list = []; }
  const O = { edit: false };
  const save = () => { for (const o of list) o.items = [...new Set(o.items)]; Native.save('orders', JSON.stringify(list)); };
  const keyOf = b => b.dir.split('/').pop() + '/' + b.name;
  let idx = null, idxFor = null;
  const byKey = k => { if (idxFor !== books) { idx = new Map(books.map(b => [keyOf(b), b])); idxFor = books; } return idx.get(k); };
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
    const at = o.items.indexOf(keyOf(b));
    for (let i = at + 1; i < o.items.length; i++) { const n = byKey(o.items[i]); if (n) return n; }
    return null;
  }
  const inOrders = b => list.filter(o => o.items.includes(keyOf(b)));

  screens.orders = () => title('Reading orders', 1) + `<p class="soft" style="padding:0 var(--pad) 14px">Read across series in your own order, like an event. Add books from their info card.</p>
    <div class="btns" style="padding:0 var(--pad) 12px"><button class="btn hot" data-act="ordnew">New reading order</button></div>
    ${list.map(o => { const bs = o.items.map(byKey).filter(Boolean), read = bs.filter(b => st(b.id).done).length;
      return row('list', o.name, `${o.items.length} book${o.items.length === 1 ? '' : 's'}${bs.length < o.items.length ? `, ${o.items.length - bs.length} not on this phone` : ''} \u00b7 ${read} read`, `data-act="ordopen" data-o="${esc(o.id)}"`); }).join('') || '<p class="empty soft">No reading orders yet.</p>'}`;
  screens.order = id => {
    const o = get(id); if (!o) return title('Reading orders', 1) + '<p class="empty soft">This reading order was removed.</p>';
    const bs = o.items.map(k => ({ k, b: byKey(k) })), first = bs.find(x => x.b && st(x.b.id).at && !st(x.b.id).done) || bs.find(x => x.b && !st(x.b.id).done);
    const rows = bs.map(({ k, b }, i) => `<div class="src ord"><button class="item" ${b ? `data-act="read" data-id="${b.id}" data-o="${esc(o.id)}"` : 'disabled'}>${b ? cover(b) : `<span class="cover"><span class="blank">?</span></span>`}<div><b>${i + 1}. ${esc(b ? b.title : label(k))}</b><small>${b ? (st(b.id).done ? 'Finished' : st(b.id).at ? place(b) : esc(b.series)) : 'Not on this phone'}</small></div></button>${O.edit ? `<span class="ord-tools"><button class="icon" data-act="ordmove" data-o="${esc(o.id)}" data-i="${i}" data-d="-1" aria-label="Move up" ${i ? '' : 'disabled'}>${ic('up')}</button><button class="icon" data-act="ordmove" data-o="${esc(o.id)}" data-i="${i}" data-d="1" aria-label="Move down" ${i < bs.length - 1 ? '' : 'disabled'}>${ic('down')}</button><button class="icon" data-act="orddrop" data-o="${esc(o.id)}" data-i="${i}" aria-label="Remove">${ic('x')}</button></span>` : ''}</div>`).join('');
    return title(o.name, 1) + `<div class="bar2" style="margin-bottom:12px">${first ? `<button class="btn hot" data-act="read" data-id="${first.b.id}" data-o="${esc(o.id)}">${st(first.b.id).at ? 'Continue' : 'Read'} ${esc(first.b.title)}</button>` : ''}<button class="btn quiet" data-act="ordedit">${O.edit ? 'Done' : 'Edit'}</button></div>
      ${rows || '<p class="empty soft">Nothing in here yet. Open a book\u2019s info card and tap Add to a reading order.</p>'}
      ${O.edit ? `<div class="btns" style="padding:16px var(--pad)"><button class="btn quiet" data-act="ordrename" data-o="${esc(o.id)}">Rename</button><button class="btn quiet" data-act="ordkill" data-o="${esc(o.id)}">Delete this reading order</button></div>` : ''}`;
  };
  /* the info card's button, and the sheet it opens */
  const button = b => `<button data-act="ordadd" data-id="${b.id}">${ic('list')}Add to a reading order${inOrders(b).length ? `<small class="soft" style="margin-left:auto;font-weight:400">in ${inOrders(b).length}</small>` : ''}</button>`;
  function addSheet(id) {
    const b = byId[id]; if (!b) return;
    open(`<h2>Add to a reading order</h2><p class="soft" style="margin:6px 0 10px">${esc(b.title)}</p><div class="menu">${list.map(o => `<button data-act="ordput" data-o="${esc(o.id)}" data-id="${id}"><span style="flex:1">${esc(o.name)}</span>${o.items.includes(keyOf(b)) ? ic('ok') : ''}</button>`).join('')}</div>
      <form id="ordform" class="scr-form" style="padding:12px 0 0" data-id="${id}"><input name="n" placeholder="New reading order" autocomplete="off" required><button class="btn">Make</button></form>`, 'orders');
  }
  function nameSheet(o) {
    open(`<h2>${o ? 'Rename' : 'New reading order'}</h2><form id="ordform" class="scr-form" style="padding:12px 0 0" ${o ? `data-o="${esc(o.id)}"` : ''}><input name="n" value="${o ? esc(o.name) : ''}" placeholder="House of X and Powers of X" autocomplete="off" required><button class="btn hot">${o ? 'Save' : 'Make'}</button></form>`, 'orders');
  }
  Object.assign(act, {
    orders: () => push('orders', {}),
    ordopen: d => { O.edit = false; push('order', d.o); },
    ordnew: () => nameSheet(null),
    ordedit: () => { O.edit = !O.edit; render(true); },
    ordrename: d => { const o = get(d.o); if (o) nameSheet(o); },
    ordkill: d => { list = list.filter(o => o.id !== d.o); save(); pop(); toast('Reading order deleted. The books stay in your library.'); },
    ordmove: d => { const o = get(d.o), i = +d.i, j = i + +d.d; if (!o || j < 0 || j >= o.items.length) return; [o.items[i], o.items[j]] = [o.items[j], o.items[i]]; touch(o); render(true); },
    orddrop: d => { const o = get(d.o); if (!o) return; o.items.splice(+d.i, 1); touch(o); render(true); },
    ordadd: d => addSheet(d.id),
    ordput: d => { const o = get(d.o), b = byId[d.id]; if (!o || !b) return; const k = keyOf(b), at = o.items.indexOf(k);
      if (at >= 0) { o.items.splice(at, 1); toast(`Taken out of ${o.name}`); } else { o.items.push(k); toast(`Added to ${o.name}`); } touch(o); addSheet(d.id); }
  });
  document.addEventListener('submit', e => {
    if (e.target.id !== 'ordform') return; e.preventDefault(); e.stopImmediatePropagation();
    const n = String(new FormData(e.target).get('n') || '').trim(); if (!n) return;
    const f = e.target.dataset;
    if (f.o) { const o = get(f.o); if (o) { o.name = n; touch(o); } close(); render(true); return; }
    const o = make(n, f.keys ? JSON.parse(f.keys) : []);
    if (f.id && byId[f.id]) { o.items.push(keyOf(byId[f.id])); touch(o); close(); toast(`Added to ${o.name}`); render(true); return; }
    close(); push('order', o.id);
  }, true);
  return { next, button, fromList, list: () => list, set: l => { list = l; save(); }, keyOf };
})();
