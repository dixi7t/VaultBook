/* VaultBook — right-click menu on any transaction (1.75).
 * Right-click a transaction row (lists, registers, reports, linked transactions) or the open transaction form, or
 * press Shift+F10 / the context-menu key on a focused row, and a menu lists what can be done with that entry.
 * Every item runs an action that already exists elsewhere in the app (the form's More menu and toolbar, Print / PDF,
 * Receive payments, Pay bills, bulk Delete with its review and Undo). Nothing here posts on its own.
 * The browser's own menu is left alone in text fields, over selected text, and with Ctrl / Shift held while clicking. */
(function () {
  'use strict';
  const OB = window.OB, UI = OB.ui, U = OB.util, S = OB.schema;
  const esc = U.esc;
  const PRINTS = { invoice: 1, salesReceipt: 1, creditMemo: 1, estimate: 1 };
  const CHECKS = { check: 1, billPayment: 1, expense: 1 };

  const isField = (el) => !!(el && el.closest && el.closest('input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]), textarea, select, [contenteditable=""], [contenteditable=true], .combo'));
  const idFromHref = (h) => { const m = /^#\/txn\/([^?/]+)/.exec(h || ''); return m && m[1] !== 'new' ? decodeURIComponent(m[1]) : ''; };

  /** The transaction an element belongs to: a row that opens one, a link to one, or the form that is open. */
  function txnAt(el) {
    const b = UI.book;
    if (!b || !el || !el.closest) return null;
    if (el.closest('.modal, .drawer, .ctx-menu, .nav, .mbar, .cmdbar, .window-tabs, .window-taskbar, .tbar')) return null;
    let id = '';
    const row = el.closest('[data-href^="#/txn/"]');
    if (row) id = idFromHref(row.dataset.href);
    if (!id) { const r = el.closest('[data-tx]'); if (r) id = r.dataset.tx; }
    if (!id) { const a = el.closest('a[href^="#/txn/"]'); if (a) id = idFromHref(a.getAttribute('href')); }
    if (!id) {
      const tr = el.closest('tr');
      if (tr) { const ids = [...new Set([...tr.querySelectorAll('a[href^="#/txn/"]')].map((a) => idFromHref(a.getAttribute('href'))).filter(Boolean))]; if (ids.length === 1) id = ids[0]; }
    }
    if (id && b.txById[id]) return { t: b.txById[id], onForm: false, tr: el.closest('tr') };
    // the open form (not its fields), when nothing more specific was hit
    const r = UI.current || {};
    if (r.name === 'txn' && r.id && r.id !== 'new' && b.txById[r.id] && el.closest('#main')) return { t: b.txById[r.id], onForm: true };
    return null;
  }

  /** Items for one transaction: [label, fn, cls?] with null for a divider. Conditions mirror the form's own buttons. */
  function itemsFor(t, onForm, tr) {
    const b = UI.book, A = UI.txnActions || {}, def = S.TXN_TYPES[t.type] || {}, label = UI.typeLabel(t.type), word = label.toLowerCase();
    const posted = t.status === 'posted', isVoid = t.status === 'void';
    const cd = b.company.closingDate, closed = !!(cd && t.date <= cd);
    const reconciled = (t.splits || []).some((s) => s.cleared === 'R');
    const locked = isVoid || reconciled;
    const open = posted && !def.nonPosting ? b.openBalance(t) : 0;
    const go = (h) => () => UI.go(h);
    const items = [];
    if (!onForm) items.push(['Open ' + word, go('#/txn/' + t.id), 'b']);
    // documents
    if (PRINTS[t.type] && (posted || (def.nonPosting && !isVoid))) {
      items.push(['Print ' + word + '…', () => { UI._autoPrint = t.id; UI.go('#/print/' + t.id); }]);
      items.push(['Download PDF', () => { UI._autoPdf = t.id; UI.go('#/print/' + t.id); }]);
      if (t.type !== 'creditMemo') items.push(['Email ' + word + '…', () => emailDoc(t)]);
    }
    if (CHECKS[t.type] && posted && b.accById[t.accountId] && b.accById[t.accountId].type === 'bank') items.push(['Print check', go('#/printchecks?ids=' + encodeURIComponent(t.id))]);
    // next steps for this type
    const next = [];
    if (t.type === 'invoice' && posted && open > 0) next.push(['Receive payment', go('#/txn/new?type=payment&contact=' + encodeURIComponent(t.contactId || ''))]);
    if (t.type === 'invoice' && posted && open > 0 && !locked && UI.writeOff) next.push(['Write off as bad debt…', () => UI.writeOff(t)]);
    if (t.type === 'bill' && posted && open > 0) next.push(['Pay bill', go('#/txn/new?type=billPayment&contact=' + encodeURIComponent(t.contactId || ''))]);
    if (def.nonPosting && def.convertsTo && t.status === 'open' && A.convert) next.push([(def.convertsTo === 'bill' ? 'Convert to bill' : 'Convert to invoice') + '…', () => A.convert(t)]);
    if (def.nonPosting && (t.status === 'open' || t.status === 'closed')) next.push([t.status === 'open' ? 'Mark closed' : 'Reopen', () => b.setDocStatus(t.id, t.status === 'open' ? 'closed' : 'open').then(() => { UI.toast(label + (t.status === 'closed' ? ' closed.' : ' reopened.')); UI.render(); }, UI.error)]);
    if (t.type === 'journal' && posted && !t.reversalOf && !(t.reversedBy && b.txById[t.reversedBy] && b.txById[t.reversedBy].status === 'posted') && A.reverse) next.push(['Reverse entry…', () => A.reverse(t)]);
    if (t.type === 'payment' && posted && !b.transactions.some((x) => x.status === 'posted' && x.bounceOf === t.id) && A.bounce) next.push(['Record bounced payment…', () => A.bounce(t)]);
    if (next.length) items.push(null, ...next);
    // the More menu
    const more = [];
    if (posted || isVoid) more.push(['Duplicate', go('#/txn/new?type=' + t.type + '&copy=' + encodeURIComponent(t.id))]);
    if (posted && (!def.applies || t.type === 'invoice') && A.recurring) more.push(['Make recurring…', () => A.recurring(t)]);
    // 1.78.1: move this line to another account, class or name (the Reclassify review, with Undo in its History)
    const rc = UI.reclassPick && UI.reclassPick.rowFor(t, onForm ? null : tr);
    if (rc) more.push(['Reclassify…', () => UI.reclassPick.one(rc, (UI.current && UI.current.name) === 'txn' ? 'Right-click on ' + label + (t.number ? ' ' + t.number : '') : 'Right-click in ' + ((document.querySelector('#main h1') || {}).textContent || 'a list'))]);
    if (more.length) items.push(null, ...more);
    items.push(null);
    if (t.type !== 'journal' && A.journal) items.push(['Transaction journal (debits and credits)', () => A.journal(t)]);
    if (A.history) items.push(['Audit history', () => A.history(t)]);
    // Delete (bulk rules: review, skips, Undo) and Void (one transaction, reason, void as of)
    const voidedBy = t.voidedBy && b.txById[t.voidedBy] && b.txById[t.voidedBy].status === 'posted';
    if (posted && !b.voidedAsOf(t)) {
      const why = closed ? 'In a closed period' : reconciled ? 'Reconciled' : '';
      items.push(null);
      if (UI.bulk) items.push(['Delete ' + word + '…', () => UI.bulk.review([t.id]), 'danger', why ? why + ': the review shows why it is protected' : '']);
      if (!voidedBy && (!locked || !(t.applications || []).length) && A.void) items.push(['Void…', () => A.void(t), 'danger']);
    }
    return items.filter((x, i, a) => x || (i > 0 && a[i - 1] && i < a.length - 1));
  }

  /** Items for several selected rows (Explorer-style selection, 1.79): the actions that work on many at once. */
  function itemsForMany(sel, t) {
    const RS = UI.rowSel, n = sel.length, txns = [...new Set(sel.map((r) => r.txnId))];
    const items = [['Open ' + UI.typeLabel(t.type).toLowerCase() + (t.number ? ' ' + t.number : ''), () => UI.go('#/txn/' + t.id), 'b']];
    if (UI.reclassPick && UI.reclassPick.many) items.push(null, ['Reclassify ' + n + ' selected line' + (n === 1 ? '' : 's') + '…', () => RS.reclassify(sel)]);
    if (UI.bulk) items.push(null, ['Delete ' + txns.length + ' selected transaction' + (txns.length === 1 ? '' : 's') + '…', () => RS.del(sel), 'danger']);
    items.push(null, ['Clear selection', () => RS.clear()]);
    return items;
  }

  /** Email: the customer's address, a short message and the PDF to attach (a browser cannot attach it by itself). */
  function emailDoc(t) {
    const b = UI.book, c = b.contactById[t.contactId], label = UI.typeLabel(t.type), word = label.toLowerCase();
    const open = t.status === 'posted' && t.type === 'invoice' ? b.openBalance(t) : 0;
    const text = `Hello${c ? ' ' + c.name : ''},\n\nPlease find attached ${word} ${t.number || ''} dated ${U.fmtDate(t.date)} for ${U.fmt(t.total || 0, { symbol: true })}.`
      + (open > 0 ? ` The balance of ${U.fmt(open, { symbol: true })} is due on ${U.fmtDate(t.dueDate || t.date)}.` : '')
      + `\n\nThank you,\n${b.company.name || ''}`;
    const subject = label + ' ' + (t.number || '') + ' from ' + (b.company.name || '');
    const mail = c && c.email ? `mailto:${encodeURIComponent(c.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}` : '';
    UI.modal({ title: 'Email ' + word + (t.number ? ' ' + t.number : ''),
      html: `<p class="muted small">${c && c.email ? 'To: ' + esc(c.email) : 'This customer has no email address yet. Add one on the customer to open the message in your email.'}</p>
        <textarea class="cal-rem-text" rows="8" aria-label="Message text" data-testid="ctx-email-text">${esc(text)}</textarea>
        <p class="muted small">Download the PDF first, then attach it to the message.</p>`,
      actions: [{ label: 'Close', value: false }, { label: 'Copy text', value: 'copy' }, { label: 'Download PDF', value: 'pdf' }].concat(mail ? [{ label: 'Open in your email', value: 'mail', primary: true }] : []) })
      .then((v) => {
        if (v === 'copy' && navigator.clipboard) navigator.clipboard.writeText(text).then(() => UI.toast('Message copied.'), () => UI.toast('Could not copy.', 'warn'));
        if (v === 'pdf') { UI._autoPdf = t.id; UI.go('#/print/' + t.id); }
        if (v === 'mail') location.href = mail;
      });
  }

  /* ---------- the menu ---------- */
  let openAt = 0;
  function close() { document.querySelectorAll('.ctx-menu').forEach((n) => { if (n._done) n._done(); else n.remove(); }); }
  function show(x, y, hit, back) {
    close();
    const t = hit.t, list = hit.multi ? itemsForMany(hit.multi, t) : itemsFor(t, hit.onForm, hit.tr);
    if (!list.length) return false;
    const m = document.createElement('div');
    m.className = 'ctx-menu mb-menu'; m.setAttribute('role', 'menu'); m.setAttribute('data-overlay', '');   // ui-keys: Esc and the row cursor leave it alone m.dataset.testid = 'ctx-menu';
    const title = hit.multi ? hit.multi.length + ' rows selected' : UI.typeLabel(t.type) + (t.number ? ' ' + t.number : '') + ' · ' + U.fmtDate(t.date);
    m.setAttribute('aria-label', title);
    m.innerHTML = `<div class="ctx-head" aria-hidden="true">${esc(title)}${t.status === 'void' ? ' · Void' : ''}</div>`
      + list.map((it, i) => it ? `<button type="button" role="menuitem" data-i="${i}" class="${it[2] === 'danger' ? 'danger' : ''}${it[2] === 'b' ? ' ctx-default' : ''}"${it[3] ? ` title="${esc(it[3])}"` : ''}><span>${esc(it[0])}</span></button>` : '<hr>').join('');
    document.body.appendChild(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 6)) + 'px';
    m.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 6)) + 'px';
    const btns = [...m.querySelectorAll('[role=menuitem]')];
    const done = (refocus) => {
      m.remove(); m._done = null;
      document.removeEventListener('mousedown', onDoc, true); document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', onBlur); window.removeEventListener('resize', onBlur); document.removeEventListener('scroll', onBlur, true);
      if (refocus && back && back.isConnected) back.focus({ preventScroll: true });
    };
    m._done = () => done(false);
    const onDoc = (e) => { if (!m.contains(e.target)) done(false); };
    const onBlur = (e) => { if (!(e && e.target && e.target.nodeType === 1 && m.contains(e.target))) done(false); };
    const onKey = (e) => {
      const i = btns.indexOf(document.activeElement);
      if (e.key === 'Escape' || (e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') { e.preventDefault(); e.stopPropagation(); done(true); return; }
      if (e.key === 'Tab') { e.preventDefault(); done(true); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); (btns[i + 1] || btns[0]).focus(); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); (btns[i - 1] || btns[btns.length - 1]).focus(); return; }
      if (e.key === 'Home') { e.preventDefault(); btns[0].focus(); return; }
      if (e.key === 'End') { e.preventDefault(); btns[btns.length - 1].focus(); return; }
      if (e.key === 'Enter' || e.key === ' ') { if (i >= 0) { e.preventDefault(); e.stopPropagation(); btns[i].click(); } return; }
      // first letter jumps to the next item starting with it
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const k = e.key.toLowerCase(), order = btns.slice(i + 1).concat(btns.slice(0, i + 1)), hitB = order.find((x) => x.textContent.trim().toLowerCase().startsWith(k));
        e.preventDefault(); e.stopPropagation(); if (hitB) hitB.focus();
      }
    };
    document.addEventListener('mousedown', onDoc, true); document.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onBlur); window.addEventListener('resize', onBlur); document.addEventListener('scroll', onBlur, true);
    m.addEventListener('contextmenu', (e) => e.preventDefault());
    m.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-i]'); if (!btn) return;
      const it = list[+btn.dataset.i]; done(false);
      try { it[1](); } catch (err) { UI.error(err); }
    });
    if (btns[0]) btns[0].focus({ preventScroll: true });
    openAt = Date.now();
    return true;
  }

  document.addEventListener('contextmenu', (e) => {
    if (Date.now() - openAt < 400 && document.querySelector('.ctx-menu')) { e.preventDefault(); return; }   // the key already opened it
    if (e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return;   // the browser's own menu, on purpose
    if (isField(e.target)) return;   // cut, copy, paste and spelling stay with the browser
    const sel = window.getSelection && window.getSelection();
    if (sel && !sel.isCollapsed && String(sel).trim() && e.target.closest && sel.containsNode(e.target, true)) return;   // copying selected text
    const hit = txnAt(e.target);
    if (!hit) return;
    // Explorer-style: right-click on a selected row acts on the whole selection; on another row, that row is selected
    const RS = UI.rowSel;
    if (RS && hit.tr && !hit.onForm && RS.txnOfRow(hit.tr)) {
      if (RS.has(hit.tr)) { const sel = RS.selected(); if (sel.length > 1) hit.multi = sel; }
      else RS.selectOnly(hit.tr);
    }
    if (show(e.clientX, e.clientY, hit, document.activeElement)) e.preventDefault();
  });

  // keyboard: Shift+F10 or the context-menu key on a focused row or link (never while typing in a field)
  document.addEventListener('keydown', (e) => {
    if (!((e.key === 'F10' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) || (e.key === 'ContextMenu' && !e.ctrlKey && !e.altKey && !e.metaKey))) return;
    if (document.querySelector('.ctx-menu')) return;
    const el = document.activeElement;
    if (!el || el === document.body || isField(el)) return;
    const hit = txnAt(el);
    if (!hit) return;
    const RS = UI.rowSel;
    if (RS && hit.tr && RS.has(hit.tr)) { const sel = RS.selected(); if (sel.length > 1) hit.multi = sel; }
    const r = el.getBoundingClientRect();
    if (show(Math.max(r.left + 12, 8), Math.min(r.bottom, innerHeight - 20), hit, el)) { e.preventDefault(); e.stopPropagation(); }
  }, true);

  UI.ctxMenu = { itemsFor, txnAt, close };
})();
