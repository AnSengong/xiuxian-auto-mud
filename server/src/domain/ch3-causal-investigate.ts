/** G7-INVESTIGATE: synchronous pure inquiry plans. No IO, movement, secrets or rewards. */
import {createHash} from 'node:crypto';
import {validateCausalChoice,type ValidatedCausalChoice,type CausalSourceRef} from './ch3-causal-contract.ts';
import {projectCausalSources,clinicOpeningCausalSource,type CausalSourceReader,type CausalFactRecord} from './ch3-causal-sources.ts';
import type {CausalSeedConfig} from './data/ch3-causal.ts';
import type {PublicClinicConfig} from './data/ch3-danxia-visitor.ts';
import {parseBundle,clinicConfigRef,type Bundle} from './ch3-clinic.ts';
import {clinicReceiptEvent,eventMatchesClinic} from './ch3-clinic-sources.ts';

export const INVESTIGATE_VERSION='ch3-investigate-v1' as const;
export const INVESTIGATE_MAX_RECORDS=32;
export const INVESTIGATE_COOLDOWN_TICKS=1;
export interface InvestigationTask {config:PublicClinicConfig;bundle:Bundle;receiptEventIds:readonly number[];}
export interface InvestigationActor {
  id:string;worldInstanceId:string;locationId:string;sectId?:string;
  status:'available'|'sleeping'|'busy'|'escorting'|'departed'|'dead';
  duty:'public_notice'|'public_clinic'|'other'|null;canInvestigate:boolean;
}
export interface InvestigationContext {
  enabled:boolean;worldInstanceId:string;actorId:string;nowTick:number;policyVersion:string;relevantStateHash:string;
  sources:CausalSourceReader;actor:(id:string)=>InvestigationActor|undefined;
  accessible:(actorId:string,locationId:string)=>boolean;
  configAvailable:(hash:string)=>boolean;
  /** Trusted original source/task/event joins, scoped to this world by the future Repository adapter. */
  opening:(rootEventId:number)=>unknown;task:(rootEventId:number)=>InvestigationTask|undefined;
  clinicEvent:(eventId:number)=>Record<string,unknown>|undefined;
  /** Server-owned refs to already known evidence; absence never discloses a hidden receipt. */
  evidenceRefs:(actorId:string,rootEventId:number)=>readonly CausalSourceRef[];
  event:(eventId:number)=>{eventId:number;body:InvestigationEvent}|undefined;
}
interface Payload {choice:ValidatedCausalChoice;seed:CausalSeedConfig;clinic:PublicClinicConfig;}
export interface InvestigationEvent {
  version:typeof INVESTIGATE_VERSION;worldInstanceId:string;investigationId:string;payloadHash:string;
  rootEventId:number;parentEventId:number;actorId:string;locationId:string;tick:number;
  audience:{kind:'private';subjectIds:readonly string[]};leadId:string;
  outcome:'found'|'no_finding';fact:'clinic_sign_completed'|'public_notice_checked'|'public_notice_unconfirmed';
  evidenceEventIds:readonly number[];expiresAtTick:number;sourcePinHash:string;
}
export interface InvestigationRecord {id:string;payload:Payload;eventId:number;event:InvestigationEvent;}
export interface InvestigationLedger {version:typeof INVESTIGATE_VERSION;worldInstanceId:string;revision:number;records:readonly InvestigationRecord[];}
export interface InvestigationPlan {stage:'planned';executionAuthority:false;expectedRevision:number;payload:Payload;event:InvestigationEvent;}
export type InvestigationResult={kind:'plan';plan:InvestigationPlan}|{kind:'replay';record:InvestigationRecord}
  |{kind:'rejected';reason:'unavailable'|'invalid_ledger'|'request_conflict'|'duplicate_intent'|'capacity'|'cooldown'|'clock_rollback'};
export interface InvestigationKnowledge {
  kind:'authorized_investigation_fact';actorId:string;rootEventId:number;receiptEventId:number;
  fact:InvestigationEvent['fact'];evidenceEventIds:readonly number[];expiresAtTick:number;
  audience:InvestigationEvent['audience'];
}
export type InvestigationCommit={ok:true;ledger:InvestigationLedger;record:InvestigationRecord;knowledgeProjections:readonly InvestigationKnowledge[];replay:boolean}
  |{ok:false;reason:'invalid_ledger'|'invalid_plan'|'uncommitted_event'};
const nat=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
export function causalCanonical(v:unknown):string {
  const sort=(x:unknown):unknown=>Array.isArray(x)?x.map(sort):x&&typeof x==='object'?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,w])=>[k,sort(w)])):x;
  return JSON.stringify(sort(v));
}
export const causalHash=(v:unknown)=>createHash('sha256').update(causalCanonical(v)).digest('hex');
function freeze<T>(v:T):T {const c=structuredClone(v);const visit=(x:unknown):void=>{if(x&&typeof x==='object'){Object.values(x).forEach(visit);Object.freeze(x);}};visit(c);return c;}
const key=(c:ValidatedCausalChoice)=>'investigate_'+causalHash([c.worldInstanceId,c.actorId,c.requestId]);
const business=(p:Payload)=>causalHash([p.choice.worldInstanceId,p.choice.actorId,p.choice.rootEventId,p.choice.selected.action]);
const reject=(reason:Extract<InvestigationResult,{kind:'rejected'}>['reason']='unavailable'):InvestigationResult=>({kind:'rejected',reason});

/** Derive a closed private fact ONLY from the original G5 bundle and all three canonical receipts. */
export function clinicCompletionCausalSource(t:InvestigationTask,world:string,policy:string,now:number,rows:InvestigationContext['clinicEvent']):CausalFactRecord|undefined {
  try {
    const b=parseBundle(t.config,t.bundle);if(!b||b.worldId!==world||b.orders.check_sign.state!=='completed'||b.receipts.length!==t.receiptEventIds.length)return;
    const owner=b.orders.check_sign.ownerId;if(!owner)return;
    const receipts=b.receipts.map((r,i)=>({r,id:t.receiptEventIds[i]!})).filter(x=>x.r.actorId===owner&&x.r.work==='check_sign');
    if(receipts.length!==3||receipts.map(x=>x.r.op).join(',')!=='accept,inspect,report')return;
    let previous=b.sourceEventId;
    for(const x of receipts){const row=rows(x.id);if(!nat(x.id)||x.id<=previous||x.r.tick>now||!row||row.id!==x.id||!eventMatchesClinic(row,clinicReceiptEvent(t.config,owner,b.sourceEventId,'check_sign',x.r.state),x.r.tick))return;previous=x.id;}
    const last=receipts[2]!;
    return {worldInstanceId:world,eventId:last.id,rootEventId:b.sourceEventId,parentEventId:b.sourceEventId,tick:last.r.tick,expiresAtTick:b.expiresAt,
      ownerId:owner,policyVersion:policy,sourceVersion:clinicConfigRef(t.config),fact:{key:'clinic_sign_completed',subjectId:owner,locationId:t.config.service.id,hostSectId:t.config.hostSectId},
      audience:{kind:'private',subjectIds:[owner]}};
  }catch{return;}
}
function projection(refs:readonly CausalSourceRef[],c:ValidatedCausalChoice,ctx:InvestigationContext,locationId:string){
  return projectCausalSources(refs,{worldInstanceId:ctx.worldInstanceId,actorId:c.actorId,nowTick:ctx.nowTick,policyVersion:ctx.policyVersion,purposeId:'investigate',locationId,
    sectId:ctx.actor(c.actorId)?.sectId,operation:'read',audience:{kind:'private',subjectIds:[c.actorId]}},ctx.sources);
}
function result(p:Payload,ctx:InvestigationContext):InvestigationEvent|undefined {
  const {choice:c,seed,clinic}=p,a=c.selected.action;if(a.type!=='investigate_lead')return;
  const lead=seed.leads.find(l=>l.id===a.leadId),template=lead?.condition==='original_completed_receipt'?'inspect_original_receipt':'recheck_public_board';
  if(!lead||lead.consumer!=='G7-INVESTIGATE'||lead.absence!=='no_finding'||a.locationId!==lead.locationId||a.evidenceTemplateId!==template||c.selected.effectTemplateId!==template
    ||!seed.templates.some(t=>t.id===template&&t.action==='investigate_lead'&&t.consumer==='G7-INVESTIGATE'&&t.executable===false)
    ||!['original_completed_receipt','current_public_notice'].includes(lead.condition)
    ||lead.requiredFact!==(lead.condition==='original_completed_receipt'?'clinic_sign_completed':'clinic_open')
    ||lead.locationId!==(lead.condition==='original_completed_receipt'?clinic.outer.id:clinic.service.id)
    ||seed.clinicId!==clinic.id||seed.hostSectId!==clinic.hostSectId||seed.policyVersion!==c.policyVersion||seed.root.ownerId!==clinic.staff.medical.id||seed.root.locationId!==clinic.service.id)return;
  const actor=ctx.actor(c.actorId);
  if(!ctx.enabled||!actor||actor.id!==c.actorId||actor.worldInstanceId!==ctx.worldInstanceId||actor.locationId!==a.locationId||actor.status!=='available'||actor.duty==='other'
    ||!actor.canInvestigate||!ctx.accessible(c.actorId,a.locationId)||!ctx.configAvailable(causalHash(seed)))return;
  const v=validateCausalChoice({candidateId:c.selected.candidateId},{...c,candidates:[c.selected]},ctx,ctx.nowTick);
  if(!v.ok||causalCanonical(v.value)!==causalCanonical(c)||c.selected.audience.kind!=='private'||c.selected.audience.subjectIds.length!==1||c.selected.audience.subjectIds[0]!==c.actorId)return;
  const sources=projection(c.selected.sourceRefs,c,ctx,a.locationId);
  if(sources.state!=='known'||c.selected.parentEventId!==c.rootEventId||!sources.sources.some(s=>s.record.eventId===c.rootEventId)
    ||sources.sources.some(s=>s.record.rootEventId!==c.rootEventId||s.record.eventId!==c.rootEventId||s.record.ownerId!==seed.root.ownerId||s.record.fact.key!=='clinic_open'
      ||s.record.fact.subjectId!==clinic.id||s.record.fact.locationId!==clinic.service.id||s.record.fact.hostSectId!==clinic.hostSectId||s.record.sourceVersion!==clinicConfigRef(clinic)))return;
  let evidence:number[]=[],found=false;
  const pins=sources.sources.map(s=>[s.record.eventId,s.digest,s.grantGeneration,s.grantId]);
  if(lead.condition==='current_public_notice'){
    const actual=clinicOpeningCausalSource(clinic,ctx.opening(c.rootEventId),ctx.policyVersion);
    found=!!actual&&sources.sources.some(s=>causalCanonical(s.record)===causalCanonical(actual));if(found)evidence=[c.rootEventId];
  }else{
    const refs=ctx.evidenceRefs(c.actorId,c.rootEventId),known=projection(refs,c,ctx,a.locationId);
    // Do not touch the private task reader until actual Knowledge + current owner grant authorize the evidence.
    if(known.state==='known'){
      pins.push(...known.sources.map(s=>[s.record.eventId,s.digest,s.grantGeneration,s.grantId]));
      const task=ctx.task(c.rootEventId),actual=task&&clinicConfigRef(task.config)===clinicConfigRef(clinic)&&task.bundle.sourceEventId===c.rootEventId
        &&task.bundle.createdAt===sources.sources[0]!.record.tick&&task.bundle.expiresAt===sources.sources[0]!.record.expiresAtTick
        ?clinicCompletionCausalSource(task,ctx.worldInstanceId,ctx.policyVersion,ctx.nowTick,ctx.clinicEvent):undefined;
      found=!!actual&&actual.rootEventId===c.rootEventId&&known.sources.some(s=>causalCanonical(s.record)===causalCanonical(actual));
      if(found)evidence=[actual!.eventId];
    }
  }
  const expiry=Math.min(c.expiresAtTick,...sources.sources.map(s=>s.record.expiresAtTick));
  return {version:INVESTIGATE_VERSION,worldInstanceId:ctx.worldInstanceId,investigationId:key(c),payloadHash:causalHash(p),rootEventId:c.rootEventId,
    parentEventId:evidence.at(-1)??c.rootEventId,actorId:c.actorId,locationId:a.locationId,tick:ctx.nowTick,audience:{kind:'private',subjectIds:[c.actorId]},leadId:lead.id,
    outcome:found?'found':'no_finding',fact:found?(lead.condition==='original_completed_receipt'?'clinic_sign_completed':'public_notice_checked'):'public_notice_unconfirmed',evidenceEventIds:evidence,expiresAtTick:expiry,sourcePinHash:causalHash(pins)};
}
function joined(eventId:number,e:InvestigationEvent,ctx:InvestigationContext):boolean {
  const row=ctx.event(eventId);return nat(eventId)&&eventId>e.parentEventId&&row?.eventId===eventId&&causalCanonical(row.body)===causalCanonical(e);
}
export function emptyInvestigationLedger(worldInstanceId:string):InvestigationLedger {
  if(!worldInstanceId||worldInstanceId.length>128)throw Error('invalid_investigation_world');
  return freeze({version:INVESTIGATE_VERSION,worldInstanceId,revision:0,records:[]});
}
/** Historical recovery trusts canonical committed receipts, never a self-reported terminal flag. */
export function readInvestigationLedger(raw:unknown,ctx:InvestigationContext):InvestigationLedger|undefined {
  try {
    const l=raw as InvestigationLedger;if(!l||Object.keys(l).length!==4||l.version!==INVESTIGATE_VERSION||l.worldInstanceId!==ctx.worldInstanceId||!nat(l.revision)||l.revision!==l.records.length||l.records.length>INVESTIGATE_MAX_RECORDS)return;
    const identities=new Set<string>(),businesses=new Set<string>(),events=new Set<number>();let previous=0;
    for(const r of l.records){const c=r.payload.choice,e=r.event;
      if(Object.keys(r).length!==4||c.worldInstanceId!==l.worldInstanceId||r.id!==key(c)||e.investigationId!==r.id||e.payloadHash!==causalHash(r.payload)||e.worldInstanceId!==l.worldInstanceId
        ||e.actorId!==c.actorId||e.rootEventId!==c.rootEventId||identities.has(r.id)||businesses.has(business(r.payload))||events.has(r.eventId)||r.eventId<=previous||!joined(r.eventId,e,ctx)
        ||!nat(e.tick)||!nat(e.expiresAtTick)||e.tick<c.createdAtTick||e.tick>=e.expiresAtTick||e.expiresAtTick>c.expiresAtTick||!/^[a-f0-9]{64}$/.test(e.sourcePinHash)||e.audience.kind!=='private'||causalCanonical(e.audience.subjectIds)!==causalCanonical([c.actorId])
        ||(e.outcome==='no_finding'?(e.fact!=='public_notice_unconfirmed'||e.evidenceEventIds.length!==0||e.parentEventId!==c.rootEventId)
          :e.outcome!=='found'||!['clinic_sign_completed','public_notice_checked'].includes(e.fact)||e.evidenceEventIds.length!==1||e.parentEventId!==e.evidenceEventIds[0]))return;
      identities.add(r.id);businesses.add(business(r.payload));events.add(r.eventId);previous=r.eventId;
    }return freeze(l);
  }catch{return;}
}
/** A single inquiry finishes within one host transaction; no second pending queue is introduced. */
export function planInvestigation(raw:InvestigationLedger,c:ValidatedCausalChoice,seed:CausalSeedConfig,clinic:PublicClinicConfig,ctx:InvestigationContext):InvestigationResult {
  try {
    const l=readInvestigationLedger(raw,ctx);if(!l)return reject('invalid_ledger');
    if(c.actorId!==ctx.actorId||c.worldInstanceId!==ctx.worldInstanceId)return reject();
    const payload:Payload={choice:structuredClone(c),seed:structuredClone(seed),clinic:structuredClone(clinic)},old=l.records.find(r=>r.id===key(c));
    if(old)return causalHash(payload)===old.event.payloadHash?{kind:'replay',record:old}:reject('request_conflict');
    if(l.records.some(r=>business(r.payload)===business(payload)))return reject('duplicate_intent');
    if(!nat(ctx.nowTick)||l.records.some(r=>r.event.tick>ctx.nowTick))return reject('clock_rollback');
    if(l.records.length>=INVESTIGATE_MAX_RECORDS||!nat(l.revision+1))return reject('capacity');
    if(l.records.some(r=>r.event.actorId===c.actorId&&ctx.nowTick-r.event.tick<INVESTIGATE_COOLDOWN_TICKS))return reject('cooldown');
    const e=result(payload,ctx);return e?{kind:'plan',plan:freeze({stage:'planned',executionAuthority:false,expectedRevision:l.revision,payload,event:e})}:reject();
  }catch{return reject();}
}
export function commitInvestigationPlan(raw:InvestigationLedger,p:InvestigationPlan,eventId:number,ctx:InvestigationContext):InvestigationCommit {
  try {
    const l=readInvestigationLedger(raw,ctx);if(!l)return {ok:false,reason:'invalid_ledger'};
    const old=l.records.find(r=>r.eventId===eventId);
    if(old&&ctx.actorId===old.event.actorId&&causalCanonical(old.event)===causalCanonical(p.event)&&joined(eventId,p.event,ctx))return {ok:true,ledger:l,record:old,knowledgeProjections:[],replay:true};
    if(p.stage!=='planned'||p.executionAuthority!==false||p.expectedRevision!==l.revision)return {ok:false,reason:'invalid_plan'};
    const fresh=planInvestigation(l,p.payload.choice,p.payload.seed,p.payload.clinic,ctx);
    if(fresh.kind!=='plan'||causalCanonical(fresh.plan)!==causalCanonical(p))return {ok:false,reason:'invalid_plan'};
    if(!joined(eventId,p.event,ctx)||l.records.some(r=>r.eventId>=eventId))return {ok:false,reason:'uncommitted_event'};
    const record:InvestigationRecord={id:p.event.investigationId,payload:p.payload,eventId,event:p.event};
    return freeze({ok:true,ledger:{...l,revision:l.revision+1,records:[...l.records,record]},record,replay:false,
      knowledgeProjections:[{kind:'authorized_investigation_fact',actorId:p.event.actorId,rootEventId:p.event.rootEventId,receiptEventId:eventId,fact:p.event.fact,
        evidenceEventIds:p.event.evidenceEventIds,expiresAtTick:p.event.expiresAtTick,audience:p.event.audience}]});
  }catch{return {ok:false,reason:'invalid_plan'};}
}
