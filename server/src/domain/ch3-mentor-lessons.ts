/** CH3-G4-LESSONS: no grants here. Original study/learn and combat remain numerical authority. */
import type { GameState,Player } from './types.ts';
import type { SectConfig } from './data/sects.ts';
import { validateSchool,schoolProvider,schoolCourse,type SchoolConfig } from './data/ch3-school.ts';
import { studyRowOf,isSectSpellKey } from './data/sect-lessons.ts';
import { studyRefusal } from './sect-study.ts';
import { economyOf } from './sect-economy.ts';
import { itemCount } from './store.ts';
import { hasInnerProof,type InnerRecord } from './ch3-inner.ts';
import { parseMentorContract,type MentorContract } from './ch3-mentor-contract.ts';
import { exact,record,natural,identity,matchingSource,parseSchoolSource,deny,success,type Plan,type SchoolSource } from './ch3-school-types.ts';
export interface LessonRecord {version:1;id:string;actor:string;sectId:string;contractId:string;lessonKey:string;revision:number;acceptedTick:number;startTaskSeq:number;alreadyLearned:boolean;preOwnedHandout:boolean;studyId?:string;grantId?:string;learnId?:string;practiceId?:string;fulfillId?:string;completedTick?:number;}
export interface LessonContext {tick:number;inner:InnerRecord;innerSource:SchoolSource;contract:MentorContract;mentorId:string;mentorLoc:string;mentorAvailable:boolean;playerAvailable:boolean;lessonKey?:string;}
export function lessonId(contract:MentorContract,key:string):string {return `lesson:${contract.id}:${key}`;}
export function parseLesson(raw:unknown,actor:string,sect:string):LessonRecord|null {
 if(!record(raw)||!exact(raw,['version','id','actor','sectId','contractId','lessonKey','revision','acceptedTick','startTaskSeq','alreadyLearned','preOwnedHandout'],['studyId','grantId','learnId','practiceId','fulfillId','completedTick'])||raw.version!==1||raw.actor!==actor||raw.sectId!==sect||![actor,sect,raw.id,raw.contractId,raw.lessonKey].every(identity)||raw.id!==`lesson:${raw.contractId}:${raw.lessonKey}`||!natural(raw.revision)||raw.revision<1||!natural(raw.acceptedTick)||!natural(raw.startTaskSeq)||typeof raw.alreadyLearned!=='boolean'||typeof raw.preOwnedHandout!=='boolean')return null;
 for(const key of ['studyId','grantId','learnId','practiceId','fulfillId'])if(Object.hasOwn(raw,key)&&!identity(raw[key]))return null;
 if(raw.learnId!==undefined&&raw.studyId===undefined&&raw.grantId===undefined&&!raw.preOwnedHandout||raw.preOwnedHandout&&(raw.studyId!==undefined||raw.grantId!==undefined)||raw.alreadyLearned&&(raw.studyId!==undefined||raw.grantId!==undefined||raw.learnId!==undefined))return null;
 if(Object.hasOwn(raw,'completedTick')&&(!natural(raw.completedTick)||raw.completedTick<raw.acceptedTick||!raw.practiceId||!raw.fulfillId||!raw.alreadyLearned&&!raw.learnId))return null;
 return structuredClone(raw) as unknown as LessonRecord;
}
function eligibility(p:Player,c:SectConfig,k:SchoolConfig,ctx:LessonContext):string {
 validateSchool(c,k);const q=parseMentorContract(ctx.contract,p.id,c.id);if(!q||q.endedTick!==undefined||!hasInnerProof(p,c,k,ctx.inner,ctx.innerSource))return 'effective_own_contract_required';
 if(!natural(ctx.tick)||ctx.tick<q.startedTick)return 'invalid_tick';if(!ctx.playerAvailable||p.hp<=0||p.flags.battle)return 'player_unavailable';const m=k.mentors.find(m=>m.key===q.mentorKey);if(!m||q.mentorId!==schoolProvider(c,m).id||q.profileRef!==schoolProvider(c,m).profileRef)return 'mentor_configuration_changed';return '';
}
export function planLessonAccept(p:Player,c:SectConfig,k:SchoolConfig,raw:unknown,ctx:LessonContext):Plan<LessonRecord> {
 const reason=eligibility(p,c,k,ctx);if(reason)return deny(reason);const m=k.mentors.find(x=>x.key===ctx.contract.mentorKey)!,course=schoolCourse(m,ctx.lessonKey);if(!course)return deny('course_not_taught');const provider=schoolProvider(c,m);
 if(ctx.mentorId!==ctx.contract.mentorId||ctx.mentorLoc!==p.loc||p.loc!==provider.loc||!ctx.mentorAvailable)return deny('mentor_unavailable');
 if(raw!==undefined){const old=parseLesson(raw,p.id,c.id);return old&&old.id===lessonId(ctx.contract,course.lesson)?success(old):deny('invalid_lesson_record');}
 const seq=economyOf(p).seq??0;if(!natural(seq))return deny('invalid_task_ledger');
 return success({version:1,id:lessonId(ctx.contract,course.lesson),actor:p.id,sectId:c.id,contractId:ctx.contract.id,lessonKey:course.lesson,revision:1,acceptedTick:ctx.tick,startTaskSeq:seq,alreadyLearned:p.arts.includes(course.lesson),preOwnedHandout:itemCount(p,studyRowOf(course.lesson).book)>0});
}
export function lessonStudyQuote(s:GameState,c:SectConfig,k:SchoolConfig,raw:unknown,ctx:LessonContext):Plan<{action:{type:'sect_study';id:string;name:string;text:string};cost:number;book:string}> {
 const reason=eligibility(s.player,c,k,ctx);if(reason)return deny(reason);const r=parseLesson(raw,s.player.id,c.id),m=k.mentors.find(x=>x.key===ctx.contract.mentorKey)!,course=schoolCourse(m,ctx.lessonKey??r?.lessonKey);if(!r||!course||r.contractId!==ctx.contract.id||r.lessonKey!==course.lesson)return deny('invalid_lesson_record');if(r.alreadyLearned||s.player.arts.includes(r.lessonKey))return deny('already_learned');
 if(r.preOwnedHandout)return deny('handout_already_owned');if(m.kind==='independent')return deny('mentor_aid_not_ready');
 const refusal=studyRefusal(s,c.roles.lecturer,course.lesson,false);if(refusal)return deny(refusal);const row=studyRowOf(course.lesson);return success({action:{type:'sect_study',id:c.roles.lecturer,name:course.lesson,text:String(economyOf(s.player).lessonSeq??0)},cost:row.cost,book:row.book});
}
export function planLessonSource(p:Player,c:SectConfig,k:SchoolConfig,raw:unknown,source:SchoolSource,priorSources:readonly SchoolSource[],expected:number,ctx:LessonContext):Plan<LessonRecord> {
 if(!source||!parseSchoolSource(source))return deny('invalid_lesson_source');
 const reason=eligibility(p,c,k,ctx);if(reason)return deny(reason);const r=parseLesson(raw,p.id,c.id),m=k.mentors.find(x=>x.key===ctx.contract.mentorKey)!,course=schoolCourse(m,ctx.lessonKey??r?.lessonKey);if(!r||!course||r.contractId!==ctx.contract.id||r.lessonKey!==course.lesson)return deny('invalid_lesson_record');if(r.revision!==expected)return deny('stale');if(r.completedTick!==undefined)return deny('lesson_completed');if(!natural(r.revision+1)||ctx.tick<r.acceptedTick)return deny('invalid_tick_or_sequence');
 const fact=matchingSource(source,p.id,c.id,r.id,source.kind);if(!fact||fact.tick<r.acceptedTick||fact.tick>ctx.tick||!['study','mentor_grant','learn','practice','exercise','fulfill'].includes(fact.kind))return deny('invalid_lesson_source');const d=fact.detail,next={...r,revision:r.revision+1};
 const bound=(id:string|undefined,kind:'study'|'learn'|'mentor_grant')=>priorSources.find(x=>x.id===id&&!!matchingSource(x,p.id,c.id,r.id,kind));
 if(fact.kind==='study'){const row=studyRowOf(course.lesson),validProvider=d.free===true?!isSectSpellKey(course.lesson)&&d.providerId===c.roles.librarian&&d.paidLow===0:d.providerId===c.roles.lecturer&&d.paidLow===row.cost;if(r.alreadyLearned||r.preOwnedHandout||r.studyId||d.lessonKey!==r.lessonKey||!validProvider||d.book!==row.book)return deny('invalid_study_source');next.studyId=fact.id;}
 if(fact.kind==='mentor_grant'){if(m.kind!=='independent'||r.alreadyLearned||r.preOwnedHandout||r.studyId||r.grantId||d.lessonKey!==r.lessonKey||d.providerId!==ctx.contract.mentorId||d.profileRef!==ctx.contract.profileRef||d.book!==studyRowOf(course.lesson).book||itemCount(p,String(d.book))<1)return deny('invalid_grant_source');next.grantId=fact.id;}
 if(fact.kind==='learn'){const study=bound(r.studyId,'study')??bound(r.grantId,'mentor_grant');if(r.alreadyLearned||r.learnId||!study&&!r.preOwnedHandout||study&&study.tick>fact.tick||d.lessonKey!==r.lessonKey||!p.arts.includes(r.lessonKey))return deny('invalid_learn_source');next.learnId=fact.id;}
 if(fact.kind==='practice'){if(!['shield','edge'].includes(course.practice))return deny('wrong_practice_mode');const learn=bound(r.learnId,'learn');if(r.practiceId||d.lessonKey!==r.lessonKey||!p.arts.includes(r.lessonKey)||!r.alreadyLearned&&(!learn||learn.tick>fact.tick))return deny('learning_required');if(course.practice==='shield'?(d.usedAbility!=='spell_aegis'||Number(d.shieldAbsorbed)<1):(d.usedAbility!=='passive:sect_edge'||d.atkDelta!==2))return deny('practice_not_passed');next.practiceId=fact.id;}
 if(fact.kind==='exercise'){const learn=bound(r.learnId,'learn');if(r.practiceId||d.lessonKey!==r.lessonKey||!p.arts.includes(r.lessonKey)||!r.alreadyLearned&&(!learn||learn.tick>fact.tick))return deny('learning_required');if(!['fire','cultivation','step'].includes(course.practice)||d.mode!==course.practice||Number(d.value)<1)return deny('practice_not_passed');next.practiceId=fact.id;}
 if(fact.kind==='fulfill'){if(r.fulfillId||!k.promiseKeys.includes(d.dailyKey as 'garden')||Number(d.taskSeq)<=r.startTaskSeq||Number(d.acceptedTick)<r.acceptedTick||Number(d.acceptedTick)>fact.tick||d.delivered!==true||d.done!==d.required)return deny('fulfillment_not_passed');next.fulfillId=fact.id;}
 if(next.practiceId&&next.fulfillId&&(next.alreadyLearned||next.learnId))next.completedTick=ctx.tick;return success(next);
}
