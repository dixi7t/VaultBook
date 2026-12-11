/* VaultBook — demo company (1.71.0): the generated books must balance, tie out on every report, and exercise every
   feature. Loaded by tests/run-node.js and tests/tests.html. */
(function (root) {
  'use strict';
  var OB = root.OB, U = OB.util, R = OB.reports, T = OB.tests = OB.tests || [];
  function test(name, fn) { T.push({ name: name, fn: fn }); }
  function eq(a, b, msg) { if (a !== b) throw new Error((msg || 'Expected equal') + ': expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); }
  function ok(v, msg) { if (!v) throw new Error(msg || 'Assertion failed'); }
  var TODAY = '2026-12-11';
  var cache = {};
  /** One demo book per date, built once (strict: any skipped step fails the test). */
  function demo(today) {
    if (!cache[today]) cache[today] = OB.Book.create(new OB.MemoryAdapter(), OB.demo.companyOptions())
      .then(function (b) { return OB.demo.populate(b, { today: today, strict: true }).then(function (res) { return { b: b, res: res }; }); });
    return cache[today];
  }
  function acc(b, name) { var a = b.accounts.find(function (x) { return x.name === name; }); if (!a) throw new Error('No account ' + name); return a.id; }

  test('DM-01 demo company: every step posts, the books balance and every check passes', function () {
    return demo(TODAY).then(function (x) {
      var b = x.b;
      eq(x.res.warnings.length, 0, 'skipped steps');
      ok(b.transactions.length > 1500, 'about two years of activity (' + b.transactions.length + ')');
      var ci = b.checkIntegrity();
      eq((ci.issues || []).length, 0, 'integrity issues: ' + JSON.stringify(ci.issues));
      ['2025', '2026'].forEach(function (y) {
        var to = y === '2026' ? TODAY : y + '-12-31', rc = R.reconcile(b, { from: y + '-01-01', to: to });
        ok(rc.ok, y + ' report reconciliation: ' + rc.checks.filter(function (c) { return !c.ok; }).map(function (c) { return c.label; }).join('; '));
        ok(R.cashFlow(b, { from: y + '-01-01', to: to }).reconciles, y + ' cash flow ties to the change in cash');
        ok(R.pnl(b, { from: y + '-01-01', to: to }).netIncome > 0, y + ' is profitable');
      });
      var fa = R.fixedAssets(b, { asOf: TODAY }).reconcile;
      eq(fa.difference, 0, 'fixed asset register ties to the ledger'); eq(fa.accumDifference, 0, 'accumulated depreciation ties');
      eq(b.company.closingDate, '2025-12-31', 'last year is closed');
      // cash never goes below zero at a month end, and stock never goes negative
      ['Checking', 'Savings', 'Petty Cash'].forEach(function (n) {
        for (var d = '2025-01-01'; d <= TODAY; d = U.addMonths(d, 1)) ok(b.accountBalance(acc(b, n), U.monthEnd(d)) >= 0, n + ' is negative at ' + U.monthEnd(d));
      });
      for (var m = '2025-01-01'; m <= TODAY; m = U.addMonths(m, 1)) {
        var st = b.inventoryState(U.monthEnd(m));
        Object.keys(st).forEach(function (k) { ok(st[k].qty >= 0, b.itemById[k].name + ' below zero at ' + U.monthEnd(m)); });
      }
    });
  });

  test('DM-02 demo company: every report runs on it', function () {
    return demo(TODAY).then(function (x) {
      var b = x.b, chk = acc(b, 'Checking'), bad = [], empty = [];
      var o = { from: '2026-01-01', to: TODAY, asOf: TODAY, accountId: chk, year: 2026, basis: 'accrual' };
      Object.keys(R).forEach(function (k) {
        if (typeof R[k] !== 'function' || !/^function \(book, opts\)/.test(R[k].toString())) return;
        try { R[k](b, o); } catch (e) { bad.push(k + ': ' + e.message); }
      });
      eq(bad.join(' | '), '', 'reports that failed');
      // reports that would be blank on an empty company have rows here
      var rows = function (r) { return (r.rows || r.groups || r.accounts || []).length; };
      [['aging', R.aging(b, { asOf: TODAY, kind: 'ar' })], ['salesByCustomer', R.salesByCustomer(b, o)], ['salesByItem', R.salesByItem(b, o)], ['salesTaxByAgency', R.salesTaxByAgency(b, o)],
        ['inventoryValuation', R.inventoryValuation(b, o)], ['stockStatus', R.stockStatus(b, o)], ['fixedAssets', R.fixedAssets(b, o)], ['unbilledCosts', R.unbilledCosts(b, o)],
        ['collections', R.collections(b, o)], ['outstandingItems', R.outstandingItems(b, o)], ['recon1099', R.recon1099(b, o)], ['assetRollforward', R.assetRollforward(b, o)]]
        .forEach(function (p) { if (!rows(p[1])) empty.push(p[0]); });
      eq(empty.join(', '), '', 'reports with no rows');
      ok(R.stockStatus(b, o).rows.some(function (r) { return r.order; }), 'an item is due for reorder');
      ok(R.stockStatus(b, o).rows.some(function (r) { return r.onPO > 0; }), 'stock is on order');
      var e = OB.ebitda.compute(b, { from: '2026-01-01', to: TODAY });
      ok(e.ebitda && e.adjustedEbitda !== undefined, 'EBITDA computes');
    });
  });

  test('DM-03 demo company: every feature has data', function () {
    return demo(TODAY).then(function (x) {
      var b = x.b, c = b.company, posted = b.posted(), types = {};
      b.transactions.forEach(function (t) { types[t.type + (t.status === 'posted' ? '' : ':' + t.status)] = 1; });
      ['invoice', 'salesReceipt', 'payment', 'creditMemo', 'customerRefund', 'deposit', 'bill', 'billPayment', 'vendorCredit', 'expense', 'check', 'transfer', 'journal', 'invAdjust',
        'estimate:open', 'estimate:closed', 'salesOrder:open', 'purchaseOrder:open', 'purchaseOrder:closed', 'check:void'].forEach(function (k) { ok(types[k], 'has ' + k); });
      ok(c.useClasses && b.classes.length >= 3, 'classes'); eq(b.activeBudgets().length, 2, 'budgets');
      ok(b.activeBudgets().some(function (x) { return x.classId; }), 'a class budget');
      eq(c.salesTaxes.length, 2, 'two sales tax rates'); eq(b.taxAgencies().length, 3, 'three tax agencies');
      ok(b.contacts.some(function (x) { return x.parentId; }), 'customer jobs'); ok(b.contacts.some(function (x) { return x.taxExempt; }), 'a tax-exempt customer');
      ok(c.priceLevels.length === 1, 'a price level');
      var v1099 = b.contacts.filter(function (x) { return x.is1099; });
      ok(v1099.length >= 4 && v1099.some(function (x) { return !x.taxId; }), '1099 vendors, one missing a TIN');
      ok(b.items.some(function (i) { return i.trackQty; }) && b.items.some(function (i) { return i.type === 'discount'; }), 'inventory and discount items');
      ok(c.fixedAssets.length >= 5 && c.fixedAssets.some(function (a) { return a.disposalId; }), 'fixed assets with a disposal');
      ok(posted.some(function (t) { return t.depreciation; }), 'depreciation posted');
      ok(posted.some(function (t) { return t.writeOffOf; }), 'a bad debt write-off'); ok(posted.some(function (t) { return t.bounceOf; }), 'a bounced payment');
      ok(posted.some(function (t) { return t.financeCharge; }), 'a finance charge'); ok(posted.some(function (t) { return t.reversalOf; }), 'a reversed accrual');
      ok(posted.some(function (t) { return t.sourceId; }), 'documents made from estimates and orders');
      ok(posted.some(function (t) { return (t.lines || []).some(function (l) { return l.billOf; }); }), 'billable costs invoiced');
      ok(posted.some(function (t) { return t.taxParts && t.taxParts.length > 1; }), 'combined sales tax');
      ok(posted.some(function (t) { return /^Payroll/.test(t.memo); }), 'payroll'); ok(c.payroll && c.payroll.accounts, 'payroll settings');
      ok(b.reconciliations.length >= 40, 'monthly reconciliations of checking and the card');
      var st = {}; b.bankLines.forEach(function (l) { st[l.status] = (st[l.status] || 0) + 1; });
      ok(st.review >= 5 && st.excluded >= 1 && st.posted >= 1, 'bank feed lines in each state ' + JSON.stringify(st));
      ok(b.rules.length >= 5 && b.recurring.length >= 3 && b.reports.length >= 3, 'rules, recurring templates and memorized reports');
      var adj = (c.ebitda.adjustments || []).map(function (a) { return a.status; }).sort().join(',');
      eq(adj, 'approved,draft,submitted', 'EBITDA adjustments in each state');
      eq((c.ebitda.scenarios || []).length, 1, 'an EBITDA forecast');
      ok(Object.keys(c.map1099).length >= 2 && Object.keys(c.taxLines).length > 10, '1099 boxes and tax lines mapped');
    });
  });

  test('DM-04 demo company: same books every time, and early-year and mid-year dates work', function () {
    return Promise.all([demo('2027-01-06'), demo('2026-07-01')]).then(function (xs) {
      xs.forEach(function (x) {
        eq(x.res.warnings.length, 0, 'skipped steps');
        eq((x.b.checkIntegrity().issues || []).length, 0, 'integrity');
      });
      eq(xs[0].b.company.closingDate, '2026-12-31', 'early January closes the year just ended');
      return OB.Book.create(new OB.MemoryAdapter(), OB.demo.companyOptions()).then(function (b2) {
        return OB.demo.populate(b2, { today: '2026-07-01' }).then(function () {
          var sig = function (b) { return b.posted().map(function (t) { return t.type + t.date + t.total; }).join('|'); };
          eq(U.fnv(sig(b2)), U.fnv(sig(xs[1].b)), 'deterministic');
        });
      });
    });
  });

  test('DM-05 demo company: a backup of it validates', function () {
    return demo(TODAY).then(function (x) {
      var bk = JSON.parse(JSON.stringify(OB.backup.create(x.b))), v = OB.backup.validate(bk);
      ok(v.ok, 'backup validates: ' + (v.errors || []).slice(0, 3).join('; '));
      eq(v.summary.transactions, x.b.transactions.length, 'every transaction is in the backup');
    });
  });
})(typeof window !== 'undefined' ? window : globalThis);
