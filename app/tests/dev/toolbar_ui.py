"""VaultBook 1.71.0 — one Home window instead of two tabs (Gateway and Business overview), and a toolbar the person
chooses: add, remove, drag to reorder, dividers, reset; kept across reloads.
Run: python3 tests/dev/toolbar_ui.py"""
import asyncio, os, tempfile
from playwright.async_api import async_playwright
APP = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'index.html')
passed = failed = 0
def check(name, ok, extra=''):
    global passed, failed
    print(('  ok   ' if ok else '  FAIL ') + name + ('' if ok else '  ' + str(extra))); passed += ok; failed += not ok
LABELS = "[...document.querySelectorAll('#tbar > *')].map((x) => x.tagName === 'I' ? '|' : x.textContent.trim())"
async def main():
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(tempfile.mkdtemp(), viewport={'width': 1440, 'height': 900}, locale='en-US')
        pg = ctx.pages[0]; ev = pg.evaluate; errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('file://' + APP); await pg.wait_for_selector('#newco')
        await pg.fill('#newco input[name=name]', 'Toolbar Test'); await pg.click('#newco button[type=submit]')
        await pg.wait_for_function("OB.ui.book && OB.ui.book.company.name === 'Toolbar Test'", timeout=30000); await pg.wait_for_timeout(400)
        tabs = lambda: ev("[...document.querySelectorAll('#window-tabs .win-tab .win-title')].map((t) => t.textContent.trim())")
        # ---- one Home window ----
        await ev("location.hash = '#/gateway'"); await pg.wait_for_selector('[data-testid=home-tabs]'); await pg.wait_for_timeout(400)
        await pg.click('[data-testid=home-tab-dashboard]'); await pg.wait_for_selector('[data-testid=w-pnl]'); await pg.wait_for_timeout(400)
        t1 = await tabs()
        check('TB-01 Get things done and Business overview share one Home window tab', t1 == ['Home'], t1)
        await pg.click('[data-testid=home-tab-gateway]'); await pg.wait_for_timeout(400)
        check('TB-02 switching back keeps one tab and shows the Gateway', await tabs() == ['Home'] and await ev("location.hash") == '#/gateway', (await tabs(), await ev("location.hash")))
        await pg.click('#tbar a[href="#/reports"]'); await pg.wait_for_timeout(400)
        await pg.click('#tbar a[href="#/dashboard"]'); await pg.wait_for_timeout(400)
        t3 = await tabs()
        check('TB-03 the toolbar Home button reuses the Home window', t3.count('Home') == 1 and await ev("OB.windows.isHome(OB.windows.list.find((w) => w.id === OB.windows.activeId))"), t3)
        # ---- toolbar defaults ----
        d = await ev(LABELS)
        check('TB-04 default toolbar starts Home, Calendar | Customers, Vendors, Payroll | Bank feed, Reports', d[:9] == ['Home', 'Calendar', '|', 'Customers', 'Vendors', 'Payroll', '|', 'Bank feed', 'Reports'], d)
        check('TB-05 the customize button is visible beside the toolbar', await pg.is_visible('#tbar-edit'))
        # ---- editor: remove, add, divider, reorder ----
        await pg.click('#tbar-edit'); await pg.wait_for_selector('[data-testid=toolbar-list]')
        await ev("""(() => { const keep = ['#/dashboard', '#/reports', '#/vendors']; document.querySelectorAll('#tb-list li').forEach((li) => { if (keep.indexOf(li.dataset.h) < 0) li.querySelector('[data-rm]').click(); }); })()""")
        rows = await ev("[...document.querySelectorAll('#tb-list li')].map((li) => li.dataset.h)")
        check('TB-06 removing rows leaves only the chosen buttons', rows == ['#/dashboard', '#/vendors', '#/reports'], rows)
        await pg.select_option('#tb-pick', '#/report/pnl'); await pg.click('#tb-addbtn')
        await pg.click('#tb-adddiv')
        opts = await ev("[...document.querySelectorAll('#tb-pick option')].map((o) => o.value)")
        check('TB-07 a button added is no longer offered in the add list', '#/report/pnl' not in opts and '#/customers' in opts, opts[:5])
        # move Reports up one with the keyboard buttons
        await pg.click('#tb-list li[data-h="#/reports"] [data-mv="-1"]')
        # drag Profit and loss to the top
        src = pg.locator('#tb-list li[data-h="#/report/pnl"]'); dst = pg.locator('#tb-list li[data-h="#/dashboard"]')
        await src.drag_to(dst, target_position={'x': 20, 'y': 2})
        rows = await ev("[...document.querySelectorAll('#tb-list li')].map((li) => li.dataset.h)")
        check('TB-08 ↑ and drag reorder the rows', rows == ['#/report/pnl', '#/dashboard', '#/reports', '#/vendors', '|'], rows)
        await pg.click('.modal-actions button:has-text("Save")'); await pg.wait_for_timeout(200)
        lab = await ev(LABELS)
        check('TB-09 Save draws the new toolbar (a trailing divider is dropped)', lab == ['Profit and loss', 'Home', 'Reports', 'Vendors'], lab)
        check('TB-10 every button has an icon', await ev("[...document.querySelectorAll('#tbar a')].every((a) => a.querySelector('svg'))"))
        # ---- drag on the toolbar itself ----
        await pg.locator('#tbar a[href="#/vendors"]').drag_to(pg.locator('#tbar a[href="#/report/pnl"]'), target_position={'x': 3, 'y': 20})
        await pg.wait_for_timeout(150)
        lab = await ev(LABELS)
        check('TB-11 dragging a toolbar button moves it', lab == ['Vendors', 'Profit and loss', 'Home', 'Reports'], lab)
        # ---- right-click remove ----
        await pg.click('#tbar a[href="#/report/pnl"]', button='right'); await pg.click('.tb-ctx [data-k=remove]'); await pg.wait_for_timeout(100)
        lab = await ev(LABELS)
        check('TB-12 right-click removes a button', lab == ['Vendors', 'Home', 'Reports'], lab)
        # ---- persists ----
        await pg.reload(); await pg.wait_for_function("OB.ui.book", timeout=30000); await pg.wait_for_timeout(500)
        lab = await ev(LABELS)
        check('TB-13 the choice is kept after a reload', lab == ['Vendors', 'Home', 'Reports'], lab)
        # ---- View menu entry and reset ----
        await pg.click('#mbar .mb-top >> text=View'); await pg.click('#mbar .mb-menu >> text=Customize the toolbar…')
        await pg.wait_for_selector('[data-testid=toolbar-list]')
        await pg.click('.modal-actions button:has-text("Reset to default")'); await pg.wait_for_timeout(200)
        lab = await ev(LABELS)
        check('TB-14 Reset to default brings the standard buttons back', lab[:2] == ['Home', 'Calendar'] and len([x for x in lab if x != '|']) == 14 and await ev("OB.prefs.get('toolbarItems')") is None, lab)
        # ---- older saved tabs merge ----
        await ev("""localStorage.setItem('OfflineBooksUS.windows.v1', JSON.stringify({ list: [{ id: 'a', hash: '#/gateway', title: 'Gateway of VaultBook', iconKey: 'gateway', pinned: true },
            { id: 'b', hash: '#/dashboard', title: 'Business overview', iconKey: 'dashboard', pinned: false }, { id: 'c', hash: '#/reports', title: 'Reports', iconKey: 'reports', pinned: false }], activeId: 'b' }))""")
        await ev("location.hash = '#/dashboard'"); await pg.reload(); await pg.wait_for_function("OB.ui.book", timeout=30000); await pg.wait_for_timeout(600)
        t = await tabs()
        check('TB-15 an older Gateway tab and Business overview tab are restored as one Home tab', t == ['Home', 'Reports'] and await ev("location.hash") == '#/dashboard', (t, await ev("location.hash")))
        await pg.set_viewport_size({'width': 1024, 'height': 768}); await pg.wait_for_timeout(150)
        check('TB-16 at 1024 wide nothing overflows sideways', await ev("document.documentElement.scrollWidth <= window.innerWidth"))
        check('TB-17 no page errors', not errs, errs)
        print('\n%d passed, %d failed' % (passed, failed)); await ctx.close()
asyncio.run(main())
