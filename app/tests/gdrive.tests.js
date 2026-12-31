/* VaultBook — Google Drive backup engine (encryption, key file, upload, versions, restore) against a fake Drive.
   Loaded by tests/run-node.js. No network: the Drive REST calls go to an in-memory fake. */
(function (root) {
  'use strict';
  var OB = root.OB, G = OB.gdrive, T = OB.tests = OB.tests || [];
  function test(name, fn) { T.push({ name: name, fn: fn }); }
  function eq(a, b, msg) { if (a !== b) throw new Error((msg || 'Expected equal') + ': expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); }
  function ok(v, msg) { if (!v) throw new Error(msg || 'Assertion failed'); }
  function rejects(p, code) { return p.then(function () { throw new Error('expected a rejection'); }, function (e) { if (code && e.code !== code) throw new Error('expected code ' + code + ', got ' + e.code + ' ' + e.message); return e; }); }
  var ITER = 1000;   // fast in tests; the app uses G.ITERATIONS

  /** In-memory Google Drive (appDataFolder only) speaking the subset of REST that gdrive.js uses. */
  function fakeDrive() {
    var files = {}, n = 0, sessions = {}, calls = [], clock = Date.parse('2026-12-01T00:00:00Z');
    function resp(status, body, headers) {
      var text = body == null ? '' : typeof body === 'string' ? body : JSON.stringify(body);
      return Promise.resolve({ status: status, ok: status >= 200 && status < 300, text: function () { return Promise.resolve(text); }, json: function () { return Promise.resolve(JSON.parse(text)); }, headers: { get: function (h) { return (headers || {})[h] || null; } } });
    }
    function make(meta, content) {
      var id = 'f' + (++n);
      files[id] = { id: id, name: meta.name, appProperties: meta.appProperties || {}, description: meta.description || '', parents: meta.parents, createdTime: new Date(clock += 1000).toISOString(), content: content, size: String(content.length) };
      var f = files[id]; return { id: id, name: f.name, size: f.size, createdTime: f.createdTime, appProperties: f.appProperties };
    }
    function matches(f, q) {
      var m = /name = '([^']+)'/.exec(q); if (m && f.name !== m[1]) return false;
      var re = /appProperties has \{ key='(\w+)' and value='([^']*)' \}/g, x;
      while ((x = re.exec(q))) if (f.appProperties[x[1]] !== x[2]) return false;
      return true;
    }
    var fetch = function (url, o) {
      o = o || {}; calls.push({ url: url, method: o.method || 'GET' });
      if (fake.expired) return resp(401, { error: { message: 'Invalid Credentials' } });
      if (!/^Bearer tok/.test(o.headers.Authorization)) return resp(401, {});
      var u = new URL(url), p = u.pathname;
      if (p === '/drive/v3/about') return resp(200, { user: { emailAddress: 'owner@example.com', displayName: 'Owner' } });
      if (p === '/drive/v3/files' && (o.method || 'GET') === 'GET') {
        eq(u.searchParams.get('spaces'), 'appDataFolder', 'always the hidden app folder');
        var q = u.searchParams.get('q');
        return resp(200, { files: Object.keys(files).map(function (k) { return files[k]; }).filter(function (f) { return matches(f, q); }).map(function (f) { return { id: f.id, name: f.name, size: f.size, createdTime: f.createdTime, appProperties: f.appProperties, description: f.description }; }) });
      }
      var fm = /^\/drive\/v3\/files\/([^/]+)$/.exec(p);
      if (fm && o.method === 'DELETE') { delete files[fm[1]]; return resp(204, null); }
      if (fm) return files[fm[1]] ? resp(200, files[fm[1]].content) : resp(404, { error: { message: 'File not found' } });
      if (p === '/upload/drive/v3/files' && u.searchParams.get('uploadType') === 'multipart') {
        var b = /boundary=(\S+)/.exec(o.headers['Content-Type'])[1];
        var parts = o.body.split('--' + b);
        var meta = JSON.parse(parts[1].split('\r\n\r\n')[1]);
        var content = parts[2].split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, '');
        eq(meta.parents[0], 'appDataFolder');
        return resp(200, make(meta, content));
      }
      if (p === '/upload/drive/v3/files' && o.method === 'POST' && u.searchParams.get('uploadType') === 'resumable') {
        var sid = 's' + (++n); sessions[sid] = JSON.parse(o.body);
        return resp(200, '', { Location: 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=' + sid });
      }
      if (p === '/upload/drive/v3/files' && o.method === 'PUT') return resp(200, make(sessions[u.searchParams.get('upload_id')], o.body));
      return resp(400, { error: { message: 'unexpected ' + url } });
    };
    var fake = { files: files, calls: calls, fetch: fetch, expired: false, client: function () { return G.client(function () { return 'tok1'; }, fetch); } };
    return fake;
  }
  function book(name) { return OB.Book.create(new OB.MemoryAdapter(), { name: name || 'Drive Co' }).then(function (b) { return OB.sample ? OB.sample.populate(b).then(function () { return b; }) : b; }); }

  test('gdrive: key file opens with the right passphrase only', function () {
    var made;
    return G.newKeyFile('correct horse battery', ITER).then(function (r) {
      made = r; eq(r.keyFile.format, G.KEY_FORMAT); ok(r.keyFile.salt && r.keyFile.check.ct, 'salt and check stored');
      ok(JSON.stringify(r.keyFile).indexOf('correct horse') < 0, 'passphrase never stored');
      return G.openKeyFile(r.keyFile, 'correct horse battery');
    }).then(function (key) {
      ok(key, 'opened');
      return rejects(G.openKeyFile(made.keyFile, 'wrong passphrase!'), 'BAD_SECRET');
    });
  });

  test('gdrive: seal/unseal round trip is compressed, encrypted and bound to the company', function () {
    var key, sealed, bk;
    return book().then(function (b) {
      bk = OB.backup.create(b);
      return G.newKeyFile('a long passphrase', ITER);
    }).then(function (r) { key = r.key; return G.seal(key, r.keyFile.keyId, bk.data.company.id, bk); })
      .then(function (text) {
        sealed = text;
        ok(text.indexOf(bk.companyName) < 0 && text.indexOf('"accounts"') < 0, 'no plaintext in the Drive file');
        var env = JSON.parse(text); eq(env.gzip, G.canGzip()); ok(env.ct.length < JSON.stringify(bk).length, 'compressed');
        return G.unseal(key, text);
      }).then(function (back) {
        eq(back.checksum, bk.checksum, 'same backup after round trip');
        ok(OB.backup.validate(back).ok, 'restorable');
        var env = JSON.parse(sealed); env.companyId = 'co_other';   // moved to another company: authentication fails
        return rejects(G.unseal(key, JSON.stringify(env)), 'BAD_SECRET');
      }).then(function () {
        var env = JSON.parse(sealed), c = G._unb64(env.ct); c[10] ^= 1; env.ct = G._b64(c);   // one flipped bit
        return rejects(G.unseal(key, JSON.stringify(env)), 'BAD_SECRET');
      }).then(function () {
        return G.newKeyFile('a long passphrase', ITER).then(function (r2) { return rejects(G.unseal(r2.key, sealed), 'BAD_SECRET'); });   // same words, other salt
      });
  });

  test('gdrive: upload, list with names, restore on a "new browser", keep 3 versions', function () {
    var d = fakeDrive(), c = d.client(), b, kf, key;
    return book('Riverside Plumbing').then(function (x) { b = x; ok(b.transactions.length > 0, 'sample books have transactions'); return G.getKeyFile(c); })
      .then(function (none) {
        eq(none, null, 'fresh account has no key file');
        return G.newKeyFile('river side pass', ITER);
      }).then(function (r) { kf = r.keyFile; key = r.key; return G.putKeyFile(c, kf); })
      .then(function () {
        var seq = Promise.resolve();
        [1, 2, 3, 4, 5].forEach(function (i) { seq = seq.then(function () { var bk = OB.backup.create(b); bk.createdAt = '2026-12-0' + i + 'T10:00:00.000Z'; return G.upload(c, key, kf.keyId, bk, { keep: 3 }); }); });
        return seq;
      }).then(function (last) {
        ok(last.id, 'upload returns the file');
        var all = Object.keys(d.files).map(function (k) { return d.files[k]; });
        var backups = all.filter(function (f) { return f.appProperties.vb === 'backup'; });
        eq(backups.length, 3, 'only the newest 3 versions kept');
        backups.forEach(function (f) { ok(f.description.indexOf('Riverside') < 0, 'company name not visible to Google'); });
        // a different browser: only the passphrase and the Google account
        return G.getKeyFile(c).then(function (k2) { return G.openKeyFile(k2, 'river side pass'); });
      }).then(function (key2) {
        return G.listBackups(c, key2).then(function (list) {
          eq(list.length, 3); eq(list[0].createdAt, '2026-12-05T10:00:00.000Z', 'newest first');
          eq(list[0].label.companyName, 'Riverside Plumbing', 'name decrypted for the list');
          eq(list[2].createdAt, '2026-12-03T10:00:00.000Z');
          return G.fetchBackup(c, key2, list[0].id);
        });
      }).then(function (bk) {
        var v = OB.backup.validate(bk);
        ok(v.ok, 'restored backup validates: ' + (v.errors || []).join('; '));
        eq(v.data.transactions.length, b.transactions.length, 'every transaction back');
      });
  });

  test('gdrive: password-protected company stays encrypted inside the Drive copy', function () {
    var d = fakeDrive(), c = d.client(), b, key, kf;
    return book('Locked Co').then(function (x) { b = x; return OB.sec.setup('company-pass-123'); })
      .then(function (s) { b.dek = s.dek; b.security = s.security; return G.newKeyFile('drive passphrase', ITER); })
      .then(function (r) { key = r.key; kf = r.keyFile; return OB.backup.createEncrypted(b, OB.backup.create(b)); })
      .then(function (enc) { return G.upload(c, key, kf.keyId, enc, { companyId: b.company.id }); })
      .then(function () { return G.listBackups(c, key, b.company.id); })
      .then(function (list) {
        eq(list.length, 1); eq(list[0].label.protected, true);
        return G.fetchBackup(c, key, list[0].id);
      }).then(function (inner) {
        eq(inner.encrypted, true, 'still needs the company password');
        return OB.backup.decrypt(inner, 'company-pass-123');
      }).then(function (r) { ok(OB.backup.validate(r.inner).ok, 'opens with the company password'); });
  });

  test('gdrive: large backups use a resumable upload; expired sign-in is reported', function () {
    var d = fakeDrive(), c = d.client(), key, kf;
    return G.newKeyFile('resumable pass', ITER).then(function (r) {
      key = r.key; kf = r.keyFile;
      var big = { format: OB.schema.BACKUP_FORMAT, createdAt: new Date().toISOString(), companyName: 'Big', data: { company: { id: 'co_big' }, blob: '' } };
      var raw = new Uint8Array(4 * 1024 * 1024); for (var i = 0; i < raw.length; i += 65536) root.crypto.getRandomValues(raw.subarray(i, i + 65536));
      big.data.blob = G._b64(raw);   // ~5.6 MB that does not compress below the multipart limit
      return G.upload(c, key, kf.keyId, big);
    }).then(function () {
      ok(d.calls.some(function (x) { return /uploadType=resumable/.test(x.url) && x.method === 'POST'; }), 'resumable session started');
      ok(d.calls.some(function (x) { return x.method === 'PUT'; }), 'body sent with PUT');
      d.expired = true;
      return rejects(c.about(), 'AUTH');
    });
  });

  test('gdrive: Google sign-in only: a new browser needs just the account; made once', function () {
    var d = fakeDrive(), c = d.client(), b, k1;
    return book('Simple Co').then(function (x) { b = x; return G.ensureGoogleKey(c); })
      .then(function (k) { k1 = k; return G.upload(c, k.key, k.keyId, OB.backup.create(b)); })
      .then(function () { return G.ensureGoogleKey(c); })   // "new browser": no passphrase, nothing remembered
      .then(function (k2) {
        eq(k2.keyId, k1.keyId, 'same key found again');
        eq(Object.keys(d.files).filter(function (id) { return d.files[id].appProperties.vb === 'key'; }).length, 1, 'one key file');
        var keys = {}; keys[k2.keyId] = k2.key;
        return G.listBackups(c, keys).then(function (list) {
          eq(list[0].label.companyName, 'Simple Co'); eq(list[0].locked, false);
          return G.fetchBackup(c, keys, list[0].id);
        });
      }).then(function (bk) { ok(OB.backup.validate(bk).ok, 'restorable'); });
  });

  test('gdrive: moving passphrase backups to Google sign-in copies the newest and deletes nothing', function () {
    var d = fakeDrive(), c = d.client(), a, b, old, neu, before;
    function up(bk, day) { var o = OB.backup.create(bk); o.createdAt = '2026-12-0' + day + 'T10:00:00.000Z'; return G.upload(c, old.key, old.keyId, o); }
    return Promise.all([book('Alpha'), book('Beta')]).then(function (r) { a = r[0]; b = r[1]; return G.newKeyFile('old passphrase', ITER); })
      .then(function (r) { old = { key: r.key, keyId: r.keyFile.keyId }; return G.putKeyFile(c, r.keyFile); })
      .then(function () { return up(a, 1); }).then(function () { return up(a, 2); }).then(function () { return up(b, 3); })
      .then(function () {
        var id = Object.keys(d.files).filter(function (k) { return d.files[k].appProperties.vb === 'backup'; })[0];
        before = Object.keys(d.files); ok(id);
        return G.ensureGoogleKey(c);
      }).then(function (k) { neu = k; return G.copyNewest(c, old, neu); })
      .then(function (r) {
        eq(r.copied, 2); eq(r.failed, 0);
        ok(before.every(function (id) { return d.files[id]; }), 'every old file still there');
        return G.copyNewest(c, old, neu);
      }).then(function (r) {
        eq(r.copied, 0, 'running it again copies nothing');
        var keys = {}; keys[neu.keyId] = neu.key;
        return G.listBackups(c, keys).then(function (list) {
          var g = G.groupBackups(list);
          eq(g.companies.map(function (x) { return x.name; }).join(), 'Beta,Alpha', 'newest backup first');
          eq(g.companies[1].versions[0].createdAt, '2026-12-02T10:00:00.000Z', 'the copy keeps the original backup time');
          eq(g.lockedFiles, 3); eq(g.locked.length, 0);
          keys[old.keyId] = old.key;
          return G.listBackups(c, keys);
        });
      }).then(function (list) {
        var g = G.groupBackups(list);
        eq(g.companies[1].versions.length, 2, 'a copied version is listed once');
        // pruning the new key's versions never removes passphrase backups
        return G.prune(c, a.company.id, 1, neu.keyId);
      }).then(function () { ok(before.every(function (id) { return d.files[id]; }), 'pruning left the old key alone'); 
        return G.listBackups(c, {}); })
      .then(function (list) {
        var g = G.groupBackups(list);
        eq(g.companies.length, 0); eq(g.locked.length, 2); eq(g.locked[0].newest, '2026-12-03T10:00:00.000Z', 'time shown without any key');
        return rejects(G.fetchBackup(c, {}, list[0].id), 'BAD_SECRET');
      });
  });

  test('gdrive: sync notices a newer copy from another computer', function () {
    var v = function (at, dev, locked) { return { id: at + dev, createdAt: at, dev: dev, locked: !!locked }; };
    var n = function (list, cs) { var f = G.newerElsewhere(list, cs, 'me'); return f && f.id; };
    eq(n([v('3', 'me'), v('1', 'me')], { lastAt: '3' }), null, 'only my own versions');
    eq(n([v('4', 'pc2'), v('3', 'me')], { lastAt: '3' }), '4pc2', 'newer from another computer');
    eq(n([v('5', 'me'), v('4', 'pc2')], { lastAt: '5' }), '4pc2', 'an automatic backup on top does not hide it');
    eq(n([v('4', 'pc2')], { lastAt: '3', seenAt: '4' }), null, 'already restored or passed on');
    eq(n([v('2', '')], { lastAt: '3' }), null, 'old versions without a computer id: older than mine');
    eq(n([v('4', '')], { lastAt: '3' }), '4', 'old version, newer than mine');
    eq(n([v('4', 'pc2', true)], {}), null, 'a locked version cannot be offered');
  });

  test('gdrive: deleting touches only the chosen backups', function () {
    var d = fakeDrive(), c = d.client(), b, k, list;
    return Promise.resolve().then(function () { return book('Del Co'); }).then(function (x) { b = x; return G.ensureGoogleKey(c); })
      .then(function (x) { k = x; return [1, 2, 3].reduce(function (p, i) { return p.then(function () { var o = OB.backup.create(b); o.createdAt = '2026-12-0' + i + 'T10:00:00.000Z'; return G.upload(c, k.key, k.keyId, o); }); }, Promise.resolve()); })
      .then(function () { return G.listBackups(c, k.key); })
      .then(function (l) {
        list = l;
        var keyFile = Object.keys(d.files).filter(function (id) { return d.files[id].name === G.GOOGLE_KEY_FILE; })[0];
        return G.deleteBackups(c, list, [list[1].id, list[2].id, keyFile]).then(function (r) {
          eq(r.deleted.length, 2); eq(r.error, null); ok(d.files[keyFile], 'a key file can never be deleted this way');
          return G.listBackups(c, k.key);
        });
      }).then(function (l) {
        eq(l.length, 1); eq(l[0].createdAt, '2026-12-03T10:00:00.000Z', 'the newest stays');
        d.expired = true;
        return G.deleteBackups(c, l, [l[0].id]);
      }).then(function (r) { eq(r.deleted.length, 0); eq(r.failed.length, 1); eq(r.error.code, 'AUTH', 'a failure is reported, not hidden'); });
  });

  test('gdrive: the delete code is the current local time', function () {
    var at = function (h, m) { return new Date(2026, 11, 31, h, m, 30); };
    ['1243', '12:43', '12:43 pm', '1242'].forEach(function (x) { ok(G.timeCodeOk(x, at(12, 43)), x); });
    ['1244', '1241', '0043', '43', '', null, 'abcd', '12431'].forEach(function (x) { ok(!G.timeCodeOk(x, at(12, 43)), String(x)); });
    ['1705', '505', '0505', '1704'].forEach(function (x) { ok(G.timeCodeOk(x, at(17, 5)), x); });
    ['0000', '1200', '2359', '1159'].forEach(function (x) { ok(G.timeCodeOk(x, at(0, 0)), 'midnight ' + x); });
  });

  test('gdrive: client ID check', function () {
    ok(G.isClientId(' 1234567890-abc.apps.googleusercontent.com '));
    ['', 'my passphrase', 'abc.apps.googleusercontent.com', '1-a.apps.googleusercontent.com.evil.com'].forEach(function (x) { ok(!G.isClientId(x), x); });
  });

  test('gdrive: schedule and pruning rules', function () {
    var now = Date.parse('2026-12-11T12:00:00Z');
    eq(G.isDue({ enabled: false, intervalMin: 5 }, {}, now), false, 'off means never');
    eq(G.isDue({ enabled: true, intervalMin: 5 }, {}, now), true, 'never backed up: due');
    eq(G.isDue({ enabled: true, intervalMin: 15 }, { lastAt: '2026-12-11T11:50:00Z' }, now), false);
    eq(G.isDue({ enabled: true, intervalMin: 15 }, { lastAt: '2026-12-11T11:40:00Z' }, now), true);
    eq(G.isDue({ enabled: true, intervalMin: 15 }, { lastAt: '2026-12-11T10:00:00Z', lastCheckAt: '2026-12-11T11:55:00Z' }, now), false, 'unchanged books checked recently');
    var files = [3, 1, 4, 2, 5].map(function (i) { return { id: 'x' + i, appProperties: { createdAt: '2026-12-0' + i + 'T00:00:00Z' } }; });
    eq(G.toPrune(files, 2).map(function (f) { return f.id; }).sort().join(','), 'x1,x2,x3');
    eq(G.toPrune(files, 10).length, 0);
    ok(G.passphraseProblems('short').length > 0 && G.passphraseProblems('long enough phrase').length === 0);
    eq(G.fileName('co_1', '2026-12-11T07:39:42.123Z'), 'vaultbook-co_1-20261211T073942Z.vbk');
  });
})(typeof window !== 'undefined' ? window : globalThis);
