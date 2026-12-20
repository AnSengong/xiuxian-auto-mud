/** Finite, rule-settled mentor support. No model text, caller quantities or database access. */
import type { Player } from './types.ts';
import type { SectConfig } from './data/sects.ts';
import { validateSchool,schoolProvider,schoolCourse,type SchoolConfig } from './data/ch3-school.ts';
import { parseLesson,type LessonRecord,type LessonContext } from './ch3-mentor-lessons.ts';
import { parseMentorContract } from './ch3-mentor-contract.ts';
import { hasInnerProof } from './ch3-inner.ts';
import { addItem,itemCount } from './store.ts';
import { isStudyKey,studyRowOf } from './data/sect-lessons.ts';
import { exact,identity,natural,record,matchingSource,deny,success,type Plan,type SchoolSource } from './ch3-school-types.ts';
import { sourceFact } from './ch3-school-sources.ts';
export type MentorAidKind='book'|'medicine'|'treasure';
export interface MentorAidReceipt {version:1;id:string;actor:string;sectId:string;group:string;kind:MentorAidKind;
 mentorId:string;profileRef:string;contractId:string;lessonId:string;lessonKey:string;item:string;quantity:number;tick:number;sourceId:string;}
export interface MentorAidContext extends LessonContext {receipts:readonly MentorAidReceipt[];completed:readonly LessonRecord[];sources:readonly SchoolSource[];}
export interface MentorAidPlan {player:Player;receipt:MentorAidReceipt;source:SchoolSource;}
export function parseMentorAid(raw:unknown):MentorAidReceipt|null {
 if(!record(raw)||!exact(raw,['version','id','actor','sectId','group','kind','mentorId','profileRef','contractId','lessonId','lessonKey','item','quantity','tick','sourceId'])||raw.version!==1||
  ![raw.id,raw.actor,raw.sectId,raw.group,raw.mentorId,raw.profileRef,raw.contractId,raw.lessonId,raw.lessonKey,raw.sourceId].every(identity)||
  !/^profile:v1:[a-f0-9]{64}$/.test(String(raw.profileRef))||!['book','medicine','treasure'].includes(String(raw.kind))||
  typeof raw.item!=='string'||!raw.item.length||raw.item.length>100||!natural(raw.tick)||!natural(raw.quantity)||
  raw.quantity!==(raw.kind==='medicine'?2:1)||raw.id!==`aid:${raw.sectId}:${raw.actor}:${raw.group}`||
  !(raw.kind==='book'?/^book:[123]$/.test(String(raw.group)):raw.group===`${raw.kind}:1`))return null;
 return structuredClone(raw) as unknown as MentorAidReceipt;
}
function source(ctx:MentorAidContext,id:string|undefined,l:LessonRecord,kind:SchoolSource['kind']):SchoolSource|undefined {
 const raw=ctx.sources.find(s=>s.id===id);return matchingSource(raw,l.actor,l.sectId,l.id,kind)??undefined;
}
export function verifiedCompletedLessons(ctx:MentorAidContext,p:Player,c:SectConfig):LessonRecord[] {
 return ctx.completed.filter(raw=>{const l=parseLesson(raw,p.id,c.id);if(!l||l.completedTick===undefined||!isStudyKey(l.lessonKey)||!p.arts.includes(l.lessonKey))return false;
  const practice=source(ctx,l.practiceId,l,'practice')??source(ctx,l.practiceId,l,'exercise'),fulfilled=source(ctx,l.fulfillId,l,'fulfill');
  const learned=l.alreadyLearned||!!source(ctx,l.learnId,l,'learn');return !!practice&&!!fulfilled&&learned&&practice.tick<=l.completedTick&&fulfilled.tick<=l.completedTick;});
}
export function planMentorAid(p:Player,c:SectConfig,k:SchoolConfig,raw:unknown,kind:MentorAidKind,ctx:MentorAidContext):Plan<MentorAidPlan> {
 validateSchool(c,k);const l=parseLesson(raw,p.id,c.id),contract=parseMentorContract(ctx.contract,p.id,c.id),m=k.mentors.find(m=>m.key===contract?.mentorKey);
 if(!l||!contract||contract.endedTick!==undefined||l.contractId!==contract.id||!m||m.kind!=='independent'||
  !hasInnerProof(p,c,k,ctx.inner,ctx.innerSource)||contract.profileRef!==m.profileRef||contract.mentorId!==schoolProvider(c,m).id||!schoolCourse(m,l.lessonKey))return deny('effective_own_contract_required');
 if(ctx.mentorId!==contract.mentorId||p.loc!==m.profile.home||ctx.mentorLoc!==p.loc||!ctx.mentorAvailable||!ctx.playerAvailable||p.flags.battle||p.hp<=0)return deny('mentor_unavailable');
 if(!natural(ctx.tick)||ctx.tick<l.acceptedTick)return deny('invalid_tick');
 if(ctx.receipts.some(r=>!parseMentorAid(r)||r.actor!==p.id||r.sectId!==c.id))return deny('invalid_aid_history');
 const completed=verifiedCompletedLessons(ctx,p,c),count=new Set(completed.map(l=>l.lessonKey)).size;
 let group:string,item:string,quantity=1;
 if(kind==='book'){
  if(!isStudyKey(l.lessonKey)||p.arts.includes(l.lessonKey))return deny('already_learned');item=studyRowOf(l.lessonKey).book;
  if(itemCount(p,item)>0)return deny('handout_already_owned');
  const stage=[1,2,3].find(n=>!ctx.receipts.some(r=>r.group===`book:${n}`));if(!stage)return deny('book_support_exhausted');
  if(count<stage-1)return deny('complete_previous_course');group=`book:${stage}`;
 }else if(kind==='medicine'){
  if(!source(ctx,l.practiceId,l,'practice')&&!source(ctx,l.practiceId,l,'exercise'))return deny('practice_required');
  group='medicine:1';item=m.profile.aidOptions.medicine[0]!;quantity=2;
 }else if(kind==='treasure'){
  if(!completed.some(x=>x.id===l.id))return deny('course_completion_required');group='treasure:1';item=m.profile.aidOptions.treasures[0]!;
 }else return deny('unknown_aid_kind');
 if(ctx.receipts.some(r=>r.group===group))return deny('aid_already_claimed');
 const receiptId=`aid:${c.id}:${p.id}:${group}`;
 const fact=sourceFact(p.id,c.id,l.id,kind==='book'?'mentor_grant':'mentor_aid',receiptId,ctx.tick,
  kind==='book'?{lessonKey:l.lessonKey,providerId:contract.mentorId,profileRef:m.profileRef,receiptId,book:item,quantity,handoutAdded:true,entitlementGroup:group}:
   {lessonKey:l.lessonKey,providerId:contract.mentorId,profileRef:m.profileRef,receiptId,item,quantity,aidKind:kind,entitlementGroup:group});
 const receipt:MentorAidReceipt={version:1,id:receiptId,actor:p.id,sectId:c.id,group,kind,mentorId:contract.mentorId,profileRef:m.profileRef,
  contractId:contract.id,lessonId:l.id,lessonKey:l.lessonKey,item,quantity,tick:ctx.tick,sourceId:fact.id};
 if(!parseMentorAid(receipt))return deny('invalid_aid_plan');const next=structuredClone(p);addItem(next,item,quantity);
 return success({player:next,receipt,source:fact});
}
