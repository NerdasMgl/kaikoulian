"""Persisted, resumable preparation and comparison of one question at a time."""
import fcntl
import json
import re
import threading
import unicodedata
from contextlib import contextmanager

from flask import abort
from werkzeug.exceptions import Conflict, HTTPException

import editorial_model
import editorial_simulation
from editorial_guidance import TOPICS, draft_for_question
from storage import connect
from workflow_api import positive_id, same_generation


def records(db, sql, args=()):
    return [dict(r) for r in db.execute(sql, args)]


def question(db, qid):
    row = db.execute("SELECT id,title,body,category FROM questions WHERE id=?", (qid,)).fetchone()
    if not row:
        abort(404)
    return dict(row)


def latest(db, qid, expected=None):
    row = db.execute("SELECT * FROM editorial_revisions WHERE question_id=? ORDER BY id DESC LIMIT 1", (qid,)).fetchone()
    if not row:
        abort(409, description="请先为这道题准备初稿。")
    if expected is not None:
        same_generation(expected, row["id"])
    return dict(row)


def guard(db, qid, version, *, allow_released=False):
    row = latest(db, qid, positive_id(version, "细则版本"))
    if not allow_released and db.execute("SELECT 1 FROM question_releases WHERE revision=?", (version,)).fetchone():
        abort(409, description="本版已经发布。可以根据新意见创建下一版。")
    return row


def trial(db, qid, tid):
    row = db.execute("""SELECT t.* FROM editorial_trials t JOIN editorial_revisions r ON r.id=t.revision
        WHERE t.id=? AND r.question_id=?""", (tid, qid)).fetchone()
    if not row:
        abort(404)
    return dict(row)


def _enqueue(db, qid, kind, key, *, revision=None, tid=None, payload=None):
    db.execute("""INSERT OR IGNORE INTO editorial_preparation_jobs(question_id,kind,job_key,revision,trial,payload)
                  VALUES(?,?,?,?,?,?)""", (qid, kind, str(key), revision, tid, json.dumps(payload or {}, ensure_ascii=False)))
    return db.execute("SELECT id FROM editorial_preparation_jobs WHERE question_id=? AND kind=? AND job_key=?",
                      (qid, kind, str(key))).fetchone()[0]


def check_batch(db, qid):
    from editorial_batches import waiting_for_batch
    if waiting_for_batch(db, qid):
        abort(409, description="本题已归类，等同批疑难题全部核对后会一起开始准备。")


def enqueue_question(db, qid):
    """Called inside the transaction accepting a question. Never runs a model here."""
    return _enqueue(db, qid, "prepare", "initial")


def enqueue_adjustment(db, qid, revision, tid, name):
    job = _enqueue(db, qid, "adjust", revision, revision=revision, tid=tid, payload={"name": name})
    db.execute("""UPDATE editorial_preparation_jobs SET status='pending',error=NULL,step='排队中',updated_at=CURRENT_TIMESTAMP
                  WHERE id=? AND status='failed'""", (job,))
    return job


def _sample(db, qid, aid, simulation_id):
    if simulation_id is not None:
        positive_id(simulation_id, "模拟作答")
        for row in editorial_simulation.current_samples(db, qid):
            if row["id"] == simulation_id:
                return dict(transcript=row["transcript"], audio=row["audio"] or "")
        abort(409, description="找不到当前题干对应的模拟作答，请刷新。")
    if type(aid) is not int or not aid:
        abort(400, description="请选择这道题的一份作答。")
    table = "answers" if aid > 0 else "app_attempts"
    row = db.execute(f"SELECT transcript,coalesce(audio,'') audio FROM {table} WHERE question_id=? AND id=?",
                     (qid, abs(aid))).fetchone()
    if not row or not (row["transcript"] or "").strip():
        abort(409, description="这份真人作答尚无可用的转写。")
    return dict(row)


def _text_key(text):
    return re.sub(r"[\W_]+", "", unicodedata.normalize("NFKC", text or "").casefold())


def seen_samples(db, qid, except_trial=0):
    rows = records(db, """SELECT t.answer_id,t.simulation_id,t.transcript,t.audio FROM editorial_trials t
                          JOIN editorial_revisions r ON r.id=t.revision WHERE r.question_id=? AND t.id<>?""",
                   (qid, except_trial))
    rows.extend(records(db, """SELECT f.transcript,NULL answer_id,NULL simulation_id,'' audio
                           FROM editorial_feedback_basis f JOIN editorial_revisions r ON r.id=f.revision
                           WHERE r.question_id=? AND f.transcript<>''""", (qid,)))
    return rows


def is_fresh_sample(rows, aid, sim, sample):
    key = _text_key(sample["transcript"])
    return bool(key) and all(
        (not sim or sim != r["simulation_id"]) and (not aid or aid != r["answer_id"])
        and key != _text_key(r["transcript"]) and (not sample["audio"] or sample["audio"] != r["audio"])
        for r in rows)


def _matches_live_sample(db, qid, run):
    try:
        sample = _sample(db, qid, run["answer_id"], run["simulation_id"])
    except HTTPException:
        return False
    return sample["transcript"] == run["transcript"] and (bool(run["simulation_id"]) or sample["audio"] == run["audio"])


def fresh_answers(db, qid):
    seen = seen_samples(db, qid)
    rows = records(db, """SELECT id,student,transcript,coalesce(audio,'') audio FROM answers
                           WHERE question_id=? AND trim(transcript)<>'' ORDER BY id DESC""", (qid,))
    rows.extend(records(db, """SELECT -id id,'App 练习 '||id student,transcript,coalesce(audio,'') audio FROM app_attempts
                                WHERE question_id=? AND trim(transcript)<>'' ORDER BY id DESC""", (qid,)))
    return [row["id"] for row in rows if is_fresh_sample(seen, row["id"], None, row)]


def _known_trial(db, rid, q, aid, sim, sample):
    if sim:
        return db.execute("""SELECT id FROM editorial_trials WHERE revision=? AND simulation_id=?
                             AND question=? AND category=? AND transcript=?""",
                          (rid, sim, q["body"], q["category"], sample["transcript"])).fetchone()
    return db.execute("""SELECT id FROM editorial_trials WHERE revision=? AND answer_id=? AND simulation_id IS NULL
        AND question=? AND category=? AND transcript=? AND audio=?""",
                      (rid, aid, q["body"], q["category"], sample["transcript"], sample["audio"])).fetchone()


def assess_sample(app, folder, qid, version, aid=None, sim=None, *, reference=None, validation=False):
    """Score snapshots; a requested comparison reuses the exact result the expert judged."""
    with connect(folder, mode="ro") as db:
        db.execute("BEGIN")
        rev = guard(db, qid, version)
        q = question(db, qid)
        before, before_model = None, None
        if reference:
            old = trial(db, qid, reference)
            same_generation(old["revision"], rev["previous_id"])
            same_generation((old["question"], old["category"]), (q["body"], q["category"]))
            aid, sim = old["answer_id"], old["simulation_id"]
            sample = {k: old[k] for k in ("transcript", "audio")}
            before, before_model = old["after_output"], old["model"]
        else:
            sample = _sample(db, qid, aid, sim)
        if sim:
            aid = 0
        existing = _known_trial(db, version, q, aid, sim, sample)
        if existing and not validation:
            return existing[0]
        if validation and not is_fresh_sample(seen_samples(db, qid), aid, sim, sample):
            abort(409, description="这份作答已参与磨题，请换一份新的作答终验。")
        previous = db.execute("SELECT rubric FROM editorial_revisions WHERE id=?", (rev["previous_id"],)).fetchone()
        if not reference and previous and not validation:
            previous_run = _known_trial(db, rev["previous_id"], q, aid, sim, sample)
            if previous_run:
                old = trial(db, qid, previous_run[0])
                before, before_model = old["after_output"], old["model"]
    inputs = (app, q["category"], q["body"], sample["transcript"])
    if previous and not before and not validation:
        before_model, prior_report = editorial_model.assess(*inputs, previous["rubric"])
        before = json.dumps(prior_report, ensure_ascii=False)
    model, output = editorial_model.assess(*inputs, rev["rubric"])
    with connect(folder) as db:
        db.execute("BEGIN IMMEDIATE")
        guard(db, qid, version)
        same_generation(question(db, qid), q)
        if sim or not reference:
            live = _sample(db, qid, aid, sim)
            if sim:
                same_generation(live["transcript"], sample["transcript"])
                sample["audio"] = live["audio"]
            else:
                same_generation(live, sample)
        existing = _known_trial(db, version, q, aid, sim, sample)
        if existing and not validation:
            return existing[0]
        if validation:
            if not is_fresh_sample(seen_samples(db, qid), aid, sim, sample):
                abort(409, description="另一位专家已使用这份作答，请换一份新的作答终验。")
            if pending_adjustment(db, version):
                abort(409, description="本稿有调整意见，先完成改稿和重评。")
        tid = db.execute("""INSERT INTO editorial_trials(revision,answer_id,simulation_id,transcript,audio,question,category,
                model,before_model,before_output,after_output) VALUES(?,?,?,?,?,?,?,?,?,?,?)""", (version, aid, sim, sample["transcript"],
                sample["audio"], q["body"], q["category"], model, before_model, before, json.dumps(output, ensure_ascii=False))).lastrowid
        if validation:
            db.execute("INSERT INTO editorial_validations(revision,trial) VALUES(?,?)", (version, tid))
        db.execute("DELETE FROM editorial_verdicts WHERE revision=?", (version,))
        return tid


def _notes(db, rid):
    return records(db, """SELECT o.id,o.trial,o.name,o.text,o.audio,t.transcript,t.after_output FROM editorial_opinions o
        JOIN editorial_trials t ON t.id=o.trial WHERE t.revision=? AND
        (o.judgment='adjust' OR (o.judgment IS NULL AND o.text<>'点评到位')) ORDER BY o.id""", (rid,))


def revise_from_evidence(app, folder, qid, version, name, feedback_ids=(), *, job=None):
    with connect(folder, mode="ro") as db:
        db.execute("BEGIN")
        rev = guard(db, qid, version, allow_released=True)
        q = question(db, qid)
        notes = _notes(db, version)
        candidate = []
        for fid in dict.fromkeys(feedback_ids):
            item = db.execute("SELECT text,snapshot FROM candidate_feedback WHERE id=? AND question_id=? AND kind='review'",
                              (fid, qid)).fetchone()
            if not item:
                abort(404)
            evidence = json.loads(item["snapshot"])
            candidate.append(dict(id=fid, 原话=item["text"], 当时细则=evidence.get("rubric"), 当时点评=evidence.get("review"),
                                  当时作答=evidence.get("transcript") or ""))
        if not notes and not candidate:
            abort(409, description="请先指出哪句点评需要改，或选取本题的考生反馈。")
    transcribed = {}
    for n in notes:
        if not n["text"] and n["audio"]:
            from server import run_transcription
            try:
                n["text"] = run_transcription(app.extensions["editorial_recognize"], folder/"media"/n["audio"])
            except Exception:
                abort(422, description="录音已保存，暂时无法转写。转写服务恢复后可以重试。")
            transcribed[n["id"]] = n["text"]
    # Keep recognized speech even if the subsequent model request fails.
    if transcribed:
        with connect(folder) as db:
            db.executemany("UPDATE editorial_opinions SET text=? WHERE id=? AND text=''",
                           ((text, nid) for nid, text in transcribed.items()))
    material = [{"意见": n["text"], "作答": n["transcript"], "点评": json.loads(n["after_output"])} for n in notes]
    _, rubric = editorial_model.ask(app, "revise", editorial_model.REVISE, dict(
        题干=q["body"], 原细则=rev["rubric"], 专家意见=material, 选取的考生反馈=candidate))
    if rubric == rev["rubric"] or len(rubric) > 20000:
        abort(422, description="修改稿与上一稿相同或过长，请核对意见后重试。")
    basis = [n["id"] for n in notes]
    with connect(folder) as db:
        db.execute("BEGIN IMMEDIATE")
        guard(db, qid, version, allow_released=True)
        same_generation(question(db, qid), q)
        if basis != [n["id"] for n in _notes(db, version)]:
            if job:
                db.execute("""UPDATE editorial_preparation_jobs SET status='pending',step='合并刚收到的意见',
                              updated_at=CURRENT_TIMESTAMP WHERE id=?""", (job,))
                return None
            abort(409, description="刚刚收到新意见，请重新生成以便一起修改。")
        rid = db.execute("""INSERT INTO editorial_revisions(question_id,previous_id,rubric,author,basis)
                            VALUES(?,?,?,?,?)""", (qid, version, rubric, name, json.dumps(basis))).lastrowid
        db.executemany("INSERT INTO editorial_feedback_basis VALUES(?,?,?)", ((rid, x["id"], x["当时作答"]) for x in candidate))
        if job:
            db.execute("UPDATE editorial_preparation_jobs SET result_revision=?,step='用原作答重评' WHERE id=?", (rid, job))
        return rid


def baseline(db, qid):
    row = db.execute("""SELECT b.revision,b.model,coalesce(r.rubric,b.supplement) rubric
                        FROM editorial_baselines b LEFT JOIN editorial_revisions r ON r.id=b.revision
                        WHERE b.question_id=?""", (qid,)).fetchone()
    return dict(row) if row else None


def restore_initial_jobs(folder):
    """Resume eligible older questions without changing any historic assessments."""
    from editorial_batches import waiting_for_batch_sql
    with connect(folder) as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("""INSERT OR IGNORE INTO editorial_baselines(question_id,revision,model)
                      SELECT r.question_id,r.id,'DeepSeek' FROM editorial_revisions r
                      WHERE r.author='DeepSeek' AND r.previous_id IS NULL
                      AND r.id=(SELECT min(id) FROM editorial_revisions WHERE question_id=r.question_id)""")
        questions = db.execute(f"""SELECT q.id,EXISTS(SELECT 1 FROM editorial_revisions r WHERE r.question_id=q.id)
                                   FROM questions q WHERE q.category IN ({','.join('?' for _ in TOPICS)})
                                   AND NOT EXISTS(SELECT 1 FROM editorial_baselines b WHERE b.question_id=q.id)
                                   AND NOT {waiting_for_batch_sql()}""", tuple(TOPICS)).fetchall()
        for qid, has_history in questions:
            if has_history:
                _enqueue(db, qid, "baseline", "historical")
            else:
                enqueue_question(db, qid)


def initial_revision(app, folder, qid, *, topic=None, app_key=None, edit="", editor=None):
    """Caller owns the preparation lock for this question throughout the model request."""
    with connect(folder, mode="ro") as db:
        q = question(db, qid)
        check_batch(db, qid)
        if baseline(db, qid):
            return latest(db, qid)["id"]
        book = db.execute("SELECT app_key,topic FROM editorial_books WHERE question_id=?", (qid,)).fetchone()
        row = db.execute("SELECT raw FROM editorial_inbox WHERE question_id=? ORDER BY id LIMIT 1", (qid,)).fetchone()
        suggestion = json.loads(row[0]) if row else {}
    if q["category"] not in TOPICS:
        abort(409, description="先核对这道题属于哪一类，再重试准备。")
    topic = book["topic"] if book else (topic or suggestion.get("topic"))
    if not isinstance(topic, str) or topic not in TOPICS[q["category"]]:
        topic = "general"
    key = book["app_key"] if book else (app_key or suggestion.get("app_key"))
    if not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,119}", key):
        key = f"desk-{qid}"
    model, rubric = draft_for_question(app, q, TOPICS[q["category"]][topic])
    with connect(folder) as db:
        db.execute("BEGIN IMMEDIATE")
        same_generation(q, question(db, qid))
        check_batch(db, qid)
        existing = db.execute("SELECT id FROM editorial_revisions WHERE question_id=? ORDER BY id DESC LIMIT 1", (qid,)).fetchone()
        if existing:
            # An older, already reviewed manuscript keeps its original chain and trial evidence.
            db.execute("INSERT INTO editorial_baselines(question_id,model,supplement) VALUES(?,?,?)",
                       (qid, model, rubric))
            return existing[0]
        if not book:
            if db.execute("SELECT 1 FROM editorial_books WHERE app_key=?", (key,)).fetchone():
                abort(409, description="题库编号已用于其他题，请核对本题的关联编号。")
            db.execute("INSERT INTO editorial_books VALUES(?,?,?)", (qid, key, topic))
        rid = db.execute("INSERT INTO editorial_revisions(question_id,rubric,author) VALUES(?,?,?)",
                         (qid, rubric, "DeepSeek")).lastrowid
        db.execute("INSERT INTO editorial_baselines(question_id,revision,model) VALUES(?,?,?)", (qid, rid, model))
        enqueue_question(db, qid)
        if edit and edit != rubric:
            return db.execute("INSERT INTO editorial_revisions(question_id,previous_id,rubric,author) VALUES(?,?,?,?)",
                              (qid, rid, edit, editor)).lastrowid
        return rid


def pending_adjustment(db, revision):
    return db.execute("""SELECT id FROM editorial_preparation_jobs WHERE kind='adjust' AND revision=?
                         AND status<>'done'""", (revision,)).fetchone()


def participants(db, qid, version):
    return dict(db.execute("""SELECT 'guest-'||id,name FROM editorial_experts WHERE question_id=?
        UNION SELECT o.person,o.name FROM editorial_opinions o JOIN editorial_trials t ON t.id=o.trial
        JOIN editorial_revisions r ON r.id=t.revision WHERE r.question_id=? AND r.id<=?
        UNION SELECT v.person,v.name FROM editorial_validation_votes v JOIN editorial_trials t ON t.id=v.trial
        JOIN editorial_revisions r ON r.id=t.revision WHERE r.question_id=? AND r.id<=?
        UNION SELECT person,name FROM editorial_verdicts WHERE revision=?""", (qid, qid, version, qid, version, version)))


def _approved_sample(db, revision):
    return db.execute("""SELECT t.id FROM editorial_trials t JOIN editorial_opinions o ON o.trial=t.id
                         WHERE t.revision=? AND (o.judgment='solid' OR (o.judgment IS NULL AND o.text='点评到位'))
                         ORDER BY t.id DESC LIMIT 1""", (revision,)).fetchone()


def enqueue_validation(db, qid, version, aid=None, *, prefer_real=False, retry_failed=False):
    guard(db, qid, version)
    old = db.execute("SELECT id,payload,status FROM editorial_preparation_jobs WHERE question_id=? AND kind='validate' AND revision=?",
                     (qid, version)).fetchone()
    if old and not (retry_failed and old["status"] == "failed"):
        if aid is not None and json.loads(old["payload"]).get("answer_id") != aid:
            abort(409, description="本稿已经选定终验作答，请刷新。")
        return old["id"]
    if pending_adjustment(db, version) or not _approved_sample(db, version):
        abort(409, description="先完成本稿的试评判断，确认一份点评到位后再换新作答。")
    if aid is None and prefer_real:
        available = fresh_answers(db, qid)
        aid = available[0] if available else None
    if aid is not None:
        sample = _sample(db, qid, aid, None)
        if not is_fresh_sample(seen_samples(db, qid), aid, None, sample):
            abort(409, description="这份真人作答已经参与磨题，请另选一份。")
    payload = {"answer_id": aid}
    if old:
        db.execute("""UPDATE editorial_preparation_jobs SET status='pending',step='排队中',error=NULL,
                      payload=?,updated_at=CURRENT_TIMESTAMP WHERE id=?""", (json.dumps(payload), old["id"]))
        return old["id"]
    return _enqueue(db, qid, "validate", version, revision=version, payload=payload)


def validation_status(db, qid, revision):
    row = db.execute("SELECT trial FROM editorial_validations WHERE revision=?", (revision,)).fetchone()
    tid = row[0] if row else None
    votes = records(db, "SELECT person,name,decision FROM editorial_validation_votes WHERE trial=?", (tid,)) if tid else []
    people = participants(db, qid, revision)
    approvals = {v["person"] for v in votes if v["decision"] == "approve"}
    waiting = [dict(person=p, name=n) for p, n in people.items() if p not in approvals]
    good = bool(tid and approvals and not waiting and all(v["decision"] == "approve" for v in votes))
    if good:
        run = trial(db, qid, tid)
        q = question(db, qid)
        good = ((run["question"], run["category"]) == (q["body"], q["category"])
                and _matches_live_sample(db, qid, run) and not pending_adjustment(db, revision))
    return dict(trial_id=tid, votes=votes, participants=[dict(person=p, name=n) for p, n in people.items()],
                waiting=waiting, ready=bool(good))


def enqueue_approved_publication(db, qid, revision):
    final = validation_status(db, qid, revision)
    if not final["ready"]:
        return None
    job = _enqueue(db, qid, "publish", revision, revision=revision, tid=final["trial_id"])
    db.execute("""UPDATE editorial_preparation_jobs SET status='pending',step='等待生成考官念题视频',
        error=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='cancelled'""", (job,))
    return job


def restore_approved_publications(folder):
    with connect(folder) as db:
        db.execute("BEGIN IMMEDIATE")
        candidates = db.execute("""SELECT r.question_id,r.id FROM editorial_revisions r
            JOIN editorial_validations v ON v.revision=r.id
            WHERE r.id=(SELECT max(id) FROM editorial_revisions WHERE question_id=r.question_id)
            AND NOT EXISTS (SELECT 1 FROM question_releases WHERE revision=r.id)
            AND NOT EXISTS (SELECT 1 FROM editorial_preparation_jobs WHERE revision=r.id AND kind='publish'
                            AND status<>'cancelled')""").fetchall()
        for qid, revision in candidates:
            enqueue_approved_publication(db, qid, revision)


def _job_view(db, qid, revision):
    jobs = db.execute("""SELECT id,kind,status,step,error,revision,result_revision FROM editorial_preparation_jobs
        WHERE question_id=? AND status IN ('pending','working','failed') AND (revision IS NULL OR revision=? OR result_revision=?)
        ORDER BY CASE status WHEN 'working' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END,id DESC""", (qid, revision, revision))
    return next((job for job in jobs if job["kind"] != "publish" or validation_status(db, qid, revision)["ready"]), None)


def queue_summary(db, qid, person=None):
    current = db.execute("SELECT id FROM editorial_revisions WHERE question_id=? ORDER BY id DESC LIMIT 1", (qid,)).fetchone()
    rid = current[0] if current else None
    job = _job_view(db, qid, rid)
    data = dict(revision=rid, job_id=job["id"] if job else None, kind=job["kind"] if job else None,
                trial_id=None, needs_me=False)
    def state(status, label, action):
        return {**data, "status": status, "label": label, "next_action": action}
    if not rid:
        from editorial_batches import waiting_for_batch
        if waiting_for_batch(db, qid):
            return state("waiting_batch", "等同批核对", "同批疑难题核对完后将自动准备")
    if rid and db.execute("SELECT 1 FROM question_releases WHERE revision=?", (rid,)).fetchone() and not (job and job["kind"] == "adjust"):
        return state("published", "已发布", "查看正式版本")
    if job:
        if job["status"] == "failed":
            label = "V0 还没写好" if not rid or job["kind"] == "baseline" else "准备遇到问题"
            return state("failed", label, job["error"] or "可以重新开始这一步")
        if job["kind"] == "prepare" and not rid:
            return state("preparing", "正在准备 V0", "DeepSeek 会先根据本题和题型拟定基础评分细则")
        statuses = {"baseline": ("preparing", "正在补拟 V0"), "prepare": ("preparing", "正在准备"), "adjust": ("adjusting", "正在改稿"),
                    "validate": ("validating", "正在换新作答"), "publish": ("publishing", "正在上架")}
        return state(*statuses[job["kind"]], job["step"])
    if not rid:
        return state("new", "待准备", "准备细则、作答和第一份点评")
    final = validation_status(db, qid, rid)
    if final["trial_id"]:
        data["trial_id"] = final["trial_id"]
        if final["ready"]:
            return state("ready", "可发布", "发布到 App 题库")
        members = {p["person"] for p in final["participants"]}
        data["needs_me"] = bool(person and (not members or person in members) and not any(v["person"] == person for v in final["votes"]))
        return state("confirm", "待终验确认", "核对新作答和点评")
    trials = [r[0] for r in db.execute("SELECT id FROM editorial_trials WHERE revision=? ORDER BY id DESC", (rid,))]
    if not trials:
        return state("new", "待试评", "准备一份作答和点评")
    judged = {r[0] for r in db.execute("""SELECT DISTINCT o.trial FROM editorial_opinions o JOIN editorial_trials t ON t.id=o.trial
                           WHERE t.revision=? AND o.person=?""", (rid, person))}
    unseen = [tid for tid in trials if tid not in judged]
    data.update(trial_id=(unseen or trials)[0], needs_me=bool(person and unseen))
    return state("review", "待判断", "判断这份点评" if unseen else "换一份新作答终验")


def workflow(db, qid, person):
    data = queue_summary(db, qid, person)
    rid = data["revision"]
    data["job"] = dict(_job_view(db, qid, rid)) if data["job_id"] else None
    data["validation"] = validation_status(db, qid, rid) if rid else None
    data["can_validate"] = bool(rid and data["status"] == "review" and _approved_sample(db, rid))
    choose_sample = data["status"] == "review" or (data["status"] == "failed" and data["kind"] == "validate")
    data["fresh_answers"] = fresh_answers(db, qid) if rid and choose_sample else []
    return data


def _step(folder, jid, label):
    with connect(folder) as db:
        db.execute("UPDATE editorial_preparation_jobs SET step=?,updated_at=CURRENT_TIMESTAMP WHERE id=?", (label, jid))


def _process(app, job):
    folder = app.extensions["desk_data_dir"]
    qid, jid, rid = job["question_id"], job["id"], job["revision"]
    payload = json.loads(job["payload"])
    if job["kind"] == "publish":
        from editorial_publication import publish_revision
        from editorial_video import ReadingVideoError
        _step(folder, jid, "正在制作考官念题视频并上架")
        try:
            publish_revision(folder, qid, rid, generate=True, wait_for_model=True)
        except Conflict:
            # The question, participants or votes may have changed while the video was rendering.
            with connect(folder) as db:
                db.execute("BEGIN IMMEDIATE")
                db.execute("""UPDATE editorial_preparation_jobs SET status='cancelled',step='已按最新确认停止上架',
                    error=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?""", (jid,))
                current = db.execute("SELECT max(id) FROM editorial_revisions WHERE question_id=?", (qid,)).fetchone()[0]
                if rid == current:
                    enqueue_approved_publication(db, qid, rid)
            return None
        except ReadingVideoError as error:
            abort(422, description=str(error))
        return rid, job["trial"]
    if job["kind"] == "baseline":
        _step(folder, jid, "为已有磨题记录补拟 V0 基础评分细则")
        return initial_revision(app, folder, qid), None
    if job["kind"] == "prepare":
        _step(folder, jid, "根据通用、题型和题干拟定 V0")
        rid = initial_revision(app, folder, qid)
        with connect(folder, mode="ro") as db:
            earlier = db.execute("SELECT id FROM editorial_trials WHERE revision=? ORDER BY id DESC LIMIT 1", (rid,)).fetchone()
            published = db.execute("SELECT 1 FROM question_releases WHERE revision=?", (rid,)).fetchone()
            human = fresh_answers(db, qid) if not earlier and not published else []
        if published or earlier:
            return rid, earlier[0] if earlier else None
        if human:
            _step(folder, jid, "用本题已有的真人作答生成第一份点评")
            return rid, assess_sample(app, folder, qid, rid, aid=human[0])
        _step(folder, jid, "准备第一份模拟作答")
        simulated = editorial_simulation.ensure_sample(app, folder, qid, slot="initial")
        _step(folder, jid, "用本题细则生成第一份点评")
        return rid, assess_sample(app, folder, qid, rid, sim=simulated["id"])
    if job["kind"] == "adjust":
        new = job["result_revision"]
        if not new:
            _step(folder, jid, "按专家意见修改细则")
            new = revise_from_evidence(app, folder, qid, rid, payload["name"], job=jid)
            if not new:
                return None
        with connect(folder, mode="ro") as db:
            notes = _notes(db, rid)
            used = set(json.loads(latest(db, qid, new)["basis"]))
            refs = dict.fromkeys(n["trial"] for n in notes if n["id"] in used)
        _step(folder, jid, "用原作答重评并保留原分数")
        pairs = [assess_sample(app, folder, qid, new, reference=ref) for ref in refs]
        return new, pairs[0] if pairs else None
    with connect(folder, mode="ro") as db:
        guard(db, qid, rid)
        done = db.execute("SELECT trial FROM editorial_validations WHERE revision=?", (rid,)).fetchone()
        seen = seen_samples(db, qid)
        base_slot = f"validation-{rid}"
        variants = [r for r in editorial_simulation.current_samples(db, qid)
                    if r["slot"] == base_slot or r["slot"].startswith(base_slot + "-")]
    if done:
        return rid, done[0]
    aid, sim = payload.get("answer_id"), None
    if aid is None:
        _step(folder, jid, "准备一份从未用于磨题的模拟作答")
        # A staff member may have tried a generated transcript while its validation was still running.
        # Reuse an untouched slot after a restart; choose a new slot if that recording is now evidence.
        slot = next((r["slot"] for r in variants if is_fresh_sample(seen, 0, r["id"], r)),
                    base_slot if not variants else f"{base_slot}-{len(variants)+1}")
        row = editorial_simulation.ensure_sample(app, folder, qid, slot=slot,
                                                  exclude_transcripts=[r["transcript"] for r in seen])
        sim = row["id"]
    _step(folder, jid, "用定稿试评新作答")
    return rid, assess_sample(app, folder, qid, rid, aid, sim, validation=True)


@contextmanager
def question_lock(folder, qid):
    with (folder / "temp" / f"prepare-question-{qid}.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            yield False
            return
        yield True


def run_next_job(app):
    """The file lock spans model calls. A process exit releases it immediately."""
    folder = app.extensions["desk_data_dir"]
    with connect(folder, mode="ro") as db:
        jobs = records(db, """SELECT id,question_id FROM editorial_preparation_jobs j WHERE status IN ('pending','working')
            AND NOT EXISTS (SELECT 1 FROM editorial_preparation_jobs p WHERE p.question_id=j.question_id AND p.id<j.id
                            AND p.status IN ('pending','working'))
            ORDER BY CASE kind WHEN 'prepare' THEN 1 ELSE 0 END,id LIMIT 32""")
    for item in jobs:
        with question_lock(folder, item["question_id"]) as acquired:
            if not acquired:
                continue
            with connect(folder) as db:
                db.execute("BEGIN IMMEDIATE")
                job = db.execute("SELECT * FROM editorial_preparation_jobs WHERE id=? AND status IN ('pending','working')",
                                 (item["id"],)).fetchone()
                if not job:
                    continue
                db.execute("""UPDATE editorial_preparation_jobs SET status='working',error=NULL,updated_at=CURRENT_TIMESTAMP
                              WHERE id=?""", (job["id"],))
            try:
                result = _process(app, job)
                if result:
                    with connect(folder) as db:
                        db.execute("""UPDATE editorial_preparation_jobs SET status='done',step='已完成',error=NULL,
                            result_revision=?,result_trial=?,updated_at=CURRENT_TIMESTAMP WHERE id=?""", (*result, job["id"]))
            except Exception as exc:
                if not isinstance(exc, HTTPException):
                    app.logger.exception("Editorial preparation job %s failed", job["id"])
                reason = exc.description if isinstance(exc, HTTPException) else "这一步暂时未完成，已有材料已保留，可以重试。"
                with connect(folder) as db:
                    db.execute("UPDATE editorial_preparation_jobs SET status='failed',error=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
                               (reason, job["id"]))
            return True
    return False


def wake_worker(app):
    worker = app.extensions.get("editorial_preparation_worker")
    if worker:
        worker["wake"].set()


def start_preparation_worker(app):
    previous = app.extensions.get("editorial_preparation_worker")
    if previous:
        return previous
    wake, stop = threading.Event(), threading.Event()
    def loop():
        with app.app_context():
            while not stop.is_set():
                try:
                    if run_next_job(app):
                        continue
                except Exception:
                    app.logger.exception("Unable to read editorial preparation queue")
                wake.wait(2)
                wake.clear()
    threads = [threading.Thread(target=loop, name=f"question-preparation-{n+1}", daemon=True) for n in range(3)]
    worker = dict(wake=wake, stop=stop, threads=threads)
    app.extensions["editorial_preparation_worker"] = worker
    for thread in threads:
        thread.start()
    return worker
