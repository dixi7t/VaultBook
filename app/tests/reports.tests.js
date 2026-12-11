/* VaultBook — Reports Center catalog and the 1.69 report engine (RC-*). Every report is checked against the ledger:
   trial balances balance, statements tie to the balance sheet, workpapers tie to each other, review reports find what
   was planted. Loaded by tests/run-node.js and tests/tests.html; shares OB.tests and OB.runTests. */
(function (root) {
  'use strict';
  var OB = root.OB, U = OB.util, R = OB.reports, S = OB.schema, Cat = OB.reportCatalog;
  var T = OB.tests;
  function test(name, fn) { T.push({ name: name, fn: fn }); }
  function eq(a, b, msg) { if (a !== b) throw new Error((msg || 'Expected equal') + ': expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); }
  function ok(v, msg) { if (!v) throw new Error(msg || 'Assertion failed'); }
  function newBook(o) { return OB.Book.create(new OB.MemoryAdapter(), Object.assign({ name: 'RC Co' }, o || {})); }
  function acc(b, n) { var a = b.accounts.find(function (x) { return x.name === n; }); if (!a) throw new Error('No account ' + n); return a.id; }
  var sampleP = null;
  function sample() { return sampleP = sampleP || newBook().then(function (b) { return OB.sample.populate(b, '2026-12-31').then(function () { return b; }); }); }
  var BASES = ['accrual', 'cash'];

  /* ---------- catalog ---------- */
  test('RC-01 catalog: 115 numbered reports, each once, in a known business area, every one opens or says why not', function () {
    var nums = Cat.ENTRIES.filter(function (e) { return e.n; }).map(function (e) { return e.n; }).sort(function (a, b) { return a - b; });
    eq(nums.length, 115, 'numbered entries'); nums.forEach(function (n, i) { eq(n, i + 1, 'number ' + (i + 1)); });
    var secs = {}; Cat.SECTIONS.forEach(function (s) { secs[s.id] = 1; });
    Cat.ENTRIES.forEach(function (e) {
      ok(secs[e.section], e.title + ' has a section');
      ok(['report', 'view', 'planned', 'same'].indexOf(e.status) >= 0, e.title + ' status');
      if (e.status === 'planned') ok(e.target.defer.length > 20, e.title + ' says why it is planned');
      else ok(Cat.href(e), e.title + ' opens somewhere');
      if (e.target.b) ok(Cat.BUILDER[e.target.b], e.title + ' builder view exists');
      if (e.target.same) ok(Cat.ENTRIES.some(function (x) { return x.n === e.target.same && x.status !== 'same' && x.aka.indexOf(e.title) >= 0; }), e.title + ' is found under its twin');
    });
    ok(!Cat.SECTIONS.some(function (s) { return /cpa|review/i.test(s.title); }), 'areas are business areas, not a CPA bucket');
    var c = Cat.counts(); eq(c.report + c.view + c.planned + c.same, 115);
    ok(Cat.search('sales tax').length >= 2 && Cat.search('open bills').length === 1 && Cat.byId('c64').status === 'planned' && Cat.search('#84')[0].n === 84 && Cat.search('open bills')[0].n === 41, 'search finds titles, numbers and merged names');
  });
  test('RC-02 catalog: every report key it names has a screen, and every listed report of the old menu is in the catalog', function () {
    if (typeof require !== 'function') return;   // reads source files: Node only
    var fs = require('fs'), path = require('path'), dir = path.join(__dirname, '..', 'js');
    var src = ['ui-reports.js', 'ui-cpareports.js', 'ui-ebitda.js'].map(function (f) { return fs.readFileSync(path.join(dir, f), 'utf8'); }).join('\n');
    var defs = {}, hidden = {}, re = /^\s{4}([a-z0-9]+): \{ (hidden: true, )?title:/gm, m;
    while ((m = re.exec(src))) { defs[m[1]] = 1; if (m[2] || /^\s{4}[a-z0-9]+: \{ hidden/.test(m[0])) hidden[m[1]] = 1; }
    var rh = /^\s{4}([a-z0-9]+): \{ title: '[^']*', hidden: true/gm; while ((m = rh.exec(src))) hidden[m[1]] = 1;
    hidden.reclassify = 1;
    var used = {}; Cat.ENTRIES.forEach(function (e) { if (e.target.r) { ok(defs[e.target.r], 'report key ' + e.target.r + ' (' + e.title + ') is defined'); used[e.target.r] = 1; } });
    Object.keys(defs).forEach(function (k) { if (!hidden[k]) ok(used[k], 'report ' + k + ' is listed in the Reports Center'); });
  });

  /* ---------- statements and trial balances tie to the ledger (sample company, both bases) ---------- */
  test('RC-03 trial balance variants tie to the trial balance (sample company, accrual and cash)', function () {
    return sample().then(function (b) {
      BASES.forEach(function (basis) {
        ['2026-06-30', '2026-12-31'].forEach(function (d) {
          var tb = R.trialBalance(b, { asOf: d, basis: basis });
          var adj = R.adjustedTB(b, { asOf: d, from: '2026-01-01', basis: basis });
          ok(adj.balanced, 'adjusted TB columns balance ' + d + ' ' + basis);
          eq(adj.totals.adjusted.debit, tb.totalDebit, 'adjusted = trial balance');
          adj.rows.forEach(function (r) { eq(r.unadjusted + r.adjustment, r.adjusted, r.label); });
          var pc = R.postClosingTB(b, { asOf: d, basis: basis });
          ok(pc.balanced, 'post-closing balances'); ok(!pc.rows.some(function (r) { return S.isPL(r.type); }), 'no income or expense accounts after closing');
          eq(pc.closedToRE, R.netIncome(b, basis, U.fiscalYearStart(d, 1), d), 'closes this year\'s net income');
          var cmp = R.tbCompare(b, { asOf: d, asOf2: '2026-03-31', basis: basis });
          eq(cmp.cur.debit, tb.totalDebit); ok(cmp.cur.balanced && cmp.prior.balanced);
          cmp.rows.forEach(function (r) { eq(r.change, r.cur - r.prior); });
        });
      });
    });
  });
  test('RC-04 equity statements roll forward and tie to the balance sheet; direct cash flow equals the change in cash', function () {
    return sample().then(function (b) {
      BASES.forEach(function (basis) {
        [['2026-01-01', '2026-06-30'], ['2026-07-01', '2026-12-31']].forEach(function (p) {
          var eqs = R.equityChanges(b, { from: p[0], to: p[1], basis: basis });
          var bsE = R.balanceSheet(b, { asOf: p[1], basis: basis }), bsB = R.balanceSheet(b, { asOf: U.addDays(p[0], -1), basis: basis });
          ok(eqs.totals.rollsForward, 'rolls forward');
          eq(eqs.totals.end, bsE.groups[2].totals[0], 'ending equity = balance sheet ' + p[1] + ' ' + basis);
          eq(eqs.totals.begin, bsB.groups[2].totals[0], 'beginning equity = balance sheet the day before');
          var re = R.retainedEarnings(b, { from: p[0], to: p[1], basis: basis }); ok(re.rollsForward, 'retained earnings roll forward');
          eq(re.netIncome, R.netIncome(b, basis, p[0], p[1]));
          var d = R.cashFlowDirect(b, { from: p[0], to: p[1], basis: basis }), ind = R.cashFlow(b, { from: p[0], to: p[1], basis: basis });
          ok(d.reconciles, 'direct method reconciles ' + basis + ' ' + p[0]);
          eq(d.netChange, ind.netChange, 'same net change as the indirect method');
          eq(d.netChange, U.sum(d.operating.concat(d.investing, d.financing), function (r) { return r.amount; }));
        });
      });
    });
  });
  test('RC-05 Schedule L balances at both dates and equals the balance sheet; M-1 and M-2 tie', function () {
    return sample().then(function (b) {
      var forms = ['1120S', '1120', '1065', ''], run = function (i) {
        if (i >= forms.length) return Promise.resolve();
        var form = forms[i];
        return b.saveCompany({ taxForm: form }).then(function () {
          var L = R.scheduleL(b, { asOf: '2026-12-31' });
          ok(L.balanced[0] && L.balanced[1], 'Schedule L balances ' + form);
          eq(L.totals.assets[1], R.balanceSheet(b, { asOf: '2026-12-31' }).totalAssets, 'total assets = balance sheet ' + form);
          var m1 = R.scheduleM1(b, { from: '2026-01-01', to: '2026-12-31' }); ok(m1.ties, 'M-1 ties ' + form);
          eq(m1.lines[0].amount, R.netIncome(b, b.company.basis || 'accrual', '2026-01-01', '2026-12-31'), 'M-1 line 1 = net income');
          var m2 = R.scheduleM2(b, { from: '2026-01-01', to: '2026-12-31' }); ok(m2.ties, 'M-2 ties ' + form);
          ok(L.lines.length >= 20, 'all form lines listed');
          var line = function (k) { return (L.lines.find(function (l) { return l.key === k; }) || { amounts: [0, 0] }).amounts; };
          if (form === '1065') eq(m2.lines[m2.lines.length - 1].amount, line('capital')[1], 'M-2 line 9 = Schedule L partners\' capital');
          else { eq(m2.lines[m2.lines.length - 1].amount, line('re')[1], 'M-2 line 8 = Schedule L retained earnings ' + form); eq(m2.lines[0].amount, line('re')[0], 'M-2 line 1 = Schedule L beginning retained earnings ' + form); }
        }).then(function () { return run(i + 1); });
      };
      return run(0);
    });
  });
  test('RC-06 ratios and working capital use the balance sheet and P&L figures', function () {
    return sample().then(function (b) {
      var r = R.ratios(b, { asOf: '2026-12-31' }), f = r.cur.bs, k = {}; r.ratios.forEach(function (x) { k[x.key] = x; });
      eq(f.totalAssets, R.balanceSheet(b, { asOf: '2026-12-31' }).totalAssets, 'total assets');
      eq(f.equity, R.balanceSheet(b, { asOf: '2026-12-31' }).groups[2].totals[0], 'equity');
      eq(r.cur.pl.netIncome, R.netIncome(b, 'accrual', r.from, '2026-12-31'), 'net income');
      eq(k.current.value, f.currentLiabilities ? Math.round(f.currentAssets / f.currentLiabilities * 100) / 100 : null);
      var w = R.workingCapital(b, { asOf: '2026-12-31' });
      eq(w.cur.nwc, f.currentAssets - f.currentLiabilities);
      eq(U.sum(w.rows.filter(function (x) { return x.current === 'asset'; }), function (x) { return x.cur; }), w.cur.ca, 'rows add to current assets');
    });
  });

  /* ---------- review, banking, tax and assets on a hand-built book ---------- */
  function built() {
    var b, v, v2, c, chk;
    return newBook().then(function (x) { b = x; return b.saveContact({ kind: 'vendor', name: 'Contractor LLC', is1099: true }); })
      .then(function (x) { v = x; return b.saveContact({ kind: 'vendor', name: 'Paper Co' }); })
      .then(function (x) { v2 = x; return b.saveContact({ kind: 'customer', name: 'Client' }); })
      .then(function (x) { c = x; return b.saveCompany({ map1099: (function () { var m = {}; m[acc(b, 'Contractors')] = 'NEC1'; return m; })() }); })
      .then(function () { return b.saveTransaction({ type: 'deposit', date: '2026-01-02', accountId: acc(b, 'Checking'), lines: [{ accountId: acc(b, 'Owner\'s Investment'), amount: '50000' }] }); })
      .then(function () { return b.saveTransaction({ type: 'check', date: '2026-02-02', accountId: acc(b, 'Checking'), number: '1001', contactId: v.id, lines: [{ accountId: acc(b, 'Contractors'), amount: '1200' }] }); })
      .then(function (t) { chk = t; return b.saveTransaction({ type: 'check', date: '2026-02-04', accountId: acc(b, 'Checking'), number: '1002', contactId: v.id, lines: [{ accountId: acc(b, 'Contractors'), amount: '1200' }] }); })
      .then(function () { return b.saveTransaction({ type: 'expense', date: '2026-02-10', accountId: acc(b, 'Business Credit Card'), contactId: v.id, lines: [{ accountId: acc(b, 'Contractors'), amount: '300' }] }); })
      .then(function () { return b.saveTransaction({ type: 'expense', date: '2026-03-03', accountId: acc(b, 'Checking'), contactId: v2.id, lines: [{ accountId: acc(b, 'Meals'), amount: '200' }] }); })
      .then(function () { return b.saveTransaction({ type: 'journal', date: '2026-03-07', memo: 'AJE 1 cash fix', jlines: [{ accountId: acc(b, 'Checking'), debit: '5000' }, { accountId: acc(b, 'Uncategorized Income'), credit: '5000' }] }); })   // 2026-03-07 is a Saturday
      .then(function () { return b.saveTransaction({ type: 'bill', date: '2026-04-01', contactId: v2.id, number: 'INV-9', lines: [{ accountId: acc(b, 'Office Supplies & Software'), amount: '120' }] }); })
      .then(function () { return b.saveTransaction({ type: 'bill', date: '2026-05-20', contactId: v2.id, number: 'inv-9', lines: [{ accountId: acc(b, 'Office Supplies & Software'), amount: '95' }] }); })
      .then(function () { return b.saveTransaction({ type: 'invoice', date: '2026-04-05', contactId: c.id, lines: [{ accountId: acc(b, 'Services'), amount: '1500' }] }); })
      .then(function () { return b.saveFixedAsset({ name: 'Van', inService: '2026-01-15', cost: '6000', method: 'SL', lifeMonths: 36, taxMethod: 'MACRS', taxClass: 5, accountId: acc(b, 'Vehicles'), accumAccountId: acc(b, 'Accumulated Depreciation'), expenseAccountId: acc(b, 'Depreciation') }); })
      .then(function () { return b.saveTransaction({ type: 'check', date: '2026-01-15', accountId: acc(b, 'Checking'), number: '1000', lines: [{ accountId: acc(b, 'Vehicles'), amount: '6000' }] }); })
      .then(function () { return b.recordDepreciation('2026-06-30'); })
      .then(function () { return b.finishReconciliation(acc(b, 'Checking'), '2026-02-28', 5000000 - 120000, [{ txnId: b.transactions.find(function (t) { return t.type === 'deposit'; }).id, i: 0 }].concat(chk.splits.map(function (s, i) { return { txnId: chk.id, i: i, a: s.accountId }; }).filter(function (x) { return x.a === acc(b, 'Checking'); }).map(function (x) { return { txnId: x.txnId, i: x.i }; }))); })
      .then(function () { return b; });
  }
  var builtP = null; function hand() { return builtP = builtP || built(); }

  test('RC-07 review reports find what was planted: duplicates, unusual entries, missing support, suspense', function () {
    return hand().then(function (b) {
      var d = R.duplicates(b, { from: '2026-01-01', to: '2026-12-31' });
      ok(d.groups.some(function (g) { return g.txns.length === 2 && g.txns[0].type === 'check' && g.amount === 120000; }), 'two $1,200 checks two days apart');
      ok(d.groups.some(function (g) { return /bill number/.test(g.reason); }), 'same vendor bill number INV-9 / inv-9');
      eq(R.duplicates(b, { from: '2026-01-01', to: '2026-12-31', scope: 'vendor' }).groups.length, d.groups.length, 'vendor view keeps vendor duplicates');
      var u = R.unusual(b, { from: '2026-01-01', to: '2026-12-31' }), je = u.rows.find(function (r) { return /AJE/.test(r.memo); });
      ok(je, 'journal entry picked');
      ['Round amount', 'Dated on a weekend', 'Journal entry to cash', 'Posted to a suspense or uncategorized account'].forEach(function (w) { ok(je.reasons.indexOf(w) >= 0, w); });
      var md = R.missingDocs(b, { from: '2026-01-01', to: '2026-12-31' });
      ok(md.rows.some(function (r) { return r.t.type === 'check'; }) && md.rows.every(function (r) { return r.amount >= 7500; }), 'checks without receipts');
      var s = R.suspense(b, { asOf: '2026-12-31' }); ok(s.rows.some(function (r) { return r.accountId === acc(b, 'Uncategorized Income') && r.balance === 500000; }), 'uncategorized income listed');
    });
  });
  test('RC-08 outstanding items follow reconciliations; cash position and unreconciled report agree with the ledger', function () {
    return hand().then(function (b) {
      var o = R.outstandingItems(b, { asOf: '2026-12-31' }), ch = o.accounts.find(function (a) { return a.accountId === acc(b, 'Checking'); });
      eq(ch.bookBalance, b.rawBalance(acc(b, 'Checking'), '2026-12-31'));
      ok(!ch.checks.some(function (r) { return r.number === '1001'; }), 'check 1001 was reconciled');
      ok(ch.checks.some(function (r) { return r.number === '1002'; }), 'check 1002 is outstanding');
      eq(ch.expectedBank, ch.bookBalance - ch.depositsInTransit + ch.outstandingChecks);
      var before = R.outstandingItems(b, { asOf: '2026-02-15' }).accounts.find(function (a) { return a.accountId === acc(b, 'Checking'); });
      ok(before.checks.some(function (r) { return r.number === '1001'; }), 'before the statement date it was still outstanding');
      var cp = R.cashPosition(b, { asOf: '2026-12-31' });
      eq(cp.cash, U.sum(b.accounts.filter(function (a) { return a.type === 'bank'; }), function (a) { return b.rawBalance(a.id, '2026-12-31'); }) + b.rawBalance(b.sys('UNDEP').id, '2026-12-31'));
      var un = R.unreconciled(b, { asOf: '2026-12-31' }); ok(un.rows.find(function (r) { return r.accountId === acc(b, 'Checking'); }).lastReconciled === '2026-02-28');
      var dc = R.dailyCash(b, { from: '2026-01-01', to: '2026-12-31' }); eq(dc.closing, b.rawBalance(acc(b, 'Checking'), '2026-12-31') + b.rawBalance(acc(b, 'Savings'), '2026-12-31') + b.rawBalance(acc(b, 'Petty Cash'), '2026-12-31') + b.rawBalance(b.sys('UNDEP').id, '2026-12-31'));
    });
  });
  test('RC-09 tax: 1099 reconciliation ties to the 1099 summary; book-to-tax finds meals and depreciation', function () {
    return hand().then(function (b) {
      var r = R.recon1099(b, { year: '2026' }), con = r.rows.find(function (x) { return x.name === 'Contractor LLC'; });
      ok(r.ties, '1099 vendors tie to the summary'); eq(con.bank, 240000); eq(con.card, 30000); eq(con.reportable, 240000);
      ok(con.issues.indexOf('No tax ID') >= 0, 'missing TIN flagged');
      var bt = R.bookTax(b, { from: '2026-01-01', to: '2026-12-31', basis: 'accrual' }), k = {}; bt.items.forEach(function (x) { k[x.key] = x; });
      eq(k.meals.amount, 10000, '50% of $200 meals');
      var a0 = b.company.fixedAssets[0], sum = function (sch) { return U.sum(sch.filter(function (x) { return x.date >= '2026-01-01' && x.date <= '2026-12-31'; }), function (x) { return x.amount; }); };
      var diff = sum(OB.Book.depSchedule(a0)) - sum(OB.Book.depSchedule(Object.assign({}, a0, { method: 'MACRS', macrsClass: a0.taxClass, salvage: 0 })));
      ok(diff !== 0, 'book and tax depreciation differ'); eq(diff > 0 ? k.depAdd.amount : -k.depLess.amount, diff);
      eq(bt.taxableIncome, bt.netIncome + bt.additions - bt.subtractions);
      ok(diff === 200000 - 120000, 'book $2,000 (36-month SL) vs tax $1,200 (5-year MACRS, half-year)');
      return b.saveCompany({ taxForm: '1120' }).then(function () { ok(R.scheduleM1(b, { from: '2026-01-01', to: '2026-12-31', basis: 'accrual' }).ties); ok(R.mappingExceptions(b, { asOf: '2026-12-31' }).rows.some(function (x) { return /No income tax line/.test(x.issue); }), 'unmapped tax lines flagged'); });
    });
  });
  test('RC-10 fixed assets: rollforward ties to the register and ledger; depreciation schedule sums to depreciable cost', function () {
    return hand().then(function (b) {
      var r = R.assetRollforward(b, { from: '2026-01-01', to: '2026-12-31' });
      eq(r.totals.additions, 600000); eq(r.totals.costEnd, 600000);
      eq(r.totals.accEnd, b.depreciationRecorded(b.company.fixedAssets[0].id, '2026-12-31'));
      eq(r.totals.accBegin + r.totals.depreciation - r.totals.accDisposals, r.totals.accEnd);
      eq(r.register.difference, 0); eq(r.register.accumDifference, 0);
      var s = R.depreciationSchedule(b, { asOf: '2026-12-31' }).assets[0];
      eq(U.sum(s.years, function (y) { return y.amount; }), 600000, 'life total = cost (no salvage)');
    });
  });
  test('RC-11 audit trail lists the changes with a verified chain; negative balances catch a vendor overpayment', function () {
    return hand().then(function (b) {
      var a = R.auditTrail(b, {}); ok(a.rows.length >= 10, 'entries logged'); ok(a.chain && !a.chain.problems.length, 'chain verified');
      ok(a.rows.some(function (r) { return r.action === 'reconcile'; }));
      var v2 = b.contacts.find(function (c) { return c.name === 'Paper Co'; });
      return b.saveTransaction({ type: 'vendorCredit', date: '2026-06-01', contactId: v2.id, lines: [{ accountId: acc(b, 'Office Supplies & Software'), amount: '500' }] }).then(function () {
        var n = R.negativeBalances(b, { asOf: '2026-12-31' });
        ok(n.vendors.some(function (x) { return x.name === 'Paper Co' && x.balance === -28500; }), 'Paper Co owes us $285 (credit $500 over bills $215)');
        ok(R.trialBalance(b, { asOf: '2026-12-31' }).balanced);
      });
    });
  });
})(typeof window !== 'undefined' ? window : globalThis);
