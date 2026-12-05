"""Durable intake batches, per-source deliveries, and the review-to-preparation barrier."""
import json
import time
from hashlib import sha256
from urllib.parse import urlsplit

from flask import abort

from collection_api import canonical_body, receipt_body


def now():
    return int(time.time())


def digest(body):
    return sha256(canonical_body(body).encode()).hexdigest()


def prepare(db):
    db.execute("""CREATE TABLE IF NOT EXISTS editorial_batches(
        id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, agent TEXT NOT NULL,
        batch_key TEXT NOT NULL, started INTEGER NOT NULL, finished INTEGER, status TEXT NOT NULL,
        error TEXT NOT NULL DEFAULT '', attempt INTEGER NOT NULL DEFAULT 1, processed INTEGER,
        tracked INTEGER NOT NULL DEFAULT 1, checked INTEGER, old_added INTEGER, old_duplicates INTEGER,
        UNIQUE(kind,agent,batch_key))""")
    db.execute("""CREATE TABLE IF NOT EXISTS editorial_batch_attempts(
        batch INTEGER NOT NULL REFERENCES editorial_batches(id), attempt INTEGER NOT NULL,
        started INTEGER NOT NULL, finished INTEGER, status TEXT NOT NULL, error TEXT NOT NULL DEFAULT '',
        PRIMARY KEY(batch,attempt))""")
    db.execute("""CREATE TABLE IF NOT EXISTS editorial_deliveries(
        id INTEGER PRIMARY KEY AUTOINCREMENT, batch INTEGER REFERENCES editorial_batches(id),
        item_key TEXT NOT NULL, receipt INTEGER NOT NULL REFERENCES editorial_inbox(id) ON DELETE CASCADE,
        agent TEXT NOT NULL, external_id TEXT NOT NULL, source TEXT NOT NULL,
        source_url TEXT, source_kind TEXT, category TEXT, version TEXT, title TEXT,
        received INTEGER NOT NULL, duplicate INTEGER, UNIQUE(batch,item_key))""")
    db.execute("""CREATE UNIQUE INDEX IF NOT EXISTS editorial_unbatched_delivery
                  ON editorial_deliveries(agent,external_id) WHERE batch IS NULL""")
    db.execute("CREATE INDEX IF NOT EXISTS editorial_delivery_receipt ON editorial_deliveries(receipt,duplicate)")
    db.execute("CREATE INDEX IF NOT EXISTS editorial_delivery_identity ON editorial_deliveries(agent,external_id)")
    db.execute("CREATE INDEX IF NOT EXISTS editorial_delivery_date ON editorial_deliveries(received,agent)")
    db.execute("CREATE INDEX IF NOT EXISTS editorial_batch_date ON editorial_batches(started,agent)")
    db.execute("""CREATE TABLE IF NOT EXISTS editorial_receipt_reviews(
        receipt INTEGER PRIMARY KEY REFERENCES editorial_inbox(id) ON DELETE CASCADE, decision TEXT NOT NULL,
        category TEXT, title TEXT, reason TEXT NOT NULL, actor TEXT NOT NULL, version TEXT,
        decided INTEGER NOT NULL,created_question INTEGER NOT NULL DEFAULT 0)""")
    if "created_question" not in {r[1] for r in db.execute("PRAGMA table_info(editorial_receipt_reviews)")}:
        db.execute("ALTER TABLE editorial_receipt_reviews ADD COLUMN created_question INTEGER NOT NULL DEFAULT 0")
    db.execute("CREATE INDEX IF NOT EXISTS editorial_inbox_question ON editorial_inbox(question_id)")
    db.execute("""CREATE TABLE IF NOT EXISTS editorial_review_reasons(
        receipt INTEGER PRIMARY KEY REFERENCES editorial_inbox(id) ON DELETE CASCADE, reason TEXT NOT NULL)""")
    db.execute("""CREATE TABLE IF NOT EXISTS editorial_auto_labels(
        question_id INTEGER PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE)""")
    db.execute("""CREATE TABLE IF NOT EXISTS editorial_category_changes(
        id INTEGER PRIMARY KEY, question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
        old_category TEXT NOT NULL, category TEXT NOT NULL, changed INTEGER NOT NULL)""")
    db.execute("""CREATE INDEX IF NOT EXISTS editorial_changes_by_question
                  ON editorial_category_changes(question_id,id)""")
    db.execute("""CREATE TRIGGER IF NOT EXISTS editorial_track_category AFTER UPDATE OF category ON questions
        WHEN NEW.category IS NOT OLD.category BEGIN
        INSERT INTO editorial_category_changes(question_id,old_category,category,changed)
        VALUES(NEW.id,OLD.category,NEW.category,unixepoch());
        DELETE FROM editorial_auto_labels WHERE question_id=NEW.id; END""")
    db.execute("""CREATE TABLE IF NOT EXISTS editorial_receipt_stems(
        digest TEXT PRIMARY KEY, receipt INTEGER NOT NULL REFERENCES editorial_inbox(id) ON DELETE CASCADE)""")
    db.execute("""CREATE TABLE IF NOT EXISTS editorial_question_stems(
        question_id INTEGER PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE, digest TEXT)""")
    db.execute("CREATE INDEX IF NOT EXISTS editorial_question_digest ON editorial_question_stems(digest,question_id)")
    db.execute("""CREATE TRIGGER IF NOT EXISTS editorial_new_stem AFTER INSERT ON questions BEGIN
                  INSERT INTO editorial_question_stems(question_id) VALUES(NEW.id); END""")
    db.execute("""CREATE TRIGGER IF NOT EXISTS editorial_changed_stem AFTER UPDATE OF body ON questions BEGIN
                  UPDATE editorial_question_stems SET digest=NULL WHERE question_id=NEW.id; END""")
    db.execute("CREATE TABLE IF NOT EXISTS editorial_batch_migrations(name TEXT PRIMARY KEY)")
    if not db.execute("SELECT 1 FROM editorial_batch_migrations WHERE name='receipts'").fetchone():
        db.execute("INSERT OR IGNORE INTO editorial_question_stems(question_id) SELECT id FROM questions")
        for row in db.execute("SELECT id,raw,unixepoch(created_at) received FROM editorial_inbox ORDER BY id"):
            raw = json.loads(row["raw"])
            db.execute("INSERT OR IGNORE INTO editorial_receipt_stems VALUES(?,?)", (digest(receipt_body(raw)),row["id"]))
            # The old receipt logs neither batch membership nor a duplicate outcome.
            delivery(db,raw,row["id"],None,raw["external_id"],None,row["received"])
        db.execute("INSERT INTO editorial_batch_migrations VALUES('receipts')")
    if not db.execute("SELECT 1 FROM editorial_batch_migrations WHERE name='undated_aliases'").fetchone():
        for row in db.execute("""SELECT a.receipt,a.raw FROM editorial_receipt_aliases a WHERE NOT EXISTS
                (SELECT 1 FROM editorial_deliveries d WHERE d.agent=a.agent AND d.external_id=a.external_id)"""):
            raw=json.loads(row["raw"])
            # These older alternate sources carry no timestamp. Zero is the internal unknown marker.
            delivery(db,raw,row["receipt"],None,raw["external_id"],1,0)
        db.execute("INSERT INTO editorial_batch_migrations VALUES('undated_aliases')")


def migrate_collection(db, agent):
    # Older collection runs recorded totals and times, but never a list of members.
    db.execute("""INSERT OR IGNORE INTO editorial_batches
        (kind,agent,batch_key,started,finished,status,error,tracked,checked,old_added,old_duplicates)
        SELECT 'builtin',?,cast(id AS text),started,finished,status,error,0,checked,added,duplicates
        FROM collection_runs c WHERE NOT EXISTS (SELECT 1 FROM editorial_batches b
        WHERE b.kind='builtin' AND b.agent=? AND b.batch_key=cast(c.id AS text))""", (agent,agent))


def question_match(db, body):
    while missing := db.execute("""SELECT q.id,q.body FROM editorial_question_stems s
            JOIN questions q ON q.id=s.question_id WHERE s.digest IS NULL LIMIT 256""").fetchall():
        db.executemany("UPDATE editorial_question_stems SET digest=? WHERE question_id=?",
                       ((digest(row["body"]),row["id"]) for row in missing))
    return db.execute("""SELECT q.id,q.title,q.body,q.category FROM editorial_question_stems s
        JOIN questions q ON q.id=s.question_id WHERE s.digest=? ORDER BY s.question_id LIMIT 1""",
                      (digest(body),)).fetchone()


def batch_row(db, bid):
    row = db.execute("SELECT * FROM editorial_batches WHERE id=?", (bid,)).fetchone()
    if not row:
        abort(404, description="找不到这批题。")
    return row


def start(db, kind, agent, key, *, when=None, retry_of=None):
    stamp = now() if when is None else when
    row = db.execute("SELECT * FROM editorial_batches WHERE kind=? AND agent=? AND batch_key=?",
                     (kind,agent,key)).fetchone()
    if row is not None:
        if retry_of is None or row["attempt"] == retry_of + 1:
            return row
        if row["attempt"] != retry_of or row["status"] != "failed":
            abort(409, description="本次尝试的状态已变化，请重新读取批次。")
        db.execute("UPDATE editorial_batches SET attempt=attempt+1,finished=NULL,status='running',error='' WHERE id=?",
                   (row["id"],))
        bid, attempt = row["id"], retry_of + 1
    else:
        if retry_of is not None:
            abort(409, description="找不到要重试的上次尝试。")
        bid = db.execute("""INSERT INTO editorial_batches(kind,agent,batch_key,started,status)
                            VALUES(?,?,?,?,'running')""", (kind,agent,key,stamp)).lastrowid
        attempt = 1
    db.execute("INSERT INTO editorial_batch_attempts(batch,attempt,started,status) VALUES(?,?,?,'running')",
               (bid,attempt,stamp))
    return batch_row(db,bid)


def finish(db, batch, attempt, status, error="", checked=None, *, when=None):
    if batch["attempt"] != attempt:
        abort(409, description="这批题已开始另一次尝试，请核对尝试编号。")
    if batch["status"] != "running":
        if batch["status"] == status and batch["error"] == error:
            return
        abort(409, description="这批题已有其他结束记录。")
    stamp = now() if when is None else when
    db.execute("UPDATE editorial_batches SET status=?,error=?,finished=?,checked=? WHERE id=?",
               (status,error,stamp,checked,batch["id"]))
    db.execute("UPDATE editorial_batch_attempts SET status=?,error=?,finished=? WHERE batch=? AND attempt=?",
               (status,error,stamp,batch["id"],attempt))
    finish_review(db, batch["id"])


def finish_review(db, bid):
    batch = batch_row(db,bid)
    if batch["processed"] is not None or not batch["tracked"] or batch["status"] not in ("done","partial"):
        return
    if db.execute("""SELECT 1 FROM editorial_deliveries d LEFT JOIN editorial_receipt_reviews r ON r.receipt=d.receipt
                     WHERE d.batch=? AND d.duplicate=0 AND r.receipt IS NULL LIMIT 1""", (bid,)).fetchone():
        return
    qids = db.execute("""SELECT DISTINCT i.question_id FROM editorial_deliveries d JOIN editorial_inbox i ON i.id=d.receipt
             JOIN editorial_receipt_reviews r ON r.receipt=d.receipt WHERE d.batch=? AND d.duplicate=0
             AND r.decision IN ('manual','auto') AND r.created_question=1 AND i.question_id IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM editorial_revisions existing WHERE existing.question_id=i.question_id)""",
                      (bid,)).fetchall()
    if qids:
        from editorial_preparation import enqueue_question
        for (qid,) in qids:
            enqueue_question(db,qid)
    db.execute("UPDATE editorial_batches SET processed=? WHERE id=?", (now(),bid))


def waiting_for_batch_sql(question="q.id"):
    """The argument is a caller-owned SQL column reference or a bound placeholder."""
    return f"""(EXISTS (SELECT 1 FROM editorial_inbox wi
        JOIN editorial_receipt_reviews wr ON wr.receipt=wi.id AND wr.created_question=1
        JOIN editorial_deliveries wd ON wd.receipt=wi.id AND wd.duplicate=0
        JOIN editorial_batches wb ON wb.id=wd.batch AND wb.processed IS NULL
        WHERE wi.question_id={question} AND wr.decision IN ('auto','manual'))
        AND NOT EXISTS (SELECT 1 FROM editorial_revisions wv WHERE wv.question_id={question})
        AND NOT EXISTS (SELECT 1 FROM editorial_preparation_jobs wp WHERE wp.question_id={question}))"""


def waiting_for_batch(db,qid):
    return bool(db.execute("SELECT "+waiting_for_batch_sql(":qid"),{"qid":qid}).fetchone()[0])


def delivery(db, raw, rid, bid, item_key, duplicate, stamp=None):
    return db.execute("""INSERT INTO editorial_deliveries(batch,item_key,receipt,agent,external_id,source,source_url,
        source_kind,category,version,title,received,duplicate) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (bid,item_key,rid,raw["agent"],raw["external_id"],raw["source"],raw.get("source_url"),raw.get("source_kind"),
         raw.get("category"),raw.get("classification_version"),raw.get("title"),now() if stamp is None else stamp,
         duplicate)).lastrowid


def register(db, raw, *, batch=None, attempt=None, item_key=None, builtin=False):
    """An item key identifies one delivery; the original receipt identifies one question stem."""
    from editorial_classification import record_fresh_guess
    identity = raw["agent"], raw["external_id"]
    key = item_key or identity[1]
    bid = batch["id"] if batch else None
    encoded = json.dumps(raw,ensure_ascii=False,sort_keys=True)
    existing = db.execute("""SELECT id,raw FROM editorial_inbox WHERE agent=? AND external_id=?
         UNION ALL SELECT receipt,raw FROM editorial_receipt_aliases WHERE agent=? AND external_id=?""",
                          identity+identity).fetchone()
    if existing and not builtin and existing["raw"] != encoded:
        abort(409, description="这个来源编号已对应另一份内容，请核对编号。")
    if bid is None:
        prior = db.execute("""SELECT receipt,duplicate FROM editorial_deliveries WHERE batch IS NULL
                              AND agent=? AND external_id=?""", identity).fetchone()
    else:
        prior = db.execute("SELECT receipt,duplicate FROM editorial_deliveries WHERE batch=? AND item_key=?",
                           (bid,key)).fetchone()
    if prior:
        return prior["receipt"], prior["duplicate"], False
    if batch and (batch["status"] != "running" or batch["attempt"] != attempt):
        abort(409, description="这次搜题已经结束，不能再加新题。请检查批次和尝试编号。")
    version = raw.get("classification_version")
    if version:
        from workflow_schema import CATEGORIES
        if raw.get("category") not in CATEGORIES or not db.execute(
                "SELECT 1 FROM editorial_classification_versions WHERE version=?", (version,)).fetchone():
            abort(400, description="请先读取工作台分类说明，再投递有效的题型及版本。")
    duplicate = True
    if existing:
        rid = existing["id"]
    else:
        body = receipt_body(raw)
        stem = digest(body)
        match = db.execute("SELECT receipt FROM editorial_receipt_stems WHERE digest=?", (stem,)).fetchone()
        if match:
            rid = match["receipt"]
            db.execute("INSERT INTO editorial_receipt_aliases(agent,external_id,raw,receipt) VALUES(?,?,?,?)",
                       (*identity,encoded,rid))
        else:
            original = question_match(db,body)
            duplicate = original is not None
            rid = db.execute("""INSERT INTO editorial_inbox(agent,external_id,source,raw,question_id) VALUES(?,?,?,?,?)""",
                             (*identity,raw["source"],encoded,original["id"] if original else None)).lastrowid
            db.execute("INSERT INTO editorial_receipt_stems VALUES(?,?)", (stem,rid))
            if not duplicate:
                if version:
                    record_fresh_guess(db,rid,"agent",raw["category"],version,body)
                db.execute("INSERT INTO editorial_sort_jobs(receipt) VALUES(?)", (rid,))
    delivery(db,raw,rid,bid,key,int(duplicate))
    return rid,duplicate,True


def accept(db, rid, raw, title, category, actor, reason, version, save_question):
    from editorial_classification import remember_stems
    body = receipt_body(raw)
    existing = question_match(db,body)
    qid,created = save_question(db,existing["title"] if existing else title,existing["body"] if existing else body,
                                None if actor == "auto" else actor,category)
    if actor == "auto" and created:
        db.execute("INSERT INTO editorial_auto_labels VALUES(?)", (qid,))
    remember_stems(db,[body])
    db.execute("UPDATE editorial_inbox SET question_id=? WHERE id=?", (qid,rid))
    decision = "auto" if actor == "auto" else "manual"
    decide(db,rid,decision,actor,reason,version,title,category,qid,created_question=created)
    return qid


def decide(db,rid,decision,actor,reason,version,title=None,category=None,qid=None,*,created_question=False):
    db.execute("""INSERT INTO editorial_receipt_reviews(receipt,decision,category,title,reason,actor,version,decided,created_question)
                  VALUES(?,?,?,?,?,?,?,?,?)""",(rid,decision,category,title,reason,actor,version,now(),int(created_question)))
    db.execute("UPDATE editorial_sort_jobs SET claim=NULL WHERE receipt=?", (rid,))
    owner = db.execute("""SELECT batch FROM editorial_deliveries WHERE receipt=? AND duplicate IS NOT 1
                          ORDER BY id LIMIT 1""",(rid,)).fetchone()
    if owner and owner["batch"] is not None:
        finish_review(db,owner["batch"])
    elif qid is not None and created_question:
        # An older sender never announces batch membership or completion.
        from editorial_preparation import enqueue_question
        enqueue_question(db,qid)


def valid_source(url):
    if not isinstance(url,str) or any(c.isspace() or ord(c)<32 for c in url):
        return False
    try:
        parsed = urlsplit(url)
        return (parsed.scheme in ("https","http") and bool(parsed.hostname) and parsed.username is None
                and parsed.password is None and bool(parsed.path.strip("/") or parsed.query or parsed.fragment))
    except ValueError:
        return False
