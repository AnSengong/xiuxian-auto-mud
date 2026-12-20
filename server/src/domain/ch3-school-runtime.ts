/** Server-injected private school context and pure rule mutation batches. No IO. */
import type { GameState,Player } from './types.ts';
import type { SectConfig } from './data/sects.ts';
import type { SchoolConfig } from './data/ch3-school.ts';
import type { InnerRecord,InnerContext,InnerPath } from './ch3-inner.ts';
import { arenaRosterOf,arenaRoundOf } from './sect-arena.ts';
import { accountOf } from './sect-account.ts';
import type { MentorRecord,MentorContext } from './ch3-mentor-contract.ts';
import type { LessonRecord,LessonContext } from './ch3-mentor-lessons.ts';
import type { MentorAidReceipt,MentorAidPlan,MentorAidContext } from './ch3-mentor-aid.ts';
import type { MentorGuidance } from './ch3-mentor-guidance.ts';
import type { SchoolSource } from './ch3-school-types.ts';
import { captureSkill,guardedHeavyRound,captureLessonPractice,captureLessonBattleExercise,sourceFact,type TaskBinding } from './ch3-school-sources.ts';
import { planInnerProve } from './ch3-inner.ts';
import { planLessonSource } from './ch3-mentor-lessons.ts';
import { INNER_SKILL_KIND,schoolProvider } from './data/ch3-school.ts';
import type { BattleRecord } from './battle/session.ts';
import type { BattleState,BattleEvent,Command } from './battle/types.ts';
export interface SchoolContext {c:SectConfig;k:SchoolConfig;worldId:string;inner:InnerRecord;innerSource?:SchoolSource;
 mentor:MentorRecord;effectiveContractId?:string;lessons:LessonRecord[];selectedLessonId?:string;sources:SchoolSource[];aid:MentorAidReceipt[];
 tasks:TaskBinding[];present:Record<string,{id:string;loc:string;available:boolean}>;}
export interface SchoolMutation {inner:{before:InnerRecord;after:InnerRecord}[];mentor:{before:MentorRecord;after:MentorRecord}[];
 lessons:{before:LessonRecord|undefined;after:LessonRecord}[];sources:SchoolSource[];tasks:TaskBinding[];selectedLessonId?:string;aid?:MentorAidPlan;}
export function schoolMutation(s:GameState):SchoolMutation {return s.schoolMutation??=( {inner:[],mentor:[],lessons:[],sources:[],tasks:[]} );}
export function innerContext(s:GameState,path:InnerPath):InnerContext {const x=s.schoolContext!,id=x.c.roles[path==='skill'?'lecturer':'officer'],q=x.present[id];return {tick:s.world.tick,available:s.player.hp>0&&!s.player.flags.journey,
 providerId:id,providerLoc:q?.loc??'',providerAvailable:q?.available??false,...(path==='arena'?arenaContext(s):{})};}
/** E99: the current round counts only if the player has not met anyone in it yet; otherwise the next round. No roster = no arena path. */
export function arenaContext(s:GameState):{arenaRound?:number} {
 const x=s.schoolContext!;if(!arenaRosterOf(x.c,s.player).length||!Number.isSafeInteger(s.world.day)||s.world.day<0)return {};
 const round=arenaRoundOf(s.world.day),rec=accountOf(s.player,x.c.id).sect?.arena,entered=!!rec&&rec.round===round&&rec.wins.length+rec.losses.length>0;
 return {arenaRound:entered?round+1:round};
}
export const arenaRosterIds=(s:GameState):string[]=>arenaRosterOf(s.schoolContext!.c,s.player).map(f=>f.npcId);
export function masterContext(s:GameState,key:string,expectedProfileRef?:string):MentorContext {const x=s.schoolContext!,m=x.k.mentors.find(m=>m.key===key),q=m&&x.present[schoolProvider(x.c,m).id];return {tick:s.world.tick,playerAvailable:s.player.hp>0&&!s.player.flags.journey,
 providerId:q?.id??'',providerLoc:q?.loc??'',providerAvailable:q?.available??false,inner:x.inner,innerSource:x.innerSource!,effectiveContractId:x.effectiveContractId,expectedProfileRef};}
export function lessonContext(s:GameState,key:string):LessonContext {const x=s.schoolContext!,q=x.mentor.contract,m=q&&x.k.mentors.find(m=>m.key===q.mentorKey),present=m&&x.present[schoolProvider(x.c,m).id];return {tick:s.world.tick,inner:x.inner,innerSource:x.innerSource!,contract:q!,
 mentorId:present?.id??'',mentorLoc:present?.loc??'',mentorAvailable:present?.available??false,playerAvailable:s.player.hp>0&&!s.player.flags.journey,lessonKey:key};}
export function aidContext(s:GameState,l:LessonRecord):MentorAidContext {const x=s.schoolContext!;return {...lessonContext(s,l.lessonKey),receipts:x.aid,completed:x.lessons,sources:x.sources};}
export function activeSchoolLesson(s:GameState):LessonRecord|undefined {const x=s.schoolContext;return x?.lessons.find(l=>l.id===x.selectedLessonId&&l.contractId===x.mentor.contract?.id);}
export function stageLesson(s:GameState,before:LessonRecord|undefined,after:LessonRecord):void {const x=s.schoolContext!;schoolMutation(s).lessons.push({before,after});x.lessons=x.lessons.filter(l=>l.id!==after.id).concat(after);}
export function stageLessonSource(s:GameState,l:LessonRecord,source:SchoolSource):void {const x=s.schoolContext!,r=planLessonSource(s.player,x.c,x.k,l,source,x.sources,l.revision,lessonContext(s,l.lessonKey));if(!r.ok)return;
 schoolMutation(s).sources.push(source);x.sources.push(source);stageLesson(s,l,r.value);}
export function observeSchoolRound(s:GameState,b:BattleRecord,before:BattleState,command:Command,events:readonly BattleEvent[]):void {
 const x=s.schoolContext;if(!x)return;
 if(b.kind===INNER_SKILL_KIND&&x.inner.assessment?.id===b.meta.assessmentId){if(guardedHeavyRound(before,command,events))b.meta.guardedHeavy=Number(b.meta.guardedHeavy??0)+1;
  if(b.state.ended==='player_won'){const p:Player={...s.player,flags:{...s.player.flags,battle:undefined}},src=captureSkill(p,x.c,x.inner.assessment,b,Number(b.meta.guardedHeavy??0),s.world.tick);
   if(src){const result=planInnerProve(p,x.c,x.k,x.inner,src,x.inner.revision,{...innerContext(s,'skill'),available:true});if(result.ok){const old=x.inner;schoolMutation(s).sources.push(src);x.sources.push(src);x.inner=result.value;schoolMutation(s).inner.push({before:old,after:result.value});}}}
 }
 const l=activeSchoolLesson(s);if(!l||l.practiceId||l.completedTick!==undefined)return;
 const record={...b,meta:{...b.meta,actor:s.player.id,sectId:x.c.id,lessonId:l.id}};
 let src=captureLessonPractice(s.player,x.c,l,record,events,s.world.tick)??captureLessonBattleExercise(s.player,x.c,l,record,events,s.world.tick);
 if(l.lessonKey==='spell_aegis'){
  if(before.player.shields.some(sh=>sh.kind!=='aegis'))src=null;
  const cast=events.some(e=>e.t==='act'&&e.unit==='player'&&e.ability==='spell_aegis')&&events.some(e=>e.t==='shield'&&e.target==='player'&&e.kind==='aegis'&&e.amount>0);
  if(cast)b.meta.schoolAegisLesson=l.id;
  if(!src&&b.meta.schoolAegisLesson===l.id&&before.player.shields.length>0&&before.player.shields.every(sh=>sh.kind==='aegis')){
   const absorbed=events.reduce((sum,e)=>sum+(e.t==='damage'&&e.target==='player'?e.absorbed:0),0);
   if(absorbed>0)src=sourceFact(s.player.id,x.c.id,l.id,'practice',`${l.id}:${b.id}`,s.world.tick,{lessonKey:l.lessonKey,battleId:b.id,usedAbility:'spell_aegis',shieldAbsorbed:absorbed,atkDelta:0});
  }
 }
 // A source settles at the end of an actual round; battle presence must not make it impossible.
 if(src){const saved=s.player.flags.battle;delete s.player.flags.battle;try{stageLessonSource(s,l,src);}finally{if(saved)s.player.flags.battle=saved;}}
}
export interface SchoolGuidancePending {guidance:MentorGuidance;question:string;contractId:string;profileRef:string;lessonId:string;loc:string;}
