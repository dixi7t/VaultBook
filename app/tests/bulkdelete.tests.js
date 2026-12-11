/* VaultBook — bulk delete (void many transactions at once, 1.72). Synthetic names only. Loaded by tests/run-node.js and tests/tests.html. */
(function (root) {
  'use strict';
  var OB = root.OB, T = OB.tests = OB.tests || [];
  function test(name, fn) { T.push({ name: name, fn: fn }); }
  function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || 'Expected equal') + ': expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); }
  function ok(v, msg) { if (!v) throw new Error(msg || 'Expected true'); }
  function newBook() { return OB.Book.create(new OB.MemoryAdapter(), { name: 'Bulk Co' }); }
  function acc(b, name) { var a = b.accounts.find(function (x) { return x.name === name; }); if (!a) throw new Error('No account ' + name); return a.id; }
  function clean(b) { var i = b.checkIntegrity(); eq(i.issues, [], 'integrity'); }
  // a customer, two invoices and a payment applied to the first
  function setup() {
    var k = {};
    return newBook().then(function (b) { k.b = b; return b.saveContact({ kind: 'customer', name: 'Delta Supply' }); })
      .then(function (c) { k.c = c; return k.b.saveTransaction({ type: 'invoice', date: '2026-03-02', contactId: c.id, lines: [{ accountId: acc(k.b, 'Services'), amount: '100' }] }); })
      .then(function (i) { k.i1 = i; return k.b.saveTransaction({ type: 'invoice', date: '2026-03-05', contactId: k.c.id, lines: [{ accountId: acc(k.b, 'Services'), amount: '250' }] }); })
      .then(function (i) { k.i2 = i; return k.b.saveTransaction({ type: 'payment', date: '2026-03-09', contactId: k.c.id, accountId: acc(k.b, 'Checking'), amount: '100', applications: [{ txnId: k.i1.id, amount: '100' }] }); })
      .then(function (p) { k.p = p; return k; });
  }

  test('BD-01 voidMany voids every selected transaction, keeps the records and writes one audit entry each plus a summary', function () {
    return setup().then(function (k) {
      var b = k.b, auditBefore = b.audit.length;
      return b.voidMany([k.i2.id, k.p.id], 'entered twice').then(function (r) {
        eq(r.voided.length, 2); eq(r.blocked, []);
        eq(b.txById[k.i2.id].status, 'void'); eq(b.txById[k.p.id].status, 'void'); eq(b.txById[k.i1.id].status, 'posted');
        eq(b.txById[k.i2.id].voidReason, 'entered twice');
        eq(b.audit.length, auditBefore + 3, 'two voids and one summary');
        var sum = b.audit[b.audit.length - 1]; eq(sum.action, 'bulk-void'); ok(/voided 2 transactions/.test(sum.summary), sum.summary);
        eq(b.transactions.length, 3, 'nothing removed');
        eq(b.verifyAudit().problems, []);
        clean(b);
      });
    });
  });

  test('BD-02 order does not matter: an invoice selected with the payment applied to it is voided after the payment', function () {
    return setup().then(function (k) {
      var b = k.b;
      var pv = b.voidPreview([k.i1.id, k.p.id]);
      eq(pv.blocked, [], 'the payment is in the selection, so the invoice is not blocked');
      return b.voidMany([k.i1.id, k.p.id]).then(function (r) {
        eq(r.voided.length, 2); eq(r.blocked, []);
        eq(b.txById[k.i1.id].status, 'void');
        clean(b);
      });
    });
  });

  test('BD-03 an invoice with a payment that is not selected is skipped with the reason; the rest still voids', function () {
    return setup().then(function (k) {
      var b = k.b;
      var pv = b.voidPreview([k.i1.id, k.i2.id]);
      eq(pv.ok.map(function (t) { return t.id; }), [k.i2.id]);
      ok(/not selected/.test(pv.blocked[0].message), pv.blocked[0].message);
      return b.voidMany([k.i1.id, k.i2.id]).then(function (r) {
        eq(r.voided.map(function (t) { return t.id; }), [k.i2.id]);
        eq(r.blocked.length, 1); eq(r.blocked[0].id, k.i1.id); ok(/applied/i.test(r.blocked[0].message), r.blocked[0].message);
        eq(b.txById[k.i1.id].status, 'posted');
        clean(b);
      });
    });
  });

  test('BD-04 closed period: skipped by default; with a void-as-of date a reversing entry lands in the open period', function () {
    return setup().then(function (k) {
      var b = k.b;
      return b.saveCompany({ closingDate: '2026-03-31' }).then(function () {
        var pv = b.voidPreview([k.i2.id]);
        ok(/closed period/.test(pv.blocked[0].message), pv.blocked[0].message);
        return b.voidMany([k.i2.id]);
      }).then(function (r) {
        eq(r.voided, []); ok(/closed period/.test(r.blocked[0].message));
        eq(b.txById[k.i2.id].status, 'posted');
        eq(b.voidPreview([k.i2.id], { asOf: '2026-04-02' }).blocked, []);
        return b.voidMany([k.i2.id], 'wrong customer', { asOf: '2026-04-02' });
      }).then(function (r) {
        eq(r.voided.length, 1); eq(r.blocked, []);
        var o = b.txById[k.i2.id]; eq(o.status, 'posted', 'original stays in the closed period'); ok(o.voidedBy, 'voided by a reversing entry');
        eq(b.txById[o.voidedBy].date, '2026-04-02');
        ok(/Already voided/.test(b.voidPreview([k.i2.id]).blocked[0].message));
        clean(b);
      });
    });
  });

  test('BD-05 already void and unknown ids are reported, duplicates are ignored, nothing is written when nothing voids', function () {
    return setup().then(function (k) {
      var b = k.b;
      return b.voidTransaction(k.i2.id, 'x').then(function () {
        var writes = b.adapter.writes, n = b.audit.length;
        return b.voidMany([k.i2.id, k.i2.id, 'txn_missing']).then(function (r) {
          eq(r.voided, []); eq(r.blocked.map(function (x) { return x.message; }), ['Already void.', 'Transaction not found.']);
          eq(b.adapter.writes, writes); eq(b.audit.length, n);
        });
      });
    });
  });

  test('BD-06 a storage failure stops the run and reports what was already voided', function () {
    return setup().then(function (k) {
      var b = k.b;
      var put = b.adapter.putMany.bind(b.adapter), calls = 0;
      b.adapter.putMany = function (ops) { calls++; if (calls === 2) return Promise.reject(new Error('Disk full')); return put(ops); };
      return b.voidMany([k.p.id, k.i2.id]).then(function () { throw new Error('should fail'); }, function (e) {
        eq(e.message, 'Disk full'); eq(e.voided.length, 1);
        b.adapter.putMany = put;
        clean(b);
      });
    });
  });
})(typeof window !== 'undefined' ? window : globalThis);
