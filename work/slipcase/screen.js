(() => {
  'use strict';
  const root = document.getElementById('book-app');
  const by = id => root.querySelector('#'+id);
  const catalog = window.ginkgoCatalog;
  const practice = window.originalPractice;
  const sound = window.createDetentSound();
  const books = new Map();
  for (const cat of catalog) for (const topic of cat.topics) books.set(topic.id,{cat,topic});
  const storeKey='kaikoulian.bookshelf.v1';
  let memory={positions:{},marks:{},muted:false,lastTopic:null};
  function readMemory(saved) {
    if (!saved?.positions || typeof saved.positions !== 'object' || Array.isArray(saved.positions)) return;
    memory={...memory,...saved};
    if (!Object.hasOwn(saved,'lastTopic')) {
      // Older versions kept per-book positions without timestamps. A single
      // valid entry identifies the last book. Multiple entries have no order.
      const read=[...books.values()].filter(({topic})=>topic.questions.some(q=>q.id===saved.positions[topic.id]));
      memory.lastTopic=read.length===1?read[0].topic.id:null;
    }
  }
  try {readMemory(JSON.parse(localStorage.getItem(storeKey)));} catch {}
  function persist(){try{localStorage.setItem(storeKey,JSON.stringify(memory));}catch{}}
  function paintSound(){
    sound.setMuted(!!memory.muted);
    by('sound-switch').setAttribute('aria-pressed',String(!memory.muted));
    by('sound-switch').setAttribute('aria-label',memory.muted?'开启翻书音效':'关闭翻书音效');
  }
  paintSound();
  for(const type of ['pointerdown','keydown'])root.addEventListener(type,sound.unlock,{capture:true,passive:true});
  by('sound-switch').onclick=()=>{memory.muted=!memory.muted;paintSound();persist();};
  addEventListener('pagehide',sound.stop);
  let book=books.get('events'),current=0,requested=0;
  let reviewRecord=null, lastFocus=null, exposureKey='';
  let opening = null;
  const slider=by('page-slider');
  const rail=window.createBookRail(slider);
  const touchedBooks = new Map();
  const fitQuestion=window.createReaderFit(by('page-reading'));
  let printedQuestion = '';
  const max = () => book.topic.questions.length-1;
  const clamp = n => Math.min(max(),Math.max(0,Number.isInteger(n)?n:0));
  function at(index) {
    const q=book.topic.questions[index];if(!q)return null;
    const src=q.source;
    const sourceLabel=typeof src==='string'?src:src?.label||'';
    return {number:index+1,total:max()+1,topic:book.topic.label,category:book.cat.label,title:window.readerQuestionTitle(q),body:q.paragraphs.join('\n'),sourceLabel,question:q};
  }
  function element(tag,text) {const e=document.createElement(tag);if(text!=null)e.textContent=text;return e;}
  function render(i) {
    const p=at(i);if(!p)return;
    current=i;reviewRecord=null;by('card-history').hidden=true;by('card-sample').hidden=!window.practiceQuestionAssets[p.question.id]?.sample;
    printedQuestion=book.topic.id+'/'+p.question.id;
    by('topic-name').textContent=p.topic;by('folio-int').textContent=String(p.number).padStart(3,'0');
    by('q-title').textContent=p.title;by('q-title').hidden=!p.title;
    window.renderQuestionBody(by('q-body'),p.question.paragraphs);
    window.renderReaderMaterial(by('q-material'),p.question.material);
    const note=p.question.source?.note||'';
    const details=by('q-source');
    details.open=false;
    details.hidden=!note;
    by('page-running').hidden=!p.sourceLabel;
    by('source-name').hidden=!!note;
    by('source-name').textContent=note?'':p.sourceLabel;
    by('source-label').textContent=note?p.sourceLabel:'';
    by('source-inner').textContent=note;
    fitQuestion();
  }
  function renderSlider(i) {
    rail.render(i,max()+1);
  }

  function choice() {
    if(root.dataset.screen!=='reader')return null;
    return {category:book.cat,topic:book.topic,question:book.topic.questions[current],index:current};
  }
  let historyRequest=0;
  function refreshPractice() {
    const here=choice();if(!here)return;
    const token=++historyRequest;
    practice.historyFor(here.question.id).then(last=>{
      if(token!==historyRequest||choice()?.question.id!==here.question.id)return;
      reviewRecord=last;
      by('card-history').hidden=!last;
      if(last){
        by('card-history').textContent='已练 '+last.count+' 次 · 上次复盘 ›';
        fitQuestion();
      }
    }).catch(()=>{});
  }
  let deferredPageAddress=false;
  window.shelfLibrary={current:choice,refreshPractice,finishPracticeReturn(){
    if(!deferredPageAddress)return;
    deferredPageAddress=false;
    if(choice())writePage(false);
  }};
  function pageHash(){return '#'+[book.cat.id,book.topic.id,book.topic.questions[current].id].join('/');}
  function writePage(push) {
    if(!push && practice.active && history.state?.practicePane) {
      // An immediate rail release can precede the asynchronous Back from
      // practice. Update the book's history entry once it is current again.
      deferredPageAddress=true;
      return;
    }
    const hash=pageHash();
    if(location.hash===hash && !history.state?.drawTarget)return;
    const state={...history.state,topicKey:book.cat.id+'/'+book.topic.id,index:current};
    delete state.drawTarget;
    if(push)state.fromBookshelf=true;
    history[push?'pushState':'replaceState'](state,'',hash);
  }
  function remember() {
    const here=choice();if(!here)return;
    memory.positions[book.topic.id]=here.question.id;
    memory.lastTopic=book.topic.id;
    persist();
    if(exposureKey!==here.question.id){
      exposureKey=here.question.id;practice.markSeen(here.question.id);
    }
    refreshPractice();
  }
  function settle(i) {
    if (opening) return;
    requested=current=i;renderSlider(i);writePage(false);remember();sound.tick();
    by('book-live').textContent=book.topic.label+'，第 '+(i+1)+' 题';
  }
  const flip=window.createBookFlip({surface:by('page-surface'),canvas:by('flip-canvas'),getPage:at,onChange:render,onSettle:settle});
  function show(screen) {
    root.dataset.screen=screen;
    by('shelf-screen').hidden=screen!=='shelf';by('reader-screen').hidden=screen!=='reader';
  }
  function lastReadIndex(topic) {
    const id=memory.positions[topic.id];
    return Math.max(0,id ? topic.questions.findIndex(q=>q.id===id) : 0);
  }
  function layOutBook(id,index) {
    const next=books.get(id);if(!next)return;
    book=next;current=requested=clamp(index??lastReadIndex(book.topic));
    flip.reset(current);render(current);renderSlider(current);
  }
  function recordReadingPosition(push) {
    writePage(push);remember();document.title=book.topic.label+' · 开口练';
  }
  function openBook(id,index,{push=false,focus=false}={}) {
    if (!books.has(id)) return;
    rail.cancel();show('reader');layOutBook(id,index);
    recordReadingPosition(push);
    if(focus)by('back-shelf').focus({preventScroll:true});
  }
  function drawShelfMarks() {
    for(const [id,button] of touchedBooks) {
      const {topic}=books.get(id);
      const i=memory.lastTopic===id ? topic.questions.findIndex(q=>q.id===memory.positions[id]) : -1;
      const leaf=button.querySelector('.shelf-leaf');
      leaf.hidden=i<0;
      if(i>=0) {
        const progress=topic.questions.length===1 ? .5 : i/(topic.questions.length-1);
        leaf.style.left=(15+70*progress)+'%';
      }
      button.setAttribute('aria-label',topic.label+'，'+topic.questions.length+'题'+(i<0?'':'，书签在第'+(i+1)+'题'));
    }
  }
  function shelf(focus=false) {
    rail.cancel();flip.reset(current);exposureKey='';show('shelf');drawShelfMarks();document.title='题架 · 开口练';
    if(focus)lastFocus?.focus({preventScroll:true});
  }
  function backShelf(){
    if(practice.active || opening)return;
    lastFocus=touchedBooks.get(book.topic.id);
    if(history.state?.fromBookshelf)history.back();
    else {
      history.replaceState(null,'','#shelf');
      shelf(true);
    }
  }
  // The artwork's 851 × 1848 coordinate space is shared by the book spines,
  // their printed labels and the brass plates on the four slightly tilted shelves.
  const rows = [
    {y:310,h:275,edges:[130,221,314,410,495,582,670,753], plate:[459,595],
      print:[[186,464],[277,461],[373,453],[458,449],[544,452],[629,449],[715,446]]},
    {y:645,h:235,edges:[151,251,344,438,534,634,733], plate:[457,907],
      print:[[207,785],[302,781],[399,778],[497,775],[595,772],[692,769]]},
    {y:960,h:247,edges:[168,278,389,503,625,744], plate:[458,1222],
      print:[[227,1098],[338,1095],[454,1090],[572,1088],[692,1084]]},
    {y:1283,h:225,edges:[146,238,331,419,503,593,685,780], plate:[461,1529],
      print:[[201,1410],[292,1408],[380,1405],[469,1402],[558,1400],[649,1393],[739,1394]]}
  ];
  const percent = (value, total) => (value / total * 100) + '%';
  catalog.forEach((category, k) => {
    const extra = category.id === 'special';
    const rowIndex = extra ? rows.length - 1 : k;
    const {y, h, edges, plate, print} = rows[rowIndex];
    const section = element('section');
    section.className = 'shelf-row';
    const heading = element('h2', category.label);
    heading.className = 'shelf-category-title';
    heading.id = 'shelf-category-' + category.id;
    heading.style.left = percent(plate[0] - 115, 851);
    heading.style.top = percent(plate[1] - 24, 1848);
    section.setAttribute('aria-labelledby', heading.id);
    if (extra) heading.hidden = true;
    section.append(heading);
    category.topics.forEach((topic, position) => {
      const i = extra ? print.length - 1 : position;
      const button = element('button');
      const width = edges[i + 1] - edges[i];
      button.type = 'button';
      button.className = 'shelf-spot';
      button.dataset.cat = category.id;
      button.dataset.topic = topic.id;
      Object.assign(button.style, {
        left: percent(edges[i], 851), width: percent(width, 851),
        top: percent(y, 1848), height: percent(h, 1848)
      });
      const title = element('span', topic.label);
      title.className = 'shelf-spine-title';
      title.style.left = percent(print[i][0] - edges[i] - width / 2, width);
      title.style.top = percent(print[i][1] - y - h / 2, h);
      title.dataset.length = topic.label.length;
      const leaf = element('i');
      leaf.className = 'shelf-leaf';
      // The head of each book follows the perspective slope of its own shelf.
      const head=[329,659,972,1287][rowIndex]-(edges[i]-edges[0])*.033;
      leaf.style.top=percent(head-y,h);
      leaf.hidden = true;
      leaf.setAttribute('aria-hidden', 'true');
      button.append(title, leaf);
      touchedBooks.set(topic.id, button);
      button.addEventListener('click', () => takeBook(topic.id));
      section.append(button);
    });
    by('shelf-buttons').append(section);
  });
  function step(delta) {
    const i=clamp(requested+delta);if(i===requested)return;
    requested=i;renderSlider(i);flip.go(i);
  }
  by('back-shelf').onclick=backShelf;
  slider.addEventListener('input',event=>{
    const next=clamp(Number(slider.value)-1);
    if(next!==requested){requested=next;renderSlider(next);}
    flip.scrub(next,event.detail?.position);
  });
  slider.addEventListener('change',()=>flip.finishScrub());
  const rand = n => Math.floor(Math.random()*n);

  // Pick unique questions first. A question printed under two topics still gets
  // one ticket, then one of its physical homes is selected for this draw.
  function makePicker(catalog) {
    const locations = new Map();
    for (const category of catalog) for (const topic of category.topics) {
      topic.questions.forEach((question,index) => {
        if (!locations.has(question.id)) locations.set(question.id, []);
        locations.get(question.id).push({category,topic,question,index});
      });
    }
    let bag = [], last = null;
    return () => {
      if (!bag.length) {
        bag = [...locations.keys()];
        for (let i=bag.length-1; i>0; i--) {
          const j=rand(i+1);
          [bag[i],bag[j]]=[bag[j],bag[i]];
        }
        if (bag.length>1 && bag[bag.length-1]===last)
          [bag[0],bag[bag.length-1]]=[bag[bag.length-1],bag[0]];
      }
      if (!bag.length) return null;
      last=bag.pop();
      const homes=locations.get(last);
      return homes[rand(homes.length)];
    };
  }


  const pick=makePicker(catalog);
  const shelfScreen = by('shelf-screen');
  const readerScreen = by('reader-screen');
  const drawMotion = window.createShelfDraw({
    root, art:by('shelf-art'), reader:readerScreen, cover:by('book-cover')
  });
  function ready(){return !opening && !root.hidden && !root.inert && root.dataset.screen==='shelf' && !practice.active && !document.hidden;}
  function releaseOpening() {
    const taking=opening?.kind==='take';
    opening=null;
    if(taking) {
      drawMotion.take.cancel();
      flip.reset(current);
    } else {
      drawMotion.cancel();
      sound.stopShake();
    }
    delete root.dataset.opening;
    shelfScreen.inert=readerScreen.inert=false;
    root.removeAttribute('aria-busy');
    by('draw-book').disabled=false;
  }
  function finishOpening(entry) {
    if(opening!==entry)return;
    releaseOpening();
    const {card,kind}=entry;
    show('reader');
    if(book.topic!==card.topic || current!==card.index ||
        printedQuestion!==card.topic.id+'/'+card.question.id) {
      layOutBook(card.topic.id,card.index);
    }
    requested=card.index;
    renderSlider(requested);
    recordReadingPosition(false);
    by('book-live').textContent=(kind==='draw'?'抽中':'')+card.topic.label+'，第'+(card.index+1)+'题';
    if(!document.hidden)by(kind==='draw'?'answer-btn':'back-shelf').focus({preventScroll:true});
  }
  async function enterFromShelf(card,kind) {
    const address=[card.category.id,card.topic.id,card.question.id].join('/');
    const entry={card,kind,address};
    opening=entry;
    const taking=kind==='take';
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Reserve a single history entry before animation. Only the settled
    // destination is recorded as read, after the selected book has opened.
    if(taking)history.pushState({fromBookshelf:true,topicKey:card.category.id+'/'+card.topic.id,index:card.index},'','#'+address);
    else history.pushState({...history.state,fromBookshelf:true,drawTarget:address},'',location.href);
    root.dataset.opening=kind;
    root.setAttribute('aria-busy','true');
    by('draw-book').disabled=true;
    shelfScreen.inert=readerScreen.inert=true;
    sound.unlock();
    const motionOptions={
      button:touchedBooks.get(card.topic.id),title:card.topic.label,reduced,
      prepareReader() {
        if(opening!==entry)return;
        readerScreen.hidden=false;
        layOutBook(card.topic.id,card.index);
      },
      showReader() { if(opening===entry)show('reader'); }
    };
    try {
      if(taking) {
        if(!reduced)await drawMotion.take.play(motionOptions);
      } else {
        await drawMotion.play({...motionOptions,
          onShake({releaseAt,landAt}) {
            if(!reduced && opening===entry)sound.playShake({
              releaseAt:releaseAt/1000,landAt:landAt/1000,scheduleLanding:false
            });
          },
          onDrop() {if(!reduced && opening===entry)sound.playShake({landAt:0});}
        });
      }
    } catch(error) {
      console.warn('开书动效中断，直接打开已选题目。',error);
    } finally {
      finishOpening(entry);
    }
  }
  function takeBook(id) {
    if(!ready())return;
    const next=books.get(id);
    const index=lastReadIndex(next.topic);
    return enterFromShelf({category:next.cat,topic:next.topic,index,question:next.topic.questions[index]},'take');
  }
  function draw() {
    if(!ready())return;
    const card=pick();
    if(!card)return;
    return enterFromShelf(card,'draw');
  }
  window.addEventListener('keydown', event => {
    if(opening && event.key==='Escape') {
      event.preventDefault();
      history.back();
    }
  });
  function finishSuspendedOpening(){ if(opening)finishOpening(opening); }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)finishSuspendedOpening();});
  addEventListener('pagehide',finishSuspendedOpening);
  let lastShake=-2000, previousImpulse=null, gravity=null, monitoring=false,permission='unknown';
    function motion(e) {
      if(!ready()){previousImpulse=null;return;}
      const now=performance.now();
      if(now-lastShake<1550)return;
      const vector=v=>v&&[v.x,v.y,v.z].every(Number.isFinite)?[v.x,v.y,v.z]:null;
      let force=vector(e.acceleration);
      if (!force) {
        const sample=vector(e.accelerationIncludingGravity);if(!sample)return;
        gravity=gravity?gravity.map((n,i)=>.85*n+.15*sample[i]):sample;
        force=sample.map((n,i)=>n-gravity[i]);
      }
      const length=Math.hypot(...force);if(length<11)return;
      const direction=force.map(n=>n/length);
      if(previousImpulse){
        const dt=now-previousImpulse.at;
        const dot=direction.reduce((sum,n,i)=>sum+n*previousImpulse.direction[i],0);
        if(dt>=35 && dt<=520 && dot<-.38) {
          previousImpulse=null;lastShake=now;draw();return;
        }
        if(dt<250 && dot>.1)return;
      }
      previousImpulse={at:now,direction};
    }
    function listenMotion(){
      if(monitoring)return;
      monitoring=true;window.addEventListener('devicemotion',motion,{passive:true});
    }
    function armMotion() {
      const Device=window.DeviceMotionEvent;
      if(window.kaikoulianIOS || !Device || permission!=='unknown')return;
      if(typeof Device.requestPermission!=='function'){permission='granted';listenMotion();return;}
      permission='pending';
      try {
        Promise.resolve(Device.requestPermission()).then(value=>{
          permission=value;if(value==='granted')listenMotion();
        }).catch(()=>{permission='denied';});
      } catch {permission='denied';}
    }
    if(window.DeviceMotionEvent && typeof window.DeviceMotionEvent.requestPermission!=='function')armMotion();
    by('draw-book').addEventListener('click',event=>{
      if(!ready())return;
      if(event.isTrusted)armMotion();
      draw();
    });

  function freeze() {
    flip.reset(current);requested=current;renderSlider(current);writePage(false);
    sound.stop();remember();
  }
  by('answer-btn').onclick=()=>{freeze();practice.start(choice());};
  by('card-sample').onclick=()=>{freeze();practice.sample(choice());};
  by('card-history').onclick=()=>{
    const record=reviewRecord;
    if(record){freeze();practice.history(record.session,record.index);}
  };
  by('open-history').onclick=()=>{sound.stop();practice.growth();};
  by('open-services').onclick=()=>practice.settings();
  root.addEventListener('keydown',e=>{
    if(practice.active || opening || root.dataset.screen!=='reader')return;
    if(e.key==='Escape'){e.preventDefault();backShelf();}
    else {
      if(e.target.closest('input,textarea,select,[contenteditable="true"]') || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey)return;
      const vertical=['ArrowUp','ArrowDown','PageUp','PageDown'].includes(e.key);
      const reading=e.target.closest('#page-reading');
      if(vertical && reading && reading.scrollHeight>reading.clientHeight+1)return;
      if(!vertical && !['ArrowLeft','ArrowRight'].includes(e.key))return;
      e.preventDefault();
      step(['ArrowRight','ArrowDown','PageDown'].includes(e.key)?1:-1);
    }
  });
  function applyAddress(event) {
    if(practice.active)return;
    // WebKit can deliver the hashchange for Back after the next book was
    // selected. Its old URL must not cancel the freshly started transition.
    if(event?.type==='hashchange' && event.newURL!==location.href)return;
    if(opening && event?.type==='hashchange' &&
        (opening.kind==='take' ? location.hash==='#'+opening.address :
          history.state?.drawTarget===opening.address))return;
    if (opening) releaseOpening();
    // Reopening a tab or using Forward halfway through a draw restores the selected question.
    if (history.state?.drawTarget) {
      const {drawTarget,...state} = history.state;
      history.replaceState(state,'','#'+drawTarget);
    }
    let hash=location.hash.slice(1), state=history.state;
    const migrated=window.resolveLegacyPracticeRoute(hash,state);
    if(migrated){hash=migrated.hash;state=migrated.state;history.replaceState(state,'','#'+hash);}
    const [cat,id,qid,detail]=hash.split('/');
    const next=books.get(id);
    if(next && (cat===next.cat.id||cat==='book')){
      let i=cat==='book'&&/^\d+$/.test(qid||'') ? Number(qid)-1 : next.topic.questions.findIndex(q=>q.id===qid);
      if((i==null || i<0) && state?.topicKey===next.cat.id+'/'+id)i=state.index;
      const actual=next.topic.questions[i];
      if(choice()?.topic!==next.topic || !actual || current!==i)openBook(id,i>=0?i:undefined);
      if(detail==='sample' && actual && window.practiceQuestionAssets[actual.id]?.sample){
        writePage(false);practice.sample(choice());
      }
      return;
    }
    const before=choice();
    shelf(!!before);
    // Retired category-only addresses now land on the corresponding shelf row.
    const category=catalog.find(item=>item.id===cat);
    if(category?.topics.length)touchedBooks.get(category.topics[0].id)?.focus({preventScroll:true});
  }
  addEventListener('popstate',applyAddress);
  addEventListener('hashchange',applyAddress);
  applyAddress();
})();
