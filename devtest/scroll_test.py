# The library keeps its place when you open a book and come back (wide window and phone, both groupings).
# Usage: python3 devtest/scroll_test.py /tmp/lb 8124
import asyncio, sys
W, P = (sys.argv + ['/tmp/lb', '8124'])[1:3]
passed = failed = 0
def ok(name, c):
    global passed, failed
    print(('PASS ' if c else 'FAIL ') + name); passed += bool(c); failed += (not c)
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for vp in [{'width': 1400, 'height': 800}, {'width': 392, 'height': 830}]:
            cx = await b.new_context(viewport=vp); await cx.add_init_script(path='devtest/shim.js'); pg = await cx.new_page()
            errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto(f'http://localhost:{P}/'); await pg.wait_for_timeout(1500)
            await pg.click('[data-act="tab"][data-t="library"]'); await pg.wait_for_timeout(500)
            for grp in ['all', 'series']:
                await pg.evaluate(f"set.group = '{'series' if grp == 'series' else 'all'}'; render()"); await pg.wait_for_timeout(300)
                first = "(() => { const v = document.querySelector('#view'); const r = v.getBoundingClientRect(); const el = [...document.querySelectorAll('#view .book')].find(e => e.getBoundingClientRect().bottom > r.top + 60); return el ? el.innerText.split('\\n')[0] : null; })()"
                await pg.evaluate("document.querySelector('#view').scrollTop = 1200"); await pg.wait_for_timeout(300)
                before = await pg.evaluate(first); y0 = await pg.evaluate("document.querySelector('#view').scrollTop")
                el = pg.locator('#view .book[data-act="info"]').nth(8 if grp == 'all' else 0)
                # click a book on screen: the info card; then Read; then leave the reader
                vis = await pg.evaluate("(() => { const v = document.querySelector('#view').getBoundingClientRect(); const b = [...document.querySelectorAll('#view .book')].find(e => { const r = e.getBoundingClientRect(); return r.top > v.top + 40 && r.bottom < v.bottom; }); b.click(); return b.innerText.split('\\n')[0]; })()")
                await pg.wait_for_timeout(500)
                st1 = await pg.evaluate("document.querySelector('#view').scrollTop")
                rd = pg.locator('#sheet [data-act="read"]')
                if await rd.count(): await rd.first.click(); await pg.wait_for_timeout(1200); await pg.evaluate("leave()"); await pg.wait_for_timeout(800)
                else: await pg.evaluate("close()")
                after = await pg.evaluate(first); y1 = await pg.evaluate("document.querySelector('#view').scrollTop")
                ok(f"{vp['width']}px, {grp}: same place after reading a book ({y0} -> {y1})", before == after and abs(y0 - y1) <= 2 and not errs)
asyncio.run(main())
print(f'{passed} of {passed + failed} passed'); sys.exit(1 if failed else 0)
