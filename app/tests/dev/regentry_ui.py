"""VaultBook 1.83 — math in amount fields and typing entries straight into a bank or card register.
Math: the tip shows the result while typing; Enter, Tab, = and leaving the field put it in; Ctrl+S on a form saves the
worked-out amount; plain and accounting-negative amounts are untouched; a sum that cannot be worked out is flagged.
Register: check / deposit / transfer / card charge typed in the blank row, Enter and Ctrl+Enter record, focus returns
to the row with the date kept, Esc clears, a missing account is refused, and every posted entry balances.
Run: python3 tests/dev/regentry_ui.py"""
import asyncio, os, tempfile
from playwright.async_api import async_playwright
APP = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'index.html')
passed = failed = 0
def check(name, ok, extra=''):
    global passed, failed
    print(('  ok   ' if ok else '  FAIL ') + name + ('' if ok else '  ' + str(extra))); passed += ok; failed += not ok
async def main():
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(tempfile.mkdtemp(), viewport={'width': 1440, 'height': 900}, locale='en-US')
        pg = ctx.pages[0]; ev = pg.evaluate; errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('file://' + APP); await pg.wait_for_selector('#newco')
        await pg.fill('#newco input[name=name]', 'Quick Entry LLC'); await pg.click('#newco button[type=submit]')
        await pg.wait_for_function("OB.ui.book && OB.ui.book.company.name === 'Quick Entry LLC'", timeout=30000)
        await ev("OB.ui.book.saveContact({kind:'vendor', name:'Office Depot'})")
        acc = lambda n: ev("OB.ui.book.accounts.find(a => a.name === %r).id" % n)
        chk, cc, sav = await acc('Checking'), await acc('Business Credit Card'), await acc('Savings')
        txns = lambda: ev("OB.ui.book.transactions.filter(t => t.status === 'posted').map(t => ({type: t.type, number: t.number, total: t.total, memo: t.memo, acc: t.accountId, to: t.toAccountId || '', bal: t.splits.reduce((s, x) => s + x.amount, 0)}))")

        # ---------- math in a full form ----------
        await ev("location.hash = '#/txn/new?type=expense'"); await pg.wait_for_selector('tr.line [data-f=amount]')
        amt = pg.locator('tr.line [data-f=amount]').first
        await amt.click(); await pg.keyboard.type('1250/12'); await pg.wait_for_timeout(100)
        tip = await ev("(() => { const t = document.querySelector('.calc-tip'); return t && !t.hidden ? t.textContent : '' })()")
        check('MA tip shows the result while typing', tip == '= 104.17', tip)
        await pg.keyboard.press('Tab')
        check('MA Tab puts the result in the field', await amt.input_value() == '104.17', await amt.input_value())
        await amt.fill(''); await amt.click(); await pg.keyboard.type('(100+20)*2'); await pg.keyboard.press('=')
        check('MA = works it out in place', await amt.input_value() == '240.00', await amt.input_value())
        await amt.fill('200+10%'); await amt.press('Enter')
        check('MA Enter works out 200+10% = 220', await amt.input_value() == '220.00', await amt.input_value())
        await amt.fill('(125.00)'); await amt.press('Tab')
        check('MA accounting negative is not changed by math', await amt.input_value() in ('(125.00)', '-125.00'), await amt.input_value())
        await amt.fill('12*/3'); await amt.press('Tab')
        check('MA a sum that cannot be worked out is flagged', await amt.evaluate("e => e.classList.contains('invalid')"), await amt.evaluate('e => e.className'))
        # Ctrl+S while the sum is still in the field saves the worked-out amount
        await amt.fill('')
        await ev("location.hash = '#/txn/new?type=expense&account=%s'" % chk); await pg.wait_for_timeout(300)
        if await pg.locator('.modal button:has-text("Discard")').count(): await pg.click('.modal button:has-text("Discard")')
        await pg.wait_for_selector('tr.line [data-f=amount]')
        line = pg.locator('tr.line').first
        await line.locator('.combo-input').first.click(); await pg.keyboard.type('Meals'); await pg.wait_for_timeout(150); await pg.keyboard.press('Enter')
        await line.locator('[data-f=amount]').click(); await pg.keyboard.type('89.99*3+12.50')
        n0 = len(await txns())
        await pg.keyboard.press('Control+s'); await pg.wait_for_timeout(800)
        t = await txns()
        check('MA Ctrl+S with a sum still in the field saves the result', len(t) == n0 + 1 and t[-1]['total'] == 28247, t[-1:] if t else t)

        # ---------- typing into the bank register ----------
        await ev("location.hash = '#/register/%s'" % chk); await pg.wait_for_selector('tr.reg-new')
        row = pg.locator('tr.reg-new')
        check('RG blank row in a bank register', await row.count() == 1)
        d = row.locator('[data-q=date]'); await d.click(); await d.fill('12/1'); await pg.keyboard.press('Tab')
        await pg.keyboard.type('1042'); await pg.keyboard.press('Tab')
        await pg.keyboard.type('Office De'); await pg.wait_for_timeout(150); await pg.keyboard.press('Enter'); await pg.wait_for_timeout(100)
        await pg.keyboard.type('Office Sup'); await pg.wait_for_timeout(150); await pg.keyboard.press('Enter'); await pg.wait_for_timeout(100)
        check('RG Enter in a combo picks and moves to the next field', await ev("document.activeElement.dataset.q") == 'memo', await ev("document.activeElement.outerHTML.slice(0,80)"))
        await pg.keyboard.type('printer paper'); await row.locator('[data-q=moneyOut]').click(); await pg.keyboard.type('1250/12')
        check('RG type column says Check for a numbered payment', (await row.locator('[data-q=type]').text_content()).strip() == 'Check')
        n0 = len(await txns())
        await pg.keyboard.press('Enter'); await pg.wait_for_timeout(700)
        t = await txns()
        check('RG Enter records a check with the worked-out amount', len(t) == n0 + 1 and t[-1]['type'] == 'check' and t[-1]['number'] == '1042' and t[-1]['total'] == 10417 and t[-1]['memo'] == 'printer paper', t[-1:])
        check('RG focus returns to the blank row with the date kept', await ev("document.activeElement.dataset.q") == 'date' and await ev("document.activeElement.value") == '12/01/2026', await ev("document.activeElement.value"))
        check('RG the new entry shows in the register', await pg.locator('tbody tr.click:has-text("printer paper")').count() == 1)
        # deposit
        row = pg.locator('tr.reg-new')
        await row.locator('[data-q=otherId]').locator('xpath=..').locator('.combo-input').click(); await pg.keyboard.type('Services'); await pg.wait_for_timeout(150); await pg.keyboard.press('Enter')
        await row.locator('[data-q=moneyIn]').fill('500'); await row.locator('[data-q=moneyIn]').press('Enter'); await pg.wait_for_timeout(700)
        t = await txns(); check('RG money in records a deposit', t[-1]['type'] == 'deposit' and t[-1]['total'] == 50000, t[-1:])
        # transfer with Ctrl+Enter from the combo
        row = pg.locator('tr.reg-new')
        await row.locator('[data-q=moneyOut]').fill('300')
        await row.locator('[data-q=otherId]').locator('xpath=..').locator('.combo-input').click(); await pg.keyboard.type('Savings'); await pg.wait_for_timeout(150); await pg.keyboard.press('Enter')
        check('RG type column says Transfer for another bank account', (await row.locator('[data-q=type]').text_content()).strip() == 'Transfer')
        await row.locator('[data-q=memo]').click(); await pg.keyboard.press('Control+Enter'); await pg.wait_for_timeout(700)
        t = await txns(); check('RG Ctrl+Enter records a transfer out to Savings', t[-1]['type'] == 'transfer' and t[-1]['acc'] == chk and t[-1]['to'] == sav and t[-1]['total'] == 30000, t[-1:])
        # missing account is refused and nothing posts
        n0 = len(t); row = pg.locator('tr.reg-new')
        await row.locator('[data-q=moneyOut]').fill('5'); await row.locator('[data-q=moneyOut]').press('Enter'); await pg.wait_for_timeout(300)
        check('RG a row without an account is refused', len(await txns()) == n0 and await ev("!!document.querySelector('tr.reg-new .combo.invalid')"))
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(100)
        check('RG Esc clears the row', await row.locator('[data-q=moneyOut]').input_value() == '' and await ev("document.activeElement.dataset.q") == 'date')
        check('RG Checking balance is right', await ev("OB.ui.book.accountBalance(%r)" % chk) == -10417 + 50000 - 30000 - 28247)

        # ---------- card register ----------
        await ev("location.hash = '#/register/%s'" % cc); await pg.wait_for_selector('tr.reg-new')
        row = pg.locator('tr.reg-new')
        await row.locator('[data-q=contactId]').locator('xpath=..').locator('.combo-input').click(); await pg.keyboard.type('Office De'); await pg.wait_for_timeout(150); await pg.keyboard.press('Enter')
        await row.locator('[data-q=otherId]').locator('xpath=..').locator('.combo-input').click(); await pg.keyboard.type('Meals'); await pg.wait_for_timeout(150); await pg.keyboard.press('Enter')
        await row.locator('[data-q=moneyOut]').fill('45.10'); await row.locator('[data-q=moneyOut]').press('Enter'); await pg.wait_for_timeout(700)
        t = await txns(); check('RG card charge records an expense paid from the card', t[-1]['type'] == 'expense' and t[-1]['acc'] == cc and t[-1]['total'] == 4510, t[-1:])
        check('RG every posted entry balances', all(x['bal'] == 0 for x in await txns()))
        # not offered where it does not belong
        await ev("location.hash = '#/register/%s'" % (await acc('Meals'))); await pg.wait_for_timeout(400)
        check('RG no blank row in an expense account register', await pg.locator('tr.reg-new').count() == 0)
        await ev("location.hash = '#/register/%s?tb=month'" % chk); await pg.wait_for_timeout(400)
        check('RG no blank row while the register is regrouped (Total by)', await pg.locator('tr.reg-new').count() == 0)
        check('RG no page errors', not errs, errs)
        print('\n%d passed, %d failed' % (passed, failed)); await ctx.close()
asyncio.run(main())
