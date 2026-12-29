'use strict';
const $ = (s, r = document) => r.querySelector(s), view = $('#view'), nav = $('#nav'), sheet = $('#sheet'), reader = $('#reader');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
const I = {
  home: '<path d="M3 11 12 4l9 7v9H3z"/><path d="M3 15l18-3"/>', lib: '<path d="M4 4h4v16H4zM10 4h4v16h-4zM16.5 5l3.6-.8 2 15-3.6.8z"/>', get: '<path d="M12 3v12m-5-5 5 5 5-5M4 20h16"/>',
  gear: '<path d="M4 7h9m5 0h2M4 17h2m5 0h9"/><circle cx="15.5" cy="7" r="2.5"/><circle cx="8.5" cy="17" r="2.5"/>', back: '<path d="M19 12H5m7-7-7 7 7 7"/>', play: '<path d="M7 4v16l13-8z"/>', find: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  ok: '<path d="m4 12 6 6L20 6"/>', star: '<path d="M12.0 3.0L14.5 9.1L21.1 9.6L16.1 13.9L17.6 20.4L12.0 16.9L6.4 20.4L7.9 13.9L2.9 9.6L9.5 9.1z"/>', folder: '<path d="M3 6h6l2 3h10v10H3z"/>', on: '<path d="m9 5 7 7-7 7"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>', spread: '<path d="M3 5h8v14H3zM13 5h8v14h-8z"/>', drive: '<path d="M8 4h8l6 10-4 6H6l-4-6z"/><path d="M8 4l6 10H2M16 4 10 14h12"/>', up: '<path d="M12 19V5m-6 6 6-6 6 6"/>', down: '<path d="M12 5v14m-6-6 6 6 6-6"/>', box: '<path d="M4 7l8-4 8 4v10l-8 4-8-4z"/><path d="M4 7l8 4 8-4M12 11v10"/>',
  again: '<path d="M4 4v6h6M4.500 10A8 8 0 1 1 4 14"/>', bin: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>', way: '<path d="M4 8h15m-4-4 4 4-4 4M20 17H5m4 4-4-4 4-4"/>', info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8v.01"/>', server: '<path d="M4 4h16v6H4zM4 14h16v6H4zM8 7v.01M8 17v.01"/>', globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18"/>'
};
const ic = n => `<svg viewBox="0 0 24 24" aria-hidden="true">${I[n]}</svg>`;
const load = (n, d) => { try { return Object.assign(d, JSON.parse(Native.load(n) || '{}')); } catch { return d; } };

/* ---- saved data. books[id] = {p page, n pages, at last read, done, stars, up changed}.
   "up" is stamped on every change so a later cloud sync can keep the newer copy. ---- */
const state = load('state', { v: 1, books: {} });
const set = load('settings', { folders: [], everywhere: true, theme: 'auto', sort: 'name', group: 'series', modes: {}, seen: false, list: [] });
let catalogs = []; try { catalogs = JSON.parse(Native.load('catalogs') || '[]'); } catch {}
let dirty = 0;
const flush = () => { if (dirty) { clearTimeout(dirty); dirty = 0; if (!Native.save('state', JSON.stringify(state))) toast('Couldn\u2019t save your place. Is the phone\u2019s storage full?'); } };
const mark = (id, ch) => { state.books[id] = Object.assign(state.books[id] || {}, ch, { up: Date.now() }); if (!dirty) dirty = setTimeout(flush, 700); };
const saveSet = () => Native.save('settings', JSON.stringify(set));
const st = id => state.books[id] || {};

let live = false, books = [], byId = {}, series = {}, scanned = false, tab = 'home', stack = [], filter = 'all', query = '';

/* Comic Scraper (and people) split big runs into number folders ("001-100", "1-50", "1") and keep
   annuals and trades in their own: those belong to the series in the folder above */
const INNER = /^(\d{1,5}(\s*-\s*\d{1,5})?|annuals?|trades?|tpbs?|other|oneshots?|one-shots?|specials?)$/i;
function seriesFolder(dir) {
  const parts = dir.split('/').filter(Boolean);
  while (parts.length > 1 && INNER.test(parts[parts.length - 1].trim())) parts.pop();
  return parts[parts.length - 1] || '';
}
const GENERIC = /^(comics?|downloads?|documents?|books?|manga|cbz|cbr|0|sdcard|emulated|bluetooth|telegram|finalcomics|[0-9a-f]{4}-[0-9a-f]{4})$/i;
function clean(raw) {
  const s = raw.replace(/_/g, ' ').replace(/\s*[\[(][^\])]*[\])]/g, ' ').replace(/([a-z])([A-Z][a-z])/g, '$1 $2').replace(/\s+/g, ' ').trim() || raw;
  const m = s.match(/^(.*?)[\s\-#.]*(?:(?<![a-z])(?:issue|ch(?:apter)?|vol(?:ume)?|v|c|no)\.?\s*)?#?0*(\d{1,4}(?:\.\d+)?)(?:\s+of\s+\d+)?$/i);
  return m && m[1].trim() && !/^(19|20)\d\d$/.test(m[2]) ? { run: m[1].trim(), no: +m[2], title: `${m[1].trim()} #${m[2]}` } : { run: s, no: null, title: s };
}
function shelve(list) {
  books = list.map(b => {
    const c = clean(b.name), folder = seriesFolder(b.dir);
    return { ...b, title: c.title, no: c.no, run: c.run, series: GENERIC.test(folder) || set.folders.includes(b.dir) ? c.run : folder };
  });
  byId = {}; series = {};
  for (const b of books) { byId[b.id] = b; (series[b.series] = series[b.series] || []).push(b); }
  // one folder can hold several titles (New Mutants and New X-Men): each title in order, then by number
  for (const k in series) series[k].sort((a, b) => natural(a.run, b.run) || (a.no ?? 1e9) - (b.no ?? 1e9) || natural(a.name, b.name));
}
const going = () => books.filter(b => { const s = st(b.id); return s.at && !s.done; }).sort((a, b) => st(b.id).at - st(a.id).at);
const nextIn = b => { const r = series[b.series] || []; return r[r.findIndex(x => x.id === b.id) + 1]; };
const avg = l => { const r = l.map(b => st(b.id).stars).filter(Boolean); return r.length ? r.reduce((a, b) => a + b) / r.length : 0; };
const place = b => { const s = st(b.id); return b.ext === 'epub' ? `Chapter ${Math.floor(s.p || 0) + 1}` : `Page ${Math.floor(s.p || 0) + 1}${s.n ? ' of ' + s.n : ''}`; };

/* ---- pieces ---- */
const cover = b => { const s = st(b.id), r = b.ext === 'epub' ? (s.p || 0) : (s.p || 0) + 1;
  return `<span class="cover"><span class="blank">${esc(b.title)}</span><img loading="lazy" decoding="async" alt="" data-cover="${b.id}" src="/thumb/${b.id}">${s.done ? `<span class="read">${ic('ok')}</span>` : s.at && s.n ? `<span class="bar"><b style="width:${Math.max(4, 100 * r / s.n)}%"></b></span>` : ''}</span>`; };
const mini = n => n ? `<span class="mini" aria-label="Rated ${n.toFixed(1).replace('.0', '')} out of 5"><svg viewBox="0 0 24 24" class="star full">${I.star}</svg></span>${n.toFixed(1).replace('.0', '')}` : '';
const book = b => `<button class="book" data-act="info" data-id="${b.id}">${cover(b)}<span class="name">${esc(b.title)}</span><span class="under">${mini(st(b.id).stars)}</span></button>`;
const run = (k, l) => `<button class="book" data-act="series" data-k="${esc(k)}"><span class="run">${cover(l[0]).replace(/<span class="(bar|read)">.*(?=<\/span>$)/, '')}</span><span class="name">${esc(k)}</span><span class="under">${l.filter(b => st(b.id).done).length} of ${l.length} read ${mini(avg(l))}</span></button>`;
const stars = (id, n) => `<div class="stars" role="group" aria-label="Your rating">${[1, 2, 3, 4, 5].map(i => `<button data-act="rate" data-id="${id}" data-n="${i}" aria-pressed="${n === i}" aria-label="${i} star${i > 1 ? 's' : ''}"><svg viewBox="0 0 24 24" class="star ${i <= n ? 'full' : ''}">${I.star}</svg></button>`).join('')}</div>`;
const title = (t, back) => `<div class="top">${back ? `<button class="icon" data-act="back" aria-label="Back" style="margin-left:-12px">${ic('back')}</button>` : ''}<h1 style="flex:1;${back ? 'font-size:34px' : ''}">${esc(t)}</h1>${back ? '' : `<button class="icon" data-act="settings" aria-label="Settings">${ic('gear')}</button>`}</div>`;
const shelf = (t, l, more) => l.length ? `<section><header><h2>${t}</h2>${more || ''}</header><div class="shelf">${l.map(book).join('')}</div></section>` : '';

function panel(b, big, cls) {
  const s = st(b.id);
  return `<button class="panel ${cls}" data-act="read" data-id="${b.id}" aria-label="Continue ${esc(b.title)}, ${place(b)}"><img class="shot" alt="" src="/peek/${b.id}/${Math.floor(s.p || 0)}" data-fall="/thumb/${b.id}"><span class="shade"></span><span class="cap">${place(b)}</span>
  <span class="words">${big ? `<h2>${esc(b.title)}</h2><span class="go">${ic('play')}Continue</span>` : `<h3>${esc(b.title)}</h3>`}</span></button>`;
}

const screens = {
  home() {
    if (!Native.hasAccess()) return welcome();
    if (!scanned) return title('Longbox') + '<p class="empty soft">Looking through your folders</p>';
    if (!books.length) return title('Longbox') + `<div class="empty"><h2>No comics found yet</h2><p>Longbox looked for .cbz, .cbr and .cbt files. Choose the folder where you keep your books to include PDF and EPUB too, or download a free comic.</p><div class="btns"><button class="btn" data-act="folders">Choose a folder</button><button class="btn quiet" data-act="tab" data-t="get">Get comics</button></div></div>`;
    const g = going(), n = Math.min(3, g.length);
    const upnext = Object.values(series).map(l => { if (l.length < 2 || !l.some(b => st(b.id).done) || l.some(b => st(b.id).at && !st(b.id).done)) return null; const last = l.map(b => !!st(b.id).done).lastIndexOf(true); return l.slice(last + 1).find(b => !st(b.id).at); }).filter(Boolean);
    const fresh = [...books].filter(b => !st(b.id).at && !st(b.id).done).sort((a, b) => b.added - a.added).slice(0, 15);
    const best = books.filter(b => st(b.id).stars >= 4).sort((a, b) => st(b.id).stars - st(a.id).stars || st(b.id).at - st(a.id).at).slice(0, 15);
    let page = '';
    if (n) page = `<div class="strip n${n}">${panel(g[0], 1, 'splash')}${n > 1 ? `<div class="row">${panel(g[1], 0, 'low a')}${n > 2 ? panel(g[2], 0, 'low b') : ''}</div>` : ''}</div>`;
    else page = `<div class="empty" style="padding-top:4px"><h2>Pick something to read</h2><p>The page you stop on will be waiting for you here.</p></div>`;
    return title(n ? 'Continue reading' : 'Longbox') + page + shelf('Also on the go', g.slice(3, 15)) + shelf('Next in series', upnext) + shelf('Not started', fresh, '<button class="link" data-act="unread">See all</button>') + shelf('Your favorites', best);
  },
  library() {
    if (!Native.hasAccess()) return welcome();
    return title('Library') + `<label class="find">${ic('find')}<input id="q" type="search" placeholder="Search ${books.length} books" value="${esc(query)}" aria-label="Search your books"></label>
    <div class="chips">${[['all', 'All'], ['new', 'Unread'], ['going', 'Reading'], ['done', 'Finished'], ['rated', 'Rated']].map(([k, t]) => `<button class="chip ${filter === k ? 'on' : ''}" aria-pressed="${filter === k}" data-act="filter" data-f="${k}"><span>${t}</span></button>`).join('')}</div>
    <div class="bar2 tools"><label class="pick">Sort by&nbsp;<select id="sort">${[['name', 'name'], ['added', 'newest'], ['read', 'last read'], ['stars', 'rating']].map(([k, t]) => `<option value="${k}" ${set.sort === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label><button class="pick" data-act="group" aria-label="${set.group === 'series' ? 'Show every issue' : 'Group by series'}">${set.group === 'series' ? 'All issues' : 'By series'}</button><button class="pick" data-act="orders">${ic('list')}Reading orders</button></div><div id="found">${found()}</div>`;
  },
  series(k) {
    const l = series[k]; if (!l) return title('Library') + '<p class="empty soft">These books are no longer on your phone.</p>';
    const at = l.find(b => st(b.id).at && !st(b.id).done) || l.find(b => !st(b.id).done) || l[0], runs = new Set(l.map(b => b.run)).size;
    return title(k, 1) + `<div class="bar2" style="margin-bottom:14px"><button class="btn hot" data-act="read" data-id="${at.id}">${st(at.id).at && !st(at.id).done ? 'Continue' : 'Read'} ${runs > 1 ? esc(at.title) : at.no != null ? '#' + at.no : ''}</button><span class="under">${mini(avg(l))}</span><button class="icon" data-act="sermenu" data-k="${esc(k)}" aria-label="More for this series" style="margin-left:auto">${ic('info')}</button></div>${runs > 1
      ? l.map((b, i) => (i === 0 || b.run !== l[i - 1].run ? `${i ? '</div>' : ''}<h2 class="title-run">${esc(b.run)}</h2><div class="grid">` : '') + book(b)).join('') + '</div>'
      : `<div class="grid">${l.map(book).join('')}</div>`}`;
  },
  get() {
    return title('Get comics') + `<p class="soft" style="padding:0 var(--pad) 14px">Everything you download goes to the Comics folder on your phone and shows up in your library.</p>
    <section style="margin-top:6px"><header><h2>Comic Scraper</h2></header>
      ${typeof DL === 'object' && DL.rows().length ? row('get', 'Downloads', (k => [k.left ? `${k.left} left` : 'Nothing downloading', k.saved ? `${k.saved} saved` : '', k.failed ? `${k.failed} didn\u2019t download` : ''].filter(Boolean).join(' \u00b7 '))(DL.counts()), 'data-act="downloads"') : ''}
      ${row('find', 'Find a comic or manga', 'Search Batcave, MangaDex and WeebCentral, then get single issues, trades or chapters.', 'data-act="scr"')}
      ${row('again', 'Series you follow', 'New issues and chapters download by themselves.', 'data-act="following"')}
      ${row('list', 'Reading lists', 'Paste a link from Comic Book Reading Orders or League of Comic Geeks and get every issue in order.', 'data-act="rl"')}</section>
    <section><header><h2>Free comic museums</h2></header>
      ${row('globe', 'Digital Comic Museum', 'Golden Age comics, 1930s to 1950s. Free account needed to download.', 'data-act="site" data-u="https://digitalcomicmuseum.com/"')}
      ${row('globe', 'Comic Book Plus', 'Golden and Silver Age comics, pulps and strips. Free account needed to download.', 'data-act="site" data-u="https://comicbookplus.com/"')}</section>
    <section><header><h2>Download now, no account</h2></header>${PICKS.map((p, i) => row('get', p.t, p.d, `data-act="pick" data-i="${i}"`)).join('')}</section>
    <section><header><h2>Your own libraries</h2></header>${catalogs.map((c, i) => row('server', c.name, c.url, `data-act="cat" data-i="${i}"`)).join('')}${row('plus', 'Connect a library', 'Works with Komga, Kavita, Calibre and any other OPDS server.', 'data-act="addcat"')}</section>`;
  },
  storage() {
    const by = Object.entries(series).map(([k, l]) => ({ k, n: l.length, size: l.reduce((a, b) => a + (b.size || 0), 0) })).sort((a, b) => b.size - a.size);
    const total = by.reduce((a, x) => a + x.size, 0), gb = n => n >= 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : Math.max(1, Math.round(n / 1048576)) + ' MB';
    return title('Storage', 1) + `<p class="soft" style="padding:0 var(--pad) 14px">${books.length} books use ${gb(total)}. Biggest first.</p>
      <div>${by.map(x => `<div class="src"><button class="item" data-act="series" data-k="${esc(x.k)}">${ic('box')}<div><b>${esc(x.k)}</b><small>${x.n} book${x.n === 1 ? '' : 's'}</small><div class="meter"><b style="width:${Math.max(1, 100 * x.size / (by[0] ? by[0].size : 1))}%"></b></div></div><span class="state" style="font-weight:600;white-space:nowrap">${gb(x.size)}</span></button></div>`).join('')}</div>`;
  },
  feed(f) {
    if (f.err) return title(f.title, 1) + `<div class="empty"><h2>Couldn\u2019t open this</h2><p>${esc(f.err)}</p><button class="btn" data-act="retry">Try again</button>${f.cat != null ? '<button class="btn quiet" data-act="dropcat">Remove library</button>' : ''}</div>`;
    if (!f.items) return title(f.title, 1) + '<p class="empty soft">Loading</p>';
    const left = f.items.filter(x => x.dl && !have(x.file) && !(jobs[x.dl] && (jobs[x.dl].busy || jobs[x.dl].ok))).length;
    return title(f.title, 1) + (left > 1 ? `<div class="btns" style="padding:0 var(--pad) 10px"><button class="btn hot" data-act="feedall">Download all ${left}</button></div>` : '') + (f.items.length ? `<div>${f.items.map((x, i) => feedRow(x, i)).join('')}</div>` : '<p class="empty soft">Nothing in here.</p>') + `<div class="btns" style="padding:16px var(--pad)">${f.next ? '<button class="btn" data-act="more">Load more</button>' : ''}${f.cat != null && stack.length === 1 ? '<button class="btn quiet" data-act="dropcat">Remove library</button>' : ''}</div>`;
  }
};
const row = (i, t, d, a) => `<div class="src"><button class="item" ${a}>${ic(i)}<div><b>${esc(t)}</b><small>${esc(d)}</small></div></button></div>`;
const welcome = () => title('Longbox') + `<div class="empty"><h2>Let Longbox see your comics</h2><p>It needs access to the files on your phone so it can find your books and save new ones. Nothing leaves your phone. On the next screen, turn on \u201cAllow access to manage all files\u201d, then come back.</p><button class="btn hot" data-act="access">Allow file access</button></div>`;

function found() {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const l = books.filter(b => { const s = st(b.id), t = (b.title + ' ' + b.series).toLowerCase();
    return words.every(w => t.includes(w)) && (filter === 'all' || filter === 'new' && !s.at && !s.done || filter === 'going' && s.at && !s.done || filter === 'done' && s.done || filter === 'rated' && s.stars); });
  if (!l.length) return `<div class="empty"><p>${words.length ? 'No books match that search.' : scanned ? 'No books here yet.' : 'Looking through your folders'}</p></div>`;
  const val = { added: b => b.added, read: b => st(b.id).at || 0, stars: b => st(b.id).stars || 0 }[set.sort];
  const alone = b => ({ b, name: b.series + ' ' + String(b.no ?? '').padStart(5, '0') + b.title, v: val ? val(b) : 0 });
  let items;
  if (set.group === 'series') {
    const g = {}; for (const b of l) (g[b.series] = g[b.series] || []).push(b);
    items = Object.entries(g).map(([k, x]) => series[k].length === 1 ? alone(x[0]) : { k, l: series[k], name: k, v: !val ? 0 : set.sort === 'stars' ? avg(x) : Math.max(...x.map(val)) });
  } else items = l.map(alone);
  items.sort((a, b) => b.v - a.v || natural(a.name, b.name));
  return `<div class="grid ${set.group === 'series' ? 'mix' : ''}">${items.map(x => x.b ? book(x.b) : run(x.k, x.l)).join('')}</div>`;
}

/* Books off screen aren't laid out (content-visibility), so the browser guesses their height. Tell it the
   real height of one on screen, or a scroll position put back after a redraw lands too far down. */
function bookHeight() {
  const v = view.getBoundingClientRect(), b = [...view.querySelectorAll('.grid .book')].find(e => { const r = e.getBoundingClientRect(); return r.height && r.top >= v.top - 1 && r.bottom <= v.bottom + 1; });
  if (b) document.documentElement.style.setProperty('--bookh', Math.round(b.getBoundingClientRect().height) + 'px');
}
function render(keep) {
  bookHeight();
  const y = view.scrollTop, cur = stack[stack.length - 1];
  view.innerHTML = cur ? screens[cur.s](cur.a) : screens[tab]();
  view.scrollTop = keep ? y : cur && cur.y || 0;
  nav.innerHTML = [['home', 'home', 'Home'], ['library', 'lib', 'Library'], ['get', 'get', 'Get comics']].map(([t, i, n]) => `<button data-act="tab" data-t="${t}" class="${tab === t ? 'on' : ''}" ${tab === t ? 'aria-current="page"' : ''}><i>${ic(i)}</i>${n}</button>`).join('');
  if (typeof DL === 'object') DL.paint();
}
function push(s, a) { if (stack.length) stack[stack.length - 1].y = view.scrollTop; else push.y = view.scrollTop; stack.push({ s, a }); render(); }
function pop() { stack.pop(); render(); if (!stack.length) view.scrollTop = push.y || 0; }

/* ---- look ---- */
const isDark = () => set.theme === 'auto' ? Native.night() : set.theme === 'dark';
function look() { const d = isDark(); document.documentElement.toggleAttribute('data-dark', d); const r = !!R; Native.look(r || d, r ? '#05080F' : d ? '#121B2F' : '#E6EBF1', r); }
let tt; function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('show'), 3500); }
function open(html, name) { sheet.innerHTML = `<div class="card" role="dialog" aria-modal="true">${html}</div>`; sheet.dataset.name = name || ''; sheet.offsetWidth; sheet.classList.add('open'); }
const close = () => sheet.classList.remove('open');

function info(id) {
  const b = byId[id], s = st(id); if (!b) return;
  open(`<div class="head">${cover(b)}<div><h2>${esc(b.title)}</h2><p class="soft">${b.series !== b.title ? esc(b.series) + '<br>' : ''}${s.done ? 'Finished' : s.at ? place(b) : 'Not started'}<br>${b.ext.toUpperCase()}, ${b.size > 1048576 ? Math.round(b.size / 1048576) + ' MB' : Math.ceil(b.size / 1024) + ' KB'}</p></div></div>
  ${stars(id, s.stars || 0)}<button class="btn hot wide" data-act="read" data-id="${id}">${s.at && !s.done ? 'Continue' : s.done ? 'Read again' : 'Read'}</button>
  <div class="menu">${s.at && !s.done ? `<button data-act="restart" data-id="${id}">${ic('again')}Start from the beginning</button>` : ''}<button data-act="done" data-id="${id}">${ic(s.done ? 'again' : 'ok')}${s.done ? 'Mark as unread' : 'Mark as finished'}</button>${typeof ORDERS === 'object' ? ORDERS.button(b) : ''}<button class="bad" data-act="ask" data-id="${id}">${ic('bin')}Delete from phone</button></div>`, 'info');
  meta(id).then(m => { const box = $('#sheet .card'); if (m && box && sheet.dataset.name === 'info' && box.querySelector(`[data-id="${id}"]`)) box.querySelector('.stars').insertAdjacentHTML('beforebegin', `<div class="meta">${metaHtml(m)}</div>`); });
}
function settings() {
  open(`<h2 style="font-size:36px;margin-bottom:10px">Settings</h2>
  <div class="line">Colors<span class="seg">${[['auto', 'Like phone'], ['light', 'Light'], ['dark', 'Dark']].map(([k, t]) => `<button data-act="theme" data-t="${k}" class="${set.theme === k ? 'on' : ''}" aria-pressed="${set.theme === k}">${t}</button>`).join('')}</span></div>
  <button class="line" role="switch" aria-checked="${set.spreads !== false}" data-act="spreads"><span>Two pages side by side<small class="soft" style="display:block;font-weight:400">When the phone is sideways, or on a tablet</small></span><span class="sw"></span></button>
  <button class="line" role="switch" aria-checked="${set.everywhere}" data-act="every"><span>Find comics anywhere on the phone<small class="soft" style="display:block;font-weight:400">CBZ, CBR and CBT files</small></span><span class="sw"></span></button>
  <div class="menu"><b style="display:block;padding-top:14px">Book folders</b><p class="soft" style="font-size:14px">PDF, EPUB and ZIP files are picked up only from these, so your other documents stay out of the way.</p>
  <div class="line"><span>Comics</span><span class="soft" style="font-weight:400">Always included</span></div>
  ${set.folders.map((f, i) => `<div class="line"><span style="overflow-wrap:anywhere">${esc(f.replace('/storage/emulated/0/', ''))}</span><button class="icon" style="width:48px;display:grid" data-act="dropfolder" data-i="${i}" aria-label="Remove ${esc(f)}">${ic('x')}</button></div>`).join('')}
  <button data-act="folders">${ic('plus')}Add a folder</button><button data-act="rescan">${ic('again')}Scan again now</button><button data-act="savewhere">${ic('get')}<span style="display:flex;flex-direction:column;align-items:flex-start;min-width:0">Save downloads in<small class="soft" style="font-weight:400;overflow-wrap:anywhere;text-align:left">${esc(where(Native.saveRoot ? Native.saveRoot() : ''))}</small></span></button><button data-act="storage">${ic('box')}Storage used</button>${typeof ADS === 'object' ? ADS.button() : ''}<button data-act="debug">${ic('info')}Debug log</button></div>${typeof SYNC === 'object' ? SYNC.row() : ''}${typeof UPD === 'object' ? UPD.row() : ''}`, 'settings');
}
let at = null;
/* ---- where downloads are saved ---- */
let pickMode = 'library', afterSave = null;
/** "/storage/emulated/0/Comics" -> "Phone storage \u203a Comics" */
function where(p) {
  p = String(p || ''); const vols = (() => { try { return JSON.parse(Native.volumes()); } catch (e) { return []; } })();
  const v = vols.find(x => p === x || p.startsWith(x + '/'));
  if (!v) return p;
  const rest = p.slice(v.length).split('/').filter(Boolean);
  return [vols.indexOf(v) ? 'SD card' : 'Phone storage', ...rest].join(' \u203a ');
}
function saveTo(path) {
  const why = Native.setSaveRoot ? Native.setSaveRoot(path) : '';
  if (why) { dbg('error', `Can\u2019t save downloads in ${path}: ${why}`); return toast(why); }
  const def = Native.defaultComics ? Native.defaultComics() : '';
  set.saveRoot = path === def ? '' : path; set.saveAsked = true;
  // the library has to look there too
  if (set.saveRoot && !set.everywhere && !set.folders.some(f => path === f || path.startsWith(f + '/'))) set.folders.push(path);
  saveSet(); close(); pickMode = 'library'; dbg('library', 'Downloads now go to ' + path); toast('Downloads go to ' + where(path)); rescan();
  const f = afterSave; afterSave = null; if (f) f();
}
/** Asked once, before the first download: here, or another folder? */
function askSave(then) {
  afterSave = then;
  open(`<h2>Where should downloads go?</h2><p class="soft" style="margin:8px 0 12px">Each series gets its own folder inside this one. You can change it any time in Settings.</p>
    <div class="dbg-facts" style="margin:0 0 16px"><div><span>Saving in</span><b>${esc(where(Native.saveRoot ? Native.saveRoot() : 'Comics'))}</b></div></div>
    <button class="btn hot wide" data-act="savehere">Save here</button><button class="btn quiet wide" style="margin-top:6px" data-act="savewhere">Choose another folder</button>`, 'savewhere');
}
function folders(path) {
  const vols = JSON.parse(Native.volumes()); if (!path && vols.length === 1) path = vols[0]; at = path || null;
  const up = path && !(vols.length === 1 && path === vols[0]);
  const l = path ? JSON.parse(Native.listDirs(path)) : vols.map((v, i) => ({ name: i ? 'SD card' : 'Phone storage', path: v, books: 0 }));
  open(`<h2>${path && !vols.includes(path) ? esc(path.split('/').pop()) : pickMode === 'save' ? 'Save downloads in' : 'Choose a folder'}</h2>${pickMode === 'save' && path ? `<p class="soft" style="margin-top:4px">${esc(where(path))}</p>` : ''}<div style="margin:10px 0 14px;min-height:40vh;max-height:52vh;overflow:auto">${up ? `<button class="item" data-act="cd" data-p="${vols.includes(path) ? '' : esc(path.slice(0, path.lastIndexOf('/')))}">${ic('back')}<div><b>Up one folder</b></div></button>` : ''}${l.map(d => `<button class="item" style="min-height:56px;padding:6px 0" data-act="cd" data-p="${esc(d.path)}">${ic('folder')}<div><b>${esc(d.name)}</b>${d.books ? `<small>${d.books} book${d.books > 1 ? 's' : ''}</small>` : ''}</div>${ic('on')}</button>`).join('') || '<p class="soft">No folders inside this one.</p>'}</div>${path && (pickMode === 'save' || !vols.includes(path)) ? `<button class="btn hot wide" data-act="usefolder">${pickMode === 'save' ? 'Save downloads here' : 'Use this folder'}</button>` : '<p class="soft">Open a folder to choose it.</p>'}`, 'folders');
}
let scanning = false, again = false, lastSig = '';
const rescan = () => { if (Native.hasAccess()) { scanning = true; Native.scan(JSON.stringify(set.folders), set.everywhere); } else dbg('library', 'Can\u2019t scan: file access is off'); };

/* ---- get comics ---- */
const PICKS = [
  { t: 'Atomic-age adventure comics', d: 'Public-domain 1950s science fiction and war comics', id: 'pa-comics' },
  { t: 'Little Nemo in Slumberland', d: 'Winsor McCay\u2019s dream strips, 1905 to 1914', id: 'LittleNemo1905-1914ByWinsorMccay' }
];
const calls = {}, jobs = {}; let reqs = 0;
const http = u => new Promise((ok, no) => { const r = 'h' + ++reqs; calls[r] = { ok, no }; Native.http(r, u); });
const hex = s => [...new TextEncoder().encode(s)].map(b => b.toString(16).padStart(2, '0')).join('');
const have = n => books.some(b => b.name.toLowerCase() === n.replace(/\.\w{2,4}$/, '').toLowerCase());
function feedRow(x, i) {
  const j = x.dl && jobs[x.dl], pct = j && j.total > 0 ? Math.round(100 * j.done / j.total) : 0;
  return `<div class="src"><button class="item" data-act="feeditem" data-i="${i}">${x.img ? `<span class="cover"><img loading="lazy" alt="" src="/net/${hex(x.img)}"></span>` : ''}<div><b>${esc(x.title)}</b>${x.sub ? `<small>${esc(x.sub)}</small>` : ''}${j && j.busy ? `<div class="meter"><b style="width:${pct}%"></b></div>` : ''}${j && j.why ? `<small style="color:var(--red)">${esc(j.why)}</small>` : ''}</div>${x.dl ? `<span class="state">${j && j.busy ? (pct ? pct + '%' : '0%') : j && j.ok || have(x.file) ? ic('ok') : ic('get')}</span>` : ic('on')}</button></div>`;
}
const mb = n => n ? Math.max(1, Math.round(n / 1048576)) + ' MB' : '';
async function openPick(f) {
  const m = JSON.parse(await http('https://archive.org/metadata/' + f.pick));
  const l = (m.files || []).filter(x => /\.(cbz|cbr|pdf)$/i.test(x.name) && !/_text\.pdf$/i.test(x.name));
  const rank = n => /\.cbz$/i.test(n) ? 0 : /\.cbr$/i.test(n) ? 1 : 2, best = {};
  for (const x of l) { const k = x.name.replace(/\.\w+$/, ''); if (!best[k] || rank(x.name) < rank(best[k].name)) best[k] = x; }
  return { items: Object.values(best).sort((a, b) => natural(a.name, b.name)).map(x => ({ title: clean(x.name.split('/').pop().replace(/\.\w+$/, '')).title, sub: mb(+x.size), file: x.name.split('/').pop(), dl: `https://archive.org/download/${f.pick}/${x.name.split('/').map(encodeURIComponent).join('/')}` })) };
}
async function openFeed(url) {
  const doc = new DOMParser().parseFromString(await http(url), 'application/xml');
  if (!doc.querySelector('feed')) throw 'That address isn\u2019t an OPDS library. Look for the OPDS link in your server\u2019s settings.';
  const abs = h => new URL(h, url).href, links = e => [...e.children].filter(c => c.localName === 'link'), kid = (e, n) => [...e.children].find(c => c.localName === n)?.textContent.trim() || '';
  const ext = l => { const t = l.getAttribute('type') || '', h = l.getAttribute('href') || ''; return /epub/.test(t) ? 'epub' : /pdf/.test(t) ? 'pdf' : /cbr|rar/.test(t) ? 'cbr' : /cbz|zip/.test(t) ? 'cbz' : (h.match(/\.(cbz|cbr|cbt|pdf|epub)(\?|$)/i) || [])[1]; };
  const items = [...doc.getElementsByTagNameNS('*', 'entry')].map(e => {
    const L = links(e), title = kid(e, 'title') || 'Untitled', a = L.filter(l => /acquisition/.test(l.getAttribute('rel') || '') && ext(l)).sort((x, y) => ['cbz', 'cbr', 'cbt', 'pdf', 'epub'].indexOf(ext(x)) - ['cbz', 'cbr', 'cbt', 'pdf', 'epub'].indexOf(ext(y)))[0];
    const im = L.find(l => /thumbnail/.test(l.getAttribute('rel') || '')) || L.find(l => /image/.test(l.getAttribute('rel') || '')), au = [...e.children].find(c => c.localName === 'author'), go = L.find(l => /atom\+xml/.test(l.getAttribute('type') || ''));
    const o = { title, sub: au ? kid(au, 'name') : (kid(e, 'content').length < 80 ? kid(e, 'content') : ''), img: im && abs(im.getAttribute('href')) };
    // the Comic Scraper PC app says which series folder a comic goes in, and its real file name
    const folder = kid(e, 'folder'), file = kid(e, 'file');
    if (a) { o.dl = abs(a.getAttribute('href')); o.file = file || title + '.' + ext(a); if (folder) o.folder = folder; if (o.sub === '' && folder) o.sub = folder; } else if (go) o.go = abs(go.getAttribute('href')); else return null;
    return o;
  }).filter(Boolean);
  const nx = links(doc.documentElement).find(l => l.getAttribute('rel') === 'next');
  return { items, next: nx && abs(nx.getAttribute('href')) };
}
async function fill(f) {
  try { const r = f.pick ? await openPick(f) : await openFeed(f.next || f.url); f.items = (f.items || []).concat(r.items); f.next = r.next; f.err = null; }
  catch (e) { f.err = typeof e === 'string' ? e : 'The answer from that address couldn\u2019t be read.'; }
  if (stack.length && stack[stack.length - 1].a === f) render(true);
}
const feed = f => { push('feed', f); fill(f); };
/* plain downloads keep going with the screen off too, with the same notification */
let dlRun = { n: 0, ok: 0, bad: 0 };
function dlBg() {
  if (typeof DL === 'object') DL.paint();
  if (!Native.bgShow) return;
  const busy = Object.values(jobs).filter(j => j.busy).length;
  if (busy) { const now = Date.now(); if (now - (dlBg.at || 0) < 1000) return; dlBg.at = now; Native.bgShow(`Downloading \u00b7 ${busy} left`, `${dlRun.ok} of ${dlRun.n} done`, dlRun.ok + dlRun.bad, dlRun.n); return; }
  if (dlRun.n && !(typeof SCR === 'object' && SCR.running)) { Native.bgStop(); const msg = `${dlRun.ok} downloaded${dlRun.bad ? `, ${dlRun.bad} failed` : ''}`; if (document.visibilityState === 'hidden' && Native.tell) Native.tell('Downloads finished', msg); dlRun = { n: 0, ok: 0, bad: 0 }; }
}
function getOne(x) { if (!Object.values(jobs).some(j => j.busy)) dlRun = { n: 0, ok: 0, bad: 0 }; dlRun.n++; dlBg.at = 0; jobs[x.dl] = { busy: true, done: 0, total: 0, title: x.title, folder: x.folder || '' }; setTimeout(dlBg); if (x.folder && Native.downloadTo) Native.downloadTo(x.dl, x.dl, x.folder, x.file); else Native.download(x.dl, x.dl, x.file); }

/* ---- RAR files: opened here, stored by the phone as a plain zip so next time is instant ---- */
let wasm, src;
async function unrar(id, coverOnly, step) {
  src = src || URL.createObjectURL(new Blob([await (await fetch('/unrar-worker.js')).text()], { type: 'text/javascript' }));
  wasm = wasm || await (await fetch('/unrar.wasm')).arrayBuffer();
  const r = await fetch('/raw/' + id); if (!r.ok) throw 'This file has been moved or deleted.';
  const data = await r.arrayBuffer();
  return new Promise((ok, no) => {
    const w = new Worker(src), end = (f, v) => { w.terminate(); f(v); };
    w.onerror = () => end(no, 'This file is damaged or locked with a password.');
    w.onmessage = ({ data: m }) => { if (m.error) return end(no, m.error === 'empty' ? 'There are no pictures inside this file.' : 'This file is damaged or locked with a password.'); if (m.done) return end(ok); if (step(m) === false) end(no, 'Stopped.'); };
    w.postMessage({ data, wasm: wasm.slice(0), coverOnly }, [data]);
  });
}
const want = [], tried = new Set(); let busy = false;
async function covers() {
  if (busy || R) return; busy = true;
  while (want.length && !R) { const id = want.shift(); try { let ok; await unrar(id, true, m => { ok = Native.saveThumb(id, m.b64); }); if (ok) document.querySelectorAll(`[data-cover="${id}"]`).forEach(i => { i.hidden = false; i.src = `/thumb/${id}?1`; }); } catch {} }
  busy = false;
}
document.addEventListener('error', e => {
  const i = e.target; if (i.tagName !== 'IMG') return;
  if (i.dataset.fall) { i.src = i.dataset.fall; delete i.dataset.fall; return; }
  if (!i.closest('.pg')) i.hidden = true;
  const b = byId[i.dataset.cover]; if (live && b && /cbr|rar/.test(b.ext) && b.size < 3e8 && !tried.has(b.id)) { tried.add(b.id); want.push(b.id); covers(); }
}, true);

/* ---- a comic's details, from the ComicInfo.xml inside it (Comic Scraper saves one) ---- */
const METAS = {};
function meta(id) {
  if (!METAS[id]) METAS[id] = fetch('/meta/' + id).then(r => r.ok ? r.text() : '').then(t => {
    if (!t) return null; const d = new DOMParser().parseFromString(t, 'application/xml'), root = d.documentElement;
    if (!root || root.nodeName !== 'ComicInfo') return null;
    const o = {}; for (const c of root.children) o[c.nodeName] = c.textContent.trim(); return o;
  }).catch(() => null);
  return METAS[id];
}
function metaHtml(m) {
  if (!m) return '';
  const who = [['Writer', m.Writer], ['Art', m.Penciller || m.Artist], ['Publisher', m.Publisher], ['Year', m.Year], ['Genre', m.Genre]].filter(([, v]) => v);
  return (who.length ? `<dl class="facts">${who.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : '') + (m.Summary ? `<p class="summary" data-act="sumall">${esc(m.Summary)}</p>` : '');
}

/* ---- reader ---- */
let R = null;
const MODES = { ltr: 'Left to right', rtl: 'Right to left (manga)', scroll: 'Scroll down' };
async function read(id, order) {
  const b = byId[id]; if (!b) return; close();
  const s = st(id); if (s.done) mark(id, { done: false, p: 0 });
  const me = R = { b, i: s.p || 0, n: 0, mode: set.modes[b.series] || 'ltr', z: 1, x: 0, y: 0, bare: true, order: order || null };
  if (typeof DL === 'object') DL.paint();
  if (!set.modes[b.series]) meta(id).then(m => { if (m && /righttoleft/i.test(m.Manga || '') && R === me && me.mode === 'ltr' && !me.n) me.mode = 'rtl'; });
  reader.hidden = false; reader.className = 'bare'; reader.innerHTML = '<div id="stage"></div>'; look();
  try {
    let p = await (await fetch('/pages/' + id)).json(); if (R !== me) return;
    if (p.kind === 'rar') {
      reader.insertAdjacentHTML('beforeend', `<div class="over"><div><h2>Unpacking</h2><p class="soft">This only happens the first time you open a CBR.</p><div class="meter"><b style="width:0"></b></div><button class="btn quiet" data-act="leave" style="padding:0">Cancel</button></div></div>`);
      if (!Native.rarBegin(id)) throw 'Couldn\u2019t unpack this file. Is the phone\u2019s storage full?';
      try { await unrar(id, false, m => { if (R !== me || !Native.rarPage(id, m.name, m.b64)) return false; const w = $('.over .meter b'); if (w) w.style.width = 100 * m.n / m.total + '%'; }); }
      catch (e) { Native.rarAbort(); throw R === me && e === 'Stopped.' ? 'Couldn\u2019t unpack this file. Is the phone\u2019s storage full?' : e; }
      if (!Native.rarEnd(id)) throw 'Couldn\u2019t unpack this file.';
      p = await (await fetch('/pages/' + id)).json(); if (R !== me) return; $('.over')?.remove();
    }
    if (p.kind === 'error') throw p.why;
    if (p.kind === 'epub') await openEpub(me); else R.n = p.n;
    if (R !== me) return;
    R.i = Math.min(R.epub ? R.i : Math.floor(R.i), R.n - 1); frame(); show(true);
  } catch (e) { if (R === me) reader.innerHTML = `<div class="over"><div><h2>Can\u2019t open this one</h2><p class="soft">${esc(typeof e === 'string' ? e : 'Something in this file couldn\u2019t be read.')}</p><button class="btn hot" data-act="leave">Back</button></div></div>`; }
}
async function openEpub(me) {
  const base = `/epub/${me.b.id}/`, get = async p => new DOMParser().parseFromString(await (await fetch(base + p.split('/').map(encodeURIComponent).join('/'))).text(), 'application/xml');
  const opf = (await get('META-INF/container.xml')).getElementsByTagNameNS('*', 'rootfile')[0].getAttribute('full-path'), d = await get(opf), dir = opf.slice(0, opf.lastIndexOf('/') + 1), man = {};
  for (const i of d.getElementsByTagNameNS('*', 'item')) man[i.getAttribute('id')] = i.getAttribute('href');
  me.epub = [...d.getElementsByTagNameNS('*', 'itemref')].map(r => man[r.getAttribute('idref')]).filter(Boolean).map(h => new URL(dir + h, 'https://x' + base).pathname); me.n = me.epub.length;
  if (!me.n) throw 'This book has no chapters inside.';
}
function frame() {
  const many = R.n > 1; reader.dir = R.mode === 'rtl' && !R.epub ? 'rtl' : 'ltr';
  reader.innerHTML = `<div id="stage" dir="ltr"></div><div class="chrome t" dir="ltr"><button class="icon" data-act="leave" aria-label="Close book">${ic('back')}</button><h3>${esc(R.b.title)}</h3>${R.epub ? '' : `<button class="icon" data-act="mode" aria-label="Reading direction">${ic('way')}</button>`}</div>
  <div class="chrome b"><span class="num"></span>${many ? `<input type="range" min="0" max="${R.n - 1}" step="1" aria-label="Go to page">` : ''}</div>`;
}
const chrome = v => { R.bare = v; reader.classList.toggle('bare', v); };
/* two pages side by side when the phone is sideways (or on a tablet): the cover alone, then pairs;
   a page that turns out to be wide (a double-page spread already) stays alone */
const spreadOn = () => !!R && !R.epub && R.mode !== 'scroll' && set.spreads !== false && innerWidth > innerHeight * 1.15 && R.n > 2;
function slots() {
  const W = R.wide || (R.wide = new Set()), key = R.n + ':' + [...W].join(',');
  if (R.slotsKey === key) return R.slots;
  const out = [[0]];
  for (let i = 1; i < R.n;) { if (W.has(i) || i + 1 >= R.n || W.has(i + 1)) out.push([i++]); else { out.push([i, i + 1]); i += 2; } }
  R.slots = out; R.slotsKey = key; return out;
}
const slotOf = i => { const S = slots(), k = Math.floor(i); const f = S.findIndex(s => s.includes(k)); return f < 0 ? 0 : f; };
const atLast = () => R.sp ? slotOf(R.i) === slots().length - 1 : R.i >= R.n - 1;
const posOf = p => p.dataset.s != null ? p.dataset.s - slotOf(R.i) : p.dataset.i - R.i;
const src1 = i => `/page/${R.b.id}/${i}`;
const dirn = () => R.mode === 'rtl' ? -1 : 1;
function show(first) {
  const g = $('#stage'); if (!g) return; R.z = 1; R.x = R.y = 0;
  if (R.epub) {
    const c = Math.floor(R.i), part = first ? R.i - c : 0;
    g.innerHTML = `<iframe id="chapter" sandbox="allow-same-origin" title="Chapter ${c + 1}" src="${R.epub[c]}"></iframe>`;
    $('#chapter').onload = e => { const d = e.target.contentDocument, me = R; if (!d || !d.documentElement || !me) return; const dk = isDark();
      const y = d.createElementNS('http://www.w3.org/1999/xhtml', 'style'); y.textContent = `html{background:${dk ? '#121B2F' : '#F7F9FB'}!important}body{color:${dk ? '#DDE5F0' : '#16213A'}!important;background:none!important;font-size:19px!important;line-height:1.6!important;padding:56px 22px 90px!important;margin:0 auto!important;max-width:36em}${dk ? 'p,span,div,h1,h2,h3,li{color:inherit!important}a{color:#7DBBF0!important}' : ''}img,svg{max-width:100%!important;height:auto}`;
      d.documentElement.appendChild(y); const sc = d.scrollingElement || d.documentElement; sc.scrollTop = part * sc.scrollHeight;
      d.addEventListener('scroll', () => { if (R === me) { me.i = c + Math.min(.999, sc.scrollTop / sc.scrollHeight); keep(); } }, { passive: true });
      d.addEventListener('click', ev => { if (ev.target.closest && ev.target.closest('a')) { ev.preventDefault(); return; } const x = ev.clientX / innerWidth, bottom = sc.scrollTop + innerHeight >= sc.scrollHeight - 8;
        if (x > .3 && x < .7) return chrome(!me.bare);
        if (x >= .7) bottom ? turn(1) : sc.scrollBy({ top: innerHeight * .85, behavior: 'smooth' }); else sc.scrollTop < 8 ? turn(-1) : sc.scrollBy({ top: -innerHeight * .85, behavior: 'smooth' }); }); };
  } else if (R.mode === 'scroll') {
    g.innerHTML = '<div id="roll"></div>'; const me = R, roll = $('#roll'), im = [];
    for (let i = 0; i < R.n; i++) { const m = new Image(); m.alt = `Page ${i + 1}`; m.dataset.i = i; m.decoding = 'async'; m.onload = () => m.classList.add('ok'); im.push(m); roll.append(m); }
    im[R.i].scrollIntoView();
    const near = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting && !e.target.src) e.target.src = src1(e.target.dataset.i); }), { root: roll, rootMargin: '250% 0px' }); im.forEach(m => near.observe(m));
    let q; roll.onscroll = () => { if (q) return; q = requestAnimationFrame(() => { q = 0; if (R !== me || !roll.isConnected) return; const r = document.elementFromPoint(innerWidth / 2, innerHeight * .4); const m = r && r.dataset.i != null ? r : im.find(k => k.getBoundingClientRect().bottom > innerHeight * .4); if (m && +m.dataset.i !== R.i) { R.i = +m.dataset.i; keep(); } if (R.i === R.n - 1 && roll.scrollTop + roll.clientHeight >= roll.scrollHeight - 4 && im[R.n - 1].complete && im[R.n - 1].src) keep(true); }); };
    roll.onclick = () => chrome(!R.bare);
  } else if ((R.sp = spreadOn())) {
    const S = slots(), c = slotOf(R.i), old = {}; R.i = S[c][0];
    g.querySelectorAll('.pg').forEach(p => old[p.dataset.k || ''] = p);
    for (const k of [c - 1, c, c + 1, c + 2]) { if (k < 0 || k >= S.length) continue; const key = S[k].join('-'); let p = old[key]; delete old[key];
      if (!p) { p = document.createElement('div'); p.className = 'pg two'; p.dataset.k = key; p.innerHTML = `<div class="sp${R.mode === 'rtl' ? ' rtl' : ''}${S[k].length === 1 ? ' one' : ''}"></div>`; const box = p.firstChild;
        for (const i of S[k]) { const m = new Image(); m.alt = `Page ${i + 1}`; m.draggable = false; m.dataset.i = i;
          m.onload = () => { if (m.naturalWidth > m.naturalHeight * 1.15 && S[k].length > 1 && !R.wide.has(i)) { R.wide.add(i); show(); } };
          m.src = src1(i); box.append(m); }
        g.append(p); }
      p.dataset.i = S[k][0]; p.dataset.s = k;
      p.style.transition = ''; p.style.transform = `translateX(${(k - c) * dirn() * 100}%)`; const z = p.firstChild; z.style.transition = ''; z.style.transform = ''; }
    Object.values(old).forEach(p => p.remove());
  } else {
    const old = {}; g.querySelectorAll('.pg:not(.two)').forEach(p => old[p.dataset.i] = p); g.querySelectorAll('.pg.two').forEach(p => p.remove());
    for (const i of [R.i - 1, R.i, R.i + 1, R.i + 2]) { if (i < 0 || i >= R.n) continue; let p = old[i]; delete old[i];
      if (!p) { p = document.createElement('div'); p.className = 'pg'; p.dataset.i = i; p.innerHTML = '<div class="wait">Loading</div>'; const m = new Image(); m.alt = `Page ${i + 1}`; m.draggable = false; m.onload = () => p.querySelector('.wait')?.remove(); m.onerror = () => { p.querySelector('.wait').textContent = 'This page is damaged.'; m.hidden = true; }; m.src = src1(i); p.append(m); g.append(p); }
      p.style.transition = ''; p.style.transform = `translateX(${(i - R.i) * dirn() * 100}%)`; const m = p.querySelector('img'); m.style.transition = ''; m.style.transform = ''; }
    Object.values(old).forEach(p => p.remove());
  }
  keep();
}
function keep(end) {
  const i = R.i, last = end || !R.epub && R.mode !== 'scroll' && atLast();
  mark(R.b.id, { p: i, n: R.n, at: Date.now(), done: !!(last && R.n > 1) || !!R.fin }); if (last) R.fin = true;
  const pair = R.sp && slots()[slotOf(i)], n = $('.num');
  if (n) n.textContent = pair && pair.length > 1 ? `Pages ${pair[0] + 1}\u2013${pair[1] + 1} of ${R.n}` : `${R.epub ? 'Chapter' : 'Page'} ${Math.floor(i) + 1} of ${R.n}`;
  const r = $('.chrome input'); if (r) { r.value = Math.floor(i); r.style.setProperty('--p', 100 * Math.floor(i) / (R.n - 1) + '%'); }
}
const pages = () => [...reader.querySelectorAll('.pg')];
function slide(px, smooth) { for (const p of pages()) { p.style.transition = smooth ? 'transform .22s cubic-bezier(.2,.8,.2,1)' : ''; p.style.transform = `translateX(calc(${posOf(p) * dirn() * 100}% + ${px}px))`; } }
let anim;
function turn(d) {
  if (!R || !R.n) return;
  if ($('.over')) { if ($('.over.end') && R.fin) { if (d > 0 && R.next) return read(R.next.id, R.order); if (d < 0) { $('.over.end').remove(); return slide(0, true); } } return; } if (anim) { clearTimeout(anim); anim = 0; show(); }
  if (R.sp && !R.epub && R.mode !== 'scroll') {
    const S = slots(), t = slotOf(R.i) + d; if (t < 0) return slide(0, true); if (t >= S.length) return finish();
    R.i = S[t][0]; chrome(true); slide(0, true); const me = R; anim = setTimeout(() => { anim = 0; if (R === me) show(); }, 225); keep(); return;
  }
  const t = Math.floor(R.i) + d; if (t < 0) return slide(0, true); if (t >= R.n) return finish();
  if (R.epub) { R.i = t; return show(); }
  if (R.mode === 'scroll') return $('#roll').scrollBy({ top: d * innerHeight * .85, behavior: 'smooth' });
  R.i = t; chrome(true); slide(0, true); const me = R; anim = setTimeout(() => { anim = 0; if (R === me) show(); }, 225); keep();
}
function finish() {
  if ($('.over')) return; mark(R.b.id, { done: true }); R.fin = true; slide(0, true);
  const n = R.next = (R.order && typeof ORDERS === 'object' ? ORDERS.next(R.order, R.b) : null) || nextIn(R.b), o = R.order && typeof ORDERS === 'object' && ORDERS.list().find(x => x.id === R.order);
  reader.insertAdjacentHTML('beforeend', `<div class="over end"><div dir="ltr"><h2>The end</h2><p class="soft">What did you think of ${esc(R.b.title)}?</p>${stars(R.b.id, st(R.b.id).stars || 0)}${n ? `<div class="next">${cover(n)}<div><p class="soft">Next up${o ? ' in ' + esc(o.name) : ''}</p><b>${esc(n.title)}</b></div></div><button class="btn hot wide" data-act="read" data-id="${n.id}" ${R.order ? `data-o="${esc(R.order)}"` : ''}>Next: ${esc(n.title)}</button><p class="soft hint">Or turn the page again.</p>` : ''}<button class="btn quiet wide" data-act="leave">Back to ${tab === 'home' ? 'home' : 'library'}</button></div></div>`);
  const ov = $('.over.end'); let x0 = null;                          // swiping on the end card goes on too
  ov.addEventListener('pointerdown', e => { x0 = e.clientX; });
  ov.addEventListener('pointerup', e => { if (x0 === null) return; const dx = (e.clientX - x0) * dirn(); x0 = null; if (dx < -60 && R && R.next) read(R.next.id, R.order); else if (dx > 60) { ov.remove(); slide(0, true); } });
}
function leave() { R = null; anim = clearTimeout(anim); reader.hidden = true; reader.innerHTML = ''; flush(); look(); render(true); covers(); }

/* touch: swipe to turn, pinch or double-tap to zoom, edges turn, middle shows controls */
{
  const pt = new Map(); let g0 = null, moved = false, lastTap = 0, tapT = 0;
  const img = () => { const p = reader.querySelector(`.pg[data-i="${R.i}"]`); return p && (p.querySelector('.sp') || p.querySelector('img')); };
  const clamp = () => { const w = innerWidth, h = innerHeight; R.x = Math.min(0, Math.max(w - w * R.z, R.x)); R.y = Math.min(0, Math.max(h - h * R.z, R.y)); };
  const paint = s => { const m = img(); if (m) { m.style.transition = s ? 'transform .22s cubic-bezier(.2,.8,.2,1)' : ''; m.style.transform = `translate(${R.x}px,${R.y}px) scale(${R.z})`; } };
  const zoom = (z, cx, cy) => { z = Math.min(6, Math.max(1, z)); R.x = cx - (cx - R.x) * z / R.z; R.y = cy - (cy - R.y) * z / R.z; R.z = z; clamp(); };
  const paged = e => R && R.n && !R.epub && R.mode !== 'scroll' && e.target.closest('#stage');
  const start = () => { const p = [...pt.values()]; g0 = { x: p[0].x, y: p[0].y, ox: R.x, oy: R.y, t: performance.now(), d: p[1] && Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y), z: R.z }; };
  reader.addEventListener('pointerdown', e => { if (!paged(e)) return; if (anim) { clearTimeout(anim); anim = 0; show(); } if (!pt.size) moved = false; pt.set(e.pointerId, { x: e.clientX, y: e.clientY }); try { $('#stage').setPointerCapture(e.pointerId); } catch {} start(); });
  reader.addEventListener('pointermove', e => {
    if (!R || !pt.has(e.pointerId) || !g0) return; pt.set(e.pointerId, { x: e.clientX, y: e.clientY }); const p = [...pt.values()];
    if (p.length > 1) { moved = true; g0.two = true; const cx = (p[0].x + p[1].x) / 2, cy = (p[0].y + p[1].y) / 2, d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y); if (g0.cx != null) { R.x += cx - g0.cx; R.y += cy - g0.cy; } g0.cx = cx; g0.cy = cy; slide(0); zoom(g0.z * d / g0.d, cx, cy); return paint(); }
    const dx = p[0].x - g0.x, dy = p[0].y - g0.y; if (!moved && Math.hypot(dx, dy) < 9) return; moved = true;
    if (R.z > 1.01) { R.x = g0.ox + dx; R.y = g0.oy + dy; clamp(); paint(); } else { const d = dx * dirn(), wall = d > 0 && R.i === 0 || d < 0 && atLast(); slide(wall ? dx * .3 : dx); g0.dx = dx; }
  });
  const up = e => {
    if (!pt.delete(e.pointerId) || !R) return; if (pt.size) return start();
    const g = g0; g0 = null; if (!g) return;
    if (moved) { if (R.z <= 1.01) { if (R.z !== 1 || g.two) { R.z = 1; R.x = R.y = 0; paint(true); } const v = (g.dx || 0) / Math.max(1, performance.now() - g.t), dx = g.dx || 0; if (e.type !== 'pointercancel' && (Math.abs(dx) > innerWidth * .2 || Math.abs(v) > .35 && Math.abs(dx) > 24)) turn(dx < 0 ? dirn() : -dirn()); else slide(0, true); } return; }
    if (e.type === 'pointercancel') return;
    const x = e.clientX / innerWidth, now = performance.now();
    if (R.z === 1 && (x < .28 || x > .72)) return turn(x > .5 ? dirn() : -dirn());
    if (now - lastTap < 280) { clearTimeout(tapT); lastTap = 0; if (R.z > 1) { R.z = 1; R.x = R.y = 0; } else zoom(2.4, e.clientX, e.clientY); return paint(true); }
    lastTap = now; const me = R; tapT = setTimeout(() => { if (R === me) chrome(!R.bare); }, 285);
  };
  reader.addEventListener('pointerup', up); reader.addEventListener('pointercancel', up);
}
addEventListener('resize', () => { if (R && R.n && !R.epub && R.mode !== 'scroll' && !$('.over') && spreadOn() !== !!R.sp) show(); });
addEventListener('keydown', e => { if (e.key === 'Escape') LB.back(); if (!R || e.target.type === 'range') return; if (e.key === 'ArrowRight') turn(dirn()); if (e.key === 'ArrowLeft') turn(-dirn()); });
reader.addEventListener('input', e => { if (e.target.type !== 'range') return; const i = +e.target.value; e.target.style.setProperty('--p', 100 * i / (R.n - 1) + '%'); $('.num').textContent = `${R.epub ? 'Chapter' : 'Page'} ${i + 1} of ${R.n}`; });
reader.addEventListener('change', e => { if (e.target.type !== 'range') return; R.i = +e.target.value; R.fin = false; show(); });

/* ---- taps ---- */
const act = {
  tab: d => { stack = []; tab = d.t; render(); }, back: pop, settings, access: () => Native.askAccess(), folders: () => { pickMode = 'library'; folders(); }, cd: d => folders(d.p), info: d => info(d.id), read: d => read(d.id, d.o), leave, series: d => push('series', d.k),
  filter: d => { filter = d.f; render(true); }, unread: () => { tab = 'library'; filter = 'new'; render(); }, group: () => { set.group = set.group === 'series' ? 'all' : 'series'; saveSet(); render(true); },
  rate: (d, el) => { const n = +d.n, v = st(d.id).stars === n ? 0 : n; mark(d.id, { stars: v }); const box = el.closest('.stars'); box.outerHTML = stars(d.id, v).replace('"stars"', '"stars pop"'); if (!R) render(true); },
  restart: d => { mark(d.id, { p: 0 }); read(d.id); }, done: d => { const s = st(d.id); mark(d.id, s.done ? { done: false, p: 0, at: 0 } : { done: true, at: s.at || Date.now() }); close(); render(true); },
  ask: d => open(`<h2>Delete ${esc(byId[d.id].title)}?</h2><p class="soft" style="margin:10px 0 18px">The file will be removed from your phone for good. Your rating is kept.</p><div class="btns"><button class="btn" data-act="del" data-id="${d.id}">Delete</button><button class="btn quiet" data-act="info" data-id="${d.id}">Keep it</button></div>`),
  del: d => { close(); if (Native.remove(d.id)) { set.list = set.list.filter(b => b.id !== d.id); saveSet(); shelve(set.list); toast('Deleted'); render(true); } else toast('Couldn\u2019t delete that file.'); },
  theme: d => { set.theme = d.t; saveSet(); look(); settings(); },
  spreads: () => { set.spreads = set.spreads === false; saveSet(); settings(); },
  storage: () => { close(); push('storage', {}); },
  sumall: (d, el) => el.classList.toggle('all'),
  sermenu: d => { const l = series[d.k]; if (!l) return; const all = l.every(b => st(b.id).done);
    open(`<h2>${esc(d.k)}</h2><p class="soft" style="margin:6px 0 10px">${l.length} books, ${l.filter(b => st(b.id).done).length} read</p><div class="menu">${all ? '' : `<button data-act="serall" data-k="${esc(d.k)}" data-v="1">${ic('ok')}Mark all as read</button>`}${l.some(b => st(b.id).done || st(b.id).at) ? `<button data-act="serall" data-k="${esc(d.k)}" data-v="0">${ic('again')}Mark all as unread</button>` : ''}${typeof ORDERS === 'object' ? `<button data-act="serorder" data-k="${esc(d.k)}">${ic('list')}Make a reading order from this series</button>` : ''}</div>`, 'series'); },
  serall: d => { const l = series[d.k] || [], v = d.v === '1'; for (const b of l) mark(b.id, v ? { done: true, at: st(b.id).at || Date.now() } : { done: false, p: 0, at: 0 }); flush(); close(); toast(v ? `Marked ${l.length} as read` : `Marked ${l.length} as unread`); render(true); },
  serorder: d => { const l = series[d.k] || []; close(); act.ordnew(); setTimeout(() => { const f = $('#ordform'); if (f) { f.n.value = d.k; f.dataset.keys = JSON.stringify(l.map(ORDERS.keyOf)); } }, 30); }, every: () => { set.everywhere = !set.everywhere; saveSet(); settings(); rescan(); },
  dropfolder: d => { set.folders.splice(+d.i, 1); saveSet(); settings(); rescan(); }, usefolder: () => { if (pickMode === 'save') return saveTo(at); if (!set.folders.includes(at)) set.folders.push(at); saveSet(); close(); toast('Folder added'); rescan(); },
  savewhere: () => { pickMode = 'save'; const r = Native.saveRoot ? Native.saveRoot() : ''; folders(r.slice(0, r.lastIndexOf('/')) || undefined); },
  savehere: () => { set.saveAsked = true; saveSet(); close(); const f = afterSave; afterSave = null; if (f) f(); }, rescan: () => { close(); toast('Scanning'); rescan(); },
  mode: () => open(`<h2 style="margin-bottom:8px">Reading direction</h2><p class="soft">Remembered for ${esc(R.b.series)}.</p><div class="menu">${Object.entries(MODES).map(([k, t]) => `<button data-act="setmode" data-m="${k}" aria-pressed="${R.mode === k}"><span style="flex:1">${t}</span>${R.mode === k ? ic('ok') : ''}</button>`).join('')}</div>`),
  setmode: d => { R.mode = set.modes[R.b.series] = d.m; saveSet(); close(); frame(); show(); },
  site: d => Native.browse(d.u), pick: d => feed({ title: PICKS[d.i].t, pick: PICKS[d.i].id }), cat: d => feed({ title: catalogs[d.i].name, url: catalogs[d.i].url, cat: +d.i }),
  addcat: () => open(`<h2>Connect a library</h2><p class="soft" style="margin-top:8px">Paste the OPDS address from your server\u2019s settings.</p><form id="cat"><label class="field">Address<input name="url" type="url" inputmode="url" placeholder="http://192.168.1.20:25600/opds/v1.2/catalog" required></label><label class="field">Name<input name="name" placeholder="Home server"></label><label class="field">User name, if it has one<input name="user" autocomplete="off" autocapitalize="off"></label><label class="field">Password<input name="pass" type="password" autocomplete="off"></label><button class="btn hot wide" style="margin-top:20px">Connect</button></form>`),
  dropcat: () => { catalogs.splice(stack[0].a.cat, 1); Native.save('catalogs', JSON.stringify(catalogs)); stack = []; render(); toast('Library removed'); },
  retry: () => { const f = stack[stack.length - 1].a; f.err = null; render(); fill(f); }, more: () => fill(stack[stack.length - 1].a),
  feeditem: d => { const f = stack[stack.length - 1].a, x = f.items[d.i]; if (x.go) return feed({ title: x.title, url: x.go }); const j = jobs[x.dl]; if (j && j.busy) return; if (have(x.file)) return toast('Already in your library'); if (!set.saveAsked) return askSave(() => act.feeditem(d)); getOne(x); render(true); },
  feedall: () => { if (!set.saveAsked) return askSave(() => act.feedall()); const f = stack[stack.length - 1].a; let n = 0; for (const x of f.items) if (x.dl && !have(x.file) && !(jobs[x.dl] && (jobs[x.dl].busy || jobs[x.dl].ok))) { getOne(x); n++; } toast(`Downloading ${n}`); render(true); }
};
/* bottom sheets close when you swipe them down, or swipe on the dimmed part around them */
(() => {
  let y0 = null, dy = 0, t0 = 0, card = null, back = false;
  sheet.addEventListener('touchstart', e => {
    y0 = null; if (!sheet.classList.contains('open') || e.touches.length > 1) return;
    card = sheet.querySelector('.card'); back = !card || !card.contains(e.target);
    if (!back && card.scrollTop > 0) return;                  // let the card scroll back up first
    y0 = e.touches[0].clientY; dy = 0; t0 = Date.now();
  }, { passive: true });
  sheet.addEventListener('touchmove', e => {
    if (y0 == null) return;
    dy = e.touches[0].clientY - y0;
    if (back) { if (e.cancelable) e.preventDefault(); if (Math.abs(dy) > 12) { y0 = null; close(); } return; }
    if (dy < 0 && card.style.transform === '') { y0 = null; return; }   // scrolling the card's content
    if (e.cancelable) e.preventDefault();
    card.style.transition = 'none'; card.style.transform = `translateY(${Math.max(0, dy)}px)`;
  }, { passive: false });
  const end = () => {
    if (y0 == null || back) { y0 = null; return; }
    y0 = null; card.style.transition = '';
    if (dy > 110 || (dy > 40 && Date.now() - t0 < 300)) { card.style.transform = 'translateY(100%)'; close(); }
    else card.style.transform = '';
  };
  sheet.addEventListener('touchend', end); sheet.addEventListener('touchcancel', end);
})();
document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (el) return act[el.dataset.act](el.dataset, el); if (e.target === sheet) close(); });
document.addEventListener('submit', e => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.target)); let u; try { u = new URL(v.url.trim()); } catch { return toast('That address doesn\u2019t look right.'); } catalogs.push({ url: u.href, name: v.name.trim() || u.hostname, user: v.user.trim(), pass: v.pass }); Native.save('catalogs', JSON.stringify(catalogs)); close(); render(); act.cat({ i: catalogs.length - 1 }); });
document.addEventListener('input', e => { if (e.target.id === 'q') { query = e.target.value; $('#found').innerHTML = found(); } });
document.addEventListener('change', e => { if (e.target.id === 'sort') { set.sort = e.target.value; saveSet(); $('#found').innerHTML = found(); } });

/* ---- messages from the phone ---- */
window.LB = {
  flush, back() { if (sheet.classList.contains('open')) { close(); return true; } if (R) { leave(); return true; } if (stack.length) { pop(); return true; } if (tab !== 'home') { tab = 'home'; render(); return true; } return false; },
  on(n, d) {
    if (n === 'scan') {
      scanning = false;
      const sig = d.map(b => b.id + b.dir).join('|'), same = sig === lastSig; lastSig = sig;
      const was = books.length; scanned = live = true; shelve(d); set.list = d;
      if (!same) { saveSet(); if (!R) render(true); if (was && d.length !== was) dbg('library', `Library updated by itself: ${d.length - was > 0 ? '+' : ''}${d.length - was} books (${d.length} now)`); }
      if (again) { again = false; setTimeout(rescan, 300); }
    }
    // a book was added, renamed or deleted in a library folder (Watch.java): rescan, at most one at a time
    if (n === 'changed') { if (scanning) again = true; else rescan(); }
    if (n === 'access') { render(); rescan(); } if (n === 'night') look(); if (n === 'key') turn(d);
    if (n === 'http') { const c = calls[d.req]; delete calls[d.req]; if (c) d.ok ? c.ok(d.text) : c.no(d.text); }
    const j = jobs[d && d.req], here = () => { const c = stack[stack.length - 1]; if (!R && c && c.s === 'feed') render(true); };
    if (n === 'progress' && j) { j.done = d.done; j.total = d.total; here(); dlBg(); }
    if (n === 'downloaded') { dbg('save', 'Downloaded ' + (d.file || '') + (j && j.folder ? ' into Comics/' + j.folder : '')); if (j) { j.busy = false; j.ok = true; j.at = Date.now(); dlRun.ok++; dlBg.at = 0; dlBg(); if (dlRun.n < 2) toast('Added to your library'); } if (!Object.values(jobs).some(x => x.busy) || dlRun.ok % 10 === 0) rescan(); here(); }
    if (n === 'failed') dbg('error', `Download failed (${j && j.title || d.req}): ${d.why}`);
    if (n === 'failed' && j) { j.busy = false; j.why = d.why; j.at = Date.now(); dlRun.bad++; dlBg.at = 0; dlBg(); here(); }
  }
};
look();
if (set.saveRoot && Native.setSaveRoot) { const why = Native.setSaveRoot(set.saveRoot); if (why) { dbg('error', `Saved download folder ${set.saveRoot} can\u2019t be used (${why}); using ${Native.saveRoot()}`); } }
if (set.list.length && Native.hasAccess()) { shelve(set.list); scanned = true; } // show the shelf at once, then check for changes
render(); rescan();
