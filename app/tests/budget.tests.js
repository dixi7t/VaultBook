/* VaultBook — budget entry and Budget vs. Actuals (1.93.0). Loaded by tests/run-node.js and tests/tests.html. */
(function (root) {
  'use strict';
  var OB = root.OB, U = OB.util, R = OB.reports, B = OB.budget, M = OB.reportModel, T = OB.tests = OB.tests || [];
  function test(name, fn) { T.push({ name: name, fn: fn }); }
  function eq(a, b, msg) { if (a !== b) throw new Error((msg || 'Expected equal') + ': expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); }
  function ok(v, msg) { if (!v) throw new Error(msg || 'Assertion failed'); }
  function acc(b, name) { return b.accounts.find(function (x) { return x.name === name; }).id; }
  var demo = null;
  function book() {
    demo = demo || OB.Book.create(new OB.MemoryAdapter(), OB.demo.companyOptions()).then(function (b) { return OB.demo.populate(b, { today: '2026-12-11', strict: true }).then(function () { return b; }); });
    return demo;
  }
  var bud = function (b) { return b.activeBudgets().find(function (x) { return !x.classId; }); };
  var col = function (st, v, g) { return st.cols.findIndex(function (c) { return c.variant === v && c.group === (g || 0); }); };

  test('BV-01 splitting an amount over months never loses a cent, and leaves the other months alone', function () {
    [100, 1, -333, 99999, 1000001].forEach(function (v) {
      [[1, 1, 1], new Array(12).fill(1), B.newSplit().m, [0, 0, 100]].forEach(function (w) { eq(U.sum(B.allocate(v, w)), v); });
    });
    var r = B.spread([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], [3, 4, 5], 1000);
    eq(r.slice(0, 3).join(), '1,2,3'); eq(r[3] + r[4] + r[5], 1000); eq(r.slice(6).join(), '7,8,9,10,11,12');
    var q = B.spread(null, B.range(0, 11), 120000, { type: 'q', q: [10, 20, 30, 40] });
    eq([0, 3, 6, 9].map(function (k) { return q[k] + q[k + 1] + q[k + 2]; }).join(), '12000,24000,36000,48000');
    ok(!B.splitOk({ type: 'q', q: [25, 25, 25, 24] }) && B.splitOk(B.newSplit()) && B.splitOk(Object.assign(B.newSplit(), { type: 'm' })), 'a split must total 100%');
  });

  test('BV-02 copy a month forward, with a % once or growing each month', function () {
    var row = [10000, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5];
    eq(B.copyForward(row, 0, 3).join(), '10000,10000,10000,10000,5,5,5,5,5,5,5,5');
    eq(B.copyForward(row, 0, 2, { pct: 10 }).slice(0, 4).join(), '10000,11000,11000,5');
    eq(B.copyForward(row, 0, 2, { pct: 10, compound: true }).slice(0, 4).join(), '10000,11000,12100,5');
    eq(B.change(10050, 5, true), 10600); eq(B.change(-10000, 5), -10500);
  });

  test('BV-03 budget CSV: export and import give the same budget; quarters, a year, unknown and bad cells', function () {
    return book().then(function (b) {
      var x = bud(b), res = B.readCsv('\uFEFF' + U.toCSV(B.csvRows(b, x.fyStart, x.amounts)), b, x.fyStart), got = {};
      eq(res.errors.length + res.unknown.length, 0); eq(res.kind, 'month');
      res.rows.forEach(function (r) { var row = new Array(12).fill(0); r.cells.forEach(function (c) { row = B.spread(row, c.months, c.cents); }); got[r.id] = row; });
      Object.keys(x.amounts).forEach(function (id) { eq(got[id].join(), x.amounts[id].join(), b.accById[id].name); });
      eq(B.readCsv(U.toCSV(B.csvRows(b, x.fyStart)), b, x.fyStart).rows.length, 0, 'the blank template changes nothing');
      var q = B.readCsv('Account,Q1,Q2\nServices,"$1,200.50",\nGhost,5,5\nTotal Income,9,9\n', b, x.fyStart);
      eq(q.kind, 'quarter'); eq(q.rows[0].cells.length, 1); eq(q.rows[0].cells[0].cents, 120050); eq(q.unknown.join(), 'Ghost');
      var bad = B.readCsv('Account\tAnnual\nSales\tabc\nSales\t5', b, x.fyStart); eq(bad.kind, 'year'); eq(bad.errors.length, 2, 'bad amount and a repeated account');
      eq(B.readCsv('a,b\n1,2', b, x.fyStart).errors.length, 1);
      eq(B.readCsv('Account,Jul,Jun\nSales,7,6', b, '2026-07-01').rows[0].cells.map(function (c) { return c.months[0] + ':' + c.cents; }).join(), '0:700,11:600', 'fiscal years that start in July');
    });
  });

  test('BV-04 Budget, Actual, Difference $ and %: every line and total ties to the ledger and the budget for each period', function () {
    return book().then(function (b) {
      var x = bud(b);
      [[0, 0], [0, 2], [3, 5], [6, 8], [9, 11], [0, 5], [6, 11], [2, 7], [0, 11]].forEach(function (s) {
        var from = U.addMonths(x.fyStart, s[0]), to = U.monthEnd(U.addMonths(x.fyStart, s[1]));
        var st = R.statement(b, { kind: 'bva', layout: 'diff', from: from, to: to, budgetId: x.id, rows: 'all' }), S = st.sections;
        eq(st.cols.map(function (c) { return c.label; }).join(), 'Budget,Actual,Difference $,Difference %,Flag');
        eq(S.net.cells[1], R.netIncome(b, st.basis, from, to), 'actual net income ' + from);
        var want = 0; Object.keys(x.amounts).forEach(function (id) { var t = b.accById[id].type, v = U.sum(x.amounts[id].slice(s[0], s[1] + 1)); want += t === 'income' || t === 'oi' ? v : -v; });
        eq(S.net.cells[0], want, 'budget net income ' + from);
        R.flattenStatement(st).forEach(function (r) { if (r.cells) { eq(r.cells[2], r.cells[1] - r.cells[0], r.label); if (r.cells[0]) eq(r.cells[3], (r.cells[1] - r.cells[0]) / Math.abs(r.cells[0]) * 100); } });
        [0, 1, 2].forEach(function (i) { eq(S.gross.cells[i], S.income.cells[i] - S.cogs.cells[i]); eq(S.netop.cells[i], S.gross.cells[i] - S.expense.cells[i]); eq(S.net.cells[i], S.netop.cells[i] + S.oi.cells[i] - S.oe.cells[i]); });
        var t = R.statementTotals(st); eq(t.tree.length, 9); eq(t.tree[8].cells[1], S.net.cells[1]);
      });
    });
  });

  test('BV-05 favorable and unfavorable: income above budget is good, costs above budget are not; the limit decides the flag', function () {
    eq(R.budgetFlag(10000, 12000, 1, { v: 10, unit: '%' }), 'Favorable'); eq(R.budgetFlag(10000, 12000, -1, { v: 10, unit: '%' }), 'Unfavorable');
    eq(R.budgetFlag(10000, 8000, 1, { v: 10, unit: '%' }), 'Unfavorable'); eq(R.budgetFlag(10000, 8000, -1, { v: 10, unit: '%' }), 'Favorable');
    eq(R.budgetFlag(10000, 10900, 1, { v: 10, unit: '%' }), ''); eq(R.budgetFlag(0, 500, -1, { v: 10, unit: '%' }), 'Unfavorable', 'no budget is always flagged by %');
    eq(R.budgetFlag(10000, 12000, 1, { v: 20, unit: '$' }), 'Favorable'); eq(R.budgetFlag(10000, 11999, 1, { v: 20, unit: '$' }), ''); eq(R.budgetFlag(5, 5, 1, { v: 10, unit: '%' }), '');
    var d = { tone: true };
    eq(M.condClass({ good: 1 }, 5, d), 'good'); eq(M.condClass({ good: -1 }, 5, d), 'bad'); eq(M.condClass({ good: -1 }, -5, d), 'good'); eq(M.condClass({ good: 1 }, 0, d), ''); eq(M.condClass({ good: 1 }, 5, {}), '');
  });

  test('BV-06 monthly views: one figure per month, one line by month, and the charts add up to the same totals', function () {
    return book().then(function (b) {
      var x = bud(b), o = { kind: 'bva', layout: 'diff', from: '2026-01-01', to: '2026-12-31', budgetId: x.id, flag: { v: 10, unit: '%' } }, full = R.statement(b, o).sections.net.cells;
      var m = R.statement(b, Object.assign({ columns: 'month', show: 'var' }, o));
      eq(m.cols.length, 13); eq(m.cols[0].label, 'Jan 2026'); eq(m.multiHeader, false); eq(m.sections.net.cells[12], full[2]); eq(U.sum(m.sections.net.cells.slice(0, 12)), full[2]);
      var l = R.budgetLine(b, o, 'n:net'); eq(l.tree.length, 13);
      [0, 1, 2].forEach(function (i) { eq(l.tree[12].cells[i], full[i]); eq(U.sum(l.tree.slice(0, 12), function (r) { return r.cells[i]; }), full[i]); });
      eq(R.budgetLine(b, o, 'a:' + acc(b, 'Rent & Lease')).lineLabel.indexOf('Rent & Lease') >= 0, true); eq(R.budgetLine(b, o, 'a:none'), null);
      eq(R.budgetLine(b, Object.assign({}, o, { to: '2026-01-31' }), 'n:net').tree.length, 2, 'one month and its total');
      var s = R.budgetSeries(b, o, ['s:income', 'n:net']); eq(s.points.length, 12); eq(U.sum(s.lines['n:net'].bud), full[0]); eq(U.sum(s.lines['n:net'].cur), full[1]);
    });
  });

  test('BV-07 exports: the PDF, the Excel sheet and the older column set all still work', function () {
    return book().then(function (b) {
      var x = bud(b), o = { kind: 'bva', from: '2026-01-01', to: '2026-06-30', budgetId: x.id, flag: { v: 10, unit: '%' } };
      eq(R.statement(b, o).cols.map(function (c) { return c.variant; }).join(), 'cur,bud,var,pbud', 'callers that do not ask for the new layout are unchanged');
      var st = R.statement(b, Object.assign({ layout: 'diff', compare: ['pbud'] }, o));
      eq(st.cols.map(function (c) { return c.variant; }).join(), 'bud,cur,var,pvar,pbud,flag');
      [st, R.statementTotals(st), R.budgetLine(b, o, 's:expense')].forEach(function (z) {
        var model = M.fromStatement(z, { company: 'X', title: 'Budget vs. Actuals' }), pdf = M.toPdf(model, {}), sheet = M.toSheet(model, {});
        ok(pdf.length > 1000 && OB.xlsx.build([sheet]).length > 1000);
        var net = model.rows[model.rows.length - 1]; ok(/^[+-]/.test(M.cellText(model, net, col(z, 'var'))), 'a difference shows its sign');
      });
    });
  });
})(typeof window !== 'undefined' ? window : globalThis);
