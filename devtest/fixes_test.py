"""Tests two fixes from Dec 2026:
 - a folder holding two titles (New Mutants and New X-Men) lists each title in order, not interlaced by number;
 - a book's sheet closes when you swipe it down (or swipe on the dimmed part), and still scrolls when it's long.
Run after test.py:  python3 devtest/fixes_test.py /tmp/lb 8124   (adds comics to /tmp/lb/phone/Comics/X-Men Mix)"""
import asyncio, sys, os, shutil
from playwright.async_api import async_playwright
S = sys.argv[1] + '/shots/'; os.makedirs(S, exist_ok=True)
res = []
def ok(n, c, x=''): res.append(bool(c)); print(('PASS ' if c else 'FAIL ') + n, x if not c else '')

src = sys.argv[1] + '/phone/Comics/Harbor Lights/Harbor_Lights_005.cbz'
mix = sys.argv[1] + '/phone/Comics/X-Men Mix'
os.makedirs(mix, exist_ok=True)
for t in ['New Mutants', 'New X-Men']:
    for n in [1, 2, 3, 10]: shutil.copy(src, f'{mix}/{t} {n:03d}.cbz')
# Comic Scraper's layout for big runs: number folders, Annuals, Trades; and a volume folder named "1"
tt = sys.argv[1] + '/phone/Comics/Teen Titans (2003)'
for sub, names in [('001-100', ['Teen Titans (2003) #001', 'Teen Titans (2003) #002']), ('101-200', ['Teen Titans (2003) #101']),
                   ('Annuals', ['Teen Titans (2003) Annual #01']), ('Trades', ['Teen Titans (2003) - 2017 Edition TPB 01'])]:
    os.makedirs(f'{tt}/{sub}', exist_ok=True)
    for n in names: shutil.copy(src, f'{tt}/{sub}/{n}.cbz')
bb = sys.argv[1] + '/phone/Comics/Blood Blockade Battlefront/1'
os.makedirs(bb, exist_ok=True); shutil.copy(src, f'{bb}/Blood Blockade Battlefront v01.cbz')

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        cx = await b.new_context(viewport={'width': 392, 'height': 830}, device_scale_factor=2, has_touch=True, is_mobile=True)
        await cx.add_init_script(path='devtest/shim.js'); pg = await cx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        J = pg.evaluate; w = pg.wait_for_timeout
        await pg.goto('http://localhost:' + sys.argv[2] + '/'); await w(2500)

        # series order
        t = await J("(series['X-Men Mix']||[]).map(b=>b.title)")
        want = ['New Mutants #1', 'New Mutants #2', 'New Mutants #3', 'New Mutants #10', 'New X-Men #1', 'New X-Men #2', 'New X-Men #3', 'New X-Men #10']
        ok('each title in order, then the next', t == want, t)
        ok('next after New Mutants #10 is New X-Men #1', await J("nextIn(series['X-Men Mix'][3]).title") == 'New X-Men #1')
        ok('single-title series unchanged', await J("series['Harbor Lights'].map(b=>b.no).join()") == ','.join(map(str, sorted(await J("series['Harbor Lights'].map(b=>b.no)")))))
        await J("tab='library';push('series','X-Men Mix')"); await w(500)
        ok('a heading for each title', await J("[...document.querySelectorAll('h2.title-run')].map(h=>h.textContent)") == ['New Mutants', 'New X-Men'])
        ok('Read button names the issue', 'Read New Mutants #1' in await J("document.querySelector('[data-act=read]').textContent"))
        await pg.screenshot(path=S + 'f01-two-titles.png')
        await J("view.scrollTop=0; pop()"); await w(300)
        ok('one heading-less grid for one title', await J("push('series','Harbor Lights'), document.querySelectorAll('h2.title-run').length") == 0)

        # number folders belong to the series above them
        keys = await J("Object.keys(series)")
        ok('number, Annuals and Trades folders are one series', 'Teen Titans (2003)' in keys and not any(k in keys for k in ['001-100', '101-200', 'Annuals', 'Trades']), keys)
        ok('all five in it', await J("books.filter(b => /\\/(001-100|101-200|Annuals|Trades)$/.test(b.dir) && b.dir.includes('Teen Titans (2003)')).every(b => b.series === 'Teen Titans (2003)')") and await J("books.filter(b => /\\/(001-100|101-200|Annuals|Trades)$/.test(b.dir)).length") == 5)
        ok('a volume folder named "1" too', 'Blood Blockade Battlefront' in keys and '1' not in keys, keys)
        # the library's buttons stay on one line each
        await J("act.tab({t:'library'})"); await w(400)
        hs = await J("[...document.querySelectorAll('.bar2.tools .pick')].map(e => [e.textContent.trim(), Math.round(e.getBoundingClientRect().height), e.scrollWidth <= e.clientWidth + 1])")
        ok('library buttons: one line each', all(h <= 50 and fits for _, h, fits in hs), hs)
        await pg.screenshot(path=S + 'f02-toolbar.png', clip={'x': 0, 'y': 0, 'width': 392, 'height': 330})

        # swipe a book's sheet down
        cdp = await cx.new_cdp_session(pg)
        async def drag(x, y0, y1, steps=8, ms=20):
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y0}]})
            for i in range(1, steps + 1):
                await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x, 'y': y0 + (y1 - y0) * i / steps}]}); await w(ms)
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        isopen = lambda: J("sheet.classList.contains('open')")
        cardTop = lambda: J("document.querySelector('#sheet .card').getBoundingClientRect().top")
        first = await J("series['Harbor Lights'][0].id")
        await J(f"info('{first}')"); await w(500)
        top = await cardTop()
        await drag(196, top + 60, top + 260); await w(500)
        ok('swiping the sheet down closes it', not await isopen())
        await J(f"info('{first}')"); await w(500)
        await drag(196, top + 60, top + 100, steps=4, ms=60); await w(500)
        ok('a small slow drag springs back', await isopen() and abs(await cardTop() - top) < 2, await cardTop())
        await drag(196, 60, 300); await w(500)
        ok('swiping on the dimmed part closes it', not await isopen())
        bodyBefore = await J("view.scrollTop")
        await J(f"info('{first}')"); await w(500)
        await drag(196, 120, 40); await w(400)
        ok('page behind does not scroll', await J("view.scrollTop") == bodyBefore, await J("view.scrollTop"))
        await J("close()"); await w(400)
        # a long sheet still scrolls, and only closes once it's back at the top
        await J("act.settings(); const c=document.querySelector('#sheet .card'); c.insertAdjacentHTML('beforeend','<div style=\"height:1500px\"></div>')"); await w(500)
        ctop = await cardTop()
        await drag(196, 700, 300); await w(600)
        st = await J("document.querySelector('#sheet .card').scrollTop")
        ok('long sheet scrolls up', st > 100 and await isopen(), st)
        await drag(196, 300, 500); await w(600)
        ok('dragging down scrolls back first', await isopen() and await J("document.querySelector('#sheet .card').scrollTop") < st)
        await J("document.querySelector('#sheet .card').scrollTop=0"); await w(100)
        await drag(196, ctop + 40, ctop + 300); await w(500)
        ok('then closes from the top', not await isopen())
        ok('no page errors', not errs, errs)
        await b.close()
    shutil.rmtree(mix); shutil.rmtree(tt); shutil.rmtree(os.path.dirname(bb))
    print(f'{sum(res)}/{len(res)} passed'); sys.exit(0 if all(res) else 1)

asyncio.run(main())
