/* VaultBook — Claude connector engine (no DOM). Loaded by the app, by the Node tests and by the MCP server in
 * tools/claude-mcp/, so a change Claude proposes is checked and posted by exactly the same code on both sides.
 *
 * How the two sides talk: files in one folder the user picks. No server, no port, no network.
 *   books/<companyId>.json     written by VaultBook: a read copy of the company (shareCopy below)
 *   proposals/<id>.json        written by the MCP server: changes Claude would like to make
 *   results/<id>.json          written by VaultBook: what the user approved or rejected
 * Each file has one writer. The MCP server never changes the books; only VaultBook posts, after the user approves.
 *
 *   C.shareCopy(book, extra)            → backup-format object without attachments, passwords or full tax IDs
 *   C.apply(book, change, ctx)          → Promise<{ kind, ids, label }>: resolve names, validate, save through the ledger
 *   C.preview(book, proposal, results)  → Promise<[{ ok, error, title, facts, entries, warnings }]> on a scratch copy
 * A change is plain JSON with names and dollar amounts (see C.ACTIONS). Names must match exactly; nothing is guessed.
 */
(function (root) {
  'use strict';
  var OB = root.OB = root.OB || {};
  var U = OB.util, S = OB.schema;
  var C = OB.claude = {};
  C.PROPOSAL_FORMAT = 'VaultBook-claude-proposal';
  C.RESULT_FORMAT = 'VaultBook-claude-result';
  C.ADDON_FORMAT = 'VaultBook-claude-addon';
  C.MAX_CHANGES = 200;
  C.ID = /^p-[0-9]{8}-[0-9a-f]{12}$/;
  var AAD = 'claude';

  function fail(m) { var e = new Error(m); e.name = 'ClaudeChangeError'; return e; }
  function low(s) { return String(s === undefined || s === null ? '' : s).trim().toLowerCase(); }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined && o[k] !== null; }
  function money(c) { return U.fmt(c || 0, { symbol: true }); }

  /* ---------------- the read copy ---------------- */
  C.maskTaxId = function (v) { v = String(v || '').trim(); return v ? 'on file, ends ' + v.replace(/\D/g, '').slice(-4) : ''; };
  /** The books as Claude may read them. Left out: attached files, the logo, the closing-date password hash and all but
   *  the last four digits of customer and vendor tax IDs. The audit log keeps its entries but not its hash chain
   *  (masking would break it), so the result of the real check travels in `audit`. */
  C.shareCopy = function (book, extra) {
    var data = { company: U.clone(book.company) };
    OB.STORES.forEach(function (s) { data[s] = s === 'attachments' ? [] : U.clone(book[s]); });
    ['logo', 'closingPasswordHash', 'closingPasswordSalt'].forEach(function (k) { delete data.company[k]; });
    var mask = function (c) { if (c && c.taxId && (c.kind === 'vendor' || c.kind === 'customer')) c.taxId = C.maskTaxId(c.taxId); };
    data.contacts.forEach(mask);
    data.audit.forEach(function (a) {
      mask(a.before); delete a.hash; delete a.prev;
      if (a.before) ['logo', 'closingPasswordHash', 'closingPasswordSalt'].forEach(function (k) { delete a.before[k]; });
    });
    data.attachments = book.attachments.filter(function (a) { return !a.deleted; }).map(function (a) { return { id: a.id, ownerId: a.ownerId, name: a.name, type: a.type, size: a.size, addedAt: a.addedAt, data: '' }; });
    var v = book.verifyAudit();
    return Object.assign({
      format: S.BACKUP_FORMAT, claudeCopy: 1, appVersion: S.APP_VERSION, dataVersion: data.company.dataVersion, createdAt: new Date().toISOString(),
      companyName: data.company.name, checksum: OB.backup.checksum(data), audit: { chained: v.chained, legacy: v.legacy, problems: v.problems }, data: data
    }, extra || {});
  };
  /** The copy as file text: encrypted with the company's own key when the company is password protected. */
  C.sealCopy = function (book, extra) {
    var copy = C.shareCopy(book, extra);
    return (book.security ? OB.backup.createEncrypted(book, copy) : Promise.resolve(copy)).then(function (o) { o.claudeCopy = 1; o.companyId = book.company.id; return JSON.stringify(o); });
  };
  /** Proposals and results of a protected company are encrypted with the same key. key = null for an open company. */
  C.seal = function (key, obj) {
    if (!key) return Promise.resolve(JSON.stringify(obj, null, 1));
    return OB.sec.encryptJson(key, obj, AAD).then(function (e) { return JSON.stringify({ format: obj.format, id: obj.id, companyId: obj.companyId, enc: { iv: OB.sec.b64(e.iv), ct: OB.sec.b64(e.ct) } }); });
  };
  C.unseal = function (key, text) {
    return Promise.resolve().then(function () {
      var o = JSON.parse(text);
      if (!o || !o.enc) return o;
      if (!key) throw fail('This file belongs to a password-protected company.');
      return OB.sec.decryptJson(key, { iv: OB.sec.unb64(o.enc.iv), ct: OB.sec.unb64(o.enc.ct) }, AAD);
    });
  };

  /* ---------------- names → records ---------------- */
  function pick(list, what, value, hint) {
    if (list.length === 1) return list[0];
    if (!list.length) throw fail('There is no ' + what + ' "' + value + '".' + (hint || ''));
    throw fail('"' + value + '" matches ' + list.length + ' ' + what + 's. Use the id.');
  }
  function near(names, value) {
    var w = low(value).split(/[^a-z0-9]+/).filter(function (x) { return x.length > 2; });
    var hit = names.filter(function (n) { var l = low(n); return w.some(function (x) { return l.indexOf(x) >= 0; }); }).slice(0, 5);
    return hit.length ? ' Did you mean: ' + hit.join('; ') + '?' : '';
  }
  C.account = function (book, v) {
    var k = low(v); if (!k) throw fail('An account is missing.');
    if (book.accById[v]) return book.accById[v];
    var full = book.accounts.filter(function (a) { return low(book.accountFullName(a)) === k || low(book.accountLabel(a.id)) === k || (a.number && low(a.number) === k); });
    var list = full.length ? full : book.accounts.filter(function (a) { return low(a.name) === k; });
    return pick(list, 'account', v, near(book.accounts.map(function (a) { return book.accountFullName(a); }), v) + ' Add it with create_account first if it is new.');
  };
  /** kind: 'customer' | 'vendor' | 'any'. "vendor: Name" or "customer: Name" says which one when both exist. */
  C.contact = function (book, v, kind) {
    if (book.contactById[v]) return book.contactById[v];
    var m = /^\s*(vendor|customer)\s*:\s*(.+)$/i.exec(String(v)), name = m ? m[2] : v, want = m ? m[1].toLowerCase() : kind;
    var ok = function (c) { return want === 'any' || !want || c.kind === want; }, k = low(name);
    var list = book.contacts.filter(function (c) { return ok(c) && (low(c.name) === k || low(book.contactLabel(c.id)) === k); });
    return pick(list, want === 'any' || !want ? 'name' : want, name, near(book.contacts.filter(ok).map(function (c) { return c.name; }), name) + ' Add it with create_contact first if it is new.');
  };
  function byName(list, what, nameOf) {
    return function (book, v) {
      var all = list(book), k = low(v), id = all.filter(function (x) { return x.id === v; });
      if (id.length) return id[0];
      return pick(all.filter(function (x) { return low(x.name) === k || (nameOf && low(nameOf(book, x)) === k); }), what, v, near(all.map(function (x) { return x.name; }), v));
    };
  }
  C.klass = byName(function (b) { return b.classes; }, 'class', function (b, c) { return b.classFullName(c.id); });
  C.item = byName(function (b) { return b.items; }, 'product or service');
  C.salesTax = byName(function (b) { return b.company.salesTaxes || []; }, 'sales tax rate');
  C.txn = function (book, v, refs) {
    var m = /^ref:(.+)$/.exec(String(v || ''));
    if (m) { v = (refs || {})[m[1]]; if (!v) throw fail('The change marked "' + m[1] + '" has not been approved yet.'); }
    var t = book.txById[v]; if (!t) throw fail('There is no transaction with the id "' + v + '".');
    return t;
  };
  function cents(v, what) { try { return U.toCents(typeof v === 'number' ? v : String(v)); } catch (e) { throw fail((what || 'Amount') + ' "' + v + '" is not an amount in dollars.'); } }
  function dateOf(v, what) { if (!U.isDate(v)) throw fail((what || 'Date') + ' must be written YYYY-MM-DD.'); return v; }

  /* ---------------- transactions ---------------- */
  var SALES = { estimate: 1, salesOrder: 1, invoice: 1, salesReceipt: 1, creditMemo: 1 };
  function lineOf(book, type, l, refs) {
    var o = {}, it = has(l, 'item') ? C.item(book, l.item) : null;
    if (has(l, 'deposit_of')) {
      var src = C.txn(book, l.deposit_of, refs), uf = book.sys('UNDEP');
      return { accountId: uf.id, amount: book.undepositedAmount(src), fromTxnId: src.id, contactId: src.contactId || '', description: l.description || S.TXN_TYPES[src.type].label + (src.number ? ' ' + src.number : '') };
    }
    if (it) {
      o.itemId = it.id;
      o.accountId = SALES[type] ? it.incomeAccountId : it.trackQty ? it.assetAccountId : it.expenseAccountId;
      o.description = (SALES[type] ? it.description : it.purchaseDescription) || it.name;
      if (SALES[type] && it.taxable) o.taxable = true;
      var price = SALES[type] ? it.price : it.cost;
      if (price !== null && price !== undefined && !has(l, 'amount') && !has(l, 'rate')) o.rate = price;
    }
    if (has(l, 'account')) o.accountId = C.account(book, l.account).id;
    if (!o.accountId) throw fail('Each line needs an account.');
    if (has(l, 'description')) o.description = String(l.description);
    if (has(l, 'qty')) { o.qty = +l.qty; if (!isFinite(o.qty)) throw fail('A quantity must be a number.'); }
    else if (o.rate !== undefined || has(l, 'rate')) o.qty = 1;
    if (has(l, 'rate')) o.rate = cents(l.rate, 'Rate');
    if (has(l, 'amount')) o.amount = cents(l.amount);
    if (o.amount === undefined && o.rate === undefined) throw fail('Each line needs an amount.');
    if (has(l, 'class')) o.classId = C.klass(book, l.class).id;
    if (has(l, 'customer')) o.contactId = C.contact(book, l.customer, 'customer').id;
    if (has(l, 'billable')) o.billable = !!l.billable;
    if (has(l, 'taxable')) { if (l.taxable) o.taxable = true; else o.taxable = false; }
    return o;
  }
  function journalLine(book, l) {
    var a = C.account(book, l.account), o = { accountId: a.id, debit: has(l, 'debit') ? cents(l.debit, 'Debit') : 0, credit: has(l, 'credit') ? cents(l.credit, 'Credit') : 0, memo: String(l.memo || '') };
    if (has(l, 'name')) o.contactId = C.contact(book, l.name, a.type === 'ar' ? 'customer' : a.type === 'ap' ? 'vendor' : 'any').id;
    if (has(l, 'class')) o.classId = C.klass(book, l.class).id;
    return o;
  }
  /** Lay the given fields over a draft (empty for a new entry, a copy of the saved one for an edit). */
  function fill(book, d, x, refs) {
    var def = S.TXN_TYPES[d.type], isNew = !d.id;
    if (has(x, 'date')) d.date = dateOf(x.date);
    if (!d.date) throw fail('A date is missing.');
    if (has(x, 'name')) {
      if (!def.contact) throw fail('A ' + def.label.toLowerCase() + ' has no customer or vendor of its own.' + (d.type === 'journal' ? ' Put the name on the journal line.' : ''));
      d.contactId = x.name === '' ? '' : C.contact(book, x.name, def.contact).id;
    }
    if (has(x, 'number')) d.number = String(x.number);
    if (has(x, 'memo')) d.memo = String(x.memo);
    if (has(x, 'message')) d.message = String(x.message);
    if (has(x, 'account')) {
      if (def.head === 'AR' || def.head === 'AP' || d.type === 'journal') throw fail('A ' + def.label.toLowerCase() + ' has no account of its own. Put accounts on the lines.');
      d.accountId = C.account(book, x.account).id;
    }
    if (has(x, 'to_account')) { if (d.type !== 'transfer') throw fail('Only a transfer has to_account.'); d.toAccountId = C.account(book, x.to_account).id; }
    if (has(x, 'class')) d.classId = x.class === '' ? '' : C.klass(book, x.class).id;
    if (has(x, 'amount')) {
      if (!def.special || d.type === 'journal' || d.type === 'invAdjust') throw fail('Put the amount of a ' + def.label.toLowerCase() + ' on its lines.');
      d.amount = cents(x.amount);
    }
    if (has(x, 'lines')) { if (def.special) throw fail('A ' + def.label.toLowerCase() + ' has no lines.' + (d.type === 'journal' ? ' Use journal_lines.' : '')); d.lines = x.lines.map(function (l) { return lineOf(book, d.type, l, refs); }); }
    if (has(x, 'journal_lines')) { if (d.type !== 'journal') throw fail('Only a journal entry has journal_lines.'); d.jlines = x.journal_lines.map(function (l) { return journalLine(book, l); }); }
    if (has(x, 'sales_tax')) { if (!def.taxable) throw fail('A ' + def.label.toLowerCase() + ' has no sales tax.'); d.taxId = x.sales_tax === '' ? '' : C.salesTax(book, x.sales_tax).id; }
    if (has(x, 'apply_to')) {
      if (!def.applies) throw fail('A ' + def.label.toLowerCase() + ' cannot be applied to other entries.');
      d.applications = x.apply_to.map(function (a) { var t = C.txn(book, a.transaction, refs); return { txnId: t.id, amount: has(a, 'amount') ? cents(a.amount) : book.openBalance(t, d.id) }; });
    }
    if (def.head === 'AR' || def.head === 'AP') {
      var c = book.contactById[d.contactId];
      if (has(x, 'due_date')) d.dueDate = dateOf(x.due_date, 'Due date');
      else if (isNew && (d.type === 'invoice' || d.type === 'bill')) {
        d.terms = c && c.terms !== '' && c.terms !== undefined ? +c.terms || 0 : +book.company.defaultTerms || 0;
        d.dueDate = U.addDays(d.date, d.terms);
      }
    } else if (has(x, 'due_date')) throw fail('A ' + def.label.toLowerCase() + ' has no due date.');
    return d;
  }
  function unchanged(t, ch) {
    if (has(ch, 'expect_version') && (t.version || 1) !== ch.expect_version) throw fail(C.txnLabel(t) + ' was changed in VaultBook after Claude read it. Ask Claude to look again.');
    return t;
  }
  C.txnLabel = function (t) { return S.TXN_TYPES[t.type].label + (t.number ? ' ' + t.number : '') + ' of ' + U.fmtDate(t.date); };
  var txnResult = function (t) { return { kind: 'transaction', ids: [t.id], label: C.txnLabel(t) + ', ' + money(t.total) }; };

  /* ---------------- lists: an edit keeps every field it does not name ---------------- */
  var ACC = { name: 'name', type: 'type', number: 'number', description: 'description', active: 'active', cash_flow: 'cashFlow' };
  var CON = { name: 'name', company: 'company', email: 'email', phone: 'phone', address: 'address', notes: 'notes', tax_id: 'taxId', terms_days: 'terms', is_1099: 'is1099', active: 'active', w9_on_file: 'w9OnFile', tax_exempt: 'taxExempt' };
  var ITEM = { name: 'name', type: 'type', sku: 'sku', description: 'description', purchase_description: 'purchaseDescription', price: 'price', cost: 'cost', taxable: 'taxable', track_quantity: 'trackQty', reorder_point: 'reorderPoint', active: 'active' };
  function lay(base, x, map) { Object.keys(map).forEach(function (k) { if (has(x, k)) base[map[k]] = x[k]; }); return base; }
  function acctType(v) {
    var k = low(v), t = S.ACCOUNT_TYPES.filter(function (x) { return x.id === k || low(x.label) === k; })[0];
    if (!t) throw fail('"' + v + '" is not an account type. Use one of: ' + S.ACCOUNT_TYPES.map(function (x) { return x.id + ' (' + x.label + ')'; }).join(', ') + '.');
    return t.id;
  }
  function accountInput(book, base, x) {
    lay(base, x, ACC); if (has(x, 'type')) base.type = acctType(x.type);
    if (has(x, 'parent')) base.parentId = x.parent === '' ? '' : C.account(book, x.parent).id;
    return base;
  }
  function contactInput(book, base, x) {
    lay(base, x, CON);
    if (has(x, 'tax_id') && /^on file/i.test(x.tax_id)) throw fail('Type the full tax ID, or leave it out.');
    if (has(x, 'job_of')) base.parentId = C.contact(book, x.job_of, 'customer').id;
    return base;
  }
  function itemInput(book, base, x) {
    lay(base, x, ITEM);
    ['price', 'cost'].forEach(function (k) { if (has(x, k)) base[k] = x[k] === '' ? null : cents(x[k], k); });
    [['income_account', 'incomeAccountId'], ['expense_account', 'expenseAccountId'], ['asset_account', 'assetAccountId']].forEach(function (p) { if (has(x, p[0])) base[p[1]] = C.account(book, x[p[0]]).id; });
    return base;
  }
  function bankLine(book, id) { var l = book.bankLineById[id]; if (!l) throw fail('There is no bank feed line with the id "' + id + '".'); return l; }
  var bankLabel = function (l) { return 'Bank line ' + U.fmtDate(l.date) + ' ' + l.description + ', ' + money(l.amount); };

  /* ---------------- the actions ---------------- */
  var ACT = {
    create_transaction: function (book, x, ctx) {
      if (!S.TXN_TYPES[x.type]) throw fail('"' + x.type + '" is not a transaction type. Use one of: ' + Object.keys(S.TXN_TYPES).join(', ') + '.');
      if (x.type === 'invAdjust') throw fail('Inventory adjustments are entered in VaultBook.');
      var d = fill(book, { type: x.type }, x, ctx.refs);
      if (ctx.token) d.clientToken = ctx.token;   // the ledger saves one entry per token, so a retry never posts twice
      if (ctx.source) d.importRef = ctx.source;
      return book.saveTransaction(d).then(txnResult);
    },
    edit_transaction: function (book, x, ctx) {
      var t = unchanged(C.txn(book, x.transaction, ctx.refs), x);
      if (t.status === 'void') throw fail(C.txnLabel(t) + ' is void.');
      if (t.type === 'invAdjust') throw fail('Inventory adjustments are changed in VaultBook.');
      var d = U.clone(t); ['splits', 'total', 'status'].forEach(function (k) { delete d[k]; });
      return book.saveTransaction(fill(book, d, x.set || {}, ctx.refs)).then(txnResult);
    },
    void_transaction: function (book, x, ctx) {
      var t = unchanged(C.txn(book, x.transaction, ctx.refs), x);
      return book.voidTransaction(t.id, x.reason || '').then(function () { return { kind: 'transaction', ids: [t.id], label: 'Voided ' + C.txnLabel(t) }; });
    },
    apply_credit: function (book, x, ctx) {
      var a = C.txn(book, x.from, ctx.refs), b = C.txn(book, x.to, ctx.refs);
      var amt = has(x, 'amount') ? cents(x.amount) : Math.min(book.openBalance(a), book.openBalance(b));
      return book.applyCredit(a.id, b.id, amt, has(x, 'date') ? dateOf(x.date) : undefined).then(function () { return { kind: 'transaction', ids: [a.id], label: 'Applied ' + money(amt) + ' of ' + C.txnLabel(a) + ' to ' + C.txnLabel(b) }; });
    },
    reclassify: function (book, x, ctx) {
      var from = C.account(book, x.from_account), to = C.account(book, x.to_account), keys = [], ids = [];
      (x.transactions || []).forEach(function (id) {
        var t = C.txn(book, id, ctx.refs), rows = book.reclassRows({ accountId: from.id, from: t.date, to: t.date, show: 'all', types: [] }).filter(function (r) { return r.txnId === t.id; });
        if (!rows.length) throw fail(C.txnLabel(t) + ' has no line on ' + book.accountLabel(from.id) + '.');
        rows.forEach(function (r) { if (!r.canAccount) throw fail(C.txnLabel(t) + ' cannot be moved: ' + (r.why || 'that line is locked') + '.'); keys.push(r.key); });
        ids.push(t.id);
      });
      if (!keys.length) throw fail('Name the transactions to reclassify.');
      return book.reclassify(keys, { accountId: to.id }, x.note || '', { source: 'Claude' }).then(function (r) { return { kind: 'transaction', ids: ids, label: 'Moved ' + r.lines + ' line' + (r.lines === 1 ? '' : 's') + ' from ' + book.accountLabel(from.id) + ' to ' + book.accountLabel(to.id) }; });
    },
    categorize_bank_line: function (book, x) {
      var l = bankLine(book, x.bank_line), d = { kind: 'add' };
      if (has(x, 'account')) { d.categoryId = C.account(book, x.account).id; if (has(x, 'class')) d.classId = C.klass(book, x.class).id; }
      else if (has(x, 'transfer_account')) d = { kind: 'transfer', accountId: C.account(book, x.transfer_account).id };
      else if (has(x, 'split')) d = { kind: 'split', lines: x.split.map(function (s) { var o = { accountId: C.account(book, s.account).id, amount: cents(s.amount), memo: s.memo || '' }; if (has(s, 'class')) o.classId = C.klass(book, s.class).id; return o; }) };
      else if (has(x, 'pays')) d = { kind: 'open', txnIds: x.pays.map(function (id) { return C.txn(book, id).id; }) };
      else if (has(x, 'match')) {
        var t = C.txn(book, x.match), i = t.splits.findIndex(function (s) { return s.accountId === l.accountId && s.amount === l.amount; });
        if (i < 0) throw fail(C.txnLabel(t) + ' has no ' + money(l.amount) + ' line in ' + book.accountLabel(l.accountId) + '.');
        d = { kind: 'match', txnId: t.id, splitIndex: i };
      } else throw fail('Say what the bank line is: account, transfer_account, split, pays or match.');
      if (has(x, 'name') && x.name !== '') d.contactId = C.contact(book, x.name, 'any').id;
      if (has(x, 'memo')) d.memo = String(x.memo);
      return book.postBankLine(l.id, d).then(function (t) { return { kind: 'transaction', ids: [t.id], label: bankLabel(l) }; });
    },
    exclude_bank_line: function (book, x) {
      var l = bankLine(book, x.bank_line);
      return book.excludeBankLines([l.id], x.reason || '').then(function () { return { kind: 'bankLine', ids: [l.id], label: 'Excluded ' + bankLabel(l) }; });
    },
    create_account: function (book, x) { return book.saveAccount(accountInput(book, {}, x)).then(function (a) { return { kind: 'account', ids: [a.id], label: 'Account ' + book.accountLabel(a.id) }; }); },
    edit_account: function (book, x) { var a = C.account(book, x.account); return book.saveAccount(accountInput(book, U.clone(a), x.set || {})).then(function (n) { return { kind: 'account', ids: [n.id], label: 'Account ' + book.accountLabel(n.id) }; }); },
    create_contact: function (book, x) {
      if (x.kind !== 'customer' && x.kind !== 'vendor') throw fail('Say whether the new name is a customer or a vendor.');
      return book.saveContact(contactInput(book, { kind: x.kind }, x)).then(function (c) { return { kind: 'contact', ids: [c.id], label: (c.kind === 'vendor' ? 'Vendor ' : 'Customer ') + c.name }; });
    },
    edit_contact: function (book, x) { var c = C.contact(book, x.name, x.kind || 'any'); return book.saveContact(contactInput(book, U.clone(c), x.set || {})).then(function (n) { return { kind: 'contact', ids: [n.id], label: (n.kind === 'vendor' ? 'Vendor ' : 'Customer ') + n.name }; }); },
    create_item: function (book, x) { return book.saveItem(itemInput(book, {}, x)).then(function (i) { return { kind: 'item', ids: [i.id], label: 'Product/service ' + i.name }; }); },
    edit_item: function (book, x) { var i = C.item(book, x.item); return book.saveItem(itemInput(book, U.clone(i), x.set || {})).then(function (n) { return { kind: 'item', ids: [n.id], label: 'Product/service ' + n.name }; }); },
    create_class: function (book, x) { return book.saveClass({ name: x.name, description: x.description || '', parentId: has(x, 'parent') ? C.klass(book, x.parent).id : '' }).then(function (c) { return { kind: 'class', ids: [c.id], label: 'Class ' + book.classFullName(c.id) }; }); },
    create_bank_rule: function (book, x) {
      return book.saveRule({ name: x.name || x.contains, conditions: [{ field: 'desc', op: 'contains', value: x.contains }], direction: x.direction || 'any', accountId: C.account(book, x.account).id,
        contactId: has(x, 'contact') ? C.contact(book, x.contact, 'any').id : '', classId: has(x, 'class') ? C.klass(book, x.class).id : '', memo: x.memo || '', autoAdd: false }).then(function (r) { return { kind: 'rule', ids: [r.id], label: 'Bank rule ' + r.name }; });
    },
    create_recurring: function (book, x) {
      var tpl = x.transaction || {}; if (!S.TXN_TYPES[tpl.type]) throw fail('A recurring schedule needs a transaction with a type.');
      return book.saveRecurring({ name: x.name, frequency: x.frequency, nextDate: dateOf(x.next_date, 'Next date'), endDate: x.end_date || '', template: fill(book, { type: tpl.type }, Object.assign({ date: x.next_date }, tpl)) })
        .then(function (r) { return { kind: 'recurring', ids: [r.id], label: 'Recurring ' + r.name + ', ' + r.frequency + ' from ' + U.fmtDate(r.nextDate) }; });
    },
    save_budget: function (book, x) {
      var old = book.activeBudgets().filter(function (b) { return low(b.name) === low(x.name); })[0], amounts = old ? U.clone(old.amounts) : {};
      (x.amounts || []).forEach(function (r) {
        var a = C.account(book, r.account), m = r.monthly;
        if (!S.isPL(a.type)) throw fail('Budgets use income and expense accounts; "' + a.name + '" is not one.');
        amounts[a.id] = Array.isArray(m) ? m.map(function (v) { return cents(v); }) : has(r, 'yearly') ? U.allocate(cents(r.yearly), [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]) : Array(12).fill(cents(m));
        if (amounts[a.id].length !== 12) throw fail('Give 12 monthly amounts for "' + a.name + '".');
      });
      return book.saveBudget({ id: old ? old.id : '', name: x.name, fyStart: has(x, 'year_start') ? dateOf(x.year_start, 'Year start') : old ? old.fyStart : '', classId: old ? old.classId : '', amounts: amounts })
        .then(function (b) { return { kind: 'budget', ids: [b.id], label: 'Budget ' + b.name }; });
    }
  };
  C.ACTIONS = Object.keys(ACT);

  /** Post one change. ctx: { token, source, refs }. Rejects with a plain-English message; a failed change writes nothing. */
  C.apply = function (book, change, ctx) {
    return Promise.resolve().then(function () {
      var f = change && Object.prototype.hasOwnProperty.call(ACT, change.action) ? ACT[change.action] : null;
      if (!f) throw fail('"' + (change && change.action) + '" is not something Claude can propose. Actions: ' + C.ACTIONS.join(', ') + '.');
      return f(book, change, Object.assign({ refs: {} }, ctx || {}));
    });
  };
  C.token = function (proposalId, i) { return 'claude:' + proposalId + ':' + i; };
  C.context = function (proposal, i, refs) { return { token: C.token(proposal.id, i), source: 'Claude proposal ' + proposal.id, refs: refs || {} }; };
  /** { mark: transaction id } for the changes already posted, so later ones can point at them with "ref:mark". */
  C.refs = function (proposal, results) {
    var out = {};
    proposal.changes.forEach(function (c, i) { var r = (results || {})[i]; if (c.ref && r && r.status === 'posted' && r.ids) out[c.ref] = r.ids[0]; });
    return out;
  };
  /** Shape check for a file read from the folder. Throws; returns the proposal. */
  C.checkProposal = function (p, companyId) {
    if (!p || p.format !== C.PROPOSAL_FORMAT || !C.ID.test(p.id || '')) throw fail('This is not a VaultBook proposal.');
    if (companyId && p.companyId !== companyId) throw fail('This proposal is for another company.');
    if (!Array.isArray(p.changes) || !p.changes.length || p.changes.length > C.MAX_CHANGES || p.changes.some(function (c) { return !c || typeof c !== 'object' || Array.isArray(c); })) throw fail('This proposal has no usable changes.');
    return p;
  };

  /* ---------------- preview on a scratch copy ---------------- */
  C.scratch = function (book) {
    var d = { company: U.clone(book.company) };
    OB.STORES.forEach(function (s) { d[s] = s === 'attachments' ? [] : U.clone(book[s]); });
    return new OB.Book(new OB.MemoryAdapter(), d);
  };
  function entry(book, t) {
    if (!t) return null;
    return { date: t.date, type: S.TXN_TYPES[t.type].label, number: t.number || '', name: t.contactId ? book.contactLabel(t.contactId) : '', memo: t.memo || '', status: t.status, total: t.total,
      lines: (t.splits || []).map(function (s) { return { account: book.accountLabel(s.accountId), name: s.contactId && s.contactId !== t.contactId ? book.contactLabel(s.contactId) : '', memo: s.memo || '', debit: s.amount > 0 ? s.amount : 0, credit: s.amount < 0 ? -s.amount : 0, klass: s.classId ? book.classFullName(s.classId) : '' }; }) };
  }
  C.entry = entry;
  C.TITLES = { create_transaction: 'New', edit_transaction: 'Change', void_transaction: 'Void', apply_credit: 'Apply credit', reclassify: 'Reclassify', categorize_bank_line: 'Bank feed', exclude_bank_line: 'Exclude from bank feed', create_account: 'New account', edit_account: 'Change account', create_contact: 'New name', edit_contact: 'Change name', create_item: 'New product/service', edit_item: 'Change product/service', create_class: 'New class', create_bank_rule: 'New bank rule', create_recurring: 'New recurring schedule', save_budget: 'Budget' };
  var SHOWN = { transaction: 0, bankLine: 0, account: 'accById', contact: 'contactById', item: 'itemById' };
  var LABEL = { name: 'Name', kind: 'Kind', type: 'Type', number: 'Number', description: 'Description', active: 'Active', parentId: 'Under', cashFlow: 'Cash flow section', company: 'Company', email: 'Email', phone: 'Phone', address: 'Address', notes: 'Notes', taxId: 'Tax ID', terms: 'Terms (days)', is1099: '1099 vendor',
    w9OnFile: 'W-9 on file', taxExempt: 'Tax exempt', sku: 'SKU', purchaseDescription: 'Purchase description', price: 'Price', cost: 'Cost', taxable: 'Taxable', trackQty: 'Track quantity', reorderPoint: 'Reorder point', incomeAccountId: 'Income account', expenseAccountId: 'Expense account', assetAccountId: 'Asset account' };
  function show(book, k, v) {
    if (v === undefined || v === null || v === '') return '';
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    if (/AccountId$/.test(k)) return book.accountLabel(v);
    if (k === 'parentId') return book.accById[v] ? book.accountLabel(v) : book.contactById[v] ? book.contactById[v].name : v;
    if (k === 'type' && S.TYPE[v]) return S.TYPE[v].label;
    return k === 'price' || k === 'cost' ? money(v) : String(v);
  }
  function flat(o, pre, out) {   // the change's own fields as "label: value" rows, for kinds without an entry to show
    Object.keys(o).forEach(function (k) {
      if (!pre && (k === 'action' || k === 'ref' || k === 'why' || k === 'expect_version')) return;
      var v = o[k], n = (pre ? pre + ' ' : '') + k.replace(/_/g, ' ');
      if (v && typeof v === 'object') { if (Array.isArray(v) && v.every(function (x) { return typeof x !== 'object'; })) out.push([n, '', v.join(', ')]); else flat(v, Array.isArray(o) ? pre + ' ' + (+k + 1) : n, out); } else out.push([n, '', String(v)]);
    });
    return out;
  }
  /**
   * Run a proposal's open changes, in order, on a copy of the books and report what each would do.
   * results: { index: { status, ids } } of the changes already decided; those are skipped.
   */
  C.preview = function (book, proposal, results) {
    results = results || {};
    var sb = C.scratch(book), out = [], refs = C.refs(proposal, results);
    return proposal.changes.reduce(function (p, ch, i) {
      return p.then(function () {
        var o = { index: i, action: ch.action, title: C.TITLES[ch.action] || String(ch.action), why: String(ch.why || ''), ok: false, error: '', facts: [], entries: [], warnings: [] };
        out.push(o);
        if (results[i]) { o.done = results[i]; return null; }
        var txBefore = sb.txById, rec = {}; ['accById', 'contactById', 'itemById'].forEach(function (k) { rec[k] = sb[k]; });
        return C.apply(sb, ch, C.context(proposal, i, refs)).then(function (r) {
          o.ok = true; o.label = r.label; if (ch.ref) refs[ch.ref] = r.ids[0];
          if (r.kind === 'transaction') r.ids.forEach(function (id) {
            var a = sb.txById[id], b = txBefore[id];
            o.entries.push({ id: id, before: entry(sb, b), after: entry(sb, a) });
            if (a.status !== 'void' && ch.action !== 'apply_credit') sb.warnings(a, a).forEach(function (w) { o.warnings.push(w.message); });
          });
          else if (SHOWN[r.kind]) {
            var n = sb[SHOWN[r.kind]][r.ids[0]], was = rec[SHOWN[r.kind]][r.ids[0]] || {};
            Object.keys(LABEL).forEach(function (k) { var x = show(sb, k, was[k]), y = show(sb, k, n[k]); if (x !== y && !(was.id === undefined && y === 'No')) o.facts.push([LABEL[k], x, y]); });
          } else o.facts = flat(ch, '', []);
        }, function (e) { o.error = e.message; if (!o.facts.length) o.facts = flat(ch, '', []); });
      });
    }, Promise.resolve()).then(function () { return out; });
  };
})(typeof window !== 'undefined' ? window : globalThis);
