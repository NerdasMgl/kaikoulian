'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../public/student.js'),'utf8');

// Drive the course actions with stable DOM stand-ins. Removing the card, focusing
// a new option, replacing the page, or scrolling the window to zero must fail.
function lesson({bottom=660,top=540,footer=702,viewport,reduced=false}={}){
 const shifts=[];
 const options=[0,1,2].map(()=>{
  const classes=new Set();
  return {classes,firstElementChild:{},setAttribute(k,v){this[k]=v},
   classList:{toggle(k,on){if(on)classes.add(k);else classes.delete(k)}},
   focus(){assert.fail('focus changed')}};
 });
 const result={getBoundingClientRect:()=>({top,bottom})};
 const container={querySelector:s=>({getBoundingClientRect:()=>s==='.eduFooter'?{top:footer}:{bottom:58}})};
 const box={
  set outerHTML(v){assert.fail('quiz card was replaced')},
  querySelectorAll:s=>s==='.eduOpt'?options:[],
  querySelector:s=>s==='.eduResult'?result:null,
  closest:()=>container
 };
 const context={
  ico:name=>'<svg>'+name+'</svg>',visualViewport:viewport,innerHeight:800,
  matchMedia:()=>({matches:reduced}),scrollBy:({top,behavior})=>shifts.push({top,behavior}),
  scrollTo(){assert.fail('page was repositioned')},
  document:{getElementById:id=>id==='eduQuiz'?box:null,querySelector:()=>null}
 };
 context.window=context;
 vm.runInNewContext(source.replace(/}\)\(\);\s*$/,
  "window.exercise={pick:i=>courseAction('eduPick',String(i)),view:coursePage,open(n,i){cat=n;page='lesson';db.education300={last:n,at:{[n]:i},seen:{},picked:{}}}};})();"),context);
 context.exercise.open(2,0);
 return {...context.exercise,options,shifts,result};
}

test('组织管理首节保留答题卡与选项，错选、改选和重进都显示正确解析',()=>{
 const {pick,view,options,shifts,result}=lesson({bottom:701});
 assert.match(view(),/排课前，哪条信息最有帮助/);
 pick(0);
 assert.equal(options[0]['aria-pressed'],'true');
 assert(options[0].classes.has('eduReview'));
 assert.match(result.innerHTML,/B 更合适/);
 assert.match(result.innerHTML,/人数能帮助估算场地容量/);
 pick(1);
 assert.equal(options[0]['aria-pressed'],'false');
 assert(!options[0].classes.has('eduReview'));
 assert(options[1].classes.has('eduRight'));
 assert.match(result.innerHTML,/答对了/);
 assert(view().includes(result.innerHTML));
 assert.deepEqual(shifts,[]);
});

test('解析被底栏挡住时只向下滚动被遮挡的距离和边距',()=>{
 const x=lesson({bottom:778});
 x.pick(1);
 assert.deepEqual(x.shifts,[{top:88,behavior:'smooth'}]);
});

test('实际可视区域缩小时保留答题结果标题，尊重减少动态效果偏好',()=>{
 const x=lesson({top:360,bottom:602,viewport:{offsetTop:8,height:517},reduced:true});
 x.pick(0);
 assert.deepEqual(x.shifts,[{top:89,behavior:'auto'}]);
 const tiny=lesson({top:110,bottom:590,viewport:{offsetTop:0,height:311}});
 tiny.pick(1);
 assert.deepEqual(tiny.shifts,[{top:40,behavior:'smooth'}]);
});
