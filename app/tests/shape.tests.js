/* VaultBook — report shaping (Total by, Sort by, filters; 1.76). Pure data, no ledger. Loaded by tests/run-node.js and tests/tests.html. */
(function (root) {
  'use strict';
  var OB = root.OB, T = OB.tests = OB.tests || [], X = OB.reportShape;
  function test(name, fn) { T.push({ name: name, fn: fn }); }
  function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || 'Expected equal') + ': expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); }
  function ok(v, msg) { if (!v) throw new Error(msg || 'Expected true'); }

  // A General Ledger-like grid: two accounts, each with a beginning balance and running balance (debit-normal).
  function gl() {
    var cols = [{ label: 'Date', kind: 'text' }, { label: 'Name', kind: 'text' }, { label: 'Debit', kind: 'money' }, { label: 'Credit', kind: 'money' }, { label: 'Balance', kind: 'money' }];
    var d = function (date, name, dr, cr, bal, sec) { return { t: 'data', cells: [date, name, dr ? String(dr / 100) : '', cr ? String(cr / 100) : '', String(bal / 100)], v: [null, null, dr || null, cr || null, bal], sec: sec, dims: { date: date, payee: name, customer: name === 'Vale' ? null : name } }; };
    return { cols: cols, rows: [
      { t: 'head', label: 'Checking' }, { t: 'open', v: [null, null, null, null, 100000] },
      d('2026-01-05', 'Avery', 20000, 0, 120000, 'Checking'), d('2026-01-20', 'Vale', 0, 5000, 115000, 'Checking'), d('2026-02-03', 'Avery', 7000, 0, 122000, 'Checking'),
      { t: 'total' },
      { t: 'head', label: 'Savings' }, { t: 'open', v: [null, null, null, null, 0] },
      d('2026-01-10', 'Brook', 30000, 0, 30000, 'Savings'), d('2026-02-15', 'Avery', 0, 10000, 20000, 'Savings'),
      { t: 'total' }
    ] };
  }

  test('SH-01 parse reads screen amounts in every negative style and refuses text and rounded thousands', function () {
    eq(X.parse('1,234.56'), 123456); eq(X.parse('(1,234.56)'), -123456); eq(X.parse('-12.50'), -1250); eq(X.parse('12.50-'), -1250);
    eq(X.parse('$3,000.00'), 300000); eq(X.parse(''), null); eq(X.parse('–'), null); eq(X.parse('Total'), null); eq(X.parse('1.2K'), null); eq(X.parse('12.5%'), null);
  });

  test('SH-02 colKind: money, quantities, and numbers that must never be added (days, %, numbers)', function () {
    eq(X.colKind('Debit', ['1.00', '', '2.50']), 'money'); eq(X.colKind('Qty', ['3', '4']), 'qty'); eq(X.colKind('Days late', ['3', '14']), 'none');
    eq(X.colKind('Num', ['1001', '1002']), 'none'); eq(X.colKind('Name', ['Avery', 'Vale']), 'text'); eq(X.colKind('% of income', ['12.5', '3.1']), 'none');
  });

  test('SH-03 nothing chosen: the report is left exactly as it is', function () {
    eq(X.shape(gl(), {}), null); eq(X.shape(gl(), { by: '', sort: '' }), null);
  });

  test('SH-04 sort only keeps sections, beginning balances and subtotals, and re-runs the balance from the opening', function () {
    var g = gl(), r = X.shape(g, { sort: 'Debit', desc: true });
    eq(r.mode, 'sort'); eq(r.run, 4, 'Balance is detected as a running balance');
    var data = r.rows.filter(function (x) { return x.t === 'data'; });
    eq(data.map(function (x) { return g.rows[x.i].dims.date; }), ['2026-01-05', '2026-02-03', '2026-01-20', '2026-01-10', '2026-02-15']);
    eq(data.map(function (x) { return x.set[4]; }), [120000, 127000, 122000, 30000, 20000], 'running balance in the new order, ending at each account’s closing');
    eq(r.rows.filter(function (x) { return x.t === 'keep'; }).length, 6, 'heads, openings and totals stay in place');
  });

  test('SH-05 Total by customer regroups rows, totals each group and the grand total ties to the ungrouped report', function () {
    var g = gl(), r = X.shape(g, { by: 'customer' });
    var heads = r.rows.filter(function (x) { return x.t === 'head'; }).map(function (x) { return x.label; });
    eq(heads, ['Avery', 'Brook', 'No customer'], 'groups in name order, rows without a customer last');
    var tots = r.rows.filter(function (x) { return x.t === 'total'; });
    eq(tots[0].label, 'Total Avery'); eq([tots[0].v[2], tots[0].v[3]], [27000, 10000]);
    var grand = tots[tots.length - 1]; ok(grand.grand); eq([grand.v[2], grand.v[3]], [57000, 15000], 'debits and credits equal the report’s');
    eq(grand.v[4], 42000, 'grand balance = total movement (57,000 − 15,000) when regrouped away from accounts');
  });

  test('SH-06 Total by month, quarter and year: buckets in date order with labels', function () {
    var g = gl(), r = X.shape(g, { by: 'month' });
    eq(r.rows.filter(function (x) { return x.t === 'head'; }).map(function (x) { return x.label; }), ['January 2026', 'February 2026']);
    eq(X.period('2026-02-17', 'quarter', { fyMonth: 1 }).label, 'Q1 2026 (Jan – Mar)');
    eq(X.period('2026-02-17', 'quarter', { fyMonth: 7 }).label, 'Q3 FY 2025–26 (Jan – Mar)');
    eq(X.period('2026-02-17', 'year', { fyMonth: 7 }).label, 'FY 2025–26');
    eq(X.period('2026-02-17', 'half').label, 'Feb 16 – Feb 28, 2026');
    eq(X.period('2026-01-07', 'week').label, 'Jan 4 – Jan 10, 2026', 'weeks run Sunday to Saturday');
    eq(X.period('2026-01-20', 'week2', { from: '2026-01-01' }).key, '2026-01-11', 'two-week periods counted from the Sunday before the start date');
    eq(X.period('', 'month').label, 'No date');
  });

  test('SH-07 filters drop rows from every total; Default keeps account sections and their beginning balances', function () {
    var g = gl(), r = X.shape(g, { filters: [['Name', 'eq', 'Avery']] });
    eq(r.mode, 'group'); eq(r.count, 3);
    eq(r.rows.filter(function (x) { return x.t === 'head'; }).map(function (x) { return x.label; }), ['Checking', 'Savings']);
    var opens = r.rows.filter(function (x) { return x.t === 'open'; }); eq(opens.length, 1, 'Savings opened at zero: no line');
    var tots = r.rows.filter(function (x) { return x.t === 'total'; });
    eq(tots[0].v[4], 127000, 'Checking: 1,000.00 + 200.00 + 70.00'); eq(tots[1].v[4], -10000);
    var amt = X.shape(gl(), { filters: [['Debit', 'ge', '70']] }); eq(amt.count, 3, 'amount filter uses the number, not the text');
    var none = X.shape(gl(), { filters: [['Name', 'has', 'zzz']] }); eq(none.count, 0); eq(none.rows.length, 1, 'only the grand total');
  });

  test('SH-08 Total only: one list, one total; choices only offer dimensions the rows carry', function () {
    var g = gl(), r = X.shape(g, { by: 'total', sort: 'Date', desc: true });
    eq(r.rows.filter(function (x) { return x.t === 'head'; }).length, 0);
    eq(r.rows.filter(function (x) { return x.t === 'data'; }).map(function (x) { return g.rows[x.i].dims.date; })[0], '2026-02-15');
    var ids = X.choices(gl()).map(function (c) { return c[0]; });
    ok(ids.indexOf('month') >= 0 && ids.indexOf('customer') >= 0 && ids.indexOf('payee') >= 0, ids.join());
    ok(ids.indexOf('vendor') < 0 && ids.indexOf('class') < 0, 'no vendor or class on these rows');
  });

  test('SH-09 a Balance column that is not a running balance is added up like any amount', function () {
    var cols = [{ label: 'Customer', kind: 'text' }, { label: 'Balance', kind: 'money' }];
    var g = { cols: cols, rows: [{ t: 'data', cells: ['A', '5.00'], v: [null, 500], dims: { customer: 'A' } }, { t: 'data', cells: ['B', '7.00'], v: [null, 700], dims: { customer: 'B' } }, { t: 'total' }] };
    var r = X.shape(g, { by: 'total' }); eq(r.run, -1); eq(r.rows[r.rows.length - 1].v[1], 1200);
  });

  test('SH-10 debit- and credit-normal accounts each keep their own running balance; mixing them leaves Balance blank', function () {
    var cols = [{ label: 'Date', kind: 'text' }, { label: 'Name', kind: 'text' }, { label: 'Debit', kind: 'money' }, { label: 'Credit', kind: 'money' }, { label: 'Balance', kind: 'money' }];
    var d = function (date, name, dr, cr, bal) { return { t: 'data', cells: [date, name, '', '', ''], v: [null, null, dr || null, cr || null, bal], dims: { date: date, customer: name } }; };
    var mk = function () { return { cols: cols.map(function (c) { return { label: c.label, kind: c.kind }; }), rows: [
      { t: 'head', label: 'Sales' }, d('2026-01-02', 'A', 0, 500, 500), d('2026-01-03', 'B', 0, 300, 800), d('2026-01-04', 'A', 100, 0, 700), { t: 'total' },
      { t: 'head', label: 'Rent' }, d('2026-01-02', 'A', 900, 0, 900), d('2026-01-09', 'B', 0, 50, 850), { t: 'total' }] }; };
    var g = mk(), r = X.shape(g, { sort: 'Debit', desc: true });
    var bal = r.rows.filter(function (x) { return x.t === 'data'; }).map(function (x) { return x.set[4]; });
    eq(bal, [-100, 400, 700, 900, 850], 'Sales (credit-normal, from 0): the 100 debit first lowers it; Rent (debit-normal) rises and ends at 850');
    var g2 = mk(), r2 = X.shape(g2, { by: 'customer' });
    ok(r2.rows.filter(function (x) { return x.t === 'data'; }).every(function (x) { return x.set[4] === null; }), 'balance blank once accounts of both kinds are mixed');
    eq(r2.rows[r2.rows.length - 1].v[4], null, 'and no grand balance');
  });
})(typeof window !== 'undefined' ? window : global);
