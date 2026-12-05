"""Authenticated, opt-in practice archives for the paired iPhone client."""
import hashlib
import hmac
import json
import os
from contextlib import nullcontext
from pathlib import Path
import re
import secrets
import sys
import threading
import time

from flask import abort, jsonify, request

from rubric_model import api_key, settings
from speech import COACHING_DIR

if str(COACHING_DIR) not in sys.path:
    sys.path.insert(0, str(COACHING_DIR))
from evaluate import InputError, ProviderError, evaluate, load_rubric

KEY = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}\Z")
DEVICE_TOKEN = re.compile(r"Bearer (kk1_[A-Za-z0-9_-]{40,96})\Z")
DIGEST = re.compile(r"[a-f0-9]{64}\Z")


def init_app_storage(db):
    db.execute("""CREATE TABLE IF NOT EXISTS app_attempts(
        id INTEGER PRIMARY KEY, device_id TEXT NOT NULL, attempt_id TEXT NOT NULL,
        app_key TEXT NOT NULL, release_version INTEGER NOT NULL, rubric_version TEXT NOT NULL,
        question_id INTEGER, title TEXT NOT NULL, question TEXT NOT NULL, rubric_snapshot TEXT,
        transcript TEXT NOT NULL, transcript_stage INTEGER NOT NULL DEFAULT 0, audio TEXT, recorded_at INTEGER NOT NULL,
        duration INTEGER NOT NULL, input TEXT NOT NULL,
        report_json TEXT, review_claim TEXT, claim_time INTEGER,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(device_id,attempt_id))""")
    columns = {row[1] for row in db.execute("PRAGMA table_info(app_attempts)")}
    from learner_queue import install_schema
    install_schema(db)
    if "category" not in columns:
        db.execute("ALTER TABLE app_attempts ADD COLUMN category TEXT")
    if "rubric_snapshot" not in columns:
        db.execute("ALTER TABLE app_attempts ADD COLUMN rubric_snapshot TEXT")
    if "transcript_stage" not in columns:
        db.execute("ALTER TABLE app_attempts ADD COLUMN transcript_stage INTEGER NOT NULL DEFAULT 0")
    if "review_error" not in columns:
        db.execute("ALTER TABLE app_attempts ADD COLUMN review_error TEXT")
    db.execute("""CREATE INDEX IF NOT EXISTS app_practice_history
        ON app_attempts(device_id, app_key, rubric_version, recorded_at)""")


def text_field(data, key, max_length):
    value = data.get(key)
    if not isinstance(value, str) or len(value) > max_length:
        abort(400, description="练习数据格式不正确。")
    return value


def practice_context(db, owner_id, practice_id):
    row = db.execute("SELECT * FROM app_attempts WHERE device_id=? AND attempt_id=?",
                     (owner_id, practice_id)).fetchone()
    if not row:
        return None
    review = json.loads(row["report_json"]) if row["report_json"] else None
    rubric = json.loads(row["rubric_snapshot"]) if row["rubric_snapshot"] else None
    if isinstance(rubric, dict):
        rubric = rubric["criteria"]
    return {"rubric": rubric, **{key: row[key] for key in ("app_key", "question_id", "title", "question", "transcript",
                                          "release_version", "rubric_version", "audio", "recorded_at")},
            "practice_id": row["attempt_id"], "attempt_id": row["attempt_id"],
            "review": review, "report": review,
            "staff_audio_url": f"{request.script_root}/api/staff/practices/{row['id']}/audio" if row["audio"] else None}


def install_app_routes(app, folder, serve_recording, staff_check, *, start_worker=True):
    # Import at registration time: storage may import our schema while initializing.
    from storage import connect, keep_audio, receive_audio

    slots = threading.BoundedSemaphore(2)

    def student_identity():
        from learner_web import browser_identity
        browser = browser_identity(app)
        if browser:
            return browser
        match = DEVICE_TOKEN.fullmatch(request.headers.get("Authorization", ""))
        if match:
            token = match.group(1)
            if app.extensions.get("notebook") and re.fullmatch(r"kk1_[a-f0-9]{64}", token):
                from notebook_routes import device_token
                expected = device_token(app.extensions["desk_secrets"]["session"], token[4:36])
                if hmac.compare_digest(token, expected):
                    return hashlib.sha256(token.encode()).hexdigest()
            configured = app.config.get("DEVICE_TOKEN_SHA256")
            if configured is None:
                file = os.environ.get("DEVICE_TOKEN_SHA256_FILE")
                try:
                    configured = Path(file).read_text() if file else os.environ.get("DEVICE_TOKEN_SHA256", "")
                except OSError:
                    abort(503, description="练习服务暂不可用。")
            enrolled = configured.split()
            digest = hashlib.sha256(match.group(1).encode()).hexdigest()
            if enrolled and all(DIGEST.fullmatch(item) for item in enrolled) and any(
                    hmac.compare_digest(digest, item) for item in enrolled):
                return digest
        abort(401, description="请使用已连接的练习设备。")

    def question_version(db, app_key, version):
        if type(version) is not int or version < 0 or not isinstance(app_key, str) or not KEY.fullmatch(app_key):
            abort(400, description="题号或版本无效。")
        if flow := app.extensions.get("notebook"):
            from mobile_catalog import cloud_release, release
            released = (release(flow, app_key, version, include_rubric=True) or
                        cloud_release(db, app_key, version, include_rubric=True)) if version else None
            if released is None:
                abort(404, description="这道题已经移出当前练习题库。")
            return dict(app_key=app_key, version=f"{app_key}.release.{version}", question_id=released["question_id"],
                        title=released["title"], question=released["body"], published=released)
        if version:
            released = db.execute("SELECT * FROM question_releases WHERE app_key=? AND version=?",
                                  (app_key, version)).fetchone()
            if not released:
                abort(404)
            return dict(app_key=app_key, version=f"{app_key}.release.{version}", question_id=released["question_id"],
                        title=released["title"], question=released["body"], published=released)
        try:
            built_in = load_rubric(app_key)
        except (InputError, ProviderError):
            abort(404)
        return {**built_in, "app_key": app_key, "question_id": None, "published": None}

    @app.post("/api/app/transcribe")
    def transcribe_mobile():
        student_identity()
        from notebook_routes import audio_upload
        from speech import transcribe_segments
        with audio_upload(folder) as f:
            return jsonify(transcribe_segments(Path(f.name)))

    @app.get("/api/session")
    def app_device_session():
        student_identity()
        return jsonify(service="kaikoulian", authenticated=True,
                       capabilities={"review": True, "transcription": "device", "practiceSync": True})

    @app.post("/api/app/practices")
    def save_app_practice():
        device = student_identity()
        try:
            data = json.loads(request.form.get("practice", "")) if request.files or request.form else request.get_json()
        except ValueError:
            abort(400)
        if not isinstance(data, dict):
            abort(400)
        attempt_id, app_key = text_field(data, "attemptId", 120), text_field(data, "questionId", 120)
        transcript = text_field(data, "transcript", 100000)
        recorded, duration, mode = data.get("recordedAt"), data.get("duration"), data.get("input")
        version = data.get("releaseVersion", 0)
        stage = data.get("transcriptStage", 1)
        if type(stage) is not int or stage not in (0, 1):
            abort(400)
        if (not KEY.fullmatch(attempt_id) or type(recorded) is not int or not 0 < recorded < 2**53 or
                type(duration) is not int or not 0 <= duration <= 86400 or mode not in ("audio", "text")):
            abort(400, description="练习资料不完整。")
        audio = request.files.get("audio")
        if type(version) is not int or version < 0:
            abort(400, description="题目版本无效。")
        try:
            with (receive_audio(audio, folder) if audio is not None else nullcontext((None, None))) as (temp, key):
                with connect(folder) as db:
                    db.execute("BEGIN IMMEDIATE")
                    old = db.execute("SELECT * FROM app_attempts WHERE device_id=? AND attempt_id=?",
                                     (device, attempt_id)).fetchone()
                    if old:
                        if ((old["app_key"], old["release_version"], old["recorded_at"], old["input"], old["duration"]) !=
                                (app_key, version, recorded, mode, duration) or
                                (key and old["audio"] and old["audio"] != key)):
                            abort(409, description="这条练习记录已关联另一份作答。")
                        if stage < old["transcript_stage"]:
                            transcript, stage = old["transcript"], old["transcript_stage"]
                        if (old["report_json"] or old["review_claim"] or stage == old["transcript_stage"]) and old["transcript"] != transcript:
                            abort(409, description="点评已绑定另一份转写。")
                    if not old:
                        question = question_version(db, app_key, version)
                    if temp is not None:
                        keep_audio(folder, temp, key)
                    if not old:
                        standard = question["published"]["rubric"] if version else {k:v for k,v in question.items() if k not in ("published", "app_key", "question_id")}
                        db.execute("""INSERT INTO app_attempts(device_id,attempt_id,app_key,release_version,rubric_version,
                                question_id,title,question,rubric_snapshot,transcript,transcript_stage,audio,recorded_at,duration,input,category)
                                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                                   (device, attempt_id, app_key, version, question["version"], question["question_id"],
                                    question["title"], question["question"], json.dumps(standard,ensure_ascii=False),
                                    transcript, stage, key, recorded, duration, mode,
                                    question["published"]["category"] if version else None))
                    elif stage != old["transcript_stage"] or transcript != old["transcript"] or (key and not old["audio"]):
                        db.execute("UPDATE app_attempts SET transcript=?,transcript_stage=?,audio=coalesce(audio,?) WHERE id=?",
                                   (transcript, stage, key, old["id"]))
                    ready = stage == 1 and 0 < len(transcript.strip()) and len(transcript) <= 12000
                    if queue and ready and version and isinstance(data.get("requestReview"), dict):
                        stored = db.execute("SELECT * FROM app_attempts WHERE device_id=? AND attempt_id=?",
                                            (device,attempt_id)).fetchone()
                        enqueue(db,stored,data["requestReview"],False)
        except ValueError as exc:
            abort(400, description=str(exc))
        if queue:
            queue.wake.set()
        return jsonify(ok=True, practice_id=attempt_id, transcriptStage=stage)

    @app.get("/api/staff/practices/<int:row_id>/audio")
    def staff_practice_audio(row_id):
        role = staff_check("admin", "uploader", "reviewer")
        with connect(folder, mode="ro") as db:
            row = db.execute("""SELECT a.audio FROM app_attempts a WHERE a.id=? AND
                             (?='admin' OR EXISTS (SELECT 1 FROM candidate_feedback f WHERE f.kind='review'
                                     AND f.owner_id=a.device_id AND f.practice_id=a.attempt_id))""",
                             (row_id, role)).fetchone()
        return serve_recording(row)

    def run_legacy(data, rubric=None):
        runner = app.config.get("APP_LEGACY_EVALUATOR")
        if runner:
            return runner(data, rubric)
        return evaluate(data, rubric=rubric, api_key=api_key(), model=settings()[0]["name"])

    def model_error(error):
        status = 409 if error.code == "stale_rubric" else 400 if isinstance(error, InputError) else 503
        return jsonify(code=error.code, error=str(error)), status

    @app.post("/evaluate")
    def evaluate_without_archive():
        student_identity()
        if app.extensions.get("notebook"):
            return jsonify(code="retired_bank", error="旧题库已下架，请更新开口练后从新题库开始练习。"), 410
        data = request.get_json()
        if not isinstance(data, dict):
            abort(400)
        if not slots.acquire(blocking=False):
            return jsonify(code="busy", error="点评服务正忙，请稍后再试。"), 429
        try:
            return jsonify(run_legacy(data))
        except (InputError, ProviderError) as error:
            return model_error(error)
        finally:
            slots.release()

    @app.get("/api/app/practices/<attempt_id>")
    def get_app_practice(attempt_id):
        device = student_identity()
        with connect(folder, mode="ro") as db:
            result = practice_context(db, device, attempt_id)
        if not result:
            abort(404)
        return jsonify({key: result[key] for key in ("practice_id", "app_key", "release_version", "rubric_version",
                                                      "title", "question", "transcript", "review", "recorded_at")})

    def finish_report(attempt, claim, report):
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            prior = db.execute("""SELECT attempt_id,report_json FROM app_attempts WHERE device_id=? AND app_key=?
                    AND rubric_version=? AND recorded_at<? AND report_json IS NOT NULL
                    ORDER BY recorded_at DESC,id DESC LIMIT 1""",
                    (attempt["device_id"], attempt["app_key"], attempt["rubric_version"], attempt["recorded_at"])).fetchone()
            if prior:
                prior_score = json.loads(prior["report_json"]).get("score")
                report["comparison"] = {"previousPracticeId": prior["attempt_id"]}
                if type(prior_score) is int and type(report.get("score")) is int:
                    report["comparison"]["scoreChange"] = report["score"] - prior_score
            updated = db.execute("""UPDATE app_attempts SET report_json=?,review_claim=NULL,claim_time=NULL,review_error=NULL
                                 WHERE id=? AND review_claim=?""",
                                 (json.dumps(report, ensure_ascii=False), attempt["id"], claim))
            if updated.rowcount == 1 and claim == "detail-queue":
                db.execute("DELETE FROM app_review_jobs WHERE attempt=?", (attempt["id"],))
            if updated.rowcount != 1:
                abort(409, description="请重新读取这份点评。")

    from learner_queue import LearnerQueue
    queue = LearnerQueue(app,folder,slots,finish_report) if app.extensions.get("notebook") else None
    if queue:
        def busy():
            with connect(folder,mode="ro") as db:
                return db.execute("SELECT 1 FROM app_review_jobs WHERE failed=0 LIMIT 1").fetchone() is not None
        app.extensions["learner_review_busy"] = busy
        if start_worker:
            queue.start()

    def enqueue(db,row,data,retry):
        if json.loads(row["report_json"] or "{}").get("feedbackFormat") == 2:
            return
        legacy_claim = row["review_claim"] and row["review_claim"] != "detail-queue"
        if legacy_claim and row["claim_time"] and row["claim_time"] > time.time()-1000:
            return
        status = data.get("transcriptStatus")
        if row["input"] == "text":
            status = "typed"
        elif status not in ("local","partial","legacy-untimed"):
            status = "legacy-untimed"
        complete = status in ("typed","local") and data.get("transcriptComplete") is True
        frozen = json.loads(row["rubric_snapshot"] or "null")
        category = row["category"]
        if not isinstance(frozen,str):
            frozen = question_version(db, row["app_key"], row["release_version"])["published"]["rubric"]
        if not category:
            standard = db.execute("SELECT category FROM question_releases WHERE app_key=? AND version=?",
                                  (row["app_key"],row["release_version"])).fetchone()
            flow = app.extensions.get("notebook")
            category = standard["category"] if standard else flow.questions.get(row["app_key"],{}).get("category","公务员面试")
        queue.submit(db,row,category,frozen,status,complete,retry)

    def detailed_review(device, attempt_id, data):
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT * FROM app_attempts WHERE device_id=? AND attempt_id=?", (device,attempt_id)).fetchone()
            if not row:
                abort(404)
            if (data.get("questionId"), data.get("rubricVersion"), data.get("transcript")) != (
                    row["app_key"], row["rubric_version"], row["transcript"]):
                abort(409, description="这次作答或细则版本已变化。")
            if row["transcript_stage"] != 1 or not text_field(data, "transcript", 12000).strip() or not row["release_version"]:
                abort(400, description="这份作答缺少可点评的文字或细则。")
            enqueue(db,row,data,data.get("retryFailed") is True)
            body,status = queue.state(db,row,data.get("progressive") is True)
            if status == 404 and row["review_claim"]:
                body,status = dict(code="preparing",phase="assessing"),202
        queue.wake.set()
        return jsonify(body),status

    @app.get("/api/app/practices/<attempt_id>/review")
    def get_mobile_review(attempt_id):
        device = student_identity()
        with connect(folder,mode="ro") as db:
            row = db.execute("SELECT * FROM app_attempts WHERE device_id=? AND attempt_id=?", (device,attempt_id)).fetchone()
            if not row or not queue:
                abort(404)
            body,status = queue.state(db,row,True)
        return jsonify(body),status

    @app.post("/api/app/practices/<attempt_id>/review")
    def review_app_practice(attempt_id):
        device = student_identity()
        data = request.get_json()
        if not isinstance(data, dict):
            abort(400)
        if data.get("feedbackFormat") == 2 and app.extensions.get("notebook"):
            return detailed_review(device, attempt_id, data)
        claim = secrets.token_hex(16)
        if not slots.acquire(blocking=False):
            return jsonify(code="busy", error="点评服务正忙，请稍后再试。"), 429
        acquired = False
        try:
            with connect(folder) as db:
                db.execute("BEGIN IMMEDIATE")
                attempt = db.execute("SELECT * FROM app_attempts WHERE device_id=? AND attempt_id=?",
                                     (device, attempt_id)).fetchone()
                if not attempt:
                    abort(404)
                if data.get("questionId") != attempt["app_key"] or data.get("rubricVersion") != attempt["rubric_version"] or data.get("transcript") != attempt["transcript"]:
                    abort(409, description="这次作答或细则版本已变化。")
                if attempt["report_json"]:
                    return jsonify(json.loads(attempt["report_json"]))
                if db.execute("SELECT 1 FROM app_review_jobs WHERE attempt=?", (attempt["id"],)).fetchone():
                    return jsonify(code="busy", error="这份作答正在点评。"), 429
                lifetime = 1000 if (attempt["review_claim"] or "").startswith("detail-") else 240
                if attempt["review_claim"] and attempt["claim_time"] > time.time() - lifetime:
                    return jsonify(code="busy", error="这份作答正在点评。"), 429
                transcript = text_field(data, "transcript", 12000)
                if not transcript.strip():
                    abort(400, description="需要本次作答的转写。")
                if not attempt["release_version"] and attempt["rubric_snapshot"]:
                    snapshot = json.loads(attempt["rubric_snapshot"])
                    snapshot["published"] = None
                else:
                    snapshot = question_version(db, attempt["app_key"], attempt["release_version"])
                db.execute("UPDATE app_attempts SET review_claim=?,claim_time=? WHERE id=?",
                           (claim, int(time.time()), attempt["id"]))
                acquired = True
            released = snapshot["published"]
            if released:
                from editorial_model import assess
                # The workbench and candidate app assess identical transcripts with the same frozen standard.
                complete = data.get("transcriptComplete") is True and data.get("transcriptStatus") in ("local", "typed")
                model, analysis = assess(app, released["category"], released["body"], transcript, released["rubric"],
                                         transcript_complete=complete)
                report = {**analysis, "questionId": attempt["app_key"], "rubricVersion": attempt["rubric_version"],
                          "provider": "DeepSeek", "model": model, "summary": analysis["rationale"],
                          "nextPracticeGoal": " ".join(analysis["actions"])}
            else:
                report = run_legacy(data, snapshot)
            report["transcriptStatus"] = data.get("transcriptStatus", "unknown")
            report["transcriptComplete"] = data.get("transcriptComplete") is True
            finish_report(attempt, claim, report)
            acquired = False
            return jsonify(report)
        except (InputError, ProviderError) as error:
            return model_error(error)
        finally:
            try:
                if acquired:
                    with connect(folder) as db:
                        db.execute("UPDATE app_attempts SET review_claim=NULL,claim_time=NULL WHERE device_id=? AND attempt_id=? AND review_claim=?",
                                   (device, attempt_id, claim))
            finally:
                slots.release()

    return student_identity, practice_context
