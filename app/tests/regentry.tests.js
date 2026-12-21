/* VaultBook 1.83 — arithmetic in amount fields (U.calc) and typing an entry straight into a bank or card register
   (OB.registers.quickType / quickDraft, posted through Book.saveTransaction).
   Loaded by tests/run-node.js and tests/tests.html; shares OB.tests. */
(function (root) {
  'use strict';
  var OB = root.OB, U = OB.util;
  var T = OB.tests;
  function test(name, fn) { T.push({ name: name, fn: fn }); }
  function eq(a, b, msg) { if (a !== b) throw new Error((msg || 'Expected equal') + ': expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); }
  function ok(v, msg) { if (!v) throw new Error(msg || 'Expected true'); }
  function throwsMsg(fn, re, msg) {
    try { fn(); } catch (e) { if (re && !re.test(e.message)) throw new Error((msg || 'Wrong error') + ': ' + e.message); return e; }
    throw new Error((msg || 'Expected an error') + ' but none was thrown');
  }

  test('RE-01 amount math: + - * / % and brackets, money rounding', function () {
    [['1250/12', '104.17'], ['89.99*3+12.50', '282.47'], ['(100+20)*2', '240.00'], ['200+10%', '220.00'], ['200-10%', '180.00'],
      ['100*8%', '8.00'], ['12-5', '7.00'], ['2x3', '6.00'], ['2×3', '6.00'], ['10÷4', '2.50'], ['$1,000/4', '250.00'], ['-(10+5)', '-15.00'],
      ['0.1+0.2', '0.30'], ['1.005*1', '1.01'], ['100 - 25%', '75.00'], ['1,200 / 3', '400.00'], ['2*(3+4)', '14.00'], ['50%', '0.50'],
      ['1000*1.0825', '1,082.50'], ['-5+3', '-2.00'], ['3*-2', '-6.00']].forEach(function (c) { eq(U.calcText(c[0]), c[1], c[0]); });
    eq(U.calcText('1250/12', 4), '104.1667', 'quantities keep 4 decimals');
    eq(U.calcText('7/2', 4), '3.5', 'no trailing zeros on quantities');
    eq(U.calc('1250/12') > 104.16 && U.calc('1250/12') < 104.17, true, 'raw value');
  });

  test('RE-06 amount boxes show thousands commas and read back the same cents (1.84)', function () {
    eq(U.fmtInput(1150000), '11,500.00', 'commas'); eq(U.fmtInput(-123456789), '-1,234,567.89', 'negative');
    eq(U.fmtInput(5), '0.05', 'cents'); eq(U.fmtInput(0), '0.00', 'zero');
    [1150000, -123456789, 5, 0, 100000000].forEach(function (c) { eq(U.toCents(U.fmtInput(c)), c, 'round trip ' + c); });
    eq(U.calc('11,500.00'), null, 'a formatted amount is not a sum');
    eq(U.calcText('11,500+500'), '12,000.00', 'sums over formatted amounts');
    eq(U.fmtPlain(1150000), '11500.00', 'CSV/search text keeps no commas');
  });
  test('RE-02 amount math leaves plain amounts alone and refuses what it cannot work out', function () {
    // plain amounts (including the accounting negative and a trailing minus) are not sums
    ['1,250.00', '-50', '(125.00)', '125-', '$40', '0', '', '  ', '.5'].forEach(function (s) { eq(U.calc(s), null, s); eq(U.calcText(s), '', s); });
    // not a sum, or cannot be worked out
    ['1/0', '12*/3', 'abc', '5+', '(1+2', '1+2)', '2**3', '1e5*2', 'alert(1)', '1;2', '1..2+3'].forEach(function (s) { eq(U.calc(s), null, s); });
    eq(U.calc(new Array(120).join('1+') + '1'), null, 'over 200 characters is not worked out');
    // the engine's own parser is unchanged: a sum is still not an amount there
    throwsMsg(function () { U.toCents('1250/12'); }, /Invalid amount/);
  });

  function book() {
    var b;
    return OB.Book.create(new OB.MemoryAdapter(), { name: 'Quick Co' }).then(function (bk) { b = bk; return b.saveContact({ kind: 'vendor', name: 'Office Depot' }); }).then(function (v) {
      var A = function (n) { var a = b.accounts.find(function (x) { return x.name === n; }); if (!a) throw new Error('No account ' + n); return a.id; };
      return { b: b, A: A, v: v.id };
    });
  }

  test('RE-03 register row type: check, expense, deposit, card charge and credit, transfer', function () {
    return book().then(function (x) {
      var b = x.b, A = x.A, Q = function (acc, other, dir, no) { return OB.registers.quickType(b, A(acc), other ? A(other) : '', dir, no); };
      eq(Q('Checking', 'Office Supplies & Software', 'out', '1042'), 'check');
      eq(Q('Checking', 'Office Supplies & Software', 'out', ''), 'expense');
      eq(Q('Checking', 'Office Supplies & Software', 'out', 'DEBIT'), 'expense', 'a number with letters is not a check number');
      eq(Q('Checking', 'Services', 'in', ''), 'deposit');
      eq(Q('Checking', 'Savings', 'out', ''), 'transfer');
      eq(Q('Checking', 'Business Credit Card', 'out', ''), 'transfer', 'paying the card from the bank');
      eq(Q('Business Credit Card', 'Meals', 'out', ''), 'expense', 'a card charge');
      eq(Q('Business Credit Card', 'Meals', 'in', ''), 'ccCredit', 'a card refund');
      eq(Q('Services', 'Meals', 'out', ''), '', 'only bank and card registers take typed entries');
    });
  });

  test('RE-04 register rows post through the engine with the right double entry', function () {
    return book().then(function (x) {
      var b = x.b, A = x.A, chk = A('Checking'), cc = A('Business Credit Card');
      var drafts = [
        OB.registers.quickDraft(b, chk, { date: '2026-12-01', number: '1042', contactId: x.v, otherId: A('Office Supplies & Software'), memo: 'paper', moneyOut: '104.17' }),
        OB.registers.quickDraft(b, chk, { date: '2026-12-02', otherId: A('Services'), memo: 'cash sale', moneyIn: '220.00' }),
        OB.registers.quickDraft(b, chk, { date: '2026-12-03', otherId: A('Savings'), moneyOut: '300' }),
        OB.registers.quickDraft(b, chk, { date: '2026-12-04', otherId: A('Savings'), moneyIn: 50000 }),
        OB.registers.quickDraft(b, cc, { date: '2026-12-05', contactId: x.v, otherId: A('Meals'), moneyOut: '45.10' }),
        OB.registers.quickDraft(b, cc, { date: '2026-12-06', otherId: chk, moneyIn: '200' }),
        OB.registers.quickDraft(b, cc, { date: '2026-12-07', contactId: x.v, otherId: A('Meals'), moneyIn: '5' })
      ];
      eq(drafts.map(function (d) { return d.type; }).join(), 'check,deposit,transfer,transfer,expense,transfer,ccCredit');
      eq(drafts[2].accountId, chk, 'money out: transfer from this account'); eq(drafts[2].toAccountId, A('Savings'));
      eq(drafts[3].accountId, A('Savings'), 'money in: transfer into this account'); eq(drafts[3].toAccountId, chk);
      eq(drafts[5].accountId, chk, 'card payment comes from the bank'); eq(drafts[5].toAccountId, cc);
      return drafts.reduce(function (p, d) { return p.then(function () { return b.saveTransaction(d); }); }, Promise.resolve()).then(function () {
        eq(b.accountBalance(chk), -10417 + 22000 - 30000 + 50000 - 20000, 'Checking');
        eq(b.accountBalance(A('Savings')), 30000 - 50000, 'Savings');
        eq(b.accountBalance(A('Office Supplies & Software')), 10417);
        eq(b.accountBalance(A('Meals')), 4510 - 500);
        eq(Math.abs(b.accountBalance(cc)), Math.abs(4510 - 20000 - 500), 'card: charge less payment and credit');
        var t = b.transactions.find(function (y) { return y.type === 'check'; });
        eq(t.number, '1042'); eq(t.contactId, x.v); eq(t.memo, 'paper'); eq(t.total, 10417);
        // every posted entry balances
        b.transactions.forEach(function (y) { eq(U.sum(y.splits, function (s) { return s.amount; }), 0, y.type + ' balances'); });
      });
    });
  });

  test('RE-05 register rows refuse what is incomplete or wrong, and the engine still guards closed periods', function () {
    return book().then(function (x) {
      var b = x.b, A = x.A, chk = A('Checking'), Dr = function (e) { return function () { return OB.registers.quickDraft(b, chk, e); }; };
      var base = { date: '2026-12-01', otherId: A('Meals'), moneyOut: '10' };
      var f = function (over) { return Object.assign({}, base, over); };
      eq(throwsMsg(Dr(f({ otherId: '' })), /Choose the account/).field, 'otherId');
      eq(throwsMsg(Dr(f({ moneyOut: '' })), /Enter an amount/).field, 'moneyOut');
      eq(throwsMsg(Dr(f({ moneyIn: '5' })), /one column only/).field, 'moneyOut');
      eq(throwsMsg(Dr(f({ moneyOut: '-5' })), /without a minus/).field, 'moneyOut');
      eq(throwsMsg(Dr(f({ moneyOut: '12abc' })), /as a number/).field, 'moneyOut');
      eq(throwsMsg(Dr(f({ date: 'junk' })), /valid date/).field, 'date');
      eq(throwsMsg(Dr(f({ otherId: chk })), /other than/).field, 'otherId');
      eq(throwsMsg(Dr(f({ otherId: A('Savings'), contactId: x.v })), /no payee/).field, 'contactId');
      throwsMsg(function () { OB.registers.quickDraft(b, A('Meals'), base); }, /only into a bank or credit card/);
      // A/R is refused by the engine, as on the full forms
      var ar = b.accounts.find(function (a) { return a.type === 'ar'; });
      return b.saveTransaction(OB.registers.quickDraft(b, chk, f({ otherId: ar.id }))).then(function () { throw new Error('A/R line was accepted'); }, function (e) { ok(/invoices|A\/R/i.test(e.message), e.message); })
        .then(function () { return b.saveCompany({ closingDate: '2026-11-30' }); })
        .then(function () {
          eq(b.company.closingDate, '2026-11-30', 'books closed through November');
          return b.saveTransaction(OB.registers.quickDraft(b, chk, f({ date: '2026-11-15' }))).then(function () { throw new Error('closed period accepted'); }, function (e) { ok(/closed/i.test(e.message), e.message); });
        });
    });
  });
})(typeof window !== 'undefined' ? window : globalThis);
