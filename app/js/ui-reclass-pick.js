/* VaultBook — Reclassify from any report or register (1.77.0).
 * A "Reclassify" button on every report and register that lists transactions. Pressed, each transaction row gets a
 * tick box; Shift+click ticks a range, the box on a group heading (or its Total line) ticks the whole group, and
 * "Select rows containing…" ticks every row whose text has a word (a payee, a memo). Reclassify opens a review that
 * shows each line before and after; the change goes through Book.reclassify (one atomic write, every rule re-checked:
 * closed periods, reconciled lines, bank-feed matches, A/R and A/P lines), is kept in the audit trail and the
 * Reclassify history, and can be undone from the bar. The report then runs again.
 *
 * Rows say which line they are with data-rk (transaction id), data-racc (the account the row is on) and data-rsi
 * (the split index); see UI.rk. A row without them is resolved from its transaction link alone (one category line).
 *
 * UI.reclassPick.button(id) → button HTML. UI.reclassPick.bind(el, { scope, accountId, side, source, key }).
 */
(function () {
  'use strict';
  const UI = OB.ui, U = OB.util, esc = U.esc;
  const st = { on: false, key: '', sel: new Map(), anchor: '', undo: null };

  /** Row attributes that name the line a report row shows. */
  UI.rk = (t, accountId, si) => ` data-rk="${esc(t && t.id ? t.id : t || '')}" data-racc="${esc(accountId || '')}" data-rsi="${si === undefined || si === null ? '' : esc(String(si))}"`;

  const P = UI.reclassPick = {};
  P.button = (id) => `<button type="button" class="btn${st.on ? ' on' : ''}" id="${id || 'rp-reclass'}" data-testid="rp-reclass" aria-pressed="${st.on}" title="Tick lines in this report and move them to another account, class or name">Reclassify</button>`;
  P.state = st;

  const txnOf = (b, tr) => {
    let id = tr.dataset.rk || '';
    if (!id && (tr.dataset.href || '').indexOf('#/txn/') === 0) id = decodeURIComponent(tr.dataset.href.slice(6).split(/[?#&]/)[0]);
    if (!id) { const a = tr.querySelector('a[href^="#/txn/"]'); if (a) id = decodeURIComponent(a.getAttribute('href').slice(6).split(/[?#&]/)[0]); }
    const t = id && b.txById[id];
    return t && t.status === 'posted' ? t : null;
  };
  const rowText = (tr) => tr.textContent.replace(/\s+/g, ' ').trim();
  const TOTAL = /(^|\s)(grand|subtotal|total|txd-tot|txd-grand|cz-t|sum)(\s|$)/;
  const isHeading = (tr) => /(^|\s)(cz-h|txd-acc|txd-grp)(\s|$)/.test(tr.className) || (tr.cells.length === 1 && !TOTAL.test(tr.className) && !/^(beginning|opening) balance|balance forward|^total\b/i.test(rowText(tr)));

  P.bind = (el, o) => {
    const b = UI.book, btn = el.querySelector(o.button || '#rp-reclass'), scope = o.scope || el;
    if (!btn) return;
    const all = [...scope.querySelectorAll('tbody tr')];
    const rows = [];
    all.forEach((tr) => {
      const t = txnOf(b, tr); if (!t) return;
      const acc = tr.dataset.racc || o.accountId || '', si = tr.dataset.rsi || '';
      rows.push({ tr, id: t.id + '|' + acc + '|' + si, txnId: t.id, acc, si });
    });
    if (!rows.length) { btn.remove(); return; }
    const key = b.company.id + '|' + (o.key || location.hash.split('?')[0]);
    if (st.key !== key) { st.key = key; st.on = false; st.sel.clear(); st.anchor = ''; st.undo = null; }   // another report or register starts unticked
    btn.classList.toggle('on', st.on); btn.setAttribute('aria-pressed', String(st.on));
    btn.addEventListener('click', () => { st.on = !st.on; if (!st.on) { st.sel.clear(); st.undo = null; } UI.render(); });
    if (!st.on) return;
    const byId = new Map(rows.map((r) => [r.id, r]));
    [...st.sel.keys()].forEach((k) => { if (!byId.has(k)) st.sel.delete(k); });   // rows no longer shown are not selected
    if (UI.rowSel) UI.rowSel.state.ids.forEach((k) => { const r = byId.get(k); if (r) st.sel.set(k, r); });   // rows selected with click / Ctrl+click (1.79)
    scope.classList.add('rcp-on');

    // one box per row, at the start of its first cell
    rows.forEach((r) => {
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.className = 'rcp-box no-print'; cb.dataset.rid = r.id;
      const t = b.txById[r.txnId];
      cb.setAttribute('aria-label', 'Select ' + UI.typeLabel(t.type) + (t.number ? ' ' + t.number : '') + ' ' + U.fmtDate(t.date));
      r.tr.cells[0].insertBefore(cb, r.tr.cells[0].firstChild); r.box = cb;
    });
    // groups: runs of rows between headings and totals; the box goes on the heading, else on the group's Total line
    const groups = [];
    let cur = null, lastHead = null;
    all.forEach((tr) => {
      const r = rows.find((x) => x.tr === tr);
      if (r) { if (!cur) { cur = { rows: [], head: lastHead }; groups.push(cur); } cur.rows.push(r); lastHead = null; return; }
      if (cur && !cur.foot && TOTAL.test(tr.className + ' ' + (/^total\b/i.test(rowText(tr)) ? 'total' : ''))) cur.foot = tr;
      cur = null;
      lastHead = isHeading(tr) ? tr : null;
    });
    groups.filter((g) => g.rows.length > 1 && (g.head || g.foot)).forEach((g) => {
      const host = (g.head || g.foot).cells[0]; if (!host) return;
      const label = rowText(g.head || g.foot).replace(/^total\s+/i, '');
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.className = 'rcp-grp no-print';
      cb.setAttribute('aria-label', 'Select all ' + g.rows.length + ' in ' + label); cb.title = 'Select all ' + g.rows.length + ' rows in ' + label;
      host.insertBefore(cb, host.firstChild); g.box = cb;
    });

    const bar = document.createElement('div'); bar.className = 'banner info rcp-bar no-print'; bar.setAttribute('data-testid', 'rcp-bar');
    bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Reclassify selection');
    (o.barBefore || scope).parentNode.insertBefore(bar, o.barBefore || scope);
    const amountOf = (r) => { const s = r.si !== '' ? (b.txById[r.txnId].splits || [])[+r.si] : null; return s ? s.amount : 0; };
    const draw = () => {
      const n = st.sel.size, tot = [...st.sel.values()].reduce((s, r) => s + amountOf(r), 0), u = st.undo;
      bar.innerHTML = `<span><strong data-testid="rcp-count">${n}</strong> of ${rows.length} selected${n && tot ? ' · ' + esc(U.fmt(Math.abs(tot), { symbol: true })) + (tot < 0 ? ' Cr' : ' Dr') : ''}</span>
        <label class="rcp-find">Select rows containing <input type="search" id="rcp-q" data-testid="rcp-q" placeholder="e.g. Walmart" aria-label="Select rows containing"></label>
        <button class="btn small" id="rcp-all">Select all ${rows.length}</button>
        <button class="btn small" id="rcp-none" ${n ? '' : 'disabled'}>Clear</button>
        <button class="btn small primary" id="rcp-go" data-testid="rcp-go" ${n ? '' : 'disabled'}>Reclassify ${n || ''}…</button>
        <button class="btn small" id="rcp-hist" title="Earlier reclassifications, with Undo">History</button>
        ${u ? `<span class="rcp-done" data-testid="rcp-done" role="status">${esc(u.text)} <button class="btn small" id="rcp-undo" data-testid="rcp-undo">Undo</button></span>` : ''}
        <button class="btn small rcp-x" id="rcp-close" aria-label="Stop reclassifying" title="Done">×</button>`;
      const on = (q, f) => { const x = bar.querySelector(q); if (x) x.addEventListener('click', f); };
      on('#rcp-all', () => { rows.forEach((r) => st.sel.set(r.id, r)); sync(); });
      on('#rcp-none', () => { st.sel.clear(); sync(); });
      on('#rcp-go', () => review(b, rows, o));
      on('#rcp-hist', () => (UI.reclassHistory ? UI.reclassHistory(b) : UI.go('#/reclassify')));
      on('#rcp-close', () => { st.on = false; st.sel.clear(); st.undo = null; UI.render(); });
      on('#rcp-undo', () => b.undoReclass(u.batchId).then(() => { st.undo = null; UI.toast('Reclassification undone.'); UI.render(); }, UI.error));
      const q = bar.querySelector('#rcp-q');
      q.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return; e.preventDefault();
        const w = q.value.trim().toLowerCase(); if (!w) return;
        const hit = rows.filter((r) => rowText(r.tr).toLowerCase().indexOf(w) >= 0);
        hit.forEach((r) => st.sel.set(r.id, r));
        UI.toast(hit.length ? 'Selected ' + hit.length + ' row' + (hit.length === 1 ? '' : 's') + ' containing “' + q.value.trim() + '”.' : 'No rows contain “' + q.value.trim() + '”.', hit.length ? 'ok' : 'warn');
        sync(); const nq = bar.querySelector('#rcp-q'); if (nq) nq.focus();
      });
    };
    const sync = () => {
      rows.forEach((r) => { r.box.checked = st.sel.has(r.id); r.tr.classList.toggle('rcp-sel', r.box.checked); });
      groups.forEach((g) => { if (!g.box) return; const k = g.rows.filter((r) => st.sel.has(r.id)).length; g.box.checked = k === g.rows.length; g.box.indeterminate = k > 0 && k < g.rows.length; });
      draw();
    };
    let shift = false;
    scope.addEventListener('click', (e) => {
      if (!e.target.closest || !e.target.closest('.rcp-box, .rcp-grp')) return;
      shift = e.shiftKey; e.stopPropagation();   // a tick does not open the entry
    }, true);
    scope.addEventListener('change', (e) => {
      const c = e.target;
      if (c.classList.contains('rcp-grp')) { const g = groups.find((x) => x.box === c); if (g) g.rows.forEach((r) => (c.checked ? st.sel.set(r.id, r) : st.sel.delete(r.id))); sync(); return; }
      if (!c.classList.contains('rcp-box')) return;
      const ids = rows.map((r) => r.id), a = ids.indexOf(st.anchor), z = ids.indexOf(c.dataset.rid);
      if (shift && a >= 0 && z >= 0) rows.slice(Math.min(a, z), Math.max(a, z) + 1).forEach((r) => (c.checked ? st.sel.set(r.id, r) : st.sel.delete(r.id)));   // Shift+click: the range from the last ticked row
      else { const r = byId.get(c.dataset.rid); if (c.checked) st.sel.set(r.id, r); else st.sel.delete(r.id); st.anchor = c.dataset.rid; }
      shift = false; sync();
    });
    sync();
  };

  /* ---------- review: before and after, then one atomic change ---------- */
  /** One row for the right-click menu (1.78.1): the line a report or register row shows, or the transaction's single
   *  category line. Returns { txnId, acc, si, side } when it can be reclassified, else null. */
  P.rowFor = (t, tr) => {
    const b = UI.book;
    if (!b || !t || t.status !== 'posted' || !b.reclassKeyForRow) return null;
    const mine = tr && tr.dataset && tr.dataset.rk === t.id;
    const acc = mine ? tr.dataset.racc || '' : '', si = mine ? tr.dataset.rsi || '' : '';
    const a = acc && b.accById[acc], side = a && (a.type === 'bank' || a.type === 'cc') ? 'other' : 'row';   // as the register does
    return b.reclassKeyForRow(t.id, acc, si, side).key ? { txnId: t.id, acc, si, side } : null;
  };
  /** Reclassify one row from the right-click menu: the same review and atomic change as the Reclassify button. */
  /** Reclassify several rows (the Explorer-style selection, 1.79): picked = [{ id, txnId, acc, si }]. */
  P.many = (picked, source) => {
    const b = UI.book; if (!b || !picked || !picked.length) return Promise.resolve();
    const bankish = picked.every((r) => { const a = r.acc && b.accById[r.acc]; return a && (a.type === 'bank' || a.type === 'cc'); });
    return review(b, null, { picked, side: bankish ? 'other' : 'row', source: source || 'Selection', many: true });
  };
  P.one = (r, source) => {
    const b = UI.book; if (!b || !r) return Promise.resolve();
    return review(b, null, { picked: [{ id: r.txnId + '|' + r.acc + '|' + r.si, txnId: r.txnId, acc: r.acc, si: r.si }], side: r.side, source: source || 'Right-click menu' });
  };

  function review(b, rows, o) {
    const picked = o.picked || [...st.sel.values()];
    if (!picked.length) return;
    const useClass = b.feature('classes') || (b.classes || []).length > 0;
    const anyAcc = picked.some((r) => r.acc);
    let side = o.side === 'other' ? 'other' : 'row';
    const resolve = () => {
      const keys = [], skipped = [], seen = new Set();
      picked.forEach((r) => {
        const k = b.reclassKeyForRow(r.txnId, r.acc, r.si, side);
        if (k.key) { if (!seen.has(k.key)) { seen.add(k.key); keys.push(k.key); } }
        else skipped.push({ r, why: k.why });
      });
      return { keys, skipped };
    };
    const acctName = (id) => (id ? b.accountLabel(id) : '');
    const arrow = (a, z, f) => (a === z ? `<span class="muted">${esc(f(a))}</span>` : `<s>${esc(f(a)) || '—'}</s> → <b>${esc(f(z)) || '—'}</b>`);
    const html = `<div class="rcp-review">
      ${anyAcc ? `<fieldset class="rcp-side"><legend>Which line to change</legend>
        <label><input type="radio" name="rcp-side" value="row"${side === 'row' ? ' checked' : ''}> The line on this report's account</label>
        <label><input type="radio" name="rcp-side" value="other"${side === 'other' ? ' checked' : ''}> The other side (the Split column)</label></fieldset>` : ''}
      <div class="rcp-fields">
        <label class="field"><span>New account</span>${UI.comboHtml('account', 'line', '', 'id="rcp-acc"', { placeholder: 'Keep the account', label: 'New account' })}</label>
        ${useClass ? `<label class="field"><span>Class</span><select id="rcp-cls"><option value="__keep">Keep the class</option><option value="">(no class)</option>${b.sortedClasses().map((c) => `<option value="${esc(c.id)}">${esc(b.classFullName(c.id))}</option>`).join('')}</select></label>` : ''}
        <label class="field"><span><input type="checkbox" id="rcp-docon"> Customer:job / name</span>${UI.comboHtml('contact', 'any', '', 'id="rcp-con"', { placeholder: 'Keep the name', label: 'New name' })}</label>
        <label class="field rcp-note"><span>Note for the audit trail (optional)</span><input id="rcp-note" maxlength="200"></label>
      </div>
      <div id="rcp-pv" aria-live="polite"></div></div>`;
    let last = null;
    const change = (m) => {
      const c = {}, acc = m.querySelector('#rcp-acc').value, cls = m.querySelector('#rcp-cls'), con = m.querySelector('#rcp-con').value;
      if (acc) c.accountId = acc;
      if (cls && cls.value !== '__keep') c.classId = cls.value;
      if (m.querySelector('#rcp-docon').checked) c.contactId = con;
      return c;
    };
    const paint = (m) => {
      const pv = m.querySelector('#rcp-pv'), c = change(m), res = resolve();
      last = { keys: res.keys, change: c, lines: 0 };
      const skip = res.skipped.map((x) => { const t = b.txById[x.r.txnId]; return `<li>${esc(UI.typeLabel(t.type) + ' ' + (t.number || '') + ' · ' + U.fmtDate(t.date))} — ${esc(x.why)}</li>`; }).join('');
      if (!c.accountId && c.classId === undefined && c.contactId === undefined) {
        pv.innerHTML = `<p class="muted">${res.keys.length} line${res.keys.length === 1 ? '' : 's'} selected. Choose a new account${useClass ? ', class' : ''} or name to see the change.</p>${skip ? `<div class="banner warn"><p><b>${res.skipped.length} row${res.skipped.length === 1 ? '' : 's'} can’t be used:</b></p><ul>${skip}</ul></div>` : ''}`;
        return;
      }
      let p;
      try { p = b.reclassPreview(res.keys, c); } catch (e) { pv.innerHTML = `<p class="bad">${esc(e.message)}</p>`; return; }
      last.lines = p.lines;
      const moves = p.moves.map((x) => `<li><b>${esc(U.fmt(Math.abs(x.amount), { symbol: true }))}</b> from ${esc(acctName(x.from))} to <b>${esc(acctName(x.to))}</b></li>`).join('');
      const MAX = 200;
      const tr = p.detail.slice(0, MAX).map((d) => {
        const t = b.txById[d.txnId];
        return `<tr class="${d.ok ? '' : 'rcp-blocked'}"><td>${UI.date(t.date)}</td><td>${esc(UI.typeLabel(t.type))}</td><td>${esc(t.number || '')}</td><td class="memo" title="${esc(t.memo || '')}">${esc(t.memo || '')}</td><td class="num">${UI.money(Math.abs(d.amount))}<span class="muted small"> ${d.amount < 0 ? 'Cr' : 'Dr'}</span></td>
          <td>${arrow(d.before.accountId, d.after.accountId, acctName)}</td>${useClass ? `<td>${arrow(d.before.classId, d.after.classId, (id) => (id ? b.classFullName(id) : ''))}</td>` : ''}<td>${arrow(d.before.contactId, d.after.contactId, (id) => (id ? b.contactLabel(id) : ''))}</td>
          <td>${d.ok ? '<span class="ok-text">Will change</span>' : `<span class="warn-text" title="${esc(d.why || '')}">Skipped: ${esc(d.why || 'nothing to change')}</span>`}</td></tr>`;
      }).join('');
      pv.innerHTML = `<p data-testid="rcp-summary">${p.lines ? `<b>${p.lines}</b> line${p.lines === 1 ? '' : 's'} in <b>${p.txns}</b> transaction${p.txns === 1 ? '' : 's'} will change.` : '<b>Nothing will change.</b>'}${p.blocked.length ? ` ${p.blocked.length} will be skipped.` : ''}</p>
        ${moves ? `<ul class="rcp-moves">${moves}</ul>` : ''}
        <div class="rcp-tbl scroll-area"><table class="data compact" data-testid="rcp-detail"><thead><tr><th>Date</th><th>Type</th><th>No.</th><th>Memo</th><th class="num">Amount</th><th>Account</th>${useClass ? '<th>Class</th>' : ''}<th>Name</th><th>Result</th></tr></thead><tbody>${tr}</tbody></table></div>
        ${p.detail.length > MAX ? `<p class="muted small">and ${p.detail.length - MAX} more lines.</p>` : ''}
        ${skip ? `<div class="banner warn"><p><b>${res.skipped.length} row${res.skipped.length === 1 ? '' : 's'} can’t be used:</b></p><ul>${skip}</ul></div>` : ''}
        <p class="muted small">Only the lines shown change; the other side of each transaction (for example the bank deposit) stays as it is. Closed-period, reconciled and bank-matched entries are skipped. You can undo this afterwards.</p>`;
    };
    return UI.modal({
      title: o.picked && !o.many ? 'Reclassify ' + (() => { const t = b.txById[picked[0].txnId]; return UI.typeLabel(t.type) + (t.number ? ' ' + t.number : '') + ' · ' + U.fmtDate(t.date); })() : 'Reclassify ' + picked.length + ' selected row' + (picked.length === 1 ? '' : 's'), wide: true, cls: 'rcp-modal', html,
      onMount: (m) => {
        m.addEventListener('change', (e) => {
          if (e.target.name === 'rcp-side') side = e.target.value;
          if (e.target.id === 'rcp-con') m.querySelector('#rcp-docon').checked = true;
          paint(m);
        });
        paint(m);
      },
      actions: [{ label: 'Cancel', value: null }, { label: 'Reclassify', primary: true, collect: (m) => {
        paint(m);
        if (!last || !last.lines) { UI.toast(last && (last.change.accountId || last.change.classId !== undefined || last.change.contactId !== undefined) ? 'Nothing to change for the selected lines.' : 'Choose a new account, class or name first.', 'error'); return false; }
        return { keys: last.keys, change: last.change, note: m.querySelector('#rcp-note').value };
      } }]
    }).then((v) => {
      if (!v) return;
      return b.reclassify(v.keys, v.change, v.note, { source: o.source || '' }).then((res) => {
        const text = `Reclassified ${res.lines} line${res.lines === 1 ? '' : 's'} in ${res.txns} transaction${res.txns === 1 ? '' : 's'}.` + (res.blocked.length ? ' ' + res.blocked.length + ' skipped.' : '');
        if (o.picked) { if (UI.rowSel) UI.rowSel.state.ids.clear(); UI.toast(text + ' Undo it from Reclassify › History.'); UI.render(); return; }
        st.sel.clear(); st.anchor = ''; st.undo = { batchId: res.batchId, text };
        UI.toast(text);
        UI.render();   // the report runs again with the change
      });
    }).catch(UI.error);
  }
})();
