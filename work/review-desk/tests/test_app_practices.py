"""Anonymous-device archives use immutable, server-owned question versions and owner-scoped evidence."""
import hashlib
import io
import json
import sys
import tempfile
import unittest
import wave
from pathlib import Path

from flask import Flask, abort, request

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app_api import init_app_storage, install_app_routes
from editorial_intake import install_catalog
from editorial_schema import setup
from feedback_api import SCHEMA, install_feedback_routes
from storage import connect, initialize


class PracticeArchive(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        initialize(self.folder)
        self.app = Flask(__name__)
        self.owner = {"Authorization": "Bearer kk1_" + "a"*48}
        self.other = {"Authorization": "Bearer kk1_" + "b"*48}
        self.app.config["DEVICE_TOKEN_SHA256"] = " ".join(
            hashlib.sha256(header["Authorization"][7:].encode()).hexdigest() for header in (self.owner, self.other))
        with connect(self.folder) as db:
            init_app_storage(db)
            setup(db)
            for command in SCHEMA.split(";"):
                if command.strip():
                    db.execute(command)
            db.execute("INSERT INTO questions(id,title,body,category) VALUES(1,'活动','如何准备这次活动？','计划组织')")
            db.execute("INSERT INTO editorial_books VALUES(1,'practice-sample','events')")
            for v in (1, 2):
                db.execute("INSERT INTO editorial_revisions(id,question_id,rubric,author) VALUES(?,1,?,'admin')",
                           (v, f'版本{v}：关注具体安排。'))
                db.execute("INSERT OR IGNORE INTO editorial_videos VALUES(?,?)",("c"*64, b'example'))
                db.execute("""INSERT INTO question_releases(question_id,app_key,version,revision,title,body,category,topic,rubric,source,video_key)
                           VALUES(1,'practice-sample',?,?,'活动','如何准备这次活动？','计划组织','events',?,'题源',?)""",
                           (v,v,f'版本{v}：关注具体安排。',"c"*64))
        def auth(*roles):
            role = request.headers.get("X-Test-Role")
            if not role or role not in roles:
                abort(401)
            return role
        def sound(row):
            if not row: abort(404)
            return (self.folder/"media"/row["audio"]).read_bytes()
        identity, context = install_app_routes(self.app,self.folder,sound,auth)
        install_feedback_routes(self.app,self.folder,auth,identity,context)
        install_catalog(self.app,self.folder)
        self.calls = []
        def assessment(purpose, message):
            sample = json.loads(message)
            self.calls.append(sample)
            quote = sample["学生作答"][:6]
            return json.dumps(dict(score=82,rationale="有分工",strengths=["有计划"],weaknesses=["分工还需确认"],
                                   actions=["先确认负责人"],nextPracticeCriterionId="action",
                                   criteria=[dict(id=k,level=2,quote=quote,reason="有具体行动")
                                             for k in ("content","structure","action","expression")]))
        self.app.config["EDITORIAL_RUNNER"] = assessment
        self.client = self.app.test_client()

    def attempt(self, key, at, version=1, audio=False):
        data = dict(attemptId=key,questionId="practice-sample",releaseVersion=version,input="audio" if audio else "text",
                    duration=8,transcript="我会先走访社区，再确定时间。",recordedAt=at)
        if audio:
            stream = io.BytesIO()
            with wave.open(stream,"wb") as w:
                w.setparams((1,2,16000,0,"NONE","NONE"))
                w.writeframes(b"\x00\x00"*32)
            stream.seek(0)
            response = self.client.post("/api/app/practices",headers=self.owner,
                                        data={"practice":json.dumps(data),"audio":(stream,"answer.wav")})
        else:
            response = self.client.post("/api/app/practices",headers=self.owner,json=data)
        self.assertEqual(response.status_code,200,response.data)
        return data

    def assess(self,data,owner=None):
        return self.client.post("/api/app/practices/"+data["attemptId"]+"/review",headers=owner or self.owner,
                                json={**data,"rubricVersion":f"practice-sample.release.{data['releaseVersion']}"})

    def test_versions_repeats_and_authorization(self):
        self.assertEqual(self.client.get("/api/session").status_code,401)
        first = self.attempt("session-first-1",1000,audio=True)
        self.attempt("session-first-1",1000,audio=True)
        self.assertEqual(self.assess(first,self.other).status_code,404)
        self.assertEqual(self.client.get("/api/app/practices/session-first-1",headers=self.other).status_code,404)
        self.assertEqual(self.client.get("/api/staff/practices/1/audio",headers={"X-Test-Role":"uploader"}).status_code,404)
        self.assertEqual(self.client.get("/api/staff/practices/1/audio",headers={"X-Test-Role":"admin"}).data[:4],b"RIFF")
        result = self.assess(first)
        self.assertEqual(result.status_code,200,result.data)
        self.assertEqual(self.calls[0]["本题细则"],"版本1：关注具体安排。")
        self.assertNotIn("comparison",result.json)
        self.assertEqual(self.assess(first).json,result.json)
        self.assertEqual(len(self.calls),1)
        second = self.attempt("session-next-1",2000)
        self.assertEqual(self.assess(second).json["comparison"],dict(previousPracticeId=first["attemptId"],scoreChange=0))
        newer = self.attempt("session-new-1",3000,2)
        self.assertNotIn("comparison",self.assess(newer).json)
        self.assertEqual(self.calls[-1]["本题细则"],"版本2：关注具体安排。")
        restored = self.client.get("/api/app/practices/session-first-1",headers=self.owner).json
        self.assertEqual(restored["review"],result.json)
        changed = self.client.post("/api/app/practices",headers=self.owner,json={**first,"transcript":"另一份回答"})
        self.assertEqual(changed.status_code,409)
        with connect(self.folder,mode="ro") as db:
            self.assertEqual(db.execute("SELECT count(*) FROM app_attempts").fetchone()[0],3)
        self.assertEqual(len(list((self.folder/"media").iterdir())),1)
        self.assertEqual(self.client.get("/api/app/catalog").json["questions"][0]["version"],2)
        self.assertNotIn("rubric",self.client.get("/api/app/catalog").json["questions"][0])
        post = dict(kind="review", text="请再具体一点",practice_id=first["attemptId"],submission_id="7d3bbaa5-4002-4b8b-a663-7cd720847ac4")
        self.assertEqual(self.client.post("/api/app/feedback",headers=self.other,json=post).status_code,404)
        self.assertLess(self.client.post("/api/app/feedback",headers=self.owner,json=post).status_code,300)
        self.assertEqual(self.client.get("/api/staff/practices/1/audio",headers={"X-Test-Role":"reviewer"}).status_code,200)

    def test_late_partial_cannot_overwrite_finished_transcript(self):
        data = self.attempt("session-stale-1",100)
        stale = {**data,"transcript":"", "transcriptStage":0}
        self.assertEqual(self.client.post("/api/app/practices",headers=self.owner,json=stale).status_code,200)
        saved = self.client.get("/api/app/practices/session-stale-1",headers=self.owner).json
        self.assertEqual(saved["transcript"],data["transcript"])
        invented = {**data,"attemptId":"no-release","releaseVersion":99}
        self.assertEqual(self.client.post("/api/app/practices",headers=self.owner,json=invented).status_code,404)

    def test_original_model_bridge_does_not_archive(self):
        self.app.config["APP_LEGACY_EVALUATOR"] = lambda data,rubric: {"summary":"测试点评"}
        result = self.client.post("/evaluate",headers=self.owner,json={"questionId":"village-run","transcript":"我先确定路线"})
        self.assertEqual(result.status_code,200)
        with connect(self.folder,mode="ro") as db:
            self.assertEqual(db.execute("SELECT count(*) FROM app_attempts").fetchone()[0],0)
