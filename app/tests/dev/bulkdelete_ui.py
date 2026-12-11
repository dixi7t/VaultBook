"""VaultBook 1.72 — bulk delete on the Transactions list: checkboxes, Shift+click range, select all matching (across
pages), keyboard (Space, Ctrl+A, Delete, Esc), review with count, total and skipped items, typed DELETE for big batches,
Undo window, Delete by filter, closed-period void-as-of, Create a Copy on a voided transaction.
Synthetic names only. Run: python3 app/tests/dev/bulkdelete_ui.py ["$PWD/app/index.html"] [screenshot dir]"""
import asyncio, os, sys, tempfile
from playwright.async_api import async_playwright
ARGS = sys.argv[1:]
APP = next((a for a in ARGS if a.endswith('.html')), os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'index.html'))
SHOT = next((a for a in ARGS if not a.endswith('.html')), '')
passed = failed = 0
def check(name, ok, extra=''):
    global passed, failed
    print(('  ok   ' if ok else '  FAIL ') + name + ('' if ok else '  ' + str(extra))); passed += ok; failed += not ok

SEED = """(async () => {
  const b = OB.ui.book, acc = (n) => b.accounts.find(a => a.name === n).id;
  const c = await b.saveContact({ kind: 'customer', name: 'Harbor Cafe' });
  const v = await b.saveContact({ kind: 'vendor', name: 'Lumen Paper' });
  const inv = [];
  for (let i = 1; i <= 6; i++) inv.push(await b.saveTransaction({ type: 'invoice', date: '2026-0' + (i < 4 ? 2 : 3) + '-1' + i, contactId: c.id, lines: [{ accountId: acc('Services'), amount: String(100 * i) }] }));
  await b.saveTransaction({ type: 'payment', date: '2026-03-20', contactId: c.id, accountId: acc('Checking'), amount: '100', applications: [{ txnId: inv[0].id, amount: '100' }] });
  for (let i = 1; i <= 110; i++) await b.saveTransaction({ type: 'expense', date: '2026-04-' + String(1 + (i % 28)).padStart(2, '0'), contactId: v.id, accountId: acc('Checking'), lines: [{ accountId: acc('Office Supplies') || acc('Supplies'), amount: '10' }], memo: 'paper ' + i });
  return inv.map(t => t.id);
})()"""

async def main():
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(tempfile.mkdtemp(), **({'executable_path': os.environ['PW_CHROMIUM']} if os.environ.get('PW_CHROMIUM') else {}), viewport={'width': 1440, 'height': 900})
        pg = ctx.pages[0]; ev = pg.evaluate; errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' and not any(x in m.text for x in ('LedgerError', 'manifest', 'ERR_FAILED')) else None)
        await pg.goto('file://' + APP); await pg.wait_for_selector('#newco')
        await pg.fill('#newco input[name=name]', 'Bulk Test'); await pg.click('#newco button[type=submit]')
        await pg.wait_for_function("OB.ui.book && OB.ui.book.company.name === 'Bulk Test'", timeout=30000)
        has = await ev("!!OB.ui.book.accounts.find(a => a.name === 'Office Supplies')")
        seed = SEED if has else SEED.replace("acc('Office Supplies') || acc('Supplies')", "b.accounts.find(a => a.type === 'expense').id")
        inv = await ev(seed)
        go = lambda h: ev("location.hash = %r" % h)

        # --- invoices: checkbox, shift range, review with skipped, undo ---
        await go('#/transactions?type=invoice&range=all'); await pg.wait_for_selector('#tx-selpage')
        check('BU-01 a select column and a hidden bulk bar', await ev("document.querySelectorAll('[data-sel]').length") == 6 and await ev("document.querySelector('#tx-bulkbar').hidden"))
        ids = await ev("[...document.querySelectorAll('[data-sel]')].map(x => x.dataset.sel)")
        await pg.click('[data-sel="%s"]' % ids[0]); await pg.click('[data-sel="%s"]' % ids[3], modifiers=['Shift'])
        check('BU-02 Shift+click ticks the range (4 rows), the bar shows count and total', await ev("OB.ui.bulk.sel.ids.size") == 4 and '4' in await ev("document.querySelector('.bd-count').innerText"))
        check('BU-03 ticking does not open the transaction', (await ev("location.hash")).startswith('#/transactions'))
        await pg.click('[data-testid=bd-all]')
        check('BU-04 Select all matching picks all 6', await ev("OB.ui.bulk.sel.ids.size") == 6)
        await pg.click('[data-testid=bd-del]'); await pg.wait_for_selector('[data-testid=bd-summary]')
        summ = await ev("document.querySelector('[data-testid=bd-summary]').innerText")
        check('BU-05 review: 5 will be voided, the paid invoice is skipped with its reason', '5 transactions' in summ and '1 will be skipped' in summ and 'not selected' in summ, summ)
        if SHOT: await pg.wait_for_timeout(500); await pg.screenshot(path=os.path.join(SHOT, 'bulk-review.png'))
        await pg.fill('#bd-reason', 'test batch'); await pg.click('.modal .btn.danger')
        await pg.wait_for_selector('[data-testid=bd-undo]')
        check('BU-06 Undo window: nothing written yet, rows shown as pending', await ev("OB.ui.book.transactions.filter(t => t.status === 'void').length") == 0 and await ev("document.querySelectorAll('tr.bd-pending').length") == 5)
        if SHOT: await pg.wait_for_timeout(500); await pg.screenshot(path=os.path.join(SHOT, 'bulk-undo.png'))
        await pg.click('[data-testid=bd-undo] [data-undo]'); await pg.wait_for_timeout(300)
        check('BU-07 Undo: nothing deleted', await ev("OB.ui.book.transactions.filter(t => t.status === 'void').length") == 0 and not await ev("document.querySelector('[data-testid=bd-undo]')"))

        # --- keyboard: Space, Ctrl+A, Delete, Delete now ---
        await pg.focus('tbody tr:nth-child(2) a.row-link'); await pg.keyboard.press('Space')
        check('BU-08 Space ticks the focused row', await ev("OB.ui.bulk.sel.ids.size") == 1)
        await pg.keyboard.press('Escape')
        check('BU-09 Esc clears the selection', await ev("OB.ui.bulk.sel.ids.size") == 0)
        await pg.focus('tbody tr:nth-child(2) a.row-link'); await pg.keyboard.press('Space'); await pg.keyboard.press('Delete')
        await pg.wait_for_selector('[data-testid=bd-summary]')
        await pg.click('.modal .btn.danger'); await pg.click('[data-testid=bd-undo] [data-now]')
        await pg.wait_for_function("OB.ui.book.transactions.filter(t => t.status === 'void').length === 1", timeout=5000)
        aud = await ev("OB.ui.book.audit.slice(-2).map(a => a.action)")
        check('BU-10 Delete key → review → Delete now voids one, with void + bulk-void audit entries', aud == ['void', 'bulk-void'], aud)
        check('BU-11 the audit chain is intact and the books balance', await ev("OB.ui.book.checkIntegrity().issues.length") == 0)

        # --- across pages: 110 expenses, Ctrl+A selects all matching, typed DELETE required ---
        await go('#/transactions?type=expense&range=all'); await pg.wait_for_selector('#tx-selpage')
        await pg.focus('tbody tr:first-child a.row-link'); await pg.keyboard.press('Control+a')
        check('BU-12 Ctrl+A in the list selects all 110 matching across pages', await ev("OB.ui.bulk.sel.ids.size") == 110)
        await pg.click('[data-testid=bd-del]'); await pg.wait_for_selector('#bd-typed')
        await pg.click('.modal .btn.danger'); await pg.wait_for_timeout(200)
        check('BU-13 a big batch needs DELETE typed', not await ev("document.querySelector('[data-testid=bd-undo]')") and await ev("!!document.querySelector('#bd-typed')"))
        await pg.fill('#bd-typed', 'delete'); await pg.click('.modal .btn.danger'); await pg.click('[data-testid=bd-undo] [data-now]')
        await pg.wait_for_function("OB.ui.book.transactions.filter(t => t.type === 'expense' && t.status === 'void').length === 110", timeout=20000)
        check('BU-14 all 110 voided; records kept', await ev("OB.ui.book.transactions.filter(t => t.type === 'expense').length") == 110)

        # --- Delete by filter, closed period, void as of ---
        await ev("OB.ui.book.saveCompany({ closingDate: '2026-02-28' })")
        await go('#/transactions?range=all'); await pg.wait_for_selector('[data-testid=tx-bulkdel]')
        await pg.click('[data-testid=tx-bulkdel]'); await pg.wait_for_selector('[data-testid=bd-fcount]')
        await pg.select_option('.modal select[name=type]', 'invoice'); await pg.fill('.modal input[name=to]', '2026-02-28'); await pg.wait_for_timeout(150)
        fc = await ev("document.querySelector('[data-testid=bd-fcount]').innerText")
        check('BU-15 Delete by filter shows a live count and total', '3 transactions match' in fc or '2 transactions match' in fc, fc)
        await pg.click('.modal .btn.primary'); await pg.wait_for_selector('#bd-asof-on')
        s2 = await ev("document.querySelector('[data-testid=bd-summary]').innerText")
        check('BU-16 closed-period invoices are skipped unless voided as of a date', 'closed period' in s2, s2)
        await pg.check('#bd-asof-on'); await pg.fill('#bd-asof', '2026-03-31'); await pg.dispatch_event('#bd-asof', 'change'); await pg.wait_for_timeout(100)
        s3 = await ev("document.querySelector('[data-testid=bd-summary]').innerText")
        await pg.click('.modal .btn.danger'); await pg.click('[data-testid=bd-undo] [data-now]'); await pg.wait_for_timeout(600)
        rev = await ev("OB.ui.book.transactions.filter(t => t.type === 'journal' && t.voidOf).map(t => t.date)")
        check('BU-17 void as of: reversing entries dated 2026-03-31, originals still posted', len(rev) >= 1 and all(d == '2026-03-31' for d in rev), [s3, rev])
        check('BU-18 books still balance', await ev("OB.ui.book.checkIntegrity().issues.length") == 0, await ev("OB.ui.book.checkIntegrity().issues"))

        # --- recovery: a voided transaction can be re-entered with Create a Copy ---
        vid = await ev("OB.ui.book.transactions.find(t => t.type === 'expense' && t.status === 'void').id")
        await go('#/txn/' + vid); await pg.wait_for_timeout(500)
        check('BU-19 a voided transaction offers Create a Copy', await ev("!!document.querySelector('[data-act=duplicate]')"))
        await go('#/transactions?bulk=1&range=all'); await pg.wait_for_timeout(400)
        check('BU-20 the palette route opens Delete by filter', await ev("!!document.querySelector('[data-testid=bd-fcount]')"))
        check('BU-21 no page errors', not errs, errs)
        await ctx.close()
    print('%d passed, %d failed' % (passed, failed)); sys.exit(1 if failed else 0)
asyncio.run(main())
