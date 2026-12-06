'use client';
import {useRef,useState} from 'react';
import {LearnerAPI,clock,textSlices,stageLabel,type Item,type Session,type Finding,type Evidence,type Report} from '../../../packages/contracts/src/client';
type Props={session:Session;onAgain:(item:Item)=>void;onFeedback:(attempt:string,report:string,finding:string)=>void;api:LearnerAPI};
export function Differences({report,text}:{report:Report;text:string}){
  const rewrite=report.rewrite;let cursor=0;
  const full=Array.from(text),newText=Array.from(rewrite.text);
  return <div className="prose"><p>{rewrite.changes.map((ch,i)=>{const before=full.slice(cursor,ch.originalRange[0]).join('');cursor=ch.originalRange[1];const removed=full.slice(...ch.originalRange).join(''),added=newText.slice(...ch.revisedRange).join('');return <span key={i}>{before}{removed&&<del>{removed}</del>}{added&&<ins>{added}</ins>}</span>})}{full.slice(cursor).join('')}</p>
    {rewrite.patches.length>0?<ol>{rewrite.patches.map(p=><li key={p.id}><b>{p.sourceQuote?'“'+p.sourceQuote+'”':'新增表述'}</b>　{p.reason}</li>)}</ol>:<small>这次没有需要修改的地方。</small>}</div>
}
export default function ReportView({session,onAgain,onFeedback,api}:Props){
  const [selected,setSelected]=useState(0),[tab,setTab]=useState(0),[view,setView]=useState<'plan'|'text'|'diff'>('plan'),[quote,setQuote]=useState<Evidence|null>(null);
  const item=session.items[selected],report=item?.report,transcript=item?.transcript;
  const [comparison,setComparison]=useState<{previous?:{text:string};current?:{text:string};sameRubric:boolean}|null>(null);const [compareError,setCompareError]=useState('');
  const audio=useRef<HTMLAudioElement>(null);const [playingError,setPlayingError]=useState('');const segmentEnd=useRef<number|null>(null);
  function select(i:number){audio.current?.pause();segmentEnd.current=null;setSelected(i);setQuote(null);setTab(0);setView('plan')}
  function link(e:Evidence){setQuote(e);setPlayingError('');if(audio.current&&e.startMs!=null){audio.current.currentTime=e.startMs/1000;segmentEnd.current=e.endMs??null;void audio.current.play().catch(()=>setPlayingError('此浏览器暂时无法播放，请使用下方原声播放器。'))}}
  const showFinding=(f:Finding)=><article key={f.id} className="finding"><h3>{f.title}</h3><p>{f.detail}</p>{f.why&&<p className="note">{f.why}</p>}{f.absenceBasis&&<small>{f.absenceBasis}</small>}<div className="evidence">{f.evidence?.map((e,i)=><button key={i} onClick={()=>link(e)}>{e.startMs!=null?'▷ '+clock(e.startMs)+'　':''}{e.quote}</button>)}</div>{item.attemptId&&report&&<button className="textbtn" onClick={()=>onFeedback(item.attemptId!,report.id,f.id)}>反馈这条点评</button>}</article>;
  if(!item)return <p>这场练习尚未生成作答。</p>;

  return <div className="stack">
    {session.summary&&<section className="panel"><h2>整场模考总结</h2><p>{session.summary.overview}</p>{session.summary.findings?.map((f,i)=><div className="finding" key={i}><b>{f.title}</b><p>{f.detail}</p>{f.evidence?.map((e,n)=><button className="chip" key={n} onClick={()=>{const k=session.items.findIndex(x=>x.attemptId===e.attemptId);if(k>=0)select(k)}}>{e.quote}</button>)}</div>)}{session.summary.times?.map(t=><small className="timechip" key={t.itemId}>第 {session.items.find(x=>x.id===t.itemId)?.ordinal} 题　作答 {clock(t.answerMs)}{t.thinkingMs!=null?' · 思考 '+clock(t.thinkingMs):''}</small>)}{session.summary.advice?.map((a,i)=><p key={i}>{a}</p>)}</section>}
    {session.items.length>1&&<div className="tabs" aria-label="逐题报告">{session.items.map((it,i)=><button key={it.id} aria-pressed={selected===i} onClick={()=>select(i)}>第 {it.ordinal} 题</button>)}</div>}
    <section className="panel"><div className="line"><h2>{item.snapshot.title}</h2><span className="state">{stageLabel(item.status||session.state)}</span></div>
    {report?.schemaVersion==='coaching.v2'?<><p>{report.overall}</p><div className="tabs">{['答得好的地方','欠缺之处','下次怎么答'].map((t,i)=><button key={t} aria-pressed={tab===i} onClick={()=>{setTab(i);setQuote(null);setView('plan')}}>{t}</button>)}</div>
      {tab<2?(tab===0?report.strengths:report.gaps)?.map(showFinding):<><div className="switch">{(['plan','text','diff'] as const).map((v,i)=><button key={v} aria-pressed={view===v} onClick={()=>setView(v)}>{['调整动作','完整修改稿','修改对照'][i]}</button>)}</div>
      {view==='plan'?report.actions.map(a=><article className="finding" key={a.id}><p>{a.text}</p>{a.findingIds?.length>0&&<small>依据　{[...report.strengths,...report.gaps].filter(f=>a.findingIds.includes(f.id)).map(f=>f.title).join('、')}</small>}</article>):view==='text'?<p className="prose">{report.rewrite.text}</p>:<Differences report={report} text={transcript?.text||''}/>}</>}
    </>:<p>这道题暂时没有可展示的完整点评。你可以回到记录查看处理状态。</p>}
    {item.attemptId&&<div className="finding"><h3>你的原声与转写</h3><audio key={item.attemptId} controls preload="none" ref={audio} src={api.url('/api/attempts/'+item.attemptId+'/audio')} onTimeUpdate={()=>{const a=audio.current;if(a&&segmentEnd.current!=null&&a.currentTime*1000>=segmentEnd.current){a.pause();segmentEnd.current=null}}}/>{playingError&&<p role="status">{playingError}</p>}
    {transcript?<p className="prose">{quote&&quote.transcriptVersionId===transcript.id?textSlices(transcript.text,quote.start,quote.end).map((t,i)=>i===1?<mark key={i}>{t}</mark>:<span key={i}>{t}</span>):transcript.text}</p>:<p>原声已登记，转写尚未就绪。</p>}</div>}
    {session.parentAttemptId&&item.attemptId&&<details onToggle={e=>{if(e.currentTarget.open&&!comparison)void api.get<NonNullable<typeof comparison>>('/attempts/'+item.attemptId+'/compare').then(setComparison).catch(e=>setCompareError(String(e.message)))}}><summary>与上一次真实作答对照</summary>{compareError&&<p role="alert">{compareError}</p>}{comparison&&<><p>上一次 · {comparison.previous?.text||'尚无转写'}</p><p>这一次 · {comparison.current?.text||'尚无转写'}</p><small>{comparison.sameRubric?'使用同一版细则':'细则版本不同或无法核验'}</small></>}</details>}
    <button className="primary" onClick={()=>onAgain(item)}>再答这一题</button></section></div>
}
