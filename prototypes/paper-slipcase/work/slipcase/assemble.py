import re
from hashlib import sha256
from pathlib import Path
from shutil import copy2

source = Path(__file__).resolve().parent
output = source.parents[1] / "outputs" / "slipcase"
output.mkdir(parents=True, exist_ok=True)
art = output / "art"
art.mkdir(exist_ok=True)
for asset in (source / "art").glob("desk-*.webp"):
    copy2(asset, art / asset.name)
copy2(source / "art" / "picker-paper.webp", art)
copy2(source.parent / "ginkgo-3d" / "catalog.js", output / "catalog.js")
for name in ("sound.js", "desk-world.js", "desk-world.css", "folio-cards.js", "folio-cards.css",
             "paper-flight.js", "paper-flight.css", "shake-draw.js", "shake-draw.css",
             "screen.css", "screen.js"):
    copy2(source / name, output / name)

# A saved preview tab can keep an older script even when its HTML is fresh.
# Version each local script and stylesheet by the actual bytes installed.
def asset_url(match):
    attribute, filename = match.groups()
    revision = sha256((output / filename).read_bytes()).hexdigest()[:12]
    return f'{attribute}="{filename}?v={revision}"'

template = (source / "index.html").read_text(encoding="utf-8")
page = re.sub(r'(href|src)="([\w.-]+\.(?:js|css))"', asset_url, template)
entry = output / "index.html"
if not entry.exists() or entry.read_text(encoding="utf-8") != page:
    entry.write_text(page, encoding="utf-8")
