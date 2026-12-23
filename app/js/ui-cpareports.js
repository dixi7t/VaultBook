/* VaultBook — screens for the 1.69 reports (js/cpa-reports.js). They plug into the report frame of ui-reports.js,
 * which supplies the period / as-of / basis toolbar, drill-down, CSV / Excel / PDF / Print, Save view and favorites.
 * Draws only: every figure comes from OB.reports.
 */
(function () {
  'use strict';
  const U = OB.util, S = OB.schema, R = OB.reports, UI = OB.ui, esc = U.esc, m = UI.m;
  const REPORTS = UI.REPORTS, RENDER = UI.REPORT_RENDER, Cat = OB.reportCatalog;
  const G = (id) => Cat.section(id).title;

  Object.assign(REPORTS, {
    cfdirect: { title: 'Statement of Cash Flows (Direct Method)', group: G('fs'), kind: 'range', basis: true, desc: 'Cash received from customers, paid to suppliers and employees, interest and taxes, with investing and financing activity and the reconciliation of net income to operating cash.' },
    equity: { title: 'Statement of Changes in Equity', group: G('fs'), kind: 'range', basis: true, desc: 'Each equity account from the beginning to the end of the period: net income, contributions, distributions and draws. Ties to the balance sheet.' },
    retained: { title: 'Statement of Retained Earnings', group: G('fs'), kind: 'range', basis: true, desc: 'Beginning retained earnings, net income, other changes and ending retained earnings.' },
    tbcmp: { title: 'Comparative Trial Balance', group: G('gl'), kind: 'asof', basis: true, desc: 'Debit and credit balance of every account on two dates, with the change.' },
    adjtb: { title: 'Adjusted Trial Balance', group: G('gl'), kind: 'asof', basis: true, desc: 'Worksheet: unadjusted balance, adjusting journal entries and adjusted balance for every account.' },
    pctb: { title: 'Post-Closing Trial Balance', group: G('gl'), kind: 'asof', basis: true, desc: 'Balance sheet accounts after income and expenses are closed to retained earnings.' },
    suspense: { title: 'Suspense Account Report', group: G('gl'), kind: 'asof', basis: true, desc: 'Suspense, clearing and uncategorized accounts with what is still waiting to be classified.' },
    unusual: { title: 'Unusual Transaction Report', group: G('gl'), kind: 'range', desc: 'Round amounts, weekend entries, journal entries to cash or income, uncategorized postings and amounts far above the account’s usual size.' },
    dupes: { title: 'Duplicate Transaction Report', group: G('gl'), kind: 'range', keep: ['scope'], desc: 'Transactions with the same type, name and amount a few days apart, and bills entered twice with the same number.' },
    negbal: { title: 'Negative Balance Report', group: G('gl'), kind: 'asof', basis: true, desc: 'Accounts with balances on the wrong side, customers with credit balances, vendors with debit balances and items below zero.' },
    missingdocs: { title: 'Missing Documentation Report', group: G('gl'), kind: 'range', desc: 'Bills, checks, expenses, deposits and journal entries with no receipt or support attached.' },
    audittrail: { title: 'Audit Trail Report', group: G('gl'), kind: 'range', desc: 'Every change logged in the period: created, changed, voided, deleted, reconciled, with the tamper check of the audit chain.' },
    cashpos: { title: 'Cash Position Report', group: G('bank'), kind: 'asof', desc: 'Bank, cash and Undeposited Funds balances, deposits in transit, outstanding payments and credit card balances.' },
    outstanding: { title: 'Outstanding Checks and Deposits in Transit', group: G('bank'), kind: 'asof', keep: ['show'], desc: 'Payments and deposits not yet cleared in a reconciliation, by bank account, with their age.' },
    dailycash: { title: 'Daily Cash Summary', group: G('bank'), kind: 'range', desc: 'Opening cash, receipts, payments and closing cash for each day.' },
    unrec: { title: 'Unreconciled Account Report', group: G('bank'), kind: 'asof', desc: 'Bank and card accounts with their last reconciliation, uncleared items and anything stale.' },
    depsched: { title: 'Depreciation Schedule', group: G('assets'), kind: 'asof', desc: 'Book depreciation for every year of each asset’s life, with tax (MACRS) depreciation where it differs.' },
    rollforward: { title: 'Fixed Asset Rollforward', group: G('assets'), kind: 'range', keep: ['only'], desc: 'Cost and accumulated depreciation: beginning, additions, disposals, depreciation and ending, tied to the register.' },
    recon1099: { title: '1099 Reconciliation', group: G('ptax'), feature: '1099', kind: 'year', desc: 'Everything paid to each vendor (bank and card), what the 1099 summary reports and why the rest is left out; vendors to review.' },
    booktax: { title: 'Book-to-Tax Reconciliation', group: G('itax'), kind: 'range', range: 'lastFY', basis: true, desc: 'Net income per books to taxable income: permanent differences (meals, penalties, federal tax) and temporary differences (depreciation).' },
    schl: { title: 'Schedule L Balance Sheets per Books', group: G('itax'), kind: 'asof', basis: true, desc: 'The balance sheet at the beginning and end of the tax year by Schedule L line, with the accounts on each line.' },
    m1: { title: 'Schedule M-1 Workpaper', group: G('itax'), kind: 'range', range: 'lastFY', basis: true, desc: 'Reconciliation of income per books with income per return, line by line for Form 1120, 1120-S or 1065.' },
    m2: { title: 'Schedule M-2 Workpaper', group: G('itax'), kind: 'range', range: 'lastFY', basis: true, desc: 'Analysis of retained earnings (corporations) or partners’ capital (partnerships) per books.' },
    mapexc: { title: 'Account Mapping Exceptions', group: G('itax'), kind: 'asof', basis: true, desc: 'Accounts with no tax line, a default Schedule L line, duplicate numbers, inactive balances or an open Opening Balance Equity.' },
    workcap: { title: 'Working Capital Analysis', group: G('plan'), kind: 'asof', basis: true, desc: 'Current assets and liabilities on two dates, net working capital and the cash conversion cycle.' },
    ratios: { title: 'Financial Ratios', group: G('plan'), kind: 'asof', basis: true, desc: 'Liquidity, leverage, profitability and efficiency ratios for the 12 months to the date, with the year before and each formula.' }
  });

  // 1.69: every report's group is its business area (command palette and other lists use it); the catalog decides
  Cat.ENTRIES.forEach((e) => { const k = e.target.r; if (k && REPORTS[k] && !/^ebitda/.test(k) && !e.target.p && e.status === 'report') REPORTS[k].group = G(e.section); });   // EBITDA keeps its own group (its dashboard lists it)

  /* ---------- helpers ---------- */
  const glHref = (id, from, to, basis) => '#/report/gl?' + UI.qs({ account: id, range: 'custom', from: from || UI.ledgerFrom(id, to), to, basis });
  const a = (href, html) => `<a href="${esc(href)}">${html}</a>`;
  const money = (v) => UI.money(v);
  const DC = (v) => [v > 0 ? v : null, v < 0 ? -v : null];   // debit-positive net into Debit / Credit cells
  /**
   * Table + export matrix from one row list. A cell is text, a number (cents → money), null (blank), or { h: html, x: export value }.
   * Row: { c: [cells], cls } or { section: 'Title' }.
   */
  function table(heads, rows, testid, numFrom) {
    const nf = numFrom === undefined ? 1 : numFrom;
    const mtx = [heads.map((h) => ({ v: h, bold: true }))];
    let html = `<div class="scroll-x"><table class="statement gl" data-testid="${esc(testid)}"><thead><tr>${heads.map((h, i) => `<th class="${i >= nf ? 'num' : ''}">${esc(h)}</th>`).join('')}</tr></thead><tbody>`;
    rows.forEach((r) => {
      if (r.section !== undefined) { html += `<tr class="section"><td colspan="${heads.length}">${esc(r.section)}</td></tr>`; mtx.push([{ v: r.section, bold: true }]); return; }
      const bold = /subtotal|grand/.test(r.cls || '');
      html += `<tr class="${esc(r.cls || '')}">` + r.c.map((c, i) => {
        const cls = i >= nf ? 'num' : (i === 0 && r.ind ? 'ind1' : '');
        if (c === null || c === undefined) return `<td class="${cls}"></td>`;
        if (typeof c === 'number') return `<td class="${cls}${c < 0 ? ' neg' : ''}">${money(c)}</td>`;
        if (typeof c === 'object') return `<td class="${cls}">${c.h}</td>`;
        return `<td class="${cls}">${esc(c)}</td>`;
      }).join('') + '</tr>';
      mtx.push(r.c.map((c) => c === null || c === undefined ? '' : typeof c === 'number' ? m(c, bold) : typeof c === 'object' ? (typeof c.x === 'number' ? m(c.x, bold) : (c.x === undefined ? '' : (bold ? { v: c.x, bold: true } : c.x))) : (bold ? { v: c, bold: true } : c)));
    });
    html += '</tbody></table></div>';
    return { html, mtx };
  }
  const check = (ok, yes, no) => `<p class="check-line ${ok ? 'ok' : 'bad'}">${ok ? '✓ ' + esc(yes) : '✗ ' + esc(no)}</p>`;
  const note = (t) => `<p class="muted small">${t}</p>`;
  const mlink = (v, href) => ({ h: href ? a(href, money(v)) : money(v), x: v });
  const tlink = (t, label) => ({ h: UI.txnLink(t, label), x: label });
  const field = (label, html) => `<label>${label} ${html}</label>`;
  const out = (parts, extra) => Object.assign({ html: parts.map((x) => x.html || x).join(''), matrix: parts.reduce((acc, x) => x.mtx ? acc.concat(x.mtx, [[]]) : acc, []) }, extra || {});
  const pctTxt = (v) => v === null || v === undefined ? 'n/m' : v.toFixed(1) + '%';
  const unitTxt = (r, v) => v === null || v === undefined ? 'n/m' : r.unit === '%' ? v.toFixed(1) + '%' : r.unit === 'days' ? v.toFixed(1) + ' days' : r.unit === '$' ? U.fmt(v, { symbol: true }) : v.toFixed(2);

  /* ---------- Financial statements ---------- */
  RENDER.cfdirect = (b, p) => {
    const r = R.cashFlowDirect(b, { from: p.from, to: p.to, basis: p.basis });
    const rows = [];
    const sec = (title, list, total, label) => {
      rows.push({ section: title });
      list.forEach((x) => rows.push({ ind: 1, c: [x.label, x.accountId ? mlink(x.amount, glHref(x.accountId, p.from, p.to, p.basis)) : x.amount] }));
      rows.push({ cls: 'subtotal', c: [label, total] });
    };
    sec('Cash flows from operating activities', r.operating, r.netOperating, 'Net cash provided by operating activities');
    sec('Cash flows from investing activities', r.investing, r.netInvesting, 'Net cash provided by investing activities');
    sec('Cash flows from financing activities', r.financing, r.netFinancing, 'Net cash provided by financing activities');
    rows.push({ cls: 'subtotal', c: ['Net increase (decrease) in cash', r.netChange] }, { c: ['Cash at beginning of period', r.cashBegin] }, { cls: 'grand', c: ['Cash at end of period', r.cashEnd] });
    const main = table(['', 'Amount'], rows, 'cfdirect');
    const ind = r.indirect, rec = [{ c: [{ h: a('#/report/pnl?' + UI.qs({ range: 'custom', from: p.from, to: p.to, basis: p.basis }), 'Net income'), x: 'Net income' }, ind.netIncome] }];
    ind.operating.forEach((x) => rec.push({ ind: 1, c: [x.label, x.accountId ? mlink(x.amount, glHref(x.accountId, p.from, p.to, p.basis)) : x.amount] }));
    rec.push({ cls: 'subtotal', c: ['Net cash provided by operating activities (indirect method)', ind.netOperating] });
    const recT = table(['Reconciliation of net income to net cash from operating activities', 'Amount'], rec, 'cfdirect-rec');
    const parts = [main, check(r.reconciles, 'The lines add up to the change in cash (bank accounts and Undeposited Funds).', 'The lines do not add up to the change in cash.'), '<h3>Supplemental schedule</h3>', recT];
    const dif = [['operating', r.netOperating - ind.netOperating], ['investing', r.netInvesting - ind.netInvesting], ['financing', r.netFinancing - ind.netFinancing]].filter((x) => x[1]);
    if (dif.length) parts.push(`<div class="banner info" data-testid="cfdirect-diff">Section totals differ from the indirect method (${dif.map((x) => esc(x[0]) + ' ' + esc(U.fmt(x[1], { symbol: true }))).join(', ')}). The indirect method works from balance changes, so a transaction that moves no cash but touches two sections (for example an asset recorded against Opening Balance Equity or bought with a loan) shows there as an inflow in one section and an outflow in another. The direct method counts only cash; those transactions are listed below as non-cash activities. The net change in cash is the same.</div>`);
    if (r.nonCash.length) parts.push('<h3>Non-cash investing and financing activities</h3>', table(['Date', 'Transaction', 'Memo', 'Amount'], r.nonCash.map((x) => ({ c: [U.fmtDate(x.t.date), tlink(x.t, UI.typeLabel(x.t.type) + (x.t.number ? ' ' + x.t.number : '')), x.t.memo || '', x.amount] })), 'cfdirect-noncash', 3));
    parts.push(note('Direct method: every transaction that moves cash is split by the accounts on its other side. Lines are grouped by account type; an account’s “Cash flow section” setting moves it between sections.'));
    return out(parts);
  };

  RENDER.equity = (b, p) => {
    const r = R.equityChanges(b, { from: p.from, to: p.to, basis: p.basis });
    const rows = r.rows.map((x) => ({ c: [x.accountId ? { h: a(glHref(x.accountId, p.from, p.to, p.basis), esc(x.label)), x: x.label } : x.label, x.begin, x.netIncome || null, x.increases || null, x.decreases ? -x.decreases : null, x.end] }));
    rows.push({ cls: 'grand', c: ['Total equity', r.totals.begin, r.totals.netIncome, r.totals.increases, -r.totals.decreases, r.totals.end] });
    return out([table(['Account', 'Beginning ' + U.fmtDate(U.addDays(p.from, -1)), 'Net income', 'Contributions and other increases', 'Distributions, draws and other decreases', 'Ending ' + U.fmtDate(p.to)], rows, 'equity'),
      check(r.totals.rollsForward, 'Beginning + net income + increases − decreases = ending, and the ending total equals total equity on the balance sheet.', 'Does not roll forward.'),
      note('Retained Earnings includes all earlier years’ profit, as the balance sheet shows it. Increases are credits and decreases debits to each equity account in the period.')]);
  };

  RENDER.retained = (b, p) => {
    const r = R.retainedEarnings(b, { from: p.from, to: p.to, basis: p.basis });
    const rows = [{ c: ['Retained earnings, beginning (' + U.fmtDate(U.addDays(p.from, -1)) + ')', r.begin] }, { c: [{ h: a('#/report/pnl?' + UI.qs({ range: 'custom', from: p.from, to: p.to, basis: p.basis }), 'Net income'), x: 'Net income' }, r.netIncome] }];
    if (r.otherIncreases) rows.push({ c: ['Other increases (credits to Retained Earnings)', r.accountId ? mlink(r.otherIncreases, glHref(r.accountId, p.from, p.to, p.basis)) : r.otherIncreases] });
    if (r.otherDecreases) rows.push({ c: ['Dividends, distributions and other decreases (debits to Retained Earnings)', r.accountId ? mlink(-r.otherDecreases, glHref(r.accountId, p.from, p.to, p.basis)) : -r.otherDecreases] });
    rows.push({ cls: 'grand', c: ['Retained earnings, ending (' + U.fmtDate(p.to) + ')', r.end] });
    const parts = [table(['', 'Amount'], rows, 'retained'), check(r.rollsForward, 'Rolls forward and ties to Retained Earnings plus Net Income on the balance sheet.', 'Does not roll forward.')];
    if (r.distributions.length) parts.push('<h3>Memo: distributions and draws kept in separate equity accounts</h3>', table(['Account', 'In this period', 'Balance at end'], r.distributions.map((x) => ({ c: [{ h: a(glHref(x.accountId, p.from, p.to, p.basis), esc(x.label)), x: x.label }, x.period, x.balance] })), 'retained-dist'),
      note('These accounts are shown on the balance sheet as their own equity lines. If your entity closes them to Retained Earnings at year end, they reduce retained earnings then.'));
    return out(parts);
  };

  /* ---------- Trial balances ---------- */
  RENDER.tbcmp = (b, p) => {
    p.asOf2 = U.isDate(p.asOf2) ? p.asOf2 : U.addMonths(p.asOf, -12);
    const r = R.tbCompare(b, { asOf: p.asOf, asOf2: p.asOf2, basis: p.basis });
    const rows = r.rows.map((x) => ({ c: [{ h: a(glHref(x.accountId, null, p.asOf, p.basis), esc(x.label)), x: x.label }].concat(DC(x.cur), DC(x.prior), [x.change]) }));
    rows.push({ cls: 'grand', c: ['Total', r.cur.debit, r.cur.credit, r.prior.debit, r.prior.credit, null] });
    return out([table(['Account', 'Debit ' + U.fmtDate(p.asOf), 'Credit ' + U.fmtDate(p.asOf), 'Debit ' + U.fmtDate(p.asOf2), 'Credit ' + U.fmtDate(p.asOf2), 'Change (debit +)'], rows, 'tbcmp'),
      check(r.cur.balanced && r.prior.balanced, 'Debits equal credits on both dates.', 'Debits and credits differ on one of the dates.'),
      note('Income and expense accounts show fiscal-year-to-date amounts at each date; earlier years’ profit is in Retained Earnings.')],
    { toolbar: field('Compare with', `<input type="date" data-rp="asOf2" value="${esc(p.asOf2)}">`) });
  };

  RENDER.adjtb = (b, p) => {
    const def = U.monthStart(p.asOf);
    const r = R.adjustedTB(b, { asOf: p.asOf, from: U.isDate(p.adjFrom) ? p.adjFrom : def, text: p.text || '', basis: p.basis });
    const rows = r.rows.map((x) => ({ c: [{ h: a(glHref(x.accountId, null, p.asOf, p.basis), esc(x.label)), x: x.label }].concat(DC(x.unadjusted), DC(x.adjustment), DC(x.adjusted)) }));
    rows.push({ cls: 'grand', c: ['Total', r.totals.unadjusted.debit, r.totals.unadjusted.credit, r.totals.adjustment.debit, r.totals.adjustment.credit, r.totals.adjusted.debit, r.totals.adjusted.credit] });
    const parts = [table(['Account', 'Unadjusted debit', 'Unadjusted credit', 'Adjustments debit', 'Adjustments credit', 'Adjusted debit', 'Adjusted credit'], rows, 'adjtb'),
      check(r.balanced, 'Each pair of columns balances, and the adjusted columns equal the trial balance.', 'A pair of columns does not balance.')];
    parts.push('<h3>Adjusting entries (' + r.entries.length + ')</h3>', r.entries.length ? table(['Date', 'Entry', 'Memo', 'Amount'], r.entries.map((x) => ({ c: [U.fmtDate(x.date), tlink(x.t, 'Journal' + (x.number ? ' ' + x.number : '')), x.memo, x.amount] })), 'adjtb-entries', 3) : UI.empty('No journal entries in this window.'));
    parts.push(note(`Adjustments are the journal entries dated ${esc(U.fmtDate(r.from))} to ${esc(U.fmtDate(r.asOf))}${r.text ? ' whose number or memo contains “' + esc(r.text) + '”' : ''} (never before the fiscal year starts). Unadjusted = adjusted − adjustments.`));
    return out(parts, { toolbar: field('Adjustments from', `<input type="date" data-rp="adjFrom" value="${esc(r.from)}">`) + field('Number or memo contains', `<input data-rp="text" value="${esc(p.text || '')}" placeholder="e.g. AJE" size="10">`) });
  };

  RENDER.pctb = (b, p) => {
    const r = R.postClosingTB(b, { asOf: p.asOf, basis: p.basis });
    const rows = r.rows.map((x) => ({ c: [{ h: a(glHref(x.accountId, null, p.asOf, p.basis), esc(x.label)), x: x.label }, x.debit || null, x.credit || null] }));
    rows.push({ cls: 'grand', c: ['Total', r.totalDebit, r.totalCredit] });
    return out([table(['Account', 'Debit', 'Credit'], rows, 'pctb'), check(r.balanced, 'Debits equal credits after closing.', 'Debits and credits differ.'),
      note(`Fiscal-year-to-date net income of ${esc(U.fmt(r.closedToRE, { symbol: true }))} is closed to Retained Earnings as of ${esc(U.fmtDate(p.asOf))}. Nothing is posted: this shows what the books look like after closing.`)]);
  };

  RENDER.suspense = (b, p) => {
    const r = R.suspense(b, { asOf: p.asOf, basis: p.basis });
    if (!r.rows.length) return { html: UI.empty('No suspense, clearing or uncategorized account has a balance or activity.'), matrix: [] };
    return out([table(['Account', 'Type', 'Postings', 'Oldest', 'Balance'], r.rows.map((x) => ({ c: [{ h: a(glHref(x.accountId, x.from || null, p.asOf, p.basis), esc(x.label)), x: x.label }, S.TYPE[x.type].label, String(x.count), x.oldest ? U.fmtDate(x.oldest) : '', x.balance] })), 'suspense', 4),
      note('Accounts named suspense, clearing, uncategorized, “ask my accountant” or similar. Income and expense accounts count this fiscal year. Use Books › Reclassify to move the lines to the right accounts.')]);
  };

  /* ---------- Review ---------- */
  const txnRows = (list) => list.map((x) => ({ c: [U.fmtDate(x.date), tlink(x.t, x.type), x.number, x.name, x.memo, (x.reasons || []).join('; '), x.amount] }));
  RENDER.unusual = (b, p) => {
    const r = R.unusual(b, { from: p.from, to: p.to });
    if (!r.rows.length) return { html: UI.empty('Nothing unusual found in this period.'), matrix: [] };
    const sum = Object.keys(r.byReason).map((k) => `<li>${esc(k)}: <strong>${r.byReason[k]}</strong></li>`).join('');
    return out([`<ul class="small">${sum}</ul>`, table(['Date', 'Transaction', 'No.', 'Name', 'Memo', 'Why it was picked', 'Amount'], txnRows(r.rows), 'unusual', 6),
      note('Round amounts are whole thousands of dollars on journal entries, checks, expenses, transfers and deposits. “Unusually large” means more than three standard deviations above the account’s average line in the last 12 months (at least 10 lines). Picked for review, not errors.')]);
  };
  RENDER.dupes = (b, p) => {
    const days = Math.max(1, Math.min(60, +p.days || 7));
    const r = R.duplicates(b, { from: p.from, to: p.to, days, scope: p.scope });
    const tb = field('Within', `<input type="number" min="1" max="60" data-rp="days" value="${days}" style="width:4em"> days`) + field('Show', `<select data-rp="scope"><option value="">All transactions</option><option value="vendor"${p.scope === 'vendor' ? ' selected' : ''}>Vendor bills and payments</option></select>`);
    if (!r.groups.length) return { html: UI.empty('No possible duplicates found.'), matrix: [], toolbar: tb };
    const rows = [];
    r.groups.forEach((g) => { rows.push({ section: g.reason + ': ' + g.type + (g.name ? ' · ' + g.name : '') + ' · ' + U.fmt(g.amount, { symbol: true }) }); g.txns.forEach((t) => rows.push({ ind: 1, c: [U.fmtDate(t.date), tlink(t, UI.typeLabel(t.type)), t.number || '', t.memo || '', t.total] })); });
    return out([table(['Date', 'Transaction', 'No.', 'Memo', 'Amount'], rows, 'dupes', 4), note('Possible duplicates for review. Void the extra entry from the transaction itself if it really is a duplicate.')], { toolbar: tb });
  };
  RENDER.negbal = (b, p) => {
    const r = R.negativeBalances(b, { asOf: p.asOf, basis: p.basis });
    if (!r.count) return { html: UI.empty('No balances on the wrong side.'), matrix: [] };
    const parts = [];
    if (r.accounts.length) parts.push('<h3>Accounts</h3>', table(['Account', 'Type', 'Balance'], r.accounts.map((x) => ({ c: [{ h: a(glHref(x.accountId, null, p.asOf, p.basis), esc(x.label)), x: x.label }, x.type, x.balance] })), 'negbal-acc', 2));
    if (r.customers.length) parts.push('<h3>Customers with credit balances</h3>', table(['Customer', 'Balance'], r.customers.map((x) => ({ c: [{ h: a('#/contact/' + x.contactId, esc(x.name)), x: x.name }, x.balance] })), 'negbal-cust'));
    if (r.vendors.length) parts.push('<h3>Vendors with debit balances</h3>', table(['Vendor', 'Balance'], r.vendors.map((x) => ({ c: [{ h: a('#/contact/' + x.contactId, esc(x.name)), x: x.name }, x.balance] })), 'negbal-vend'));
    if (r.items.length) parts.push('<h3>Inventory items below zero</h3>', table(['Item', 'Quantity', 'Value'], r.items.map((x) => ({ c: [x.name, { h: esc(String(x.qty)), x: x.qty }, x.value] })), 'negbal-items'));
    parts.push(note('Contra accounts (accumulated depreciation, allowances, draws, distributions, returns and discounts) are left out because they normally carry the opposite balance.'));
    return out(parts);
  };
  RENDER.missingdocs = (b, p) => {
    const min = p.min === undefined || p.min === '' ? 75 : Math.max(0, +p.min || 0);
    const r = R.missingDocs(b, { from: p.from, to: p.to, min: Math.round(min * 100) });
    const tb = field('Amount at least $', `<input type="number" min="0" step="1" data-rp="min" value="${esc(String(min))}" style="width:6em">`);
    if (!r.rows.length) return { html: UI.empty('Every transaction over the amount has support attached.'), matrix: [], toolbar: tb };
    return out([table(['Date', 'Transaction', 'No.', 'Name', 'Memo', 'What is missing', 'Amount'], txnRows(r.rows).concat([{ cls: 'grand', c: ['Total', '', '', '', '', String(r.rows.length) + ' transactions', r.total] }]), 'missingdocs', 6),
      note('Attach receipts and support on the transaction (Attachments) or in the Doc Center. $75 is the IRS receipt threshold for travel and gift expenses; change it above.')], { toolbar: tb });
  };
  RENDER.audittrail = (b, p) => {
    const r = R.auditTrail(b, { from: p.from, to: p.to, action: p.action || '' });
    const tb = field('Action', `<select data-rp="action"><option value="">All</option>${r.actions.map((x) => `<option value="${esc(x)}"${x === p.action ? ' selected' : ''}>${esc(x.replace(/-/g, ' '))}</option>`).join('')}</select>`);
    const ch = r.chain, chainLine = ch ? check(!ch.problems.length, `Audit chain verified: ${ch.chained} linked entries${ch.legacy ? ', ' + ch.legacy + ' from before the chain' : ''}, none altered or removed.`, `Audit chain problems: ${ch.problems.slice(0, 3).join('; ')}`) : '';
    if (!r.rows.length) return { html: chainLine + UI.empty('Nothing was logged in this period.'), matrix: [], toolbar: tb };
    const rows = r.rows.slice(0, 5000).map((x) => ({ c: [new Date(x.ts).toLocaleString(), x.label, x.t ? tlink(x.t, UI.typeLabel(x.t.type) + (x.t.number ? ' ' + x.t.number : '')) : '', x.date ? U.fmtDate(x.date) : '', x.summary, x.amount === null || x.amount === undefined ? null : x.amount] }));
    return out([chainLine, table(['When', 'Action', 'Transaction', 'Date', 'Details', 'Amount'], rows, 'audittrail', 5), note('The period is when the change was made. Each entry is chained to the one before it by a hash, so an edited or removed entry shows above as a problem.' + (r.rows.length > 5000 ? ' Showing the latest 5,000.' : ''))], { toolbar: tb });
  };

  /* ---------- Banking ---------- */
  RENDER.cashpos = (b, p) => {
    const r = R.cashPosition(b, { asOf: p.asOf });
    const rows = r.rows.map((x) => ({ c: [{ h: a('#/register/' + encodeURIComponent(x.accountId), esc(x.label)), x: x.label }, x.type === 'cc' ? 'Credit card (owed)' : 'Cash', x.lastReconciled ? U.fmtDate(x.lastReconciled) : 'Never', x.depositsInTransit || null, x.outstanding || null, x.balance] }));
    rows.push({ cls: 'subtotal', c: ['Total cash', '', '', null, null, r.cash] }, { cls: 'subtotal', c: ['Total credit cards owed', '', '', null, null, r.cards] }, { cls: 'grand', c: ['Net cash position', '', '', null, null, r.net] });
    return out([table(['Account', 'Kind', 'Last reconciled', 'Deposits in transit', 'Outstanding payments', 'Book balance'], rows, 'cashpos', 3), note('Book balances on the date. Deposits in transit and outstanding payments are items not cleared in a reconciliation dated on or before it.')]);
  };
  RENDER.outstanding = (b, p) => {
    const r = R.outstandingItems(b, { asOf: p.asOf, accountId: p.acct || '' }), show = p.show || '';
    const banks = b.sortedAccounts((x) => x.type === 'bank' || x.type === 'cc');
    const tb = field('Account', `<select data-rp="acct"><option value="">All bank and card accounts</option>${banks.map((x) => `<option value="${esc(x.id)}"${x.id === p.acct ? ' selected' : ''}>${esc(b.accountLabel(x.id))}</option>`).join('')}</select>`)
      + field('Show', `<select data-rp="show"><option value="">Both</option><option value="checks"${show === 'checks' ? ' selected' : ''}>Outstanding checks and payments</option><option value="deposits"${show === 'deposits' ? ' selected' : ''}>Deposits in transit</option></select>`);
    const rows = [];
    r.accounts.forEach((x) => {
      rows.push({ section: x.label + (x.lastReconciled ? ' · last reconciled ' + U.fmtDate(x.lastReconciled) : ' · never reconciled') });
      const part = (title, list, total, sign) => { if (!list.length) return; rows.push({ ind: 1, c: [title, '', '', '', null, null] }); list.forEach((y) => rows.push({ ind: 1, c: [U.fmtDate(y.date), tlink(y.t, y.type), y.number, y.name, String(y.days), sign * y.amount] })); rows.push({ cls: 'subtotal', c: ['Total ' + title.toLowerCase(), '', '', '', null, sign * total] }); };
      if (show !== 'deposits') part('Outstanding checks and payments', x.checks, x.outstandingChecks, -1);
      if (show !== 'checks') part('Deposits in transit', x.deposits, x.depositsInTransit, 1);
      rows.push({ c: ['Book balance', '', '', '', null, x.bookBalance] });
      if (!show) rows.push({ cls: 'grand', c: ['Expected bank statement balance', '', '', '', null, x.expectedBank] });
    });
    if (!rows.length) return { html: UI.empty('No uncleared items.'), matrix: [], toolbar: tb };
    return out([table(['Date', 'Transaction', 'No.', 'Name', 'Days', 'Amount'], rows, 'outstanding', 4), note('An item is outstanding if it is not in a reconciliation whose statement date is on or before the as-of date. Card accounts: payments are charges and deposits are payments to the card.')], { toolbar: tb });
  };
  RENDER.dailycash = (b, p) => {
    const r = R.dailyCash(b, { from: p.from, to: p.to });
    const rows = r.rows.map((x) => ({ c: [{ h: a('#/transactions?' + UI.qs({ from: x.date, to: x.date }), esc(U.fmtDate(x.date))), x: x.date }, x.opening, x.receipts || null, x.payments ? -x.payments : null, x.closing] }));
    rows.push({ cls: 'grand', c: ['Total', r.opening, r.receipts, -r.payments, r.closing] });
    return out([table(['Day', 'Opening cash', 'Receipts', 'Payments', 'Closing cash'], rows, 'dailycash'), note('Bank accounts and Undeposited Funds; transfers between them count as both a receipt and a payment.')]);
  };
  RENDER.unrec = (b, p) => {
    const r = R.unreconciled(b, { asOf: p.asOf });
    const rows = r.rows.map((x) => ({ cls: x.issues.length ? 'warn' : '', c: [{ h: a('#/reconcile', esc(x.label)), x: x.label }, x.lastReconciled ? U.fmtDate(x.lastReconciled) : 'Never', String(x.uncleared), x.oldest ? U.fmtDate(x.oldest) : '', x.issues.join('; ') || 'OK', x.unclearedAmount] }));
    const parts = [table(['Account', 'Reconciled through', 'Uncleared items', 'Oldest uncleared', 'Status', 'Uncleared net'], rows, 'unrec', 5)];
    if (r.undeposited) parts.push(`<div class="banner warn"><strong>Undeposited Funds</strong> holds ${esc(U.fmt(r.undeposited.balance, { symbol: true }))} on ${esc(U.fmtDate(p.asOf))}. <a href="#/deposit">Make deposits</a></div>`);
    parts.push(note(`Every bank and card account should be reconciled through the last month end (${esc(U.fmtDate(r.through))}).`));
    return out(parts);
  };

  /* ---------- Fixed assets ---------- */
  RENDER.depsched = (b, p) => {
    const r = R.depreciationSchedule(b, { asOf: p.asOf });
    if (!r.assets.length) return { html: UI.empty('No fixed assets yet.', '<a class="btn" href="#/fixedassets">Fixed assets</a>'), matrix: [] };
    const rows = [];
    r.assets.forEach((x) => {
      rows.push({ section: x.name + ' · in service ' + U.fmtDate(x.inService) + ' · cost ' + U.fmt(x.cost, { symbol: true }) + ' · ' + x.method + (x.disposed ? ' · disposed ' + U.fmtDate(x.disposed) : '') });
      x.years.forEach((y) => rows.push({ ind: 1, cls: y.year === r.year ? 'subtotal' : '', c: [y.year, y.amount, y.accumulated, y.bookValue, y.tax] }));
    });
    return out([table(['Year', 'Book depreciation', 'Accumulated', 'Book value', 'Tax depreciation'], rows, 'depsched'), note(`${esc(r.year)} is highlighted; scheduled book depreciation that year totals ${esc(U.fmt(r.thisYear, { symbol: true }))}. Tax depreciation is shown where the asset has a separate MACRS tax method. Post depreciation from Fixed assets.`)]);
  };
  RENDER.rollforward = (b, p) => {
    const r = R.assetRollforward(b, { from: p.from, to: p.to, only: p.only || '' });
    const tb = field('Show', `<select data-rp="only"><option value="">All assets</option><option value="additions"${p.only === 'additions' ? ' selected' : ''}>Additions only</option><option value="disposals"${p.only === 'disposals' ? ' selected' : ''}>Disposals only</option></select>`);
    if (!r.rows.length) return { html: UI.empty('No fixed assets in this period.', '<a class="btn" href="#/fixedassets">Fixed assets</a>'), matrix: [], toolbar: tb };
    const rows = r.rows.map((x) => ({ c: [{ h: a('#/fixedassets', esc(x.name)), x: x.name }, x.costBegin, x.additions || null, x.disposals ? -x.disposals : null, x.costEnd, x.accBegin, x.depreciation || null, x.accDisposals ? -x.accDisposals : null, x.accEnd, x.nbvEnd] }));
    const t = r.totals;
    rows.push({ cls: 'grand', c: ['Total', t.costBegin, t.additions, -t.disposals, t.costEnd, t.accBegin, t.depreciation, -t.accDisposals, t.accEnd, t.nbvEnd] });
    const parts = [table(['Asset', 'Cost, beginning', 'Additions', 'Disposals', 'Cost, ending', 'Accum. depr., beginning', 'Depreciation', 'Disposals', 'Accum. depr., ending', 'Net book value'], rows, 'rollforward')];
    if (r.register && !r.only) parts.push(check(!r.register.difference && !r.register.accumDifference, 'Ending cost and accumulated depreciation agree with the asset accounts in the general ledger.', `The register differs from the ledger: cost by ${U.fmt(r.register.difference, { symbol: true })}, accumulated depreciation by ${U.fmt(r.register.accumDifference, { symbol: true })}.`));
    parts.push(note('Depreciation is what has been posted (not what is scheduled). Disposals remove the asset’s cost and its accumulated depreciation at the disposal date.'));
    return out(parts, { toolbar: tb });
  };

  /* ---------- Tax ---------- */
  RENDER.recon1099 = (b, p) => {
    const r = R.recon1099(b, { year: p.year });
    if (!r.rows.length) return { html: UI.empty('No vendor payments in ' + esc(r.year) + '.'), matrix: [] };
    const rows = r.rows.map((x) => ({ cls: x.issues.length ? 'warn' : '', c: [{ h: a('#/contact/' + x.contactId, esc(x.name)), x: x.name }, x.is1099 ? 'Yes' : 'No', x.bank, x.card || null, x.other || null, x.reportable || null, x.issues.join('; ')] }));
    rows.push({ cls: 'grand', c: ['Total', '', r.totals.bank, r.totals.card, r.totals.other, r.totals.reportable, String(r.review) + ' to review'] });
    return out([table(['Vendor', '1099 vendor', 'Paid from bank', 'Paid by card (1099-K)', 'Bank payments to non-1099 accounts', 'Reportable on 1099', 'Review'], rows, 'recon1099', 2),
      check(r.ties, `Reportable amounts for 1099 vendors (${U.fmt(r.totals.flagged, { symbol: true })}) equal the 1099 Contractor Summary.`, 'Does not tie to the 1099 Contractor Summary.'),
      note('Reportable = bank payments to accounts mapped to a 1099 box (1099 setup). Card and other electronic payments are reported by the card company on Form 1099-K, so they are left out. Payments for goods and materials go to accounts with no box.')]);
  };
  const glL = (x, p) => x.accountId ? { h: a(glHref(x.accountId, p.from, p.to, p.basis), esc(x.label)), x: x.label } : x.label;
  const noForm = (r) => r.form ? '' : `<div class="banner warn">No income tax form is chosen. <a href="#/taxlines">Choose the return and map accounts in Tax lines</a> for form line numbers.</div>`;
  RENDER.booktax = (b, p) => {
    const r = R.bookTax(b, { from: p.from, to: p.to, basis: p.basis });
    const rows = [{ cls: 'subtotal', c: [{ h: a('#/report/pnl?' + UI.qs({ range: 'custom', from: p.from, to: p.to, basis: p.basis }), 'Net income per books'), x: 'Net income per books' }, '', r.netIncome] }];
    ['permanent', 'temporary'].forEach((k) => {
      rows.push({ section: k === 'permanent' ? 'Permanent differences' : 'Temporary differences' });
      r.items.filter((x) => x.kind === k).forEach((x) => {
        rows.push({ c: [x.label, x.dir > 0 ? 'Add' : 'Subtract', x.dir * x.amount] });
        x.accounts.forEach((y) => rows.push({ ind: 1, cls: 'detail', c: [glL(y, p), '', x.dir * y.amount] }));
      });
    });
    rows.push({ cls: 'grand', c: ['Taxable income per this workpaper', '', r.taxableIncome] });
    return out([noForm(r), table(['', '', 'Amount'], rows, 'booktax', 2),
      r.disposedIn.length ? `<div class="banner warn">Disposed in this period: ${esc(r.disposedIn.join(', '))}. The gain or loss on disposal differs between book and tax because the bases differ; that difference is not computed here.</div>` : '',
      note('Workpaper: the differences VaultBook can find in the books. Federal income tax is added back for C corporations. Meals are 50% and entertainment 100% non-deductible; accounts mapped to “Not deductible” in Tax lines are added back in full. Depreciation differences come from assets with a separate MACRS tax method, scheduled within the period’s own dates. Review with your tax software before filing.')]);
  };
  RENDER.m1 = (b, p) => {
    const r = R.scheduleM1(b, { from: p.from, to: p.to, basis: p.basis });
    const rows = [];
    r.lines.forEach((l) => {
      rows.push({ cls: l.kind ? (l.kind === 'total' ? 'grand' : 'subtotal') : '', c: [l.no, l.label, l.amount || (l.kind || l.no === '1' ? l.amount : null)] });
      l.items.forEach((it) => it.accounts.forEach((y) => rows.push({ ind: 1, cls: 'detail', c: ['', glL(y, p), y.amount] })));
    });
    const parts = [noForm(r)];
    if (r.form && !r.applies) parts.push(`<div class="banner info">${esc(r.formLabel)} has no Schedule M-1. Shown with Form 1120 lines as a book-to-tax workpaper.</div>`);
    parts.push(`<p class="muted">${esc(r.formLabel)}</p>`, table(['Line', 'Description', 'Amount'], rows, 'm1', 2), check(r.ties, 'Agrees with the Book-to-Tax Reconciliation.', 'Does not agree with the Book-to-Tax Reconciliation.'),
      note('Workpaper only: lines VaultBook cannot know (income not on the books, capital loss limits, charitable contribution limits) are left blank for your preparer. Line numbers follow the 2025 forms.'));
    return out(parts);
  };
  RENDER.m2 = (b, p) => {
    const r = R.scheduleM2(b, { from: p.from, to: p.to, basis: p.basis });
    const rows = r.lines.map((l) => ({ cls: /^Add|Balance at end/.test(l.label) ? (/Balance at end/.test(l.label) ? 'grand' : 'subtotal') : '', c: [l.no, l.label, l.amount] }));
    return out([noForm({ form: r.form }), `<h3>${esc(r.title)}</h3>`, table(['Line', 'Description', 'Amount'], rows, 'm2', 2),
      check(r.ties, r.kind === 'capital' ? 'The ending balance equals total equity on the balance sheet.' : 'The ending balance equals the retained earnings line of Schedule L.', 'The ending balance does not equal the books.'),
      note(r.kind === 'capital' ? 'Total equity per books. Contributions are credits to capital accounts; distributions are debits to accounts named draw, distribution or dividend.' : 'Retained earnings per books: the equity accounts on the Schedule L retained earnings line (' + esc((r.accounts || []).join(', ')) + '), so line 8 equals Schedule L. For an S corporation the Accumulated Adjustments Account is a tax-basis figure: start from this and adjust in your tax software.')]);
  };
  RENDER.schl = (b, p) => {
    const r = R.scheduleL(b, { asOf: p.asOf, basis: p.basis });
    const rows = [];
    const side = (s, title) => {
      rows.push({ section: title });
      r.lines.filter((l) => l.side === s || (s === 'L' && l.side === 'E')).forEach((l) => {
        rows.push({ c: [l.no, l.label, l.amounts[0] || null, l.amounts[1] || null] });
        l.accounts.forEach((y) => rows.push({ ind: 1, cls: 'detail', c: ['', { h: (y.accountId ? a(glHref(y.accountId, null, p.asOf, p.basis), esc(y.label)) : esc(y.label)) + (y.how === 'auto' ? ' <span class="muted small">(auto)</span>' : ''), x: y.label + (y.how === 'auto' ? ' (auto)' : '') }, y.amounts[0] || null, y.amounts[1] || null] }));
      });
    };
    side('A', 'Assets');
    rows.push({ cls: 'grand', c: [r.totalNos.assets || '', 'Total assets', r.totals.assets[0], r.totals.assets[1]] });
    side('L', 'Liabilities and equity');
    rows.push({ cls: 'grand', c: [r.totalNos.le || '', 'Total liabilities and equity', r.totals.le[0], r.totals.le[1]] });
    const parts = [noForm(r)];
    if (r.form && !r.applies) parts.push(`<div class="banner info">${esc(r.formLabel)} has no Schedule L; shown with Form 1120-S line numbers.</div>`);
    parts.push(`<p class="muted">${esc(r.formLabel)}</p>`, table(['Line', 'Description', 'Beginning of tax year ' + U.fmtDate(r.dates[0]), 'End of tax year ' + U.fmtDate(r.dates[1])], rows, 'schl', 2),
      check(r.balanced[0] && r.balanced[1], 'Total assets equal total liabilities and equity at both dates.', 'Out of balance at one of the dates.'),
      note(`${r.autoMapped} account${r.autoMapped === 1 ? ' was' : 's were'} placed by account type and name (marked “auto”). Choose a line for any account in Tax lines › Schedule L. Retained earnings include net income not yet closed. Line numbers follow the 2025 forms.`));
    return out(parts);
  };
  RENDER.mapexc = (b, p) => {
    const r = R.mappingExceptions(b, { asOf: p.asOf, basis: p.basis });
    if (!r.rows.length) return { html: UI.empty('No mapping exceptions.'), matrix: [] };
    return out([table(['Account', 'Type', 'Exception', 'Fix'], r.rows.map((x) => ({ c: [x.label, x.type, x.issue, { h: a(x.fix, 'Open'), x: '' }] })), 'mapexc', 9),
      note('Fix these before relying on the income tax summary, Schedule L and the tax workpapers.')]);
  };

  /* ---------- Management ---------- */
  RENDER.ratios = (b, p) => {
    const r = R.ratios(b, { asOf: p.asOf, basis: p.basis });
    const rows = [];
    let g = '';
    r.ratios.forEach((x) => {
      if (x.group !== g) { g = x.group; rows.push({ section: g }); }
      rows.push({ c: [x.label, { h: esc(unitTxt(x, x.value)), x: unitTxt(x, x.value) }, { h: esc(unitTxt(x, x.prior)), x: unitTxt(x, x.prior) }, x.formula] });
    });
    const c = r.cur, inputs = [['Income', c.pl.revenue], ['Gross profit', c.pl.grossProfit], ['Net income', c.pl.netIncome], ['Interest expense', c.pl.interest], ['Current assets', c.bs.currentAssets], ['Current liabilities', c.bs.currentLiabilities], ['Total assets', c.bs.totalAssets], ['Total liabilities', c.bs.totalLiabilities], ['Total equity', c.bs.equity]];
    return out([table(['Ratio', U.fmtDate(r.asOf), U.fmtDate(r.asOf2), 'Formula'], rows, 'ratios', 1),
      '<h3>Inputs</h3>', table(['', 'Amount'], inputs.map((x) => ({ c: x })), 'ratios-inputs'),
      note(`Income statement figures cover ${esc(U.fmtDate(r.from))} – ${esc(U.fmtDate(r.asOf))} (and the same months a year earlier); balance sheet figures are at each date. n/m = not meaningful (no denominator).`)]);
  };
  RENDER.workcap = (b, p) => {
    p.asOf2 = U.isDate(p.asOf2) ? p.asOf2 : U.addMonths(p.asOf, -12);
    const r = R.workingCapital(b, { asOf: p.asOf, asOf2: p.asOf2, basis: p.basis });
    const rows = [];
    [['asset', 'Current assets', 'ca'], ['liability', 'Current liabilities', 'cl']].forEach(([k, t, key]) => {
      rows.push({ section: t });
      r.rows.filter((x) => x.current === k).forEach((x) => rows.push({ ind: 1, c: [{ h: a(glHref(x.accountId, null, p.asOf, p.basis), esc(x.label)), x: x.label }, x.cur, x.prior, x.change] }));
      rows.push({ cls: 'subtotal', c: ['Total ' + t.toLowerCase(), r.cur[key], r.prior[key], r.cur[key] - r.prior[key]] });
    });
    rows.push({ cls: 'grand', c: ['Net working capital', r.cur.nwc, r.prior.nwc, r.cur.nwc - r.prior.nwc] });
    const d = (v) => v === null || v === undefined ? 'n/m' : v.toFixed(1);
    const cyc = [['Current ratio', r.cur.ratio === null ? 'n/m' : r.cur.ratio.toFixed(2), r.prior.ratio === null ? 'n/m' : r.prior.ratio.toFixed(2)], ['Days sales outstanding', d(r.cur.cycle.dso), d(r.prior.cycle.dso)], ['Days inventory on hand', d(r.cur.cycle.dio), d(r.prior.cycle.dio)], ['Days payable outstanding', d(r.cur.cycle.dpo), d(r.prior.cycle.dpo)], ['Cash conversion cycle (days)', d(r.cur.cycle.ccc), d(r.prior.cycle.ccc)]];
    return out([table(['Account', U.fmtDate(r.asOf), U.fmtDate(r.asOf2), 'Change'], rows, 'workcap'), '<h3>Cycle</h3>', table(['', U.fmtDate(r.asOf), U.fmtDate(r.asOf2)], cyc.map((x) => ({ c: x })), 'workcap-cycle'),
      note('Days are based on the 12 months to each date. Cash conversion cycle = days sales outstanding + days inventory − days payable.')], { toolbar: field('Compare with', `<input type="date" data-rp="asOf2" value="${esc(p.asOf2)}">`) });
  };
})();
