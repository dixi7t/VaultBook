"""VaultBook 1.82 — the browser tab shows the open company's name; VaultBook when no company is open.
Covers open, rename (Settings → Company), switch, close, and the unlock screen (never names a locked company).
Run: python3 tests/dev/tabtitle_ui.py"""
import asyncio, os, tempfile
from playwright.async_api import async_playwright
APP = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'index.html')
passed = failed = 0
def check(name, ok, extra=''):
    global passed, failed
    print(('  ok   ' if ok else '  FAIL ') + name + ('' if ok else '  ' + str(extra))); passed += ok; failed += not ok
async def main():
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(tempfile.mkdtemp(), viewport={'width': 1440, 'height': 900}, locale='en-US')
        pg = ctx.pages[0]; ev = pg.evaluate; errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('file://' + APP); await pg.wait_for_selector('#newco')
        check('TT start screen tab says VaultBook', await pg.title() == 'VaultBook', await pg.title())
        async def make(name):
            await pg.fill('#newco input[name=name]', name); await pg.click('#newco button[type=submit]')
            await pg.wait_for_function("OB.ui.book && OB.ui.book.company.name === %r" % name, timeout=30000); await pg.wait_for_timeout(200)
        await make('Acme Supply LLC')
        check('TT open company: tab shows its name', await pg.title() == 'Acme Supply LLC', await pg.title())
        await ev("location.hash = '#/settings?tab=company'"); await pg.wait_for_selector('#co input[name=name]')
        await pg.fill('#co input[name=name]', 'Acme Supply Co'); await pg.click('#co button[type=submit]')
        await pg.wait_for_function("document.title === 'Acme Supply Co'", timeout=10000)
        check('TT rename in Settings updates the tab at once', await pg.title() == 'Acme Supply Co', await pg.title())
        await ev("OB.ui.closeCompany()"); await pg.wait_for_selector('#newco'); await pg.wait_for_timeout(200)
        check('TT close company: tab says VaultBook', await pg.title() == 'VaultBook', await pg.title())
        await make('Beta Holdings')
        check('TT switch to another company: tab shows the new name', await pg.title() == 'Beta Holdings', await pg.title())
        # lock: the unlock screen shows the company on the page but not on the tab
        await ev("OB.ui.book.security = { autoLockMinutes: 0 }; OB.ui.lock()"); await pg.wait_for_selector('#ul-form'); await pg.wait_for_timeout(200)
        check('TT locked company: tab says VaultBook, not the company name', await pg.title() == 'VaultBook', await pg.title())
        check('TT no page errors', not errs, errs)
        print('\n%d passed, %d failed' % (passed, failed)); await ctx.close()
asyncio.run(main())
