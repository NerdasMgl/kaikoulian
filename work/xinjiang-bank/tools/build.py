# -*- coding: utf-8 -*-
import json,re,os
from collections import OrderedDict
BASE="/Users/brason/Documents/Codex/2026-11-18/ni/work/xinjiang-bank"
qs=json.load(open(os.path.join(BASE,"questions_classified.json"),encoding="utf-8"))
byid={q["id"]:q for q in qs}

# ---- merge 第11/12套 sub-items into one question ----
base=byid["q0662"]
extra=[byid[k]["stem"] for k in ("q0663","q0664","q0665")]
merged_extra=[e.rstrip("。") for e in extra]
merged_extra[-1]=merged_extra[-1].replace("需求应该再去收集","需求。应该再去收集")
base["stem"]=base["stem"].rstrip("。")+"："+"；".join(merged_extra)+"。"
base["merged_from"]=["q0663","q0664","q0665"]
drop={"q0663","q0664","q0665"}

# ---- provincial set type sequences (in id order) ----
PROV_SEQ={
1:"AOPA",2:"APPU",3:"AOPU",4:"AAP",5:"APO",6:"APO",7:"AOP",8:"AAUU",9:"AOP",10:"AOP",
11:"AO",12:"P",13:"APO",14:"AUO",15:"AUU",16:"AOP",17:"AOP",18:"OU",19:"AOP",20:"AOPU",
21:"AUP",22:"AOP",23:"AOP",24:"AUU",25:"AOP",26:"AOU",27:"AOP",28:"AOU",29:"AOU",30:"AOP",
31:"AOU",32:"AOU",33:"AOP",34:"AOP",35:"AOA",36:"AOA",37:"AOA",38:"AOP",39:"AOU",40:"AOU",
41:"AOO",42:"AOP",43:"AOP",44:"AOP",45:"AOU",46:"AOU",47:"AOU",48:"AOP",49:"AOP",50:"AOP",
51:"AOU",52:"AOU",53:"AOP",54:"AOU",55:"AOU",56:"AOP",57:"AOP",58:"AOU",59:"AOP",60:"AOO",
61:"AOU",62:"AOU",63:"AOP",64:"AOU",65:"AOU",
}
MAP={"A":"analysis","O":"org","P":"people","U":"urgent"}
prov={}
for q in qs:
    if q["source"]=="面试真题·各个省份" and q["id"] not in drop:
        sec=int(q["section"].strip("第套"))
        prov.setdefault(sec,[]).append(q)
for sec,items in prov.items():
    seq=PROV_SEQ.get(sec,"")
    for i,q in enumerate(sorted(items,key=lambda x:x["id"])):
        if i<len(seq): q["type"]=MAP[seq[i]]; q["confidence"]="manual-set"

# ---- PPT ----
PPT={"q0993":"analysis","q0994":"analysis","q0995":"analysis","q0996":"analysis","q0997":"analysis",
     "q0998":"analysis","q0999":"org","q1000":"org","q1001":"org","q1002":"org","q1003":"people",
     "q1004":"people","q1005":"urgent","q1006":"people","q1007":"urgent","q1008":"urgent",
     "q1009":"urgent","q1010":"urgent","q1011":"analysis","q1012":"analysis","q1013":"analysis"}
for k,v in PPT.items():
    if k in byid: byid[k]["type"]=v; byid[k]["confidence"]="manual"

# ---- drop image-only questions with no usable text description ----
DROP_STARTS=(
 "请你为这幅漫画起一个标题","请你结合漫画内容","请你结合漫画，谈谈对基层工作的启示",
 "请你针对漫画反映的现象","漫画题，谈谈你的理解","请根据以下漫画，拟定一个标题",
 "结合漫画，谈谈你的理解。","请结合公职人员工作实际，谈谈你的启示。",
 "政府工作人员面对检查验收的情况的状态",
)
dropped=[]
for q in qs:
    if any(q["stem"].startswith(x) for x in DROP_STARTS):
        q["drop"]=True; dropped.append(q)

# ---- combined-question primary type by emphasis ----
for q in qs:
    if q["source"]=="模拟·综合+计划" and q["number"]==2:
        q["combined"]=True
        if q["section"] in ("第6套","第9套"):
            q["type"]="org"; q["combo"]="org"
        else:
            q["type"]="urgent"; q["combo"]="urgent"
    if q["source"]=="计划组织题·张玉萍" and isinstance(q["number"],int) and 21<=q["number"]<=30:
        q["combined"]=True; q["combo"]="org"
    if q["source"]=="模拟·理想启示类" and q["number"]==2:
        q["combined"]=True; q["combo"]="org"

# ---- dedupe exact/near (keep first by priority) ----
PRI={"社会现象题·李丹阳":1,"观点态度题·林春磊":2,"观点态度题·兵团15题":3,"观点态度长字版":4,
     "计划组织题·张玉萍":5,"人际关系题·张美洁":6,"应急应变题·曹鲁梦":7,"模拟·三道题":8,
     "模拟·综合+计划":9,"模拟·综合+人际":10,"模拟·理想启示类":11,"2026省考面试题本":12,
     "2026新疆公务员面试真题":13,"面试真题·各个省份":14,"面试课件·李丹阳":15}
def nkey(s):
    s=re.sub(r'[\s，。！？；：“”‘’、（）()《》<>,.!?;:"\'\[\]0-9A-Za-z]','',s)
    return s[:80]
groups=OrderedDict()
for q in sorted(qs,key=lambda x:(PRI.get(x["source"],99),x["id"])):
    k=nkey(q["stem"])
    if k in groups:
        groups[k]["alsoIn"].append({"source":q["source"],"section":q["section"],"number":q["number"]})
        q["drop"]=True
    else:
        q["alsoIn"]=[]; groups[k]=q
# provincial duplicate pair (same key) handled above; q0705 dropped
qs=[q for q in qs if q["id"] not in drop and not q.get("drop")]

# ---- subtype / labels ----
LABEL={"analysis":"综合分析","org":"计划组织","people":"人际关系","urgent":"应急应变"}
def sub(q):
    t=q["type"]; s=q["stem"]; src=q["source"]
    if t=="analysis":
        if "漫画" in s: return "漫画"
        if src.startswith("社会现象"): return "社会现象"
        if src.startswith("观点态度") or "长字版" in src:
            if (s.startswith('"') or s.startswith('“')) and len(s)<80: return "名言警句"
            return "观点辨析"
        if (s.startswith('"') or s.startswith('“')) and len(s)<80: return "名言警句"
        if any(k in s for k in ("古语云","名言","箴言","总书记说","总书记强调","诗句")) and len(s)<160: return "名言警句"
        if any(k in s for k in ("有人说","有人认为","也有观点","两种观点","观点一","观点二","你赞同")): return "观点辨析"
        return "社会现象"
    if t=="org":
        if any(k in s for k in ("三种方案","三套方案","方案一","四个方案","选择哪","选择哪种","选择哪套","请你从以下")): return "方案选择"
        if any(k in s for k in ("调研","摸排","摸清","调查")): return "调研"
        if any(k in s for k in ("培训","授课","讲座")): return "培训"
        if any(k in s for k in ("宣传","宣讲","普法","科普","政策解读")): return "宣传"
        if any(k in s for k in ("整治","专项","排查","整改","督查")): return "专项整治"
        if any(k in s for k in ("会议","座谈","听证","推进会","协作会")): return "会议座谈"
        return "活动组织"
    if t=="people":
        if any(k in s for k in ("同事","老王","老张","小李","小王","小赵","小陈","小刘","搭档","团队","成员","部门")):
            return "同事协作"
        if any(k in s for k in ("群众","居民","村民","商户","摊主","游客","家长","老人","大爷","大娘","乘客","店主","业主","顾客")):
            return "群众工作"
        if any(k in s for k in ("领导","处长","局长","科长","主任")): return "领导沟通"
        if any(k in s for k in ("亲戚","朋友","家人","同学")): return "亲友沟通"
        return "人际沟通"
    if t=="urgent":
        if any(k in s for k in ("几件","多件","几项","事项","排序","合理安排","同时处理","（1）","(1)")) and any(k in s for k in ("安排","处理","排序","事项","完成","负责")):
            return "多任务统筹"
        if any(k in s for k in ("事故","受伤","起火","火情","暴雨","晕倒","中暑","踩踏","食物中毒","腹泻","山洪","供水","停电","被困")):
            return "突发事件处置"
        if any(k in s for k in ("舆情","网上","网络","视频","直播","曝光","帖子","热搜","评论","舆论","传播")) and not any(k in s for k in ("现场","受伤","围堵","冲突")):
            return "舆情应对"
        if any(k in s for k in ("执法","商户","摊贩","违建","检查","巡查")): return "执法冲突"
        return "现场处置"
    return "其他"
for q in qs:
    if q["source"]=="计划组织题·张玉萍" and isinstance(q["number"],int) and 21<=q["number"]<=30:
        q["type2"]="urgent"
    q["stem"]=re.sub(r"[\\、]+$","",q["stem"]).strip()
    q["stem"]=q["stem"].replace("？、","？")
    q["typeLabel"]=LABEL[q["type"]]
    q["subtype"]=sub(q)
    parts=[]
    if q["section"]: parts.append(q["section"])
    if isinstance(q["number"],int): parts.append("第%d题"%q["number"])
    q["sourceLabel"]=q["source"]+("·"+"·".join(parts) if parts else "")
    q["notes"]=""
    if "漫画" in q["stem"] and len(q["stem"])<45: q["notes"]="原题为漫画/图片题，题干未含图。"
    if q.get("merged_from"): q["notes"]=(q["notes"]+" 原资料第2题分列三个小问，已合并为一道材料题。").strip()
    if q["source"]=="面试课件·李丹阳" and q["stem"].startswith(("请谈谈你的优点和缺点","很多人不愿意来新疆")): q["notes"]=(q["notes"]+" 课件中的岗位匹配示例，按综合分析归类。").strip()
    if q["stem"].endswith("思路"): q["notes"]=(q["notes"]+" 原题结尾疑似截断，已按现有题面保留。").strip()
    if q.get("combined"):
        q["notes"]=(q["notes"]+(" 组合题：以活动组织为主，含突发处置。" if q.get("combo")=="org" else " 组合题：以突发问题处置为主。")).strip()

# ---- renumber and output ----
order={"analysis":0,"org":1,"people":2,"urgent":3}
qs.sort(key=lambda q:(order[q["type"]], q["source"], str(q["section"]), q["number"] if isinstance(q["number"],int) else 0, q["id"]))
for i,q in enumerate(qs,1):
    q["id"]="xj%04d"%i
    q["index"]=i
json.dump(qs,open(os.path.join(BASE,"question-bank.json"),"w",encoding="utf-8"),ensure_ascii=False,indent=1)
from collections import Counter
print("total",len(qs))
print(Counter(q["type"] for q in qs))
print(Counter((q["type"],q["subtype"]) for q in qs))
json.dump({"count":len(qs),"dropped":len(dropped),"dropped_stems":[q["stem"] for q in dropped],
           "combined_org":sum(1 for q in qs if q.get("combined") and q.get("combo")=="org"),
           "combined_urgent":sum(1 for q in qs if q.get("combined") and q.get("combo")=="urgent")},
          open(os.path.join(BASE,"meta.json"),"w"),ensure_ascii=False,indent=1)
