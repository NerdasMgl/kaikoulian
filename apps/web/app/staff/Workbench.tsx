'use client';
import React,{useState} from 'react';
import Link from 'next/link';
import {primaryAreas,staffArea,staffAreaLabel,type StaffRoute} from './routes';
import {studioPath,Alert,DetailPanel,api,roleLabel,useLoad} from './ui';
import {AccountSettings} from '../../components/AccountSettings';
import {Editorial} from './editorial';
import {Study} from './study';
import {Operations,Money,Runtime} from './operations';
import './staff.css';
export default function Staff({route}:{route:StaffRoute}){
 const {area,id}=route;
 const [tick,setTick]=useState(0),[accountOpen,setAccountOpen]=useState(false);
 const me=useLoad('me',tick),meta=useLoad(me.data&&me.data.role!=='candidate'?'ops/meta':null,tick);
 const refresh=()=>setTick(x=>x+1);
 if(me.error||me.data?.role==='candidate')return <main className="ks-wrap"><h1>开口练教研工作台</h1><p>{me.error||'当前为考生账号。请用获准的工作台账号登录。'}</p><a href={studioPath('/')}>返回登录与练习</a></main>;
 const teacher=me.data?.role?.startsWith('teacher');
 const visible=primaryAreas.filter(([id])=>!teacher||['editorial','work'].includes(id));
 const allowed=area==='study'||visible.some(([key])=>key===area);
 const activeArea=area==='study'?'editorial':area;
 const areaLabel=staffAreaLabel(area);
 const AreaView={editorial:Editorial,study:Study,work:Operations,run:Runtime,money:Money}[area];
 return <main className="ks-studio"><aside className="ks-rail">
 <Link href={staffArea(teacher?'editorial':'run')} className="ks-brand">开口练<span>教研工作台</span></Link>
 <nav aria-label="工作台">{visible.map(([id,name])=><Link href={staffArea(id)} aria-current={activeArea===id?'page':undefined} key={id}>{name}</Link>)}</nav>
 {['pm','ops'].includes(me.data?.role)&&<div className="ks-rail-shortcut"><Link href={staffArea('money')+'#grant-title'}>发放测试额度 <span aria-hidden="true">↗</span></Link></div>}
 <footer>
   {me.data&&<button type="button" className="ks-rail-account"
     aria-label={'账号设置：'+me.data.username} aria-haspopup="dialog" aria-expanded={accountOpen}
     onClick={()=>setAccountOpen(true)}>
     <span data-account className="ks-rail-account-name">{me.data.username}</span>
     <span className="ks-rail-account-role">{roleLabel[me.data.role]}</span>
     <span className="ks-rail-account-arrow" aria-hidden="true">›</span>
   </button>}
   <a href={studioPath('/')}>回到考生端</a>
 </footer></aside>
 <section className="ks-pane"><header>{id?<Link className="ks-section-name" href={staffArea(area)}>{areaLabel}</Link>:<h1>{areaLabel}</h1>}<button className="ks-secondary" onClick={refresh}>刷新</button></header><Alert text={meta.error}/>
 {meta.data&&me.data?allowed?
   <AreaView key={[area,id,route.kind,route.recordId].join('/')} route={route} me={me.data} meta={meta.data} tick={tick} refresh={refresh}/>:
   <Alert text="当前账号无权查看这个板块。"/>:<p role="status">正在读取工作台…</p>}
 {accountOpen&&me.data&&<DetailPanel title="账号设置" viewKey="account" onClose={()=>setAccountOpen(false)}>
  <AccountSettings account={me.data} save={api} onUsername={refresh}/>
 </DetailPanel>}</section></main>;
}
