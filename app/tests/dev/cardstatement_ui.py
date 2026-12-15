"""
Card statement import test (1.80, developer-only): the made-up card statements in tests/fixtures/statements go through
Import bank statement (#/pdfimport) and the engine's card reader. Checks, for a Capital One Spark-style statement: every
line found with card signs ("- $x" with the minus apart from the $ is a payment or credit), dates across New Year on
the post date, cardholder sections, a wrapped merchant name, dated fees and the undated interest line on the closing
date, nothing from totals / year-to-date / the interest calculation table, account summary read and reconciled; then the
lines reach the Bank feed of a credit card account. For a two-column (Credits | Charges) statement: sides from the
columns, reference numbers kept out of descriptions. Synthetic data only (build the PDFs with make_card_fixtures.py).
Requires: Python 3 + Playwright (Chromium).
Usage: python3 cardstatement_ui.py /path/to/app/index.html
"""
import asyncio, os, sys, tempfile, base64
from playwright.async_api import async_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
APP = sys.argv[1] if len(sys.argv) > 1 else os.path.abspath(os.path.join(HERE, '..', '..', 'index.html'))
FIX = os.path.join(HERE, '..', 'fixtures', 'statements')
results = []
def check(cond, name, detail=''):
    results.append((bool(cond), name)); print(('  ok   ' if cond else '  FAIL ') + name + (('  [' + str(detail) + ']') if detail and not cond else ''))

PARSE = """async ([b64, name]) => { const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    return OBStatement.parseAny(new File([bytes], name, { type: 'application/pdf' }), () => {}); }"""

async def main():
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(tempfile.mkdtemp(prefix='vb_card_'), viewport={'width': 1440, 'height': 900})
        pg = ctx.pages[0]; errors = []; pg.on('pageerror', lambda e: errors.append(str(e))); ev = pg.evaluate
        await pg.goto('file://' + APP); await pg.wait_for_selector('#newco')
        await pg.fill('#newco input[name=name]', 'Card Co')
        await pg.click('#newco button[type=submit]'); await pg.wait_for_function('OB.ui.book'); await pg.wait_for_timeout(800)
        await ev("location.hash = '#/pdfimport'"); await pg.wait_for_selector('#ss-file')
        cc = await ev("OB.ui.book.accounts.find((a) => a.type === 'cc').id")
        await pg.select_option('#ss-acc', cc)
        spark = os.path.join(FIX, 'spark-card-sample.pdf')
        await pg.set_input_files('#ss-file', spark); await pg.click('#ss-run')
        await pg.wait_for_selector('[data-testid=pdfimport-transactions-table]', timeout=60000)
        check('8' in (await pg.text_content('#ss-results')), 'Import screen lists the statement lines')

        r = await ev(PARSE, [base64.b64encode(open(spark, 'rb').read()).decode(), 'spark-card-sample.pdf'])
        s, t = r['summary'], r['transactions']
        got = sorted((x['dateISO'], round(x['amount'], 2)) for x in t)
        want = sorted([('2026-01-05', 800.0), ('2025-12-22', -37.0), ('2025-12-31', -110.75), ('2026-01-02', -61.2), ('2025-12-29', 40.0),
                       ('2026-01-04', -892.0), ('2026-01-06', -39.0), ('2026-01-11', -23.5)])
        check(got == want, 'All 8 lines on the post date with card signs; interest on the closing date; year from the period', got)
        d = {round(x['amount'], 2): x for x in t}
        check(d[800.0]['type'] == 'Credit' and d[40.0]['type'] == 'Credit' and d[-37.0]['type'] == 'Debit', 'Payment and refund are credits, purchases debits')
        check(d[-61.2]['description'] == 'LONG MERCHANT NAME THAT WRAPS ONTO A SECOND LINE', 'Wrapped merchant name joined', d[-61.2]['description'])
        check(d[800.0]['section'] == 'Payments, Credits and Adjustments · JORDAN SAMPLE #4321' and d[-892.0]['section'] == 'Transactions · ALEX SAMPLE #8765',
              'Sections name the cardholder', (d[800.0]['section'], d[-892.0]['section']))
        check(d[-39.0]['section'] == 'Fees' and d[-23.5]['section'] == 'Interest Charged' and d[-23.5]['description'] == 'Interest Charge on Purchases',
              'Fees and interest are their own sections', (d[-39.0]['section'], d[-23.5]))
        check(not any('Total' in x['description'] or 'Purchases' == x['description'] for x in t), 'No total, year-to-date or interest-table lines')
        check(s['beginningBalance'] == 800 and s['endingBalance'] == 1123.45 and s['statedCredits'] == 840 and s['statedDebits'] == 1163.45,
              'Account summary read (previous, payments + credits, transactions + fees + interest, new balance)', s)
        check(s['creditsMatch'] is True and s['debitsMatch'] is True and s['isCreditCard'] is True and s['accountNumber'].endswith('4321'),
              'Totals reconcile, card account, account number', s)

        await pg.click('#ss-send'); await pg.wait_for_function("location.hash.startsWith('#/bankfeed')", timeout=15000); await pg.wait_for_timeout(500)
        lines = await ev(f"OB.ui.book.bankLines.filter((l) => l.accountId === '{cc}').map((l) => [l.date, l.amount, l.description])")
        amts = sorted(x[1] for x in lines)
        check(len(lines) == 8 and amts == sorted([80000, -3700, -11075, -6120, 4000, -89200, -3900, -2350]), 'All 8 lines reach the credit card Bank feed with their signs', lines)

        two = os.path.join(FIX, 'twocol-card-sample.pdf')
        r = await ev(PARSE, [base64.b64encode(open(two, 'rb').read()).decode(), 'twocol-card-sample.pdf'])
        s, t = r['summary'], r['transactions']
        got = sorted((x['dateISO'], round(x['amount'], 2), x['description']) for x in t)
        want = sorted([('2026-03-17', -45.4, 'STATIONERY SHOP SPRINGFIELD IL'), ('2026-03-20', 500.0, 'PAYMENT THANK YOU'),
                       ('2026-03-30', -265.0, 'SOFTWARE SUBSCRIPTION'), ('2026-04-03', 25.0, 'RETURN STATIONERY SHOP')])
        check(got == want, 'Credits | Charges columns decide the side; reference numbers kept out of descriptions', got)
        check(s['creditsMatch'] is True and s['debitsMatch'] is True and s['endingBalance'] == 285.4, 'Two-column statement reconciles', s)

        citi = os.path.join(FIX, 'citi-card-sample.pdf')
        r = await ev(PARSE, [base64.b64encode(open(citi, 'rb').read()).decode(), 'citi-card-sample.pdf'])
        check(r['summary']['bank'] == 'Citibank' and len(r['transactions']) == 6 and r['summary']['creditsMatch'] is True, 'Citi statements still take the Citi reader')
        check(not errors, 'No page errors', errors)
        await ctx.close()
    bad = [n for ok, n in results if not ok]
    print(f'{len(results) - len(bad)} passed, {len(bad)} failed'); sys.exit(1 if bad else 0)

asyncio.run(main())
