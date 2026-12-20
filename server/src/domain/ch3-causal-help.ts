/** G7-HELP: pure promise plans over original G5 work. No DB, task execution, rewards or identity writes. */
import {createHash} from 'node:crypto';
import {validateCausalChoice,type ValidatedCausalChoice,type CausalAudience} from './ch3-causal-contract.ts';
import {projectCausalSources,type CausalSourceReader,type CausalSourceProjection} from './ch3-causal-sources.ts';
import type {CausalSeedConfig} from './data/ch3-causal.ts';
import type {PublicClinicConfig} from './data/ch3-danxia-visitor.ts';
import {parseBundle,clinicConfigRef,type Bundle,type WorkReceipt} from './ch3-clinic.ts';
import {clinicReceiptEvent,eventMatchesClinic} from './ch3-clinic-sources.ts';

export const HELP_VERSION='ch3-help-v1' as const;
export const HELP_MAX_RECORDS=32;
export type HelpStatus='accepted'|'fulfilled'|'cancelled'|'expired'|'failed';
export interface HelpActor {
  id:string;kind:'player'|'npc';worldInstanceId:string;locationId:string;sectId?:string;
  status:'available'|'sleeping'|'busy'|'escorting'|'departed'|'dead';duty:'public_clinic'|'other'|null;
  capabilities:readonly string[];relationship:'allowed'|'refused';
}
export interface HelpTask {config:PublicClinicConfig;bundle:Bundle;receiptEventIds:readonly number[];}
export interface HelpPool {worldInstanceId:string;id:'g7_help';revision:number;freeSlots:number;}
export interface HelpReservation {poolId:'g7_help';helperId:string;contractId:string;units:1;active:true;}
export interface HelpContext {
  enabled:boolean;worldInstanceId:string;actorId:string;nowTick:number;policyVersion:string;relevantStateHash:string;
  /** Explicit decision from the helper's original action, never a model inference. */
  helperDecision:'accept'|'decline'|'unknown';sources:CausalSourceReader;
  actor:(id:string)=>HelpActor|undefined;task:(rootEventId:number)=>HelpTask|undefined;
  /** Same-instance authoritative G5 source/receipt JOIN, not a search by matching display text. */
  clinicEvent:(eventId:number)=>Record<string,unknown>|undefined;
  event:(eventId:number)=>{eventId:number;body:HelpEvent}|undefined;
  pool:()=>HelpPool;reservation:(contractId:string)=>HelpReservation|undefined;
  configAvailable:(seedHash:string)=>boolean;
}
interface Pin {eventId:number;digest:string;generation:number;sourceVersion:string;expiresAtTick:number;}
interface HelpPayload {choice:ValidatedCausalChoice;seedHash:string;clinic:PublicClinicConfig;work:'check_sign';helperId:string;providerId:string;}
export interface HelpEvent {
  version:typeof HELP_VERSION;worldInstanceId:string;contractId:string;payloadHash:string;pinHash:string;
  kind:'help_accepted'|'help_fulfilled'|'help_cancelled'|'help_expired'|'help_failed';
  actorId:string;helperId:string;rootEventId:number;parentEventId:number;tick:number;audience:CausalAudience;
  reason:null|'helper_withdrew'|'authorization_unavailable'|'deadline'|'task_changed'|'helper_unavailable';
  /** Original G5 accept, inspect and report IDs, never inferred from text or promise status. */
  taskEventIds:readonly number[];poolRevision:number;
}
export interface HelpRecord {
  id:string;payload:HelpPayload;payloadHash:string;businessKey:string;pins:readonly Pin[];consentEventId:number;
  acceptedAtTick:number;lastTick:number;expiresAtTick:number;status:HelpStatus;poolRevision:number;
  acceptanceEventId:number;resultEventId:number|null;fulfillmentEventIds:readonly number[];
}
export interface HelpLedger {version:typeof HELP_VERSION;worldInstanceId:string;revision:number;records:readonly HelpRecord[];}
export interface HelpResourcePlan {kind:'commitment_slot';poolId:'g7_help';expectedRevision:number;contractId:string;helperId:string;delta:-1|1;}
export interface HelpPlan {
  stage:'planned';executionAuthority:false;expectedRevision:number;event:HelpEvent;
  acceptance?:{payload:HelpPayload;pins:readonly Pin[];consentEventId:number};
}
export type HelpResult={kind:'plan';plan:HelpPlan}|{kind:'replay';record:HelpRecord}|{kind:'waiting';record:HelpRecord}
  |{kind:'rejected';reason:'unavailable'|'declined'|'request_conflict'|'duplicate_intent'|'capacity'|'invalid_ledger'|'clock_rollback'};
export type HelpCommit={ok:true;ledger:HelpLedger;record:HelpRecord;resources:readonly HelpResourcePlan[];replay:boolean}
  |{ok:false;reason:'invalid_plan'|'uncommitted_event'|'invalid_ledger'};

const integer=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
const id=(s:unknown):s is string=>typeof s==='string'&&s.length>0&&s.length<=128&&s.trim()===s&&!/[\u0000-\u001f\u007f]/u.test(s);
function canonical(v:unknown):string {const sort=(x:unknown):unknown=>Array.isArray(x)?x.map(sort):x&&typeof x==='object'?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,w])=>[k,sort(w)])):x;return JSON.stringify(sort(v));}
const hash=(v:unknown)=>createHash('sha256').update(canonical(v)).digest('hex');
function frozen<T>(v:T):T {const copy=structuredClone(v);const visit=(x:unknown):void=>{if(x&&typeof x==='object'){Object.values(x).forEach(visit);Object.freeze(x);}};visit(copy);return copy;}
const reject=(reason:Extract<HelpResult,{kind:'rejected'}>['reason']='unavailable'):HelpResult=>({kind:'rejected',reason});
const contractId=(c:ValidatedCausalChoice)=>'help_'+hash([c.worldInstanceId,c.actorId,c.requestId]);
const businessKey=(p:HelpPayload)=>hash([p.choice.worldInstanceId,p.helperId,p.choice.rootEventId,p.clinic.id,p.work]);
const pinsOf=(s:readonly CausalSourceProjection[]):Pin[]=>s.map(x=>({eventId:x.record.eventId,digest:x.digest,generation:x.grantGeneration,sourceVersion:x.record.sourceVersion,expiresAtTick:x.record.expiresAtTick})).sort((a,b)=>a.eventId-b.eventId);
function resourcePool(ctx:HelpContext):HelpPool|undefined {
  const p=ctx.pool();return p?.worldInstanceId===ctx.worldInstanceId&&p.id==='g7_help'&&integer(p.revision)&&integer(p.revision+1)&&integer(p.freeSlots)?p:undefined;
}
function actorReady(a:HelpActor|undefined,where:string,ctx:HelpContext):boolean {
  return !!a&&a.worldInstanceId===ctx.worldInstanceId&&a.locationId===where&&a.status==='available'&&(a.duty===null||a.duty==='public_clinic');
}
function payload(c:ValidatedCausalChoice,seed:CausalSeedConfig,clinic:PublicClinicConfig):HelpPayload|undefined {
  const a=c.selected.action;
  if(Object.keys(c).length!==12||c.stage!=='validated'||c.executionAuthority!==false||a.type!=='ask_help'||c.selected.effectTemplateId!=='help_original_sign_work'
    ||a.obligationTemplateId!==seed.help.id||a.taskEventId!==c.rootEventId||c.actorId!==seed.help.providerId||c.policyVersion!==seed.policyVersion
    ||seed.help.work!=='check_sign'||seed.help.reward!=='none'||seed.help.consumer!=='G5 clinic_service report'||clinic.id!==seed.clinicId||clinic.hostSectId!==seed.hostSectId
    ||clinic.staff.medical.id!==seed.help.providerId||clinic.outer.id!==seed.help.locationId
    ||!seed.templates.some(t=>t.id==='help_original_sign_work'&&t.action==='ask_help'&&t.consumer==='G7-HELP'&&t.executable===false)
    ||c.selected.audience.kind!=='private'||c.selected.audience.subjectIds.length!==new Set([c.actorId,a.helperId]).size
    ||![c.actorId,a.helperId].every(w=>c.selected.audience.kind==='private'&&c.selected.audience.subjectIds.includes(w)))return;
  const clone=structuredClone(c),aud=clone.selected.audience;
  return {choice:{...clone,selected:{...clone.selected,sourceRefs:[...clone.selected.sourceRefs].sort((a,b)=>a.eventId-b.eventId),audience:aud.kind==='private'?{kind:'private',subjectIds:[...aud.subjectIds].sort()}:aud}},
    seedHash:hash(seed),clinic:structuredClone(clinic),work:'check_sign',helperId:a.helperId,providerId:seed.help.providerId};
}
function evidence(p:HelpPayload,ctx:HelpContext):{bundle:Bundle;receipts:readonly {receipt:WorkReceipt;eventId:number}[]}|undefined {
  const t=ctx.task(p.choice.rootEventId);if(!t||clinicConfigRef(t.config)!==clinicConfigRef(p.clinic))return;
  const b=parseBundle(p.clinic,t.bundle);if(!b||b.worldId!==ctx.worldInstanceId||b.sourceEventId!==p.choice.rootEventId||t.receiptEventIds.length!==b.receipts.length)return;
  const seen=new Set<number>(),receipts:{receipt:WorkReceipt;eventId:number}[]=[];
  for(let i=0;i<b.receipts.length;i++){
    const r=b.receipts[i]!,eventId=t.receiptEventIds[i]!,row=ctx.clinicEvent(eventId);
    if(!integer(eventId)||eventId<=b.sourceEventId||seen.has(eventId)||!row||row.id!==eventId||r.tick>ctx.nowTick
      ||!eventMatchesClinic(row,clinicReceiptEvent(p.clinic,r.actorId,r.sourceEventId,r.work,r.state),r.tick))return;
    seen.add(eventId);if(r.actorId===p.helperId&&r.work===p.work)receipts.push({receipt:r,eventId});
  }
  if(b.orders[p.work].ownerId!==p.helperId)return;
  return {bundle:b,receipts};
}
function proof(p:HelpPayload,ctx:HelpContext){
  const c=p.choice;
  const x=projectCausalSources(c.selected.sourceRefs,{worldInstanceId:ctx.worldInstanceId,actorId:c.actorId,nowTick:ctx.nowTick,policyVersion:ctx.policyVersion,
    purposeId:'public_help',locationId:p.clinic.service.id,sectId:ctx.actor(c.actorId)?.sectId,operation:'relay',recipientId:p.helperId,audience:c.selected.audience},ctx.sources);
  return x.state==='known'?x:undefined;
}
function event(p:HelpPayload,pins:readonly Pin[],tick:number,parent:number,kind:HelpEvent['kind'],ids:readonly number[],revision:number,reason:HelpEvent['reason']=null,actorId=p.choice.actorId):HelpEvent {
  return {version:HELP_VERSION,worldInstanceId:p.choice.worldInstanceId,contractId:contractId(p.choice),payloadHash:hash(p),pinHash:hash(pins),kind,actorId,helperId:p.helperId,
    rootEventId:p.choice.rootEventId,parentEventId:parent,tick,audience:p.choice.selected.audience,reason,taskEventIds:ids,poolRevision:revision};
}
function initial(p:HelpPayload,pins:readonly Pin[],consent:number,tick:number,revision:number,eventId:number):HelpRecord {
  return {id:contractId(p.choice),payload:p,payloadHash:hash(p),businessKey:businessKey(p),pins,consentEventId:consent,acceptedAtTick:tick,lastTick:tick,
    expiresAtTick:Math.min(p.choice.expiresAtTick,...pins.map(x=>x.expiresAtTick)),status:'accepted',poolRevision:revision,acceptanceEventId:eventId,resultEventId:null,fulfillmentEventIds:[]};
}
function resolved(r:HelpRecord,e:HelpEvent,id:number):HelpRecord {return {...r,lastTick:e.tick,resultEventId:id,fulfillmentEventIds:e.kind==='help_fulfilled'?e.taskEventIds:[],
  status:e.kind==='help_fulfilled'?'fulfilled':e.kind==='help_cancelled'?'cancelled':e.kind==='help_expired'?'expired':'failed'};}
function joined(ctx:HelpContext,id:number,e:HelpEvent):boolean {
  const row=ctx.event(id);return integer(id)&&id>Math.max(e.parentEventId,...e.taskEventIds)&&row?.eventId===id&&canonical(row.body)===canonical(e);
}
function plan(l:HelpLedger,e:HelpEvent,a?:HelpPlan['acceptance']):HelpResult {return {kind:'plan',plan:frozen({stage:'planned',executionAuthority:false,expectedRevision:l.revision,event:e,...(a?{acceptance:a}:{})})};}
function receiptRow(p:HelpPayload,ctx:HelpContext,eventId:number,state:'accepted'|'inspected'|'completed',minTick:number,maxTick:number):boolean {
  const row=ctx.clinicEvent(eventId);return !!row&&row.id===eventId&&integer(row.tick)&&row.tick>=minTick&&row.tick<=maxTick
    &&eventMatchesClinic(row,clinicReceiptEvent(p.clinic,p.helperId,p.choice.rootEventId,p.work,state),row.tick);
}
/** Only authoritative G7/G5 receipt joins can reconstruct terminal state. Hashes alone grant no permission. */
export function readHelpLedger(raw:unknown,ctx:HelpContext):HelpLedger|undefined {
  try{
    const l=raw as HelpLedger;if(!l||Object.keys(l).length!==4||l.version!==HELP_VERSION||l.worldInstanceId!==ctx.worldInstanceId||!integer(l.revision)||!Array.isArray(l.records)||l.records.length>HELP_MAX_RECORDS)return;
    const identities=new Set<string>(),business=new Set<string>(),events=new Set<number>(),fulfillments=new Set<number>();let revision=0;
    for(const r of l.records as readonly HelpRecord[]){
      const p=r.payload,c=p.choice;if(c.worldInstanceId!==l.worldInstanceId||r.id!==contractId(c)||r.payloadHash!==hash(p)||r.businessKey!==businessKey(p)||identities.has(r.id)||business.has(r.businessKey)
        ||!integer(r.poolRevision)||!integer(r.acceptedAtTick)||r.acceptedAtTick<c.createdAtTick||r.acceptedAtTick>=c.expiresAtTick
        ||r.pins.length!==c.selected.sourceRefs.length||r.pins.some((s,i)=>s.eventId!==c.selected.sourceRefs[i]!.eventId||!integer(s.generation)||!integer(s.expiresAtTick)||!id(s.sourceVersion)||!/^[a-f0-9]{64}$/.test(s.digest))
        ||events.has(r.acceptanceEventId)||!receiptRow(p,ctx,r.consentEventId,'accepted',c.createdAtTick,r.acceptedAtTick))return;
      const accept=event(p,r.pins,r.acceptedAtTick,c.selected.parentEventId,'help_accepted',[r.consentEventId],r.poolRevision);
      if(!joined(ctx,r.acceptanceEventId,accept))return;events.add(r.acceptanceEventId);identities.add(r.id);business.add(r.businessKey);revision++;
      let rebuilt=initial(p,r.pins,r.consentEventId,r.acceptedAtTick,r.poolRevision,r.acceptanceEventId);
      if(r.resultEventId!==null){
        const e=ctx.event(r.resultEventId)?.body;if(!e||events.has(r.resultEventId)||!integer(e.tick)||e.tick<r.acceptedAtTick||!integer(e.poolRevision)||e.poolRevision<=r.poolRevision)return;
        if(e.kind==='help_fulfilled'){
          if(e.reason!==null||e.tick>=rebuilt.expiresAtTick||e.taskEventIds.length!==3||e.taskEventIds[0]!==r.consentEventId
            ||e.taskEventIds[1]!<=r.acceptanceEventId||e.taskEventIds[2]!<=e.taskEventIds[1]!||fulfillments.has(e.taskEventIds[2]!)
            ||!receiptRow(p,ctx,e.taskEventIds[1]!,'inspected',r.acceptedAtTick,e.tick)||!receiptRow(p,ctx,e.taskEventIds[2]!,'completed',r.acceptedAtTick,e.tick))return;
          fulfillments.add(e.taskEventIds[2]!);
        }else{
          if(e.taskEventIds.length!==0)return;
          if(e.kind==='help_expired'){if(e.reason!=='deadline'||e.tick<rebuilt.expiresAtTick)return;}
          else if(e.kind==='help_cancelled'){if(!['helper_withdrew','authorization_unavailable'].includes(e.reason??''))return;}
          else if(e.kind!=='help_failed'||!['task_changed','helper_unavailable'].includes(e.reason??''))return;
        }
        const expected=event(p,r.pins,e.tick,e.kind==='help_fulfilled'?e.taskEventIds[2]!:r.acceptanceEventId,e.kind,e.taskEventIds,e.poolRevision,e.reason,e.actorId);
        if((e.actorId!==c.actorId&&!(e.kind==='help_cancelled'&&e.reason==='helper_withdrew'&&e.actorId===p.helperId))||!joined(ctx,r.resultEventId,expected))return;
        rebuilt=resolved(rebuilt,e,r.resultEventId);events.add(r.resultEventId);revision++;
      }
      if(canonical(rebuilt)!==canonical(r))return;
    }
    return revision===l.revision?frozen(l):undefined;
  }catch{return;}
}
export function emptyHelpLedger(worldInstanceId:string):HelpLedger {if(!id(worldInstanceId))throw Error('invalid_help_world');return frozen({version:HELP_VERSION,worldInstanceId,revision:0,records:[]});}
export function planHelpAcceptance(raw:HelpLedger,c:ValidatedCausalChoice,seed:CausalSeedConfig,clinic:PublicClinicConfig,ctx:HelpContext):HelpResult {
  try{
    const l=readHelpLedger(raw,ctx);if(!l)return reject('invalid_ledger');if(!c||!id(c.actorId)||!id(c.requestId)||c.worldInstanceId!==ctx.worldInstanceId||c.actorId!==ctx.actorId)return reject();
    const old=l.records.find(r=>r.id===contractId(c)),p=payload(c,seed,clinic);if(old)return p&&hash(p)===old.payloadHash?{kind:'replay',record:old}:reject('request_conflict');if(!p)return reject();
    if(ctx.helperDecision==='decline')return reject('declined');if(ctx.helperDecision!=='accept')return reject();
    if(l.records.some(r=>r.businessKey===businessKey(p)))return reject('duplicate_intent');
    const pool=resourcePool(ctx);if(!pool||pool.freeSlots<1||l.records.length>=HELP_MAX_RECORDS||l.records.some(r=>r.payload.helperId===p.helperId&&r.status==='accepted'))return reject('capacity');
    if(!ctx.enabled||!integer(ctx.nowTick)||ctx.policyVersion!==c.policyVersion||ctx.relevantStateHash!==c.relevantStateHash||!ctx.configAvailable(p.seedHash))return reject();
    const valid=validateCausalChoice({candidateId:c.selected.candidateId},{...c,candidates:[c.selected]},ctx,ctx.nowTick);if(!valid.ok)return reject();
    const requester=ctx.actor(c.actorId),helper=ctx.actor(p.helperId);
    if(requester?.id!==c.actorId||requester?.kind!=='npc'||helper?.id!==p.helperId||helper?.kind!=='player'||!actorReady(requester,clinic.service.id,ctx)||!actorReady(helper,clinic.service.id,ctx)
      ||helper.relationship!=='allowed'||!helper.capabilities.includes('check_sign'))return reject();
    const e=evidence(p,ctx),s=proof(p,ctx);if(!e||!s||e.bundle.orders.check_sign.state!=='accepted'||e.receipts.length!==1||e.receipts[0]!.receipt.op!=='accept')return reject();
    if(s.sources.some(x=>x.record.rootEventId!==c.rootEventId||x.record.tick!==e.bundle.createdAt||x.record.expiresAtTick!==e.bundle.expiresAt||x.record.sourceVersion!==clinicConfigRef(clinic)
      ||x.record.ownerId!==seed.root.ownerId||x.record.fact.key!==seed.root.factKey||x.record.fact.subjectId!==clinic.id||x.record.fact.hostSectId!==clinic.hostSectId||x.record.fact.locationId!==seed.root.locationId))return reject();
    const pins=pinsOf(s.sources),consent=e.receipts[0]!;if(consent.receipt.tick<c.createdAtTick||Math.min(c.expiresAtTick,e.bundle.expiresAt,...pins.map(x=>x.expiresAtTick))<=ctx.nowTick)return reject();
    return plan(l,event(p,pins,ctx.nowTick,c.selected.parentEventId,'help_accepted',[consent.eventId],pool.revision),{payload:p,pins,consentEventId:consent.eventId});
  }catch{return reject();}
}
function terminal(l:HelpLedger,r:HelpRecord,ctx:HelpContext,kind:HelpEvent['kind'],reason:HelpEvent['reason'],ids:readonly number[]=[]):HelpResult {
  const pool=resourcePool(ctx),reservation=ctx.reservation(r.id);
  if(!pool||!integer(pool.freeSlots+1)||!reservation||reservation.poolId!=='g7_help'||reservation.contractId!==r.id||reservation.helperId!==r.payload.helperId||reservation.units!==1||reservation.active!==true||pool.revision<=r.poolRevision)return reject();
  return plan(l,event(r.payload,r.pins,ctx.nowTick,kind==='help_fulfilled'?ids[2]!:r.acceptanceEventId,kind,ids,pool.revision,reason));
}
export function planHelpResolution(raw:HelpLedger,recordId:string,ctx:HelpContext):HelpResult {
  try{
    const l=readHelpLedger(raw,ctx);if(!l)return reject('invalid_ledger');const r=l.records.find(r=>r.id===recordId);if(!r||ctx.actorId!==r.payload.choice.actorId)return reject();
    if(!integer(ctx.nowTick)||ctx.nowTick<r.lastTick)return reject('clock_rollback');if(r.status!=='accepted')return {kind:'replay',record:r};if(!ctx.enabled)return {kind:'waiting',record:r};
    if(ctx.nowTick>=r.expiresAtTick)return terminal(l,r,ctx,'help_expired','deadline');
    const s=proof(r.payload,ctx);if(ctx.policyVersion!==r.payload.choice.policyVersion||!ctx.configAvailable(r.payload.seedHash)||!s||canonical(pinsOf(s.sources))!==canonical(r.pins))return terminal(l,r,ctx,'help_cancelled','authorization_unavailable');
    const e=evidence(r.payload,ctx);if(!e||e.receipts[0]?.eventId!==r.consentEventId)return terminal(l,r,ctx,'help_failed','task_changed');
    if(e.bundle.orders.check_sign.state==='withdrawn')return terminal(l,r,ctx,'help_cancelled','helper_withdrew');
    if(e.bundle.orders.check_sign.state==='completed'){
      const receipts=e.receipts;if(receipts.length!==3||receipts[1]!.receipt.op!=='inspect'||receipts[2]!.receipt.op!=='report'||receipts[1]!.eventId<=r.acceptanceEventId||receipts[2]!.eventId<=receipts[1]!.eventId)return terminal(l,r,ctx,'help_failed','task_changed');
      return terminal(l,r,ctx,'help_fulfilled',null,receipts.map(x=>x.eventId));
    }
    const helper=ctx.actor(r.payload.helperId);if(!helper||helper.worldInstanceId!==ctx.worldInstanceId||['departed','dead'].includes(helper.status))return terminal(l,r,ctx,'help_failed','helper_unavailable');
    return {kind:'waiting',record:r};
  }catch{return reject();}
}
/** Cancels only this helper's G7 promise. Does not cancel anyone else's promise or the original G5 job. */
export function planHelpWithdrawal(raw:HelpLedger,recordId:string,ctx:HelpContext):HelpResult {
  try{const l=readHelpLedger(raw,ctx);if(!l)return reject('invalid_ledger');const r=l.records.find(r=>r.id===recordId);
    if(!r||ctx.actorId!==r.payload.helperId||!ctx.enabled||!integer(ctx.nowTick))return reject();if(ctx.nowTick<r.lastTick)return reject('clock_rollback');
    if(r.status!=='accepted')return {kind:'replay',record:r};
    if(ctx.nowTick>=r.expiresAtTick)return reject();const result=terminal(l,r,ctx,'help_cancelled','helper_withdrew');
    return result.kind==='plan'?{kind:'plan',plan:frozen({...result.plan,event:{...result.plan.event,actorId:ctx.actorId}})}:result;
  }catch{return reject();}
}
export function commitHelpPlan(raw:HelpLedger,p:HelpPlan,eventId:number,ctx:HelpContext,seed:CausalSeedConfig,clinic:PublicClinicConfig):HelpCommit {
  try{
    const l=readHelpLedger(raw,ctx);if(!l)return {ok:false,reason:'invalid_ledger'};
    const prior=l.records.find(r=>r.acceptanceEventId===eventId||r.resultEventId===eventId);
    if(prior&&prior.id===p.event.contractId&&joined(ctx,eventId,p.event)){
      if(ctx.actorId!==prior.payload.choice.actorId&&ctx.actorId!==prior.payload.helperId)return {ok:false,reason:'invalid_plan'};
      return {ok:true,ledger:l,record:prior,resources:[],replay:true};
    }
    if(p.stage!=='planned'||p.executionAuthority!==false||p.expectedRevision!==l.revision)return {ok:false,reason:'invalid_plan'};
    const fresh=p.acceptance?planHelpAcceptance(l,p.acceptance.payload.choice,seed,clinic,ctx):p.event.actorId===ctx.actorId&&ctx.actorId!==l.records.find(r=>r.id===p.event.contractId)?.payload.choice.actorId
      ?planHelpWithdrawal(l,p.event.contractId,ctx):planHelpResolution(l,p.event.contractId,ctx);
    if(fresh.kind!=='plan'||canonical(fresh.plan)!==canonical(p))return {ok:false,reason:'invalid_plan'};
    if(!joined(ctx,eventId,p.event))return {ok:false,reason:'uncommitted_event'};
    const record=p.acceptance?initial(p.acceptance.payload,p.acceptance.pins,p.acceptance.consentEventId,p.event.tick,p.event.poolRevision,eventId)
      :resolved(l.records.find(r=>r.id===p.event.contractId)!,p.event,eventId);
    const records=p.acceptance?[...l.records,record]:l.records.map(r=>r.id===record.id?record:r);
    return frozen({ok:true,ledger:{...l,revision:l.revision+1,records},record,replay:false,resources:[{kind:'commitment_slot',poolId:'g7_help',expectedRevision:p.event.poolRevision,contractId:record.id,helperId:record.payload.helperId,delta:p.acceptance?-1:1}]});
  }catch{return {ok:false,reason:'invalid_plan'};}
}
