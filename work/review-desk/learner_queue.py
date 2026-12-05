"""Durable two-stage learner reviews, with two process-wide worker slots per database."""
import fcntl
import json
import threading
import time

from werkzeug.exceptions import BadGateway, ServiceUnavailable

from storage import connect


def install_schema(db):
    db.execute("""CREATE TABLE IF NOT EXISTS app_review_jobs(
        attempt INTEGER PRIMARY KEY REFERENCES app_attempts(id) ON DELETE CASCADE,
        category TEXT NOT NULL, rubric TEXT NOT NULL, source_status TEXT NOT NULL,
        complete INTEGER NOT NULL, enqueued INTEGER NOT NULL, worker INTEGER,
        draft TEXT, preview TEXT, failed INTEGER NOT NULL DEFAULT 0,
        tries INTEGER NOT NULL DEFAULT 0, available_at INTEGER NOT NULL DEFAULT 0)""")
    columns = {row[1] for row in db.execute("PRAGMA table_info(app_review_jobs)")}
    for name in ("tries", "available_at"):
        if name not in columns:
            db.execute(f"ALTER TABLE app_review_jobs ADD COLUMN {name} INTEGER NOT NULL DEFAULT 0")


class LearnerQueue:
    def __init__(self, app, folder, slots, finish_report):
        self.app = app
        self.folder = folder
        self.slots = slots
        self.finish_report = finish_report
        self.wake = threading.Event()

    def submit(self, db, attempt, category, rubric, status, complete, retry):
        exists = db.execute("SELECT 1 FROM app_review_jobs WHERE attempt=?", (attempt["id"],)).fetchone()
        if exists:
            if retry:
                db.execute("UPDATE app_review_jobs SET failed=0,tries=0,available_at=0 WHERE attempt=? AND failed=1", (attempt["id"],))
            return
        db.execute("""INSERT INTO app_review_jobs(attempt,category,rubric,source_status,complete,enqueued)
                      VALUES(?,?,?,?,?,?)""", (attempt["id"], category, rubric, status, complete, time.time_ns()))
        db.execute("UPDATE app_attempts SET review_claim='detail-queue',claim_time=?,review_error=NULL WHERE id=?",
                   (int(time.time()), attempt["id"]))

    def state(self, db, row, progressive):
        job = db.execute("SELECT worker,preview,failed FROM app_review_jobs WHERE attempt=?", (row["id"],)).fetchone()
        if not job:
            old = json.loads(row["report_json"] or "{}")
            if old.get("feedbackFormat") == 2:
                return old, 200
            return dict(code="not_requested", error="这份作答还没有申请点评。"), 404
        stage = "rewrite" if job["preview"] else "queued" if job["worker"] is None else "assessing"
        body = dict(code="preparing", phase=stage)
        if progressive and job["preview"]:
            body["preview"] = json.loads(job["preview"])
        if job["failed"]:
            body.update(code="review_failed", error="改写暂未完成，请重试改写。" if job["preview"] else "这次点评还没能核对全部原话，请重试。")
            return body, 503
        return body, 202

    def process(self, slot):
        from mobile_report import prepare_mobile, review_mobile, present
        with connect(self.folder, mode="ro") as db:
            if not db.execute("SELECT 1 FROM app_review_jobs WHERE worker IS NULL AND failed=0 AND available_at<=? LIMIT 1", (int(time.time()),)).fetchone():
                return False
        with connect(self.folder) as db:
            db.execute("BEGIN IMMEDIATE")
            job = db.execute("""SELECT * FROM app_review_jobs WHERE worker IS NULL AND failed=0 AND available_at<=?
                                ORDER BY enqueued LIMIT 1""", (int(time.time()),)).fetchone()
            if not job:
                return False
            key = job["attempt"]
            attempt = dict(db.execute("SELECT * FROM app_attempts WHERE id=?", (key,)).fetchone())
            db.execute("UPDATE app_review_jobs SET worker=? WHERE attempt=?", (slot, key))
        try:
            with self.app.app_context():
                if job["draft"]:
                    assessed = review_mobile(self.app, attempt, job, json.loads(job["draft"]))
                    self.finish_report(attempt, "detail-queue", present(attempt, job, assessed))
                else:
                    draft = prepare_mobile(self.app, attempt, job)
                    if not draft["findings"]:
                        self.finish_report(attempt, "detail-queue", present(attempt, job, draft))
                    else:
                        preview = present(attempt, job, draft, partial=True)
                        with connect(self.folder) as db:
                            db.execute("""UPDATE app_review_jobs SET draft=?,preview=?,worker=NULL,enqueued=?,tries=0,available_at=0
                                          WHERE attempt=? AND worker=?""",
                                       (json.dumps(draft,ensure_ascii=False),json.dumps(preview,ensure_ascii=False),
                                        time.time_ns(),key,slot))
                        self.wake.set()
        except Exception as exc:
            self.app.logger.warning("Learner review %s failed (%s)", key, type(exc).__name__)
            with connect(self.folder) as db:
                retries = job["tries"] + 1
                transient = isinstance(exc, (BadGateway, ServiceUnavailable, TimeoutError, ConnectionError))
                retry = transient and retries <= 2
                db.execute("""UPDATE app_review_jobs SET worker=NULL,failed=?,tries=?,available_at=?
                              WHERE attempt=? AND worker=?""",
                           (int(not retry), retries, int(time.time()) + 5*retries if retry else 0, key, slot))
        return True

    def recover(self, slot):
        with connect(self.folder) as db:
            db.execute("UPDATE app_review_jobs SET worker=NULL WHERE worker=?", (slot,))

    def start(self):
        # flock is tied to the file descriptor. A crash or service restart releases
        # the slot immediately; an active model call in another process is never stolen.
        def work(slot):
            with (self.folder / ("learner-review-%d.lock" % slot)).open("a") as lock:
                while True:
                    try:
                        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                        break
                    except BlockingIOError:
                        time.sleep(3)
                self.recover(slot)
                while True:
                    self.wake.clear()
                    with self.slots:
                        try:
                            if self.process(slot):
                                continue
                        except Exception:
                            self.app.logger.exception("Learner review worker will retry")
                    self.wake.wait(3)
        for slot in range(2):
            threading.Thread(target=work,args=(slot,),name=f"learner-review-{slot}",daemon=True).start()
