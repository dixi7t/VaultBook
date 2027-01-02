/* OfflineBooks US — classes, budgets and 1099 setup screens. */
(function () {
  'use strict';
  const U = OB.util, S = OB.schema, R = OB.reports, UI = OB.ui, esc = U.esc;
  const routes = UI.routes;

  /* =============== Classes =============== */
  UI.classOptions = (selected, opts) => {
    opts = opts || {};
    const b = UI.book;
    return (opts.blank !== false ? `<option value="">${esc(opts.blankLabel || '—')}</option>` : '') +
      b.sortedClasses((c) => c.active !== false || c.id === selected).map((c) => `<option value="${esc(c.id)}"${c.id === selected ? ' selected' : ''}>${esc(b.classFullName(c.id))}${c.active === false ? ' (inactive)' : ''}</option>`).join('');
  };
  UI.editClass = (c, pre) => {
    const b = UI.book;
    const parents = b.sortedClasses((x) => !c || x.id !== c.id);
    return UI.modal({
      title: c ? 'Edit class' : 'New class',
      html: `<div class="form-grid"><label class="field span2"><span>Name</span><input id="cl-name" maxlength="80" value="${esc(c ? c.name : pre || '')}"></label>
        <label class="field span2"><span>Sub-class of (optional)</span><select id="cl-parent"><option value="">— None (top level) —</option>${parents.map((x) => `<option value="${esc(x.id)}"${c && c.parentId === x.id ? ' selected' : ''}>${esc(b.classFullName(x.id))}</option>`).join('')}</select></label>
        <label class="field span2"><span>Description (optional)</span><input id="cl-desc" maxlength="200" value="${esc(c ? c.description || '' : '')}"></label>
        ${c ? `<label class="check span2"><input type="checkbox" id="cl-active" ${c.active !== false ? 'checked' : ''}> Active (inactive classes can’t be chosen on new transactions)</label>` : ''}</div>`,
      actions: [{ label: 'Cancel', value: null }, { label: 'Save', primary: true, collect: (m) => ({ id: c ? c.id : '', name: m.querySelector('#cl-name').value, parentId: m.querySelector('#cl-parent').value, description: m.querySelector('#cl-desc').value, active: c ? m.querySelector('#cl-active').checked : undefined }) }]
    }).then((v) => v ? b.saveClass(v).then((x) => { UI.toast('Class saved.'); return x; }, (e) => { UI.error(e); return UI.editClass(c ? Object.assign({}, c, v) : null, v.name); }) : null);
  };
  routes.classes = (el) => {
    const b = UI.book, on = !!b.company.useClasses;
    const yStart = U.fiscalYearStart(U.today(), b.company.fiscalYearStartMonth);
    const usage = {};
    b.posted().forEach((t) => t.splits.forEach((s) => { if (s.classId && t.date >= yStart && S.isPL(b.accById[s.accountId] && b.accById[s.accountId].type)) { usage[s.classId] = usage[s.classId] || { inc: 0, exp: 0 }; const a = b.accById[s.accountId]; if (S.TYPE[a.type].cls === 'income') usage[s.classId].inc -= s.amount; else usage[s.classId].exp += s.amount; } }));
    const list = b.sortedClasses();
    const depth = (c) => { let d = 0, p = c.parentId ? b.classById[c.parentId] : null; while (p && d < 10) { d++; p = p.parentId ? b.classById[p.parentId] : null; } return d; };
    el.innerHTML = UI.page('Classes', `<button class="btn primary" id="cl-new">+ New class</button>`, `
      ${on ? '' : `<div class="banner info"><strong>Class tracking is off.</strong> Turn it on to add a Class field to every transaction line, then run Profit and Loss by Class and filter any report by class. <button class="btn small" id="cl-on">Turn on class tracking</button> <a href="#/settings?tab=features" class="small">All features</a></div>`}
      ${list.length ? `<table class="data"><thead><tr><th>Class</th><th>Description</th><th class="num">Income (FY to date)</th><th class="num">Expenses (FY to date)</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>
        ${list.map((c) => { const u = usage[c.id] || { inc: 0, exp: 0 }; return `<tr class="${c.active === false ? 'muted' : ''}"><td style="padding-left:${0.7 + depth(c) * 1.3}rem">${depth(c) ? '<span class="muted">↳</span> ' : ''}<a href="#/report/pnl?${UI.qs({ class: c.id })}">${esc(c.name)}</a></td><td>${esc(c.description || '')}</td>
          <td class="num">${UI.money(u.inc, { blankZero: true })}</td><td class="num">${UI.money(u.exp, { blankZero: true })}</td><td>${c.active === false ? '<span class="badge">Inactive</span>' : '<span class="badge ok">Active</span>'}</td>
          <td class="actions-cell"><button class="btn ghost small" data-edit="${esc(c.id)}">Edit</button><a class="btn ghost small" href="#/report/pnl?${UI.qs({ class: c.id })}">P&amp;L</a></td></tr>`; }).join('')}</tbody></table>`
      : UI.empty('Classes track income and expenses by department, location, product line or job — for example “Retail”, “Online” and “Wholesale”.', '<button class="btn primary" id="cl-new2">Create your first class</button>')}`,
    'Tag transaction lines with a class, then see <a href="#/report/pnlclass">Profit and Loss by Class</a> or filter any report.');
    const nw = () => UI.editClass(null).then((x) => { if (x) UI.render(); });
    el.querySelector('#cl-new').addEventListener('click', nw);
    const n2 = el.querySelector('#cl-new2'); if (n2) n2.addEventListener('click', nw);
    const onb = el.querySelector('#cl-on'); if (onb) onb.addEventListener('click', () => b.saveCompany({ useClasses: true }).then(() => { UI.toast('Class tracking is on. Transaction lines now have a Class column.'); UI.render(); }, UI.error));
    el.querySelectorAll('[data-edit]').forEach((x) => x.addEventListener('click', () => UI.editClass(b.classById[x.dataset.edit]).then((y) => { if (y) UI.render(); })));
  };

  /* =============== Budgets =============== */
  const PL_GROUPS = [['income', 'Income'], ['cogs', 'Cost of Goods Sold'], ['expense', 'Expenses'], ['oi', 'Other Income'], ['oe', 'Other Expenses']];
  const budgetTotals = (b, bud) => {
    const t = { income: 0, cogs: 0, expense: 0, oi: 0, oe: 0 };
    Object.keys(bud.amounts).forEach((id) => { const a = b.accById[id]; if (a && t[a.type] !== undefined) t[a.type] += U.sum(bud.amounts[id]); });
    t.net = t.income - t.cogs - t.expense + t.oi - t.oe;
    return t;
  };
  const fyLabel = (b, fyStart) => {
    const end = U.addDays(U.addMonths(fyStart, 12), -1);
    return fyStart.slice(5) === '01-01' ? 'FY ' + fyStart.slice(0, 4) : 'FY ' + U.monthLabel(fyStart) + ' – ' + U.monthLabel(end);
  };
  const budgetsOff = (el) => UI.featureOff(el, 'budgets', 'Budgets', 'Budgets set monthly targets for income and expense accounts, and Budget vs. Actuals compares them with your results.');
  routes.budgets = (el) => {
    const b = UI.book, list = b.activeBudgets();
    if (!b.feature('budgets')) return budgetsOff(el);
    el.innerHTML = UI.page('Budgets', '<button class="btn primary" id="bd-new">+ New budget</button>', list.length ? `
      <table class="data"><thead><tr><th>Budget</th><th>Fiscal year</th><th>Class</th><th class="num">Income</th><th class="num">Expenses</th><th class="num">Net income</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>
      ${list.map((x) => { const t = budgetTotals(b, x); return `<tr><td><a href="#/budget/${esc(x.id)}">${esc(x.name)}</a></td><td>${esc(fyLabel(b, x.fyStart))}</td><td>${esc(x.classId ? b.classFullName(x.classId) : 'All')}</td>
        <td class="num">${UI.money(t.income + t.oi)}</td><td class="num">${UI.money(t.cogs + t.expense + t.oe)}</td><td class="num">${UI.money(t.net)}</td>
        <td class="actions-cell"><a class="btn ghost small" href="#/budget/${esc(x.id)}">Edit</a><a class="btn ghost small" href="#/report/bva?${UI.qs({ budget: x.id, range: 'custom', from: x.fyStart, to: U.addDays(U.addMonths(x.fyStart, 12), -1), class: x.classId })}">Budget vs. actuals</a><button class="btn ghost small" data-ren="${esc(x.id)}">Rename</button><button class="btn ghost small" data-copy="${esc(x.id)}">Copy</button><button class="btn ghost small" data-del="${esc(x.id)}">Delete</button></td></tr>`; }).join('')}</tbody></table>`
      : UI.empty('A budget sets a monthly target for each income and expense account. Start from zero, from last year’s actual results, or from another budget.', '<button class="btn primary" id="bd-new2">Create your first budget</button>'),
    'Compare plans with results in <a href="#/report/bva">Budget vs. Actuals</a>.');
    const nw = (copyOf) => newBudget(copyOf).then((x) => { if (x) UI.go('#/budget/' + x.id); });
    el.querySelector('#bd-new').addEventListener('click', () => nw());
    const n2 = el.querySelector('#bd-new2'); if (n2) n2.addEventListener('click', () => nw());
    el.querySelectorAll('[data-copy]').forEach((x) => x.addEventListener('click', () => nw(x.dataset.copy)));
    el.querySelectorAll('[data-ren]').forEach((x) => x.addEventListener('click', () => {
      const bud = b.budgets.find((y) => y.id === x.dataset.ren);
      UI.prompt('Rename budget', 'Name', bud.name, { ok: 'Rename' }).then((n) => n && b.saveBudget(Object.assign({}, bud, { name: n })).then(() => { UI.toast('Budget renamed.'); UI.render(); }, UI.error));
    }));
    el.querySelectorAll('[data-del]').forEach((x) => x.addEventListener('click', () => {
      const bud = b.budgets.find((y) => y.id === x.dataset.del);
      UI.confirm('Delete budget', `<p>Delete the budget “${esc(bud.name)}”? Your transactions are not affected.</p>`, { danger: true, ok: 'Delete budget' }).then((ok) => ok && b.deleteBudget(bud.id).then(() => { UI.toast('Budget deleted.'); UI.render(); }));
    }));
  };
  function newBudget(copyOf) {
    const b = UI.book, fys = U.fiscalYearStart(U.today(), b.company.fiscalYearStartMonth);
    const years = [-1, 0, 1, 2].map((k) => U.addMonths(fys, 12 * k));
    const others = b.activeBudgets();
    return UI.modal({
      title: copyOf ? 'Copy budget' : 'New budget',
      html: `<div class="form-grid"><label class="field span2"><span>Name</span><input id="bn-name" maxlength="80" value="${esc(copyOf ? 'Copy of ' + others.find((x) => x.id === copyOf).name : fyLabel(b, fys) + ' budget')}"></label>
        <label class="field"><span>Fiscal year</span><select id="bn-fy">${years.map((y) => `<option value="${y}"${y === fys ? ' selected' : ''}>${esc(fyLabel(b, y))}</option>`).join('')}</select></label>
        <label class="field"><span>Class (optional)</span><select id="bn-class"><option value="">All (company-wide)</option>${UI.classOptions('', { blank: false })}</select></label>
        <fieldset class="span2 cz-types"><legend>Start from</legend>
          <label class="check"><input type="radio" name="bn-src" value="zero" ${copyOf ? '' : 'checked'}> Blank (zeros)</label>
          <label class="check"><input type="radio" name="bn-src" value="actual"> Actual results of the previous fiscal year, month by month</label>
          ${others.length ? `<label class="check"><input type="radio" name="bn-src" value="copy" ${copyOf ? 'checked' : ''}> Another budget: <select id="bn-copy">${others.map((x) => `<option value="${esc(x.id)}"${x.id === copyOf ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>` : ''}
          <label class="field"><span>Then adjust by %</span><input id="bn-pct" inputmode="decimal" value="0" style="max-width:8rem"></label></fieldset></div>`,
      actions: [{ label: 'Cancel', value: null }, { label: 'Create budget', primary: true, collect: (m) => ({ name: m.querySelector('#bn-name').value, fyStart: m.querySelector('#bn-fy').value, classId: m.querySelector('#bn-class').value, src: (m.querySelector('[name="bn-src"]:checked') || {}).value || 'zero', copy: m.querySelector('#bn-copy') ? m.querySelector('#bn-copy').value : '', pct: parseFloat(m.querySelector('#bn-pct').value) || 0 }) }]
    }).then((v) => {
      if (!v) return null;
      let amounts = {};
      if (v.src === 'copy') { const src = b.budgets.find((x) => x.id === v.copy); amounts = U.clone(src.amounts); }
      if (v.src === 'actual') {
        const prev = U.addMonths(v.fyStart, -12);
        for (let k = 0; k < 12; k++) {
          const f = U.addMonths(prev, k), t = U.monthEnd(f);
          const mp = R.plMap(b, b.company.basis, f, t, v.classId ? { cls: R.classFilter(b, v.classId) } : null).values;
          Object.keys(mp).forEach((id) => { (amounts[id] = amounts[id] || new Array(12).fill(0))[k] = mp[id]; });
        }
      }
      if (v.pct) Object.keys(amounts).forEach((id) => { amounts[id] = amounts[id].map((c) => Math.round(c * (1 + v.pct / 100) / 100) * 100); });
      return b.saveBudget({ name: v.name, fyStart: v.fyStart, classId: v.classId, amounts });
    }).catch((e) => { UI.error(e); return null; });
  }

  /* The budget editor (1.93): one working copy of the amounts, shown by month, quarter, single month, 6 months or full year. */
  const BE = OB.budget;
  const MODES = [['months', 'Month by month'], ['quarters', 'Quarter'], ['single', 'Single month'], ['half', '6 months'], ['year', 'Full year']];
  const MODE_HINT = {
    months: 'Type an amount for each month. A yearly amount typed in <strong>Total</strong> spreads evenly over the months.',
    quarters: 'Type one amount per quarter. It is split evenly over its 3 months, so the quarter total stays exactly what you typed.',
    single: 'Only the month you pick changes. The other months stay as they are, which is zero in a blank budget.',
    half: 'Type one amount for the 6 months. It is split evenly over them. The other 6 months do not change.',
    year: 'Type one amount for the year. It is divided over the months with the split you choose.'
  };
  const SPLITS = [['12', 'Evenly by 12 months'], ['q', 'By 4 quarters'], ['m', 'Custom % per month']];
  const readPct = (v) => { v = String(v).trim().replace(/%$/, ''); return v === '' ? 0 : /^[-+]?\d*\.?\d+$/.test(v) && +v >= -100 && +v <= 10000 ? +v : NaN; };

  routes.budget = (el, r) => {
    const b = UI.book, bud = b.budgets.find((x) => x.id === r.id && !x.deleted);
    if (!b.feature('budgets')) return budgetsOff(el);
    if (!bud) { el.innerHTML = UI.page('Budget not found', '', UI.empty('This budget does not exist.', '<a class="btn" href="#/budgets">Back to budgets</a>')); return; }
    const months = BE.range(0, 11).map((k) => U.addMonths(bud.fyStart, k)), lab = (k) => U.monthLabel(months[k]), short = (k) => lab(k).slice(0, 3);
    const accs = BE.accounts(b, bud.amounts), rows = PL_GROUPS.map(([type, label]) => ({ group: type, label, accs: accs.filter((a) => a.type === type) })).filter((g) => g.accs.length);
    const work = {}; accs.forEach((a) => { work[a.id] = (bud.amounts[a.id] || new Array(12).fill(0)).slice(); });
    const view = Object.assign({ mode: 'months', month: 0, half: 0 }, OB.prefs.get('budgetEntry') || {}), splitKey = 'budgetSplit:' + bud.id;
    const split = Object.assign(BE.newSplit(), OB.prefs.get(splitKey) || {}), undo = [];
    const sumOf = (id, ms) => ms.reduce((t, k) => t + work[id][k], 0);
    const cents = (x) => { try { return U.toCents(x || 0); } catch (e) { return NaN; } };
    const columns = () => {
      const all = BE.range(0, 11), q = (i) => BE.range(i * 3, i * 3 + 2), m = view.mode;
      const cols = m === 'months' ? all.map((k) => ({ label: lab(k), months: [k], edit: true })) : m === 'quarters' ? [0, 1, 2, 3].map((i) => ({ label: 'Q' + (i + 1), sub: short(i * 3) + ' – ' + short(i * 3 + 2), months: q(i), edit: true }))
        : m === 'single' ? [{ label: lab(view.month), months: [view.month], edit: true }] : m === 'half' ? [{ label: view.half ? 'H2' : 'H1', sub: short(view.half * 6) + ' – ' + short(view.half * 6 + 5), months: BE.range(view.half * 6, view.half * 6 + 5), edit: true }]
        : [{ label: 'Full year', months: all, edit: true, split: true }].concat([0, 1, 2, 3].map((i) => ({ label: 'Q' + (i + 1), sub: short(i * 3) + ' – ' + short(i * 3 + 2), months: q(i) })));
      return m === 'year' ? cols : cols.concat([{ label: 'Total', months: all, edit: m === 'months', total: true }]);
    };
    const seg = (name, list, cur) => `<div class="sb-seg" role="radiogroup" aria-label="${name}">${list.map(([k, l]) => `<button type="button" role="radio" aria-checked="${String(k) === String(cur)}" data-bd-${name}="${k}">${esc(l)}</button>`).join('')}</div>`;
    const monthOpts = (cur) => months.map((_, k) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(lab(k))}</option>`).join('');
    let cols = columns();

    el.innerHTML = `<div class="page fill bd-page">
      <div class="page-head"><div><a href="#/budgets" class="back">Budgets</a><h1>${esc(bud.name)}</h1><p class="sub">${esc(fyLabel(b, bud.fyStart))}${bud.classId ? ' · Class: ' + esc(b.classFullName(bud.classId)) : ''} · amounts in each account’s normal direction (income and expenses both positive)</p></div>
        <div class="actions"><button type="button" class="btn" id="bd-undo" disabled>Undo</button><button type="button" class="btn" id="bd-copym">Copy month…</button><button type="button" class="btn" id="bd-tools" data-key="j,d">Adjust…</button>
          <div class="menu-wrap"><button type="button" class="btn" id="bd-csv" aria-haspopup="menu" aria-expanded="false">CSV ▾</button><div class="menu" role="menu" hidden><button type="button" role="menuitem" data-csv="import">Import CSV…</button><button type="button" role="menuitem" data-csv="template">Download template</button><button type="button" role="menuitem" data-csv="export">Export this budget</button></div></div>
          <a class="btn" href="#/report/bva?${UI.qs({ budget: bud.id, range: 'custom', from: bud.fyStart, to: U.addDays(U.addMonths(bud.fyStart, 12), -1), class: bud.classId })}">Budget vs. actuals</a>
          <button type="button" class="btn" data-act="close" data-key="l,o">Close</button><button type="button" class="btn primary" id="bd-save" data-key="s">Save</button><span class="form-status" aria-live="off"></span></div></div>
      <div class="bd-entry no-print" id="bd-entry"></div>
      <form id="bd-form" class="scroll-area table-wrap" autocomplete="off"></form></div>`;
    const form = el.querySelector('#bd-form'), entry = el.querySelector('#bd-entry');

    const drawEntry = () => {
      entry.innerHTML = `<div class="bva-row"><span class="bva-l">Enter by</span>${seg('mode', MODES, view.mode)}${view.mode === 'single' ? `<select id="bd-month" aria-label="Month to enter">${monthOpts(view.month)}</select>` : ''}${view.mode === 'half' ? seg('half', [[0, `H1 (${short(0)} – ${short(5)})`], [1, `H2 (${short(6)} – ${short(11)})`]], view.half) : ''}</div>
        ${view.mode !== 'year' ? '' : `<div class="bva-row"><span class="bva-l">Split</span>${seg('split', SPLITS, split.type)}<button type="button" class="btn small" id="bd-resplit">Apply split to all accounts</button></div>
          ${split.type === '12' ? '' : `<div class="bva-row bd-pcts">${split[split.type].map((v, i) => `<label><span>${split.type === 'q' ? 'Q' + (i + 1) : esc(short(i))} %</span><input inputmode="decimal" data-pct="${i}" value="${v}"></label>`).join('')}<span id="bd-pcttot" aria-live="polite"></span></div>`}`}
        <p class="muted small">${MODE_HINT[view.mode]}${view.mode === 'year' ? ' A new split applies to amounts you type from now on; “Apply split to all accounts” divides the existing totals again.' : ''} Arrow keys, Enter and Tab move between the boxes.</p>`;
      pctState();
    };
    const pctState = () => {
      const bad = view.mode === 'year' && (!BE.splitOk(split) || !!entry.querySelector('[data-pct].invalid')), t = entry.querySelector('#bd-pcttot');
      if (t) { t.textContent = `Total ${BE.splitTotal(split)}%` + (bad ? '. It must be exactly 100% before you can enter amounts.' : ''); t.className = bad ? 'warn-text' : 'muted'; }
      const rs = entry.querySelector('#bd-resplit'); if (rs) rs.disabled = bad;
      if (view.mode === 'year') form.querySelectorAll('.bd-in').forEach((x) => { x.disabled = bad; });
    };
    const drawGrid = () => {
      cols = columns();
      const blank = cols.map((c, i) => `<td class="num" data-c="${i}"></td>`).join('');
      form.innerHTML = `<table class="data bd-grid${view.mode === 'months' ? '' : ' bd-few'}"><thead><tr><th class="bd-acc">Account</th>${cols.map((c) => `<th class="num">${esc(c.label)}${c.sub ? `<small>${esc(c.sub)}</small>` : ''}</th>`).join('')}<th><span class="sr-only">Row actions</span></th></tr></thead><tbody>
        ${rows.map((g) => `<tr class="group"><td colspan="${cols.length + 2}">${esc(g.label)}</td></tr>` + g.accs.map((a) => `<tr data-row="${esc(a.id)}" data-type="${g.group}"><td class="bd-acc">${esc(b.accountLabel(a.id))}</td>${cols.map((c, i) => c.edit
          ? `<td class="num"><input class="money bd-in${c.total ? ' bd-tot' : ''}" inputmode="decimal" data-c="${i}" placeholder="0" aria-label="${esc(b.accountLabel(a.id))} ${esc(c.total ? 'total for the year' : c.label)}"></td>` : `<td class="num" data-c="${i}"></td>`).join('')}
          <td class="rm"><div class="menu-wrap"><button type="button" class="btn ghost small icon" data-rowmenu aria-haspopup="menu" aria-label="Row actions for ${esc(a.name)}">⋯</button><div class="menu" role="menu" hidden>
            <button type="button" role="menuitem" data-ra="across">Copy first month across</button><button type="button" role="menuitem" data-ra="spread">Spread total evenly</button><button type="button" role="menuitem" data-ra="clear">Clear row</button></div></div></td></tr>`).join('') +
          `<tr class="subtotal" data-sub="${g.group}"><td class="bd-acc">Total ${esc(g.label)}</td>${blank}<td></td></tr>`).join('')}
        <tr class="grand" data-net><td class="bd-acc">Net income</td>${blank}<td></td></tr>
      </tbody></table>`;
      recalc();
    };
    /** Totals and every box except the one being typed in. */
    const recalc = () => {
      const sums = {}; PL_GROUPS.forEach(([t]) => { sums[t] = cols.map(() => 0); });
      form.querySelectorAll('tr[data-row]').forEach((tr) => {
        const vals = cols.map((c) => sumOf(tr.dataset.row, c.months));
        vals.forEach((v, i) => { sums[tr.dataset.type][i] += v; });
        tr.querySelectorAll('[data-c]').forEach((x) => { const v = vals[+x.dataset.c]; if (x.tagName !== 'INPUT') x.innerHTML = UI.money(v); else if (x !== document.activeElement && !x.classList.contains('invalid')) x.value = v ? U.fmtInput(v) : ''; });
      });
      PL_GROUPS.forEach(([t]) => { form.querySelectorAll(`[data-sub="${t}"] [data-c]`).forEach((td) => { td.innerHTML = UI.money(sums[t][+td.dataset.c]); }); });
      form.querySelectorAll('[data-net] [data-c]').forEach((td) => { const k = +td.dataset.c; td.innerHTML = UI.money(sums.income[k] - sums.cogs[k] - sums.expense[k] + sums.oi[k] - sums.oe[k], { strong: true }); });
      el.querySelector('#bd-undo').disabled = !undo.length;
    };
    const remember = () => { const s = JSON.stringify(work); if (undo[undo.length - 1] !== s) undo.push(s); if (undo.length > 50) undo.shift(); };
    /** One change to the working copy: undoable, redrawn, and the unsaved mark kept right. */
    const change = (fn) => { remember(); fn(); form.querySelectorAll('.invalid').forEach((x) => x.classList.remove('invalid')); recalc(); tracker.refresh(); };
    const write = (x) => {
      const id = x.closest('tr').dataset.row, c = cols[+x.dataset.c], v = cents(x.value);
      x.classList.toggle('invalid', isNaN(v)); if (isNaN(v)) return false;
      if (v !== sumOf(id, c.months)) { remember(); work[id] = BE.spread(work[id], c.months, v, c.split ? split : null); }
      return true;
    };
    form.addEventListener('change', (e) => {
      const t = e.target; if (!t.classList.contains('bd-in')) return;
      if (write(t)) { const v = sumOf(t.closest('tr').dataset.row, cols[+t.dataset.c].months); t.value = v ? U.fmtInput(v) : ''; }
      recalc();
    });
    /* ---------- moving between the boxes: arrows, Enter, Tab ---------- */
    let lastBox = null;
    const boxes = (q) => [...form.querySelectorAll('.bd-in' + (q || ''))].filter((x) => !x.disabled);
    /** Focus a box, select its amount, and keep it clear of the fixed headings and account names. */
    const goTo = (x) => {
      if (!x) return; x.focus(); x.select();
      const r = x.getBoundingClientRect(), f = form.getBoundingClientRect(), head = form.querySelector('thead').getBoundingClientRect(), name = x.closest('tr').firstElementChild.getBoundingClientRect();
      if (r.left < name.right + 6) form.scrollLeft -= name.right + 6 - r.left; else if (r.right > f.left + form.clientWidth - 6) form.scrollLeft += r.right - f.left - form.clientWidth + 6;
      if (r.top < head.bottom + 4) form.scrollTop -= head.bottom + 4 - r.top;
    };
    form.addEventListener('focusin', (e) => { if (e.target.classList.contains('bd-in')) lastBox = e.target; });
    form.addEventListener('keydown', (e) => {
      const t = e.target; if (!t.classList.contains('bd-in') || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
      const col = boxes(`[data-c="${t.dataset.c}"]`), i = col.indexOf(t);
      if (e.key === 'Enter') {
        e.preventDefault(); t.dispatchEvent(new Event('change', { bubbles: true }));
        const all = boxes(); return goTo(col[i + (e.shiftKey ? -1 : 1)] || (e.shiftKey ? null : all[all.indexOf(t) + 1]));
      }
      if (e.shiftKey) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); return goTo(col[i + (e.key === 'ArrowDown' ? 1 : -1)]); }
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      // Left and Right move to the next box from the edge of the text, or when the whole amount is selected; otherwise they move the text cursor
      const right = e.key === 'ArrowRight', n = t.value.length, a = t.selectionStart, z = t.selectionEnd;
      if (!(a === 0 && z === n) && !(a === z && a === (right ? n : 0))) return;
      const row = boxes().filter((x) => x.closest('tr') === t.closest('tr'));
      e.preventDefault(); goTo(row[row.indexOf(t) + (right ? 1 : -1)]);
    });
    // With no box selected, an arrow key (Down from a button) goes into the grid: the last box used, or the first
    const enter = (e) => {
      if (!form.isConnected) return document.removeEventListener('keydown', enter);
      const t = e.target, idle = t === document.body || t.id === 'main' || t === form;
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !(idle ? /^Arrow/ : /^ArrowDown$/).test(e.key)) return;
      if (!idle && !(el.contains(t) && /^(A|BUTTON)$/.test(t.tagName) && !t.closest('.menu-wrap'))) return;
      if (form.offsetParent === null || document.querySelector('.modal-backdrop, .palette-backdrop, .drawer')) return;
      const x = lastBox && lastBox.isConnected && !lastBox.disabled ? lastBox : boxes()[0];
      if (x) { e.preventDefault(); goTo(x); }
    };
    document.addEventListener('keydown', enter);
    form.addEventListener('submit', (e) => e.preventDefault());
    form.addEventListener('click', (e) => {
      const rm = e.target.closest('[data-rowmenu]');
      if (rm) { const m = rm.nextElementSibling, open = m.hidden; document.querySelectorAll('.bd-grid .menu').forEach((x) => { x.hidden = true; }); m.hidden = !open; if (open) m.querySelector('button').focus(); return; }
      const ra = e.target.closest('[data-ra]');
      if (ra) {
        const id = ra.closest('tr').dataset.row, a = ra.dataset.ra;
        ra.closest('.menu').hidden = true;
        change(() => { work[id] = a === 'across' ? new Array(12).fill(work[id][0]) : a === 'spread' ? BE.spread(null, BE.range(0, 11), U.sum(work[id])) : new Array(12).fill(0); });
      }
    });
    const hasInvalid = () => { const x = form.querySelector('.invalid'); if (x) { UI.toast('Fix the highlighted amounts first.', 'error'); x.focus(); } return !!x; };
    const keep = () => OB.prefs.set('budgetEntry', view);
    entry.addEventListener('click', (e) => {
      const x = e.target.closest('button'); if (!x) return; const d = x.dataset;
      if (x.id === 'bd-resplit') { change(() => { Object.keys(work).forEach((id) => { work[id] = BE.spread(work[id], BE.range(0, 11), U.sum(work[id]), split); }); }); return UI.toast('Year totals divided again with this split.'); }
      if (hasInvalid()) return;
      if (d.bdMode) view.mode = d.bdMode; else if (d.bdHalf) view.half = +d.bdHalf; else if (d.bdSplit) { split.type = d.bdSplit; OB.prefs.set(splitKey, split); } else return;
      keep(); drawGrid(); drawEntry();
      const again = entry.querySelector('[aria-checked=true]' + (d.bdMode ? '[data-bd-mode]' : d.bdHalf ? '[data-bd-half]' : '[data-bd-split]')); if (again) again.focus();
    });
    entry.addEventListener('change', (e) => { if (e.target.id === 'bd-month') { if (hasInvalid()) { e.target.value = view.month; return; } view.month = +e.target.value; keep(); drawGrid(); } });
    entry.addEventListener('input', (e) => {
      const x = e.target; if (x.dataset.pct === undefined) return;
      const v = x.value.trim().replace(/%$/, ''), ok = /^(\d+\.?\d*|\.\d+)$/.test(v); x.classList.toggle('invalid', !ok);
      if (ok) { split[split.type][+x.dataset.pct] = +v; if (BE.splitOk(split)) OB.prefs.set(splitKey, split); }
      pctState();
    });

    const save = () => {
      if (form.querySelector('.invalid')) { UI.setStatus('failed', 'Fix the highlighted amounts.'); return Promise.resolve(false); }
      return b.saveBudget(Object.assign({}, b.budgets.find((x) => x.id === bud.id), { amounts: U.clone(work) }));
    };
    const submit = () => {
      const f = document.activeElement; if (f && form.contains(f) && f.classList.contains('bd-in')) write(f);   // Ctrl+S while still in a box
      return UI.runSave(el.querySelector('#bd-save'), save, 'Budget saved').then((ok) => { if (ok) tracker.reset(); return ok; });
    };
    const typing = () => { const f = document.activeElement; return f && form.contains(f) && f.classList.contains('bd-in') && cents(f.value) !== sumOf(f.closest('tr').dataset.row, cols[+f.dataset.c].months) ? f.value : ''; };
    drawGrid(); drawEntry();
    const tracker = UI.trackForm(form, { snapshot: () => JSON.stringify(work) + typing(), save: submit });
    el.querySelector('#bd-save').addEventListener('click', submit);
    el.querySelector('[data-act="close"]').addEventListener('click', () => UI.go('#/budgets'));
    el.querySelector('#bd-undo').addEventListener('click', () => { const s = undo.pop(); if (!s) return; Object.assign(work, JSON.parse(s)); form.querySelectorAll('.invalid').forEach((x) => x.classList.remove('invalid')); recalc(); tracker.refresh(); });

    /* ---------- tools ---------- */
    const scope = `<label class="field"><span>Accounts</span><select id="bt-scope"><option value="all">All accounts</option>${rows.map((g) => `<option value="${g.group}">${esc(g.label)} only</option>`).join('')}</select></label>`;
    const inScope = (v) => accs.filter((a) => v === 'all' || a.type === v).map((a) => a.id);
    const pctErr = () => { UI.toast('Enter a % of -100 or more, such as 5 or -5.', 'error'); return false; };
    el.querySelector('#bd-copym').addEventListener('click', () => { if (hasInvalid()) return; UI.modal({
      title: 'Copy a month forward',
      html: `<div class="form-grid"><label class="field"><span>Copy this month</span><select id="bt-from">${monthOpts(view.mode === 'single' ? Math.min(view.month, 10) : 0)}</select></label><label class="field"><span>To every month after it, through</span><select id="bt-to">${monthOpts(11)}</select></label>${scope}
        <label class="field"><span>Change by (%)</span><input id="bt-pct" inputmode="decimal" value="0"></label></div>
        <label class="check"><input type="checkbox" id="bt-comp"> Apply the % again each month (each month grows from the one before)</label><label class="check"><input type="checkbox" id="bt-round" checked> Round changed amounts to whole dollars</label>`,
      actions: [{ label: 'Cancel', value: null }, { label: 'Copy', primary: true, collect: (m) => {
        const v = { from: +m.querySelector('#bt-from').value, to: +m.querySelector('#bt-to').value, pct: readPct(m.querySelector('#bt-pct').value), compound: m.querySelector('#bt-comp').checked, whole: m.querySelector('#bt-round').checked, w: m.querySelector('#bt-scope').value };
        if (v.to <= v.from) { UI.toast('The last month must be after the month you copy.', 'error'); return false; }
        return isNaN(v.pct) ? pctErr() : v;
      } }]
    }).then((v) => { if (!v) return; change(() => inScope(v.w).forEach((id) => { work[id] = BE.copyForward(work[id], v.from, v.to, v); })); UI.toast(`${lab(v.from)} copied through ${lab(v.to)}.`); }); });
    el.querySelector('#bd-tools').addEventListener('click', () => { if (hasInvalid()) return; UI.modal({
      title: 'Adjust budget',
      html: `<div class="form-grid"><label class="field"><span>Change every amount by (%)</span><input id="adj-pct" inputmode="decimal" value="5"></label>${scope}<label class="field"><span>From</span><select id="bt-from">${monthOpts(0)}</select></label><label class="field"><span>Through</span><select id="bt-to">${monthOpts(11)}</select></label></div>
        <label class="check"><input type="checkbox" id="adj-round" checked> Round to whole dollars</label>`,
      actions: [{ label: 'Cancel', value: null }, { label: 'Apply', primary: true, collect: (m) => {
        const v = { pct: readPct(m.querySelector('#adj-pct').value), round: m.querySelector('#adj-round').checked, w: m.querySelector('#bt-scope').value, from: +m.querySelector('#bt-from').value, to: +m.querySelector('#bt-to').value };
        if (v.to < v.from) { UI.toast('The last month must not be before the first.', 'error'); return false; }
        return isNaN(v.pct) ? pctErr() : v;
      } }]
    }).then((v) => { if (v) change(() => inScope(v.w).forEach((id) => { work[id] = work[id].map((c, k) => k >= v.from && k <= v.to ? BE.change(c, v.pct, v.round) : c); })); }); });

    const csvBtn = el.querySelector('#bd-csv'), csvMenu = csvBtn.nextElementSibling;
    csvBtn.addEventListener('click', (e) => { e.stopPropagation(); csvMenu.hidden = !csvMenu.hidden; csvBtn.setAttribute('aria-expanded', String(!csvMenu.hidden)); if (!csvMenu.hidden) csvMenu.querySelector('button').focus(); });
    csvMenu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); csvMenu.hidden = true; csvBtn.setAttribute('aria-expanded', 'false'); csvBtn.focus(); } });
    csvMenu.addEventListener('click', (e) => {
      const x = e.target.closest('[data-csv]'); if (!x) return; csvMenu.hidden = true; csvBtn.setAttribute('aria-expanded', 'false');
      const file = (name, data) => { const f = U.safeFileName(name) + '.csv'; U.download(f, '\uFEFF' + U.toCSV(BE.csvRows(b, bud.fyStart, data)), 'text/csv;charset=utf-8'); UI.toast('Exported ' + f); };
      if (x.dataset.csv === 'template') return file(b.company.name + '_Budget_template');
      if (x.dataset.csv === 'export') return hasInvalid() ? null : file(b.company.name + '_' + bud.name, work);
      if (!hasInvalid()) importCsv();
    });
    const importCsv = () => {
      let res = null;
      return UI.modal({
        title: 'Import budget from CSV', wide: true,
        html: `<p class="muted">Columns can be Jan to Dec, Q1 to Q4, or one column named Annual. Blank cells leave the budget as it is. From Excel, save the sheet as CSV first. Nothing is saved until you press Save on the budget.</p>
          <label class="field"><span>CSV file</span><input type="file" id="bi-file" accept=".csv,.txt,text/csv"></label><label class="field"><span>Or paste the rows, with headings</span><textarea id="bi-text" rows="5"></textarea></label><div id="bi-res" aria-live="polite"></div>`,
        actions: [{ label: 'Cancel', value: null }, { label: 'Import', primary: true, collect: () => { if (res && res.rows.length && !res.errors.length) return res; UI.toast('Choose a file that reads without errors first.', 'error'); return false; } }],
        onMount: (m) => {
          const list = (x) => `<ul>${x.slice(0, 12).map((t) => `<li>${esc(t)}</li>`).join('')}${x.length > 12 ? `<li>and ${x.length - 12} more</li>` : ''}</ul>`;
          const read = (text) => {
            res = text.trim() ? BE.readCsv(text, b, bud.fyStart) : null;
            if (res && res.kind === 'year' && !BE.splitOk(split)) res.errors.push('The full-year split does not total 100%. Fix it first.');
            m.querySelector('#bi-res').innerHTML = !res ? '' : `<p><strong>${res.rows.length} ${res.rows.length === 1 ? 'account' : 'accounts'}</strong> with amounts${res.kind ? ' by ' + res.kind : ''}.</p>` + (res.errors.length ? `<p class="warn-text">Fix these, then try again:</p>${list(res.errors)}` : '') + (res.unknown.length ? `<p>Not income or expense accounts in this company, so they will be skipped:</p>${list(res.unknown)}` : '');
          };
          m.querySelector('#bi-text').addEventListener('input', (e) => read(e.target.value));
          m.querySelector('#bi-file').addEventListener('change', (e) => {
            const f = e.target.files[0]; if (!f) return;
            if (/\.xls[xmb]?$/i.test(f.name)) return UI.toast('This is an Excel file. Save it as CSV in Excel first.', 'error');
            f.text().then((t) => { m.querySelector('#bi-text').value = t; read(t); });
          });
        }
      }).then((v) => {
        if (!v) return;
        const off = v.rows.filter((x) => !work[x.id]);   // an inactive account the file names
        change(() => v.rows.forEach((x) => { if (work[x.id]) x.cells.forEach((c) => { work[x.id] = BE.spread(work[x.id], c.months, c.cents, split); }); }));
        UI.toast(`${v.rows.length - off.length} ${v.rows.length - off.length === 1 ? 'account' : 'accounts'} imported. Press Save to keep them.` + (off.length ? ` Skipped ${off.length} inactive.` : ''));
      });
    };
  };

  document.addEventListener('click', (e) => { if (!e.target.closest || !e.target.closest('.bd-grid .menu-wrap')) document.querySelectorAll('.bd-grid .menu').forEach((x) => { x.hidden = true; }); if (!e.target.closest || !e.target.closest('.bd-page .actions .menu-wrap')) document.querySelectorAll('.bd-page .actions .menu').forEach((x) => { x.hidden = true; }); });

  /* =============== 1099 setup =============== */
  routes['1099'] = (el) => {
    const b = UI.book, map = b.company.map1099 || {};
    if (!b.feature('1099')) return UI.featureOff(el, '1099', '1099 contractors', 'Track payments to contractors and prepare Form 1099-NEC and 1099-MISC figures.');
    const accs = b.sortedAccounts((a) => ['expense', 'cogs', 'oe'].indexOf(a.type) >= 0 && (a.active || map[a.id]));
    const vendors = b.contacts.filter((c) => c.kind === 'vendor' && (c.active || c.is1099)).sort((x, y) => x.name.localeCompare(y.name));
    const year = UI.defaultYear(+U.today().slice(0, 4) - (+U.today().slice(5, 7) <= 3 ? 1 : 0));
    const rep = R.report1099(b, { year });
    const guess = (a) => /contract|subcontract|freelanc/i.test(a.name) ? 'NEC1' : /legal|attorney|lawyer/i.test(a.name) ? 'MISC10' : /rent|lease/i.test(a.name) ? 'MISC1' : '';
    const boxSelect = (a) => `<select data-map="${esc(a.id)}" aria-label="1099 box for ${esc(a.name)}"><option value="">Not reported</option>${S.BOXES_1099.map((x) => `<option value="${x.id}"${map[a.id] === x.id ? ' selected' : ''}>${esc(x.form + ' box ' + x.box + ' — ' + x.label)}</option>`).join('')}</select>`;
    el.innerHTML = UI.page('1099 setup', `<a class="btn" href="#/report/t1099?year=${year}">1099 summary ${year}</a><a class="btn" href="#/report/d1099?year=${year}">Transaction detail</a>`, `
      <ol class="steps"><li class="on">Map accounts</li><li class="on">Choose vendors</li><li>Review and file</li></ol>
      <form id="m1099" class="card" autocomplete="off">
        <div class="card-head"><h2>1. Which accounts hold 1099 payments?</h2>${Object.keys(map).length ? '' : '<button type="button" class="btn small" id="m-guess">Suggest from account names</button>'}</div>
        <p class="muted">Pick the 1099 box for each expense account you use to pay contractors, rent, attorneys and so on. Only money paid from these accounts counts.</p>
        <table class="data compact"><thead><tr><th>Expense account</th><th>1099 box</th></tr></thead><tbody>${accs.map((a) => `<tr><td>${esc(b.accountLabel(a.id))}</td><td>${boxSelect(a)}</td></tr>`).join('')}</tbody></table>
        <h2 class="mt">2. Which vendors get a 1099?</h2>
        <p class="muted">Tick contractors and other vendors you pay for services or rent. Corporations usually don’t get a 1099 (attorneys are the exception). The W-9 they give you has their tax ID.</p>
        <table class="data compact"><thead><tr><th>Track</th><th>Vendor</th><th>Tax ID (EIN or SSN)</th><th>W-9</th><th>Address</th><th class="num">Paid ${year} (mapped accounts)</th></tr></thead><tbody>
          ${vendors.map((c) => { const r = rep.rows.find((x) => x.contactId === c.id); return `<tr><td><input type="checkbox" data-v1099="${esc(c.id)}" ${c.is1099 ? 'checked' : ''} aria-label="Track ${esc(c.name)} for 1099"></td><td><a href="#/contact/${esc(c.id)}">${esc(c.name)}</a></td>
            <td><input data-vtax="${esc(c.id)}" value="${esc(c.taxId || '')}" placeholder="12-3456789" maxlength="20" aria-label="Tax ID for ${esc(c.name)}"></td><td><input type="checkbox" data-vw9="${esc(c.id)}" ${c.w9OnFile ? 'checked' : ''} aria-label="W-9 on file for ${esc(c.name)}"></td><td>${c.address ? esc(c.address.split('\n')[0]) : '<span class="warn-text">Missing</span>'}</td><td class="num">${r ? UI.money(r.total) : ''}</td></tr>`; }).join('') || '<tr><td colspan="6" class="muted">No vendors yet.</td></tr>'}</tbody></table>
        <div class="form-actions"><button type="submit" class="btn primary" data-key="s">Save 1099 setup</button><span class="form-status" aria-live="off"></span></div>
      </form>
      <section class="card"><h2>3. Review and file</h2>
        <p>${rep.rows.filter((x) => x.meets).length} vendor(s) are over the ${year} filing threshold (${U.fmt(S.threshold1099('NEC1', year), { symbol: true })}). ${rep.missingTaxId.length ? `<span class="warn-text">${rep.missingTaxId.length} tracked vendor(s) have no tax ID.</span>` : ''}</p>
        <p><a class="btn" href="#/report/t1099?year=${year}&thr=meets">See vendors to file for ${year}</a></p>
        <p class="muted small">VaultBook prepares the figures; file Forms 1099-NEC and 1099-MISC with the IRS (IRIS or FIRE) or through your accountant, and send copies to vendors by January 31.</p></section>
      <section class="card" data-testid="forms-1099"><h2>4. Forms ${year}</h2>
        ${(() => { const rr = R.recipients1099(b, year), t = R.totals1096(rr), bad = rr.filter((x) => x.problems.length); return `
        <table class="data compact"><thead><tr><th>Form</th><th class="num">Number of forms</th><th class="num">Total reported</th></tr></thead><tbody>
          <tr><td>1099-NEC</td><td class="num">${t.nec.forms}</td><td class="num">${UI.money(t.nec.total, { symbol: true })}</td></tr>
          <tr><td>1099-MISC</td><td class="num">${t.misc.forms}</td><td class="num">${UI.money(t.misc.total, { symbol: true })}</td></tr></tbody></table>
        <p class="muted small">These are the totals for Form 1096 (needed only when filing paper Copy A).</p>
        ${bad.length ? `<div class="banner warn"><strong>Fix before filing:</strong><ul>${bad.map((x) => `<li><a href="#/contact/${esc(x.contactId)}">${esc(x.name)}</a> — ${esc(x.problems.join(', '))}</li>`).join('')}</ul></div>` : ''}
        <div class="form-actions"><button type="button" class="btn" id="f1099-pdf" data-testid="f1099-pdf"${rr.length ? '' : ' disabled'}>Recipient copies (Copy B, PDF)</button><button type="button" class="btn" id="f1099-csv" data-testid="f1099-csv"${rr.length ? '' : ' disabled'}>1099 data for IRIS (CSV)</button></div>
        <p class="muted small">Recipient copies are plain-paper substitute statements you may give vendors instead of the official Copy B. To e-file, download the 1099-NEC / 1099-MISC template from the IRS IRIS Taxpayer Portal ("Upload CSV with Form Data") and copy the columns from this CSV into it — IRIS accepts only its own template file.</p>`; })()}</section>`,
    'Prepare 1099-NEC and 1099-MISC figures from your books.');
    const form = el.querySelector('#m1099');
    const pdfBtn = el.querySelector('#f1099-pdf'), csvBtn = el.querySelector('#f1099-csv');
    if (pdfBtn) pdfBtn.addEventListener('click', () => { const L = OB.invoiceLayout, pages = L.stmt1099Pages(b, R.recipients1099(b, year), year); U.download(U.safeFileName(b.company.name + '_1099_recipient_copies_' + year) + '.pdf', new Blob([L.pdf(pages, {}, '1099 recipient copies ' + year)], { type: 'application/pdf' })); });
    if (csvBtn) csvBtn.addEventListener('click', () => U.download(U.safeFileName(b.company.name + '_1099_data_' + year) + '.csv', R.csv1099(b, year), 'text/csv'));
    const g = el.querySelector('#m-guess');
    if (g) g.addEventListener('click', () => { form.querySelectorAll('[data-map]').forEach((s) => { const a = b.accById[s.dataset.map]; if (!s.value) s.value = guess(a); }); form.dispatchEvent(new Event('change')); });
    const save = () => {
      const m = {}; form.querySelectorAll('[data-map]').forEach((s) => { if (s.value) m[s.dataset.map] = s.value; });
      let p = b.saveCompany({ map1099: m });
      form.querySelectorAll('[data-v1099]').forEach((cb) => {
        const c = b.contactById[cb.dataset.v1099], tax = form.querySelector(`[data-vtax="${CSS.escape(c.id)}"]`).value.trim();
        const w9 = form.querySelector(`[data-vw9="${CSS.escape(c.id)}"]`).checked;
        if (!!c.is1099 !== cb.checked || (c.taxId || '') !== tax || !!c.w9OnFile !== w9) p = p.then(() => b.saveContact(Object.assign({}, c, { is1099: cb.checked, taxId: tax, w9OnFile: w9 })));
      });
      return p;
    };
    const submit = () => UI.runSave(form.querySelector('[type=submit]'), save, '1099 setup saved').then((ok) => { if (ok) { tracker.reset(); UI.render(); } return ok; });
    const tracker = UI.trackForm(form, { save: submit, snapshot: () => JSON.stringify([...form.querySelectorAll('select,input')].map((x) => x.type === 'checkbox' ? x.checked : x.value)) });
    form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  };
})();
