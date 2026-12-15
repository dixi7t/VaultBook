"""
Builds two made-up card statements in tests/fixtures/statements (synthetic names and figures only):
  spark-card-sample.pdf   laid out like a Capital One Spark business card: "Trans Date | Post Date | Description | Amount",
                          "Mon D" dates across New Year, credits as "- $x" with the minus apart from the $, sections titled
                          "NAME #1234: Payments, Credits and Adjustments" / "NAME #1234: Transactions" for two cardholders,
                          a wrapped merchant name, dated fees, undated interest lines, totals, a year-to-date box and an
                          interest calculation table; the account summary shares its lines with the payment panel.
  twocol-card-sample.pdf  another issuer's shape: MM/DD dates, a reference number, and separate unsigned Credits | Charges columns.
Usage: python3 make_card_fixtures.py [out_dir]
"""
import os, sys
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import letter

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..', 'fixtures', 'statements')

def money(a):
    return '${:,.2f}'.format(abs(a))

# ---------------------------------------------------------------- Spark-style
c = canvas.Canvas(os.path.join(OUT, 'spark-card-sample.pdf'), pagesize=letter); c.setAuthor('Sample Issuer')
def t(x, y, s, size=8): c.setFont('Helvetica', size); c.drawString(x, y, s)
def r(x, y, s, size=8): c.setFont('Helvetica', size); c.drawRightString(x, y, s)
def head():
    r(590, 766, 'Page %d of 2' % c.getPageNumber())
    r(590, 754, 'Spark Sample credit card | Visa Signature Business ending in 4321')
    r(590, 744, 'Dec 12, 2025 - Jan 11, 2026 | 31 days in Billing Cycle')
head()
t(30, 716, 'Payment Information'); t(330, 716, 'Account Summary')
left = ['Payment Due Date', 'Feb 05, 2026 on the statement closing date when', '', 'New Balance Minimum Payment Due',
        '$1,123.45 $25.00', 'LATE PAYMENT WARNING: If we do not receive your minimum payment', '', '']
summary = [('Previous Balance', '$800.00'), ('Payments', '- $800.00'), ('Other Credits', '- $40.00'), ('Transactions', '+ $1,100.95'),
           ('Cash Advances', '+ $0.00'), ('Fees Charged', '+ $39.00'), ('Interest Charged', '+ $23.50'), ('New Balance', '= $1,123.45'),
           ('Credit Limit', '$10,000.00'), ('Available Credit for Cash Advances', '$2,000.00')]
y = 699
for i, (lab, val) in enumerate(summary):
    if i < len(left) and left[i]: t(30, y, left[i])
    t(330, y, lab); r(590, y, val); y -= 15
t(40, 200, 'JORDAN SAMPLE'); t(40, 190, 'SAMPLE TRADING LLC'); t(40, 180, '100 MAIN ST'); t(40, 170, 'SPRINGFIELD, NJ 07081-0000')
t(30, 120, 'Pay or manage your account at sampleissuer.com Customer Service: 800-555-0199')
c.showPage()

head()
t(260, 716, 'Transactions', 10); t(200, 697, 'Visit sampleissuer.com to see detailed transactions.')
y = 678
def section(title):
    global y; t(45, y, title, 9); y -= 17; t(45, y, 'Trans Date'); t(105, y, 'Post Date'); t(164, y, 'Description'); r(590, y, 'Amount'); y -= 17
def line(td, pd, desc, amt, wrap=None):
    global y
    if td: t(45, y, td)
    if pd: t(105, y, pd)
    t(164, y, desc); r(590, y, ('- ' if amt < 0 else '') + money(amt))
    if wrap: y -= 10; t(164, y, wrap)
    y -= 17
def total(label, amt):
    global y; t(45, y, label); r(590, y, money(amt)); y -= 20
section('JORDAN SAMPLE #4321: Payments, Credits and Adjustments')
line('Jan 5', 'Jan 5', 'SAMPLE BANK ONLINE PYMT', -800.00)
section('JORDAN SAMPLE #4321: Transactions')
line('Dec 19', 'Dec 22', 'FUEL STOP 1234567LITTLE NECKNY', 37.00)
line('Dec 30', 'Dec 31', 'WEB HOSTING CO 973-5550101 VA', 110.75)
line('Dec 31', 'Jan 2', 'LONG MERCHANT NAME THAT', 61.20, wrap='WRAPS ONTO A SECOND LINE')
total('JORDAN SAMPLE #4321: Total Transactions', 208.95)
section('ALEX SAMPLE #8765: Payments, Credits and Adjustments')
line('Dec 28', 'Dec 29', 'OFFICE DEPOT REFUND', -40.00)
section('ALEX SAMPLE #8765: Transactions')
line('Jan 3', 'Jan 4', 'HEALTH PLAN 888-5550123 NY', 892.00)
total('ALEX SAMPLE #8765: Total Transactions', 892.00)
total('Total Transactions for This Period', 1100.95)
t(270, y, 'Fees', 10); y -= 17; t(45, y, 'Trans Date'); t(105, y, 'Post Date'); t(164, y, 'Description'); r(590, y, 'Amount'); y -= 17
line('Jan 6', 'Jan 6', 'PAST DUE FEE', 39.00)
total('Total Fees for This Period', 39.00)
t(260, y, 'Interest Charged', 10); y -= 17
for lab, amt in [('Interest Charge on Purchases', 23.50), ('Interest Charge on Cash Advances', 0.0), ('Interest Charge on Other Balances', 0.0)]:
    t(45, y, lab); r(590, y, money(amt)); y -= 15
total('Total Interest for This Period', 23.50)
t(260, y, 'Totals Year-to-Date', 10); y -= 17
total('Total Fees charged', 39.00); total('Total Interest charged', 23.50)
t(240, y, 'Interest Charge Calculation', 10); y -= 15
t(45, y, 'Purchases'); t(200, y, '20.49% P'); t(330, y, '$1,380.00'); r(590, y, '$23.50')
c.showPage(); c.save()

# ------------------------------------------------------- two amount columns
c = canvas.Canvas(os.path.join(OUT, 'twocol-card-sample.pdf'), pagesize=letter); c.setAuthor('Sample Issuer')
t(40, 750, 'Sample Business Card', 12); t(40, 735, 'SAMPLE TRADING LLC'); t(40, 723, 'Account Number: XXXX XXXX XXXX 5555')
t(40, 711, 'Statement Period 03/15/2026 to 04/14/2026')
y = 690
for lab, val in [('Previous Balance', '$500.00'), ('Payments and Other Credits', '$525.00'), ('Purchases and Other Charges', '$310.40'),
                 ('Fees Charged', '$0.00'), ('Interest Charged', '$0.00'), ('New Balance', '$285.40'), ('Minimum Payment Due', '$35.00'), ('Credit Limit', '$5,000.00')]:
    t(40, y, lab); r(300, y, val); y -= 13
y -= 15
t(40, y, 'Trans Date'); t(90, y, 'Post Date'); t(140, y, 'Reference Number'); t(230, y, 'Description'); r(500, y, 'Credits'); r(580, y, 'Charges'); y -= 15
for td, pd, ref, desc, cr, ch in [('03/16', '03/17', '7412', 'STATIONERY SHOP SPRINGFIELD IL', None, 45.40),
                                  ('03/20', '03/20', '8810', 'PAYMENT THANK YOU', 500.00, None),
                                  ('03/29', '03/30', '9012', 'SOFTWARE SUBSCRIPTION', None, 265.00),
                                  ('04/02', '04/03', '9934', 'RETURN STATIONERY SHOP', 25.00, None)]:
    t(40, y, td); t(90, y, pd); t(140, y, ref); t(230, y, desc)
    if cr: r(500, y, '{:,.2f}'.format(cr))
    if ch: r(580, y, '{:,.2f}'.format(ch))
    y -= 13
t(40, y - 10, 'Total This Period'); r(500, y - 10, '525.00'); r(580, y - 10, '310.40')
c.showPage(); c.save()
print('wrote', OUT)
