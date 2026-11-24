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
