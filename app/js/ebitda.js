/* VaultBook — EBITDA engine (non-GAAP measures). Pure logic, no DOM.
 *
 * EBITDA = net income + interest expense − interest income (setting) + income tax expense + depreciation + amortization.
 * Net income always comes from the existing P&L engine (R.pnl) for the chosen basis; this file never recomputes it
 * a different way and never writes to transactions. The account mapping (which P&L account plays which EBITDA role)
 * lives on the company record as the optional field company.ebitda (no schema change; DATA_VERSION stays 8), is
 * confirmed by the user (suggestions are never applied by themselves) and every change is written to the audit chain.
 *
 * Sources for the rules applied here: SEC C&DIs 103.01/103.02 (EBITDA = GAAP net income before interest, taxes,
 * depreciation and amortization; reconcile to net income), ASC 835-30-45-3 (debt issuance cost amortization is
 * interest). See docs/EBITDA.md for the full research, checklist IDs (EB-Cxx) and items left to professional review.
 *
 * API (OB.ebitda = E):
 *   E.ROLES, E.settings(book), E.suggest(book), E.compute(book, {from, to, columns, basis})
 *   Book.prototype.saveEbitdaMapping({ mapping: {accountId: role}, interestIncome: 'deduct'|'ignore' })
 */
(function (root) {
  'use strict';
  var OB = root.OB = root.OB || {};
  var U = OB.util, S = OB.schema, R = OB.reports, Book = OB.Book;
  var E = OB.ebitda = {};

  /* side: which P&L side the account must be on ('expense' = debit-normal expense class, 'income' = credit-normal income class).
   * sign: +1 = added back to net income, −1 = deducted. */
  E.ROLES = [
    { id: 'interestExpense', label: 'Interest expense', short: 'Add: Interest expense', side: 'expense', sign: 1 },
    { id: 'interestIncome', label: 'Interest income', short: 'Less: Interest income', side: 'income', sign: -1 },
    { id: 'incomeTax', label: 'Income tax expense', short: 'Add: Income tax expense', side: 'expense', sign: 1 },
    { id: 'depreciation', label: 'Depreciation', short: 'Add: Depreciation', side: 'expense', sign: 1 },
    { id: 'amortization', label: 'Amortization', short: 'Add: Amortization', side: 'expense', sign: 1 }
  ];
  E.ROLE = {}; E.ROLES.forEach(function (r) { E.ROLE[r.id] = r; });

  var DEP_LINES = { C13: 1, S14: 1, P16: 1, K20: 1 };
  var INT_LINES = { C16a: 1, C16b: 1, S13: 1, P15: 1, K18: 1 };

  function sideOf(type) { var t = S.TYPE[type]; return t ? (t.cls === 'income' ? 'income' : t.cls === 'expense' ? 'expense' : '') : ''; }

  /** Current settings (a copy). Never undefined. */
  E.settings = function (book) {
    var e = book.company.ebitda || {};
    return { version: e.version || 0, mapping: U.clone(e.mapping || {}), interestIncome: e.interestIncome === 'ignore' ? 'ignore' : 'deduct',
      confirmedAt: e.confirmedAt || '', note: e.note || '' };
  };

  /** Suggested role per P&L account, with the evidence behind it. Suggestions are advice only — nothing is saved. */
  E.suggest = function (book) {
    var fa = {}, lines = book.company.taxLines || {};
    (book.company.fixedAssets || []).forEach(function (a) { if (a.expenseAccountId) fa[a.expenseAccountId] = 1; });
    return book.sortedAccounts(function (a) { return S.isPL(a.type); }).map(function (a) {
      var n = String(a.name || '').toLowerCase(), side = sideOf(a.type), role = '', reasons = [], warnings = [], tl = lines[a.id] || '';
      if (side === 'expense') {
        if (fa[a.id]) { role = 'depreciation'; reasons.push('Depreciation expense account of a fixed asset in the Fixed Asset Register'); }
        else if (/depreciat/.test(n)) { role = 'depreciation'; reasons.push('Account name says depreciation'); }
        else if (DEP_LINES[tl]) { role = 'depreciation'; reasons.push('Tax line ' + tl + ' is depreciation'); }
        if (/amorti[sz]/.test(n)) {
          if (/debt|loan|financ|issuance|note/.test(n)) { warnings.push('Amortization of debt issuance costs is interest expense (ASC 835-30-45-3), not amortization.'); if (!role) { role = 'interestExpense'; reasons.push('Debt cost amortization is reported as interest'); } }
          else if (!role) { role = 'amortization'; reasons.push('Account name says amortization'); }
        }
        if (/income tax/.test(n) && !role) { role = 'incomeTax'; reasons.push('Account name says income tax'); }
        if (/interest/.test(n) && !role) { role = 'interestExpense'; reasons.push('Account name says interest'); }
        else if (INT_LINES[tl] && !role) { role = 'interestExpense'; reasons.push('Tax line ' + tl + ' is interest'); }
        if (/interest/.test(n) && /fee|charge|bank|service/.test(n)) warnings.push('This account seems to mix interest with fees. Split it so only interest is added back.');
        if (/tax/.test(n) && !/income tax/.test(n)) warnings.push('Taxes and licenses, payroll, sales and property taxes are operating expenses, not income taxes.');
        if (/depreciat/.test(n) && /amorti[sz]/.test(n)) warnings.push('Depreciation and amortization share this account; it is shown under one caption.');
      } else if (side === 'income') {
        if (/interest/.test(n) || tl === 'K5') { role = 'interestIncome'; reasons.push(/interest/.test(n) ? 'Account name says interest' : 'Tax line K5 is interest income'); }
      }
      return { accountId: a.id, label: book.accountLabel(a.id), type: a.type, active: a.active !== false, role: role, reasons: reasons, warnings: warnings };
    });
  };

  /** Validate a mapping object; returns a cleaned copy or throws LedgerError. */
  E.cleanMapping = function (book, mapping) {
    var out = {};
    Object.keys(mapping || {}).forEach(function (id) {
      var role = mapping[id];
      if (!role) return;
      var a = book.accById[id];
      if (!a) throw OB.LedgerError('The mapping names an account that does not exist.');
      if (!S.isPL(a.type)) throw OB.LedgerError(book.accountLabel(id) + ' is not an income or expense account, so it cannot be part of EBITDA.');
      var r = E.ROLE[role];
      if (!r) throw OB.LedgerError('Unknown EBITDA role “' + role + '”.');
      if (sideOf(a.type) !== r.side) throw OB.LedgerError(r.label + ' must be ' + (r.side === 'income' ? 'an income or other income' : 'an expense, cost or other expense') + ' account; ' + book.accountLabel(id) + ' is not.');
      out[id] = role;
    });
    return out;
  };

  /** Save the confirmed mapping (EB-C07 audit trail). Bumps the mapping version. */
  Book.prototype.saveEbitdaMapping = function (input) {
    var self = this, mapping;
    try { mapping = E.cleanMapping(this, (input || {}).mapping); } catch (e) { return Promise.reject(e); }
    var c = U.clone(this.company), prev = c.ebitda || {}, next = U.clone(prev);
    next.mapping = mapping;
    next.interestIncome = input.interestIncome === 'ignore' ? 'ignore' : 'deduct';
    next.version = (prev.version || 0) + 1;
    next.confirmedAt = new Date().toISOString();
    if (input.note !== undefined) next.note = String(input.note).slice(0, 500);
    c.ebitda = next;
    var n = Object.keys(mapping).length;
    var audit = this._auditEntry('ebitda-mapping', null, 'EBITDA account mapping confirmed (version ' + next.version + ', ' + n + ' account' + (n === 1 ? '' : 's') + ' mapped' + (next.interestIncome === 'ignore' ? ', interest income not deducted' : '') + ')', prev.mapping ? { ebitda: U.clone(prev) } : null);
    return this._commit([{ store: 'company', value: c }, { store: 'audit', value: audit }], function () { self.company = c; self.audit.push(audit); })
      .then(function () { return E.settings(self); });
  };
  var raw = Book.prototype.saveEbitdaMapping;
  Book.prototype.saveEbitdaMapping = function () { var self = this, args = arguments, p = this._queue.then(function () { return raw.apply(self, args); }); this._queue = p.catch(function () {}); return p; };

  /** EBITDA margin in percent (2 decimals) or null when revenue is zero or negative ("n/m"). */
  E.margin = function (amount, revenue) { return revenue > 0 ? Math.round(amount / revenue * 10000) / 100 : null; };

  /**
   * Standard EBITDA reconciliation from net income.
   * opts: { from, to, columns: 'total'|'month'|'quarter'|'year', basis: ''|'cash'|'accrual' }
   * Returns { title, basis, gaapBasis, netIncomeLabel, columns, netIncome[], lines[{role,label,sign,values[],accounts[]}],
   *           ebitda[], revenue[], margin[], mappingVersion, interestIncome, warnings[], checks[] }  — amounts in cents.
   */
  E.compute = function (book, opts) {
    opts = opts || {};
    if (!U.isDate(opts.from || '') || !U.isDate(opts.to || '') || opts.from > opts.to) throw OB.LedgerError('Choose a valid period for the EBITDA report.');
    var basis = R.basis(book, opts), set = E.settings(book);
    var pl = R.pnl(book, { from: opts.from, to: opts.to, columns: opts.columns, basis: basis });
    var cols = pl.columns, ent = R.entries(book, basis), ncol = cols.length;
    var zero = function () { return cols.map(function () { return 0; }); };
    var warnings = [], checks = [];

    var lines = E.ROLES.map(function (r) {
      var accts = Object.keys(set.mapping).filter(function (id) { return set.mapping[id] === r.id && book.accById[id]; }).map(function (id) {
        var a = book.accById[id];
        // natural amount: expense side = debit-positive, income side = credit-positive
        var vals = cols.map(function (c) { var v = R.rawSum(ent[id], c.from, c.to); return r.side === 'income' ? -v : v; });
        return { accountId: id, label: book.accountLabel(id), active: a.active !== false, amounts: vals, values: vals.map(function (v) { return r.sign * v; }) };
      }).sort(function (x, y) { return x.label.localeCompare(y.label); });
      var excluded = r.id === 'interestIncome' && set.interestIncome === 'ignore';
      var values = excluded ? zero() : cols.map(function (c, k) { return U.sum(accts, function (x) { return x.values[k]; }); });
      return { role: r.id, label: r.short, sign: r.sign, excluded: excluded, accounts: accts, values: values };
    });

    var ebitda = cols.map(function (c, k) { return pl.netIncome[k] + U.sum(lines, function (l) { return l.values[k]; }); });
    var revenue = pl.sections.income.totals.slice();
    var margin = cols.map(function (c, k) { return E.margin(ebitda[k], revenue[k]); });

    // ---- warnings (best practice; shown on every report) ----
    if (!set.version) warnings.push({ code: 'EB-MAP', level: 'block', text: 'The EBITDA account mapping has not been confirmed yet, so nothing is added back. Review and confirm the mapping first.' });
    if (basis === 'cash') warnings.push({ code: 'EB-C10', level: 'info', text: 'Cash basis: net income here is not US GAAP net income, so this EBITDA is not reconciled to a GAAP measure.' });
    if (book.company.closingDate && opts.to > book.company.closingDate) warnings.push({ code: 'EB-C22', level: 'warn', text: 'The period runs past the closing date (' + U.fmtDate(book.company.closingDate) + '); figures can still change.' });
    else if (!book.company.closingDate) warnings.push({ code: 'EB-C22', level: 'warn', text: 'No closing date is set, so figures for this period can still change.' });
    E.suggest(book).forEach(function (s) {
      var mapped = set.mapping[s.accountId] || '';
      var act = R.rawSum(ent[s.accountId], opts.from, opts.to);
      if (!act) return;
      if (s.role && !mapped && set.version) warnings.push({ code: 'EB-UNMAPPED', level: 'warn', accountId: s.accountId, text: s.label + ' looks like ' + E.ROLE[s.role].label.toLowerCase() + ' but is not mapped, so it stays inside EBITDA.' });
      if (mapped) s.warnings.forEach(function (w) { warnings.push({ code: 'EB-MIXED', level: 'warn', accountId: s.accountId, text: s.label + ': ' + w }); });
    });
    if (set.interestIncome === 'ignore' && lines[1].accounts.some(function (a) { return a.amounts.some(Boolean); })) warnings.push({ code: 'EB-INTINC', level: 'info', text: 'Interest income is set not to be deducted, so it stays inside EBITDA.' });

    // ---- mandatory checks (EB-C01, EB-C02, EB-C05 is proved by tests) ----
    var niOk = cols.every(function (c, k) { return pl.netIncome[k] === R.netIncome(book, basis, c.from, c.to); });
    checks.push({ code: 'EB-C01', ok: niOk, text: 'Net income equals the Profit and Loss report for every column.' });
    var tieOk = cols.every(function (c, k) {
      var sumLines = U.sum(lines, function (l) { return l.values[k]; });
      var sumAccts = U.sum(lines, function (l) { return l.excluded ? 0 : U.sum(l.accounts, function (a) { return a.values[k]; }); });
      return ebitda[k] === pl.netIncome[k] + sumLines && sumLines === sumAccts;
    });
    checks.push({ code: 'EB-C02', ok: tieOk, text: 'Net income plus each add-back equals EBITDA, and each add-back equals its mapped accounts.' });
    var titleOk = lines.every(function (l) { return !!E.ROLE[l.role]; });
    checks.push({ code: 'EB-C03', ok: titleOk, text: 'EBITDA adds back only interest, income taxes, depreciation and amortization.' });

    return {
      title: 'EBITDA', subtitle: 'Non-GAAP measure — reconciled from net income', basis: basis, gaapBasis: basis === 'accrual',
      netIncomeLabel: basis === 'cash' ? 'Net income (cash basis, not US GAAP)' : 'Net income (accrual basis)',
      from: opts.from, to: opts.to, columns: cols, netIncome: pl.netIncome.slice(), lines: lines, ebitda: ebitda, revenue: revenue, margin: margin,
      mappingVersion: set.version, interestIncome: set.interestIncome, warnings: warnings, checks: checks,
      ok: checks.every(function (c) { return c.ok; }) && !warnings.some(function (w) { return w.level === 'block'; }),
      limitations: [
        'EBITDA is not a measure defined by US GAAP and is not a substitute for net income or cash flow from operations.',
        'It leaves out capital spending, working capital changes, debt service and taxes paid.',
        'Book EBITDA is not adjusted taxable income under IRC section 163(j).'
      ]
    };
  };
})(typeof window !== 'undefined' ? window : globalThis);
