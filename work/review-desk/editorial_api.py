"""Collaborative, per-question rubric development and release."""
import hashlib
import json
import re
import secrets
from contextlib import nullcontext
from pathlib import Path

from flask import abort, jsonify, redirect, request, send_file, url_for

import editorial_preparation as prep
import editorial_simulation
from editorial_publication import publish_revision
from editorial_intake import install_catalog, install_intake, public_release
from editorial_preparation import guard, latest, question, records, trial
from editorial_schema import setup
from editorial_guidance import CATEGORY_GUIDANCE, TOPICS, common_rubric, draft_for_question
from storage import AUDIO_MIME, ROLES, connect, keep_audio, receive_audio, validate_audio
from workflow_api import category_name, json_object, positive_id, same_generation

NAMES = {"admin":"管理员","uploader":"专家一","reviewer":"专家二"}


def evidence_stamp(db, revision):
    return db.execute("""SELECT printf('%d.%d', coalesce(max(t.id),0),coalesce(max(o.id),0))
                      FROM editorial_trials t LEFT JOIN editorial_opinions o ON o.trial=t.id WHERE t.revision=?""",
                      (revision,)).fetchone()[0]


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def install_editorial(app, folder, authorize, plain, save_question, recognize):
    app.extensions["editorial_recognize"] = recognize
    with connect(folder) as db:
        db.execute("BEGIN IMMEDIATE")
        setup(db)
        db.execute("INSERT OR IGNORE INTO secrets VALUES('agent_intake',?)",(secrets.token_urlsafe(32),))
    install_catalog(app,folder)
    install_intake(app,folder,authorize,plain,save_question)

    def identity(qid):
        key = request.cookies.get("desk_expert_"+str(qid))
        if key and not request.headers.get("X-Desk-Role"):
            with connect(folder,mode="ro") as db:
                row = db.execute("SELECT id,name FROM editorial_experts WHERE token_hash=? AND question_id=?",
                                 (digest(key),qid)).fetchone()
            if row:
                return "guest-"+str(row["id"]),row["name"]
        role = authorize(*ROLES)
        return role,NAMES[role]

    editorial_simulation.install_simulation(app, folder, identity, question)

    @app.get("/api/editorial")
    def editorial_home():
        role = authorize(*ROLES)
        with connect(folder,mode="ro") as db:
            questions = records(db,"""SELECT q.id,q.title,q.category, (SELECT count(*) FROM editorial_revisions WHERE question_id=q.id) revisions,
                (SELECT max(version) FROM question_releases WHERE question_id=q.id) published FROM questions q ORDER BY q.id DESC""")
            inbox = records(db,"""SELECT i.id,i.source,i.raw,
                j.status,j.category AS suggested_category,j.title AS suggested_title,j.error AS sort_error
                FROM editorial_inbox i LEFT JOIN editorial_sort_jobs j ON j.receipt=i.id
                WHERE i.question_id IS NULL AND NOT EXISTS (SELECT 1 FROM editorial_receipt_reviews x
                WHERE x.receipt=i.id AND x.decision='skipped') ORDER BY i.id DESC""")
            for item in inbox:
                item["raw"] = json.loads(item["raw"])
            return jsonify(questions=questions,topics=TOPICS,inbox=inbox)

    @app.get("/api/editorial/guidance")
    def shared_guidance():
        authorize(*ROLES)
        return jsonify(title="通用评分细则", version="第一稿 · 讨论中", body=common_rubric(), categories=list(TOPICS), category_guidance=CATEGORY_GUIDANCE)

    def valid_topic(q, raw):
        category = category_name(q["category"])
        topic = plain(raw, "二级分类", 60)
        if topic not in TOPICS[category]:
            abort(400, description="请选择本题型下的二级分类。")
        return topic

    @app.post("/api/editorial/questions/<int:qid>/draft-rubric")
    def generate_draft(qid):
        role = authorize(*ROLES)
        data = json_object()
        apply = data.get("apply", False)
        if type(apply) is not bool:
            abort(400)
        with connect(folder, mode="ro") as db:
            q = question(db, qid)
            prep.check_batch(db,qid)
            category = category_name(q["category"])
            book = db.execute("SELECT topic FROM editorial_books WHERE question_id=?", (qid,)).fetchone()
            topic = book[0] if book else data.get("topic")
            if topic:
                topic = valid_topic(q, topic)
            if apply:
                base = guard(db, qid, data.get("revision"), allow_released=True)
        model, rubric = draft_for_question(app, q, TOPICS[category].get(topic, ""))
        if not apply:
            return jsonify(rubric=rubric, topic=topic, model=model)
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            guard(db, qid, base["id"], allow_released=True)
            same_generation(question(db, qid), q)
            if rubric == base["rubric"]:
                return jsonify(revision=base["id"], rubric=rubric, topic=topic, model=model)
            rid = db.execute("""INSERT INTO editorial_revisions(question_id,previous_id,rubric,author)
                             VALUES(?,?,?,?)""", (qid, base["id"], rubric, "DeepSeek · " + NAMES[role])).lastrowid
        return jsonify(revision=rid, rubric=rubric, topic=topic, model=model)

    @app.post("/api/editorial/questions/<int:qid>/start")
    def start(qid):
        role = authorize(*ROLES)
        data = json_object()
        rubric = plain(data.get("rubric",""),"初稿",20000,False)
        with connect(folder, mode="ro") as db:
            q = question(db, qid)
            prep.check_batch(db,qid)
            topic = valid_topic(q, data.get("topic"))
            if db.execute("SELECT 1 FROM editorial_books WHERE question_id=?", (qid,)).fetchone():
                abort(409, description="这道题已经开始磨题，请刷新。")
        if not rubric:
            _, rubric = draft_for_question(app, q, TOPICS[q["category"]][topic])
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            same_generation(question(db, qid), q)
            if db.execute("SELECT 1 FROM editorial_books WHERE question_id=?", (qid,)).fetchone():
                abort(409, description="这道题已经开始磨题，请刷新。")
            key = plain(data.get("app_key") or f"desk-{qid}","题库编号",120)
            if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,119}",key):
                abort(400,description="题库编号只能使用英文字母、数字、短横线和下划线。")
            if db.execute("SELECT 1 FROM editorial_books WHERE app_key=?", (key,)).fetchone():
                abort(409,description="该题库编号已绑定其他题。")
            db.execute("INSERT INTO editorial_books VALUES(?,?,?)",(qid,key,topic))
            rid = db.execute("INSERT INTO editorial_revisions(question_id,rubric,author) VALUES(?,?,?)",(qid,rubric,NAMES[role])).lastrowid
        return jsonify(revision=rid)

    @app.post("/api/editorial/questions/<int:qid>/invite")
    def invite(qid):
        authorize(*ROLES)
        name = plain(json_object().get("name"),"专家姓名",80)
        key = secrets.token_urlsafe(32)
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            latest(db,qid)
            db.execute("INSERT INTO editorial_experts(question_id,name,token_hash) VALUES(?,?,?)",(qid,name,digest(key)))
        return jsonify(url=url_for("expert_invitation", key=key, _external=True))

    @app.get("/editorial/invite/<key>")
    def expert_invitation(key):
        with connect(folder,mode="ro") as db:
            row = db.execute("SELECT question_id FROM editorial_experts WHERE token_hash=?",(digest(key),)).fetchone()
        if not row: abort(404)
        qid = row[0]
        response = redirect(url_for("guest_room",qid=qid),code=303)
        response.set_cookie("desk_expert_"+str(qid),key,max_age=60*86400,httponly=True,samesite="Lax",
                            secure=request.is_secure,path=request.script_root or "/")
        return response

    @app.get("/editorial/room/<int:qid>")
    def guest_room(qid):
        identity(qid)
        return app.send_static_file("editorial-guest.html")

    def feedback_page(db,qid,before=None):
        from feedback_api import question_feedback
        page = question_feedback(db,qid,before=before)
        for item in page["items"]:
            ctx = item.get("context")
            if ctx and ctx.get("staff_audio_url"):
                ctx["staff_audio_url"] = url_for("editorial_audio",qid=qid,kind="feedback",item=item["id"])
        return page

    @app.get("/api/editorial/questions/<int:qid>/feedback")
    def more_question_feedback(qid):
        identity(qid)
        before = request.args.get("before",type=int)
        with connect(folder,mode="ro") as db:
            return jsonify(feedback_page(db,qid,before))

    @app.get("/api/editorial/questions/<int:qid>")
    def book(qid):
        person,name = identity(qid)
        with connect(folder,mode="ro") as db:
            db.execute("BEGIN")
            q = question(db,qid)
            binding = db.execute("SELECT app_key,topic FROM editorial_books WHERE question_id=?", (qid,)).fetchone()
            revisions = records(db,"SELECT * FROM editorial_revisions WHERE question_id=? ORDER BY id DESC",(qid,))
            answers = records(db,"SELECT id,student,transcript,audio FROM answers WHERE question_id=? AND trim(transcript)<>'' ORDER BY id DESC",(qid,))
            answers.extend(records(db,"SELECT -id AS id, 'App 练习 ' || id AS student,transcript,audio FROM app_attempts WHERE question_id=? AND trim(transcript)<>'' ORDER BY recorded_at DESC",(qid,)))
            current_samples = {a["id"]:(a["transcript"],a["audio"] or "") for a in answers}
            all_simulated = editorial_simulation.current_samples(db, qid)
            simulated_by_id = {item["id"]:item for item in all_simulated}
            simulations = [editorial_simulation.sample_view(qid, item) for item in all_simulated]
            simulated = editorial_simulation.active_sample(db, qid)
            for answer in answers:
                aid = answer["id"]
                answer["audio_url"] = url_for("editorial_audio",qid=qid,kind="answer" if aid>0 else "app-answer",item=abs(aid)) if answer.pop("audio") else None
            simulation = editorial_simulation.sample_view(qid, simulated)
            for rev in revisions:
                rev["evidence_stamp"] = evidence_stamp(db,rev["id"])
                rev["published"] = bool(db.execute("SELECT 1 FROM question_releases WHERE revision=?",(rev["id"],)).fetchone())
                rev["validation"] = prep.validation_status(db,qid,rev["id"])
                rev["verdicts"] = records(db,"SELECT person,name,decision FROM editorial_verdicts WHERE revision=?", (rev["id"],))
                rev["trials"] = records(db,"SELECT * FROM editorial_trials WHERE revision=? ORDER BY id DESC",(rev["id"],))
                for run in rev["trials"]:
                    sim = simulated_by_id.get(run["simulation_id"])
                    matches = (sim["transcript"]==run["transcript"] if sim else not run["simulation_id"] and
                               current_samples.get(run["answer_id"])==(run["transcript"],run["audio"]))
                    run["matches_current"] = bool(matches and (run["question"],run["category"])==(q["body"],q["category"]))
                    run["audio_url"] = url_for("editorial_audio",qid=qid,kind="trial",item=run["id"]) if run.pop("audio") else None
                    for field in ("before_output","after_output"):
                        if run[field]: run[field] = json.loads(run[field])
                    run["opinions"] = records(db,"SELECT id,person,name,text,audio,judgment,created_at FROM editorial_opinions WHERE trial=? ORDER BY id",(run["id"],))
                    for note in run["opinions"]:
                        note["audio_url"] = url_for("editorial_audio",qid=qid,kind="opinion",item=note["id"]) if note.pop("audio") else None
            released = [public_release(row) for row in db.execute("SELECT * FROM question_releases WHERE question_id=? ORDER BY version DESC",(qid,))]
            page = feedback_page(db,qid)
            raw = db.execute("SELECT raw FROM editorial_inbox WHERE question_id=? ORDER BY id LIMIT 1",(qid,)).fetchone()
            suggested = json.loads(raw["raw"]) if raw else {}
            return jsonify(question=q,book=dict(binding) if binding else None,person=person,name=name,topics=TOPICS,
                           answers=answers,simulation=simulation,simulations=simulations,workflow=prep.workflow(db,qid,person),revisions=revisions,releases=released,feedback=page["items"],feedback_before=page["next_before"],
                           suggested={k:suggested.get(k,"") for k in ("topic","app_key")},
                           experts=records(db,"SELECT name FROM editorial_experts WHERE question_id=? ORDER BY id",(qid,)))

    @app.get("/api/editorial/questions/<int:qid>/audio/<kind>/<int:item>")
    def editorial_audio(qid,kind,item):
        identity(qid)
        with connect(folder,mode="ro") as db:
            if kind=="trial":
                key = trial(db,qid,item)["audio"]
            elif kind in ("answer","app-answer","simulation"):
                table = {"answer":"answers","app-answer":"app_attempts","simulation":"editorial_simulations"}[kind]
                row = db.execute(f"SELECT audio FROM {table} WHERE question_id=? AND id=?", (qid,item)).fetchone()
                key = row["audio"] if row else None
            elif kind=="feedback":
                row = db.execute("""SELECT a.audio FROM candidate_feedback f JOIN app_attempts a
                       ON a.device_id=f.owner_id AND a.attempt_id=f.practice_id AND a.question_id=f.question_id
                       WHERE f.id=? AND f.question_id=? AND f.kind='review'""",(item,qid)).fetchone()
                key = row["audio"] if row else None
            elif kind=="opinion":
                row = db.execute("SELECT trial,audio FROM editorial_opinions WHERE id=?", (item,)).fetchone()
                if not row: abort(404)
                trial(db,qid,row["trial"])
                key = row["audio"]
            else:
                abort(404)
        if not key or not (folder/"media"/key).is_file(): abort(404)
        return send_file(folder/"media"/key,mimetype=AUDIO_MIME[Path(key).suffix[1:]],conditional=True)

    @app.post("/api/editorial/questions/<int:qid>/test")
    def run_test(qid):
        identity(qid)
        data = json_object()
        if "simulation_id" in data and "answer_id" in data:
            abort(400, description="请选择一份真人或模拟作答。")
        tid = prep.assess_sample(app, folder, qid, data.get("revision"), data.get("answer_id"), data.get("simulation_id"))
        return jsonify(id=tid)

    @app.post("/api/editorial/questions/<int:qid>/prepare")
    def prepare(qid):
        authorize(*ROLES)
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            q = question(db, qid)
            category_name(q["category"])
            prep.check_batch(db,qid)
            job = prep.enqueue_question(db, qid)
        prep.wake_worker(app)
        return jsonify(job_id=job)

    @app.post("/api/editorial/questions/<int:qid>/jobs/<int:jid>/retry")
    def retry_preparation(qid,jid):
        identity(qid)
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT * FROM editorial_preparation_jobs WHERE id=? AND question_id=?", (jid,qid)).fetchone()
            if not row:
                abort(404)
            if row["status"]=="failed":
                prep.check_batch(db,qid)
                if row["revision"]:
                    guard(db,qid,row["result_revision"] or row["revision"],allow_released=row["kind"]=="adjust")
                db.execute("UPDATE editorial_preparation_jobs SET status='pending',step='排队中',error=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?", (jid,))
        prep.wake_worker(app)
        return jsonify(job_id=jid)

    @app.post("/api/editorial/questions/<int:qid>/validation")
    def select_validation(qid):
        identity(qid)
        data = json_object()
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            job = prep.enqueue_validation(db,qid,data.get("revision"),data.get("answer_id"),
                                          retry_failed=data.get("retry_failed") is True)
        prep.wake_worker(app)
        return jsonify(job_id=job)

    @app.post("/api/editorial/questions/<int:qid>/transcribe")
    def transcribe_opinion(qid):
        identity(qid)
        from server import run_transcription, speech_error
        with receive_audio(request.files.get("audio"),folder) as (path,_):
            try:
                text = run_transcription(recognize,path)
            except Exception as exc:
                abort(422,description=speech_error(exc))
        return jsonify(text=text)

    @app.post("/api/editorial/questions/<int:qid>/trials/<int:tid>/judge")
    @app.post("/api/editorial/questions/<int:qid>/trials/<int:tid>/opinions")
    def opinion(qid,tid):
        person,name = identity(qid)
        data = request.form if request.mimetype=="multipart/form-data" else json_object()
        judgment = data.get("judgment")
        if request.path.endswith("/judge") and judgment not in ("solid","adjust"):
            abort(400,description="请选择点评到位或需要调整。")
        if judgment is not None and judgment not in ("solid","adjust"):
            abort(400,description="无效的试评判断。")
        operation = plain(data.get("operation_id"),"提交编号",120)
        text = plain(data.get("text",""),"意见",10000,False)
        upload = request.files.get("audio")
        if judgment=="solid":
            if upload or (text and text!="点评到位"):
                abort(400,description="需要说明修改意见时，请选择需要调整。")
            text = "点评到位"
        elif not text and upload is None:
            abort(400,description="请填写意见或录一段语音。")
        with (receive_audio(upload,folder) if upload is not None else nullcontext((None,None))) as (path,key):
            if path:
                validate_audio(path)
            with connect(folder) as db:
                db.execute("BEGIN IMMEDIATE")
                run = trial(db,qid,tid)
                existing = db.execute("""SELECT id,text,audio,judgment FROM editorial_opinions
                    WHERE person=? AND trial=? AND operation_id=?""",(person,tid,operation)).fetchone()
                if existing:
                    if (key,judgment)!=(existing["audio"],existing["judgment"]) or (text!=existing["text"] and not (key and not text)):
                        abort(409,description="相同提交编号已有其他意见。")
                    return jsonify(id=existing["id"])
                guard(db,qid,run["revision"],allow_released=judgment!="solid")
                if judgment=="solid":
                    duplicate = db.execute("SELECT id FROM editorial_opinions WHERE trial=? AND person=? AND judgment='solid'",
                                           (tid,person)).fetchone()
                    if duplicate:
                        return jsonify(id=duplicate[0])
                if key:
                    keep_audio(folder,path,key)
                nid = db.execute("""INSERT INTO editorial_opinions(trial,person,name,text,audio,operation_id,judgment)
                                    VALUES(?,?,?,?,?,?,?)""",(tid,person,name,text,key,operation,judgment)).lastrowid
                job = None
                if judgment=="solid":
                    current_final = db.execute("SELECT trial FROM editorial_validations WHERE revision=?", (run["revision"],)).fetchone()
                    if not current_final and not prep.pending_adjustment(db,run["revision"]):
                        choice = data.get("validation_sample","auto")
                        if choice=="auto" or choice=="ai":
                            aid = None
                        elif type(choice) is int and choice:
                            aid = choice
                        else:
                            abort(400,description="请选择有效的新作答。")
                        job = prep.enqueue_validation(db,qid,run["revision"],aid,prefer_real=choice=="auto")
                elif judgment=="adjust":
                    job = prep.enqueue_adjustment(db,qid,run["revision"],tid,name)
                    db.execute("""INSERT INTO editorial_validation_votes(trial,person,name,decision)
                        SELECT v.trial,?,?,'revise' FROM editorial_validations v WHERE v.revision=? AND v.trial=?
                        ON CONFLICT(trial,person) DO UPDATE SET decision='revise',created_at=CURRENT_TIMESTAMP""",
                               (person,name,run["revision"],tid))
                elif judgment is None and text!="点评到位":
                    # Older clients send a comment without an explicit sample-judgment field.
                    final = db.execute("SELECT trial FROM editorial_validations WHERE revision=?", (run["revision"],)).fetchone()
                    if final:
                        vote(db,final[0],person,name,"revise")
                if judgment!="solid" and not db.execute("SELECT 1 FROM question_releases WHERE revision=?",(run["revision"],)).fetchone():
                    db.execute("DELETE FROM editorial_verdicts WHERE revision=?", (run["revision"],))
        if job:
            prep.wake_worker(app)
        return jsonify(id=nid,job_id=job)

    @app.post("/api/editorial/questions/<int:qid>/revise")
    def revise(qid):
        _,name = identity(qid)
        data = json_object()
        ids = data.get("feedback_ids",[])
        if not isinstance(ids,list) or len(ids)>25 or any(type(x) is not int or x<=0 for x in ids):
            abort(400,description="每次最多选取 25 条考生反馈。")
        rid = prep.revise_from_evidence(app,folder,qid,data.get("revision"),name,ids)
        return jsonify(revision=rid)

    def vote(db,tid,person,name,decision):
        db.execute("""INSERT INTO editorial_validation_votes(trial,person,name,decision) VALUES(?,?,?,?)
            ON CONFLICT(trial,person) DO UPDATE SET decision=excluded.decision,created_at=CURRENT_TIMESTAMP
            WHERE editorial_validation_votes.decision<>excluded.decision""",
                   (tid,person,name,decision))

    @app.post("/api/editorial/questions/<int:qid>/validation/decision")
    def confirm_validation(qid):
        person,name = identity(qid)
        data = json_object()
        if data.get("decision")!="approve":
            abort(400,description="如需调整，请对这份终验点评提交具体意见。")
        tid = positive_id(data.get("trial_id"),"终验试评")
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            if db.execute("""SELECT 1 FROM question_releases r JOIN editorial_validations f ON f.revision=r.revision
                    JOIN editorial_validation_votes v ON v.trial=f.trial WHERE r.question_id=? AND r.revision=?
                    AND f.trial=? AND v.person=? AND v.decision='approve'""",
                    (qid, positive_id(data.get("revision"), "细则版本"), tid, person)).fetchone():
                return jsonify(ok=True, published=True)
            rev = guard(db,qid,data.get("revision"))
            v = db.execute("SELECT trial FROM editorial_validations WHERE revision=?", (rev["id"],)).fetchone()
            if not v or v[0]!=tid or prep.pending_adjustment(db,rev["id"]):
                abort(409,description="请刷新并核对本稿指定的新作答。")
            vote(db,tid,person,name,"approve")
            job = prep.enqueue_approved_publication(db, qid, rev["id"])
        if job:
            prep.wake_worker(app)
        return jsonify(ok=True, publish_job=job)

    @app.post("/api/editorial/questions/<int:qid>/decision")
    def decide(qid):
        # Older clients ask explicitly to confirm the whole revision after trying a new human answer.
        person,name = identity(qid)
        data = json_object()
        decision = data.get("decision")
        if decision not in ("approve","revise"):
            abort(400,description="请选择确认或继续修改。")
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            rev = guard(db,qid,data.get("revision"))
            rid = rev["id"]
            if "evidence_stamp" in data:
                same_generation(data["evidence_stamp"],evidence_stamp(db,rid))
            candidate = db.execute("""SELECT * FROM editorial_trials WHERE revision=? AND simulation_id IS NULL
                                      ORDER BY id DESC LIMIT 1""", (rid,)).fetchone()
            if not candidate:
                abort(409,description="请在本稿的新作答终验中确认。")
            db.execute("""INSERT INTO editorial_verdicts(revision,person,name,decision) VALUES(?,?,?,?)
                ON CONFLICT(revision,person) DO UPDATE SET decision=excluded.decision,created_at=CURRENT_TIMESTAMP""",
                       (rid,person,name,decision))
            managed = db.execute("""SELECT 1 FROM editorial_opinions o JOIN editorial_trials t ON t.id=o.trial
                JOIN editorial_revisions r ON r.id=t.revision WHERE r.question_id=? AND o.judgment IS NOT NULL
                UNION ALL SELECT 1 FROM editorial_preparation_jobs WHERE question_id=? AND kind='validate' LIMIT 1""", (qid,qid)).fetchone()
            final = db.execute("SELECT trial FROM editorial_validations WHERE revision=?", (rid,)).fetchone()
            if managed and final and decision=="revise":
                vote(db,final[0],person,name,"revise")
            if not managed:
                seen = prep.seen_samples(db,qid,except_trial=candidate["id"])
                if not final and seen and prep.is_fresh_sample(seen,candidate["answer_id"],None,candidate):
                    db.execute("INSERT INTO editorial_validations(revision,trial) VALUES(?,?)",(rid,candidate["id"]))
                    final = (candidate["id"],)
                if final and final[0]==candidate["id"]:
                    vote(db,final[0],person,name,decision)
            job = prep.enqueue_approved_publication(db, qid, rid) if decision=="approve" else None
        if job:
            prep.wake_worker(app)
        return jsonify(ok=True, publish_job=job)

    @app.post("/api/editorial/questions/<int:qid>/publish")
    def publish(qid):
        authorize(*ROLES)
        data = request.form if request.mimetype=="multipart/form-data" else json_object()
        try:
            version = int(data.get("revision"))
        except (ValueError,TypeError):
            abort(400,description="请提供已确认的细则版本。")
        row = publish_revision(folder, qid, version, generate=data.get("generate") is True, video=request.files.get("video"))
        return jsonify(public_release(row))
