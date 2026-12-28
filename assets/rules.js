'use strict';
/* ---- Site rules: the parts of Batcave, MangaDex and WeebCentral that change (addresses, which links on a
   reader page are the pages), shared with the Comic Scraper app: rules/sites.json in its GitHub repository.
   Longbox fetches it when it opens and keeps the last good copy (rules.json). It is data only: every value is
   checked (addresses must be https, patterns must compile) and anything wrong is ignored, so a bad edit falls
   back to the built-in rules. Keep DEFAULTS the same as the Comic Scraper app's rules.py. ---- */

const RULES = (() => {
  const URL = 'https://raw.githubusercontent.com/JashtonColon/Comic-Scraper/main/rules/sites.json';
  const DEFAULTS = {
    format: 1, updated: '2026-12-27', notice: '',
    batcave: { site: 'https://batcave.biz', hosts: ['batcave.biz'], pageImage: 'batcave', pageLinksIgnore: 'android-chrome|apple-touch|favicon|/logo|/icons?/|/static/', searchPages: 10 },
    mangadex: { api: 'https://api.mangadex.org', site: 'https://mangadex.org' },
    weebcentral: { site: 'https://weebcentral.com' },
    leagueofcomicgeeks: { site: 'https://leagueofcomicgeeks.com' },
    comicbookreadingorders: { site: 'https://comicbookreadingorders.com' }
  };
  const copy = o => JSON.parse(JSON.stringify(o));
  const site = v => typeof v === 'string' && /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/i.test(v.trim().replace(/\/+$/, '')) ? v.trim().replace(/\/+$/, '') : null;
  const host = v => typeof v === 'string' && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(v.trim()) ? v.trim().toLowerCase() : null;
  const pattern = v => { if (typeof v !== 'string' || v.length > 300) return null; try { new RegExp(v); return v; } catch (e) { return null; } };
  /** The usable rules from a downloaded file, or null if it isn't one (same as rules.py's clean). */
  function clean(raw) {
    if (!raw || typeof raw !== 'object' || raw.format !== 1) return null;
    const out = copy(DEFAULTS), b = raw.batcave && typeof raw.batcave === 'object' ? raw.batcave : {};
    if (typeof raw.updated === 'string') out.updated = raw.updated.slice(0, 40);
    if (typeof raw.notice === 'string') out.notice = raw.notice.trim().slice(0, 300);
    if (site(b.site)) out.batcave.site = site(b.site);
    if (Array.isArray(b.hosts)) { const h = b.hosts.slice(0, 10).map(host).filter(Boolean); if (h.length) out.batcave.hosts = h; }
    const own = out.batcave.site.split('//')[1]; if (!out.batcave.hosts.includes(own)) out.batcave.hosts.unshift(own);
    if (typeof b.pageImage === 'string' && /^[\w.-]{2,40}$/.test(b.pageImage)) out.batcave.pageImage = b.pageImage;
    if (pattern(b.pageLinksIgnore)) out.batcave.pageLinksIgnore = b.pageLinksIgnore;
    if (Number.isInteger(b.searchPages) && b.searchPages >= 1 && b.searchPages <= 30) out.batcave.searchPages = b.searchPages;
    for (const [name, keys] of [['mangadex', ['api', 'site']], ['weebcentral', ['site']], ['leagueofcomicgeeks', ['site']], ['comicbookreadingorders', ['site']]]) {
      const part = raw[name] && typeof raw[name] === 'object' ? raw[name] : {};
      for (const k of keys) if (site(part[k])) out[name][k] = site(part[k]);
    }
    return out;
  }
  let cur = copy(DEFAULTS), from = 'built in';
  function use(r, where) {
    cur = r; from = where;
    // the addresses scraper.js uses
    BCU = r.batcave.site; MD = r.mangadex.api; WC = r.weebcentral.site;
  }
  try { const saved = clean(JSON.parse(Native.load('rules') || 'null')); if (saved) use(saved, 'saved copy from ' + saved.updated); } catch (e) { /* built in */ }
  /** Fetch from GitHub (quietly). */
  async function refresh() {
    try {
      const d = await text(URL + '?t=' + Math.floor(Date.now() / 60000));
      if (!d.ok) { dbg('app', `Couldn\u2019t get the site rules from GitHub (error ${d.code}); using the ${from} ones`); return false; }
      let raw; try { raw = JSON.parse(d.text); } catch (e) { raw = null; }
      const r = clean(raw);
      if (!r) { dbg('error', 'The site rules on GitHub aren\u2019t valid; using the ' + from + ' ones'); return false; }
      Native.save('rules', JSON.stringify(r)); use(r, 'GitHub, ' + r.updated);
      dbg('app', `Site rules from GitHub (${r.updated})${r.notice ? '. Notice: ' + r.notice : ''}`);
      return true;
    } catch (e) { dbg('app', 'Couldn\u2019t get the site rules: ' + (e && e.message || e)); return false; }
  }
  /** Does this text contain a link to Batcave (any of its addresses)? The match's host and path. */
  function bcLink(s) {
    const hs = cur.batcave.hosts.map(h => h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    return String(s).match(new RegExp(`(?:https?://)?(?:www\\.)?(${hs})/([^\\s#?]+)`, 'i'));
  }
  return { get: () => cur, source: () => from, clean, refresh, bcLink, js: () => ({ image: cur.batcave.pageImage, ignore: cur.batcave.pageLinksIgnore }), DEFAULTS, URL };
})();

/* ---- Check the sites: a quick look at each one, to tell whether a problem is the site or Longbox ---- */
const SITECHECK = (() => {
  const C = { busy: false, res: null };
  async function run() {
    if (C.busy) return; C.busy = true; C.res = []; sheetNow();
    const r = RULES.get(), t = () => Date.now();
    const step = async (name, fn) => {
      const t0 = t(); let ok = false, what = '';
      try { [ok, what] = await fn(); } catch (e) { ok = false; what = errText(e); }
      C.res.push({ name, ok, what: `${what} (${((t() - t0) / 1000).toFixed(1)} s)` }); dbg(ok ? 'app' : 'error', `Check the sites: ${name}: ${what}`); sheetNow();
    };
    await step('Batcave', async () => { const res = await Promise.race([bcSearch('batman', 1), new Promise((_, no) => setTimeout(() => no(new Error('no answer within 60 seconds')), 60000))]);
      return res.length ? [true, `searching works (${res.length} results for \u201cbatman\u201d)`] : [false, 'the search page loaded but showed no results']; });
    await step('MangaDex', async () => { const d = await mdGet('/manga', { title: 'one piece', limit: 1 }); return d.data && d.data.length ? [true, 'its API works'] : [false, 'its API answered but found nothing']; });
    await step('WeebCentral', async () => { const l = await wcSearch('one piece'); return l.length ? [true, `searching works (${l.length} results)`] : [false, 'searching found nothing']; });
    await step('League of Comic Geeks', async () => { const d = await text(r.leagueofcomicgeeks.site + '/', true); return d.ok || [403, 503].includes(d.code) ? [true, d.ok ? 'up' : 'up; it asks the browser to verify you\u2019re human, which Longbox handles'] : [false, `answered with error ${d.code}`]; });
    await step('Comic Book Reading Orders', async () => { const d = await text(r.comicbookreadingorders.site + '/', true); return d.ok || [403, 503].includes(d.code) ? [true, 'up'] : [false, `answered with error ${d.code}`]; });
    C.res.push({ name: 'Site rules', ok: true, what: 'from ' + RULES.source() + (r.notice ? '. Notice: ' + r.notice : '') });
    C.busy = false; sheetNow();
  }
  function sheetNow() {
    const rows = (C.res || []).map(x => `<div class="chk${x.ok ? '' : ' bad'}">${x.ok ? ic('ok') : ic('x')}<div><b>${esc(x.name)}</b><small class="soft">${esc(x.what)}</small></div></div>`).join('');
    const bad = (C.res || []).filter(x => !x.ok).map(x => x.name);
    const html = `<h2>Check the sites</h2><p class="soft" style="margin:6px 0 10px">${C.busy ? 'Checking\u2026' : bad.length ? `Problems with ${esc(bad.join(', '))}. That\u2019s the site, not Longbox: try again later.` : 'All the sites are working.'}</p><div class="chks">${rows}</div>${C.busy ? '' : '<button class="btn wide" data-act="sitecheck" style="margin-top:12px">Check again</button>'}`;
    if (sheet.classList.contains('open') && sheet.dataset.name === 'sitecheck') $('#sheet .card').innerHTML = html; else open(html, 'sitecheck');
  }
  addEventListener('load', () => {
    act.sitecheck = () => run();
    setTimeout(() => RULES.refresh().then(ok => { if (ok && !R) { const c = stack[stack.length - 1]; if (c && c.s === 'scr') render(true); } }), 3000);
    setInterval(() => RULES.refresh(), 24 * 3600e3);
  });
  return { run, C };
})();
