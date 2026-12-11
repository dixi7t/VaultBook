/* VaultBook — EBITDA screens, drill-down and exports, driven in Chromium (developer test).
 * Run: node app/tests/dev/ebitda_ui.js "$PWD/app/index.html"   (needs the Node "playwright" package and a Chromium it can launch)
 * Prints one line per check and "N passed, M failed"; exit code 1 on failure.
 */
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const APP = process.argv[2];
if (!APP) { console.error('usage: node ebitda_ui.js /abs/path/app/index.html'); process.exit(2); }
let pass = 0, fail = 0;
const ok = (cond, name, info) => { if (cond) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + (info ? ' — ' + info : '')); } };

/** Read one file out of an .xlsx (zip) without libraries: stored or deflated entries. */
function unzipEntry(buf, name) {
  let i = 0;
  while (i < buf.length - 30 && buf.readUInt32LE(i) === 0x04034b50) {
    const method = buf.readUInt16LE(i + 8), csize = buf.readUInt32LE(i + 18), nlen = buf.readUInt16LE(i + 26), xlen = buf.readUInt16LE(i + 28);
    const fname = buf.slice(i + 30, i + 30 + nlen).toString(), start = i + 30 + nlen + xlen, data = buf.slice(start, start + csize);
    if (fname === name) return (method === 8 ? zlib.inflateRawSync(data) : data).toString('utf8');
    i = start + csize;
  }
  return null;
}

(async () => {
  const dl = fs.mkdtempSync(path.join(os.tmpdir(), 'eb-ui-'));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1400, height: 950 } });
  const pg = await ctx.newPage();
  const errs = []; pg.on('pageerror', (e) => errs.push(String(e))); pg.on('console', (m) => { if (m.type() === 'error' && !/LedgerError/.test(m.text())) errs.push(m.text()); });   // refused input (LedgerError) is logged on purpose
  const go = async (hash) => { await pg.evaluate((h) => { location.hash = h; }, hash); await pg.waitForTimeout(350); };
  const text = (sel) => pg.locator(sel).first().innerText();
  const download = async (click) => { const [d] = await Promise.all([pg.waitForEvent('download'), click()]); const f = path.join(dl, d.suggestedFilename()); await d.saveAs(f); return f; };

  await pg.goto('file://' + APP); await pg.waitForSelector('#newco');
  await pg.fill('#newco input[name=name]', 'EBITDA UI Co'); await pg.click('#newco button[type=submit]'); await pg.waitForFunction(() => OB.ui.book);

  // Books: Q1 2026 — revenue 10,000; rent 2,000; taxes & licenses 150; depreciation 500; interest 300; interest earned 100; income tax 1,000; amortization 200; lawsuit 4,000
  await pg.evaluate(async () => {
    const b = OB.ui.book, acc = (n) => b.accounts.find((x) => x.name === n).id;
    const cust = await b.saveContact({ kind: 'customer', name: 'ACME' });
    const tax = await b.saveAccount({ number: '9000', name: 'Income Tax Expense', type: 'oe' });
    const am = await b.saveAccount({ number: '8200', name: 'Amortization Expense', type: 'oe' });
    const ia = await b.saveAccount({ number: '1700', name: 'Intangible Assets', type: 'oa' });
    const ck = acc('Checking');
    await b.saveTransactions([
      { type: 'salesReceipt', date: '2026-01-15', contactId: cust.id, accountId: ck, lines: [{ accountId: acc('Services'), amount: '10000' }] },
      { type: 'expense', date: '2026-01-20', accountId: ck, lines: [{ accountId: acc('Rent & Lease'), amount: '2000' }, { accountId: acc('Taxes & Licenses'), amount: '150' }] },
      { type: 'journal', date: '2026-02-28', jlines: [{ accountId: acc('Depreciation'), debit: '500' }, { accountId: acc('Accumulated Depreciation'), credit: '500' }] },
      { type: 'expense', date: '2026-02-28', accountId: ck, lines: [{ accountId: acc('Interest Expense'), amount: '300' }] },
      { type: 'deposit', date: '2026-02-28', accountId: ck, lines: [{ accountId: acc('Interest Earned'), amount: '100' }] },
      { type: 'journal', date: '2026-03-31', jlines: [{ accountId: tax.id, debit: '1000' }, { accountId: ck, credit: '1000' }] },
      { type: 'journal', date: '2026-03-31', jlines: [{ accountId: am.id, debit: '200' }, { accountId: ia.id, credit: '200' }] },
      { type: 'expense', date: '2026-03-15', number: 'LAW-1', accountId: ck, memo: 'Lawsuit settlement', lines: [{ accountId: acc('Legal & Professional Services'), amount: '4000' }] }]);
  });
  const Q = 'range=custom&from=2026-01-01&to=2026-03-31';

  // 1. unconfirmed mapping is visible and blocks
  await go('#/report/ebitda?' + Q);
  ok(await pg.locator('[data-testid=eb-unmapped]').count() === 1, 'EBITDA report warns that the mapping is not confirmed');
  ok(/Non-GAAP measure/.test(await text('[data-testid=eb-nongaap]')), 'non-GAAP notice on the report');

  // 2. mapping: fill suggestions, confirm
  await go('#/ebitda?tab=mapping');
  const before = await pg.evaluate(() => OB.ebitda.settings(OB.ui.book).version);
  await pg.click('#eb-use-sug');
  ok(await pg.evaluate(() => OB.ebitda.settings(OB.ui.book).version) === before, 'filling in suggestions saves nothing');
  const taxSel = await pg.locator('tr', { hasText: '6500 Taxes & Licenses' }).locator('select').inputValue();
  ok(taxSel === '', 'Taxes & Licenses stays operating', taxSel);
  await pg.click('[data-testid=eb-map-save]'); await pg.waitForTimeout(400);
  ok(await pg.evaluate(() => OB.ebitda.settings(OB.ui.book).version) === 1, 'mapping confirmed as version 1');
  ok(await pg.evaluate(() => OB.ui.book.audit.some((x) => x.action === 'ebitda-mapping')), 'mapping confirmation is in the audit log');

  // 3. standard EBITDA: net income first, known answer, drill-down link
  await go('#/report/ebitda?' + Q);
  const rows = await pg.locator('[data-testid=eb-table] tbody tr').allInnerTexts();
  ok(/^Net income \(accrual basis\)/.test(rows[0]), 'net income is the first line (prominence)', rows[0]);
  ok(/3,850\.00/.test(await text('[data-testid=eb-ebitda]')), 'EBITDA 3,850.00 (10,000 − 2,000 − 150 − 4,000)', await text('[data-testid=eb-ebitda]'));
  ok(/All required checks passed/.test(await text('[data-testid=eb-validation]')), 'validation passes after mapping');
  const dep = pg.locator('[data-testid=eb-table] tr', { hasText: 'Add: Depreciation' }).locator('a').first();
  const href = await dep.getAttribute('href');
  ok(/#\/report\/gl\?account=/.test(href), 'add-back drills down to the General Ledger', href);
  await dep.click(); await pg.waitForTimeout(400);
  ok(/500\.00/.test(await pg.locator('article.report').innerText()), 'drill-down shows the depreciation entry');

  // months via the Columns control
  await go('#/report/ebitda?' + Q + '&by=month');
  ok((await pg.locator('[data-testid=eb-table] thead th').count()) === 5, 'monthly columns: 3 months + total');

  // 4. adjustment through the screens: new (linked line) → submit → approve
  await go('#/ebitda?tab=adjustments');
  await pg.click('[data-testid=eb-adj-new]');
  await pg.fill('#ea-title', 'Lawsuit settlement'); await pg.selectOption('#ea-cat', 'litigation'); await pg.selectOption('#ea-rec', 'nonrecurring');
  await pg.fill('#ea-expl', 'One-time settlement of a customer lawsuit.'); await pg.fill('#ea-by', 'Pat Preparer');
  await pg.fill('#ea-from', '2026-01-01'); await pg.dispatchEvent('#ea-from', 'change'); await pg.fill('#ea-q', 'LAW-1'); await pg.waitForTimeout(200);
  await pg.locator('#ea-lines input[type=checkbox]').first().check();
  ok(/1 line picked, total \$4,000\.00/.test(await text('#ea-sum')), 'picked line total shown', await text('#ea-sum'));
  await pg.click('.modal-actions .btn.primary'); await pg.waitForTimeout(500);
  ok(await pg.locator('[data-testid=eb-act-submit]').count() === 1, 'saved as draft and opened');
  await go('#/report/ebitdaadj?' + Q);
  ok(/3,850\.00/.test(await text('[data-testid=eb-adjusted]')), 'draft is not included in Adjusted EBITDA');
  ok(/not approved/i.test(await text('[data-testid=eb-pending]')), 'draft listed as a memo item');
  const id = await pg.evaluate(() => OB.ebitda.adjustments(OB.ui.book)[0].id);
  await go('#/ebitda?tab=adjustments&open=' + id);
  await pg.click('[data-testid=eb-act-submit]'); await pg.waitForTimeout(400);
  await go('#/ebitda?tab=adjustments&open=' + id);
  await pg.click('[data-testid=eb-act-approve]'); await pg.fill('#ap-by', 'Riley Reviewer');
  await pg.locator('.modal-actions .btn.primary').last().click(); await pg.waitForTimeout(400);
  ok(await pg.evaluate((i) => OB.ui.book.ebitdaAdjustmentById(i).status, id) === 'approved', 'approved through the screen');
  await go('#/report/ebitdaadj?' + Q);
  ok(/7,850\.00/.test(await text('[data-testid=eb-adjusted]')), 'Adjusted EBITDA 7,850.00 after approval', await text('[data-testid=eb-adjusted]'));
  ok(/Approved by|approved by Riley Reviewer/.test(await pg.locator('article.report').innerText()), 'note shows the approver');

  // 5. exports of Adjusted EBITDA
  const csv = fs.readFileSync(await download(() => pg.click('[data-x=csv]')), 'utf8');
  ok(/Adjusted EBITDA/.test(csv) && /7850|7,850/.test(csv) && /Non-GAAP measure/.test(csv), 'CSV has the figures and the non-GAAP label');
  ok(/PASS EB-C06/.test(csv), 'CSV carries the validation result');
  const xf = await download(() => pg.click('[data-x=xlsx]'));
  const xbuf = fs.readFileSync(xf), strings = unzipEntry(xbuf, 'xl/sharedStrings.xml') || '', sheet = unzipEntry(xbuf, 'xl/worksheets/sheet1.xml') || '';
  ok(xbuf.slice(0, 2).toString() === 'PK', 'Excel file is a zip (xlsx)');
  ok(/Adjusted EBITDA/.test(strings + sheet) && /Non-GAAP measure/.test(strings + sheet), 'Excel has the rows and the non-GAAP label');
  ok(/7850/.test(sheet), 'Excel holds 7850 as a number', sheet.slice(0, 200));
  const pf = await download(async () => { await pg.click('[data-x=pdf]'); await pg.waitForSelector('.modal .btn.primary'); await pg.locator('.modal .btn.primary').last().click(); });
  const pbuf = fs.readFileSync(pf);
  ok(pbuf.slice(0, 5).toString() === '%PDF-', 'PDF file written');
  const ptxt = pbuf.toString('latin1');
  ok(/Adjusted EBITDA/.test(ptxt) && /Non-GAAP/.test(ptxt), 'PDF contains the labels (uncompressed text)');

  // 6. every other report renders without a page error
  for (const [k, q, sel] of [['ebitdarecon', Q, '[data-testid=eb-table]'], ['ebitdamargin', Q, '[data-testid=eb-table]'], ['ebitdayoy', Q, '[data-testid=eb-table]'], ['ebitdattm', 'asOf=2026-03-31', '[data-testid=eb-table]'], ['ebitdabridge', Q, '[data-testid=eb-waterfall]'], ['ebitdabva', Q, '.empty'], ['ebitdamonth', '', '[data-testid=eb-table]'], ['ebitdayear', '', '[data-testid=eb-table]']]) {
    await go('#/report/' + k + (q ? '?' + q : '')); await pg.waitForTimeout(150);
    ok(await pg.locator(sel).count() > 0, 'report ' + k + ' renders');
  }
  await go('#/report/ebitdaclass?' + Q);
  ok(/Class tracking/i.test(await pg.locator('main').innerText()), 'by class asks to turn on class tracking when it is off');
  await go('#/reports?cat=profit');
  ok(/EBITDA Bridge/.test(await pg.locator('main').innerText()) && /Non-GAAP/.test(await pg.locator('main').innerText()), 'Reports Center lists the EBITDA reports under Profitability, marked non-GAAP');

  // 7. dashboard
  await go('#/ebitda?range=lastFY');
  ok(await pg.locator('[data-testid=eb-tile-ni]').count() === 1 && await pg.locator('[data-testid^=eb-tile-]').first().getAttribute('data-testid') === 'eb-tile-ni', 'dashboard: net income tile first');
  await go('#/ebitda?tab=dashboard');
  ok(await pg.locator('.eb-tiles a').count() === 5, 'dashboard shows five tiles');

  // 8. forecast through the screen + export
  await go('#/ebitda?tab=scenarios');
  await pg.click('[data-testid=eb-new-fc]');
  await pg.fill('#sc-name', 'Base case'); await pg.fill('#sc-by', 'Pat'); await pg.fill('#sc-asof', '2026-03-31');
  await pg.fill('[data-drv=revenuePct]', '10'); await pg.fill('[data-below=incomeTax]', '1000');
  await pg.fill('#sc-asm', 'Two new contracts start in April.');
  await pg.click('.modal-actions .btn.primary'); await pg.waitForTimeout(500);
  ok(await pg.locator('[data-testid=eb-scn-view]').count() === 1, 'forecast saved and shown');
  ok(/Not examined, reviewed or compiled by a CPA/.test(await text('[data-testid=eb-scn-label]')), 'forecast label shown');
  ok(/Two new contracts/.test(await text('[data-testid=eb-assumptions]')), 'assumptions shown');
  const fcsv = fs.readFileSync(await download(() => pg.click('[data-sx=csv]')), 'utf8');
  ok(/Assumptions/.test(fcsv) && /Not examined, reviewed or compiled by a CPA/.test(fcsv), 'forecast CSV has the label and assumptions');
  await pg.click('[data-testid=eb-new-pf]'); await pg.fill('#sc-name', 'No assumptions'); await pg.fill('#sc-by', 'Pat');
  await pg.fill('[data-it=label][data-i="0"]', 'Acquired unit'); await pg.fill('[data-it=amount][data-i="0"]', '100');
  await pg.click('.modal-actions .btn.primary'); await pg.waitForTimeout(500);
  ok(/assumption/i.test(await pg.locator('.toast').last().innerText().catch(() => '')), 'pro forma without assumptions is refused with a message');
  await pg.keyboard.press('Escape'); await pg.waitForTimeout(200);
  if (await pg.locator('.modal').count()) { const discard = pg.locator('.modal .btn', { hasText: 'Discard' }); if (await discard.count()) await discard.click(); }

  // 9. presentation settings: SEC profile blocks without the usefulness statement
  await go('#/ebitda?tab=settings'); await pg.check('[data-testid=eb-sec]'); await pg.click('#es-save'); await pg.waitForTimeout(300);
  await go('#/report/ebitda?' + Q);
  ok(/EB-C12/.test(await text('[data-testid=eb-validation]')), 'SEC profile: missing usefulness statement is flagged');

  // 10. transactions untouched, audit chain intact
  ok(await pg.evaluate(() => OB.ui.book.verifyAudit().problems.length === 0), 'audit chain intact');
  ok(await pg.evaluate(() => OB.ui.book.checkIntegrity().issues.length === 0), 'data integrity check passes');
  ok(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
