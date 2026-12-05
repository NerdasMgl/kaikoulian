"""All fixtures are synthetic. Exercise replica failures across the real HTTP writes."""
import sqlite3
import tempfile
import threading
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import replica
from server import AnswerWorker, create_app
from test_blind_review import reviewer_clients, wav


class MemoryStore:
    identity = "oss://synthetic/recovery/"

    def __init__(self):
        self.objects = {}
        self.down = False
        self.lose_reply = False

    def keys(self, prefix):
        if self.down:
            raise OSError("synthetic outage")
        return [key for key in self.objects if key.startswith(prefix)]

    def put(self, key, path):
        versions = self.objects.setdefault(key, [])
        versions.append(path.read_bytes())
        if key.startswith("points/") and self.lose_reply:
            self.lose_reply = False
            raise OSError("synthetic lost acknowledgement")
        return str(len(versions))

    def get(self, key, path, version=None):
        slot = int(version) - 1 if version else -1
        with path.open("xb") as stream:
            stream.write(self.objects[key][slot])


class IndependentRecovery(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.store = MemoryStore()
        self.cloud = patch.object(replica, "configured_store", return_value=self.store)
        self.cloud.start()
        self.addCleanup(self.cloud.stop)
        self.source = self.root / "live"
        app = create_app(self.source, start_worker=False)
        self.clients = reviewer_clients(app)
        self.uploader = self.clients["uploader"]

    def new_question(self, name):
        return self.uploader.post("/api/questions", json={"questions": [{"body": name}]})

    def test_recover_latest_and_deleted_history_including_versions_and_blind_roles(self):
        question = self.new_question("模拟题").json["ids"][0]
        answer = self.uploader.post(f"/api/questions/{question}/answers", data={
            "student":"模拟学生", "audio":(wav(), "作答.wav")}).json["id"]
        self.assertEqual(self.clients["admin"].patch(f"/api/answers/{answer}/transcript",
                         json={"text":"模拟核对"}).status_code, 200)
        for role in ("uploader", "reviewer"):
            self.assertEqual(self.clients[role].post(f"/api/answers/{answer}/review", data={
                "text":role, "audio":(wav(), "点评.wav")}).status_code, 200)
        old = self.clients["admin"].get("/api/state").json
        prior_sequence = int(max(self.store.keys("points/")).split("/")[1].split("-")[0])
        self.assertEqual(self.uploader.delete(f"/api/questions/{question}", json={
            "version":old["questions"][0]["delete_version"]}).status_code, 200)
        self.assertFalse(list((self.source / "media").iterdir()))
        blobs = self.store.keys("audio/")
        self.assertEqual(len(blobs), 1)
        self.assertEqual(len(self.store.objects[blobs[0]]), 1)
        # Force a different current object version. Recovery uses the original,
        # pinned OSS version recorded in the database.
        self.store.objects[blobs[0]].append(b"unrelated later bytes")
        self.source.rename(self.root / "unavailable-live")
        latest, history = self.root / "latest", self.root / "before-delete"
        replica.restore(self.store, latest)
        with closing(sqlite3.connect(latest / "desk.sqlite3")) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM questions").fetchone()[0], 0)
        replica.restore(self.store, history, prior_sequence, inspection=True)
        with patch.object(replica, "configured_store", return_value=None):
            restored = reviewer_clients(create_app(history, start_worker=False))
            self.assertEqual(restored["admin"].get("/api/state").json, old)
            for role in ("uploader", "reviewer"):
                ans = restored[role].get("/api/state").json["questions"][0]["answers"][0]
                self.assertEqual({r["role"] for r in ans["reviews"]}, {"uploader","reviewer"})
                for entry in [ans, *ans["reviews"]]:
                    with restored[role].get(entry["audio_url"]) as response:
                        self.assertEqual(response.data, wav().getvalue())

    def test_retry_resumes_pending_revision_without_duplicate_or_skipping_later_changes(self):
        self.store.down = True
        self.assertEqual(self.new_question("一").status_code, 503)
        self.assertEqual(self.new_question("二").status_code, 503)
        with closing(sqlite3.connect(self.source / "desk.sqlite3")) as db:
            self.assertTrue(replica.pending(db))
            self.assertEqual(db.execute("SELECT body FROM questions").fetchall(), [("一",)])
        self.store.down = False
        self.assertEqual(self.new_question("一").json["created"], 0)
        self.assertEqual(self.new_question("二").json["created"], 1)
        self.store.lose_reply = True
        self.assertEqual(self.new_question("三").status_code, 503)
        points_before_retry = self.store.keys("points/")
        self.assertEqual(self.new_question("三").json["created"], 0)
        self.assertEqual(self.store.keys("points/"), points_before_retry)
        restored = self.root / "recovered"
        replica.restore(self.store, restored)
        with closing(sqlite3.connect(restored / "desk.sqlite3")) as db:
            self.assertEqual(db.execute("SELECT body FROM questions ORDER BY id").fetchall(), [("一",), ("二",), ("三",)])
        with patch.object(replica, "configured_store", return_value=None):
            with self.assertRaises(replica.ReplicaUnavailable):
                create_app(restored, start_worker=False)

    def test_corrupt_recovery_point_is_never_published_locally(self):
        key = max(self.store.keys("points/"))
        self.store.objects[key][-1] = b"bad bytes"
        target = self.root / "restored"
        with self.assertRaisesRegex(ValueError, "校验失败"):
            replica.restore(self.store, target)
        self.assertFalse(target.exists())

    def test_worker_transcript_and_parallel_submissions_recover(self):
        question = self.new_question("模拟一").json["ids"][0]
        response = self.uploader.post(f"/api/questions/{question}/answers", data={
            "student": "甲", "audio": (wav(), "模拟.wav")})
        self.assertEqual(response.status_code, 200)
        worker = AnswerWorker.__new__(AnswerWorker)
        worker.folder = self.source
        worker.transcriber = lambda path: "合成转写"
        self.assertTrue(worker.transcribe_next())
        results = []
        gate = threading.Barrier(3)

        def submit(name):
            app = self.uploader.application
            client = reviewer_clients(app)["uploader"]
            gate.wait(timeout=5)
            results.append(client.post("/api/questions", json={"questions": [{"body": name}]}).status_code)

        peers = [threading.Thread(target=submit, args=(name,)) for name in ("模拟二", "模拟三")]
        for peer in peers:
            peer.start()
        gate.wait(timeout=5)
        for peer in peers:
            peer.join(timeout=10)
        self.assertEqual(results, [200, 200])
        target = self.root / "restored"
        replica.restore(self.store, target)
        with closing(sqlite3.connect(target / "desk.sqlite3")) as db:
            self.assertEqual(db.execute("SELECT transcript,transcript_status FROM answers").fetchone(),
                             ("合成转写", "ready"))
            self.assertEqual(db.execute("SELECT count(*) FROM questions").fetchone()[0], 3)
