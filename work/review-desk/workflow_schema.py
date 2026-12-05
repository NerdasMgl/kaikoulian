"""Review workflow tables and migration for existing local desks."""

from pathlib import Path

from round_schema import TABLES as ROUND_TABLES

CATEGORIES = ("综合分析", "人际关系", "应急应变", "计划组织", "特殊题型")
EXPERTS = ("uploader", "reviewer")
TABLES = """
CREATE TABLE IF NOT EXISTS rubric_versions (
 id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, body TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('draft','published')), base_id INTEGER REFERENCES rubric_versions(id),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, published_at TEXT);
CREATE TABLE IF NOT EXISTS rubric_settings (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1), current_id INTEGER NOT NULL REFERENCES rubric_versions(id));
CREATE TABLE IF NOT EXISTS deleted_answer_recordings (
 answer_id INTEGER PRIMARY KEY, role TEXT NOT NULL, version TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS review_drafts (
 answer_id INTEGER NOT NULL REFERENCES answers(id) ON DELETE CASCADE, role TEXT NOT NULL,
 text TEXT NOT NULL DEFAULT '', audio TEXT, version TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(answer_id,role));
CREATE TABLE IF NOT EXISTS draft_receipts (
 answer_id INTEGER NOT NULL REFERENCES answers(id) ON DELETE CASCADE, role TEXT NOT NULL,
 draft_version TEXT NOT NULL, review_version TEXT NOT NULL, PRIMARY KEY (answer_id,role));
CREATE TABLE IF NOT EXISTS original_reviews (
 answer_id INTEGER NOT NULL REFERENCES answers(id) ON DELETE CASCADE, role TEXT NOT NULL,
 text TEXT NOT NULL, audio TEXT, version TEXT NOT NULL, updated_at TEXT NOT NULL, legacy INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(answer_id,role));
CREATE TABLE IF NOT EXISTS workspaces (
 role TEXT PRIMARY KEY, section TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '', question_category TEXT NOT NULL DEFAULT '',
 question_id INTEGER REFERENCES questions(id) ON DELETE SET NULL, answer_id INTEGER REFERENCES answers(id) ON DELETE SET NULL,
 question_body TEXT NOT NULL DEFAULT '', student TEXT NOT NULL DEFAULT '', version TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS rubric_suggestions (
 id INTEGER PRIMARY KEY AUTOINCREMENT, answer_id INTEGER NOT NULL REFERENCES answers(id) ON DELETE CASCADE,
 role TEXT NOT NULL, rubric_id INTEGER NOT NULL REFERENCES rubric_versions(id),
 text TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS model_runs (
 id INTEGER PRIMARY KEY AUTOINCREMENT, answer_id INTEGER NOT NULL REFERENCES answers(id) ON DELETE CASCADE,
 question TEXT NOT NULL, student TEXT NOT NULL, transcript TEXT NOT NULL,
 old_id INTEGER NOT NULL REFERENCES rubric_versions(id), new_id INTEGER NOT NULL REFERENCES rubric_versions(id),
 model TEXT NOT NULL, old_output TEXT NOT NULL, new_output TEXT NOT NULL, originals TEXT NOT NULL,
 verdict TEXT NOT NULL DEFAULT '待议', note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS drafts_by_audio ON review_drafts(audio);
CREATE INDEX IF NOT EXISTS originals_by_audio ON original_reviews(audio);
"""


def setup(db):
    for ddl in (TABLES + ROUND_TABLES).split(";"):
        if ddl.strip():
            db.execute(ddl)
    if "question_category" not in {r[1] for r in db.execute("PRAGMA table_info(workspaces)")}:
        db.execute("ALTER TABLE workspaces ADD COLUMN question_category TEXT NOT NULL DEFAULT ''")
        db.execute("UPDATE workspaces SET question_category=category WHERE question_body!=''")
    current = db.execute("SELECT current_id FROM rubric_settings").fetchone()
    if not current:
        body = Path(__file__).with_name("initial-rubric.txt").read_text(encoding="utf-8")
        initial = db.execute(
            """INSERT INTO rubric_versions(title,body,status,published_at)
                             VALUES(?,?,'published',CURRENT_TIMESTAMP)""",
            ("结构化面试专业评分细则", body),
        ).lastrowid
        db.execute("INSERT INTO rubric_settings VALUES(1,?)", (initial,))
    for table, definitions in (
        ("questions", ("category TEXT NOT NULL DEFAULT ''",)),
        (
            "answers",
            (
                "rubric_id INTEGER REFERENCES rubric_versions(id)",
                "ever_unlocked INTEGER NOT NULL DEFAULT 0",
                "recording_version TEXT NOT NULL DEFAULT ''",
            ),
        ),
    ):
        columns = {r[1] for r in db.execute("PRAGMA table_info(" + table + ")")}
        for definition in definitions:
            if definition.split()[0] not in columns:
                db.execute("ALTER TABLE " + table + " ADD COLUMN " + definition)
    # A historical answer can have no recorded rubric. Only new submissions
    # acquire the current rubric, through the insert trigger below.
    db.execute(
        """UPDATE answers SET recording_version=lower(hex(randomblob(16))) WHERE recording_version=''"""
    )
    db.execute("""INSERT OR IGNORE INTO original_reviews(answer_id,role,text,audio,version,updated_at,legacy)
               SELECT answer_id,role,text,audio,version,updated_at,1 FROM reviews""")
    db.execute("""UPDATE answers SET ever_unlocked=1 WHERE ever_unlocked=0 AND id IN
               (SELECT answer_id FROM reviews GROUP BY answer_id HAVING count(*)=2)""")
    db.execute("""CREATE TRIGGER IF NOT EXISTS answer_workflow_defaults AFTER INSERT ON answers BEGIN
               UPDATE answers SET rubric_id=(SELECT current_id FROM rubric_settings),
               recording_version=lower(hex(randomblob(16))) WHERE id=NEW.id; END""")
    for table in ("review_drafts", "original_reviews"):
        for event, condition in (
            ("delete", "OLD.audio IS NOT NULL"),
            ("update of audio", "OLD.audio IS NOT NULL AND OLD.audio IS NOT NEW.audio"),
        ):
            suffix = event.split()[0]
            db.execute(f"""CREATE TRIGGER IF NOT EXISTS {table}_{suffix}_gc AFTER {event} ON {table}
                       WHEN {condition} BEGIN INSERT OR IGNORE INTO media_gc(audio) VALUES(OLD.audio); END""")
    for table in ("review_drafts", "rubric_suggestions", "model_runs"):
        for event in ("INSERT", "UPDATE"):
            db.execute(f"""CREATE TRIGGER IF NOT EXISTS guard_delete_{table}_{event} AFTER {event} ON {table} BEGIN
                       UPDATE questions SET delete_version=lower(hex(randomblob(16)))
                       WHERE id=(SELECT question_id FROM answers WHERE id=NEW.answer_id); END""")
    db.execute("""CREATE TRIGGER IF NOT EXISTS replaced_answer_audio AFTER UPDATE OF audio ON answers
               WHEN OLD.audio IS NOT NEW.audio BEGIN INSERT OR IGNORE INTO media_gc(audio) VALUES(OLD.audio);
               UPDATE questions SET delete_version=lower(hex(randomblob(16))) WHERE id=NEW.question_id; END""")


def workspace(db, role):
    row = db.execute(
        """SELECT category,question_category,question_id,answer_id,section,question_body,student,version
                     FROM workspaces WHERE role=?""",
        (role,),
    ).fetchone()
    return (
        dict(row)
        if row
        else dict(
            category="",
            question_category="",
            question_id=None,
            answer_id=None,
            section="",
            question_body="",
            student="",
            version="",
        )
    )


def drafts_view(row, role, prefix):
    if not row:
        return None
    url = f"{prefix}/media/{role}/draft/{row['answer_id']}?v={row['audio']}" if row["audio"] else None
    return {"text": row["text"], "audio_url": url, "version": row["version"]}


def review_view(row, view_role, prefix, original=False):
    kind = "original" if original else "review"
    url = (
        f"{prefix}/media/{view_role}/{kind}/{row['answer_id']}/{row['role']}?v={row['audio']}"
        if row["audio"]
        else None
    )
    result = dict(
        role=row["role"],
        text=row["text"],
        updated_at=row["updated_at"],
        version=row["version"],
        audio_url=url,
    )
    if original:
        result["legacy"] = bool(row["legacy"])
    return result
