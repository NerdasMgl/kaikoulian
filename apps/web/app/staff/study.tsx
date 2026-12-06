'use client';
import React,{useState,useEffect} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import type {Props} from './editorial';
import {studioPath,Alert,RecordPage,Empty,Form,Row,Select,Table,Tag,TextReport,api,enumOpts,f,options,print,sel,useLoad} from './ui';
const stageOptions=enumOpts(['initial','repeat','new_question','trial']);
function Archived({id}:{id:string}){
 const {data,error}=useLoad('ops/research-answers/'+id+'/archive');
 return <details className="ks-form"><summary>看以前的模拟点评</summary><Alert text={error}/>{data&&<><p>{data.provenance}</p>{data.versions.map((v:Row)=><details key={v.format}><summary>旧报告格式 {v.format} · {v.model}</summary>{v.findings.map((r:Row,i:number)=><section key={i}><h4>{r.title}</h4><p>{r.text}</p></section>)}</details>)}</>}</details>;
}
export function Study({me,meta,tick,refresh,route}:Props){
 const router=useRouter(),{id,kind,recordId}=route;
 const answer=kind==='answer'?recordId:undefined,run=kind==='report'?recordId:undefined;
 const listPath='/staff/study',casePath=listPath+'/'+id;
 const runPath=(runId:string)=>casePath+'/runs/'+runId;
 const [poll,setPoll]=useState(0);
 const [file,setFile]=useState<File|null>(null);
 const info=useLoad(id?null:'ops/study',tick),detail=useLoad(id?'ops/cases/'+id:null,tick+poll),report=useLoad(run?'ops/research-runs/'+run:null,tick+poll);
 const data=info.data,caseData=detail.data,rep=report.data,teacher=me.role.startsWith('teacher'),manager=['ops','pm'].includes(me.role);
 const pending=caseData?.runs?.some((j:Row)=>['queued','running','retryable_failed'].includes(j.state));
 useEffect(()=>{if(!pending)return;const timer=setInterval(()=>setPoll(n=>n+1),6000);return()=>clearInterval(timer);},[pending]);
 const send=async(path:string,b:Row)=>{const result=await api(path,b);refresh();return result;};

 const versions=options(meta.questions.map((q:Row)=>({...q,label:q.title+' · V'+q.version})),'version_id','label');
 if(!id){
 if(!data)return info.error?<Alert text={info.error}/>:<p role="status">正在读取课堂记录…</p>;
 const cases=data.cases.filter((c:Row)=>!c.simulated);
 return <><Link className="ks-back" href="/staff/editorial">← 返回题目列表</Link><p className="ks-note">{cases.length?'有权限查看的真实考生记录 '+cases.length+' 份。':'还没有真实课堂测试记录。'} 模拟考生记录 {data.cases.length-cases.length} 份。</p>
 <details><summary>查看参加人数和作答情况</summary><Table rows={data.participants} cols={[[ 'simulated','来源'],['setting','使用条件'],['participants','可识别参与者'],['initial','初答'],['repeat','重答'],['new_question','新题'],['missing_initial','缺初答的个案'],['missing_repeat','缺重答的个案'],['missing_new','缺新题的个案']]}/><p>这里只统计已获同意、且你有权限查看的考生。没有账号的考生用考生编号登记。</p></details>
 <Table rows={data.cases} cols={[['code','考生编号'],['label','班次'],['device','设备'],['answers','作答数'],['simulated','来源']]} href={row=>listPath+'/'+row.id}/>
 {manager&&<><Form title="新建课堂测试" fields={[f('label','班次名称'),f('date','日期','date'),f('build','测试版本'),f('questionScope','题目范围'),f('conditions','测试条件'),f('simulated','模拟演练','check',false)]} onSend={b=>send('ops/batches',b)}/>
 <Form title="登记考生同意" help="考生已经同意团队用其录音、文字或点评来改进教学时，在这里记下同意的凭据。" fields={[f('code','考生编号'),f('username','关联考生账号（如有）','text',false),f('version','考生看到的用途说明版本'),f('evidence','同意记录的编号或内部文件位置'),f('authorized','我已确认考生本人同意','check')]} onSend={b=>send('ops/research-consents',b)}/>
 <Form title="为考生建档" fields={[sel('batchId','班次',options(data.batches,'id','label')),f('code','考生编号'),f('username','关联账号（如有）','text',false),sel('consentId','考生同意记录',options(data.consents.map((r:Row)=>({...r,label:(r.subject_code||'账号授权')+' · '+r.version})),'id','label'),false),sel('setting','使用环境',[['independent','自主练习'],['class','老师组织'],['unknown','未记录']]),f('device','设备或未记录'),f('conditions','课堂、自主与额外提示'),f('simulated','使用模拟材料','check',false),f('heldOut','独立预留样本','check',false)]} onSend={async b=>{const x=await send('ops/cases',b);router.push(listPath+'/'+x.id);}}/>
 <Form title="记录考生撤回同意" fields={[sel('id','授权记录',options(data.consents.filter((r:Row)=>r.subject_code),'id','subject_code'))]} onSend={b=>send('ops/research-consents/revoke',b)}/></>}
 </>;
 }
 const selectedAnswer=answer&&caseData?.answers.find((a:Row)=>a.id===answer);
 const invalidChild=caseData&&((answer&&!selectedAnswer)||(run&&!caseData.runs.some((r:Row)=>r.id===run)));
 return <RecordPage title={run?'转写或点评详情':answer?(selectedAnswer?.title||'作答详情'):caseData?'考生记录 '+caseData.item.code:'考生记录'}
   back={run||answer?casePath:listPath} backLabel={run||answer?'返回考生记录':'返回历史课堂记录'}
   loading={!caseData||!!run&&!rep&&!invalidChild}
   error={detail.error||(invalidChild?'没有找到这条考生记录下的作答或点评。':report.error)}>
 {caseData&&!invalidChild&&(run?<>{rep&&
 <article className="ks-card"><h3>{print(rep.kind)} <Tag>{print(rep.state)}</Tag></h3><p>{rep.error}</p>{rep.kind==='trial'&&<TextReport report={rep.report}/>}
 {rep.kind==='blind'&&rep.state==='ready'&&<><div className="ks-dual">{['A','B'].map(side=><div key={side}><h3>{side} {rep.revealed&&rep.mapping[side]}</h3><TextReport report={rep.choices[side]}/></div>)}</div>{teacher&&!rep.own&&<Form title="提交我的对比意见" fields={[sel('choice','选择',[['A','A'],['B','B'],['tie','无明显差别']]),f('reason','理由','textarea'),sel('seen','判断前是否已看过相关 AI 反馈',[['no','未看过'],['yes','已看过']])]} onSend={b=>send('ops/research-runs/'+run+'/vote',{...b,sawAiBefore:b.seen==='yes'})}/>}</>}</article>
 }</>:answer?<section className="ks-card ks-detail-content">{caseData.answers.filter((a:Row)=>a.id===answer).map((a:Row)=><section key={a.id}><h3>原话</h3><p>{a.text||'尚无转写。'}</p>{['class_recording','archived_simulation','app'].includes(a.source)&&<audio controls src={studioPath('/api/ops/research-answers/'+a.id+'/audio')}/>} {a.archived&&<Archived id={a.id}/>}
 <Form title="校对录音文字" fields={[{...f('text','修订全文','textarea'),value:a.text||''},f('reason','修订理由')]} onSend={b=>send('ops/research-answers/'+answer+'/transcript',{...b,parentId:a.transcript_id})}/>
 <Form title="用这份作答测试 AI 点评" fields={[sel('versionId','同题版本',versions.filter(([v])=>meta.questions.some((q:Row)=>q.version_id===v&&q.question_id===a.question_id))),sel('kind','任务',[['trial','按细则试评'],['blind','对比有无细则的点评（先隐藏来源）']])]} onSend={async b=>{const r=await send('ops/research-runs',{...b,answerId:answer});router.push(runPath(r.id));}}/></section>)}</section>:<section key={id} className="ks-card ks-detail-content">
 <p><Tag>{caseData.item.simulated?'模拟':'实际'}</Tag> {caseData.item.conditions}</p>
 <h3>历次作答</h3><Table rows={caseData.answers} cols={[['stage','环节'],['title','题目'],['source','作答来源'],['transcript_source','转写来源']]} href={a=>casePath+'/answers/'+a.id}/>
 <h3>转写与点评记录</h3><Table rows={caseData.runs} cols={[['kind','任务'],['state','状态'],['error','失败原因']]} href={x=>runPath(x.id)}/>
 {manager&&<><Form title="添加一份作答" fields={[sel('versionId','题目版本',versions),sel('source','来源',[['app','关联该账号实际提交'],['synthetic','预写的模拟回答']]),sel('stage','环节',stageOptions),sel('parentId','前次样本',options(caseData.answers,'id','title'),false),f('attemptId','已提交作答编号（App）','text',false),f('text','预写原答（模拟）','textarea',false)]} onSend={b=>send('ops/cases/'+id+'/answers',b)}/>
 <details className="ks-form"><summary>上传已获同意的课堂录音</summary><input type="file" accept="audio/*" aria-label="选择课堂录音" onChange={e=>setFile(e.target.files?.[0]||null)}/>
 <Form title="填写录音信息" help="如果一段录音包含多人，请填上所有已同意的考生。上传后可以选出每个人的答题片段。" open fields={[{...f('caseIds','这段录音涉及的考生记录 ID（逗号分隔）'),value:id},f('recordedAt','实际录制时间','datetime-local'),f('origin','录音来源或授权记录')]} onSend={async b=>{if(!file)throw Error('请选择录音文件。');const body=new FormData();body.append('audio',file);for(const [k,v] of Object.entries(b))body.append(k,k==='recordedAt'?new Date(String(v)).toISOString():String(v));await api('ops/class-recordings',body);refresh();}}/></details>
 <Form title="截取一段回答并转成文字" fields={[sel('mediaId','已上传的录音',options(caseData.media,'id','origin')),sel('versionId','确切题目',versions),sel('stage','环节',stageOptions),sel('parentId','前次回答',options(caseData.answers,'id','title'),false),f('startMs','起始毫秒','number'),f('endMs','结束毫秒','number')]} onSend={async b=>{const r=await send('ops/cases/'+id+'/segments',b);router.push(runPath(r.id));}}/></>}
 <Form title={teacher?'写下我的点评':'记录考生得到的帮助或变化'} fields={[sel('kind','类型',teacher?[['teacher_judgment','老师判断']]:[['intervention','老师提供的帮助'],['learner_words','考生理解原话'],['comparison','实际前后变化'],['outcome','结果与待验证项']]),sel('answerId','样本',options(caseData.answers,'id','title'),teacher),...(teacher?[sel('target','判断对象',[['answer','考生原答'],['ai_report','AI 报告']]),sel('acceptable','可接受程度',[['acceptable','可接受'],['needs_revision','需修订'],['uncertain','无法判断']]),sel('substantiveChoice','是否需要实质修订',[['no','无需'],['yes','需要']]),sel('seen','此前是否已看到 AI',[['no','尚未看 AI'],['yes','已先看 AI']])]:[]),f('details','实际观察与判断','textarea'),f('evidence','依据或原话','textarea'),f('reportOrigin','考生所见反馈版本（如有）','text',false),f('condition','实际帮助或教学条件','text',false),f('conclusionScope','这项结论适用于哪些材料','text',false)]} onSend={b=>send('ops/cases/'+id+'/observations',{...b,sawAi:teacher?b.seen==='yes':undefined,substantive:teacher?b.substantiveChoice==='yes':undefined})}/>
 <Table rows={caseData.observations} cols={[['kind','观察类型'],['details','实际记录'],['evidence','依据'],['acceptable','可接受程度'],['username','记录人']]}/>

 </section>)}</RecordPage>;
}
