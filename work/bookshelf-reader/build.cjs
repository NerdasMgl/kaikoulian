const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root=path.resolve(__dirname,'../..');
const output=path.join(root,'outputs');
const read = name => fs.readFileSync(path.join(__dirname,name),'utf8');
const context=vm.createContext({window:{}});
for(const name of ['catalog','question-assets','practice-bank-data','practice-bank'])vm.runInContext(fs.readFileSync(path.join(output,'slipcase',name+'.js'),'utf8'),context);
const catalog=context.window.ginkgoCatalog.map(({id,label,topics})=>({
  id,label,topics:topics.map(({id,label,questions})=>({
    id,label,questions:questions.map(({id,title,paragraphs,source,material})=>({
      id,title,paragraphs,source:source&&typeof source==='object'?{label:source.label,edition:source.edition,kind:source.kind,note:source.note}:source,material
    }))
  }))
}));
const data='<script id="book-data" type="application/json">'+JSON.stringify(catalog).replace(/</g,'\\u003c')+'</script>';
const script='<script>'+['question-format.js','reader-fit.js','paper-curl.js','flip.js','book-rail.js','controller.js'].map(read).join('\n')+'</script>';
const media = name => 'url("data:image/webp;base64,'+fs.readFileSync(path.join(__dirname,'media',name+'.webp')).toString('base64')+'")';
const css='#book-app{--shelf-image:'+media('shelf')+';--paper-image:'+media('paper')+';}\n'+read('shell.css')+'\n'+read('book.css');
const standalone='<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>开口练 · 书架翻题</title><style>html,body{margin:0;min-height:100%;background:#e8dfcf}body{display:grid;place-items:center;height:100vh;height:100dvh}#book-app{height:min(100%,956px)!important;width:min(100%,440px,64vh)!important;box-shadow:0 0 35px #6859381c}'+css+'</style></head><body>'+read('layout.html')+data+script+'</body></html>';
const target=path.join(output,'开口练-书架翻题外观预览.html');fs.writeFileSync(target,'<!doctype html>\n'+standalone);
if(process.argv[2]){
  const markup=read('layout.html').replace('data-screen="reader"','data-screen="reader" data-inline="true"');
  const fragment='<div class="viz-dotted-background" id="kaikoulian-page-turn">'+markup+'</div>\n<style>'+css+'\n#kaikoulian-page-turn{display:grid;place-items:center;width:100%;}#kaikoulian-page-turn #book-app{width:min(100%,390px);height:auto;aspect-ratio:440/850;}#kaikoulian-page-turn #reader-screen,#kaikoulian-page-turn #shelf-screen{position:absolute;inset:0;}\n</style>\n'+data+'\n'+script;
  if(Buffer.byteLength(fragment)>1000000)throw Error('Inline preview too large');
  fs.writeFileSync(process.argv[2],fragment);
  console.log('Inline bytes',Buffer.byteLength(fragment));
}
console.log(target);
