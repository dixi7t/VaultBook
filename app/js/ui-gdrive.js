/* global OB */
/* VaultBook — Google Drive backup: Settings card, topbar status, automatic backups, restore from Drive.
 * The engine (encryption, Drive calls, device state) is js/gdrive.js. Everything here is opt-in: nothing touches
 * the network until the user presses Connect or Restore from Google Drive. */
(function () {
  'use strict';
  const U = OB.util, UI = OB.ui, G = OB.gdrive, esc = U.esc;
  const D = UI.gdrive = {};
  const TICK_MS = 30000;
  const run = { status: '', msg: '', busy: null, warned: false, deviceKey: undefined };

  const client = () => G.client(G.token);
  const ago = (iso) => {
    if (!iso) return '';
    const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
    if (s < 60) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    return new Date(iso).toLocaleString();
  };
  const size = (n) => (n == null ? '' : n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(1) + ' MB');

  /** The derived key this browser remembers, if it matches the connected Drive key file. */
  D.deviceKey = () => {
    if (run.deviceKey !== undefined) return Promise.resolve(run.deviceKey);
    return G.loadDeviceKey().then((k) => (run.deviceKey = k && k.key && k.keyId === G.state().keyId ? k : null));
  };
  D.connected = () => !!G.state().keyId;

  /* ---------------- passphrase dialogs ---------------- */
  function askPassphrase(title, intro) {
    return UI.modal({
      title,
      html: `${intro}<label class="field"><span>Drive backup passphrase</span><input id="gd-pass" type="password" autocomplete="current-password"></label>`,
      actions: [{ label: 'Cancel', value: null }, { label: 'Unlock', primary: true, collect: (m) => m.querySelector('#gd-pass').value || false }]
    });
  }
  function askNewPassphrase() {
    return UI.modal({
      title: 'Choose a Drive backup passphrase',
      html: `<p>VaultBook encrypts your books with this passphrase <strong>before</strong> they leave this computer. Google stores only scrambled data.</p>
        <div class="banner warn">Write it down and keep it safe. Neither Google nor VaultBook can recover it. Without it, the Drive copies can't be opened.</div>
        <label class="field"><span>Passphrase (at least ${G.MIN_PASSPHRASE} characters)</span><input id="gd-p1" type="password" autocomplete="new-password"></label>
        <label class="field"><span>Type it again</span><input id="gd-p2" type="password" autocomplete="new-password"></label>
        <label class="check"><input type="checkbox" id="gd-ok"> I've written it down. I understand it can't be recovered.</label>
        <p id="gd-msg" class="warn-text small" role="alert" hidden></p>`,
      actions: [{ label: 'Cancel', value: null }, { label: 'Use this passphrase', primary: true, collect: (m) => {
        const p1 = m.querySelector('#gd-p1').value, p2 = m.querySelector('#gd-p2').value, msg = m.querySelector('#gd-msg');
        const probs = G.passphraseProblems(p1);
        if (!probs.length && p1 !== p2) probs.push('The two passphrases are different.');
        if (!probs.length && !m.querySelector('#gd-ok').checked) probs.push('Tick the box to confirm you saved the passphrase.');
        if (probs.length) { msg.textContent = probs.join(' '); msg.hidden = false; return false; }
        return p1;
      } }]
    });
  }
  /** Ask until the passphrase opens the key file (or the user cancels). Resolves the key or null. */
  function unlockKeyFile(kf, intro) {
    const attempt = (note) => askPassphrase('Unlock your Drive backups', (note ? `<div class="banner danger">${esc(note)}</div>` : '') + intro).then((p) => {
      if (!p) return null;
      UI.toast('Checking the passphrase…');
      return G.openKeyFile(kf, p).catch((e) => { if (e.code === 'BAD_SECRET') return attempt(e.message); throw e; });
    });
    return attempt('');
  }

  /* ---------------- connect / disconnect ---------------- */
  function needClientId() {
    const why = G.unavailableReason(G.clientId());
    if (why) { const e = new Error(why); e.code = 'UNAVAILABLE'; throw e; }
  }
  /** Sign in (from a click), find or create the key file, remember the key on this device. Resolves { key, keyId, client } or null. */
  function signInAndUnlock(purpose) {
    needClientId();
    const st = G.state();
    let c, kf;
    return G.signIn(G.clientId(), st.email).then(() => {
      c = client();
      return Promise.all([c.about().catch(() => ({})), G.getKeyFile(c)]);
    }).then(([user, found]) => {
      G.saveState({ email: user.emailAddress || st.email || '' });
      kf = found;
      if (kf) {
        return D.deviceKey().then((dk) => dk && dk.keyId === kf.keyId ? dk.key
          : unlockKeyFile(kf, `<p>This Google account${user.emailAddress ? ' (' + esc(user.emailAddress) + ')' : ''} already has VaultBook backups. Enter the passphrase you chose when you first turned on Drive backup.</p>`));
      }
      if (purpose === 'restore') return 'none';
      return askNewPassphrase().then((p) => {
        if (!p) return null;
        UI.toast('Setting up encryption…');
        return G.newKeyFile(p).then((r) => G.putKeyFile(c, r.keyFile).then(() => { kf = r.keyFile; return r.key; }));
      });
    }).then((key) => {
      if (key === 'none') return 'none';
      if (!key) return null;
      return G.saveDeviceKey(key, kf.keyId).catch(() => null).then(() => {
        run.deviceKey = { key, keyId: kf.keyId };
        G.saveState({ keyId: kf.keyId });
        return { key, keyId: kf.keyId, client: c };
      });
    });
  }
  D.connect = () => signInAndUnlock('backup').then((r) => {
    if (!r) return;
    G.saveState({ enabled: true });
    run.status = ''; run.msg = '';
    UI.toast('Google Drive backup is on.');
    return UI.book ? D.backupNow({ force: true }) : null;
  }).finally(paint);
  D.reconnect = () => {
    needClientId();
    return G.signIn(G.clientId(), G.state().email).then(() => { run.status = ''; run.warned = false; paint(); return UI.book ? D.backupNow() : null; }).finally(paint);
  };
  D.disconnect = () => UI.confirm('Turn off Google Drive backup on this browser?',
    `<p>VaultBook stops backing up to Google Drive and forgets the passphrase on this browser. The backups already in Drive stay there; you can restore them later with the passphrase.</p>
     <p class="muted small">To delete them from Google, open Google Drive → Settings → Manage apps → VaultBook → Delete hidden app data.</p>`, { ok: 'Turn off' })
    .then((yes) => {
      if (!yes) return;
      G.signOut();
      return G.forgetDeviceKey().then(() => {
        run.deviceKey = null; run.status = ''; run.msg = '';
        G.saveState({ enabled: false, keyId: '', email: '' });
        UI.toast('Google Drive backup turned off on this browser.');
        paint();
      });
    });

  /* ---------------- backing up ---------------- */
  /** Back up the open company. Skips when nothing changed since the last upload unless opts.force. */
  D.backupNow = (opts) => {
    opts = opts || {};
    if (run.busy) return run.busy;
    const b = UI.book;
    if (!b) return Promise.resolve(null);
    const id = b.company.id;
    run.busy = D.deviceKey().then((dk) => {
      if (!dk) { const e = new Error('Connect Google Drive first (Settings → Backup and restore).'); e.code = 'NOKEY'; throw e; }
      const inner = OB.backup.create(b), cs = G.companyState(id), now = new Date().toISOString();
      if (!opts.force && cs.lastAt && cs.lastChecksum === inner.checksum) { G.setCompanyState(id, { lastCheckAt: now, lastError: '' }); return 'unchanged'; }
      if (!G.hasToken()) { const e = new Error('Google sign-in has expired. Reconnect Google Drive.'); e.code = 'AUTH'; throw e; }
      run.status = 'busy'; paint();
      return (b.security ? OB.backup.createEncrypted(b, inner) : Promise.resolve(inner))
        .then((payload) => G.upload(client(), dk.key, dk.keyId, payload, { companyId: id }).then((file) => {
          G.setCompanyState(id, { lastAt: payload.createdAt, lastCheckAt: now, lastChecksum: inner.checksum, lastFileId: file.id, lastSize: file.size ? +file.size : null, lastError: '' });
          return file;
        }));
    }).then((r) => { run.status = ''; run.msg = ''; return r; }, (e) => {
      run.status = e.code === 'AUTH' ? 'reconnect' : 'error'; run.msg = e.message;
      if (e.code !== 'AUTH') G.setCompanyState(id, { lastError: e.message, lastErrorAt: new Date().toISOString() });
      throw e;
    }).finally(() => { run.busy = null; paint(); });
    return run.busy;
  };

  /** Runs every 30 seconds while VaultBook is open. Never opens a sign-in window by itself. */
  function tick() {
    const st = G.state(), b = UI.book;
    if (b && st.enabled && st.keyId && G.isDue(st, G.companyState(b.company.id), Date.now())) {
      if (!G.hasToken()) {
        run.status = 'reconnect';
        if (!run.warned) { run.warned = true; UI.toast('Google Drive backup is paused until you reconnect. Use the Drive button at the top.', 'error'); }
      } else D.backupNow().catch(() => {});
    }
    paint();
  }

  /* ---------------- topbar status chip ---------------- */
  function chip() {
    let el = document.getElementById('gd-chip');
    if (el) return el;
    const anchor = document.getElementById('save-status');
    if (!anchor) return null;
    el = document.createElement('button');
    el.type = 'button'; el.id = 'gd-chip'; el.className = 'gd-chip'; el.hidden = true; el.dataset.testid = 'topbar-gdrive';
    el.addEventListener('click', () => {
      if (run.status === 'reconnect') D.reconnect().catch(UI.error);
      else location.hash = '#/settings?tab=backup';
    });
    anchor.insertAdjacentElement('afterend', el);
    return el;
  }
  function chipState() {
    const st = G.state(), b = UI.book;
    if (!b || !st.keyId) return null;
    const cs = G.companyState(b.company.id);
    if (run.status === 'busy') return { cls: 'busy', text: 'Backing up…', title: 'Uploading an encrypted backup to Google Drive' };
    if (run.status === 'reconnect') return { cls: 'warn', text: 'Reconnect Drive', title: 'Google sign-in expired. Click to sign in again and resume Drive backups.' };
    if (run.status === 'error' || cs.lastError) return { cls: 'warn', text: 'Drive backup failed', title: (run.msg || cs.lastError || '') + ' — click for details' };
    if (!st.enabled) return { cls: 'off', text: 'Drive backup off', title: 'Automatic Google Drive backup is off' };
    return { cls: 'ok', text: cs.lastAt ? 'Drive ✓ ' + ago(cs.lastAt) : 'Drive: not yet', title: cs.lastAt ? 'Last Google Drive backup ' + new Date(cs.lastAt).toLocaleString() : 'No Google Drive backup of this company yet' };
  }
  function paint() {
    const el = chip();
    if (el) {
      const s = chipState();
      el.hidden = !s;
      if (s) { el.className = 'gd-chip ' + s.cls; el.title = s.title; el.setAttribute('aria-label', 'Google Drive backup: ' + s.text); el.innerHTML = `<span aria-hidden="true">☁</span> <span>${esc(s.text)}</span>`; }
    }
    // the Settings card redraws only when what it shows changed (so an open <details> or a focused field is left alone)
    const card = document.getElementById('gd-card');
    if (card && card.dataset.sig !== sig()) D.card(card);
  }
  D.paint = paint;
  const sig = () => { const st = G.state(), b = UI.book; return JSON.stringify([st.keyId, st.enabled, st.email, st.clientId, run.status, G.hasToken(), b && G.companyState(b.company.id)]); };

  /* ---------------- Settings → Backup and restore card ---------------- */
  D.card = (el) => {
    const st = G.state(), b = UI.book, cid = G.clientId(), why = G.unavailableReason(cid);
    const cs = b ? G.companyState(b.company.id) : {};
    const advanced = `<details class="gd-adv"${!cid ? ' open' : ''}><summary>Google OAuth client ID${cid ? '' : ' (needed once)'}</summary>
        <p class="muted small">Whoever hosts this copy of VaultBook creates a free "Web application" OAuth client in Google Cloud and allows this address (${esc(location.origin || '')}) as a JavaScript origin. See docs/GOOGLE_DRIVE_BACKUP.md in the VaultBook repository. The ID is not secret.</p>
        <div class="row gap"><input id="gd-cid" class="grow" value="${esc(st.clientId || '')}" placeholder="${esc(G.CLIENT_ID || '1234567890-abc.apps.googleusercontent.com')}" aria-label="Google OAuth client ID">
        <button class="btn" id="gd-cid-save" type="button">Save</button></div></details>`;
    let body;
    if (why) {
      body = `<div class="banner info">${esc(why)}</div>`;
    } else if (!D.connected()) {
      body = `<p>Keep an encrypted copy of your books in <strong>your own Google Drive</strong>, so they survive clearing browser data, a new browser or a new computer. VaultBook backs up the open company every few minutes while it's open, and you can back up or restore any time.</p>
        <ul class="muted small"><li>Encrypted on this computer with a passphrase only you know (AES-256). Google can't read it.</li>
        <li>Saved in a hidden VaultBook folder: VaultBook can't see your other Drive files, and they don't fill your file list.</li>
        <li>The last ${G.KEEP} versions of each company are kept.</li></ul>
        <button class="btn primary" id="gd-connect" type="button">Connect Google Drive</button>`;
    } else {
      const iv = G.INTERVALS.map((m) => `<option value="${m}"${+st.intervalMin === m ? ' selected' : ''}>every ${m} minutes</option>`).join('');
      const status = run.status === 'busy' ? 'Backing up now…'
        : run.status === 'reconnect' ? '<span class="warn-text">Paused: Google sign-in expired. Reconnect to continue.</span>'
        : cs.lastError ? `<span class="warn-text">Last attempt failed: ${esc(cs.lastError)}</span>`
        : cs.lastAt ? `Last Drive backup: ${esc(new Date(cs.lastAt).toLocaleString())}${cs.lastSize ? ' (' + size(cs.lastSize) + ')' : ''}${cs.lastCheckAt && cs.lastCheckAt > cs.lastAt ? ` · checked ${esc(ago(cs.lastCheckAt))}, no changes since` : ''}`
        : 'No Drive backup of this company yet.';
      body = `<p>Connected${st.email ? ` as <strong>${esc(st.email)}</strong>` : ''}. Backups are encrypted with your passphrase before upload.</p>
        <p data-testid="gd-status">${status}</p>
        <div class="row gap wrap">
          <label class="check"><input type="checkbox" id="gd-auto"${st.enabled ? ' checked' : ''}> Back up automatically</label>
          <select id="gd-int" aria-label="How often"${st.enabled ? '' : ' disabled'}>${iv}</select>
        </div>
        <p class="muted small">Automatic backups run while VaultBook is open and only when something changed. Google limits a browser sign-in to about an hour, so after that (or after reopening VaultBook) press <em>Reconnect</em> once; the passphrase is remembered on this browser.</p>
        <div class="row gap wrap">
          ${b ? '<button class="btn primary" id="gd-now" type="button">Back up now</button>' : ''}
          ${!G.hasToken() ? '<button class="btn" id="gd-re" type="button">Reconnect</button>' : ''}
          <button class="btn" id="gd-versions" type="button">Versions and restore…</button>
          <button class="btn ghost" id="gd-off" type="button">Turn off on this browser</button>
        </div>`;
    }
    el.innerHTML = `<h2>Google Drive backup</h2>${body}${location.protocol === 'file:' ? '' : advanced}`;
    el.dataset.sig = sig();
    const on = (sel, ev, fn) => { const x = el.querySelector(sel); if (x) x.addEventListener(ev, fn); };
    on('#gd-connect', 'click', (e) => UI.busy(e.target, D.connect).catch(UI.error));
    on('#gd-now', 'click', (e) => UI.busy(e.target, () => (G.hasToken() ? Promise.resolve() : D.reconnectOnly()).then(() => D.backupNow({ force: true })).then((r) => UI.toast(r === 'unchanged' ? 'Already up to date.' : 'Backed up to Google Drive.'))).catch(UI.error));
    on('#gd-re', 'click', (e) => UI.busy(e.target, D.reconnect).catch(UI.error));
    on('#gd-off', 'click', () => D.disconnect().catch(UI.error));
    on('#gd-versions', 'click', () => D.restoreFlow(b ? b.company.id : null).catch(UI.error));
    on('#gd-auto', 'change', (e) => { G.saveState({ enabled: e.target.checked }); run.warned = false; UI.toast(e.target.checked ? 'Automatic Drive backup on.' : 'Automatic Drive backup off.'); D.card(el); paint(); });
    on('#gd-int', 'change', (e) => { G.saveState({ intervalMin: +e.target.value }); UI.toast('Drive backup every ' + e.target.value + ' minutes.'); });
    on('#gd-cid-save', 'click', () => { G.saveState({ clientId: el.querySelector('#gd-cid').value.trim() }); UI.toast('Client ID saved on this browser.'); D.card(el); });
  };
  D.reconnectOnly = () => { needClientId(); return G.signIn(G.clientId(), G.state().email).then(() => { run.status = ''; }); };

  /* ---------------- restore from Drive ---------------- */
  /** Pick a backup from Drive and hand it to the normal restore (validation, then confirm). currentId: open company. */
  D.restoreFlow = (currentId) => {
    const why = G.unavailableReason(G.clientId());
    if (why) return askClientId(why).then((ok) => (ok ? D.restoreFlow(currentId) : null));
    let unlocked;
    return (G.hasToken() && run.deviceKey ? Promise.resolve({ key: run.deviceKey.key, keyId: run.deviceKey.keyId, client: client() }) : signInAndUnlock('restore'))
      .then((r) => {
        if (r === 'none') return UI.modal({ title: 'No Drive backups yet', html: '<p>This Google account has no VaultBook backups. Open a company and turn on Google Drive backup in Settings → Backup and restore.</p>' }).then(() => null);
        if (!r) return null;
        unlocked = r;
        UI.toast('Reading your Drive backups…');
        return G.listBackups(r.client, r.key).then(pick);
      })
      .then((fileId) => {
        if (!fileId) return null;
        UI.toast('Downloading and decrypting…');
        return G.fetchBackup(unlocked.client, unlocked.key, fileId).then((bk) => {
          UI.restoreFlow(new Blob([JSON.stringify(bk)], { type: 'application/json' }), currentId, { keepId: true });
        });
      })
      .finally(paint);
  };
  function pick(list) {
    if (!list.length) return UI.modal({ title: 'No Drive backups yet', html: '<p>This Google account has no VaultBook backups yet.</p>' }).then(() => null);
    const by = {};
    list.forEach((f) => { (by[f.companyId] = by[f.companyId] || []).push(f); });
    const rows = Object.keys(by).map((cid) => {
      const vs = by[cid], name = (vs[0].label && vs[0].label.companyName) || 'Company ' + cid;
      return `<tr><td><strong>${esc(name)}</strong>${vs[0].label && vs[0].label.protected ? ' <span class="badge">🔒 Protected</span>' : ''}<div class="muted small">${vs.length} version${vs.length === 1 ? '' : 's'}${vs[0].label && vs[0].label.counts ? ' · ' + (+vs[0].label.counts.transactions).toLocaleString() + ' transactions in the newest' : ''}</div></td>
        <td><select data-cid="${esc(cid)}" aria-label="Version of ${esc(name)}">${vs.map((v, i) => `<option value="${esc(v.id)}">${esc(new Date(v.createdAt).toLocaleString())}${i === 0 ? ' (newest)' : ''}${v.size ? ' · ' + size(v.size) : ''}</option>`).join('')}</select></td>
        <td><button type="button" class="btn small primary" data-restore="${esc(cid)}">Restore…</button></td></tr>`;
    }).join('');
    return UI.modal({
      title: 'Restore from Google Drive', wide: true,
      html: `<p>Choose a company and a version. VaultBook checks the backup before anything changes, then asks whether to restore it as a new company or replace the existing one.</p>
        <table class="data gd-list"><thead><tr><th>Company</th><th>Version</th><th><span class="sr-only">Restore</span></th></tr></thead><tbody>${rows}</tbody></table>`,
      actions: [{ label: 'Close', value: null }],
      onMount: (m, close) => m.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-restore]');
        if (btn) close(m.querySelector(`select[data-cid="${CSS.escape(btn.dataset.restore)}"]`).value);
      })
    });
  }
  function askClientId(why) {
    if (location.protocol === 'file:' || !/client id/i.test(why)) return UI.modal({ title: 'Google Drive is not available here', html: `<p>${esc(why)}</p>` }).then(() => false);
    return UI.modal({
      title: 'Set up Google sign-in',
      html: `<p>${esc(why)}</p><p class="muted small">Paste the OAuth client ID for this address (${esc(location.origin)}). See docs/GOOGLE_DRIVE_BACKUP.md in the VaultBook repository.</p>
        <label class="field"><span>Google OAuth client ID</span><input id="gd-cid2" placeholder="1234567890-abc.apps.googleusercontent.com"></label>`,
      actions: [{ label: 'Cancel', value: null }, { label: 'Save', primary: true, collect: (m) => m.querySelector('#gd-cid2').value.trim() || false }]
    }).then((v) => { if (!v) return false; G.saveState({ clientId: v }); return true; });
  }

  /* ---------------- start ---------------- */
  setInterval(tick, TICK_MS);
  window.addEventListener('hashchange', () => setTimeout(paint, 0));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') tick(); });
  setTimeout(tick, 1500);
})();
