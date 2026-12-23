/* VaultBook — Company > Claude, driven in Chromium together with the real MCP server (developer test).
 * Run: node app/tests/dev/claude_ui.js "$PWD/app/index.html" [screenshot folder]   (needs the Node "playwright" package)
 * The browser's folder picker is replaced by a folder in the browser's private file system, which the test mirrors to a
 * real folder where the add-on's server runs. Prints one line per check and "N passed, M failed"; exit code 1 on failure.
 */
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const APP = process.argv[2], SHOTS = process.argv[3];
if (!APP) { console.error('usage: node claude_ui.js /abs/path/app/index.html [screenshot folder]'); process.exit(2); }
const ROOT = path.dirname(APP);
let pass = 0, fail = 0;
const ok = (cond, name, info) => { if (cond) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + (info ? ' — ' + info : '')); } };

function server(folder, env) {
  const p = spawn(process.execPath, [path.join(ROOT, 'tools/claude-mcp/server/index.js')], { env: Object.assign({}, process.env, { VAULTBOOK_FOLDER: folder }, env), stdio: ['pipe', 'pipe', 'inherit'] });
  let id = 0, buf = ''; const wait = {};
  p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (wait[m.id]) wait[m.id](m.result); } });
  return { call: (name, args) => new Promise((r) => { wait[++id] = (x) => r({ text: x.content[0].text, error: x.isError }); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args || {} } }) + '\n'); }), stop: () => p.stdin.end() };
}

(async () => {
  const web = http.createServer((q, s) => {
    const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) { s.writeHead(404); return s.end(); }
    s.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(f)] || 'application/octet-stream' }); s.end(fs.readFileSync(f));
  }).listen(0);
  await new Promise((r) => web.once('listening', r));
  const disk = fs.mkdtempSync(path.join(os.tmpdir(), 'cld-ui-'));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 }, deviceScaleFactor: SHOTS ? 2 : 1, serviceWorkers: 'block', acceptDownloads: true });
  await ctx.addInitScript(() => {
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('VaultBook Claude', { create: true });
    window.__denied = false;
    const q = FileSystemHandle.prototype.queryPermission;
    FileSystemHandle.prototype.queryPermission = function (o) { return window.__denied || localStorage.__denied ? Promise.resolve('prompt') : q ? q.call(this, o) : Promise.resolve('granted'); };
    FileSystemHandle.prototype.requestPermission = async function () { delete localStorage.__denied; return 'granted'; };
  });
  const pg = await ctx.newPage(); pg.setDefaultTimeout(8000);
  const errs = []; pg.on('pageerror', (e) => errs.push(String(e))); pg.on('console', (m) => { if (m.type() === 'error' && !/LedgerError|ClaudeChangeError/.test(m.text())) errs.push(m.text()); });
  const shot = async (n, full) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await pg.waitForTimeout(300); await pg.screenshot({ path: path.join(SHOTS, n + '.png'), fullPage: !!full }); } };
  const t = (id) => pg.locator(`[data-testid=${id}]`);
  /* browser folder <-> disk; each side only takes over the directories the other one writes */
  const out = async () => {
    const files = await pg.evaluate(async () => { const r = await (await navigator.storage.getDirectory()).getDirectoryHandle('VaultBook Claude'), o = {}; for (const d of ['books', 'results']) { let h; try { h = await r.getDirectoryHandle(d); } catch (e) { continue; } for await (const [n, f] of h.entries()) if (n.endsWith('.json')) o[d + '/' + n] = await (await f.getFile()).text(); } return o; });
    ['books', 'results'].forEach((d) => fs.rmSync(path.join(disk, d), { recursive: true, force: true }));
    Object.keys(files).forEach((f) => { fs.mkdirSync(path.join(disk, path.dirname(f)), { recursive: true }); fs.writeFileSync(path.join(disk, f), files[f]); });
    return files;
  };
  const back = async () => {
    const files = { 'addon.json': fs.readFileSync(path.join(disk, 'addon.json'), 'utf8') }, dir = path.join(disk, 'proposals');
    if (fs.existsSync(dir)) fs.readdirSync(dir).forEach((f) => { files['proposals/' + f] = fs.readFileSync(path.join(dir, f), 'utf8'); });
    await pg.evaluate(async (fl) => { const r = await (await navigator.storage.getDirectory()).getDirectoryHandle('VaultBook Claude', { create: true }); for (const k of Object.keys(fl)) { const p = k.split('/'), d = p[1] ? await r.getDirectoryHandle(p[0], { create: true }) : r, w = await (await d.getFileHandle(p[p.length - 1], { create: true })).createWritable(); await w.write(fl[k]); await w.close(); } await OB.ui.claude.refresh(); await OB.ui.claude.refresh(); }, files);
  };

  await pg.goto(`http://127.0.0.1:${web.address().port}/index.html`); await pg.waitForSelector('#newco');
  await pg.evaluate(async () => { const b = await OB.db.createCompany(OB.demo.companyOptions()); await OB.demo.populate(b, { today: '2026-12-11' }); await OB.ui.openCompany(b.company.id); });
  await pg.waitForFunction(() => OB.ui.book);
  const total = () => pg.evaluate(() => OB.ui.book.transactions.length), id = await pg.evaluate(() => OB.ui.book.company.id);

  // 1. connect
  await pg.locator('.mb-top', { hasText: 'Company' }).click(); await pg.getByRole('menuitem', { name: 'Claude', exact: true }).click();
  await t('cld-pick').waitFor();
  ok(await t('cld-on').isDisabled(), 'sharing cannot be turned on before a folder is chosen');
  ok(await pg.evaluate(() => !localStorage['OfflineBooksUS.claude.v1']), 'nothing is shared until the user turns it on');
  const [dl] = await Promise.all([pg.waitForEvent('download'), t('cld-addon').click()]);
  ok(dl.suggestedFilename() === 'VaultBook-Claude.mcpb' && fs.readFileSync(await dl.path()).equals(fs.readFileSync(path.join(ROOT, 'tools/VaultBook-Claude.mcpb'))), 'the add-on downloads from the page');
  await shot('1-connect');
  if (process.env.AXE_JS) { await pg.addScriptTag({ content: fs.readFileSync(process.env.AXE_JS, 'utf8') }); }
  await t('cld-pick').click(); await pg.waitForFunction(() => !document.querySelector('[data-testid=cld-on]').disabled);
  await t('cld-on').check(); await pg.waitForFunction(() => /Last copy: (?!not yet)/.test(document.querySelector('#cld-page').textContent));
  const files = await out(), copy = JSON.parse(files['books/' + id + '.json']);
  ok(copy.data.transactions.length === await total(), 'the shared copy holds every transaction');
  ok(!/"data":"data:|closingPasswordHash/.test(files['books/' + id + '.json']) && copy.data.contacts.every((c) => c.kind === 'employee' || !c.taxId || /^on file/.test(c.taxId)), 'attachments, password hashes and full tax IDs stay out');

  // 2. Claude reads
  const mcp = server(disk);
  const pnl = (await mcp.call('run_report', { report: 'Profit & Loss Statement', from: '2026-01-01', to: '2026-11-30' })).text;
  const mine = await pg.evaluate(() => OB.util.fmt(OB.reports.pnl(OB.ui.book, { from: '2026-01-01', to: '2026-11-30' }).netIncome[0]));
  ok(pnl.includes('Net Income | ' + mine), 'Claude’s profit and loss equals VaultBook’s', mine);
  await back(); await pg.waitForTimeout(200);
  ok(/Connected to Claude/.test(await t('cld-setup').innerText()), 'the page says it is connected');

  // 3. Claude proposes, the user approves part of it
  const inv = (await mcp.call('search_transactions', { type: 'check', limit: 1 })).text.match(/txn_\w+/)[0], bl = (await mcp.call('bank_feed', { text: 'HARDWARE DEPOT' })).text.match(/bl_\w+/)[0];
  const before = await total();
  const r = await mcp.call('propose_changes', { summary: 'Book the drone rental and clear the bank feed', changes: [
    { action: 'create_contact', kind: 'vendor', name: 'Sky Rentals LLC', terms_days: 15 },
    { action: 'create_transaction', ref: 'b', type: 'bill', date: '2026-12-08', name: 'Sky Rentals LLC', memo: 'Roof survey drone', lines: [{ account: 'Contractors', amount: 480.25 }], why: 'From the receipt you gave me.' },
    { action: 'create_transaction', type: 'billPayment', date: '2026-12-09', name: 'Sky Rentals LLC', account: 'Checking', amount: 480.25, apply_to: [{ transaction: 'ref:b' }] },
    { action: 'categorize_bank_line', bank_line: bl, account: 'Repairs & Maintenance', why: 'Hardware store.' },
    { action: 'edit_transaction', transaction: inv, set: { memo: 'Checked with Claude' } }] });
  ok(!r.error, 'Claude can propose five changes', r.text);
  await pg.evaluate(() => { location.hash = '#/dashboard'; }); await pg.waitForTimeout(300); await back(); await pg.waitForTimeout(200);
  ok(await total() === before, 'nothing is posted by a proposal');
  ok(await t('topbar-claude').innerText() === '5 to approve', 'the top bar says five changes wait', await t('topbar-claude').innerText());
  await t('topbar-claude').click(); await t('cld-prop').waitFor(); await pg.waitForTimeout(300);
  await shot('2-review', true);
  if (process.env.AXE_JS) { const v = await pg.evaluate(() => axe.run('#cld-page').then((r) => r.violations.map((x) => x.id + ': ' + x.nodes[0].html.slice(0, 120)))); ok(!v.length, 'no accessibility violations (axe)', v.join(' | ')); }
  ok(/6150 Contractors[\s\S]*480\.25/.test(await t('cld-prop').innerText()), 'the journal lines are shown before approval');
  const box = pg.locator('.cld-prop input[data-i="4"]'); await box.uncheck();
  ok(/\(4\)/.test(await t('cld-approve').innerText()), 'unticking a change leaves it out');
  await pg.evaluate(() => OB.ui.claude.refresh()); await pg.waitForTimeout(200);
  ok(!await box.isChecked(), 'the tick stays off while the page refreshes');
  await t('cld-approve').click(); await pg.waitForFunction(() => /Reject \(0\)/.test((document.querySelector('[data-testid=cld-reject]') || {}).textContent));
  ok(await total() === before + 3, 'approving posts the bill, its payment and the bank line');
  ok(await pg.evaluate(() => { const b = OB.ui.book, v = b.contacts.find((c) => c.name === 'Sky Rentals LLC'); return b.contactBalance(v.id) === 0 && b.checkIntegrity().issues.length === 0 && b.verifyAudit().problems.length === 0; }), 'the bill is paid, the books balance and the audit trail is intact');
  await shot('3-partly', true);
  ok(!await pg.locator('.cld-prop input[data-i="4"]').isChecked(), 'the change that was left out stays unticked');
  await pg.locator('.cld-prop input[data-i="4"]').check(); await t('cld-reject').click(); await t('cld-none').waitFor();
  ok(await total() === before + 3 && await pg.evaluate((i) => OB.ui.book.txById[i].memo !== 'Checked with Claude', inv), 'a rejected change is not posted');
  await pg.waitForTimeout(4500); await pg.evaluate(() => OB.ui.claude.refresh());
  await out();
  const st = (await mcp.call('list_proposals')).text;
  ok(/4 posted, 1 rejected/.test(st), 'Claude sees what was decided', st);
  ok(/Sky Rentals/.test((await mcp.call('list_names', { text: 'Sky' })).text), 'the shared copy follows the books by itself');

  // 4. a proposal that no longer fits
  await mcp.call('propose_changes', { summary: 'Void a check <img src=x onerror=window.__xss=1>', changes: [{ action: 'void_transaction', transaction: inv, reason: 'Duplicate' }] });
  await pg.evaluate((i) => { const b = OB.ui.book, d = b.toDraft ? b.toDraft(b.txById[i]) : OB.util.clone(b.txById[i]); d.memo = 'Edited by me'; return b.saveTransaction(d); }, inv);
  await back(); await pg.waitForTimeout(300);
  ok(await pg.evaluate(() => !window.__xss && !document.querySelector('.cld-prop img')), 'text from Claude is shown as text');
  ok(/Cannot be posted: .*(changed|edited)/i.test(await t('cld-prop').innerText()), 'an entry edited since is not overwritten', (await t('cld-prop').innerText()).slice(0, 300));
  await t('cld-reject').click(); await t('cld-none').waitFor();

  // 5. permission lost, then a password, then stop
  await pg.evaluate(() => { localStorage.__denied = '1'; return OB.ui.claude.refresh(); });
  ok(await t('topbar-claude').innerText() === 'Reconnect Claude', 'the top bar asks to reconnect when the browser drops access');
  await t('cld-allow').click(); await pg.waitForFunction(() => document.querySelector('#cld-chip').hidden);
  await pg.evaluate(async () => { await OB.db.protect(OB.ui.book, 'correct horse battery'); await OB.ui.claude.refresh(); await OB.ui.claude.update(); });
  const enc = await out();
  ok(!/Sky Rentals/.test(enc['books/' + id + '.json']) && JSON.parse(enc['books/' + id + '.json']).encrypted, 'the copy of a protected company is encrypted');
  ok(/password protected/.test((await mcp.call('company_overview')).text), 'without the password Claude cannot read it');
  mcp.stop();
  const mcp2 = server(disk, { VAULTBOOK_PASSWORD: 'correct horse battery' });
  const p2 = await mcp2.call('propose_changes', { summary: 'Protected', changes: [{ action: 'create_class', name: 'Drones' }] });
  ok(!p2.error && !fs.readdirSync(path.join(disk, 'proposals')).some((f) => /Drones/.test(fs.readFileSync(path.join(disk, 'proposals', f), 'utf8'))), 'with the password it can, and the proposal is encrypted too', p2.text);
  await back(); await t('cld-approve').click(); await t('cld-none').waitFor();
  ok(await pg.evaluate(() => OB.ui.book.classes.some((c) => c.name === 'Drones')), 'an encrypted proposal can be approved');
  await t('cld-setup').locator('summary').click(); await t('cld-on').uncheck(); await pg.getByRole('button', { name: 'Stop sharing' }).click();
  await pg.waitForFunction(() => /Connect Claude/.test(document.querySelector('[data-testid=cld-setup]').textContent)); await pg.waitForTimeout(300);
  ok(Object.keys(await out()).length === 0, 'turning sharing off deletes the copy and the results');
  mcp2.stop();

  // 6. phone width and a browser without folder access
  await pg.setViewportSize({ width: 390, height: 800 }); await pg.waitForTimeout(200);
  ok(await pg.evaluate(() => { const m = document.getElementById('cld-page'); return m.scrollWidth <= m.clientWidth + 1; }), 'the page fits a phone width');
  await pg.evaluate(() => { window.showDirectoryPicker = undefined; OB.ui.render(); }); await pg.waitForTimeout(200);
  ok(/needs Chrome or Edge/.test(await pg.locator('#cld-page').innerText()), 'other browsers get a plain explanation');
  ok(errs.length === 0, 'no console errors', errs.slice(0, 3).join(' | '));
  await browser.close(); web.close(); fs.rmSync(disk, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
