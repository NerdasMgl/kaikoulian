"""A collection agent, named experts and the admin take one question to the App."""
import io
import json
import tempfile
import time
from threading import Event
import subprocess

import imageio_ffmpeg
import unittest
from pathlib import Path
from urllib.parse import urlsplit
from zipfile import ZipFile

from backup import create_backup
from server import create_app
from test_blind_review import reviewer_clients
from test_review_integrity import recording


class EditorialWorkflow(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)/"desk"
        self.app = create_app(self.folder,start_worker=False, transcriber=lambda _: "请看是否主动核对需求。")
        self.staff = reviewer_clients(self.app)
        self.admin,self.first,self.second = (self.staff[k] for k in ("admin","uploader","reviewer"))
        self.agent = self.app.test_client()
        self.calls=[]
        self.app.config["EDITORIAL_RUNNER"]=self.model

    def model(self,purpose,payload):
        row=json.loads(payload)
        self.calls.append((purpose,row))
        if purpose=="draft-rubric":
            return "本题观察要点：" + row["题干与材料"][:30]
        if purpose=="sort":
            return json.dumps({"category":"计划组织","title":"阅读分享会"})
        if purpose=="revise":
            if row["专家意见"]:
                self.assertEqual(row["专家意见"][0]["意见"],"请看是否主动核对需求。")
            if row["选取的考生反馈"]:
                return "补充界定核对方式，认可学生提及的不同实施方法。"
            return "观察是否主动核对社区需求，并且提出对应的实施方法。"
        ids=("content","structure","action","expression")
        return json.dumps(dict(score=76,rationale="有直接的做法", strengths=["明确对象"],weaknesses=["可提供复核方式"],
              actions=["举例说明复核步骤"],criteria=[dict(id=k,level=2,quote=row["学生作答"][:4],reason="直接引用") for k in ids],nextPracticeCriterionId="action"))

    def ok(self,response):
        self.assertEqual(response.status_code,200,response.json)
        return response.json

    def build_question(self, edit=None):
        data=dict(agent="收题设备",external_id="模拟一",body="社区如何办好一次阅读分享会？",source="公开样题")
        token=self.ok(self.admin.get("/api/editorial/intake-key"))["token"]
        auth=dict(Authorization="Bearer "+token)
        self.assertEqual(self.agent.post("/api/editorial/intake",json=data).status_code,401)
        receipt=self.ok(self.agent.post("/api/editorial/intake",json=data,headers=auth))["id"]
        self.assertEqual(self.ok(self.agent.post("/api/editorial/intake",json=data,headers=auth))["id"],receipt)
        self.assertEqual(self.agent.post("/api/editorial/intake",json=dict(data,body="其他题"),headers=auth).status_code,409)
        stored=self.ok(self.first.get("/api/editorial"))["inbox"][0]
        self.assertEqual(stored["raw"],data)
        endpoint=f"/api/editorial/intake/{receipt}"
        values=self.ok(self.first.post(endpoint+"/sort",json={}))
        qid=self.ok(self.first.post(endpoint+"/accept",json=values))["question_id"]
        route=f"/api/editorial/questions/{qid}"
        v1=self.ok(self.first.post(route+"/start",json=dict(rubric=edit or "",topic="activity")))["revision"]
        return qid,route,v1

    def answer(self,qid,n):
        aid=self.ok(self.first.post(f"/api/questions/{qid}/answers",data={"student":"甲","audio":(recording(n),"作答.wav")}))["id"]
        self.ok(self.first.patch(f"/api/answers/{aid}/transcript",json={"text":f"我会先问{n}个小区代表，然后逐项核对。"}))
        return aid

    def test_committed_intake_automatically_organizes_after_restart_and_preserves_failed_receipts(self):
        from editorial_intake import start_intake_sorter
        entered,release=Event(),Event()
        calls=[]
        def sorter(purpose,payload):
            calls.append(purpose)
            entered.set()
            release.wait(6)
            if len(calls)==2:
                raise ValueError("Provider offline")
            return json.dumps(dict(category="特殊题型",title="看图作答"))
        token=self.ok(self.admin.get("/api/editorial/intake-key"))["token"]
        auth=dict(Authorization="Bearer "+token)
        item=dict(agent="试收题",external_id="a",body="请根据这幅图发表看法。",source="测试")
        receipt=self.ok(self.agent.post("/api/editorial/intake",json=item,headers=auth))["id"]
        restarted=create_app(self.folder,start_worker=False)
        restarted.config["EDITORIAL_RUNNER"]=sorter
        job=start_intake_sorter(restarted)
        def stop():
            release.set();job["stop"].set();job["wake"].set();job["thread"].join(timeout=5)
        self.addCleanup(stop)
        self.assertTrue(entered.wait(3))
        self.assertEqual(self.ok(self.agent.post("/api/editorial/intake",json=item,headers=auth))["id"],receipt)
        self.assertEqual(self.ok(self.first.get("/api/editorial"))["inbox"][0]["raw"]["body"],item["body"])
        release.set()
        def wait_for(rid,status):
            for _ in range(100):
                rows=self.ok(self.first.get("/api/editorial"))["inbox"]
                row=next((r for r in rows if r["id"]==rid),{})
                if row.get("status")==status: return row
                time.sleep(.03)
            self.fail("sorting never reached "+status)
        suggested=wait_for(receipt,"done")
        self.assertEqual((suggested["suggested_category"],suggested["suggested_title"]),("特殊题型","看图作答"))
        another=restarted.test_client()
        other=self.ok(another.post("/api/editorial/intake",json={**item,"external_id":"b","body":"请描述另一幅图的寓意。"},headers=auth))["id"]
        wait_for(other,"failed")
        self.assertEqual(self.ok(self.first.get("/api/editorial"))["inbox"][0]["raw"]["body"],"请描述另一幅图的寓意。")
        self.ok(reviewer_clients(restarted)["uploader"].post(f"/api/editorial/intake/{other}/sort",json={}))
        wait_for(other,"done")
        self.assertEqual(calls,["sort","sort","sort"])

    def test_common_guidance_and_question_drafts(self):
        guidance = self.ok(self.second.get("/api/editorial/guidance"))
        self.assertEqual(len(guidance["categories"]),5)
        self.assertIn("听者能跟上吗",guidance["body"])
        self.assertEqual(self.agent.get("/api/editorial/guidance").status_code,401)
        edit="观察能否说清活动实施办法。"
        qid,route,v1=self.build_question(edit=edit)
        preview=self.ok(self.second.post(route+"/draft-rubric",json={}))
        self.assertEqual(self.calls[-1][1]["通用细则"],guidance["body"])
        detail=self.ok(self.first.get(route))
        self.assertEqual(len(detail["revisions"]),2)
        base=detail["baseline"]
        self.assertEqual((base["revision"],base["rubric"]),(detail["revisions"][1]["id"],preview["rubric"]))
        self.assertEqual((detail["revisions"][0]["previous_id"],detail["revisions"][0]["rubric"]),(base["revision"],edit))
        v2=self.ok(self.second.post(route+"/draft-rubric",json={"revision":v1,"apply":True}))["revision"]
        self.assertNotEqual(v1,v2)
        self.assertEqual(self.first.post(route+"/draft-rubric",json={"revision":v1,"apply":True}).status_code,409)
        versions=self.ok(self.admin.get(route))["revisions"]
        self.assertEqual(versions[0]["rubric"],preview["rubric"])
        self.assertNotEqual(versions[1]["rubric"],preview["rubric"])
        created=self.ok(self.second.post("/api/questions",json={"questions":[{"body":"突降暴雨你会怎么做？","category":"应急应变"}]}))["ids"][0]
        another=f"/api/editorial/questions/{created}"
        self.ok(self.second.post(another+"/start",json={"topic":"onsite"}))
        self.assertEqual(self.ok(self.first.get(another))["revisions"][0]["rubric"],"本题观察要点：突降暴雨你会怎么做？")

    def test_workflow_publication_and_proof(self):
        qid,route,v1=self.build_question()
        self.assertEqual(self.ok(self.agent.get("/api/app/catalog")),{"questions":[]})
        first=self.answer(qid,1)
        trial=self.ok(self.first.post(route+"/test",json=dict(revision=v1,answer_id=first)))["id"]
        invite=self.ok(self.admin.post(route+"/invite",json={"name":"王老师"}))
        guest=self.app.test_client()
        with guest.get(urlsplit(invite["url"]).path,follow_redirects=True) as response:
            self.assertEqual(response.status_code,200)
        self.assertEqual(guest.get("/api/editorial").status_code,401)
        self.assertEqual(guest.get(f"/api/editorial/questions/{qid+8}").status_code,401)
        self.assertEqual(guest.post(route+"/publish",json={"revision":v1,"generate":True}).status_code,401)
        transcript=self.ok(guest.post(route+"/transcribe",data={"audio":(recording(3),"意见.wav")}))["text"]
        note=self.ok(guest.post(f"{route}/trials/{trial}/opinions",data={"text":transcript,"operation_id":"1","audio":(recording(3),"意见.wav")}))
        self.assertTrue(note["id"])
        preview=self.ok(guest.get(route))
        voice=preview["revisions"][0]["trials"][0]["opinions"][0]["audio_url"]
        with guest.get(voice) as response:
            self.assertEqual(response.data,recording(3).getvalue())
        v2=self.ok(self.second.post(route+"/revise",json=dict(revision=v1)))["revision"]
        pair=self.ok(self.first.post(route+"/test",json=dict(revision=v2,answer_id=first)))["id"]
        assessments=[row for purpose,row in self.calls if purpose=="assess"]
        self.assertEqual(assessments[-1]["学生作答"],assessments[-2]["学生作答"])
        self.assertNotEqual(assessments[-1]["本题细则"],assessments[-2]["本题细则"])
        self.assertEqual(self.ok(self.second.post(route+"/test",json=dict(revision=v2,answer_id=first)))["id"],pair)
        self.ok(guest.post(route+"/decision",json=dict(revision=v2,decision="approve")))
        self.assertEqual(self.admin.post(route+"/publish",json=dict(revision=v2,generate=True)).status_code,409)
        fresh=self.answer(qid,2)
        self.ok(self.admin.post(route+"/test",json=dict(revision=v2,answer_id=fresh)))
        self.assertEqual(self.admin.post(route+"/publish",json=dict(revision=v2,generate=True)).status_code,409)
        self.ok(guest.post(route+"/decision",json=dict(revision=v2,decision="approve")))
        self.ok(self.second.post(route+"/decision",json=dict(revision=v2,decision="revise")))
        self.assertEqual(self.admin.post(route+"/publish",json=dict(revision=v2,generate=True)).status_code,409)
        self.ok(self.second.post(route+"/decision",json=dict(revision=v2,decision="approve")))
        self.assertEqual(self.admin.post(route+"/publish",data=dict(revision=str(v2),video=(io.BytesIO(b"fake"),"fake.mp4"))).status_code,400)
        video = self.folder.parent / "spoken-sample.mp4"
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-v", "error",
                        "-f", "lavfi", "-i", "color=s=128x96:r=8", "-f", "lavfi", "-i", "sine=frequency=440",
                        "-t", "0.5", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", str(video)], check=True)
        with video.open("rb") as file:
            release=self.ok(self.admin.post(route+"/publish",data=dict(revision=str(v2),video=(file,"reading.mp4"))))
        self.assertEqual(self.ok(self.agent.get("/api/app/catalog"))["questions"],[release])
        self.assertNotIn("rubric",release)
        self.assertEqual(release["source"],"公开样题")
        self.assertEqual(self.ok(self.admin.post(route+"/publish",json=dict(revision=v2,generate=True))),release)
        response=self.agent.get(release["video_url"],headers={"Range":"bytes=0-15"})
        self.assertEqual(response.status_code,206)
        self.assertEqual(response.data,video.read_bytes()[:16])
        self.assertEqual(self.ok(self.agent.get(f"/api/app/catalog/{release['id']}/1")),release)
        # A learner's comment still leads to a new draft after publication. An explicitly
        # selected comment carries the original report and never mutates the public V1.
        from storage import connect
        with connect(self.folder) as db:
            snapshot=json.dumps(dict(transcript="先挑选适合的读物",rubric="旧细则",review={"score":72}))
            fid=db.execute("""INSERT INTO candidate_feedback(owner_id,submission_id,kind,text,question_id,snapshot)
                           VALUES('device','operation','review','我提到了怎么核对，请看原话。',?,?)""",(qid,snapshot)).lastrowid
        v3=self.ok(guest.post(route+"/revise",json=dict(revision=v2,feedback_ids=[fid])))["revision"]
        self.assertGreater(v3,v2)
        self.assertEqual(self.ok(self.agent.get("/api/app/catalog"))["questions"],[release])
        self.ok(self.second.post(route+"/test",json=dict(revision=v3,answer_id=fresh)))
        archive=self.folder.parent/"archive.zip"
        create_backup(self.folder,archive)
        restored=self.folder.parent/"restored"
        with ZipFile(archive) as f: f.extractall(restored)
        restarted=create_app(restored,start_worker=False)
        self.assertEqual(self.ok(restarted.test_client().get("/api/app/catalog"))["questions"],[release])
        self.assertEqual(self.ok(reviewer_clients(restarted)["reviewer"].get(route))["revisions"][0]["trials"][0]["before_output"]["score"],76)

if __name__=="__main__": unittest.main()
