"""Tests the built-in updater's screens (assets/update.js) against a stand-in for the phone side
(Updater.java): what GitHub's latest release says and how the download goes are set in window.__u.
Run like test.py:  python3 devtest/update_test.py /tmp/lb 8124"""
import asyncio, sys
from playwright.async_api import async_playwright
S = sys.argv[1] + '/shots/'
import os; os.makedirs(S, exist_ok=True)
res = []
def ok(n, c, x=''): res.append(bool(c)); print(('PASS ' if c else 'FAIL ') + n, x if not c else '')

APK = 'https://github.com/JashtonColon/longbox/releases/download/v1.3/Longbox.apk'
REL = {'tag': 'v1.3', 'name': 'Longbox 1.3', 'page': 'https://github.com/JashtonColon/longbox/releases/tag/v1.3', 'apk': APK, 'size': 352000,
       'notes': "## What's new\n\n- **Faster** page turns\n- Fixed `Comics/<series>` names\n\n<script>alert(1)</script>"}

STUB = """(() => {
  window.__u = Object.assign({ ver: '1.2', rel: null, why: 'No internet connection.', allow: true, fail: '', calls: [], inst: [], opened: [], cancels: 0 },
    JSON.parse(sessionStorage.getItem('__u') || '{}'));
  const later = (n, d, ms) => setTimeout(() => LB.on(n, d), ms || 40);
  Object.assign(Native, {
    appVersion: () => __u.ver,
    checkUpdate(req) { __u.calls.push(req); later('update', __u.rel ? Object.assign({ req, ok: true }, __u.rel) : { req, ok: false, why: __u.why }); },
    installUpdate(u, v) { __u.inst.push([u, v]);
      if (!__u.allow) return later('uallow', {});
      later('uprogress', { done: 0, total: 0 }); later('uprogress', { done: 176000, total: 352000 }, 150);
      if (__u.fail) later('ufail', { why: __u.fail }, 300); else later('uready', {}, 300); },
    cancelUpdate() { __u.cancels++; }, openReleases(u) { __u.opened.push(u); }
  });
})();"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        cx = await b.new_context(viewport={'width': 392, 'height': 830}, device_scale_factor=2, has_touch=True, is_mobile=True)
        await cx.add_init_script(path='devtest/shim.js'); await cx.add_init_script(STUB)
        pg = await cx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        J = pg.evaluate; w = pg.wait_for_timeout
        shot = lambda n: pg.screenshot(path=S + n + '.png')
        url = 'http://localhost:' + sys.argv[2] + '/'

        async def start(u, settings='{}'):
            await J(f"sessionStorage.setItem('__u', {u!r}); Native.save('settings', {settings!r})"); await pg.reload(); await w(300)
        def js(o): import json; return json.dumps(o)
        sheet = lambda: J("sheet.classList.contains('open') && sheet.dataset.name")
        txt = lambda: J("sheet.innerText")
        click = lambda a: J(f"document.querySelector('#sheet [data-act={a}]').click()")

        await pg.goto(url); await J("Native.save('state','{}');Native.save('catalogs','[]')")

        ok('version compare', await J("[UPD.newer('v1.10','1.9'), UPD.newer('v1.2','1.2'), UPD.newer('v1.2.1','1.2'), UPD.newer('v1.1','1.2'), UPD.newer('Longbox 2','1.2')]") == [True, False, True, False, True])

        # 1. the daily check finds 1.3 and offers it
        await start(js({'rel': REL})); await w(4600)
        ok('daily check runs on open', await J('__u.calls') == ['auto'], await J('__u.calls'))
        ok('offer opens', await sheet() == 'update')
        t = await txt()
        ok('offer title and version', 'Longbox 1.3 is out' in t and 'You have version 1.2' in t, t)
        ok('notes: heading, bullets, bold, no markdown', "What's new" in t and '\u2022 Faster page turns' in t and '##' not in t and '**' not in t and 'Comics/<series>' in t, t)
        ok('notes can\'t run code', await J("!document.querySelector('#sheet script') && document.querySelector('#sheet .upd-notes').innerHTML.includes('&lt;script')"))
        ok('size on the button', 'Update now \u00b7 0.3 MB' in t, t)
        await shot('u01-offer')
        ok('check time saved', await J("set.upAt > 0"))

        # 2. Later, then Settings shows it
        await click('uplater'); await w(450)
        ok('Later closes', not await sheet())
        await J("act.settings()"); await w(400); t = await txt()
        ok('settings: version and status', 'Version 1.2' in t and '1.3 is out' in t and 'Get Longbox 1.3' in t, t)
        ok('settings: auto switch on', await J("document.querySelector('[data-act=upauto]').getAttribute('aria-checked')") == 'true')
        await J("document.querySelector('#sheet').scrollTop=0; document.querySelector('.card').scrollTop=1e4"); await shot('u02-settings')

        # 3. no second check the same day
        await start(js({'rel': REL}), await J("JSON.stringify(set)")); await w(4600)
        ok('no second check within a day', await J('__u.calls') == [], await J('__u.calls'))

        # 4. Update now: Android asks first, then download, then the installer
        await start(js({'rel': REL, 'allow': False})); await w(4600)
        await click('upget'); await w(200); t = await txt()
        ok('asks for "install unknown apps"', 'Allow from this source' in t and 'I turned it on' in t, t)
        ok('install called with the APK', await J('__u.inst') == [[APK, '1.3']], await J('__u.inst'))
        await shot('u03-allow')
        await click('upcancel'); await w(100)
        ok('cancel goes back', await J('__u.cancels') == 1 and 'Update now' in await txt())
        await J("__u.allow = true"); await click('upget'); await w(200); t = await txt()
        ok('download progress', 'Downloading Longbox 1.3 \u00b7 50% of 0.3 MB' in t, t)
        await shot('u04-downloading')
        await w(300); t = await txt()
        ok('installer opened', "installer is open" in t and 'Update' in t, t)
        await shot('u05-ready')

        # 5. a failed download says why and offers Try again
        await start(js({'rel': REL, 'fail': "The download didn't finish. Check your connection and try again."})); await w(4600)
        await click('upget'); await w(500); t = await txt()
        ok('failure shown', "The download didn't finish" in t and 'Try again' in t, t)
        await shot('u06-failed')

        # 6. Skip this version: the daily check stays quiet, Settings still has it
        await click('upskip'); await w(450)
        ok('skip saved', await J("set.upSkip") == 'v1.3')
        s = await J("JSON.stringify(Object.assign({}, set, {upAt: 0}))")
        await start(js({'rel': REL}), s); await w(4600)
        ok('skipped version not offered', await J('__u.calls') == ['auto'] and not await sheet())
        await J("act.settings()"); await w(400)
        ok('skipped version still in Settings', 'Get Longbox 1.3' in await txt())
        await J("document.querySelector('[data-act=upshow]').click()"); await w(400)
        ok('and can be opened there', await sheet() == 'update')

        # 7. already up to date (manual check)
        await start(js({'rel': dict(REL, tag='v1.2')}), '{"upAt": %d}' % (2**41)); await w(200)
        await J("act.settings()"); await w(300)
        await J("document.querySelector('[data-act=upcheck]').click()"); await w(30)
        ok('shows Checking', 'Checking' in await txt())
        await w(200); t = await txt()
        ok('up to date', 'Up to date' in t and 'Check for updates' in t and await J("$('#toast').textContent") == 'You have the latest Longbox.', t)

        # 8. check fails: manual shows why, the daily one stays quiet
        await start(js({}), '{"upAt": %d}' % (2**41)); await J("act.settings()"); await w(300)
        await J("document.querySelector('[data-act=upcheck]').click()"); await w(200); t = await txt()
        ok('manual failure explained', "Couldn\u2019t check: No internet connection." in t, t)
        await start(js({})); await w(4600)
        ok('daily failure is quiet', await J('__u.calls') == ['auto'] and not await sheet())

        # 9. found while reading: waits until you leave the comic
        await start(js({'rel': REL})); await w(1500)
        await pg.reload(); await w(300)
        await J("Native.save('state','{}')")
        hid = await J("books.length ? books[0].id : null")
        if hid:
            await J(f"read('{hid}')"); await w(4600)
            ok('not shown over a comic', not await sheet() and await J("!!R"))
            await J("leave()"); await w(2600)
            ok('shown after leaving the comic', await sheet() == 'update')
        else:
            ok('not shown over a comic (needs books in the test phone)', False)

        # 10. a release with no APK sends you to the release page
        await start(js({'rel': dict(REL, apk='', size=0)})); await w(4600); t = await txt()
        ok('no app file: release page', 'no app file' in t and 'Open the release page' in t, t)
        await click('uppage'); await w(50)
        ok('opens the release page', await J('__u.opened') == [REL['page']])

        # 11. turning the daily check off
        await start(js({'rel': REL}), '{"upAt": %d}' % (2**41)); await J("act.settings()"); await w(300)
        await J("document.querySelector('[data-act=upauto]').click()"); await w(200)
        ok('switch turns off', await J("set.upAuto") is False and await J("document.querySelector('[data-act=upauto]').getAttribute('aria-checked')") == 'false')
        s = await J("JSON.stringify(Object.assign({}, set, {upAt: 0}))")
        await start(js({'rel': REL}), s); await w(4600)
        ok('no daily check when off', await J('__u.calls') == [])

        # 12. dark colors
        await start(js({'rel': REL}), '{"theme":"dark"}'); await w(4600); await shot('u07-offer-dark')
        await click('upget'); await w(200); await shot('u08-downloading-dark')

        ok('no page errors', not errs, errs)
        await b.close()
    print(f'{sum(res)}/{len(res)} passed'); sys.exit(0 if all(res) else 1)

asyncio.run(main())
