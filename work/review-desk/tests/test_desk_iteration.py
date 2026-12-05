"""Local review workflow, idempotency and access controls for versioned rubrics."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier, Event
import hashlib
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

from server import AnswerWorker, create_app
from storage import connect
from backup import create_backup
from test_review_integrity import recording
from test_blind_review import reviewer_clients


class Iteration(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.folder = Path(t.name) / "desk"
        self.app = create_app(self.folder, start_worker=False)
        self.clients = reviewer_clients(self.app)
        self.a = self.clients["admin"]
        self.u = self.clients["uploader"]
        self.r = self.clients["reviewer"]
        self.q = self.u.post(
            "/api/questions",
            json={"questions": [{"category": "计划组织", "body": "合成题：请说明如何组织读书活动。"}]},
        ).json["ids"][0]
        self.aid = self.u.post(
            f"/api/questions/{self.q}/answers",
            data={"audio": (recording(1), "回答.wav"), "student": "纯合成代号"},
        ).json["id"]
        self.url = f"/api/answers/{self.aid}"

    def state(self, client):
        return client.get("/api/state").json

    def answer(self, client):
        return self.state(client)["questions"][0]["answers"][0]

    def test_unrecorded_historical_rubric_survives_restart_and_allows_current_suggestions(self):
        current = self.a.get("/api/rubrics").json["current_id"]
        with connect(self.folder) as db:
            db.execute("UPDATE answers SET rubric_id=NULL WHERE id=?", (self.aid,))
        uploader = reviewer_clients(create_app(self.folder, start_worker=False))["uploader"]
        self.assertIsNone(self.answer(uploader)["rubric_id"])
        payload = dict(answer_id=self.aid, rubric_id=current, text="建议明确该项的观察依据。")
        saved = uploader.post("/api/rubrics/suggestions", json=payload)
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(uploader.get("/api/rubrics").json["suggestions"][0]["rubric_id"], current)
        self.assertIsNone(self.answer(uploader)["rubric_id"])
        self.assertEqual(uploader.post("/api/rubrics/suggestions",
                                      json=dict(payload, rubric_id=current+1)).status_code, 409)

    def test_personal_recordings_and_resume_survive_restore(self):
        state = self.state(self.u)
        self.assertEqual(state["questions"][0]["category"], "计划组织")
        saved = self.u.put(
            "/api/workspace",
            json=dict(
                question_id=self.q,
                answer_id=self.aid,
                section="review",
                category="计划组织",
                question_category="人际关系",
                question_body="另一类的草稿",
                version="",
            ),
        ).json["workspace"]
        self.assertEqual(self.state(self.r)["workspace"]["question_body"], "")
        stale = self.u.put("/api/workspace", json=dict(section="browse", version=""))
        self.assertEqual(stale.status_code, 409)
        au = recording(5).getvalue()
        draft = self.u.put(
            self.url + "/draft",
            data={"audio": (io.BytesIO(au), "draft.wav"), "text": "独立草稿", "version": ""},
        ).json["draft"]
        self.assertEqual(self.r.get(draft["audio_url"]).status_code, 401)
        with self.u.get(draft["audio_url"]) as result:
            self.assertEqual(result.data, au)
        self.assertEqual(self.state(self.u)["progress"], dict(total=1, submitted=0, drafts=1))
        self.assertIsNone(self.answer(self.r)["draft"])
        archive = self.folder.parent / "copy.zip"
        self.assertEqual(create_backup(self.folder, archive), 2)
        restored = self.folder.parent / "restore"
        with ZipFile(archive) as z:
            z.extractall(restored)
        check = reviewer_clients(create_app(restored, start_worker=False))["uploader"]
        self.assertEqual(self.state(check)["workspace"], saved)
        self.assertEqual(self.answer(check)["draft"], draft)
        submitted = {"use_draft": "1", "draft_version": draft["version"], "version": ""}
        self.assertEqual(self.u.post(self.url + "/review", data=submitted).status_code, 200)
        self.assertEqual(self.u.post(self.url + "/review", data=submitted).status_code, 200)
        self.assertIsNone(self.answer(self.u)["draft"])
        self.assertFalse(self.answer(self.r)["reviews"])
        self.assertEqual(self.state(self.a)["role_progress"]["uploader"]["submitted"], 1)
        self.assertEqual(self.r.get(f"/media/reviewer/original/{self.aid}/uploader").status_code, 403)
        self.r.post(self.url + "/review", data={"text": "另一份独立点评"})
        self.assertTrue(self.answer(self.r)["unlocked"])
        orig = next(r for r in self.answer(self.r)["originals"] if r["role"] == "uploader")
        with self.r.get(orig["audio_url"]) as result:
            self.assertEqual(result.data, au)
        new = self.u.put(self.url + "/draft", data={"version": "", "text": "讨论后的补充"}).json["draft"]
        self.assertTrue(new["audio_url"])
        self.u.post(
            self.url + "/review",
            data={
                "use_draft": "1",
                "draft_version": new["version"],
                "version": self.answer(self.u)["review_version"],
            },
        )
        self.assertEqual(
            next(r for r in self.answer(self.a)["originals"] if r["role"] == "uploader")["text"],
            "独立草稿",
        )

    def test_rubric_pinning_blinded_suggestions_and_admin_model_run(self):
        old = self.a.get("/api/rubrics").json["current_id"]
        expert_versions = self.r.get("/api/rubrics").json
        self.assertNotIn("runs", expert_versions)
        self.assertTrue(expert_versions["versions"][0]["body"])
        new = self.a.post(
            "/api/rubrics",
            json=dict(
                title="合成新版", body="明确责任人、反馈机制；指出遗漏。", base_id=old, status="draft"
            ),
        ).json["id"]
        self.assertEqual(len(self.r.get("/api/rubrics").json["versions"]), 1)
        self.u.post(
            "/api/rubrics/suggestions",
            json=dict(answer_id=self.aid, text="合成建议：标清闭环的行为证据。"),
        )
        self.assertEqual(self.u.delete(self.url + "/recording", json={
            "version": self.answer(self.u)["recording_version"],
        }).status_code, 409)
        self.assertEqual(self.r.get("/api/rubrics").json["suggestions"], [])
        self.u.post(self.url + "/review", data={"text": "独立第一评"})
        self.u.patch(self.url + "/transcript", json={"text": "我先确定参加人数，再安排回访。"})
        calls = []

        def inspect(payload):
            obj = json.loads(payload)
            self.assertEqual(set(obj), {"题型", "题干", "学生作答", "评分细则"})
            calls.append(obj)
            return "运行时输出 " + hashlib.sha256(obj["评分细则"].encode()).hexdigest()[:10]

        self.app.config.update(RUBRIC_MODEL_RUNNER=inspect, RUBRIC_MODEL_NAME="合成传输测试")
        payload = dict(answer_ids=[self.aid], old_id=old, new_id=new)
        self.assertEqual(self.a.post("/api/rubrics/runs", json=payload).status_code, 409)
        self.assertFalse(calls)
        self.r.post(self.url + "/review", data={"text": "独立第二评"})
        self.assertEqual(len(self.r.get("/api/rubrics").json["suggestions"]), 1)
        self.assertEqual(self.r.post("/api/rubrics/runs", json=payload).status_code, 403)
        missing = self.a.post("/api/rubrics/runs", json=payload)
        self.assertEqual(missing.status_code, 409)
        self.assertIn(f"V{old} 暂未提供「计划组织」", missing.json["error"])
        self.assertFalse(calls)
        scoped_body = "## 综合分析\n其他题型的条目。\n\n## 计划组织\n核对活动是否考虑居民需求。"
        baseline = self.a.post("/api/rubrics", json=dict(
            title="合成计划组织基准", body=scoped_body, base_id=old, status="draft",
        )).json["id"]
        payload["old_id"] = baseline
        rid = self.a.post("/api/rubrics/runs", json=payload).json["ids"][0]
        self.assertEqual(len(calls), 2)
        self.assertEqual({call["评分细则"] for call in calls}, {
            "## 计划组织\n核对活动是否考虑居民需求。", "明确责任人、反馈机制；指出遗漏。",
        })
        self.assertTrue(all(call["题型"] == "计划组织" for call in calls))
        self.assertEqual(calls[0]["学生作答"], calls[1]["学生作答"])
        a = self.a.get("/api/rubrics").json["runs"][0]
        self.assertNotEqual(a["old_output"], a["new_output"])
        self.assertEqual(len(a["originals"]), 2)
        self.a.patch(f"/api/rubrics/runs/{rid}", json=dict(verdict="改进", note="合成判断"))
        self.assertEqual(self.a.get("/api/rubrics").json["runs"][0]["verdict"], "改进")
        self.assertEqual(
            self.r.post(f"/api/rubrics/{new}/publish", json=dict(base_id=old)).status_code, 403
        )
        self.assertEqual(
            self.a.post(f"/api/rubrics/{new}/publish", json=dict(base_id=old)).status_code, 409
        )
        shortcut = self.a.post("/api/rubrics", json=dict(
            title="跳过三方确认", body="测试条目", base_id=old, status="published"
        ))
        self.assertEqual(shortcut.status_code, 409)
        self.assertEqual(self.a.get("/api/rubrics").json["current_id"], old)
        self.assertEqual(self.answer(self.r)["rubric_id"], old)
        a2 = self.u.post(
            f"/api/questions/{self.q}/answers",
            data={"student": "新合成作答", "audio": (recording(6), "2.wav")},
        ).json["id"]
        second = next(r for r in self.state(self.r)["questions"][0]["answers"] if r["id"] == a2)
        self.assertEqual(second["rubric_id"], old)

    def test_new_take_cannot_overwrite_work_after_review_begins(self):
        old = self.answer(self.u)["recording_version"]
        self.u.patch(self.url + "/transcript", json={"text": "旧转写"})
        replaced = self.u.put(
            self.url + "/recording", data={"audio": (recording(2), "2.wav"), "version": old}
        )
        self.assertEqual(replaced.status_code, 200)
        a = self.answer(self.u)
        self.assertEqual(replaced.json["recording_version"], a["recording_version"])
        self.assertEqual(a["transcript"], "")
        self.assertEqual(a["transcript_status"], "pending")
        self.assertNotEqual(a["recording_version"], old)
        self.u.put(self.url + "/draft", data={"text": "已开始工作", "version": ""})
        self.assertEqual(self.a.delete(self.url + "/recording", json={
            "version": a["recording_version"],
        }).status_code, 409)
        self.assertEqual(
            self.u.put(
                self.url + "/recording",
                data={"audio": (recording(3), "3.wav"), "version": a["recording_version"]},
            ).status_code,
            409,
        )

    def test_delete_recording_keeps_other_answers_and_existing_backup(self):
        api = self.url + "/recording"
        version = self.answer(self.u)["recording_version"]
        shared = self.u.post(f"/api/questions/{self.q}/answers", data={
            "student": "另一位考生", "audio": (recording(1), "另一份.wav"),
        }).json
        self.r.post(f"/api/answers/{shared['id']}/review", data={"text": "应保留的点评"})
        old_workspace = self.u.put("/api/workspace", json={
            "section": "browse", "question_id": self.q, "answer_id": self.aid, "version": "",
        }).json["workspace"]
        archive = self.folder.parent / "before-delete.zip"
        create_backup(self.folder, archive)

        self.assertEqual(self.r.delete(api, json={"version": "stale"}).status_code, 409)
        self.assertEqual(self.u.delete(api, json={}).status_code, 400)
        self.assertEqual(self.u.delete(api, json={"version": "stale"}).status_code, 409)
        self.assertEqual(self.u.delete(api, json={"version": version}).json, {"ok": True, "deleted": True})
        state = self.state(self.u)
        self.assertEqual([q["id"] for q in state["questions"]], [self.q])
        self.assertEqual([a["id"] for a in state["questions"][0]["answers"]], [shared["id"]])
        self.assertEqual(self.answer(self.a)["reviews"][0]["text"], "应保留的点评")
        self.assertIsNone(state["workspace"]["answer_id"])
        self.assertNotEqual(state["workspace"]["version"], old_workspace["version"])
        self.assertEqual(self.u.get(f"/media/uploader/answer/{self.aid}").status_code, 404)
        with self.r.get(f"/media/reviewer/answer/{shared['id']}") as playback:
            self.assertEqual(playback.data, recording(1).getvalue())
        self.assertEqual(self.u.delete(f"/api/answers/{shared['id']}/recording", json={
            "version": shared["recording_version"],
        }).status_code, 409)
        self.assertEqual(self.u.delete(api, json={"version": version}).status_code, 200)
        self.assertEqual(self.a.delete(api, json={"version": version}).status_code, 404)
        restored = self.folder.parent / "restored"
        with ZipFile(archive) as z:
            z.extractall(restored)
        before = reviewer_clients(create_app(restored, start_worker=False))["admin"]
        self.assertEqual(len(self.state(before)["questions"][0]["answers"]), 2)

    def test_delete_during_transcription_then_upload_again(self):
        started, release = Event(), Event()
        def transcribe(path):
            started.set()
            release.wait(10)
            return "这次已删除作答的识别结果"

        worker = AnswerWorker(self.folder, transcribe)
        try:
            self.assertTrue(started.wait(5))
            version = self.answer(self.u)["recording_version"]
            self.assertEqual(self.u.delete(self.url + "/recording", json={"version": version}).status_code, 200)
            self.assertEqual(list((self.folder / "media").iterdir()), [])
            new = self.u.post(f"/api/questions/{self.q}/answers", data={
                "student": "纯合成代号", "audio": (recording(1), "补录.wav"),
            }).json
            self.assertNotEqual(new["id"], self.aid)
            self.assertEqual(self.u.delete(self.url + "/recording", json={"version": version}).status_code, 200)
        finally:
            worker.stopping.set()
            release.set()
            worker.stop()
        saved = self.answer(self.a)
        self.assertEqual(saved["id"], new["id"])
        self.assertEqual(saved["recording_version"], new["recording_version"])
        self.assertEqual(saved["transcript_status"], "pending")
        self.assertEqual(saved["transcript"], "")

    def test_simultaneous_blind_review_and_recording_deletion(self):
        version = self.answer(self.u)["recording_version"]
        start = Barrier(2)

        def submit_review():
            start.wait()
            return self.r.post(self.url + "/review", data={"text": "应保留的同步点评"}).status_code

        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(submit_review)
            start.wait()
            deleted = self.u.delete(self.url + "/recording", json={"version": version}).status_code
            reviewed = pending.result()
        if reviewed == 200:
            self.assertEqual(deleted, 409)
            self.assertEqual(self.answer(self.a)["reviews"][0]["text"], "应保留的同步点评")
        else:
            self.assertEqual((deleted, reviewed), (200, 404))
            self.assertEqual(self.state(self.a)["questions"][0]["answers"], [])

    def test_backup_receipts_need_admin_and_only_report_actual_status(self):
        path = self.folder.parent / "receipt.json"
        with patch.dict(os.environ, {"REVIEW_BACKUP_STATUS_FILE": str(path)}):
            self.assertEqual(self.u.get("/api/backup/status").status_code, 200)
            self.assertIsNone(self.a.get("/api/backup/status").json["last_verified_at"])
            path.write_text(
                json.dumps(
                    dict(
                        enabled=True,
                        last_verified_date="2026-11-25",
                        last_verified_at="2026-11-25T23:00:00+08:00",
                        pending_dates=["2026-11-26"],
                        private_key="must not return",
                    )
                ),
                encoding="utf-8",
            )
            result = self.a.get("/api/backup/status").json
            self.assertEqual(result["pending_dates"], ["2026-11-26"])
            self.assertNotIn("private_key", result)
            self.assertNotIn("observed_at", result)

    def test_macos_imported_status_includes_server_observation_time(self):
        home = self.folder.parent
        imported = home / "Library/Application Support/Kaikoulian/review-backups/server-status.json"
        imported.parent.mkdir(parents=True)
        observed = "2026-11-26T15:05:04+08:00"
        imported.write_text(json.dumps({"observed_at": observed, "enabled": True}), encoding="utf-8")
        with patch("workflow_api.sys.platform", "darwin"), patch.object(Path, "home", return_value=home), \
                patch.dict(os.environ, {"REVIEW_BACKUP_STATUS_FILE": ""}):
            result = self.a.get("/api/backup/status").json
        self.assertEqual(result["observed_at"], observed)
        self.assertTrue(result["enabled"])
        self.assertIsNone(result["last_verified_at"])


class FreshDeskStartup(unittest.TestCase):
    def test_simultaneous_first_open_shares_database_and_role_keys(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp) / "fresh"
            barrier = Barrier(6)

            def simultaneous_open(_):
                barrier.wait(timeout=10)
                app = create_app(folder, start_worker=False)
                return app.extensions["desk_secrets"]

            with ThreadPoolExecutor(max_workers=6) as pool:
                results = list(pool.map(simultaneous_open, range(6)))
            self.assertTrue(all(keys == results[0] for keys in results))
            self.assertEqual(set(results[0]), {"uploader", "reviewer", "admin", "session"})
