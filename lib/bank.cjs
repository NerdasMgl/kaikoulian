'use strict';
const fs = require('node:fs'), path = require('node:path');
const read = file => JSON.parse(fs.readFileSync(path.join(__dirname,'..','data',file+'.json'),'utf8'));
function check(x,msg){if(!x) throw new Error(msg)}
function validRubric(r,id) {
 check(r && typeof r==='object' && r.id===id && Array.isArray(r.rules) && r.rules.length>=3 && r.rules.length<=8,'请填写 3 至 8 项评分依据');
 const required=(obj,k)=>check(typeof obj?.[k]==='string'&&obj[k].trim().length>0 && obj[k].length<=2000,'请完整填写细则，单项不超过 2000 字');
 for (const k of ['focus','boundary','scoring','decision']) required(r,k);
 if (r.redlines !== undefined) {
  check(Array.isArray(r.redlines) && r.redlines.length<=8,'红线项最多 8 条');
  for (const item of r.redlines) check(typeof item==='string' && item.trim().length>0 && item.length<=500,'每条红线须为 1 至 500 字');
 }
 for(const rule of r.rules){
  for (const k of ['title','brief','met','half','zero','allow','example']) required(rule,k);
  check(Number.isInteger(rule.weight)&&rule.weight>0,'每项分值须为正整数');
 }
 check(r.rules.reduce((s,x)=>s+x.weight,0)===100,'总分须为 100 分');
 check(new Set(r.rules.map(x=>x.title.trim())).size===r.rules.length,'请区分各项标题');
 return r;
}
function loadBank() {
 const rows=read('bank'), rules=Object.assign({},...['ZH','ZZ','RG','YJ'].map(read));
 check(Array.isArray(rows) && rows.length>0 && new Set(rows.map(x=>x[0])).size===rows.length && Object.keys(rules).length===rows.length,'题库数量或主键异常');
 return rows.map(([id,cat,title,body,isRealFlag,kindLabel,source,refTitle,subcat,sourceUrl])=>{
  const parts=String(title||'').split('｜');
  const topic=parts[0]||'', challenge=parts.slice(1).join('｜')||cat;
  check(typeof body==='string' && body.trim().length>=8 && topic && /^(ZH|ZZ|YJ|RG)-\d{3}$/.test(id),'题干异常 '+id);
  const isReal=isRealFlag===true || kindLabel==='真题';
  const kind=kindLabel || (isReal?'真题':'变式题');
  const examMeta=typeof refTitle==='string'?refTitle:'';
  return {
   id,cat,title,topic,challenge,body:body.trim(),
   isReal,kind,subcat:typeof subcat==='string'?subcat:'',examMeta,
   source:typeof source==='string'?source:'',
   refTitle:examMeta,
   sourceUrl:/^https?:\/\//.test(sourceUrl||'')?sourceUrl:'',
   rubric:validRubric(rules[id],id)
  };
 });
}
module.exports={loadBank,validRubric};
