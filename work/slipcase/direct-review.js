(() => {
  'use strict';

  window.mountDirectReview = ({state,shell,report,attempt,make,button,openQuote}) => {
    const restoreDirect=state.dataset.directAttempt===attempt.id && state.dataset.directMode==='independent';
    const path='/api/app/practices/'+encodeURIComponent(attempt.id)+'/direct-review';
    const nav=make('div','direct-methods');
    nav.setAttribute('role','group');
    nav.setAttribute('aria-label','点评方式');
    const panel=make('section','direct-panel');
    panel.setAttribute('aria-label','模型直接评');
    panel.hidden=true;
    const formal=button('按本题细则评','direct-method',()=>switchTo(false));
    const direct=button('模型直接评','direct-method',()=>switchTo(true));
    nav.append(formal,direct);
    state.prepend(nav);
    state.append(panel);
    let revision=0, timer=0, ready=null;
    const active = key => key===revision && !panel.hidden && panel.isConnected;

    function switchTo(useDirect) {
      clearTimeout(timer);
      const key=++revision;
      formal.setAttribute('aria-pressed',String(!useDirect));
      direct.setAttribute('aria-pressed',String(useDirect));
      state.dataset.directAttempt=attempt.id;
      state.dataset.directMode=useDirect ? 'independent' : 'formal';
      panel.hidden=!useDirect;
      shell.hidden=useDirect;
      if (key>1) state.dispatchEvent(new Event('learner-feedback-tab',{bubbles:true}));
      if (!useDirect) return;
      if (ready) draw(ready);
      else update(key,'POST');
    }
    function note(message,action) {
      const text=make('p','direct-notice',message);
      text.setAttribute('role','status');
      panel.replaceChildren(text);
      if (action) panel.append(action);
    }
    async function update(key,method) {
      if (!active(key)) return;
      if (!panel.children.length) note('正在读取这次作答的对照。');
      const controller=new AbortController(), timeout=setTimeout(()=>controller.abort(),20000);
      try {
        const response=await fetch(path,{method,headers:{...window.kaikoulianIOS?.headers,'X-Practice-Cloud':attempt.cloudScope},signal:controller.signal,credentials:'omit',redirect:'error',cache:'no-store'});
        if (!response.ok) throw new Error();
        const result=await response.json();
        if (!active(key)) return;
        if (result.state==='ready') {
          ready=result.report;
          draw(ready);
        } else if (result.state==='new') {
          await update(key,'POST');
        } else if (result.state==='failed') {
          note('这份对照暂未生成。你的细则点评仍可查看。',button('重试模型直评','direct-action',()=>update(key,'POST')));
        } else if (['queued','running','waiting'].includes(result.state)) {
          note(result.state==='waiting' ? '细则点评完成后，系统会开始生成对照。' : '正在独立阅读同一份原话。你可以先看细则点评，之后从记录回来。');
          timer=setTimeout(()=>update(key,'GET'),3500);
        } else throw new Error();
      } catch {
        if (active(key)) note('暂时没有连上服务。',button('重新查看','direct-action',()=>update(key,'GET')));
      } finally { clearTimeout(timeout); }
    }
    function draw(result) {
      const heading=make('h2','','模型直接评');
      const desc=make('p','direct-intro','模型只读本题和你的原话，独立给出这份意见。');
      const scores=make('div','direct-scores');
      for (const [title,value] of [['细则估分',report.score],['直评估分',result.score]]) {
        const item=make('div','');
        item.append(make('span','',title),make('strong','',Number.isInteger(value) ? String(value) : '依据不足'));
        scores.append(item);
      }
      panel.replaceChildren(heading,desc,scores,make('p','direct-summary',result.summary));
      const letters=Array.from(attempt.transcript);
      const primary=(report.findings || []).filter(item=>item.kind==='strength' || item.kind==='gap');
      for (const row of result.observations) {
        const section=make('article','lf-finding');
        section.append(make('p','lf-detail',row.text));
        const refs=make('div','lf-refs');
        for (const ref of row.refs) {
          if (!Number.isInteger(ref.left) || !Number.isInteger(ref.right) || ref.left<0 || ref.right<=ref.left || letters.slice(ref.left,ref.right).join('')!==ref.quote) continue;
          const link=button('','lf-ref',()=>openQuote(link,ref));
          link.append(make('b','','看原话'),make('span','',ref.quote));
          refs.append(link);
        }
        section.append(refs);
        const related=primary.filter(item=>item.refs?.some(first=>row.refs.some(second=>first.left<second.right && second.left<first.right)));
        if (related.length) {
          const comparison=make('details','direct-related');
          comparison.append(make('summary','','细则怎样评这段原话'));
          for (const item of related) {
            comparison.append(make('strong','',item.kind==='strength' ? '答得好的地方' : '欠缺之处'),make('p','',item.text));
          }
          section.append(comparison);
        }
        panel.append(section);
      }
      if (result.next.trim()) panel.append(make('h3','','下次可以试试'),make('p','lf-detail',result.next));
    }
    switchTo(restoreDirect);
  };
})();
