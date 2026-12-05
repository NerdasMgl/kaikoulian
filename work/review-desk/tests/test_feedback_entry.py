"""An invitation can receive one candidate opinion and cannot open the practice or staff portal."""
import hashlib
import tempfile
import unittest
from pathlib import Path
from urllib.parse import urlsplit

from server import create_app
from storage import connect
from test_blind_review import reviewer_clients,wav


class FeedbackEntry(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder=Path(temp.name)
        self.voices=[]
        def recognize(path):
            self.voices.append(path.read_bytes())
            return "原来的语音意见"
        self.app=create_app(self.folder,start_worker=False,transcriber=recognize)
        dev1,dev2=("kk1_"+letter*43 for letter in "AB")
        self.app.config.update(DEVICE_TOKEN_SHA256=" ".join(hashlib.sha256(s.encode()).hexdigest() for s in (dev1,dev2)),
                               APP_LEGACY_EVALUATOR=lambda data,rubric:{"summary":"测试点评"})
        self.a,self.b=({"Authorization":"Bearer "+s} for s in (dev1,dev2))
        self.guest=self.app.test_client()
        self.staff=reviewer_clients(self.app)
        self.admin=self.staff["admin"]
        self.pid="entry-practice"
        self.practice=dict(attemptId=self.pid,questionId="village-run",transcript="内部作答原文",recordedAt=20000,
                           duration=2,input="text")
        self.assertEqual(self.guest.post("/api/app/practices",headers=self.a,json=self.practice).status_code,200)
        self.practice_path="/api/app/practices/"+self.pid
        self.id=self.admin.get("/api/feedback/practices?search=entry-practice").json["items"][0]["id"]

    def assess(self):
        version=self.guest.get(self.practice_path,headers=self.a).json["rubric_version"]
        self.assertEqual(self.guest.post(self.practice_path+"/review",headers=self.a,
                                        json={**self.practice,"rubricVersion":version}).status_code,200)

    def invitation(self,kind):
        result=self.admin.post(f"/api/feedback/practices/{self.id}/entry",json={"kind":kind})
        self.assertEqual(result.status_code,201,result.json)
        url=urlsplit(result.json["url"])
        self.assertEqual(url.path,"/candidate-feedback")
        self.assertFalse(url.query)
        page=self.guest.get(url.path)
        self.assertEqual(page.status_code,200)
        page.close()
        return {"Authorization":"Feedback "+url.fragment}

    def test_only_own_review_and_single_confirmed_submission(self):
        issue=f"/api/feedback/practices/{self.id}/entry"
        self.assertEqual(self.admin.post(issue,json={"kind":"review"}).status_code,409)
        self.assertEqual(self.staff["reviewer"].post(issue,json={"kind":"review"}).status_code,409)
        self.assertEqual(self.staff["uploader"].get("/api/feedback/practices").status_code,200)
        self.assess()
        self.assertEqual(self.guest.post("/api/app/feedback-entry",headers=self.b,
                                        json={"kind":"review","practice_id":self.pid}).status_code,404)
        token=self.invitation("review")
        info=self.guest.get("/api/feedback-entry",headers=token).json
        self.assertEqual(set(info),{"kind","submitted","title"})
        self.assertFalse(info["submitted"])
        self.assertEqual(self.guest.get(self.practice_path,headers=token).status_code,401)
        self.assertEqual(self.guest.get("/api/feedback",headers=token).status_code,401)
        self.assertEqual(self.guest.post("/api/feedback-entry",headers=token,json={"text":"假","practice_id":"other"}).status_code,400)
        for _ in range(2):
            reply=self.guest.post("/api/feedback-entry/transcription",headers=token,data={"audio":(wav(),"test.wav")})
            self.assertEqual(reply.json["text"],"原来的语音意见")
        self.assertEqual(len(self.voices),1)
        data={"text":"我已经校对过的意见"}
        self.assertEqual(self.guest.post("/api/feedback-entry",headers=token,json=data).status_code,201)
        self.assertEqual(self.guest.post("/api/feedback-entry",headers=token,json=data).status_code,200)
        self.assertEqual(self.guest.post("/api/feedback-entry",headers=token,json={"text":"另一份"}).status_code,409)
        self.assertEqual(self.guest.post("/api/feedback-entry/transcription",headers=token,data={"audio":(wav(),"test.wav")}).status_code,409)
        self.assertTrue(self.guest.get("/api/feedback-entry",headers=token).json["submitted"])
        detail=self.admin.get("/api/feedback/1").json
        self.assertEqual((detail["text"],detail["practice_id"],detail["context"]["transcript"]),
                         (data["text"],self.pid,self.practice["transcript"]))
        self.assertTrue(detail["context"]["rubric"])
        self.assertEqual(list((self.folder/"media").iterdir()),[])
        with connect(self.folder,mode="ro") as db:
            self.assertIsNone(db.execute("SELECT voice_result FROM feedback_entries").fetchone()[0])

    def test_expiry_typed_feature_and_no_information_in_link(self):
        first=self.invitation("feature")
        self.assertEqual(self.guest.post("/api/feedback-entry",headers=first,json={"text":"未填功能"}).status_code,400)
        with connect(self.folder) as db:
            db.execute("UPDATE feedback_entries SET expires=1")
        for path in ("/api/feedback-entry","/api/feedback-entry/transcription"):
            self.assertEqual(self.guest.post(path,headers=first,json={"feature":"回放","text":"已过期"}).status_code,410)
        self.assertEqual(self.guest.get("/api/feedback-entry",headers=first).status_code,410)
        self.assertEqual(self.guest.get("/api/feedback-entry").status_code,401)
        new=self.guest.post("/api/app/feedback-entry",headers=self.a,json={"kind":"feature"})
        token={"Authorization":"Feedback "+urlsplit(new.json["url"]).fragment}
        self.assertEqual(self.guest.post("/api/feedback-entry",headers=token,json={"feature":"回放","text":"可以再慢一些"}).status_code,201)
        row=self.admin.get("/api/feedback/1").json
        self.assertEqual((row["kind"],row["feature"],row["context"]),("feature","回放",None))
