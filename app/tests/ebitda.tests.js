/* VaultBook — EBITDA engine tests (EB-xx). Loaded by run-node.js and tests.html; shares OB.tests. */
(function (root) {
  'use strict';
  var OB = root.OB, T = OB.tests, E = OB.ebitda;
  function test(name, fn) { T.push({ name: name, fn: fn }); }
  function eq(a, b, msg) { if (a !== b) throw new Error((msg || 'Expected equal') + ': expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); }
  function ok(v, msg) { if (!v) throw new Error(msg || 'Assertion failed'); }
  function acc(b, name) { var a = b.accounts.find(function (x) { return x.name === name; }); if (!a) throw new Error('No account ' + name); return a.id; }
  function rejects(p, re) { return p.then(function () { throw new Error('Expected a rejection matching ' + re); }, function (e) { if (!re.test(e.message)) throw new Error('Wrong error: ' + e.message); }); }
  function check(r, code) { return r.checks.find(function (c) { return c.code === code; }); }
  function warn(r, code) { return r.warnings.filter(function (w) { return w.code === code; }); }

  /* Known answer (2026, accrual):
   *   Jan  invoice Services 10,000.00 (paid in Feb) · rent 2,000.00 · taxes & licenses 150.00
   *   Feb  depreciation 500.00 · interest expense 300.00 · interest earned 100.00
   *   Mar  income tax 1,000.00 · amortization 200.00
   *   Net income = 10,000 − 2,000 − 150 − 500 − 300 + 100 − 1,000 − 200 = 5,950.00
   *   EBITDA     = 5,950 + 300 − 100 + 1,000 + 500 + 200 = 7,850.00   (= revenue 10,000 − rent − taxes & licenses)
   */
  function fixture() {
    var b, cust, ids = {};
    return OB.Book.create(new OB.MemoryAdapter(), { name: 'EBITDA Co' }).then(function (x) { b = x; return b.saveContact({ kind: 'customer', name: 'ACME' }); })
      .then(function (c) { cust = c; return b.saveAccount({ number: '9000', name: 'Income Tax Expense', type: 'oe' }); })
      .then(function (a) { ids.tax = a.id; return b.saveAccount({ number: '8200', name: 'Amortization Expense', type: 'oe' }); })
      .then(function (a) { ids.amort = a.id; return b.saveAccount({ number: '1700', name: 'Intangible Assets', type: 'oa' }); })
      .then(function (a) {
        ids.intang = a.id; var ck = acc(b, 'Checking');
        return b.saveTransactions([
          { type: 'invoice', date: '2026-01-15', number: 'INV-1', contactId: cust.id, lines: [{ accountId: acc(b, 'Services'), amount: '10000' }] },
          { type: 'expense', date: '2026-01-20', accountId: ck, lines: [{ accountId: acc(b, 'Rent & Lease'), amount: '2000' }, { accountId: acc(b, 'Taxes & Licenses'), amount: '150' }] },
          { type: 'journal', date: '2026-02-28', jlines: [{ accountId: acc(b, 'Depreciation'), debit: '500' }, { accountId: acc(b, 'Accumulated Depreciation'), credit: '500' }] },
          { type: 'expense', date: '2026-02-28', accountId: ck, lines: [{ accountId: acc(b, 'Interest Expense'), amount: '300' }] },
          { type: 'deposit', date: '2026-02-28', accountId: ck, lines: [{ accountId: acc(b, 'Interest Earned'), amount: '100' }] },
          { type: 'journal', date: '2026-03-31', jlines: [{ accountId: ids.tax, debit: '1000' }, { accountId: ck, credit: '1000' }] },
          { type: 'journal', date: '2026-03-31', jlines: [{ accountId: ids.amort, debit: '200' }, { accountId: ids.intang, credit: '200' }] }]);
      })
      .then(function (ts) {
        ids.inv = ts[0].id;
        return b.saveTransaction({ type: 'payment', date: '2026-02-10', contactId: cust.id, accountId: acc(b, 'Checking'), amount: '10000', applications: [{ txnId: ids.inv, amount: '10000' }] });
      })
      .then(function () { return { b: b, ids: ids }; });
  }
  function fullMapping(f) {
    var b = f.b, m = {};
    m[acc(b, 'Interest Expense')] = 'interestExpense'; m[acc(b, 'Interest Earned')] = 'interestIncome';
    m[f.ids.tax] = 'incomeTax'; m[acc(b, 'Depreciation')] = 'depreciation'; m[f.ids.amort] = 'amortization';
    return m;
  }
  var Q1 = { from: '2026-01-01', to: '2026-03-31' };

  test('EB-01 suggestions: interest, depreciation, income tax, amortization found; Taxes & Licenses never suggested as income tax', function () {
    return fixture().then(function (f) {
      var by = {}; E.suggest(f.b).forEach(function (s) { by[s.label] = s; });
      eq(by['8100 Interest Expense'].role, 'interestExpense'); eq(by['7000 Interest Earned'].role, 'interestIncome');
      eq(by['8000 Depreciation'].role, 'depreciation'); eq(by['9000 Income Tax Expense'].role, 'incomeTax'); eq(by['8200 Amortization Expense'].role, 'amortization');
      eq(by['6500 Taxes & Licenses'].role, '', 'taxes & licenses is operating');
      ok(by['6500 Taxes & Licenses'].warnings.some(function (w) { return /operating expenses/.test(w); }));
      eq(by['6400 Rent & Lease'].role, '');
      eq(E.settings(f.b).version, 0, 'suggesting saves nothing');
      eq(f.b.company.ebitda, undefined);
    });
  });

  test('EB-02 suggestions: fixed asset expense account is depreciation; debt issuance amortization is interest; mixed interest/fees warned', function () {
    var b;
    return OB.Book.create(new OB.MemoryAdapter(), { name: 'S Co' }).then(function (x) { b = x; return b.saveAccount({ number: '6810', name: 'Equipment write-down', type: 'expense' }); })
      .then(function (a) { b.company.fixedAssets = [{ id: 'fa1', name: 'Truck', expenseAccountId: a.id }]; return b.saveAccount({ number: '8150', name: 'Amortization of loan costs', type: 'oe' }); })
      .then(function () { return b.saveAccount({ number: '8160', name: 'Interest and bank fees', type: 'oe' }); })
      .then(function () {
        var by = {}; E.suggest(b).forEach(function (s) { by[s.label] = s; });
        eq(by['6810 Equipment write-down'].role, 'depreciation'); ok(/Fixed Asset Register/.test(by['6810 Equipment write-down'].reasons[0]));
        eq(by['8150 Amortization of loan costs'].role, 'interestExpense'); ok(by['8150 Amortization of loan costs'].warnings.some(function (w) { return /835-30-45-3/.test(w); }));
        ok(by['8160 Interest and bank fees'].warnings.some(function (w) { return /mix interest with fees/.test(w); }));
      });
  });

  test('EB-03 unconfirmed mapping: EBITDA equals net income and the report is blocked', function () {
    return fixture().then(function (f) {
      var r = E.compute(f.b, Q1);
      eq(r.netIncome[0], 595000); eq(r.ebitda[0], 595000); eq(r.mappingVersion, 0);
      ok(warn(r, 'EB-MAP').length === 1 && warn(r, 'EB-MAP')[0].level === 'block'); eq(r.ok, false);
    });
  });

  test('EB-04 standard EBITDA known answer, reconciliation lines, margin and checks EB-C01..C03', function () {
    return fixture().then(function (f) {
      return f.b.saveEbitdaMapping({ mapping: fullMapping(f) }).then(function (s) {
        eq(s.version, 1);
        var r = E.compute(f.b, Q1), L = {}; r.lines.forEach(function (l) { L[l.role] = l.values[0]; });
        eq(r.netIncome[0], 595000, 'net income');
        eq(L.interestExpense, 30000); eq(L.interestIncome, -10000); eq(L.incomeTax, 100000); eq(L.depreciation, 50000); eq(L.amortization, 20000);
        eq(r.ebitda[0], 785000, 'EBITDA'); eq(r.revenue[0], 1000000); eq(r.margin[0], 78.5);
        eq(r.netIncome[0], OB.reports.pnl(f.b, { from: Q1.from, to: Q1.to }).netIncome[0], 'same as the P&L');
        ok(check(r, 'EB-C01').ok && check(r, 'EB-C02').ok && check(r, 'EB-C03').ok, 'checks pass');
        eq(r.netIncomeLabel, 'Net income (accrual basis)'); eq(r.gaapBasis, true);
        eq(warn(r, 'EB-MAP').length, 0);
      });
    });
  });

  test('EB-05 monthly and quarterly columns tie to the total', function () {
    return fixture().then(function (f) {
      return f.b.saveEbitdaMapping({ mapping: fullMapping(f) }).then(function () {
        var m = E.compute(f.b, { from: Q1.from, to: Q1.to, columns: 'month' });
        eq(m.columns.length, 4, '3 months + total');
        eq(m.ebitda[0], 785000, 'Jan: 10,000 − 2,000 − 150'); eq(m.ebitda[1], 0, 'Feb: D&A and interest only'); eq(m.ebitda[2], 0, 'Mar: tax and amortization only');
        eq(m.netIncome[1], -70000); eq(m.netIncome[2], -120000);
        eq(m.ebitda[3], m.ebitda[0] + m.ebitda[1] + m.ebitda[2]);
        eq(m.margin[1], null, 'no revenue in Feb: n/m');
        var q = E.compute(f.b, { from: '2026-01-01', to: '2026-06-30', columns: 'quarter' });
        eq(q.ebitda[0], 785000); eq(q.ebitda[1], 0); eq(q.ebitda[2], 785000);
        ok(check(m, 'EB-C02').ok && check(q, 'EB-C02').ok);
      });
    });
  });

  test('EB-06 cash basis: revenue recognised when paid, labelled not US GAAP', function () {
    return fixture().then(function (f) {
      return f.b.saveEbitdaMapping({ mapping: fullMapping(f) }).then(function () {
        var r = E.compute(f.b, { from: Q1.from, to: Q1.to, columns: 'month', basis: 'cash' });
        eq(r.basis, 'cash'); eq(r.gaapBasis, false); eq(r.netIncomeLabel, 'Net income (cash basis, not US GAAP)');
        eq(r.revenue[0], 0, 'invoice not paid in Jan'); eq(r.revenue[1], 1000000, 'paid in Feb');
        eq(r.ebitda[3], 785000, 'quarter total same as accrual here');
        eq(warn(r, 'EB-C10').length, 1);
      });
    });
  });

  test('EB-07 interest income setting: ignore keeps it inside EBITDA and says so', function () {
    return fixture().then(function (f) {
      return f.b.saveEbitdaMapping({ mapping: fullMapping(f), interestIncome: 'ignore' }).then(function () {
        var r = E.compute(f.b, Q1);
        eq(r.ebitda[0], 795000, '7,850 + 100 interest income kept'); eq(r.lines[1].excluded, true);
        eq(warn(r, 'EB-INTINC').length, 1); ok(check(r, 'EB-C02').ok);
      });
    });
  });

  test('EB-08 mapping validation: balance sheet accounts and wrong sides refused; nothing saved', function () {
    return fixture().then(function (f) {
      var b = f.b, m1 = {}, m2 = {}, m3 = {};
      m1[acc(b, 'Accumulated Depreciation')] = 'depreciation';
      m2[acc(b, 'Interest Earned')] = 'interestExpense';
      m3[acc(b, 'Rent & Lease')] = 'ebitdar';
      return rejects(b.saveEbitdaMapping({ mapping: m1 }), /not an income or expense account/)
        .then(function () { return rejects(b.saveEbitdaMapping({ mapping: m2 }), /must be an expense/); })
        .then(function () { return rejects(b.saveEbitdaMapping({ mapping: m3 }), /Unknown EBITDA role/); })
        .then(function () { eq(E.settings(b).version, 0); eq(b.company.ebitda, undefined); });
    });
  });

  test('EB-09 mapping changes are audited, versioned and the audit chain stays intact', function () {
    return fixture().then(function (f) {
      var b = f.b, n0 = b.audit.length;
      return b.saveEbitdaMapping({ mapping: fullMapping(f) })
        .then(function () { var m = fullMapping(f); delete m[f.ids.amort]; return b.saveEbitdaMapping({ mapping: m }); })
        .then(function (s) {
          eq(s.version, 2); eq(b.audit.length, n0 + 2);
          var last = b.audit[b.audit.length - 1];
          eq(last.action, 'ebitda-mapping'); ok(/version 2, 4 accounts/.test(last.summary), last.summary);
          eq(last.before.ebitda.version, 1, 'previous mapping kept in the audit entry');
          eq(b.verifyAudit().problems.length, 0);
          var r = E.compute(b, Q1); eq(r.ebitda[0], 765000, 'amortization no longer added back');
        });
    });
  });

  test('EB-10 computing EBITDA never changes transactions (EB-C05); warns on unmapped look-alike accounts and open periods', function () {
    return fixture().then(function (f) {
      var b = f.b, before = JSON.stringify(b.transactions), m = fullMapping(f);
      delete m[f.ids.tax];
      return b.saveEbitdaMapping({ mapping: m }).then(function () {
        var r = E.compute(b, { from: Q1.from, to: Q1.to, columns: 'month' });
        E.compute(b, { from: Q1.from, to: Q1.to, basis: 'cash' });
        eq(JSON.stringify(b.transactions), before, 'transactions unchanged');
        var u = warn(r, 'EB-UNMAPPED'); eq(u.length, 1); eq(u[0].accountId, f.ids.tax);
        eq(warn(r, 'EB-C22').length, 1, 'no closing date set');
      });
    });
  });

  test('EB-11 company.ebitda survives a backup, validation and restore; restored books give the same EBITDA', function () {
    return fixture().then(function (f) {
      return f.b.saveEbitdaMapping({ mapping: fullMapping(f) }).then(function () {
        var file = JSON.parse(JSON.stringify(OB.backup.create(f.b)));
        var v = OB.backup.validate(file);
        ok(v.ok, 'valid backup: ' + (v.errors || []).join('; '));
        eq(v.data.company.ebitda.version, 1); eq(Object.keys(v.data.company.ebitda.mapping).length, 5);
        var d = OB.backup.prepareRestore(v.data, 'copy', 'Restored');
        var b2 = new OB.Book(new OB.MemoryAdapter(), d);
        eq(E.compute(b2, Q1).ebitda[0], E.compute(f.b, Q1).ebitda[0]);
        eq(b2.verifyAudit().problems.length, 0);
      });
    });
  });

  test('EB-12 invalid period refused', function () {
    return fixture().then(function (f) {
      var threw = false; try { E.compute(f.b, { from: '2026-03-31', to: '2026-01-01' }); } catch (e) { threw = /valid period/.test(e.message); }
      ok(threw);
    });
  });
})(typeof window !== 'undefined' ? window : globalThis);
