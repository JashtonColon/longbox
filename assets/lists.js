'use strict';
/* ---- Reading lists from League of Comic Geeks and comicbookreadingorders.com: paste a link; Longbox
   reads it (in the site browser), works out which volume each series is, finds each series on Batcave, and downloads every issue
   that's out into Comics/<list name> as "0001 - Title #1.cbz", in reading order. It also makes a
   Longbox reading order from it. Ported from the Comic Scraper app's readinglist.py.
   Saved in lists.json: {name: plan}. A plan: {name, url, items: [{pos, title, series, num, date, href}],
   groups: {series: {name, title, annual, count, first_href, year, first_year, last_year, include,
   match: {title, name, year, url}, candidates, status, found: [have, need], extra: [...]}}} ---- */

const LISTS = (() => {
  let plans = {}; try { plans = JSON.parse(Native.load('lists') || '{}'); } catch (e) { plans = {}; }
  const L = { busy: '', note: '' };
  const save = () => Native.save('lists', JSON.stringify(plans));
  const LOCG = 'https://leagueofcomicgeeks.com';
  const say = s => { L.note = s; paint(); };
  const paint = () => { const c = stack[stack.length - 1]; if (!R && c && (c.s === 'rl' || c.s === 'rlplan')) { const now = Date.now(); if (now - (paint.at || 0) < 200) { clearTimeout(paint.t); paint.t = setTimeout(paint, 220); return; } paint.at = now; render(true); } };

  /* ---- small helpers (same rules as readinglist.py) ---- */
  const COLLECTED = /\b(HC|TP|TPB|Omnibus|Compendium|Hardcover|Graphic Novel|Box Set)\b/i;
  const normTitle = t => String(t).toLowerCase().replace(/&/g, ' and ').trim().replace(/^the\s+/, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const splitTitle = full => { const m = String(full).trim().match(/^(.*?)\s*#\s*([^\s#]+)\s*$/); return m ? [m[1].trim(), normNum(m[2])] : [String(full).trim(), '1']; };
  const isAnnual = s => /\bannual\b/i.test(s);
  const yearOf = ts => { const n = parseInt(ts, 10); return n ? new Date(n * 1000).getUTCFullYear() : null; };
  const isOut = it => !it.date || +it.date <= Date.now() / 1000;
  const gtitle = g => g.title || g.name;
  const itemsOf = (p, g, out) => p.items.filter(it => it.series === g.name && (!out || isOut(it)));
  const ANNUAL_YEAR = /(?:\b((?:19|20)\d\d)|'(\d\d))\s+annual\b|\bannual\s+(?:((?:19|20)\d\d)\b|'(\d\d)\b)/i;
  const annualYear = n => { const m = String(n).match(ANNUAL_YEAR); if (!m) return null; return m[1] || m[3] || fullYear(m[2] || m[4]); };
  const baseName = n => String(n).replace(new RegExp(ANNUAL_YEAR.source, 'gi'), ' ').replace(/\bannual\b/gi, ' ').replace(/\s+/g, ' ').trim();
  /* difflib's SequenceMatcher ratio (Ratcliff/Obershelp) */
  function ratio(a, b) {
    const m = (a, b) => { if (!a || !b) return 0; let best = 0, bi = 0, bj = 0;
      for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) { let k = 0; while (i + k < a.length && j + k < b.length && a[i + k] === b[j + k]) k++; if (k > best) { best = k; bi = i; bj = j; } }
      return best ? best + m(a.slice(0, bi), b.slice(0, bj)) + m(a.slice(bi + best), b.slice(bj + best)) : 0; };
    return a.length + b.length ? 2 * m(a, b) / (a.length + b.length) : 1;
  }
  function titleScore(a, b) {
    a = normTitle(a); b = normTitle(b); if (a === b) return 1;
    const [s, l] = a.length <= b.length ? [a, b] : [b, a];
    if (s && (l.startsWith(s + ' ') || l.endsWith(' ' + s) || (s.split(' ').length >= 3 && l.includes(s)))) return 0.85;
    return Math.round(ratio(a, b) * 0.8 * 1000) / 1000;
  }
  /* a Batcave search result: "Superman (1987-2006)" -> name, year 1987, end 2006 */
  const cand = c => { const m = c.title.match(/^(.*?)\s*\((\d{4})\s*(?:-\s*(\d{4}|present)?\s*)?\)\s*$/i);
    return { title: c.title, url: c.url, name: m ? m[1] : c.title, year: m ? +m[2] : (c.year ? +c.year : null), end: m ? (m[3] ? (/\d/.test(m[3]) ? +m[3] : 9999) : (/-\s*\)/.test(c.title) ? 9999 : null)) : null }; };
  function scoreCand(g, c) {
    const name = gtitle(g);
    let s = g.annual && !isAnnual(c.name) ? titleScore(baseName(name), c.name) - 0.03 : titleScore(name, c.name);
    c.title_score = Math.round(s * 1000) / 1000; c.fits = true;
    const first = g.first_year || g.year, start = c.year, end = c.end;
    if (first && start) {
      const last = g.last_year || first;
      if (start > first + 1) { s -= 0.3; c.fits = false; }
      else if (end && end !== 9999 && last > end + 1) { s -= 0.3; c.fits = false; }
      else if (start > first) s -= 0.01;               // began the year after: possible, but one from the same year is likelier
      else if (first > start) s -= Math.min(0.001 * (first - start), 0.05);
      // "Vol. 4" is a later volume: not a series that started decades before its issues (The Avengers 1963 for Avengers Vol. 4 in 2012)
      if (volOfG(g) >= 2 && first - start > 6) { s -= 0.15; c.oldVol = true; }
    }
    return Math.round(s * 1000) / 1000;
  }
  /** "Avengers Vol. 4" -> 4 (League of Comic Geeks numbers volumes; Batcave goes by start year), else 0. */
  const volOf = n => { const m = String(n).match(/\bvol(?:ume)?\.?\s*(\d+)\b/i); return m ? +m[1] : 0; };
  /** The volume from the series' search name or, as a list keeps it, its shown name (title "Avengers", name "Avengers Vol. 4"). */
  const volOfG = g => Math.max(volOf(gtitle(g)), volOf(g.name || ''));
  const noVol = n => String(n).replace(/\s*\bvol(?:ume)?\.?\s*\d+\b/i, '').replace(/\s+/g, ' ').trim();
  function queries(g) {
    const name = gtitle(g), clean = name.replace(/&/g, ' and ').replace(/\./g, '').replace(/[^\w\s'-]/g, ' ').replace(/\s+/g, ' ').trim(), year = g.first_year || g.year;
    const qs = [year ? `${name} ${year}` : name, name, clean, clean.replace(/^the\s+/i, '')];
    // Batcave's search knows nothing of "Vol. 4" and finds series by start year: try the bare name with the
    // list's year and the three before it ("Avengers 2010" finds Avengers (2010), Vol. 4's issues are from 2012)
    let must = 0;
    if (volOfG(g) >= 2) { const b = noVol(name); qs.unshift(...(year ? [0, 1, 2, 3].map(k => `${b} ${year - k}`) : []), b); must = year ? 5 : 1; }
    // Batcave's search only matches the spelling it uses: "Captain Marvel and the Carol Corps" finds
    // nothing, "Captain Marvel & the Carol Corps" finds it. Try "&", "and" and neither.
    if (/&|\band\b/i.test(name)) qs.push(name.replace(/\band\b/gi, '&'), name.replace(/&/g, 'and'), clean.replace(/\band\b/gi, ' ').replace(/\s+/g, ' ').trim());
    if (g.annual) qs.push(baseName(name), baseName(clean).replace(/^the\s+/i, ''));
    if (/micro-?\s?series/i.test(clean)) for (const sp of ['Micro-Series', 'Microseries', 'Micro Series']) qs.push(clean.replace(/micro-?\s?series/i, sp));
    if (name.includes(':')) { const sub = name.split(':').slice(1).join(':').trim(); if (sub.split(/\s+/).length >= 2) qs.push(sub); qs.push(name.split(':')[0].trim()); }
    if (name.includes(',')) { const after = name.split(',').slice(1).join(',').trim(); qs.push(year ? `${after} ${year}` : after, after); }
    const out = []; for (const q of qs) if (q && !out.some(o => o.toLowerCase() === q.toLowerCase())) out.push(q);
    out.must = must;                 // searches to run even once a match looks sure
    return out;
  }
  const confident = cs => { if (!cs.length) return false; const best = cs.reduce((a, b) => b.score > a.score ? b : a);
    if ((best.title_score || 0) < 0.96 || best.fits === false) return false;
    return !cs.some(c => c !== best && (c.title_score || 0) >= 0.96 && c.fits !== false && c.year === best.year); };

  /* ---- Batcave issue lists, kept for this session ---- */
  const lists = {};
  async function bcList(url) { if (!lists[url]) lists[url] = issueMap((await bcSeriesLinks(url)).links); return lists[url]; }
  const PART_RE = /\s*\(\s*part\s*(\d+)\s*\)/i;
  function issueMap(links) {
    const entries = links.map(([title, href]) => { const [annual, num] = bcKey(title), p = title.match(PART_RE);
      return { title, href, annual, num, explicit: /annual\s*#?\s*'?\d|\bissue\s*#?\s*-?\w|#\s*-?\d/i.test(title), part: p ? +p[1] : null }; });
    const words = entries.map(e => normTitle(e.title).split(' ')), prefix = [];
    if (words.length > 1) for (let i = 0; i < Math.min(...words.map(w => w.length)); i++) { const w = words[0][i]; if (words.every(x => x[i] === w)) prefix.push(w); else break; }
    return { entries, prefix: new Set(prefix) };
  }
  function expand(words, other) {
    const out = [];
    for (const w of words) {
      let hit = null;
      if (w.length >= 3 && /^[a-z]+$/.test(w) && !other.includes(w))
        for (let i = 0; i < other.length && !hit; i++) for (let j = i + 2; j <= Math.min(other.length, i + 8); j++) if (other.slice(i, j).map(x => x[0]).join('') === w) { hit = other.slice(i, j); break; }
      out.push(...(hit || [w]));
    }
    return out;
  }
  function overlap(a, b, ignore) {
    const aw = normTitle(a).split(' '), bw = normTitle(b).split(' ');
    const A = new Set(expand(aw, bw).filter(w => !ignore.has(w))), B = new Set(expand(bw, aw).filter(w => !ignore.has(w)));
    if (!A.size || !B.size) return 0;
    return [...A].filter(w => B.has(w)).length / Math.min(A.size, B.size);
  }
  /** A Batcave series that has no single issues, only trades (X-Men '92 (2015) is one TPB in 6 parts):
      [{ title, hrefs }] with each trade's parts in order, or null. */
  const TRADE_RE = /\b(tpb|trade paperback|hc|hardcover|omnibus|collection|complete|vol(ume)?\.?\s*\d+|book\s*\d+)\b/i;
  function tradesOnly(bc) {
    const E = bc.entries, by = new Map();
    if (!E.length) return null;
    for (const e of E) {
      const base = e.title.replace(PART_RE, '').trim();
      if (e.explicit || !TRADE_RE.test(base)) return null;          // a single issue or something else: not trades only
      if (!by.has(base)) by.set(base, []); by.get(base).push(e);
    }
    return [...by].map(([title, es]) => ({ title, hrefs: es.sort((a, b) => (a.part || 0) - (b.part || 0)).map(e => e.href), parts: es.length }));
  }
  /** The reader link(s) for one list item on a Batcave series, or null. */
  function lookup(it, g, bc) {
    const E = bc.entries;
    let nums = [it.num];
    const m = gtitle(g).match(/#\s*(\d+(?:\.\d+)?)\b/);
    if (m && g.count === 1 && it.num === '1' && m[1] !== '1') nums = [normNum(m[1])];
    const year = g.annual ? annualYear(gtitle(g)) : null;
    if (year) {
      nums = [year];
      const start = (g.match || {}).year, an = E.filter(e => e.annual && e.explicit).map(e => e.num);
      if (start && an.length && +year >= +start && !an.some(n => /^\d+$/.test(n) && +n >= 1900)) nums.push(String(+year - +start + 1));
    }
    for (const num of nums) {
      const hits = E.filter(e => e.explicit && e.annual === !!g.annual && e.num === num);
      if (hits.length === 1) return [hits[0].href];
      const parted = hits.filter(e => e.part);
      if (parted.length > 1) return parted.sort((a, b) => a.part - b.part).map(e => e.href);
      if (hits.length > 1) return [hits.reduce((a, b) => overlap(it.title, b.title, bc.prefix) > overlap(it.title, a.title, bc.prefix) ? b : a).href];
    }
    const named = E.filter(e => !e.explicit), special = !it.title.includes('#') || (g.count === 1 && it.num === '1');
    if (named.length && special) {
      const t = it.title.replace(/\s*#\s*\S+\s*$/, ''), best = named.reduce((a, b) => overlap(t, b.title, bc.prefix) > overlap(t, a.title, bc.prefix) ? b : a);
      if (overlap(t, best.title, bc.prefix) >= 0.6) {
        if (best.part) { const base = best.title.replace(PART_RE, '').trim(); return named.filter(e => e.part && e.title.replace(PART_RE, '').trim() === base).sort((a, b) => a.part - b.part).map(e => e.href); }
        return [best.href];
      }
    }
    if (g.count === 1 && E.length === 1 && (!E[0].explicit || !year)) return [E[0].href];
    return null;
  }
  const topNum = bc => { const n = bc.entries.filter(e => e.explicit && !e.annual && /^-?\d+(\.\d+)?$/.test(e.num)).map(e => +e.num); return n.length ? Math.max(...n) : null; };
  function lookupAll(it, g, main, extras) {
    const f = lookup(it, g, main); if (f || !extras.length) return f;
    const top = topNum(main); if (top === null || !/^\d+(\.\d+)?$/.test(it.num) || +it.num <= top) return null;
    for (const x of extras) { const h = lookup(it, g, x); if (h) return h; }
    return null;
  }

  /* ---- reading the list from League of Comic Geeks (in the site browser, on its own pages) ---- */
  const PAGE = {
    ready: () => !!document.querySelector('li.issue, #comic-list'),
    count: () => { scrollTo(0, document.body.scrollHeight); return document.querySelectorAll('li.issue[data-parent="0"]').length; },
    list: () => {
      let name = ((document.querySelector('meta[property="og:title"]') || {}).content || document.title || '').trim().replace(/\s+by\s+\S+$/, '');
      const items = [...document.querySelectorAll('li.issue[data-parent="0"]')].map(li => {
        const a = [...li.querySelectorAll('a[href*="/comic/"]')].find(x => x.textContent.trim()), d = li.querySelector('.date');
        return { title: a ? a.textContent.trim() : '', href: a ? a.getAttribute('href') : '', date: d && d.dataset.date ? Number(d.dataset.date) : null };
      }).filter(x => x.title);
      return { name, items };
    },
    issueSeries: async href => {
      const h = await (await fetch(href)).text(), d = new DOMParser().parseFromString(h, 'text/html');
      const a = [...d.querySelectorAll('a[href*="/comics/series/"]')].find(x => x.textContent.trim() === 'Series');
      const m = (d.body ? d.body.innerText || d.body.textContent : '').match(/((?:19|20)\d\d)\s*-\s*((?:19|20)\d\d|Present)/);
      return { series: a ? a.getAttribute('href') : '', start: m ? Number(m[1]) : null };
    },
    seriesIssues: async ([id, offset]) => {
      const u = `/comic/get_comics?addons=1&list=series&list_option=&list_mode_offset=${offset}&order=date-asc&format%5B%5D=1&format%5B%5D=6&series_id=${id}&view=list`;
      const j = await (await fetch(u, { headers: { 'X-Requested-With': 'XMLHttpRequest' } })).json();
      const d = new DOMParser().parseFromString(j.list || '', 'text/html');
      return [...d.querySelectorAll('li[data-parent="0"]')].map(li => { const a = [...li.querySelectorAll('a[href*="/comic/"]')].find(x => x.textContent.trim()), dt = li.querySelector('.date');
        return { title: a ? a.textContent.trim() : '', href: a ? a.getAttribute('href') : '', date: dt && dt.dataset.date ? Number(dt.dataset.date) : null }; }).filter(x => x.title);
    }
  };
  /* the order on an open Comic Book Reading Orders page, top to bottom (the same script as readinglist.py's CBRO_JS).
     events: also read the event orders it links to ("Read Infinity here") and put their issues where the link is */
  const CBRO = {
    ready: () => !!document.querySelector('ol.issues, .lockcard, a[href="/guides/"]'),
    count: () => document.querySelectorAll('ol.issues li.issue').length,
    list: async (events) => {
      // a title without the hidden "(limited series)" and the "Patreon" tag
      const txt = el => { if (!el) return ''; const c = el.cloneNode(true); c.querySelectorAll('.sr, .sub, .patreon-tag').forEach(x => x.remove());
        return c.textContent.replace(/\s+/g, ' ').trim(); };
      const issue = li => ({title: txt(li.querySelector('.issue-title')), year: Number(((li.querySelector('.year') || {}).textContent || '').replace(/\D/g, '').slice(0, 4)) || null});
      const issues = d => [...d.querySelectorAll('ol.issues li.issue')].map(issue).filter(x => x.title);
      const items = [], links = [];
      for (const li of document.querySelectorAll('ol.issues > li')) {
        if (li.classList.contains('issue')) { const x = issue(li); if (x.title) items.push(x); }
        else if (li.classList.contains('evrow')) {
          const a = li.querySelector('.ev-line a[href], a[href]'); if (!a) continue;
          const ev = {title: txt(a), url: new URL(a.getAttribute('href'), location.href).href, count: Number(((li.querySelector('.tip') || {}).textContent || '').match(/(\d+)\s+issue/)?.[1]) || 0, added: 0};
          links.push(ev);
          if (events && new URL(ev.url).origin === location.origin) {
            try { const r = await fetch(ev.url); if (r.ok) { const got = issues(new DOMParser().parseFromString(await r.text(), 'text/html')); ev.added = got.length; items.push(...got); } }
            catch (e) { /* told below: added stays 0 */ }
          }
        }
      }
      return {name: txt(document.querySelector('main h1, h1')), items, events: links, locked: !!document.querySelector('[data-locked], .lockcard'), order: !!document.querySelector('ol.issues')};
    }
  };
  const cbSite = () => RULES.get().comicbookreadingorders.site;
  /** The path of a comicbookreadingorders.com link, or null if it's a link to somewhere else. */
  function cbPath(s) {
    const h = cbSite().split('//')[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), m = String(s).trim().match(new RegExp(`^(?:https?://)?(?:www\\.)?(?:${h}|comicbookreadingorders\\.com)(?=[/?#]|$)([^?#\\s]*)`, 'i'));
    return m ? m[1] || '/' : null;
  }
  /** The site gives each issue's year and names later volumes ("Avengers Vol. 5 #1"); Batcave has "Avengers
      (2012-2015)", so the row keeps the volume in its name but searches as "Avengers", and the years pick the right one. */
  function cbPlan(name, rows, url) {
    const seen = new Set(), items = [];
    for (const r of rows) {
      const k = r.title.toLowerCase() + '|' + r.year; if (seen.has(k)) continue; seen.add(k);      // an event lists an issue the order already has
      items.push({ title: r.title, date: r.year ? Date.UTC(r.year, 0, 1) / 1000 : null });          // 1 January: only a year that hasn't started is "not out"
    }
    const p = build(name, items, url);
    for (const g of Object.values(p.groups)) { const t = g.name.replace(/\s+Vol(?:ume)?\.?\s*\d+\b/gi, ' ').replace(/\s+/g, ' ').trim(); if (t && t !== g.name) g.title = t; }
    return p;
  }
  async function loadCb(path, events) {
    return withSite(async () => {
      const url = cbSite() + path;
      say('Reading the order from Comic Book Reading Orders');
      await sGo(url); await sUntil(CBRO.ready);
      let d = await sEval(CBRO.list, false);
      if (d.locked && !d.items.length) { for (let i = 0; i < 12 && !(await sEval(CBRO.count)); i++) await sleep(500); d = await sEval(CBRO.list, false); }
      if (!d.items.length) throw new Error(d.locked ? 'That reading order is only for the site\u2019s Patreon supporters, so there\u2019s no list to read. The ones without a Patreon tag work.'
        : 'There\u2019s no reading order on that page. Open one on comicbookreadingorders.com (a guide, event or character) and paste its link.');
      if (events && d.events.length) { say(`Adding the ${d.events.length} event${d.events.length === 1 ? '' : 's'} it links to`); d = await sEval(CBRO.list, true, 90000); }
      // a list with its events is numbered differently, so it gets its own name and folder
      const p = cbPlan(d.name + (d.events.some(e => e.added) ? ' (with events)' : ''), d.items, url);
      p.events = d.events;
      keepOld(p); plans[p.name] = p; save(); say('');
      return p;
    });
  }
  /** A list read again keeps the matches and choices made before. */
  function keepOld(p) {
    const old = plans[p.name];
    if (old) for (const [k, g] of Object.entries(p.groups)) { const o = old.groups && old.groups[k]; if (o) for (const f of ['include', 'match', 'candidates', 'status', 'year', 'found', 'extra']) if (o[f] !== undefined && o[f] !== null) g[f] = o[f]; }
  }
  function build(name, items, url) {
    const p = { name: name || 'Reading List', url, items: [], groups: {}, made: Date.now() };
    items.forEach((it, i) => {
      const [series, num] = splitTitle(it.title);
      p.items.push({ pos: i + 1, title: it.title, series, num, date: it.date, href: it.href || '' });
      const g = p.groups[series] = p.groups[series] || { name: series, annual: isAnnual(series), count: 0, first_href: it.href || '', year: null, include: !COLLECTED.test(it.title), match: null, candidates: [], status: '' };
      g.count++; if (g.year === null) g.year = yearOf(it.date);
    });
    years(p); return p;
  }
  function years(p) {
    for (const g of Object.values(p.groups)) g.first_year = g.last_year = null;
    for (const it of p.items) { const y = yearOf(it.date), g = p.groups[it.series]; if (y && g) { g.first_year = g.first_year === null ? y : Math.min(g.first_year, y); g.last_year = g.last_year === null ? y : Math.max(g.last_year, y); } }
  }
  const comicId = h => ((h || '').match(/\/comic\/(\d+)/) || [])[1] || null;
  const mixes = its => { const seen = new Set(); for (const it of its) { if (seen.has(it.num)) return true; seen.add(it.num); } const ys = its.map(it => yearOf(it.date)).filter(Boolean); return ys.length > 0 && Math.max(...ys) - Math.min(...ys) > 15; };

  async function load(url, events) {
    url = url.trim();
    const cb = cbPath(url); if (cb) return loadCb(cb, events);
    if (!/leagueofcomicgeeks\.com\/.*\/lists\//i.test(url)) throw new Error('That isn\u2019t a reading list link. It should be a page on comicbookreadingorders.com, or look like leagueofcomicgeeks.com/profile/<name>/lists/<number>/<title>.');
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url.replace(/^\/+/, '');
    return withSite(async () => {
      say('Reading the list from League of Comic Geeks');
      await sGo(url); await sUntil(PAGE.ready);
      for (let last = -1, i = 0; i < 40; i++) { const n = await sEval(PAGE.count); if (n === last) break; last = n; await sleep(1200); }
      const d = await sEval(PAGE.list);
      if (!d.items.length) throw new Error('No issues found on that list page.');
      const p = build(d.name, d.items, url);
      const gs = Object.values(p.groups);
      for (const [i, g] of gs.entries()) {                    // which volume: the series' start year
        if (!g.first_href) continue;
        say(`Checking which volume each series is (${i + 1} of ${gs.length})`);
        try { const info = await sEval(PAGE.issueSeries, g.first_href, 30000); g.locg_series = info.series || ''; if (info.start && !g.annual) g.year = info.start; } catch (e) { /* keep the date's year */ }
      }
      keepOld(p);
      await volumes(p);
      plans[p.name] = p; save(); say('');
      return p;
    });
  }
  /** LoCG calls every volume "The Amazing Spider-Man #1"; Batcave has a series per volume. Split them. */
  async function volumes(p) {
    let split = false;
    for (const name of Object.keys(p.groups)) {
      const g = p.groups[name], its = p.items.filter(it => it.series === name);
      if (its.length < 2 || !mixes(its) || !its.every(it => it.href)) continue;
      say(`${name}: checking which volume each of its ${its.length} issues is from`);
      const vols = []; let todo = [...its];
      try {
        for (let k = 0; k < 40 && todo.length; k++) {
          const info = await sEval(PAGE.issueSeries, todo[0].href, 30000), sid = ((info.series || '').match(/\/series\/(\d+)/) || [])[1];
          if (!sid) break;
          const ids = new Set(); let start = null;
          for (let off = 0; off < 6000; off += 140) { const b = await sEval(PAGE.seriesIssues, [sid, off], 30000); if (b.length && start === null) start = yearOf(b[0].date); b.forEach(x => ids.add(comicId(x.href))); if (b.length < 140) break; }
          const mine = todo.filter(it => ids.has(comicId(it.href))); const use = mine.length ? mine : [todo[0]];
          vols.push([start || info.start, use]); todo = todo.filter(it => !use.includes(it));
        }
      } catch (e) { continue; }
      if (todo.length) vols.push([null, todo]);
      if (vols.length < 2) continue;
      split = true; const tpl = Object.assign({}, g); delete p.groups[name];
      for (const [start, vi] of vols) {
        let key = start ? `${name} (${start})` : name; while (p.groups[key]) key += '*';
        p.groups[key] = Object.assign({}, tpl, { name: key, title: name, count: vi.length, first_href: vi[0].href, year: start || g.year, match: null, candidates: [], status: '', found: null });
        for (const it of vi) it.series = key;
      }
    }
    if (split) { const order = {}; for (const it of p.items) if (!(it.series in order)) order[it.series] = it.pos; p.groups = Object.fromEntries(Object.entries(p.groups).sort((a, b) => (order[a[0]] || 0) - (order[b[0]] || 0))); years(p); }
  }

  /* ---- finding each series on Batcave ---- */
  async function match(g) {
    const seen = new Set(), cs = [];
    const qs = queries(g);
    for (const [i, q] of qs.entries()) {
      for (const c of await bcSearch(q, 1)) if (!seen.has(c.url)) { seen.add(c.url); const x = cand(c); x.score = scoreCand(g, x); cs.push(x); }
      if (i + 1 >= (qs.must || 0) && confident(cs)) break;
    }
    cs.sort((a, b) => b.score - a.score); g.candidates = cs.slice(0, 12);
    const best = cs[0], pick = c => ({ title: c.title, name: c.name, year: c.year, url: c.url });
    if (confident(cs)) { g.match = pick(best); g.status = 'matched'; }
    else if (best && best.score >= 0.6) { g.match = pick(best); g.status = 'check'; }
    else { g.match = null; g.status = 'not found'; }
  }
  const SKIP = new Set(['the', 'a', 'an', 'of', 'and', 'in', 'on', 'vs', 'series', 'mini', 'limited', 'micro', 'microseries', 'special', 'one', 'shot', 'vol', 'volume']);
  const lacksSub = (g, t) => { const n = gtitle(g); if (!n.includes(':')) return false; const w = normTitle(n.split(':').slice(1).join(':')).split(' ').filter(x => x && !SKIP.has(x) && !/^\d+$/.test(x)); const have = new Set(normTitle(t || '').split(' ')); return w.length > 0 && !w.some(x => have.has(x)); };
  /** Check the match really has the issues; else try the next few results and keep the best. */
  async function verify(p, g) {
    const pick = c => ({ title: c.title, name: c.name, year: c.year, url: c.url });
    let opts = g.match ? [g.match] : [];
    if (g.status !== 'confirmed') {
      for (const c of g.candidates || []) if ((c.score || 0) >= 0.5 && c.fits !== false && !opts.some(o => o.url === c.url)) opts.push(pick(c));
      const wrong = opts.filter(o => lacksSub(g, o.title) && Object.values(p.groups).some(x => x !== g && (x.match || {}).url === o.url));
      if (wrong.length) { opts = opts.filter(o => !wrong.includes(o)); if (!opts.length) { g.match = null; g.status = 'not found'; g.found = [0, itemsOf(p, g, true).length]; return; } if (wrong.includes(g.match)) { g.match = opts[0]; g.status = 'check'; } }
    }
    const its = itemsOf(p, g, true), tried = [];
    for (const o of opts.slice(0, 4)) {
      say(`${g.name}: checking ${o.title}`);
      const bc = await bcList(o.url), have = its.filter(it => lookup(it, g, bc));
      tried.push({ have: have.length, o, missing: its.filter(it => !have.includes(it)).map(it => it.title) });
      if (have.length === its.length) break;
    }
    if (!tried.length) return;
    const ts = o => ((g.candidates || []).find(c => c.url === o.url) || {}).title_score ?? (o.url === (g.match || {}).url ? 1 : 0);
    const cur = tried.find(t => t.o.url === (g.match || {}).url);
    const pool = cur && cur.have > 0 ? [cur, ...tried.filter(t => t !== cur && t.have > cur.have && ts(t.o) >= ts(cur.o) - 0.01)] : tried;
    const best = pool.reduce((a, b) => (b.have > a.have || (b.have === a.have && ts(b.o) > ts(a.o))) ? b : a);
    g.found = [best.have, its.length]; g.missing = best.missing.slice(0, 50);
    if (best.o.url !== (g.match || {}).url) { g.match = best.o; if (g.status !== 'confirmed') g.status = 'check'; }
    g.extra = [];
    // Legacy numbers: Batcave files Fantastic Four (1998) #500-588 under the 1961 series, and
    // Amazing Spider-Man (1998) #500-700 under 1963. Look in other series with the same name for
    // numbers higher than the main page goes, even when the main page has none of the list.
    if (best.missing.length) {
      const main = await bcList(best.o.url), extras = [], top = topNum(main);
      const higher = its.some(it => !lookup(it, g, main) && /^\d+(\.\d+)?$/.test(it.num) && top !== null && +it.num > top);
      const same = (g.candidates || []).filter(c => c.url !== best.o.url && (c.title_score || 0) >= 0.96);
      if (higher && !same.length) {           // the older series wasn't in the first page of results
        say(`${g.name}: looking for other ${gtitle(g)} series (legacy numbers)`);
        try { for (const c of await bcSearch(gtitle(g), 3)) { const x = cand(c); x.score = scoreCand(g, x); if (x.url !== best.o.url && (x.title_score || 0) >= 0.96 && !same.some(y => y.url === x.url)) same.push(x); } } catch (e) {}
      }
      for (const c of higher ? same : []) {
        say(`${g.name}: checking ${c.title} for higher numbers`);
        const x = await bcList(c.url), gained = its.filter(it => !lookupAll(it, g, main, extras) && lookupAll(it, g, main, [...extras, x]));
        if (gained.length) { extras.push(x); g.extra.push({ title: c.title, url: c.url }); if (!(g.candidates || []).some(y => y.url === c.url)) (g.candidates = g.candidates || []).push(c); }
        if (g.extra.length >= 3) break;
      }
      if (g.extra.length) { const still = its.filter(it => !lookupAll(it, g, main, extras)); g.found = [its.length - still.length, its.length]; g.missing = still.map(it => it.title).slice(0, 50); }
      if (g.extra.length && !best.have) {     // nothing on the main series: point straight at the older one
        const [first, ...rest] = g.extra, c = (g.candidates || []).find(x => x.url === first.url) || first;
        g.match = pick(c); g.extra = rest;
        const m2 = await bcList(first.url), x2 = []; for (const r of rest) x2.push(await bcList(r.url));
        const still = its.filter(it => !lookupAll(it, g, m2, x2)); g.found = [its.length - still.length, its.length]; g.missing = still.map(it => it.title).slice(0, 50);
        if (g.status !== 'confirmed') g.status = 'check';
      }
    }
    g.trade = null;
    if (!g.found[0] && !g.annual && g.match) {                // no issues, but maybe the whole series as a trade
      const t = tradesOnly(await bcList(g.match.url));
      if (t) { g.trade = t; g.found = [its.length, its.length]; g.missing = []; g.extra = []; say(`${g.name}: only as a trade on Batcave (${t.map(x => x.title).join(', ')})`); }
    }
    if (!g.found[0]) { g.extra = []; if (g.status !== 'confirmed') g.status = 'not found'; return; }
    if (g.status === 'not found') g.status = 'check';
    const c = (g.candidates || []).find(x => x.url === (g.match || best.o).url) || {}, close = g.first_year && c.year && Math.abs(c.year - g.first_year) <= 1;
    if (g.status === 'check' && g.found[0] === g.found[1] && ((c.title_score || 0) >= 0.96 || ((c.title_score || 0) >= 0.85 && close))) g.status = 'matched';
  }
  async function findAll(p, redo) {
    if (L.busy) return; L.busy = 'find'; paint();
    try {
      const gs = Object.values(p.groups).filter(g => g.include);
      const todo = gs.filter(g => redo || !['matched', 'confirmed'].includes(g.status) || !g.found || g.found[0] < g.found[1]);
      for (const [i, g] of todo.entries()) {
        if (L.stop) break;
        const out = itemsOf(p, g, true).length;
        if (!out) { if (!['matched', 'confirmed'].includes(g.status)) g.status = 'upcoming'; g.found = [0, 0]; continue; }
        if (g.status === 'upcoming') g.status = '';
        say(`Finding ${g.name} on Batcave (${i + 1} of ${todo.length})`);
        try { if (redo || !['matched', 'confirmed'].includes(g.status) || (g.status === 'matched' && g.found && g.found[0] < g.found[1])) await match(g); if (g.match || (g.candidates || []).length) await verify(p, g); }
        catch (e) { if (g.status !== 'confirmed') g.status = 'not found'; g.why = errText(e); }
        save(); paint();
      }
    } finally { L.busy = ''; L.stop = false; say(''); save(); }
  }

  /* ---- downloading ---- */
  const width = p => Math.max(4, String(p.items.length).length);
  const fileOf = (p, it) => `${String(it.pos).padStart(width(p), '0')} - ${fileSafe(it.title)}`;
  /** A trade standing in for a series: numbered where the series' first issue is. */
  const tradeFile = (p, it, t) => `${String(it.pos).padStart(width(p), '0')} - ${fileSafe(t.title.replace(PART_RE, '').trim())}`;
  /** The list's files in reading order, a trade once in place of its series' issues. */
  function listFiles(p, want) {
    const out = [], seen = new Set();
    for (const it of p.items.filter(x => want.includes(x))) {
      const g = p.groups[it.series];
      if (g && g.trade && g.match) { if (!seen.has(g.name)) { seen.add(g.name); for (const t of g.trade) out.push(tradeFile(p, it, t)); } }
      else out.push(fileOf(p, it));
    }
    return out;
  }
  async function download(p) {
    if (L.busy) return; L.busy = 'get'; paint();
    try {
      const dir = fileSafe(p.name), want = p.items.filter(it => p.groups[it.series] && p.groups[it.series].include && isOut(it));
      let names = []; try { names = JSON.parse(Native.comicsIn(dir) || '[]'); } catch (e) { /* none yet */ }
      const have = new Set(names.map(n => n.replace(/\.\w{2,4}$/, '').toLowerCase()));
      const S = { src: 'Batcave', title: p.name, dir, meta: {}, url: p.url, list: true }, xs = [], missing = [], traded = new Set();
      for (const [n, it] of want.entries()) {
        if (L.stop) break;
        const file = fileOf(p, it), g = p.groups[it.series];
        if (g.trade && g.match) {                              // the series only as a trade: that, once
          if (traded.has(g.name)) continue; traded.add(g.name);
          for (const t of g.trade) { const f = tradeFile(p, it, t); if (have.has(f.toLowerCase())) continue;
            xs.push({ kind: 'trade', label: t.title.replace(PART_RE, ''), file: f, hrefs: t.hrefs, num: null, meta: { series: gtitle(g).replace(/\s*\(\d{4}\)\s*$/, ''), year: g.match.year } }); }
          continue;
        }
        if (have.has(file.toLowerCase())) continue;
        if (!g.match) { missing.push(it.title); continue; }
        say(`Finding the issues: ${n + 1} of ${want.length}`);
        const main = await bcList(g.match.url), extras = [];
        for (const x of g.extra || []) extras.push(await bcList(x.url));
        const hrefs = lookupAll(it, g, main, extras);
        if (!hrefs) { missing.push(it.title); continue; }
        xs.push({ kind: 'issue', label: it.title, file, hrefs, num: parseFloat(it.num) || null, meta: { series: gtitle(g).replace(/\s*\(\d{4}\)\s*$/, ''), number: it.num, year: g.match.year } });
      }
      p.missing = missing; save();
      if (typeof ORDERS === 'object') ORDERS.fromList(p, dir, listFiles(p, want));
      if (xs.length) queue(S, xs); else toast(missing.length ? `Nothing to download: ${missing.length} not found on Batcave` : 'Everything on this list is in your library.');
    } finally { L.busy = ''; L.stop = false; say(''); }
  }

  /* ---- screens ---- */
  const ST = { matched: ['ok', 'Found'], confirmed: ['ok', 'Found (you chose it)'], check: ['info', 'Probably right: check it'], 'not found': ['x', 'Not found on Batcave'], upcoming: ['again', 'Not out yet'], '': ['find', 'Not searched yet'] };
  screens.rl = () => {
    const saved = Object.values(plans).sort((a, b) => (b.made || 0) - (a.made || 0));
    return title('Reading lists', 1) + `<form id="rlq" class="scr-form" novalidate><input name="u" type="url" inputmode="url" enterkeyhint="go" placeholder="comicbookreadingorders.com/\u2026" aria-label="Reading list link" autocomplete="off"><button class="btn hot" ${L.busy ? 'disabled' : ''}>Open</button></form>
      <p class="soft" style="padding:0 var(--pad) 10px">Paste a reading order from comicbookreadingorders.com or a list from leagueofcomicgeeks.com. Longbox finds each series on Batcave and downloads the issues in reading order.</p>
      <div style="padding:0 var(--pad) 10px"><button class="line" role="switch" aria-checked="${!!L.events}" data-act="rlev"><span>Add linked events<small class="soft" style="display:block;font-weight:400">Some orders say \u201cRead Infinity here\u201d. This puts that event\u2019s issues in their place.</small></span><span class="sw"></span></button></div>
      ${L.note ? `<p class="soft scr-note">${esc(L.note)}</p>` : ''}${L.err ? `<p class="soft scr-bad">${esc(L.err)}</p>` : ''}
      ${saved.map(p => row('list', p.name, `${p.items.length} issues \u00b7 ${Object.keys(p.groups).length} series`, `data-act="rlopen" data-n="${esc(p.name)}"`)).join('')}${queueLine()}`;
  };
  /** The events an order links to that aren't in this list. */
  function leftOut(p) {
    const ev = (p.events || []).filter(e => !e.added); if (!ev.length) return '';
    return `<p class="soft" style="padding:0 var(--pad) 10px">Not in this list: ${esc(ev.map(e => e.title + (e.count ? ` (${e.count} issues)` : '')).join(', '))}. ${(p.events.length > ev.length || / \(with events\)$/.test(p.name)) ? 'Longbox couldn\u2019t read them.' : 'To add them in their place, turn on Add linked events and open the link again.'}</p>`;
  }
  /** Everything on a list that needs a look: series not found, series missing some issues,
      matches worth checking, and issues a download couldn't find. Beside the list on a wide
      screen, a fold-out above it on a phone. Tap one to fix it. */
  function problems(p) {
    const name = p.name, MAX = window.innerWidth >= 1100 ? 12 : 6, list = xs => xs.length ? `<ul>${xs.slice(0, MAX).map(t => `<li>${esc(t)}</li>`).join('')}${xs.length > MAX ? `<li class="more">and ${xs.length - MAX} more</li>` : ''}</ul>` : '';
    const entry = (g, kind, why, missing) => `<button class="rl-prob" data-act="rlgroup" data-n="${esc(name)}" data-g="${esc(g.name)}"><b>${esc(g.name)}</b><small class="${kind}">${esc(why)}</small>${list(missing || [])}</button>`;
    const inc = Object.values(p.groups).filter(g => g.include), out = [], counts = { bad: 0, part: 0, check: 0 };
    for (const g of inc) {
      const [have, need] = g.found || [];
      const missing = (g.missing || []).slice();
      if (g.status === 'not found') { counts.bad++; out.push([0, entry(g, 'bad', g.why ? `Not found: ${g.why}` : `Not found on Batcave \u00b7 none of its ${need || g.count} issue${(need || g.count) === 1 ? '' : 's'}`)]); }
      else if (need && have < need) { counts.part++; out.push([1, entry(g, 'bad', `${need - have} of ${need} missing${g.match ? ' from ' + g.match.title : ''}`, missing)]); }
      else if (g.status === 'check') { counts.check++; out.push([2, entry(g, 'warn', `Probably right: check it${g.match ? ' \u00b7 ' + g.match.title : ''}`)]); }
    }
    const dl = p.missing || [];
    const total = out.length + (dl.length ? 1 : 0);
    const bits = [counts.bad && `${counts.bad} not found`, counts.part && `${counts.part} missing some issues`, counts.check && `${counts.check} to check`, dl.length && `${dl.length} didn\u2019t download`].filter(Boolean).join(' \u00b7 ');
    const wide = window.innerWidth >= 1100, opened = wide || L.sideOpen;
    return `<details class="rl-side" id="rlside" ${opened ? 'open' : ''}><summary>${ic(total ? 'info' : 'ok')}<span><b>${total ? 'Needs a look' : 'Nothing needs a look'}</b>${bits ? `<small>${esc(bits)}</small>` : ''}</span>${ic('down')}</summary>
      ${dl.length ? `<div class="rl-prob"><b>Not on Batcave when downloading</b><small class="bad">${dl.length} issue${dl.length === 1 ? '' : 's'}</small>${list(dl)}</div>` : ''}
      ${out.sort((a, b) => a[0] - b[0]).map(x => x[1]).join('')}
      ${total ? '<p class="soft rl-tip">Tap a series to pick another Batcave series or paste its page.</p>' : `<p class="soft rl-tip">${inc.some(g => !g.status) ? 'Some series haven\u2019t been searched yet.' : 'Every series was found.'}</p>`}</details>`;
  }
  document.addEventListener('toggle', e => { if (e.target.id === 'rlside') L.sideOpen = e.target.open; }, true);
  screens.rlplan = name => {
    const p = plans[name]; if (!p) return title('Reading lists', 1) + '<p class="empty soft">This list was removed.</p>';
    const gs = Object.values(p.groups), inc = gs.filter(g => g.include), out = p.items.filter(it => p.groups[it.series] && p.groups[it.series].include && isOut(it)).length;
    const counts = {}; for (const g of inc) { const k = g.status || ''; counts[k] = (counts[k] || 0) + 1; }
    const sum = Object.entries(counts).map(([k, n]) => `${n} ${(ST[k] || ST[''])[1].toLowerCase()}`).join(' \u00b7 ');
    return title(p.name, 1) + `<p class="soft" style="padding:0 var(--pad) 10px">${p.items.length} issues, ${gs.length} series${sum ? ' \u00b7 ' + esc(sum) : ''}</p>
      <div class="btns" style="padding:0 var(--pad) 12px">${L.busy ? `<button class="btn" data-act="rlstop">Stop</button>` : `<button class="btn" data-act="rlfind" data-n="${esc(name)}">${inc.some(g => g.status) ? 'Find again' : 'Find on Batcave'}</button><button class="btn hot" data-act="rlget" data-n="${esc(name)}" ${inc.some(g => g.match) ? '' : 'disabled'}>Download ${out} issue${out === 1 ? '' : 's'}</button>`}</div>
      ${L.note ? `<p class="soft scr-note">${esc(L.note)}</p>` : ''}${leftOut(p)}${queueLine()}
      <div class="rl-cols">${problems(p)}<div class="rl-main">${gs.map(g => { const [i, t] = ST[g.status || ''] || ST['']; return row(g.include ? i : 'x', g.name, [g.include ? t : 'Skipped', g.trade ? `${g.found[1]} issue${g.found[1] === 1 ? '' : 's'}, only as ${g.trade.length === 1 ? 'a trade' : g.trade.length + ' trades'}` : g.found && g.found[1] ? `${g.found[0]} of ${g.found[1]} issue${g.found[1] === 1 ? '' : 's'}` : `${g.count} issue${g.count === 1 ? '' : 's'}`, g.match ? '\u2192 ' + g.match.title : ''].filter(Boolean).join(' \u00b7 '), `data-act="rlgroup" data-n="${esc(name)}" data-g="${esc(g.name)}"`); }).join('')}</div></div>
      <div class="btns" style="padding:16px var(--pad)"><button class="btn quiet" data-act="rldrop" data-n="${esc(name)}">Remove this list</button></div>`;
  };
  function groupSheet(p, g) {
    open(`<h2>${esc(g.name)}</h2><p class="soft" style="margin:6px 0 12px">${g.count} issue${g.count === 1 ? '' : 's'} on the list${g.first_year ? `, ${g.first_year}${g.last_year && g.last_year !== g.first_year ? '\u2013' + g.last_year : ''}` : ''}.${g.trade ? ` Batcave only has it as ${g.trade.length === 1 ? 'a trade' : 'trades'}, so ${g.trade.length === 1 ? 'that\u2019s' : 'those are'} downloaded instead: ${esc(g.trade.map(t => t.title.replace(PART_RE, '').trim() + (t.parts > 1 ? ` (${t.parts} parts, joined)` : '')).join(', '))}.` : ''}${g.missing && g.missing.length ? ` Not on Batcave: ${esc(g.missing.slice(0, 4).join(', '))}${g.missing.length > 4 ? '\u2026' : ''}` : ''}</p>
      <button class="line" role="switch" aria-checked="${!!g.include}" data-act="rlinc" data-n="${esc(p.name)}" data-g="${esc(g.name)}"><span>Download this series</span><span class="sw"></span></button>
      <div class="menu"><b style="display:block;padding-top:12px">Which Batcave series is it?</b>
      ${(g.candidates || []).slice(0, 8).map((c, i) => `<button data-act="rlpick" data-n="${esc(p.name)}" data-g="${esc(g.name)}" data-i="${i}"><span style="flex:1">${esc(c.title)}</span>${g.match && g.match.url === c.url ? ic('ok') : ''}</button>`).join('') || '<p class="soft">No search results yet. Tap Find on Batcave.</p>'}</div>
      <form id="rlpaste" novalidate class="scr-form" style="padding:12px 0 0" data-n="${esc(p.name)}" data-g="${esc(g.name)}"><input name="u" type="url" inputmode="url" placeholder="Or paste its Batcave page" autocomplete="off"><button class="btn">Use</button></form>`, 'rlgroup');
  }
  const planOf = d => plans[d.n], groupOf = d => plans[d.n] && plans[d.n].groups[d.g];
  Object.assign(act, {
    rl: () => { L.err = ''; push('rl', {}); },
    rlev: () => { const f = $('#rlq input[name=u]'), u = f ? f.value : ''; L.events = !L.events; render(true); const n = $('#rlq input[name=u]'); if (n) n.value = u; },
    rlopen: d => push('rlplan', d.n),
    rlfind: d => { const p = planOf(d); if (p) findAll(p); },
    rlget: d => { const p = planOf(d); if (p) download(p); },
    rlstop: () => { L.stop = true; say('Stopping'); },
    rldrop: d => { delete plans[d.n]; save(); pop(); toast('List removed. Downloaded comics stay in your library.'); },
    rlgroup: d => { const p = planOf(d), g = groupOf(d); if (p && g) groupSheet(p, g); },
    rlinc: d => { const p = planOf(d), g = groupOf(d); if (!g) return; g.include = !g.include; save(); groupSheet(p, g); render(true); },
    rlpick: d => { const p = planOf(d), g = groupOf(d); if (!g) return; const c = g.candidates[+d.i]; g.match = { title: c.title, name: c.name, year: c.year, url: c.url }; g.status = 'confirmed'; g.found = null; g.include = true; save(); close(); render(true);
      verify(p, g).then(() => { save(); paint(); }).catch(() => {}); }
  });
  document.addEventListener('submit', e => {
    if (e.target.id === 'rlq') { e.preventDefault(); e.stopImmediatePropagation(); const u = String(new FormData(e.target).get('u') || '');
      L.err = ''; load(u, L.events).then(p => { push('rlplan', p.name); findAll(p); }).catch(err => { L.err = errText(err); say(''); }); }
    if (e.target.id === 'rlpaste') { e.preventDefault(); e.stopImmediatePropagation(); const f = e.target, p = plans[f.dataset.n], g = p && p.groups[f.dataset.g], u = String(new FormData(f).get('u') || '').trim();
      const bl = RULES.bcLink(u), m = bl && bl[2].match(/^\d+-[^\s#?/]+\.html/i); if (!m || !g) return toast('That isn\u2019t a Batcave series page.');
      g.match = { title: u, name: g.name, year: null, url: BCU + '/' + m[0] }; g.status = 'confirmed'; g.include = true; g.found = null; save(); close(); render(true);
      bcSeriesLinks(g.match.url).then(r => { g.match.title = r.title || g.match.title; return verify(p, g); }).then(() => { save(); paint(); }).catch(() => {}); }
  }, true);
  return { plans: () => plans, L, lookup, verify, download, tradesOnly, match, findAll, titleScore, scoreCand, cand, splitTitle, issueMap, queries, cbPath, cbPlan };
})();
