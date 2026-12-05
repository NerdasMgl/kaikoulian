// The shelf and practice room share one question index. The server replaces its entire contents.
(() => {
  'use strict';
  const types = [
    ['analysis', '综合分析','social','社会现象'], ['people','人际关系','collaboration','工作协作'],
    ['urgent','应急应变','onsite','现场处置'], ['org','计划组织','events','组织安排'],
    ['special','特殊题型','special-format','特殊题型']
  ];
  const dimensions = [
    ['content','内容'],['structure','结构'],['action','具体做法'],['expression','表达']
  ].map(([id,label])=>({id,label,description:label,levels:{}}));
  const rows = Array.isArray(window.practiceCatalog) ? window.practiceCatalog : window.bundledQuestions;
  const catalog = types.map(([id,label])=>({id,label,topics:[],count:0}));
  const index = new Map(), assets = Object.create(null);
  for (const row of rows) {
    const type=types.find(([,label])=>label===row?.category);
    if(!type || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/.test(row.id) || index.has(row.id) ||
       typeof row.body!=='string' || typeof row.title!=='string' || !Number.isSafeInteger(row.version) || row.version<1) continue;
    const category=catalog.find(item=>item.id===type[0]);
    const topic=category.topics[0] ||= {id:type[2],label:type[3],questions:[],count:0};
    const q={id:row.id,title:row.title,number:row.number,categories:[category.id],
      paragraphs:row.body.split(/\r?\n/).filter(Boolean),source:{label:row.source||''}};
    index.set(q.id,q); topic.questions.push(q); topic.count++; category.count++;
    const release={questionId:q.id,title:q.title,question:row.body,version:q.id+'.release.'+row.version,
      releaseVersion:row.version,criteria:dimensions};
    assets[q.id]={release,version:release.version,criteria:dimensions};
    if (typeof row.video_url === 'string') {
      const base = new URL(window.practiceCloud?.baseURL || 'https://106.15.138.54/kaikoulian-ios');
      const url = new URL(row.video_url,base);
      const mediaRoot = base.pathname.replace(/\/$/,'') + '/api/app/videos/';
      if (url.protocol === 'https:' && url.origin === base.origin && url.pathname.startsWith(mediaRoot) &&
          /^[a-f0-9]{64}\.mp4$/.test(url.pathname.slice(mediaRoot.length)) && !url.search && !url.hash) {
        Object.assign(assets[q.id],{film:url.href,completeReadingFilm:true});
      }
    }
  }
  window.ginkgoCatalog=catalog;
  window.ginkgoQuestions=index;
  window.practiceQuestionAssets=assets;
  window.practiceAssetsForAttempt=a=>a.release ? {release:a.release,version:a.release.version,criteria:a.release.criteria}:assets[a.questionId];
  window.resolveLegacyPracticeRoute=()=>null;
  window.practiceGuide={skills:{},rules:new Map(),version:'workbench-v1'};
})();
