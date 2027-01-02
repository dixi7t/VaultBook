/* VaultBook — Budget vs. Actuals controls (1.93.0): period buttons that follow the budget's fiscal year, the three views
 * (summary with charts, every account, monthly breakdown), the "flag differences" limit and the charts.
 * ui-statements.js draws the report; every figure comes from R.statement. All choices live in the URL:
 *   bview summary|detail|monthly · bline row key or '' (all lines) · bshow var|pvar|cur|bud · lim, limu (%|$) · bp period button */
(function () {
  'use strict';
  const OB = window.OB, U = OB.util, R = OB.reports, UI = OB.ui, esc = U.esc;
  const B = UI.bva = {};
  const PERIODS = [['month', 'Month'], ['q1', 'Q1'], ['q2', 'Q2'], ['q3', 'Q3'], ['q4', 'Q4'], ['h1', 'H1'], ['h2', 'H2'], ['six', '6 months'], ['full', 'Full year'], ['ytd', 'YTD'], ['custom', 'Custom']];
  const SHOW = [['var', 'Difference $'], ['pvar', 'Difference %'], ['cur', 'Actual'], ['bud', 'Budget']];
  const MAX_MONTHS = 36;
  B.TITLES = { expense: 'Expenses', netop: 'Net Operating Income' };

  const monthsBetween = (a, z) => (+z.slice(0, 4) - +a.slice(0, 4)) * 12 + (+z.slice(5, 7) - +a.slice(5, 7));
  const at = (bud, k) => U.addMonths(bud.fyStart, k);
  const fyEnd = (bud) => U.monthEnd(at(bud, 11));
  const fyText = (bud) => bud.fyStart.slice(5) === '01-01' ? bud.fyStart.slice(0, 4) : U.monthLabel(bud.fyStart) + ' – ' + U.monthLabel(at(bud, 11));

  /** The budget to show: the one asked for, else one that covers the start of the period, company-wide before class budgets. */
  B.pick = (b, p) => {
    const all = b.activeBudgets(), asked = all.find((x) => x.id === p.budget); if (asked) return asked;
    const covers = all.filter((x) => x.fyStart <= p.from && fyEnd(x) >= p.from), list = covers.length ? covers : all, cls = p.class || '';
    return list.find((x) => (x.classId || '') === cls) || list.find((x) => !x.classId) || list[0];
  };
  B.options = (p) => ({
    view: ['summary', 'detail', 'monthly'].indexOf(p.bview) >= 0 ? p.bview : p.by !== 'total' ? 'detail' : 'summary',
    line: p.bline || '', show: SHOW.some((x) => x[0] === p.bshow) ? p.bshow : 'var',
    limit: { v: p.lim !== undefined && p.lim !== '' && isFinite(+p.lim) && +p.lim >= 0 ? +p.lim : 10, unit: p.limu === '$' ? '$' : '%' }
  });

  /** First and last month (0 to 11) of the report inside the budget year, or null when it does not line up with whole months. */
  const span = (bud, p) => {
    const a = monthsBetween(bud.fyStart, p.from), z = monthsBetween(bud.fyStart, p.to);
    return p.from.slice(8) === '01' && p.to === U.monthEnd(p.to) && a >= 0 && z <= 11 && a <= z ? [a, z] : null;
  };
  const fits = (kind, s) => {
    const q = /^q([1-4])$/.exec(kind); if (q) return s[0] === (q[1] - 1) * 3 && s[1] === s[0] + 2;
    return kind === 'month' ? s[0] === s[1] : kind === 'h1' ? s[0] === 0 && s[1] === 5 : kind === 'h2' ? s[0] === 6 && s[1] === 11 : kind === 'six' ? s[1] - s[0] === 5 : kind === 'full' ? s[0] === 0 && s[1] === 11 : kind === 'ytd' ? s[0] === 0 : kind === 'custom';
  };
  const kindOf = (bud, p) => {
    const s = span(bud, p); if (!s) return 'custom';
    if (p.bp && fits(p.bp, s)) return p.bp;
    return (['month', 'q1', 'q2', 'q3', 'q4', 'h1', 'h2', 'full'].find((k) => fits(k, s))) || 'custom';
  };
  const thisMonth = (bud) => { const k = monthsBetween(bud.fyStart, UI.workDate()); return k >= 0 && k <= 11 ? k : null; };
  const dates = (bud, a, z, bp) => ({ range: 'custom', from: at(bud, a), to: U.monthEnd(at(bud, z)), bp });

  /** Statement(s) for the chosen view. */
  B.build = (b, p, base) => {
    const o = B.options(p), opts = Object.assign({}, base, { layout: 'diff', flag: o.limit });
    opts.titles = Object.assign({}, B.TITLES, base.titles);
    const many = monthsBetween(p.from, p.to) >= MAX_MONTHS;
    o.many = many; o.opts = opts;
    if (o.view === 'summary') o.st = R.statementTotals(R.statement(b, Object.assign({}, opts, { columns: 'total', rows: 'all' })));
    else if (o.view === 'monthly' && !many) {
      if (o.line) o.st = R.budgetLine(b, opts, o.line);
      if (!o.st) { o.line = ''; o.st = R.statement(b, Object.assign({}, opts, { columns: 'month', compare: [], show: o.show })); o.st.template = o.st.cols.length === 1 && o.st.tree.some((n) => n.children.length); }
    } else o.st = R.statement(b, opts);
    return o;
  };

  const seg = (name, list, cur) => `<div class="sb-seg" role="radiogroup" aria-label="${esc(name)}">${list.map((x) => `<button type="button" role="radio" aria-checked="${x[0] === cur}" data-bva-${name}="${x[0]}"${x[2] ? ` title="${esc(x[2])}"` : ''}>${esc(x[1])}</button>`).join('')}</div>`;
  B.bar = (b, p, bud, o) => {
    const k = kindOf(bud, p), s = span(bud, p), mopt = (cur) => Array.from({ length: 12 }, (_, i) => `<option value="${i}"${i === cur ? ' selected' : ''}>${esc(U.monthLabel(at(bud, i)))}</option>`).join('');
    const hint = (a, z) => U.monthLabel(at(bud, a)) + ' – ' + U.monthLabel(at(bud, z));
    const list = PERIODS.map(([x, l]) => { const q = /^q(\d)$/.exec(x); return [x, l, q ? hint((q[1] - 1) * 3, (q[1] - 1) * 3 + 2) : x === 'h1' ? hint(0, 5) : x === 'h2' ? hint(6, 11) : x === 'six' ? 'Any 6 months in a row' : x === 'full' ? hint(0, 11) : x === 'ytd' ? 'From the start of the budget year' : '']; });
    const extra = k === 'month' ? `<select data-bva-m="month" aria-label="Month">${mopt(s[0])}</select>`
      : k === 'ytd' ? `<label class="bva-in"><span>through</span><select data-bva-m="ytd">${mopt(s[1])}</select></label>`
      : k === 'six' ? `<select data-bva-m="six" aria-label="6 months">${Array.from({ length: 7 }, (_, i) => `<option value="${i}"${i === s[0] ? ' selected' : ''}>${esc(hint(i, i + 5))}</option>`).join('')}</select>`
      : k === 'custom' ? `<select data-bva-m="from" aria-label="First month">${mopt(s ? s[0] : 0)}</select><span>to</span><select data-bva-m="to" aria-label="Last month">${mopt(s ? s[1] : 11)}</select>` : '';
    const secs = [['s:income', 'Total Income'], ['s:cogs', 'Total Cost of Goods Sold'], ['n:gross', 'Gross Profit'], ['s:expense', 'Total Expenses'], ['n:netop', 'Net Operating Income'], ['s:oi', 'Total Other Income'], ['s:oe', 'Total Other Expense'], ['n:netother', 'Net Other Income'], ['n:net', 'Net Income']];
    const accs = o.view === 'monthly' ? b.sortedAccounts((a) => OB.schema.isPL(a.type) && (a.active || bud.amounts[a.id])) : [];
    const lines = secs.concat(accs.map((a) => ['a:' + a.id, b.accountLabel(a.id)]));
    return `<div class="bva-bar" data-testid="bva-bar">
      <div class="bva-row"><span class="bva-l">${esc('Budget year ' + fyText(bud))}</span>${seg('period', list, k)}${extra}</div>
      <div class="bva-row"><span class="bva-l">View</span>${seg('view', [['summary', 'Summary and charts'], ['detail', 'Every account'], ['monthly', 'Monthly breakdown']], o.view)}
        ${o.view === 'monthly' ? `<label class="bva-in"><span>Line</span><select id="bva-line"><option value="">All lines</option>${lines.map((x) => `<option value="${esc(x[0])}"${x[0] === o.line ? ' selected' : ''}>${esc(x[1])}</option>`).join('')}</select></label>${o.line ? '' : `<label class="bva-in"><span>Show</span><select id="bva-show">${SHOW.map((x) => `<option value="${x[0]}"${x[0] === o.show ? ' selected' : ''}>${x[1]}</option>`).join('')}</select></label>`}` : ''}
        ${o.view === 'monthly' && !o.line ? '' : `<label class="bva-in"><span>Flag differences of at least</span><input id="bva-lim" inputmode="decimal" value="${esc(String(o.limit.v))}"></label><select id="bva-limu" aria-label="Percent or dollars"><option value="%"${o.limit.unit === '%' ? ' selected' : ''}>%</option><option value="$"${o.limit.unit === '$' ? ' selected' : ''}>$</option></select>`}</div></div>`;
  };
  /** Things the reader should know about this period, as plain lines. */
  B.notes = (p, bud, o) => {
    const out = [], end = fyEnd(bud);
    if (p.to < bud.fyStart || p.from > end) out.push(`“${esc(bud.name)}” covers ${esc(fyText(bud))}, which is outside this period, so Budget is zero. <button type="button" class="btn ghost small" data-bva-period="full">Show ${esc(fyText(bud))}</button>`);
    else if (p.from < bud.fyStart || p.to > end) out.push(`“${esc(bud.name)}” covers ${esc(fyText(bud))} only. Months outside it have no budget.`);
    else if (p.from.slice(8) !== '01' || p.to !== U.monthEnd(p.to)) out.push('Budgets are monthly, so a part month is compared with the whole month’s budget.');
    if ((bud.classId || '') !== (p.class || '')) out.push(bud.classId ? 'This budget is for one class, but Actual covers a different selection. Choose the same class to compare like with like.' : 'This budget is company-wide, but Actual covers one class only.');
    if (o.many && o.view !== 'detail') out.push('Choose 3 years or less to see charts and months.');
    return out.map((x) => `<p class="bva-note no-print">${x}</p>`).join('');
  };
  B.wire = (el, p, bud, nav) => {
    const k0 = span(bud, p), cur = thisMonth(bud);
    const go = (a, z, bp) => nav(dates(bud, a, z, bp));
    el.querySelectorAll('[data-bva-period]').forEach((x) => x.addEventListener('click', () => {
      const k = x.dataset.bvaPeriod, q = /^q([1-4])$/.exec(k), m = cur === null ? 11 : cur;
      if (q) return go((q[1] - 1) * 3, (q[1] - 1) * 3 + 2, k);
      if (k === 'month') return go(cur === null ? 0 : cur, cur === null ? 0 : cur, k);
      if (k === 'h1' || k === 'six') return go(0, 5, k);
      if (k === 'h2') return go(6, 11, k);
      if (k === 'full') return go(0, 11, k);
      if (k === 'ytd') return go(0, m, k);
      return go(k0 ? k0[0] : 0, k0 ? k0[1] : 11, 'custom');
    }));
    el.querySelectorAll('[data-bva-m]').forEach((x) => x.addEventListener('change', () => {
      const v = +x.value, k = x.dataset.bvaM;
      if (k === 'month') return go(v, v, k);
      if (k === 'ytd') return go(0, v, k);
      if (k === 'six') return go(v, v + 5, k);
      const f = +el.querySelector('[data-bva-m=from]').value, t = +el.querySelector('[data-bva-m=to]').value;
      go(k === 'to' ? Math.min(f, t) : f, k === 'from' ? Math.max(f, t) : t, 'custom');
    }));
    el.querySelectorAll('[data-bva-view]').forEach((x) => x.addEventListener('click', () => nav({ bview: x.dataset.bvaView, by: 'total', sort: '' })));
    const on = (id, fn) => { const x = el.querySelector(id); if (x) x.addEventListener('change', () => fn(x)); };
    on('#bva-line', (x) => nav({ bview: 'monthly', bline: x.value, sort: '' }));
    on('#bva-show', (x) => nav({ bview: 'monthly', bshow: x.value, sort: '' }));
    on('#bva-limu', (x) => nav({ limu: x.value }));
    on('#bva-lim', (x) => { const v = x.value.replace(/[%$,\s]/g, ''); if (v === '' || !isFinite(+v) || +v < 0) { x.classList.add('invalid'); return UI.toast('Enter a number, such as 10.', 'error'); } nav({ lim: String(+v) }); });
    const chart = el.querySelector('.bva-charts'); if (chart) hover(chart);
  };
  /** Another budget was chosen: keep the same months of its own year, and its class. */
  B.changeBudget = (b, p, old, id) => {
    const nb = b.budgets.find((x) => x.id === id), s = span(old, p), ch = { budget: id };
    if (!nb) return ch;
    if (nb.fyStart !== old.fyStart && s) Object.assign(ch, dates(nb, s[0], s[1], p.bp));
    if ((nb.classId || '') !== (old.classId || '')) ch.class = nb.classId || '';
    return ch;
  };

  /* ---------- charts ---------- */
  const whole = (c) => (c < 0 ? '-' : '') + '$' + Math.round(Math.abs(c) / 100).toLocaleString('en-US');
  const tiles = (st) => `<div class="bva-tiles">${['s:income', 's:cogs', 'n:gross', 's:expense', 'n:netop', 'n:net'].map((k) => {
    const n = st.tree.find((x) => x.key === k); if (!n) return '';
    const at2 = (v) => n.cells[st.cols.findIndex((c) => c.variant === v)], d = at2('var'), pc = at2('pvar'), good = d * n.good > 0;
    return `<div class="bva-tile"><span>${esc(n.label)}</span><b>${whole(at2('cur'))}</b><span>Budget ${whole(at2('bud'))}</span><em class="${!d ? '' : good ? 'c-good' : 'c-bad'}">${(d > 0 ? '+' : '') + whole(d)}${typeof pc === 'number' ? ' (' + (pc > 0 ? '+' : '') + pc.toFixed(1) + '%)' : ''} ${!d ? 'On budget' : good ? 'Favorable' : 'Unfavorable'}</em></div>`;
  }).join('')}</div>`;
  B.head = (b, p, o, chartOn) => {
    const keys = o.view === 'monthly' && o.line ? [o.line] : o.view === 'summary' || chartOn ? ['s:income', 's:expense', 'n:net'] : [];
    const top = o.view === 'summary' ? tiles(o.st) : '';
    if (!keys.length || o.many) return top;
    const s = R.budgetSeries(b, o.opts, keys);
    return top + `<div class="bva-charts${keys.length === 1 ? ' one' : ''}" data-testid="bva-charts">${keys.filter((k) => s.lines[k]).map((k) => chart(s.points, s.lines[k], keys.length === 1)).join('')}<div class="bva-tip" hidden></div></div>`;
  };
  function chart(points, line, wide) {
    const n = points.length, W = wide ? 900 : 440, H = 210, L = 50, Rt = 6, T = 20, Bt = 22, slot = (W - L - Rt) / n, bw = Math.min(24, (slot - 5) / 2 - 1);
    let lo = Math.min(0, ...line.bud, ...line.cur), hi = Math.max(0, ...line.bud, ...line.cur); if (lo === hi) hi = 10000;
    const raw = (hi - lo) / 4, mag = Math.pow(10, Math.floor(Math.log10(raw))), step = Math.max(1, [1, 2, 2.5, 5, 10].map((k) => k * mag).find((x) => x >= raw));
    lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
    const y = (v) => T + (hi - v) / (hi - lo) * (H - T - Bt), big = Math.max(-lo, hi) / 100;
    const tick = (v) => { const d = v / 100; return Math.abs(v) < step / 2 ? '0' : big >= 1e6 ? +(d / 1e6).toFixed(2) + 'M' : big >= 1e4 ? +(d / 1e3).toFixed(2) + 'K' : d.toLocaleString('en-US', { maximumFractionDigits: 2 }); };
    const bar = (x, v, c) => { if (!v) return ''; const y0 = y(0), y1 = y(v), r = Math.min(4, Math.abs(y1 - y0), bw / 2), s = v > 0 ? r : -r; return `<path class="${c}" d="M${x} ${y0}V${y1 + s}Q${x} ${y1} ${x + r} ${y1}H${x + bw - r}Q${x + bw} ${y1} ${x + bw} ${y1 + s}V${y0}Z"/>`; };
    let g = '';
    for (let v = lo; v <= hi + step / 2; v += step) g += `<line class="${Math.abs(v) < step / 2 ? 'zero' : 'grid'}" x1="${L}" x2="${W - Rt}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${tick(v)}</text>`;
    const every = Math.ceil(n / (wide ? 24 : 12));
    points.forEach((pt, i) => {
      const cx = L + slot * (i + .5), bu = line.bud[i], cu = line.cur[i], name = n > 12 ? pt.label.replace(/ \d\d(\d\d)$/, ' $1') : pt.label.replace(/ \d{4}$/, '');
      g += bar(cx - bw - 1, bu, 'bud') + bar(cx + 1, cu, 'act') + (i % every ? '' : `<text x="${cx}" y="${H - 5}" text-anchor="middle">${esc(n > 12 ? name.slice(0, 3) : name)}</text>`);
      if (n === 1) g += `<text class="val" x="${cx - 3}" y="${y(Math.max(0, bu)) - 5}" text-anchor="end">${whole(bu)}</text><text class="val" x="${cx + 3}" y="${y(Math.max(0, cu)) - 5}">${whole(cu)}</text>`;
      g += `<rect class="hit" tabindex="0" role="img" x="${cx - slot / 2}" y="${T}" width="${slot}" height="${H - T - Bt}" data-m="${esc(pt.label)}" data-b="${bu}" data-c="${cu}" aria-label="${esc(pt.label + ': budget ' + U.fmt(bu) + ', actual ' + U.fmt(cu))}"/>`;
    });
    return `<figure><figcaption><strong>${esc(line.label)}</strong><span class="bva-key"><i class="bud"></i>Budget ${whole(U.sum(line.bud))}</span><span class="bva-key"><i class="act"></i>Actual ${whole(U.sum(line.cur))}</span></figcaption><svg viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(line.label)}, budget and actual by month">${g}</svg></figure>`;
  }
  function hover(box) {
    const tip = box.querySelector('.bva-tip');
    box.querySelectorAll('.hit').forEach((h) => {
      const show = () => {
        const d = h.dataset, r = h.getBoundingClientRect(), o = box.getBoundingClientRect(), z = o.width / box.offsetWidth || 1;
        tip.innerHTML = `<div>${esc(d.m)}</div><div><i class="bud"></i><b>${U.fmt(+d.b)}</b> Budget</div><div><i class="act"></i><b>${U.fmt(+d.c)}</b> Actual</div><div><b>${+d.c > +d.b ? '+' : ''}${U.fmt(d.c - d.b)}</b> Difference</div>`;
        tip.hidden = false;
        tip.style.left = Math.max(0, Math.min(box.offsetWidth - tip.offsetWidth, (r.left + r.width / 2 - o.left) / z - tip.offsetWidth / 2)) + 'px';
        tip.style.top = (r.top - o.top) / z - tip.offsetHeight - 2 + 'px';
      };
      h.addEventListener('pointerenter', show); h.addEventListener('focus', show);
      ['pointerleave', 'blur'].forEach((e) => h.addEventListener(e, () => { tip.hidden = true; }));
    });
  }
})();
