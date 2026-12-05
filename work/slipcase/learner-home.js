// The four learner destinations use the published questions and the existing practice journal.
(() => {
  'use strict';
  function element(tag, style, value) {
    const node=document.createElement(tag);
    if (style) node.className=style;
    if (value!==undefined) node.textContent=value;
    return node;
  }
  function action(text, style, run) {
    const control=element('button',style,text);
    control.type='button';
    control.addEventListener('click',run);
    return control;
  }
  function section(title, count) {
    const block=element('section','lh-section'), heading=element('div','lh-section-head');
    heading.append(element('h2','',title));
    if (count) heading.append(element('span','lh-count',count));
    block.append(heading);
    return block;
  }
  function empty(title, note) {
    const block=element('div','lh-empty');
    block.append(element('h3','',title),element('p','',note));
    return block;
  }
  function prettyDate(time) {
    return new Date(time).toLocaleDateString('zh-CN',{month:'long',day:'numeric'});
  }
  function numberOf(question,index) {
    return String(question.number || index+1).padStart(2,'0');
  }
  window.createLearnerHome=function({catalog,questions,store,start,startMock,openRecord,openGrowth,openShelf,settings,openSample}) {
    const home=document.getElementById('learner-home'), content=document.getElementById('lh-content');
    const scroll=document.getElementById('lh-scroll'), bar=document.getElementById('lh-tabs');
    const titles={practice:'练习',courses:'课程',records:'记录',profile:'我的'};
    const icons={practice:'M4 5h12v13H4z M8 9h4 M8 12h3 M16 7h3v14H7',courses:'M3 5q5-2 9 1 4-3 9-1v13q-5-2-9 1-4-3-9-1z M12 6v13',records:'M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h6',profile:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 21v-2a8 8 0 0 1 16 0v2'};
    const all=[...questions.values()], categories=catalog.filter(category=>category.count || category.topics.some(t=>t.questions.length));
    const selectedFromAddress=()=>new URL(location.href).searchParams.get('view');
    let tab=titles[selectedFromAddress()] ? selectedFromAddress() : 'practice';
    let filter='',sessions=[],loadError='',loading=true,fetchId=0,filterRecord='all',scrollAt={},buttonBusy=false;
    const detailsOpen=new Set();
    for (const [id,title] of Object.entries(titles)) {
      const control=action(title,'lh-tab',()=>go(id));
      control.dataset.tab=id;
      const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
      icon.setAttribute('viewBox','0 0 24 24'); icon.setAttribute('aria-hidden','true');
      const path=document.createElementNS(icon.namespaceURI,'path');
      path.setAttribute('d',icons[id]);icon.append(path);control.prepend(icon);bar.append(control);
    }
    function go(id,{address=true,focus=true}={}) {
      if (!titles[id]) return;
      scrollAt[tab]=scroll.scrollTop;
      tab=id;
      if(address) {
        const url=new URL(location.href); url.searchParams.set('view',id); url.hash='';
        if(url.href!==location.href) history.pushState({...history.state},'',url);
      }
      render();scroll.scrollTop=scrollAt[id] || 0;
      if(focus) content.querySelector('h1')?.focus({preventScroll:true});
      refresh();
    }
    function refresh() {
      const ticket=++fetchId;
      return store.list().then(list=>{
        if(ticket!==fetchId) return;
        sessions=[...list].reverse();loadError='';loading=false;
        if(tab!=='courses' && !home.inert && !home.hidden) render();
      }).catch(()=>{
        if(ticket!==fetchId) return;
        loading=false;loadError='暂时读不到练习记录';render();
      });
    }
    function categoryLabel(q) {
      return categories.find(c=>q.categories?.includes(c.id) || c.topics.some(t=>t.questions.some(item=>item.id===q.id)))?.label || '';
    }
    function disclosure(key, style) {
      const d=element('details',style);
      d.open=detailsOpen.has(key);
      d.addEventListener('toggle',()=>{if(d.isConnected) {if(d.open) detailsOpen.add(key); else detailsOpen.delete(key);}});
      return d;
    }
    function filters(items,current,select) {
      const wrap=element('div','lh-filters');wrap.setAttribute('role','group');wrap.setAttribute('aria-label','筛选');
      for(const [id,label] of items) {
        const b=action(label,'lh-filter',()=>{select(id);render();content.querySelector('.lh-filter[aria-pressed="true"]')?.focus({preventScroll:true});});
        b.setAttribute('aria-pressed',String(current===id));wrap.append(b);
      }
      return wrap;
    }
    function questionRow(q,index) {
      const item=disclosure('q:'+q.id,'lh-row');
      const summary=element('summary'), wrap=element('span','lh-row-copy');
      wrap.append(element('strong','',q.title),element('small','',categoryLabel(q)));
      summary.append(element('span','lh-folio',numberOf(q,index)),wrap);
      const body=element('div','lh-row-body');
      window.renderQuestionBody(body,q.paragraphs || []);
      body.append(action('练习这道题','lh-button',()=>start(q)));
      item.append(summary,body);
      return item;
    }
    function recordStatus(a){
      return store.deliveryLabel?.(a) || (a.coaching?.length?'已出点评':'已保存');
    }
    function sessionCard(s) {
      const card=element('article','lh-session'), head=element('div','lh-session-head');
      const completed=s.attempts?.length || 0;
      head.append(element('strong','',s.mode==='mock'?'整套模考':'单题练习'),element('time','',prettyDate(s.endedAt)+' '+new Date(s.endedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})));
      card.append(head);
      if (s.incomplete) {
        const resume=element('div','lh-resume');
        resume.append(element('span','','已完成 '+completed+' / '+(s.questionIds?.length || completed)+' 题'),action('继续模考','lh-text',()=>launchMock(s)));
        card.append(resume);
      }
      for(const [i,a] of (s.attempts || []).entries()) {
        const b=action('','lh-record',()=>openRecord(s.id,i));
        b.append(element('strong','',a.title),element('span','lh-state',recordStatus(a)));card.append(b);
      }
      return card;
    }
    async function launchMock(session) {
      if(buttonBusy) return;
      buttonBusy=true;
      try { await startMock(session); }
      finally { buttonBusy=false; }
    }
    function practice() {
      const answered=new Set(sessions.flatMap(s=>s.attempts.map(a=>a.questionId)));
      const next=all.find(q=>!answered.has(q.id)) || all[0];
      if (!next) {content.append(empty('题库正在准备','有题目发布后，可以在这里开始练习。'));return;}
      const grid=element('div','lh-top');
      const single=element('article','lh-feature');
      single.append(element('span','lh-kicker','单题练习'),element('h2','',next.title),action('开始练习 →','lh-button lh-main',()=>start(next)));
      const mock=element('article','lh-mock');
      const pending=sessions.find(s=>s.incomplete && s.questionIds?.every(id=>questions.has(id)));
      mock.append(element('span','lh-kicker','模拟考场'),element('h2','','整套模考'),
        element('p','',pending?'已完成 '+pending.attempts.length+' / '+pending.questionIds.length+' 题':'连续作答 '+Math.min(2,all.length)+' 题，交卷后逐题复盘'),
        action(pending?'继续模考 →':'进入模考 →','lh-button lh-outline',()=>launchMock(pending)));
      grid.append(single,mock);content.append(grid);
      const bank=section('题库',all.length+' 道题');
      bank.querySelector('.lh-section-head').append(action('题架选题 ›','lh-text',openShelf));
      bank.append(filters([['','全部'],...categories.map(c=>[c.id,c.label])],filter,id=>{filter=id;}));
      const list=element('div','lh-list');
      all.forEach((q,i)=>{if(!filter || q.categories?.includes(filter) || catalog.find(c=>c.id===filter)?.topics.some(t=>t.questions.some(v=>v.id===q.id))) list.append(questionRow(q,i));});
      bank.append(list);content.append(bank);
    }
    function courses() {
      const reading=section('题型导读'), list=element('div','lh-lessons');
      for(const c of categories) {
        const notes=window.learnerTypeReadings?.[c.id];
        if(!notes?.length) continue;
        const card=disclosure('course:'+c.id,'lh-lesson'), heading=element('summary');
        const copy=element('span','lh-row-copy');copy.append(element('strong','',c.label),element('small','',notes.map(n=>n.title).slice(0,2).join(' · ')));
        heading.append(copy);card.append(heading);
        const body=element('div','lh-lesson-body');
        for(const note of notes) body.append(element('h3','',note.title),element('p','',note.text));
        body.append(action('练习这类题','lh-button',()=>{filter=c.id;go('practice');content.querySelector('.lh-section')?.scrollIntoView({block:'start'});}));
        card.append(body);list.append(card);
      }
      reading.append(list.childElementCount?list:empty('暂无题型导读','题型学习材料发布后会出现在这里。'));content.append(reading);
      const media=section('逐题学习'), resources=element('div','lh-list');
      for(const q of all) {
        const a=window.practiceQuestionAssets?.[q.id];
        if(!a?.sample && !a?.film) continue;
        const d=disclosure('media:'+q.id,'lh-lesson');
        d.append(element('summary','',q.title));
        const area=element('div','lh-lesson-body');
        if(a.sample) area.append(action('打开点评示例','lh-button',()=>openSample(q)));
        if(a.film) {const video=element('video');video.controls=true;video.playsInline=true;video.preload='none';video.src=a.film;video.setAttribute('aria-label',q.title+' 读题视频');area.append(video);}
        d.append(area);resources.append(d);
      }
      media.append(resources.childElementCount?resources:empty('还没有逐题讲解','当前题库暂未发布配套视频或点评示例。'));content.append(media);
    }
    function records() {
      content.append(filters([['all','全部'],['practice','单题'],['mock','模考']],filterRecord,id=>{filterRecord=id;}));
      const list=element('div','lh-list');
      for(const s of sessions.filter(s=>filterRecord==='all' || s.mode===filterRecord)) list.append(sessionCard(s));
      if(loading) list.append(empty('正在读取记录',''));
      else if(loadError) {const e=empty(loadError,'已保存的作答可以稍后再查看。');e.append(action('重试','lh-button',refresh));list.append(e);}
      else if(!list.childElementCount) {const e=empty('暂无'+(filterRecord==='mock'?'模考':filterRecord==='practice'?'单题':'练习')+'记录','完成作答后，可以在这里回听录音、查看点评。');e.append(action('去练习','lh-button',()=>go('practice')));list.append(e);}
      content.append(list);
    }
    function profile() {
      const numbers=section('我的练习'), stats=element('div','lh-stats');
      const attempts=sessions.flatMap(s=>s.attempts);
      for(const [n,label] of [[new Set(sessions.map(s=>new Date(s.endedAt).toDateString())).size,'练习天数'],[attempts.length,'累计作答'],[sessions.filter(s=>s.mode==='mock'&&!s.incomplete).length,'完成模考']]) {
        const cell=element('div');cell.append(element('strong','',loading || loadError?'—':n),element('span','',label));stats.append(cell);
      }
      numbers.append(stats);content.append(numbers);
      const more=section('练习管理'), links=element('div','lh-list');
      links.append(action('我的练习记录','lh-menu',()=>go('records')),action('成长记录','lh-menu',openGrowth));
      if (window.kaikoulianIOS?.openSettings) links.append(action('服务设置','lh-menu',settings));
      more.append(links);content.append(more);
    }
    function render(){
      const oldFocus=content.contains(document.activeElement)?document.activeElement:null;
      const oldFocusIndex=oldFocus?[...content.querySelectorAll('button, summary')].indexOf(oldFocus):-1;
      content.replaceChildren();document.title='开口练 · '+titles[tab];
      for(const b of bar.children) { if(b.dataset.tab===tab)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');}
      const head=element('header','lh-head'), h1=element('h1','',tab==='records'?'练习记录':tab==='profile'?'我的主页':titles[tab]);h1.tabIndex=-1;
      head.append(h1);if(tab==='practice') head.append(element('time','',new Date().toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'})));
      content.append(head);({practice,courses,records,profile})[tab]();
      if(oldFocusIndex>=0) content.querySelectorAll('button, summary')[oldFocusIndex]?.focus({preventScroll:true});
    }
    addEventListener('practice-delivery',()=>{if (!home.hidden) refresh();});
    addEventListener('pageshow',()=>{if (!home.hidden) refresh();});
    render(); refresh();
    return {get title(){return titles[tab];},go,refresh,restore(){go(titles[selectedFromAddress()]?selectedFromAddress():'practice',{address:false,focus:false});}};
  };
})();
