/** CH3-G4-INNER: pure plans; never mutate Player flags or widen the legacy rank. */
import type { Player } from './types.ts';
import type { SectConfig } from './data/sects.ts';
import type { SchoolConfig } from './data/ch3-school.ts';
import { validateSchool } from './data/ch3-school.ts';
import { selectedSectId,accountOf } from './sect-account.ts';
import { sectAdmission,sectBaseRankOf } from './sect-membership.ts';
import { playerStage } from './cultivation/player-stage.ts';
import { exact,identity,natural,record,matchingSource,parseSchoolSource,deny,success,type Plan,type SchoolSource } from './ch3-school-types.ts';
export type InnerPath='skill'|'promise'|'arena';
export const INNER_PATHS:readonly InnerPath[]=['skill','promise','arena'];
/** arenaRound (E99, arena path only): first outer-arena round that counts; a round already entered before applying never counts. */
export interface InnerAssessment {id:string;sequence:number;path:InnerPath;providerId:string;status:'pending'|'passed'|'withdrawn';startTick:number;startTaskSeq:number;sourceId?:string;arenaRound?:number;}
export interface InnerPromotion {version:1;actor:string;sectId:string;assessmentId:string;sequence:number;path:InnerPath;sourceId:string;tick:number;}
export interface InnerRecord {version:1;actor:string;sectId:string;revision:number;assessment?:InnerAssessment;promotion?:InnerPromotion;}
export interface InnerContext {tick:number;available:boolean;providerId:string;providerLoc:string;providerAvailable:boolean;arenaRound?:number;}
export const innerAssessmentId=(sect:string,actor:string,seq:number)=>`inner:${sect}:${actor}:${seq}`;
export function emptyInner(p:Player,c:SectConfig):InnerRecord {return {version:1,actor:p.id,sectId:c.id,revision:0};}
export function parseInner(raw:unknown,actor:string,sect:string):InnerRecord|null {
 if(!record(raw)||!exact(raw,['version','actor','sectId','revision'],['assessment','promotion'])||raw.version!==1||raw.actor!==actor||raw.sectId!==sect||!identity(actor)||!identity(sect)||!natural(raw.revision))return null;
 const a=raw.assessment;if(a!==undefined){if(!record(a)||!exact(a,['id','sequence','path','providerId','status','startTick','startTaskSeq'],['sourceId','arenaRound'])||!natural(a.sequence)||a.sequence<1||a.sequence>raw.revision||a.id!==innerAssessmentId(sect,actor,a.sequence)||!(INNER_PATHS as readonly string[]).includes(String(a.path))||(a.path==='arena'?!natural(a.arenaRound):Object.hasOwn(a,'arenaRound'))||!identity(a.providerId)||!['pending','passed','withdrawn'].includes(String(a.status))||!natural(a.startTick)||!natural(a.startTaskSeq)||(a.status==='passed'?!identity(a.sourceId):Object.hasOwn(a,'sourceId')))return null;}
 const q=raw.promotion;if(q!==undefined){if(!record(q)||!exact(q,['version','actor','sectId','assessmentId','sequence','path','sourceId','tick'])||q.version!==1||q.actor!==actor||q.sectId!==sect||!record(a)||a.status!=='passed'||q.assessmentId!==a.id||q.sequence!==a.sequence||q.path!==a.path||q.sourceId!==a.sourceId||!natural(q.tick)||q.tick<Number(a.startTick))return null;}
 return structuredClone(raw) as unknown as InnerRecord;
}
export function innerEligibility(p:Player,c:SectConfig):string {
 try{const s=playerStage(p);if(s.realmId!=='foundation')return 'foundation_required';}catch{return 'invalid_cultivation';}
 return selectedSectId(p)!==c.id||!sectAdmission(p,c.id)||sectBaseRankOf(p)!=='outer'?'own_outer_required':'';
}
function current(p:Player,c:SectConfig,k:SchoolConfig,raw:unknown,expected:number,ctx:InnerContext):Plan<InnerRecord> {
 validateSchool(c,k);const r=parseInner(raw,p.id,c.id);if(!r)return deny('invalid_inner_record');if(!natural(expected)||r.revision!==expected)return deny('stale');
 const reason=innerEligibility(p,c);if(reason)return deny(reason);if(!natural(ctx.tick)||ctx.tick<(r.assessment?.startTick??0)||ctx.tick<(r.promotion?.tick??0))return deny('invalid_tick');if(!natural(r.revision+1))return deny('sequence_exhausted');if(!ctx.available||p.hp<=0||p.flags.battle)return deny('player_unavailable');return success(r);
}
export function planInnerApply(p:Player,c:SectConfig,k:SchoolConfig,raw:unknown,path:InnerPath,expected:number,ctx:InnerContext):Plan<InnerRecord> {
 const r=current(p,c,k,raw,expected,ctx);if(!r.ok)return r;if(!INNER_PATHS.includes(path))return deny('invalid_path');if(path==='arena'&&!natural(ctx.arenaRound))return deny('arena_unavailable');if(r.value.promotion)return deny('already_inner');if(r.value.assessment&&r.value.assessment.status!=='withdrawn')return deny('assessment_in_progress');
 const role=path==='skill'?'lecturer':'officer',loc=path==='skill'?'teaching':'office';if(p.loc!==c.departments[loc]||ctx.providerId!==c.roles[role]||ctx.providerLoc!==p.loc||!ctx.providerAvailable)return deny('provider_unavailable');
 const seq=r.value.revision+1;if(!natural(seq))return deny('sequence_exhausted');
 const taskSeq=accountOf(p,c.id).economy?.seq??0;if(!natural(taskSeq))return deny('invalid_task_ledger');
 return success({...r.value,revision:seq,assessment:{id:innerAssessmentId(c.id,p.id,seq),sequence:seq,path,providerId:ctx.providerId,status:'pending',startTick:ctx.tick,startTaskSeq:taskSeq,...(path==='arena'?{arenaRound:ctx.arenaRound!}:{})}});
}
export function innerSourceRefusal(a:InnerAssessment,p:Player,c:SectConfig,k:SchoolConfig,source:unknown):string {
 const s=matchingSource(source,p.id,c.id,a.id,a.path==='skill'?'inner_skill':a.path==='arena'?'inner_arena':'inner_promise');if(!s||s.tick<a.startTick)return 'invalid_assessment_source';
 const d=s.detail;if(a.path==='arena')return !natural(a.arenaRound)||Number(d.round)<a.arenaRound||Number(d.total)<1||d.wins!==d.total?'arena_not_passed':'';
 if(a.path==='skill')return d.battleId!==`skill:${a.id}`||d.attendantId!==a.providerId||d.outcome!=='player_won'||Number(d.rounds)<1||Number(d.guardedHeavy)<1?'skill_not_passed':'';
 return !k.promiseKeys.includes(d.dailyKey as 'garden')||Number(d.taskSeq)<=a.startTaskSeq||Number(d.acceptedTick)<a.startTick||Number(d.acceptedTick)>s.tick||d.delivered!==true||d.done!==d.required?'promise_not_passed':'';
}
export function planInnerProve(p:Player,c:SectConfig,k:SchoolConfig,raw:unknown,source:SchoolSource,expected:number,ctx:InnerContext):Plan<InnerRecord> {
 const r=current(p,c,k,raw,expected,ctx);if(!r.ok)return r;const a=r.value.assessment;if(!a||a.status!=='pending')return deny('assessment_not_pending');const reason=innerSourceRefusal(a,p,c,k,source);if(reason)return deny(reason);if(source.tick>ctx.tick)return deny('future_source');
 return success({...r.value,revision:r.value.revision+1,assessment:{...a,status:'passed',sourceId:source.id}});
}
export function planInnerPromote(p:Player,c:SectConfig,k:SchoolConfig,raw:unknown,source:SchoolSource,expected:number,ctx:InnerContext):Plan<InnerRecord> {
 if(!source||!parseSchoolSource(source))return deny('invalid_assessment_source');
 if(p.loc!==c.departments.office||ctx.providerLoc!==p.loc||ctx.providerId!==c.roles.officer||!ctx.providerAvailable)return deny('provider_unavailable');
 const r=current(p,c,k,raw,expected,ctx);if(!r.ok)return r;const a=r.value.assessment;if(!a||a.status!=='passed'||a.sourceId!==source.id)return deny('assessment_not_passed');const reason=innerSourceRefusal(a,p,c,k,source);if(reason)return deny(reason);if(source.tick>ctx.tick)return deny('future_source');if(r.value.promotion)return success(r.value);
 return success({...r.value,revision:r.value.revision+1,promotion:{version:1,actor:p.id,sectId:c.id,assessmentId:a.id,sequence:a.sequence,path:a.path,sourceId:source.id,tick:ctx.tick}});
}
export function planInnerWithdraw(p:Player,c:SectConfig,k:SchoolConfig,raw:unknown,expected:number,ctx:InnerContext):Plan<InnerRecord> {
 const r=current(p,c,k,raw,expected,ctx);if(!r.ok)return r;if(r.value.promotion)return deny('already_inner');if(!r.value.assessment||r.value.assessment.status==='withdrawn')return deny('assessment_not_pending');const {sourceId,...a}=r.value.assessment;return success({...r.value,revision:r.value.revision+1,assessment:{...a,status:'withdrawn'}});
}
/** Stored proof plus its authoritative source is mandatory; raw rank is never a proof. */
export function hasInnerProof(p:Player,c:SectConfig,k:SchoolConfig,raw:unknown,source:unknown):boolean {
 const r=parseInner(raw,p.id,c.id);return !innerEligibility(p,c)&&!!r?.promotion&&!!r.assessment&&r.promotion.sourceId===(source as SchoolSource|undefined)?.id&&!innerSourceRefusal(r.assessment,p,c,k,source);
}
