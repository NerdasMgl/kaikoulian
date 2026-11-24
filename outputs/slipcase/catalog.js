(() => {
'use strict';
const categories = [
  { id: "org", label: "组织管理" },
  { id: "analysis", label: "综合分析" },
  { id: "work", label: "工作实务" },
  { id: "people", label: "人际沟通" },
  { id: "urgent", label: "应急应变" },
  { id: "career", label: "职业认知" }
];

function recalledSource(label, url, note = "根据公开的考生回忆整理，题意经转述。") {
  return { label, url, note };
}

const questions = [
  {
    id: "tax-trade-in", title: "以旧换新补贴调研", categories: ["org", "analysis"],
    paragraphs: [
      "对照材料，汽车、家电和数码产品的以旧换新补贴，从2025年到2026年发生了哪些变化？体现了怎样的政策导向？",
      "如果由你带队调研补贴落实的效果，除了发问卷、开座谈会，你会用哪些新办法？具体怎样开展？"
    ],
    material: {
      title: "以旧换新补贴对照表",
      columns: ["产品", "2025年", "2026年"],
      rows: [
        ["汽车", "按辆定额。新能源车有1万元、1.5万元两档，燃油车为3000至8000元。", "按成交价计算。新能源车为8%至12%，燃油车为5%至8%，补贴设上限。"],
        ["家电", "空调、冰箱、洗衣机等按品类定额，每台200至1500元。", "补贴为购新家电售价的5%至10%，节能家电另有2%的补贴。"],
        ["数码智能产品", "手机每部300至1000元，平板、电脑每台500至1500元。", "按新品售价的6%至10%补贴。绿色环保或高端智能机型的补贴比例上浮2%。"]
      ],
      note: "表中数字按这份考生回忆材料转述，供本题比较。不同回忆版本的细节有出入，实际补贴请以相应年度的正式政策为准。"
    },
    source: {
      label: "2026.03.16 · 国考税务 · 第2题",
      url: "https://15386.cn/a/462771.html",
      note: "按同时要求比较政策、设计调研的回忆版整理。表格取自这一版，其他回忆资料对补贴细节的记载有所不同。",
      altLabel: "对照另一份考生回忆", altUrl: "https://www.cgzj.com/examinfo/5590.cshtml"
    }
  },
  {
    id: "peak-parking", title: "旅游旺季的免费车位", categories: ["org"],
    paragraphs: [
      "甲市在旅游旺季免费开放了一万个车位，当地消费随之增长。你所在的乙市想了解，这个做法在本地是否行得通。",
      "这次调研你打算怎么做？要重点了解哪些情况？"
    ],
    source: recalledSource("2026.04.25 · 黑龙江县乡岗 · 第2题", "https://www.gwysydw.com/ms/dqgwy/news_258461.html")
  },
  {
    id: "village-run", title: "在乡镇办一场村跑", categories: ["org"],
    paragraphs: [
      "为了丰富村民的文化生活，单位准备在乡镇办一场迷你马拉松，也就是大家说的“村跑”。",
      "你觉得办好这场活动，最需要抓住哪些环节？你会怎样组织？"
    ],
    source: recalledSource("2026.05.13 · 陕西宝鸡综合岗 · 第3题", "https://www.gwysydw.com/ms/dqgwy/news_258729.html")
  },
  {
    id: "village-wall", title: "村里的解忧墙", categories: ["analysis"],
    paragraphs: [
      "村里设了一面“解忧墙”。村民把难处写在卡片上贴出来，村干部各自认领职责范围内的事。村民对结果满意，就把卡片取走。",
      "有人赞成这种做法，也有人表示怀疑。你怎么看？"
    ],
    source: recalledSource("2026.04.26 · 黑龙江县乡岗 · 第1题", "https://www.gwysydw.com/ms/dqgwy/news_258463.html")
  },
  {
    id: "smart-glasses", title: "同一副智能眼镜", categories: ["analysis"],
    paragraphs: [
      "智能眼镜等人工智能设备可以帮助视障人士安全出行，也有人利用这类眼镜偷拍，侵害他人隐私。",
      "请围绕创新、便利、规范、安全这四个词，谈谈你的看法。"
    ],
    source: recalledSource("2026.06.27 · 四川补录综合岗 · 第1题", "https://www.gwysydw.com/ms/dqgwy/news_259969.html")
  },
  {
    id: "canteen-conversion", title: "车棚能否改成社区食堂", categories: ["work"],
    paragraphs: [
      "小区准备把闲置车棚改成社区食堂。居民担心做饭的油烟和用餐时的噪声扰民，也担心停车的地方会更少。",
      "你会怎么解决这些问题？"
    ],
    source: recalledSource("2026.05.23 · 北京朝阳补录 · 第4题", "https://www.gwysydw.com/ms/dqgwy/news_259170.html")
  },
  {
    id: "railway-pets", title: "让铁路宠物托运更顺畅", categories: ["work"],
    paragraphs: [
      "铁路推出宠物托运服务后，有人担心附近乘客对宠物过敏，也有人反映进站手续繁琐，宠物还有走失的情况。",
      "如果你是工作人员，会从哪些地方着手改进？"
    ],
    source: recalledSource("2026.05.25 · 辽宁省考下午场 · 第3题", "https://www.gwysydw.com/ms/dqgwy/news_259164.html")
  },
  {
    id: "village-square", title: "村里的文化广场用不起来", categories: ["work"],
    paragraphs: [
      "村民反映，文化广场有些设施已经坏了，有些虽然好看，却用不上。村里打算一起改造，换成大家真正用得着、也好看的设施。",
      "你是驻村第一书记，会怎样把这件事办好？"
    ],
    source: recalledSource("2026.04.25 · 河南县乡岗 · 第3题", "https://www.gwysydw.com/ms/dqgwy/news_258431.html")
  },
  {
    id: "mentor-workload", title: "怎样和带教同事谈分工", categories: ["people"],
    paragraphs: [
      "老周负责带你。他热心能干，经常主动多接任务，再把其中一部分交给你。你已经忙到影响工作质量，他却觉得你不够积极。",
      "你会怎样和老周谈这件事？"
    ],
    source: recalledSource("2026.05.23 · 北京朝阳补录 · 第3题", "https://www.gwysydw.com/ms/dqgwy/news_259171.html")
  },
  {
    id: "blocked-lane", title: "劝一位业主挪车", categories: ["people"],
    paragraphs: [
      "小区一位业主把车停在公共车道。工作人员上门后，他解释，家里老人生病，把车停近些是为了照顾老人。",
      "你是社区工作人员，请站起来，现场模拟怎样劝他主动挪车。"
    ],
    source: recalledSource("2026.05.24 · 内蒙古区考下午场 · 第2题", "https://www.gwysydw.com/ms/dqgwy/news_259158.html")
  },
  {
    id: "heritage-shelf", title: "景区想撤下非遗展品", categories: ["people"],
    paragraphs: [
      "你是文旅局工作人员。一处重点景区陈列了非遗产品，但展示效果不理想，景区准备撤掉这些产品。",
      "你会怎样和景区方面沟通？"
    ],
    source: recalledSource("2026.04.27 · 河南省市岗 · 第2题", "https://www.gwysydw.com/ms/dqgwy/news_258555.html")
  },
  {
    id: "storm-evacuation", title: "山洪风险下的转移", categories: ["urgent"],
    paragraphs: [
      "暴雨可能引发山洪，现场正在转移群众。有人要先把牲畜带走，有人觉得危险不大、拒绝撤离，还有村民因行动不便而不愿走。",
      "面对这几种情况，你会怎样处理？"
    ],
    source: recalledSource("2026.05.13 · 陕西宝鸡下午场 · 第3题", "https://www.gwysydw.com/ms/dqgwy/news_258735.html")
  },
  {
    id: "heritage-stream", title: "非遗直播遭遇抄袭质疑", categories: ["urgent"],
    paragraphs: [
      "省文旅厅的非遗公益直播正在进行。网友质疑内容陈旧、涉嫌抄袭，主播解释后仍有人不断刷屏，争议越来越大。",
      "你是省文旅厅工作人员，此时会怎样处理？"
    ],
    source: recalledSource("2026.04.22 · 吉林省直岗 · 第3题", "https://www.gwysydw.com/ms/dqgwy/news_258392.html")
  },
  {
    id: "farm-live-event", title: "助农活动突遇大风", categories: ["urgent"],
    paragraphs: [
      "助农直播和线下体验同时进行，现场突然刮起大风。直播开始卡顿，网友抱怨要退出。线下既没划出停车区，指示牌又混乱，游客也准备掉头。",
      "你是负责人，怎样处理，才能让直播观众和现场游客都愿意留下？"
    ],
    source: {
      ...recalledSource("2026.05.09 · 新疆区考下午场 · 第3题", "https://www.gwysydw.com/ms/dqgwy/news_258661.html"),
      altLabel: "另一份回忆整理", altUrl: "https://gwy.gkzhenti.cn/paper/1780120668409"
    }
  },
  {
    id: "village-notebook", title: "接过前任的工作笔记", categories: ["career"],
    paragraphs: [
      "岗位交接时，上一任同事递给你一本笔记。它详细记着辖区里老人、商户等人提过的诉求，每件事办到了哪一步，还有哪些问题待解决。",
      "接过这本笔记的那一刻，你有什么感受？又想到了什么？"
    ],
    source: {
      ...recalledSource("2026.05.09 · 新疆区考下午场 · 第2题", "https://www.gwysydw.com/ms/dqgwy/news_258661.html"),
      altLabel: "另一份回忆整理", altUrl: "https://gwy.gkzhenti.cn/paper/1780120668409"
    }
  },
  {
    id: "village-six-attitudes", title: "驻村工作中的六个心", categories: ["career"],
    paragraphs: [
      "你刚入职，培训中提到基层工作要有“六个心”：真心、实心、虚心、细心、决心、热心。",
      "请从中选两个，结合基层工作实际，说说驻村干部该怎样把它们做到日常工作里。"
    ],
    source: {
      ...recalledSource("2026.01.31 · 四川定向乡镇岗 · 第1题", "https://www.gwysydw.com/ms/dqgwy/news_257277.html"),
      altLabel: "另一份回忆整理", altUrl: "https://gwy.gkzhenti.cn/paper/1777877613107"
    }
  },
  {
    id: "township-newcomer", title: "初到乡镇，怎样适应", categories: ["career"],
    paragraphs: [
      "你刚到乡镇工作。当地办公和便民设施有限，你不熟悉乡村文化，和群众说话有语言障碍。你的交际圈小、协调能力有待提高，也欠缺基层工作经验。",
      "如果是你，准备怎样应对这些困难？"
    ],
    source: recalledSource("2026.05.13 · 陕西宝鸡综合岗 · 第2题", "https://www.gwysydw.com/ms/dqgwy/news_258729.html")
  }
];

const quakeOutreach = {
  id:'quake-outreach', title:'地震避险宣传', categories:['org'],
  paragraphs:['单位准备面向全市居民开展一次地震避险宣传活动，由你负责筹办。你会怎样组织？'],
  source:recalledSource('2026.05.23 · 北京朝阳补录 · 第4题','https://www.gwysydw.com/ms/dqgwy/news_259171.html')
};

const additional = [
  {
    id:"estate-governance", title:"老小区的治理难题", categories:["org"],
    paragraphs:["一个老小区住了两千多人，老人和租户较多。消防通道被车占用，楼道里堆着杂物，夜间噪声也让邻里矛盾不断。", "你负责这个小区的日常治理。为拿出整改方案，你打算怎样查明这些问题？"],
    source:recalledSource("2026.01.30 · 四川行政执法岗 · 第3题", "https://gwy.gkzhenti.cn/paper/1777877612300")
  },
  {
    id:"bird-sanctuary", title:"无人机惊扰了候鸟", categories:["org"],
    paragraphs:["自然保护区里，有游客用无人机近距离拍摄候鸟，惊动了鸟群，也干扰了它们的栖息。你所在的部门打算针对这种情况制定管理办法。", "如果由你负责办法出台前的调研，你会怎样开展？"],
    source:recalledSource("2026.04.12 · 福建省考下午场 · 第3题", "https://upload.xingguanggongkao.com/mianpdf/%E7%A6%8F%E5%BB%BA%E7%9C%81%E8%80%83%E9%9D%A2%E8%AF%95%E9%A2%98%E7%BD%91%E7%BB%9C%E7%89%882026%E5%B9%B44%E6%9C%8812%E6%97%A5%E4%B8%8B%E5%8D%88.pdf")
  },
  {
    id:"winter-campsites", title:"房车营地选在哪里", categories:["org"],
    paragraphs:["你市打算发展冬季旅居，在本地布局一批房车营地，供本市车友和外地自驾游客使用。", "如果由你负责营地选址的专项调研，你准备怎样做？"],
    source:recalledSource("2026.04.25 · 云南省考上午场 · 第2题", "https://gwy.gkzhenti.cn/paper/1779522567631")
  },
  {
    id:"mobile-science", title:"科技服务该送到哪里", categories:["org"],
    paragraphs:["你市准备将科技服务送到基层，一种办法是让人员和设备巡回服务，另一种是由基层提出需求后按单提供。", "要为两种办法落地摸清情况，你会重点了解什么？分别用什么方法获取信息？"],
    source:recalledSource("2026.04.25 · 河南省市岗 · 第4题", "https://www.gwysydw.com/ms/dqgwy/news_258469.html")
  },
  {
    id:"industrial-energy", title:"企业的节能减排账", categories:["org"],
    paragraphs:["领导希望弄清辖区二十余家重点企业的能源消耗、污染物排放，以及节能改造和环保措施的实际情况。", "你负责这项专项调查，会如何收集所需资料？"],
    source:recalledSource("2026.04.25 · 贵州省考A类 · 第2题", "https://gwy.gkzhenti.cn/paper/1779522566222")
  },
  {
    id:"river-night", title:"深夜的护城河", categories:["org"],
    paragraphs:["护城河整治后，深夜或凌晨仍有人违规垂钓、丢垃圾、乱停电动车。居民投诉不少，前期收到的意见却很零碎。", "你会如何组织调查，准确掌握河道污染和安全隐患？"],
    source:recalledSource("2026.04.25 · 重庆执法岗 · 第4题", "https://gwy.gkzhenti.cn/paper/1779522567027")
  },
  {
    id:"housing-policy", title:"住房保障如何落地", categories:["org"],
    paragraphs:["本市出台了新的住房保障政策。领导请你在实施前做一轮调研，为执行工作提供依据。", "你认为最需要掌握哪些情况？打算怎样组织这项工作？"],
    source:recalledSource("2026.04.26 · 云南省考上午场 · 第2题", "https://gwy.gkzhenti.cn/paper/1779522571567")
  },
  {
    id:"village-matters", title:"哪些事该由村里办", categories:["org"],
    paragraphs:["村里正在梳理该由村级组织承接的事务，同时准备改进村民办事流程。", "领导请你先做调研。你会收集哪些信息，又从哪里、用什么方法获得？"],
    source:recalledSource("2026.04.26 · 河南县乡岗 · 第2题", "https://www.gwysydw.com/ms/dqgwy/news_258471.html")
  },
  {
    id:"hard-cases-window", title:"办不成事反映窗口", categories:["org"],
    paragraphs:["单位想设一个专门的窗口，接收企业和群众办事时遇到的疑难问题。开设之前，需要听取办事群众和相关部门的意见。", "你会怎么组织调研，让收集到的信息尽量完整、准确？"],
    source:recalledSource("2026.04.26 · 贵州省考A类 · 第2题", "https://gwy.gkzhenti.cn/paper/1779522569649")
  },
  {
    id:"consumer-rights-app", title:"维权小程序好用吗", categories:["org"],
    paragraphs:["帮助消费者维权的人工智能小程序已经上线三个月。领导请你了解它的使用情况。", "你会重点了解哪些信息？打算通过哪些途径掌握？"],
    source:recalledSource("2026.04.27 · 河南县乡岗 · 第4题", "https://www.gwysydw.com/ms/dqgwy/news_258529.html")
  },
  {
    id:"walkable-services", title:"一刻钟便民生活圈", categories:["org"],
    paragraphs:["县商务局准备建设步行一刻钟的便民生活圈，统筹布局菜市场、咖啡厅等不同业态。", "要确定各类网点设多少、建多大、配什么设施，你需要哪些数据？分别从哪里取得？"],
    source:recalledSource("2026.05.03 · 山西太原上午场 · 第2题", "https://www.gwysydw.com/ms/dqgwy/news_258587.html")
  },
  {
    id:"public-services", title:"政务服务怎样提质", categories:["org"],
    paragraphs:["你单位准备开展提升政务服务质量和效率的专项行动，领导安排你先牵头组织一次调研。", "你会怎样开展这次调研？"],
    source:recalledSource("2026.05.10 · 陕西省直岗 · 第2题", "https://www.gwysydw.com/ms/dqgwy/news_258689.html")
  },
  {
    id:"window-ratings", title:"窗口评价为何对不上", categories:["org"],
    paragraphs:["政务窗口实行了服务“好差评”。在实际办理中，群众给出的评价和工作人员最后录入系统的结果却不一致。", "要了解差异从何而来，你会从哪些方面展开专项调查？"],
    source:recalledSource("2026.05.12 · 新疆区考下午场 · 第2题", "https://gwy.gkzhenti.cn/paper/1780120671029")
  },
  {
    id:"property-dispute", title:"居民为何拒缴物业费", categories:["org"],
    paragraphs:["小区居民反映物业服务不到位，联合起来拒缴物业费。部门希望先了解这场矛盾的来龙去脉。", "如果由你来调查，你会怎样组织？哪个环节最重要？"],
    source:recalledSource("2026.05.12 · 河北省考下午场 · 第2题", "https://www.gwysydw.com/ms/dqgwy/news_258725.html")
  },
  {
    id:"busy-farmers", title:"农忙时怎样听民意", categories:["org"],
    paragraphs:["单位下乡调研，原计划把村民召集起来开会收集意见。恰逢农忙，村民抽不出时间来。", "你会怎样调整原先的安排，让调研能顺利开展？"],
    source:recalledSource("2026.05.23 · 山西大同下午场 · 第1题", "https://www.gwysydw.com/ms/dqgwy/news_259165.html")
  },
  {
    id:"unused-vouchers", title:"抢到的消费券去哪了", categories:["org"],
    paragraphs:["当地投放的消费券上线就被抢光，但实际使用的比例很低，很多券一直闲置。", "领导请你查明原因，并提出整改办法。你会怎么做？"],
    source:recalledSource("2026.05.24 · 北京补录下午场 · 第2题", "https://www.gwysydw.com/ms/dqgwy/news_259168.html")
  },
  {
    id:"childrens-day", title:"社区里的儿童节", categories:["org"],
    paragraphs:["儿童节快到了，你以高校志愿者的身份到社区去组织“小梦想大未来”主题活动。", "如果这次活动交给你负责，你准备怎样组织？"],
    source:recalledSource("2026.05.26 · 内蒙古区考上午场 · 第2题", "https://www.gwysydw.com/ms/dqgwy/news_259101.html")
  },
  {
    id:"community-flowers", title:"和居民一起种花", categories:["org"],
    paragraphs:["社区准备在国庆办一次种花活动，向居民发种子，请大家自己种植，等花开时收集照片，再评选和展出。", "你是活动负责人，会怎样把这些环节组织起来？"],
    source:recalledSource("2026.02.02 · 北京顺义公安岗 · 第2题", "https://www.gwysydw.com/ms/dqgwy/news_257307.html")
  },
  {
    id:"civil-travel", title:"一起文明出行", categories:["org"],
    paragraphs:["交通设施正在改造，为了让群众了解这项建设，也让日常出行更加文明，你所在的规划管理部门准备开展宣传。", "如果由你负责，会如何做？"],
    source:recalledSource("2026.01.31 · 北京市考下午场 · 第2题", "https://www.gwysydw.com/ms/dqgwy/news_257281.html")
  },
  {
    id:"talent-month", title:"人才月的政策宣传", categories:["org"],
    paragraphs:["单位要开展人才活动月，准备向外来务工人员和创业者介绍就业创业政策。", "作为就业服务工作人员，你会怎样安排这次宣传，让这两类人都能获取需要的信息？"],
    source:recalledSource("2026.05.26 · 辽宁省考下午场 · 第3题", "https://www.gwysydw.com/ms/dqgwy/news_259102.html")
  },
  {
    id:"street-vending", title:"商铺门口的一米线", categories:["analysis"],
    paragraphs:["一些地方用“一米线”划定商家外摆的边界，允许商户在规定范围内摆上一桌一椅开展经营。", "你怎么看待这项政策？"],
    source:recalledSource("2026.02.01 · 北京朝阳上午场 · 第1题", "https://www.gwysydw.com/ms/dqgwy/news_257171.html")
  },
  {
    id:"video-questions", title:"干部在评论区答疑", categories:["analysis"],
    paragraphs:["有干部拍短视频为群众答疑，也在评论区及时回应大家关心的问题，不少群众给这种做法点赞。", "你怎么看？"],
    source:recalledSource("2026.05.24 · 辽宁省考下午场 · 第2题", "https://www.gwysydw.com/ms/dqgwy/news_259162.html")
  },
  {
    id:"ai-expertise", title:"人工智能与专业本领", categories:["analysis"],
    paragraphs:["对于人工智能，有人觉得它能放大人的能力，以后不必再花力气学专业。也有人觉得，自己越专业，越能把它用好。", "你赞同哪种看法？请谈谈你的理解。"],
    source:recalledSource("2026.05.25 · 辽宁省考下午场 · 第2题", "https://www.gwysydw.com/ms/dqgwy/news_259164.html")
  },
  {
    id:"access-repair", title:"被遮住的指示牌", categories:["work"],
    paragraphs:["交通改造结束后，居民发现绿植挡住了新标识牌，还有人反映原来的无障碍通道被破坏了。", "如果你是交通管理部门的工作人员，会采取哪些措施解决？"],
    source:recalledSource("2026.01.31 · 北京市考下午场 · 第4题", "https://www.gwysydw.com/ms/dqgwy/news_257281.html")
  },
  {
    id:"talent-benefits", title:"人才补贴怎样好办", categories:["work"],
    paragraphs:["邻市实施人才落户补贴后，有人反复补交材料，有人问了不同窗口得到不同答复，还有人排队很久。", "本市也将推进这项政策。如果你是负责人，打算如何安排？"],
    source:recalledSource("2026.05.25 · 内蒙古区考下午场 · 第2题", "https://www.gwysydw.com/ms/dqgwy/news_259160.html")
  },
  {
    id:"quiet-colleague", title:"付出没被看见的同事", categories:["people"],
    paragraphs:["小马和小江共同承担了一项任务。小马加班做了不少工作，小江负责汇报，领导表扬了小江。小马得知后，工作积极性受到了影响。", "作为小马的同事，你会怎么做？"],
    source:recalledSource("2026.05.25 · 辽宁省考上午场 · 第3题", "https://www.gwysydw.com/ms/dqgwy/news_259163.html")
  },
  {
    id:"dialect-at-counter", title:"帮老人办养老补贴", categories:["people"],
    paragraphs:["一位老人来大厅办养老补贴，语音系统听不懂他的方言。窗口排着长队，老人越来越着急。", "你是现场工作人员，请模拟你怎样与老人沟通，帮他办好业务。"],
    source:recalledSource("2026.02.02 · 北京乡镇街道岗 · 第3题", "https://www.gwysydw.com/ms/dqgwy/news_257248.html")
  },
  {
    id:"taxi-stop", title:"出租车在哪里停靠", categories:["people"],
    paragraphs:["人流密集处缺少出租车临时停靠点，车辆乱停影响通行，也有安全风险。司机和市民都提出了意见。", "你在交通运输部门工作，请现场模拟一次和交管部门同事的沟通，共同解决问题。"],
    source:recalledSource("2026.01.31 · 北京市考下午场 · 第3题", "https://www.gwysydw.com/ms/dqgwy/news_257281.html")
  },
  {
    id:"tour-coach", title:"停住的旅游大巴", categories:["urgent"],
    paragraphs:["旅游大巴上，导游没有按约定把费用付给司机，两人当众吵了起来。全车游客的行程被耽误了，大家都很不满。", "你是景区工作人员，赶到现场后会怎么处理？"],
    source:recalledSource("2026.01.31 · 北京东城执法岗 · 第2题", "https://www.gwysydw.com/ms/dqgwy/news_257280.html")
  },
  {
    id:"enforcement-video", title:"执法视频引发争议", categories:["urgent"],
    paragraphs:["一次执法过程中，现场发生了推搡，有人把拍到的视频传上网。围绕这件事的议论越来越多，单位的公信力也受到质疑。", "作为单位负责人，你会如何处理？"],
    source:recalledSource("2026.01.31 · 四川行政执法岗 · 第3题", "https://gwy.gkzhenti.cn/paper/1777877612602")
  },
  {
    id:"newcomer-advice", title:"面对老同事的劝告", categories:["career"],
    paragraphs:["刚入职时，一位老同事劝你，别老想着立功，安稳地熬资历就好，没功劳也有苦劳。", "请现场模拟，你会怎样回应这位同事？"],
    source:recalledSource("2026.05.26 · 辽宁省考上午场 · 第3题", "https://www.gwysydw.com/ms/dqgwy/news_259103.html")
  },
];

const questionIndex = new Map();
for (const question of [...questions, quakeOutreach, ...additional]) {
  question.source = { ...question.source, kind:'recall', edition:'回忆版' };
  questionIndex.set(question.id, question);
}

const groups = {
  org:[
    ["research", "调查研究", "tax-trade-in", "peak-parking", "estate-governance", "bird-sanctuary", "winter-campsites", "mobile-science", "industrial-energy", "river-night", "housing-policy", "village-matters", "hard-cases-window", "consumer-rights-app", "walkable-services", "public-services", "window-ratings", "property-dispute", "busy-farmers", "unused-vouchers"],
    ["events", "活动组织", "village-run", "childrens-day", "community-flowers"],
    ["outreach", "宣传动员", "quake-outreach", "civil-travel", "talent-month"],
  ],
  analysis:[
    ["policy", "政策解读", "tax-trade-in", "street-vending"],
    ["governance", "基层治理", "village-wall", "video-questions"],
    ["technology", "科技与社会", "smart-glasses", "ai-expertise"],
  ],
  work:[
    ["community", "社区改造", "canteen-conversion", "village-square", "access-repair"],
    ["service", "服务优化", "railway-pets", "talent-benefits"],
  ],
  people:[
    ["collaboration", "同事协作", "mentor-workload", "quiet-colleague"],
    ["residents", "群众沟通", "blocked-lane", "dialect-at-counter"],
    ["coordination", "协商协调", "heritage-shelf", "taxi-stop"],
  ],
  urgent:[
    ["onsite", "现场处置", "storm-evacuation", "farm-live-event", "tour-coach"],
    ["public-response", "舆情应对", "heritage-stream", "enforcement-video"],
  ],
  career:[
    ["role", "岗位认识", "village-notebook", "village-six-attitudes"],
    ["adaptation", "基层适应", "township-newcomer", "newcomer-advice"],
  ],
};

const catalog = categories.map(category => {
  const topics = groups[category.id].map(([id, label, ...ids]) => {
    const questions = ids.map(key => questionIndex.get(key));
    return { id, label, questions, count:questions.length };
  });
  const distinct = new Set(topics.flatMap(topic => topic.questions.map(question => question.id)));
  return { ...category, topics, count:distinct.size };
});

window.ginkgoCatalog = catalog;
window.ginkgoQuestions = questionIndex;
})();
