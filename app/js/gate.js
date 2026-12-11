/* VaultBook passcode screen. Shown before the app starts on the hosted site; the app starts only after unlock.
 * This is a deterrent for casual visitors, not encryption: it runs in the browser. Books are protected by the
 * company password (Settings), which encrypts them with AES-GCM.
 * Two layouts share one check: a desktop sign-in panel (typed passcode, Unlock button) for mouse and keyboard,
 * and the round keypad for phones and tablets (no hover, coarse pointer). */
(function () {
  'use strict';
  var root = document.documentElement, S = window.sessionStorage, L = window.localStorage;
  var KEY = 'vbGateOpen', FAILS = 'vbGateFails', MAX_TRIES = 5, WAIT_MS = 60000;
  var done, ready = new Promise(function (r) { done = r; });
  window.VBGate = { ready: ready };
  var get = function (s, k) { try { return s.getItem(k); } catch (e) { return null; } };
  var set = function (s, k, v) { try { if (v === null) s.removeItem(k); else s.setItem(k, v); } catch (e) { /* private mode */ } };
  var hosted = location.protocol === 'https:' || location.protocol === 'http:';
  if (!hosted || get(S, KEY) === '1') { done(); return; }
  root.classList.add('vb-locked');

  var fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', hour12: true });
  var codeAt = function (t) { var h = '', m = ''; fmt.formatToParts(new Date(t)).forEach(function (p) { if (p.type === 'hour') h = p.value; if (p.type === 'minute') m = p.value; }); return String(+h) + m; };
  var valid = function () { var n = Date.now(); return [codeAt(n), codeAt(n - 60000)]; };

  var fails = function () { try { return JSON.parse(get(L, FAILS) || '{}'); } catch (e) { return {}; } };
  var touch = window.matchMedia && matchMedia('(hover: none) and (pointer: coarse)').matches;
  var dots = '', busy = false, timer = null, g = null;
  var $ = function (id) { return g && g.querySelector('#' + id); };
  var plural = function (n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); };
  var LOCK_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2" fill="currentColor"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="2"/></svg>';

  function shell(inner, cls) {
    g = document.createElement('div');
    g.id = 'vb-gate'; g.className = 'vbg ' + cls;
    g.setAttribute('role', 'dialog'); g.setAttribute('aria-modal', 'true'); g.setAttribute('aria-labelledby', 'vbg-t');
    g.setAttribute('data-testid', 'gate');
    g.innerHTML = inner;
    document.body.appendChild(g);
  }

  /* ---------- desktop: sign-in panel ---------- */
  function buildDesk() {
    shell('<div class="vbd-card">'
      + '<aside class="vbd-brand" aria-hidden="true">'
      +   '<div class="vbd-logo"><span class="vbd-mark">VB</span><span class="vbd-name">VaultBook</span></div>'
      +   '<p class="vbd-tag">US accounting that works offline, built for the keyboard.</p>'
      +   '<ul class="vbd-points"><li>Books stay on this computer</li><li>Company data encrypted with your password</li><li>Double-entry ledger, reports and backups</li></ul>'
      + '</aside>'
      + '<form class="vbd-form" id="vbg-form" autocomplete="off" novalidate>'
      +   '<div class="vbd-badge">' + LOCK_SVG + '<span>Locked</span></div>'
      +   '<h1 id="vbg-t" class="vbd-t">Sign in to VaultBook</h1>'
      +   '<p class="vbd-s">Enter the access passcode to continue.</p>'
      +   '<label class="vbd-label" for="vbg-in">Access passcode</label>'
      +   '<div class="vbd-field">'
      +     '<input id="vbg-in" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" spellcheck="false" aria-describedby="vbg-msg" data-testid="gate-input">'
      +     '<button type="button" class="vbd-show" id="vbg-show" aria-pressed="false" aria-controls="vbg-in">Show</button>'
      +   '</div>'
      +   '<p class="vbd-msg" id="vbg-msg" role="status" aria-live="polite"></p>'
      +   '<button type="submit" class="vbd-go" id="vbg-go" data-testid="gate-unlock">Unlock</button>'
      +   '<p class="vbd-help">Forgot the passcode? Ask the person who manages this VaultBook site. '
      +   'After ' + MAX_TRIES + ' wrong tries, sign-in pauses for ' + (WAIT_MS / 1000) + ' seconds.</p>'
      + '</form></div>'
      + '<p class="vbd-foot">This screen keeps casual visitors out. Your books are protected by each company’s password.</p>', 'vbg-desk');
    var field = $('vbg-in'), show = $('vbg-show');
    field.addEventListener('input', function () {
      var v = field.value.replace(/\D/g, '').slice(0, 4);
      if (v !== field.value) field.value = v;
      if (g.classList.contains('vbd-bad')) { g.classList.remove('vbd-bad'); render(); }
    });
    $('vbg-form').addEventListener('submit', function (e) { e.preventDefault(); submitDesk(); });
    show.addEventListener('click', function () {
      var on = field.type === 'password';
      field.type = on ? 'text' : 'password'; show.textContent = on ? 'Hide' : 'Show'; show.setAttribute('aria-pressed', String(on));
      field.focus();
    });
    document.addEventListener('keydown', onKeyDesk, true);
    g.addEventListener('mousedown', function (e) { if (!e.target.closest('input, button')) e.preventDefault(); });
    field.focus({ preventScroll: true });
    render(); tick();
  }
  function onKeyDesk(e) {
    if (!root.classList.contains('vb-locked')) return;
    var field = $('vbg-in');
    if (e.key === 'Escape') { e.preventDefault(); field.value = ''; field.focus(); }
    else if (/^[0-9]$/.test(e.key) && document.activeElement !== field && !e.ctrlKey && !e.metaKey && !e.altKey) field.focus();
    // Keep the app's shortcuts quiet while locked; typing, Tab and Enter still work normally.
    e.stopPropagation();
  }
  function submitDesk() {
    var field = $('vbg-in');
    if (busy || lockedFor() > 0) return;
    var v = field.value;
    if (!v) { $('vbg-msg').textContent = 'Enter the passcode.'; g.classList.add('vbd-bad'); field.focus(); return; }
    if (valid().indexOf(v) >= 0) return unlock();
    wrong();
  }

  /* ---------- phones and tablets: keypad ---------- */
  function buildPad() {
    var keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'];
    shell('<div class="vbg-in">'
      + '<div class="vbg-mark" aria-hidden="true">VB</div>'
      + '<h1 id="vbg-t" class="vbg-t">Enter Passcode</h1>'
      + '<p class="vbg-s" id="vbg-s">VaultBook is locked</p>'
      + '<div class="vbg-dots" id="vbg-dots" aria-hidden="true"><i></i><i></i><i></i><i></i></div>'
      + '<input id="vbg-in" class="vbg-field" type="password" inputmode="numeric" autocomplete="off" maxlength="4" aria-label="Passcode" aria-describedby="vbg-s">'
      + '<div class="vbg-pad" role="group" aria-label="Keypad">' + keys.map(function (k) {
          if (!k) return '<span></span>';
          if (k === 'del') return '<button type="button" class="vbg-del" data-k="del" aria-label="Delete">Delete</button>';
          return '<button type="button" class="vbg-key" data-k="' + k + '" aria-label="' + k + '">' + k + '</button>';
        }).join('') + '</div>'
      + '<p class="vbg-live" id="vbg-live" role="status" aria-live="polite"></p>'
      + '</div>', 'vbg-pad-mode');
    var field = $('vbg-in');
    g.addEventListener('click', function (e) { var b = e.target.closest('[data-k]'); if (!b) return; press(b.dataset.k); });
    field.addEventListener('input', function () { var v = field.value.replace(/\D/g, '').slice(0, 4); field.value = ''; for (var i = 0; i < v.length; i++) press(v[i]); });
    document.addEventListener('keydown', onKeyPad, true);
    render(); tick();
  }
  function onKeyPad(e) {
    if (!root.classList.contains('vb-locked')) return;
    if (/^[0-9]$/.test(e.key)) { e.preventDefault(); press(e.key); }
    else if (e.key === 'Backspace') { e.preventDefault(); press('del'); }
    else if (e.key === 'Enter') { e.preventDefault(); check(true); }
    else if (e.key !== 'Tab') e.stopPropagation();
  }
  function press(k) {
    if (busy || lockedFor() > 0) return;
    if (k === 'del') dots = dots.slice(0, -1); else if (dots.length < 4) dots += k;
    render(); check(false);
  }
  function check(final) {
    if (!dots.length) return;
    var ok = valid(), max = Math.max(ok[0].length, ok[1].length);
    if (ok.indexOf(dots) >= 0) return unlock();
    if (dots.length >= max || final) wrong();
  }

  /* ---------- shared ---------- */
  function lockedFor() { var f = fails(); return f.until && f.until > Date.now() ? f.until - Date.now() : 0; }
  function status() {
    var wait = lockedFor(), secs = Math.ceil(wait / 1000), n = fails().n || 0;
    if (wait > 0) return { wait: true, text: 'Too many wrong tries. Try again in ' + plural(secs, 'second') + '.' };
    if (n) return { wait: false, text: plural(MAX_TRIES - n, 'attempt') + ' left before sign-in pauses.' };
    return { wait: false, text: '' };
  }
  function render() {
    if (!g) return;
    var st = status(), wait = st.wait;
    g.classList.toggle('vbg-wait', wait);
    var btns = g.querySelectorAll('button'); for (var j = 0; j < btns.length; j++) btns[j].disabled = wait;
    if (touch) {
      var ds = g.querySelectorAll('.vbg-dots i'); for (var i = 0; i < ds.length; i++) ds[i].className = i < dots.length ? 'on' : '';
      var secs = Math.ceil(lockedFor() / 1000), n = fails().n;
      $('vbg-s').textContent = wait ? 'Try again in ' + plural(secs, 'second') : (n ? plural(MAX_TRIES - n, 'attempt') + ' left' : 'VaultBook is locked');
      var del = g.querySelector('.vbg-del');
      del.textContent = dots.length ? 'Delete' : '';
      del.setAttribute('aria-hidden', dots.length ? 'false' : 'true');
    } else {
      var field = $('vbg-in'), msg = $('vbg-msg');
      var resumed = !wait && g.dataset.wasWait === '1';
      field.disabled = wait;
      if (resumed) g.classList.remove('vbd-bad');
      if (wait || !g.classList.contains('vbd-bad')) msg.textContent = st.text;
      if (resumed) field.focus();
      g.dataset.wasWait = wait ? '1' : '';
    }
  }
  function tick() { clearInterval(timer); timer = setInterval(function () { if (lockedFor() <= 0 && g && g.classList.contains('vbg-wait')) { var f = fails(); f.until = 0; set(L, FAILS, JSON.stringify(f)); } render(); }, 1000); }
  function wrong() {
    busy = true;
    var f = fails(); f.n = (f.n || 0) + 1; if (f.n >= MAX_TRIES) { f.until = Date.now() + WAIT_MS; f.n = 0; } set(L, FAILS, JSON.stringify(f));
    g.classList.add('vbg-shake');
    if (touch) {
      var live = $('vbg-live');
      live.textContent = 'Wrong passcode';
      if (navigator.vibrate) navigator.vibrate(120);
      setTimeout(function () { g.classList.remove('vbg-shake'); dots = ''; busy = false; render(); setTimeout(function () { live.textContent = ''; }, 1200); }, 450);
    } else {
      var field = $('vbg-in'), st = status();
      field.value = '';
      g.classList.add('vbd-bad');
      $('vbg-msg').textContent = st.wait ? st.text : 'That passcode is not correct. ' + st.text;
      setTimeout(function () { g.classList.remove('vbg-shake'); busy = false; render(); if (!field.disabled) field.focus(); }, 420);
    }
  }
  function unlock() {
    busy = true; set(S, KEY, '1'); set(L, FAILS, null); clearInterval(timer);
    document.removeEventListener('keydown', touch ? onKeyPad : onKeyDesk, true);
    g.classList.add('vbg-out');
    root.classList.remove('vb-locked');
    done();
    var el = g;
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 320);
  }
  function build() { if (touch) buildPad(); else buildDesk(); }
  if (document.body) build(); else document.addEventListener('DOMContentLoaded', build);
})();
