import { Body, Controller, Get, Param, Post, Query, Req, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type {Request as ExpressRequest,Response} from 'express';
import { tx } from '../../../packages/db/src';
import { audit,bad,one,list,role,uuid, type Actor } from '../../../packages/application/src/staff-base';
import {propose,listProposals} from '../../../packages/application/src/staff-rubric';
import {sendAudio} from './audio-response';
import * as submissions from '../../../packages/application/src/staff-submissions';
import * as editorial from '../../../packages/application/src/staff-editorial';
import * as study from '../../../packages/application/src/staff-research';
import {studyAudio, archivedReport} from '../../../packages/application/src/staff-audio';
import * as ops from '../../../packages/application/src/staff-ops';
import * as personal from '../../../packages/application/src/staff-data';

type Request={user:Actor};
type Data=Record<string,any>;
@Controller()
export class StaffController {
  @Get('ops/meta') meta(@Req() q:Request){return tx(async c=>({people:await ops.roster(c,q.user),questions:await editorial.drafts(c,q.user),role:q.user.role}));}
  @Get('ops/questions') drafts(@Req() q:Request){return tx(c=>editorial.drafts(c,q.user));}
  @Get('ops/questions/:question/submissions') questionSubmissions(
    @Req() q:Request,@Param('question') question:string,@Query('page') page?:string,@Query('pageSize') size?:string,
  ) {return tx(c=>submissions.questionSubmissions(c,q.user,question,page,size));}
  @Get('ops/questions/:question/submissions/:id') questionSubmission(
    @Req() q:Request,@Param('question') question:string,@Param('id') id:string,
  ) {return tx(c=>submissions.questionSubmission(c,q.user,question,id));}
  @Get('ops/questions/:question/submissions/:id/audio') async questionAudio(
    @Req() q:Request & ExpressRequest,@Param('question') question:string,@Param('id') id:string,@Res() res:Response,
  ) {
    const locator=await tx(c=>submissions.questionAudioLocator(c,q.user,question,id));
    const {bytes,type}=await submissions.readQuestionAudio(locator);
    sendAudio(res,bytes,type,q.headers.range);
  }
  @Get('ops/versions/:id') detail(@Req() q:Request,@Param('id') id:string){return tx(c=>editorial.editorialDetail(c,q.user,id));}
  @Post('ops/drafts') save(@Req() q:Request,@Body() b:Data){return tx(c=>editorial.saveDraft(c,q.user,b));}
  @Post('ops/versions/:id/proposals') propose(@Req() q:Request,@Param('id') id:string,@Body() b:Data){return tx(c=>propose(c,q.user,id,b));}
  @Get('ops/versions/:id/proposals') proposals(@Req() q:Request,@Param('id') id:string){return tx(c=>listProposals(c,q.user,id));}
  @Post('ops/versions/:id/assign') assign(@Req() q:Request,@Param('id') id:string,@Body() b:Data){return tx(c=>editorial.assign(c,q.user,id,b));}
  @Post('ops/versions/:id/judge') judge(@Req() q:Request,@Param('id') id:string,@Body() b:Data){return tx(c=>editorial.judge(c,q.user,id,b));}
  @Post('ops/versions/:id/release') release(@Req() q:Request,@Param('id') id:string,@Body() b:Data){return tx(c=>editorial.publication(c,q.user,id,b));}

  @Get('ops/study') cases(@Req() q:Request){return tx(c=>study.studyOverview(c,q.user));}
  @Post('ops/batches') batch(@Req() q:Request,@Body() b:Data){return tx(c=>study.batch(c,q.user,b));}
  @Post('ops/research-consents') grantConsent(@Req() q:Request,@Body() b:Data){return tx(c=>study.subjectConsent(c,q.user,b));}
  @Post('ops/research-consents/revoke') revokeConsent(@Req() q:Request,@Body() b:Data){return tx(c=>personal.changeUse(c,q.user,{...b,action:'revoke'},true));}
  @Post('ops/cases') createCase(@Req() q:Request,@Body() b:Data){return tx(c=>study.createCase(c,q.user,b));}
  @Get('ops/cases/:id') caseInfo(@Req() q:Request,@Param('id') id:string){return tx(c=>study.caseInfo(c,q.user,id));}
  @Post('ops/cases/:id/answers') answer(@Req() q:Request,@Param('id') id:string,@Body() b:Data){return tx(c=>study.linkAnswer(c,q.user,id,b));}
  @Post('ops/cases/:id/observations') note(@Req() q:Request,@Param('id') id:string,@Body() b:Data){return tx(c=>study.studyNote(c,q.user,id,b));}
  @Post('ops/class-recordings') @UseInterceptors(FileInterceptor('audio',{limits:{fileSize:134217728,files:1,fields:8}}))
  recording(@Req() q:Request,@Body() b:Data,@UploadedFile() file:any){return study.importRecording(q.user,b,file);}
  @Post('ops/cases/:id/segments') segment(@Req() q:Request,@Param('id') id:string,@Body() b:Data){return tx(c=>study.classSegment(c,q.user,id,b));}
  @Post('ops/research-runs') schedule(@Req() q:Request,@Body() b:Data){return tx(c=>study.scheduleStudy(c,q.user,b));}
  @Get('ops/research-runs/:id') report(@Req() q:Request,@Param('id') id:string){return tx(c=>study.viewRun(c,q.user,id));}
  @Post('ops/research-runs/:id/vote') vote(@Req() q:Request,@Param('id') id:string,@Body() b:Data){return tx(c=>study.blindVote(c,q.user,id,b));}
  @Get('ops/research-answers/:id/audio') async audio(@Req() q:Request,@Param('id') id:string,@Res({passthrough:true}) res:Response){
    const audio=await studyAudio(q.user,id);res.setHeader('Cache-Control','private, no-store');
    return new StreamableFile(audio.bytes,{type:audio.type,length:audio.bytes.length});
  }
  @Get('ops/research-answers/:id/archive') archive(@Req() q:Request,@Param('id') id:string){return tx(c=>archivedReport(c,q.user,id));}
  @Post('ops/research-answers/:id/transcript') revise(@Req() q:Request,@Param('id') id:string,@Body() b:Data){return tx(c=>study.reviseTranscript(c,q.user,id,b));}

  @Post('feedback') feedback(@Req() q:Request,@Body() b:Data){return tx(c=>ops.feedback(c,q.user,b));}
  @Get('ops/work') work(@Req() q:Request){return tx(c=>ops.workList(c,q.user));}
  @Post('ops/work') createWork(@Req() q:Request,@Body() b:Data){return tx(c=>ops.createWork(c,q.user,b));}
  @Get('ops/work/:id') workDetail(@Req() q:Request,@Param('id') id:string){return tx(c=>ops.workDetail(c,q.user,id));}
  @Post('ops/work/:id/report-notes') reportNote(@Req() q:Request,@Param('id') id:string,@Body() b:Data){return tx(c=>ops.reportNote(c,q.user,id,b));}
  @Post('ops/work/:id/actions') workAction(@Req() q:Request,@Param('id') id:string,@Body() b:Data){return tx(c=>ops.workAction(c,q.user,id,b));}
  @Get('ops/decisions') decisions(@Req() q:Request){role(q.user);return tx(c=>list(c,'SELECT * FROM decisions ORDER BY created_at DESC'));}
  @Post('ops/decisions') decision(@Req() q:Request,@Body() b:Data){return tx(c=>ops.decision(c,q.user,b));}
  @Get('ops/finance') finance(@Req() q:Request){return tx(c=>ops.finance(c,q.user));}
  @Get('ops/finance/recipients') recipients(@Req() q:Request,@Query('q') term?:string,@Query('page') page?:string) {
    return tx(c=>ops.creditRecipients(c,q.user,term,page));
  }
  @Post('ops/finance/grant-batch') grantBatch(@Req() q:Request,@Body() b:Data) {
    return tx(c=>ops.grantBatch(c,q.user,b??{}));
  }
  @Post('ops/finance/:kind') record(@Req() q:Request,@Param('kind') kind:string,@Body() b:Data){return tx(c=>ops.accounting(c,q.user,kind,b));}
  @Post('ops/sessions/:id/retry') retry(@Req() q:Request,@Param('id') id:string,@Body() b:Data){return tx(c=>ops.technicalRetry(c,q.user,id,b));}
  @Get('ops/runtime') runtime(@Req() q:Request){return tx(c=>ops.runtime(c,q.user));}
  @Get('ops/runtime/sessions/:id') runtimeSession(@Req() q:Request,@Param('id') id:string) {
    return tx(c=>ops.runtimeSession(c,q.user,id));
  }
  @Get('ops/export/:kind') async download(@Req() q:Request,@Param('kind') kind:string,@Res() res:Response) {
    const rows=await tx(c=>ops.exportTable(c,q.user,kind));
    const keys=rows.length?Object.keys(rows[0]):[];
    const cell=(x:unknown)=>{let text=x==null?'':typeof x==='object'?JSON.stringify(x):String(x);if(/^[\s]*[=+@\-]/.test(text))text="'"+text;return '"'+text.replace(/"/g,'""')+'"';};
    res.setHeader('Content-Disposition','attachment; filename="meeting-'+kind+'.csv"');res.setHeader('Cache-Control','no-store');res.type('text/csv; charset=utf-8');
    res.send('\uFEFF'+[keys,...rows.map((r:any)=>keys.map(k=>r[k]))].map(row=>row.map(cell).join(',')).join('\r\n'));
  }
  @Get('consents') uses(@Req() q:Request){return tx(c=>personal.personalUses(c,q.user));}
  @Post('consents') use(@Req() q:Request,@Body() b:Data){return tx(c=>personal.changeUse(c,q.user,b));}
  @Post('data-requests') dataRequest(@Req() q:Request,@Body() b:Data){return tx(c=>personal.dataRequest(c,q.user,b));}
  @Get('ops/data-requests') dataRequests(@Req() q:Request){return tx(c=>personal.dataRequests(c,q.user));}
  @Get('ops/data-requests/:id/scope') scope(@Req() q:Request,@Param('id') id:string){return tx(c=>personal.scopeCounts(c,q.user,id));}
  @Post('ops/data-requests/:id/claim') claim(@Req() q:Request,@Param('id') id:string){return tx(c=>personal.claimRequest(c,q.user,id));}
  @Post('ops/data-requests/:id/execute') execute(@Req() q:Request,@Param('id') id:string,@Body() b:Data){return personal.executeData(q.user,id,b);}
  @Post('ops/data-requests/:id/answer') answerInquiry(@Req() q:Request,@Param('id') id:string,@Body() b:Data){return tx(c=>personal.answerInquiry(c,q.user,id,b));}
  @Post('purchase') purchase(){return {state:'unconfigured',message:'本环境尚未配置支付渠道。'};}
}
