# -*- coding: utf-8 -*-
import json,re,os
from collections import OrderedDict,Counter
BASE="/Users/brason/Documents/Codex/2026-11-18/ni/work/xinjiang-bank"
qs=json.load(open(os.path.join(BASE,"output","question-bank.json"),encoding="utf-8"))

GENERIC={"调研","培训","宣传","会议","材料","政策落实","基层治理","群众工作","考核","台账","报表","执法","舆情","信访","工作笔记","基层工作","城市管理","人才","养老","就业","教育","医疗","社区","乡村"}
STOP_Q={"00后","两委","一把手","三项","四个","五个","六项","第一","第二","第三","一方面","另一方面","新疆发布","吸住","绑架","有形","无形"}
KW=["基层减负","形式主义","民族团结","乡村振兴","基层治理","城市治理","基层工作","营商环境","政务服务","政务终端","自助终端","数字政务","智慧社区","养老服务","养老诈骗","养老","就业","教育","医疗","食品安全","垃圾分类","电动车","反诈","诈骗","消费","文旅","网红","直播带货","短视频","人工智能","AI","数据安全","人才引进","人才","物业","停车难","停车","加装电梯","电梯","生态保护","环保","文明执法","柔性执法","执法","舆情","信访","矛盾调解","政绩观","调研","培训","宣传","应急","消防","防汛","地质灾害","交通安全","社区治理","乡村产业","助农","农产品","电商","返乡创业","返乡","大学生","青年","老年人","儿童","残疾人","新就业形态","外卖骑手","快递","灵活就业","预制菜","研学","国潮","情绪价值","躺平","内卷","加班","考核","台账","报表","政策落实","惠民政策","补贴","医保","社保","公积金","户籍","审批","办不成事","接诉即办","枫桥经验","网格化","网格员","驻村","驻村干部","兵团","援疆","文化润疆","双碳","低空经济","新质生产力","民营经济","中小微企业","个体工商户","地摊经济","夜经济","银发经济","冰雪经济","演唱会","博物馆","非遗","老字号","城市更新","老旧小区","口袋公园","适老化","生育","托育","双减","家校","校园安全","心理健康","网络暴力","谣言","算法","隐私","平台经济","虚假宣传","消费者权益","预付卡","家政","装修","物业费","业委会","群租房","自建房","违建","占道经营","流动摊贩","噪音","犬只","高空抛物","充电桩","飞线充电","火灾","燃气","液化气","山洪","溺水","交通事故","春运","公交","地铁","静音车厢","共享单车","停车难","文明执法","首违不罚","人民调解","普法","未成年人保护","反邪教","禁毒","网络安全","电信诈骗","非法集资","保健品","旅游","景区","民宿","农家乐","导游","露营","野景点","打卡","流量","自媒体","政务新媒体","政务公开","跨省通办","一网通办","好差评","窗口服务","延时服务","志愿服务","文明实践","结亲","村BA","村超","广场舞","农家书屋","文化大院","移风易俗","高价彩礼","村规民约","红白理事会","积分制","社区工作者","村干部","选调生","三支一扶","西部计划","集体经济","三资","合作社","土地流转","耕地保护","粮食安全","高标准农田","灌溉","种粮补贴","农业保险","农技推广","林果","畜牧","防疫","转场","牧民","棉农","果农","禁渔","秸秆","焚烧","农膜","化肥","农药","改厕","污水","人居环境","厕所革命","快递进村","电商助农","消费帮扶","对口援疆","兵地融合","中华民族共同体意识","辅警","救人","工作笔记","城市管理"]
KW=sorted(set(KW),key=len,reverse=True)
LEAD=re.compile(r"^(当前|近年来|近几年|现在|如今|当下|为了|为|有人说|有人认为|单位|社区|乡镇|某地|多地|你|领导安排你|领导让你|假如你是|作为|近日|近期|在)")

def title_of(q):
    s=q["stem"]
    for m in re.finditer(r"“([^”]{2,10})”",s):
        c=m.group(1).strip()
        if c in STOP_Q or "，" in c or len(c)<2: continue
        return c
    hits=[]
    for k in KW:
        m=re.search(re.escape(k),s)
        if m: hits.append((m.start(),-len(k),k))
    hits.sort()
    ks=[]
    for _,_,k in hits:
        if k in GENERIC: continue
        if any(k in x or x in k for x in ks): continue
        ks.append(k)
        if len(ks)>=2: break
    if ks:
        t="·".join(ks)
        return t if len(t)<=18 else ks[0]
    t=LEAD.sub("",s)
    parts=[p for p in re.split(r"[，。；：？！]",t) if p.strip()]
    c=parts[0] if parts else s
    c=re.sub(r"^(要|将|计划|准备|组织|开展|进行|关于|对于)","",c).strip("，。；：？！“” ")
    if len(c)>14: c=c[:14]
    c=c or q["subtype"]
    if len(c)<=12 and q["subtype"] not in c:
        return q["subtype"]+"·"+c
    return c

def paragraphs_of(stem):
    if len(stem)<=110: return [stem]
    idxs=[m.start() for m in re.finditer("。",stem)]
    if not idxs: return [stem]
    target=len(stem)*0.55
    k=min(idxs,key=lambda i:abs(i-target))
    if 40<k<len(stem)-30: return [stem[:k+1],stem[k+1:]]
    return [stem]

TOPIC={
"社会现象":("social","社会现象"),"观点辨析":("viewpoint","观点辨析"),"名言警句":("quote","名言警句"),"漫画":("cartoon","漫画"),
"宣传":("publicity","宣传"),"活动组织":("activity","活动组织"),"调研":("research","调研"),"培训":("training","培训"),
"专项整治":("rectification","专项整治"),"方案选择":("option","方案选择"),"会议座谈":("meeting","会议座谈"),
"同事协作":("colleague","同事协作"),"群众工作":("masses","群众工作"),"人际沟通":("communication","人际沟通"),
"领导沟通":("leader","领导沟通"),"亲友沟通":("family","亲友沟通"),
"现场处置":("onsite","现场处置"),"舆情应对":("opinion","舆情应对"),"突发事件处置":("incident","突发事件处置"),
"执法冲突":("enforcement","执法冲突"),"多任务统筹":("multitask","多任务统筹"),
}
CATS=[{"id":"analysis","label":"综合分析"},{"id":"org","label":"组织管理"},{"id":"people","label":"人际沟通"},{"id":"urgent","label":"应急应变"}]

out=[]
for q in qs:
    tid=q["id"]
    out.append({
      "id":tid,
      "title":q["typeLabel"]+"%03d"%(len(out)+1),
      "suggestedTitle":title_of(q),
      "titleAuto":True,
      "categories":[q["type"]],
      "paragraphs":paragraphs_of(q["stem"]),
      "source":{"label":q["sourceLabel"],"note":"按公开资料/考生回忆版整理；题干只保留题面。"},
      "tags":[q["subtype"]]+(["组合题"] if q.get("combined") else [])+(["新疆专项"] if "新疆" in q["source"] or "兵团" in q["source"] else []),
      "meta":{"typeLabel":q["typeLabel"],"subtype":q["subtype"],"bankId":tid,"notes":q.get("notes","")}
    })

groups={c["id"]:OrderedDict() for c in CATS}
for q in out:
    t=q["categories"][0]
    st=q["meta"]["subtype"]
    key,label=TOPIC.get(st,(re.sub(r"\W","",st) or "other",st))
    groups[t].setdefault((key,label),[]).append(q["id"])

gout={}
for t in groups:
    gout[t]=[[k[0],k[1]]+v for k,v in groups[t].items()]

catalog=[]
byid={q["id"]:q for q in out}
for c in CATS:
    topics=[]
    for row in gout.get(c["id"],[]):
        ids=row[2:]
        topics.append({"id":row[0],"label":row[1],"questions":[byid[i] for i in ids],"count":len(ids)})
    distinct={q["id"] for tp in topics for q in tp["questions"]}
    catalog.append({**c,"topics":topics,"count":len(distinct)})

data={"categories":CATS,"questions":out,"groups":gout,"catalog":catalog,
      "stats":{"total":len(out),"byType":dict(Counter(q["categories"][0] for q in out))}}
json.dump(data,open(os.path.join(BASE,"output","catalog-bank.json"),"w",encoding="utf-8"),ensure_ascii=False,indent=1)
with open(os.path.join(BASE,"output","catalog-bank.js"),"w",encoding="utf-8") as f:
    f.write("(() => {\n'use strict';\n")
    f.write("const data = "+json.dumps(data,ensure_ascii=False,separators=(",",":")) + ";\n")
    f.write("window.ginkgoBankCatalog = data.catalog;\n")
    f.write("window.ginkgoBankQuestions = new Map(data.questions.map(q => [q.id, q]));\n")
    f.write("window.ginkgoBankData = data;\n")
    f.write("})();\n")
print("catalog",len(out),Counter(q["categories"][0] for q in out))
print("sample titles:")
for q in out[:15]: print(" ",q["id"],q["title"],"::",q["paragraphs"][0][:40])
