"""Three-role interview review desk. Run 'python server.py links' for private entry URLs."""
import argparse
import errno
import fcntl
import logging
import os
import secrets
import sqlite3
import threading
from contextlib import nullcontext
from pathlib import Path
from urllib.parse import urlsplit

from flask import Flask, abort, jsonify, redirect, request, send_file
from itsdangerous import BadSignature, URLSafeTimedSerializer
from werkzeug.exceptions import BadRequest, HTTPException, NotFound
from werkzeug.middleware.dispatcher import DispatcherMiddleware

from replica import ReplicaUnavailable, pending
from round_api import install_round_routes
from workflow_api import category_name, install_routes, require_editable_recording
from storage import (AUDIO_MIME, MAX_AUDIO_BYTES, ROLES, collect_audio, connect,
                     default_data_dir, initialize, keep_audio, receive_audio, state, validate_audio)

HERE = Path(__file__).resolve().parent
COOKIE_AGE = 90 * 24 * 3600
PORT = 45480


def default_transcriber(path):
    from speech import transcribe_file
    return transcribe_file(path)


def run_transcription(transcriber, path):
    text = transcriber(path)
    if not isinstance(text, str) or not text.strip():
        raise ValueError("这份录音没有识别出有效语音。")
    return text.strip()


def speech_error(exc):
    if isinstance(exc, ValueError):
        return str(exc)[:350]
    return "转写暂时失败。可以播放原声，检查录音或转写服务后重试。"


class AnswerWorker:
    def __init__(self, folder, transcriber):
        self.folder = folder
        self.transcriber = transcriber
        self.wake = threading.Event()
        self.stopping = threading.Event()
        self.thread = threading.Thread(target=self.run, name="answer-transcription", daemon=True)
        self.thread.start()

    def stop(self, timeout=10):
        self.stopping.set()
        self.wake.set()
        self.thread.join(timeout)

    def transcribe_next(self):
        # One active decoder across all processes using this data directory. A process
        # losing power releases the OS lock; the next worker resumes the unfinished row.
        with (self.folder / "worker.lock").open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return False
            with connect(self.folder) as db:
                db.execute("BEGIN IMMEDIATE")
                row = db.execute("""SELECT id, audio, recording_version FROM answers WHERE transcript_status IN
                                  ('processing','pending') ORDER BY id LIMIT 1""").fetchone()
                if row is None:
                    return False
                db.execute("UPDATE answers SET transcript_status='processing' WHERE id=?", (row["id"],))
            try:
                path = self.folder / "media" / row["audio"]
                if not path.is_file():
                    raise ValueError("学生的原声文件缺失，请重新上传同一份录音，再重试转写。")
                text = run_transcription(self.transcriber, path)
                status, error = "ready", ""
            except Exception as exc:
                text, status, error = "", "failed", speech_error(exc)
            with connect(self.folder) as db:
                # An administrator may already have verified a transcript while the model ran.
                db.execute("""UPDATE answers SET transcript=?, transcript_status=?, transcript_error=?
                           WHERE id=? AND recording_version=? AND transcript_status='processing' AND transcript_checked=0""",
                           (text, status, error, row["id"], row["recording_version"]))
        return True

    def run(self):
        while not self.stopping.is_set():
            try:
                if self.transcribe_next():
                    continue
            except Exception:
                logging.exception("Answer transcription queue unavailable")
            self.wake.wait(2)
            self.wake.clear()


def entry_links(app, base_url=None):
    url = (base_url or os.environ.get("REVIEW_BASE_URL") or f"http://127.0.0.1:{PORT}").rstrip("/")
    return {role: url + "/enter/" + app.extensions["desk_secrets"][role] for role in ROLES}


def plain(value, label, limit, required=True):
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()):
        abort(400, description=f"{label}须为{'非空' if required else ''}文本，最多 {limit} 字。")
    return value.strip()


def save_question(db, title, body, role, category=""):
    normalized = body.replace("\r\n", "\n").replace("\r", "\n")
    # Older CSVs kept the spreadsheet's line endings and used the first line as the title.
    body_forms = dict.fromkeys((normalized, body, normalized.replace("\n", "\r\n"), normalized.replace("\n", "\r")))
    for stored_body in body_forms:
        titles = (title,) if title else dict.fromkeys((stored_body[:40], stored_body.splitlines()[0][:40]))
        for stored_title in titles:
            row = db.execute("SELECT id,category FROM questions WHERE title=? AND body=?", (stored_title, stored_body)).fetchone()
            if row:
                if category and row["category"] and category!=row["category"]:
                    abort(409,description="相同题目已存在于其他题型，请在原题中调整分类。")
                if category and not row["category"]:
                    db.execute("UPDATE questions SET category=?,delete_version=lower(hex(randomblob(16))) WHERE id=?",(category,row["id"]))
                return row["id"], False
    row = db.execute("""INSERT INTO questions(id,title,body,created_by,category)
                     SELECT value+1,?,?,?,? FROM last_ids WHERE name='questions'""",
                     (title or normalized[:40], normalized, role, category))
    return row.lastrowid, True


def confirmation(data):
    if not isinstance(data, dict) or not isinstance(data.get("version"), str) or not data["version"]:
        abort(400, description="请刷新后重新确认这项操作。")
    return data


def check_version(expected, current):
    if expected != current:
        abort(409, description="内容已变化，请刷新后重新确认。")


def create_app(data_dir=None, start_worker=True, transcriber=None):
    folder = Path(data_dir or default_data_dir()).expanduser().resolve()
    keys = initialize(folder)
    static = HERE / "static"
    app = Flask(__name__, static_folder=str(static), static_url_path="/static")
    base = urlsplit(os.environ.get("REVIEW_BASE_URL", ""))
    mount = base.path.rstrip("/")
    if mount:
        desk_app = app.wsgi_app
        mounts = {mount: desk_app}
        app_mount = os.environ.get("REVIEW_APP_MOUNT", "").rstrip("/")
        if app_mount and app_mount != mount:
            if not app_mount.startswith("/") or ".." in app_mount or "//" in app_mount:
                raise ValueError("考生端服务路径无效。")

            def practice_only(environ, start_response):
                if environ.get("PATH_INFO", "").startswith("/api/app/") or environ.get("PATH_INFO") in {"/api/session", "/evaluate"}:
                    return desk_app(environ, start_response)
                return NotFound()(environ, start_response)

            mounts[app_mount] = practice_only
        app.wsgi_app = DispatcherMiddleware(NotFound(), mounts)
    app.config.update(MAX_CONTENT_LENGTH=MAX_AUDIO_BYTES + 1024 * 1024,
                      TRUSTED_HOSTS=["127.0.0.1", "localhost", "[::1]"] + ([base.hostname] if base.hostname else []))
    app.json.ensure_ascii = False
    app.extensions["desk_secrets"] = keys
    app.extensions["desk_data_dir"] = folder
    signer = URLSafeTimedSerializer(keys["session"], salt="review-desk-role")
    recognize = transcriber or default_transcriber
    worker = AnswerWorker(folder, recognize) if start_worker else None
    app.extensions["review_worker"] = worker

    def authenticated(role):
        if role not in ROLES:
            return False
        token = request.cookies.get("desk_session_" + role)
        if not token:
            return False
        try:
            return signer.loads(token, max_age=COOKIE_AGE) == role
        except BadSignature:
            return False

    def authorize(*permitted, media_role=None):
        role = media_role or request.headers.get("X-Desk-Role") or request.cookies.get("desk_active")
        if not authenticated(role):
            abort(401, description="请从自己的专属入口打开工作台。")
        if role not in permitted:
            abort(403, description="当前角色没有这项操作权限。")
        return role

    @app.before_request
    def same_origin():
        if request.method not in ("GET", "HEAD", "OPTIONS"):
            origin = request.headers.get("Origin")
            allowed_origins = {request.host_url.rstrip("/")}
            if base.netloc:
                allowed_origins.add(f"{base.scheme}://{base.netloc}")
            if request.headers.get("Sec-Fetch-Site") == "cross-site" or (origin and origin not in allowed_origins):
                abort(403, description="请从工作台内提交。")

    @app.after_request
    def private_response(response):
        if response.mimetype == "application/json":
            response.headers["Content-Type"] = "application/json; charset=utf-8"
        response.headers["Cache-Control"] = "private, no-store"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; "
            "object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
        )
        if request.endpoint == "notebook_page":
            response.headers["Content-Security-Policy"] = response.headers["Content-Security-Policy"].replace("media-src 'self' blob:", "media-src 'self' blob: data:")
        return response

    @app.errorhandler(HTTPException)
    def expected_error(exc):
        messages = {404: "找不到这条记录。", 405: "当前请求方式不受支持。",
                    413: "文件过大，单份录音最多支持 32 MB。", 415: "请求格式不正确。"}
        message = messages.get(exc.code, exc.description)
        if exc.code == 400 and exc.description == BadRequest.description:
            message = "请求数据格式不正确。"
        return jsonify(error=message), exc.code

    @app.errorhandler(ValueError)
    def invalid_value(exc):
        return jsonify(error=str(exc)), 400

    @app.errorhandler(ReplicaUnavailable)
    def replica_error(exc):
        app.logger.warning("Independent recovery point unavailable: %s", exc)
        return jsonify(error="云端副本尚未确认。请保留本次内容，稍后重试。"), 503

    @app.errorhandler(OSError)
    @app.errorhandler(sqlite3.Error)
    def storage_error(exc):
        code = getattr(exc, "sqlite_errorcode", 0) & 255
        if code == sqlite3.SQLITE_FULL or getattr(exc, "errno", None) in (errno.ENOSPC, errno.EDQUOT):
            return jsonify(error="服务器存储空间不足，请联系管理员腾出空间后重试。"), 507
        if code in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
            return jsonify(error="数据正在保存，请稍后重试。"), 503
        app.logger.exception("Storage operation failed")
        return jsonify(error="服务器暂时无法读写数据，请联系管理员检查存储后重试。"), 503

    @app.get("/health")
    def health():
        service = "kaikoulian-review-desk"
        try:
            with connect(folder, mode="ro", timeout=1) as db:
                # Look up the live tables without scanning the whole catalog.
                ready = db.execute("""SELECT
                    (SELECT count(*) FROM secrets WHERE name IN ('session','admin','uploader','reviewer')),
                    (SELECT id FROM questions LIMIT 1), (SELECT transcript_version FROM answers LIMIT 1),
                    (SELECT version FROM reviews LIMIT 1), (SELECT version FROM withdrawn_reviews LIMIT 1),
                    (SELECT version FROM deleted_questions LIMIT 1), (SELECT version FROM review_deletions LIMIT 1),
                    (SELECT version FROM deleted_answer_recordings LIMIT 1),
                    (SELECT value FROM last_ids LIMIT 1), (SELECT audio FROM media_gc LIMIT 1)""").fetchone()
                if pending(db):
                    return jsonify(ok=False, service=service, replica="pending",
                                   error="仍有写入等待云端副本确认。"), 503
            if ready[0] != 4 or not all((folder / name).is_dir() for name in ("media", "temp")):
                return jsonify(ok=False, service=service, error="请检查题库和录音存储目录。"), 503
        except (sqlite3.Error, OSError):
            return jsonify(ok=False, service=service, error="暂时无法读取题库，请检查数据目录。"), 503
        if worker and not worker.thread.is_alive():
            return jsonify(ok=False, service=service, error="后台转写任务已停止，请重启服务。"), 503
        enabled = bool(os.environ.get("REVIEW_OSS_BUCKET"))
        if enabled != (folder / "replica.lock").is_file():
            return jsonify(ok=False, service=service, replica="configuration_error",
                           error="请检查独立副本配置。"), 503
        return jsonify(ok=True, service=service, replica="last_write_confirmed" if enabled else "local_only")

    @app.get("/enter/<token>")
    def enter(token):
        role = next((r for r in ROLES if secrets.compare_digest(keys[r].encode(), token.encode())), None)
        if role is None:
            abort(404)
        return login(role)

    def login(role, response=None):
        if response is None:
            target = role
            if "notebook" in app.extensions:
                from notebook_routes import invite_key
                target = "review/?invite=" + invite_key(keys["session"])
            response = redirect(f"{request.script_root}/{target}", 303)
        options = dict(max_age=COOKIE_AGE, secure=request.is_secure or base.scheme == "https",
                       samesite="Lax", httponly=True, path=request.script_root or "/")
        response.set_cookie("desk_session_" + role, signer.dumps(role), **options)
        response.set_cookie("desk_active", role, **options)
        return response

    @app.get("/")
    @app.get("/admin")
    @app.get("/uploader")
    @app.get("/reviewer")
    def index():
        if "notebook" in app.extensions and request.args.get("classic") != "1":
            return redirect(f"{request.script_root}/review/")
        return app.send_static_file("index.html")

    @app.get("/static/index.html")
    def static_index():
        return redirect(f"{request.script_root}/")

    @app.get("/api/state")
    def get_state():
        return jsonify(state(folder, authorize(*ROLES), request.script_root))

    @app.post("/api/questions/preview")
    def preview_questions():
        authorize(*ROLES)
        upload = request.files.get("file")
        if upload is None:
            abort(400, description="请选择题目文件。")
        from question_files import parse_question_file
        return jsonify(questions=parse_question_file(upload))

    @app.post("/api/questions")
    def add_questions():
        role = authorize(*ROLES)
        data = request.get_json()
        rows = data.get("questions") if isinstance(data, dict) else None
        if not isinstance(rows, list) or not 1 <= len(rows) <= 2000:
            abort(400, description="请一次录入 1 至 2000 道题目。")
        records = []
        for item in rows:
            if not isinstance(item, dict):
                abort(400, description="题目格式不正确。")
            body = plain(item.get("body"), "题目正文", 50000)
            title = plain(item.get("title", ""), "题名", 500, required=False)
            category = item.get("category","")
            if category:
                category_name(category)
            elif not isinstance(category,str):
                abort(400,description="无效的题型。")
            records.append((title, body, category))
        ids = []
        created = 0
        from editorial_batches import waiting_for_batch
        from editorial_preparation import enqueue_question
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            for title, body, category in records:
                question_id, added = save_question(db, title, body, role, category)
                if category and (added or (not waiting_for_batch(db, question_id) and
                        not db.execute("SELECT 1 FROM editorial_revisions WHERE question_id=?", (question_id,)).fetchone())):
                    enqueue_question(db, question_id)
                ids.append(question_id)
                created += added
        return jsonify(ok=True, ids=ids, created=created)

    @app.delete("/api/questions/<int:question_id>")
    def delete_question(question_id):
        role = authorize(*ROLES)
        version = confirmation(request.get_json(silent=True))["version"]
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            question = db.execute("SELECT delete_version FROM questions WHERE id=?", (question_id,)).fetchone()
            if not question:
                replay = db.execute("SELECT 1 FROM deleted_questions WHERE question_id=? AND role=? AND version=?",
                                    (question_id, role, version)).fetchone()
                if not replay:
                    abort(404)
            else:
                check_version(version, question["delete_version"])
                if db.execute("""SELECT 1 FROM round_samples s JOIN answers a ON a.id=s.answer_id
                                   WHERE a.question_id=? LIMIT 1""", (question_id,)).fetchone():
                    abort(409, description="该题已有作答用于磨题，需保留原声和盲评供三方复核。")
                if db.execute("SELECT 1 FROM editorial_trials t JOIN editorial_revisions r ON t.revision=r.id WHERE r.question_id=? LIMIT 1", (question_id,)).fetchone():
                    abort(409, description="这道题已有试评记录，请保留题目、细则和原声。")
                db.execute("INSERT INTO deleted_questions(question_id,role,version) VALUES (?,?,?)",
                           (question_id, role, version))
                db.execute("DELETE FROM reviews WHERE answer_id IN (SELECT id FROM answers WHERE question_id=?)",
                           (question_id,))
                db.execute("DELETE FROM answers WHERE question_id=?", (question_id,))
                db.execute("DELETE FROM questions WHERE id=?", (question_id,))
        collect_audio(folder)
        return jsonify(ok=True)

    @app.post("/api/questions/<int:question_id>/answers")
    def upload_answer(question_id):
        authorize(*ROLES)
        with connect(folder) as db:
            if not db.execute("SELECT 1 FROM questions WHERE id=?", (question_id,)).fetchone():
                abort(404)
        student = plain(request.form.get("student"), "学生姓名或代号", 120)
        with receive_audio(request.files.get("audio"), folder) as (temp, key), connect(folder) as db:
            validate_audio(temp)
            db.execute("BEGIN IMMEDIATE")
            if not db.execute("SELECT 1 FROM questions WHERE id=?", (question_id,)).fetchone():
                abort(404)
            record = (question_id, student, key)
            keep_audio(folder, temp, key)
            inserted = db.execute("""INSERT OR IGNORE INTO answers(id,question_id,student,audio)
                                  SELECT value+1,?,?,? FROM last_ids WHERE name='answers'""", record).rowcount
            answer = db.execute("SELECT id,recording_version FROM answers WHERE question_id=? AND student=? AND audio=?",
                                record).fetchone()
        if worker and inserted:
            worker.wake.set()
        return jsonify(ok=True, id=answer["id"], created=bool(inserted), recording_version=answer["recording_version"])

    @app.delete("/api/answers/<int:answer_id>/recording")
    def delete_answer_recording(answer_id):
        role = authorize(*ROLES)
        version = confirmation(request.get_json(silent=True))["version"]
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            answer = db.execute("SELECT id,question_id,recording_version,ever_unlocked FROM answers WHERE id=?",
                                (answer_id,)).fetchone()
            if answer is None:
                receipt = db.execute("SELECT 1 FROM deleted_answer_recordings WHERE answer_id=? AND role=? AND version=?",
                                     (answer_id, role, version)).fetchone()
                if not receipt:
                    abort(404)
            else:
                check_version(version, answer["recording_version"])
                require_editable_recording(db, answer)
                db.execute("INSERT INTO deleted_answer_recordings(answer_id,role,version) VALUES(?,?,?)",
                           (answer_id, role, version))
                db.execute("UPDATE workspaces SET answer_id=NULL,version=lower(hex(randomblob(16))) WHERE answer_id=?",
                           (answer_id,))
                db.execute("DELETE FROM answers WHERE id=?", (answer_id,))
                db.execute("UPDATE questions SET delete_version=lower(hex(randomblob(16))) WHERE id=?",
                           (answer["question_id"],))
        collect_audio(folder)
        return jsonify(ok=True, deleted=True)

    @app.patch("/api/answers/<int:answer_id>/transcript")
    def verify_transcript(answer_id):
        authorize(*ROLES)
        data = request.get_json()
        text = plain(data.get("text") if isinstance(data, dict) else None, "核对后的转写", 100000)
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT transcript,transcript_checked,transcript_version FROM answers WHERE id=?",
                             (answer_id,)).fetchone()
            if not row:
                abort(404)
            if row["transcript_checked"] and row["transcript"] == text:
                return jsonify(ok=True)
            if "transcript_version" in data:
                check_version(data["transcript_version"], row["transcript_version"])
            db.execute("""UPDATE answers SET transcript=?,transcript_status='ready',
                       transcript_error='',transcript_checked=1 WHERE id=?""", (text, answer_id))
        return jsonify(ok=True)

    @app.post("/api/answers/<int:answer_id>/retry")
    def retry(answer_id):
        authorize(*ROLES)
        with connect(folder) as db:
            if not db.execute("""UPDATE answers SET transcript_status='pending',transcript_error=''
                              WHERE id=? AND transcript_status='failed'""", (answer_id,)).rowcount:
                if not db.execute("SELECT 1 FROM answers WHERE id=?", (answer_id,)).fetchone():
                    abort(404)
                abort(409, description="只有转写失败的录音需要重新排队。")
        if worker:
            worker.wake.set()
        return jsonify(ok=True)

    @app.post("/api/answers/<int:answer_id>/review")
    def submit_review(answer_id):
        role = authorize("uploader", "reviewer")
        submitted_text = request.form.get("text")
        if submitted_text is not None:
            submitted_text = plain(submitted_text, "点评", 100000, required=False)
        audio = request.files.get("audio")
        remove = request.form.get("remove_audio") == "1"
        use_draft = request.form.get("use_draft") == "1"
        if use_draft and (audio is not None or submitted_text is not None or remove):
            abort(400, description="请先将修改保存为草稿，再提交该版本。")
        incoming = receive_audio(audio, folder) if audio is not None else nullcontext((None, None))
        with incoming as (temp, key), connect(folder) as db:
            if temp is not None:
                validate_audio(temp)
            db.execute("BEGIN IMMEDIATE")
            if not db.execute("SELECT 1 FROM answers WHERE id=?", (answer_id,)).fetchone():
                abort(404)
            prior = db.execute("SELECT text, audio, version, previous_version FROM reviews WHERE answer_id=? AND role=?",
                               (answer_id, role)).fetchone()
            if use_draft:
                draft=db.execute("SELECT * FROM review_drafts WHERE answer_id=? AND role=?",(answer_id,role)).fetchone()
                if not draft or draft["version"]!=request.form.get("draft_version"):
                    receipt=db.execute("SELECT draft_version,review_version FROM draft_receipts WHERE answer_id=? AND role=?",(answer_id,role)).fetchone()
                    if not draft and prior and receipt and (receipt["draft_version"]==request.form.get("draft_version")
                            and receipt["review_version"]==prior["version"]):
                        return jsonify(ok=True)
                    abort(409,description="草稿已变化，请重新核对后提交。")
                submitted_text=draft["text"]
                key=draft["audio"]
                remove=not bool(key)
            if prior:
                current_version = prior["version"]
            else:
                withdrawn = db.execute("SELECT version FROM withdrawn_reviews WHERE answer_id=? AND role=?",
                                       (answer_id, role)).fetchone()
                current_version = withdrawn["version"] if withdrawn else ""
            text = submitted_text if submitted_text is not None else (prior["text"] if prior else "")
            if not key and prior and not remove:
                key = prior["audio"]
            expected = request.form.get("version")
            if expected is not None and expected != current_version:
                # The preceding write may have committed before its HTTP response reached the client.
                replay = (prior and prior["previous_version"] == expected
                          and (submitted_text is not None or temp is not None or remove)
                          and text == prior["text"] and key == prior["audio"])
                if not replay:
                    abort(409, description="点评已变化，请核对最新内容。")
            if not (text or key):
                abort(400, description="请填写点评或附上一份语音。")
            if temp:
                keep_audio(folder, temp, key)
            db.execute("""INSERT INTO reviews(answer_id,role,text,audio,previous_version) VALUES (?,?,?,?,?)
                       ON CONFLICT(answer_id,role) DO UPDATE SET text=excluded.text,audio=excluded.audio,
                       previous_version=excluded.previous_version,updated_at=CURRENT_TIMESTAMP
                       WHERE reviews.text IS NOT excluded.text OR reviews.audio IS NOT excluded.audio""",
                       (answer_id, role, text, key, current_version))
            db.execute("""INSERT OR IGNORE INTO original_reviews(answer_id,role,text,audio,version,updated_at)
                       SELECT answer_id,role,text,audio,version,updated_at FROM reviews WHERE answer_id=? AND role=?""",(answer_id, role))
            db.execute("""UPDATE answers SET ever_unlocked=1 WHERE id=? AND ever_unlocked=0 AND
                       (SELECT count(*) FROM reviews WHERE answer_id=?)=2""",(answer_id,answer_id))
            if use_draft:
                db.execute("""INSERT OR REPLACE INTO draft_receipts(answer_id,role,draft_version,review_version)
                           SELECT answer_id,role,?,version FROM reviews WHERE answer_id=? AND role=?""",
                           (draft["version"],answer_id,role))
                db.execute("DELETE FROM review_drafts WHERE answer_id=? AND role=?",(answer_id,role))
        if prior and prior["audio"] and prior["audio"] != key:
            collect_audio(folder)
        return jsonify(ok=True)

    @app.delete("/api/answers/<int:answer_id>/review")
    @app.patch("/api/answers/<int:answer_id>/review/contents")
    def delete_review(answer_id):
        role = authorize("uploader", "reviewer")
        data = confirmation(request.get_json())
        part = data.get("remove") if request.method == "PATCH" else None
        if request.method == "PATCH" and part not in ("text", "audio"):
            abort(400, description="请选择文字或语音点评。")
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            owner = (answer_id, role)
            review = db.execute("SELECT text,audio,version FROM reviews WHERE answer_id=? AND role=?", owner).fetchone()
            operation = part or "all"
            version = data["version"]
            replay = db.execute("""SELECT remaining_version FROM review_deletions
                                WHERE answer_id=? AND role=? AND operation=? AND version=?""",
                                (*owner, operation, version)).fetchone()
            if replay and replay["remaining_version"] == (review["version"] if review else None):
                deleted = review is None
            else:
                if not review:
                    abort(404)
                check_version(version, review["version"])
                if part and not review[part]:
                    abort(400, description="这份点评没有所选内容。")
                deleted = part is None or (part == "text" and not review["audio"]) or (part == "audio" and not review["text"])
                if deleted:
                    db.execute("DELETE FROM reviews WHERE answer_id=? AND role=?", owner)
                    remaining_version = None
                else:
                    text = "" if part == "text" else review["text"]
                    audio = None if part == "audio" else review["audio"]
                    db.execute("""UPDATE reviews SET text=?,audio=?,previous_version=NULL,updated_at=CURRENT_TIMESTAMP
                               WHERE answer_id=? AND role=?""", (text, audio, *owner))
                    remaining_version = db.execute("SELECT version FROM reviews WHERE answer_id=? AND role=?",
                                                   owner).fetchone()[0]
                if not db.execute("SELECT ever_unlocked FROM answers WHERE id=?",(answer_id,)).fetchone()[0]:
                    if deleted:
                        db.execute("DELETE FROM original_reviews WHERE answer_id=? AND role=?",owner)
                    elif part=="audio":
                        db.execute("UPDATE original_reviews SET audio=NULL WHERE answer_id=? AND role=?",owner)
                    elif part=="text":
                        db.execute("UPDATE original_reviews SET text='' WHERE answer_id=? AND role=?",owner)
                db.execute("""INSERT OR REPLACE INTO review_deletions
                           (answer_id,role,operation,version,remaining_version) VALUES (?,?,?,?,?)""",
                           (*owner, operation, version, remaining_version))
        collect_audio(folder)
        return jsonify(ok=True, deleted=deleted)

    @app.post("/api/transcribe")
    def transcribe_feedback():
        authorize("uploader", "reviewer")
        with receive_audio(request.files.get("audio"), folder) as (temp, _):
            try:
                text = run_transcription(recognize, temp)
            except Exception as exc:
                abort(422, description=speech_error(exc))
        return jsonify(text=text)

    @app.get("/media/<view_role>/answer/<int:answer_id>")
    def answer_recording(view_role, answer_id):
        authorize(*ROLES, media_role=view_role)
        with connect(folder) as db:
            row = db.execute("SELECT audio FROM answers WHERE id=?", (answer_id,)).fetchone()
        return serve_recording(row)

    @app.get("/media/<view_role>/review/<int:answer_id>/<owner>", defaults={"original":False})
    @app.get("/media/<view_role>/original/<int:answer_id>/<owner>", defaults={"original":True})
    def review_recording(view_role, answer_id, owner, original):
        role = authorize(*ROLES, media_role=view_role)
        if owner not in ("uploader","reviewer"):
            abort(404)
        with connect(folder,mode="ro") as db:
            db.execute("BEGIN")
            if role not in ("admin",owner) and db.execute("SELECT count(*) FROM reviews WHERE answer_id=?",(answer_id,)).fetchone()[0]!=2:
                abort(403,description="完成双评后可查看对方的点评。")
            table="original_reviews" if original else "reviews"
            row=db.execute("SELECT audio FROM "+table+" WHERE answer_id=? AND role=?",(answer_id,owner)).fetchone()
        version = request.args.get("v")
        if version is not None and (not row or version != row["audio"]):
            abort(404)
        return serve_recording(row)

    def serve_recording(row):
        if not row or not row["audio"]:
            abort(404)
        path = folder / "media" / row["audio"]
        try:
            return send_file(path, mimetype=AUDIO_MIME[path.suffix[1:]], conditional=True, etag=True)
        except FileNotFoundError:
            abort(404)

    install_routes(app,folder,authorize,plain,serve_recording,worker)
    install_round_routes(app, folder, authorize, plain, serve_recording)
    from app_api import install_app_routes
    from collection_api import install_collection
    from studio_api import install_studio
    from editorial_api import install_editorial
    from editorial_preparation import restore_approved_publications
    from feedback_api import install_feedback_routes

    if os.environ.get("KKL_NOTEBOOK_DIR"):
        from notebook_routes import install_notebook
        install_notebook(app, folder, authorize, login, recognize)
    install_editorial(app, folder, authorize, plain, save_question, recognize)
    install_collection(app, folder, authorize, start_worker=start_worker and data_dir is None)
    install_studio(app, folder, authorize)
    device_context = install_app_routes(app, folder, serve_recording, authorize, start_worker=start_worker)
    if app.extensions.get("notebook"):
        from learner_web import install_learner_web
        from direct_review import install_direct_review
        install_learner_web(app, folder)
        install_direct_review(app, folder, device_context[0], start_worker=start_worker)
    install_feedback_routes(app, folder, authorize, *device_context, transcriber=recognize)
    restore_approved_publications(folder)
    return app


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    for command in ("links", "serve"):
        p = sub.add_parser(command)
        p.add_argument("--port", type=int, default=PORT)
        if command == "links":
            p.add_argument("--base-url", default=os.environ.get("REVIEW_BASE_URL"))
    sub.add_parser("organize-feedback", help="整理考生反馈")
    args = parser.parse_args()
    app = create_app(start_worker=args.command == "serve")
    if args.command == "links":
        for role, address in entry_links(app, args.base_url or f"http://127.0.0.1:{args.port}").items():
            print(f"{role}  {address}")
        return
    from feedback_api import run_feedback_job, start_feedback_scheduler
    if args.command == "organize-feedback":
        import json
        print(json.dumps(run_feedback_job(app), ensure_ascii=False))
        return
    from editorial_intake import start_intake_sorter
    from editorial_preparation import start_preparation_worker
    start_intake_sorter(app)
    start_preparation_worker(app)
    start_feedback_scheduler(app)
    from waitress import serve
    serve(app, host="127.0.0.1", port=args.port, threads=8,
          url_scheme=urlsplit(os.environ.get("REVIEW_BASE_URL", "")).scheme or "http",
          max_request_body_size=MAX_AUDIO_BYTES + 1024 * 1024)


if __name__ == "__main__":
    main()
