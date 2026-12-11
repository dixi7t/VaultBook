/* VaultBook — Reports Center catalog (1.69.0).
 * The report inventory (115 numbered catalog reports, plus VaultBook's other reports) grouped by business area and mapped onto the
 * report types that actually produce them. Many catalog entries are saved views of one report type (same engine,
 * different filters or columns), so they are listed with what they are based on. Entries that need a module VaultBook
 * does not have yet are listed as "planned" with the reason, never as working reports.
 *
 * Target kinds:
 *   r: report key in UI.REPORTS (p: URL parameters for a view of it)
 *   b: builder preset key (BUILDER below) — a transaction-line view in the Custom report builder
 *   href: another VaultBook screen
 *   defer: reason it is not available yet
 * Pure data and helpers: no DOM, loaded by the app and by the Node tests.
 */
(function (root) {
  'use strict';
  var OB = root.OB = root.OB || {};

  var SECTIONS = [
    { id: 'fs', title: 'Financial Statements', desc: 'Profit and loss, balance sheet, cash flows and equity.' },
    { id: 'gl', title: 'Accounts & Ledger', desc: 'Trial balances, general ledger, journal, audit trail and checks on the books.' },
    { id: 'sales', title: 'Sales & Customers', desc: 'Invoices, receivables aging, collections, customer balances and sales.' },
    { id: 'purch', title: 'Purchases & Vendors', desc: 'Bills, payables aging, vendor balances and vendor payments.' },
    { id: 'exp', title: 'Expenses', desc: 'Spending by account, vendor, department and location.' },
    { id: 'bank', title: 'Banking & Cash', desc: 'Cash position, reconciliation, uncleared items and cash journals.' },
    { id: 'profit', title: 'Profitability', desc: 'Margins, EBITDA and profit by customer, item or class.' },
    { id: 'assets', title: 'Fixed Assets', desc: 'Asset register, depreciation, rollforward and capital spending.' },
    { id: 'inv', title: 'Inventory', desc: 'Valuation, stock, movement and cost of goods sold.' },
    { id: 'stax', title: 'Sales Tax', desc: 'Sales tax liability and returns by agency.' },
    { id: 'ptax', title: 'Payroll & 1099', desc: 'Payroll expense and liabilities, 1099 contractors.' },
    { id: 'itax', title: 'Income Tax', desc: 'Tax lines, Schedule L, M-1, M-2 and book-to-tax differences.' },
    { id: 'plan', title: 'Budgets & Planning', desc: 'Budgets, trends, comparisons, forecasts, ratios and working capital.' },
    { id: 'lists', title: 'Lists', desc: 'Chart of accounts, customers, vendors and products.' }
  ];

  var CASH_IN = ['payment', 'salesReceipt', 'deposit', 'vendorRefund'], CASH_OUT = ['check', 'expense', 'billPayment', 'customerRefund'];
  /** Custom report builder views used by catalog entries (R.builder configurations). */
  var BUILDER = {
    jeRegister: { title: 'Journal Entry Register', txnTypes: ['journal'], columns: ['date', 'number', 'account', 'memo', 'debit', 'credit'], groupBy: '', sortBy: 'date' },
    custPayments: { title: 'Customer Payment History', accountTypes: ['bank', 'oca'], txnTypes: ['payment', 'salesReceipt'], groupBy: 'name', columns: ['date', 'type', 'number', 'account', 'memo', 'debit'] },
    badDebt: { title: 'Bad Debt and Write-Off Report', accountTypes: ['expense', 'oe', 'income'], text: 'bad debt', groupBy: 'name', columns: ['date', 'type', 'number', 'account', 'memo', 'amount'] },
    vendPayments: { title: 'Vendor Payment History', accountTypes: ['bank', 'cc'], txnTypes: ['billPayment', 'check', 'expense'], groupBy: 'name', columns: ['date', 'type', 'number', 'account', 'memo', 'credit'] },
    bankRegister: { title: 'Bank Transaction Register', accountTypes: ['bank'], groupBy: 'account', columns: ['date', 'type', 'number', 'name', 'memo', 'debit', 'credit', 'balance', 'cleared'] },
    cashDisb: { title: 'Cash Disbursements Journal', accountTypes: ['bank'], txnTypes: CASH_OUT, columns: ['date', 'type', 'number', 'name', 'account', 'memo', 'split', 'credit'] },
    cashReceipts: { title: 'Cash Receipts Journal', accountTypes: ['bank', 'oca'], txnTypes: CASH_IN, text: '', columns: ['date', 'type', 'number', 'name', 'account', 'memo', 'split', 'debit'] },
    expSummary: { title: 'Expense Summary', accountTypes: ['cogs', 'expense', 'oe'], groupBy: 'account', summary: true },
    expByCategory: { title: 'Expense by Category', accountTypes: ['cogs', 'expense', 'oe'], groupBy: 'account', columns: ['date', 'type', 'number', 'name', 'memo', 'amount'] },
    capex: { title: 'Capital Expenditure Report', accountTypes: ['fixed', 'oa'], txnTypes: ['bill', 'check', 'expense', 'journal', 'transfer'], groupBy: 'account', columns: ['date', 'type', 'number', 'name', 'memo', 'debit', 'credit'] },
    invMovement: { title: 'Inventory Movement', text: 'inventory asset', accountTypes: ['oca'], groupBy: 'month', columns: ['date', 'type', 'number', 'name', 'memo', 'debit', 'credit', 'balance'] },
    invAdjust: { title: 'Inventory Adjustment Report', txnTypes: ['invAdjust'], columns: ['date', 'number', 'account', 'memo', 'debit', 'credit'] },
    cogs: { title: 'Cost of Goods Sold Detail', accountTypes: ['cogs'], groupBy: 'account', columns: ['date', 'type', 'number', 'name', 'memo', 'amount'] },
    payrollExp: { title: 'Payroll Expense Summary', accountTypes: ['expense', 'cogs'], text: 'payroll', groupBy: 'account', summary: true },
    payrollLiab: { title: 'Payroll Liabilities Activity', accountTypes: ['ocl'], text: 'payroll', groupBy: 'account', columns: ['date', 'type', 'number', 'name', 'memo', 'debit', 'credit', 'balance'] }
  };

  var D = function (n, title, section, target, note) { return { n: n, title: title, section: section, target: target, note: note || '' }; };
  var NEEDS = {
    consol: 'Needs multi-company consolidation. Each VaultBook company is a separate, encrypted book; there is no consolidation module yet.',
    fx: 'Needs foreign-currency support. VaultBook books are in US dollars only.',
    notes: 'Needs a financial-statement notes editor (narrative disclosures). Report comments on the P&L and balance sheet are available meanwhile.',
    oci: 'VaultBook has no other-comprehensive-income account type, so comprehensive income would equal net income. Planned with an OCI equity class.',
    restricted: 'Needs a "restricted" flag on bank accounts.',
    taxadj: 'Needs a stored register of manual book-to-tax adjustments (a schema change that needs a versioned migration and backup/restore checks).',
    payrollTax: 'Needs a payroll tax engine. VaultBook records payroll from pay stubs but does not compute payroll tax liabilities by agency.',
    breakeven: 'Needs fixed / variable cost tagging on expense accounts.',
    threeStmt: 'Needs a forecasting module that projects the balance sheet and cash flow, not only profit and loss.'
  };

  var ENTRIES = [
    // A. Core financial statements
    D(1, 'Profit & Loss Statement', 'fs', { r: 'pnl' }),
    D(2, 'Comparative Profit & Loss', 'fs', { r: 'pnl', p: { cmp: 'py,chg,pchg' } }),
    D(3, 'Balance Sheet', 'fs', { r: 'bs' }),
    D(4, 'Comparative Balance Sheet', 'fs', { r: 'bs', p: { cmp: 'py,chg,pchg' } }),
    D(5, 'Statement of Cash Flows – Direct Method', 'fs', { r: 'cfdirect' }),
    D(6, 'Statement of Cash Flows – Indirect Method', 'fs', { r: 'cf' }),
    D(7, 'Statement of Changes in Equity', 'fs', { r: 'equity' }),
    D(8, 'Statement of Retained Earnings', 'fs', { r: 'retained' }),
    D(9, 'Statement of Comprehensive Income', 'fs', { defer: NEEDS.oci }),
    D(10, 'Financial Statement Notes', 'fs', { defer: NEEDS.notes }),
    // B. General ledger
    D(11, 'Trial Balance', 'gl', { r: 'tb' }),
    D(12, 'Comparative Trial Balance', 'gl', { r: 'tbcmp' }),
    D(13, 'Adjusted Trial Balance', 'gl', { r: 'adjtb' }),
    D(14, 'Post-Closing Trial Balance', 'gl', { r: 'pctb' }),
    D(15, 'General Ledger', 'gl', { r: 'gl' }),
    D(16, 'General Journal', 'gl', { r: 'journal' }),
    D(17, 'Journal Entry Register', 'gl', { b: 'jeRegister' }),
    D(18, 'Account Activity', 'gl', { r: 'gl', p: { range: 'fyToDate' } }, 'Pick an account on the General Ledger, or a line on any statement, to see its activity.'),
    D(19, 'Chart of Accounts', 'lists', { r: 'acctlist' }),
    D(20, 'Suspense Account Report', 'gl', { r: 'suspense' }),
    D(21, 'Unposted Journal Entries', 'gl', { same: 22 }, 'VaultBook posts journal entries when they are saved, so there is no unposted state; scheduled entries not yet created are on the recurring list.'),
    D(22, 'Recurring Journal Entry Report', 'gl', { href: '#/recurring' }),
    // C. Receivables
    D(23, 'AR Aging Summary', 'sales', { r: 'araging' }),
    D(24, 'AR Aging Detail', 'sales', { r: 'araging', p: { detail: '1' } }),
    D(25, 'Customer Balance Summary', 'sales', { r: 'custbal' }),
    D(26, 'Customer Balance Detail (transaction statement)', 'sales', { r: 'custdetail' }, 'To print a statement for one customer, open the customer and choose Statement.'),
    D(27, 'Open Invoice Report', 'sales', { r: 'openinv' }),
    D(28, 'Overdue Invoice Report', 'sales', { r: 'collections' }),
    D(29, 'Customer Payment History', 'sales', { b: 'custPayments' }),
    D(30, 'Sales by Customer', 'sales', { r: 'salescust' }),
    D(31, 'Sales by Product/Service', 'sales', { r: 'salesitem' }),
    D(32, 'Bad Debt and Write-Off Report', 'sales', { b: 'badDebt' }, 'Lines posted to accounts named “bad debt”.'),
    // D. Payables
    D(33, 'AP Aging Summary', 'purch', { r: 'apaging' }),
    D(34, 'AP Aging Detail', 'purch', { r: 'apaging', p: { detail: '1' } }),
    D(35, 'Vendor Balance Summary', 'purch', { r: 'vendbal' }),
    D(36, 'Vendor Balance Detail (transaction statement)', 'purch', { r: 'venddetail' }),
    D(37, 'Open Bills Report', 'purch', { same: 41 }),
    D(38, 'Overdue Bills Report', 'purch', { same: 34 }, 'Bills past due are in the aging columns after “Current”.'),
    D(39, 'Vendor Payment History', 'purch', { b: 'vendPayments' }),
    D(40, 'Expenses by Vendor', 'exp', { r: 'expvendor' }),
    D(41, 'Unpaid Bills', 'purch', { r: 'unpaidbills' }),
    D(42, 'Duplicate Vendor Payment Detection', 'purch', { r: 'dupes', p: { scope: 'vendor' } }),
    // E. Banking
    D(43, 'Cash Position Report', 'bank', { r: 'cashpos' }),
    D(44, 'Bank Reconciliation Report', 'bank', { href: '#/reconcile' }, 'Open an account’s reconciliation history and pick a statement for its report.'),
    D(45, 'Outstanding Checks', 'bank', { r: 'outstanding', p: { show: 'checks' } }),
    D(46, 'Deposits in Transit', 'bank', { r: 'outstanding', p: { show: 'deposits' } }),
    D(47, 'Bank Transaction Register', 'bank', { b: 'bankRegister' }),
    D(48, 'Cash Disbursement Report', 'bank', { b: 'cashDisb' }),
    D(49, 'Cash Receipt Report', 'bank', { b: 'cashReceipts' }),
    D(50, 'Daily Cash Summary', 'bank', { r: 'dailycash' }),
    D(51, 'Cash Flow Forecast', 'bank', { r: 'forecast' }),
    D(52, 'Restricted Cash Report', 'bank', { defer: NEEDS.restricted }),
    // F. Expenses & profitability
    D(53, 'Expense Summary', 'exp', { b: 'expSummary' }),
    D(54, 'Expense Detail', 'exp', { r: 'expdetail' }),
    D(55, 'Expense by Category', 'exp', { b: 'expByCategory' }),
    D(56, 'Expense by Vendor', 'exp', { r: 'expvendor' }),
    D(57, 'Expense by Department', 'exp', { r: 'pnl', p: { by: 'class' }, feature: 'classes' }, 'Profit and loss with one column per class; departments and locations are tracked as classes. The expense section is the expense by department.'),
    D(58, 'Expense by Location', 'exp', { same: 57 }),
    D(59, 'Gross Profit Analysis', 'profit', { r: 'pnl', p: { cmp: 'inc' } }),
    D(60, 'Operating Margin Analysis', 'profit', { r: 'pnl', p: { cmp: 'inc,py' } }),
    D(61, 'EBITDA Report', 'profit', { r: 'ebitda' }),
    D(62, 'Adjusted EBITDA', 'profit', { r: 'ebitdaadj' }),
    D(63, 'Customer Profitability', 'profit', { r: 'pnl', p: { by: 'customer' } }),
    D(64, 'Product/Service Profitability', 'profit', { defer: 'Needs cost per item on sales lines: cost of goods sold is posted by account, not by item (except inventory items). Sales by Product/Service shows quantity, amount and average price meanwhile.' }),
    D(65, 'Cost Center Profitability', 'profit', { r: 'pnl', p: { by: 'class' }, feature: 'classes' }),
    // G. Fixed assets and inventory
    D(66, 'Fixed Asset Register', 'assets', { r: 'fixedassets' }),
    D(67, 'Depreciation Schedule', 'assets', { r: 'depsched' }),
    D(68, 'Accumulated Depreciation', 'assets', { same: 66 }),
    D(69, 'Asset Disposal Report', 'assets', { r: 'rollforward', p: { only: 'disposals' } }),
    D(70, 'Asset Rollforward', 'assets', { r: 'rollforward' }),
    D(71, 'Capital Expenditure Report', 'assets', { b: 'capex' }),
    D(72, 'Inventory Valuation', 'inv', { r: 'invval' }),
    D(73, 'Inventory Movement', 'inv', { b: 'invMovement' }),
    D(74, 'Inventory Adjustment', 'inv', { b: 'invAdjust' }),
    D(75, 'Cost of Goods Sold', 'inv', { b: 'cogs' }),
    // H. Tax and compliance
    D(76, 'Sales Tax Liability', 'stax', { r: 'salestax' }),
    D(77, 'Sales Tax by Jurisdiction', 'stax', { r: 'taxagency' }),
    D(78, '1099 Vendor Summary', 'ptax', { r: 't1099', feature: '1099' }),
    D(79, '1099-NEC Reconciliation', 'ptax', { r: 'recon1099', feature: '1099' }),
    D(80, 'Payroll Tax Liability', 'ptax', { b: 'payrollLiab' }, 'Activity in payroll liability accounts. ' + NEEDS.payrollTax),
    D(81, 'Payroll Expense Summary', 'ptax', { b: 'payrollExp' }),
    D(82, 'Book-to-Tax Reconciliation', 'itax', { r: 'booktax' }),
    D(83, 'Schedule L Mapping', 'itax', { r: 'schl' }),
    D(84, 'Schedule M-1 Workpaper', 'itax', { r: 'm1' }),
    D(85, 'Schedule M-2 Workpaper', 'itax', { r: 'm2' }),
    D(86, 'Tax Adjustment Register', 'itax', { defer: NEEDS.taxadj }),
    // I. Management and FP&A
    D(87, 'Budget vs. Actual', 'plan', { r: 'bva', feature: 'budgets' }),
    D(88, 'Budget Variance Analysis', 'plan', { r: 'bva', p: { by: 'month' }, feature: 'budgets' }, 'Amount over budget and % of budget, month by month.'),
    D(89, 'Monthly Financial Trends', 'plan', { r: 'pnl', p: { by: 'month' } }),
    D(90, 'Year-over-Year Comparison', 'plan', { r: 'pnl', p: { cmp: 'py,chg,pchg' } }),
    D(91, 'Month-over-Month Comparison', 'plan', { r: 'pnl', p: { range: 'lastMonth', cmp: 'pp,chg,pchg' } }),
    D(92, 'Rolling 12-Month Financials', 'plan', { r: 'pnl', p: { range: 'last12', by: 'month' } }),
    D(93, 'Departmental P&L', 'plan', { r: 'pnl', p: { by: 'class' }, feature: 'classes' }),
    D(94, 'Forecast vs. Actual', 'plan', { same: 87 }, 'Enter the forecast as a budget, then compare it with actuals.'),
    D(95, 'Scenario Comparison', 'plan', { href: '#/ebitda?tab=scenarios' }),
    D(96, 'Three-Statement Forecast', 'plan', { defer: NEEDS.threeStmt }),
    D(97, 'Working Capital Analysis', 'plan', { r: 'workcap' }),
    D(98, 'Financial Ratios', 'plan', { r: 'ratios' }),
    D(99, 'Break-Even Analysis', 'plan', { defer: NEEDS.breakeven }),
    D(100, 'Management KPI Dashboard', 'plan', { href: '#/snapshot' }),
    // J. Consolidation and CPA review
    D(101, 'Consolidated P&L', 'fs', { defer: NEEDS.consol }),
    D(102, 'Consolidated Balance Sheet', 'fs', { defer: NEEDS.consol }),
    D(103, 'Consolidated Cash Flow', 'fs', { defer: NEEDS.consol }),
    D(104, 'Intercompany Balance Report', 'fs', { defer: NEEDS.consol }),
    D(105, 'Intercompany Elimination Report', 'fs', { defer: NEEDS.consol }),
    D(106, 'Foreign Currency Translation', 'fs', { defer: NEEDS.fx }),
    D(107, 'Entity Comparison', 'fs', { defer: NEEDS.consol }),
    D(108, 'Account Mapping Exceptions', 'itax', { r: 'mapexc' }),
    D(109, 'Unusual Transaction Report', 'gl', { r: 'unusual' }),
    D(110, 'Duplicate Transaction Report', 'gl', { r: 'dupes' }),
    D(111, 'Negative Balance Report', 'gl', { r: 'negbal' }),
    D(112, 'Missing Documentation Report', 'gl', { r: 'missingdocs' }),
    D(113, 'Unreconciled Account Report', 'bank', { r: 'unrec' }),
    D(114, 'Period-End Close Checklist', 'gl', { href: '#/close' }),
    D(115, 'Audit Trail Report', 'gl', { r: 'audittrail' }),
    // Other VaultBook reports (kept, not in the numbered catalog)
    D(0, 'Report Reconciliation (statements tie to the ledger)', 'gl', { r: 'recon' }),
    D(0, 'Voided/Changed Transactions', 'gl', { r: 'changed' }),
    D(0, 'Transaction Detail by Account', 'gl', { r: 'txdetail' }),
    D(0, 'Transaction List by Date', 'gl', { r: 'txlist' }),
    D(0, 'Sales Register', 'sales', { r: 'salesreg' }),
    D(0, 'Purchase Register', 'purch', { r: 'purchreg' }),
    D(0, 'Cash/Bank Book', 'bank', { r: 'bankbook' }),
    D(0, 'Unbilled Costs by Job', 'sales', { r: 'unbilled' }),
    D(0, 'Invoice Payment Days', 'sales', { r: 'paydays' }),
    D(0, 'Customer Contact List', 'lists', { r: 'custlist' }),
    D(0, 'Vendor Contact List', 'lists', { r: 'vendlist' }),
    D(0, '1099 Transaction Detail', 'ptax', { r: 'd1099', feature: '1099' }),
    D(0, 'Income Tax Summary', 'itax', { r: 'taxsum' }),
    D(0, 'Deposit Detail', 'bank', { r: 'depdetail' }),
    D(0, 'Check Detail', 'bank', { r: 'checkdetail' }),
    D(0, 'Missing Checks', 'bank', { r: 'missingchecks' }),
    D(0, 'Inventory Stock Status', 'inv', { r: 'stock' }),
    D(0, 'Product/Service List', 'lists', { r: 'itemlist' }),
    D(0, 'EBITDA dashboard', 'profit', { r: 'ebitdahome' }, 'Non-GAAP measure.'),
    D(0, 'EBITDA Reconciliation from Net Income', 'profit', { r: 'ebitdarecon' }, 'Non-GAAP measure.'),
    D(0, 'EBITDA Margin', 'profit', { r: 'ebitdamargin' }, 'Non-GAAP measure.'),
    D(0, 'EBITDA Year over Year', 'profit', { r: 'ebitdayoy' }, 'Non-GAAP measure.'),
    D(0, 'Trailing Twelve Months (TTM) EBITDA', 'profit', { r: 'ebitdattm' }, 'Non-GAAP measure.'),
    D(0, 'EBITDA Bridge', 'profit', { r: 'ebitdabridge' }, 'Non-GAAP measure.'),
    D(0, 'Budget vs. Actual EBITDA', 'profit', { r: 'ebitdabva', feature: 'budgets' }, 'Non-GAAP measure.'),
    D(0, 'EBITDA by Class', 'profit', { r: 'ebitdaclass', feature: 'classes' }, 'Non-GAAP measure.'),
    D(0, 'EBITDA Forecast and Pro Forma', 'profit', { r: 'ebitdascn' }, 'Non-GAAP measure.'),
    D(0, 'Profit and Loss by Job', 'profit', { r: 'pnljob' }),
    D(0, 'Budget Overview', 'plan', { r: 'budovr', feature: 'budgets' }),
    D(0, 'Profit and Loss as % of Total Income', 'profit', { r: 'pnlpct' }),
    D(0, 'Statement designer (custom statements)', 'fs', { r: 'designer' }),
    D(0, 'Custom report builder', 'gl', { r: 'builder' })
  ];
  ENTRIES.forEach(function (e, i) {
    e.id = e.n ? 'c' + e.n : 'x' + i;
    var t = e.target;
    e.status = t.defer ? 'planned' : t.same ? 'same' : t.href || t.b || (t.p && Object.keys(t.p).length) ? 'view' : 'report';
    e.feature = t.feature || '';
    e.aka = [];
  });
  // a catalog entry that is the same report as another is shown once, under the other's name, and found by both names
  ENTRIES.forEach(function (e) { if (e.target.same) { var o = ENTRIES.filter(function (x) { return x.n === e.target.same; })[0]; o.aka.push(e.title); e.section = o.section; e.feature = o.feature; } });

  var qs = function (o) { return Object.keys(o).filter(function (k) { return o[k] !== undefined && o[k] !== ''; }).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(o[k]); }).join('&'); };
  var Cat = OB.reportCatalog = {
    SECTIONS: SECTIONS, ENTRIES: ENTRIES, BUILDER: BUILDER, NEEDS: NEEDS,
    section: function (id) { return SECTIONS.filter(function (s) { return s.id === id; })[0] || null; },
    byId: function (id) { return ENTRIES.filter(function (e) { return e.id === id; })[0] || null; },
    /** Where an entry opens. reportHref(key) resolves a plain report key (aliases, screens). */
    href: function (e, reportHref) {
      var t = e.target;
      if (t.defer) return '';
      if (t.same) return Cat.href(ENTRIES.filter(function (x) { return x.n === t.same; })[0], reportHref);
      if (t.href) return t.href;
      if (t.b) return '#/builder?' + qs({ preset: t.b });
      if (t.p) return '#/report/' + t.r + '?' + qs(t.p);
      return reportHref ? reportHref(t.r) : '#/report/' + t.r;
    },
    /** "Based on" label for a view: the report type it uses. */
    basedOn: function (e, reports) {
      var t = e.target;
      if (t.b) return 'Custom report builder view';
      if (t.href) return 'VaultBook screen';
      if (t.p && reports && reports[t.r]) return 'View of ' + reports[t.r].title;
      return '';
    },
    counts: function () {
      var c = { total: 0, numbered: 0, report: 0, view: 0, planned: 0, same: 0 };
      ENTRIES.forEach(function (e) { c.total++; if (e.n) { c.numbered++; c[e.status]++; } });
      return c;
    },
    /** Case-insensitive search over title, note, section and number. */
    search: function (q, list) {
      q = String(q || '').toLowerCase().trim(); list = list || ENTRIES.filter(function (e) { return e.status !== 'same'; });
      if (!q) return list.slice();
      var words = q.split(/\s+/);
      return list.filter(function (e) {
        var s = Cat.section(e.section), hay = (e.title + ' ' + e.aka.join(' ') + ' ' + e.note + ' ' + (s ? s.title : '') + ' ' + (e.n ? '#' + e.n : '')).toLowerCase();
        return words.every(function (w) { return hay.indexOf(w) >= 0; });
      });
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
