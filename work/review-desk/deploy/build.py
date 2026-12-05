"""Build an application release from named sources and the verified ASR models."""
import argparse
import hashlib
import io
import os
from pathlib import Path
import sys
import tarfile
import tempfile


DESK = Path(__file__).resolve().parents[1]
COACHING = DESK.parent / "slipcase" / "coaching"
sys.path.insert(0, str(COACHING))
from install_transcription import ASSETS


def build(destination, models):
    files = {}
    for name in ("backup.py", "question_files.py", "server.py", "speech.py", "storage.py",
                 "README.md", "requirements.txt", "replica.py", "requirements-oss.txt",
                 "workflow_api.py", "workflow_schema.py", "round_api.py", "round_schema.py",
                 "rubric_model.py", "initial-rubric.txt", "general-rubric.md",
                 "collection_api.py", "public_question_sources.py", "app_api.py", "studio_api.py", "editorial_api.py", "editorial_model.py", "editorial_schema.py",
                 "editorial_video.py", "editorial_task_words.txt", "feedback_api.py", "feedback_entry.py", "static/feedback-entry.html",
                 "static/feedback-entry.js", "static/feedback-ui.js",
                 "desk_ocr.py", "question_photo.swift", "static/question-photo.js", "static/expert.js", "static/expert.css",
                 "static/rubric-ui.js", "static/rubric-ui.css",
                 "static/round-ui.js", "static/round-editor.js",
                 "static/app.js", "static/styles.css", "static/index.html"):
        files["work/review-desk/" + name] = DESK / name
    for pattern in ("editorial_*.py", "static/editorial-*", "static/studio-*"):
        for path in sorted(DESK.glob(pattern)):
            files["work/review-desk/" + str(path.relative_to(DESK))] = path
    for name in ("VoxCPM2-Mac-mini.zip", "worker.py"):
        relative = "deploy/vox/" + name
        files["work/review-desk/" + relative] = DESK / relative
    for name in ("SKILL.md", "scripts/submit.py", "references/intake.openapi.json"):
        relative = "kaikoulian-question-intake/" + name
        files["work/" + relative] = DESK.parent / relative
    for name in ("daily.py", "install-server.sh", "kaikoulian-backup.service", "kaikoulian-backup.timer",
                 "studio_snapshot.py", "drive_snapshot.py", "install-studio-backup.sh", "kkl-studio-daily-backup.service", "kkl-studio-daily-backup.timer",
                 "pull.sh", "安装每日备份.command"):
        relative = "deploy/daily/" + name
        files["work/review-desk/" + relative] = DESK / relative
    for path in sorted((DESK / "tests").glob("test_*.py")):
        files["work/review-desk/tests/" + path.name] = path
    files["work/slipcase/art/room-seated.webp"] = COACHING.parent / "art/room-seated.webp"
    for name in ("serve.py", "transcribe.py", "evaluate.py", "practice-bank.json",
                 "question-rubrics.json", "village-run.json"):
        files["work/slipcase/coaching/" + name] = COACHING / name
    for name in ("README.md", "stage.sh", "kaikoulian-desk.service", "nginx-location.conf"):
        files["deploy/" + name] = DESK / "deploy" / name

    expected = {}
    for name, _, digest in ASSETS:
        files["models/" + name] = models / name
        expected["models/" + name] = digest

    destination = destination.resolve()
    with tempfile.TemporaryDirectory(dir=destination.parent) as folder:
        archive = Path(folder) / "desk.tar.gz"
        sums = []
        with tarfile.open(archive, "w:gz", compresslevel=4) as package:
            for member, path in sorted(files.items()):
                with path.open("rb") as source:
                    digest = hashlib.file_digest(source, "sha256").hexdigest()
                    if member in expected and digest != expected[member]:
                        raise ValueError(f"模型校验失败：{path.name}")
                    sums.append(f"{digest}  {member}\n")
                    source.seek(0)
                    item = tarfile.TarInfo(member)
                    item.size = path.stat().st_size
                    item.mode = 0o755 if member.endswith((".sh", ".command")) else 0o644
                    package.addfile(item, source)
            manifest = "".join(sums).encode()
            item = tarfile.TarInfo("SHA256SUMS")
            item.size = len(manifest)
            package.addfile(item, io.BytesIO(manifest))
        os.link(archive, destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path, help="new .tar.gz file")
    parser.add_argument("--models", type=Path, required=True)
    args = parser.parse_args()
    build(args.destination, args.models.expanduser())
