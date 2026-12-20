import { SECTS } from './data/sects.ts';
import { SECT_RUMOR_TEMPLATES, type SectRumorKind, type SectRumorProfile } from './data/sect-rumor.ts';
import { hashSeed, worldSeedOf } from './store.ts';
import { markMetaChanged } from './persistence-change.ts';
import type { GameEvent,WorldState } from './types.ts';
export const SECT_RUMOR_META_KEY='sect_rumor_accounts';
export interface SectRumorEffect {id:string;kind:SectRumorKind;startDay:number;endDay:number;factor:number;reason:string;createdTick?:number;eventId?:number}
export interface SectRumorAccounts {version:1;sects:Record<string,{throughDay:number;effects:SectRumorEffect[]}>}
/** Batch-only ownership contract stays in this module; consumers use its reader. */
export type SectRumorEvent=GameEvent & {sectRumor?:{sectId:string;instanceId:string;kind:SectRumorKind;day:number;tick:number}};
export function sectRumorMarkerOf(event:GameEvent) {
 const m=(event as SectRumorEvent).sectRumor;
 return m&&typeof m.sectId==='string'&&typeof m.instanceId==='string'&&kindOk(m.kind)&&dayOk(m.day)&&dayOk(m.tick)?m:undefined;
}
/* 闭集以事由模板表为准：加一类风声 = 在 data/sect-rumor 加类型 + 模板 + 在 sect-world-effects 接消费者，这里不用改 */
const kindOk=(v:unknown):v is SectRumorKind=>typeof v==='string'&&Object.hasOwn(SECT_RUMOR_TEMPLATES,v);
const dayOk=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
export function validSectRumorProfile(p:SectRumorProfile|undefined):p is SectRumorProfile {
 return !!p&&Number.isFinite(p.chance)&&p.chance>=0&&p.chance<=1&&p.entries.length>0
 &&new Set(p.entries.map(e=>e.kind)).size===p.entries.length
 &&p.entries.every(e=>kindOk(e.kind)&&dayOk(e.days)&&e.days>0&&Number.isFinite(e.factor)&&e.factor>0);
}
/** Strict storage parser, independent of current registration; dormant accounts survive config removal. */
export function parseSectRumorAccounts(raw:string):SectRumorAccounts|undefined {
 try{const v=JSON.parse(raw);if(v?.version!==1||!v.sects||typeof v.sects!=='object'||Array.isArray(v.sects))return;
  for(const [sid,a]of Object.entries(v.sects) as [string,any][]){
   if(!/^[a-z][a-z0-9_-]{0,79}$/i.test(sid)||!dayOk(a?.throughDay)||!Array.isArray(a.effects)||a.effects.length>2)return;
   const seen=new Set();for(const e of a.effects){if(!kindOk(e?.kind)||seen.has(e.kind)||!dayOk(e.startDay)||!dayOk(e.endDay)
    ||e.endDay<=e.startDay||e.startDay>a.throughDay||e.endDay<=a.throughDay||e.id!==`${sid}:${e.startDay}:${e.kind}`
    ||(e.createdTick!==undefined&&(!Number.isSafeInteger(e.createdTick)||e.createdTick<0))
    ||(e.eventId!==undefined&&(!Number.isSafeInteger(e.eventId)||e.eventId<=0))||!Number.isFinite(e.factor)||e.factor<=0||typeof e.reason!=='string'||Array.from(e.reason).length>30||!e.reason.length)return;seen.add(e.kind);}
  }return v;
 }catch{return;}
}
/** Read-only consumer contract. Exclusive expiry; absent/unapproved configuration has neutral effect. */
export function sectRumorEffectsOf(w:WorldState,sectId:string):readonly SectRumorEffect[] {
 if(!validSectRumorProfile(SECTS[sectId]?.rumors))return [];
 return (w.sectRumors?.sects[sectId]?.effects ?? []).filter(e=>e.startDay<=w.day&&w.day<e.endDay).map(e=>({...e}));
}
export function sectRumorFactorOf(w:WorldState,sectId:string,kind:SectRumorKind):number {
 return sectRumorEffectsOf(w,sectId).find(e=>e.kind===kind)?.factor ?? 1;
}
/** World-clock producer. Every evaluated day is durable, including misses; no reroll on look/restart. */
export function tickSectRumors(w:WorldState,events:GameEvent[]):void {
 if(!dayOk(w.day))return;
 for(const c of Object.values(SECTS)){
  const p=c.rumors;if(!validSectRumorProfile(p))continue;
  const ledger=w.sectRumors ?? (w.sectRumors={version:1,sects:{}});
  const a=ledger.sects[c.id] ?? (ledger.sects[c.id]={throughDay:Math.max(0,w.day-1),effects:[]});
  if(a.throughDay>=w.day)continue;
  for(let day=a.throughDay+1;day<=w.day;day++){
   a.effects=a.effects.filter(e=>day<e.endDay);
   const h=hashSeed(worldSeedOf(w),'sect_rumor',c.id,day);
   if(h/4294967296<p.chance){
    const choice=p.entries[hashSeed(h,'choice')%p.entries.length]!;
    if(!a.effects.some(e=>e.kind===choice.kind)&&Number.isSafeInteger(day+choice.days)){
     const pool=SECT_RUMOR_TEMPLATES[choice.kind],reason=pool[hashSeed(h,'reason')%pool.length]!;
     a.effects.push({id:`${c.id}:${day}:${choice.kind}`,kind:choice.kind,startDay:day,endDay:day+choice.days,factor:choice.factor,reason,createdTick:w.tick});
     // Missed historical days settle effects without presenting an already expired rumor.
     if(day===w.day)events.push({t:'sys',text:c.name+'传来风声：'+reason,loc:c.departments.office,audience:'scene',knowledgeSource:'world_daily',sectRumor:{sectId:c.id,instanceId:`${c.id}:${day}:${choice.kind}`,kind:choice.kind,day,tick:w.tick}} as SectRumorEvent);
    }
   }
   a.throughDay=day;
  }
  markMetaChanged(w,'sectRumors');
 }
}

/** Same cause, three bounded wordings. AI cannot select another cause from the pool. */
export function sectRumorReasonCandidates(effect:SectRumorEffect):readonly string[] {
 const pool=SECT_RUMOR_TEMPLATES[effect.kind],i=pool.indexOf(effect.reason);
 return i<0?[]:pool.slice(Math.floor(i/3)*3,Math.floor(i/3)*3+3);
}
export function sectRumorEventMatches(w:WorldState,event:GameEvent) {
 const m=sectRumorMarkerOf(event);if(!m)return undefined;
 const c=SECTS[m.sectId],effect=sectRumorEffectsOf(w,m.sectId).find(e=>e.id===m.instanceId);
 if(!c||!effect||effect.kind!==m.kind||effect.startDay!==m.day||effect.createdTick!==m.tick
  ||event.t!=='sys'||event.text!==c.name+'传来风声：'+effect.reason||event.loc!==c.departments.office
  ||event.audience!=='scene'||event.actor||event.npcId||event.speaker)return undefined;
 return {sect:c,effect};
}
/** Production append's actual IDs anchor a fresh rule instance. */
export function linkSectRumorEvents(w:WorldState,events:readonly GameEvent[],ids:readonly number[]):void {
 if(events.length!==ids.length)return;
 events.forEach((event,i)=>{
  const m=sectRumorMarkerOf(event),match=sectRumorEventMatches(w,event),id=ids[i];
  if(!m||!match||!Number.isSafeInteger(id)||id!<=0||m.tick!==w.tick||match.effect.eventId!==undefined)return;
  const effect=w.sectRumors!.sects[m.sectId]!.effects.find(e=>e.id===m.instanceId)!;
  effect.eventId=id;markMetaChanged(w,'sectRumors');
 });
}
