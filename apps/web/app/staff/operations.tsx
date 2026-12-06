'use client';
import React,{useState} from 'react';
import {GrantCredits} from './GrantCredits';
import type {Props} from './editorial';
import {studioPath,Alert,DetailPanel,RecordPage,Empty,Form,Row,Table,Tag,api,enumOpts,f,options,print,roleLabel,sel,useLoad} from './ui';
const roles=['pm','cto','ops','teacher1','teacher2'];
export function Operations({me,meta,tick,refresh}:Props){
 const [id,set]=useState(''),[filter,search]=useState('');
 const info=useLoad('ops/work',tick),detail=useLoad(id?'ops/work/'+id:null,tick),decisions=useLoad('ops/decisions',tick);
 const management=['pm','ops','cto'].includes(me.role),people=options(meta.people,'id','username');
 const send=async(url:string,b:Row)=>{const value=await api(url,b);refresh();return value;}, item=detail.data?.item;
 const visible=(info.data||[]).filter((x:Row)=>!filter||(x.title+print(x.state)+print(x.owner_role)).includes(filter));
 return <><div className="ks-actions"><input aria-label="筛选事项" type="search" placeholder="按标题、角色或状态查找" value={filter} onChange={e=>search(e.target.value)}/>{management&&<a href={studioPath('/api/ops/export/tasks')}>导出事项</a>}</div><Alert text={info.error}/>
 <Table rows={visible} cols={[['title','事项'],['kind','类型'],['owner_role','负责岗位'],['owner_name','负责人'],['state','状态']]} onPick={x=>set(x.id)} selected={id}/>
 {management&&<Form title="新建问题、任务或上线准备项" fields={[f('title','事项'),sel('kind','类型',enumOpts(['task','issue','launch'])),{...f('chapter','所属章节','number'),value:9},sel('ownerRole','负责岗位',roles.map(k=>[k,roleLabel[k]])),sel('ownerId','实际负责人',people,false),sel('verifierId','验收人',people,false),f('collaborators','协作人','text',false),f('criteria','完成条件','textarea'),f('reproduction','问题复现','textarea',false),f('platform','端与版本','text',false),f('evidence','证据','text',false),f('impact','影响','text',false),f('blocker','阻塞','text',false),f('nextCheck','复查日期','date',false),sel('parentWorkId','关联的上游反馈或任务',options(info.data||[],'id','title'),false),sel('questionId','关联题目',options(meta.questions,'question_id','title'),false)]} onSend={async b=>{const r=await send('ops/work',b);set(r.id);}}/>}
 {id&&<DetailPanel title={item?.title||'事项详情'} viewKey={id} onClose={()=>set('')} loading={!item} error={detail.error}>
 {item&&<section key={id} className="ks-card ks-detail-content"><p><Tag>{print(item.state)}</Tag></p><p>完成条件　{item.criteria}</p>{['reproduction','platform','evidence','impact','blocker','verification','fix_version','historical_ref'].map((k,i)=>item[k]&&<p key={k}><strong>{['复现','版本与平台','证据','影响','阻塞','验收结果','解决版本','历史索引'][i]}</strong>　{item[k]}</p>)}
 {detail.data.feedback&&<blockquote><strong>考生原反馈</strong><p>{detail.data.feedback.message}</p>{detail.data.feedback.finding_id&&<small>报告条目 {detail.data.feedback.finding_id}</small>}</blockquote>}
 {detail.data.feedback?.report_id&&<><h3>老师对 AI 点评的修改</h3><Table rows={detail.data.corrections} cols={[[ 'original_text','AI 原判断'],['replacement','人工建议'],['reason','修改原因'],['username','修改人']]}/>{['teacher1','teacher2','pm'].includes(me.role)&&<Form title="记录修改建议" fields={[f('replacement','修订后的建议','textarea'),f('reason','修改原因','textarea')]} onSend={b=>send('ops/work/'+id+'/report-notes',{...b,priorId:detail.data.corrections?.at(-1)?.id})}/>}</>}
 <Table rows={detail.data.related} cols={[['title','关联事项'],['state','状态']]} onPick={w=>set(w.id)}/><Table rows={detail.data.notes} cols={[['username','记录人'],['action','操作'],['message','处理意见'],['created_at','时间']]}/>
 <Form title="跟进与验收" fields={[sel('action','操作',[['claim','本人认领'],...(management?[['assign','指派'] as [string,string],['classify','分类和标记影响'] as [string,string]]:[]),['progress','更新处理进度'],['comment','添加评论'],['verify','登记验收'],['close','关闭'],...(management?[['reopen','重新打开'] as [string,string]]:[])]),f('message','本次处理说明','textarea'),sel('category','问题类别',enumOpts(['product','technical','teaching','operations','privacy']),false),sel('severity','影响程度',enumOpts(['normal','major','critical']),false),sel('ownerId','指派给',people,false),sel('verifierId','验收人',people,false),f('fixVersion','解决版本','text',false),f('verification','实际复测结果','textarea',false),f('blocker','阻塞','text',false),f('nextCheck','下次复查','date',false)]} onSend={b=>send('ops/work/'+id+'/actions',b)}/></section>}</DetailPanel>}
 <h2>团队决策</h2><Table rows={decisions.data||[]} cols={[['issue','议题'],['conclusion','结论'],['basis','依据'],['impact','范围'],['revisit','重看条件'],['simulated','来源']]}/>
 {['pm','cto'].includes(me.role)&&<Form title="登记决策" fields={[f('issue','议题'),f('conclusion','采用方案','textarea'),f('basis','依据'),f('impact','影响范围'),f('version','适用版本'),f('revisit','何时重看'),sel('workId','关联事项',options(info.data||[],'id','title'),false)]} onSend={b=>send('ops/decisions',b)}/>}</>;
}
export function Money({me,tick,refresh}:Props){
 const books=useLoad('ops/finance',tick),work=useLoad('ops/work',tick),b=books.data;
 const send=async(kind:string,payload:Row)=>{const result=await api('ops/finance/'+kind,payload);refresh();return result;};
 return <>
 {['pm','ops'].includes(me.role)&&<GrantCredits accountId={me.id} tick={tick} refresh={refresh}/>}
 <Alert text={books.error}/>
 {b&&<>
 <details className="ks-form"><summary>额度流水</summary><Table rows={b.ledger} cols={[['username','账号'],['kind','来源'],['amount','次数'],['reason','原因'],['created_at','时间']]}/></details>
 <h2>支出记录</h2><a href={studioPath('/api/ops/export/expenses')}>导出支出</a>
 <Table rows={b.expenses} cols={[['occurred','日期'],['item','项目'],['amount','金额'],['currency','币种'],['basis','金额来源'],['simulated','来源'],['proof','凭据']]}/>
 <Form title="登记支出" fields={[f('date','发生日期','date'),f('item','项目'),f('amount','金额','number'),{...f('currency','币种'),value:'CNY'},sel('basis','金额来源',enumOpts(['actual','estimate'])),f('proof','账单或测算依据','text',false),f('environment','环境'),f('purpose','业务用途')]} onSend={p=>send('expense',p)}/>
 <h2>工时记录</h2><a href={studioPath('/api/ops/export/time')}>导出工时</a><Table rows={b.time} cols={[['occurred','日期'],['task','任务'],['role','岗位'],['hours','小时'],['activity','类型'],['simulated','来源']]}/>
 <Form title="登记本人的实际工时" fields={[f('date','日期','date'),sel('workId','对应任务',options(work.data||[],'id','title')),f('hours','实际小时','number'),sel('activity','类型',[['建设','建设'],['日常处理','日常处理']]),f('answerId','关联研究样本编号（如有）','text',false)]} onSend={p=>send('time',p)}/>
 <h2>商品草稿</h2><Table rows={b.products} cols={[['title','名称'],['intended_use','用途'],['price_note','价格讨论'],['status','状态']]}/>
 {['ops','pm'].includes(me.role)&&<Form title="记录商品草稿" fields={[f('title','名称'),f('intendedUse','使用场景'),f('priceNote','价格讨论（可留空）','text',false)]} onSend={p=>send('product',p)}/>}</>}</>;
}
export function Runtime(props:Props){
 const {route,tick,refresh,me}=props;
 const {id,kind}=route;
 const r=useLoad(id?null:'ops/runtime',tick),requests=useLoad(id?null:'ops/data-requests',tick);
 const detail=useLoad(id&&kind==='request'?'ops/data-requests/'+id+'/scope':null,tick);
 const session=useLoad(id&&kind==='session'?'ops/runtime/sessions/'+id:null,tick);
 const send=async(url:string,b:Row)=>{const result=await api(url,b);refresh();return result;};
 if(id&&kind==='request')return <RecordPage title="数据申请详情" back="/staff/run" backLabel="返回处理进度与故障" loading={!detail.data} error={detail.error}>
 {detail.data&& <section className="ks-card"><h3>申请范围</h3><p>申请编号 {id}</p>{detail.data&&<><p>{print(detail.data.scope)}</p><p>个人原音 {detail.data.practice?.media??'范围外'} 份，转写 {detail.data.practice?.transcripts??'范围外'} 份，报告 {detail.data.practice?.reports??'范围外'} 份，研究个案 {detail.data.research?.cases??'范围外'} 份。</p><p>已绑定的旧版作答 {detail.data.legacy?.records??'范围外'} 份。涉及旧版多份存档时，申请保留人工核对状态。</p><p>{detail.data.backups}</p></>}
 <Form title="认领申请" fields={[]} submit="由我认领" onSend={p=>send('ops/data-requests/'+id+'/claim',p)}/>
 <Form title="答复查询" fields={[f('response','核对结果','textarea')]} onSend={p=>send('ops/data-requests/'+id+'/answer',p)}/>
 {me.role==='cto'&&<Form title="执行本人删除申请" help="核对上方范围后输入本申请编号。共享原件与备份副本会单独记录处理状态。" fields={[f('confirmRequestId','确认申请编号')]} submit="执行并核对对象版本" onSend={p=>send('ops/data-requests/'+id+'/execute',p)}/>}</section>}</RecordPage>;
 if(id&&kind==='session'){
  const data=session.data, info=data?.session;
  return <RecordPage title="这次练习的处理记录" back="/staff/run" backLabel="返回场次与事件" loading={!data} error={session.error}>
  {info&&<>
   <p className="ks-note">{new Date(info.started_at).toLocaleString('zh-CN')} · {info.mode==='mock'?'三题模考':'单题练习'} · {print(info.state)} · 已受理 {info.attempts} 题</p>
   <section aria-label="处理事件"><h2>处理事件</h2><Table rows={data.events} cols={[['stage','阶段'],['status','状态'],...(me.role==='cto'?[['detail','记录'] as [string,string]]:[]),['created_at','时间']]}/></section>
   <section aria-label="录音事件"><h2>录音事件</h2><Table rows={data.recording.map((row:Row)=>({...row,seconds:(row.position_ms/1000).toFixed(1)}))} cols={[['kind','操作'],['seconds','录音位置（秒）'],['at','时间']]}/></section>
   {me.role==='cto'&&<Form title="重新处理失败场次" help={'核对场次 '+id+'。重试按原业务规则检查材料和额度。'} fields={[f('confirmSessionId','确认场次编号'),f('reason','重试理由')]} onSend={p=>send('ops/sessions/'+id+'/retry',p)}/>}
  </>}
  </RecordPage>;
 }
 const overview=r.data;
 if(!overview)return r.error?<Alert text={r.error}/>:<p role="status">正在读取场次与事件…</p>;
 return <>
 <h2>场次与事件</h2><Table rows={overview.sessions} cols={[['started_at','开始'],['mode','模式'],['state','状态'],['attempts','已受理作答'],['generation','处理轮次']]} href={item=>'/staff/run/sessions/'+item.id}/>
 <h2>处理任务</h2><Table rows={overview.stages} cols={[['stage','阶段'],['status','状态'],['platform','端'],['audio_range','音频长度'],['count','数量'],['elapsed_seconds','平均已知阶段秒数']]}/>
 <details><summary>环境、受理量与队列</summary><p>当前环境 {overview.environment}</p><Table rows={overview.accepted} cols={[[ 'status','材料状态'],['n','数量']]}/><Table rows={overview.queue} cols={[[ 'state','队列状态'],['n','数量']]}/></details>
 <details><summary>使用、复核与恢复记录</summary><Table rows={overview.channel} cols={[[ 'simulated','账号来源'],['source','作答来源'],['initial','初答'],['repeat','重答']]}/><Table rows={overview.quality} cols={[[ 'simulated','判断来源'],['decision','复核结论'],['reviewed_answers','对应作答数']]}/><Table rows={overview.recovery} cols={[[ 'created_at','恢复点'],['schema_version','结构版本'],['object_count','备份文件数']]}/></details>
 <details><summary>历史录音缺文字记录</summary><Table rows={overview.faults} cols={[[ 'label','旧记录'],['recorded_day','日期'],['duration_seconds','原音秒数'],['transcript_stage','旧阶段'],['description','现有证据']]}/></details>
 <h2>模型调用</h2><a href={studioPath('/api/ops/export/calls')}>导出调用记录</a><Table rows={overview.calls.map((x:Row)=>({...x,tokens:x.usage?.total_tokens??'未返回',elapsed:x.ended_at?((Date.parse(x.ended_at)-Date.parse(x.started_at))/1000).toFixed(2):'未结束'}))} cols={[['purpose','用途'],['actual_model','实际模型'],['status','状态'],['tokens','实际 token'],['elapsed','秒'],['started_at','开始']]}/>
 <h2>考生的数据申请</h2><Table rows={requests.data||[]} cols={[['username','申请人'],['kind','类型'],['scope','范围'],['state','状态']]} href={x=>'/staff/run/requests/'+x.id}/>
 <Alert text={requests.error}/>
 </>;
}
