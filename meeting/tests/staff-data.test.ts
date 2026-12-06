import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,tx} from '../../packages/db/src';
import {migrate} from '../../packages/db/src/migrate';
import {storage} from '../../packages/storage/src';
import {Actor,one} from '../../packages/application/src/staff-base';
import {changeUse,dataRequest,claimRequest,executeData,scopeCounts} from '../../packages/application/src/staff-data';
import {batch,createCase} from '../../packages/application/src/staff-research';
test('B24 本人研究副本删除会擦除独占对象、保留他人对象和题库，共享原件进入受限核对',async()=>{
 assert.equal(process.env.MEETING_ISOLATED_CHECK,'1');await migrate();
 const store=await storage(),mine=await store.put('test/'+randomUUID(),Buffer.from('my sample'),'application/octet-stream'),both=await store.put('test/'+randomUUID(),Buffer.from('shared material'),'application/octet-stream');
 const actors=await tx(async c=>{
  const team={} as Record<string,Actor>;for(const [name,role] of [['first','candidate'],['other','candidate'],['ops','ops'],['cto','cto']]){
   const u=await one(c,'INSERT INTO users(username,password_hash,role) VALUES($1,$2,$3) RETURNING id,role,simulated',[name,'no-login',role]);team[name]={...u,deviceId:randomUUID()} as Actor;
  }return team;
 });
 const {requestId,sharedId,otherCase}=await tx(async c=>{
  const b=await batch(c,actors.ops,{label:'权限回归',date:'2026-12-06',build:'test',questionScope:'测试题',conditions:'全新临时数据库'});
  const cases:Record<string,string>={};
  for(const name of ['first','other']){
   const consent=await changeUse(c,actors[name],{action:'grant',purpose:'research',version:'test',confirmed:true});
   const k=await createCase(c,actors.ops,{batchId:b.id,code:name,username:name,device:'测试',conditions:'临时验证',consentId:consent.id});cases[name]=k.id;
  }
  await c.query('INSERT INTO questions(id) VALUES($1)',['shared-question']);
  const raw=async(ref:any,tag:string)=>one(c,`INSERT INTO class_media(batch_id,object_ref,sha256,byte_length,content_type,recorded_at,origin,actor_id) VALUES($1,$2,$3,$4,'application/octet-stream',now(),'隔离测试',$5) RETURNING id`,[b.id,JSON.stringify(ref),tag,ref.byteLength,actors.ops.id]);
  const only=await raw(mine,'local-test-my'),shared=await raw(both,'local-test-shared');
  for(const [m,subject] of [[only.id,cases.first],[shared.id,cases.first],[shared.id,cases.other]])await c.query('INSERT INTO class_media_scopes VALUES($1,$2)',[m,subject]);
  const q=await dataRequest(c,actors.first,{kind:'delete',scope:'research_copies'});
  await claimRequest(c,actors.cto,q.id);assert.equal((await scopeCounts(c,actors.cto,q.id)).research?.cases,1);
  return {requestId:q.id,sharedId:shared.id,otherCase:cases.other};
 });
 await assert.rejects(executeData(actors.first,requestId,{confirmRequestId:requestId}));
 await assert.rejects(executeData(actors.cto,requestId,{confirmRequestId:randomUUID()}));
 const result=await executeData(actors.cto,requestId,{confirmRequestId:requestId});assert.equal(result.state,'shared_review');assert.equal(result.remainingObjects,0);assert.equal(result.result.sharedMediaAwaitingReview,1);
 assert.equal(await store.head(mine.key,mine.versionId),null);assert.ok(await store.head(both.key,both.versionId));
 await tx(async c=>{assert.ok((await one(c,'SELECT shared_review_at FROM class_media WHERE id=$1',[sharedId])).shared_review_at);
  assert.ok(await one(c,'SELECT id FROM research_cases WHERE id=$1',[otherCase]));assert.ok(await one(c,"SELECT id FROM questions WHERE id='shared-question'"));});
 assert.equal((await executeData(actors.cto,requestId,{confirmRequestId:requestId})).state,'shared_review');
});
after(()=>pool.end());
