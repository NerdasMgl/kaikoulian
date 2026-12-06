'use client';
import Link from 'next/link';
import {useRef, useState} from 'react';
import {stageLabel, type Transcript} from '../../../../packages/contracts/src/client';
import {editorialSectionPath, editorialSubmissionPath} from './routes';
import {Alert, Empty, RecordPage, TextReport, print, studioPath, useLoad, type Row} from './ui';

type SubmissionSummary = {
  id: string;
  candidate: string;
  createdAt: string;
  status: string;
  mode: string | null;
  platform: string | null;
  version: number | string | null;
  source: 'practice' | 'archived_sample';
};
type SubmissionRow = SubmissionSummary & {
  hasAudio: boolean;
  hasTranscript: boolean;
  hasReport: boolean;
};
type SubmissionList = {items: SubmissionRow[]; page: number; pageSize: number; total: number};
type SubmissionDetail = SubmissionSummary & {
  transcript: Omit<Transcript, 'id'> | null;
  report: Row | null;
  audioUrl: string | null;
  audioOffsetMs: number | null;
};
type QuestionContext = {questionId: string; versionId: string; page: number; tick: number};

const sourceLabels: Record<SubmissionSummary['source'], string> = {
  practice: '真实练习', archived_sample: '历史留存',
};
const platformLabels: Record<string, string> = {ios: 'iOS', android: '安卓', web: '网页'};
const transcriptLabels: Record<string, string> = {
  asr: '语音识别', device_asr: '设备转写', staff: '人工校订', archive: '历史留存',
};
const pageSize = 20;
const dateTime = new Intl.DateTimeFormat('zh-CN', {dateStyle:'medium', timeStyle:'short', timeZone:'Asia/Shanghai'});
const completeStates = new Set(['ready','completed','delivered','archived']);
const problemStates = new Set(['failed','retryable_failed','final_failed','receive_failed','input_insufficient','invalid']);

function SubmissionDate({value}: {value:string}) {
  const date=new Date(value);
  return Number.isNaN(date.getTime()) ? <>—</> : <time dateTime={value}>{dateTime.format(date)}</time>;
}

function SubmissionStatus({value}: {value:string}) {
  const label=value==='archived'?'已归档':stageLabel(value);
  const tone=completeStates.has(value)?'complete':problemStates.has(value)?'problem':'pending';
  return <span data-tone={tone} className="ks-submission-status">{label===value?print(value):label}</span>;
}

function Material({label, available}: {label:string; available:boolean}) {
  return <span className="ks-material" data-available={available}>
    {label}<span className="ks-sr-only">{available?'可查看':'暂无'}</span>
  </span>;
}

function versionText(version:SubmissionSummary['version']) {
  return version==null?'—':`V${version}`;
}

function platformText(platform:SubmissionSummary['platform']) {
  return platform?(platformLabels[platform]||print(platform)):'—';
}

function timestamp(seconds:number) {
  const n=Math.floor(seconds);
  return `${Math.floor(n/60)}:${String(n%60).padStart(2,'0')}`;
}

export function QuestionSubmissions({questionId,versionId,page,tick}:QuestionContext) {
  const {data,error}=useLoad<SubmissionList>(`ops/questions/${encodeURIComponent(questionId)}/submissions?page=${page}&pageSize=${pageSize}`,tick);
  const currentPage=data?.page??page;
  const pageCount=data?Math.max(1,Math.ceil(data.total/data.pageSize)):1;
  return <section className="ks-tab-content" aria-labelledby="submissions-title">
    <div className="ks-section-heading">
      <h2 id="submissions-title">考生作答</h2>
      {data&&<span className="ks-note">共 {data.total} 条</span>}
    </div>
    <Alert text={error}/>
    {!data&&!error&&<p role="status">正在读取作答记录…</p>}
    {data&&data.items.length===0&&<Empty>{data.total?'这一页没有作答。':'这道题暂无作答记录。'}</Empty>}
    {!!data?.items.length&&<div className="ks-table ks-submissions-table">
      <table aria-labelledby="submissions-title">
        <thead><tr>
          <th scope="col">考生</th><th scope="col">提交时间</th><th scope="col">来源</th>
          <th scope="col">客户端 / 题目版本</th><th scope="col">状态</th><th scope="col">作答材料</th><th scope="col">操作</th>
        </tr></thead>
        <tbody>{data.items.map(item=><tr key={item.id}>
          <td data-account>{item.candidate||'—'}</td>
          <td><SubmissionDate value={item.createdAt}/></td>
          <td>{sourceLabels[item.source]}</td>
          <td>{platformText(item.platform)} / {versionText(item.version)}</td>
          <td><SubmissionStatus value={item.status}/></td>
          <td><div className="ks-materials">
            <Material label="录音" available={item.hasAudio}/>
            <Material label="转写" available={item.hasTranscript}/>
            <Material label="报告" available={item.hasReport}/>
          </div></td>
          <td><Link className="ks-table-action" href={editorialSubmissionPath(versionId,item.id,currentPage)}
            aria-label={`查看 ${item.candidate} 的作答`}>查看作答</Link></td>
        </tr>)}</tbody>
      </table>
    </div>}
    {data&&(pageCount>1||currentPage>1)&&<nav aria-label="考生作答分页" className="ks-submissions-pagination">
      <span className="ks-note">第 {currentPage} / {pageCount} 页</span>
      {currentPage>1&&<Link className="ks-link" href={editorialSectionPath(versionId,'submissions',Math.min(pageCount,currentPage-1))} scroll={false}>上一页</Link>}
      {currentPage<pageCount&&<Link className="ks-link" href={editorialSectionPath(versionId,'submissions',currentPage+1)} scroll={false}>下一页</Link>}
    </nav>}
  </section>;
}

export function SubmissionPage({questionId,versionId,page,tick,submissionId,questionTitle}:QuestionContext & {
  submissionId: string; questionTitle: string;
}) {
  const {data,error}=useLoad<SubmissionDetail>(`ops/questions/${encodeURIComponent(questionId)}/submissions/${submissionId}`,tick);
  const audio=useRef<HTMLAudioElement>(null);
  const [audioError,setAudioError]=useState(false);
  const modelName=data?.report?.provenance?.model??data?.report?.model;
  const transcriptSource=data?.transcript?.source;
  const timedSegments=data?.transcript?.segments?.filter(segment=>Number.isFinite(segment.startMs)&&Number.isFinite(segment.endMs));
  function playFrom(seconds:number) {
    const element=audio.current;
    if(!element)return;
    setAudioError(false);
    element.currentTime=seconds;
    void element.play().catch(()=>setAudioError(true));
  }
  return <RecordPage title="考生作答详情" back={editorialSectionPath(versionId,'submissions',page)} backLabel="返回考生作答"
    loading={!data} error={error}>
    {data&&<>
      <section className="ks-card ks-submission-overview" aria-label="作答信息">
        <div className="ks-section-heading"><h2>{questionTitle}</h2><SubmissionStatus value={data.status}/></div>
        <dl className="ks-submission-meta">
          <div><dt>考生</dt><dd data-account>{data.candidate||'—'}</dd></div>
          <div><dt>提交时间</dt><dd><SubmissionDate value={data.createdAt}/></dd></div>
          <div><dt>来源</dt><dd>{sourceLabels[data.source]}</dd></div>
          <div><dt>练习模式</dt><dd>{print(data.mode)}</dd></div>
          <div><dt>客户端</dt><dd>{platformText(data.platform)}</dd></div>
          <div><dt>作答时题目版本</dt><dd>{versionText(data.version)}</dd></div>
        </dl>
      </section>
      <section className="ks-card ks-submission-panel" aria-labelledby="audio-title">
        <h2 id="audio-title">原始录音</h2>
        {data.audioUrl?<>
          <audio id="submission-audio" aria-label="播放原始录音" ref={audio} key={tick} controls preload="none" src={studioPath(data.audioUrl)}
            onLoadStart={()=>setAudioError(false)} onError={()=>setAudioError(true)}/>
          <Alert text={audioError?'录音暂时无法播放。请刷新后重试。':undefined}/>
        </>:<Empty>暂无可播放的录音。</Empty>}
      </section>
      <section className="ks-card ks-submission-panel" aria-labelledby="transcript-title">
        <div className="ks-section-heading">
          <h2 id="transcript-title">作答转写</h2>
          {transcriptSource&&<span className="ks-note">{transcriptLabels[transcriptSource]||print(transcriptSource)}</span>}
        </div>
        {data.transcript?.text?<p className="ks-transcript">{data.transcript.text}</p>:<Empty>暂无转写。</Empty>}
        {!!timedSegments?.length&&<details className="ks-transcript-segments">
          <summary>查看分段转写</summary>
          <ol>{timedSegments.map((segment,index)=>{
            const offset=data.audioOffsetMs??0;
            const time=Math.max(0,segment.startMs-offset)/1000;
            const label=timestamp(time);
            return <li key={`${segment.startMs}-${index}`}>
              {data.audioUrl?<button type="button" className="ks-segment-time" aria-controls="submission-audio"
                aria-label={`从 ${label} 播放录音`} onClick={()=>playFrom(time)}>{label}</button>:<span>{label}</span>}
              <span>{segment.text}</span>
            </li>;
          })}</ol>
        </details>}
      </section>
      <section className="ks-card ks-submission-panel" aria-labelledby="report-title">
        <div className="ks-section-heading">
          <h2 id="report-title">模型点评报告</h2>
          {typeof modelName==='string'&&<span className="ks-note">{modelName}</span>}
        </div>
        <TextReport report={data.report}/>
      </section>
    </>}
  </RecordPage>;
}
