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
out = here / 'BillingToIIF.html'
if '--check' in sys.argv:
    ok = out.exists() and out.read_text(encoding='utf-8') == html
    print('up to date' if ok else 'STALE: run python3 tools/billing-iif/build.py'); sys.exit(0 if ok else 1)
out.write_text(html, encoding='utf-8')
print('wrote', out, len(html.encode('utf-8')) // 1024, 'KB')
