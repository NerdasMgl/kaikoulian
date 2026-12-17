// Encrypted, unacknowledged submissions only. A login-specific key stays in
// memory and must be provided again by the server after a page reload.
(()=>{
'use strict';
const DAY=86400000;
window.createUploadCache=(base,state)=>{
 let indexed;
 try{indexed=window.indexedDB}catch{return null}
 if(!indexed)return null;
 const name='kkl-pending'+base, timers=new Map();
 const {cycleId,user,notice,uploadCacheKey}=state;
 const enabled=state.uploadTickets===true&&state.active&&user?.role==='student'&&
  !!cycleId&&user.acceptedAt&&user.acceptedHash===notice?.hash&&
  /^[0-9a-f]{64}$/i.test(uploadCacheKey)&&window.crypto?.subtle;
 let stopped=false;
 const now=()=>Date.now()+offset;
 const offset=(state.serverNow??Date.now())-Date.now();
 // Do not hold up submission if storage is blocked, unavailable or full.
 function transaction(operation){
  return new Promise((resolve,reject)=>{
   const open=indexed.open(name,1);
   let db,tx,settled=false;
   const timer=setTimeout(()=>{try{tx?.abort()}catch{}finish(false)},4000);
   function finish(ok,value){
    if(settled)return;
    settled=true;clearTimeout(timer);db?.close();
    if(ok)resolve(value);else reject(Error('本机暂存不可用'))
   }
   open.onupgradeneeded=()=>open.result.createObjectStore('pending',{autoIncrement:true});
   open.onerror=open.onblocked=()=>finish(false);
   open.onsuccess=()=>{
    db=open.result;
    if(settled){db.close();return}
    try{
     tx=db.transaction('pending','readwrite');
     tx.onabort=()=>finish(false);
     const request=operation(tx.objectStore('pending'));
     tx.oncomplete=()=>finish(true,request?.result);
    }catch{finish(false)}
   }
  })
 }
 const key=()=>crypto.subtle.importKey('raw',Uint8Array.from(uploadCacheKey.match(/../g),v=>parseInt(v,16)),'AES-GCM',false,['encrypt','decrypt']);
 const algorithm=(iv,expires)=>({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(
  JSON.stringify([base,cycleId,user.id,user.acceptedHash,expires]))});
 async function remove(id){
  if(!id)return;
  clearTimeout(timers.get(id));timers.delete(id);
  try{await transaction(store=>store.delete(id))}catch{}
 }
 function expire(id,expires){
  clearTimeout(timers.get(id));
  timers.set(id,setTimeout(()=>remove(id),Math.max(0,expires-now())));
 }
 async function clear(){
  stopped=true;
  for(const timer of timers.values())clearTimeout(timer);
  timers.clear();
  try{await transaction(store=>store.clear())}catch{}
 }
 async function save(blob,meta){
  if(!enabled||stopped)return null;
  try{
   const expires=Math.min(now()+DAY,notice.endAt??Infinity);
   const iv=crypto.getRandomValues(new Uint8Array(12));
   // Length-independent delimiter: JSON escapes newlines inside strings.
   const plain=await new Blob([JSON.stringify({meta,type:blob.type}),'\n',blob]).arrayBuffer();
   const data=await crypto.subtle.encrypt(algorithm(iv,expires),await key(),plain);
   if(stopped||expires<=now())return null;
   const id=await transaction(store=>stopped?null:store.add({iv,expires,data}));
   if(stopped||!id)return null;
   expire(id,expires);
   return {id,expires}
  }catch{return null}
 }
 async function restore(){
  if(!enabled||stopped)return null;
  try{
   const ids=await transaction(store=>store.getAllKeys());
   if(!ids.length)return null;
   const secret=await key();
   for(const id of ids){
    if(stopped)return null;
    const row=await transaction(store=>store.get(id));
    if(!row)continue;
    const {iv,expires,data}=row;
    if(!Number.isFinite(expires)||expires<=now()){await remove(id);continue}
    try{
     const bytes=new Uint8Array(await crypto.subtle.decrypt(algorithm(iv,expires),secret,data));
     const index=bytes.indexOf(10);
     if(index<0||index>=bytes.length-1)throw Error();
     const {meta,type}=JSON.parse(new TextDecoder().decode(bytes.subarray(0,index)));
     if(stopped)return null;
     expire(id,expires);
     return {meta,blob:new Blob([bytes.subarray(index+1)],{type}),cached:{id,expires}}
    }catch{
     // Another login, another round or a damaged ciphertext.
     await remove(id)
    }
   }
  }catch{}
  return null
 }
 return {enabled:!!enabled,save,restore,remove,clear}
};
})();
