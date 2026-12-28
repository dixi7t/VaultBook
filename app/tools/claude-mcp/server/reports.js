/* VaultBook MCP server — runs the reports of VaultBook's Reports Center and turns them into text or an Excel sheet. */
'use strict';
const { OB, loadReports } = require('./engine');
const U = OB.util, S = OB.schema, R = OB.reports, Cat = OB.reportCatalog;

const STATEMENT = { pnl: 'pl', bs: 'bs', bva: 'bva' };
const BY = ['total', 'day', 'week', 'month', 'quarter', 'year', 'class', 'customer', 'vendor'];
const usable = (e, book) => e.status !== 'planned' && e.status !== 'same' && !e.target.href && (!e.feature || book.feature(e.feature));

/** Every report this company can run here: [{ id, title, section, kind, note }]. */
function list(book) {
  loadReports();
  const REPORTS = OB.ui.REPORTS;
  return Cat.ENTRIES.filter((e) => usable(e, book) && (e.target.b || (REPORTS[e.target.r] && (STATEMENT[real(e.target.r).key] || OB.ui.REPORT_RENDER[real(e.target.r).key])))).map((e) => {
    const d = e.target.b ? null : REPORTS[real(e.target.r).key];
    return { id: e.id, title: e.title, aka: e.aka, section: Cat.section(e.section).title, kind: e.target.b || (d && d.statement) ? 'range' : d.kind, note: e.note || (d && d.desc) || '' };
  });
}
/** A report key that is only a preset of another ("pnlmonth") → that report and its settings. */
function real(key) { const d = OB.ui.REPORTS[key]; return d && d.alias ? { key: d.alias[0], params: d.alias[1] } : { key, params: {} }; }

function find(book, name) {
  const all = list(book), k = String(name || '').trim().toLowerCase();
  const exact = all.filter((e) => e.id === k || e.title.toLowerCase() === k || e.aka.some((a) => a.toLowerCase() === k));
  if (exact.length) return exact[0];
  const off = Cat.ENTRIES.find((e) => e.title.toLowerCase() === k);
  if (off && off.target.defer) throw new Error(off.title + ' is not available in VaultBook yet. ' + off.target.defer);
  if (off && off.target.href) throw new Error(off.title + ' is a VaultBook screen, not a report that can be run here.');
  if (off && off.feature) throw new Error(off.title + ' needs the "' + off.feature + '" feature, which is off for this company.');
  const near = Cat.search(k).map((e) => all.find((x) => x.id === e.id)).filter(Boolean);
  if (near.length === 1) return near[0];
  throw new Error('No report is called "' + name + '".' + (near.length ? ' Close: ' + near.slice(0, 8).map((e) => e.title).join('; ') + '.' : '') + ' Use list_reports to see them all.');
}

/** Dates: an explicit from/to, the period set in VaultBook, or the fiscal year to date. */
function period(c, a) {
  ['from', 'to', 'as_of'].forEach((k) => { if (a[k] !== undefined && !U.isDate(a[k])) throw new Error(k + ' must be written YYYY-MM-DD.'); });
  const fy = c.book.company.fiscalYearStartMonth || 1, per = c.period;
  const to = a.to || a.as_of || (per ? per.to : U.today());
  const from = a.from || (per && !a.to && !a.as_of ? per.from : U.fiscalYearStart(to, fy));
  if (from > to) throw new Error('"from" is after "to".');
  return { from, to };
}

/** Run one report. Returns { title, company, period, basis, model } where model.rows are arrays of cells. */
function run(c, a) {
  const book = c.book, e = find(book, a.report), entry = Cat.byId(e.id), UI = OB.ui, per = period(c, a);
  const basis = a.basis || book.company.basis || 'accrual';
  if (basis !== 'cash' && basis !== 'accrual') throw new Error('basis is "cash" or "accrual".');
  const classId = a.class ? OB.claude.klass(book, a.class).id : '', contactId = a.name ? OB.claude.contact(book, a.name, 'any').id : '', accountId = a.account ? OB.claude.account(book, a.account).id : '';
  UI.book = book;
  UI.period = () => c.period;
  const out = { title: e.title, company: book.company.name, notes: [] };
  if (entry.target.b) {
    const cfg = Object.assign({}, Cat.BUILDER[entry.target.b], { from: per.from, to: per.to, basis, classId, contactId }, accountId ? { accountIds: [accountId] } : {});
    return Object.assign(out, { period: U.fmtDate(per.from) + ' - ' + U.fmtDate(per.to), basis, rows: builder(book, cfg) });
  }
  const r = real(entry.target.r), def = UI.REPORTS[r.key], preset = Object.assign({}, r.params, entry.target.p);
  if (STATEMENT[r.key]) {
    const kind = STATEMENT[r.key];
    if (kind === 'bva' && !book.activeBudgets().length) throw new Error('This company has no budget yet.');
    if (preset.range && !a.from && !a.to && !a.as_of) { const x = UI.ranges()[preset.range]; if (x) { per.from = x[1]; per.to = x[2]; } }
    const by = a.columns || preset.by || 'total';
    if (!BY.includes(by)) throw new Error('columns is one of: ' + BY.join(', ') + '.');
    const cmp = a.compare === undefined ? String(preset.cmp || '').split(',').filter(Boolean) : a.compare === 'none' ? [] : a.compare === 'previous_year' ? ['py', 'chg', 'pchg'] : a.compare === 'previous_period' ? ['pp', 'chg', 'pchg'] : a.compare === 'percent_of_income' ? ['inc'] : null;
    if (!cmp) throw new Error('compare is previous_year, previous_period, percent_of_income or none.');
    const st = R.statement(book, { kind, from: per.from, to: per.to, basis, columns: kind === 'bs' && ['class', 'customer', 'vendor'].includes(by) ? 'total' : by, compare: cmp, classId, contactId: contactId || undefined, rows: 'active', cols: 'active' });
    const text = kind === 'bs' ? 'As of ' + U.fmtDate(per.to) : U.fmtDate(per.from) + ' - ' + U.fmtDate(per.to);
    const model = OB.reportModel.fromStatement(st, { company: out.company, title: e.title, lines: [text, basis === 'cash' ? 'Cash basis' : 'Accrual basis'] });
    const rows = model.head.length > 1 ? [[''].concat(...model.head[0].map((g) => [g.label].concat(Array(g.span - 1).fill(''))))] : [];
    rows.push([''].concat(model.head[model.head.length - 1]));
    model.rows.forEach((x) => rows.push(['  '.repeat(x.depth || 0) + x.label].concat((x.cells || []).map((v, i) => (v === null || v === undefined ? '' : typeof v !== 'number' ? v : model.columns[i].pct ? (isFinite(v) ? v.toFixed(1) + '%' : '') : { v: v / 100, money: true, bold: !!x.bold })))));
    return Object.assign(out, { period: text, basis, rows, model });
  }
  const p = Object.assign({}, preset, { basis, class: classId, contact: contactId, account: accountId });
  if (a.detail) p.detail = '1';
  let text;
  if (def.kind === 'year') { p.year = String(a.year || per.to.slice(0, 4)); if (!/^\d{4}$/.test(p.year)) throw new Error('year must have four digits.'); text = 'January - December ' + p.year; }
  else if (def.kind === 'asof') { p.asOf = per.to; text = 'As of ' + U.fmtDate(p.asOf); }
  else {
    if (def.range && !a.from && !a.to && !a.as_of && !c.period) { const x = UI.ranges()[def.range]; per.from = x[1]; per.to = x[2]; }
    p.range = 'custom'; p.from = per.from; p.to = per.to; text = U.fmtDate(p.from) + ' - ' + U.fmtDate(p.to);
  }
  const res = UI.REPORT_RENDER[r.key](book, p);
  return Object.assign(out, { title: res.title || e.title, period: text, basis: def.basis ? basis : '', rows: res.matrix || [], notes: notes(res.html || '') });
}
/** The checks and remarks VaultBook prints under a report ("Debits equal credits."). */
function notes(html) {
  const out = [], re = /<(p|div) class="(check-line|banner|muted small|empty)[^"]*"[^>]*>([\s\S]*?)<\/\1>/g;
  for (let m; (m = re.exec(html));) {
    const t = m[3].replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 8);
}
const cash = (v) => ({ v: v / 100, money: true });
/** Custom report builder → rows. cfg as in R.builder. */
function builder(book, cfg) {
  const r = R.builder(book, cfg), rows = [];
  const label = Object.fromEntries(R.BUILDER_COLUMNS), money = { debit: 1, credit: 1, amount: 1, balance: 1 };
  if (cfg.summary && cfg.groupBy) {
    rows.push([(R.BUILDER_GROUPS.find((g) => g[0] === cfg.groupBy) || ['', 'Group'])[1], 'Lines', 'Debit', 'Credit', 'Amount']);
    r.groups.forEach((g) => rows.push([g.label, g.lines.length, cash(U.sum(g.lines, (l) => l.debit)), cash(U.sum(g.lines, (l) => l.credit)), cash(U.sum(g.lines, (l) => l.amount))]));
  } else {
    const cols = (cfg.columns && cfg.columns.length ? cfg.columns : ['date', 'type', 'number', 'name', 'account', 'memo', 'amount']).filter((k) => label[k]);
    rows.push(cols.map((k) => label[k]));
    const line = (l) => rows.push(cols.map((k) => (money[k] ? cash(l[k]) : k === 'date' ? U.fmtDate(l.date) : l[k] || '')));
    const total = (t, ls) => rows.push(cols.map((k, i) => (i === 0 ? t : k === 'debit' || k === 'credit' || k === 'amount' ? cash(U.sum(ls, (l) => l[k])) : '')));
    if (cfg.groupBy) r.groups.forEach((g) => { rows.push([g.label]); g.lines.forEach(line); total('Total ' + g.label, g.lines); }); else r.lines.forEach(line);
  }
  const all = r.lines || [].concat(...r.groups.map((g) => g.lines));
  rows.push(['Total (' + all.length + ' lines): debit ' + U.fmt(U.sum(all, (l) => l.debit)) + ', credit ' + U.fmt(U.sum(all, (l) => l.credit)) + ', amount ' + U.fmt(U.sum(all, (l) => l.amount))]);
  return rows;
}

const cell = (x) => {
  if (x === null || x === undefined) return '';
  if (typeof x === 'object') return x.v === undefined || x.v === null ? '' : x.money && typeof x.v === 'number' ? U.fmt(Math.round(x.v * 100)) : cell(x.v);
  return String(x).replace(/\s*\n\s*/g, ', ').replace(/\|/g, '/');
};
/** Rows → "a | b | c" lines, cut to a page of rows. */
function table(rows, offset, limit) {
  const all = rows.map((r) => r.map(cell).join(' | ').replace(/( \| )+$/, '')), head = all.slice(0, 1), body = all.slice(1);
  const from = Math.max(0, +offset || 0), n = Math.min(1000, Math.max(1, +limit || 250)), part = body.slice(from, from + n), left = body.length - from - part.length;
  return head.concat(part).join('\n') + (left > 0 ? '\n(' + left + ' more rows: call again with offset ' + (from + n) + ')' : '');
}
function text(r, a) {
  return [r.title, r.company, r.period + (r.basis ? ', ' + r.basis + ' basis' : ''), '', table(r.rows, a.offset, a.limit)].concat(r.notes && r.notes.length ? ['', ...r.notes] : []).join('\n');
}
/** One sheet per report, with the report's own heading. */
function sheet(r) {
  if (r.model) return OB.reportModel.toSheet(r.model, { name: r.title });
  const head = [[{ v: r.company, bold: true, size: 14 }], [{ v: r.title, bold: true, size: 12 }], [r.period + (r.basis ? ', ' + r.basis + ' basis' : '')], []];
  const n = Math.max(1, ...r.rows.map((x) => x.length)), w = Array.from({ length: n }, (_, i) => Math.min(48, Math.max(10, ...r.rows.slice(0, 500).map((x) => (x.length > 1 || n === 1 ? cell(x[i]).length + 2 : 0)))));
  return { name: r.title, rows: head.concat(r.rows, r.notes && r.notes.length ? [[], ...r.notes.map((x) => [x])] : []), widths: w };
}
module.exports = { list, run, text, sheet, table, builder, period, cell };
