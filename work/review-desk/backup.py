"""Create a private, restorable snapshot of the review desk and its recordings."""
import argparse
import hashlib
import os
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path
from zipfile import ZIP_STORED, ZipFile

from replica import audio_reference_query
from storage import MEDIA_KEY, connect, default_data_dir


def create_backup(source, destination):
    source, destination = Path(source).resolve(), Path(destination).expanduser().absolute()
    db_path = source / "desk.sqlite3"
    if not db_path.is_file():
        raise ValueError("找不到工作台数据库。")
    if destination.resolve().is_relative_to(source):
        raise ValueError("请把备份保存在工作台数据目录之外。")
    if destination.exists():
        raise FileExistsError("备份文件已存在，请使用新的文件名。")
    with tempfile.TemporaryDirectory(prefix="desk-backup-", dir=source / "temp") as staging:
        staging = Path(staging)
        snapshot = staging / "desk.sqlite3"
        # Pin the exact referenced recordings while writers are excluded. Copying
        # the large files into the archive happens after this transaction releases.
        with connect(source) as writer:
            writer.execute("BEGIN IMMEDIATE")
            with closing(sqlite3.connect(db_path.as_uri() + "?mode=ro", uri=True)) as reader:
                with closing(sqlite3.connect(snapshot)) as output:
                    reader.backup(output)
            keys = [row[0] for row in writer.execute(
                audio_reference_query(writer))]
            pinned = staging / "media"
            pinned.mkdir()
            for key in keys:
                path = source / "media" / key
                if Path(key).name != key or path.is_symlink() or not path.is_file():
                    raise ValueError("数据库引用的录音文件缺失或无效，请先核对原声。")
                os.link(path, pinned / key)
        with closing(sqlite3.connect(snapshot)) as db:
            if db.execute("PRAGMA quick_check").fetchone()[0] != "ok" or db.execute("PRAGMA foreign_key_check").fetchone():
                raise ValueError("数据库完整性检查失败。")
        with tempfile.NamedTemporaryFile(dir=destination.parent, prefix=".desk-backup-") as temporary:
            with ZipFile(temporary, "w", compression=ZIP_STORED) as archive:
                archive.write(snapshot, "desk.sqlite3")
                notebook = source / "notebook"
                if (notebook / "workflow.sqlite3").is_file():
                    notebook_copy = staging / "workflow.sqlite3"
                    with closing(sqlite3.connect((notebook / "workflow.sqlite3").as_uri()+"?mode=ro", uri=True)) as original:
                        with closing(sqlite3.connect(notebook_copy)) as copy:
                            original.backup(copy)
                            if copy.execute("PRAGMA integrity_check").fetchone()[0] != "ok" or copy.execute("PRAGMA foreign_key_check").fetchone():
                                raise ValueError("磨题记录的备份校验失败。")
                    archive.write(notebook_copy, "notebook/workflow.sqlite3")
                    for pattern in ("baselines/*.json", "word-times/*.json", "sunday-*.json", "sunday-*.m4a",
                                    "studio.html", "studio.js", "phone-build-grant"):
                        for item in sorted(notebook.glob(pattern)):
                            if item.is_file() and not item.is_symlink():
                                archive.write(item, "notebook/" + item.relative_to(notebook).as_posix())
                for key in keys:
                    digest = hashlib.sha256()
                    with (pinned / key).open("rb") as audio, archive.open("media/" + key, "w", force_zip64=True) as member:
                        while chunk := audio.read(1024 * 1024):
                            digest.update(chunk)
                            member.write(chunk)
                    if MEDIA_KEY.fullmatch(key) and digest.hexdigest() != key.split(".")[0]:
                        raise ValueError("录音文件的内容与上传时不符，请先核对原声。")
            temporary.flush()
            os.fsync(temporary.fileno())
            os.link(temporary.name, destination)  # publishes only a complete new archive
    return len(keys)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="备份当前题库、录音、转写、点评和角色入口")
    parser.add_argument("destination", type=Path, help="保存到新的 ZIP 文件")
    args = parser.parse_args()
    try:
        count = create_backup(default_data_dir(), args.destination)
    except (OSError, sqlite3.Error, ValueError) as error:
        parser.exit(1, f"备份失败：{error}\n")
    print(f"备份已保存，共包含 {count} 份录音。")
