import {createRecorder} from './expert.js';

const el = id => document.getElementById(id);
const form = el('feedback'), mic = el('mic'), cancel = el('cancel'), speech = el('speech');
const text = el('text'), status = el('status'), submit = el('submit'), take = el('take'), preview = el('preview');
const token = location.hash.slice(1);
let kind, voiceUrl, takeGeneration = 0, transcribing = false, recording = false, submitting = false, dispose;

async function api(suffix='', options={}) {
  const headers = new Headers(options.headers);
  headers.set('Authorization','Feedback '+token);
  const response = await fetch('./api/feedback-entry'+suffix,{...options,headers,credentials:'omit',cache:'no-store'});
  const result = await response.json().catch(()=>({}));
  if (!response.ok) throw Error(result.error || '这次未能完成，请稍后重试。');
  return result;
}

function sync() {
  submit.disabled = transcribing || recording || submitting;
  cancel.hidden = !recording;
}

function clearTake() {
  takeGeneration++;
  transcribing = false;
  if (voiceUrl) URL.revokeObjectURL(voiceUrl);
  voiceUrl = null;
  preview.removeAttribute('src'); preview.load(); take.hidden = true;
  sync();
}

function finished() {
  dispose?.(); clearTake(); form.hidden = true;
  el('title').textContent='反馈已收到';
  el('context').textContent='谢谢，你可以关闭这个页面了。';
  status.textContent='';
}

async function receive(blob,name) {
  clearTake();
  const generation = takeGeneration;
  voiceUrl = URL.createObjectURL(blob); preview.src = voiceUrl; take.hidden = false;
  transcribing = true; mic.disabled = true; sync();
  speech.textContent='正在把录音转成文字…';
  const body = new FormData(); body.set('audio',blob,name);
  try {
    const data = await api('/transcription',{method:'POST',body});
    if (generation!==takeGeneration) return;
    const result = [text.value.trimEnd(), data.text].filter(Boolean).join('\n');
    text.value=result;
    speech.textContent='请核对转写，再提交下面的文字。';
    if (result.length>4000) speech.textContent+=' 请将文字整理到 4000 字以内。';
  } catch (error) {
    if (generation===takeGeneration) speech.textContent=(error.message || '暂时无法转写。')+' 可以试听后直接打字。';
  } finally {
    if (generation===takeGeneration) { transcribing=false; mic.disabled=false; sync(); }
  }
}

el('clear').addEventListener('click',()=>{
  clearTake(); mic.disabled=false; speech.textContent='录音已移除，可继续编辑文字。';
});
form.addEventListener('submit',async event=>{
  event.preventDefault();
  if (submit.disabled) return;
  if (!text.value.trim() || text.value.length>4000) { status.textContent='请填写 1 到 4000 字的反馈。'; return; }
  const data={text:text.value};
  if (kind==='feature') data.feature=el('feature').value.trim();
  submitting=true; sync(); mic.disabled=true; text.readOnly=true;
  status.textContent='正在提交…';
  try {
    await api('',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    finished();
  } catch (error) { status.textContent=error.message+' 可以再次提交。'; }
  finally { submitting=false; sync(); mic.disabled=Boolean(mic.dataset.unavailable); text.readOnly=false; }
});
async function open() {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw Error('请使用老师发来的完整反馈链接。');
  const context=await api();
  if (context.submitted) return finished();
  kind=context.kind;
  el('title').textContent=kind==='review'?'这份点评怎么样？':'给开口练提建议';
  el('context').textContent=kind==='review'?context.title || '本次练习':'';
  el('feature-field').hidden=kind!=='feature'; el('feature').required=kind==='feature';
  form.hidden=false; status.textContent='';
  dispose=createRecorder({toggle:mic,cancel,status:speech,active:()=>!form.hidden,
    name:'考生意见',onBusy:v=>{recording=v;sync();}, onError:m=>{speech.textContent=m+' 可以直接打字。';},
    onCancel:()=>{speech.textContent='已取消这次录音。';}, receive});
  if (mic.disabled) { mic.dataset.unavailable='1'; speech.textContent='当前浏览器无法录音，可以直接填写反馈文字。'; }
}
open().catch(error=>{status.textContent=error.message;});
window.addEventListener('pagehide',event=>{
  // A page restored from the mobile browser's back/forward cache keeps its controls and draft.
  if (!event.persisted) { dispose?.(); clearTake(); }
});
