/* VaultBook — QuickBooks Desktop company file (.qbw) → VaultBook (1.68) tests. Loaded after qbfull.tests.js; shares OB.tests. */
(function (root) {
  'use strict';
  var OB = root.OB, U = OB.util, T = OB.tests;
  function test(name, fn) { T.push({ name: name, fn: fn }); }
  function eq(a, b, msg) { if (a !== b) throw new Error((msg || 'Expected equal') + ': expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); }
  function ok(v, msg) { if (!v) throw new Error(msg || 'Assertion failed'); }

  // A small company as VaultBook's .qbw reader answers (app/tools/qbw-wasm: columnar tables, exact decimal strings, debit +). Synthetic data.
  function raw() {
    var A = { cols: ['id', 'full_name', 'parent_id', 'type', 'statement', 'number', 'description', 'active', 'stored_balance'], rows: [
      [1, 'Checking', null, 'Bank', 'BS', '1000', 'Main account', true, '1250.00'],
      [2, 'Accounts Receivable', null, 'Accounts Receivable', 'BS', '1200', null, true, '500.00'],
      [3, 'Undeposited Funds', null, 'Other Current Asset', 'BS', '1499', null, true, '0.00'],
      [4, 'Accounts Payable', null, 'Accounts Payable', 'BS', '2000', null, true, '0.00'],
      [5, 'Opening Balance Equity', null, 'Equity', 'BS', '3000', null, true, '-1000.00'],
      [6, 'Retained Earnings', null, 'Equity', 'BS', '3900', null, true, '0.00'],
      [7, 'Sales', null, 'Income', 'PL', '4000', null, true, '0.00'],
      [8, 'Sales:Consulting', 7, 'Income', 'PL', '4010', null, true, '-1000.00'],
      [9, 'Office Supplies', null, 'Expense', 'PL', '6400', null, true, '250.00'],
      [10, 'Old Expense', null, 'Expense', 'PL', '6900', null, false, '0.00'],
      [11, 'Estimates', null, 'Non-Posting', 'NP', null, null, true, '0.00']] };
    var N = { cols: ['id', 'name', 'kind', 'active', 'company', 'first_name', 'last_name', 'contact', 'email', 'phone', 'alt_phone', 'fax', 'address', 'ship_address', 'terms', 'credit_limit', 'is_1099', 'since', 'stored_balance'], rows: [
      [1, 'Acme Corp', 'Customer', true, 'Acme Corporation', 'Jo', 'Diaz', 'Jo Diaz', 'ap@acme.example', '555-0100', null, '555-0101', ['Acme Corporation', '9 Elm St', 'Dallas, TX 75201'], ['Dock 4', 'Dallas, TX 75202'], 'Net 30', '5000.00', false, '2026-01-01', '500.00'],
      [2, 'Office Depot', 'Vendor', true, 'Office Depot Inc', null, null, null, null, null, null, null, ['PO Box 1', 'Boca Raton, FL 33496'], [], 'Net 15', null, true, '2026-01-01', '0.00'],
      [3, 'Pat Lee', 'Employee', true, null, null, null, null, null, null, null, null, [], [], null, null, false, null, null],
      [4, 'Owner', 'Other', false, null, null, null, null, null, null, null, null, [], [], null, null, false, null, null]] };
    var I = { cols: ['id', 'name', 'kind', 'active', 'description', 'price', 'income_account', 'purchase_description', 'cost', 'expense_account', 'asset_account'], rows: [
      [1, 'Consulting', 'Service', true, 'Consulting hours', '100.00', 'Sales:Consulting', null, null, null, null],
      [2, 'Paper', 'Non-inventory Part', true, 'Copy paper', '9.00', null, 'Copy paper (case)', '6.50', 'Office Supplies', null],
      [3, 'TX Sales Tax', 'Sales Tax Item', true, 'Texas', '8.25%', null, null, null, null, null]] };
    var C = { cols: ['id', 'full_name', 'active'], rows: [[1, 'Dallas', true], [2, 'Dallas:Retail', true], [3, 'Austin', false]] };
    var TM = { cols: ['name', 'due_days', 'discount_days', 'discount_percent', 'due_day', 'active'], rows: [['Net 30', 30, 0, null, 0, true], ['Net 15', 15, 0, null, 0, true], ['10th of month', 0, 0, null, 10, true]] };
    var X = { cols: ['id', 'kind', 'date', 'number', 'name', 'memo', 'total', 'due_date', 'terms', 'voided', 'posted'], rows: [
      [101, 'General Journal', '2026-01-01', 'OB-1', null, 'Opening money', null, null, null, false, true],
      [102, 'Invoice', '2026-02-01', '1001', 'Acme Corp', 'January work', '500.00', '2026-03-03', 'Net 30', false, true],
      [111, 'Invoice', '2026-02-05', '1002', 'Acme Corp', 'Workshop', '500.00', '2026-03-07', 'Net 30', false, true],
      [103, 'Payment', '2026-02-10', 'ACH', 'Acme Corp', null, '500.00', null, null, false, true],
      [104, 'Deposit', '2026-02-11', null, null, null, '500.00', null, null, false, true],
      [105, 'Bill', '2026-03-01', 'B-7', 'Office Depot', 'Paper', '200.00', '2026-03-16', 'Net 15', false, true],
      [106, 'Bill Pmt -Check', '2026-03-15', '2001', 'Office Depot', null, '200.00', null, null, false, true],
      [107, 'Check', '2026-03-20', '2002', 'Office Depot', 'Toner', '50.00', null, null, false, true],
      [108, 'Estimate', '2026-03-22', 'E-1', 'Acme Corp', null, '300.00', null, null, false, false],
      [109, 'Check', '2026-03-25', '2003', 'Office Depot', 'VOID: wrong payee', '0.00', null, null, true, true]] };
    var LC = ['date', 'txn_id', 'kind', 'account_id', 'own', 'name', 'item', 'amount', 'cleared', 'memo', 'class', 'qty', 'rate'];
    var L = { cols: LC, rows: [
      ['2026-01-01', 101, 'General Journal', 1, true, null, null, '1000.00', 'R', 'Owner money in', null, null, null], ['2026-01-01', 101, 'General Journal', 5, false, null, null, '-1000.00', '', null, null, null, null],
      ['2026-02-01', 102, 'Invoice', 2, true, 'Acme Corp', null, '500.00', '', null, null, null, null], ['2026-02-01', 102, 'Invoice', 8, false, 'Acme Corp', 'Consulting', '-500.00', '', 'Strategy sessions, January', 'Dallas:Retail', '5', '100.00'],
      ['2026-02-05', 111, 'Invoice', 2, true, 'Acme Corp', null, '500.00', '', null, null, null, null], ['2026-02-05', 111, 'Invoice', 8, false, 'Acme Corp', 'Consulting', '-500.00', '', 'Workshop day', 'Dallas', '1', '500.00'],
      ['2026-02-10', 103, 'Payment', 3, true, 'Acme Corp', null, '500.00', '', null, null, null, null], ['2026-02-10', 103, 'Payment', 2, false, 'Acme Corp', null, '-500.00', '', null, null, null, null],
      ['2026-02-11', 104, 'Deposit', 1, true, null, null, '500.00', 'C', null, null, null, null], ['2026-02-11', 104, 'Deposit', 3, false, 'Acme Corp', null, '-500.00', '', null, null, null, null],
      ['2026-03-01', 105, 'Bill', 4, true, 'Office Depot', null, '-200.00', '', null, null, null, null], ['2026-03-01', 105, 'Bill', 9, false, 'Office Depot', null, '200.00', '', 'Paper for Q1', 'Austin', null, null],
      ['2026-03-15', 106, 'Bill Pmt -Check', 1, true, 'Office Depot', null, '-200.00', '', null, null, null, null], ['2026-03-15', 106, 'Bill Pmt -Check', 4, false, 'Office Depot', null, '200.00', '', null, null, null, null],
      ['2026-03-20', 107, 'Check', 1, true, 'Office Depot', null, '-50.00', '', null, null, null, null], ['2026-03-20', 107, 'Check', 9, false, null, null, '50.00', '', 'Toner cartridges', null, null, null],
      ['2026-03-22', 108, 'Estimate', 11, true, 'Acme Corp', 'Consulting', '300.00', '', null, null, null, null],
      ['2026-03-25', 109, 'Check', 1, true, 'Office Depot', null, '0.00', '', null, null, null, null], ['2026-03-25', 109, 'Check', 9, false, null, null, '0.00', '', null, null, null, null]] };
    // the payment paid invoice 1002, not the older 1001 of the same amount; the bill payment paid bill B-7
    var K = { cols: ['txn_id', 'other_id', 'relation', 'amount'], rows: [[103, 111, 'applied_to', '500.00'], [106, 105, 'applied_to', '200.00']] };
    return { format: 'vaultbook-qbw', version: 1,
      info: { name: 'Riverside Consulting', legal_name: 'Riverside Consulting LLC', address_lines: ['1 River Rd', 'Austin, TX 78701'], phone: '555-0199', email: 'books@riverside.example',
        started: '2026-01-01', version_year: 2024, version_update: 6, edition: 'Pro' }, fiscal_year_start_month: 7,
      accounts: A, names: N, items: I, classes: C, terms: TM, transactions: X, ledger: L, links: K,
      check: { compared: [{ what: 'accounts with the balance QuickBooks keeps', looked_at: 11, agreed: 11 }, { what: 'yearly figures that QuickBooks worked out', looked_at: 3, agreed: 2 }], findings: [] } };
  }

  OB.qbwSample = raw;   // the browser test (tests/dev/qbw_ui.py) uses the same synthetic company

  test('QW-01 company file → model: account types, sub-accounts, numbers, inactive, special accounts, expected balances from the postings, names by kind, company details', function () {
    var m = OB.qbw.toModel(raw(), 'Riverside.QBW'), a = {};
    m.accounts.forEach(function (r) { a[r.NAME] = r; });
    eq(a.Checking.ACCNTTYPE, 'BANK'); eq(a.Checking.ACCNUM, '1000'); eq(a.Checking.DESC, 'Main account'); eq(a['Sales:Consulting'].ACCNTTYPE, 'INC');
    eq(a['Old Expense'].HIDDEN, 'Y'); eq(a.Estimates.ACCNTTYPE, 'NONPOSTING');
    eq(a['Opening Balance Equity'].EXTRA, 'OPENBAL'); eq(a['Retained Earnings'].EXTRA, 'RETEARNINGS'); eq(a['Undeposited Funds'].EXTRA, 'UNDEPOSIT');
    eq(a.Checking.OBAMOUNT, '1250.00', 'bank: sum of its postings'); eq(a['Accounts Receivable'].OBAMOUNT, '500.00'); eq(a['Opening Balance Equity'].OBAMOUNT, '-1000.00', 'credit −');
    eq(a['Retained Earnings'].OBAMOUNT, undefined, 'retained earnings comes from the years’ profit'); eq(a.Sales.OBAMOUNT, undefined, 'P&L accounts are not compared');
    eq(m.customers.length, 1); eq(m.customers[0].NAME, 'Acme Corp'); eq(m.customers[0].COMPANYNAME, 'Acme Corporation'); eq(m.customers[0].EMAIL, 'ap@acme.example');
    eq(m.vendors[0].NAME, 'Office Depot'); eq(m.employees[0].NAME, 'Pat Lee'); eq(m.others[0].NAME, 'Owner'); eq(m.others[0].HIDDEN, 'Y');
    eq(m.company.name, 'Riverside Consulting'); eq(m.company.legalName, 'Riverside Consulting LLC'); eq(m.company.address, '1 River Rd\nAustin, TX 78701'); eq(m.company.fiscalYearStartMonth, 7);
    ok(/QuickBooks Desktop 2024 R6 company file/.test(m.company.product), m.company.product); eq(m.source, 'QuickBooks Desktop company file (.qbw)');
    var c = m.customers[0]; eq(c.BADDR2, '9 Elm St'); eq(c.BADDR3, 'Dallas, TX 75201'); eq(c.SADDR1, 'Dock 4'); eq(c.FIRSTNAME, 'Jo'); eq(c.CONT1, 'Jo Diaz'); eq(c.FAXNUM, '555-0101'); eq(c.TERMS, 'Net 30'); eq(c.LIMIT, '5000.00');
    var v = m.vendors[0]; eq(v.ADDR1, 'PO Box 1'); eq(v['1099'], 'Y'); eq(v.TERMS, 'Net 15');
    eq(m.items[0].NAME, 'Consulting'); eq(m.items[0].INVITEMTYPE, 'SERV'); eq(m.items[0].ACCNT, 'Sales:Consulting'); eq(m.items[0].PRICE, '100.00');
    eq(m.items[1].INVITEMTYPE, 'PART', 'non-inventory part'); eq(m.items[1].COGSACCNT, 'Office Supplies'); eq(m.items[1].COST, '6.50'); eq(m.items[1].PURCHASEDESC, 'Copy paper (case)');
    eq(m.items[2].INVITEMTYPE, 'STAX'); eq(m.items[2].PRICE, '', 'a percentage is not a price');
    eq(m.classes.map(function (x) { return x.NAME + (x.HIDDEN === 'Y' ? '*' : ''); }).join(','), 'Dallas,Dallas:Retail,Austin', 'inactive Austin stays active: a bill uses it');
    ok(m.warnings.some(function (w) { return /Inactive class Austin stays active/.test(w); }), 'and the user is told');
    eq(m.terms[0].STDDUEDAYS, '30'); eq(m.terms[2].TERMSTYPE, '1'); eq(m.terms[2].DAYOFMONTHDUE, '10');
    eq(m.qbwCheck.differ, 0, 'yearly-figure notes are not reported as differences'); eq(m.qbwCheck.looked, 11); eq(m.qbwCheck.agreed, 11);
  });

  test('QW-02 company file → transactions: one per QuickBooks transaction, balanced, the form’s own line first, voided and estimates left out', function () {
    var m = OB.qbw.toModel(raw(), 'Riverside.QBW'), by = {};
    m.txns.forEach(function (t) { by[t.qbTxnId] = t; });
    eq(m.txns.length, 8, '10 transactions less the estimate and the voided check');
    ok(!by['QBW 108'] && !by['QBW 109'], 'estimate and voided check skipped');
    ok(m.warnings.some(function (w) { return /1 voided transaction/.test(w); }), 'voided count noted'); ok(m.warnings.some(function (w) { return /1 estimate/.test(w); }), 'non-posting count noted');
    m.txns.forEach(function (t) { eq(U.sum(t.rows, function (r) { return r.amount; }), 0, t.qbType + ' ' + t.qbTxnId + ' balances'); });
    var inv = by['QBW 102']; eq(inv.qbType, 'Invoice'); eq(inv.num, '1001'); eq(inv.name, 'Acme Corp'); eq(inv.dueDate, '2026-03-03'); eq(inv.memo, 'January work');
    eq(inv.rows[0].account, 'Accounts Receivable', 'own line first'); eq(inv.rows[0].amount, 50000); eq(inv.rows[1].account, 'Sales:Consulting'); eq(inv.rows[1].amount, -50000); eq(inv.rows[1].item, 'Consulting');
    eq(inv.rows[1].memo, 'Strategy sessions, January'); eq(inv.rows[1].cls, 'Dallas:Retail'); eq(inv.rows[1].qty, 5); eq(inv.rows[1].price, 10000); eq(inv.terms, 'Net 30');
    eq(JSON.stringify(by['QBW 103'].links), JSON.stringify([{ txnId: 'QBW 111', amount: 50000 }]), 'payment says which invoice it paid');
    eq(JSON.stringify(by['QBW 106'].links), JSON.stringify([{ txnId: 'QBW 105', amount: 20000 }])); eq(m.qbwLinks, 2);
    eq(by['QBW 106'].qbType, 'Bill Pmt -Check'); eq(by['QBW 107'].rows[0].amount, -5000);
    eq(m.txns[0].date, '2026-01-01'); eq(m.txns[m.txns.length - 1].num, '2002', 'date order');
  });

  test('QW-03 import into a new company: documents, payment applied, balances tie to the file, nothing left as an opening entry', function () {
    var b, p;
    return OB.Book.create(new OB.MemoryAdapter(), { name: 'Riverside Consulting' }).then(function (x) {
      b = x; var Q = OB.qbimport;
      var model = Q.read([{ name: 'Riverside.QBW', text: '', qbw: raw() }]);
      eq(model.source, 'QuickBooks Desktop company file (.qbw)'); eq(model.files[0].kind, 'qbw'); ok(/8 transactions/.test(model.files[0].label), model.files[0].label);
      p = Q.plan(model, b, {});
      eq(p.errors.length, 0, p.errors.join(' | '));
      eq(p.preview.transactions, 8); eq(p.preview.applications.linked, 2, 'both payments applied by QuickBooks\u2019 own links');
      eq(p.preview.kinds.invoice, 2); eq(p.preview.kinds.payment, 1); eq(p.preview.kinds.deposit, 1); eq(p.preview.kinds.bill, 1); eq(p.preview.kinds.billPayment, 1); eq(p.preview.kinds.check, 1); eq(p.preview.kinds.journal, 1);
      ok(!p.preview.openingEntry, 'every balance is explained by the transactions');
      return b.importBundle(p.bundle);
    }).then(function () {
      var cmp = OB.qbimport.compareBalances(b, p.expected);
      ok(cmp.ok, 'every account balance equals the company file: ' + JSON.stringify(cmp.rows.filter(function (r) { return !r.ok; })));
      ok(cmp.rows.length >= 4, 'balance-sheet accounts compared');
      var ck = b.accounts.find(function (a) { return a.name === 'Checking'; }); eq(b.accountBalance(ck.id), 125000, 'Checking 1,250.00');
      eq(b.accountBalance(b.sys('AR').id), 50000, 'A/R 500.00');
      var i1 = b.transactions.find(function (t) { return t.type === 'invoice' && t.number === '1001'; }), i2 = b.transactions.find(function (t) { return t.type === 'invoice' && t.number === '1002'; });
      eq(b.openBalanceAsOf(i2, '2026-12-31'), 0, 'invoice 1002 paid, as in QuickBooks'); eq(b.openBalanceAsOf(i1, '2026-12-31'), 50000, 'invoice 1001 still open (the older one of the same amount)');
      var bill = b.transactions.find(function (t) { return t.type === 'bill'; }); eq(b.openBalanceAsOf(bill, '2026-12-31'), 0, 'bill paid');
      eq(i1.lines[0].description, 'Strategy sessions, January', 'line memo'); ok(i1.lines[0].classId && b.classes.find(function (c) { return c.id === i1.lines[0].classId; }).name === 'Retail', 'line class (Dallas:Retail)');
      eq(i1.lines[0].qty, 5); eq(i1.lines[0].rate, 10000);
      var acme = b.contacts.find(function (c) { return c.name === 'Acme Corp'; }); ok(/9 Elm St/.test(acme.address) && /Dock 4/.test(acme.shipAddress), 'addresses: ' + acme.address + ' / ' + acme.shipAddress); eq(acme.terms, 30);
      ok(b.contacts.find(function (c) { return c.name === 'Office Depot'; }).is1099, '1099 vendor');
      ok(/QuickBooks Invoice 1001/.test(i1.importRef) && /TxnID QBW 102/.test(i1.importRef), i1.importRef);
      var line = i1.lines[0]; ok(line.itemId && b.itemById[line.itemId].name === 'Consulting', 'item kept on the invoice line');
      ok(b.accounts.find(function (a) { return a.name === 'Consulting'; }).parentId, 'sub-account under Sales');
      eq(b.checkIntegrity().issues.length, 0, b.checkIntegrity().issues.join(' '));
    });
  });

  test('QW-04 a company file comes with other files: the company file is used, the rest reported; QuickBooks’ own check differences become notes', function () {
    var r = raw(); r.check.compared[0].agreed = 10; r.check.findings = [{ what: 'accounts with the balance QuickBooks keeps', subject: 'Checking', computed: '1250.00', expected: '1200.00', explained: false }];
    var m = OB.qbimport.read([{ name: 'Riverside.QBW', text: '', qbw: r }, { name: 'lists.iif', text: '!ACCNT\tNAME\tACCNTTYPE\nACCNT\tCash\tBANK\n' }]);
    eq(m.source, 'QuickBooks Desktop company file (.qbw)'); eq(m.files.length, 2);
    ok(m.warnings.some(function (w) { return /already holds everything/.test(w); }), 'other files not used');
    ok(m.warnings.some(function (w) { return /10 of 11 accounts with the balance QuickBooks keeps/.test(w); }), 'file check difference noted');
    ok(m.warnings.some(function (w) { return /Checking \(computed 1250\.00, QuickBooks stored 1200\.00\)/.test(w); }), 'finding listed');
    eq(m.qbwCheck.differ, 1);
  });

  test('QW-05 the bundled reader runs here and explains a file that is not a company file; backups are told apart', function () {
    ok(OB.qbw.isQbw('Company.QBW') && !OB.qbw.isQbw('x.qbb'), 'extension'); ok(OB.qbw.isBackup('Company.qbb') && OB.qbw.isBackup('Company.QBM'), 'backup / portable');
    if (!root.__OB_QBW_WASM_B64__ && typeof require === 'function') require('../js/vendor/qbw-reader.js');
    if (!root.__OB_QBW_WASM_B64__) return;   // browser test page without the vendor file
    var junk = new Uint8Array(8192); for (var i = 0; i < junk.length; i++) junk[i] = 7;
    return OB.qbw.read(junk).then(function () { throw new Error('should not read'); }, function (e) {
      ok(/could not be read/.test(e.message) && /not a SQL Anywhere/.test(e.message) && /QuickBooks Desktop 2018 and newer/.test(e.message), e.message);
    });
  });
})(typeof window !== 'undefined' ? window : globalThis);
