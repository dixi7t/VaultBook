/* VaultBook — Claude connection tests (AI-xx): the shared copy, proposals, previews and approval (js/claude.js), and in
 * Node the MCP server itself (tools/claude-mcp) over stdin/stdout. Loaded by run-node.js and tests.html. */
(function (root) {
  'use strict';
  var OB = root.OB, T = OB.tests, C = OB.claude, U = OB.util, R = OB.reports;
  function test(name, fn) { T.push({ name: name, fn: fn }); }
  function eq(a, b, msg) { if (a !== b) throw new Error((msg || 'Expected equal') + ': expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); }
  function ok(v, msg) { if (!v) throw new Error(msg || 'Assertion failed'); }
  function acc(b, name) { return b.accounts.find(function (x) { return x.name === name; }).id; }
  function book() {
    var b;
    return OB.Book.create(new OB.MemoryAdapter(), { name: 'Claude Co' }).then(function (x) { b = x; return b.saveContact({ kind: 'vendor', name: 'Apex Supply', taxId: '12-3456789' }); })
      .then(function (v) { return b.saveTransactions([
        { type: 'expense', date: '2026-03-01', contactId: v.id, accountId: acc(b, 'Checking'), lines: [{ accountId: acc(b, 'Utilities'), amount: '100' }] },
        { type: 'deposit', date: '2026-03-02', accountId: acc(b, 'Checking'), lines: [{ accountId: acc(b, 'Services'), amount: '900' }] }]); })
      .then(function () { return b; });
  }
  function proposal(b, changes) { return { format: C.PROPOSAL_FORMAT, v: 1, id: 'p-20260301-0123456789ab', companyId: b.company.id, summary: 's', changes: changes }; }
  function apply(b, p, i, refs) { return C.apply(b, p.changes[i], C.context(p, i, refs)); }
  function fails(p, re) { return p.then(function () { throw new Error('Expected a failure matching ' + re); }, function (e) { if (!re.test(e.message)) throw e; }); }

  test('AI-01 the shared copy opens as the same books, without tax IDs, files or password hashes', function () {
    return book().then(function (b) {
      b.company.logo = 'data:x'; b.company.closingPasswordHash = 'h';
      var before = JSON.stringify(b.contacts), c = JSON.parse(JSON.stringify(C.shareCopy(b))), text = JSON.stringify(c);
      ok(text.indexOf('123456789') < 0 && text.indexOf('12-3456789') < 0 && text.indexOf('data:x') < 0 && !c.data.company.closingPasswordHash, 'private fields are left out');
      eq(c.data.contacts[0].taxId, 'on file, ends 6789'); eq(JSON.stringify(b.contacts), before, 'the real books are untouched');
      eq(OB.backup.checksum(c.data), c.checksum, 'checksum');
      var s = OB.Book.fromData(new OB.MemoryAdapter(), c.data), r = { from: '2026-01-01', to: '2026-12-31' };
      eq(R.pnl(s, r).netIncome[0], R.pnl(b, r).netIncome[0]);
    });
  });
  test('AI-02 a preview shows the entry and changes nothing; approving posts it once', function () {
    return book().then(function (b) {
      var n = b.transactions.length, p = proposal(b, [{ action: 'create_transaction', type: 'expense', date: '2026-03-05', account: 'Checking', lines: [{ account: 'Travel', amount: 12.34 }] }]);
      return C.preview(b, p, {}).then(function (l) {
        ok(l[0].ok, l[0].error); eq(l[0].entries[0].after.lines.length, 2); eq(l[0].entries[0].after.total, 1234); eq(b.transactions.length, n, 'nothing posted');
        return apply(b, p, 0);
      }).then(function (r) { eq(b.transactions.length, n + 1); return apply(b, p, 0).then(function (r2) { eq(r2.ids[0], r.ids[0]); }, function () { }); })
        .then(function () { eq(b.transactions.length, n + 1, 'a second approval does not post twice'); eq(b.checkIntegrity().issues.length, 0); });
    });
  });
  test('AI-03 an entry edited after Claude looked at it is not overwritten', function () {
    return book().then(function (b) {
      var t = b.transactions[0], p = proposal(b, [{ action: 'edit_transaction', transaction: t.id, expect_version: (t.version || 1) + 1, set: { memo: 'x' } }, { action: 'void_transaction', transaction: t.id, expect_version: (t.version || 1) + 1, reason: 'x' }]);
      return fails(apply(b, p, 0), /changed|edited/i).then(function () { return fails(apply(b, p, 1), /changed|edited/i); }).then(function () { eq(b.txById[t.id].status, 'posted'); });
    });
  });
  test('AI-04 unbalanced, unknown or closed-period changes are refused in plain words', function () {
    return book().then(function (b) {
      return b.saveCompany({ closingDate: '2026-01-31' }).then(function () {
        var p = proposal(b, [
          { action: 'create_transaction', type: 'journal', date: '2026-03-05', journal_lines: [{ account: 'Travel', debit: 5 }, { account: 'Checking', credit: 4 }] },
          { action: 'create_transaction', type: 'expense', date: '2026-03-05', account: 'Nowhere Bank', lines: [{ account: 'Travel', amount: 1 }] },
          { action: 'create_transaction', type: 'expense', date: '2026-01-05', account: 'Checking', lines: [{ account: 'Travel', amount: 1 }] },
          { action: 'delete_everything' }]), n = b.transactions.length;
        return C.preview(b, p, {}).then(function (l) {
          [/must equal/, /no account/, /closed through/, /not something Claude can propose/].forEach(function (re, i) { ok(!l[i].ok && re.test(l[i].error), i + ': ' + l[i].error); });
          eq(b.transactions.length, n);
        });
      });
    });
  });
  test('AI-05 later changes can use earlier ones, in the preview and after approval', function () {
    return book().then(function (b) {
      var p = proposal(b, [{ action: 'create_account', name: 'Drone Rental', type: 'expense' }, { action: 'create_transaction', ref: 'bill', type: 'bill', date: '2026-03-05', name: 'Apex Supply', lines: [{ account: 'Drone Rental', amount: 50 }] },
        { action: 'create_transaction', type: 'billPayment', date: '2026-03-06', name: 'Apex Supply', account: 'Checking', amount: 50, apply_to: [{ transaction: 'ref:bill' }] }]), res = {};
      return C.preview(b, p, {}).then(function (l) {
        ok(l.every(function (x) { return x.ok; }), JSON.stringify(l.map(function (x) { return x.error; })));
        return [0, 1, 2].reduce(function (q, i) { return q.then(function () { return apply(b, p, i, C.refs(p, res)); }).then(function (r) { res[i] = { status: 'posted', ids: r.ids }; }); }, Promise.resolve());
      }).then(function () { eq(b.openBalance(b.txById[res[1].ids[0]]), 0, 'the bill is paid'); eq(b.checkIntegrity().issues.length, 0); });
    });
  });
  test('AI-06 a file for another company, or not a proposal, is refused', function () {
    var bad = function (p, id) { try { C.checkProposal(p, id); } catch (e) { return true; } return false; }, good = proposal({ company: { id: 'co_1' } }, [{ action: 'create_class', name: 'x' }]);
    ok(!bad(good, 'co_1')); ok(bad(good, 'co_2')); ok(bad(null)); ok(bad(Object.assign({}, good, { id: '../x' }))); ok(bad(Object.assign({}, good, { changes: [] })));
  });

  if (typeof module === 'undefined' || typeof require === 'undefined') return;
  test('AI-07 MCP server: every report runs, both protocol versions answer, proposals only write a proposal file', function () {
    var fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-mcp-')), p, b, id = 0, buf = '', wait = {};
    function rpc(method, params) { return new Promise(function (res) { wait[++id] = res; p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: id, method: method, params: params }) + '\n'); }); }
    function call(name, args) { return rpc('tools/call', { name: name, arguments: args || {} }).then(function (m) { return { text: m.result.content[0].text, error: m.result.isError }; }); }
    return OB.Book.create(new OB.MemoryAdapter(), OB.demo.companyOptions()).then(function (x) { b = x; return OB.demo.populate(b, { today: '2026-12-11' }); }).then(function () { return C.sealCopy(b); }).then(function (text) {
      fs.mkdirSync(path.join(dir, 'books')); fs.writeFileSync(path.join(dir, 'books', b.company.id + '.json'), text);
      p = cp.spawn(process.execPath, [path.join(__dirname, '..', 'tools', 'claude-mcp', 'server', 'index.js')], { env: Object.assign({}, process.env, { VAULTBOOK_FOLDER: dir }), stdio: ['pipe', 'pipe', 'inherit'] });
      p.stdout.setEncoding('utf8').on('data', function (d) { buf += d; for (var i; (i = buf.indexOf('\n')) >= 0;) { var m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); wait[m.id](m); } });
      return rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    }).then(function (m) {
      eq(m.result.protocolVersion, '2025-11-25'); eq(m.result.serverInfo.version, OB.schema.APP_VERSION);
      return rpc('server/discover', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } });
    }).then(function (m) {
      eq(m.result.supportedVersions[0], '2026-07-28');
      return rpc('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '1999-01-01' } });
    }).then(function (m) { eq(m.error.code, -32022); return call('list_reports'); }).then(function (r) {
      var ids = r.text.match(/\[\w+, /g).map(function (s) { return s.slice(1, -2); });
      ok(ids.length > 100, ids.length + ' reports');
      return ids.reduce(function (q, k) { return q.then(function () { return call('run_report', { report: k, limit: 1000 }); }).then(function (x) { ok(!x.error && !/undefined|NaN|\[object/.test(x.text), k + ': ' + x.text.slice(0, 200)); }); }, Promise.resolve());
    }).then(function () { return call('run_report', { report: 'Profit & Loss Statement', from: '2026-01-01', to: '2026-11-30' }); }).then(function (r) {
      ok(r.text.indexOf('Net Income | ' + U.fmt(R.pnl(b, { from: '2026-01-01', to: '2026-11-30' }).netIncome[0])) > 0, 'net income equals the engine');
      return call('run_report', { report: 'Balance Sheet', as_off: '2026-01-31' });
    }).then(function (r) { ok(r.error && /not used here/.test(r.text), 'a misspelled option is an error, not a wrong report'); return call('save_reports_to_excel', { file_name: '../../evil', reports: [{ report: 'Trial Balance' }] }); })
      .then(function (r) { ok(!r.error, r.text); eq(fs.readdirSync(path.join(dir, 'reports')).length, 1, 'the workbook stays in reports'); return call('propose_changes', { summary: 'x', changes: [{ action: 'create_class', name: 'A' }, { action: 'create_class' }] }); })
      .then(function (r) { ok(r.error && !fs.existsSync(path.join(dir, 'proposals')), 'one bad change: nothing saved'); return call('propose_changes', { summary: 'x', changes: [{ action: 'create_class', name: 'A' }] }); })
      .then(function (r) {
        ok(!r.error, r.text); var f = fs.readdirSync(path.join(dir, 'proposals')); eq(f.length, 1);
        ok(!fs.existsSync(path.join(dir, 'results')), 'the server never writes results'); eq(OB.backup.checksum(JSON.parse(fs.readFileSync(path.join(dir, 'books', b.company.id + '.json'), 'utf8')).data), C.shareCopy(b).checksum, 'the shared copy is untouched');
        return call('withdraw_proposal', { id: f[0].slice(0, -5) });
      }).then(function (r) { ok(!r.error, r.text); eq(fs.readdirSync(path.join(dir, 'proposals')).length, 0); })
      .finally(function () { if (p) p.stdin.end(); fs.rmSync(dir, { recursive: true, force: true }); });
  });
})(typeof window !== 'undefined' ? window : globalThis);
