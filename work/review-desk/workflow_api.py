"""Authenticated workflow operations for local rubric development."""

import json
import os
from pathlib import Path
import secrets
import sys
from contextlib import nullcontext
from flask import abort, jsonify, request

from storage import ROLES, collect_audio, connect, keep_audio, receive_audio, validate_audio
from workflow_schema import CATEGORIES, EXPERTS, drafts_view, workspace
from rubric_model import model_info, generate_pair, rubric_for_question


def json_object():
    obj = request.get_json()
    if not isinstance(obj, dict):
        abort(400, description="请提交有效的表单。")
    return obj


def category_name(name):
    if name not in CATEGORIES:
        abort(400, description="请选择一个有效题型。")
    return name


def same_generation(value, current):
    if value is None or value != current:
        abort(409, description="内容已在其他页面变化，请刷新并核对后重试。")


def positive_id(value, label):
    if type(value) is not int or value <= 0:
        abort(400, description="无效的" + label + "。")
    return value


def current_version(db):
    return db.execute("SELECT current_id FROM rubric_settings").fetchone()[0]


def require_editable_recording(db, answer):
    linked_work = db.execute(
        """SELECT 1 FROM reviews WHERE answer_id=:id
           UNION ALL SELECT 1 FROM review_drafts WHERE answer_id=:id
           UNION ALL SELECT 1 FROM original_reviews WHERE answer_id=:id
           UNION ALL SELECT 1 FROM rubric_suggestions WHERE answer_id=:id
           UNION ALL SELECT 1 FROM editorial_trials WHERE answer_id=:id
           UNION ALL SELECT 1 FROM model_runs WHERE answer_id=:id LIMIT 1""",
        {"id": answer["id"]},
    ).fetchone()
    if answer["ever_unlocked"] or linked_work:
        abort(409, description="这份作答已关联评审工作，原录音需要保留。可为该学生另录一份作答。")


def install_routes(app, folder, authorize, plain, serve_recording, worker):
    @app.post("/api/questions/ocr")
    def photo_to_text():
        authorize(*ROLES)
        from desk_ocr import recognize_upload

        return jsonify(text=recognize_upload(request.files.get("file")))

    @app.patch("/api/questions/<int:qid>/category")
    def change_category(qid):
        authorize(*ROLES)
        data = json_object()
        selected = category_name(data.get("category"))
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            q = db.execute("SELECT * FROM questions WHERE id=?", (qid,)).fetchone()
            if q is None:
                abort(404)
            if "version" in data:
                same_generation(data["version"], q["delete_version"])
            if selected != q["category"]:
                binding = db.execute("SELECT topic FROM editorial_books WHERE question_id=?", (qid,)).fetchone()
                if binding:
                    from editorial_api import TOPICS
                    topic = data.get("topic")
                    if not isinstance(topic, str) or topic not in TOPICS[selected]:
                        abort(400, description="请选择新题型对应的二级题本。")
                    db.execute("UPDATE editorial_books SET topic=? WHERE question_id=?", (topic, qid))
                db.execute(
                    "UPDATE questions SET category=?, delete_version=lower(hex(randomblob(16))) WHERE id=?",
                    (selected, qid),
                )
                if not q["category"]:
                    from editorial_batches import waiting_for_batch
                    from editorial_preparation import enqueue_question
                    if not binding and not waiting_for_batch(db, qid):
                        enqueue_question(db, qid)
        return jsonify(ok=True)

    @app.put("/api/workspace")
    def save_resume():
        role = authorize(*EXPERTS)
        data = json_object()
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            before = workspace(db, role)
            merged = dict(before)
            for key, limit in (
                ("category", 30),
                ("question_category", 30),
                ("section", 30),
                ("question_body", 50000),
                ("student", 120),
            ):
                if key in data:
                    merged[key] = plain(data[key], key, limit, required=False)
            if merged["category"]:
                category_name(merged["category"])
            if merged["question_category"]:
                category_name(merged["question_category"])
            if merged["section"] not in ("", "question", "upload", "review", "browse", "rubrics"):
                abort(400, description="无效的工作位置。")
            for field, table in (("question_id", "questions"), ("answer_id", "answers")):
                if field in data:
                    value = data[field]
                    if value is not None:
                        positive_id(value, field)
                        if not db.execute("SELECT 1 FROM " + table + " WHERE id=?", (value,)).fetchone():
                            abort(404)
                    merged[field] = value
            if merged["answer_id"]:
                parent = db.execute(
                    "SELECT question_id FROM answers WHERE id=?", (merged["answer_id"],)
                ).fetchone()
                if merged["question_id"] not in (None, parent[0]):
                    abort(409, description="作答和题目不匹配，请重新选择。")
            if merged != before:
                same_generation(data.get("version"), before["version"])
                merged["version"] = secrets.token_hex(16)
                db.execute(
                    """INSERT INTO workspaces(role,category,question_category,section,question_body,student,question_id,answer_id,version)
                           VALUES(:role,:category,:question_category,:section,:question_body,:student,:question_id,:answer_id,:version)
                           ON CONFLICT(role) DO UPDATE SET category=excluded.category,question_category=excluded.question_category,section=excluded.section,
                           question_body=excluded.question_body,student=excluded.student,question_id=excluded.question_id,
                           answer_id=excluded.answer_id,version=excluded.version""",
                    {"role": role, **merged},
                )
        return jsonify(workspace=merged)

    @app.put("/api/answers/<int:aid>/recording")
    def replace_answer_audio(aid):
        authorize(*ROLES)
        with receive_audio(request.files.get("audio"), folder) as (temp, key), connect(folder) as db:
            validate_audio(temp)
            db.execute("BEGIN IMMEDIATE")
            a = db.execute("SELECT * FROM answers WHERE id=?", (aid,)).fetchone()
            if not a:
                abort(404)
            if a["audio"] == key:
                return jsonify(ok=True, id=aid, recording_version=a["recording_version"])
            same_generation(request.form.get("version"), a["recording_version"])
            require_editable_recording(db, a)
            if db.execute(
                "SELECT id FROM answers WHERE question_id=? AND student=? AND audio=?",
                (a["question_id"], a["student"], key),
            ).fetchone():
                abort(409, description="该学生已有一份相同录音。")
            keep_audio(folder, temp, key)
            version = secrets.token_hex(16)
            db.execute(
                """UPDATE answers SET audio=?,recording_version=?,transcript='',transcript_checked=0,
                       transcript_error='',transcript_status='pending' WHERE id=?""",
                (key, version, aid),
            )
        if worker:
            worker.wake.set()
        collect_audio(folder)
        return jsonify(ok=True, id=aid, recording_version=version)

    @app.put("/api/answers/<int:aid>/draft")
    def save_draft(aid):
        role = authorize(*EXPERTS)
        upload = request.files.get("audio")
        args = request.form if not request.is_json else json_object()
        incoming = receive_audio(upload, folder) if upload is not None else nullcontext((None, None))
        with incoming as (temp, key), connect(folder) as db:
            if temp:
                validate_audio(temp)
            db.execute("BEGIN IMMEDIATE")
            if not db.execute("SELECT id FROM answers WHERE id=?", (aid,)).fetchone():
                abort(404)
            owner = (aid, role)
            prior = db.execute(
                "SELECT * FROM review_drafts WHERE answer_id=? AND role=?", owner
            ).fetchone()
            source = (
                prior
                or db.execute(
                    "SELECT text,audio FROM reviews WHERE answer_id=? AND role=?", owner
                ).fetchone()
            )
            text = (
                plain(args["text"], "草稿", 100000, required=False)
                if "text" in args
                else (source["text"] if source else "")
            )
            if not key and args.get("remove_audio") not in ("1", True):
                key = source["audio"] if source else None
            if prior and prior["audio"] == key and prior["text"] == text:
                return jsonify(draft=drafts_view(prior, role, request.script_root))
            same_generation(args.get("version", ""), prior["version"] if prior else "")
            if temp:
                keep_audio(folder, temp, key)
            if text or key:
                generation = secrets.token_hex(16)
                db.execute(
                    """INSERT INTO review_drafts(answer_id,role,text,audio,version) VALUES(?,?,?,?,?)
                           ON CONFLICT(answer_id,role) DO UPDATE SET text=excluded.text,audio=excluded.audio,
                           version=excluded.version,updated_at=CURRENT_TIMESTAMP""",
                    (*owner, text, key, generation),
                )
                saved = db.execute(
                    "SELECT * FROM review_drafts WHERE answer_id=? AND role=?", owner
                ).fetchone()
            else:
                db.execute("DELETE FROM review_drafts WHERE answer_id=? AND role=?", owner)
                saved = None
        collect_audio(folder)
        return jsonify(draft=drafts_view(saved, role, request.script_root))

    @app.get("/media/<view_role>/draft/<int:aid>")
    def read_draft_audio(view_role, aid):
        role = authorize(*EXPERTS, media_role=view_role)
        with connect(folder, mode="ro") as db:
            record = db.execute(
                "SELECT audio FROM review_drafts WHERE role=? AND answer_id=?", (role, aid)
            ).fetchone()
        if not record or request.args.get("v") != record["audio"]:
            abort(404)
        return serve_recording(record)

    @app.get("/api/backup/status")
    def backup_status():
        authorize(*ROLES)
        configured = os.environ.get("REVIEW_BACKUP_STATUS_FILE")
        if configured:
            path = Path(configured).expanduser()
        elif sys.platform == "darwin":
            backups = Path.home() / "Library/Application Support/Kaikoulian/review-backups"
            verified_drive = backups / "drive-daily/last-verified.json"
            path = verified_drive if verified_drive.is_file() else backups / "server-status.json"
        else:
            path = Path("/var/lib/kaikoulian-desk-backup/status.json")
        default = dict(
            enabled=False,
            destination="Mac mini",
            latest_business_date=None,
            last_verified_at=None,
            last_verified_date=None,
            pending_dates=[],
            message="暂无 Mac mini 校验回执",
        )
        try:
            with path.open(encoding="utf-8") as f:
                obj = json.load(f)
            if isinstance(obj, dict):
                default.update({k: obj[k] for k in default if k in obj})
                if isinstance(obj.get("observed_at"), str) and obj["observed_at"]:
                    default["observed_at"] = obj["observed_at"]
        except FileNotFoundError:
            pass
        except (ValueError, OSError):
            default["message"] = "备份回执暂时不可读，请核对备份服务。"
        return jsonify(default)

    @app.get("/api/rubrics")
    def list_rubrics():
        role = authorize(*ROLES)
        with connect(folder, mode="ro") as db:
            db.execute("BEGIN")
            query = "SELECT id,title,body,status,base_id,created_at,published_at FROM rubric_versions"
            if role != "admin":
                query += " WHERE status='published'"
            versions = [dict(r) for r in db.execute(query + " ORDER BY id DESC")]
            sq = "SELECT * FROM rubric_suggestions"
            params = ()
            if role != "admin":
                sq += " WHERE role=? OR answer_id IN (SELECT answer_id FROM reviews GROUP BY answer_id HAVING count(*)=2)"
                params = (role,)
            suggestions = [dict(r) for r in db.execute(sq + " ORDER BY id DESC", params)]
            result = dict(versions=versions, current_id=current_version(db), suggestions=suggestions)
            if role == "admin":
                result["model"] = model_info(app)
                result["runs"] = []
                for r in db.execute("SELECT * FROM model_runs ORDER BY id DESC"):
                    obj = dict(r)
                    obj["originals"] = json.loads(obj["originals"])
                    # The same database can be restored under a different URL prefix.
                    for ref in obj["originals"]:
                        key = ref.pop("audio", None)
                        ref["audio_url"] = (
                            f"{request.script_root}/media/admin/original/{r['answer_id']}/{ref['role']}?v={key}"
                            if key
                            else None
                        )
                    result["runs"].append(obj)
        return jsonify(result)

    @app.post("/api/rubrics")
    def create_rubric():
        authorize("admin")
        data = json_object()
        title = plain(data.get("title"), "细则名称", 200)
        body = plain(data.get("body"), "细则内容", 50000)
        status = data.get("status", "draft")
        if status == "published":
            abort(409, description="请在「本轮磨题」完成新作答验证，由两位专家和管理员共同确认后启用。")
        if status != "draft":
            abort(400, description="不支持的版本状态。")
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            base_id = current_version(db)
            same_generation(data.get("base_id"), base_id)
            version = db.execute(
                "INSERT INTO rubric_versions(title,body,status,base_id) VALUES(?,?,?,?)",
                (title, body, status, base_id),
            ).lastrowid
        return jsonify(ok=True, id=version)

    @app.post("/api/rubrics/<int:vid>/publish")
    def publish_rubric(vid):
        authorize("admin")
        with connect(folder, mode="ro") as db:
            record = db.execute("SELECT id FROM rubric_versions WHERE id=?", (vid,)).fetchone()
            if not record:
                abort(404)
            if current_version(db) != vid:
                abort(409, description="请在「本轮磨题」完成新作答验证，由两位专家和管理员共同确认后启用。")
        return jsonify(ok=True, id=vid)

    @app.post("/api/rubrics/suggestions")
    def suggest_rubric():
        role = authorize(*EXPERTS)
        data = json_object()
        aid = positive_id(data.get("answer_id"), "作答")
        text = plain(data.get("text"), "建议", 10000)
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            answer = db.execute("SELECT rubric_id FROM answers WHERE id=?", (aid,)).fetchone()
            if not answer:
                abort(404)
            if "rubric_id" in data:
                rubric_id = positive_id(data["rubric_id"], "细则")
                same_generation(rubric_id, current_version(db))
            else:
                rubric_id = answer["rubric_id"] or current_version(db)
            existing = db.execute(
                "SELECT id FROM rubric_suggestions WHERE answer_id=? AND role=? AND rubric_id=? AND text=?",
                (aid, role, rubric_id, text),
            ).fetchone()
            suggestion = (
                existing[0]
                if existing
                else db.execute(
                    "INSERT INTO rubric_suggestions(answer_id,role,rubric_id,text) VALUES(?,?,?,?)",
                    (aid, role, rubric_id, text),
                ).lastrowid
            )
        return jsonify(ok=True, id=suggestion)

    @app.post("/api/rubrics/runs")
    def compare_versions():
        authorize("admin")
        data = json_object()
        ids = data.get("answer_ids")
        if (
            not isinstance(ids, list)
            or not 1 <= len(ids) <= 25
            or any(type(i) != int or i <= 0 for i in ids)
        ):
            abort(400, description="请选择 1 至 25 份完成双评的作答。")
        old_id = positive_id(data.get("old_id"), "旧版本")
        new_id = positive_id(data.get("new_id"), "新版本")
        if old_id == new_id:
            abort(400, description="请选择两个不同版本。")
        with connect(folder, mode="ro") as db:
            db.execute("BEGIN")
            rubrics = [
                db.execute("SELECT body FROM rubric_versions WHERE id=?", (vid,)).fetchone()
                for vid in (old_id, new_id)
            ]
            if not all(rubrics):
                abort(404)
            inputs = []
            for aid in dict.fromkeys(ids):
                row = db.execute(
                    """SELECT answers.*,questions.body AS question,questions.category FROM answers JOIN questions
                               ON questions.id=answers.question_id WHERE answers.id=?""",
                    (aid,),
                ).fetchone()
                if not row:
                    abort(404)
                paired = (
                    db.execute("SELECT count(*) FROM reviews WHERE answer_id=?", (aid,)).fetchone()[0]
                    == 2
                )
                if not paired or not row["transcript"].strip():
                    abort(409, description="测试需要一份有转写文字且双评均已提交的作答。")
                originals = [
                    dict(r)
                    for r in db.execute(
                        "SELECT role,text,audio,updated_at,legacy FROM original_reviews WHERE answer_id=? ORDER BY role",
                        (aid,),
                    )
                ]
                criteria = [
                    rubric_for_question(rubric["body"], row["category"], version_id)
                    for rubric, version_id in zip(rubrics, (old_id, new_id))
                ]
                inputs.append((dict(row), originals, criteria))
        pairs = []
        for row, originals, criteria in inputs:
            model, old, new = generate_pair(
                app, row["category"], row["question"], row["transcript"], *criteria
            )
            pairs.append((row, originals, model, old, new))
        result = []
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            for row, originals, model, old, new in pairs:
                if not db.execute("SELECT 1 FROM answers WHERE id=?", (row["id"],)).fetchone():
                    abort(409, description="作答在测试期间已被删除。")
                rid = db.execute(
                    """INSERT INTO model_runs(answer_id,student,question,transcript,old_id,new_id,model,
                    old_output,new_output,originals) VALUES(?,?,?,?,?,?,?,?,?,?)""",
                    (
                        row["id"],
                        row["student"],
                        row["question"],
                        row["transcript"],
                        old_id,
                        new_id,
                        model,
                        old,
                        new,
                        json.dumps(originals, ensure_ascii=False),
                    ),
                ).lastrowid
                result.append(rid)
        return jsonify(ok=True, ids=result)

    @app.patch("/api/rubrics/runs/<int:rid>")
    def label_run(rid):
        authorize("admin")
        data = json_object()
        verdict = data.get("verdict")
        if verdict not in ("待议", "改进", "持平", "退步"):
            abort(400, description="请选择有效的测试结论。")
        note = plain(data.get("note", ""), "备注", 10000, required=False)
        with connect(folder) as db:
            if not db.execute(
                "UPDATE model_runs SET verdict=?,note=? WHERE id=?", (verdict, note, rid)
            ).rowcount:
                abort(404)
        return jsonify(ok=True)
