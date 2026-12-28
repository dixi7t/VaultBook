/* VaultBook — Match QuickBooks (1.87): pairing, differences, fixes and the parts sent to the connector.
   Loaded by tests/run-node.js and tests/tests.html. */
(function (root) {
  'use strict';
  var OB = root.OB, M = OB.qbmatch, T = OB.tests = OB.tests || [];
  function test(name, fn) { T.push({ name: name, fn: fn }); }
  function eq(a, b, msg) { if (a !== b) throw new Error((msg || 'Expected equal') + ': expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); }
  function ok(v, msg) { if (!v) throw new Error(msg || 'Assertion failed'); }
  var R = function (n) { return { FullName: n }; }, n = 0;
  var chk = function (id, date, amt, acct, o) { return Object.assign({ TxnID: id, EditSequence: 'S' + id, TxnDate: date, AccountRef: R('Main Bank'), Amount: amt, ExpenseLineRet: { TxnLineID: id + '-L1', AccountRef: R(acct), Amount: amt } }, o || {}); };
  function full(tx) {
    return { format: 'vaultbook-qb-full', version: 1, at: '2026-12-28T17:00:00.000Z', from: '', to: '2026-12-31', company: { CompanyName: 'Corner Candy LLC' },
      lists: { Account: [['Main Bank', 'Bank'], ['Savings Bank', 'Bank'], ['Visa', 'CreditCard'], ['Sales', 'Income'], ['Supplies', 'Expense'], ['Utilities', 'Expense'], ['Ask My Accountant', 'OtherExpense'], ['Owners Draw', 'Equity']].map(function (a) { return { FullName: a[0], Name: a[0], AccountType: a[1] }; }),
        Vendor: [{ Name: 'PSEG' }, { Name: 'Staples' }], Customer: [], Employee: [], OtherName: [], Item: [], Class: [], StandardTerms: [] },
      txns: Object.assign({ Check: [], Deposit: [], Transfer: [], JournalEntry: [], CreditCardCharge: [], CreditCardCredit: [] }, tx) };
  }
  var types = { 'Main Bank': 'bank', 'Savings Bank': 'bank', Visa: 'cc', Sales: 'income', Supplies: 'expense', Utilities: 'expense', 'Ask My Accountant': 'oe', 'Owners Draw': 'equity' };
  /** A VaultBook company with these entries, not linked to QuickBooks in any way. */
  function book(list) {
    var b, A = {};
    return OB.Book.create(new OB.MemoryAdapter(), { name: 'Corner Candy LLC (restored)' }).then(function (x) { b = x; return Object.keys(types).reduce(function (p, k) { return p.then(function () {
      var a = b.accounts.find(function (y) { return y.name === k; }); return a || b.saveAccount({ name: k, type: types[k] }); }).then(function (a) { A[k] = a.id; }); }, Promise.resolve()); })
      .then(function () { return ['PSEG', 'Staples'].reduce(function (p, k) { return p.then(function () { return b.saveContact({ name: k, kind: 'vendor' }); }).then(function (c) { A[k] = c.id; }); }, Promise.resolve()); })
      .then(function () { return list(A).reduce(function (p, d) { return p.then(function () { return b.saveTransaction(d); }).then(function (t) { (b.made = b.made || []).push(t); }); }, Promise.resolve()); }).then(function () { return b; });
  }
  var C = function (A, date, amt, acct, o) { return Object.assign({ type: 'check', date: date, accountId: A['Main Bank'], lines: [{ accountId: A[acct], amount: amt }] }, o || {}); };
  var all = function (c) { var p = {}; c.rows.forEach(function (r) { if (r.fix) p[r.id] = 1; }); return p; };
  var row = function (c, cat) { var r = c.rows.filter(function (x) { return x.cat === cat; }); eq(r.length, 1, cat); return r[0]; };

  test('QM-01 missing, moved, amount, date and QuickBooks-only entries are told apart without any id in common', function () {
    return book(function (A) { return [C(A, '2025-01-05', '10', 'Supplies'), C(A, '2025-01-06', '20', 'Utilities'), C(A, '2025-01-07', '35', 'Supplies', { number: '501' }), C(A, '2025-01-10', '40', 'Supplies', { number: '502' }), C(A, '2025-01-20', '50', 'Supplies')]; }).then(function (b) {
      var f = full({ Check: [chk('1', '2025-01-05', '10.00', 'Supplies'), chk('2', '2025-01-06', '20.00', 'Ask My Accountant'), chk('3', '2025-01-07', '30.00', 'Supplies', { RefNumber: '501' }), chk('4', '2025-01-12', '40.00', 'Supplies', { RefNumber: '502' }), chk('5', '2025-02-20', '99.00', 'Utilities')] });
      var c = M.compare(b, f, { from: '2025-01-01', to: '2025-12-31' });
      eq(c.matched, 1); ok(c.sameCompany, 'a restored copy is the same company');
      eq(row(c, 'missing').amount, 5000); eq(row(c, 'moved').q.id, '2'); ok(/Ask My Accountant.*Utilities/.test(row(c, 'moved').what[0]));
      eq(row(c, 'amount').q.id, '3'); eq(row(c, 'date').q.id, '4'); eq(row(c, 'extra').q.id, '5');
      ok(!row(c, 'extra').on, 'a QuickBooks-only entry is never ticked by itself'); ok(row(c, 'moved').on && row(c, 'missing').on && row(c, 'amount').on && row(c, 'date').on);
      var e = row(c, 'moved').edit; eq(e.editSeq, 'S2'); eq(e.lines[0].lineId, '2-L1'); eq(e.lines[0].account, 'Utilities'); ok(e.lines[0].amount === undefined, 'only what changed');
      eq(row(c, 'amount').edit.lines[0].amount, '35.00'); eq(row(c, 'date').edit.header.date, '2025-01-10');
      var after = M.after(c, all(c)); c.accounts.forEach(function (a) { eq(after[a.key], a.vb, a.name + ' after the fixes'); });
    });
  });

  test('QM-02 two equal entries on one day: one missing is found, and the tool is told the other is not a duplicate', function () {
    return book(function (A) { return [C(A, '2025-01-05', '10', 'Supplies'), C(A, '2025-01-05', '10', 'Supplies')]; }).then(function (b) {
      var c = M.compare(b, full({ Check: [chk('1', '2025-01-05', '10.00', 'Supplies')] }), {});
      eq(c.matched, 1); eq(c.counts.missing, 1);
      var p = M.batches(b, c, all(c)); eq(p.length, 1); eq(p[0].format, 'vaultbook-qb-match'); eq(p[0].qbCompany, 'Corner Candy LLC'); eq(p[0].bank.length, 1); eq(p[0].paired.join(), '1');
    });
  });

  test('QM-03 another bank account, a transfer, a card charge and a split deposit get the right edit', function () {
    return book(function (A) { return [C(A, '2025-03-01', '70', 'Supplies', { accountId: A['Savings Bank'], number: '77' }),
      { type: 'transfer', date: '2025-03-02', accountId: A['Main Bank'], toAccountId: A['Savings Bank'], amount: '500' },
      { type: 'expense', date: '2025-03-03', accountId: A.Visa, contactId: A.Staples, lines: [{ accountId: A.Supplies, amount: '12' }] },
      { type: 'deposit', date: '2025-03-04', accountId: A['Main Bank'], lines: [{ accountId: A.Sales, amount: '60' }, { accountId: A['Owners Draw'], amount: '40' }] }]; }).then(function (b) {
      var c = M.compare(b, full({ Check: [chk('1', '2025-03-01', '70.00', 'Supplies', { RefNumber: '77' })],
        Transfer: [{ TxnID: '2', EditSequence: 'S2', TxnDate: '2025-03-04', TransferFromAccountRef: R('Main Bank'), TransferToAccountRef: R('Savings Bank'), Amount: '500.00' }],
        CreditCardCharge: [{ TxnID: '3', EditSequence: 'S3', TxnDate: '2025-03-03', AccountRef: R('Visa'), PayeeEntityRef: R('Staples'), Amount: '12.00', ExpenseLineRet: { TxnLineID: '3-L1', AccountRef: R('Utilities'), Amount: '12.00' } }],
        Deposit: [{ TxnID: '4', EditSequence: 'S4', TxnDate: '2025-03-04', DepositToAccountRef: R('Main Bank'), DepositTotal: '100.00', DepositLineRet: { TxnLineID: '4-L1', AccountRef: R('Sales'), Amount: '100.00' } }] }), {});
      var by = {}; c.rows.forEach(function (r) { by[r.q.id] = r; });
      eq(by['1'].cat, 'moved'); eq(by['1'].edit.header.account, 'Savings Bank'); ok(by['1'].sure, 'the check number agrees');
      eq(by['2'].cat, 'date'); eq(by['2'].edit.kind, 'transfer'); eq(by['2'].edit.header.date, '2025-03-02'); ok(!by['2'].sure && !by['2'].on, 'no number or payee to confirm it');
      eq(by['3'].edit.kind, 'cardCharge'); eq(by['3'].edit.lines[0].account, 'Supplies');
      var d = by['4'].edit; eq(d.lines.length, 2); eq(d.lines[0].lineId, '4-L1'); eq(d.lines[0].amount, '60.00'); eq(d.lines[1].lineId, '-1'); eq(d.lines[1].account, 'Owners Draw'); eq(d.lines[1].amount, '40.00');
      var again = M.compare(b, full({ Transfer: [{ TxnID: '2', EditSequence: 'S2', TxnDate: '2025-03-04', TransferFromAccountRef: R('Main Bank'), TransferToAccountRef: R('Savings Bank'), Amount: '500.00' }] }), { reject: (function () { var o = {}; o[by['2'].id] = 1; return o; })() });
      ok(again.rows.some(function (r) { return r.cat === 'extra' && r.q.id === '2'; }), 'Not the same: the two are kept apart');
    });
  });

  test('QM-04 what cannot be changed from outside is said, not guessed; a void goes last and on its own', function () {
    return book(function (A) { return [C(A, '2025-04-01', '15', 'Supplies'), C(A, '2025-04-02', '25', 'Supplies'), C(A, '2025-04-03', '5', 'Utilities')]; }).then(function (b) {
      return b.voidTransaction(b.made[1].id, 'twice').then(function () {
        var c = M.compare(b, full({ Check: [chk('1', '2025-04-01', '15.00', 'Utilities', { ItemLineRet: { TxnLineID: 'I', Amount: '0' } }), chk('2', '2025-04-02', '25.00', 'Supplies')],
          Transfer: [{ TxnID: '9', EditSequence: 'S9', TxnDate: '2025-04-09', TransferFromAccountRef: R('Main Bank'), TransferToAccountRef: R('Savings Bank'), Amount: '8.00' }] }), {});
        ok(/item lines/.test(row(c, 'moved').why) && !row(c, 'moved').fix); ok(/delete it in QuickBooks/.test(row(c, 'extra').why), 'QuickBooks cannot void a transfer');
        eq(row(c, 'void').fix, 'void');
        var p = M.batches(b, c, all(c)); eq(p.length, 2); eq(p[0].bank.length, 1); eq(p[1].voids.length, 1); eq(p[1].voids[0].qbType, 'Check');
        eq(M.file(p).voids.length + M.file(p).bank.length, 2);
      });
    });
  });

  test('QM-05 once QuickBooks holds the same, nothing is left; another company is noticed', function () {
    return book(function (A) { return [C(A, '2025-05-01', '15', 'Supplies', { memo: 'pens' })]; }).then(function (b) {
      var f = full({ Check: [chk('1', '2025-05-01', '15.00', 'Supplies', { Memo: 'pens [VB:' + b.made[0].id + ']' })] });
      eq(M.compare(b, f, {}).rows.length, 0); f.company.CompanyName = 'Good Sports Inc'; ok(!M.compare(b, f, {}).sameCompany);
      f.unread = ['Check']; var said = ''; try { M.compare(b, f, {}); } catch (e) { said = e.message; } ok(/could not read everything.*checks/.test(said), 'a hole in the export is not a missing entry: ' + said);
    });
  });
})(typeof window !== 'undefined' ? window : global);
