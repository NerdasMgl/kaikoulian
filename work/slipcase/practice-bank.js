(() => {
  'use strict';
  const bank = window.practiceBank;
  const index = window.ginkgoQuestions;
  const assets = window.practiceQuestionAssets;
  const previousCatalog = window.ginkgoCatalog;
  // Keep established folder addresses when the new collection uses a synonym.
  const aliases = {
    org: {activity: 'events', publicity: 'outreach'},
    people: {colleague: 'collaboration', masses: 'residents'},
    urgent: {opinion: 'public-response'}
  };
  const labels = {org: '计划组织', people: '人际关系'};
  for (const question of bank.questions) {
    if (index.has(question.id)) throw new Error('重复的题号 ' + question.id);
    index.set(question.id, question);
    const [template] = question.categories;
    assets[question.id] = {
      template,
      version: question.id + '.' + bank.rubrics.version,
      criteria: bank.rubrics.templates[template]
    };
  }
  for (const category of previousCatalog) {
    if (!bank.groups[category.id]) continue;
    if (labels[category.id]) category.label = labels[category.id];
    for (const [key, label, ...ids] of bank.groups[category.id]) {
      const id = aliases[category.id]?.[key] || key;
      let topic = category.topics.find(t => t.id === id);
      if (!topic) {
        topic = {id, label, questions: [], count: 0};
        category.topics.push(topic);
      }
      topic.questions.push(...ids.map(questionId => index.get(questionId)));
    }
  }

  const folderOrder = {
    analysis: ['social', 'viewpoint', 'quote', 'cartoon', 'policy', 'governance', 'technology'],
    people: ['collaboration', 'residents', 'leader', 'coordination', 'family', 'communication'],
    urgent: ['onsite', 'public-response', 'multitask', 'incident', 'enforcement'],
    org: ['research', 'events', 'outreach', 'rectification', 'option', 'training', 'meeting']
  };
  const folders = new Map();
  const catalog = Object.entries(folderOrder).map(([id, topicIds]) => {
    const category = previousCatalog.find(item => item.id === id);
    const topics = topicIds.map(topicId => {
      const topic = category.topics.find(item => item.id === topicId);
      if (!topic) throw new Error('缺少文件夹 ' + id + '/' + topicId);
      folders.set(id + '/' + topicId, topic);
      return topic;
    });
    return {...category, topics};
  });

  const formerCategories = new Map([['work', 'org'], ['career', 'analysis']]);
  const newHome = {
    'canteen-conversion': 'org/option',
    'village-square': 'org/research',
    'access-repair': 'org/rectification',
    'railway-pets': 'org/rectification',
    'talent-benefits': 'org/option',
    'village-notebook': 'analysis/viewpoint',
    'village-six-attitudes': 'analysis/viewpoint',
    'township-newcomer': 'people/communication',
    'newcomer-advice': 'people/collaboration'
  };
  const formerFolders = new Map();
  for (const category of previousCatalog.filter(item => formerCategories.has(item.id))) {
    for (const topic of category.topics) {
      // Keep the old shelf positions so a previously selected card can be reopened.
      const positions = topic.questions.map(question => {
        const key = newHome[question.id];
        const target = folders.get(key);
        if (!target) throw new Error('未归入新题匣的题目 ' + question.id);
        const position = target.questions.length;
        target.questions.push(question);
        const targetCategory = key.split('/')[0];
        question.categories = [...new Set(question.categories.map(id => id === category.id ? targetCategory : id))];
        return {id: question.id, key, position};
      });
      formerFolders.set(category.id + '/' + topic.id, positions);
    }
  }
  // Released content is supplied as data by the paired device. Older enrollments only use the bundled bank.
  const originalAssets = new Map();
  const cloud = window.practiceCloud;
  if (cloud?.scope && Array.isArray(cloud.questions)) {
    const categoryIDs = {综合分析:'analysis',人际关系:'people',应急应变:'urgent',计划组织:'org'};
    const existing = new Map();
    for (const topic of folders.values()) for (const question of topic.questions) existing.set(question.id,topic);
    const dimensions = [
      {id:'content',label:'内容',description:'核对作答中回应本题设问的原话。'},
      {id:'structure',label:'结构',description:'核对观点与分析之间的顺序和关系。'},
      {id:'action',label:'具体做法',skill:'execute',description:'核对作答中可以落实的行动。'},
      {id:'expression',label:'表达',description:'结合转写核对措辞是否清楚。'}
    ];
    for (const row of cloud.questions) {
      if (!row || typeof row.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/.test(row.id) ||
          typeof row.title !== 'string' || !row.title.trim() || typeof row.body !== 'string' ||
          !row.body.trim() || !Number.isSafeInteger(row.version) || row.version < 1) continue;
      const category = categoryIDs[row.category], home = folders.get(category + '/' + row.topic);
      if (!home) continue;
      const prior = existing.get(row.id);
      if (prior && prior !== home) prior.questions = prior.questions.filter(q => q.id !== row.id);
      const question = {id:row.id, title:row.title, paragraphs:row.body.split(/\r?\n/).filter(Boolean),
        categories:[category], source:{label:typeof row.source === 'string' ? row.source : ''}};
      const position = home.questions.findIndex(q => q.id === row.id);
      if (position < 0) home.questions.push(question); else home.questions[position] = question;
      existing.set(row.id,home);
      index.set(row.id,question);
      if (!originalAssets.has(row.id)) originalAssets.set(row.id,assets[row.id]);
      const release = {questionId:row.id,title:row.title,question:row.body,version:row.id+'.release.'+row.version,
        releaseVersion:row.version,criteria:dimensions.map(item => ({...item,levels:{}}))};
      assets[row.id] = {version:release.version,criteria:release.criteria,release};
      try {
        const base = new URL(cloud.baseURL);
        const video = new URL(row.video_url,base);
        const root = base.pathname.replace(/\/$/,'');
        if (video.origin === base.origin && video.protocol === 'https:' && !video.search && !video.hash &&
            video.pathname.startsWith(root+'/api/app/videos/') && /\/[0-9a-f]{64}\.mp4$/.test(video.pathname)) {
          Object.assign(assets[row.id], {film:video.href, completeReadingFilm:true});
        }
      } catch { /* An unavailable movie never prevents reading the printed question. */ }
    }
  }
  window.practiceAssetsForAttempt = attempt => {
    const current = assets[attempt.questionId];
    if (attempt.release) return {release:attempt.release,version:attempt.release.version,criteria:attempt.release.criteria};
    return current?.release ? originalAssets.get(attempt.questionId) : current;
  };
  for (const category of catalog) {
    for (const topic of category.topics) topic.count = topic.questions.length;
    category.count = new Set(category.topics.flatMap(topic => topic.questions.map(q => q.id))).size;
  }
  window.ginkgoCatalog = catalog;

  window.resolveLegacyPracticeRoute = function (hash, state) {
    const [categoryId, topicId, questionId, detail] = hash.split('/');
    const parent = formerCategories.get(categoryId);
    if (!parent) return null;
    const oldKey = categoryId + '/' + topicId;
    const cards = formerFolders.get(oldKey);
    const requested = questionId && cards?.find(card => card.id === questionId);
    const saved = state?.topicKey === oldKey && cards?.[state.index];
    const card = requested || saved || cards?.[0];
    const key = card?.key || parent;
    const parts = [key];
    if (requested) {
      parts.push(questionId);
      if (detail === 'sample') parts.push(detail);
    }
    const nextState = {...state};
    if (card) Object.assign(nextState, {topicKey:key, index:card.position});
    if (nextState.parentKey === categoryId) nextState.parentKey = parent;
    return {hash:parts.join('/'), state:nextState};
  };
})();
