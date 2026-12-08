/*
 * Billing → QuickBooks Desktop invoices — core engine (no DOM).
 * Column detection, client-name matching, invoice building, validation and IIF writing.
 * Loaded by the HTML tool (window.BIIF) and by the Node tests (module.exports).
 */
(function (root) {
  'use strict';
  var B = {};

  /* ---------------- text helpers ---------------- */
  var CP1252 = { 0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F };
  var CP1252_REV = {}; Object.keys(CP1252).forEach(function (k) { CP1252_REV[CP1252[k]] = +k; });
  /** Text QuickBooks can hold in an IIF field: no tabs, line breaks or double quotes; plain dashes and quotes; single spaces. */
  B.clean = function (s) {
    if (s === null || s === undefined) return '';
    return String(s).replace(/[   ]/g, ' ').replace(/[‘’]/g, "'").replace(/[“”"]/g, "'")
      .replace(/[–—−]/g, '-').replace(/[\t\r\n]+/g, ' ').replace(/ {2,}/g, ' ').trim();
  };
  /** Clean a header cell: non-breaking spaces and line breaks become single spaces. */
  B.cleanHeader = function (s) { return B.clean(s); };
  /** Windows-1252 bytes (QuickBooks Desktop reads .iif as ANSI); characters it cannot hold become "?". */
  B.toAnsi = function (text) {
    var out = new Uint8Array(text.length), n = 0;
    for (var i = 0; i < text.length; i++) {
      var c = text.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF) { out[n++] = 63; i++; continue; }
      out[n++] = (c < 128 || (c >= 160 && c < 256)) ? c : (CP1252[c] || 63);
    }
    return out.subarray(0, n);
  };
  /** Decode Windows-1252 bytes (an exported .iif) to a string. */
  B.fromAnsi = function (bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) { var b = bytes[i]; s += String.fromCharCode(b >= 0x80 && b < 0xA0 && CP1252_REV[b] ? CP1252_REV[b] : b); }
    return s;
  };

  /* ---------------- numbers and dates ---------------- */
  /** "$1,250.00" → 125000 cents; "(250)" → -25000; '' → null; not a number → NaN. */
  B.parseMoney = function (v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return isFinite(v) ? Math.round(v * 100) : NaN;
    var s = String(v).replace(/[ \s]/g, '');
    if (!s) return null;
    var neg = /^\(.*\)$/.test(s) || /^-/.test(s) || /-$/.test(s);
    s = s.replace(/[()$,\-]/g, '').replace(/^USD/i, '');
    if (!/^\d*\.?\d+$/.test(s)) return NaN;
    var c = Math.round(parseFloat(s) * 100);
    return neg ? -c : c;
  };
  B.money = function (c) { return (c / 100).toFixed(2); };
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  var iso = function (y, m, d) {
    if (y < 100) y += 2000;
    var dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return y + '-' + pad(m) + '-' + pad(d);
  };
  var MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
  /** Returns 'YYYY-MM-DD', '' for empty, or null when the value is not a date. US order (M/D/Y) for slashes. */
  B.parseDate = function (v) {
    if (v === null || v === undefined || v === '') return '';
    if (v instanceof Date) { if (isNaN(v)) return null; return iso(v.getFullYear(), v.getMonth() + 1, v.getDate()); }
    if (typeof v === 'number') {   // Excel serial date
      if (v < 20000 || v > 80000) return null;
      var d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
      return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    }
    var s = B.clean(v), m;
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/.exec(s))) return iso(+m[1], +m[2], +m[3]);
    if ((m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2}|\d{4})(?:\s.*)?$/.exec(s))) return iso(+m[3], +m[1], +m[2]);
    if ((m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(s)) && MONTHS[m[1].slice(0, 4).toLowerCase()] !== undefined) return iso(+m[3], MONTHS[m[1].slice(0, 4).toLowerCase()], +m[2]);
    if ((m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(s)) && MONTHS[m[1].slice(0, 3).toLowerCase()]) return iso(+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2]);
    if ((m = /^(\d{1,2})[\s\-]([A-Za-z]{3,9})[\s\-,]+(\d{4})$/.exec(s)) && MONTHS[m[2].slice(0, 3).toLowerCase()]) return iso(+m[3], MONTHS[m[2].slice(0, 3).toLowerCase()], +m[1]);
    return null;
  };
  /** 'YYYY-MM-DD' → 'M/D/YYYY' (QuickBooks Desktop IIF). */
  B.qbDate = function (d) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); return m ? (+m[2]) + '/' + (+m[3]) + '/' + m[1] : ''; };
  B.addDays = function (d, n) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d); if (!m) return ''; var t = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]) + n * 86400000); return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate()); };

  /* ---------------- return types ---------------- */
  B.RETURN_TYPES = [
    { key: 'Personal', label: 'Personal (1040)', re: /\b1040|individual|personal|\bindiv\b|\bind\b/i, item: /personal|individual|1040/i, cls: /personal|individual|1040/i },
    { key: 'Corporate', label: 'Corporate (1120 / 1120S)', re: /1120|s[\s\-]?corp|c[\s\-]?corp|corporat|\bcorp\b/i, item: /corporat|1120/i, cls: /corporat|1120/i },
    { key: 'Partnership', label: 'Partnership (1065)', re: /1065|partnership|\bptr\b|\bptnr/i, item: /partnership|1065/i, cls: /partnership|1065/i },
    { key: 'Trust', label: 'Trust / Estate (1041)', re: /1041|\btrust|fiduciar|estate income/i, item: /trust|1041/i, cls: /trust|estate|1041/i },
    { key: 'Non Profit', label: 'Non Profit (990)', re: /\b990|non[\s\-]?profit|exempt/i, item: /non ?profit|990/i, cls: /non ?profit|990/i },
    { key: 'Gift Tax', label: 'Gift Tax (709)', re: /\b709\b|gift/i, item: /gift|709/i, cls: /gift|709/i },
    { key: 'Amended', label: 'Amended return', re: /amend|1040[\s\-]?x\b|\bx$/i, item: /amend/i, cls: /amend/i }
  ];
  /** Text (cell, sheet name, file name) → canonical return-type key, or '' when not recognized. Amended wins over its form. */
  B.returnType = function (s) {
    s = B.clean(s); if (!s) return '';
    if (/amend|1040[\s\-]?x\b/i.test(s)) return 'Amended';
    for (var i = 0; i < B.RETURN_TYPES.length - 1; i++) if (B.RETURN_TYPES[i].re.test(s)) return B.RETURN_TYPES[i].key;
    return '';
  };
  /** Best default item and class names for a return type, from the loaded lists. */
  B.defaultMapping = function (typeKey, itemNames, classNames) {
    var t = B.RETURN_TYPES.filter(function (x) { return x.key === typeKey; })[0];
    var pick = function (names, re) {
      if (!names || !names.length) return '';
      var exact = names.filter(function (n) { return n.toLowerCase() === typeKey.toLowerCase(); })[0];
      if (exact) return exact;
      return t ? (names.filter(function (n) { return re.test(n); })[0] || '') : '';
    };
    return { item: pick(itemNames, t ? t.item : /$^/), cls: pick(classNames, t ? t.cls : /$^/) };
  };

  /* ---------------- column detection ---------------- */
  // role → header patterns (tested on the cleaned, lower-case header). Order matters: first role that matches wins.
  B.ROLES = [
    { key: 'check', label: 'Row check (ignore)', re: /^row check|^check$/ },
    { key: 'docnum', label: 'Invoice #', re: /^docnum$|invoice\s*(#|no\b|num|number)|^inv\.?\s*(#|no|num)|^invoice$|^ref(erence)?\s*(#|no)?$|^doc(ument)?\s*(#|no)/ },
    { key: 'first', label: 'First name', re: /^first(\s*name)?$|^fname$|^given name$/ },
    { key: 'last', label: 'Last name', re: /^last(\s*name)?$|^lname$|^surname$|^family name$/ },
    { key: 'duedate', label: 'Due date', re: /^due\s*date$|^duedate$/ },
    { key: 'shipdate', label: 'Ship date', re: /^ship\s*date$|^shipdate$/ },
    { key: 'servicedate', label: 'Service date', re: /^service\s*date$|^servicedate$/ },
    { key: 'date', label: 'Invoice date', re: /date|^billed on$|^printed$|^completed$|^filed$|^dt$/ },
    { key: 'year', label: 'Tax year', re: /tax\s*year|^year$|^ty$|^cy$|^fy$/ },
    { key: 'invmemo', label: 'Customer message', re: /customer message|^invmemo$/ },
    { key: 'nametaxable', label: 'Customer taxable (Y/N)', re: /^customer taxable$|^nameistaxable$/ },
    { key: 'name', label: 'Customer / client name', re: /customer|client|taxpayer|^name$|entity name|company|business name|^payer|account name|^name\b/ },
    { key: 'item', label: 'Item', re: /^item$|^invitem$|^service item$|^product|^item name$/ },
    { key: 'class', label: 'Class', re: /^class$/ },
    { key: 'type', label: 'Return type', re: /return|form|^type$|entity type|service|category|^kind$/ },
    { key: 'desc', label: 'Description (line)', re: /^description$|^desc$|^memo \(line\)$|line desc/ },
    { key: 'qty', label: 'Qty', re: /^qty$|^qnty$|^quantity$/ },
    { key: 'rate', label: 'Rate', re: /^rate$|^price$|^unit price$/ },
    { key: 'amount', label: 'Amount / fee', re: /amount|amt|fee|charge|^price$|total|billed|^bill$|^gross|^net invoice|cost|invoice value/ },
    { key: 'terms', label: 'Terms', re: /^terms$/ },
    { key: 'ar', label: 'A/R account', re: /^a\/?r account|^accnt \(header\)$/ },
    { key: 'incacct', label: 'Income account', re: /^income account|^accnt \(line\)$/ },
    { key: 'memo', label: 'Memo (invoice)', re: /^memo$|^memo \(header\)$|^notes?$|^comments?$|^remarks?$/ },
    { key: 'ponum', label: 'P.O. No.', re: /^p\.?o\.?\s*(no|#|num)|^ponum$/ },
    { key: 'rep', label: 'Rep', re: /^rep$|^sales rep$/ },
    { key: 'shipvia', label: 'Ship via', re: /^ship\s*via$/ },
    { key: 'fob', label: 'FOB', re: /^fob$/ },
    { key: 'other1', label: 'Other (header)', re: /^other \(header\)$|^other1$|^other$/ },
    { key: 'other2', label: 'Line Other 1', re: /^line other 1$|^other2$/ },
    { key: 'other3', label: 'Line Other 2', re: /^line other 2$|^other3$/ },
    { key: 'taxable', label: 'Line taxable (Y/N)', re: /^line taxable$|^taxable$/ },
    { key: 'toprint', label: 'To be printed (Y/N)', re: /^to be printed$|^toprint$/ },
    { key: 'tosend', label: 'To be e-mailed (Y/N)', re: /^to be e-?mailed$|^tosend$/ },
    { key: 'addr1', label: 'Bill to 1', re: /^bill to 1$|^addr1$/ }, { key: 'addr2', label: 'Bill to 2', re: /^bill to 2$|^addr2$/ },
    { key: 'addr3', label: 'Bill to 3', re: /^bill to 3$|^addr3$/ }, { key: 'addr4', label: 'Bill to 4', re: /^bill to 4$|^addr4$/ },
    { key: 'addr5', label: 'Bill to 5', re: /^bill to 5$|^addr5$/ },
    { key: 'saddr1', label: 'Ship to 1', re: /^ship to 1$|^saddr1$/ }, { key: 'saddr2', label: 'Ship to 2', re: /^ship to 2$|^saddr2$/ },
    { key: 'saddr3', label: 'Ship to 3', re: /^ship to 3$|^saddr3$/ }, { key: 'saddr4', label: 'Ship to 4', re: /^ship to 4$|^saddr4$/ },
    { key: 'saddr5', label: 'Ship to 5', re: /^ship to 5$|^saddr5$/ }
  ];
  var ROLE_BY_KEY = {}; B.ROLES.forEach(function (r) { ROLE_BY_KEY[r.key] = r; });
  var NOT_FEE = /paid|balance|due\b|receiv|outstanding|discount|deposit|retainer|refund|percent|%|hours?\b|qty|year/;
  var IIF_FIELD_NAMES = /^(DOCNUM|DATE|NAME|INVITEM|CLASS|MEMO|QNTY|PRICE|AMOUNT|TERMS|DUEDATE|ACCNT|INVMEMO|PONUM|REP|SHIPDATE|SHIPVIA|FOB|OTHER\d|SERVICEDATE|TAXABLE|NAMEISTAXABLE|TOPRINT|TOSEND|S?ADDR\d|\(formula\)|MEMO \(line\)|MEMO \(header\)|AMOUNT \(line\)|ACCNT \(line\)|ACCNT \(header\))$/;

  var headerRole = function (h) {
    var s = B.cleanHeader(h).toLowerCase().replace(/\s*\*$/, '');
    if (!s) return '';
    for (var i = 0; i < B.ROLES.length; i++) {
      var r = B.ROLES[i];
      if (r.re.test(s)) {
        if (r.key === 'amount' && NOT_FEE.test(s)) return '';
        if (r.key === 'name' && /preparer|staff|reviewer|partner in charge|spouse|file name|sheet/.test(s)) return '';
        if (r.key === 'date' && /due|ship|service|birth|dob/.test(s)) continue;
        return r.key;
      }
    }
    return '';
  };
  B.headerRole = headerRole;

  var isDateCell = function (v) { return v instanceof Date || (typeof v === 'string' && B.parseDate(v) && /\d/.test(v) && /[\/\-]|[a-z]{3}/i.test(v)); };
  var isMoneyCell = function (v) { if (typeof v === 'number') return true; if (typeof v !== 'string' || !v.trim()) return false; var c = B.parseMoney(v); return c !== null && !isNaN(c); };

  /** Index of the header row among the first rows of a sheet (rows = array of arrays). */
  B.findHeaderRow = function (rows) {
    var best = -1, bestScore = 0;
    for (var i = 0; i < Math.min(rows.length, 25); i++) {
      var r = rows[i] || [], score = 0, text = 0;
      r.forEach(function (c) {
        if (typeof c === 'string' && c.trim()) { text++; if (headerRole(c)) score += 2; }
      });
      if (text >= 2) score += 1;
      if (score > bestScore) { best = i; bestScore = score; }
    }
    if (best < 0) for (var j = 0; j < rows.length; j++) if ((rows[j] || []).some(function (c) { return c !== '' && c !== null; })) return j;
    return best < 0 ? 0 : best;
  };

  /** Profile a column's sample values. */
  var profile = function (rows, col) {
    var n = 0, num = 0, dates = 0, types = 0, text = 0, len = 0;
    rows.slice(0, 200).forEach(function (r) {
      if (B.isFieldNameRow(r)) return;
      var v = r[col]; if (v === '' || v === null || v === undefined) return;
      n++;
      if (isDateCell(v)) dates++;
      else if (isMoneyCell(v)) num++;
      else { text++; len += String(v).length; if (B.returnType(v)) types++; }
    });
    return { n: n, num: n ? num / n : 0, dates: n ? dates / n : 0, types: n ? types / n : 0, text: n ? text / n : 0, avgLen: text ? len / text : 0 };
  };

  /**
   * Detect what each column holds.
   * header: array of header cells; rows: data rows (arrays).
   * Returns array of role keys ('' = ignore), one per column.
   */
  B.detectColumns = function (header, rows) {
    var ncol = Math.max(header.length, rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0));
    var roles = [], profs = [];
    for (var c = 0; c < ncol; c++) { roles.push(headerRole(header[c])); profs.push(profile(rows, c)); }
    // content checks on header guesses
    roles = roles.map(function (r, c) {
      var p = profs[c];
      if (!p.n) return r === 'check' ? r : (r ? r : '');
      if ((r === 'amount' || r === 'qty' || r === 'rate') && p.num < 0.6) return '';
      if ((r === 'date' || r === 'duedate' || r === 'shipdate' || r === 'servicedate') && p.dates + (p.num > 0.6 ? p.num : 0) < 0.6) return '';
      if (r === 'name' && p.text < 0.5) return '';
      return r;
    });
    var has = function (k) { return roles.indexOf(k) >= 0; };
    // one column per role: keep the first, clear the rest (except none)
    var seen = {};
    roles = roles.map(function (r) { if (!r) return r; if (seen[r]) return ''; seen[r] = 1; return r; });
    // several fee columns: prefer one whose header says total
    // content-only fallbacks
    if (!has('type')) for (var t = 0; t < ncol; t++) if (!roles[t] && profs[t].types >= 0.6) { roles[t] = 'type'; break; }
    if (!has('date')) for (var d = 0; d < ncol; d++) if (!roles[d] && profs[d].dates >= 0.8) { roles[d] = 'date'; break; }
    if (!has('name') && !(has('first') && has('last'))) {
      var bestC = -1, bestLen = 0;
      for (var n = 0; n < ncol; n++) if (!roles[n] && profs[n].text >= 0.8 && profs[n].types < 0.5 && profs[n].avgLen > bestLen) { bestC = n; bestLen = profs[n].avgLen; }
      if (bestC >= 0) roles[bestC] = 'name';
    }
    if (!has('amount')) for (var a = ncol - 1; a >= 0; a--) if (!roles[a] && profs[a].num >= 0.8) { roles[a] = 'amount'; break; }
    return roles;
  };

  /** True when a data row is really the template's second header row (IIF field names). */
  B.isFieldNameRow = function (row) {
    return row.filter(function (c) { return typeof c === 'string' && IIF_FIELD_NAMES.test(c.trim()); }).length >= 3;
  };

  /**
   * Turn one sheet into billing records.
   * sheet: { name, file, rows (array of arrays), headerRow, roles, sheetType }
   * Returns { records: [...], skipped: [{ row, reason }] }
   */
  B.extractRecords = function (sheet) {
    var out = [], skipped = [], roles = sheet.roles || [];
    var col = {}; roles.forEach(function (r, i) { if (r && r !== 'check' && col[r] === undefined) col[r] = i; });
    var get = function (row, k) { return col[k] === undefined ? '' : row[col[k]]; };
    for (var i = sheet.headerRow + 1; i < sheet.rows.length; i++) {
      var row = sheet.rows[i] || [], rowNo = i + 1;
      if (!row.some(function (c) { return c !== '' && c !== null && c !== undefined && String(c).trim() !== ''; })) continue;
      if (B.isFieldNameRow(row)) continue;
      var name = col.name !== undefined ? B.clean(get(row, 'name')) : B.clean([B.clean(get(row, 'first')), B.clean(get(row, 'last'))].join(' '));
      var amtRaw = get(row, 'amount'), amount = B.parseMoney(amtRaw);
      var qty = col.qty !== undefined ? B.parseMoney(get(row, 'qty')) : null, rate = col.rate !== undefined ? B.parseMoney(get(row, 'rate')) : null;
      if (amount === null && qty !== null && rate !== null && !isNaN(qty) && !isNaN(rate)) amount = Math.round(qty * rate / 100);
      if (/^(grand\s*)?totals?\b|^sub\s*-?totals?\b/i.test(name) || (!name && /total/i.test(row.map(String).join(' ')))) { skipped.push({ sheet: sheet.name, row: rowNo, reason: 'Total row' }); continue; }
      if (!name && (amount === null || amount === 0)) continue;
      if (!name) { skipped.push({ sheet: sheet.name, row: rowNo, reason: 'No client name' }); continue; }
      if (amount === null) { skipped.push({ sheet: sheet.name, row: rowNo, name: name, reason: 'No amount' }); continue; }
      if (isNaN(amount)) { skipped.push({ sheet: sheet.name, row: rowNo, name: name, reason: 'Amount is not a number: ' + B.clean(amtRaw) }); continue; }
      if (amount === 0) { skipped.push({ sheet: sheet.name, row: rowNo, name: name, reason: 'Amount is zero' }); continue; }
      var rawDate = get(row, 'date'), date = B.parseDate(rawDate);
      var typeText = B.clean(get(row, 'type'));
      var yr = B.clean(get(row, 'year')); var ym = /(19|20)\d{2}/.exec(yr);
      var rec = {
        id: (sheet.file || '') + '|' + sheet.name + '|' + rowNo,
        sheet: sheet.name, file: sheet.file || '', row: rowNo, rawName: name,
        amount: amount, date: date, dateRaw: date === null ? B.clean(rawDate) : '',
        typeText: typeText, type: B.returnType(typeText) || sheet.sheetType || '',
        year: ym ? +ym[0] : null,
        docnum: B.clean(get(row, 'docnum')),
        item: B.clean(get(row, 'item')), cls: B.clean(get(row, 'class')), desc: B.clean(get(row, 'desc')),
        qty: qty !== null && !isNaN(qty) ? qty / 100 : null, rate: rate !== null && !isNaN(rate) ? rate : null,
        extra: {}
      };
      ['terms', 'duedate', 'ar', 'incacct', 'invmemo', 'memo', 'ponum', 'rep', 'shipdate', 'shipvia', 'fob', 'other1', 'servicedate', 'other2', 'other3', 'taxable', 'nametaxable', 'toprint', 'tosend', 'addr1', 'addr2', 'addr3', 'addr4', 'addr5', 'saddr1', 'saddr2', 'saddr3', 'saddr4', 'saddr5'].forEach(function (k) {
        if (col[k] === undefined) return;
        var v = get(row, k);
        if (/date$/.test(k)) { var d = B.parseDate(v); rec.extra[k] = d || ''; if (d === null) rec.extra[k + 'Bad'] = B.clean(v); }
        else rec.extra[k] = B.clean(v);
      });
      out.push(rec);
    }
    return { records: out, skipped: skipped };
  };

  /* ---------------- QuickBooks lists ---------------- */
  /** Parse an IIF export: returns { CUST: [{NAME,...}], INVITEM: [...], CLASS: [...], ACCNT: [...], TERMS: [...] } */
  B.parseIIF = function (text) {
    var out = {}, heads = {};
    String(text).split(/\r\n|\n|\r/).forEach(function (line) {
      if (!line) return;
      var f = line.split('\t');
      if (f[0].charAt(0) === '!') { heads[f[0].slice(1)] = f; return; }
      var h = heads[f[0]]; if (!h) return;
      var o = {}; for (var i = 1; i < h.length; i++) o[h[i]] = (f[i] || '').replace(/^"(.*)"$/, '$1');
      (out[f[0]] = out[f[0]] || []).push(o);
    });
    return out;
  };
  /** Customer names from a table (CSV / Excel export of the customer list). */
  B.customersFromRows = function (rows) {
    var hr = -1, col = -1;
    for (var i = 0; i < Math.min(rows.length, 15) && hr < 0; i++) (rows[i] || []).forEach(function (c, j) {
      if (hr < 0 && typeof c === 'string' && /^(customer|customer( full)? name|name|customer:job|client|client name|display name)$/i.test(B.clean(c))) { hr = i; col = j; }
    });
    if (hr < 0) { hr = -1; col = 0; }
    var names = [];
    for (var r = hr + 1; r < rows.length; r++) {
      var v = B.clean((rows[r] || [])[col]);
      if (v && !/^total\b/i.test(v)) names.push(v);
    }
    return names;
  };

  /* ---------------- name matching ---------------- */
  var ABBR = { avenue: 'ave', av: 'ave', street: 'st', road: 'rd', drive: 'dr', boulevard: 'blvd', lane: 'ln', place: 'pl', court: 'ct', terrace: 'ter', highway: 'hwy', parkway: 'pkwy', circle: 'cir', square: 'sq', suite: 'ste', north: 'n', south: 's', east: 'e', west: 'w', saint: 'st', mount: 'mt', incorporated: 'inc', corporation: 'corp', company: 'co', limited: 'ltd', partnership: 'ptr', partners: 'ptr', ptnr: 'ptr', prtnr: 'ptr', brothers: 'bros', international: 'intl', associates: 'assoc', management: 'mgmt', mgt: 'mgmt', services: 'svc', service: 'svc', svcs: 'svc', foundation: 'fdn', irrevocable: 'irrev', and: 'and', n: 'n' };
  var CORE_DROP = { inc: 1, corp: 1, co: 1, ltd: 1, llc: 1, pllc: 1, pc: 1, pa: 1, lp: 1, llp: 1, lllp: 1, plc: 1, the: 1, and: 1, of: 1, mr: 1, mrs: 1, ms: 1, dr: 1 };
  /** Normalized tokens of a name: lower case, & → and, punctuation removed, runs of single letters joined ("E.L." → "el"), abbreviations unified. */
  B.tokens = function (s) {
    s = B.clean(s).normalize ? B.clean(s).normalize('NFKD').replace(/[̀-ͯ]/g, '') : B.clean(s);
    s = s.toLowerCase().replace(/&/g, ' and ').replace(/['`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
    if (!s) return [];
    var raw = s.split(' '), out = [];
    for (var i = 0; i < raw.length; i++) {
      var t = raw[i];
      if (t.length === 1 && /[a-z]/.test(t)) {   // join runs of single letters: "e l" → "el", "l l c" → "llc"
        var run = t; while (i + 1 < raw.length && raw[i + 1].length === 1 && /[a-z]/.test(raw[i + 1]) && raw[i + 1] !== 'n') { run += raw[++i]; }
        t = run;
      }
      out.push(ABBR[t] || t);
    }
    return out;
  };
  var coreOf = function (toks) { var c = toks.filter(function (t) { return !CORE_DROP[t]; }); return c.length ? c : toks; };
  var sortKey = function (toks) { return toks.slice().sort().join(' '); };

  /** Jaro-Winkler similarity, 0..1. */
  B.jw = function (a, b) {
    if (a === b) return 1;
    var la = a.length, lb = b.length; if (!la || !lb) return 0;
    var md = Math.max(0, Math.floor(Math.max(la, lb) / 2) - 1), am = [], bm = [], m = 0, i, j;
    for (i = 0; i < la; i++) for (j = Math.max(0, i - md); j < Math.min(lb, i + md + 1); j++) if (!bm[j] && a[i] === b[j]) { am[i] = bm[j] = true; m++; break; }
    if (!m) return 0;
    var t = 0, k = 0;
    for (i = 0; i < la; i++) if (am[i]) { while (!bm[k]) k++; if (a[i] !== b[k]) t++; k++; }
    var jaro = (m / la + m / lb + (m - t / 2) / m) / 3, p = 0;
    while (p < 4 && p < la && p < lb && a[p] === b[p]) p++;
    return jaro + p * 0.1 * (1 - jaro);
  };
  var isNum = function (t) { return /^\d+$/.test(t); };
  var tokSim = function (x, y) {
    if (x === y) return 1;
    if (isNum(x) || isNum(y)) return 0;                      // numbers (addresses) must match exactly
    var s = x.length <= y.length ? x : y, l = s === x ? y : x;
    if (s.length === 1) return l.charAt(0) === s ? 0.85 : 0;   // initial
    if (s.length === 2 && l.length > 2 && l.charAt(0) === s.charAt(0)) return 0.6;   // two initials vs a name
    if (s.length >= 3 && l.indexOf(s) === 0) return 0.9;      // cut-off name ("KULS" → "KULSUM")
    var j = B.jw(x, y);
    return j >= 0.9 && Math.min(x.length, y.length) >= 4 ? j * 0.95 : 0;
  };
  var weight = function (t) { return t.length === 1 ? 0.3 : 1; };
  /** Join adjacent tokens of a whose concatenation is a token of b ("mc kee" → "mckee"). */
  var mergePairs = function (a, bset) {
    var out = [];
    for (var i = 0; i < a.length; i++) {
      if (i + 1 < a.length && bset[a[i] + a[i + 1]]) { out.push(a[i] + a[i + 1]); i++; } else out.push(a[i]);
    }
    return out;
  };
  var setOf = function (arr) { var o = {}; arr.forEach(function (t) { o[t] = 1; }); return o; };

  /** Similarity 0..100 between two token lists (already core tokens). Excel names may be cut off, so coverage of the Excel side counts most. */
  var tokenScore = function (A, Bt) {
    A = mergePairs(A, setOf(Bt)); Bt = mergePairs(Bt, setOf(A));
    var used = [], got = 0, wa = 0, wb = 0, gotB = 0;
    A.forEach(function (x) {
      wa += weight(x);
      var best = 0, bi = -1;
      Bt.forEach(function (y, j) { if (used[j]) return; var s = tokSim(x, y); if (s > best) { best = s; bi = j; } });
      if (bi >= 0) { used[bi] = true; got += best * weight(x); gotB += best * weight(Bt[bi]); }
    });
    Bt.forEach(function (y) { wb += weight(y); });
    if (!wa || !wb) return 0;
    var covA = got / wa, covB = gotB / wb;
    return 100 * (0.7 * covA + 0.3 * covB);
  };

  /** Build a search index over QuickBooks customer names ("PARENT:JOB" kept whole; matching uses the last level). */
  B.buildIndex = function (names) {
    var seen = {};
    return names.filter(function (n) { n = B.clean(n); if (!n || seen[n.toUpperCase()]) return false; seen[n.toUpperCase()] = 1; return true; }).map(function (full) {
      full = B.clean(full);
      var parts = full.split(':'), leaf = parts[parts.length - 1];
      var toks = B.tokens(leaf), core = coreOf(toks);
      return { full: full, leaf: leaf, parent: parts.slice(0, -1).join(':'), toks: toks, core: core, keyFull: sortKey(toks), keyCore: sortKey(core), first: core[0] ? core[0].charAt(0) : '' };
    });
  };

  /** Key under which a confirmed choice is remembered: the Excel name's sorted tokens. */
  B.aliasKey = function (raw) { return sortKey(B.tokens(raw)); };

  /**
   * Match one Excel name against the index.
   * aliases: { aliasKey: 'QB FULL NAME' }.
   * Returns { status: 'exact'|'likely'|'none', match: entry|null, score, why, candidates: [{full, score}] }
   */
  B.matchName = function (raw, index, aliases) {
    var toks = B.tokens(raw), core = coreOf(toks), kf = sortKey(toks), kc = sortKey(core);
    var byFull = {}; index.forEach(function (e) { byFull[e.full.toUpperCase()] = e; });
    var ak = B.aliasKey(raw);
    if (aliases && aliases[ak]) {
      var hit = byFull[String(aliases[ak]).toUpperCase()];
      if (hit) return { status: 'exact', match: hit, score: 100, why: 'Remembered from an earlier review', candidates: [{ full: hit.full, score: 100 }] };
    }
    var direct = byFull[B.clean(raw).toUpperCase()];
    var scored = index.map(function (e) {
      var s, why;
      if (direct === e) { s = 100; why = 'Same name'; }
      else if (e.keyFull === kf) { s = 98; why = 'Same words, different order or punctuation'; }
      else if (e.keyCore === kc) { s = 92; why = 'Same name apart from LLC / Inc / "&"'; }
      else { s = Math.min(91, tokenScore(core, e.core)); why = 'Similar name'; }
      return { e: e, s: s, why: why };
    }).filter(function (x) { return x.s >= 40; }).sort(function (a, b) { return b.s - a.s || a.e.full.length - b.e.full.length; });
    var cands = scored.slice(0, 6).map(function (x) { return { full: x.e.full, score: Math.round(x.s), why: x.why }; });
    if (!scored.length || scored[0].s < 60) return { status: 'none', match: null, score: scored.length ? Math.round(scored[0].s) : 0, why: 'No close match', candidates: cands };
    var top = scored[0], second = scored[1];
    var status = top.s >= 97 ? 'exact' : 'likely', why = top.why;
    if (second && second.s >= 60 && top.s - second.s < 4) { status = 'likely'; why += ' (also close: ' + second.e.full + ')'; }
    if (top.e.parent && status === 'likely') why += ' (job under ' + top.e.parent + ')';
    return { status: status, match: top.e, score: Math.round(top.s), why: why, candidates: cands };
  };

  /* ---------------- invoices ---------------- */
  B.taxYear = function (rec, settings) {
    if (settings.yearMode === 'none') return '';
    if (settings.useYearColumn !== false && rec.year) return rec.year;
    if (settings.yearMode === 'fixed') return +settings.fixedYear || '';
    var y = rec.date ? +rec.date.slice(0, 4) : (settings.defaultDate ? +settings.defaultDate.slice(0, 4) : new Date().getFullYear());
    return settings.yearMode === 'same' ? y : y - 1;
  };
  /** Description text: the item's own description with the year after "For CY", or the mapping's template ({year}, {type}). */
  B.describe = function (tmpl, year, typeLabel) {
    var s = String(tmpl || '');
    if (year === '' || year === null || year === undefined) return B.clean(s.replace(/\{year\}/g, '').replace(/\{type\}/g, typeLabel || '').replace(/\(\s*\)/g, ''));
    if (/\{year\}/.test(s)) s = s.replace(/\{year\}/g, year);
    else if (/\bFor (CY|FY|TY)\s*$/i.test(s)) s = s.replace(/\s*$/, ' ' + year);
    else if (/\bFor (CY|FY|TY)\b(?!\s*\d)/i.test(s)) s = s.replace(/\bFor (CY|FY|TY)\b(?!\s*\d)/i, function (m) { return m + ' ' + year; });
    return B.clean(s.replace(/\{type\}/g, typeLabel || ''));
  };
  var nextDoc = function (n) {   // "INV-0099" → "INV-0100"
    var m = /^(.*?)(\d+)$/.exec(String(n)); if (!m) return String(n);
    var d = String(+m[2] + 1); while (d.length < m[2].length) d = '0' + d; return m[1] + d;
  };
  B.nextDoc = nextDoc;

  /**
   * Build invoices from records.
   * ctx: { customerFor(rec) → { name, isNew }, mapping: { typeKey: { item, cls, desc } }, items: { NAME: { accnt, desc } }, settings }
   * settings: { arAccount, defaultIncome, invMode: 'column'|'start'|'blank', fallback: 'start'|'blank', startNumber,
   *             yearMode, fixedYear, useYearColumn, defaultDate, terms, netDays, toPrint, toSend, combine: 'row'|'customerDate' }
   */
  B.buildInvoices = function (records, ctx) {
    var st = ctx.settings || {}, invs = [], byKey = {}, num = st.startNumber;
    records.forEach(function (r) {
      var cust = ctx.customerFor(r) || { name: '', isNew: false };
      var date = r.date || st.defaultDate || '';
      var map = (ctx.mapping || {})[r.type] || {};
      var item = r.item || map.item || '';
      var cm = st.classMode || 'type';
      var cls = cm === 'none' || cm === 'ask' ? '' : cm === 'one' ? B.clean(st.oneClass || '') : (r.cls || map.cls || '');
      var itemInfo = (ctx.items || {})[item.toUpperCase()] || null;
      var year = B.taxYear(r, st);
      var typeLabel = (B.RETURN_TYPES.filter(function (t) { return t.key === r.type; })[0] || {}).key || r.typeText || '';
      var descT = r.desc || map.desc || (itemInfo && itemInfo.desc) || (typeLabel ? typeLabel + ' tax return preparation for {year}' : 'Tax return preparation for {year}');
      var line = {
        rec: r, item: item, cls: cls, desc: r.desc ? B.clean(r.desc) : st.descMode === 'none' ? '' : B.describe(descT, year, typeLabel),
        amount: r.amount, qty: r.qty, rate: r.rate,
        itemDesc: B.clean(String(descT).replace(/\{year\}/g, '').replace(/\{type\}/g, typeLabel)),
        accnt: (r.extra.incacct) || map.accnt || (itemInfo && itemInfo.accnt) || st.defaultIncome || '',
        taxable: /^y/i.test(r.extra.taxable || '') ? 'Y' : 'N',
        servicedate: r.extra.servicedate || '', other2: r.extra.other2 || '', other3: r.extra.other3 || ''
      };
      var doc = st.invMode !== 'blank' && st.invMode !== 'start' ? r.docnum : '';
      var key = doc ? 'D|' + doc.toUpperCase() : (st.combine === 'customerDate' ? 'C|' + cust.name.toUpperCase() + '|' + date : 'R|' + r.id);
      var inv = byKey[key];
      if (!inv) {
        inv = byKey[key] = {
          key: key, customer: cust.name, isNew: !!cust.isNew, date: date, docnum: doc, docFrom: doc ? 'column' : '',
          ar: r.extra.ar || st.arAccount || 'Accounts Receivable', cls: cls, classMode: cm, type: r.type || '',
          terms: r.extra.terms || st.terms || '', duedate: r.extra.duedate || '',
          memo: r.extra.memo || '', invmemo: r.extra.invmemo || st.customerMessage || '',
          ponum: r.extra.ponum || '', rep: r.extra.rep || '', shipdate: r.extra.shipdate || '', shipvia: r.extra.shipvia || '', fob: r.extra.fob || '', other1: r.extra.other1 || '',
          toprint: r.extra.toprint ? (/^y/i.test(r.extra.toprint) ? 'Y' : 'N') : (st.toPrint ? 'Y' : 'N'),
          tosend: r.extra.tosend ? (/^y/i.test(r.extra.tosend) ? 'Y' : 'N') : (st.toSend ? 'Y' : 'N'),
          nametaxable: /^y/i.test(r.extra.nametaxable || '') ? 'Y' : 'N',
          addr: [1, 2, 3, 4, 5].map(function (i) { return r.extra['addr' + i] || ''; }), saddr: [1, 2, 3, 4, 5].map(function (i) { return r.extra['saddr' + i] || ''; }),
          lines: [], total: 0, conflicts: []
        };
        if (st.yearMode === 'fixed' && !(+st.fixedYear >= 1990 && +st.fixedYear <= 2100)) inv.conflicts.push('Tax year setting "' + st.fixedYear + '" is not a valid year (step 4)');
        if (!inv.duedate && st.netDays && date) inv.duedate = B.addDays(date, +st.netDays);
        invs.push(inv);
      } else {
        if (inv.customer.toUpperCase() !== cust.name.toUpperCase()) inv.conflicts.push('Invoice # ' + doc + ' has rows for different customers (' + inv.customer + ' / ' + cust.name + ')');
        if (inv.date !== date) inv.conflicts.push('Invoice # ' + doc + ' has rows with different dates');
      }
      inv.lines.push(line); inv.total += r.amount;
    });
    // numbering for invoices without a number
    invs.forEach(function (inv) {
      if (inv.docnum) return;
      var useStart = st.invMode === 'start' || (st.invMode !== 'blank' && st.fallback === 'start');
      if (useStart && num !== undefined && num !== null && String(num) !== '') { inv.docnum = String(num); inv.docFrom = 'auto'; num = nextDoc(num); }
    });
    return { invoices: invs, nextNumber: num };
  };

  /** Fingerprint used to warn when the same invoice is exported twice. */
  B.fingerprint = function (inv) { return [inv.customer.toUpperCase(), inv.date, inv.total, inv.lines.map(function (l) { return l.item + ':' + l.amount; }).join(',')].join('|'); };

  /**
   * Check invoices before writing. lists: { customers: {UPPER:1}, items: {UPPER:{}}, classes: {UPPER:1} } (any may be empty = not loaded)
   * history: { fps: {fp: 'date'}, docs: {DOC: 'date'} }
   * Returns { errors: [{inv, msg}], warnings: [{inv, msg}] }
   */
  B.validate = function (invs, lists, history) {
    lists = lists || {}; history = history || {};
    var errors = [], warns = [], docs = {};
    var has = function (o) { return o && Object.keys(o).length > 0; };
    invs.forEach(function (inv, i) {
      var tag = { index: i, inv: inv };
      var E = function (m) { errors.push({ index: i, inv: inv, msg: m }); }, W = function (m) { warns.push({ index: i, inv: inv, msg: m }); };
      if (!inv.customer) E('No QuickBooks customer chosen');
      else {
        if (inv.isNew) {
          inv.customer.split(':').forEach(function (lvl) { if (lvl.length > 41) E('New customer name is over 41 characters: ' + lvl); if (!lvl.trim()) E('New customer name has an empty level'); });
          if (has(lists.customers) && lists.customers[inv.customer.toUpperCase()]) W('Marked new, but this name is already in QuickBooks');
          if (inv.customer.indexOf(':') >= 0 && has(lists.customers) && !lists.customers[inv.customer.split(':').slice(0, -1).join(':').toUpperCase()]) (lists.createMissing ? W : E)((lists.createMissing ? 'Parent customer will be created: ' : 'Parent customer not found: ') + inv.customer.split(':').slice(0, -1).join(':'));
        } else if (has(lists.customers) && !lists.customers[inv.customer.toUpperCase()]) (lists.createMissing ? W : E)((lists.createMissing ? 'Customer will be created: ' : 'Customer not in your QuickBooks list: ') + inv.customer);
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(inv.date || '')) E('No valid invoice date');
      if (!inv.ar) E('No A/R account');
      if (inv.docnum && inv.docnum.length > 11) E('Invoice # is over 11 characters (QuickBooks limit): ' + inv.docnum);
      if (inv.docnum) {
        var d = inv.docnum.toUpperCase();
        if (docs[d] !== undefined) E('Invoice # ' + inv.docnum + ' is used twice in this file');
        docs[d] = i;
        if (history.docs && history.docs[d]) W('Invoice # ' + inv.docnum + ' was already exported on ' + history.docs[d]);
      }
      if (history.fps && history.fps[B.fingerprint(inv)]) W('Same customer, date, item and amount were already exported on ' + history.fps[B.fingerprint(inv)]);
      inv.conflicts.forEach(E);
      if (inv.classMode === 'one' && !inv.cls) E('Choose the class for all invoices in step 4');
      if (inv.total <= 0) E('Invoice total must be more than zero');
      inv.lines.forEach(function (l) {
        var where = inv.lines.length > 1 ? ' (line ' + (inv.lines.indexOf(l) + 1) + ')' : '';
        if (!l.item) E('No item' + where);
        else if (has(lists.items) && !lists.items[l.item.toUpperCase()]) (lists.createMissing ? W : E)((lists.createMissing ? 'Item will be created: ' : 'Item not in your QuickBooks list: ') + l.item + where);
        if (l.item && l.item.split(':').some(function (x) { return x.length > 31; })) E('Item name is over 31 characters (QuickBooks limit): ' + l.item);
        if (!l.accnt) E('No income account' + where);
        if (l.amount <= 0) E('Line amount must be more than zero' + where);
        if (l.cls && has(lists.classes) && !lists.classes[l.cls.toUpperCase()]) (lists.createMissing ? W : E)((lists.createMissing ? 'Class will be created: ' : 'Class not in your QuickBooks list: ') + l.cls + where);
        if (!l.cls && (inv.classMode || 'type') === 'type') W('No class' + where);
        if (l.desc.length > 4000) E('Description too long' + where);
      });
      void tag;
    });
    return { errors: errors, warnings: warns };
  };

  /**
   * Write the IIF text. Optional header fields are written only when some invoice uses them, so QuickBooks fills its own defaults.
   * opts: { newCustomers: true }
   */
  /**
   * What the invoices use that QuickBooks does not have yet, parents first.
   * lists: { customers: {UPPER:1}, items: {UPPER:{accnt}}, classes: {UPPER:1}, accounts: {UPPER:type} } — an empty list counts as "not loaded":
   * nothing is created from a list that was not loaded (it may already exist), except new customers the user marked and
   * income accounts not used by any loaded item when the chart of accounts was not loaded.
   * Returns { customers: [name], items: [{name, accnt, desc}], classes: [name], accounts: [{name, type}] }.
   */
  B.missing = function (invs, lists) {
    lists = lists || {};
    var has = function (o) { return o && Object.keys(o).length > 0; };
    var order = function (a, b) { var x = (a.name || a), y = (b.name || b); return x.split(':').length - y.split(':').length || x.localeCompare(y); };
    var add = function (bag, known, full, make) {   // full name plus any missing parent levels
      var parts = full.split(':');
      for (var i = 1; i <= parts.length; i++) {
        var n = parts.slice(0, i).join(':'), k = n.toUpperCase();
        if (known[k] || bag[k]) continue;
        bag[k] = make(n);
      }
    };
    var cust = {}, items = {}, cls = {}, acc = {};
    var custKnown = lists.customers || {}, itemKnown = lists.items || {}, clsKnown = lists.classes || {}, accKnown = {};
    Object.keys(lists.accounts || {}).forEach(function (k) { accKnown[k] = 1; });
    Object.keys(itemKnown).forEach(function (k) { var a = itemKnown[k] && itemKnown[k].accnt; if (a) a.split(':').forEach(function (x, i, arr) { accKnown[arr.slice(0, i + 1).join(':').toUpperCase()] = 1; }); });
    var accLoaded = has(lists.accounts);
    invs.forEach(function (inv) {
      if (inv.customer && (inv.isNew || (has(custKnown) && !custKnown[inv.customer.toUpperCase()]))) add(cust, has(custKnown) ? custKnown : {}, inv.customer, function (n) { return n; });
      if (accLoaded && inv.ar) add(acc, accKnown, inv.ar, function (n) { return { name: n, type: 'AR' }; });
      inv.lines.forEach(function (l) {
        if (l.item && has(itemKnown) && !itemKnown[l.item.toUpperCase()]) add(items, itemKnown, l.item, function (n) { return { name: n, accnt: l.accnt, desc: n === l.item ? (l.itemDesc || '') : '' }; });
        if (l.cls && has(clsKnown) && !clsKnown[l.cls.toUpperCase()]) add(cls, clsKnown, l.cls, function (n) { return n; });
        if (l.accnt && (accLoaded || !itemKnown[(l.item || '').toUpperCase()])) add(acc, accKnown, l.accnt, function (n) { return { name: n, type: 'INC' }; });
      });
    });
    var vals = function (o) { return Object.keys(o).map(function (k) { return o[k]; }).sort(order); };
    return { customers: vals(cust), items: vals(items), classes: vals(cls), accounts: vals(acc) };
  };

  B.toIIF = function (invs, opts) {
    opts = opts || {};
    var C = B.clean, out = [], row = function (a) { return a.join('\t'); };
    var any = function (f) { return invs.some(f); };
    var news = {}; invs.forEach(function (i) { if (i.isNew && i.customer) news[i.customer.toUpperCase()] = i.customer; });
    var newList = Object.keys(news).map(function (k) { return news[k]; }).sort(function (a, b) { return a.split(':').length - b.split(':').length || a.localeCompare(b); });
    var mk = opts.create || null;   // result of B.missing when "create anything missing" is on
    if (mk) {
      if (mk.accounts.length) { out.push(row(['!ACCNT', 'NAME', 'ACCNTTYPE'])); mk.accounts.forEach(function (a) { out.push(row(['ACCNT', C(a.name), a.type])); }); }
      if (mk.classes.length) { out.push(row(['!CLASS', 'NAME'])); mk.classes.forEach(function (c) { out.push(row(['CLASS', C(c)])); }); }
      if (mk.items.length) { out.push(row(['!INVITEM', 'NAME', 'INVITEMTYPE', 'DESC', 'ACCNT', 'PRICE', 'TAXABLE'])); mk.items.forEach(function (it) { out.push(row(['INVITEM', C(it.name), 'SERV', C(it.desc).slice(0, 4000), C(it.accnt), '0.00', 'N'])); }); }
      newList = mk.customers.slice();
    }
    if ((opts.newCustomers !== false || mk) && newList.length) {
      out.push(row(['!CUST', 'NAME', 'BADDR1']));
      newList.forEach(function (n) { out.push(row(['CUST', C(n), C(n.split(':').pop())])); });
    }
    var opt = [
      ['DUEDATE', function (i) { return B.qbDate(i.duedate); }], ['TERMS', function (i) { return C(i.terms); }],
      ['SHIPVIA', function (i) { return C(i.shipvia); }], ['SHIPDATE', function (i) { return B.qbDate(i.shipdate); }],
      ['OTHER1', function (i) { return C(i.other1); }], ['REP', function (i) { return C(i.rep); }], ['FOB', function (i) { return C(i.fob); }],
      ['PONUM', function (i) { return C(i.ponum); }], ['INVMEMO', function (i) { return C(i.invmemo); }],
      ['TOSEND', function (i) { return i.tosend === 'Y' ? 'Y' : ''; }]
    ].concat([1, 2, 3, 4, 5].map(function (n) { return ['ADDR' + n, function (i) { return C(i.addr[n - 1]); }]; }),
      [1, 2, 3, 4, 5].map(function (n) { return ['SADDR' + n, function (i) { return C(i.saddr[n - 1]); }]; }))
      .filter(function (o) { return any(function (i) { return o[1](i) !== ''; }); });
    if (opt.some(function (o) { return o[0] === 'TOSEND'; })) opt = opt.map(function (o) { return o[0] === 'TOSEND' ? ['TOSEND', function (i) { return i.tosend === 'Y' ? 'Y' : 'N'; }] : o; });
    var lopt = [['SERVICEDATE', function (l) { return B.qbDate(l.servicedate); }], ['OTHER2', function (l) { return C(l.other2); }], ['OTHER3', function (l) { return C(l.other3); }]]
      .filter(function (o) { return invs.some(function (i) { return i.lines.some(function (l) { return o[1](l) !== ''; }); }); });
    out.push(row(['!TRNS', 'TRNSID', 'TRNSTYPE', 'DATE', 'ACCNT', 'NAME', 'CLASS', 'AMOUNT', 'DOCNUM', 'MEMO', 'CLEAR', 'TOPRINT', 'NAMEISTAXABLE', 'PAID'].concat(opt.map(function (o) { return o[0]; }))));
    out.push(row(['!SPL', 'SPLID', 'TRNSTYPE', 'DATE', 'ACCNT', 'NAME', 'CLASS', 'AMOUNT', 'DOCNUM', 'MEMO', 'CLEAR', 'QNTY', 'PRICE', 'INVITEM', 'TAXABLE'].concat(lopt.map(function (o) { return o[0]; }))));
    out.push('!ENDTRNS');
    var total = 0;
    invs.forEach(function (inv) {
      var date = B.qbDate(inv.date), tot = inv.lines.reduce(function (s, l) { return s + l.amount; }, 0);
      total += tot;
      out.push(row(['TRNS', '', 'INVOICE', date, C(inv.ar), C(inv.customer), C(inv.cls || (inv.lines[0] && inv.lines[0].cls) || ''), B.money(tot), C(inv.docnum), C(inv.memo), 'N', inv.toprint === 'Y' ? 'Y' : 'N', inv.nametaxable === 'Y' ? 'Y' : 'N', 'N']
        .concat(opt.map(function (o) { return o[1](inv); }))));
      inv.lines.forEach(function (l) {
        var hasQty = l.qty !== null && l.qty !== undefined && l.rate !== null && l.rate !== undefined && Math.round(l.qty * l.rate) === l.amount;
        out.push(row(['SPL', '', 'INVOICE', date, C(l.accnt), '', C(l.cls), B.money(-l.amount), C(inv.docnum), C(l.desc).slice(0, 4000), 'N',
          hasQty ? String(-l.qty) : '-1', hasQty ? B.money(l.rate) : B.money(l.amount), C(l.item), l.taxable === 'Y' ? 'Y' : 'N']
          .concat(lopt.map(function (o) { return o[1](l); }))));
      });
      out.push('ENDTRNS');
    });
    return { text: out.join('\r\n') + '\r\n', count: invs.length, total: total, newCustomers: opts.newCustomers !== false ? newList : [] };
  };

  /** Re-read an IIF text and check each invoice balances (TRNS amount = −sum of SPL amounts). Used as a final self-check. */
  B.checkIIF = function (text) {
    var problems = [], cur = null, n = 0;
    text.split('\r\n').forEach(function (line) {
      var f = line.split('\t');
      if (f[0] === 'TRNS') { cur = { amt: Math.round(parseFloat(f[7]) * 100), spl: 0, doc: f[8], name: f[5] }; n++; }
      else if (f[0] === 'SPL' && cur) cur.spl += Math.round(parseFloat(f[7]) * 100);
      else if (f[0] === 'ENDTRNS' && cur) { if (cur.amt + cur.spl !== 0) problems.push('Out of balance: ' + cur.name + ' ' + cur.doc); cur = null; }
    });
    if (cur) problems.push('Missing ENDTRNS after ' + cur.name);
    return { invoices: n, problems: problems };
  };

  /* ---------------- QuickBooks Desktop connector (live link) ---------------- */
  var QB_ACC = { AccountsReceivable: 'AR', Income: 'INC', OtherIncome: 'EXINC', Bank: 'BANK', AccountsPayable: 'AP', Expense: 'EXP', CostOfGoodsSold: 'COGS', OtherExpense: 'EXEXP', Equity: 'EQUITY', CreditCard: 'CCARD', OtherCurrentAsset: 'OCASSET', OtherCurrentLiability: 'OCLIAB', FixedAsset: 'FIXASSET', OtherAsset: 'OASSET', LongTermLiability: 'LTLIAB', NonPosting: 'NONPOSTING' };
  var ref = function (o) { return o && (o.FullName || o.Name) ? B.clean(o.FullName || o.Name) : ''; };
  var arr = function (v) { return v ? (Array.isArray(v) ? v : [v]) : []; };
  /** Lists from the connector (format billing-qb-lists, or a full export with qbXML-shaped lists) in the shape the tool keeps. Inactive entries are left out. */
  B.listsFromQB = function (full) {
    if (full && full.format === 'billing-qb-lists') {
      return {
        customers: arr(full.customers).map(B.clean).filter(Boolean), hiddenCustomers: +full.hiddenCustomers || 0,
        items: arr(full.items).map(function (i) { return { name: B.clean(i.name), type: i.type || '', accnt: B.clean(i.accnt), desc: B.clean(i.desc) }; }).filter(function (i) { return i.name; }),
        classes: arr(full.classes).map(B.clean).filter(Boolean),
        accounts: arr(full.accounts).map(function (a) { return { name: B.clean(a.name), type: QB_ACC[a.type] || a.type || '' }; }),
        terms: arr(full.terms).map(B.clean).filter(Boolean), company: B.clean(full.company || '')
      };
    }
    if (!full || full.format !== 'vaultbook-qb-full' || !full.lists) throw new Error('The connector did not send QuickBooks lists.');
    var L = full.lists, active = function (x) { return String(x.IsActive) !== 'false'; };
    var cust = arr(L.Customer), items = arr(L.Item), acc = arr(L.Account);
    return {
      customers: cust.filter(active).map(function (c) { return B.clean(c.FullName); }).filter(Boolean),
      hiddenCustomers: cust.filter(function (c) { return !active(c); }).length,
      items: items.filter(active).filter(function (i) { return i.FullName; }).map(function (i) {
        var sp = i.SalesOrPurchase || {}, sap = i.SalesAndPurchase || {};
        return { name: B.clean(i.FullName), type: String(i._type || '').replace(/Ret$/, '').replace(/^Item/, ''), accnt: ref(sp.AccountRef) || ref(sap.IncomeAccountRef) || ref(i.IncomeAccountRef), desc: B.clean(sp.Desc || sap.SalesDesc || i.SalesDesc || i.ItemDesc || '') };
      }),
      classes: arr(L.Class).filter(active).map(function (c) { return B.clean(c.FullName); }).filter(Boolean),
      accounts: acc.filter(active).map(function (a) { return { name: B.clean(a.FullName), type: QB_ACC[a.AccountType] || a.AccountType || '' }; }),
      terms: arr(L.StandardTerms).concat(arr(L.DateDrivenTerms)).filter(active).map(function (t) { return B.clean(t.Name); }).filter(Boolean),
      company: full.company && (full.company.CompanyName || full.company.LegalCompanyName) ? B.clean(full.company.CompanyName || full.company.LegalCompanyName) : ''
    };
  };
  var hash = function (s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(36); };
  /** What the connector records (format billing-qb-batch): it checks every name against QuickBooks, asks before creating, and skips invoices already there. */
  B.toBatch = function (invs, opts) {
    opts = opts || {};
    return {
      format: 'billing-qb-batch', version: 1, askClass: invs.some(function (inv) { return inv.classMode === 'ask'; }), source: 'billing-to-quickbooks', company: B.clean(opts.company || ''), createdAt: opts.now || new Date().toISOString(),
      invoices: invs.map(function (inv) {
        return {
          key: 'BL-' + hash(B.fingerprint(inv) + '|' + inv.docnum), customer: inv.customer, date: inv.date, dueDate: inv.duedate || '', terms: B.clean(inv.terms), number: B.clean(inv.docnum).slice(0, 11),
          memo: B.clean(inv.memo).slice(0, 4000), total: B.money(inv.total), billTo: inv.addr.filter(Boolean).map(B.clean), class: B.clean(inv.cls || ''), arAccount: B.clean(inv.ar || ''), type: B.clean(inv.type || ''),
          lines: inv.lines.map(function (l) {
            var hasQty = l.qty !== null && l.qty !== undefined && l.rate !== null && l.rate !== undefined && Math.round(l.qty * l.rate) === l.amount;
            return { item: B.clean(l.item), description: B.clean(l.desc).slice(0, 4000), qty: hasQty ? String(l.qty) : '', rate: hasQty ? B.money(l.rate) : '', amount: B.money(l.amount), incomeAccount: B.clean(l.accnt), class: B.clean(l.cls || ''), taxable: l.taxable === 'Y' };
          })
        };
      })
    };
  };

  /* ---------------- template export ---------------- */
  B.TEMPLATE_COLUMNS = ['Invoice #', 'Invoice Date', 'Customer:Job', 'Item', 'Class', 'Description', 'Qty', 'Rate', 'Amount', 'Terms', 'Due Date', 'A/R Account', 'Income Account', 'Customer Message', 'Memo', 'P.O. No.', 'Rep', 'Ship Date', 'Ship Via', 'FOB', 'Other (header)', 'Service Date', 'Line Other 1', 'Line Other 2', 'Line Taxable', 'Customer Taxable', 'To Be Printed', 'To Be E-mailed', 'Bill To 1', 'Bill To 2', 'Bill To 3', 'Bill To 4', 'Bill To 5', 'Ship To 1', 'Ship To 2', 'Ship To 3', 'Ship To 4', 'Ship To 5'];
  /** Rows (one per invoice line) in the same column order as the Excel template. Dates as M/D/YYYY text. */
  B.toTemplateRows = function (invs) {
    var rows = [B.TEMPLATE_COLUMNS.slice()];
    invs.forEach(function (inv) {
      inv.lines.forEach(function (l) {
        rows.push([inv.docnum, B.qbDate(inv.date), inv.customer, l.item, l.cls, l.desc, l.qty === null || l.qty === undefined ? 1 : l.qty, l.rate !== null && l.rate !== undefined ? l.rate / 100 : l.amount / 100, l.amount / 100,
          inv.terms, B.qbDate(inv.duedate), inv.ar, l.accnt, inv.invmemo, inv.memo, inv.ponum, inv.rep, B.qbDate(inv.shipdate), inv.shipvia, inv.fob, inv.other1,
          B.qbDate(l.servicedate), l.other2, l.other3, l.taxable, inv.nametaxable, inv.toprint, inv.tosend].concat(inv.addr, inv.saddr));
      });
    });
    return rows;
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = B; else root.BIIF = B;
})(typeof window !== 'undefined' ? window : this);
