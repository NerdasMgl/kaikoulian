"""Regression cases for one judgment with several citations and reversible coaching edits."""
import copy
import unittest
from unittest.mock import patch

from notebook_evidence import passages
from notebook_model import applied_text, grade, read_coaching


class CoachingTest(unittest.TestCase):
    def setUp(self):
        self.a = {"segments": [
            {"start": 0, "end": 8, "text": "我会到场主持培训，我会在中午接待。"},
            {"start": 8, "end": 13, "text": "我会准时去上课。"},
        ]}
        self.a["wordTimes"] = [[s["start"] + i*.28 for i in range(len(s["text"]))] for s in self.a["segments"]]
        self.refs = passages(self.a)
        self.checks = [{"clause": 1, "verdict": "部分做到", "reason": "提到接待和上课，缺交接。"}]
        self.raw = {
            "strengths": [{"title": "职责", "text": "培训、接待、上课都有安排（原话1—3）。", "clauses": [1], "refs": [1, 2, 3]}],
            "gaps": [{"title": "交接", "text": "没说如何交接。", "context": True, "clauses": [1], "refs": [2, 3]}],
            "actions": [{"title": "补交接", "text": "保留课程安排，把谁接手说清。", "keep": [1], "fix": [1],
                         "edits": [{"ref": 2, "mode": "replace", "text": "我会在中午接待，提前和同事确认交接。"},
                                   {"ref": 3, "mode": "after", "text": "下课后我再确认进展。"}]}],
        }
        self.base = dict(score=76, rationale="已有估分", checks=self.checks)

    def test_multiple_real_citations_and_non_destructive_diff(self):
        saved = copy.deepcopy(self.a)
        good, gap, step = findings = read_coaching(self.raw, self.refs, self.checks)
        self.assertEqual(len(good["refs"]), 3)
        self.assertTrue(gap["context"])
        self.assertNotIn("原话1", good["text"])
        self.assertEqual([e["mode"] for e in step["edits"]], ["replace", "after"])
        for ref in good["refs"]:
            s = self.a["segments"][ref["line"]]
            self.assertEqual(s["text"][ref["left"]:ref["right"]], ref["quote"])
            self.assertEqual(ref["timing"], "phrase")
        self.assertGreater(good["refs"][1]["start"], good["refs"][0]["start"])
        self.assertEqual(applied_text(self.a, findings), ["我会到场主持培训，我会在中午接待，提前和同事确认交接。", "我会准时去上课。下课后我再确认进展。"])
        self.assertEqual(self.a, saved)

    def test_every_gap_has_an_action_and_a_phrase_can_only_be_edited_once(self):
        for key in ("missing-fix", "repeated-edit", "unmatched-citation"):
            with self.subTest(key=key), self.assertRaises(ValueError):
                broken = copy.deepcopy(self.raw)
                if key == "missing-fix":
                    broken["actions"][0]["fix"] = []
                elif key == "repeated-edit":
                    broken["actions"][0]["edits"][1]["ref"] = 2
                else:
                    broken["strengths"][0]["refs"] = [99]
                read_coaching(broken, self.refs, self.checks)

    def test_insufficient_evidence_does_not_require_an_invented_rewrite(self):
        checks = [{"clause": 1, "verdict": "依据不足", "reason": "只录下了开头。"}]
        self.assertEqual(read_coaching({"strengths": [], "gaps": [], "actions": []}, self.refs, checks), [])

    def test_reviewer_reads_assembled_answer_and_preserves_rubric_and_grade(self):
        import json
        audit = {"changes": [{"group": "actions", "index": 1, "set": {"text": "保留原安排，说明交接人。"}}]}
        baseline = "1. **职责** 是否安排交接？"
        prior = dict(**self.base, format=2, findings=read_coaching(self.raw, self.refs, self.checks))
        with patch("notebook_model.ask", return_value=("test", json.dumps(audit))) as ask:
            result = grade(None, {"category": "应急应变", "stem": "怎么安排？"}, self.a, baseline, prior=prior)
        self.assertEqual(result["score"], prior["score"])
        self.assertEqual(result["checks"], prior["checks"])
        self.assertEqual(result["findings"][-1]["text"], "保留原安排，说明交接人。")
        self.assertEqual(ask.call_args.args[-1]["套上所有改写后的完整回答"][1], "我会准时去上课。下课后我再确认进展。")
