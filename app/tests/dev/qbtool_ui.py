"""Download the latest QuickBooks tool, end to end, from the page served over http (as on GitHub Pages) and offline.
  python3 tests/dev/qbtool_ui.py /abs/app/index.html /abs/pwsh [--shots dir]
The save command inside the download is run with PowerShell 7. The batch lines themselves need Windows."""
import asyncio, sys, os, re, tempfile, threading, subprocess, functools
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.async_api import async_playwright
APP, PWSH = sys.argv[1], sys.argv[2]; ROOT = os.path.dirname(APP)
SHOTS = sys.argv[sys.argv.index('--shots') + 1] if '--shots' in sys.argv else None
res = []
def check(ok, msg, info=''):
    res.append(bool(ok)); print(('  ok   ' if ok else '  FAIL ') + msg + ('' if ok else '  -> ' + str(info)[:900]))
class H(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
class Tool(SimpleHTTPRequestHandler):   # the link of an older or current tool
    version = '1.61'
    def log_message(self, *a): pass
    def head(self, n):
        self.send_response(200); self.send_header('Access-Control-Allow-Origin', '*'); self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Access-Control-Allow-Private-Network', 'true'); self.send_header('Content-Length', str(n)); self.end_headers()
    def do_OPTIONS(self): self.head(0)
    def do_GET(self): b = b'{"ok":true,"version":"%s"}' % Tool.version.encode(); self.head(len(b)); self.wfile.write(b)
    def do_POST(self): self.rfile.read(int(self.headers['Content-Length'])); b = b'{"ok":false,"error":"no QuickBooks here"}'; self.head(len(b)); self.wfile.write(b)
web = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=ROOT)); link = ThreadingHTTPServer(('127.0.0.1', 47321), Tool)
for s in (web, link): threading.Thread(target=s.serve_forever, daemon=True).start()
async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(); ctx = await br.new_context(viewport={'width': 1400, 'height': 800}, device_scale_factor=2 if SHOTS else 1, accept_downloads=True); pg = await ctx.new_page()
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://127.0.0.1:%d/index.html' % web.server_port); await pg.wait_for_selector('#newco')
        await pg.evaluate("(async () => { const b = await OB.db.createCompany({ name: 'Corner Candy LLC' }); await OB.ui.openCompany(b.company.id); })()")
        async def go(h, sel): await pg.evaluate("(h) => { location.hash = h; }", h); await pg.wait_for_selector(sel)
        for h, sel in (('#/qbd', '[data-testid=qbd-match]'), ('#/qbd/update', '[data-testid=qu-open]'), ('#/qbsend?tab=date', '[data-testid=qs-open]'), ('#/qbsend?tab=months', 'label[for=qs-result]'), ('#/qbd/match', '[data-testid=qm-check]')):
            await go(h, sel); check(await pg.locator('[data-testid=qbtool-dl]').first.is_visible(), 'Download the latest tool is on ' + h)
        await pg.fill('[data-testid=qm-code]', '329880'); await pg.click('[data-testid=qm-check]'); await pg.wait_for_selector('[data-testid=qm-oldtool]')
        check('older copy' in await pg.inner_text('[data-testid=qm-err]'), 'An older tool: the warning offers the new one')
        if SHOTS: await pg.screenshot(path=SHOTS + '/qbtool-old.png')
        await ctx.set_offline(True)
        async with pg.expect_download() as d: await pg.click('[data-testid=qm-oldtool] [data-testid=qbtool-dl]')
        await ctx.set_offline(False); d = await d.value; tmp = tempfile.mkdtemp(); f = os.path.join(tmp, 'VaultBook QuickBooks.cmd'); await d.save_as(f)
        check(d.suggested_filename == 'VaultBook QuickBooks.cmd', 'One file with the name the guides use, also offline', d.suggested_filename)
        cmd = re.search(r'-Command "(.*)"\r?\n', open(f, newline='').read()).group(1); out = os.path.join(tmp, 'tool', 'VaultBook-QB.ps1')
        def save(): return subprocess.run([PWSH, '-NoProfile', '-Command', cmd], env=dict(os.environ, VBSELF=f, VBTOOL=out), capture_output=True, text=True)
        r = save(); src = open(os.path.join(ROOT, 'tools', 'VaultBook-QB.ps1'), encoding='utf-8').read()
        check(r.returncode == 0 and open(out).read() == src, 'The download saves the current connector script, whole', r.stderr)
        open(out, 'w').write('old copy' * 90000); save(); check(open(out).read() == src, 'It replaces an older copy')
        whole = open(f).read(); open(f, 'w').write(whole[:900]); r = save(); check(r.returncode != 0 and open(out).read() == src, 'A cut-off download is refused and the copy in place stays', r)
        r = subprocess.run([PWSH, '-NoProfile', '-Command', "$e=$null; [void][Management.Automation.Language.Parser]::ParseFile($env:F,[ref]$null,[ref]$e); $e.Count"], env=dict(os.environ, F=out), capture_output=True, text=True); check(r.stdout.strip() == '0', 'The saved script has no syntax errors', r.stdout)
        Tool.version = re.search(r"ToolVersion = '([\d.]+)'", src).group(1); await pg.click('[data-testid=qm-check]'); await pg.wait_for_function("() => /no QuickBooks here/.test((document.querySelector('[data-testid=qm-err]') || {}).innerText)")
        check(await pg.locator('[data-testid=qm-oldtool]').count() == 0, 'The current tool: no warning')
        check(not errs, 'No page errors', errs); await br.close()
    print('\n%d passed, %d failed' % (res.count(True), res.count(False))); sys.exit(0 if all(res) else 1)
asyncio.run(main())
