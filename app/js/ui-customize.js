/* VaultBook — Customize Report for every report and list (1.76.0).
 * The report toolbar gets Total by, Sort by (with ascending / descending) and Zoom; a Customize Report dialog adds
 * Display (dates, basis, columns, total by, sort by), Filters, Header/Footer and Fonts & Numbers. All choices are URL
 * parameters, so Memorize (Save view) keeps them with the report and Refresh re-runs them.
 *
 * Presentation only: rows are read from the report's own screen table, regrouped and re-totalled by OB.reportShape,
 * and written back. Nothing here reads balances from the ledger or writes to it.
 *
 * Parameters: tb (total by), sb (sort by: a column heading), sd ('1' = descending), flt (filters, JSON [[column, op, value]]),
 *   hc (hidden columns, JSON [heading]), zoom (50–200), hh (default header parts hidden: co,title,period,basis,gen), hs (extra parts shown: date,time),
 *   ttl (title), sub2 (extra subtitle), ftx (footer text), hal (header alignment), fsz (s,l,xl), ffm (serif, mono),
 *   neg (paren, trail; default minus sign), red ('0' = negatives not red), d1000, dec ('0'), zb ('1' = zero as blank).
 */
(function () {
  'use strict';
  const U = OB.util, UI = OB.ui, X = OB.reportShape, esc = U.esc;
  const CZ = UI.customize = {};
  CZ.KEYS = ['tb', 'sb', 'sd', 'flt', 'hc', 'zoom', 'hh', 'hs', 'ttl', 'sub2', 'ftx', 'hal', 'fsz', 'ffm', 'neg', 'red', 'd1000', 'dec', 'zb'];
  CZ.ZOOMS = [50, 75, 90, 100, 110, 125, 150, 175, 200];
  const json = (s, d) => { try { const v = JSON.parse(s || ''); return Array.isArray(v) ? v : d; } catch (e) { return d; } };
  CZ.filters = (p) => json(p.flt, []).filter((f) => Array.isArray(f) && f[0]);
  CZ.hidden = (p) => json(p.hc, []).map(String);
  const TOTAL_RX = /(^|\s)(grand|subtotal|total|tot|txd-tot|txd-grand|r-tot|sum|foot)(\s|$)/;

  /* ---------- reading a report's rows from the screen ---------- */
  const textOf = (cell) => (cell ? cell.textContent.replace(/\s+/g, ' ').trim() : '');
  const headLabels = (t) => { const r = t.tHead && t.tHead.rows[t.tHead.rows.length - 1]; return r ? [...r.cells].map((c) => (c.dataset.col || c.textContent || '').replace(/\s+/g, ' ').trim()) : []; };
  const span = (tr) => [...tr.cells].reduce((n, c) => n + (c.colSpan || 1), 0);
  const termsLabel = (t) => (t === '' || t === undefined || t === null || isNaN(+t) ? '' : +t === 0 ? 'Due on receipt' : 'Net ' + (+t));

  /** Dimensions of a row: from the transaction, contact or account it links to, then from its own cells. */
  function dimsOf(b, tr, cellsText, labels, ctx) {
    const d = {};
    const a = (sel) => { const x = tr.matches(sel) ? tr : tr.querySelector(sel); return x; };
    const idFrom = (href, pre) => decodeURIComponent(href.slice(pre.length).split(/[?#&]/)[0]);
    let txn = null, contact = null, accountId = ctx.accountId || '';
    const h = tr.dataset.href || '';
    if (h.indexOf('#/txn/') === 0) txn = b.txById[idFrom(h, '#/txn/')];
    if (!txn) { const l = a('a[href^="#/txn/"]'); if (l) txn = b.txById[idFrom(l.getAttribute('href'), '#/txn/')]; }
    if (h.indexOf('#/contact/') === 0) contact = b.contactById[idFrom(h, '#/contact/')];
    if (!contact) { const l = a('a[href^="#/contact/"]'); if (l) contact = b.contactById[idFrom(l.getAttribute('href'), '#/contact/')]; }
    const ra = a('a[href^="#/register/"]'); if (ra) accountId = idFrom(ra.getAttribute('href'), '#/register/');
    if (h.indexOf('#/register/') === 0) accountId = idFrom(h, '#/register/');
    const col = (rx) => { const i = labels.findIndex((l) => rx.test(l)); return i >= 0 ? cellsText[i] : ''; };
    // name: the row's contact, the transaction's, or the Name column matched to a contact
    const nameText = col(/^(name|customer|vendor|payee|payee \/ name|customer:job|source name)$/i);
    if (!contact && txn && txn.contactId) contact = b.contactById[txn.contactId];
    if (!contact && nameText) contact = ctx.byName[nameText.toLowerCase()] || null;
    if (txn) { d.date = txn.date; d.ttype = UI.typeLabel(txn.type); d.status = txn.status === 'void' ? 'Voided' : 'Posted'; }
    if (!d.date) { const dt = col(/^(date|txn date|trans date|invoice date|bill date|due date)$/i); const iso = dt && U.parseDate(dt); if (iso) d.date = iso; }
    if (!d.ttype) { const ty = col(/^(type|transaction type|trans type)$/i); if (ty) d.ttype = ty; }
    if (contact) {
      const top = contact.parentId ? b.contactById[contact.parentId] || contact : contact;
      if (contact.kind === 'customer') { d.customer = top.name; d.job = b.contactLabel ? b.contactLabel(contact.id) : contact.name; if (contact.type || top.type) d.custtype = contact.type || top.type; }
      else { d.vendor = contact.name; if (contact.type) d.vendtype = contact.type; }
      d.payee = b.contactLabel ? b.contactLabel(contact.id) : contact.name;
      const tl = termsLabel(txn && txn.terms !== '' && txn.terms !== undefined ? txn.terms : contact.terms); if (tl) d.terms = tl;
    } else if (nameText) d.payee = nameText;
    if (!d.terms && txn) { const tl = termsLabel(txn.terms); if (tl) d.terms = tl; }
    const cls = col(/^class$/i);
    if (cls) d.class = cls;
    else if (txn) { const ids = [txn.classId].concat((txn.lines || txn.jlines || []).map((l) => l.classId)).filter(Boolean); const one = [...new Set(ids)]; if (one.length === 1 && b.classFullName) d.class = b.classFullName(one[0]); }
    const acc = accountId && b.accById[accountId];
    if (acc) {
      d.account = b.accountLabel(acc.id);
      const ty = OB.schema.TYPE[acc.type]; if (ty) d.acctype = ty.label;
      const code = (b.company.taxLines || {})[acc.id]; if (code) d.taxline = code;
    } else { const an = col(/^account( name)?$/i); if (an) d.account = an; }
    return d;
  }

  /**
   * Read the report's main table (or several tables with the same columns, like the General Ledger's one per account).
   * Returns { grid, tables, labels, rowEls } or null when the report has no list of rows to reshape.
   */
  CZ.extract = (root, b) => {
    const tables = [...root.querySelectorAll('table')].filter((t) => t.tHead && t.tBodies.length && !t.closest('.cz-skip') && headLabels(t).length >= 2);
    if (!tables.length) return null;
    const sig = {}; tables.forEach((t) => { const k = headLabels(t).join('\u0001'); (sig[k] = sig[k] || []).push(t); });
    let best = null, bestN = 0;
    Object.keys(sig).forEach((k) => {
      const n = sig[k].reduce((s, t) => s + [...t.tBodies].reduce((m, tb) => m + tb.rows.length, 0), 0);
      if (n > bestN) { best = sig[k]; bestN = n; }
    });
    if (!best || bestN < 1) return null;
    const labels = headLabels(best[0]), n = labels.length;
    const byName = {}; b.contacts.forEach((c) => { const k = c.name.toLowerCase(); if (!byName[k]) byName[k] = c; });
    const rows = [], rowEls = [];
    best.forEach((t) => {
      const sec = t.closest('section'), hd = sec && sec.querySelector('h2,h3');
      let section = hd && !t.contains(hd) ? textOf(hd) : '', accountId;
      const hl = hd && hd.querySelector('a[href^="#/register/"]'); if (hl) accountId = decodeURIComponent(hl.getAttribute('href').slice(11));
      if (section) rows.push({ t: 'head', label: section }), rowEls.push(null);
      [...t.tBodies].forEach((tb) => [...tb.rows].forEach((tr) => {
        const cells = [...tr.cells], txt = textOf(tr);
        if (cells.length !== n) {   // a line spanning columns: beginning balance, a subtotal, or a section heading
          if (/^(beginning|opening) balance|balance forward/i.test(txt)) {
            const vals = labels.map(() => null), last = cells[cells.length - 1], at = span(tr) - (last.colSpan || 1);
            if (at < n) vals[at] = X.parse(textOf(last));
            rows.push({ t: 'open', v: vals }); rowEls.push(tr); return;
          }
          if (TOTAL_RX.test(tr.className) || /^total\b/i.test(txt)) { rows.push({ t: 'total' }); rowEls.push(tr); return; }
          if (cells.length === 1 || !cells.slice(1).some((c) => X.parse(textOf(c)) !== null)) {
            const al = tr.querySelector('a[href^="#/register/"]');
            accountId = al ? decodeURIComponent(al.getAttribute('href').slice(11)) : tr.dataset.acc || undefined;
            section = txt; rows.push({ t: 'head', label: txt }); rowEls.push(tr); return;
          }
          rows.push({ t: 'other' }); rowEls.push(tr); return;
        }
        const texts = cells.map(textOf);
        if (TOTAL_RX.test(tr.className) || /^total\b/i.test(texts[0]) || (/^total\b/i.test(texts.find((x) => x) || '') && !tr.querySelector('a[href^="#/txn/"]'))) { rows.push({ t: 'total' }); rowEls.push(tr); return; }
        const ctx = { accountId, section, byName, sectionIsAccount: !!accountId };
        rows.push({ t: 'data', cells: texts, sec: section, dims: dimsOf(b, tr, texts, labels, ctx) }); rowEls.push(tr);
      }));
    });
    const data = rows.filter((r) => r.t === 'data');
    if (!data.length) return null;
    const cols = labels.map((l, i) => ({ label: l || 'Column ' + (i + 1), kind: X.colKind(l, data.map((r) => r.cells[i])) }));
    rows.forEach((r) => { if (r.t === 'data') r.v = r.cells.map((c, i) => cols[i].kind === 'text' ? null : X.parse(c)); });
    // a Date column sorts by the real date: give rows without a transaction the parsed one
    return { grid: { cols, rows }, tables: best, labels: cols.map((c) => c.label), rowEls };
  };

  /* ---------- writing it back ---------- */
  const fmtMoney = (v, nf) => OB.reportModel.fmtNumber(v, nf, {});
  const fmtCell = (c, v, nf) => v === null || v === undefined ? '' : c.kind === 'qty' ? (v % 100 ? (v / 100).toFixed(2) : String(v / 100)) : c.kind === 'money' ? `<span class="amt${v < 0 ? ' neg' : ''}">${esc(fmtMoney(v, nf))}</span>` : esc(String(v));
  /** Replace the report's table(s) with the shaped rows. Returns an export matrix (heading row + rows). */
  CZ.render = (ex, res, nf) => {
    const { grid, tables, rowEls } = ex, n = grid.cols.length, first = tables[0];
    const firstNum = Math.max(1, grid.cols.findIndex((c) => c.kind === 'money' || c.kind === 'qty'));
    const mtx = [grid.cols.map((c) => ({ v: c.label, bold: true }))];
    const cellM = (c, v) => (v === null || v === undefined ? '' : c.kind === 'money' ? UI.m(v) : c.kind === 'qty' ? v / 100 : v);
    const txtRow = (tr, bold) => { const out = []; [...tr.cells].forEach((c) => { const t = textOf(c), v = X.parse(t); out.push(v !== null && /\.\d\d\)?-?$/.test(t) ? UI.m(v, bold) : bold && t ? { v: t, bold: true } : t); for (let k = 1; k < (c.colSpan || 1); k++) out.push(''); }); return out; };
    const body = document.createElement('tbody');
    res.rows.forEach((o) => {
      if (o.t === 'keep') {
        const r = grid.rows[o.i]; let tr = rowEls[o.i];
        if (!tr && r.t === 'head' && tables.length > 1) { tr = document.createElement('tr'); tr.className = 'cz-h'; tr.innerHTML = `<td colspan="${n}" class="lbl">${esc(r.label)}</td>`; }
        if (!tr) return;
        body.appendChild(tr);
        if (r.t === 'head') mtx.push([{ v: r.label, bold: true }]);
        else if (r.t !== 'other') mtx.push(txtRow(tr, r.t === 'total'));
        return;
      }
      if (o.t === 'data') {
        const tr = rowEls[o.i], r = grid.rows[o.i];
        Object.keys(o.set || {}).forEach((k) => { const td = tr.cells[+k]; if (td) td.innerHTML = fmtCell(grid.cols[+k], o.set[k], nf); });
        body.appendChild(tr);
        mtx.push(grid.cols.map((c, i) => (o.set && o.set[i] !== undefined ? cellM(c, o.set[i]) : c.kind === 'text' || r.v[i] === null ? r.cells[i] : cellM(c, r.v[i]))));
        return;
      }
      const tr = document.createElement('tr');
      if (o.t === 'head') { tr.className = 'cz-h'; tr.innerHTML = `<td colspan="${n}" class="lbl">${esc(o.label)}</td>`; mtx.push([{ v: o.label, bold: true }]); }
      else {
        tr.className = o.t === 'open' ? 'cz-open muted' : 'cz-t' + (o.grand ? ' grand cz-g' : ' subtotal');
        tr.innerHTML = `<td colspan="${firstNum}" class="lbl">${esc(o.label)}</td>` + grid.cols.slice(firstNum).map((c, j) => `<td class="${c.kind === 'text' ? '' : 'num'}">${fmtCell(c, o.v[firstNum + j], nf)}</td>`).join('');
        mtx.push([{ v: o.label, bold: true }].concat(grid.cols.slice(1).map((c, j) => { const v = o.v[1 + j]; return v === null || v === undefined ? '' : c.kind === 'money' ? UI.m(v, o.t !== 'open') : c.kind === 'qty' ? v / 100 : ''; })));
      }
      body.appendChild(tr);
    });
    if (!res.rows.some((o) => o.t === 'data')) { const tr = document.createElement('tr'); tr.innerHTML = `<td colspan="${n}" class="muted cz-none">No rows match the filters.</td>`; body.insertBefore(tr, body.firstChild); }
    [...first.tBodies].forEach((tb) => tb.remove());
    first.appendChild(body);
    first.classList.add('cz-shaped');
    // the other tables of the same kind (General Ledger: one per account) are now in the first one
    tables.slice(1).forEach((t) => { const sec = t.closest('section'); (sec && sec.querySelectorAll('table').length === 1 ? sec : (t.parentElement && t.parentElement.classList.contains('scroll-x') ? t.parentElement : t)).remove(); });
    const sec = first.closest('section'), hd = sec && sec.querySelector('h2,h3');
    if (hd && !first.contains(hd)) hd.remove();
    return mtx;
  };

  /** Hide columns by heading (the Display tab's column list). Matrix columns go too. */
  CZ.hideColumns = (root, labels, mtx) => {
    if (!labels.length) return mtx;
    root.querySelectorAll('table').forEach((t) => {
      const hl = headLabels(t); if (!hl.length) return;
      const idx = hl.map((l, i) => (labels.indexOf(l) >= 0 && i > 0 ? i : -1)).filter((i) => i >= 0);
      if (!idx.length) return;
      const n = hl.length;
      [...t.rows].forEach((tr) => {
        if (tr.cells.length === n) { idx.slice().reverse().forEach((i) => { const c = tr.cells[i]; if (c) c.remove(); }); return; }
        let pos = 0;   // a row with spanning cells: shrink the spans that cover hidden columns
        [...tr.cells].forEach((c) => { const w = c.colSpan || 1, hits = idx.filter((i) => i >= pos && i < pos + w).length; if (hits) { if (w - hits <= 0) c.remove(); else c.colSpan = w - hits; } pos += w; });
      });
    });
    if (!mtx || !mtx.length) return mtx;
    const head = mtx[0].map((c) => (c && typeof c === 'object' ? c.v : c));
    const drop = head.map((l, i) => (labels.indexOf(l) >= 0 && i > 0 ? i : -1)).filter((i) => i >= 0);
    return mtx.map((r) => r.length > 1 ? r.filter((c, i) => drop.indexOf(i) < 0) : r);
  };

  /** Fonts & Numbers: reformat every amount on the report (screen only; exports get number formats from the matrix). */
  CZ.numbers = (root, nf, p) => {
    if (!(p.neg || p.d1000 === '1' || p.dec === '0' || p.zb === '1')) return;
    root.querySelectorAll('td.num, td .amt').forEach((c) => {
      const leaf = c.querySelector('.amt') || (c.children.length === 1 && c.firstElementChild.children.length === 0 ? c.firstElementChild : c.children.length ? null : c);
      if (!leaf || leaf.dataset.czf) return;
      const t = leaf.textContent.trim(), v = X.parse(t);
      if (v === null || !/\.\d\d\)?-?$/.test(t.replace(/\s/g, ''))) return;
      leaf.dataset.czf = '1';
      leaf.textContent = v === 0 && p.zb === '1' ? '' : OB.reportModel.fmtNumber(v, nf, { symbol: /\$/.test(t) });
    });
  };
  CZ.nf = (p) => ({ neg: p.neg === 'paren' || p.neg === 'trail' ? p.neg : (p.neg === 'minus' ? 'minus' : 'paren'), d1000: p.d1000 === '1' ? '1' : '', dec: p.dec === '0' ? '0' : '2' });

  /* ---------- toolbar ---------- */
  /** Hidden inputs that carry the customization through the report's own Run report form. */
  CZ.carry = (p) => CZ.KEYS.filter((k) => ['tb', 'sb', 'sd', 'zoom'].indexOf(k) < 0 && p[k]).map((k) => `<input type="hidden" data-rp="${k}" value="${esc(p[k])}">`).join('');
  CZ.bar = (p, choices, sortCols, noZoom) => `
    ${choices.length > 2 ? `<label class="cz-f">Total By <select data-rp="tb" id="cz-tb" data-testid="cz-tb">${choices.map(([k, l]) => `<option value="${esc(k)}"${(p.tb || '') === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>` : ''}
    ${sortCols.length ? `<label class="cz-f">Sort By <select data-rp="sb" id="cz-sb" data-testid="cz-sb"><option value="">Default</option>${sortCols.map((l) => `<option value="${esc(l)}"${p.sb === l ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
    <input type="hidden" data-rp="sd" id="cz-sdv" value="${p.sd === '1' ? '1' : ''}"><button type="button" class="btn small cz-dir" id="cz-sd" data-testid="cz-sd" aria-pressed="${p.sd === '1'}" title="${p.sd === '1' ? 'Descending order: click for ascending' : 'Ascending order: click for descending'}" aria-label="${p.sd === '1' ? 'Descending order' : 'Ascending order'}">${p.sd === '1' ? 'Z→A ↓' : 'A→Z ↑'}</button>` : ''}
    ${noZoom ? '' : `<label class="cz-f">Zoom <select data-rp="zoom" id="cz-zoom" data-testid="cz-zoom">${CZ.ZOOMS.map((z) => `<option value="${z === 100 ? '' : z}"${(+p.zoom || 100) === z ? ' selected' : ''}>${z}%</option>`).join('')}</select></label>`}`;
  /** Selects in the bar re-run the report at once (like the Dates box), through the report's own form. */
  CZ.bindBar = (root, form) => {
    const go = () => (form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit', { cancelable: true })));
    ['#cz-tb', '#cz-sb', '#cz-zoom'].forEach((s) => { const x = root.querySelector(s); if (x) x.addEventListener('change', go); });
    const sd = root.querySelector('#cz-sd');
    if (sd) sd.addEventListener('click', () => { const v = root.querySelector('#cz-sdv'); v.value = v.value === '1' ? '' : '1'; go(); });
  };

  /**
   * List screens (Transactions, registers, customers, vendors): Total by and Sort by over the list shown.
   * o: { p, go(changes), toolbar (selector of the bar to add to), from }
   */
  CZ.list = (el, o) => {
    const p = o.p, b = UI.book;
    let ex = null;
    try { ex = CZ.extract(el, b); } catch (e) { console.error(e); }
    const host = el.querySelector(o.toolbar || '.toolbar');
    if (!ex || !host) return null;
    const choices = X.choices(ex.grid).map((t) => [t[0], t[1]]), sortCols = ex.labels.filter((l) => l && !/^Column \d+$/.test(l));
    const res = X.shape(ex.grid, { by: p.tb || '', sort: p.sb || '', desc: p.sd === '1', from: o.from, fyMonth: b.company.fiscalYearStartMonth || 1 });
    if (res) { CZ.render(ex, res, CZ.nf({})); ex.tables[0].classList.add('statement'); }
    const bar = document.createElement('span'); bar.className = 'cz-listbar'; bar.setAttribute('data-testid', 'cz-listbar');
    bar.innerHTML = CZ.bar(p, choices, sortCols, true);
    host.appendChild(bar);
    const val = (s) => { const x = bar.querySelector(s); return x ? x.value : ''; };
    const go = (ch) => o.go(Object.assign({ tb: val('#cz-tb'), sb: val('#cz-sb'), sd: val('#cz-sdv') }, ch || {}));
    ['#cz-tb', '#cz-sb'].forEach((s) => { const x = bar.querySelector(s); if (x) x.addEventListener('change', () => go()); });
    const sd = bar.querySelector('#cz-sd'); if (sd) sd.addEventListener('click', () => go({ sd: val('#cz-sdv') === '1' ? '' : '1' }));
    return res;
  };

  /* ---------- the page: shape, columns, header, fonts, zoom ---------- */
  /**
   * Apply every customization to a rendered report. ctx: { el, b, p, from, matrix, title, basisText }
   * Returns { matrix (for exports, or null to keep the report's own), choices, sortCols, shaped }.
   */
  CZ.apply = (ctx) => {
    const { el, b, p } = ctx;
    const art = el.querySelector('article.report') || el;
    let ex = null;
    try { ex = CZ.extract(art, b); } catch (e) { console.error(e); ex = null; }
    const out = { matrix: null, choices: [], sortCols: [], shaped: false, columns: [] };
    if (ex) {
      out.choices = X.choices(ex.grid).map((t) => [t[0], t[1]]);
      out.sortCols = ex.labels.filter((l) => l && !/^\s*$/.test(l));
      out.columns = ex.labels;
      const res = X.shape(ex.grid, { by: p.tb || '', sort: p.sb || '', desc: p.sd === '1', filters: CZ.filters(p), from: ctx.from, fyMonth: b.company.fiscalYearStartMonth || 1 });
      if (res) {
        out.matrix = CZ.render(ex, res, CZ.nf(p));
        out.shaped = true;
        art.classList.add('cz-on');
        const note = document.createElement('p'); note.className = 'muted small cz-note no-print'; note.setAttribute('data-testid', 'cz-note');
        const fl = CZ.filters(p).length;
        note.textContent = [p.tb ? 'Total by ' + X.label(p.tb).toLowerCase() : '', p.sb ? 'sorted by ' + p.sb + (p.sd === '1' ? ', descending' : '') : p.sd === '1' ? 'reverse order' : '', fl ? fl + ' filter' + (fl === 1 ? '' : 's') + (res.count !== undefined ? ' (' + res.count + ' row' + (res.count === 1 ? '' : 's') + ' shown)' : '') : ''].filter(Boolean).join(' · ').replace(/^./, (c) => c.toUpperCase()) + '. Totals are recalculated from the rows shown.';
        const host = ex.tables[0].closest('.scroll-x') || ex.tables[0];
        if (host.parentNode) host.parentNode.insertBefore(note, host);
      }
    } else if (p.tb || p.sb || CZ.filters(p).length) {
      const n = document.createElement('p'); n.className = 'muted small no-print'; n.textContent = 'This report has no list of rows to total or sort, so Total by, Sort by and filters do not change it.'; art.insertBefore(n, art.firstChild);
    }
    const hide = CZ.hidden(p);
    if (hide.length) out.matrix = CZ.hideColumns(art, hide, out.matrix || ctx.matrix);
    CZ.numbers(art, CZ.nf(p), p);
    CZ.header(art, p, ctx);
    CZ.look(art, p);
    return out;
  };

  /** Header/Footer tab: [key, label, shown by default]. hh lists default parts hidden, hs extra parts shown. */
  CZ.HEAD = [['co', 'Company name', 1], ['title', 'Report title', 1], ['period', 'Subtitle (report period)', 1], ['basis', 'Report basis', 1], ['date', 'Date prepared', 0], ['time', 'Time prepared', 0], ['gen', 'Footer: generated by VaultBook', 1]];
  CZ.shows = (p, k) => { const d = CZ.HEAD.find((x) => x[0] === k); return d && d[2] ? (p.hh || '').split(',').indexOf(k) < 0 : (p.hs || '').split(',').indexOf(k) >= 0; };
  CZ.header = (art, p, ctx) => {
    const hdr = art.querySelector(':scope > header'), now = new Date();
    if (hdr) {
      const co = hdr.querySelector('h2'), h1 = hdr.querySelector('h1'), sub = hdr.querySelector('p');
      if (p.ttl && h1) h1.textContent = p.ttl;
      if (co && !CZ.shows(p, 'co')) co.hidden = true;
      if (h1 && !CZ.shows(p, 'title')) h1.hidden = true;
      if (sub && !CZ.shows(p, 'period')) sub.hidden = true;
      if (sub && !CZ.shows(p, 'basis')) sub.textContent = sub.textContent.replace(/\s*·\s*(Cash|Accrual) basis/, '');
      if (p.sub2) { const x = document.createElement('p'); x.className = 'cz-sub2'; x.textContent = p.sub2; hdr.appendChild(x); }
      if (p.hal === 'left' || p.hal === 'right') hdr.style.textAlign = p.hal;
      const meta = [CZ.shows(p, 'time') ? now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '', CZ.shows(p, 'date') ? U.fmtDate(U.today()) : ''].filter(Boolean);
      if (meta.length) { const m = document.createElement('div'); m.className = 'cz-meta'; m.setAttribute('data-testid', 'cz-meta'); m.innerHTML = meta.map((x) => `<div>${esc(x)}</div>`).join(''); hdr.parentNode.insertBefore(m, hdr); }
    }
    const ft = art.querySelector(':scope > footer');
    if (ft) {
      if (!CZ.shows(p, 'gen')) ft.textContent = '';
      if (p.ftx) { const x = document.createElement('div'); x.className = 'cz-ftx'; x.textContent = p.ftx; ft.insertBefore(x, ft.firstChild); }
    }
  };
  /** Fonts, red negatives and zoom. */
  CZ.look = (art, p) => {
    art.classList.toggle('cz-fs-s', p.fsz === 's'); art.classList.toggle('cz-fs-l', p.fsz === 'l'); art.classList.toggle('cz-fs-xl', p.fsz === 'xl');
    art.classList.toggle('cz-ff-serif', p.ffm === 'serif'); art.classList.toggle('cz-ff-mono', p.ffm === 'mono');
    art.classList.toggle('cz-nored', p.red === '0');
    const z = +p.zoom; if (z && z !== 100 && CZ.ZOOMS.indexOf(z) >= 0) art.style.zoom = z / 100;
  };
  /** Header lines of exports follow the Header/Footer tab. */
  CZ.exportHeader = (p, company, title, period) => {
    const out = [];
    if (CZ.shows(p, 'co')) out.push([{ v: company, bold: true }]);
    if (CZ.shows(p, 'title')) out.push([{ v: p.ttl || title, bold: true }]);
    if (CZ.shows(p, 'period')) out.push([CZ.shows(p, 'basis') ? period : period.replace(/\s*·\s*(cash|accrual) basis/i, '')]);
    if (p.sub2) out.push([p.sub2]);
    out.push([]);
    return out;
  };

  /* ---------- Customize Report dialog ---------- */
  const OPS = [['has', 'contains'], ['eq', 'is'], ['ne', 'is not'], ['ge', 'is at least'], ['le', 'is at most'], ['any', 'is not blank'], ['blank', 'is blank']];
  /**
   * o: { title, p, kind ('range'|'asof'|'year'|''), basis (bool), columns: [heading], choices: [[id,label]], sortCols, apply(changes) }
   */
  CZ.dialog = (o) => {
    const p = o.p, hide = CZ.hidden(p), flt = CZ.filters(p);
    const negCur = p.neg === 'minus' || p.neg === 'trail' ? p.neg : '';
    const radio = (name, val, label, cur) => `<label class="check"><input type="radio" name="${name}" value="${val}"${cur === val ? ' checked' : ''}> ${label}</label>`;
    const fRow = (f) => `<div class="cz-frow"><select name="fcol" aria-label="Column"><option value="">Choose a column</option>${o.columns.map((c) => `<option${f && f[0] === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <select name="fop" aria-label="Condition">${OPS.map(([k, l]) => `<option value="${k}"${f && f[1] === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
      <input name="fval" aria-label="Value" value="${esc(f ? f[2] || '' : '')}" placeholder="Value"><button type="button" class="btn small ghost" data-frm aria-label="Remove filter">✕</button></div>`;
    const display = `
      <fieldset class="cz-box"><legend>Report date range</legend>
        ${o.kind === 'range' ? `<div class="cz-line"><label>Dates ${UI.rangeSelect('czd-range', p.range || 'custom')}</label><label>From <input type="date" id="czd-from" value="${esc(p.from || '')}"></label><label>To <input type="date" id="czd-to" value="${esc(p.to || '')}"></label></div>`
          : o.kind === 'asof' ? `<label>As of <input type="date" id="czd-asof" value="${esc(p.asOf || '')}"></label>` : '<p class="muted small">This report has no date range to change here.</p>'}
      </fieldset>
      ${o.basis ? `<fieldset class="cz-box"><legend>Report basis</legend><div class="cz-line">${radio('czd-basis', 'accrual', 'Accrual', p.basis || 'accrual')}${radio('czd-basis', 'cash', 'Cash', p.basis)}<span class="muted small">This setting determines how this report calculates income and expenses.</span></div></fieldset>` : ''}
      <fieldset class="cz-box"><legend>Columns</legend><div class="cz-cols">
        <div class="cz-colpick">${o.columns.length ? `<input type="search" id="czd-colq" placeholder="Search columns" aria-label="Search columns">
          <div class="cz-collist" id="czd-cols" role="group" aria-label="Columns to show">${o.columns.map((c, i) => `<label class="check" data-colname="${esc(c.toLowerCase())}"><input type="checkbox" name="col" value="${esc(c)}"${hide.indexOf(c) < 0 ? ' checked' : ''}${i === 0 ? ' disabled title="The first column always shows"' : ''}> ${esc(c)}</label>`).join('')}</div>
          <p class="muted small">Put a check mark next to each column that you want to appear in the report.</p>` : '<p class="muted small">This report has no column list.</p>'}</div>
        <div class="cz-sortpick">
          ${o.choices.length > 2 ? `<label class="field"><span>Total by</span><select id="czd-tb">${o.choices.map(([k, l]) => `<option value="${esc(k)}"${(p.tb || '') === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>` : ''}
          ${o.sortCols.length ? `<label class="field"><span>Sort by</span><select id="czd-sb"><option value="">Default</option>${o.sortCols.map((l) => `<option${p.sb === l ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
          <div class="cz-line"><span>Sort in</span>${radio('czd-sd', '', 'Ascending order', p.sd === '1' ? '1' : '')}${radio('czd-sd', '1', 'Descending order', p.sd === '1' ? '1' : '')}</div>` : ''}
          <button type="button" class="btn small" id="czd-revert" data-testid="czd-revert" title="Back to the report as it first opens">Revert</button>
        </div></div></fieldset>`;
    const filters = `<p class="muted small">Show only the rows that meet every filter. Totals are recalculated from the rows shown.</p>
      <div id="czd-flist">${(flt.length ? flt : [null]).map(fRow).join('')}</div>
      <button type="button" class="btn small" id="czd-fadd">+ Add filter</button>`;
    const header = `<fieldset class="cz-box"><legend>Show header information</legend>
      ${CZ.HEAD.map(([k, l]) => `<label class="check"><input type="checkbox" name="hh" value="${k}"${CZ.shows(p, k) ? ' checked' : ''}> ${l}</label>`).join('')}
      <label class="field"><span>Report title</span><input id="czd-ttl" value="${esc(p.ttl || '')}" placeholder="${esc(o.title)}" maxlength="80"></label>
      <label class="field"><span>Extra subtitle line</span><input id="czd-sub2" value="${esc(p.sub2 || '')}" maxlength="120"></label></fieldset>
      <fieldset class="cz-box"><legend>Page layout</legend><div class="cz-line"><span>Alignment</span>${radio('czd-hal', '', 'Standard (centered)', p.hal || '')}${radio('czd-hal', 'left', 'Left', p.hal || '')}${radio('czd-hal', 'right', 'Right', p.hal || '')}</div>
      <label class="field"><span>Extra footer line</span><input id="czd-ftx" value="${esc(p.ftx || '')}" maxlength="160"></label></fieldset>`;
    const fonts = `<fieldset class="cz-box"><legend>Fonts</legend>
      <label class="field"><span>Text size</span><select id="czd-fsz">${[['s', 'Small'], ['', 'Normal'], ['l', 'Large'], ['xl', 'Extra large']].map(([k, l]) => `<option value="${k}"${(p.fsz || '') === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="field"><span>Font</span><select id="czd-ffm">${[['', 'Standard'], ['serif', 'Serif'], ['mono', 'Fixed width']].map(([k, l]) => `<option value="${k}"${(p.ffm || '') === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label></fieldset>
      <fieldset class="cz-box"><legend>Show negative numbers</legend><div class="cz-line">${radio('czd-neg', '', 'In parentheses (300.00)', negCur)}${radio('czd-neg', 'minus', 'With a minus sign -300.00', negCur)}${radio('czd-neg', 'trail', 'With a trailing minus 300.00-', negCur)}</div>
      <label class="check"><input type="checkbox" id="czd-red"${p.red === '0' ? '' : ' checked'}> In bright red</label></fieldset>
      <fieldset class="cz-box"><legend>Show all numbers</legend>
      <label class="check"><input type="checkbox" id="czd-d1000"${p.d1000 === '1' ? ' checked' : ''}> Divided by 1000</label>
      <label class="check"><input type="checkbox" id="czd-dec"${p.dec === '0' ? ' checked' : ''}> Without cents</label>
      <label class="check"><input type="checkbox" id="czd-zb"${p.zb === '1' ? ' checked' : ''}> Except zero amounts (show them blank)</label></fieldset>`;
    const tabs = [['display', 'Display', display], ['filters', 'Filters', filters], ['header', 'Header/Footer', header], ['fonts', 'Fonts & Numbers', fonts]];
    return UI.modal({
      title: 'Customize Report: ' + o.title, wide: true, cls: 'cz-dialog',
      html: `<div class="seg cz-tabs" role="tablist" aria-label="Customize sections">${tabs.map(([k, l], i) => `<button type="button" role="tab" id="czt-${k}" aria-controls="czp-${k}" aria-selected="${i === 0}" data-cztab="${k}" data-testid="czt-${k}">${l}</button>`).join('')}</div>
        ${tabs.map(([k, , h], i) => `<div class="cz-pane" role="tabpanel" id="czp-${k}" aria-labelledby="czt-${k}" data-czpane="${k}"${i ? ' hidden' : ''}>${h}</div>`).join('')}`,
      onMount: (m) => {
        const tabBtns = [...m.querySelectorAll('[data-cztab]')];
        const pick = (t) => { tabBtns.forEach((x) => x.setAttribute('aria-selected', String(x === t))); m.querySelectorAll('[data-czpane]').forEach((x) => { x.hidden = x.dataset.czpane !== t.dataset.cztab; }); };
        tabBtns.forEach((t, i) => {
          t.addEventListener('click', () => pick(t));
          t.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); const n = tabBtns[(i + (e.key === 'ArrowRight' ? 1 : tabBtns.length - 1)) % tabBtns.length]; n.focus(); pick(n); } });
        });
        const q = m.querySelector('#czd-colq');
        if (q) q.addEventListener('input', () => { const s = q.value.trim().toLowerCase(); m.querySelectorAll('[data-colname]').forEach((x) => { x.hidden = !!s && x.dataset.colname.indexOf(s) < 0; }); });
        const rs = m.querySelector('#czd-range');
        if (rs) {
          rs.addEventListener('change', () => { const rr = UI.ranges()[rs.value]; if (rr) { m.querySelector('#czd-from').value = rr[1]; m.querySelector('#czd-to').value = rr[2]; } });
          ['#czd-from', '#czd-to'].forEach((s) => m.querySelector(s).addEventListener('change', () => { rs.value = 'custom'; }));
        }
        const list = m.querySelector('#czd-flist');
        m.querySelector('#czd-fadd').addEventListener('click', () => { list.insertAdjacentHTML('beforeend', fRow(null)); list.lastElementChild.querySelector('select').focus(); });
        list.addEventListener('click', (e) => { const x = e.target.closest('[data-frm]'); if (!x) return; const row = x.closest('.cz-frow'); if (list.children.length > 1) row.remove(); else { row.querySelector('[name=fcol]').value = ''; row.querySelector('[name=fval]').value = ''; } });
        m.querySelector('#czd-revert').addEventListener('click', () => {
          m.querySelectorAll('input[name=col]').forEach((x) => { x.checked = true; });
          const tb = m.querySelector('#czd-tb'); if (tb) tb.value = '';
          const sb = m.querySelector('#czd-sb'); if (sb) sb.value = '';
          const sd = m.querySelector('input[name=czd-sd][value=""]'); if (sd) sd.checked = true;
          UI.toast('Display settings reverted. Press OK to apply.');
        });
      },
      actions: [{ label: 'Cancel', value: null }, { label: 'OK', primary: true, collect: (m) => {
        const v = (s) => { const x = m.querySelector(s); return x ? x.value : ''; };
        const r = (n) => { const x = m.querySelector(`input[name="${n}"]:checked`); return x ? x.value : ''; };
        const on = (s) => { const x = m.querySelector(s); return !!(x && x.checked); };
        const ch = {};
        if (o.kind === 'range') {
          ch.range = v('#czd-range'); ch.from = v('#czd-from'); ch.to = v('#czd-to');
          if (ch.range !== 'custom') { delete ch.from; delete ch.to; }
          else if (!U.isDate(ch.from) || !U.isDate(ch.to) || ch.from > ch.to) { UI.toast('Enter a valid date range.', 'error'); return false; }
        } else if (o.kind === 'asof') { ch.asOf = v('#czd-asof'); if (!U.isDate(ch.asOf)) { UI.toast('Enter a valid date.', 'error'); return false; } }
        if (o.basis) ch.basis = r('czd-basis') || 'accrual';
        const cols = [...m.querySelectorAll('input[name=col]')];
        const hidden = cols.filter((x) => !x.checked).map((x) => x.value);
        ch.hc = hidden.length ? JSON.stringify(hidden) : '';
        ch.tb = v('#czd-tb'); ch.sb = v('#czd-sb'); ch.sd = r('czd-sd') === '1' ? '1' : '';
        const fl = [...m.querySelectorAll('.cz-frow')].map((x) => [x.querySelector('[name=fcol]').value, x.querySelector('[name=fop]').value, x.querySelector('[name=fval]').value.trim()])
          .filter((f) => f[0] && (f[2] !== '' || f[1] === 'blank' || f[1] === 'any'));
        ch.flt = fl.length ? JSON.stringify(fl) : '';
        const st = (k) => { const x = m.querySelector(`input[name=hh][value="${k}"]`); return !!(x && x.checked); };
        ch.hh = CZ.HEAD.filter((x) => x[2] && !st(x[0])).map((x) => x[0]).join(','); ch.hs = CZ.HEAD.filter((x) => !x[2] && st(x[0])).map((x) => x[0]).join(','); ch.ttl = v('#czd-ttl').trim(); ch.sub2 = v('#czd-sub2').trim(); ch.ftx = v('#czd-ftx').trim(); ch.hal = r('czd-hal');
        ch.fsz = v('#czd-fsz'); ch.ffm = v('#czd-ffm'); ch.neg = r('czd-neg'); ch.red = on('#czd-red') ? '' : '0';
        ch.d1000 = on('#czd-d1000') ? '1' : ''; ch.dec = on('#czd-dec') ? '0' : ''; ch.zb = on('#czd-zb') ? '1' : '';
        return ch;
      } }]
    }).then((ch) => { if (ch) o.apply(ch); });
  };
})();
