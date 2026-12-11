"""
VaultBook QuickBooks Desktop company file (.qbw) UI test (developer-only, 1.68).
1. The Companies screen offers a .qbw drop area; the bundled reader really loads and runs (a file that is not a company
   file is refused with the reader's own explanation); a QuickBooks backup (.qbb) is told apart.
2. With the reader's answer stubbed by the synthetic company of tests/qbw.tests.js (no real .qbw file is in the repo),
   choosing a .qbw creates the company from it (name, legal name, fiscal year), opens the import preview, imports,
   every balance ties, payments are applied as QuickBooks applied them, and line memos, classes and addresses come across.
3. A .qbw dropped anywhere in a company that already has transactions opens a new company from it.
Requires: Python 3 + Playwright (Chromium) + Node (to read the synthetic company from tests/qbw.tests.js).
Usage: python3 qbw_ui.py /path/to/app/index.html [screenshot-dir]
"""
import asyncio, json, os, subprocess, sys, tempfile
from playwright.async_api import async_playwright

APP = sys.argv[1] if len(sys.argv) > 1 else os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'index.html'))
SHOTS = sys.argv[2] if len(sys.argv) > 2 else ''
URL = 'file://' + APP
JS = os.path.join(os.path.dirname(APP), 'js')
results = []

def check(cond, name, detail=''):
    results.append((bool(cond), name))
    print(('  ok   ' if cond else '  FAIL ') + name + (('  [' + str(detail) + ']') if detail and not cond else ''))

def sample():
    code = ("var p=require('path');['util','schema'].forEach(function(f){require(p.join(process.argv[1],'js',f+'.js'))});"
            "OB.tests=[];require(p.join(process.argv[1],'tests','qbw.tests.js'));process.stdout.write(JSON.stringify(OB.qbwSample()))")
    return subprocess.check_output(['node', '-e', code, os.path.dirname(APP)]).decode()

async def main():
    raw = sample()
    tmp = tempfile.mkdtemp(prefix='vb_qbw_')
    junk = os.path.join(tmp, 'Not A Company.qbw'); open(junk, 'wb').write(b'\x07' * 8192)
    qbb = os.path.join(tmp, 'Riverside.qbb'); open(qbb, 'wb').write(b'\x00' * 64)
    good = os.path.join(tmp, 'Riverside.qbw'); open(good, 'wb').write(b'\x00' * 64)
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(os.path.join(tmp, 'profile'), viewport={'width': 1440, 'height': 900})
        pg = ctx.pages[0]; errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        ev = pg.evaluate

        await pg.goto(URL); await pg.wait_for_selector('#newco')
        check(await pg.is_visible('[data-testid=co-qbw]'), 'Companies screen shows the .qbw drop area')
        acc = await ev("document.querySelector('#qb-newco').accept")
        check('.qbw' in acc, 'Create from QuickBooks files accepts .qbw', acc)
        if SHOTS: await pg.screenshot(path=os.path.join(SHOTS, 'qbw-companies.png'), full_page=True)

        # 1. the real reader: loads from js/vendor on file://, runs, explains
        await pg.set_input_files('#co-qbw-file', junk)
        await pg.wait_for_function("document.body.innerText.includes('could not be read')", timeout=20000)
        txt = await ev('document.body.innerText')
        check('not a SQL Anywhere' in txt and '2018 and newer' in txt, 'A file that is not a company file is refused with the reader\'s explanation', txt[-400:])
        check(await ev('!!window.__OB_QBW_WASM_B64__'), 'Bundled reader loaded on first use')
        check(await ev("async () => (await OB.db.listCompanies()).length") == 0, 'Nothing was created for the bad file')
        await pg.keyboard.press('Escape')
        await pg.goto(URL); await pg.wait_for_selector('#newco')
        await pg.set_input_files('#co-qbw-file', qbb)
        await pg.wait_for_function("document.body.innerText.includes('backup or portable file')", timeout=10000)
        check(True, 'A QuickBooks backup (.qbb) is told apart with what to do')
        await pg.keyboard.press('Escape')

        # 2. a company file (reader stubbed with the synthetic company)
        await pg.goto(URL); await pg.wait_for_selector('#newco')
        await ev("raw => { OB.qbw.read = () => Promise.resolve(JSON.parse(raw)); }", raw)
        await pg.set_input_files('#co-qbw-file', good)
        await pg.wait_for_selector('[data-testid=migrate-preview]', timeout=20000)
        check(await ev('location.hash') == '#/migrate', 'Opens straight into the import preview', await ev('location.hash'))
        co = await ev("({ n: OB.ui.book.company.name, l: OB.ui.book.company.legalName, f: OB.ui.book.company.fiscalYearStartMonth, a: OB.ui.book.company.address })")
        check(co['n'] == 'Riverside Consulting' and co['l'] == 'Riverside Consulting LLC' and co['f'] == 7 and 'River Rd' in co['a'], 'Company created with the file\'s name, legal name, address and fiscal year', co)
        prev = await pg.inner_text('[data-testid=migrate-preview]')
        check('Read from the QuickBooks Desktop 2024 R6 company file' in prev, 'Preview says what was read', prev[:300])
        check('all 11 stored figures agree' in prev, 'Preview shows QuickBooks\' own file check', prev[:400])
        files = await pg.inner_text('.mg-files')
        check('8 transactions' in files, 'File recognised as the company file with its counts', files)
        if SHOTS: await pg.screenshot(path=os.path.join(SHOTS, 'qbw-preview.png'), full_page=True)
        await pg.click('#mg-go')
        await pg.wait_for_selector('[data-testid=migrate-result]', timeout=30000)
        res = await pg.inner_text('[data-testid=migrate-result]')
        check('Every account balance equals QuickBooks' in res, 'Result: every account balance equals the company file', res[:300])
        n = await ev("OB.ui.book.transactions.filter(t => t.status === 'posted').length")
        check(n == 8, 'All 8 posting transactions imported', n)
        bank = await ev("OB.ui.book.accountBalance(OB.ui.book.accounts.find(a => a.name === 'Checking').id)")
        check(bank == 125000, 'Checking balance 1,250.00', bank)
        got = await ev("""(() => { const b = OB.ui.book, inv = (n) => b.transactions.find(t => t.type === 'invoice' && t.number === n);
          const acme = b.contacts.find(c => c.name === 'Acme Corp'), l = inv('1001').lines[0];
          return { paid: b.openBalanceAsOf(inv('1002'), '2026-12-31'), open: b.openBalanceAsOf(inv('1001'), '2026-12-31'), memo: l.description,
            cls: (b.classes.find(c => c.id === l.classId) || {}).name, addr: acme.address, ship: acme.shipAddress }; })()""")
        check(got['paid'] == 0 and got['open'] == 50000, 'The payment is applied to the invoice QuickBooks applied it to', got)
        check(got['memo'] == 'Strategy sessions, January' and got['cls'] == 'Retail', 'Line memo and class came across', got)
        check('9 Elm St' in got['addr'] and 'Dock 4' in got['ship'], 'Customer bill-to and ship-to addresses came across', got)
        if SHOTS: await pg.screenshot(path=os.path.join(SHOTS, 'qbw-result.png'), full_page=True)

        # 3. drop a .qbw anywhere in a company that has transactions → a new company from it
        before = await ev("async () => (await OB.db.listCompanies()).length")
        await ev("""raw => { const r = JSON.parse(raw); r.info.name = 'Second Co'; OB.qbw.read = () => Promise.resolve(r);
          const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array(64)], 'Second.QBW'));
          document.querySelector('main, body').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })); }""", raw)
        await pg.wait_for_function("OB.ui.book && OB.ui.book.company.name === 'Second Co' && !!document.querySelector('[data-testid=migrate-preview]')", timeout=20000)
        after = await ev("async () => (await OB.db.listCompanies()).length")
        check(after == before + 1, 'Dropping a .qbw anywhere opens a new company from it', (before, after))

        # 4. (1.74.1) the browser closed the database connections under the app (site data cleared, storage error,
        #    tab frozen): dropping a .qbw must still work, on live connections, not fail with
        #    "Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing."
        await pg.add_init_script("""(() => { window.__vbDbs = []; const o = IDBFactory.prototype.open;
          IDBFactory.prototype.open = function () { const r = o.apply(this, arguments); r.addEventListener('success', () => window.__vbDbs.push(r.result)); return r; }; })()""")
        await pg.goto(URL); await pg.wait_for_function("OB.ui.book && document.querySelector('#main .page')", timeout=20000)
        await ev("location.hash = '#/companies'"); await pg.wait_for_selector('#newco')   # the open company already has an import waiting
        kill = "() => { const n = window.__vbDbs.length; window.__vbDbs.forEach((d) => d.close()); window.__vbDbs = []; return n; }"
        closed = await ev(kill)
        await ev("""raw => { const r = JSON.parse(raw); r.info.name = 'Third Co'; OB.qbw.read = () => Promise.resolve(r);
          const e0 = OB.ui.error; window.__vbErr = ''; OB.ui.error = (x) => { window.__vbErr = String(x && x.message || x); e0(x); };
          const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array(64)], 'Third.qbw'));
          document.body.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })); }""", raw)
        await pg.wait_for_function("(OB.ui.book && OB.ui.book.company.name === 'Third Co' && !!document.querySelector('[data-testid=migrate-preview]')) || !!window.__vbErr", timeout=20000)
        txt = await ev('window.__vbErr')
        check(closed >= 2 and not txt and await ev("OB.ui.book && OB.ui.book.company.name") == 'Third Co',
              'After the browser closed the database connections, dropping a .qbw still creates the company', (closed, txt))
        await ev(kill)   # and again before Import: the open company's own connection is gone too
        await pg.click('#mg-go')
        await pg.wait_for_selector('[data-testid=migrate-result]', timeout=30000)
        n3 = await ev("OB.ui.book.transactions.filter(t => t.status === 'posted').length")
        reread = await ev("async () => { const a = await OB.db.openCompanyAdapter(OB.ui.book.company.id); const d = await a.loadAll(); a.close(); return d.transactions.filter(t => t.status === 'posted').length; }")
        check(n3 == 8 and reread == 8, 'Import after a closed connection saves every transaction to the database', (n3, reread))
        names = await ev("async () => (await OB.db.listCompanies()).map(c => c.name)")
        check('Third Co' in names, 'The company list reads again after its connection was closed', names)

        check(not errors, 'No page errors', errors[:3])
        await ctx.close()
    bad = [n for ok, n in results if not ok]
    print('\n%d passed, %d failed' % (len(results) - len(bad), len(bad)))
    sys.exit(1 if bad else 0)

asyncio.run(main())
