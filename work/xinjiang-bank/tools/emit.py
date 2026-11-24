# -*- coding: utf-8 -*-
import json,os,csv
from collections import Counter,defaultdict
BASE="/Users/brason/Documents/Codex/2026-11-18/ni/work/xinjiang-bank"
OUT=os.path.join(BASE,"output"); os.makedirs(os.path.join(OUT,"分类清单"),exist_ok=True)
qs=json.load(open(os.path.join(BASE,"question-bank.json"),encoding="utf-8"))
meta=json.load(open(os.path.join(BASE,"meta.json"),encoding="utf-8"))
TYPES=[("analysis","综合分析"),("org","计划组织"),("people","人际关系"),("urgent","应急应变")]
src_counts=Counter(q["source"] for q in qs)

def count_type(t): return sum(1 for q in qs if q["type"]==t)
def subs(t): return Counter(q["subtype"] for q in qs if q["type"]==t)

L=[]
L.append("# 开口练题库·四大类型梳理\n")
L.append("生成日期：2026-11-23\n")
L.append(f"本清单把 20 份面试资料拆成单题，按**综合分析、计划组织、人际关系、应急应变**四类归口；只保留题面，不含参考答案。全量保留后共 **{len(qs)} 道**（已删去 {meta['dropped']} 道无图漫画/图片题，合并 3 组重复题和 1 道材料小问）。\n")
L.append("## 一、总量\n")
L.append("| 类型 | 题量 | 说明 |")
L.append("|---|---:|---|")
desc={"analysis":"社会现象、双观点、名言警句、漫画、政策理解",
"org":"调研、宣传、培训、活动、专项整治、方案选择、会议座谈",
"people":"同事协作、群众工作、领导沟通、亲友沟通",
"urgent":"现场处置、舆情应对、突发事件、执法冲突、多任务统筹"}
for t,label in TYPES: L.append(f"| {label} | {count_type(t)} | {desc[t]} |")
L.append(f"| **合计** | **{len(qs)}** | 已合并同源重复、拆并材料小问、删除无图题 |\n")

L.append("## 二、来源盘点\n")
L.append("| 原资料 | 入库题量 | 归口 | 处理说明 |")
L.append("|---|---:|---|---|")
src_note={
"社会现象题·李丹阳":"综合分析主库；PDF 与 DOCX 同源，取 DOCX",
"观点态度题·林春磊":"综合分析主库；短名言题保留原编号",
"观点态度题·兵团15题":"综合分析；2 题与林春磊重复，已合并并标注 alsoIn",
"观点态度长字版":"综合分析；双观点审题练习",
"计划组织题·张玉萍":"计划组织主库；第21—30题为“组织+应急”组合，按重点归计划组织",
"人际关系题·张美洁":"人际关系主库；PDF 同源未重复入库",
"应急应变题·曹鲁梦":"应急应变主库",
"2026省考面试题本":"混合卷；按套内题序人工校对（绝大多数为分析/计划/人际/应急各一题）",
"2026新疆公务员面试真题":"混合卷；逐题人工判定",
"面试真题·各个省份":"混合卷；逐套校对，合并了第11—12套被拆散的材料小问",
"模拟·三道题":"按“漫画分析+计划组织+人际关系”三题一组归口",
"模拟·综合+计划":"第一题综合分析；第二题组合题，按设问重点分入计划组织或应急应变",
"模拟·综合+人际":"综合分析+人际关系+方案选择",
"模拟·理想启示类":"综合分析+计划组织（含突发处置）",
"面试课件·李丹阳":"只收课件中明确标“题目：”的例子；2 道岗位匹配题暂归综合分析",
}
for s,n in src_counts.most_common():
    c=Counter(q["typeLabel"] for q in qs if q["source"]==s)
    typstr="、".join(f"{k}{c[k]}" for k in ("综合分析","计划组织","人际关系","应急应变") if c.get(k))
    L.append(f"| {s} | {n} | {typstr} | {src_note.get(s,'')} |")
L.append("\n未入库：`面试课件（李丹阳）.pptx` 的授课正文、`避免对策假大空.doc`（方法素材，不是题目）。\n")

L.append("## 三、与开口练现有分类的对应\n")
L.append("| 本次四类 | 开口练现有分类 id | 现名称 |")
L.append("|---|---|---|")
L.append("| 综合分析 | analysis | 综合分析 |")
L.append("| 计划组织 | org | 组织管理 |")
L.append("| 人际关系 | people | 人际沟通 |")
L.append("| 应急应变 | urgent | 应急应变 |")
L.append("\n现有题库里还有 `work`（工作实务）和 `career`（职业认知）两类；本次资料没有单独拆这两类，岗位匹配题暂归综合分析，工作实务题分散在计划组织/应急应变中。\n")

L.append("## 四、分类口径\n")
L.append("- **综合分析**：以“怎么看、怎么理解、什么启示、评价现象/观点/漫画/名言”为落点；材料分析、政策理解、双观点都归此类。")
L.append("- **计划组织**：以“怎么组织/开展/推进/调研/宣传/培训/整治/选方案”为落点。")
L.append("- **人际关系**：核心矛盾发生在同事、领导、群众、亲友之间，落点是沟通、劝说、协调、化解隔阂；“请现场模拟”按对话对象归入此类。")
L.append("- **应急应变**：核心是突发场景、现场秩序、舆情、事故、多任务排序；执法现场冲突即使涉及群众沟通，也优先归应急应变。")
L.append("- 一题只入一个主类；跨类信息写入 `notes`，便于后续在开口练里加标签而不重复建题。\n")

L.append("## 五、组合题怎么归的\n")
L.append(f"共有 {meta['combined_org']+meta['combined_urgent']} 道“计划组织+应急应变”组合题，按题目重点分主类：")
L.append(f"- **归计划组织 {meta['combined_org']} 道**：设问明确要求“请策划/组织本次活动，并应对突发情况”，或“你会怎么组织本次调研，同步化解问题”。计划是主任务，突发处置是附加要求。包括计划组织库第21—30题、模拟·理想启示类第2题、模拟·综合+计划第6/9套第2题。")
L.append(f"- **归应急应变 {meta['combined_urgent']} 道**：设问是“活动/调研/走访中出现这些问题，你会如何处理/处置/化解”，没有要求完整策划活动，重点是现场解决问题。主要是模拟·综合+计划其余13套的第2题。")
L.append("- 两类都在 `notes` 里标了“组合题”，后续如果要按“组合题”单独筛选，可以直接用这个字段。\n")

L.append("## 六、删掉的无图题\n")
L.append(f"共删除 **{meta['dropped']} 道**无法脱离图片作答的题（题干只写“结合漫画/图片”，原文档未带图）：\n")
for s in meta["dropped_stems"]: L.append(f"- {s}")
L.append("\n保留的漫画题还有 5 道，题干里自带画面描述，不依赖原图。\n")

L.append("## 七、重复与拆并\n")
L.append("- 已合并 3 组重复题：兵团 2 题与林春磊重复、各省卷 1 题重复；保留版本在 `alsoIn` 里可追溯。")
L.append("- 各省卷第11—12套原有三个小问被原文档拆成独立编号，已合并为一道材料题。")
L.append("- 三组同源文件（人际关系 PDF/DOCX、计划组织 PDF/DOC、社会现象 PDF/DOCX）只取一版。\n")

L.append("## 八、交付文件\n")
L.append("- `question-bank.json`：逐题结构化数据（id、类型、子类、题干、来源、备注、重复出处、组合题标记）。")
L.append("- `question-bank.csv`：表格版，方便筛选/导入。")
L.append("- `分类清单/综合分析.md`、`计划组织.md`、`人际关系.md`、`应急应变.md`：按子类分节的完整题面。")
L.append("- 本文件：总览与口径说明。\n")

L.append("## 九、题目结构示例\n")
L.append("```json")
example={k:qs[0].get(k) for k in ("id","index","type","typeLabel","subtype","stem","source","sourceLabel","notes","alsoIn","combined")}
L.append(json.dumps(example,ensure_ascii=False,indent=2))
L.append("```")
open(os.path.join(OUT,"题目梳理-总览.md"),"w",encoding="utf-8").write("\n".join(L))

# per-type
for t,label in TYPES:
    items=[q for q in qs if q["type"]==t]
    sc=Counter(q["subtype"] for q in items)
    M=[f"# {label}（{len(items)}题）\n",
       "> 来源与编号保留在原资料中；`xj****` 为本次入库编号。题干只保留题面，答案与思路解析未纳入。\n",
       "## 子类分布\n","| 子类 | 题量 |","|---|---:|"]
    for s,n in sc.most_common(): M.append(f"| {s} | {n} |")
    M.append("")
    for sub,_ in sc.most_common():
        group=[q for q in items if q["subtype"]==sub]
        M.append(f"## {sub}（{len(group)}题）\n")
        for q in group:
            M.append(f"**{q['id']}**　{q['stem'].replace(chr(10),chr(10)+'   ')}\n")
            M.append(f"> 来源：{q['sourceLabel']}")
            if q.get("alsoIn"):
                also="；".join(f"{a['source']}{('·'+a['section']) if a['section'] else ''}{('·第%d题'%a['number']) if isinstance(a['number'],int) else ''}" for a in q["alsoIn"])
                M.append(f"> 另见：{also}")
            if q.get("notes"): M.append(f"> 备注：{q['notes']}")
            M.append("")
    open(os.path.join(OUT,"分类清单",f"{label}.md"),"w",encoding="utf-8").write("\n".join(M))

with open(os.path.join(OUT,"question-bank.csv"),"w",encoding="utf-8-sig",newline="") as f:
    w=csv.writer(f)
    w.writerow(["编号","类型","子类","题干","来源","出处位置","备注","重复出处","组合题"])
    for q in qs:
        w.writerow([q["id"],q["typeLabel"],q["subtype"],q["stem"],q["source"],q["sourceLabel"],q.get("notes",""),
                    "；".join(str(a) for a in q.get("alsoIn",[])),"是" if q.get("combined") else ""])
json.dump(qs,open(os.path.join(OUT,"question-bank.json"),"w",encoding="utf-8"),ensure_ascii=False,indent=1)
print("emitted",len(qs))
