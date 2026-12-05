"""Editorial records are separate from earlier blind-review data."""
TABLES = """
CREATE TABLE IF NOT EXISTS editorial_inbox (
 id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, external_id TEXT NOT NULL,
 source TEXT NOT NULL, raw TEXT NOT NULL, question_id INTEGER REFERENCES questions(id) ON DELETE SET NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(agent,external_id));
CREATE TABLE IF NOT EXISTS editorial_sort_jobs (
 receipt INTEGER PRIMARY KEY REFERENCES editorial_inbox(id) ON DELETE CASCADE,
 status TEXT NOT NULL DEFAULT 'pending', claim TEXT, started INTEGER,
 title TEXT, category TEXT, model TEXT, error TEXT);
CREATE TABLE IF NOT EXISTS editorial_receipt_aliases (
 agent TEXT NOT NULL, external_id TEXT NOT NULL, raw TEXT NOT NULL,
 receipt INTEGER NOT NULL REFERENCES editorial_inbox(id) ON DELETE CASCADE,
 PRIMARY KEY(agent,external_id));
CREATE TABLE IF NOT EXISTS editorial_books (
 question_id INTEGER PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE,
 app_key TEXT UNIQUE NOT NULL, topic TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS editorial_revisions (
 id INTEGER PRIMARY KEY AUTOINCREMENT, question_id INTEGER NOT NULL REFERENCES editorial_books(question_id) ON DELETE CASCADE,
 previous_id INTEGER REFERENCES editorial_revisions(id), rubric TEXT NOT NULL, author TEXT NOT NULL,
 basis TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS editorial_revision_question ON editorial_revisions(question_id,id);
CREATE TABLE IF NOT EXISTS editorial_baselines (
 question_id INTEGER PRIMARY KEY REFERENCES editorial_books(question_id) ON DELETE CASCADE,
 revision INTEGER UNIQUE REFERENCES editorial_revisions(id) ON DELETE CASCADE,
 model TEXT NOT NULL, supplement TEXT,
 CHECK ((revision IS NULL) <> (supplement IS NULL)));
CREATE TABLE IF NOT EXISTS editorial_simulations (
 id INTEGER PRIMARY KEY AUTOINCREMENT, question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
 question TEXT NOT NULL, transcript TEXT NOT NULL, audio TEXT NOT NULL, model TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(question_id,question));
CREATE TABLE IF NOT EXISTS editorial_trials (
 id INTEGER PRIMARY KEY AUTOINCREMENT, revision INTEGER NOT NULL REFERENCES editorial_revisions(id) ON DELETE CASCADE,
 answer_id INTEGER NOT NULL, question TEXT NOT NULL, category TEXT NOT NULL, transcript TEXT NOT NULL, audio TEXT NOT NULL,
 model TEXT NOT NULL, before_output TEXT, after_output TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(revision,answer_id,transcript,audio,question,category));
CREATE TABLE IF NOT EXISTS editorial_opinions (
 id INTEGER PRIMARY KEY AUTOINCREMENT, trial INTEGER NOT NULL REFERENCES editorial_trials(id) ON DELETE CASCADE,
 person TEXT NOT NULL, name TEXT NOT NULL, text TEXT NOT NULL, audio TEXT,
 operation_id TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(person,trial,operation_id));
CREATE TABLE IF NOT EXISTS editorial_experts (
 id INTEGER PRIMARY KEY AUTOINCREMENT, question_id INTEGER NOT NULL REFERENCES editorial_books(question_id) ON DELETE CASCADE,
 name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS editorial_verdicts (
 revision INTEGER NOT NULL REFERENCES editorial_revisions(id) ON DELETE CASCADE,
 person TEXT NOT NULL, name TEXT NOT NULL, decision TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(revision,person));
CREATE TABLE IF NOT EXISTS editorial_feedback_basis (revision INTEGER NOT NULL REFERENCES editorial_revisions(id) ON DELETE CASCADE, feedback_id INTEGER NOT NULL, transcript TEXT NOT NULL, PRIMARY KEY(revision,feedback_id));
CREATE TABLE IF NOT EXISTS editorial_preparation_jobs (
 id INTEGER PRIMARY KEY AUTOINCREMENT, question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
 kind TEXT NOT NULL, job_key TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', step TEXT NOT NULL DEFAULT '排队中',
 revision INTEGER REFERENCES editorial_revisions(id) ON DELETE CASCADE, trial INTEGER REFERENCES editorial_trials(id) ON DELETE CASCADE,
 result_revision INTEGER REFERENCES editorial_revisions(id) ON DELETE CASCADE, result_trial INTEGER REFERENCES editorial_trials(id) ON DELETE CASCADE,
 payload TEXT NOT NULL DEFAULT '{}', error TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(question_id,kind,job_key));
CREATE INDEX IF NOT EXISTS editorial_job_queue ON editorial_preparation_jobs(status,kind,id);
CREATE TABLE IF NOT EXISTS editorial_validations (
 revision INTEGER PRIMARY KEY REFERENCES editorial_revisions(id) ON DELETE CASCADE,
 trial INTEGER NOT NULL UNIQUE REFERENCES editorial_trials(id) ON DELETE CASCADE,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS editorial_validation_votes (
 trial INTEGER NOT NULL REFERENCES editorial_validations(trial) ON DELETE CASCADE,
 person TEXT NOT NULL, name TEXT NOT NULL, decision TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(trial,person));
CREATE TABLE IF NOT EXISTS editorial_videos (key TEXT PRIMARY KEY, content BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS question_releases (
 id INTEGER PRIMARY KEY AUTOINCREMENT, question_id INTEGER NOT NULL, app_key TEXT NOT NULL,
 version INTEGER NOT NULL, revision INTEGER UNIQUE NOT NULL REFERENCES editorial_revisions(id),
 title TEXT NOT NULL, body TEXT NOT NULL, category TEXT NOT NULL, topic TEXT NOT NULL, rubric TEXT NOT NULL,
 source TEXT NOT NULL, video_key TEXT NOT NULL REFERENCES editorial_videos(key),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(app_key,version));
"""


def setup(db):
    for statement in TABLES.split(";"):
        if statement.strip():
            db.execute(statement)
    db.execute("""INSERT OR IGNORE INTO editorial_sort_jobs(receipt)
                  SELECT id FROM editorial_inbox WHERE question_id IS NULL""")
    trial_columns = {row[1] for row in db.execute("PRAGMA table_info(editorial_trials)")}
    if "before_model" not in trial_columns:
        db.execute("ALTER TABLE editorial_trials ADD COLUMN before_model TEXT")
    if "simulation_id" not in trial_columns:
        db.execute("""ALTER TABLE editorial_trials ADD COLUMN simulation_id INTEGER
                      REFERENCES editorial_simulations(id) ON DELETE CASCADE""")
    if "judgment" not in {row[1] for row in db.execute("PRAGMA table_info(editorial_opinions)")}:
        db.execute("ALTER TABLE editorial_opinions ADD COLUMN judgment TEXT")
    for table in ("editorial_opinions", "editorial_trials", "editorial_simulations"):
        db.execute(f"""CREATE TRIGGER IF NOT EXISTS {table}_audio_gc AFTER DELETE ON {table}
           WHEN OLD.audio IS NOT NULL BEGIN INSERT OR IGNORE INTO media_gc(audio) VALUES(OLD.audio); END""")
