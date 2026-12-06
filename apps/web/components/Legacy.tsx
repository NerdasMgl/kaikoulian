'use client';
import {useEffect,useState,type FormEvent} from 'react';
import {type LearnerAPI,type LegacyDetail,type LegacyRow,shortDate} from '../../../packages/contracts/src/client';
import {readableError} from '../../../packages/domain/src/recorder';

export function BindLegacy({api,done}:{api:LearnerAPI;done:()=>void}){
 const [message,setMessage]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function bind(e:FormEvent<HTMLFormElement>){e.preventDefault();if(busy)return;const form=e.currentTarget;
 const credential=String(new FormData(form).get('credential')||'').trim();setBusy(true);setMessage('');setError('');
 try{await api.post('/legacy/bind',{credential});form.reset();setMessage('绑定已完成，可以在练习记录查看旧资料。');done()}catch(e){setError(readableError(e))}finally{setBusy(false)}}
 return <details className="panel"><summary>绑定旧设备的练习记录</summary><form onSubmit={bind}><label>旧设备凭据<input name="credential" type="password" required autoComplete="off"/></label><button disabled={busy}>绑定旧设备</button></form>{message&&<p role="status">{message}</p>}{error&&<p role="alert">{error}</p>}</details>
}
export function LegacyHistory({api}:{api:LearnerAPI}){
 const [items,setItems]=useState<LegacyRow[]>([]),[detail,setDetail]=useState<LegacyDetail|null>(null),[error,setError]=useState('');
 useEffect(()=>{let mounted=true;void api.get<{items:LegacyRow[]}>('/legacy/history').then(r=>{if(mounted)setItems(r.items)}).catch(e=>{if(mounted)setError(readableError(e))});return()=>{mounted=false}},[api]);
 if(!items.length&&!error)return null;
 return <details className="panel"><summary>旧设备记录　{items.length}</summary>{error&&<p role="alert">{error}</p>}
 {detail?<><button className="back" onClick={()=>setDetail(null)}>← 旧记录</button><h3>{detail.title}</h3><p>{detail.body}</p><p>{detail.transcript||'当时没有保存转写。'}</p>{detail.feedback?.map((f,i)=><p key={i}>{f}</p>)}</>:items.map(i=><button className="historyline" key={i.id} onClick={()=>void api.get<LegacyDetail>('/legacy/history/'+encodeURIComponent(i.id)).then(setDetail).catch(e=>setError(readableError(e)))}><span>{i.title}</span><small>{shortDate(i.recordedAt)}</small></button>)}</details>
}
