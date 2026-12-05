"""Regression checks for sample-specific judgments, independent validation and durable work."""
import json
import tempfile
import threading
import time
import unittest
from pathlib import Path
from urllib.parse import urlsplit
from unittest.mock import patch

import editorial_preparation as prep
from server import create_app
from storage import connect
from test_blind_review import reviewer_clients
from test_review_integrity import recording


class Preparation(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)/"desk"
        self.app = create_app(self.folder, start_worker=False, transcriber=lambda path: "这里需要核对每位居民是否学会了。")
        self.clients = reviewer_clients(self.app)
        self.u, self.r, self.a = (self.clients[k] for k in ("uploader","reviewer","admin"))
        self.calls = []
        self.score = 64
        self.app.config["EDITORIAL_RUNNER"] = self.model
        self.qid = self.question("怎样教社区老人使用网上挂号？")
        self.route = f"/api/editorial/questions/{self.qid}"

    def ok(self, response):
        self.assertEqual(response.status_code, 200, response.get_json())
        return response.get_json()

    def question(self, body):
        return self.ok(self.u.post("/api/questions", json={"questions":[dict(body=body,category="计划组织")]}))["ids"][0]

    def model(self, purpose, content):
        data = json.loads(content)
        self.calls.append((purpose,data))
        if purpose=="draft-rubric":
            self.assertIn("服务对象",data["题型细则"])
            return "本题 V0：核对老人能否自己操作。"
        if purpose=="simulate":
            return json.dumps({"transcript":"我会找一个教室请大家自己多试一试。" if "模拟场次" not in data else
                               "我想先让一位居民选个医院，再看看他做到哪里需要帮忙，第"+data["模拟场次"]+"场。"})
        if purpose=="revise":
            self.assertTrue(data["专家意见"])
            return "让居民亲手操作，核对是否能完成，稿号"+str(len(self.calls))
        self.assertEqual(purpose,"assess")
        self.score += 1
        return json.dumps(dict(score=self.score,rationale="举了一个例子。",strengths=["找到了服务对象"],weaknesses=["需要更明确的反馈"],
                               actions=["请居民自己操作一次"],criteria=[dict(id=k,level=2,quote=data["学生作答"][:3],reason="有原文") for k in
                               ("content","structure","action","expression")],nextPracticeCriterionId="action"))

    def drain(self):
        for _ in range(8):
            if not prep.run_next_job(self.app):
                return
        self.fail("unbounded job retries")

    def initial(self):
        self.ok(self.u.post(self.route+"/prepare",json={}))
        self.ok(self.a.post(self.route+"/prepare",json={}))
        self.drain()
        doc = self.ok(self.u.get(self.route))
        self.assertEqual(doc["workflow"]["status"],"review")
        self.assertTrue(doc["workflow"]["needs_me"])
        return doc["revisions"][0],doc["revisions"][0]["trials"][0]

    def judge(self, client, tid, judgment, operation_id, text=None):
        data = dict(judgment=judgment,operation_id=operation_id)
        if text:
            data["text"] = text
        return self.ok(client.post(f"{self.route}/trials/{tid}/judge",json=data))

    def test_baseline_precedes_samples_and_survives_retry(self):
        def offline(*_):
            raise OSError("model unavailable")
        self.app.config["EDITORIAL_RUNNER"] = offline
        failed = self.u.post(self.route+"/start",json={"rubric":"人工写的条文"})
        self.assertEqual(failed.status_code,502)
        self.assertIsNone(self.ok(self.u.get(self.route))["baseline"])

        def without_sample(purpose, payload):
            if purpose == "simulate":
                raise OSError("sample unavailable")
            return self.model(purpose,payload)
        self.app.config["EDITORIAL_RUNNER"] = without_sample
        self.drain()
        doc = self.ok(self.u.get(self.route))
        self.assertEqual(doc["workflow"]["status"],"failed")
        self.assertEqual(doc["baseline"]["revision"],doc["revisions"][0]["id"])
        self.assertEqual(doc["baseline"]["rubric"],doc["revisions"][0]["rubric"])
        self.assertEqual(doc["revisions"][0]["author"],"DeepSeek")
        self.assertFalse(doc["simulation"])
        self.app.config["EDITORIAL_RUNNER"] = self.model
        self.ok(self.r.post(self.route+f"/jobs/{doc['workflow']['job_id']}/retry",json={}))
        self.drain()
        prepared = self.ok(self.r.get(self.route))
        self.assertEqual(prepared["baseline"],doc["baseline"])
        self.assertEqual(len(prepared["revisions"]),1)
        self.assertEqual(prepared["workflow"]["status"],"review")
        self.assertEqual(sum(p == "draft-rubric" for p,_ in self.calls),1)

    def test_restart_fills_missing_baselines_without_rewriting_an_old_trial(self):
        old_revision, old_trial = self.initial()
        other = self.question("请安排一次读书活动。")
        with connect(self.folder) as db:
            db.execute("DELETE FROM editorial_baselines WHERE question_id=?",(self.qid,))
            db.execute("UPDATE editorial_revisions SET rubric='人工旧稿',author='专家一' WHERE id=?",(old_revision["id"],))
            db.execute("DELETE FROM editorial_preparation_jobs WHERE question_id=?",(other,))
        restarted = create_app(self.folder,start_worker=False)
        restarted.config["EDITORIAL_RUNNER"] = self.model
        with restarted.app_context():
            while prep.run_next_job(restarted):
                pass
        client = reviewer_clients(restarted)["admin"]
        old = self.ok(client.get(self.route))
        self.assertIsNone(old["baseline"]["revision"])
        self.assertEqual(old["baseline"]["rubric"],"本题 V0：核对老人能否自己操作。")
        self.assertEqual(len(old["revisions"]),1)
        self.assertEqual((old["revisions"][0]["id"],old["revisions"][0]["rubric"]),(old_revision["id"],"人工旧稿"))
        self.assertEqual(old["revisions"][0]["trials"][0],old_trial)
        fresh = self.ok(client.get(f"/api/editorial/questions/{other}"))
        self.assertEqual(fresh["baseline"]["revision"],fresh["revisions"][0]["id"])
        prep.restore_initial_jobs(self.folder)
        self.assertFalse(prep.run_next_job(restarted))

    def test_paraphrased_evidence_is_checked_against_identical_source_before_saving(self):
        def paraphrases_once(purpose, content):
            response = self.model(purpose, content)
            if purpose != "assess":
                return response
            payload = json.loads(content)
            report = json.loads(response)
            if "待核对维度" in payload:
                self.assertEqual(payload["待核对维度"], ["action"])
                self.assertIn(payload["原话片段"]["1"], payload["学生作答"])
                report["criteria"][2]["quote"] = 1
            else:
                report["criteria"][2]["quote"] = "我准备安排居民模拟就诊。"
            return json.dumps(report)
        self.app.config["EDITORIAL_RUNNER"] = paraphrases_once
        _, trial = self.initial()
        first, second = [p for purpose, p in self.calls if purpose == "assess"]
        for field in ("学生作答", "题干", "本题细则", "转写完整"):
            self.assertEqual(first[field], second[field])
        quote = trial["after_output"]["criteria"][2]["quote"]
        self.assertEqual(quote, second["原话片段"]["1"])
        self.assertIn(quote, trial["transcript"])

    def test_two_unverifiable_assessments_never_become_a_trial(self):
        def still_invents(purpose, content):
            response = self.model(purpose, content)
            if purpose != "assess":
                return response
            report = json.loads(response)
            report["criteria"][0]["quote"] = 99999 if "待核对维度" in json.loads(content) else "我已做入户调查。"
            return json.dumps(report)
        self.app.config["EDITORIAL_RUNNER"] = still_invents
        self.ok(self.u.post(self.route + "/prepare", json={}))
        self.drain()
        self.assertEqual(sum(purpose == "assess" for purpose, _ in self.calls), 2)
        doc = self.ok(self.u.get(self.route))
        self.assertEqual(doc["workflow"]["status"], "failed")
        self.assertEqual(doc["revisions"][0]["trials"], [])

    def test_independent_ai_validation_and_exact_expert_confirmations(self):
        rev,original = self.initial()
        rid,tid = rev["id"],original["id"]
        self.assertFalse(original["audio_url"])
        self.assertEqual(self.u.post(self.route+"/validation",json={"revision":rid}).status_code,409)
        self.assertTrue(self.ok(self.r.get(self.route))["workflow"]["needs_me"])
        queued = self.judge(self.u,tid,"solid","ordinary")
        self.assertTrue(queued["job_id"])
        self.judge(self.u,tid,"solid","ordinary-again")
        self.assertFalse(self.ok(self.u.get(self.route))["workflow"]["needs_me"])
        with connect(self.folder,mode="ro") as db:
            self.assertEqual(db.execute("SELECT count(*) FROM editorial_preparation_jobs WHERE kind='validate'").fetchone()[0],1)
            self.assertFalse(db.execute("SELECT 1 FROM editorial_validation_votes").fetchone())
        self.assertEqual(self.ok(self.r.get(self.route))["workflow"]["status"],"validating")
        self.assertEqual(self.a.post(self.route+"/publish",json=dict(revision=rid,generate=True)).status_code,409)
        invite=self.ok(self.u.post(self.route+"/invite",json={"name":"戴老师"}))
        guest=self.app.test_client()
        guest.get(urlsplit(invite["url"]).path)
        self.drain()
        doc=self.ok(guest.get(self.route))
        final=doc["workflow"]["validation"]["trial_id"]
        self.assertNotEqual(final,tid)
        runs=doc["revisions"][0]["trials"]
        self.assertEqual(len({r["simulation_id"] for r in runs}),2)
        self.assertEqual(len({r["transcript"] for r in runs}),2)
        self.judge(guest,final,"solid","likes-final")
        self.assertEqual(self.a.post(self.route+"/publish",json=dict(revision=rid,generate=True)).status_code,409)
        self.assertEqual(self.u.post(self.route+"/validation/decision",json=dict(revision=rid,trial_id=tid,decision="approve")).status_code,409)
        for client in (self.u,guest):
            self.ok(client.post(self.route+"/validation/decision",json=dict(revision=rid,trial_id=final,decision="approve")))
            if client is self.u:
                self.assertFalse(self.ok(self.a.get("/api/app/catalog"))["questions"])
                with connect(self.folder, mode="ro") as db:
                    self.assertFalse(db.execute("SELECT 1 FROM editorial_preparation_jobs WHERE kind='publish'").fetchone())
        self.assertEqual(self.ok(self.a.get(self.route))["workflow"]["status"],"publishing")
        # A fully approved revision from an older release has no publication job yet.
        with connect(self.folder) as db:
            db.execute("DELETE FROM editorial_preparation_jobs WHERE kind='publish'")
        restarted = create_app(self.folder, start_worker=False)
        with patch("editorial_video.generate_reading_video", side_effect=lambda body,path,**kwargs:path.write_bytes(b"fixture-reading-video")) as render:
            self.assertTrue(prep.run_next_job(restarted))
            self.assertFalse(prep.run_next_job(restarted))
            render.assert_called_once()
            self.assertTrue(render.call_args.kwargs["wait_for_model"])
        release=self.ok(self.u.get("/api/app/catalog"))["questions"][0]
        self.assertEqual(release["version"], 1)
        self.assertTrue(self.ok(guest.post(self.route+"/validation/decision",json=dict(revision=rid,trial_id=final,decision="approve")))["published"])
        self.assertEqual(self.ok(self.a.post(self.route+"/publish",json=dict(revision=rid,generate=True))),release)
        self.assertEqual(self.ok(self.app.test_client().get("/api/app/catalog"))["questions"],[release])
        self.assertEqual(self.ok(self.a.get(self.route))["workflow"]["status"],"published")

    def test_publication_rechecks_all_votes_after_rendering_and_resumes_once(self):
        from editorial_video import ReadingVideoError
        rev, first = self.initial()
        self.judge(self.u, first["id"], "solid", "ordinary")
        self.drain()
        room = self.ok(self.u.get(self.route))
        approval = dict(revision=rev["id"], trial_id=room["workflow"]["trial_id"], decision="approve")
        endpoint = self.route+"/validation/decision"
        job = self.ok(self.u.post(endpoint,json=approval))["publish_job"]
        self.assertEqual(self.ok(self.u.post(endpoint,json=approval))["publish_job"], job)

        def add_reviewer_during_render(body, path, **kwargs):
            invite = self.ok(self.u.post(self.route+"/invite",json=dict(name="唐老师")))
            extra.get(urlsplit(invite["url"]).path)
            path.write_bytes(b"no longer approved")
        extra = self.app.test_client()
        with patch("editorial_video.generate_reading_video",side_effect=add_reviewer_during_render):
            self.drain()
        self.assertEqual(self.ok(extra.get(self.route))["workflow"]["status"],"confirm")
        self.assertFalse(self.ok(self.a.get("/api/app/catalog"))["questions"])
        with connect(self.folder,mode="ro") as db:
            self.assertFalse(db.execute("SELECT 1 FROM editorial_videos").fetchone())

        self.assertEqual(self.ok(extra.post(endpoint,json=approval))["publish_job"],job)
        with patch("editorial_video.generate_reading_video",side_effect=ReadingVideoError("暂时无法制作视频")):
            self.drain()
        failed = self.ok(self.a.get(self.route))["workflow"]
        self.assertEqual((failed["status"],failed["kind"],failed["job"]["error"]),("failed","publish","暂时无法制作视频"))
        self.assertFalse(self.ok(self.a.get("/api/app/catalog"))["questions"])
        self.ok(self.u.post(f"{self.route}/jobs/{job}/retry",json={}))
        with patch("editorial_video.generate_reading_video",side_effect=lambda body,path,**kwargs:path.write_bytes(b"complete")):
            self.drain()
        self.assertEqual(len(self.ok(self.a.get("/api/app/catalog"))["questions"]),1)

    def test_voice_adjustment_resumes_from_saved_draft_and_uses_original_score(self):
        rev,first=self.initial()
        path=f"{self.route}/trials/{first['id']}/judge"
        def send():
            return self.ok(self.u.post(path,data=dict(judgment="adjust",operation_id="memo",audio=(recording(4),"note.wav"))))
        note=send()
        self.assertTrue(note["job_id"])
        self.assertEqual(send()["id"],note["id"])
        def fail_assessment(purpose,content):
            if purpose=="assess":
                raise ValueError("temporarily offline")
            return self.model(purpose,content)
        self.app.config["EDITORIAL_RUNNER"]=fail_assessment
        self.drain()
        doc=self.ok(self.u.get(self.route))
        self.assertEqual(doc["workflow"]["status"],"failed")
        self.assertEqual(len(doc["revisions"]),2)
        self.assertEqual(doc["revisions"][1]["trials"][0]["opinions"][0]["text"],"这里需要核对每位居民是否学会了。")
        self.assertEqual(send()["id"],note["id"])
        restarted=create_app(self.folder,start_worker=False)
        restarted.config.update(EDITORIAL_RUNNER=self.model,EDITORIAL_MODEL_NAME="next-model")
        u=reviewer_clients(restarted)["uploader"]
        self.ok(u.post(f"{self.route}/jobs/{note['job_id']}/retry",json={}))
        with connect(self.folder) as db:
            db.execute("UPDATE editorial_preparation_jobs SET status='working' WHERE id=?",(note["job_id"],))
        self.assertTrue(prep.run_next_job(restarted))
        doc=self.ok(u.get(self.route))
        self.assertEqual(len(doc["revisions"]),2)
        pair=doc["revisions"][0]["trials"][0]
        self.assertEqual(pair["before_output"],first["after_output"])
        self.assertEqual((pair["before_model"],pair["model"]),("local","next-model"))
        self.assertNotEqual(pair["before_output"]["score"],pair["after_output"]["score"])
        self.assertEqual((pair["transcript"],pair["simulation_id"]),(first["transcript"],first["simulation_id"]))
        self.assertEqual([p for p,_ in self.calls].count("revise"),1)
        self.assertEqual(doc["revisions"][1]["trials"][0]["after_output"],first["after_output"])

    def test_fresh_real_answer_and_return_from_validation(self):
        rev,first=self.initial()
        rid=rev["id"]
        def real(n,transcript):
            aid=self.ok(self.u.post(f"/api/questions/{self.qid}/answers",data={"student":"考生"+str(n),"audio":(recording(n),"sample.wav")}))["id"]
            self.ok(self.u.patch(f"/api/answers/{aid}/transcript",json={"text":transcript}))
            return aid
        clone=real(2,first["transcript"].replace("。","！"))
        fresh=real(3,"我会先了解哪些老人有手机，再做一次现场演示。")
        self.judge(self.r,first["id"],"solid","ok")
        self.assertEqual(self.u.post(self.route+"/validation",json=dict(revision=rid,answer_id=clone)).status_code,409)
        self.ok(self.u.post(self.route+"/validation",json=dict(revision=rid,answer_id=fresh)))
        self.drain()
        doc=self.ok(self.r.get(self.route))
        final=doc["workflow"]["trial_id"]
        run=doc["revisions"][0]["trials"][0]
        self.assertEqual((run["id"],run["answer_id"],run["simulation_id"]),(final,fresh,None))
        self.ok(self.r.post(self.route+"/validation/decision",json=dict(revision=rid,trial_id=final,decision="approve")))
        self.judge(self.u,final,"adjust","return","请看居民能否独立做完。")
        self.assertEqual(self.a.post(self.route+"/publish",json=dict(revision=rid,generate=True)).status_code,409)
        self.drain()
        doc=self.ok(self.r.get(self.route))
        revised=doc["revisions"][0]
        self.assertEqual(revised["trials"][0]["answer_id"],fresh)
        self.assertEqual(revised["trials"][0]["before_output"],run["after_output"])
        self.assertIsNone(revised["validation"]["trial_id"])
        self.judge(self.r,revised["trials"][0]["id"],"solid","next-check")
        self.assertEqual(self.u.post(self.route+"/validation",json=dict(revision=revised["id"],answer_id=fresh)).status_code,409)

    def test_manual_fresh_human_choice_is_bound_to_the_same_solid_judgment(self):
        rev,first=self.initial()
        ids=[]
        for n in (1,2):
            aid=self.ok(self.u.post(f"/api/questions/{self.qid}/answers",data={"student":f"考生{n}","audio":(recording(n),"sample.wav")}))["id"]
            self.ok(self.u.patch(f"/api/answers/{aid}/transcript",json={"text":f"我会先了解第{n}组居民的实际情况，再想后续培训。"}))
            ids.append(aid)
        payload={"judgment":"solid","operation_id":"with-real","validation_sample":ids[0]}
        endpoint=f"{self.route}/trials/{first['id']}/judge"
        self.assertEqual(self.u.post(endpoint,json={**payload,"validation_sample":-999}).status_code,409)
        self.assertFalse(self.ok(self.u.get(self.route))["revisions"][0]["trials"][0]["opinions"])
        self.ok(self.u.post(endpoint,json=payload))
        self.ok(self.u.post(endpoint,json=payload))
        self.drain()
        doc=self.ok(self.u.get(self.route))
        final=doc["revisions"][0]["trials"][0]
        self.assertEqual((final["answer_id"],final["id"]),(ids[0],doc["workflow"]["validation"]["trial_id"]))
        self.assertEqual(doc["workflow"]["validation"]["votes"],[])
        self.assertEqual(self.a.post(self.route+"/publish",json=dict(revision=rev["id"],generate=True)).status_code,409)

    def test_validation_recovers_if_selected_human_loses_its_transcript(self):
        rev,first=self.initial()
        aid=self.ok(self.u.post(f"/api/questions/{self.qid}/answers",data={"student":"考生甲","audio":(recording(9),"a.wav")}))["id"]
        self.ok(self.u.patch(f"/api/answers/{aid}/transcript",json={"text":"我会先请老人说说最容易出错的是哪一步。"}))
        job=self.judge(self.r,first["id"],"solid","choose")["job_id"]
        with connect(self.folder) as db:
            db.execute("UPDATE answers SET transcript='' WHERE id=?",(aid,))
        self.drain()
        self.assertEqual(self.ok(self.r.get(self.route))["workflow"]["status"],"failed")
        retried=self.ok(self.u.post(self.route+"/validation",json={"revision":rev["id"],"retry_failed":True}))
        self.assertEqual(retried["job_id"],job)
        self.drain()
        doc=self.ok(self.u.get(self.route))
        self.assertEqual(doc["workflow"]["status"],"confirm")
        self.assertTrue(doc["revisions"][0]["trials"][0]["simulation_id"])

    def test_validation_never_reuses_an_independent_sample_consumed_by_another_trial(self):
        import editorial_simulation
        rev,first=self.initial()
        self.judge(self.r,first["id"],"solid","auto")
        v=rev["id"]
        reserved=editorial_simulation.ensure_sample(self.app,self.folder,self.qid,slot=f"validation-{v}")
        other=self.ok(self.u.post(self.route+"/test",json={"revision":v,"simulation_id":reserved["id"]}))["id"]
        self.drain()
        doc=self.ok(self.u.get(self.route))
        self.assertEqual(doc["workflow"]["status"],"confirm")
        self.assertNotEqual(doc["workflow"]["validation"]["trial_id"],other)
        self.assertNotEqual(doc["revisions"][0]["trials"][0]["transcript"],reserved["transcript"])

    def test_up_to_three_questions_progress_independently_and_no_duplicates(self):
        other=self.question("社区读书分享会怎样组织？")
        for qid in (self.qid,other):
            with connect(self.folder) as db:
                prep.enqueue_question(db,qid)
                prep.enqueue_question(db,qid)
        entered,release=threading.Event(),threading.Event()
        def hold_first(purpose,content):
            if purpose=="draft-rubric" and "网上挂号" in json.loads(content)["题干与材料"]:
                entered.set();release.wait(6)
            return self.model(purpose,content)
        self.app.config["EDITORIAL_RUNNER"]=hold_first
        worker=prep.start_preparation_worker(self.app)
        def stop():
            release.set();worker["stop"].set();worker["wake"].set()
            for thread in worker["threads"]:thread.join(timeout=4)
        self.addCleanup(stop)
        self.assertTrue(entered.wait(2))
        for _ in range(70):
            with connect(self.folder,mode="ro") as db:
                other_status=prep.queue_summary(db,other)["status"]
            if other_status=="review":break
            time.sleep(.04)
        self.assertEqual(other_status,"review")
        release.set()
        for _ in range(70):
            with connect(self.folder,mode="ro") as db:
                rows=list(db.execute("SELECT status FROM editorial_preparation_jobs"))
            if [r[0] for r in rows].count("done")==2:break
            time.sleep(.04)
        self.assertEqual([r[0] for r in rows],["done","done"])
        self.assertEqual([p for p,_ in self.calls].count("draft-rubric"),2)
