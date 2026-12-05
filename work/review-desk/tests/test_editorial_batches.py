"""Batch transport, conservative classification and the end-of-batch preparation barrier."""
import json
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

from editorial_classification import review_reason
from editorial_schema import setup as legacy_editorial
from server import create_app, save_question
from storage import connect, initialize
from test_blind_review import reviewer_clients


class SearchBatches(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.folder=Path(self.tmp.name)
        self.app=create_app(self.folder,start_worker=False)
        self.staff=reviewer_clients(self.app)["reviewer"]
        self.agent=self.app.test_client()
        self.auth={"Authorization":"Bearer "+self.staff.get("/api/editorial/intake-key").json["token"]}
        self.app.config["EDITORIAL_RUNNER"]=lambda *args: json.dumps(
            {"category":"计划组织","title":"组织活动","confidence":1})
        self.base="/api/editorial/intake"

    def external(self,path="",data=None,code=200):
        reply=self.agent.post(self.base+path,json=data,headers=self.auth)
        self.assertEqual(reply.status_code,code,reply.get_data(as_text=True))
        return reply.json

    def staff_get(self,path):
        reply=self.staff.get("/api/editorial/search/"+path)
        self.assertEqual(reply.status_code,200,reply.json)
        return reply.json

    def begin(self,key="采集01",agent="外部任务",**extra):
        return self.external("/batches/start",dict(agent=agent,batch_key=key,**extra))

    def item(self,id,body,group=None,**options):
        fields=dict(agent="外部任务",external_id=id,body=body,source="模拟资料原文",source_url="https://example.invalid/articles/12",
                    source_kind="模拟题",**{k:v for k,v in options.items() if k not in ('code','agent')})
        if "agent" in options:fields["agent"]=options["agent"]
        if group:fields.update(batch_id=group["batch_id"],attempt=group["attempt"])
        return self.external(data=fields,code=options.get("code",200))

    def finish(self,group,status="done",**extra):
        payload=dict(agent="外部任务",batch_id=group["batch_id"],attempt=group["attempt"],status=status)
        code=extra.pop('code',200)
        return self.external("/batches/finish",{**payload,**extra},code)

    def organize(self,receipt):
        reply=self.staff.post(f"{self.base}/{receipt}/sort",json={})
        self.assertEqual(reply.status_code,200,reply.json)

    def test_admitted_and_doubtful_items_cross_the_barrier_together(self):
        v=self.agent.get("/api/editorial/classification-skill",headers=self.auth).json['version']
        group=self.begin()
        self.assertEqual(group,self.begin())
        raw="社区准备举办读书会。请问你会如何组织这场活动？"
        reliable=self.item("好",raw,group,category="计划组织",classification_version=v)
        self.assertFalse(reliable["duplicate"])
        self.assertEqual(reliable,self.item("好",raw,group,category="计划组织",classification_version=v))
        other=self.item("另一个来源",raw,group)
        self.assertTrue(other["duplicate"])
        doubtful=self.item("疑","某项工作安排引起讨论，作为负责人说说你的想法。",group)
        skipped=self.item("缺图","根据下面的漫画，谈谈你的看法。",group)
        for r in (reliable,doubtful,skipped):self.organize(r['id'])
        rid=group["batch_id"]
        log=self.staff_get("logs")["logs"][0]
        self.assertEqual(log["counts"],dict(received=4,duplicate=1,classified=1,review=2,sorting=0,skipped=0))
        qs=self.staff_get(f"items?batch={rid}&status=classified")["items"]
        self.assertEqual(len(qs),1)
        qid=qs[0]["question_id"]
        self.assertEqual(self.staff_get("items/"+str(qs[0]["id"]))["state"],"auto")
        filtered=self.staff_get(f"items?batch={rid}&date={log['day']}&agent=外部任务&status=classified&category=计划组织")
        self.assertEqual(filtered["items"],qs)
        self.assertFalse(self.staff_get("items?category=人际关系&batch_key=采集01")["items"])
        self.assertEqual(len(self.staff_get("items?category=计划组织&batch_key=采集01&status=duplicate")["items"]),1)
        room=f"/api/editorial/questions/{qid}"
        self.assertEqual(self.staff.get(room).json["workflow"]["status"],"waiting_batch")
        for op,payload in (("prepare",{}),("start",dict(topic="activity",rubric="待确认")),
                           ("draft-rubric",{}),("simulation",{})):
            r=self.staff.post(f"{room}/{op}",json=payload)
            self.assertEqual(r.status_code,409,(op,r.json))
        # Automatic labels are never recycled as human evidence.
        skill=self.staff_get("skills")["current"]
        self.assertEqual((skill["confirmed_count"],skill["verification"]["deepseek"]["total"]),(0,0))
        self.finish(group)
        cat=self.staff.post(f"{self.base}/{doubtful['id']}/accept",json=dict(title="负责人应对",category="人际关系"))
        self.assertEqual(cat.status_code,200,cat.json)
        with connect(self.folder,mode="ro") as db:
            self.assertFalse(db.execute("SELECT 1 FROM editorial_preparation_jobs").fetchone())
        # A failed enqueue must also roll back the final manual decision.
        with self.assertLogs(self.app.logger, level="ERROR"), patch(
                "editorial_preparation.enqueue_question",side_effect=RuntimeError("staging failure")):
            self.assertEqual(self.staff.post(f"{self.base}/{skipped['id']}/skip",json={}).status_code,500)
        with connect(self.folder,mode="ro") as db:
            self.assertFalse(db.execute("SELECT 1 FROM editorial_receipt_reviews WHERE receipt=?", (skipped["id"],)).fetchone())
        for _ in range(2):
            self.assertEqual(self.staff.post(f"{self.base}/{skipped['id']}/skip",json={"reason":"漫画没有原图"}).status_code,200)
            self.finish(group)
        with connect(self.folder,mode="ro") as db:
            work=[q[0] for q in db.execute("SELECT question_id FROM editorial_preparation_jobs ORDER BY question_id")]
        self.assertEqual(work,sorted([qid,cat.json["question_id"]]))
        self.assertIsNotNone(self.staff_get("logs")["logs"][0]["processed"])
        self.assertEqual(self.staff_get("skills")["current"]["confirmed_count"],1)
        self.assertEqual(self.item("好",raw,group,category="计划组织",classification_version=v),reliable)
        self.item("迟到","新到的题目",group,code=409)
        detail=self.staff_get("items/"+str(qs[0]["id"]))
        self.assertTrue(detail["prepared"])
        self.assertEqual((detail["model_version"],detail["review_version"]),(v,v))
        self.assertEqual(detail["preparation"]["status"],"preparing")
        self.staff.patch(f"/api/questions/{qid}/category",json=dict(category="综合分析"))
        corrected=self.staff_get("items/"+str(qs[0]["id"]))
        self.assertEqual(corrected["changes"][0]["category"],"综合分析")
        self.assertEqual(corrected["reviewed_category"],"计划组织")

    def test_failed_attempt_partial_retry_zero_and_unauthorized_history(self):
        group=self.begin()
        original=self.item("甲","先取得回执的题目",group)
        self.finish(group,'failed',error="第二区域未能连接")
        self.assertEqual(self.begin()["status"],"failed")
        reopened=self.begin(retry_of=1)
        self.assertEqual((reopened["batch_id"],reopened["attempt"]),(group["batch_id"],2))
        self.assertEqual(reopened,self.begin(retry_of=1))
        self.finish(group,code=409)
        self.item("乙","旧任务仍想加题",group,code=409)
        self.assertEqual(self.item("甲","先取得回执的题目",reopened)["id"],original["id"])
        self.finish(reopened)
        detail=self.staff_get("batches/"+str(reopened["batch_id"]))
        self.assertEqual([r["status"] for r in detail["attempts"]],["done","failed"])
        empty=self.begin("空批次")
        self.finish(empty)
        log=self.staff_get("logs")["logs"][0]
        self.assertIsNotNone(log["processed"])
        self.assertEqual(log["counts"]["received"],0)
        for path in ("logs","items","skills",f"batches/{empty['batch_id']}"):
            self.assertEqual(self.agent.get("/api/editorial/search/"+path,headers=self.auth).status_code,401)
        self.assertEqual(self.staff.post(self.base+"/batches/start",json=dict(agent="甲",batch_key="1")).status_code,401)

    def test_lost_response_concurrent_submissions_and_decisions(self):
        group=self.begin()
        payload=dict(agent="外部任务",external_id="q",source="试卷",body="这是一道共用题干。",batch_id=group["batch_id"],attempt=1)
        def submit(_):
            return self.app.test_client().post(self.base,headers=self.auth,json=payload)
        with ThreadPoolExecutor(max_workers=6) as pool:
            replies=list(pool.map(submit,range(10)))
        self.assertEqual({r.status_code for r in replies},{200})
        rid=replies[0].json["id"]
        self.assertEqual(len({r.json["id"] for r in replies}),1)
        self.assertEqual(self.staff_get("logs")["logs"][0]["counts"]["received"],1)
        self.finish(group)
        clients=reviewer_clients(self.app)
        with ThreadPoolExecutor(max_workers=2) as pool:
            accepted=pool.submit(clients["admin"].post,f"{self.base}/{rid}/accept",json=dict(title="试卷",category="综合分析"))
            skipped=pool.submit(clients["uploader"].post,f"{self.base}/{rid}/skip",json={})
            self.assertEqual(sorted([accepted.result().status_code,skipped.result().status_code]),[200,409])
        self.assertIsNotNone(self.staff_get("logs")["logs"][0]["processed"])

    def test_old_templates_dates_paging_and_skill_activation(self):
        skill=self.staff_get("skills")["current"]
        for i in range(29):self.item(str(i),f"某地公开资料中的新设问 {i}",None)
        first=self.staff_get("items?batch=unbatched")
        self.assertEqual((len(first["items"]),first["more"]),(25,True))
        second=self.staff_get("items?batch=unbatched&page=2")
        self.assertEqual((len(second["items"]),second["more"]),(4,False))
        self.assertEqual(len(self.staff_get("items?category=unclassified&batch=unbatched")["items"]),25)
        self.assertFalse(self.staff_get("items?category=计划组织&batch=unbatched")["items"])
        old=self.staff_get("logs")["logs"][0]
        self.assertEqual((old["kind"],old["started"],old["finished"],old["counts"]["received"]),("unbatched",None,None,29))
        self.assertEqual(self.staff_get(f"items?date={old['day']}&agent=外部任务&page=2")["items"],second["items"])
        self.assertFalse(self.staff_get('items?date=2000-01-01')["items"])
        # A confirmed question without a new teaching rule changes the live counts only.
        rid=first["items"][0]["receipt"]
        self.staff.post(f"{self.base}/{rid}/accept",json=dict(title="旧格式题",category="综合分析"))
        after=self.staff_get("skills")
        self.assertEqual((after["current"]["version"],after["current"]["confirmed_count"],len(after["versions"])),(skill["version"],1,1))
        self.assertFalse(review_reason(dict(body="根据材料，谈谈你对此的看法。",source_url="https://example.invalid/",
            source_kind="公开资料"),"综合分析",skill)[0])

    def test_real_legacy_receipts_and_runs_remain_unlinked_after_upgrade(self):
        folder=self.folder/"old"
        initialize(folder)
        with connect(folder) as db:
            legacy_editorial(db)
            raw=dict(agent="历史助手",external_id="旧题",source="旧试卷",body="旧原题")
            qid,_=save_question(db,"旧题","旧原题","admin","综合分析")
            db.execute("""INSERT INTO editorial_inbox(agent,external_id,source,raw,question_id,created_at)
                VALUES('历史助手','旧题','旧试卷',?,?,'2025-05-02 17:32:00')""",(json.dumps(raw,ensure_ascii=False,sort_keys=True),qid))
            alias={**raw,"agent":"另一旧来源","external_id":"转载"}
            db.execute("INSERT INTO editorial_receipt_aliases VALUES(?,?,?,1)",(alias["agent"],alias["external_id"],
                       json.dumps(alias,ensure_ascii=False,sort_keys=True)))
            db.execute("""CREATE TABLE collection_runs(id INTEGER PRIMARY KEY,trigger TEXT,status TEXT,started INTEGER,
                finished INTEGER,checked INTEGER,added INTEGER,duplicates INTEGER,error TEXT)""")
            db.execute("INSERT INTO collection_runs VALUES(4,'timer','done',1700000000,1700000010,10,3,4,'')")
        clients=reviewer_clients(create_app(folder,start_worker=False))
        client=clients["admin"]
        logs=client.get("/api/editorial/search/logs").json["logs"]
        self.assertEqual(len(logs),3)
        historic=next(l for l in logs if l["kind"]=="builtin")
        self.assertEqual((historic["tracked"],historic["counts"]["received"],historic["counts"]["review"]),(0,7,None))
        old=next(l for l in logs if l["agent"]=="历史助手")
        self.assertEqual((old["day"],old["started"],old["counts"]["duplicate"]),("2025-05-03",None,None))
        self.assertEqual(client.get(f"/api/editorial/search/items?batch={historic['id']}").json["items"],[])
        undated=client.get("/api/editorial/search/items?undated=1&agent=另一旧来源").json["items"]
        self.assertEqual((len(undated),undated[0]["received"],undated[0]["state"]),(1,None,"duplicate"))
        with connect(folder,mode="ro") as db:
            # This categorized question was already in the question bank. Only its own
            # preparation is restored. No batch membership or review decision is inferred.
            jobs=list(db.execute("SELECT question_id,kind FROM editorial_preparation_jobs"))
            self.assertEqual([tuple(row) for row in jobs],[(qid,"prepare")])
            self.assertIsNone(db.execute("SELECT 1 FROM editorial_receipt_reviews").fetchone())

    def test_packaged_skill_matches_its_sources(self):
        base=Path(__file__).resolve().parents[1]
        with ZipFile(base/"static/studio-question-intake.zip") as package:
            for name in package.namelist():
                self.assertEqual(package.read(name),(base.parent/name).read_bytes())
            spec=json.loads(package.read("kaikoulian-question-intake/references/intake.openapi.json"))
            self.assertIn(self.base+"/batches/start",spec["paths"])
            self.assertIn(self.base+"/batches/finish",spec["paths"])
