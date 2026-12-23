"""Current period (Alt+F2) in the browser (1.85.0): once a period is set, every entry in the Reports Center, every report
behind an old alias, the custom report builder, a new statement design, the EBITDA dashboard, the snapshot and the workbook
export open on it; Alt+F2 on a report changes the period for all reports, F2 only for that report.
Usage: python3 period_ui.py /path/to/app/index.html"""
import asyncio, sys, os, tempfile
from playwright.async_api import async_playwright
APP = sys.argv[1] if len(sys.argv) > 1 else os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'index.html'))
res = []
def check(ok, msg, info=''):
    res.append(bool(ok)); print(('  ok   ' if ok else '  FAIL ') + msg + ('' if ok else '  -> ' + str(info)))
# the dates the screen opened on, whatever kind of report it is
DATES = """(() => { const v = (s) => { const x = document.querySelector(s); return x ? x.value : undefined; };
  const f = v('#rp-from') || v('#st-from') || v('#dz-from') || v('#rb-form [name=from]'), t = v('#rp-to') || v('#st-to') || v('#dz-to') || v('#rb-form [name=to]');
  return { from: f, to: t, asOf: v('#rp-asof'), year: v('#rp-year') }; })()"""
async def main():
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(tempfile.mkdtemp(), viewport={'width': 1500, 'height': 900})
        pg = ctx.pages[0]; ev = pg.evaluate; errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        async def go(h, w=250): await ev(f"OB.ui.dirty = false; location.hash = '#/reports'"); await pg.wait_for_timeout(60); await ev(f"OB.ui.dirty = false; location.hash = '{h}'"); await pg.wait_for_timeout(w)
        async def key(k, w=300): await pg.keyboard.press(k); await pg.wait_for_timeout(w)
        async def period(a, b): await key('Alt+F2'); await pg.keyboard.type(a); await key('Enter', 100); await pg.keyboard.type(b); await key('Enter', 600)
        await pg.goto('file://' + APP); await pg.wait_for_selector('#newco')
        await pg.fill('#newco input[name=name]', 'Period UI Co'); await pg.check('#newco input[name=sample]')
        await pg.click('#newco button[type=submit]'); await pg.wait_for_function('OB.ui.book'); await pg.wait_for_timeout(1500)
        await ev("(() => { const c = OB.ui.book.company; c.features = Object.assign({}, c.features, { budgets: true, classes: true, 1099: true }); })()")
        y = int((await ev('OB.util.today()'))[:4]) - 1; A, B = f'{y}-01-01', f'{y}-12-31'   # last year: nothing can match by accident

        await go('#/report/pnl?range=lastMonth')                      # goes into Recently opened with its own dates
        await go('#/report/gl'); await period(f'1/1/{y}', f'12/31/{y}')
        check(await ev('OB.ui.period()') == {'from': A, 'to': B}, 'Alt+F2 on a report sets the current period of the company', await ev('OB.ui.period()'))
        d = await ev(DATES); check((d['from'], d['to']) == (A, B), 'The report on screen moves to it', d)
        check(await ev("!(OB.prefs.get('reportRecent:' + OB.ui.book.company.id) || []).some(x => /[?&](range|from|to|asOf)=/.test(x.hash))"), 'Recently opened reports lose their old dates')

        bad, n = [], 0
        def off(d):
            if d.get('from') is not None or d.get('to') is not None: return (d.get('from') or A, d['to']) != (A, B)
            if d.get('asOf') is not None: return d['asOf'] != B
            return d.get('year') is not None and d['year'] != str(y)
        hrefs = await ev("[...new Set(OB.ui.reportEntries().filter(e => e.status !== 'planned').map(e => OB.ui.reportEntryHref(e)).concat(Object.keys(OB.ui.REPORTS).map(k => '#/report/' + k)))]")
        for h in hrefs:
            await go(h, 200)
            d = await ev(DATES)
            if any(d.get(k) is not None for k in ('from', 'to', 'asOf', 'year')): n += 1
            hv = await ev('location.hash')
            if 'cmp=pp' in hv and d.get('to') == B and d.get('from') == f'{y}-12-01': continue   # month over month: the last month of the period
            if off(d): bad.append((h, d))
        check(n > 60 and not bad, f'All {n} dated reports open on the current period', bad)

        await go('#/designer/new?tpl=blankpl'); d = await ev(DATES); check((d['from'], d['to']) == (A, B), 'A new statement design opens on it', d)
        await go('#/ebitda'); check(await ev("document.querySelector('#eb-range').value") == 'period', 'EBITDA dashboard opens on it')
        await go('#/snapshot'); check('Current period' in (await ev("document.querySelector('.tile[data-id=incexp] .tile-sub').textContent")), 'Snapshot panels open on it')
        await ev("OB.ui.book.saveCompany({ taxForm: '1120S' })"); await go('#/taxlines'); check(await ev(f"!!document.querySelector('a[href*=\"taxsum\"][href*=\"{A}\"]')"), 'Tax lines links to the income tax summary of that year')
        await go('#/reports'); await pg.click('#rp-workbook'); await pg.wait_for_timeout(300)
        check([await pg.input_value('#wb-from'), await pg.input_value('#wb-to')] == [A, B], 'Financial workbook offers it'); await key('Escape')
        cid = await ev("OB.ui.book.contacts.find(c => c.kind === 'customer').id")
        await go('#/statement/' + cid); check([await pg.input_value('#st-from'), await pg.input_value('#st-to')] == [A, B], 'Customer statement opens on it')

        await go('#/reports'); y2 = y + 1; await period(f'1/1/{y2}', f'12/31/{y2}'); await go('#/report/bs')   # the sample books are this year's
        hs = await ev("[...document.querySelectorAll('a[href*=\"#/report/gl?\"]')].map(a => a.getAttribute('href'))")
        check(hs and all(f'from={y2}-01-01' in h for h in hs), 'Balance Sheet lines open the ledger from the start of the period', [h for h in hs if f'from={y2}-01-01' not in h][:3])
        tie = await ev("""(() => { const b = OB.ui.book, p = OB.ui.period(); return b.accounts.filter(a => OB.schema.isBS(a.type)).every(a => {
          const g = OB.reports.generalLedger(b, { from: p.from, to: p.to, accountIds: [a.id] }).accounts[0]; return (g ? g.closing : 0) === b.accountBalance(a.id, p.to); }); })()""")
        check(tie, 'That ledger still ends on the Balance Sheet amount'); await go('#/reports'); await period(f'1/1/{y}', f'12/31/{y}')

        # an explicit choice on one report still works, and stays on that report
        await go('#/report/pnl'); await key('F2'); await pg.keyboard.type(f'4/1/{y}'); await key('Enter', 100); await pg.keyboard.type(f'6/30/{y}'); await key('Enter', 600)
        d = await ev(DATES); check((d['from'], d['to']) == (f'{y}-04-01', f'{y}-06-30'), 'F2 changes the dates of one report', d)
        check(await ev('OB.ui.period()') == {'from': A, 'to': B}, 'F2 leaves the current period alone')
        await go(f'#/report/pnl?from={y}-02-01&to={y}-02-28'); d = await ev(DATES); check((d['from'], d['to']) == (f'{y}-02-01', f'{y}-02-28'), 'A link with its own dates keeps them', d)

        # back to the fiscal year: nothing is left pointing at a period that is gone
        await go('#/builder'); await go('#/report/pnl?range=period'); await key('Alt+F2'); await pg.click('#sd-reset'); await pg.wait_for_timeout(600)
        fy = await ev("OB.ui.ranges().fyToDate.slice(1)"); d = await ev(DATES); check([d['from'], d['to']] == fy, 'Back to the fiscal year', d)
        await go('#/builder'); d = await ev(DATES); check([d['from'], d['to']] == fy, 'The report builder follows too', d)
        check(not errs, 'No page errors', errs); await ctx.close()
    print(f'{sum(res)}/{len(res)} period checks passed'); sys.exit(0 if all(res) else 1)
asyncio.run(main())
