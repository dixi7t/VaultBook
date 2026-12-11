"""VaultBook 1.70.0 — side panels (left menu, right function-key panel) open by default; a company setting picks
which ones show when the company opens; either can still be toggled during the session.
Run: python3 tests/dev/panels_ui.py"""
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
        left = lambda: pg.is_visible('#sidebar')
        right = lambda: pg.is_visible('#fkeys')
        async def state(): return (await left(), await right())
        await pg.goto('file://' + APP); await pg.wait_for_selector('#newco')
        # an old browser profile that had the side menu hidden still opens with both panels (company default wins on open)
        await ev("localStorage.setItem('OfflineBooksUS.prefs.v1', JSON.stringify({ menubarSeen: true, sidebarCollapsed: true, fkeys: false }))"); await pg.reload(); await pg.wait_for_selector('#newco')
        await pg.fill('#newco input[name=name]', 'Panels Co'); await pg.click('#newco button[type=submit]')
        await pg.wait_for_function("OB.ui.book && OB.ui.book.company.name === 'Panels Co'", timeout=30000); await pg.wait_for_timeout(300)
        check('SP-01 a company opens with both side panels shown', await state() == (True, True), await state())
        await pg.click('#nav-toggle'); await pg.click('.fk-collapse'); await pg.wait_for_timeout(150)
        check('SP-02 both can be hidden during the session', await state() == (False, False), await state())
        await pg.reload(); await pg.wait_for_function("OB.ui.book && OB.ui.book.company.name === 'Panels Co'", timeout=30000); await pg.wait_for_timeout(300)
        check('SP-03 a reload keeps what was chosen in this session', await state() == (False, False), await state())
        await pg.click('#fk-show'); await pg.keyboard.press('Control+Backslash'); await pg.wait_for_timeout(150)
        check('SP-04 both can be shown again (key-panel arrow, Ctrl+\\)', await state() == (True, True), await state())
        await pg.goto('file://' + APP + '#/settings?tab=company'); await pg.wait_for_selector('[data-testid=co-panels]')
        opts = await ev("[...document.querySelectorAll('[data-testid=co-panels] option')].map((o) => o.value)")
        check('SP-05 Settings > Company offers both / left / right / none, set to both', opts == ['both', 'left', 'right', 'none'] and await pg.input_value('[data-testid=co-panels]') == 'both', opts)
        for val, want in [('left', (True, False)), ('right', (False, True)), ('none', (False, False)), ('both', (True, True))]:
            await pg.select_option('[data-testid=co-panels]', val); await pg.click('#co button[type=submit]'); await pg.wait_for_timeout(400)
            saved = await ev("OB.ui.book.company.panels")
            check('SP-06 saving "%s" stores it and applies it now' % val, saved == val and await state() == want, (saved, await state()))
        await pg.select_option('[data-testid=co-panels]', 'left'); await pg.click('#co button[type=submit]'); await pg.wait_for_timeout(400)
        await pg.click('#nav-toggle'); await pg.click('#fk-show'); await pg.wait_for_timeout(150)
        toggled = await state()
        await ev("OB.ui.closeCompany()"); await pg.wait_for_timeout(300)
        await ev("OB.db.listCompanies().then((l) => OB.ui.openCompany(l[0].id))")
        await pg.wait_for_function("OB.ui.book && OB.ui.book.company.name === 'Panels Co'", timeout=30000); await pg.wait_for_timeout(300)
        check('SP-07 after toggling, reopening the company starts again from its setting (left only)', toggled == (False, True) and await state() == (True, False), (toggled, await state()))
        # a fresh tab (new session) applies the company setting too
        pg2 = await ctx.new_page(); await pg2.goto('file://' + APP)
        await pg2.wait_for_function("OB.ui.book && OB.ui.book.company.name === 'Panels Co'", timeout=30000); await pg2.wait_for_timeout(300)
        check('SP-08 a new tab opens with the company setting', (await pg2.is_visible('#sidebar'), await pg2.is_visible('#fkeys')) == (True, False))
        bk = await ev("JSON.stringify(OB.ui.book.company).includes('\"panels\":\"left\"')")
        check('SP-09 the choice is kept with the company record (goes into backups)', bk)
        check('SP-10 no page errors', not errs, errs)
        print('\n%d passed, %d failed' % (passed, failed)); await ctx.close()
asyncio.run(main())
