"""VaultBook — Export the whole company to QuickBooks Desktop (.iif) UI test (developer-only, 1.81).
On the demo company: File > Export to QuickBooks Desktop opens #/qbd/export with the lists and counts, Download saves
one Windows-1252 .iif that VaultBook's QuickBooks importer parses with no errors, and every account's total in it
equals VaultBook's. The QuickBooks Desktop page links to it.
Run: python3 app/tests/dev/qbexport_all_ui.py ["$PWD/app/index.html"] [screenshot dir]"""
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
        tmp = tempfile.mkdtemp()
        ctx = await p.chromium.launch_persistent_context(os.path.join(tmp, 'profile'), **({'executable_path': exe} if exe else {}), viewport={'width': 1440, 'height': 950}, accept_downloads=True)
        pg = ctx.pages[0]; ev = pg.evaluate; errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('file://' + APP); await pg.wait_for_selector('#load-demo')
        await pg.click('#load-demo')
        await pg.wait_for_function("OB.ui.book && OB.ui.book.transactions.length > 1000", timeout=240000)
        await pg.wait_for_timeout(1500)
        await ev("location.hash = '#/qbd'"); await pg.wait_for_timeout(800)
        check('QE-01 QuickBooks Desktop page links to the whole-company export', await pg.is_visible('[data-testid=qbd-export-link]'))
        await pg.click('[data-testid=qbd-export-link]'); await pg.wait_for_selector('[data-testid=qbx-summary]')
        txt = await ev('document.querySelector("#main").innerText')
        check('QE-02 page shows lists, transaction counts and the QuickBooks steps', 'Invoices' in txt and 'Bills' in txt and 'File › New Company' in txt and 'Import › IIF Files' in txt, txt[:300])
        if SHOT: await pg.screenshot(path=os.path.join(SHOT, 'qbexport-page.png'), full_page=True)
        async with pg.expect_download() as dl:
            await pg.click('[data-testid=qbx-download]')
        d = await dl.value; path = os.path.join(tmp, d.suggested_filename); await d.save_as(path)
        data = open(path, 'rb').read()
        check('QE-03 download is an .iif named for the company', d.suggested_filename.endswith('.iif') and 'QuickBooks_Desktop' in d.suggested_filename, d.suggested_filename)
        check('QE-04 file starts with the chart of accounts and uses CRLF', data.startswith(b'!ACCNT\tNAME') and b'\r\n' in data and b'\n' not in data.replace(b'\r\n', b''))
        res = await ev("""(t) => { const b = OB.ui.book, r = OB.qbexport.companyIIF(b), m = OB.qbimport.read([{ name: 'x.iif', text: t }]);
          const want = {}, got = {};
          b.transactions.filter((x) => x.status === 'posted').forEach((x) => (x.splits || []).forEach((s) => { const k = r.accountNames[s.accountId]; want[k] = (want[k] || 0) + s.amount; }));
          m.txns.forEach((x) => x.rows.forEach((y) => { got[y.account] = (got[y.account] || 0) + y.amount; }));
          const off = Object.keys(Object.assign({}, want, got)).filter((k) => (want[k] || 0) !== (got[k] || 0));
          return { errors: m.errors.length, txns: m.txns.length, expected: r.txnCount, off }; }""", data.decode('cp1252'))
        check('QE-05 the downloaded file parses with no errors, one entry per transaction', res['errors'] == 0 and res['txns'] == res['expected'], res)
        check('QE-06 every account in the file ties to VaultBook', not res['off'], res['off'][:5])
        check('QE-07 no page errors', not errs, errs[:3])
        await ctx.close()
    print('%d passed, %d failed' % (passed, failed))
    sys.exit(1 if failed else 0)
asyncio.run(main())
