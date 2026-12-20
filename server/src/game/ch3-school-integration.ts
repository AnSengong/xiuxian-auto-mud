/** Original Runtime assembly. All table access stays in Repositories, all actions in performAction. */
import { SECTS } from '../domain/data/sects.ts';
import {withMentorViewRead} from '../domain/ch3-mentor-view-read.ts';
import {mentorLifeView} from './ch3-mentor-life-integration.ts';
import {livingWorldActorAvailable} from '../domain/living-world/intent-capability.ts';
import type { SectConfig } from '../domain/data/sects.ts';
import {worldSeedOf} from '../domain/store.ts';
import {registerAuthoredNpc,assertAuthoredNpcRegistration,assertPersistedNpcAuthor,authoredNpcDef} from '../domain/npc-registry.ts';
import {isWorldNpcFacade} from '../domain/npc-world-facades.ts';
import { NPCS } from '../domain/world-data.ts';
import {tier2Count,TIER2_CAP} from '../domain/npc-tier-promotion.ts';
import { registerMentorCharacter } from '../domain/data/ch3-mentor-characters.ts';
import type { Player,WorldState,GameState,GameEvent,Action } from '../domain/types.ts';
import { withIndependentSchool,makeSchoolConfig,schoolProvider } from '../domain/data/ch3-school.ts';
import { mentorNpcDefinition,mentorProfileRef,createMentorProfile } from '../domain/ch3-mentor-profile.ts';
import { snapshotPersistentDef } from '../domain/npc-identity.ts';
import { adoptNpcRealmBaselines } from '../domain/npc-realm-baseline.ts';
import { markNpcChanged,markNpcDefChanged } from '../domain/persistence-change.ts';
import { selectedSectId } from '../domain/sect-account.ts';
import { cacheSchoolInnerAccess } from '../domain/ch3-school-access.ts';
import { hasInnerProof,planInnerProve,planInnerApply,type InnerPath } from '../domain/ch3-inner.ts';
import { SchoolDraftRepository } from '../db/repositories/ch3-school-draft-repo.ts';
import { SchoolSupportRepository } from '../db/repositories/ch3-school-support-repo.ts';
import { MentorProfileDraftRepository } from '../db/repositories/ch3-mentor-profile-draft-repo.ts';
import { MentorAidRepository } from '../db/repositories/ch3-mentor-aid-repo.ts';
import { captureLessonStudy,captureLessonLearn,captureLessonCultivation,captureTaskAcceptance,captureTaskDelivery,captureArenaChampion } from '../domain/ch3-school-sources.ts';
import { activeSchoolLesson,stageLessonSource,innerContext,schoolMutation,arenaRosterIds,type SchoolContext } from '../domain/ch3-school-runtime.ts';
import { CH3_SCHOOL_ENABLED } from '../shared/config.ts';
import { mentorChoiceView } from '../domain/ch3-mentor-choice.ts';
import { planMentorAid } from '../domain/ch3-mentor-aid.ts';
import { aidContext } from '../domain/ch3-school-runtime.ts';
import { schoolReason } from '../domain/actions/school.ts';
import { studyRowOf,isStudyKey } from '../domain/data/sect-lessons.ts';
import { innerAssessmentView,type InnerAssessmentView } from './inner-assessment-view.ts';
export const SCHOOL_WORLD_ID='shared';
const baseConfigs=new Map<string,SectConfig>(),configs=new Map<string,SectConfig>();
const repo=new SchoolDraftRepository(),support=new SchoolSupportRepository(),aid=new MentorAidRepository();
export function isSchoolNpc(id:string|undefined):boolean {return !!id&&Object.values(SECTS).some(c=>c.mentors?.members.some(m=>m.npcId===id));}
export function registerSchoolWorld(w:WorldState,authors:readonly SectConfig[]=Object.values(SECTS).filter(c=>c.mentors)):void {
 const profileRepo=new MentorProfileDraftRepository(),seed=worldSeedOf(w),claimed=new Set<string>();
 // Preflight the whole roster before profile writes or global registry mutations.
 const prepared=authors.map(author=>{const c=baseConfigs.get(author.id)??{...author,school:undefined,npcs:{...author.npcs}};
  const profiles=c.mentors!.members.flatMap(b=>{
   const old=profileRepo.get(SCHOOL_WORLD_ID,b.npcId);
   if(!CH3_SCHOOL_ENABLED&&(!old||!w.npc[b.npcId]))return [];
   if(old&&(old.sectId!==c.id||old.binding.slot!==b.slot||old.worldSeed!==seed))throw Error('mentor_identity_conflict');
   const p=old??createMentorProfile({id:SCHOOL_WORLD_ID,seed},c,b.slot,w.tick),def=mentorNpcDefinition(p);
   if(claimed.has(def.key))throw Error('mentor_identity_conflict');claimed.add(def.key);
   assertAuthoredNpcRegistration(def,{worldScoped:true});
   const snapshot=w.npcDefs?.[def.key];
   if(snapshot)assertPersistedNpcAuthor(seed,snapshot,def,w.npcRealmBaselines?.[def.key]?.identityRealm0);
   else if(w.npc[def.key])throw Error('persistent_npc_identity_conflict:'+def.key);
   // A true static author cannot silently acquire the mentor role, even when the definition matches.
   if(authoredNpcDef(def.key)&&!isWorldNpcFacade(def.key))throw Error('authored_npc_identity_conflict:'+def.key);
   return [p];
  });
  return {c,profiles,resolved:CH3_SCHOOL_ENABLED?withIndependentSchool(c,profiles):undefined};});
 let remaining=Math.max(0,TIER2_CAP-tier2Count(w));const admitted=new Set<string>();
 for(const {profiles}of prepared)for(const p of profiles){const id=p.binding.npcId;
  if(w.npc[id])admitted.add(id);else if(remaining>0){admitted.add(id);remaining--;}}
 if(CH3_SCHOOL_ENABLED)profileRepo.ensureBatch(prepared.flatMap(({c,profiles})=>profiles.filter(p=>admitted.has(p.binding.npcId))
  .map(p=>({world:{id:SCHOOL_WORLD_ID,seed},c,slot:p.binding.slot,tick:w.tick}))));
 const restoredDefinitions:typeof NPCS={};
 for(const {c,profiles,resolved}of prepared){baseConfigs.set(c.id,c);if(resolved)configs.set(c.id,resolved);
  SECTS[c.id]!.mentors=c.mentors;
  for(const p of profiles){const def=mentorNpcDefinition(p);if(!admitted.has(def.key))continue;
   restoredDefinitions[def.key]=def;
   registerAuthoredNpc(def,{worldScoped:true});registerMentorCharacter(p);SECTS[c.id]!.npcs[def.key]=def;
   if(!w.npc[def.key])w.npc[def.key]={loc:def.loc,mood:50,last:-1,moved:0,tier:2,realm:p.realm0,persistence:'persistent'};
   w.npcDefs??={};if(!w.npcDefs[def.key]){const snapshot=snapshotPersistentDef(w,def.key,w.tick);if(!snapshot)throw Error('mentor_identity_failed');w.npcDefs[def.key]=snapshot;markNpcDefChanged(w,def.key);}
   markNpcChanged(w,def.key);
  }
 }adoptNpcRealmBaselines(w,restoredDefinitions);
}
export function schoolContext(p:Player,w:WorldState):SchoolContext|undefined {
 const sid=selectedSectId(p);cacheSchoolInnerAccess(p,sid,false);if(!CH3_SCHOOL_ENABLED)return;
 const c=configs.get(sid);if(!c)return;const k=makeSchoolConfig(c),inner=repo.inner(p,c),source=inner.promotion?.sourceId??inner.assessment?.sourceId,innerSource=source&&support.linked(source)?repo.source(source):undefined;
 cacheSchoolInnerAccess(p,sid,hasInnerProof(p,c,k,inner,innerSource)&&!!source&&support.linked(source));
 const mentor=repo.mentor(p,c),effective=repo.effective(p.id),present:SchoolContext['present']={};
 for(const id of new Set([...Object.values(c.roles),...k.mentors.map(m=>schoolProvider(c,m).id)])){const st=w.npc[id];present[id]={id,loc:st?.loc??'',available:!!st&&!st.departed};}
 const sources=repo.sources(p.id,sid),lessons=repo.lessons(p.id,sid);return {c,k,worldId:SCHOOL_WORLD_ID,inner,innerSource,mentor,effectiveContractId:effective?.id,
  sources,lessons,selectedLessonId:support.selected(p.id,sid),aid:aid.list(p.id,sid),tasks:support.bindings(p.id,sid),present};
}
export function attachSchool(s:GameState):void {try{s.schoolContext=schoolContext(s.player,s.world);}catch(error){cacheSchoolInnerAccess(s.player,selectedSectId(s.player),false);console.warn('[school] record refused:',error instanceof Error?error.message:'invalid');}}
/** Called inside the original transaction after canonical event IDs exist, before saveWorld. */
export function commitSchool(s:GameState,before:Player,a:Action,events:readonly GameEvent[],ids:readonly number[]):void {
 const x=s.schoolContext;if(!x)return;const pre:GameState={...s,player:before};
 const lesson=activeSchoolLesson(s);if(lesson){const index=events.findIndex(e=>e.actor===s.player.id&&e.semantic?.kind==='cultivation_learn');
  const src=captureLessonStudy(pre,s,x.c,lesson,a,s.world.tick)??(index>=0&&ids[index]?captureLessonLearn(pre,s,x.c,lesson,events,String(ids[index]),s.world.tick):null)??
   captureLessonCultivation(pre,s,x.c,lesson,a,String(ids.find(n=>n>0)??''),s.world.tick);if(src)stageLessonSource(s,lesson,src);
 }
 const targets=[...(x.inner.assessment?.status==='pending'&&x.inner.assessment.path==='promise'?[x.inner.assessment.id]:[]),...(lesson&&lesson.completedTick===undefined?[lesson.id]:[])];
 for(const id of targets){const binding=captureTaskAcceptance(pre,s,x.c,id,a,s.world.tick);if(binding)schoolMutation(s).tasks.push(binding);}
 for(const b of x.tasks){const kind=b.bindingId===x.inner.assessment?.id?'inner_promise':'fulfill',src=captureTaskDelivery(pre,s,x.c,b,a,s.world.tick,kind);if(!src)continue;
  if(kind==='inner_promise'&&x.inner.assessment?.status==='pending'){const result=planInnerProve(s.player,x.c,x.k,x.inner,src,x.inner.revision,innerContext(s,'promise'));
   if(result.ok){schoolMutation(s).inner.push({before:x.inner,after:result.value});x.inner=result.value;schoolMutation(s).sources.push(src);x.sources.push(src);}}
  else if(lesson&&b.bindingId===lesson.id)stageLessonSource(s,lesson,src);
 }
 const arena=x.inner.assessment;if(arena?.path==='arena'&&arena.status==='pending'){const src=captureArenaChampion(before,s.player,x.c,arena,arenaRosterIds(s),s.world.tick);
  if(src){const p:Player={...s.player,flags:{...s.player.flags,battle:undefined}},result=planInnerProve(p,x.c,x.k,x.inner,src,x.inner.revision,{...innerContext(s,'arena'),available:true});
   if(result.ok){schoolMutation(s).inner.push({before:x.inner,after:result.value});x.inner=result.value;schoolMutation(s).sources.push(src);x.sources.push(src);}}}
 const changes=s.schoolMutation;if(!changes)return;
 for(const src of changes.sources)repo.putSource(src);
 for(const step of changes.inner)repo.saveInner(s.player,x.c,x.k,step.before,step.after);
 for(const step of changes.mentor)repo.saveMentor(s.player,x.c,x.k,step.before,step.after);
 for(const step of changes.lessons)repo.saveLesson(s.player,x.c,x.k,step.before,step.after);
 for(const b of changes.tasks)support.bind(b);
 if(changes.selectedLessonId)support.select(s.player.id,x.c.id,changes.selectedLessonId);
 if(changes.aid)aid.commit(changes.aid,x.worldId);
 for(const src of changes.sources){let i=events.findIndex(e=>e.schoolSourceId===src.id);if(i<0)i=events.findIndex(e=>e.actor===s.player.id);if(i>=0&&ids[i])support.link(src.id,ids[i]!);}
}
export interface SchoolControl {key:string;label:string;enabled:boolean;reason?:string;confirm?:string;action:{type:string;id?:string;name?:string;text?:string};}
export interface SchoolView {sectName:string;rank:string;notice:string;teacherId?:string;inner:SchoolControl[];assessment?:InnerAssessmentView;mentors:{id:string;key:string;name:string;home:string;lines:string[];controls:SchoolControl[];life?:ReturnType<typeof mentorLifeView>}[];
 courses:{key:string;name:string;selected:boolean;status:string;control:SchoolControl}[];current?:{mentorId:string;name:string;status:string;controls:SchoolControl[]};}
export function schoolView(p:Player,w:WorldState):SchoolView|undefined {
 return withMentorViewRead(w,()=>readSchoolView(p,w));
}
function readSchoolView(p:Player,w:WorldState):SchoolView|undefined {
 let x:SchoolContext|undefined;try{x=schoolContext(p,w);}catch{return;}
 if(!x)return;const state:GameState={player:p,world:w,schoolContext:x},valid=hasInnerProof(p,x.c,x.k,x.inner,x.innerSource),inner:SchoolControl[]=[];
 const addInner=(key:string,label:string,path:string,name:string,enabled:boolean,reason='')=>{if(name==='apply'){const result=planInnerApply(p,x!.c,x!.k,x!.inner,path as InnerPath,x!.inner.revision,innerContext(state,path as InnerPath));enabled=result.ok;reason=result.ok?'':schoolReason(result.reason);}inner.push({key,label,enabled,...(!enabled&&reason?{reason}:{}),action:{type:'sect_inner',id:path,name,text:String(x!.inner.revision)}});};
 if(!valid&&(!x.inner.assessment||x.inner.assessment.status==='withdrawn')){addInner('inner:promise','登记守诺考察','promise','apply',p.loc===x.c.departments.office,'在本宗事务堂执事面前登记');addInner('inner:skill','申请监督试招','skill','apply',p.loc===x.c.departments.teaching,'在本宗传功堂讲师面前申请');if(arenaRosterIds(state).length)addInner('inner:arena','登记小比夺魁考察','arena','apply',p.loc===x.c.departments.office,'在本宗事务堂执事面前登记');}
 else if(!valid){addInner('inner:confirm','确认正式内门','promise','confirm',!!x.innerSource&&x.inner.assessment?.status==='passed'&&p.loc===x.c.departments.office,'考察完成后，到本宗事务堂确认');addInner('inner:withdraw','撤回考察','promise','withdraw',!p.flags.battle);}
 const mentors=x.k.mentors.flatMap(m=>{if(m.kind!=='independent')return [];const q=schoolProvider(x!.c,m),ctx={tick:w.tick,playerAvailable:!p.flags.journey&&p.hp>0,providerId:q.id,providerLoc:x!.present[q.id]?.loc??'',providerAvailable:x!.present[q.id]?.available??false,
  inner:x!.inner,innerSource:x!.innerSource!,effectiveContractId:x!.effectiveContractId};
  const view=mentorChoiceView(p,x!.c,x!.k,x!.mentor,m.key,ctx);const controls:SchoolControl[]=view.options.map(o=>({key:'mentor:'+m.key+':'+o.verb,label:o.label,enabled:o.enabled,...(o.reason?{reason:schoolReason(o.reason)}:{}),
   ...(o.verb==='confirm'?{confirm:'确认拜'+view.mentor.name+'为师？每人只能有一位有效师傅。'}:{}),
   action:{type:'sect_master',id:m.key,name:o.verb,text:JSON.stringify({revision:o.expectedRevision,profileRef:o.profileRef,...(o.invitationId?{invitationId:o.invitationId}:{})})}}));
  if(x!.mentor.contract?.mentorId===q.id&&x!.mentor.contract.endedTick===undefined)controls.push({key:'mentor:end',label:'结束此师承',enabled:true,confirm:'明确结束当前师承？已学能力与合法所得保留，重拜不会补发扶持。',action:{type:'sect_master',id:m.key,name:'end',text:JSON.stringify({revision:x!.mentor.revision,profileRef:m.profileRef,contractId:x!.mentor.contract.id})}});
  if(w.mentorLife&&x!.mentor.contract?.mentorId===q.id&&x!.mentor.contract.endedTick===undefined)controls.push({key:'mentor:return',label:w.npc[q.id]?.loc===q.loc?'请师傅留堂授课':'请师傅返堂授课',enabled:p.loc===w.npc[q.id]?.loc&&livingWorldActorAvailable(w,q.id)&&!p.flags.journey&&!p.flags.battle,
   reason:'请本师弟子与师傅当面约课；返回后会在授课处短时候课。',action:{type:'sect_master',id:m.key,name:'return',text:JSON.stringify({revision:x!.mentor.revision,profileRef:m.profileRef,contractId:x!.mentor.contract.id})}});
  return [{id:q.id,key:m.key,name:view.mentor.name,home:q.loc,life:mentorLifeView(w,p,q.id),lines:[view.initialRealm+' · 主修'+view.mentor.primary.name,...view.abilities.map(a=>a.name+'：'+a.desc)],controls}];});
 const contract=x.mentor.contract,teacher=contract&&x.k.mentors.find(m=>m.key===contract.mentorKey),l=activeSchoolLesson(state);
 const courses=contract&&contract.endedTick===undefined&&teacher?.kind==='independent'?teacher.courses.map(course=>({key:course.lesson,name:studyRowOf(course.lesson).name,selected:l?.lessonKey===course.lesson,status:x!.lessons.find(l=>l.contractId===contract.id&&l.lessonKey===course.lesson)?.completedTick!==undefined?'已完成':'可选择',
  control:{key:'course:'+course.lesson,label:'选择这门课',enabled:p.loc===teacher.profile.home&&x!.present[teacher.profile.binding.npcId]?.loc===p.loc&&x!.present[teacher.profile.binding.npcId]?.available===true,action:{type:'sect_lesson',name:'accept',id:course.lesson}} as SchoolControl})):[];
 const current=l?{mentorId:contract!.mentorId,name:isStudyKey(l.lessonKey)?studyRowOf(l.lessonKey).name:l.lessonKey,status:l.completedTick!==undefined?'已完成':`${p.arts.includes(l.lessonKey)?'已习得':'待参悟'} · ${l.practiceId?'已练习':'待实际练习'} · ${l.fulfillId?'已履约':'待本宗新日常'}`,
  controls:([...(['book','medicine','treasure'] as const).map(kind=>{const plan=planMentorAid(p,x!.c,x!.k,l,kind,aidContext(state,l));return {key:'aid:'+kind,label:kind==='book'?'请求传授讲义':kind==='medicine'?'领取练习丹药':'领取课程法宝',enabled:plan.ok,...(!plan.ok?{reason:schoolReason(plan.reason)}:{}),action:{type:'sect_aid',name:kind}};}),
   {key:'guidance',label:'请师傅指导修行',enabled:false,action:{type:'sect_guidance'}}] as SchoolControl[])}:undefined;
 if(current&&teacher?.kind==='independent')current.controls[current.controls.length-1]!.enabled=p.loc===teacher.profile.home;
 const assessment=innerAssessmentView(p,w,x,valid,inner);
 return {sectName:x.c.name,rank:valid?'正式内门':'外门或待入宗',notice:valid?'先了解不同师傅，再自行申请；确认前不会建立师承。':'筑基一层、本宗外门：'+(arenaRosterIds(state).length?'守诺、技艺、小比夺魁三条路':'守诺、技艺两条路')+'任选其一，完成后回事务堂确认内门。',...(contract&&contract.endedTick===undefined?{teacherId:contract.mentorId}:{}),inner,...(assessment?{assessment}:{}),mentors,courses,...(current?{current}:{})};
}
