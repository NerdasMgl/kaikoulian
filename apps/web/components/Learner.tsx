'use client';
import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import { AccountSettings } from './AccountSettings';
import {LearnerAPI,ApiError,entryRule,type PracticeRules,chooseMock,clock,shortDate,sourceText,stageLabel,type Learner as User,type Question,type Session,type Mode,type Thinking,type Credits,type Item} from '../../../packages/contracts/src/client';
import {lessons,courseNames} from '../../../packages/contracts/src/course';
import {CaptureSession,newDraft,recoverDraft,readableError,type Draft,type Reason} from '../../../packages/domain/src/recorder';
import {BrowserRecorder,BrowserDrafts,unlessOtherTabCapturing} from '../lib/browser-recording';
import ReportView from './Report';
import {BindLegacy,LegacyHistory} from './Legacy';
const uid=()=>crypto.randomUUID();
const abortAfter=(ms:number)=>AbortSignal.timeout(ms);
const tabs=[['practice','练习'],['course','课程'],['history','练习记录'],['me','我的']] as const;
type Tab=typeof tabs[number][0];
type Preparation={mode:Mode;ids:string[];parent?:string};
const phaseText:Record<string,string>={starting:'正在确认原音',uploading:'正在传送录音',validating:'原文件已保存，正在校验',accepted:'原音已受理',interrupted:'这次练习已中断',empty:'没有可上传的录音'};
function questionText(body:string){return body.split(/\n|(?=[（(][1-9][)）])/).filter(Boolean).map((s,i)=><p key={i}>{s}</p>)}
function device(){let d=localStorage.getItem('kkl.meeting.device');if(!d){d=uid();localStorage.setItem('kkl.meeting.device',d)}return d}
export default function Learner(){
  const [rules,setRules]=useState<PracticeRules|null>(null);
  const [api]=useState(()=>new LearnerAPI(process.env.NEXT_PUBLIC_MEETING_BASE_PATH||''));const [user,setUser]=useState<User|null>(null),[loaded,setLoaded]=useState(false),[catalog,setCatalog]=useState<Question[]>([]),[history,setHistory]=useState<Session[]>([]),[credits,setCredits]=useState<Credits|null>(null);
  const [tab,setTab]=useState<Tab>('practice'),[prep,setPrep]=useState<Preparation|null>(null),[thinking,setThinking]=useState<Thinking>('sequential'),[category,setCategory]=useState('全部'),[query,setQuery]=useState(''),[course,setCourse]=useState<keyof typeof lessons>('analysis');
  const [detail,setDetail]=useState<Session|null>(null), detailId=useRef<string|null>(null);const [room,setRoom]=useState<CaptureSession|null>(null),live=useRef<CaptureSession|null>(null);
  const [now,setNow]=useState(0),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(''),[register,setRegister]=useState(false),[drafts,setDrafts]=useState<Draft[]>([]);
  const [feedback,setFeedback]=useState<{attemptId?:string;reportId?:string;findingId?:string}|null>(null),[consents,setConsents]=useState<Record<string,unknown>[]>([]);
  const scope=useRef(''),me=useRef<User|null>(null),refreshing=useRef(false),ending=useRef(false),working=useRef(false);
  const redraw=()=>setNow(n=>n+1);void now;
  const navigate=(where:Tab)=>{if(live.current&&!live.current.closed)return;setPrep(null);setDetail(null);detailId.current=null;setFeedback(null);setTab(where);setError('');location.hash=where};
  const reload=useCallback(async()=>{
    const u=await api.get<User>('/me');const owner=location.origin+api.origin+'|'+u.id;
    me.current=u;scope.current=owner;setUser(u);
    const [qs,hs,cs,rs]=await Promise.all([api.get<{items:Question[]}>('/questions'),api.get<{items:Session[]}>('/history'),api.get<Credits>('/credits'),api.get<PracticeRules>('/rules')]);
    if(scope.current!==owner)return;setRules(rs);setCatalog(qs.items);setHistory(hs.items);setCredits(cs);
    setDrafts(await new BrowserDrafts(owner).list());
  },[api]);
  const show=useCallback(async(id:string)=>{
    const watched=scope.current;const s=await api.get<Session>('/sessions/'+id);
    if(scope.current===watched){detailId.current=id;setDetail(s);setPrep(null);setTab('history');location.hash='session/'+id}
  },[api]);
  const restore=useCallback(async(d:Draft,quiet=false)=>{
    const store=new BrowserDrafts(d.scope);
    await unlessOtherTabCapturing(d.scope,async()=>{
      const result=await recoverDraft(d,store,api,phase=>{if(!quiet)setMessage(phaseText[phase])});
      if(result==='accepted'||result==='empty')await reload();else setDrafts(await store.list());
    });
  },[api,reload]);
  useEffect(()=>{let mounted=true;void reload().then(async()=>{
    if(!mounted)return;const h=location.hash.slice(1);if(h.startsWith('session/'))await show(h.slice(8));else if(tabs.some(t=>t[0]===h))setTab(h as Tab);
    const store=new BrowserDrafts(scope.current);for(const d of await store.list()){if(!mounted)break;await restore(d,true).catch(e=>setError(readableError(e)))}
  }).catch(e=>{if(mounted&&!(e instanceof ApiError&&e.status===401))setError(readableError(e))}).finally(()=>{if(mounted)setLoaded(true)});return()=>{mounted=false}},[reload,restore,show]);
  useEffect(()=>{if(!user)return;const fn=()=>{if(live.current&&!live.current.closed)return;const h=location.hash.slice(1);if(h.startsWith('session/')){void show(h.slice(8)).catch(e=>setError(readableError(e)))}else if(tabs.some(t=>t[0]===h)){detailId.current=null;setDetail(null);setPrep(null);setTab(h as Tab)}};window.addEventListener('hashchange',fn);return()=>window.removeEventListener('hashchange',fn)},[user?.id,show]);
  useEffect(()=>{if(!user)return;const id=setInterval(async()=>{
    if(refreshing.current||live.current&&!live.current.closed||document.hidden)return;refreshing.current=true;
    try{if(detailId.current)await show(detailId.current);if(tab==='history'||tab==='me'||detailId.current)await reload();
      const st=new BrowserDrafts(scope.current);for(const d of await st.list())if(d.phase!=='capturing'&&d.putDone)await restore(d,true)
    }catch(e){if(e instanceof ApiError&&e.status===401){scope.current='';me.current=null;setUser(null);setDetail(null);setDrafts([]);setHistory([])}}finally{refreshing.current=false}
  },4500);return()=>clearInterval(id)},[api,user?.id,tab,reload,restore,show]);
  useEffect(()=>{if(!user||tab!=='me')return;void api.get<{consents:Record<string,unknown>[]} >('/consents').then(r=>setConsents(r.consents||[])).catch(e=>setError(readableError(e)))},[api,tab,user?.id]);
  async function action(fn:()=>Promise<unknown>){if(working.current)return;working.current=true;setBusy(true);setError('');setMessage('');try{await fn()}catch(e){setError(readableError(e))}finally{working.current=false;setBusy(false)}}
  async function login(e:FormEvent<HTMLFormElement>){e.preventDefault();const data=new FormData(e.currentTarget);await action(async()=>{
    await api.post('/auth/'+(register?'register':'login'),{username:String(data.get('username')).trim(),password:String(data.get('password')),client:'web',deviceId:device()});await reload();navigate('practice')})}
  async function logout(){await api.post('/auth/logout',{});scope.current='';me.current=null;detailId.current=null;setUser(null);setHistory([]);setCredits(null);setCatalog([]);setDetail(null);setPrep(null);setFeedback(null);setConsents([]);setDrafts([]);setMessage('');setError('');location.hash=''}
  function prepare(mode:Mode,ids:string[],parent?:string){setDetail(null);detailId.current=null;setPrep({mode,ids,parent});setThinking('sequential');setTab('practice');setError('');setMessage('')}
  async function enter(){if(!prep||!scope.current)return;const st=new BrowserDrafts(scope.current);const rec=new BrowserRecorder(st);let server:Session|undefined;
    try{
      if(navigator.onLine===false)throw Error('当前没有网络。连上网络后，再开始练习。');
      try{await api.get('/me',abortAfter(4500))}catch(e){
        if(e instanceof ApiError)throw e;
        throw Error('还没连上会议服务。请检查网络后再开始练习。');
      }
      await rec.prepare();server=await api.post<Session>('/sessions',{requestId:uid(),mode:prep.mode,thinking,questionIds:prep.ids,parentAttemptId:prep.parent});
      const d=newDraft(server,scope.current,uid,rec.mime);await st.save(d);const ctrl=new CaptureSession(api,server,d,st,rec,uid,redraw);live.current=ctrl;ending.current=false;setRoom(ctrl);setPrep(null);setDetail(null);detailId.current=null;
    }catch(e){rec.dispose();if(server)await api.post('/sessions/'+server.id+'/finish',{requestId:uid(),reason:'cancel'}).catch(()=>{});throw e}
  }
  const finish=useCallback(async(reason:Reason)=>{
    const c=live.current;if(!c||ending.current)return;ending.current=true;setError('');
    try{await c.end(reason);await restore(c.draft);}
    catch(e){setError(readableError(e));setMessage('本机将保留已保存的录音。恢复连接后可以继续传送。')}
    finally{live.current=null;setRoom(null);setTab('history');ending.current=false;try{await show(c.session.id);await reload()}catch{setDrafts(await c.store.list().catch(()=>[]))}}
  },[reload,restore,show]);
  useEffect(()=>{if(!room)return;let fail=0,pending=false;
    async function probe(){if(!room||pending||room.closed)return;pending=true;try{await api.get('/me',abortAfter(3800));fail=0;await room.event('heartbeat',undefined,room.recorder.position()).catch(()=>{})}
      catch{fail++;if(fail>=2){await finish('interrupt')}}finally{pending=false}}
    const clockTick=setInterval(()=>{redraw();if(room.closed&&!ending.current){void finish(room.draft.reason)}else if(room.remaining()===0)void finish('timeout')},260);
    const network=setInterval(()=>void probe(),5000);const onOffline=()=>{void probe()};const pageHide=()=>{if(!room.closed){room.recorder.dispose();}};const visibility=()=>{if(!document.hidden&&room.remaining()===0)void finish('timeout')};
    window.addEventListener('offline',onOffline);window.addEventListener('pagehide',pageHide);document.addEventListener('visibilitychange',visibility);
    return()=>{clearInterval(clockTick);clearInterval(network);window.removeEventListener('offline',onOffline);window.removeEventListener('pagehide',pageHide);document.removeEventListener('visibilitychange',visibility)}
  },[api,room,finish]);
  const notice=<>{error&&<p className="notice error" role="alert">{error}</p>}{message&&<p className="notice" role="status">{message}</p>}</>;
  if(!loaded)return <main className="entry"><p>正在连接会议环境…</p></main>;
  if(!user)return <main className="signin"><div className="brand"><span aria-hidden>开</span>开口练</div><section className="login-card"><div className="entry-mark" aria-hidden>练</div><h1>{register?'创建练习账号':'登录开口练'}</h1><p>用同一个账号在手机和网页查看作答与点评。</p><form onSubmit={login}><label>账号名<input name="username" required autoComplete="username" minLength={3}/></label><label>密码<input name="password" type="password" required autoComplete={register?'new-password':'current-password'} minLength={register?8:1}/></label>{register&&<small>新账号的初始额度在「我的」中查看。</small>}<button disabled={busy} className="primary">{register?'创建账号并进入':'登录'}</button></form><button className="textbtn" onClick={()=>{setRegister(!register);setError('')}}>{register?'已有账号，去登录':'没有账号？创建练习账号'}</button>{notice}</section></main>;
  return <div className="shell"><header><a className="brand" href={room?'#':'#practice'}><span aria-hidden>开</span>开口练</a><nav aria-label="主导航">{tabs.map(([k,t])=><button aria-current={tab===k?'page':undefined} disabled={!!room} onClick={()=>navigate(k)} key={k}>{t}</button>)}</nav><div className="account"><span>{user.username}</span>{user.role!=='candidate'&&!room&&<a href={api.url('/staff')}>内部工作台 ↗</a>}</div></header>
  <main className="page">{notice}
  {room?<section className="panel exam"><div className="line"><span className="state">{room.answering?'正在录音作答':'思考时间'}</span><strong className="timer" aria-label="整场剩余时间">{clock(room.remaining())}</strong></div><small>{room.session.mode==='mock'?'三题模考':'单题练习'}　·　第 {room.current+1} / {room.session.items.length} 题</small>
    <h1>{room.session.items[room.current].snapshot.title}</h1><div className="question-body">{questionText(room.session.items[room.current].snapshot.body)}</div>
    {room.session.thinking==='concentrated'&&!room.recording&&<details><summary>查看本场全部题目</summary>{room.session.items.map(i=><div key={i.id}><h3>{i.ordinal}　{i.snapshot.title}</h3>{questionText(i.snapshot.body)}</div>)}</details>}
    <div className="micstate"><i className={room.answering?'live':''}/>{room.answering?'正在记录这道题的回答':room.recording?'正在思考下一题，这段声音不计入本题回答':'麦克风已就绪，开始回答后录音'}</div><div className="row">
    {!room.answering?<button className="primary" disabled={room.busy||room.closed} onClick={()=>void action(()=>room.respond())}>开始回答</button>:<button className="primary" disabled={room.busy||room.closed} onClick={()=>void action(async()=>{if(room.current===room.session.items.length-1)await finish('submit');else await room.next()})}> {room.current===room.session.items.length-1?'结束作答并交卷':'下一题'} </button>}
    {room.session.mode==='mock'&&<button disabled={room.closed} onClick={()=>{if(window.confirm('现在提前交卷？未答齐会保留现有录音，并释放预留额度。'))void finish('submit')}}>提前交卷</button>}
    <button className="textbtn" disabled={room.closed} onClick={()=>{if(window.confirm('结束本次练习并保留已录材料？'))void finish('interrupt')}}>中断练习</button></div></section>
  :prep?<section className="panel"><button className="back" onClick={()=>setPrep(null)}>← 返回题库</button><h1>{prep.mode==='mock'?'模考入场':'单题入场'}</h1>{prep.ids.map((id,i)=>{const q=catalog.find(x=>x.id===id);return q&&<article key={id} className="question-body"><small>第 {i+1} 题　·　{q.category}　·　{sourceText(q.source)}</small><h2>{q.title}</h2>{questionText(q.body)}</article>})}
    {prep.mode==='mock'&&<fieldset><legend>思考方式</legend>{(['sequential','concentrated'] as const).map((v,i)=><label key={v} className="radio"><input type="radio" checked={thinking===v} onChange={()=>setThinking(v)}/>{['逐题思考作答','集中思考后连续作答'][i]}</label>)}</fieldset>}<p className="rule">{rules?entryRule(rules,prep.mode):'读取本场规则中。'} 完整交付后才消费。确认断网或录音中断后，本场无法续录。</p><button className="primary" disabled={busy} onClick={()=>void action(enter)}>检查麦克风并开始</button></section>
  :detail?<><div className="pagehead"><button className="back" onClick={()=>navigate('history')}>← 练习记录</button><h1>{detail.mode==='mock'?'模考复盘':'作答复盘'}</h1><p>{shortDate(detail.startedAt)}　·　{stageLabel(detail.state)}</p></div>
    {drafts.some(d=>d.sessionId===detail.id)&&<button disabled={busy} onClick={()=>void action(()=>restore(drafts.find(d=>d.sessionId===detail.id)!))}>恢复已保存的录音</button>}
    {detail.events?.length?<details className="panel"><summary>查看处理过程</summary>{detail.events.map((e,i)=><p key={i}>{stageLabel(e.stage||e.type||(e as {kind?:string}).kind)}　{e.status||e.state?stageLabel(e.status||e.state):''}　{e.error}</p>)}</details>:null}
    {['final_failed','retryable_failed','receive_failed'].includes(detail.state)&&<button onClick={()=>void action(async()=>{await api.post('/sessions/'+detail.id+'/retry',{requestId:uid()});await show(detail.id)})}>重试后台处理</button>}
    <ReportView key={detail.id} session={detail} api={api} onAgain={i=>prepare('single',[i.questionId],i.attemptId)} onFeedback={(attemptId,reportId,findingId)=>setFeedback({attemptId,reportId,findingId})}/></>
  :tab==='practice'?<><div className="hero"><div><small>个人练习</small><h1>面试题架</h1><p>选一道题开口练，或按真实节奏做一场三题模考。</p></div><button disabled={catalog.length<3||busy} className="primary" onClick={()=>prepare('mock',chooseMock(catalog))}>开始三题模考　↗</button></div>
    <div className="line sectionhead"><h2>单题练习</h2><input type="search" placeholder="搜索题目" aria-label="搜索题目" value={query} onChange={e=>setQuery(e.target.value)}/></div><div className="filters">{['全部',...new Set(catalog.map(q=>q.category))].map(c=><button aria-pressed={category===c} key={c} onClick={()=>setCategory(c)}>{c}</button>)}</div>
    <div className="shelf">{catalog.filter(q=>(category==='全部'||q.category===category)&&(q.title+q.body).includes(query)).map(q=><button className="book" key={q.id} onClick={()=>prepare('single',[q.id])}><span className="booktype">{q.category}</span><h3>{q.title}</h3><span>{sourceText(q.source)} · {q.status==='published'?'已发布':'会议试练'} · 已练 {q.attempts||0} 次</span></button>)}</div>
    {!catalog.some(q=>(category==='全部'||q.category===category)&&(q.title+q.body).includes(query))&&<p className="empty">当前没有符合条件的题目，可以换个关键词。</p>}</>
  :tab==='course'?<><div className="pagehead"><small>课程</small><h1>题型导读</h1><p>读完思路，再找同类型题开口作答。</p></div><div className="filters">{(Object.keys(lessons) as (keyof typeof lessons)[]).map(k=><button key={k} aria-pressed={course===k} onClick={()=>setCourse(k)}>{courseNames[k]}</button>)}</div><div className="lesson-grid">{lessons[course].map((l,i)=><article className="panel" key={l.title}><span className="folio">0{i+1}</span><h2>{l.title}</h2><p>{l.text}</p></article>)}</div><button onClick={()=>{setCategory(catalog.some(q=>q.category===courseNames[course])?courseNames[course]:'全部');navigate('practice')}}>练一题</button></>
  :tab==='history'?<><div className="pagehead"><small>练习记录</small><h1>我的作答</h1><p>从同一账号的任何一端打开已提交的作答。</p></div>
    <LegacyHistory api={api}/>{drafts.length>0&&<section className="panel"><h2>此设备待受理的录音</h2>{drafts.map(d=><button key={d.sessionId} disabled={busy} onClick={()=>void action(()=>restore(d))}>{d.phase==='interrupted'?'恢复中断材料':'核对并续传已录材料'}</button>)}</section>}
    <section className="panel">{history.length===0?<p className="empty">还没有练习记录。<button className="textbtn" onClick={()=>navigate('practice')}>去题架选题</button></p>:history.map(s=><button className="historyline" key={s.id} onClick={()=>void action(()=>show(s.id))}><div><small>{shortDate(s.startedAt)}　{ s.mode==='mock'?'三题模考':'单题'}</small><h3>{s.mode==='mock'?'三题模考':s.items?.[0]?.snapshot.title||'单题练习'}</h3></div><span>{stageLabel(s.state)}　›</span></button>)}</section></>
  :<><div className="pagehead"><small>我的</small><h1>{user.username}</h1></div><section className="panel"><h2>账号设置</h2><AccountSettings account={user} save={(path,fields)=>api.post<{username?:string}>('/'+path,fields)} onUsername={username=>setUser(u=>u?{...u,username}:u)}/></section><section className="panel"><h2>练习额度</h2><div className="balances">{[['可用',credits?.available],['预留',credits?.reserved],['已消费',credits?.consumed]].map(([label,v])=><div key={String(label)}><b>{v??'—'}</b><span>{label}</span></div>)}</div><p>处理中暂占额度，最终未交付会释放。</p><details><summary>额度流水</summary>{credits?.entries?.map((e,i)=><p key={e.id||i}>{e.reason||e.kind}　{e.amount}　{e.createdAt||e.created_at?shortDate((e.createdAt||e.created_at)!):''}</p>)}</details><button className="textbtn" onClick={()=>void action(async()=>{const r=await api.post<{message?:string}>('/purchase',{});setMessage(r.message||'当前未开放真实购买。')})}>查看购买状态</button></section>
    <section className="panel"><h2>数据用途与处理</h2><p>练习报告仅本人可见。教研和公开展示分别授权，可以撤回。</p>{['research','public_case'].map(k=>{const row=consents.find(x=>x.purpose===k);const allowed=!!(row&&!row.revoked_at&&!row.revokedAt&&row.status!=='revoked');return <div className="line pref" key={k}><span>{k==='research'?'额外教研研究':'公开案例展示'}　<small>{allowed?'已同意':'未授权'}</small></span><button onClick={()=>void action(async()=>{await api.post('/consents',allowed?{action:'revoke',id:row?.id}:{action:'grant',purpose:k,version:'meeting-v1',confirmed:true});const r=await api.get<{consents:Record<string,unknown>[]}>('/consents');setConsents(r.consents||[]);setMessage('用途选择已保存。')})}>{allowed?'撤回':'授权'}</button></div>})}<button onClick={()=>void action(async()=>{const kind=window.confirm('向团队提出处理本人录音、转写和报告的申请？');if(kind){await api.post('/data-requests',{kind:'delete',scope:'all_own_materials'});setMessage('申请已提交，等待团队处理。')}})}>申请处理我的数据</button></section>
    <BindLegacy api={api} done={()=>{}}/><section className="panel"><button onClick={()=>setFeedback({})}>提交意见</button>　<button onClick={()=>void action(logout)}>退出账号</button></section></>}
  {feedback&&<dialog open aria-labelledby="feedback-title"><form onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget);void action(async()=>{await api.post('/feedback',{...feedback,message:String(data.get('message'))});setFeedback(null);setMessage('反馈已保存，工作台可以查看。')})}}><h2 id="feedback-title">提交反馈</h2><label>你遇到了什么问题？<textarea name="message" required minLength={2} rows={4}/></label><div className="row"><button className="primary" disabled={busy}>提交</button><button type="button" onClick={()=>setFeedback(null)}>取消</button></div></form></dialog>}
  </main></div>
}
