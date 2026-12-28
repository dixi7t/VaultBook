/* VaultBook — the QuickBooks tool as one download (1.89). Loaded by tests/run-node.js and tests/tests.html. */
(function (root) {
  'use strict';
  var OB = root.OB, T = OB.tests = OB.tests || [];
  function ok(v, msg) { if (!v) throw new Error(msg || 'Assertion failed'); }
  T.push({ name: 'QT-01 the downloaded tool is one Windows file holding the current connector script, unchanged', fn: function () {
    var f = OB.qbtool.file(), mark = '#VAULTBOOK-TOOL-BELOW#', i = f.indexOf(mark), head = f.slice(0, i);
    ok(/^@echo off\r\n/.test(f) && !/[^\r]\n/.test(f), 'Windows line ends');
    ok(i > 0 && f.indexOf(mark, i + 1) < 0, 'the marker is there once');
    ok(/\r\nexit \/b\r\n$/.test(head), 'cmd stops before the script');
    ok(f.slice(i + mark.length).trim() === OB.qbtool.source().replace(/\r?\n/g, '\r\n').trim(), 'the script is whole');
    ok(!/[^\x00-\x7f]/.test(f), 'plain ASCII: Windows PowerShell reads scripts without a byte order mark as ANSI');
    if (typeof require === 'function' && typeof module !== 'undefined') ok(require('fs').readFileSync(require('path').join(__dirname, '../tools/VaultBook-QB.ps1'), 'utf8') === OB.qbtool.source(), 'same as tools/VaultBook-QB.ps1 (run build-site.py)');
  } });
  T.push({ name: 'QT-02 the download is never older than what Match QuickBooks asks for', fn: function () {
    ok(parseFloat(OB.qbtool.VERSION) >= OB.qbmatch.VERSION, OB.qbtool.VERSION);
  } });
})(typeof window !== 'undefined' ? window : globalThis);
