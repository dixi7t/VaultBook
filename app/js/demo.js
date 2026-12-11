/* VaultBook — demo company (1.71.0).
 * OB.demo.populate(book, { today, onProgress }) fills a new, empty company with a realistic smart-home installer:
 * January of last year through today, posted through the normal engine and validation (nothing is written around it).
 * It touches every VaultBook feature so each screen and report has something to show: customers and jobs, vendors
 * (1099), products and inventory, estimates, sales orders, invoices, sales receipts, payments, deposits, credit memos,
 * refunds, bills, purchase orders, vendor credits, bill payments, checks, credit card charges, transfers, payroll,
 * a loan, prepaid insurance, fixed assets with depreciation and a disposal, sales tax with two agencies, billable
 * costs, a customer deposit, a bad debt, a bounced payment, a finance charge, inventory adjustments, classes,
 * budgets, reconciliations, bank and card feed lines to review, rules, recurring templates, memorized reports,
 * EBITDA mapping, adjustments and a forecast, and a closed prior year.
 * The data is generated from a fixed seed, so the same day always gives the same books. Pure engine code: no DOM. */
(function (root) {
  'use strict';
  var OB = root.OB = root.OB || {};
  var U = OB.util;

  var D = OB.demo = {};
  D.NAME = 'Brightline Home Systems (Demo)';
  D.PREPARER = 'Alex Rivera';      // demo bookkeeper named on EBITDA adjustments and scenarios
  D.APPROVER = 'Jordan Blake';     // demo owner who approves them

  /** Company settings for D.create (the new-company form's fields). */
  D.companyOptions = function () { return { name: D.NAME, basis: 'accrual', fiscalYearStartMonth: 1, ein: '84-0000000' }; };

  /* Small seeded random generator (mulberry32): the demo is the same every time for the same day. */
  function rng(seed) {
    var a = seed >>> 0;
    return function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  /**
   * Fill an empty company with the demo books. Resolves { transactions, contacts, items, warnings }.
   * opts.today (YYYY-MM-DD, default today); opts.onProgress(done, total, label) is called as it works.
   */
  D.populate = function (book, opts) {
    opts = opts || {};
    var today = opts.today || U.today();
    var Y = +today.slice(0, 4), START = (Y - 1) + '-01-01', PRIOR_END = (Y - 1) + '-12-31';
    var rand = rng(20261211);
    var r = function (lo, hi) { return lo + rand() * (hi - lo); };
    var ri = function (lo, hi) { return Math.floor(r(lo, hi + 1)); };
    var pick = function (arr) { return arr[Math.floor(rand() * arr.length)]; };
    var cents = function (dollars) { return Math.round(dollars * 100); };
    var round5 = function (c) { return Math.round(c / 500) * 500; };     // to the nearest $5
    var warnings = [];
    var A = {}, C = {}, V = {}, I = {}, K = {}, TAX = {}, FA = {}, T = {}, CLS = {};   // accounts, customers, vendors, items, classes, sales taxes, assets, named transactions
    var acc = function (name) { var a = book.accounts.find(function (x) { return x.name === name; }); if (!a) throw new Error('Demo: missing account ' + name); return a.id; };
    var monthDay = function (ym, d) { var last = +U.monthEnd(ym + '-01').slice(8, 10); return ym + '-' + String(Math.min(d, last)).padStart(2, '0'); };
    var months = [];
    for (var ms = START; ms <= today; ms = U.addMonths(ms, 1)) months.push(ms.slice(0, 7));
    var checkNo = 2101;
    var nextCheck = function () { return String(checkNo++); };

    /* ---------------- step queue: setup first, then dated events in date order ---------------- */
    var setup = [], events = [], seq = 0;
    var later = function (date, label, fn) { if (date <= today) events.push({ date: date, n: seq++, label: label, fn: fn }); };
    var save = function (draft) { return book.saveTransaction(draft); };

    /* ================= setup: company, accounts, lists ================= */
    setup.push(function () {
      return book.saveCompany({ legalName: 'Brightline Home Systems, Inc.', address: '2200 Aspen Ridge Parkway, Suite 140\nLakewood, CO 80228',
        phone: '(303) 555-0142', email: 'office@brightline.example', defaultTerms: 30, useClasses: true, useBudgets: true, use1099: true,
        taxForm: '1120S', financeCharge: { apr: 18, minCharge: 500, graceDays: 15, onFinanceCharges: false },
        customerMessages: ['Thank you for choosing Brightline Home Systems!', 'Your system is covered by our one-year workmanship warranty.', 'Questions? Call (303) 555-0142.'] });
    });
    var NEW_ACCOUNTS = [
      ['1610', 'Website & Software', 'oa', '', 'Capitalized website and software (amortized)'],
      ['1690', 'Accumulated Amortization', 'oa', '', 'Amortization of website and software'],
      ['2250', 'Accrued Liabilities', 'ocl', '', 'Expenses incurred but not yet billed'],
      ['2310', 'Federal Withholding & FICA', 'ocl', 'Payroll Liabilities', 'Federal income tax withheld, Social Security and Medicare'],
      ['2320', 'State Withholding', 'ocl', 'Payroll Liabilities', 'Colorado income tax withheld'],
      ['2330', 'Unemployment Taxes', 'ocl', 'Payroll Liabilities', 'FUTA and Colorado unemployment'],
      ['4200', 'Monitoring Subscriptions', 'income', '', 'Monthly alarm and camera monitoring plans'],
      ['4500', 'Sales Discounts', 'income', '', 'Loyalty and promotional discounts'],
      ['5100', 'Inventory Shrinkage', 'cogs', '', 'Damaged, lost or miscounted stock'],
      ['6660', 'Wages & Salaries', 'expense', 'Payroll Expenses', 'Gross wages and officer salary'],
      ['6670', 'Payroll Taxes', 'expense', 'Payroll Expenses', 'Employer Social Security, Medicare and unemployment taxes'],
      ['8050', 'Amortization', 'oe', '', 'Amortization of website and software'],
      ['8300', 'State Income Tax', 'oe', '', 'Colorado entity-level income tax (PTET election)']
    ];
    NEW_ACCOUNTS.forEach(function (x) {
      setup.push(function () { return book.saveAccount({ number: x[0], name: x[1], type: x[2], parentId: x[3] ? acc(x[3]) : '', description: x[4] }); });
    });
    setup.push(function () {
      ['Checking', 'Savings', 'Petty Cash', 'Accounts Receivable (A/R)', 'Undeposited Funds', 'Inventory Asset', 'Prepaid Expenses', 'Furniture and Equipment', 'Vehicles',
        'Accumulated Depreciation', 'Website & Software', 'Accumulated Amortization', 'Accounts Payable (A/P)', 'Business Credit Card', 'Sales Tax Payable', 'Payroll Liabilities',
        'Federal Withholding & FICA', 'State Withholding', 'Unemployment Taxes', 'Accrued Liabilities', 'Loan Payable', 'Opening Balance Equity', "Owner's Investment", "Owner's Draw",
        'Retained Earnings', 'Sales', 'Services', 'Monitoring Subscriptions', 'Sales Discounts', 'Cost of Goods Sold', 'Inventory Shrinkage', 'Advertising & Marketing',
        'Bank Charges & Fees', 'Car & Truck', 'Contractors', 'Insurance', 'Legal & Professional Services', 'Meals', 'Office Supplies & Software', 'Rent & Lease',
        'Repairs & Maintenance', 'Taxes & Licenses', 'Travel', 'Utilities', 'Payroll Expenses', 'Wages & Salaries', 'Payroll Taxes', 'Interest Earned', 'Depreciation',
        'Amortization', 'Interest Expense', 'State Income Tax'].forEach(function (n) { A[n] = acc(n); });
      // 1099 boxes and income tax lines (Form 1120-S)
      var map = {}; map[A.Contractors] = 'NEC1'; map[A['Legal & Professional Services']] = 'NEC1'; map[A['Rent & Lease']] = 'MISC1';
      var lines = {};
      book.accounts.forEach(function (a) { var s = OB.Book.suggestTaxLine ? OB.Book.suggestTaxLine('1120S', a) : ''; if (s) lines[a.id] = s; });
      return book.saveCompany({ map1099: map, taxLines: lines });
    });
    // classes: three lines of business
    [['Residential', 'Homes and condos'], ['Commercial', 'Offices, clinics, HOAs and apartments'], ['Monitoring', 'Monthly monitoring plans']].forEach(function (x) {
      setup.push(function () { return book.saveClass({ name: x[0], description: x[1] }).then(function (c) { K[x[0]] = c.id; }); });
    });
    // sales tax: two combined rates, three agencies
    setup.push(function () {
      return book.saveSalesTax({ name: 'Lakewood, CO', makeDefault: true, components: [
        { name: 'Colorado state', agency: 'Colorado Department of Revenue', rate: '2.9' }, { name: 'RTD and Jefferson County', agency: 'Colorado Department of Revenue', rate: '1.6' },
        { name: 'City of Lakewood', agency: 'City of Lakewood', rate: '3' }] }).then(function (t) { TAX.lakewood = t.id; });
    });
    setup.push(function () {
      return book.saveSalesTax({ name: 'Arvada, CO', components: [
        { name: 'Colorado state', agency: 'Colorado Department of Revenue', rate: '2.9' }, { name: 'RTD and Jefferson County', agency: 'Colorado Department of Revenue', rate: '1.6' },
        { name: 'City of Arvada', agency: 'City of Arvada', rate: '3.46' }] }).then(function (t) { TAX.arvada = t.id; });
    });
    // price level for builders
    setup.push(function () { return book.savePriceLevel({ name: 'Builder pricing', method: 'pct', pct: -10 }).then(function (pl) { K.builder = pl.id; }); });
    // products and services
    var ITEMS = [
      { key: 'labor', name: 'Installation Labor', type: 'service', income: 'Services', price: 115, description: 'Installation labor (per hour)' },
      { key: 'design', name: 'System Design Consultation', type: 'service', income: 'Services', price: 250, description: 'On-site walkthrough and system design' },
      { key: 'service', name: 'Service Call', type: 'service', income: 'Services', price: 129, description: 'Troubleshooting visit (first hour)' },
      { key: 'monitor', name: 'Monitoring Plan', type: 'service', income: 'Monitoring Subscriptions', price: 39.99, description: 'Professional monitoring — monthly' },
      { key: 'thermo', name: 'Smart Thermostat T9', sku: 'BL-T9', type: 'inventory', income: 'Sales', price: 229, cost: 112, reorder: 10, taxable: true },
      { key: 'camera', name: 'HD Security Camera', sku: 'BL-CAM4', type: 'inventory', income: 'Sales', price: 149, cost: 68, reorder: 20, taxable: true },
      { key: 'doorbell', name: 'Video Doorbell Pro', sku: 'BL-DB2', type: 'inventory', income: 'Sales', price: 179, cost: 79, reorder: 12, taxable: true },
      { key: 'lock', name: 'Smart Lock Deadbolt', sku: 'BL-LK1', type: 'inventory', income: 'Sales', price: 219, cost: 95, reorder: 8, taxable: true },
      { key: 'panel', name: 'Alarm Control Panel', sku: 'BL-AP7', type: 'inventory', income: 'Sales', price: 399, cost: 180, reorder: 5, taxable: true },
      { key: 'sensor', name: 'Glass Break Sensor', sku: 'BL-GB1', type: 'inventory', income: 'Sales', price: 45, cost: 18, reorder: 15, taxable: true },
      { key: 'kit', name: 'Cable & Mounting Kit', sku: 'BL-KIT', type: 'noninventory', income: 'Sales', expense: 'Cost of Goods Sold', price: 35, cost: 12, taxable: true },
      { key: 'trip', name: 'Trip Charge', type: 'othercharge', income: 'Services', price: 49, description: 'Travel outside the metro service area' },
      { key: 'discount', name: 'Loyalty Discount', type: 'discount', income: 'Sales Discounts', description: 'Returning-customer discount' }
    ];
    ITEMS.forEach(function (x) {
      setup.push(function () {
        var inv = x.type === 'inventory';
        return book.saveItem({ name: x.name, sku: x.sku || '', type: x.type, description: x.description || x.name, purchaseDescription: inv || x.cost ? x.name : '',
          incomeAccountId: A[x.income], expenseAccountId: inv ? A['Cost of Goods Sold'] : x.expense ? A[x.expense] : '', assetAccountId: inv ? A['Inventory Asset'] : '',
          price: x.price === undefined ? '' : cents(x.price), cost: x.cost === undefined ? '' : cents(x.cost), taxable: !!x.taxable, trackQty: inv, reorderPoint: inv ? x.reorder : '' })
          .then(function (it) { I[x.key] = it; });
      });
    });
    // customers and jobs
    var CUSTOMERS = [
      { key: 'aspen', name: 'Aspen Grove Apartments', terms: 30, email: 'manager@aspengrove.example', phone: '(303) 555-0187', contactName: 'Priya Natarajan', address: '880 Aspen Grove Way\nLakewood, CO 80226', cls: 'Commercial', tax: 'lakewood', creditLimit: '25000' },
      { key: 'harlow', name: 'Harlow Family', terms: 15, email: 'maya.harlow@mail.example', phone: '(720) 555-0123', contactName: 'Maya Harlow', address: '14 Willow Bend Court\nLakewood, CO 80227', cls: 'Residential', tax: 'lakewood' },
      { key: 'redrocks', name: 'Red Rocks Dental', terms: 30, email: 'office@redrocksdental.example', phone: '(303) 555-0166', contactName: 'Dr. Sam Okafor', address: '7400 W Alameda Ave\nLakewood, CO 80226', cls: 'Commercial', tax: 'lakewood', discountPct: 2, discountDays: 10 },
      { key: 'juniper', name: 'Juniper Creek HOA', terms: 30, email: 'board@junipercreek.example', phone: '(303) 555-0190', contactName: 'Lena Fischer', address: 'PO Box 4410\nArvada, CO 80001', cls: 'Commercial', tax: 'arvada' },
      { key: 'schools', name: 'Lakewood Unified Schools', terms: 45, email: 'facilities@lakewoodschools.example', phone: '(303) 555-0101', contactName: 'Facilities Office', address: '1829 Denver West Dr\nGolden, CO 80401', cls: 'Commercial', exempt: { number: 'CO-98-00412', state: 'CO', reason: 'government' } },
      { key: 'peak', name: 'Peak Builders LLC', terms: 30, email: 'ap@peakbuilders.example', phone: '(720) 555-0150', contactName: 'Marco Bianchi', address: '5600 Ward Rd\nArvada, CO 80002', cls: 'Residential', tax: 'arvada', builder: true },
      { key: 'ortiz', name: 'Daniel Ortiz', terms: 0, email: 'dortiz@mail.example', phone: '(720) 555-0177', address: '310 Cedar Ln\nLakewood, CO 80228', cls: 'Residential', tax: 'lakewood' },
      { key: 'mesa', name: 'Mesa Coffee Roasters', terms: 15, email: 'owner@mesacoffee.example', phone: '(303) 555-0133', contactName: 'Tess Mahoney', address: '42 Union Blvd\nLakewood, CO 80228', cls: 'Commercial', tax: 'lakewood' },
      { key: 'chen', name: 'Chen Residence', terms: 15, email: 'wei.chen@mail.example', phone: '(720) 555-0109', contactName: 'Wei Chen', address: '9 Summit View Dr\nArvada, CO 80004', cls: 'Residential', tax: 'arvada' },
      { key: 'walkin', name: 'Walk-in Customer', terms: 0, cls: 'Residential', tax: 'lakewood' }
    ];
    CUSTOMERS.forEach(function (x) {
      setup.push(function () {
        return book.saveContact({ kind: 'customer', name: x.name, terms: x.terms, email: x.email || '', phone: x.phone || '', address: x.address || '', contactName: x.contactName || '',
          creditLimit: x.creditLimit || '', salesTaxId: x.tax ? TAX[x.tax] : '', taxExempt: !!x.exempt, exemptCert: x.exempt || undefined,
          discountPct: x.discountPct || undefined, discountDays: x.discountDays || undefined, priceLevelId: x.builder ? K.builder : undefined })
          .then(function (c) { C[x.key] = c.id; CLS[c.id] = x.cls; });
      });
    });
    var JOBS = [
      { key: 'aspenC', parent: 'aspen', name: 'Building C Retrofit', status: 'in progress', start: -5, type: 'Retrofit' },
      { key: 'lot12', parent: 'peak', name: 'Ridgeview Lot 12', status: 'closed', start: -16, end: -11, type: 'New construction' },
      { key: 'lot14', parent: 'peak', name: 'Ridgeview Lot 14', status: 'in progress', start: -4, type: 'New construction' },
      { key: 'lot17', parent: 'peak', name: 'Ridgeview Lot 17', status: 'awarded', start: 1, type: 'New construction' }
    ];
    JOBS.forEach(function (x) {
      setup.push(function () {
        var ym = function (k) { return U.addMonths(U.monthStart(today), k); };
        return book.saveContact({ kind: 'customer', name: x.name, parentId: C[x.parent], terms: 30, jobStatus: x.status, jobType: x.type, jobStart: ym(x.start), jobEnd: x.end ? U.monthEnd(ym(x.end)) : '' })
          .then(function (c) { C[x.key] = c.id; });
      });
    });
    // vendors (agency vendors are named exactly as the sales tax agencies, so Pay Sales Tax finds them)
    var VENDORS = [
      { key: 'northstar', name: 'Northstar Electronics Wholesale', terms: 30, email: 'orders@northstar.example', phone: '(800) 555-0111', accountNo: 'BL-44817' },
      { key: 'granite', name: 'Granite Peak Properties', terms: 0, email: 'leasing@granitepeak.example', is1099: true, taxId: '84-0000001', w9: true },
      { key: 'power', name: 'Front Range Power & Gas', terms: 15 },
      { key: 'telecom', name: 'Rocky Mountain Telecom', terms: 0 },
      { key: 'alpine', name: 'Alpine Wiring Co.', terms: 30, email: 'billing@alpinewiring.example', is1099: true, taxId: '84-0000002', w9: true },
      { key: 'morales', name: 'Jake Morales', terms: 15, is1099: true, taxId: '', w9: false, address: '77 Kipling St\nLakewood, CO 80215' },
      { key: 'cpa', name: 'Summit CPA Group', terms: 15, is1099: true, taxId: '84-0000003', w9: true },
      { key: 'law', name: 'Hartwell & Lane LLP', terms: 30, is1099: true, taxId: '84-0000004', w9: true },
      { key: 'fuel', name: 'Fleetline Fuel', terms: 0 },
      { key: 'office', name: 'Paper Trail Office Supply', terms: 0 },
      { key: 'software', name: 'CloudSuite Software', terms: 0 },
      { key: 'ads', name: 'Front Range Digital Ads', terms: 0 },
      { key: 'insure', name: 'Colorado Mutual Insurance', terms: 0 },
      { key: 'bank', name: 'First Mesa Bank', terms: 0 },
      { key: 'web', name: 'Pixel Forge Studio', terms: 15 },
      { key: 'irs', name: 'Internal Revenue Service', terms: 0 },
      { key: 'cdor', name: 'Colorado Department of Revenue', terms: 0 },
      { key: 'lakewood', name: 'City of Lakewood', terms: 0 },
      { key: 'arvada', name: 'City of Arvada', terms: 0 },
      { key: 'cdle', name: 'Colorado Dept. of Labor & Employment', terms: 0 }
    ];
    VENDORS.forEach(function (x) {
      setup.push(function () {
        return book.saveContact({ kind: 'vendor', name: x.name, terms: x.terms, email: x.email || '', phone: x.phone || '', address: x.address || '', accountNo: x.accountNo || '',
          is1099: !!x.is1099, taxId: x.taxId || '', w9OnFile: x.is1099 ? !!x.w9 : undefined }).then(function (v) { V[x.key] = v.id; });
      });
    });
    // bank rules (feed categorization)
    [['FRONT RANGE POWER', 'out', 'Utilities', 'power'], ['FLEETLINE', 'out', 'Car & Truck', 'fuel'], ['COFFEE', 'out', 'Meals', ''], ['SERVICE FEE', 'out', 'Bank Charges & Fees', 'bank'],
      ['CLOUDSUITE', 'out', 'Office Supplies & Software', 'software'], ['INTEREST PAID', 'in', 'Interest Earned', '']].forEach(function (x) {
      setup.push(function () { return book.saveRule({ name: x[0], contains: x[0], direction: x[1], accountId: A[x[2]], contactId: x[3] ? V[x[3]] : '' }); });
    });
    // payroll settings: which accounts paystub journal entries use
    setup.push(function () {
      if (!book.savePayroll) return null;
      var w = A['Wages & Salaries'], tx = A['Payroll Taxes'], f = A['Federal Withholding & FICA'], s = A['State Withholding'], u = A['Unemployment Taxes'];
      return book.savePayroll({ accounts: { wages: w, taxExpense: tx, fed: f, ss: f, medicare: f, state: s, local: s, otherTax: s, retirement: A['Payroll Liabilities'], benefits: A['Payroll Liabilities'],
        garnish: A['Payroll Liabilities'], otherDed: A['Payroll Liabilities'], futa: u, suta: u, net: A.Checking }, employer: { fica: true, futa: { rate: '0.6', base: '7000' }, suta: { rate: '1.7', base: '25000' } }, detail: 'summary' });
    });

    /* ================= opening balances (the day before the demo starts) ================= */
    var OPEN = U.addDays(START, -1);
    setup.push(function () { return book.setOpeningBalance(A.Checking, OPEN, cents(88500)); });
    setup.push(function () { return book.setOpeningBalance(A.Savings, OPEN, cents(25000)); });
    setup.push(function () { return book.setOpeningBalance(A['Petty Cash'], OPEN, cents(300)); });
    setup.push(function () { return book.setOpeningBalance(A['Loan Payable'], OPEN, cents(26400)); });
    // fixed assets already owned: cost on the books, then catch-up depreciation through the opening date
    var OWNED = [
      { key: 'van1', name: 'Service Van #1', acct: 'Vehicles', inService: (Y - 3) + '-06-01', cost: 42000, salvage: 6000, life: 60 },
      { key: 'van0', name: 'Service Van (2019)', acct: 'Vehicles', inService: (Y - 7) + '-04-01', cost: 31000, salvage: 4000, life: 60 },
      { key: 'tools', name: 'Install Tools & Test Equipment', acct: 'Furniture and Equipment', inService: (Y - 2) + '-03-01', cost: 9800, salvage: 0, life: 60 },
      { key: 'furniture', name: 'Office Furniture', acct: 'Furniture and Equipment', inService: (Y - 4) + '-09-01', cost: 6200, salvage: 0, life: 84 }
    ];
    OWNED.forEach(function (x) {
      setup.push(function () { return book.setOpeningBalance(A[x.acct], OPEN, cents(x.cost)); });
    });
    OWNED.forEach(function (x) {
      setup.push(function () {
        return book.saveFixedAsset({ name: x.name, accountId: A[x.acct], accumAccountId: A['Accumulated Depreciation'], expenseAccountId: A.Depreciation, inService: x.inService,
          cost: cents(x.cost), salvage: cents(x.salvage), method: 'SL', lifeMonths: x.life, taxMethod: 'MACRS', taxClass: x.acct === 'Vehicles' ? 5 : 7 }).then(function (a) { FA[x.key] = a.id; });
      });
    });
    setup.push(function () { return book.depreciationDue(OPEN).length ? book.recordDepreciation(OPEN) : null; });

    /* ================= helpers for dated events ================= */
    var clsOf = function (cid) { var c = book.contactById[cid]; while (c && !CLS[c.id] && c.parentId) c = book.contactById[c.parentId]; return c && CLS[c.id] ? K[CLS[c.id]] : ''; };
    var taxOf = function (cid) { var c = book.contactById[cid]; while (c && c.parentId && !c.salesTaxId && !c.taxExempt) c = book.contactById[c.parentId]; return c && !c.taxExempt ? (c.salesTaxId || TAX.lakewood) : ''; };
    var termsOf = function (cid) { var c = book.contactById[cid]; while (c && c.parentId && c.terms === undefined) c = book.contactById[c.parentId]; return c && c.terms !== undefined && c.terms !== '' ? +c.terms : 30; };
    var itemLine = function (key, qty, cid, extra) {
      var it = I[key], rate = cid && book.priceFor ? book.priceFor(it.id, cid) : it.price;
      return Object.assign({ itemId: it.id, accountId: it.incomeAccountId, description: it.description || it.name, qty: qty, rate: rate === null || rate === undefined ? it.price : rate, taxable: !!it.taxable, classId: clsOf(cid) }, extra || {});
    };
    var onHand = function (key, date) { var st = book.inventoryState ? book.inventoryState(date) : null; var s = st && st[I[key].id]; return s ? s.qty : 0; };
    var invoice = function (date, cid, lines, more) {
      var terms = termsOf(cid);
      return save(Object.assign({ type: 'invoice', date: date, contactId: cid, terms: terms, dueDate: U.addDays(date, terms), taxId: taxOf(cid), lines: lines, classId: clsOf(cid) }, more || {}));
    };
    var pay = function (date, inv, amount, opts) {
      opts = opts || {};
      var open = book.openBalance(book.txById[inv.id]); amount = Math.min(amount === undefined ? open : amount, open);
      if (!(amount > 0)) return Promise.resolve(null);
      return save({ type: 'payment', date: date, contactId: inv.contactId, accountId: opts.toBank ? A.Checking : A['Undeposited Funds'], amount: amount,
        number: opts.ref || (opts.toBank ? 'ACH' : String(ri(1000, 9999))), memo: opts.memo || '', applications: [{ txnId: inv.id, amount: amount }] });
    };
    var bill = function (date, vid, lines, more) {
      var v = book.contactById[vid], terms = v && v.terms !== undefined && v.terms !== '' ? +v.terms : 30;
      return save(Object.assign({ type: 'bill', date: date, contactId: vid, terms: terms, dueDate: U.addDays(date, terms), lines: lines }, more || {}));
    };
    var payBill = function (date, b, opts) {
      opts = opts || {};
      var open = book.openBalance(book.txById[b.id]); if (!(open > 0)) return Promise.resolve(null);
      return save({ type: 'billPayment', date: date, contactId: b.contactId, accountId: opts.card ? A['Business Credit Card'] : A.Checking, amount: open,
        number: opts.card ? '' : nextCheck(), toBePrinted: !!opts.toBePrinted, applications: [{ txnId: b.id, amount: open }] });
    };
    var expense = function (date, vid, account, amount, opts) {
      opts = opts || {};
      return save({ type: opts.check ? 'check' : 'expense', date: date, contactId: vid || '', accountId: opts.card ? A['Business Credit Card'] : (opts.from || A.Checking),
        number: opts.check ? nextCheck() : '', memo: opts.memo || '', lines: [{ accountId: account, amount: amount, description: opts.memo || '', classId: opts.classId || '' }] });
    };
    var growth = function (ym) { var k = months.indexOf(ym); return 1 + 0.018 * Math.max(0, k); };
    var SEASON = [0.78, 0.82, 0.95, 1.02, 1.08, 1.12, 1.1, 1.06, 1.0, 1.04, 1.15, 1.25];   // holiday rush in Nov/Dec
    var season = function (ym) { return SEASON[+ym.slice(5, 7) - 1]; };

    /* ================= monthly activity ================= */
    var jobInvoices = [], monitoring = ['juniper', 'aspen', 'redrocks', 'harlow', 'chen'], MON_QTY = { juniper: 64, aspen: 36, redrocks: 1, harlow: 1, chen: 1 };
    var INSTALL = [   // job templates: items + labor hours
      { cust: ['harlow', 'chen', 'ortiz', 'walkin'], items: [['thermo', 1, 2], ['doorbell', 1, 1], ['lock', 0, 2]], hours: [3, 6] },
      { cust: ['harlow', 'chen', 'ortiz'], items: [['camera', 2, 4], ['panel', 1, 1], ['sensor', 2, 4], ['kit', 1, 2]], hours: [5, 9] },
      { cust: ['redrocks', 'mesa', 'aspen', 'juniper'], items: [['camera', 4, 10], ['panel', 1, 1], ['kit', 2, 4], ['lock', 0, 3]], hours: [10, 22] },
      { cust: ['schools'], items: [['camera', 6, 14], ['kit', 3, 6], ['panel', 1, 2]], hours: [14, 30] },
      { cust: ['lot12', 'lot14'], items: [['thermo', 2, 3], ['doorbell', 1, 1], ['lock', 2, 3], ['camera', 2, 4], ['kit', 1, 2]], hours: [8, 14] }
    ];
    var lotFor = function (ym) { var k = months.indexOf(ym); return k < 10 ? 'lot12' : 'lot14'; };

    months.forEach(function (ym, k) {
      var g = growth(ym) * season(ym), first = ym + '-01', end = U.monthEnd(first), mm = +ym.slice(5, 7);
      // -- rent (bill on the 1st, paid by check on the 2nd)
      later(monthDay(ym, 1), 'Rent', function () {
        return bill(monthDay(ym, 1), V.granite, [{ accountId: A['Rent & Lease'], amount: cents(k < 12 ? 4200 : 4410), description: 'Office and warehouse rent — ' + U.monthLabel(first) }])
          .then(function (b) { return payBill(monthDay(ym, 2), b); });
      });
      // -- monitoring plans invoiced on the 2nd; paid during the month
      monitoring.forEach(function (key) {
        later(monthDay(ym, 2), 'Monitoring', function () {
          return invoice(monthDay(ym, 2), C[key], [itemLine('monitor', MON_QTY[key], C[key], { classId: K.Monitoring, description: 'Monitoring plan — ' + U.monthLabel(first) })], { memo: 'Monthly monitoring' })
            .then(function (inv) { T['mon' + key + ym] = inv; });
        });
        var payDay = key === 'juniper' ? ri(24, 40) : key === 'aspen' ? ri(12, 20) : ri(3, 14);
        later(U.addDays(monthDay(ym, 2), payDay), 'Monitoring payment', function () {
          var inv = T['mon' + key + ym]; if (!inv) return null;
          if (key === 'chen' && k >= months.length - 4) return null;   // Chen stopped paying (disputed) — shows up in collections
          return pay(U.addDays(monthDay(ym, 2), payDay), inv, undefined, { toBank: key === 'aspen' || key === 'redrocks' });
        });
      });
      // -- restock: purchase order on the 3rd, bill from it on the 8th, paid at terms
      later(monthDay(ym, k === 0 ? 2 : 3), 'Purchase order', function () {
        var d = monthDay(ym, k === 0 ? 2 : 3), lines = [];
        ['thermo', 'camera', 'doorbell', 'lock', 'panel', 'sensor'].forEach(function (key) {
          var it = I[key], have = onHand(key, d), target = Math.round((it.reorderPoint || 5) * 6 * g);
          var q = Math.max(0, target - have); if (k === 0) q = target + it.reorderPoint;
          if (key === 'sensor') q = k % 6 === 0 && k <= 12 ? 60 - have : 0;   // sensors are bought in bulk now and then (one runs low for Stock Status)
          if (q > 0) lines.push({ itemId: it.id, accountId: it.assetAccountId, description: it.name, qty: q, rate: Math.round(it.cost * (k >= 12 ? 1.04 : 1)) });
        });
        if (!lines.length) return null;
        return save({ type: 'purchaseOrder', date: d, contactId: V.northstar, number: book.nextNumber('purchaseOrder'), memo: 'Monthly restock', lines: lines }).then(function (po) { T['po' + ym] = po; });
      });
      later(monthDay(ym, k === 0 ? 3 : 8), 'Bill from PO', function () {
        var po = T['po' + ym]; if (!po) return null;
        if (k === months.length - 1) return null;    // this month's order is still open (on order in Stock Status)
        var lines = po.lines.map(function (l, i) { return { itemId: l.itemId, accountId: l.accountId, description: l.description, qty: l.qty, rate: l.rate, amount: l.amount, srcLine: i }; });
        return bill(monthDay(ym, k === 0 ? 3 : 8), V.northstar, lines, { sourceId: po.id, number: 'NS-' + (55100 + k * 7), memo: 'Restock — ' + po.number }).then(function (b) { T['nsbill' + ym] = b; });
      });
      later(U.addDays(monthDay(ym, k === 0 ? 3 : 8), 29), 'Pay Northstar', function () {
        var b = T['nsbill' + ym]; if (!b) return null;
        if (T.vcredit && !T.vcreditUsed && book.openBalance(book.txById[T.vcredit.id]) > 0) {
          // apply the vendor credit to this bill first
          var vc = book.txById[T.vcredit.id], amt = Math.min(book.openBalance(vc), book.openBalance(book.txById[b.id]));
          T.vcreditUsed = true;
          return book.applyCredit(vc.id, b.id, amt, U.addDays(monthDay(ym, 8), 29)).then(function () { return payBill(U.addDays(monthDay(ym, 8), 29), b); });
        }
        return payBill(U.addDays(monthDay(ym, k === 0 ? 3 : 8), 29), b, { toBePrinted: k === months.length - 2 });
      });
      // -- installation jobs: 4–6 a month, some from estimates
      var nJobs = Math.max(6, Math.round(r(9, 12) * g));
      for (var j = 0; j < nJobs; j++) (function (j) {
        var tpl = INSTALL[j % INSTALL.length], key = tpl.cust[ri(0, tpl.cust.length - 1)];
        if (tpl === INSTALL[4]) key = lotFor(ym);
        if (key === 'schools' && mm % 3 !== 1) key = 'aspen';
        if (key === 'mesa' && (k < 6 || k > 7)) key = 'redrocks';
        if (key === 'aspen' && k >= months.length - 5) key = 'aspenC';
        var day = ri(5, 26), date = monthDay(ym, day), cid = function () { return C[key]; };
        var items = tpl.items.map(function (x) { return [x[0], Math.round(ri(x[1], x[2]) * 1.2)]; }).filter(function (x) { return x[1] > 0; });
        var hours = Math.round(ri(tpl.hours[0], tpl.hours[1]) * 1.25);
        var fromEstimate = j % 3 === 0;
        var build = function () {
          var lines = items.map(function (x) { return itemLine(x[0], x[1], cid()); });
          lines.push(itemLine('labor', hours, cid()));
          if (j % 4 === 1) lines.push(itemLine('trip', 1, cid()));
          if (tpl === INSTALL[2] || tpl === INSTALL[3]) lines.unshift(itemLine('design', 1, cid()));
          if (key === 'harlow' && j % 2 === 0) lines.push({ itemId: I.discount.id, accountId: I.discount.incomeAccountId, description: 'Loyalty discount', amount: -cents(50), classId: clsOf(cid()) });
          return lines;
        };
        if (fromEstimate) later(U.addDays(date, -9) < first ? first : U.addDays(date, -9), 'Estimate', function () {
          var d = U.addDays(date, -9) < first ? first : U.addDays(date, -9);
          return save({ type: 'estimate', date: d, contactId: cid(), number: book.nextNumber('estimate'), taxId: taxOf(cid()), memo: 'Quote for installation', classId: clsOf(cid()), lines: build() })
            .then(function (e) { T['est' + ym + j] = e; });
        });
        later(date, 'Job invoice', function () {
          // skip lines the warehouse cannot cover today (stock arrives with the next bill)
          items = items.filter(function (x) { return x[0] !== 'sensor' || onHand('sensor', date) >= x[1]; });   // no sensors in stock: leave them off
          var short = items.some(function (x) { return I[x[0]].trackQty && onHand(x[0], date) < x[1]; });
          if (short) return null;
          var est = T['est' + ym + j];
          var more = { number: book.nextNumber('invoice'), memo: 'Installation' };
          var lines = build();
          if (est) { more.sourceId = est.id; lines = est.lines.map(function (l, i) { return Object.assign({}, l, { srcLine: i }); }).filter(function (l) { return l.itemId !== I.sensor.id || onHand('sensor', date) >= l.qty; }); }
          return invoice(date, cid(), lines, more).then(function (inv) {
            jobInvoices.push(inv); T['job' + ym + j] = inv;
            if (k === 3 && j === 0) return book.saveTransaction(Object.assign({}, inv, { memo: 'Installation — customer asked for an itemized copy' }));   // an edited invoice for Voided/Changed
          });
        });
        // payment: customers pay at different speeds; recent invoices stay open for the aging reports
        var lag = key === 'redrocks' ? ri(6, 10) : key === 'schools' ? ri(38, 55) : key === 'juniper' ? ri(25, 48) : key === 'walkin' || key === 'ortiz' ? ri(0, 6) : key === 'mesa' ? 999 : ri(10, 34);
        later(U.addDays(date, lag), 'Job payment', function () {
          var inv = T['job' + ym + j]; if (!inv) return null;
          if (key === 'chen' && k >= months.length - 4) return null;
          var t = book.txById[inv.id], open = book.openBalance(t);
          var partial = key === 'aspenC' && j % 2 === 0 ? Math.round(open / 2) : undefined;
          return pay(U.addDays(date, lag), inv, partial, { toBank: key === 'redrocks' || key === 'aspen' || key === 'aspenC' || key === 'schools' }).then(function (p) { if (p && key === 'ortiz' && !T.ortizPay) T.ortizPay = p; });
        });
      })(j);
      // -- walk-in counter sales (sales receipts) to Undeposited Funds
      for (var w = 0; w < 3; w++) (function (w) {
        var date = monthDay(ym, 6 + w * 8 + ri(0, 3));
        later(date, 'Counter sale', function () {
          var key = pick(['camera', 'doorbell', 'thermo', 'lock']), q = ri(1, 3);
          if (onHand(key, date) < q) return null;
          return save({ type: 'salesReceipt', date: date, contactId: C.walkin, accountId: A['Undeposited Funds'], number: book.nextNumber('salesReceipt'), taxId: TAX.lakewood, classId: K.Residential,
            memo: 'Counter sale', lines: [itemLine(key, q, C.walkin), itemLine('kit', 1, C.walkin)] });
        });
      })(w);
      // -- deposits of Undeposited Funds every week
      [7, 14, 21, 28].forEach(function (day) {
        var date = monthDay(ym, day);
        later(date, 'Bank deposit', function () {
          var items = book.undepositedItems().filter(function (t) { return t.date <= date; });
          if (!items.length) return null;
          return save({ type: 'deposit', date: date, accountId: A.Checking, memo: 'Deposit', lines: items.map(function (t) { return { accountId: A['Undeposited Funds'], amount: book.undepositedAmount(t), fromTxnId: t.id, contactId: t.contactId, description: (t.number || '') + ' ' + (book.contactById[t.contactId] || {}).name }; }) });
        });
      });
      // -- utilities (autopay from checking) and phone/internet (card)
      later(monthDay(ym, 15), 'Utilities', function () { return expense(monthDay(ym, 15), V.power, A.Utilities, round5(cents(r(420, 520) * (mm <= 2 || mm === 12 ? 1.35 : mm >= 6 && mm <= 8 ? 1.2 : 1))) + ri(0, 99), { memo: 'Electric and gas' }); });
      later(monthDay(ym, 5), 'Phone and internet', function () { return expense(monthDay(ym, 5), V.telecom, A.Utilities, cents(k < 12 ? 289 : 309), { card: true, memo: 'Phone and internet' }); });
      // -- card spending: fuel, supplies, meals, software, ads
      for (var f = 0; f < 4; f++) (function (f) { var d = monthDay(ym, 3 + f * 7); later(d, 'Fuel', function () { return expense(d, V.fuel, A['Car & Truck'], cents(r(62, 128)), { card: true, memo: 'Fuel — vans' }); }); })(f);
      later(monthDay(ym, 11), 'Supplies', function () { return expense(monthDay(ym, 11), V.office, A['Office Supplies & Software'], cents(r(45, 210)), { card: true, memo: 'Office supplies' }); });
      later(monthDay(ym, 9), 'Software', function () { return expense(monthDay(ym, 9), V.software, A['Office Supplies & Software'], cents(k < 12 ? 180 : 195), { card: true, memo: 'Scheduling and design software' }); });
      later(monthDay(ym, 18), 'Meals', function () { return expense(monthDay(ym, 18), '', A.Meals, cents(r(38, 140)), { card: true, memo: 'Client lunch' }); });
      later(monthDay(ym, 6), 'Advertising', function () { return expense(monthDay(ym, 6), V.ads, A['Advertising & Marketing'], round5(cents(r(450, 900) * season(ym))), { card: true, memo: 'Online ads' }); });
      if (mm % 4 === 2) later(monthDay(ym, 21), 'Van repair', function () { return expense(monthDay(ym, 21), '', A['Repairs & Maintenance'], cents(r(180, 760)), { card: true, memo: 'Van maintenance' }); });
      if (mm === 3 || mm === 9) later(monthDay(ym, 16), 'Travel', function () { return expense(monthDay(ym, 16), '', A.Travel, cents(r(600, 1200)), { card: true, memo: 'Manufacturer training trip' }); });
      // -- credit card payment: pay last month's balance on the 24th
      later(monthDay(ym, 24), 'Card payment', function () {
        var bal = -book.rawBalance(A['Business Credit Card'], U.addDays(first, -1));
        if (!(bal > 0)) return null;
        return save({ type: 'transfer', date: monthDay(ym, 24), accountId: A.Checking, toAccountId: A['Business Credit Card'], amount: bal, memo: 'Credit card payment' });
      });
      // -- subcontractor: Alpine Wiring billed for builder jobs (billable to the job), paid at 30 days
      later(monthDay(ym, 12), 'Subcontractor bill', function () {
        var job = C[lotFor(ym)], amt = round5(cents(r(1400, 3200) * g));
        return bill(monthDay(ym, 12), V.alpine, [{ accountId: A.Contractors, amount: amt, description: 'Low-voltage prewire', billable: true, contactId: job, classId: K.Residential }], { number: 'AW-' + (3300 + k) })
          .then(function (b) { T['alpine' + ym] = b; });
      });
      later(monthDay(ym, 12 + 30) > end ? U.addDays(monthDay(ym, 12), 30) : end, 'Pay Alpine', function () {
        var b = T['alpine' + ym]; if (!b) return null;
        if (k === months.length - 3) return null;    // one bill left overdue for the A/P aging
        return payBill(U.addDays(monthDay(ym, 12), 30), b);
      });
      // -- re-bill last month's subcontract costs to the builder (leave the latest unbilled)
      later(monthDay(ym, 27), 'Bill costs to builder', function () {
        var src = T['alpine' + U.addMonths(first, -1).slice(0, 7)];
        if (!src || k >= months.length - 1) return null;
        var t = book.txById[src.id], job = t.lines[0].contactId;
        return invoice(monthDay(ym, 27), job, [{ accountId: A.Contractors, amount: t.lines[0].amount, description: 'Prewire subcontract (at cost)', billOf: t.id + ':0', classId: K.Residential },
          { accountId: A.Services, amount: Math.round(t.lines[0].amount * 0.15), description: 'Project management (15% of subcontract)', classId: K.Residential }],
          { number: book.nextNumber('invoice'), memo: 'Reimbursable costs' }).then(function (inv) { T['rebill' + ym] = inv; });
      });
      later(U.addDays(monthDay(ym, 27), 21), 'Builder pays costs', function () { var inv = T['rebill' + ym]; return inv ? pay(U.addDays(monthDay(ym, 27), 21), inv) : null; });
      // -- payroll: semi-monthly journal entries (15th and month end), split by class
      [15, 31].forEach(function (day) {
        var date = day === 31 ? end : monthDay(ym, 15);
        later(date, 'Payroll', function () {
          var gross = round5(cents(r(7800, 8300) * growth(ym))), yr = date.slice(0, 4), ytd = U.sum(book.posted().filter(function (t) { return t.date.slice(0, 4) === yr && /^Payroll/.test(t.memo || ''); }), function (t) { return U.sum(t.jlines || [], function (l) { return l.accountId === A['Wages & Salaries'] ? l.debit : 0; }); });
          var fed = Math.round(gross * 0.105), ss = Math.round(gross * 0.062), med = Math.round(gross * 0.0145), st = Math.round(gross * 0.044);
          var unempBase = Math.max(0, Math.min(gross, cents(4 * 7000) - ytd)), futa = Math.round(unempBase * 0.006), suta = Math.round(Math.max(0, Math.min(gross, cents(4 * 25000) - ytd)) * 0.017);
          var erTax = ss + med + futa + suta, net = gross - fed - ss - med - st;
          var part = U.allocate(gross, [45, 40, 15]), tpart = U.allocate(erTax, [45, 40, 15]);
          var jl = [];
          ['Residential', 'Commercial', 'Monitoring'].forEach(function (c, i) { jl.push({ accountId: A['Wages & Salaries'], debit: part[i], memo: 'Gross wages', classId: K[c] }); });
          ['Residential', 'Commercial', 'Monitoring'].forEach(function (c, i) { if (tpart[i]) jl.push({ accountId: A['Payroll Taxes'], debit: tpart[i], memo: 'Employer taxes', classId: K[c] }); });
          jl.push({ accountId: A['Federal Withholding & FICA'], credit: fed + 2 * ss + 2 * med, memo: 'Federal withholding, Social Security and Medicare' });
          jl.push({ accountId: A['State Withholding'], credit: st, memo: 'Colorado withholding' });
          if (futa + suta) jl.push({ accountId: A['Unemployment Taxes'], credit: futa + suta, memo: 'FUTA and SUTA' });
          jl.push({ accountId: A.Checking, credit: net, memo: 'Net pay (direct deposit)' });
          return save({ type: 'journal', date: date, number: book.nextNumber('journal'), memo: 'Payroll — period ending ' + U.fmtDate(date), jlines: jl });
        });
      });
      // -- payroll tax deposits: federal on the 15th, state on the 20th (last month's balance), unemployment quarterly
      later(monthDay(ym, 15), 'Federal payroll tax deposit', function () {
        var due = book.accountBalance(A['Federal Withholding & FICA'], U.addDays(first, -1));
        if (!(due > 0)) return null;
        return save({ type: 'check', date: monthDay(ym, 15), contactId: V.irs, accountId: A.Checking, number: 'EFTPS', memo: 'Form 941 deposit', lines: [{ accountId: A['Federal Withholding & FICA'], amount: due, description: 'Federal payroll taxes — ' + U.monthLabel(U.addMonths(first, -1)) }] });
      });
      later(monthDay(ym, 20), 'State withholding', function () {
        var due = book.accountBalance(A['State Withholding'], U.addDays(first, -1));
        if (!(due > 0)) return null;
        return save({ type: 'check', date: monthDay(ym, 20), contactId: V.cdor, accountId: A.Checking, number: 'EFT', memo: 'Colorado withholding', lines: [{ accountId: A['State Withholding'], amount: due, description: 'State withholding — ' + U.monthLabel(U.addMonths(first, -1)) }] });
      });
      if (mm % 3 === 1) later(monthDay(ym, 28), 'Unemployment taxes', function () {
        var due = book.accountBalance(A['Unemployment Taxes'], U.addDays(first, -1));
        if (!(due > 0)) return null;
        return save({ type: 'check', date: monthDay(ym, 28), contactId: V.cdle, accountId: A.Checking, number: 'EFT', memo: 'FUTA / SUTA', lines: [{ accountId: A['Unemployment Taxes'], amount: due, description: 'Unemployment taxes — prior quarter' }] });
      });
      // -- sales tax: pay last month's tax to each agency on the 20th
      later(monthDay(ym, 20), 'Sales tax', function () {
        if (!book.paySalesTax || !OB.reports.salesTaxByAgency) return null;
        var rep = OB.reports.salesTaxByAgency(book, { from: START, to: U.addDays(first, -1) });
        var items = rep.rows.filter(function (x) { return x.due > 0; }).map(function (x) { return { agency: x.agency, amount: x.due }; });
        if (!items.length) return null;
        return book.paySalesTax({ date: monthDay(ym, 20), accountId: A.Checking, items: items, period: U.monthLabel(U.addMonths(first, -1)) });
      });
      // -- van loan: payment on the 10th, split interest / principal
      later(monthDay(ym, 10), 'Loan payment', function () {
        var bal = book.accountBalance(A['Loan Payable'], monthDay(ym, 9)); if (!(bal > 0)) return null;
        var interest = Math.round(bal * 0.0725 / 12), payment = Math.min(bal + interest, cents(k >= 6 ? 1590 : 820)), principal = payment - interest;
        return save({ type: 'check', date: monthDay(ym, 10), contactId: V.bank, accountId: A.Checking, number: 'ACH', memo: 'Vehicle loan payment',
          lines: [{ accountId: A['Loan Payable'], amount: principal, description: 'Principal' }, { accountId: A['Interest Expense'], amount: interest, description: 'Interest' }] });
      });
      // -- insurance: annual premium prepaid in January, expensed monthly
      if (mm === 1) later(monthDay(ym, 5), 'Insurance premium', function () {
        return save({ type: 'check', date: monthDay(ym, 5), contactId: V.insure, accountId: A.Checking, number: nextCheck(), memo: 'Annual business insurance', lines: [{ accountId: A['Prepaid Expenses'], amount: cents(k < 12 ? 7800 : 8280), description: 'General liability, auto and property — 12 months' }] });
      });
      later(end, 'Insurance expense', function () {
        var amt = book.accountBalance(A['Prepaid Expenses'], end); var monthsLeft = 13 - mm, x = Math.round(amt / monthsLeft);
        if (!(x > 0)) return null;
        return save({ type: 'journal', date: end, number: book.nextNumber('journal'), memo: 'Insurance expense for ' + U.monthLabel(first), jlines: [{ accountId: A.Insurance, debit: x }, { accountId: A['Prepaid Expenses'], credit: x }] });
      });
      // -- bank fees and savings interest
      later(monthDay(ym, 28), 'Bank fees', function () { return expense(monthDay(ym, 28), V.bank, A['Bank Charges & Fees'], cents(r(38, 96)), { memo: 'Monthly service fee and card processing' }); });
      later(end, 'Savings interest', function () {
        var bal = book.accountBalance(A.Savings, end), x = Math.round(bal * 0.0125 / 12); if (!(x > 0)) return null;
        return save({ type: 'deposit', date: end, accountId: A.Savings, memo: 'Interest paid', lines: [{ accountId: A['Interest Earned'], amount: x, description: 'Interest paid' }] });
      });
      // -- quarterly: move cash to savings, owner distribution, accountant
      if (mm % 3 === 0) {
        later(monthDay(ym, 26), 'Transfer to savings', function () { return save({ type: 'transfer', date: monthDay(ym, 26), accountId: A.Checking, toAccountId: A.Savings, amount: cents(6000), memo: 'Reserve transfer' }); });
        later(monthDay(ym, 27), 'Owner distribution', function () { return expense(monthDay(ym, 27), '', A["Owner's Draw"], cents(7500), { check: true, memo: 'Shareholder distribution' }); });
        later(monthDay(ym, 14), 'Accountant', function () {
          return bill(monthDay(ym, 14), V.cpa, [{ accountId: A['Legal & Professional Services'], amount: cents(mm === 3 ? 2400 : 950), description: mm === 3 ? 'Tax return preparation' : 'Quarterly bookkeeping review' }]).then(function (b) { T['cpa' + ym] = b; });
        });
        later(monthDay(ym, 28), 'Pay accountant', function () { var b = T['cpa' + ym]; return b ? payBill(monthDay(ym, 28), b) : null; });
        later(monthDay(ym, 15), 'State income tax', function () { return expense(monthDay(ym, 15), V.cdor, A['State Income Tax'], cents(mm === 3 ? 1650 : 1100), { check: true, memo: 'Colorado estimated income tax' }); });
      }
      // -- occasional independent installer (1099 vendor without a W-9 on file)
      if (mm === 5 || mm === 10) later(monthDay(ym, 17), 'Independent installer', function () { return expense(monthDay(ym, 17), V.morales, A.Contractors, cents(mm === 5 ? 1350 : 980), { check: true, memo: 'Weekend install crew', classId: K.Commercial }); });
      // -- inventory shrinkage count each quarter
      if (mm % 3 === 0) later(end, 'Inventory count', function () {
        if (onHand('camera', end) < 2) return null;
        return save({ type: 'invAdjust', date: end, number: book.nextNumber('invAdjust'), accountId: A['Inventory Shrinkage'], memo: 'Quarterly stock count', adjustments: [{ itemId: I.camera.id, qty: -1, memo: 'Damaged in the warehouse', auto: true, value: -Math.round(book.inventoryState(end)[I.camera.id].avg) }] });
      });
      // -- depreciation and amortization from the Fixed Asset Register at month end
      later(end, 'Depreciation', function () { return book.depreciationDue(end).some(function (x) { return x.due > 0; }) ? book.recordDepreciation(end) : null; });
    });

    /* ================= one-time events ================= */
    var mo = function (k, d) { return months[k] ? monthDay(months[k], d) : '9999-12-31'; };
    var last = months.length - 1;
    // year-end accrual of December utilities, reversed on January 1
    later(PRIOR_END, 'Year-end accrual', function () {
      return save({ type: 'journal', date: PRIOR_END, number: book.nextNumber('journal'), memo: 'Accrue December contract labor not yet billed', jlines: [{ accountId: A.Contractors, debit: cents(1250), classId: K.Commercial }, { accountId: A['Accrued Liabilities'], credit: cents(1250) }] })
        .then(function (je) { T.accrual = je; });
    });
    later(Y + '-01-01', 'Reverse accrual', function () { return T.accrual ? book.reverseJournal(T.accrual.id, Y + '-01-01') : null; });
    // a second van, bought in June of last year: down payment by check, the rest financed
    later(mo(5, 14), 'New van', function () {
      return save({ type: 'check', date: mo(5, 14), contactId: V.bank, accountId: A.Checking, number: nextCheck(), memo: 'Service Van #2 — down payment', lines: [{ accountId: A.Vehicles, amount: cents(8500), description: 'Service Van #2 down payment' }] })
        .then(function () { return save({ type: 'journal', date: mo(5, 14), number: book.nextNumber('journal'), memo: 'Service Van #2 — loan proceeds paid to dealer', jlines: [{ accountId: A.Vehicles, debit: cents(38000) }, { accountId: A['Loan Payable'], credit: cents(38000) }] }); })
        .then(function () { return book.saveFixedAsset({ name: 'Service Van #2', accountId: A.Vehicles, accumAccountId: A['Accumulated Depreciation'], expenseAccountId: A.Depreciation, inService: mo(5, 14), cost: cents(46500), salvage: cents(7000), method: 'SL', lifeMonths: 60, taxMethod: 'MACRS', taxClass: 5 }); })
        .then(function (a) { FA.van2 = a.id; });
    });
    // website rebuild, capitalized and amortized over three years
    later(mo(2, 9), 'Website', function () {
      return bill(mo(2, 9), V.web, [{ accountId: A['Website & Software'], amount: cents(12600), description: 'Website rebuild with online booking' }], { number: 'PF-2207' })
        .then(function (b) { T.webBill = b; return book.saveFixedAsset({ name: 'Website rebuild', accountId: A['Website & Software'], accumAccountId: A['Accumulated Amortization'], expenseAccountId: A.Amortization, inService: mo(2, 9), cost: cents(12600), salvage: 0, method: 'SL', lifeMonths: 36 }); });
    });
    later(mo(2, 23), 'Pay web studio', function () { return T.webBill ? payBill(mo(2, 23), T.webBill) : null; });
    // the 2019 van is sold this year (gain on sale)
    later(mo(14, 18), 'Sell old van', function () {
      return book.disposeFixedAsset(FA.van0, { date: mo(14, 18), proceeds: cents(6800), depositAccountId: A.Checking }).then(function (x) { T.disposal = x.disposal; });
    });
    // customer returns two cameras: credit memo applied to the open invoice
    later(mo(4, 20), 'Credit memo', function () {
      var inv = jobInvoices.filter(function (t) { var x = book.txById[t.id]; return x.date <= mo(4, 20) && book.openBalance(x) > cents(400) && x.lines.some(function (l) { return l.itemId === I.camera.id; }); }).pop();
      if (!inv) return null;
      var t = book.txById[inv.id], line = t.lines.find(function (l) { return l.itemId === I.camera.id; });
      return save({ type: 'creditMemo', date: mo(4, 20), contactId: t.contactId, number: book.nextNumber('creditMemo'), taxId: t.taxId, fromInvoiceId: t.id, memo: 'Returned two cameras (wrong model)', classId: t.classId,
        lines: [{ itemId: I.camera.id, accountId: line.accountId, description: 'Returned — ' + line.description, qty: 2, rate: line.rate, taxable: line.taxable, classId: line.classId }] })
        .then(function (cm) { var open = Math.min(book.openBalance(book.txById[cm.id]), book.openBalance(book.txById[t.id])); return book.applyCredit(cm.id, t.id, open, mo(4, 20)); });
    });
    // overpayment refunded: a credit memo and a refund check
    later(mo(9, 8), 'Credit and refund', function () {
      return save({ type: 'creditMemo', date: mo(9, 8), contactId: C.harlow, number: book.nextNumber('creditMemo'), memo: 'Goodwill credit — delayed install', classId: K.Residential,
        lines: [{ itemId: I.labor.id, accountId: I.labor.incomeAccountId, description: 'Goodwill credit', qty: 2, rate: I.labor.price, classId: K.Residential }] })
        .then(function (cm) { return save({ type: 'customerRefund', date: mo(9, 12), contactId: C.harlow, accountId: A.Checking, number: nextCheck(), amount: book.openBalance(book.txById[cm.id]), memo: 'Refund of goodwill credit', applications: [{ txnId: cm.id, amount: book.openBalance(book.txById[cm.id]) }] }); });
    });
    // defective panels returned to the supplier: vendor credit, used on the next Northstar bill
    later(mo(7, 16), 'Vendor credit', function () {
      if (onHand('panel', mo(7, 16)) < 2) return null;
      return save({ type: 'vendorCredit', date: mo(7, 16), contactId: V.northstar, number: 'RMA-7781', memo: 'Two defective alarm panels returned',
        lines: [{ itemId: I.panel.id, accountId: I.panel.assetAccountId, description: 'Alarm Control Panel — RMA', qty: 2, rate: I.panel.cost }] }).then(function (vc) { T.vcredit = vc; });
    });
    // retainer from Aspen Grove for the Building C retrofit, applied on the first progress invoice
    later(mo(last - 5, 4), 'Customer deposit', function () {
      if (!book.receiveDeposit) return null;
      return book.receiveDeposit({ date: mo(last - 5, 4), contactId: C.aspenC, accountId: A.Checking, amount: cents(5000), memo: 'Retainer — Building C retrofit' }).then(function (sr) { T.retainer = sr; });
    });
    later(mo(last - 4, 3), 'Progress invoice with deposit', function () {
      var dep = book.depositAccount ? book.depositAccount() : null; if (!dep || !T.retainer) return null;
      if (onHand('camera', mo(last - 4, 3)) < 12 || onHand('panel', mo(last - 4, 3)) < 2) return null;
      return invoice(mo(last - 4, 3), C.aspenC, [itemLine('camera', 12, C.aspenC), itemLine('panel', 2, C.aspenC), itemLine('labor', 24, C.aspenC),
        { accountId: dep.id, amount: -cents(5000), description: 'Less retainer received', contactId: C.aspenC, classId: K.Commercial }], { number: book.nextNumber('invoice'), memo: 'Building C — phase 1' })
        .then(function (inv) { T.aspenPhase1 = inv; });
    });
    later(mo(last - 3, 2), 'Phase 1 payment', function () { return T.aspenPhase1 ? pay(mo(last - 3, 2), T.aspenPhase1, undefined, { toBank: true }) : null; });
    // Mesa Coffee Roasters never paid: written off as bad debt
    later(mo(13, 30), 'Bad debt', function () {
      var open = book.transactions.filter(function (t) { return t.type === 'invoice' && t.status === 'posted' && t.contactId === C.mesa && book.openBalance(t) > 0; });
      return open.reduce(function (p, t) { return p.then(function () { return book.writeOffInvoice(t.id, { date: mo(13, 30), memo: 'Customer closed; balance uncollectible' }); }); }, Promise.resolve());
    });
    // Daniel Ortiz's check bounced: charge back with a fee, then he paid again
    later(mo(6, 25), 'Bounced payment', function () {
      if (!T.ortizPay || !book.recordBouncedPayment) return null;
      return book.recordBouncedPayment(T.ortizPay.id, { date: U.addDays(T.ortizPay.date, 6) > mo(6, 25) ? mo(6, 25) : U.addDays(T.ortizPay.date, 6), bankFee: cents(15), customerFee: cents(25) })
        .then(function () { var ch = book.transactions.find(function (t) { return t.status === 'posted' && t.bounceOf === T.ortizPay.id; }); T.bounce = ch; });
    });
    later(mo(7, 4), 'Repayment after bounce', function () { return T.bounce ? pay(mo(7, 4), T.bounce, undefined, { ref: 'Cashier check' }) : null; });
    // finance charge on Chen Residence's overdue balance, two weeks ago
    later(U.addDays(today, -14), 'Finance charge', function () {
      if (!book.financeChargePreview) return null;
      var asOf = U.addDays(today, -14), fc = book.company.financeCharge;
      var rows = book.financeChargePreview({ asOf: asOf, apr: fc.apr, minCharge: fc.minCharge, graceDays: fc.graceDays }).filter(function (x) { return x.contactId === C.chen; });
      return rows.length ? book.assessFinanceCharges(rows, { asOf: asOf }) : null;
    });
    // legal settlement this year (an EBITDA add-back)
    later(mo(16, 11), 'Legal settlement', function () {
      return bill(mo(16, 11), V.law, [{ accountId: A['Legal & Professional Services'], amount: cents(8500), description: 'Settlement of former employee wage claim', classId: K.Commercial },
        { accountId: A['Legal & Professional Services'], amount: cents(2150), description: 'Legal fees — wage claim', classId: K.Commercial }], { number: 'HL-1042' })
        .then(function (b) { T.settlement = b; return payBill(mo(16, 25), b); });
    });
    // a check written by mistake and voided
    later(mo(15, 6), 'Voided check', function () {
      return expense(mo(15, 6), V.office, A['Office Supplies & Software'], cents(312.4), { check: true, memo: 'Printer toner' })
        .then(function (t) { return book.voidTransaction(t.id, 'Paid by card instead; check destroyed'); });
    });
    // open documents at the end: an estimate, a sales order, and the lot 17 bid
    later(U.addDays(today, -6), 'Open estimate', function () {
      return save({ type: 'estimate', date: U.addDays(today, -6), contactId: C.juniper, number: book.nextNumber('estimate'), taxId: TAX.arvada, classId: K.Commercial, memo: 'Clubhouse camera upgrade',
        lines: [itemLine('camera', 8, C.juniper), itemLine('kit', 3, C.juniper), itemLine('labor', 12, C.juniper)] });
    });
    later(U.addDays(today, -3), 'Sales order', function () {
      return save({ type: 'salesOrder', date: U.addDays(today, -3), contactId: C.lot17, number: book.nextNumber('salesOrder'), taxId: TAX.arvada, classId: K.Residential, memo: 'Lot 17 smart-home package',
        lines: [itemLine('thermo', 2, C.lot17), itemLine('lock', 3, C.lot17), itemLine('doorbell', 1, C.lot17), itemLine('labor', 10, C.lot17)] });
    });

    /* ================= run, then wrap up ================= */
    var total = 0, done = 0;
    var progress = function (label) { done++; if (opts.onProgress && (done % 10 === 0 || done === total)) opts.onProgress(done, total, label); };
    var runList = function (list, labelOf, fnOf) {
      return list.reduce(function (p, x) {
        return p.then(function () {
          return Promise.resolve().then(function () { return fnOf(x)(); }).catch(function (e) {
            var msg = labelOf(x) + ': ' + (e && e.message || e);
            warnings.push(msg);
            if (opts.strict) throw new Error(msg);
          }).then(function () { progress(labelOf(x)); });
        });
      }, Promise.resolve());
    };
    var wrapUp = [];
    // budgets for this year: last year's actuals per month, plus growth
    wrapUp.push(function () {
      var amounts = {}, cls = {};
      book.accounts.forEach(function (a) {
        if (!OB.schema.isPL(a.type)) return;
        var row = [], any = false;
        for (var m = 0; m < 12; m++) {
          var f = (Y - 1) + '-' + String(m + 1).padStart(2, '0') + '-01', v = book.accountBalance(a.id, U.monthEnd(f), f);
          var b = round5(Math.round(v * (a.type === 'income' ? 1.1 : 1.05)));
          row.push(b); if (b) any = true;
        }
        if (any) amounts[a.id] = row;
      });
      ['Sales', 'Services'].forEach(function (n) { if (amounts[A[n]]) cls[A[n]] = amounts[A[n]].map(function (v) { return round5(Math.round(v * 0.42)); }); });
      return book.saveBudget({ name: 'FY' + Y + ' Operating Budget', fyStart: Y + '-01-01', amounts: amounts })
        .then(function () { return book.saveBudget({ name: 'FY' + Y + ' Commercial', fyStart: Y + '-01-01', classId: K.Commercial, amounts: cls }); });
    });
    // reconciliations: checking and the card, every month through two months ago; a few late checks stay outstanding
    wrapUp.push(function () {
      var through = U.monthEnd(U.addMonths(U.monthStart(today), -2)), stmts = months.map(function (ym) { return U.monthEnd(ym + '-01'); }).filter(function (d) { return d <= through; });
      return [A.Checking, A['Business Credit Card']].reduce(function (p, accountId) {
        return stmts.reduce(function (p2, sd) {
          return p2.then(function () {
            var a = book.accById[accountId], sign = book.normalSign(a), refs = [];
            (book.splitIndex()[accountId] || []).forEach(function (e) {
              if (e.t.status !== 'posted' || e.s.cleared === 'R' || e.t.date > sd) return;
              var late = U.daysBetween(e.t.date, sd) < 3 && (e.t.type === 'check' || e.t.type === 'billPayment') && sd !== stmts[0];
              if (late) return;   // still in the mail on the statement date
              refs.push({ txnId: e.t.id, i: e.i });
            });
            if (!refs.length) return null;
            var ending = book.reconciledBalance(accountId) + U.sum(refs, function (x) { return sign * book.txById[x.txnId].splits[x.i].amount; });
            return book.finishReconciliation(accountId, sd, ending, refs);
          });
        }, p);
      }, Promise.resolve());
    });
    // bank feed: the last three weeks of the checking account and the card, as the bank sent them
    wrapUp.push(function () {
      if (!book.importBankLines) return null;
      var from = U.addDays(today, -21), feeds = [[A.Checking, 'Checking — First Mesa Bank (demo).csv'], [A['Business Credit Card'], 'Business card statement (demo).csv']];
      return feeds.reduce(function (p, f) {
        return p.then(function () {
          var accountId = f[0], rows = [];
          (book.splitIndex()[accountId] || []).forEach(function (e) {
            if (e.t.status !== 'posted' || e.t.date < from || e.s.cleared === 'R') return;
            var c = book.contactById[e.t.contactId], desc = (c ? c.name : e.t.memo || OB.schema.TXN_TYPES[e.t.type].label).toUpperCase().replace(/[^A-Z0-9 &]/g, ' ').replace(/\s+/g, ' ').trim();
            if (e.t.type === 'deposit') desc = 'DEPOSIT';
            if (e.t.type === 'transfer') desc = accountId === A.Checking ? 'ONLINE TRANSFER' : 'PAYMENT THANK YOU';
            rows.push({ date: U.addDays(e.t.date, e.t.type === 'check' || e.t.type === 'billPayment' ? 2 : 0) > today ? e.t.date : U.addDays(e.t.date, e.t.type === 'check' || e.t.type === 'billPayment' ? 2 : 0), description: desc, amount: e.s.amount, checkNo: /^\d+$/.test(e.t.number || '') ? e.t.number : '' });
          });
          if (accountId === A.Checking) rows.push({ date: U.addDays(today, -9), description: 'SERVICE FEE ANALYSIS', amount: -cents(12.5) }, { date: U.addDays(today, -6), description: 'MOBILE DEPOSIT REF 88213', amount: cents(640) },
            { date: U.addDays(today, -4), description: 'FRONT RANGE POWER AUTOPAY', amount: -cents(86.17) }, { date: U.addDays(today, -2), description: 'INTEREST PAID', amount: cents(3.21) });
          else rows.push({ date: U.addDays(today, -12), description: 'BLUE SPRUCE COFFEE CO', amount: -cents(18.75) }, { date: U.addDays(today, -8), description: 'FLEETLINE FUEL #2241', amount: -cents(74.6) },
            { date: U.addDays(today, -5), description: 'HARDWARE DEPOT LAKEWOOD', amount: -cents(146.32) }, { date: U.addDays(today, -5), description: 'HARDWARE DEPOT LAKEWOOD', amount: -cents(146.32) },
            { date: U.addDays(today, -1), description: 'SPEEDY PRINT & SIGN', amount: -cents(82.4) });
          var extra = U.sum(rows.slice(rows.length - (accountId === A.Checking ? 4 : 5)), function (x) { return x.amount; }) + (accountId === A.Checking ? 0 : cents(146.32));   // the duplicate hold is not in the balance
          rows = rows.filter(function (x) { return x.date <= today && x.amount; });
          // the bank's balance: the books plus the lines the bank has that the books do not (yet)
          var bal = book.accountBalance(accountId, today) + book.normalSign(book.accById[accountId]) * extra;
          return book.importBankLines(accountId, rows, { fileName: f[1], source: 'csv', endingBalance: bal, endingDate: today });
        });
      }, Promise.resolve()).then(function () {
        // a few lines already handled, so the feed shows each state: matched, added by a rule, and excluded
        var lines = book.bankLines.filter(function (l) { return l.status === 'review'; }), jobs = [];
        var m = lines.find(function (l) { return l.accountId === A.Checking && l.description === 'DEPOSIT'; });
        if (m) {
          var cand = (book.splitIndex()[A.Checking] || []).find(function (e) { return e.t.status === 'posted' && e.t.type === 'deposit' && e.s.amount === m.amount && e.s.cleared !== 'R'; });
          if (cand) jobs.push(function () { return book.postBankLine(m.id, { kind: 'match', txnId: cand.t.id, splitIndex: cand.i }); });
        }
        var fee = lines.find(function (l) { return l.description === 'SERVICE FEE ANALYSIS'; });
        if (fee) jobs.push(function () { return book.postBankLine(fee.id, { kind: 'add', categoryId: A['Bank Charges & Fees'], contactId: V.bank, memo: 'Account analysis fee' }); });
        var dupes = lines.filter(function (l) { return l.description === 'HARDWARE DEPOT LAKEWOOD'; });
        if (dupes.length > 1) jobs.push(function () { return book.excludeBankLines([dupes[1].id], 'Duplicate authorization hold'); });
        return jobs.reduce(function (p, fn) { return p.then(fn); }, Promise.resolve());
      });
    });
    // recurring templates
    wrapUp.push(function () {
      var nextMonth = U.addMonths(U.monthStart(today), 1);
      return book.saveRecurring({ name: 'Office and warehouse rent', frequency: 'monthly', nextDate: nextMonth, template: { type: 'bill', contactId: V.granite, terms: 0, lines: [{ accountId: A['Rent & Lease'], amount: cents(4410), description: 'Office and warehouse rent' }] } })
        .then(function () { return book.saveRecurring({ name: 'Rocky Mountain Telecom — phone and internet', frequency: 'monthly', nextDate: U.addDays(nextMonth, 4), template: { type: 'expense', contactId: V.telecom, accountId: A['Business Credit Card'], lines: [{ accountId: A.Utilities, amount: cents(309), description: 'Phone and internet' }] } }); })
        .then(function () { return book.saveRecurring({ name: 'Juniper Creek HOA — monitoring', frequency: 'monthly', nextDate: U.addDays(nextMonth, 1), template: { type: 'invoice', contactId: C.juniper, terms: 30, taxId: '', lines: [itemLine('monitor', 64, C.juniper, { classId: K.Monitoring })] } }); })
        .then(function () { return book.saveRecurring({ name: 'Insurance expense', frequency: 'monthly', nextDate: U.monthEnd(nextMonth), active: false, template: { type: 'journal', jlines: [{ accountId: A.Insurance, debit: cents(690) }, { accountId: A['Prepaid Expenses'], credit: cents(690) }] } }); });
    });
    // memorized reports
    wrapUp.push(function () {
      var list = [{ name: 'P&L by class — this year', report: 'pnl', params: { by: 'class', from: Y + '-01-01', to: today }, group: 'Management' },
        { name: 'P&L vs. last year', report: 'pnl', params: { cmp: 'py,chg,pchg', from: Y + '-01-01', to: today }, group: 'Management' },
        { name: 'A/R aging — collections call list', report: 'araging', params: {}, group: 'Collections' }];
      return list.reduce(function (p, x) { return p.then(function () { return book.saveReport(x); }); }, Promise.resolve());
    });
    // EBITDA: mapping, adjustments in each state, and a forecast
    wrapUp.push(function () {
      if (!book.saveEbitdaMapping) return null;
      var map = {}; map[A['Interest Expense']] = 'interestExpense'; map[A['Interest Earned']] = 'interestIncome'; map[A.Depreciation] = 'depreciation'; map[A.Amortization] = 'amortization'; map[A['State Income Tax']] = 'incomeTax';
      var ids = {};
      return book.saveEbitdaMapping({ mapping: map, interestIncome: 'deduct', note: 'Demo mapping confirmed by the bookkeeper' })
        .then(function () {
          var t = T.settlement && book.txById[T.settlement.id]; if (!t) return null;
          var i = t.splits.findIndex(function (s) { return s.accountId === A['Legal & Professional Services'] && s.amount === cents(8500); }); if (i < 0) return null;
          return book.saveEbitdaAdjustment({ title: 'Wage claim settlement', category: 'litigation', basis: 'linked', links: [{ txnId: t.id, i: i }], recurrence: 'nonrecurring', cashSettled: true, preparedBy: D.PREPARER,
            explanation: 'One-time settlement of a former employee wage claim; not expected to recur. Legal fees for the claim stay in operating expenses.' })
            .then(function (a) { ids.settle = a.id; return book.submitEbitdaAdjustment(a.id); })
            .then(function () { return book.approveEbitdaAdjustment(ids.settle, { by: D.APPROVER, note: 'Agreed to the settlement agreement and the payment.' }); });
        })
        .then(function () {
          var t = T.disposal && book.txById[T.disposal.id]; if (!t) return null;
          var g = book.accounts.find(function (a) { return /gain\/loss on sale/i.test(a.name); }); if (!g) return null;
          var i = t.splits.findIndex(function (s) { return s.accountId === g.id; }); if (i < 0) return null;
          return book.saveEbitdaAdjustment({ title: 'Gain on sale of 2019 van', category: 'disposal', basis: 'linked', links: [{ txnId: t.id, i: i }], recurrence: 'nonrecurring', cashSettled: true, preparedBy: D.PREPARER,
            explanation: 'Gain on the sale of a fully depreciated service van is not part of ongoing operations.' }).then(function (a) { return book.submitEbitdaAdjustment(a.id); });
        })
        .then(function () {
          return book.saveEbitdaAdjustment({ title: 'Owner salary to market rate', category: 'ownerComp', basis: 'manual', date: U.addDays(today, -10), amount: cents(12000), recurrence: 'recurring', preparedBy: D.PREPARER,
            explanation: 'The owner is paid $12,000 a year more than a hired general manager would cost (market survey on file); normalized for a buyer’s view.' });
        })
        .then(function () {
          return book.saveEbitdaScenario({ kind: 'forecast', name: 'FY' + (Y + 1) + ' — base case', asOf: U.monthEnd(U.addMonths(U.monthStart(today), -1)), drivers: { revenuePct: 12, cogsPct: 10, opexPct: 6 },
            below: { interestExpense: '1900', incomeTax: '5200', depreciation: '18500', amortization: '4200' }, preparedBy: D.PREPARER,
            assumptions: ['Lot 17 and two more Ridgeview lots are awarded in the first half.', 'Monitoring plans grow by 40 accounts.', 'Rent rises 5% on renewal in January.'] });
        });
    });
    // close last year: the books are locked through December 31
    wrapUp.push(function () { return today > PRIOR_END ? book.saveCompany({ closingDate: PRIOR_END }) : null; });

    return runList(setup, function () { return 'Setting up'; }, function (fn) { return fn; })
      .then(function () {
        events.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.n - b.n; });
        total = setup.length + events.length + wrapUp.length;
        return runList(events, function (e) { return e.label + ' ' + e.date; }, function (e) { return e.fn; });
      })
      .then(function () { return runList(wrapUp, function () { return 'Finishing'; }, function (fn) { return fn; }); })
      .then(function () {
        return { transactions: book.transactions.length, contacts: book.contacts.length, items: book.items.length, warnings: warnings };
      });
  };
})(typeof window !== 'undefined' ? window : globalThis);
