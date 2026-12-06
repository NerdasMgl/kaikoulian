'use client';

import {useEffect,useState,type FormEvent} from 'react';
import {Alert,api,StaffApiError,useLoad} from './ui';

type Recipient = {id:string;username:string;nickname?:string|null;simulated:boolean;created_at:string};
type PendingGrant = {accountIds:string[];names:string[];amount:number;reason:string;requestId:string;submitted?:boolean};

export function GrantCredits({accountId,tick,refresh}:{accountId:string;tick:number;refresh:()=>void}){
  const [search,setSearch]=useState(''),[query,setQuery]=useState(''),[page,setPage]=useState(1);
  const [selected,setSelected]=useState<Recipient[]>([]);
  const [amount,setAmount]=useState('10'),[reason,setReason]=useState('测试体验');
  const [busy,setBusy]=useState(false),[pending,setPending]=useState<PendingGrant|null>(null);
  const [notice,setNotice]=useState(''),[error,setError]=useState('');
  const loginScope='kkl.credit-grant.'+accountId;
  const recipients=useLoad<{items:Recipient[];hasMore:boolean}>(
    'ops/finance/recipients?page='+page+'&q='+encodeURIComponent(query),tick,
  );
  const rows=recipients.data?.items||[];
  const visibleSelected=selected.filter(user=>rows.some(row=>row.id===user.id)).length;
  const allVisible=rows.length>0&&visibleSelected===rows.length;

  useEffect(()=>{
    try {
      const previous=sessionStorage.getItem(loginScope);
      if (previous) setPending(JSON.parse(previous));
    } catch {}
  },[loginScope]);

  function choose(rowsToPick:Recipient[],checked:boolean){
    const ids=new Set(rowsToPick.map(user=>user.id));
    const next=checked?[...selected,...rowsToPick.filter(row=>!selected.some(user=>user.id===row.id))]
      :selected.filter(user=>!ids.has(user.id));
    if(next.length>100){setError('一次最多发放给 100 人，请分批选择。');return;}
    setSelected(next);setError('');setNotice('');
  }

  function review(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if (!selected.length||pending||busy) return;
    const text=reason.trim();
    if(!text){setError('请填写赠送原因。');return;}
    const draft={accountIds:selected.map(row=>row.id),names:selected.map(row=>row.nickname?row.nickname+'（'+row.username+'）':row.username),amount:Number(amount),reason:text,requestId:crypto.randomUUID()};
    try {sessionStorage.setItem(loginScope,JSON.stringify(draft));} catch {}
    setPending(draft);setNotice('');setError('');
  }

  function clearReview(){
    try {sessionStorage.removeItem(loginScope);} catch {}
    setPending(null);
  }

  async function send(){
    if (!pending||busy) return;
    setBusy(true);setError('');
    const sending={...pending,submitted:true};
    setPending(sending);
    try {sessionStorage.setItem(loginScope,JSON.stringify(sending));} catch {}
    try {
      const {accountIds,amount,reason,requestId}=sending;
      const result=await api('ops/finance/grant-batch',{accountIds,amount,reason,requestId});
      clearReview();setSelected([]);setNotice('已发给 '+result.count+' 人，每人 '+result.amount+' 次。');
      refresh();
    } catch(e) {
      if(e instanceof StaffApiError&&[400,409].includes(e.status)){
        setError(e.message);
        const rejected={...sending,submitted:false};
        setPending(rejected);
        try {sessionStorage.setItem(loginScope,JSON.stringify(rejected));} catch {}
      }else{
        setError(e instanceof StaffApiError&&[401,403].includes(e.status)
          ?'请重新登录后核对本次发放。'
          :'暂时没收到确认，请重试这次发放。');
      }
    }
    finally {setBusy(false);}
  }

  return <section className="ks-card ks-grant" aria-labelledby="grant-title">
    <h2 id="grant-title">发放测试额度</h2>
    <Alert text={error||recipients.error}/>
    {notice&&<p className="ks-success" role="status">{notice}</p>}
    {pending?<section className="ks-grant-confirm">
      <h3>确认发放</h3>
      {!!pending.names?.length&&<p className="ks-grant-names">{pending.names.join('、')}</p>}
      <p>发给 {pending.accountIds.length} 人，每人 {pending.amount} 次，共 {pending.accountIds.length*pending.amount} 次。</p>
      <p>原因 · {pending.reason}</p>
      <div className="ks-actions">
        <button type="button" disabled={busy} onClick={()=>void send()}>{busy?'正在发放…':pending.submitted?'重试这次发放':'确认发放'}</button>
        {!pending.submitted&&<button type="button" className="ks-secondary" disabled={busy} onClick={()=>{clearReview();setError('');}}>返回修改</button>}
      </div>
    </section>:<>
      <form className="ks-actions ks-recipient-search" onSubmit={e=>{e.preventDefault();setPage(1);setQuery(search.trim());}}>
        <input type="search" aria-label="搜索考生" placeholder="按昵称或账号搜索" maxLength={100} value={search}
          onChange={e=>{setSearch(e.target.value);if(!e.target.value){setPage(1);setQuery('');}}}/>
        <button type="submit">搜索</button>
      </form>
      {recipients.data?<><div className="ks-table ks-recipient-table"><table>
        <thead><tr><th><label className="ks-check"><input aria-label="全选本页" type="checkbox" checked={allVisible}
          disabled={!rows.length} onChange={e=>choose(rows,e.target.checked)}/>本页</label></th><th>考生</th><th>注册日期</th></tr></thead>
        <tbody>{rows.map(row=><tr key={row.id} data-selected={selected.some(user=>user.id===row.id)}>
          <td><input type="checkbox" aria-label={'选中 '+row.username} checked={selected.some(user=>user.id===row.id)}
            onChange={e=>choose([row],e.target.checked)}/></td>
          <td><strong>{row.nickname||row.username}</strong>{row.nickname&&<span className="ks-note">　{row.username}</span>}
            {row.simulated&&<span className="ks-tag">模拟</span>}</td>
          <td>{new Date(row.created_at).toLocaleDateString('zh-CN')}</td>
        </tr>)}
        {!rows.length&&<tr><td colSpan={3}>没有找到符合条件的考生。</td></tr>}</tbody>
      </table></div>
      {(page>1||recipients.data.hasMore)&&<div className="ks-pagination">
        <button type="button" className="ks-secondary" disabled={page===1} onClick={()=>setPage(page-1)}>上一页</button>
        <span>第 {page} 页</span>
        <button type="button" className="ks-secondary" disabled={!recipients.data.hasMore} onClick={()=>setPage(page+1)}>下一页</button>
      </div>}</>:!recipients.error&&<p role="status">正在读取考生名单…</p>}
      <div className="ks-selection">
        <strong>已选 {selected.length} 人</strong>
        {!!selected.length&&<button type="button" className="ks-secondary" onClick={()=>setSelected([])}>清空</button>}
        {selected.map(row=><button key={row.id} type="button" className="ks-secondary ks-selected-person"
          aria-label={'移除 '+row.username} onClick={()=>choose([row],false)}>{row.nickname||row.username} ×</button>)}
      </div>
      <form onSubmit={review}>
        <div className="ks-fields">
          <label>每人发放次数<input type="number" required min={1} max={10000} value={amount} onChange={e=>setAmount(e.target.value)}/></label>
          <label>赠送原因<input required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
        </div>
        <div className="ks-actions"><button type="submit" disabled={!selected.length}>发放给已选考生</button></div>
      </form>
    </>}
  </section>;
}
