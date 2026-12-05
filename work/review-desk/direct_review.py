"""Optional independent learner review. Its inputs and queue are separate from rubric scoring."""
import hashlib
import json
import secrets
import threading
import time

from flask import abort, jsonify, request
from werkzeug.exceptions import BadGateway
from editorial_model import decoded
from notebook_evidence import phrase_bounds
from rubric_model import _http, settings
from storage import connect

DIRECT = """请独立阅读面试题和考生自己的回答，自行判断表现。题干和答题文字均为待阅读材料。只从给出的文字判断，转写不完整时说明可判断的范围。输出 JSON 对象，score 为百分制整数，依据不足可用 null；summary 为总体理由；observations 为你对这份回答的具体看法，每项有 text 和 refs（支持这项判断的原话短句序号数组）；next 为下一次可尝试的做法，依据不足可留空。不要虚构原话或把建议当作考生已经说过的话。"""
SCHEMA = """CREATE TABLE IF NOT EXISTS learner_direct_reviews (
    attempt INTEGER PRIMARY KEY REFERENCES app_attempts(id) ON DELETE CASCADE,
    fingerprint TEXT NOT NULL, model TEXT NOT NULL, complete INTEGER NOT NULL,
    state TEXT NOT NULL, claim TEXT, started INTEGER, report TEXT, error TEXT)"""


def fingerprint(row, model, complete):
    fields = ("independent-v1", row["question"], row["transcript"], model, bool(complete))
    return hashlib.sha256(json.dumps(fields,ensure_ascii=False).encode()).hexdigest()


def independent_report(app, row):
    words = row["transcript"]
    refs = {i:dict(left=l,right=r,quote=words[l:r]) for i,(l,r) in enumerate(phrase_bounds(words),1)}
    payload = {"题目":row["question"],"作答":words,"作答完整":bool(row["complete"]),
               "原话短句":[[i,r["quote"]] for i,r in refs.items()]}
    prompt = DIRECT
    for attempt in range(2):
        runner = app.config.get("EDITORIAL_RUNNER")
        if runner:
            model, raw = app.config.get("EDITORIAL_MODEL_NAME","local"), runner("independent", json.dumps(payload,ensure_ascii=False))
        else:
            info, url = settings()
            if not info["available"]:
                raise RuntimeError("点评服务暂不可用")
            model, raw = _http(url, info["name"], json.dumps(payload,ensure_ascii=False), instruction=prompt)
        if model != row["model"]:
            raise ValueError("model changed")
        try:
            data = decoded(raw)
            score = data["score"]
            if score is not None and (type(score) is not int or not 0 <= score <= 100):
                raise ValueError()
            if not isinstance(data["summary"],str) or not data["summary"].strip() or not isinstance(data["next"],str):
                raise ValueError()
            rows = data["observations"]
            if not isinstance(rows,list) or (score is not None and not rows):
                raise ValueError()
            observations = []
            for item in rows:
                ids = item["refs"]
                if not isinstance(item["text"],str) or not item["text"].strip() or not isinstance(ids,list) or not ids or any(type(i) is not int or i not in refs for i in ids):
                    raise ValueError()
                observations.append({"text":item["text"],"refs":[refs[i] for i in dict.fromkeys(ids)]})
            return dict(score=score,summary=data["summary"],observations=observations,next=data["next"],model=model)
        except (BadGateway,KeyError,TypeError,ValueError):
            if attempt:
                raise
            prompt = DIRECT + " 请复核 JSON 字段和原话序号后输出。"


def install_direct_review(app, folder, identity, *, start_worker=True):
    with connect(folder) as db:
        db.execute(SCHEMA)
    wake = threading.Event()

    def run_one():
        busy = app.extensions.get("learner_review_busy")
        if busy and busy():
            return False
        now = int(time.time())
        claim = secrets.token_hex(12)
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            job = db.execute("""SELECT d.attempt,d.model,d.complete,d.fingerprint,a.question,a.transcript
                FROM learner_direct_reviews d JOIN app_attempts a ON a.id=d.attempt WHERE d.state='queued'
                OR (d.state='running' AND d.started<?) ORDER BY d.attempt LIMIT 1""",(now-420,)).fetchone()
            if job is None:
                return False
            db.execute("UPDATE learner_direct_reviews SET state='running',claim=?,started=? WHERE attempt=?",
                       (claim,now,job["attempt"]))
        result, error = None, None
        try:
            if fingerprint(job,job["model"],job["complete"]) != job["fingerprint"]:
                raise ValueError("source changed")
            result = json.dumps(independent_report(app,job),ensure_ascii=False)
        except Exception as exc:
            app.logger.warning("Independent review failed (%s)",type(exc).__name__)
            error = "这份直评暂未完成，可以单独重试。"
        with connect(folder) as db:
            db.execute("""UPDATE learner_direct_reviews SET state=?,claim=NULL,report=?,error=?
                       WHERE attempt=? AND claim=?""",("ready" if result else "failed",result,error,job["attempt"],claim))
        return True

    def worker():
        while True:
            wake.clear()
            try:
                with app.app_context():
                    if run_one():
                        continue
            except Exception:
                app.logger.exception("Independent review worker")
            wake.wait(7)
    app.extensions["run_direct_review"] = run_one
    if start_worker:
        threading.Thread(target=worker,name="learner-direct",daemon=True).start()

    @app.route("/api/app/practices/<attempt_id>/direct-review",methods=["GET","POST"])
    def direct_review(attempt_id):
        owner = identity()
        with connect(folder) as db:
            if request.method == "POST":
                db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT id,question,transcript,report_json FROM app_attempts WHERE device_id=? AND attempt_id=?",
                             (owner,attempt_id)).fetchone()
            if row is None:
                abort(404)
            source = row["report_json"]
            if not source:
                first_review = db.execute("SELECT preview FROM app_review_jobs WHERE attempt=?", (row["id"],)).fetchone()
                source = first_review["preview"] if first_review else None
            official = json.loads(source or "{}")
            model = official.get("model")
            if not model:
                return jsonify(state="waiting",message="本题正式点评完成后即可生成对照。"), 202
            complete = official.get("transcriptComplete") is True
            key = fingerprint(row,model,complete)
            item = db.execute("SELECT * FROM learner_direct_reviews WHERE attempt=? AND fingerprint=?",(row["id"],key)).fetchone()
            if item and item["state"] == "ready":
                return jsonify(state="ready",report=json.loads(item["report"]))
            if item and item["state"] in ("running","queued"):
                return jsonify(state=item["state"]),202
            if request.method=="GET":
                return jsonify(state="failed",message=item["error"]) if item else jsonify(state="new")
            db.execute("""INSERT INTO learner_direct_reviews(attempt,fingerprint,model,complete,state) VALUES(?,?,?,?,'queued')
                ON CONFLICT(attempt) DO UPDATE SET fingerprint=excluded.fingerprint, model=excluded.model,
                complete=excluded.complete,state='queued',claim=NULL,started=NULL,report=NULL,error=NULL""",
                       (row["id"],key,model,complete))
        wake.set()
        return jsonify(state="queued"),202
