'use strict';
const fs = require('node:fs'), path = require('node:path');
const read = file => JSON.parse(fs.readFileSync(path.join(__dirname,'..','data',file+'.json'),'utf8'));
function check(x,msg){if(!x) throw new Error(msg)}
function validRubric(r,id) {
 check(r && typeof r==='object' && r.id===id && Array.isArray(r.rules) && r.rules.length===7,'请完整填写 7 项评分依据');
 const required=(obj,k)=>check(typeof obj?.[k]==='string'&&obj[k].trim().length>0 && obj[k].length<=2000,'请完整填写细则，单项不超过 2000 字');
 for (const k of ['focus','boundary','scoring','decision']) required(r,k);
 for(const rule of r.rules){
  for (const k of ['title','brief','met','half','zero','allow','example']) required(rule,k);
  check(Number.isInteger(rule.weight)&&rule.weight>0&&rule.weight%2===0,'每项请用正偶数，方便按半分计算');
 }
 check(r.rules.reduce((s,r)=>s+r.weight,0)===100,'总分须为 100 分');
 check(new Set(r.rules.map(x=>x.title.trim())).size===7,'请区分各项标题');
 return r;
}
function loadBank() {
 const rows=read('bank'), rules=Object.assign({},...['ZH','ZZ','RG','YJ'].map(read));
 check(rows.length===300&&new Set(rows.map(x=>x[0])).size===300&&Object.keys(rules).length===300,'题库数量或主键异常');
 const proto=read('prototype');
 check(JSON.stringify(rules['RG-028'])===JSON.stringify(proto),'请保留 RG-028 原文');
 return rows.map(([id,cat,title,body,, ,source,refTitle,,sourceUrl])=>{
 const [topic,challenge]=title.split('｜');
 check(body.length>120 && topic && challenge && /^(ZH|ZZ|YJ|RG)-\d{3}$/.test(id),'题干异常 '+id);
 return {id,cat,title,topic,challenge,body,source,refTitle,sourceUrl:/^https?:\/\//.test(sourceUrl)?sourceUrl:'',rubric:validRubric(rules[id],id)}
 });
}
module.exports={loadBank,validRubric};
