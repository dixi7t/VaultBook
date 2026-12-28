"""Match QuickBooks, end to end: the real connector script (VaultBook-QB.ps1, link mode, run by PowerShell 7) against a
stand-in for QuickBooks that answers qbXML, and VaultBook in the browser.
  python3 tests/dev/qbmatch_e2e.py /abs/app/index.html /abs/pwsh [--schema qbxmlops130.xml] [--shots dir]
Needs PowerShell 7 (any system). --schema: Intuit's sample requests; the order of the elements in every write is checked.
This is not QuickBooks: it does not test
QuickBooks' own rules (closing date password, A/R and A/P names, reconciled entries)."""
import asyncio, sys, os, tempfile, json, re, subprocess, threading, time, stat
import xml.etree.ElementTree as ET
from http.server import BaseHTTPRequestHandler, HTTPServer
from playwright.async_api import async_playwright
APP, PWSH = sys.argv[1], sys.argv[2]
arg = lambda k: sys.argv[sys.argv.index(k) + 1] if k in sys.argv else None
HERE = os.path.dirname(os.path.abspath(__file__)); TOOL = os.path.join(HERE, '..', '..', 'tools', 'VaultBook-QB.ps1')
res = []
def check(ok, msg, info=''):
    res.append(bool(ok)); print(('  ok   ' if ok else '  FAIL ') + msg + ('' if ok else '  -> ' + str(info)[:900]))
lst = lambda x: [] if x in (None, '') else x if isinstance(x, list) else [x]

# ---- the stand-in QuickBooks: its state is the connector's own export shape ----
QB = {'full': None, 'n': 0, 'writes': [], 'order': [], 'errors': []}
SCHEMA = open(arg('--schema'), encoding='utf-8', errors='replace').read() if arg('--schema') else ''
def children(tag):
    """names of the direct children of <tag> in the schema sample, in order"""
    m = re.search(r'<%s[ >]' % tag, SCHEMA)
    if not m: return []
    i = m.start(); j = SCHEMA.find('</%s>' % tag, i)
    return list(dict.fromkeys(c.tag for c in ET.fromstring(re.sub(r'<!--.*?-->', '', SCHEMA[i:j + len(tag) + 3], flags=re.S))))
def check_order(el):
    if not SCHEMA or not len(el): return
    want = children(el.tag); at = -1
    for c in el:
        if c.tag not in want: QB['order'].append('%s has no %s' % (el.tag, c.tag)); continue
        k = want.index(c.tag)
        if k < at: QB['order'].append('%s: %s is out of order' % (el.tag, c.tag))
        at = max(at, k)
        if c.tag.endswith(('LineMod', 'LineAdd', 'DebitLine', 'CreditLine')): check_order(c)
def xml(tag, v):
    if isinstance(v, list): return ''.join(xml(tag, x) for x in v)
    if isinstance(v, dict): return '<%s>%s</%s>' % (tag, ''.join(xml(k, x) for k, x in v.items() if k != '_type'), tag)
    return '<%s>%s</%s>' % (tag, str(v).replace('&', '&amp;').replace('<', '&lt;'), tag)
def obj(el): return {c.tag: obj(c) if len(c) else (c.text or '') for c in el}
def account(ref):
    n = ref.get('FullName', '')
    if not any(a['FullName'] == n for a in QB['full']['lists']['Account']): raise ValueError('There is an invalid reference to QuickBooks Account "%s"' % n)
    return {'FullName': n}
def cents(s): return round(float(s or 0) * 100)
def total(ty, x):
    if ty == 'JournalEntry':
        if sum(cents(l['Amount']) for l in lst(x.get('JournalDebitLine'))) != sum(cents(l['Amount']) for l in lst(x.get('JournalCreditLine'))): raise ValueError('The transaction is not in balance.')
    elif ty == 'Deposit': x['DepositTotal'] = '%.2f' % (sum(cents(l['Amount']) for l in lst(x.get('DepositLineRet'))) / 100)
    elif ty != 'Transfer': x['Amount'] = '%.2f' % (sum(cents(l['Amount']) for l in lst(x.get('ExpenseLineRet'))) / 100)
def new_id(): QB['n'] += 1; return '%X-1798%06d' % (900000 + QB['n'], QB['n'])
def line(l):
    o = obj(l); o.pop('TxnLineID', None); o.pop('JournalLineType', None); o['AccountRef'] = account(o['AccountRef']); return dict({'TxnLineID': new_id()}, **o)
def answer(rq):
    L, X, t = QB['full']['lists'], QB['full']['txns'], rq.tag[:-2]
    if t == 'CompanyQuery': return xml('CompanyRet', QB['full']['company'])
    if t.endswith('Query') and t[:-5] in L: return xml(t[:-5] + 'Ret', L[t[:-5]])
    if t.endswith('Query'):
        f, e = rq.findtext('.//FromTxnDate') or '', rq.findtext('.//ToTxnDate') or '9'
        return ''.join(xml(t[:-5] + 'Ret', x) for x in X.get(t[:-5], []) if f <= x['TxnDate'] <= e)
    QB['writes'].append(ET.tostring(rq, encoding='unicode')); body = rq[0]
    if t == 'TxnVoid':
        ty, i = rq.findtext('TxnVoidType'), rq.findtext('TxnID'); x = [y for y in X[ty] if y['TxnID'] == i][0]
        for k in ('ExpenseLineRet', 'DepositLineRet', 'JournalDebitLine', 'JournalCreditLine'):
            for l in lst(x.get(k)): l['Amount'] = '0.00'
        total(ty, x); return ''
    check_order(body)
    if t == 'AccountAdd':
        o = obj(body); p = (o.get('ParentRef') or {}).get('FullName'); a = {'Name': o['Name'], 'FullName': (p + ':' if p else '') + o['Name'], 'AccountType': o['AccountType']}; L['Account'].append(a); return xml('AccountRet', a)
    if t == 'VendorAdd': v = {'Name': body.findtext('Name'), 'FullName': body.findtext('Name')}; L['Vendor'].append(v); return xml('VendorRet', v)
    ty = t[:-3]; o = {c.tag: obj(c) if len(c) else (c.text or '') for c in body if not re.search('LineMod|LineAdd|DebitLine|CreditLine', c.tag)}
    for k in ('AccountRef', 'DepositToAccountRef', 'TransferFromAccountRef', 'TransferToAccountRef'):
        if k in o: account(o[k])
    lk = 'DepositLineRet' if ty == 'Deposit' else 'ExpenseLineRet'
    if t.endswith('Add'):
        x = dict({'TxnID': new_id(), 'EditSequence': str(new_id())}, **o)
        if ty == 'JournalEntry': x.update({k: [line(l) for l in body.findall(k)] for k in ('JournalDebitLine', 'JournalCreditLine')})
        elif ty != 'Transfer': x[lk] = [line(l) for l in body if l.tag.endswith('LineAdd')]
        total(ty, x); X[ty].append(x)
    else:
        x = [y for y in X[ty] if y['TxnID'] == o['TxnID']][0]
        if x['EditSequence'] != o['EditSequence']: raise ValueError('The provided edit sequence "%s" is out-of-date.' % o['EditSequence'])
        x.update(o); mods = [l for l in body if l.tag.endswith('LineMod')]
        if mods:   # QuickBooks drops the lines an edit leaves out
            old = {l['TxnLineID']: (k, l) for k in (lk, 'JournalDebitLine', 'JournalCreditLine') for l in lst(x.get(k))}; keep = {}
            for m in mods:
                k = 'Journal%sLine' % m.findtext('JournalLineType') if ty == 'JournalEntry' else lk; i = m.findtext('TxnLineID')
                if i == '-1': l = line(m)
                else: l = old[i][1]; l.update({a: b for a, b in obj(m).items() if a not in ('TxnLineID', 'JournalLineType')}); account(l['AccountRef'])
                keep.setdefault(k, []).append(l)
            for k in ('JournalDebitLine', 'JournalCreditLine') if ty == 'JournalEntry' else (lk,): x[k] = keep.get(k, [])
        total(ty, x); x['EditSequence'] = str(new_id())
    return xml(ty + 'Ret', x)
class Sim(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        doc = ET.fromstring(re.sub(r'<\?.*?\?>', '', self.rfile.read(int(self.headers['Content-Length'])).decode())); out = ''
        for rq in doc[0]:
            if rq.tag == QB.get('deaf'): self.send_response(500); self.end_headers(); return
            try: a = answer(rq); out += '<%sRs statusCode="0" statusSeverity="Info" statusMessage="Status OK">%s</%sRs>' % (rq.tag[:-2], a, rq.tag[:-2])
            except Exception as e: QB['errors'].append(repr(e)); out += '<%sRs statusCode="3140" statusSeverity="Error" statusMessage="%s"></%sRs>' % (rq.tag[:-2], str(e).replace('"', "'"), rq.tag[:-2])
        b = ('<QBXML><QBXMLMsgsRs>%s</QBXMLMsgsRs></QBXML>' % out).encode(); self.send_response(200); self.send_header('Content-Type', 'text/xml; charset=utf-8'); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
sim = HTTPServer(('127.0.0.1', 0), Sim); threading.Thread(target=sim.serve_forever, daemon=True).start()

# ---- the real script: only the QuickBooks COM object and the path of powershell.exe are stood in for ----
tmp = tempfile.mkdtemp(); shim = os.path.join(tmp, 'shim.ps1')
open(shim, 'w').write(r'''function global:New-Object { if ($args[0] -eq '-ComObject') { $o = [pscustomobject]@{}
  $o | Add-Member ScriptMethod OpenConnection2 { }; $o | Add-Member ScriptMethod BeginSession { 't' }; $o | Add-Member ScriptMethod EndSession { }; $o | Add-Member ScriptMethod CloseConnection { }
  $o | Add-Member ScriptMethod ProcessRequest { param($t, $x) (Invoke-WebRequest -NoProxy -Uri 'http://127.0.0.1:%d/' -Method Post -Body ([Text.Encoding]::UTF8.GetBytes($x))).Content -replace '^\s+', '' }
  return $o } else { Microsoft.PowerShell.Utility\New-Object @args } }
$l = "& '$($args[0])'"; for ($i = 1; $i -lt $args.Count; $i++) { $a = [string]$args[$i]; $l += ' ' + $(if ($a -match '^-[A-Za-z]+$') { $a } else { "'$a'" }) }
Invoke-Expression $l; exit $LASTEXITCODE
''' % sim.server_port)
exe = os.path.join(tmp, 'win/System32/WindowsPowerShell/v1.0/powershell.exe'); os.makedirs(os.path.dirname(exe))
open(exe, 'w').write('#!/bin/bash\nwhile [ "$1" != "-File" ]; do shift; done; shift\nexec "%s" -NoProfile -File "%s" "$@"\n' % (PWSH, shim)); os.chmod(exe, 0o755)
log = open(os.path.join(tmp, 'tool.log'), 'wb+')
def tool(answers='Y'):
    had = text().count('LINK CODE:')
    p = subprocess.Popen('yes %s | "%s" -NoProfile -File "%s" "%s" -Mode Match' % (answers, PWSH, shim, TOOL), shell=True, stdout=log, stderr=subprocess.STDOUT, preexec_fn=os.setsid,
        env=dict(os.environ, WINDIR=os.path.join(tmp, 'win'), LOCALAPPDATA=os.path.join(tmp, 'local'), TERM='dumb', POWERSHELL_TELEMETRY_OPTOUT='1'))
    for _ in range(100):
        time.sleep(.3); m = re.findall(r'LINK CODE:\s+(\d{6})', text())
        if len(m) > had: return p, m[-1]
    raise SystemExit('the tool did not start:\n' + text())
def text(): log.flush(); return open(log.name, encoding='utf-8', errors='replace').read()

SMALL = """(async () => { const b = await OB.db.createCompany({ name: 'Corner Candy LLC' }), A = {};
  for (const [n, t] of [['Main Bank', 'bank'], ['Savings Bank', 'bank'], ['Visa Card', 'cc'], ['Shop Supplies', 'expense'], ['Power', 'expense'], ['Ask Accountant', 'oe'], ['Shop Sales', 'income'], ['Returns', 'income']]) A[n] = (await b.saveAccount({ name: n, type: t })).id;
  for (const n of ['PSEG', 'Staples']) A[n] = (await b.saveContact({ name: n, kind: 'vendor' })).id;
  const c = (d, amt, acc, o) => b.saveTransaction(Object.assign({ type: 'check', date: d, accountId: A['Main Bank'], contactId: A.PSEG, lines: [{ accountId: A[acc], amount: amt }] }, o || {})), T = {};
  T.same = await c('2025-01-05', '10', 'Shop Supplies'); T.moved = await c('2025-01-06', '20', 'Power'); T.twin1 = await c('2025-01-08', '33', 'Power'); T.twin2 = await c('2025-01-08', '33', 'Power');
  T.amt = await c('2025-01-09', '45', 'Power', { number: '501' }); T.bank = await c('2025-01-12', '70', 'Power', { accountId: A['Savings Bank'], number: '502' }); T.voided = await c('2025-02-01', '5', 'Power');
  T.date = await b.saveTransaction({ type: 'transfer', date: '2025-02-03', accountId: A['Main Bank'], toAccountId: A['Savings Bank'], amount: '500', number: '' });
  T.card = await b.saveTransaction({ type: 'expense', date: '2025-02-04', accountId: A['Visa Card'], contactId: A.Staples, lines: [{ accountId: A['Shop Supplies'], amount: '12' }] });
  T.dep = await b.saveTransaction({ type: 'deposit', date: '2025-02-05', accountId: A['Main Bank'], lines: [{ accountId: A['Shop Sales'], amount: '60' }, { accountId: A.Returns, amount: '40' }] });
  T.je = await b.saveTransaction({ type: 'journal', date: '2025-12-31', number: '25-3', memo: 'Year end — sales', jlines: [{ accountId: A['Main Bank'], debit: '900' }, { accountId: A['Shop Sales'], credit: '900' }] });
  await OB.ui.openCompany(b.company.id); const id = {}; Object.keys(T).forEach((k) => { id[k] = T[k].id; }); return id; })()"""
SIMJS = open(os.path.join(HERE, 'qbsim.js')).read().replace('module.exports =', 'window.__qbsim =')

async def main():
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(tempfile.mkdtemp(), viewport={'width': 1400, 'height': 1000}, device_scale_factor=2 if arg('--shots') else 1, accept_downloads=True)
        pg = ctx.pages[0]; ev = pg.evaluate; errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('file://' + APP); await pg.wait_for_selector('#newco'); await ev('() => { %s }' % SIMJS)
        n = lambda t: ev("(t) => { const x = [...document.querySelectorAll('[data-cat]')].find((e) => e.dataset.cat === t); return x ? +x.querySelector('b').innerText.replace(/,/g, '') : 0; }", t)
        idle = "() => { const x = document.querySelector('[data-testid=qm-run]'); return x && !/handed over|again…/.test(x.innerText); }"
        ids = await ev(SMALL)
        QB['full'] = await ev("""(ids) => { const b = OB.ui.book, name = (n) => b.accounts.find((a) => a.name === n).id, cl = OB.util.clone, swap = (t, f, g) => { t = cl(t); t.splits.forEach((s) => { if (s.accountId === name(f)) s.accountId = name(g); }); return t; };
          const full = __qbsim(OB).fromBook(b, { skip: (t) => t.id === ids.twin2 || t.id === ids.je, noAccount: (a) => a.name === 'Returns', edit: (t) => {
            if (t.id === ids.moved) return swap(t, 'Power', 'Ask Accountant'); if (t.id === ids.bank) return swap(t, 'Savings Bank', 'Main Bank'); if (t.id === ids.card) return swap(t, 'Shop Supplies', 'Ask Accountant');
            if (t.id === ids.date) { t = cl(t); t.date = '2025-02-06'; return t; } if (t.id === ids.amt) { t = cl(t); t.splits.forEach((s) => { s.amount = s.amount * 40 / 45; }); return t; }
            if (t.id === ids.dep) { t = cl(t); t.splits = [t.splits[0], Object.assign(cl(t.splits[1]), { amount: -10000 })]; return t; } return t; } });
          full.lists.Account.push({ Name: 'Ask Accountant', FullName: 'Ask Accountant', AccountType: 'OtherExpense' });
          const acc = {}; full.lists.Account = full.lists.Account.filter((a) => !acc[a.FullName] && (acc[a.FullName] = 1));
          full.txns.Check.push({ TxnID: 'AAA-1', EditSequence: '5', TxnDate: '2025-03-03', AccountRef: { FullName: 'Main Bank' }, Amount: '88.00', ExpenseLineRet: [{ TxnLineID: 'AAA-1-L', AccountRef: { FullName: 'Power' }, Amount: '88.00' }] });
          full.txns.Check.forEach((x) => { if (x.TxnDate === '2025-01-05') x.Memo = 'old memo'; }); return full; }""", ids)
        await ev("(ids) => OB.ui.book.voidTransaction(ids.voided, 'not ours')", ids)
        await ev("(ids) => { const t = OB.util.clone(OB.ui.book.txById[ids.same]); t.memo = 'new memo'; return OB.ui.book.saveTransaction(t); }", ids)
        proc, code = tool('Y')
        try:
            await ev("OB.ui.setPeriod({ from: '2025-01-01', to: '2025-12-31' }); location.hash = '#/qbd/match'"); await pg.wait_for_selector('[data-testid=qm-check]')
            await pg.fill('[data-testid=qm-code]', '000000' if code != '000000' else '111111'); await pg.click('[data-testid=qm-check]'); await pg.wait_for_selector('[data-testid=qm-err]', timeout=20000)
            check('wrong link code' in await pg.inner_text('[data-testid=qm-err]'), 'A wrong link code is refused')
            await pg.fill('[data-testid=qm-code]', code); await pg.click('[data-testid=qm-check]'); await pg.wait_for_selector('[data-testid=qm-tabs]', timeout=60000)
            got = {k: await n(k) for k in ('missing', 'moved', 'amount', 'date', 'void', 'extra', 'details')}
            check(got == {'missing': 2, 'moved': 4, 'amount': 1, 'date': 1, 'void': 1, 'extra': 1, 'details': 1}, 'The real script exports, VaultBook finds every kind of difference', got)
            check(not QB['writes'], 'Checking writes nothing to QuickBooks', QB['writes'])
            await pg.wait_for_timeout(1500); check('DIFFERENCES' in text() and 'Missing in QuickBooks' in text(), 'The differences show in the tool window too', text()[-1500:])
            if arg('--shots'): await pg.screenshot(path=arg('--shots') + '/match-differences.png', full_page=True)
            check('Returns' in await pg.inner_text('[data-testid=qm-fix]'), 'The new account is announced')
            await pg.click('[data-testid=qm-same]'); await pg.wait_for_function(idle, timeout=120000)
            check(await pg.locator('[data-testid=qm-ok]').count() == 1, 'One press: fixed, checked again, QuickBooks matches VaultBook', (await pg.inner_text('main') if await pg.locator('main').count() else '') + str(QB['errors']) + text()[-2500:])
            check(not QB['order'], 'Every write has its elements in the order of the QuickBooks schema' + ('' if SCHEMA else ' (no --schema: not checked)'), QB['order'])
            check(not QB['errors'], 'QuickBooks refused nothing', QB['errors'])
            check(sum(1 for x in QB['full']['txns']['Check'] if x['TxnDate'] == '2025-01-08') == 2, 'The second of two equal checks was recorded, once')
            if arg('--shots'): await pg.screenshot(path=arg('--shots') + '/match-done.png', full_page=True)
            w = len(QB['writes']); await pg.click('[data-testid=qm-check]'); await pg.wait_for_timeout(4000)
            check(await pg.locator('[data-testid=qm-ok]').count() == 1 and len(QB['writes']) == w, 'Another check: still the same, nothing written')
            # QuickBooks did not answer for the checks: they must not look missing
            QB['deaf'] = 'CheckQueryRq'; await pg.click('[data-testid=qm-check]'); await pg.wait_for_selector('[data-testid=qm-err]', timeout=60000); QB['deaf'] = None
            check('could not read' in await pg.inner_text('[data-testid=qm-err]') and await pg.locator('[data-testid=qm-same]').count() == 0, 'An incomplete read of QuickBooks stops the check: nothing looks missing by mistake', await pg.inner_text('[data-testid=qm-err]'))
            await pg.click('[data-testid=qm-check]'); await pg.wait_for_selector('[data-testid=qm-ok]', timeout=60000)
            # an entry changed in QuickBooks after the check is refused; another company file is refused
            c1 = QB['full']['txns']['Check'][0]; c1['ExpenseLineRet'][0]['AccountRef'] = {'FullName': 'Ask Accountant'}
            await pg.click('[data-testid=qm-check]'); await pg.wait_for_selector('[data-testid=qm-tabs]', timeout=60000); c1['EditSequence'] = 'changed'
            await pg.click('[data-testid=qm-same]'); await pg.wait_for_function(idle, timeout=60000)
            check('out-of-date' in await pg.inner_text('[data-testid=qm-problems]') and await n('moved') == 1, 'An entry changed in QuickBooks meanwhile is refused and stays on the list')
            w = len(QB['writes']); QB['full']['company'] = {'CompanyName': 'Another Business Inc'}
            await pg.click('[data-testid=qm-same]'); await pg.wait_for_function(idle, timeout=60000)
            check(len(QB['writes']) == w and "has 'Another Business Inc' open" in text(), 'Another company file open in QuickBooks: nothing is written', text()[-800:])
            await pg.click('[data-testid=qm-check]'); await pg.wait_for_selector('[data-testid=qm-wrongco]', timeout=60000)
            check(await pg.locator('[data-testid=qm-wrongco]').count() == 1 and await pg.is_disabled('[data-testid=qm-same]'), 'VaultBook warns about the other company and holds the fix')
        finally:
            os.killpg(proc.pid, 15)
        QB['full']['company'] = {'CompanyName': 'Corner Candy LLC'}; proc, code = tool('N'); w = len(QB['writes'])
        try:
            await pg.fill('[data-testid=qm-code]', code); await pg.click('[data-testid=qm-check]'); await pg.wait_for_function("() => !document.querySelector('[data-testid=qm-wrongco]') && document.querySelector('[data-testid=qm-tabs]')", timeout=60000)
            await pg.click('[data-testid=qm-same]'); await pg.wait_for_function(idle, timeout=60000)
            check(len(QB['writes']) == w and 'answered No' in await pg.inner_text('[data-testid=qm-run]'), 'N in the tool: nothing is written', await pg.inner_text('[data-testid=qm-run]'))
        finally: os.killpg(proc.pid, 15)
        check(not errs, 'No page errors', errs); await ctx.close()
    print('\n%d passed, %d failed' % (res.count(True), res.count(False))); sys.exit(0 if all(res) else 1)
asyncio.run(main())
