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

  /* ---------- Phase 2: Adjusted EBITDA (adjustments) ----------
   * withLegal adds a one-time lawsuit expense: Legal & Professional Services 4,000.00 on 2026-03-15.
   * Net income 1,950.00 · EBITDA 3,850.00 · Adjusted EBITDA with the lawsuit added back 7,850.00 (margin 78.5%).
   */
  function withLegal() {
    return fixture().then(function (f) {
      return f.b.saveEbitdaMapping({ mapping: fullMapping(f) }).then(function () {
        return f.b.saveTransaction({ type: 'expense', date: '2026-03-15', number: 'LAW-1', accountId: acc(f.b, 'Checking'), lines: [{ accountId: acc(f.b, 'Legal & Professional Services'), amount: '4000' }] });
      }).then(function (t) { f.legal = t; f.legalLine = { txnId: t.id, i: t.splits.findIndex(function (x) { return x.accountId === acc(f.b, 'Legal & Professional Services'); }) }; return f; });
    });
  }
  function lawsuit(f, extra) {
    return Object.assign({ title: 'Lawsuit settlement — Smith v. EBITDA Co', category: 'litigation', basis: 'linked', links: [f.legalLine], explanation: 'One-time settlement of a customer lawsuit; no similar claims in company history.', recurrence: 'nonrecurring', preparedBy: 'Pat Preparer' }, extra || {});
  }
  function approved(f, extra) {
    var b = f.b, a;
    return b.saveEbitdaAdjustment(lawsuit(f, extra)).then(function (x) { a = x; return b.submitEbitdaAdjustment(a.id); })
      .then(function () { return b.approveEbitdaAdjustment(a.id, { by: 'Riley Reviewer', note: 'Agreed to settlement agreement' }); });
  }

  test('EB-13 a new adjustment is a draft and is NOT included; it shows as pending (EB-C06)', function () {
    return withLegal().then(function (f) {
      return f.b.saveEbitdaAdjustment(lawsuit(f, { status: 'approved', approvedBy: 'Sneaky' })).then(function (a) {
        eq(a.status, 'draft', 'status from input is ignored'); eq(a.approvedBy, undefined); eq(a.amount, 400000); eq(a.links[0].accountId, acc(f.b, 'Legal & Professional Services'));
        var r = E.compute(f.b, Q1);
        eq(r.netIncome[0], 195000); eq(r.ebitda[0], 385000); eq(r.adjustedEbitda[0], 385000, 'draft not included');
        eq(r.adjustments.length, 0); eq(r.pending.length, 1); ok(/not approved/.test(r.pending[0].reason));
        eq(warn(r, 'EB-PENDING').length, 1);
      });
    });
  });

  test('EB-14 submit then approve: Adjusted EBITDA known answer, note letters, margins, checks, audit chain', function () {
    return withLegal().then(function (f) {
      var n0 = f.b.audit.length;
      return approved(f).then(function (a) {
        eq(a.status, 'approved'); eq(a.approvedBy, 'Riley Reviewer'); eq(a.selfApproved, false);
        var r = E.compute(f.b, { from: Q1.from, to: Q1.to, columns: 'month' });
        eq(r.ebitda[3], 385000); eq(r.adjustedEbitda[3], 785000); eq(r.adjustedMargin[3], 78.5); eq(r.margin[3], 38.5);
        eq(r.adjustments[0].values[2], 400000, 'March'); eq(r.adjustments[0].values[0], 0); eq(r.adjustments[0].note, 'A');
        ok(check(r, 'EB-C06').ok && check(r, 'EB-C08').ok && check(r, 'EB-C02A').ok && check(r, 'EB-C02').ok);
        eq(f.b.audit.length, n0 + 3, 'create, submit, approve');
        eq(f.b.audit[f.b.audit.length - 1].action, 'ebitda-adjustment-approve');
        ok(/0 supporting documents/.test(f.b.audit[f.b.audit.length - 1].summary));
        eq(f.b.verifyAudit().problems.length, 0);
      });
    });
  });

  test('EB-15 approval rules: only submitted, approver name required, self-approval recorded and warned', function () {
    return withLegal().then(function (f) {
      var b = f.b, a;
      return b.saveEbitdaAdjustment(lawsuit(f)).then(function (x) { a = x; return rejects(b.approveEbitdaAdjustment(a.id, { by: 'Riley' }), /Only a submitted/); })
        .then(function () { return b.submitEbitdaAdjustment(a.id); })
        .then(function () { return rejects(b.approveEbitdaAdjustment(a.id, { by: ' ' }), /name of the person approving/); })
        .then(function () { return b.approveEbitdaAdjustment(a.id, { by: 'pat preparer' }); })
        .then(function (x) {
          eq(x.selfApproved, true); ok(/same person who prepared it/.test(b.audit[b.audit.length - 1].summary));
          ok(E.reviewAdjustment(b, x).warnings.some(function (w) { return w.code === 'EB-SOD'; }));
        });
    });
  });

  test('EB-16 editing an approved adjustment removes its approval and takes it out of Adjusted EBITDA', function () {
    return withLegal().then(function (f) {
      var b = f.b;
      return approved(f).then(function (a) { return b.saveEbitdaAdjustment(Object.assign(lawsuit(f), { id: a.id, version: a.version, explanation: 'Settlement of a customer lawsuit, see agreement dated 2026-03-10.' })); })
        .then(function (a) {
          eq(a.status, 'draft'); eq(a.approvedBy, undefined); ok(/approval removed/.test(b.audit[b.audit.length - 1].summary));
          eq(b.audit[b.audit.length - 1].before.ebitdaAdjustment.status, 'approved', 'previous version kept in the audit entry');
          eq(E.compute(b, Q1).adjustedEbitda[0], 385000);
          return rejects(b.saveEbitdaAdjustment(Object.assign(lawsuit(f), { id: a.id, version: a.version - 1 })), /changed this adjustment/);
        });
    });
  });

  test('EB-17 double counting refused: mapped (depreciation) lines, the same line twice, and a mapping change after approval', function () {
    return withLegal().then(function (f) {
      var b = f.b, dep = b.transactions.find(function (t) { return t.type === 'journal' && t.splits.some(function (x) { return x.accountId === acc(b, 'Depreciation'); }); });
      var depLine = { txnId: dep.id, i: dep.splits.findIndex(function (x) { return x.accountId === acc(b, 'Depreciation'); }) };
      return rejects(b.saveEbitdaAdjustment(lawsuit(f, { links: [depLine] })), /already added back \(double counting\)/)
        .then(function () { return rejects(b.saveEbitdaAdjustment(lawsuit(f, { links: [f.legalLine, f.legalLine] })), /linked twice/); })
        .then(function () { return approved(f); })
        .then(function () { return rejects(b.saveEbitdaAdjustment(lawsuit(f, { title: 'Second copy' })), /already part of the adjustment/); })
        .then(function () { var m = fullMapping(f); m[acc(b, 'Legal & Professional Services')] = 'interestExpense'; return b.saveEbitdaMapping({ mapping: m }); })
        .then(function () {
          var r = E.compute(b, Q1);
          eq(r.adjustments.length, 0, 'conflicting approved adjustment left out'); eq(r.pending.length, 1); ok(/double counting/.test(r.pending[0].reason));
          eq(r.adjustedEbitda[0], r.ebitda[0]); ok(check(r, 'EB-C08').ok); ok(warn(r, 'EB-C08').length === 1);
        });
    });
  });

  test('EB-18 a voided linked transaction drops the adjustment out with a warning', function () {
    return withLegal().then(function (f) {
      var b = f.b;
      return approved(f).then(function () { return b.voidTransaction(f.legal.id, 'Entered in error'); }).then(function () {
        var r = E.compute(b, Q1);
        eq(r.adjustedEbitda[0], r.ebitda[0]); eq(r.ebitda[0], 785000); eq(r.pending.length, 1); ok(/voided or deleted/.test(r.pending[0].reason));
      });
    });
  });

  test('EB-19 two-year recurrence (S-K 10(e)(1)(ii)(B)): warned normally, blocks approval under the SEC profile; usefulness statement required', function () {
    return withLegal().then(function (f) {
      var b = f.b, second;
      var manual = { title: 'Earlier lawsuit', category: 'litigation', basis: 'manual', date: '2025-01-20', amount: '1500', explanation: 'Settlement of a vendor dispute.', recurrence: 'nonrecurring', preparedBy: 'Pat Preparer' };
      return b.saveEbitdaAdjustment(manual).then(function () { return b.saveEbitdaAdjustment(lawsuit(f)); })
        .then(function (a) { second = a; ok(E.reviewAdjustment(b, a).warnings.some(function (w) { return w.code === 'EB-C13'; }), 'warned'); return b.saveEbitdaOptions({ secProfile: true }); })
        .then(function () {
          var r = E.compute(b, Q1); eq(warn(r, 'EB-C12').length, 1); eq(r.ok, false);
          return b.submitEbitdaAdjustment(second.id);
        })
        .then(function () { return rejects(b.approveEbitdaAdjustment(second.id, { by: 'Riley Reviewer' }), /SEC registrant profile: Called non-recurring/); })
        .then(function () { return b.saveEbitdaOptions({ secProfile: false, usefulness: 'Management uses EBITDA to compare operating performance across periods.' }); })
        .then(function () { return b.approveEbitdaAdjustment(second.id, { by: 'Riley Reviewer' }); })
        .then(function (a) { eq(a.status, 'approved'); ok(/1 warning/.test(b.audit[b.audit.length - 1].summary) || /warnings acknowledged/.test(b.audit[b.audit.length - 1].summary)); });
    });
  });

  test('EB-20 manual adjustments: required fields, “other” needs full support, dated to a month, gains reduce Adjusted EBITDA', function () {
    return withLegal().then(function (f) {
      var b = f.b, base = { title: 'Gain on sale of truck', category: 'disposal', basis: 'manual', date: '2026-02-14', amount: '-250', explanation: 'Gain on the sale of the delivery truck is not part of operations.', preparedBy: 'Pat' };
      return rejects(b.saveEbitdaAdjustment(Object.assign({}, base, { title: '' })), /title/)
        .then(function () { return rejects(b.saveEbitdaAdjustment(Object.assign({}, base, { explanation: '' })), /Explain why/); })
        .then(function () { return rejects(b.saveEbitdaAdjustment(Object.assign({}, base, { preparedBy: '' })), /preparing/); })
        .then(function () { return rejects(b.saveEbitdaAdjustment(Object.assign({}, base, { amount: '0' })), /not zero/); })
        .then(function () { return rejects(b.saveEbitdaAdjustment(Object.assign({}, base, { category: 'other', explanation: 'misc' })), /fuller explanation/); })
        .then(function () { return rejects(b.saveEbitdaAdjustment(Object.assign({}, base, { title: 'EBITDA' })), /describes the adjustment/); })
        .then(function () { return b.saveEbitdaAdjustment(base); })
        .then(function (a) { eq(a.amount, -25000); return b.submitEbitdaAdjustment(a.id).then(function () { return b.approveEbitdaAdjustment(a.id, { by: 'Riley' }); }); })
        .then(function (a) {
          ok(E.reviewAdjustment(b, a).warnings.some(function (w) { return w.code === 'EB-MANUAL'; }));
          var r = E.compute(b, { from: Q1.from, to: Q1.to, columns: 'month' });
          eq(r.adjustments[0].values[1], -25000, 'February'); eq(r.adjustedEbitda[3], 385000 - 25000);
        });
    });
  });

  test('EB-21 reject needs a reason; only drafts and rejected adjustments can be deleted; a tombstone stays', function () {
    return withLegal().then(function (f) {
      var b = f.b, a;
      return approved(f).then(function (x) { a = x; return rejects(b.deleteEbitdaAdjustment(a.id), /Reject an adjustment before deleting/); })
        .then(function () { return rejects(b.rejectEbitdaAdjustment(a.id, { by: 'Riley' }), /reason/); })
        .then(function () { return b.rejectEbitdaAdjustment(a.id, { by: 'Riley', reason: 'Settlement is a normal cost of business' }); })
        .then(function (x) { eq(x.status, 'rejected'); eq(x.approvedBy, undefined); eq(E.compute(b, Q1).adjustedEbitda[0], 385000); return b.deleteEbitdaAdjustment(a.id); })
        .then(function () {
          eq(E.adjustments(b).length, 0); eq(E.adjustments(b, { all: true }).length, 1, 'tombstone kept'); eq(b.ebitdaAdjustmentById(a.id), null);
          return b.saveEbitdaAdjustment(lawsuit(f, { title: 'Re-entered' })); // the line is free again
        });
    });
  });

  test('EB-22 supporting documents attach to the adjustment and appear on the report', function () {
    return withLegal().then(function (f) {
      var b = f.b, a;
      return b.saveEbitdaAdjustment(lawsuit(f)).then(function (x) { a = x; ok(E.reviewAdjustment(b, a).warnings.some(function (w) { return w.code === 'EB-DOCS'; })); return b.addAttachment({ ownerId: a.id, name: 'settlement.pdf', dataUrl: 'data:application/pdf;base64,JVBERi0xLjQK' }); })
        .then(function () { return b.submitEbitdaAdjustment(a.id); })
        .then(function () { return b.approveEbitdaAdjustment(a.id, { by: 'Riley' }); })
        .then(function () {
          ok(/1 supporting document;/.test(b.audit[b.audit.length - 1].summary) || /1 supporting document$/.test(b.audit[b.audit.length - 1].summary), b.audit[b.audit.length - 1].summary);
          var r = E.compute(b, Q1); eq(r.adjustments[0].documents[0].name, 'settlement.pdf');
          ok(!E.reviewAdjustment(b, b.ebitdaAdjustmentById(a.id)).warnings.some(function (w) { return w.code === 'EB-DOCS'; }));
        });
    });
  });

  test('EB-23 adding back a recurring operating expense is warned (C&DI 100.01)', function () {
    return withLegal().then(function (f) {
      var b = f.b, drafts = [];
      for (var m = 1; m <= 11; m++) drafts.push({ type: 'expense', date: '2025-' + (m < 10 ? '0' : '') + m + '-05', accountId: acc(b, 'Checking'), lines: [{ accountId: acc(b, 'Rent & Lease'), amount: '2000' }] });
      return b.saveTransactions(drafts).then(function () {
        var rent = b.transactions.find(function (t) { return t.date === '2026-01-20'; });
        return b.saveEbitdaAdjustment(lawsuit(f, { title: 'Rent', category: 'other', recurrence: '', explanation: 'Testing the recurring operating expense warning on rent paid every month.', links: [{ txnId: rent.id, i: rent.splits.findIndex(function (x) { return x.accountId === acc(b, 'Rent & Lease'); }) }] }));
      }).then(function (a) { ok(E.reviewAdjustment(b, a).warnings.some(function (w) { return w.code === 'EB-C15'; })); });
    });
  });

  test('EB-24 adjustments never change transactions and survive backup and restore', function () {
    return withLegal().then(function (f) {
      var before;
      return approved(f).then(function () {
        before = JSON.stringify(f.b.transactions);
        E.compute(f.b, { from: Q1.from, to: Q1.to, columns: 'month' }); E.compute(f.b, { from: Q1.from, to: Q1.to, basis: 'cash' });
        eq(JSON.stringify(f.b.transactions), before);
        var v = OB.backup.validate(JSON.parse(JSON.stringify(OB.backup.create(f.b)))); ok(v.ok, (v.errors || []).join('; '));
        var b2 = new OB.Book(new OB.MemoryAdapter(), OB.backup.prepareRestore(v.data, 'copy', 'R'));
        eq(E.compute(b2, Q1).adjustedEbitda[0], 785000);
      });
    });
  });

  /* ---------- Phase 3: comparisons ----------
   * withPrior adds Q1 2025: invoice Services 8,000 (paid), rent 1,800, depreciation 400, interest 350.
   * Q1 2025: net income 5,450.00, EBITDA 6,200.00. Q1 2026 (fixture): net income 5,950.00, EBITDA 7,850.00.
   */
  function withPrior() {
    return fixture().then(function (f) {
      var b = f.b, ck = acc(b, 'Checking'), cust = b.contacts[0].id;
      return b.saveEbitdaMapping({ mapping: fullMapping(f) }).then(function () {
        return b.saveTransactions([
          { type: 'salesReceipt', date: '2025-01-15', contactId: cust, accountId: ck, lines: [{ accountId: acc(b, 'Services'), amount: '8000' }] },
          { type: 'expense', date: '2025-01-20', accountId: ck, lines: [{ accountId: acc(b, 'Rent & Lease'), amount: '1800' }] },
          { type: 'journal', date: '2025-02-28', jlines: [{ accountId: acc(b, 'Depreciation'), debit: '400' }, { accountId: acc(b, 'Accumulated Depreciation'), credit: '400' }] },
          { type: 'expense', date: '2025-02-28', accountId: ck, lines: [{ accountId: acc(b, 'Interest Expense'), amount: '350' }] }]);
      }).then(function () { return f; });
    });
  }
  function row(r, label) { var x = r.rows.find(function (y) { return y.label === label; }); if (!x) throw new Error('No row ' + label); return x; }

  test('EB-25 year over year: prior period, $ and % change, n/m rules', function () {
    return withPrior().then(function (f) {
      var r = E.yoy(f.b, Q1);
      eq(r.prior.from, '2025-01-01'); eq(r.prior.to, '2025-03-31');
      var e = row(r, 'EBITDA'); eq(e.current, 785000); eq(e.prior, 620000); eq(e.change.amount, 165000); eq(e.change.pct, 26.61);
      eq(row(r, 'Net income (accrual basis)').prior, 545000);
      eq(row(r, 'Add: Income tax expense').change.pct, null, 'prior zero: n/m');
      eq(E.change(-100, 200).pct, null, 'sign flip: n/m'); eq(E.change(0, 200).pct, -100);
      eq(E.shift('2024-02-01', '2024-02-29', -12).to, '2023-02-28', 'month end kept');
    });
  });

  test('EB-26 bridge from last year: revenue, largest operating expense moves, ties to EBITDA', function () {
    return withPrior().then(function (f) {
      var r = E.bridge(f.b, Q1);
      eq(r.start, 620000); eq(r.end, 785000);
      eq(r.steps.map(function (s) { return s.label + ' ' + s.amount; }).join(' | '), 'Revenue 200000 | 6400 Rent & Lease -20000 | 6500 Taxes & Licenses -15000');
      eq(r.steps[2].end, 785000); ok(r.checks.find(function (c) { return c.code === 'EB-BRIDGE'; }).ok);
      var pp = E.bridge(f.b, { from: '2026-01-01', to: '2026-03-31', compare: 'pp' });
      eq(pp.prior.from, '2025-10-01'); eq(pp.start, 0); eq(pp.end, 785000); ok(pp.ok || pp.checks.find(function (c) { return c.code === 'EB-BRIDGE'; }).ok);
      var small = E.bridge(f.b, { from: Q1.from, to: Q1.to, maxSteps: 1 });
      eq(small.steps.map(function (s) { return s.key; }).join(','), 'revenue,acct,opexOther'); eq(small.steps[2].amount, -15000);
    });
  });

  test('EB-27 trailing twelve months, prior TTM, trend and partial flag', function () {
    return withPrior().then(function (f) {
      var r = E.ttm(f.b, { asOf: '2026-03-15' });
      eq(r.from, '2025-04-01'); eq(r.to, '2026-03-31'); eq(r.partial, false);
      eq(r.current.ebitda[0], 785000); eq(r.prior.ebitda[0], 620000); eq(r.change.amount, 165000);
      eq(r.trend.length, 12); eq(r.trend[11].ebitda, 785000); eq(r.trend[0].month, '2025-04'); eq(r.trend[0].ebitda, 620000); eq(r.trend[0].partial, true);
      var early = E.ttm(f.b, { asOf: '2025-06-30' }); eq(early.partial, true); ok(early.warnings.some(function (w) { return w.code === 'EB-TTM'; }));
    });
  });

  test('EB-28 budget vs actual: budgeted EBITDA from the budget, over/under, missing budget lines flagged', function () {
    return fixture().then(function (f) {
      var b = f.b, am = {};
      am[acc(b, 'Services')] = new Array(12).fill('3000'); am[acc(b, 'Rent & Lease')] = new Array(12).fill('2000'); am[acc(b, 'Depreciation')] = new Array(12).fill('200');
      return b.saveEbitdaMapping({ mapping: fullMapping(f) }).then(function () { return b.saveBudget({ name: 'Plan 2026', fyStart: '2026-01-01', amounts: am }); }).then(function (bud) {
        var r = E.budgetVsActual(b, { from: Q1.from, to: Q1.to, budgetId: bud.id });
        var e = row(r, 'EBITDA'); eq(e.budget[0], 300000); eq(e.actual[0], 785000); eq(e.over[0], 485000); eq(e.pctOfBudget[0], 261.67);
        eq(row(r, 'Net income (accrual basis)').budget[0], 240000); eq(row(r, 'Add: Depreciation').budget[0], 60000);
        eq(r.warnings.filter(function (w) { return w.code === 'EB-BUDGET'; }).length, 4, 'interest expense, interest income, income tax, amortization');
        ok(r.checks.find(function (c) { return c.code === 'EB-BUDGET-TIE'; }).ok);
        var m = E.budgetVsActual(b, { from: Q1.from, to: Q1.to, budgetId: bud.id, columns: 'month' });
        eq(row(m, 'EBITDA').budget[0], 100000); eq(row(m, 'EBITDA').budget[3], 300000);
        b.budgets = []; eq(E.budgetVsActual(b, Q1).none, true);
      });
    });
  });

  test('EB-29 by class: class columns plus Unallocated tie to company EBITDA', function () {
    return fixture().then(function (f) {
      var b = f.b, east, west, ck = acc(b, 'Checking');
      return b.saveCompany({ useClasses: true }).then(function () { return b.saveClass({ name: 'East' }); })
        .then(function (c) { east = c; return b.saveClass({ name: 'West' }); })
        .then(function (c) { west = c; return b.saveEbitdaMapping({ mapping: fullMapping(f) }); })
        .then(function () {
          return b.saveTransactions([
            { type: 'salesReceipt', date: '2026-04-10', contactId: b.contacts[0].id, accountId: ck, lines: [{ accountId: acc(b, 'Services'), amount: '5000', classId: east.id }] },
            { type: 'expense', date: '2026-04-11', accountId: ck, lines: [{ accountId: acc(b, 'Rent & Lease'), amount: '1000', classId: west.id }] },
            { type: 'expense', date: '2026-04-12', accountId: ck, lines: [{ accountId: acc(b, 'Interest Expense'), amount: '100' }] }]);
        })
        .then(function () {
          var r = E.byClass(b, { from: '2026-04-01', to: '2026-04-30' });
          eq(r.columns.map(function (c) { return c.label + ':' + c.netIncome + '/' + c.ebitda; }).join(' '), 'East:500000/500000 West:-100000/-100000 Unallocated:-10000/0');
          eq(r.total.ebitda, 400000); eq(r.total.netIncome, 390000); eq(r.columns[0].margin, 100); eq(r.columns[1].margin, null);
          ok(r.checks.find(function (c) { return c.code === 'EB-CLASS-TIE'; }).ok);
          var all = E.byClass(b, { from: '2026-01-01', to: '2026-04-30', basis: 'cash' });
          eq(all.total.ebitda, E.compute(b, { from: '2026-01-01', to: '2026-04-30', basis: 'cash' }).ebitda[0]);
        });
    });
  });

  /* ---------- Phase 4: forecast and pro forma ----------
   * TTM to 2026-03-31 (withPrior) = Q1 2026 only: revenue 10,000; opex 2,150 (rent 2,000 + taxes & licenses 150); EBITDA 7,850.
   * Forecast: revenue +10% → 11,000.00; opex +5% → 2,257.50; EBITDA 8,742.50; below: interest 300, tax 1,000, depreciation 600 → NI 6,842.50.
   */
  var FC = { kind: 'forecast', name: 'FY next — base case', asOf: '2026-03-10', drivers: { revenuePct: 10, opexPct: 5 },
    below: { interestExpense: '300', incomeTax: '1000', depreciation: '600' }, assumptions: ['Two new service contracts start in April.', 'Rent rises 5% on renewal.'], preparedBy: 'Pat Preparer' };

  test('EB-30 forecast: TTM base, drivers, reconciliation to forecast net income, label and assumptions', function () {
    return withPrior().then(function (f) {
      return f.b.saveEbitdaScenario(FC).then(function (sc) {
        var r = E.scenario(f.b, sc.id);
        eq(r.base.from, '2025-04-01'); eq(r.base.to, '2026-03-31'); eq(r.base.ebitda, 785000);
        eq(r.rows[0].forecast, 1100000); eq(r.rows[2].base, 215000); eq(r.rows[2].forecast, 225750);
        eq(r.forecastEbitda, 874250); eq(r.forecastMargin, 79.48); eq(r.reconciliation.netIncome, 684250);
        eq(r.period.from, '2026-04-01'); eq(r.period.to, '2027-03-31');
        ok(/Not examined, reviewed or compiled by a CPA/.test(r.label)); eq(r.assumptions.length, 4, '2 written + 2 driver assumptions');
        ok(r.checks.every(function (c) { return c.ok; }), JSON.stringify(r.checks.filter(function (c) { return !c.ok; })));
      });
    });
  });

  test('EB-31 forecast rules: assumptions required; reconciliation or a disclosed reason (EB-C17); driver limits', function () {
    return withPrior().then(function (f) {
      var b = f.b, x = function (o) { return Object.assign({}, FC, o); };
      return rejects(b.saveEbitdaScenario(x({ assumptions: [' '] })), /at least one assumption/)
        .then(function () { return rejects(b.saveEbitdaScenario(x({ below: null })), /unreasonable effort/); })
        .then(function () { return rejects(b.saveEbitdaScenario(x({ drivers: { revenuePct: -150 } })), /between −100 and 1000/); })
        .then(function () { return rejects(b.saveEbitdaScenario(x({ preparedBy: '' })), /preparing/); })
        .then(function () { return b.saveEbitdaScenario(x({ below: null, omittedReason: 'Income tax depends on owner-level elections not yet made.' })); })
        .then(function (sc) {
          var r = E.scenario(b, sc.id); eq(r.reconciliation, null); ok(r.warnings.some(function (w) { return w.code === 'EB-C17'; }));
          ok(r.checks.find(function (c) { return c.code === 'EB-C17'; }).ok);
        });
    });
  });

  test('EB-32 pro forma: historical EBITDA plus itemized, assumption-backed items; standalone label (EB-C18)', function () {
    return withPrior().then(function (f) {
      var b = f.b, pf = { kind: 'proforma', name: 'Acquisition of Beta LLC', from: Q1.from, to: Q1.to, preparedBy: 'Pat',
        assumptions: ['As if Beta LLC had been acquired on 2026-01-01.'],
        items: [{ label: 'Beta LLC EBITDA, Q1 2026', amount: '2000', assumption: 'From Beta LLC’s unaudited Q1 2026 income statement.' }, { label: 'Closed retail unit', amount: '-500', assumption: 'Unit closed 2026-03-31; its Q1 EBITDA removed.' }] };
      return rejects(b.saveEbitdaScenario(Object.assign({}, pf, { items: [{ label: 'X', amount: '100' }] })), /needs its assumption/)
        .then(function () { return rejects(b.saveEbitdaScenario(Object.assign({}, pf, { items: [] })), /at least one pro forma item/); })
        .then(function () { return b.saveEbitdaScenario(pf); })
        .then(function (sc) {
          var r = E.scenario(b, sc.id);
          eq(r.rows[0].amount, 785000); eq(r.proFormaEbitda, 935000); eq(r.rows.length, 3);
          ok(/Not pro forma financial information under Regulation S-X Article 11/.test(r.label));
          ok(r.checks.find(function (c) { return c.code === 'EB-C19'; }).ok && r.checks.find(function (c) { return c.code === 'EB-PF-TIE'; }).ok);
        });
    });
  });

  test('EB-33 scenarios are audited, editable, deletable and do not touch transactions', function () {
    return withPrior().then(function (f) {
      var b = f.b, before = JSON.stringify(b.transactions), n0 = b.audit.length, id;
      return b.saveEbitdaScenario(FC).then(function (sc) { id = sc.id; E.scenario(b, id); return b.saveEbitdaScenario(Object.assign({}, FC, { id: id, name: 'Renamed' })); })
        .then(function (sc) { eq(sc.version, 2); eq(b.audit[b.audit.length - 1].before.ebitdaScenario.name, 'FY next — base case'); return b.deleteEbitdaScenario(id); })
        .then(function () {
          eq(E.scenarios(b).length, 0); eq(b.audit.length, n0 + 3); eq(b.verifyAudit().problems.length, 0);
          eq(JSON.stringify(b.transactions), before);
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
