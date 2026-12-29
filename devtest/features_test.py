"""Tests Longbox 1.3's features against fake sites and a stand-in for the phone side:
comic details (ComicInfo.xml), Follow, background downloads, Comic Geeks reading lists, reading orders,
next issue at the end, two pages side by side, mark series read, storage, Google Drive sync, and
downloads from the Comic Scraper PC app's shared library.
Run after test.py:  python3 devtest/features_test.py /tmp/lb 8124"""
import asyncio, json, os, sys, zipfile, time
from urllib.parse import urlparse, unquote, parse_qs
from playwright.async_api import async_playwright

# the fake Batcave / MangaDex / WeebCentral from scraper_test.py
_src = open(os.path.join(os.path.dirname(__file__), 'scraper_test.py')).read().split('# ---------------------------------------------------------------- the test')[0]
exec(_src)
SHOTS = sys.argv[1] + '/shots'

# Batcave's series page gets details, like the real one's info box
_plain_series = series_page
def series_page():
    return _plain_series().replace('<ul id="list">', '<ul class="info"><li>Publisher: DC Comics</li><li>Writer: Geoff Johns</li><li>Artist: Mike McKone</li><li>Year: 2003</li></ul>'
        '<div class="desc">The Teen Titans regroup after the events of Graduation Day, with Robin, Wonder Girl and Kid Flash training the next generation of heroes at Titans Tower in San Francisco.</div><ul id="list">')
def empty_search(): return search_page(1, [], 0).replace('found 0 answers (Query results 1 - 0)', 'found 0 answers')

# League of Comic Geeks: a reading list (2003 dates), each comic's page, nothing else
T2003 = 1059696000          # 2003-08-01
LIST = [('Teen Titans #1', 101, T2003), ('Teen Titans #2', 102, T2003 + 2.6e6), ('Teen Titans Annual #1', 103, T2003 + 3e7),
        ('Teen Titans #3', 104, T2003 + 5e6), ('Teen Titans #99', 105, T2003 + 9e7), ('Teen Titans Vol. 1 TPB', 106, T2003 + 9e7),
        ('Teen Titans #100', 107, 4102444800)]        # not out yet (2100)
def locg_list():
    lis = ''.join(f'<li class="issue" data-parent="0"><a href="/comic/{i}/x">{t}</a><span class="date" data-date="{int(d)}"></span></li>' for t, i, d in LIST)
    return page(f'<ul id="comic-list">{lis}</ul>').replace('<head>', '<head><meta property="og:title" content="Titans Together by someone">')
def locg_comic(i): return page('<a href="/comics/series/111/teen-titans">Series</a> <p>Teen Titans 2003 - 2006</p>')

# comicbookreadingorders.com: the site's own markup, with a small made-up order. One issue has a banner number
# (#2.NOW is Batcave's #2), one row names its volume, one links to an event, and the event repeats an issue.
def cb_issue(t, y, kind='', extra=''):
    sr = f'<span class="sr"> ({kind})</span>' if kind else ''
    return (f'<li class="issue"><label class="check"><input type="checkbox"><span class="sr">Mark {t} as read</span></label><div class="issue-main">'
            f'<span class="issue-title">{t}{sr}</span><span class="year">({y})</span>{extra}</div><a class="read-link" href="https://example.com/1">Read</a></li>')
def cb_page(name, lis, locked=False):
    nav, tag = '<nav><a href="/guides/">Guides</a></nav>', '<span class="sub"><span class="patreon-tag">Patreon</span></span>' if locked else ''
    card = '<div class="lockcard locked">Patreon exclusive</div>' if locked else ''
    return page(f'{nav}<main><h1>{name}{tag}</h1><div id="panel-list"><div class="order-head"{" data-locked" if locked else ""}></div>{card}<ol class="issues">{lis}</ol></div></main>')
CB = {
    '/guides/titans-guide/': cb_page('Titans Guide', '<li class="aside note-row"><p>Start at Teen Titans #1</p></li>' + cb_issue('Teen Titans Vol. 3 #1', 2003, extra='<span class="note"> - First appearance</span>')
        + cb_issue('Teen Titans Vol. 3 #2.NOW', 2003) + '<li class="section"><h2>Part two</h2></li>'
        + '<li class="evrow"><div class="evcard"><label class="check"><span class="sr">Mark Big Event as read</span></label><div class="ev-main"><span class="lab">Event</span>'
          '<p class="ev-line">Read <a href="/dc/events/big-event-reading-order/">Big Event</a> here.</p><span class="tip">2 issues &middot; Titans</span></div></div></li>'
        + cb_issue('Teen Titans Vol. 3 Annual #1', 2006, 'one-shot')),
    '/dc/events/big-event-reading-order/': cb_page('Big Event Reading Order', cb_issue('Teen Titans Vol. 3 #2.NOW', 2003) + cb_issue('Teen Titans Vol. 3 #3', 2003, 'limited series', '<span class="tag-essential">Essential</span>')),
    '/dc/characters/robin-reading-order/': cb_page('Robin Reading Order', '', True),
    '/guides/': page('<nav><a href="/guides/">Guides</a></nav><main><h1>Guides</h1></main>'),
}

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
        calls = {'grab': [], 'bg': [], 'tell': [], 'later': 0, 'to': [], 'put': []}

        async def route(r):
            u = urlparse(r.request.url); path = u.path
            if u.netloc == 'leagueofcomicgeeks.com':
                if '/lists/' in path: return await r.fulfill(status=200, body=locg_list(), content_type='text/html')
                if path.startswith('/comic/'): return await r.fulfill(status=200, body=locg_comic(path.split('/')[2]), content_type='text/html')
                return await r.fulfill(status=200, body=page('<a href="/comics/x">home</a>'), content_type='text/html')
            if u.netloc == 'comicbookreadingorders.com':
                return await r.fulfill(status=200 if path in CB else 404, body=CB.get(path, 'nope'), content_type='text/html')
            if path in IMAGES: return await r.fulfill(status=200, body=IMAGES[path], content_type='image/png')
            key = unquote(path).replace(' ', '%20')
            if key == '/17720-teen-titans-2003.html': return await r.fulfill(status=200, body=series_page(), content_type='text/html')
            if key in BAT: return await r.fulfill(status=200, body=BAT[key], content_type='text/html')
            if key.startswith('/search/'):
                q = unquote(key[8:]).lower().replace('%20', ' ')
                body = search_page(1, [TT[0], ('201-teen-titans-go.html', 'Teen Titans Go! (2014)')], 2) if ('teen titans' in q or 'batman' in q) and 'page/' not in q else empty_search()
                return await r.fulfill(status=200, body=body, content_type='text/html')
            if key == '/': return await r.fulfill(status=200, body=page('home'), content_type='text/html')
            await r.fulfill(status=404, body='nope')
        await site.route('https://batcave.biz/**', route)
        await site.route('https://leagueofcomicgeeks.com/**', route)
        await site.route('https://comicbookreadingorders.com/**', route)
        await site.goto('about:blank')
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
                    except Exception: pass
                asyncio.ensure_future(run())
            elif op == 'text':
                code, body = text_answer(b_)
                await pg.evaluate("d => LB.on('stext', d)", {'req': a, 'ok': code < 400, 'code': code, 'text': body})
            elif op == 'grab':
                job = json.loads(b_); calls['grab'].append(job)
                async def save():
                    for i in range(len(job['pages'])): await pg.evaluate("d => LB.on('sprogress', d)", {'req': a, 'done': i + 1, 'total': len(job['pages'])})
                    dd = os.path.join(COMICS, job['dir']); os.makedirs(dd, exist_ok=True)
                    with zipfile.ZipFile(os.path.join(dd, job['name'] + '.cbz'), 'w') as z:          # what Grab.java does
                        for i, u in enumerate(job['pages']): z.writestr(f'{i + 1:03d}.png', IMAGES.get(urlparse(u).path) or png(len(u) + i))
                        if job.get('info'): z.writestr('ComicInfo.xml', job['info'])
                    await asyncio.sleep(0.05)
                    await pg.evaluate("d => LB.on('sdone', d)", {'req': a, 'file': job['name'] + '.cbz', 'missing': 0})
                asyncio.ensure_future(save())
            elif op == 'bg': calls['bg'].append(a)
            elif op == 'tell': calls['tell'].append([a, b_])
            elif op == 'to': calls['to'].append([b_, c, d])
            return None
        await pg.expose_function('__native', native)
        await app.add_init_script("""(() => { const go = () => { if (!window.Native) return setTimeout(go, 5);
          const n = (op, a, b, c, d) => window.__native(op, a ?? null, b ?? null, c ?? null, d ?? null);
          window.__drv = JSON.parse(sessionStorage.getItem('__drv') || '{"setup":false,"connected":false,"remote":""}'); window.__put = [];
          Object.assign(Native, { siteGo: u => n('go', u), siteRun: (i, e) => n('run', i, e), siteForget() {}, siteShow() {}, keepAwake() {},
            fetchText: (r, u, br, ref) => n('text', r, u, br, ref), grab: (r, j) => n('grab', r, j),
            comicsIn: d => JSON.stringify((window.__have || {})[d] || []),
            bgShow: (t, x, a, b) => n('bg', 'show:' + t), bgStop: () => n('bg', 'stop'), tell: (t, x) => n('tell', t, x),
            later: (id, ms) => { window.__later = (window.__later || 0) + 1; setTimeout(() => LB.on('later', id), ms); },
            downloadTo: (r, u, dir, name) => { n('to', r, u, dir, name); setTimeout(() => LB.on('downloaded', { req: r, file: name }), 50); },
            driveStatus: () => JSON.stringify({ setup: __drv.setup, connected: __drv.connected }),
            driveSetup: (id, s) => id.endsWith('.apps.googleusercontent.com') ? (__drv.setup = true, '') : 'That doesn\\u2019t look like a Google client ID.',
            driveConnect: () => { setTimeout(() => LB.on('drive', { step: 'code', code: 'ABCD-EFGH', url: 'https://www.google.com/device' }), 50); setTimeout(() => { __drv.connected = true; LB.on('drive', { step: 'connected' }); }, 400); },
            driveCancel() {}, driveForget: () => { __drv.connected = false; }, driveOpen: u => { window.__opened = u; },
            driveGet: r => setTimeout(() => LB.on('drivedata', { req: r, ok: true, text: __drv.remote }), 30),
            drivePut: (r, t) => { __put.push(t); setTimeout(() => LB.on('drivedata', { req: r, ok: true }), 30); } }); }; go(); })()""")
        J, w = pg.evaluate, pg.wait_for_timeout
        shot = lambda n: pg.screenshot(path=f'{SHOTS}/{n}.png')
        async def until(js, ms=30000):
            for _ in range(ms // 100):
                if await J(js): return True
                await w(100)
            return False
        async def rescanned():
            await J("rescan()"); await w(900)

        await pg.goto(f'http://localhost:{PORT}/'); await w(1500)
        S = "stack.at(-1).a"

        # ================= comic details, background downloads, Follow =================
        await J("act.tab({t:'get'})"); await w(200)
        ok('Get comics: Follow and Comic Geeks rows', await J("!!document.querySelector('[data-act=following]') && !!document.querySelector('[data-act=rl]')"))
        await J("act.scr()"); await w(200)
        await pg.fill('#scrq input[name=q]', 'https://batcave.biz/17720-teen-titans-2003.html'); await pg.press('#scrq input[name=q]', 'Enter')
        ok('series opens from a link', await until(f"stack.at(-1).s === 'scrseries' && ({S}.items || {S}.err)", 60000), await J(f"{S}.err"))
        m = await J(f"{S}.meta")
        ok('details read from the series page', m.get('publisher') == 'DC Comics' and m.get('writer') == 'Geoff Johns' and m.get('artist') == 'Mike McKone' and 'Titans Tower' in m.get('summary', ''), m)
        ok('Follow button', await until("!!document.querySelector('[data-act=folow]')", 3000))
        await shot('f01-series-follow')
        await J(f"act.scrone({{f: {S}.items[0].file}})")
        ok('first download asks where to save', await J("sheet.dataset.name") == 'savewhere' and 'Phone storage' in await J("$('#sheet').innerText"), await J("$('#sheet').innerText"))
        await shot('f01b-ask-where')
        await J("document.querySelector('[data-act=savehere]').click()")
        ok('issue 1 downloads', await until(f"{S}.items[0].st === 'done'", 60000))
        ok('asked only once', await J("set.saveAsked") is True)
        g = calls['grab'][-1]; info = g.get('info') or ''
        ok('ComicInfo.xml sent with the comic', all(s in info for s in ['<Series>Teen Titans</Series>', '<Number>1</Number>', '<Year>2003</Year>', '<Publisher>DC Comics</Publisher>', '<Writer>Geoff Johns</Writer>', '<Penciller>Mike McKone</Penciller>', '<Web>https://batcave.biz/17720-teen-titans-2003.html</Web>', '<PageCount>3</PageCount>']) and 'Titans Tower' in info, info)
        ok('the phone\'s timers used for waiting', await J("(window.__later || 0) > 3"), await J("window.__later"))
        ok('background notification shown, then stopped', any(x.startswith('show:Downloading comics') for x in calls['bg']) and calls['bg'][-1] == 'stop', calls['bg'][-6:])
        # the notification's Stop button
        await J(f"queue({S}, {S}.items.filter(x => x.kind === 'issue' && x.st !== 'done'))"); await w(150)
        await J("LB.on('bgstop', {})")
        ok('Stop in the notification stops the list', await until("!SCR.running", 60000) and await J(f"{S}.items.filter(x => x.kind === 'issue' && x.st === 'done').length") < 3)
        # follow
        await J("act.folow()"); await w(200)
        f = await J("FOLLOW.list()[0]")
        ok('following: remembers what is there now', f and f['title'] == 'Teen Titans (2003)' and f['what'] == 'issues' and 'Teen Titans (2003) #003' in f['seen'] and f['r']['url'].endswith('17720-teen-titans-2003.html'), f)
        ok('button turns into Following', await J("!!document.querySelector('[data-act=folsheet]')"))
        ENTRIES.append(('Teen Titans (2003) Issue #4', 236004)); BAT['/reader/17720/236004'] = reader_page(236004, 3)
        for p_ in range(1, 6): IMAGES[f'/img/236004/{p_:03d}.png'] = png(236004 % 97 + p_)
        before = len(calls['grab'])
        await J("act.back(); act.following()"); await w(300)
        await shot('f02-following')
        await J("FOLLOW.check(true)")
        ok('a new issue is found and downloaded', await until("!FOLLOW.F.checking && !SCR.running", 90000) and [x['name'] for x in calls['grab'][before:]] == ['Teen Titans (2003) #004'], [x['name'] for x in calls['grab'][before:]])
        ok('only the new one, not the old ones you skipped', len(calls['grab']) == before + 1)
        ok('follow updated', await J("FOLLOW.list()[0].got") == 1 and await J("FOLLOW.list()[0].seen.includes('Teen Titans (2003) #004')"))
        await J("FOLLOW.check(true)"); await until("!FOLLOW.F.checking", 60000); await w(300)
        ok('checking again finds nothing new', len(calls['grab']) == before + 1 and await J("$('#toast').textContent") == 'Nothing new yet.', await J("$('#toast').textContent"))
        await J("document.querySelector('[data-act=folone]').click()"); await w(300)
        await J("document.querySelector('[data-act=folstop]').click()"); await w(300)
        ok('stop following', await J("FOLLOW.list().length") == 0)

        # ================= choosing where downloads go =================
        await J("act.settings()"); await w(300)
        ok('Settings: Save downloads in, with the place', 'Save downloads in' in await J("$('#sheet').innerText") and 'Phone storage \u203a Comics' in await J("$('#sheet').innerText"), await J("$('#sheet').innerText"))
        await J("document.querySelector('#sheet [data-act=savewhere]').click()"); await w(300)
        ok('folder picker in save mode', await J("sheet.dataset.name") == 'folders' and 'Save downloads here' in await J("$('#sheet').innerText"))
        first = await J("JSON.parse(Native.listDirs(at)).map(d => d.path).find(p => !p.endsWith('/Comics'))")
        await J(f"folders({json.dumps(first)})"); await w(200)
        await J("document.querySelector('[data-act=usefolder]').click()"); await w(300)
        ok('chosen folder used and remembered', await J("Native.saveRoot()") == first and await J("set.saveRoot") == first, [first, await J("set.saveRoot")])
        ok('and scanned by the library', await J(f"set.folders.includes({json.dumps(first)}) || set.everywhere"))
        await J(f"act.scr(); openSeries({{src:'Batcave', url:'https://batcave.biz/17720-teen-titans-2003.html', title:'Teen Titans (2003)'}})"); await until(f"stack.at(-1).s === 'scrseries' && {S}.items", 60000); await w(300)
        ok('series screen says where it saves', 'Saved in ' in await J("document.getElementById('view').innerText"), await J("(document.querySelector('.scr-where') || {}).textContent"))
        await J("saveTo('/nope/x')"); await w(200)
        ok('a folder Android refuses is explained', 'doesn\u2019t let Longbox' in await J("$('#toast').textContent") and await J("Native.saveRoot()") == first)
        await J(f"saveTo(Native.defaultComics())"); await w(200)
        ok('back to Phone storage > Comics', await J("set.saveRoot") == '' and (await J("Native.saveRoot()")).endswith('/Comics'))
        await J("act.back()"); await w(200)

        # ================= new books show up by themselves =================
        await J("act.tab({t:'library'})"); await w(300)
        await J("window.__renders = 0; const r0 = render; render = (...a) => { window.__renders++; return r0(...a); }")
        before = await J("books.length")
        src_c = os.path.join(COMICS, 'Harbor Lights', sorted(os.listdir(os.path.join(COMICS, 'Harbor Lights')))[0])
        os.makedirs(os.path.join(COMICS, 'Dropped In'), exist_ok=True)
        import shutil; shutil.copy(src_c, os.path.join(COMICS, 'Dropped In', 'Dropped In #001.cbz'))
        await J("LB.on('changed', 'Dropped In #001.cbz')")
        ok('a comic copied into a folder appears without scanning', await until("books.some(b => b.name === 'Dropped In #001')", 10000) and await J("books.length") == before + 1)
        ok('and the library redrew', await J("window.__renders") >= 1)
        n0 = await J("window.__renders")
        await J("LB.on('changed', 'nothing new')"); await w(1500)
        ok('a change that adds nothing doesn\u2019t redraw', await J("window.__renders") == n0, await J("window.__renders"))
        # several at once: one scan running, one more after it
        for k in (2, 3, 4): shutil.copy(src_c, os.path.join(COMICS, 'Dropped In', f'Dropped In #00{k}.cbz'))
        await J("LB.on('changed','a'); LB.on('changed','b'); LB.on('changed','c')")
        ok('three quick changes: all three books', await until("books.filter(b => b.dir.endsWith('Dropped In')).length === 4", 10000))
        shutil.rmtree(os.path.join(COMICS, 'Dropped In')); await J("LB.on('changed', 'removed')")
        ok('a deleted folder disappears too', await until("!books.some(b => b.dir.endsWith('Dropped In'))", 10000))
        await J("render = r0" if False else "void 0")

        # ================= the Downloads screen =================
        await J("act.tab({t:'get'}); act.scr()"); await w(200)
        await pg.fill('#scrq input[name=q]', 'https://batcave.biz/17720-teen-titans-2003.html'); await pg.press('#scrq input[name=q]', 'Enter')
        await until(f"stack.at(-1).s === 'scrseries' && {S}.items", 60000)
        await J(f"{S}.items.filter(x => x.kind === 'issue' && x.st === 'done').forEach(x => x.st = '')")      # get them again
        await J(f"queue({S}, {S}.items.filter(x => x.kind === 'issue').slice(0, 3))"); await w(100)
        await J("act.tab({t:'library'})"); await w(300)
        ok('progress bar above the tabs on other screens', await J("!!$('#dlbar') && !$('#dlbar').hidden && $('#dlbar').textContent.includes('left')"), await J("$('#dlbar') && $('#dlbar').textContent"))
        await shot('f02b-dlbar')
        await J("$('#dlbar').click()"); await w(300)
        ok('tapping it opens Downloads', await J("stack.at(-1).s") == 'downloads' and await J("$('#dlbar').hidden"))
        t = await J("document.getElementById('view').innerText")
        ok('Downloads shows what is going on', 'Downloads' in t and ('Now' in t or 'Waiting' in t) and 'Stop' in t, t)
        await shot('f02c-downloads')
        ok('it finishes', await until("!SCR.running", 90000))
        await w(400); t = await J("document.getElementById('view').innerText")
        ok('finished ones stay listed after the run', 'Finished' in t and t.count('Teen Titans (2003) #') >= 3 and ' saved' in t and 'Nothing downloading' in t, t)
        ok('bar gone when nothing is downloading', await J("act.tab({t:'home'}), !$('#dlbar') || $('#dlbar').hidden"))
        await J("act.tab({t:'get'})"); await w(200)
        ok('Get comics has a Downloads row', 'saved' in await J("(document.querySelector('[data-act=downloads]') || {}).textContent || ''"))
        # a failed one can be tried again
        await J(f"(() => {{ const q = SCR.log[0]; q.x.st = 'failed'; q.x.why = 'Test failure'; }})()")
        await J("act.downloads()"); await w(300)
        ok('failed one says why', 'Test failure' in await J("document.getElementById('view').innerText"))
        before = len(calls['grab'])
        await J("document.querySelector('[data-act=dlretry]').click()")
        ok('try again downloads it', await until(f"!SCR.running && SCR.log.every(q => q.x.st === 'done')", 60000) and len(calls['grab']) == before + 1)
        await J("document.querySelector('[data-act=dlclear]').click()"); await w(200)
        ok('clear finished', await J("SCR.log.length") == 0 and 'Nothing downloading' in await J("document.getElementById('view').innerText"))
        await J("act.tab({t:'home'})"); await w(200); await J("LB.on('open', 'downloads')"); await w(300)
        ok('the notification opens Downloads', await J("stack.at(-1) && stack.at(-1).s") == 'downloads')
        await J("act.tab({t:'home'})"); await w(200)

        # the reader's code lists the site's icon too: it mustn't spoil the page-link shortcut
        src_fn = await J("BC.sourceUrls.toString()")
        await site.evaluate("""() => { document.body.innerHTML = '<link rel=icon href="https://batcave.biz/android-chrome-192x192.png"><script>var p=["https:\\/\\/img.batcave.biz\\/img\\/18\\/1\\/2\\/1-a.jpg?s=x","https:\\/\\/img.batcave.biz\\/img\\/18\\/1\\/2\\/2-b.jpg?s=y"]</script><img src="https://batcave.biz/templates/x/logo.png">'; }""")
        got_urls = await site.evaluate(f"({src_fn})()")
        ok('page links: site icon and logo left out', got_urls == ['https://img.batcave.biz/img/18/1/2/1-a.jpg?s=x', 'https://img.batcave.biz/img/18/1/2/2-b.jpg?s=y'], got_urls)

        # ================= site rules (shared with the Comic Scraper app) =================
        cs_rules = '/home/claude/cs/rules/sites.json'
        if os.path.exists(cs_rules):
            ok('built-in rules match the Comic Scraper app\u2019s rules/sites.json', await J("RULES.DEFAULTS") == json.load(open(cs_rules)))
        good = await J("JSON.stringify(RULES.clean(RULES.DEFAULTS)) === JSON.stringify(RULES.DEFAULTS)")
        bad = await J("""(() => { const b = JSON.parse(JSON.stringify(RULES.DEFAULTS)); Object.assign(b.batcave, {site: 'http://evil.example/x', pageLinksIgnore: '(unclosed', searchPages: 999, pageImage: 'a b<'}); b.mangadex.api = 'javascript:alert(1)';
          const r = RULES.clean(b); return r.batcave.site === 'https://batcave.biz' && r.batcave.searchPages === 10 && r.batcave.pageImage === 'batcave' && r.mangadex.api === 'https://api.mangadex.org' && RULES.clean({format: 2}) === null && RULES.clean('x') === null; })()""")
        ok('rules: valid file taken, bad values ignored one by one', good and bad)
        # Batcave moves to a new address: old links still work and open at the new one
        await J("""(() => { const m = JSON.parse(JSON.stringify(RULES.DEFAULTS)); m.batcave.site = 'https://batcave.xyz'; m.batcave.hosts = ['batcave.biz']; m.notice = 'Batcave moved to batcave.xyz'; window.__moved = RULES.clean(m); })()""")
        await J("Native.save('rules', JSON.stringify(window.__moved))"); await pg.reload(); await w(1500)
        ok('a saved new address is used after a restart', await J("BCU") == 'https://batcave.xyz' and (await J("RULES.source()")).startswith("saved copy"))
        ok('old links open at the new address', await J("fromLink('https://batcave.biz/17720-teen-titans-2003.html').url") == 'https://batcave.xyz/17720-teen-titans-2003.html' and await J("fromLink('batcave.xyz/reader/17720/236001').reader") == 'https://batcave.xyz/reader/17720/236001')
        await J("act.tab({t:'get'}); act.scr()"); await w(300)
        ok('the notice shows on Comic Scraper', 'Batcave moved to batcave.xyz' in await J("document.getElementById('view').innerText"))
        await shot('f02e-notice')
        await J("Native.save('rules', 'null')"); await pg.reload(); await w(1500)
        ok('back to the built-in rules', await J("BCU") == 'https://batcave.biz' and await J("RULES.source()") == 'built in')
        # Check the sites
        await J("act.tab({t:'get'}); act.scr()"); await w(200)
        await J("document.querySelector('[data-act=sitecheck]').click()")
        ok('Check the sites finishes', await until("!SITECHECK.C.busy && SITECHECK.C.res.length === 6", 90000), await J("SITECHECK.C.res"))
        sres = await J("SITECHECK.C.res.map(x => [x.name, x.ok])")
        ok('it checks each site', [n for n, _ in sres] == ['Batcave', 'MangaDex', 'WeebCentral', 'League of Comic Geeks', 'Comic Book Reading Orders', 'Site rules'], sres)
        ok('Batcave and MangaDex fine here; the fake League of Comic Geeks home page is missing', dict(sres)['Batcave'] and dict(sres)['MangaDex'] and not dict(sres)['League of Comic Geeks'], sres)
        t = await J("$('#sheet').innerText")
        ok('and says which are broken', 'Problems with' in t and 'League of Comic Geeks' in t, t)
        await shot('f02f-sitecheck'); await J("close()"); await w(300)

        # ================= the debug log: a trade, start to finish =================
        await J("DBG.clear()")
        await J("act.tab({t:'get'}); act.scr()"); await w(200)
        await pg.fill('#scrq input[name=q]', 'https://batcave.biz/17720-teen-titans-2003.html'); await pg.press('#scrq input[name=q]', 'Enter')
        await until(f"stack.at(-1).s === 'scrseries' && {S}.items", 60000); await w(300)
        await J("act.scrwhat({w:'trades'})"); await w(200)
        await J("document.querySelector('#scrd .btn.hot').click()")
        await until("!SCR.running", 90000); await w(1500)
        log = await J("DBG.lines().map(l => `[${l.c}] ${l.m}`).join('\\n')")
        has = lambda *xs: all(x in log for x in xs)
        ok('log: what the series page had', has('[scraper] Series “Teen Titans (2003)” (Batcave):', 'trades', 'Folder: Comics/Teen Titans (2003)'), log[:1500])
        ok('log: each trade, its parts and file name', has('[scraper] Trades: 2017 Edition TPB 01 [number 1, 2 parts] -> Teen Titans (2003) - 2017 Edition TPB 01'), log[:3000])
        ok('log: what Download picked', has('[scraper] Download pressed: trades, numbers 1 to 1. Picked 1: 2017 Edition TPB 01', '[scraper] Queued 1 for Comics/Teen Titans (2003)'), log[:3000])
        ok('log: pages per part', has('2017 Edition TPB 01 part 1: 4 pages at https://batcave.biz/reader/17720/236020', 'part 2: 3 pages', '2017 Edition TPB 01: 7 pages found (4 + 3 per part)'), log[:4000])
        ok('log: where it was saved', has('[save] Saving Teen Titans (2003) - 2017 Edition TPB 01.cbz into Comics/Teen Titans (2003)', '[save] Saved Teen Titans (2003) - 2017 Edition TPB 01.cbz'), log[-3000:])
        ok('log: and that it is in the library', has('[library] In the library: Teen Titans (2003) - 2017 Edition TPB 01, in series “Teen Titans (2003)”'), log[-2500:])
        await J("act.debug()"); await w(400)
        t = await J("document.getElementById('view').innerText")
        ok('Debug log screen', 'Debug log' in t and 'Share' in t and 'In the library' in t, t[:500])
        tt = os.path.join(COMICS, 'Teen Titans (2003)')
        await J(f"window.__have = {{'Teen Titans (2003)': {json.dumps([f for _, _, fs in os.walk(tt) for f in fs if f.endswith('.cbz')])}}}")
        await pg.fill('#dbgdir input[name=d]', 'Teen Titans (2003)'); await pg.press('#dbgdir input[name=d]', 'Enter'); await w(300)
        t = await J("document.querySelector('.dbg-out') && document.querySelector('.dbg-out').textContent")
        ok('folder check: files and what the library made of them', t and 'Teen Titans (2003) - 2017 Edition TPB 01.cbz  ->  in library, series "Teen Titans (2003)"' in t, t)
        await J("act.dbgf({f:'problems'})"); await w(200)
        await shot('f02d-debug')
        await J("act.tab({t:'home'})"); await w(200)

        # info card shows the comic's details
        await rescanned()
        tid = await J("(books.find(b => b.name === 'Teen Titans (2003) #001') || {}).id")
        await J(f"info('{tid}')"); await w(700)
        t = await J("$('#sheet').innerText")
        ok('info card: writer, art, publisher, summary', 'Geoff Johns' in t and 'Mike McKone' in t and 'DC Comics' in t and 'Titans Tower' in t, t)
        await shot('f03-info-details'); await J("close()"); await w(300)

        # ================= Comic Geeks reading list =================
        await J("act.tab({t:'get'}); act.rl()"); await w(200)
        await pg.fill('#rlq input[name=u]', 'https://leagueofcomicgeeks.com/profile/someone/lists/123/titans-together'); await pg.press('#rlq input[name=u]', 'Enter')
        ok('list read and matched', await until("stack.at(-1).s === 'rlplan' && !LISTS.L.busy && Object.values(LISTS.plans()['Titans Together'].groups).filter(g => g.include).every(g => g.status)", 120000), await J("LISTS.L"))
        plan = await J("LISTS.plans()['Titans Together']")
        gs = plan['groups']
        ok('list name and items', plan and len(plan['items']) == 7, plan and len(plan['items']))
        ok('series volume from LoCG (2003)', gs['Teen Titans']['year'] == 2003, gs['Teen Titans'])
        ok('TPB skipped by default', gs['Teen Titans Vol. 1 TPB']['include'] is False)
        ok('Teen Titans matched to Teen Titans (2003)', gs['Teen Titans']['match']['url'].endswith('17720-teen-titans-2003.html') and gs['Teen Titans']['status'] in ('matched', 'check'), gs['Teen Titans'])
        ok('3 of 4 released issues found (#99 isn\'t on Batcave)', gs['Teen Titans']['found'] == [3, 4], gs['Teen Titans'].get('found'))
        ok('annual matched inside the main series', gs['Teen Titans Annual']['match'] and gs['Teen Titans Annual']['match']['url'].endswith('17720-teen-titans-2003.html') and gs['Teen Titans Annual']['found'] == [1, 1], gs['Teen Titans Annual'])
        await shot('f04-list')
        before = len(calls['grab'])
        ok('Download button shows when finding is done', await until("!!document.querySelector('[data-act=rlget]:not([disabled])')", 3000))
        await J("document.querySelector('[data-act=rlget]').click()")
        ok('list downloads', await until("!LISTS.L.busy && !SCR.running", 120000) and len(calls['grab']) > before)
        names = [x['name'] for x in calls['grab'][before:]]
        ok('in reading order, numbered, not-out and missing skipped', names == ['0001 - Teen Titans #1', '0002 - Teen Titans #2', '0003 - Teen Titans Annual #1', '0004 - Teen Titans #3'], names)
        ok('saved in a folder named after the list', all(x['dir'] == 'Titans Together' for x in calls['grab'][before:]))
        info = calls['grab'][-1]['info']
        ok('list comics get their own series and number', '<Series>Teen Titans</Series>' in info and '<Number>3</Number>' in info, info)
        ok('missing issue reported', 'Teen Titans #99' in (await J("LISTS.plans()['Titans Together'].missing")))
        ok('a reading order is made from the list', await J("ORDERS.list().some(o => o.id === 'list:Titans Together' && o.items.length === 5 && o.items[0] === 'Titans Together/0001 - Teen Titans #1')"), await J("ORDERS.list()"))
        await rescanned()
        rt = await J("(series['Titans Together'] || []).map(b => b.title)")
        ok('list folder shows in list order', rt[:2] == ['0001 - Teen Titans #1', '0002 - Teen Titans #2'], rt)

        # ================= Comic Book Reading Orders =================
        async def open_list(url, events=False):
            await J("act.tab({t:'get'}); act.rl()"); await w(200)
            if bool(await J("!!LISTS.L.events")) != events: await J("document.querySelector('[data-act=rlev]').click()"); await w(200)
            await pg.fill('#rlq input[name=u]', url); await pg.press('#rlq input[name=u]', 'Enter')
        await open_list('comicbookreadingorders.com/guides/titans-guide/?x=1#start')
        ok('order read and matched', await until("stack.at(-1).s === 'rlplan' && !LISTS.L.busy && LISTS.plans()['Titans Guide'] && Object.values(LISTS.plans()['Titans Guide'].groups).every(g => g.status)", 60000), await J("LISTS.L"))
        plan = await J("LISTS.plans()['Titans Guide']"); gs = plan['groups']
        ok('issues in the page\u2019s order, without labels or notes', [i['title'] for i in plan['items']] == ['Teen Titans Vol. 3 #1', 'Teen Titans Vol. 3 #2.NOW', 'Teen Titans Vol. 3 Annual #1'], plan['items'])
        ok('volume kept in the row, searched without it', gs['Teen Titans Vol. 3']['title'] == 'Teen Titans' and gs['Teen Titans Vol. 3']['first_year'] == 2003, gs)
        ok('#2.NOW found as #2, annual found', gs['Teen Titans Vol. 3']['found'] == [2, 2] and gs['Teen Titans Vol. 3 Annual']['found'] == [1, 1], gs)
        t = await J("document.getElementById('view').innerText")
        ok('says which event was left out', 'Not in this list: Big Event (2 issues)' in t and 'Add linked events' in t, t)
        await shot('f04b-cbro')
        before = len(calls['grab'])
        await until("!!document.querySelector('[data-act=rlget]:not([disabled])')", 3000); await J("document.querySelector('[data-act=rlget]').click()"); await w(500)
        ok('order downloads', await until("!LISTS.L.busy && !SCR.running", 120000))
        names = [(x['dir'], x['name']) for x in calls['grab'][before:]]
        ok('numbered in reading order in its own folder', names == [('Titans Guide', '0001 - Teen Titans Vol. 3 #1'), ('Titans Guide', '0002 - Teen Titans Vol. 3 #2.NOW'), ('Titans Guide', '0003 - Teen Titans Vol. 3 Annual #1')], names)
        ok('a reading order is made from it', await J("ORDERS.list().some(o => o.id === 'list:Titans Guide' && o.items.length === 3)"))
        await open_list('https://comicbookreadingorders.com/guides/titans-guide/', True)
        ok('with events: its own list', await until("!LISTS.L.busy && !!LISTS.plans()['Titans Guide (with events)']", 60000), await J("LISTS.L"))
        got = await J("LISTS.plans()['Titans Guide (with events)'].items.map(i => i.title)")
        ok('event issues go where the link is, repeats left out', got == ['Teen Titans Vol. 3 #1', 'Teen Titans Vol. 3 #2.NOW', 'Teen Titans Vol. 3 #3', 'Teen Titans Vol. 3 Annual #1'], got)
        await until("!LISTS.L.busy", 60000)
        await open_list('https://comicbookreadingorders.com/dc/characters/robin-reading-order/')
        ok('Patreon-only order: says so', await until("/Patreon supporters/.test(LISTS.L.err || '')", 30000), await J("LISTS.L.err"))
        await shot('f04c-cbro-locked')
        await open_list('https://comicbookreadingorders.com/guides/')
        ok('a page with no order: says so', await until("/no reading order on that page/.test(LISTS.L.err || '')", 30000), await J("LISTS.L.err"))
        ok('look-alike links refused', await J("[LISTS.cbPath('https://comicbookreadingorders.com.evil.example/x'), LISTS.cbPath('https://evil.example/comicbookreadingorders.com/')].every(x => x === null)"))
        ok('#1.MU stays a different comic from #1', await J("normNum('1.MU') !== '1' && normNum('34.1') === '34.1' && bcKey('Avengers (2012) Issue #24.NOW')[1] === '24' && bcKey('Avengers (2012) Issue #24')[1] === '24'"))
        await J("LISTS.L.events = false; delete LISTS.plans()['Titans Guide']; delete LISTS.plans()['Titans Guide (with events)']")

        # ================= reading orders =================
        await J("act.tab({t:'library'})"); await w(200)
        ok('Reading orders button in the library', await J("!!document.querySelector('[data-act=orders]')"))
        hl = await J("series['Harbor Lights'].map(b => b.id)"); rs = await J("series['Red Static'].map(b => b.id)")
        await J("act.orders()"); await w(200); await J("act.ordnew()"); await w(300)
        await pg.fill('#ordform input[name=n]', 'Lights and Static'); await pg.press('#ordform input[name=n]', 'Enter'); await w(300)
        oid = await J("ORDERS.list()[0].id")
        ok('new reading order opens', await J("stack.at(-1).s") == 'order' and await J("ORDERS.list()[0].name") == 'Lights and Static')
        for bid in [hl[0], rs[0], hl[1]]:
            await J(f"info('{bid}')"); await w(250); await J(f"act.ordadd({{id:'{bid}'}})"); await w(200); await J(f"act.ordput({{o:'{oid}', id:'{bid}'}})"); await w(150)
        await J("close(); render(true)"); await w(300)
        ok('three books added from info cards', await J(f"ORDERS.list().find(o => o.id === '{oid}').items.length") == 3)
        await J("act.ordedit()"); await w(100); await J(f"act.ordmove({{o:'{oid}', i:'2', d:'-1'}})"); await w(100)
        order_ids = await J(f"ORDERS.list().find(o => o.id === '{oid}').items.map(k => (books.find(b => ORDERS.keyOf(b) === k) || {{}}).id)")
        ok('moved up', order_ids == [hl[0], hl[1], rs[0]], order_ids)
        await shot('f05-order-edit'); await J("act.ordedit()"); await w(100)
        # read from the order: the end goes to the order's next book, by turning the page
        await J(f"document.querySelector('[data-act=read][data-id=\"{hl[1]}\"]').click()"); await until("R && R.n > 0", 10000)
        await J("R.i = R.n - 1; show(); turn(1)"); await w(400)
        ok('end card names the next book in the order', await J("$('.over.end') && $('.over.end').innerText.includes('Next up in Lights and Static')") and await J("R.next.id") == rs[0])
        await shot('f06-end-next')
        await J("LB.on('key', '1')"); await w(800)
        ok('turning the page again opens it', await J("R && R.b.id") == rs[0] and await J("R.order") == oid)
        await J("leave()"); await w(300)

        # ================= import a reading order (JSON) =================
        await J("act.back ? act.tab({t:'library'}) : 0"); await J("act.orders()"); await w(200)
        nd = len(await J("window.__dl"))
        js = {'name': 'Night Shift', 'issues': [{'series': 'Red Static', 'number': 1}, 'Harbor Lights #2', {'series': 'Nobody Has This', 'year': 1996, 'number': '1'}, {'series': 'The Harbor Lights', 'number': '1'}]}
        await J("document.querySelector('[data-act=ordimport]').click()"); await w(300); await shot('f06b-import')
        await pg.fill('#ordpaste textarea', '{oops'); await pg.click('#ordpaste button'); await w(150)
        ok('bad JSON is explained and the sheet stays', 'JSON' in await J("$('.ord-err').textContent") and await J("sheet.classList.contains('open')"))
        await pg.set_input_files('#ordfile', {'name': 'x.json', 'mimeType': 'application/json', 'buffer': json.dumps(js).encode()}); await w(400)
        im = await J("ORDERS.list().find(o => o.id === 'json:Night Shift').items.map(k => (ORDERS.find(k) || {}).id || null)")
        ok('import finds the comics you have, in order', im == [rs[0], hl[1], None, hl[0]], im)
        t = await J("document.getElementById('view').innerText")
        ok('and shows the missing one', 'You have 3 of 4' in t and 'Nobody Has This (1996) #1' in t and 'Not on this phone' in t, t); await shot('f06c-imported')
        ok('next skips the missing one', await J(f"ORDERS.next('json:Night Shift', byId['{hl[1]}']).id") == hl[0])
        await J("act.back ? act.back({}) : pop()"); await w(100); await J("act.ordimport()"); await w(200)
        await pg.fill('#ordpaste textarea', '```json\n' + json.dumps(js) + '\n```'); await pg.click('#ordpaste button'); await w(300)
        ok('importing it again updates it', await J("ORDERS.list().filter(o => o.name === 'Night Shift').length") == 1)
        ok('importing downloads nothing', len(await J("window.__dl")) == nd)
        real = await J('''() => { const keep = books, B = (id, dir, name) => ({ id, dir, name, title: name, no: null });
          books = [B('a', '/c/Batman (2016)', 'Batman (2016) #001.cbz'), B('b', '/c/Batman (2011)', 'Batman (2011) #001.cbz'), B('c', '/c/Batman (2011)/Trades', 'Batman Vol 2.cbz'), B('d', '/c/Batman (2011)/Annuals', 'Batman Annual #001.cbz'),
            B('e', '/c/Batman/Long Halloween', 'LongHalloween_003.cbr'), B('f', '/c/Saga', '004.cbz'), B('g', '/c/x', 'Avengers 034 (2014).cbz'), B('h', '/c/x', 'Batman - Year One.cbz'), B('i', '/c/Some List', '0007 - Hulk #1.MU.cbz'), B('j', '/c/Fate', 'Fate-stay night #1.cbz')];
          const r = ['Batman (2011) #1', 'Batman (2016) #1', 'Batman (1940) #1', 'Batman (2011) #2', 'Batman Annual (2012) #1', 'Batman: The Long Halloween (1996) #3', 'Saga (2012) #4', 'Avengers (2012) #34.NOW', 'Batman: Year One', 'Hulk #1.MU', 'Hulk #1', 'Fate\u2215stay night #1'].map(k => (ORDERS.find('?/' + k) || {}).id || '-').join('');
          books = keep; return r; }''')
        ok('volumes, trades, annuals and file names told apart', real == 'ba--defghi-j', real)

        # ================= next issue in a series =================
        await J(f"read('{hl[0]}')"); await until("R && R.n > 0", 10000)
        await J("R.i = R.n - 1; show()"); await w(200); await J("turn(1)"); await w(300)
        ok('end card: Next: Harbor Lights #2', await J("$('.over.end .btn.hot') && $('.over.end .btn.hot').textContent") == 'Next: ' + await J(f"byId['{hl[1]}'].title"), await J("$('.over.end') && $('.over.end').innerText"))
        await J("turn(-1)"); await w(300)
        ok('turning back shows the last page again', not await J("!!$('.over.end')") and await J("R.i === R.n - 1"))
        await J("turn(1)"); await w(300); await J("turn(1)"); await w(800)
        ok('next issue opens by turning past the end', await J("R && R.b.id") == hl[1])
        await J("leave()"); await w(300)

        # ================= two pages side by side =================
        await pg.set_viewport_size({'width': 830, 'height': 392}); await w(200)
        await J(f"read('{hl[2]}')"); await until("R && R.n > 0", 10000); await w(600)
        n = await J("R.n")
        ok('sideways: cover alone, then pairs', await J("R.sp") and await J("slots().slice(0, 3)") == [[0], [1, 2], [3, 4]], await J("R.sp && slots().slice(0,3)"))
        await J("turn(1)"); await w(400)
        ok('one turn moves two pages', await J("R.i") == 1 and await J("$('.num').textContent") == f'Pages 2\u20133 of {n}', await J("$('.num').textContent"))
        ok('both pages on screen', await J("document.querySelectorAll('.pg[data-i=\"1\"] img').length") == 2)
        await J("chrome(false)"); await w(200); await shot('f07-spread'); await J("chrome(true)")
        await J("turn(1)"); await w(400)
        await J("R.wide.add(4); show()"); await w(300)
        ok('a wide page stays alone', await J("slots().slice(1, 4)") == [[1, 2], [3], [4]], await J("slots().slice(0,5)"))
        await J("R.i = R.n - 1; show(); keep()"); await w(200)
        ok('the last spread counts as finished', await J(f"st('{hl[2]}').done") is True)
        await J("leave()"); await w(200)
        await J("set.spreads = false"); await J(f"read('{hl[2]}')"); await until("R && R.n > 0", 10000); await w(300)
        ok('setting off: one page at a time', not await J("R.sp") and await J("document.querySelectorAll('.pg.two').length") == 0)
        await J("leave(); set.spreads = true"); await w(200)
        await pg.set_viewport_size({'width': 392, 'height': 830}); await w(300)

        # ================= mark a series read, storage =================
        await J("act.tab({t:'library'}); act.series({k:'Harbor Lights'})"); await w(300)
        await J("document.querySelector('[data-act=sermenu]').click()"); await w(300)
        await J("document.querySelector('[data-act=serall][data-v=\"1\"]').click()"); await w(300)
        ok('mark all as read', await J("series['Harbor Lights'].every(b => st(b.id).done)"))
        await J("document.querySelector('[data-act=sermenu]').click()"); await w(300)
        await J("document.querySelector('[data-act=serall][data-v=\"0\"]').click()"); await w(300)
        ok('mark all as unread', await J("series['Harbor Lights'].every(b => !st(b.id).done && !st(b.id).at)"))
        await J("act.settings()"); await w(300); await J("act.storage()"); await w(400)
        sizes = await J("[...document.querySelectorAll('.item .state')].map(e => e.textContent)")
        names = await J("[...document.querySelectorAll('.item > div > b:first-child')].map(e => e.textContent)")
        tot = await J("Object.values(series).map(l => l.reduce((a, b) => a + b.size, 0))")
        ok('storage: every series, biggest first', len(names) == len(tot) and await J("(() => { const s = Object.entries(series).map(([k, l]) => [k, l.reduce((a, b) => a + b.size, 0)]).sort((a, b) => b[1] - a[1]); return s[0][0]; })()") == names[0], names)
        await shot('f08-storage')

        # ================= Google Drive sync =================
        await J("act.settings()"); await w(300)
        t = await J("$('#sheet').innerText")
        ok('Settings: Google Drive, not set up', 'Google Drive sync' in t and 'Set up Google Drive' in t, t)
        await J("document.querySelector('[data-act=drvsetup]').click()"); await w(300)
        await pg.fill('#drvform input[name=cid]', 'nope'); await pg.fill('#drvform input[name=secret]', 's'); await pg.click('#drvform button'); await w(200)
        ok('a wrong client ID is explained', 'doesn\u2019t look like a Google client ID' in await J("$('#sheet').innerText"))
        await shot('f09-drive-setup')
        # a book read further on the other phone, and one read here more recently
        a_, b2 = hl[0], hl[1]
        await J(f"mark('{a_}', {{p: 2, n: 14, at: 1000}}); state.books['{a_}'].up = 1000; mark('{b2}', {{p: 9, n: 14, at: Date.now()}}); flush()")
        remote = {'v': 1, 'books': {a_: {'p': 11, 'n': 14, 'at': 5000, 'up': 5000, 'stars': 5}, b2: {'p': 1, 'n': 14, 'at': 2000, 'up': 2000}}, 'orders': [{'id': 'oX', 'name': 'From the other phone', 'items': [], 'up': 1}]}
        await J(f"__drv.remote = {json.dumps(json.dumps(remote))}")
        await pg.fill('#drvform input[name=cid]', '123-abc.apps.googleusercontent.com'); await pg.click('#drvform button'); await w(150)
        t = await J("$('#sheet').innerText")
        ok('the code to enter at google.com/device', 'ABCD-EFGH' in t and 'google.com/device' in t, t)
        await shot('f10-drive-code')
        await J("document.querySelector('[data-act=drvopen]').click()")
        ok('opens google.com/device', await J("window.__opened") == 'https://www.google.com/device')
        ok('connected and synced', await until("window.__put.length > 0", 5000))
        ok('newer progress from Drive is used', await J(f"st('{a_}').p") == 11 and await J(f"st('{a_}').stars") == 5)
        ok('newer progress here is kept', await J(f"st('{b2}').p") == 9)
        ok('reading orders merged', await J("ORDERS.list().some(o => o.id === 'oX')"))
        up = json.loads(await J("window.__put.at(-1)"))
        ok('merged copy saved back to Drive', up['books'][a_]['p'] == 11 and up['books'][b2]['p'] == 9 and any(o['id'] == 'oX' for o in up['orders']))
        await J("act.settings()"); await w(300)
        ok('Settings: Sync now and Disconnect', 'Sync now' in await J("$('#sheet').innerText") and 'Last synced' in await J("$('#sheet').innerText"))
        await shot('f11-drive-on'); await J("close()"); await w(300)

        # ================= the Comic Scraper PC app's shared library =================
        feed = '''<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:lb="https://longbox.local/ns"><title>Teen Titans (2003)</title>
          <entry><title>Teen Titans (2003) #001</title><lb:folder>Teen Titans (2003)</lb:folder><lb:file>Teen Titans (2003) #001.cbz</lb:file><link rel="http://opds-spec.org/acquisition" type="application/vnd.comicbook+zip" href="/file/a/1.cbz"/></entry>
          <entry><title>Teen Titans (2003) #050</title><lb:folder>Teen Titans (2003)</lb:folder><lb:file>Teen Titans (2003) #050.cbz</lb:file><link rel="http://opds-spec.org/acquisition" type="application/vnd.comicbook+zip" href="/file/a/50.cbz"/></entry>
          <entry><title>Teen Titans (2003) #051</title><lb:folder>Teen Titans (2003)</lb:folder><lb:file>Teen Titans (2003) #051.cbz</lb:file><link rel="http://opds-spec.org/acquisition" type="application/vnd.comicbook+zip" href="/file/a/51.cbz"/></entry></feed>'''
        await J(f"window.__http = {{'http://192.168.1.20:8137/opds/s/': {json.dumps(feed)}}}")
        await J("feed({title: 'My PC', url: 'http://192.168.1.20:8137/opds/s/x'})"); await w(500)
        t = await J("document.getElementById('view').innerText")
        ok('PC feed: Download all (the one you have is left out)', 'Download all 2' in t, t)
        await shot('f12-pc-feed')
        await J("document.querySelector('[data-act=feedall]').click()"); await w(400)
        ok('downloads go into the series folder with their real names', sorted(calls['to']) == [['http://192.168.1.20:8137/file/a/50.cbz', 'Teen Titans (2003)', 'Teen Titans (2003) #050.cbz'], ['http://192.168.1.20:8137/file/a/51.cbz', 'Teen Titans (2003)', 'Teen Titans (2003) #051.cbz']], calls['to'])
        ok('with the background notification', any(x.startswith('show:Downloading') for x in calls['bg'][-4:]) and calls['bg'][-1] == 'stop', calls['bg'][-4:])

        # dark look of the new screens
        await J("window.__night=true;LB.on('night',true)"); await J("act.tab({t:'get'}); act.rl()"); await w(300); await shot('f13-lists-dark')
        await J("act.rlopen({n:'Titans Together'})"); await w(300); await shot('f14-list-dark')
        ok('no page errors', not errs, errs)
        await b.close()
    print(f'{sum(res)} of {len(res)} passed'); sys.exit(0 if all(res) else 1)

asyncio.run(main())
