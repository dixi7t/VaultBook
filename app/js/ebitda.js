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
      confirmedAt: e.confirmedAt || '', note: e.note || '', secProfile: !!e.secProfile, usefulness: e.usefulness || '', otherPurposes: e.otherPurposes || '' };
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

  /* ====================== Adjusted EBITDA: adjustments (add-backs) ======================
   * company.ebitda.adjustments[] — never journal entries; transactions are only read.
   * { id, title, category, basis 'manual'|'linked', date, amount (manual, cents; + raises Adjusted EBITDA),
   *   links [{ txnId, i (split index), accountId, amount }] (linked: fingerprint taken when linked),
   *   explanation, recurrence 'nonrecurring'|'recurring'|'', cashSettled, status 'draft'|'submitted'|'approved'|'rejected',
   *   preparedBy, preparedAt, submittedAt, approvedBy, approvedAt, approvalNote, selfApproved, rejectedBy, rejectedAt, rejectReason,
   *   version, createdAt, updatedAt, deleted }
   * Linked amounts follow the books: amount = −(credit-positive effect on net income) = Σ split debit amounts, so adding back
   * an expense raises Adjusted EBITDA and removing a gain lowers it. Supporting documents are attachments owned by the id.
   */
  E.CATEGORIES = [
    { id: 'restructuring', label: 'Restructuring and severance' },
    { id: 'transaction', label: 'Transaction and acquisition costs' },
    { id: 'litigation', label: 'Litigation and settlements' },
    { id: 'impairment', label: 'Impairment' },
    { id: 'disposal', label: 'Gain or loss on sale of assets' },
    { id: 'stockComp', label: 'Share-based compensation' },
    { id: 'ownerComp', label: 'Owner compensation normalization (private company)' },
    { id: 'relatedParty', label: 'Related-party normalization (private company)' },
    { id: 'other', label: 'Other (written support required)' }
  ];
  E.CATEGORY = {}; E.CATEGORIES.forEach(function (c) { E.CATEGORY[c.id] = c; });
  E.STATUS_LABEL = { draft: 'Draft', submitted: 'Submitted', approved: 'Approved', rejected: 'Rejected' };

  function adjList(book) { return ((book.company.ebitda || {}).adjustments || []); }
  function active(a) { return !a.deleted && a.status !== 'rejected'; }
  E.adjustments = function (book, opts) {
    var all = opts && opts.all;
    return adjList(book).filter(function (a) { return all || !a.deleted; }).map(U.clone);
  };
  Book.prototype.ebitdaAdjustmentById = function (id) { return adjList(this).find(function (a) { return a.id === id && !a.deleted; }) || null; };

  function txSplit(book, l) { var t = book.txById[l.txnId]; return t && t.status === 'posted' && t.splits && t.splits[l.i] ? { t: t, s: t.splits[l.i] } : null; }
  /** Problems with one link right now (stale or double counted). */
  function linkProblem(book, l, set) {
    var x = txSplit(book, l);
    if (!x) return 'The linked transaction was voided or deleted.';
    if (x.s.accountId !== l.accountId || x.s.amount !== l.amount) return 'The linked line of ' + (x.t.number || U.fmtDate(x.t.date)) + ' was edited after it was linked.';
    if ((set || {}).mapping && set.mapping[l.accountId]) return book.accountLabel(l.accountId) + ' is mapped as ' + E.ROLE[set.mapping[l.accountId]].label.toLowerCase() + ', so it is already added back (double counting).';
    return '';
  }
  /** Per-column amounts of one adjustment for the given columns (cents). Linked lines count on their transaction date. */
  function adjValues(book, a, cols) {
    return cols.map(function (c) {
      if (a.basis === 'linked') return U.sum((a.links || []).filter(function (l) { var x = txSplit(book, l); return x && x.t.date >= c.from && x.t.date <= c.to; }), function (l) { return l.amount; });
      return a.date >= c.from && a.date <= c.to ? a.amount : 0;
    });
  }
  function adjDate(book, a) {
    if (a.basis !== 'linked') return a.date;
    var ds = (a.links || []).map(function (l) { var x = txSplit(book, l); return x ? x.t.date : ''; }).filter(Boolean).sort();
    return ds[0] || a.date || '';
  }

  /** Validate and normalize an adjustment draft against the books. Throws LedgerError. */
  E.cleanAdjustment = function (book, input, prior) {
    var err = function (m, f) { return OB.LedgerError(m, f); };
    var set = E.settings(book), a = prior ? U.clone(prior) : { id: U.uid('eba'), status: 'draft', version: 0, createdAt: new Date().toISOString() };
    var title = String(input.title || '').trim();
    if (!title) throw err('Give the adjustment a title.', 'title');
    if (title.length > 120) throw err('Keep the title to 120 characters or fewer.', 'title');
    if (/^\s*ebitda\s*$/i.test(title)) throw err('Use a title that describes the adjustment, not “EBITDA”.', 'title');
    if (!E.CATEGORY[input.category]) throw err('Choose a category for the adjustment.', 'category');
    var expl = String(input.explanation || '').trim();
    if (!expl) throw err('Explain why this amount is adjusted.', 'explanation');
    if (input.category === 'other' && expl.length < 40) throw err('“Other” adjustments need a fuller explanation (at least 40 characters).', 'explanation');
    var by = String(input.preparedBy || '').trim();
    if (!by) throw err('Enter the name of the person preparing this adjustment.', 'preparedBy');
    a.title = title; a.category = input.category; a.explanation = expl.slice(0, 4000); a.preparedBy = by.slice(0, 100);
    a.recurrence = input.recurrence === 'nonrecurring' || input.recurrence === 'recurring' ? input.recurrence : '';
    a.cashSettled = !!input.cashSettled;
    a.basis = input.basis === 'linked' ? 'linked' : 'manual';
    if (a.basis === 'manual') {
      if (!U.isDate(input.date || '')) throw err('Enter the date the adjustment belongs to.', 'date');
      var amt = typeof input.amount === 'number' ? input.amount : U.toCents(input.amount);
      if (!Number.isInteger(amt) || !amt) throw err('Enter the amount of the adjustment (not zero).', 'amount');
      a.date = input.date; a.amount = amt; a.links = [];
    } else {
      var seen = {}, links = (input.links || []).map(function (l) {
        var k = l.txnId + '#' + l.i; if (seen[k]) throw err('The same transaction line is linked twice.', 'links'); seen[k] = 1;
        var x = txSplit(book, { txnId: l.txnId, i: +l.i });
        if (!x) throw err('A linked transaction is missing or void.', 'links');
        if (!S.isPL(book.accById[x.s.accountId].type)) throw err('Only income and expense lines change net income, so only those can be linked (' + book.accountLabel(x.s.accountId) + ' is not).', 'links');
        var link = { txnId: l.txnId, i: +l.i, accountId: x.s.accountId, amount: x.s.amount };
        var pr = linkProblem(book, link, set); if (pr) throw err(pr, 'links');
        var other = adjList(book).find(function (o) { return o.id !== a.id && active(o) && (o.links || []).some(function (m) { return m.txnId === link.txnId && m.i === link.i; }); });
        if (other) throw err('That line is already part of the adjustment “' + other.title + '” (double counting).', 'links');
        return link;
      });
      if (!links.length) throw err('Link at least one transaction line.', 'links');
      a.links = links; a.amount = U.sum(links, function (l) { return l.amount; }); a.date = '';
      if (!a.amount) throw err('The linked lines add up to zero.', 'links');
    }
    return a;
  };

  function adjWrite(book, next, action, summary, before) {
    var c = U.clone(book.company), e = c.ebitda = c.ebitda || {}, list = e.adjustments = (e.adjustments || []).slice();
    var k = list.findIndex(function (x) { return x.id === next.id; });
    if (k >= 0) list[k] = next; else list.push(next);
    var audit = book._auditEntry(action, null, summary, before ? { ebitdaAdjustment: before } : null);
    return book._commit([{ store: 'company', value: c }, { store: 'audit', value: audit }], function () { book.company = c; book.audit.push(audit); }).then(function () { return U.clone(next); });
  }
  function findAdj(book, id) {
    var a = adjList(book).find(function (x) { return x.id === id && !x.deleted; });
    if (!a) throw OB.LedgerError('That adjustment no longer exists.');
    return a;
  }
  var money = function (c) { return U.fmt(c); };

  /** Create or edit. Editing anything but a draft sends it back to draft and removes its approval (EB-C06). */
  Book.prototype.saveEbitdaAdjustment = function (input) {
    var prior = null, next;
    try {
      if (input.id) { prior = findAdj(this, input.id); if (input.version !== undefined && input.version !== prior.version) throw OB.LedgerError('Someone changed this adjustment since you opened it. Reopen it and try again.'); }
      next = E.cleanAdjustment(this, input, prior);
    } catch (e) { return Promise.reject(e); }
    var now = new Date().toISOString(), wasApproved = prior && prior.status === 'approved';
    next.version = (prior ? prior.version : 0) + 1; next.updatedAt = now; next.preparedAt = now;
    if (prior && prior.status !== 'draft') {
      next.status = 'draft';
      ['submittedAt', 'approvedBy', 'approvedAt', 'approvalNote', 'selfApproved', 'rejectedBy', 'rejectedAt', 'rejectReason'].forEach(function (k) { delete next[k]; });
    }
    var s = (prior ? 'Edited' : 'Created') + ' EBITDA adjustment “' + next.title + '” (' + money(next.amount) + ', ' + E.CATEGORY[next.category].label + ')' + (wasApproved ? ' — approval removed; needs approval again' : '');
    return adjWrite(this, next, prior ? 'ebitda-adjustment-edit' : 'ebitda-adjustment-create', s, prior ? U.clone(prior) : null);
  };
  Book.prototype.submitEbitdaAdjustment = function (id) {
    var a; try { a = findAdj(this, id); if (a.status !== 'draft') throw OB.LedgerError('Only a draft can be submitted for approval.'); } catch (e) { return Promise.reject(e); }
    var next = U.clone(a); next.status = 'submitted'; next.submittedAt = new Date().toISOString(); next.version++;
    return adjWrite(this, next, 'ebitda-adjustment-submit', 'Submitted EBITDA adjustment “' + a.title + '” for approval', U.clone(a));
  };
  /** Approve: a named person attests (VaultBook has no user accounts — see docs/EBITDA.md review item 6). Never automatic. */
  Book.prototype.approveEbitdaAdjustment = function (id, input) {
    var self = this, a, by = String((input || {}).by || '').trim(), v;
    try {
      a = findAdj(this, id);
      if (a.status !== 'submitted') throw OB.LedgerError('Only a submitted adjustment can be approved.');
      if (!by) throw OB.LedgerError('Enter the name of the person approving.', 'by');
      v = E.reviewAdjustment(this, a);
      if (v.errors.length) throw OB.LedgerError('This adjustment cannot be approved: ' + v.errors[0]);
      if (E.settings(this).secProfile && v.warnings.some(function (w) { return w.code === 'EB-C13'; })) throw OB.LedgerError('SEC registrant profile: ' + v.warnings.find(function (w) { return w.code === 'EB-C13'; }).text);
    } catch (e) { return Promise.reject(e); }
    var next = U.clone(a); next.status = 'approved'; next.approvedBy = by.slice(0, 100); next.approvedAt = new Date().toISOString();
    next.approvalNote = String((input || {}).note || '').slice(0, 1000); next.selfApproved = by.toLowerCase() === String(a.preparedBy).toLowerCase(); next.version++;
    var docs = this.attachmentsFor(a.id).length;
    return adjWrite(this, next, 'ebitda-adjustment-approve', 'Approved EBITDA adjustment “' + a.title + '” (' + money(a.amount) + ') by ' + next.approvedBy +
      (next.selfApproved ? ' (same person who prepared it)' : '') + '; ' + docs + ' supporting document' + (docs === 1 ? '' : 's') + (v.warnings.length ? '; ' + v.warnings.length + ' warning' + (v.warnings.length === 1 ? '' : 's') + ' acknowledged' : ''), U.clone(a));
  };
  Book.prototype.rejectEbitdaAdjustment = function (id, input) {
    var a, by = String((input || {}).by || '').trim(), why = String((input || {}).reason || '').trim();
    try {
      a = findAdj(this, id);
      if (a.status !== 'submitted' && a.status !== 'approved') throw OB.LedgerError('Only a submitted or approved adjustment can be rejected.');
      if (!by) throw OB.LedgerError('Enter the name of the person rejecting.', 'by');
      if (!why) throw OB.LedgerError('Give the reason for rejecting.', 'reason');
    } catch (e) { return Promise.reject(e); }
    var next = U.clone(a); next.status = 'rejected'; next.rejectedBy = by.slice(0, 100); next.rejectedAt = new Date().toISOString(); next.rejectReason = why.slice(0, 1000); next.version++;
    delete next.approvedBy; delete next.approvedAt; delete next.approvalNote; delete next.selfApproved;
    return adjWrite(this, next, 'ebitda-adjustment-reject', 'Rejected EBITDA adjustment “' + a.title + '” by ' + next.rejectedBy + ': ' + next.rejectReason, U.clone(a));
  };
  /** Only drafts and rejected adjustments can be deleted; the record stays as a tombstone for the audit trail. */
  Book.prototype.deleteEbitdaAdjustment = function (id) {
    var a; try { a = findAdj(this, id); if (a.status !== 'draft' && a.status !== 'rejected') throw OB.LedgerError('Reject an adjustment before deleting it.'); } catch (e) { return Promise.reject(e); }
    var next = U.clone(a); next.deleted = new Date().toISOString(); next.version++;
    return adjWrite(this, next, 'ebitda-adjustment-delete', 'Deleted EBITDA adjustment “' + a.title + '”', U.clone(a));
  };
  /** SEC registrant profile and management's statements (S-K 10(e)(1)(i)(C),(D)) — written by the user, never by VaultBook. */
  Book.prototype.saveEbitdaOptions = function (input) {
    var self = this, c = U.clone(this.company), prev = U.clone(c.ebitda || {}), e = c.ebitda = c.ebitda || {};
    if (input.secProfile !== undefined) e.secProfile = !!input.secProfile;
    if (input.usefulness !== undefined) e.usefulness = String(input.usefulness).slice(0, 4000);
    if (input.otherPurposes !== undefined) e.otherPurposes = String(input.otherPurposes).slice(0, 4000);
    var audit = this._auditEntry('ebitda-options', null, 'EBITDA presentation options updated' + (input.secProfile !== undefined ? ' (SEC registrant profile ' + (e.secProfile ? 'on' : 'off') + ')' : ''), { ebitda: prev });
    return this._commit([{ store: 'company', value: c }, { store: 'audit', value: audit }], function () { self.company = c; self.audit.push(audit); }).then(function () { return E.settings(self); });
  };
  ['saveEbitdaAdjustment', 'submitEbitdaAdjustment', 'approveEbitdaAdjustment', 'rejectEbitdaAdjustment', 'deleteEbitdaAdjustment', 'saveEbitdaOptions'].forEach(function (name) {
    var fn = Book.prototype[name];
    Book.prototype[name] = function () { var self = this, args = arguments, p = this._queue.then(function () { return fn.apply(self, args); }); this._queue = p.catch(function () {}); return p; };
  });

  /**
   * Review one adjustment against the books now: errors block approval and exclude it from reports;
   * warnings are shown and recorded when approved.
   */
  E.reviewAdjustment = function (book, a) {
    var set = E.settings(book), errors = [], warnings = [], ent = R.entries(book, 'accrual');
    if (a.basis === 'linked') (a.links || []).forEach(function (l) { var p = linkProblem(book, l, set); if (p) errors.push(p); });
    if (a.basis === 'linked') (a.links || []).forEach(function (l) {
      var o = adjList(book).find(function (x) { return x.id !== a.id && active(x) && (x.links || []).some(function (m) { return m.txnId === l.txnId && m.i === l.i; }); });
      if (o) errors.push('A linked line is also part of “' + o.title + '” (double counting).');
    });
    var d = adjDate(book, a);
    // EB-C13: "non-recurring" while similar items occurred within the prior two years or are recorded within the next two
    if (a.recurrence === 'nonrecurring' && d) {
      var lo = U.addMonths(d, -24), hi = U.addMonths(d, 24);
      var similar = adjList(book).filter(function (x) { if (x.id === a.id || !active(x) || x.category !== a.category) return false; var xd = adjDate(book, x); return xd && xd >= lo && xd <= hi; });
      if (similar.length) warnings.push({ code: 'EB-C13', text: 'Called non-recurring, but “' + similar[0].title + '” in the same category is dated ' + U.fmtDate(adjDate(book, similar[0])) + ', within two years (Regulation S-K Item 10(e)(1)(ii)(B)).' });
      if (a.basis === 'linked') {
        var accts = {}; a.links.forEach(function (l) { accts[l.accountId] = 1; });
        var mine = {}; a.links.forEach(function (l) { mine[l.txnId + '#' + l.i] = 1; });
        var prior = Object.keys(accts).some(function (id) { return (ent[id] || []).some(function (e) { return e.t.date >= lo && e.t.date < d && !mine[e.t.id + '#' + e.i]; }); });
        if (prior) warnings.push({ code: 'EB-C13', text: 'Called non-recurring, but the same account had other entries in the two years before.' });
      }
    }
    // EB-C15: adding back a normal, recurring cash operating expense
    if (a.basis === 'linked') {
      var opAccts = {}; a.links.forEach(function (l) { var t = book.accById[l.accountId]; if (t && (t.type === 'expense' || t.type === 'cogs')) opAccts[l.accountId] = 1; });
      Object.keys(opAccts).forEach(function (id) {
        var months = {}; (ent[id] || []).forEach(function (e) { if (e.t.date < d && e.t.date >= U.addMonths(d, -12)) months[e.t.date.slice(0, 7)] = 1; });
        if (Object.keys(months).length >= 9) warnings.push({ code: 'EB-C15', text: book.accountLabel(id) + ' had entries in ' + Object.keys(months).length + ' of the 12 months before; adding back a normal, recurring operating expense can be misleading (SEC C&DI 100.01).' });
      });
    } else warnings.push({ code: 'EB-MANUAL', text: 'The amount is entered by hand and not traced to transactions; keep supporting documents.' });
    if (!book.attachmentsFor(a.id).length) warnings.push({ code: 'EB-DOCS', text: 'No supporting document is attached.' });
    if (a.selfApproved) warnings.push({ code: 'EB-SOD', text: 'Approved by the same person who prepared it.' });
    return { errors: errors, warnings: warnings, date: d };
  };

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

    // ---- Adjusted EBITDA: approved adjustments only (EB-C06); anything with a problem is left out and listed ----
    var included = [], pending = [], letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', inRange = function (vals) { return vals.some(Boolean); };
    adjList(book).filter(function (a) { return !a.deleted && a.status !== 'rejected'; }).forEach(function (a) {
      var vals = adjValues(book, a, cols), rv = E.reviewAdjustment(book, a);
      var row = { id: a.id, title: a.title, category: a.category, categoryLabel: E.CATEGORY[a.category].label, basis: a.basis, status: a.status, values: vals,
        explanation: a.explanation, preparedBy: a.preparedBy, approvedBy: a.approvedBy || '', approvedAt: a.approvedAt || '', approvalNote: a.approvalNote || '',
        recurrence: a.recurrence, cashSettled: a.cashSettled, documents: book.attachmentsFor(a.id).map(function (x) { return { id: x.id, name: x.name }; }),
        links: (a.links || []).map(function (l) { return { txnId: l.txnId, i: l.i, accountId: l.accountId, amount: l.amount }; }), errors: rv.errors, warnings: rv.warnings };
      if (!inRange(vals) && !(a.basis === 'linked' && rv.errors.length)) return;
      if (a.status === 'approved' && !rv.errors.length) included.push(row);
      else { row.reason = a.status !== 'approved' ? E.STATUS_LABEL[a.status] + ' — not approved, not included' : 'Approved, but left out: ' + rv.errors[0]; pending.push(row); }
    });
    included.sort(function (x, y) { return x.title.localeCompare(y.title); }).forEach(function (r, k) { r.note = letters[k % 26] + (k >= 26 ? Math.floor(k / 26) : ''); });
    var adjusted = cols.map(function (c, k) { return ebitda[k] + U.sum(included, function (r) { return r.values[k]; }); });
    var adjustedMargin = cols.map(function (c, k) { return E.margin(adjusted[k], revenue[k]); });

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
    var linked = {}, dbl = false;
    included.forEach(function (r) { r.links.forEach(function (l) { var k = l.txnId + '#' + l.i; if (linked[k] || set.mapping[l.accountId]) dbl = true; linked[k] = 1; }); });
    checks.push({ code: 'EB-C06', ok: included.every(function (r) { return r.status === 'approved'; }), text: 'Only approved adjustments are included in Adjusted EBITDA.' });
    checks.push({ code: 'EB-C08', ok: !dbl, text: 'No transaction line is added back twice (by the mapping and an adjustment, or by two adjustments).' });
    checks.push({ code: 'EB-C02A', ok: cols.every(function (c, k) { return adjusted[k] === ebitda[k] + U.sum(included, function (r) { return r.values[k]; }); }), text: 'EBITDA plus each approved adjustment equals Adjusted EBITDA.' });
    pending.forEach(function (r) { if (r.status === 'approved') warnings.push({ code: 'EB-C08', level: 'warn', text: 'Adjustment “' + r.title + '” is approved but left out: ' + r.errors[0] }); });
    if (pending.some(function (r) { return r.status !== 'approved'; })) warnings.push({ code: 'EB-PENDING', level: 'info', text: pending.filter(function (r) { return r.status !== 'approved'; }).length + ' adjustment(s) in this period are not approved and are not included.' });
    if (set.secProfile && !set.usefulness.trim()) warnings.push({ code: 'EB-C12', level: 'block', text: 'SEC registrant profile: management’s statement of why EBITDA is useful to investors is missing (Regulation S-K Item 10(e)(1)(i)(C)).' });
    var titleOk = lines.every(function (l) { return !!E.ROLE[l.role]; });
    checks.push({ code: 'EB-C03', ok: titleOk, text: 'EBITDA adds back only interest, income taxes, depreciation and amortization.' });

    return {
      title: 'EBITDA', subtitle: 'Non-GAAP measure — reconciled from net income', basis: basis, gaapBasis: basis === 'accrual',
      netIncomeLabel: basis === 'cash' ? 'Net income (cash basis, not US GAAP)' : 'Net income (accrual basis)',
      from: opts.from, to: opts.to, columns: cols, netIncome: pl.netIncome.slice(), lines: lines, ebitda: ebitda, revenue: revenue, margin: margin,
      adjustments: included, pending: pending, adjustedEbitda: adjusted, adjustedMargin: adjustedMargin, secProfile: set.secProfile, usefulness: set.usefulness, otherPurposes: set.otherPurposes,
      mappingVersion: set.version, interestIncome: set.interestIncome, warnings: warnings, checks: checks,
      ok: checks.every(function (c) { return c.ok; }) && !warnings.some(function (w) { return w.level === 'block'; }),
      limitations: [
        'EBITDA is not a measure defined by US GAAP and is not a substitute for net income or cash flow from operations.',
        'It leaves out capital spending, working capital changes, debt service and taxes paid.',
        'Book EBITDA is not adjusted taxable income under IRC section 163(j).',
        'Adjusted EBITDA reflects management’s judgment about which items to adjust; each adjustment is listed with its explanation and approval.'
      ]
    };
  };
  /* ====================== Comparisons: YoY, TTM, bridge, budget vs actual, by class ======================
   * All built on E.compute or on the same identity: EBITDA = Σ over accounts kept inside EBITDA of (−raw amount),
   * because net income = Σ(−raw) over all P&L accounts and the add-backs cancel exactly the mapped accounts.
   */
  /** Shift a date range by n months, keeping month ends at month ends. */
  E.shift = function (from, to, n) {
    var t = U.addMonths(to, n);
    if (to === U.monthEnd(to)) t = U.monthEnd(t);
    return { from: U.addMonths(from, n), to: t };
  };
  E.change = function (cur, prior) {
    return { amount: cur - prior, pct: prior === 0 || (prior < 0) !== (cur < 0) && cur !== 0 ? null : Math.round((cur - prior) / Math.abs(prior) * 10000) / 100 };
  };
  /** Accounts whose activity stays inside EBITDA (i.e. not added back). */
  E.insideAccounts = function (book) {
    var set = E.settings(book);
    return book.accounts.filter(function (a) { var r = set.mapping[a.id]; return S.isPL(a.type) && (!r || (r === 'interestIncome' && set.interestIncome === 'ignore')); });
  };

  /** Year-over-year: the period and the same period a year earlier. */
  E.yoy = function (book, opts) {
    var p = E.shift(opts.from, opts.to, -12);
    var cur = E.compute(book, { from: opts.from, to: opts.to, basis: opts.basis }), pri = E.compute(book, { from: p.from, to: p.to, basis: opts.basis });
    var row = function (label, c, q, kind) { return { label: label, kind: kind || 'amount', current: c, prior: q, change: kind === 'pct' ? { amount: c === null || q === null ? null : Math.round((c - q) * 100) / 100, pct: null } : E.change(c, q) }; };
    var rows = [row(cur.netIncomeLabel, cur.netIncome[0], pri.netIncome[0])];
    cur.lines.forEach(function (l, k) { rows.push(row(l.label, l.values[0], pri.lines[k].values[0])); });
    rows.push(row('EBITDA', cur.ebitda[0], pri.ebitda[0], 'total'));
    var adjCur = cur.adjustedEbitda[0] - cur.ebitda[0], adjPri = pri.adjustedEbitda[0] - pri.ebitda[0];
    rows.push(row('Approved adjustments', adjCur, adjPri));
    rows.push(row('Adjusted EBITDA', cur.adjustedEbitda[0], pri.adjustedEbitda[0], 'total'));
    rows.push(row('Total revenue', cur.revenue[0], pri.revenue[0]));
    rows.push(row('EBITDA margin %', cur.margin[0], pri.margin[0], 'pct'));
    rows.push(row('Adjusted EBITDA margin %', cur.adjustedMargin[0], pri.adjustedMargin[0], 'pct'));
    return { title: 'EBITDA — Year over Year', current: { from: opts.from, to: opts.to }, prior: p, rows: rows, cur: cur, pri: pri,
      warnings: cur.warnings.concat(pri.warnings.filter(function (w) { return w.code !== 'EB-C22'; })), checks: cur.checks.concat(pri.checks), ok: cur.ok && pri.ok };
  };

  /** Trailing twelve months ending with the month of asOf, the prior TTM and a 12-point TTM trend. */
  E.ttm = function (book, opts) {
    var end = U.monthEnd(opts.asOf), from = U.monthStart(U.addMonths(end, -11));
    var first = book.posted().reduce(function (m, t) { return !m || t.date < m ? t.date : m; }, '');
    var cur = E.compute(book, { from: from, to: end, basis: opts.basis });
    var p = E.shift(from, end, -12), pri = E.compute(book, { from: p.from, to: p.to, basis: opts.basis });
    var trend = [];
    for (var k = 11; k >= 0; k--) {
      var e = U.monthEnd(U.addMonths(end, -k)), s = U.monthStart(U.addMonths(e, -11)), r = E.compute(book, { from: s, to: e, basis: opts.basis });
      trend.push({ month: e.slice(0, 7), from: s, to: e, ebitda: r.ebitda[0], adjustedEbitda: r.adjustedEbitda[0], partial: !first || first > s });
    }
    var partial = !first || first > from;
    var w = cur.warnings.slice();
    if (partial) w.push({ code: 'EB-TTM', level: 'warn', text: 'Partial TTM: the books start ' + (first ? U.fmtDate(first) : '(no transactions)') + ', after the start of the twelve months (' + U.fmtDate(from) + ').' });
    return { title: 'EBITDA — Trailing Twelve Months', from: from, to: end, partial: partial, current: cur, prior: pri, priorRange: p,
      change: E.change(cur.ebitda[0], pri.ebitda[0]), adjustedChange: E.change(cur.adjustedEbitda[0], pri.adjustedEbitda[0]), trend: trend, warnings: w, checks: cur.checks, ok: cur.ok };
  };

  /**
   * Bridge (waterfall) from the comparison period's EBITDA to this period's.
   * opts: { from, to, basis, compare: 'py' (same period last year, default) | 'pp' (previous period of equal months), maxSteps (default 8) }
   * Steps: revenue, cost of goods sold, the largest operating-expense movements by account, other operating expenses,
   * other income and expense kept inside EBITDA. Positive step = raises EBITDA.
   */
  E.bridge = function (book, opts) {
    var basis = R.basis(book, opts), ent = R.entries(book, basis);
    var months = (+opts.to.slice(0, 4) - +opts.from.slice(0, 4)) * 12 + (+opts.to.slice(5, 7) - +opts.from.slice(5, 7)) + 1;
    var p = opts.compare === 'pp' ? E.shift(opts.from, opts.to, -months) : E.shift(opts.from, opts.to, -12);
    var cur = E.compute(book, { from: opts.from, to: opts.to, basis: basis }), pri = E.compute(book, { from: p.from, to: p.to, basis: basis });
    var groups = { income: 0, cogs: 0, oi: 0, oe: 0 }, opex = [];
    E.insideAccounts(book).forEach(function (a) {
      var d = -(R.rawSum(ent[a.id], opts.from, opts.to) - R.rawSum(ent[a.id], p.from, p.to));
      if (!d) return;
      if (a.type === 'expense') opex.push({ accountId: a.id, label: book.accountLabel(a.id), amount: d });
      else if (a.type === 'income') groups.income += d; else if (a.type === 'cogs') groups.cogs += d; else if (a.type === 'oi') groups.oi += d; else groups.oe += d;
    });
    opex.sort(function (x, y) { return Math.abs(y.amount) - Math.abs(x.amount) || x.label.localeCompare(y.label); });
    var max = opts.maxSteps || 8, top = opex.slice(0, max), rest = U.sum(opex.slice(max), function (x) { return x.amount; });
    var steps = [];
    if (groups.income) steps.push({ key: 'revenue', label: 'Revenue', amount: groups.income });
    if (groups.cogs) steps.push({ key: 'cogs', label: 'Cost of goods sold', amount: groups.cogs });
    top.forEach(function (x) { steps.push({ key: 'acct', label: x.label, accountId: x.accountId, amount: x.amount }); });
    if (rest) steps.push({ key: 'opexOther', label: 'Other operating expenses', amount: rest, accountIds: opex.slice(max).map(function (x) { return x.accountId; }) });
    if (groups.oi || groups.oe) steps.push({ key: 'other', label: 'Other income and expense (inside EBITDA)', amount: groups.oi + groups.oe });
    var run = pri.ebitda[0];
    steps.forEach(function (s) { s.start = run; run += s.amount; s.end = run; });
    var ok = run === cur.ebitda[0];
    return { title: 'EBITDA Bridge', current: { from: opts.from, to: opts.to }, prior: p, compare: opts.compare === 'pp' ? 'pp' : 'py', basis: basis,
      start: pri.ebitda[0], end: cur.ebitda[0], steps: steps,
      checks: cur.checks.concat([{ code: 'EB-BRIDGE', ok: ok, text: 'Prior EBITDA plus every bridge step equals this period’s EBITDA.' }]),
      warnings: cur.warnings, ok: cur.ok && ok,
      reconciliation: cur };
  };

  /** Budget vs actual. Budgeted EBITDA = budgeted net income + budgeted amounts on mapped accounts (same roles and signs). */
  E.budgetVsActual = function (book, opts) {
    var budget = (book.budgets || []).find(function (b) { return b.id === opts.budgetId && !b.deleted; }) || (book.activeBudgets ? book.activeBudgets()[0] : null);
    var act = E.compute(book, { from: opts.from, to: opts.to, columns: opts.columns, basis: opts.basis }), set = E.settings(book);
    var warnings = act.warnings.slice();
    if (!budget) return { title: 'EBITDA — Budget vs. Actual', none: true, actual: act, warnings: warnings.concat([{ code: 'EB-BUDGET', level: 'block', text: 'There is no budget. Create one under Budgets first.' }]), checks: act.checks, ok: false };
    var cols = act.columns.map(function (c) {
      var m = R.budgetMap(book, budget, c.from, c.to).values, ni = 0, rev = 0, roles = {};
      Object.keys(m).forEach(function (id) {
        var a = book.accById[id]; if (!a || !S.isPL(a.type)) return;
        var side = sideOf(a.type), v = m[id];
        ni += side === 'income' ? v : -v;
        if (a.type === 'income') rev += v;
        var r = set.mapping[id]; if (r) roles[r] = (roles[r] || 0) + v;
      });
      var lines = E.ROLES.map(function (r) { return r.id === 'interestIncome' && set.interestIncome === 'ignore' ? 0 : r.sign * (roles[r.id] || 0); });
      var e = ni + U.sum(lines, function (v) { return v; });
      return { netIncome: ni, lines: lines, ebitda: e, revenue: rev, margin: E.margin(e, rev) };
    });
    E.ROLES.forEach(function (r, k) {
      var hasActual = act.lines[k].values.some(Boolean), hasBudget = cols.some(function (c) { return c.lines[k]; });
      if (hasActual && !hasBudget) warnings.push({ code: 'EB-BUDGET', level: 'warn', text: 'The budget has nothing for ' + r.label.toLowerCase() + ', so budgeted EBITDA treats it as zero.' });
    });
    if (budget.classId) warnings.push({ code: 'EB-BUDGET', level: 'info', text: 'This budget is for one class, but actuals here are for the whole company.' });
    var rows = [
      { label: act.netIncomeLabel, actual: act.netIncome, budget: cols.map(function (c) { return c.netIncome; }) }
    ];
    act.lines.forEach(function (l, k) { rows.push({ label: l.label, actual: l.values, budget: cols.map(function (c) { return c.lines[k]; }) }); });
    rows.push({ label: 'EBITDA', total: true, actual: act.ebitda, budget: cols.map(function (c) { return c.ebitda; }) });
    rows.push({ label: 'Total revenue', actual: act.revenue, budget: cols.map(function (c) { return c.revenue; }) });
    rows.forEach(function (r) {
      r.over = r.actual.map(function (v, k) { return v - r.budget[k]; });
      r.pctOfBudget = r.actual.map(function (v, k) { return r.budget[k] > 0 ? Math.round(v / r.budget[k] * 10000) / 100 : null; });
    });
    var budOk = cols.every(function (c) { return c.ebitda === c.netIncome + U.sum(c.lines, function (v) { return v; }); });
    return { title: 'EBITDA — Budget vs. Actual', budgetId: budget.id, budgetName: budget.name, columns: act.columns, rows: rows, actual: act, budget: cols,
      margin: { actual: act.margin, budget: cols.map(function (c) { return c.margin; }) }, warnings: warnings,
      checks: act.checks.concat([{ code: 'EB-BUDGET-TIE', ok: budOk, text: 'Budgeted net income plus budgeted add-backs equals budgeted EBITDA.' }]), ok: act.ok && budOk };
  };

  /** EBITDA by class (department, location or job): one column per class used, plus Unallocated and Total (ties to E.compute). */
  E.byClass = function (book, opts) {
    var basis = R.basis(book, opts), ent = R.entries(book, basis), set = E.settings(book), tot = E.compute(book, { from: opts.from, to: opts.to, basis: basis });
    var keys = {}, acc = function () { return { ni: 0, rev: 0, roles: {} }; }, by = {};
    book.accounts.forEach(function (a) {
      if (!S.isPL(a.type)) return;
      (ent[a.id] || []).forEach(function (e) {
        if (e.t.date < opts.from || e.t.date > opts.to) return;
        var k = e.s.classId && book.classById[e.s.classId] ? e.s.classId : '';
        var b = by[k] = by[k] || acc(); keys[k] = 1;
        b.ni -= e.s.amount;
        if (a.type === 'income') b.rev -= e.s.amount;
        var r = set.mapping[a.id]; if (r) b.roles[r] = (b.roles[r] || 0) + (E.ROLE[r].side === 'income' ? -e.s.amount : e.s.amount);
      });
    });
    var ids = Object.keys(keys).filter(Boolean).sort(function (x, y) { return book.classFullName(x).localeCompare(book.classFullName(y)); });
    if (keys['']) ids.push('');
    var col = function (k) {
      var b = by[k] || acc();
      var lines = E.ROLES.map(function (r) { return r.id === 'interestIncome' && set.interestIncome === 'ignore' ? 0 : r.sign * (b.roles[r.id] || 0); });
      var e = b.ni + U.sum(lines, function (v) { return v; });
      return { classId: k, label: k ? book.classFullName(k) : 'Unallocated', netIncome: b.ni, lines: lines, ebitda: e, revenue: b.rev, margin: E.margin(e, b.rev) };
    };
    var cols = ids.map(col);
    var sum = function (f) { return U.sum(cols, f); };
    var total = { classId: null, label: 'Total', netIncome: sum(function (c) { return c.netIncome; }), lines: E.ROLES.map(function (r, k) { return sum(function (c) { return c.lines[k]; }); }), ebitda: sum(function (c) { return c.ebitda; }), revenue: sum(function (c) { return c.revenue; }) };
    total.margin = E.margin(total.ebitda, total.revenue);
    var tieOk = total.ebitda === tot.ebitda[0] && total.netIncome === tot.netIncome[0];
    var warnings = tot.warnings.slice();
    if (!book.company.useClasses) warnings.push({ code: 'EB-CLASS', level: 'info', text: 'Class tracking is off in Settings > Features, so everything is Unallocated.' });
    if (keys['']) warnings.push({ code: 'EB-CLASS', level: 'info', text: 'Lines without a class (often interest and income taxes) are shown as Unallocated.' });
    return { title: 'EBITDA by Class', from: opts.from, to: opts.to, basis: basis, columns: cols, total: total, roles: E.ROLES.map(function (r) { return r.short; }),
      checks: tot.checks.concat([{ code: 'EB-CLASS-TIE', ok: tieOk, text: 'The class columns add up to the company’s net income and EBITDA.' }]), warnings: warnings, ok: tot.ok && tieOk };
  };

  /* ====================== Forecast and pro forma scenarios ======================
   * company.ebitda.scenarios[] — illustrative schedules, never journal entries, never inside a pro forma income statement (EB-C18).
   * Forecast: { kind 'forecast', name, asOf (TTM base ends this month), drivers { revenuePct, cogsPct, opexPct, otherPct } (% change vs TTM),
   *   below { interestExpense, interestIncome, incomeTax, depreciation, amortization } (cents; forecast add-backs) or omittedReason (EB-C17),
   *   assumptions [text] (EB-C19), preparedBy }
   * Pro forma: { kind 'proforma', name, from, to (historical base period), items [{ label, amount (cents), assumption }], assumptions [text], preparedBy }
   */
  E.SCENARIO_LABEL = {
    forecast: 'Forecast — a non-GAAP, forward-looking estimate based on the assumptions listed. Not examined, reviewed or compiled by a CPA. Actual results will differ.',
    proforma: 'Pro forma — illustrative only, based on the assumptions listed. Not pro forma financial information under Regulation S-X Article 11. Not examined, reviewed or compiled by a CPA.'
  };
  function scnList(book) { return ((book.company.ebitda || {}).scenarios || []); }
  E.scenarios = function (book) { return scnList(book).filter(function (x) { return !x.deleted; }).map(U.clone); };
  var BELOW = ['interestExpense', 'interestIncome', 'incomeTax', 'depreciation', 'amortization'];

  E.cleanScenario = function (book, input, prior) {
    var err = function (m, f) { return OB.LedgerError(m, f); };
    var s = prior ? U.clone(prior) : { id: U.uid('ebs'), version: 0, createdAt: new Date().toISOString() };
    if (input.kind !== 'forecast' && input.kind !== 'proforma') throw err('Choose forecast or pro forma.', 'kind');
    var name = String(input.name || '').trim(); if (!name) throw err('Name the scenario.', 'name'); if (name.length > 120) throw err('Keep the name to 120 characters or fewer.', 'name');
    var by = String(input.preparedBy || '').trim(); if (!by) throw err('Enter the name of the person preparing this scenario.', 'preparedBy');
    var asm = (input.assumptions || []).map(function (x) { return String(x || '').trim(); }).filter(Boolean);
    if (!asm.length) throw err('List at least one assumption. Every forecast and pro forma figure must disclose its assumptions.', 'assumptions');
    s.kind = input.kind; s.name = name; s.preparedBy = by.slice(0, 100); s.assumptions = asm.map(function (x) { return x.slice(0, 1000); }).slice(0, 50);
    if (s.kind === 'forecast') {
      if (!U.isDate(input.asOf || '')) throw err('Choose the month the trailing-twelve-month base ends.', 'asOf');
      s.asOf = U.monthEnd(input.asOf);
      var d = input.drivers || {}; s.drivers = {};
      ['revenuePct', 'cogsPct', 'opexPct', 'otherPct'].forEach(function (k) {
        var v = d[k] === undefined || d[k] === '' ? 0 : +d[k];
        if (!isFinite(v) || v < -100 || v > 1000) throw err('Percent changes must be between −100 and 1000.', 'drivers.' + k);
        s.drivers[k] = Math.round(v * 100) / 100;
      });
      var below = input.below || null;
      if (below) {
        s.below = {};
        BELOW.forEach(function (k) { var v = below[k]; v = v === undefined || v === '' ? 0 : typeof v === 'number' ? v : U.toCents(v); if (!Number.isInteger(v) || v < 0) throw err('Forecast interest, taxes, depreciation and amortization are amounts of zero or more.', 'below.' + k); s.below[k] = v; });
        delete s.omittedReason;
      } else {
        var why = String(input.omittedReason || '').trim();
        if (!why) throw err('Enter forecast interest, taxes, depreciation and amortization to reconcile to forecast net income, or explain why that is not possible without unreasonable effort.', 'below');
        s.omittedReason = why.slice(0, 1000); delete s.below;
      }
      delete s.items; delete s.from; delete s.to;
    } else {
      if (!U.isDate(input.from || '') || !U.isDate(input.to || '') || input.from > input.to) throw err('Choose the historical period the pro forma starts from.', 'from');
      s.from = input.from; s.to = input.to;
      var items = (input.items || []).map(function (it) {
        var label = String(it.label || '').trim(), as = String(it.assumption || '').trim();
        var v = typeof it.amount === 'number' ? it.amount : U.toCents(it.amount);
        if (!label) throw err('Each pro forma item needs a description.', 'items');
        if (!Number.isInteger(v) || !v) throw err('Each pro forma item needs an amount (not zero).', 'items');
        if (!as) throw err('Each pro forma item needs its assumption (for example, how the acquired business’s EBITDA was measured).', 'items');
        return { label: label.slice(0, 200), amount: v, assumption: as.slice(0, 1000) };
      });
      if (!items.length) throw err('Add at least one pro forma item.', 'items');
      s.items = items; delete s.drivers; delete s.below; delete s.omittedReason; delete s.asOf;
    }
    return s;
  };
  Book.prototype.saveEbitdaScenario = function (input) {
    var self = this, prior = null, next;
    try {
      if (input.id) { prior = scnList(this).find(function (x) { return x.id === input.id && !x.deleted; }); if (!prior) throw OB.LedgerError('That scenario no longer exists.'); }
      next = E.cleanScenario(this, input, prior);
    } catch (e) { return Promise.reject(e); }
    next.version = (prior ? prior.version : 0) + 1; next.updatedAt = new Date().toISOString();
    var c = U.clone(this.company), e = c.ebitda = c.ebitda || {}, list = e.scenarios = (e.scenarios || []).slice(), k = list.findIndex(function (x) { return x.id === next.id; });
    if (k >= 0) list[k] = next; else list.push(next);
    var audit = this._auditEntry(prior ? 'ebitda-scenario-edit' : 'ebitda-scenario-create', null, (prior ? 'Edited' : 'Created') + ' EBITDA ' + (next.kind === 'forecast' ? 'forecast' : 'pro forma') + ' “' + next.name + '”', prior ? { ebitdaScenario: U.clone(prior) } : null);
    return this._commit([{ store: 'company', value: c }, { store: 'audit', value: audit }], function () { self.company = c; self.audit.push(audit); }).then(function () { return U.clone(next); });
  };
  Book.prototype.deleteEbitdaScenario = function (id) {
    var self = this, prior = scnList(this).find(function (x) { return x.id === id && !x.deleted; });
    if (!prior) return Promise.reject(OB.LedgerError('That scenario no longer exists.'));
    var next = U.clone(prior); next.deleted = new Date().toISOString(); next.version++;
    var c = U.clone(this.company); c.ebitda.scenarios = c.ebitda.scenarios.map(function (x) { return x.id === id ? next : x; });
    var audit = this._auditEntry('ebitda-scenario-delete', null, 'Deleted EBITDA scenario “' + prior.name + '”', { ebitdaScenario: U.clone(prior) });
    return this._commit([{ store: 'company', value: c }, { store: 'audit', value: audit }], function () { self.company = c; self.audit.push(audit); });
  };
  ['saveEbitdaScenario', 'deleteEbitdaScenario'].forEach(function (name) {
    var fn = Book.prototype[name];
    Book.prototype[name] = function () { var self = this, args = arguments, p = this._queue.then(function () { return fn.apply(self, args); }); this._queue = p.catch(function () {}); return p; };
  });

  /** Compute a saved (or draft) scenario. */
  E.scenario = function (book, s, opts) {
    if (typeof s === 'string') s = scnList(book).find(function (x) { return x.id === s && !x.deleted; });
    if (!s) throw OB.LedgerError('That scenario no longer exists.');
    var basis = R.basis(book, opts || {}), warnings = [], checks = [];
    if (s.kind === 'proforma') {
      var hist = E.compute(book, { from: s.from, to: s.to, basis: basis });
      var total = hist.ebitda[0] + U.sum(s.items, function (x) { return x.amount; });
      checks.push({ code: 'EB-C19', ok: s.assumptions.length > 0 && s.items.every(function (x) { return !!x.assumption; }), text: 'Every pro forma item and the scenario disclose their assumptions.' });
      checks.push({ code: 'EB-PF-TIE', ok: total === hist.ebitda[0] + U.sum(s.items, function (x) { return x.amount; }), text: 'Historical EBITDA plus pro forma items equals pro forma EBITDA.' });
      return { title: 'Pro Forma EBITDA — ' + s.name, kind: 'proforma', label: E.SCENARIO_LABEL.proforma, scenario: U.clone(s), historical: hist,
        rows: [{ label: 'EBITDA (historical, ' + U.fmtDate(s.from) + ' – ' + U.fmtDate(s.to) + ')', amount: hist.ebitda[0] }].concat(s.items.map(function (x, k) { return { label: x.label, amount: x.amount, note: k + 1, assumption: x.assumption }; })),
        proFormaEbitda: total, assumptions: s.assumptions.slice(), warnings: hist.warnings, checks: hist.checks.concat(checks), ok: hist.ok && checks.every(function (c) { return c.ok; }) };
    }
    // forecast: base = trailing twelve months ending s.asOf
    var t = E.ttm(book, { asOf: s.asOf, basis: basis }), ent = R.entries(book, basis), g = { income: 0, cogs: 0, expense: 0, other: 0 };
    E.insideAccounts(book).forEach(function (a) {
      var v = -R.rawSum(ent[a.id], t.from, t.to); if (!v) return;
      if (a.type === 'income') g.income += v; else if (a.type === 'cogs') g.cogs -= v; else if (a.type === 'expense') g.expense -= v; else g.other += v;
    }); // costs are shown as positive amounts (sign −1 in the EBITDA sum)
    var pct = function (v, p) { return Math.round(v * (1 + p / 100)); };
    var d = s.drivers || {};
    var rows = [
      { key: 'revenue', label: 'Revenue', sign: 1, base: g.income, forecast: pct(g.income, d.revenuePct || 0), driver: d.revenuePct || 0 },
      { key: 'cogs', label: 'Less: Cost of goods sold', sign: -1, base: g.cogs, forecast: pct(g.cogs, d.cogsPct || 0), driver: d.cogsPct || 0 },
      { key: 'opex', label: 'Less: Operating expenses', sign: -1, base: g.expense, forecast: pct(g.expense, d.opexPct || 0), driver: d.opexPct || 0 },
      { key: 'other', label: 'Other income and expense inside EBITDA (net)', sign: 1, base: g.other, forecast: pct(g.other, d.otherPct || 0), driver: d.otherPct || 0 }
    ];
    var baseE = U.sum(rows, function (r) { return r.sign * r.base; }), fE = U.sum(rows, function (r) { return r.sign * r.forecast; });
    checks.push({ code: 'EB-FC-BASE', ok: baseE === t.current.ebitda[0], text: 'The forecast base equals trailing-twelve-month EBITDA.' });
    var recon = null;
    if (s.below) {
      var bl = s.below, ii = t.current.interestIncome === 'ignore' ? 0 : bl.interestIncome;
      var ni = fE - bl.interestExpense + ii - bl.incomeTax - bl.depreciation - bl.amortization;
      recon = { netIncome: ni, lines: [
        { label: 'Add: Interest expense', amount: bl.interestExpense }, { label: 'Less: Interest income', amount: -ii }, { label: 'Add: Income tax expense', amount: bl.incomeTax },
        { label: 'Add: Depreciation', amount: bl.depreciation }, { label: 'Add: Amortization', amount: bl.amortization }], ebitda: fE };
      checks.push({ code: 'EB-C17', ok: ni + U.sum(recon.lines, function (l) { return l.amount; }) === fE, text: 'Forecast net income reconciles to forecast EBITDA.' });
    } else {
      checks.push({ code: 'EB-C17', ok: !!s.omittedReason, text: 'The forecast reconciliation is omitted and the reason is disclosed.' });
      warnings.push({ code: 'EB-C17', level: 'info', text: 'Reconciliation to forecast net income omitted: ' + s.omittedReason });
    }
    checks.push({ code: 'EB-C19', ok: s.assumptions.length > 0, text: 'The forecast discloses its assumptions.' });
    if (t.partial) warnings.push({ code: 'EB-TTM', level: 'warn', text: 'The forecast base is a partial TTM, so it understates a full year.' });
    var asm = s.assumptions.slice();
    ['revenuePct', 'cogsPct', 'opexPct', 'otherPct'].forEach(function (k, i) { if (d[k]) asm.push(rows[i].label.replace(/^Less: /, '') + ' change of ' + d[k] + '% against the twelve months ended ' + U.fmtDate(t.to) + '.'); });
    var period = { from: U.addDays(t.to, 1), to: U.monthEnd(U.addMonths(U.addDays(t.to, 1), 11)) };
    return { title: 'EBITDA Forecast — ' + s.name, kind: 'forecast', label: E.SCENARIO_LABEL.forecast, scenario: U.clone(s), base: { from: t.from, to: t.to, ebitda: baseE, partial: t.partial },
      period: period, rows: rows, forecastEbitda: fE, forecastMargin: E.margin(fE, rows[0].forecast), reconciliation: recon, omittedReason: s.omittedReason || '',
      assumptions: asm, warnings: t.warnings.filter(function (w) { return w.code !== 'EB-C22' && w.code !== 'EB-TTM'; }).concat(warnings), checks: t.checks.concat(checks),
      ok: t.ok && checks.every(function (c) { return c.ok; }) };
  };

})(typeof window !== 'undefined' ? window : globalThis);
