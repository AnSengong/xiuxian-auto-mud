import {memoForReadOnlyProjectionOwner} from './projection-scope.ts';
const workflowsViewMemo=Symbol('pgx-workflows-read-only');
/** PGX referral and shared workflow planning. No IO; Runtime commits the complete plan atomically. */
import { createHash } from 'node:crypto';
import type { ExitDir, LocationDef, NpcDef, GameEvent } from './types.ts';
import type { PgxContentVisibilityDef } from './content-visibility.ts';
import type { PgxGrant, PgxIdentityAggregate, PgxIdentityRequest, PgxInstitutionAccount, PgxInstitutionConfig, PgxResourceBinding, PgxStageReq, PgxParseResult } from './sect-affiliation.ts';
import type { PgxAccessContext } from './sect-permissions.ts';
import type { PgxCommitEffects, PgxExpectedRevision, PgxStoryRun } from '../db/repositories/sect-affiliation-repo.ts';
import { parsePgxGrant, parsePgxIdentityAggregate, parsePgxInstitutionAccount, parsePgxIdentityRequest, resolveInstitution, resolveInstitutionDuty } from './sect-affiliation.ts';
import { resolvePgxAccess } from './sect-permissions.ts';
import { parseCultivationStage, compareCultivation } from './cultivation/stage.ts';
import { parseStageReq } from './cultivation/stage-access.ts';

export interface PgxCost { stones:number; contribution:number; stamina:number; items:readonly {itemKey:string;count:number}[] }
export interface PgxObjective {
  id:string; action:'search'|'move'|'battle_win'; locationId:string;
  enemyId:string|null; profileSource:string|null; minStage:PgxStageReq;
}
export interface PgxJobDefinition {
  version:1; id:string; kind:'referral'|'assessment'|'course'|'commission'; name:string; minStage:PgxStageReq;
  available:boolean;
  provider:{role:'officer'|'librarian';department:'office'|'library'};
  cost:PgxCost; objectives:readonly PgxObjective[]; dailyLimit:number|null;
  baseActivityStamina:number;
  rewards:readonly {itemKey:string;count:number}[]; contributionReward:number;
  rewardChoices:readonly {id:string;items:readonly {itemKey:string;count:number}[];contribution:number}[];
  repeatable:boolean; programId:string; rewardPolicyId:string;
}
export interface PgxHeadPacket {
  version:1; definitionVersion:1; rewardPolicyId:string; institution:PgxInstitutionConfig;
  name:string; originSectId:string; locations:Readonly<Record<string,LocationDef>>; npcs:Readonly<Record<string,NpcDef>>;
  links:readonly {from:string;direction:ExitDir;to:string}[]; visibility:readonly PgxContentVisibilityDef[];
  resources:readonly PgxResourceBinding[]; referral:PgxJobDefinition; assessments:readonly PgxJobDefinition[];
  courses:readonly PgxJobDefinition[]; commissions:readonly PgxJobDefinition[]; firstCommissionId:string;
  visitorProgramId:string; studyProgramId:string; gateId:string; recoveryAnchorId:string;
  cooperationProgramId:string; publicProvider:{npcId:string;locationId:string};
  text:{recall:string;lineage:string;referral:string;arrival:string;admitted:string;returned:string};
}
export interface PgxWorkflowJob {
  version:1; worldId:string; ownerId:string; institutionId:string; id:string; definitionId:string; definitionVersion:1;
  kind:PgxJobDefinition['kind']; revision:number; attempt:number; status:'active'|'completed'|'settled'|'abandoned';
  sourceReceiptId:string; completionReceiptId:string|null; createdAtUtc:number; cost:PgxCost;
  rewardChoiceId:string|null;
  objectives:readonly PgxObjective[]; progress:readonly {objectiveId:string;eventId:number;receiptId:string}[];
}
export interface PgxWorkflowInstitution {
  revision:number; jobs:Readonly<Record<string,PgxWorkflowJob>>;
  quota:{worldDay:number;counts:Readonly<Record<string,number>>};
}
export interface PgxWorkflows {version:1;worldId:string;ownerId:string;lastEventId:number;institutions:Readonly<Record<string,PgxWorkflowInstitution>>}
/** Providers/mentor/source references are authenticated server snapshots, never action fields. */
export interface PgxInstitutionContext {
  worldId:string; ownerId:string; nowUtc:number; worldDay:number; enabled:boolean;
  stage:unknown; locationId:string; visited:readonly string[]; busy:boolean;
  stones:number; stamina:number; items:Readonly<Record<string,number>>;
  formalSectId:string|null; originProvider:{npcId:string;locationId:string}|null;
  mentor:{id:string;npcId:string;sectId:string;revision:number;effective:boolean}|null;
  publicReferralAllowed:boolean; presentNpcIds:readonly string[];
  access:PgxAccessContext; identity:PgxIdentityAggregate|null; account:PgxInstitutionAccount|null;
  storyRun:PgxStoryRun|null; workflows:unknown;
  receiptId:string;
}
export interface PgxInstitutionPlan {
  institutionId:string; expected:readonly PgxExpectedRevision[]; businessKey:string;
  effects:PgxCommitEffects; workflows:PgxWorkflows;
  resourceDelta:{stones:number;stamina:number;items:readonly {itemKey:string;delta:number}[]};
  discovery:{places:readonly string[];routes:readonly {from:string;direction:ExitDir;to:string}[]};
  text:string; contentIds:readonly string[];
  relationNotes?:readonly {npcId:string;note:NonNullable<GameEvent['relationNote']>}[];
}
export type PgxPlanResult={ok:true;plan:PgxInstitutionPlan}|{ok:false;code:string};
/** Only a successful real action may produce this server-owned signal. A defeated battle is never battle_win. */
export interface PgxObjectiveSignal {
  worldId:string;ownerId:string;eventId:number;action:PgxObjective['action'];locationId:string;
  enemyId:string|null;profileSource:string|null;stage:unknown;enemyStage?:unknown;
}
export const pgxStableId=(prefix:string,parts:readonly unknown[]):string=>prefix+createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,40);

const safe=(x:unknown):x is number=>Number.isSafeInteger(x)&&Number(x)>=0;
const key=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,191}$/.test(x)&&!['__proto__','constructor','prototype'].includes(x);
function demand(value:unknown,reason:string):asserts value {if(!value)throw new Error(reason);}
function shape(raw:unknown,keys:readonly string[]):Record<string,unknown> {
  demand(raw&&typeof raw==='object'&&!Array.isArray(raw),'workflow_shape');
  const p=Object.getPrototypeOf(raw),d=Object.getOwnPropertyDescriptors(raw);
  demand((p===null||p===Object.prototype)&&Reflect.ownKeys(raw).length===keys.length&&keys.every(k=>d[k]&&'value'in d[k]!&&d[k]!.enumerable),'workflow_shape');
  return raw as Record<string,unknown>;
}
function dictionary(raw:unknown):Record<string,unknown> {
  demand(raw&&typeof raw==='object'&&!Array.isArray(raw),'workflow_dictionary');
  const p=Object.getPrototypeOf(raw),d=Object.getOwnPropertyDescriptors(raw);
  demand((p===null||p===Object.prototype)&&Reflect.ownKeys(raw).every(k=>typeof k==='string'&&key(k)&&d[k]&&'value'in d[k]!&&d[k]!.enumerable),'workflow_dictionary');
  demand(Object.keys(raw).length<=64,'workflow_capacity');return raw as Record<string,unknown>;
}
function array(raw:unknown,max=64):unknown[] {
  demand(Array.isArray(raw)&&raw.length<=max&&Reflect.ownKeys(raw).length===raw.length+1,'workflow_array');
  const d=Object.getOwnPropertyDescriptors(raw);for(let i=0;i<raw.length;i++)demand(d[i]&&'value'in d[i]!,'workflow_array');return raw;
}
function parseCost(raw:unknown):PgxCost {
  const o=shape(raw,['stones','contribution','stamina','items']);demand(safe(o.stones)&&safe(o.contribution)&&safe(o.stamina),'workflow_cost');
  const seen=new Set<string>();const items=array(o.items).map(rawItem=>{const v=shape(rawItem,['itemKey','count']);
    demand(typeof v.itemKey==='string'&&v.itemKey.length>0&&v.itemKey.length<=120&&safe(v.count)&&v.count>0&&!seen.has(v.itemKey),'workflow_cost');seen.add(v.itemKey);return {itemKey:v.itemKey,count:v.count};});
  return {stones:o.stones,contribution:o.contribution,stamina:o.stamina,items};
}
function requirement(raw:unknown):PgxStageReq {
  const o=shape(raw,['realm','layer']);demand(typeof o.realm==='string'&&['golden','nascent','spirit'].includes(o.realm)&&safe(o.layer)&&o.layer>=1&&o.layer<=9,'workflow_stage');return {realm:o.realm,layer:o.layer} as PgxStageReq;
}
function parseObjective(raw:unknown):PgxObjective {
  const o=shape(raw,['id','action','locationId','enemyId','profileSource','minStage']);
  demand(key(o.id)&&key(o.locationId)&&typeof o.action==='string'&&['search','move','battle_win'].includes(o.action),'workflow_objective');
  demand(o.action==='battle_win'?key(o.enemyId)&&key(o.profileSource):o.enemyId===null&&o.profileSource===null,'workflow_objective');
  return {...o,minStage:requirement(o.minStage)} as unknown as PgxObjective;
}
/** Undefined alone means a legacy record with no PGX work. Null, unknown versions and corrupt data never reset. */
export function parsePgxWorkflows(raw:unknown,worldId:string,ownerId:string):PgxParseResult<PgxWorkflows> {
  const roots=memoForReadOnlyProjectionOwner(ownerId,workflowsViewMemo,()=>new Map<string,Map<unknown,PgxParseResult<PgxWorkflows>>>());
  if(!roots)return parseWorkflowsNow(raw,worldId,ownerId);
  let cache=roots.get(worldId);if(!cache){cache=new Map();roots.set(worldId,cache);}
  if(cache.has(raw))return cache.get(raw)!;
  const result=parseWorkflowsNow(raw,worldId,ownerId);
  // Parsed values own their arrays and records; caller previews clone before planning writes.
  const freeze=(v:unknown):void=>{if(v&&typeof v==='object'){for(const child of Object.values(v))freeze(child);Object.freeze(v);}};
  freeze(result);cache.set(raw,result);return result;
}
function parseWorkflowsNow(raw:unknown,worldId:string,ownerId:string):PgxParseResult<PgxWorkflows> {
  try {
    demand(key(worldId)&&key(ownerId),'workflow_owner');
    if(raw===undefined)return {ok:true,value:{version:1,worldId,ownerId,lastEventId:0,institutions:{}}};
    const o=shape(raw,['version','worldId','ownerId','lastEventId','institutions']);
    demand(o.version===1&&o.worldId===worldId&&o.ownerId===ownerId&&safe(o.lastEventId),'workflow_owner');
    const lastEventId=o.lastEventId;
    const institutions:Record<string,PgxWorkflowInstitution>={},eventIds=new Set<number>();let unresolved=0;
    for(const [institutionId,rawInst]of Object.entries(dictionary(o.institutions))){
      const inst=shape(rawInst,['revision','jobs','quota']);demand(safe(inst.revision),'workflow_revision');
      const quota=shape(inst.quota,['worldDay','counts']);demand(safe(quota.worldDay),'workflow_quota');
      const counts:Record<string,number>={};for(const [k,v]of Object.entries(dictionary(quota.counts))){demand(safe(v),'workflow_quota');counts[k]=v;}
      const jobs:Record<string,PgxWorkflowJob>={};
      for(const [definitionId,rawJob]of Object.entries(dictionary(inst.jobs))){
        const j=shape(rawJob,['version','worldId','ownerId','institutionId','id','definitionId','definitionVersion','kind','revision','attempt','status','sourceReceiptId','completionReceiptId','createdAtUtc','cost','rewardChoiceId','objectives','progress']);
        demand(j.version===1&&j.definitionVersion===1&&j.worldId===worldId&&j.ownerId===ownerId&&j.institutionId===institutionId&&j.definitionId===definitionId,'workflow_owner');
        demand(key(j.id)&&key(j.sourceReceiptId)&&safe(j.revision)&&j.revision<=inst.revision&&safe(j.attempt)&&j.attempt>0&&safe(j.createdAtUtc),'workflow_revision');
        demand(typeof j.kind==='string'&&['referral','assessment','course','commission'].includes(j.kind)&&typeof j.status==='string'&&['active','completed','settled','abandoned'].includes(j.status),'workflow_status');
        demand((j.rewardChoiceId===null||key(j.rewardChoiceId))&&(j.completionReceiptId===null||key(j.completionReceiptId)),'workflow_receipt');
        const objectives=array(j.objectives,16).map(parseObjective);demand(objectives.length>0&&new Set(objectives.map(x=>x.id)).size===objectives.length,'workflow_objective');
        const progress=array(j.progress,16).map((p,i)=>{const v=shape(p,['objectiveId','eventId','receiptId']);
          demand(v.objectiveId===objectives[i]?.id&&safe(v.eventId)&&v.eventId>0&&v.eventId<=lastEventId&&!eventIds.has(v.eventId)&&key(v.receiptId),'workflow_progress');
          eventIds.add(v.eventId);return {objectiveId:v.objectiveId as string,eventId:v.eventId,receiptId:v.receiptId};});
        demand(progress.length<=objectives.length,'workflow_progress');
        if(j.status==='active')demand(progress.length<objectives.length&&j.completionReceiptId===null,'workflow_status');
        if(j.status==='completed'||j.status==='settled')demand(progress.length===objectives.length&&j.completionReceiptId===progress.at(-1)?.receiptId,'workflow_status');
        if(j.status==='active'||j.status==='completed')unresolved++;
        jobs[definitionId]={...j,cost:parseCost(j.cost),objectives,progress} as unknown as PgxWorkflowJob;
      }
      institutions[institutionId]={revision:inst.revision,jobs,quota:{worldDay:quota.worldDay,counts}};
    }
    demand(unresolved<=1,'workflow_occupied');return {ok:true,value:{version:1,worldId,ownerId,lastEventId:o.lastEventId,institutions}};
  }catch(e){return {ok:false,reason:e instanceof Error?e.message:'invalid_workflow'};}
}
export function pgxStageMeets(stage:unknown,req:PgxStageReq):boolean {
  const parsed=parseCultivationStage(stage),requirement=parseStageReq(req);
  return !!parsed&&requirement.ok&&compareCultivation(parsed,{version:1,realmId:requirement.req.realm,layer:requirement.req.layer})>=0;
}
export type PgxInstitutionHost=Pick<PgxHeadPacket,'institution'|'rewardPolicyId'>&Partial<Pick<PgxHeadPacket,'referral'|'assessments'|'courses'|'commissions'>>;
export function pgxGuard(ctx:PgxInstitutionContext,head:PgxInstitutionHost,request?:PgxIdentityRequest,allowOff=false):PgxPlanResult|undefined {
  if(!ctx.enabled&&!allowOff)return {ok:false,code:'feature_closed'};
  if(!key(ctx.worldId)||!key(ctx.ownerId)||!key(ctx.receiptId)||!safe(ctx.nowUtc)||!safe(ctx.worldDay)||!safe(ctx.stones)||!safe(ctx.stamina))return {ok:false,code:'invalid_context'};
  if(ctx.access.worldId!==ctx.worldId||ctx.access.ownerId!==ctx.ownerId||ctx.access.nowUtc!==ctx.nowUtc||!resolveInstitution(ctx.access.registry,head.institution.id))return {ok:false,code:'invalid_context'};
  if(ctx.identity){const r=parsePgxIdentityAggregate(ctx.identity);if(!r.ok||r.value.worldId!==ctx.worldId||r.value.ownerId!==ctx.ownerId||r.value.institutionId!==head.institution.id||r.value.sealed)return {ok:false,code:'invalid_identity'};}
  if(ctx.account){const r=parsePgxInstitutionAccount(ctx.account);if(!r.ok||r.value.worldId!==ctx.worldId||r.value.ownerId!==ctx.ownerId||r.value.institutionId!==head.institution.id)return {ok:false,code:'invalid_account'};}
  if(request){const r=parsePgxIdentityRequest(request);if(!r.ok||r.value.institutionId!==head.institution.id)return {ok:false,code:'invalid_request'};if(request.expectedRevision!==(ctx.identity?.revision??0))return {ok:false,code:'revision_conflict'};}
  const wf=parsePgxWorkflows(ctx.workflows,ctx.worldId,ctx.ownerId);if(!wf.ok)return {ok:false,code:wf.reason};
  const inst=wf.value.institutions[head.institution.id];if(inst&&(inst.revision>(ctx.identity?.revision??0)||inst.quota.worldDay>ctx.worldDay))return {ok:false,code:'workflow_revision'};
  const definitions=[...(head.referral?[head.referral]:[]),...(head.assessments??[]),...(head.courses??[]),...(head.commissions??[])];
  if(inst)for(const job of Object.values(inst.jobs)){
    const def=definitions.find(d=>d.id===job.definitionId);
    if(!def||def.kind!==job.kind||job.id!==pgxStableId('pgxj_',[ctx.worldId,ctx.ownerId,def.id,job.attempt])||JSON.stringify(job.cost)!==JSON.stringify(def.cost)
      ||JSON.stringify(job.objectives)!==JSON.stringify(def.objectives)||(def.rewardChoices.length?!def.rewardChoices.some(r=>r.id===job.rewardChoiceId):job.rewardChoiceId!==null))return {ok:false,code:'workflow_definition'};
  }
  if(ctx.storyRun&&(ctx.storyRun.worldId!==ctx.worldId||ctx.storyRun.ownerId!==ctx.ownerId||ctx.storyRun.institutionId!==head.institution.id||ctx.storyRun.integrity!=='valid'||ctx.storyRun.definitionVersion!==1))return {ok:false,code:'invalid_story'};
  if(ctx.busy)return {ok:false,code:'busy'};
  if(!allowOff&&!pgxStageMeets(ctx.stage,{realm:'golden',layer:1}))return {ok:false,code:'stage_required'};
  return undefined;
}
export function pgxPlan(ctx:PgxInstitutionContext,head:PgxInstitutionHost,businessKey:string,text:string):PgxInstitutionPlan {
  const read=parsePgxWorkflows(ctx.workflows,ctx.worldId,ctx.ownerId);if(!read.ok)throw new Error(read.reason);
  const workflows=structuredClone(read.value),id=head.institution.id,old=workflows.institutions[id];
  (workflows.institutions as Record<string,PgxWorkflowInstitution>)[id]={revision:(ctx.identity?.revision??0)+1,jobs:old?{...old.jobs}:{},quota:old?structuredClone(old.quota):{worldDay:ctx.worldDay,counts:{}}};
  return {institutionId:id,expected:[{institutionId:id,identity:ctx.identity?.revision??null}],businessKey,effects:{grants:[],entries:[],storyRuns:[],facts:[]},workflows,
    resourceDelta:{stones:0,stamina:0,items:[]},discovery:{places:[],routes:[]},text,contentIds:[id]};
}
export function pgxProviderPresent(ctx:PgxInstitutionContext,head:PgxHeadPacket,provider:PgxJobDefinition['provider']):boolean {
  const duty=resolveInstitutionDuty(ctx.access.registry,head.institution.id,provider);
  return !!duty&&ctx.locationId===duty.locationId&&ctx.presentNpcIds.includes(duty.npcId);
}
export function pgxHasReceipt(ctx:PgxInstitutionContext,id:string):boolean {return ctx.access.sourceReceiptRefs.some(r=>r.id===id&&r.worldId===ctx.worldId&&r.ownerId===ctx.ownerId&&r.institutionId===ctx.identity?.institutionId&&!r.sealed);}
/** OFF admits only this previously paid, source-verified work item, never a new workflow. */
export function pgxPaidWorkflow(ctx:PgxInstitutionContext,head:PgxHeadPacket,resourceId?:string|null):PgxWorkflowJob|undefined {
  const r=parsePgxWorkflows(ctx.workflows,ctx.worldId,ctx.ownerId);if(!r.ok)return undefined;
  return Object.values(r.value.institutions[head.institution.id]?.jobs??{}).find(j=>j.kind!=='referral'&&(j.status==='active'||j.status==='completed')
    &&(resourceId===undefined||j.id===resourceId||j.definitionId===resourceId)&&pgxHasReceipt(ctx,j.sourceReceiptId)&&j.progress.every(p=>pgxHasReceipt(ctx,p.receiptId))
    &&(j.cost.stones>0||j.cost.contribution>0||j.cost.stamina>0||j.cost.items.length>0||j.progress.length>0));
}
function updateRun(plan:PgxInstitutionPlan,ctx:PgxInstitutionContext,run:PgxStoryRun):void {
  plan.effects={...plan.effects,storyRuns:[{run:{...run,revision:(ctx.storyRun?.revision??0)+1,updatedAtUtc:ctx.nowUtc},expectedRevision:ctx.storyRun?.revision??null}]};
}
function fact(plan:PgxInstitutionPlan,ctx:PgxInstitutionContext,kind:import('../db/repositories/sect-affiliation-repo.ts').PgxStoryFact['kind'],subjectId:string,payload:Record<string,string|number|null>):void {
  const f={version:1 as const,id:pgxStableId('pgxf_',[ctx.worldId,ctx.ownerId,kind,subjectId,ctx.receiptId]),worldId:ctx.worldId,ownerId:ctx.ownerId,kind,subjectId,
    institutionId:plan.institutionId,sourceReceiptId:ctx.receiptId,createdAtUtc:ctx.nowUtc,audience:'self' as const,payload};plan.effects={...plan.effects,facts:[...plan.effects.facts,f]};
}
export function pgxAccountDelta(plan:PgxInstitutionPlan,ctx:PgxInstitutionContext,amount:number):void {
  if(!amount)return;const account=ctx.account,beforeAvailable=account?.available??0,beforeTotal=account?.total??0;
  demand(Number.isSafeInteger(amount)&&beforeAvailable+amount>=0&&Number.isSafeInteger(beforeAvailable+amount)&&Number.isSafeInteger(beforeTotal+Math.max(0,amount)),'insufficient_contribution');
  plan.expected=[{...plan.expected[0]!,account:account?.revision??null}];
  plan.effects={...plan.effects,entries:[{version:1,id:pgxStableId('pgxa_',[ctx.receiptId,plan.institutionId]),worldId:ctx.worldId,ownerId:ctx.ownerId,institutionId:plan.institutionId,
    operation:amount>0?'grant':'spend',source:'program',sourceReceiptId:ctx.receiptId,businessKey:plan.businessKey,amount:Math.abs(amount),
    beforeAvailable,afterAvailable:beforeAvailable+amount,beforeTotal,afterTotal:beforeTotal+Math.max(0,amount)}]};
}
export function pgxPay(plan:PgxInstitutionPlan,ctx:PgxInstitutionContext,cost:PgxCost):boolean {
  if(ctx.stones<cost.stones||ctx.stamina<cost.stamina||(ctx.account?.available??0)<cost.contribution||cost.items.some(i=>(ctx.items[i.itemKey]??0)<i.count))return false;
  plan.resourceDelta={stones:-cost.stones,stamina:-cost.stamina,items:cost.items.map(i=>({itemKey:i.itemKey,delta:-i.count}))};pgxAccountDelta(plan,ctx,-cost.contribution);return true;
}
export function pgxBeginJob(plan:PgxInstitutionPlan,ctx:PgxInstitutionContext,definition:PgxJobDefinition,choice:string|null):PgxWorkflowJob|undefined {
  if(Object.values(plan.workflows.institutions).some(i=>Object.values(i.jobs).some(j=>j.status==='active'||j.status==='completed')))return undefined;
  const inst=plan.workflows.institutions[plan.institutionId]!,prior=inst.jobs[definition.id];if(prior?.status==='settled'&&!definition.repeatable)return undefined;
  if(definition.rewardChoices.length?!definition.rewardChoices.some(r=>r.id===choice):choice!==null)return undefined;
  if(inst.quota.worldDay<ctx.worldDay)inst.quota={worldDay:ctx.worldDay,counts:{}};
  if(definition.dailyLimit!==null&&(inst.quota.counts[definition.id]??0)>=definition.dailyLimit)return undefined;
  const attempt=(prior?.attempt??0)+1,instanceId=pgxStableId('pgxj_',[ctx.worldId,ctx.ownerId,definition.id,attempt]);
  // The account row and receipt must use the SAME final instance business key before creating any effects.
  plan.businessKey=`${definition.kind}/${instanceId}/begin`;
  if(!pgxPay(plan,ctx,definition.cost))return undefined;
  if(definition.dailyLimit!==null)(inst.quota.counts as Record<string,number>)[definition.id]=(inst.quota.counts[definition.id]??0)+1;
  const job:PgxWorkflowJob={version:1,worldId:ctx.worldId,ownerId:ctx.ownerId,institutionId:plan.institutionId,id:instanceId,
    definitionId:definition.id,definitionVersion:1,kind:definition.kind,revision:inst.revision,attempt,status:'active',sourceReceiptId:ctx.receiptId,completionReceiptId:null,
    createdAtUtc:ctx.nowUtc,cost:structuredClone(definition.cost),rewardChoiceId:choice,objectives:structuredClone(definition.objectives),progress:[]};
  (inst.jobs as Record<string,PgxWorkflowJob>)[definition.id]=job;return job;
}
export function pgxCompletedJob(ctx:PgxInstitutionContext,head:PgxHeadPacket,definition:PgxJobDefinition,sourceReceiptId:string|null):PgxWorkflowJob|undefined {
  const r=parsePgxWorkflows(ctx.workflows,ctx.worldId,ctx.ownerId);if(!r.ok)return undefined;const j=r.value.institutions[head.institution.id]?.jobs[definition.id];
  return j&&j.status==='completed'&&j.completionReceiptId===sourceReceiptId&&sourceReceiptId!==null&&pgxHasReceipt(ctx,sourceReceiptId)&&pgxHasReceipt(ctx,j.sourceReceiptId)?j:undefined;
}
export function pgxSettleJob(plan:PgxInstitutionPlan,job:PgxWorkflowJob):void {
  const inst=plan.workflows.institutions[plan.institutionId]!;(inst.jobs as Record<string,PgxWorkflowJob>)[job.definitionId]={...job,status:'settled',revision:inst.revision};
}
export function pgxRewardJob(plan:PgxInstitutionPlan,ctx:PgxInstitutionContext,def:PgxJobDefinition,job:PgxWorkflowJob):void {
  const choice=def.rewardChoices.find(r=>r.id===job.rewardChoiceId);demand(!def.rewardChoices.length||choice,'invalid_reward_choice');
  const rewards=choice?.items??def.rewards;plan.resourceDelta={...plan.resourceDelta,items:rewards.map(i=>({itemKey:i.itemKey,delta:i.count}))};pgxAccountDelta(plan,ctx,choice?.contribution??def.contributionReward);
}
function grantProgram(plan:PgxInstitutionPlan,ctx:PgxInstitutionContext,head:PgxHeadPacket,programId:string):PgxGrant|undefined {
  const program=head.institution.programs.find(p=>p.id===programId);if(!program)return undefined;
  const current=ctx.access.grants.map(g=>parsePgxGrant(g));if(current.some(g=>!g.ok))return undefined;
  if(current.some(g=>g.ok&&g.value.status==='active'&&(g.value.institutionId===head.institution.id&&g.value.programId===programId||program.primaryStudy&&g.value.primaryStudy)))return undefined;
  const grant:PgxGrant={version:1,id:pgxStableId('pgxg_',[ctx.worldId,ctx.ownerId,programId,ctx.receiptId]),worldId:ctx.worldId,ownerId:ctx.ownerId,institutionId:head.institution.id,
    programId,kind:program.kind,status:'active',revision:1,sourceReceiptId:ctx.receiptId,issuedAtUtc:ctx.nowUtc,endedAtUtc:null,primaryStudy:program.primaryStudy,scopes:structuredClone(program.scopes)};
  plan.effects={...plan.effects,grants:[...plan.effects.grants,{grant,expectedRevision:null}]};return grant;
}
function endProgram(plan:PgxInstitutionPlan,ctx:PgxInstitutionContext,programId:string):void {
  for(const raw of ctx.access.grants){const g=parsePgxGrant(raw);if(g.ok&&g.value.status==='active'&&g.value.institutionId===plan.institutionId&&g.value.programId===programId)
    plan.effects={...plan.effects,grants:[...plan.effects.grants,{grant:{...g.value,status:'ended',revision:g.value.revision+1,endedAtUtc:ctx.nowUtc},expectedRevision:g.value.revision}]};}
}

function originPresent(ctx:PgxInstitutionContext,head:PgxHeadPacket,entry:'mentor'|'officer'|'public'):boolean {
  if(entry==='public')return ctx.publicReferralAllowed&&(ctx.formalSectId===null||ctx.formalSectId===head.originSectId)&&ctx.locationId===head.publicProvider.locationId&&ctx.presentNpcIds.includes(head.publicProvider.npcId);
  if(ctx.formalSectId!==head.originSectId)return false;
  if(entry==='mentor')return !!ctx.mentor&&ctx.mentor.effective&&ctx.mentor.sectId===ctx.formalSectId&&ctx.presentNpcIds.includes(ctx.mentor.npcId);
  return !!ctx.originProvider&&ctx.locationId===ctx.originProvider.locationId&&ctx.presentNpcIds.includes(ctx.originProvider.npcId);
}
/** A busy/absent mentor never blocks the configured officer fallback or changes the mentor contract. */
function existingOriginPresent(ctx:PgxInstitutionContext,head:PgxHeadPacket,run:PgxStoryRun):boolean {
  return originPresent(ctx,head,run.entry)||originPresent(ctx,head,'officer')||originPresent(ctx,head,'public');
}
function setDiscovery(plan:PgxInstitutionPlan,head:PgxHeadPacket):void {
  const places=Object.keys(head.locations);
  const routes=[...head.links,...Object.values(head.locations).flatMap(l=>Object.entries(l.exits).map(([direction,to])=>({from:l.key,direction:direction as ExitDir,to:to!})))];
  // Knowledge may include the authored road; visibility separately applies every destination's realm requirement.
  plan.discovery={places,routes};
}
export function planSectReferral(ctx:PgxInstitutionContext,head:PgxHeadPacket,request:PgxIdentityRequest):PgxPlanResult {
  try {
    const recovery=request.operation==='program_leave'||request.operation==='recover'||request.operation==='assessment_settle'&&!!pgxPaidWorkflow(ctx,head,request.resourceId)
      ||request.operation==='return_report'&&ctx.storyRun?.state==='entrusted'&&request.sourceReceiptId===ctx.storyRun.commissionReceiptId&&!!request.sourceReceiptId&&pgxHasReceipt(ctx,request.sourceReceiptId);
    const guard=pgxGuard(ctx,head,request,recovery);if(guard)return guard;
    const run=ctx.storyRun,op=request.operation;
    const plan=pgxPlan(ctx,head,`identity/${head.institution.id}/${ctx.ownerId}/${op}/${request.resourceId}/${op==='assessment_begin'?(ctx.identity?.revision??0):'once'}`,'手续已经核验。');
    if(op==='program_leave'){
      if(!head.institution.programs.some(p=>p.id===request.resourceId))return {ok:false,code:'unknown_program'};
      endProgram(plan,ctx,request.resourceId!);if(!plan.effects.grants.length)return {ok:false,code:'missing_grant'};
      const inst=plan.workflows.institutions[head.institution.id]!;
      for(const [id,job]of Object.entries(inst.jobs)){
        const def=[head.referral,...head.assessments,...head.courses,...head.commissions].find(d=>d.id===job.definitionId);
        if((job.status==='active'||job.status==='completed')&&(def?.programId===request.resourceId||job.kind==='assessment'&&request.resourceId===head.visitorProgramId))
          (inst.jobs as Record<string,PgxWorkflowJob>)[id]={...job,status:'abandoned',revision:inst.revision};
      }
      plan.businessKey=`identity/${head.institution.id}/${ctx.ownerId}/leave/${request.resourceId}/${ctx.identity?.revision??0}`;
      plan.text='当前进修许可已经结束。已学本领与旧凭据保留，原宗籍和师承照旧。';return {ok:true,plan};
    }
    if(op==='recover')return {ok:false,code:'recovery_route_only'};
    if(op==='referral_begin'){
      if(request.resourceId!==head.referral.id||run)return {ok:false,code:run?'story_exists':'unknown_resource'};
      const entry=request.choiceId as 'mentor'|'officer'|'public';if(!originPresent(ctx,head,entry))return {ok:false,code:'provider_unavailable'};
      const source=entry==='mentor'?{kind:'mentor_contract' as const,id:ctx.mentor!.id,revision:ctx.mentor!.revision}:
        entry==='officer'?{kind:'formal_sect' as const,id:ctx.formalSectId!,revision:null}:{kind:'public_referral' as const,id:head.publicProvider.npcId,revision:null};
      const created:PgxStoryRun={version:1,id:pgxStableId('pgxs_',[ctx.worldId,ctx.ownerId,head.institution.id]),worldId:ctx.worldId,ownerId:ctx.ownerId,institutionId:head.institution.id,revision:0,state:'recalled',integrity:'valid',
        originSectId:ctx.formalSectId,entry,entrySource:source,mentorContractId:entry==='mentor'?ctx.mentor!.id:null,createdAtUtc:ctx.nowUtc,updatedAtUtc:ctx.nowUtc,
        referralTaskReceiptId:null,referralReceiptId:null,arrivalReceiptId:null,assessment:null,studyGrantId:null,commissionInstanceId:null,commissionReceiptId:null,returnReceiptId:null,definitionVersion:1,rewardPolicyId:head.rewardPolicyId};
      updateRun(plan,ctx,created);plan.contentIds=[];plan.text=entry==='public'?'引路人核过你的金丹修为，提到一条可凭亲历取得引荐的路。':head.text.recall;return {ok:true,plan};
    }
    if(!run)return {ok:false,code:'story_required'};
    if(op==='lineage_read'){
      if(request.resourceId!==run.id||run.state!=='recalled'||!existingOriginPresent(ctx,head,run))return {ok:false,code:'story_or_provider'};
      if(!pgxBeginJob(plan,ctx,head.referral,null))return {ok:false,code:'workflow_occupied'};
      updateRun(plan,ctx,{...run,state:'lineage_read'});fact(plan,ctx,'lineage_revealed',run.id,{originSectId:run.originSectId,parentId:head.institution.id});
      plan.text=head.text.lineage;return {ok:true,plan};
    }
    if(op==='referral_prove'){
      if(request.resourceId!==head.referral.id||run.state!=='lineage_read'||run.referralTaskReceiptId||!existingOriginPresent(ctx,head,run))return {ok:false,code:'story_or_provider'};
      const job=pgxCompletedJob(ctx,head,head.referral,request.sourceReceiptId);if(!job)return {ok:false,code:'objective_receipt_required'};
      pgxSettleJob(plan,job);updateRun(plan,ctx,{...run,referralTaskReceiptId:job.completionReceiptId});plan.text='实地记录已由引荐人核验，可以签发引荐。';return {ok:true,plan};
    }
    if(op==='referral_issue'){
      if(request.resourceId!==run.id||run.state!=='lineage_read'||!run.referralTaskReceiptId||!pgxHasReceipt(ctx,run.referralTaskReceiptId)||!existingOriginPresent(ctx,head,run))return {ok:false,code:'story_or_provider'};
      if(!grantProgram(plan,ctx,head,head.visitorProgramId)||!grantProgram(plan,ctx,head,head.cooperationProgramId))return {ok:false,code:'grant_conflict'};
      updateRun(plan,ctx,{...run,state:'referred',referralReceiptId:ctx.receiptId});fact(plan,ctx,'referral_earned',run.id,{entry:run.entry,originSectId:run.originSectId});
      setDiscovery(plan,head);plan.text=head.text.referral;return {ok:true,plan};
    }
    if(op==='arrival_register'){
      if(request.resourceId!==run.id||run.state!=='referred'||!ctx.visited.includes(head.gateId)||!pgxProviderPresent(ctx,head,{role:'officer',department:'office'}))return {ok:false,code:'arrival_required'};
      if(!resolvePgxAccess(ctx.access,head.institution.id,'enter',head.institution.departments.office!).allowed)return {ok:false,code:'permission_required'};
      updateRun(plan,ctx,{...run,state:'arrived',arrivalReceiptId:ctx.receiptId});fact(plan,ctx,'head_arrived',run.id,{locationId:head.gateId});plan.text=head.text.arrival;return {ok:true,plan};
    }
    if(op==='assessment_begin'){
      const def=head.assessments.find(d=>d.id===request.resourceId);if(!def||!def.available||request.choiceId!==def.id||run.state!=='arrived'||!pgxProviderPresent(ctx,head,def.provider))return {ok:false,code:'assessment_unavailable'};
      if(!resolvePgxAccess(ctx.access,head.institution.id,'enter',head.institution.departments.training!).allowed)return {ok:false,code:'permission_required'};
      const job=pgxBeginJob(plan,ctx,def,null);if(!job)return {ok:false,code:'cost_or_occupied'};
      updateRun(plan,ctx,{...run,assessment:{definitionId:def.id,attempt:job.attempt,instanceId:job.id,status:'active'}});plan.text=def.name+'已登记，考核费已锁定；以亲历的调查或实战记录核验。';return {ok:true,plan};
    }
    if(op==='assessment_settle'){
      const def=head.assessments.find(d=>d.id===run.assessment?.definitionId);if(!def||run.state!=='arrived'||request.resourceId!==run.assessment?.instanceId||!pgxProviderPresent(ctx,head,def.provider))return {ok:false,code:'assessment_unavailable'};
      const job=pgxCompletedJob(ctx,head,def,request.sourceReceiptId);if(!job||job.id!==run.assessment.instanceId)return {ok:false,code:'objective_receipt_required'};
      const grant=grantProgram(plan,ctx,head,head.studyProgramId);if(!grant)return {ok:false,code:'primary_study_conflict'};
      pgxSettleJob(plan,job);endProgram(plan,ctx,head.visitorProgramId);updateRun(plan,ctx,{...run,state:'admitted',assessment:{...run.assessment,status:'won'},studyGrantId:grant.id});
      fact(plan,ctx,'study_admitted',run.id,{programId:grant.programId,grantId:grant.id});plan.text=head.text.admitted;return {ok:true,plan};
    }
    if(op==='return_report'){
      if(request.resourceId!==run.id||run.state!=='entrusted'||request.sourceReceiptId!==run.commissionReceiptId||!run.commissionReceiptId||!pgxHasReceipt(ctx,run.commissionReceiptId)||!existingOriginPresent(ctx,head,run))return {ok:false,code:'return_receipt_required'};
      updateRun(plan,ctx,{...run,state:'returned',returnReceiptId:ctx.receiptId});fact(plan,ctx,'branch_returned',run.id,{originSectId:run.originSectId,commissionReceiptId:run.commissionReceiptId});plan.text=head.text.returned;return {ok:true,plan};
    }
    return {ok:false,code:'unsupported_operation'};
  }catch(e){return {ok:false,code:e instanceof Error?e.message:'invalid_plan'};}
}

/** Advancing real actions creates its own receipt in that action's transaction; inspecting a page cannot call this. */
export function observePgxWorkflows(ctx:PgxInstitutionContext,head:PgxHeadPacket,signal:PgxObjectiveSignal):PgxPlanResult|null {
  try {
    const guard=pgxGuard({...ctx,busy:false},head,undefined,!!pgxPaidWorkflow(ctx,head));if(guard)return guard;
    if(signal.worldId!==ctx.worldId||signal.ownerId!==ctx.ownerId||signal.locationId!==ctx.locationId||!safe(signal.eventId)||signal.eventId===0)return {ok:false,code:'invalid_signal'};
    const r=parsePgxWorkflows(ctx.workflows,ctx.worldId,ctx.ownerId);if(!r.ok)return {ok:false,code:r.reason};
    if(signal.eventId<=r.value.lastEventId)return null;
    const inst=r.value.institutions[head.institution.id],job=inst&&Object.values(inst.jobs).find(j=>j.status==='active');if(!job)return null;
    const objective=job.objectives[job.progress.length];if(!objective||objective.action!==signal.action||objective.locationId!==signal.locationId||!pgxStageMeets(signal.stage,objective.minStage))return null;
    if(objective.action==='battle_win'){
      const enemyStage=parseCultivationStage(signal.enemyStage);
      if(objective.enemyId!==signal.enemyId||objective.profileSource!==signal.profileSource||!enemyStage||enemyStage.realmId!==objective.minStage.realm||enemyStage.layer!==objective.minStage.layer)return null;
    }
    if(job.kind!=='referral'&&Object.hasOwn(head.locations,signal.locationId)&&!resolvePgxAccess(ctx.access,head.institution.id,'enter',signal.locationId).allowed)return {ok:false,code:'permission_required'};
    if((job.kind==='course'||job.kind==='commission')&&!resolvePgxAccess(ctx.access,head.institution.id,job.kind==='course'?'study':'commission',job.definitionId).allowed)return {ok:false,code:'permission_required'};
    if(!pgxHasReceipt(ctx,job.sourceReceiptId))return {ok:false,code:'source_receipt_required'};
    const plan=pgxPlan(ctx,head,`objective/${job.id}/${objective.id}/${signal.eventId}`,'亲历记录已记入本次课题，回报时将核验这份凭据。');
    const progress=[...job.progress,{objectiveId:objective.id,eventId:signal.eventId,receiptId:ctx.receiptId}],complete=progress.length===job.objectives.length;
    (plan.workflows.institutions[head.institution.id]!.jobs as Record<string,PgxWorkflowJob>)[job.definitionId]={...job,revision:(ctx.identity?.revision??0)+1,progress,status:complete?'completed':'active',completionReceiptId:complete?ctx.receiptId:null};
    plan.workflows.lastEventId=signal.eventId;plan.contentIds=[head.institution.id,job.definitionId];return {ok:true,plan};
  }catch(e){return {ok:false,code:e instanceof Error?e.message:'invalid_signal'};}
}

/** Shared helper for the first commission's one-time story node. No relationship/facility mutation. */
export function pgxRecordCommission(plan:PgxInstitutionPlan,ctx:PgxInstitutionContext,head:PgxHeadPacket,job:PgxWorkflowJob):void {
  const run=ctx.storyRun;demand(run&&run.state==='admitted','story_required');
  updateRun(plan,ctx,{...run,state:'entrusted',commissionInstanceId:job.id,commissionReceiptId:ctx.receiptId});
  fact(plan,ctx,'commission_completed',job.id,{programId:head.studyProgramId,outcome:'success'});
}
