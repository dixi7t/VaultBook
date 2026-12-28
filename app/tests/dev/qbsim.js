/* A stand-in QuickBooks company made from a VaultBook company: the full export the connector would write (js/qbmatch.js tests).
 * node: require(this)(OB).fromBook(book, { skip: (t) => bool, edit: (t) => t }) */
module.exports = function (OB) {
  var T = { bank: 'Bank', ar: 'AccountsReceivable', oca: 'OtherCurrentAsset', fixed: 'FixedAsset', oa: 'OtherAsset', ap: 'AccountsPayable', cc: 'CreditCard', ocl: 'OtherCurrentLiability', ltl: 'LongTermLiability',
    equity: 'Equity', income: 'Income', cogs: 'CostOfGoodsSold', expense: 'Expense', oi: 'OtherIncome', oe: 'OtherExpense' };
  var m = function (c) { return (c / 100).toFixed(2); };
  return { fromBook: function (b, o) {
    o = o || {}; var n = 0, R = function (id) { return { FullName: b.accountFullName(b.accById[id]) }; }, who = function (id) { return id && b.contactById[id] ? { FullName: b.contactById[id].name } : null; };
    var X = { Check: [], CreditCardCharge: [], CreditCardCredit: [], Deposit: [], Transfer: [], JournalEntry: [] }, used = {};
    b.posted().forEach(function (t0) {
      if (o.skip && o.skip(t0)) return; var t = o.edit ? o.edit(t0) : t0, s = OB.qbsend.bankShape(b, t); if (!s) return;
      var rec = /QBW (\d+)/.exec(t.importRef || ''), id = (rec ? (+rec[1]).toString(16) : 'F' + (n + 4096).toString(16)).toUpperCase() + '-17' + String(10000000 + n); n++;
      var x = { TxnID: id, EditSequence: String(1000 + n), TxnDate: t.date, Memo: t.memo || '' }, l = 0, no = (t.number || '').replace(/-\d+$/, function (z) { return t.type === 'check' ? '' : z; });
      if (no && s.kind !== 'deposit' && s.kind !== 'transfer') x.RefNumber = no;
      t.splits.forEach(function (q) { used[q.accountId] = 1; });
      var line = function (q, sign) { var e = { TxnLineID: id + '-L' + (++l), AccountRef: R(q.accountId), Amount: m(sign * q.amount) }; if (q.memo) e.Memo = q.memo; return e; };
      if (s.kind === 'transfer') { X.Transfer.push(Object.assign(x, { TransferFromAccountRef: R(s.head.accountId), TransferToAccountRef: R(s.to.accountId), Amount: m(s.amount) })); return; }
      if (s.kind === 'journal') {
        delete x.Memo; x.JournalDebitLine = []; x.JournalCreditLine = [];
        s.splits.forEach(function (q) { var e = line(q, q.amount > 0 ? 1 : -1), w = who(q.contactId); if (w) e.EntityRef = w; x[q.amount > 0 ? 'JournalDebitLine' : 'JournalCreditLine'].push(e); }); X.JournalEntry.push(x); return;
      }
      var rest = s.splits.filter(function (q) { return q !== s.head; });
      if (s.kind === 'deposit') { X.Deposit.push(Object.assign(x, { DepositToAccountRef: R(s.headId), DepositTotal: m(s.amount), DepositLineRet: rest.map(function (q) { var e = line(q, -1), w = who(q.contactId || t.contactId); if (w) e.EntityRef = w; return e; }) })); return; }
      var w = who(t.contactId); if (w) x.PayeeEntityRef = w;
      X[{ check: 'Check', cardCharge: 'CreditCardCharge', cardCredit: 'CreditCardCredit' }[s.kind]].push(Object.assign(x, { AccountRef: R(s.headId), Amount: m(s.amount), ExpenseLineRet: rest.map(function (q) { return line(q, s.kind === 'cardCredit' ? -1 : 1); }) }));
    });
    var seen = {}, acc = b.accounts.filter(function (a) { return used[a.id] && !(o.noAccount && o.noAccount(a)); }); acc.slice().forEach(function (a) { while (a.parentId) { a = b.accById[a.parentId]; if (acc.indexOf(a) < 0) acc.push(a); } });
    var L = { Account: acc.map(function (a) { return { ListID: a.id, Name: a.name, FullName: b.accountFullName(a), AccountType: T[a.type], AccountNumber: a.number || '' }; }), Vendor: [], Customer: [], Employee: [], OtherName: [], Item: [], Class: [], StandardTerms: [], DateDrivenTerms: [] };
    b.contacts.forEach(function (c) { if (seen[c.name]) return; seen[c.name] = 1; L[c.kind === 'customer' ? 'Customer' : 'Vendor'].push({ Name: c.name, FullName: c.name }); });
    return { format: 'vaultbook-qb-full', version: 1, at: '2026-12-28T17:00:00.000Z', from: '', to: '2026-12-31', company: { CompanyName: b.company.name.replace(/ \(.*/, '') }, lists: L, txns: X };
  } };
};
