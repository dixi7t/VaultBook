#!/usr/bin/env python3
"""Pack the VaultBook add-on for the Claude desktop app (tools/VaultBook-Claude.mcpb).

An .mcpb file is a zip with a manifest and a server. This one holds tools/claude-mcp plus copies of the VaultBook engine
files the server reads from ../engine, so the add-on calculates exactly like the app version it was built with.

  python3 app/tools/build-mcpb.py           rebuild the add-on
  python3 app/tools/build-mcpb.py --check   exit 1 if it is out of date with the sources

Needs Node (to read the tool list). The zip has fixed dates and order, so the same sources always give the same file.
"""
import json
import os
import subprocess
import sys
import zipfile

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SRC = os.path.join(APP, 'tools', 'claude-mcp')
OUT = os.path.join(APP, 'tools', 'VaultBook-Claude.mcpb')


def read(*parts):
    with open(os.path.join(APP, *parts), 'rb') as f:
        return f.read()


def contents():
    info = json.loads(subprocess.run(['node', '-e', '''
      const e = require(process.argv[1] + "/server/engine.js"), t = require(process.argv[1] + "/server/tools.js");
      process.stdout.write(JSON.stringify({ files: e.FILES.concat(e.SCREEN), version: e.OB.schema.APP_VERSION, tools: t.TOOLS.map((x) => ({ name: x.name, description: x.annotations.title })) }));
    ''', SRC], check=True, capture_output=True, text=True, encoding='utf-8').stdout)
    manifest = json.loads(read('tools', 'claude-mcp', 'manifest.json'))
    manifest['version'], manifest['tools'] = info['version'], info['tools']
    files = {'manifest.json': json.dumps(manifest, indent=2, ensure_ascii=False).encode() + b'\n', 'icon.png': read('icons', 'icon-512.png')}
    for f in sorted(os.listdir(os.path.join(SRC, 'server'))):
        if f.endswith('.js'):
            files['server/' + f] = read('tools', 'claude-mcp', 'server', f)
    for f in info['files']:
        files['engine/%s.js' % f] = read('js', f + '.js')
    return {n: d if n.endswith('.png') else d.replace(b'\r\n', b'\n') for n, d in files.items()}


def main():
    files = contents()
    if '--check' in sys.argv:
        ok = os.path.exists(OUT)
        if ok:
            with zipfile.ZipFile(OUT) as z:
                ok = {n: z.read(n) for n in z.namelist()} == files
        print('build-mcpb: the add-on is ' + ('up to date' if ok else 'OUT OF DATE: run python3 app/tools/build-mcpb.py'))
        sys.exit(0 if ok else 1)
    with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for name in sorted(files, key=lambda n: (n != 'manifest.json', n)):
            i = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
            i.compress_type, i.external_attr = zipfile.ZIP_DEFLATED, 0o644 << 16
            z.writestr(i, files[name])
    print('build-mcpb: wrote VaultBook-Claude.mcpb (%d files, %d KB)' % (len(files), os.path.getsize(OUT) // 1024))


main()
