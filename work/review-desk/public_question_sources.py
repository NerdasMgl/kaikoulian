"""Discover Chinese civil-service interview questions from public HTML columns."""
import re
from html.parser import HTMLParser
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from urllib.robotparser import RobotFileParser


SOURCES = [
    {"id": "regional-exams", "name": "公务员事业单位考试网 · 各地公务员面试", "url": "https://www.gwysydw.com/ms/dqgwy/", "kind": "考生回忆及网络整理"},
    {"id": "all-provincial", "name": "爱真题 · 各省公务员面试", "url": "https://www.aipta.com/zt/sk/", "kind": "公开题库整理"},
    {"id": "jinbiaochi", "name": "金标尺 · 新疆公务员面试试题",
     "url": "https://xj.m.jinbiaochi.com/xjgwy/column_341/", "kind": "考生回忆及网络整理"},
    {"id": "aipta", "name": "爱真题 · 新疆省考面试真题",
     "url": "https://www.aipta.com/zt/sk/xj/", "kind": "公开题库整理"},
]
# Only follow source-owned public article paths. Sources can link to shops,
# mock tests, unrelated job types and paywalls alongside the real exam material.
ARTICLE_PATHS = {
    "regional-exams": ("www.gwysydw.com", re.compile(r"/ms/dqgwy/news_\d+\.html"), "article-bd"),
    "all-provincial": ("www.aipta.com", re.compile(r"/article/\d+\.html"), "info-body"),
    "jinbiaochi": ("www.gwysydw.com", re.compile(r"/ms/dqgwy/news_\d+\.html"), "article-bd"),
    "aipta": ("www.aipta.com", re.compile(r"/article/\d+\.html"), "info-body"),
}
ARTICLE_LIMIT = 5
MAX_BYTES = 1500000
USER_AGENT = "Kaikoulian-Research/1.0"
NUMBER = r"[一二三四五六七八九十\d]+"
QUESTION = re.compile(r"^第\s*(" + NUMBER + r")\s*(?:题|道题)(?:\s*[:：、.．]\s*(.*)|\s*)$")
END = re.compile(r"^(?:第\s*" + NUMBER + r"\s*题\s*(?:解析|参考答案|答案)|"
                 r"参考答案|试题解析|答案解析|答题思路|金标尺温馨提示|温馨提示|"
                 r"注\s*[:：]|面谈环节|非结构化环节|追问环节|以上试题|相关推荐)")
IMAGE = "\ufffc"
MISSING_MATERIAL = re.compile(r"漫画|如图所示|根据[图下上]图|观察[图下]图|下列图[片表]|以下图[片表]|见下图|材料略|题干略|题目略|回忆不全|回忆不完整")
SPACES = re.compile(r"\s+")


class PublicPage(HTMLParser):
    """Collect visible link labels and paragraphs inside one article container."""

    def __init__(self, content_class):
        super().__init__(convert_charrefs=True)
        self.content_class = content_class
        self.div_depth = 0
        self.content_depth = None
        self.heading = None
        self.headings = []
        self.link = None
        self.links = []
        self.paragraph = None
        self.paragraphs = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "div":
            self.div_depth += 1
            if self.content_class in attrs.get("class", "").split() and self.content_depth is None:
                self.content_depth = self.div_depth
        elif tag == "a":
            self.link = (attrs.get("href", ""), [])
        elif tag == "h1":
            self.heading = []
        elif self.content_depth is not None:
            if tag == "p":
                self.finish_paragraph()
                self.paragraph = []
            elif tag == "br" and self.paragraph is not None:
                self.paragraph.append("\n")
            elif tag == "img":
                if self.paragraph is not None:
                    self.paragraph.append(IMAGE)
                else:
                    self.paragraphs.append(IMAGE)

    def handle_endtag(self, tag):
        if tag == "div":
            if self.div_depth == self.content_depth:
                self.finish_paragraph()
                self.content_depth = None
            self.div_depth -= 1
        elif tag == "p":
            self.finish_paragraph()
        elif tag == "a" and self.link is not None:
            href, pieces = self.link
            self.links.append((href, SPACES.sub(" ", "".join(pieces)).strip()))
            self.link = None
        elif tag == "h1" and self.heading is not None:
            self.headings.append("".join(self.heading).strip())
            self.heading = None

    def handle_data(self, data):
        if self.paragraph is not None:
            self.paragraph.append(data)
        if self.link is not None:
            self.link[1].append(data)
        if self.heading is not None:
            self.heading.append(data)

    def finish_paragraph(self):
        if self.paragraph is not None:
            for line in "".join(self.paragraph).splitlines():
                line = SPACES.sub(" ", line).strip()
                if line:
                    self.paragraphs.append(line)
        self.paragraph = None


def page(html, content_class):
    parsed = PublicPage(content_class)
    parsed.feed(html)
    parsed.close()
    parsed.finish_paragraph()
    return parsed


def is_exam(label):
    return re.match(r"^20\d{2}年?.*公务员.*面试(?:试题|真题|题)", label) and not any(
        word in label for word in ("模拟", "预测", "汇总", "押题", "培训"))


def article_links(source, html):
    host, path, _ = ARTICLE_PATHS[source["id"]]
    found = {}
    for href, label in page(html, "").links:
        if not href or not is_exam(label):
            continue
        address = urlsplit(urljoin(source["url"], href))
        if (address.scheme == "https" and address.netloc == host and not address.query
                and path.fullmatch(address.path)):
            found.setdefault("https://" + host + address.path, label)
    return list(found.items())


def questions_from_article(source, url, html):
    parsed = page(html, ARTICLE_PATHS[source["id"]][2])
    title = next((heading for heading in parsed.headings if is_exam(heading)), "")
    if not title:
        raise ValueError("没有找到对应考试的原文标题")
    entries = []
    body = []
    number = None
    shared = []
    reading_material = False
    for line in parsed.paragraphs:
        if END.match(line):
            break
        match = QUESTION.match(line)
        if match:
            if number:
                entries.append((number, body))
            number, first_line = match.groups()
            body = [first_line] if first_line else []
            reading_material = False
        elif number:
            body.append(line)
        elif re.match(r"^(?:背景材料|材料)(?:[一二三四五\d]+|\s*[:：]|$)", line):
            reading_material = True
            shared.append(line)
        elif reading_material and line not in ("题目", "问题"):
            shared.append(line)
    if number:
        entries.append((number, body))
    if not entries:
        raise ValueError("原文没有可核对的独立题号")
    records = []
    for number, lines in entries:
        text = "\n".join(shared + lines)
        if not lines or len(text) < 8 or len(text) > 16000 or IMAGE in text or MISSING_MATERIAL.search(text):
            continue
        if not shared and re.search(r"根据(?:上述|以上|所给|给定)材料", text) and len(lines) == 1:
            continue
        records.append({"source_url": url, "source_name": source["name"] + " · " + title + " · 第" + number + "题",
                        "source_kind": source["kind"], "body": text, "title": title + " · 第" + number + "题"})
    return records


class SameHostRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urlsplit(urljoin(req.full_url, newurl))
        if target.scheme != "https" or target.netloc != urlsplit(req.full_url).netloc:
            raise ValueError("网站跳转到了其他地址")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch_text(url):
    request = Request(url, headers={"User-Agent": USER_AGENT, "Accept": "text/html,text/plain"})
    with build_opener(SameHostRedirect()).open(request, timeout=7) as response:
        data = response.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise ValueError("网站页面超过读取上限")
        return data.decode(response.headers.get_content_charset() or "utf-8-sig")


def discover_questions(*, fetch=fetch_text, sources=None, limit=ARTICLE_LIMIT):
    """Return candidates and collection diagnostics; a failed site cannot lose another's receipts."""
    policies = {}
    stats = {"checked": 0, "errors": []}
    candidates = []
    visited = set()

    def public_html(url):
        address = urlsplit(url)
        if address.netloc not in policies:
            rules = RobotFileParser()
            try:
                rules.parse(fetch("https://" + address.netloc + "/robots.txt").splitlines())
            except HTTPError as exc:
                if exc.code not in (404, 410):
                    raise
                rules.parse([])
            policies[address.netloc] = rules
        if not policies[address.netloc].can_fetch(USER_AGENT, url):
            raise ValueError("来源站暂不开放此路径的自动读取")
        return fetch(url)

    failures = (OSError, UnicodeError, ValueError, URLError)
    for source in SOURCES if sources is None else sources:
        try:
            articles = article_links(source, public_html(source["url"]))
            if not articles:
                raise ValueError("栏目里没有识别到面试试题链接")
        except failures as exc:
            stats["errors"].append("{}：{}".format(source["name"], exc))
            continue
        for url, label in articles[:limit]:
            if url in visited:
                continue
            visited.add(url)
            stats["checked"] += 1
            try:
                items = questions_from_article(source, url, public_html(url))
                candidates.extend(items)
            except failures as exc:
                stats["errors"].append("{}：{}".format(label, exc))
    return candidates, stats
