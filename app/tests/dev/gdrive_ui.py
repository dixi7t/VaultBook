"""
VaultBook Google Drive backup — browser test (developer-only, not needed to run the app).
Serves the app over http://127.0.0.1 (Google sign-in refuses file://), replaces Google's sign-in library and the
Drive REST API with in-memory fakes, then checks: setup text, client ID entry, connect with a new passphrase,
encrypted upload, unchanged-skip, a second version, expired sign-in -> Reconnect chip, a restore into a brand-new
browser profile with the passphrase, the switch to Google sign-in only, and restoring with no passphrase at all.
Requires: Python 3 + Playwright (Chromium).
Usage: python3 app/tests/dev/gdrive_ui.py [/path/to/app/index.html]
"""
import asyncio, functools, http.server, json, os, re, sys, tempfile, threading
from urllib.parse import urlparse, parse_qs
from playwright.async_api import async_playwright

APP = sys.argv[1] if len(sys.argv) > 1 else os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'index.html'))
ROOT = os.path.dirname(APP)
results = []
SHOTS = os.environ.get('SHOTS')   # folder for screenshots, optional


def check(cond, name, detail=''):
    results.append((bool(cond), name))
    print(('  ok   ' if cond else '  FAIL ') + name + (('  [' + str(detail)[:300] + ']') if detail and not cond else ''))


def serve():
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    h.log_message = lambda *a: None
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


FAKE_GIS = """
window.google = { accounts: { oauth2: {
  initTokenClient: function (cfg) { window.__gisInits = (window.__gisInits || 0) + 1; return { requestAccessToken: function (o) {
    window.__gisRequests = (window.__gisRequests || 0) + 1;
    setTimeout(function () { cfg.callback({ access_token: 'tok' + window.__gisRequests, expires_in: 3599, scope: cfg.scope }); }, 30); } }; },
  hasGrantedAllScopes: function () { return true; },
  revoke: function (t, cb) { if (cb) cb(); }
} } };
"""


class FakeDrive:
    def __init__(self):
        self.files, self.n, self.sessions, self.bodies = {}, 0, {}, []
        self.email = 'owner@example.com'

    def make(self, meta, content):
        self.n += 1
        fid = 'f%d' % self.n
        self.files[fid] = dict(id=fid, name=meta['name'], appProperties=meta.get('appProperties', {}), description=meta.get('description', ''),
                               createdTime='2026-12-11T10:%02d:00.000Z' % self.n, size=str(len(content)), content=content)
        f = self.files[fid]
        return {k: f[k] for k in ('id', 'name', 'size', 'createdTime', 'appProperties')}

    def match(self, f, q):
        m = re.search(r"name = '([^']+)'", q)
        if m and f['name'] != m.group(1):
            return False
        for k, v in re.findall(r"appProperties has \{ key='(\w+)' and value='([^']*)' \}", q):
            if f['appProperties'].get(k) != v:
                return False
        return True

    async def handle(self, route):
        req = route.request
        u = urlparse(req.url)
        qs = parse_qs(u.query)
        if not (req.headers.get('authorization') or '').startswith('Bearer tok'):
            return await route.fulfill(status=401, body='{"error":{"message":"no token"}}', content_type='application/json')
        if req.method == 'OPTIONS':
            return await route.fulfill(status=204)
        js = lambda o, s=200, h=None: route.fulfill(status=s, body=json.dumps(o), content_type='application/json', headers=h)
        if u.path == '/drive/v3/about':
            return await js({'user': {'emailAddress': self.email, 'displayName': 'Owner'}})
        if u.path == '/drive/v3/files' and req.method == 'GET':
            q = qs.get('q', [''])[0]
            return await js({'files': [{k: f[k] for k in ('id', 'name', 'size', 'createdTime', 'appProperties', 'description')} for f in self.files.values() if self.match(f, q)]})
        m = re.match(r'^/drive/v3/files/([^/]+)$', u.path)
        if m and req.method == 'DELETE':
            self.files.pop(m.group(1), None)
            return await route.fulfill(status=204)
        if m:
            f = self.files.get(m.group(1))
            return await route.fulfill(status=200 if f else 404, body=f['content'] if f else '{}')
        if u.path == '/upload/drive/v3/files' and qs.get('uploadType') == ['multipart']:
            body = req.post_data
            b = re.search(r'boundary=(\S+)', req.headers['content-type']).group(1)
            parts = body.split('--' + b)
            meta = json.loads(parts[1].split('\r\n\r\n', 1)[1])
            content = parts[2].split('\r\n\r\n', 1)[1]
            content = content[:-2] if content.endswith('\r\n') else content
            self.bodies.append(body)
            return await js(self.make(meta, content))
        return await js({'error': {'message': 'unexpected ' + req.method + ' ' + req.url}}, 400)


async def main():
    srv = serve()
    base = 'http://127.0.0.1:%d/index.html' % srv.server_address[1]
    drive = FakeDrive()
    async with async_playwright() as p:
        br = await p.chromium.launch(executable_path=os.environ.get('PW_CHROMIUM') or None)

        async def context():
            ctx = await br.new_context(viewport={'width': 1440, 'height': 900}, service_workers='block')
            await ctx.add_init_script("sessionStorage.setItem('vbGateOpen', '1')")   # past the hosted-site passcode screen (gate.js)
            await ctx.route('https://accounts.google.com/gsi/client', lambda r: r.fulfill(status=200, body=FAKE_GIS, content_type='application/javascript'))
            await ctx.route('https://www.googleapis.com/**', drive.handle)
            pg = await ctx.new_page()
            pg.set_default_timeout(15000)
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            return ctx, pg, errs

        ctx, pg, errors = await context()
        ev = pg.evaluate
        await pg.goto(base)
        await pg.wait_for_selector('#newco')
        lives = await pg.inner_text('[data-testid=data-lives]')
        check('Google Drive' in lives and 'passphrase' in lives and 'Sign in with Google' in lives, '"Where your data lives" explains Google Drive backup', lives)
        check(await pg.is_visible('[data-testid=restore-gdrive]'), 'Company list offers Sign in with Google')
        check(not await ev("[...document.scripts].some(s => /accounts.google.com/.test(s.src))"), 'Google sign-in is not loaded until the user asks')

        await pg.fill('#newco input[name=name]', 'Drive Test Co'); await pg.check('#newco input[name=sample]'); await pg.click('#newco button[type=submit]')
        await pg.wait_for_function("OB.ui.book && location.hash.length > 2", timeout=15000)
        txns = await ev('OB.ui.book.transactions.length')
        co_id = await ev('OB.ui.book.company.id')
        check(await ev("document.getElementById('gd-chip') === null || document.getElementById('gd-chip').hidden"), 'No Drive chip before Drive backup is set up')

        await ev("location.hash = '#/settings?tab=backup'")
        await pg.wait_for_selector('[data-testid=gdrive-card] h2')
        card = await pg.inner_text('[data-testid=gdrive-card]')
        check('client ID' in card, 'Without a client ID the card says what is needed', card)
        await pg.fill('#gd-cid', '1234567890-test.apps.googleusercontent.com'); await pg.click('#gd-cid-save')
        await pg.wait_for_selector('#gd-connect')
        check(await ev("JSON.parse(localStorage.getItem('OfflineBooksUS.gdrive.v1')).clientId") == '1234567890-test.apps.googleusercontent.com', 'Client ID saved on this browser')

        await pg.click('.gd-adv:has(#gd-connect-pass) summary'); await pg.click('#gd-connect-pass')   # the optional passphrase
        await pg.wait_for_selector('#gd-p1')
        await pg.fill('#gd-p1', 'blue river 42 lantern'); await pg.fill('#gd-p2', 'blue river 42 lanterm')
        await pg.click('.modal .btn.primary')
        check('different' in await pg.inner_text('#gd-msg'), 'Mismatched passphrases are refused')
        await pg.fill('#gd-p2', 'blue river 42 lantern'); await pg.click('.modal .btn.primary')
        check('Tick the box' in await pg.inner_text('#gd-msg'), 'The "written it down" box is required')
        await pg.check('#gd-ok'); await pg.click('.modal .btn.primary')
        await pg.wait_for_function("document.querySelector('[data-testid=gd-status]') && /Last Drive backup/.test(document.querySelector('[data-testid=gd-status]').textContent)", timeout=20000)
        backups = [f for f in drive.files.values() if f['appProperties'].get('vb') == 'backup']
        keys = [f for f in drive.files.values() if f['name'] == 'vaultbook-key.json']
        check(len(keys) == 1 and len(backups) == 1, 'Connect makes a key file and a first backup', (len(keys), len(backups)))
        check(all('Drive Test Co' not in b and 'blue river' not in b for b in drive.bodies), 'Nothing readable (company name, passphrase) is sent to Google')
        check('owner@example.com' in await pg.inner_text('[data-testid=gdrive-card]'), 'Card shows the connected Google account')
        chip = await pg.inner_text('#gd-chip')
        check(await pg.is_visible('#gd-chip') and 'Drive ✓' in chip, 'Topbar chip shows the last Drive backup', chip)

        await pg.click('#gd-now'); await pg.wait_for_timeout(1000)
        n = len([f for f in drive.files.values() if f['appProperties'].get('vb') == 'backup'])
        check(n == 2, 'Back up now always uploads a new version', n)
        await ev("OB.ui.book.saveContact({ kind: 'customer', name: 'Changed After Backup LLC' })")
        await ev("OB.ui.gdrive.backupNow()")
        backups = [f for f in drive.files.values() if f['appProperties'].get('vb') == 'backup']
        check(len(backups) == 3, 'A forced and a changed backup add versions', len(backups))
        r = await ev("OB.ui.gdrive.backupNow()")
        check(r == 'unchanged', 'An automatic backup is skipped when nothing changed', r)

        # sign-in expires: automatic backup pauses and the chip asks to reconnect
        await ev("""(() => { OB.gdrive.dropToken(); const s = OB.gdrive.companyState(OB.ui.book.company.id); s.lastCheckAt = s.lastAt = '2026-01-01T00:00:00.000Z'; OB.gdrive.saveState(); document.dispatchEvent(new Event('visibilitychange')); })()""")
        await pg.wait_for_function("document.getElementById('gd-chip').textContent.includes('Reconnect')", timeout=5000)
        check(True, 'Expired sign-in shows "Reconnect Drive" in the topbar')
        await pg.click('#gd-chip')
        await pg.wait_for_function("document.getElementById('gd-chip').textContent.includes('Drive ✓')", timeout=10000)
        check(True, 'Clicking the chip signs in again and resumes')
        # signing in with another account by mistake never redirects backups
        n = len(drive.files)
        drive.email = 'other@example.com'; await ev('OB.gdrive.dropToken()')
        msg = await ev("OB.ui.gdrive.reconnect().then(() => '', (e) => e.message)")
        check('other@example.com' in msg and len(drive.files) == n and not await ev('OB.gdrive.hasToken()'), 'Reconnecting with a different Google account is refused', msg)
        drive.email = 'owner@example.com'; await ev('OB.ui.gdrive.reconnect()')
        check(not errors, 'No page errors (first browser)', errors)
        old_ctx, old_pg, old_errors = ctx, pg, errors   # the old computer stays on

        # ---- a brand-new browser: only the Google account and the passphrase ----
        ctx, pg, errors = await context()
        ev = pg.evaluate
        await pg.goto(base)
        await pg.wait_for_selector('[data-testid=restore-gdrive]')
        await pg.click('[data-testid=restore-gdrive]')
        await pg.wait_for_selector('#gd-cid2')
        await pg.fill('#gd-cid2', '1234567890-test.apps.googleusercontent.com'); await pg.click('.modal .btn.primary')
        await pg.wait_for_selector('[data-testid=gd-locked]', timeout=10000)
        if SHOTS: await pg.wait_for_timeout(900); await pg.screenshot(path=SHOTS + '/locked.png')
        t = await pg.inner_text('.modal')
        check('1 company backed up' in t and 'Last backup' in t and 'Forgot it?' in t, 'Locked backups: the count, the time and the way out show without the passphrase', t)
        await pg.fill('#gd-pass', '1234567890-test.apps.googleusercontent.com'); await pg.press('#gd-pass', 'Enter')
        await pg.wait_for_selector('.modal .banner.danger', timeout=20000)
        check('client ID, not the passphrase' in await pg.inner_text('.modal .banner.danger'), 'Typing the client ID as the passphrase is explained')
        await pg.fill('#gd-pass', 'not my passphrase'); await pg.click('#gd-unlock')
        await pg.wait_for_selector('.modal .banner.danger:has-text("not correct")', timeout=20000)
        check(True, 'A wrong passphrase is refused')
        await pg.fill('#gd-pass', 'blue river 42 lantern'); await pg.click('#gd-unlock')
        await pg.wait_for_selector('.gd-list', timeout=20000)
        lst = await pg.inner_text('.gd-list')
        check('Drive Test Co' in lst and '3 versions' in lst, 'Restore list shows the company name and its versions', lst)
        await pg.click('[data-restore]')
        await pg.wait_for_selector('.modal button:text-is(\'Restore "Drive Test Co"\')', timeout=10000)
        check(await pg.is_visible('.modal button:has-text("Restore as a new company")'), 'Restoring as a separate company is still offered')
        await pg.click('.modal button:text-is(\'Restore "Drive Test Co"\')')
        await pg.wait_for_function("OB.ui.book && OB.ui.book.company.name === 'Drive Test Co'", timeout=15000)
        check(await ev('OB.ui.book.company.id') == co_id, 'Same company identity, so its Drive versions continue')
        n2 = await ev('OB.ui.book.transactions.length')
        has = await ev("OB.ui.book.contacts.some(c => c.name === 'Changed After Backup LLC')")
        check(n2 == txns and has, 'New browser restores every transaction and the latest change', (n2, txns, has))
        check(not errors, 'No page errors (new browser)', errors)
        await ctx.close()

        # ---- the old computer switches to Google sign-in only (passphrase never typed) ----
        pg, ev = old_pg, old_pg.evaluate
        before = set(drive.files)
        await ev("location.hash = '#/settings?tab=backup'")
        await pg.wait_for_selector('#gd-simple')
        if SHOTS: await pg.wait_for_timeout(900); await pg.locator('[data-testid=gdrive-card]').screenshot(path=SHOTS + '/settings.png')
        await pg.click('#gd-simple')
        t = await pg.inner_text('.modal')
        check('Google could too' in t and 'stay in Drive' in t, 'The switch says what changes', t)
        await pg.click('.modal .btn.primary')
        await pg.wait_for_function("OB.gdrive.state().mode === 'google' && !document.querySelector('#gd-simple')", timeout=20000)
        await pg.wait_for_function("/No passphrase needed/.test(document.querySelector('[data-testid=gdrive-card]').textContent)")
        check(before <= set(drive.files), 'No old backup is deleted')
        # a second company, backed up the simple way
        await ev("OB.db.createCompany({ name: 'Second Shop LLC' }).then((b) => OB.sample.populate(b).then(() => OB.ui.openCompany(b.company.id)))")
        await pg.wait_for_function("OB.ui.book && OB.ui.book.company.name === 'Second Shop LLC'")
        await ev("OB.ui.gdrive.backupNow({ force: true })")
        link = await ev('OB.ui.gdrive.setupLink()')
        check(not old_errors, 'No page errors (old computer)', old_errors)
        await old_ctx.close()

        # ---- another new computer: setup link, Google sign-in, nothing else ----
        ctx, pg, errors = await context()
        ev = pg.evaluate
        await pg.goto(link)
        await pg.wait_for_selector('[data-testid=restore-gdrive]')
        check('gdid' not in pg.url and await ev('OB.gdrive.clientId()') == '1234567890-test.apps.googleusercontent.com', 'The setup link fills in the client ID and cleans the address', pg.url)
        if SHOTS: await pg.wait_for_timeout(900); await pg.screenshot(path=SHOTS + '/start.png')
        await pg.click('[data-testid=restore-gdrive]')
        await pg.wait_for_selector('.gd-list', timeout=10000)
        t = await pg.inner_text('.modal')
        check('2 companies backed up' in t and 'Drive Test Co' in t and 'Second Shop LLC' in t and 'owner@example.com' in t, 'Signing in alone lists every company', t)
        if SHOTS: await pg.wait_for_timeout(900); await pg.screenshot(path=SHOTS + '/restore.png'); await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.wait_for_timeout(300); await pg.screenshot(path=SHOTS + '/phone.png'); await pg.set_viewport_size({'width': 1440, 'height': 900})
        await pg.click('.modal button:has-text("Restore all 2")')
        await pg.wait_for_selector('.modal:has-text("Restore finished")', timeout=20000)
        names = await ev("OB.db.listCompanies().then((l) => l.map((c) => c.name).sort().join())")
        check(names == 'Drive Test Co,Second Shop LLC', 'Restore all brings both companies back', names)
        await pg.click('.modal .btn.primary')
        await ev("OB.ui.openCompany('%s')" % co_id)
        await pg.wait_for_function("OB.ui.book && OB.ui.book.company.name === 'Drive Test Co'")
        check(await ev('OB.ui.book.transactions.length') == txns and await ev("OB.ui.book.contacts.some(c => c.name === 'Changed After Backup LLC')"), 'Every transaction and the latest change are there')
        check(await ev('OB.gdrive.state().enabled && !!OB.gdrive.state().keyId'), 'The new computer keeps backing up')
        # another account from the restore screen: its (empty) state is explained, and backups stay on the first account
        await ev("location.hash = '#/settings?tab=backup'"); await pg.wait_for_selector('#gd-versions'); await pg.click('#gd-versions')
        await pg.wait_for_selector('.gd-list')
        check('On this computer' in await pg.inner_text('.gd-list'), 'Companies already here are marked')
        await ev('OB.ui.gdrive.backupNow()')
        real, drive.files, drive.email = drive.files, {}, 'other@example.com'
        await pg.click('.modal button:has-text("Use another Google account")')
        await pg.wait_for_selector('.modal:has-text("No backups in this Google account")')
        check('other@example.com' in await pg.inner_text('.modal'), 'An account without backups says which account it is')
        await pg.click('.modal button:has-text("Close")')
        await pg.wait_for_function('!OB.gdrive.hasToken()')
        check(await ev('OB.gdrive.state().email') == 'owner@example.com' and not drive.files, 'Looking at another account does not move the backups there')
        check(not errors, 'No page errors (third browser)', errors)
        await ctx.close()

        # ---- the cloud button at the top right ----
        drive.files, drive.email = {}, 'owner@example.com'
        ctx, pg, errors = await context(); ev = pg.evaluate
        await pg.goto(link); await pg.wait_for_selector('#newco')
        check(not await pg.is_visible('#gd-sync'), 'No sync button before a company is open')
        await pg.fill('#newco input[name=name]', 'Sync Co'); await pg.click('#newco button[type=submit]')
        await pg.wait_for_selector('#gd-sync')
        await pg.click('#gd-sync'); await pg.click('.modal button:has-text("Sign in with Google")')
        await pg.wait_for_function("document.querySelector('#gd-sync').dataset.state === 'ok'", timeout=15000)
        mine = [f for f in drive.files.values() if f['appProperties'].get('vb') == 'backup']
        check(len(mine) == 1, 'First click offers Google sign-in, then backs up', len(mine))
        await ev("OB.ui.book.saveContact({ kind: 'customer', name: 'Typed Here LLC' })")
        await pg.click('#gd-sync'); await pg.wait_for_selector('#toasts :text("Synced")')
        check(len([f for f in drive.files.values() if f['appProperties'].get('vb') == 'backup']) == 2, 'One click backs up the latest changes')
        await pg.click('#gd-sync'); await pg.wait_for_selector('#toasts :text("Already up to date")')
        check(True, 'Nothing new: says it is up to date')
        await ev('OB.gdrive.dropToken()'); await pg.click('#gd-sync'); await pg.wait_for_function('OB.gdrive.hasToken()')
        check(True, 'After Google signs out, the same click signs in again')
        await pg.wait_for_function("!document.querySelector('#gd-sync').getAttribute('aria-busy')")
        if SHOTS: await pg.wait_for_timeout(4000); await pg.screenshot(path=SHOTS + '/sync.png'); await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.wait_for_timeout(400); await pg.screenshot(path=SHOTS + '/sync-phone.png'); await pg.set_viewport_size({'width': 1440, 'height': 900})
        # a second computer adds a customer and syncs
        ctx2, pg2, errors2 = await context()
        await pg2.goto(link); await pg2.click('[data-testid=restore-gdrive]'); await pg2.click('[data-restore]')
        await pg2.click('.modal button:text-is(\'Restore "Sync Co"\')')
        await pg2.wait_for_function("OB.ui.book && OB.ui.book.company.name === 'Sync Co'")
        await pg2.evaluate("OB.ui.book.saveContact({ kind: 'customer', name: 'From Laptop LLC' })")
        await pg2.click('#gd-sync'); await pg2.wait_for_selector('#toasts :text("Synced")')
        check(not await pg2.query_selector('.modal') and not errors2, 'A company just restored syncs without a question', errors2)
        await ctx2.close()
        # back on the first computer: asks, keeps, asks no more; then the other way round
        await pg.click('#gd-sync'); await pg.wait_for_selector('.modal:has-text("another computer")')
        if SHOTS: await pg.wait_for_timeout(900); await pg.screenshot(path=SHOTS + '/sync-ask.png')
        n = len(drive.files)
        await pg.click('.modal button:has-text("Cancel")')
        check(len(drive.files) == n and not await ev("OB.ui.book.contacts.some(c => c.name === 'From Laptop LLC')"), 'Cancel changes nothing')
        await pg.wait_for_function("!document.querySelector('#gd-sync').getAttribute('aria-busy')")
        await pg.click('#gd-sync'); await pg.click('.modal button:has-text("Get the other copy")')
        await pg.click('.modal button:has-text("Replace \\"Sync Co")'); await pg.click('.modal .btn.danger:text-is("Replace")')
        await pg.wait_for_function("OB.ui.book && OB.ui.book.contacts.some(c => c.name === 'From Laptop LLC')", timeout=15000)
        check(await ev("OB.ui.book.contacts.some(c => c.name === 'Typed Here LLC')"), 'Getting the other copy brings its changes here')
        await pg.wait_for_function("!document.querySelector('.modal') && !document.querySelector('#gd-sync').getAttribute('aria-busy')")
        await pg.click('#gd-sync'); await pg.wait_for_selector('#toasts :text("Synced. Your")')
        check(not await pg.query_selector('.modal'), 'It does not ask again about the same copy')
        check(not errors, 'No page errors (sync)', errors)
        await ctx.close()

        # ---- deleting backups from the start window; the code is the time on this computer ----
        names = lambda: sorted(f['name'] for f in drive.files.values() if f['appProperties'].get('vb') == 'backup')
        CODE = "(() => { const d = new Date(); return d.getHours() + ('0' + d.getMinutes()).slice(-2); })()"
        ctx, pg, errors = await context(); ev = pg.evaluate
        await pg.goto(link); await pg.click('[data-testid=restore-gdrive]')
        start = names()
        await pg.click('.modal button:has-text("Delete backups")')
        await pg.click('.modal button:has-text("Continue")')
        check('Tick at least one' in await pg.inner_text('#gd-del-msg'), 'Nothing is ticked to start with')
        await pg.click('[data-old]')
        if SHOTS: await pg.wait_for_timeout(900); await pg.screenshot(path=SHOTS + '/delete.png')
        await pg.click('.modal button:has-text("Continue")'); await pg.wait_for_selector('#gd-code')
        t = await pg.inner_text('.modal')
        check('Sync Co' in t and '1 will be left' in t and "can't be undone" in t, 'The question names the company, the versions and what is left', t)
        wrong = await ev("(() => { const d = new Date(Date.now() + 5 * 3600e3 + 600e3); return d.getHours() + ('0' + d.getMinutes()).slice(-2); })()")
        await pg.fill('#gd-code', wrong); await pg.click('.modal .btn.danger')
        check("isn't the time" in await pg.inner_text('#gd-code-msg') and names() == start, 'A wrong time deletes nothing')
        await pg.fill('#gd-code', await ev(CODE)); await pg.click('.modal .btn.danger')
        await pg.wait_for_selector('.gd-list:has-text("1 version")')
        check(len(names()) == 1 and names()[0] == start[-1], 'Old versions are deleted, the newest stays', names())
        await pg.click('.modal button:has-text("Delete backups")'); await pg.click('[data-all]')
        await pg.click('.modal button:has-text("Continue")'); await pg.wait_for_selector('#gd-code')
        check('No backup of this company will be left' in await pg.inner_text('.modal'), 'Deleting every backup of a company is called out')
        if SHOTS: await pg.wait_for_timeout(900); await pg.screenshot(path=SHOTS + '/delete-confirm.png')
        await pg.fill('#gd-code', await ev(CODE)); await pg.click('.modal .btn.danger')
        await pg.wait_for_selector('.modal:has-text("No backups in this Google account")')
        check(names() == [] and any(f['name'] == 'vaultbook-key-google.json' for f in drive.files.values()), 'A whole company can be deleted; the account key stays')
        check(not errors, 'No page errors (delete)', errors)
        await ctx.close()

        # ---- first-time user, and a forgotten passphrase with no old computer ----
        for forgot in (False, True):
            drive.files = {k: f for k, f in real.items() if f['name'] == 'vaultbook-key.json' or not f['appProperties'].get('keyId', '').startswith('g')} if forgot else {}
            drive.files = {k: f for k, f in drive.files.items() if f['name'] != 'vaultbook-key-google.json'}
            kept = set(drive.files)
            ctx, pg, errors = await context()
            ev = pg.evaluate
            await pg.goto(link); await pg.wait_for_selector('#newco')
            await pg.fill('#newco input[name=name]', 'Fresh Co'); await pg.click('#newco button[type=submit]')
            await pg.wait_for_function("OB.ui.book && location.hash.length > 2", timeout=15000)
            await ev("location.hash = '#/settings?tab=backup'"); await pg.wait_for_selector('#gd-connect')
            await pg.click('#gd-connect')
            if forgot:
                await pg.click('.modal button:has-text("start fresh")')
            await pg.wait_for_function("/Last Drive backup/.test((document.querySelector('[data-testid=gd-status]') || {}).textContent)", timeout=20000)
            check(await ev('OB.gdrive.state().mode') == 'google' and kept <= set(drive.files), ('Forgotten passphrase: starting fresh keeps the old backups' if forgot else 'First use: one sign-in turns backup on, no passphrase'))
            check(not errors, 'No page errors (fresh %s)' % forgot, errors)
            await ctx.close()
        await br.close()
    srv.shutdown()
    bad = [n for ok, n in results if not ok]
    print('\n%d passed, %d failed' % (len(results) - len(bad), len(bad)))
    sys.exit(1 if bad else 0)


asyncio.run(main())
