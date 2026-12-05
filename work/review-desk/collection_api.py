"""Collect public interview questions into the existing staff verification inbox."""
import fcntl
import hashlib
import json
import os
import re
import threading
import time
import unicodedata
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

from flask import abort, jsonify

from storage import connect

BEIJING = timezone(timedelta(hours=8))
CLOCK_LABEL = "每日 06:00（北京时间）"
AGENT = "公开题源收题助手"
RETRY_SECONDS = 3600


def canonical_body(text):
    text = unicodedata.normalize("NFKC", text).casefold().strip()
    # Ignore PDF line wraps between Chinese characters; preserve word boundaries in English.
    text = re.sub(r"\s+", " ", text)
    return re.sub(r"(?<=[\u3400-\u9fff]) | (?=[\u3400-\u9fff])", "", text)


def same_question(db, body):
    from editorial_batches import question_match
    return question_match(db, body)


def receipt_body(record):
    return record["body"] + ("\n\n" + record["materials"] if record.get("materials") else "")


def new_record(candidate):
    fields = {"source_name": 1000, "source_url": 2000, "source_kind": 100,
              "body": 16000, "title": 200}
    checked = {}
    for field, limit in fields.items():
        value = candidate.get(field, "")
        if not isinstance(value, str) or len(value) > limit or (field != "title" and not value.strip()):
            raise ValueError("来源、题干或题名缺失或超过长度限制")
        checked[field] = value.strip()
    addr = urlsplit(checked["source_url"])
    if addr.scheme not in ("http", "https") or not addr.hostname or addr.username or addr.password:
        raise ValueError("题源链接无效")
    body_key = canonical_body(checked["body"])
    identity = hashlib.sha256(body_key.encode("utf-8")).hexdigest()
    return body_key, {"agent": AGENT, "external_id": identity, "source": checked["source_name"],
                      "source_url": checked["source_url"], "source_kind": checked["source_kind"],
                      "title": checked["title"], "body": checked["body"]}


def submit_candidates(db, candidates, batch):
    from editorial_batches import register
    added = duplicates = 0
    errors = []
    for index,candidate in enumerate(candidates,1):
        try:
            _, record = new_record(candidate)
        except (TypeError, ValueError, AttributeError) as error:
            errors.append(str(error))
            continue
        _, duplicate, _ = register(db,record,batch=batch,attempt=batch["attempt"],item_key=str(index),builtin=True)
        duplicates += int(duplicate)
        added += int(not duplicate)
    return added, duplicates, errors


def due(last, now):
    if not last or last["status"] == "running":
        return True
    then = last["finished"] or last["started"]
    if last["status"] != "done":
        return now - then >= RETRY_SECONDS
    today = datetime.fromtimestamp(now, BEIJING)
    boundary = today.replace(hour=6, minute=0, second=0, microsecond=0)
    if today < boundary:
        boundary -= timedelta(days=1)
    return then < boundary.timestamp()


def run_view(row):
    if row is None:
        return None
    return {"status": row["status"], "checked": row["checked"], "added": row["added"],
            "duplicates": row["duplicates"], "error": row["error"],
            "started_at": datetime.fromtimestamp(row["started"], BEIJING).isoformat(),
            "finished_at": datetime.fromtimestamp(row["finished"], BEIJING).isoformat() if row["finished"] else None}


def install_collection(app, folder, authorize, *, start_worker=False):
    if "collection" in app.extensions:
        return app.extensions["collection"]
    with connect(folder) as db:
        db.execute("""CREATE TABLE IF NOT EXISTS collection_runs (
            id INTEGER PRIMARY KEY AUTOINCREMENT, trigger TEXT NOT NULL, status TEXT NOT NULL,
            started INTEGER NOT NULL, finished INTEGER, checked INTEGER NOT NULL DEFAULT 0,
            added INTEGER NOT NULL DEFAULT 0, duplicates INTEGER NOT NULL DEFAULT 0,
            error TEXT NOT NULL DEFAULT '')""")
        from editorial_batches import migrate_collection
        migrate_collection(db, AGENT)
    from editorial_batches import finish as finish_batch, start as start_batch

    def find_batch(db, run_id):
        return db.execute("SELECT * FROM editorial_batches WHERE kind='builtin' AND agent=? AND batch_key=?",
                          (AGENT,str(run_id))).fetchone()

    offline = os.environ.get("REVIEW_COLLECTION_ENABLED", "").strip().lower() in {"0","off","false","no"}
    stop = threading.Event()

    def enabled():
        return not offline and (start_worker or callable(app.config.get("COLLECTION_DISCOVER")))

    def last_row(db):
        return db.execute("SELECT * FROM collection_runs ORDER BY id DESC LIMIT 1").fetchone()

    def finish(run_id):
        with app.app_context():
            try:
                discover = app.config.get("COLLECTION_DISCOVER")
                if discover is None:
                    from public_question_sources import discover_questions as discover
                candidates, stats = discover()
                checked = int(stats["checked"])
                issues = stats.get("errors") or []
                if not isinstance(issues, (list, tuple)):
                    issues = [issues]
                messages = [str(problem)[:240] for problem in issues]
                with connect(folder) as db:
                    db.execute("BEGIN IMMEDIATE")
                    batch = find_batch(db,run_id)
                    added, duplicates, invalid = submit_candidates(db, candidates, batch)
                    messages.extend(invalid)
                    status = "done" if not messages else ("partial" if added or duplicates or checked else "failed")
                    db.execute("""UPDATE collection_runs SET status=?,finished=?,checked=?,added=?,duplicates=?,error=?
                                WHERE id=?""", (status, int(time.time()), checked, added, duplicates,
                                                "；".join(messages)[:1200], run_id))
                    finish_batch(db,batch,batch["attempt"],status,"；".join(messages)[:1200],checked)
                sorter = app.extensions.get("intake_sorter")
                if added and sorter:
                    sorter["wake"].set()
            except Exception:
                app.logger.exception("Public question collection interrupted")
                with connect(folder) as db:
                    db.execute("BEGIN IMMEDIATE")
                    batch = find_batch(db,run_id)
                    finish_batch(db,batch,batch["attempt"],"failed","本次未能完成，系统会在一小时后重试。")
                    db.execute("""UPDATE collection_runs SET status='failed' ,finished=?,error=? WHERE id=?""",
                               (int(time.time()), "本次未能完成，系统会在一小时后重试。", run_id))

    def begin(trigger):
        if not enabled() or stop.is_set():
            return False
        # A kernel-held lock spans network I/O; a crashed process releases it immediately.
        lock = (folder / "collection.lock").open("a")
        delegated = False
        try:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return False
            now = int(time.time())
            with connect(folder) as db:
                db.execute("BEGIN IMMEDIATE")
                last = last_row(db)
                if trigger == "timer" and not due(last, now):
                    return False
                for stale in db.execute("SELECT id FROM collection_runs WHERE status='running'"):
                    previous = find_batch(db,stale["id"])
                    if previous and previous["status"] == "running":
                        finish_batch(db,previous,previous["attempt"],"interrupted","上次收题中断，已重新启动。",when=now)
                db.execute("""UPDATE collection_runs SET status='interrupted' ,finished=?,error=?
                              WHERE status='running'""", (now, "上次收题中断，已重新启动。"))
                run_id = db.execute("INSERT INTO collection_runs(trigger,status,started) VALUES(?,'running',?)",
                                    (trigger, now)).lastrowid
                start_batch(db,"builtin",AGENT,str(run_id),when=now)

            def work():
                try:
                    finish(run_id)
                finally:
                    lock.close()
            thread = threading.Thread(target=work, name="question-collector", daemon=True)
            thread.start()
            delegated = True
            return True
        finally:
            if not delegated:
                lock.close()

    def service():
        while not stop.is_set():
            try:
                begin("timer")
            except Exception:
                app.logger.exception("Question collection timer interrupted")
            stop.wait(60)

    ctl = app.extensions["collection"] = dict(stop=stop, begin=begin, enabled=enabled)

    @app.get("/api/collection")
    def collection_panel():
        authorize("admin", "uploader", "reviewer")
        from editorial_classification import approved_examples, current_skill, reviewed_predictions
        from public_question_sources import SOURCES
        with connect(folder, mode="ro") as db:
            db.execute("BEGIN")
            skill = current_skill(db, archive=False)
            skill["verification"] = reviewed_predictions(db)
            skill["examples"] = approved_examples(db)
            history = [run_view(row) for row in db.execute("SELECT * FROM collection_runs ORDER BY id DESC LIMIT 12")]
            recent = []
            for row in db.execute("""SELECT i.raw,i.created_at,i.question_id,j.title FROM editorial_inbox i
                                LEFT JOIN editorial_sort_jobs j ON j.receipt=i.id
                                WHERE i.agent=? AND EXISTS (SELECT 1 FROM editorial_deliveries d
                                WHERE d.receipt=i.id AND d.duplicate IS NOT 1) ORDER BY i.id DESC LIMIT 20""", (AGENT,)):
                raw = json.loads(row["raw"])
                recent.append(dict(title=row["title"] or raw.get("title") or raw["body"][:40],
                                   source_url=raw["source_url"], source=raw["source"], source_kind=raw["source_kind"],
                                   submitted_at=row["created_at"]+"Z", accepted=row["question_id"] is not None))
        last = history[0] if history else None
        return jsonify(enabled=enabled(), frequency=CLOCK_LABEL, sources=SOURCES, classification=skill, recent_items=recent,
                       last_run=last, history=history, running=bool(last and last["status"]=="running"))

    @app.post("/api/collection/run")
    def run_now():
        authorize("admin", "uploader", "reviewer")
        if not enabled():
            abort(409, description="当前环境已关闭公开题源采集。")
        started = begin("manual")
        return jsonify(started=started, running=True), 202

    if enabled() and start_worker:
        ctl["thread"] = threading.Thread(target=service, name="question-collection-timer", daemon=True)
        ctl["thread"].start()
    return ctl
