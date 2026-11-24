# -*- coding: utf-8 -*-
import json,os
BASE="/Users/brason/Documents/Codex/2026-11-18/ni/work/xinjiang-bank"
OUT=os.path.join(BASE,"output"); os.makedirs(os.path.join(OUT,"rubric-samples"),exist_ok=True)
qs=json.load(open(os.path.join(OUT,"question-bank.json"),encoding="utf-8"))
catalog=json.load(open(os.path.join(OUT,"catalog-bank.json"),encoding="utf-8"))
titles={q["id"]:q["title"] for q in catalog["questions"]}

def L(a,b,c):
    return {"0":"完整作答中未体现本项所考查的判断或行动。","1":a,"2":b,"3":c}

T={
"analysis":[
 {"id":"stance","skill":"reason","label":"立场与破题","description":"能否点明现象本质、明确态度。","levels":L("有表态，但停留在“有利有弊”“值得重视”等口号。","能点出现象的核心矛盾，态度基本明确。","既点明本质，又能区分主次、边界和适用条件。")},
 {"id":"analysis","skill":"reason","label":"分析维度","description":"能否从原因、影响、辩证关系等角度展开。","levels":L("只从一个角度泛泛而谈，或简单贴标签。","能从原因、影响、主体等至少两个角度分析。","多角度分析且能落到具体机制、主体或利益关系。")},
 {"id":"practice","skill":"execute","label":"联系实际","description":"能否结合基层、岗位或新疆实际。","levels":L("只讲道理，没有联系实际。","能结合基层工作或岗位职责举例。","例子具体、可核，能体现新疆/本地实际和岗位特点。")},
 {"id":"solution","skill":"execute","label":"对策与结构","description":"对策是否对应问题、可执行。","levels":L("对策空泛，或结构混乱。","对策能对应前述问题，分点较清楚。","对策有责任主体、步骤或闭环，收束有力。")},
],
"org":[
 {"id":"goal","skill":"prioritize","label":"目标与重点","description":"能否说明活动目标、抓住关键环节。","levels":L("未说明目标，或目标与题目无关。","说明目标，但关键环节抓得不准。","目标清楚，能分清主次并指出活动难点。")},
 {"id":"prepare","skill":"execute","label":"准备与资源","description":"人、财、物、时间、场地等安排是否落地。","levels":L("没有准备环节，或只列物资。","对人员、物资、时间、场地有基本安排。","资源安排贴合实际，能考虑双语、距离、农牧区等特点。")},
 {"id":"execute","skill":"execute","label":"实施与协调","description":"流程是否分阶段、分工是否明确。","levels":L("流程笼统，缺少可执行步骤。","能分阶段说明实施过程。","分工明确，内外协调顺畅，节点和责任清楚。")},
 {"id":"risk","skill":"verify","label":"风险与长效","description":"是否预判风险、做好收尾和长效巩固。","levels":L("没有风险预判和收尾安排。","提到风险或总结，但较笼统。","有具体预案、复盘安排和长效巩固办法。")},
],
"people":[
 {"id":"attitude","skill":"communicate","label":"态度与换位","description":"能否冷静看待、换位理解对方诉求。","levels":L("情绪化、推责，或直接给对方定性。","有基本表态，但缺少换位。","能理解对方诉求，同时守住工作原则。")},
 {"id":"cause","skill":"verify","label":"原因判断","description":"能否主动了解真实原因。","levels":L("未了解情况，凭主观判断。","愿意沟通，但原因分析较单一。","能区分分工、能力、情绪、现实困难等不同原因。")},
 {"id":"communicate","skill":"communicate","label":"沟通措施","description":"沟通方式和内容是否具体、得体。","levels":L("只说“我会沟通”，没有具体做法。","有具体沟通对象和内容。","能分情况处理，兼顾场合、语气和实际效果。")},
 {"id":"followup","skill":"execute","label":"后续改进","description":"能否修复关系、形成机制。","levels":L("没有后续安排。","有复盘或改进表态。","能落到分工、留痕、常态沟通等具体机制。")},
],
"urgent":[
 {"id":"priority","skill":"prioritize","label":"优先级与安全","description":"能否先保安全、控现场，分清轻重缓急。","levels":L("没有排序，或顺序明显不当。","能先处理最紧急的事项。","能说明排序理由，兼顾安全、舆情和后续工作。")},
 {"id":"onsite","skill":"execute","label":"现场处置","description":"现场措施是否具体、可执行。","levels":L("只有原则性表态，没有措施。","有基本处置步骤。","处置具体，能考虑次生风险和现场实际。")},
 {"id":"coordinate","skill":"communicate","label":"多方协调","description":"能否联动相关方、及时汇报。","levels":L("单打独斗，或不汇报。","提到向领导汇报或联系相关部门。","分工明确、信息同步，依法依规联动多方。")},
 {"id":"review","skill":"verify","label":"善后复盘","description":"是否做好安置、回复、整改和复盘。","levels":L("没有善后安排。","有安抚或回复安排。","有安置、回复、整改和复盘预案，能防止再发。")},
],
}
json.dump({"version":"bank.2026-11-23.1","templates":T},open(os.path.join(OUT,"rubric-templates.json"),"w",encoding="utf-8"),ensure_ascii=False,indent=1)

# two samples per type
chosen={}
for t in T:
    items=[q for q in qs if q["type"]==t]
    chosen[t]=[items[0],items[len(items)//2]]
for t,items in chosen.items():
    for q in items:
        rub={"questionId":q["id"],"version":q["id"]+".2026-11-23.1","template":t,
             "title":titles.get(q["id"],q["id"]),"question":q["stem"],"criteria":T[t]}
        json.dump(rub,open(os.path.join(OUT,"rubric-samples",q["id"]+".json"),"w",encoding="utf-8"),ensure_ascii=False,indent=1)
print("templates",len(T),"samples",sum(len(v) for v in chosen.values()))
for t,v in chosen.items(): print(t,[q["id"] for q in v])
