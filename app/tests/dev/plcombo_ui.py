"""
VaultBook UI test (developer-only): P&L combined view (RPT-CV) — key-figure strip, view switch (Compare years /
Monthly / T-format), $ / $K / $M units, Top 4 + "N more accounts" rows, account search, the side account panel,
Monthly frozen Total + trend column + unusual-month tint, Net Income kept in view, and print/export still listing
every account. Synthetic sample company only.
Requires: Python 3 + Playwright (Chromium).
Usage: python3 plcombo_ui.py /path/to/app/index.html [screenshot_dir]
"""
import asyncio, os, sys, tempfile
from playwright.async_api import async_playwright

APP = sys.argv[1] if len(sys.argv) > 1 else os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'index.html'))
SHOTS = sys.argv[2] if len(sys.argv) > 2 else ''
results = []
def check(cond, name, detail=''):
    results.append((bool(cond), name)); print(('  ok   ' if cond else '  FAIL ') + name + (('  [' + str(detail) + ']') if detail and not cond else ''))

def money(t):
    t = (t or '').strip().replace('$', '').replace(',', '')
    neg = t.startswith('-') or t.startswith('(')
    t = t.strip('-()')
    if not t: return 0.0
    return -float(t) if neg else float(t)

async def main():
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(tempfile.mkdtemp(prefix='vb_plc_'), viewport={'width': 1440, 'height': 900})
        pg = ctx.pages[0]; errors = []; pg.on('pageerror', lambda e: errors.append(str(e))); ev = pg.evaluate
        await pg.goto('file://' + APP)
        await pg.evaluate("localStorage.setItem('OfflineBooksUS.prefs.v1', JSON.stringify({ menubarSeen: true }))"); await pg.reload()
        await pg.wait_for_selector('#newco')
        await pg.fill('#newco input[name=name]', 'PLC Co'); await pg.check('#newco input[name=sample]')
        await pg.click('#newco button[type=submit]'); await pg.wait_for_function('OB.ui.book'); await pg.wait_for_timeout(1500)
        # a long expense list (the sample company has five), posted as checks in the first months of this fiscal year
        await ev("""(async () => {
            const b = OB.ui.book, bank = b.accounts.find(a => a.type === 'bank'), r = OB.ui.ranges().thisFY, today = OB.ui.workDate();
            const names = ['Office Supplies', 'Software Subscriptions', 'Postage and Delivery', 'Telephone', 'Insurance Premiums', 'Training', 'Travel', 'Meals'];
            for (let i = 0; i < names.length; i++) {
              const a = await b.saveAccount({ name: names[i] + ' (test)', type: 'expense' });
              for (let m = 0; m < 3; m++) { const d = OB.util.addMonths(r[1], m); if (d > today) continue;
                await b.saveTransaction({ type: 'check', date: d, accountId: bank.id, lines: [{ accountId: a.id, amount: String(40 * (i + 1) + m * 35) }] }); }
            }
        })()""")
        go = lambda h: ev("h => location.hash = h", h)
        shot = lambda n: pg.screenshot(path=os.path.join(SHOTS, n)) if SHOTS else asyncio.sleep(0)

        # --- default P&L: key figures and controls ---
        await go('#/report/pnl?range=thisFY'); await pg.wait_for_selector('[data-testid=st-combo]'); await pg.wait_for_timeout(300)
        check(await pg.locator('.sb-kpi, .sb-kpis').count() == 0, 'No key-figure boxes above the report (removed on request)')
        check(await pg.locator('.sb-titlebar [data-cview]').count() == 3 and await pg.locator('.sb-titlebar #st-find').count() == 1 and await pg.locator('#st-form [data-ctop]').count() == 2,
              'View, units and Find sit in the title bar; Top 4 / All in the options row')
        for w in (1440, 1280):
            await pg.set_viewport_size({'width': w, 'height': 900}); await pg.wait_for_timeout(250)
            # items in a row share a line: the title bar centres them, the options row aligns their bottoms; count distinct lines (> 24 px apart)
            rows = await ev("""(() => { const lines = (el, at) => { const ys = [...el.querySelectorAll(':scope > *')].filter(x => x.offsetParent && !x.classList.contains('sr-only') && x.getBoundingClientRect().width > 2).map(x => { const r = x.getBoundingClientRect(); return at === 'mid' ? (r.top + r.bottom) / 2 : r.bottom; }).sort((a, b) => a - b);
                let n = 0, last = -1e9; ys.forEach(y => { if (y - last > 24) n++; last = y; }); return n; };
              return [lines(document.querySelector('.sb-titlebar'), 'mid'), lines(document.querySelector('#st-form'), 'bottom')]; })()""")
            check(rows == [1, 1], f'At {w} px wide the report controls take two bars (title bar + options row)', rows)
            await shot(f'0-bars-{w}.png')
        await pg.set_viewport_size({'width': 1440, 'height': 900}); await pg.wait_for_timeout(200)
        net_row = await ev("document.querySelector('table.sb-table tr.r-grand td.num').textContent")
        check(bool(net_row.strip()), 'Net Income line has an amount', net_row)
        check(await ev("getComputedStyle(document.querySelector('table.sb-table tr.r-grand td')).position") == 'sticky', 'Net Income line stays in view while scrolling (sticky)')
        await shot('1-compare-default.png')

        # --- Top 4 + N more ---
        groups = await ev("""(() => [...document.querySelectorAll('table.sb-table tr.r-more')].map(m => {
            let tr = m.previousElementSibling, vis = 0, hid = 0, sumHid = 0;
            while (tr && !tr.classList.contains('r-hdr')) { if (tr.classList.contains('r-acc')) { if (tr.classList.contains('r-roll')) { hid++; } else vis++; } tr = tr.previousElementSibling; }
            const tot = m.nextElementSibling;
            return { vis, hid, label: m.querySelector('button').textContent, more: m.querySelector('td.num').textContent, total: tot.querySelector('td.num').textContent,
                     shown: [...(function* () { let t = m.previousElementSibling; while (t && !t.classList.contains('r-hdr')) { if (t.classList.contains('r-acc') && !t.classList.contains('r-roll')) yield t.querySelector('td.num').textContent; t = t.previousElementSibling; } })()] };
        }))()""")
        check(len(groups) >= 1, 'At least one long group folds into "+ N more accounts"', groups)
        if groups:
            g = groups[0]
            check(g['vis'] == 4 and str(g['hid']) in g['label'], 'Four largest accounts stay; the label counts the folded ones', g)
            check(abs(sum(money(x) for x in g['shown']) + money(g['more']) - money(g['total'])) < 0.01, 'Visible accounts + "more" line add up to the group total', g)
        await ev("document.querySelector('[data-ctop=\"0\"]').click()"); await pg.wait_for_timeout(200)
        check(await pg.locator('table.sb-table tr.r-more').count() == 0 and await pg.locator('table.sb-table tr.r-roll').count() == 0, '"All accounts" shows every account')
        await go('#/report/pnl?range=thisFY&x=1'); await pg.wait_for_selector('[data-testid=st-combo]')
        check(await ev("document.querySelector('[data-ctop=\"0\"]').getAttribute('aria-pressed')") == 'true', 'The accounts-per-group choice is remembered')
        await ev("document.querySelector('[data-ctop=\"4\"]').click()"); await pg.wait_for_timeout(200)

        # --- print and export keep every account ---
        await pg.emulate_media(media='print')
        disp = await ev("(() => { const r = document.querySelector('table.sb-table tr.r-roll'); return r ? getComputedStyle(r).display : 'none-found'; })()")
        combo_disp = await ev("getComputedStyle(document.querySelector('.sb-cv')).display")
        await pg.emulate_media(media='screen')
        check(disp == 'table-row' and combo_disp == 'none', 'Printing shows the folded accounts and hides the controls', (disp, combo_disp))
        n_screen_all = await ev("document.querySelectorAll('table.sb-table tr.r-acc:not(.r-more)').length")
        n_export = await ev("(() => { const st = OB.reports.statement(OB.ui.book, { kind: 'pl', from: OB.ui.ranges().thisFY[1], to: OB.ui.ranges().thisFY[2], basis: OB.ui.book.company.basis, columns: 'total', compare: [] }); return OB.reports.flattenStatement(st).filter(r => r.kind === 'account').length; })()")
        check(n_screen_all == n_export, 'Every account is still in the table (only hidden on screen), same count as the export rows', (n_screen_all, n_export))

        # --- side panel ---
        await pg.locator('table.sb-table [data-panel]').first.click(); await pg.wait_for_timeout(200)
        check(await ev("!document.getElementById('st-panel').hidden"), 'Panel icon opens the account panel beside the report')
        amts = await ev("[...document.querySelectorAll('.sb-panel-v')].map(x => x.textContent)")
        vals = [abs(money(a)) for a in amts]
        check(len(vals) >= 1 and vals == sorted(vals, reverse=True), 'Panel lists accounts largest first', amts)
        check(await ev("document.activeElement && document.activeElement.hasAttribute('data-panel-close')"), 'Focus moves to the panel close button')
        await shot('2-panel.png')
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(150)
        check(await ev("document.getElementById('st-panel').hidden"), 'Esc closes the panel')
        if groups:
            await pg.locator('table.sb-table .sb-more').first.click(); await pg.wait_for_timeout(150)
            n_items = await pg.locator('.sb-panel-list li').count()
            check(n_items == groups[0]['vis'] + groups[0]['hid'], '"+ N more" opens the panel with every account of that group', (n_items, groups[0]))
            await pg.click('[data-panel-close]')

        # --- search ---
        first_acc = await ev("document.querySelector('table.sb-table tr.r-acc:not(.r-roll):not(.r-more) td.lbl').textContent.trim()")
        term = first_acc.split()[-1][:5]
        await pg.fill('#st-find', term); await pg.wait_for_timeout(200)
        vis_labels = await ev("[...document.querySelectorAll('table.sb-table tr.r-acc')].filter(r => getComputedStyle(r).display !== 'none').map(r => r.querySelector('td.lbl').textContent.trim())")
        check(len(vis_labels) >= 1 and all(term.lower() in l.lower() for l in vis_labels), 'Find an account shows only matching accounts', (term, vis_labels))
        check('found' in await ev("document.getElementById('st-find-n').textContent"), 'Screen readers hear how many accounts matched')
        await pg.fill('#st-find', 'zzqqxx'); await pg.wait_for_timeout(150)
        check(await ev("document.getElementById('st-find-n').textContent") == 'No account matches', 'No match is announced')
        await pg.fill('#st-find', ''); await pg.wait_for_timeout(150)

        # --- units ---
        await ev("document.querySelector('[data-cunit=\"1\"]').click()"); await pg.wait_for_selector('[data-cunit="1"][aria-pressed=true]')
        check((await ev("document.querySelector('table.sb-table tr.r-grand td.num').textContent")).strip().endswith('K'), '$K shows amounts in thousands')
        await ev("document.querySelector('[data-cunit=\"m\"]').click()"); await pg.wait_for_selector('[data-cunit="m"][aria-pressed=true]')
        check((await ev("document.querySelector('table.sb-table tr.r-grand td.num').textContent")).strip().endswith('M'), '$M shows amounts in millions')
        await ev("document.querySelector('[data-cunit=\"\"]').click()"); await pg.wait_for_selector('[data-cunit=""][aria-pressed=true]')

        # --- views ---
        await ev("document.querySelector('[data-cview=compare]').click()"); await pg.wait_for_selector('[data-cview=compare][aria-pressed=true]')
        heads = await ev("[...document.querySelectorAll('table.sb-table thead tr:last-child th.num')].map(x => x.textContent.trim())")
        check(len(heads) >= 3 and any('%' in h for h in heads), 'Compare years: this period, last year, % change and % of income', heads)
        await shot('3-compare-years.png')
        await ev("document.querySelector('[data-cview=monthly]').click()"); await pg.wait_for_selector('[data-cview=monthly][aria-pressed=true]')
        check('by=month' in await ev("location.hash"), 'Monthly view uses month columns')
        check(await pg.locator('table.sb-table th.trend').count() == 1 and await pg.locator('table.sb-table td.trend svg').count() >= 3, 'Monthly view adds a trend line per row')
        tfz_pos = await ev("getComputedStyle(document.querySelector('table.sb-table th.tfz')).position")
        tfz_txt = await ev("document.querySelector('table.sb-table th.tfz').textContent.trim()")
        check(tfz_pos == 'sticky' and tfz_txt.endswith('Total'), 'The Total column stays in place', (tfz_pos, tfz_txt))
        tint = await pg.locator('table.sb-table td.h-up, table.sb-table td.h-dn').count()
        check(tint >= 1, 'Unusual months are tinted', tint)
        check(await pg.locator('#st-view-menu [data-cheat]').count() == 1, '"Highlight unusual months" is in the View menu')
        await ev("document.querySelector('[data-cheat]').click()"); await pg.wait_for_timeout(150)
        check(await pg.locator('table.sb-table td.h-up, table.sb-table td.h-dn').count() == 0, 'The tint can be switched off')
        await ev("document.querySelector('[data-cheat]').click()"); await pg.wait_for_timeout(150)
        await shot('4-monthly.png')
        await ev("document.querySelector('[data-cview=tform]').click()"); await pg.wait_for_selector('[data-cview=tform][aria-pressed=true]')
        check(await pg.locator('.sb-two .two-side').count() == 2, 'T-format: expenses and income side by side')
        totals = await ev("[...document.querySelectorAll('.sb-two .two-t span:last-child')].map(x => x.textContent)")
        check(len(totals) == 2 and totals[0] == totals[1], 'T-format sides total the same', totals)
        await shot('5-tformat.png')
        await ev("document.querySelector('[data-cview=compare]').click()"); await pg.wait_for_selector('[data-cview=compare][aria-pressed=true]')
        check(await pg.locator('.sb-two').count() == 0, 'Leaving T-format returns to the normal layout')

        # --- other reports unchanged ---
        await go('#/report/bs'); await pg.wait_for_selector('table.sb-table'); await pg.wait_for_timeout(200)
        check(await pg.locator('[data-testid=st-combo]').count() == 0 and await pg.locator('.sb-split').count() == 0, 'Balance Sheet keeps its own screen (no P&L controls)')

        # --- phone width ---
        await pg.set_viewport_size({'width': 390, 'height': 844}); await go('#/report/pnl?range=thisFY'); await pg.wait_for_selector('[data-testid=st-combo]'); await pg.wait_for_timeout(300)
        over = await ev("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        check(over <= 1, 'Phone width: the page does not scroll sideways', over)
        await shot('6-phone.png')

        check(not errors, 'No JavaScript errors', errors[:3])
        await ctx.close()
    passed = sum(1 for r in results if r[0]); failed = len(results) - passed
    print(f'\n{passed} passed, {failed} failed'); sys.exit(1 if failed else 0)

asyncio.run(main())
