'use client';
import React,{useState} from 'react';
import {studioPath,Alert,DetailPanel,api,areas,roleLabel,useLoad} from './ui';
import {AccountSettings} from '../../components/AccountSettings';
import {Editorial} from './editorial';
import {Study} from './study';
import {Operations,Money,Runtime} from './operations';
import './staff.css';
export default function Staff(){
 const [area,setArea]=useState<string>('editorial'),[tick,setTick]=useState(0),[accountOpen,setAccountOpen]=useState(false);
 const me=useLoad('me',tick),meta=useLoad(me.data&&me.data.role!=='candidate'?'ops/meta':null,tick);
 const refresh=()=>setTick(x=>x+1);
 if(me.error||me.data?.role==='candidate')return <main className="ks-wrap"><h1>开口练教研工作台</h1><p>{me.error||'当前为考生账号。请用获准的工作台账号登录。'}</p><a href={studioPath('/')}>返回登录与练习</a></main>;
 const visible=areas.filter(([id])=>!me.data?.role?.startsWith('teacher')||['editorial','study','work'].includes(id));
 return <main className="ks-studio"><aside className="ks-rail"><a href={studioPath('/')} className="ks-brand">开口练<span>教研工作台</span></a><nav aria-label="工作台">{visible.map(([id,name])=><button type="button" aria-current={area===id?'page':undefined} key={id} onClick={()=>setArea(id)}>{name}</button>)}</nav><footer><strong>{roleLabel[me.data?.role]}</strong> <span data-account>{me.data?.nickname||me.data?.username}</span><a href={studioPath('/')}>回到考生端</a></footer></aside>
 <section className="ks-pane"><header><h1>{areas.find(x=>x[0]===area)?.[1]}</h1><div className="ks-header-actions">{me.data&&<button type="button" className="ks-secondary" onClick={()=>setAccountOpen(true)}>账号设置</button>}<button className="ks-secondary" onClick={refresh}>刷新</button></div></header><Alert text={meta.error}/>
 {meta.data&&me.data?React.createElement(({editorial:Editorial,study:Study,work:Operations,run:Runtime,money:Money} as any)[area],{meta:meta.data,me:me.data,tick,refresh}):<p>正在读取工作台…</p>}{accountOpen&&me.data&&<DetailPanel title="账号设置" viewKey="account" onClose={()=>setAccountOpen(false)}>
  <AccountSettings account={me.data} save={api} onNickname={refresh}/>
 </DetailPanel>}</section></main>;
}
