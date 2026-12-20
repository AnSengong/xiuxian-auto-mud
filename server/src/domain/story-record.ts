import { CHAPTER2_STORY_PACK as pack } from './data/chapter2-story-pack.ts';
import { STORY_INVESTIGATIONS } from './data/story-investigations.ts';
import { receiptEvidenceValid, type ReceiptEvidence } from './chapter-coupling-record.ts';
export interface StoryInvestigation { realmId:string; runId:string; node:number; loc:string; at:number }
export interface StoryMaintenance { ruleInstanceId:string; loc:string; at:number }
export interface StoryWitness { eventId:number; npcId:string; subjectId:string; loc:string }
export interface StoryAccount { packId: string; packVersion: number; history: Record<string, string>; receiptEvidence?:ReceiptEvidence; sources?:Record<string,number>; witnesses?:Record<string,StoryWitness>; maintenance?:StoryMaintenance; investigations?:Record<string,StoryInvestigation> }
export interface StoryRecord { version: 1; ownerId: string; accounts: Record<string, StoryAccount>; blocked?: true }
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v));
const own=(v:Record<string,unknown>,k:string)=>Object.hasOwn(v,k)?v[k]:undefined;
const id=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,120}$/.test(v);
const sealed=():StoryRecord=>({version:1,ownerId:'',accounts:{},blocked:true});
/** Missing old saves are empty. Present malformed ledgers seal, never silently replay a choice. */
export function parseStoryRecord(raw:unknown):StoryRecord|undefined {
 if(raw===undefined)return;
 if(!obj(raw)||own(raw,'version')!==1||!id(own(raw,'ownerId'))||own(raw,'blocked')!==undefined)return sealed();
 const accounts=own(raw,'accounts');if(!obj(accounts)||Object.keys(accounts).length>32)return sealed();
 const out:StoryRecord={version:1,ownerId:raw.ownerId as string,accounts:{}};
 for(const [sid,a] of Object.entries(accounts)){
  if(!id(sid)||!obj(a)||own(a,'packId')!==pack.id||own(a,'packVersion')!==pack.version)return sealed();
  const history=own(a,'history');if(!obj(history)||Object.keys(history).length>pack.events.length)return sealed();
  const clean:Record<string,string>={};
  for(const [event,choice] of Object.entries(history)){
   const e=pack.events.find(e=>e.id===event);if(!e||typeof choice!=='string'||!e.choices.some(c=>c.id===choice))return sealed();
   clean[event]=choice;
  }
  const receiptEvidence=own(a,'receiptEvidence');
  if(receiptEvidence!==undefined&&(!Object.hasOwn(clean,'mixed_cargo')||!receiptEvidenceValid(receiptEvidence,sid)))return sealed();
  const sources=own(a,'sources');
  if(sources!==undefined&&(!obj(sources)||Object.entries(sources).some(([key,value])=>!Object.hasOwn(clean,key)||!Number.isSafeInteger(value)||Number(value)<1)))return sealed();
  const witnesses=own(a,'witnesses');
  if(witnesses!==undefined&&(!obj(witnesses)||!obj(sources)||Object.entries(witnesses).some(([key,v])=>!Object.hasOwn(clean,key)||!obj(v)||v.eventId!==sources[key]||!id(v.npcId)||!id(v.subjectId)||!id(v.loc))))return sealed();
  const maintenance=own(a,'maintenance');
  if(maintenance!==undefined&&(!obj(maintenance)||typeof maintenance.ruleInstanceId!=='string'||!/^seal:[a-zA-Z0-9_-]{1,120}:cleanup:\d+:\d+$/.test(maintenance.ruleInstanceId)||typeof maintenance.loc!=='string'||!id(maintenance.loc)||!Number.isSafeInteger(maintenance.at)||Number(maintenance.at)<0))return sealed();
  const investigations=own(a,'investigations');
  if(investigations!==undefined){
   if(!obj(investigations)||Object.keys(investigations).length>Object.keys(STORY_INVESTIGATIONS).length)return sealed();
   for(const [key,v]of Object.entries(investigations)){
    const definition=STORY_INVESTIGATIONS[key as keyof typeof STORY_INVESTIGATIONS];
    if(!definition||!obj(v)||v.realmId!==definition.realm||!id(v.runId)||!id(v.loc)||!Number.isSafeInteger(v.node)||Number(v.node)<0||Number(v.node)>7||!Number.isSafeInteger(v.at)||Number(v.at)<0)return sealed();
   }
  }
  out.accounts[sid]={packId:pack.id,packVersion:pack.version,history:clean,...(sources===undefined?{}:{sources:sources as Record<string,number>}),...(witnesses===undefined?{}:{witnesses:witnesses as unknown as Record<string,StoryWitness>}),...(investigations===undefined?{}:{investigations:investigations as Record<string,StoryInvestigation>}),...(maintenance===undefined?{}:{maintenance:maintenance as unknown as StoryMaintenance})};
  if(receiptEvidence!==undefined)out.accounts[sid]!.receiptEvidence=structuredClone(receiptEvidence as ReceiptEvidence);
 }
 return out;
}
