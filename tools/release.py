#!/usr/bin/env python3
"""Store releases for SwordSlash 27. Run from the repo root; commit and push afterwards.

  python3 tools/release.py            copy test/ to the store link as a new release
  python3 tools/release.py --undo     point the store link back at the previous release

Each release lives in its own folder (r/<number>/), so a player's browser can never mix old and new files.
The two newest releases are kept. Only run this when the owner says "update the store".
"""
import json, pathlib, re, shutil, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
T, R, LOG = ROOT / 'test', ROOT / 'r', ROOT / 'r' / 'releases.json'
PAGES = ['manifest.webmanifest', 'privacy.html', 'terms.html']
log = json.loads(LOG.read_text()) if LOG.exists() else {'live': 0, 'last': 0}

def point(n):
    s = (R / str(n) / 'index.html').read_text()
    s, a = re.subn(r'src="\./js/', f'src="./r/{n}/js/', s)
    s, b = re.subn(r'assets/', f'r/{n}/assets/', s)
    assert a >= 1 and b >= 1, 'index.html layout changed: check the paths'
    (ROOT / 'index.html').write_text(s)
    log['live'] = n; LOG.write_text(json.dumps(log) + '\n')

if '--undo' in sys.argv:
    older = sorted(int(p.name) for p in R.iterdir() if p.is_dir() and int(p.name) < log['live'])
    assert older, 'no earlier release kept'
    point(older[-1]); print('store link is back on release', older[-1])
else:
    n = log['last'] + 1; dst = R / str(n); dst.mkdir(parents=True)
    for d in ('js', 'assets'): shutil.copytree(T / d, dst / d)
    shutil.copy(T / 'index.html', dst / 'index.html')
    for f in PAGES: shutil.copy(T / f, ROOT / f)
    # fixed addresses used by the store app, the manifest and the info pages
    (ROOT / 'assets').mkdir(exist_ok=True)
    for f in list((T / 'assets').glob('icon-*.png')) + [T / 'assets' / 'favicon.png']: shutil.copy(f, ROOT / 'assets' / f.name)
    log['last'] = n; point(n)
    for p in R.iterdir():
        if p.is_dir() and int(p.name) < n - 1: shutil.rmtree(p)
    print('store link now uses release', n)
