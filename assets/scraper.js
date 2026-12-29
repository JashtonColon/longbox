'use strict';
/* ---- Comic Scraper: find a series on Batcave, MangaDex or WeebCentral and download it into
   Comics/<series> as .cbz files, which then show up in the library.
   Batcave (and WeebCentral, if it asks) are read in the phone's hidden site browser: Native.siteGo
   loads a page there, Native.siteRun runs one of the small page scripts below in it, and the answer
   comes back as text only (LB.on 'site'). Plain requests go through Native.fetchText, and the phone
   downloads page images and writes each comic with Native.grab. Nothing here loads a site itself.
   Ported from the Comic Scraper app's Python engine (scraper.py, readinglist.py, mangadex.py,
   weebcentral.py), so it reads the sites the same way. ---- */

const SCR = {
  q: '', sites: Object.assign({ Batcave: true, MangaDex: true, WeebCentral: true }, set.scrSites || {}),
  results: null, searching: false, problems: [], queue: [], running: false, stop: false, note: '', cur: null,
  log: [],          // finished this session (saved or failed), newest last, for the Downloads screen
  verify: []        // saved since the last library scan: checked to be in the library after it
};
const SITES = ['Batcave', 'MangaDex', 'WeebCentral'];
/* the page's own timers slow to a crawl with the screen off, so waits also ask the phone (Native.later) */
const LATER = {}; let lreq = 0;
const sleep = ms => new Promise(r => {
  const t = setTimeout(done, ms), id = 'l' + ++lreq;
  function done() { clearTimeout(t); delete LATER[id]; r(); }
  if (window.Native && Native.later && ms >= 50) { LATER[id] = done; Native.later(id, ms); }
});
const errText = e => (e && e.message) || String(e || 'Something went wrong.');

/* ---- answers from the phone ---- */
const SW = {}; let sreq = 0;
function ask(fire, ms, onTimeout) {
  return new Promise((ok, no) => {
    const r = 'r' + ++sreq;
    const t = setTimeout(() => { delete SW[r]; if (onTimeout) onTimeout(r); no(new Error('timeout')); }, ms);
    SW[r] = { ok: v => { clearTimeout(t); delete SW[r]; ok(v); }, no: e => { clearTimeout(t); delete SW[r]; no(e); } };
    fire(r);
  });
}
async function text(url, browser, referer) {
  const d = await ask(r => Native.fetchText(r, url, !!browser, referer || ''), 60000);
  if (!d.ok) { const e = new Error(d.code ? `The site answered with error ${d.code}.` : d.text); e.code = d.code; throw e; }
  return d.text;
}
const json = async url => JSON.parse(await text(url, false));

/* ---- the site browser ---- */
const FN = /^\s*(async\s+)?(function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/;
async function sEval(js, arg, ms = 15000) {
  js = String(js);
  const expr = FN.test(js) ? `(${js})(${JSON.stringify(arg === undefined ? null : arg)})` : `(${js})`;
  const r = JSON.parse(await ask(id => Native.siteRun(id, expr), ms, id => Native.siteForget(id)));
  if (!r.ok) throw new Error(r.e || 'The page script failed.');
  return r.v;
}
let siteQ = Promise.resolve();
/** The site browser shows one page at a time, so its jobs wait their turn. */
const withSite = fn => { const p = siteQ.then(fn, fn); siteQ = p.catch(() => {}); return p; };
let shown = false;
function showSite(on) { if (shown !== on) { shown = on; Native.siteShow(on); } }
async function sGo(url, ms = 60000) {
  const tag = 't' + Math.random().toString(36).slice(2);
  let here = '';
  try { here = await sEval(`(window.__lb='${tag}', location.href)`, null, 3000); } catch (e) { /* page still loading */ }
  dbg('site', 'Opening ' + url);
  Native.siteGo(url);
  if (here && here.split('#')[0] === url.split('#')[0]) { await sleep(900); return; }   // only the #part changes
  for (const end = Date.now() + ms; Date.now() < end;) {
    await sleep(300);
    try { const [t, rs, href] = await sEval("[window.__lb||'', document.readyState, location.href]", null, 3000); if (t !== tag && rs !== 'loading' && href !== 'about:blank') return; }
    catch (e) { /* still loading */ }
  }
  dbg('error', 'The page didn\u2019t load: ' + url);
  throw new Error('The page didn\u2019t load.');
}
/** Wait for `js` to be true on the page. If it isn't after 12 seconds it's almost always a
    "verify you are human" check, so the site browser comes to the front until it's done. */
async function sUntil(js, ms = 45000) {
  const check = async () => { try { return !!(await sEval(js, null, 5000)); } catch (e) { return false; } };
  for (const end = Date.now() + 12000; Date.now() < end;) { if (await check()) return; await sleep(400); }
  note('The site wants a \u201cverify you are human\u201d check. Tap it in the page that opened.'); showSite(true);
  const t0 = Date.now(); dbg('site', 'Not ready after 12 s: showing the page for a \u201cverify you are human\u201d check');
  try {
    for (const end = Date.now() + Math.max(ms, 120000); Date.now() < end;) { if (await check()) { note(''); dbg('site', `Page ready after the check (${Math.round((Date.now() - t0) / 1000)} s)`); return; } await sleep(500); }
    dbg('error', 'The page never finished loading (waited ' + Math.round((Date.now() - t0) / 1000) + ' s after showing it)');
    throw new Error('The page never finished loading.');
  } finally { showSite(false); }
}

/* ---- page scripts: each runs inside a site's page and must not use anything from this file ---- */
const BC = {
  done: () => { const t = document.body ? document.body.innerText : ''; return /query found|no results|nothing (was )?found|did not (return|find)|unfortunately/i.test(t); },
  total: () => { const m = (document.body ? document.body.innerText : '').match(/query found\s+(\d+)\s+answer/i); return m ? Number(m[1]) : null; },
  results: () => {
    // the results come after the "Your query found N answers" line; anything before is sidebar
    const marker = [...document.querySelectorAll('div, p, span, h1, h2, h3, h4')].filter(e => /query found/i.test(e.textContent || '')).sort((a, b) => a.textContent.length - b.textContent.length)[0];
    const sidebar = el => { for (let p = el, i = 0; p && i < 6; p = p.parentElement, i++) { if (p.tagName === 'ASIDE' || /(^|[\s_-])(side|sidebar)([\s_-]|$)/i.test(p.className || '')) return true; } return false; };
    const isSeries = a => /\/\d+-[^\/]+\.html(#.*)?$/.test(a.getAttribute('href') || '') && !a.href.includes('/reader/');
    const txt = document.body ? document.body.innerText : '';
    if (!marker && /unfortunately|no results|nothing (was )?found|did not (return|find)/i.test(txt)) return [];
    if (marker && /found\s+0\s+answer/i.test(marker.textContent)) return [];
    const byUrl = new Map();
    for (const a of document.querySelectorAll('a[href]')) {
      if (!isSeries(a) || sidebar(a)) continue;
      if (marker && !(marker.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      const url = a.href.split('#')[0], t = a.textContent.replace(/\s+/g, ' ').trim();
      if (!byUrl.has(url)) byUrl.set(url, { a, title: '' });
      if (t && !/^read$/i.test(t) && t.length > byUrl.get(url).title.length) byUrl.set(url, { a, title: t });
    }
    const out = [];
    for (const [url, { a, title }] of byUrl) {
      if (!title) continue;
      let year = null;
      const m = title.match(/^(.+?)\s*\((\d{4})(\s*-\s*(\d{4})?)?\)$/);
      if (m) year = Number(m[2]);
      else {
        let card = a;
        for (let i = 0; i < 6 && card.parentElement; i++) { card = card.parentElement; if (/last issue|read/i.test(card.innerText || '') && card.innerText.length > title.length + 10) break; }
        const y = (card.innerText || '').replace(title, ' ').match(/\b(19[3-9]\d|20[0-4]\d)\b/);
        if (y) year = Number(y[1]);
      }
      out.push({ title: year && !m ? title + ' (' + year + ')' : title, year, url });
    }
    // "Query results 1 - 1": the real results come first and there are exactly that many;
    // what follows is Batcave's "popular"/"related" filler
    const range = marker && marker.textContent.match(/results\s+(\d+)\s*[-\u2013\u2014]\s*(\d+)/i);
    const total = marker && marker.textContent.match(/found\s+(\d+)\s+answer/i);
    let limit = null;
    if (range) limit = Number(range[2]) - Number(range[1]) + 1; else if (total) limit = Math.min(Number(total[1]), 10);
    return limit !== null && limit >= 0 ? out.slice(0, limit) : out;
  },
  meta: () => {
    // "Publisher: DC Comics", "Writer: Geoff Johns"... in whatever list the page uses, plus its description
    const txt = el => (el && el.textContent || '').replace(/\s+/g, ' ').trim(), out = {};
    const want = { publisher: /^publisher/i, writer: /^(writers?|authors?|script|story)\b/i, artist: /^(artists?|pencil(l)?ers?|pencils|art|illustrat\w*)\b/i, year: /^(year|released?|published|date|start)/i, genre: /^(genres?|tags?|categor\w*)\b/i };
    for (const el of document.querySelectorAll('li, tr, dt, dd, p, div, span')) {
      if (el.children.length > 8) continue;
      const t = txt(el); if (!t || t.length > 240) continue;
      const m = t.match(/^([A-Za-z ()/]{3,24}?)\s*:\s*(.+)$/); if (!m) continue;
      for (const [k, re] of Object.entries(want)) if (!out[k] && re.test(m[1].trim())) out[k] = m[2].trim().slice(0, 200);
    }
    const ps = [...document.querySelectorAll('[class*="desc"], [class*="summary"], [itemprop="description"], article p, .content p')].map(txt).filter(t => t.length > 80 && t.length < 3000 && !/reader|chapter/i.test(t.slice(0, 20)));
    const og = document.querySelector('meta[property="og:description"], meta[name="description"]');
    out.summary = ps.sort((a, b) => b.length - a.length)[0] || (og && og.content || '').trim();
    return out;
  },
  hasLinks: () => !!document.querySelector('a[href*="/reader/"]'),
  links: () => [...document.querySelectorAll('a[href*="/reader/"]')].map(a => [a.textContent.replace(/\s+/g, ' ').trim(), a.href]).filter(([t]) => t && !/^(start|continue|read)\b/i.test(t)),
  someLinks: () => [...document.querySelectorAll('a[href*="/reader/"]')].some(a => { const t = a.textContent.replace(/\s+/g, ' ').trim(); return t && !/^(start|continue|read)\b/i.test(t); }),
  chapters: () => { const tab = [...document.querySelectorAll('a, button, li, div, span')].find(e => /^chapters\s*(\(\d+\))?$/i.test((e.textContent || '').trim())); if (tab) tab.click(); return !!tab; },
  next: () => {
    const el = [...document.querySelectorAll('a, button, span, li')].find(e => /^(forward|next|\u203a|\u00bb|>)$/i.test(e.textContent.trim()) && !/disabled/i.test(e.className) && e.getAttribute('aria-disabled') !== 'true' && !e.hasAttribute('disabled'));
    if (!el) return false; el.click(); return true;
  },
  title: () => { const h = document.querySelector('h1'); return h ? h.textContent.replace(/\s+/g, ' ').trim() : document.title.replace(/^read\s+/i, '').replace(/\s*comics? online.*$/i, '').trim(); },
  readerLinks: sid => {
    const issues = [...document.querySelectorAll(`a[href*="/reader/${sid}/"]`)].map(a => [a.textContent.replace(/\s+/g, ' ').trim(), a.href]).filter(([t]) => /#\s*\d|issue/i.test(t));
    const series = [...document.querySelectorAll('a[href]')].map(a => a.href).find(h => new RegExp(`/${sid}-[^/]+\\.html`).test(h));
    return { issues, series: series ? series.split('#')[0] : null };
  },
  ready: () => !!document.querySelector('.reader__item-wrap, img.reader__item'),
  collect: () => {
    const wraps = [...document.querySelectorAll('.reader__item-wrap')], active = document.querySelector('.reader__item-wrap.active');
    return { total: wraps.length, active: active ? active.dataset.page : null, pages: wraps.map(w => {
      const img = w.querySelector('img'), raw = img ? (img.getAttribute('src') || img.dataset.src || '') : '';
      let src = img && img.currentSrc ? img.currentSrc : (raw ? new URL(raw, location.href).href : '');
      if (src === location.href) src = '';
      return [parseInt(w.dataset.page), src];
    }) };
  },
  sourceUrls: (r) => {
    // r, from the site rules: the text in a page picture's address, and the links to ignore
    r = r || { image: 'batcave', ignore: 'android-chrome|apple-touch|favicon|/logo|/icons?/|/static/' };
    // Batcave: the page's code lists placeholder pictures, and the reader's own scripts swap in the real
    // ones (window.__DATA__.images). Use that list once it's been swapped; never the one in the code.
    const D = window.__DATA__, inline = [...document.scripts].map(s => s.textContent).find(t => t.includes('__DATA__')) || '';
    if (D && Array.isArray(D.images)) {
      const base = u => String(u).split('?')[0].split('/').pop();
      const live = D.images.map(String).filter(u => /^https?:/.test(u));
      return live.length && !live.some(u => inline.includes(base(u))) ? live : null;   // null: turn the pages instead
    }
    const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const html = document.documentElement.innerHTML.replace(/\\\//g, '/').replace(/&amp;/g, '&');
    const re = new RegExp(`https?:\\/\\/[^"'\\s<>()]*${esc(r.image)}[^"'\\s<>()]*?\\.(?:jpe?g|png|webp|avif|gif)(?:\\?[^"'\\s<>()]*)?`, 'gi'), skip = new RegExp(r.ignore, 'i'), out = [];
    // the site's own icons and logos are in the code too: only the pages count
    for (const m of html.matchAll(re)) if (!out.includes(m[0]) && !skip.test(m[0])) out.push(m[0]);
    return out;
  },
  turn: async prev => {
    // next page: the arrow key first, then a tap on the right side of the reader
    const now = () => { const a = document.querySelector('.reader__item-wrap.active'); return a ? a.dataset.page : null; };
    const moved = async () => { for (let i = 0; i < 15; i++) { if (now() !== prev) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const init = { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39, which: 39, bubbles: true };
    const t = document.activeElement || document.body;          // one press; it bubbles up to the page like a real one
    t.dispatchEvent(new KeyboardEvent('keydown', init)); t.dispatchEvent(new KeyboardEvent('keyup', init));
    if (await moved()) return true;
    const x = innerWidth * 0.85, y = innerHeight * 0.5, el = document.elementFromPoint(x, y);
    if (el) {
      const o = { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window };
      for (const ty of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) el.dispatchEvent(new (ty.startsWith('pointer') ? PointerEvent : MouseEvent)(ty, o));
      el.click();
    }
    return moved();
  }
};
const WC_READY = () => !!document.querySelector('a[href*="/series/"]');
const FETCH_TEXT = async u => { const r = await fetch(u, { credentials: 'include' }); if (!r.ok) throw new Error('error ' + r.status); return r.text(); };

/* ---- Batcave: issue names ---- */
/* Marvel's "#24.NOW" and "#8.INH" are plain #24 and #8 with a banner (".1" and ".MU" are other comics) */
const normNum = n => { n = String(n).toLowerCase().replace(/,/g, '').trim().replace(/^#/, '').replace(/^(\d+)\.(now|inh)$/, '$1'); if (['1m', 'one million', '1000000'].includes(n)) return '1000000'; return /^\d+$/.test(n) ? String(parseInt(n, 10)) : n; };
const fullYear = t => String(+t >= 30 ? 1900 + +t : 2000 + +t);
function bcKey(title) {          // 'X (1938) Issue #892' -> [false, '892'], 'X _Annual 5' -> [true, '5']
  let m = title.match(/annual\s*#?\s*('\d\d\b|\d+)/i);
  if (m) return [true, m[1].startsWith("'") ? fullYear(m[1].slice(1)) : normNum(m[1])];
  const annualSeries = /annual/i.test(title);
  m = title.match(/\b(?:issue\s*#?|#)\s*(\d+\.(?:now|inh))\b/i) || title.match(/\bissue\s*#?\s*(-?[0-9][0-9.,/]*[a-zA-Z]?|[0-9]*[a-zA-Z]+[0-9]*)/i) || title.match(/#\s*(-?[0-9][0-9.,/]*[a-zA-Z]?)/);
  return m ? [annualSeries, normNum(m[1])] : [annualSeries, '1'];
}
const PART = /\s*\(\s*part\s*(\d+)\s*\)/i;
const TRADE = /\b(tpb|hc|hardcover|trade paperback|omnibus|compendium|deluxe|absolute|library edition|complete collection|collection|vol(?:ume)?\.?\s*\d+|book\s+\d+)\b/i;
const TRADE_NUM = /\b(tpb|hc|hardcover|omnibus|compendium|vol(?:ume)?\.?|book|collection)\s*#?\s*(\d+)\b/i;
const tradeNo = s => { const m = String(s).match(TRADE_NUM); return m ? +m[2] : null; };
const tidyTrade = s => s.trim().replace(/^_+/, '').trim().replace(new RegExp(TRADE_NUM.source, 'gi'), (all, w, n) => all.slice(0, all.length - n.length) + n.padStart(2, '0'));
const fileSafe = s => String(s).replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 110) || 'Comic';

/** Batcave's list for a series -> what can be downloaded, in reading order: issues by number,
    annuals, trades (TPBs, HCs, omnibuses; their "(Part N)" pieces joined into one) and specials. */
function bcItems(links, name) {
  const entries = links.map(([title, href]) => { const [annual, num] = bcKey(title), p = title.match(PART);
    return { title, href, annual, num, part: p ? +p[1] : 0, explicit: /annual\s*#?\s*'?\d|\bissue\s*#?\s*-?\w|#\s*-?\d/i.test(title) }; });
  let common = '';
  if (entries.length > 1) { common = entries.map(e => e.title).reduce((a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return a.slice(0, i); }); common = common.includes(' ') ? common.slice(0, common.lastIndexOf(' ') + 1) : ''; }
  const short = t => { let rest = common && t.startsWith(common) ? t.slice(common.length).trim() : t;
    if (rest === t && /^.+?\(\d{4}[^)]*\)/.test(t)) rest = t.split(')').slice(1).join(')').trim();
    return rest.replace(PART, '').trim() || t.replace(PART, '').trim() || t; };
  const group = (list, key) => { const g = new Map(); for (const e of list) { const k = key(e); if (!g.has(k)) g.set(k, []); g.get(k).push(e); }
    return [...g].map(([k, es]) => [k, es.sort((a, b) => a.part - b.part).map(e => e.href)]); };
  const numKey = (a, b) => { const x = /^\d/.test(a), y = /^\d/.test(b); return x !== y ? (x ? -1 : 1) : natural(a, b); };
  const out = [], seen = new Set(), N = fileSafe(name);
  const add = (kind, label, file, hrefs, extra) => { file = fileSafe(file); if (seen.has(file.toLowerCase())) file += ' (' + hrefs[0].split('/').filter(Boolean).pop() + ')'; seen.add(file.toLowerCase()); out.push(Object.assign({ kind, label, file, hrefs }, extra)); };
  for (const [n, h] of group(entries.filter(e => e.explicit && !e.annual), e => e.num).sort((a, b) => numKey(a[0], b[0])))
    add('issue', '#' + n, `${N} #${/^\d+$/.test(n) ? n.padStart(3, '0') : n}`, h, { num: parseFloat(n) });
  for (const [n, h] of group(entries.filter(e => e.explicit && e.annual), e => e.num).sort((a, b) => numKey(a[0], b[0])))
    add('annual', 'Annual #' + n, `${N} Annual #${/^\d+$/.test(n) ? n.padStart(2, '0') : n}`, h, { num: parseFloat(n) });
  const named = group(entries.filter(e => !e.explicit), e => short(e.title));
  for (const [rest, h] of named.filter(([r]) => TRADE.test(r)).sort((a, b) => natural(tidyTrade(a[0]), tidyTrade(b[0]))))
    add('trade', tidyTrade(rest), `${N} - ${tidyTrade(rest)}`, h, { num: tradeNo(rest) });
  for (const [rest, h] of named.filter(([r]) => !TRADE.test(r)).sort((a, b) => natural(a[0], b[0])))
    add('other', rest.replace(/^_+/, '').trim(), `${N} - ${rest.replace(/^_+/, '').trim()}`, h, { num: null });
  return out;
}

/* ---- MangaDex (its public API) ---- */
let BCU = 'https://batcave.biz';            // the addresses come from the site rules (rules.js)
let MD = 'https://api.mangadex.org'; const MD_RATINGS = ['safe', 'suggestive', 'erotica'];
const qs = o => Object.entries(o).flatMap(([k, v]) => [].concat(v).map(x => encodeURIComponent(k) + '=' + encodeURIComponent(x))).join('&');
const mdTitle = a => (a.title || {}).en || ((a.altTitles || []).find(t => t.en) || {}).en || Object.values(a.title || {})[0] || 'Untitled';
const chNum = c => { const n = parseFloat(c.chapter); return c.chapter != null && !isNaN(n) ? n : null; };
let mdLast = 0;
async function mdGet(path, params, gap = 250) {
  const wait = mdLast + gap - Date.now(); if (wait > 0) await sleep(wait); mdLast = Date.now();
  return json(MD + path + (params ? '?' + qs(params) : ''));
}
async function mdSearch(q) {
  const d = await mdGet('/manga', { title: q, limit: 25, 'contentRating[]': MD_RATINGS, 'order[relevance]': 'desc', 'availableTranslatedLanguage[]': 'en' });
  return (d.data || []).map(m => { const a = m.attributes || {};
    return { src: 'MangaDex', title: mdTitle(a), year: a.year || '', info: [(a.status || '').replace(/^./, c => c.toUpperCase()), a.lastChapter ? 'last ch. ' + a.lastChapter : ''].filter(Boolean).join(', ') || 'Manga', id: m.id }; });
}
async function mdChapters(mangaId, lang, prefer) {
  const all = [];
  for (let offset = 0; offset < 10000;) {
    const d = await mdGet(`/manga/${mangaId}/feed`, { 'translatedLanguage[]': lang, 'contentRating[]': MD_RATINGS, 'includes[]': 'scanlation_group', 'order[volume]': 'asc', 'order[chapter]': 'asc', includeExternalUrl: 0, includeEmptyPages: 0, includeFuturePublishAt: 0, limit: 500, offset });
    for (const c of d.data || []) { const a = c.attributes || {}; if (a.externalUrl || !a.pages) continue;
      all.push({ id: c.id, chapter: a.chapter, title: a.title || '', pages: a.pages, groups: (c.relationships || []).filter(r => r.type === 'scanlation_group').map(r => r.id) }); }
    offset += (d.data || []).length;
    if (!(d.data || []).length || offset >= (d.total || 0)) break;
  }
  // the same chapter from several groups: keep the group you linked, else the busiest group, else the most pages
  const use = {}; for (const c of all) for (const g of c.groups) use[g] = (use[g] || 0) + 1;
  const rank = c => [prefer.some(g => c.groups.includes(g)) ? 1 : 0, Math.max(0, ...c.groups.map(g => use[g])), c.pages];
  const better = (a, b) => { const x = rank(a), y = rank(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
  const pick = new Map();
  for (const c of all) { const n = chNum(c), k = n !== null ? 'n' + n : 'o' + (c.title || c.id); if (!pick.has(k) || better(c, pick.get(k))) pick.set(k, c); }
  return [...pick.values()].sort((a, b) => (chNum(a) === null) - (chNum(b) === null) || (chNum(a) || 0) - (chNum(b) || 0) || natural(a.title, b.title));
}
async function mdPages(id) {
  const d = await mdGet('/at-home/server/' + id, null, 1600);          // allowed 40 a minute
  return d.chapter.data.map(f => `${d.baseUrl.replace(/\/$/, '')}/data/${d.chapter.hash}/${f}`);
}

/* ---- WeebCentral (plain web pages; the site browser only if it asks) ---- */
let WC = 'https://weebcentral.com'; const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
let wcViaSite = false;
async function wcText(path) {
  const url = WC + path;
  if (!wcViaSite) {
    try { const t = await text(url, true, WC + '/'); if (!/challenge-platform/.test(t.slice(0, 5000))) return t; } catch (e) { if (![403, 503, 429].includes(e.code)) throw e; }
    wcViaSite = true;
  }
  return withSite(async () => { await sGo(WC + '/'); await sUntil(WC_READY); return sEval(FETCH_TEXT, url, 60000); });
}
const parse = h => new DOMParser().parseFromString(h, 'text/html');        // read only: never put on screen
async function wcSearch(q) {
  const d = parse(await wcText('/search/data?' + qs({ limit: 25, offset: 0, display_mode: 'Minimal Display', text: q, sort: 'Best Match', order: 'Descending', official: 'Any', anime: 'Any', adult: 'Any' })));
  return [...d.querySelectorAll('article')].map(a => {
    const link = [...a.querySelectorAll('a[href]')].map(x => x.getAttribute('href')).find(h => new RegExp(`/series/${ULID}/`).test(h));
    if (!link) return null;
    const facts = [...a.querySelectorAll('section div')].map(x => x.textContent.trim()).filter(Boolean), year = facts.find(f => /^\d{4}$/.test(f)) || '';
    return { src: 'WeebCentral', title: (a.querySelector('h2') || a.querySelector('a')).textContent.trim(), year, info: facts.filter(f => f !== year).join(', ') || 'Manga', id: link.match(new RegExp(ULID))[0] };
  }).filter(Boolean);
}
async function wcChapters(seriesId) {
  const d = parse(await wcText(`/series/${seriesId}/full-chapter-list`)), seen = new Set(), out = [];
  for (const a of d.querySelectorAll('a[href*="/chapters/"]')) {
    const id = ((a.getAttribute('href') || '').match(new RegExp(ULID)) || [])[0];
    if (!id || seen.has(id)) continue; seen.add(id);
    const span = [...a.querySelectorAll('span')].find(s => !s.children.length && s.textContent.trim()), name = (span ? span.textContent : a.textContent).replace(/\s+/g, ' ').replace(/\s*Last Read.*$/, '').trim();
    const m = name.match(/(?:chapter|episode|ch\.?|ep\.?)\s*(\d+(?:\.\d+)?)/i);
    out.push({ id, title: name, chapter: m ? m[1] : null });
  }
  out.reverse();                                   // the site lists newest first
  const used = new Set();
  for (const c of out) { const n = chNum(c); if (n === null) continue; if (used.has(n)) c.chapter = null; else used.add(n); }   // a season starting over at 1
  return out;
}
async function wcPages(chapterId) {
  const d = parse(await wcText(`/chapters/${chapterId}/images?is_prev=False&current_page=1&reading_style=long_strip`));
  return [...new Set([...d.querySelectorAll('img[alt^="Page"]')].map(i => i.getAttribute('src')).filter(s => s && !s.includes('/static/')).map(s => new URL(s, WC).href))];
}

/* ---- search everywhere ---- */
const bcSearch = (q, pages = RULES.get().batcave.searchPages) => withSite(async () => {
  const base = BCU + '/search/' + encodeURIComponent(q), out = [], seen = new Set();
  let total = null;
  for (let n = 1; n <= pages; n++) {
    await sGo(n === 1 ? base : `${base}/page/${n}/`); await sUntil(BC.done);
    await sleep(400);
    if (n === 1) total = await sEval(BC.total);
    const fresh = (await sEval(BC.results)).filter(c => !seen.has(c.url));
    if (!fresh.length) break;
    for (const c of fresh) { seen.add(c.url); out.push({ src: 'Batcave', title: c.title, year: c.year || '', info: 'Comic', url: c.url }); }
    if (total !== null && out.length >= total) break;
  }
  return out;
});
/** A pasted link instead of a name: open that series directly. */
function fromLink(s) {
  s = s.trim(); let m;
  // Batcave, at any of its addresses (old links keep working after it moves); always opened at its current one
  const bl = RULES.bcLink(s);
  if (bl && (m = bl[2].match(/^(\d+)-[^\s#?/]+\.html/i))) return { src: 'Batcave', title: '', url: BCU + '/' + m[0] };
  if (bl && (m = bl[2].match(/^reader\/(\d+)\/(\d+)/i))) return { src: 'Batcave', title: '', reader: `${BCU}/reader/${m[1]}/${m[2]}`, sid: m[1] };
  if ((m = s.match(/mangadex\.org\/(title|chapter)\/([0-9a-f-]{36})/i))) return { src: 'MangaDex', title: '', [m[1] === 'title' ? 'id' : 'chapterId']: m[2].toLowerCase() };
  if ((m = s.match(new RegExp(`weebcentral\\.com/(series|chapters)/(${ULID})`, 'i')))) return { src: 'WeebCentral', title: '', [m[1].toLowerCase() === 'series' ? 'id' : 'chapterId']: m[2].toUpperCase() };
  return null;
}
async function search(q) {
  SCR.q = q.trim(); SCR.problems = [];
  const link = fromLink(SCR.q);
  if (link) return openSeries(link);
  if (!SCR.q) return;
  const on = SITES.filter(s => SCR.sites[s]);
  if (!on.length) return toast('Turn on at least one site to search.');
  SCR.searching = true; SCR.results = null; here();
  const found = {};
  await Promise.all(on.map(async s => {
    try { found[s] = await ({ Batcave: bcSearch, MangaDex: mdSearch, WeebCentral: wcSearch })[s](SCR.q); }
    catch (e) { found[s] = []; SCR.problems.push(`${s}: ${errText(e)}`); }
  }));
  SCR.results = on.flatMap(s => found[s] || []); SCR.searching = false; note(''); here();
}

/* ---- opening a series ---- */
async function openSeries(r) {
  const S = { src: r.src, title: r.title || '', r, items: null, err: '', what: 'issues', every: false, from: '1', to: '1', dir: '' };
  push('scrseries', S);
  try {
    await loadSeries(S);
    const nums = S.items.filter(x => x.kind === S.what && x.num !== null).map(x => x.num);
    if (nums.length) { S.from = String(Math.floor(Math.min(...nums))); S.to = String(Math.floor(Math.max(...nums))); }
    markHave(S);
  } catch (e) { S.err = errText(e); }
  note(''); here();
}
/** Reads a series' list (and details) from its site into S: title, items, meta, dir, url. */
async function loadSeries(S) {
  const r = S.r;
  {
    if (r.src === 'Batcave') {
      let url = r.url;
      if (!url && r.reader) {
        url = await withSite(async () => { await sGo(r.reader); await sUntil(BC.ready); return (await sEval(BC.readerLinks, r.sid)).series; });
        if (!url) throw new Error('Couldn\u2019t find the series page for that reader link.');
      }
      const { links, title: t, meta } = await bcSeriesLinks(url);
      if (!S.title) S.title = t || 'Comic';
      S.url = url.split('#')[0]; S.meta = meta || {};
      S.items = bcItems(links, S.title);
      S.hasTrades = S.items.some(x => x.kind === 'trade');
      S.what = S.items.some(x => x.kind === 'issue') ? 'issues' : S.hasTrades ? 'trades' : 'issues';
      if (!S.items.some(x => x.kind === 'issue')) S.every = true;
    } else if (r.src === 'MangaDex') {
      let id = r.id, prefer = [], lang = 'en';
      if (!id) { const c = (await mdGet(`/chapter/${r.chapterId}`, { 'includes[]': ['manga', 'scanlation_group'] })).data, rel = c.relationships || [];
        id = (rel.find(x => x.type === 'manga') || {}).id; prefer = rel.filter(x => x.type === 'scanlation_group').map(x => x.id); lang = c.attributes.translatedLanguage || 'en'; }
      const md = (await mdGet('/manga/' + id, { 'includes[]': ['author', 'artist'] })).data, at = md.attributes || {}, who = t => (md.relationships || []).filter(x => x.type === t && x.attributes).map(x => x.attributes.name);
      if (!S.title) S.title = mdTitle(at);
      S.url = 'https://mangadex.org/title/' + id; S.r = Object.assign({}, r, { id });
      S.meta = { writer: who('author').join(', '), artist: who('artist').join(', '), year: at.year ? String(at.year) : '', summary: ((at.description || {}).en || '').slice(0, 3000), genre: (at.tags || []).map(t => ((t.attributes || {}).name || {}).en).filter(Boolean).slice(0, 8).join(', '), manga: true };
      S.items = (await mdChapters(id, lang, prefer)).map(c => chapterItem(S.title, c, 'MangaDex'));
      if (!S.items.length) throw new Error('MangaDex has no readable English chapters for this one (some are only on other sites).');
    } else {
      let id = r.id;
      if (!id) { const m = (await wcText('/chapters/' + r.chapterId)).match(new RegExp(`/series/(${ULID})/`)); if (!m) throw new Error('Couldn\u2019t find the series for that chapter.'); id = m[1]; }
      const page = parse(await wcText('/series/' + id)), h = page.querySelector('h1');
      if (!S.title) S.title = h ? h.textContent.trim() : 'Manga';
      S.url = WC + '/series/' + id; S.r = Object.assign({}, r, { id });
      const facts = {}; for (const li of page.querySelectorAll('li')) { const t = li.textContent.replace(/\s+/g, ' ').trim(), m = t.match(/^(Authors?|Tags?|Type|Released)\s*\(?s?\)?\s*:\s*(.+)$/i); if (m) facts[m[1].toLowerCase().replace(/s$/, '')] = m[2].trim(); }
      const desc = [...page.querySelectorAll('li p, p')].map(p => p.textContent.trim()).sort((a, b) => b.length - a.length)[0] || '';
      S.meta = { writer: facts.author || '', year: facts.released || '', genre: facts.tag || '', summary: desc.slice(0, 3000), manga: !/manhwa|manhua|webtoon/i.test(facts.type || '') };
      S.items = (await wcChapters(id)).map(c => chapterItem(S.title, c, 'WeebCentral'));
      if (!S.items.length) throw new Error('WeebCentral shows no chapters for this series.');
    }
    S.dir = S.dir || fileSafe(S.title);
  }
  const n = k => S.items.filter(x => x.kind === k).length;
  dbg('scraper', `Series \u201c${S.title}\u201d (${S.src}): ${n('issue')} issues, ${n('annual')} annuals, ${n('trade')} trades, ${n('other')} specials, ${n('chapter')} chapters. Folder: Comics/${S.dir}`);
  const tr = S.items.filter(x => x.kind === 'trade');
  if (tr.length) dbg('scraper', 'Trades: ' + tr.map(x => `${x.label} [number ${x.num ?? 'none'}, ${(x.hrefs || []).length} part${(x.hrefs || []).length === 1 ? '' : 's'}] -> ${x.file}`).join('; '));
}
function chapterItem(name, c, src) {
  const n = chNum(c), N = fileSafe(name);
  let file;
  if (n === null) file = `${N} - ${fileSafe(c.title || 'Oneshot')}`;
  else { const [w, f = ''] = String(c.chapter).trim().split('.'); file = `${N} Ch. ${String(parseInt(w || '0', 10)).padStart(3, '0')}${f.replace(/0+$/, '') ? '.' + f.replace(/0+$/, '') : ''}`; }
  return { kind: 'chapter', label: n === null ? (c.title || 'Oneshot') : 'Chapter ' + c.chapter, file, id: c.id, num: n, src };
}
const bcSeriesLinks = url => withSite(async () => {
  await sGo(url.split('#')[0] + '#chapters'); await sUntil(BC.hasLinks);
  await sEval(BC.chapters);
  for (let i = 0; i < 40 && !(await sEval(BC.someLinks)); i++) await sleep(250);       // the list can appear a moment after the tab opens
  const found = new Map();
  for (let n = 0; n < 300; n++) {
    const links = await sEval(BC.links);
    for (const [t, h] of links) if (!found.has(h)) found.set(h, t);
    note(`Reading the issue list: ${found.size} so far`);
    const first = links.length ? links[0][1] : null;
    if (!(await sEval(BC.next))) break;
    let changed = false;
    for (let k = 0; k < 40; k++) { await sleep(250); try { const now = await sEval(BC.links); if (now.length && now[0][1] !== first) { changed = true; break; } } catch (e) { /* the page is changing */ } }
    if (!changed) break;
  }
  if (!found.size) throw new Error('Batcave shows no issues for this series.');
  return { links: [...found].map(([h, t]) => [t, h]), title: await sEval(BC.title).catch(() => ''), meta: await sEval(BC.meta).catch(() => ({})) };
});
function markHave(S) {
  let names = []; try { names = JSON.parse(Native.comicsIn(S.dir) || '[]'); } catch (e) { /* none yet */ }
  const have = new Set(names.map(n => n.replace(/\.\w{2,4}$/, '').toLowerCase()));
  for (const x of S.items) if (have.has(x.file.toLowerCase())) x.st = x.st && x.st !== 'have' && x.st !== 'done' ? x.st : 'have';
  dbg('scraper', `Comics/${S.dir} has ${names.length} file${names.length === 1 ? '' : 's'}; ${S.items.filter(x => x.st === 'have').length} of this series' ${S.items.length} already in it`);
}

/* ---- downloading ---- */
function chosen(S) {
  const want = S.src !== 'Batcave' ? ['chapter'] : S.what === 'both' ? ['issue', 'annual', 'trade', 'other'] : S.what === 'trades' ? ['trade'] : S.every ? ['issue', 'annual', 'other'] : ['issue'];
  let l = S.items.filter(x => want.includes(x.kind));
  if (!S.every && S.what !== 'both') {
    const a = parseFloat(S.from), b = parseFloat(S.to);
    if (isNaN(a) || isNaN(b)) return [];
    l = l.filter(x => x.num !== null && x.num >= a && x.num < Math.floor(b) + 1);     // 10 to 20 also gets 10.5
  }
  return l;
}
function queue(S, list, quiet) {
  if (!quiet && !set.saveAsked && list.length && typeof askSave === 'function') return askSave(() => queue(S, list, quiet));
  let added = 0;
  for (const x of list) { if (x.st === 'have' || x.st === 'done' || x.st === 'wait' || x.st === 'pages' || x.st === 'saving') continue;
    x.st = 'wait'; x.why = ''; x.done = x.total = 0; SCR.queue.push({ S, x }); added++; }
  const skip = list.filter(x => !SCR.queue.some(q => q.x === x && q.x.st === 'wait'));
  dbg('scraper', `Queued ${added} for Comics/${S.dir}${list.length - added ? `; left out ${list.length - added} (${skip.map(x => `${x.label}: ${STATE[x.st] || x.st}`).slice(0, 12).join(', ')})` : ''}`);
  if (!added) return quiet ? null : toast(list.length ? 'Those are already in your library.' : 'Nothing matches those numbers.');
  if (!quiet) toast(`${added} added to the download list`); here(); work();
}
async function pagesFor(S, x) {
  if (S.src === 'MangaDex') return { pages: await mdPages(x.id), browser: false };
  if (S.src === 'WeebCentral') { const pages = await wcPages(x.id); return { pages, ref: `${WC}/chapters/${x.id}`, browser: true }; }
  const pages = [], refs = [], parts = [];
  for (const [i, reader] of x.hrefs.entries()) {
    if (x.hrefs.length > 1) note(`${x.label}: finding the pages of part ${i + 1} of ${x.hrefs.length}`);
    const p = await bcReaderPages(reader);
    dbg('scraper', `${x.label}${x.hrefs.length > 1 ? ` part ${i + 1}` : ''}: ${p.length} pages at ${reader}${p.length ? `; first page ${String(p[0]).slice(0, 140)}` : ''}`);
    if (!p.length) throw new Error('No pages found' + (x.hrefs.length > 1 ? ` in part ${i + 1}` : '') + '.');
    pages.push(...p); refs.push(...p.map(() => reader)); parts.push(p.length);
  }
  return { pages, refs, browser: true, parts: parts.length > 1 ? parts : null };
}
const bcReaderPages = reader => withSite(async () => {
  await sGo(reader); await sUntil(BC.ready, 90000); await sleep(600);
  const found = new Map();
  for (let stalls = 0, first = true; ;) {
    const d = await sEval(BC.collect), before = found.size;
    for (const [n, src] of d.pages) if (src && !src.startsWith('data:') && src.includes(RULES.get().batcave.pageImage) && !found.has(n)) found.set(n, src);
    if (first) {   // often the page code already lists every image in order: then no flipping is needed
      first = false;
      const listed = await sEval(BC.sourceUrls, RULES.js()).catch(() => null);
      if (listed && d.total && found.size && listed.length === d.total && [...found].every(([n, s]) => listed[n - 1] === s)) { dbg('scraper', `All ${listed.length} page links were in the reader's code (no page turning needed)`); return listed; }
      if (listed) dbg('scraper', `Page links in the reader's code: ${listed.length} (the reader has ${d.total}), so turning the pages`);
    }
    if (d.total && found.size >= d.total) break;
    stalls = found.size > before ? 0 : stalls + 1;
    if (stalls >= 8 || SCR.stop) break;
    await sEval(BC.turn, d.active, 6000).catch(() => false);
    await sleep(150);
  }
  return [...found].sort((a, b) => a[0] - b[0]).map(e => e[1]);
});
const SG = {};
/** The comic's details in ComicInfo.xml, the format comic readers (Longbox included) look for. */
const xq = s => String(s).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
function comicInfo(S, x, pages) {
  const m = Object.assign({}, S.meta, x.meta), base = (x.meta && x.meta.series) || S.title, name = String(base).replace(/\s*\((\d{4})[^)]*\)\s*$/, ''), y = (String(base).match(/\((\d{4})/) || String(m.year || '').match(/(\d{4})/) || [])[1];
  const f = [['Series', name]];
  if (x.meta && x.meta.number) f.push(['Number', String(x.meta.number)]);
  if (x.kind === 'issue' || x.kind === 'chapter') { if (x.num !== null && x.num !== undefined) f.push(['Number', String(x.num)]); }
  else if (x.kind === 'annual') f.push(['Series', name + ' Annual'], ['Number', String(x.num ?? '')]);
  else f.push(['Title', x.label], ['Format', x.kind === 'trade' ? 'TPB' : 'Special']);
  if (x.kind === 'chapter' && x.label && !/^chapter\s/i.test(x.label)) f.push(['Title', x.label]);
  if (y) f.push(['Volume', y], ['Year', y]);
  if (m.publisher) f.push(['Publisher', m.publisher]);
  if (m.writer) f.push(['Writer', m.writer]);
  if (m.artist) f.push(['Penciller', m.artist]);
  if (m.genre) f.push(['Genre', m.genre]);
  if (m.summary) f.push(['Summary', m.summary]);
  if (S.url) f.push(['Web', S.url]);
  f.push(['PageCount', String(pages)], ['LanguageISO', 'en']);
  if (m.manga) f.push(['Manga', 'YesAndRightToLeft']);
  f.push(['Notes', 'Saved by Longbox Comic Scraper from ' + S.src]);
  const seen = new Set(), rows = f.filter(([k]) => !seen.has(k) && seen.add(k));      // first of each field wins
  return '<?xml version="1.0" encoding="utf-8"?>\n<ComicInfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">\n' + rows.map(([k, v]) => `  <${k}>${xq(v)}</${k}>`).join('\n') + '\n</ComicInfo>\n';
}
function save(S, x, got) {
  return new Promise(ok => {
    const r = 'g' + ++sreq; SG[r] = { x, ok, S };
    dbg('save', `Saving ${x.file}.cbz into Comics/${S.dir} (${got.pages.length} pages)`);
    Native.grab(r, JSON.stringify({ dir: S.dir, name: x.file, pages: got.pages, refs: got.refs, ref: got.ref, browser: got.browser, info: comicInfo(S, x, got.pages.length) }));
  });
}
/* the notification that keeps downloads going with the screen off */
const BGN = { saved: 0, failed: 0 };
function bgTick() {
  if (!SCR.running || !window.Native || !Native.bgShow) return;
  const now = Date.now(); if (now - (bgTick.at || 0) < 1000) { clearTimeout(bgTick.t); bgTick.t = setTimeout(bgTick, 1100); return; } bgTick.at = now;
  const run = SCR.queue, done = run.filter(q => ['done', 'failed', 'have'].includes(q.x.st)).length, cur = run.find(q => q.x.st === 'saving') || run.find(q => q.x.st === 'pages');
  const left = run.filter(q => ['wait', 'pages', 'saving'].includes(q.x.st)).length;
  Native.bgShow(`Downloading comics \u00b7 ${left} left`, cur ? `${cur.S.title} ${cur.x.label}${cur.x.st === 'saving' && cur.x.total ? ' \u00b7 ' + Math.round(100 * cur.x.done / cur.x.total) + '%' : ''}` : '', done, run.length);
}
async function work() {
  if (SCR.running) return;
  SCR.running = true; SCR.stop = false; Native.keepAwake(true); BGN.saved = BGN.failed = 0; bgTick();
  const saving = new Set();
  try {
    // the next one waiting; a save still going can put its comic back to try again (placeholder pages)
    const next = async () => { for (;;) { const w = SCR.queue.find(q => q.x.st === 'wait'); if (w || !saving.size) return w; await Promise.race(saving); } };
    for (let j; !SCR.stop && (j = await next());) {
      while (!SCR.stop && SCR.pauseUntil > Date.now()) {          // Batcave sent placeholder pages: give it a rest
        note(`Batcave is sending placeholder pages. Waiting ${Math.ceil((SCR.pauseUntil - Date.now()) / 1000)} s before the next one`); here(); await sleep(1000);
      }
      if (SCR.stop) break;
      const { S, x } = j; SCR.cur = j;
      x.st = 'pages'; note(`${x.label}: finding the pages`); here();
      try {
        dbg('scraper', `${S.title} ${x.label}: finding the pages${(x.hrefs || []).length > 1 ? ` of ${x.hrefs.length} parts` : ''}`);
        const got = await pagesFor(S, x);
        dbg('scraper', `${x.label}: ${got.pages.length} pages found${got.parts ? ' (' + got.parts.join(' + ') + ' per part)' : ''}`);
        x.st = 'saving'; x.done = 0; x.total = got.pages.length; note(''); here();
        const p = save(S, x, got).then(() => saving.delete(p)); saving.add(p);   // the next one's pages are found meanwhile
        while (saving.size >= 2) await Promise.race(saving);
      } catch (e) { x.st = 'failed'; x.why = errText(e); j.at = Date.now(); BGN.failed++; dbg('error', `${S.title} ${x.label}: ${x.why}`); here(); }
      bgTick();
    }
    await Promise.all(saving);
  } finally {
    for (const q of SCR.queue) if (q.x.st === 'wait') q.x.st = '';
    for (const q of SCR.queue) if (['done', 'failed'].includes(q.x.st) && !SCR.log.includes(q)) { q.at = q.at || Date.now(); SCR.log.push(q); }
    if (SCR.log.length > 300) SCR.log.splice(0, SCR.log.length - 300);
    SCR.queue = SCR.queue.filter(q => ['pages', 'saving'].includes(q.x.st));
    SCR.running = false; SCR.cur = null; note(''); Native.keepAwake(false); showSite(false); rescan(); here();
    if (Native.bgStop) Native.bgStop();
    dbg('scraper', `Download list finished: ${BGN.saved} saved, ${BGN.failed} didn\u2019t download. Scanning the library`);
    if (BGN.saved || BGN.failed) {
      const msg = `${BGN.saved} comic${BGN.saved === 1 ? '' : 's'} saved${BGN.failed ? `, ${BGN.failed} didn\u2019t download` : ''}`;
      if (document.visibilityState === 'hidden' && Native.tell) Native.tell('Downloads finished', msg); else toast(msg);
    }
    if (typeof FOLLOW === 'object') FOLLOW.idle();
  }
}

/* ---- the Downloads screen, and the bar above the tabs that leads to it ---- */
const DL = {
  /* everything Comic Scraper and the catalogs are getting or got this session */
  rows() {
    const sc = [...SCR.queue, ...SCR.log.filter(q => !SCR.queue.includes(q))].map(q => ({ title: `${q.S.title} ${q.x.label}`, where: q.S.dir, st: q.x.st, why: q.x.why, done: q.x.done, total: q.x.total, at: q.at || 0, q }));
    const plain = Object.entries(typeof jobs === 'object' ? jobs : {}).filter(([, j]) => j.title).map(([u, j]) => ({ title: j.title, where: j.folder || '', st: j.busy ? 'saving' : j.ok ? 'done' : j.why ? 'failed' : 'wait', why: j.why, done: j.done, total: j.total, at: j.at || 0, url: u }));
    return [...sc, ...plain];
  },
  counts() { const r = DL.rows(), n = s => r.filter(x => s.includes(x.st)).length; return { left: n(['wait', 'pages', 'saving']), saved: n(['done']), failed: n(['failed']), all: r.length }; },
  busy() { return DL.counts().left > 0; },
  /* the progress bar above the tabs, on every screen but the reader and Downloads itself */
  paint() {
    let p = $('#dlbar');
    const c = stack[stack.length - 1], show = !R && DL.busy() && !(c && c.s === 'downloads');
    if (!show) { if (p) p.hidden = true; return; }
    if (!p) { p = document.createElement('button'); p.id = 'dlbar'; p.dataset.act = 'downloads'; document.body.append(p); }
    const r = DL.rows(), cur = r.find(x => x.st === 'saving') || r.find(x => x.st === 'pages'), k = DL.counts();
    const pct = cur && cur.st === 'saving' && cur.total ? Math.round(100 * cur.done / cur.total) : 0;
    p.hidden = false;
    p.innerHTML = `${ic('get')}<span><b>Downloading \u00b7 ${k.left} left</b><small>${cur ? esc(cur.title) + (pct ? ` \u00b7 ${pct}%` : cur.st === 'pages' ? ' \u00b7 finding the pages' : '') : 'Starting'}</small></span><i style="width:${k.all ? Math.round(100 * (k.saved + k.failed) / k.all) : 0}%"></i>`;
    p.setAttribute('aria-label', `Downloading, ${k.left} left. Open downloads`);
  }
};
screens.downloads = () => {
  const r = DL.rows(), k = DL.counts(), now = r.filter(x => ['pages', 'saving'].includes(x.st)), wait = r.filter(x => x.st === 'wait'), fin = r.filter(x => ['done', 'failed'].includes(x.st)).sort((a, b) => b.at - a.at);
  const line = x => {
    const pct = x.st === 'saving' && x.total ? Math.round(100 * x.done / x.total) : 0;
    const sub = x.st === 'failed' ? x.why || STATE.failed : x.st === 'saving' ? (x.total ? `Saving \u00b7 ${pct}%` : 'Saving') : (STATE[x.st] || '') + (x.where ? ` \u00b7 ${x.where}` : '');
    const retry = x.st === 'failed' && x.q ? `data-act="dlretry" data-i="${SCR.log.indexOf(x.q) >= 0 ? 'l' + SCR.log.indexOf(x.q) : 'q' + SCR.queue.indexOf(x.q)}"` : '';
    return `<div class="src"><button class="item" ${retry || 'disabled'}><div><b>${esc(x.title)}</b><small${x.st === 'failed' ? ' class="bad-text"' : ''}>${esc(sub)}${retry ? ' \u00b7 Tap to try again' : ''}</small>${x.st === 'saving' ? `<div class="meter"><b style="width:${pct}%"></b></div>` : ''}</div><span class="state">${x.st === 'done' ? ic('ok') : x.st === 'failed' ? ic('x') : ''}</span></button></div>`;
  };
  return title('Downloads', 1) + `<p class="soft" style="padding:0 var(--pad) 10px">${k.left ? `${k.left} left` : 'Nothing downloading'}${k.saved ? ` \u00b7 ${k.saved} saved` : ''}${k.failed ? ` \u00b7 ${k.failed} didn\u2019t download` : ''}${k.left ? '. They keep going with the screen off.' : ''}</p>
    <div class="btns" style="padding:0 var(--pad) 10px">${SCR.running ? `<button class="btn" data-act="scrstop">${SCR.stop ? 'Stopping\u2026' : 'Stop'}</button>` : ''}${fin.length ? `<button class="btn quiet" data-act="dlclear">Clear finished</button>` : ''}${k.failed ? `<button class="btn quiet" data-act="dlretryall">Try the failed ones again</button>` : ''}<button class="btn quiet" data-act="debug">Debug log</button></div>
    ${/finding the pages$/.test(SCR.note) ? '' : busyLine()}
    ${now.length ? `<h3 class="dl-h">Now</h3>${now.map(line).join('')}` : ''}
    ${wait.length ? `<h3 class="dl-h">Waiting \u00b7 ${wait.length}</h3>${wait.slice(0, 40).map(line).join('')}${wait.length > 40 ? `<p class="soft" style="padding:8px var(--pad)">and ${wait.length - 40} more</p>` : ''}` : ''}
    ${fin.length ? `<h3 class="dl-h">Finished</h3>${fin.slice(0, 120).map(line).join('')}` : ''}
    ${!r.length ? '<p class="empty soft">Nothing downloaded yet. Find comics in Get comics.</p>' : ''}`;
};
function retry(q) { if (!q || q.x.st !== 'failed') return; SCR.log = SCR.log.filter(x => x !== q); q.x.st = 'wait'; q.x.why = ''; q.x.done = q.x.total = 0; q.at = 0; if (!SCR.queue.includes(q)) SCR.queue.push(q); }
Object.assign(act, {
  downloads: () => { if (R) leave(); const c = stack[stack.length - 1]; if (!c || c.s !== 'downloads') push('downloads', {}); },
  dlclear: () => { SCR.log = []; for (const q of SCR.queue) if (['done', 'failed'].includes(q.x.st)) q.cleared = true; SCR.queue = SCR.queue.filter(q => !q.cleared);
    if (typeof jobs === 'object') for (const [u, j] of Object.entries(jobs)) if (!j.busy) delete jobs[u]; render(true); },
  dlretry: d => { const i = +d.i.slice(1), q = d.i[0] === 'l' ? SCR.log[i] : SCR.queue[i]; retry(q); render(true); work(); },
  dlretryall: () => { for (const q of [...SCR.log, ...SCR.queue]) retry(q); render(true); work(); }
});

/* ---- screens ---- */
let painted = 0;
function here() {
  const c = stack[stack.length - 1];
  DL.paint();
  if (R || !c || !['scr', 'scrseries', 'following', 'rl', 'rlplan', 'downloads'].includes(c.s)) return;
  const now = Date.now(); if (now - painted < 200) { clearTimeout(here.t); here.t = setTimeout(here, 220); return; }
  painted = now;
  const f = document.activeElement, keep = f && f.name && f.closest && f.closest('form') ? { n: f.name, v: f.value, s: f.selectionStart } : null;
  render(true);
  if (keep) { const el = $(`[name="${keep.n}"]`); if (el) { el.value = keep.v; el.focus(); try { el.setSelectionRange(keep.s, keep.s); } catch (e) { /* not text */ } } }
}
function note(s) { SCR.note = s; here(); }
const busyLine = () => SCR.note ? `<p class="soft scr-note">${esc(SCR.note)}</p>` : '';
const STATE = { have: 'In your library', done: 'Saved', wait: 'Waiting', pages: 'Finding the pages', saving: 'Saving', failed: 'Didn\u2019t download' };
Object.assign(screens, {
  scr() {
    const chips = SITES.map(s => `<button class="chip${SCR.sites[s] ? ' on' : ''}" type="button" data-act="scrsite" data-s="${s}" aria-pressed="${!!SCR.sites[s]}"><span>${SCR.sites[s] ? ic('ok') : ''}${s}</span></button>`).join('');
    const list = SCR.searching ? '<p class="empty soft">Searching</p>' : !SCR.results ? `<p class="soft" style="padding:4px var(--pad) 0">Type a name, or paste a link to a series or chapter from one of these sites.</p>`
      : SCR.results.length ? SCR.results.map((r, i) => row('find', r.title, [r.src, r.year, r.info].filter(Boolean).join(' \u00b7 '), `data-act="scropen" data-i="${i}"`)).join('') : '<p class="empty soft">Nothing found. Try a shorter name.</p>';
    return title('Comic Scraper', 1) + `<form id="scrq" class="scr-form"><input name="q" type="search" enterkeyhint="search" placeholder="Batman, Teen Titans 2003, One Piece" value="${esc(SCR.q)}" autocomplete="off"><button class="btn hot">Search</button></form>
      ${RULES.get().notice ? `<p class="scr-notice">${ic('info')}<span>${esc(RULES.get().notice)}</span></p>` : ''}
      <div class="chips">${chips}</div>${busyLine()}${SCR.problems.map(p => `<p class="soft scr-bad">Couldn\u2019t search ${esc(p)}</p>`).join('')}<div>${list}</div>${queueLine()}
      <div class="btns" style="padding:18px var(--pad) 8px"><button class="btn quiet" data-act="sitecheck">Check the sites</button></div>`;
  },
  scrseries(S) {
    if (S.err) return title(S.title || S.src, 1) + `<div class="empty"><h2>Couldn\u2019t open this</h2><p>${esc(S.err)}</p></div>`;
    if (!S.items) return title(S.title || S.src, 1) + `<p class="empty soft">Reading the list from ${esc(S.src)}</p>${busyLine()}`;
    const count = k => S.items.filter(x => x.kind === k).length, kinds = [['issue', 'issue'], ['annual', 'annual'], ['trade', 'trade'], ['other', 'special'], ['chapter', 'chapter']].filter(([k]) => count(k)).map(([k, n]) => `${count(k)} ${n}${count(k) === 1 ? '' : 's'}`).join(' \u00b7 ');
    const bat = S.src === 'Batcave', what = bat ? `<div class="chips" role="radiogroup">${[['issues', 'Issues'], ['trades', 'Trades (TPBs)'], ['both', 'Both']].filter(([k]) => k === 'issues' || S.hasTrades).map(([k, n]) => `<button class="chip${S.what === k ? ' on' : ''}" type="button" role="radio" data-act="scrwhat" data-w="${k}" aria-checked="${S.what === k}"><span>${n}</span></button>`).join('')}</div>` : '';
    const nums = S.what === 'trades' ? 'Trade numbers' : bat ? 'Issue numbers' : 'Chapter numbers', both = S.what === 'both';
    const list = chosen(Object.assign({}, S, { every: true })), picked = new Set(chosen(S)), left = [...picked].filter(x => x.st !== 'have' && x.st !== 'done').length;
    const items = list.map(x => { const st = x.st ? STATE[x.st] : '', pct = x.st === 'saving' && x.total ? Math.round(100 * x.done / x.total) : 0;
      const sub = [st + (x.st === 'saving' ? ' ' + pct + '%' : ''), x.why, x.hrefs && x.hrefs.length > 1 ? x.hrefs.length + ' parts, saved as one' : ''].filter(Boolean).join(' \u00b7 ');
      return `<div class="src"><button class="item" data-act="scrone" data-f="${esc(x.file)}"><div><b>${esc(x.label)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}${x.st === 'saving' ? `<div class="meter"><b style="width:${pct}%"></b></div>` : ''}</div><span class="state">${x.st === 'have' || x.st === 'done' ? ic('ok') : picked.has(x) && !x.st ? ic('get') : ''}</span></button></div>`; }).join('');
    return title(S.title, 1) + `<div class="bar2 scr-head"><p class="soft">${esc(S.src)} \u00b7 ${kinds}</p>${typeof FOLLOW === 'object' ? FOLLOW.button(S) : ''}</div>
      <form id="scrd" class="scr-opts">${what}
        <label class="field">Folder<input name="dir" value="${esc(S.dir)}" autocomplete="off"></label>
        <p class="soft scr-where">Saved in ${esc(where(Native.saveRoot ? Native.saveRoot() : ''))} \u203a ${esc(S.dir)} <button class="pick" type="button" data-act="savewhere">Change</button></p>
        ${both ? '<p class="soft">Gets every issue and every trade.</p>' : `<div class="scr-range"><label class="field">${nums}: from<input name="from" inputmode="decimal" value="${esc(S.from)}" ${S.every ? 'disabled' : ''}></label><label class="field">to<input name="to" inputmode="decimal" value="${esc(S.to)}" ${S.every ? 'disabled' : ''}></label></div>
        <label class="scr-check"><input type="checkbox" name="every" ${S.every ? 'checked' : ''} data-act="screvery"> Every one (ignores the numbers)</label>`}
        <button class="btn hot wide">${picked.size && !left ? 'All in your library' : `Download ${left ? left + ' ' : ''}${S.what === 'trades' ? 'trade' : bat ? 'comic' : 'chapter'}${left === 1 ? '' : 's'}`}</button>
      </form>${busyLine()}${queueLine()}<p class="soft" style="padding:12px var(--pad) 4px">Tap one to get just that one.</p><div>${items}</div>`;
  }
});
function queueLine() {
  const busy = SCR.queue.filter(q => ['wait', 'pages', 'saving'].includes(q.x.st)).length;
  return SCR.running || busy ? `<div class="bar2 scr-q"><button class="pick" type="button" data-act="downloads">${busy} left to download \u00b7 See all</button><button class="btn quiet" type="button" data-act="scrstop">Stop</button></div>` : '';
}
function readForm(S) {
  const f = $('#scrd'); if (!f) return;
  const v = Object.fromEntries(new FormData(f));
  if (v.dir !== undefined) { const d = fileSafe(v.dir); if (d !== S.dir) { S.dir = d; markHave(S); } }
  if (v.from !== undefined) S.from = v.from.trim();
  if (v.to !== undefined) S.to = v.to.trim();
}
const curS = () => { const c = stack[stack.length - 1]; return c && c.s === 'scrseries' ? c.a : null; };
Object.assign(act, {
  scr: () => push('scr', {}),
  scrsite: d => { SCR.sites[d.s] = !SCR.sites[d.s]; set.scrSites = SCR.sites; saveSet(); here(); },
  scropen: d => { const r = SCR.results[+d.i]; if (r) openSeries(r); },
  scrwhat: d => { const S = curS(); if (!S) return; readForm(S); S.what = d.w; if (d.w === 'trades') { const n = S.items.filter(x => x.kind === 'trade' && x.num !== null).map(x => x.num); S.from = n.length ? String(Math.min(...n)) : '1'; S.to = n.length ? String(Math.max(...n)) : '1'; }
    else if (d.w === 'issues') { const n = S.items.filter(x => x.kind === 'issue').map(x => x.num); if (n.length) { S.from = String(Math.floor(Math.min(...n))); S.to = String(Math.floor(Math.max(...n))); } } render(true); },
  screvery: (d, el) => { const S = curS(); if (!S) return; readForm(S); S.every = el.checked; render(true); },
  scrone: d => { const S = curS(); if (!S) return; readForm(S); const x = S.items.find(i => i.file === d.f); if (x) { dbg('scraper', 'Get just this one: ' + x.label); queue(S, [x]); } },
  scrstop: () => { SCR.stop = true; toast('Stopping after the comics already saving'); }
});
document.addEventListener('submit', e => {
  if (e.target.id === 'scrq') { e.preventDefault(); e.stopImmediatePropagation(); const q = new FormData(e.target).get('q') || ''; search(String(q)); }
  if (e.target.id === 'scrd') { e.preventDefault(); e.stopImmediatePropagation(); const S = curS(); if (!S) return; readForm(S);
    const c = chosen(S); dbg('scraper', `Download pressed: ${S.what}${S.what === 'both' ? '' : S.every ? ', every one' : `, numbers ${S.from} to ${S.to}`}. Picked ${c.length}: ${c.slice(0, 10).map(x => x.label).join(', ')}${c.length > 10 ? '\u2026' : ''}`);
    queue(S, c); }
}, true);

/* ---- messages from the phone ---- */
const lbOn = LB.on;
LB.on = (n, d) => {
  if (n === 'site' || n === 'stext') { const w = SW[d.req]; if (w) w.ok(n === 'site' ? d.r : d); return; }
  if (n === 'later') { const f = LATER[d]; if (f) f(); return; }
  if (n === 'open' && d === 'downloads') { act.downloads(); return; }
  if (n === 'bgstop') { if (SCR.running) { SCR.stop = true; note('Stopping after the comics already saving'); } return; }
  if (n === 'sprogress' || n === 'sdone' || n === 'sfail') {
    const g = SG[d.req]; if (!g) return;
    if (n === 'sprogress') { g.x.done = d.done; g.x.total = d.total; here(); bgTick(); return; }
    delete SG[d.req];
    for (const q of SCR.queue) if (q.x === g.x) q.at = Date.now();
    if (n === 'sdone') { g.x.st = 'done'; BGN.saved++; if (d.missing) g.x.why = d.missing + ' page' + (d.missing > 1 ? 's' : '') + ' missing';
      dbg('save', `Saved ${d.path || d.file}${d.bytes ? ` (${(d.bytes / 1048576).toFixed(1)} MB)` : ''}${d.missing ? `, ${d.missing} pages missing` : ''}${d.dropped ? `; left out ${d.dropped}` : ''}`); SCR.verify.push({ name: String(d.file || '').replace(/\.\w{2,4}$/, ''), dir: g.S ? g.S.dir : '' }); }
    else if (/placeholder pages/.test(d.why || '') && !g.x.decoyTry) {   // Batcave is throttling: wait, then try this one again
      g.x.decoyTry = 1; g.x.st = 'wait'; g.x.why = ''; SCR.pauseUntil = Date.now() + 180000;
      dbg('scraper', `${g.x.file}: ${d.why} Waiting 3 minutes, then trying it again.`); if (!SCR.running) setTimeout(work, 1000);
    }
    else { g.x.st = 'failed'; g.x.why = d.why; BGN.failed++; dbg('error', `Couldn\u2019t save ${g.x.file}: ${d.why}`); }
    g.ok(); here(); bgTick(); return;
  }
  lbOn(n, d);
  if (n === 'scan') {
    dbg('library', `Library scanned: ${books.length} books in ${Object.keys(series).length} series`);
    for (const v of SCR.verify.splice(0)) {
      const b = books.find(x => x.name === v.name && x.dir.split('/').includes(v.dir.split('/')[0]));
      dbg(b ? 'library' : 'error', b ? `In the library: ${v.name}, in series \u201c${b.series}\u201d (${b.dir})` : `${v.name} was saved but isn\u2019t in the library. Is the Comics folder scanned? (Settings > Folders)`);
    }
  }
};
