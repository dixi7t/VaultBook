/* VaultBook — QuickBooks Desktop company file (.qbw) → the importer's model (1.68).
 *
 * The company file itself is read on this computer by VaultBook's reader (js/vendor/qbw-reader.js, WebAssembly built from
 * app/tools/qbw-wasm on top of the open-source qbw crate; no imports: it cannot reach the network or the disk). It answers with JSON:
 *   { format: 'vaultbook-qbw', version: 1,
 *     info: { name, legal_name, address_lines[], phone, email, website, started, version_year, version_update, edition },
 *     fiscal_year_start_month,
 *     accounts / names / items / classes / terms / transactions / ledger / links: { cols: [...], rows: [[...]] }  (columnar)
 *       ledger: one row per posting (amount debit +) with the line's memo, class, quantity and rate
 *       links:  what each payment / credit was applied to (txn_id, other_id, relation, amount)
 *     check: { compared: [{ what, looked_at, agreed }], findings: [{ what, subject, computed, expected, explained }] } }
 *   or { error: "…" } when the file cannot be read. Amounts are exact decimal strings.
 *
 * OB.qbw.read(bytes) runs the reader. OB.qbw.toModel(raw, fileName) builds the same model OB.qbimport.read() makes from
 * IIF/CSV files (IIF field names on the lists; txns with signed rows in cents, debit +), so OB.qbimport.plan() turns it into
 * documents and Book.importBundle() posts everything in one atomic write. Nothing here writes to the books.
 *
 * Balance check: every balance-sheet account's expected balance is the sum of its postings in the file, so the import's
 * "every account balance equals QuickBooks" line proves nothing was lost between the file and VaultBook. QuickBooks' own
 * cached balances are compared by the reader itself; any difference it finds is shown as a note.
 */
(function (root) {
  'use strict';
  var OB = root.OB = root.OB || {};
  var U = OB.util, W = OB.qbw = {};

  /* ---------- the reader ---------- */
  var compiled = null;
  function wasmBytes(b64) {
    b64 = b64 || root.__OB_QBW_WASM_B64__;
    if (!b64) throw new Error('The QuickBooks file reader is not loaded. Keep the js/vendor folder next to index.html.');
    if (typeof Buffer !== 'undefined' && typeof atob === 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
    var s = atob(b64), out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function module_(b64) {
    if (!compiled) compiled = WebAssembly.compile(wasmBytes(b64)).catch(function (e) { compiled = null; throw e; });
    return compiled;
  }
  /** Read a .qbw file (Uint8Array / ArrayBuffer) → the reader's JSON. Throws with the reader's own message when it cannot. */
  W.read = function (bytes, b64) {
    if (typeof WebAssembly === 'undefined') return Promise.reject(new Error('This browser cannot run the QuickBooks file reader (WebAssembly is turned off).'));
    var data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    return module_(b64).then(function (mod) {
      return WebAssembly.instantiate(mod, {});   // a fresh memory per file
    }).then(function (inst) {
      var x = inst.exports, p = x.qbw_alloc(data.length);
      new Uint8Array(x.memory.buffer, p, data.length).set(data);
      var op = x.qbw_convert(p, data.length), n = x.qbw_out_len();
      var raw = JSON.parse(new TextDecoder().decode(new Uint8Array(x.memory.buffer, op, n)));
      if (raw && raw.error) throw new Error(W.explain(raw.error));
      if (!raw || !raw.accounts || !raw.ledger) throw new Error('The QuickBooks file reader gave an unexpected answer.');
      return raw;
    });
  };
  /** The reader's message, with what to do about it. */
  W.explain = function (msg) {
    msg = String(msg || 'unknown problem');
    var tip = /SQL Anywhere|first page/i.test(msg)
      ? ' This does not look like a QuickBooks Desktop company file. VaultBook reads .qbw files from QuickBooks Desktop 2018 and newer.'
      : ' If QuickBooks has the file open, close QuickBooks (or copy the file) and try again. VaultBook reads .qbw files from QuickBooks Desktop 2018 and newer.';
    return 'This QuickBooks company file could not be read: ' + msg + '.' + tip;
  };
  W.isQbw = function (name) { return /\.qbw$/i.test(String(name || '')); };
  W.isBackup = function (name) { return /\.(qbb|qbm|qbx)$/i.test(String(name || '')); };
  W.BACKUP_MESSAGE = 'This is a QuickBooks backup or portable file, not the company file itself. In QuickBooks Desktop, restore or open it (File › Open or Restore Company), then drop the .qbw company file here.';

  /* ---------- the reader's JSON → importer model ---------- */
  var rowsOf = function (t) {
    if (!t || !t.cols || !t.rows) return [];
    var c = t.cols;
    return t.rows.map(function (r) { var o = {}; for (var i = 0; i < c.length; i++) o[c[i]] = r[i]; return o; });
  };
  var cents = function (v) { if (v === null || v === undefined || v === '') return 0; var n = +String(v).replace(/[^0-9.\-]/g, ''); return isFinite(n) ? Math.round(n * 100) : 0; };
  var LEDGER_COLS = ['date', 'txn_id', 'kind', 'account_id', 'own', 'name', 'item', 'amount', 'cleared', 'memo', 'class', 'qty', 'rate'];
  var addr = function (r, prefix, lines) { (lines || []).slice(0, 5).forEach(function (x, i) { r[prefix + (i + 1)] = x; }); };
  var str = function (v) { return v === null || v === undefined ? '' : String(v); };
  var day = function (v) { return str(v).slice(0, 10); };

  // QuickBooks account type (as the reader names it) → IIF account type code used by the importer
  var ACC = { 'Bank': 'BANK', 'Accounts Receivable': 'AR', 'Other Current Asset': 'OCASSET', 'Fixed Asset': 'FIXASSET', 'Other Asset': 'OASSET', 'Accounts Payable': 'AP',
    'Credit Card': 'CCARD', 'Other Current Liability': 'OCLIAB', 'Long Term Liability': 'LTLIAB', 'Equity': 'EQUITY', 'Income': 'INC', 'Cost of Goods Sold': 'COGS', 'Expense': 'EXP',
    'Other Income': 'EXINC', 'Other Expense': 'EXEXP', 'Non-Posting': 'NONPOSTING' };
  W.ACC = ACC;
  // QuickBooks item type → IIF item type code
  var itemCode = function (k) {
    k = str(k).toLowerCase();
    if (/non-?inventory/.test(k)) return 'PART';
    if (/assembly/.test(k)) return 'INVENTORY';
    if (/inventory part|^inventory/.test(k)) return 'INVENTORY';
    if (/service/.test(k)) return 'SERV';
    if (/other charge/.test(k)) return 'OTHC';
    if (/discount/.test(k)) return 'DISC';
    if (/payment/.test(k)) return 'PMT';
    if (/subtotal/.test(k)) return 'SUBT';
    if (/group/.test(k) && /tax/.test(k)) return 'STAX';
    if (/tax/.test(k)) return 'STAX';
    if (/group/.test(k)) return 'GRP';
    if (/fixed asset/.test(k)) return 'FIXEDASSET';
    return 'OTHC';
  };
  // the reader's transaction kinds → the type text the importer's document rules recognise
  var KIND = { 'Stmt Charge': 'Statement Charge', 'Sales Tax Payment': 'Sales Tax Payment Check', 'Refund': 'Customer Refund', 'Refund Check': 'Customer Refund',
    'Electronic Bill Payment': 'Bill Pmt -Check', 'Electronic Payment': 'Payment' };
  // kinds that never post (QuickBooks keeps them on non-posting accounts)
  var NON_POSTING = { 'Estimate': 1, 'Purchase Order': 1, 'Sales Order': 1 };
  var SALES = /^(invoice|sales receipt|credit memo|stmt charge)$/i, BUYS = /^(bill|check|credit card charge|credit card credit|item receipt|bill credit)$/i;

  W.toModel = function (raw, fileName) {
    if (!raw || !raw.accounts || !raw.ledger) throw new Error('This is not a QuickBooks company file the reader understood.');
    var info = raw.info || {};
    var m = { accounts: [], customers: [], vendors: [], others: [], employees: [], terms: [], items: [], classes: [], txns: [], files: [], warnings: [], errors: [], addresses: {},
      company: { name: str(info.name).trim() || str(info.legal_name).trim(), legalName: str(info.legal_name), address: (info.address_lines || []).filter(Boolean).join('\n'), phone: str(info.phone), email: str(info.email),
        fiscalYearStartMonth: +raw.fiscal_year_start_month || 1, basis: 'accrual',
        product: 'QuickBooks Desktop' + (info.version_year ? ' ' + info.version_year : '') + (info.version_update ? ' R' + info.version_update : '') + ' company file' },
      source: 'QuickBooks Desktop company file (.qbw)', qbo: false, qbw: true };

    /* ---- accounts ---- */
    var accounts = rowsOf(raw.accounts), byId = {};
    accounts.forEach(function (a) { byId[a.id] = a; });
    var lc = raw.ledger.cols || LEDGER_COLS, L = {}; lc.forEach(function (c, i) { L[c] = i; });
    var ledger = raw.ledger.rows || [];
    var posted = {};   // account id → sum of its postings, cents
    ledger.forEach(function (r) { posted[r[L.account_id]] = (posted[r[L.account_id]] || 0) + cents(r[L.amount]); });
    var unknownTypes = {};
    accounts.forEach(function (a) {
      var name = str(a.full_name).trim(); if (!name) return;
      var code = ACC[a.type];
      if (!code) { unknownTypes[a.type] = (unknownTypes[a.type] || 0) + 1; code = str(a.type); }
      var leaf = name.split(':').pop().trim();
      var r = { NAME: name, ACCNTTYPE: code, ACCNUM: str(a.number).trim(), DESC: str(a.description), HIDDEN: a.active === false ? 'Y' : 'N' };
      if (code === 'EQUITY' && /^opening bal(ance)? equity$/i.test(leaf)) r.EXTRA = 'OPENBAL';
      else if (code === 'EQUITY' && /^retained earnings$/i.test(leaf)) r.EXTRA = 'RETEARNINGS';
      else if (code === 'OCASSET' && /^undeposited funds$/i.test(leaf)) r.EXTRA = 'UNDEPOSIT';
      // what the account must end with in VaultBook: the sum of its postings in the file (balance-sheet accounts; retained
      // earnings is worked out from the years' profit, as QuickBooks does)
      if (a.statement === 'BS' && code !== 'NONPOSTING' && r.EXTRA !== 'RETEARNINGS') r.OBAMOUNT = ((posted[a.id] || 0) / 100).toFixed(2);
      m.accounts.push(r);
    });

    /* ---- names ---- */
    var names = rowsOf(raw.names);
    names.forEach(function (n) {
      var nm = str(n.name).trim(); if (!nm) return;
      var r = { NAME: nm, COMPANYNAME: str(n.company), FIRSTNAME: str(n.first_name), LASTNAME: str(n.last_name), CONT1: str(n.contact), EMAIL: str(n.email), PHONE1: str(n.phone),
        PHONE2: str(n.alt_phone), FAXNUM: str(n.fax), TERMS: str(n.terms), LIMIT: n.credit_limit ? String(n.credit_limit) : '', HIDDEN: n.active === false ? 'Y' : 'N' };
      if (n.kind === 'Customer') { addr(r, 'BADDR', n.address); addr(r, 'SADDR', n.ship_address); m.customers.push(r); }
      else if (n.kind === 'Vendor') { addr(r, 'ADDR', n.address); r['1099'] = n.is_1099 ? 'Y' : 'N'; m.vendors.push(r); }
      else if (n.kind === 'Employee') m.employees.push(r);
      else m.others.push(r);
    });

    /* ---- classes and terms ---- */
    // a class that QuickBooks has made inactive stays active when past lines use it: VaultBook posts no line to an inactive class
    var usedClass = {}, reopened = [];
    if (L.class !== undefined) ledger.forEach(function (r) { var c = str(r[L.class]).trim(); if (c) { var parts = c.split(':'); parts.forEach(function (_, i) { usedClass[parts.slice(0, i + 1).join(':').toLowerCase()] = 1; }); } });
    rowsOf(raw.classes).forEach(function (c) {
      var nm = str(c.full_name).trim(); if (!nm) return;
      var hidden = c.active === false && !usedClass[nm.toLowerCase()];
      if (c.active === false && !hidden) reopened.push(nm);
      m.classes.push({ NAME: nm, HIDDEN: hidden ? 'Y' : 'N' });
    });
    if (reopened.length) m.warnings.push('Inactive class' + (reopened.length === 1 ? '' : 'es') + ' ' + reopened.slice(0, 8).join(', ') + (reopened.length > 8 ? ' and ' + (reopened.length - 8) + ' more' : '') + ' stay' + (reopened.length === 1 ? 's' : '') + ' active because past transactions use ' + (reopened.length === 1 ? 'it' : 'them') + '. Make ' + (reopened.length === 1 ? 'it' : 'them') + ' inactive in Lists › Classes after the import if you like.');
    rowsOf(raw.terms).forEach(function (t) {
      if (!str(t.name).trim()) return;
      if (+t.due_day > 0) m.terms.push({ NAME: str(t.name), TERMSTYPE: '1', DAYOFMONTHDUE: String(t.due_day) });
      else m.terms.push({ NAME: str(t.name), TERMSTYPE: '0', STDDUEDAYS: String(+t.due_days || 0), STDDISCDAYS: String(+t.discount_days || 0), DISCPER: str(t.discount_percent) });
    });

    /* ---- what each payment was applied to (QuickBooks' own links) ---- */
    var linksOf = {}, linked = 0;
    rowsOf(raw.links).forEach(function (k) {
      if (k.relation !== 'applied_to' || !cents(k.amount)) return;
      (linksOf[k.txn_id] = linksOf[k.txn_id] || []).push({ txnId: 'QBW ' + k.other_id, amount: Math.abs(cents(k.amount)) }); linked++;
    });

    /* ---- transactions: one per txn_id, its rows from the ledger ---- */
    var txns = rowsOf(raw.transactions), txById = {};
    txns.forEach(function (t) { txById[t.id] = t; });
    var groups = {}, order = [];
    var rate = function (v) { return v === null || v === undefined || v === '' || /%$/.test(String(v)) ? null : cents(v); };
    ledger.forEach(function (r, i) {
      var id = r[L.txn_id]; if (!groups[id]) { groups[id] = []; order.push(id); }
      var q = L.qty === undefined ? null : r[L.qty];
      groups[id].push({ date: r[L.date], kind: r[L.kind], accountId: r[L.account_id], own: !!r[L.own], name: str(r[L.name]), item: str(r[L.item]), amount: cents(r[L.amount]), seq: i,
        memo: L.memo === undefined ? '' : str(r[L.memo]), cls: L.class === undefined ? '' : str(r[L.class]), qty: q === null || q === undefined || q === '' ? null : +q, price: L.rate === undefined ? null : rate(r[L.rate]) });
    });
    // the account each item posts to (most used), for invoicing in VaultBook
    var itemUse = {};
    var use = function (item, role, acct) { if (!item || !acct) return; var k = item.toLowerCase(); var u = itemUse[k] = itemUse[k] || {}; var x = u[role] = u[role] || {}; x[acct] = (x[acct] || 0) + 1; };
    var voided = 0, nonPosting = 0, unbalanced = 0, zero = 0;
    order.forEach(function (id, seq) {
      var lines = groups[id], t = txById[id] || {}, kind = str(t.kind || lines[0].kind);
      if (t.voided) { voided++; return; }
      if (NON_POSTING[kind]) { nonPosting++; return; }
      var rows = [];
      lines.forEach(function (l) {
        var a = byId[l.accountId];
        if (!a || ACC[a.type] === 'NONPOSTING') return;
        if (!l.amount) return;
        var acct = str(a.full_name).trim();
        if (l.item && !l.own) {
          if (SALES.test(kind) && (a.type === 'Income' || a.type === 'Other Income')) use(l.item, 'sales', acct);
          else if (a.type === 'Cost of Goods Sold' || (BUYS.test(kind) && /Expense/.test(a.type))) use(l.item, 'cost', acct);
          if (a.type === 'Other Current Asset' && !/^undeposited funds$/i.test(acct.split(':').pop())) use(l.item, 'asset', acct);
        }
        rows.push({ account: acct, amount: l.amount, name: l.name, memo: l.memo, cls: l.cls, item: l.item, qty: isFinite(l.qty) ? l.qty : null, price: l.price, own: l.own });
      });
      if (!rows.length) { zero++; return; }
      // the line that carries the form's own account first (A/R, A/P, the bank), as QuickBooks prints it
      rows.sort(function (a, b) { return (b.own ? 1 : 0) - (a.own ? 1 : 0); });
      rows.forEach(function (r) { delete r.own; });
      var bal = U.sum(rows, function (r) { return r.amount; });
      var date = day(t.date || lines[0].date), num = str(t.number);
      if (bal) { unbalanced++; m.warnings.push('QuickBooks ' + kind + ' ' + (num || date) + ' does not balance by ' + U.fmt(bal, { symbol: true }) + ' in the company file; check it in QuickBooks.'); }
      m.txns.push({ src: 'Company file', seq: seq, qbType: KIND[kind] || kind, qbTxnId: 'QBW ' + id, date: date, num: num, name: str(t.name), memo: str(t.memo),
        dueDate: day(t.due_date), terms: str(t.terms), adj: false, rows: rows, links: linksOf[id] });
    });
    m.txns.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq; });

    /* ---- items ---- */
    var top = function (o) { if (!o) return ''; var best = '', n = 0; Object.keys(o).forEach(function (k) { if (o[k] > n) { n = o[k]; best = k; } }); return best; };
    rowsOf(raw.items).forEach(function (it) {
      var nm = str(it.name).trim(); if (!nm) return;
      var u = itemUse[nm.toLowerCase()] || {}, code = itemCode(it.kind);
      // the item's own accounts from the file; for an item without them, the account its lines post to most
      var pr = it.price === null || it.price === undefined || /%$/.test(String(it.price)) ? '' : String(it.price);
      m.items.push({ NAME: nm, INVITEMTYPE: code, DESC: str(it.description), ACCNT: str(it.income_account) || top(u.sales), COGSACCNT: str(it.expense_account) || top(u.cost),
        ASSETACCNT: code === 'INVENTORY' ? str(it.asset_account) || top(u.asset) : '', PRICE: pr, COST: it.cost ? String(it.cost) : '', TAXABLE: 'N', HIDDEN: it.active === false ? 'Y' : 'N',
        PURCHASEDESC: str(it.purchase_description) });
    });

    /* ---- notes ---- */
    Object.keys(unknownTypes).forEach(function (k) { m.errors.push(unknownTypes[k] + ' account' + (unknownTypes[k] === 1 ? ' has' : 's have') + ' the QuickBooks type "' + k + '", which VaultBook does not know.'); });
    if (voided) m.warnings.push(voided + ' voided transaction' + (voided === 1 ? ' was' : 's were') + ' left out (they post nothing).');
    if (nonPosting) m.warnings.push(nonPosting + ' estimate' + (nonPosting === 1 ? '' : 's') + ', purchase order' + (nonPosting === 1 ? '' : 's') + ' and sales order' + (nonPosting === 1 ? '' : 's') + ' were left out: they do not post to the books.');
    if (zero) m.warnings.push(zero + ' transaction' + (zero === 1 ? '' : 's') + ' with no amount ' + (zero === 1 ? 'was' : 'were') + ' left out.');
    var ck = raw.check || {};
    // "yearly figures" are summaries QuickBooks caches for the current fiscal year: often stale, never imported, so not counted
    var counted = (ck.compared || []).filter(function (c) { return !/yearly figures/i.test(c.what || ''); });
    var differ = counted.filter(function (c) { return c.agreed !== c.looked_at; });
    differ.forEach(function (c) { m.warnings.push('QuickBooks file check: ' + c.agreed + ' of ' + c.looked_at + ' ' + c.what + ' agree with what QuickBooks stored. Running File › Utilities › Rebuild Data in QuickBooks usually refreshes its stored figures.'); });
    var unexplained = (ck.findings || []).filter(function (f) { return !f.explained && !/yearly figures/i.test(f.what || ''); });
    if (unexplained.length) m.warnings.push('Differences found by the file check: ' + unexplained.slice(0, 8).map(function (f) { return f.subject + ' (computed ' + str(f.computed || 'nothing') + ', QuickBooks stored ' + str(f.expected || 'nothing') + ')'; }).join('; ') + (unexplained.length > 8 ? '; and ' + (unexplained.length - 8) + ' more' : '') + '. VaultBook imports the transactions themselves, not the stored figures.');
    var looked = counted.reduce(function (s, c) { return s + (+c.looked_at || 0); }, 0), agreed = counted.reduce(function (s, c) { return s + (+c.agreed || 0); }, 0);
    m.qbwCheck = { looked: looked, agreed: agreed, compared: counted.length, differ: differ.length };
    m.qbwInfo = { name: m.company.name, product: m.company.product, started: str(info.started), first: m.txns.length ? m.txns[0].date : '', last: m.txns.length ? m.txns[m.txns.length - 1].date : '' };

    m.qbwLinks = linked;
    var cust = m.customers.length, vend = m.vendors.length;
    m.files.push({ name: fileName || 'Company file', kind: 'qbw', label: m.company.product + ': ' + m.accounts.length + ' accounts, ' + cust + ' customer' + (cust === 1 ? '' : 's') + ', ' + vend + ' vendor' + (vend === 1 ? '' : 's') + ', ' + m.items.length + ' item' + (m.items.length === 1 ? '' : 's') + ', ' + m.txns.length.toLocaleString('en-US') + ' transaction' + (m.txns.length === 1 ? '' : 's') });
    return m;
  };
})(typeof window !== 'undefined' ? window : globalThis);
