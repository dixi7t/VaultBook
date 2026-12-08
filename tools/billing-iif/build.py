#!/usr/bin/env python3
"""Build the single-file offline tool: inlines style.css, SheetJS, core.js and ui.js into BillingToIIF.html.
Usage: python3 tools/billing-iif/build.py [--check]"""
import pathlib, re, sys
here = pathlib.Path(__file__).resolve().parent
src = here / 'src'
html = (src / 'index.src.html').read_text(encoding='utf-8')
def inline_css(m):
    return '<style>\n' + (src / m.group(1)).read_text(encoding='utf-8') + '</style>'
def inline_js(m):
    code = (src / m.group(1)).resolve().read_text(encoding='utf-8').replace('</script', '<\\/script')
    return '<script>\n' + code + '\n</script>'
html = re.sub(r'<link rel="stylesheet" href="([^"]+)">', inline_css, html)
html = re.sub(r'<script src="([^"]+)"></script>', inline_js, html)
# the connector: one .cmd that writes the PowerShell below it to %LOCALAPPDATA% and runs it
ps1 = (here / 'connector' / 'QuickBooksConnector.ps1').read_text(encoding='utf-8')
assert all(ord(c) < 128 for c in ps1), 'connector must stay ASCII (Windows PowerShell reads .ps1 as ANSI)'
cmd_head = (
    '@echo off\r\n'
    'rem QuickBooks Desktop Invoice Connector for the Billing to QuickBooks page. Double-click with QuickBooks open.\r\n'
    'set "QBC_SELF=%~f0"\r\n'
    'powershell -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:QBC_SELF); $m=\'###\'+\'PS-BELOW\'+\'###\'; $i=$t.IndexOf($m); '
    '$d=Join-Path $env:LOCALAPPDATA \'BillingQBConnector\'; New-Item -ItemType Directory -Force -Path $d | Out-Null; $f=Join-Path $d \'connector.ps1\'; '
    '[IO.File]::WriteAllText($f, $t.Substring($i+$m.Length)); & $f"\r\n'
    'pause\r\n'
    'exit /b\r\n'
    '###PS-BELOW###\r\n')
cmd = cmd_head + ps1.replace('\r\n', '\n').replace('\n', '\r\n')
(here / 'QuickBooks-Connector.cmd').write_text(cmd, encoding='ascii', newline='')
# the download: a zip with a small launcher .cmd and the .ps1 next to it (Extract All, then double-click the .cmd)
import io, zipfile, base64, json
launcher = (
    '@echo off\r\n'
    'rem QuickBooks Desktop Invoice Connector for the Billing to QuickBooks page. Double-click with QuickBooks open.\r\n'
    'if not exist "%~dp0QuickBooksConnector.ps1" (\r\n'
    '  echo QuickBooksConnector.ps1 is not next to this file.\r\n'
    '  echo If you opened it from inside the downloaded zip, close this window, right-click\r\n'
    '  echo QuickBooks-Connector.zip, choose Extract All, and run it from the extracted folder.\r\n'
    '  pause\r\n'
    '  exit /b 1\r\n'
    ')\r\n'
    'powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0QuickBooksConnector.ps1"\r\n'
    'pause\r\n')
buf = io.BytesIO()
with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
    for name, data in (('QuickBooks Connector.cmd', launcher), ('QuickBooksConnector.ps1', ps1.replace('\r\n', '\n').replace('\n', '\r\n'))):
        zi = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0)); zi.compress_type = zipfile.ZIP_DEFLATED; zi.external_attr = 0o644 << 16
        z.writestr(zi, data.encode('ascii'))
zbytes = buf.getvalue()
(here / 'QuickBooks-Connector.zip').write_bytes(zbytes)
html = html.replace('"@@CONNECTOR_CMD@@"', json.dumps(cmd).replace('</', '<\\/'))
html = html.replace('"@@CONNECTOR_ZIP@@"', json.dumps(base64.b64encode(zbytes).decode('ascii')))
out = here / 'BillingToIIF.html'
if '--check' in sys.argv:
    ok = out.exists() and out.read_text(encoding='utf-8') == html
    print('up to date' if ok else 'STALE: run python3 tools/billing-iif/build.py'); sys.exit(0 if ok else 1)
out.write_text(html, encoding='utf-8')
print('wrote', out, len(html.encode('utf-8')) // 1024, 'KB')
