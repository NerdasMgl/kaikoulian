"""The shared rubric must be tested on fresh answers before all three roles can publish it."""
import json
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event
from zipfile import ZipFile

from backup import create_backup
from server import create_app
from test_blind_review import reviewer_clients
from test_review_integrity import recording


class RubricRounds(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name) / "desk"
        self.app = create_app(self.folder, start_worker=False)
        self.clients = reviewer_clients(self.app)
        self.u, self.r, self.a = (self.clients[r] for r in ("uploader", "reviewer", "admin"))
        self.qid = self.u.post("/api/questions", json={"questions": [
            {"category": "计划组织", "body": "如何办好阅读分享会？"}]}).json["ids"][0]
        self.base = self.a.get("/api/rounds").json["current_id"]
        self.model_inputs = []
        self.app.config.update(RUBRIC_MODEL_RUNNER=self.inference, RUBRIC_MODEL_NAME="单元测试模型")

    def inference(self, payload):
        self.model_inputs.append(json.loads(payload))
        return "根据学生选取场地的原话，已说明如何落实活动安排。"

    def answer(self, n, double=True, audio_review=False):
        url = f"/api/questions/{self.qid}/answers"
        aid = self.u.post(url, data={"student": f"学员{n}", "audio": (recording(n), "作答.wav")}).json["id"]
        text = f"先问清报名人数，然后从{n}个可用场地里选合适的。"
        self.assertEqual(self.u.patch(f"/api/answers/{aid}/transcript", json={"text": text}).status_code, 200)
        args = {"text": "第一位老师的独立观点"}
        if audio_review:
            args["audio"] = (recording(90), "点评.wav")
        self.assertEqual(self.u.post(f"/api/answers/{aid}/review", data=args).status_code, 200)
        if double:
            self.assertEqual(self.r.post(f"/api/answers/{aid}/review", data={"text": "第二位老师的意见"}).status_code, 200)
        return aid

    def start(self, aid):
        response = self.r.post("/api/rounds", json={"base_id": self.base, "source_ids": [aid]})
        self.assertEqual(response.status_code, 200, response.json)
        self.round = f"/api/rounds/{response.json['id']}"
        return response.json["revision"]

    def edit(self, rev):
        edited = self.u.patch(self.round, json={"revision": rev, "title": "计划组织本轮",
                              "body": "## 计划组织\n观察活动安排是否对应真实需求，引用作答依据。"})
        self.assertEqual(edited.status_code, 200, edited.json)
        return edited.json["revision"]

    def freeze(self, rev):
        self.assertEqual(self.r.post(self.round+"/freeze", json={"revision": rev}).status_code, 200)

    def run_model(self, rev, aid):
        return self.a.post(self.round+"/test", json={"revision": rev, "answer_id": aid})

    def decide(self, role, rev, result="approve", count=1):
        return self.clients[role].post(self.round+"/decide", json={
            "revision": rev, "evidence_count": count, "decision": result, "note": "已核对依据"})

    def test_end_to_end_heldout_consent_pinning_and_recovery(self):
        source = self.answer(1, double=False, audio_review=True)
        self.assertEqual(self.r.get("/api/rounds").json["source_options"], [])
        self.assertEqual(self.r.post("/api/rounds", json={"base_id": self.base, "source_ids": [source]}).status_code, 409)
        self.r.post(f"/api/answers/{source}/review", data={"text": "第二位老师认为要结合例子。"})
        self.r.post("/api/rubrics/suggestions", json={"answer_id": source, "text": "明确适用条件。"})
        old_answer = self.answer(2)
        first = self.start(source)
        detail = self.a.get(self.round).json
        self.assertEqual(detail["sources"][0]["suggestions"][0]["text"], "明确适用条件。")
        self.assertEqual(len(detail["sources"][0]["originals"]), 2)
        version = self.u.get("/api/state").json["questions"][0]["delete_version"]
        self.assertEqual(self.u.delete(f"/api/questions/{self.qid}", json={"version":version}).status_code, 409)
        rev = self.edit(first)
        self.assertEqual(self.a.patch(self.round, json={"revision":first, "title":"stale", "body":"stale"}).status_code, 409)
        self.freeze(rev)
        self.assertEqual(self.run_model(rev,source).status_code,409)
        self.assertEqual(self.run_model(rev,old_answer).status_code,409)
        self.assertEqual(self.decide("admin", rev, count=0).status_code,409)
        fresh = self.answer(3, double=False)
        self.assertEqual(self.run_model(rev,fresh).status_code,409)
        self.r.post(f"/api/answers/{fresh}/review", data={"text":"另一位老师独立盲评"})
        self.assertEqual(self.u.post(self.round+"/test", json={"revision":rev, "answer_id":fresh}).status_code,403)
        self.assertEqual(self.run_model(rev,fresh).status_code,200)
        self.assertEqual(self.run_model(rev,fresh).status_code,200)
        self.assertEqual(len(self.model_inputs),1)
        submitted = self.model_inputs[0]
        self.assertEqual(set(submitted), {"题型","题干","学生作答","评分细则"})
        self.assertEqual(submitted["评分细则"], self.r.get(self.round).json["round"]["body"])
        self.assertNotIn("老师", str(submitted))
        self.assertNotIn("学员", str(submitted))
        self.assertEqual(self.decide("admin",rev,count=0).status_code,409)
        self.assertEqual(self.decide("admin",rev).status_code,200)
        self.assertEqual(self.run_model(rev,self.answer(4)).status_code,409)
        self.decide("uploader",rev)
        self.assertEqual(self.r.get("/api/rubrics").json["current_id"],self.base)
        self.assertEqual(self.decide("reviewer",rev).json["status"],"published")
        self.assertEqual(self.decide("reviewer",rev).json["status"],"published")
        detail = self.r.get(self.round).json
        self.assertEqual(len(detail["decisions"]),3)
        self.assertEqual(len(detail["tests"][0]["originals"]),2)
        adopted = self.r.get("/api/rubrics").json["current_id"]
        self.assertEqual(adopted, detail["round"]["published_id"])
        self.assertNotEqual(adopted,self.base)
        new_id = self.answer(5)
        answers = self.u.get("/api/state").json["questions"][0]["answers"]
        self.assertEqual({a["id"]:a["rubric_id"] for a in answers}, {
            1:self.base,2:self.base,3:self.base,4:self.base,new_id:adopted})
        archive = self.folder.parent/"desk.zip"
        create_backup(self.folder, archive)
        restored = self.folder.parent/"restored"
        with ZipFile(archive) as z:
            z.extractall(restored)
        again = reviewer_clients(create_app(restored,start_worker=False))["reviewer"]
        self.assertEqual(again.get(self.round).json,detail)
        audio = next(r for r in detail["sources"][0]["originals"] if r["role"]=="uploader")["audio_url"]
        with again.get(audio) as playback:
            self.assertEqual(playback.data,recording(90).getvalue())
        self.assertEqual(self.app.test_client().get(audio).status_code,401)

    def test_rework_preserves_old_tests_and_requires_new_evidence(self):
        rev = self.start(self.answer(1))
        self.freeze(rev)
        first_reopen = self.decide("reviewer",rev,"revise",count=0)
        self.assertEqual(first_reopen.json["status"],"draft")
        rev = self.edit(first_reopen.json["revision"])
        self.freeze(rev)
        tested = self.answer(2)
        self.assertEqual(self.run_model(rev,tested).status_code,200)
        self.decide("admin",rev)
        self.decide("uploader",rev)
        new = self.decide("reviewer",rev,"revise").json["revision"]
        self.assertEqual(self.decide("uploader",rev).status_code,409)
        detail = self.a.get(self.round).json
        self.assertFalse(detail["tests"])
        self.assertFalse(detail["decisions"])
        self.assertEqual(detail["history"][0]["tests"][0]["answer_id"],tested)
        self.assertEqual(len(detail["history"][0]["decisions"]),3)
        for client in self.clients.values():
            view = client.get(self.round).json
            self.assertEqual(view["round"]["status"], "draft")
            self.assertEqual(view["decisions"], [])
            self.assertEqual({v["role"]:v["decision"] for v in view["history"][0]["decisions"]},
                             {"admin":"approve","uploader":"approve","reviewer":"revise"})
        self.freeze(new)
        self.assertEqual(self.run_model(new,tested).status_code,409)
        self.assertEqual(self.decide("uploader",new).status_code,409)

    def test_round_start_is_idempotent_even_under_concurrent_retries(self):
        source = self.answer(1)
        payload = {"base_id":self.base, "source_ids":[source], "operation_id":"create-once"}
        def start(_):
            client = reviewer_clients(self.app)["uploader"]
            return client.post("/api/rounds", json=payload)
        with ThreadPoolExecutor(max_workers=2) as pool:
            first, again = pool.map(start, range(2))
        self.assertEqual(first.status_code, 200)
        self.assertEqual(again.json, first.json)
        self.assertEqual(len(self.a.get("/api/rounds").json["rounds"]), 1)
        changed = self.u.post("/api/rounds", json=dict(payload, title="不同的意图"))
        self.assertEqual(changed.status_code,409)

    def test_changed_or_inflight_inputs_block_stale_approval(self):
        rev = self.edit(self.start(self.answer(1)))
        self.freeze(rev)
        first,second=(self.answer(n) for n in (2,3))
        self.run_model(rev,first)
        started, release = Event(),Event()
        def hold(payload):
            started.set()
            release.wait(5)
            return "测试结果"
        self.app.config["RUBRIC_MODEL_RUNNER"] = hold
        with ThreadPoolExecutor(max_workers=1) as pool:
            worker = pool.submit(self.run_model,rev,second)
            self.assertTrue(started.wait(5))
            try:
                self.assertEqual(self.decide("uploader",rev).status_code,409)
                self.assertEqual(self.run_model(rev,second).status_code,409)
                self.assertEqual(self.u.patch(f"/api/answers/{second}/transcript", json={"text":"更正后的新作答"}).status_code,200)
            finally:
                release.set()
            self.assertEqual(worker.result().status_code,409)
        self.assertEqual(self.run_model(rev,second).status_code,200)
        self.assertEqual(self.decide("uploader",rev,count=1).status_code,409)
        self.assertEqual(self.decide("uploader",rev,count=2).status_code,200)
