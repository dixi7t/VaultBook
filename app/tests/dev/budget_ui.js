/* Budgets and Budget vs. Actuals in the browser (1.93.0), on the demo company.
   Usage: node app/tests/dev/budget_ui.js [/path/to/app/index.html] [folder for screenshots] */
const { chromium } = require('playwright'), fs = require('fs'), path = require('path');
const APP = process.argv[2] || path.join(__dirname, '..', '..', 'index.html'), SHOTS = process.argv[3];
let fail = 0, n = 0; const ok = (v, m, i) => { n++; if (!v) fail++; console.log((v ? '  ok   ' : '  FAIL ') + m + (v ? '' : '  -> ' + JSON.stringify(i))); };
(async () => {
  const br = await chromium.launch(), cx = await br.newContext({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: SHOTS ? 2 : 1, acceptDownloads: true }), pg = await cx.newPage(), errs = [];
  pg.setDefaultTimeout(6000);
  pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  const ev = (f, a) => pg.evaluate(f, a), wait = (ms) => pg.waitForTimeout(ms), shot = async (name) => { if (SHOTS) { await wait(250); await pg.screenshot({ path: path.join(SHOTS, name + '.png') }); } };
  await pg.goto('file://' + path.resolve(APP)); await pg.waitForSelector('#newco');
  const id = await ev(async () => {
    const b = await OB.Book.create(new OB.MemoryAdapter(), OB.demo.companyOptions()); await OB.demo.populate(b, { today: '2026-12-31' });
    window.__b = b; OB.ui.book = b; OB.ui.setPeriod({ from: '2026-01-01', to: '2026-12-31' }); return b.activeBudgets().find((x) => !x.classId).id;
  });
  const go = async (h) => { await ev((x) => { OB.ui.dirty = false; location.hash = x; }, h); await wait(250); await ev(() => OB.ui.render()); await wait(150); };
  const cell = (acc, c) => pg.locator(`tr[data-row="${acc}"] .bd-in[data-c="${c}"]`), A = (name) => ev((x) => __b.accounts.find((a) => a.name === x).id, name);
  const mode = (m) => pg.click(`[data-bd-mode=${m}]`), sub = (t, c) => pg.locator(`[data-sub=${t}] [data-c="${c}"]`).innerText(), net = (c) => pg.locator(`[data-net] [data-c="${c}"]`).innerText();
  const dl = async (f) => { const [d] = await Promise.all([pg.waitForEvent('download'), f()]); return fs.readFileSync(await d.path(), 'utf8'); };

  /* ---- entry ---- */
  const mine = await ev(async () => (await __b.saveBudget({ name: 'My plan', fyStart: '2026-01-01', amounts: {} })).id);
  const [sales, cogs, rent, ads, ins, car, svc] = await Promise.all(['Sales', 'Cost of Goods Sold', 'Rent & Lease', 'Advertising & Marketing', 'Insurance', 'Car & Truck', 'Services'].map(A));
  await go('#/budget/' + mine); await mode('quarters');
  await cell(sales, 0).fill('10000'); await cell(sales, 0).press('Enter'); ok(await sub('income', 0) === '10,000.00', 'Quarter entry keeps the quarter total', await sub('income', 0));
  await mode('months'); ok(await cell(sales, 0).inputValue() === '3,333.33', 'and splits it over 3 months', await cell(sales, 0).inputValue());
  await mode('single'); await pg.selectOption('#bd-month', '6'); await cell(cogs, 0).fill('1,500'); await cell(cogs, 0).press('Tab'); ok(await sub('cogs', 1) === '1,500.00', 'Single month entry changes that month only');
  await mode('half'); await pg.click('[data-bd-half="1"]'); await cell(rent, 0).fill('600'); await cell(rent, 0).press('Tab');
  await mode('year'); await cell(ads, 0).fill('1200'); await cell(ads, 0).press('Tab');
  await pg.click('[data-bd-split=q]'); for (const [i, v] of [10, 20, 30, 40].entries()) await pg.fill(`[data-pct="${i}"]`, String(v));
  await cell(ins, 0).fill('1000'); await cell(ins, 0).press('Tab'); ok(/^400\.00$/.test(await pg.locator(`tr[data-row="${ins}"] td[data-c="4"]`).innerText()), 'Full year by quarter % puts 40% in Q4');
  await pg.fill('[data-pct="0"]', '11'); ok(await cell(ins, 0).isDisabled(), 'A split that is not 100% blocks entry'); await pg.fill('[data-pct="0"]', '10'); ok(!(await cell(ins, 0).isDisabled()), 'and 100% opens it again');
  await shot('1-budget-entry-full-year');
  ok(await net(0) === '5,700.00', 'Net income = 10,000 - 1,500 - 600 - 1,200 - 1,000', await net(0));
  await mode('months'); await cell(car, 0).fill('abc'); await cell(car, 0).press('Tab'); ok(await cell(car, 0).evaluate((x) => x.classList.contains('invalid')), 'Text that is not an amount is marked');
  await pg.click('#bd-save'); await wait(200); ok(await ev((x) => !Object.keys(__b.budgets.find((y) => y.id === x).amounts).length, mine), 'and blocks Save');
  await cell(car, 0).fill('100'); await cell(car, 0).press('Tab');
  await pg.click('#bd-copym'); await pg.fill('#bt-pct', '10'); await pg.check('#bt-comp'); await pg.uncheck('#bt-round'); await pg.selectOption('#bt-scope', 'expense'); await pg.click('.modal-actions .primary'); ok(await cell(car, 2).inputValue() === '121.00', 'Copy month, growing 10% each month', await cell(car, 2).inputValue());
  await pg.click('#bd-undo'); ok(await cell(car, 2).inputValue() === '', 'Undo takes it back');
  await pg.click('#bd-tools'); await pg.fill('#adj-pct', '-50'); await pg.selectOption('#bt-scope', 'expense'); await pg.selectOption('#bt-to', '0'); await pg.click('.modal-actions .primary'); ok(await cell(car, 0).inputValue() === '50.00' && await cell(sales, 0).inputValue() === '3,333.33', 'Adjust changes only the chosen section and months');
  await pg.click('#bd-csv'); const tpl = await dl(() => pg.click('[data-csv=template]')); ok(tpl.split('\n').length > 25 && /Account No\.,Account,Section,Jan/.test(tpl), 'CSV template lists the accounts');
  await pg.click('#bd-csv'); await pg.click('[data-csv=import]'); await pg.setInputFiles('#bi-file', { name: 'b.csv', mimeType: 'text/csv', buffer: Buffer.from(tpl.replace(/Services,Income,/, 'Services,Income,777')) }); await pg.waitForFunction(() => /1 account/.test(document.querySelector('#bi-res').textContent)); await pg.click('.modal-actions .primary'); ok(await cell(svc, 0).inputValue() === '777.00', 'CSV import fills the named cells only');
  await cell(car, 1).fill('25'); await pg.keyboard.press('Control+s'); await wait(400);
  ok(await ev(([x, c, s]) => { const m = __b.budgets.find((y) => y.id === x).amounts; return m[c][1] === 2500 && m[s][0] === 77700; }, [mine, car, svc]) && !(await ev(() => OB.ui.dirty)), 'Ctrl+S saves everything, including the box being typed in');
  await cell(car, 1).fill('30'); await wait(60); ok(await ev(() => OB.ui.dirty), 'Typing marks the budget unsaved');
  await go('#/budget/' + id); await mode('months'); await shot('2-budget-entry-months');

  /* ---- moving between the boxes by keyboard (1.93.1) ---- */
  const press = async (...ks) => { for (const k of ks) await pg.keyboard.press(k); }, rows = await pg.locator('.bd-grid tr[data-row]').evaluateAll((x) => x.map((r) => r.dataset.row));
  const at = () => ev(() => { const a = document.activeElement, r = a.closest('tr[data-row]'); return r && a.classList.contains('bd-in') ? r.dataset.row + ':' + a.dataset.c : a.tagName; });
  const is = async (r, c, m) => { const v = await at(); ok(v === rows[r] + ':' + c, m, [v, rows[r] + ':' + c]); };
  await ev(() => { document.activeElement.blur(); document.getElementById('main').focus(); });
  await press('ArrowDown'); await is(0, 0, 'An arrow key goes into the first box when no box is selected');
  ok(!(await pg.locator('.bd-grid .kb-row').count()), 'Heading and total rows do not take the yellow row cursor');
  await press('ArrowRight', 'ArrowRight'); await is(0, 2, 'Right arrow moves one month on');
  await press('ArrowDown'); await is(1, 2, 'Down arrow moves to the next account'); await press('ArrowLeft'); await is(1, 1, 'Left arrow moves one month back');
  await press('ArrowUp'); await is(0, 1, 'Up arrow moves to the account above'); await press('ArrowUp'); await is(0, 1, 'and stays on the first account');
  const nInc = await pg.locator('tr[data-type=income]').count(); for (let i = 0; i < nInc; i++) await press('ArrowDown'); await is(nInc, 1, 'Down arrow passes total and heading rows');
  await press('ArrowUp', 'ArrowRight'); await pg.keyboard.type('1234'); await press('ArrowRight'); await is(nInc - 1, 3, 'Right arrow leaves a box after typing');
  ok(await cell(rows[nInc - 1], 2).inputValue() === '1,234.00', 'and keeps the amount typed', await cell(rows[nInc - 1], 2).inputValue());
  await pg.keyboard.type('56'); await press('ArrowLeft'); await is(nInc - 1, 3, 'Left arrow still moves inside an amount being typed'); await pg.keyboard.type('7'); await press('ArrowDown');
  ok(await cell(rows[nInc - 1], 3).inputValue() === '576.00', 'so it can be corrected', await cell(rows[nInc - 1], 3).inputValue());
  await press('Enter'); await is(nInc + 1, 3, 'Enter goes down'); await press('Shift+Enter'); await is(nInc, 3, 'Shift+Enter goes up'); await press('Tab'); await is(nInc, 4, 'Tab goes right');
  const seen = () => ev(() => { const a = document.activeElement, r = a.getBoundingClientRect(); return [[r.left + 3, r.top + 3], [r.right - 3, r.bottom - 3]].every(([x, y]) => document.elementFromPoint(x, y) === a); });
  for (let i = 0; i < 12; i++) await press('ArrowRight'); await is(nInc, 12, 'Right arrow stops at the Total box'); ok(await seen(), 'which is scrolled into view');
  for (let i = 0; i < 12; i++) await press('ArrowLeft'); await is(nInc, 0, 'Left arrow comes back to January'); ok(await seen(), 'and January is not hidden under the account names');
  for (let i = 0; i < rows.length; i++) await press('ArrowDown'); await is(rows.length - 1, 0, 'Down arrow reaches the last account'); ok(await seen(), 'in view');
  for (let i = 0; i < rows.length; i++) await press('ArrowUp'); await is(0, 0, 'Up arrow returns to the first'); ok(await seen(), 'and it is not hidden under the headings');
  for (const [m, last] of [['quarters', 3], ['single', 0], ['half', 0], ['year', 0]]) {
    await mode(m); await press('ArrowDown'); await is(0, 0, 'Down arrow goes from the "' + m + '" button into the boxes');
    for (let i = 0; i <= last; i++) await press('ArrowRight'); await press('ArrowDown'); await is(1, last, 'and arrows move between boxes there');
  }
  await mode('months');

  /* ---- report ---- */
  await go('#/report/bva?budget=' + id);
  ok(await pg.locator('.bva-charts figure').count() === 3 && await pg.locator('.bva-tile').count() === 6, 'Report opens on the summary with 3 charts'); await shot('3-summary');
  const want = { month: 1, q1: 3, q2: 3, q3: 3, q4: 3, h1: 6, h2: 6, six: 6, full: 12, ytd: 12 }, grand = async () => (await pg.locator('tr.r-grand td.num').allInnerTexts()).map((x) => x.trim());
  const cents = (t) => Math.round(parseFloat(t.replace(/[$,+]/g, '')) * 100), sums = {};
  await pg.click('[data-bva-view=detail]'); await wait(200);
  for (const k of Object.keys(want)) {
    await pg.click(`[data-bva-period=${k}]`); await wait(150);
    const g = (await grand()).map(cents), d = await ev(() => ({ f: document.querySelector('#st-from').value, t: document.querySelector('#st-to').value, on: document.querySelector('[data-bva-period][aria-checked=true]').dataset.bvaPeriod }));
    const book = await ev(([f, t]) => OB.reports.netIncome(__b, __b.company.basis, f, t), [d.f, d.t]), ms = +d.t.slice(5, 7) - +d.f.slice(5, 7) + 1; sums[k] = g;
    ok(d.on === k && ms === want[k] && g[1] === book && g[2] === g[1] - g[0], `${k}: ${d.f} to ${d.t}, net income ties to the books`, { d, g, book });
  }
  ok(sums.q1[1] + sums.q2[1] + sums.q3[1] + sums.q4[1] === sums.full[1] && sums.h1[0] + sums.h2[0] === sums.full[0], 'Quarters and halves add up to the year');
  await pg.click('[data-bva-period=custom]'); await wait(150); await pg.selectOption('[data-bva-m=from]', '2'); await wait(150); await pg.selectOption('[data-bva-m=to]', '4'); await wait(150); ok(await pg.inputValue('#st-from') === '2026-03-01' && await pg.inputValue('#st-to') === '2026-05-31', 'Custom months');
  await pg.click('[data-bva-period=q2]'); await wait(200); await shot('4-every-account');
  const tone = await ev(() => { const o = []; document.querySelectorAll('tr.r-acc').forEach((tr) => { const c = [...tr.querySelectorAll('td.num')], num = (x) => parseFloat(x.textContent.replace(/[$,+]/g, '')) || 0; o.push([tr.closest('tbody').querySelector('.r-hdr .lbl').textContent.replace(/[⌄›]/, '').trim(), num(c[0]), num(c[1]), c[2].className]); }); return o; });
  ok(tone.length > 15 && tone.every(([s, bu, ac, c]) => { const up = (ac - bu) * (/Income/.test(s) ? 1 : -1); return up > 0 ? /c-good/.test(c) : up < 0 ? /c-bad/.test(c) : !/c-(good|bad)/.test(c); }), 'Green and red follow income or cost', tone);
  const ink = await ev(() => ['c-good', 'c-bad'].map((c) => getComputedStyle(document.querySelector('tr.r-acc td.' + c)).color)); const rgb = ink.map((x) => x.match(/\d+/g).map(Number)); ok(rgb[0][1] > rgb[0][0] + 40 && rgb[1][0] > rgb[1][1] + 40, 'and the colours really show', ink);
  await pg.fill('#bva-lim', '5000'); await pg.press('#bva-lim', 'Tab'); await wait(150); await pg.selectOption('#bva-limu', '$'); await wait(150);
  ok(await ev(() => [...document.querySelectorAll('tr.r-acc')].every((tr) => { const c = [...tr.querySelectorAll('td.num')], d = Math.abs(parseFloat(c[2].textContent.replace(/[$,+]/g, '')) || 0); return (d >= 5000) === !!c[4].textContent.trim(); })), 'The flag follows a $ limit');
  await pg.click('#st-export'); const csv = await dl(() => pg.click('[data-x=csv]')); ok(/Budget,Actual,Difference \$,Difference %,Flag/.test(csv) && /favorable/i.test(csv), 'CSV export has the same columns', csv.slice(0, 400));
  await pg.click('[data-bva-period=full]'); await wait(150); await pg.click('[data-bva-view=monthly]'); await wait(250); ok(await pg.locator('table.sb-table thead th.num').count() === 13, 'Monthly breakdown: 12 months and a total'); await shot('5-monthly');
  await pg.selectOption('#bva-line', 'n:net'); await wait(200); const line = await grand(); ok(await pg.locator('tr.r-acc').count() === 12 && cents(line[1]) === sums.full[1] && await pg.locator('.bva-charts.one').count() === 1, 'One line by month, with its chart', line); await shot('6-one-line');
  const href = await pg.locator('tr.r-acc td.num a').first().getAttribute('href'); ok(/from=2026-01-01/.test(href) && /to=2026-01-31/.test(href), 'A month opens its own transactions', href);
  await pg.hover('.bva-charts .hit >> nth=3'); ok(await pg.locator('.bva-tip').isVisible(), 'Chart shows the figures on hover');
  await pg.selectOption('#st-by', 'quarter'); await wait(200); ok(await pg.locator('table.sb-table thead tr.grp th').count() === 6 && await pg.locator('[data-bva-view=detail][aria-checked=true]').count() === 1, 'Show Columns still works on the full table');
  const cls = await ev(() => __b.activeBudgets().find((x) => x.classId)); await pg.selectOption('#st-budget', cls.id); await wait(250); ok(await pg.inputValue('#st-class') === cls.classId, 'Choosing a class budget also limits Actual to that class');
  await go('#/report/bva?budget=' + id + '&range=custom&from=2025-01-01&to=2025-12-31'); ok(/outside this period/.test(await pg.innerText('.bva-note')), 'A period without a budget says so');
  await pg.click('.bva-note button'); await wait(200); ok(await pg.inputValue('#st-from') === '2026-01-01', 'and offers the budget year');
  await pg.setViewportSize({ width: 390, height: 844 }); await go('#/report/bva?budget=' + id); ok(await ev(() => document.documentElement.scrollWidth <= 390), 'Fits a phone'); await shot('x-phone-report'); await go('#/budget/' + id); ok(await ev(() => document.documentElement.scrollWidth <= 390), 'Budget entry fits a phone'); await shot('x-phone-entry');
  if (SHOTS) { await pg.setViewportSize({ width: 1500, height: 950 }); await ev(() => document.documentElement.setAttribute('data-theme', 'dark')); await go('#/report/bva?budget=' + id); await shot('x-dark'); }
  ok(!errs.length, 'No page errors', errs);
  await br.close(); console.log(`\n${n - fail} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
