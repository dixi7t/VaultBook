/* global OB */
/* VaultBook — Google Drive backup: Settings card, topbar status, automatic backups, restore from Drive.
 * The engine (encryption, Drive calls, device state) is js/gdrive.js. Everything here is opt-in: nothing touches
 * the network until the user presses Sign in with Google. */
(function () {
  'use strict';
  const U = OB.util, UI = OB.ui, G = OB.gdrive, esc = U.esc;
  const D = UI.gdrive = {};
  const TICK_MS = 30000;
  const run = { status: '', msg: '', busy: null, warned: false, deviceKey: undefined, foreign: false };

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

  const when = (iso) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const plural = (n, one, many) => n.toLocaleString() + ' ' + (n === 1 ? one : many);
  const TRADE = 'Anyone who can open this Google account can open these backups, and Google could too. Keep the account safe with 2-Step Verification.';

  /** The derived key this browser remembers, if it matches the connected Drive key file. */
  D.deviceKey = () => {
    if (run.deviceKey !== undefined) return Promise.resolve(run.deviceKey);
    return G.loadDeviceKey().then((k) => (run.deviceKey = k && k.key && k.keyId === G.state().keyId ? k : null));
  };
  D.connected = () => !!G.state().keyId;

  const CID_HELP = 'A client ID looks like 1234567890-abc.apps.googleusercontent.com. Copy the whole line.';

  /* ---------------- passphrase dialogs ---------------- */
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
  /** Open the passphrase key file. Rejects with BAD_SECRET and a message that says what to do. */
  function tryPassphrase(kf, p) {
    const bad = (m) => { const e = new Error(m); e.code = 'BAD_SECRET'; return Promise.reject(e); };
    if (!p) return bad('Type the passphrase first.');
    if (G.isClientId(p)) return bad("That's the Google client ID, not the passphrase. The passphrase is the one you made up when you first turned on Drive backup.");
    UI.toast('Checking the passphrase…');
    return G.openKeyFile(kf, p);
  }
  /** This account's backups are locked with a passphrase and this browser doesn't have it.
   *  Resolves { key } (unlocked), 'fresh' (start again without it) or null. */
  function askOldPassphrase(s, simple, note) {
    return UI.modal({
      title: 'This Google account has older, locked backups',
      html: `${note ? `<div class="banner danger" role="alert">${esc(note)}</div>` : ''}<p>${s.email ? '<strong>' + esc(s.email) + '</strong> has' : 'This account has'} VaultBook backups locked with a passphrase you chose earlier.${simple ? ' Enter it once and VaultBook copies the newest backup of each company, so from now on signing in with Google is enough.' : ''}</p>
        <label class="field"><span>Old backup passphrase</span><input id="gd-pass" type="password" autocomplete="current-password"></label>
        ${simple ? "<p class=\"muted small\">Forgot it? Start fresh: VaultBook backs up the company you have open here with Google sign-in only. The old locked backups are kept, not deleted.</p>" : ''}`,
      actions: [{ label: 'Cancel', value: null }].concat(simple ? [{ label: 'I forgot it: start fresh', value: 'fresh' }] : [], [{ label: 'Unlock', primary: true, collect: (m) => ({ pass: m.querySelector('#gd-pass').value }) }])
    }).then((r) => {
      if (!r || r === 'fresh') return r;
      return tryPassphrase(s.passFile, r.pass).then((key) => ({ key }), (e) => { if (e.code === 'BAD_SECRET') return askOldPassphrase(s, simple, e.message); throw e; });
    });
  }

  /* ---------------- connect / disconnect ---------------- */
  function needClientId() {
    const why = G.unavailableReason(G.clientId());
    if (why) { const e = new Error(why); e.code = 'UNAVAILABLE'; throw e; }
  }
  const otherAccount = (email) => { const st = G.state(); return !!(st.keyId && st.email && email && st.email !== email); };
  /** Sign in (from a click) and read which keys this account has. Changes nothing on this device.
   *  Resolves { client, email, passFile, google: { key, keyId } | null, keys: { keyId: key } }. */
  function openSession(opts) {
    needClientId();
    const st = G.state(), c = client();
    run.foreign = true;   // hold automatic backups until we know which account this is
    return (G.hasToken() && !opts.choose ? Promise.resolve() : G.signIn(G.clientId(), opts.choose ? '' : st.email, opts.choose).then(() => { run.signedIn = true; }))
      .then(() => Promise.all([c.about().catch(() => ({})), G.getKeyFile(c), G.getGoogleKeyFile(c), D.deviceKey()]))
      .then(([user, passFile, gFile, dk]) => {
        const s = { client: c, email: user.emailAddress || '', passFile, google: null, keys: {} };
        run.foreign = otherAccount(s.email) || !!(opts.choose && !s.email && st.keyId);   // looking at another account: automatic backups must not go there
        if (dk) s.keys[dk.keyId] = dk.key;
        if (!gFile) return s;
        return G.openGoogleKey(gFile).then((key) => { s.google = { key, keyId: gFile.keyId }; s.keys[gFile.keyId] = key; return s; });
      });
  }
  /** Use this account and key for backups on this browser from now on. */
  function useKey(s, k, mode) {
    const st = G.state();
    const patch = { keyId: k.keyId, mode, email: s.email || st.email || '' };
    if (st.email && s.email && st.email !== s.email) patch.companies = {};   // another account: nothing is backed up there yet
    return G.saveDeviceKey(k.key, k.keyId).catch(() => null).then(() => { run.deviceKey = { key: k.key, keyId: k.keyId }; run.foreign = false; G.saveState(patch); });
  }
  /** Turn on "Google sign-in only" for this account; `old` ({ key, keyId }) is a passphrase key whose newest backups are copied over. */
  function goSimple(s, old) {
    return (s.google ? Promise.resolve(s.google) : G.ensureGoogleKey(s.client)).then((g) => {
      s.google = g; s.keys[g.keyId] = g.key;
      if (!old || old.keyId === g.keyId) return { copied: 0, failed: 0 };
      UI.toast('Copying your newest backups…');
      return G.copyNewest(s.client, old, g);
    }).then((r) => useKey(s, s.google, 'google').then(() => r));
  }
  const failedNote = (r) => { if (r && r.failed) UI.toast(plural(r.failed, 'old backup', 'old backups') + ' could not be read and stayed as it was.', 'error'); };

  /** opts.passphrase: lock the backups with an own passphrase instead of Google sign-in only. */
  D.connect = (opts) => {
    const own = !!(opts && opts.passphrase);
    return openSession({}).then((s) => {
      const pf = s.passFile, known = pf && s.keys[pf.keyId] ? { key: s.keys[pf.keyId], keyId: pf.keyId } : null;
      if (own && s.google) return UI.modal({ title: 'This account already uses Google sign-in', html: '<p>Backups in this Google account already open with Google sign-in alone, so a passphrase would not protect them. Use another Google account if you want passphrase-locked backups.</p>' }).then(() => null);
      if (s.google) return goSimple(s, known);
      if (pf) return (known ? Promise.resolve(known) : askOldPassphrase(s, !own)).then((r) => {
        if (!r) return null;
        if (r === 'fresh') return goSimple(s, null);
        const k = { key: r.key, keyId: pf.keyId };
        return own ? useKey(s, k, '').then(() => ({})) : goSimple(s, k);
      });
      if (!own) return goSimple(s, null);
      return askNewPassphrase().then((p) => {
        if (!p) return null;
        UI.toast('Setting up encryption…');
        return G.newKeyFile(p).then((r) => G.putKeyFile(s.client, r.keyFile).then(() => useKey(s, { key: r.key, keyId: r.keyFile.keyId }, ''))).then(() => ({}));
      });
    }).then((r) => {
      if (!r) return null;
      G.saveState({ enabled: true });
      run.status = ''; run.msg = '';
      UI.toast('Google Drive backup is on.'); failedNote(r);
      return UI.book ? D.backupNow({ force: true }) : null;
    }).finally(endSession);
  };
  /** After a sign-in: if it was another account than the one backups go to, forget it again. */
  function endSession() { if (run.foreign && run.signedIn) G.dropToken(); run.foreign = run.signedIn = false; paint(); }

  /** Sign in again after Google's hour. Follows the account if another computer switched it to Google sign-in only. */
  D.reconnectOnly = () => openSession({}).then((s) => {
    const st = G.state();
    if (run.foreign) throw new Error('You signed in as ' + s.email + ', but backups on this computer go to ' + st.email + '. Sign in with ' + st.email + '.');
    run.status = ''; run.warned = false;
    if (!s.google || s.google.keyId === st.keyId) return null;
    return D.deviceKey().then((dk) => goSimple(s, dk)).then(failedNote);
  }).finally(endSession);
  D.reconnect = () => D.reconnectOnly().then(() => (UI.book ? D.backupNow() : null)).finally(paint);

  /** Settings button on a passphrase-connected browser: from now on Google sign-in alone opens the backups. */
  D.simplify = () => UI.confirm('Use Google sign-in only?',
    `<p>On a new computer you'll sign in with Google and see your companies. No backup passphrase.</p>
     <p>VaultBook copies the newest Drive backup of each company so it opens this way. Your older backups stay in Drive, still locked with the old passphrase.</p>
     <div class="banner warn">${TRADE}</div>`, { ok: 'Use Google sign-in only' })
    .then((yes) => (!yes ? null : openSession({}).then((s) => {
      if (run.foreign) throw new Error('You signed in as ' + s.email + '. Sign in with ' + G.state().email + ' instead.');
      const pf = s.passFile, key = pf && s.keys[pf.keyId];
      if (!pf || key || s.google) return goSimple(s, key ? { key, keyId: pf.keyId } : null);
      return askOldPassphrase(s, true).then((a) => (!a ? null : goSimple(s, a === 'fresh' ? null : { key: a.key, keyId: pf.keyId })));   // this browser lost its key
    }).then((r) => {
      if (!r) return null;
      UI.toast('Done. Signing in with Google is now enough on any computer.'); failedNote(r);
      run.status = '';
      return UI.book ? D.backupNow({ force: true }) : null;
    }).finally(endSession)));

  D.disconnect = () => UI.confirm('Turn off Google Drive backup on this browser?',
    `<p>VaultBook stops backing up to Google Drive and forgets the account on this browser. The backups already in Drive stay there; you can restore them later${G.state().mode === 'google' ? ' by signing in with Google' : ' with the passphrase'}.</p>
     <p class="muted small">To delete them from Google, open Google Drive → Settings → Manage apps → VaultBook → Delete hidden app data.</p>`, { ok: 'Turn off' })
    .then((yes) => {
      if (!yes) return;
      G.signOut();
      return G.forgetDeviceKey().then(() => {
        run.deviceKey = null; run.status = ''; run.msg = '';
        G.saveState({ enabled: false, keyId: '', mode: '', email: '' });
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
      const token = G.token();   // one sign-in for the whole upload, even if the user switches accounts meanwhile
      run.status = 'busy'; paint();
      return (b.security ? OB.backup.createEncrypted(b, inner) : Promise.resolve(inner))
        .then((payload) => G.upload(G.client(() => token), dk.key, dk.keyId, payload, { companyId: id }).then((file) => {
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

  /** The cloud button at the top right. Backs up what is here; if another computer saved a newer copy, asks first. */
  D.sync = () => {
    const b = UI.book;
    if (!b) return Promise.resolve(null);
    const id = b.company.id;
    if (!D.connected()) {
      const why = G.unavailableReason(G.clientId());
      if (why) return askClientId(why).then((ok) => (ok ? D.sync() : null));
      return UI.confirm('Back up to Google Drive?', `<p>Sign in with Google and VaultBook saves <strong>${esc(b.company.name)}</strong> to a hidden folder in your own Google Drive, now and every few minutes while it's open. On another computer, sign in with the same account to get it back.</p>
        <p class="muted small">${TRADE} To lock backups with your own passphrase instead, use Settings → Backup and restore.</p>`, { ok: 'Sign in with Google' }).then((yes) => (yes ? D.connect() : null));
    }
    return D.reconnectOnly().then(() => D.deviceKey()).then((dk) => {
      if (!dk) { const e = new Error('Connect Google Drive again in Settings → Backup and restore.'); e.code = 'NOKEY'; throw e; }
      const s = { client: client(), keys: { [dk.keyId]: dk.key } }, cs = G.companyState(id);
      return G.listBackups(s.client, s.keys, id).then((list) => {
        const f = G.newerElsewhere(list, cs, G.deviceId());
        if (!f) return D.backupNow().then((r) => { UI.toast(r === 'unchanged' ? 'Already up to date in Google Drive.' : 'Synced. Your latest books are in Google Drive.'); return r; });
        const changed = OB.backup.create(b).checksum !== cs.lastChecksum;
        return UI.modal({ title: 'Google Drive has a copy from another computer',
          html: `<p><strong>${esc(b.company.name)}</strong> was backed up from another computer on <strong>${esc(when(f.createdAt))}</strong>. The two copies can't be merged, so choose one.</p>
            <div class="banner ${changed ? 'warn' : 'info'}">${changed ? 'This computer has changes that are not in Google Drive. Getting the other copy replaces them.' : 'Nothing has changed on this computer since its last backup.'}</div>`,
          actions: [{ label: 'Cancel', value: null }, { label: 'Keep this computer’s copy', value: 'keep', primary: changed }, { label: 'Get the other copy', value: 'get', primary: !changed }] })
          .then((act) => {
            if (act === 'get') return restoreOne(s, f.id, id, f.createdAt);
            if (act !== 'keep') return null;
            return D.backupNow({ force: true }).then((r) => { G.setCompanyState(id, { seenAt: f.createdAt }); UI.toast('Synced. The other copy is kept as an older version.'); return r; });
          });
      });
    }).finally(paint);
  };

  /** Runs every 30 seconds while VaultBook is open. Never opens a sign-in window by itself. */
  function tick() {
    const st = G.state(), b = UI.book;
    if (run.foreign) return;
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
  /** The cloud button: a green dot when backed up, red when something needs attention. */
  function paintSync() {
    const el = document.getElementById('gd-sync');
    if (!el) return;
    if (!el.dataset.on) { el.dataset.on = '1'; el.addEventListener('click', () => { if (el.getAttribute('aria-busy')) return; el.setAttribute('aria-busy', 'true'); D.sync().catch(UI.error).finally(() => el.removeAttribute('aria-busy')); }); }
    const s = chipState(), cs = UI.book && s ? G.companyState(UI.book.company.id) : {};
    el.dataset.state = !s ? '' : s.cls === 'ok' && !cs.lastAt ? '' : s.cls;
    el.title = 'Sync with Google Drive' + (s ? ' (' + (s.cls === 'ok' && cs.lastAt ? 'last backup ' + ago(cs.lastAt) : s.text) + ')' : '');
    el.setAttribute('aria-label', el.title);
  }
  function paint() {
    paintSync();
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
  const sig = () => { const st = G.state(), b = UI.book; return JSON.stringify([st.keyId, st.mode, st.enabled, st.email, st.clientId, run.status, G.hasToken(), b && G.companyState(b.company.id)]); };

  /* ---------------- Settings → Backup and restore card ---------------- */
  D.card = (el) => {
    const st = G.state(), b = UI.book, cid = G.clientId(), why = G.unavailableReason(cid);
    const cs = b ? G.companyState(b.company.id) : {};
    const advanced = `<details class="gd-adv"${!cid ? ' open' : ''}><summary>Google OAuth client ID${cid ? '' : ' (needed once)'}</summary>
        <p class="muted small">Whoever hosts this copy of VaultBook creates a free "Web application" OAuth client in Google Cloud and allows this address (${esc(location.origin || '')}) as a JavaScript origin. See docs/GOOGLE_DRIVE_BACKUP.md in the VaultBook repository. The ID is not secret.</p>
        <div class="row gap"><input id="gd-cid" class="grow" value="${esc(st.clientId || '')}" placeholder="${esc(G.CLIENT_ID || '1234567890-abc.apps.googleusercontent.com')}" aria-label="Google OAuth client ID">
        <button class="btn" id="gd-cid-save" type="button">Save</button></div>
        ${st.clientId ? '<p class="muted small">Setting up another computer? Copy this link and open it there once. It opens VaultBook with the client ID already filled in. It contains no password and none of your data.</p><button class="btn" id="gd-link" type="button">Copy setup link</button>' : ''}</details>`;
    let body;
    if (why) {
      body = `<div class="banner info">${esc(why)}</div>`;
    } else if (!D.connected()) {
      body = `<p>Keep an encrypted copy of your books in <strong>your own Google Drive</strong>, so they survive clearing browser data, a new browser or a new computer. VaultBook backs up the open company every few minutes while it's open, and you can back up or restore any time.</p>
        <ul class="muted small"><li>No passphrase to remember. On a new computer, sign in with the same Google account and pick a company to restore.</li>
        <li>${TRADE}</li>
        <li>Saved in a hidden VaultBook folder: VaultBook can't see your other Drive files, and they don't fill your file list.</li>
        <li>The last ${G.KEEP} versions of each company are kept.</li></ul>
        <button class="btn primary" id="gd-connect" type="button">Sign in with Google</button>
        <details class="gd-adv"><summary>More private: lock backups with my own passphrase</summary>
        <p class="muted small">Your books are scrambled with a passphrase only you know, so not even Google can read them. You must type it on every new computer, and nobody can recover it if you forget it.</p>
        <button class="btn" id="gd-connect-pass" type="button">Sign in and choose a passphrase</button></details>`;
    } else {
      const iv = G.INTERVALS.map((m) => `<option value="${m}"${+st.intervalMin === m ? ' selected' : ''}>every ${m} minutes</option>`).join('');
      const status = run.status === 'busy' ? 'Backing up now…'
        : run.status === 'reconnect' ? '<span class="warn-text">Paused: Google sign-in expired. Reconnect to continue.</span>'
        : cs.lastError ? `<span class="warn-text">Last attempt failed: ${esc(cs.lastError)}</span>`
        : cs.lastAt ? `Last Drive backup: ${esc(new Date(cs.lastAt).toLocaleString())}${cs.lastSize ? ' (' + size(cs.lastSize) + ')' : ''}${cs.lastCheckAt && cs.lastCheckAt > cs.lastAt ? ` · checked ${esc(ago(cs.lastCheckAt))}, no changes since` : ''}`
        : 'No Drive backup of this company yet.';
      body = `<p>Connected${st.email ? ` as <strong>${esc(st.email)}</strong>` : ''}. ${st.mode === 'google' ? 'On a new computer, sign in with this Google account to restore. No passphrase needed.' : 'Backups are locked with your passphrase before upload.'}</p>
        ${st.mode === 'google' ? '' : `<div class="banner info" data-testid="gd-simple-offer"><strong>Forgot the passphrase, or don't want one?</strong> This computer can still open your backups. Switch to Google sign-in only, and a new computer won't ask for a passphrase. <button class="btn small" id="gd-simple" type="button">Use Google sign-in only…</button></div>`}
        <p data-testid="gd-status">${status}</p>
        <div class="row gap wrap">
          <label class="check"><input type="checkbox" id="gd-auto"${st.enabled ? ' checked' : ''}> Back up automatically</label>
          <select id="gd-int" aria-label="How often"${st.enabled ? '' : ' disabled'}>${iv}</select>
        </div>
        <p class="muted small">Automatic backups run while VaultBook is open and only when something changed. Google limits a browser sign-in to about an hour, so after that (or after reopening VaultBook) press <em>Reconnect</em> once.</p>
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
    on('#gd-connect', 'click', (e) => UI.busy(e.target, () => D.connect(), 'Signing in…').catch(UI.error));
    on('#gd-connect-pass', 'click', (e) => UI.busy(e.target, () => D.connect({ passphrase: true }), 'Signing in…').catch(UI.error));
    on('#gd-simple', 'click', (e) => UI.busy(e.target, D.simplify, 'Working…').catch(UI.error));
    on('#gd-link', 'click', () => copyLink().catch(UI.error));
    on('#gd-now', 'click', (e) => UI.busy(e.target, () => (G.hasToken() ? Promise.resolve() : D.reconnectOnly()).then(() => D.backupNow({ force: true })).then((r) => UI.toast(r === 'unchanged' ? 'Already up to date.' : 'Backed up to Google Drive.'))).catch(UI.error));
    on('#gd-re', 'click', (e) => UI.busy(e.target, D.reconnect, 'Signing in…').catch(UI.error));
    on('#gd-off', 'click', () => D.disconnect().catch(UI.error));
    on('#gd-versions', 'click', () => D.restoreFlow(b ? b.company.id : null).catch(UI.error));
    on('#gd-auto', 'change', (e) => { G.saveState({ enabled: e.target.checked }); run.warned = false; UI.toast(e.target.checked ? 'Automatic Drive backup on.' : 'Automatic Drive backup off.'); D.card(el); paint(); });
    on('#gd-int', 'change', (e) => { G.saveState({ intervalMin: +e.target.value }); UI.toast('Drive backup every ' + e.target.value + ' minutes.'); });
    on('#gd-cid-save', 'click', () => {
      const v = el.querySelector('#gd-cid').value.trim();
      if (v && !G.isClientId(v)) { UI.toast(CID_HELP, 'error'); return; }
      G.saveState({ clientId: v }); UI.toast('Client ID saved on this browser.'); D.card(el); });
  };

  /* ---------------- restore from Drive ---------------- */
  /** Sign in with Google, show every company with its last backup, and restore what the user picks.
   *  currentId: open company. opts.choose: show Google's account list. */
  D.restoreFlow = (currentId, opts) => {
    const why = G.unavailableReason(G.clientId());
    if (why) return askClientId(why).then((ok) => (ok ? D.restoreFlow(currentId, opts) : null));
    return openSession(opts || {}).then((s) => showBackups(s, currentId, '')).finally(endSession)
      .then((r) => (r === 'other' ? D.restoreFlow(currentId, { choose: true }) : null));
  };
  /** The key backups on this browser would use for this account, if it can be opened here. */
  const sessionKey = (s) => (s.google ? Object.assign({ mode: 'google' }, s.google)
    : s.passFile && s.keys[s.passFile.keyId] ? { key: s.keys[s.passFile.keyId], keyId: s.passFile.keyId, mode: '' } : null);

  function showBackups(s, currentId, note) {
    UI.toast('Reading your Drive backups…');
    return Promise.all([G.listBackups(s.client, s.keys), OB.db.listCompanies()]).then(([list, here]) => {
      const g = G.groupBackups(list);
      return pick(s, g, list, new Set(here.map((c) => c.id)), note).then((act) => {
        if (!act || act.other) return act ? 'other' : null;
        if (act.del) return deleteFlow(s, g, list).then(() => showBackups(s, currentId, ''));
        if (act.unlock != null) {
          return tryPassphrase(s.passFile, act.unlock).then((key) => { s.keys[s.passFile.keyId] = key; return showBackups(s, currentId, ''); },
            (e) => { if (e.code === 'BAD_SECRET') return showBackups(s, currentId, e.message); throw e; });
        }
        const k = act.keep && sessionKey(s);
        return (k ? useKey(s, k, k.mode).then(() => G.saveState({ enabled: true })) : Promise.resolve())
          .then(() => (act.all ? restoreAll(s, g) : restoreOne(s, act.restore, currentId, newestOf(list, act.restore))));
      });
    });
  }
  /** Time of the newest version of the company that file belongs to: after a restore, everything up to it was seen. */
  const newestOf = (list, fileId) => { const f = list.find((x) => x.id === fileId); return list.find((x) => x.companyId === f.companyId).createdAt; };
  function restoreOne(s, fileId, currentId, seenAt) {
    UI.toast('Downloading…');
    return G.fetchBackup(s.client, s.keys, fileId).then((bk) => {
      UI.restoreFlow(new Blob([JSON.stringify(bk)], { type: 'application/json' }), currentId, { keepId: true, onRestored: (id) => G.setCompanyState(id, { seenAt }) });
      return null;
    });
  }
  /** Newest version of every company that isn't on this computer. Never replaces anything. */
  function restoreAll(s, g) {
    const done = [], locked = [], failed = [];
    return g.companies.reduce((chain, c, i) => chain.then(() => OB.db.listCompanies()).then((here) => {
      if (here.some((x) => x.id === c.id)) return null;
      if (c.protected) { locked.push(c.name); return null; }
      UI.toast(`Restoring ${c.name} (${i + 1} of ${g.companies.length})…`);
      return G.fetchBackup(s.client, s.keys, c.versions[0].id).then((bk) => {
        if (bk.encrypted) { locked.push(c.name); return null; }
        const v = OB.backup.validate(bk);
        if (!v.ok) throw new Error(v.errors[0] || 'The backup did not pass its checks.');
        if (v.data.company.id !== c.id) throw new Error('The backup belongs to another company.');
        return OB.db.writeCompanyData(OB.backup.prepareRestore(v.data, 'replace'), null).then(() => { G.setCompanyState(c.id, { seenAt: c.versions[0].createdAt }); done.push(c.name); });
      }).catch((e) => { if (e.code === 'AUTH') throw e; failed.push(c.name + ': ' + e.message); });
    }), Promise.resolve()).then(() => {
      const ul = (a) => `<ul>${a.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
      if (OB.db.requestPersistence) OB.db.requestPersistence();
      return UI.modal({ title: failed.length ? 'Some companies were not restored' : 'Restore finished',
        html: `${done.length ? `<div class="banner ok">Restored ${plural(done.length, 'company', 'companies')}. Every backup passed its checks.</div>${ul(done)}` : '<p>Nothing was restored.</p>'}
          ${locked.length ? `<p>These have their own company password. Restore them one at a time with the Restore button, and type the password:</p>${ul(locked)}` : ''}
          ${failed.length ? `<div class="banner danger">Not restored. Nothing was changed for these:</div>${ul(failed)}` : ''}` });
    }).then(() => { if (!UI.book) UI.render(); return null; });
  }
  /* ---------------- delete old backups ---------------- */
  /** Choose versions (or every backup of a company), then see exactly what goes and type the current time. */
  function deleteFlow(s, g, list) {
    const names = {}; g.companies.forEach((c) => { names[c.id] = c.name; });
    const by = new Map();
    list.forEach((f) => { if (!by.has(f.companyId)) by.set(f.companyId, []); by.get(f.companyId).push(f); });
    const groups = [...by].map(([id, vs], i) => ({ id, vs, name: names[id] || 'Locked company ' + (i + 1) }));
    const byId = new Map(list.map((f) => [f.id, f]));
    return UI.modal({
      title: 'Delete backups from Google Drive', wide: true,
      html: `<p>Tick the backups to delete from Google Drive${s.email ? ' (<strong>' + esc(s.email) + '</strong>)' : ''}. The books on this computer are not touched.</p>
        ${groups.map((c, i) => `<fieldset class="gd-del"><legend>${esc(c.name)}</legend>
          ${c.vs.length > 1 ? `<button type="button" class="btn small" data-old="${i}">Tick all but the newest</button> ` : ''}<button type="button" class="btn small" data-all="${i}">Tick all of this company</button>
          <div class="gd-del-list">${c.vs.map((v, j) => `<label class="check"><input type="checkbox" data-g="${i}" data-j="${j}" value="${esc(v.id)}"> ${esc(when(v.createdAt))}${j === 0 ? ' <span class="badge">Newest</span>' : ''}${v.locked ? ' <span class="badge">🔒 Old passphrase</span>' : ''} <span class="muted small">${size(v.size)}</span></label>`).join('')}</div></fieldset>`).join('')}
        <p id="gd-del-msg" class="warn-text small" role="alert" hidden></p>`,
      actions: [{ label: 'Back', value: null }, { label: 'Continue', primary: true, collect: (m) => {
        const ids = [...m.querySelectorAll('input[data-g]:checked')].map((x) => x.value);
        if (ids.length) return ids;
        const msg = m.querySelector('#gd-del-msg'); msg.textContent = 'Tick at least one backup.'; msg.hidden = false; return false;
      } }],
      onMount: (m) => m.addEventListener('click', (e) => {
        const old = e.target.closest('[data-old]'), all = e.target.closest('[data-all]');
        if (old) m.querySelectorAll(`input[data-g="${old.dataset.old}"]`).forEach((x) => { x.checked = x.dataset.j !== '0'; });
        if (all) m.querySelectorAll(`input[data-g="${all.dataset.all}"]`).forEach((x) => { x.checked = true; });
      })
    }).then((ids) => {
      if (!ids) return null;
      return confirmDelete(groups, ids).then((yes) => {
        if (!yes) return null;
        UI.toast('Deleting…');
        return G.deleteBackups(s.client, list, ids).then((r) => {
          r.deleted.forEach((f) => forgetVersion(s, by.get(f.companyId), f, r.deleted));
          if (!r.error) { UI.toast(`Deleted ${plural(r.deleted.length, 'backup', 'backups')} from Google Drive.`); return null; }
          if (r.error.code === 'AUTH') throw r.error;
          return UI.modal({ title: 'Not everything was deleted', html: `<p>${plural(r.deleted.length, 'backup was', 'backups were')} deleted. ${plural(r.failed.length, 'backup is', 'backups are')} still in Google Drive.</p><div class="banner danger">${esc(r.error.message)}</div>` });
        });
      });
    });
    /** Shows what goes. Resolves true once the current time is typed. */
    function confirmDelete(gs, ids) {
      const set = new Set(ids);
      const rows = gs.map((c) => {
        const gone = c.vs.filter((v) => set.has(v.id)); if (!gone.length) return '';
        const left = c.vs.length - gone.length;
        return `<li><strong>${esc(c.name)}</strong>: ${plural(gone.length, 'backup', 'backups')} (${gone.slice(0, 5).map((v) => esc(when(byId.get(v.id).createdAt))).join('; ')}${gone.length > 5 ? `; and ${gone.length - 5} older` : ''}). ${left ? left + ' will be left.' : '<strong class="warn-text">No backup of this company will be left in Google Drive.</strong> If you open it on a computer with automatic backup on, it is backed up again.'}</li>`;
      }).join('');
      return UI.modal({
        title: `Delete ${plural(ids.length, 'backup', 'backups')} for good?`,
        html: `<ul>${rows}</ul><div class="banner warn">This can't be undone. The books on this computer are not touched.</div>
          <label class="field"><span>To confirm, type the time now on this computer. For example, 12:43 is 1243.</span><input id="gd-code" inputmode="numeric" autocomplete="off" maxlength="8"></label>
          <p id="gd-code-msg" class="warn-text small" role="alert" hidden></p>`,
        actions: [{ label: 'Cancel', value: false }, { label: 'Delete', danger: true, collect: (m) => {
          if (G.timeCodeOk(m.querySelector('#gd-code').value, new Date())) return true;
          const msg = m.querySelector('#gd-code-msg'); msg.textContent = "That isn't the time on this computer's clock. Nothing was deleted."; msg.hidden = false; return false;
        } }]
      });
    }
  }
  /** The version this computer thinks of as its last backup is gone: make the next backup upload again, and don't claim one exists. */
  function forgetVersion(s, versions, f, deleted) {
    if (otherAccount(s.email)) return;
    const cs = G.state().companies[f.companyId];
    if (!cs || !cs.lastAt || (cs.lastFileId !== f.id && cs.lastAt !== f.createdAt)) return;
    const left = versions.filter((v) => !deleted.includes(v)), seenAt = [cs.seenAt || '', cs.lastAt].sort()[1];
    G.setCompanyState(f.companyId, { seenAt, lastAt: left.length ? left[0].createdAt : '', lastCheckAt: '', lastChecksum: '', lastFileId: '', lastSize: null });
  }

  /** The restore screen. Resolves { restore: fileId, keep } | { all, keep } | { unlock: passphrase } | { other } | { del } | null. */
  function pick(s, g, list, here, note) {
    const who = s.email ? `Signed in as <strong>${esc(s.email)}</strong>.` : 'Signed in with Google.';
    const other = { label: 'Use another Google account', value: { other: true } };
    if (!list.length) return UI.modal({ title: 'No backups in this Google account', html: `<p>${who} It has no VaultBook backups. If you used a different Google account on your other computer, choose that one.</p>`, actions: [{ label: 'Close', value: null }, Object.assign({ primary: true }, other)] });
    const total = g.companies.length + g.locked.length, missing = g.companies.filter((c) => !here.has(c.id));
    const st = G.state(), canKeep = !!sessionKey(s) && !(st.enabled && st.keyId === sessionKey(s).keyId);
    const rows = g.companies.map((c) => {
      const vs = c.versions, newer = list.find((f) => f.locked && f.companyId === c.id && f.createdAt > vs[0].createdAt);
      return `<tr><td><strong>${esc(c.name)}</strong>${c.protected ? ' <span class="badge">🔒 Protected</span>' : ''}${here.has(c.id) ? ' <span class="badge">On this computer</span>' : ''}<div class="muted small">${plural(vs.length, 'version', 'versions')}${c.counts ? ' · ' + plural(+c.counts.transactions || 0, 'transaction', 'transactions') : ''}</div>${newer ? `<div class="warn-text small">A newer backup (${esc(when(newer.createdAt))}) is locked with a passphrase.</div>` : ''}</td>
        <td>${esc(when(vs[0].createdAt))}<div class="muted small">${Date.now() - Date.parse(vs[0].createdAt) < 86400000 ? esc(ago(vs[0].createdAt)) : ''}</div></td>
        <td><select data-cid="${esc(c.id)}" aria-label="Version of ${esc(c.name)}">${vs.map((v, i) => `<option value="${esc(v.id)}">${i === 0 ? 'Newest' : esc(when(v.createdAt))}${v.size ? ' · ' + size(v.size) : ''}</option>`).join('')}</select></td>
        <td><button type="button" class="btn small${here.has(c.id) ? '' : ' primary'}" data-restore="${esc(c.id)}" aria-label="Restore ${esc(c.name)}">Restore</button></td></tr>`;
    }).join('');
    const unlockRow = `${note ? `<div class="banner danger" role="alert">${esc(note)}</div>` : ''}
        <div class="row gap"><input id="gd-pass" type="password" class="grow" autocomplete="current-password" aria-label="Old backup passphrase" placeholder="Old backup passphrase"><button class="btn" type="button" id="gd-unlock">Unlock</button></div>`;
    // old versions of companies that are listed anyway: out of the way until asked for
    const locked = !g.lockedFiles || !s.passFile || s.keys[s.passFile.keyId] ? '' : !g.locked.length
      ? `<details class="gd-locked"${note ? ' open' : ''}><summary>${plural(g.lockedFiles, 'more version is', 'more versions are')} locked with your old backup passphrase</summary>${unlockRow}</details>`
      : `<section class="gd-locked" data-testid="gd-locked">
        <h3>${plural(g.locked.length, 'company is', 'companies are')} locked with your old backup passphrase</h3>
        ${`<p>Last backup: ${g.locked.map((c) => esc(when(c.newest))).join(' · ')}</p>`}
        ${unlockRow}
        <p class="muted small"><strong>Forgot it?</strong> On the computer where you already use VaultBook, open Settings → Backup and restore → <em>Use Google sign-in only</em>. Then come back here: your companies will be listed without a passphrase.</p></section>`;
    return UI.modal({
      title: 'Your VaultBook backups', wide: true,
      html: `<p data-testid="gd-summary">${who} ${plural(total, 'company', 'companies')} backed up. Last backup ${esc(when(list[0].createdAt))}.</p>
        ${rows ? `<table class="data gd-list"><thead><tr><th>Company</th><th>Last backup</th><th>Version</th><th><span class="sr-only">Restore</span></th></tr></thead><tbody>${rows}</tbody></table>` : ''}
        ${canKeep ? '<label class="check gd-keep"><input type="checkbox" id="gd-keep" checked> Keep backing up this computer to this Google account</label>' : ''}
        ${rows ? '<p class="muted small">Nothing on this computer is replaced without asking you first. Work on a company on one computer at a time: backups are copies, they do not merge.</p>' : ''}
        ${locked}`,
      actions: [{ label: 'Close', value: null }, { label: 'Delete backups…', value: { del: true } }, other].concat(missing.length > 1 ? [{ label: `Restore all ${missing.length} to this computer`, primary: true, collect: (m) => ({ all: true, keep: keep(m) }) }] : []),
      onMount: (m, close) => {
        const unlock = () => close({ unlock: m.querySelector('#gd-pass').value });
        m.addEventListener('click', (e) => {
          const btn = e.target.closest('[data-restore]');
          if (btn) close({ restore: m.querySelector(`select[data-cid="${CSS.escape(btn.dataset.restore)}"]`).value, keep: keep(m) });
          else if (e.target.closest('#gd-unlock')) unlock();
        });
        m.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'gd-pass') { e.preventDefault(); unlock(); } });
      }
    });
    function keep(m) { const x = m.querySelector('#gd-keep'); return !!(x && x.checked); }
  }
  function askClientId(why) {
    if (location.protocol === 'file:' || !/client id/i.test(why)) return UI.modal({ title: 'Google Drive is not available here', html: `<p>${esc(why)}</p>` }).then(() => false);
    return UI.modal({
      title: 'One-time setup on this computer',
      html: `<p>Paste the Google client ID for this copy of VaultBook. You do this once in each browser; after that you just sign in with Google.</p>
        <label class="field"><span>Google client ID</span><input id="gd-cid2" placeholder="1234567890-abc.apps.googleusercontent.com"></label>
        <p id="gd-cid-msg" class="warn-text small" role="alert" hidden></p>
        <p class="muted small">Easier: on the computer where VaultBook already works, open Settings → Backup and restore → Google OAuth client ID → <em>Copy setup link</em>, and open that link here. This address: ${esc(location.origin)}</p>`,
      actions: [{ label: 'Cancel', value: null }, { label: 'Continue', primary: true, collect: (m) => {
        const v = m.querySelector('#gd-cid2').value.trim(), msg = m.querySelector('#gd-cid-msg');
        if (G.isClientId(v)) return v;
        msg.textContent = CID_HELP; msg.hidden = false; return false;
      } }]
    }).then((v) => { if (!v) return false; G.saveState({ clientId: v }); return true; });
  }
  /** A link that opens VaultBook on another computer with the client ID filled in. */
  D.setupLink = () => location.origin + location.pathname + '#/?gdid=' + encodeURIComponent(G.state().clientId);
  function copyLink() {
    const url = D.setupLink();
    const show = () => UI.modal({ title: 'Setup link', html: `<p>Copy this link and open it on the other computer:</p><label class="field"><span>Link</span><input readonly value="${esc(url)}"></label>` }).then(() => null);
    if (!navigator.clipboard) return show();
    return navigator.clipboard.writeText(url).then(() => UI.toast('Link copied. Open it on your other computer.'), show);
  }
  /** Opened from a setup link: remember the client ID (never over one that is already set) and clean the address bar. */
  function readSetupLink() {
    const m = /[?&]gdid=([^&]+)/.exec(location.hash);
    if (!m) return;
    let id = ''; try { id = decodeURIComponent(m[1]); } catch (e) { /* not a valid link */ }
    history.replaceState(null, '', location.pathname + location.search + '#/');
    if (!G.isClientId(id) || G.clientId()) return;
    G.saveState({ clientId: id });
    setTimeout(() => UI.toast('Google sign-in is ready on this computer. Press "Sign in with Google" to see your backups.'), 800);
  }

  /* ---------------- start ---------------- */
  readSetupLink();
  setInterval(tick, TICK_MS);
  window.addEventListener('hashchange', () => setTimeout(paint, 0));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') tick(); });
  setTimeout(tick, 1500);
})();
