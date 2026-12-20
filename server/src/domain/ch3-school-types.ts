/** Closed, private rule facts. Source rows are minted only by server settlement hooks. */
export type Plan<T>={ok:true;value:T}|{ok:false;reason:string};
export const deny=<T>(reason:string):Plan<T>=>({ok:false,reason});
export const success=<T>(value:T):Plan<T>=>({ok:true,value});
export const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
export const natural=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
export const identity=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_:.\-]{1,240}$/.test(v);
export const exact=(o:Record<string,unknown>,required:readonly string[],optional:readonly string[]=[])=>required.every(k=>Object.hasOwn(o,k))&&Object.keys(o).every(k=>required.includes(k)||optional.includes(k));
export type SourceKind='inner_skill'|'inner_promise'|'inner_arena'|'study'|'learn'|'practice'|'exercise'|'mentor_grant'|'mentor_aid'|'fulfill';
export interface SchoolSource {version:1;id:string;actor:string;sectId:string;bindingId:string;kind:SourceKind;tick:number;detail:Record<string,string|number|boolean>;}
const DETAILS:Record<SourceKind,readonly string[]>={
 inner_skill:['battleId','attendantId','outcome','rounds','guardedHeavy'],
 inner_promise:['taskSeq','recipeId','recipeRevision','dailyKey','done','required','acceptedTick','delivered'],
 inner_arena:['round','wins','total'],
 study:['lessonKey','providerId','paidLow','book','lessonSeq','handoutAdded','free'],
 learn:['lessonKey','eventId','heldHandout','newlyLearned','bookRetained'],
 practice:['lessonKey','battleId','usedAbility','shieldAbsorbed','atkDelta'],
 mentor_grant:['lessonKey','providerId','profileRef','receiptId','book','quantity','handoutAdded','entitlementGroup'],
 mentor_aid:['lessonKey','providerId','profileRef','receiptId','item','quantity','aidKind','entitlementGroup'],
 exercise:['lessonKey','operationId','mode','value'],
 fulfill:['taskSeq','recipeId','recipeRevision','dailyKey','done','required','acceptedTick','delivered']
};
export function parseSchoolSource(raw:unknown):SchoolSource|null {
 if(!record(raw)||!exact(raw,['version','id','actor','sectId','bindingId','kind','tick','detail'])||raw.version!==1||![raw.id,raw.actor,raw.sectId,raw.bindingId].every(identity)||!natural(raw.tick)||typeof raw.kind!=='string'||!Object.hasOwn(DETAILS,raw.kind)||!record(raw.detail))return null;
 const kind=raw.kind as SourceKind,d=raw.detail;if(!exact(d,DETAILS[kind])||Object.values(d).some(v=>typeof v==='number'?!natural(v):typeof v!=='string'&&typeof v!=='boolean'))return null;
 const text=(k:string)=>typeof d[k]==='string'&&d[k].length>0&&d[k].length<=240,number=(k:string)=>natural(d[k]);
 if(kind==='inner_arena'&&(!number('round')||!number('total')||Number(d.total)<1||!number('wins')||Number(d.wins)>Number(d.total)))return null;
 if(kind==='inner_skill'&&(!identity(d.battleId)||!identity(d.attendantId)||!['player_won','player_lost','round_limit','withdrawn'].includes(String(d.outcome))||!number('rounds')||Number(d.rounds)>10||!number('guardedHeavy')||Number(d.guardedHeavy)>Number(d.rounds)))return null;
 if((kind==='inner_promise'||kind==='fulfill')&&(!number('taskSeq')||Number(d.taskSeq)<1||!identity(d.recipeId)||!identity(d.recipeRevision)||!['garden','mine','forge'].includes(String(d.dailyKey))||!number('done')||!number('required')||Number(d.required)<1||!number('acceptedTick')||typeof d.delivered!=='boolean'))return null;
 if(kind==='study'&&(!identity(d.lessonKey)||!identity(d.providerId)||!number('paidLow')||!text('book')||!number('lessonSeq')||Number(d.lessonSeq)<1||d.handoutAdded!==true||typeof d.free!=='boolean'))return null;
 if(kind==='learn'&&(!identity(d.lessonKey)||!identity(d.eventId)||d.heldHandout!==true||d.newlyLearned!==true||d.bookRetained!==true))return null;
 if(kind==='practice'&&(!identity(d.lessonKey)||!identity(d.battleId)||!text('usedAbility')||!number('shieldAbsorbed')||!number('atkDelta')))return null;
 if(kind==='exercise'&&(!identity(d.lessonKey)||!identity(d.operationId)||!['fire','cultivation','step'].includes(String(d.mode))||!number('value')||Number(d.value)<1))return null;
 if((kind==='mentor_grant'||kind==='mentor_aid')&&(!identity(d.lessonKey)||!identity(d.providerId)||!identity(d.profileRef)||!/^profile:v1:[a-f0-9]{64}$/.test(String(d.profileRef))||!identity(d.receiptId)||!identity(d.entitlementGroup)||!number('quantity')))return null;
 if(kind==='mentor_grant'&&(!text('book')||d.quantity!==1||d.handoutAdded!==true||!/^book:[123]$/.test(String(d.entitlementGroup))))return null;
 if(kind==='mentor_aid'&&(!text('item')||!['medicine','treasure'].includes(String(d.aidKind))||d.quantity!==(d.aidKind==='medicine'?2:1)||d.entitlementGroup!==`${d.aidKind}:1`))return null;
 return structuredClone(raw) as unknown as SchoolSource;
}
export function matchingSource(raw:unknown,actor:string,sectId:string,bindingId:string,kind:SourceKind):SchoolSource|null {
 const s=parseSchoolSource(raw);return s&&s.actor===actor&&s.sectId===sectId&&s.bindingId===bindingId&&s.kind===kind?s:null;
}
