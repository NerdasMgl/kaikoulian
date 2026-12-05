"""Exercise receipts through real Flask routes, with deterministic responses in place of the model."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
import wave

from flask import Flask
from werkzeug.exceptions import BadGateway

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT/"review-desk"), str(ROOT/"review-notebook")]
from app_api import install_app_routes
from learner_queue import LearnerQueue
from notebook_data import clauses
from storage import connect, initialize


class Catalog:
    questions = {"one": dict(number="1",title="接待",stem="怎么接待？",answers=[],category="计划组织")}

    def versions(self, _q):
        return [dict(v=0, rubric="1. **责任** 说明接手人与交接安排。")]

    def approved(self, q, v):
        return []


class Delivery(TestCase):
    phrase = "我会提前确认时间，我会约同事一起接待。"

    def setUp(self):
        space = TemporaryDirectory()
        self.addCleanup(space.cleanup)
        self.folder = Path(space.name)
        initialize(self.folder)
        self.app = Flask(__name__)
        self.catalog = Catalog()
        self.app.extensions["notebook"] = self.catalog
        self.owner = {"Authorization":"Bearer kk1_"+"a"*48}
        self.other = {"Authorization":"Bearer kk1_"+"b"*48}
        self.app.config["DEVICE_TOKEN_SHA256"] = " ".join(sha256(h["Authorization"][7:].encode()).hexdigest()
                                                         for h in (self.owner,self.other))
        with patch.object(LearnerQueue,"start",autospec=True) as start:
            install_app_routes(self.app,self.folder,None,None)
        self.queue = start.call_args.args[0]
        self.client = self.app.test_client()
        self.calls = []
        self.broken = False
        self.app.config["EDITORIAL_RUNNER"] = self.respond

    def respond(self,purpose,body):
        payload = json.loads(body)
        self.calls.append(payload)
        if "点评草稿" in payload:
            if self.broken:
                raise BadGateway("temporary")
            return json.dumps(dict(changes=[]))
        checks=[dict(clause=i,verdict="部分做到" if i==1 else "依据不足",reason="说明接待，交接需要补充。")
                for i,_ in enumerate(clauses(payload["本题细则"]),1)]
        point=dict(clauses=[1],refs=[1],title="确认时间",text="你提前确认时间。")
        gap=dict(clauses=[1],refs=[2],title="交接",text="同事到场后做什么还没讲清。",context=True)
        step=dict(keep=[1],fix=[1],title="补交接",text="保留确认时间，说明谁来交接。",
                  edits=[dict(ref=2,mode="after",text="我确认到场情况，同事接手登记。")])
        return json.dumps(dict(score=70,rationale="有具体行动，分工可更清楚。",checks=checks,strengths=[point],gaps=[gap],
            actions=[step],criteria=[dict(id=k,level=2,reason="有接待动作。",ref=1)
                                    for k in ("content","structure","action","expression")],nextPracticeCriterionId="action"))

    def data(self, key="attempt-1", question="one", input="text"):
        return dict(attemptId=key, questionId=question,releaseVersion=1,recordedAt=1,duration=2,
                    input=input, transcript=self.phrase,transcriptStage=1,
                    requestReview=dict(transcriptStatus="local" if input=="audio" else "typed",transcriptComplete=True))

    def post(self, data, sound=False):
        if not sound:
            return self.client.post("/api/app/practices",headers=self.owner,json=data)
        audio=BytesIO()
        with wave.open(audio,"wb") as w:
            w.setparams((1,2,16000,0,"NONE","NONE"))
            w.writeframes(b"\x00\x00"*320)
        audio.seek(0)
        return self.client.post("/api/app/practices",headers=self.owner,
                                data={"practice":json.dumps(data),"audio":(audio,"test.wav")})

    def test_partial_final_retry_preserves_first_assessment_and_irrevocable_receipt(self):
        a=self.data()
        response=self.post(a)
        self.assertEqual(response.status_code,200,response.data)
        url="/api/app/practices/attempt-1/review"
        params={**a,**a["requestReview"],"rubricVersion":"one.release.1","feedbackFormat":2}
        self.assertEqual(self.client.get(url,headers=self.other).status_code,404)
        self.assertEqual(self.client.post(url,json=params,headers=self.owner).json["phase"],"queued")
        self.assertTrue(self.queue.process(0))
        self.assertNotIn("preview",self.client.post(url,json=params,headers=self.owner).json)
        early=self.client.get(url,headers=self.owner).json
        self.assertEqual(early["phase"],"rewrite")
        self.assertEqual([row["kind"] for row in early["preview"]["findings"]],["strength","gap"])
        self.assertEqual(early["preview"]["score"],70)
        self.broken=True
        for _ in range(3):
            with connect(self.folder) as db:
                db.execute("UPDATE app_review_jobs SET available_at=0")
            self.queue.process(0)
        error=self.client.get(url,headers=self.owner)
        self.assertEqual(error.status_code,503)
        self.assertEqual(error.json["preview"],early["preview"])
        self.broken=False
        self.assertEqual(self.client.post(url,json={**params,"retryFailed":True},headers=self.owner).status_code,202)
        # Simulate the owner dying after taking a durable claim during the rewrite.
        with connect(self.folder) as db:
            db.execute("UPDATE app_review_jobs SET worker=0")
        self.queue.recover(0)
        self.assertTrue(self.queue.process(1))
        result=self.client.get(url,headers=self.owner)
        self.assertEqual(result.status_code,200,result.data)
        self.assertEqual(result.json["findings"][-1]["kind"],"next")
        self.assertFalse(result.json["partial"])
        self.assertEqual(sum("点评草稿" not in p for p in self.calls),1)
        self.assertFalse(self.queue.process(0))
        self.assertEqual(self.client.post(url,json=params,headers=self.owner).json,result.json)

    def exercise_batch(self,questions):
        inputs=[self.data(f"case-{i}-{kind}",q,kind) for i,q in enumerate(questions) for kind in ("text","audio")]
        def send(a):
            if a["input"]=="audio":
                response=self.post({**a,"transcript":"","transcriptStage":0},sound=True)
                self.assertEqual(response.status_code,200,response.data)
            for _ in range(2):
                response=self.post(a)
                self.assertEqual(response.status_code,200,response.data)
                self.assertEqual(response.json["transcriptStage"],1)
        with ThreadPoolExecutor(max_workers=6) as pool:
            list(pool.map(send,inputs))
        with connect(self.folder,mode="ro") as db:
            self.assertEqual(db.execute("SELECT count(*) FROM app_review_jobs").fetchone()[0],len(inputs))
        def work(slot):
            while self.queue.process(slot): pass
        with ThreadPoolExecutor(max_workers=2) as pool:
            list(pool.map(work,range(2)))
        for a in inputs:
            result=self.client.get("/api/app/practices/"+a["attemptId"]+"/review",headers=self.owner)
            self.assertEqual(result.status_code,200,result.data)
            self.assertEqual(len(result.json["findings"]),3)
            self.assertEqual(result.json["transcriptStatus"],a["requestReview"]["transcriptStatus"])
        self.assertEqual(len(self.calls),len(inputs)*2)

    def test_simultaneous_duplicate_submissions_and_original_audio(self):
        self.exercise_batch(["one"]*4)
