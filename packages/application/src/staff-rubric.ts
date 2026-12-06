import {tx,enqueue} from '../../db/src';
import {callModel} from './model';
import {Actor,Body,Db,conflict,json,list,managers,one,role,teachers,uuid,val} from './staff-base';
import {editorialDetail} from './staff-editorial';
export async function propose(c:Db,u:Actor,id:string,b:Body){
  role(u,[...managers,...teachers]);await editorialDetail(c,u,id);
  const key=uuid(b.requestId);
  const p=await one(c,`INSERT INTO rubric_proposals(version_id,requested_by,request_id) VALUES($1,$2,$3) ON CONFLICT(requested_by,request_id)
    DO UPDATE SET request_id=excluded.request_id RETURNING id,version_id,state,(xmax=0) inserted`,[id,u.id,key]);
  if(p.version_id!==id)conflict('该请求编号已用于其他版本。');
  if(p.inserted)await enqueue(c,'research',{runId:p.id,rubricProposal:true});
  return {id:p.id,state:p.state};
}
export async function prepareRubric(payload:{runId:string}){
 const p=await tx(async c=>{
  const p=await one(c,'SELECT p.*,v.title,v.category,v.body,v.rubric,v.source FROM rubric_proposals p JOIN question_versions v ON v.id=p.version_id WHERE p.id=$1',[uuid(payload.runId)]);
  if(p.state!=='ready')await c.query("UPDATE rubric_proposals SET state='running',error=NULL WHERE id=$1",[p.id]);return p;
 });
 if(p.state==='ready')return async()=>{};
 const fields=['focus','evidence','alternatives','limits','examples','rewrite'];
 const result=await callModel({purpose:'rubric_draft',runId:p.id,promptVersion:'rubric-proposal.1',instruction:'为结构化面试创建逐题教研细则。依据题干和现有稿，界定考察重点、能在考生原话验证的判断、不同合理做法、边界、示例与必需项的区别、口语改写须保留的事实。不要编分数、机械权重、唯一模板或题源。返回一个 JSON 对象，focus、evidence、alternatives、limits、examples、rewrite 六个字段均为清楚的中文段落。',input:{title:p.title,category:p.category,body:p.body,existingRubric:p.rubric},validate:x=>Object.fromEntries(fields.map(key=>[key,val(x?.[key],key,9000)]))});
 return async(c:Db)=>{await c.query("UPDATE rubric_proposals SET result=$2,model=$3,call_id=$4,state='ready',error=NULL WHERE id=$1 AND state<>'ready'",[p.id,json(result.value),result.model,result.callId]);};
}
export async function listProposals(c:Db,u:Actor,id:string){await editorialDetail(c,u,id);return list(c,'SELECT id,state,result,model,error,created_at FROM rubric_proposals WHERE version_id=$1 ORDER BY created_at DESC',[id]);}
