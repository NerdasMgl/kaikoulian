import errno
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from server import create_app
from test_blind_review import reviewer_clients
from test_review_integrity import recording


class Recovery(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.app = create_app(self.folder, start_worker=False)
        clients = reviewer_clients(self.app)
        self.uploader = clients["uploader"]
        self.admin = clients["admin"]
        self.reviewer = clients["reviewer"]
        self.question = self.uploader.post("/api/questions", json={"questions": [{"body": "如何组织？"}]}).json["ids"][0]
        self.aid = self.upload().json["id"]
        self.endpoint = f"/api/answers/{self.aid}"

    def upload(self, frames=1600, student="甲"):
        return self.uploader.post(f"/api/questions/{self.question}/answers", data={
            "student": student, "audio": (recording(frames=frames), "学生原声.wav"),
        })

    def answer(self, client):
        return client.get("/api/state").json["questions"][0]["answers"][0]

    def test_check_transcript_rejects_old_draft_and_accepts_retry(self):
        admin = self.admin
        version = self.answer(admin)["transcript_version"]
        original = {"transcript_version": version, "text": "管理员已核对"}
        self.assertEqual(admin.patch(self.endpoint + "/transcript", json=original).status_code, 200)
        current = self.answer(admin)["transcript_version"]
        self.assertNotEqual(current, version)
        self.assertEqual(admin.patch(self.endpoint + "/transcript", json=original).status_code, 200)
        self.assertEqual(admin.patch(self.endpoint + "/transcript", json={
            "text": "另一窗口的旧稿", "transcript_version": version,
        }).status_code, 409)
        self.assertEqual(self.answer(admin)["transcript_version"], current)
        self.assertEqual(self.answer(admin)["transcript"], original["text"])

    def test_replay_after_lost_ack_and_withdrawal(self):
        api = self.endpoint + "/review"
        own = self.answer(self.reviewer)
        peer_version = self.answer(self.uploader)["review_version"]
        def send(text, version, sample):
            return self.reviewer.post(api, data={
                "text": text, "version": version, "audio": (recording(sample), "语音点评.wav"),
            }).status_code
        self.assertEqual(send("首次点评", own["review_version"], 4), 200)
        original = self.answer(self.reviewer)["reviews"][0]
        self.assertEqual(send("首次点评", own["review_version"], 4), 200)
        self.assertEqual(self.answer(self.reviewer)["reviews"][0], original)
        self.assertEqual(send("旧窗口的不同点评", own["review_version"], 7), 409)
        self.assertEqual(send("修订后的点评", original["version"], 7), 200)
        self.assertEqual(send("修订后的点评", original["version"], 7), 200)
        updated = self.answer(self.reviewer)["reviews"][0]
        self.assertEqual(self.reviewer.delete(api, json={"version": updated["version"]}).status_code, 200)
        self.assertEqual(send("首次点评", own["review_version"], 4), 409)
        self.assertFalse(self.answer(self.reviewer)["reviews"])
        self.assertEqual(self.answer(self.uploader)["review_version"], peer_version)
        self.assertEqual(send("撤回后的重新点评", self.answer(self.reviewer)["review_version"], 5), 200)

    def test_malformed_storage_full_and_damaged_or_missing_recording(self):
        before = self.answer(self.admin)
        self.assertEqual(self.upload(frames=0, student="乙").status_code, 400)
        with patch("server.keep_audio", side_effect=OSError(errno.ENOSPC, "disk full")):
            response = self.upload(student="乙")
            self.assertEqual(response.status_code, 507)
            self.assertIn("空间", response.json["error"])
        self.assertEqual(self.admin.get("/api/state").json["questions"][0]["answers"], [before])
        audio = next((self.folder / "media").iterdir())
        audio.write_bytes(b"damaged copy")
        for missing in (False, True):
            if missing:
                audio.unlink()
                with self.admin.get(before["audio_url"]) as response:
                    self.assertEqual(response.status_code, 404)
            self.assertEqual(self.upload().json, {"ok": True, "created": False, "id": self.aid,
                                                 "recording_version": before["recording_version"]})
            with self.admin.get(before["audio_url"]) as response:
                self.assertEqual(response.data, recording().getvalue())
        self.assertFalse(list((self.folder / "temp").iterdir()))

    def test_missing_database_and_dead_worker_are_reported_without_reinitializing(self):
        db_path = self.folder / "desk.sqlite3"
        media = next((self.folder / "media").iterdir())
        self.assertEqual(self.uploader.get("/health").status_code, 200)
        saved = db_path.rename(self.folder / "temporarily-offline.sqlite3")
        unhealthy = self.uploader.get("/health")
        self.assertEqual(unhealthy.status_code, 503)
        self.assertFalse(unhealthy.json["ok"])
        self.assertEqual(unhealthy.json["service"], "kaikoulian-review-desk")
        with self.assertLogs(self.app.logger, level="ERROR"):
            self.assertEqual(self.uploader.get("/api/state").status_code, 503)
        with self.assertRaisesRegex(ValueError, "题库文件缺失"):
            create_app(self.folder, start_worker=False)
        self.assertFalse(db_path.exists())
        db_path.touch()
        with self.assertRaisesRegex(ValueError, "表不完整"):
            create_app(self.folder, start_worker=False)
        self.assertEqual(media.read_bytes(), recording().getvalue())
        saved.replace(db_path)
        app = create_app(self.folder, transcriber=lambda path: "已恢复")
        self.assertEqual(app.test_client().get("/health").status_code, 200)
        app.extensions["review_worker"].stop()
        self.assertEqual(app.test_client().get("/health").status_code, 503)

    def test_worker_and_inflight_upload_after_process_kill(self):
        child_code = """
import io, sys, time
from pathlib import Path
from werkzeug.datastructures import FileStorage
from server import create_app
from storage import receive_audio
folder = Path(sys.argv[1])
def transcribe(path):
    (folder/'transcribing').touch()
    time.sleep(30)
    return '不应显示'
app = create_app(folder, transcriber=transcribe)
source = next((folder/'media').iterdir()).read_bytes()
with receive_audio(FileStorage(io.BytesIO(source)), folder):
    (folder/'uploading').touch()
    time.sleep(30)
"""
        partials = self.folder / "temp"
        child = subprocess.Popen([sys.executable, "-B", "-c", child_code, str(self.folder)],
                                 cwd=Path(__file__).resolve().parents[1])
        try:
            for _ in range(200):
                if (self.folder / "transcribing").exists() and (self.folder / "uploading").exists():
                    break
                self.assertIsNone(child.poll())
                time.sleep(.025)
            else:
                self.fail("临时测试进程没有进入转写和上传")
            with sqlite3.connect(self.folder / "desk.sqlite3") as db:
                self.assertEqual(db.execute("SELECT transcript_status FROM answers").fetchone()[0], "processing")
            create_app(self.folder, start_worker=False)
            self.assertEqual(len(list(partials.iterdir())), 1)
        finally:
            child.kill()
            child.wait(timeout=5)
        app = create_app(self.folder, transcriber=lambda path: "重启后重新转写")
        self.addCleanup(app.extensions["review_worker"].stop)
        self.assertFalse(list(partials.iterdir()))
        for _ in range(100):
            saved = self.answer(self.admin)
            if saved["transcript_status"] == "ready":
                break
            time.sleep(.025)
        self.assertEqual(saved["transcript"], "重启后重新转写")
