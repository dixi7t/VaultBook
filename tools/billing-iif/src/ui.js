/* Billing → QuickBooks Desktop invoices — screens. Uses BIIF (core.js) and XLSX (SheetJS). */
(function () {
  'use strict';
  var B = window.BIIF, X = window.XLSX;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var esc = function (s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var fmt = function (c) { return (c < 0 ? '-' : '') + '$' + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  var today = function () { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); };
  var KEY = { lists: 'vbBiif.lists', aliases: 'vbBiif.aliases', settings: 'vbBiif.settings', mapping: 'vbBiif.mapping', history: 'vbBiif.history' };
  var load = function (k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v === null || v === undefined ? d : v; } catch (e) { return d; } };
  var save = function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { toast('Could not save to this browser: ' + e.message); } };
  var toast = function (m) { var t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(function () { t.classList.remove('on'); }, 2600); };

  var DEFAULT_SETTINGS = { createMissing: false, invMode: 'column', fallback: 'blank', startNumber: '', yearMode: 'minus1', fixedYear: new Date().getFullYear() - 1, useYearColumn: true, descMode: 'item',
    arAccount: 'Accounts Receivable', defaultIncome: '', terms: '', toPrint: false, toSend: false, combine: 'row', defaultDate: '', customerMessage: '', newCustomers: true, classMode: 'type', oneClass: '' };
  var S = {
    newCls: {},
    step: 1, sheets: [], filter: 'attention',
    lists: load(KEY.lists, { customers: [], items: [], classes: [], ar: [], income: [], terms: [], hiddenCustomers: 0, loaded: {} }),
    aliases: load(KEY.aliases, {}), settings: Object.assign({}, DEFAULT_SETTINGS, load(KEY.settings, {})),
    mapping: load(KEY.mapping, {}), history: load(KEY.history, { fps: {}, docs: {} }),
    decisions: {}, matchCache: {}, index: null, lastBuild: null,
    link: { code: '', state: '', msg: '', result: null, sending: false }
  };

  /* ---------------- QuickBooks Desktop connector (live link) ---------------- */
  var LINK = 'http://127.0.0.1:47322', PROTO = 'billing-qb-connector:open';
  /** One request to the connector window. Plain-text body, so the browser sends it without a preflight. */
  var link = function (path, body) {
    var o = body ? { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain' } } : { method: 'GET' };
    return fetch(LINK + path, o).then(function (r) {
      return r.text().then(function (t) {
        var j = null; try { j = JSON.parse(t); } catch (e) { /* not JSON */ }
        if (!r.ok) throw new Error(r.status === 403 && j && /code/.test(j.error || '') ? 'Wrong link code. Type the 6-digit LINK CODE shown in the connector window.' : (j && j.error) || ('The connector answered ' + r.status + '.'));
        if (!j) throw new Error('The connector sent something this tool cannot read.');
        return j;
      });
    }, function () { throw new Error('Cannot reach the connector. Start it (Open connector, or double-click QuickBooks-Connector.cmd) and keep its window open.'); });
  };
  var applyLists = function (q, source) {
    var L = S.lists;
    L.customers = q.customers; L.hiddenCustomers = q.hiddenCustomers; L.items = q.items; L.classes = q.classes; L.accounts = q.accounts;
    L.ar = q.accounts.filter(function (a) { return a.type === 'AR'; }).map(function (a) { return a.name; });
    L.income = q.accounts.filter(function (a) { return a.type === 'INC' || a.type === 'EXINC'; }).map(function (a) { return a.name; });
    L.terms = q.terms; L.company = q.company || ''; L.source = source;
    var d = today(); L.loaded = { customers: d, items: d, classes: d, accounts: d };
    save(KEY.lists, L); resetMatches(); S.decisions = {}; S.mapping = {}; save(KEY.mapping, S.mapping);
    if (L.ar.length && L.ar.map(function (a) { return a.toUpperCase(); }).indexOf(String(S.settings.arAccount || '').toUpperCase()) < 0) { S.settings.arAccount = L.ar[0]; save(KEY.settings, S.settings); }
  };
  var connect = function () {
    var code = String(S.link.code || '').replace(/\D/g, '');
    if (code.length !== 6) { S.link.state = 'error'; S.link.msg = 'Type the 6-digit LINK CODE shown in the connector window.'; render(); return; }
    S.link.state = 'busy'; S.link.msg = 'Reading customers, items, classes, accounts and terms from QuickBooks…'; render();
    link('/hello').then(function (h) {
      var v = parseFloat(h && h.version) || 0;
      void v; return link('/run', { code: code, action: 'lists' });
    }).then(function (full) {
      var q = B.listsFromQB(full); applyLists(q, 'QuickBooks (live)');
      S.link.state = 'ok'; S.link.msg = 'Connected' + (q.company ? ' to ' + q.company : '') + ': ' + q.customers.length.toLocaleString() + ' customers and jobs, ' + q.items.length + ' items, ' + q.classes.length + ' classes, ' + q.accounts.length + ' accounts read from QuickBooks.';
    }).catch(function (e) { S.link.state = 'error'; S.link.msg = e.message; }).then(render);
  };
  var sendLive = function (b) {
    var batch = B.toBatch(b.res.invoices, { company: S.lists.company });
    S.link.sending = true; S.link.result = null; S.link.state = 'busy'; S.link.msg = 'Sent to the connector. Answer its questions in the connector window (create missing names: Y or N; record: Y).'; render();
    link('/run', { code: String(S.link.code).replace(/\D/g, ''), action: 'apply', batchText: JSON.stringify(batch), yes: false }).then(function (r) {
      var by = {}; (r.items || []).forEach(function (x) { by[x.key] = x; });
      S.link.result = batch.invoices.map(function (bi, k) { var x = by[bi.key] || { status: 'Not answered', details: 'the connector did not report this invoice' }; return { inv: b.res.invoices[k], status: x.status === 'Ready' ? 'Not recorded' : x.status, txnId: x.txnId || '', details: x.details || '' }; });
      var stamp = new Date().toLocaleDateString('en-US'), rec = 0;
      S.link.result.forEach(function (x) { if (x.status === 'Recorded' || x.status === 'Already in QuickBooks') { if (x.status === 'Recorded') rec++; S.history.fps[B.fingerprint(x.inv)] = stamp; if (x.inv.docnum) S.history.docs[x.inv.docnum.toUpperCase()] = stamp; } });
      save(KEY.history, S.history);
      b.gs.forEach(function (g) { if (g.approved && g.name) S.aliases[g.key] = g.name; }); save(KEY.aliases, S.aliases);
      if (rec && b.res.nextNumber !== undefined && b.res.nextNumber !== null && String(b.res.nextNumber) !== '') { S.settings.startNumber = String(b.res.nextNumber); save(KEY.settings, S.settings); }
      S.link.state = 'ok'; S.link.msg = rec + ' invoice' + (rec === 1 ? '' : 's') + ' recorded in QuickBooks.';
    }).catch(function (e) { S.link.state = 'error'; S.link.msg = e.message; }).then(function () { S.link.sending = false; render(); });
  };

  /* ---------------- derived data ---------------- */
  var custSet = function () { var o = {}; S.lists.customers.forEach(function (c) { o[c.toUpperCase()] = 1; }); return o; };
  var itemMap = function () { var o = {}; S.lists.items.forEach(function (i) { o[i.name.toUpperCase()] = i; }); return o; };
  var classSet = function () { var o = {}; S.lists.classes.forEach(function (c) { o[c.toUpperCase()] = 1; }); return o; };
  var accSet = function () { var o = {}; (S.lists.accounts || []).forEach(function (a) { o[a.name.toUpperCase()] = a.type; }); return o; };
  var getIndex = function () { if (!S.index) S.index = B.buildIndex(S.lists.customers); return S.index; };
  var resetMatches = function () { S.index = null; S.matchCache = {}; };

  var records = function () {
    var all = [], skipped = [];
    S.sheets.forEach(function (sh) {
      if (!sh.include) return;
      var r = B.extractRecords(sh); all = all.concat(r.records); skipped = skipped.concat(r.skipped.map(function (s) { s.file = sh.file; return s; }));
    });
    return { records: all, skipped: skipped };
  };
  var matchFor = function (raw) {
    var k = B.aliasKey(raw);
    if (!S.matchCache[k]) S.matchCache[k] = S.lists.customers.length ? B.matchName(raw, getIndex(), S.aliases) : { status: 'none', match: null, score: 0, why: 'Load your QuickBooks customer list (step 1)', candidates: [] };
    return S.matchCache[k];
  };
  /** Unique client names with their rows, match and decision. */
  var groups = function (recs) {
    var by = {}, list = [];
    recs.forEach(function (r) {
      var k = B.aliasKey(r.rawName); if (!k) return;
      if (!by[k]) { by[k] = { key: k, raw: r.rawName, recs: [], total: 0 }; list.push(by[k]); }
      by[k].recs.push(r); by[k].total += r.amount;
    });
    list.forEach(function (g) {
      g.match = matchFor(g.raw);
      var d = S.decisions[g.key];
      if (d) { g.name = d.name; g.isNew = d.isNew; g.approved = !!d.confirmed; }
      else if (g.match.match) { g.name = g.match.match.full; g.isNew = false; g.approved = g.match.status === 'exact'; }
      else if (S.aliases[g.key] && S.lists.customers.length) { g.name = S.aliases[g.key]; g.isNew = true; g.approved = true; g.remembered = true; }
      else if ((S.settings.createMissing || /live/.test(S.lists.source || '')) && S.lists.customers.length && g.match.status === 'none') { g.name = B.clean(g.raw.toUpperCase()).replace(/:/g, '-'); g.isNew = true; g.approved = true; g.autoNew = true; }
      else { g.name = ''; g.isNew = false; g.approved = false; }
      g.state = g.approved ? 'ok' : g.match.status === 'none' && !g.name ? 'none' : 'likely';
    });
    return list;
  };
  var customerFor = function (gs) {
    var by = {}; gs.forEach(function (g) { by[g.key] = g; });
    return function (r) { var g = by[B.aliasKey(r.rawName)]; return g && g.approved ? { name: g.name, isNew: g.isNew } : { name: '', isNew: false }; };
  };
  var buildAll = function () {
    var rs = records(), gs = groups(rs.records);
    var items = {}; S.lists.items.forEach(function (i) { items[i.name.toUpperCase()] = { accnt: i.accnt, desc: i.desc }; });
    var mapping = {}; Object.keys(S.mapping).forEach(function (k) { mapping[k] = S.mapping[k]; });
    var res = B.buildInvoices(rs.records, { customerFor: customerFor(gs), mapping: mapping, items: items, settings: S.settings });
    var lists = { customers: custSet(), items: S.lists.items.length ? itemMap() : {}, classes: classSet(), accounts: accSet(), createMissing: !!S.settings.createMissing };
    var v = B.validate(res.invoices, lists, S.history);
    var missing = S.settings.createMissing ? B.missing(res.invoices, lists) : null;
    // whole-file problems: QuickBooks rejects every invoice whose customer, item or account it does not have, so the lists must be loaded to check them
    var listErrors = [], listWarnings = [];
    if (!S.lists.customers.length) listErrors.push('Your QuickBooks Customer list is not loaded, so customer names cannot be checked or matched. Load the Customer List .IIF export in step 1.');
    if (!S.lists.items.length) listErrors.push('Your QuickBooks Item list is not loaded, so items cannot be checked. Load the Item List .IIF export in step 1.');
    if (!S.lists.classes.length) listWarnings.push('Class list not loaded: classes are not checked.');
    if (S.settings.classMode === 'ask') listWarnings.push('Class is set to “choose in the connector window”: the .iif file has no class. Send through the connector to pick the class there, or choose a class in step 4.');
    if (!(S.lists.accounts || []).length) listWarnings.push('Chart of Accounts not loaded: the A/R account "' + (S.settings.arAccount || '') + '" and income accounts are not checked. QuickBooks rejects the file if an account name does not match exactly. Load the Chart of Accounts .IIF export in step 1 to check them.');
    else if (S.settings.arAccount && !accSet()[S.settings.arAccount.toUpperCase()]) {
      var ars = (S.lists.accounts || []).filter(function (a) { return a.type === 'AR'; }).map(function (a) { return a.name; });
      if (!S.settings.createMissing) listErrors.push('A/R account "' + S.settings.arAccount + '" is not in your Chart of Accounts.' + (ars.length ? ' Your A/R account' + (ars.length > 1 ? 's are: ' : ' is: ') + ars.join(', ') + ' (step 4).' : ''));
    }
    return { rs: rs, gs: gs, res: res, v: v, missing: missing, listErrors: listErrors, listWarnings: listWarnings };
  };
  var typesPresent = function (recs) { var o = {}; recs.forEach(function (r) { o[r.type || ''] = (o[r.type || ''] || 0) + 1; }); return o; };
  var ensureMapping = function (types) {
    var changed = false;
    Object.keys(types).forEach(function (t) {
      if (S.mapping[t]) return;
      var d = t ? B.defaultMapping(t, S.lists.items.map(function (i) { return i.name; }), S.lists.classes) : { item: '', cls: '' };
      S.mapping[t] = { item: d.item, cls: d.cls, desc: '' }; changed = true;
    });
    if (changed) save(KEY.mapping, S.mapping);
  };

  /* ---------------- file loading ---------------- */
  var readFile = function (f) { return new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(new Uint8Array(r.result)); }; r.onerror = function () { no(r.error); }; r.readAsArrayBuffer(f); }); };
  var sheetRows = function (ws) {
    if (!ws || !ws['!ref']) return [];
    var rg = X.utils.decode_range(ws['!ref']), rows = [];
    for (var r = rg.s.r; r <= rg.e.r; r++) {
      var row = [];
      for (var c = rg.s.c; c <= rg.e.c; c++) {
        var cell = ws[X.utils.encode_cell({ r: r, c: c })], v = '';
        if (cell) {
          if (cell.t === 'n' && cell.z && X.SSF.is_date(cell.z)) { var p = X.SSF.parse_date_code(cell.v); v = p ? p.y + '-' + ('0' + p.m).slice(-2) + '-' + ('0' + p.d).slice(-2) : cell.v; }
          else if (cell.t === 'd') v = cell.v;
          else if (cell.t === 'e') v = '';
          else v = cell.v === undefined ? '' : cell.v;
        }
        row.push(v);
      }
      rows.push(row);
    }
    return rows;
  };
  var addBilling = function (files) {
    var jobs = Array.prototype.map.call(files, function (f) {
      return readFile(f).then(function (bytes) {
        var wb = X.read(bytes, { type: 'array', cellNF: true, cellDates: false });
        var added = 0;
        wb.SheetNames.forEach(function (n) {
          if (/^(instructions|field reference|lists)$/i.test(n)) return;   // the template's helper tabs
          var rows = sheetRows(wb.Sheets[n]);
          if (!rows.some(function (r) { return r.some(function (c) { return c !== ''; }); })) return;
          var hr = B.findHeaderRow(rows);
          S.sheets = S.sheets.filter(function (s) { return !(s.file === f.name && s.name === n); });
          S.sheets.push({ file: f.name, name: n, rows: rows, headerRow: hr, roles: B.detectColumns(rows[hr] || [], rows.slice(hr + 1)), sheetType: B.returnType(n) || B.returnType(f.name.replace(/\.[^.]+$/, '')), include: true });
          added++;
        });
        return f.name + ': ' + added + ' sheet' + (added === 1 ? '' : 's');
      }).catch(function (e) { return f.name + ': could not read (' + e.message + ')'; });
    });
    Promise.all(jobs).then(function (msgs) { toast(msgs.join(' · ')); render(); });
  };
  var addLists = function (files) {
    var jobs = Array.prototype.map.call(files, function (f) {
      return readFile(f).then(function (bytes) {
        var L = S.lists, got = [];
        if (/\.iif$|\.txt$/i.test(f.name)) {
          var p = B.parseIIF(B.fromAnsi(bytes));
          if (p.CUST) {
            var vis = p.CUST.filter(function (c) { return c.HIDDEN !== 'Y'; });
            L.customers = vis.map(function (c) { return B.clean(c.NAME); }).filter(Boolean); L.hiddenCustomers = p.CUST.length - vis.length;
            var t = {}; p.CUST.forEach(function (c) { if (c.TERMS) t[B.clean(c.TERMS)] = 1; }); L.terms = Object.keys(t).sort();
            L.loaded.customers = today(); got.push(L.customers.length + ' customers'); resetMatches(); S.decisions = {}; L.source = 'IIF export';
          }
          if (p.INVITEM) {
            L.items = p.INVITEM.filter(function (i) { return i.HIDDEN !== 'Y'; }).map(function (i) { return { name: B.clean(i.NAME), type: i.INVITEMTYPE, accnt: B.clean(i.ACCNT), desc: B.clean(i.DESC) }; });
            L.loaded.items = today(); got.push(L.items.length + ' items');
          }
          if (p.CLASS) { L.classes = p.CLASS.filter(function (c) { return c.HIDDEN !== 'Y'; }).map(function (c) { return B.clean(c.NAME); }); L.loaded.classes = today(); got.push(L.classes.length + ' classes'); }
          if (p.ACCNT) {
            L.ar = p.ACCNT.filter(function (a) { return a.ACCNTTYPE === 'AR'; }).map(function (a) { return B.clean(a.NAME); });
            L.income = p.ACCNT.filter(function (a) { return /^(INC|EXINC)$/.test(a.ACCNTTYPE); }).map(function (a) { return B.clean(a.NAME); });
            L.accounts = p.ACCNT.filter(function (a) { return a.HIDDEN !== 'Y'; }).map(function (a) { return { name: B.clean(a.NAME), type: a.ACCNTTYPE }; });
            L.loaded.accounts = today(); got.push(p.ACCNT.length + ' accounts');
          }
          if (p.TERMS) { L.terms = p.TERMS.map(function (t) { return B.clean(t.NAME); }); got.push(L.terms.length + ' terms'); }
        } else {
          var wb = X.read(bytes, { type: 'array' }), names = [];
          wb.SheetNames.forEach(function (n) { names = names.concat(B.customersFromRows(sheetRows(wb.Sheets[n]))); });
          if (names.length) { L.customers = names; L.loaded.customers = today(); got.push(names.length + ' customers'); resetMatches(); }
        }
        return f.name + ': ' + (got.join(', ') || 'no customer, item or class list found');
      });
    });
    Promise.all(jobs).then(function (msgs) { save(KEY.lists, S.lists); S.mapping = {}; save(KEY.mapping, S.mapping); toast(msgs.join(' · ')); render(); })
      .catch(function (e) { toast('Could not read: ' + e.message); });
  };
  var download = function (name, data, type) {
    var blob = data instanceof Blob ? data : new Blob([data], { type: type || 'application/octet-stream' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  };
  var dropZone = function (el, input, cb) {
    el.addEventListener('click', function () { input.value = ''; input.click(); });
    el.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.value = ''; input.click(); } });
    el.addEventListener('dragover', function (e) { e.preventDefault(); el.classList.add('over'); });
    el.addEventListener('dragleave', function () { el.classList.remove('over'); });
    el.addEventListener('drop', function (e) { e.preventDefault(); el.classList.remove('over'); cb(e.dataTransfer.files); });
    input.onchange = function () { cb(input.files); };
  };

  /* ---------------- rendering ---------------- */
  var STEPS = ['Load files', 'Check columns', 'Match customers', 'Items & settings', 'Review & export'];
  var fillDatalists = function () {
    var opt = function (arr) { return arr.map(function (v) { return '<option value="' + esc(v) + '">'; }).join(''); };
    $('#dl-cust').innerHTML = opt(S.lists.customers);
    $('#dl-item').innerHTML = opt(S.lists.items.map(function (i) { return i.name; }));
    $('#dl-parent').innerHTML = opt(S.lists.customers.filter(function (c) { return c.indexOf(':') < 0; }));
    $('#dl-class').innerHTML = opt(S.lists.classes);
    $('#dl-ar').innerHTML = opt(S.lists.ar.length ? S.lists.ar : ['Accounts Receivable']);
    $('#dl-terms').innerHTML = opt(S.lists.terms.concat(['Due on receipt', 'Net 15', 'Net 30', 'Net 60']).filter(function (v, i, a) { return a.indexOf(v) === i; }));
    var inc = S.lists.income.length ? S.lists.income : S.lists.items.map(function (i) { return i.accnt; }).filter(function (v, i, a) { return v && a.indexOf(v) === i; });
    $('#dl-inc').innerHTML = opt(inc);
  };
  var render = function () {
    var b = buildAll(); S.lastBuild = b;
    ensureMapping(typesPresent(b.rs.records));
    var attention = b.gs.filter(function (g) { return !g.approved; }).length;
    $('#steps').innerHTML = STEPS.map(function (s, i) {
      var badge = i === 2 && attention ? '<span class="badge warn">' + attention + '</span>' : i === 4 && b.res.invoices.length ? '<span class="badge ' + (b.v.errors.length || b.listErrors.length ? 'bad' : 'ok') + '">' + b.res.invoices.length + '</span>' : '';
      return '<button type="button" data-step="' + (i + 1) + '"' + (S.step === i + 1 ? ' aria-current="step"' : '') + '><span class="n">' + (i + 1) + '</span>' + s + badge + '</button>';
    }).join('');
    var m = $('#main');
    m.innerHTML = [stepFiles, stepColumns, stepMatch, stepSettings, stepExport][S.step - 1](b);
    var nav = '<div class="footer-nav">' + (S.step > 1 ? '<button class="btn" type="button" data-go="' + (S.step - 1) + '">← Back</button>' : '<span></span>') +
      (S.step < 5 ? '<button class="btn primary" type="button" data-go="' + (S.step + 1) + '">Next: ' + STEPS[S.step] + ' →</button>' : '') + '</div>';
    m.insertAdjacentHTML('beforeend', nav);
    wire(b);
  };

  var stepFiles = function () {
    var L = S.lists;
    var listRow = function (label, n, when, extra) { return '<tr><td>' + label + '</td><td class="num">' + (n ? n.toLocaleString() : '<span class="badge warn">not loaded</span>') + '</td><td class="muted">' + (when ? 'loaded ' + esc(when) : '') + (extra || '') + '</td></tr>'; };
    var lk = S.link;
    var connectPanel = '<section class="panel"><h2>Connect to QuickBooks Desktop <span class="badge info">recommended</span></h2>' +
      '<p class="hint">Reads your customers, jobs, items, classes, accounts and terms straight from the open company file, so every name matches exactly what QuickBooks has, and later records the invoices for you. Nothing leaves this computer.</p>' +
      '<ol class="hint" style="margin:0 0 10px 18px;padding:0"><li>Open QuickBooks Desktop with your company file.</li>' +
      '<li>Start the connector: <button class="btn small" type="button" id="openConn">Open connector</button> (after the first run), or <button class="btn small" type="button" id="dlConn">Download connector</button> (a .zip). Right-click it, choose <b>Extract All</b>, then double-click <b>QuickBooks Connector.cmd</b> in the extracted folder. First run: Windows may warn about a downloaded file (More info › Run anyway), and QuickBooks asks to allow “Billing Invoice Connector”: choose “Yes, always”.</li>' +
      '<li>Type the 6-digit <b>LINK CODE</b> the connector window shows:</li></ol>' +
      '<div class="row"><input type="text" id="linkCode" inputmode="numeric" maxlength="7" placeholder="123456" value="' + esc(lk.code) + '" style="width:120px;font-size:16px;letter-spacing:2px" aria-label="Link code">' +
      '<button class="btn primary" type="button" id="linkGo"' + (lk.state === 'busy' ? ' disabled' : '') + '>' + (lk.state === 'ok' ? 'Read lists again' : 'Connect and read lists') + '</button>' +
      (lk.msg ? '<span class="badge ' + (lk.state === 'ok' ? 'ok' : lk.state === 'error' ? 'bad' : 'info') + '" style="white-space:normal">' + esc(lk.msg) + '</span>' : '') + '</div></section>';
    return connectPanel + '<section class="panel"><div class="grid2">' +
      '<div><h2>1. Billing data</h2><p class="hint">Your Excel or CSV files of fees to bill (any layout, any number of sheets), or the filled QuickBooks Invoice Template.</p>' +
      '<div class="drop" id="dropBilling" tabindex="0" role="button">Drop files here or <b>choose files</b><div class="hint">.xlsx · .xls · .csv</div></div>' +
      (S.sheets.length ? '<table class="t" style="margin-top:12px"><tr><th>File</th><th>Sheet</th><th class="num">Rows</th><th></th></tr>' + S.sheets.map(function (s, i) {
        return '<tr><td>' + esc(s.file) + '</td><td>' + esc(s.name) + '</td><td class="num">' + Math.max(0, s.rows.length - s.headerRow - 1) + '</td><td><button class="btn small" type="button" data-rmsheet="' + i + '">Remove</button></td></tr>';
      }).join('') + '</table>' : '') + '</div>' +
      '<div><h2>2. QuickBooks lists' + (L.source ? ' <span class="badge ' + (/live/.test(L.source) ? 'ok' : '') + '">from ' + esc(L.source) + '</span>' : '') + '</h2><p class="hint">Filled by <b>Connect</b> above. Without the connector: in QuickBooks Desktop: File › Utilities › Export › Lists to IIF Files. Export the Customer, Item and Class lists (one file or several), and the Chart of Accounts (recommended: it lets the tool check the A/R and income account names QuickBooks will look for). They are kept in this browser, so you load them once and refresh when you add customers.</p>' +
      '<div class="drop" id="dropLists" tabindex="0" role="button">Drop .IIF exports here or <b>choose files</b><div class="hint">.iif · or a customer list .csv / .xlsx</div></div>' +
      '<table class="t" style="margin-top:12px"><tr><th>List</th><th class="num">Count</th><th></th></tr>' +
      listRow('Customers &amp; jobs', L.customers.length, L.loaded.customers, L.hiddenCustomers ? ' · ' + L.hiddenCustomers + ' inactive skipped' : '') +
      listRow('Items', L.items.length, L.loaded.items) + listRow('Classes', L.classes.length, L.loaded.classes) + listRow('Chart of Accounts', (L.accounts || []).length, L.loaded.accounts) +
      '</table>' + (L.customers.length || L.items.length ? '<div class="row" style="margin-top:8px"><button class="btn small" type="button" id="clearLists">Clear QuickBooks lists</button></div>' : '') +
      '</div></div></section>' +
      '<section class="panel"><h2>Remembered matches</h2><p class="hint">Every customer you confirm is remembered, so the same client name matches automatically next time. ' + Object.keys(S.aliases).length + ' remembered.</p>' +
      '<div class="row"><button class="btn small" type="button" id="aliasExport">Export remembered matches</button><button class="btn small" type="button" id="aliasImport">Import…</button><button class="btn small" type="button" id="aliasClear">Forget all</button></div></section>';
  };

  var stepColumns = function (b) {
    if (!S.sheets.length) return '<section class="panel"><h2>Check columns</h2><div class="msg info">Load a billing file in step 1 first.</div></section>';
    var roleOpts = function (sel) { return '<option value="">— ignore —</option>' + B.ROLES.filter(function (r) { return r.key !== 'check'; }).map(function (r) { return '<option value="' + r.key + '"' + (sel === r.key ? ' selected' : '') + '>' + esc(r.label) + '</option>'; }).join(''); };
    var typeOpts = function (sel) { return '<option value="">— none / from a column —</option>' + B.RETURN_TYPES.map(function (t) { return '<option value="' + esc(t.key) + '"' + (sel === t.key ? ' selected' : '') + '>' + esc(t.label) + '</option>'; }).join(''); };
    var skipped = b.rs.skipped;
    return '<section class="panel"><h2>Check columns</h2><p class="hint">The tool guessed what each column holds. Fix any column with the dropdown above it. A sheet needs a client name and an amount; the return type can come from a column or from the sheet.</p>' +
      S.sheets.map(function (s, i) {
        var hdr = s.rows[s.headerRow] || [], ncol = Math.max(hdr.length, s.roles.length), data = s.rows.slice(s.headerRow + 1, s.headerRow + 7);
        var need = (s.roles.indexOf('name') < 0 && !(s.roles.indexOf('first') >= 0 && s.roles.indexOf('last') >= 0)) ? 'no client name column' : s.roles.indexOf('amount') < 0 && !(s.roles.indexOf('qty') >= 0 && s.roles.indexOf('rate') >= 0) ? 'no amount column' : '';
        var n = b.rs.records.filter(function (r) { return r.sheet === s.name && r.file === s.file; }).length;
        var cols = []; for (var c = 0; c < ncol; c++) cols.push(c);
        return '<div class="sheet' + (s.include ? '' : ' off') + '"><div class="head">' +
          '<label><input type="checkbox" data-inc="' + i + '"' + (s.include ? ' checked' : '') + '> <span class="name">' + esc(s.name) + '</span></label><span class="muted">' + esc(s.file) + '</span>' +
          '<label class="muted">Header row <input type="number" min="1" style="width:64px" data-hr="' + i + '" value="' + (s.headerRow + 1) + '"></label>' +
          '<label class="muted">Return type for this sheet <select data-stype="' + i + '">' + typeOpts(s.sheetType) + '</select></label>' +
          '<span class="grow"></span>' + (need ? '<span class="badge bad">' + need + '</span>' : '<span class="badge ok">' + n + ' rows to bill</span>') + '</div>' +
          '<div class="body"><table class="t"><tr>' + cols.map(function (c) { return '<th><select aria-label="Column ' + (c + 1) + ' holds" data-role="' + i + ':' + c + '">' + roleOpts(s.roles[c] || '') + '</select><div class="muted" style="font-weight:400;margin-top:3px">' + esc(B.cleanHeader(hdr[c]) || '(no header)') + '</div></th>'; }).join('') + '</tr>' +
          data.map(function (r) { return '<tr>' + cols.map(function (c) { var v = r[c]; return '<td>' + esc(v instanceof Date ? v.toLocaleDateString() : v) + '</td>'; }).join('') + '</tr>'; }).join('') + '</table></div></div>';
      }).join('') +
      (skipped.length ? '<h3>Rows left out (' + skipped.length + ')</h3><div class="scroll" style="max-height:220px"><table class="t"><tr><th>Sheet</th><th>Row</th><th>Client</th><th>Why</th></tr>' + skipped.map(function (s) { return '<tr><td>' + esc(s.sheet) + '</td><td>' + s.row + '</td><td>' + esc(s.name || '') + '</td><td>' + esc(s.reason) + '</td></tr>'; }).join('') + '</table></div>' : '') +
      '</section>';
  };

  var stepMatch = function (b) {
    if (!b.gs.length) return '<section class="panel"><h2>Match customers</h2><div class="msg info">No billing rows yet. Load a billing file in step 1 and check its columns in step 2.</div></section>';
    var gs = b.gs, cnt = { attention: 0, likely: 0, none: 0, ok: 0 };
    gs.forEach(function (g) { cnt[g.state]++; if (!g.approved) cnt.attention++; });
    var f = S.filter, shown = gs.filter(function (g) { return f === 'all' || (f === 'attention' ? !g.approved : g.state === f); });
    var order = { none: 0, likely: 1, ok: 2 }; shown.sort(function (a, b2) { return order[a.state] - order[b2.state] || a.raw.localeCompare(b2.raw); });
    var cs = custSet();
    var bulk = gs.filter(function (g) { return !g.approved && g.name && !g.isNew && g.match.score >= 85 && !S.decisions[g.key]; }).length;
    return '<section class="panel"><h2>Match customers</h2><p class="hint">Each client name from your files, matched to your QuickBooks customers and jobs. Exact matches are approved automatically. Confirm the likely ones, and choose a customer (or create one) for the rest. Type in the box to search all ' + S.lists.customers.length.toLocaleString() + ' customers and jobs.</p>' +
      (S.lists.customers.length ? '' : '<div class="msg warn">Your QuickBooks customer list is not loaded, so nothing can be matched. Load it in step 1.</div>') +
      '<div class="stat"><div><b>' + gs.length + '</b>client names</div><div><b style="color:var(--ok)">' + cnt.ok + '</b>approved</div><div><b style="color:#b07d00">' + cnt.likely + '</b>to confirm</div><div><b style="color:var(--bad)">' + cnt.none + '</b>no match</div></div>' +
      '<div class="row"><div class="filters" role="group" aria-label="Show">' + [['attention', 'Needs attention (' + cnt.attention + ')'], ['likely', 'Likely (' + cnt.likely + ')'], ['none', 'No match (' + cnt.none + ')'], ['ok', 'Approved (' + cnt.ok + ')'], ['all', 'All (' + gs.length + ')']].map(function (x) { return '<button type="button" data-filter="' + x[0] + '" aria-pressed="' + (f === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div><span class="grow"></span>' +
      (cnt.none && S.lists.customers.length ? '<button class="btn small" type="button" id="bulkNew">Create all ' + cnt.none + ' unmatched as new customers</button>' : '') +
      (bulk ? '<button class="btn small" type="button" id="bulkOk">Confirm all ' + bulk + ' likely matches scoring 85+</button>' : '') + '</div>' +
      (shown.length ? '<div class="scroll"><table class="t"><tr><th style="width:24%">Name in your file</th><th class="num">Rows</th><th class="num">Amount</th><th style="width:40%">QuickBooks customer:job</th><th>Score</th><th></th></tr>' + shown.map(function (g) {
        var inList = g.name && cs[g.name.toUpperCase()];
        var badge = g.approved ? (g.isNew ? '<span class="badge info">new customer</span>' : '<span class="badge ok">approved</span>') : g.match.status === 'none' && !g.name ? '<span class="badge bad">no match</span>' : '<span class="badge warn">' + g.match.score + '%</span>';
        var others = g.match.candidates.filter(function (c) { return c.full !== g.name; }).slice(0, 3);
        return '<tr class="st-' + g.state + '"><td><b>' + esc(g.raw) + '</b><div class="cands">' + esc(g.recs.map(function (r) { return r.sheet; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).join(', ')) + '</div></td>' +
          '<td class="num">' + g.recs.length + '</td><td class="num">' + fmt(g.total) + '</td>' +
          '<td><input type="text" class="wide" list="dl-cust" data-cust="' + esc(g.key) + '" value="' + esc(g.name) + '" placeholder="Search customers or type a new name" aria-label="QuickBooks customer for ' + esc(g.raw) + '">' +
          (g.name && !inList && S.lists.customers.length ? '<div class="cands"><span class="new-tag">Not in QuickBooks: will be created as a new customer.</span> For a job use PARENT:JOB.</div>' : '') +
          (g.match.match && !g.approved && g.name === g.match.match.full ? '<div class="cands">' + esc(g.match.why) + '</div>' : '') +
          (others.length && !g.approved ? '<div class="cands">Other close names: ' + others.map(function (c) { return '<a data-pick="' + esc(g.key) + '" data-name="' + esc(c.full) + '">' + esc(c.full) + '</a> (' + c.score + '%)'; }).join(' · ') + '</div>' : '') +
          (S.lists.customers.length && ((!g.approved && (!g.name || !inList)) || (g.approved && g.isNew)) ? '<div class="newbox"><label><input type="checkbox" data-new="' + esc(g.key) + '"' + (g.approved && g.isNew ? ' checked' : '') + '> <b>Create as new customer in QuickBooks</b></label>' +
            (g.approved && g.isNew ? ' <span class="cands">as ' + esc(g.name) + '</span>' : ' <input type="text" list="dl-parent" data-parent="' + esc(g.key) + '" placeholder="Under group (optional)" aria-label="Parent customer for ' + esc(g.raw) + '" style="width:220px">') + '</div>' : '') + '</td>' +
          '<td>' + badge + '</td><td>' + (g.approved ? '<button class="btn small" type="button" data-unok="' + esc(g.key) + '">Change</button>' : '<button class="btn small ok" type="button" data-ok="' + esc(g.key) + '"' + (g.name ? '' : ' disabled') + '>' + (g.name && !inList && S.lists.customers.length ? 'Create' : 'Confirm') + '</button>') + '</td></tr>';
      }).join('') + '</table></div>' : '<div class="msg ok">Nothing here. ' + (f === 'attention' ? 'Every client name is approved.' : '') + '</div>') +
      '</section>';
  };

  /** Class dropdown filled from the QuickBooks class list; a typed name stays possible through "New class…". */
  var classPick = function (k, val) {
    var L = S.lists.classes, known = classSet();
    if (!L.length || S.newCls[k] || (val && !known[val.toUpperCase()])) {
      return '<input type="text" list="dl-class" data-map="' + esc(k) + ':cls" value="' + esc(val) + '" placeholder="Class">' +
        (val && L.length && !known[val.toUpperCase()] ? '<div class="cands"><span class="new-tag">New class</span> · <a href="#" data-clspick="' + esc(k) + '">pick from QuickBooks</a></div>' : L.length ? '<div class="cands"><a href="#" data-clspick="' + esc(k) + '">pick from QuickBooks</a></div>' : '');
    }
    return '<select data-map="' + esc(k) + ':cls" aria-label="Class for ' + esc(k || 'rows without a return type') + '"><option value="">(no class)</option>' +
      L.map(function (c) { return '<option' + (c.toUpperCase() === (val || '').toUpperCase() ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') +
      '<option value="__new">New class…</option></select>';
  };
  var stepSettings = function (b) {
    var st = S.settings, types = typesPresent(b.rs.records), items = itemMap();
    var keys = Object.keys(types).sort(function (a, c) { return (a === '') - (c === '') || a.localeCompare(c); });
    var byType = (st.classMode || 'type') === 'type';
    var typeLabel = function (k) { var t = B.RETURN_TYPES.filter(function (x) { return x.key === k; })[0]; return t ? t.label : k || '(no return type found)'; };
    var mapRows = keys.map(function (k) {
      var mp = S.mapping[k] || { item: '', cls: '', desc: '' }, it = items[(mp.item || '').toUpperCase()];
      var year = st.yearMode === 'none' ? '' : st.yearMode === 'fixed' ? st.fixedYear : (st.yearMode === 'same' ? new Date().getFullYear() : new Date().getFullYear() - 1);
      var preview = st.descMode === 'none' ? '(no description)' : B.describe(mp.desc || (it && it.desc) || ((k || 'Tax') + ' tax return preparation for {year}'), year, k);
      return '<tr><td><b>' + esc(typeLabel(k)) + '</b><div class="cands">' + types[k] + ' rows</div></td>' +
        '<td><input type="text" list="dl-item" data-map="' + esc(k) + ':item" value="' + esc(mp.item) + '" placeholder="Item"></td>' +
        (byType ? '<td>' + classPick(k, mp.cls) + '</td>' : '') +
        '<td><input type="text" list="dl-inc" data-map="' + esc(k) + ':accnt" value="' + esc(mp.accnt || '') + '" placeholder="' + esc(it ? (it.accnt || 'Income account') : 'Income account') + '">' + (mp.item && S.lists.items.length && !it ? '<div class="cands"><span class="new-tag">New item</span>' + (mp.accnt || st.defaultIncome ? '' : ': needs an income account') + '</div>' : '') + '</td>' +
        '<td><input type="text" class="wide" data-map="' + esc(k) + ':desc" value="' + esc(mp.desc) + '" placeholder="' + esc(it && it.desc ? 'Item description: ' + it.desc : 'e.g. Tax return preparation for {year}') + '"><div class="cands">Line reads: “' + esc(preview) + '”' + (it ? ' · income account ' + esc(it.accnt || '—') : '') + '</div></td></tr>';
    }).join('');
    var radio = function (name, val, label) { return '<label><input type="radio" name="' + name + '" value="' + val + '"' + (String(st[name]) === String(val) ? ' checked' : '') + '> ' + label + '</label>'; };
    var hasDocCol = b.rs.records.some(function (r) { return r.docnum; });
    var CL = S.lists.classes;
    var classInfo = CL.length ? '<span class="hint"><span class="badge ok">' + CL.length + ' class' + (CL.length === 1 ? '' : 'es') + ' in QuickBooks</span> ' + esc(CL.slice(0, 12).join(', ')) + (CL.length > 12 ? ', …' : '') + '</span>' : '<span class="hint"><span class="badge warn">class list not loaded</span> Connect in step 1 to read your classes from QuickBooks.</span>';
    var oneSel = CL.length ? '<select data-set="oneClass" aria-label="Class for all invoices"><option value="">Choose…</option>' + CL.map(function (c) { return '<option' + (c.toUpperCase() === (st.oneClass || '').toUpperCase() ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + (st.oneClass && !classSet()[st.oneClass.toUpperCase()] ? '<option selected>' + esc(st.oneClass) + '</option>' : '') + '</select>'
      : '<input type="text" list="dl-class" data-set="oneClass" value="' + esc(st.oneClass || '') + '" placeholder="Class" style="width:180px">';
    if (st.classMode === 'one' && !st.oneClass) oneSel += ' <span class="badge bad">choose a class</span>';
    return '<section class="panel"><h2>Return type → QuickBooks item' + (byType ? ' and class' : '') + '</h2><p class="hint">Each billing row becomes an invoice line with this item and class. A name that is not in your lists is created when “Create anything missing” is on. Leave Income account blank to use the item\'s own account. Leave Description blank to use the item\'s own description; "For CY" gets the tax year added. You can also write your own with {year} and {type}. A column in your file for item, class or description overrides these.</p>' +
      (keys.length ? '<table class="t"><tr><th>Return type</th><th>Item</th>' + (byType ? '<th>Class</th>' : '') + '<th>Income account</th><th>Description</th></tr>' + mapRows + '</table>' : '<div class="msg info">No billing rows yet.</div>') + '</section>' +
      '<section class="panel"><h2>Invoice settings</h2><p class="hint">Saved in this browser for next time.</p><div class="kv">' +
      '<label>Missing in QuickBooks</label><div class="radio"><label><input type="checkbox" data-setb="createMissing"' + (st.createMissing ? ' checked' : '') + '> <b>Create anything missing in QuickBooks</b></label><span class="hint">Customers, jobs (and their parent), items, classes and income accounts that are not in your loaded lists are added to the top of the .iif, so one import creates them and the invoices. Unmatched client names become new customers automatically. Nothing is created from a list you did not load.</span></div>' +
      '<label>Class</label><div class="radio">' + classInfo +
        radio('classMode', 'type', 'By return type: pick a class for each return type in the table above') +
        radio('classMode', 'one', 'One class for all invoices: ' + oneSel) +
        radio('classMode', 'ask', 'Choose in the connector window when sending (it lists the classes in QuickBooks)') +
        radio('classMode', 'none', 'Off: no class on these invoices') +
        '<span class="hint">A Class column in your file is used only with “By return type”.</span></div>' +
      '<label>Invoice number</label><div class="radio">' + radio('invMode', 'column', 'Use the Invoice # column in my file' + (hasDocCol ? ' <span class="badge ok">found</span>' : ' <span class="badge">not in these files</span>')) + radio('invMode', 'start', 'Number them myself from a starting number') + radio('invMode', 'blank', 'Leave blank (QuickBooks invoices will have no number)') + '</div>' +
      (st.invMode === 'column' ? '<label>When a row has no Invoice #</label><div class="radio">' + radio('fallback', 'blank', 'Leave blank') + radio('fallback', 'start', 'Number it from the starting number') + '</div>' : '') +
      (st.invMode === 'start' || (st.invMode === 'column' && st.fallback === 'start') ? '<label for="sStart">Starting number</label><div class="row"><input type="text" id="sStart" data-set="startNumber" value="' + esc(st.startNumber) + '" placeholder="e.g. 5001 or INV-0101" style="width:180px"><span class="hint">Your next unused QuickBooks invoice number. Counts up and is remembered after each export.</span></div>' : '') +
      '<label>Tax year in descriptions</label><div class="radio">' + radio('yearMode', 'minus1', 'Invoice date year minus 1 (a return billed in 2026 is for 2025)') + radio('yearMode', 'same', 'Same year as the invoice date') + radio('yearMode', 'fixed', 'This year: <input type="number" min="1990" max="2100" data-set="fixedYear" value="' + esc(st.fixedYear) + '" style="width:90px">' + (st.yearMode === 'fixed' && !(+st.fixedYear >= 1990 && +st.fixedYear <= 2100) ? ' <span class="badge bad">enter a year like 2025</span>' : '')) + radio('yearMode', 'none', 'Off: don\'t add a tax year') +
      '<label><input type="checkbox" data-setb="useYearColumn"' + (st.useYearColumn ? ' checked' : '') + '> Use a Tax Year column when my file has one</label></div>' +
      '<label>Line description</label><div class="radio">' + radio('descMode', 'item', 'On: item description (or the text in the table above)') + radio('descMode', 'none', 'Off: leave invoice lines without a description') + '</div>' +
      '<label for="sAR">A/R account</label><input type="text" id="sAR" list="dl-ar" data-set="arAccount" value="' + esc(st.arAccount) + '">' +
      '<label for="sInc">Income account if an item has none</label><input type="text" id="sInc" list="dl-inc" data-set="defaultIncome" value="' + esc(st.defaultIncome) + '" placeholder="Normally blank: each item\'s own income account is used">' +
      '<label for="sTerms">Terms</label><input type="text" id="sTerms" list="dl-terms" data-set="terms" value="' + esc(st.terms) + '" placeholder="Off (blank) = customer\'s default terms">' +
      '<label for="sDate">Date for rows without one</label><input type="date" id="sDate" data-set="defaultDate" value="' + esc(st.defaultDate) + '">' +
      '<label>Rows to invoices</label><div class="radio">' + radio('combine', 'row', 'One invoice per row') + radio('combine', 'customerDate', 'Combine rows for the same customer and date into one invoice') + '<span class="hint">Rows with the same Invoice # always become one invoice.</span></div>' +
      '<label for="sMsg">Customer message</label><input type="text" id="sMsg" class="wide" data-set="customerMessage" value="' + esc(st.customerMessage) + '" placeholder="Off (blank). Text printed on every invoice must exist in QuickBooks">' +
      '<label>Flags</label><div class="radio"><label><input type="checkbox" data-setb="toPrint"' + (st.toPrint ? ' checked' : '') + '> Mark invoices “To be printed”</label><label><input type="checkbox" data-setb="toSend"' + (st.toSend ? ' checked' : '') + '> Mark invoices “To be e-mailed”</label>' +
      '<label><input type="checkbox" data-setb="newCustomers"' + (st.newCustomers ? ' checked' : '') + '> Add new customers to the .iif file</label></div>' +
      '</div></section>';
  };

  /** Ready to send through the connector: names QuickBooks does not have are not problems there, the connector asks to create them. */
  var liveErrors = function (b) {
    return B.validate(b.res.invoices, { customers: custSet(), items: S.lists.items.length ? itemMap() : {}, classes: classSet(), accounts: accSet(), createMissing: true }, S.history).errors;
  };
  var liveReady = function (b, pending) { return b.res.invoices.length && !pending && !liveErrors(b).length && S.lists.customers.length; };
  var livePanel = function (b, pending) {
    var lk = S.link, ok = liveReady(b, pending);
    var res = lk.result ? '<div class="scroll" style="max-height:300px;margin-top:8px"><table class="t"><tr><th>Invoice #</th><th>Customer</th><th class="num">Amount</th><th>Result</th><th>Details</th></tr>' + lk.result.map(function (x) {
      var c = x.status === 'Recorded' ? 'ok' : x.status === 'Already in QuickBooks' ? 'info' : 'bad';
      return '<tr><td>' + esc(x.inv.docnum || '—') + '</td><td>' + esc(x.inv.customer) + '</td><td class="num">' + fmt(x.inv.total) + '</td><td><span class="badge ' + c + '">' + esc(x.status) + '</span></td><td class="muted">' + esc(x.details) + '</td></tr>';
    }).join('') + '</table></div>' : '';
    if (lk.state !== 'ok' && !lk.result && lk.state !== 'busy') return '<div class="msg info"><b>Send straight to QuickBooks:</b> connect in <a href="#" data-go="1">step 1</a> and this tool records the invoices through the connector. It checks each name against QuickBooks, asks before creating any missing customer, item or class (or skip it), and skips invoices already there.</div>';
    return '<h3>Send straight to QuickBooks</h3><p class="hint">The connector checks every invoice against QuickBooks, asks in its window before creating a missing customer, job, item or class (answer N to skip), skips invoices already in QuickBooks, and asks once more before recording.' + (S.settings.classMode === 'ask' ? ' It will list the classes in QuickBooks and ask which class these invoices go in.' : '') + ' Back up the company file first.</p>' +
      '<div class="row"><button class="btn primary" type="button" id="sendLive"' + (ok && !lk.sending ? '' : ' disabled') + '>Send ' + b.res.invoices.length + ' invoice' + (b.res.invoices.length === 1 ? '' : 's') + ' to QuickBooks</button>' +
      (lk.msg ? '<span class="badge ' + (lk.state === 'ok' ? 'ok' : lk.state === 'error' ? 'bad' : 'info') + '" style="white-space:normal">' + esc(lk.msg) + '</span>' : '') + '</div>' + res;
  };
  var createdPanel = function (mk) {
    var parts = [['Accounts', mk.accounts.map(function (a) { return a.name + (a.type === 'AR' ? ' (A/R)' : ' (income)'); })], ['Classes', mk.classes], ['Items', mk.items.map(function (i) { return i.name + (i.accnt ? ' → ' + i.accnt : ''); })], ['Customers & jobs', mk.customers]]
      .filter(function (p) { return p[1].length; });
    if (!parts.length) return '<div class="msg info">Create anything missing is on. Everything these invoices use is already in your QuickBooks lists.</div>';
    return '<div class="msg info"><b>Will be created in QuickBooks by this file:</b><ul>' + parts.map(function (p) { return '<li><b>' + p[0] + ' (' + p[1].length + '):</b> ' + p[1].map(esc).join(', ') + '</li>'; }).join('') + '</ul></div>';
  };
  var stepExport = function (b) {
    var inv = b.res.invoices, v = b.v, pending = b.gs.filter(function (g) { return !g.approved; }).length;
    if (!inv.length) return '<section class="panel"><h2>Review &amp; export</h2><div class="msg info">No invoices yet. Load billing files and QuickBooks lists first.</div></section>';
    var errBy = {}, warnBy = {};
    v.errors.forEach(function (e) { (errBy[e.index] = errBy[e.index] || []).push(e.msg); });
    v.warnings.forEach(function (e) { (warnBy[e.index] = warnBy[e.index] || []).push(e.msg); });
    var total = inv.reduce(function (s, i) { return s + i.total; }, 0), news = inv.filter(function (i) { return i.isNew; }).map(function (i) { return i.customer; }).filter(function (x, i, a) { return a.indexOf(x) === i; });
    var lines = inv.reduce(function (s, i) { return s + i.lines.length; }, 0);
    var ready = !v.errors.length && !pending && !b.listErrors.length;
    var rows = inv.map(function (i, k) {
      var cls = errBy[k] ? 'st-none' : warnBy[k] ? 'st-likely' : 'st-ok';
      return i.lines.map(function (l, j) {
        return '<tr class="' + cls + '"><td>' + (j ? '' : esc(i.docnum || '—') + (i.docFrom === 'auto' ? ' <span class="badge">auto</span>' : '')) + '</td><td>' + (j ? '' : esc(B.qbDate(i.date))) + '</td>' +
          '<td>' + (j ? '' : esc(i.customer || '(not chosen)') + (i.isNew ? ' <span class="new-tag">NEW</span>' : '')) + '</td><td>' + esc(l.item) + '</td><td>' + esc(l.cls) + '</td><td>' + esc(l.desc) + '</td><td class="num">' + fmt(l.amount) + '</td>' +
          '<td>' + (j ? '' : (errBy[k] || []).map(function (m) { return '<div class="badge bad" style="white-space:normal">' + esc(m) + '</div>'; }).join('') + (warnBy[k] || []).map(function (m) { return '<div class="badge warn" style="white-space:normal">' + esc(m) + '</div>'; }).join('')) + '</td></tr>';
      }).join('');
    }).join('');
    return '<section class="panel"><h2>Review &amp; export</h2>' +
      '<div class="stat"><div><b>' + inv.length + '</b>invoices</div><div><b>' + lines + '</b>lines</div><div><b>' + fmt(total) + '</b>total</div><div><b>' + news.length + '</b>new customers</div><div><b style="color:' + (v.errors.length ? 'var(--bad)' : 'var(--ok)') + '">' + v.errors.length + '</b>problems</div><div><b style="color:var(--warn)">' + v.warnings.length + '</b>warnings</div></div>' +
      (b.listErrors.length ? '<div class="msg bad"><b>Can\'t export yet:</b><ul>' + b.listErrors.map(function (m) { return '<li>' + esc(m) + '</li>'; }).join('') + '</ul></div>' : '') +
      (b.listWarnings.length ? '<div class="msg warn"><ul style="margin:0">' + b.listWarnings.map(function (m) { return '<li>' + esc(m) + '</li>'; }).join('') + '</ul></div>' : '') +
      (pending ? '<div class="msg warn">' + pending + ' client name' + (pending === 1 ? ' is' : 's are') + ' not approved yet. Their rows are left out until you confirm them in <a href="#" data-go="3">Match customers</a>.</div>' : '') +
      (v.errors.length ? '<div class="msg bad"><b>Fix these before exporting:</b><ul>' + v.errors.slice(0, 12).map(function (e) { return '<li>' + esc((e.inv.customer || '(no customer)') + ' ' + (e.inv.docnum ? '#' + e.inv.docnum : '') + ': ' + e.msg) + '</li>'; }).join('') + (v.errors.length > 12 ? '<li>…and ' + (v.errors.length - 12) + ' more (see the table)</li>' : '') + '</ul></div>' : '') +
      (ready ? '<div class="msg ok">All checks passed. <b>Back up your QuickBooks company file first</b>, then import with File › Utilities › Import › IIF Files.' + (v.warnings.length ? ' Look over the ' + v.warnings.length + ' warning' + (v.warnings.length === 1 ? '' : 's') + ' below.' : '') + '</div>' : '') +
      (b.missing ? createdPanel(b.missing) : news.length && S.settings.newCustomers ? '<div class="msg info">New customers added to the file: ' + news.map(esc).join(', ') + '</div>' : '') +
      livePanel(b, pending) +
      '<h3>Or import a file</h3><div class="row" style="margin:6px 0 10px"><button class="btn' + (S.link.state === 'ok' ? '' : ' primary') + '" type="button" id="dlIIF"' + (ready ? '' : ' disabled') + '>Download QuickBooks .iif</button>' +
      
      '<button class="btn" type="button" id="dlTpl">Download as Invoice Template (.xlsx)</button><button class="btn" type="button" id="dlLog">Download review log (.csv)</button>' +
      '<span class="grow"></span><button class="btn small" type="button" id="showIIF">Preview .iif text</button></div><div id="iifPrev"></div>' +
      '<div class="scroll"><table class="t"><tr><th>Invoice #</th><th>Date</th><th>Customer:Job</th><th>Item</th><th>Class</th><th>Description</th><th class="num">Amount</th><th>Checks</th></tr>' + rows + '</table></div></section>';
  };

  /* ---------------- events ---------------- */
  var decide = function (key, name, confirmed) {
    name = B.clean(name);
    var isNew = !!name && !!S.lists.customers.length && !custSet()[name.toUpperCase()];
    var hit = S.lists.customers.filter(function (c) { return c.toUpperCase() === name.toUpperCase(); })[0];
    if (hit) name = hit;
    S.decisions[key] = { name: name, isNew: isNew, confirmed: !!confirmed && !!name };
    if (confirmed && name && S.lists.customers.length) { S.aliases[key] = name; save(KEY.aliases, S.aliases); }
  };
  var wire = function (b) {
    $$('[data-step]').forEach(function (el) { el.onclick = function () { S.step = +el.dataset.step; render(); window.scrollTo(0, 0); }; });
    $$('[data-go]').forEach(function (el) { el.onclick = function (e) { e.preventDefault(); S.step = +el.dataset.go; render(); window.scrollTo(0, 0); }; });
    if ($('#dropBilling')) dropZone($('#dropBilling'), $('#fileBilling'), addBilling);
    if ($('#dropLists')) dropZone($('#dropLists'), $('#fileLists'), addLists);
    $$('[data-rmsheet]').forEach(function (el) { el.onclick = function () { S.sheets.splice(+el.dataset.rmsheet, 1); render(); }; });
    if ($('#clearLists')) $('#clearLists').onclick = function () { S.lists = { customers: [], items: [], classes: [], ar: [], income: [], terms: [], hiddenCustomers: 0, loaded: {} }; save(KEY.lists, S.lists); resetMatches(); fillDatalists(); render(); };
    if ($('#aliasExport')) $('#aliasExport').onclick = function () { download('remembered-matches.json', JSON.stringify(S.aliases, null, 1), 'application/json'); };
    if ($('#aliasImport')) { $('#aliasImport').onclick = function () { $('#fileAlias').value = ''; $('#fileAlias').click(); }; $('#fileAlias').onchange = function () {
      var f = this.files[0]; if (!f) return; f.text().then(function (t) { var o = JSON.parse(t), n = 0; Object.keys(o).forEach(function (k) { if (typeof o[k] === 'string') { S.aliases[k] = o[k]; n++; } }); save(KEY.aliases, S.aliases); S.matchCache = {}; toast(n + ' remembered matches imported'); render(); }).catch(function () { toast('That file is not a remembered-matches export'); });
    }; }
    if ($('#aliasClear')) $('#aliasClear').onclick = function () { if (!confirmInline(this, 'Click again to forget all')) return; S.aliases = {}; save(KEY.aliases, S.aliases); S.matchCache = {}; render(); };
    // columns
    $$('[data-inc]').forEach(function (el) { el.onchange = function () { S.sheets[+el.dataset.inc].include = el.checked; render(); }; });
    $$('[data-hr]').forEach(function (el) { el.onchange = function () { var s = S.sheets[+el.dataset.hr], v = Math.max(1, Math.min(s.rows.length, +el.value || 1)) - 1; s.headerRow = v; s.roles = B.detectColumns(s.rows[v] || [], s.rows.slice(v + 1)); render(); }; });
    $$('[data-stype]').forEach(function (el) { el.onchange = function () { S.sheets[+el.dataset.stype].sheetType = el.value; render(); }; });
    $$('[data-role]').forEach(function (el) { el.onchange = function () { var p = el.dataset.role.split(':'), s = S.sheets[+p[0]], c = +p[1]; if (el.value) s.roles = s.roles.map(function (r) { return r === el.value ? '' : r; }); while (s.roles.length <= c) s.roles.push(''); s.roles[c] = el.value; render(); }; });
    // matching
    $$('[data-filter]').forEach(function (el) { el.onclick = function () { S.filter = el.dataset.filter; render(); }; });
    $$('[data-cust]').forEach(function (el) {
      el.onchange = function () { decide(el.dataset.cust, el.value, false); render(); var n = $('[data-cust="' + cssEsc(el.dataset.cust) + '"]'); if (n) n.focus(); };
      el.onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); decide(el.dataset.cust, el.value, true); render(); focusNextCust(); } };
    });
    $$('[data-ok]').forEach(function (el) { el.onclick = function () { var i = $('[data-cust="' + cssEsc(el.dataset.ok) + '"]'); decide(el.dataset.ok, i ? i.value : '', true); render(); focusNextCust(); }; });
    $$('[data-unok]').forEach(function (el) { el.onclick = function () { var k = el.dataset.unok, g = b.gs.filter(function (x) { return x.key === k; })[0]; S.decisions[k] = { name: g ? g.name : '', isNew: g ? g.isNew : false, confirmed: false }; if (S.filter === 'ok') S.filter = 'all'; render(); }; });
    $$('[data-pick]').forEach(function (el) { el.onclick = function () { decide(el.dataset.pick, el.dataset.name, false); render(); }; });
    var makeNew = function (g, parent) {
      var typed = $('[data-cust="' + cssEsc(g.key) + '"]'), v = typed ? B.clean(typed.value) : '';
      var base = v && !custSet()[v.toUpperCase()] ? v : g.raw.toUpperCase();
      base = base.replace(/:/g, '-');
      parent = B.clean(parent || '');
      if (parent && /:/.test(base) === false) base = parent + ':' + base;
      decide(g.key, base, true);
    };
    $$('[data-new]').forEach(function (el) { el.onchange = function () {
      var k = el.dataset.new, g = b.gs.filter(function (x) { return x.key === k; })[0]; if (!g) return;
      if (el.checked) { var par = $('[data-parent="' + cssEsc(k) + '"]'); makeNew(g, par ? par.value : ''); }
      else { S.decisions[k] = { name: '', isNew: false, confirmed: false }; delete S.aliases[k]; save(KEY.aliases, S.aliases); }
      render();
    }; });
    if ($('#bulkNew')) $('#bulkNew').onclick = function () { b.gs.forEach(function (g) { if (g.state === 'none') makeNew(g, ''); }); render(); };
    if ($('#bulkOk')) $('#bulkOk').onclick = function () { b.gs.forEach(function (g) { if (!g.approved && g.name && !g.isNew && g.match.score >= 85 && !S.decisions[g.key]) decide(g.key, g.name, true); }); render(); };
    // settings
    $$('[data-map]').forEach(function (el) { el.onchange = function () { var p = el.dataset.map.split(':'), k = p.slice(0, -1).join(':'), f = p[p.length - 1]; S.mapping[k] = S.mapping[k] || { item: '', cls: '', desc: '' }; if (el.value === '__new') { S.newCls[k] = true; render(); return; } if (f === 'cls') S.newCls[k] = false; S.mapping[k][f] = B.clean(el.value); save(KEY.mapping, S.mapping); render(); }; });
    $$('input[type=radio]').forEach(function (el) { el.onchange = function () { S.settings[el.name] = el.value; save(KEY.settings, S.settings); render(); }; });
    $$('[data-clspick]').forEach(function (el) { el.onclick = function (e) { e.preventDefault(); var k = el.dataset.clspick; S.newCls[k] = false; if (S.mapping[k] && S.mapping[k].cls && !classSet()[S.mapping[k].cls.toUpperCase()]) S.mapping[k].cls = ''; save(KEY.mapping, S.mapping); render(); }; });
    $$('[data-set]').forEach(function (el) { el.onchange = function () { S.settings[el.dataset.set] = el.type === 'number' ? +el.value : B.clean(el.value); save(KEY.settings, S.settings); render(); }; });
    $$('[data-setb]').forEach(function (el) { el.onchange = function () { S.settings[el.dataset.setb] = el.checked; save(KEY.settings, S.settings); render(); }; });
    // export
    if ($('#dlIIF')) $('#dlIIF').onclick = function () { exportIIF(b); };
    if ($('#linkCode')) { $('#linkCode').oninput = function () { S.link.code = this.value; }; $('#linkCode').onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); connect(); } }; }
    if ($('#linkGo')) $('#linkGo').onclick = connect;
    if ($('#dlConn')) $('#dlConn').onclick = function () { var b = atob(window.CONNECTOR_ZIP || ''), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); download('QuickBooks-Connector.zip', new Blob([u], { type: 'application/zip' })); };
    if ($('#openConn')) $('#openConn').onclick = function () {
      S.link.state = 'busy'; S.link.msg = 'Opening the connector… If nothing opens, use Download connector once (its first run sets up this button).'; render();
      var f = document.createElement('iframe'); f.style.display = 'none'; f.src = PROTO; document.body.appendChild(f); setTimeout(function () { f.remove(); }, 3000);
      var tries = 0, poll = function () {
        link('/hello').then(function () { S.link.state = ''; S.link.msg = 'Connector is open. Type the LINK CODE from its window.'; render(); var c = $('#linkCode'); if (c) c.focus(); },
          function () { if (++tries < 20) setTimeout(poll, 1500); else { S.link.state = 'error'; S.link.msg = 'The connector did not open. Download it and double-click QuickBooks-Connector.cmd; its first run sets up the Open connector button.'; render(); } });
      };
      setTimeout(poll, 1500);
    };
    if ($('#sendLive')) $('#sendLive').onclick = function () { sendLive(b); };

    if ($('#dlTpl')) $('#dlTpl').onclick = function () {
      var ws = X.utils.aoa_to_sheet(B.toTemplateRows(b.res.invoices)), wb = X.utils.book_new();
      ws['!cols'] = B.TEMPLATE_COLUMNS.map(function (h) { return { wch: /Customer|Description/.test(h) ? 40 : 14 }; });
      X.utils.book_append_sheet(wb, ws, 'Invoices'); X.writeFile(wb, 'QuickBooks_Invoices_' + today() + '.xlsx');
    };
    if ($('#dlLog')) $('#dlLog').onclick = function () {
      var q = function (s) { s = String(s === null || s === undefined ? '' : s); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
      var out = [['File', 'Sheet', 'Row', 'Name in file', 'QuickBooks customer', 'New customer', 'Match score', 'Invoice #', 'Date', 'Item', 'Class', 'Amount', 'Problems']];
      b.res.invoices.forEach(function (inv, k) {
        var probs = b.v.errors.concat(b.v.warnings).filter(function (e) { return e.index === k; }).map(function (e) { return e.msg; }).join('; ');
        inv.lines.forEach(function (l) { var r = l.rec, m = matchFor(r.rawName); out.push([r.file, r.sheet, r.row, r.rawName, inv.customer, inv.isNew ? 'Y' : '', m.score, inv.docnum, B.qbDate(inv.date), l.item, l.cls, B.money(l.amount), probs]); });
      });
      b.rs.skipped.forEach(function (s) { out.push([s.file, s.sheet, s.row, s.name || '', '', '', '', '', '', '', '', '', 'Left out: ' + s.reason]); });
      download('billing-review-' + today() + '.csv', out.map(function (r) { return r.map(q).join(','); }).join('\r\n'), 'text/csv');
    };
    if ($('#showIIF')) $('#showIIF').onclick = function () { var p = $('#iifPrev'); p.innerHTML = p.innerHTML ? '' : '<pre class="iif">' + esc(B.toIIF(b.res.invoices, { newCustomers: S.settings.newCustomers, create: b.missing }).text.replace(/\t/g, ' → ')) + '</pre>'; };
  };
  var cssEsc = function (s) { return window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, '\\$&'); };
  var focusNextCust = function () { var n = $('[data-cust]'); if (n) n.focus(); };
  var confirmInline = function (btn, msg) { if (btn.dataset.armed) return true; btn.dataset.armed = '1'; btn.textContent = msg; setTimeout(function () { delete btn.dataset.armed; }, 4000); return false; };

  var exportIIF = function (b) {
    var invs = b.res.invoices;
    var out = B.toIIF(invs, { newCustomers: S.settings.newCustomers, create: b.missing });
    var chk = B.checkIIF(out.text);
    if (chk.problems.length || chk.invoices !== invs.length) { toast('Self-check failed: ' + (chk.problems[0] || 'invoice count differs') + '. Nothing was downloaded.'); return; }
    download('QuickBooks_Invoices_' + today() + '.iif', new Blob([B.toAnsi(out.text)], { type: 'application/octet-stream' }));
    var stamp = new Date().toLocaleDateString('en-US');
    invs.forEach(function (i) { S.history.fps[B.fingerprint(i)] = stamp; if (i.docnum) S.history.docs[i.docnum.toUpperCase()] = stamp; });
    save(KEY.history, S.history);
    b.gs.forEach(function (g) { if (g.approved && g.name) S.aliases[g.key] = g.name; }); save(KEY.aliases, S.aliases);
    if (b.res.nextNumber !== undefined && b.res.nextNumber !== null && String(b.res.nextNumber) !== '' && String(b.res.nextNumber) !== String(S.settings.startNumber)) { S.settings.startNumber = String(b.res.nextNumber); save(KEY.settings, S.settings); }
    toast(invs.length + ' invoices (' + fmt(out.total) + ') saved to the .iif file');
    setTimeout(render, 50);
  };

  $('#resetBtn').onclick = function () { S.sheets = []; S.decisions = {}; S.step = 1; render(); };
  fillDatalists();
  var origSave = save; save = function (k, v) { origSave(k, v); if (k === KEY.lists) fillDatalists(); };
  render();
  window.__biif = S;   // for tests
})();
