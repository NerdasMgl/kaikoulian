"""Publish an approved revision and its examiner video together."""
import hashlib
import tempfile
from pathlib import Path

from flask import abort

import editorial_video
from editorial_preparation import guard, question, validation_status
from storage import connect
from workflow_api import same_generation


def approved_revision(db, qid, version):
    revision = guard(db, qid, version)
    validation = validation_status(db, qid, version)
    if not validation["trial_id"]:
        abort(409, description="请另选一份未用于磨题的新作答终验。")
    if not validation["ready"]:
        names = "、".join(person["name"] for person in validation["waiting"])
        abort(409, description=f"还需{names}确认这份终验点评。" if names else "请处理调整意见，并确认本稿的终验结果。")
    return revision, question(db, qid)


def publish_revision(folder, qid, version, *, generate, video=None, wait_for_model=False):
    existing = "SELECT * FROM question_releases WHERE revision=? AND question_id=?"
    with connect(folder, mode="ro") as db:
        db.execute("BEGIN")
        prior = db.execute(existing, (version, qid)).fetchone()
        if prior:
            return prior
        _, original = approved_revision(db, qid, version)
    with tempfile.TemporaryDirectory(dir=folder / "temp", prefix="publication-") as staging:
        path = Path(staging) / "reading.mp4"
        if video is not None:
            video.save(path)
            editorial_video.validate_reading_video(path)
        elif generate:
            editorial_video.generate_reading_video(original["body"], path, wait_for_model=wait_for_model)
        else:
            abort(400, description="请选择生成念题视频或上传配好的 MP4。")
        binary = path.read_bytes()
    key = hashlib.sha256(binary).hexdigest()
    with connect(folder) as db:
        db.execute("BEGIN IMMEDIATE")
        prior = db.execute(existing, (version, qid)).fetchone()
        if prior:
            return prior
        revision, current = approved_revision(db, qid, version)
        same_generation(current, original)
        binding = db.execute("SELECT app_key,topic FROM editorial_books WHERE question_id=?", (qid,)).fetchone()
        source = db.execute("""SELECT group_concat(source,' · ') FROM
            (SELECT DISTINCT source FROM editorial_inbox WHERE question_id=?)""", (qid,)).fetchone()[0] or ""
        number = db.execute("SELECT coalesce(max(version),0)+1 FROM question_releases WHERE app_key=?",
                            (binding["app_key"],)).fetchone()[0]
        db.execute("INSERT OR IGNORE INTO editorial_videos VALUES(?,?)", (key, binary))
        db.execute("""INSERT INTO question_releases(question_id,app_key,version,revision,title,body,category,topic,rubric,source,video_key)
            VALUES(?,?,?,?,?,?,?,?,?,?,?)""", (qid, binding["app_key"], number, version, current["title"], current["body"],
            current["category"], binding["topic"], revision["rubric"], source, key))
        return db.execute(existing, (version, qid)).fetchone()
