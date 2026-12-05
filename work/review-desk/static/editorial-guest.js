import {openEditorial} from './editorial-ui.js';
const base=new URL('../',import.meta.url);
const qid=Number(location.pathname.split('/').pop());
const api=async(path,options={})=>{
  const response=await fetch(new URL(path,base),{...options,credentials:'same-origin'});
  const data=await response.json();
  if(!response.ok) throw new Error(data.error || '请重试');
  return data;
};
const room=openEditorial(document.querySelector('#rb-screen'),{api,qid});
window.addEventListener('beforeunload',e=>{if(room.busy()||room.dirty()){e.preventDefault();e.returnValue='';}});
