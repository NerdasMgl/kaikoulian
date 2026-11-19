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
for name in ("sound.js", "desk-world.js", "desk-world.css", "folio-cards.js", "folio-cards.css", "screen.css", "screen.js", "index.html"):
    copy2(source / name, output / name)
