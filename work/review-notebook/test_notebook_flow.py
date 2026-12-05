"""Keep both review panels on a single immutable version chain."""
import tempfile
import unittest
import json
from pathlib import Path
from unittest.mock import patch

from werkzeug.exceptions import BadGateway, Conflict

from notebook_data import digest
from notebook_flow import NotebookFlow
from notebook_model import COACHING_FORMAT

BASE = "1. **责任** 核对责任人。\n\n2. **交接** 核对时间。"
EDIT = "1. **责任** 核对责任人。\n\n2. **交接** 核对接手人和交接时间。"
TOKEN = "45b453c1-681f-4ed0-a4d3-023f86c926a9"


class NotebookFlowTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.q = dict(id="one", reviewKey="root", category="计划组织", stem="如何安排？",
                      baseline=dict(model="test", rubric=BASE, hash=digest(BASE)),
                      answers=[dict(candidate=c, hash=c, segments=[dict(text=c, start=0, end=1)]) for c in ("A", "B")])
        self.data = patch("notebook_flow.load_questions", return_value=[self.q])
        self.data.start()
        self.addCleanup(self.data.stop)
        self.path = Path(self.temp.name) / "review.sqlite"
        self.flow = NotebookFlow(self.path)
        grader = patch("notebook_flow.grade", side_effect=lambda app, q, a, rubric, **kwargs:
                       dict(model="test", format=COACHING_FORMAT, score=kwargs.get("prior", {}).get("score", 71),
                            rationale="理由", findings=[], checks=[]))
        self.grade = grader.start()
        self.addCleanup(grader.stop)
        self.body = dict(question="one", candidate="A", baselineHash=digest(BASE), answerHash="A")
        self.note = dict(op="change", version=0, token=TOKEN, text="要说清交接人", scope=2)

    def call(self, **action):
        return self.flow.dispatch({**self.body, **action})

    def test_enrich_saved_report_once_without_changing_original_score_or_version(self):
        old = json.dumps(dict(model="old", score=76, rationale="原估分", findings=[], checks=[]))
        with self.flow.db() as db:
            db.execute("INSERT INTO reports VALUES(?,?,?,?,?)", ("root", 0, "A", digest(BASE), old))
        first = self.call(op="view")
        self.assertEqual(first, self.call(op="view"))
        self.grade.assert_called_once()
        self.assertEqual(self.grade.call_args.kwargs["prior"]["score"], 76)
        self.assertEqual(first["reports"][0]["score"], 76)
        self.assertEqual(first["selected"], 0)
        with self.flow.db() as db:
            self.assertEqual(db.execute("SELECT report FROM reports").fetchone()[0], old)

    def test_single_v0_then_real_revision_and_same_answer(self):
        original = self.call(op="view")
        self.assertEqual([v["rubric"] for v in original["versions"]], [BASE])
        self.assertEqual(original["reports"][0]["rubricHash"], digest(BASE))
        with patch("notebook_flow.revise", return_value=("test", EDIT, [[2]])) as edit:
            result = self.call(**self.note)
            retried = self.call(**self.note)
            self.assertEqual(result, retried)
            edit.assert_called_once()
            self.assertEqual(edit.call_args.args[2], BASE)
            self.assertEqual(edit.call_args.args[3][0]["作答"], ["A"])
        self.assertEqual([r["rubricHash"] for r in result["reports"]], [digest(BASE), digest(EDIT)])
        self.assertEqual([r["answerHash"] for r in result["reports"]], ["A", "A"])
        self.assertEqual([x.args[-1] for x in self.grade.call_args_list], [BASE, EDIT])
        self.assertEqual(result["versions"][1]["changes"][0]["scope"], 2)
        for r in self.call(op="view", candidate="B", answerHash="B")["reports"]:
            self.assertEqual(r["answerHash"], "B")
        self.flow = NotebookFlow(self.path)
        self.assertEqual(self.call(op="view", version=0)["reports"], original["reports"])
        with self.assertRaises(Conflict):
            self.call(**{**self.note, "token": "ca86d3c8-5413-4abb-8671-fd1bf0ad87e9"})

    def test_failed_edit_then_failed_regrade_recovers_same_version(self):
        self.call(op="view")
        with patch("notebook_flow.revise", side_effect=BadGateway("retry")):
            with self.assertRaises(BadGateway):
                self.call(**self.note)
        self.assertEqual(len(self.flow.versions(self.q)), 1)
        self.assertEqual(self.flow.submitted(self.q, 0)[0]["note"], self.note["text"])
        with patch("notebook_flow.revise", return_value=("test", EDIT, [[2]])) as edit:
            good = self.grade.side_effect
            self.grade.side_effect = BadGateway("retry")
            with self.assertRaises(BadGateway):
                self.call(**self.note)
            self.grade.side_effect = good
            view = self.call(**self.note)
            self.assertEqual(len(view["versions"]), 2)
            self.assertEqual(view["reports"][-1]["rubricHash"], digest(EDIT))
            edit.assert_called_once()

    def test_approval_requires_evaluated_answer_and_live_version(self):
        with self.assertRaises(Conflict):
            self.call(op="approve", version=0)
        with self.assertRaises(Conflict):
            self.call(op="view", baselineHash=digest("unrelated"))
        self.call(op="view")
        self.call(op="approve", version=0)
        self.assertEqual(self.flow.catalog()["one"]["approved"], ["A"])
        with patch("notebook_flow.revise", return_value=("test", EDIT, [[2]])):
            self.call(**self.note)
        self.assertEqual(self.flow.catalog()["one"]["approved"], [])
        with self.assertRaises(Conflict):
            self.call(op="approve", version=0)


if __name__ == "__main__":
    unittest.main()
