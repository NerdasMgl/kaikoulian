"""A single-use feedback invitation. Secrets stay out of URLs sent to the server."""
import hashlib
import re
import secrets
import time
from uuid import uuid4

from flask import abort, jsonify, request, url_for

from storage import connect, receive_audio
from workflow_api import json_object

LIFETIME = 24 * 3600


def install_feedback_entry(app, folder, authorize, student_identity, practice_context, transcriber, save_feedback):
    from speech import transcribe_file
    recognize = transcriber or transcribe_file
    with connect(folder) as db:
        db.execute("""CREATE TABLE IF NOT EXISTS feedback_entries (
                   token_hash TEXT PRIMARY KEY, owner_id TEXT NOT NULL, kind TEXT NOT NULL,
                   practice_id TEXT, title TEXT, submission_id TEXT NOT NULL, expires INTEGER NOT NULL,
                   submitted INTEGER NOT NULL DEFAULT 0, takes INTEGER NOT NULL DEFAULT 0,
                   voice_hash TEXT, voice_claim TEXT, voice_started INTEGER, voice_result TEXT)""")
        db.execute("CREATE INDEX IF NOT EXISTS feedback_entries_expiry ON feedback_entries(expires)")

    def entry(db, *, for_speech=False):
        header = request.headers.get("Authorization", "")
        match = re.fullmatch(r"Feedback ([A-Za-z0-9_-]{43})", header)
        if not match:
            abort(401,description="请使用老师发来的完整反馈链接。")
        hashed = hashlib.sha256(match[1].encode()).hexdigest()
        row = db.execute("SELECT * FROM feedback_entries WHERE token_hash=?", (hashed,)).fetchone()
        if not row or row["expires"] <= int(time.time()):
            abort(410,description="反馈入口已过期，请向老师领取新链接。")
        if for_speech and row["submitted"]:
            abort(409,description="这条反馈已经提交。")
        return row

    def issue(db, owner, kind, practice=None):
        if kind not in ("feature","review"):
            abort(400,description="请选反馈用途。")
        if kind == "review" and (not practice or not practice["reviewed"]):
            abort(409,description="请先完成这次练习的点评。")
        secret = secrets.token_urlsafe(32)
        hashed = hashlib.sha256(secret.encode()).hexdigest()
        now = int(time.time())
        db.execute("DELETE FROM feedback_entries WHERE expires<=?",(now,))
        db.execute("""INSERT INTO feedback_entries(token_hash,owner_id,kind,practice_id,title,submission_id,expires)
                      VALUES(?,?,?,?,?,?,?)""",(hashed,owner,kind,practice["attempt_id"] if kind=="review" else None,
                                               practice["title"] if kind=="review" else None,str(uuid4()),now+LIFETIME))
        return jsonify(url=url_for("candidate_feedback_page",_external=True)+"#"+secret,expires_at=now+LIFETIME),201

    @app.get("/candidate-feedback")
    def candidate_feedback_page():
        return app.send_static_file("feedback-entry.html")

    @app.get("/api/feedback/practices")
    def feedback_practice_choices():
        authorize("admin","uploader","reviewer")
        before = request.args.get("before")
        if before is not None and (not re.fullmatch("[0-9]{1,19}",before) or not 0<int(before)<2**63):
            abort(400)
        term = request.args.get("search","").strip()
        if len(term)>160:
            abort(400)
        with connect(folder,mode="ro") as db:
            rows = db.execute("""SELECT id,title,attempt_id,created_at,report_json IS NOT NULL AS reviewed FROM
                    app_attempts WHERE (? IS NULL OR id<?) AND
                    (instr(title,?)>0 OR instr(attempt_id,?)>0 OR CAST(id AS TEXT)=?)
                    ORDER BY id DESC LIMIT 31""",(before,before,term,term,term)).fetchall()
        return jsonify(items=[dict(r) for r in rows[:30]],next_before=rows[29]["id"] if len(rows)>30 else None)

    @app.post("/api/feedback/practices/<int:row_id>/entry")
    def staff_issue_feedback(row_id):
        authorize("admin","uploader","reviewer")
        if not 0<row_id<2**63:
            abort(404)
        kind = json_object().get("kind")
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            practice = db.execute("""SELECT device_id,attempt_id,title,report_json IS NOT NULL AS reviewed
                                     FROM app_attempts WHERE id=?""",(row_id,)).fetchone()
            if not practice:
                abort(404)
            return issue(db, practice["device_id"], kind, practice)

    @app.post("/api/app/feedback-entry")
    def app_issue_feedback():
        owner = student_identity()
        data = json_object()
        kind = data.get("kind")
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            practice = None
            if kind == "review":
                pid = data.get("practice_id")
                if not isinstance(pid,str) or not 0 < len(pid) <=160:
                    abort(400)
                practice = db.execute("""SELECT attempt_id,title,report_json IS NOT NULL AS reviewed FROM app_attempts
                                         WHERE device_id=? AND attempt_id=?""",(owner,pid)).fetchone()
                if not practice:
                    abort(404)
            return issue(db,owner,kind,practice)

    @app.get("/api/feedback-entry")
    def feedback_entry_info():
        with connect(folder,mode="ro") as db:
            row = entry(db)
            return jsonify(kind=row["kind"],title=row["title"],submitted=bool(row["submitted"]))

    @app.post("/api/feedback-entry")
    def submit_feedback_entry():
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            row = entry(db)
            data = json_object()
            if set(data) - {"text","feature"}:
                abort(400,description="请通过本次反馈入口提交。")
            saved = dict(text=data.get("text"),feature=data.get("feature"),kind=row["kind"],
                         practice_id=row["practice_id"],submission_id=row["submission_id"])
            _,status = save_feedback(db,row["owner_id"],saved,practice_context)
            db.execute("""UPDATE feedback_entries SET submitted=1,voice_claim=NULL,voice_result=NULL,voice_hash=NULL
                          WHERE token_hash=? AND submitted=0""",(row["token_hash"],))
        return jsonify(received=True),status

    @app.post("/api/feedback-entry/transcription")
    def transcribe_entry():
        # Check the link before opening or decoding multipart content.
        with connect(folder,mode="ro") as db:
            entry(db,for_speech=True)
        with receive_audio(request.files.get("audio"),folder) as (temp,audio_hash):
            now = int(time.time())
            claim = secrets.token_hex(16)
            with connect(folder) as db:
                db.execute("BEGIN IMMEDIATE")
                row = entry(db,for_speech=True)
                if row["voice_hash"]==audio_hash and row["voice_result"]:
                    return jsonify(text=row["voice_result"])
                if row["voice_claim"] and row["voice_started"] > now-180:
                    abort(409,description="前一段录音正在转写，请稍后再试。")
                if row["takes"]>=8:
                    abort(429,description="本次入口的录音次数已用完，仍可直接打字。")
                db.execute("""UPDATE feedback_entries SET takes=takes+1,voice_claim=?,voice_started=?,
                           voice_hash=?,voice_result=NULL WHERE token_hash=?""",(claim,now,audio_hash,row["token_hash"]))
            try:
                text = recognize(temp)
                if not isinstance(text,str) or not text.strip():
                    raise ValueError("没有听清这段录音，请重录或直接打字。")
                text = text.strip()
                with connect(folder) as db:
                    db.execute("BEGIN IMMEDIATE")
                    row = entry(db,for_speech=True)
                    updated = db.execute("""UPDATE feedback_entries SET voice_claim=NULL,voice_result=?
                                            WHERE token_hash=? AND voice_claim=?""",(text,row["token_hash"],claim))
                    if updated.rowcount!=1:
                        abort(409,description="录音已更新，请核对当前转写。")
                return jsonify(text=text)
            except ValueError as exc:
                abort(422,description=str(exc)[:350])
            finally:
                with connect(folder) as db:
                    db.execute("UPDATE feedback_entries SET voice_claim=NULL WHERE token_hash=? AND voice_claim=?",
                               (row["token_hash"],claim))
