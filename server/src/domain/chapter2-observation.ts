/** C2-74 bounded rule timestamps; never player speech or story choices. */
import type { Player, WorldState } from './types.ts';
import { selectedSectId } from './sect-account.ts';
import { sectRankOf } from './sect-membership.ts';
import { chapter2ProgressFacts } from './chapter2-story.ts';
export const C2_MILESTONES = ['admitted','outer',...Array.from({length:9},(_,i)=>`realm_${i+1}`),...Array.from({length:10},(_,i)=>`story_${i+1}`)] as readonly string[];
export interface C2Mark { seenAt:number; reachedAt:number|null }
export interface C2Observation { version:1; ownerId:string; sects:Record<string,{firstAt:number;lastAt:number;marks:Record<string,C2Mark>}> }
const obj=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const ms=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
export function parseC2Observation(x:unknown):C2Observation|undefined {
 if(!obj(x)||x.version!==1||typeof x.ownerId!=='string'||!x.ownerId||!obj(x.sects)||Object.keys(x.sects).length>32)return;
 const out:C2Observation={version:1,ownerId:x.ownerId,sects:{}};
 for(const [sid,s]of Object.entries(x.sects)) {
  if(!/^[a-zA-Z0-9_-]{1,120}$/.test(sid)||!obj(s)||!ms(s.firstAt)||!ms(s.lastAt)||s.lastAt<s.firstAt||!obj(s.marks))return;
  const marks:Record<string,C2Mark>={};
  for(const [key,m]of Object.entries(s.marks)) {
   if(!C2_MILESTONES.includes(key)||!obj(m)||!ms(m.seenAt)||m.seenAt<s.firstAt||m.seenAt>s.lastAt||!(m.reachedAt===null||ms(m.reachedAt)&&m.reachedAt===m.seenAt))return;
   marks[key]={seenAt:m.seenAt,reachedAt:m.reachedAt};
  }
  out.sects[sid]={firstAt:s.firstAt,lastAt:s.lastAt,marks};
 }
 return out;
}
export function c2ProgressSnapshot(w:WorldState,p:Player) {
 const sid=selectedSectId(p),rank=sectRankOf(p),keys:string[]=[];
 if(rank)keys.push('admitted');if(rank==='outer')keys.push('outer');
 for(let r=1;r<=Math.min(9,p.realm);r++)keys.push(`realm_${r}`);
 if(rank)for(const stage of chapter2ProgressFacts(w,p))keys.push(`story_${stage}`);
 return {sid,member:!!rank,keys};
}
/** Only successful timed actions record; immutable first marks; clock rollback is ignored. */
export function observeC2Progress(p:Player,before:ReturnType<typeof c2ProgressSnapshot>,after:ReturnType<typeof c2ProgressSnapshot>,now:number|undefined):void {
 if(!ms(now)||!after.member)return;
 const raw=p.flags.chapter2?.observation,record=parseC2Observation(raw);
 if(raw!==undefined&&(!record||record.ownerId!==p.id))return;
 const out=record??{version:1 as const,ownerId:p.id,sects:{}};
 const prev=out.sects[after.sid];if(prev&&now<prev.lastAt)return;
  if(!prev&&Object.keys(out.sects).length>=32)return;
 const s=prev??{firstAt:now,lastAt:now,marks:{} as Record<string,C2Mark>};s.lastAt=now;
 for(const key of after.keys)if(!s.marks[key])s.marks[key]={seenAt:now,reachedAt:before.sid===after.sid&&!before.keys.includes(key)?now:null};
 out.sects[after.sid]=s;(p.flags.chapter2??={}).observation=out;
}
