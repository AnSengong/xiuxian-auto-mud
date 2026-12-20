/** G7-RELAY: pure plans and canonical-event binding. No DB, NPC movement, model or Knowledge writes. */
import {createHash} from 'node:crypto';
import {validateCausalChoice,type ValidatedCausalChoice,type CausalAudience,type CausalSourceRef} from './ch3-causal-contract.ts';
import {projectCausalSources,type CausalSourceReader,type CausalSourceProjection} from './ch3-causal-sources.ts';
import type {CausalSeedConfig,CausalStation} from './data/ch3-causal.ts';

export const RELAY_VERSION='ch3-relay-v1' as const;
/** Initial rule bounds, not measured production capacity. A posted-message leg takes one world tick. */
export const RELAY_DELAY_TICKS=1;
export const RELAY_MAX_RECORDS=32;
export const RELAY_MAX_LEGS=3;
export type RelayStatus='accepted'|'running'|'delivered'|'expired'|'cancelled'|'failed';
type TerminalReason='expired'|'authorization_unavailable'|'target_unavailable'|'route_unavailable';
export interface RelayActor {
  worldInstanceId:string;id:string;locationId:string;sectId?:string;
  status:'available'|'sleeping'|'busy'|'escorting'|'departed'|'dead';duty:'public_notice'|'other'|null;
}
export interface RelayEvent {
  version:typeof RELAY_VERSION;worldInstanceId:string;relayId:string;payloadHash:string;
  kind:'relay_accepted'|'relay_handoff'|'relay_expired'|'relay_cancelled'|'relay_failed';
  rootEventId:number;parentEventId:number;stepNo:number;tick:number;
  actorId:string;recipientId:string;locationId:string;audience:CausalAudience;reason:TerminalReason|null;sourcePinHash:string;
}
export interface RelayContext {
  enabled:boolean;worldInstanceId:string;actorId:string;nowTick:number;policyVersion:string;relevantStateHash:string;
  sources:CausalSourceReader;
  actor:(id:string)=>RelayActor|undefined;
  /** Actual currently usable public service corridor, not a permission to move an NPC. */
  corridorOpen:(from:string,to:string)=>boolean;
  /** Server resolves this sender's current grant IDs for the SAME immutable original event IDs. */
  refsFor:(actorId:string,original:readonly CausalSourceRef[])=>readonly CausalSourceRef[];
  /** Frozen template version must remain registered; never silently upgrade an in-flight payload. */
  configAvailable:(configHash:string)=>boolean;
  /** I joins a committed canonical event (or its authoritative retained receipt), never an HTTP body. */
  event:(eventId:number)=>{eventId:number;body:RelayEvent}|undefined;
}
interface RelayPayload {
  choice:ValidatedCausalChoice;seedId:string;configHash:string;delayTicks:number;
  stations:readonly CausalStation[];paths:readonly (readonly string[])[];
}
interface SourcePin {eventId:number;digest:string;generation:number;sourceVersion:string;expiresAtTick:number;}
export interface RelayRecord {
  id:string;payload:RelayPayload;payloadHash:string;businessKey:string;pins:readonly SourcePin[];
  status:RelayStatus;acceptedAtTick:number;lastTick:number;expiresAtTick:number;nextDueTick:number;
  legIndex:number;acceptanceEventId:number;stepEventIds:readonly number[];
}
export interface RelayLedger {version:typeof RELAY_VERSION;worldInstanceId:string;revision:number;records:readonly RelayRecord[];}
export interface RelayPlan {
  stage:'planned';executionAuthority:false;expectedRevision:number;event:RelayEvent;
  /** Present only for acceptance. This is a tentative record, never an executed receipt. */
  acceptance?:{payload:RelayPayload;pins:readonly SourcePin[]};
}
export interface RelayKnowledgePlan {
  kind:'authorized_relay_fact';recipientId:string;locationId:string;rootEventId:number;receiptEventId:number;
  originalEventIds:readonly number[];expiresAtTick:number;audience:CausalAudience;
  /** Rule-owned closed facts only; no AI text or the private source/grant chain. */
  facts:readonly CausalSourceProjection['record']['fact'][];
}
export type RelayResult={kind:'plan';plan:RelayPlan}|{kind:'replay';record:RelayRecord}
  |{kind:'waiting';record:RelayRecord}|{kind:'rejected';reason:'unavailable'|'invalid_ledger'|'request_conflict'|'duplicate_intent'|'capacity'|'clock_rollback'};
export type RelayCommit={ok:true;ledger:RelayLedger;record:RelayRecord;knowledgeProjections:readonly RelayKnowledgePlan[];replay:boolean}
  |{ok:false;reason:'invalid_plan'|'uncommitted_event'|'invalid_ledger'};

const integer=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
const identifier=(s:unknown):s is string=>typeof s==='string'&&s.length>0&&s.length<=128&&s.trim()===s&&!/[\u0000-\u001f\u007f]/u.test(s);
function canonical(x:unknown):string {
  const sort=(v:unknown):unknown=>Array.isArray(v)?v.map(sort):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,w])=>[k,sort(w)])):v;
  return JSON.stringify(sort(x));
}
const digest=(x:unknown)=>createHash('sha256').update(canonical(x)).digest('hex');
function freeze<T>(v:T):T {const clone=structuredClone(v);const walk=(x:unknown):void=>{if(x&&typeof x==='object'){Object.values(x).forEach(walk);Object.freeze(x);}};walk(clone);return clone;}
const refused=(reason:Extract<RelayResult,{kind:'rejected'}>['reason']='unavailable'):RelayResult=>({kind:'rejected',reason});
const active=(r:RelayRecord)=>r.status==='accepted'||r.status==='running';
function selfAudience(actorId:string):CausalAudience {return {kind:'private',subjectIds:[actorId]};}
function normalChoice(c:ValidatedCausalChoice):ValidatedCausalChoice {
  const clone=structuredClone(c),s=clone.selected;
  return {...clone,selected:{...s,sourceRefs:[...s.sourceRefs].sort((a,b)=>a.eventId-b.eventId),
    audience:s.audience.kind==='private'?{kind:'private',subjectIds:[...s.audience.subjectIds].sort()}:s.audience}};
}
function recordId(c:ValidatedCausalChoice):string {return 'relay_'+digest([c.worldInstanceId,c.actorId,c.requestId]);}
function businessKey(p:RelayPayload):string {
  const c=p.choice,a=c.selected.action;if(a.type!=='relay_message')throw Error('invalid_relay_action');
  return digest([c.worldInstanceId,c.actorId,c.rootEventId,c.selected.sourceRefs.map(s=>s.eventId),a.recipientId,a.destinationId,a.purposeId,p.seedId,c.selected.effectTemplateId]);
}
function pinsOf(s:readonly CausalSourceProjection[]):SourcePin[] {return s.map(x=>({eventId:x.record.eventId,digest:x.digest,generation:x.grantGeneration,sourceVersion:x.record.sourceVersion,expiresAtTick:x.record.expiresAtTick})).sort((a,b)=>a.eventId-b.eventId);}
function baseEvent(p:RelayPayload,tick:number,parentEventId:number,stepNo:number,sourcePinHash:string):RelayEvent {
  const c=p.choice,first=p.stations[0]!;
  return {version:RELAY_VERSION,worldInstanceId:c.worldInstanceId,relayId:recordId(c),payloadHash:digest(p),kind:'relay_accepted',rootEventId:c.rootEventId,
    parentEventId,stepNo,tick,actorId:c.actorId,recipientId:c.actorId,locationId:first.locationId,audience:selfAudience(c.actorId),reason:null,sourcePinHash};
}
function newRecord(p:RelayPayload,pins:readonly SourcePin[],tick:number,eventId:number):RelayRecord {
  return {id:recordId(p.choice),payload:p,payloadHash:digest(p),businessKey:businessKey(p),pins,status:'accepted',acceptedAtTick:tick,lastTick:tick,
    expiresAtTick:Math.min(p.choice.expiresAtTick,...pins.map(s=>s.expiresAtTick)),nextDueTick:tick+p.delayTicks,legIndex:0,acceptanceEventId:eventId,stepEventIds:[]};
}
function expectedStep(r:RelayRecord,kind:RelayEvent['kind'],tick:number,reason:TerminalReason|null):RelayEvent {
  const e=baseEvent(r.payload,tick,r.stepEventIds.at(-1)??r.acceptanceEventId,r.legIndex+1,digest(r.pins));
  if(kind==='relay_handoff'){
    const from=r.payload.stations[r.legIndex]!,to=r.payload.stations[r.legIndex+1]!;
    return {...e,kind,actorId:from.actorId,recipientId:to.actorId,locationId:to.locationId,audience:r.payload.choice.selected.audience};
  }
  return {...e,kind,reason};
}
function applyStep(r:RelayRecord,e:RelayEvent,eventId:number):RelayRecord {
  const next={...r,lastTick:e.tick,stepEventIds:[...r.stepEventIds,eventId]};
  if(e.kind==='relay_handoff')return {...next,legIndex:r.legIndex+1,status:r.legIndex+1===r.payload.paths.length?'delivered':'running',nextDueTick:e.tick+r.payload.delayTicks};
  return {...next,status:e.kind==='relay_expired'?'expired':e.kind==='relay_cancelled'?'cancelled':'failed'};
}
function joined(ctx:RelayContext,eventId:number,expected:RelayEvent):boolean {
  const row=ctx.event(eventId);return integer(eventId)&&eventId>expected.parentEventId&&row?.eventId===eventId&&canonical(row.body)===canonical(expected);
}
/** Validate a cold ledger from canonical receipts; a checksum alone cannot manufacture delivery. */
export function readRelayLedger(raw:unknown,ctx:RelayContext):RelayLedger|undefined {
  try{
    const l=raw as RelayLedger;if(!l||Object.keys(l).length!==4||l.version!==RELAY_VERSION||l.worldInstanceId!==ctx.worldInstanceId||!integer(l.revision)
      ||!Array.isArray(l.records)||l.records.length>RELAY_MAX_RECORDS)return;
    let revision=0;const ids=new Set<string>(),business=new Set<string>(),usedEvents=new Set<number>();
    for(const r of l.records as readonly RelayRecord[]){
      const p=r.payload,c=p.choice;if(p.delayTicks!==RELAY_DELAY_TICKS||p.paths.length<1||p.paths.length>RELAY_MAX_LEGS||p.stations.length!==p.paths.length+1
        ||c.worldInstanceId!==l.worldInstanceId||r.id!==recordId(c)||r.payloadHash!==digest(p)||r.businessKey!==businessKey(p)
        ||ids.has(r.id)||business.has(r.businessKey)||!integer(r.acceptedAtTick)||r.acceptedAtTick<c.createdAtTick||r.acceptedAtTick>=c.expiresAtTick
        ||!Array.isArray(r.pins)||r.pins.length!==c.selected.sourceRefs.length||r.pins.some((s:SourcePin,i:number)=>s.eventId!==c.selected.sourceRefs[i]!.eventId||!integer(s.generation)||!identifier(s.sourceVersion)||!integer(s.expiresAtTick)||!/^[a-f0-9]{64}$/.test(s.digest)))return;
      ids.add(r.id);business.add(r.businessKey);
      if(usedEvents.has(r.acceptanceEventId)||!joined(ctx,r.acceptanceEventId,baseEvent(p,r.acceptedAtTick,c.selected.parentEventId,0,digest(r.pins))))return;
      usedEvents.add(r.acceptanceEventId);let rebuilt=newRecord(p,r.pins,r.acceptedAtTick,r.acceptanceEventId);revision++;
      if(r.stepEventIds.length>p.paths.length+1)return;
      for(const id of r.stepEventIds){
        const row=ctx.event(id),e=row?.body;if(!active(rebuilt)||!e||usedEvents.has(id)||!integer(e.tick)||e.tick<rebuilt.lastTick||e.kind==='relay_accepted')return;
        if(e.kind==='relay_handoff'?(e.reason!==null||e.tick<rebuilt.nextDueTick||e.tick>=rebuilt.expiresAtTick)
          :e.kind==='relay_expired'?(e.reason!=='expired'||e.tick<rebuilt.expiresAtTick)
          :e.kind==='relay_cancelled'?e.reason!=='authorization_unavailable'
          :e.kind!=='relay_failed'||!['target_unavailable','route_unavailable'].includes(e.reason??''))return;
        if(!joined(ctx,id,expectedStep(rebuilt,e.kind,e.tick,e.reason)))return;
        rebuilt=applyStep(rebuilt,e,id);usedEvents.add(id);revision++;
      }
      if(canonical(rebuilt)!==canonical(r))return;
    }
    if(revision!==l.revision)return;return freeze(l);
  }catch{return;}
}
export function emptyRelayLedger(worldInstanceId:string):RelayLedger {
  if(!identifier(worldInstanceId))throw Error('invalid_relay_world');return freeze({version:RELAY_VERSION,worldInstanceId,revision:0,records:[]});
}
function available(a:RelayActor|undefined,s:CausalStation,ctx:RelayContext):boolean {
  return !!a&&a.id===s.actorId&&a.worldInstanceId===ctx.worldInstanceId&&a.locationId===s.locationId&&a.status==='available'&&(a.duty===null||a.duty===s.duty);
}
function pathsOpen(paths:readonly (readonly string[])[],ctx:RelayContext):boolean {
  return paths.every(p=>p.length>=2&&p.length<=32&&new Set(p).size===p.length&&p.every((x,i)=>identifier(x)&&(i===0||ctx.corridorOpen(p[i-1]!,x)&&ctx.corridorOpen(x,p[i-1]!))));
}
function sources(p:RelayPayload,ctx:RelayContext,leg:number){
  const c=p.choice,a=c.selected.action,station=p.stations[leg]!;if(a.type!=='relay_message')return;
  const refs=leg===0?c.selected.sourceRefs:ctx.refsFor(station.actorId,c.selected.sourceRefs);
  if(canonical(refs.map(s=>({eventId:s.eventId,worldInstanceId:s.worldInstanceId,projectionVersion:s.projectionVersion})).sort((a,b)=>a.eventId-b.eventId))
    !==canonical(c.selected.sourceRefs.map(s=>({eventId:s.eventId,worldInstanceId:s.worldInstanceId,projectionVersion:s.projectionVersion})).sort((a,b)=>a.eventId-b.eventId)))return;
  const projection=projectCausalSources(refs,{worldInstanceId:ctx.worldInstanceId,actorId:station.actorId,nowTick:ctx.nowTick,policyVersion:ctx.policyVersion,purposeId:a.purposeId,
    locationId:station.locationId,sectId:ctx.actor(station.actorId)?.sectId,operation:leg===0?'relay':'relay_again',recipientId:p.stations[leg+1]!.actorId,audience:c.selected.audience},ctx.sources);
  return projection.state==='known'?projection:undefined;
}
function acceptancePayload(c:ValidatedCausalChoice,seed:CausalSeedConfig):RelayPayload|undefined {
  const a=c.selected.action;if(Object.keys(c).length!==12||c.stage!=='validated'||c.executionAuthority!==false||a.type!=='relay_message'
    ||c.selected.effectTemplateId!=='relay_public_notice'||a.purposeId!=='public_notice'||c.policyVersion!==seed.policyVersion||seed.version!==1
    ||seed.root.consumer!=='G5 clinic_open'||!seed.templates.some(t=>t.id==='relay_public_notice'&&t.action==='relay_message'&&t.consumer==='G7-RELAY'&&t.executable===false))return;
  const end=seed.stations.findIndex(s=>s.actorId===a.recipientId&&s.locationId===a.destinationId);
  if(end<1||end>RELAY_MAX_LEGS||seed.stations[0]?.actorId!==c.actorId||seed.legs.length<end)return;
  const stations=structuredClone(seed.stations.slice(0,end+1)),paths=seed.legs.slice(0,end).map(l=>[...l.locationIds]);
  if(new Set(stations.map(s=>s.actorId)).size!==stations.length||paths.some((p,i)=>p[0]!==stations[i]!.locationId||p.at(-1)!==stations[i+1]!.locationId))return;
  const aud=c.selected.audience;if(aud.kind==='private'&&stations.slice(1).some(s=>!aud.subjectIds.includes(s.actorId)))return;
  return {choice:normalChoice(c),seedId:seed.id,configHash:digest(seed),delayTicks:RELAY_DELAY_TICKS,stations,paths};
}
function plan(event:RelayEvent,l:RelayLedger,acceptance?:RelayPlan['acceptance']):RelayResult {
  return {kind:'plan',plan:freeze({stage:'planned',executionAuthority:false,expectedRevision:l.revision,event,...(acceptance?{acceptance}:{})})};
}
export function planRelayAcceptance(raw:RelayLedger,c:ValidatedCausalChoice,seed:CausalSeedConfig,ctx:RelayContext):RelayResult {
  try{
    const l=readRelayLedger(raw,ctx);if(!l)return refused('invalid_ledger');
    if(!c||!identifier(c.actorId)||!identifier(c.requestId)||c.worldInstanceId!==ctx.worldInstanceId||c.actorId!==ctx.actorId)return refused();
    const existing=l.records.find(r=>r.id===recordId(c));
    const p=acceptancePayload(c,seed);
    if(existing)return p&&existing.payloadHash===digest(p)?{kind:'replay',record:existing}:refused('request_conflict');
    if(!p)return refused();
    if(l.records.some(r=>r.businessKey===businessKey(p)))return refused('duplicate_intent');
    if(l.records.length>=RELAY_MAX_RECORDS||l.records.some(r=>r.payload.choice.actorId===c.actorId&&active(r)))return refused('capacity');
    if(!ctx.enabled||!integer(ctx.nowTick)||ctx.policyVersion!==c.policyVersion||ctx.relevantStateHash!==c.relevantStateHash||!ctx.configAvailable(p.configHash))return refused();
    const check=validateCausalChoice({candidateId:c.selected.candidateId},{...c,candidates:[c.selected]},ctx,ctx.nowTick);if(!check.ok)return refused();
    if(!pathsOpen(p.paths,ctx)||!p.stations.every(s=>available(ctx.actor(s.actorId),s,ctx)))return refused();
    const projection=sources(p,ctx,0);if(!projection||projection.sources.some(s=>s.record.rootEventId!==c.rootEventId||s.record.fact.key!==seed.root.factKey
      ||s.record.ownerId!==seed.root.ownerId||s.record.fact.locationId!==seed.root.locationId||s.record.fact.subjectId!==seed.clinicId||s.record.fact.hostSectId!==seed.hostSectId))return refused();
    const pins=pinsOf(projection.sources),expires=Math.min(c.expiresAtTick,...pins.map(p=>p.expiresAtTick));
    if(!Number.isSafeInteger(ctx.nowTick+p.paths.length*p.delayTicks)||ctx.nowTick+p.paths.length*p.delayTicks>=expires)return refused();
    return plan(baseEvent(p,ctx.nowTick,c.selected.parentEventId,0,digest(pins)),l,{payload:p,pins});
  }catch{return refused();}
}
export function planRelayAdvance(raw:RelayLedger,id:string,ctx:RelayContext):RelayResult {
  try{
    const l=readRelayLedger(raw,ctx);if(!l)return refused('invalid_ledger');const r=l.records.find(r=>r.id===id);if(!r)return refused();
    const executor=r.payload.stations[Math.min(r.legIndex,r.payload.paths.length-1)]!.actorId;
    if(ctx.actorId!==executor&&(active(r)||ctx.actorId!==r.payload.choice.actorId))return refused();
    if(!integer(ctx.nowTick)||ctx.nowTick<r.lastTick)return refused('clock_rollback');
    if(!active(r))return {kind:'replay',record:r};if(!ctx.enabled)return {kind:'waiting',record:r};
    if(ctx.actorId!==r.payload.stations[r.legIndex]!.actorId)return refused();
    if(ctx.nowTick>=r.expiresAtTick)return plan(expectedStep(r,'relay_expired',ctx.nowTick,'expired'),l);
    const proof=sources(r.payload,ctx,r.legIndex);
    if(ctx.policyVersion!==r.payload.choice.policyVersion||!ctx.configAvailable(r.payload.configHash)||!proof||canonical(pinsOf(proof.sources))!==canonical(r.pins))return plan(expectedStep(r,'relay_cancelled',ctx.nowTick,'authorization_unavailable'),l);
    const from=r.payload.stations[r.legIndex]!,to=r.payload.stations[r.legIndex+1]!,recipient=ctx.actor(to.actorId),sender=ctx.actor(from.actorId);
    if(!recipient||!sender||['departed','dead'].includes(recipient.status)||['departed','dead'].includes(sender.status))return plan(expectedStep(r,'relay_failed',ctx.nowTick,'target_unavailable'),l);
    if(!pathsOpen([r.payload.paths[r.legIndex]!],ctx))return plan(expectedStep(r,'relay_failed',ctx.nowTick,'route_unavailable'),l);
    if(ctx.nowTick<r.nextDueTick||!available(sender,from,ctx)||!available(recipient,to,ctx))return {kind:'waiting',record:r};
    return plan(expectedStep(r,'relay_handoff',ctx.nowTick,null),l);
  }catch{return refused();}
}
/** Revalidate under I's original transaction, append event, bind actual ID, apply Knowledge+ledger atomically. */
export function commitRelayPlan(raw:RelayLedger,p:RelayPlan,eventId:number,ctx:RelayContext,seed:CausalSeedConfig):RelayCommit {
  try{
    const l=readRelayLedger(raw,ctx);if(!l)return {ok:false,reason:'invalid_ledger'};
    const prior=l.records.find(r=>r.acceptanceEventId===eventId||r.stepEventIds.includes(eventId));
    if(prior&&p.event.relayId===prior.id&&joined(ctx,eventId,p.event)){
      if(ctx.actorId!==p.event.actorId&&ctx.actorId!==prior.payload.choice.actorId)return {ok:false,reason:'invalid_plan'};
      return {ok:true,ledger:l,record:prior,knowledgeProjections:[],replay:true};
    }
    if(p.stage!=='planned'||p.executionAuthority!==false||p.expectedRevision!==l.revision)return {ok:false,reason:'invalid_plan'};
    const fresh=p.acceptance?planRelayAcceptance(l,p.acceptance.payload.choice,seed,ctx):planRelayAdvance(l,p.event.relayId,ctx);
    if(fresh.kind!=='plan'||canonical(fresh.plan)!==canonical(p))return {ok:false,reason:'invalid_plan'};
    if(!joined(ctx,eventId,p.event))return {ok:false,reason:'uncommitted_event'};
    const acceptedChoice=p.acceptance?.payload.choice??l.records.find(r=>r.id===p.event.relayId)!.payload.choice;
    if(eventId<=Math.max(...acceptedChoice.selected.sourceRefs.map(s=>s.eventId)))return {ok:false,reason:'uncommitted_event'};
    let record:RelayRecord;const knowledgeProjections:RelayKnowledgePlan[]=[];
    if(p.acceptance)record=newRecord(p.acceptance.payload,p.acceptance.pins,p.event.tick,eventId);
    else{
      const old=l.records.find(r=>r.id===p.event.relayId)!;record=applyStep(old,p.event,eventId);
      if(p.event.kind==='relay_handoff'){
        const proof=sources(old.payload,ctx,old.legIndex);if(!proof)return {ok:false,reason:'invalid_plan'};
        knowledgeProjections.push({kind:'authorized_relay_fact',recipientId:p.event.recipientId,locationId:p.event.locationId,rootEventId:p.event.rootEventId,receiptEventId:eventId,
          originalEventIds:proof.sources.map(s=>s.record.eventId),expiresAtTick:record.expiresAtTick,audience:old.payload.choice.selected.audience,facts:proof.sources.map(s=>s.record.fact)});
      }
    }
    const records=p.acceptance?[...l.records,record]:l.records.map(r=>r.id===record.id?record:r);
    return freeze({ok:true,ledger:{...l,revision:l.revision+1,records},record,knowledgeProjections,replay:false});
  }catch{return {ok:false,reason:'invalid_plan'};}
}
