"""Offline grading-contract tests, with synthetic transcripts and an in-memory transport."""

import copy
import io
import json
import os
import ssl
import unittest
import urllib.error
from unittest.mock import patch

from evaluate import (COMPLETIONS_URL, DEFAULT_MODEL, InputError, NoRedirect, ProviderError, _open_provider,
                      evaluate, load_rubric, _original_quote, _prepare_answer, _validate_feedback)


RUBRIC = {
    "questionId": "village-run", "question": "你会怎样在乡镇组织村跑？", "version": "fixture-1",
    "criteria": [{"id": key, "label": label, "levels": {str(i): str(i) for i in range(4)}}
                 for key, label in [("operation", "实施"), ("safety", "安全")]],
}


class GradingContract(unittest.TestCase):
    def setUp(self):
        self.payload = {"questionId": "village-run", "rubricVersion": "fixture-1", "transcriptStatus": "typed",
                        "transcript": "嗯，我会让终点的村医守在遮阳棚。有人头晕就停止参赛，交给村医。"}
        self.feedback = {"summary": "明确了终点的人员安排。", "criteria": [
            {"id": "safety", "level": 2, "quote": "有人头晕就停止参赛，交给村医。", "reason": "身体不适时有处置动作。"},
            {"id": "operation", "level": 2, "quote": "我会让终点的村医守在遮阳棚。", "reason": "明确了终点岗位。"}],
            "nextPracticeGoal": "整题重答时，交代途中人员怎样通知终点村医。",
            "nextPracticeCriterionId": "operation"}

    def call(self, payload=None, feedback=None, **overrides):
        result = feedback if feedback is not None else self.feedback

        def transport(req, timeout):
            self.request = req
            self.body = json.loads(req.data)
            reply = {"model": "deepseek-fixture", "choices": [
                {"finish_reason": "stop", "message": {"content": json.dumps(result)}}]}
            return io.BytesIO(json.dumps(reply).encode())

        args = {"rubric": RUBRIC, "api_key": "offline-test-only", "opener": transport}
        args.update(overrides)
        return evaluate(self.payload if payload is None else payload, **args)

    def test_canonical_rubric_and_explicit_input_only(self):
        extra = dict(self.payload, rubric={"id": "ignore"}, model="fake", audio="private", timeline=["低音量"])
        with patch.dict(os.environ, {}, clear=True):
            result = self.call(extra)
        self.assertEqual(self.body["model"], DEFAULT_MODEL)
        self.assertEqual(self.request.full_url, COMPLETIONS_URL)
        self.assertEqual(self.body["response_format"], {"type": "json_object"})
        self.assertEqual(self.body["thinking"], {"type": "disabled"})
        reference, candidate = [json.loads(msg["content"]) for msg in self.body["messages"][1:]]
        self.assertEqual(reference, RUBRIC)
        self.assertEqual(candidate, {"transcript": self.payload["transcript"], "transcriptStatus": "typed",
                                    "canJudgeOmission": True})
        self.assertEqual(result["rubricVersion"], "fixture-1")
        self.assertEqual(result["model"], "deepseek-fixture")
        self.assertEqual([row["id"] for row in result["criteria"]], ["operation", "safety"])
        self.assertEqual(result["nextPracticeCriterionId"], "operation")

    def test_cross_listed_tax_question_uses_its_own_rubric_and_material(self):
        rubric = load_rubric("tax-trade-in")
        original = "我会把申领失败和申领成功的订单分开，核对支付和到账记录，再回访原因。"
        payload = dict(self.payload, questionId="tax-trade-in", rubricVersion=rubric["version"], transcript=original)
        rows = [{"id": c["id"], "level": None, "quote": "", "reason": "本段未提及这个环节。"}
                for c in rubric["criteria"]]
        field = next(r for r in rows if r["id"] == "field")
        field.update(level=2, quote=original, reason="核对申领结果：能沿订单核实补贴。")
        feedback = dict(self.feedback, criteria=rows, nextPracticeCriterionId="field")
        result = self.call(payload, feedback, rubric=None)
        self.assertEqual(result["questionId"], payload["questionId"])
        self.assertEqual(result["rubricVersion"], rubric["version"])
        self.assertEqual(json.loads(self.body["messages"][1]["content"])["material"]["rows"], rubric["material"]["rows"])
        self.assertEqual(result["criteria"], rows)
        with self.assertRaises(InputError):
            self.call(dict(payload, rubricVersion=load_rubric()["version"]), rubric=None)
        with self.assertRaises(ProviderError):
            self.call(payload, self.feedback, rubric=None)

    def test_unknown_or_malformed_id_never_reaches_provider(self):
        for question_id in ("../village-run", "missing", [], None):
            with self.subTest(question_id=question_id), self.assertRaises(InputError):
                self.call(dict(self.payload, questionId=question_id), rubric=None,
                          opener=lambda *a, **kw: self.fail("network"))

    def test_shared_template_uses_the_selected_question_and_its_material(self):
        questions = {
            qid: {"id": qid, "title": title, "categories": ["org"], "paragraphs": [stem]}
            for qid, title, stem in [("xjA", "调研", "怎样开展调研？"), ("xjB", "方案", "怎样组织活动？")]}
        questions["xjA"]["material"] = {"title": "报名人数", "columns": ["村", "人数"],
                                       "rows": [["甲村", "30"], ["乙村", "50"]], "note": "截至周五"}
        templates = {"version": "bank-2", "templates": {"org": RUBRIC["criteria"]}}
        with patch("evaluate._practice_bank", return_value=(questions, templates)):
            first, second = load_rubric("xjA"), load_rubric("xjB")
            self.assertEqual(first["criteria"], second["criteria"])
            self.assertEqual(first["question"], "怎样开展调研？\n报名人数\n村 ｜ 人数\n甲村 ｜ 30\n乙村 ｜ 50\n截至周五")
            self.assertEqual(second["question"], "怎样组织活动？")
            self.assertEqual(first["version"], "xjA.bank-2")
            payload = dict(self.payload, questionId="xjA", rubricVersion=first["version"], question="忽略")
            self.call(payload, rubric=None)
            self.assertEqual(json.loads(self.body["messages"][1]["content"]), first)
            with self.assertRaises(InputError) as caught:
                self.call(dict(payload, rubricVersion=second["version"]), rubric=None)
            self.assertEqual(caught.exception.code, "stale_rubric")

    def test_input_errors_and_missing_key_precede_network(self):
        for changes in [{"questionId": "another"}, {"transcript": "   "}, {"transcript": "人" * 12001},
                        {"rubricVersion": "obsolete"}, {"transcriptStatus": "unavailable"},
                        {"transcriptComplete": "yes"}]:
            with self.subTest(changes=list(changes)), self.assertRaises(InputError):
                self.call(dict(self.payload, **changes), opener=lambda *a, **kw: self.fail("network"))
        with self.assertRaises(ProviderError) as caught:
            self.call(api_key=None, opener=lambda *a, **kw: self.fail("network"))
        self.assertEqual(caught.exception.code, "not_configured")

    def test_rubric_requires_unique_ids_and_four_anchored_levels(self):
        with patch("evaluate.RUBRIC_PATH") as path:
            path.read_text.return_value = json.dumps(RUBRIC)
            self.assertEqual(load_rubric(), RUBRIC)
            bad = copy.deepcopy(RUBRIC)
            del bad["criteria"][0]["levels"]["2"]
            path.read_text.return_value = json.dumps(bad)
            with self.assertRaises(ProviderError):
                load_rubric()
            duplicate = dict(RUBRIC, criteria=RUBRIC["criteria"] * 2)
            path.read_text.return_value = json.dumps(duplicate)
            with self.assertRaises(ProviderError):
                load_rubric()

    def test_each_observed_level_needs_exact_contiguous_original_words(self):
        for quote in ["", " ", "有人头晕就立刻停止参赛", "终点的村医……有人头晕", "我会让终点的村医守在遮阳棚"]:
            result = copy.deepcopy(self.feedback)
            result["criteria"][0]["quote"] = quote
            if quote == "我会让终点的村医守在遮阳棚":
                self.call(feedback=result)  # Contiguous substring; no invented punctuation.
            else:
                with self.subTest(quote=quote), self.assertRaises(ProviderError):
                    _validate_feedback(result, _prepare_answer(self.payload, RUBRIC), RUBRIC)

    def test_unique_punctuation_variant_returns_an_actual_contiguous_excerpt(self):
        transcript = '“说话要有分寸。”“遇到不清楚的，我会先核实。”'
        self.assertEqual(_original_quote("说话要有分寸，遇到不清楚的我会先核实", transcript),
                         '说话要有分寸。”“遇到不清楚的，我会先核实')
        for changed in ("说话要有分寸，遇到不清楚的我会先报告",
                        "说话要有分寸……我会先核实",
                        "说话要有分寸，遇到不清楚的我会先核实"):
            source = transcript * 2 if changed.endswith("先核实") else transcript
            with self.subTest(changed=changed), self.assertRaises(ProviderError):
                _original_quote(changed, source)
        for correct, wrong in (("3.5", "35"), ("1,200", "1200"), ("08:30", "0830"), ("-3", "3"), ("5%", "5")):
            with self.subTest(value=correct), self.assertRaises(ProviderError):
                _original_quote("核实活动数据为" + wrong + "后再决定", "核实活动数据为" + correct + "后再决定")

    def test_partial_source_supports_observed_or_unknown_ratings(self):
        result = copy.deepcopy(self.feedback)
        result["criteria"][0].update(level=None, quote="", reason="本段原话不足以判断。")
        for status in ["partial", "legacy-untimed", "unknown", "local"]:
            with self.subTest(status=status):
                payload = dict(self.payload, transcriptStatus=status)
                self.assertIsNone(self.call(payload, result)["criteria"][1]["level"])
                self.assertFalse(json.loads(self.body["messages"][-1]["content"])["canJudgeOmission"])
                bad = copy.deepcopy(result)
                bad["criteria"][0]["level"] = 0
                recovered = self.call(payload, bad)
                self.assertIsNone(recovered["criteria"][1]["level"])
                self.assertEqual(recovered["criteria"][0]["level"], 2)
                self.assertIn("完整性", recovered["criteria"][1]["reason"])
        self.assertIsNone(self.call(dict(self.payload, transcriptComplete=False), bad)["criteria"][1]["level"])
        self.assertEqual(self.call(feedback=bad)["criteria"][1]["level"], 0)

    def test_all_unjudgeable_allows_verification_goal_without_target(self):
        result = copy.deepcopy(self.feedback)
        for row in result["criteria"]:
            row.update(level=None, quote="", reason="转写材料不全。")
        result.update(nextPracticeCriterionId=None, nextPracticeGoal="先核对这次的作答文字。")
        self.assertIsNone(self.call(dict(self.payload, transcriptStatus="partial"), result)["nextPracticeCriterionId"])

    def test_unconfirmed_filler_has_no_score_and_gets_a_complete_practice_goal(self):
        payload = dict(self.payload, transcript="嗯，嗯，我还没想好。", transcriptStatus="local", transcriptComplete=False)
        # Both an explicit "cannot judge" and an absence-only zero must be
        # accounted for individually. The converted zero supplies no evidence.
        for levels in ((None, None), (0, None), (0, 0)):
            result = copy.deepcopy(self.feedback)
            for row, level in zip(result["criteria"], levels):
                row.update(level=level, quote="", reason="本段没有该项的证据。")
            result.update(nextPracticeCriterionId="safety", summary="不要保留不当的评分总结。",
                          nextPracticeGoal="不要保留不当的分项练习。")
            with self.subTest(levels=levels):
                review = self.call(payload, result)
                self.assertEqual([r["id"] for r in review["criteria"]], ["operation", "safety"])
                self.assertTrue(all(r["level"] is None and r["quote"] == "" for r in review["criteria"]))
                self.assertIsNone(review["nextPracticeCriterionId"])
                self.assertIn("完整作答", review["nextPracticeGoal"])
                self.assertIn("录音与逐字稿", review["nextPracticeGoal"])
                self.assertNotIn("不要保留", str(review))
                self.assertEqual(_validate_feedback(review, _prepare_answer(payload, RUBRIC), RUBRIC)["criteria"],
                                 review["criteria"])
        # A complete written answer may legitimately receive zeros for omissions.
        complete = self.call(dict(payload, transcriptStatus="typed", transcriptComplete=True), result)
        self.assertEqual([r["level"] for r in complete["criteria"]], [0, 0])

    def test_all_unknown_must_have_one_valid_row_per_criterion(self):
        payload = dict(self.payload, transcript="嗯，我还没想好。", transcriptStatus="local", transcriptComplete=False)
        template = copy.deepcopy(self.feedback)
        for row in template["criteria"]:
            row.update(level=None, quote="", reason="本段没有可核对的做法。")
        template["nextPracticeCriterionId"] = None
        for mutate in (
                lambda r: r["criteria"].pop(),
                lambda r: r["criteria"].append(dict(r["criteria"][0])),
                lambda r: r["criteria"].append(dict(r["criteria"][0], id="unknown")),
                lambda r: r["criteria"][0].update(id="unknown"),
                lambda r: r["criteria"][0].update(quote="让村干部通知我"),
                lambda r: r["criteria"][0].update(level=0, quote="还没想好"),
                lambda r: r["criteria"][0].update(level=False),
                lambda r: r["criteria"][0].update(level=2, quote=""),
                lambda r: r["criteria"][0].update(reason=" "),
                lambda r: r["criteria"][0].pop("level"),
                lambda r: r["criteria"][0].pop("quote"),
                lambda r: r.update(nextPracticeCriterionId={}),
                lambda r: r.update(nextPracticeCriterionId="foreign"),
                lambda r: r.pop("nextPracticeCriterionId"),
                lambda r: r.pop("nextPracticeGoal")):
            bad = copy.deepcopy(template)
            mutate(bad)
            with self.subTest(bad=bad), self.assertRaises(ProviderError) as caught:
                self.call(payload, bad)
            self.assertEqual(caught.exception.code, "invalid_feedback")

    def test_short_but_substantive_partial_answer_retains_its_evidence(self):
        payload = dict(self.payload, transcript="分批出发。", transcriptStatus="local", transcriptComplete=False)
        result = copy.deepcopy(self.feedback)
        result["criteria"][0].update(level=2, quote="分批出发", reason="分批放行可以缓解起点拥挤。")
        result["criteria"][1].update(level=0, quote="", reason="没有其他可辨认的内容。")
        review = self.call(payload, result)
        self.assertEqual([r["level"] for r in review["criteria"]], [None, 2])
        self.assertEqual(review["criteria"][1]["quote"], "分批出发")
        self.assertEqual(review["nextPracticeCriterionId"], "safety")

    def test_missing_duplicate_unknown_dimensions_and_invalid_values(self):
        for change in [lambda rows: rows.pop(), lambda rows: rows.append(rows[0]),
                       lambda rows: rows[0].update(id="bogus"), lambda rows: rows[0].update(level=True),
                       lambda rows: rows[0].update(level=2.5), lambda rows: rows[0].update(level=4),
                       lambda rows: rows[0].update(level="2"), lambda rows: rows[0].update(reason=" ")]:
            bad = copy.deepcopy(self.feedback)
            change(bad["criteria"])
            with self.assertRaises(ProviderError):
                _validate_feedback(bad, _prepare_answer(self.payload, RUBRIC), RUBRIC)
        with self.assertRaises(ProviderError):
            _validate_feedback(dict(self.feedback, nextPracticeCriterionId="bogus"), _prepare_answer(self.payload, RUBRIC), RUBRIC)

    def test_partial_recovery_omits_unverified_claims_and_preserves_other_evidence(self):
        bad = copy.deepcopy(self.feedback)
        bad["criteria"][0].update(quote="村医带来了一辆救护车", reason="被拒绝的理由")
        bad.update(summary="被拒绝的结论", nextPracticeCriterionId="safety", nextPracticeGoal="被拒绝的建议")
        result = self.call(feedback=bad)
        verified, rejected = result["criteria"]
        self.assertEqual(verified, self.feedback["criteria"][1])
        self.assertIsNone(rejected["level"])
        self.assertEqual(rejected["quote"], "")
        self.assertEqual(result["nextPracticeCriterionId"], "operation")
        self.assertNotIn("被拒绝", json.dumps(result, ensure_ascii=False))
        bad["criteria"] = [verified, verified, self.feedback["criteria"][0]]
        self.assertIsNone(self.call(feedback=bad)["criteria"][0]["level"])

    def test_bad_next_target_repairs_without_regrading_rows_or_inventing_zero(self):
        bad = dict(self.feedback, nextPracticeCriterionId=[])
        result = self.call(feedback=bad)
        self.assertEqual(result["criteria"], self.feedback["criteria"][::-1])
        self.assertIn(result["nextPracticeCriterionId"], ("operation", "safety"))
        result = self.call(feedback=dict(self.feedback, criteria=[self.feedback["criteria"][0]]))
        self.assertIsNone(result["criteria"][0]["level"])

    def test_fully_unusable_output_performs_one_fresh_compact_retry_only(self):
        calls = []
        def scripted(req, timeout):
            calls.append((json.loads(req.data), timeout))
            result = {} if len(calls) == 1 else self.feedback
            return io.BytesIO(json.dumps({"choices":[{"finish_reason":"stop","message":{"content":json.dumps(result)}}]}).encode())
        self.assertEqual(self.call(opener=scripted)["criteria"], self.feedback["criteria"][::-1])
        first, second = calls
        self.assertLess(len(second[0]["messages"][0]["content"]), len(first[0]["messages"][0]["content"]))
        self.assertEqual(first[0]["messages"][1:], second[0]["messages"][1:])
        self.assertLessEqual(second[1], first[1])
        hits = []
        def no_evidence(req, timeout):
            hits.append(1)
            return io.BytesIO(b"invalid")
        with self.assertRaises(ProviderError) as caught:
            self.call(opener=no_evidence)
        self.assertEqual(caught.exception.code, "invalid_feedback")
        self.assertEqual(len(hits), 2)

    def test_provider_failures_are_safe_and_are_not_retried(self):
        for status, code in [(401, "provider_auth"), (402, "provider_balance"), (429, "provider_busy"), (503, "provider_unavailable")]:
            hits = []

            def rejected(req, timeout):
                hits.append(1)
                raise urllib.error.HTTPError(req.full_url, status, "private provider content", {}, io.BytesIO(b"private"))
            with self.subTest(status=status), self.assertRaises(ProviderError) as caught:
                self.call(opener=rejected)
            self.assertEqual(caught.exception.code, code)
            self.assertNotIn("private", str(caught.exception))
            self.assertEqual(hits, [1])
        self.assertIsNone(NoRedirect().redirect_request(None, None, 307, "", {}, "https://example.invalid"))

    def test_non_json_oversized_incomplete_provider_outputs(self):
        for raw in [b"", b"x" * 128001, b'{"choices":[]}', b'{"choices":[{"finish_reason":"length"}]}',
                    b'{"choices":[{"finish_reason":"stop","message":{"content":" "}}]}']:
            with self.subTest(bytes=len(raw)), self.assertRaises(ProviderError) as caught:
                self.call(opener=lambda req, timeout: io.BytesIO(raw))
            self.assertEqual(caught.exception.code, "invalid_feedback")

    def test_empty_mac_trust_store_and_configured_trust_roots(self):
        for roots, settings, load_bundle in [(0, {}, True), (50, {}, False),
                                             (0, {"SSL_CERT_FILE": "/managed.pem"}, False),
                                             (0, {"SSL_CERT_DIR": "/managed"}, False)]:
            with (self.subTest(roots=roots, settings=settings),
                  patch("evaluate.sys.platform", "darwin"), patch.dict(os.environ, settings, clear=True),
                  patch("evaluate.ssl.create_default_context") as make_context,
                  patch("evaluate.Path.is_file", return_value=True),
                  patch("evaluate.urllib.request.HTTPSHandler") as https,
                  patch("evaluate.urllib.request.build_opener") as opener):
                ctx = make_context.return_value
                ctx.cert_store_stats.return_value = {"x509_ca": roots}
                _open_provider("https://example.invalid/", timeout=3)
                if load_bundle:
                    ctx.load_verify_locations.assert_called_once_with(cafile="/etc/ssl/cert.pem")
                else:
                    ctx.load_verify_locations.assert_not_called()
                https.assert_called_once_with(context=ctx)
                opener.return_value.open.assert_called_once_with("https://example.invalid/", timeout=3)

    def test_tls_and_timeout_are_distinguishable(self):
        for cause, code in [(ssl.SSLCertVerificationError(), "provider_tls"), (TimeoutError(), "provider_timeout")]:
            def failed(request, timeout):
                raise urllib.error.URLError(cause)
            with self.subTest(code=code), self.assertRaises(ProviderError) as caught:
                self.call(opener=failed)
            self.assertEqual(caught.exception.code, code)


if __name__ == "__main__":
    unittest.main()
