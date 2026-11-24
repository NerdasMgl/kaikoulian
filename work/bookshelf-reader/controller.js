(() => {
  'use strict';
  const root = document.getElementById('book-app');
  const by = id => root.querySelector('#'+id);
  const catalog = JSON.parse(document.getElementById('book-data').textContent);
  const embedded = root.dataset.inline === 'true';
  const books = new Map();
  for (const cat of catalog) for (const topic of cat.topics) books.set(topic.id,{cat,topic});
  const storeKey = 'kaikoulian-bookshelf-preview-v1';
  let memory = {positions:{},marks:{},recent:[]};
  function acceptMemory(value) {
    if (value?.positions && Array.isArray(value.recent)) memory=value;
  }
  try { acceptMemory(JSON.parse(localStorage.getItem(storeKey))); } catch {}
  if (embedded) acceptMemory(window.openai?.widgetState?.privateContent?.memory);
  let book = books.get('events'), current = 0, requested=0, timer=null, openedAt=0, dialogTrigger=null, activeDialog='';
  const touchedBooks = new Map();
  const fitQuestion=window.createReaderFit(by('page-reading'));
  const freshState = () => ({screen:root.dataset.screen,book:book.topic.id,i:current,memory});
  function persist() {
    try {localStorage.setItem(storeKey,JSON.stringify(memory));} catch {}
    if (embedded) window.openai?.setWidgetState?.({modelContent:{专题:book.topic.label,题号:current+1,页面:root.dataset.screen},privateContent:freshState()})?.catch(()=>{});
  }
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
    current=i;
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
  const slider=by('page-slider'), rail=window.createBookRail(slider);
  function renderSlider(i) {rail.render(i,max()+1);}
  function address(page,index=current) {
    return page==='shelf'?'#shelf':'#book/'+book.topic.id+'/'+(index+1);
  }
  function route(page,push=false) {
    if(embedded)return;
    const hash=address(page);if(hash===location.hash)return;
    try {history[push?'pushState':'replaceState']({bookPreview:true},'',hash);} catch {}
  }
  function recordPosition() {
    memory.positions[book.topic.id]=current;
    memory.recent=[{topic:book.topic.id,i:current},...memory.recent.filter(e=>e.topic!==book.topic.id||e.i!==current)].slice(0,12);
  }
  const flip=window.createBookFlip({surface:by('page-surface'),canvas:by('flip-canvas'),getPage:at,onChange:render,onSettle:i=>{
    requested=current=i;renderSlider(i);recordPosition();route('reader');persist();by('book-live').textContent=book.topic.label+'，第 '+(i+1)+' 题';
  }});
  function show(screen) {
    if(screen!=='reader')rail.cancel();
    root.dataset.screen=screen;by('shelf-screen').hidden=screen!=='shelf';by('reader-screen').hidden=screen!=='reader';
  }
  function openBook(topic,i,remember=true) {
    book=books.get(topic)||books.get('events');
    current=requested=clamp(i??memory.positions[book.topic.id]??0);
    flip.reset(current);show('reader');render(current);renderSlider(current);
    if(remember){recordPosition();route('reader',true);persist();by('back-shelf').focus({preventScroll:true});}
  }
  function drawShelfMarks() {
    const last=memory.recent[0];
    for(const [id,button] of touchedBooks) {
      const topic=books.get(id).topic;
      const has=last?.topic===id && !!topic.questions[last.i];
      const leaf=button.querySelector('.shelf-leaf');
      leaf.hidden=!has;
      if(has) {
        const progress=topic.questions.length===1 ? .5 : last.i/(topic.questions.length-1);
        leaf.style.left=(15+70*progress)+'%';
      }
      button.setAttribute('aria-label',topic.label+'，'+topic.questions.length+'题'+(has?'，书签在第'+(last.i+1)+'题':''));
    }
  }
  function shelf(remember=true) {
    flip.reset(current);show('shelf');drawShelfMarks();
    if(remember){route('shelf',true);persist();touchedBooks.get(book.topic.id)?.focus({preventScroll:true});}
  }
  // Hotspots follow the physical book spines in the approved full-shelf artwork.
  const rows = [
    {y:310,h:275,edges:[130,221,314,410,495,582,670,753]},
    {y:645,h:235,edges:[151,251,344,438,534,634,733]},
    {y:960,h:247,edges:[168,278,389,503,625,744]},
    {y:1283,h:225,edges:[146,238,331,419,503,593,685,780]}
  ];
  catalog.forEach((cat,r)=>cat.topics.forEach((t,j)=>{
    const {y,h,edges}=rows[r],b=element('button');b.type='button';b.className='shelf-spot';b.dataset.cat=cat.id;b.dataset.topic=t.id;
    Object.assign(b.style,{left:edges[j]/851*100+'%',width:(edges[j+1]-edges[j])/851*100+'%',top:y/1848*100+'%',height:h/1848*100+'%'});
    const leaf=element('i');leaf.className='shelf-leaf';leaf.hidden=true;leaf.setAttribute('aria-hidden','true');
    const head=[329,659,972,1287][r]-(edges[j]-edges[0])*.033;
    leaf.style.top=(head-y)/h*100+'%';
    b.append(leaf);
    touchedBooks.set(t.id,b);b.addEventListener('click',()=>openBook(t.id));by('shelf-buttons').append(b);
  }));
  function step(delta) {
    const i=clamp(requested+delta);if(i===requested)return;
    requested=i;renderSlider(i);flip.go(i);
  }
  by('back-shelf').onclick=()=>shelf();
  slider.addEventListener('input',event=>{
    const next=clamp(Number(slider.value)-1);
    if(next!==requested){requested=next;renderSlider(next);}
    flip.scrub(next,event.detail?.position);
  });
  slider.addEventListener('change',()=>flip.finishScrub());
  const randoms=new Map();
  for(const {topic} of books.values())topic.questions.forEach((q,i)=>{if(!randoms.has(q.id))randoms.set(q.id,{topic:topic.id,i});});
  const pool=[...randoms.values()];
  by('draw-book').onclick=()=>{const q=pool[Math.floor(Math.random()*pool.length)];openBook(q.topic,q.i);};
  function showDialog(kind,title) {
    dialogTrigger=document.activeElement;activeDialog=kind;
    by('dialog-title').textContent=title;const body=by('dialog-body');body.replaceChildren();by('book-dialog').hidden=false;
    by('reader-screen').inert=true;by('shelf-screen').inert=true;
    by('close-dialog').focus({preventScroll:true});return body;
  }
  function closeDialog() {
    if(by('book-dialog').hidden)return;
    clearInterval(timer);timer=null;activeDialog='';by('book-dialog').hidden=true;by('reader-screen').inert=false;by('shelf-screen').inert=false;dialogTrigger?.focus({preventScroll:true});
  }
  by('close-dialog').onclick=closeDialog;
  by('book-dialog').addEventListener('click',e=>{if(e.target===by('book-dialog'))closeDialog();});
  function elapsed(){const seconds=Math.floor((Date.now()-openedAt)/1000);return String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');}
  by('answer-btn').onclick=()=>{
    flip.reset(current);requested=current;renderSlider(current);recordPosition();route('reader');persist();
    const p=at(current),body=showDialog('answer','口述作答');openedAt=Date.now();
    const prompt=element('div');
    window.renderQuestionBody(prompt,p.question.paragraphs);
    body.append(element('small',p.topic+' · 第 '+p.number+' 题'),prompt);
    if(p.question.material){const m=by('q-material').cloneNode(true);m.removeAttribute('id');m.querySelector('[id]')?.removeAttribute('id');m.hidden=false;body.append(m);}
    const clock=element('p','00:00');clock.className='oral-clock';clock.setAttribute('role','timer');
    const desc=element('p','口述计时 · 建议 3 分钟');
    const bar=element('div');bar.className='oral-actions';
    const done=element('button','完成作答');done.className='oral-button';done.type='button';
    body.append(clock,desc,bar);bar.append(done);
    timer=setInterval(()=>{clock.textContent=elapsed();},250);
    done.onclick=()=>{if(timer!==null){clock.textContent=elapsed();clearInterval(timer);timer=null;desc.textContent='本次口述用时';done.textContent='返回题页';}else closeDialog();};
    if(!embedded){const a=element('a','打开原版练习');a.href='slipcase/index.html#'+[book.cat.id,book.topic.id,p.question.id].map(encodeURIComponent).join('/');a.className='oral-link';bar.append(a);}
  };
  by('open-history').onclick=()=>{
    const body=showDialog('recent','最近读过');if(!memory.recent.length)body.append(element('p','翻开一本题册后，可以在这里回到看过的题目。'));
    for(const row of memory.recent){const found=books.get(row.topic),q=found?.topic.questions[row.i];if(!q)continue;const b=element('button');b.type='button';b.className='recent-row';b.append(element('small',found.topic.label+' · 第 '+(row.i+1)+' 题'),document.createTextNode(window.readerQuestionTitle(q)||q.paragraphs[0].slice(0,23)+'…'));b.onclick=()=>{closeDialog();openBook(row.topic,row.i);};body.append(b);}
  };
  by('open-services').onclick=()=>showDialog('settings','服务设置').append(element('p','题本预览支持本地口述计时。录音与点评服务可在开口练 App 中设置。'));
  root.addEventListener('keydown',e=>{
    if(activeDialog){
      if(e.key==='Escape'){e.preventDefault();closeDialog();}
      if(e.key==='Tab'){
        const items=[...by('book-dialog').querySelectorAll('button,a,summary')],first=items[0],last=items.at(-1);
        if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
        if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
      }
    }else if(root.dataset.screen==='reader'){
      if(e.key==='Escape'){e.preventDefault();shelf();}
      else {
        if(e.target.closest('input,textarea,select,[contenteditable="true"]') || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey)return;
        const vertical=['ArrowUp','ArrowDown','PageUp','PageDown'].includes(e.key);
        const reading=e.target.closest('#page-reading');
        if(vertical && reading && reading.scrollHeight>reading.clientHeight+1)return;
        if(!vertical && !['ArrowLeft','ArrowRight'].includes(e.key))return;
        e.preventDefault();
        step(['ArrowRight','ArrowDown','PageDown'].includes(e.key)?1:-1);
      }
    }
  });
  function applyLocation() {
    closeDialog();
    const hash=location.hash.slice(1).split('/');
    if(hash[0]==='shelf')shelf(false);
    else if(hash[0]==='book'&&books.has(hash[1])) {
      openBook(hash[1],/^\d+$/.test(hash[2]||'')?Number(hash[2])-1:undefined,false);
      recordPosition();persist();
    }
    else openBook('events',memory.positions.events??0,false);
  }
  function restore(s) {
    acceptMemory(s?.memory);
    if(s?.screen==='shelf')shelf(false);
    else openBook(books.has(s?.book)?s.book:'events',s?.i??memory.positions.events??0,false);
  }
  drawShelfMarks();
  if(embedded){
    restore(window.openai?.widgetState?.privateContent);
    window.addEventListener('openai:set_globals',e=>{
      const s=e.detail?.globals?.widgetState?.privateContent;if(!s)return;
      if(s.screen===root.dataset.screen&&s.book===book.topic.id&&s.i===current)return;
      restore(s);
    });
  }else{window.addEventListener('hashchange',applyLocation);applyLocation();}
})();
