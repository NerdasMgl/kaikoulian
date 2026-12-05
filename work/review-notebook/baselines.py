"""Use the workbench's DeepSeek writer for each question in the local preview."""
import os
import hashlib
import json
from pathlib import Path
import subprocess
import sys


ROOT = Path(__file__).resolve().parent
DATA = Path.home() / "Library/Application Support/Kaikoulian"
CACHE = Path(os.environ.get("KKL_NOTEBOOK_DIR", DATA / "review-notebook")) / "baselines"


def cache_file(question):
    identity = [question["id"], question["category"], question["stem"]]
    digest = hashlib.sha256(json.dumps(identity, ensure_ascii=False).encode()).hexdigest()
    return CACHE / (digest + ".json")


def load_baselines(questions):
    if any(not cache_file(q).is_file() for q in questions):
        from importlib.util import find_spec
        python = sys.executable if find_spec("flask") else DATA / "review-runtime/bin/python"
        subprocess.run([str(python), str(Path(__file__).resolve())], check=True)
    return {q["id"]: json.loads(cache_file(q).read_text(encoding="utf-8")) for q in questions}


def generate():
    from concurrent.futures import ThreadPoolExecutor
    from tempfile import TemporaryDirectory
    import fcntl
    from flask import Flask
    from content import questions

    sys.path.insert(0, str(ROOT.parent / "review-desk"))
    from editorial_guidance import TOPICS, draft_for_question

    app = Flask(__name__)
    CACHE.mkdir(mode=0o700, parents=True, exist_ok=True)

    def write(question):
        path = cache_file(question)
        with path.with_suffix(".lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            if path.is_file():
                return
            category = question["category"]
            model, rubric = draft_for_question(app, {"category": category, "body": question["stem"]},
                                               TOPICS[category]["general"])
            with TemporaryDirectory(dir=CACHE) as temp:
                draft = Path(temp) / "baseline.json"
                draft.write_text(json.dumps({"model": model, "rubric": rubric}, ensure_ascii=False), encoding="utf-8")
                draft.chmod(0o600)
                draft.replace(path)
            print(question["number"], model, flush=True)

    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(write, questions))


if __name__ == "__main__":
    generate()
