'use client';
import React,{useState,useEffect} from 'react';
import Link from 'next/link';
import {RecordPage,Empty,Form,Row,Select,Table,Tag,api,f,options,print,sel,useLoad} from './ui';
import {useRouter} from 'next/navigation';
import {editorialSectionPath,editorialSections,editorialVersionPath,staffArea,type StaffRoute} from './routes';
import {QuestionSubmissions,SubmissionPage} from './submissions';
export type Props={me:Row;meta:Row;tick:number;refresh:()=>void;route:StaffRoute};
const rubricKeys=[['focus','主要考察什么'],['evidence','用哪些原话支持判断'],['alternatives','可接受的不同思路'],['limits','常见问题和判断边界'],['examples','示例与必需项的区别'],['rewrite','应保留什么、不得虚构什么']];
function RubricText({text}:{text:string}){
 return <div className="ks-rubric-text">{text.split(/\n\s*\n/u).map((paragraph,index)=>
   <p key={index}>{paragraph.split(/(\*\*[^*\n]+\*\*)/u).map((piece,i)=>
     i%2===1?<strong key={i}>{piece.slice(2,-2)}</strong>:piece)}</p>
 )}</div>;
}
export function Editorial({me,meta,tick,refresh,route}:Props){
 const {id,kind,recordId,section='submissions',page=1}=route,router=useRouter(),[filter,search]=useState('');
 const listPath=staffArea('editorial');
 const detail=useLoad(id?'ops/versions/'+id:null,tick),r=detail.data,v=r?.version;
 const [poll,setPoll]=useState(0);
 const proposals=useLoad(id&&section==='rubric'?'ops/versions/'+id+'/proposals':null,tick+poll);
 const generating=proposals.data?.some((p:Row)=>['queued','running','retryable_failed'].includes(p.state));
 useEffect(()=>{if(!generating)return;const timer=setInterval(()=>setPoll(n=>n+1),6000);return()=>clearInterval(timer);},[generating]);
 const editor=['pm','ops'].includes(me.role),teacher=['teacher1','teacher2'].includes(me.role);
 const canReview=!!id&&section==='review'&&(editor||teacher);
 const [caseId,setCase]=useState('');
 const study=useLoad(canReview?'ops/study':null,tick),caseDetail=useLoad(canReview&&caseId?'ops/cases/'+caseId:null,tick);
 const query=filter.trim().toLowerCase();
 const visible=meta.questions.filter((x:Row)=>!query||`${x.title} ${x.question_id} ${x.category}`.toLowerCase().includes(query));
 const mutate=async(url:string,b:Row)=>{const result=await api(url,b); refresh();return result;};
 function draftForm(edit:boolean){
  const cur=edit?v:null,src=cur?.source||{},rb=cur?.rubric||{};
  return <Form key={edit?'edit-'+v?.id:'new'} title={edit?'修改这版细则或题目':'导入 ChatGPT 或人工草稿'} submit="保存为独立版本" help="保存草稿后，可以分派老师或用一份作答试评。" fields={[
   {...f('title','题目标题'),value:cur?.title},{...f('category','题型'),value:cur?.category},{...f('body','完整题干','textarea'),value:cur?.body},
   {...sel('origin','起草来源',[['chatgpt_manual','ChatGPT 手动导入'],['human','人工起草'],['deepseek','DeepSeek 已有草稿']]),value:'chatgpt_manual'},
   {...sel('type','题源类型',[['unknown','来源待核实'],['confirmed','已核实真题'],['recalled','回忆题'],['adapted','改编题'],['simulated','模拟题']]),value:['unknown','confirmed','recalled','adapted','simulated'].includes(src.type)?src.type:'unknown'},
   {...f('material','来源材料'),value:src.material||src.statement||''},{...f('claim','原始声明','text',false),value:src.claim||''},
   {...sel('verification','核实状态',[['unverified','待核实'],['verified','本账号已核实来源']]),value:'unverified'},
   ...rubricKeys.map(([k,l])=>({...f(k,l,'textarea'),value:typeof rb==='string'&&k==='focus'?rb:rb[k]||''}))
  ]} onSend={async b=>{const result=await mutate('ops/drafts',{title:b.title,body:b.body,category:b.category,origin:b.origin,source:{type:b.type,material:b.material,claim:b.claim,verification:b.verification},rubric:Object.fromEntries(rubricKeys.map(([k])=>[k,b[k]])),parentVersionId:cur?.id});router.push(editorialSectionPath(result.id,'rubric'));}}/>;
 }
 if(!id)return <>
   <div className="ks-actions ks-editorial-toolbar">
     <input aria-label="按题目查找" type="search" placeholder="按题号、题目或题型查找" value={filter} onChange={e=>search(e.target.value)}/>
     <Link href={staffArea('study')}>历史课堂记录</Link>
   </div>
   <Table rows={visible} cols={[['question_id','题号'],['title','题目'],['version','稿次'],['state','考生目录'],['judged','复核人数']]} href={row=>editorialVersionPath(row.version_id)}/>
   {editor&&draftForm(false)}
 </>;

 if(kind==='submission'&&recordId&&v)return <SubmissionPage questionId={v.question_id} questionTitle={v.title}
   versionId={id} submissionId={recordId} page={page} tick={tick}/>;

 return <RecordPage title={kind==='submission'?'考生作答详情':v?.title||'题目详情'} back={kind==='submission'?editorialSectionPath(id,'submissions',page):listPath}
   backLabel={kind==='submission'?'返回考生作答':'返回题目列表'} loading={!v} error={detail.error}>
   {v&&<>
     <div className="ks-question-overview">
       <div className="ks-question-meta"><Tag>V{v.version}</Tag><span>{v.category}</span><span>题号 {v.question_id}</span></div>
       <details className="ks-question-body"><summary>完整题干</summary>
         <div className="ks-question-text">{String(v.body).split(/\n+|(?=[（(]\d+[）)])/u).filter((line:string)=>line.trim()).map((line:string,i:number)=><p key={i}>{line.trim()}</p>)}</div>
       </details>
     </div>
     <nav aria-label="题目详情" className="ks-editorial-tabs">
       {editorialSections.map(([key,label])=><Link key={key} href={editorialSectionPath(id,key)}
         aria-current={section===key?'page':undefined} scroll={false}>{label}</Link>)}
     </nav>
     {section==='submissions'&&<QuestionSubmissions questionId={v.question_id} versionId={id} page={page} tick={tick}/>}
     {section==='rubric'&&<section className="ks-tab-content" aria-labelledby="rubric-title">
       <h2 id="rubric-title">现有评分细则</h2>
       <div className="ks-card">
         {typeof v.rubric==='string'?<RubricText text={v.rubric}/>:Array.isArray(v.rubric)?v.rubric.map((x:any,i:number)=><p key={i}><strong>{x.title||x.label}</strong> {x.text||x.detail||x.description||String(typeof x==='string'?x:'')}</p>):rubricKeys.map(([k,l])=><p key={k}><strong>{l}</strong>　{v.rubric?.[k]}</p>)}
         <p>题源　{v.source?.material||v.source?.statement||'待核实'}</p>
       </div>
       {(editor||teacher)&&<Form title="请 DeepSeek 拟一版新细则" fields={[]} submit="生成独立建议稿" help="生成后可查看建议并保存为新稿。" onSend={()=>mutate('ops/versions/'+id+'/proposals',{requestId:crypto.randomUUID()})}/>}
       {(proposals.data||[]).map((p:Row)=><details className="ks-card" key={p.id}>
         <summary>模型建议 · {print(p.state)}</summary>{p.error&&<p>{p.error}</p>}
         {p.result&&<>{rubricKeys.map(([k,label])=><p key={k}><strong>{label}</strong>　{p.result[k]}</p>)}
           {(editor||teacher)&&<Form title="将这份建议保存为下一版本" fields={[]} submit="保存建议为修订稿" onSend={async()=>{
             const next=await mutate('ops/drafts',{title:v.title,category:v.category,body:v.body,source:v.source?.material?v.source:{type:'unknown',material:v.source?.statement||'旧版试练题库',verification:'unverified'},origin:'deepseek',rubric:p.result,parentVersionId:v.id});
             router.push(editorialSectionPath(next.id,'rubric'));
           }}/>}
         </>}
       </details>)}
       {(editor||teacher)&&draftForm(true)}
     </section>}
     {section==='review'&&<section className="ks-tab-content" aria-labelledby="review-title">
       <h2 id="review-title">专家意见</h2>
       {r.judgments.length?<Table rows={r.judgments.map((x:Row)=>({...x,decision:x.decision?print(x.decision):x.submitted?'已提交，待双方完成':'待提交'}))} cols={[['name','指定老师'],['decision','判断'],['reason','依据']]}/>:<Empty>此稿尚未分派老师。</Empty>}
       {editor&&<Form title="请两位老师复核" fields={(['teacher1','teacher2'] as const).map((key,i)=>sel(key,'老师'+(i+1),options(meta.people.filter((p:Row)=>p.role===key),'id','username')))} onSend={b=>mutate('ops/versions/'+id+'/assign',b)}/>}
       {canReview&&<><Select label="选择要用来试评的考生记录" value={caseId} onChange={setCase} choices={options(study.data?.cases||[],'id','code')}/>
         {caseDetail.data&&<Form title="用这份稿件试评" fields={[sel('answerId','同题作答',options(caseDetail.data.answers.filter((a:Row)=>a.question_id===v.question_id),'id','title'))]} onSend={b=>mutate('ops/research-runs',{...b,versionId:id,kind:'trial'})}/>}
       </>}
       {teacher&&<Form title="提交我的复核意见" fields={[sel('runId','本稿已完成的试评',options((caseDetail.data?.runs||[]).filter((x:Row)=>x.version_id===id&&x.state==='ready'&&x.kind==='trial').map((x:Row)=>({...x,label:new Date(x.created_at).toLocaleString()})),'id','label')),sel('decision','判断',[['approve','通过'],['revise','需要调整']]),f('reason','对应原话、判断及理由','textarea')]} onSend={b=>mutate('ops/versions/'+id+'/judge',{...b,digest:v.digest})}/>}
     </section>}
     {section==='release'&&<section className="ks-tab-content" aria-labelledby="release-title">
       <h2 id="release-title">发布与历史</h2>
       {me.role==='pm'&&<Form title="发布或撤回当前版本" fields={[sel('action','操作',[['publish','发布经双人复核的本稿'],['withdraw','从新练习目录撤回']]),f('reason','发布或撤回原因')]} onSend={b=>mutate('ops/versions/'+id+'/release',b)}/>}
       <h3>版本记录</h3>
       <Table rows={r.history} cols={[['version','稿次'],['digest','内容指纹']]} href={x=>editorialSectionPath(x.id,'rubric')}/>
       <h3>发布记录</h3>
       <Table rows={r.releases} cols={[['action','操作'],['reason','原因'],['simulated','来源'],['created_at','时间']]}/>
     </section>}
   </>}
 </RecordPage>;
}
