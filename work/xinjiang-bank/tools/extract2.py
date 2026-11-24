# -*- coding: utf-8 -*-
import json, re, os
BASE = "/Users/brason/Documents/Codex/2026-11-18/ni/work/xinjiang-bank"
TXT = os.path.join(BASE, "txt")

def read(name):
    with open(os.path.join(TXT, name), encoding="utf-8-sig", errors="ignore") as f:
        return f.read().replace("　", " ").replace("\xa0", " ")

def norm(s):
    s = s.replace("\r", "")
    s = re.sub(r"[ \t]+", " ", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()

def clean_stem(s):
    s = norm(s)
    s = re.sub(r"^[\s:：、.．]+", "", s)
    s = re.sub(r"\s+", "", s)
    return s.strip()

def add(out, source, section, number, stem, **kw):
    stem = clean_stem(stem)
    if len(stem) < 8: return
    out.append(dict(source=source, section=section, number=number, stem=stem, **kw))

ANSWER_MARKERS = ("问鼎答题", "人民日报答题", "答题：", "参考作答", "【答题要点】")
STOP_MARKERS = ("思路解析", "金句", "思维导图", "【口播稿】", "总结：", "分情况处理")

def marker_ahead(lines, i, limit=80):
    for j in range(i+1, min(len(lines), i+limit)):
        s = lines[j].strip()
        for m in ANSWER_MARKERS:
            if s.startswith(m): return "answer"
        for m in STOP_MARKERS:
            if s.startswith(m): return "stop"
    return None

def parse_qa(fn, out, source, maxq=200):
    lines = read(fn).splitlines()
    expected = 1; section = ""; i = 0
    while i < len(lines):
        s = lines[i].strip()
        if re.match(r"^[一二三四五六七八九十]+、", s) and len(s) < 60:
            section = s
        m = re.match(r"^(\d{1,3})[\.、．]\s*(.+)$", s)
        if m and int(m.group(1)) == expected and len(m.group(2)) > 10 and marker_ahead(lines, i) == "answer":
            buf = [m.group(2)]
            j = i + 1
            while j < len(lines):
                t = lines[j].strip()
                if any(t.startswith(k) for k in ANSWER_MARKERS):
                    break
                if t: buf.append(t)
                j += 1
            add(out, source, section, expected, "\n".join(buf))
            expected += 1
            i = j
        else:
            i += 1
    return expected - 1

def parse_social(fn, out, source):
    lines = read(fn).splitlines()
    expected = 1; got = 0
    keys = ("谈谈你的看法","你怎么看","请谈谈","谈谈你的理解","请分析","你怎么理解","如何看待","请评价","谈谈你的认识","谈谈你的启示")
    for i, line in enumerate(lines):
        s = line.strip()
        m = re.match(r"^(\d{1,3})[、\.．]\s*(.+)$", s)
        if not m: continue
        n = int(m.group(1)); text = m.group(2).strip()
        if n != expected: continue
        if len(text) < 25: continue
        if not any(k in text for k in keys): continue
        add(out, source, "", n, text)
        expected += 1; got += 1
    return got

def parse_plan(fn, out, source):
    return parse_qa(fn, out, source)

def parse_book(fn, out, source):
    blocks = re.split(r"\n\s*面试题本\s*\n", read(fn))
    setno = 0
    for b in blocks:
        if not b.strip(): continue
        setno += 1
        lines = [l.strip() for l in b.splitlines() if l.strip()]
        buf = None; num = None
        for s in lines:
            m = re.match(r"^([1-9])\s*[\.、．]\s*[：:]?\s*(.+)$", s)
            if m:
                if buf: add(out, source, f"第{setno}套", num, buf)
                num = int(m.group(1)); buf = m.group(2)
            elif buf:
                buf += s
        if buf: add(out, source, f"第{setno}套", num, buf)

def parse_xinjiang(fn, out, source):
    lines = read(fn).splitlines()
    setname = ""; buf = []; num = None
    def flush():
        nonlocal buf, num
        if buf and num is not None: add(out, source, setname, num, "\n".join(buf))
        buf = []; num = None
    for line in lines:
        s = line.strip()
        mh = re.match(r"^(2026年新疆.*?[上下午]午)\s*$", s)
        if mh:
            flush(); setname = mh.group(1); continue
        m = re.match(r"^(\d{1,2})[、\.．]\s*(.+)$", s)
        if m:
            flush(); num = int(m.group(1)); buf = [m.group(2)]
        elif buf:
            if s and not s.startswith("===="): buf.append(s)
    flush()

def parse_provinces(fn, out, source):
    lines = read(fn).splitlines()
    buf = []; num = None; setno = 0
    def flush():
        nonlocal buf, num
        if buf and num is not None: add(out, source, f"第{setno}套", num, "\n".join(buf))
        buf = []; num = None
    for line in lines:
        s = line.strip()
        m = re.match(r"^(\d{1,2})[、\.．]\s*(.+)$", s)
        if m:
            n = int(m.group(1))
            if n == 1:
                flush(); setno += 1
            if buf: flush()
            num = n; buf = [m.group(2)]
        elif buf:
            if s and not s.startswith("===="): buf.append(s)
    flush()

def parse_bingtuan(fn, out, source):
    text = read(fn)
    blocks = re.split(r"^## 第(\d+)题｜(.+)$", text, flags=re.M)
    for i in range(1, len(blocks), 3):
        n = int(blocks[i]); title = blocks[i+1].strip(); body = blocks[i+2]
        m = re.search(r"【题干】\s*(.*?)(?=\n【)", body, re.S)
        if m: add(out, source, "", n, m.group(1), title=title)

def parse_long(fn, out, source):
    for line in read(fn).splitlines():
        s = line.strip()
        m = re.match(r"^(\d{1,3})\.\s*(.+)$", s)
        if m and len(m.group(2)) > 30:
            add(out, source, "", int(m.group(1)), m.group(2))

def parse_three(fn, out, source):
    blocks = re.split(r"\n\s*面试题本\s*\n", read(fn))
    setno = 0
    for b in blocks:
        if not b.strip(): continue
        setno += 1
        lines = b.splitlines()
        starts = []
        for idx, l in enumerate(lines):
            if re.match(r"^\s*(第[一二三四五六七八九十]+题|[1-9][\.、．])", l):
                starts.append(idx)
        if not starts:
            continue
        starts.append(len(lines))
        qi = 0
        for k in range(len(starts)-1):
            chunk = "\n".join(lines[starts[k]:starts[k+1]])
            chunk = re.sub(r"^\s*(第[一二三四五六七八九十]+题|[1-9][\.、．])\s*、?\s*", "", chunk)
            if len(clean_stem(chunk)) > 8:
                qi += 1
                add(out, source, f"第{setno}套", qi, chunk)

def parse_mixed(fn, out, source):
    blocks = re.split(r"\n\s*面试题本\s*\n", read(fn))
    setno = 0
    for b in blocks:
        if not b.strip(): continue
        setno += 1
        parts = re.split(r"\n\s*(?=[1-9][\.、．]\s*\S)", b)
        for p in parts:
            p = p.strip()
            m = re.match(r"^([1-9])[\.、．]\s*(.+)$", p, re.S)
            if m and len(clean_stem(m.group(2))) > 30:
                add(out, source, f"第{setno}套", int(m.group(1)), m.group(2))

def parse_ideal(fn, out, source):
    blocks = re.split(r"\n\s*面试题本\s*\n", read(fn))
    setno = 0
    for b in blocks:
        if not b.strip(): continue
        setno += 1
        paras = [p.strip() for p in re.split(r"\n\s*\n", b) if p.strip()]
        paras = [re.sub(r"^[1-9][\.、．]\s*", "", p) for p in paras]
        paras = [p for p in paras if len(p) > 20]
        merged = []
        for p in paras:
            if merged and (p.startswith("①") or p.startswith("②") or p.startswith("③") or p.startswith("你会怎么") or p.startswith("请说明")):
                merged[-1] += "\n" + p
            else:
                merged.append(p)
        for i, q in enumerate(merged[:2], 1):
            add(out, source, f"第{setno}套", i, q)

def parse_ppt(fn, out, source):
    for line in read(fn).splitlines():
        s = line.strip()
        m = re.match(r"^题目[：:]\s*(.+)$", s)
        if m and len(m.group(1)) > 10:
            add(out, source, "课件例题", None, m.group(1))

out = []
print("社会现象", parse_social("社会现象题-李丹阳.txt", out, "社会现象题·李丹阳"))
print("观点态度", parse_qa("观点态度题-林春磊.txt", out, "观点态度题·林春磊"))
print("计划组织", parse_plan("计划组织题-张玉萍.txt", out, "计划组织题·张玉萍"))
print("人际关系", parse_plan("人际关系题-张美洁.txt", out, "人际关系题·张美洁"))
print("应急应变", parse_plan("应急应变题-曹鲁梦.txt", out, "应急应变题·曹鲁梦"))
parse_book("2026省考面试题本.txt", out, "2026省考面试题本")
parse_xinjiang("2026年新疆公务员面试真题.txt", out, "2026新疆公务员面试真题")
parse_provinces("面试真题-各个省份.txt", out, "面试真题·各个省份")
parse_bingtuan("观点态度15题-兵团.txt", out, "观点态度题·兵团15题")
parse_long("观点态度长字版题目.txt", out, "观点态度长字版")
parse_three("模拟-三道题.txt", out, "模拟·三道题")
parse_mixed("模拟-综合+计划.txt", out, "模拟·综合+计划")
parse_mixed("模拟-综合+人际.txt", out, "模拟·综合+人际")
parse_ideal("模拟-理想启示类.txt", out, "模拟·理想启示类")
parse_ppt("面试课件-李丹阳.txt", out, "面试课件·李丹阳")

for i, q in enumerate(out): q["id"] = "q%04d" % (i+1)
with open(os.path.join(BASE, "questions_raw.json"), "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, indent=1)
from collections import Counter
print("TOTAL", len(out))
print(Counter(q["source"] for q in out))
