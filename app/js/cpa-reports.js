/* VaultBook — CPA report engine (1.69.0).
 * Statements, trial-balance variants, tax workpapers and review reports for accountants.
 * Every figure comes from the one calculation path (R.entries / R.trialBalance / R.netIncome / R.cashFlow,
 * DEC-013); nothing here writes to the books. Amounts are integer cents.
 */
(function (root) {
  'use strict';
  var OB = root.OB, U = OB.util, S = OB.schema, R = OB.reports, Book = OB.Book;

  var cashAcc = function (book, a) { var u = book.sys('UNDEP'); return !!(S.TYPE[a.type].cash || (u && a.id === u.id)); };
  var at = function (ent, id, to) { return R.rawSum(ent[id], null, to); };
  var inRange = function (ent, id, from, to) { return R.rawSum(ent[id], from, to); };
  var DIST_RE = /draw|distribut|dividend/i;
  var fyStart = function (book, d) { return U.fiscalYearStart(d, book.company.fiscalYearStartMonth || 1); };

  /* ---------- Trial balance variants ---------- */

  /** Comparative trial balance: net balance (debit +) at two dates and the change. */
  R.tbCompare = function (book, opts) {
    var basis = R.basis(book, opts), a = R.trialBalance(book, { asOf: opts.asOf, basis: basis }), b = R.trialBalance(book, { asOf: opts.asOf2, basis: basis });
    var by = {};
    var put = function (r, k) { var row = by[r.accountId] = by[r.accountId] || { accountId: r.accountId, label: r.label, type: r.type, cur: 0, prior: 0 }; row[k] = r.debit - r.credit; };
    a.rows.forEach(function (r) { put(r, 'cur'); }); b.rows.forEach(function (r) { put(r, 'prior'); });
    var rows = book.sortedAccounts().filter(function (x) { return by[x.id]; }).map(function (x) { var r = by[x.id]; r.change = r.cur - r.prior; return r; });
    return { basis: basis, asOf: opts.asOf, asOf2: opts.asOf2, rows: rows,
      cur: { debit: a.totalDebit, credit: a.totalCredit, balanced: a.balanced }, prior: { debit: b.totalDebit, credit: b.totalCredit, balanced: b.balanced } };
  };

  /**
   * Adjusted trial balance worksheet: unadjusted + adjustments = adjusted (the trial balance).
   * Adjustments are the posted journal entries dated from opts.from (never before the fiscal year start) to asOf,
   * optionally only those whose number or memo contains opts.text (e.g. "AJE").
   */
  R.adjustedTB = function (book, opts) {
    var basis = R.basis(book, opts), asOf = opts.asOf, fys = fyStart(book, asOf);
    var from = opts.from && opts.from > fys ? opts.from : fys;
    var q = String(opts.text || '').toLowerCase().trim();
    var jes = book.posted().filter(function (t) { return t.type === 'journal' && t.date >= from && t.date <= asOf && (!q || ((t.number || '') + ' ' + (t.memo || '')).toLowerCase().indexOf(q) >= 0); })
      .sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : 0; });
    var ids = {}; jes.forEach(function (t) { ids[t.id] = 1; });
    var ent = R.entries(book, basis), tb = R.trialBalance(book, { asOf: asOf, basis: basis }), adj = {}, adjTotal = {};
    Object.keys(ent).forEach(function (accId) { (ent[accId] || []).forEach(function (e) { if (ids[e.t.id] && e.t.date >= from && e.t.date <= asOf) { adj[accId] = (adj[accId] || 0) + e.s.amount; adjTotal[e.t.id] = (adjTotal[e.t.id] || 0) + (e.s.amount > 0 ? e.s.amount : 0); } }); });
    var tbBy = {}; tb.rows.forEach(function (r) { tbBy[r.accountId] = r.debit - r.credit; });
    var rows = [];
    book.sortedAccounts().forEach(function (a) {
      var adjd = tbBy[a.id] || 0, ad = adj[a.id] || 0, un = adjd - ad;
      if (!adjd && !ad && !un) return;
      rows.push({ accountId: a.id, label: book.accountLabel(a.id), type: a.type, unadjusted: un, adjustment: ad, adjusted: adjd });
    });
    var dr = function (k) { return U.sum(rows, function (r) { return r[k] > 0 ? r[k] : 0; }); }, cr = function (k) { return U.sum(rows, function (r) { return r[k] < 0 ? -r[k] : 0; }); };
    var totals = {}; ['unadjusted', 'adjustment', 'adjusted'].forEach(function (k) { totals[k] = { debit: dr(k), credit: cr(k) }; });
    return { basis: basis, from: from, asOf: asOf, text: q, rows: rows, totals: totals,
      balanced: ['unadjusted', 'adjustment', 'adjusted'].every(function (k) { return totals[k].debit === totals[k].credit; }),
      entries: jes.map(function (t) { return { t: t, date: t.date, number: t.number || '', memo: t.memo || '', amount: adjTotal[t.id] || 0 }; }) };
  };

  /** Post-closing trial balance: balance-sheet accounts only, as if income and expenses were closed to Retained Earnings on asOf. */
  R.postClosingTB = function (book, opts) {
    var basis = R.basis(book, opts), tb = R.trialBalance(book, { asOf: opts.asOf, basis: basis }), re = book.sys('RE');
    var close = 0, by = {};
    tb.rows.forEach(function (r) { if (S.isPL(r.type)) close += r.debit - r.credit; else by[r.accountId] = r.debit - r.credit; });
    var reId = re ? re.id : '__re';
    by[reId] = (by[reId] || 0) + close;
    var rows = [];
    book.sortedAccounts().forEach(function (a) { if (by[a.id]) rows.push({ accountId: a.id, label: book.accountLabel(a.id), type: a.type, debit: by[a.id] > 0 ? by[a.id] : 0, credit: by[a.id] < 0 ? -by[a.id] : 0 }); });
    if (!re && by.__re) rows.push({ accountId: '', label: 'Retained Earnings', type: 'equity', debit: by.__re > 0 ? by.__re : 0, credit: by.__re < 0 ? -by.__re : 0 });
    var td = U.sum(rows, function (r) { return r.debit; }), tc = U.sum(rows, function (r) { return r.credit; });
    return { basis: basis, asOf: opts.asOf, rows: rows, closedToRE: -close, retainedEarningsId: re ? re.id : '', totalDebit: td, totalCredit: tc, balanced: td === tc };
  };

  /* ---------- Equity ---------- */

  /**
   * Statement of changes in equity for [from, to]: each equity account's beginning balance, increases (credits),
   * decreases (debits) and ending balance; Retained Earnings also carries all earlier profit (as the balance sheet
   * shows it) and the period's net income. Totals tie to the balance sheet's total equity at both dates.
   */
  R.equityChanges = function (book, opts) {
    var basis = R.basis(book, opts), from = opts.from, to = opts.to, before = U.addDays(from, -1), ent = R.entries(book, basis), re = book.sys('RE');
    var ni = R.netIncome(book, basis, from, to), niBefore = R.netIncome(book, basis, null, before), niTo = R.netIncome(book, basis, null, to);
    var rows = [];
    book.sortedAccounts(function (a) { return a.type === 'equity'; }).forEach(function (a) {
      var list = ent[a.id] || [], inc = 0, dec = 0;
      list.forEach(function (e) { if (e.t.date >= from && e.t.date <= to) { if (e.s.amount < 0) inc -= e.s.amount; else dec += e.s.amount; } });
      var isRE = re && a.id === re.id;
      var r = { accountId: a.id, label: book.accountLabel(a.id), retained: !!isRE, distribution: DIST_RE.test(a.name), begin: -at(ent, a.id, before) + (isRE ? niBefore : 0), netIncome: isRE ? ni : 0, increases: inc, decreases: dec, end: -at(ent, a.id, to) + (isRE ? niTo : 0) };
      if (r.begin || r.netIncome || r.increases || r.decreases || r.end) rows.push(r);
    });
    if (!re && (niBefore || ni || niTo)) rows.push({ accountId: '', label: 'Retained Earnings', retained: true, distribution: false, begin: niBefore, netIncome: ni, increases: 0, decreases: 0, end: niTo });
    var tot = function (k) { return U.sum(rows, function (r) { return r[k]; }); };
    var totals = { begin: tot('begin'), netIncome: tot('netIncome'), increases: tot('increases'), decreases: tot('decreases'), end: tot('end') };
    totals.rollsForward = totals.begin + totals.netIncome + totals.increases - totals.decreases === totals.end;
    return { basis: basis, from: from, to: to, netIncome: ni, rows: rows, totals: totals };
  };

  /** Statement of retained earnings (from the equity engine), with distributions kept in separate accounts shown as a memo. */
  R.retainedEarnings = function (book, opts) {
    var eq = R.equityChanges(book, opts), re = eq.rows.filter(function (r) { return r.retained; })[0] || { begin: 0, netIncome: eq.netIncome, increases: 0, decreases: 0, end: 0 };
    var dist = eq.rows.filter(function (r) { return r.distribution; });
    return { basis: eq.basis, from: eq.from, to: eq.to, accountId: re.accountId || '', begin: re.begin, netIncome: re.netIncome, otherIncreases: re.increases, otherDecreases: re.decreases, end: re.end,
      rollsForward: re.begin + re.netIncome + re.increases - re.decreases === re.end,
      distributions: dist.map(function (r) { return { accountId: r.accountId, label: r.label, period: r.decreases - r.increases, balance: r.end }; }) };
  };

  /* ---------- Cash flow: direct method ---------- */
  var DIRECT_LINES = [['customers', 'Cash received from customers'], ['otherIncome', 'Other income received (interest and other)'], ['suppliers', 'Cash paid to suppliers and employees'],
    ['liabilities', 'Sales tax, payroll and other operating liabilities paid'], ['interest', 'Interest paid'], ['incomeTax', 'Income taxes paid'], ['otherOp', 'Other operating cash flows']];
  R.DIRECT_LINES = DIRECT_LINES;
  /**
   * Statement of cash flows, direct method. Each transaction that moves cash (bank accounts and Undeposited Funds)
   * is split by the accounts on its other side, so the lines add up exactly to the change in cash. The indirect
   * method (R.cashFlow) supplies the required reconciliation of net income to operating cash.
   */
  R.cashFlowDirect = function (book, opts) {
    var basis = R.basis(book, opts), from = opts.from, to = opts.to, ent = R.entries(book, basis);
    var accum = {};
    (book.company.fixedAssets || []).forEach(function (fa) { if (fa.accumAccountId) accum[fa.accumAccountId] = 1; });
    book.accounts.forEach(function (a) { if (/accumulated\s+(depreciation|amortization)/i.test(a.name)) accum[a.id] = 1; });
    var byTxn = {};
    book.accounts.forEach(function (a) { (ent[a.id] || []).forEach(function (e) { if (e.t.date < from || e.t.date > to) return; (byTxn[e.t.id] = byTxn[e.t.id] || { t: e.t, cash: 0, other: [] }); if (cashAcc(book, a)) byTxn[e.t.id].cash += e.s.amount; else byTxn[e.t.id].other.push({ a: a, amount: e.s.amount }); }); });
    var op = {}, inv = {}, fin = {}, nonCash = [];
    DIRECT_LINES.forEach(function (l) { op[l[0]] = 0; });
    var put = function (sec, a, amt) { var k = a.id; sec[k] = sec[k] || { accountId: a.id, label: book.accountLabel(a.id), amount: 0 }; sec[k].amount += amt; };
    Object.keys(byTxn).forEach(function (id) {
      var x = byTxn[id];
      if (!x.cash) {
        var hits = x.other.filter(function (o) { var s = sectionOf(o.a); return s === 'investing' || s === 'financing'; });
        if (hits.length && x.other.some(function (o) { return sectionOf(o.a) !== sectionOf(hits[0].a); })) nonCash.push({ t: x.t, amount: U.sum(x.other.filter(function (o) { return o.amount > 0; }), function (o) { return o.amount; }) });
        return;
      }
      if (x.t.type === 'journal' && x.t.disposal) { inv.__proceeds = inv.__proceeds || { accountId: '', label: 'Proceeds from sale of fixed assets', amount: 0 }; inv.__proceeds.amount += x.cash; return; }
      x.other.forEach(function (o) {
        var effect = -o.amount, a = o.a, sec = sectionOf(a);
        if (sec === 'investing') return put(inv, a, effect);
        if (sec === 'financing') return put(fin, a, effect);
        op[opLine(a)] += effect;
      });
    });
    function sectionOf(a) {
      if (a.cashFlow) return a.cashFlow;
      if (S.isPL(a.type) || accum[a.id]) return 'operating';
      if (['ar', 'oca', 'ap', 'cc', 'ocl'].indexOf(a.type) >= 0) return 'operating';
      if (a.type === 'fixed' || a.type === 'oa') return 'investing';
      return 'financing';
    }
    function opLine(a) {
      var n = a.name.toLowerCase();
      if (a.type === 'income' || a.type === 'ar') return 'customers';
      if (a.type === 'oi') return 'otherIncome';
      if ((a.type === 'expense' || a.type === 'oe') && /interest/.test(n)) return 'interest';
      if ((a.type === 'expense' || a.type === 'oe') && /income tax/.test(n) && !/payroll/.test(n)) return 'incomeTax';
      if (a.type === 'cogs' || a.type === 'expense' || a.type === 'oe' || a.type === 'ap' || a.type === 'cc') return 'suppliers';
      if (a.type === 'ocl') return 'liabilities';
      return 'otherOp';
    }
    var list = function (o) { return Object.keys(o).map(function (k) { return o[k]; }).filter(function (r) { return r.amount; }); };
    var operating = DIRECT_LINES.map(function (l) { return { key: l[0], label: l[1], amount: op[l[0]] }; }).filter(function (r) { return r.amount; });
    var investing = list(inv), financing = list(fin), sum = function (a) { return U.sum(a, function (r) { return r.amount; }); };
    var ind = R.cashFlow(book, { from: from, to: to, basis: basis });
    var netOp = sum(operating), netInv = sum(investing), netFin = sum(financing);
    return { title: 'Statement of Cash Flows (Direct Method)', basis: basis, from: from, to: to, operating: operating, investing: investing, financing: financing,
      netOperating: netOp, netInvesting: netInv, netFinancing: netFin, netChange: netOp + netInv + netFin, cashBegin: ind.cashBegin, cashEnd: ind.cashEnd,
      reconciles: ind.cashBegin + netOp + netInv + netFin === ind.cashEnd, indirect: ind, nonCash: nonCash.sort(function (a, b) { return a.t.date < b.t.date ? -1 : 1; }) };
  };

  /* ---------- Balance-sheet figures by account type (for ratios and working capital) ---------- */
  function bsFigures(book, basis, asOf) {
    var tb = R.trialBalance(book, { asOf: asOf, basis: basis }), f = { asOf: asOf, by: {}, accounts: [] }, inv = book.sys('INV');
    S.ACCOUNT_TYPES.forEach(function (t) { f.by[t.id] = 0; });
    var nat = function (r) { var raw = r.debit - r.credit; return S.TYPE[r.type].normal === 'D' ? raw : -raw; };
    tb.rows.forEach(function (r) { f.by[r.type] += nat(r); if (S.isBS(r.type)) f.accounts.push({ accountId: r.accountId, label: r.label, type: r.type, amount: nat(r) }); });
    var undep = book.sys('UNDEP');
    f.cash = f.by.bank + (undep ? U.sum(f.accounts.filter(function (x) { return x.accountId === undep.id; }), function (x) { return x.amount; }) : 0);
    f.inventory = U.sum(f.accounts.filter(function (x) { return (inv && x.accountId === inv.id) || (x.type === 'oca' && /inventor/i.test(x.label)); }), function (x) { return x.amount; });
    f.currentAssets = f.by.bank + f.by.ar + f.by.oca;
    f.currentLiabilities = f.by.ap + f.by.cc + f.by.ocl;
    f.totalAssets = f.currentAssets + f.by.fixed + f.by.oa;
    f.totalLiabilities = f.currentLiabilities + f.by.ltl;
    f.equity = f.totalAssets - f.totalLiabilities;
    return f;
  }
  function plFigures(book, basis, from, to) {
    var ent = R.entries(book, basis), f = { from: from, to: to, revenue: 0, cogs: 0, expense: 0, oi: 0, oe: 0, interest: 0, depreciation: 0, incomeTax: 0 };
    book.accounts.forEach(function (a) {
      if (!S.isPL(a.type)) return;
      var raw = inRange(ent, a.id, from, to), v = S.TYPE[a.type].normal === 'D' ? raw : -raw, n = a.name.toLowerCase();
      f[a.type === 'income' ? 'revenue' : a.type] += v;
      if ((a.type === 'expense' || a.type === 'oe') && /interest/.test(n)) f.interest += v;
      if ((a.type === 'expense' || a.type === 'oe') && /depreciat|amortiz/.test(n)) f.depreciation += v;
      if ((a.type === 'expense' || a.type === 'oe') && /income tax/.test(n) && !/payroll/.test(n)) f.incomeTax += v;
    });
    f.grossProfit = f.revenue - f.cogs;
    f.operatingIncome = f.grossProfit - f.expense;
    f.netIncome = f.operatingIncome + f.oi - f.oe;
    f.ebit = f.netIncome + f.interest + f.incomeTax;
    f.days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
    return f;
  }
  R.bsFigures = bsFigures; R.plFigures = plFigures;

  var ratio = function (n, d) { return d ? Math.round(n / d * 100) / 100 : null; };
  var pctOf = function (n, d) { return d ? Math.round(n / d * 1000) / 10 : null; };
  var daysOf = function (n, d, days) { return d > 0 ? Math.round(n / d * days * 10) / 10 : null; };
  function ratioSet(bs, pl) {
    return [
      { group: 'Liquidity', key: 'current', label: 'Current ratio', unit: 'x', value: ratio(bs.currentAssets, bs.currentLiabilities), formula: 'Current assets ÷ current liabilities' },
      { group: 'Liquidity', key: 'quick', label: 'Quick ratio', unit: 'x', value: ratio(bs.cash + bs.by.ar, bs.currentLiabilities), formula: '(Cash + accounts receivable) ÷ current liabilities' },
      { group: 'Liquidity', key: 'cash', label: 'Cash ratio', unit: 'x', value: ratio(bs.cash, bs.currentLiabilities), formula: 'Cash ÷ current liabilities' },
      { group: 'Liquidity', key: 'wc', label: 'Working capital', unit: '$', value: bs.currentAssets - bs.currentLiabilities, formula: 'Current assets − current liabilities' },
      { group: 'Leverage', key: 'de', label: 'Debt to equity', unit: 'x', value: bs.equity > 0 ? ratio(bs.totalLiabilities, bs.equity) : null, formula: 'Total liabilities ÷ total equity (n/m when equity is zero or negative)' },
      { group: 'Leverage', key: 'debt', label: 'Debt ratio', unit: '%', value: pctOf(bs.totalLiabilities, bs.totalAssets), formula: 'Total liabilities ÷ total assets' },
      { group: 'Leverage', key: 'icov', label: 'Interest coverage', unit: 'x', value: pl.interest > 0 ? ratio(pl.ebit, pl.interest) : null, formula: 'EBIT ÷ interest expense (accounts named “interest”)' },
      { group: 'Profitability', key: 'gm', label: 'Gross margin', unit: '%', value: pctOf(pl.grossProfit, pl.revenue), formula: '(Income − cost of goods sold) ÷ income' },
      { group: 'Profitability', key: 'om', label: 'Operating margin', unit: '%', value: pctOf(pl.operatingIncome, pl.revenue), formula: 'Net operating income ÷ income' },
      { group: 'Profitability', key: 'nm', label: 'Net margin', unit: '%', value: pctOf(pl.netIncome, pl.revenue), formula: 'Net income ÷ income' },
      { group: 'Profitability', key: 'roa', label: 'Return on assets', unit: '%', value: pctOf(pl.netIncome, bs.totalAssets), formula: 'Net income for the period ÷ total assets at the end' },
      { group: 'Profitability', key: 'roe', label: 'Return on equity', unit: '%', value: bs.equity > 0 ? pctOf(pl.netIncome, bs.equity) : null, formula: 'Net income for the period ÷ total equity at the end' },
      { group: 'Efficiency', key: 'dso', label: 'Days sales outstanding', unit: 'days', value: daysOf(bs.by.ar, pl.revenue, pl.days), formula: 'Accounts receivable ÷ income × days in the period' },
      { group: 'Efficiency', key: 'dpo', label: 'Days payable outstanding', unit: 'days', value: daysOf(bs.by.ap, pl.cogs + pl.expense, pl.days), formula: 'Accounts payable ÷ (cost of goods sold + expenses) × days in the period' },
      { group: 'Efficiency', key: 'dio', label: 'Days inventory on hand', unit: 'days', value: bs.inventory ? daysOf(bs.inventory, pl.cogs, pl.days) : null, formula: 'Inventory ÷ cost of goods sold × days in the period' },
      { group: 'Efficiency', key: 'at', label: 'Asset turnover', unit: 'x', value: ratio(pl.revenue, bs.totalAssets), formula: 'Income ÷ total assets' }
    ];
  }
  /** Financial ratios at asOf for the 12 months (or opts.from) ending asOf, with the same date a year earlier. */
  R.ratios = function (book, opts) {
    var basis = R.basis(book, opts), asOf = opts.asOf, from = opts.from || U.addDays(U.addMonths(asOf, -12), 1);
    var asOf2 = U.addMonths(asOf, -12), from2 = U.addMonths(from, -12);
    var cur = { bs: bsFigures(book, basis, asOf), pl: plFigures(book, basis, from, asOf) }, prior = { bs: bsFigures(book, basis, asOf2), pl: plFigures(book, basis, from2, asOf2) };
    var a = ratioSet(cur.bs, cur.pl), b = ratioSet(prior.bs, prior.pl);
    a.forEach(function (r, i) { r.prior = b[i].value; });
    return { basis: basis, asOf: asOf, from: from, asOf2: asOf2, from2: from2, ratios: a, cur: cur, prior: prior };
  };
  /** Working capital: current asset and liability accounts at two dates, net working capital and the cash conversion cycle. */
  R.workingCapital = function (book, opts) {
    var basis = R.basis(book, opts), asOf = opts.asOf, asOf2 = opts.asOf2 || U.addMonths(asOf, -12);
    var A = bsFigures(book, basis, asOf), B = bsFigures(book, basis, asOf2);
    var CA = ['bank', 'ar', 'oca'], CL = ['ap', 'cc', 'ocl'], by = {};
    var put = function (f, k) { f.accounts.forEach(function (x) { if (CA.indexOf(x.type) < 0 && CL.indexOf(x.type) < 0) return; var r = by[x.accountId] = by[x.accountId] || { accountId: x.accountId, label: x.label, type: x.type, cur: 0, prior: 0 }; r[k] = x.amount; }); };
    put(A, 'cur'); put(B, 'prior');
    var rows = book.sortedAccounts().filter(function (a) { return by[a.id]; }).map(function (a) { var r = by[a.id]; r.change = r.cur - r.prior; r.current = CA.indexOf(r.type) >= 0 ? 'asset' : 'liability'; return r; });
    var plA = plFigures(book, basis, U.addDays(U.addMonths(asOf, -12), 1), asOf), plB = plFigures(book, basis, U.addDays(U.addMonths(asOf2, -12), 1), asOf2);
    var cycle = function (bs, pl) { var dso = daysOf(bs.by.ar, pl.revenue, pl.days), dpo = daysOf(bs.by.ap, pl.cogs + pl.expense, pl.days), dio = bs.inventory ? daysOf(bs.inventory, pl.cogs, pl.days) : 0;
      return { dso: dso, dio: dio, dpo: dpo, ccc: dso === null || dpo === null || dio === null ? null : Math.round((dso + dio - dpo) * 10) / 10 }; };
    return { basis: basis, asOf: asOf, asOf2: asOf2, rows: rows,
      cur: { ca: A.currentAssets, cl: A.currentLiabilities, nwc: A.currentAssets - A.currentLiabilities, ratio: ratio(A.currentAssets, A.currentLiabilities), cycle: cycle(A, plA) },
      prior: { ca: B.currentAssets, cl: B.currentLiabilities, nwc: B.currentAssets - B.currentLiabilities, ratio: ratio(B.currentAssets, B.currentLiabilities), cycle: cycle(B, plB) } };
  };

  /* ---------- Tax workpapers ---------- */
  // Line numbers follow the 2025 forms; check them against the year's form before filing (as Book.TAX_FORMS).
  var SCHL = [
    ['cash', 'Cash', 'A'], ['ar', 'Trade notes and accounts receivable', 'A'], ['allow', 'Less allowance for bad debts', 'A'], ['inv', 'Inventories', 'A'], ['govt', 'U.S. government obligations', 'A'],
    ['exempt', 'Tax-exempt securities', 'A'], ['oca', 'Other current assets', 'A'], ['loansTo', 'Loans to shareholders / partners', 'A'], ['mortg', 'Mortgage and real estate loans', 'A'], ['invest', 'Other investments', 'A'],
    ['bldg', 'Buildings and other depreciable assets', 'A'], ['accum', 'Less accumulated depreciation', 'A'], ['deplete', 'Depletable assets (net)', 'A'], ['land', 'Land', 'A'],
    ['intang', 'Intangible assets (amortizable only)', 'A'], ['amort', 'Less accumulated amortization', 'A'], ['oa', 'Other assets', 'A'],
    ['ap', 'Accounts payable', 'L'], ['shortDebt', 'Mortgages, notes, bonds payable in less than 1 year', 'L'], ['ocl', 'Other current liabilities', 'L'], ['loansFrom', 'Loans from shareholders / partners', 'L'],
    ['longDebt', 'Mortgages, notes, bonds payable in 1 year or more', 'L'], ['ol', 'Other liabilities', 'L'],
    ['stock', 'Capital stock', 'E'], ['apic', 'Additional paid-in capital', 'E'], ['re', 'Retained earnings', 'E'], ['adjEq', 'Adjustments to shareholders’ equity', 'E'], ['treasury', 'Less cost of treasury stock', 'E'],
    ['capital', 'Partners’ capital accounts', 'E']];
  R.SCHEDULE_L = SCHL;
  var SCHL_NO = {
    '1120S': { cash: '1', ar: '2a', allow: '2b', inv: '3', govt: '4', exempt: '5', oca: '6', loansTo: '7', mortg: '8', invest: '9', bldg: '10a', accum: '10b', deplete: '11', land: '12', intang: '13a', amort: '13b', oa: '14', totalA: '15',
      ap: '16', shortDebt: '17', ocl: '18', loansFrom: '19', longDebt: '20', ol: '21', stock: '22', apic: '23', re: '24', adjEq: '25', treasury: '26', totalLE: '27' },
    '1120': { cash: '1', ar: '2a', allow: '2b', inv: '3', govt: '4', exempt: '5', oca: '6', loansTo: '7', mortg: '8', invest: '9', bldg: '10a', accum: '10b', deplete: '11', land: '12', intang: '13a', amort: '13b', oa: '14', totalA: '15',
      ap: '16', shortDebt: '17', ocl: '18', loansFrom: '19', longDebt: '20', ol: '21', stock: '22', apic: '23', re: '25', adjEq: '26', treasury: '27', totalLE: '28' },
    '1065': { cash: '1', ar: '2a', allow: '2b', inv: '3', govt: '4', exempt: '5', oca: '6', loansTo: '7a', mortg: '7b', invest: '8', bldg: '9a', accum: '9b', deplete: '10', land: '11', intang: '12a', amort: '12b', oa: '13', totalA: '14',
      ap: '15', shortDebt: '16', ocl: '17', loansFrom: '19a', longDebt: '19b', ol: '20', capital: '21', totalLE: '22' }
  };
  var OWNER = /shareholder|stockholder|officer|owner|partner|member/;
  /** Schedule L line for a balance-sheet account: a mapping saved as tax line "L:<key>" wins, otherwise a rule from type and name. */
  R.scheduleLLine = function (book, a, form) {
    var saved = (book.company.taxLines || {})[a.id];
    if (saved && /^L:/.test(saved) && SCHL.some(function (l) { return l[0] === saved.slice(2); })) return { key: saved.slice(2), how: 'mapped' };
    var n = a.name.toLowerCase(), re = book.sys('RE'), obe = book.sys('OBE'), undep = book.sys('UNDEP'), k;
    var partnership = form === '1065' || form === '1040C';
    switch (a.type) {
      case 'bank': k = 'cash'; break;
      case 'ar': k = 'ar'; break;
      case 'oca': k = undep && a.id === undep.id ? 'cash' : /allowance|doubtful/.test(n) ? 'allow' : /inventor/.test(n) ? 'inv' : /loan|note|advance/.test(n) && OWNER.test(n) ? 'loansTo' : /treasury|u\.?s\.? gov/.test(n) ? 'govt' : 'oca'; break;
      case 'fixed': k = /accum.*amort/.test(n) ? 'amort' : /accum/.test(n) ? 'accum' : /^land\b|\bland$/.test(n) ? 'land' : /goodwill|intangible|patent|trademark|copyright/.test(n) ? 'intang' : 'bldg'; break;
      case 'oa': k = /accum.*amort/.test(n) ? 'amort' : /goodwill|intangible|patent|trademark|copyright|organization|start.?up/.test(n) ? 'intang' : /loan|note|advance/.test(n) && OWNER.test(n) ? 'loansTo' : /investment|securit/.test(n) ? 'invest' : 'oa'; break;
      case 'ap': k = 'ap'; break;
      case 'cc': k = 'ocl'; break;
      case 'ocl': k = OWNER.test(n) && /loan|note|advance|due to/.test(n) ? 'loansFrom' : /note|loan|line of credit|mortgage|current portion/.test(n) ? 'shortDebt' : 'ocl'; break;
      case 'ltl': k = OWNER.test(n) ? 'loansFrom' : /note|loan|mortgage|bond/.test(n) ? 'longDebt' : 'ol'; break;
      case 'equity':
        if (partnership) { k = 'capital'; break; }
        k = re && a.id === re.id ? 're' : DIST_RE.test(n) ? 're' : /treasury/.test(n) ? 'treasury' : /paid.?in|apic|contribut|investment/.test(n) ? 'apic' : /stock/.test(n) ? 'stock' : obe && a.id === obe.id ? 're' : 'adjEq'; break;
      default: k = '';
    }
    return { key: k, how: 'auto' };
  };
  /** Schedule L (balance sheets per books) at the beginning (day before the fiscal year starts) and end of the tax year ending asOf. */
  R.scheduleL = function (book, opts) {
    var basis = R.basis(book, opts), form = book.company.taxForm || '', asOf = opts.asOf, fys = fyStart(book, asOf), begin = U.addDays(fys, -1);
    var nums = SCHL_NO[form] || SCHL_NO['1120S'], partnership = form === '1065' || form === '1040C', ent = R.entries(book, basis), re = book.sys('RE');
    var dates = [begin, asOf], niTo = dates.map(function (d) { return R.netIncome(book, basis, null, d); });
    var lines = {}; SCHL.forEach(function (l) { lines[l[0]] = { key: l[0], no: nums[l[0]] || '', label: l[1], side: l[2], amounts: [0, 0], accounts: [] }; });
    var auto = 0;
    book.sortedAccounts(function (a) { return S.isBS(a.type); }).forEach(function (a) {
      var nat = S.TYPE[a.type].normal === 'D' ? 1 : -1;
      var vals = dates.map(function (d, i) { var raw = at(ent, a.id, d), v = S.TYPE[a.type].cls === 'asset' ? raw : -raw; if (re && a.id === re.id) v += niTo[i]; return v; });
      if (!vals[0] && !vals[1]) return;
      var m = R.scheduleLLine(book, a, form); if (!m.key) return;
      if (m.how === 'auto') auto++;
      var L = lines[m.key]; L.amounts[0] += vals[0]; L.amounts[1] += vals[1]; L.accounts.push({ accountId: a.id, label: book.accountLabel(a.id), amounts: vals, how: m.how, normal: nat });
    });
    if (!re && (niTo[0] || niTo[1])) { var L = lines[partnership ? 'capital' : 're']; L.amounts[0] += niTo[0]; L.amounts[1] += niTo[1]; L.accounts.push({ accountId: '', label: 'Net income not yet closed', amounts: niTo.slice(), how: 'auto' }); }
    var keys = SCHL.map(function (l) { return l[0]; }).filter(function (k) { return partnership ? ['stock', 'apic', 're', 'adjEq', 'treasury'].indexOf(k) < 0 : k !== 'capital'; });
    var out = keys.map(function (k) { return lines[k]; });
    var sum = function (side, i) { return U.sum(out.filter(function (l) { return l.side === side; }), function (l) { return l.amounts[i]; }); };
    var totals = { assets: [sum('A', 0), sum('A', 1)], le: [sum('L', 0) + sum('E', 0), sum('L', 1) + sum('E', 1)] };
    return { basis: basis, form: form, formLabel: Book.TAX_FORMS && Book.TAX_FORMS[form] ? Book.TAX_FORMS[form].label : 'No tax form chosen', applies: !!SCHL_NO[form],
      dates: dates, lines: out, totals: totals, totalNos: { assets: nums.totalA, le: nums.totalLE }, autoMapped: auto,
      balanced: [0, 1].map(function (i) { return totals.assets[i] === totals.le[i]; }) };
  };

  /**
   * Book-to-tax differences for [from, to] (the tax year): the items VaultBook can identify from the books.
   * Permanent: federal income tax expense, expenses mapped to "Not deductible", 50% of meals, entertainment, tax-exempt interest.
   * Temporary: book vs. tax (MACRS) depreciation for assets with a separate tax method.
   */
  R.bookTax = function (book, opts) {
    var basis = R.basis(book, opts), from = opts.from, to = opts.to, form = book.company.taxForm || '', map = book.company.taxLines || {}, ent = R.entries(book, basis);
    var passThrough = form === '1120S' || form === '1065';
    var ni = R.netIncome(book, basis, from, to), items = [];
    var item = function (key, kind, dir, label, line) { var x = { key: key, kind: kind, dir: dir, label: label, line: line, amount: 0, accounts: [] }; items.push(x); return x; };
    var fed = item('fedtax', 'permanent', 1, 'Federal income tax per books', { '1120': '2' });
    var nded = item('nded', 'permanent', 1, 'Expenses mapped “Not deductible” (penalties, fines, political, other)', { '1120': '5', '1120S': '3', '1065': '4' });
    var meals = item('meals', 'permanent', 1, 'Meals: 50% not deductible', { '1120': '5c', '1120S': '3b', '1065': '4b' });
    var ent100 = item('ent', 'permanent', 1, 'Entertainment: not deductible', { '1120': '5c', '1120S': '3b', '1065': '4b' });
    var depAdd = item('depAdd', 'temporary', 1, 'Book depreciation over tax depreciation', { '1120': '5a', '1120S': '3a', '1065': '4a' });
    var exempt = item('exempt', 'permanent', -1, 'Tax-exempt interest income', { '1120': '7', '1120S': '5a', '1065': '6a' });
    var depLess = item('depLess', 'temporary', -1, 'Tax depreciation over book depreciation', { '1120': '8a', '1120S': '6a', '1065': '7a' });
    book.sortedAccounts(function (a) { return S.isPL(a.type); }).forEach(function (a) {
      var raw = inRange(ent, a.id, from, to); if (!raw) return;
      var n = a.name.toLowerCase(), exp = a.type === 'expense' || a.type === 'oe' || a.type === 'cogs', code = map[a.id] || '', label = book.accountLabel(a.id);
      var add = function (it, amt) { if (amt) { it.amount += amt; it.accounts.push({ accountId: a.id, label: label, amount: amt }); } };
      if (exp && /income tax/.test(n) && !/payroll|state/.test(n) && form === '1120') return add(fed, raw);
      if (exp && passThrough && /charit|donat/.test(n)) return;   // charitable contributions are separately stated on Schedule K, not an M-1 item
      if (exp && code === 'NDED') return add(nded, raw);
      if (exp && (/meal/.test(n) || code === 'C24b')) return add(meals, Math.round(raw / 2));   // "Meals & Entertainment": treated as meals; split entertainment into its own account
      if (exp && /entertain/.test(n)) return add(ent100, raw);
      if (a.type === 'oi' && /tax.?exempt|municipal/.test(n)) return add(exempt, -raw);
    });
    var disposedIn = [];
    (book.company.fixedAssets || []).forEach(function (a) {
      if (!a.taxMethod) return;   // same method for book and tax: no difference
      var inP = function (sch) { return U.sum(sch.filter(function (x) { return x.date >= from && x.date <= to; }), function (x) { return x.amount; }); };
      var bk = inP(Book.depSchedule(a)), tx = inP(Book.depSchedule(Object.assign({}, a, { method: 'MACRS', macrsClass: a.taxClass, salvage: 0 })));
      if (a.disposed && a.disposed >= from && a.disposed <= to) disposedIn.push(a.name);
      var d = bk - tx, lab = a.name + ' (book ' + U.fmt(bk) + ', tax ' + U.fmt(tx) + ')';
      if (d > 0) { depAdd.amount += d; depAdd.accounts.push({ assetId: a.id, label: lab, amount: d }); }
      if (d < 0) { depLess.amount -= d; depLess.accounts.push({ assetId: a.id, label: lab, amount: -d }); }
    });
    var adds = U.sum(items.filter(function (x) { return x.dir > 0; }), function (x) { return x.amount; }), less = U.sum(items.filter(function (x) { return x.dir < 0; }), function (x) { return x.amount; });
    var perm = U.sum(items.filter(function (x) { return x.kind === 'permanent'; }), function (x) { return x.dir * x.amount; }), temp = U.sum(items.filter(function (x) { return x.kind === 'temporary'; }), function (x) { return x.dir * x.amount; });
    return { basis: basis, from: from, to: to, form: form, formLabel: Book.TAX_FORMS && Book.TAX_FORMS[form] ? Book.TAX_FORMS[form].label : 'No tax form chosen', netIncome: ni, items: items, disposedIn: disposedIn,
      additions: adds, subtractions: less, permanent: perm, temporary: temp, taxableIncome: ni + adds - less };
  };

  /** Schedule M-1 layout of R.bookTax for the company's tax form (1120, 1120-S or 1065). */
  R.scheduleM1 = function (book, opts) {
    var bt = R.bookTax(book, opts), f = bt.form, it = {}; bt.items.forEach(function (x) { it[x.key] = x; });
    var L = function (no, label, items, kind) { var amt = U.sum(items, function (x) { return x ? x.amount : 0; }); return { no: no, label: label, amount: amt, items: items.filter(function (x) { return x && x.amount; }), kind: kind || '' }; };
    var lines;
    if (f === '1120S') lines = [L('1', 'Net income (loss) per books', []), L('2', 'Income included on Schedule K not recorded on books this year', []), L('3a', 'Expenses recorded on books not included on Schedule K: depreciation', [it.depAdd]),
      L('3b', 'Travel and entertainment (including nondeductible meals)', [it.meals, it.ent]), L('3', 'Other expenses not included on Schedule K', [it.nded]), L('4', 'Add lines 1 through 3', [], 'sum'),
      L('5a', 'Income recorded on books not included on Schedule K: tax-exempt interest', [it.exempt]), L('6a', 'Deductions on Schedule K not charged against book income: depreciation', [it.depLess]),
      L('7', 'Add lines 5 and 6', [], 'sum'), L('8', 'Income (loss) (Schedule K, line 18): line 4 less line 7', [], 'total')];
    else if (f === '1065') lines = [L('1', 'Net income (loss) per books', []), L('2', 'Income included on Schedule K not recorded on books this year', []), L('3', 'Guaranteed payments (other than health insurance)', []),
      L('4a', 'Expenses recorded on books not included on Schedule K: depreciation', [it.depAdd]), L('4b', 'Travel and entertainment (including nondeductible meals)', [it.meals, it.ent]), L('4', 'Other expenses not included on Schedule K', [it.nded]),
      L('5', 'Add lines 1 through 4', [], 'sum'), L('6a', 'Income recorded on books not included on Schedule K: tax-exempt interest', [it.exempt]), L('7a', 'Deductions on Schedule K not charged against book income: depreciation', [it.depLess]),
      L('8', 'Add lines 6 and 7', [], 'sum'), L('9', 'Income (loss) (Analysis of Net Income (Loss), line 1): line 5 less line 8', [], 'total')];
    else lines = [L('1', 'Net income (loss) per books', []), L('2', 'Federal income tax per books', [it.fedtax]), L('3', 'Excess of capital losses over capital gains', []), L('4', 'Income subject to tax not recorded on books this year', []),
      L('5a', 'Expenses recorded on books not deducted on this return: depreciation', [it.depAdd]), L('5b', 'Charitable contributions over the limit', []), L('5c', 'Travel and entertainment (including nondeductible meals)', [it.meals, it.ent]),
      L('5', 'Other expenses not deducted on this return', [it.nded]), L('6', 'Add lines 1 through 5', [], 'sum'), L('7', 'Income recorded on books not included on this return: tax-exempt interest', [it.exempt]),
      L('8a', 'Deductions on this return not charged against book income: depreciation', [it.depLess]), L('9', 'Add lines 7 and 8', [], 'sum'), L('10', 'Income (Form 1120, page 1, line 28): line 6 less line 9', [], 'total')];
    lines[0].amount = bt.netIncome;
    var first = lines.findIndex(function (x) { return x.kind === 'sum'; }), second = lines.findIndex(function (x, i) { return i > first && x.kind === 'sum'; });
    lines[first].amount = U.sum(lines.slice(0, first), function (x) { return x.amount; });
    lines[second].amount = U.sum(lines.slice(first + 1, second), function (x) { return x.amount; });
    lines[lines.length - 1].amount = lines[first].amount - lines[second].amount;
    return { basis: bt.basis, from: bt.from, to: bt.to, form: f, formLabel: bt.formLabel, applies: f === '1120' || f === '1120S' || f === '1065', lines: lines, bookTax: bt,
      ties: lines[lines.length - 1].amount === bt.taxableIncome };
  };

  /** Schedule M-2 (per books): corporations analyse retained earnings, partnerships the partners' capital accounts. */
  R.scheduleM2 = function (book, opts) {
    var eq = R.equityChanges(book, opts), form = book.company.taxForm || '', partnership = form === '1065' || form === '1040C';
    var sum = function (rows, k) { return U.sum(rows, function (r) { return r[k]; }); };
    var lines;
    if (partnership) {
      var cap = eq.rows.filter(function (r) { return !r.distribution && !r.retained; }), dist = eq.rows.filter(function (r) { return r.distribution; }), re = eq.rows.filter(function (r) { return r.retained; });
      lines = [['1', 'Balance at beginning of year', eq.totals.begin], ['2a', 'Capital contributed: cash and property', sum(cap, 'increases')], ['3', 'Net income (loss) per books', eq.netIncome],
        ['4', 'Other increases', sum(dist, 'increases') + sum(re, 'increases')], ['5', 'Add lines 1 through 4', 0], ['6a', 'Distributions: cash and property', sum(dist, 'decreases')],
        ['7', 'Other decreases', sum(cap, 'decreases') + sum(re, 'decreases')], ['8', 'Add lines 6 and 7', 0], ['9', 'Balance at end of year (line 5 less line 8)', 0]];
      lines[4][2] = lines[0][2] + lines[1][2] + lines[2][2] + lines[3][2]; lines[7][2] = lines[5][2] + lines[6][2]; lines[8][2] = lines[4][2] - lines[7][2];
      return { form: form, kind: 'capital', title: form === '1040C' ? 'Analysis of owner’s equity (Schedule C has no Schedule M-2)' : 'Schedule M-2: Analysis of Partners’ Capital Accounts', from: eq.from, to: eq.to, basis: eq.basis,
        lines: lines.map(function (l) { return { no: l[0], label: l[1], amount: l[2] }; }), ending: eq.totals.end, ties: lines[8][2] === eq.totals.end };
    }
    // retained earnings per books = every equity account Schedule L puts on its retained-earnings line (Retained Earnings,
    // distributions / dividends, Opening Balance Equity unless mapped elsewhere), so line 8 equals Schedule L
    var onRE = function (r) { return r.retained || (r.accountId && book.accById[r.accountId] && R.scheduleLLine(book, book.accById[r.accountId], form || '1120S').key === 're'); };
    var reRows = eq.rows.filter(function (r) { return onRE(r) && !r.distribution; }), dRows = eq.rows.filter(function (r) { return onRE(r) && r.distribution; });
    var begin = sum(reRows, 'begin') + sum(dRows, 'begin'), end = sum(reRows, 'end') + sum(dRows, 'end');
    lines = [['1', form === '1120S' ? 'Balance at beginning of tax year (retained earnings per books)' : 'Balance at beginning of year', begin], ['2', 'Net income (loss) per books', eq.netIncome],
      ['3', 'Other increases', sum(reRows, 'increases') + sum(dRows, 'increases')], ['4', 'Add lines 1, 2 and 3', 0], ['5a', 'Distributions: cash and property', sum(dRows, 'decreases')],
      ['6', 'Other decreases', sum(reRows, 'decreases')], ['7', 'Add lines 5 and 6', 0], ['8', 'Balance at end of year (line 4 less line 7)', 0]];
    lines[3][2] = lines[0][2] + lines[1][2] + lines[2][2]; lines[6][2] = lines[4][2] + lines[5][2]; lines[7][2] = lines[3][2] - lines[6][2];
    return { form: form, kind: 're', title: form === '1120S' ? 'Schedule M-2 workpaper: retained earnings per books (start of the AAA analysis)' : 'Schedule M-2: Analysis of Unappropriated Retained Earnings per Books',
      from: eq.from, to: eq.to, basis: eq.basis, lines: lines.map(function (l) { return { no: l[0], label: l[1], amount: l[2] }; }), ending: end, ties: lines[7][2] === end,
      accounts: reRows.concat(dRows).map(function (r) { return r.label; }) };
  };

  /**
   * 1099-NEC/MISC reconciliation for a calendar year: everything paid to each vendor (bank and card), what the 1099
   * summary reports, and why the rest is left out; flags vendors that may need a 1099 but are not marked, and missing TINs/W-9s.
   */
  R.recon1099 = function (book, opts) {
    var year = String(opts.year), from = year + '-01-01', to = year + '-12-31';
    var all = R.report1099(book, { year: year, includeAll: true }), flagged = R.report1099(book, { year: year });
    var rep = {}; all.rows.forEach(function (r) { rep[r.contactId] = r; });
    var by = {};
    book.posted().forEach(function (t) {
      if (t.date < from || t.date > to || ['check', 'expense', 'billPayment', 'vendorRefund'].indexOf(t.type) < 0) return;
      var v = book.contactById[t.contactId]; if (!v || v.kind !== 'vendor') return;
      var head = book.accById[t.accountId], card = head && head.type === 'cc', amt = t.type === 'vendorRefund' ? -t.total : t.total;
      var r = by[v.id] = by[v.id] || { contactId: v.id, name: v.name, is1099: !!v.is1099, taxId: v.taxId || '', w9: !!v.w9OnFile, bank: 0, card: 0 };
      if (card) r.card += amt; else r.bank += amt;
    });
    Object.keys(rep).forEach(function (id) { if (!by[id]) { var v = book.contactById[id]; by[id] = { contactId: id, name: v.name, is1099: !!v.is1099, taxId: v.taxId || '', w9: !!v.w9OnFile, bank: 0, card: 0 }; } });
    var rows = Object.keys(by).map(function (id) {
      var r = by[id], x = rep[id];
      r.reportable = x ? x.total : 0; r.boxes = x ? x.boxes : {}; r.meets = !!(x && x.meets);
      r.other = r.bank - r.reportable;   // paid from bank to accounts not mapped to a 1099 box (goods, materials, reimbursements)
      r.issues = [];
      if (r.is1099 && r.meets && !String(r.taxId).trim()) r.issues.push('No tax ID');
      if (r.is1099 && r.meets && !r.w9) r.issues.push('No W-9 on file');
      if (!r.is1099 && r.meets) r.issues.push('Not marked as a 1099 vendor but paid over the threshold to 1099 accounts');
      return r;
    }).filter(function (r) { return r.bank || r.card || r.reportable; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
    var t = function (k, f) { return U.sum(rows.filter(f || function () { return true; }), function (r) { return r[k]; }); };
    var flaggedTotal = t('reportable', function (r) { return r.is1099; });
    return { year: year, rows: rows, totals: { bank: t('bank'), card: t('card'), reportable: t('reportable'), other: t('other'), flagged: flaggedTotal },
      summaryTotal: flagged.total, ties: flaggedTotal === flagged.total, review: rows.filter(function (r) { return r.issues.length; }).length };
  };

  /* ---------- Banking and review ---------- */
  function reconciledRefs(book, asOf) {
    var set = {};
    book.reconciliations.forEach(function (r) { if (!r.undone && r.statementDate <= asOf) (r.refs || []).forEach(function (x) { set[x.txnId + ':' + x.i] = r.statementDate; }); });
    return set;
  }
  /** Outstanding checks/payments and deposits in transit per bank account at asOf (not cleared in a reconciliation dated on or before asOf). */
  R.outstandingItems = function (book, opts) {
    var asOf = opts.asOf, rec = reconciledRefs(book, asOf), only = opts.accountId || '';
    var accts = book.sortedAccounts(function (a) { return (a.type === 'bank' || a.type === 'cc') && (!only || a.id === only); });
    var out = accts.map(function (a) {
      var checks = [], deposits = [];
      book.posted().forEach(function (t) {
        if (t.date > asOf) return;
        (t.splits || []).forEach(function (s, i) {
          if (s.accountId !== a.id || !s.amount || rec[t.id + ':' + i]) return;
          var row = { t: t, i: i, date: t.date, type: S.TXN_TYPES[t.type].label, number: t.number || '', name: book.contactLabel ? book.contactLabel(s.contactId || t.contactId) : '', memo: s.memo || t.memo || '', amount: Math.abs(s.amount), days: U.daysBetween ? U.daysBetween(t.date, asOf) : Math.round((Date.parse(asOf) - Date.parse(t.date)) / 86400000) };
          if (s.amount > 0) deposits.push(row); else checks.push(row);
        });
      });
      var sort = function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : 0; };
      checks.sort(sort); deposits.sort(sort);
      var last = book.reconciliations.filter(function (r) { return r.accountId === a.id && !r.undone && r.statementDate <= asOf; }).sort(function (x, y) { return x.statementDate < y.statementDate ? 1 : -1; })[0];
      var balance = book.rawBalance(a.id, asOf), dep = U.sum(deposits, function (r) { return r.amount; }), chk = U.sum(checks, function (r) { return r.amount; });
      return { accountId: a.id, label: book.accountLabel(a.id), type: a.type, bookBalance: balance, checks: checks, deposits: deposits, outstandingChecks: chk, depositsInTransit: dep,
        expectedBank: balance - dep + chk, lastReconciled: last ? last.statementDate : '', lastStatementBalance: last ? last.endingBalance : null };
    }).filter(function (x) { return x.checks.length || x.deposits.length || x.bookBalance; });
    return { asOf: asOf, accounts: out };
  };

  /** Cash position: bank and Undeposited Funds balances, card balances owed, uncleared items, at asOf. */
  R.cashPosition = function (book, opts) {
    var asOf = opts.asOf, os = R.outstandingItems(book, { asOf: asOf }), osBy = {};
    os.accounts.forEach(function (x) { osBy[x.accountId] = x; });
    var undep = book.sys('UNDEP');
    var rows = book.sortedAccounts(function (a) { return a.type === 'bank' || a.type === 'cc' || (undep && a.id === undep.id); }).map(function (a) {
      var raw = book.rawBalance(a.id, asOf), o = osBy[a.id];
      return { accountId: a.id, label: book.accountLabel(a.id), type: a.type, balance: a.type === 'cc' ? -raw : raw, depositsInTransit: o ? o.depositsInTransit : 0, outstanding: o ? o.outstandingChecks : 0, lastReconciled: o ? o.lastReconciled : '' };
    }).filter(function (r) { return r.balance || r.depositsInTransit || r.outstanding; });
    var cash = U.sum(rows.filter(function (r) { return r.type !== 'cc'; }), function (r) { return r.balance; }), cards = U.sum(rows.filter(function (r) { return r.type === 'cc'; }), function (r) { return r.balance; });
    return { asOf: asOf, rows: rows, cash: cash, cards: cards, net: cash - cards };
  };

  /** Daily cash summary: opening cash, receipts, payments and closing cash per day (bank accounts and Undeposited Funds). */
  R.dailyCash = function (book, opts) {
    var from = opts.from, to = opts.to, basis = R.basis(book, opts), ent = R.entries(book, basis), days = {}, open = 0;
    book.accounts.forEach(function (a) {
      if (!cashAcc(book, a)) return;
      open += at(ent, a.id, U.addDays(from, -1));
      (ent[a.id] || []).forEach(function (e) {
        var d = e.t.date; if (d < from || d > to) return;
        var r = days[d] = days[d] || { date: d, receipts: 0, payments: 0, count: 0 };
        if (e.s.amount > 0) r.receipts += e.s.amount; else r.payments -= e.s.amount; r.count++;
      });
    });
    var bal = open, rows = Object.keys(days).sort().map(function (d) { var r = days[d]; r.opening = bal; bal += r.receipts - r.payments; r.closing = bal; return r; });
    return { from: from, to: to, opening: open, closing: bal, receipts: U.sum(rows, function (r) { return r.receipts; }), payments: U.sum(rows, function (r) { return r.payments; }), rows: rows };
  };

  /** Bank and card accounts (and Undeposited Funds) with their last reconciliation, uncleared items and how stale they are. */
  R.unreconciled = function (book, opts) {
    var asOf = opts.asOf, os = R.outstandingItems(book, { asOf: asOf }), osBy = {}, undep = book.sys('UNDEP');
    os.accounts.forEach(function (x) { osBy[x.accountId] = x; });
    var monthEnd = U.monthEnd(U.addMonths(U.monthStart(asOf), -1));
    var rows = book.sortedAccounts(function (a) { return (a.type === 'bank' || a.type === 'cc') && a.active !== false; }).map(function (a) {
      var o = osBy[a.id] || { checks: [], deposits: [], lastReconciled: '' }, items = o.checks.concat(o.deposits);
      var oldest = items.reduce(function (m, r) { return !m || r.date < m ? r.date : m; }, '');
      var issues = [];
      if (!o.lastReconciled && items.length) issues.push('Never reconciled');
      else if (o.lastReconciled && o.lastReconciled < monthEnd) issues.push('Not reconciled through ' + U.fmtDate(monthEnd));
      var stale = items.filter(function (r) { return r.days > 90; }).length;
      if (stale) issues.push(stale + ' item' + (stale === 1 ? '' : 's') + ' uncleared over 90 days');
      return { accountId: a.id, label: book.accountLabel(a.id), lastReconciled: o.lastReconciled || '', uncleared: items.length, unclearedAmount: U.sum(o.deposits, function (r) { return r.amount; }) - U.sum(o.checks, function (r) { return r.amount; }), oldest: oldest, issues: issues };
    });
    var und = null;
    if (undep) {
      var bal = book.rawBalance(undep.id, asOf);
      if (bal) {
        und = { accountId: undep.id, label: book.accountLabel(undep.id), balance: bal };
      }
    }
    return { asOf: asOf, through: monthEnd, rows: rows, undeposited: und, problems: rows.filter(function (r) { return r.issues.length; }).length };
  };

  var SUSPENSE = /suspense|uncategori|ask (my|your|the) accountant|clearing|unclassified|unknown|miscellaneous|to be (classified|sorted)/i;
  /** Suspense, clearing and uncategorized accounts with a balance or activity: what is waiting to be classified. */
  R.suspense = function (book, opts) {
    var asOf = opts.asOf, basis = R.basis(book, opts), ent = R.entries(book, basis), fys = fyStart(book, asOf);
    var sysIds = {}; ['UNCAT_INC', 'UNCAT_EXP'].forEach(function (k) { var a = book.sys(k); if (a) sysIds[a.id] = 1; });
    var rows = book.sortedAccounts(function (a) { return sysIds[a.id] || SUSPENSE.test(a.name); }).map(function (a) {
      var pl = S.isPL(a.type), list = (ent[a.id] || []).filter(function (e) { return e.t.date <= asOf && (!pl || e.t.date >= fys); });
      var raw = U.sum(list, function (e) { return e.s.amount; });
      return { accountId: a.id, label: book.accountLabel(a.id), type: a.type, pl: pl, balance: book.normalSign(a) * raw, count: list.length, oldest: list.length ? list[0].t.date : '', from: pl ? fys : '' };
    }).filter(function (r) { return r.balance || r.count; });
    return { asOf: asOf, rows: rows, total: rows.length };
  };

  /** Transactions a reviewer should look at, each with the reasons it was picked. */
  R.unusual = function (book, opts) {
    var from = opts.from, to = opts.to, min = opts.minRound || 100000, cashIds = {}, revIds = {}, susp = {};
    book.accounts.forEach(function (a) { if (cashAcc(book, a)) cashIds[a.id] = 1; if (a.type === 'income') revIds[a.id] = 1; if (SUSPENSE.test(a.name)) susp[a.id] = 1; });
    ['UNCAT_INC', 'UNCAT_EXP'].forEach(function (k) { var a = book.sys(k); if (a) susp[a.id] = 1; });
    // per-account amount statistics over the 12 months before `to`, for outliers
    var stats = {}, yr = U.addDays(U.addMonths(to, -12), 1);
    book.posted().forEach(function (t) { if (t.date < yr || t.date > to) return; (t.splits || []).forEach(function (s) { if (!s.amount || cashIds[s.accountId]) return; var x = stats[s.accountId] = stats[s.accountId] || { n: 0, sum: 0, sq: 0 }; var v = Math.abs(s.amount); x.n++; x.sum += v; x.sq += v * v; }); });
    var rows = [];
    book.posted().forEach(function (t) {
      if (t.date < from || t.date > to) return;
      var why = [], total = t.total || U.sum((t.splits || []).filter(function (s) { return s.amount > 0; }), function (s) { return s.amount; });
      var dow = new Date(t.date + 'T12:00:00Z').getUTCDay();
      if (total >= min && total % 100000 === 0 && ['journal', 'check', 'expense', 'transfer', 'deposit'].indexOf(t.type) >= 0) why.push('Round amount');
      if ((dow === 0 || dow === 6) && ['journal', 'check', 'transfer'].indexOf(t.type) >= 0) why.push('Dated on a weekend');
      if (t.type === 'journal' && !t.disposal && !t.voidOf && (t.splits || []).some(function (s) { return cashIds[s.accountId]; })) why.push('Journal entry to cash');
      if (t.type === 'journal' && !t.voidOf && (t.splits || []).some(function (s) { return revIds[s.accountId]; })) why.push('Journal entry to income');
      if ((t.splits || []).some(function (s) { return susp[s.accountId] && s.amount; })) why.push('Posted to a suspense or uncategorized account');
      if (['check', 'expense'].indexOf(t.type) >= 0 && !t.contactId && total >= 50000) why.push('Payment with no payee');
      (t.splits || []).some(function (s) {
        var x = stats[s.accountId]; if (!x || x.n < 10 || cashIds[s.accountId]) return false;
        var mean = x.sum / x.n, sd = Math.sqrt(Math.max(0, x.sq / x.n - mean * mean)), v = Math.abs(s.amount);
        if (sd && v > mean + 3 * sd && v >= 50000) { why.push('Unusually large for ' + book.accountLabel(s.accountId)); return true; }
        return false;
      });
      if (why.length) rows.push({ t: t, date: t.date, type: S.TXN_TYPES[t.type].label, number: t.number || '', name: t.contactId && book.contactById[t.contactId] ? book.contactById[t.contactId].name : '', memo: t.memo || '', amount: total, reasons: why });
    });
    rows.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var count = {}; rows.forEach(function (r) { r.reasons.forEach(function (w) { var k = /^Unusually large/.test(w) ? 'Unusually large for its account' : w; count[k] = (count[k] || 0) + 1; }); });
    return { from: from, to: to, rows: rows, byReason: count };
  };

  /** Possible duplicates: same type, same name and same amount within opts.days (7) days; bills also by vendor + bill number. */
  R.duplicates = function (book, opts) {
    var from = opts.from, to = opts.to, days = +opts.days || 7, vendorOnly = opts.scope === 'vendor';
    var VENDOR = ['bill', 'billPayment', 'check', 'expense'];
    var list = book.posted().filter(function (t) { return t.date >= from && t.date <= to && t.total && (!vendorOnly || VENDOR.indexOf(t.type) >= 0) && ['transfer', 'journal'].indexOf(t.type) < 0; })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var groups = [], seen = {};
    var diff = function (a, b) { return Math.abs(Date.parse(b) - Date.parse(a)) / 86400000; };
    list.forEach(function (t, i) {
      if (seen[t.id]) return;
      var g = [t];
      for (var j = i + 1; j < list.length && diff(t.date, list[j].date) <= days; j++) {
        var u = list[j];
        if (!seen[u.id] && u.type === t.type && (u.contactId || '') === (t.contactId || '') && u.total === t.total) g.push(u);
      }
      if (g.length > 1) { g.forEach(function (x) { seen[x.id] = 1; }); groups.push({ reason: 'Same type, name and amount within ' + days + ' days', txns: g }); }
    });
    var byNo = {};
    book.posted().forEach(function (t) { if (t.type !== 'bill' || !t.number || t.date > to) return; var k = t.contactId + '|' + String(t.number).trim().toLowerCase(); (byNo[k] = byNo[k] || []).push(t); });
    Object.keys(byNo).forEach(function (k) { var g = byNo[k]; if (g.length > 1 && g.some(function (t) { return t.date >= from; }) && !g.every(function (t) { return seen[t.id]; })) groups.push({ reason: 'Same vendor and bill number', txns: g }); });
    groups.forEach(function (g) { g.amount = g.txns[0].total; g.name = book.contactById[g.txns[0].contactId] ? book.contactById[g.txns[0].contactId].name : ''; g.type = S.TXN_TYPES[g.txns[0].type].label; });
    return { from: from, to: to, days: days, scope: vendorOnly ? 'vendor' : 'all', groups: groups, count: groups.length };
  };

  var CONTRA = /accum|allowance|doubtful|draw|distribut|dividend|treasury|discount|return|refund|contra/i;
  /** Balances on the wrong side: accounts, customers with credit balances, vendors with debit balances, items below zero. */
  R.negativeBalances = function (book, opts) {
    var asOf = opts.asOf, basis = R.basis(book, opts), tb = R.trialBalance(book, { asOf: asOf, basis: basis });
    var accounts = tb.rows.filter(function (r) { var raw = r.debit - r.credit, normal = S.TYPE[r.type].normal === 'D' ? 1 : -1; return raw * normal < 0 && !CONTRA.test(r.label); })
      .map(function (r) { return { accountId: r.accountId, label: r.label, type: S.TYPE[r.type].label, balance: S.TYPE[r.type].normal === 'D' ? r.debit - r.credit : r.credit - r.debit }; });
    var ar = R.aging(book, { kind: 'customer', asOf: asOf }), ap = R.aging(book, { kind: 'vendor', asOf: asOf });
    var customers = ar.rows.filter(function (r) { return r.total < 0; }).map(function (r) { return { contactId: r.contactId, name: r.name, balance: r.total }; });
    var vendors = ap.rows.filter(function (r) { return r.total < 0; }).map(function (r) { return { contactId: r.contactId, name: r.name, balance: r.total }; });
    var items = [];
    if (R.inventoryValuation) { try { items = (R.inventoryValuation(book, { asOf: asOf }).rows || []).filter(function (r) { return r.qty < 0; }).map(function (r) { return { itemId: r.itemId, name: r.name, qty: r.qty, value: r.value }; }); } catch (e) { items = []; } }
    return { asOf: asOf, accounts: accounts, customers: customers, vendors: vendors, items: items, count: accounts.length + customers.length + vendors.length + items.length };
  };

  /** Posted spending and journal entries in the period with no attachment (receipt, bill, support) at or over opts.min (default $75). */
  R.missingDocs = function (book, opts) {
    var from = opts.from, to = opts.to, min = opts.min === undefined || opts.min === '' ? 7500 : +opts.min, has = {};
    (book.attachments || []).forEach(function (a) { if (!a.deleted) has[a.ownerId] = 1; });
    var TYPES = ['bill', 'check', 'expense', 'ccCredit', 'vendorCredit', 'journal', 'deposit'];
    var rows = book.posted().filter(function (t) { return t.date >= from && t.date <= to && TYPES.indexOf(t.type) >= 0 && !has[t.id] && !t.voidOf && (t.total || 0) >= min; }).map(function (t) {
      var why = ['No attachment'];
      if (t.type === 'journal' && !String(t.memo || '').trim()) why.push('Journal entry with no memo');
      if (['check', 'expense'].indexOf(t.type) >= 0 && !t.contactId) why.push('No payee');
      return { t: t, date: t.date, type: S.TXN_TYPES[t.type].label, number: t.number || '', name: t.contactId && book.contactById[t.contactId] ? book.contactById[t.contactId].name : '', memo: t.memo || '', amount: t.total || 0, reasons: why };
    }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    return { from: from, to: to, min: min, rows: rows, total: U.sum(rows, function (r) { return r.amount; }) };
  };

  var AUDIT_LABEL = { create: 'Created', edit: 'Changed', void: 'Voided', delete: 'Deleted', reconcile: 'Reconciled', close: 'Closing date', 'create-account': 'Account created', 'edit-account': 'Account changed' };
  /** Audit trail: every logged change in the period (by when it happened), with the hash-chain check. */
  R.auditTrail = function (book, opts) {
    var from = opts.from || '0000-01-01', to = opts.to || '9999-12-31', act = opts.action || '';
    var rows = book.audit.filter(function (a) { var d = String(a.ts).slice(0, 10); return d >= from && d <= to && (!act || a.action === act); }).map(function (a) {
      var t = a.txnId ? book.txById[a.txnId] : null;
      return { id: a.id, ts: a.ts, action: a.action, label: AUDIT_LABEL[a.action] || String(a.action || '').replace(/-/g, ' '), summary: a.summary || '', t: t, txnId: a.txnId || '', date: t ? t.date : (a.before && a.before.date) || '', amount: t ? t.total : a.before ? a.before.total : null };
    }).sort(function (a, b) { return a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0; });
    var actions = {}; book.audit.forEach(function (a) { actions[a.action] = 1; });
    var chain = book.verifyAudit ? book.verifyAudit() : null;
    return { from: from, to: to, action: act, rows: rows, actions: Object.keys(actions).sort(), chain: chain };
  };

  /** Chart-of-accounts problems a reviewer fixes before statements and returns are trusted. */
  R.mappingExceptions = function (book, opts) {
    var asOf = opts.asOf, basis = R.basis(book, opts), form = book.company.taxForm || '', map = book.company.taxLines || {}, out = [];
    var tb = R.trialBalance(book, { asOf: asOf, basis: basis }), hasBal = {}; tb.rows.forEach(function (r) { hasBal[r.accountId] = r.debit - r.credit; });
    var ent = R.entries(book, basis), fys = fyStart(book, asOf);
    var add = function (a, issue, fix) { out.push({ accountId: a.id, label: book.accountLabel(a.id), type: S.TYPE[a.type].label, issue: issue, fix: fix }); };
    var nums = {};
    book.accounts.forEach(function (a) { if (a.number) (nums[a.number] = nums[a.number] || []).push(a); });
    book.sortedAccounts().forEach(function (a) {
      var activity = S.isPL(a.type) ? inRange(ent, a.id, fys, asOf) : hasBal[a.id] || 0;
      if (form && S.isPL(a.type) && activity && !map[a.id]) add(a, 'No income tax line (' + form + ')', '#/taxlines');
      if (S.isBS(a.type) && (hasBal[a.id] || 0) && form && SCHL_NO[form]) { var m = R.scheduleLLine(book, a, form); if (m.how === 'auto' && ['oca', 'oa', 'ocl', 'ol', 'adjEq'].indexOf(m.key) >= 0) add(a, 'Schedule L line picked by default: ' + (SCHL.filter(function (l) { return l[0] === m.key; })[0] || ['', m.key])[1], '#/taxlines'); }
      if (a.active === false && (hasBal[a.id] || 0)) add(a, 'Inactive account with a balance of ' + U.fmt(Math.abs(hasBal[a.id]), { symbol: true }), '#/accounts');
      if (!a.number && book.accounts.some(function (x) { return x.number; })) add(a, 'No account number', '#/accounts');
      if (a.number && nums[a.number].length > 1) add(a, 'Account number ' + a.number + ' used more than once', '#/accounts');
      if (a.parentId && book.accById[a.parentId] && S.TYPE[book.accById[a.parentId].type].cls !== S.TYPE[a.type].cls) add(a, 'Sub-account of a different kind of account', '#/accounts');
    });
    var obe = book.sys('OBE');
    if (obe && hasBal[obe.id]) add(obe, 'Opening Balance Equity is not zero (' + U.fmt(Math.abs(hasBal[obe.id]), { symbol: true }) + '); close it to Retained Earnings or capital', '#/accounts');
    if (!form) out.unshift({ accountId: '', label: '(company)', type: '', issue: 'No income tax form chosen, so tax lines and Schedule L cannot be checked', fix: '#/taxlines' });
    return { asOf: asOf, form: form, rows: out };
  };

  /* ---------- Fixed assets ---------- */
  /** Depreciation schedule: each asset's book (and tax, where different) depreciation for every year of its life. */
  R.depreciationSchedule = function (book, opts) {
    var asOf = opts.asOf, year = +asOf.slice(0, 4);
    var assets = (book.company.fixedAssets || []).map(function (a) {
      var sch = Book.depSchedule(a), byYear = {};
      sch.forEach(function (x) { var y = x.date.slice(0, 4); byYear[y] = (byYear[y] || 0) + x.amount; });
      var taxA = a.taxMethod ? Object.assign({}, a, { method: 'MACRS', macrsClass: a.taxClass, salvage: 0 }) : null, taxBy = {};
      if (taxA) Book.depSchedule(taxA).forEach(function (x) { var y = x.date.slice(0, 4); taxBy[y] = (taxBy[y] || 0) + x.amount; });
      var acc = 0, years = Object.keys(byYear).sort().map(function (y) { acc += byYear[y]; return { year: y, amount: byYear[y], accumulated: acc, bookValue: a.cost - acc, tax: taxA ? taxBy[y] || 0 : null }; });
      return { assetId: a.id, name: a.name, inService: a.inService, cost: a.cost, salvage: a.salvage || 0, method: a.method, disposed: a.disposed || '', years: years,
        thisYear: byYear[String(year)] || 0, recorded: book.depreciationRecorded(a.id, asOf) };
    }).sort(function (x, y) { return x.inService < y.inService ? -1 : 1; });
    return { asOf: asOf, year: String(year), assets: assets, thisYear: U.sum(assets, function (a) { return a.thisYear; }) };
  };
  /** Fixed asset rollforward for [from, to]: cost and accumulated depreciation, beginning + additions − disposals = ending. */
  R.assetRollforward = function (book, opts) {
    var from = opts.from, to = opts.to, before = U.addDays(from, -1);
    var rows = (book.company.fixedAssets || []).map(function (a) {
      var gb = book.disposalOf(a, before), ge = book.disposalOf(a, to);
      var costBegin = a.inService <= before && !gb ? a.cost : 0, add = a.inService >= from && a.inService <= to ? a.cost : 0, disp = !gb && ge ? a.cost : 0;
      var accBegin = gb ? 0 : book.depreciationRecorded(a.id, before), accAtDisp = ge && !gb ? book.depreciationRecorded(a.id, ge.date) : 0;
      var accEnd = ge ? 0 : book.depreciationRecorded(a.id, to), dep = accEnd + accAtDisp - accBegin;
      return { assetId: a.id, name: a.name, inService: a.inService, disposed: ge ? ge.date : '', costBegin: costBegin, additions: add, disposals: disp, costEnd: costBegin + add - disp,
        accBegin: accBegin, depreciation: dep, accDisposals: accAtDisp, accEnd: accEnd, nbvEnd: costBegin + add - disp - accEnd };
    }).filter(function (r) { return r.costBegin || r.additions || r.disposals || r.accBegin || r.depreciation; })
      .filter(function (r) { return opts.only === 'additions' ? r.additions : opts.only === 'disposals' ? r.disposals : true; })
      .sort(function (x, y) { return x.inService < y.inService ? -1 : 1; });
    var t = function (k) { return U.sum(rows, function (r) { return r[k]; }); };
    var totals = {}; ['costBegin', 'additions', 'disposals', 'costEnd', 'accBegin', 'depreciation', 'accDisposals', 'accEnd', 'nbvEnd'].forEach(function (k) { totals[k] = t(k); });
    var reg = R.fixedAssets ? R.fixedAssets(book, { asOf: to }).reconcile : null;
    return { from: from, to: to, only: opts.only || '', rows: rows, totals: totals, register: reg };
  };
})(typeof window !== 'undefined' ? window : globalThis);
