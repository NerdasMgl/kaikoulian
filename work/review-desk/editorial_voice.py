"""Durable, sample-scoped VoxCPM2 work queue. The model lives on the paired Mac."""
import argparse
from array import array
from contextlib import contextmanager
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import tempfile
import time
from types import SimpleNamespace
from urllib.parse import urlsplit

import imageio_ffmpeg
from flask import abort, jsonify, request

from storage import connect, default_data_dir, keep_audio, receive_audio


BASE = "/api/editorial/voice"
ENGINE = "VoxCPM2-MLX-8bit"
CHECK_TEXT = "我会先到社区问问大家，现在最需要解决的问题是什么，再把大家的意见记下来。"
LEASE_SECONDS = 240
MAX_SECONDS = 300
MAX_UPLOAD = 8 * 1024 * 1024
TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")


def prepare(folder):
    # Rebuild the original UNIQUE(question_id,question) constraint in one transaction.
    # SQLite requires foreign_keys to be switched before BEGIN for a parent rebuild.
    with connect(folder) as db:
        db.execute("PRAGMA foreign_keys=OFF")
        db.execute("BEGIN IMMEDIATE")
        if "slot" not in {r[1] for r in db.execute("PRAGMA table_info(editorial_simulations)")}:
            seq = db.execute("SELECT seq FROM sqlite_sequence WHERE name='editorial_simulations'").fetchone()
            db.execute("""CREATE TABLE editorial_simulations_new (
                id INTEGER PRIMARY KEY AUTOINCREMENT, question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
                question TEXT NOT NULL, transcript TEXT NOT NULL, audio TEXT NOT NULL, model TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, slot TEXT NOT NULL DEFAULT 'initial',
                UNIQUE(question_id,question,slot))""")
            db.execute("""INSERT INTO editorial_simulations_new(id,question_id,question,transcript,audio,model,created_at)
                SELECT id,question_id,question,transcript,audio,model,created_at FROM editorial_simulations""")
            db.execute("DROP TABLE editorial_simulations")
            db.execute("ALTER TABLE editorial_simulations_new RENAME TO editorial_simulations")
            if seq:
                db.execute("UPDATE sqlite_sequence SET seq=max(seq,?) WHERE name='editorial_simulations'", (seq[0],))
            db.execute("""CREATE TRIGGER editorial_simulations_audio_gc AFTER DELETE ON editorial_simulations
                WHEN OLD.audio!='' BEGIN INSERT OR IGNORE INTO media_gc(audio) VALUES(OLD.audio); END""")
            if db.execute("PRAGMA foreign_key_check").fetchone():
                raise ValueError("模拟作答迁移未通过关联检查，已撤销本次迁移。")
        db.execute("""CREATE TABLE IF NOT EXISTS editorial_voice_workers (
            id INTEGER PRIMARY KEY AUTOINCREMENT, pairing_hash TEXT UNIQUE, expires INTEGER NOT NULL,
            token_hash TEXT UNIQUE, last_seen INTEGER NOT NULL DEFAULT 0)""")
        db.execute("""CREATE TABLE IF NOT EXISTS editorial_voice_checks (
            worker INTEGER PRIMARY KEY REFERENCES editorial_voice_workers(id) ON DELETE CASCADE,
            lease_hash TEXT NOT NULL, lease_until INTEGER NOT NULL, checked_at INTEGER, received_hash TEXT)""")
        db.execute("""CREATE TABLE IF NOT EXISTS editorial_voice_jobs (
            sample INTEGER PRIMARY KEY REFERENCES editorial_simulations(id) ON DELETE CASCADE,
            state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','working','done')),
            attempts INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0,
            worker INTEGER REFERENCES editorial_voice_workers(id) ON DELETE SET NULL,
            lease_hash TEXT, lease_until INTEGER NOT NULL DEFAULT 0, received_hash TEXT)""")
        db.execute("CREATE INDEX IF NOT EXISTS editorial_voice_pending ON editorial_voice_jobs(state,retry_at,lease_until)")
        db.execute("""INSERT OR IGNORE INTO editorial_voice_jobs(sample)
            SELECT id FROM editorial_simulations WHERE audio=''""")


def now():
    return int(time.time())


def audio_status(row):
    if row["audio"]:
        return "ready"
    if row["voice_state"] == "working" and row["lease_until"] > now():
        return "synthesizing"
    if row["voice_state"] == "queued" and row["retry_at"] > now():
        return "retrying"
    return "queued"


def digest(value):
    return hashlib.sha256(value.encode("ascii")).hexdigest()


def token(value):
    return isinstance(value, str) and TOKEN.fullmatch(value) is not None


def create_pairing(folder, base_url, destination):
    parts = urlsplit(base_url)
    if parts.scheme != "https" or not parts.hostname or parts.username or parts.password or parts.query or parts.fragment:
        raise ValueError("请使用工作台的 HTTPS 根地址。")
    code = secrets.token_urlsafe(32)
    expires = now() + 7 * 86400
    # The raw one-use code is written only to a new 0600 private handoff file.
    with connect(folder) as db:
        db.execute("BEGIN IMMEDIATE")
        wid = db.execute("INSERT INTO editorial_voice_workers(pairing_hash,expires) VALUES(?,?)",
                         (digest(code), expires)).lastrowid
        with os.fdopen(os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as out:
            json.dump(dict(base_url=base_url.rstrip("/"), code=code), out)
            out.flush()
            os.fsync(out.fileno())
    return wid


def revoke(folder, wid):
    with connect(folder) as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("""UPDATE editorial_voice_jobs SET state='queued',worker=NULL,lease_hash=NULL,lease_until=0,retry_at=0
            WHERE worker=? AND state='working'""", (wid,))
        return db.execute("DELETE FROM editorial_voice_workers WHERE id=?", (wid,)).rowcount


def worker_id(db):
    scheme, _, credential = request.headers.get("Authorization", "").partition(" ")
    row = None
    if scheme == "Bearer" and token(credential):
        row = db.execute("SELECT id FROM editorial_voice_workers WHERE token_hash=?", (digest(credential),)).fetchone()
    if not row:
        abort(401, description="配音设备尚未配对或已解除配对。")
    return row[0]


def lease_hash():
    value = request.headers.get("X-Vox-Lease", "")
    if not token(value):
        abort(400, description="缺少本次配音的任务凭证。")
    return digest(value)


def owned_job(db, sid, *, allow_done=False):
    wid = worker_id(db)
    claim = lease_hash()
    job = db.execute("""SELECT j.*,length(s.transcript) AS speech_length FROM editorial_voice_jobs j
        JOIN editorial_simulations s ON s.id=j.sample WHERE j.sample=? AND j.worker=? AND j.lease_hash=?""",
                     (sid, wid, claim)).fetchone()
    if not job or not ((job["state"] == "working" and job["lease_until"] > now())
                       or (allow_done and job["state"] == "done")):
        abort(409, description="这次领到的任务已过期或已交回。")
    return job


@contextmanager
def decoded_audio(source, folder, spoken_length):
    # Decode the bounded stream end to end and preserve its original AAC packets.
    with tempfile.TemporaryDirectory(dir=folder / "temp", prefix="vox-") as stage:
        clean = Path(stage) / "answer.m4a"
        limit = str(MAX_SECONDS + 1)
        cmd = [imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-hide_banner", "-v", "error", "-xerror",
               "-threads", "1", "-protocol_whitelist", "file", "-format_whitelist", "mov", "-f", "mov", "-i", str(source),
               "-map", "0:a:0", "-map_metadata", "-1", "-map_metadata:s:a:0", "-1", "-map_chapters", "-1", "-t", limit,
               "-c:a", "copy", "-bsf:a", "aac_adtstoasc", "-movflags", "+faststart", "-f", "ipod", str(clean),
               "-map", "0:a:0", "-t", limit, "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"]
        try:
            result = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=45, check=True)
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            abort(400, description="配音未能完整解码。")
        min_bytes = max(8000, (spoken_length * 16000) // 24)
        if not min_bytes <= len(result.stdout) <= MAX_SECONDS * 16000:
            abort(400, description="配音时长不在可播放范围内。")
        samples = array("h", result.stdout)
        if max(samples) - min(samples) < 64:
            abort(400, description="这份配音没有可听见的人声。")
        with clean.open("rb") as stream:
            key = hashlib.file_digest(stream, "sha256").hexdigest() + ".m4a"
            os.fsync(stream.fileno())
        yield clean, key


@contextmanager
def receive_voice(folder):
    if request.mimetype != "audio/mp4" or request.headers.get("X-Vox-Engine") != ENGINE:
        abort(400, description="请上传 VoxCPM2 MLX 8-bit 生成的 M4A 配音。")
    request.max_content_length = MAX_UPLOAD
    with receive_audio(SimpleNamespace(stream=request.stream), folder) as (upload, raw_key):
        if not raw_key.endswith(".m4a"):
            abort(400, description="配音文件格式不正确。")
        yield upload, raw_key


def owned_check(db):
    wid = worker_id(db)
    row = db.execute("SELECT * FROM editorial_voice_checks WHERE worker=? AND lease_hash=? AND lease_until>?",
                     (wid, lease_hash(), now())).fetchone()
    if not row:
        abort(409, description="这份私有试音单已过期。")
    return row


def install(app, folder):
    prepare(folder)

    @app.post(BASE + "/pair")
    def vox_pair():
        request.max_content_length = 2048
        data = request.get_json(silent=True)
        if not isinstance(data, dict) or not token(data.get("code")) or not token(data.get("token")):
            abort(401, description="配对文件无效或已过期。")
        code_hash, credential = digest(data["code"]), digest(data["token"])
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            pair = db.execute("SELECT * FROM editorial_voice_workers WHERE pairing_hash=?", (code_hash,)).fetchone()
            if not pair or pair["expires"] <= now() or (pair["token_hash"] and not hmac.compare_digest(pair["token_hash"], credential)):
                abort(401, description="配对文件无效或已过期。")
            # Retaining the spent hash until expiry permits only an identical retry after a lost reply.
            db.execute("UPDATE editorial_voice_workers SET token_hash=?,last_seen=? WHERE id=?", (credential, now(), pair["id"]))
        return jsonify(paired=True)

    @app.post(BASE + "/check")
    def vox_check():
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            wid = worker_id(db)
            db.execute("""INSERT INTO editorial_voice_checks(worker,lease_hash,lease_until) VALUES(?,?,?)
                ON CONFLICT(worker) DO UPDATE SET lease_hash=excluded.lease_hash,lease_until=excluded.lease_until""",
                       (wid, lease_hash(), now() + LEASE_SECONDS))
        return jsonify(id="check", text=CHECK_TEXT)

    @app.post(BASE + "/check/renew")
    def vox_check_renew():
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            check = owned_check(db)
            db.execute("UPDATE editorial_voice_checks SET lease_until=? WHERE worker=?", (now() + LEASE_SECONDS, check["worker"]))
        return jsonify(renewed=True)

    @app.post(BASE + "/check/audio")
    def vox_check_audio():
        with connect(folder, mode="ro") as db:
            owned_check(db)
        with receive_voice(folder) as (upload, raw_key), decoded_audio(upload, folder, len(CHECK_TEXT)), connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            check = owned_check(db)
            stamp = now()
            checksum = raw_key.split(".", 1)[0]
            db.execute("UPDATE editorial_voice_checks SET checked_at=?,received_hash=? WHERE worker=?",
                       (stamp, checksum, check["worker"]))
            db.execute("UPDATE editorial_voice_workers SET last_seen=? WHERE id=?", (stamp, check["worker"]))
        return jsonify(checked_at=stamp, received_sha256=checksum, engine=ENGINE)

    @app.post(BASE + "/claim")
    def vox_claim():
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            wid = worker_id(db)
            claim = lease_hash()
            stamp = now()
            db.execute("UPDATE editorial_voice_workers SET last_seen=? WHERE id=? AND last_seen<=?", (stamp, wid, stamp - 120))
            current = db.execute("""SELECT sample,lease_hash FROM editorial_voice_jobs WHERE worker=?
                AND state='working' AND lease_until>?""", (wid, stamp)).fetchone()
            if current and not hmac.compare_digest(current["lease_hash"], claim):
                return "", 204
            if current:
                sid = current["sample"]
            else:
                ready = db.execute("""SELECT j.sample FROM editorial_voice_jobs j JOIN editorial_simulations s ON s.id=j.sample
                    WHERE s.audio='' AND ((j.state='queued' AND j.retry_at<=?) OR (j.state='working' AND j.lease_until<=?))
                    ORDER BY j.attempts,j.sample LIMIT 1""", (stamp, stamp)).fetchone()
                if not ready:
                    return "", 204
                sid = ready[0]
                db.execute("""UPDATE editorial_voice_jobs SET state='working',worker=?,lease_hash=?,lease_until=?,
                    attempts=attempts+1 WHERE sample=?""", (wid, claim, stamp + LEASE_SECONDS, sid))
            text = db.execute("SELECT transcript FROM editorial_simulations WHERE id=?", (sid,)).fetchone()[0]
            return jsonify(id=sid, text=text)

    @app.post(BASE + "/<int:sid>/renew")
    def vox_renew(sid):
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            job = owned_job(db, sid)
            stamp = now()
            db.execute("UPDATE editorial_voice_jobs SET lease_until=? WHERE sample=?", (stamp + LEASE_SECONDS, sid))
            db.execute("UPDATE editorial_voice_workers SET last_seen=? WHERE id=? AND last_seen<=?", (stamp, job["worker"], stamp - 120))
        return jsonify(renewed=True)

    @app.post(BASE + "/<int:sid>/failed")
    def vox_failed(sid):
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            job = owned_job(db, sid)
            delay = min(1800, 30 * 2 ** min(job["attempts"] - 1, 6))
            db.execute("""UPDATE editorial_voice_jobs SET state='queued',worker=NULL,lease_hash=NULL,
                lease_until=0,retry_at=? WHERE sample=?""", (now() + delay, sid))
        return jsonify(queued=True)

    @app.post(BASE + "/<int:sid>/audio")
    def vox_audio(sid):
        with connect(folder, mode="ro") as db:
            owned_job(db, sid, allow_done=True)
        with receive_voice(folder) as (upload, raw_key):
            with connect(folder, mode="ro") as db:
                job = owned_job(db, sid, allow_done=True)
                if job["state"] == "done":
                    if job["received_hash"] != raw_key:
                        abort(409, description="这次配音已经交回。")
                    return jsonify(saved=True)
            with decoded_audio(upload, folder, job["speech_length"]) as (clean, key), connect(folder) as db:
                db.execute("BEGIN IMMEDIATE")
                job = owned_job(db, sid, allow_done=True)
                if job["state"] == "done":
                    if job["received_hash"] != raw_key:
                        abort(409, description="这次配音已经交回。")
                else:
                    changed = db.execute("UPDATE editorial_simulations SET audio=? WHERE id=? AND audio=''", (key, sid))
                    if not changed.rowcount:
                        abort(409, description="这份作答已有录音。")
                    keep_audio(folder, clean, key)
                    db.execute("UPDATE editorial_voice_workers SET last_seen=? WHERE id=?", (now(), job["worker"]))
                    db.execute("UPDATE editorial_trials SET audio=? WHERE simulation_id=? AND audio=''", (key, sid))
                    db.execute("UPDATE editorial_voice_jobs SET state='done',lease_until=0,received_hash=? WHERE sample=?",
                               (raw_key, sid))
        return jsonify(saved=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="管理独立的 VoxCPM2 配音设备")
    sub = parser.add_subparsers(dest="action", required=True)
    pair = sub.add_parser("pair", help="创建一份七天内可用的一次性私有配对文件")
    pair.add_argument("destination", type=Path)
    pair.add_argument("--base-url", default=os.getenv("REVIEW_BASE_URL", ""))
    remove = sub.add_parser("revoke", help="解除指定设备配对并归还未完成任务")
    remove.add_argument("id", type=int)
    sub.add_parser("status", help="查看排队情况、设备编号及最后联络时间")
    options = parser.parse_args()
    folder = default_data_dir()
    if options.action == "pair":
        print("配对文件已生成，设备编号", create_pairing(folder, options.base_url, options.destination))
    elif options.action == "revoke":
        print("已解除的配对数", revoke(folder, options.id))
    else:
        with connect(folder, mode="ro") as db:
            print(json.dumps(dict(queue=dict(db.execute("SELECT state,count(*) FROM editorial_voice_jobs GROUP BY state")),
                devices=[dict(r) for r in db.execute("SELECT w.id,w.token_hash IS NOT NULL AS paired,datetime(NULLIF(w.last_seen,0),'unixepoch') AS last_seen_utc, datetime(c.checked_at,'unixepoch') AS last_check_utc FROM editorial_voice_workers w LEFT JOIN editorial_voice_checks c ON c.worker=w.id")]), ensure_ascii=False))
