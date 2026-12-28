/* VaultBook — Match QuickBooks Desktop with VaultBook (1.87).
 * Compares every posted entry in VaultBook with every entry in a full QuickBooks export (connector link or file) and says
 * which entries QuickBooks is missing, which sit in another account, which have another amount or date, and which only
 * QuickBooks has. VaultBook is the side that is right; the fixes bring QuickBooks to it.
 *
 * Entries are paired one to one, the surest way first:
 *   1 by id        the [VB:id] mark the connector writes, the QuickBooks id kept when it was sent or imported
 *   2 identical    same date and the same accounts and amounts
 *   3 same money   same date, same bank or card, same amount; the other side is in another account  (moved)
 *   4 same total   same date and total, another bank or a journal entry with a line or number in common  (moved)
 *   5 other date   same accounts and amounts within 10 days
 *   6 other amount same date and bank, and the same check number or payee
 * 4–6 are "sure" only when a number or payee agrees too and nothing else fits; otherwise the row waits for the user.
 * A company imported from a .qbw keeps QuickBooks' record number ("QBW 4"), not the id QuickBooks answers with, so those
 * companies are paired by content (2–6).
 *
 * OB.qbmatch.compare(book, full, { from, to, reject }) → { rows, accounts, counts, matched, outside, company, sameCompany, at }
 *   row: { id, cat: missing|moved|amount|date|details|void|extra, t, q, sure, on (ticked at first), label, date, amount,
 *          what: [text], fix: add|edit|void|'' , why (when there is no fix), edit, vbNet, qbNet }
 *   accounts: [{ key, name, type, vb, qb }] activity in the period, debit +
 * OB.qbmatch.after(cmp, picked) → { key: QuickBooks activity once the picked rows are fixed }
 * OB.qbmatch.batches(book, cmp, picked) → the parts the connector applies (format vaultbook-qb-match), voids last
 * Nothing here writes to VaultBook or QuickBooks. */
(function (root) {
  'use strict';
  var OB = root.OB, U = OB.util, M = OB.qbmatch = {};
  var QU = OB.qbupdate, arr = QU.arr, txt = QU.txt, name = QU.name, cents = QU.cents, money = QU.money, clean = QU.clean;
  M.VERSION = 1.87;                 // the connector version that understands these files
  M.CHUNK = 25;
  M.CATS = [['missing', 'Missing in QuickBooks'], ['moved', 'In another account'], ['amount', 'Different amount'], ['date', 'Different date'],
    ['void', 'Voided in VaultBook'], ['extra', 'Only in QuickBooks'], ['details', 'Number, payee or memo']];
  var KIND = { Check: 'check', CreditCardCharge: 'cardCharge', CreditCardCredit: 'cardCredit', Deposit: 'deposit', Transfer: 'transfer', JournalEntry: 'journal' };
  var LABEL = { Check: 'Check', CreditCardCharge: 'Card charge', CreditCardCredit: 'Card credit', Deposit: 'Deposit', Transfer: 'Transfer', JournalEntry: 'Journal entry', Invoice: 'Invoice', SalesReceipt: 'Sales receipt',
    CreditMemo: 'Credit memo', ReceivePayment: 'Customer payment', ARRefundCreditCard: 'Customer refund', Bill: 'Bill', VendorCredit: 'Vendor credit', BillPaymentCheck: 'Bill payment', BillPaymentCreditCard: 'Bill payment (card)', SalesTaxPaymentCheck: 'Sales tax payment' };
  // the types QuickBooks can void through its SDK (not customer payments, transfers or sales tax payments)
  var VOIDABLE = { Check: 1, CreditCardCharge: 1, CreditCardCredit: 1, Deposit: 1, JournalEntry: 1, Invoice: 1, SalesReceipt: 1, CreditMemo: 1, Bill: 1, VendorCredit: 1, BillPaymentCheck: 1, BillPaymentCreditCard: 1, ARRefundCreditCard: 1 };
  var low = function (s) { return String(s || '').trim().toLowerCase(); };
  var bare = function (s) { return low(s).replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim(); };
  var netText = function (net) { return Object.keys(net).filter(function (k) { return net[k]; }).sort().map(function (k) { return k + '=' + net[k]; }).join('|'); };
  var total = function (net) { var s = 0; Object.keys(net).forEach(function (k) { if (net[k] > 0) s += net[k]; }); return s; };

  M.compare = function (book, full, opts) {
    opts = opts || {};
    // an export with a hole in it would make entries look missing, and they would be recorded twice
    var hole = arr(full && full.unread).filter(function (k) { return k === 'Account' || KIND[k] || k === 'Invoice' || k === 'ReceivePayment' || k === 'Bill' || k === 'BillPaymentCheck'; });
    if (full && full.format === 'vaultbook-qb-full' && !hole.length && !arr((full.lists || {}).Account).length) hole = ['Account'];
    if (hole.length) throw new Error('The tool could not read everything from QuickBooks (' + hole.map(function (k) { return k === 'Account' ? 'accounts' : (LABEL[k] || k).toLowerCase() + 's'; }).join(', ') + '), so nothing was compared. Close other windows in QuickBooks (Window › Close All) and check again.');
    var model = OB.qbfull.toModel(full), need = {}, qbName = QU.accountNamer(book, full, need), reject = opts.reject || {};
    var from = opts.from || '0000-01-01', to = opts.to || '9999-12-31', first = full.from || '0000-01-01', last = full.to || '9999-12-31';
    var inside = function (d) { return d >= from && d <= to; };
    var names = {}, types = {}, isMoney = {};   // account key (QuickBooks name, lower case) → shown name, VaultBook type
    var QBT = {}; Object.keys(QU.QBTYPE).forEach(function (k) { QBT[QU.QBTYPE[k]] = k; });
    arr((full.lists || {}).Account).forEach(function (a) { var n = name(a), k = low(n); if (!k) return; names[k] = n; types[k] = QBT[txt(a.AccountType)] || ''; if (types[k] === 'bank' || types[k] === 'cc') isMoney[k] = 1; });
    var keyOf = {};
    var vbKey = function (id) { if (keyOf[id]) return keyOf[id]; var n = qbName(id), k = low(n), a = book.accById[id]; if (!names[k]) { names[k] = n; types[k] = a ? a.type : ''; if (a && (a.type === 'bank' || a.type === 'cc')) isMoney[k] = 1; } return (keyOf[id] = k); };

    /* ---- both sides in one shape ---- */
    var raw = {}; Object.keys(full.txns || {}).forEach(function (ty) { arr(full.txns[ty]).forEach(function (x) { raw[txt(x.TxnID)] = { type: ty, x: x }; }); });
    var who = function (id) { return id && book.contactById[id] ? book.contactById[id].name : ''; };
    var vside = function (t) {
      var net = {}; (t.splits || []).forEach(function (s) { if (!s.amount) return; var k = vbKey(s.accountId); net[k] = (net[k] || 0) + s.amount; });
      return { t: t, id: t.id, date: t.date, net: net, sig: netText(net), total: total(net), num: low(t.number || t.checkNo), payee: low(who(t.contactId)), memo: low(clean(t.memo)) };
    };
    var qs = model.txns.map(function (q) {
      var net = {}, mark = ''; q.rows.forEach(function (r) { var k = low(r.account); if (!names[k]) names[k] = r.account; net[k] = (net[k] || 0) + r.amount; var m = /\[VB:([^\]]+)\]/.exec(r.memo || ''); if (m && !mark) mark = m[1]; });
      var hm = /\[VB:([^\]]+)\]/.exec(q.memo || ''), r = raw[q.qbTxnId];
      return { q: q, id: q.qbTxnId, type: r ? r.type : 'JournalEntry', raw: r ? r.x : null, date: q.date, net: net, sig: netText(net), total: total(net), num: low(q.num), payee: low(q.name), memo: low(clean(q.memo)), mark: hm ? hm[1] : mark,
        rec: parseInt(String(q.qbTxnId).split('-')[0], 16) };
    });
    var outside = 0, vs = [], voided = [];
    book.transactions.forEach(function (t) {
      if (t.status !== 'posted' && t.status !== 'void') return;
      if (t.date < first || t.date > last) { if (t.status === 'posted' && inside(t.date)) outside++; return; }
      var v = vside(t); if (!v.sig) return;
      (t.status === 'void' ? voided : vs).push(v);
    });

    /* ---- pairing ---- */
    var pairs = [], byId = {}, byMark = {};
    qs.forEach(function (q) { byId[q.id] = q; if (q.mark) byMark[q.mark] = q; });
    var pair = function (v, q, how, sure) { v.q = q; q.v = v; pairs.push({ v: v, q: q, how: how, sure: sure }); };
    var free = function (list) { return list.filter(function (x) { return list === vs ? !x.q : !x.v; }); };
    var denied = function (v, q) { return !!reject[v.id + '|' + q.id]; };
    var sent = (book.company || {}).qbSent || {};
    var link = function (v) {
      var m = /TxnID (\S+)/.exec(v.t.importRef || ''), s = sent[v.id];
      return byMark[v.id] || (s && s.qbTxnId && byId[s.qbTxnId]) || (m && byId[m[1]]) || null;
    };
    vs.concat(voided).forEach(function (v) { var q = link(v); if (q && !q.v && !denied(v, q)) pair(v, q, 'id', true); });
    // how alike two entries are, to choose between several that fit
    var score = function (v, q) {
      var s = 0, n = /TxnID QBW (\d+)/.exec(v.t.importRef || '');
      if (n && +n[1] === q.rec) s += 5;
      if (v.payee && v.payee === q.payee) s += 4;
      if (v.num && v.num === q.num) s += 4;
      if (v.memo && v.memo === q.memo) s += 3;
      Object.keys(v.net).forEach(function (k) { if (q.net[k] === v.net[k]) s += 1; });
      return s;
    };
    /** Pair what has the same key, best score first. test(v, q) may refuse; sure(v, q, alone) says whether the user must look. */
    var pass = function (left, how, kv, kq, test, sure) {
      var A = {}, B = {};
      left.forEach(function (v) { if (v.q) return; kv(v).forEach(function (k) { (A[k] = A[k] || []).push(v); }); });
      qs.forEach(function (q) { if (q.v) return; kq(q).forEach(function (k) { if (A[k]) (B[k] = B[k] || []).push(q); }); });
      var c = [], nv = {}, nq = {};
      Object.keys(B).forEach(function (k) { A[k].forEach(function (v) { B[k].forEach(function (q) { if (denied(v, q) || (test && !test(v, q))) return; nv[v.id] = (nv[v.id] || 0) + 1; nq[q.id] = (nq[q.id] || 0) + 1; c.push([score(v, q), v, q]); }); }); });
      c.sort(function (a, b) { return b[0] - a[0] || (a[1].date < b[1].date ? -1 : a[1].date > b[1].date ? 1 : 0); });
      c.forEach(function (x) { var v = x[1], q = x[2]; if (!v.q && !q.v) pair(v, q, how, sure ? sure(v, q, nv[v.id] === 1 && nq[q.id] === 1) : true); });
    };
    var one = function (f) { return function (x) { var k = f(x); return k ? [k] : []; }; };
    var alike = function (v, q) { return (v.num && v.num === q.num) || (v.payee && v.payee === q.payee); };
    var moneyOf = function (x) { return netText(Object.keys(x.net).reduce(function (o, k) { if (isMoney[k]) o[k] = x.net[k]; return o; }, {})); };
    var same = one(function (x) { return x.date + '|' + x.sig; });
    pass(vs, 'same', same, same);
    var bank = one(function (x) { var m = moneyOf(x); return m && x.date + '|' + m; });
    pass(vs, 'bank', bank, bank);
    var tot = one(function (x) { return x.date + '|' + x.total; });
    pass(vs, 'total', tot, tot, function (v, q) { return alike(v, q) || Object.keys(v.net).some(function (k) { return q.net[k] === v.net[k]; }); }, function (v, q, alone) { return !!(alone && alike(v, q)); });
    var sig = one(function (x) { return x.sig; });
    pass(vs, 'date', sig, sig, function (v, q) { return Math.abs(U.daysBetween(v.date, q.date)) <= 10; }, function (v, q, alone) { return !!(alone && alike(v, q)); });
    var bankDay = function (x) { return Object.keys(x.net).filter(function (k) { return isMoney[k]; }).map(function (k) { return x.date + '|' + k + (x.net[k] > 0 ? '+' : '-'); }); };
    pass(vs, 'amount', bankDay, bankDay, alike, function (v, q, alone) { return !!(alone && v.num && v.num === q.num); });
    pass(voided, 'same', same, same);   // last: a voided entry must not take one an active entry fits

    /* ---- what each pair differs by, and the fix ---- */
    var rows = [], matched = 0;
    var amount = function (x) { return x.total; };
    var scoped = function (x) { return x && inside(x.date) ? x.net : {}; };
    var vLabel = function (v) { return (OB.schema.TXN_TYPES[v.t.type] || { label: v.t.type }).label; };
    var add = function (cat, v, q, o) {
      var x = v || q, r = Object.assign({ id: (v ? v.id : '') + '|' + (q ? q.id : ''), cat: cat, t: v ? v.t : null, q: q || null, sure: true, date: x.date, amount: amount(x), num: v ? v.t.number || '' : q.q.num, payee: v ? who(v.t.contactId) : q.q.name,
        label: v ? vLabel(v) : LABEL[q.type] || q.type, what: [], fix: '', why: '', edit: null, vbNet: cat === 'void' ? {} : scoped(v), qbNet: scoped(q) }, o);
      r.on = !!r.fix && r.sure && cat !== 'extra';
      rows.push(r); return r;
    };
    pairs.forEach(function (p) {
      var v = p.v, q = p.q; if (!inside(v.date) && !inside(q.date)) return;
      if (v.t.status === 'void') { add('void', v, q, VOIDABLE[q.type] ? { fix: 'void', what: ['voided in VaultBook, still active in QuickBooks'] } : { what: ['voided in VaultBook, still active in QuickBooks'], why: 'QuickBooks cannot void a ' + LABEL[q.type].toLowerCase() + ' from outside: delete it in QuickBooks' }); return; }
      var what = [], cat = '';
      if (v.sig !== q.sig) {
        var keys = {}; Object.keys(v.net).concat(Object.keys(q.net)).forEach(function (k) { keys[k] = 1; });
        var out = [], into = [];
        Object.keys(keys).forEach(function (k) { var a = v.net[k] || 0, b = q.net[k] || 0; if (a !== b) { if (b && !a) out.push(k); else if (a && !b) into.push(k); else { out.push(k); into.push(k); } } });
        cat = v.total !== q.total ? 'amount' : 'moved';
        var side = function (ks, net) { return ks.map(function (k) { return names[k] + (ks.length > 1 || cat === 'amount' ? ' ' + U.fmt(net[k] || 0) : ''); }).join(', ') || '(nothing)'; };
        what.push('QuickBooks: ' + side(out, q.net) + ' → VaultBook: ' + side(into, v.net));
      }
      if (v.date !== q.date) { cat = cat || 'date'; what.push('date ' + U.fmtDate(q.date) + ' → ' + U.fmtDate(v.date)); }
      var e = editFor(v, q, what); cat = cat || (what.length ? 'details' : '');
      if (!cat) { matched++; return; }
      add(cat, v, q, { sure: p.sure, what: what, fix: e.why ? '' : 'edit', why: e.why || '', edit: e.edit || null });
    });
    var REC = { invoice: 1, payment: 1 };
    vs.forEach(function (v) {
      if (v.q || !inside(v.date)) return;
      var can = OB.qbsend.bankShape(book, v.t) || REC[v.t.type], sid = (sent[v.id] || {}).qbTxnId || (/TxnID (\S+)/.exec(v.t.importRef || '') || [])[1];
      var gone = sid && raw[sid];   // it is there with nothing in it: voided in QuickBooks
      add('missing', v, null, { fix: can ? 'add' : '', sure: !gone, why: can ? '' : 'the connector cannot record a ' + vLabel(v).toLowerCase() + ': enter it in QuickBooks',
        what: [gone ? 'voided in QuickBooks, active in VaultBook' : (v.t.memo || Object.keys(v.net).map(function (k) { return names[k]; }).join(', '))] });
    });
    qs.forEach(function (q) {
      if (q.v || !inside(q.date)) return;
      var disc = !q.raw; add('extra', null, q, { fix: !disc && VOIDABLE[q.type] ? 'void' : '', why: !disc && VOIDABLE[q.type] ? '' : 'QuickBooks cannot void this from outside: delete it in QuickBooks if it is wrong',
        what: [Object.keys(q.net).map(function (k) { return names[k]; }).join(', ') + (q.q.memo ? ' · ' + clean(q.q.memo) : '')] });
    });

    /** The change QuickBooks needs, line by line (every QuickBooks line that stays is listed by its id). → { edit } or { why } */
    function editFor(v, q, what) {
      var t = v.t, x = q.raw, kind = KIND[q.type], h = {}, by = function (w) { return { why: w }; };
      var lab = (LABEL[q.type] || q.type).toLowerCase(), hand = 'change this ' + lab + ' in QuickBooks';
      // number, payee and memo: never emptied
      if (x && q.type !== 'Transfer' && q.type !== 'Deposit') {
        var no = String(t.number || '').slice(0, 11), qn = txt(x.RefNumber), dupNo = qn && no.indexOf(qn + '-') === 0 && /^-\d+$/.test(no.slice(qn.length));   // the import renames repeated numbers 400 → 400-2
        if (no && no !== qn && !dupNo) { h.ref = no; what.push('number ' + (qn || '(none)') + ' → ' + no); }
        var pn = who(t.contactId); if (pn && kind !== 'journal' && low(pn) !== q.payee) { h.payee = pn; what.push('payee ' + (q.q.name || '(none)') + ' → ' + pn); }
      }
      var mm = clean(t.memo); if (x && mm && kind !== 'journal' && low(mm) !== q.memo) { h.memo = mm; what.push('memo'); }
      if (!what.length) return {};
      if (!x || !kind) return by(hand);
      if (v.date !== q.date) h.date = v.date;
      var edit = { key: t.id, kind: kind, txnId: q.id, editSeq: txt(x.EditSequence), header: h, lines: [] }, splits = (t.splits || []).filter(function (s) { return s.amount; });
      var done = function () { if (!Object.keys(h).length) edit.header = null; return { edit: edit }; };
      if (v.sig === q.sig) return done();
      if (kind === 'transfer') {
        if (splits.length !== 2) return by(hand + ': it has more than two accounts in VaultBook');
        var out = splits[0].amount < 0 ? splits[0] : splits[1], into = out === splits[0] ? splits[1] : splits[0];
        h.from = qbName(out.accountId); h.to = qbName(into.accountId); h.amount = money(into.amount); return done();
      }
      if (arr(x.ItemLineRet).length || arr(x.ItemGroupLineRet).length) return by(hand + ': it has item lines there');
      if (x.CashBackInfoRet) return by(hand + ': it has cash back there');
      var want, have = QU.qbLines(kind === 'journal' ? 'journal' : kind === 'deposit' ? 'deposit' : 'check', x);
      if (kind === 'journal') want = splits.map(function (s) { return { side: s.amount > 0 ? 'Debit' : 'Credit', key: vbKey(s.accountId), account: qbName(s.accountId), amount: Math.abs(s.amount), memo: clean(s.memo), name: who(s.contactId) }; });
      else {
        var sign = kind === 'check' || kind === 'cardCharge' ? 1 : -1, hk = low(name(kind === 'deposit' ? x.DepositToAccountRef : x.AccountRef));
        var heads = splits.filter(function (s) { return -s.amount * sign > 0 && isMoney[vbKey(s.accountId)]; }), head = heads.filter(function (s) { return vbKey(s.accountId) === hk; })[0] || (heads.length === 1 ? heads[0] : null);
        if (!head) return by(hand + ': in VaultBook it is a different kind of entry');
        if (vbKey(head.accountId) !== hk) h.account = qbName(head.accountId);
        want = splits.filter(function (s) { return s !== head; }).map(function (s) { return { key: vbKey(s.accountId), account: qbName(s.accountId), amount: s.amount * sign, memo: clean(s.memo), name: who(s.contactId) }; });
        if (want.some(function (w) { return w.key === vbKey(head.accountId); })) return by(hand + ': the bank account is on a line too');
      }
      // each VaultBook line takes the QuickBooks line most like it: same account and amount, then same amount, then any
      var tests = [function (a, b) { return low(a.account) === b.key && a.amount === b.amount; }, function (a, b) { return a.amount === b.amount; }, function (a, b) { return low(a.account) === b.key; }, function () { return true; }];
      tests.forEach(function (ok) { want.forEach(function (w) { if (w.l) return; w.l = have.filter(function (l) { return !l.used && l.side === w.side && ok(l, w); })[0]; if (w.l) w.l.used = true; }); });
      if (kind === 'deposit' && have.some(function (l) { return l.payment && (!l.used || want.some(function (w) { return w.l === l && (low(l.account) !== w.key || l.amount !== w.amount); })); })) return by(hand + ': it holds received payments');
      have.forEach(function (l) { l.w = want.filter(function (w) { return w.l === l; })[0]; });
      have.filter(function (l) { return l.w; }).forEach(function (l) {
        var w = l.w, e = { lineId: l.lineId }; if (w.side) e.side = w.side;
        if (low(l.account) !== w.key) e.account = w.account;
        if (l.amount !== w.amount) e.amount = money(w.amount);
        edit.lines.push(e);
      });
      want.filter(function (w) { return !w.l; }).forEach(function (w) { var e = { lineId: '-1', account: w.account, amount: money(w.amount) }; if (w.side) e.side = w.side; if (w.memo) e.memo = w.memo; if (w.name && kind !== 'check' && kind !== 'cardCharge' && kind !== 'cardCredit') e.name = w.name; edit.lines.push(e); });
      return done();
    }

    /* ---- activity by account ---- */
    var acc = {}, put = function (side) { return function (x) { if (!inside(x.date)) return; Object.keys(x.net).forEach(function (k) { var a = acc[k] = acc[k] || { key: k, name: names[k], type: types[k], vb: 0, qb: 0 }; a[side] += x.net[k]; }); }; };
    vs.forEach(put('vb')); qs.forEach(put('qb'));
    var ord = {}; OB.schema.ACCOUNT_TYPES.forEach(function (t, i) { ord[t.id] = i; });
    var accounts = Object.keys(acc).map(function (k) { return acc[k]; }).sort(function (a, b) { return (ord[a.type] || 0) - (ord[b.type] || 0) || a.name.localeCompare(b.name); });
    rows.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : b.amount - a.amount; });
    var counts = {}; M.CATS.forEach(function (c) { counts[c[0]] = 0; }); rows.forEach(function (r) { counts[r.cat]++; });
    var co = txt((full.company || {}).CompanyName), a = bare(co), b = bare((book.company || {}).name);
    return { rows: rows, accounts: accounts, counts: counts, matched: matched, outside: outside, company: co, sameCompany: !a || a === b || a.indexOf(b) === 0 || b.indexOf(a) === 0, at: full.at || '', from: opts.from || '', to: opts.to || '',
      qbAccounts: arr((full.lists || {}).Account).map(function (x) { return low(name(x)); }), need: need, qbName: qbName, pairs: pairs };
  };

  /** Every account's difference (VaultBook − QuickBooks), now and once the picked rows are fixed. */
  M.after = function (cmp, picked) {
    var o = {}; cmp.accounts.forEach(function (a) { o[a.key] = a.qb; });
    cmp.rows.forEach(function (r) {
      if (!r.fix || !picked[r.id]) return;
      Object.keys(r.qbNet).forEach(function (k) { o[k] = (o[k] || 0) - r.qbNet[k]; });
      if (r.fix !== 'void') Object.keys(r.vbNet).forEach(function (k) { o[k] = (o[k] || 0) + r.vbNet[k]; });
    });
    return o;
  };

  M.batches = function (book, cmp, picked, opts) {
    opts = opts || {};
    var rows = cmp.rows.filter(function (r) { return r.fix && picked[r.id]; }), names = {}, paired = {}, days = {};
    book.accounts.forEach(function (a) { names[a.id] = cmp.qbName(a.id); });
    var adds = rows.filter(function (r) { return r.fix === 'add'; }), edits = rows.filter(function (r) { return r.fix === 'edit'; }), voids = rows.filter(function (r) { return r.fix === 'void'; });
    // the tool skips an entry QuickBooks already has (same day, account and amount): tell it which ones belong to other entries
    adds.forEach(function (r) { days[r.date] = 1; });
    cmp.pairs.forEach(function (p) { if (days[p.q.date]) paired[p.q.id] = 1; });
    cmp.rows.forEach(function (r) { if (r.cat === 'extra' && days[r.q.date]) paired[r.q.id] = 1; });
    var rank = { invoice: 0, payment: 1 }; adds.sort(function (a, b) { var x = rank[a.t.type], y = rank[b.t.type]; return (x === undefined ? 2 : x) - (y === undefined ? 2 : y); });
    var parts = [], cut = function (list, make) { for (var i = 0; i < list.length; i += M.CHUNK) parts.push(make(list.slice(i, i + M.CHUNK))); };
    var label = function (r) { return r.label + ' ' + U.fmtDate(r.date) + (r.num ? ' #' + r.num : '') + ' ' + money(r.amount); };
    cut(edits, function (rs) { return { n: rs.length, updates: rs.map(function (r) { return Object.assign({}, r.edit, { label: label(r), what: r.what.map(function (w) { return clean(w.replace(/→/g, '->')); }) }); }) }; });
    cut(adds, function (rs) { var b = OB.qbsend.batch(book, rs.map(function (r) { return r.t.id; }), { names: names, now: opts.now }); return { n: rs.length, invoices: b.invoices, payments: b.payments, bank: b.bank || [], accounts: b.accounts || {}, names: b.names || {} }; });
    cut(voids, function (rs) { return { n: rs.length, voids: rs.map(function (r) { return { key: r.t ? r.t.id : 'qb:' + r.q.id, kind: KIND[r.q.type] || r.q.type, qbType: r.q.type, txnId: r.q.id, label: label(r), why: r.cat === 'extra' ? 'not in VaultBook' : 'voided in VaultBook' }; }) }; });
    var all = Object.keys(paired);
    return parts.map(function (p, i) {
      return Object.assign({ format: 'vaultbook-qb-match', version: 4, company: clean(book.company.name), qbCompany: cmp.company, createdAt: opts.now || new Date().toISOString(), snapshotAt: cmp.at, part: i + 1, parts: parts.length, total: rows.length,
        invoices: [], payments: [], bank: [], updates: [], voids: [], accounts: {}, names: {}, paired: p.bank || p.payments ? all : [] }, p, { accounts: Object.assign({}, cmp.need, p.accounts || {}) });
    });
  };
  /** One file for the connector (when it is on another computer). */
  M.file = function (parts) {
    var o = Object.assign({}, parts[0], { part: 1, parts: 1 });
    ['invoices', 'payments', 'bank', 'updates', 'voids'].forEach(function (k) { o[k] = parts.reduce(function (a, p) { return a.concat(p[k]); }, []); });
    ['accounts', 'names'].forEach(function (k) { o[k] = parts.reduce(function (a, p) { return Object.assign(a, p[k]); }, {}); });
    o.paired = parts.reduce(function (a, p) { return p.paired.length ? p.paired : a; }, []);
    return o;
  };
  /** Accounts and names the parts use that QuickBooks does not have: the tool offers to create them. */
  M.newInQuickBooks = function (cmp, full, parts) {
    var has = {}, hasName = {}, A = {}, N = {}, f = M.file(parts);
    cmp.qbAccounts.forEach(function (n) { has[n] = 1; });
    ['Customer', 'Vendor', 'Employee', 'OtherName'].forEach(function (L) { arr((full.lists || {})[L]).forEach(function (x) { hasName[low(name(x))] = 1; }); });
    var acc = function (n) { if (n && !has[low(n)]) A[n] = f.accounts[n] || ''; }, nm = function (n) { if (n && !hasName[low(n)]) N[n] = 1; };
    f.updates.forEach(function (u) { var h = u.header || {}; [h.account, h.from, h.to].forEach(acc); nm(h.payee); u.lines.forEach(function (l) { acc(l.account); nm(l.name); }); });
    f.bank.forEach(function (x) { [x.account, x.from, x.to].forEach(acc); nm(x.payee); (x.lines || []).forEach(function (l) { acc(l.account); nm(l.name); }); });
    f.payments.forEach(function (p) { acc(p.depositTo); nm(p.customer); }); f.invoices.forEach(function (i) { nm(i.customer); });
    return { accounts: A, names: Object.keys(N) };
  };
  /** Keep the QuickBooks id of every entry the tool recorded or changed, so the next check pairs it by id. */
  M.applyResult = function (book, result) {
    return OB.qbsend.applyResult(book, result).then(function (r) {
      var ch = {}, n = 0; (result.items || []).forEach(function (i) { if (i.status === 'Updated' && i.txnId && book.txById[i.key]) { ch[i.key] = { qbTxnId: String(i.txnId), at: result.at || new Date().toISOString() }; n++; } });
      return n ? book.saveCompanySent(ch).then(function () { return r; }) : r;
    });
  };
})(typeof window !== 'undefined' ? window : globalThis);
