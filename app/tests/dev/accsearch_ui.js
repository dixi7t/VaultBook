/* VaultBook — Chart of accounts search (1.90.0), on the demo company (developer test).
 * Run: node app/tests/dev/accsearch_ui.js "$PWD/app/index.html" [screenshot folder]   (needs the Node "playwright" package)
 * Keys are typed one by one with pauses, because the fault this covers was the box losing the cursor mid-word. */
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path');
const APP = process.argv[2], SHOTS = process.argv[3];
if (!APP) { console.error('usage: node accsearch_ui.js /abs/path/app/index.html [screenshot folder]'); process.exit(2); }
let pass = 0, fail = 0;
const ok = (c, name, info) => { if (c) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + ' — ' + JSON.stringify(info)); } };
(async () => {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'acs-')), { viewport: { width: 1400, height: 850 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const pg = ctx.pages()[0], errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  await pg.goto('file://' + path.resolve(APP)); await pg.click('#load-demo');
  await pg.waitForFunction('OB.ui.book && OB.ui.book.transactions.length > 1000', null, { timeout: 240000 }); await pg.waitForTimeout(1500);
  const go = async (h) => { await pg.evaluate((x) => { location.hash = x; }, h); await pg.waitForTimeout(900); };
  const type = async (s) => { await pg.keyboard.type(s, { delay: 90 }); await pg.waitForTimeout(450); };
  const st = () => pg.evaluate(() => { const q = document.querySelector('#acc-q'), vis = [...document.querySelectorAll('#main tr[data-acc]')].filter((t) => t.offsetParent);
    return { val: q && q.value, focus: document.activeElement.id, names: vis.map((t) => t.querySelector('td:nth-child(2) a').textContent), count: (document.querySelector('#acc-count') || {}).textContent, none: (document.querySelector('#acc-none') || {}).textContent, hash: location.hash, cur: ((document.querySelector('#main tr.kb-row a') || {}).textContent) }; });
  const search = async (s) => { await pg.fill('#acc-q', ''); await pg.click('#acc-q'); await type(s); return st(); };
  await go('#/accounts');
  const all = await st(); ok(all.names.length > 40 && all.count === all.names.length + ' accounts', 'AS-01 the list opens in full with its count', all.count);
  await pg.keyboard.press('/'); ok((await st()).focus === 'acc-q', 'AS-02 / goes to the search box');
  await type('rent'); await type(' lea');
  let s = await st(); ok(s.val === 'rent lea' && s.focus === 'acc-q', 'AS-03 the cursor stays in the box and no letter is lost', s);
  ok(s.names.length === 1 && s.names[0] === 'Rent & Lease' && s.count === '1 of ' + all.names.length + ' accounts', 'AS-04 only the matching account is listed', s);
  if (SHOTS) await pg.screenshot({ path: path.join(SHOTS, 'account-search-one.png') });
  s = await search('rent'); ok(s.names.includes('Rent & Lease') && !s.names.includes('Undeposited Funds'), 'AS-05 "rent" does not list every Current Asset', s.names);
  s = await search('6400'); ok(s.names.length === 1 && s.names[0] === 'Rent & Lease', 'AS-06 by number', s.names);
  s = await search('fixed'); ok(s.names.includes('Vehicles') && s.names.includes('Furniture and Equipment'), 'AS-07 by type', s.names);
  s = await search('salaries payroll'); ok(s.names.length === 1 && s.names[0] === 'Wages & Salaries', 'AS-08 words in any order, with the parent account name', s.names);
  ok(await pg.isVisible('tr[data-acc]:not([hidden]) .acc-under'), 'AS-09 a found sub-account says what it is under');
  s = await search('payroll'); if (SHOTS) await pg.screenshot({ path: path.join(SHOTS, 'account-search.png') });
  const first = s.cur; ok(first === s.names[0], 'AS-10 the first match is highlighted', s);
  await pg.keyboard.press('ArrowDown'); s = await st(); ok(s.cur === s.names[1] && s.focus === 'acc-q', 'AS-11 Down moves the highlight, the cursor stays in the box', s);
  const want = s.cur; await pg.keyboard.press('Enter'); await pg.waitForTimeout(900);
  ok(/^#\/register\//.test((await st()).hash) && (await pg.textContent('#main h1')).includes(want), 'AS-12 Enter opens the highlighted account', want);
  await pg.goBack(); await pg.waitForTimeout(900); s = await st(); ok(s.val === 'payroll' && s.names.length < all.names.length, 'AS-13 Back returns to the same search', s);
  await pg.click('tr[data-acc]:not([hidden]) [data-edit]'); await pg.waitForSelector('#f-name'); await pg.click('.modal-actions .primary'); await pg.waitForTimeout(900);
  s = await st(); ok(s.val === 'payroll' && s.names.length < all.names.length, 'AS-14 editing an account keeps the search', s);
  await pg.click('#acc-q'); await pg.keyboard.press('Escape'); s = await st(); ok(s.val === '' && s.names.length === all.names.length && s.hash === '#/accounts', 'AS-15 Esc clears the search and stays on the page', s);
  s = await search('<b>zz'); ok(s.names.length === 0 && s.none.includes('No account matches “<b>zz”.'), 'AS-16 nothing found says so, as plain text', s);
  await pg.click('#acc-clear'); s = await st(); ok(s.names.length === all.names.length && s.focus === 'acc-q', 'AS-17 Clear search brings the list back', s);
  await pg.evaluate(() => OB.ui.book.saveAccount({ type: 'expense', name: 'Zebra Old Ledger', number: '', active: true }).then((a) => OB.ui.book.saveAccount(Object.assign({}, a, { active: false })))); await go('#/gateway'); await go('#/accounts');
  s = await search('zebra'); ok(s.names.length === 0 && /1 inactive account does/.test(s.none), 'AS-18 an inactive match is offered', s);
  await pg.click('#acc-off'); await pg.waitForTimeout(900); s = await st(); ok(s.names.join() === 'Zebra Old Ledger' && s.val === 'zebra', 'AS-19 Show inactive keeps the search', s);
  for (const kind of ['customers', 'vendors']) {
    await go('#/' + kind); await pg.click('#c-q'); await type('al'); await type('p');
    const c = await pg.evaluate(() => [document.querySelector('#c-q').value, document.activeElement.id]); ok(c.join() === 'alp,c-q', 'AS-20 ' + kind + ': the search box keeps the cursor', c);
  }
  await pg.setViewportSize({ width: 390, height: 800 }); await go('#/accounts'); s = await search('rent');
  ok(s.names.includes('Rent & Lease') && s.focus === 'acc-q', 'AS-21 works at phone width', s);
  ok(!errs.length, 'AS-22 no script errors', errs);
  console.log(pass + ' passed, ' + fail + ' failed'); await ctx.close(); process.exit(fail ? 1 : 0);
})();
