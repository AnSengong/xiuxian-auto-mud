/** CH3-G4-CONTRACT: plans only. Global uniqueness is enforced again by the Repository draft. */
import type { Player } from './types.ts';
import type { SectConfig } from './data/sects.ts';
import { validateSchool,schoolProvider,type SchoolConfig } from './data/ch3-school.ts';
import { hasInnerProof,type InnerRecord } from './ch3-inner.ts';
import { record,exact,natural,identity,deny,success,type Plan,type SchoolSource } from './ch3-school-types.ts';
export interface MentorInvitation {id:string;mentorKey:string;mentorId:string;sequence:number;createdTick:number;expiresTick:number;status:'pending'|'accepted'|'withdrawn'|'expired';profileRef?:string;}
export interface MentorContract {version:1;id:string;actor:string;sectId:string;mentorKey:string;mentorId:string;invitationId:string;startedTick:number;endedTick?:number;profileRef?:string;}
export interface MentorRecord {version:1;actor:string;sectId:string;revision:number;invitations:MentorInvitation[];contract?:MentorContract;}
export interface MentorContext {tick:number;playerAvailable:boolean;providerId:string;providerLoc:string;providerAvailable:boolean;inner:InnerRecord;innerSource:SchoolSource;effectiveContractId?:string;expectedProfileRef?:string;}
export function emptyMentor(p:Player,c:SectConfig):MentorRecord {return {version:1,actor:p.id,sectId:c.id,revision:0,invitations:[]};}
export function parseMentorContract(raw:unknown,actor:string,sect:string):MentorContract|null {
 if(!record(raw)||!exact(raw,['version','id','actor','sectId','mentorKey','mentorId','invitationId','startedTick'],['endedTick','profileRef'])||raw.version!==1||raw.actor!==actor||raw.sectId!==sect||![actor,sect,raw.id,raw.mentorId,raw.mentorKey,raw.invitationId].every(identity)||raw.id!==`contract:${raw.invitationId}`||!natural(raw.startedTick)||(Object.hasOwn(raw,'endedTick')&&(!natural(raw.endedTick)||raw.endedTick<raw.startedTick)))return null;
 if(Object.hasOwn(raw,'profileRef')&&(!identity(raw.profileRef)||!/^profile:v1:[a-f0-9]{64}$/.test(String(raw.profileRef))))return null;
 return structuredClone(raw) as unknown as MentorContract;
}
export function parseMentor(raw:unknown,actor:string,sect:string):MentorRecord|null {
 if(!record(raw)||!exact(raw,['version','actor','sectId','revision','invitations'],['contract'])||raw.version!==1||raw.actor!==actor||raw.sectId!==sect||!identity(actor)||!identity(sect)||!natural(raw.revision)||!Array.isArray(raw.invitations)||raw.invitations.length>16)return null;
 const seen=new Set<string>();for(const i of raw.invitations){if(!record(i)||!exact(i,['id','mentorKey','mentorId','sequence','createdTick','expiresTick','status'],['profileRef'])||!identity(i.mentorKey)||!identity(i.mentorId)||seen.has(i.mentorKey)||!natural(i.sequence)||i.sequence<1||i.sequence>raw.revision||i.id!==`invite:${sect}:${actor}:${i.sequence}:${i.mentorKey}`||!natural(i.createdTick)||!natural(i.expiresTick)||i.expiresTick!==i.createdTick+12||!['pending','accepted','withdrawn','expired'].includes(String(i.status)))return null;if(Object.hasOwn(i,'profileRef')&&(!identity(i.profileRef)||!/^profile:v1:[a-f0-9]{64}$/.test(String(i.profileRef))))return null;seen.add(i.mentorKey);}
 if(raw.contract!==undefined){const c=parseMentorContract(raw.contract,actor,sect);if(!c)return null;if(c.endedTick===undefined&&!raw.invitations.some(i=>i.id===c.invitationId&&i.status==='accepted'&&i.mentorId===c.mentorId&&i.mentorKey===c.mentorKey&&i.profileRef===c.profileRef))return null;}
 return structuredClone(raw) as unknown as MentorRecord;
}
function current(p:Player,c:SectConfig,k:SchoolConfig,raw:unknown,expected:number,ctx:MentorContext):Plan<MentorRecord> {
 validateSchool(c,k);const r=parseMentor(raw,p.id,c.id);if(!r)return deny('invalid_mentor_record');if(!natural(expected)||r.revision!==expected)return deny('stale');if(!natural(ctx.tick)||r.invitations.some(i=>i.createdTick>ctx.tick)||!natural(r.revision+1))return deny('invalid_tick_or_sequence');if(!hasInnerProof(p,c,k,ctx.inner,ctx.innerSource))return deny('own_inner_required');if(!ctx.playerAvailable||p.hp<=0||p.flags.battle)return deny('player_unavailable');return success(r);
}
function presence(p:Player,c:SectConfig,k:SchoolConfig,key:string,ctx:MentorContext):string {
 const m=k.mentors.find(m=>m.key===key);if(!m)return 'unknown_mentor';const q=schoolProvider(c,m);if(q.profileRef!==ctx.expectedProfileRef)return 'mentor_profile_changed';return p.loc!==q.loc||ctx.providerLoc!==q.loc||ctx.providerId!==q.id||!ctx.providerAvailable?'mentor_unavailable':'';
}
export function planMentorApply(p:Player,c:SectConfig,k:SchoolConfig,raw:unknown,key:string,expected:number,ctx:MentorContext):Plan<MentorRecord> {
 const r=current(p,c,k,raw,expected,ctx);if(!r.ok)return r;const reason=presence(p,c,k,key,ctx);if(reason)return deny(reason);if(ctx.effectiveContractId||r.value.contract?.endedTick===undefined&&r.value.contract)return deny('effective_contract_exists');
 const old=r.value.invitations.find(i=>i.mentorKey===key);if(old?.status==='pending'&&ctx.tick<old.expiresTick)return old.profileRef===ctx.expectedProfileRef?success(r.value):deny('mentor_profile_changed');
 const seq=r.value.revision+1;if(!natural(ctx.tick+k.inviteTicks))return deny('tick_exhausted');
 const i:MentorInvitation={id:`invite:${c.id}:${p.id}:${seq}:${key}`,mentorKey:key,mentorId:ctx.providerId,sequence:seq,createdTick:ctx.tick,expiresTick:ctx.tick+k.inviteTicks,status:'pending',...(ctx.expectedProfileRef?{profileRef:ctx.expectedProfileRef}:{})};
 return success({...r.value,revision:seq,invitations:[...r.value.invitations.filter(x=>x.mentorKey!==key),i]});
}
export function planMentorConfirm(p:Player,c:SectConfig,k:SchoolConfig,raw:unknown,id:string,expected:number,ctx:MentorContext):Plan<MentorRecord> {
 const r=current(p,c,k,raw,expected,ctx);if(!r.ok)return r;const i=r.value.invitations.find(x=>x.id===id);if(!i)return deny('invitation_missing');
 if(i.profileRef!==ctx.expectedProfileRef)return deny('mentor_profile_changed');
 if(i.status==='accepted'){const old=r.value.contract;return old?.invitationId===id&&old.endedTick===undefined&&(!ctx.effectiveContractId||ctx.effectiveContractId===old.id)?success(r.value):deny('contract_ended');}
 if(i.status!=='pending'||ctx.tick>=i.expiresTick)return deny('invitation_expired_or_withdrawn');const reason=presence(p,c,k,i.mentorKey,ctx);if(reason||i.mentorId!==ctx.providerId)return deny(reason||'mentor_configuration_changed');if(ctx.effectiveContractId||r.value.contract&&r.value.contract.endedTick===undefined)return deny('effective_contract_exists');
 const contract:MentorContract={version:1,id:`contract:${i.id}`,actor:p.id,sectId:c.id,mentorKey:i.mentorKey,mentorId:i.mentorId,invitationId:i.id,startedTick:ctx.tick,...(i.profileRef?{profileRef:i.profileRef}:{})};
 return success({...r.value,revision:r.value.revision+1,invitations:r.value.invitations.map(x=>x.id===id?{...x,status:'accepted'}:x),contract});
}
export function planMentorWithdraw(p:Player,c:SectConfig,k:SchoolConfig,raw:unknown,id:string,expected:number,ctx:MentorContext):Plan<MentorRecord> {
 const r=current(p,c,k,raw,expected,ctx);if(!r.ok)return r;const i=r.value.invitations.find(x=>x.id===id);if(!i||i.status!=='pending')return deny('invitation_not_pending');return success({...r.value,revision:r.value.revision+1,invitations:r.value.invitations.map(x=>x.id===id?{...x,status:'withdrawn'}:x)});
}
export function planMentorExpire(p:Player,c:SectConfig,k:SchoolConfig,raw:unknown,expected:number,ctx:MentorContext):Plan<MentorRecord> {
 const r=current(p,c,k,raw,expected,ctx);if(!r.ok)return r;if(!r.value.invitations.some(i=>i.status==='pending'&&ctx.tick>=i.expiresTick))return success(r.value);return success({...r.value,revision:r.value.revision+1,invitations:r.value.invitations.map(i=>i.status==='pending'&&ctx.tick>=i.expiresTick?{...i,status:'expired'}:i)});
}
export function planMentorEnd(p:Player,c:SectConfig,k:SchoolConfig,raw:unknown,id:string,expected:number,ctx:MentorContext):Plan<MentorRecord> {
 const r=current(p,c,k,raw,expected,ctx);if(!r.ok)return r;if(!r.value.contract||r.value.contract.id!==id||r.value.contract.endedTick!==undefined)return deny('effective_contract_missing');if(ctx.tick<r.value.contract.startedTick)return deny('invalid_tick');return success({...r.value,revision:r.value.revision+1,contract:{...r.value.contract,endedTick:ctx.tick}});
}
