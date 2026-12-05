"""A completed backup must work even when the active desk changes during the copy."""
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

from backup import create_backup
from server import create_app
from test_blind_review import reviewer_clients, wav


class DeskBackup(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.source = self.root / "desk"
        self.archive = self.root / "backup.zip"
        self.app = create_app(self.source, start_worker=False)
        self.clients = reviewer_clients(self.app)
        uploader = self.clients["uploader"]
        self.qid = uploader.post("/api/questions", json={"questions": [{"body": "准备一场读书会"}]}).json["ids"][0]
        aid = uploader.post(f"/api/questions/{self.qid}/answers", data={"student": "甲", "audio": (wav(), "作答.wav")}).json["id"]
        for role in ("uploader", "reviewer"):
            response = self.clients[role].post(f"/api/answers/{aid}/review",
                                               data={"text": role, "audio": (wav(), "点评.wav")})
            self.assertEqual(response.status_code, 200)

    def test_restore_an_online_snapshot_after_question_and_audio_were_deleted(self):
        admin = self.clients["admin"]
        original = admin.get("/api/state").json
        version = original["questions"][0]["delete_version"]
        write = ZipFile.write

        def delete_after_snapshot(archive, *args, **kwargs):
            self.assertEqual(admin.delete(f"/api/questions/{self.qid}", json={"version": version}).status_code, 200)
            self.assertEqual(list((self.source / "media").iterdir()), [])
            return write(archive, *args, **kwargs)

        with patch.object(ZipFile, "write", delete_after_snapshot):
            self.assertEqual(create_backup(self.source, self.archive), 1)
        restore = self.root / "restored"
        with ZipFile(self.archive) as archive:
            self.assertIsNone(archive.testzip())
            archive.extractall(restore)
        app = create_app(restore, start_worker=False)
        self.assertEqual(app.extensions["desk_secrets"], self.app.extensions["desk_secrets"])
        restored = reviewer_clients(app)
        self.assertEqual(restored["admin"].get("/api/state").json, original)
        answer = original["questions"][0]["answers"][0]
        for entry in [answer] + answer["reviews"]:
            with restored["admin"].get(entry["audio_url"]) as response:
                self.assertEqual(response.data, wav().getvalue())
        self.assertTrue(restored["uploader"].get("/api/state").json["questions"][0]["can_delete"])
        with self.assertRaises(FileExistsError):
            create_backup(self.source, self.archive)

    def test_missing_or_damaged_recording_does_not_publish_a_partial_backup(self):
        with sqlite3.connect(self.source / "desk.sqlite3") as db:
            key = db.execute("SELECT audio FROM answers").fetchone()[0]
        recording = self.source / "media" / key
        recording.write_bytes(b"broken")
        with self.assertRaisesRegex(ValueError, "上传时不符"):
            create_backup(self.source, self.archive)
        recording.unlink()
        with self.assertRaisesRegex(ValueError, "缺失"):
            create_backup(self.source, self.archive)
        self.assertFalse(self.archive.exists())
