"""VaultBook 1.77 — Reclassify from any report or register: row tick boxes, Shift+click ranges, a whole group, "Select rows
containing", the before/after review, the change itself (only the selected line; the bank side stays), Undo, the
register's other-side default, and closed-period lines skipped.
Runs on the demo company. Run: python3 app/tests/dev/reclass_pick_ui.py ["$PWD/app/index.html"] [screenshot dir]"""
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
        async def go(h, wait=1000):
            await ev("location.hash = %r" % h); await pg.wait_for_timeout(wait)
        shot = lambda n: pg.screenshot(path=os.path.join(SHOT, n)) if SHOT else asyncio.sleep(0)
        # an income account with deposit lines in an open period, and another income account to move them to
        # the user's case: deposits of card settlements coded to an income account, some of them from Walmart
        info = await ev("""(async () => { const b = OB.ui.book, cd = b.company.closingDate || '';
          const inc = b.accounts.filter(a => a.type === 'income' && a.active !== false && !a.system);
          const bank = b.accounts.find(a => a.type === 'bank' && a.active !== false);
          const c = await b.saveContact({ kind: 'customer', name: 'CCD Deposit' });
          const y = String(+cd.slice(0, 4) + 1), d = (m, day) => y + '-' + String(m).padStart(2, '0') + '-' + String(day).padStart(2, '0');
          const mk = (m, day, who, amt) => ({ type: 'deposit', date: d(m, day), accountId: bank.id, contactId: c.id, memo: who + ' — CCD DEPOSIT', lines: [{ accountId: inc[0].id, amount: amt, description: who + ' — CCD DEPOSIT' }] });
          const tx = await b.saveTransactions([mk(1, 14, 'Walmart', '123.03'), mk(1, 28, 'Walmart', '171.90'), mk(2, 3, 'Worldpay', '864.50'), mk(2, 25, 'Walmart', '241.96'), mk(3, 12, 'Worldpay', '7468'), mk(3, 20, 'Walmart', '47.52'), mk(4, 2, 'Worldpay', '376.62')]);
          return { ids: tx.map(t => t.id), acc: inc[0].id, to: inc[1].id, toName: b.accountLabel(inc[1].id), n: tx.length, from: d(1, 1), end: d(4, 30), bank: bank.id, dep: tx[0].id, cd }; })()""")
        word = 'Walmart'
        print('  using', info['n'], 'deposits')
        gl = '#/report/gl?account=%s&range=custom&from=%s&to=%s&tb=payee&sb=Memo' % (info['acc'], info['from'], info['end'])
        await go(gl, 1500)
        check('RP-01 Reclassify button on the General Ledger', await ev("!!document.querySelector('#rp-reclass')"))
        await pg.click('#rp-reclass'); await pg.wait_for_timeout(1200)
        nbox = await ev("document.querySelectorAll('article.report .rcp-box').length")
        ngrp = await ev("document.querySelectorAll('article.report .rcp-grp').length")
        check('RP-02 a tick box on every transaction row and on each group', nbox >= info['n'] and ngrp >= 1, (nbox, ngrp))
        # shift-click range
        boxes = pg.locator('article.report .rcp-box')
        await boxes.nth(0).click(); await boxes.nth(4).click(modifiers=['Shift']); await pg.wait_for_timeout(200)
        check('RP-03 Shift+click ticks the range', await ev("document.querySelectorAll('article.report .rcp-box:checked').length") == 5 and (await pg.text_content('[data-testid=rcp-count]')) == '5')
        await pg.click('#rcp-none'); await pg.wait_for_timeout(200)
        # a whole group
        g = pg.locator('article.report .rcp-grp').first
        await g.click(); await pg.wait_for_timeout(200)
        lbl = await g.get_attribute('aria-label'); want = int(lbl.split(' ')[2])
        check('RP-04 the group box ticks every row in the group', await ev("document.querySelectorAll('article.report .rcp-box:checked').length") == want, (lbl,))
        await pg.click('#rcp-none'); await pg.wait_for_timeout(200)
        # select rows containing a word from the first deposit's row
        await pg.fill('#rcp-q', word); await pg.press('#rcp-q', 'Enter'); await pg.wait_for_timeout(300)
        sel = await ev("document.querySelectorAll('article.report .rcp-box:checked').length")
        check('RP-05 "Select rows containing" ticks the matching rows (the 4 Walmart deposits)', sel == 4, (word, sel))
        await shot('reclass-selected.png')
        await pg.click('#rcp-none'); await pg.wait_for_timeout(200)
        # pick 3 rows, review
        for i in [0, 1, 3]: await pg.locator('article.report tr[data-rk="%s"] .rcp-box' % info['ids'][i]).click()
        picked = await ev("[...document.querySelectorAll('article.report .rcp-box:checked')].map(c => c.closest('tr').dataset.rk)")
        bank0 = await ev("OB.ui.book.accountBalance(%r)" % info['bank'])
        acc0 = await ev("OB.ui.book.accountBalance(%r)" % info['acc'])
        await pg.click('#rcp-go'); await pg.wait_for_selector('.rcp-modal')
        await ev("(() => { const h = document.querySelector('#rcp-acc'); h.value = %r; h.dispatchEvent(new Event('change', { bubbles: true })); })()" % info['to'])
        await pg.wait_for_timeout(300)
        summ = await pg.text_content('[data-testid=rcp-summary]')
        rows = await ev("document.querySelectorAll('[data-testid=rcp-detail] tbody tr').length")
        after = await ev("[...document.querySelectorAll('[data-testid=rcp-detail] tbody tr')].map(r => r.cells[5].textContent.trim())")
        why = await ev("[...document.querySelectorAll('[data-testid=rcp-detail] tbody tr')].map(r => r.cells[r.cells.length - 1].textContent.trim())")
        check('RP-06 review shows each line before and after', rows == 3 and '3 lines' in summ and all(info['toName'] in a for a in after), (summ, after, why, picked))
        await shot('reclass-review.png')
        await pg.click('.rcp-modal .btn.primary'); await pg.wait_for_timeout(1500)
        moved = await ev("%r.every(id => OB.ui.book.txById[id].lines.some(l => l.accountId === %r))" % (picked, info['to']))
        bank1 = await ev("OB.ui.book.accountBalance(%r)" % info['bank'])
        acc1 = await ev("OB.ui.book.accountBalance(%r)" % info['acc'])
        check('RP-07 only the selected lines moved; the bank side is unchanged', moved and bank1 == bank0 and acc1 != acc0, (moved, bank0, bank1))
        gone = await ev("%r.every(id => !document.querySelector('article.report tr[data-rk=\"' + id + '\"]'))" % picked)
        check('RP-08 the report ran again without the moved rows, with an Undo', gone and await ev("!!document.querySelector('#rcp-undo')"), gone)
        aud = await ev("OB.ui.book.audit.slice(-1)[0]")
        check('RP-09 the audit trail records the change and the report', 'Reclassified 3 lines' in str(aud) and 'General Ledger' in str(aud), aud)
        await shot('reclass-done.png')
        await pg.click('#rcp-undo'); await pg.wait_for_timeout(1500)
        back = await ev("%r.every(id => OB.ui.book.txById[id].lines.some(l => l.accountId === %r))" % (picked, info['acc']))
        check('RP-10 Undo puts the lines back', back and await ev("OB.ui.book.accountBalance(%r)" % info['acc']) == acc0)
        # bank register: the other side is the default
        await go('#/register/%s?from=%s&to=%s' % (info['bank'], info['from'], info['end']), 1500)
        await pg.wait_for_selector('tr[data-rk="%s"]' % info['dep'], timeout=20000)   # the register has drawn (it is long on the demo company)
        has = await ev("!!document.querySelector('#reg-reclass')")
        if not await ev("!!document.querySelector('#rcp-bar, [data-testid=rcp-bar]')"): await pg.click('#reg-reclass')
        await pg.wait_for_selector('tr[data-rk="%s"] .rcp-box' % info['dep'], timeout=20000)
        box = await ev("""(() => { const tr = document.querySelector('tr[data-rk="%s"]'); if (!tr) return false; tr.querySelector('.rcp-box').click(); return true; })()""" % info['dep'])
        await pg.wait_for_timeout(200)
        await pg.click('#rcp-go'); await pg.wait_for_selector('.rcp-modal')
        side = await ev("(document.querySelector('input[name=rcp-side]:checked') || {}).value")
        await ev("(() => { const h = document.querySelector('#rcp-acc'); h.value = %r; h.dispatchEvent(new Event('change', { bubbles: true })); })()" % info['to'])
        await pg.wait_for_timeout(300)
        before = await ev("[...document.querySelectorAll('[data-testid=rcp-detail] tbody tr')].map(r => r.cells[5].textContent.trim())")
        check('RP-11 in a bank register (Reclassify pressed again: each screen starts unticked) the category (other side) changes, not the bank line', has and box and side == 'other' and len(before) == 1 and info['toName'] in before[0] and 'Bank' not in before[0].split('→')[-1], (side, before))
        await pg.click('.rcp-modal .btn:not(.primary)'); await pg.wait_for_timeout(300)
        # 1.78.1 right-click menu: Reclassify… on one row (bank register: the other side by default)
        async def ctx_reclass(sel):
            # the row's own contextmenu event, as a right-click sends it (no Ctrl/Shift: the app's menu, not the browser's)
            await pg.wait_for_selector(sel)
            await ev("""s => { const tr = document.querySelector(s), c = tr.cells[1] || tr.cells[0], r = c.getBoundingClientRect();
              c.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5, button: 2 })); }""", sel)
            await pg.wait_for_selector('.ctx-menu')
            items = await ev("[...document.querySelectorAll('.ctx-menu [role=menuitem]')].map(b => b.textContent.trim())")
            if 'Reclassify…' in items:
                await ev("[...document.querySelectorAll('.ctx-menu [role=menuitem]')].find(b => b.textContent.trim() === 'Reclassify…').click()")
                await pg.wait_for_selector('.rcp-modal')
            return items
        items = await ctx_reclass('tr[data-rk="%s"]' % info['dep'])
        side = await ev("(document.querySelector('input[name=rcp-side]:checked') || {}).value")
        check('RP-14 right-click a bank register row: Reclassify… opens the review on the category side', 'Reclassify…' in items and side == 'other', (items, side))
        await pg.keyboard.press('Escape'); await pg.wait_for_selector('.rcp-modal', state='detached')
        await go(gl, 1500)
        one = info['ids'][4]; bank0 = await ev("OB.ui.book.accountBalance(%r)" % info['bank'])
        items = await ctx_reclass('article.report tr[data-rk="%s"]' % one)
        title = await ev("(document.querySelector('.rcp-modal h2, .rcp-modal .modal-title') || {}).textContent || ''")
        await ev("(() => { const h = document.querySelector('#rcp-acc'); h.value = %r; h.dispatchEvent(new Event('change', { bubbles: true })); })()" % info['to'])
        await pg.wait_for_timeout(300)
        n = await ev("document.querySelectorAll('[data-testid=rcp-detail] tbody tr').length")
        await pg.click('.rcp-modal .btn.primary'); await pg.wait_for_selector('.rcp-modal', state='detached'); await pg.wait_for_timeout(800)
        moved = await ev("OB.ui.book.txById[%r].lines.every(l => l.accountId === %r)" % (one, info['to']))
        toast = await ev("document.getElementById('toasts').innerText")
        check('RP-15 right-click a General Ledger row: Reclassify… moves that one line; the bank is unchanged', 'Reclassify…' in items and 'Deposit' in title and n == 1 and moved and await ev("OB.ui.book.accountBalance(%r)" % info['bank']) == bank0 and 'History' in toast, (items, title, n, moved, toast))
        aud = await ev("OB.ui.book.audit.slice(-1)[0]")
        check('RP-16 the audit trail says it came from the right-click menu', 'Right-click in' in str(aud), aud)
        # closed period: lines are skipped and say why
        await ev("OB.ui.book.saveCompany({ closingDate: %r })" % info['end']); await pg.wait_for_timeout(500)
        await go(gl, 1500)
        check('RP-12a another screen starts with Reclassify off', not await ev("!!document.querySelector('[data-testid=rcp-bar]')"))
        await pg.click('#rp-reclass'); await pg.wait_for_timeout(1200)
        await pg.locator('article.report tr[data-rk="%s"] .rcp-box' % info['ids'][2]).click(); await pg.click('#rcp-go'); await pg.wait_for_selector('.rcp-modal')
        await ev("(() => { const h = document.querySelector('#rcp-acc'); h.value = %r; h.dispatchEvent(new Event('change', { bubbles: true })); })()" % info['to'])
        await pg.wait_for_timeout(300)
        res = await ev("[...document.querySelectorAll('[data-testid=rcp-detail] tbody tr')].map(r => r.cells[r.cells.length - 1].textContent.trim())")
        check('RP-12 closed-period lines are skipped with the reason', len(res) == 1 and 'closed period' in res[0], res)
        await pg.click('.rcp-modal .btn:not(.primary)')
        check('RP-13 no page errors', not errs, errs[:3])
        await ctx.close()
    print('%d passed, %d failed' % (passed, failed))
    sys.exit(1 if failed else 0)
asyncio.run(main())
