'use strict';
/* ---- Debug log: a record of what Longbox does (Comic Scraper's steps, saves, library scans, errors),
   to see why something didn't work. Settings > Debug log, or Downloads > Debug log. Kept across
   restarts (debuglog.json, last 1500 lines). Loaded before app.js so it catches everything. ---- */

let DBG_SCREEN = null;
const DBG = (() => {
  let lines = []; try { lines = JSON.parse(window.Native && Native.load('debuglog') || '[]'); } catch (e) { lines = []; }
  if (!Array.isArray(lines)) lines = [];
  let saveT = 0;
  const save = () => { clearTimeout(saveT); saveT = setTimeout(() => { try { Native.save('debuglog', JSON.stringify(lines.slice(-1500))); } catch (e) { /* storage full */ } }, 1500); };
  const str = v => { if (typeof v === 'string') return v; try { return JSON.stringify(v); } catch (e) { return String(v); } };
  function log(cat, ...parts) {
    lines.push({ t: Date.now(), c: cat, m: parts.map(str).join(' ').slice(0, 2000) });
    if (lines.length > 2000) lines.splice(0, lines.length - 1500);
    save();
    if (typeof DBG_SCREEN === 'function') DBG_SCREEN();
  }
  addEventListener('error', e => log('error', `${e.message} (${(e.filename || '').split('/').pop()}:${e.lineno})`));
  addEventListener('unhandledrejection', e => log('error', 'Unhandled: ' + str(e.reason && e.reason.message || e.reason)));
  log('app', `Longbox started${window.Native && Native.appVersion ? ' ' + Native.appVersion() : ''}`);
  return { log, lines: () => lines, clear() { lines = []; save(); }, flush() { clearTimeout(saveT); try { Native.save('debuglog', JSON.stringify(lines.slice(-1500))); } catch (e) { /* full */ } } };
})();
const dbg = DBG.log;

/* the screen; added once app.js has made screens and act */
addEventListener('load', () => {
  const D = { f: 'all' };
  const CATS = { all: 'Everything', scraper: 'Comic Scraper', library: 'Library', problems: 'Problems' };
  const inCat = l => D.f === 'all' || (D.f === 'problems' ? l.c === 'error' || /fail|didn.t|not found|missing|isn.t in/i.test(l.m) : D.f === 'scraper' ? ['site', 'scraper', 'save', 'follow', 'list'].includes(l.c) : ['library', 'app'].includes(l.c));
  const tm = t => { const d = new Date(t); return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' + d.toTimeString().slice(0, 8); };
  const info = () => { try { return JSON.parse(Native.debugInfo ? Native.debugInfo() : '{}'); } catch (e) { return {}; } };
  const text = () => { const i = info(); return `Longbox ${i.version || ''} on Android ${i.android || '?'} (${i.model || '?'})\nComics folder: ${i.comics || '?'} (exists: ${i.exists}, can write: ${i.write}, file access: ${i.access}, ${i.freeMB} MB free)\nBooks in library: ${typeof books === 'object' ? books.length : '?'}\n\n` + DBG.lines().map(l => `${tm(l.t)} [${l.c}] ${l.m}`).join('\n'); };
  screens.debug = () => {
    const i = info(), ls = DBG.lines().filter(inCat).slice(-400).reverse();
    return title('Debug log', 1) + `<div class="dbg-facts"><div><span>Longbox</span><b>${i.version ? `${esc(i.version)} on Android ${esc(i.android)}, ${esc(i.model)}` : 'unknown'}</b></div><div><span>Saving in</span><b>${esc(i.comics ? where(i.comics) : 'unknown')}</b></div>
      <div><span>Folder</span><b>${i.comics ? `${i.exists ? 'exists' : 'missing'}, ${i.write ? 'can write' : 'can\u2019t write'}, file access ${i.access ? 'on' : 'off'}, ${esc(String(i.freeMB))} MB free` : 'unknown'}</b></div><div><span>Library</span><b>${books.length} books, ${Object.keys(series).length} series</b></div></div>
      <div class="btns" style="padding:0 var(--pad) 10px"><button class="btn hot" data-act="dbgshare">Share</button><button class="btn" data-act="dbgcopy">Copy</button><button class="btn quiet" data-act="dbgclear">Clear</button></div>
      <form id="dbgdir" class="scr-form"><input name="d" placeholder="Check a folder in Comics, like Teen Titans (2003)" autocomplete="off"><button class="btn">Check</button></form>${D.dir ? `<pre class="dbg-out">${esc(D.dir)}</pre>` : ''}
      <div class="chips" style="padding:4px var(--pad) 8px">${Object.entries(CATS).map(([k, n]) => `<button class="chip${D.f === k ? ' on' : ''}" data-act="dbgf" data-f="${k}" aria-pressed="${D.f === k}"><span>${n}</span></button>`).join('')}</div>
      <div class="dbg">${ls.map(l => `<div class="dbg-l${l.c === 'error' ? ' bad-text' : ''}"><time>${tm(l.t)}</time> <i>${esc(l.c)}</i> ${esc(l.m)}</div>`).join('') || '<p class="soft">Nothing here yet.</p>'}</div>`;
  };
  DBG_SCREEN = () => { const c = stack[stack.length - 1]; if (!R && c && c.s === 'debug') { clearTimeout(DBG_SCREEN.t); DBG_SCREEN.t = setTimeout(() => render(true), 400); } };
  /* what's in a folder, and what the library made of each file */
  function checkDir(d) {
    d = d.trim(); if (!d) return;
    let names = []; try { names = JSON.parse(Native.comicsIn(d) || '[]'); } catch (e) { names = []; }
    const mine = books.filter(b => b.dir.split('/').includes(d));
    const out = [`Comics/${d}: ${names.length} file${names.length === 1 ? '' : 's'} on the phone (this folder and the ones inside it)`];
    for (const n of names.slice(0, 200)) {
      const b = mine.find(x => n.replace(/\.\w{2,4}$/, '') === x.name);
      out.push(`  ${n}  ->  ${b ? `in library, series "${b.series}", ${b.dir.slice(b.dir.indexOf(d))}` : 'NOT in the library (try Settings > Scan again now)'}`);
    }
    if (!names.length) out.push('  (the folder is empty or doesn\u2019t exist)');
    D.dir = out.join('\n'); dbg('library', out[0]);
    render(true);
  }
  Object.assign(act, {
    debug: () => { close(); if (R) leave(); push('debug', {}); },
    dbgf: d => { D.f = d.f; render(true); },
    dbgclear: () => { DBG.clear(); D.dir = ''; render(true); toast('Debug log cleared'); },
    dbgcopy: () => { if (Native.copyText) { Native.copyText(text()); toast('Copied. Paste it to Claude.'); } },
    dbgshare: () => { if (Native.shareText) Native.shareText('Longbox debug log', text()); }
  });
  document.addEventListener('submit', e => { if (e.target.id !== 'dbgdir') return; e.preventDefault(); e.stopImmediatePropagation(); checkDir(String(new FormData(e.target).get('d') || '')); }, true);
});
