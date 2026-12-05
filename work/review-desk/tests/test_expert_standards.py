"""Keep the three supplied standards distinct when sending observations to the model."""
from pathlib import Path
import unittest

from werkzeug.exceptions import Conflict

from rubric_model import rubric_for_question


BODY = (Path(__file__).resolve().parents[1] / "initial-rubric.txt").read_text(encoding="utf-8")


class ExpertStandards(unittest.TestCase):
    def test_three_standards_and_analysis_scope(self):
        self.assertEqual([line for line in BODY.splitlines() if line.startswith("## ")], [
            "## 社会现象", "## 观点态度", "## 人际关系与应急应变",
        ])
        analysis = rubric_for_question(BODY, "综合分析", 2)
        self.assertIn("政治立场", analysis)
        self.assertIn("是否符合主流价值观", analysis)
        self.assertNotIn("人称转换", analysis)
        social = rubric_for_question(BODY, "社会现象", 2)
        self.assertNotIn("例子是否回扣观点", social)
        self.assertEqual(sum(line.startswith("| ") for line in social.splitlines()) - 2, 9)
        opinion = rubric_for_question(BODY, "观点态度", 2)
        self.assertNotIn("政治立场", opinion)
        self.assertEqual(sum(line.startswith("| ") for line in opinion.splitlines()) - 2, 7)

    def test_shared_observations_plus_only_the_applicable_specialist_row(self):
        for category, include, exclude in (
            ("人际关系", "先处理工作问题", "人命大于天"),
            ("应急应变", "人命大于天", "先处理工作问题"),
        ):
            with self.subTest(category=category):
                scoped = rubric_for_question(BODY, category, 2)
                for item in ("表达流畅度", "口头禅", "结构完整性", "人称转换", "对策", include):
                    self.assertIn(item, scoped)
                self.assertNotIn(exclude, scoped)
                self.assertNotIn("政治立场", scoped)

    def test_missing_standards_and_uncategorized_questions_cannot_use_unrelated_rules(self):
        for category in ("计划组织", "特殊题型", ""):
            with self.subTest(category=category), self.assertRaises(Conflict):
                rubric_for_question(BODY, category, 2)

    def test_historical_sections_and_free_text(self):
        body = "## 人际关系\n共同协作。\n## 应急应变\n现场处置。"
        self.assertEqual(rubric_for_question(body, "应急应变", 1), "## 应急应变\n现场处置。")
        self.assertEqual(rubric_for_question("独立草稿", "计划组织", 1), "独立草稿")
