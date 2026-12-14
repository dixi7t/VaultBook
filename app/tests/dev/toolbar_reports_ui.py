"""VaultBook 1.80.0 — saved reports (with their customization) and favorite reports as buttons on the top toolbar:
Add to toolbar on a report, on My reports and on Favorites; the Customize the toolbar dialog lists them; a click opens the
report with its saved settings; rename follows, delete removes; another company does not see them; kept after reload.
Runs on the demo company. Run: python3 app/tests/dev/toolbar_reports_ui.py ["$PWD/app/index.html"] [screenshot dir]"""
import asyncio, os, sys, tempfile
from playwright.async_api import async_playwright
ARGS = sys.argv[1:]
APP = next((a for a in ARGS if a.endswith('.html')), os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'index.html'))
SHOT = next((a for a in ARGS if not a.endswith('.html')), '')
passed = failed = 0
def check(name, ok, extra=''):
    global passed, failed
    print(('  ok   ' if ok else '  FAIL ') + name + ('' if ok else '  ' + str(extra))); passed += ok; failed += not ok
LABELS = "[...document.querySelectorAll('#tbar > *')].map((x) => x.tagName === 'I' ? '|' : x.textContent.trim())"

async def main():
    async with async_playwright() as p:
        exe = os.environ.get('PW_CHROMIUM') or ('/opt/pw-browsers/chromium' if os.path.exists('/opt/pw-browsers/chromium') else None)
        ctx = await p.chromium.launch_persistent_context(tempfile.mkdtemp(), **({'executable_path': exe} if exe else {}), viewport={'width': 1500, 'height': 950}, device_scale_factor=2 if SHOT else 1)
        pg = ctx.pages[0]; ev = pg.evaluate; errs = []
        pg.on('pageerror', lambda e: errs.append(str(e) + ' ' + (e.stack or '')[:300]))
        await pg.goto('file://' + APP); await pg.wait_for_selector('#load-demo')
        await pg.click('#load-demo')
        await pg.wait_for_function("OB.ui.book && OB.ui.book.transactions.length > 1000", timeout=240000)
        await pg.wait_for_timeout(1500)
        async def go(h, wait=900):
            await ev("location.hash = %r" % h); await pg.wait_for_timeout(wait)
        shot = lambda n: pg.screenshot(path=os.path.join(SHOT, n)) if SHOT else asyncio.sleep(0)
        rep_links = lambda: ev("[...document.querySelectorAll('#tbar a.tb-rep')].map((a) => [a.textContent.trim(), a.getAttribute('href')])")

        # --- a customized report: Add to toolbar memorizes it, then puts it on the toolbar ---
        await go('#/report/txdetail?src=pnl&range=custom&from=2025-01-01&to=2025-12-31&tb=customer&sb=Date&sd=1', 1500)
        b = pg.locator('[data-testid=rp-toolbar]')
        check('TR-01 a report that is not saved offers Add to toolbar', await b.count() == 1 and (await b.text_content()).strip() == 'Add to toolbar')
        await b.click(); await pg.wait_for_selector('#pval')
        await pg.fill('#pval', 'Sales by customer 2025'); await pg.click('.modal-actions button:has-text("Save")')
        await pg.wait_for_function("/saved=/.test(location.hash)", timeout=10000); await pg.wait_for_timeout(1200)
        links = await rep_links()
        check('TR-02 it is memorized and appears on the toolbar with its name', [x[0] for x in links] == ['Sales by customer 2025'], links)
        href = links[0][1] if links else ''
        check('TR-03 the toolbar button keeps the customization (total by, sort by, descending) and the saved report', all(k in href for k in ['tb=customer', 'sb=Date', 'sd=1', 'saved=']), href)
        check('TR-04 the report now says it is on the toolbar', (await pg.locator('[data-testid=rp-toolbar]').text_content()).strip() == '✓ On toolbar')
        check('TR-05 a divider separates report buttons from the standard ones', (await ev(LABELS))[-2:] == ['|', 'Sales by customer 2025'], await ev(LABELS))
        await shot('tbrep-report.png')
        # --- a click opens it with its settings ---
        await pg.click('#tbar a[href="#/dashboard"]'); await pg.wait_for_timeout(900)
        await pg.click('#tbar a.tb-rep'); await pg.wait_for_timeout(1500)
        h = await ev("location.hash")
        check('TR-06 clicking the button opens the saved report with Total by customer, sorted by date descending', 'tb=customer' in h and 'sd=1' in h and await ev("document.querySelector('#cz-tb').value") == 'customer' and await ev("document.querySelector('.page-head h1').textContent") == 'Sales by customer 2025', h)
        check('TR-07 the button is highlighted on its own report only', await ev("document.querySelector('#tbar a.tb-rep').getAttribute('aria-current')") == 'page' and await ev("!document.querySelector('#tbar a[href=\"#/reports\"]').hasAttribute('aria-current')"))
        # --- Reports Center: My reports and Favorites ---
        await go('#/reports?cat=mine', 1000)
        await pg.click('[data-testid=rc-panel] tr:has-text("A/R aging — collections call list") [data-tb]'); await pg.wait_for_timeout(500)
        names = [x[0] for x in await rep_links()]
        check('TR-08 My reports: Add to toolbar puts a memorized report on the toolbar', names == ['Sales by customer 2025', 'A/R aging — collections call list'], names)
        check('TR-09 the row now shows it is on the toolbar', 'On toolbar' in await ev("document.querySelector('[data-testid=rc-panel] tr:nth-child(1) [data-tb]') ? [...document.querySelectorAll('[data-testid=rc-panel] [data-tb]')].map(x => x.textContent).join(',') : ''"))
        await shot('tbrep-myreports.png')
        fav = await ev("(() => { const e = OB.ui.reportEntries().find((x) => x.target.r === 'bs' && !x.target.p && x.status === 'report') || OB.ui.reportEntries().find((x) => x.status === 'report'); OB.ui.toggleReportFav(e.id); return [e.id, e.title]; })()")
        await go('#/reports?cat=fav', 1000)
        await pg.click('[data-testid=rc-panel] [data-tb="fav:%s"]' % fav[0]); await pg.wait_for_timeout(500)
        names = [x[0] for x in await rep_links()]
        check('TR-10 Favorites: Add to toolbar puts a favorite report on the toolbar', names[-1:] == [fav[1]], (names, fav))
        await pg.click('[data-testid=rc-panel] [data-tb="fav:%s"]' % fav[0]); await pg.wait_for_timeout(400)
        check('TR-11 pressing it again takes it off', fav[1] not in [x[0] for x in await rep_links()])
        # --- Customize the toolbar dialog lists saved and favorite reports ---
        await pg.click('#tbar-edit'); await pg.wait_for_selector('[data-testid=toolbar-list]')
        groups = await ev("[...document.querySelectorAll('#tb-pick optgroup')].map((g) => [g.label, [...g.children].map((o) => o.textContent)])")
        gl = dict((g[0], g[1]) for g in groups)
        mine = gl.get('My reports (saved with their customization)', [])
        check('TR-12 the Add list has groups for screens, saved reports and favorites', list(gl.keys()) == ['Screens', 'My reports (saved with their customization)', 'Favorite reports'], list(gl.keys()))
        check('TR-13 reports already on the toolbar are not offered again', 'P&L by class — this year' in mine and 'Sales by customer 2025' not in mine and fav[1] in gl.get('Favorite reports', []), gl)
        await pg.select_option('#tb-pick', label='P&L by class — this year'); await pg.click('#tb-addbtn')
        kinds = await ev("[...document.querySelectorAll('#tb-list li .tb-kind')].map((x) => x.textContent)")
        check('TR-14 report rows in the editor are labelled as saved reports', kinds.count('Saved report') == 3, kinds)
        await shot('tbrep-customize.png')
        await pg.click('.modal-actions button:has-text("Save")'); await pg.wait_for_timeout(500)
        names = [x[0] for x in await rep_links()]
        check('TR-15 Save adds it to the toolbar', names == ['Sales by customer 2025', 'A/R aging — collections call list', 'P&L by class — this year'], names)
        # --- a saved statement: More menu ---
        await pg.click('#tbar a.tb-rep:has-text("P&L by class")'); await pg.wait_for_timeout(1500)
        st = pg.locator('[data-testid=st-toolbar]')
        check('TR-16 the saved statement opens from the toolbar and offers Remove from the toolbar', 'by=class' in await ev("location.hash") and await st.count() == 1 and (await st.text_content()).strip() == 'Remove from the toolbar', await ev("location.hash"))
        await ev("document.querySelector('[data-testid=st-toolbar]').click()"); await pg.wait_for_timeout(800)
        check('TR-17 the statement menu removes it', 'P&L by class — this year' not in [x[0] for x in await rep_links()])
        # --- rename follows, delete removes ---
        await go('#/reports?cat=mine', 1000)
        await pg.click('[data-testid=rc-panel] tr:has-text("A/R aging — collections call list") [data-rn]'); await pg.wait_for_selector('#pval')
        await pg.fill('#pval', 'Collections calls'); await pg.click('.modal-actions button:has-text("Rename")'); await pg.wait_for_timeout(700)
        names = [x[0] for x in await rep_links()]
        check('TR-18 renaming a saved report renames its toolbar button', names == ['Sales by customer 2025', 'Collections calls'], names)
        await pg.click('[data-testid=rc-panel] tr:has-text("Collections calls") [data-rm]'); await pg.click('.modal-actions button:has-text("Delete")'); await pg.wait_for_timeout(700)
        names = [x[0] for x in await rep_links()]
        check('TR-19 deleting a saved report removes its toolbar button', names == ['Sales by customer 2025'], names)
        # --- right-click remove still works on a report button; reload keeps it ---
        await pg.reload(); await pg.wait_for_function("OB.ui.book && OB.ui.book.reports", timeout=60000); await pg.wait_for_timeout(1500)
        names = [x[0] for x in await rep_links()]
        check('TR-20 report buttons are kept after a reload', names == ['Sales by customer 2025'], names)
        await pg.click('#tbar a.tb-rep', button='right')
        check('TR-21 right-click names the report', 'Sales by customer 2025' in await ev("document.querySelector('.tb-ctx [data-k=remove]').textContent"))
        await pg.keyboard.press('Escape')
        # --- another company: no button, but the choice is kept for this one ---
        ids = await ev("OB.ui.toolbarItems().filter((h) => /^rep:/.test(h))")
        await ev("OB.ui.book = Object.assign(Object.create(Object.getPrototypeOf(OB.ui.book)), OB.ui.book, { reports: [] }); OB.ui.redrawToolbar()")
        lab = await ev(LABELS)
        check('TR-22 a company without that saved report shows no button and no stray divider', not await rep_links() and lab[-1] != '|', lab)
        check('TR-23 …and the toolbar choice still holds it for the company that has it', await ev("OB.ui.toolbarItems().filter((h) => /^rep:/.test(h))") == ids and len(ids) == 1, ids)
        check('TR-24 no page errors', not errs, errs[:3])
        await ctx.close()
    print('\n%d passed, %d failed' % (passed, failed))
    sys.exit(1 if failed else 0)

asyncio.run(main())
