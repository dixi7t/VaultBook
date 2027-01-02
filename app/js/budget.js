/* VaultBook — budget entry helpers (1.93.0): split one amount over months, copy a month forward, change by %, read and
 * write budget CSV files. Pure functions, no screen code. Money is integer cents; a row is 12 amounts in fiscal order. */
(function (root) {
  'use strict';
  var OB = root.OB = root.OB || {}, U = OB.util, S = OB.schema;
  var B = OB.budget = {};
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var ones = function (n) { return new Array(n).fill(1); };
  B.range = function (a, z) { var r = []; for (var i = a; i <= z; i++) r.push(i); return r; };
  B.SECTIONS = [['income', 'Income'], ['cogs', 'Cost of Goods Sold'], ['expense', 'Expenses'], ['oi', 'Other Income'], ['oe', 'Other Expenses']];

  /** Split cents over weights; the parts always add back to the total exactly. */
  B.allocate = function (total, weights) {
    var w = U.sum(weights), cum = 0, done = 0;
    return weights.map(function (x) { if (!w) return 0; cum += x; var v = Math.round(total * cum / w) - done; done += v; return v; });
  };
  B.newSplit = function () { return { type: '12', q: [25, 25, 25, 25], m: [8, 8, 8, 8, 8, 8, 8, 8, 9, 9, 9, 9] }; };
  B.splitTotal = function (s) { return s.type === '12' ? 100 : Math.round(U.sum(s[s.type]) * 1e4) / 1e4; };
  B.splitOk = function (s) { return s.type === '12' || (B.splitTotal(s) === 100 && s[s.type].every(function (x) { return x >= 0; })); };
  /** Month weights of a full-year amount: evenly ('12'), by quarter % ('q', each quarter evenly over its months) or by month % ('m'). */
  B.weights = function (s) { return s.type === 'm' ? s.m : s.type === 'q' ? B.range(0, 11).map(function (k) { return s.q[Math.floor(k / 3)] / 3; }) : ones(12); };
  /** A copy of the row with one amount put over some months; the other months are not touched. */
  B.spread = function (row, months, cents, split) {
    var out = (row || new Array(12).fill(0)).slice();
    B.allocate(cents, months.length === 12 && split ? B.weights(split) : ones(months.length)).forEach(function (v, i) { out[months[i]] = v; });
    return out;
  };
  B.change = function (cents, pct, whole) { var v = cents * (1 + pct / 100); return whole ? Math.round(v / 100) * 100 : Math.round(v); };
  /** Copy month `from` to every month after it, through `to`; pct applies once, or again each month (compound). */
  B.copyForward = function (row, from, to, o) {
    o = o || {}; var out = row.slice();
    for (var k = from + 1; k <= to; k++) out[k] = o.pct ? B.change(row[from] * (o.compound ? Math.pow(1 + o.pct / 100, k - from - 1) : 1), o.pct, o.whole) : row[from];
    return out;
  };

  var monthNo = function (fyStart, k) { return (+fyStart.slice(5, 7) - 1 + k) % 12; };
  B.accounts = function (book, amounts) { return book.sortedAccounts(function (a) { return S.isPL(a.type) && (a.active || (amounts && amounts[a.id])); }); };
  /** Rows of the CSV template (amounts omitted) or of a budget export. */
  B.csvRows = function (book, fyStart, amounts) {
    var rows = [['Account No.', 'Account', 'Section'].concat(B.range(0, 11).map(function (k) { return MON[monthNo(fyStart, k)]; }))], accs = B.accounts(book, amounts);
    B.SECTIONS.forEach(function (s) { accs.forEach(function (a) {
      if (a.type === s[0]) rows.push([a.number || '', book.accountFullName(a), s[1]].concat(B.range(0, 11).map(function (k) { return amounts ? U.fmtPlain((amounts[a.id] || [])[k] || 0) : ''; })));
    }); });
    return rows;
  };
  /**
   * Read a budget CSV: columns Jan to Dec, or Q1 to Q4, or one named Annual. A blank cell leaves the budget as it is.
   * Returns { rows: [{ id, label, cells: [{ months, cents }] }], kind, unknown: [names], errors: [text] }.
   */
  B.readCsv = function (text, book, fyStart) {
    var out = { rows: [], kind: '', unknown: [], errors: [] };
    var norm = function (s) { return String(s === undefined ? '' : s).trim().toLowerCase().replace(/\s+/g, ' '); };
    var head1 = String(text).split(/\r?\n/).find(function (l) { return /account/i.test(l); }) || '';
    var rows = U.parseCSV(head1.indexOf('\t') >= 0 ? String(text).split(/\r?\n/).map(function (l) { return U.toCSV([l.split('\t').map(function (x) { return x.replace(/^"(.*)"$/, '$1'); })]); }).join('\n') : String(text));
    var h = rows.findIndex(function (r) { return r.some(function (x) { return norm(x) === 'account' || norm(x) === 'account name'; }); });
    if (h < 0) { out.errors.push('No heading row with "Account" was found. Use the template.'); return out; }
    var head = rows[h].map(norm), col = function (re) { return head.findIndex(function (x) { return re.test(x); }); }, cols = [];
    var cNo = col(/^account (no\.?|number|#)$/), cName = col(/^account( name)?$/);
    var look = function (kind, list) { if (cols.length) return; cols = list.map(function (x) { return { i: col(x[0]), months: x[1], label: x[2] }; }).filter(function (x) { return x.i >= 0; }); if (cols.length) out.kind = kind; };
    look('month', B.range(0, 11).map(function (k) { var m = monthNo(fyStart, k); return [new RegExp('^(' + MON[m] + '|' + FULL[m] + ')( \\d{4})?$', 'i'), [k], MON[m]]; }));
    look('quarter', B.range(0, 3).map(function (q) { return [new RegExp('^q' + (q + 1) + '( \\d{4})?$'), B.range(q * 3, q * 3 + 2), 'Q' + (q + 1)]; }));
    look('year', [[/^(annual|year|full year|year total)$/, B.range(0, 11), 'Annual']]);
    if (!cols.length) { out.errors.push('No amount columns were found. Use Jan to Dec, or Q1 to Q4, or one column named Annual.'); return out; }
    var accs = book.accounts.filter(function (a) { return S.isPL(a.type); }), seen = {};
    rows.slice(h + 1).forEach(function (r) {
      var no = cNo >= 0 ? norm(r[cNo]) : '', name = norm(r[cName]), shown = ((cNo >= 0 && r[cNo] ? String(r[cNo]).trim() + ' ' : '') + String(r[cName] || '').trim()).trim();
      if (!no && !name) return;
      var hit = accs.filter(function (a) { return no ? norm(a.number) === no : norm(book.accountFullName(a)) === name; });
      if (!hit.length && name) hit = accs.filter(function (a) { return norm(book.accountFullName(a)) === name || norm(a.name) === name; });
      if (!hit.length) { if (no || !/^(total\b|gross profit$|net )/.test(name)) out.unknown.push(shown); return; }
      if (hit.length > 1) { out.errors.push(shown + ' matches more than one account. Use the full name or the account number.'); return; }
      var a = hit[0], cells = [];
      if (seen[a.id]) { out.errors.push(shown + ' is in the file twice.'); return; }
      seen[a.id] = 1;
      cols.forEach(function (c) {
        var t = String(r[c.i] === undefined ? '' : r[c.i]).trim(); if (!t) return;
        try { cells.push({ months: c.months, cents: U.toCents(t) }); } catch (e) { out.errors.push(shown + ', ' + c.label + ': "' + t + '" is not an amount.'); }
      });
      if (cells.length) out.rows.push({ id: a.id, label: book.accountFullName(a), cells: cells });
    });
    return out;
  };
})(typeof window !== 'undefined' ? window : globalThis);
