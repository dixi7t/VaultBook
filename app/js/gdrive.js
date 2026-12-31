/* VaultBook — optional backup to the user's own Google Drive (engine; no UI).
 *
 * Books stay in IndexedDB on this device. When the user opts in, an encrypted copy of the open company's backup
 * is uploaded to the hidden "app data" folder of their Google Drive (scope drive.appdata: VaultBook can see only
 * the files it made there, nothing else in the Drive). A fresh browser can sign in and restore from it.
 *
 * Encryption happens here, before upload. Two ways to hold the key (1.91.0):
 *   - Google sign-in only (default): a random 256-bit key is kept in vaultbook-key-google.json in the same hidden
 *     folder. Signing in to that Google account is all it takes to restore. Whoever can open the Google account can
 *     open these backups, and Google itself could; the backup files alone can't be read without the key file.
 *   - Own passphrase (optional, and the only way before 1.91.0): Google only ever stores ciphertext. Details:
 *   - A passphrase the user chooses derives a key with PBKDF2-HMAC-SHA256 (600,000 rounds, random 16-byte salt).
 *   - The salt, round count and an encrypted check value live in vaultbook-key.json in the same hidden folder, so
 *     every browser signed in to that Google account derives the same key from the same passphrase.
 *   - Each backup is gzip-compressed, then sealed with AES-256-GCM (random 96-bit IV). The company id is bound as
 *     additional authenticated data, so a file can't be swapped between companies unnoticed.
 *   - The file's description holds an encrypted summary (company name, counts) so the restore list can show names;
 *     Google sees only the company id and the time.
 *   - Google can't recover the passphrase and neither can VaultBook. Lose it and the Drive copies can't be opened.
 *
 * Nothing here is needed for VaultBook to work offline. The Google sign-in library is loaded only after the user
 * presses Connect. Storage: device settings in localStorage (OfflineBooksUS.gdrive.v1) and the derived key, as a
 * non-extractable CryptoKey, in its own IndexedDB database (OfflineBooksUS-gdrive). No company database changes.
 */
(function (root) {
  'use strict';
  var OB = root.OB = root.OB || {};
  var G = OB.gdrive = {};

  /** OAuth client ID of a "Web application" client in Google Cloud. Set it for your deployment
   *  (docs/GOOGLE_DRIVE_BACKUP.md), or paste one in Settings → Backup and restore on each device. */
  G.CLIENT_ID = '';
  G.SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
  G.GIS_SRC = 'https://accounts.google.com/gsi/client';
  G.API = 'https://www.googleapis.com/drive/v3';
  G.UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
  G.KEY_FILE = 'vaultbook-key.json';
  G.GOOGLE_KEY_FILE = 'vaultbook-key-google.json';   // key for "Google sign-in only" backups
  G.KEEP = 30;                       // versions kept per company; older ones are deleted after each upload
  G.ITERATIONS = 600000;
  G.INTERVALS = [5, 10, 15, 30, 60]; // minutes
  G.MIN_PASSPHRASE = 10;
  G.FORMAT = 'VaultBook-drive-backup';
  G.KEY_FORMAT = 'VaultBook-drive-key';
  var MULTIPART_MAX = 4 * 1024 * 1024;

  var subtle = root.crypto && root.crypto.subtle;
  var te = function (s) { return new TextEncoder().encode(s); };
  var td = function (b) { return new TextDecoder().decode(b); };
  function rand(n) { var a = new Uint8Array(n); root.crypto.getRandomValues(a); return a; }
  function b64(buf) {
    var bytes = new Uint8Array(buf), s = '';
    for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function unb64(s) { var bin = atob(s), out = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }
  function hex(bytes) { return Array.prototype.map.call(bytes, function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join(''); }
  G._b64 = b64; G._unb64 = unb64;

  /* ---------------- where it can run ---------------- */
  /** Why Drive backup can't be used here, or '' when it can. */
  G.unavailableReason = function (clientId) {
    if (!subtle) return 'This browser has no Web Crypto support, which encryption needs.';
    var loc = root.location;
    if (loc && loc.protocol === 'file:') return 'Google sign-in works only when VaultBook is opened from a web address (https://… or http://localhost), not as a file on disk.';
    if (root.isSecureContext === false) return 'Google sign-in needs a secure (https://) address.';
    if (!clientId) return 'No Google OAuth client ID is set up for this copy of VaultBook yet.';
    return '';
  };

  /* ---------------- passphrase and key file ---------------- */
  G.passphraseProblems = function (p) {
    var out = [];
    if (!p || p.length < G.MIN_PASSPHRASE) out.push('Use at least ' + G.MIN_PASSPHRASE + ' characters.');
    if (p && /^(.)\1+$/.test(p)) out.push("Don't repeat one character.");
    return out;
  };
  G.deriveKey = function (passphrase, saltB64, iterations) {
    return subtle.importKey('raw', te(passphrase), 'PBKDF2', false, ['deriveKey']).then(function (base) {
      return subtle.deriveKey({ name: 'PBKDF2', salt: unb64(saltB64), iterations: iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    });
  };
  var CHECK = 'VaultBook Drive key check v1';
  /** New key file for a Google account that has no VaultBook backups yet. Resolves { key, keyFile }. */
  G.newKeyFile = function (passphrase, iterations) {
    iterations = iterations || G.ITERATIONS;
    var salt = b64(rand(16)), keyId = hex(rand(8)), key;
    return G.deriveKey(passphrase, salt, iterations).then(function (k) {
      key = k;
      var iv = rand(12);
      return subtle.encrypt({ name: 'AES-GCM', iv: iv, additionalData: te('key|' + keyId) }, key, te(CHECK)).then(function (ct) {
        return { key: key, keyFile: { format: G.KEY_FORMAT, v: 1, kdf: 'PBKDF2-SHA256', iterations: iterations, salt: salt, keyId: keyId, createdAt: new Date().toISOString(), check: { iv: b64(iv), ct: b64(ct) } } };
      });
    });
  };
  /** Derive the key from the passphrase and prove it against the key file. Rejects with code BAD_SECRET. */
  G.openKeyFile = function (keyFile, passphrase) {
    if (!keyFile || keyFile.format !== G.KEY_FORMAT) return Promise.reject(new Error('The VaultBook key file in Google Drive is not valid.'));
    var key;
    return G.deriveKey(passphrase, keyFile.salt, keyFile.iterations).then(function (k) {
      key = k;
      return subtle.decrypt({ name: 'AES-GCM', iv: unb64(keyFile.check.iv), additionalData: te('key|' + keyFile.keyId) }, key, unb64(keyFile.check.ct));
    }).then(function (pt) {
      if (td(pt) !== CHECK) throw new Error('bad');
      return key;
    }).catch(function (e) {
      if (!key) throw e;   // key derivation itself failed: not a passphrase problem
      var err = new Error('That passphrase is not correct.'); err.code = 'BAD_SECRET'; throw err;
    });
  };

  /* Google sign-in only: a random key stored in the account's own hidden app folder */
  function importRaw(raw) { return subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']); }
  /** New random key for "Google sign-in only" backups. Resolves { key, keyFile }. */
  G.newGoogleKey = function () {
    var raw = rand(32), keyId = 'g' + hex(rand(8));
    return importRaw(raw).then(function (key) {
      return { key: key, keyFile: { format: G.KEY_FORMAT, v: 2, mode: 'google', keyId: keyId, createdAt: new Date().toISOString(), key: b64(raw) } };
    });
  };
  G.openGoogleKey = function (keyFile) {
    if (!keyFile || keyFile.format !== G.KEY_FORMAT || keyFile.mode !== 'google' || !keyFile.key) return Promise.reject(new Error('The VaultBook key file in Google Drive is not valid.'));
    return importRaw(unb64(keyFile.key));
  };
  G.isClientId = function (s) { return /^\d[\w-]*\.apps\.googleusercontent\.com$/.test(String(s || '').trim()); };

  /* ---------------- sealing a backup ---------------- */
  function pipe(bytes, Stream, mode) {
    var s = new Blob([bytes]).stream().pipeThrough(new Stream(mode));
    return new Response(s).arrayBuffer().then(function (b) { return new Uint8Array(b); });
  }
  G.canGzip = function () { return typeof root.CompressionStream === 'function' && typeof root.DecompressionStream === 'function' && typeof root.Response === 'function' && typeof root.Blob === 'function'; };
  function aadFor(companyId) { return te('vbdrive|v1|' + companyId); }

  /** Encrypt a backup object (OB.backup.create / createEncrypted output). Resolves the file text. */
  G.seal = function (key, keyId, companyId, backupObj) {
    var plain = te(JSON.stringify(backupObj)), gz = G.canGzip();
    return (gz ? pipe(plain, root.CompressionStream, 'gzip') : Promise.resolve(plain)).then(function (body) {
      var iv = rand(12);
      return subtle.encrypt({ name: 'AES-GCM', iv: iv, additionalData: aadFor(companyId) }, key, body).then(function (ct) {
        return JSON.stringify({ format: G.FORMAT, v: 1, keyId: keyId, companyId: companyId, gzip: gz, cipher: 'AES-256-GCM', iv: b64(iv), ct: b64(ct) });
      });
    });
  };
  /** Decrypt a file made by seal. Resolves the backup object. */
  G.unseal = function (key, text) {
    var env;
    try { env = typeof text === 'string' ? JSON.parse(text) : text; } catch (e) { return Promise.reject(new Error('The Drive file is not a VaultBook backup.')); }
    if (!env || env.format !== G.FORMAT) return Promise.reject(new Error('The Drive file is not a VaultBook backup.'));
    return subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv), additionalData: aadFor(env.companyId) }, key, unb64(env.ct))
      .catch(function () { var e = new Error('This Drive backup could not be decrypted (different passphrase, or the file was changed).'); e.code = 'BAD_SECRET'; throw e; })
      .then(function (body) {
        if (!env.gzip) return new Uint8Array(body);
        if (!G.canGzip()) throw new Error('This browser cannot decompress the backup. Use a current Chrome, Edge, Firefox or Safari.');
        return pipe(new Uint8Array(body), root.DecompressionStream, 'gzip');
      })
      .then(function (bytes) { return JSON.parse(td(bytes)); });
  };
  /** Small encrypted label (company name, counts) kept in the Drive file's description. */
  G.sealLabel = function (key, companyId, label) {
    var iv = rand(12);
    return subtle.encrypt({ name: 'AES-GCM', iv: iv, additionalData: te('label|' + companyId) }, key, te(JSON.stringify(label)))
      .then(function (ct) { return 'vb1:' + b64(iv) + ':' + b64(ct); });
  };
  G.openLabel = function (key, companyId, s) {
    var m = /^vb1:([^:]+):(.+)$/.exec(s || '');
    if (!m) return Promise.resolve(null);
    return subtle.decrypt({ name: 'AES-GCM', iv: unb64(m[1]), additionalData: te('label|' + companyId) }, key, unb64(m[2]))
      .then(function (pt) { return JSON.parse(td(pt)); }, function () { return null; });
  };

  /* ---------------- deleting backups ---------------- */
  /** The code that confirms a delete is the time on this computer's clock: 12:43 is 1243. 12-hour and 24-hour forms both
   *  work, with or without a leading zero, and the minute just passed still counts. Pure. It stops deletion by mistake;
   *  it is not a secret. */
  G.timeCodeOk = function (text, now) {
    var typed = String(text || '').replace(/[\s:.]/g, '').replace(/[ap]m?$/i, '');
    if (!/^\d{3,4}$/.test(typed)) return false;
    return [0, 60000].some(function (back) {
      var d = new Date(now.getTime() - back), h = d.getHours(), m = ('0' + d.getMinutes()).slice(-2);
      return [h, h % 12 || 12].some(function (x) { return typed === x + m || typed === ('0' + x).slice(-2) + m; });
    });
  };
  /** Delete backups one by one. Only files in `list` (from listBackups) can go, never a key file.
   *  Resolves { deleted: [file], failed: [file], error }. Stops at the first failure. */
  G.deleteBackups = function (client, list, ids) {
    var out = { deleted: [], failed: [], error: null }, files = list.filter(function (f) { return ids.indexOf(f.id) >= 0; });
    return files.reduce(function (p, f) {
      return p.then(function () {
        if (out.error) { out.failed.push(f); return null; }
        return client.remove(f.id).then(function () { out.deleted.push(f); }, function (e) {
          if (e.status === 404) { out.deleted.push(f); return; }   // already gone
          out.error = e; out.failed.push(f);
        });
      });
    }, Promise.resolve()).then(function () { return out; });
  };

  /* ---------------- version history ---------------- */
  /** Files to delete so that only the newest `keep` remain (files: Drive file list for one company). */
  G.toPrune = function (files, keep) {
    keep = keep || G.KEEP;
    var sorted = files.slice().sort(function (a, b) { return String(b.appProperties && b.appProperties.createdAt || b.createdTime).localeCompare(String(a.appProperties && a.appProperties.createdAt || a.createdTime)); });
    return sorted.slice(keep);
  };
  G.fileName = function (companyId, iso) { return 'vaultbook-' + companyId + '-' + iso.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z') + '.vbk'; };

  /* ---------------- Drive REST client ---------------- */
  /** getToken(): Promise<access token>. fetchImpl defaults to the global fetch (tests pass a fake). */
  G.client = function (getToken, fetchImpl) {
    var f = fetchImpl || function (u, o) { return root.fetch(u, o); };
    function call(url, opts, as) {
      opts = opts || {};
      return Promise.resolve(getToken()).then(function (token) {
        var h = Object.assign({ Authorization: 'Bearer ' + token }, opts.headers || {});
        return f(url, Object.assign({}, opts, { headers: h }));
      }).then(function (res) {
        if (res.status === 401) { var a = new Error('Google sign-in has expired. Reconnect Google Drive.'); a.code = 'AUTH'; throw a; }
        if (!res.ok) {
          return res.text().then(function (t) {
            var msg = ''; try { msg = JSON.parse(t).error.message; } catch (e) { msg = t.slice(0, 200); }
            var err = new Error('Google Drive: ' + (msg || ('HTTP ' + res.status))); err.status = res.status;
            if (res.status === 403 && /quota|storage/i.test(msg)) err.code = 'QUOTA';
            throw err;
          });
        }
        if (as === 'none' || res.status === 204) return null;
        if (as === 'text') return res.text();
        if (as === 'res') return res;
        return res.json();
      });
    }
    var c = {};
    c.about = function () { return call(G.API + '/about?fields=user(emailAddress,displayName)').then(function (r) { return r.user || {}; }); };
    c.list = function (q) {
      var all = [];
      var page = function (token) {
        var url = G.API + '/files?spaces=appDataFolder&pageSize=1000&fields=' + encodeURIComponent('nextPageToken,files(id,name,size,createdTime,appProperties,description)') +
          '&q=' + encodeURIComponent(q || 'trashed = false') + (token ? '&pageToken=' + encodeURIComponent(token) : '');
        return call(url).then(function (r) { all = all.concat(r.files || []); return r.nextPageToken ? page(r.nextPageToken) : all; });
      };
      return page('');
    };
    c.download = function (id) { return call(G.API + '/files/' + encodeURIComponent(id) + '?alt=media', {}, 'text'); };
    c.remove = function (id) { return call(G.API + '/files/' + encodeURIComponent(id), { method: 'DELETE' }, 'none'); };
    /** Create a file in the app data folder. meta: { name, appProperties, description }. body: string. */
    c.create = function (meta, body, mime) {
      mime = mime || 'application/octet-stream';
      var m = Object.assign({ parents: ['appDataFolder'], mimeType: mime }, meta);
      var fields = '&fields=' + encodeURIComponent('id,name,size,createdTime,appProperties');
      if (body.length <= MULTIPART_MAX) {
        var boundary = 'vb' + hex(rand(12));
        var data = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(m) +
          '\r\n--' + boundary + '\r\nContent-Type: ' + mime + '\r\n\r\n' + body + '\r\n--' + boundary + '--';
        return call(G.UPLOAD + '/files?uploadType=multipart' + fields, { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body: data });
      }
      // large books: resumable upload (one session, one PUT)
      return call(G.UPLOAD + '/files?uploadType=resumable' + fields, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime }, body: JSON.stringify(m) }, 'res')
        .then(function (res) {
          var loc = res.headers.get('Location');
          if (!loc) throw new Error('Google Drive did not start the upload. Try again.');
          return call(loc, { method: 'PUT', headers: { 'Content-Type': mime }, body: body });
        });
    };
    return c;
  };

  /* ---------------- high level ---------------- */
  function firstFile(client, name) {
    return client.list("name = '" + name + "' and trashed = false").then(function (files) {
      if (!files.length) return null;
      files.sort(function (a, b) { return String(a.createdTime).localeCompare(String(b.createdTime)); });   // the first one made wins
      return client.download(files[0].id).then(function (t) { return JSON.parse(t); });
    });
  }
  /** The passphrase key file, or null. */
  G.getKeyFile = function (client) { return firstFile(client, G.KEY_FILE); };
  G.getGoogleKeyFile = function (client) { return firstFile(client, G.GOOGLE_KEY_FILE); };
  G.putKeyFile = function (client, keyFile) {
    return client.create({ name: keyFile.mode === 'google' ? G.GOOGLE_KEY_FILE : G.KEY_FILE, appProperties: { vb: 'key', keyId: keyFile.keyId } }, JSON.stringify(keyFile), 'application/json');
  };
  /** The account's Google-sign-in key, made on first use. Read back after writing, so two browsers doing this at once agree. */
  G.ensureGoogleKey = function (client) {
    var open = function (kf) { return G.openGoogleKey(kf).then(function (key) { return { key: key, keyId: kf.keyId }; }); };
    return G.getGoogleKeyFile(client).then(function (kf) {
      if (kf) return open(kf);
      return G.newGoogleKey().then(function (r) { return G.putKeyFile(client, r.keyFile); })
        .then(function () { return G.getGoogleKeyFile(client); }).then(open);
    });
  };
  /** Random id of this browser, stored with each version so another computer can tell whose it is. */
  G.deviceId = function () { var st = G.state(); if (!st.deviceId) G.saveState({ deviceId: hex(rand(6)) }); return st.deviceId; };
  /** Newest version saved by another computer that this one has not backed up over, restored or passed on yet, or null. Pure.
   *  Versions from before 1.92.0 don't say who made them: they count only when newer than this computer's last backup. */
  G.newerElsewhere = function (list, cs, deviceId) {
    var seen = String((cs && cs.seenAt) || ''), last = String((cs && cs.lastAt) || '');
    return list.filter(function (f) { return !f.locked && f.dev !== deviceId && f.createdAt > seen && (f.dev || f.createdAt > last); })[0] || null;
  };
  /** Copy the newest version of every company sealed with `from` so that `to` opens it too ({ key, keyId } each).
   *  Nothing is deleted. Companies already copied (same version or newer) are skipped, so it can be run again.
   *  Resolves { copied, failed }. */
  G.copyNewest = function (client, from, to) {
    var out = { copied: 0, failed: 0 };
    return G.listFor(client).then(function (files) {
      var newest = {}, have = {};
      files.forEach(function (f) {
        var p = f.appProperties, m = p.keyId === from.keyId ? newest : p.keyId === to.keyId ? have : null;
        if (m && !m[p.companyId]) m[p.companyId] = f;   // the list is newest first
      });
      return Object.keys(newest).filter(function (id) { return !have[id] || String(have[id].appProperties.createdAt) < String(newest[id].appProperties.createdAt); })
        .reduce(function (chain, id) {
          return chain.then(function () { return client.download(newest[id].id); }).then(function (t) { return G.unseal(from.key, t); }).then(function (bk) {
            return G.upload(client, to.key, to.keyId, bk, { companyId: id, createdAt: newest[id].appProperties.createdAt, dev: newest[id].appProperties.dev || '' }).then(function () { out.copied++; });
          }).catch(function (e) { if (e.code !== 'BAD_SECRET') throw e; out.failed++; });   // one damaged file doesn't stop the others
        }, Promise.resolve());
    }).then(function () { return out; });
  };
  /** Upload one company backup and prune its old versions. Resolves the new Drive file. */
  G.upload = function (client, key, keyId, backupObj, opts) {
    opts = opts || {};
    var d = backupObj.data, companyId = (d && d.company && d.company.id) || opts.companyId;
    if (!companyId) return Promise.reject(new Error('The backup has no company id.'));
    var createdAt = opts.createdAt || backupObj.createdAt || new Date().toISOString();
    var label = { companyName: backupObj.companyName, appVersion: backupObj.appVersion, createdAt: createdAt, counts: backupObj.counts || null, protected: !!backupObj.encrypted };
    var made;
    return Promise.all([G.seal(key, keyId, companyId, backupObj), G.sealLabel(key, companyId, label)]).then(function (r) {
      return client.create({ name: G.fileName(companyId, createdAt), description: r[1], appProperties: { vb: 'backup', v: '1', companyId: companyId, createdAt: createdAt, keyId: keyId, dev: opts.dev == null ? G.deviceId() : opts.dev } }, r[0]);
    }).then(function (file) {
      made = file;
      file.size = file.size || null;
      return G.prune(client, companyId, opts.keep, keyId).catch(function () { return null; });   // a failed cleanup never fails the backup
    }).then(function () { return made; });
  };
  G.listFor = function (client, companyId) {
    var q = "trashed = false and appProperties has { key='vb' and value='backup' }" + (companyId ? " and appProperties has { key='companyId' and value='" + String(companyId).replace(/'/g, '') + "' }" : '');
    return client.list(q).then(function (files) {
      return files.sort(function (a, b) { return String(b.appProperties.createdAt).localeCompare(String(a.appProperties.createdAt)); });
    });
  };
  /** Delete the oldest versions. Only files sealed with keyId count: backups under another key are never touched. */
  G.prune = function (client, companyId, keep, keyId) {
    return G.listFor(client, companyId).then(function (files) {
      if (keyId) files = files.filter(function (f) { return f.appProperties.keyId === keyId; });
      return G.toPrune(files, keep).reduce(function (p, f) { return p.then(function () { return client.remove(f.id); }); }, Promise.resolve());
    });
  };
  /** keys: one CryptoKey, or a map of keyId → CryptoKey. */
  function pickKey(keys, keyId) { return keys && keys.type === 'secret' ? keys : (keys || {})[keyId] || null; }
  /** All backups, newest first, with their decrypted labels. locked: no key given for that file. */
  G.listBackups = function (client, keys, companyId) {
    return G.listFor(client, companyId).then(function (files) {
      return Promise.all(files.map(function (f) {
        var p = f.appProperties, key = pickKey(keys, p.keyId);
        return (key ? G.openLabel(key, p.companyId, f.description) : Promise.resolve(null)).then(function (label) {
          return { id: f.id, size: f.size ? +f.size : null, companyId: p.companyId, createdAt: p.createdAt, keyId: p.keyId, dev: p.dev || '', locked: !key, label: label };
        });
      }));
    });
  };
  /** Group a backup list by company for the restore screen. Pure. Returns
   *  { companies: [{ id, name, protected, counts, versions }], locked: [{ id, count, newest }] }, both newest first.
   *  locked: companies with no version that can be opened. A version copied to another key is listed once. */
  G.groupBackups = function (list) {
    var open = {}, shut = {}, order = [], seen = {};
    list.forEach(function (f) {
      if (f.locked) { (shut[f.companyId] = shut[f.companyId] || []).push(f); return; }
      var k = f.companyId + '|' + f.createdAt; if (seen[k]) return; seen[k] = 1;
      if (!open[f.companyId]) { open[f.companyId] = []; order.push(f.companyId); }
      open[f.companyId].push(f);
    });
    return {
      companies: order.map(function (id) {
        var vs = open[id], l = vs[0].label || {};
        return { id: id, name: l.companyName || 'Company ' + id, protected: !!l.protected, counts: l.counts || null, versions: vs };
      }),
      locked: Object.keys(shut).filter(function (id) { return !open[id]; }).map(function (id) { return { id: id, count: shut[id].length, newest: shut[id][0].createdAt }; }),
      lockedFiles: list.filter(function (f) { return f.locked; }).length
    };
  };
  G.fetchBackup = function (client, keys, fileId) {
    return client.download(fileId).then(function (t) {
      var env; try { env = JSON.parse(t); } catch (e) { throw new Error('The Drive file is not a VaultBook backup.'); }
      var key = pickKey(keys, env.keyId);
      if (!key) { var x = new Error('This backup is locked with a passphrase.'); x.code = 'BAD_SECRET'; throw x; }
      return G.unseal(key, env);
    });
  };

  /* ---------------- device state ---------------- */
  var SKEY = 'OfflineBooksUS.gdrive.v1';
  var mem = null;
  G.state = function () {
    if (mem) return mem;
    var raw = null;
    try { raw = root.localStorage && root.localStorage.getItem(SKEY); } catch (e) { raw = null; }
    try { mem = raw ? JSON.parse(raw) : {}; } catch (e) { mem = {}; }
    mem = Object.assign({ enabled: false, intervalMin: 15, clientId: '', email: '', keyId: '', mode: '', companies: {} }, mem);
    return mem;
  };
  G.saveState = function (patch) {
    Object.assign(G.state(), patch || {});
    try { root.localStorage && root.localStorage.setItem(SKEY, JSON.stringify(mem)); } catch (e) { /* session only */ }
    return mem;
  };
  G.companyState = function (id) { var c = G.state().companies; return c[id] || (c[id] = {}); };
  G.setCompanyState = function (id, patch) { Object.assign(G.companyState(id), patch); G.saveState(); };
  G.clientId = function () { return G.state().clientId || G.CLIENT_ID; };
  G._resetState = function () { mem = null; };

  /** Is a backup of this company due? Pure: now in ms. */
  G.isDue = function (st, cs, now) {
    if (!st.enabled) return false;
    var last = cs && (cs.lastCheckAt || cs.lastAt);
    if (!last) return true;
    return now - Date.parse(last) >= (st.intervalMin || 15) * 60000;
  };

  /* device key: a non-extractable CryptoKey in its own small IndexedDB database */
  var KDB = 'OfflineBooksUS-gdrive';
  function kdb() {
    return new Promise(function (res, rej) {
      if (!root.indexedDB) { rej(new Error('No IndexedDB.')); return; }
      var r = root.indexedDB.open(KDB, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('keys'); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function kop(mode, fn) {
    return kdb().then(function (db) {
      return new Promise(function (res, rej) {
        var tx = db.transaction('keys', mode), st = tx.objectStore('keys'), out;
        var req = fn(st);
        if (req) req.onsuccess = function () { out = req.result; };
        tx.oncomplete = function () { db.close(); res(out); };
        tx.onerror = function () { db.close(); rej(tx.error); };
      });
    });
  }
  G.saveDeviceKey = function (key, keyId) { return kop('readwrite', function (s) { return s.put({ key: key, keyId: keyId, savedAt: new Date().toISOString() }, 'drive'); }); };
  G.loadDeviceKey = function () { return kop('readonly', function (s) { return s.get('drive'); }).catch(function () { return null; }); };
  G.forgetDeviceKey = function () { return kop('readwrite', function (s) { return s.delete('drive'); }).catch(function () { return null; }); };

  /* ---------------- Google sign-in (token model, loaded on demand) ---------------- */
  var tok = { value: '', exp: 0 }, tokenClient = null, tokenClientId = '', gisLoading = null;
  G.hasToken = function () { return !!tok.value && Date.now() < tok.exp - 60000; };
  G.token = function () {
    if (G.hasToken()) return Promise.resolve(tok.value);
    var e = new Error('Google sign-in has expired. Reconnect Google Drive.'); e.code = 'AUTH'; return Promise.reject(e);
  };
  G.dropToken = function () { tok = { value: '', exp: 0 }; };
  G._setToken = function (value, seconds) { tok = { value: value, exp: Date.now() + (seconds || 3600) * 1000 }; };
  G.loadGis = function () {
    if (root.google && root.google.accounts && root.google.accounts.oauth2) return Promise.resolve();
    if (gisLoading) return gisLoading;
    gisLoading = new Promise(function (res, rej) {
      var s = root.document.createElement('script');
      s.src = G.GIS_SRC; s.async = true;
      s.onload = function () { if (root.google && root.google.accounts && root.google.accounts.oauth2) res(); else rej(new Error('Google sign-in did not load.')); };
      s.onerror = function () { gisLoading = null; rej(new Error('Could not reach Google sign-in. Check the internet connection.')); };
      root.document.head.appendChild(s);
    });
    return gisLoading;
  };
  /** Ask Google for an access token (choose: show Google's account list). Must run from a click: Google opens a sign-in window. */
  G.signIn = function (clientId, hint, choose) {
    return G.loadGis().then(function () {
      return new Promise(function (res, rej) {
        var done = function (r) {
          if (r && r.error === 'popup_closed') { var pc = new Error('The Google sign-in window was closed before you finished. Press the button to try again.'); pc.code = 'SIGNIN'; rej(pc); return; }
          if (r && r.error === 'popup_failed_to_open') { var pb = new Error('Your browser blocked the Google sign-in window. Allow pop-ups for this site, then try again.'); pb.code = 'SIGNIN'; rej(pb); return; }
          if (!r || r.error) { var e = new Error(r && r.error === 'access_denied' ? 'Google Drive access was not allowed.' : 'Google sign-in failed' + (r && r.error ? ' (' + r.error + ').' : '.')); e.code = 'SIGNIN'; rej(e); return; }
          if (root.google.accounts.oauth2.hasGrantedAllScopes && !root.google.accounts.oauth2.hasGrantedAllScopes(r, G.SCOPE)) { var d = new Error('VaultBook needs permission to keep its own files in your Google Drive. Tick the box when Google asks.'); d.code = 'SCOPE'; rej(d); return; }
          G._setToken(r.access_token, +r.expires_in || 3600); res(r.access_token);
        };
        if (!tokenClient || tokenClientId !== clientId) {
          tokenClient = root.google.accounts.oauth2.initTokenClient({ client_id: clientId, scope: G.SCOPE, callback: function (r) { tokenClient._cb(r); },
            error_callback: function (err) { tokenClient._cb({ error: (err && err.type) === 'popup_closed' ? 'popup_closed' : (err && err.type) || 'error' }); } });
          tokenClientId = clientId;
        }
        tokenClient._cb = done;
        tokenClient.requestAccessToken(choose ? { prompt: 'select_account' } : hint ? { login_hint: hint, prompt: '' } : {});
      });
    });
  };
  G.signOut = function () {
    var t = tok.value; G.dropToken();
    try { if (t && root.google && root.google.accounts && root.google.accounts.oauth2) root.google.accounts.oauth2.revoke(t, function () {}); } catch (e) { /* ignore */ }
  };
})(typeof window !== 'undefined' ? window : globalThis);
