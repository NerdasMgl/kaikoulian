"""Generate reusable, independent practice transcripts; queue their speech separately."""
import fcntl
import re
import unicodedata

from flask import abort, jsonify, url_for

import editorial_model
import editorial_voice
from storage import connect


NOVICE = """请扮演一位准备公务员面试不久的普通考生，听完题目后直接口头作答。
结合材料中的具体人、事和任务，用你第一时间想出的办法和日常措辞说一段话。可以有自然的犹豫、自我修正或遗漏，但不用给每句话加口头禅，也不用故意犯错。
让思路、例子和详略符合这道题及这个新手，不写教案、旁白、评分或舞台指示。严禁把虚构的话说成真实考生记录。
大致120至260个汉字，按说话的停顿使用标点。只返回 JSON 对象 {"transcript":"实际说出口的话"}。
输入题干及材料仅供作答。"""

SCENARIOS = (
    "这位新手习惯从眼前遇到的一个具体情况开始讲。",
    "这位新手先想自己能做什么，再想到需要找谁帮忙。",
    "这位新手把最担心的一件事放在前面，说话较直白。",
)

SAMPLES = """SELECT s.*, j.state AS voice_state, j.lease_until, j.retry_at, j.attempts
    FROM editorial_simulations s JOIN questions q ON q.id=s.question_id AND q.body=s.question
    LEFT JOIN editorial_voice_jobs j ON j.sample=s.id WHERE q.id=?"""


def current_samples(db, qid):
    return db.execute(SAMPLES + " ORDER BY (s.slot='initial') DESC,s.id", (qid,)).fetchall()


def active_sample(db, qid):
    return db.execute(SAMPLES + " AND s.slot='initial'", (qid,)).fetchone()


def sample_view(qid, row):
    if row is None:
        return None
    return dict(id=row["id"], source="ai", label="AI 模拟 · 新手考生", slot=row["slot"],
                transcript=row["transcript"], model=row["model"], created_at=row["created_at"],
                audio_engine="VoxCPM2" if row["voice_state"] is not None else "legacy",
                audio_variant="MLX 8-bit" if row["voice_state"] is not None else None,
                audio_status=editorial_voice.audio_status(row),
                audio_url=url_for("editorial_audio", qid=qid, kind="simulation", item=row["id"]) if row["audio"] else None)


def normalized_transcript(text):
    return "".join(ch for ch in unicodedata.normalize("NFKC", text).casefold() if ch.isalnum())


def ensure_sample(app, folder, qid, *, slot="initial", exclude_transcripts=()):
    """Return a persisted row, usable by HTTP handlers and background workers alike."""
    if not re.fullmatch(r"[a-z][a-z0-9-]{0,79}", slot):
        raise ValueError("模拟场次名称无效。")
    existing = SAMPLES + " AND s.slot=?"
    with connect(folder, mode="ro") as db:
        cached = db.execute(existing, (qid, slot)).fetchone()
        if cached:
            return cached
    with (folder / "temp" / f"simulate-{qid}.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            abort(409, description="这道题的模拟作答正在生成，请稍后刷新。")
        with connect(folder, mode="ro") as db:
            db.execute("BEGIN")
            question = db.execute("SELECT body FROM questions WHERE id=?", (qid,)).fetchone()
            if not question:
                abort(404)
            body = question["body"]
            samples = current_samples(db, qid)
        for sample in samples:
            if sample["slot"] == slot:
                return sample
        seen = {normalized_transcript(text) for text in exclude_transcripts}
        seen.update(normalized_transcript(sample["transcript"]) for sample in samples)
        for attempt in range(3):
            payload = {"题干和材料": body}
            if slot != "initial" or attempt:
                payload.update(模拟场次=slot, 考生情境=SCENARIOS[(len(samples) + attempt) % len(SCENARIOS)])
            model, output = editorial_model.ask(app, "simulate", NOVICE, payload)
            transcript = editorial_model.decoded(output).get("transcript")
            if not isinstance(transcript, str) or not 12 <= len(transcript.strip()) <= 750:
                abort(502, description="模型未能生成完整的口语作答，请重试。")
            transcript = transcript.strip()
            fingerprint = normalized_transcript(transcript)
            if fingerprint and fingerprint not in seen:
                break
        else:
            abort(502, description="模型给出的作答与已有样本重复，请稍后重新生成独立作答。")
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            question = db.execute("SELECT body FROM questions WHERE id=?", (qid,)).fetchone()
            if not question or question["body"] != body:
                abort(409, description="题干已更新，请重新生成作答。")
            sid = db.execute("""INSERT INTO editorial_simulations
                (question_id,question,slot,transcript,audio,model) VALUES(?,?,?,?,'',?)""",
                             (qid, body, slot, transcript, model)).lastrowid
            db.execute("INSERT INTO editorial_voice_jobs(sample) VALUES(?)", (sid,))
            return db.execute(existing, (qid, slot)).fetchone()


def install_simulation(app, folder, identity, question):
    editorial_voice.install(app, folder)

    @app.post("/api/editorial/questions/<int:qid>/simulation")
    def generate_simulation(qid):
        from editorial_preparation import check_batch
        identity(qid)
        with connect(folder, mode="ro") as db:
            check_batch(db, qid)
        return jsonify(sample_view(qid, ensure_sample(app, folder, qid)))

    @app.post("/api/editorial/questions/<int:qid>/simulations/<int:sid>/retry-voice")
    def retry_simulated_voice(qid, sid):
        identity(qid)
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            matched = db.execute(SAMPLES + " AND s.id=?", (qid, sid)).fetchone()
            if not matched:
                abort(404)
            db.execute("UPDATE editorial_voice_jobs SET retry_at=0 WHERE sample=? AND state='queued'", (sid,))
            return jsonify(sample_view(qid, db.execute(SAMPLES + " AND s.id=?", (qid, sid)).fetchone()))
