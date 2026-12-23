/* global OB */
/* VaultBook — Company > Claude: share a company with the Claude desktop app and approve what Claude prepares.
 * The two programs meet in one folder the user picks (the add-on is tools/claude-mcp). VaultBook writes books/ and
 * results/, the add-on writes proposals/ and reports/. Nothing here uses the network, and nothing is posted until the
 * user presses Approve. The rules for changes are in js/claude.js. */
(function () {
  'use strict';
  const U = OB.util, UI = OB.ui, C = OB.claude, esc = U.esc;
  const P = UI.claude = {};
  const KEY = 'OfflineBooksUS.claude.v1', KDB = 'OfflineBooksUS-claude', TICK_MS = 5000, QUIET_MS = 4000;
  const ADDON = 'tools/VaultBook-Claude.mcpb', FOLDER = 'VaultBook Claude';
  const run = { dir: undefined, access: '', busy: false, dirtyAt: 0, sig: '', error: '', addon: null, list: [], looks: {}, off: {}, files: new Map(), told: '' };

  /* ---------------- what this browser remembers ---------------- */
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  const co = (id) => ((load().companies || {})[id]) || {};
  const saveCo = (id, patch) => { const s = load(); s.companies = s.companies || {}; if (patch) s.companies[id] = Object.assign({}, s.companies[id], patch); else delete s.companies[id]; localStorage.setItem(KEY, JSON.stringify(s)); };
  function store(mode, fn) {   // folder handles can only be kept in IndexedDB
    return new Promise((res, rej) => {
      const r = indexedDB.open(KDB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('handles');
      r.onerror = () => rej(r.error);
      r.onsuccess = () => {
        const db = r.result, tx = db.transaction('handles', mode), q = fn(tx.objectStore('handles'));
        tx.oncomplete = () => { db.close(); res(q.result); };
        tx.onerror = tx.onabort = () => { db.close(); rej(tx.error); };
      };
    });
  }
  const supported = () => typeof window.showDirectoryPicker === 'function';
  const sharing = () => !!(UI.book && co(UI.book.company.id).on);

  /* ---------------- the folder ---------------- */
  async function folder() {
    if (run.dir === undefined) run.dir = await store('readonly', (s) => s.get('folder')).catch(() => null) || null;
    run.access = !run.dir ? 'none' : await run.dir.queryPermission({ mode: 'readwrite' }).catch(() => 'prompt');
    return run.access === 'granted' ? run.dir : null;
  }
  const sub = (name, create) => run.dir.getDirectoryHandle(name, { create: !!create }).catch((e) => { if (e.name === 'NotFoundError' && !create) return null; throw e; });
  async function write(dir, name, text) {
    const w = await (await (await sub(dir, true)).getFileHandle(name, { create: true })).createWritable();
    try { await w.write(text); } catch (e) { await w.abort().catch(() => {}); throw e; }
    await w.close();
  }
  async function readFile(dir, name) {
    const d = dir ? await sub(dir) : run.dir;
    if (!d) return null;
    try { return await (await (await d.getFileHandle(name)).getFile()).text(); } catch (e) { if (e.name === 'NotFoundError') return null; throw e; }
  }
  async function remove(dir, name) { const d = await sub(dir); if (d) await d.removeEntry(name).catch((e) => { if (e.name !== 'NotFoundError') throw e; }); }

  /* ---------------- books out ---------------- */
  const signature = (b) => JSON.stringify([b.company.id, b.security || null, UI.period ? UI.period() : null]);   // things that matter to the copy but are not saved through the adapter
  function watch(b) {   // every save of the open company marks the shared copy as out of date
    if (b.adapter._claudeWatched) return;
    const put = b.adapter.putMany;
    b.adapter.putMany = function () { return put.apply(this, arguments).then((r) => { run.dirtyAt = Date.now(); return r; }); };
    b.adapter._claudeWatched = true; run.dirtyAt = 1; run.sig = '';
  }
  P.update = async () => {
    const b = UI.book;
    if (!b || !await folder()) throw new Error('VaultBook cannot reach the Claude folder. Press "Allow access" on the Claude page.');
    const started = Date.now(), sig = signature(b), per = UI.period && UI.period();
    const text = await C.sealCopy(b, per ? { period: { from: per.from, to: per.to } } : {});
    if (UI.book !== b || !co(b.company.id).on) return;
    await write('books', b.company.id + '.json', text);
    if (run.dirtyAt <= started) run.dirtyAt = 0;
    run.sig = sig; run.error = '';
    saveCo(b.company.id, { lastAt: new Date().toISOString() });
  };

  /* ---------------- proposals in ---------------- */
  /** The open company's proposals, newest first: [{ p, results, open }]. Files are read again only when they changed. */
  async function scan() {
    const b = UI.book, d = await sub('proposals'), out = [], seen = new Set();
    if (d) for await (const [name, h] of d.entries()) {
      if (h.kind !== 'file' || !name.endsWith('.json') || !C.ID.test(name.slice(0, -5))) continue;
      seen.add(name);
      try {
        const f = await h.getFile(), stamp = f.lastModified + ':' + f.size + ':' + b.company.id;
        let hit = run.files.get(name);
        if (!hit || hit.stamp !== stamp) {
          hit = { stamp, p: null };
          const text = await f.text();
          if (JSON.parse(text).companyId === b.company.id) { const p = C.checkProposal(await C.unseal(b.dek || null, text), b.company.id); if (p.id === name.slice(0, -5)) hit.p = p; }
          run.files.set(name, hit);
        }
        if (hit.p) { const results = await resultsOf(hit.p.id); out.push({ p: hit.p, results, open: openOf(hit.p, results) }); }
      } catch (e) { /* half written, or not for this company: looked at again on the next round */ run.files.delete(name); }
    }
    run.files.forEach((v, k) => { if (!seen.has(k)) run.files.delete(k); });
    return out.sort((x, y) => String(y.p.createdAt).localeCompare(String(x.p.createdAt)));
  }
  async function resultsOf(id) {
    const text = await readFile('results', id + '.json');
    if (!text) return {};
    const r = await C.unseal(UI.book.dek || null, text);
    return r && r.id === id && r.changes ? r.changes : {};
  }
  const decided = (r) => !!r && (r.status === 'posted' || r.status === 'rejected');
  const openOf = (p, results) => p.changes.map((_, i) => i).filter((i) => !decided(results[i]));
  const only = (results) => { const o = {}; Object.keys(results).forEach((i) => { if (decided(results[i])) o[i] = results[i]; }); return o; };
  const saveResults = async (p, changes) => write('results', p.id + '.json', await C.seal(UI.book.dek || null, { format: C.RESULT_FORMAT, v: 1, id: p.id, companyId: p.companyId, updatedAt: new Date().toISOString(), changes }));

  /** One decision at a time, across tabs too: the result file is read again inside the lock, so nothing is decided twice. */
  const locked = (fn) => (navigator.locks ? navigator.locks.request('vaultbook-claude', fn) : fn());
  P.decide = (id, picks, approve) => locked(async () => {
    const b = UI.book, text = await readFile('proposals', id + '.json');
    if (!text) throw new Error('Claude has withdrawn this proposal.');
    const p = C.checkProposal(await C.unseal(b.dek || null, text), b.company.id), shown = run.list.find((x) => x.p.id === id);
    if (!shown || JSON.stringify(shown.p) !== JSON.stringify(p)) { run.files.clear(); throw new Error('This proposal changed since it was shown. Look at it again.'); }
    const results = await resultsOf(id), n = { posted: 0, rejected: 0, failed: 0 }, errors = [];
    for (const i of picks) {
      if (decided(results[i])) continue;
      const at = new Date().toISOString();
      if (!approve) results[i] = { status: 'rejected', at };
      else try {
        const r = await C.apply(b, p.changes[i], C.context(p, i, C.refs(p, results)));
        results[i] = { status: 'posted', at, kind: r.kind, ids: r.ids, label: r.label };
      } catch (e) { results[i] = { status: 'failed', at, message: e.message }; errors.push('Change ' + (i + 1) + ': ' + e.message); }
      n[results[i].status]++;
      await saveResults(p, results);   // after every change: if the browser stops half way, the next look is still right
    }
    return { n, errors };
  });

  /* ---------------- the round every few seconds ---------------- */
  let round = null, pruned = false;
  /** A company deleted from VaultBook must not stay readable in the folder. */
  async function prune() {
    pruned = true;
    const have = new Set((await OB.db.listCompanies()).map((c) => c.id));
    for (const id of Object.keys(load().companies || {})) if (!have.has(id)) { await remove('books', id + '.json'); saveCo(id, null); }
  }
  P.refresh = () => round || (round = turn().catch((e) => { run.error = e.message; }).finally(() => { round = null; paint(); }));
  async function turn() {
    const b = UI.book;
    if (!b || !supported()) { run.list = []; return; }
    if (!sharing()) { run.list = []; run.files.clear(); if (UI.current && UI.current.name === 'claude') await folder(); return; }
    watch(b);
    if (!await folder()) { run.list = []; return; }
    if (!pruned) await prune();
    if (run.sig !== signature(b)) run.dirtyAt = run.dirtyAt || 1;
    if (run.dirtyAt && Date.now() - run.dirtyAt > QUIET_MS) await P.update();
    const a = await readFile('', 'addon.json').then((t) => (t ? JSON.parse(t) : null)).catch(() => null);
    run.addon = a && a.format === C.ADDON_FORMAT ? a : null;
    const list = await scan();
    if (UI.book !== b) return;
    run.list = list; run.error = '';
    const newest = list.find((x) => x.open.length);
    if (newest && run.told !== newest.p.id && !(UI.current && UI.current.name === 'claude')) UI.toast('Claude prepared changes for you to review: Company > Claude.');
    run.told = newest ? newest.p.id : run.told;
  }

  /* ---------------- topbar chip ---------------- */
  const waiting = () => run.list.reduce((n, x) => n + x.open.length, 0);
  function chipState() {
    if (!sharing() || !supported()) return null;
    if (run.access === 'none' || run.access === 'prompt' || run.access === 'denied') return { cls: 'warn', text: 'Reconnect Claude', title: 'VaultBook needs permission to use the Claude folder again.' };
    if (run.error) return { cls: 'warn', text: 'Claude: problem', title: run.error };
    const n = waiting();
    return n ? { cls: 'wait', text: n + ' to approve', title: n + ' change' + (n === 1 ? '' : 's') + ' prepared by Claude, waiting for you' } : null;
  }
  function paint() {
    let el = document.getElementById('cld-chip');
    const anchor = document.getElementById('gd-chip') || document.getElementById('save-status');
    if (!el && anchor) {
      el = document.createElement('button');
      el.type = 'button'; el.id = 'cld-chip'; el.className = 'gd-chip'; el.hidden = true; el.dataset.testid = 'topbar-claude';
      el.addEventListener('click', () => { location.hash = '#/claude'; });
      anchor.insertAdjacentElement('afterend', el);
    }
    if (el) {
      const s = chipState();
      el.hidden = !s;
      if (s) { el.className = 'gd-chip ' + s.cls; el.title = s.title; el.setAttribute('aria-label', 'Claude: ' + s.text); el.textContent = s.text; }
    }
    const page = document.getElementById('cld-page');
    if (page && !run.busy && page.dataset.sig !== pageSig()) draw(page);
  }
  const pageSig = () => { const b = UI.book; return JSON.stringify([b && b.company.id, sharing(), run.access, run.error, run.addon && run.addon.version, run.list.map((x) => [x.p.id, x.results]), b && b.audit.length]); };

  /* ---------------- the page ---------------- */
  UI.routes.claude = (el) => {
    el.innerHTML = UI.page('Claude', '', '<div id="cld-page"></div>');
    draw(el.querySelector('#cld-page'));
    P.refresh();
  };
  const badge = (r) => (r.status === 'posted' ? '<span class="badge ok">Posted</span>' : r.status === 'rejected' ? '<span class="badge">Rejected</span>' : '<span class="badge danger">Failed</span>');
  const when = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString(); };

  async function draw(page) {
    const b = UI.book, sig = pageSig();
    page.dataset.sig = sig;
    if (!supported()) {
      page.innerHTML = '<div class="banner info">Connecting to Claude needs Chrome or Edge on a Windows or Mac computer, because this browser cannot share a folder with another program. Your books are not affected.</div>';
      return;
    }
    const open = run.list.filter((x) => x.open.length), done = run.list.filter((x) => !x.open.length).slice(0, 20);
    for (const x of open) {   // try each proposal on a copy of the books, so what is shown is what would be posted
      const k = x.p.id + '|' + JSON.stringify(x.results) + '|' + b.audit.length;
      if (!run.looks[x.p.id] || run.looks[x.p.id].k !== k) run.looks[x.p.id] = { k, look: await C.preview(b, x.p, only(x.results)) };
    }
    if (!page.isConnected || page.dataset.sig !== sig || UI.book !== b) return;
    const focus = document.activeElement && page.contains(document.activeElement) ? document.activeElement.dataset.f : '', openDetails = new Set([...page.querySelectorAll('details[open]')].map((d) => d.dataset.d));
    page.innerHTML = (run.error ? `<div class="banner warn" role="alert">${esc(run.error)}</div>` : '') +
      open.map((x) => proposal(x, run.looks[x.p.id].look)).join('') +
      (ready() && !open.length ? '<section class="card" data-testid="cld-none"><h2>Nothing waiting</h2><p>Changes Claude prepares appear here. Nothing is posted until you approve it.</p></section>' : '') +
      setup(b) + (done.length ? history(done) : '');
    page.querySelectorAll('details').forEach((d) => { if (openDetails.has(d.dataset.d)) d.open = true; });
    if (focus) { const f = page.querySelector(`[data-f="${CSS.escape(focus)}"]`); if (f) f.focus({ preventScroll: true }); }
    page.querySelectorAll('.cld-prop').forEach(count);
    bind(page);
  }
  const ready = () => sharing() && run.access === 'granted';

  function setup(b) {
    const on = sharing(), got = run.dir, ok = run.access === 'granted', last = co(b.company.id).lastAt;
    const step = (n, done, title, body) => `<li class="${done ? 'done' : ''}"><span class="cld-n" aria-hidden="true">${done ? '✓' : n}</span><div><h3>${title}${done ? '<span class="sr-only"> (done)</span>' : ''}</h3>${body}</div></li>`;
    const steps = `<ol class="cld-steps">` +
      step(1, !!run.addon, 'Add VaultBook to the Claude desktop app', `<p>${run.addon ? 'The add-on is using this folder (version ' + esc(run.addon.version) + ').' : 'Download the add-on, then in Claude open Settings &gt; Extensions &gt; Advanced settings &gt; Install Extension and choose the file. Leave its folder as it is: “' + FOLDER + '” in your user folder. The add-on creates that folder.'}</p>
        <a class="btn" href="${ADDON}" download data-testid="cld-addon">Download the add-on</a>`) +
      step(2, !!got && ok, 'Choose the same folder here', `<p>${got ? 'Folder: <strong>' + esc(got.name) + '</strong>.' : 'Pick the “' + FOLDER + '” folder in your user folder (the one with your name).'}${got && !ok ? ' The browser needs your permission again.' : ''}${got && ok && on && !run.addon ? ' <span class="warn-text">The add-on has not used this folder yet. If it is installed, check that it is set to this folder, then restart Claude.</span>' : ''}</p>
        ${got && !ok ? '<button type="button" class="btn primary" id="cld-allow" data-f="allow" data-testid="cld-allow">Allow access</button> ' : ''}<button type="button" class="btn${got ? '' : ' primary'}" id="cld-pick" data-f="pick" data-testid="cld-pick">${got ? 'Choose another folder' : 'Choose folder'}</button>`) +
      step(3, on, 'Share this company', `<label class="check"><input type="checkbox" id="cld-on" data-f="on" data-testid="cld-on"${on ? ' checked' : ''}${ok || on ? '' : ' disabled'}> Let Claude read <strong>${esc(b.company.name)}</strong></label>
        <p class="muted small">${on ? 'Last copy: ' + (last ? esc(when(last)) : 'not yet') + '. VaultBook saves a new copy a few seconds after each change while it is open. ' : ''}${b.security ? 'The copy is encrypted with this company’s password. Enter the same password in the add-on’s settings.' : 'The copy in the folder is not encrypted, because this company has no password.'}</p>
        ${on ? '<button type="button" class="btn" id="cld-now" data-f="now" data-testid="cld-now">Update now</button>' : ''}`) + '</ol>';
    const privacy = `<p class="muted small">What Claude reads to answer you is sent to Anthropic, like anything else you give Claude. Attached files, your logo and full tax IDs of customers and vendors are left out. Get your client’s agreement before you share their books.</p>`;
    const body = '<p>Ask the Claude desktop app about your books, have it run any report or save it to Excel, and let it prepare entries for you to approve here.</p>' + steps + privacy;
    return on && ok && run.addon ? `<section class="card"><details data-d="setup" data-testid="cld-setup"><summary><h2>Connected to Claude</h2><span class="muted small">${last ? 'Last copy ' + esc(when(last)) : ''}</span></summary>${body}</details></section>` : `<section class="card" data-testid="cld-setup"><h2>Connect Claude</h2>${body}</section>`;
  }

  function entryTable(e, old) {
    return `<table class="data compact cld-entry"><thead><tr><th>${old ? 'Now' : 'Account'}</th><th>Name / memo</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead><tbody>${e.lines.map((l) => `<tr><td>${esc(l.account)}</td><td class="memo">${esc([l.name, l.memo].filter(Boolean).join(' · '))}</td><td class="num">${l.debit ? UI.money(l.debit) : ''}</td><td class="num">${l.credit ? UI.money(l.credit) : ''}</td></tr>`).join('')}</tbody></table>`;
  }
  const head = (e) => [e.type + (e.number ? ' ' + e.number : ''), U.fmtDate(e.date), e.name, e.memo].filter(Boolean).join(' · ');
  function change(x, o) {
    const i = o.index, r = x.results[i];
    if (o.done) return `<li class="cld-ch"><span></span><div><p>${badge(o.done)} ${esc(o.title)}${o.done.label ? ': ' + esc(o.done.label) : ''}</p></div></li>`;
    const show = o.entries.slice(0, 25).map((e) => {
      const same = e.before && JSON.stringify(e.before.lines) === JSON.stringify(e.after.lines), void_ = e.after.status === 'void';
      return `<div class="cld-e"><p>${void_ ? 'Void ' : ''}<a href="#/txn/${esc(e.id)}"${e.before ? '' : ' hidden'}>${esc(head(e.before || e.after))}</a>${e.before ? '' : esc(head(e.after))}${e.before && !void_ && head(e.before) !== head(e.after) ? ' → <strong>' + esc(head(e.after)) + '</strong>' : ''}</p>
        ${e.before && !same && !void_ ? entryTable(e.before, true) + '<p class="small">Becomes</p>' : ''}${entryTable(void_ ? e.before : e.after)}</div>`;
    }).join('') + (o.entries.length > 25 ? `<p class="muted small">and ${o.entries.length - 25} more entries.</p>` : '');
    const facts = o.facts.length ? `<dl class="cld-facts">${o.facts.map(([k, was, now]) => `<div><dt>${esc(k)}</dt><dd>${was ? '<s>' + esc(was) + '</s> → ' : ''}${esc(now) || '(blank)'}</dd></div>`).join('')}</dl>` : '';
    return `<li class="cld-ch"><input type="checkbox" data-i="${i}" data-f="${esc(x.p.id)}:${i}" aria-label="Change ${i + 1}: ${esc(o.title)} ${esc(o.label || '')}"${run.off[x.p.id + ':' + i] ? '' : ' checked'}><div>
      <p><strong>${esc(o.title)}</strong>${o.label ? ': ' + esc(o.label) : ''}</p>${o.why ? `<p class="muted small">${esc(o.why)}</p>` : ''}
      ${o.ok ? '' : `<p class="warn-text" role="note">Cannot be posted: ${esc(o.error)}</p>`}${r && r.status === 'failed' && r.message !== o.error ? `<p class="warn-text small">Last try: ${esc(r.message)}</p>` : ''}
      ${o.warnings.map((w) => `<p class="warn-text small">Check: ${esc(w)}</p>`).join('')}${show}${facts}</div></li>`;
  }
  function proposal(x, look) {
    return `<section class="card cld-prop" data-id="${esc(x.p.id)}" data-testid="cld-prop"><h2>${esc(x.p.summary || 'Changes from Claude')}</h2>
      <p class="muted small">Prepared by Claude ${esc(when(x.p.createdAt))} · ${x.p.changes.length} change${x.p.changes.length === 1 ? '' : 's'}</p>
      <ol class="cld-list">${look.map((o) => change(x, o)).join('')}</ol>
      <div class="row gap wrap cld-act"><button type="button" class="btn primary" data-act="approve" data-f="${esc(x.p.id)}:a" data-testid="cld-approve">Approve and post</button>
        <button type="button" class="btn" data-act="reject" data-f="${esc(x.p.id)}:r" data-testid="cld-reject">Reject</button>${x.open.length > 1 ? `<label class="check"><input type="checkbox" data-all data-f="${esc(x.p.id)}:all"> All</label>` : ''}</div></section>`;
  }
  function history(done) {
    return `<section class="card"><details data-d="past" data-testid="cld-past"><summary><h2>Decided</h2><span class="muted small">${done.length} recent</span></summary>${done.map((x) => `<div class="cld-e"><p><strong>${esc(x.p.summary)}</strong> <span class="muted small">${esc(when(x.p.createdAt))}</span></p>
      <ul class="cld-past">${x.p.changes.map((ch, i) => { const r = x.results[i], t = r.kind === 'transaction' && r.ids && UI.book.txById[r.ids[0]]; return `<li>${badge(r)} ${t ? `<a href="#/txn/${esc(t.id)}">${esc(r.label)}</a>` : esc(r.label || C.TITLES[ch.action] || ch.action)}</li>`; }).join('')}</ul></div>`).join('')}</details></section>`;
  }

  const boxes = (s) => [...s.querySelectorAll('input[data-i]')];
  function count(s) {
    const all = boxes(s), n = all.filter((c) => c.checked).length, a = s.querySelector('[data-act=approve]'), r = s.querySelector('[data-act=reject]'), box = s.querySelector('[data-all]');
    a.disabled = r.disabled = !n;
    a.textContent = `Approve and post (${n})`; r.textContent = `Reject (${n})`;
    if (box) { box.checked = n === all.length; box.indeterminate = n > 0 && n < all.length; }
  }
  const settle = async (page) => { run.busy = false; await P.refresh(); if (page.isConnected) await draw(page); };

  function bind(page) {
    const on = (id, ev, fn) => { const x = page.querySelector(id); if (x) x.addEventListener(ev, fn); };
    const act = (btn, fn) => { run.busy = true; return UI.busy(btn, fn).catch((e) => { if (e.name !== 'AbortError') UI.error(e); }).then(() => settle(page)); };
    on('#cld-pick', 'click', (e) => act(e.currentTarget, async () => {
      const d = await window.showDirectoryPicker({ id: 'vaultbook-claude', mode: 'readwrite' });
      await store('readwrite', (s) => s.put(d, 'folder'));
      run.dir = d; run.files.clear(); run.dirtyAt = 1;
    }));
    on('#cld-allow', 'click', (e) => act(e.currentTarget, async () => {
      if (await run.dir.requestPermission({ mode: 'readwrite' }) !== 'granted') UI.toast('The browser did not get access to the folder.', 'error');
    }));
    on('#cld-now', 'click', (e) => act(e.currentTarget, () => P.update().then(() => UI.toast('Claude has the latest books.'))));
    on('#cld-on', 'change', (e) => {
      const box = e.currentTarget, b = UI.book, id = b.company.id;
      if (box.checked) { saveCo(id, { on: true }); watch(b); return act(null, () => P.update().then(() => UI.toast('Claude can now read ' + b.company.name + '.'))); }
      return UI.confirm('Stop sharing this company with Claude?', `<p>VaultBook deletes its copy from the folder, together with ${waiting() ? '<strong>' + waiting() + ' change(s) still waiting for you</strong> and ' : ''}Claude’s earlier proposals for this company. Posted entries stay in your books. Excel reports Claude saved stay in the folder.</p>`, { ok: 'Stop sharing' }).then((yes) => {
        if (!yes) { box.checked = true; return; }
        return act(null, () => P.stop(b));
      });
    });
    page.querySelectorAll('.cld-prop').forEach((s) => {
      const id = s.dataset.id;
      s.addEventListener('change', (e) => {
        if (e.target.matches('[data-all]')) boxes(s).forEach((c) => { c.checked = e.target.checked; });
        boxes(s).forEach((c) => { run.off[id + ':' + c.dataset.i] = !c.checked; });
        count(s);
      });
      s.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-act]');
        if (!btn) return;
        const picks = boxes(s).filter((c) => c.checked).map((c) => +c.dataset.i), yes = btn.dataset.act === 'approve';
        act(btn, () => P.decide(id, picks, yes).then(({ n, errors }) => {
          if (n.posted) UI.toast(n.posted + ' change' + (n.posted === 1 ? '' : 's') + ' posted.');
          if (n.rejected) UI.toast(n.rejected + ' change' + (n.rejected === 1 ? '' : 's') + ' rejected. Claude can see that.');
          if (errors.length) UI.toast((errors.length > 1 ? errors.length + ' changes were not posted. ' : 'Not posted. ') + errors[0], 'error');
        }));
      });
    });
  }
  /** Turn sharing off: VaultBook's copy and this company's proposals and results leave the folder. */
  P.stop = async (b) => {
    if (!await folder()) throw new Error('Press "Allow access" first, so VaultBook can delete its copy from the folder.');
    saveCo(b.company.id, null);
    if (round) await round;   // a copy being written right now is finished first, then deleted
    await remove('books', b.company.id + '.json');
    for (const x of await scan()) { await remove('proposals', x.p.id + '.json'); await remove('results', x.p.id + '.json'); }
    run.list = []; run.files.clear();
    UI.toast('Claude can no longer read ' + b.company.name + '.');
  };

  /* ---------------- start ---------------- */
  setInterval(() => { if (document.visibilityState === 'visible' || run.dirtyAt) P.refresh(); }, TICK_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') P.refresh(); });
  window.addEventListener('hashchange', () => setTimeout(paint, 0));
  setTimeout(P.refresh, 2000);
})();
