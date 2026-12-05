"""Source receipts from collection agents and public, immutable question packages."""
import hmac
import io
import json
import os
import re
import secrets
import threading
import time
from werkzeug.exceptions import HTTPException
from flask import abort, jsonify, request, send_file

import editorial_batches as batches
from collection_api import receipt_body, same_question
from editorial_classification import current_skill, prepare, record_fresh_guess, review_reason, reviewed_predictions
from editorial_model import SORT, ask, decoded
from storage import connect
from workflow_api import category_name, json_object, positive_id
from workflow_schema import CATEGORIES


def media_url(key):
    return f"{request.script_root}/api/app/videos/{key}.mp4"


def public_release(row):
    return dict(id=row["app_key"], **{k: row[k] for k in (
        "question_id", "version", "title", "body", "category", "topic", "source")},
                video_url=media_url(row["video_key"]))


def install_catalog(app, folder):
    @app.get("/api/app/catalog")
    def published_questions():
        if flow := app.extensions.get("notebook"):
            from mobile_catalog import active_catalog
            with connect(folder, mode="ro") as db:
                return jsonify(active_catalog(flow, db, request.script_root))
        with connect(folder, mode="ro") as db:
            rows = db.execute("""SELECT r.* FROM question_releases r JOIN (
                SELECT app_key,max(version) AS version FROM question_releases GROUP BY app_key
                ) latest USING(app_key,version) ORDER BY r.question_id""")
            return jsonify(questions=[public_release(row) for row in rows])

    @app.get("/api/app/catalog/<key>/<int:version>")
    def published_version(key, version):
        if flow := app.extensions.get("notebook"):
            from mobile_catalog import cloud_release, release
            with connect(folder, mode="ro") as db:
                row = release(flow, key, version) or cloud_release(db, key, version, mount=request.script_root)
            if row is None:
                abort(404)
            return jsonify(row)
        with connect(folder, mode="ro") as db:
            row = db.execute("SELECT * FROM question_releases WHERE app_key=? AND version=?", (key,version)).fetchone()
            if not row:
                abort(404)
            return jsonify(public_release(row))

    @app.get("/api/app/videos/<key>.mp4")
    def reading_video(key):
        if not re.fullmatch(r"[a-f0-9]{64}", key):
            abort(404)
        with connect(folder,mode="ro") as db:
            row = db.execute("""SELECT content FROM editorial_videos WHERE key=? AND
                EXISTS (SELECT 1 FROM question_releases WHERE video_key=?)""", (key,key)).fetchone()
        if not row:
            abort(404)
        return send_file(io.BytesIO(row["content"]), mimetype="video/mp4", conditional=True,
                         download_name=key+".mp4", etag=key)


def sort_receipt(app, folder, rid, *, manual=False):
    claim = secrets.token_hex(12)
    now = int(time.time())
    with connect(folder) as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("""SELECT j.*,i.raw,i.question_id,r.decision FROM editorial_sort_jobs j
                         JOIN editorial_inbox i ON j.receipt=i.id LEFT JOIN editorial_receipt_reviews r ON r.receipt=i.id WHERE j.receipt=?""",(rid,)).fetchone()
        if not row:
            abort(404)
        if row["status"]=="done":
            return dict(category=row["category"],title=row["title"])
        if (row["decision"] or row["question_id"] or (row["status"]=="working" and row["started"]>now-300)
                or (row["status"]=="failed" and not manual)):
            if manual: abort(409,description="题目已入库或正在整理，请稍后刷新。")
            return None
        raw = json.loads(row["raw"])
        skill = current_skill(db)
        db.execute("UPDATE editorial_sort_jobs SET status='working',claim=?,started=? WHERE receipt=?", (claim,now,rid))
    try:
        model,result = ask(app,"sort",SORT,dict(题干=raw["body"],材料=raw.get("materials",""),可选题型=CATEGORIES,
                                                分类说明=skill["markdown"],分类版本=skill["version"]))
        data = decoded(result)
        if (data.get("category") not in CATEGORIES or not isinstance(data.get("title"),str)
                or not data["title"].strip() or len(data["title"].strip())>200):
            abort(502,description="题型整理结果不完整，请重试。")
        result = dict(category=data["category"], title=data["title"].strip())
    except Exception as exc:
        message = exc.description if isinstance(exc,HTTPException) else "暂时无法完成整理，可以手动核对或重试。"
        with connect(folder) as db:
            db.execute("UPDATE editorial_sort_jobs SET status='failed',error=?,claim=NULL WHERE receipt=? AND claim=?",
                       (message,rid,claim))
        if manual:
            abort(503,description=message)
        return None
    with connect(folder) as db:
        db.execute("BEGIN IMMEDIATE")
        updated = db.execute("""UPDATE editorial_sort_jobs SET status='done',model=?,title=?,category=?,classification_version=?,error=NULL,claim=NULL
                      WHERE receipt=? AND claim=?""",(model,result["title"],result["category"],skill["version"],rid,claim))
        if updated.rowcount:
            original = same_question(db,receipt_body(raw))
            if not original:
                record_fresh_guess(db,rid,"deepseek",result["category"],skill["version"],receipt_body(raw))
            automatic,reason = review_reason(raw,result["category"],skill)
            if original:
                automatic,reason = False,"题库中已有相同题干，请核对已有题型。"
            elif automatic and current_skill(db)["version"] != skill["version"]:
                automatic,reason = False,"整理过程中分类规则已更新，请核对题型。"
            if automatic:
                batches.accept(db,rid,raw,result["title"],result["category"],"auto",reason,skill["version"],
                               app.extensions["intake_save_question"])
                # The new automatic label is excluded from the verified corpus.
                db.execute("UPDATE editorial_skill_cache SET dirty=0 WHERE id=1")
            else:
                db.execute("INSERT OR REPLACE INTO editorial_review_reasons VALUES(?,?)",(rid,reason))
    return result


def start_intake_sorter(app):
    if app.extensions.get("intake_sorter"):
        return app.extensions["intake_sorter"]
    folder = app.extensions["desk_data_dir"]
    wake,stop = threading.Event(),threading.Event()
    app.extensions["intake_sorter"] = dict(wake=wake,stop=stop)
    def loop():
        with app.app_context():
            while not stop.is_set():
                wake.clear()
                try:
                    with connect(folder,mode="ro") as db:
                        ids = [row[0] for row in db.execute("""SELECT j.receipt FROM editorial_sort_jobs j
                               JOIN editorial_inbox i ON i.id=j.receipt WHERE i.question_id IS NULL
                               AND NOT EXISTS (SELECT 1 FROM editorial_receipt_reviews r WHERE r.receipt=i.id)
                               AND (j.status='pending' OR (j.status='working' AND j.started<=?))
                               ORDER BY j.receipt LIMIT 20""",(int(time.time())-300,))]
                    for rid in ids:
                        if stop.is_set(): return
                        sort_receipt(app,folder,rid)
                    if ids: continue
                except Exception:
                    app.logger.exception("Question intake sorting interrupted")
                wake.wait(30)
    worker = threading.Thread(target=loop,name="intake-organizer",daemon=True)
    app.extensions["intake_sorter"]["thread"] = worker
    worker.start()
    return app.extensions["intake_sorter"]


def install_intake(app,folder,authorize,plain,save_question):
    with connect(folder) as db:
        db.execute("BEGIN IMMEDIATE")
        batches.prepare(db)
        prepare(db)
    app.extensions["intake_save_question"] = save_question
    from editorial_batch_api import install_search
    install_search(app,folder,authorize)

    def intake_key(db):
        return os.environ.get("REVIEW_INTAKE_TOKEN") or db.execute(
            "SELECT value FROM secrets WHERE name='agent_intake'").fetchone()[0]

    @app.get("/api/editorial/classification-skill")
    def get_classification_skill():
        supplied = request.headers.get("Authorization")
        with connect(folder) as db:
            if supplied is None:
                authorize("admin","uploader","reviewer")
            elif not hmac.compare_digest(supplied.encode(), ("Bearer "+intake_key(db)).encode()):
                abort(401, description="请提供收题专用密钥。")
            db.execute("BEGIN IMMEDIATE")
            requested = request.args.get("version")
            if requested:
                row = db.execute("SELECT payload FROM editorial_classification_versions WHERE version=?", (requested,)).fetchone()
                if not row:
                    abort(404,description="找不到这版分类说明。")
                return jsonify(json.loads(row["payload"]))
            skill = current_skill(db)
            return jsonify(**skill, verification=reviewed_predictions(db))

    @app.get("/api/editorial/intake-key")
    def intake_instructions():
        authorize("admin","uploader","reviewer")
        with connect(folder,mode="ro") as db:
            return jsonify(token=intake_key(db),url=request.url_root.rstrip("/")+"/api/editorial/intake",
                           classification_url=request.url_root.rstrip("/")+"/api/editorial/classification-skill",
                           batch_start_url=request.url_root.rstrip("/")+"/api/editorial/intake/batches/start",
                           batch_finish_url=request.url_root.rstrip("/")+"/api/editorial/intake/batches/finish",
                           template=dict(agent="收题助手",external_id="来源内唯一编号",source="题目出处",
                                         source_url="原文链接（选填）",source_kind="来源性质（选填）",
                                         body="完整题干",materials="选填材料",title="选填题名",category="综合分析",classification_version="本次读取的分类版本"))

    def verify_agent(db):
        request.max_content_length = 512 * 1024
        supplied = request.headers.get("Authorization","")
        if not hmac.compare_digest(supplied.encode(), ("Bearer "+intake_key(db)).encode()):
            abort(401,description="请提供收题专用密钥。")

    def external_batch(db,data):
        bid = positive_id(data.get("batch_id"),"批次编号")
        attempt = positive_id(data.get("attempt"),"尝试编号")
        row = batches.batch_row(db,bid)
        if row["kind"] != "external" or data.get("agent") != row["agent"]:
            abort(409,description="这批题属于另一项收题任务。")
        return row,attempt

    def envelope(row):
        return dict(batch_id=row["id"],attempt=row["attempt"],status=row["status"])

    @app.post("/api/editorial/intake/batches/start")
    def start_external_batch():
        with connect(folder) as db:
            verify_agent(db)
            data = json_object()
            agent = plain(data.get("agent"),"任务名称",100)
            key = plain(data.get("batch_key"),"本次任务编号",160)
            retry = data.get("retry_of")
            if retry is not None:
                positive_id(retry,"上次尝试编号")
            db.execute("BEGIN IMMEDIATE")
            row = batches.start(db,"external",agent,key,retry_of=retry)
            return jsonify(envelope(row))

    @app.post("/api/editorial/intake/batches/finish")
    def finish_external_batch():
        with connect(folder) as db:
            verify_agent(db)
            data = json_object()
            status = data.get("status")
            if status not in ("done","failed"):
                abort(400,description="请填本次任务已完成或失败。")
            error = plain(data.get("error",""),"情况说明",1000,required=status=="failed")
            db.execute("BEGIN IMMEDIATE")
            row,attempt = external_batch(db,data)
            batches.finish(db,row,attempt,status,error)
            return jsonify(envelope(batches.batch_row(db,row["id"])))

    @app.post("/api/editorial/intake")
    def submit_receipt():
        with connect(folder,mode="ro") as db:
            verify_agent(db)
        data = json_object()
        record = {k: plain(data.get(k),k,n) for k,n in (
            ("agent",100),("external_id",160),("source",1000),("body",16000))}
        for k,n in (("materials",4000),("title",200),("category",30),("app_key",120),("topic",60),
                    ("source_url",2000),("source_kind",100),("classification_version",64)):
            if data.get(k):
                record[k] = plain(data[k],k,n)
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            group,attempt = None,None
            if "batch_id" in data or "attempt" in data:
                group,attempt = external_batch(db,{**data,"agent":record["agent"]})
            rid,duplicate,fresh = batches.register(db,record,batch=group,attempt=attempt)
        worker = app.extensions.get("intake_sorter")
        if worker and fresh and not duplicate:
            worker["wake"].set()
        return jsonify(id=rid,duplicate=duplicate,batch_id=group["id"] if group else None)

    def record(db,rid):
        row = db.execute("SELECT * FROM editorial_inbox WHERE id=?", (rid,)).fetchone()
        if not row:
            abort(404)
        return row,json.loads(row["raw"])

    @app.post("/api/editorial/intake/<int:rid>/sort")
    def suggest_intake(rid):
        authorize("admin","uploader","reviewer")
        return jsonify(sort_receipt(app,folder,rid,manual=True))

    @app.post("/api/editorial/intake/<int:rid>/accept")
    def accept_intake(rid):
        role = authorize("admin","uploader","reviewer")
        data = json_object()
        category = category_name(data.get("category"))
        title = plain(data.get("title"),"题名",200)
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            row,raw = record(db,rid)
            prior = db.execute("SELECT * FROM editorial_receipt_reviews WHERE receipt=?", (rid,)).fetchone()
            if prior and (prior["decision"] == "skipped" or (prior["category"],prior["title"]) != (category,title)):
                abort(409,description="同事已处理这道题，请刷新查看。")
            if row["question_id"]:
                return jsonify(question_id=row["question_id"])
            if prior:
                abort(409,description="以前收录的原题已移除。")
            skill = current_skill(db)
            qid = batches.accept(db,rid,raw,title,category,role,"人工核对后收录。",skill["version"],save_question)
            current_skill(db)
        return jsonify(question_id=qid)

    @app.post("/api/editorial/intake/<int:rid>/skip")
    def skip_intake(rid):
        role = authorize("admin","uploader","reviewer")
        reason = plain(json_object().get("reason",""),"跳过原因",500,required=False) or "人工核对后跳过。"
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            row,_ = record(db,rid)
            prior = db.execute("SELECT decision FROM editorial_receipt_reviews WHERE receipt=?", (rid,)).fetchone()
            if prior and prior["decision"] == "skipped":
                return jsonify(skipped=True)
            if prior or row["question_id"]:
                abort(409,description="同事已收录这道题，请刷新查看。")
            batches.decide(db,rid,"skipped",role,reason,current_skill(db)["version"])
        return jsonify(skipped=True)
