/** Mentor life contracts and pure planning. No DB, movement, rewards, AI text or Player writes. */
import {createHash} from 'node:crypto';
import type {NpcPersonality} from './types.ts';
import {asPersonality} from './data/persona.ts';
import type {SectConfig} from './data/sects.ts';
import type {MentorProfile} from './ch3-mentor-profile.ts';
import {mentorProfileRef,mentorCanonical,parseMentorProfile} from './ch3-mentor-profile.ts';
import {MENTOR_LIFE_TEMPLATES,mentorPairStance,type MentorStance} from './data/ch3-mentor-life.ts';
import {mentorViewReadPair} from './ch3-mentor-view-read.ts';
const hash=(x:unknown)=>createHash('sha256').update(mentorCanonical(x)).digest('hex');
const uint=(x:unknown):x is number=>Number.isSafeInteger(x)&&Number(x)>=0;
const object=(x:unknown):x is Record<string,any>=>!!x&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
const exact=(x:unknown,keys:string[])=>object(x)&&Reflect.ownKeys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k)&&!!Object.getOwnPropertyDescriptor(x,k)&&'value'in Object.getOwnPropertyDescriptor(x,k)!);
const dense=(x:unknown,max:number):x is unknown[]=>Array.isArray(x)&&x.length<=max&&Reflect.ownKeys(x).length===x.length+1&&Array.from({length:x.length},(_,i)=>Object.getOwnPropertyDescriptor(x,String(i))).every(d=>!!d&&'value'in d);
const id=(x:unknown):x is string=>typeof x==='string'&&/^[a-z][a-z0-9_-]{0,95}$/.test(x)&&!['__proto__','constructor','prototype'].includes(x);
export interface MentorLifeProfile {version:1;npcId:string;sectId:string;profileRef:string;personalityRef:string;personality:NpcPersonality;route:MentorProfile['binding']['route'];home:string;allowedLocations:string[];stance:string;principles:string[];goal:string;taskKey:'garden'|'mine'|'forge';taskPlace:string;office:string;}
export function createMentorLifeProfile(raw:MentorProfile,c:SectConfig,personality:Readonly<NpcPersonality>):MentorLifeProfile {
 const p=parseMentorProfile(raw), persona=asPersonality(personality);if(!p||p.sectId!==c.id||!persona)throw Error('invalid_mentor_life_identity');
 const binding=c.mentors?.members.find(b=>b.npcId===p.binding.npcId);
 if(!binding||binding.slot!==p.binding.slot||binding.route!==p.binding.route||c.departments[binding.department]!==p.home)throw Error('invalid_mentor_life_binding');
 const t=MENTOR_LIFE_TEMPLATES[p.binding.route];const sites=[p.home,c.departments.office,c.departments[t.visit]];if(sites.some(id=>!c.locations[id]))throw Error('invalid_mentor_life_places');
 // Intermediate sect locations are allowed; never borrow another sect's path or department.
 const allowedLocations=Object.keys(c.locations).sort();
 return {version:1,npcId:p.binding.npcId,sectId:c.id,profileRef:mentorProfileRef(p),personalityRef:'personality:v1:'+hash(persona),personality:persona,route:p.binding.route,home:p.home,allowedLocations,stance:t.stance,principles:[...t.principles],goal:t.goal,taskKey:t.taskKey,taskPlace:c.departments[t.visit],office:c.departments.office};
}
export function parseMentorLifeProfile(raw:unknown):MentorLifeProfile|null {
 return mentorViewReadPair('parseMentorLifeProfile',raw,()=>{
  const parsed=readMentorLifeProfile(raw);
  if(parsed)mentorViewReadPair('parseMentorLifeProfile',parsed,()=>parsed);
  return parsed;
 });
}
function readMentorLifeProfile(raw:unknown):MentorLifeProfile|null {
 const keys=['version','npcId','sectId','profileRef','personalityRef','personality','route','home','allowedLocations','stance','principles','goal','taskKey','taskPlace','office'];
 if(!exact(raw,keys))return null;const x=raw as MentorLifeProfile;
 if(x.version!==1||![x.npcId,x.sectId,x.home,x.taskPlace,x.office].every(id)||!/^profile:v1:[a-f0-9]{64}$/.test(x.profileRef)||!/^personality:v1:[a-f0-9]{64}$/.test(x.personalityRef)||!Object.hasOwn(MENTOR_LIFE_TEMPLATES,x.route))return null;
 const persona=asPersonality(x.personality);if(!persona||mentorCanonical(persona)!==mentorCanonical(x.personality)||x.personalityRef!=='personality:v1:'+hash(persona))return null;
 const t=MENTOR_LIFE_TEMPLATES[x.route];if(x.stance!==t.stance||x.goal!==t.goal||x.taskKey!==t.taskKey||!dense(x.principles,10)||JSON.stringify(x.principles)!==JSON.stringify(t.principles)||!dense(x.allowedLocations,200)||!x.allowedLocations.length||!x.allowedLocations.every(id)||new Set(x.allowedLocations).size!==x.allowedLocations.length||![x.home,x.taskPlace,x.office].every(id=>x.allowedLocations.includes(id)))return null;
 return structuredClone(x);
}
export interface MentorPair {a:string;b:string;sectId:string;stance:MentorStance;topic:string;}
export function mentorPairs(profiles:readonly MentorLifeProfile[]):MentorPair[] {
 if(new Set(profiles.map(p=>p.npcId)).size!==profiles.length||profiles.some(p=>!parseMentorLifeProfile(p)))throw Error('invalid_mentor_life_roster');
 const sorted=[...profiles].sort((a,b)=>a.npcId.localeCompare(b.npcId));
 const result:MentorPair[]=[];for(let i=0;i<sorted.length;i++)for(let j=i+1;j<sorted.length;j++){const a=sorted[i]!,b=sorted[j]!;if(a.sectId!==b.sectId)continue;result.push({a:a.npcId,b:b.npcId,sectId:a.sectId,...mentorPairStance(a.route,b.route)});}return result;
}
export interface MentorPublicFact {eventId:number;sectId:string;location:string;kind:'task_need'|'task_completed'|'practice_review';tick:number;audience:'public';knownBy:readonly string[];}
export interface MentorLifeContext {tick:number;day:number;hour:number;at:string;enabled:boolean;available:boolean;interacting:boolean;escorted:boolean;onDuty:boolean;asleep:boolean;headingHome:boolean;departed:boolean;facts:readonly MentorPublicFact[];teachingReturn?:boolean;}
export type MentorLifePlan={kind:'stay';reason:string;activity:string;stateHash:string}|{kind:'move_to';target:string;reason:string;activity:string;stateHash:string;sourceEventId?:number};
function validContext(x:MentorLifeContext):boolean {
 return !!x&&[x.tick,x.day,x.hour].every(uint)&&x.hour<=11&&id(x.at)&&dense(x.facts,200)&&(x.teachingReturn===undefined||typeof x.teachingReturn==='boolean')&&
 ['enabled','available','interacting','escorted','onDuty','asleep','headingHome','departed'].every(k=>typeof (x as any)[k]==='boolean');
}
function validFact(f:MentorPublicFact,p:MentorLifeProfile,x:MentorLifeContext):boolean {
 return exact(f,['eventId','sectId','location','kind','tick','audience','knownBy'])&&uint(f.eventId)&&f.eventId>0&&f.sectId===p.sectId&&p.allowedLocations.includes(f.location)&&['task_need','task_completed','practice_review'].includes(f.kind)&&uint(f.tick)&&f.tick<=x.tick&&x.tick-f.tick<=12&&f.audience==='public'&&dense(f.knownBy,200)&&f.knownBy.every(id)&&new Set(f.knownBy).size===f.knownBy.length&&f.knownBy.includes(p.npcId);
}
export function planMentorLife(p:MentorLifeProfile,c:SectConfig,x:MentorLifeContext):MentorLifePlan {
 if(!parseMentorLifeProfile(p)||p.sectId!==c.id||!validContext(x))throw Error('invalid_mentor_life_context');
 const stateHash=hash({profile:p,context:{...x,facts:x.facts.filter(f=>validFact(f,p,x)).sort((a,b)=>a.eventId-b.eventId)},locations:c.locations});
 const stay=(reason:string,activity:string):MentorLifePlan=>({kind:'stay',reason,activity,stateHash});
 if(!x.enabled)return stay('disabled','活动未开放');if(x.departed)return stay('departed','暂不在场');
 if(x.interacting)return stay('player_priority','正在应玩家的会面或教学');
 if(x.escorted||x.onDuty||!x.available)return stay('actor_busy','已有职责或同行安排');
 if(x.asleep||x.headingHome)return stay('rest_priority','遵循原作息与归家规则');
 if(!p.allowedLocations.includes(x.at)||!c.locations[x.at])return stay('outside_sect','不跨宗规划');
 const fact=x.facts.filter(f=>validFact(f,p,x)).sort((a,b)=>b.tick-a.tick||b.eventId-a.eventId)[0];
 let target=p.home,reason='daily_cultivation',activity='在本处整理修行与教学';
 if(x.teachingReturn){reason='teaching_priority';activity=x.at===p.home?'在授课处候课':'返回授课处准备授课';}
 else if(fact?.kind==='task_need'){
  const cautious=p.personality.traits.some(t=>['cautious','suspicious','timid'].includes(t))||p.personality.coreDrives.includes('preserve_safety');
  const verifyFirst=cautious&&x.at!==fact.location;
  target=verifyFirst?p.office:fact.location;reason=verifyFirst?'known_verify_first':'known_task_need';
  activity=verifyFirst?'先到事务堂核对已知需求与安全安排':'在已知的本宗差事地点了解情况';
 }
 else if(fact?.kind==='task_completed'||fact?.kind==='practice_review'){target=p.office;reason='known_review';activity='到事务堂核对已知差事并准备复盘';}
 else if(x.hour>=6&&x.hour<=8){target=p.taskPlace;reason='daily_inspection';activity=p.goal;}
 else if(x.hour===5||x.hour===9){target=p.office;reason='office_contact';activity='到事务堂了解公开差事安排';}
 if(target===x.at)return stay(reason,activity);
 // One real adjacent step only. The original Intent guard must still revalidate execution.
 const queue=[x.at],prev=new Map<string,string|undefined>([[x.at,undefined]]);for(let i=0;i<queue.length&&!prev.has(target);i++){for(const next of Object.values(c.locations[queue[i]!]!.exits)){if(!p.allowedLocations.includes(next)||!c.locations[next]||prev.has(next))continue;prev.set(next,queue[i]);queue.push(next);}}
 if(!prev.has(target))return stay('no_legal_path','留在原处，不越过宗门地图边界');let next=target;while(prev.get(next)!==x.at)next=prev.get(next)!;
 return {kind:'move_to',target:next,reason,activity,stateHash,...(fact&&reason.startsWith('known_')?{sourceEventId:fact.eventId}:{})};
}
export interface MentorEncounter {id:string;sectId:string;a:string;b:string;day:number;tick:number;kind:'co_review'|'method_debate';topic:string;location:string;sourceEventId:number;rapportDelta:number;}
/** Real co-location plus a mutually known, committed public fact; authored rivalry is not an attack. */
export function planMentorEncounter(pair:MentorPair,a:MentorLifeProfile,b:MentorLifeProfile,xa:MentorLifeContext,xb:MentorLifeContext,used:ReadonlySet<string>):MentorEncounter|null {
 if(!parseMentorLifeProfile(a)||!parseMentorLifeProfile(b)||!validContext(xa)||!validContext(xb)||a.npcId===b.npcId||!exact(pair,['a','b','sectId','stance','topic'])||mentorCanonical(pair)!==mentorCanonical(mentorPairs([a,b])[0])||pair.a!==a.npcId||pair.b!==b.npcId||pair.sectId!==a.sectId||a.sectId!==b.sectId||!a.allowedLocations.includes(xa.at)||!b.allowedLocations.includes(xb.at)||xa.at!==xb.at||xa.day!==xb.day||xa.tick!==xb.tick||!xa.enabled||!xb.enabled||!xa.available||!xb.available||[xa,xb].some(x=>x.interacting||x.escorted||x.onDuty||x.asleep||x.headingHome||x.departed))return null;
 const kind=pair.stance==='rival'?'method_debate':'co_review',key=`encounter:${pair.sectId}:${[pair.a,pair.b].sort().join(':')}:${xa.day}`;if(used.has(key))return null;
 const source=xa.facts.find(f=>validFact(f,a,xa)&&f.location===xa.at&&f.knownBy.includes(b.npcId)&&xb.facts.some(x=>x.eventId===f.eventId&&mentorCanonical(x)===mentorCanonical(f)&&validFact(x,b,xb)));
 if(!source)return null;return {id:key,sectId:pair.sectId,a:pair.a,b:pair.b,day:xa.day,tick:xa.tick,kind,topic:pair.topic,location:xa.at,sourceEventId:source.eventId,rapportDelta:kind==='co_review'?1:0};
}
export interface MentorTaskIntersection {mentorId:string;sectId:string;dailyKey:string;workPlace:string;publisherId:string;publisherPlace:string;kind:'on_site'|'follow_up';sourceEventId?:number;notice:string;}
/** Advisory link to original duties, never a new accept/reward path or entitlement. */
export function mentorTaskIntersection(p:MentorLifeProfile,c:SectConfig,x:MentorLifeContext,playerSect:string,ownedTask?:{sectId:string;key:string;deliveredEventId:number;observerIds:readonly string[]}):MentorTaskIntersection|null {
 if(!parseMentorLifeProfile(p)||!validContext(x)||!p.allowedLocations.includes(x.at)||playerSect!==p.sectId||c.id!==p.sectId||!x.enabled||!x.available||x.interacting||x.departed||x.asleep||x.headingHome||x.escorted||x.onDuty)return null;
 if(ownedTask&&(!exact(ownedTask,['sectId','key','deliveredEventId','observerIds'])||!dense(ownedTask.observerIds,200)||!ownedTask.observerIds.every(id)))return null;
 const follow=ownedTask?.sectId===p.sectId&&ownedTask.key===p.taskKey&&uint(ownedTask.deliveredEventId)&&ownedTask.deliveredEventId>0&&ownedTask.observerIds.includes(p.npcId);
 if(!follow&&x.at!==p.taskPlace&&x.at!==p.office)return null;
  return {mentorId:p.npcId,sectId:p.sectId,dailyKey:p.taskKey,workPlace:p.taskPlace,publisherId:c.roles.officer,publisherPlace:c.departments.office,kind:follow?'follow_up':'on_site',...(follow?{sourceEventId:ownedTask!.deliveredEventId}:{}),notice:follow?'这份差事我确实见过交接，可以一起复盘。':'先在本宗事务执事处核对并领取原差事，再到对应工作地点实际办理；原额度与酬谢不变。'};
}
