"""Collaborative rubric editing, held-out evaluation and three-party approval."""
import hashlib
import json
import secrets
import time
from flask import abort, jsonify, request

from rubric_model import generate_feedback, model_info, rubric_for_question
from storage import ROLES, connect
from workflow_api import current_version, json_object, positive_id, same_generation

ROUND_QUERY = """SELECT r.*,v.title,v.body,v.author,v.freeze_after,v.frozen_at
                 FROM rubric_rounds r JOIN round_revisions v ON v.round_id=r.id AND v.revision=r.revision"""
ANSWERS = """SELECT a.id AS answer_id,q.body AS question,q.category,a.student,a.transcript,a.audio
             FROM answers a JOIN questions q ON q.id=a.question_id
             WHERE (SELECT count(*) FROM reviews WHERE answer_id=a.id)=2"""
# All samples ever used to revise or evaluate this round remain excluded. A duplicate
# recording re-uploaded under a different student/answer ID is still the same performance.
FRESH = """ AND a.id > ? AND length(trim(a.transcript))>0
            AND NOT EXISTS(SELECT 1 FROM round_samples s JOIN answers used ON used.id=s.answer_id
                           WHERE s.round_id=? AND (used.audio=a.audio OR trim(s.transcript)=trim(a.transcript)))"""


def one_round(db, rid):
    row = db.execute(ROUND_QUERY + " WHERE r.id=?", (rid,)).fetchone()
    if not row:
        abort(404, description="找不到这轮磨题。")
    return dict(row)


def require_state(row, revision, state):
    positive_id(revision, "细则修订号")
    same_generation(revision, row["revision"])
    if row["status"] != state:
        abort(409, description="本轮已进入其他阶段，请刷新后查看。")


def receipt(row):
    return jsonify(ok=True, id=row["id"], revision=row["revision"], status=row["status"])


def options(db, query, params=()):
    return [dict(answer_id=r["answer_id"], question=r["question"], category=r["category"], student=r["student"])
            for r in db.execute(query + " ORDER BY a.id DESC", params)]


def sample_snapshot(db, aid, fresh=None):
    sql, params = ANSWERS + " AND a.id=?", [aid]
    if fresh:
        sql += FRESH
        params.extend([fresh["freeze_after"], fresh["id"]])
    row = db.execute(sql, params).fetchone()
    if not row:
        abort(409, description="请选择冻结后新上传、已有转写且完成双评的独立作答。" if fresh
             else "磨题依据须选用两位专家均已提交点评的作答。")
    originals = [dict(r) for r in db.execute(
        "SELECT role,text,audio,version,updated_at,legacy FROM original_reviews WHERE answer_id=? ORDER BY role", (aid,))]
    if len(originals) != 2:
        abort(409, description="这份作答缺少完整的原始双评。")
    suggestions = [] if fresh else [dict(r) for r in db.execute(
        "SELECT role,text,rubric_id FROM rubric_suggestions WHERE answer_id=? ORDER BY id", (aid,))]
    return dict(row, originals=originals, suggestions=suggestions)


def save_sample(db, rid, revision, item, model=None, output=None):
    db.execute("""INSERT INTO round_samples(round_id,revision,answer_id,question,category,student,
                  transcript,originals,suggestions,model,output) VALUES(:rid,:rev,:answer_id,:question,
                  :category,:student,:transcript,:originals,:suggestions,:model,:output)""",
               dict(item, rid=rid, rev=revision, model=model, output=output,
                    originals=json.dumps(item["originals"], ensure_ascii=False),
                    suggestions=json.dumps(item["suggestions"], ensure_ascii=False)))


def material_view(row, role):
    obj = dict(row)
    obj["suggestions"] = json.loads(obj["suggestions"])
    obj["originals"] = json.loads(obj["originals"])
    for review in obj["originals"]:
        has_audio = bool(review.pop("audio"))
        review["audio_url"] = (f"{request.script_root}/media/{role}/round/{row['id']}/{review['role']}"
                               if has_audio else None)
    obj["audio_url"] = f"{request.script_root}/media/{role}/answer/{row['answer_id']}"
    return obj


def add_revision(db, row, title, body, role):
    revision = row["revision"] + 1
    db.execute("INSERT INTO round_revisions(round_id,revision,title,body,author) VALUES(?,?,?,?,?)",
               (row["id"], revision, title, body, role))
    db.execute("UPDATE rubric_rounds SET revision=?,status='draft' WHERE id=?", (revision, row["id"]))
    return dict(row, revision=revision, status="draft")


def votes(db, rid, revision):
    return [dict(r) for r in db.execute(
        "SELECT role,decision,note,created_at FROM round_decisions WHERE round_id=? AND revision=? ORDER BY role",
        (rid, revision))]


def install_round_routes(app, folder, authorize, plain, serve_recording):
    @app.get("/api/rounds")
    def list_rounds():
        authorize(*ROLES)
        with connect(folder, mode="ro") as db:
            db.execute("BEGIN")
            rounds = [dict(r) for r in db.execute(
                """SELECT r.id,v.title,r.status,r.revision,r.base_id,r.published_id,r.created_at
                   FROM rubric_rounds r JOIN round_revisions v ON v.round_id=r.id AND v.revision=r.revision
                   ORDER BY r.id DESC""")]
            return jsonify(rounds=rounds, source_options=options(db, ANSWERS),
                           current_id=current_version(db), model=model_info(app))

    @app.get("/api/rounds/<int:rid>")
    def round_detail(rid):
        role = authorize(*ROLES)
        with connect(folder, mode="ro") as db:
            db.execute("BEGIN")
            row = one_round(db, rid)
            groups = {}
            for sample in db.execute("SELECT * FROM round_samples WHERE round_id=? ORDER BY id", (rid,)):
                groups.setdefault(sample["revision"], []).append(material_view(sample, role))
            decisions = votes(db, rid, row["revision"])
            sources = groups.get(0, [])
            row["source_ids"] = [s["answer_id"] for s in sources]
            eligible = options(db, ANSWERS + FRESH, (row["freeze_after"], rid)) if row["status"] == "testing" and not decisions else []
            history = []
            for previous in db.execute("SELECT * FROM round_revisions WHERE round_id=? AND revision<? ORDER BY revision DESC",
                                       (rid, row["revision"])):
                rev = previous["revision"]
                history.append(dict(previous, tests=groups.get(rev, []), decisions=votes(db, rid, rev)))
            return jsonify(round=row, sources=sources, test_options=eligible, tests=groups.get(row["revision"], []),
                           decisions=decisions, history=history)

    @app.get("/media/<view_role>/round/<int:sid>/<owner>")
    def round_review_audio(view_role, sid, owner):
        authorize(*ROLES, media_role=view_role)
        with connect(folder, mode="ro") as db:
            # Archived samples keep the answer and its immutable original reviews pinned.
            # The live media reference also works on restored backups that canonicalize old filenames.
            original = db.execute("""SELECT o.audio FROM round_samples s JOIN original_reviews o
                                     ON o.answer_id=s.answer_id WHERE s.id=? AND o.role=?""",
                                  (sid, owner)).fetchone()
        return serve_recording(original)

    @app.post("/api/rounds")
    def start_round():
        role = authorize(*ROLES)
        data = json_object()
        ids = data.get("source_ids")
        if not isinstance(ids, list) or not ids or len(ids)>100 or any(type(i) is not int or i<=0 for i in ids):
            abort(400, description="请选择 1 至 100 份已完成双评的作答。")
        requested_base = positive_id(data.get("base_id"), "现行版本")
        title = plain(data["title"], "本轮名称", 200) if "title" in data else None
        operation = plain(data["operation_id"], "创建标识", 150) if "operation_id" in data else None
        if operation:
            canonical = json.dumps([requested_base, title, sorted(set(ids))], ensure_ascii=False)
            signature = hashlib.sha256(canonical.encode()).hexdigest()
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            if operation:
                prior = db.execute("SELECT round_id,request_hash FROM round_start_receipts WHERE role=? AND operation_id=?",
                                   (role, operation)).fetchone()
                if prior:
                    same_generation(signature, prior["request_hash"])
                    return receipt(one_round(db, prior["round_id"]))
            base = current_version(db)
            same_generation(requested_base, base)
            version = db.execute("SELECT title,body FROM rubric_versions WHERE id=?", (base,)).fetchone()
            title = title or version["title"]
            sources = [sample_snapshot(db, aid) for aid in dict.fromkeys(ids)]
            rid = db.execute("INSERT INTO rubric_rounds(base_id,status) VALUES(?,'draft')", (base,)).lastrowid
            db.execute("INSERT INTO round_revisions(round_id,revision,title,body,author) VALUES(?,1,?,?,?)",
                       (rid, title, version["body"], role))
            for item in sources:
                save_sample(db, rid, 0, item)
            if operation:
                db.execute("INSERT INTO round_start_receipts(role,operation_id,request_hash,round_id) VALUES(?,?,?,?)",
                           (role, operation, signature, rid))
            return receipt(one_round(db, rid))

    @app.patch("/api/rounds/<int:rid>")
    def edit_round(rid):
        role = authorize(*ROLES)
        data = json_object()
        title = plain(data.get("title"), "本轮名称", 200)
        body = plain(data.get("body"), "候选细则", 50000)
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            row = one_round(db, rid)
            require_state(row, data.get("revision"), "draft")
            if (row["title"], row["body"]) != (title, body):
                row = add_revision(db, row, title, body, role)
            return receipt(row)

    @app.post("/api/rounds/<int:rid>/freeze")
    def freeze_round(rid):
        authorize(*ROLES)
        data = json_object()
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            row = one_round(db, rid)
            if row["revision"] == data.get("revision") and row["status"] == "testing":
                return receipt(row)
            require_state(row, data.get("revision"), "draft")
            if current_version(db) != row["base_id"]:
                abort(409, description="现行细则已更新，请从最新版本开一轮磨题并核对差异。")
            db.execute("UPDATE rubric_rounds SET status='testing' WHERE id=?", (rid,))
            db.execute("""UPDATE round_revisions SET frozen_at=CURRENT_TIMESTAMP,
                          freeze_after=(SELECT value FROM last_ids WHERE name='answers') WHERE round_id=? AND revision=?""",
                       (rid, row["revision"]))
            return receipt(dict(row, status="testing"))

    @app.post("/api/rounds/<int:rid>/test")
    def test_round(rid):
        authorize("admin")
        data = json_object()
        revision, aid = positive_id(data.get("revision"), "细则修订号"), positive_id(data.get("answer_id"), "验证作答")
        token = secrets.token_hex(16)
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            row = one_round(db, rid)
            require_state(row, revision, "testing")
            params = (rid, revision, aid)
            if db.execute("SELECT 1 FROM round_samples WHERE round_id=? AND revision=? AND answer_id=?", params).fetchone():
                return receipt(row)
            if votes(db, rid, revision):
                abort(409, description="三方确认已经开始，本次验证作答已锁定。")
            sample = sample_snapshot(db, aid, row)
            criteria = rubric_for_question(row["body"], sample["category"], revision)
            now = int(time.time())
            db.execute("DELETE FROM round_inference WHERE expires_at<=?", (now,))
            if not db.execute("""INSERT OR IGNORE INTO round_inference(round_id,revision,answer_id,token,expires_at)
                                 VALUES(?,?,?,?,?)""", (*params, token, now+300)).rowcount:
                abort(409, description="该份作答正在测试，完成后请刷新。")
        # The provider receives a single immutable candidate and the anonymous held-out performance.
        # Leave the database unlocked during the model call; revalidate before storing its result.
        try:
            model, output = generate_feedback(app, sample["category"], sample["question"], sample["transcript"], criteria)
            with connect(folder) as db:
                db.execute("BEGIN IMMEDIATE")
                row = one_round(db, rid)
                require_state(row, revision, "testing")
                owned = db.execute("SELECT 1 FROM round_inference WHERE token=?", (token,)).fetchone()
                if not owned or votes(db, rid, revision) or sample_snapshot(db, aid, row) != sample:
                    abort(409, description="验证材料在测试中发生变化，请刷新并重新运行。")
                save_sample(db, rid, revision, sample, model, output)
                db.execute("DELETE FROM round_inference WHERE token=?", (token,))
                return receipt(row)
        finally:
            with connect(folder) as db:
                db.execute("DELETE FROM round_inference WHERE token=?", (token,))

    @app.post("/api/rounds/<int:rid>/decide")
    def decide_round(rid):
        role = authorize(*ROLES)
        data = json_object()
        revision = positive_id(data.get("revision"), "细则修订号")
        count = data.get("evidence_count")
        if type(count) is not int or count < 0:
            abort(400, description="请查看当前验证结果后再确认。")
        decision = data.get("decision")
        if decision not in ("approve", "revise"):
            abort(400, description="请选择通过或退回修改。")
        note = plain(data.get("note", ""), "确认意见", 10000, required=False)
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            row = one_round(db, rid)
            existing = db.execute("SELECT decision,note FROM round_decisions WHERE round_id=? AND revision=? AND role=?",
                                  (rid, revision, role)).fetchone()
            if existing and tuple(existing) == (decision, note):
                # A completed request can be safely retried. An old approval must
                # never look like confirmation of the reworked candidate.
                if row["revision"] == revision or (decision == "revise" and row["revision"] == revision+1):
                    return receipt(row)
            require_state(row, revision, "testing")
            tests = db.execute("SELECT count(*) FROM round_samples WHERE round_id=? AND revision=?", (rid,revision)).fetchone()[0]
            if tests != count or (decision == "approve" and not tests):
                abort(409, description="验证结果已经更新，请查看最新结果后再确认。")
            if db.execute("SELECT 1 FROM round_inference WHERE round_id=? AND revision=? AND expires_at>?",
                          (rid,revision,int(time.time()))).fetchone():
                abort(409, description="还有验证作答正在测试，完成后再确认。")
            db.execute("""INSERT INTO round_decisions(round_id,revision,role,decision,note) VALUES(?,?,?,?,?)
                          ON CONFLICT(round_id,revision,role) DO UPDATE SET decision=excluded.decision,note=excluded.note,
                          created_at=CURRENT_TIMESTAMP""", (rid,revision,role,decision,note))
            if decision == "revise":
                return receipt(add_revision(db, row, row["title"], row["body"], role))
            if len(votes(db, rid, revision)) == len(ROLES):
                if current_version(db) != row["base_id"]:
                    abort(409, description="现行细则已更新，请基于最新版本重新整理，本轮资料已保留。")
                vid = db.execute("""INSERT INTO rubric_versions(title,body,status,base_id,published_at)
                                    VALUES(?,?,'published',?,CURRENT_TIMESTAMP)""",
                                 (row["title"],row["body"],row["base_id"])).lastrowid
                db.execute("UPDATE rubric_settings SET current_id=?", (vid,))
                db.execute("UPDATE rubric_rounds SET status='published',published_id=? WHERE id=?", (vid,rid))
                row["status"] = "published"
            return receipt(row)
