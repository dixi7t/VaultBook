/* VaultBook — bulk delete on the Transactions list (1.72).
 * "Delete" in VaultBook means void: the record stays (status void) for the audit trail and stops counting in every
 * report, exactly like the Delete button on one transaction. Ways to pick many:
 *   - a checkbox per row, a header checkbox for the page, Shift+click for a range;
 *   - "Select all N matching" for every row that matches the filters (all pages);
 *   - keyboard in the list: Space ticks the row, Shift+Space ticks a range, Ctrl+A selects all matching,
 *     Delete opens the review, Esc clears;
 *   - "Delete by filter…": type, dates, name, account and text, with a live count and total.
 * Every way ends in one review (count, total, by type, what will be skipped and why), then a 10-second Undo before
 * anything is written. The engine (Book.voidMany) re-checks each item: closed periods, reconciled lines, applied
 * payments and deposits are never voided behind the person's back. */
(function () {
  'use strict';
  const OB = window.OB, UI = OB.ui, U = OB.util, S = OB.schema, R = OB.reports;
  const esc = U.esc;
  const UNDO_SECONDS = 10;
  const st = { sig: '', ids: new Set(), anchor: '' };   // selection survives paging; a new filter starts fresh
  let pending = null, escHooked = false;                                   // { ids, timer, el } while the Undo window is open

  const money = (n) => U.fmt(n, { symbol: true });
  const pickable = (t) => t && t.status === 'posted' && !UI.book.voidedAsOf(t);

  UI.bulk = {
    sel: st,
    /** Header cell and row cell for the select column (first column of the list). */
    head: (shown) => {
      const can = shown.filter(pickable);
      const all = can.length && can.every((t) => st.ids.has(t.id));
      return `<th class="sel-col" data-col="Select"><input type="checkbox" id="tx-selpage" aria-label="Select all on this page"${all ? ' checked' : ''}${can.length ? '' : ' disabled'}></th>`;
    },
    cell: (t) => `<td class="sel-col">${pickable(t) && !(pending && pending.ids.includes(t.id)) ? `<input type="checkbox" data-sel="${esc(t.id)}" aria-label="Select ${esc(UI.typeLabel(t.type) + ' ' + (t.number || U.fmtDate(t.date)))}"${st.ids.has(t.id) ? ' checked' : ''}>` : ''}</td>`,
    /** Wire the list: o = { sig, list, shown } (list = every matching row, shown = this page). */
    bind: (el, o) => {
      // Esc with rows ticked clears them; it does not also go Back (ui-keys runs first, in the capture phase)
      if (!escHooked && UI.keys && UI.keys.escLocal) { escHooked = true; UI.keys.escLocal.push((t) => !!(st.ids.size && t && t.closest && t.closest('#tx-bulktable'))); }
      if (st.sig !== o.sig) { st.sig = o.sig; st.ids.clear(); st.anchor = ''; }
      const b = UI.book, all = o.list.filter(pickable), shownIds = o.shown.filter(pickable).map((t) => t.id);
      if (pending) el.querySelectorAll('tr.click').forEach((tr) => { if (pending.ids.includes(tr.dataset.href.split('/').pop())) tr.classList.add('bd-pending'); });
      const bar = el.querySelector('#tx-bulkbar');
      const paint = () => {
        el.querySelectorAll('[data-sel]').forEach((x) => { x.checked = st.ids.has(x.dataset.sel); x.closest('tr').classList.toggle('selected', x.checked); });
        const pg = el.querySelector('#tx-selpage'); if (pg) pg.checked = shownIds.length > 0 && shownIds.every((id) => st.ids.has(id));
        if (!bar) return;
        const n = st.ids.size;
        bar.hidden = !n;
        if (!n) { bar.innerHTML = ''; return; }
        const total = U.sum([...st.ids], (id) => (b.txById[id] || {}).total || 0);
        const more = all.length > n ? ` <button type="button" class="btn ghost small" id="bd-all" data-testid="bd-all">Select all ${all.length} matching</button>` : '';
        bar.innerHTML = `<span class="bd-count" role="status"><b>${n}</b> selected · ${esc(money(total))}</span>${more}
          <button type="button" class="btn small danger" id="bd-del" data-testid="bd-del">Delete selected…</button>
          <button type="button" class="btn ghost small" id="bd-clear">Clear</button><span class="muted small bd-keys">Space tick · Shift range · Ctrl+A all · Del delete · Esc clear</span>`;
      };
      UI.bulk._paint = paint;   // Explorer-style row selection (ui-rowsel.js) ticks these boxes too
      const tick = (id, on, shift) => {
        if (shift && st.anchor && shownIds.includes(st.anchor) && shownIds.includes(id)) {
          const a = shownIds.indexOf(st.anchor), z = shownIds.indexOf(id);
          shownIds.slice(Math.min(a, z), Math.max(a, z) + 1).forEach((x) => { if (on) st.ids.add(x); else st.ids.delete(x); });
        } else if (on) st.ids.add(id); else st.ids.delete(id);
        st.anchor = id;
      };
      const selectAll = () => { all.forEach((t) => st.ids.add(t.id)); paint(); };
      const del = () => { if (st.ids.size) UI.bulk.review([...st.ids]); };
      el.querySelectorAll('td.sel-col').forEach((td) => td.addEventListener('click', (e) => {
        const cb = td.querySelector('[data-sel]');
        if (!cb) return;
        if (e.target !== cb) cb.checked = !cb.checked;   // a click beside the box ticks it too
        tick(cb.dataset.sel, cb.checked, e.shiftKey); paint();
      }));
      el.querySelectorAll('td.sel-col').forEach((td) => td.addEventListener('mousedown', (e) => { if (e.shiftKey) e.preventDefault(); }));   // Shift+click ticks, it does not select text
      const pg = el.querySelector('#tx-selpage');
      if (pg) pg.addEventListener('change', () => { shownIds.forEach((id) => { if (pg.checked) st.ids.add(id); else st.ids.delete(id); }); paint(); });
      if (bar) bar.addEventListener('click', (e) => {
        if (e.target.closest('#bd-all')) selectAll();
        else if (e.target.closest('#bd-del')) del();
        else if (e.target.closest('#bd-clear')) { st.ids.clear(); st.anchor = ''; paint(); }
      });
      // keyboard inside the list only (never while typing in a field)
      const table = el.querySelector('table.data');
      if (table) table.id = 'tx-bulktable';
      if (table) table.addEventListener('keydown', (e) => {
        if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== 'checkbox') return;
        const tr = e.target.closest('tr'), cb = tr && tr.querySelector('[data-sel]');
        if (e.key === ' ' && cb && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); tick(cb.dataset.sel, !st.ids.has(cb.dataset.sel), e.shiftKey); paint(); return; }
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') { e.preventDefault(); selectAll(); return; }
        if (e.key === 'Delete' && st.ids.size && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); del(); return; }
        if (e.key === 'Escape' && st.ids.size) { e.preventDefault(); e.stopPropagation(); st.ids.clear(); st.anchor = ''; paint(); }
      });
      paint();
    },

    /** Review dialog → Undo window → Book.voidMany. */
    review: (ids) => {
      const b = UI.book;
      if (pending) { UI.toast('Wait for the current delete to finish, or undo it.', 'error'); return Promise.resolve(false); }
      const cd = b.company.closingDate;
      const pv = b.voidPreview(ids);
      const closedBlocked = cd ? pv.blocked.filter((x) => /closed period/.test(x.message)).length : 0;
      const minAsOf = cd ? U.addDays(cd, 1) : '';
      const html = (asOf) => {
        const p = asOf ? b.voidPreview(ids, { asOf }) : pv;
        const byType = {};
        p.ok.forEach((t) => { const k = UI.typeLabel(t.type); byType[k] = byType[k] || { n: 0, total: 0 }; byType[k].n++; byType[k].total += t.total || 0; });
        const dates = p.ok.map((t) => t.date).sort();
        const rows = Object.keys(byType).sort().map((k) => `<tr><td>${esc(k)}</td><td class="num">${byType[k].n}</td><td class="num">${esc(money(byType[k].total))}</td></tr>`).join('');
        const skip = p.blocked.slice(0, 12).map((x) => { const t = b.txById[x.id]; return `<li><b>${esc(t ? UI.typeLabel(t.type) + ' ' + (t.number || '') + ' · ' + U.fmtDate(t.date) + ' · ' + money(t.total) : x.id)}</b> — ${esc(x.message)}</li>`; }).join('');
        return `<div data-testid="bd-summary">${p.ok.length ? `<p><b>${p.ok.length}</b> transaction${p.ok.length === 1 ? '' : 's'} totalling <b>${esc(money(U.sum(p.ok, (t) => t.total || 0)))}</b> will be voided${dates.length ? `, dated ${esc(U.fmtDate(dates[0]))} – ${esc(U.fmtDate(dates[dates.length - 1]))}` : ''}.</p>
          <table class="data bd-types"><thead><tr><th>Type</th><th class="num">Count</th><th class="num">Amount</th></tr></thead><tbody>${rows}</tbody></table>` : '<p><b>None of the selected transactions can be deleted.</b></p>'}
          ${p.blocked.length ? `<div class="banner warn bd-skip"><p><b>${p.blocked.length} will be skipped:</b></p><ul>${skip}</ul>${p.blocked.length > 12 ? `<p class="muted small">and ${p.blocked.length - 12} more.</p>` : ''}</div>` : ''}</div>`;
      };
      const big = ids.length >= 25;
      return UI.modal({
        title: 'Delete ' + ids.length + ' transaction' + (ids.length === 1 ? '' : 's') + '?', wide: true, cls: 'bd-modal',
        html: `<div id="bd-body">${html('')}</div>
          ${closedBlocked ? `<label class="check"><input type="checkbox" id="bd-asof-on"> Void the ${closedBlocked} in the closed period with a reversing entry dated</label> <input type="date" id="bd-asof" aria-label="Reversing entry date" min="${esc(minAsOf)}" value="${esc(U.today() > cd ? U.today() : minAsOf)}">
            <p class="muted small">The originals stay as reported in the closed period (on or before ${esc(U.fmtDate(cd))}); the reversal posts in the open period.</p>` : ''}
          <label class="field"><span>Reason (saved in the audit trail)</span><input id="bd-reason" maxlength="200" placeholder="For example: imported twice"></label>
          ${big ? `<label class="field"><span>Type <b>DELETE</b> to confirm ${ids.length} transactions</span><input id="bd-typed" autocomplete="off" spellcheck="false"></label>` : ''}
          <p class="muted small">Deleted transactions are voided, not erased: they stay in the Voided list and the audit trail, and you can re-enter one with Create a Copy. You get ${UNDO_SECONDS} seconds to undo.</p>`,
        actions: [{ label: 'Cancel', value: null }, { label: 'Delete', danger: true, collect: (m) => {
          const on = m.querySelector('#bd-asof-on'), asOf = on && on.checked ? m.querySelector('#bd-asof').value : '';
          if (on && on.checked && (!U.isDate(asOf) || asOf <= cd)) { UI.toast('Choose a reversing date after ' + U.fmtDate(cd) + '.', 'error'); return false; }
          const p = asOf ? b.voidPreview(ids, { asOf }) : pv;
          if (!p.ok.length) { UI.toast('Nothing to delete.', 'error'); return false; }
          const typed = m.querySelector('#bd-typed');
          if (typed && typed.value.trim().toUpperCase() !== 'DELETE') { UI.toast('Type DELETE to confirm.', 'error'); typed.focus(); return false; }
          return { asOf, reason: m.querySelector('#bd-reason').value.trim(), ids: p.ok.map((t) => t.id) };
        } }],
        onMount: (m) => {
          const on = m.querySelector('#bd-asof-on'), d = m.querySelector('#bd-asof');
          const re = () => { m.querySelector('#bd-body').innerHTML = html(on.checked && U.isDate(d.value) && d.value > cd ? d.value : ''); };
          if (on) { on.addEventListener('change', re); d.addEventListener('change', re); }
        }
      }).then((v) => { if (v) start(v); return !!v; });
    },

    /** Delete by filter: pick the rows with their own filters, see the count and total, then review. */
    byFilter: () => {
      const b = UI.book;
      const types = Object.keys(S.TXN_TYPES).map((k) => `<option value="${k}">${esc(S.TXN_TYPES[k].label)}</option>`).join('');
      let matches = [];
      return UI.modal({
        title: 'Delete by filter', wide: true, cls: 'bd-modal',
        html: `<form id="bd-f" class="form-grid" autocomplete="off" onsubmit="return false">
          <label class="field"><span>Type</span><select name="type"><option value="">All types</option>${types}</select></label>
          <label class="field"><span>From</span><input type="date" name="from"></label>
          <label class="field"><span>To</span><input type="date" name="to"></label>
          <div class="field"><span>Customer or vendor</span>${UI.comboHtml('contact', 'any', '', 'name="contactId"', { placeholder: 'Anyone', label: 'Customer or vendor' })}</div>
          <div class="field"><span>Account</span>${UI.comboHtml('account', 'any', '', 'name="accountId"', { placeholder: 'Any account', label: 'Account' })}</div>
          <label class="field"><span>Number, memo or amount contains</span><input type="search" name="q"></label></form>
          <p id="bd-fcount" class="bd-fcount" role="status" data-testid="bd-fcount"></p>
          <p class="muted small">Only posted transactions are picked. The next step shows the total and anything that will be skipped.</p>`,
        actions: [{ label: 'Cancel', value: null }, { label: 'Review…', primary: true, collect: () => {
          if (!matches.length) { UI.toast('No transactions match.', 'error'); return false; }
          return matches.map((t) => t.id);
        } }],
        onMount: (m) => {
          const f = m.querySelector('#bd-f');
          const run = () => {
            const v = Object.fromEntries(new FormData(f).entries());
            const any = v.type || v.from || v.to || v.contactId || v.accountId || v.q;
            matches = any ? R.transactionList(b, { type: v.type, from: v.from, to: v.to, contactId: v.contactId, accountId: v.accountId, search: v.q, status: 'posted' }).filter(pickable) : [];
            m.querySelector('#bd-fcount').innerHTML = !any ? 'Set at least one filter.' : matches.length
              ? `<b>${matches.length}</b> transaction${matches.length === 1 ? '' : 's'} match · ${esc(money(U.sum(matches, (t) => t.total || 0)))}` : 'No transactions match.';
          };
          f.addEventListener('input', run); f.addEventListener('change', run);
          new MutationObserver(run).observe(f, { attributes: true, subtree: true, attributeFilter: ['value'] });   // combo picks set the hidden value
          run();
        }
      }).then((ids) => ids ? UI.bulk.review(ids) : false);
    }
  };

  /* ---------- Undo window: nothing is written until it closes ---------- */
  function start(v) {
    const host = document.getElementById('toasts');
    const box = document.createElement('div');
    box.className = 'toast bd-undo'; box.setAttribute('role', 'status'); box.dataset.testid = 'bd-undo';
    let left = UNDO_SECONDS;
    const label = () => `Deleting ${v.ids.length} transaction${v.ids.length === 1 ? '' : 's'} in ${left}s`;
    box.innerHTML = `<span class="bd-undo-msg">${esc(label())}</span><button type="button" class="btn small" data-undo>Undo</button><button type="button" class="btn ghost small" data-now>Delete now</button>`;
    host.appendChild(box);
    pending = { ids: v.ids, el: box };
    st.ids.clear(); st.anchor = '';
    UI.render();
    const tickT = setInterval(() => { left--; const s = box.querySelector('.bd-undo-msg'); if (s) s.textContent = label(); if (left <= 0) commit(); }, 1000);
    const end = () => { clearInterval(tickT); box.remove(); pending = null; };
    const commit = () => {
      if (!pending) return;
      end();
      UI.book.voidMany(v.ids, v.reason, v.asOf ? { asOf: v.asOf } : undefined).then((r) => {
        UI.toast('Deleted (voided) ' + r.voided.length + ' transaction' + (r.voided.length === 1 ? '' : 's') + '.' + (r.blocked.length ? ' ' + r.blocked.length + ' skipped: ' + r.blocked[0].message + (r.blocked.length > 1 ? ' …' : '') : ''), r.blocked.length ? 'error' : 'ok');
        UI.render();
      }, (e) => { UI.error(e); if (e.voided) UI.toast(e.voided.length + ' were voided before the error.', 'error'); UI.render(); });
    };
    box.querySelector('[data-undo]').addEventListener('click', () => { end(); UI.toast('Nothing was deleted.'); UI.render(); });
    box.querySelector('[data-now]').addEventListener('click', commit);
    box.querySelector('[data-undo]').focus({ preventScroll: true });
  }
})();
