/* VaultBook 1.51.0: menu bar (File ... Help) and icon toolbar across the top (1.71: the toolbar is the person's choice). Every item opens a screen that already
 * exists; the side menu is now a View choice. Icons are taken from the side menu links so there is one icon set. */
(function () {
  'use strict';
  const UI = OB.ui, esc = OB.util.esc, $ = (id) => document.getElementById(id);
  const content = document.querySelector('.content'), topbar = content && content.querySelector('.topbar');
  if (!topbar) return;
  /* once, on the first start with the menu bar: the side menu steps aside (View brings it back) */
  if (!OB.prefs.get('menubarSeen')) { OB.prefs.set('menubarSeen', true); OB.prefs.set('sidebarCollapsed', true); }
  const click = (id) => () => $(id).click();
  const cmd = (m) => () => document.querySelector('.cmdbar [data-menu="' + m + '"]').click();
  const sideOff = () => document.documentElement.classList.contains('sidebar-collapsed');
  /* the strip of open-window tabs under the toolbar; the Window menu still lists every open screen while it is hidden */
  const tabsOff = () => !OB.windows || OB.windows.layout === 'off' || OB.windows.layout === 'taskbar';
  const toggleTabs = () => {
    const W = OB.windows; if (!W || !W.setLayout) return;
    const map = tabsOff() ? { off: 'tabs', taskbar: 'both' } : { tabs: 'off', both: 'taskbar' };
    W.setLayout(map[W.layout] || (tabsOff() ? 'tabs' : 'off'));
  };
  const tabsItem = () => [tabsOff() ? 'Show the window tabs' : 'Hide the window tabs', toggleTabs];
  /* the icon toolbar and the function-key panel can each be hidden from View, for a calmer screen */
  const tbOff = () => OB.prefs.get('toolbar') === false;
  const applyTb = () => document.documentElement.classList.toggle('toolbar-off', tbOff());
  applyTb();
  const tbItem = () => [tbOff() ? 'Show the toolbar' : 'Hide the toolbar', () => { OB.prefs.set('toolbar', tbOff()); applyTb(); }];
  const fkItem = () => [UI.fkeysVisible && !UI.fkeysVisible() ? 'Show the function-key panel' : 'Hide the function-key panel', () => { OB.prefs.set('fkeys', !(UI.fkeysVisible && UI.fkeysVisible())); if (UI.applyFkeys) UI.applyFkeys(); }];
  const SEP = null;
  /* [label, href or function, shortcut shown] */
  const MENUS = {
    File: () => [['Open or switch company', click('btn-switch')], SEP, ['Backup and restore', '#/settings?tab=backup'], ['Import from QuickBooks', '#/migrate'], ['Export to QuickBooks Desktop', '#/qbd/export'], ['Import statement', '#/pdfimport'],
      ['Import', cmd('O'), 'Alt+O'], ['Export', cmd('X'), 'Alt+X'], SEP, ['Print', cmd('P'), 'Alt+P'], SEP, ['Lock company', $('btn-lock').hidden ? '' : click('btn-lock')], ['Settings', '#/settings']],
    Edit: () => [['Search or go to', () => UI.openPalette(), 'Ctrl+K'], ['Find transactions', '#/find'], SEP, ['Change the period', click('st-period'), 'Alt+F2'], ['New', click('st-new'), 'F10']],
    View: () => [['Home', '#/dashboard'], ['Gateway', '#/gateway'], ['Calendar', '#/calendar'], ['Company Snapshot', '#/snapshot'], SEP,
      [sideOff() ? 'Show the side menu' : 'Hide the side menu', click('nav-toggle'), 'Ctrl+\\'], tabsItem(), tbItem(), ['Customize the toolbar…', () => customizeTools()], fkItem(), [$('theme-toggle').getAttribute('aria-label'), click('theme-toggle')]],
    Lists: () => [['Chart of accounts', '#/accounts'], ['Products & services', '#/items'], ['Customers', '#/customers'], ['Vendors', '#/vendors'], ['Classes', '#/classes'], SEP, ['Recurring', '#/recurring'], ['Bank rules', '#/rules']],
    Company: () => [['Calendar', '#/calendar'], ['Doc Center', '#/docs'], ['Budgets', '#/budgets'], SEP, ['Company Snapshot', '#/snapshot'], ['Claude', '#/claude'], ['Lists and settings', () => UI.gearMenu && UI.gearMenu(), 'Ctrl+Alt+L']],
    Customers: () => [['Customers', '#/customers'], ['Invoices', '#/transactions?type=invoice'], SEP, ['Create invoice', '#/txn/new?type=invoice', 'F8'], ['Receive payment', '#/txn/new?type=payment'],
      ['Sales receipt', '#/txn/new?type=salesReceipt'], ['Estimate', '#/txn/new?type=estimate'], ['Credit memo', '#/txn/new?type=creditMemo'], SEP, ['A/R aging', '#/report/araging']],
    Vendors: () => [['Vendors', '#/vendors'], ['Bills', '#/transactions?type=bill'], SEP, ['Enter bill', '#/txn/new?type=bill'], ['Pay bills', '#/txn/new?type=billPayment', 'Alt+F9'], ['Write check', '#/txn/new?type=check'],
      ['Record expense', '#/txn/new?type=expense', 'F5'], ['Purchase order', '#/txn/new?type=purchaseOrder'], SEP, ['1099 setup', '#/1099'], ['A/P aging', '#/report/apaging']],
    Employees: () => [['Paystubs to journal', '#/payroll'], ['Payroll settings', '#/payroll?tab=settings']],
    Banking: () => [['Bank feed', '#/bankfeed'], ['Import statement', '#/pdfimport'], SEP, ['Make deposit', '#/txn/new?type=deposit'], ['Transfer', '#/txn/new?type=transfer'], ['Write check', '#/txn/new?type=check'], SEP,
      ['Reconcile', '#/reconcile'], ['Bank rules', '#/rules'], ['Registers', '#/vreg/sales'], ['Transactions', '#/transactions']],
    Accountant: () => [['Close the books', '#/close'], ['Reclassify', '#/reclassify'], ['Journal entry', '#/txn/new?type=journal'], ['Paste entries', '#/paste'], SEP,
      ['QuickBooks Desktop', '#/qbd'], ['Send by date', '#/qbsend?tab=date'], ['Months & send', '#/qbsend?tab=months'], ['Match QuickBooks', '#/qbd/match'], ['Update QuickBooks', '#/qbd/update'], ['Export whole company (.iif)', '#/qbd/export'], ['Tie-out report', '#/qbd/tieout']],
    Reports: () => [['Report center', '#/reports'], SEP, ['Profit and loss', '#/report/pnl'], ['Balance sheet', '#/report/bs'], SEP, ['A/R aging', '#/report/araging'], ['A/P aging', '#/report/apaging'],
      ['General ledger', '#/report/gl'], ['Trial balance', '#/report/tb'], ['Journal', '#/report/journal']],
    Window: () => (OB.windows ? OB.windows.list : []).map((w) => [(w.id === OB.windows.activeId ? '✓ ' : '') + (w.title || w.hash), () => OB.windows.focus(w.id), '', w.id])
      .concat([SEP, ['Close the other screens', () => OB.windows.closeOthers(OB.windows.activeId)], tabsItem()]),
    Help: () => [['Keyboard shortcuts', () => UI.showShortcuts(), 'F1']]
  };
  /* an item is left out when its feature is switched off for this company (the side menu link is hidden) */
  const off = (href) => { const a = typeof href === 'string' && document.querySelector('#sidebar a[href="' + href + '"]'); return a && a.hidden; };

  const bar = document.createElement('nav');
  bar.id = 'mbar'; bar.className = 'mbar'; bar.setAttribute('aria-label', 'Menu bar'); bar.dataset.testid = 'menubar';
  bar.innerHTML = Object.keys(MENUS).map((n) => `<div class="mb-item"><button type="button" class="mb-top" aria-haspopup="menu" aria-expanded="false">${n}</button></div>`).join('') + '<span class="mb-co" id="mb-co"></span>';
  content.insertBefore(bar, topbar);
  const co = $('company-name'), setCo = () => { $('mb-co').textContent = co.textContent; };
  new MutationObserver(setCo).observe(co, { childList: true, characterData: true, subtree: true }); setCo();

  let runs = [];
  const tops = () => Array.from(bar.querySelectorAll('.mb-top'));
  const close = () => { const m = bar.querySelector('.mb-menu'); if (m) m.remove(); tops().forEach((b) => b.setAttribute('aria-expanded', 'false')); };
  const open = (btn, focus) => {
    close(); runs = [];
    const items = MENUS[btn.textContent]().filter((it) => !it || (it[1] && !off(it[1])));
    const m = document.createElement('div'); m.className = 'mb-menu'; m.setAttribute('role', 'menu'); m.setAttribute('aria-label', btn.textContent); m.setAttribute('data-overlay', '');
    m.innerHTML = items.map((it, i) => {
      if (!it) return i && items[i - 1] && i < items.length - 1 ? '<hr>' : '';
      const inner = `<span>${esc(it[0])}</span>${it[2] ? `<kbd>${esc(it[2])}</kbd>` : ''}`;
      if (typeof it[1] === 'string') return `<a role="menuitem" href="${esc(it[1])}">${inner}</a>`;
      runs.push(it[1]); return `<button type="button" role="menuitem" data-run="${runs.length - 1}"${it[3] ? ` data-win="${esc(it[3])}"` : ''}>${inner}</button>`;
    }).join('');
    btn.parentNode.appendChild(m); btn.setAttribute('aria-expanded', 'true');
    if (focus) { const f = m.querySelector('[role=menuitem]'); if (f) f.focus(); }
  };
  bar.addEventListener('click', (e) => {
    const top = e.target.closest('.mb-top'), it = e.target.closest('[role=menuitem]');
    if (top) { if (top.getAttribute('aria-expanded') === 'true') close(); else open(top); return; }
    if (!it) return;
    const run = it.dataset.run ? runs[+it.dataset.run] : null; close();
    if (run) { e.preventDefault(); setTimeout(run, 0); }   // after this click has finished, so a menu the action opens is not closed by it
  });
  bar.addEventListener('mouseover', (e) => { const top = e.target.closest('.mb-top'); if (top && bar.querySelector('.mb-menu') && top.getAttribute('aria-expanded') !== 'true') open(top); });
  document.addEventListener('click', (e) => { if (!bar.contains(e.target)) close(); });
  window.addEventListener('hashchange', close);
  bar.addEventListener('keydown', (e) => {
    const t = tops(), cur = e.target.closest('.mb-item'), i = t.indexOf(cur && cur.querySelector('.mb-top')), m = bar.querySelector('.mb-menu'), inMenu = !!e.target.closest('.mb-menu');
    const step = (d) => { const n = t[(i + d + t.length) % t.length]; if (m) open(n, true); else n.focus(); };
    if (e.key === 'ArrowRight') step(1); else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'Escape' && m) { close(); t[i].focus(); }
    else if (!inMenu && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) open(t[i], true);
    else if (inMenu && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { const its = Array.from(m.querySelectorAll('[role=menuitem]')), k = its.indexOf(e.target); its[(k + (e.key === 'ArrowDown' ? 1 : -1) + its.length) % its.length].focus(); }
    else return;
    e.preventDefault(); e.stopPropagation();
  });

  /* ---------- icon toolbar (1.71: the person picks the buttons, their order and dividers) ---------- */
  /* every shortcut the toolbar can hold: [label, href, fallback icon when the side menu has no link for it] */
  const PLUS = '<path d="M5.5 2.8h6l3.5 3.5v10.9h-9.5z"/><path d="M10 9v5.5M7.3 11.8h5.4"/>';
  const CATALOG = [['Home', '#/dashboard'], ['Gateway', '#/gateway'], ['Calendar', '#/calendar'], ['Snapshot', '#/snapshot'],
    ['Customers', '#/customers'], ['Invoices', '#/transactions?type=invoice'], ['Create invoice', '#/txn/new?type=invoice', PLUS], ['Receive payment', '#/txn/new?type=payment', PLUS],
    ['Vendors', '#/vendors'], ['Bills', '#/transactions?type=bill'], ['Enter bill', '#/txn/new?type=bill', PLUS], ['Pay bills', '#/txn/new?type=billPayment', PLUS], ['Record expense', '#/txn/new?type=expense', PLUS], ['Write check', '#/txn/new?type=check', PLUS],
    ['Payroll', '#/payroll'], ['1099 setup', '#/1099'],
    ['Bank feed', '#/bankfeed'], ['Import statement', '#/pdfimport'], ['Reconcile', '#/reconcile'], ['Bank rules', '#/rules'], ['Transactions', '#/transactions'], ['Make deposit', '#/txn/new?type=deposit', PLUS], ['Transfer', '#/txn/new?type=transfer', PLUS],
    ['Chart of accounts', '#/accounts'], ['Products', '#/items'], ['Classes', '#/classes'], ['Recurring', '#/recurring'], ['Budgets', '#/budgets'],
    ['Reports', '#/reports'], ['Profit and loss', '#/report/pnl', '<path d="M4 16.5V9M8.5 16.5V4M13 16.5v-6M17 16.5H3"/>'], ['Balance sheet', '#/report/bs', '<path d="M10 3v14M4 6h12M5 6l-2 5h4zM15 6l-2 5h4zM7 17h6"/>'],
    ['Close books', '#/close'], ['Journal entry', '#/txn/new?type=journal', PLUS], ['Reclassify', '#/reclassify'], ['Paste entries', '#/paste'], ['Find', '#/find', '<circle cx="9" cy="9" r="5.5"/><path d="M13 13l4 4"/>'],
    ['Docs', '#/docs'], ['Claude', '#/claude', '<path d="M4 4.5h12v8.5H9.5L6 16v-3H4z"/><path d="M7 7.7h6M7 10h4"/>'], ['Send to QBD', '#/qbsend?tab=date'], ['QuickBooks Desktop', '#/qbd'], ['Import from QuickBooks', '#/migrate'], ['Backup', '#/settings?tab=backup'], ['Settings', '#/settings']];
  const DIV = '|';
  const DEFAULT_TOOLS = ['#/dashboard', '#/calendar', DIV, '#/customers', '#/vendors', '#/payroll', DIV, '#/bankfeed', '#/reports', '#/reconcile', '#/close', DIV,
    '#/paste', '#/docs', '#/snapshot', DIV, '#/qbsend?tab=date', '#/settings?tab=backup'];
  const byHref = (h) => CATALOG.find((c) => c[1] === h);
  /* the saved choice, cleaned: unknown shortcuts and repeats dropped, no divider at either end or two in a row */
  const tidy = (list) => {
    const out = [];
    (Array.isArray(list) ? list : []).forEach((h) => { if (h === DIV ? out.length && out[out.length - 1] !== DIV : byHref(h) && out.indexOf(h) < 0) out.push(h); });
    while (out[out.length - 1] === DIV) out.pop();
    return out;
  };
  const toolList = () => { const v = OB.prefs.get('toolbarItems'); return Array.isArray(v) ? tidy(v) : DEFAULT_TOOLS.slice(); };
  const iconFor = (c) => {
    const h = c[1], q = (sel) => document.querySelector('#sidebar a[href' + sel + '] svg');
    const s = q('="' + h + '"') || q('="' + h.split('?')[0] + '"') || q('^="' + h.split('?')[0] + '?"');   // the side link may open another tab of the same screen
    return s ? s.outerHTML : `<svg viewBox="0 0 20 20" aria-hidden="true">${c[2] || '<rect x="3.5" y="3.5" width="13" height="13" rx="2"/>'}</svg>`;
  };
  const tb = document.createElement('div');
  tb.id = 'tbar'; tb.className = 'tbar'; tb.setAttribute('role', 'toolbar'); tb.setAttribute('aria-label', 'Main toolbar'); tb.dataset.testid = 'toolbar';
  topbar.insertBefore(tb, topbar.firstChild);
  /* the button that opens the editor sits outside the strip, so it never drops out when the buttons do not fit */
  const tbEdit = document.createElement('button');
  tbEdit.type = 'button'; tbEdit.id = 'tbar-edit'; tbEdit.className = 'tbar-edit'; tbEdit.dataset.testid = 'toolbar-customize';
  tbEdit.title = 'Customize the toolbar: add, remove or reorder buttons'; tbEdit.setAttribute('aria-label', 'Customize the toolbar');
  tbEdit.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M4 10h12M4 14h7"/><path d="M15 12.5v5M12.5 15h5"/></svg>';
  tb.after(tbEdit);
  const name = (h) => h.slice(2).split(/[/?]/)[0];
  const mark = () => { const cur = location.hash || '#/dashboard', n = name(cur); tb.querySelectorAll('a').forEach((a) => { const h = a.getAttribute('href'); if (/^#\/txn\//.test(h) ? cur === h : name(h) === n) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }); };
  const drawTools = () => {
    tb.innerHTML = toolList().map((h) => { if (h === DIV) return '<i aria-hidden="true"></i>'; const c = byHref(h); return `<a href="${esc(h)}" draggable="true">${iconFor(c)}<span>${esc(c[0])}</span></a>`; }).join('');
    mark();
  };
  const saveTools = (list) => { const t = tidy(list); OB.prefs.set('toolbarItems', JSON.stringify(t) === JSON.stringify(DEFAULT_TOOLS) ? null : t); drawTools(); };
  drawTools();
  window.addEventListener('hashchange', mark);

  /* drag a button along the toolbar to move it; the editor does the same with the keyboard */
  let dragHref = null;
  tb.addEventListener('dragstart', (e) => { const a = e.target.closest && e.target.closest('a'); if (!a) return; dragHref = a.getAttribute('href'); a.classList.add('tb-dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragHref); });
  tb.addEventListener('dragover', (e) => { if (!dragHref) return; e.preventDefault(); const a = e.target.closest('a'); tb.querySelectorAll('.tb-drop').forEach((x) => { if (x !== a) x.classList.remove('tb-drop'); }); if (a && a.getAttribute('href') !== dragHref) a.classList.add('tb-drop'); });
  tb.addEventListener('drop', (e) => {
    if (!dragHref) return; e.preventDefault();
    const a = e.target.closest('a'), to = a && a.getAttribute('href'), list = toolList();
    if (to && to !== dragHref) {
      const from = list.indexOf(dragHref); list.splice(from, 1);
      const r = a.getBoundingClientRect(), after = e.clientX > r.left + r.width / 2;
      list.splice(list.indexOf(to) + (after ? 1 : 0), 0, dragHref); saveTools(list);
    }
  });
  tb.addEventListener('dragend', () => { dragHref = null; tb.querySelectorAll('.tb-dragging,.tb-drop').forEach((x) => x.classList.remove('tb-dragging', 'tb-drop')); });

  /* right-click a button: remove it, or open the editor */
  const tbMenu = (x, y, href) => {
    document.querySelectorAll('.tb-ctx').forEach((n) => n.remove());
    const c = href && byHref(href), m = document.createElement('div');
    m.className = 'tb-ctx mb-menu'; m.setAttribute('role', 'menu'); m.setAttribute('aria-label', 'Toolbar');
    m.innerHTML = (c ? `<button type="button" role="menuitem" data-k="remove"><span>Remove “${esc(c[0])}” from the toolbar</span></button>` : '')
      + '<button type="button" role="menuitem" data-k="edit"><span>Customize the toolbar…</span></button><button type="button" role="menuitem" data-k="reset"><span>Reset the toolbar to default</span></button>'
      + '<hr><button type="button" role="menuitem" data-k="hide"><span>Hide the toolbar</span></button>';
    document.body.appendChild(m);
    const r = m.getBoundingClientRect();
    m.style.position = 'fixed'; m.style.left = Math.min(x, innerWidth - r.width - 6) + 'px'; m.style.top = Math.min(y, innerHeight - r.height - 6) + 'px';
    const done = () => { m.remove(); document.removeEventListener('mousedown', onDoc, true); document.removeEventListener('keydown', onEsc, true); };
    const onDoc = (e) => { if (!m.contains(e.target)) done(); };
    const onEsc = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(); } };
    document.addEventListener('mousedown', onDoc, true); document.addEventListener('keydown', onEsc, true);
    m.addEventListener('click', (e) => {
      const b = e.target.closest('[data-k]'); if (!b) return; done();
      if (b.dataset.k === 'remove') saveTools(toolList().filter((h) => h !== href));
      else if (b.dataset.k === 'edit') customizeTools();
      else if (b.dataset.k === 'reset') saveTools(DEFAULT_TOOLS);
      else { OB.prefs.set('toolbar', false); applyTb(); }
    });
    const f = m.querySelector('[role=menuitem]'); if (f) f.focus();
  };
  tb.addEventListener('contextmenu', (e) => { e.preventDefault(); const a = e.target.closest('a'); tbMenu(e.clientX, e.clientY, a && a.getAttribute('href')); });
  tbEdit.addEventListener('click', () => customizeTools());

  /* the editor: the buttons in order (drag, or ↑ ↓ to move, × to remove), a list to add from, a divider, and Reset */
  function customizeTools() {
    const row = (h) => { const c = h === DIV ? null : byHref(h), label = c ? c[0] : 'Divider';
      return `<li class="tb-row${c ? '' : ' tb-div'}" data-h="${esc(h)}" draggable="true"><span class="tb-grip" aria-hidden="true">⋮⋮</span>${c ? iconFor(c) : '<span class="tb-divline" aria-hidden="true"></span>'}<span class="tb-name">${esc(label)}</span>
        <button type="button" class="btn small ghost" data-mv="-1" aria-label="Move ${esc(label)} up (left on the toolbar)">↑</button><button type="button" class="btn small ghost" data-mv="1" aria-label="Move ${esc(label)} down (right on the toolbar)">↓</button>
        <button type="button" class="btn small ghost" data-rm aria-label="Remove ${esc(label)}">×</button></li>`; };
    const html = `<p class="muted small">Pick the buttons for the toolbar. Drag a row (or use ↑ ↓) to change the order; the top of the list is the left of the toolbar. You can also drag buttons on the toolbar itself, or right-click one to remove it.</p>
      <ol class="tb-list" id="tb-list" data-testid="toolbar-list">${toolList().map(row).join('')}</ol>
      <p class="tb-empty muted small" hidden>No buttons. The toolbar will be empty until you add some.</p>
      <div class="tb-add"><label for="tb-pick">Add a button</label><select id="tb-pick" data-testid="toolbar-pick"></select>
        <button type="button" class="btn small" id="tb-addbtn" data-testid="toolbar-add">Add</button><button type="button" class="btn small ghost" id="tb-adddiv" data-testid="toolbar-add-divider">Add divider</button></div>`;
    return UI.modal({ title: 'Customize the toolbar', html, cls: 'tb-modal', onMount: (m) => {
      const list = m.querySelector('#tb-list'), pick = m.querySelector('#tb-pick');
      const cur = () => [...list.children].map((li) => li.dataset.h);
      const sync = () => {
        const have = cur(), left = CATALOG.filter((c) => have.indexOf(c[1]) < 0);
        pick.innerHTML = left.length ? left.map((c) => `<option value="${esc(c[1])}">${esc(c[0])}</option>`).join('') : '<option value="">Every button is on the toolbar</option>';
        pick.disabled = m.querySelector('#tb-addbtn').disabled = !left.length;
        m.querySelector('.tb-empty').hidden = have.some((h) => h !== DIV);
      };
      const add = (h) => { list.insertAdjacentHTML('beforeend', row(h)); sync(); list.lastElementChild.scrollIntoView({ block: 'nearest' }); };
      m.querySelector('#tb-addbtn').addEventListener('click', () => { if (pick.value) add(pick.value); pick.focus(); });
      m.querySelector('#tb-adddiv').addEventListener('click', () => add(DIV));
      list.addEventListener('click', (e) => {
        const li = e.target.closest('li'); if (!li) return;
        if (e.target.closest('[data-rm]')) { const nx = li.nextElementSibling || li.previousElementSibling; li.remove(); sync(); const f = nx ? nx.querySelector('[data-rm]') : pick; if (f) f.focus(); return; }
        const mv = e.target.closest('[data-mv]'); if (!mv) return;
        const to = +mv.dataset.mv < 0 ? li.previousElementSibling : li.nextElementSibling; if (!to) return;
        if (+mv.dataset.mv < 0) to.before(li); else to.after(li); mv.focus();
      });
      let drag = null;
      list.addEventListener('dragstart', (e) => { drag = e.target.closest('li'); if (!drag) return; drag.classList.add('tb-dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', drag.dataset.h); });
      list.addEventListener('dragover', (e) => {
        if (!drag) return; e.preventDefault();
        const li = e.target.closest('li'); if (!li || li === drag) return;
        const r = li.getBoundingClientRect(); if (e.clientY > r.top + r.height / 2) li.after(drag); else li.before(drag);
      });
      list.addEventListener('drop', (e) => { if (drag) e.preventDefault(); });
      list.addEventListener('dragend', () => { if (drag) drag.classList.remove('tb-dragging'); drag = null; });
      sync();
    }, actions: [{ label: 'Reset to default', value: 'reset' }, { label: 'Cancel', value: null }, { label: 'Save', primary: true, collect: (m) => [...m.querySelectorAll('#tb-list li')].map((li) => li.dataset.h) }] })
      .then((v) => { if (!v) return; saveTools(v === 'reset' ? DEFAULT_TOOLS : v); if (tbOff()) { OB.prefs.set('toolbar', true); applyTb(); } });
  }
  UI.customizeToolbar = customizeTools;
  UI.toolbarItems = toolList;
})();
