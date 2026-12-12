"""VaultBook 1.79 — Windows Explorer-style row selection on reports, registers and lists: click, Ctrl+click,
Shift+click, Ctrl+A, Shift+arrows, Esc, double-click opens, links still open, the bottom bar (Reclassify, Delete),
the right-click menu on a selection, and the Transactions list tick boxes.
Runs on the demo company. Run: python3 app/tests/dev/rowsel_ui.py ["$PWD/app/index.html"] [screenshot dir]"""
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
        async def go(h, wait=1300):
            await ev("location.hash = %r" % h); await pg.wait_for_timeout(wait)
        shot = lambda n: pg.screenshot(path=os.path.join(SHOT, n)) if SHOT else asyncio.sleep(0)
        info = await ev("""(async () => { const b = OB.ui.book, cd = b.company.closingDate || '';
          const inc = b.accounts.filter(a => a.type === 'income' && a.active !== false && !a.system);
          const bank = b.accounts.find(a => a.type === 'bank' && a.active !== false);
          const c = await b.saveContact({ kind: 'customer', name: 'CCD Deposit' });
          const y = String(+cd.slice(0, 4) + 1), d = (m, day) => y + '-' + String(m).padStart(2, '0') + '-' + String(day).padStart(2, '0');
          const mk = (m, day, who, amt) => ({ type: 'deposit', date: d(m, day), accountId: bank.id, contactId: c.id, memo: who + ' — CCD DEPOSIT', lines: [{ accountId: inc[0].id, amount: amt, description: who + ' — CCD DEPOSIT' }] });
          const tx = await b.saveTransactions([mk(1, 14, 'Walmart', '123.03'), mk(1, 28, 'Walmart', '171.90'), mk(2, 3, 'Worldpay', '864.50'), mk(2, 25, 'Walmart', '241.96'), mk(3, 12, 'Worldpay', '7468'), mk(3, 20, 'Walmart', '47.52')]);
          return { ids: tx.map(t => t.id), acc: inc[0].id, to: inc[1].id, toName: b.accountLabel(inc[1].id), from: d(1, 1), end: d(4, 30), bank: bank.id }; })()""")
        gl = '#/report/gl?account=%s&range=custom&from=%s&to=%s' % (info['acc'], info['from'], info['end'])
        await go(gl)
        row = lambda i: pg.locator('article.report tr[data-rk="%s"] td:nth-child(4)' % info['ids'][i])
        nsel = lambda: ev("document.querySelectorAll('#main tr.rs-sel').length")
        h0 = await ev("location.hash")
        await row(0).click(); await pg.wait_for_timeout(200)
        check('RS-01 a click selects one row and does not open it', await nsel() == 1 and await ev("location.hash") == h0 and await ev("document.querySelector('#main tr.rs-sel').dataset.rk") == info['ids'][0])
        await row(2).click(modifiers=['Control']); await pg.wait_for_timeout(200)
        check('RS-02 Ctrl+click adds a row', await nsel() == 2 and (await pg.text_content('[data-testid=rs-count]')).startswith('2 rows'))
        await row(2).click(modifiers=['Control']); await pg.wait_for_timeout(200)
        check('RS-03 Ctrl+click on a selected row removes it', await nsel() == 1)
        await row(5).click(modifiers=['Shift']); await pg.wait_for_timeout(200)
        span = await ev("""(() => { const all = [...document.querySelectorAll('#main article.report tbody tr')].filter(tr => tr.dataset.rk); const a = all.findIndex(tr => tr.dataset.rk === %r), z = all.findIndex(tr => tr.dataset.rk === %r); return Math.abs(z - a) + 1; })()""" % (info['ids'][2], info['ids'][5]))
        check('RS-04 Shift+click selects the range from the last clicked row (Explorer: the last Ctrl+clicked row is the anchor)', await nsel() == span and span >= 6, (await nsel(), span))
        await shot('rowsel-range.png')
        await row(1).click(); await pg.wait_for_timeout(200)
        check('RS-05 a plain click replaces the selection', await nsel() == 1)
        await pg.keyboard.press('Shift+ArrowDown'); await pg.keyboard.press('Shift+ArrowDown'); await pg.wait_for_timeout(200)
        check('RS-06 Shift+Down extends the selection from the row cursor', await nsel() == 3, await nsel())
        await pg.keyboard.press('Control+a'); await pg.wait_for_timeout(300)
        total = await ev("[...document.querySelectorAll('#main article.report tbody tr')].filter(tr => tr.dataset.rk).length")
        check('RS-07 Ctrl+A selects every row on the screen', await nsel() == total and total > 6, (await nsel(), total))
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(300)
        check('RS-08 Esc clears the selection and stays on the report', await nsel() == 0 and await ev("location.hash") == h0 and await ev("!document.querySelector('#rs-bar') || document.querySelector('#rs-bar').hidden"))
        # right-click on a selection: the menu acts on all of it
        await row(0).click(); await row(1).click(modifiers=['Control']); await row(3).click(modifiers=['Control']); await row(5).click(modifiers=['Control']); await pg.wait_for_timeout(200)
        await row(1).scroll_into_view_if_needed(); await pg.wait_for_timeout(400)   # a scroll closes the menu, as it should
        await row(1).click(button='right'); await pg.wait_for_selector('.ctx-menu')
        items = await ev("[...document.querySelectorAll('.ctx-menu [role=menuitem]')].map(b => b.textContent.trim())")
        head = await ev("document.querySelector('.ctx-menu .ctx-head').textContent")
        check('RS-09 right-click on a selected row offers Reclassify and Delete for all 4', '4 rows selected' in head and 'Reclassify 4 selected lines…' in items and 'Delete 4 selected transactions…' in items, (head, items))
        await shot('rowsel-menu.png')
        await pg.click(".ctx-menu [role=menuitem]:has-text('Reclassify 4')"); await pg.wait_for_selector('.rcp-modal')
        await ev("(() => { const h = document.querySelector('#rcp-acc'); h.value = %r; h.dispatchEvent(new Event('change', { bubbles: true })); })()" % info['to'])
        await pg.wait_for_timeout(300)
        summ = await pg.text_content('[data-testid=rcp-summary]')
        check('RS-10 the review lists the 4 selected lines', '4' in summ and 'lines' in summ and await ev("document.querySelectorAll('[data-testid=rcp-detail] tbody tr').length") == 4, summ)
        bank0 = await ev("OB.ui.book.accountBalance(%r)" % info['bank'])
        await pg.click('.rcp-modal .btn.primary'); await pg.wait_for_timeout(1500)
        moved = await ev("[0, 1, 3, 5].map(i => %r[i]).every(id => OB.ui.book.txById[id].lines[0].accountId === %r)" % (info['ids'], info['to']))
        check('RS-11 the 4 lines moved, the bank is unchanged, the report ran again', moved and await ev("OB.ui.book.accountBalance(%r)" % info['bank']) == bank0 and await nsel() == 0)
        # right-click on an unselected row selects it alone
        await row(2).click(); await row(4).scroll_into_view_if_needed(); await pg.wait_for_timeout(400)
        await row(4).click(button='right'); await pg.wait_for_selector('.ctx-menu')
        check('RS-12 right-click on another row selects that row alone', await nsel() == 1 and await ev("document.querySelector('#main tr.rs-sel').dataset.rk") == info['ids'][4])
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
        # the Type link still opens on one click; double-click opens a row
        await pg.locator('article.report tr[data-rk="%s"] a[href^="#/txn/"]' % info['ids'][2]).first.click(); await pg.wait_for_timeout(900)
        check('RS-13 a click on the Type link still opens the entry', ('#/txn/' + info['ids'][2]) in await ev("location.hash"))
        await go(gl)
        await row(2).dblclick(); await pg.wait_for_timeout(900)
        check('RS-14 double-click opens the entry', ('#/txn/' + info['ids'][2]) in await ev("location.hash"))
        # the bottom bar: Delete opens the bulk review
        await go(gl)
        await row(2).click(); await row(4).click(modifiers=['Control']); await pg.wait_for_timeout(200)
        await pg.click('#rs-del'); await pg.wait_for_selector('[data-testid=bd-summary]')
        check('RS-15 Delete… on the bar opens the bulk delete review for the 2 transactions', '2' in await pg.text_content('[data-testid=bd-summary]'))
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(300)
        # the Reclassify button picks up the selection
        await pg.click('#rp-reclass'); await pg.wait_for_timeout(1200)
        check('RS-16 pressing Reclassify keeps the selected rows ticked', await ev("document.querySelectorAll('article.report .rcp-box:checked').length") == 2)
        await pg.click('#rcp-close'); await pg.wait_for_timeout(800)
        # register: click selects, double-click opens
        await go('#/register/%s?from=%s&to=%s' % (info['bank'], info['from'], info['end']))
        h1 = await ev("location.hash")
        await pg.locator('#main tr[data-rk="%s"] td:nth-child(4)' % info['ids'][2]).click(); await pg.wait_for_timeout(200)
        check('RS-17 in a register a click selects instead of opening', await nsel() == 1 and await ev("location.hash") == h1)
        # Transactions list: Ctrl+click ticks the list's own boxes, its Delete selected bar follows
        await go('#/transactions')
        trs = pg.locator('#main table.data tbody tr.click')
        await trs.nth(0).locator('td').nth(3).click(); await trs.nth(2).locator('td').nth(3).click(modifiers=['Control']); await pg.wait_for_timeout(300)
        ticked = await ev("document.querySelectorAll('#main [data-sel]:checked').length")
        check('RS-18 on the Transactions list the selection ticks the boxes and shows Delete selected', ticked == 2 and await ev("!!document.querySelector('#bd-del')"), ticked)
        # typing is never intercepted
        await go(gl)
        await pg.click('#rp-from'); await pg.keyboard.press('Control+a'); await pg.wait_for_timeout(200)
        check('RS-19 Ctrl+A in a field is left to the browser', await nsel() == 0)
        check('RS-20 no page errors', not errs, errs[:3])
        await ctx.close()
    print('%d passed, %d failed' % (passed, failed))
    sys.exit(1 if failed else 0)
asyncio.run(main())
