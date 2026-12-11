/* Passcode screen check (js/gate.js). The gate only runs over http(s), so serve app/ first:
 *   (cd app && python3 -m http.server 8765) & node app/tests/dev/gate_ui.js http://localhost:8765/index.html
 * Checks the desktop sign-in panel (focus, wrong passcode, 5-try pause, unlock) and the phone keypad. */
const { chromium, devices } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8765/index.html';
const URL = BASE + '?lock=1'; // the lock screen is switched off (ENABLED = false in js/gate.js); ?lock=1 previews it
const assert = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1; } else console.log('ok  ', m); };
(async () => {
  const b = await chromium.launch();
  const code = () => { const f = new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit',hour12:true}); let h='',m=''; f.formatToParts(new Date()).forEach(p=>{if(p.type==='hour')h=p.value;if(p.type==='minute')m=p.value;}); return String(+h)+m; };
  for (const scheme of ['light','dark']) {
    const p = await b.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: scheme });
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(URL);
    await p.waitForSelector('.vbg-desk');
    assert(await p.evaluate(() => document.activeElement.id) === 'vbg-in', scheme + ': passcode field has focus');
    await p.screenshot({ path: `/tmp/gate-desk-${scheme}.png` });
    if (scheme === 'light') {
      await p.keyboard.type('9999'); await p.keyboard.press('Enter'); await p.waitForTimeout(600);
      assert(/Incorrect passcode/.test(await p.textContent('#vbg-msg')) && (await p.inputValue('#vbg-in')) === '', 'wrong passcode shows an error and clears the field');
      await p.screenshot({ path: '/tmp/gate-desk-wrong.png' });
      for (let i = 0; i < 4; i++) { await p.keyboard.type('9999'); await p.keyboard.press('Enter'); await p.waitForTimeout(550); }
      assert(/Try again in/.test(await p.textContent('#vbg-msg')) && await p.isDisabled('#vbg-in'), 'five wrong tries pause sign-in');
      await p.screenshot({ path: '/tmp/gate-desk-lockout.png' });
      await p.evaluate(() => { localStorage.removeItem('vbGateFails'); });
      await p.waitForTimeout(1200);
      assert(!(await p.isDisabled('#vbg-in')), 'field is enabled again after the pause');
      await p.keyboard.type(code()); await p.click('#vbg-go'); await p.waitForTimeout(800);
      assert(!(await p.evaluate(() => document.documentElement.classList.contains('vb-locked'))) && !(await p.$('#vb-gate')), 'correct passcode + Unlock opens the app');
    }
    assert(!errs.length, scheme + ': no page errors ' + errs.join('; '));
    await p.close();
  }
  const ctx = await b.newContext({ ...devices['iPhone 13'] });
  const m = await ctx.newPage(); await m.goto(URL); await m.waitForSelector('.vbg-pad-mode');
  await m.screenshot({ path: '/tmp/gate-phone.png' });
  for (const d of code()) await m.tap(`[data-k="${d}"]`);
  await m.waitForTimeout(600);
  assert(!(await m.evaluate(() => document.documentElement.classList.contains('vb-locked'))), 'phone keypad still unlocks');
  const n = await b.newPage({ viewport: { width: 600, height: 800 } }); await n.goto(URL); await n.waitForSelector('.vbg-desk'); await n.screenshot({ path: '/tmp/gate-narrow.png' });
  const off = await b.newPage(); await off.goto(BASE); await off.waitForTimeout(800);
  assert(!(await off.$('#vb-gate')) && !(await off.evaluate(() => document.documentElement.classList.contains('vb-locked'))), 'lock screen is off without ?lock=1');
  await b.close();
})();
