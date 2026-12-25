"""Tests Comic Scraper inside Longbox on a PC, with fake copies of the three sites.

The phone's hidden site browser is played by a second Chromium page that runs exactly the scripts
Site.java would run; plain requests (Native.fetchText) and comic saving (Native.grab) are answered
here. Usage: python3 devtest/scraper_test.py <work dir> <port>   (with DevServer already running)
"""
import asyncio, io, json, os, re, sys, zipfile
from urllib.parse import urlparse, parse_qs, unquote
from playwright.async_api import async_playwright

WORK, PORT = sys.argv[1], sys.argv[2]
COMICS = os.path.join(WORK, 'phone', 'Comics')
SHOTS = os.path.join(WORK, 'shots-scraper')
os.makedirs(SHOTS, exist_ok=True)
res = []
def ok(name, cond, extra=''):
    res.append(bool(cond)); print(('PASS ' if cond else 'FAIL ') + name, '' if cond else extra)

def png(n):          # a tiny real PNG, different per page so the order can be checked
    import zlib, struct
    raw = b''.join(b'\x00' + bytes([n % 256, 40, 90]) * 4 for _ in range(4))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 4, 4, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')

# ---------------------------------------------------------------- fake Batcave
def page(body, title='Batcave'):
    return f'<!doctype html><html><head><title>{title}</title></head><body>{body}</body></html>'
FILLER = ''.join(f'<div class="card"><h2><a href="/{9000 + i}-filler-{i}.html">Filler Series {i} (2016)</a></h2></div>' for i in range(8))
def search_page(start, items, total):
    cards = ''.join(f'<div class="card"><a href="/{u}"><img></a><h2><a href="/{u}">{t}</a></h2><a href="/{u}">Read</a></div>' for u, t in items)
    return page(f'<aside class="sidebar"><a href="/1-sidebar-thing.html">Sidebar Thing (1999)</a></aside><main><div>Your query found {total} answers (Query results {start} - {start + len(items) - 1}):</div>{cards}<section><h3>Popular now</h3>{FILLER}</section></main>')
TT = [('17720-teen-titans-2003.html', 'Teen Titans (2003)')] + [(f'{100 + i}-teen-titans-thing-{i}.html', f'Teen Titans Thing {i} ({1980 + i})') for i in range(1, 10)]
BAT = {
    '/search/teen%20titans': search_page(1, TT[:10], 12),
    '/search/teen%20titans/page/2/': search_page(11, [('201-teen-titans-go.html', 'Teen Titans Go! (2014)'), ('202-new-teen-titans.html', 'The New Teen Titans (1980)')], 12),
    '/search/teen%20titans/page/3/': search_page(1, TT[:10], 12),       # past the end: page 1 again
}
# the series page: issue list in two pages, a "Chapters" tab, a Forward button; a human check first
ENTRIES = [('Teen Titans (2003) Issue #1', 236001), ('Teen Titans (2003) Issue #2', 236002), ('Teen Titans (2003) Issue #3', 236003),
           ('Teen Titans (2003) _Annual 1', 236010), ('Teen Titans (2003) _2017 Edition TPB 1 (Part 1)', 236020),
           ('Teen Titans (2003) _2017 Edition TPB 1 (Part 2)', 236021), ('Teen Titans (2003) _Secret Files 2003', 236030)]
def series_page():
    rows = json.dumps([[t, f'/reader/17720/{n}'] for t, n in ENTRIES])
    return page('''<div id="check">Checking your browser...</div><h1 style="display:none">Teen Titans (2003)</h1>
      <div id="tabs" style="display:none"><span id="desc">Description</span><span id="chap">Chapters (7)</span></div><ul id="list"></ul><div id="pager"></div>
      <script>
      const rows = ''' + rows + ''';
      let pg = 0, opened = false;
      function show() { const part = rows.slice(pg * 4, pg * 4 + 4);
        document.getElementById('list').innerHTML = part.map(([t, h]) => `<li><a href="${h}">${t}</a></li>`).join('');
        document.getElementById('pager').innerHTML = pg === 0 ? '<button id="fw">Forward</button>' : ''; }
      // the "verify you are human" check: the page only appears after it (or after a while)
      setTimeout(() => { document.getElementById('check').remove(); document.querySelector('h1').style.display = ''; document.getElementById('tabs').style.display = '';
        document.getElementById('list').innerHTML = '<a href="/reader/17720/236001">Start Reading</a>'; }, window.__human || 300);
      document.addEventListener('click', e => {
        if (e.target.id === 'chap') { opened = true; setTimeout(show, 200); }
        if (e.target.id === 'fw') { pg = 1; setTimeout(show, 300); } });
      </script>''', 'Read Teen Titans (2003) Comics Online for free')
# a reader page: images load lazily, one more each time you turn the page (arrow key)
def reader_page(n, pages, listed=False):
    imgs = [f'https://batcave.biz/img/{n}/{p:03d}.png' for p in range(1, pages + 1)]
    data = json.dumps(imgs).replace('/', '\\/') if listed else '[]'
    return page('''<div id="r">''' + ''.join(f'<div class="reader__item-wrap{" active" if p == 1 else ""}" data-page="{p}"><img></div>' for p in range(1, pages + 1)) + '''</div>
      <script>var __pages = ''' + data + ''';
      const urls = [...Array(''' + str(pages) + ''')].map((_, i) => 'https://bat' + 'cave.biz/img/''' + str(n) + '''/' + String(i + 1).padStart(3, '0') + '.png'), wraps = [...document.querySelectorAll('.reader__item-wrap')];
      let at = 0; const load = () => { wraps[at].querySelector('img').src = urls[at]; };
      setTimeout(load, 200);
      document.addEventListener('keydown', e => { if (e.key !== 'ArrowRight' || at >= wraps.length - 1) return;
        wraps[at].classList.remove('active'); at++; wraps[at].classList.add('active'); setTimeout(load, 60); });
      </script>''', f'Teen Titans reader {n}')
for t, n in ENTRIES:
    BAT[f'/reader/17720/{n}'] = reader_page(n, 3 if n != 236020 else 4, listed=(n == 236002))
IMAGES = {f'/img/{n}/{p:03d}.png': png(n % 97 + p) for _, n in ENTRIES for p in range(1, 6)}

# ---------------------------------------------------------------- fake MangaDex + WeebCentral (plain requests)
MD_ID, CH = '11111111-2222-3333-4444-555555555555', lambda i: f'aaaaaaaa-0000-0000-0000-{i:012d}'
def md_feed():
    data = []
    for i, (num, group, pages) in enumerate([('1', 'g1', 3), ('1', 'g2', 9), ('2', 'g1', 3), ('2.5', 'g1', 2), (None, 'g1', 2)]):
        data.append({'id': CH(i), 'attributes': {'chapter': num, 'title': 'Oneshot Special' if num is None else '', 'pages': pages, 'externalUrl': None},
                     'relationships': [{'type': 'scanlation_group', 'id': group}]})
    data.append({'id': CH(9), 'attributes': {'chapter': '3', 'title': '', 'pages': 0, 'externalUrl': 'https://mangaplus'}, 'relationships': []})
    return {'data': data, 'total': len(data)}
ULID = '01J76XYG8FNWRR3PHEFKN2NB87'
def wc_chapter(i):
    return f'01M80Q8MNC09ERGH8967YS0Z{i:02d}'
WC_LIST = ''.join(f'''<a href="/chapters/{wc_chapter(i)}" class="x"><span class="me-2"><img src="/static/b.svg"></span><span class="grow"><span class="">{name}</span><span class="link-info"><span>Last Read</span></span></span><time>2026-11-22</time></a>'''
                  for i, name in [(3, 'Chapter 2'), (2, 'Chapter 1.5'), (1, 'Chapter 1')])
WC_SEARCH = '''<article><a href="https://weebcentral.com/series/01J76XYG8FNWRR3PHEFKN2NB87/Teen-Titans-Manga"><h2>Teen Titans &amp; Friends</h2></a>
  <section class="flex"><div>Manga</div> &middot; <div>2019</div> &middot; <div>Ongoing</div></section></article>'''
def text_answer(url):
    u = urlparse(url); q = parse_qs(u.query)
    if u.netloc == 'api.mangadex.org':
        if u.path == '/manga':
            return 200, json.dumps({'data': [{'id': MD_ID, 'attributes': {'title': {'en': 'Teen Titans Go Manga'}, 'year': 2015, 'status': 'completed', 'lastChapter': '3'}}]})
        if u.path == f'/manga/{MD_ID}/feed': return 200, json.dumps(md_feed())
        if u.path == f'/manga/{MD_ID}': return 200, json.dumps({'data': {'attributes': {'title': {'en': 'Teen Titans Go Manga'}}}})
        if u.path.startswith('/at-home/server/'):
            cid = u.path.rsplit('/', 1)[1]
            return 200, json.dumps({'baseUrl': 'https://uploads.example', 'chapter': {'hash': 'h' + cid[-2:], 'data': [f'{p}.png' for p in range(1, 4)], 'dataSaver': []}})
    if u.netloc == 'weebcentral.com':
        if u.path == '/search/data': return 200, WC_SEARCH if 'teen' in q.get('text', [''])[0].lower() else ''
        if u.path == f'/series/{ULID}/full-chapter-list': return 200, WC_LIST
        if u.path == f'/series/{ULID}': return 200, '<h1>Teen Titans &amp; Friends</h1>'
        if u.path.endswith('/images'):
            cid = u.path.split('/')[2]
            return 200, ''.join(f'<img src="https://cdn.example/{cid}/{p}.png" alt="Page {p}">' for p in range(1, 3)) + '<img src="/static/images/broken.jpg" alt="Page 9">'
    return 404, 'not found'

# ---------------------------------------------------------------- the test
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        app = await b.new_context(viewport={'width': 392, 'height': 830}, device_scale_factor=2, has_touch=True, is_mobile=True)
        sitecx = await b.new_context(viewport={'width': 392, 'height': 830})
        site = await sitecx.new_page()
        await app.add_init_script(path='devtest/shim.js')
        pg = await app.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        site.on('pageerror', lambda e: errs.append('site: ' + str(e)))
        calls = {'shown': [], 'grab': [], 'awake': []}

        async def route(r):
            path = urlparse(r.request.url).path
            if path in IMAGES: return await r.fulfill(status=200, body=IMAGES[path], content_type='image/png')
            key = unquote(urlparse(r.request.url).path).replace(' ', '%20')
            if key == '/17720-teen-titans-2003.html': return await r.fulfill(status=200, body=series_page(), content_type='text/html')
            if key in BAT: return await r.fulfill(status=200, body=BAT[key], content_type='text/html')
            if key == '/': return await r.fulfill(status=200, body=page('home'), content_type='text/html')
            await r.fulfill(status=404, body='nope')
        await site.route('https://batcave.biz/**', route)
        await site.goto('about:blank')
        # what Site.java does: LBSite.done(id, json) -> the app's LB.on('site', {req, r: text})
        async def done(id, js): await pg.evaluate("([i, j]) => LB.on('site', {req: i, r: j})", [id, js])
        await site.expose_function('__done', done)
        await site.add_init_script("window.LBSite = {done: (i, j) => window.__done(i, j)}")
        await site.evaluate("window.LBSite = {done: (i, j) => window.__done(i, j)}")

        async def native(op, a, b_, c, d):
            if op == 'go': asyncio.ensure_future(site.evaluate("u => setTimeout(() => location.href = u, 30)", a))
            elif op == 'run':
                js = ("(async()=>{try{const __v=await (" + b_ + ");LBSite.done('" + a + "',JSON.stringify({ok:true,v:(__v===undefined?null:__v)}));}"
                      "catch(e){LBSite.done('" + a + "',JSON.stringify({ok:false,e:String((e&&e.message)||e)}));}})();void 0;")
                async def run():
                    try: await site.evaluate(js)
                    except Exception: pass                      # page navigating: the app times out, like on the phone
                asyncio.ensure_future(run())
            elif op == 'show': calls['shown'].append(bool(a))
            elif op == 'awake': calls['awake'].append(bool(a))
            elif op == 'text':
                code, body = text_answer(b_)
                await pg.evaluate("d => LB.on('stext', d)", {'req': a, 'ok': code < 400, 'code': code, 'text': body})
            elif op == 'grab':
                job = json.loads(b_); calls['grab'].append(job)
                async def save():
                    pages = []
                    for i, u in enumerate(job['pages']):
                        pth = urlparse(u).path
                        pages.append(IMAGES.get(pth) or png(len(u) + i))
                        await pg.evaluate("d => LB.on('sprogress', d)", {'req': a, 'done': i + 1, 'total': len(job['pages'])})
                    d = os.path.join(COMICS, job['dir']); os.makedirs(d, exist_ok=True)
                    with zipfile.ZipFile(os.path.join(d, job['name'] + '.cbz'), 'w') as z:
                        for i, data in enumerate(pages): z.writestr(f'{i + 1:03d}.png', data)
                    await asyncio.sleep(0.05)
                    await pg.evaluate("d => LB.on('sdone', d)", {'req': a, 'file': job['name'] + '.cbz', 'missing': 0})
                asyncio.ensure_future(save())
            return None
        await pg.expose_function('__native', native)
        await app.add_init_script("""(() => { const go = () => { if (!window.Native) return setTimeout(go, 5);
          const n = (op, a, b, c, d) => window.__native(op, a ?? null, b ?? null, c ?? null, d ?? null);
          Object.assign(Native, { siteGo: u => n('go', u), siteRun: (i, e) => n('run', i, e), siteForget() {}, siteShow: on => n('show', on),
            keepAwake: on => n('awake', on), fetchText: (r, u, br, ref) => n('text', r, u, br, ref), grab: (r, j) => n('grab', r, j),
            comicsIn: d => JSON.stringify((window.__have || {})[d] || []) }); }; go(); })()""")
        J, w = pg.evaluate, pg.wait_for_timeout
        shot = lambda n: pg.screenshot(path=f'{SHOTS}/{n}.png')
        async def until(js, ms=30000):
            for _ in range(ms // 100):
                if await J(js): return True
                await w(100)
            return False

        await pg.goto(f'http://localhost:{PORT}/'); await w(1500)
        await pg.evaluate("set.saveAsked = true; saveSet()")       # the "where should downloads go?" question is tested in features_test
        await J("act.tab({t:'get'})"); await w(300); await shot('01-get')
        ok('Comic Scraper row on Get comics', await J("!!document.querySelector('[data-act=scr]')"))
        await J("act.scr()"); await w(300)
        await pg.fill('#scrq input[name=q]', 'teen titans'); await pg.press('#scrq input[name=q]', 'Enter')
        ok('search finishes', await until("SCR.results !== null && !SCR.searching", 60000))
        r = await J("SCR.results.map(x => [x.src, x.title])")
        bat = [t for s, t in r if s == 'Batcave']
        ok('Batcave: all 12 results over 2 pages', len(bat) == 12, bat)
        ok('Batcave: no filler or sidebar', not any('Filler' in t or 'Sidebar' in t for t in bat), bat)
        ok('MangaDex result', ['MangaDex', 'Teen Titans Go Manga'] in r, r)
        ok('WeebCentral result, name decoded', ['WeebCentral', 'Teen Titans & Friends'] in r, r)
        await shot('02-results')

        # --- Batcave series with a human check first
        await site.add_init_script("window.__human = 14000")
        await J("act.scropen({i: SCR.results.findIndex(x => x.title === 'Teen Titans (2003)')})")
        ok('series opens', await until("(stack.at(-1).a.items || stack.at(-1).a.err) && true", 90000), await J("stack.at(-1).a.err"))
        S = "stack.at(-1).a"
        ok('human check: site browser shown, then hidden', calls['shown'][:1] == [True] and calls['shown'][-1] is False, calls['shown'])
        kinds = await J(f"{S}.items.map(x => [x.kind, x.label, x.file, x.hrefs.length])")
        ok('issues, annual, trade (2 parts as one), special', [k[0] for k in kinds] == ['issue', 'issue', 'issue', 'annual', 'trade', 'other'], kinds)
        ok('trade named and joined', ['trade', '2017 Edition TPB 01', 'Teen Titans (2003) - 2017 Edition TPB 01', 2] in kinds, kinds)
        ok('series title from the page', await J(f"{S}.title") == 'Teen Titans (2003)', await J(f"{S}.title"))
        await shot('03-series')
        # trades only
        await J("act.scrwhat({w:'trades'})"); await w(300); await shot('04-trades')
        await pg.click('#scrd button.btn.hot')
        ok('trade downloads', await until(f"{S}.items.find(x => x.kind === 'trade').st === 'done'", 90000), await J(f"{S}.items.find(x => x.kind === 'trade')"))
        g = calls['grab'][-1]
        ok('trade: both parts\' pages in order, one file', g['name'] == 'Teen Titans (2003) - 2017 Edition TPB 01' and len(g['pages']) == 7 and g['pages'][0].endswith('/236020/001.png') and g['pages'][4].endswith('/236021/001.png'), (g['name'], g['pages']))
        ok('trade saved in its series folder', os.path.exists(os.path.join(COMICS, 'Teen Titans (2003)', 'Teen Titans (2003) - 2017 Edition TPB 01.cbz')))
        # issues 2 to 3 (issue 2 lists its images in the page code, issue 3 needs page turning)
        await J("act.scrwhat({w:'issues'})"); await w(200)
        await pg.fill('#scrd input[name=from]', '2'); await pg.fill('#scrd input[name=to]', '3')
        await pg.click('#scrd button.btn.hot')
        ok('issues 2 and 3 download', await until(f"{S}.items.filter(x => x.kind === 'issue' && x.num >= 2).every(x => x.st === 'done')", 90000))
        names = [c['name'] for c in calls['grab']]
        ok('only 2 and 3 fetched', names[-2:] == ['Teen Titans (2003) #002', 'Teen Titans (2003) #003'] and len(names) == 3, names)
        ok('issue 3: every page found by turning pages', len(calls['grab'][-1]['pages']) == 3 and calls['grab'][-1]['pages'][2].endswith('/236003/003.png'), calls['grab'][-1]['pages'])
        ok('kept awake while downloading', calls['awake'] and calls['awake'][0] is True and calls['awake'][-1] is False, calls['awake'])
        await shot('05-done')
        # already in the library
        await J("window.__have = {'Teen Titans (2003)': ['Teen Titans (2003) #001.cbz']}; markHave(stack.at(-1).a); render(true)")
        ok('a comic already in the folder is marked', await J(f"{S}.items[0].st") == 'have')
        await pg.fill('#scrd input[name=from]', '1'); await pg.fill('#scrd input[name=to]', '1'); await pg.click('#scrd button.btn.hot'); await w(400)
        ok('and not downloaded again', len(calls['grab']) == 3, len(calls['grab']))
        await J("LB.back()"); await w(300)

        # --- MangaDex
        await J("act.scropen({i: SCR.results.findIndex(x => x.src === 'MangaDex')})")
        ok('MangaDex chapters', await until(f"{S}.items || {S}.err", 30000), await J(f"{S}.err"))
        ch = await J(f"{S}.items.map(x => [x.label, x.file, x.id])")
        ok('one version per chapter, busiest group, oneshot last, MangaPlus skipped', [c[0] for c in ch] == ['Chapter 1', 'Chapter 2', 'Chapter 2.5', 'Oneshot Special'] and ch[0][2].endswith('000000000000'), ch)
        ok('chapter file names', [c[1] for c in ch][:3] == ['Teen Titans Go Manga Ch. 001', 'Teen Titans Go Manga Ch. 002', 'Teen Titans Go Manga Ch. 002.5'], ch)
        await pg.fill('#scrd input[name=from]', '2'); await pg.fill('#scrd input[name=to]', '2'); await pg.click('#scrd button.btn.hot')
        ok('2 to 2 also gets 2.5', await until(f"{S}.items.filter(x => x.num >= 2).every(x => x.st === 'done')", 30000))
        g = calls['grab'][-2:]
        ok('MangaDex pages from its image server, plain requests', all(x['pages'][0].startswith('https://uploads.example/data/') and x['browser'] is False for x in g), g)
        await shot('06-mangadex'); await J("LB.back()"); await w(300)

        # --- WeebCentral, by pasting a chapter link
        await pg.fill('#scrq input[name=q]', f'https://weebcentral.com/chapters/{wc_chapter(1)}')
        BAT_CH = f'/chapters/{wc_chapter(1)}'
        orig = text_answer
        globals()['text_answer'] = lambda u: (200, f'<a href="https://weebcentral.com/series/{ULID}/Teen-Titans-Manga">s</a>') if urlparse(u).path == BAT_CH else orig(u)
        await pg.press('#scrq input[name=q]', 'Enter')
        ok('WeebCentral chapter link opens its series', await until(f"stack.at(-1).s === 'scrseries' && ({S}.items || {S}.err)", 30000), await J(f"{S}.err"))
        wc = await J(f"{S}.items.map(x => [x.label, x.file])")
        ok('oldest first, 1.5 kept', [x[0] for x in wc] == ['Chapter 1', 'Chapter 1.5', 'Chapter 2'], wc)
        await J(f"act.scrone({{f: {S}.items[0].file}})")
        ok('WeebCentral chapter downloads', await until(f"{S}.items[0].st === 'done'", 30000))
        g = calls['grab'][-1]
        ok('WeebCentral pages (no placeholder image), browser cookies, chapter as referer', g['pages'] == [f'https://cdn.example/{wc_chapter(1)}/1.png', f'https://cdn.example/{wc_chapter(1)}/2.png'] and g['browser'] and g['ref'].endswith(wc_chapter(1)), g)
        await shot('07-weebcentral')

        # --- Batcave link pasted, dark mode look
        await J("LB.back()"); await w(200)
        await J("window.__night=true;LB.on('night',true)"); await J("act.tab({t:'get'})"); await w(300); await J("act.scr()"); await w(300); await shot('08-dark')
        print('page errors:', errs); print(sum(res), 'of', len(res), 'passed'); await b.close()
        ok('no page errors', not errs, errs)

asyncio.run(main())
