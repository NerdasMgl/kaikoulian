"""Daily, dated snapshots for the review desk. The SSH interface only reads and acknowledges them."""
import datetime as dt
import fcntl
import hashlib
import json
import os
import re
import pwd
import subprocess
import shutil
import sqlite3
import sys
import tempfile
from contextlib import closing
from pathlib import Path

STATE = Path("/var/lib/kaikoulian-desk-backup")
DATA = Path("/var/lib/kaikoulian-desk")
DAY = re.compile(r"\d{4}-\d{2}-\d{2}")
MEDIA = re.compile(r"[0-9a-f]{64}\.(?:m4a|wav|mp3|aac|ogg|webm|flac)")
CLOCK = dt.timezone(dt.timedelta(hours=8))
TABLES = ("answers", "reviews", "original_reviews", "review_drafts", "app_attempts", "editorial_trials", "editorial_opinions", "editorial_simulations")


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for b in iter(lambda: f.read(1024 * 1024), b""):
            h.update(b)
    return h.hexdigest()


def atomic_json(path, data, mode=0o600):
    fd, name = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False)
            f.flush()
            os.fchmod(f.fileno(), mode)
            os.fsync(f.fileno())
        os.replace(name, path)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def dates():
    return sorted(p.name for p in (STATE / "days").iterdir() if DAY.fullmatch(p.name) and (p / "manifest").is_file())


def update_status():
    # Generation and disk receipts may complete at the same time.
    with (STATE / ".receipt-lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        days = dates()
        verified = [day for day in days if (STATE / "receipts" / day).is_file()]
        latest = verified[-1] if verified else None
        stamp = json.loads((STATE / "receipts" / latest).read_text())["verified_at"] if latest else None
        atomic_json(STATE / "status.json", {
            "enabled": True, "latest_business_date": days[-1] if days else None,
            "last_verified_date": latest, "last_verified_at": stamp,
            "pending_dates": sorted(set(days) - set(verified)),
            "message": "已收到 Mac mini 校验回执" if latest else "等待 Mac mini 首次校验",
        }, 0o644)


def media_suffix(key):
    if (not isinstance(key, str) or Path(key).name != key
            or any(ord(c) < 32 or ord(c) == 127 for c in key) or "\\" in key):
        raise RuntimeError("数据库含不安全的录音文件名")
    suffix = Path(key).suffix.lower()
    if not MEDIA.fullmatch("0" * 64 + suffix):
        raise RuntimeError("旧录音文件格式不受支持")
    return suffix


def identifier(name):
    return '"' + name.replace('"', '""') + '"'


def keep_distinct_takes(db):
    # Distinct legacy filenames may hold identical bytes for one student's question.
    # The ordinary UNIQUE constraint must still cover every future submission.
    columns = [r[1] for r in db.execute("PRAGMA table_info(answers)")]
    if not {"id", "question_id", "student"} <= set(columns):
        return
    duplicates = []
    previous = None
    for row in db.execute("""SELECT a.id,a.question_id,a.student,coalesce(m.canonical,a.audio) AS projected
                             FROM answers a LEFT JOIN backup_names m ON a.audio=m.old
                             ORDER BY a.question_id,a.student,projected,a.id"""):
        if row[1:] == previous:
            duplicates.append(row[0])
        previous = row[1:]
    if not duplicates:
        return
    if "backup_take" not in columns:
        original = db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='answers'").fetchone()[0]
        pattern = r"(?i)UNIQUE\s*\(\s*question_id\s*,\s*student\s*,\s*audio\s*\)"
        revised, matched = re.subn(pattern, "UNIQUE(question_id,student,audio,backup_take)", original)
        if not matched:
            # A catalog without this constraint already accepts the repeated takes.
            has_unique_recording = any(
                row[2] and [col[2] for col in db.execute("PRAGMA index_info(" + identifier(row[1]) + ")")]
                == ["question_id", "student", "audio"] for row in db.execute("PRAGMA index_list(answers)")
            )
            if not has_unique_recording:
                return
            raise RuntimeError("旧题库的作答唯一约束不兼容，请核对后备份")
        revised = revised.replace("(", "(backup_take INTEGER NOT NULL DEFAULT 0,", 1)
        indexes = list(db.execute("SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name='answers' AND sql IS NOT NULL"))
        db.execute("ALTER TABLE answers RENAME TO backup_legacy_answers")
        db.execute(revised)
        names = ",".join(identifier(c) for c in columns)
        db.execute("INSERT INTO answers (" + names + ") SELECT " + names + " FROM backup_legacy_answers")
        db.execute("DROP TABLE backup_legacy_answers")
        for (sql,) in indexes:
            db.execute(sql)
        # Retried uploads must still match a retained take even if its sibling's
        # audio is subsequently replaced. Existing releases retry with INSERT OR IGNORE.
        db.execute("""CREATE TRIGGER backup_answer_retry BEFORE INSERT ON answers
                      WHEN EXISTS(SELECT 1 FROM answers WHERE question_id=NEW.question_id
                                  AND student=NEW.student AND audio=NEW.audio)
                      BEGIN SELECT RAISE(IGNORE); END""")
    db.executemany("UPDATE answers SET backup_take=id WHERE id=?", ((aid,) for aid in duplicates))


def normalize_snapshot(database, mapping, tables):
    if not mapping:
        return
    # Only the offline database copy is edited. Rewriting a reference is not a
    # user edit: keep the original versions, timestamps, undo receipts and IDs.
    with closing(sqlite3.connect(database)) as db:
        db.execute("PRAGMA foreign_keys=OFF")
        db.execute("PRAGMA legacy_alter_table=ON")
        with db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("CREATE TEMP TABLE backup_names(old TEXT PRIMARY KEY,canonical TEXT NOT NULL)")
            db.executemany("INSERT INTO backup_names VALUES(?,?)", mapping.items())
            triggers = list(db.execute("SELECT name,sql FROM sqlite_master WHERE type='trigger'"))
            for name, _ in triggers:
                db.execute("DROP TRIGGER " + identifier(name))
            keep_distinct_takes(db)
            for t in TABLES:
                if t in tables:
                    db.execute("UPDATE " + t + " SET audio=(SELECT canonical FROM backup_names WHERE old=audio)"
                               " WHERE audio IN (SELECT old FROM backup_names)")
            if "model_runs" in tables:
                for rid, raw in db.execute("SELECT id,originals FROM model_runs").fetchall():
                    originals = json.loads(raw)
                    changed = False
                    for review in originals:
                        if review.get("audio") in mapping:
                            review["audio"] = mapping[review["audio"]]
                            changed = True
                    if changed:
                        db.execute("UPDATE model_runs SET originals=? WHERE id=?", (json.dumps(originals, ensure_ascii=False),rid))
            for _, sql in triggers:
                db.execute(sql)
        db.execute("PRAGMA wal_checkpoint(TRUNCATE)")


def build_snapshot(stage):
    live = (DATA / "desk.sqlite3").resolve().as_uri()
    media = stage / "media"
    media.mkdir(parents=True)
    copied = stage / "desk.sqlite3"
    mapping = {}
    checksums = {}
    with tempfile.TemporaryDirectory(dir=stage) as pins:
        with closing(sqlite3.connect(live + "?mode=rw", uri=True, timeout=30)) as guard:
            guard.execute("BEGIN IMMEDIATE")
            with closing(sqlite3.connect(live + "?mode=ro", uri=True)) as src, closing(sqlite3.connect(copied)) as dst:
                src.backup(dst)
                # The receiver opens the downloaded database with macOS sqlite3
                # -readonly. A portable copy must not require WAL/SHM sidecars.
                if dst.execute("PRAGMA journal_mode=DELETE").fetchone()[0] != "delete":
                    raise RuntimeError("无法生成独立的每日数据库副本")
            tables = {r[0] for r in guard.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if not {"questions", "answers", "reviews"} <= tables:
                raise RuntimeError("工作台数据库结构不符")
            selects = ["SELECT audio FROM " + t + " WHERE audio IS NOT NULL AND audio != ''" for t in TABLES if t in tables]
            keys = sorted(r[0] for r in guard.execute(" UNION ".join(selects)))
            for i, key in enumerate(keys):
                media_suffix(key)
                source = DATA / "media" / key
                if source.is_symlink() or not source.is_file():
                    raise RuntimeError("录音缺失或名称不符")
                os.link(source, Path(pins) / str(i))
            guard.rollback()
        for i, key in enumerate(keys):
            pinned = Path(pins) / str(i)
            checksum = digest(pinned)
            canonical = checksum + media_suffix(key)
            if MEDIA.fullmatch(key.lower()) and key.lower() != canonical:
                raise RuntimeError("录音校验失败")
            if canonical != key:
                mapping[key] = canonical
            if canonical not in checksums:
                os.link(pinned, media / canonical)
                checksums[canonical] = checksum
    normalize_snapshot(copied, mapping, tables)
    with closing(sqlite3.connect(copied.as_uri() + "?mode=ro", uri=True)) as db:
        if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)] or db.execute("PRAGMA foreign_key_check").fetchone():
            raise RuntimeError("数据库验收失败")
        expected = {r[0] for r in db.execute(" UNION ".join(selects))}
        if expected != set(checksums):
            raise RuntimeError("归档录音引用不完整")
    rows = [digest(copied) + "  desk.sqlite3"]
    rows.extend(checksums[key] + "  media/" + key for key in sorted(checksums))
    (stage / "manifest").write_text("\n".join(rows) + "\n", encoding="ascii")


def create(day):
    days = STATE / "days"
    with (STATE / ".snapshot-lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        final = days / day
        if final.exists():
            if not (final / "manifest").is_file():
                raise RuntimeError("已有日期目录缺少清单")
        else:
            with tempfile.TemporaryDirectory(dir=days) as tmp:
                stage = Path(tmp) / "snapshot"
                if os.geteuid() == 0:
                    # Run SQLite under its owner, including creation of -wal and -shm.
                    user = pwd.getpwnam("kaikoulian-desk")
                    with tempfile.TemporaryDirectory(dir=DATA / "temp") as live_stage:
                        os.chown(live_stage, user.pw_uid, user.pw_gid)
                        built = Path(live_stage) / "snapshot"
                        subprocess.run([sys.executable, "-IS", str(Path(__file__).resolve()), "build", str(built)],
                                       check=True, user=user.pw_uid, group=user.pw_gid, extra_groups=[])
                        os.rename(built, stage)
                else:
                    build_snapshot(stage)
                os.rename(stage, final)
    update_status()


def serve():
    fields = sys.stdin.buffer.readline(240).decode("ascii").rstrip("\n").split(" ")
    if fields == ["list"]:
        sys.stdout.write("".join(d + "\n" for d in dates()))
        return
    if len(fields) not in (2, 3) or not DAY.fullmatch(fields[1]):
        raise ValueError("Invalid request")
    cmd, day = fields[:2]
    snapshot = STATE / "days" / day
    manifest = snapshot / "manifest"
    if not manifest.is_file():
        raise ValueError("Unknown snapshot")
    if cmd == "manifest" and len(fields) == 2:
        source = manifest
    elif cmd == "file" and len(fields) == 3:
        member = fields[2]
        if member != "desk.sqlite3" and not (member.startswith("media/") and MEDIA.fullmatch(member[6:])):
            raise ValueError("Invalid member")
        source = snapshot / member
    elif cmd == "ack" and len(fields) == 3 and fields[2] == digest(manifest):
        atomic_json(STATE / "receipts" / day, {"verified_at": dt.datetime.now(CLOCK).isoformat(timespec="seconds"), "manifest": fields[2]})
        update_status()
        print("OK")
        return
    else:
        raise ValueError("Invalid request")
    with source.open("rb") as file:
        shutil.copyfileobj(file, sys.stdout.buffer, length=1024 * 1024)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        if sys.argv[1:] == ["snapshot"]:
            create(dt.datetime.now(CLOCK).date().isoformat())
        elif len(sys.argv) == 3 and sys.argv[1] == "build":
            build_snapshot(Path(sys.argv[2]))
        elif sys.argv[1:] == ["serve"]:
            serve()
        else:
            raise ValueError("Invalid operation")
    except Exception as error:
        if sys.argv[1:] == ["serve"]:
            sys.exit("Backup request failed")
        raise
