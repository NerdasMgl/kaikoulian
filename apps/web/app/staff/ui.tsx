'use client';
import Link from 'next/link';
import React,{useEffect,useId,useRef,useState} from 'react';
export type Row=Record<string,any>;
export type Choice=[string,string];
export type Field={key:string;title:string;type?:'textarea'|'date'|'datetime-local'|'number'|'check'|'select'|'text';options?:Choice[];required?:boolean;value?:any;wide?:boolean;placeholder?:string};
export const roleLabel:Row={candidate:'考生',teacher1:'老师1',teacher2:'老师2',ops:'运营',pm:'PM',cto:'CTO'};
export const labels:Row={single:'单题练习',mock:'三题模考',recording_ready:'录音就绪',answer_start:'开始作答',answer_end:'结束作答',cutoff:'结束录音',transcribing:'正在转写',assessing:'正在点评',rewriting:'正在改写',validating:'正在核对',completed:'已完成',draft:'草稿',product:'产品',technical:'技术',teaching:'教研',operations:'运营',privacy:'资料用途',normal:'一般',major:'重要',critical:'严重',classify:'分类',trial:'会议试练',published:'已发布',withdrawn:'已撤回',open:'待处理',claimed:'已认领',in_progress:'处理中',verified:'已验收',closed:'已关闭',new_question:'新题',initial:'初答',repeat:'重答',trial_run:'试评',asr:'转写',blind:'盲比',running:'处理中',queued:'排队中',ready:'已就绪',retryable_failed:'等待重试',failed:'处理失败',approve:'通过',revise:'需修订',feedback:'考生反馈',launch:'上线准备',issue:'问题',task:'任务',actual:'实际',estimate:'估算',test_grant:'测试赠送',welcome:'注册送次',consume:'已消费',requested:'待认领',done:'已处理',erasing_objects:'核验对象删除',legacy_review:'旧版存档待核对',shared_review:'共享原件待人工核对',practice_materials:'个人练习材料',research_copies:'研究副本',all_own_materials:'本人练习与研究材料',delete:'删除申请',inquiry:'范围查询',independent:'自主练习',unknown:'未记录',class:'老师组织',archived_simulation:'历史模拟',synthetic:'模拟脚本',class_recording:'课堂原音',asr_unconfirmed:'原始识别',staff:'人员校订',app:'考生端',legacy_simulation:'旧版模拟脚本',acceptable:'可接受',needs_revision:'需修订',uncertain:'无法判断',answer:'原答',ai_report:'AI 报告'};
export function print(x:any){return x==null?'—':labels[String(x)]||roleLabel[String(x)]||String(x);}
export const options=(rows:Row[],value:string,label:string):Choice[]=>rows.map(r=>[String(r[value]),String(r[label])]);
export const f=(key:string,title:string,type:Field['type']='text',required=true):Field=>({key,title,type,required});
export const sel=(key:string,title:string,items:Choice[],required=true):Field=>({key,title,type:'select',options:items,required});
export const enumOpts=(xs:string[]):Choice[]=>xs.map(x=>[x,print(x)]);
export const studioPath=(path:string)=>(process.env.NEXT_PUBLIC_MEETING_BASE_PATH||'')+path;
export class StaffApiError extends Error {
  constructor(message:string,public status:number){super(message);}
}
export async function api(url:string,data?:any){
  const isFile=typeof FormData!=='undefined'&&data instanceof FormData;
  const res=await fetch(studioPath('/api/'+url),{method:data===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',headers:data===undefined||isFile?undefined:{'Content-Type':'application/json'},body:data===undefined?undefined:isFile?data:JSON.stringify(data)});
  const value=await res.json().catch(()=>({}));if(!res.ok)throw new StaffApiError(value.message||(res.status===401?'请先登录。':'暂时无法读取这项记录。'),res.status);return value;
}
export function useLoad<T=any>(path:string|null,tick:number=0){
  const [result,set]=useState<{path:string|null;data:T}|null>(null),[error,err]=useState('');
  useEffect(()=>{let alive=true;err('');if(path)api(path).then(data=>{if(alive)set({path,data});}).catch(e=>{if(alive){set(null);err(e.message);}});return()=>{alive=false;};},[path,tick]);
  return {data:result&&result.path===path?result.data:null,error};
}
export function Alert({text}:{text?:string}){return text?<p role="alert" className="ks-alert">{text}</p>:null;}
export function Empty({children}:{children:React.ReactNode}){return <p className="ks-empty">{children}</p>;}
export function Tag({children}:{children:React.ReactNode}){return <span className="ks-tag">{children}</span>;}
export function DetailPanel({title,viewKey,onClose,loading,error,children}:{
  title:string;viewKey:string;onClose:()=>void;loading?:boolean;error?:string;children:React.ReactNode;
}){
  const label=useId(),dialog=useRef<HTMLDialogElement>(null),body=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const element=dialog.current;
    element?.showModal();
    return ()=>element?.close();
  },[]);
  useEffect(()=>{if(body.current)body.current.scrollTop=0;},[viewKey]);
  const close=()=>{dialog.current?.close();onClose();};
  return <dialog ref={dialog} className="ks-detail" aria-labelledby={label}
    onCancel={e=>{e.preventDefault();close();}}>
    <div className="ks-detail-head">
      <h2 id={label}>{title}</h2>
      <button type="button" className="ks-secondary" autoFocus onClick={close}>关闭详情</button>
    </div>
    <div ref={body} className="ks-detail-body">
      <Alert text={error}/>
      {loading&&!error?<p role="status">正在读取详情…</p>:children}
    </div>
  </dialog>;
}
export function RecordPage({title,back,backLabel,loading,error,children}:{
  title:string;back:string;backLabel:string;loading?:boolean;error?:string;children?:React.ReactNode;
}){
  return <article className="ks-record-page">
    <nav aria-label="返回"><Link href={back} className="ks-back">← {backLabel}</Link></nav>
    <h1>{title}</h1>
    <Alert text={error}/>
    {loading&&!error?<p role="status">正在读取详情…</p>:children}
  </article>;
}

export function Form({title,fields,submit='保存',onSend,open=false,help}:{title:string;fields:Field[];submit?:string;onSend:(data:Row)=>Promise<unknown>;open?:boolean;help?:string}){
  const [s,set]=useState(''),[busy,setBusy]=useState(false);
  return <details className="ks-form" open={open||undefined}><summary>{title}</summary>{help&&<p>{help}</p>}<form onSubmit={async e=>{e.preventDefault();if(busy)return;const elm=e.currentTarget,d=new FormData(elm),data:Row={};fields.forEach(x=>{if(x.type==='check')data[x.key]=d.has(x.key);else{const v=d.get(x.key);if(v!==''&&v!==null)data[x.key]=x.type==='number'?Number(v):v;}});setBusy(true);set('');try{await onSend(data);set('已保存。');}catch(ex){set((ex as Error).message||'未成功保存。');}finally{setBusy(false);}}}>
    <div className="ks-fields">{fields.map(x=>{const props={name:x.key,required:!!x.required,defaultValue:x.value??'',placeholder:x.placeholder};return <label key={x.key} className={x.wide||x.type==='textarea'?'wide':''}><span>{x.title}</span>
      {x.type==='select'?<select {...props}><option value="">请选择</option>{x.options?.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select>:x.type==='textarea'?<textarea {...props} rows={3}/>:x.type==='check'?<input type="checkbox" name={x.key} required={!!x.required} defaultChecked={!!x.value}/>:<input {...props} type={x.type||'text'} step={x.type==='number'?'any':undefined}/>}</label>;})}</div>
    <div className="ks-actions"><button type="submit" disabled={busy}>{busy?'正在保存…':submit}</button><span role="status">{s}</span></div></form></details>;
}
export function Table({rows=[],cols,onPick,href,selected}:{rows:Row[];cols:[string,string][];onPick?:(r:Row)=>void;href?:(r:Row)=>string;selected?:string}){if(!rows.length)return <Empty>暂无相关记录。</Empty>;
  return <div className="ks-table"><table><thead><tr>{cols.map(([k,l])=><th key={k}>{l}</th>)}{(onPick||href)&&<th scope="col"><span className="ks-sr-only">操作</span></th>}</tr></thead><tbody>{rows.map((r,i)=><tr key={r.id||r.question_id||i} data-selected={selected&&(r.id===selected||r.version_id===selected)}>{cols.map(([k])=><td key={k} data-account={['username','owner_name','verifier_name','name'].includes(k)?true:undefined}>{k==='simulated'||k==='simulation'?(r[k]?'模拟':'实际记录'):print(r[k])}</td>)}{href?<td><Link href={href(r)} className="ks-link">查看</Link></td>:onPick&&<td><button type="button" className="ks-link" onClick={()=>onPick(r)}>查看</button></td>}</tr>)}</tbody></table></div>;}
export function Select({value,onChange,choices,label}:{value:string;onChange:(v:string)=>void;choices:Choice[];label:string}){return <label className="ks-inline"><span>{label}</span><select value={value} onChange={e=>onChange(e.target.value)}><option value="">请选择</option>{choices.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>;}
export function TextReport({report}:{report:Row|null}){
  if(!report)return <Empty>暂无已完成的报告。</Empty>;
  const findings=[...(report.strengths||[]),...(report.gaps||[])];
  const groups=[['findings','历史点评'],['strengths','答得好的地方'],['gaps','欠缺之处'],['actions','下次怎么答']];
  return <article className="ks-report">
    {report.overall&&<p>{report.overall}</p>}
    {report.reason&&<p>{report.reason}</p>}
    {report.nextStep&&<p>{report.nextStep}</p>}
    {groups.map(([key,title])=>Array.isArray(report[key])&&report[key].length>0&&<section key={key}>
      <h3>{title}</h3>
      {report[key].map((entry:Row|string,i:number)=>typeof entry==='string'?<p key={i}>{entry}</p>:<div className="ks-report-entry" key={entry.id||i}>
        {(entry.title||entry.label)&&<strong>{entry.title||entry.label}</strong>}
        <p>{entry.detail||entry.text||entry.explanation||entry.advice}</p>
        {entry.why&&<p>{entry.why}</p>}
        {entry.absenceBasis&&<p>{entry.absenceBasis}</p>}
        {(entry.evidence||entry.refs||[]).map((evidence:Row,j:number)=><blockquote key={j}>{evidence.quote}</blockquote>)}
        {entry.findingIds?.length>0&&<small>依据：{findings.filter((finding:Row)=>entry.findingIds.includes(finding.id)).map((finding:Row)=>finding.title).join('、')}</small>}
      </div>)}
    </section>)}
    {report.rewrite?.text&&<section>
      <h3>完整修改稿</h3><p>{report.rewrite.text}</p>
      {!!report.rewrite.patches?.length&&<details>
        <summary>查看修改对照</summary>
        {report.rewrite.patches.map((patch:Row,i:number)=><div className="ks-report-entry" key={patch.id||i}>
          <del>{patch.quote||patch.sourceQuote}</del> <ins>{patch.replacementText}</ins><small>{patch.reason}</small>
        </div>)}
      </details>}
    </section>}
  </article>;
}
