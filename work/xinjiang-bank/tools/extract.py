# -*- coding: utf-8 -*-
import json, re, os, hashlib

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
    s = re.sub(r"\s+", "", s)  # Chinese stems: collapse all whitespace for stable compare
    return s.strip()

def add(out, source, section, number, stem, **kw):
    stem = clean_stem(stem)
    if len(stem) < 8:
        return
    out.append(dict(source=source, section=section, number=number, stem=stem, **kw))

# ---------- 社会现象 100 ----------
def parse_social(fn, out, source):
    lines = read(fn).splitlines()
    expected = 1
    for line in lines:
        m = re.match(r"^(\d{1,3})[、\.．]\s*(.+)$", line.strip())
        if not m: continue
        n = int(m.group(1)); text = m.group(2).strip()
        if n != expected: continue
        if len(text) < 60: continue
        if "•••" in text or "……" in text: continue
        add(out, source, "", n, text)
        expected += 1
        if expected > 100: break

# ---------- 观点态度 林春磊 90 ----------
def parse_attitude(fn, out, source):
    lines = read(fn).splitlines()
    expected = 1; section = ""; buf = []; started = False
    for line in lines:
        s = line.strip()
        if re.match(r"^[一二三四五六七八九十]+、", s):
            section = s
        m = re.match(r"^(\d{1,3})[、\.．]\s*(.+)$", s)
        if m and int(m.group(1)) == expected and "•" not in m.group(2) and len(m.group(2)) > 20:
            if started and buf:
                add(out, source, section, expected-1, "\n".join(buf))
            buf = [m.group(2)]
            started = True
            expected += 1
        elif started:
            if s.startswith("人民日报答题") or s.startswith("答题：") or s.startswith("思维导图"):
                if buf:
                    add(out, source, section, expected-1, "\n".join(buf))
                buf = []; started = False
            elif s and not s.startswith("—"):
                # only continuation if question hasn't been closed
                if len(buf) < 4:
                    buf.append(s)
    if started and buf:
        add(out, source, section, expected-1, "\n".join(buf))

# ---------- 计划组织 60 ----------
def parse_plan(fn, out, source):
    lines = read(fn).splitlines()
    expected = 1; section = ""; buf = []; started = False
    for line in lines:
        s = line.strip()
        if re.match(r"^[一二三四五六七八九十]+、", s):
            section = s
        m = re.match(r"^(\d{1,3})[\.、．]\s*(.+)$", s)
        if m and int(m.group(1)) == expected and len(m.group(2)) > 10:
            if started and buf:
                add(out, source, section, expected-1, "\n".join(buf))
            buf = [m.group(2)]; started = True; expected += 1
        elif started:
            if s.startswith("问鼎答题"):
                add(out, source, section, expected-1, "\n".join(buf))
                buf = []; started = False
            elif s and not s.startswith("思路解析") and len(buf) < 20:
                buf.append(s)
    if started and buf:
        add(out, source, section, expected-1, "\n".join(buf))

# ---------- 人际关系 50 / 应急 50 ----------
def parse_qa(fn, out, source, limit=60):
    lines = read(fn).splitlines()
    expected = 1; section = ""; buf = []; started = False
    for line in lines:
        s = line.strip()
        if re.match(r"^[一二三四五六七八九十]+、", s):
            section = s
        m = re.match(r"^(\d{1,3})[\.、．]\s*(.+)$", s)
        if m and int(m.group(1)) == expected and len(m.group(2)) > 10:
            if started and buf:
                add(out, source, section, expected-1, "\n".join(buf))
            buf = [m.group(2)]; started = True; expected += 1
        elif started:
            if s.startswith("问鼎答题"):
                add(out, source, section, expected-1, "\n".join(buf))
                buf = []; started = False
            elif s and not s.startswith("举一反三") and len(buf) < 30:
                buf.append(s)
    if started and buf:
        add(out, source, section, expected-1, "\n".join(buf))

# ---------- 省考题本 ----------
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
                if buf:
                    add(out, source, f"第{setno}套", num, buf)
                num = int(m.group(1)); buf = m.group(2)
            elif buf:
                buf += s
        if buf:
            add(out, source, f"第{setno}套", num, buf)

# ---------- 新疆真题 ----------
def parse_xinjiang(fn, out, source):
    lines = read(fn).splitlines()
    setname = ""; buf = []; num = None
    def flush():
        nonlocal buf, num
        if buf and num is not None:
            add(out, source, setname, num, "\n".join(buf))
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
            if s and not s.startswith("===="):
                buf.append(s)
    flush()

# ---------- 各省真题 ----------
def parse_provinces(fn, out, source):
    lines = read(fn).splitlines()
    buf = []; num = None; setno = 0; expect = 1
    def flush():
        nonlocal buf, num
        if buf and num is not None:
            add(out, source, f"第{setno}套", num, "\n".join(buf))
        buf = []; num = None
    for line in lines:
        s = line.strip()
        m = re.match(r"^(\d{1,2})[、\.．]\s*(.+)$", s)
        if m:
            n = int(m.group(1))
            if n == 1 and (num is not None):
                flush(); setno += 1; expect = 2
            elif num is None:
                setno += 1; expect = n + 1
            if n != expect and num is None:
                pass
            flush(); num = n; buf = [m.group(2)]
            if n == 1: expect = 2
        elif buf:
            if s and not s.startswith("===="):
                buf.append(s)
    flush()

# ---------- 兵团 10/15 ----------
def parse_bingtuan(fn, out, source):
    text = read(fn)
    blocks = re.split(r"^## 第(\d+)题｜(.+)$", text, flags=re.M)
    # blocks: [pre, n1, title1, body1, n2, title2, body2...]
    for i in range(1, len(blocks), 3):
        n = int(blocks[i]); title = blocks[i+1].strip(); body = blocks[i+2]
        m = re.search(r"【题干】\s*(.*?)(?=\n【)", body, re.S)
        if m:
            add(out, source, "", n, m.group(1), title=title)

# ---------- 长字版 ----------
def parse_long(fn, out, source):
    for line in read(fn).splitlines():
        s = line.strip()
        m = re.match(r"^(\d{1,3})\.\s*(.+)$", s)
        if m and len(m.group(2)) > 60:
            add(out, source, "", int(m.group(1)), m.group(2))

# ---------- 模拟三道题 ----------
def parse_three(fn, out, source):
    blocks = re.split(r"\n\s*面试题本\s*\n", read(fn))
    setno = 0
    for b in blocks:
        if not b.strip(): continue
        setno += 1
        parts = re.split(r"\n\s*(?:第[一二三四五六七八九十]+题、?|[1-9][\.、．])\s*", b)
        # first part is junk before numbering
        qs = [p.strip() for p in parts[1:] if p.strip()]
        for i, q in enumerate(qs, 1):
            add(out, source, f"第{setno}套", i, q)

# ---------- 模拟 综合+计划 / 综合+人际 ----------
def parse_mixed(fn, out, source):
    blocks = re.split(r"\n\s*面试题本\s*\n", read(fn))
    setno = 0
    for b in blocks:
        if not b.strip(): continue
        setno += 1
        # split at numbered paragraph starts (1. / 2、)
        parts = re.split(r"\n\s*(?=[1-9][\.、．]\s*\S)", b)
        qs = []
        for p in parts:
            p = p.strip()
            m = re.match(r"^([1-9])[\.、．]\s*(.+)$", p, re.S)
            if m and len(m.group(2)) > 30:
                qs.append((int(m.group(1)), m.group(2)))
        for n, q in qs:
            add(out, source, f"第{setno}套", n, q)

# ---------- 理想启示 ----------
def parse_ideal(fn, out, source):
    blocks = re.split(r"\n\s*面试题本\s*\n", read(fn))
    setno = 0
    for b in blocks:
        if not b.strip(): continue
        setno += 1
        paras = [p.strip() for p in re.split(r"\n\s*\n", b) if p.strip()]
        paras = [re.sub(r"^[1-9][\.、．]\s*", "", p) for p in paras]
        paras = [p for p in paras if len(p) > 20]
        # merge continuation lines that are part of the same paragraph
        merged = []
        for p in paras:
            if merged and (p.startswith("①") or p.startswith("②") or p.startswith("③") or p.startswith("你会怎么") or p.startswith("请说明")):
                merged[-1] += "\n" + p
            elif merged and len(p) < 20:
                merged[-1] += p
            else:
                merged.append(p)
        for i, q in enumerate(merged[:2], 1):
            add(out, source, f"第{setno}套", i, q)

# ---------- PPT 题目 ----------
def parse_ppt(fn, out, source):
    for line in read(fn).splitlines():
        s = line.strip()
        m = re.match(r"^题目[：:]\s*(.+)$", s)
        if m and len(m.group(1)) > 10:
            add(out, source, "课件例题", None, m.group(1))

out = []
parse_social("社会现象题-李丹阳.txt", out, "社会现象题·李丹阳")
parse_attitude("观点态度题-林春磊.txt", out, "观点态度题·林春磊")
parse_plan("计划组织题-张玉萍.txt", out, "计划组织题·张玉萍")
parse_qa("人际关系题-张美洁.txt", out, "人际关系题·张美洁")
parse_qa("应急应变题-曹鲁梦.txt", out, "应急应变题·曹鲁梦")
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

for i, q in enumerate(out):
    q["id"] = "q%04d" % (i+1)

with open(os.path.join(BASE, "questions_raw.json"), "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, indent=1)

from collections import Counter
print("total", len(out))
print(Counter(q["source"] for q in out))
