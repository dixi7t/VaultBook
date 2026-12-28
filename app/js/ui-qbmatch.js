/* VaultBook — Match QuickBooks (1.87): #/qbd/match
 * Check everything: the connected tool (or a loaded export) gives every QuickBooks entry, js/qbmatch.js pairs them with
 * VaultBook, and this screen lists what is missing, moved, different or only in QuickBooks, with each account's difference
 * now and after the ticked fixes. Fix QuickBooks sends the ticked rows to the tool in parts, then checks again by itself. */
(function () {
  'use strict';
  const U = OB.util, UI = OB.ui, M = OB.qbmatch, esc = U.esc;
  const HINT = {
    missing: 'In VaultBook, not in QuickBooks. Fixing records them in QuickBooks.',
    moved: 'In both, but QuickBooks has the money in another account. Fixing moves it to the VaultBook account.',
    amount: 'In both, with another amount. Fixing puts the VaultBook amount in QuickBooks.',
    date: 'In both, on another date. Fixing changes the date in QuickBooks.',
    void: 'Voided in VaultBook, still active in QuickBooks. Fixing voids them there.',
    extra: 'In QuickBooks, not in VaultBook. Look at each one: enter it in VaultBook if it belongs, or tick it to void it in QuickBooks. Not ticked for you; Make QuickBooks the same includes them, and the tool asks before it voids any.',
    details: 'Same date, accounts and amount; only the number, payee or memo differs. Fixing copies them from VaultBook; no balance changes.' };
  const REST_MS = 2000, SHOW = 300;
  let mt = null;
  const fresh = (b) => { const p = UI.currentPeriod(); return { companyId: b.company.id, full: null, source: '', cmp: null, picked: {}, cat: '', code: '', linked: false, reject: {}, from: p.from, to: p.to, q: '', err: '', run: null, okCo: false }; };
  const when = (iso) => iso ? new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '';
  const here = () => { const h = UI.parseHash(); if (h.name === 'qbd' && h.id === 'match') UI.render(); };
  const n0 = (n) => n.toLocaleString('en-US');

  function compare(b) {
    mt.cmp = null; mt.err = '';
    try { mt.cmp = M.compare(b, mt.full, { from: mt.from, to: mt.to, reject: mt.reject }); } catch (e) { mt.err = e.message; return; }
    mt.stamp = b.transactions.length + '|' + (b.audit || []).length; mt.picked = {};
    mt.cmp.rows.forEach((r) => { if (r.on) mt.picked[r.id] = 1; });
    if (!mt.cmp.counts[mt.cat]) mt.cat = (M.CATS.find((c) => mt.cmp.counts[c[0]]) || [''])[0];
  }
  /** The differences, shown in the tool's window as well. An older tool does not know this; that is fine. */
  function show() {
    const c = mt.cmp; if (!mt.linked || !c) return Promise.resolve();
    const nm = {}; M.CATS.forEach((x) => { nm[x[0]] = x[1]; });
    const plain = (s) => U.qbText(String(s).replace(/→/g, '->'));
    return UI.qbLink('/run', { code: mt.code, action: 'show', match: { period: U.fmtDate(mt.from) + ' - ' + U.fmtDate(mt.to), matched: c.matched, total: c.rows.length, counts: M.CATS.filter((x) => c.counts[x[0]]).map((x) => ({ name: x[1], n: c.counts[x[0]] })),
      rows: c.rows.slice(0, 40).map((r) => ({ kind: nm[r.cat], label: plain(`${r.label} ${U.fmtDate(r.date)} ${r.num ? '#' + r.num + ' ' : ''}${U.fmt(r.amount)}${r.payee ? ' ' + r.payee : ''}`), what: plain(r.what.join('; ')).slice(0, 200) })) } }).catch(() => {});
  }
  /** Ask the tool for everything QuickBooks has, then compare. */
  function check(b) {
    return UI.qbLink('/hello').then((h) => {
      mt.oldTool = !(parseFloat(h.version) >= parseFloat(OB.qbtool.VERSION));
      if (!(parseFloat(h.version) >= M.VERSION)) throw new Error('The QuickBooks tool that is open is an older copy and cannot do this check.');
      return UI.qbLink('/run', { code: mt.code, action: 'export' });
    }).then((d) => {
      if (d.format !== 'vaultbook-qb-full') throw new Error(d.error || 'The tool did not send a QuickBooks export.');
      mt.linked = true; mt.full = d; mt.source = 'from the connected tool'; compare(b); return show();
    });
  }
  const pickedRows = () => mt.cmp.rows.filter((r) => r.fix && mt.picked[r.id]);

  /** Send the parts one after the other; each result is kept at once, so a stop loses nothing. Then check again. */
  function fix(b) {
    const parts = M.batches(b, mt.cmp, mt.picked), run = mt.run = { state: 'running', total: pickedRows().length, sent: 0, done: 0, dup: 0, prob: [] };
    let i = 0;
    const next = () => {
      if (i >= parts.length || run.halt) { run.state = run.halt && i < parts.length ? 'halted' : 'checking'; return null; }
      const p = parts[i];
      return UI.qbLink('/run', { code: mt.code, action: 'apply', batchText: OB.qbupdate.toText(p), yes: i > 0 && !p.voids.length }).then((res) => {
        if (res.format !== 'vaultbook-qb-result') throw new Error(res.error || 'The tool did not send a result.');
        const items = res.items || [], ok = items.filter((x) => /^(Recorded|Updated|Voided)$/.test(x.status)), bad = items.filter((x) => x.status === 'Problem'), dup = items.filter((x) => x.status === 'Already in QuickBooks');
        run.done += ok.length; run.dup += dup.length; run.prob = run.prob.concat(bad); run.sent += p.n; i++;
        return M.applyResult(b, res).then(() => {
          if (items.some((x) => /QuickBooks stopped/i.test(x.details || ''))) { run.state = 'stopped'; return null; }
          if (!ok.length && !bad.length && !dup.length && !p.voids.length) { run.state = 'declined'; return null; }
          here(); return new Promise((r) => setTimeout(r, i < parts.length ? REST_MS : 0)).then(next);
        });
      });
    };
    here();
    return next().catch((e) => { run.state = 'error'; run.msg = e.message; }).then(() => {
      if (run.state === 'stopped' || run.state === 'error') { mt.stale = true; return null; }
      const end = run.state === 'checking' ? 'done' : run.state; run.state = 'checking'; here();
      return check(b).then(() => { run.state = end; }, (e) => { run.state = end; run.recheck = e.message; mt.stale = true; });
    }).then(here);
  }

  const RUN = {
    running: (r) => `Fixing QuickBooks: ${r.sent} of ${r.total} handed over. Answer the question in the tool's window.`,
    checking: () => 'Checking QuickBooks again…',
    done: (r) => `${r.done} fixed in QuickBooks${r.dup ? `, ${r.dup} already there` : ''}${r.prob.length ? `, ${r.prob.length} with problems` : ''}. ${r.recheck ? 'The second check did not finish: press Check everything.' : mt.cmp && !mt.cmp.rows.length ? 'QuickBooks was checked again.' : 'QuickBooks was checked again; the list below is what is left.'}`,
    halted: (r) => `Stopped at your request. ${r.done} fixed; the list below is what is left.`,
    declined: (r) => `The question in the tool was answered No. ${r.done} fixed; the list below is what is left.`,
    stopped: (r) => `QuickBooks stopped answering after ${r.done} fixes. Reopen QuickBooks and the company file, choose Window › Close All, then press Check everything.`,
    error: (r) => `${esc(r.msg)} The tool’s window says why. ${r.done} fixed before that. Press Check everything to see what is left.` };

  UI.qbMatch = (el, b) => {
    if (!mt || mt.companyId !== b.company.id) mt = fresh(b);
    const run = mt.run, busy = !!run && (run.state === 'running' || run.state === 'checking');
    if (mt.cmp && !busy && mt.stamp !== b.transactions.length + '|' + (b.audit || []).length) compare(b);   // VaultBook changed since
    const c = mt.cmp, picks = c ? pickedRows() : [], all = c ? c.rows.filter((r) => r.fix) : [], hand = c ? c.rows.length - all.length : 0, allVoid = all.filter((r) => r.fix === 'void').length, after = c ? M.after(c, mt.picked) : {};
    const parts = c && picks.length ? M.batches(b, c, mt.picked) : [], extra = parts.length ? M.newInQuickBooks(c, mt.full, parts) : { accounts: {}, names: [] }, newAcc = Object.keys(extra.accounts);
    const wrongCo = c && !c.sameCompany && !mt.okCo, off = busy || wrongCo || mt.stale, blocked = off || !picks.length;
    const cat = mt.cat, q = mt.q.toLowerCase(), list = c ? c.rows.filter((r) => r.cat === cat && (!q || (r.label + ' ' + r.num + ' ' + r.payee + ' ' + U.fmt(r.amount) + ' ' + U.fmtDate(r.date) + ' ' + r.what.join(' ')).toLowerCase().includes(q))) : [];
    const can = list.filter((r) => r.fix), allOn = can.length && can.every((r) => mt.picked[r.id]);
    // each account in its own direction (income, liabilities and equity positive when credit), as both programs show it
    const dir = (a) => (OB.schema.TYPE[a.type] || {}).normal === 'C' ? -1 : 1;
    const acc = c ? c.accounts.filter((a) => a.vb !== a.qb) : [], left = c ? c.accounts.filter((a) => a.vb !== after[a.key]).length : 0;
    const pl = (side) => c ? U.sum(c.accounts.filter((a) => OB.schema.isPL(a.type)), (a) => -side(a)) : 0;
    const sums = c ? [pl((a) => a.vb), pl((a) => a.qb), pl((a) => after[a.key])] : [];
    const accRow = (label, v, k, f, cls) => `<tr class="${cls || ''}"><td>${label}</td><td class="num">${UI.money(v)}</td><td class="num">${UI.money(k)}</td><td class="num">${UI.money(v - k)}</td><td class="num${v - f ? ' warn-text' : ''}">${UI.money(v - f)}</td></tr>`;

    el.innerHTML = UI.page('Match QuickBooks', `<a class="btn" href="vaultbook-qb://link" data-testid="qm-open">Open the QuickBooks tool</a>${OB.qbtool.button()}
        <label class="btn" for="qm-file">Load a QuickBooks export…</label><input type="file" id="qm-file" accept=".json,.JSON" hidden data-testid="qm-file">`,
      `<section class="card qu-step"><div class="toolbar wrap">
          <label>From <input type="date" id="qm-from" data-testid="qm-from" value="${esc(mt.from)}"></label><label>To <input type="date" id="qm-to" data-testid="qm-to" value="${esc(mt.to)}"></label>
          <label>Link code <input id="qm-code" data-testid="qm-code" inputmode="numeric" maxlength="6" size="7" autocomplete="off" value="${esc(mt.code)}"></label>
          <button class="btn primary" id="qm-check" data-testid="qm-check" ${busy ? 'disabled' : ''}>Check everything</button></div>
        ${mt.full ? `<p class="muted small" data-testid="qm-source">QuickBooks company <strong>${esc(c ? c.company : '')}</strong>, read ${esc(when(mt.full.at))} (${esc(mt.source)}).${c && c.outside ? ` ${n0(c.outside)} VaultBook entries are outside the dates of this export and were not checked.` : ''}</p>`
          : `<ol class="qbd-how"><li>Open the company file in QuickBooks Desktop, then <strong>Open the QuickBooks tool</strong> (or run VaultBook QuickBooks.cmd › <strong>9 Match with VaultBook</strong>).</li><li>Type the link code it shows and press <strong>Check everything</strong>. Nothing is written while checking.</li></ol>
             <p class="muted small">First time on this computer, or the button does nothing? Press <strong>Download the latest tool</strong> and open the file once.</p>
             <p class="muted small">QuickBooks is on another computer? Run VaultBook QuickBooks.cmd › <strong>2 QuickBooks -> VaultBook</strong> there and load the file it saves.</p>`}
        ${mt.err ? `<p class="warn-text" role="alert" data-testid="qm-err">${esc(mt.err)}</p>` : ''}
        ${mt.oldTool ? `<div class="banner warn" data-testid="qm-oldtool"><span>A newer QuickBooks tool is ready. ${OB.qbtool.HOW}</span><div class="form-actions">${OB.qbtool.button('primary')}</div></div>` : ''}</section>
      ${run ? `<div class="banner ${busy ? 'info' : run.state === 'done' && !run.prob.length ? 'ok' : 'warn'} qs-run" role="status" data-testid="qm-run"><span>${RUN[run.state](run)}</span>${run.state === 'running' ? '<button class="btn small" id="qm-halt">Stop after this part</button>' : ''}</div>
        ${run.prob.length ? `<ul class="small" data-testid="qm-problems">${run.prob.slice(0, 50).map((x) => `<li>${esc(x.label)}: ${esc(x.details)}</li>`).join('')}</ul>` : ''}` : ''}
      ${c && !c.sameCompany ? `<div class="banner danger" data-testid="qm-wrongco"><label class="check"><input type="checkbox" id="qm-okco" ${mt.okCo ? 'checked' : ''}> QuickBooks has “${esc(c.company)}” open, but this company is “${esc(b.company.name)}”. Tick only if they are the same business.</label></div>` : ''}
      ${c ? (c.rows.length ? `
      <section class="card qu-step" data-testid="qm-fix"><h2>Fix QuickBooks</h2>
        <p>${picks.length ? `<strong>${n0(picks.length)}</strong> ticked: ${[['add', 'to record'], ['edit', 'to change'], ['void', 'to void']].map((x) => [picks.filter((r) => r.fix === x[0]).length, x[1]]).filter((x) => x[0]).map((x) => n0(x[0]) + ' ' + x[1]).join(', ')}. ${left ? `${left} account${left === 1 ? '' : 's'} will still differ.` : 'Every account will then match for these dates.'}` : 'Tick what QuickBooks should get.'}</p>
        ${newAcc.length ? `<p class="small">QuickBooks does not have ${newAcc.length === 1 ? 'this account' : 'these accounts'} yet; the tool asks before creating: ${newAcc.map((k) => `<strong>${esc(k)}</strong>`).join(', ')}.</p>` : ''}
        ${extra.names.length ? `<p class="small">Names the tool will offer to create: ${extra.names.slice(0, 20).map(esc).join(', ')}${extra.names.length > 20 ? ` and ${extra.names.length - 20} more` : ''}.</p>` : ''}
        <p class="small" data-testid="qm-allnote"><strong>Make QuickBooks the same</strong> does every difference for these dates${allVoid ? `, including ${n0(allVoid)} to void in QuickBooks` : ''}.${hand ? ` ${n0(hand)} must be done by hand in QuickBooks (marked “By hand” in the lists).` : ''}</p>
        <p class="small muted">Make a QuickBooks backup first (File › Back Up Company). The tool asks Y/N in its window before it writes; voids are asked separately. An entry changed in QuickBooks after this check is refused, not overwritten.</p>
        <div class="form-actions"><button class="btn primary" id="qm-same" data-testid="qm-same" ${off || !all.length || !mt.linked ? 'disabled' : ''}>Make QuickBooks the same (${n0(all.length)})</button>
          <button class="btn" id="qm-fixb" data-testid="qm-fixb" ${blocked || !mt.linked ? 'disabled' : ''}>Fix only the ticked (${n0(picks.length)})</button>
          <button class="btn" id="qm-dl" data-testid="qm-dl" ${blocked ? 'disabled' : ''}>Download the fix file</button><button class="btn" id="qm-xlsx" data-testid="qm-xlsx">Export the list to Excel</button></div>
        ${mt.linked ? '' : '<p class="muted small">Fix file: on the QuickBooks computer run VaultBook QuickBooks.cmd › <strong>4 Preview a VaultBook file</strong> to look first, then <strong>3 VaultBook -> QuickBooks</strong>.</p>'}</section>
      <div class="segmented qm-tabs" role="tablist" data-testid="qm-tabs">${M.CATS.filter((x) => c.counts[x[0]]).map((x) => `<button role="tab" class="btn-tab" aria-selected="${x[0] === cat}" data-cat="${x[0]}">${esc(x[1])} <b>${n0(c.counts[x[0]])}</b></button>`).join('')}</div>
      <section class="card qu-step"><div class="toolbar wrap"><p class="small qm-hint">${esc(HINT[cat] || '')}</p><input type="search" id="qm-q" placeholder="Search…" aria-label="Search the differences" value="${esc(mt.q)}"></div>
        <div class="scroll-x"><table class="data compact" data-testid="qm-table"><thead><tr><th><input type="checkbox" id="qm-all" aria-label="Tick all shown" ${allOn ? 'checked' : ''} ${can.length ? '' : 'disabled'}></th><th>Date</th><th>Entry</th><th>Name</th><th class="num">Amount</th><th>${cat === 'missing' || cat === 'extra' ? 'Memo or accounts' : 'What differs'}</th></tr></thead><tbody>
        ${list.slice(0, SHOW).map((r) => `<tr class="${r.fix && mt.picked[r.id] ? '' : 'inactive'}"><td>${r.fix ? `<input type="checkbox" data-r="${esc(r.id)}" ${mt.picked[r.id] ? 'checked' : ''} aria-label="Fix ${esc(r.label)} ${esc(U.fmtDate(r.date))}">` : ''}</td><td>${UI.date(r.date)}</td><td>${r.t ? UI.txnLink(r.t, r.label + (r.num ? ' ' + r.num : '')) : esc(r.label + (r.num ? ' ' + r.num : ''))}</td><td>${esc(r.payee)}</td><td class="num">${UI.money(r.amount)}</td>
          <td class="small">${esc(r.what.join('; '))}${r.why ? `<br><span class="warn-text">By hand: ${esc(r.why)}.</span>` : ''}${!r.sure && r.t && r.q ? `<br><span class="warn-text">Probably the same entry. Tick it if it is.</span> <button class="btn small" data-not="${esc(r.id)}">Not the same</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
        ${list.length > SHOW ? `<p class="muted small">Showing ${SHOW} of ${n0(list.length)}; search to narrow. Tick all covers every one.</p>` : ''}</section>
      <section class="card qu-step"><h2>Accounts that differ</h2>
        <div class="scroll-x"><table class="data compact" data-testid="qm-accounts"><thead><tr><th>Activity ${esc(U.fmtDate(mt.from))} – ${esc(U.fmtDate(mt.to))}</th><th class="num">VaultBook</th><th class="num">QuickBooks</th><th class="num">Difference</th><th class="num">After the ticked fixes</th></tr></thead><tbody>
        ${acc.map((a) => accRow(esc(a.name), dir(a) * a.vb, dir(a) * a.qb, dir(a) * after[a.key])).join('')}</tbody><tfoot>${accRow('Net income', sums[0], sums[1], sums[2], 'grand')}</tfoot></table></div></section>`
        : `<div class="banner ok" data-testid="qm-ok"><strong>QuickBooks matches VaultBook.</strong>&nbsp;All ${n0(c.matched)} entries from ${esc(U.fmtDate(mt.from))} to ${esc(U.fmtDate(mt.to))} agree in date, account and amount.</div>`) : ''}`,
      'Checks every entry in both books: what QuickBooks is missing, what sits in another account, what differs, and brings QuickBooks in line with VaultBook.');
    bind(el, b, list);
  };

  function bind(el, b, list) {
    const $ = (s) => el.querySelector(s), re = () => UI.render(), on = (s, ev, f) => { const x = $(s); if (x) x.addEventListener(ev, f); };
    const code = () => { mt.code = $('#qm-code').value.trim(); if (/^\d{6}$/.test(mt.code)) return true; UI.toast('Type the 6-digit link code the QuickBooks tool shows.', 'warn'); return false; };
    on('#qm-code', 'change', () => { mt.code = $('#qm-code').value.trim(); });
    ['from', 'to'].forEach((k) => U.dateCommit($('#qm-' + k), () => {}, () => { const v = $('#qm-' + k).value; if (!U.isDate(v)) return; mt[k] = v; if (mt.from > mt.to) mt[k === 'from' ? 'to' : 'from'] = v; if (mt.full) compare(b); re(); }));
    on('#qm-check', 'click', () => { if (!code()) return; mt.err = ''; mt.run = null;
      UI.busy($('#qm-check'), () => check(b).then(() => { mt.stale = false; }, (e) => { mt.err = e.message; }).then(here)); });
    on('#qm-file', 'change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      const rd = new FileReader();
      rd.onload = () => { let d = null; try { d = JSON.parse(String(rd.result).replace(/^\ufeff/, '')); } catch (x) { /* below */ }
        if (!d || d.format !== 'vaultbook-qb-full') { UI.toast('Choose the full QuickBooks export (VaultBook-QB-full-….json).', 'error'); return; }
        Object.assign(mt, { full: d, source: f.name, linked: false, stale: false, run: null, okCo: false }); compare(b); re(); };
      rd.readAsText(f); });
    el.querySelectorAll('[data-cat]').forEach((x) => x.addEventListener('click', () => { mt.cat = x.dataset.cat; mt.q = ''; re(); }));
    el.querySelectorAll('[data-r]').forEach((x) => x.addEventListener('change', () => { if (x.checked) mt.picked[x.dataset.r] = 1; else delete mt.picked[x.dataset.r]; re(); }));
    on('#qm-all', 'change', (e) => { const v = e.target.checked; list.forEach((r) => { if (r.fix && v) mt.picked[r.id] = 1; else delete mt.picked[r.id]; }); re(); });
    el.querySelectorAll('[data-not]').forEach((x) => x.addEventListener('click', () => { mt.reject[x.dataset.not] = 1; compare(b); re(); }));
    on('#qm-okco', 'change', (e) => { mt.okCo = e.target.checked; re(); });
    on('#qm-q', 'input', () => { mt.q = $('#qm-q').value; clearTimeout(mt.t); mt.t = setTimeout(() => { re(); const x = document.getElementById('qm-q'); if (x) { x.focus(); x.setSelectionRange(x.value.length, x.value.length); } }, 250); });
    on('#qm-halt', 'click', (e) => { mt.run.halt = true; e.target.disabled = true; });
    on('#qm-fixb', 'click', () => { if (code()) fix(b); });
    on('#qm-same', 'click', () => { if (!code()) return; mt.picked = {}; mt.cmp.rows.forEach((r) => { if (r.fix) mt.picked[r.id] = 1; }); fix(b); });
    on('#qm-dl', 'click', () => U.download('VaultBook-QB-match-' + (b.company.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'company') + '-' + U.today() + '.json', OB.qbupdate.toText(M.file(M.batches(b, mt.cmp, mt.picked))), 'application/json'));
    on('#qm-xlsx', 'click', () => { const nm = {}; M.CATS.forEach((x) => { nm[x[0]] = x[1]; });
      UI.exportMatrix('QuickBooks_match', [[{ v: b.company.name, bold: true }], [{ v: 'VaultBook against QuickBooks, ' + U.fmtDate(mt.from) + ' to ' + U.fmtDate(mt.to), bold: true }], [], ['Difference', 'Date', 'Entry', 'No.', 'Name', 'Amount', 'What differs', 'Fix'].map((h) => ({ v: h, bold: true }))]
        .concat(mt.cmp.rows.map((r) => [nm[r.cat], U.fmtDate(r.date), r.label, r.num, r.payee, { v: r.amount / 100, money: true }, r.what.join('; '), r.fix ? { add: 'Record in QuickBooks', edit: 'Change in QuickBooks', void: 'Void in QuickBooks' }[r.fix] : 'By hand: ' + r.why])), 'xlsx', { report: true }); });
  }
})();
