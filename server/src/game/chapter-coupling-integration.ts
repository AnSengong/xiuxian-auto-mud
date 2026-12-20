/** Original Repository history -> scoped personal rule facts. No repairs, grants, SQL or public Knowledge writes. */
import type {Player,WorldState} from '../domain/types.ts';
import {chapterCouplingEnabled,withChapter3History,type Chapter3HistoryFacts} from '../domain/chapter3-personal-facts.ts';
import {CH3_SCHOOL_ENABLED,CH3_CLINIC_ENABLED,CH3_TOURNAMENT_ENABLED} from '../shared/config.ts';
import {selectedSectId} from '../domain/sect-account.ts';
import {isSectMember} from '../domain/sect-membership.ts';
import {sectConfig} from '../domain/data/sects.ts';
import {worldSeedOf} from '../domain/store.ts';
import {makeSchoolConfig,withIndependentSchool,schoolCourse,schoolProvider} from '../domain/data/ch3-school.ts';
import {SchoolDraftRepository} from '../db/repositories/ch3-school-draft-repo.ts';
import {SchoolSupportRepository} from '../db/repositories/ch3-school-support-repo.ts';
import {MentorProfileDraftRepository} from '../db/repositories/ch3-mentor-profile-draft-repo.ts';
import {mentorProfileRef} from '../domain/ch3-mentor-profile.ts';
import {ClinicDraftRepository} from '../db/repositories/ch3-clinic-draft-repo.ts';
import {PUBLIC_CLINICS} from '../domain/data/ch3-danxia-visitor.ts';
import {TournamentRepository} from '../db/repositories/ch3-tournament-repo.ts';
import {getDb} from '../db/driver.ts';
import {studyRowOf,isStudyKey} from '../domain/data/sect-lessons.ts';

function courseCompleted(p:Player,w:WorldState):string|undefined {
 const sid=selectedSectId(p),c=sectConfig(sid);if(!c||!isSectMember(p))return;
 const repo=new SchoolDraftRepository(),support=new SchoolSupportRepository();
 for(const l of repo.lessons(p.id,sid)){
  if(l.completedTick===undefined||l.completedTick>w.tick||!isStudyKey(l.lessonKey))continue;
  const contract=repo.historicalContract(l.contractId,p.id,sid);
  if(!contract||contract.startedTick>l.acceptedTick||contract.endedTick!==undefined&&contract.endedTick<l.completedTick)continue;
  let config=c;
  if(contract.profileRef){
   const profile=new MentorProfileDraftRepository().get('shared',contract.mentorId);
   if(!profile||profile.worldId!=='shared'||profile.worldSeed!==worldSeedOf(w)||profile.sectId!==sid
    ||profile.binding.npcId!==contract.mentorId||profile.binding.slot!==contract.mentorKey||mentorProfileRef(profile)!==contract.profileRef)continue;
   const profiles=c.mentors?.members.map(b=>new MentorProfileDraftRepository().get('shared',b.npcId));
   if(!profiles||profiles.some(p=>!p||p.worldId!=='shared'||p.worldSeed!==worldSeedOf(w)||p.sectId!==sid))continue;
   config=withIndependentSchool(c,profiles.filter((p):p is NonNullable<typeof p>=>!!p));
  }else config={...c,mentors:undefined};
  const k=makeSchoolConfig(config),mentor=k.mentors.find(m=>m.key===contract.mentorKey),course=mentor&&schoolCourse(mentor,l.lessonKey);
  if(!mentor||!course||schoolProvider(config,mentor).id!==contract.mentorId||schoolProvider(config,mentor).profileRef!==contract.profileRef)continue;
  const ids:number[]=[],times:Record<string,number>={};let valid=true;
  for(const [field,kind]of [['studyId','study'],['grantId','mentor_grant'],['learnId','learn'],['practiceId','practice'],['fulfillId','fulfill']] as const){
   const id=l[field];if(!id){if(field==='practiceId'||field==='fulfillId'||field==='learnId'&&!l.alreadyLearned)valid=false;continue;}
   const source=repo.source(id),event=support.sourceEvent(id);
   if(!source||source.actor!==p.id||source.sectId!==sid||source.bindingId!==l.id||source.tick<l.acceptedTick||source.tick>l.completedTick
    ||source.kind!==kind&&!(kind==='practice'&&source.kind==='exercise')||!event||event.actor!==p.id||event.audience!=='self'||event.tick!==source.tick
    ||kind!=='fulfill'&&source.detail.lessonKey!==l.lessonKey){valid=false;break;}
   const d=source.detail;
   if(kind==='study'&&(d.book!==studyRowOf(l.lessonKey).book||d.providerId!==(d.free===true?c.roles.librarian:c.roles.lecturer)||d.paidLow!==(d.free===true?0:studyRowOf(l.lessonKey).cost)))valid=false;
   if(kind==='mentor_grant'&&(d.providerId!==contract.mentorId||d.profileRef!==contract.profileRef||d.book!==studyRowOf(l.lessonKey).book))valid=false;
   if(kind==='fulfill'&&(!k.promiseKeys.includes(d.dailyKey as 'garden')||d.delivered!==true||d.done!==d.required||Number(d.taskSeq)<=l.startTaskSeq||Number(d.acceptedTick)<l.acceptedTick||Number(d.acceptedTick)>source.tick))valid=false;
   if(kind==='practice'){
    if(source.kind==='exercise'?!['fire','cultivation','step'].includes(course.practice)||d.mode!==course.practice||Number(d.value)<1:
     course.practice==='shield'?d.usedAbility!=='spell_aegis'||Number(d.shieldAbsorbed)<1:course.practice!=='edge'||d.usedAbility!=='passive:sect_edge'||d.atkDelta!==2)valid=false;
   }
   ids.push(event.id);
   times[field]=source.tick;
  }
  if(!l.alreadyLearned&&(times.learnId===undefined||times.learnId>(times.practiceId??-1)
   ||!l.preOwnedHandout&&(times.studyId===undefined&&times.grantId===undefined||(times.studyId??times.grantId??0)>times.learnId)))valid=false;
  if(l.studyId&&l.grantId)valid=false;
  if(valid&&new Set(ids).size===ids.length)return sid;
 }
}
/** Old absent/incomplete/corrupt source rows suppress only the new private echo. OFF does zero Repository reads. */
export function withChapterCouplingFacts<T>(w:WorldState,p:Player,read:()=>T):T {
 if(!chapterCouplingEnabled()||!Number.isSafeInteger(w.tick)||w.tick<0||!Number.isSafeInteger(w.day)||w.day<0)return read();
 const facts:Chapter3HistoryFacts={ownerId:p.id,worldId:'shared'};
 if(CH3_SCHOOL_ENABLED)try{facts.courseSectId=courseCompleted(p,w);}catch{/* historical evidence is unavailable; retain the original route */}
 if(CH3_CLINIC_ENABLED)for(const c of PUBLIC_CLINICS)try{
  if(new ClinicDraftRepository(getDb()).completedForOwner(c,'shared',p.id,w.day,w.tick)){facts.clinicFulfilled=true;break;}
 }catch{/* no fabricated fulfillment */}
 if(CH3_TOURNAMENT_ENABLED)try{if(new TournamentRepository().personalSweep('shared',p.id,w.day,w.tick))facts.tournamentSweep=true;}catch{/* no fallback from rank or current realm */}
 return withChapter3History(w,p,facts,read);
}
