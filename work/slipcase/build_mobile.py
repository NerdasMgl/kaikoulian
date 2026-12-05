"""Assemble the phone interface with a complete, verified snapshot of the live catalogue."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "work/slipcase"
BOOK = ROOT / "work/bookshelf-reader"
RELEASE = ROOT / "outputs/mobile-release/slipcase"
CATALOG_URL = "https://106.15.138.54/kaikoulian-ios/api/app/catalog"


def read_catalog(path=None):
    if path:
        data = json.loads(Path(path).read_bytes())
    else:
        with urlopen(CATALOG_URL, timeout=20) as response:
            data = json.load(response)
    rows = data.get("questions")
    if data.get("edition") != "workbench-v1" or not isinstance(rows, list):
        raise ValueError("没有读到工作台的完整题库。")
    seen = set()
    for row in rows:
        if (not isinstance(row,dict) or not isinstance(row.get("id"),str) or row["id"] in seen or
            not all(isinstance(row.get(k),str) and row[k].strip() for k in ("category","title","body")) or
            type(row.get("version")) is not int or row["version"] < 1):
            raise ValueError("题库中有不完整或重复的题目。")
        seen.add(row["id"])
    return rows


def assemble(output=RELEASE, catalog_file=None):
    rows = read_catalog(catalog_file)
    output = Path(output)
    output.mkdir(exist_ok=True, parents=True)
    html = (SOURCE/"index.html").read_text()
    start, end = html.index('  <script src="catalog.js'), html.index('<script src="sound.')
    html = html[:start] + '  <script src="mobile-runtime.js"></script><script src="catalog.js"></script><script src="mobile-bank.js"></script>' + html[end:]
    html = re.sub(r'<script src="practice-rubrics\.js"></script>', '', html)
    (output/"mobile-runtime.js").write_text("// Native phones supply their own session.\n")
    (output/"catalog.js").write_text("window.bundledQuestions="+json.dumps(rows,ensure_ascii=False,separators=(",",":"))+";\n")
    def install(match):
        attr, name = match.groups()
        if name not in ("mobile-runtime.js","catalog.js"):
            file = SOURCE/name
            if not file.is_file():
                file = BOOK/("shell.css" if name=="bookshelf.css" else name)
            shutil.copyfile(file,output/name)
        revision = sha256((output/name).read_bytes()).hexdigest()[:12]
        return f'{attr}="{name}?v={revision}"'
    html = re.sub(r'(href|src)="([\w.-]+\.(?:js|css))"', install, html)
    (output/"index.html").write_text(html)
    art=output/"art"
    art.mkdir(exist_ok=True)
    for name in ("shelf-original.webp","room-entry.webp","room-seated.webp","picker-paper.webp","desk-case.webp"):
        shutil.copyfile(SOURCE/"art"/name,art/name)
    shutil.copytree(SOURCE/"art/shelf-font",art/"shelf-font",dirs_exist_ok=True)


if __name__ == "__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("directory",type=Path,nargs="?",default=RELEASE)
    parser.add_argument("--catalog",type=Path,help="Use a previously exported workbench catalogue.")
    args=parser.parse_args()
    assemble(args.directory,args.catalog)
