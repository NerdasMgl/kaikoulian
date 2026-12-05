"""Deletion by role, stale confirmations, media lifetime and pre-upgrade databases."""
import hashlib
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from test_blind_review import reviewer_clients
from test_review_integrity import recording
from server import create_app


class DeleteWorkflow(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.reopen()

    def reopen(self):
        self.clients = reviewer_clients(create_app(self.folder, start_worker=False))

    def ok(self, response):
        self.assertIn(response.status_code, (200, 201, 204), response.get_data(as_text=True))
        return response.get_json(silent=True)

    def questions(self, role):
        state = self.ok(self.clients[role].get("/api/state"))
        return {q["id"]: q for q in state["questions"]}

    def make_question(self, role, title):
        return self.ok(self.clients[role].post("/api/questions", json={
            "questions": [{"title": title, "body": title + "：你会如何处理？"}],
        }))["ids"][0]

    def upload(self, qid, student, sample):
        return self.ok(self.clients["uploader"].post(f"/api/questions/{qid}/answers", data={
            "student": student, "audio": (recording(sample), "作答.wav"),
        }))["id"]

    def submit(self, role, aid, text, sample=None):
        data = {"text": text}
        if sample is not None:
            data["audio"] = (recording(sample), "点评.wav")
        self.ok(self.clients[role].post(f"/api/answers/{aid}/review", data=data))

    def reviews(self, role, qid, aid):
        answer = next(a for a in self.questions(role)[qid]["answers"] if a["id"] == aid)
        return {r["role"]: r for r in answer["reviews"]}

    def file(self, sample):
        digest = hashlib.sha256(recording(sample).getvalue()).hexdigest()
        return self.folder / "media" / (digest + ".wav")

    def assert_media(self, role, url, sample):
        with self.clients[role].get(url) as response:
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.data, recording(sample).getvalue())

    def counts(self):
        with sqlite3.connect(self.folder / "desk.sqlite3") as db:
            return tuple(db.execute(sql).fetchone()[0] for sql in (
                "SELECT COUNT(*) FROM questions", "SELECT COUNT(*) FROM answers",
                "SELECT COUNT(*) FROM reviews",
            ))

    def test_question_cascade_permissions_counts_and_shared_audio(self):
        bad = self.make_question("uploader", "待纠错题")
        keep = self.make_question("admin", "保留题")
        first = self.upload(bad, "甲", 1)
        second = self.upload(bad, "乙", 2)
        safe = self.upload(keep, "丙", 3)
        self.submit("uploader", first, "第一位", 3)  # also the surviving answer
        self.submit("reviewer", first, "第二位", 4)
        self.submit("uploader", second, "第二份点评", 5)
        self.submit("reviewer", safe, "另一题的点评", 2)  # also the deleted answer
        retained = self.questions("admin")[keep]
        version = self.questions("uploader")[bad]["delete_version"]
        endpoint = f"/api/questions/{bad}"
        self.assertEqual(self.counts(), (2, 3, 4))
        self.assertIn(self.clients['admin'].application.test_client().delete(endpoint, json={"version": version}).status_code,
                      (401, 403, 404))
        self.assertEqual(self.counts(), (2, 3, 4))
        self.ok(self.clients["reviewer"].delete(endpoint, json={"version": version}))
        self.reopen()
        self.assertEqual(self.counts(), (1, 1, 1))
        self.assertEqual(self.questions("admin"), {keep: retained})
        for role in self.clients:
            self.assertEqual(set(self.questions(role)), {keep})
        answer = retained["answers"][0]
        self.assert_media("admin", answer["audio_url"], 3)
        self.assert_media("admin", answer["reviews"][0]["audio_url"], 2)
        for sample in (1, 4, 5):
            self.assertFalse(self.file(sample).exists())
        self.ok(self.clients["admin"].delete(f"/api/questions/{keep}",
                                            json={"version": retained["delete_version"]}))
        self.assertEqual(self.counts(), (0, 0, 0))
        self.assertFalse(self.file(2).exists())
        self.assertFalse(self.file(3).exists())

    def test_duplicate_import_preserves_shared_management_and_stale_version_protection(self):
        general = self.make_question("admin", "管理员单独录入")
        self.assertEqual(self.make_question("uploader", "管理员单独录入"), general)
        original = self.questions("admin")[general]["delete_version"]
        for role in self.clients:
            item = self.questions(role)[general]
            self.assertTrue(item["can_delete"])
            self.assertTrue(item["can_classify"])
            self.assertEqual(item["delete_version"], original)
        endpoint = f"/api/questions/{general}"
        self.ok(self.clients["reviewer"].patch(endpoint+"/category",json={"category":"计划组织","version":original}))
        self.assertEqual(self.clients["uploader"].delete(endpoint,json={"version":original}).status_code,409)
        current = self.questions("uploader")[general]
        self.assertEqual(current["category"],"计划组织")
        self.ok(self.clients["uploader"].delete(endpoint,json={"version":current["delete_version"]}))

    def test_reclassify_bound_question_moves_its_topic_and_preserves_rubric(self):
        self.clients["uploader"].application.config["EDITORIAL_RUNNER"] = lambda purpose, payload: "核对活动是否达成目标。"
        qid = self.make_question("admin", "题型修订")
        route = f"/api/questions/{qid}/category"
        self.ok(self.clients["reviewer"].patch(route,json={"category":"计划组织"}))
        self.ok(self.clients["uploader"].post(f"/api/editorial/questions/{qid}/start",
                json={"topic":"activity","rubric":"核对受众和时间安排"}))
        version = self.questions("reviewer")[qid]["delete_version"]
        change = dict(category="人际关系",version=version)
        self.assertEqual(self.clients["reviewer"].patch(route,json=change).status_code,400)
        self.assertEqual(self.clients["reviewer"].patch(route,json=dict(change,topic="activity")).status_code,400)
        self.assertEqual(self.questions("admin")[qid]["delete_version"],version)
        self.ok(self.clients["reviewer"].patch(route,json=dict(change,topic="colleague")))
        bound = self.ok(self.clients["admin"].get(f"/api/editorial/questions/{qid}"))
        self.assertEqual((bound["question"]["category"],bound["book"]["topic"]),("人际关系","colleague"))
        self.assertEqual(bound["revisions"][0]["rubric"],"核对受众和时间安排")
        self.assertEqual(self.clients["reviewer"].patch(route,json=change).status_code,409)

    def test_uploader_can_delete_and_upload_the_same_question_again(self):
        first = self.make_question("uploader", "重录同一道题")
        old_version = self.questions("uploader")[first]["delete_version"]
        self.ok(self.clients["uploader"].delete(f"/api/questions/{first}", json={"version": old_version}))
        self.reopen()
        second = self.make_question("uploader", "重录同一道题")
        self.assertNotEqual(first, second)
        item = self.questions("uploader")[second]
        self.assertTrue(item["can_delete"])
        self.assertEqual(item["answers"], [])
        # A delayed retry receives its original receipt and cannot target the re-uploaded question.
        self.ok(self.clients["uploader"].delete(f"/api/questions/{first}", json={"version": old_version}))
        self.assertEqual(self.questions("uploader")[second], item)
        self.ok(self.clients["uploader"].delete(f"/api/questions/{second}", json={"version": item["delete_version"]}))
        self.assertEqual(self.counts(), (0, 0, 0))

    def test_both_experts_can_delete_components_withdraw_and_resubmit(self):
        qid = self.make_question("uploader", "点评纠错题")
        aid = self.upload(qid, "甲", 1)
        self.submit("uploader", aid, "甲的点评", 2)
        self.submit("reviewer", aid, "乙的点评", 3)
        for role, peer, sample in (("uploader", "reviewer", 2), ("reviewer", "uploader", 3)):
            with self.subTest(role=role):
                client = self.clients[role]
                endpoint = f"/api/answers/{aid}/review"
                peer_before = self.reviews("admin", qid, aid)[peer]
                self.assertEqual(set(self.reviews(role, qid, aid)), {role,peer})
                original = self.reviews(role, qid, aid)[role]
                self.ok(client.patch(endpoint + "/contents",
                                     json={"remove": "text", "version": original["version"]}))
                audio_only = self.reviews(role, qid, aid)[role]
                self.assertFalse(audio_only["text"])
                self.assert_media(role, audio_only["audio_url"], sample)
                stale = client.patch(endpoint + "/contents",
                                     json={"remove": "audio", "version": original["version"]})
                self.assertEqual(stale.status_code, 409)
                self.assert_media(role, audio_only["audio_url"], sample)
                self.ok(client.patch(endpoint + "/contents",
                                     json={"remove": "audio", "version": audio_only["version"]}))
                self.assertEqual(self.reviews(role, qid, aid), {})
                self.assertTrue(self.file(sample).exists())  # The first independent review remains playable.
                self.submit(role, aid, "重新提交", sample)
                revision = self.reviews(role, qid, aid)[role]["version"]
                self.ok(client.patch(endpoint + "/contents", json={"remove": "audio", "version": revision}))
                text_only = self.reviews(role, qid, aid)[role]
                self.assertEqual(text_only["text"], "重新提交")
                self.assertIsNone(text_only["audio_url"])
                self.ok(client.patch(endpoint + "/contents", json={"remove": "text", "version": text_only["version"]}))
                self.assertEqual(self.reviews(role, qid, aid), {})
                self.submit(role, aid, "再次点评", sample)
                revision = self.reviews(role, qid, aid)[role]["version"]
                self.ok(client.delete(endpoint, json={"version": revision}))
                self.reopen()
                self.assertTrue(self.file(sample).exists())  # The first independent review remains playable.
                self.assertEqual(self.reviews("admin", qid, aid), {peer: peer_before})
                self.submit(role, aid, "确认可继续提交", sample)
                self.assertEqual(self.reviews(role, qid, aid)[role]["text"], "确认可继续提交")

    def test_shared_file_survives_own_audio_and_entire_review_deletions(self):
        qid = self.make_question("uploader", "共享点评录音")
        aid = self.upload(qid, "甲", 1)
        self.submit("uploader", aid, "文字保留", 7)
        self.submit("reviewer", aid, "文字可撤回", 7)
        endpoint = f"/api/answers/{aid}/review"
        first = self.reviews("uploader", qid, aid)["uploader"]
        self.ok(self.clients["uploader"].patch(endpoint + "/contents",
                                               json={"remove": "audio", "version": first["version"]}))
        second = self.reviews("reviewer", qid, aid)["reviewer"]
        self.assert_media("reviewer", second["audio_url"], 7)
        self.ok(self.clients["reviewer"].delete(endpoint, json={"version": second["version"]}))
        self.assertTrue(self.file(7).exists())  # The immutable first review references it.
        self.assertEqual(self.reviews("uploader", qid, aid)["uploader"]["text"], "文字保留")

    def test_lost_cloud_receipts_for_question_and_review_deletions(self):
        import replica
        from test_replica import MemoryStore

        store = MemoryStore()
        self.folder = self.folder / "protected"
        # An actual HTTP mutation commits locally, but the cloud acknowledgement is lost.
        # Only an exact retry may receive its original receipt, even in another process.
        with patch.dict(os.environ, {"REVIEW_OSS_BUCKET": "synthetic"}), \
                patch.object(replica, "configured_store", return_value=store):
            self.reopen()
            qid = self.make_question("uploader", "回执测试")
            aid = self.upload(qid, "甲", 1)
            self.submit("uploader", aid, "摘录一", 2)
            self.submit("reviewer", aid, "摘录二", 3)
            peer = self.reviews("admin", qid, aid)["reviewer"]
            endpoint = f"/api/answers/{aid}/review"
            for operation in ("audio", "all", "text"):
                with self.subTest(operation=operation):
                    before = self.reviews("uploader", qid, aid)["uploader"]
                    payload = {"version": before["version"]}
                    method = "DELETE" if operation == "all" else "PATCH"
                    path = endpoint if operation == "all" else endpoint + "/contents"
                    if operation != "all":
                        payload["remove"] = operation
                    store.lose_reply = True
                    response = self.clients["uploader"].open(path, method=method, json=payload)
                    self.assertEqual(response.status_code, 503)
                    self.assertIn("副本", response.json["error"])
                    health = self.clients["admin"].get("/health")
                    self.assertEqual(health.status_code, 503)
                    self.assertEqual(health.json["replica"], "pending")
                    self.reopen()
                    replay = self.ok(self.clients["uploader"].open(path, method=method, json=payload))
                    self.assertEqual(replay, {"ok": True, "deleted": operation == "all"})
                    self.assertEqual(self.clients["reviewer"].open(path, method=method, json=payload).status_code, 409)
                    self.assertEqual(self.reviews("admin", qid, aid)["reviewer"], peer)
                    self.assertEqual(self.clients["uploader"].get("/health").json["replica"], "last_write_confirmed")
                    self.submit("uploader", aid, "经修改的摘录", 4)
                    self.assertEqual(self.clients["uploader"].open(path, method=method, json=payload).status_code, 409)
            qpath = f"/api/questions/{qid}"
            confirmation = {"version": self.questions("admin")[qid]["delete_version"]}
            store.lose_reply = True
            self.assertEqual(self.clients["uploader"].delete(qpath, json=confirmation).status_code, 503)
            self.ok(self.clients["uploader"].delete(qpath, json=confirmation))
            self.assertEqual(self.clients["admin"].delete(qpath, json=confirmation).status_code, 404)
            self.assertEqual(self.clients["reviewer"].delete(qpath, json=confirmation).status_code, 404)
            self.assertEqual(self.clients["uploader"].delete(qpath, json={"version": "wrong"}).status_code, 404)
            self.assertFalse(list((self.folder / "media").iterdir()))

    def test_stale_confirmations_cannot_delete_changed_work(self):
        qid = self.make_question("uploader", "有新增作答")
        old_question = self.questions("admin")[qid]
        aid = self.upload(qid, "新学生", 1)
        endpoint = f"/api/answers/{aid}/review"
        self.submit("uploader", aid, "第一版")
        first = self.reviews("uploader", qid, aid)["uploader"]
        self.submit("uploader", aid, "第二版", 2)
        self.assertEqual(self.clients["uploader"].delete(endpoint,
                         json={"version": first["version"]}).status_code, 409)
        self.assertEqual(self.clients["admin"].delete(f"/api/questions/{qid}",
                         json={"version": old_question["delete_version"]}).status_code, 409)
        self.assertEqual(self.counts(), (1, 1, 1))
        current = self.reviews("admin", qid, aid)["uploader"]
        self.assertEqual(current["text"], "第二版")
        self.assert_media("admin", current["audio_url"], 2)

    def test_legacy_ids_are_never_reused_after_the_last_question_is_deleted(self):
        # The previously shipped schema used plain INTEGER PRIMARY KEY in both tables.
        self.folder = self.folder / "pre-upgrade"
        self.folder.mkdir()
        with sqlite3.connect(self.folder / "desk.sqlite3") as db:
            db.executescript("""
                CREATE TABLE questions (id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(title,body));
                CREATE TABLE answers (id INTEGER PRIMARY KEY, question_id INTEGER NOT NULL REFERENCES questions(id),
                    student TEXT NOT NULL, audio TEXT NOT NULL, transcript TEXT NOT NULL DEFAULT '',
                    transcript_status TEXT NOT NULL DEFAULT 'pending', transcript_error TEXT NOT NULL DEFAULT '',
                    transcript_checked INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE(question_id,student,audio));
                CREATE TABLE reviews (answer_id INTEGER NOT NULL REFERENCES answers(id), role TEXT NOT NULL
                    CHECK(role IN ('uploader','reviewer')), text TEXT NOT NULL, audio TEXT,
                    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(answer_id,role));
                INSERT INTO questions(id,title,body) VALUES (20,'旧题','原来的题干');
                INSERT INTO answers(id,question_id,student,audio) VALUES (30,20,'原来的学生','legacy.wav');
                INSERT INTO reviews(answer_id,role,text) VALUES (30,'reviewer','旧点评');
            """)
        (self.folder / "media").mkdir()
        (self.folder / "media" / "legacy.wav").write_bytes(recording(8).getvalue())
        self.reopen()
        old = self.questions("admin")[20]
        self.assertTrue(self.questions("uploader")[20]["can_delete"])
        self.assertTrue(self.questions("reviewer")[20]["can_classify"])
        self.assert_media("admin", old["answers"][0]["audio_url"], 8)
        self.ok(self.clients["admin"].delete("/api/questions/20", json={"version": old["delete_version"]}))
        self.reopen()
        qid = self.make_question("uploader", "新题")
        aid = self.upload(qid, "新的学生", 9)
        self.assertGreater(qid, 20)
        self.assertGreater(aid, 30)
        self.assertEqual(self.clients["admin"].get(old["answers"][0]["audio_url"]).status_code, 404)
        self.assertEqual(self.clients["uploader"].post("/api/questions/20/answers", data={
            "student": "旧页面上的上传", "audio": (recording(2), "旧.wav"),
        }).status_code, 404)
        self.assertEqual(self.clients["reviewer"].post("/api/answers/30/review", data={
            "text": "旧页面上的点评",
        }).status_code, 404)
        self.assertEqual(self.counts(), (1, 1, 0))
