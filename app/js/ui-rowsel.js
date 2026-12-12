/* VaultBook — Windows Explorer-style row selection on every report, register and list (1.79.0).
 * Transaction rows (a row that opens a transaction, a row whose only entry link is one transaction, or a report row
 * stamped with UI.rk) can be selected without any mode:
 *   click selects one row · Ctrl+click (⌘ on a Mac) adds or removes a row · Shift+click selects a range from the last
 *   clicked row (Ctrl+Shift adds the range) · Ctrl+A selects every row on the screen · Shift+↑/↓ extends from the row
 *   cursor · Esc clears · Delete opens the bulk delete review · double-click or Enter opens the entry.
 * A link in a row (the Type link, a number) still opens with a plain click, so nothing stops working.
 * The selection feeds the bar at the bottom of the screen (Reclassify…, Delete…, Clear), the right-click menu (it acts
 * on every selected row when the clicked row is one of them), the Reclassify button of reports and registers, and
 * the tick boxes of the Transactions list. Selection is screen state only: nothing is written until an action's own
 * review is confirmed. Rule 11: never while typing in a field, and the browser's Ctrl+A in fields is left alone.
 */
(function () {
  'use strict';
  const OB = window.OB, UI = OB.ui, U = OB.util, esc = U.esc;
  const st = { key: '', ids: new Set(), anchor: '' };
  const RS = UI.rowSel = { state: st };

  const idFromHref = (h) => { const m = /^#\/txn\/([^?/&#]+)/.exec(h || ''); return m && m[1] !== 'new' ? decodeURIComponent(m[1]) : ''; };
  const TEXTY = 'input:not([type=checkbox]):not([type=radio]), select, textarea, .combo';
  const typing = (el) => !!(el && el.closest && el.closest('input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]), textarea, select, [contenteditable=""], [contenteditable=true], .combo'));
  const screenKey = () => ((UI.book && UI.book.company && UI.book.company.id) || '') + '|' + location.hash.split('?')[0];

  /** The transaction a table row shows, or '' when the row is not a transaction row. */
  function txnOfRow(tr) {
    const b = UI.book;
    if (!b || !tr || tr.tagName !== 'TR' || !tr.closest('#main') || !tr.closest('tbody')) return '';
    if (tr.closest('form.txform, .modal, .drawer, .ctx-menu') || tr.querySelector(TEXTY)) return '';
    let id = tr.dataset.rk || idFromHref(tr.dataset.href);
    if (!id) { const ids = [...new Set([...tr.querySelectorAll('a[href^="#/txn/"]')].map((a) => idFromHref(a.getAttribute('href'))).filter(Boolean))]; if (ids.length === 1) id = ids[0]; }
    return id && b.txById[id] ? id : '';
  }
  const rowId = (tr, id) => id + '|' + (tr.dataset.racc || '') + '|' + (tr.dataset.rsi || '');
  /** Every selectable row on the screen, in screen order: [{ tr, id, txnId, acc, si }]. */
  function rows() {
    const out = [];
    document.querySelectorAll('#main table tbody tr').forEach((tr) => {
      if (tr.offsetParent === null) return;
      const t = txnOfRow(tr); if (!t) return;
      out.push({ tr, id: rowId(tr, t), txnId: t, acc: tr.dataset.racc || '', si: tr.dataset.rsi || '' });
    });
    return out;
  }
  RS.rows = rows;
  RS.txnOfRow = txnOfRow;
  /** The selected rows still on the screen. */
  RS.selected = () => rows().filter((r) => st.ids.has(r.id));
  RS.has = (tr) => { const t = txnOfRow(tr); return !!t && st.ids.has(rowId(tr, t)); };
  RS.clear = () => { st.ids.clear(); st.anchor = ''; paint(); };
  RS.add = (list) => { list.forEach((r) => st.ids.add(r.id)); paint(); };
  RS.selectOnly = (tr) => { const t = txnOfRow(tr); if (!t) return; st.ids.clear(); st.ids.add(rowId(tr, t)); st.anchor = rowId(tr, t); paint(); };

  /* ---------- highlight, the bar, and the screens that have their own tick boxes ---------- */
  let bar = null;
  function paint(sync) {
    if (st.key !== screenKey()) { st.key = screenKey(); st.ids.clear(); st.anchor = ''; }
    const all = rows(), on = new Set();
    all.forEach((r) => { const s = st.ids.has(r.id); r.tr.classList.toggle('rs-sel', s); if (s) on.add(r.id); });
    document.querySelectorAll('#main tr.rs-sel').forEach((tr) => { const t = txnOfRow(tr); if (!t || !on.has(rowId(tr, t))) tr.classList.remove('rs-sel'); });
    [...st.ids].forEach((id) => { if (!on.has(id)) st.ids.delete(id); });   // rows that are gone (filtered, re-run) drop out
    // the Transactions list: its tick boxes follow the selection, and Delete selected uses it
    if (sync !== false && UI.bulk && UI.bulk.sel && document.querySelector('#main [data-sel]') && UI.bulk._paint) {
      const ids = new Set(all.filter((r) => st.ids.has(r.id)).map((r) => r.txnId));
      const bs = UI.bulk.sel.ids;
      all.forEach((r) => { if (ids.has(r.txnId)) bs.add(r.txnId); else if (r.tr.querySelector('[data-sel]')) bs.delete(r.txnId); });
      UI.bulk._paint();
    }
    drawBar(all);
  }
  RS.paint = paint;
  function drawBar(all) {
    const sel = all.filter((r) => st.ids.has(r.id)), n = sel.length;
    if (!n || document.querySelector('#main [data-sel]')) { if (bar) bar.hidden = true; return; }   // the Transactions list has its own bar
    if (!bar || !bar.isConnected) {
      bar = document.createElement('div'); bar.id = 'rs-bar'; bar.className = 'rs-bar no-print'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Selected rows');
      document.body.appendChild(bar);
      bar.addEventListener('click', (e) => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.id === 'rs-rcl') RS.reclassify();
        else if (b.id === 'rs-del') RS.del();
        else if (b.id === 'rs-clear') RS.clear();
      });
    }
    const txns = [...new Set(sel.map((r) => r.txnId))];
    const canRcl = !!(UI.reclassPick && UI.reclassPick.many);
    bar.hidden = false;
    bar.innerHTML = `<span role="status" data-testid="rs-count"><b>${n}</b> row${n === 1 ? '' : 's'} selected${txns.length !== n ? ' (' + txns.length + ' transaction' + (txns.length === 1 ? '' : 's') + ')' : ''}</span>
      ${canRcl ? `<button type="button" class="btn small primary" id="rs-rcl" data-testid="rs-rcl">Reclassify…</button>` : ''}
      ${UI.bulk ? `<button type="button" class="btn small danger" id="rs-del" data-testid="rs-del">Delete…</button>` : ''}
      <button type="button" class="btn small ghost" id="rs-clear">Clear</button>
      <span class="muted small rs-keys">Ctrl+click add · Shift+click range · Ctrl+A all · double-click opens · Esc clears</span>`;
  }

  /* ---------- actions on the selection ---------- */
  const source = () => ((document.querySelector('#main h1') || {}).textContent || 'a list').trim();
  RS.reclassify = (list) => {
    const sel = list || RS.selected(); if (!sel.length || !UI.reclassPick) return;
    UI.reclassPick.many(sel.map((r) => ({ id: r.id, txnId: r.txnId, acc: r.acc, si: r.si })), 'Selection in ' + source());
  };
  RS.del = (list) => {
    const sel = list || RS.selected(); if (!sel.length || !UI.bulk) return;
    UI.bulk.review([...new Set(sel.map((r) => r.txnId))]);
  };
  RS.open = (tr) => {
    const t = txnOfRow(tr); if (!t) return;
    const h = tr.dataset.href && idFromHref(tr.dataset.href) ? tr.dataset.href : '#/txn/' + encodeURIComponent(t);
    UI.go ? UI.go(h) : (location.hash = h);
  };

  /* ---------- mouse ---------- */
  const isLink = (el) => el.closest('a[href]:not(.row-link), button, input, select, textarea, label, summary, .rcp-box, .rcp-grp, td.sel-col');
  document.addEventListener('mousedown', (e) => {   // Shift+click selects rows, not text
    if (e.button !== 0 || !e.shiftKey) return;
    const tr = e.target.closest && e.target.closest('#main tbody tr'); if (tr && txnOfRow(tr) && !typing(e.target)) e.preventDefault();
  });
  // capture: runs before a row's own click handler (which used to open the entry on one click)
  document.addEventListener('click', (e) => {
    if (e.button !== 0 || !UI.book) return;
    const tr = e.target.closest && e.target.closest('#main tbody tr'); if (!tr) return;
    const t = txnOfRow(tr); if (!t) return;
    const mod = e.ctrlKey || e.metaKey, link = isLink(e.target);
    if (link && !mod && !e.shiftKey) return;            // a plain click on a link or control does what it always did
    if (link && link.matches('input, select, textarea, label, button, .rcp-box, .rcp-grp, td.sel-col')) return;   // tick boxes keep their own meaning
    if (e.detail === 0 && !mod && !e.shiftKey) return;   // Enter on the row link: open
    e.preventDefault(); e.stopPropagation();
    if (st.key !== screenKey()) { st.key = screenKey(); st.ids.clear(); st.anchor = ''; }
    const id = rowId(tr, t), all = rows(), ids = all.map((r) => r.id);
    if (e.shiftKey && st.anchor && ids.includes(st.anchor)) {
      const a = ids.indexOf(st.anchor), z = ids.indexOf(id);
      if (!mod) st.ids.clear();
      ids.slice(Math.min(a, z), Math.max(a, z) + 1).forEach((x) => st.ids.add(x));
    } else if (mod) {
      if (st.ids.has(id)) st.ids.delete(id); else st.ids.add(id);
      st.anchor = id;
    } else { st.ids.clear(); st.ids.add(id); st.anchor = id; }
    paint();
  }, true);
  document.addEventListener('dblclick', (e) => {
    const tr = e.target.closest && e.target.closest('#main tbody tr'); if (!tr || !txnOfRow(tr)) return;
    if (e.target.closest('a[href]:not(.row-link), button, input, select, textarea, label')) return;
    if (window.getSelection) { const s = window.getSelection(); if (s && !s.isCollapsed) s.removeAllRanges(); }
    e.preventDefault(); RS.open(tr);
  });

  /* ---------- keyboard ---------- */
  window.addEventListener('keydown', (e) => {
    if (!UI.book || e.isComposing || typing(e.target) || document.querySelector('.modal-backdrop, .palette-backdrop, .ctx-menu')) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.shiftKey && !e.altKey && (e.key === 'a' || e.key === 'A')) {
      const all = rows(); if (!all.length) return;   // a screen without rows keeps the browser's Select all
      if (document.querySelector('#main [data-sel]') && e.target.closest && e.target.closest('#tx-bulktable')) return;   // the list's own Ctrl+A (all matching rows)
      e.preventDefault(); e.stopPropagation();
      if (st.key !== screenKey()) st.key = screenKey();
      all.forEach((r) => st.ids.add(r.id)); paint();
      UI.toast('Selected ' + all.length + ' row' + (all.length === 1 ? '' : 's') + '.');
      return;
    }
    if (e.key === 'Delete' && !mod && !e.altKey && !e.shiftKey && RS.selected().length && !(e.target.closest && e.target.closest('#tx-bulktable'))) { e.preventDefault(); e.stopPropagation(); RS.del(); return; }
    if (e.shiftKey && !mod && !e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && UI.keys && UI.keys.cursor) {
      const cur = document.querySelector('#main tr.kb-row'), all = rows(), ids = all.map((r) => r.id);
      const at = cur ? all.findIndex((r) => r.tr === cur) : -1; if (at < 0) return;
      e.preventDefault(); e.stopPropagation();
      if (st.key !== screenKey()) { st.key = screenKey(); st.ids.clear(); }
      if (!st.anchor || !ids.includes(st.anchor)) st.anchor = ids[at];
      const next = Math.max(0, Math.min(all.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)));
      const a = ids.indexOf(st.anchor);
      st.ids.clear(); ids.slice(Math.min(a, next), Math.max(a, next) + 1).forEach((x) => st.ids.add(x));
      all[next].tr.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));   // the row cursor follows (ui-keys)
      all[next].tr.scrollIntoView({ block: 'nearest' });
      paint();
    }
  }, true);

  // Esc with rows selected clears them and does not also go Back (ui-keys asks escLocal first)
  if (UI.keys && UI.keys.escLocal) UI.keys.escLocal.push(() => { if (!st.ids.size || !RS.selected().length) return false; RS.clear(); return true; });
  // after every screen render: re-apply the highlight (same screen) or start fresh (another screen)
  if (UI.keys && UI.keys.hooks) UI.keys.hooks.push(() => paint(false));
})();
