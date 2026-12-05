"""Collect from an injected, offline source across independent staff sessions."""
import tempfile
import time
import unittest
from datetime import datetime
from pathlib import Path
from threading import Event
from unittest.mock import patch

from collection_api import BEIJING, due
from server import create_app
from storage import connect
from test_blind_review import reviewer_clients


def candidate(body, source="练习资料", url="https://example.invalid/paper"):
    return dict(body=body, title="模拟题", source_url=url, source_name=source, source_kind="模拟题")


class CollectionDesk(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)/"desk"
        self.app = create_app(self.folder, start_worker=False)
        self.staff = reviewer_clients(self.app)
        self.admin = self.staff["admin"]
        self.uploader = self.staff["uploader"]

    def result(self, client=None):
        client = client or self.uploader
        for _ in range(150):
            response = client.get("/api/collection")
            self.assertEqual(response.status_code, 200)
            if not response.json["running"]:
                return response.json
            time.sleep(.02)
        self.fail("collection did not finish")

    def test_permissions_offline_and_original_provenance(self):
        self.assertFalse(self.admin.get("/api/collection").json["enabled"])
        self.assertEqual(self.uploader.post("/api/collection/run").status_code, 409)
        for method, route in (("get","/api/collection"), ("post","/api/collection/run")):
            self.assertEqual(getattr(self.staff["reviewer"], method)(route).status_code, 200 if method == "get" else 409)
            self.assertEqual(getattr(self.app.test_client(), method)(route).status_code, 401)
        self.assertEqual(self.admin.post("/api/questions",json={"questions":[dict(
            title="老师先录", body="社区如何治理？", category="综合分析")]}).status_code, 200)
        pending = dict(agent="另一收题助手",external_id="a1",body="社区如何接待来访？",source="原题册")
        key=self.admin.get("/api/editorial/intake-key").json["token"]
        self.assertEqual(self.app.test_client().post("/api/editorial/intake",json=pending,
                         headers={"Authorization":"Bearer "+key}).status_code,200)
        inputs = [candidate("社区如何治理?"), candidate("社区如何接待来访？"), candidate("如何组织一次阅读活动？"),
                  candidate("如何组 织一次阅读活动？","另一来源","https://other.invalid/paper")]
        self.app.config["COLLECTION_DISCOVER"] = lambda: (inputs,dict(checked=4,errors=[]))
        self.assertEqual(self.uploader.post("/api/collection/run").status_code, 202)
        result = self.result()
        last = result["last_run"]
        self.assertEqual((last["status"],last["added"],last["duplicates"],last["checked"]),("done",1,3,4))
        self.assertEqual(len(result["recent_items"]),1)
        item = result["recent_items"][0]
        self.assertEqual((item["source_url"],item["source_kind"],item["accepted"]),
                         ("https://example.invalid/paper","模拟题",False))
        inbox = self.uploader.get("/api/editorial").json["inbox"]
        found = next(i for i in inbox if i["raw"].get("source_kind"))
        self.assertEqual(found["raw"]["source_url"],item["source_url"])
        self.assertEqual(found["status"],"pending")
        later={**pending,"body":"如何组织一次阅读 活动？","external_id":"a2","source":"另一份来源材料"}
        sender = self.app.test_client()
        auth = {"Authorization":"Bearer "+key}
        for _ in range(2):
            self.assertEqual(sender.post("/api/editorial/intake",json=later,headers=auth).json["id"],found["id"])
        self.assertEqual(sender.post("/api/editorial/intake",json={**later,"body":"不同的题干"},
                                     headers=auth).status_code,409)
        self.assertEqual(len(self.admin.get("/api/editorial").json["inbox"]),len(inbox))

        # A teacher enters the same paper under a new title before verifying the source.
        qid=self.uploader.post("/api/questions",json={"questions":[dict(
            title="读书会安排",body="如何组织一次阅读\n活动？",category="计划组织")]}).json["ids"][0]
        approved=self.uploader.post(f"/api/editorial/intake/{found['id']}/accept",
                                    json=dict(title="模型生成的另一个标题",category="计划组织"))
        self.assertEqual(approved.json["question_id"],qid)
        self.assertEqual(len(self.uploader.get("/api/state").json["questions"]),2)
        self.uploader.post("/api/collection/run")
        more = self.result()
        self.assertTrue(more["recent_items"][0]["accepted"])
        self.assertEqual((more["last_run"]["added"],more["last_run"]["duplicates"]),(0,4))
        restart=create_app(self.folder,start_worker=False)
        history=self.result(reviewer_clients(restart)["admin"])["history"]
        self.assertEqual(len(history),2)

    def test_shared_lock_recovery_partial_and_retry(self):
        entered, release = Event(), Event()
        self.addCleanup(release.set)
        def slow_source():
            entered.set()
            release.wait(4)
            return [candidate("第一份题干")], dict(checked=1,errors=["另一个题源没有响应"])
        self.app.config["COLLECTION_DISCOVER"]=slow_source
        peer=create_app(self.folder,start_worker=False)
        peer.config["COLLECTION_DISCOVER"]=lambda: ([],dict(checked=1,errors=[]))
        other=reviewer_clients(peer)["admin"]
        self.assertTrue(self.admin.post("/api/collection/run").json["started"])
        self.assertTrue(entered.wait(2))
        self.assertFalse(other.post("/api/collection/run").json["started"])
        release.set()
        result=self.result(other)["last_run"]
        self.assertEqual((result["status"],result["added"]),("partial",1))
        ctl=peer.extensions["collection"]
        self.assertFalse(ctl["begin"]("timer"))
        with connect(self.folder) as db:
            db.execute("UPDATE collection_runs SET finished=finished-3601")
        self.assertTrue(ctl["begin"]("timer"))
        self.assertEqual(self.result(other)["last_run"]["status"],"done")
        self.assertFalse(ctl["begin"]("timer"))
        with connect(self.folder) as db:
            db.execute("INSERT INTO collection_runs(trigger,status,started) VALUES('timer','running',1)")
        self.assertTrue(ctl["begin"]("timer"))
        result=self.result(other)
        self.assertEqual([r["status"] for r in result["history"][:2]],["done","interrupted"])

    def test_daily_before_and_after_china_six(self):
        def at(day,hour):
            return int(datetime(2026,11,day,hour,tzinfo=BEIJING).timestamp())
        recent=dict(status="done",started=at(25,7),finished=at(25,7))
        self.assertFalse(due(recent,at(26,5)))
        self.assertTrue(due(recent,at(26,6)))
        self.assertTrue(due(None,at(26,0)))
        just_finished=dict(status="done",started=at(26,1),finished=at(26,1))
        self.assertFalse(due(just_finished,at(26,2)))

    def test_server_mode_collects_on_start_without_opening_a_page(self):
        called = Event()

        def from_local_fixture():
            called.set()
            return [candidate("不用点按钮就收下这道题。")], {"checked": 1, "errors":[]}

        with patch("server.default_data_dir", return_value=self.folder), \
             patch("public_question_sources.discover_questions", side_effect=from_local_fixture):
            live = create_app(start_worker=True)
            try:
                self.assertTrue(called.wait(3))
                result = self.result(reviewer_clients(live)["admin"])
                self.assertEqual((result["last_run"]["status"],result["last_run"]["added"]),("done",1))
            finally:
                live.extensions["collection"]["stop"].set()
                live.extensions["collection"]["thread"].join(4)
                live.extensions["review_worker"].stop()

    def test_offline_switch_disables_even_manual_runs(self):
        with patch.dict("os.environ", REVIEW_COLLECTION_ENABLED="0"):
            offline=create_app(self.folder,start_worker=False)
            offline.config["COLLECTION_DISCOVER"]=lambda: self.fail("offline mode fetched a source")
            client=reviewer_clients(offline)["admin"]
            self.assertFalse(client.get("/api/collection").json["enabled"])
            self.assertEqual(client.post("/api/collection/run").status_code,409)
