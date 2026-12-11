"""
VaultBook Google Drive backup — browser test (developer-only, not needed to run the app).
Serves the app over http://127.0.0.1 (Google sign-in refuses file://), replaces Google's sign-in library and the
Drive REST API with in-memory fakes, then checks: setup text, client ID entry, connect with a new passphrase,
encrypted upload, unchanged-skip, a second version, expired sign-in -> Reconnect chip, and a restore into a
brand-new browser profile with only the Google account and the passphrase.
Requires: Python 3 + Playwright (Chromium).
Usage: python3 app/tests/dev/gdrive_ui.py [/path/to/app/index.html]
"""
import asyncio, functools, http.server, json, os, re, sys, tempfile, threading
from urllib.parse import urlparse, parse_qs
from playwright.async_api import async_playwright

APP = sys.argv[1] if len(sys.argv) > 1 else os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'index.html'))
ROOT = os.path.dirname(APP)
results = []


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
            return await js({'user': {'emailAddress': 'owner@example.com', 'displayName': 'Owner'}})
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
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            return ctx, pg, errs

        ctx, pg, errors = await context()
        ev = pg.evaluate
        await pg.goto(base)
        await pg.wait_for_selector('#newco')
        lives = await pg.inner_text('[data-testid=data-lives]')
        check('Google Drive' in lives and 'passphrase' in lives and 'Restore from Google Drive' in lives, '"Where your data lives" explains Google Drive backup', lives)
        check(await pg.is_visible('[data-testid=restore-gdrive]'), 'Company list offers Restore from Google Drive')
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
        await pg.fill('#gd-cid', 'test-client.apps.googleusercontent.com'); await pg.click('#gd-cid-save')
        await pg.wait_for_selector('#gd-connect')
        check(await ev("JSON.parse(localStorage.getItem('OfflineBooksUS.gdrive.v1')).clientId") == 'test-client.apps.googleusercontent.com', 'Client ID saved on this browser')

        await pg.click('#gd-connect')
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
        check(not errors, 'No page errors (first browser)', errors)
        await ctx.close()

        # ---- a brand-new browser: only the Google account and the passphrase ----
        ctx, pg, errors = await context()
        ev = pg.evaluate
        await pg.goto(base)
        await pg.wait_for_selector('[data-testid=restore-gdrive]')
        await pg.click('[data-testid=restore-gdrive]')
        await pg.wait_for_selector('#gd-cid2')
        await pg.fill('#gd-cid2', 'test-client.apps.googleusercontent.com'); await pg.click('.modal .btn.primary')
        await pg.wait_for_selector('#gd-pass', timeout=10000)
        await pg.fill('#gd-pass', 'not my passphrase'); await pg.click('.modal .btn.primary')
        await pg.wait_for_selector('.modal .banner.danger', timeout=20000)
        check('not correct' in await pg.inner_text('.modal .banner.danger'), 'A wrong passphrase is refused')
        await pg.fill('#gd-pass', 'blue river 42 lantern'); await pg.click('.modal .btn.primary')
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
        await br.close()
    srv.shutdown()
    bad = [n for ok, n in results if not ok]
    print('\n%d passed, %d failed' % (len(results) - len(bad), len(bad)))
    sys.exit(1 if bad else 0)


asyncio.run(main())
