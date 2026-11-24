# -*- coding: utf-8 -*-
import json,re,os
BASE="/Users/brason/Documents/Codex/2026-11-18/ni/work/xinjiang-bank"
qs=json.load(open(os.path.join(BASE,"questions_raw.json"),encoding="utf-8"))

# ---------- manual overrides by raw id ----------
OV={
 # 2026 新疆真题
 "q0591":"analysis","q0592":"org","q0593":"urgent","q0594":"analysis","q0595":"analysis","q0596":"urgent",
 "q0597":"analysis","q0598":"org","q0599":"people","q0600":"analysis","q0601":"org","q0602":"people",
 "q0603":"analysis","q0604":"org","q0605":"people","q0606":"analysis","q0607":"org","q0608":"people",
 "q0609":"analysis","q0610":"org","q0611":"urgent","q0612":"analysis","q0613":"org","q0614":"people",
 "q0615":"analysis","q0616":"org","q0617":"urgent","q0618":"analysis","q0619":"org","q0620":"urgent",
 "q0621":"analysis","q0622":"org","q0623":"urgent","q0624":"analysis","q0625":"org","q0626":"urgent",
}

def has(s,*ks): return any(k in s for k in ks)
def count(s,ks): return sum(1 for k in ks if k in s)

ANAL=("谈谈你的看法","你怎么看","谈谈你的理解","你怎么理解","谈谈你的认识","谈谈你的启示","请分析","如何看待",
      "请评价","谈谈你的观点","谈谈你的想法","你有什么看法","有什么启示","起一个标题","谈谈你的思考","你赞同",
      "是否认同","谈谈你的启发","谈谈你的见解","分析产生","并提出解决","原因，并提出","谈谈对","看法和")
ORG=("怎么组织","如何组织","怎么开展","如何开展","怎么策划","如何策划","请你策划","如何推进","怎么推进",
     "如何统筹","怎么统筹","如何落实","怎么落实","如何实施","怎么实施","如何做好","重点做好哪些工作",
     "如何保障","怎么保障","如何优化","怎么优化","提出一份","提出...方案","如何整合","如何有效推进")
PEOPLE=("同事","领导","老同志","老王","老张","小李","小王","小赵","小陈","小刘","群众","居民","家长","商户",
        "摊主","游客","村民","沟通","劝说","现场模拟","请现场模拟","怎么办","怎么处理","如何化解","分歧",
        "矛盾","情绪","不配合","推诿","道歉","协作","配合","同事之间","劝说")
URG=("突发","突然","紧急","现场","发生","故障","舆情","投诉","围堵","争执","争吵","暴雨","起火","火情",
      "受伤","晕倒","中暑","黑屏","断电","断网","网络卡顿","拥堵","踩踏","上访","闹事","事故","立即","迅速",
      "失控","混乱","曝光","直播中","检查时","执法时","巡查时","报警","急救","食物中毒","腹泻","聚集","堵门")

def rule_type(q):
    s=q["stem"]
    a=count(s,ANAL)*3 + (3 if re.search(r"(谈谈|说说).{0,6}(看法|理解|认识|启示|思考|观点)",s) else 0)
    o=count(s,ORG)*3
    p=count(s,PEOPLE)*1.5
    u=count(s,URG)*2
    # explicit organization + incident = org primary
    if o>=3 and has(s,"组织","开展","策划","负责","推进","统筹") and u>=2 and has(s,"突发","应急","同时","并"):
        return "org","urgent"
    if a>=3 and o<3 and u<4: return "analysis",None
    if o>=3 and u<6: return "org",("urgent" if u>=2 else None)
    if u>=4: return "urgent",None
    if p>=3: return "people",None
    if o>=3: return "org",None
    if a>=3: return "analysis",None
    best=max((a,"analysis"),(o,"org"),(p,"people"),(u,"urgent"))
    return best[1],None

def rule_sub(t,s):
    if t=="analysis":
        if "漫画" in s: return "漫画"
        if re.match(r'^["“]',s) or has(s,"古语","名言","总书记","箴言","诗句"): return "名言警句"
        if has(s,"有人说","有人认为","也有观点","两种观点","观点一","观点二"): return "双观点"
        return "社会现象"
    if t=="org":
        if has(s,"三种方案","三套方案","方案一","四个方案","方案选择","选择哪种","选择哪套","请你从以下"): return "方案选择"
        if has(s,"调研","摸排","摸清","调查"): return "调研"
        if has(s,"培训","授课","讲座"): return "培训"
        if has(s,"宣传","宣讲","普法","科普","解读政策","政策解读"): return "宣传"
        if has(s,"整治","专项","排查","整改"): return "专项整治"
        if has(s,"会议","座谈","听证","推进会","协作会"): return "会议座谈"
        return "活动组织"
    if t=="people":
        if has(s,"领导","处长","局长","科长","主任"): return "领导沟通"
        if has(s,"群众","居民","村民","商户","摊主","游客","家长","老人"): return "群众工作"
        if has(s,"同事","老王","老张","小李","小王","小赵","小陈","小刘","搭档","团队","成员"): return "同事协作"
        if has(s,"亲戚","朋友","家人","同学"): return "亲友沟通"
        return "人际沟通"
    if t=="urgent":
        if has(s,"舆情","网络","直播","曝光","帖子","热搜","评论"): return "舆情应对"
        if has(s,"几件","多件","同时","排序","事项","安排"): return "多任务统筹"
        if has(s,"执法","商户","摊贩","违建","检查"): return "执法冲突"
        if has(s,"事故","受伤","起火","火情","暴雨","晕倒","中暑","踩踏","食物中毒","腹泻"): return "突发事件处置"
        return "现场处置"
    return ""

POS={
 "2026省考面试题本":{1:"analysis",2:"org",3:"people",4:"urgent"},
 "模拟·三道题":{1:"analysis",2:"org",3:"people"},
 "模拟·综合+计划":{1:"analysis",2:"org"},
 "模拟·综合+人际":{1:"analysis",2:"people",3:"org"},
 "模拟·理想启示类":{1:"analysis",2:"org"},
}
FIXED={
 "社会现象题·李丹阳":"analysis","观点态度题·林春磊":"analysis","观点态度题·兵团15题":"analysis",
 "观点态度长字版":"analysis","计划组织题·张玉萍":"org","人际关系题·张美洁":"people","应急应变题·曹鲁梦":"urgent",
}
for q in qs:
    t=None; tag=None
    if q["id"] in OV: t=OV[q["id"]]
    elif q["source"] in FIXED: t=FIXED[q["source"]]
    elif q["source"] in POS and isinstance(q["number"],int) and q["number"] in POS[q["source"]]:
        t=POS[q["source"]][q["number"]]
        if q["source"]=="模拟·综合+计划" and q["number"]==2: tag="urgent"
    else:
        t,tag=rule_type(q)
    q["type"]=t; q["type2"]=tag
    q["subtype"]=rule_sub(t,q["stem"])
    q["confidence"]="manual" if q["id"] in OV else ("position" if q["source"] in POS and isinstance(q["number"],int) and t==POS[q["source"]].get(q["number"]) else "rule")

json.dump(qs,open(os.path.join(BASE,"questions_classified.json"),"w",encoding="utf-8"),ensure_ascii=False,indent=1)
from collections import Counter
print(Counter(q["type"] for q in qs))
print("non-manual/position:",sum(1 for q in qs if q["confidence"]=="rule"))
for q in qs:
    if q["source"] in ("面试真题·各个省份","面试课件·李丹阳"):
        print(q["source"],q["number"],q["type"],q["subtype"],"::",q["stem"][:50])
