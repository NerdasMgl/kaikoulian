import type { PoolClient } from 'pg';
import { HttpError } from './core';
import { randomUUID } from 'node:crypto';

export type Actor = {id:string; deviceId:string; role:string; simulated:boolean};
export type Body = Record<string, any>;
export type Db = PoolClient;
export const internal = ['pm','cto','ops','teacher1','teacher2'];
export const managers = ['pm','ops'];
export const teachers = ['teacher1','teacher2'];
export function role(u:Actor, allowed:string[] = internal) {
  if (!allowed.includes(u.role)) throw new HttpError(403,'当前身份无权操作这份记录。');
}
export function bad(message:string):never { throw new HttpError(400,message); }
export function conflict(message:string):never { throw new HttpError(409,message); }
export function missing():never { throw new HttpError(404,'未找到可访问的记录。'); }
export function val(raw:unknown,title:string,max=12000):string {
  if(typeof raw!=='string'||!raw.trim()||raw.trim().length>max) bad('请检查'+title+'。');
  return (raw as string).trim();
}
export function opt(raw:unknown,max=12000):string|null {
  if (raw===undefined||raw===null||raw==='') return null;
  if(typeof raw!=='string'||raw.length>max) bad('文字格式或长度不正确。');
  return raw.trim()||null;
}
export function uuid(raw:unknown,title='记录编号'):string {
  const id=val(raw,title,36);
  if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) bad(title+'格式不正确。');
  return id;
}
export const uid=(v:unknown)=>v ? uuid(v) : null;
export function option(v:unknown,allowed:string[],title:string):string {
  const selected=val(v,title,120); if(!allowed.includes(selected)) bad('请选择'+title+'。'); return selected;
}
export function day(v:unknown) {
  const value=val(v,'日期',10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value) bad('日期无效。');
  return value;
}
export function integer(v:unknown,name:string,low:number,high:number) {
  const n=Number(v); if(!Number.isInteger(n)||n<low||n>high) bad(name+'超出范围。'); return n;
}
export function json(v:unknown){return JSON.stringify(v);}
export async function one(c:Db,sql:string,params:any[]=[]) {
  const result=await c.query(sql,params); if(!result.rows[0]) missing(); return result.rows[0];
}
export async function list(c:Db,sql:string,params:any[]=[]) {return (await c.query(sql,params)).rows;}
export async function audit(c:Db,u:Actor,operation:string,id:string,details:Body={}) {
  await c.query('INSERT INTO staff_audit(actor_id,event,entity_id,details) VALUES($1,$2,$3,$4)',[u.id,operation,id,json(details)]);
}
export const meeting=()=>process.env.MEETING_ENV==='meeting';
export const newId=()=>randomUUID();
export const eligibleCase=(alias='c')=>`(${alias}.simulated OR EXISTS (SELECT 1 FROM consent_records co WHERE co.id=${alias}.consent_id AND co.purpose='research' AND co.revoked_at IS NULL))`;
export async function accessibleCase(c:Db,u:Actor,id:string,lock=false) {
  role(u);
  return one(c,`SELECT c.* FROM research_cases c WHERE c.id=$1 AND ${eligibleCase()} AND
    ($2=ANY(ARRAY['pm','ops','cto']) OR EXISTS (SELECT 1 FROM research_answers a JOIN review_assignments r ON r.version_id=a.version_id
      WHERE a.case_id=c.id AND r.teacher_id=$3) OR EXISTS(SELECT 1 FROM research_runs u JOIN research_answers a ON a.id=u.answer_id
      JOIN review_assignments r ON r.version_id=u.version_id WHERE a.case_id=c.id AND r.teacher_id=$3)) ${lock?'FOR UPDATE OF c':''}`,[uuid(id),u.role,u.id]);
}
