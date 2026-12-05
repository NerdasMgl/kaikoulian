import json
from pathlib import Path
import tempfile
import unittest

from server import create_app
from test_blind_review import reviewer_clients


class SharedClassificationSkill(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.app = create_app(Path(temp.name), start_worker=False)
        self.staff = reviewer_clients(self.app)
        self.sender = self.app.test_client()
        self.path = "/api/editorial/classification-skill"
        key = self.staff["reviewer"].get("/api/editorial/intake-key").json["token"]
        self.auth = {"Authorization": "Bearer " + key}

    def test_verified_labels_induce_rules_and_evaluate_pre_review_guesses(self):
        initial = self.sender.get(self.path, headers=self.auth).json
        self.assertEqual(initial["confirmed_count"], 0)
        self.assertEqual(self.sender.get(self.path).status_code, 401)
        self.assertEqual(self.sender.get(self.path, headers={"Authorization":"Bearer invalid"}).status_code, 401)
        member = self.staff["reviewer"]
        calls = []
        def model(_, payload):
            calls.append(json.loads(payload))
            return json.dumps({"title":"一项任务", "category":"综合分析"})
        self.app.config["EDITORIAL_RUNNER"] = model
        item = dict(agent="甲", source="内部教研资料", body="未公开的私有原文甲：如何组织一次活动？", external_id="q1",
                    category="计划组织", classification_version=initial["version"])
        rid = self.sender.post("/api/editorial/intake", headers=self.auth, json=item).json["id"]
        self.assertEqual(self.sender.get(self.path, headers=self.auth).json["version"], initial["version"])
        self.assertEqual(member.post(f"/api/editorial/intake/{rid}/sort").status_code, 200)
        self.assertEqual(calls[0]["分类说明"], initial["markdown"])
        self.assertEqual(calls[0]["分类版本"], initial["version"])
        self.assertEqual(self.sender.get(self.path, headers=self.auth).json["confirmed_count"], 0)
        for index in (1, 2):
            if index == 2:
                item = dict(item, external_id="q2", body="未公开的私有原文乙：该如何组织读书交流活动？")
                rid = self.sender.post("/api/editorial/intake", headers=self.auth, json=item).json["id"]
            self.assertEqual(member.post(f"/api/editorial/intake/{rid}/accept",
                json={"title":"老师核对的题", "category":"计划组织"}).status_code, 200)
        learned = member.get(self.path).json
        self.assertNotEqual(initial["version"], learned["version"])
        self.assertEqual(learned["confirmed_count"], 2)
        self.assertEqual(learned["counts"]["计划组织"], 2)
        self.assertIn("组织实施", learned["markdown"])
        self.assertIn("2/2", learned["markdown"])
        self.assertNotIn("未公开", json.dumps(learned, ensure_ascii=False))
        self.assertEqual(learned["verification"]["agent"]["correct"], 2)
        self.assertEqual(learned["verification"]["deepseek"]["total"], 1)
        self.assertEqual(learned["verification"]["deepseek"]["correct"], 0)
        self.assertEqual(self.sender.get(self.path+'?version='+initial['version'], headers=self.auth).json["markdown"],
                         initial["markdown"])
        self.assertEqual(self.sender.post("/api/editorial/intake", headers=self.auth, json=item).json["id"], rid)
        bad = dict(item, external_id="q3", classification_version="made-up")
        self.assertEqual(self.sender.post("/api/editorial/intake", headers=self.auth, json=bad).status_code, 400)
        self.assertEqual(member.get("/api/collection").json["classification"]["version"], learned["version"])
        self.assertEqual(self.sender.get("/api/collection", headers=self.auth).status_code, 401)

    def test_discovers_new_question_wording_only_when_repeated_and_keeps_names_private(self):
        member = self.staff["admin"]
        for title in ("演练", "会议"):
            member.post("/api/questions", json={"questions":[dict(title=title, category="特殊题型",
                body=f"{title}已经结束。如果交给你，你准备怎样复盘？请向王小梅解释。")]})
        self.assertNotIn("怎样复盘", member.get(self.path).json["markdown"])
        member.post("/api/questions", json={"questions":[dict(title="检查", category="特殊题型",
            body="检查已经结束。如果交给你，你准备怎样复盘？请向王小梅解释。")]})
        skill = member.get(self.path).json
        self.assertEqual(skill["phrases"]["特殊题型"], [{"text":"怎样复盘","matched":3,"observed":3}])
        self.assertNotIn("王小梅", skill["markdown"])
        for title in ("宣传", "调研"):
            member.post("/api/questions", json={"questions":[dict(title=title, category="计划组织",
                body=f"{title}已经结束。如果交给你，你准备怎样复盘？")]})
        self.assertFalse(member.get(self.path).json["phrases"]["特殊题型"])

    def test_do_not_count_late_predictions_on_already_admitted_stems(self):
        member = self.staff["admin"]
        initial = self.sender.get(self.path, headers=self.auth).json
        self.app.config["EDITORIAL_RUNNER"] = lambda *_: json.dumps({"title":"这道题","category":"计划组织"})
        item = dict(agent="研究员", source="内部来源", body="如果要办一场文艺活动，你准备如何安排？", external_id="new",
                    category="计划组织", classification_version=initial["version"])
        route = "/api/editorial/intake"
        rid = self.sender.post(route, headers=self.auth, json=item).json["id"]
        member.post("/api/questions", json={"questions":[dict(title="内部纸质题",body=item["body"],category="计划组织")]})
        self.assertEqual(member.post(f"{route}/{rid}/sort").status_code, 200)
        member.post(f"{route}/{rid}/accept", json=dict(title="内部纸质题",category="计划组织"))
        skill = member.get(self.path).json
        self.assertEqual(skill["verification"]["agent"]["total"], 1)
        self.assertEqual(skill["verification"]["deepseek"]["total"], 0)
        self.assertNotIn("内部纸质题", str(self.sender.get(self.path,headers=self.auth).json))
        self.assertEqual(member.get("/api/collection").json["classification"]["examples"]["计划组织"][0]["title"],"内部纸质题")

    def test_duplicate_questions_do_not_multiply_learning_votes_and_edits_apply(self):
        member = self.staff["admin"]
        body = "今天的工作该如何安排？"
        ids = member.post("/api/questions", json={"questions":[
            {"title":"甲", "category":"计划组织", "body":body},
            {"title":"乙", "category":"计划组织", "body":body}]}).json["ids"]
        self.assertEqual(member.get(self.path).json["confirmed_count"], 1)
        member.patch(f"/api/questions/{ids[1]}/category", json={"category":"特殊题型"})
        self.assertEqual(member.get(self.path).json["confirmed_count"], 0)
        member.patch(f"/api/questions/{ids[0]}/category", json={"category":"特殊题型"})
        self.assertEqual(member.get(self.path).json["counts"]["特殊题型"], 1)
