"""Shared classification instructions derived only from final, staff-accepted labels."""
from collections import Counter, defaultdict
from hashlib import sha256
from itertools import combinations
from pathlib import Path
import json
import re

from collection_api import canonical_body, receipt_body
from workflow_schema import CATEGORIES

BASE = {
    "综合分析": "主要任务是解释、比较、判断或论证一个观点、现象或政策。",
    "人际关系": "主要任务是处理人与人之间的分歧、沟通或协作，推动工作继续。",
    "应急应变": "面对已经发生或迫在眉睫的状况，需要作出现场处置和后续安排。",
    "计划组织": "主要任务是从头筹划并组织落实一次活动、调查、宣传或工作任务。",
    "特殊题型": "作答形式本身是重点，如命题演讲、串词或编故事。综合分析也可能借助漫画，人际题也可能要求现场模拟，要看核心任务。"
}

# These are generic task words, never quotes copied from a private source.
# Their observed association (including combinations) comes from accepted labels.
CUES = {
    "评价看法": r"怎么看|如何看待|你.{0,3}看法|谈.{0,18}看法|谈谈认识|谈谈理解|如何理解",
    "解释理由": r"原因|为什么|理由|启示|谈谈.{0,4}理解|论证",
    "给出建议": r"建议|对策|解决办法",
    "协调关系": r"沟通|协调|协作|相处|误解|同事|有意见|闹矛盾",
    "现场对话": r"现场模拟|情景模拟|模拟.{0,3}对话|你会怎么说",
    "当场处置": r"突发|眼下|当场|紧急|突然|现场处置|第一时间|受伤",
    "处理问题": r"怎么处理|如何处[理置]|如何应对|怎么办|怎么解决",
    "明确身份": r"你是|你作为|作为.{0,8}人员|假如你|如果你",
    "组织实施": r"如何组织|怎么组织|组织.{0,8}活动|怎么开展|如何开展|筹备|策划",
    "调查研究": r"调查|调研|走访|摸底",
    "安排工作": r"如何安排|工作安排|负责|方案|制定计划",
    "动员宣传": r"宣传|动员|培训|座谈|会议",
    "即席创作": r"演讲|串词|编.{0,2}故事|即兴发言|起.{0,2}标题",
    "解读图像": r"漫画|图片|图中|看图",
}


# Grammar and dictionary identify safe ordinary task words, not their category.
# Category associations and actual wording are learned from distinct accepted prompts.
TASK_HEAD = re.compile(r"请(?:你|您)?|你(?:准备|打算|会|将)|如何|怎样|怎么|应该|应当|需要")
with Path(__file__).with_name("editorial_task_words.txt").open(encoding="utf-8") as lexicon:
    ACTION_WORDS = frozenset(word for line in lexicon if not line.startswith("#") for word in line.split())
ACTION_WORDS |= {"复盘","排序","续写","串词","提纲","方案","要点","理由","顺序"}


def task_phrases(body):
    # Derive short observed phrases from the question, omitting long materials, named
    # entities, quoted strings, phone numbers, places and all unknown text.
    tail = re.sub(r'“[^”]*”|「[^」]*」|《[^》]*》|\([^)]*\)', ' ', body[-480:])
    endings = [part.strip() for part in re.split(r"[。！？!?；;\n]", tail) if part.strip()][-3:]
    found = set()
    for clause in endings:
        for head in TASK_HEAD.finditer(clause):
            index = head.end()
            verbs = []
            for _ in range(3):
                word = next((clause[index:index+n] for n in (4,3,2)
                            if len(clause[index:index+n]) == n and clause[index:index+n] in ACTION_WORDS), None)
                if word is None:
                    break
                verbs.append(word)
                index += len(word)
            if verbs:
                found.add(head.group() + "".join(verbs))
    return found


def prepare(db):
    db.execute("""CREATE TABLE IF NOT EXISTS editorial_classification_versions (
        version TEXT PRIMARY KEY, payload TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)""")
    db.execute("""CREATE TABLE IF NOT EXISTS editorial_known_stems (
        digest TEXT PRIMARY KEY)""")
    db.execute("""CREATE TABLE IF NOT EXISTS editorial_fresh_guesses (
        receipt INTEGER NOT NULL REFERENCES editorial_inbox(id) ON DELETE CASCADE,
        source TEXT NOT NULL CHECK(source IN ('agent','deepseek')), category TEXT NOT NULL,
        version TEXT NOT NULL REFERENCES editorial_classification_versions(version),
        recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(receipt,source))""")
    columns = {row[1] for row in db.execute("PRAGMA table_info(editorial_sort_jobs)")}
    if "classification_version" not in columns:
        db.execute("ALTER TABLE editorial_sort_jobs ADD COLUMN classification_version TEXT")
    db.execute("""CREATE TABLE IF NOT EXISTS editorial_skill_history(
        id INTEGER PRIMARY KEY,version TEXT NOT NULL REFERENCES editorial_classification_versions(version),
        activated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)""")
    if not db.execute("SELECT 1 FROM editorial_skill_history LIMIT 1").fetchone():
        db.execute("""INSERT INTO editorial_skill_history(version,activated)
            SELECT version,created_at FROM editorial_classification_versions ORDER BY rowid""")
    db.execute("""CREATE TABLE IF NOT EXISTS editorial_skill_cache(
        id INTEGER PRIMARY KEY CHECK(id=1),payload TEXT NOT NULL,dirty INTEGER NOT NULL,
        signature TEXT NOT NULL DEFAULT '')""")
    if "signature" not in {r[1] for r in db.execute("PRAGMA table_info(editorial_skill_cache)")}:
        db.execute("ALTER TABLE editorial_skill_cache ADD COLUMN signature TEXT NOT NULL DEFAULT ''")
    for table,events in (("questions",("INSERT","DELETE","UPDATE OF category,body")),
                         ("editorial_auto_labels",("INSERT","DELETE")),
                         ("editorial_inbox",("UPDATE OF question_id",))):
        for event in events:
            name = table+"_"+event.split()[0].lower()
            db.execute(f"""CREATE TRIGGER IF NOT EXISTS editorial_skill_dirty_{name} AFTER {event} ON {table}
                       BEGIN UPDATE editorial_skill_cache SET dirty=1 WHERE id=1 AND dirty=0; END""")


def stem_digest(body):
    return sha256(canonical_body(body).encode()).hexdigest()


def remember_stems(db, bodies):
    db.executemany("INSERT OR IGNORE INTO editorial_known_stems(digest) VALUES(?)",
                   ((stem_digest(body),) for body in bodies))


def record_fresh_guess(db, rid, source, guess, version, body):
    # The caller holds the write lock and has checked that no matching question is in the bank.
    # Also exclude previously learned material even if the staff later deleted it.
    db.execute("""INSERT OR IGNORE INTO editorial_fresh_guesses(receipt,source,category,version)
                  SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM editorial_known_stems WHERE digest=?)""",
               (rid,source,guess,version,stem_digest(body)))


def approved_examples(db):
    examples = {category: [] for category in CATEGORIES}
    for row in db.execute("""SELECT id,title,category FROM questions WHERE category<>''
            AND NOT EXISTS (SELECT 1 FROM editorial_auto_labels a WHERE a.question_id=questions.id)
            ORDER BY id DESC"""):
        matches = examples.get(row["category"])
        if matches is not None and len(matches) < 2:
            matches.append(dict(id=row["id"],title=row["title"]))
    return examples


def body_signals(body):
    # The actual question usually follows the scene. Also retain task cues in earlier sentences.
    cues = [label for label, pattern in CUES.items() if re.search(pattern, body)]
    return [*cues, *("＋".join(pair) for pair in combinations(cues, 2))]


def current_skill(db, *, archive=True):
    cache = db.execute("SELECT payload FROM editorial_skill_cache WHERE id=1 AND dirty=0 AND signature=?",
                       (RULE_SIGNATURE,)).fetchone()
    if cache:
        return json.loads(cache["payload"])
    labels = defaultdict(set)
    original_prompts = {}
    for row in db.execute("""SELECT raw FROM editorial_inbox i WHERE i.question_id IS NOT NULL
            AND json_extract(raw,'$.materials') IS NOT NULL AND NOT EXISTS
            (SELECT 1 FROM editorial_auto_labels a WHERE a.question_id=i.question_id) ORDER BY id"""):
        original = json.loads(row["raw"])
        if original.get("materials"):
            original_prompts[canonical_body(receipt_body(original))] = original["body"]
    for row in db.execute("""SELECT body,category FROM questions WHERE category<>'' AND NOT EXISTS
                            (SELECT 1 FROM editorial_auto_labels a WHERE a.question_id=questions.id)"""):
        if row["category"] in BASE:
            labels[canonical_body(row["body"])].add(row["category"])
    totals = Counter()
    observed = defaultdict(Counter)
    phrase_counts = defaultdict(Counter)
    for body, categories in labels.items():
        if len(categories) != 1:
            continue
        category = next(iter(categories))
        totals[category] += 1
        prompt = original_prompts.get(body, body)
        for phrase in task_phrases(prompt):
            phrase_counts[phrase][category] += 1
        for cue in body_signals(prompt):
            observed[cue][category] += 1
    counts = {k: totals[k] for k in CATEGORIES}
    patterns = {k: [] for k in CATEGORIES}
    for cue, votes in observed.items():
        category, count = votes.most_common(1)[0]
        total = sum(votes.values())
        if count >= 2 and count / total >= .75:
            patterns[category].append(dict(cue=cue, matched=count, observed=total))
    for category, rows in patterns.items():
        # Prefer frequent cues shared by different questions. Drop pairs which add no evidence.
        rows.sort(key=lambda r: (-r["matched"] / r["observed"], -r["matched"], len(r["cue"]), r["cue"]))
        kept = []
        for row in rows:
            parts = row["cue"].split("＋")
            if len(parts) == 2 and any(observed[p] == observed[row["cue"]] for p in parts):
                continue
            kept.append(row)
            if len(kept) == 5:
                break
        patterns[category] = kept
    phrases = {cat: [] for cat in CATEGORIES}
    for phrase, votes in phrase_counts.items():
        cat, matched = votes.most_common(1)[0]
        total = sum(votes.values())
        if matched >= 3 and matched / total >= .75:
            phrases[cat].append(dict(text=phrase, matched=matched, observed=total))
    for cat in CATEGORIES:
        phrases[cat] = sorted(phrases[cat], key=lambda p: (
            -p["matched"] / p["observed"], -p["matched"], -len(p["text"]), p["text"]))[:6]
    rules = ["# 面试收题与分类", "全国各地区使用同一套五类。地区只作出处信息。先核实完整题干和材料，再看最后要求考生做什么。综合题按主要任务选择一个类别。",
             "以下是起步口径，后附老师实际收下的题型规律。规律用来辅助判断，单个关键词不能独立决定题型。"]
    for cat in CATEGORIES:
        rules.append(f"- {cat}：{BASE[cat]}")
        for p in phrases[cat]:
            rules.append(f"  - 老师收下的题中，设问含「{p['text']}」的有 {p['observed']} 道，{p['matched']} 道归为{cat}。")
        for p in patterns[cat]:
            rules.append(f"  - 含「{p['cue']}」的已收题中，{p['matched']}/{p['observed']} 道最终归为{cat}。")
    rules.append("提交完整、可独立作答并能核对出处的题。未收录某种问法，并不表示这种题应当排除。")
    markdown = "\n".join(rules)
    # New samples alone do not change the instructions. Freeze the wording and evidence
    # printed in each version while exposing today's counts separately.
    meanings = [BASE, rules[:2], rules[-1], AUTO_RULES, AUTO_POLICY] + [
        (cat, sorted(p["cue"] for p in patterns[cat]), sorted(p["text"] for p in phrases[cat]),
         sorted(p["text"] for p in phrases[cat] if p["observed"] >= 4 and p["matched"] == p["observed"]))
        for cat in CATEGORIES]
    version = "type-" + sha256(json.dumps(meanings,ensure_ascii=False,sort_keys=True).encode()).hexdigest()[:16]
    archived = db.execute("SELECT payload FROM editorial_classification_versions WHERE version=?",(version,)).fetchone()
    if archived:
        markdown = json.loads(archived["payload"])["markdown"]
    else:
        markdown += "\n" + AUTO_POLICY
    payload = dict(version=version, markdown=markdown, confirmed_count=sum(counts.values()),
                   counts=counts, patterns=patterns, phrases=phrases)
    if archive:
        remember_stems(db, labels)
        db.execute("INSERT OR IGNORE INTO editorial_classification_versions(version,payload) VALUES(?,?)",
                   (version, json.dumps(payload, ensure_ascii=False)))
        last = db.execute("SELECT version FROM editorial_skill_history ORDER BY id DESC LIMIT 1").fetchone()
        if not last or last[0] != version:
            db.execute("INSERT INTO editorial_skill_history(version) VALUES(?)",(version,))
        db.execute("""INSERT INTO editorial_skill_cache(id,payload,dirty,signature) VALUES(1,?,0,?)
                      ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,dirty=0,signature=excluded.signature""",
                   (json.dumps(payload,ensure_ascii=False),RULE_SIGNATURE))
    return payload


def reviewed_predictions(db):
    # Only a recorded pre-admission prediction counts. Legacy guesses with uncertain timing
    # and later aliases of a known question are intentionally absent from this table.
    metrics = {source: {cat: [0, 0] for cat in CATEGORIES} for source in ("agent", "deepseek")}
    seen = set()
    for row in db.execute("""SELECT q.body,q.category AS final,g.source,g.category AS guess
            FROM editorial_fresh_guesses g JOIN editorial_inbox i ON i.id=g.receipt
            JOIN questions q ON q.id=i.question_id WHERE NOT EXISTS
            (SELECT 1 FROM editorial_auto_labels a WHERE a.question_id=q.id) ORDER BY i.id"""):
        final = row["final"]
        key = (canonical_body(row["body"]),row["source"])
        if final not in BASE or key in seen:
            continue
        seen.add(key)
        score = metrics[row["source"]][final]
        score[0] += int(row["guess"] == final)
        score[1] += 1
    return {source: {"correct": sum(v[0] for v in stats.values()), "total": sum(v[1] for v in stats.values()),
                     "by_category": {cat: dict(correct=v[0], total=v[1]) for cat, v in stats.items()}}
            for source, stats in metrics.items()}


# Narrow task formulations supply a second, inspectable signal independent of model confidence.
AUTO_RULES = {
    "综合分析": r"你怎么看|你如何看待|你对.{1,20}怎么看|请谈谈?你对.{1,26}的(?:看法|理解)",
    "人际关系": r"(?:你会|你将|请问你会)?(?:如何|怎样|怎么)(?:与|和)(?:这位|该名|你的|这名)?(?:同事|领导|群众|居民|当事人|对方).{0,10}(?:沟通|协调|化解矛盾)",
    "应急应变": r"(?:突发|紧急|当场|眼前|第一时间|现场).{0,16}(?:如何|怎样|怎么)(?:处置|应对)|(?:如何|怎样|怎么)(?:做好)?(?:现场|应急|紧急)(?:处置|应对)",
    "计划组织": r"(?:你会|你将|请问你会)?(?:如何|怎样|怎么)(?:组织|筹备|策划)(?:[这此本一场项次场个]|开展|实施)|(?:如何|怎样|怎么)组织[？?。！!]|请(?:你)?(?:组织|筹备|策划)一(?:次|场|项|个)",
    "特殊题型": r"请(?:你)?(?:以.{1,35}为[题主题]+.{0,10})?(?:作|做|进行|发表)一(?:次|场|段|篇|个).{0,5}演讲|请(?:你)?(?:将|把).{1,25}串成.{0,8}故事",
}
AUTO_POLICY = ("自动收录要能核对出处、题干和材料。明确的单一设问任务须与工作台复核一致；"
               "相同的具体设问也可用至少四道人工核定且分类完全一致的题作依据。"
               "如投递方也给出题型，须使用同版规则且结果一致。材料缺失、分类冲突或证据不足时交人核对。")
RULE_SIGNATURE = sha256(json.dumps([3,BASE,CUES,AUTO_RULES,AUTO_POLICY],ensure_ascii=False,sort_keys=True).encode()).hexdigest()


def review_reason(raw, suggested, skill):
    """An empty first value means a human should review; always return visible evidence."""
    from editorial_batches import valid_source
    from public_question_sources import MISSING_MATERIAL
    body = raw["body"]
    kind=raw.get("source_kind","")
    if not valid_source(raw.get("source_url")) or not re.search(
            r"公开|官方|回忆|模拟|教研|题库整理",kind) or re.search(r"不详|不明|待核|未知|未核",kind):
        return False,"题源链接或来源性质需要核对。"
    if len(body) < 10 or MISSING_MATERIAL.search(body) or re.search(r"题干不全|内容缺失|图略|[□\ufffc]",body):
        return False,"题干或图文材料需要核对。"
    if not raw.get("materials") and re.search(r"(?:结合|根据|参照|阅读)(?:上述|以下|上面|下面|所给)?材料",body):
        return False,"设问引用了材料，请核对材料是否齐全。"
    if raw.get("category") and (raw["category"] != suggested or raw.get("classification_version") != skill["version"]):
        return False,"投递方与工作台的题型或分类版本不一致。"
    tail = body[-450:]
    matches = {cat:match.group() for cat,pattern in AUTO_RULES.items() if (match:=re.search(pattern,tail))}
    signals = set(matches)
    evidence = f"设问「{matches.get(suggested,'')}」指向{suggested}，工作台复核一致。"
    if not signals:
        # A repeated, specific phrase has to occur in independent human-labelled questions.
        phrases = task_phrases(body)
        signals = {cat for cat,rules in skill["phrases"].items() for p in rules if p["text"] in phrases
                   and p["observed"] >= 4 and p["matched"] == p["observed"]}
        evidence = "设问与至少四道人工核定的同类题一致，工作台复核也一致。"
    if signals != {suggested}:
        return False,"设问任务和复核结果不能唯一确定题型。"
    return True,evidence
