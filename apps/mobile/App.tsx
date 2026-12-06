import React,{useCallback,useEffect,useRef,useState} from 'react';
import {Alert,AppState,BackHandler,KeyboardAvoidingView,Platform,ScrollView,Text,TextInput,View,StyleSheet,StatusBar} from 'react-native';
import {SafeAreaProvider,SafeAreaView} from 'react-native-safe-area-context';
import {RecordingPresets,useAudioRecorder} from 'expo-audio';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import {ApiError,LearnerAPI,entryRule,type PracticeRules,chooseMock,clock,shortDate,sourceText,stageLabel,type Credits,type Learner,type Mode,type Question,type Session,type Thinking} from '../../packages/contracts/src/client';
import {courseNames} from '../../packages/contracts/src/course';
import {CaptureSession,newDraft,readableError,recoverDraft,type Draft,type Reason,type UploadProgress} from '../../packages/domain/src/recorder';
import Legacy from './Legacy';
import AccountSettings from './AccountSettings';
import {
  allCategories,BackLink,CourseGuide,LearnerBrand,LearnerHeading,LearnerTabs,PracticeHistory,QuestionShelf,
  type Course,type LearnerTab,
} from './LearnerHome';
import Report,{Button,styles as ui,theme} from './Report';
import {DeviceDrafts,DeviceRecorder,warmDeviceSpeech} from './native-capture';

const uid=()=>Crypto.randomUUID();
type Prepare={mode:Mode;ids:string[];parent?:string};
type Feedback={attemptId?:string;reportId?:string;findingId?:string};
type Consent={id:string;purpose:string;revoked_at?:string};
const phaseWords:Record<UploadProgress,string>={starting:'核对上传信息',uploading:'正在上传原音',device_transcribing:'正在本机转写',validating:'原音已保存，正在校验',accepted:'原音已受理',interrupted:'中断材料已核对',empty:'本次没有可上传的录音'};
const defaultAddress=process.env.EXPO_PUBLIC_API_ORIGIN||'https://106.15.138.54/meeting-1206';
const storeOpt={keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY};
function checkedOrigin(value:string){const u=new URL(value.trim());const local=/^(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(u.hostname);
 if((u.protocol!=='https:'&&!(u.protocol==='http:'&&local))||u.username||u.password||!/^\/(?:[A-Za-z0-9_~-]+\/?)*$/.test(u.pathname)||u.search||u.hash)throw Error('请输入会议服务地址。公网地址需要 HTTPS。');return u.origin+u.pathname.replace(/\/$/,'')}
async function checkNetwork(api:LearnerAPI){const ab=new AbortController();const t=setTimeout(()=>ab.abort(),4000);try{await api.get('/me',ab.signal)}finally{clearTimeout(t)}}
const local=StyleSheet.create({
  page:{flex:1,backgroundColor:'#f7f4ea'},
  navigation:{backgroundColor:'#fffdf6'},
  keyboard:{flex:1},
  content:{width:'100%',maxWidth:680,alignSelf:'center',paddingHorizontal:20,paddingTop:16,paddingBottom:24,gap:14},
  auth:{maxWidth:470,paddingTop:32,gap:18},
  title:{fontSize:29,lineHeight:38,fontWeight:'700',color:theme.forest},
  input:{backgroundColor:'#fffef9',borderColor:theme.line,borderWidth:1,borderRadius:10,paddingHorizontal:12,paddingVertical:10,fontSize:16,color:theme.ink,minHeight:46},
  notice:{fontSize:15,lineHeight:23,backgroundColor:'#e7eee2',padding:12,color:theme.forest,borderRadius:9},
  error:{backgroundColor:'#f8ebe4',color:'#78331f'},
  time:{fontSize:35,fontWeight:'700',fontVariant:['tabular-nums'],color:theme.forest},
  timer:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:8},
  credits:{flexDirection:'row',flexWrap:'wrap',gap:12},
  credit:{flexGrow:1,minWidth:68,paddingVertical:7,gap:2},
  creditAmount:{fontSize:24,fontWeight:'800',fontVariant:['tabular-nums'],color:theme.forest},
});
function Heading({children}:{children:React.ReactNode}){return <Text accessibilityRole="header" style={local.title}>{children}</Text>}
function Card({children}:{children:React.ReactNode}){return <View style={ui.card}>{children}</View>}
function AppBody(){
  const [rules,setRules]=useState<PracticeRules|null>(null);
 const recorder=useAudioRecorder(RecordingPresets.HIGH_QUALITY);const token=useRef<string|null>(null);
 const [api,setAPI]=useState<LearnerAPI|null>(null),[address,setAddress]=useState(defaultAddress),[editAddress,setEditAddress]=useState(false);
 const [ready,setReady]=useState(false),[loginName,setLoginName]=useState(''),[password,setPassword]=useState(''),[register,setRegister]=useState(false);
 const [user,setUser]=useState<Learner|null>(null),[catalog,setCatalog]=useState<Question[]>([]),[history,setHistory]=useState<Session[]>([]),[credits,setCredits]=useState<Credits|null>(null);
 const [tab,setTab]=useState<LearnerTab>('shelf'),[prep,setPrep]=useState<Prepare|null>(null),[thinking,setThinking]=useState<Thinking>('sequential'),[search,setSearch]=useState(''),[category,setCategory]=useState(allCategories),[course,setCourse]=useState<Course>('analysis');
 const [details,setDetails]=useState<Session|null>(null),[room,setRoom]=useState<CaptureSession|null>(null),[,setTick]=useState(0);
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[drafts,setDrafts]=useState<Draft[]>([]),[consents,setConsents]=useState<Consent[]>([]);
 const [feedback,setFeedback]=useState<Feedback|null>(null),[feedbackText,setFeedbackText]=useState(''),[comparison,setComparison]=useState<{previous?:{text?:string};current?:{text?:string};sameRubric?:boolean}|null>(null);
 const env=useRef(''),device=useRef(''),activeAccount=useRef(''),detailsId=useRef(''),live=useRef<CaptureSession|null>(null),store=useRef<DeviceDrafts|null>(null),work=useRef(false),closing=useRef(false),refreshing=useRef(false),restoring=useRef(new Set<string>());
 const redraw=()=>setTick(n=>n+1);
 function clear(){activeAccount.current='';store.current=null;detailsId.current='';setUser(null);setCatalog([]);setHistory([]);setCredits(null);setDrafts([]);setDetails(null);setPrep(null);setComparison(null);setFeedback(null);setFeedbackText('');setConsents([]);setTab('shelf');setSearch('');setCategory(allCategories);setPassword('');setNotice('');setError('')}
 async function reload(a:LearnerAPI){const u=await a.get<Learner>('/me');const owner=a.origin+'|'+u.id;activeAccount.current=owner;
   if(store.current?.scope!==owner)store.current=new DeviceDrafts(owner,env.current,u.id,()=>token.current,a.origin);
   const st=store.current;const [q,h,c,d,ruleset]=await Promise.all([a.get<{items:Question[]}>('/questions'),a.get<{items:Session[]}>('/history'),a.get<Credits>('/credits'),st.list(),a.get<PracticeRules>('/rules')]);if(activeAccount.current!==owner)return;
   setRules(ruleset);setUser(u);setCatalog(q.items);setHistory(h.items);setCredits(c);setDrafts(d)}
 async function configure(addressValue:string){const o=checkedOrigin(addressValue);const key=await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256,o);clear();
   const a=new LearnerAPI(o,()=>token.current);env.current=key;token.current=await SecureStore.getItemAsync('kkl.token.'+key);
   const storedDevice=await SecureStore.getItemAsync('kkl.device.'+key);device.current=storedDevice||uid();if(!storedDevice)await SecureStore.setItemAsync('kkl.device.'+key,device.current,storeOpt);
   setAddress(o);await SecureStore.setItemAsync('kkl.service',o,storeOpt);setAPI(a);setEditAddress(false);
   if(token.current){try{await reload(a)}catch(e){if(e instanceof ApiError&&e.status===401){token.current=null;await SecureStore.deleteItemAsync('kkl.token.'+key)}else throw e}}}
 useEffect(()=>{void SecureStore.getItemAsync('kkl.service').then(v=>configure(v||defaultAddress)).catch(e=>setError(readableError(e))).finally(()=>setReady(true))},[]);
 async function act(fn:()=>Promise<unknown>){if(work.current)return;work.current=true;setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(readableError(e))}finally{work.current=false;setBusy(false)}}
 async function signIn(){if(!api)return;const r=await api.post<{token:string;user:Learner}>('/auth/'+(register?'register':'login'),{username:loginName.trim(),password,client:'mobile',deviceId:device.current});
   await SecureStore.setItemAsync('kkl.token.'+env.current,r.token,storeOpt);token.current=r.token;setPassword('');await reload(api)}
 async function logout(){if(!api)return;await api.post('/auth/logout',{});await SecureStore.deleteItemAsync('kkl.token.'+env.current);token.current=null;clear()}
 async function show(id:string){if(!api)return;const owner=activeAccount.current;const s=await api.get<Session>('/sessions/'+id);if(owner!==activeAccount.current)return;detailsId.current=id;setDetails(s);setTab('growth');setPrep(null);setComparison(null)}
 const navigate=useCallback((next:LearnerTab)=>{if(live.current)return;setFeedback(null);setComparison(null);setPrep(null);setDetails(null);detailsId.current='';setTab(next);setNotice('');setError('')},[]);
 function prepare(mode:Mode,ids:string[],parent?:string){void warmDeviceSpeech();navigate('shelf');setThinking('sequential');setPrep({mode,ids,parent})}
 useEffect(()=>{
   if(Platform.OS!=='android'||room||(!feedback&&!prep&&!details))return;
   const listener=BackHandler.addEventListener('hardwareBackPress',()=>{
     if(feedback)setFeedback(null);
     else if(prep)setPrep(null);
     else navigate('growth');
     return true;
   });
   return()=>listener.remove();
 },[feedback,prep,details,room,navigate]);
 async function restore(d:Draft,quiet=false){const st=store.current;if(!api||!st||d.scope!==st.scope||restoring.current.has(d.sessionId))return;
   restoring.current.add(d.sessionId);try{await recoverDraft(d,st,api,p=>{if(!quiet)setNotice(phaseWords[p])});if(activeAccount.current===st.scope)setDrafts(await st.list())}finally{restoring.current.delete(d.sessionId)}}
 useEffect(()=>{if(!api||!user||!store.current)return;let mounted=true;void store.current.list().then(async ds=>{for(const d of ds){if(!mounted)break;await restore(d,true).catch(e=>setError(readableError(e)))}});return()=>{mounted=false}},[api,user?.id]);
 useEffect(()=>{if(!api||!user)return;const tick=setInterval(async()=>{if(refreshing.current||live.current||AppState.currentState!=='active')return;refreshing.current=true;try{
    if(detailsId.current){const id=detailsId.current,s=await api.get<Session>('/sessions/'+id);if(detailsId.current===id)setDetails(s)}
    if(detailsId.current||tab==='growth'||tab==='profile')await reload(api);
    for(const d of await store.current?.list()||[])if(d.phase!=='capturing'&&d.putDone)await restore(d,true);
   }catch(e){if(e instanceof ApiError&&e.status===401){token.current=null;void SecureStore.deleteItemAsync('kkl.token.'+env.current);clear()}}finally{refreshing.current=false}},4500);return()=>clearInterval(tick)},[api,user?.id,tab]);
 async function getConsents(){if(api)setConsents((await api.get<{consents:Consent[]}>('/consents')).consents)}
 useEffect(()=>{if(tab==='profile'&&user)void getConsents().catch(e=>setError(readableError(e)))},[tab,user?.id,api]);
 async function enter(){if(!api||!prep||!store.current)return;const st=store.current;const r=new DeviceRecorder(st,recorder);let s:Session|undefined;
   try{await checkNetwork(api);await r.prepare();s=await api.post<Session>('/sessions',{requestId:uid(),mode:prep.mode,thinking,questionIds:prep.ids,parentAttemptId:prep.parent});
    const d=newDraft(s,st.scope,uid,'audio/mp4');await st.save(d);const ctrl=new CaptureSession(api,s,d,st,r,uid,redraw);live.current=ctrl;setRoom(ctrl);closing.current=false;setPrep(null);
   }catch(e){r.dispose();if(s)await api.post('/sessions/'+s.id+'/finish',{requestId:uid(),reason:'cancel'}).catch(()=>{});throw e}}
 const finish=useCallback(async(reason:Reason)=>{const c=live.current;if(!api||!c||closing.current)return;closing.current=true;
   try{await c.end(reason);await restore(c.draft)}catch(e){setError(readableError(e));setNotice('原音保留在本机，可以在成长记录中继续上传。')}
   finally{live.current=null;closing.current=false;setRoom(null);setTab('growth');try{await show(c.session.id);await reload(api)}catch{setDrafts(await c.store.list().catch(()=>[]))}}
 },[api]);
 useEffect(()=>{if(!room||!api)return;let missed=0,checking=false;
   const ticker=setInterval(()=>{redraw();if(room.closed)void finish(room.draft.reason);else if(room.remaining()<=0)void finish('timeout')},260);
   const network=setInterval(async()=>{if(checking||room.closed)return;checking=true;try{await checkNetwork(api);missed=0;await room.event('heartbeat').catch(()=>{})}catch{if(++missed>=2)await finish('interrupt')}finally{checking=false}},5000);
   const app=AppState.addEventListener('change',state=>{if(state==='background'&&!room.closed)void finish('interrupt')});
   return()=>{clearInterval(ticker);clearInterval(network);app.remove()}},[room,api,finish]);
 function feedbackForm(target:Feedback){setFeedbackText('');setFeedback(target)}
 const ask=(title:string,desc:string,fn:()=>Promise<unknown>)=>Alert.alert(title,desc,[{text:'返回',style:'cancel'},{text:'确认',onPress:()=>void act(fn)}]);
 const showTabs=ready&&!!user&&!room&&!feedback&&!prep&&!details;
 const screen=room?'room':feedback?'feedback':prep?'prepare':details?details.id:user?tab:register?'register':'login';
 const addBtn=(label:string,fn:()=>Promise<unknown>,active=false)=><Button label={label} active={active} disabled={busy} onPress={()=>void act(fn)}/>;
 return <SafeAreaView edges={showTabs?['top','left','right']:['top','left','right','bottom']} style={local.page}>
 <StatusBar barStyle="dark-content" backgroundColor="#f7f4ea"/>
 <KeyboardAvoidingView behavior={Platform.OS==='ios'?'padding':undefined} style={local.keyboard}>
 <ScrollView key={screen} keyboardShouldPersistTaps="handled" contentContainerStyle={[local.content,!user&&local.auth]}>
 {(!user||showTabs)&&<LearnerBrand/>}
 {error?<Text accessibilityRole="alert" style={[local.notice,local.error]}>{error}</Text>:null}{notice?<Text accessibilityLiveRegion="polite" style={local.notice}>{notice}</Text>:null}
 {!ready?<Text style={ui.body}>正在连接会议环境…</Text>:!user?<><LearnerHeading title={register?'创建练习账号':'登录'}/><Card><Text style={ui.body}>账号名</Text><TextInput accessibilityLabel="账号名" autoComplete="username" autoCapitalize="none" autoCorrect={false} value={loginName} onChangeText={setLoginName} style={local.input}/><Text style={ui.body}>密码</Text><TextInput accessibilityLabel="密码" autoComplete={register?'new-password':'current-password'} secureTextEntry autoCapitalize="none" value={password} onChangeText={setPassword} style={local.input}/>{register&&<Text style={ui.minor}>新账号的初始额度在「我的」中查看。</Text>}{addBtn(register?'创建账号并进入':'登录',signIn,true)}<Button label={register?'已有账号，去登录':'没有账号？创建练习账号'} onPress={()=>setRegister(!register)}/></Card><Button label="会议服务地址" onPress={()=>setEditAddress(!editAddress)}/>{editAddress&&<Card><Text style={ui.minor}>连接团队提供的会议服务</Text><TextInput accessibilityLabel="会议服务地址" value={address} onChangeText={setAddress} autoCapitalize="none" autoCorrect={false} style={local.input}/>{addBtn('使用这个地址',()=>configure(address))}</Card>}</>
 :room?<><View style={local.timer}><Text style={ui.sub}>{room.answering?'正在录音作答':'思考时间'}</Text><Text accessibilityLabel="整场剩余时间" style={local.time}>{clock(room.remaining())}</Text></View><Card><Text style={ui.minor}>第 {room.current+1} / {room.session.items.length} 题</Text><Heading>{room.session.items[room.current].snapshot.title}</Heading><Text style={ui.body}>{room.session.items[room.current].snapshot.body}</Text></Card>
 {room.session.thinking==='concentrated'&&!room.recording&&room.session.items.slice(1).map(i=><Card key={i.id}><Text style={ui.sub}>{i.ordinal}　{i.snapshot.title}</Text><Text style={ui.body}>{i.snapshot.body}</Text></Card>)}
 <Text style={local.notice}>{room.answering?'● 正在记录这道题的回答':room.recording?'正在思考下一题，这段声音保留在整场录音中':'麦克风已就绪，开始回答后录音'}</Text>
 <Button active disabled={busy||room.busy||room.closed} label={!room.answering?'开始回答':room.current+1===room.session.items.length?'结束作答并交卷':'下一题'} onPress={()=>void act(()=>!room.answering?room.respond():room.current+1===room.session.items.length?finish('submit'):room.next())}/>
 {room.session.mode==='mock'&&<Button label="提前交卷" disabled={room.closed} onPress={()=>ask('现在提前交卷？','已录材料会保留。',()=>finish('submit'))}/>}<Button label="中断练习" disabled={room.closed} onPress={()=>ask('结束本次练习？','本场将结束，已录材料会保留。',()=>finish('interrupt'))}/></>
 :feedback&&api?<><BackLink label="返回" onPress={()=>setFeedback(null)}/><Heading>提交反馈</Heading><Card><Text style={ui.body}>你遇到了什么问题？</Text><TextInput accessibilityLabel="反馈内容" multiline style={[local.input,{minHeight:100,textAlignVertical:'top'}]} value={feedbackText} onChangeText={setFeedbackText}/>{addBtn('提交',async()=>{if(feedbackText.trim().length<2)throw Error('请补充反馈内容。');await api.post('/feedback',{...feedback,message:feedbackText.trim()});setFeedback(null);setNotice('意见已保存。')},true)}</Card></>
 :prep?<><BackLink label="返回题架" onPress={()=>setPrep(null)}/><Heading>{prep.mode==='mock'?'模考入场':'单题入场'}</Heading>{prep.ids.map((id,i)=>{const q=catalog.find(x=>x.id===id);return q&&<Card key={id}><Text style={ui.minor}>第 {i+1} 题　·　{q.category}　·　{sourceText(q.source)}</Text><Text style={ui.sub}>{q.title}</Text><Text style={ui.body}>{q.body}</Text></Card>})}
 <Card><Text style={ui.sub}>开始前</Text>{prep.mode==='mock'&&<View style={ui.actions}>{(['sequential','concentrated'] as const).map((v,i)=><Button key={v} label={['逐题思考作答','集中思考后连续作答'][i]} active={thinking===v} onPress={()=>setThinking(v)}/>)}</View>}<Text style={ui.body}>{rules?entryRule(rules,prep.mode):'正在读取本场规则。'} 完整交付后才消费。确认断网或录音中断后本场结束。</Text>{addBtn('检查麦克风并开始',enter,true)}</Card></>
 :details&&api?<><BackLink label="返回成长记录" onPress={()=>navigate('growth')}/><Heading>{details.mode==='mock'?'模考复盘':'作答复盘'}</Heading><Text style={local.notice}>{stageLabel(details.state)}　{shortDate(details.startedAt)}</Text>{drafts.filter(d=>d.sessionId===details.id).map(d=><Button key={d.sessionId} label="恢复已保存的录音" onPress={()=>void act(()=>restore(d))}/>)}
 {details.summary&&<Card><Text style={ui.heading}>整场总结</Text><Text style={ui.body}>{details.summary.overview}</Text>{details.summary.findings.map((f,i)=><View key={i} style={ui.divider}><Text style={ui.sub}>{f.title}</Text><Text style={ui.body}>{f.detail}</Text>{f.evidence.map((e,j)=><Text key={j} style={ui.minor}>第 {details.items.find(x=>x.attemptId===e.attemptId)?.ordinal} 题　“{e.quote}”</Text>)}</View>)}{details.summary.advice.map((a,i)=><Text style={ui.body} key={i}>{a}</Text>)}{details.summary.times.map(t=><Text key={t.itemId} style={ui.minor}>第 {details.items.find(x=>x.id===t.itemId)?.ordinal} 题　作答 {clock(t.answerMs)}</Text>)}</Card>}
 {details.items.map(i=><View key={i.id} style={{gap:7}}><Text style={ui.minor}>第 {i.ordinal} 题 · {stageLabel(i.status)}</Text><Report item={i} api={api} token={token.current} onAgain={()=>prepare('single',[i.questionId],i.attemptId)} onFeedback={findingId=>feedbackForm({attemptId:i.attemptId,reportId:i.report?.id,findingId})}/></View>)}
 {details.parentAttemptId&&details.items[0]?.attemptId&&addBtn('查看两次作答',async()=>setComparison(await api.get('/attempts/'+details.items[0].attemptId+'/compare')))}
 {comparison&&<Card><Text style={ui.sub}>{comparison.sameRubric?'使用同一版细则':'细则版本不同或无法比对'}</Text><Text style={ui.body}>上次　{comparison.previous?.text||'尚无转写'}</Text><Text style={ui.body}>本次　{comparison.current?.text||'尚无转写'}</Text></Card>}
 {['retryable_failed','final_failed','receive_failed','technical_failed'].includes(details.state)&&addBtn('重试后台处理',async()=>{await api.post('/sessions/'+details.id+'/retry',{requestId:uid()});await show(details.id)})}
 {!!details.events?.length&&<Card><Text style={ui.sub}>处理过程</Text>{details.events.map((e,i)=><Text key={i} style={ui.minor}>{stageLabel(e.stage||e.type||(e as {kind?:string}).kind)}　{e.state||e.status?stageLabel(e.state||e.status):''} {e.error}</Text>)}</Card>}</>
 :tab==='shelf'?<QuestionShelf catalog={catalog} rules={rules} search={search} category={category}
   onSearch={setSearch} onCategory={setCategory} onPractice={id=>prepare('single',[id])} onMock={()=>prepare('mock',chooseMock(catalog))}/>
 :tab==='course'?<CourseGuide course={course} onSelect={setCourse} onPractice={catalog.length?()=>{
   setSearch('');setCategory(catalog.some(q=>q.category===courseNames[course])?courseNames[course]:allCategories);navigate('shelf');
 }:undefined}/>
 :tab==='growth'?<><LearnerHeading title="成长记录"/>
 {drafts.map(d=><Card key={d.sessionId}><Text style={ui.sub}>本机待受理的录音</Text>{addBtn(d.phase==='interrupted'?'恢复中断材料':'核对并续传已录材料',()=>restore(d))}</Card>)}
 <PracticeHistory history={history} busy={busy} onOpen={id=>void act(()=>show(id))} onPractice={()=>navigate('shelf')}/>
 {api&&<Legacy mode="history" api={api}/>}</>
 :api?<><LearnerHeading title="我的">{user.nickname}</LearnerHeading><Card><AccountSettings account={user} api={api} input={local.input} onUsername={username=>{setLoginName(username);setUser(u=>u?{...u,username}:u)}}/></Card>
 <Card><Text style={ui.sub}>练习额度</Text><View style={local.credits}>{([
   ['可用',credits?.available],['预留',credits?.reserved],['已消费',credits?.consumed],
 ] as const).map(([label,amount])=><View key={label} style={local.credit}><Text style={ui.minor}>{label}</Text><Text style={local.creditAmount}>{amount??'—'}</Text></View>)}</View>
 {(credits?.entries||[]).slice(0,20).map((e,i)=><Text key={e.id||i} style={ui.minor}>{e.reason||e.kind}　{e.amount}</Text>)}{addBtn('查看购买状态',async()=>setNotice((await api.post<{message:string}>('/purchase',{})).message))}</Card>
 <Card><Text style={ui.sub}>数据用途与处理</Text>{['research','public_case'].map(p=>{const r=consents.find(c=>c.purpose===p&&!c.revoked_at),label=p==='research'?'教研研究':'公开案例';return <Button key={p} label={label+'　'+(r?'已同意，撤回':'未授权，授权')} onPress={()=>ask(r?'撤回'+label+'授权？':'允许'+label+'使用？','只变更这一项用途。',async()=>{await api.post('/consents',r?{action:'revoke',id:r.id}:{action:'grant',purpose:p,version:'meeting-v1',confirmed:true});await getConsents()})}/>})}<Button label="申请处理我的数据" onPress={()=>ask('提交数据处理申请？','团队将核对本人的录音、转写与报告范围。',async()=>{await api.post('/data-requests',{kind:'delete',scope:'all_own_materials'});setNotice('申请已提交。')})}/></Card><Legacy mode="account" api={api}/><Button label="提交意见" onPress={()=>feedbackForm({})}/>{addBtn('退出账号',logout)}</>:null}
 </ScrollView></KeyboardAvoidingView>{showTabs&&<SafeAreaView edges={['bottom']} style={local.navigation}><LearnerTabs selected={tab} onSelect={navigate}/></SafeAreaView>}</SafeAreaView>
}
export default function App(){return <SafeAreaProvider><AppBody/></SafeAreaProvider>}
