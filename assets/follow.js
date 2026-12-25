'use strict';
/* ---- Follow a series: Longbox remembers what the site listed when you followed it, checks once a
   day (when Longbox opens, or from "Check now"), and downloads anything new into the same folder.
   Saved in follows.json: [{key, src, r, title, dir, what, seen: [file names], added, checked, got}] ---- */

const FOLLOW = (() => {
  let list = []; try { list = JSON.parse(Native.load('follows') || '[]'); } catch (e) { list = []; }
  const F = { checking: false, at: '', news: [] };
  const save = () => Native.save('follows', JSON.stringify(list));
  const keyOf = S => S.src + ':' + (S.url || (S.r && S.r.id) || S.title);
  const find = S => list.find(f => f.key === keyOf(S));
  /* what counts as "new" for a follow: the kinds of thing you were getting */
  const kinds = what => what === 'chapters' ? ['chapter'] : what === 'trades' ? ['trade'] : what === 'both' ? ['issue', 'annual', 'trade', 'other'] : ['issue', 'annual'];
  const whatOf = S => S.src !== 'Batcave' ? 'chapters' : S.what === 'both' ? 'both' : S.what === 'trades' ? 'trades' : 'issues';
  const ago = t => { if (!t) return 'not checked yet'; const m = Math.round((Date.now() - t) / 60000); return m < 2 ? 'checked just now' : m < 60 ? `checked ${m} min ago` : m < 1440 ? `checked ${Math.round(m / 60)} h ago` : `checked ${Math.round(m / 1440)} d ago`; };

  function follow(S) {
    if (!S || !S.items || find(S)) return;
    const what = whatOf(S);
    list.push({ key: keyOf(S), src: S.src, r: S.src === 'Batcave' ? { src: 'Batcave', url: S.url } : { src: S.src, id: S.r.id }, title: S.title, dir: S.dir, what,
      seen: S.items.filter(x => kinds(what).includes(x.kind)).map(x => x.file), added: Date.now(), checked: Date.now(), got: 0 });
    save(); toast(`Following ${S.title}. New ${what === 'chapters' ? 'chapters' : what === 'trades' ? 'trades' : 'issues'} will download by themselves.`); render(true);
  }
  function unfollow(key) { list = list.filter(f => f.key !== key); save(); }

  /** Checks every followed series (or one) and downloads what's new. */
  async function check(manual, only) {
    if (F.checking) return; F.checking = true; F.news = []; paint();
    const todo = list.filter(f => !only || f.key === only);
    try {
      for (const f of todo) {
        F.at = f.title; paint();
        const S = { src: f.src, title: f.title, r: f.r, items: null, err: '', what: f.what === 'chapters' ? 'issues' : f.what, every: true, from: '1', to: '1', dir: f.dir };
        try {
          await loadSeries(S); markHave(S);
          const seen = new Set(f.seen), fresh = S.items.filter(x => kinds(f.what).includes(x.kind) && !seen.has(x.file));
          for (const x of S.items) if (!seen.has(x.file)) f.seen.push(x.file);
          f.checked = Date.now(); f.why = '';
          const want = fresh.filter(x => x.st !== 'have');
          if (want.length) { f.got = (f.got || 0) + want.length; F.news.push(...want.map(x => `${f.title} ${x.label}`)); queue(S, want, true); }
        } catch (e) { f.why = errText(e); f.checked = Date.now(); }
        save();
      }
    } finally {
      F.checking = false; F.at = ''; set.followAt = Date.now(); saveSet(); paint();
      const n = F.news.length;
      if (n) {
        const msg = `${n} new: ${F.news.slice(0, 3).join(', ')}${n > 3 ? '\u2026' : ''}`;
        if (document.visibilityState === 'hidden' && Native.tell) Native.tell(`${n} new from series you follow`, msg); else toast(msg);
      } else if (manual) toast('Nothing new yet.');
    }
  }
  const paint = () => { const c = stack[stack.length - 1]; if (!R && c && (c.s === 'following' || c.s === 'scrseries')) render(true); };

  screens.following = () => {
    const rows = list.map(f => row('again', f.title, [f.src, ago(f.checked), f.got ? `${f.got} downloaded so far` : '', f.why ? 'last check failed: ' + f.why : ''].filter(Boolean).join(' \u00b7 '), `data-act="folone" data-k="${esc(f.key)}"`)).join('');
    return title('Series you follow', 1) + `<p class="soft" style="padding:0 var(--pad) 14px">Once a day, when Longbox opens, it checks these and downloads anything new. Downloads carry on with the screen off.</p>
      <div class="bar2" style="padding:0 var(--pad) 12px"><button class="btn hot" data-act="folcheck" ${F.checking || !list.length ? 'disabled' : ''}>${F.checking ? 'Checking\u2026' : 'Check now'}</button>${F.checking && F.at ? `<span class="soft">${esc(F.at)}</span>` : ''}</div>
      ${rows || '<p class="empty soft">You aren\u2019t following anything yet. Open a series in Comic Scraper and tap Follow.</p>'}${queueLine()}`;
  };
  /* the button on a series' Comic Scraper screen */
  function button(S) {
    if (!S || !S.items) return '';
    const f = find(S);
    return f ? `<button class="btn quiet" type="button" data-act="folsheet" data-k="${esc(f.key)}">${ic('ok')}Following</button>` : `<button class="btn" type="button" data-act="folow">${ic('plus')}Follow</button>`;
  }

  Object.assign(act, {
    folow: () => { const S = curS(); if (S) { readForm(S); follow(S); } },
    folsheet: d => { const f = list.find(x => x.key === d.k); if (!f) return;
      open(`<h2>${esc(f.title)}</h2><p class="soft" style="margin:8px 0 16px">${esc(f.src)} \u00b7 ${ago(f.checked)}. New ${f.what === 'chapters' ? 'chapters' : f.what} go to Comics/${esc(f.dir)}.</p>
        <div class="menu"><button data-act="folnow" data-k="${esc(f.key)}">${ic('again')}Check this one now</button><button data-act="folopen" data-k="${esc(f.key)}">${ic('find')}Open in Comic Scraper</button><button class="bad" data-act="folstop" data-k="${esc(f.key)}">${ic('x')}Stop following</button></div>`, 'follow'); },
    folone: d => act.folsheet(d),
    folnow: d => { close(); check(true, d.k); },
    folopen: d => { const f = list.find(x => x.key === d.k); close(); if (f) openSeries(Object.assign({ title: f.title }, f.r)); },
    folstop: d => { unfollow(d.k); close(); toast('Stopped following'); render(true); },
    folcheck: () => check(true),
    following: () => push('following', {})
  });

  // once a day, a little after Longbox opens
  if (list.length && Date.now() - (set.followAt || 0) > 20 * 3600e3) setTimeout(() => { if (!F.checking) check(false); }, 15000);
  return { button, check, list: () => list, idle() {}, F };
})();
