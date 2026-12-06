import React,{useEffect,useState} from 'react';
import {Text,TextInput,View} from 'react-native';
import {LearnerAPI,shortDate,type LegacyRow,type LegacyDetail} from '../../packages/contracts/src/client';
import {readableError} from '../../packages/domain/src/recorder';
import {Button,styles} from './Report';
export default function Legacy({api,mode}:{api:LearnerAPI;mode:'account'|'history'}){
 const [open,setOpen]=useState(false),[credential,setCredential]=useState(''),[rows,setRows]=useState<LegacyRow[]>([]),[detail,setDetail]=useState<LegacyDetail|null>(null),[busy,setBusy]=useState(false),[msg,setMsg]=useState('');
 useEffect(()=>{let live=true;if(mode==='history')void api.get<{items:LegacyRow[]}>('/legacy/history').then(r=>{if(live)setRows(r.items)}).catch(e=>{if(live)setMsg(readableError(e))});return()=>{live=false}},[api,mode]);
 if(mode==='history'&&!rows.length&&!msg)return null;
 async function bind(){if(!credential.trim()||busy)return;setBusy(true);setMsg('');try{await api.post('/legacy/bind',{credential:credential.trim()});setCredential('');setMsg('已绑定，可在练习记录查看旧资料。')}catch(e){setMsg(readableError(e))}finally{setBusy(false)}}
 return <View style={styles.card}><Button label={mode==='account'?'绑定旧设备的练习记录':'旧设备记录　'+rows.length} onPress={()=>setOpen(!open)}/>{open&&(mode==='account'?<><Text style={styles.minor}>旧设备凭据</Text><TextInput secureTextEntry accessibilityLabel="旧设备凭据" style={styles.btn} value={credential} autoCorrect={false} autoCapitalize="none" onChangeText={setCredential}/><Button label="绑定旧设备" disabled={busy} onPress={()=>void bind()}/></>:detail?<><Button label="返回旧记录" onPress={()=>setDetail(null)}/><Text style={styles.sub}>{detail.title}</Text><Text style={styles.body}>{detail.body}</Text><Text style={styles.body}>{detail.transcript||'当时没有保存转写。'}</Text>{detail.feedback?.map((f,i)=><Text key={i} style={styles.body}>{f}</Text>)}</>:rows.map(r=><Button key={r.id} label={r.title+'　'+shortDate(r.recordedAt)} onPress={()=>void api.get<LegacyDetail>('/legacy/history/'+encodeURIComponent(r.id)).then(setDetail).catch(e=>setMsg(readableError(e)))}/>))}{!!msg&&<Text style={styles.minor}>{msg}</Text>}</View>
}
