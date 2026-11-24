import argparse
import json
import re
import subprocess
from hashlib import sha256
from pathlib import Path
from shutil import copy2
from assemble_practice_bank import install_practice_bank

parser = argparse.ArgumentParser(description="Assemble the browser and iPhone practice bundle.")
parser.add_argument("--release", action="store_true", help="Require complete assets for every question in the catalog.")
args = parser.parse_args()

source = Path(__file__).resolve().parent
output = source.parents[1] / "outputs" / "slipcase"
output.mkdir(parents=True, exist_ok=True)
art = output / "art"
art.mkdir(exist_ok=True)
book_source = source.parent / "bookshelf-reader"
copy2(source / "art/shelf-original.webp", art / "shelf-original.webp")
(art / "bookshelf.webp").unlink(missing_ok=True)
font_dir = art / "shelf-font"
font_dir.mkdir(exist_ok=True)
for name in ("labels.woff", "OFL.txt"):
    copy2(source / "art/shelf-font" / name, font_dir / name)
for name in ("book-rail.js", "question-format.js", "reader-fit.js", "paper-curl.js", "flip.js"):
    copy2(book_source / name, output / name)
copy2(book_source / "book.css", output / "book.css")
copy2(book_source / "shell.css", output / "bookshelf.css")
copy2(source / "art" / "picker-paper.webp", art)
for name in ("room-entry.webp", "room-seated.webp"):
    copy2(source / "art" / name, art)
copy2(source / "art" / "village-run-rehearsal.m4a", art)
copy2(source / "art" / "village-run-spoken-example.m4a", art)
copy2(source.parent / "ginkgo-3d" / "catalog.js", output / "catalog.js")
install_practice_bank(source, output)
copy2(source / "coaching" / "village-run.json", output / "village-run-rubric.json")
copy2(source / "coaching" / "village-run-sample.json", output / "village-run-sample.json")
copy2(source / "coaching" / "village-run-study.json", output / "village-run-study.json")
for name in ("practice-bank.js", "sound.js", "bookshelf-practice.js",
             "shelf-paper.js", "shelf-paper.css", "bookshelf-type.css", "shelf-draw.js", "shelf-draw.css",
             "shelf-rock.js", "shelf-rock.css", "shelf-take.js", "shelf-take.css",
             "practice-entry.css", "practice-rubrics.js", "recording-transcript.js", "practice-store.js",
             "exam-room.css", "answer-evidence.js", "exam-room.js",
             "practice-journal.css", "practice-review.css", "practice-growth.css", "village-comparison.js", "village-coaching.js", "practice-journal.js",
             "screen.css", "screen.js"):
    copy2(source / name, output / name)

# A saved preview tab can keep an older script even when its HTML is fresh.
# Version each local script and stylesheet by the actual bytes installed.
def asset_url(match):
    attribute, filename = match.groups()
    revision = sha256((output / filename).read_bytes()).hexdigest()[:12]
    return f'{attribute}="{filename}?v={revision}"'

film_name = "village-run-interview.mp4"
poster_name = "village-run-room.jpg"
for name in (film_name, poster_name):
    asset = source / "art" / name
    if asset.is_file() and asset.stat().st_size:
        copy2(asset, art / name)
    else:
        (art / name).unlink(missing_ok=True)
for retired_movie in ("exam-room.mp4", "read-village-run-preview.mp4"):
    (art / retired_movie).unlink(missing_ok=True)

# The resource index is loaded before the UI so opening a card can prefetch
# just that question's video, including from the offline iPhone bundle.
assets = {}
def resources(question_id):
    return assets.setdefault(question_id, {})

def install(asset, relative):
    target = output / relative
    target.parent.mkdir(exist_ok=True, parents=True)
    if (not target.exists() or target.stat().st_size != asset.stat().st_size
            or target.stat().st_mtime_ns != asset.stat().st_mtime_ns):
        copy2(asset, target)
    return relative

rubrics = {"village-run": json.loads((source / "coaching/village-run.json").read_text())}
bank = source / "coaching/question-rubrics.json"
if bank.is_file():
    rubrics.update(json.loads(bank.read_text()))
for question_id, rubric in rubrics.items():
    if rubric["questionId"] != question_id:
        raise ValueError(f"Rubric identity mismatch: {question_id}")
    relative = "village-run-rubric.json" if question_id == "village-run" else f"rubrics/{question_id}.json"
    target = output / relative
    target.parent.mkdir(exist_ok=True)
    if question_id != "village-run":
        target.write_text(json.dumps(rubric, ensure_ascii=False, separators=(",",":")), encoding="utf-8")
    resources(question_id).update(rubric=relative, version=rubric["version"],
        criteria=[{k:row[k] for k in ("id", "label", "skill") if k in row} for row in rubric["criteria"]])

village = resources("village-run")
village.update(study="village-run-study.json", exampleAudio="art/village-run-spoken-example.m4a",
               sample="village-run-sample.json", audio="art/village-run-rehearsal.m4a")
for asset in (source / "coaching/examples").glob("*.json"):
    resources(asset.stem)["study"] = install(asset, f"examples/{asset.name}")
for asset in (source / "art/examples").glob("*.m4a"):
    resources(asset.stem)["exampleAudio"] = install(asset, f"art/examples/{asset.name}")

media = {"village-run": {"film": "art/" + film_name, "speechEnd":25.65, "waitStart":30}}
manifest = source / "art/readings/manifest.json"
if manifest.is_file():
    media.update(json.loads(manifest.read_text())["questions"])
for question_id, entry in media.items():
    film = entry["film"]
    if not (source / film).is_file():
        raise FileNotFoundError(f"Missing interview for {question_id}: {film}")
    if not 0 < entry["speechEnd"] <= entry["waitStart"]:
        raise ValueError(f"Invalid interview timings: {question_id}")
    resources(question_id).update(entry)
    resources(question_id)["poster"] = entry.get("poster", "art/" + poster_name)
    for key in ("film", "poster", "audio"):
        if entry.get(key):
            install(source / entry[key], entry[key])
asset_index = json.dumps(assets, ensure_ascii=False, separators=(",",":"))
(output / "question-assets.js").write_text("window.practiceQuestionAssets = " + asset_index + ";\n", encoding="utf-8")

template = (source / "index.html").read_text(encoding="utf-8")
page = re.sub(r'(href|src)="([\w.-]+\.(?:js|css))"', asset_url, template)
entry = output / "index.html"
if not entry.exists() or entry.read_text(encoding="utf-8") != page:
    entry.write_text(page, encoding="utf-8")

copy2(source / "demo-entry.html", output.parent / "开口练-书架翻题Demo.html")

if args.release:
    subprocess.run(["node", str(source / "qa-question-assets.cjs"), str(output)], check=True)
