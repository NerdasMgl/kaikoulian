"""Private, local data store for the interview review desk."""
import fcntl
import hashlib
import logging
import os
import re
import secrets
import sqlite3
import subprocess
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path

from replica import audio_reference_query, transaction
from workflow_schema import EXPERTS, drafts_view, review_view, workspace, setup as setup_workflow

ROLES = ("admin", "uploader", "reviewer")
MAX_AUDIO_BYTES = 32 * 1024 * 1024
AUDIO_MIME = {
    "m4a": "audio/mp4", "wav": "audio/wav", "mp3": "audio/mpeg",
    "aac": "audio/aac", "ogg": "audio/ogg", "webm": "audio/webm", "flac": "audio/flac",
}
MEDIA_KEY = re.compile(r"[a-f0-9]{64}\.(?:" + "|".join(AUDIO_MIME) + r")\Z")
SCHEMA = """
CREATE TABLE IF NOT EXISTS secrets (name TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS questions (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(title, body)
);
CREATE TABLE IF NOT EXISTS answers (
    id INTEGER PRIMARY KEY,
    question_id INTEGER NOT NULL REFERENCES questions(id),
    student TEXT NOT NULL,
    audio TEXT NOT NULL,
    transcript TEXT NOT NULL DEFAULT '',
    transcript_status TEXT NOT NULL DEFAULT 'pending',
    transcript_error TEXT NOT NULL DEFAULT '',
    transcript_checked INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(question_id, student, audio)
);
CREATE INDEX IF NOT EXISTS answers_by_status ON answers(transcript_status, id);
CREATE TABLE IF NOT EXISTS reviews (
    answer_id INTEGER NOT NULL REFERENCES answers(id),
    role TEXT NOT NULL CHECK (role IN ('uploader', 'reviewer')),
    text TEXT NOT NULL,
    audio TEXT,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(answer_id, role)
);
CREATE TABLE IF NOT EXISTS last_ids (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS media_gc (audio TEXT PRIMARY KEY NOT NULL);
CREATE TABLE IF NOT EXISTS withdrawn_reviews (
    answer_id INTEGER NOT NULL REFERENCES answers(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    version TEXT NOT NULL,
    PRIMARY KEY(answer_id, role)
);
CREATE TABLE IF NOT EXISTS deleted_questions (
    question_id INTEGER PRIMARY KEY,
    role TEXT NOT NULL,
    version TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS review_deletions (
    answer_id INTEGER NOT NULL REFERENCES answers(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    operation TEXT NOT NULL,
    version TEXT NOT NULL,
    remaining_version TEXT,
    PRIMARY KEY(answer_id, role)
);
CREATE INDEX IF NOT EXISTS answers_by_audio ON answers(audio);
CREATE INDEX IF NOT EXISTS reviews_by_audio ON reviews(audio);
"""

# These triggers also cover existing databases once initialized. Each version is an opaque
# generation, so deleting and recreating an identical review cannot reuse a confirmation.
REVISION_TRIGGERS = (
    """CREATE TRIGGER IF NOT EXISTS transcript_started AFTER INSERT ON answers BEGIN
           UPDATE answers SET transcript_version=lower(hex(randomblob(16))) WHERE id=NEW.id;
       END""",
    """CREATE TRIGGER IF NOT EXISTS transcript_changed AFTER UPDATE OF transcript,transcript_checked ON answers
       WHEN NEW.transcript IS NOT OLD.transcript OR NEW.transcript_checked IS NOT OLD.transcript_checked BEGIN
           UPDATE answers SET transcript_version=lower(hex(randomblob(16))) WHERE id=NEW.id;
       END""",
    """CREATE TRIGGER IF NOT EXISTS review_withdrawn AFTER DELETE ON reviews BEGIN
           INSERT INTO withdrawn_reviews(answer_id,role,version) VALUES(OLD.answer_id,OLD.role,lower(hex(randomblob(16))))
           ON CONFLICT(answer_id,role) DO UPDATE SET version=excluded.version;
       END""",
    """CREATE TRIGGER IF NOT EXISTS question_inserted AFTER INSERT ON questions BEGIN
           UPDATE last_ids SET value=max(value,NEW.id) WHERE name='questions';
           UPDATE questions SET delete_version=lower(hex(randomblob(16))) WHERE id=NEW.id;
       END""",
    """CREATE TRIGGER IF NOT EXISTS answer_inserted AFTER INSERT ON answers BEGIN
           UPDATE last_ids SET value=max(value,NEW.id) WHERE name='answers';
           UPDATE questions SET delete_version=lower(hex(randomblob(16))) WHERE id=NEW.question_id;
       END""",
    """CREATE TRIGGER IF NOT EXISTS transcript_verified AFTER UPDATE OF transcript,transcript_checked
       ON answers WHEN NEW.transcript_checked=1 AND
       (NEW.transcript IS NOT OLD.transcript OR NEW.transcript_checked IS NOT OLD.transcript_checked) BEGIN
           UPDATE questions SET delete_version=lower(hex(randomblob(16))) WHERE id=NEW.question_id;
       END""",
    """CREATE TRIGGER IF NOT EXISTS answer_removed AFTER DELETE ON answers BEGIN
           INSERT OR IGNORE INTO media_gc(audio) VALUES(OLD.audio);
       END""",
    """CREATE TRIGGER IF NOT EXISTS review_inserted AFTER INSERT ON reviews BEGIN
           UPDATE reviews SET version=lower(hex(randomblob(16))) WHERE answer_id=NEW.answer_id AND role=NEW.role;
           UPDATE questions SET delete_version=lower(hex(randomblob(16)))
           WHERE id=(SELECT question_id FROM answers WHERE id=NEW.answer_id);
       END""",
    """CREATE TRIGGER IF NOT EXISTS review_changed AFTER UPDATE OF text,audio ON reviews
       WHEN NEW.text IS NOT OLD.text OR NEW.audio IS NOT OLD.audio BEGIN
           UPDATE reviews SET version=lower(hex(randomblob(16))) WHERE answer_id=NEW.answer_id AND role=NEW.role;
           UPDATE questions SET delete_version=lower(hex(randomblob(16)))
           WHERE id=(SELECT question_id FROM answers WHERE id=NEW.answer_id);
           INSERT OR IGNORE INTO media_gc(audio) SELECT OLD.audio WHERE OLD.audio IS NOT NULL AND OLD.audio IS NOT NEW.audio;
       END""",
    """CREATE TRIGGER IF NOT EXISTS review_removed AFTER DELETE ON reviews BEGIN
           UPDATE questions SET delete_version=lower(hex(randomblob(16)))
           WHERE id=(SELECT question_id FROM answers WHERE id=OLD.answer_id);
           INSERT OR IGNORE INTO media_gc(audio) SELECT OLD.audio WHERE OLD.audio IS NOT NULL;
       END""",
)


def default_data_dir():
    if os.environ.get("REVIEW_DATA_DIR"):
        return Path(os.environ["REVIEW_DATA_DIR"]).expanduser()
    if sys.platform == "darwin":
        return Path.home() / "Library/Application Support/Kaikoulian/review-desk"
    return Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local/share")) / "kaikoulian/review-desk"


@contextmanager
def connect(folder, *, mode="rw", timeout=15):
    database = (folder / "desk.sqlite3").absolute().as_uri()
    db = sqlite3.connect(database + "?mode=" + mode, uri=True, timeout=timeout)
    db.row_factory = sqlite3.Row
    try:
        db.execute("PRAGMA foreign_keys=ON")
        with db if mode == "ro" else transaction(db, folder):
            yield db
    finally:
        db.close()


def initialize(folder):
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    # Two launchers can initialize a fresh file together. SQLite's journal-mode
    # switch can return SQLITE_BUSY immediately even with a connection timeout.
    with (folder / "initialize.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        return _initialize_locked(folder)


def _initialize_locked(folder):
    (folder / "media").mkdir(exist_ok=True, mode=0o700)
    (folder / "temp").mkdir(exist_ok=True, mode=0o700)
    # An already used desk cannot be initialized from scratch just because its
    # database was moved. Its recordings would otherwise look like unused uploads.
    used = ((folder / "upload.lock").exists() or (folder / "worker.lock").exists()
            or any(MEDIA_KEY.fullmatch(path.name) for path in (folder / "media").iterdir()))
    if used and not (folder / "desk.sqlite3").is_file():
        raise ValueError("原题库文件缺失。请将题库从备份恢复到此目录后重新启动。")
    with connect(folder, mode="rw" if used else "rwc") as db:
        if used:
            tables = {row[0] for row in db.execute("SELECT name FROM sqlite_schema WHERE type='table'")}
            if not {"questions", "answers", "reviews"} <= tables:
                raise ValueError("原题库的表不完整。请从备份恢复题库后重新启动。")
        if db.execute("PRAGMA journal_mode").fetchone()[0] != "wal":
            db.execute("PRAGMA journal_mode=WAL")
        db.executescript(SCHEMA)
        db.execute("BEGIN IMMEDIATE")
        if "created_by" not in {row["name"] for row in db.execute("PRAGMA table_info(questions)")}:
            db.execute("ALTER TABLE questions ADD COLUMN created_by TEXT CHECK(created_by IN ('admin','uploader'))")
        question_columns = {row["name"] for row in db.execute("PRAGMA table_info(questions)")}
        if "legacy_created_by" not in question_columns:
            db.execute("ALTER TABLE questions RENAME COLUMN created_by TO legacy_created_by")
            db.execute("ALTER TABLE questions ADD COLUMN created_by TEXT CHECK(created_by IN ('admin','uploader','reviewer'))")
            db.execute("UPDATE questions SET created_by=legacy_created_by")
        if "previous_version" not in {row["name"] for row in db.execute("PRAGMA table_info(reviews)")}:
            db.execute("ALTER TABLE reviews ADD COLUMN previous_version TEXT")
        for table, column in (("questions", "delete_version"), ("reviews", "version"), ("answers", "transcript_version")):
            if column not in {row["name"] for row in db.execute(f"PRAGMA table_info({table})")}:
                db.execute(f"ALTER TABLE {table} ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")
            db.execute(f"UPDATE {table} SET {column}=lower(hex(randomblob(16))) WHERE {column}=''")
        for table in ("questions", "answers"):
            db.execute(f"INSERT OR IGNORE INTO last_ids VALUES (?,(SELECT coalesce(max(id),0) FROM {table}))", (table,))
        for trigger in REVISION_TRIGGERS:
            db.execute(trigger)
        for name in (*ROLES, "session"):
            db.execute("INSERT OR IGNORE INTO secrets VALUES (?, ?)", (name, secrets.token_urlsafe(32)))
        setup_workflow(db)
        from app_api import init_app_storage
        init_app_storage(db)
        values = dict(db.execute("SELECT name, value FROM secrets WHERE name IN (?,?,?,?)", (*ROLES,"session")))
    collect_audio(folder, recover=True)
    with (folder / "upload.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            pass  # Another service process is still handling an upload in this directory.
        else:
            for path in (folder / "temp").glob("upload-*"):
                if path.suffix[1:] in AUDIO_MIME and path.is_file():
                    try:
                        path.unlink(missing_ok=True)
                    except OSError:
                        logging.exception("Unable to remove unfinished upload")
    return values


def audio_kind(head):
    if head.startswith(b"RIFF") and head[8:12] == b"WAVE":
        return "wav"
    if len(head) >= 12 and head[4:8] == b"ftyp":
        return "m4a"
    if head.startswith(b"\x1aE\xdf\xa3"):
        return "webm"
    if head.startswith(b"OggS"):
        return "ogg"
    if head.startswith(b"fLaC"):
        return "flac"
    if head.startswith(b"ID3"):
        return "mp3"
    if len(head) >= 2 and head[0] == 255 and head[1] & 0xf6 == 0xf0:
        return "aac"
    if len(head) >= 2 and head[0] == 255 and head[1] & 0xe0 == 0xe0:
        return "mp3"
    raise ValueError("无法识别这份录音，请选择 M4A、MP3、WAV、AAC、WebM、OGG 或 FLAC 音频。")


@contextmanager
def receive_audio(upload, folder):
    if upload is None:
        raise ValueError("请选择一份录音。")
    head = upload.stream.read(4096)
    if not head:
        raise ValueError("这份录音是空文件。")
    kind = audio_kind(head)
    digest = hashlib.sha256()
    with (folder / "upload.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_SH)
        with tempfile.NamedTemporaryFile(dir=folder / "temp", prefix="upload-", suffix="." + kind,
                                         delete=False) as file:
            path = Path(file.name)
            try:
                size = 0
                chunk = head
                while chunk:
                    size += len(chunk)
                    if size > MAX_AUDIO_BYTES:
                        raise ValueError("单份录音最多支持 32 MB。")
                    file.write(chunk)
                    digest.update(chunk)
                    chunk = upload.stream.read(256 * 1024)
                file.flush()
                os.fsync(file.fileno())
                yield path, digest.hexdigest() + "." + kind
            finally:
                path.unlink(missing_ok=True)


def keep_audio(folder, temporary, key):
    destination = folder / "media" / key
    # Atomic replacement also repairs a damaged copy when the same audio is re-uploaded.
    os.replace(temporary, destination)
    # Flush the directory entry before committing a database row that refers to it.
    directory = os.open(destination.parent, os.O_RDONLY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def collect_audio(folder, recover=False):
    # Unlink only after the deleting transaction committed. The same SQLite writer
    # lock covers media publication, reference checks and unlinking in every process.
    try:
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            if recover:
                # A process can die after linking a complete new upload and before
                # committing its first reference. Recover these files on startup.
                db.executemany("INSERT OR IGNORE INTO media_gc VALUES (?)",
                               ((path.name,) for path in (folder / "media").iterdir()
                                if MEDIA_KEY.fullmatch(path.name) and path.is_file() and not path.is_symlink()))
            reference_query = audio_reference_query(db)
            for (key,) in db.execute("SELECT audio FROM media_gc").fetchall():
                used = db.execute("SELECT 1 FROM (" + reference_query + ") WHERE audio=? LIMIT 1",(key,)).fetchone()
                if not used and MEDIA_KEY.fullmatch(key):
                    try:
                        (folder / "media" / key).unlink(missing_ok=True)
                    except OSError:
                        logging.exception("Could not release unused recording")
                        continue
                db.execute("DELETE FROM media_gc WHERE audio=?", (key,))
    except sqlite3.OperationalError:
        # The committed queue remains available to the next collector.
        logging.exception("Recording cleanup deferred")


def validate_audio(path):
    """Confirm an uploaded recording decodes to actual audio samples."""
    import imageio_ffmpeg

    # This probes audio, independent of transcription, language, silence or total duration.
    command = [imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-v", "error",
               "-protocol_whitelist", "file", "-format_whitelist", "matroska,mov,wav,ogg,mp3,flac,aac",
               "-i", str(path), "-map", "0:a:0", "-t", "0.25", "-ac", "1", "-ar", "16000",
               "-f", "s16le", "pipe:1"]
    try:
        result = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=15)
    except subprocess.TimeoutExpired:
        raise ValueError("读取录音超时，请检查录音后重试。") from None
    if result.returncode or not result.stdout:
        raise ValueError("这份文件没有可播放的录音，请重新录制或选择其他音频。")


def state(folder, role, script_root=""):
    with connect(folder) as db:
        db.execute("BEGIN")
        questions = {}
        for row in db.execute("SELECT * FROM questions ORDER BY id"):
            can_manage = role in ROLES
            question = {key: row[key] for key in ("id", "title", "body", "created_at", "category")}
            question.update(answers=[], can_delete=can_manage, can_classify=can_manage)
            if can_manage:
                question["delete_version"] = row["delete_version"]
            questions[row["id"]] = question
        answers = {}
        for row in db.execute("SELECT * FROM answers ORDER BY id"):
            answer = {key: row[key] for key in ("id", "student", "transcript", "transcript_status",
                                               "transcript_error", "created_at")}
            answer.update(audio_url=f"{script_root}/media/{role}/answer/{row['id']}",
                          transcript_checked=bool(row["transcript_checked"]), reviews=[])
            answer.update(rubric_id=row["rubric_id"], unlocked=False, originals=[], draft=None,
                          recording_version=row["recording_version"])
            if role in ROLES:
                answer["transcript_version"] = row["transcript_version"]
            if role != "admin":
                answer["review_version"] = ""
            questions[row["question_id"]]["answers"].append(answer)
            answers[row["id"]] = answer
        counts = {expert: {"total":len(answers),"submitted":0,"drafts":0} for expert in EXPERTS}
        visible = {r[0] for r in db.execute("SELECT answer_id FROM reviews GROUP BY answer_id HAVING count(*)=2")}
        for aid in visible:
            answers[aid]["unlocked"] = True
        if role in EXPERTS:
            for row in db.execute("SELECT answer_id,version FROM withdrawn_reviews WHERE role=?",(role,)):
                answers[row["answer_id"]]["review_version"] = row["version"]
        for table, target in (("reviews","reviews"),("original_reviews","originals")):
            for row in db.execute("SELECT * FROM "+table+" ORDER BY answer_id, role"):
                aid, owner = row["answer_id"], row["role"]
                if table == "reviews":
                    counts[owner]["submitted"] += 1
                    if role == owner:
                        answers[aid]["review_version"] = row["version"]
                if role == "admin" or owner == role or aid in visible:
                    answers[aid][target].append(review_view(row, role, script_root, table == "original_reviews"))
        for row in db.execute("SELECT * FROM review_drafts WHERE audio IS NOT NULL OR text!=''"):
            counts[row["role"]]["drafts"] += 1
            if row["role"] == role:
                answers[row["answer_id"]]["draft"] = drafts_view(row,role,script_root)
        result={"role":role,"questions":list(questions.values())}
        if role in EXPERTS:
            result.update(progress=counts[role],workspace=workspace(db,role))
        else:
            result["role_progress"]=counts
    return result
