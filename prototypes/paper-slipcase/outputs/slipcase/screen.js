(() => {
  'use strict';

  const byId = id => document.getElementById(id);
  const phone = byId('phone');
  const back = byId('back-up');
  const soundButton = byId('sound-switch');
  const shakeButton = byId('shake-draw');
  const surround = byId('surround');
  const reader = byId('reader');
  const catalog = window.ginkgoCatalog;
  const categories = new Map(catalog.map(category => [category.id, category]));
  const sound = window.createDetentSound();
  const decks = new Map();
  let current = null;
  let activeDeck = null;
  let soundMuted = false;
  let reading = null;

  const world = window.createDeskWorld({
    host: byId('screens'),
    catalog,
    onCategory: id => go(id),
    onTopic: (category, topic) => go(category + '/' + topic)
  });
  const flight = window.createPaperFlight({
    phone, reader,
    onOpened() {
      surround.inert = true;
      byId('close-reader').focus({preventScroll: true});
    },
    onClosed: finishReturn
  });
  const shake = window.createShakeDraw({
    phone, button: shakeButton, world, catalog, sound,
    canDraw: () => current?.level === 0 && phone.dataset.settled === 'true' && !reading && !document.hidden,
    onChoose: card => {
      if (beginReading({...card, kind: 'fallen'})) settleReading(true);
    }
  });

  function fit() {
    const ratio = Math.min((innerWidth - 18) / 440, (innerHeight - 22) / (440 * 1846 / 852), 1);
    const footprint = byId('footprint');
    phone.style.transform = 'scale(' + ratio + ')';
    footprint.style.width = (440 * ratio) + 'px';
    footprint.style.height = (440 * 1846 / 852 * ratio) + 'px';
    footprint.style.visibility = 'visible';
  }
  function setTime() {
    byId('status-clock').textContent = new Date().toLocaleTimeString('zh-CN', {
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    });
  }
  fit();
  setTime();
  addEventListener('resize', fit);
  setInterval(setTime, 15000);

  function routeFromAddress() {
    const [categoryId, topicId] = location.hash.slice(1).split('/');
    const category = categories.get(categoryId);
    const topic = category?.topics.find(item => item.id === topicId);
    const key = topic ? category.id + '/' + topic.id : (category?.id || '');
    return { category, topic, key, level: topic ? 2 : category ? 1 : 0 };
  }
  function go(key) {
    if (current?.key === key) return;
    history.pushState({parentKey: current?.key}, '', '#' + key);
    render();
  }
  function up() {
    if (reading) { settleReading(false); return; }
    if (!current?.level) return;
    const parent = current.topic ? current.category.id : '';
    if (history.state?.parentKey === parent) { history.back(); return; }
    history.replaceState(null, '', parent ? '#' + parent : location.pathname + location.search);
    render();
  }
  function paintSound() {
    const label = (soundMuted ? '开启' : '关闭') + (current?.level === 0 ? '题匣音效' : '拨卡声');
    soundButton.title = label;
    soundButton.setAttribute('aria-label', label);
    soundButton.setAttribute('aria-pressed', String(!soundMuted));
  }
  back.addEventListener('click', up);
  soundButton.addEventListener('click', () => {
    soundMuted = !soundMuted;
    sound.setMuted(soundMuted);
    paintSound();
    if (phone.dataset.settled === 'true') activeDeck?.focus();
  });
  paintSound();
  // Capture the first tap on the box so a subsequent wheel event can play audio.
  for (const type of ['pointerdown', 'keydown', 'click']) {
    phone.addEventListener(type, sound.unlock, {capture: true, passive: true});
  }
  function updateNavigation(route) {
    phone.dataset.page = String(route.level);
    byId('view-title').classList.toggle('sr-only', !!route.level);
    byId('view-title').textContent = route.topic?.label || route.category?.label || '题匣';
    back.hidden = !route.level;
    const parentName = route.topic ? route.category.label : '题匣';
    back.querySelector('span').textContent = parentName;
    back.setAttribute('aria-label', '返回' + parentName);
    soundButton.hidden = route.level === 1;
    paintSound();
    shake.setVisible(route.level === 0);
    byId('paper-hint').hidden = true;
    document.title = (route.topic?.label || route.category?.label || '六格题匣') + ' · 开口练';
  }
  function getDeck(route) {
    if (decks.has(route.key)) return decks.get(route.key);
    const host = world.getTopicSlot(route.category.id, route.topic.id);
    host.setAttribute('aria-describedby', 'pickerHelp');
    const saved = history.state?.topicKey === route.key ? history.state.index : null;
    const initialIndex = Number.isInteger(saved) ? saved : route.key === 'org/research' ? 2 : 0;
    const deck = window.createFolioCards({
      host, questions: route.topic.questions, initialIndex,
      onDetent(index) {
        if (current?.key !== route.key || !reader.hidden) return;
        history.replaceState({...history.state, topicKey: route.key, index}, '', location.href);
        sound.tick();
      },
      onChoose(index, question) {
        if (beginFolderReading(route, deck, index, question)) settleReading(true);
      },
      onLiftStart: (index, question) => beginFolderReading(route, deck, index, question),
      onLiftProgress(progress) {
        if (reading?.deck === deck && flight.state === 'extracting') flight.setProgress(progress);
      },
      onLiftEnd(commit) {
        if (reading?.deck === deck && flight.state === 'extracting') settleReading(commit);
      }
    });
    decks.set(route.key, deck);
    return deck;
  }
  async function render() {
    const route = routeFromAddress();
    if (route.key === current?.key) return;
    const previous = current;
    current = route;
    if (reading) {
      flight.reset();
      reading = null;
      surround.inert = false;
    }
    activeDeck?.setActive(false);
    sound.stop();
    activeDeck = null;
    phone.dataset.settled = 'false';
    updateNavigation(route);
    // The world holds the same tray, slots and envelopes throughout a visit.
    // Only the lens framing and the lift of the selected envelope change.
    world.setRoute(route.category?.id || null, route.topic?.id || null, {immediate: !previous});
    if (route.topic) {
      activeDeck = getDeck(route);
      activeDeck.setActive(false);
    }
    await world.finished();
    if (current !== route) return;
    phone.dataset.settled = 'true';
    if (activeDeck) {
      activeDeck.setActive(true);
      byId('paper-hint').hidden = false;
      activeDeck.focus();
    } else if (previous) {
      const focus = route.level < previous.level
        ? world.getControl(previous.category?.id, route.category ? previous.topic?.id : undefined)
        : world.getControl();
      focus?.focus({preventScroll: true});
    }
  }
  function line(tag, value) {
    const element = document.createElement(tag);
    element.textContent = value;
    return element;
  }
  function fillReader({category, topic, index, question}) {
    byId('reader-path').textContent = category.label + '  ›  ' + topic.label;
    byId('reader-number').textContent = String(index + 1).padStart(2, '0');
    byId('reader-title').textContent = question.title;
    byId('reader-text').replaceChildren(...question.paragraphs.map(p => line('p', p)));
    byId('reader-source').textContent = [question.source?.label, question.source?.edition].filter(Boolean).join(' · ');
    const material = byId('reader-material');
    const container = material.querySelector('div');
    material.hidden = !question.material;
    material.open = false;
    container.replaceChildren();
    if (question.material) {
      const table = document.createElement('table');
      const header = table.createTHead().insertRow();
      header.append(...question.material.columns.map(name => line('th', name)));
      const body = table.createTBody();
      for (const row of question.material.rows) body.insertRow().append(...row.map(value => line('td', value)));
      container.append(table);
    }
    reader.querySelector('.reader-body').scrollTop = 0;
  }
  function beginFolderReading(route, deck, index, question) {
    if (deck !== activeDeck || current?.key !== route.key) return false;
    return beginReading({
      kind: 'folder', category: route.category, topic: route.topic, deck, index, question,
      source: () => deck.getPaperOrigin(),
      setLifted: lifted => deck.setExtracted(lifted)
    });
  }
  function beginReading(paper) {
    if (reading || !paper.question || phone.dataset.settled !== 'true') return false;
    sound.stop();
    fillReader(paper);
    reading = paper;
    const started = flight.begin({
      source: paper.source, kind: paper.kind, shortTitle: paper.question.title,
      number: String(paper.index + 1).padStart(2, '0'),
      onVisibility: visible => paper.setLifted(!visible)
    });
    if (!started) reading = null;
    return started;
  }
  function settleReading(open) {
    if (!reading) return;
    // Keep the original paper's capture alive throughout an upward drag. Hand
    // interaction to the reader only after release or an explicit click.
    flight.settle(open);
    if (reading) {
      surround.inert = true;
      activeDeck?.setActive(false);
    }
  }
  function finishReturn() {
    const previous = reading;
    reading = null;
    surround.inert = false;
    if (previous?.kind === 'fallen' && current?.level === 0) {
      shake.refile();
      shakeButton.focus({preventScroll: true});
    } else if (activeDeck && phone.dataset.settled === 'true') {
      activeDeck.setActive(true);
      activeDeck.focus();
    }
  }
  byId('close-reader').addEventListener('click', () => settleReading(false));
  reader.querySelector('.reader-shade').addEventListener('click', () => settleReading(false));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && (current?.level || reading)) { event.preventDefault(); up(); }
  });
  addEventListener('popstate', render);
  addEventListener('hashchange', render);
  addEventListener('pagehide', () => sound.stop());
  render();
})();
