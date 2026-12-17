'use strict';
const fs=require('node:fs'),path=require('node:path'),{loadBank}=require('../lib/bank.cjs');
const bank=loadBank(),read=f=>fs.readFileSync(path.join(__dirname,'../public',f),'utf8');
const template=fs.readFileSync(path.join(__dirname,'reader.html'),'utf8');
for(const teacher of [true,false]){
 const data=teacher?bank:bank.map(({id,cat,title,body,topic,challenge})=>({id,cat,title,body,topic,challenge}));
 const html=template.replace('--TITLE--',teacher?'300 题评分细则':'300 题离线练习').replace('/*BASE*/',()=>read('base.css')).replace('/*ICON*/',()=>read('icons.js')).replace('/*BANK*/',()=>JSON.stringify(data).replace(/</g,'\\u003c'));
 fs.writeFileSync(path.join(process.argv[2]||'.',teacher?'开口练_300题评分细则_V1.html':'开口练_300题离线练习.html'),html)
}
