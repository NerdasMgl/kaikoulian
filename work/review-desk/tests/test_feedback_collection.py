"""Originals, review provenance, and repeatable daily organization for the candidate inbox."""
import json
import hashlib
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from pathlib import Path
from threading import Event
from unittest.mock import patch
from uuid import uuid4

from flask import Flask, abort, request

import feedback_api as feedback
from storage import connect


class FeedbackInbox(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        sqlite3.connect(self.folder / "desk.sqlite3").close()
        self.app = Flask(__name__)
        self.app.extensions["desk_data_dir"] = self.folder
        self.practice = dict(
            question_id=12, question="测试题干", practice_id="practice-1", app_key="sample",
            rubric_version="v1", rubric="测试细则", transcript="测试作答", review={"strengths":["测试优点"]},
            staff_audio_url="/desk/api/staff/practices/12/audio",
        )

        def owner():
            token = request.headers.get("Authorization")
            if token not in ("device-one", "device-two"):
                abort(401)
            return token

        def staff(*roles):
            role = request.headers.get("staff")
            if role not in roles:
                abort(401)
            return role

        def practice(db, actor, pid):
            return self.practice if (actor, pid) == ("device-one", "practice-1") else None

        feedback.install_feedback_routes(self.app, self.folder, staff, owner, practice)
        self.client = self.app.test_client()
        mock = patch.object(feedback, "settings", return_value=({"available":False,"name":"test"}, ""))
        mock.start()
        self.addCleanup(mock.stop)

    def post(self, data, owner="device-one"):
        return self.app.test_client().post("/api/app/feedback", headers={"Authorization":owner}, json=data)

    def get(self, path="", role="admin"):
        return self.client.get("/api/feedback" + path, headers={"staff":role})

    @staticmethod
    def proposal(text="回放后我想再听一次。"):
        return dict(kind="feature",text=text,feature="练习回放",submission_id=str(uuid4()))

    @staticmethod
    def opinion():
        return dict(kind="review",text="我提到了安全",practice_id="practice-1",submission_id=str(uuid4()))

    def test_original_and_concurrent_retry(self):
        data = self.proposal("  原话\n和说法。  ")
        self.assertEqual(self.post(data, "unknown").status_code, 401)
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: self.post(data), range(2)))
        self.assertEqual(sorted(r.status_code for r in results), [200, 201])
        self.assertEqual(results[0].json["id"], results[1].json["id"])
        self.assertEqual(self.post({**data, "text":"另一条意见"}).status_code, 409)
        one = self.get()
        self.assertEqual(one.json["stats"], dict(count=1, people=1, pending=1))
        self.assertEqual(one.json["items"][0]["text"],data["text"])
        self.assertNotIn("owner_id", one.json["items"][0])
        self.assertEqual(self.get("/1","uploader").status_code,200)
        self.assertEqual(self.get("?kind=feature","reviewer").status_code,200)
        self.assertEqual(self.get("?kind=feature","visitor").status_code,401)

    def test_review_snapshot_and_question_permissions(self):
        data = self.opinion()
        self.assertEqual(self.post(data,"device-two").status_code,404)
        saved_review = self.practice.pop("review")
        self.assertEqual(self.post(data).status_code,409)
        self.practice["review"] = saved_review
        resp = self.post({**data, "question_id":77, "rubric_version":"spoof", "review":{"score":100}})
        self.assertEqual(resp.status_code,201)
        self.practice["review"] = {"changed":True}
        self.practice["rubric_version"] = "v2"
        for role in ("admin","uploader","reviewer"):
            evidence = self.get(f"/{resp.json['id']}",role).json["context"]
            self.assertEqual((evidence["question_id"],evidence["rubric_version"],evidence["review"]),
                             (12,"v1",saved_review))
            self.assertEqual(evidence["rubric"],"测试细则")
        self.assertEqual(self.get("?kind=review&question_id=77").json["stats"]["count"],0)
        with connect(self.folder,mode="ro") as db:
            self.assertEqual(feedback.question_feedback(db,77)["items"],[])
            self.assertEqual(feedback.question_feedback(db,12)["items"][0]["text"],data["text"])

    def test_period_pagination_and_unique_devices(self):
        for n in range(35):
            result = self.post(self.proposal(str(n)), "device-two" if n==0 else "device-one")
            self.assertEqual(result.status_code,201)
        with connect(self.folder) as db:
            db.execute("UPDATE candidate_feedback SET created_at='2026-11-23 15:59:00' WHERE id=1")
            db.execute("UPDATE candidate_feedback SET created_at='2026-11-23 16:01:00' WHERE id>1")
        self.assertEqual(self.get("?day=2026-11-23").json["stats"]["count"],1)
        self.assertEqual(self.get("?day=2026-11-24").json["stats"]["count"],34)
        first=self.get("?days=all").json
        tail=self.get("?days=all&before="+str(first["next_before"])).json
        keys=[r["id"] for r in first["items"]+tail["items"]]
        self.assertEqual(len(set(keys)),35)
        self.assertIsNone(tail["next_before"])
        self.assertEqual(first["stats"]["people"],2)
        self.assertEqual(self.get("?before="+"9"*100).status_code,400)
        self.assertEqual(self.get("?question_id=x").status_code,400)
        self.assertEqual(self.get("?day=0001-01-01").status_code,400)
        self.assertEqual(self.get("?days=all&feature=练习回放").json["stats"]["count"],35)
        self.assertEqual(self.get("?days=all&feature=其他").json["stats"]["count"],0)

    def test_daily_catchup_fallback_and_same_input_retry(self):
        data = self.opinion()
        self.post(data)
        self.post(self.proposal())
        self.post(self.proposal(), "device-two")
        with connect(self.folder) as db:
            db.execute("UPDATE candidate_feedback SET created_at='2025-01-01 00:00:00'")
        calls = []

        def broken(payload):
            calls.append(json.loads(payload))
            return '{"topics": ["unexpected"]}'

        self.app.config["FEEDBACK_TOPIC_RUNNER"] = broken
        day1, day2 = date(2026,11,24), date(2026,11,25)
        result=feedback.organize_feedback(self.app,self.folder,on_date=day1)
        self.assertEqual((result["model"],result["rules"]),(0,3))
        sent = calls[0][0]
        self.assertEqual(set(sent),{"原话","类型","功能"})
        self.assertEqual(feedback.organize_feedback(self.app,self.folder,on_date=day1)["processed"],0)
        self.assertEqual(self.get("?kind=review&days=all","reviewer").json["items"][0]["method"],"rules")
        self.app.config["FEEDBACK_TOPIC_RUNNER"] = lambda _: json.dumps(
            {"topics":["遗漏或误判","录音回放","录音回放"]},ensure_ascii=False)
        self.assertEqual(feedback.organize_feedback(self.app,self.folder,on_date=day2)["model"],3)
        result=self.get("?days=all&topic=录音回放").json
        self.assertEqual((result["groups"][0]["count"],result["groups"][0]["people"]),(2,2))
        self.assertEqual(len(result["items"]),2)
        self.assertEqual(result["items"][0]["method"],"model")
        self.assertEqual(feedback.organize_feedback(self.app,self.folder,on_date=day2)["processed"],0)

    def test_overlap_and_schedule(self):
        self.post(self.proposal())
        entered,release=Event(),Event()
        def classify(payload):
            entered.set()
            release.wait(5)
            return '{"topics":["录音回放"]}'
        self.app.config["FEEDBACK_TOPIC_RUNNER"]=classify
        with ThreadPoolExecutor(max_workers=1) as pool:
            job = pool.submit(feedback.run_feedback_job,self.app)
            try:
                self.assertTrue(entered.wait(5))
                self.assertTrue(feedback.run_feedback_job(self.app)["busy"])
                self.assertEqual(self.get().json["stats"]["pending"],1)
            finally:
                release.set()
            self.assertEqual(job.result(timeout=5)["processed"],1)
        at = datetime(2026,11,25,2,57,tzinfo=feedback.SHANGHAI)
        self.assertEqual(feedback._next_daily_run(at), at.replace(hour=3,minute=0))
        self.assertEqual(feedback._next_daily_run(at.replace(hour=3)), at.replace(day=26,hour=3,minute=0))
        started=Event()
        def ready(app):
            started.set()
            return {"busy":False}
        with patch.object(feedback,"run_feedback_job",side_effect=ready):
            stop = feedback.start_feedback_scheduler(self.app)
            self.addCleanup(stop.set)
            self.assertTrue(started.wait(5))
            self.assertIs(stop,feedback.start_feedback_scheduler(self.app))


class AppFeedbackFlow(unittest.TestCase):
    def test_paired_practice_feedback_and_staff_evidence(self):
        from server import create_app
        from test_blind_review import reviewer_clients, wav

        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        app = create_app(Path(temp.name),start_worker=False)
        first_key,second_key = ("kk1_" + f*50 for f in ("A","B"))
        app.config.update(DEVICE_TOKEN_SHA256=" ".join(hashlib.sha256(k.encode()).hexdigest() for k in (first_key,second_key)),
                          APP_LEGACY_EVALUATOR=lambda payload,rubric:{"summary":"测试点评","score":80})
        staff = reviewer_clients(app)
        student = app.test_client()
        headers = {"Authorization":"Bearer "+first_key}
        practice = dict(attemptId="mobile-sample",questionId="village-run",transcript="我会先联系村委会。",
                        recordedAt=1500,duration=9,input="audio")
        saved = student.post("/api/app/practices",headers=headers,data={"practice":json.dumps(practice),"audio":(wav(),"answer.wav")})
        self.assertEqual(saved.status_code,200,saved.json)
        path = "/api/app/practices/mobile-sample"
        version = student.get(path,headers=headers).json["rubric_version"]
        model = student.post(path+"/review",headers=headers,json={**practice,"rubricVersion":version})
        self.assertEqual(model.status_code,200,model.json)
        proposal = dict(kind="review",submission_id=str(uuid4()),practice_id="mobile-sample",text="下次应该具体做什么？")
        self.assertEqual(student.post("/api/app/feedback",json=proposal,headers={"Authorization":"Bearer "+second_key}).status_code,404)
        result = student.post("/api/app/feedback",json=proposal,headers=headers)
        self.assertEqual(result.status_code,201,result.json)
        for role in ("uploader","reviewer","admin"):
            evidence = staff[role].get("/api/feedback/" + str(result.json["id"])).json["context"]
            self.assertEqual(evidence["review"],model.json)
            self.assertEqual(evidence["rubric_version"],version)
            self.assertTrue(evidence["rubric"])
            audio = staff[role].get(evidence["staff_audio_url"])
            self.assertEqual(audio.status_code,200)
            self.assertEqual(audio.data,wav().read())
            audio.close()
        self.assertEqual(student.get(evidence["staff_audio_url"],headers=headers).status_code,401)


if __name__ == "__main__":
    unittest.main()
