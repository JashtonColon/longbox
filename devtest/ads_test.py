# Remove ad pages (cleanup.js): the button, look, remove, and reading progress moving to the new id.
# Usage: python3 devtest/ads_test.py /tmp/lb 8124
import asyncio, json, sys
W, P = (sys.argv + ['/tmp/lb', '8124'])[1:3]
passed = failed = 0
def ok(name, c):
    global passed, failed
    print(('PASS ' if c else 'FAIL ') + name); passed += bool(c); failed += (not c)
from playwright.async_api import async_playwright
SETUP = r'''(() => {
  const B = books.slice(0, 3); window.__B = B.map(b => b.id);
  state.books[B[0].id] = { p: 7, n: 24, at: 1, up: 1 }; state.books[B[1].id] = { p: 0, n: 23, at: 1, up: 1 };
  Native.adCheck = req => { setTimeout(() => LB.on('adprog', { req, done: 1, total: 3 }), 50); setTimeout(() => LB.on('addone', { req, checked: 3, found: [
      { id: B[0].id, name: B[0].name + '.cbz', pages: [0], count: 24, which: 'Newcomic.org' }, { id: B[1].id, name: B[1].name + '.cbz', pages: [22], count: 23, which: 'Newcomic.org' }] }), 300); };
  Native.adStop = () => {};
  Native.adRemove = (req, ids) => { window.__ids = JSON.parse(ids); setTimeout(() => LB.on('adfixed', { req, fixed: [
      { old: B[0].id, id: 'new0', name: B[0].name + '.cbz', pages: [0] }, { old: B[1].id, id: 'new1', name: B[1].name + '.cbz', pages: [22] }], failed: [] }), 200); };
})()'''
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); cx = await b.new_context(viewport={'width': 392, 'height': 830}, device_scale_factor=2, is_mobile=True, has_touch=True)
        await cx.add_init_script(path='devtest/shim.js'); pg = await cx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(f'http://localhost:{P}/'); await pg.wait_for_timeout(1800)
        ok('library loaded', await pg.evaluate('books.length') >= 3)
        await pg.evaluate(SETUP)
        await pg.click('[data-act="settings"]'); await pg.wait_for_timeout(400)
        ok('Remove ad pages is in Settings', await pg.locator('[data-act="adclean"]').count() == 1)
        await pg.click('[data-act="adclean"]'); await pg.wait_for_timeout(400)
        ok('explains it first; nothing changes yet', 'Nothing changes until you say so' in await pg.inner_text('#view'))
        await pg.click('[data-act="adgo"]'); await pg.wait_for_timeout(700)
        t = await pg.inner_text('#view'); ok('lists the comics with the ad', '2 comics' in t and 'the first page' in t and 'the last page' in t)
        await pg.click('[data-act="adremove"]'); await pg.wait_for_timeout(600)
        ok('says what it did', 'Removed from 2 comics' in await pg.inner_text('#view'))
        r = await pg.evaluate('({ ids: window.__ids, B: window.__B, s0: state.books.new0, s1: state.books.new1, old: state.books[window.__B[0]] || null, saved: JSON.parse(Native.load("state")).books.new0 || null })')
        ok('removes only the comics it found', r['ids'] == r['B'][:2])
        good = r['ids'] == r['B'][:2] and r['s0']['p'] == 6 and r['s0']['n'] == 23 and r['s1']['p'] == 0 and r['s1']['n'] == 22 and r['old'] is None and r['saved']
        ok('progress moves to the new id (page before your place moves you back one) and is saved', good)
        ok('no script errors', not errs)
    print(f'{passed} of {passed + failed} passed'); sys.exit(1 if failed else 0)
asyncio.run(main())
