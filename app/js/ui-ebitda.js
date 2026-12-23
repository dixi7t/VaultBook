/* VaultBook — EBITDA screens (non-GAAP). Draws and collects input only; every figure comes from OB.ebitda (js/ebitda.js).
 * Route #/ebitda?tab=dashboard|mapping|adjustments|scenarios|settings, plus report pages #/report/ebitda… in the Reports center
 * (group "EBITDA (non-GAAP)"), which reuse the report frame of ui-reports.js for period, basis, drill-down and CSV/Excel/PDF/Print.
 */
(function () {
  'use strict';
  const U = OB.util, S = OB.schema, UI = OB.ui, E = OB.ebitda, esc = U.esc, m = UI.m;
  const REPORTS = UI.REPORTS, RENDER = UI.REPORT_RENDER, routes = UI.routes;
  const G = 'EBITDA (non-GAAP)';

  /* ---------- formatting and links ---------- */
  const pct = (v) => v === null || v === undefined ? 'n/m' : v.toFixed(1) + '%';
  const mp = (v) => pct(v);   // margins export as text ("78.5%", "n/m") so PDF, Excel and CSV show the same thing
  const cell = (c, cls) => `<td class="num${cls ? ' ' + cls : ''}">${UI.money(c)}</td>`;
  const glHref = (accountId, from, to, basis) => '#/report/gl?' + UI.qs({ account: accountId, range: 'custom', from, to, basis });
  const plHref = (from, to, basis) => '#/report/pnl?' + UI.qs({ range: 'custom', from, to, basis });
  const a = (href, html) => `<a href="${esc(href)}">${html}</a>`;
  const NONGAAP = 'Non-GAAP measure. EBITDA and Adjusted EBITDA are not defined by US GAAP and should not be considered alternatives to net income or cash flow from operations.';

  /* ---------- shared report parts: notice, validation panel, notes (exports carry them too) ---------- */
  function notice(r) {
    return `<div class="banner info eb-notice" data-testid="eb-nongaap"><strong>Non-GAAP measure.</strong> ${esc(NONGAAP.replace(/^Non-GAAP measure\. /, ''))} Starting point: ${esc(r.netIncomeLabel)}. Account mapping version ${r.mappingVersion || '— (not confirmed)'}.</div>
      ${r.warnings.some((w) => w.code === 'EB-MAP') ? `<div class="banner danger" data-testid="eb-unmapped"><strong>Mapping not confirmed.</strong> Nothing is added back until you confirm which accounts hold interest, taxes, depreciation and amortization. <a href="#/ebitda?tab=mapping">Review the mapping</a></div>` : ''}`;
  }
  function validation(r) {
    const checks = r.checks || [], warns = r.warnings || [];
    return `<section class="eb-validation" data-testid="eb-validation"><h3>Validation</h3>
      <p class="check-line ${r.ok ? 'ok' : 'bad'}">${r.ok ? '✓ All required checks passed.' : '✗ Not ready to issue: see the items below.'}</p>
      <ul class="eb-checks">${checks.map((c) => `<li class="${c.ok ? 'ok' : 'bad'}">${c.ok ? '✓' : '✗'} <span class="muted">${esc(c.code)}</span> ${esc(c.text)}</li>`).join('')}
      ${warns.map((w) => `<li class="w-${esc(w.level)}">${w.level === 'block' ? '✗' : w.level === 'info' ? 'ℹ' : '⚠'} <span class="muted">${esc(w.code)}</span> ${esc(w.text)}${w.accountId ? ' ' + a('#/ebitda?tab=mapping', 'Mapping') : ''}</li>`).join('')}</ul></section>`;
  }
  function notes(r) {
    const adj = (r.adjustments || []);
    return `${adj.length ? `<section class="eb-notes"><h3>Notes to the adjustments</h3><dl>${adj.map((x) => `<dt>(${esc(x.note)}) ${esc(x.title)} — ${esc(x.categoryLabel)}</dt>
        <dd>${esc(x.explanation)}<br><span class="muted small">Prepared by ${esc(x.preparedBy)}; approved by ${esc(x.approvedBy)} on ${esc(U.fmtDate(String(x.approvedAt).slice(0, 10)))}${x.documents.length ? ' · Support: ' + x.documents.map((d) => esc(d.name)).join(', ') : ' · No supporting document attached'}${x.recurrence === 'nonrecurring' ? ' · Assessed as non-recurring' : ''}</span></dd>`).join('')}</dl></section>` : ''}
      ${r.secProfile && r.usefulness ? `<section class="eb-notes"><h3>Why management presents EBITDA</h3><p>${esc(r.usefulness)}</p>${r.otherPurposes ? `<p>${esc(r.otherPurposes)}</p>` : ''}</section>` : ''}
      <section class="eb-notes muted small"><h3>Definitions and limitations</h3><p>EBITDA = net income + interest expense${r.interestIncome === 'ignore' ? '' : ' − interest income'} + income tax expense + depreciation + amortization. Adjusted EBITDA = EBITDA + approved adjustments. EBITDA margin = EBITDA ÷ total revenue (income accounts; other income excluded); “n/m” = not meaningful.</p>
      <ul>${(r.limitations || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>`;
  }
  function matrixTail(r) {
    const rows = [[], [{ v: 'Notes', bold: true }], [NONGAAP], ['Starting point: ' + r.netIncomeLabel + '. Mapping version ' + (r.mappingVersion || 'not confirmed') + '.']];
    (r.adjustments || []).forEach((x) => rows.push(['(' + x.note + ') ' + x.title + ' — ' + x.categoryLabel + ': ' + x.explanation + ' Approved by ' + x.approvedBy + ' on ' + U.fmtDate(String(x.approvedAt).slice(0, 10)) + '.']));
    if (r.secProfile && r.usefulness) rows.push(['Why management presents EBITDA: ' + r.usefulness]);
    (r.limitations || []).forEach((x) => rows.push([x]));
    rows.push([], [{ v: 'Validation: ' + (r.ok ? 'all required checks passed' : 'NOT READY — see items'), bold: true }]);
    (r.checks || []).forEach((c) => rows.push([(c.ok ? 'PASS ' : 'FAIL ') + c.code + ' ' + c.text]));
    (r.warnings || []).forEach((w) => rows.push([(w.level === 'block' ? 'BLOCK ' : w.level === 'info' ? 'INFO ' : 'WARN ') + w.code + ' ' + w.text]));
    return rows;
  }
  const bySelect = (v) => `<label>Columns <select data-rp="by" id="eb-by">${[['total', 'Total only'], ['month', 'Months'], ['quarter', 'Quarters'], ['year', 'Years']].map(([k, l]) => `<option value="${k}"${(v || 'total') === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`;

  /* ---------- 1, 2, 4–6, 8: the reconciliation from net income ---------- */
  function reconciliation(b, p, mode) {
    const r = E.compute(b, { from: p.from, to: p.to, columns: p.by || 'total', basis: p.basis });
    const cols = r.columns, adj = mode !== 'std', detail = mode === 'recon';
    const head = `<thead><tr><th>Reconciliation</th>${cols.map((c) => `<th class="num">${esc(c.label)}</th>`).join('')}</tr></thead>`;
    const mtx = [[{ v: '', bold: true }].concat(cols.map((c) => ({ v: c.label, bold: true })))];
    let html = `<table class="statement eb-table" data-testid="eb-table">${head}<tbody>`;
    // EB-C11: net income first, same weight as EBITDA
    html += `<tr class="grand eb-ni"><td>${esc(r.netIncomeLabel)}</td>${cols.map((c, k) => `<td class="num">${a(plHref(c.from, c.to, r.basis), UI.money(r.netIncome[k]))}</td>`).join('')}</tr>`;
    mtx.push([{ v: r.netIncomeLabel, bold: true }].concat(r.netIncome.map((v) => m(v, true))));
    r.lines.forEach((l) => {
      if (l.excluded) return;
      const one = l.accounts.length === 1 ? l.accounts[0] : null;
      html += `<tr${detail && l.accounts.length ? ' class="eb-group"' : ''}><td>${esc(l.label)}</td>${cols.map((c, k) => `<td class="num">${one ? a(glHref(one.accountId, c.from, c.to, r.basis), UI.money(l.values[k])) : UI.money(l.values[k])}</td>`).join('')}</tr>`;
      mtx.push([l.label].concat(l.values.map((v) => m(v))));
      if (detail || l.accounts.length > 1) l.accounts.forEach((x) => {
        html += `<tr class="eb-acct"><td class="indent">${esc(x.label)}</td>${cols.map((c, k) => `<td class="num">${a(glHref(x.accountId, c.from, c.to, r.basis), UI.money(x.values[k]))}</td>`).join('')}</tr>`;
        mtx.push(['    ' + x.label].concat(x.values.map((v) => m(v))));
      });
    });
    html += `<tr class="grand eb-total" data-testid="eb-ebitda"><td>EBITDA</td>${r.ebitda.map((v) => cell(v)).join('')}</tr>`;
    mtx.push([{ v: 'EBITDA', bold: true }].concat(r.ebitda.map((v) => m(v, true))));
    if (adj) {
      r.adjustments.forEach((x) => {
        const lbl = (x.values.some((v) => v < 0) && !x.values.some((v) => v > 0) ? 'Less: ' : 'Add: ') + x.title + ' (' + x.note + ')';
        html += `<tr><td>${a('#/ebitda?tab=adjustments&open=' + x.id, esc(lbl))}</td>${x.values.map((v) => cell(v)).join('')}</tr>`;
        mtx.push([lbl].concat(x.values.map((v) => m(v))));
      });
      if (!r.adjustments.length) html += `<tr><td class="muted">No approved adjustments in this period</td>${cols.map(() => '<td></td>').join('')}</tr>`;
      html += `<tr class="grand eb-total" data-testid="eb-adjusted"><td>Adjusted EBITDA</td>${r.adjustedEbitda.map((v) => cell(v)).join('')}</tr>`;
      mtx.push([{ v: 'Adjusted EBITDA', bold: true }].concat(r.adjustedEbitda.map((v) => m(v, true))));
    }
    html += `<tr class="eb-sep"><td>Total revenue</td>${cols.map((c, k) => `<td class="num">${a(plHref(c.from, c.to, r.basis), UI.money(r.revenue[k]))}</td>`).join('')}</tr>
      <tr><td>EBITDA margin</td>${r.margin.map((v) => `<td class="num">${pct(v)}</td>`).join('')}</tr>
      ${adj ? `<tr><td>Adjusted EBITDA margin</td>${r.adjustedMargin.map((v) => `<td class="num">${pct(v)}</td>`).join('')}</tr>` : ''}</tbody></table>`;
    mtx.push(['Total revenue'].concat(r.revenue.map((v) => m(v))), ['EBITDA margin'].concat(r.margin.map(mp)));
    if (adj) mtx.push(['Adjusted EBITDA margin'].concat(r.adjustedMargin.map(mp)));
    if (adj && r.pending.length) {
      html += `<section class="eb-pending" data-testid="eb-pending"><h3>Not included (memo)</h3><table class="data compact"><thead><tr><th>Adjustment</th><th>Status</th><th class="num">Amount in period</th></tr></thead><tbody>
        ${r.pending.map((x) => `<tr><td>${a('#/ebitda?tab=adjustments&open=' + x.id, esc(x.title))}</td><td>${esc(x.reason)}</td>${cell(x.values[x.values.length - 1])}</tr>`).join('')}</tbody></table></section>`;
      mtx.push([], [{ v: 'Not included (memo)', bold: true }]);
      r.pending.forEach((x) => mtx.push([x.title + ' — ' + x.reason, m(x.values[x.values.length - 1])]));
    }
    html = notice(r) + html + validation(r) + notes(r);
    return { html, matrix: mtx.concat(matrixTail(r)), toolbar: bySelect(p.by), title: mode === 'std' ? 'EBITDA' : mode === 'recon' ? 'EBITDA Reconciliation from Net Income' : 'Adjusted EBITDA' };
  }
  RENDER.ebitda = (b, p) => reconciliation(b, p, 'std');
  RENDER.ebitdaadj = (b, p) => reconciliation(b, p, 'adj');
  RENDER.ebitdarecon = (b, p) => reconciliation(b, p, 'recon');

  /* ---------- 3: margin ---------- */
  RENDER.ebitdamargin = (b, p) => {
    const r = E.compute(b, { from: p.from, to: p.to, columns: p.by || 'month', basis: p.basis }), cols = r.columns;
    const rows = [['Total revenue', r.revenue, 'm'], ['EBITDA', r.ebitda, 'm'], ['EBITDA margin', r.margin, 'p'], ['Adjusted EBITDA', r.adjustedEbitda, 'm'], ['Adjusted EBITDA margin', r.adjustedMargin, 'p']];
    let html = `<table class="statement eb-table" data-testid="eb-table"><thead><tr><th></th>${cols.map((c) => `<th class="num">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>
      <tr class="grand"><td>${esc(r.netIncomeLabel)}</td>${r.netIncome.map((v) => cell(v)).join('')}</tr>
      ${rows.map(([l, vs, k]) => `<tr${/margin/.test(l) ? ' class="eb-strong"' : ''}><td>${esc(l)}</td>${vs.map((v) => k === 'p' ? `<td class="num">${pct(v)}</td>` : cell(v)).join('')}</tr>`).join('')}</tbody></table>`;
    const mtx = [[''].concat(cols.map((c) => ({ v: c.label, bold: true }))), [r.netIncomeLabel].concat(r.netIncome.map((v) => m(v, true)))].concat(rows.map(([l, vs, k]) => [l].concat(vs.map((v) => k === 'p' ? mp(v) : m(v)))));
    return { html: notice(r) + html + validation(r) + notes(r), matrix: mtx.concat(matrixTail(r)), toolbar: bySelect(p.by || 'month') };
  };

  /* ---------- 7: year over year ---------- */
  RENDER.ebitdayoy = (b, p) => {
    const r = E.yoy(b, { from: p.from, to: p.to, basis: p.basis });
    const lab = (x) => U.fmtDate(x.from) + ' – ' + U.fmtDate(x.to);
    let html = `<table class="statement eb-table" data-testid="eb-table"><thead><tr><th></th><th class="num">${esc(lab(r.current))}</th><th class="num">${esc(lab(r.prior))}</th><th class="num">$ change</th><th class="num">% change</th></tr></thead><tbody>`;
    const mtx = [['', { v: lab(r.current), bold: true }, { v: lab(r.prior), bold: true }, { v: '$ change', bold: true }, { v: '% change', bold: true }]];
    r.rows.forEach((x, i) => {
      const P = x.kind === 'pct', cls = i === 0 || x.kind === 'total' ? ' class="grand"' : '';
      html += `<tr${cls}><td>${esc(x.label)}</td>${P ? `<td class="num">${pct(x.current)}</td><td class="num">${pct(x.prior)}</td><td class="num">${x.change.amount === null ? 'n/m' : x.change.amount.toFixed(1) + ' pts'}</td><td></td>` : cell(x.current) + cell(x.prior) + cell(x.change.amount) + `<td class="num">${pct(x.change.pct)}</td>`}</tr>`;
      mtx.push(P ? [x.label, mp(x.current), mp(x.prior), x.change.amount === null ? 'n/m' : x.change.amount.toFixed(1) + ' pts', ''] : [x.label, m(x.current, !!cls), m(x.prior, !!cls), m(x.change.amount), mp(x.change.pct)]);
    });
    html += '</tbody></table>';
    const rr = Object.assign({}, r.cur, { warnings: r.warnings, checks: r.checks, ok: r.ok });
    return { html: notice(r.cur) + html + validation(rr) + notes(r.cur), matrix: mtx.concat(matrixTail(rr)) };
  };

  /* ---------- 9: trailing twelve months ---------- */
  RENDER.ebitdattm = (b, p) => {
    const r = E.ttm(b, { asOf: p.asOf, basis: p.basis }), c = r.current, q = r.prior;
    const lab = U.fmtDate(r.from) + ' – ' + U.fmtDate(r.to), labP = U.fmtDate(r.priorRange.from) + ' – ' + U.fmtDate(r.priorRange.to);
    const rows = [[c.netIncomeLabel, c.netIncome[0], q.netIncome[0], true]].concat(c.lines.filter((l) => !l.excluded).map((l, k) => [l.label, l.values[0], q.lines.filter((x) => !x.excluded)[k].values[0]]),
      [['EBITDA', c.ebitda[0], q.ebitda[0], true], ['Adjusted EBITDA', c.adjustedEbitda[0], q.adjustedEbitda[0], true]]);
    let html = `${r.partial ? '<div class="banner warn">Partial TTM: the books do not cover the full twelve months.</div>' : ''}
      <table class="statement eb-table" data-testid="eb-table"><thead><tr><th>Trailing twelve months</th><th class="num">${esc(lab)}</th><th class="num">${esc(labP)}</th><th class="num">$ change</th><th class="num">% change</th></tr></thead><tbody>
      ${rows.map(([l, x, y, g]) => { const ch = E.change(x, y); return `<tr${g ? ' class="grand"' : ''}><td>${esc(l)}</td>${cell(x)}${cell(y)}${cell(ch.amount)}<td class="num">${pct(ch.pct)}</td></tr>`; }).join('')}
      <tr><td>EBITDA margin</td><td class="num">${pct(c.margin[0])}</td><td class="num">${pct(q.margin[0])}</td><td></td><td></td></tr></tbody></table>
      <h3>TTM EBITDA by month end</h3>
      ${UI.chart.bars({ categories: r.trend.map((t) => U.monthLabel(t.month + '-01')), series: [{ name: 'EBITDA', values: r.trend.map((t) => t.ebitda), cls: 's1' }, { name: 'Adjusted EBITDA', values: r.trend.map((t) => t.adjustedEbitda), cls: 's2' }], label: 'Trailing twelve month EBITDA by month end', go: (ci) => '#/report/ebitdattm?' + UI.qs({ asOf: r.trend[ci].to, basis: p.basis }) })}
      <table class="data compact" data-tsub="trend"><thead><tr><th>Twelve months ended</th><th class="num">EBITDA</th><th class="num">Adjusted EBITDA</th><th></th></tr></thead><tbody>
      ${r.trend.map((t) => `<tr><td>${a('#/report/ebitdattm?' + UI.qs({ asOf: t.to, basis: p.basis }), esc(U.fmtDate(t.to)))}</td>${cell(t.ebitda)}${cell(t.adjustedEbitda)}<td class="muted small">${t.partial ? 'partial' : ''}</td></tr>`).join('')}</tbody></table>`;
    const mtx = [['Trailing twelve months', { v: lab, bold: true }, { v: labP, bold: true }, { v: '$ change', bold: true }, { v: '% change', bold: true }]]
      .concat(rows.map(([l, x, y, g]) => { const ch = E.change(x, y); return [{ v: l, bold: !!g }, m(x, g), m(y, g), m(ch.amount), mp(ch.pct)]; }), [['EBITDA margin', mp(c.margin[0]), mp(q.margin[0])], [], [{ v: 'Twelve months ended', bold: true }, { v: 'EBITDA', bold: true }, { v: 'Adjusted EBITDA', bold: true }]],
        r.trend.map((t) => [U.fmtDate(t.to) + (t.partial ? ' (partial)' : ''), m(t.ebitda), m(t.adjustedEbitda)]));
    const rr = Object.assign({}, c, { warnings: r.warnings, checks: r.checks, ok: r.ok });
    return { html: notice(c) + html + validation(rr) + notes(c), matrix: mtx.concat(matrixTail(rr)), title: 'Trailing Twelve Months (TTM) EBITDA' };
  };

  /* ---------- 10: bridge / waterfall ---------- */
  function waterfall(r, p) {
    const bars = [{ label: 'EBITDA ' + U.fmtDate(r.prior.from).slice(-4), start: 0, end: r.start, total: true }].concat(r.steps.map((s) => ({ label: s.label, start: s.start, end: s.end, step: s })), [{ label: 'EBITDA ' + U.fmtDate(r.current.from).slice(-4), start: 0, end: r.end, total: true }]);
    const W = 640, H = 280, padL = 64, padB = 86, padT = 12, n = bars.length, gw = (W - padL - 8) / n;
    const vals = bars.flatMap((x) => [x.start, x.end]), max = Math.max(0, ...vals), min = Math.min(0, ...vals), span = (max - min) || 1;
    const y = (v) => padT + (max - v) / span * (H - padT - padB);
    let g = `<line x1="${padL}" x2="${W - 4}" y1="${y(0)}" y2="${y(0)}" class="grid zero"/>`;
    [max, min].forEach((v) => { if (v) g += `<text x="${padL - 6}" y="${y(v) + 4}" text-anchor="end" class="tick">${esc(UI.chart.k(v))}</text>`; });
    bars.forEach((x, i) => {
      const top = y(Math.max(x.start, x.end)), h = Math.max(1, Math.abs(y(x.start) - y(x.end))), cls = x.total ? 'eb-wf-total' : x.end >= x.start ? 'eb-wf-up' : 'eb-wf-down';
      const href = x.step && x.step.accountId ? glHref(x.step.accountId, r.current.from, r.current.to, r.basis) : x.step && x.step.key === 'revenue' ? plHref(r.current.from, r.current.to, r.basis) : '';
      const rect = `<rect x="${padL + i * gw + gw * 0.15}" y="${top}" width="${gw * 0.7}" height="${h}" class="${cls}"><title>${esc(x.label)}: ${esc(U.fmt(x.total ? x.end : x.end - x.start))}</title></rect>`;
      g += href ? `<a href="${esc(href)}">${rect}</a>` : rect;
      g += `<text x="${padL + i * gw + gw / 2}" y="${H - padB + 14}" text-anchor="end" transform="rotate(-35 ${padL + i * gw + gw / 2} ${H - padB + 14})" class="tick">${esc(x.label.length > 20 ? x.label.slice(0, 19) + '…' : x.label)}</text>`;
    });
    return `<figure class="eb-waterfall" data-testid="eb-waterfall"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="EBITDA bridge from ${esc(U.fmt(r.start))} to ${esc(U.fmt(r.end))}">${g}</svg><figcaption class="muted small">Green raises EBITDA, red lowers it; the table below holds the same figures.</figcaption></figure>`;
  }
  RENDER.ebitdabridge = (b, p) => {
    const r = E.bridge(b, { from: p.from, to: p.to, basis: p.basis, compare: p.compare === 'pp' ? 'pp' : 'py' });
    const lab = (x) => U.fmtDate(x.from) + ' – ' + U.fmtDate(x.to);
    let html = waterfall(r, p) + `<table class="statement eb-table" data-testid="eb-table"><thead><tr><th>Bridge</th><th class="num">Change</th><th class="num">Running EBITDA</th></tr></thead><tbody>
      <tr class="grand"><td>EBITDA, ${esc(lab(r.prior))}</td><td></td>${cell(r.start)}</tr>
      ${r.steps.map((s) => `<tr><td>${s.accountId ? a(glHref(s.accountId, r.current.from, r.current.to, r.basis), esc(s.label)) : esc(s.label)}</td>${cell(s.amount)}${cell(s.end)}</tr>`).join('')}
      <tr class="grand"><td>EBITDA, ${esc(lab(r.current))}</td><td></td>${cell(r.end)}</tr></tbody></table>
      <h3>From net income to Adjusted EBITDA (${esc(lab(r.current))})</h3>
      <table class="statement narrow eb-table" data-tsub="ni"><tbody><tr class="grand"><td>${esc(r.reconciliation.netIncomeLabel)}</td>${cell(r.reconciliation.netIncome[0])}</tr>
      ${r.reconciliation.lines.filter((l) => !l.excluded).map((l) => `<tr><td>${esc(l.label)}</td>${cell(l.values[0])}</tr>`).join('')}
      <tr class="grand"><td>EBITDA</td>${cell(r.reconciliation.ebitda[0])}</tr>
      ${r.reconciliation.adjustments.map((x) => `<tr><td>${esc(x.title)} (${esc(x.note)})</td>${cell(x.values[0])}</tr>`).join('')}
      <tr class="grand"><td>Adjusted EBITDA</td>${cell(r.reconciliation.adjustedEbitda[0])}</tr></tbody></table>`;
    const mtx = [[{ v: 'Bridge', bold: true }, { v: 'Change', bold: true }, { v: 'Running EBITDA', bold: true }], [{ v: 'EBITDA, ' + lab(r.prior), bold: true }, '', m(r.start, true)]]
      .concat(r.steps.map((s) => [s.label, m(s.amount), m(s.end)]), [[{ v: 'EBITDA, ' + lab(r.current), bold: true }, '', m(r.end, true)]]);
    const toolbar = `<label>Compare with <select data-rp="compare" id="eb-cmp"><option value="py">Same period last year</option><option value="pp"${p.compare === 'pp' ? ' selected' : ''}>Previous period</option></select></label>`;
    const rr = Object.assign({}, r.reconciliation, { warnings: r.warnings, checks: r.checks, ok: r.ok });
    return { html: notice(r.reconciliation) + html + validation(rr) + notes(r.reconciliation), matrix: mtx.concat(matrixTail(rr)), toolbar, title: 'EBITDA Bridge' };
  };

  /* ---------- 11: budget vs actual ---------- */
  RENDER.ebitdabva = (b, p) => {
    const buds = b.activeBudgets();
    const r = E.budgetVsActual(b, { from: p.from, to: p.to, budgetId: p.budget, columns: p.by || 'total', basis: p.basis });
    const toolbar = `<label>Budget <select data-rp="budget" id="eb-bud">${buds.map((x) => `<option value="${esc(x.id)}"${x.id === r.budgetId ? ' selected' : ''}>${esc(x.name)}</option>`).join('') || '<option value="">(no budgets)</option>'}</select></label>${bySelect(p.by)}`;
    if (r.none) return { html: notice(r.actual) + UI.empty('There is no budget yet.', '<a class="btn primary" href="#/budgets">Create a budget</a>'), matrix: [], toolbar };
    const cols = r.columns;
    let html = `<table class="statement eb-table" data-testid="eb-table"><thead><tr><th rowspan="2"></th>${cols.map((c) => `<th class="num" colspan="4">${esc(c.label)}</th>`).join('')}</tr>
      <tr>${cols.map(() => '<th class="num">Actual</th><th class="num">Budget</th><th class="num">Over budget</th><th class="num">% of budget</th>').join('')}</tr></thead><tbody>`;
    const mtx = [[''].concat(cols.flatMap((c) => [{ v: c.label + ' Actual', bold: true }, { v: 'Budget', bold: true }, { v: 'Over budget', bold: true }, { v: '% of budget', bold: true }]))];
    r.rows.forEach((x, i) => {
      const g = i === 0 || x.total;
      html += `<tr${g ? ' class="grand"' : ''}><td>${esc(x.label)}</td>${cols.map((c, k) => cell(x.actual[k]) + `<td class="num">${a('#/budget/' + r.budgetId, UI.money(x.budget[k]))}</td>` + cell(x.over[k]) + `<td class="num">${pct(x.pctOfBudget[k])}</td>`).join('')}</tr>`;
      mtx.push([{ v: x.label, bold: g }].concat(cols.flatMap((c, k) => [m(x.actual[k], g), m(x.budget[k], g), m(x.over[k]), mp(x.pctOfBudget[k])])));
    });
    html += `<tr><td>EBITDA margin</td>${cols.map((c, k) => `<td class="num">${pct(r.margin.actual[k])}</td><td class="num">${pct(r.margin.budget[k])}</td><td></td><td></td>`).join('')}</tr></tbody></table>
      <p class="muted small">Budget: ${esc(r.budgetName)}. Budgeted EBITDA = budgeted net income + budgeted amounts on the mapped interest, tax, depreciation and amortization accounts.</p>`;
    const rr = Object.assign({}, r.actual, { warnings: r.warnings, checks: r.checks, ok: r.ok });
    return { html: notice(r.actual) + html + validation(rr) + notes(r.actual), matrix: mtx.concat(matrixTail(rr)), toolbar, title: 'Budget vs. Actual EBITDA' };
  };

  /* ---------- 12: by class ---------- */
  RENDER.ebitdaclass = (b, p) => {
    const r = E.byClass(b, { from: p.from, to: p.to, basis: p.basis }), cols = r.columns.concat([r.total]);
    const tot = E.compute(b, { from: p.from, to: p.to, basis: p.basis });
    const rowsDef = [[tot.netIncomeLabel, (c) => c.netIncome, true]].concat(E.ROLES.map((ro, k) => [ro.short, (c) => c.lines[k]]).filter((x, k) => !tot.lines[k].excluded), [['EBITDA', (c) => c.ebitda, true], ['Total revenue', (c) => c.revenue]]);
    let html = `<table class="statement eb-table" data-testid="eb-table"><thead><tr><th></th>${cols.map((c) => `<th class="num">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>
      ${rowsDef.map(([l, f, g]) => `<tr${g ? ' class="grand"' : ''}><td>${esc(l)}</td>${cols.map((c) => cell(f(c))).join('')}</tr>`).join('')}
      <tr><td>EBITDA margin</td>${cols.map((c) => `<td class="num">${pct(c.margin)}</td>`).join('')}</tr></tbody></table>`;
    const mtx = [[''].concat(cols.map((c) => ({ v: c.label, bold: true })))].concat(rowsDef.map(([l, f, g]) => [{ v: l, bold: !!g }].concat(cols.map((c) => m(f(c), g)))), [['EBITDA margin'].concat(cols.map((c) => mp(c.margin)))]);
    const rr = Object.assign({}, tot, { warnings: r.warnings, checks: r.checks, ok: r.ok });
    return { html: notice(tot) + html + validation(rr) + notes(tot), matrix: mtx.concat(matrixTail(rr)), title: 'EBITDA by Class' };
  };

  /* ---------- report list (Reports center group) ---------- */
  Object.assign(REPORTS, {
    ebitdahome: { title: 'EBITDA dashboard', group: G, href: '#/ebitda', desc: 'Net income, EBITDA, Adjusted EBITDA, margin and TTM at a glance, with the account mapping, adjustments and scenarios.' },
    ebitda: { title: 'EBITDA', group: G, kind: 'range', basis: true, keep: ['by'], desc: 'Standard EBITDA reconciled from net income: interest, income taxes, depreciation and amortization only. Columns by month, quarter or year.' },
    ebitdamonth: { title: 'Monthly EBITDA', hidden: true, group: G, alias: ['ebitda', { by: 'month' }], desc: 'EBITDA by month.' },
    ebitdaqtr: { title: 'Quarterly EBITDA', hidden: true, group: G, alias: ['ebitda', { by: 'quarter' }], desc: 'EBITDA by quarter.' },
    ebitdayear: { title: 'Annual EBITDA', hidden: true, group: G, alias: ['ebitda', { by: 'year', range: 'all' }], desc: 'EBITDA by year.' },
    ebitdaadj: { title: 'Adjusted EBITDA', group: G, kind: 'range', basis: true, keep: ['by'], desc: 'EBITDA plus approved, itemized adjustments with notes, approvals and supporting documents; unapproved items listed as a memo.' },
    ebitdarecon: { title: 'EBITDA Reconciliation from Net Income', group: G, kind: 'range', basis: true, keep: ['by'], desc: 'Net income to EBITDA and Adjusted EBITDA with every account behind each add-back.' },
    ebitdamargin: { title: 'EBITDA Margin', group: G, kind: 'range', basis: true, keep: ['by'], desc: 'Revenue, EBITDA and Adjusted EBITDA with margins by period.' },
    ebitdayoy: { title: 'EBITDA Year over Year', group: G, kind: 'range', basis: true, desc: 'This period against the same period last year, with $ and % change.' },
    ebitdattm: { title: 'Trailing Twelve Months (TTM) EBITDA', group: G, kind: 'asof', basis: true, desc: 'Twelve months ending with the chosen month, the prior TTM, and a TTM trend.' },
    ebitdabridge: { title: 'EBITDA Bridge', group: G, kind: 'range', basis: true, keep: ['compare'], desc: 'Waterfall from last year’s (or the previous period’s) EBITDA to this period’s, by revenue and expense driver.' },
    ebitdabva: { title: 'Budget vs. Actual EBITDA', group: G, feature: 'budgets', kind: 'range', basis: true, keep: ['budget', 'by'], desc: 'Actual EBITDA against budgeted EBITDA, with amount over budget and % of budget.' },
    ebitdaclass: { title: 'EBITDA by Class', group: G, feature: 'classes', kind: 'range', basis: true, desc: 'EBITDA by class (department, location or job), with Unallocated and a total that ties to the company.' },
    ebitdascn: { title: 'EBITDA Forecast and Pro Forma', group: G, href: '#/ebitda?tab=scenarios', desc: 'Forecast and pro forma EBITDA with their assumptions disclosed.' }
  });

  /* ====================== #/ebitda — dashboard, mapping, adjustments, scenarios, settings ====================== */
  const TABS = [['dashboard', 'Dashboard'], ['mapping', 'Account mapping'], ['adjustments', 'Adjustments'], ['scenarios', 'Forecast & pro forma'], ['settings', 'Presentation']];
  routes.ebitda = (el, r) => {
    const tab = TABS.some(([k]) => k === (r.params || {}).tab) ? r.params.tab : 'dashboard';
    el.innerHTML = UI.page('EBITDA (non-GAAP)', `<a class="btn" href="#/reports">All reports</a>`, `<nav class="tabs" role="tablist">${TABS.map(([k, l]) => `<a role="tab" href="#/ebitda?tab=${k}" class="${k === tab ? 'on' : ''}" aria-selected="${k === tab}">${l}</a>`).join('')}</nav><div id="eb-tab" data-testid="eb-tab-${tab}"></div>`);
    const host = el.querySelector('#eb-tab');
    ({ dashboard, mapping, adjustments, scenarios, settings })[tab](host, r.params || {});
  };

  /* ---------- dashboard ---------- */
  function dashboard(host, q) {
    const b = UI.book, rg = UI.ranges(), key = rg[q.range] ? q.range : UI.defaultRange('fyToDate'), from = rg[key][1], to = rg[key][2], basis = q.basis || b.company.basis;
    const r = E.compute(b, { from, to, basis, columns: 'month' }), last = r.columns.length - 1, t = E.ttm(b, { asOf: to, basis });
    const tile = (label, v, href, id, isPct) => `<a class="eb-tile" href="${esc(href)}" data-testid="eb-tile-${id}"><span class="muted small">${esc(label)}</span><strong>${isPct ? pct(v) : UI.money(v)}</strong></a>`;
    const mo = r.columns.length > 1 ? r.columns.slice(0, -1) : r.columns;
    const qs = (id) => '#/report/' + id + '?' + UI.qs({ range: key, basis });
    const pending = E.adjustments(b).filter((x) => x.status === 'submitted' || x.status === 'draft').length;
    const unmapped = r.warnings.filter((w) => w.code === 'EB-UNMAPPED' || w.code === 'EB-MAP').length;
    host.innerHTML = `<form class="toolbar wrap" id="eb-dash"><label>Period ${UI.rangeSelect('eb-range', key)}</label><label>Basis <select id="eb-basis"><option value="accrual">Accrual</option><option value="cash"${basis === 'cash' ? ' selected' : ''}>Cash</option></select></label></form>
      ${notice(r)}
      <div class="eb-tiles">${tile(r.netIncomeLabel, r.netIncome[last], plHref(from, to, basis), 'ni')}${tile('EBITDA', r.ebitda[last], qs('ebitda'), 'ebitda')}${tile('Adjusted EBITDA', r.adjustedEbitda[last], qs('ebitdaadj'), 'adjusted')}${tile('EBITDA margin', r.margin[last], qs('ebitdamargin'), 'margin', true)}${tile('TTM EBITDA' + (t.partial ? ' (partial)' : ''), t.current.ebitda[0], '#/report/ebitdattm?' + UI.qs({ asOf: to, basis }), 'ttm')}</div>
      <div class="eb-dash-grid"><section class="card"><div class="card-head"><h2>EBITDA by month</h2></div>
        ${UI.chart.bars({ categories: mo.map((c) => c.label), series: [{ name: 'EBITDA', values: mo.map((c, k) => r.ebitda[k]), cls: 's1' }, { name: 'Adjusted EBITDA', values: mo.map((c, k) => r.adjustedEbitda[k]), cls: 's2' }], label: 'EBITDA by month', go: (ci) => '#/report/ebitda?' + UI.qs({ range: 'custom', from: mo[ci].from, to: mo[ci].to, basis }) })}</section>
      <section class="card"><div class="card-head"><h2>To do</h2></div><ul class="eb-todo">
        <li>${unmapped ? `⚠ ${unmapped} mapping item${unmapped === 1 ? '' : 's'} to review — ${a('#/ebitda?tab=mapping', 'Account mapping')}` : '✓ Account mapping confirmed (version ' + r.mappingVersion + ')'}</li>
        <li>${pending ? `${pending} adjustment${pending === 1 ? '' : 's'} waiting (draft or submitted) — ${a('#/ebitda?tab=adjustments', 'Adjustments')}` : '✓ No adjustments waiting'}</li>
        <li>${r.ok ? '✓ All required checks pass for this period' : '✗ Required checks need attention — see Validation below'}</li></ul>
        <h3>Reports</h3><ul class="eb-links">${Object.keys(REPORTS).filter((k) => REPORTS[k].group === G && !REPORTS[k].hidden && k !== 'ebitdahome' && (!REPORTS[k].feature || b.feature(REPORTS[k].feature))).map((k) => `<li>${a(REPORTS[k].href || qs(k), esc(REPORTS[k].title))}</li>`).join('')}</ul></section></div>
      ${validation(r)}`;
    const go = () => UI.go('#/ebitda?' + UI.qs({ tab: 'dashboard', range: host.querySelector('#eb-range').value === 'custom' ? 'fyToDate' : host.querySelector('#eb-range').value, basis: host.querySelector('#eb-basis').value }));
    host.querySelector('#eb-range').addEventListener('change', go); host.querySelector('#eb-basis').addEventListener('change', go);
  }

  /* ---------- account mapping ---------- */
  function mapping(host) {
    const b = UI.book, set = E.settings(b), sug = E.suggest(b), ent = OB.reports.entries(b, 'accrual');
    const roleSel = (s) => `<select data-acc="${esc(s.accountId)}" aria-label="EBITDA role for ${esc(s.label)}"><option value="">Stays in EBITDA (operating)</option>${E.ROLES.filter((ro) => (ro.side === 'income') === (S.TYPE[s.type].cls === 'income')).map((ro) => `<option value="${ro.id}"${set.mapping[s.accountId] === ro.id ? ' selected' : ''}>${esc(ro.label)}</option>`).join('')}</select>`;
    const used = (id) => (ent[id] || []).length;
    const rows = sug.filter((s) => s.active || set.mapping[s.accountId] || used(s.accountId));
    host.innerHTML = `<p>Choose which income and expense accounts hold <strong>interest, income taxes, depreciation and amortization</strong>. Only these are added back for EBITDA. Suggestions are not applied until you confirm; each confirmation is saved as a new version in the audit log.</p>
      <p class="muted small">${set.version ? `Version ${set.version}, confirmed ${esc(new Date(set.confirmedAt).toLocaleString())}.` : 'Not confirmed yet.'} Taxes and licenses, payroll, sales and property taxes are operating expenses, not income taxes. Debt issuance cost amortization is interest (ASC 835-30-45-3).</p>
      <table class="data eb-map" data-testid="eb-map"><thead><tr><th>Account</th><th>Type</th><th>EBITDA role</th><th>Suggested</th><th>Notes</th></tr></thead><tbody>
      ${rows.map((s) => `<tr data-row="${esc(s.accountId)}"><td>${esc(s.label)}${s.active ? '' : ' <span class="badge">inactive</span>'}</td><td>${esc(S.TYPE[s.type].label || s.type)}</td><td>${roleSel(s)}</td>
        <td>${s.role ? `${esc(E.ROLE[s.role].label)}<div class="muted small">${esc(s.reasons.join('; '))}</div>` : '<span class="muted">—</span>'}</td><td class="small">${s.warnings.map((w) => '⚠ ' + esc(w)).join('<br>')}</td></tr>`).join('')}</tbody></table>
      <fieldset class="eb-int"><legend>Interest income</legend>
        <label class="check"><input type="radio" name="eb-ii" value="deduct"${set.interestIncome !== 'ignore' ? ' checked' : ''}> Deduct interest income (interest shown net)</label>
        <label class="check"><input type="radio" name="eb-ii" value="ignore"${set.interestIncome === 'ignore' ? ' checked' : ''}> Leave interest income inside EBITDA (only interest expense added back)</label>
        <p class="muted small">Practice varies and SEC guidance does not say; have your CPA confirm the choice and disclose it.</p></fieldset>
      <label class="field"><span>Note (optional, kept with this version)</span><input id="eb-map-note" maxlength="500" value="${esc(set.note)}"></label>
      <div class="actions"><button type="button" class="btn" id="eb-use-sug">Fill in suggestions</button><button type="button" class="btn primary" id="eb-map-save" data-testid="eb-map-save">Confirm mapping</button></div>`;
    host.querySelector('#eb-use-sug').addEventListener('click', () => {
      sug.forEach((s) => { const sel = host.querySelector(`select[data-acc="${CSS.escape(s.accountId)}"]`); if (sel && s.role) sel.value = s.role; });
      UI.toast('Suggestions filled in. Review them, then confirm.');
    });
    host.querySelector('#eb-map-save').addEventListener('click', () => {
      const mp2 = {}; host.querySelectorAll('select[data-acc]').forEach((s) => { if (s.value) mp2[s.dataset.acc] = s.value; });
      const ii = (host.querySelector('[name="eb-ii"]:checked') || {}).value;
      b.saveEbitdaMapping({ mapping: mp2, interestIncome: ii, note: host.querySelector('#eb-map-note').value })
        .then((x) => { UI.toast('Mapping confirmed (version ' + x.version + ').'); UI.render(); }, UI.error);
    });
  }

  /* ---------- adjustments ---------- */
  const STATUS_BADGE = { draft: '<span class="badge">Draft</span>', submitted: '<span class="badge warn">Submitted</span>', approved: '<span class="badge ok">Approved</span>', rejected: '<span class="badge danger">Rejected</span>' };
  function adjustments(host, q) {
    const b = UI.book, list = E.adjustments(b).sort((x, y) => (y.updatedAt || '').localeCompare(x.updatedAt || ''));
    const dateOf = (x) => x.basis === 'linked' ? (E.reviewAdjustment(b, x).date || '') : x.date;
    host.innerHTML = `<p>Adjustments turn EBITDA into <strong>Adjusted EBITDA</strong>. Each needs an explanation and goes Draft → Submitted → Approved by a named person before it counts. Nothing is approved automatically, and your transactions are never changed.</p>
      <div class="actions"><button type="button" class="btn primary" id="eb-adj-new" data-testid="eb-adj-new">+ New adjustment</button></div>
      ${list.length ? `<table class="data" data-testid="eb-adj-list"><thead><tr><th>Adjustment</th><th>Category</th><th>Date</th><th class="num">Amount</th><th>Status</th><th>Prepared</th><th>Approved</th><th class="num">Docs</th></tr></thead><tbody>
      ${list.map((x) => `<tr class="click" data-open="${esc(x.id)}" tabindex="0"><td><a href="#" data-open="${esc(x.id)}">${esc(x.title)}</a></td><td>${esc(E.CATEGORY[x.category].label)}</td><td>${esc(U.fmtDate(dateOf(x)))}</td>${cell(x.amount)}<td>${STATUS_BADGE[x.status]}</td><td>${esc(x.preparedBy)}</td><td>${esc(x.approvedBy || '')}</td><td class="num">${b.attachmentsFor(x.id).length}</td></tr>`).join('')}</tbody></table>`
        : UI.empty('No adjustments yet. Without approved adjustments, Adjusted EBITDA equals EBITDA.')}`;
    host.querySelector('#eb-adj-new').addEventListener('click', () => editAdjustment(null));
    host.querySelectorAll('[data-open]').forEach((x) => x.addEventListener('click', (e) => { e.preventDefault(); openAdjustment(x.dataset.open); }));
    host.querySelectorAll('tr[data-open]').forEach((x) => x.addEventListener('keydown', (e) => { if (e.key === 'Enter') openAdjustment(x.dataset.open); }));
    if (q.open && b.ebitdaAdjustmentById(q.open)) openAdjustment(q.open);
  }

  /** Lines that can be linked: posted lines on income/expense accounts not mapped to an EBITDA role, in a date range. */
  function linkableLines(b, from, to, accountId, text) {
    const set = E.settings(b), out = [], tx = (text || '').toLowerCase();
    b.posted().forEach((t) => {
      if (t.date < from || t.date > to) return;
      t.splits.forEach((s, i) => {
        const acc = b.accById[s.accountId];
        if (!acc || !S.isPL(acc.type) || set.mapping[s.accountId]) return;
        if (accountId && s.accountId !== accountId) return;
        const label = UI.typeLabel(t.type) + (t.number ? ' ' + t.number : '') + ' · ' + (UI.contactName(t.contactId || s.contactId) || '') + ' · ' + (s.memo || t.memo || '');
        if (tx && (label + ' ' + b.accountLabel(s.accountId)).toLowerCase().indexOf(tx) < 0) return;
        out.push({ txnId: t.id, i, date: t.date, label, account: b.accountLabel(s.accountId), amount: s.amount });
      });
    });
    return out.sort((x, y) => x.date < y.date ? -1 : x.date > y.date ? 1 : 0).slice(0, 300);
  }

  function editAdjustment(prior) {
    const b = UI.book, x = prior || { basis: 'linked', category: '', recurrence: '', links: [], date: U.today() };
    const picked = new Set((x.links || []).map((l) => l.txnId + '#' + l.i));
    const rg = UI.ranges();
    const html = `<div class="form-grid eb-adj-form">
      <label class="field span2"><span>Title</span><input id="ea-title" maxlength="120" value="${esc(x.title || '')}"></label>
      <label class="field"><span>Category</span><select id="ea-cat"><option value="">Choose…</option>${E.CATEGORIES.map((c) => `<option value="${c.id}"${x.category === c.id ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}</select></label>
      <label class="field"><span>Recurrence</span><select id="ea-rec"><option value="">Not assessed</option><option value="nonrecurring"${x.recurrence === 'nonrecurring' ? ' selected' : ''}>Non-recurring</option><option value="recurring"${x.recurrence === 'recurring' ? ' selected' : ''}>Recurring</option></select></label>
      <label class="field span2"><span>Explanation (why this is adjusted)</span><textarea id="ea-expl" rows="3" maxlength="4000">${esc(x.explanation || '')}</textarea></label>
      <label class="field"><span>Prepared by</span><input id="ea-by" maxlength="100" value="${esc(x.preparedBy || '')}"></label>
      <label class="check"><input type="checkbox" id="ea-cash"${x.cashSettled ? ' checked' : ''}> Settled in cash</label>
      <fieldset class="span2"><legend>Amount</legend>
        <label class="check"><input type="radio" name="ea-basis" value="linked"${x.basis !== 'manual' ? ' checked' : ''}> From transaction lines (recommended; traced to the books)</label>
        <label class="check"><input type="radio" name="ea-basis" value="manual"${x.basis === 'manual' ? ' checked' : ''}> Enter an amount</label>
        <div id="ea-manual" class="form-grid"${x.basis === 'manual' ? '' : ' hidden'}><label class="field"><span>Date</span><input type="date" id="ea-date" value="${esc(x.date || U.today())}"></label>
          <label class="field"><span>Amount (+ raises Adjusted EBITDA)</span><input id="ea-amt" inputmode="decimal" value="${x.basis === 'manual' && x.amount ? esc(U.fmt(x.amount, {}).replace(/,/g, '')) : ''}"></label></div>
        <div id="ea-linked"${x.basis === 'manual' ? ' hidden' : ''}><div class="toolbar wrap"><label>From <input type="date" id="ea-from" value="${esc(rg.lastFY[1])}"></label><label>To <input type="date" id="ea-to" value="${esc(U.today())}"></label>
          <label>Account <select id="ea-acc"><option value="">Any income or expense account</option>${b.sortedAccounts((ac) => S.isPL(ac.type) && !E.settings(b).mapping[ac.id]).map((ac) => `<option value="${esc(ac.id)}">${esc(b.accountLabel(ac.id))}</option>`).join('')}</select></label>
          <label>Search <input type="search" id="ea-q"></label></div>
          <p class="muted small">Lines in accounts mapped to interest, taxes, depreciation or amortization are not listed: they are already added back. <span id="ea-sum"></span></p>
          <div class="eb-lines scroll-area" id="ea-lines"></div></div></fieldset></div>`;
    UI.modal({ title: prior ? 'Edit adjustment' : 'New adjustment', wide: true, html,
      onMount: (md) => {
        const drawLines = () => {
          const list = linkableLines(b, md.querySelector('#ea-from').value || '1900-01-01', md.querySelector('#ea-to').value || '2999-12-31', md.querySelector('#ea-acc').value, md.querySelector('#ea-q').value);
          (x.links || []).forEach((l) => { if (!list.some((y) => y.txnId === l.txnId && y.i === l.i)) { const t = b.txById[l.txnId]; if (t) list.unshift({ txnId: l.txnId, i: l.i, date: t.date, label: UI.typeLabel(t.type) + (t.number ? ' ' + t.number : ''), account: b.accountLabel(l.accountId), amount: l.amount }); } });
          md.querySelector('#ea-lines').innerHTML = list.length ? `<table class="data compact"><thead><tr><th><span class="sr-only">Pick</span></th><th>Date</th><th>Transaction</th><th>Account</th><th class="num">Amount</th></tr></thead><tbody>${list.map((l) => `<tr><td><input type="checkbox" data-line="${esc(l.txnId + '#' + l.i)}"${picked.has(l.txnId + '#' + l.i) ? ' checked' : ''} aria-label="Link ${esc(l.label)}"></td><td>${esc(U.fmtDate(l.date))}</td><td>${esc(l.label)}</td><td>${esc(l.account)}</td>${cell(l.amount)}</tr>`).join('')}</tbody></table>` : '<p class="muted">No lines match.</p>';
          md.querySelectorAll('[data-line]').forEach((c) => c.addEventListener('change', () => { if (c.checked) picked.add(c.dataset.line); else picked.delete(c.dataset.line); sum(); }));
          sum();
        };
        const sum = () => { let t = 0; picked.forEach((k) => { const [id, i] = k.split('#'); const tx = b.txById[id]; if (tx && tx.splits[+i]) t += tx.splits[+i].amount; }); md.querySelector('#ea-sum').textContent = picked.size + ' line' + (picked.size === 1 ? '' : 's') + ' picked, total ' + U.fmt(t, { symbol: true }) + '.'; };
        ['#ea-from', '#ea-to', '#ea-acc'].forEach((s) => md.querySelector(s).addEventListener('change', drawLines));
        md.querySelector('#ea-q').addEventListener('input', drawLines);
        md.querySelectorAll('[name="ea-basis"]').forEach((r) => r.addEventListener('change', () => { const man = md.querySelector('[name="ea-basis"]:checked').value === 'manual'; md.querySelector('#ea-manual').hidden = !man; md.querySelector('#ea-linked').hidden = man; }));
        drawLines();
      },
      actions: [{ label: 'Cancel', value: null }, { label: 'Save as draft', primary: true, collect: (md) => ({
        id: prior ? prior.id : undefined, version: prior ? prior.version : undefined, title: md.querySelector('#ea-title').value, category: md.querySelector('#ea-cat').value,
        recurrence: md.querySelector('#ea-rec').value, explanation: md.querySelector('#ea-expl').value, preparedBy: md.querySelector('#ea-by').value, cashSettled: md.querySelector('#ea-cash').checked,
        basis: md.querySelector('[name="ea-basis"]:checked').value, date: md.querySelector('#ea-date').value, amount: md.querySelector('#ea-amt').value,
        links: [...picked].map((k) => { const [txnId, i] = k.split('#'); return { txnId, i: +i }; }) }) }]
    }).then((v) => v && b.saveEbitdaAdjustment(v).then((s) => { UI.toast(prior && prior.status !== 'draft' ? 'Saved. It is a draft again and needs approval.' : 'Saved as a draft.'); UI.go('#/ebitda?tab=adjustments&open=' + s.id); }, (e) => { UI.error(e); editAdjustment(Object.assign({}, prior || {}, v, { links: v.links })); }));
  }

  function openAdjustment(id) {
    const b = UI.book, x = b.ebitdaAdjustmentById(id); if (!x) return;
    const rv = E.reviewAdjustment(b, x);
    const lines = (x.links || []).map((l) => { const t = b.txById[l.txnId]; return `<tr><td>${t ? UI.txnLink(t) : '(missing)'}</td><td>${t ? esc(U.fmtDate(t.date)) : ''}</td><td>${esc(b.accountLabel(l.accountId))}</td>${cell(l.amount)}</tr>`; }).join('');
    const btn = (k, l, cls) => `<button type="button" class="btn ${cls || ''}" data-act="${k}" data-testid="eb-act-${k}">${l}</button>`;
    const acts = { draft: btn('edit', 'Edit') + btn('submit', 'Submit for approval', 'primary') + btn('delete', 'Delete', 'danger'), submitted: btn('edit', 'Edit') + btn('reject', 'Reject', 'danger') + btn('approve', 'Approve', 'primary'), approved: btn('edit', 'Edit (removes approval)') + btn('reject', 'Reject', 'danger'), rejected: btn('edit', 'Edit') + btn('delete', 'Delete', 'danger') }[x.status];
    UI.modal({ title: x.title, wide: true, cls: 'eb-adj-view', html: `<p>${STATUS_BADGE[x.status]} ${esc(E.CATEGORY[x.category].label)} · <strong>${UI.money(x.amount)}</strong> · ${x.basis === 'linked' ? 'from transaction lines' : 'entered amount dated ' + esc(U.fmtDate(x.date))}${x.recurrence ? ' · ' + esc(x.recurrence === 'nonrecurring' ? 'non-recurring' : 'recurring') : ''}${x.cashSettled ? ' · settled in cash' : ''}</p>
      <p>${esc(x.explanation)}</p>
      <p class="muted small">Prepared by ${esc(x.preparedBy)}${x.submittedAt ? ' · submitted ' + esc(new Date(x.submittedAt).toLocaleString()) : ''}${x.approvedBy ? ' · approved by ' + esc(x.approvedBy) + ' on ' + esc(new Date(x.approvedAt).toLocaleString()) + (x.approvalNote ? ' (“' + esc(x.approvalNote) + '”)' : '') : ''}${x.rejectedBy ? ' · rejected by ' + esc(x.rejectedBy) + ': ' + esc(x.rejectReason) : ''}</p>
      ${lines ? `<table class="data compact"><thead><tr><th>Transaction</th><th>Date</th><th>Account</th><th class="num">Amount</th></tr></thead><tbody>${lines}</tbody></table>` : ''}
      ${rv.errors.length || rv.warnings.length ? `<ul class="eb-checks">${rv.errors.map((e) => `<li class="bad">✗ ${esc(e)}</li>`).join('')}${rv.warnings.map((w) => `<li class="w-warn">⚠ <span class="muted">${esc(w.code)}</span> ${esc(w.text)}</li>`).join('')}</ul>` : ''}
      <div id="ea-att"></div><div class="actions eb-acts">${acts}</div>`,
      actions: [{ label: 'Close', value: null }],
      onMount: (md, close) => {
        const away = () => { if (document.body.contains(md)) close(null); };   // a link inside (transaction, report) leaves the page: close the window with it
        window.addEventListener('hashchange', away, { once: true });
        UI.attachCard(md.querySelector('#ea-att'), x.id);
        md.querySelectorAll('[data-act]').forEach((bt) => bt.addEventListener('click', () => {
          const act = bt.dataset.act, done = (msg) => () => { UI.toast(msg); close(null); UI.render(); };
          if (act === 'edit') { close(null); return editAdjustment(x); }
          if (act === 'submit') return b.submitEbitdaAdjustment(x.id).then(done('Submitted for approval.'), UI.error);
          if (act === 'delete') return UI.confirm('Delete adjustment', '<p>Delete this adjustment? The record and its history stay in the audit log.</p>', { danger: true, ok: 'Delete' }).then((ok) => ok && b.deleteEbitdaAdjustment(x.id).then(done('Adjustment deleted.'), UI.error));
          if (act === 'approve') return UI.modal({ title: 'Approve adjustment', html: `<p>Approving includes <strong>${esc(x.title)}</strong> (${UI.money(x.amount)}) in Adjusted EBITDA.${rv.warnings.length ? ' You are acknowledging ' + rv.warnings.length + ' warning' + (rv.warnings.length === 1 ? '' : 's') + '.' : ''}</p><p class="muted small">VaultBook has no user accounts: your typed name is recorded in the audit log as the approver.</p>
              <label class="field"><span>Approved by</span><input id="ap-by" maxlength="100"></label><label class="field"><span>Note (optional)</span><input id="ap-note" maxlength="1000"></label>`,
            actions: [{ label: 'Cancel', value: null }, { label: 'Approve', primary: true, collect: (m2) => ({ by: m2.querySelector('#ap-by').value, note: m2.querySelector('#ap-note').value }) }] })
            .then((v) => v && b.approveEbitdaAdjustment(x.id, v).then(done('Approved.'), UI.error));
          if (act === 'reject') return UI.modal({ title: 'Reject adjustment', html: `<label class="field"><span>Rejected by</span><input id="rj-by" maxlength="100"></label><label class="field"><span>Reason</span><textarea id="rj-why" rows="3" maxlength="1000"></textarea></label>`,
            actions: [{ label: 'Cancel', value: null }, { label: 'Reject', danger: true, collect: (m2) => ({ by: m2.querySelector('#rj-by').value, reason: m2.querySelector('#rj-why').value }) }] })
            .then((v) => v && b.rejectEbitdaAdjustment(x.id, v).then(done('Rejected.'), UI.error));
        }));
      } });
  }

  /* ---------- forecast and pro forma ---------- */
  function scenarioMatrix(r) {
    const mtx = [[{ v: r.title, bold: true }], [r.label], []];
    if (r.kind === 'proforma') {
      r.rows.forEach((x) => mtx.push([x.note ? x.label + ' (' + x.note + ')' : x.label, m(x.amount)]));
      mtx.push([{ v: 'Pro forma EBITDA', bold: true }, m(r.proFormaEbitda, true)], [], [{ v: 'Assumptions', bold: true }]);
      r.assumptions.forEach((x, k) => mtx.push([(k + 1) + '. ' + x]));
      r.rows.filter((x) => x.note).forEach((x) => mtx.push(['(' + x.note + ') ' + x.label + ': ' + x.assumption]));
    } else {
      mtx.push(['', { v: 'TTM base ' + U.fmtDate(r.base.from) + ' – ' + U.fmtDate(r.base.to), bold: true }, { v: 'Change %', bold: true }, { v: 'Forecast ' + U.fmtDate(r.period.from) + ' – ' + U.fmtDate(r.period.to), bold: true }]);
      r.rows.forEach((x) => mtx.push([x.label, m(x.base), x.driver ? x.driver + '%' : '', m(x.forecast)]));
      mtx.push([{ v: 'EBITDA', bold: true }, m(r.base.ebitda, true), '', m(r.forecastEbitda, true)], ['EBITDA margin', '', '', mp(r.forecastMargin)]);
      if (r.reconciliation) { mtx.push([], [{ v: 'Reconciliation to forecast net income', bold: true }], [{ v: 'Forecast net income', bold: true }, '', '', m(r.reconciliation.netIncome, true)]); r.reconciliation.lines.forEach((l) => mtx.push([l.label, '', '', m(l.amount)])); mtx.push([{ v: 'Forecast EBITDA', bold: true }, '', '', m(r.reconciliation.ebitda, true)]); }
      else mtx.push([], ['Reconciliation to forecast net income omitted: ' + r.omittedReason]);
      mtx.push([], [{ v: 'Assumptions', bold: true }]); r.assumptions.forEach((x, k) => mtx.push([(k + 1) + '. ' + x]));
    }
    mtx.push([], [NONGAAP], [{ v: 'Validation: ' + (r.ok ? 'all required checks passed' : 'NOT READY'), bold: true }]);
    r.checks.forEach((c) => mtx.push([(c.ok ? 'PASS ' : 'FAIL ') + c.code + ' ' + c.text]));
    r.warnings.forEach((w) => mtx.push([(w.level === 'block' ? 'BLOCK ' : 'WARN ') + w.code + ' ' + w.text]));
    return mtx;
  }
  function scenarioHtml(r) {
    const asm = `<section class="eb-assumptions" data-testid="eb-assumptions"><h3>Assumptions</h3><ol>${r.assumptions.map((x) => `<li>${esc(x)}</li>`).join('')}</ol></section>`;
    const lbl = `<div class="banner warn" data-testid="eb-scn-label">${esc(r.label)}</div>`;
    if (r.kind === 'proforma') return lbl + `<table class="statement narrow eb-table"><tbody>${r.rows.map((x, i) => `<tr${i === 0 ? ' class="grand"' : ''}><td>${esc(x.label)}${x.note ? ' (' + x.note + ')' : ''}</td>${cell(x.amount)}</tr>`).join('')}
      <tr class="grand"><td>Pro forma EBITDA</td>${cell(r.proFormaEbitda)}</tr></tbody></table>${asm}<ol class="small">${r.rows.filter((x) => x.note).map((x) => `<li>${esc(x.label)}: ${esc(x.assumption)}</li>`).join('')}</ol>${validation(r)}`;
    return lbl + `<table class="statement eb-table"><thead><tr><th></th><th class="num">TTM ${esc(U.fmtDate(r.base.from))} – ${esc(U.fmtDate(r.base.to))}</th><th class="num">Change</th><th class="num">Forecast ${esc(U.fmtDate(r.period.from))} – ${esc(U.fmtDate(r.period.to))}</th></tr></thead><tbody>
      ${r.rows.map((x) => `<tr><td>${esc(x.label)}</td>${cell(x.base)}<td class="num">${x.driver ? x.driver + '%' : ''}</td>${cell(x.forecast)}</tr>`).join('')}
      <tr class="grand"><td>EBITDA</td>${cell(r.base.ebitda)}<td></td>${cell(r.forecastEbitda)}</tr><tr><td>EBITDA margin</td><td></td><td></td><td class="num">${pct(r.forecastMargin)}</td></tr></tbody></table>
      ${r.reconciliation ? `<h3>Reconciliation to forecast net income</h3><table class="statement narrow eb-table"><tbody><tr class="grand"><td>Forecast net income</td>${cell(r.reconciliation.netIncome)}</tr>${r.reconciliation.lines.map((l) => `<tr><td>${esc(l.label)}</td>${cell(l.amount)}</tr>`).join('')}<tr class="grand"><td>Forecast EBITDA</td>${cell(r.reconciliation.ebitda)}</tr></tbody></table>` : `<p><strong>Reconciliation to forecast net income omitted:</strong> ${esc(r.omittedReason)}</p>`}
      ${asm}${validation(r)}`;
  }
  function scenarios(host, q) {
    const b = UI.book, list = E.scenarios(b);
    const open = q.open && list.find((x) => x.id === q.open);
    let view = '';
    if (open) {
      let r; try { r = E.scenario(b, open.id); } catch (e) { r = null; view = `<div class="banner danger">${esc(e.message)}</div>`; }
      if (r) view = `<section class="card" data-testid="eb-scn-view"><div class="card-head"><h2>${esc(r.title)}</h2><span>${['csv', 'xlsx', 'pdf'].map((f) => `<button type="button" class="btn small" data-sx="${f}">${f === 'xlsx' ? 'Excel' : f.toUpperCase()}</button>`).join(' ')} <button type="button" class="btn small" data-sedit>Edit</button> <button type="button" class="btn small danger" data-sdel>Delete</button></span></div>${scenarioHtml(r)}</section>`;
      host._scn = r;
    }
    host.innerHTML = `<p>Forecasts and pro forma figures are illustrations, not results. Each must list its assumptions, and every export carries the label shown on it.</p>
      <div class="actions"><button type="button" class="btn" id="eb-new-fc" data-testid="eb-new-fc">+ New forecast</button><button type="button" class="btn" id="eb-new-pf" data-testid="eb-new-pf">+ New pro forma</button></div>
      ${list.length ? `<table class="data"><thead><tr><th>Scenario</th><th>Kind</th><th>Prepared by</th><th>Updated</th></tr></thead><tbody>${list.map((x) => `<tr><td>${a('#/ebitda?tab=scenarios&open=' + x.id, esc(x.name))}</td><td>${x.kind === 'forecast' ? 'Forecast' : 'Pro forma'}</td><td>${esc(x.preparedBy)}</td><td>${esc(new Date(x.updatedAt).toLocaleDateString())}</td></tr>`).join('')}</tbody></table>` : UI.empty('No forecasts or pro forma scenarios yet.')}
      ${view}`;
    host.querySelector('#eb-new-fc').addEventListener('click', () => editScenario({ kind: 'forecast' }));
    host.querySelector('#eb-new-pf').addEventListener('click', () => editScenario({ kind: 'proforma' }));
    host.querySelectorAll('[data-sx]').forEach((bt) => bt.addEventListener('click', () => UI.exportMatrix(host._scn.title.replace(/[^A-Za-z]+/g, '_'), [[{ v: b.company.name, bold: true }]].concat(scenarioMatrix(host._scn)), bt.dataset.sx, { report: true })));
    const ed = host.querySelector('[data-sedit]'); if (ed) ed.addEventListener('click', () => editScenario(open));
    const dl = host.querySelector('[data-sdel]'); if (dl) dl.addEventListener('click', () => UI.confirm('Delete scenario', '<p>Delete this scenario? Its history stays in the audit log.</p>', { danger: true, ok: 'Delete' }).then((ok) => ok && b.deleteEbitdaScenario(open.id).then(() => UI.go('#/ebitda?tab=scenarios'), UI.error)));
  }
  function editScenario(s) {
    const b = UI.book, fc = s.kind === 'forecast', d = s.drivers || {}, bl = s.below || {}, rg = UI.ranges();
    const money = (c) => c ? U.fmt(c, {}).replace(/,/g, '') : '';
    const items = (s.items && s.items.length ? s.items : [{}, {}, {}]).concat([{}]);
    const html = `<div class="form-grid">
      <label class="field span2"><span>Name</span><input id="sc-name" maxlength="120" value="${esc(s.name || '')}"></label>
      <label class="field"><span>Prepared by</span><input id="sc-by" maxlength="100" value="${esc(s.preparedBy || '')}"></label>
      ${fc ? `<label class="field"><span>Base: twelve months ending</span><input type="date" id="sc-asof" value="${esc(s.asOf || rg.lastMonth[2])}"></label>
        <fieldset class="span2"><legend>Changes against the base (%)</legend><div class="form-grid">${[['revenuePct', 'Revenue'], ['cogsPct', 'Cost of goods sold'], ['opexPct', 'Operating expenses'], ['otherPct', 'Other income and expense']].map(([k, l]) => `<label class="field"><span>${l}</span><input data-drv="${k}" inputmode="decimal" value="${esc(d[k] === undefined ? '' : String(d[k]))}"></label>`).join('')}</div></fieldset>
        <fieldset class="span2"><legend>Reconciliation to forecast net income</legend>
          <label class="check"><input type="radio" name="sc-rec" value="yes"${s.omittedReason ? '' : ' checked'}> Enter forecast interest, taxes, depreciation and amortization</label>
          <div class="form-grid">${[['interestExpense', 'Interest expense'], ['interestIncome', 'Interest income'], ['incomeTax', 'Income tax expense'], ['depreciation', 'Depreciation'], ['amortization', 'Amortization']].map(([k, l]) => `<label class="field"><span>${l}</span><input data-below="${k}" inputmode="decimal" value="${esc(money(bl[k]))}"></label>`).join('')}</div>
          <label class="check"><input type="radio" name="sc-rec" value="no"${s.omittedReason ? ' checked' : ''}> Not available without unreasonable effort, because:</label>
          <input id="sc-why" maxlength="1000" value="${esc(s.omittedReason || '')}" aria-label="Reason the reconciliation is omitted"></fieldset>`
      : `<label class="field"><span>Historical from</span><input type="date" id="sc-from" value="${esc(s.from || rg.lastFY[1])}"></label><label class="field"><span>Historical to</span><input type="date" id="sc-to" value="${esc(s.to || rg.lastFY[2])}"></label>
        <fieldset class="span2"><legend>Pro forma items (each needs its assumption)</legend><table class="data compact"><thead><tr><th>Description</th><th>Amount (+/−)</th><th>Assumption</th></tr></thead><tbody>${items.map((it, i) => `<tr><td><input data-it="label" data-i="${i}" value="${esc(it.label || '')}" aria-label="Item ${i + 1} description"></td><td><input data-it="amount" data-i="${i}" inputmode="decimal" value="${esc(money(it.amount))}" aria-label="Item ${i + 1} amount"></td><td><input data-it="assumption" data-i="${i}" value="${esc(it.assumption || '')}" aria-label="Item ${i + 1} assumption"></td></tr>`).join('')}</tbody></table></fieldset>`}
      <label class="field span2"><span>Assumptions (one per line)</span><textarea id="sc-asm" rows="4">${esc((s.assumptions || []).join('\n'))}</textarea></label></div>`;
    UI.modal({ title: (s.id ? 'Edit ' : 'New ') + (fc ? 'forecast' : 'pro forma'), wide: true, html,
      actions: [{ label: 'Cancel', value: null }, { label: 'Save', primary: true, collect: (md) => {
        const v = { id: s.id, kind: s.kind, name: md.querySelector('#sc-name').value, preparedBy: md.querySelector('#sc-by').value, assumptions: md.querySelector('#sc-asm').value.split('\n') };
        if (fc) {
          v.asOf = md.querySelector('#sc-asof').value; v.drivers = {}; md.querySelectorAll('[data-drv]').forEach((x) => { v.drivers[x.dataset.drv] = x.value; });
          if (md.querySelector('[name="sc-rec"]:checked').value === 'yes') { v.below = {}; md.querySelectorAll('[data-below]').forEach((x) => { v.below[x.dataset.below] = x.value; }); } else v.omittedReason = md.querySelector('#sc-why').value;
        } else {
          v.from = md.querySelector('#sc-from').value; v.to = md.querySelector('#sc-to').value; const rows = {};
          md.querySelectorAll('[data-it]').forEach((x) => { (rows[x.dataset.i] = rows[x.dataset.i] || {})[x.dataset.it] = x.value; });
          v.items = Object.keys(rows).map((k) => rows[k]).filter((x) => (x.label || '').trim() || (x.amount || '').trim() || (x.assumption || '').trim());
        }
        return v;
      } }] })
      .then((v) => v && b.saveEbitdaScenario(v).then((x) => { UI.toast('Scenario saved.'); UI.go('#/ebitda?tab=scenarios&open=' + x.id); }, (e) => { UI.error(e); editScenario(Object.assign({}, s, v, { below: v.below ? Object.fromEntries(Object.entries(v.below).map(([k, val]) => [k, U.toCents(val || 0)])) : undefined, items: v.items ? v.items.map((it) => Object.assign({}, it, { amount: U.toCents(it.amount || 0) })) : undefined })); }));
  }

  /* ---------- presentation settings (SEC registrant profile) ---------- */
  function settings(host) {
    const b = UI.book, set = E.settings(b);
    host.innerHTML = `<p>Most private companies are not subject to SEC rules on non-GAAP measures, but VaultBook follows them as good practice and shows warnings. A company that files with the SEC (or a person acting for one) should turn on the SEC registrant profile, which makes those rules block a report or an approval.</p>
      <label class="check"><input type="checkbox" id="es-sec"${set.secProfile ? ' checked' : ''} data-testid="eb-sec"> SEC registrant profile (Regulation G and Regulation S-K Item 10(e))</label>
      <label class="field"><span>Why management believes EBITDA is useful to investors (S-K Item 10(e)(1)(i)(C)) — written by management</span><textarea id="es-use" rows="4" maxlength="4000">${esc(set.usefulness)}</textarea></label>
      <label class="field"><span>Other purposes management uses EBITDA for, if material (Item 10(e)(1)(i)(D))</span><textarea id="es-oth" rows="3" maxlength="4000">${esc(set.otherPurposes)}</textarea></label>
      <p class="muted small">VaultBook never writes these statements for you. Have them reviewed by your CPA or securities counsel.</p>
      <div class="actions"><button type="button" class="btn primary" id="es-save">Save</button></div>`;
    host.querySelector('#es-save').addEventListener('click', () => b.saveEbitdaOptions({ secProfile: host.querySelector('#es-sec').checked, usefulness: host.querySelector('#es-use').value, otherPurposes: host.querySelector('#es-oth').value })
      .then(() => { UI.toast('Saved.'); UI.render(); }, UI.error));
  }

  UI.ebitda = { scenarioMatrix, linkableLines };
})();
