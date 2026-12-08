// Node tests for the billing → IIF core engine. Run: node tools/billing-iif/tests/core.test.js
const B = require('../src/core.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), m + ' — got ' + JSON.stringify(a) + ' want ' + JSON.stringify(b));

// money and dates
eq(B.parseMoney('$1,250.00'), 125000, 'money with $ and comma');
eq(B.parseMoney('(250)'), -25000, 'money in parentheses');
eq(B.parseMoney(99.995), 10000, 'number rounding');
ok(isNaN(B.parseMoney('abc')), 'non-number is NaN');
eq(B.parseMoney(''), null, 'blank is null');
eq(B.parseDate('1/15/2026'), '2026-01-15', 'US date');
eq(B.parseDate('2026-02-03'), '2026-02-03', 'ISO date');
eq(B.parseDate('Jan 5, 2026'), '2026-01-05', 'month name date');
eq(B.parseDate(46023), '2026-01-01', 'Excel serial date');
eq(B.parseDate('2/30/2026'), null, 'impossible date');
eq(B.parseDate(new Date(2026, 6, 12)), '2026-07-12', 'Date object');
eq(B.qbDate('2026-07-02'), '7/2/2026', 'IIF date format');

// return types
eq(B.returnType('1040'), 'Personal', '1040'); eq(B.returnType('Individual'), 'Personal', 'individual');
eq(B.returnType('1120S'), 'Corporate', '1120S'); eq(B.returnType('S Corp'), 'Corporate', 's corp');
eq(B.returnType('Form 1065'), 'Partnership', '1065'); eq(B.returnType('1041 Trust'), 'Trust', '1041');
eq(B.returnType('1040-X'), 'Amended', 'amended'); eq(B.returnType('xyz'), '', 'unknown type');

// header detection with messy headers (non-breaking spaces, line breaks)
const hdr = ['  Client Name ', 'Date\n Printed', 'Gross\n Invoice Amt', ''];
const rows = [['Title row'], hdr, ['SMITH EL', new Date(2026, 1, 1), 250, ''], ['DOE JOHN', new Date(2026, 1, 2), '1,000.00', ''], ['Total', '', 1250, '']];
const hr = B.findHeaderRow(rows); eq(hr, 1, 'header row found');
const roles = B.detectColumns(rows[hr], rows.slice(hr + 1)); eq(roles, ['name', 'date', 'amount', ''], 'roles detected');
const ex = B.extractRecords({ name: 'Personal', rows, headerRow: hr, roles, sheetType: 'Personal' });
eq(ex.records.length, 2, 'two records'); eq(ex.skipped.map(s => s.reason), ['Total row'], 'total row skipped');
eq(ex.records[1].amount, 100000, 'amount text parsed');
eq(B.detectColumns(['Invoice #', 'Customer', 'Return Type', 'Fee', 'Amount Paid', 'Tax Year'], [['1001', 'A B', '1040', 300, 300, 2025]]), ['docnum', 'name', 'type', 'amount', '', 'year'], 'paid column not taken as fee');
eq(B.detectColumns(['First Name', 'Last Name', 'Fee'], [['EL', 'Smith', 100]]), ['first', 'last', 'amount'], 'first/last columns');

eq(B.detectColumns(['Customer:Job', 'Customer Message', 'Customer Taxable', 'Due Date', 'Amount'], [['DOCNUM', 'INVMEMO', 'NAMEISTAXABLE', 'DUEDATE', 'AMOUNT'], ['A', 'Thanks', 'N', '1/31/2026', 5]]), ['name', 'invmemo', 'nametaxable', 'duedate', 'amount'], 'template headers and IIF field-name row');

// name matching
const idx = B.buildIndex(['SMITH EL', 'ACME HOLDINGS LLC', 'ACME HOLDINGS INC', 'JONES GROUP:2500 NORTH OCEAN LLC', 'JONES GROUP:2505 NORTH OCEAN LLC', 'JOHN & MARY DOE', '103 RIDGEDALE AVENUE']);
['EL Smith', 'EL,Smith', 'Smith EL', 'Smith, E.L.', 'smith  el'].forEach(n => { const m = B.matchName(n, idx, {}); ok(m.status === 'exact' && m.match.full === 'SMITH EL', 'exact match for ' + n + ' got ' + m.status + ' ' + (m.match && m.match.full)); });
let m = B.matchName('Acme Holdings, L.L.C.', idx, {}); eq([m.status, m.match.full], ['exact', 'ACME HOLDINGS LLC'], 'LLC spelled with dots');
m = B.matchName('Acme Holdings', idx, {}); eq(m.status, 'likely', 'two Acme entities → review, not auto');
m = B.matchName('2500 N OCEAN', idx, {}); eq([m.status, m.match.full], ['likely', 'JONES GROUP:2500 NORTH OCEAN LLC'], 'job found, numbers exact');
m = B.matchName('DOE, JOHN & MARY', idx, {}); eq(m.match.full, 'JOHN & MARY DOE', 'last-comma-first couple');
m = B.matchName('103 RIDGEDALE AVE', idx, {}); eq(m.match.full, '103 RIDGEDALE AVENUE', 'AVE = AVENUE');
m = B.matchName('Totally Different Co', idx, {}); eq(m.status, 'none', 'no match');
m = B.matchName('Acme Holdings', idx, { [B.aliasKey('Acme Holdings')]: 'ACME HOLDINGS INC' }); eq([m.status, m.match.full], ['exact', 'ACME HOLDINGS INC'], 'remembered alias');

// description year
eq(B.describe('Fees For Filing Personal Tax Returns For CY', 2025), 'Fees For Filing Personal Tax Returns For CY 2025', 'For CY gets year');
eq(B.describe('Prep for {year} {type}', 2024, 'Trust'), 'Prep for 2024 Trust', 'template placeholders');
eq(B.describe('For CY 2023 work', 2025), 'For CY 2023 work', 'existing year kept');
eq(B.describe('Personal returns For CY', ''), 'Personal returns For CY', 'year off leaves text');
eq(B.taxYear({ date: '2026-03-01', year: 2024 }, { yearMode: 'none' }), '', 'year off');
eq(B.nextDoc('INV-0099'), 'INV-0100', 'next invoice number keeps padding');

const badYear = B.buildInvoices([{ id: 'z', rawName: 'X', amount: 100, date: '2026-01-01', type: '', docnum: '', item: 'I', cls: '', desc: '', qty: null, rate: null, year: null, extra: {} }], { customerFor: () => ({ name: 'X' }), settings: { yearMode: 'fixed', fixedYear: 0, defaultIncome: 'Inc', descMode: 'none' } });
ok(badYear.invoices[0].conflicts.some(c => /not a valid year/.test(c)), 'year 0 blocked'); eq(badYear.invoices[0].lines[0].desc, '', 'description off');
// invoices, validation, IIF
const recs = [
  { id: 'a', rawName: 'EL Smith', amount: 25000, date: '2026-03-01', type: 'Personal', docnum: '', item: '', cls: '', desc: '', qty: null, rate: null, year: null, extra: {} },
  { id: 'b', rawName: 'New Client LLC', amount: 120000, date: '2026-03-02', type: 'Corporate', docnum: '', item: '', cls: '', desc: '', qty: null, rate: null, year: 2024, extra: {} }];
const ctx = { customerFor: r => r.rawName === 'EL Smith' ? { name: 'SMITH EL' } : { name: 'NEW CLIENT LLC', isNew: true },
  mapping: { Personal: { item: 'Personal', cls: 'Personal' }, Corporate: { item: 'Corporation', cls: 'Corporate' } },
  items: { PERSONAL: { accnt: 'Income:Personal', desc: 'Personal returns For CY' }, CORPORATION: { accnt: 'Income:Corp', desc: 'Corp returns For CY' } },
  settings: { arAccount: 'Accounts Receivable', invMode: 'column', fallback: 'start', startNumber: '0099', yearMode: 'minus1' } };
const res = B.buildInvoices(recs, ctx);
eq(res.invoices.map(i => i.docnum), ['0099', '0100'], 'auto numbering'); eq(res.nextNumber, '0101', 'next number');
eq(res.invoices[0].lines[0].desc, 'Personal returns For CY 2025', 'year = date year − 1');
eq(res.invoices[1].lines[0].desc, 'Corp returns For CY 2024', 'year column wins');
const v = B.validate(res.invoices, { customers: { 'SMITH EL': 1 }, items: ctx.items, classes: { PERSONAL: 1, CORPORATE: 1 } }, {});
eq(v.errors.map(e => e.msg), [], 'valid invoices');
const iif = B.toIIF(res.invoices, {});
ok(/^!CUST\tNAME\tBADDR1\r\nCUST\tNEW CLIENT LLC\t/.test(iif.text), 'new customer block first');
ok(iif.text.indexOf('TRNS\t\tINVOICE\t3/1/2026\tAccounts Receivable\tSMITH EL\tPersonal\t250.00\t0099') >= 0, 'TRNS row');
ok(iif.text.indexOf('SPL\t\tINVOICE\t3/1/2026\tIncome:Personal\t\tPersonal\t-250.00\t0099\tPersonal returns For CY 2025\tN\t-1\t250.00\tPersonal\tN') >= 0, 'SPL row');
eq(B.checkIIF(iif.text).problems, [], 'balanced'); ok(/\r\n$/.test(iif.text) && !/[^\r]\n/.test(iif.text), 'CRLF line ends');
const dup = B.buildInvoices(recs.map(r => Object.assign({}, r, { docnum: 'X1' })), Object.assign({}, ctx, { settings: Object.assign({}, ctx.settings, { invMode: 'column' }) }));
ok(B.validate(dup.invoices, {}, {}).errors.some(e => /different customers/.test(e.msg)), 'same invoice # for two customers is an error');
const hist = { fps: { [B.fingerprint(res.invoices[0])]: '12/1/2026' }, docs: { '0100': '12/1/2026' } };
eq(B.validate(res.invoices, {}, hist).warnings.length, 2, 'already-exported warnings');
eq(Array.from(B.toAnsi('a—bé')), [97, 0x97, 98, 0xe9], 'ANSI bytes');
eq(B.clean('a\tb\n"c"'), "a b 'c'", 'clean text');
const p = B.parseIIF('!CUST\tNAME\tHIDDEN\r\nCUST\tA:B\tN\r\n!INVITEM\tNAME\tDESC\r\nINVITEM\tX\t"Fees, CY"\r\n');
eq([p.CUST[0].NAME, p.INVITEM[0].DESC], ['A:B', 'Fees, CY'], 'IIF list parse');
eq(B.toTemplateRows(res.invoices)[1].slice(0, 9), ['0099', '3/1/2026', 'SMITH EL', 'Personal', 'Personal', 'Personal returns For CY 2025', 1, 250, 250], 'template row');

// create anything missing
const mi = B.buildInvoices([{ id: 'm', rawName: 'Z', amount: 5000, date: '2026-01-05', type: 'Trust', docnum: '', item: '', cls: '', desc: '', qty: null, rate: null, year: null, extra: {} }],
  { customerFor: () => ({ name: 'NEW GROUP:NEW TRUST', isNew: true }), mapping: { Trust: { item: 'Tax:Trust Prep', cls: 'Fiduciary:Trust', accnt: 'Fees:Trust Fees', desc: 'Trust return For CY' } }, items: {}, settings: { arAccount: 'Accounts Receivable', yearMode: 'minus1' } }).invoices;
const L2 = { customers: { 'OLD': 1 }, items: { PERSONAL: { accnt: 'Fees:Personal' } }, classes: { PERSONAL: 1 }, accounts: {}, createMissing: true };
const mk = B.missing(mi, L2);
eq(mk.customers, ['NEW GROUP', 'NEW GROUP:NEW TRUST'], 'missing customers with parent');
eq(mk.items.map(i => i.name + '>' + i.accnt), ['Tax>Fees:Trust Fees', 'Tax:Trust Prep>Fees:Trust Fees'], 'missing items with parent');
eq(mk.items[1].desc, 'Trust return For CY', 'new item gets description');
eq(mk.classes, ['Fiduciary', 'Fiduciary:Trust'], 'missing classes with parent');
eq(mk.accounts.map(a => a.name + '/' + a.type), ['Fees:Trust Fees/INC'], 'income account not used by any item is created; known parent Fees skipped');
const v2 = B.validate(mi, L2, {}); eq(v2.errors.map(e => e.msg), [], 'create mode: missing names are not errors'); ok(v2.warnings.length >= 3, 'create mode: warnings list what will be created');
ok(B.validate(mi, Object.assign({}, L2, { createMissing: false }), {}).errors.length >= 2, 'without create mode they are errors');
const t2 = B.toIIF(mi, { create: mk }).text.split('\r\n');
eq(t2.slice(0, 13), ['!ACCNT\tNAME\tACCNTTYPE', 'ACCNT\tFees:Trust Fees\tINC', '!CLASS\tNAME', 'CLASS\tFiduciary', 'CLASS\tFiduciary:Trust', '!INVITEM\tNAME\tINVITEMTYPE\tDESC\tACCNT\tPRICE\tTAXABLE', 'INVITEM\tTax\tSERV\t\tFees:Trust Fees\t0.00\tN', 'INVITEM\tTax:Trust Prep\tSERV\tTrust return For CY\tFees:Trust Fees\t0.00\tN', '!CUST\tNAME\tBADDR1', 'CUST\tNEW GROUP\tNEW GROUP', 'CUST\tNEW GROUP:NEW TRUST\tNEW TRUST', '!TRNS\tTRNSID\tTRNSTYPE\tDATE\tACCNT\tNAME\tCLASS\tAMOUNT\tDOCNUM\tMEMO\tCLEAR\tTOPRINT\tNAMEISTAXABLE\tPAID', t2[12]], 'list blocks before invoices, parents first');

// connector
const full = { format: 'vaultbook-qb-full', company: { CompanyName: 'Firm' }, lists: {
  Customer: [{ FullName: 'A:B', IsActive: 'true' }, { FullName: 'OLD', IsActive: 'false' }],
  Item: [{ _type: 'ItemServiceRet', FullName: 'Personal', IsActive: 'true', SalesOrPurchase: { Desc: 'Fees For CY', AccountRef: { FullName: 'Inc:Personal' } } }, { _type: 'ItemServiceRet', FullName: 'Both', SalesAndPurchase: { SalesDesc: 'x', IncomeAccountRef: { FullName: 'Inc:Both' } } }],
  Class: { FullName: 'Personal', IsActive: 'true' }, Account: [{ FullName: 'Accounts Receivable', AccountType: 'AccountsReceivable' }], StandardTerms: [{ Name: 'Net 30' }] } };
const ql = B.listsFromQB(full);
eq([ql.customers, ql.hiddenCustomers, ql.items.map(i => i.name + '>' + i.accnt + '>' + i.desc), ql.classes, ql.accounts, ql.terms, ql.company],
  [['A:B'], 1, ['Personal>Inc:Personal>Fees For CY', 'Both>Inc:Both>x'], ['Personal'], [{ name: 'Accounts Receivable', type: 'AR' }], ['Net 30'], 'Firm'], 'lists from the connector');
const bt = B.toBatch(res.invoices, { now: 'T' });
eq(B.listsFromQB({ format: 'billing-qb-lists', company: 'F', customers: ['A'], hiddenCustomers: 2, items: { name: 'P', type: 'Service', accnt: 'Inc', desc: 'D' }, classes: 'C', accounts: [{ name: 'AR2', type: 'AccountsReceivable' }], terms: [] }),
  { customers: ['A'], hiddenCustomers: 2, items: [{ name: 'P', type: 'Service', accnt: 'Inc', desc: 'D' }], classes: ['C'], accounts: [{ name: 'AR2', type: 'AR' }], terms: [], company: 'F' }, 'connector lists format (single values as arrays)');
eq([bt.format, bt.invoices.length, bt.invoices[0].customer, bt.invoices[0].number, bt.invoices[0].total, bt.invoices[0].class, bt.invoices[0].arAccount, bt.invoices[0].lines[0].item, bt.invoices[0].lines[0].amount, bt.invoices[0].lines[0].incomeAccount],
  ['billing-qb-batch', 2, 'SMITH EL', '0099', '250.00', 'Personal', 'Accounts Receivable', 'Personal', '250.00', 'Income:Personal'], 'connector batch');
ok(/^BL-[0-9a-z]+$/.test(bt.invoices[0].key) && bt.invoices[0].key !== bt.invoices[1].key, 'batch keys');
const withMode = (m, extra) => B.buildInvoices(recs, Object.assign({}, ctx, { settings: Object.assign({}, ctx.settings, { classMode: m }, extra || {}) }));
const cOne = withMode('one', { oneClass: 'Tax' });
eq(cOne.invoices.map(i => [i.cls].concat(i.lines.map(l => l.cls))), cOne.invoices.map(i => ['Tax'].concat(i.lines.map(() => 'Tax'))), 'class: one class for all');
const cNone = withMode('none');
ok(cNone.invoices.every(i => !i.cls && i.lines.every(l => !l.cls)), 'class: off');
ok(!B.validate(cNone.invoices, {}, {}).warnings.some(w => /No class/.test(w.msg)), 'class off: no "No class" warning');
ok(B.validate(withMode('one', { oneClass: '' }).invoices, {}, {}).errors.some(e => /Choose the class/.test(e.msg)), 'class one without a class is an error');
const cAsk = withMode('ask'), bAsk = B.toBatch(cAsk.invoices, { now: 'T' });
eq([bAsk.askClass, bAsk.invoices[0].class, bAsk.invoices[0].type, B.toBatch(res.invoices, { now: 'T' }).askClass], [true, '', 'Personal', false], 'class: ask in the connector');

console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
