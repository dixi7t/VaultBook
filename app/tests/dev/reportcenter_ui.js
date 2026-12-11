/* VaultBook — Reports Center (1.69) and the new report screens, driven in Chromium (developer test).
 * Run: node app/tests/dev/reportcenter_ui.js "$PWD/app/index.html"
 * Prints one line per check and "N passed, M failed"; exit code 1 on failure. Screenshots go to $SHOTS when set.
 */
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path');
const APP = process.argv[2], SHOTS = process.env.SHOTS || '';
if (!APP) { console.error('usage: node reportcenter_ui.js /abs/path/app/index.html'); process.exit(2); }
let pass = 0, fail = 0;
const ok = (cond, name, info) => { if (cond) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + (info ? ' — ' + info : '')); } };

(async () => {
  const dl = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-ui-'));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1400, height: 950 } });
  const pg = await ctx.newPage();
  const errs = []; pg.on('pageerror', (e) => errs.push(String(e))); pg.on('console', (m) => { if (m.type() === 'error' && !/LedgerError/.test(m.text())) errs.push(m.text()); });
  const go = async (hash) => { await pg.evaluate((h) => { location.hash = h; }, hash); await pg.waitForTimeout(300); };
  const shot = async (n) => { if (SHOTS) await pg.screenshot({ path: path.join(SHOTS, n + '.png') }); };

  await pg.goto('file://' + APP); await pg.waitForSelector('#newco');
  await pg.fill('#newco input[name=name]', 'Reports Center Co'); await pg.click('#newco button[type=submit]'); await pg.waitForFunction(() => OB.ui.book);
  await pg.evaluate(async () => { await OB.sample.populate(OB.ui.book, '2026-12-10'); await OB.ui.book.saveCompany({ taxForm: '1120S' }); });

  // 1. Reports Center: business areas, no CPA bucket, counts, search, favorites
  await go('#/reports?cat=sales');
  const cats = await pg.locator('.rc-cat').allInnerTexts();
  ok(cats.length === 16 && /Sales & Customers/.test(cats.join('|')) && !/CPA/.test(cats.join('|')), 'categories are business areas (Favorites, My reports + 14)', cats.join(' | '));
  const sales = await pg.locator('[data-testid=rc-panel] .rc-list li').allInnerTexts();
  ok(sales.some((x) => /AR Aging Summary/.test(x)) && sales.some((x) => /Sales by Customer/.test(x)) && sales.some((x) => /Open Invoice/.test(x)), 'Sales lists the sales reports', String(sales.length));
  await shot('reports-center-sales');
  await pg.fill('#rp-filter', 'schedule');
  const hits = await pg.locator('[data-testid=rc-panel] .rc-list li').allInnerTexts();
  ok(hits.some((x) => /Schedule L/.test(x)) && hits.some((x) => /M-1/.test(x)), 'search finds Schedule L and M-1', hits.join(' / '));
  await pg.fill('#rp-filter', '');
  await pg.click('[data-cat="itax"]');
  ok(/Income Tax/.test(await pg.locator('[data-testid=rc-panel] h2').first().innerText()), 'arrow to Income Tax area');
  await pg.locator('[data-testid=rc-panel] [data-fav]').first().click(); await pg.waitForTimeout(200);
  ok(await pg.evaluate(() => OB.ui.reportFavs().length) === 1, 'star adds a favorite');
  await pg.click('[data-cat="fs"]');
  ok(await pg.locator('.rc-planned summary').count() === 1 && /Planned/.test(await pg.locator('.rc-planned summary').innerText()), 'planned reports shown separately with reasons, not as links');
  await shot('reports-center-fs');

  // 2. Every new report opens without an error and with a ledger check where it has one
  const keys = ['cfdirect', 'equity', 'retained', 'tbcmp', 'adjtb', 'pctb', 'suspense', 'unusual', 'dupes', 'negbal', 'missingdocs', 'audittrail', 'cashpos', 'outstanding', 'dailycash', 'unrec', 'depsched', 'rollforward', 'recon1099', 'booktax', 'schl', 'm1', 'm2', 'mapexc', 'workcap', 'ratios'];
  for (const k of keys) {
    await go('#/report/' + k + (/^(asof)$/.test('') ? '' : '?range=custom&from=2026-01-01&to=2026-12-10&asOf=2026-12-10&year=2026'));
    const html = await pg.locator('article.report').innerHTML().catch(() => '');
    const bad = await pg.locator('article.report .banner.danger').count();
    const xfail = await pg.locator('article.report .check-line.bad').count();
    ok(html.length > 200 && !bad && !xfail, 'report ' + k + ' renders and its checks pass', bad ? await pg.locator('article.report .banner.danger').first().innerText() : xfail ? await pg.locator('article.report .check-line.bad').first().innerText() : '');
  }
  await go('#/report/schl?asOf=2026-12-10'); await shot('schedule-l');
  await go('#/report/cfdirect?range=custom&from=2026-01-01&to=2026-12-10'); await shot('cash-flow-direct');

  // 3. Save view: settings go to My reports and reopen
  await go('#/report/tbcmp?asOf=2026-12-10');
  await pg.click('#rp-saveview'); await pg.waitForSelector('#pval'); await pg.fill('#pval', 'Year-end TB compare'); await pg.locator('button', { hasText: /^Save$/ }).last().click(); await pg.waitForTimeout(700);
  ok(await pg.evaluate(() => OB.ui.book.reports.some((x) => x.name === 'Year-end TB compare' && x.report === 'tbcmp')), 'Save view stores the report in My reports');
  ok(/Year-end TB compare/.test(await pg.locator('.page-head h1').innerText()), 'saved view reopens under its name');

  // 4. Builder views open with their preset
  await go('#/builder?preset=cashDisb');
  ok(/Cash Disbursements Journal/.test(await pg.locator('.page-head h1').innerText()), 'catalog builder view opens as a preset');

  // 5. Display > More Reports > area > reports
  await go('#/gateway?m=reports');
  const areas = await pg.locator('.gw-item').allInnerTexts();
  ok(areas.some((x) => /Sales & Customers/.test(x)) && areas.some((x) => /Income Tax/.test(x)), 'Display More Reports lists the areas', areas.slice(0, 6).join(' | '));
  await go('#/gateway?m=rc_sales');
  const salesMenu = await pg.locator('.gw-item').allInnerTexts();
  ok(salesMenu.some((x) => /AR Aging Summary/.test(x)), 'Sales area menu lists sales reports');
  await pg.locator('.gw-item').first().focus(); await pg.keyboard.press('Escape'); await pg.waitForTimeout(400);
  ok(/m=reports/.test(await pg.evaluate(() => location.hash)), 'Esc goes back to Display More Reports', await pg.evaluate(() => location.hash));
  await shot('gateway-sales');

  // 6. Excel export of a new report
  await go('#/report/booktax?range=custom&from=2026-01-01&to=2026-12-10');
  const [d] = await Promise.all([pg.waitForEvent('download'), pg.click('[data-x=xlsx]')]);
  const f = path.join(dl, d.suggestedFilename()); await d.saveAs(f);
  ok(fs.statSync(f).size > 1000, 'Excel export of Book-to-Tax', d.suggestedFilename());

  // 7. Schedule L line chosen on the Tax lines screen is used by Schedule L; income tax lines are kept
  await go('#/taxlines');
  const sav = await pg.evaluate(() => OB.ui.book.accounts.find((a) => a.name === 'Savings').id);
  await pg.selectOption(`[data-testid=taxlines-schl] select[data-tl="${sav}"]`, 'L:invest');
  const pl = await pg.evaluate(() => OB.ui.book.accounts.find((a) => a.name === 'Rent & Lease').id);
  await pg.selectOption(`select[data-tl="${pl}"]`, 'S11');
  await pg.click('#tl button[type=submit]'); await pg.waitForTimeout(500);
  const tl = await pg.evaluate(() => OB.ui.book.company.taxLines);
  ok(tl[sav] === 'L:invest' && tl[pl] === 'S11', 'Tax lines saves the Schedule L line with the income tax lines', JSON.stringify(tl));
  await go('#/report/schl?asOf=2026-12-10');
  const inv = await pg.locator('[data-testid=schl] tr', { hasText: 'Savings' }).first().innerText();
  ok(!/\(auto\)/.test(inv) && await pg.locator('article.report .check-line.bad').count() === 0, 'Schedule L uses the chosen line and still balances', inv);

  ok(!errs.length, 'no page errors', errs.slice(0, 3).join(' | '));
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
