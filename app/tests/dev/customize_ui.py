"""VaultBook 1.76 — Customize Report: Total by, Sort by, ascending/descending, zoom, the Customize Report dialog (Display,
Filters, Header/Footer, Fonts & Numbers), Memorize, Refresh; Sort By on statements; Total by / Sort by on list screens.
Runs on the demo company. Run: python3 app/tests/dev/customize_ui.py ["$PWD/app/index.html"] [screenshot dir]"""
import asyncio, os, sys, tempfile
from playwright.async_api import async_playwright
ARGS = sys.argv[1:]
APP = next((a for a in ARGS if a.endswith('.html')), os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'index.html'))
SHOT = next((a for a in ARGS if not a.endswith('.html')), '')
passed = failed = 0
def check(name, ok, extra=''):
    global passed, failed
    print(('  ok   ' if ok else '  FAIL ') + name + ('' if ok else '  ' + str(extra))); passed += ok; failed += not ok

async def main():
    async with async_playwright() as p:
        exe = os.environ.get('PW_CHROMIUM') or ('/opt/pw-browsers/chromium' if os.path.exists('/opt/pw-browsers/chromium') else None)
        ctx = await p.chromium.launch_persistent_context(tempfile.mkdtemp(), **({'executable_path': exe} if exe else {}), viewport={'width': 1500, 'height': 950})
        pg = ctx.pages[0]; ev = pg.evaluate; errs = []
        pg.on('pageerror', lambda e: errs.append(str(e) + ' ' + (e.stack or '')[:300]))
        await pg.goto('file://' + APP); await pg.wait_for_selector('#load-demo')
        await pg.click('#load-demo')
        await pg.wait_for_function("OB.ui.book && OB.ui.book.transactions.length > 1000", timeout=240000)
        await pg.wait_for_timeout(1500)
        async def go(h, wait=900):
            await ev("location.hash = %r" % h); await pg.wait_for_timeout(wait)
        shot = lambda n: pg.screenshot(path=os.path.join(SHOT, n)) if SHOT else asyncio.sleep(0)
        txt = lambda s: ev("(document.querySelector(%r) || {}).textContent || ''" % s)

        # --- toolbar on a detail report ---
        await go('#/report/txdetail?src=pnl&range=custom&from=2025-01-01&to=2025-12-31')
        tb = await ev("[...document.querySelectorAll('#cz-tb option')].map(o => o.textContent)")
        sb = await ev("[...document.querySelectorAll('#cz-sb option')].map(o => o.textContent)")
        check('CZ-01 Total By lists periods and the dimensions the rows carry', all(x in tb for x in ['Total only', 'Day', 'Week', 'Two week', 'Four week', 'Half month', 'Month', 'Quarter', 'Year', 'Account list', 'Customer', 'Vendor', 'Transaction type']), tb)
        check('CZ-02 Sort By offers Default and every column', sb[:1] == ['Default'] and all(x in sb for x in ['Type', 'Date', 'Num', 'Name', 'Memo', 'Debit', 'Credit', 'Balance']), sb)
        grand0 = await ev("[...document.querySelector('tr.txd-grand').cells].map(c => c.textContent.trim()).slice(-3, -1)")
        await shot('cz-default.png')
        await pg.select_option('#cz-tb', 'customer'); await pg.wait_for_timeout(1300)
        heads = await ev("[...document.querySelectorAll('tr.cz-h')].map(t => t.textContent.trim())")
        grand = await ev("[...document.querySelector('tr.cz-g').cells].map(c => c.textContent.trim()).slice(-3, -1)")
        check('CZ-03 Total by customer: a group per customer, subtotals, grand debits and credits tie to the default report', len(heads) > 3 and 'tb=customer' in await ev("location.hash") and grand == grand0, (heads[:3], grand, grand0))
        await shot('cz-by-customer.png')
        await pg.select_option('#cz-tb', 'month'); await pg.wait_for_timeout(1300)
        await pg.select_option('#cz-sb', 'Credit'); await pg.wait_for_timeout(1300)
        await pg.click('#cz-sd'); await pg.wait_for_timeout(1300)
        heads = await ev("[...document.querySelectorAll('tr.cz-h')].slice(0, 2).map(t => t.textContent.trim())")
        cr = await ev("""(() => { const t = document.querySelector('article.report table'), i = [...t.tHead.rows[0].cells].findIndex(c => c.textContent.trim() === 'Credit');
          const out = []; for (const tr of t.tBodies[0].rows) { if (tr.classList.contains('cz-h') && out.length) break; if (tr.classList.contains('txd-row')) out.push(tr.cells[i].textContent.trim()); } return out.slice(0, 6); })()""")
        nums = [float(x.replace(',', '').replace('(', '-').replace(')', '') or 0) for x in cr]
        check('CZ-04 Total by month, sorted by Credit descending', heads == ['January 2025', 'February 2025'] and nums == sorted(nums, reverse=True) and 'sd=1' in await ev("location.hash"), (heads, cr))
        await pg.select_option('#cz-zoom', '125'); await pg.wait_for_timeout(1200)
        check('CZ-05 Zoom scales the report', await ev("document.querySelector('article.report').style.zoom") == '1.25')
        await shot('cz-month-sorted.png')

        # --- Customize Report dialog ---
        await pg.click('#rp-customize'); await pg.wait_for_selector('.cz-dialog')
        tabs = await ev("[...document.querySelectorAll('[data-cztab]')].map(x => x.textContent)")
        check('CZ-06 dialog has Display, Filters, Header/Footer and Fonts & Numbers', tabs == ['Display', 'Filters', 'Header/Footer', 'Fonts & Numbers'], tabs)
        await pg.fill('#czd-colq', 'mem'); await pg.wait_for_timeout(100)
        vis = await ev("[...document.querySelectorAll('[data-colname]')].filter(x => !x.hidden).map(x => x.textContent.trim())")
        check('CZ-07 column search narrows the list', vis == ['Memo'], vis)
        await shot('cz-dialog.png')
        await pg.uncheck('input[name=col][value="Memo"]'); await pg.fill('#czd-colq', '')
        await pg.click('[data-cztab=filters]')
        await pg.select_option('.cz-frow [name=fcol]', 'Type'); await pg.select_option('.cz-frow [name=fop]', 'eq'); await pg.fill('.cz-frow [name=fval]', 'Invoice')
        await shot('cz-dialog-filters.png')
        await pg.click('[data-cztab=header]'); await pg.check('input[name=hh][value=date]'); await pg.fill('#czd-ttl', 'Invoices by month'); await pg.fill('#czd-ftx', 'Prepared for the lender')
        await shot('cz-dialog-header.png')
        await pg.click('[data-cztab=fonts]'); await pg.check('#czd-dec'); await pg.check('input[name=czd-neg][value=minus]')
        await shot('cz-dialog-fonts.png')
        await pg.click('.modal-actions .btn.primary'); await pg.wait_for_timeout(1500)
        hd = await ev("[...document.querySelector('article.report table').tHead.rows[0].cells].map(c => c.textContent.trim())")
        types = await ev("[...new Set([...document.querySelectorAll('article.report tr.txd-row')].map(tr => tr.cells[0].textContent.trim()))]")
        check('CZ-08 Display: Memo column hidden', 'Memo' not in hd and 'Name' in hd, hd)
        check('CZ-09 Filters: only invoices, note says totals are recalculated', types == ['Invoice'] and 'recalculated' in await txt('.cz-note'), types)
        check('CZ-10 Header/Footer: own title, date prepared, footer line', await txt('article.report header h1') == 'Invoices by month' and await ev("!!document.querySelector('[data-testid=cz-meta]')") and 'Prepared for the lender' in await txt('article.report footer'))
        amts = await ev("[...document.querySelectorAll('article.report tr.cz-t td.num')].map(c => c.textContent.trim()).filter(Boolean).slice(0, 4)")
        check('CZ-11 Fonts & Numbers: without cents', amts and all('.' not in a for a in amts), amts)
        await shot('cz-customized.png')

        # --- Memorize keeps the customization; Refresh keeps it too ---
        await pg.click('#rp-saveview'); await pg.wait_for_selector('#pval'); await pg.fill('#pval', 'Invoices by month (lender)')
        await pg.locator('.modal-actions button', has_text='Save').click(); await pg.wait_for_timeout(900)
        sv = await ev("OB.ui.book.reports.find(x => x.name === 'Invoices by month (lender)')")
        check('CZ-12 Memorize stores total by, sort, filters, columns and header settings', sv and sv['params'].get('tb') == 'month' and sv['params'].get('sb') == 'Credit' and 'Invoice' in sv['params'].get('flt', '') and 'Memo' in sv['params'].get('hc', '') and sv['params'].get('ttl') == 'Invoices by month', sv and sv['params'])
        await go('#/reports'); await go(await ev("OB.ui.savedReportHref(OB.ui.book.reports.find(x => x.name === 'Invoices by month (lender)'))"), 1300)
        check('CZ-13 the memorized report reopens customized', 'Invoices by month' == await txt('article.report header h1') and await ev("document.querySelectorAll('tr.cz-h').length") > 1)
        await pg.click('#rp-refresh'); await pg.wait_for_timeout(1200)
        check('CZ-14 Refresh re-runs with the same settings', await ev("document.querySelectorAll('tr.cz-h').length") > 1)

        # --- General Ledger: one table per account regrouped; sort keeps accounts and running balances ---
        await go('#/report/gl?range=custom&from=2026-01-01&to=2026-03-31&tb=vendor', 1300)
        check('CZ-15 General Ledger by vendor: one table, vendor groups', await ev("document.querySelectorAll('article.report table').length") == 1 and await ev("document.querySelectorAll('tr.cz-h').length") > 2)
        await go('#/report/gl?range=custom&from=2026-01-01&to=2026-03-31', 1300)
        closing0 = await ev("[...document.querySelectorAll('article.report tr.subtotal')].map(tr => tr.cells[tr.cells.length - 1].textContent.trim())")
        await go('#/report/gl?range=custom&from=2026-01-01&to=2026-03-31&sb=Debit&sd=1', 1300)
        lastbal = await ev("""(() => { const out = []; let last = null; for (const tr of document.querySelector('article.report table').tBodies[0].rows) {
            if (tr.classList.contains('subtotal')) { out.push(last); last = null; } else if (tr.cells.length > 3 && !tr.classList.contains('cz-h') && !tr.classList.contains('muted')) last = tr.cells[tr.cells.length - 1].textContent.trim(); } return out; })()""")
        check('CZ-16 sorted General Ledger: each account still ends at its closing balance', [x for x in lastbal if x] == [c for c, x in zip(closing0, lastbal) if x], (closing0[:5], lastbal[:5]))
        await shot('cz-gl-sorted.png')

        # --- every report still runs with Total by month and a sort ---
        keys = await ev("Object.keys(OB.ui.REPORTS).filter(k => !OB.ui.REPORTS[k].href && !OB.ui.REPORTS[k].alias && !OB.ui.REPORTS[k].statement)")
        broken = []
        for k in keys:
            await go('#/report/%s' % k, 500)
            ch = await ev("[...document.querySelectorAll('#cz-tb option')].map(o => o.value)")
            sc = await ev("[...document.querySelectorAll('#cz-sb option')].map(o => o.value)")
            t = 'month' if 'month' in ch else ''
            if t or len(sc) > 1:
                await ev("location.hash = '#/report/' + %r + '?' + OB.ui.qs({ tb: %r, sb: %r, sd: '1' })" % (k, t, sc[-1] if len(sc) > 1 else '')); await pg.wait_for_timeout(600)
                if await ev("/went wrong/.test(document.body.innerText) || !document.querySelector('article.report')"): broken.append(k)
        check('CZ-17 all %d reports run with Total by and Sort by' % len(keys), not broken, broken)

        # --- statements: Sort By ---
        await go('#/report/pnl?range=custom&from=2025-01-01&to=2025-12-31', 1300)
        await pg.select_option('#st-sortby', '0'); await pg.wait_for_timeout(1300)
        check('CZ-18 Profit and Loss: Sort By the amount column, high to low, with an order button', 'sort=0%3Adesc' in await ev("location.hash") and await ev("!!document.querySelector('#st-sortdir')"))
        await pg.click('#st-sortdir'); await pg.wait_for_timeout(1300)
        check('CZ-19 the order button flips to low to high', 'sort=0%3Aasc' in await ev("location.hash"))

        # --- lists ---
        await go('#/transactions?range=all', 1300)
        await pg.select_option('[data-testid=cz-listbar] #cz-tb', 'ttype'); await pg.wait_for_timeout(1500)
        check('CZ-20 Transactions list: Total by transaction type, whole list', 'tb=ttype' in await ev("location.hash") and await ev("document.querySelectorAll('tr.cz-h').length") > 3 and await ev("!!document.querySelector('tr.cz-g')"))
        await shot('cz-transactions.png')
        await go('#/customers', 1000)
        await pg.select_option('[data-testid=cz-listbar] #cz-sb', 'Open balance'); await pg.click('[data-testid=cz-listbar] #cz-sd'); await pg.wait_for_timeout(1300)
        bal = await ev("""(() => { const t = document.querySelector('table.data'), i = [...t.tHead.rows[0].cells].findIndex(c => c.textContent.trim() === 'Open balance');
          return [...t.tBodies[0].rows].filter(r => r.cells.length > i && !r.classList.contains('cz-t')).map(r => r.cells[i].textContent.trim()); })()""")
        nums = [float(x.replace(',', '').replace('(', '-').replace(')', '').replace('$', '') or 0) for x in bal]
        check('CZ-21 Customers: Sort by open balance, high to low', nums and nums == sorted(nums, reverse=True), bal[:6])
        regid = await ev("OB.ui.book.accounts.find(a => a.name === 'Checking').id")
        await go('#/register/%s?tb=month' % regid, 1500)
        check('CZ-22 Register: Total by month', await ev("document.querySelectorAll('tr.cz-h').length") > 2)

        check('CZ-23 no page errors', not errs, errs[:5])
        await ctx.close()
    print('\n%d passed, %d failed' % (passed, failed)); sys.exit(1 if failed else 0)
asyncio.run(main())
