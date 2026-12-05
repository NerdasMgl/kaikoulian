import sys
import unittest
from pathlib import Path
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from public_question_sources import SOURCES, article_links, discover_questions, questions_from_article


EXAM = "2025年6月12日新疆公务员面试题"
JBC, AIPTA = [next(s for s in SOURCES if s["id"] == key) for key in ("jinbiaochi", "aipta")]
JBC_URL = "https://www.gwysydw.com/ms/dqgwy/news_123.html"
AI_URL = "https://www.aipta.com/article/321.html"


def link(url, title=EXAM):
    return '<a href="{}"><b>{}</b></a>'.format(url, title)


def sheet(css, content, title=EXAM):
    return '<h1>{}</h1><div class="{}">{}</div><p>题区之外的内容</p>'.format(title, css, content)


def paragraphs(*lines):
    return "".join("<p>{}</p>".format(line) for line in lines)


class PublicQuestionSourcesTest(unittest.TestCase):
    def test_extracts_new_column_links_and_ignores_other_hosts_tags_and_duplicates(self):
        unrelated = [
            link("https://www.gwysydw.com/login", EXAM), link("http://example.org/test", EXAM),
            link(JBC_URL + "?login=1"), link("https://www.gwysydw.com/ms/dqgwy/news_999.html", EXAM + "预测"),
            link(JBC_URL, "笔试行测试题"),
        ]
        html = link(JBC_URL) + link(JBC_URL + "#top") + "".join(unrelated)
        self.assertEqual(article_links(JBC, html), [(JBC_URL, EXAM)])
        self.assertEqual(article_links(AIPTA, link("/article/321.html")), [(AI_URL, EXAM)])

    def test_jbc_preserves_subquestions_and_stops_before_other_interview_and_promos(self):
        body = paragraphs("结构化：", "第一题", "社区准备开展一场志愿者交流会，你如何组织？", "第二题",
                          "有两个任务，如何安排？", "1.负责接待。", "2.回复群众。",
                          "面谈环节：", "1.个人经历。", "金标尺温馨提示：若干", "第三题", "不收录的栏目推荐。")
        rows = questions_from_article(JBC, JBC_URL, sheet("article-bd", body))
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[1]["body"], "有两个任务，如何安排？\n1.负责接待。\n2.回复群众。")
        self.assertIn("第二题", rows[1]["source_name"])
        self.assertEqual(rows[1]["source_url"], JBC_URL)
        self.assertEqual(rows[0]["source_kind"], JBC["kind"])

    def test_shared_materials_preserved_and_answer_explanation_never_collected(self):
        blocks = paragraphs("说明", "请依次作答。", "材料一：", "社区正在为残障居民翻新出入口。",
                            "题目", "第1题：", "根据上述材料，请拟定访谈提纲。",
                            "第2题：怎样向居民解释施工安排？", "第1题解析与参考答案：",
                            "答案一", "第3题：", "假题号，不应该出现。")
        rows = questions_from_article(AIPTA, AI_URL, sheet("info-body", blocks))
        self.assertEqual(len(rows), 2)
        self.assertIn("社区正在为残障居民翻新出入口。", rows[0]["body"])
        self.assertTrue(rows[1]["body"].endswith("怎样向居民解释施工安排？"))
        self.assertNotIn("答案", rows[1]["body"])

    def test_image_dependent_or_missing_text_never_emits_partial_question(self):
        blocks = paragraphs("第一题", "请谈谈你对画面人物的理解。", '<img src="drawing.png">',
                            "第二题：", "根据所给材料谈谈你有什么感想。", "第三题：", "请介绍一次让你印象深刻的合作经历。")
        rows = questions_from_article(AIPTA, AI_URL, sheet("info-body", blocks))
        self.assertEqual([r["body"] for r in rows], ["请介绍一次让你印象深刻的合作经历。"])
        with self.assertRaises(ValueError):
            questions_from_article(AIPTA, AI_URL, sheet("info-body", paragraphs("题目正文缺失")))
        with self.assertRaises(ValueError):
            questions_from_article(AIPTA, AI_URL, sheet("info-body", blocks, "网站登录页"))

    def test_new_index_item_is_discovered_next_run_and_other_sources_survive_network_errors(self):
        other = JBC_URL.replace("123.", "124.")
        docs = {JBC["url"]: link(JBC_URL), JBC_URL: sheet("article-bd", paragraphs("第一题", "如何安排这次居民议事会？")),
                other: sheet("article-bd", paragraphs("第一题", "请谈谈你眼里的公共服务。"))}
        requests = []

        def fetch(url):
            requests.append(url)
            if url.endswith("robots.txt"):
                return "User-agent: *\nDisallow: /admin/"
            if url == AIPTA["url"]:
                raise HTTPError(url, 503, "service unavailable", {}, None)
            return docs[url]

        rows, stats = discover_questions(fetch=fetch,sources=[JBC,AIPTA])
        self.assertEqual([r["source_url"] for r in rows], [JBC_URL])
        self.assertEqual(stats["checked"], 1)
        self.assertIn("503", stats["errors"][0])
        docs[JBC["url"]] = link(other) + link(JBC_URL)
        updated, stats = discover_questions(fetch=fetch,sources=[JBC,AIPTA])
        self.assertEqual([r["source_url"] for r in updated], [other, JBC_URL])
        self.assertEqual(stats["checked"], 2)
        self.assertEqual(requests.count("https://www.gwysydw.com/robots.txt"), 2)

    def test_all_region_index_and_regional_index_share_articles(self):
        nationwide = next(s for s in SOURCES if s["id"] == "regional-exams")
        title = "2026年5月10日青海省考公务员面试题"
        docs = {nationwide["url"]:link(JBC_URL, title), JBC["url"]:link(JBC_URL, title),
                JBC_URL:sheet("article-bd", paragraphs("第一题", "如何开展面向老人的服务培训？"), title)}
        rows, stats = discover_questions(
            sources=[nationwide, JBC], fetch=lambda url: "" if url.endswith("robots.txt") else docs[url])
        self.assertEqual(stats, {"checked":1, "errors":[]})
        self.assertEqual(len(rows), 1)
        self.assertIn("青海", rows[0]["source_name"])

    def test_respects_new_source_restriction_without_fetching_article(self):
        requests = []

        def fetch(url):
            requests.append(url)
            if url == JBC["url"]:
                return link(JBC_URL)
            if url == "https://www.gwysydw.com/robots.txt":
                return "User-agent: *\nDisallow: /ms/"
            return ""

        rows, stats = discover_questions(fetch=fetch, sources=[JBC])
        self.assertFalse(rows)
        self.assertTrue(stats["errors"])
        self.assertNotIn(JBC_URL, requests)


if __name__ == "__main__":
    unittest.main()
