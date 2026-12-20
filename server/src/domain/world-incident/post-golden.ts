/** PGX-WORLD-RULE-01. Pure scheduling/admission/receipt/duty policy. WORLD-WIRE
 * authenticates committed seeds and evidence from Repository and commits returned changes.
 * Read-only views never call the scheduler or start an incident.
 */
import {HEISHUI_SURGE} from '../data/world-incidents.ts';
import {PGX_WORLD_EVENTS,type PgxWorldEventContent} from '../data/post-golden/world-events.ts';
import {createIncidentTemplateCatalog,catalogTemplateOf,type IncidentTemplateCatalog} from './catalog.ts';
import {startIncident,recordViolations,contributionRefusal,type IncidentRecord,type StartResult} from './rules.ts';
import {createHash} from 'node:crypto';
import type {ContributionKind,IncidentPhase} from './contracts.ts';
import type {PgxAccessContext} from '../sect-permissions.ts';
import {resolvePgxAccess} from '../sect-permissions.ts';
import {meetsStageRequirement} from '../cultivation/stage-access.ts';
import type {PlayerStageInput} from '../cultivation/player-stage.ts';

export const PGX_INCIDENT_POLICY='pgx-incidents-v1';
export interface IncidentPolicySnapshot {version:1;policyId:typeof PGX_INCIDENT_POLICY;worldId:string;incidentId:string;sourceSeedId:string;
  meta:PgxWorldEventContent['meta'];duties:PgxWorldEventContent['duties'];template:PgxWorldEventContent['template'];packet:PgxWorldEventContent;digest:string}
const packetHash=(p:PgxWorldEventContent)=>createHash('sha256').update(JSON.stringify(p)).digest('hex');
export function snapshotIncidentPolicy(worldId:string,incidentId:string,packet:PgxWorldEventContent,sourceSeedId:string):IncidentPolicySnapshot {
  if(!id(worldId)||!id(incidentId)||!/^pgxseed_[a-f0-9]{40}$/.test(sourceSeedId)||!PGX_WORLD_EVENTS.includes(packet))throw Error('invalid_incident_snapshot');
  return{version:1,policyId:PGX_INCIDENT_POLICY,worldId,incidentId,sourceSeedId,meta:structuredClone(packet.meta),duties:structuredClone(packet.duties),template:structuredClone(packet.template),packet:structuredClone(packet),digest:packetHash(packet)};
}
export function restoreIncidentPolicy(raw:unknown,worldId:string,record:IncidentRecord):{ok:true;packet:PgxWorldEventContent;catalog:IncidentTemplateCatalog}|{ok:false;reason:string;raw:unknown} {
  try {const s=raw as IncidentPolicySnapshot;if(s?.version!==1||s.policyId!==PGX_INCIDENT_POLICY)return{ok:false,reason:'unknown_policy',raw};
    if(s.worldId!==worldId||s.incidentId!==record.incident.id||s.packet.version!==1||s.packet.template.id!==record.incident.templateId||s.packet.meta.templateId!==record.incident.templateId
      ||!/^pgxseed_[a-f0-9]{40}$/.test(s.sourceSeedId)||record.incident.rootCauseId!=='pgx:'+s.sourceSeedId||JSON.stringify(s.meta)!==JSON.stringify(s.packet.meta)||JSON.stringify(s.duties)!==JSON.stringify(s.packet.duties)
      ||JSON.stringify(s.template)!==JSON.stringify(s.packet.template)||JSON.stringify(s.template.scope)!==JSON.stringify(record.incident.scope)
      ||s.digest!==packetHash(s.packet)||recordViolations(record).length)throw Error('binding');
    const catalog=createIncidentTemplateCatalog(s.policyId,[HEISHUI_SURGE,s.packet.template]);return{ok:true,packet:structuredClone(s.packet),catalog};
  }catch{return{ok:false,reason:'invalid_snapshot',raw};}
}
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,191}$/.test(x)&&!['__proto__','constructor','prototype'].includes(x);
const uint=(n:unknown):n is number=>Number.isSafeInteger(n)&&Number(n)>=0;
export function createPgxIncidentCatalog():IncidentTemplateCatalog {return createIncidentTemplateCatalog(PGX_INCIDENT_POLICY,[HEISHUI_SURGE,...PGX_WORLD_EVENTS.map(p=>p.template)]);}
export interface IncidentSeed {
  version:1;id:string;worldId:string;templateId:string;episodeKey:string;sourceEventId:number;sourceReceiptId:string;
  createdAtUtc:number;createdWorldDay:number;status:'pending'|'opened';incidentId:string|null;
}
export interface IncidentSeedSource {
  worldId:string;templateId:string;receiptId:string;factId:string;eventIds:readonly number[];
  seedKind:'route_report'|'seal_report'|'accord_report'|'legacy';publiclyDisclosed:boolean;
  createdAtUtc:number;createdWorldDay:number;
}
export interface IncidentSeedPool {version:1;seeds:readonly IncidentSeed[]}
export function incidentSeedId(s:Pick<IncidentSeed,'worldId'|'templateId'|'sourceEventId'|'sourceReceiptId'|'createdWorldDay'>):string {
  return 'pgxseed_'+createHash('sha256').update(JSON.stringify([s.worldId,s.templateId,s.createdWorldDay,s.sourceEventId,s.sourceReceiptId])).digest('hex').slice(0,40);
}
function seedValid(s:IncidentSeed):boolean {return s?.version===1&&id(s.worldId)&&id(s.templateId)&&id(s.sourceReceiptId)&&uint(s.sourceEventId)&&s.sourceEventId>0
  &&uint(s.createdAtUtc)&&uint(s.createdWorldDay)&&s.episodeKey===s.templateId+':'+s.createdWorldDay&&s.id===incidentSeedId(s)
  &&(s.status==='pending'?s.incidentId===null:s.status==='opened'&&id(s.incidentId));}
function poolValid(p:IncidentSeedPool):boolean{return p?.version===1&&Array.isArray(p.seeds)&&p.seeds.length<=203&&p.seeds.every(seedValid)
  &&new Set(p.seeds.map(s=>JSON.stringify([s.worldId,s.episodeKey]))).size===p.seeds.length
  &&p.seeds.filter(s=>s.status==='pending').length<=3&&new Set(p.seeds.filter(s=>s.status==='pending').map(s=>s.templateId)).size===p.seeds.filter(s=>s.status==='pending').length;}
export function planIncidentSeed(pool:IncidentSeedPool,source:IncidentSeedSource,flags:{enabled:boolean;pgxEnabled:boolean}):{ok:true;pool:IncidentSeedPool;seed:IncidentSeed;replay:boolean}|{ok:false;reason:string} {
  if(!poolValid(pool))return{ok:false,reason:'invalid_seed_pool'};
  if(pool.seeds.some(s=>s.worldId!==source.worldId))return{ok:false,reason:'seed_world_mismatch'};
  if(!flags.enabled||!flags.pgxEnabled)return{ok:false,reason:'feature_off'};
  const packet=PGX_WORLD_EVENTS.find(p=>p.template.id===source.templateId);
  if(!packet||source.factId!==packet.template.triggerFact||source.seedKind!==packet.meta.seedKind||!source.publiclyDisclosed||!id(source.worldId)||!id(source.receiptId)
    ||!uint(source.createdAtUtc)||!uint(source.createdWorldDay)||!source.eventIds.length||source.eventIds.some(n=>!uint(n)||n===0))return{ok:false,reason:'uncommitted_seed'};
  const old=pool.seeds.find(s=>s.worldId===source.worldId&&(s.episodeKey===source.templateId+':'+source.createdWorldDay||s.templateId===source.templateId&&s.status==='pending'));
  if(old)return{ok:true,pool,seed:old,replay:true};
  if(pool.seeds.filter(s=>s.status==='pending').length>=3||pool.seeds.length>=203)return{ok:false,reason:'seed_capacity'};
  const raw={version:1 as const,worldId:source.worldId,templateId:source.templateId,episodeKey:source.templateId+':'+source.createdWorldDay,sourceEventId:Math.min(...source.eventIds),sourceReceiptId:source.receiptId,
    createdAtUtc:source.createdAtUtc,createdWorldDay:source.createdWorldDay,status:'pending' as const,incidentId:null};const seed={...raw,id:incidentSeedId(raw)};
  return{ok:true,pool:{version:1,seeds:[...pool.seeds,seed]},seed,replay:false};
}
export function openedIncidentSeed(pool:IncidentSeedPool,seedId:string,incidentId:string):IncidentSeedPool {
  if(!poolValid(pool)||!id(incidentId))throw Error('invalid_seed_pool');const seed=pool.seeds.find(s=>s.id===seedId);if(!seed||seed.status==='opened'&&seed.incidentId!==incidentId)throw Error('seed_already_opened');
  return{version:1,seeds:pool.seeds.map(s=>s.id===seedId?{...s,status:'opened',incidentId}:s)};
}
export interface IncidentScheduleInput {
  catalog:IncidentTemplateCatalog;worldId:string;incidentId:string;nowUtc:number;worldFrozen:boolean;
  enabled:boolean;pgxEnabled:boolean;seeds:readonly IncidentSeed[];eligiblePlayers:readonly PlayerStageInput[];
  records:readonly IncidentRecord[];rootCausesUsed:readonly string[];startedToday:number;
  /** Rebuilt from actual committed PUBLIC fact/event/receipt JOINs. */
  committedSources:readonly IncidentSeedSource[];
}
export type IncidentSchedulePlan={ok:true;seed:IncidentSeed;started:Extract<StartResult,{ok:true}>;catalogPolicyId:string}|{ok:false;reason:string};
export function planScheduledIncident(i:IncidentScheduleInput):IncidentSchedulePlan {
  if(!id(i.worldId)||!uint(i.nowUtc)||!uint(i.startedToday)||!Array.isArray(i.records)||i.records.some(r=>recordViolations(r).length))return{ok:false,reason:'invalid_schedule'};
  if(!i.enabled||i.worldFrozen)return{ok:false,reason:i.worldFrozen?'world_frozen':'switch_off'};
  const active=i.records.filter(r=>r.incident.status==='active');if(active.length)return{ok:false,reason:'active_limit'};
  const seeds=[...i.seeds].sort((a,b)=>a.sourceEventId-b.sourceEventId||(a.templateId<b.templateId?-1:a.templateId>b.templateId?1:0));
  let lastReason='no_committed_seed';
  for(const seed of seeds){
    const template=catalogTemplateOf(i.catalog,seed.templateId),packet=PGX_WORLD_EVENTS.find(p=>p.template.id===seed.templateId);
    if(!template){lastReason='template_not_listed';continue;}
    if(packet&&(!i.pgxEnabled||!i.eligiblePlayers.some(p=>meetsStageRequirement(p,packet.meta.minStage)))){lastReason=!i.pgxEnabled?'pgx_off':'no_eligible_player';continue;}
    const source=i.committedSources.find(s=>s.worldId===i.worldId&&s.templateId===seed.templateId&&s.receiptId===seed.sourceReceiptId&&s.factId===template.triggerFact&&s.eventIds.includes(seed.sourceEventId)
      &&s.publiclyDisclosed&&s.seedKind===(packet?.meta.seedKind??'legacy')&&s.createdAtUtc===seed.createdAtUtc&&s.createdWorldDay===seed.createdWorldDay);
    if(!seedValid(seed)||seed.worldId!==i.worldId||seed.status!=='pending'||seed.createdAtUtc>i.nowUtc||!source){lastReason='uncommitted_seed';continue;}
    const result=startIncident(template,{switchOn:i.enabled,triggerFactTrue:true,incidentId:i.incidentId,nowUtc:i.nowUtc,causeEventIds:[seed.sourceEventId],
      rootCauseId:packet?'pgx:'+seed.id:'route_unsafe:'+seed.sourceEventId,hop:0,activeCount:active.length,sameTemplateActive:false,rootCausesUsed:i.rootCausesUsed,startedToday:i.startedToday},i.catalog);
    if(result.ok)return{ok:true,seed:structuredClone(seed),started:result,catalogPolicyId:i.catalog.policyId};lastReason=result.reason;
  }return{ok:false,reason:lastReason};
}
export interface IncidentActorContext {
  worldId:string;ownerId:string;player:PlayerStageInput;knownTemplateIds:readonly string[];enabled:boolean;pgxEnabled:boolean;
  nowUtc:number;access:PgxAccessContext;locationId:string;
}
export function pgxIncidentAccessRefusal(packet:PgxWorldEventContent,record:IncidentRecord,a:IncidentActorContext):string {
  if(packet.template.id!==record.incident.templateId||recordViolations(record).length)return'incident_mismatch';
  if(!a.enabled||!a.pgxEnabled)return'feature_off';
  if(!id(a.worldId)||!id(a.ownerId)||a.access.worldId!==a.worldId||a.access.ownerId!==a.ownerId)return'scope_mismatch';
  if(!a.knownTemplateIds.includes(packet.template.id)||!meetsStageRequirement(a.player,packet.meta.minStage))return'unavailable';
  if(!uint(a.nowUtc)||a.nowUtc<record.incident.startedAtUtc)return'clock_rollback';
  if(record.incident.status!=='active')return'settled';return'';
}
export interface IncidentEvidence {
  version:1;worldId:string;ownerId:string;incidentId:string;phase:IncidentPhase;kind:ContributionKind;
  receiptId:string;sourceKey:string;eventIds:readonly number[];occurredAtUtc:number;locationId:string;completedOnSite:boolean;
  /** Exact battle profile for combat, rules proof for clear; absent for ordinary donations. */
  battle:{enemyId:string;profileSource:string}|null;
  institutionId?:string;
}
export interface IncidentReceiptUse {worldId:string;ownerId:string;sourceKey:string;receiptId:string;incidentId:string;phase:IncidentPhase;kind:ContributionKind}
export interface IncidentReceiptIndex {version:1;uses:readonly IncidentReceiptUse[]}
export type IncidentContributionAdmission={ok:true;index:IncidentReceiptIndex;replay:boolean;source:IncidentReceiptUse}|{ok:false;reason:string};
/** A receipt is used once across ALL incidents/phases, even under a different request ID. */
export function admitPgxIncidentContribution(packet:PgxWorldEventContent,r:IncidentRecord,a:IncidentActorContext,e:IncidentEvidence,index:IncidentReceiptIndex,
  committed:readonly {worldId:string;ownerId:string;receiptId:string;sourceKey:string;eventIds:readonly number[]}[]):IncidentContributionAdmission {
  const refusal=pgxIncidentAccessRefusal(packet,r,a);if(refusal)return{ok:false,reason:refusal};
  if(index?.version!==1||!Array.isArray(index.uses)||index.uses.length>4096||index.uses.some(u=>!id(u.worldId)||!id(u.ownerId)||!id(u.receiptId)||!u.sourceKey))return{ok:false,reason:'invalid_receipt_index'};
  if(e?.version!==1||e.worldId!==a.worldId||e.ownerId!==a.ownerId||e.incidentId!==r.incident.id||e.phase!==r.incident.phase||!id(e.receiptId)||!id(e.sourceKey)
    ||!uint(e.occurredAtUtc)||e.occurredAtUtc>a.nowUtc||!e.completedOnSite||!e.eventIds.length||new Set(e.eventIds).size!==e.eventIds.length
    ||!committed.some(c=>c.worldId===a.worldId&&c.ownerId===a.ownerId&&c.receiptId===e.receiptId&&c.sourceKey===e.sourceKey&&e.eventIds.every(n=>uint(n)&&n>0&&c.eventIds.includes(n))))return{ok:false,reason:'unproven_source'};
  const phaseRefusal=contributionRefusal(r,e.kind,a.nowUtc);if(phaseRefusal)return{ok:false,reason:phaseRefusal};
  const window=r.windows[e.phase];if(!window||e.occurredAtUtc<window.openedAt||(r.incident.phaseDeadlineUtc!==undefined&&e.occurredAtUtc>=r.incident.phaseDeadlineUtc))return{ok:false,reason:'source_out_of_window'};
  const objective=packet.objectives.find(o=>o.phase===e.phase&&o.kind===e.kind);if(!objective||objective.locationId!==e.locationId||!['confirm','clear','quota'].includes(e.kind)&&a.locationId!==e.locationId)return{ok:false,reason:'objective_unavailable'};
  if(e.kind==='quota'){
    const institutionId=e.institutionId,binding=packet.duties.find(d=>d.institutionId===institutionId)?.paths.find(d=>d.phase===e.phase&&d.kind==='quota');
    if(!institutionId||!binding?.requiredScope||!resolvePgxAccess(a.access,institutionId,binding.requiredScope.capability,binding.requiredScope.resourceId).allowed)return{ok:false,reason:'quota_permission_required'};
  }
  if(objective.battle&&(e.battle?.enemyId!==objective.battle.enemyId||e.battle.profileSource!==objective.battle.profileSource))return{ok:false,reason:'battle_source_mismatch'};
  const source:IncidentReceiptUse={worldId:a.worldId,ownerId:a.ownerId,sourceKey:e.sourceKey,receiptId:e.receiptId,incidentId:e.incidentId,phase:e.phase,kind:e.kind};
  const old=index.uses.find(u=>u.worldId===a.worldId&&u.ownerId===a.ownerId&&(u.sourceKey===e.sourceKey||u.receiptId===e.receiptId));
  if(old)return JSON.stringify(old)===JSON.stringify(source)?{ok:true,index,replay:true,source:old}:{ok:false,reason:'source_already_used'};
  return{ok:true,index:{version:1,uses:[...index.uses,source]},replay:false,source};
}
/** Resolve the requested event, institution and role; never use another template's latest row. */
export function pgxIncidentDuty(packet:PgxWorldEventContent,a:IncidentActorContext,phase:IncidentPhase,kind:ContributionKind,institutionId:string,
  npcs:Readonly<Record<string,{locationId:string;available:boolean}>>):{ok:true;npcId:string;locationId:string}|{ok:false;reason:string} {
  if(!a.enabled||!a.pgxEnabled)return{ok:false,reason:'feature_off'};
  if(!a.knownTemplateIds.includes(packet.template.id)||!meetsStageRequirement(a.player,packet.meta.minStage)||a.access.worldId!==a.worldId||a.access.ownerId!==a.ownerId)return{ok:false,reason:'unavailable'};
  const binding=packet.duties.find(d=>d.institutionId===institutionId),path=binding?.paths.find(d=>d.phase===phase&&d.kind===kind),institution=a.access.registry.institutions[institutionId];
  if(!path||!institution||!packet.meta.eligibleInstitutions.includes(institutionId))return{ok:false,reason:'duty_not_offered'};
  if(path.requiredScope){const access=resolvePgxAccess(a.access,institutionId,path.requiredScope.capability,path.requiredScope.resourceId);if(!access.allowed)return{ok:false,reason:'quota_permission_required'};}
  const npcId=institution.roles[path.role],locationId=institution.departments[path.department];
  if(!npcId||!locationId||a.locationId!==locationId)return{ok:false,reason:'duty_wrong_place'};
  if(!npcs[npcId]?.available||npcs[npcId]?.locationId!==locationId)return{ok:false,reason:'duty_absent'};return{ok:true,npcId,locationId};
}
export function pgxIncidentDialogue(packet:PgxWorldEventContent,records:readonly IncidentRecord[],incidentId:string):string|undefined {
  const r=records.find(r=>r.incident.id===incidentId&&r.incident.templateId===packet.template.id);if(!r||recordViolations(r).length)return;
  const i=r.incident;return i.status==='settled'&&i.outcome?packet.template.lines.outcome[i.outcome].sect
    :i.phase==='settlement'?undefined:packet.template.lines.enter[i.phase].sect;
}
