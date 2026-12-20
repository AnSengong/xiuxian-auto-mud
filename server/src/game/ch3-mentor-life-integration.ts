/** Original world/Intent/task adapter. Never grants rewards or invents private NPC knowledge. */
import type {WorldState,GameEvent,GameState,Player,Action} from '../domain/types.ts';
import {SECTS} from '../domain/data/sects.ts';
import {SECT_DAILIES} from '../domain/data/sect-economy.ts';
import {MentorProfileDraftRepository} from '../db/repositories/ch3-mentor-profile-draft-repo.ts';
import {MentorLifeDraftRepository} from '../db/repositories/ch3-mentor-life-draft-repo.ts';
import {MentorLifeSourceRepository,type MentorSource} from '../db/repositories/ch3-mentor-life-source-repo.ts';
import {getDb} from '../db/driver.ts';
import {personalityOf} from '../domain/npc-identity.ts';
import {activeMentorLife,mentorAutonomyProfile} from '../domain/ch3-mentor-autonomy.ts';
import {mentorViewRead} from '../domain/ch3-mentor-view-read.ts';
import {planMentorLife,mentorPairs,mentorTaskIntersection,type MentorLifeContext,type MentorPublicFact} from '../domain/ch3-mentor-life.ts';
import {knowledgeVisibleTo,isKnowledgeExpired} from '../domain/facts.ts';
import {ruleEventRow} from '../db/repositories/event-repo.ts';
import {livingWorldActorAvailable} from '../domain/living-world/intent-capability.ts';
import {npcHasActiveSocialSession} from '../domain/social.ts';
import {isAsleep,headingHome} from '../domain/npc-schedule.ts';
import {isEscorted} from '../domain/escort.ts';
import {npcDutyOf} from '../domain/sect-duty-schedule.ts';
import {recordTie} from '../domain/npc-ties.ts';
import {npcDefOf} from '../domain/npc-registry.ts';
import {captureTaskAcceptance,captureTaskDelivery} from '../domain/ch3-school-sources.ts';
import {economyOf} from '../domain/sect-economy.ts';
import {selectedSectId} from '../domain/sect-account.ts';
import {stepToward} from '../domain/npc-move.ts';
import {markNpcChanged} from '../domain/persistence-change.ts';
import {TRAIT_LABEL} from './fortune-tale-context.ts';
import {MENTOR_RETURN_REPLY} from '../domain/ch3-mentor-return.ts';
const sources=new MentorLifeSourceRepository();
const repository=()=>new MentorLifeDraftRepository(getDb());
type FactEvent=GameEvent&{mentorLifeSource?:{key:string;source:Omit<MentorSource,'eventId'|'tick'>}};
export function registerMentorLifeWorld(w:WorldState,enabled:boolean):void {
 delete w.mentorLife;if(!enabled)return;const profiles:NonNullable<WorldState['mentorLife']>['profiles']={};
 for(const c of Object.values(SECTS))for(const b of c.mentors?.members??[]){
  if(!w.npc[b.npcId])continue;const base=new MentorProfileDraftRepository().get('shared',b.npcId),persona=personalityOf(w,b.npcId);
  if(!base||!persona)throw Error('missing_mentor_life_identity');profiles[b.npcId]=repository().ensure(base,c,persona);
 }w.mentorLife={enabled:true,profiles};
}
export function mentorReviewedProfiles(w:WorldState){return Object.keys(w.mentorLife?.profiles??{}).flatMap(id=>{const x=activeMentorLife(w,id);return x?[mentorAutonomyProfile(x.profile,x.sect)]:[];});}
function knows(w:WorldState,id:string,f:MentorSource):boolean {
 return mentorViewRead(w,'known:'+id+':'+f.eventId,()=>{
 const row=mentorViewRead(w,'event:'+f.eventId,()=>ruleEventRow(f.eventId));
 const known=mentorViewRead(w,'knowledge:'+id,()=>knowledgeVisibleTo(w,id,null));
 return !!row&&known.some(k=>k.ref.kind==='event'&&k.ref.id===f.eventId&&k.sourceEventId===f.eventId&&k.perceived===row.text&&k.origin?.aboutPlayer===undefined&&k.learnedAt<=w.tick&&!isKnowledgeExpired(k,w.tick)&&k.state!=='past'&&k.state!=='doubted');
 });
}
export function mentorLifeContext(w:WorldState,id:string):MentorLifeContext|undefined {
 return mentorViewRead(w,'context:'+id,()=>readMentorLifeContext(w,id));
}
function readMentorLifeContext(w:WorldState,id:string):MentorLifeContext|undefined {
 const x=activeMentorLife(w,id);if(!x)return;
 const publicFacts=mentorViewRead(w,'facts:'+x.sect.id,()=>sources.recent('shared',x.sect.id,w.tick)).filter(f=>f.kind!=='task_need'||f.location===x.profile.taskPlace);
 const facts:MentorPublicFact[]=publicFacts.map(f=>({...f,knownBy:Object.keys(w.mentorLife!.profiles).filter(n=>activeMentorLife(w,n)?.sect.id===x.sect.id&&knows(w,n,f))}));
 return {tick:w.tick,day:w.day,hour:w.hour,at:w.npc[id]!.loc,enabled:true,available:livingWorldActorAvailable(w,id),interacting:npcHasActiveSocialSession(w,id),
  escorted:isEscorted(w,id),onDuty:!!npcDutyOf(w,id),asleep:isAsleep(w,id),headingHome:headingHome(w,id),departed:w.npc[id]!.departed===true,facts};
}
export function planningContext(w:WorldState,id:string):MentorLifeContext|undefined {
 const x=mentorLifeContext(w,id),p=activeMentorLife(w,id)?.profile;if(!x||!p)return;
 const r=sources.returnRequest('shared',id);
 if(r&&(r.profileRef!==p.profileRef||r.sectId!==p.sectId||r.home!==p.home))throw Error('mentor_return_identity_conflict');
 const teachingReturn=!!r&&r.tick<=w.tick&&r.until>=w.tick&&(r.status==='pending'||r.holdUntil!>=w.tick);
 return {...x,facts:teachingReturn?[]:x.facts.filter(f=>!sources.responded('shared',id,f.eventId)),...(teachingReturn?{teachingReturn:true}:{})};
}
/** The planner sees only the rule's next step, or stay vs return after a public discussion. */
export function mentorPlannerState(w:WorldState,id:string){
 const x=activeMentorLife(w,id),ctx=planningContext(w,id);if(!x||!ctx)return;
 const plan=planMentorLife(x.profile,x.sect,ctx),publicContext=mentorLifeContext(w,id)!;
 const discuss=!ctx.teachingReturn&&ctx.hour===9&&ctx.at===x.profile.office&&publicContext.facts.filter(f=>f.knownBy.includes(id)).length>=2;
 const returnStep=discuss?stepToward(ctx.at,x.profile.home)?.dest:undefined;
 if(discuss&&returnStep&&x.profile.allowedLocations.includes(returnStep))return {targets:[returnStep],decision:{kind:'ambiguous' as const},goal:'继续公开复盘，或回教学处整理；只有停留与回程首步两项合法选择'};
 return {targets:plan.kind==='move_to'?[plan.target]:[],decision:plan.kind==='move_to'?{kind:'move' as const,targetLocation:plan.target}:{kind:'stay' as const,reason:'no_legal_action' as const},goal:plan.activity};
}
/** Public procedural notices are genuine rule speech by the physically present original officer. */
export function prepareMentorNotices(w:WorldState,events:GameEvent[]):void {
 if(!w.mentorLife)return;for(const c of Object.values(SECTS)){
  if(!c.mentors?.members.some(b=>activeMentorLife(w,b.npcId)))continue;const officer=w.npc[c.roles.officer];if(!officer||officer.departed||officer.loc!==c.departments.office||isAsleep(w,c.roles.officer))continue;
  for(const key of new Set(c.mentors.members.map(b=>w.mentorLife!.profiles[b.npcId]?.taskKey).filter(Boolean))){
   const sourceKey=`task_notice:${c.id}:${key}:${w.day}`;if(sources.has('shared',sourceKey))continue;const row=SECT_DAILIES[key!],place=c.departments[row.department];
   const e:FactEvent={t:'sys',audience:'scene',npcId:c.roles.officer,loc:c.departments.office,knowledgeSource:'world_daily',
    text:`${c.name}事务执事公布原差事去处：${row.name}在${c.locations[place]!.name}工作，领取和交付仍回事务堂按原规矩办理。`,
    mentorLifeSource:{key:sourceKey,source:{sectId:c.id,location:c.departments.office,kind:'practice_review',audience:'public'}}};
   events.push(e);
  }
 }
 for(const id of Object.keys(w.mentorLife.profiles)){
  const x=activeMentorLife(w,id),ctx=mentorLifeContext(w,id);if(!x||!ctx||ctx.at!==x.profile.taskPlace||!ctx.available||ctx.interacting)continue;
  const key=`mentor_inspection:${x.sect.id}:${id}:${w.day}`;if(sources.has('shared',key))continue;
  const e:FactEvent={t:'sys',audience:'scene',loc:ctx.at,npcId:id,knowledgeSource:'world_daily',
   text:`${npcDefOf(w,id)!.name}在${x.sect.locations[ctx.at]!.name}查看${SECT_DAILIES[x.profile.taskKey].name}的原工作安排，提醒同门：${x.profile.principles[0]}。领取与交付仍由本宗原职事办理。`,
   mentorLifeSource:{key,source:{sectId:x.sect.id,location:ctx.at,kind:'task_need',audience:'public'}}};events.push(e);
 }
}
export function commitMentorLifeSources(w:WorldState,batch:{authoritative:GameEvent[];ids:number[]}):void {
 if(!w.mentorLife)return;batch.authoritative.forEach((event,i)=>{const meta=(event as FactEvent).mentorLifeSource,id=batch.ids[i];if(meta&&id)sources.public('shared',meta.key,{...meta.source,eventId:id,tick:w.tick});});
}
/** Must be invoked inside commitAtomically before persistBatch; actual events precede tie writes. */
export function commitMentorLifeTick(w:WorldState,events:GameEvent[]):void {
 if(!w.mentorLife)return;
 for(const id of Object.keys(w.mentorLife.profiles)){const x=activeMentorLife(w,id),ctx=planningContext(w,id);if(x&&ctx){
  const plan=repository().recordActivity('shared',x.profile,x.sect,ctx);
  w.npc[id]!.currentGoals=[plan.activity];w.npc[id]!.activity=plan.activity;markNpcChanged(w,id);
  if(ctx.teachingReturn&&ctx.available&&!ctx.interacting&&ctx.at===x.profile.home)sources.holdReturn('shared',id,w.tick);
  const cautious=x.profile.personality.traits.some(t=>['cautious','suspicious','timid'].includes(t))||x.profile.personality.coreDrives.includes('preserve_safety');
  if(ctx.available&&!ctx.interacting)for(const f of ctx.facts)if(f.knownBy.includes(id)&&(ctx.at===(f.kind==='task_need'?f.location:x.profile.office)||f.kind==='task_need'&&cautious&&ctx.at===x.profile.office))sources.respond('shared',id,f.eventId);
 }}
 for(const pair of mentorPairs(Object.values(w.mentorLife.profiles))){const a=activeMentorLife(w,pair.a),b=activeMentorLife(w,pair.b),xa=mentorLifeContext(w,pair.a),xb=mentorLifeContext(w,pair.b);if(!a||!b||!xa||!xb)continue;
  repository().commitEncounter('shared',pair,a.profile,b.profile,xa,xb,eventId=>xa.facts.find(f=>f.eventId===eventId),e=>{
   const nameA=npcDefOf(w,e.a)!.name,nameB=npcDefOf(w,e.b)!.name;
   events.push({t:'sys',audience:'world',loc:e.location,npcId:e.a,knowledgeSource:'npc_routine',text:e.kind==='method_debate'?`${nameA}与${nameB}就${e.topic}各陈所见；两人约定由实际练习结果再议。`:`${nameA}与${nameB}一起复盘${e.topic}，交换各自观察。`});
   recordTie(w,e.a,e.b,{fam:1,...(e.rapportDelta?{trust:e.rapportDelta}:{})},w.tick);
  });
 }
}
export function commitMentorTask(s:GameState,before:Player,a:Action,batch:{authoritative:GameEvent[];ids:number[]}):void {
 if(s.mentorReturn){const i=batch.authoritative.findIndex(e=>e.actor===s.player.id&&e.audience==='self'&&e.text===MENTOR_RETURN_REPLY);if(i<0||!batch.ids[i])throw Error('missing_mentor_return_event');sources.requestReturn('shared',s.mentorReturn,batch.ids[i]!);}
 if(!s.world.mentorLife||a.type!=='sect_task')return;const sid=selectedSectId(before),c=SECTS[sid];if(!c)return;
 const pre={...s,player:before},t=economyOf(before).task,i=batch.authoritative.findIndex(e=>e.actor===s.player.id&&e.audience==='self'&&e.t==='good'&&e.memo===true),eventId=batch.ids[i];if(!eventId)return;
 const binding=captureTaskAcceptance(pre,s,c,`life_task:${s.player.id}`,a,s.world.tick);if(binding)sources.accept('shared',binding,eventId);
 if(t){const b=sources.binding('shared',s.player.id,c.id,t.seq),src=b&&captureTaskDelivery(pre,s,c,b,a,s.world.tick,'fulfill');
  if(b&&src){const observerIds=Object.keys(s.world.mentorLife.profiles).filter(id=>activeMentorLife(s.world,id)?.sect.id===sid&&s.world.npc[id]!.loc===s.player.loc&&!isAsleep(s.world,id)&&!s.world.npc[id]!.departed);sources.deliver('shared',b,eventId,observerIds);}
 }
}
export function mentorLifeView(w:WorldState,p:Player,id:string){
 const x=activeMentorLife(w,id),ctx=mentorLifeContext(w,id);if(!x||!ctx)return;
 const activity=repository().activity('shared',id),current=planningContext(w,id)!,plan=current.teachingReturn?planMentorLife(x.profile,x.sect,current):activity?.tick===w.tick?activity.plan:planMentorLife(x.profile,x.sect,current);
 const pairs=mentorViewRead(w,'pairs',()=>mentorPairs(Object.values(w.mentorLife!.profiles))).filter(pair=>pair.a===id||pair.b===id);
 const task=mentorTaskIntersection(x.profile,x.sect,{...ctx,interacting:false},selectedSectId(p),sources.follow('shared',p.id,x.sect.id,id));
 const teachingPlace=x.sect.locations[x.profile.home]?.name??x.profile.home;
 return {at:ctx.at,location:ctx.departed?'暂不在场':x.sect.locations[ctx.at]?.name??ctx.at,teachingPlace,serviceNotice:ctx.departed?'师傅暂不在场，当前不能当面办理授课或扶持。':ctx.at===x.profile.home?'师傅在授课处；授艺和阶段扶持仍按原条件办理。':`师傅正在外出；拜师、授艺与赠物仍在${teachingPlace}当面办理。本师弟子可在师傅所在地请其返堂。`,stance:x.profile.stance,principles:x.profile.principles,traits:x.profile.personality.traits.map(t=>TRAIT_LABEL[t]??t),activity:plan.activity,
  relationships:pairs.map(pair=>({id:pair.a===id?pair.b:pair.a,name:npcDefOf(w,pair.a===id?pair.b:pair.a)?.name??'',stance:pair.stance,topic:pair.topic})),
  ...(task?{task:{...task,name:SECT_DAILIES[x.profile.taskKey].name,workPlaceName:x.sect.locations[task.workPlace]?.name??task.workPlace,publisherName:x.sect.npcs[task.publisherId]?.name??task.publisherId}}:{})};
}
