"""VaultBook 1.75 — right-click menu on a transaction: lists, registers, reports and the open form; type-specific items
(invoice Print / PDF / Email / Receive payment, bill Pay bill, estimate Convert to invoice); Delete goes through the bulk
review and Undo (closed or reconciled entries are protected); keyboard Shift+F10 / context-menu key; text fields keep
the browser's own menu. Synthetic names only. Run: python3 app/tests/dev/ctxmenu_ui.py ["$PWD/app/index.html"] [shots dir]"""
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
  const b = OB.ui.book, acc = (n) => b.accounts.find(a => a.name === n).id, exp = b.accounts.find(a => a.type === 'expense').id;
  const c = await b.saveContact({ kind: 'customer', name: 'Harbor Cafe', email: 'ap@harbor.example' });
  const v = await b.saveContact({ kind: 'vendor', name: 'Lumen Paper' });
  const inv = await b.saveTransaction({ type: 'invoice', date: '2026-03-10', contactId: c.id, lines: [{ accountId: acc('Services'), amount: '450' }] });
  const old = await b.saveTransaction({ type: 'invoice', date: '2026-01-15', contactId: c.id, lines: [{ accountId: acc('Services'), amount: '90' }] });
  const bill = await b.saveTransaction({ type: 'bill', date: '2026-03-12', contactId: v.id, lines: [{ accountId: exp, amount: '120' }] });
  const est = await b.saveTransaction({ type: 'estimate', date: '2026-03-14', contactId: c.id, lines: [{ accountId: acc('Services'), amount: '800' }] });
  await b.saveCompany({ closingDate: '2026-01-31' });
  return { inv: inv.id, old: old.id, bill: bill.id, est: est.id, cust: c.id };
})()"""

MENU = "[...document.querySelectorAll('.ctx-menu [role=menuitem]')].map(x => x.textContent.trim())"

async def main():
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(tempfile.mkdtemp(), accept_downloads=True, **({'executable_path': os.environ['PW_CHROMIUM']} if os.environ.get('PW_CHROMIUM') else {}), viewport={'width': 1440, 'height': 900})
        pg = ctx.pages[0]; ev = pg.evaluate; errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' and not any(x in m.text for x in ('LedgerError', 'manifest', 'ERR_FAILED')) else None)
        await pg.goto('file://' + APP); await pg.wait_for_selector('#newco')
        await pg.fill('#newco input[name=name]', 'Menu Test'); await pg.click('#newco button[type=submit]')
        await pg.wait_for_function("OB.ui.book && OB.ui.book.company.name === 'Menu Test'", timeout=30000)
        ids = await ev(SEED)
        async def go(h):
            await ev("location.hash = %r" % h); await pg.wait_for_timeout(500)
        row = lambda i: 'tr[data-href="#/txn/%s"]' % i
        async def rclick(sel, **kw):
            await pg.click(sel, button='right', **kw); await pg.wait_for_timeout(150)
        async def menu():
            return await ev(MENU)

        # --- lists ---
        await go('#/transactions?range=all'); await pg.wait_for_selector(row(ids['inv']))
        await rclick(row(ids['inv']) + ' td:nth-child(3)')
        m = await menu()
        want = ['Open invoice', 'Print invoice…', 'Download PDF', 'Email invoice…', 'Receive payment', 'Write off as bad debt…', 'Duplicate', 'Make recurring…', 'Reclassify…', 'Transaction journal (debits and credits)', 'Audit history', 'Delete invoice…', 'Void…']
        check('CM-01 right-click an invoice row: Open, Print, PDF, Email, Receive payment, More-menu items, Reclassify, Delete, Void', m == want, m)
        check('CM-02 the menu names the entry and the list did not navigate', 'Invoice' in await ev("document.querySelector('.ctx-menu .ctx-head').textContent") and (await ev('location.hash')).startswith('#/transactions'))
        if SHOT: await pg.screenshot(path=os.path.join(SHOT, 'ctx-invoice-row.png'))
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(100)
        check('CM-03 Esc closes the menu (and does not leave the page)', not await ev("document.querySelector('.ctx-menu')") and (await ev('location.hash')).startswith('#/transactions'))
        await rclick(row(ids['bill']) + ' td:nth-child(3)')
        m = await menu()
        check('CM-04 a bill: Pay bill, no Print invoice', 'Pay bill' in m and not any(x.startswith('Print') for x in m), m)
        await pg.mouse.click(5, 5); await pg.wait_for_timeout(100)
        check('CM-05 a click outside closes it', not await ev("document.querySelector('.ctx-menu')"))
        await go('#/transactions?type=estimate&range=all&status=all'); await pg.wait_for_selector(row(ids['est']))
        await rclick(row(ids['est']) + ' td:nth-child(3)')
        m = await menu()
        check('CM-06 an estimate: Print, Convert to invoice, Mark closed; no Delete / Void (it does not post)', 'Convert to invoice…' in m and 'Mark closed' in m and 'Print estimate…' in m and not any(x.startswith('Delete') or x == 'Void…' for x in m), m)
        await pg.click('.ctx-menu [role=menuitem]:has-text("Convert to invoice")'); await pg.wait_for_selector('.modal [name=pm]')
        check('CM-07 Convert to invoice opens the same dialog as the form', 'Create invoice from estimate' in await ev("document.querySelector('.modal').innerText"))
        await pg.click('.modal button:has-text("Continue")'); await pg.wait_for_timeout(600)
        check('CM-08 … and continues to a new invoice from the estimate', 'type=invoice' in await ev('location.hash') and 'from=' + ids['est'] in await ev('location.hash'))
        await ev("OB.ui.dirty = false")

        # --- Ctrl / field: the browser's own menu ---
        await go('#/transactions?range=all'); await pg.wait_for_selector(row(ids['inv']))
        await rclick(row(ids['inv']) + ' td:nth-child(3)', modifiers=['Control'])
        check('CM-09 Ctrl+right-click leaves the browser menu', not await ev("document.querySelector('.ctx-menu')"))

        # --- Delete: bulk review and Undo; protected entries ---
        await rclick(row(ids['old']) + ' td:nth-child(3)')
        await pg.click('.ctx-menu [role=menuitem]:has-text("Delete invoice")'); await pg.wait_for_selector('[data-testid=bd-summary]')
        s = await ev("document.querySelector('[data-testid=bd-summary]').innerText")
        check('CM-10 Delete on a closed-period invoice: the review protects it (skipped, closed period)', 'skipped' in s and 'closed' in s.lower(), s)
        await pg.click('.modal button:has-text("Cancel")'); await pg.wait_for_timeout(200)
        await rclick(row(ids['inv']) + ' td:nth-child(3)')
        await pg.click('.ctx-menu [role=menuitem]:has-text("Delete invoice")'); await pg.wait_for_selector('[data-testid=bd-summary]')
        check('CM-11 Delete opens the bulk review for that one entry', '1 transaction' in await ev("document.querySelector('[data-testid=bd-summary]').innerText"))
        await pg.click('.modal .btn.danger'); await pg.wait_for_selector('[data-testid=bd-undo]')
        await pg.click('[data-testid=bd-undo] [data-undo]'); await pg.wait_for_timeout(300)
        check('CM-12 … with the Undo window: Undo leaves it posted', await ev("OB.ui.book.txById[%r].status" % ids['inv']) == 'posted')

        # --- keyboard ---
        await pg.focus(row(ids['inv']) + ' a.row-link'); await pg.keyboard.press('Shift+F10'); await pg.wait_for_timeout(150)
        check('CM-13 Shift+F10 on a focused row opens the menu with the first item focused', await ev("document.activeElement && document.activeElement.textContent.trim()") == 'Open invoice')
        await pg.keyboard.press('a'); await pg.wait_for_timeout(50)
        check('CM-14 a letter jumps to the next item starting with it', await ev("document.activeElement.textContent.trim()") == 'Audit history')
        await pg.keyboard.press('Enter'); await pg.wait_for_timeout(300)
        check('CM-15 Enter runs it (Audit history drawer)', 'Audit history' in await ev("document.body.innerText") and not await ev("document.querySelector('.ctx-menu')"))
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
        await go('#/transactions?range=all'); await pg.wait_for_selector(row(ids['inv']))
        await pg.focus(row(ids['inv']) + ' a.row-link'); await pg.keyboard.press('ContextMenu'); await pg.wait_for_timeout(150)
        check('CM-16 the context-menu key opens it too', await ev("!!document.querySelector('.ctx-menu')"))
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(100)
        check('CM-17 Esc returns focus to the row', await ev("!!document.activeElement.closest('tr[data-href]')"))

        # --- Download PDF / Receive payment ---
        await rclick(row(ids['inv']) + ' td:nth-child(3)')
        async with pg.expect_download(timeout=10000) as dl:
            await pg.click('.ctx-menu [role=menuitem]:has-text("Download PDF")')
        d = await dl.value
        check('CM-18 Download PDF downloads the invoice PDF', d.suggested_filename.endswith('.pdf') and 'Invoice' in d.suggested_filename, d.suggested_filename)
        await go('#/transactions?range=all'); await pg.wait_for_selector(row(ids['inv']))
        await rclick(row(ids['inv']) + ' td:nth-child(3)')
        await pg.click('.ctx-menu [role=menuitem]:has-text("Email invoice")'); await pg.wait_for_selector('[data-testid=ctx-email-text]')
        check('CM-19 Email shows the customer address and a message with the amount', 'ap@harbor.example' in await ev("document.querySelector('.modal').innerText") and '$450.00' in await ev("document.querySelector('[data-testid=ctx-email-text]').value"))
        await pg.click('.modal button:has-text("Close")'); await pg.wait_for_timeout(200)
        await rclick(row(ids['inv']) + ' td:nth-child(3)')
        await pg.click('.ctx-menu [role=menuitem]:has-text("Receive payment")'); await pg.wait_for_timeout(600)
        check('CM-20 Receive payment opens a payment for the customer', 'type=payment' in await ev('location.hash') and ids['cust'] in await ev('location.hash'))
        await ev("OB.ui.dirty = false")

        # --- the open form ---
        await go('#/txn/' + ids['bill']); await pg.wait_for_selector('form')
        await rclick('#main h1')
        m = await menu()
        check('CM-21 right-click on the open bill form: its actions, no Open', 'Pay bill' in m and 'Audit history' in m and not any(x.startswith('Open') for x in m), m)
        if SHOT: await pg.screenshot(path=os.path.join(SHOT, 'ctx-bill-form.png'))
        await pg.keyboard.press('Escape')
        await rclick('#main textarea, #main input[name=memo]')
        check('CM-22 in a text field the browser keeps its own menu', not await ev("document.querySelector('.ctx-menu')"))

        # --- register and report rows ---
        bank = await ev("OB.ui.book.txById[%r].splits.find(s => s.amount < 0).accountId" % ids['bill'])   # Accounts Payable
        await go('#/register/' + bank + '?range=all'); await pg.wait_for_timeout(400)
        hit = await ev("!!document.querySelector('tr[data-href=\"#/txn/%s\"]')" % ids['bill'])
        if hit:
            await rclick(row(ids['bill']) + ' td:nth-child(4)')
        check('CM-23 a register row opens the menu for its transaction', hit and 'Pay bill' in await menu(), await ev('document.querySelector("#main").innerText.slice(0, 300)'))
        await pg.keyboard.press('Escape')
        await go('#/report/pnl'); await pg.wait_for_timeout(800)
        await pg.click("tr.r-tot td.lbl >> text='Total Income'"); await pg.wait_for_timeout(900)
        n = await ev("document.querySelectorAll('tr.txd-row').length")
        if n:
            await rclick('tr.txd-row >> nth=0')
        check('CM-24 a report row (Transaction Detail) opens the menu', n > 0 and 'Audit history' in await menu(), n)
        await pg.keyboard.press('Escape')

        check('CM-25 the books still pass the integrity check', await ev("OB.ui.book.checkIntegrity().issues.length") == 0)
        check('CM-26 no JavaScript errors', not errs, errs[:5])
        await ctx.close()
    print('\n%d passed, %d failed' % (passed, failed))
    sys.exit(1 if failed else 0)

asyncio.run(main())
