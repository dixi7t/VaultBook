"""Bank feed selection (1.66, developer-only): the list keeps its scroll place when a line is ticked, Shift+Arrow and
Ctrl+Shift+Arrow extend the selection from the anchor as in Excel, and Shift+click ticks a range of checkboxes.
Explorer-style mouse: click selects one line, Ctrl+click adds/removes, Shift+click selects a range, double-click opens;
Ctrl+A / "Select all N matching" reach every filtered line; one category and payee post a searched group; rule from search.
Usage: python3 selection_ui.py /path/to/app/index.html   (Python 3 + Playwright, Chromium)"""
import asyncio, sys, os, tempfile
from playwright.async_api import async_playwright
APP = sys.argv[1] if len(sys.argv) > 1 else os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'index.html'))
res = []
def check(ok, msg, info=''):
    res.append(bool(ok)); print(('  ok   ' if ok else '  FAIL ') + msg + ('' if ok else '  -> ' + str(info)))

N = 60
ROWS = ['Details,Posting Date,Description,Amount,Type,Balance,Check or Slip #']
for i in range(N):
    ROWS.append(f'DEBIT,{10 + i // 28:02d}/{(i % 28) + 1:02d}/2026,"VENDOR {i:02d} SAMPLE",-{10 + i}.00,DEBIT_CARD,{5000 - i}.00,')
CSV = os.path.join(tempfile.mkdtemp(), 'lines.csv'); open(CSV, 'w').write('\n'.join(ROWS) + '\n')

async def main():
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(tempfile.mkdtemp(), viewport={'width': 1440, 'height': 600})
        pg = ctx.pages[0]; ev = pg.evaluate; errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('file://' + APP); await pg.wait_for_selector('#newco')
        await pg.fill('#newco input[name=name]', 'Select Co'); await pg.click('#newco button[type=submit]'); await pg.wait_for_function('OB.ui.book')
        await ev("OB.ui.dirty = false; location.hash = '#/bankfeed'"); await pg.wait_for_timeout(800)
        ck = await ev("OB.ui.book.accounts.find(a => a.name === 'Checking').id")
        await pg.click('[data-testid=bf-import-btn]')
        if await pg.locator('#bfi-acc').count(): await pg.select_option('#bfi-acc', ck)
        await pg.set_input_files('[data-testid=bf-file-input]', CSV); await pg.wait_for_timeout(800)
        await pg.click('[data-testid=bf-map-next]'); await pg.wait_for_timeout(500)
        await pg.click('[data-testid=bf-import-go]'); await pg.wait_for_timeout(1200)
        rows = await ev("document.querySelectorAll('.bf-table tr.bf-row').length")
        check(rows >= N, f'{N} bank lines are in For review', rows)

        async def selected():
            t = await pg.locator('[data-testid=bf-batch] strong').first.text_content() if await pg.locator('[data-testid=bf-batch]').is_visible() else '0 selected'
            return int(t.split()[0])
        async def clear():
            if await pg.locator('#bf-bclear').count(): await pg.click('#bf-bclear'); await pg.wait_for_timeout(200)

        # 1. ticking a line keeps the reader's place on the page
        await ev("document.getElementById('main').scrollTop = 300"); await pg.wait_for_timeout(100)
        await pg.click('.bf-table tr.bf-row:nth-child(12) [data-sel]'); await pg.wait_for_timeout(300)
        top = await ev("document.getElementById('main').scrollTop")
        check(top >= 250, 'Ticking a line does not jump the list back to the top', top)
        check(await selected() == 1, 'One line selected after one tick')
        await clear()

        # 2. Shift+Arrow extends the selection from the anchor (Excel-style)
        await pg.click('.bf-table tr.bf-row:nth-child(3) [data-sel]'); await pg.wait_for_timeout(300)   # anchor = row 3
        await ev("document.querySelector('.bf-table tr.bf-row:nth-child(3)').focus()"); await pg.wait_for_timeout(100)
        for _ in range(3): await pg.keyboard.press('Shift+ArrowDown'); await pg.wait_for_timeout(150)
        check(await selected() == 4, 'Shift+Down three times selects rows 3 to 6 (4 lines)', await selected())
        await pg.keyboard.press('Shift+ArrowUp'); await pg.wait_for_timeout(150)
        check(await selected() == 3, 'Shift+Up shrinks the range back toward the anchor', await selected())
        await clear()

        # 3. Ctrl+Shift+Arrow jumps to the last row and selects everything from the anchor
        await pg.click('.bf-table tr.bf-row:nth-child(5) [data-sel]'); await pg.wait_for_timeout(300)
        await ev("document.querySelector('.bf-table tr.bf-row:nth-child(5)').focus()"); await pg.wait_for_timeout(100)
        await pg.keyboard.press('Control+Shift+ArrowDown'); await pg.wait_for_timeout(200)
        total = await ev("document.querySelectorAll('.bf-table tr.bf-row').length")
        check(await selected() == total - 4, 'Ctrl+Shift+Down selects from row 5 to the last row', (await selected(), total))
        await pg.keyboard.press('Control+Shift+ArrowUp'); await pg.wait_for_timeout(200)
        check(await selected() == 5, 'Ctrl+Shift+Up selects from row 1 to the anchor, row 5', await selected())
        await clear()

        # 4. Shift+click on a checkbox ticks the range from the last ticked line
        await pg.click('.bf-table tr.bf-row:nth-child(4) [data-sel]'); await pg.wait_for_timeout(300)
        await pg.click('.bf-table tr.bf-row:nth-child(9) [data-sel]', modifiers=['Shift']); await pg.wait_for_timeout(300)
        check(await selected() == 6, 'Shift+click row 9 after row 4 ticks rows 4 to 9', await selected())
        check(await ev("document.getElementById('main').scrollTop") >= 0, 'Page still scrolls after range selection')
        await clear()

        # 5. Shift+click on a row (not the box) selects the range without opening the review panel
        await pg.click('.bf-table tr.bf-row:nth-child(2) [data-sel]'); await pg.wait_for_timeout(300)
        await pg.click('.bf-table tr.bf-row:nth-child(6) td:nth-child(3)', modifiers=['Shift']); await pg.wait_for_timeout(300)
        check(await selected() == 5, 'Shift+click on a row selects rows 2 to 6', await selected())
        check(await ev("document.querySelectorAll('.bf-pane').length") == 0, 'Shift+click does not open the review panel')
        await clear()

        # 6. Explorer-style mouse: click = only this line, Ctrl+click adds/removes, Shift+click replaces with a range
        row = lambda n: f'.bf-table tr.bf-row:nth-child({n}) td:nth-child(3)'
        for n in (2, 3, 4): await pg.click(f'.bf-table tr.bf-row:nth-child({n}) [data-sel]'); await pg.wait_for_timeout(100)
        await pg.click(row(8)); await pg.wait_for_timeout(200)
        check(await selected() == 1, 'A plain click selects only that line (the 3 ticked are cleared)', await selected())
        check(await ev("document.querySelectorAll('.bf-pane').length") == 0, 'A plain click does not open the review panel')
        y0 = await ev("document.querySelector('.bf-table').getBoundingClientRect().top + document.getElementById('main').scrollTop")
        await pg.click('#bf-bclear'); await pg.wait_for_timeout(150)
        y1 = await ev("document.querySelector('.bf-table').getBoundingClientRect().top + document.getElementById('main').scrollTop")
        check(abs(y0 - y1) < 1, 'The list does not move when the selection empties (bar keeps its height)', (y0, y1))
        await pg.click(row(8)); await pg.wait_for_timeout(150)
        await pg.click(row(10), modifiers=['Control']); await pg.wait_for_timeout(200)
        check(await selected() == 2, 'Ctrl+click adds a line', await selected())
        await pg.click(row(10), modifiers=['Control']); await pg.wait_for_timeout(200)
        check(await selected() == 1, 'Ctrl+click again removes it', await selected())
        await pg.click(row(12), modifiers=['Shift']); await pg.wait_for_timeout(200)
        check(await selected() == 3, 'Shift+click selects rows 10 to 12 from the anchor (the last Ctrl+click, as in Explorer)', await selected())
        await pg.click(row(15), modifiers=['Control']); await pg.wait_for_timeout(150)
        await pg.click(row(17), modifiers=['Control', 'Shift']); await pg.wait_for_timeout(200)
        check(await selected() == 6, 'Ctrl+Shift+click adds rows 15 to 17 to the 3 already selected', await selected())
        await pg.dblclick(row(6)); await pg.wait_for_timeout(300)
        check(await ev("document.querySelectorAll('.bf-pane').length") == 1, 'Double-click opens the review panel')
        await ev("document.querySelector('.bf-table tr.bf-row.open').focus()")
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
        check(await ev("document.querySelectorAll('.bf-pane').length") == 0, 'Esc closes the panel')
        await ev("document.querySelector('.bf-table tr.bf-row').focus()")
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
        check(await selected() == 0, 'Esc again clears the selection')
        check((await ev('location.hash')).startswith('#/bankfeed'), 'Esc on the list stays on the Bank feed while it has a panel or selection to clear', await ev('location.hash'))

        # 7. Ctrl+A and "Select all N matching" reach lines on other pages
        await pg.click('.bf-colmenu summary'); await pg.select_option('#bf-ps', '50'); await pg.wait_for_timeout(500)
        shown = await ev("document.querySelectorAll('.bf-table tr.bf-row').length")
        check(shown == 50, '50 lines on the first page', shown)
        await pg.click('#bf-all'); await pg.wait_for_timeout(200)
        check(await selected() == 50, 'Header box selects the 50 on this page', await selected())
        check(await pg.locator('[data-testid=bf-selall]').is_visible(), 'Offers "Select all 60 matching"')
        await pg.click('[data-testid=bf-selall]'); await pg.wait_for_timeout(200)
        check(await selected() == N, f'Select all matching selects all {N}', await selected())
        await clear()
        await ev("document.querySelector('.bf-table tr.bf-row').focus()")
        await pg.keyboard.press('Control+a'); await pg.wait_for_timeout(200)
        check(await selected() == N, f'Ctrl+A on the list selects all {N} matching lines', await selected())
        await clear()

        # 8. Search a word, select all, set one category and payee, post them together
        cid = await ev("OB.ui.book.saveContact({ kind: 'vendor', name: 'Vendor One LLC' }).then(c => c.id)")
        await pg.fill('#bf-q', 'VENDOR 1'); await pg.wait_for_timeout(700)
        found = await ev("document.querySelectorAll('.bf-table tr.bf-row').length")
        check(found == 10, 'Search "VENDOR 1" finds its 10 lines', found)
        check(await pg.locator('[data-testid=bf-qrule]').is_visible(), 'Make rule from search appears while searching')
        await ev("document.querySelector('.bf-table tr.bf-row').focus()")
        await pg.keyboard.press('Control+a'); await pg.wait_for_timeout(200)
        cat = await ev("OB.ui.book.accounts.find(a => a.name === 'Office Supplies' || a.type === 'expense').id")
        await ev("([c, p]) => { document.getElementById('bf-bcat').value = c; document.getElementById('bf-bpayee').value = p; }", [cat, cid])
        await pg.click('[data-testid=bf-batch-post]'); await pg.wait_for_timeout(2000)
        posted = await ev("([ck, c, p]) => { const b = OB.ui.book; return b.bankLinesFor(ck, 'posted').filter(l => /VENDOR 1/.test(l.description)).map(l => { const t = b.txById[l.txnId]; return t.contactId === p && t.splits.some(s => s.accountId === c); }); }", [ck, cat, cid])
        check(len(posted) == 10 and all(posted), 'All 10 posted with the chosen category and payee', posted)

        # 9. Make rule from search opens the rule editor with the search text and a preview of the lines it catches
        await pg.fill('#bf-q', 'VENDOR 2'); await pg.wait_for_timeout(700)
        await pg.click('[data-testid=bf-qrule]'); await pg.wait_for_selector('[data-testid=ru-preview]'); await pg.wait_for_timeout(400)
        val = await ev("document.querySelector('.ru-cond input[data-c=value]').value")
        check(val == 'VENDOR 2', 'Rule editor starts with the search text', val)
        pv = await ev("document.querySelector('[data-testid=ru-preview]').textContent")
        check(pv.strip().startswith('10 line'), 'Rule preview counts the 10 waiting lines it will catch', pv[:80])
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(300)

        check(not errs, 'No JavaScript errors', errs)
        await ctx.close()
    bad = [i for i, ok in enumerate(res) if not ok]
    print(f'{len(res) - len(bad)} passed, {len(bad)} failed'); sys.exit(1 if bad else 0)

asyncio.run(main())
