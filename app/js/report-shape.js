/* VaultBook — report shaping: "Total by", "Sort by" and row filters over a report's own rows (1.76.0).
 * Presentation only: it reorders, regroups and re-totals the rows a report already shows. It never reads or writes the
 * ledger, so every figure still comes from the report's own calculation (R.entries / R.statement / R.generalLedger).
 *
 * A grid is plain data (built from the screen table by ui-customize.js, or by hand in the Node tests):
 *   cols: [{ label, kind: 'text' | 'money' | 'qty' | 'none' }]          'none' = a number that must not be added (%, days, rate)
 *   rows: [{ t: 'data', cells: [text], v: [number|null] (cents for money), dims: { date, account, name, … } }
 *          { t: 'head', label, dims: { account } }   a section heading (account, customer …)
 *          { t: 'open', v: [...] }                    a beginning balance line
 *          { t: 'total' }]                           a subtotal or grand total the report printed
 * shape(grid, opt) → null (nothing to change) or { mode: 'sort' | 'group', run, rows: [out rows] }:
 *   { t: 'data', i (index into grid.rows), set: { col: value } }   a report row, with a recomputed running balance
 *   { t: 'head', label, depth }  { t: 'open', label, v }  { t: 'total', label, v, grand }  { t: 'keep', i }  (sort mode)
 * Pure functions, no DOM: loaded by the app and by the Node tests.
 */
(function (root) {
  'use strict';
  var OB = root.OB = root.OB || {};
  var X = OB.reportShape = {};

  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  /** Total by choices, in menu order. 'period' choices need a date on the rows; the others a dimension value. */
  X.TOTAL_BY = [
    ['', 'Default', 'base'], ['total', 'Total only', 'base'],
    ['day', 'Day', 'period'], ['week', 'Week', 'period'], ['week2', 'Two week', 'period'], ['week4', 'Four week', 'period'],
    ['half', 'Half month', 'period'], ['month', 'Month', 'period'], ['quarter', 'Quarter', 'period'], ['year', 'Year', 'period'],
    ['account', 'Account list', 'dim'], ['acctype', 'Account type', 'dim'], ['customer', 'Customer', 'dim'], ['custtype', 'Customer type', 'dim'],
    ['job', 'Customer:Job', 'dim'], ['vendor', 'Vendor', 'dim'], ['vendtype', 'Vendor type', 'dim'], ['payee', 'Payee', 'dim'],
    ['class', 'Class', 'dim'], ['ttype', 'Transaction type', 'dim'], ['terms', 'Terms', 'dim'], ['taxline', 'Tax line', 'dim'], ['status', 'Status', 'dim']
  ];
  X.label = function (id) { var x = X.TOTAL_BY.filter(function (t) { return t[0] === id; })[0]; return x ? x[1] : id; };

  /* ---------- numbers ---------- */
  /** Screen text → cents (or a plain number for quantities). Accepts $, commas, (x), -x, x-. Returns null for anything else
   *  (text, percentages, "1.2K" rounded thousands: those must never be added up). */
  X.parse = function (s) {
    if (s === null || s === undefined) return null;
    s = String(s).replace(/[\s $]/g, '').replace(/,/g, '');
    if (!s || s === '–' || s === '-' || s === '—') return null;
    var neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    if (/-$/.test(s)) { neg = !neg; s = s.slice(0, -1); }
    if (/^[-−]/.test(s)) { neg = !neg; s = s.slice(1); }
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    var v = Math.round(parseFloat(s) * 100);
    return neg ? -v : v;
  };
  /** Column kind from its header and its cells. */
  X.colKind = function (label, texts) {
    var L = String(label || '').toLowerCase(), filled = texts.filter(function (t) { return String(t || '').trim() !== ''; });
    if (!filled.length) return /debit|credit|amount|balance|total/.test(L) ? 'money' : 'text';
    var nums = filled.filter(function (t) { return X.parse(t) !== null; });
    if (nums.length < filled.length * 0.6) return 'text';
    if (/%|percent|days|day\b|rate|avg|average|price|ratio|age\b|no\.|num\b|number|#|year|terms|margin/.test(L)) return 'none';
    if (/qty|quantity|count|lines|units|on hand|reorder/.test(L)) return 'qty';
    if (filled.some(function (t) { return /\d\.\d\d\)?-?$/.test(String(t).trim()); })) return 'money';
    return 'none';
  };

  /* ---------- periods ---------- */
  var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
  var ymd = function (y, m, d) { return y + '-' + p2(m) + '-' + p2(d); };
  var dnum = function (s) { return Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5; };
  var fromNum = function (n) { var d = new Date(n * 864e5); return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()); };
  var short = function (s) { return MON[+s.slice(5, 7) - 1] + ' ' + (+s.slice(8, 10)); };
  var span = function (a, b) { return a.slice(0, 4) === b.slice(0, 4) ? short(a) + ' – ' + short(b) + ', ' + a.slice(0, 4) : short(a) + ', ' + a.slice(0, 4) + ' – ' + short(b) + ', ' + b.slice(0, 4); };
  /**
   * The period a date falls in: { key (sorts in date order), label }.
   * Weeks run Sunday to Saturday. Two and four week periods are counted from the Sunday on or before the report's
   * start date (opt.from). Quarters and years follow the fiscal year (opt.fyMonth, 1 = January).
   */
  X.period = function (date, by, opt) {
    opt = opt || {};
    if (!/^\d{4}-\d{2}-\d{2}/.test(date || '')) return { key: '~', label: 'No date' };
    var y = +date.slice(0, 4), m = +date.slice(5, 7), d = +date.slice(8, 10), n = dnum(date), fm = +opt.fyMonth || 1;
    if (by === 'day') return { key: date, label: MON[m - 1] + ' ' + d + ', ' + y };
    if (by === 'week' || by === 'week2' || by === 'week4') {
      var len = by === 'week' ? 7 : by === 'week2' ? 14 : 28;
      var dow = function (k) { return (new Date(k * 864e5).getUTCDay()); };
      var anchor = /^\d{4}-\d{2}-\d{2}$/.test(opt.from || '') ? dnum(opt.from) : n;
      anchor -= dow(anchor);
      var s = anchor + Math.floor((n - anchor) / len) * len;
      var a = fromNum(s), b = fromNum(s + len - 1);
      return { key: a, label: span(a, b) };
    }
    if (by === 'half') { var first = d <= 15; var last = new Date(Date.UTC(y, m, 0)).getUTCDate(); return { key: ymd(y, m, first ? 1 : 16), label: span(ymd(y, m, first ? 1 : 16), ymd(y, m, first ? 15 : last)) }; }
    if (by === 'month') return { key: ymd(y, m, 1), label: MONTH[m - 1] + ' ' + y };
    // fiscal quarter / year
    var off = (m - fm + 12) % 12, fy = m >= fm ? y : y - 1;           // months since the fiscal year began
    if (by === 'quarter') {
      var qs = off - off % 3, sm = (fm - 1 + qs) % 12 + 1, sy = fy + Math.floor((fm - 1 + qs) / 12);
      var em = (sm + 1) % 12 + 1, ey = sy + (sm + 2 > 12 ? 1 : 0);
      return { key: ymd(sy, sm, 1), label: 'Q' + (qs / 3 + 1) + ' ' + (fm === 1 ? sy : 'FY ' + fy + '–' + String(fy + 1).slice(2)) + ' (' + MON[sm - 1] + ' – ' + MON[em - 1] + (sy !== ey ? ' ' + ey : '') + ')' };
    }
    if (by === 'year') return { key: ymd(fy, fm, 1), label: fm === 1 ? String(fy) : 'FY ' + fy + '–' + String(fy + 1).slice(2) };
    return { key: date, label: date };
  };

  /* ---------- running balance ---------- */
  /**
   * Find a running-balance column: a "Balance" money column that, row after row, moves by the row's own amount
   * (Amount, or Debit − Credit, either sign). Returns its index or -1. When found, each data row gets .delta (its
   * movement) and each run of rows the balance it started from, so a new order or grouping can re-run the balance.
   */
  X.findRun = function (grid) {
    var cols = grid.cols, bi = -1, amt = -1, deb = -1, cre = -1, others = [];
    cols.forEach(function (c, i) {
      var L = c.label.toLowerCase();
      if (c.kind !== 'money') return;
      if (bi < 0 && /^(running |ending |open )?balance$/.test(L)) { bi = i; return; }
      others.push(i);
      if (deb < 0 && /^(debit|deposit)/.test(L)) deb = i;
      else if (cre < 0 && /^(credit|payment|charge)/.test(L)) cre = i;
      else if (amt < 0 && /amount|^total$|^net$/.test(L)) amt = i;
    });
    if (bi < 0) return -1;
    if (amt < 0 && (deb < 0 || cre < 0)) {   // no telling labels: one other amount is the movement, two are in and out
      if (others.length === 1) amt = others[0];
      else if (others.length === 2) { deb = others[0]; cre = others[1]; }
      else return -1;
    }
    var mvOf = function (r) { return amt >= 0 ? (r.v[amt] || 0) : (r.v[deb] || 0) - (r.v[cre] || 0); };
    // runs: rows between headings / subtotals, each with the opening line before it (if any)
    var runs = [], cur = null;
    grid.rows.forEach(function (r) {
      if (r.t === 'open') { cur = { open: r.v[bi] || 0, rows: [] }; runs.push(cur); return; }
      if (r.t !== 'data') { cur = null; return; }
      if (!cur) { cur = { open: null, rows: [] }; runs.push(cur); }
      cur.rows.push(r);
    });
    var score = function (rev) {
      var tried = 0, hit = 0, up = 0, down = 0;
      runs.forEach(function (run) {
        var list = rev ? run.rows.slice().reverse() : run.rows, prev = rev ? null : run.open;
        run.up = run.down = 0;
        list.forEach(function (r) {
          var bal = r.v[bi], mv = mvOf(r);
          if (bal === null || bal === undefined) return;
          if (prev !== null && prev !== undefined) { var d = bal - prev; tried++; if (d === mv && mv) { hit++; run.up++; } else if (d === -mv && mv) { hit++; run.down++; } else if (!mv && !d) hit++; }
          prev = bal;
        });
        up += run.up; down += run.down;
      });
      return { tried: tried, hit: hit, sign: down > up ? -1 : 1 };
    };
    var good = function (x) { return x.tried && x.hit >= x.tried * 0.8; };
    var fw = score(false), useRev = false, sc = fw;
    if (!good(fw)) { var rv = score(true); if (good(rv)) { useRev = true; sc = rv; } else if (fw.tried || !runs.some(function (x) { return x.open !== null; })) return -1; else sc = score(false); }
    // each row's movement (with its own run's sign: debit-normal and credit-normal accounts differ) and its run's start
    var signs = {};
    runs.forEach(function (run) {
      var sg = run.up > run.down ? 1 : run.down > run.up ? -1 : sc.sign;
      signs[sg] = 1;
      run.rows.forEach(function (r) { r.delta = sg * mvOf(r); });
      var first = useRev ? run.rows[run.rows.length - 1] : run.rows[0];
      var start = run.open !== null && run.open !== undefined ? run.open : first && first.v[bi] !== null && first.v[bi] !== undefined ? first.v[bi] - first.delta : 0;
      run.rows.forEach(function (r) { r.from = start; });
    });
    grid.mixedRun = Object.keys(signs).length > 1;
    return bi;
  };

  /* ---------- filters ---------- */
  /** f: [col label, op, value]; op: has (contains), eq, ne, ge, le, blank, any (not blank). */
  X.match = function (grid, r, f) {
    var ci = -1; grid.cols.forEach(function (c, i) { if (ci < 0 && c.label === f[0]) ci = i; });
    if (ci < 0) return true;   // the column is not on this report: the filter does not apply
    var text = String(r.cells[ci] || '').trim(), op = f[1], want = String(f[2] === undefined ? '' : f[2]).trim();
    if (op === 'blank') return text === '';
    if (op === 'any') return text !== '';
    var num = grid.cols[ci].kind !== 'text' ? r.v[ci] : null, wn = X.parse(want);
    if ((op === 'ge' || op === 'le' || op === 'eq' || op === 'ne') && num !== null && num !== undefined && wn !== null) {
      return op === 'ge' ? num >= wn : op === 'le' ? num <= wn : op === 'eq' ? num === wn : num !== wn;   // both ×100, as parse keeps them
    }
    var t = text.toLowerCase(), w = want.toLowerCase();
    if (op === 'eq') return t === w;
    if (op === 'ne') return t !== w;
    if (op === 'ge') return t >= w;
    if (op === 'le') return t <= w;
    return t.indexOf(w) >= 0;
  };

  /* ---------- sort ---------- */
  function cmpRows(grid, ci, desc, dateCol) {
    var kind = ci >= 0 ? grid.cols[ci].kind : 'text', d = desc ? -1 : 1;
    var isDate = ci >= 0 && ci === dateCol;
    return function (a, b) {
      var x, y;
      if (isDate) { x = a.dims.date || ''; y = b.dims.date || ''; }
      else if (kind !== 'text') { x = a.v[ci]; y = b.v[ci]; x = x === null || x === undefined ? -Infinity : x; y = y === null || y === undefined ? -Infinity : y; }
      else { x = String(a.cells[ci] || '').toLowerCase(); y = String(b.cells[ci] || '').toLowerCase(); }
      if (x < y) return -d; if (x > y) return d;
      return a.order - b.order;   // stable: the report's own order breaks ties
    };
  }

  /* ---------- totals ---------- */
  function sums(grid, rows, run, start) {
    var v = grid.cols.map(function (c, i) {
      if (i === run) return null;
      if (c.kind !== 'money' && c.kind !== 'qty') return null;
      var any = false, t = 0;
      rows.forEach(function (r) { var x = r.v[i]; if (x !== null && x !== undefined) { any = true; t += x; } });
      return any || c.kind === 'money' ? t : null;
    });
    if (run >= 0) v[run] = (start || 0) + rows.reduce(function (t, r) { return t + (r.delta || 0); }, 0);
    return v;
  }

  /**
   * opt: { by: '' | 'total' | TOTAL_BY id, sort: column label ('' = the report's order), desc, filters: [[label, op, value]],
   *        from (report start, for weeks), fyMonth, keepEmpty }
   */
  X.shape = function (grid, opt) {
    opt = opt || {};
    var by = opt.by || '', filters = (opt.filters || []).filter(function (f) { return f && f[0]; });
    var ci = -1; if (opt.sort) grid.cols.forEach(function (c, i) { if (ci < 0 && c.label === opt.sort) ci = i; });
    var desc = !!opt.desc;
    if (!by && ci < 0 && !filters.length && !desc) return null;
    grid.rows.forEach(function (r, i) { r.order = i; r.dims = r.dims || {}; });
    var run = X.findRun(grid);
    var stale = run >= 0 ? [] : grid.cols.map(function (c, i) { return /balance/i.test(c.label) && c.kind === 'money' && grid.cols.some(function (d) { return /^date$/i.test(d.label); }) ? i : -1; }).filter(function (i) { return i >= 0; });
    if (stale.length) stale.forEach(function (i) { grid.cols[i].kind = 'none'; });
    if (run >= 0 && grid.mixedRun && by && by !== '') { grid.cols[run].kind = 'none'; stale.push(run); run = -1; }
    var dateCol = -1; grid.cols.forEach(function (c, i) { if (dateCol < 0 && /^date$/i.test(c.label)) dateCol = i; });
    var cmp = ci >= 0 ? cmpRows(grid, ci, desc, dateCol) : desc ? function (a, b) { return b.order - a.order; } : function (a, b) { return a.order - b.order; };
    var out = [];
    var emitRows = function (rows, start) {
      var bal = start || 0;
      rows.forEach(function (r) {
        var set = {};
        if (run >= 0) { bal += r.delta || 0; set[run] = bal; }
        stale.forEach(function (k) { set[k] = null; });
        out.push({ t: 'data', i: r.order, set: set });
      });
    };

    // 1. Sort only: keep the report's own sections, headings and subtotals; sort the rows inside each run.
    if (!by && !filters.length) {
      var buf = [];
      var flush = function () {
        if (!buf.length) return;
        var start = run >= 0 ? buf[0].from : 0;
        emitRows(buf.slice().sort(cmp), start);
        buf = [];
      };
      grid.rows.forEach(function (r, i) { if (r.t === 'data') buf.push(r); else { flush(); out.push({ t: 'keep', i: i }); } });
      flush();
      return { mode: 'sort', run: run, stale: stale, rows: out };
    }

    // 2. Regroup. Rows the filters drop are left out of every total.
    var data = grid.rows.filter(function (r) { return r.t === 'data' && filters.every(function (f) { return X.match(grid, r, f); }); });
    var groups = [], byKey = {};
    var keyOf = function (r) {
      if (by === 'total') return { key: '', label: '' };
      if (by === '') return { key: (r.sec || '') + '\u0000' + (run >= 0 ? r.from : ''), label: r.sec || '', start: run >= 0 ? r.from : undefined };
      var per = X.TOTAL_BY.filter(function (t) { return t[0] === by; })[0];
      if (per && per[2] === 'period') return X.period(r.dims.date, by, opt);
      var val = r.dims[by];
      return val ? { key: String(val).toLowerCase(), label: String(val) } : { key: '￿', label: 'No ' + X.label(by).toLowerCase() };
    };
    data.forEach(function (r) {
      var k = keyOf(r), g = byKey[k.key];
      if (!g) { g = byKey[k.key] = { key: k.key, label: k.label, rows: [], first: r.order, start: k.start }; groups.push(g); }
      g.rows.push(r);
    });
    var per2 = X.TOTAL_BY.filter(function (t) { return t[0] === by; })[0];
    if (by && by !== 'total') groups.sort(function (a, b) { return a.key < b.key ? -1 : a.key > b.key ? 1 : 0; });
    if (per2 && per2[2] === 'period' && desc && ci < 0) groups.reverse();
    var all = [], grandStart = 0;
    groups.forEach(function (g) {
      var rows = g.rows.slice().sort(cmp), start = run >= 0 && by === '' ? (g.start || 0) : 0;
      if (by !== 'total') out.push({ t: 'head', label: g.label || 'Other', depth: 0 });
      if (by === '' && run >= 0 && g.start) out.push({ t: 'open', label: 'Beginning balance', v: grid.cols.map(function (c, i) { return i === run ? g.start : null; }) });
      emitRows(rows, start);
      if (by !== 'total') out.push({ t: 'total', label: 'Total ' + (g.label || 'Other'), v: sums(grid, rows, run, start) });
      grandStart += start;
      all = all.concat(rows);
    });
    out.push({ t: 'total', grand: true, label: 'TOTAL', v: sums(grid, all, run, grandStart) });
    return { mode: 'group', run: run, stale: stale, rows: out, count: data.length };
  };

  /** Which Total by choices make sense for a grid: base choices, periods when rows carry dates, dimensions present. */
  X.choices = function (grid) {
    var data = grid.rows.filter(function (r) { return r.t === 'data'; });
    var has = function (k) { return data.some(function (r) { return r.dims && r.dims[k]; }); };
    return X.TOTAL_BY.filter(function (t) { return t[2] === 'base' || (t[2] === 'period' ? has('date') : has(t[0])); });
  };
})(typeof window !== 'undefined' ? window : global);
