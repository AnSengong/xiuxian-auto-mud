/** G7-SOURCES pure reads. Repository-produced trusted inputs only; never an HTTP authorization endpoint. */
import {createHash} from 'node:crypto';
import type {CausalAudience,CausalSourceRef} from './ch3-causal-contract.ts';
import {MAX_CAUSAL_SOURCE_REFS} from './ch3-causal-contract.ts';
import {CAUSAL_FACT_KEYS,CAUSAL_SOURCE_VERSION,type CausalFactKey} from './data/ch3-causal.ts';
import type {PublicClinicConfig} from './data/ch3-danxia-visitor.ts';
import {parseClinicSource} from './ch3-clinic-sources.ts';
import {openingBundle} from './ch3-clinic.ts';

export interface CausalFactRecord {
  worldInstanceId:string;eventId:number;rootEventId:number;parentEventId:number|null;tick:number;expiresAtTick:number;
  ownerId:string;policyVersion:string;sourceVersion:string;
  fact:{key:CausalFactKey;subjectId:string;locationId:string;hostSectId:string};audience:CausalAudience;
}
/** Stored by I in the original transaction. Hash is an integrity binding, not a signature or grant. */
export interface DurableCausalSource {version:typeof CAUSAL_SOURCE_VERSION;record:CausalFactRecord;digest:string;}
export interface CausalConsent {
  worldInstanceId:string;eventId:number;tick:number;sourceEventId:number;ownerId:string;grantId:string;audience:CausalAudience;
}
export interface CausalSourceGrant {
  id:string;worldInstanceId:string;sourceEventId:number;ownerId:string;actorId:string;
  generation:number;policyVersion:string;sourceVersion:string;validFromTick:number;expiresAtTick:number;revoked:boolean;
  purposes:readonly string[];locationIds:readonly string[];sectIds:'any'|readonly string[];
  read:boolean;relay:boolean;relayAgain:boolean;audience:CausalAudience;
  /** Separate actual owner consent event required whenever disclosure exceeds the source audience. */
  consent?:CausalConsent;
}
export interface CausalSourceProjection extends DurableCausalSource {grantId:string;grantGeneration:number;}
export type CausalSourceState={state:'live';record:CausalFactRecord}
  |{state:'pruned';worldInstanceId:string;eventId:number;digest:string}
  |{state:'deleted'};
export interface CausalSourceReader {
  source:(world:string,eventId:number)=>CausalSourceState|undefined;
  retained:(world:string,eventId:number)=>DurableCausalSource|undefined;
  grant:(world:string,grantId:string)=>CausalSourceGrant|undefined;
  /** Current authoritative revocation generation; missing row is NOT generation zero. */
  generation:(world:string,eventId:number)=>number|undefined;
  /** Current committed owner-consent identity; not a caller boolean. */
  consent:(world:string,eventId:number)=>CausalConsent|undefined;
  /** Actor's actual current known-fact join. Read permission alone does not create knowledge. */
  known:(world:string,actorId:string,eventId:number)=>{learnedAtTick:number;expiresAtTick:number;sourceVersion:string}|undefined;
}
export interface CausalSourceQuery {
  worldInstanceId:string;actorId:string;nowTick:number;policyVersion:string;purposeId:string;locationId:string;
  sectId?:string;operation:'read'|'relay'|'relay_again';audience:CausalAudience;recipientId?:string;
}
export type CausalSourceResult={state:'known';executionAuthority:false;sources:readonly CausalSourceProjection[];audience:CausalAudience}
  |{state:'unknown';executionAuthority:false};
const id=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=128&&v.trim()===v&&!/[\u0000-\u001f\u007f]/u.test(v);
const tick=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const eid=(v:unknown):v is number=>tick(v)&&v>0;
const hash=(x:unknown)=>createHash('sha256').update(canonical(x)).digest('hex');
function canonical(v:unknown):string {
  const sort=(x:unknown):unknown=>Array.isArray(x)?x.map(sort):x&&typeof x==='object'?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>[k,sort(v)])):x;
  return JSON.stringify(sort(v));
}
function audience(v:CausalAudience):boolean {return v?.kind==='public'&&Object.keys(v).length===1||v?.kind==='private'
  &&Object.keys(v).length===2&&Array.isArray(v.subjectIds)&&v.subjectIds.length>0&&v.subjectIds.length<=32
  &&v.subjectIds.every(id)&&new Set(v.subjectIds).size===v.subjectIds.length;}
function subset(a:CausalAudience,b:CausalAudience):boolean {return b.kind==='public'||a.kind==='private'&&b.kind==='private'&&a.subjectIds.every(id=>b.subjectIds.includes(id));}
function intersection(a:CausalAudience,b:CausalAudience):CausalAudience|undefined {
  if(a.kind==='public')return structuredClone(b);if(b.kind==='public')return structuredClone(a);
  const subjectIds=a.subjectIds.filter(id=>b.subjectIds.includes(id));return subjectIds.length?{kind:'private',subjectIds:[...subjectIds].sort()}:undefined;
}
function validRecord(r:CausalFactRecord):boolean {
  return !!r&&Object.keys(r).length===11&&[r.worldInstanceId,r.ownerId,r.policyVersion,r.sourceVersion].every(id)
    &&eid(r.eventId)&&eid(r.rootEventId)&&(r.parentEventId===null||eid(r.parentEventId)&&r.parentEventId<r.eventId)
    &&tick(r.tick)&&tick(r.expiresAtTick)&&r.expiresAtTick>r.tick&&audience(r.audience)
    &&!!r.fact&&Object.keys(r.fact).length===4&&CAUSAL_FACT_KEYS.includes(r.fact.key)&&[r.fact.subjectId,r.fact.locationId,r.fact.hostSectId].every(id);
}
export function retainCausalSource(record:CausalFactRecord):DurableCausalSource {
  if(!validRecord(record))throw Error('invalid_causal_source');
  const copy=structuredClone(record);return {version:CAUSAL_SOURCE_VERSION,record:copy,digest:hash(copy)};
}
function load(reader:CausalSourceReader,world:string,eventId:number):DurableCausalSource|undefined {
  const state=reader.source(world,eventId);if(!state||state.state==='deleted')return;
  if(state.state==='live'){
    if(!validRecord(state.record)||state.record.worldInstanceId!==world||state.record.eventId!==eventId)return;
    return retainCausalSource(state.record);
  }
  const d=reader.retained(world,eventId);
  if(state.worldInstanceId!==world||state.eventId!==eventId||!d||d.version!==CAUSAL_SOURCE_VERSION
    ||!validRecord(d.record)||d.record.worldInstanceId!==world||d.record.eventId!==eventId||d.digest!==state.digest||hash(d.record)!==d.digest)return;
  // Rebuild a closed projection, stripping any extra persistence/transport fields.
  return retainCausalSource(d.record);
}
/** Bounded actual parent chain. Retained anchors may prove pruned ancestors; deletion never does. */
function chain(reader:CausalSourceReader,s:DurableCausalSource,now:number):boolean {
  const root=s.record.rootEventId,seen=new Set<number>();let r=s.record;
  for(let n=0;n<32;n++){
    if(seen.has(r.eventId)||r.rootEventId!==root||r.tick>now||r.expiresAtTick<=now||r.policyVersion!==s.record.policyVersion)return false;seen.add(r.eventId);
    if(r.parentEventId===null)return r.eventId===root;
    const parent=load(reader,r.worldInstanceId,r.parentEventId);if(!parent||parent.record.tick>r.tick)return false;r=parent.record;
  }return false;
}
function validGrant(g:CausalSourceGrant,s:CausalFactRecord,q:CausalSourceQuery,generation:number|undefined):boolean {
  return !!g&&id(g.id)&&g.worldInstanceId===q.worldInstanceId&&g.sourceEventId===s.eventId&&g.ownerId===s.ownerId&&g.actorId===q.actorId
    &&tick(g.generation)&&g.generation===generation&&g.policyVersion===q.policyVersion&&g.sourceVersion===s.sourceVersion
    &&tick(g.validFromTick)&&g.validFromTick>=s.tick&&g.validFromTick<=q.nowTick&&tick(g.expiresAtTick)&&g.expiresAtTick>q.nowTick
    &&g.revoked===false&&g.read===true&&typeof g.relay==='boolean'&&typeof g.relayAgain==='boolean'
    &&Array.isArray(g.purposes)&&g.purposes.length<=32&&g.purposes.every(id)&&g.purposes.includes(q.purposeId)
    &&Array.isArray(g.locationIds)&&g.locationIds.length<=32&&g.locationIds.every(id)&&g.locationIds.includes(q.locationId)
    &&(g.sectIds==='any'||Array.isArray(g.sectIds)&&g.sectIds.length<=32&&g.sectIds.every(id)&&q.sectId!==undefined&&g.sectIds.includes(q.sectId))
    &&audience(g.audience)&&(q.operation==='read'||g.relay===true)&&(q.operation!=='relay_again'||g.relayAgain===true);
}
function frozen<T>(value:T):T {const x=structuredClone(value);const walk=(v:unknown):void=>{if(v&&typeof v==='object'){for(const child of Object.values(v))walk(child);Object.freeze(v);}};walk(x);return x;}

/** All errors externally collapse to UNKNOWN so source existence/revocation/private subjects cannot be enumerated. */
export function projectCausalSources(refs:readonly CausalSourceRef[],q:CausalSourceQuery,reader:CausalSourceReader):CausalSourceResult {
  const unknown={state:'unknown',executionAuthority:false} as const;
  try {
    if(!q||![q.worldInstanceId,q.actorId,q.policyVersion,q.purposeId,q.locationId].every(id)||!tick(q.nowTick)||!audience(q.audience)
      ||!['read','relay','relay_again'].includes(q.operation)||q.sectId!==undefined&&!id(q.sectId)
      ||!Array.isArray(refs)||refs.length<1||refs.length>MAX_CAUSAL_SOURCE_REFS||new Set(refs.map(s=>s.eventId)).size!==refs.length)return unknown;
    if(q.operation==='read'?(q.recipientId!==undefined||q.audience.kind!=='private'||q.audience.subjectIds.length!==1||q.audience.subjectIds[0]!==q.actorId)
      :!id(q.recipientId)||q.audience.kind==='private'&&!q.audience.subjectIds.includes(q.recipientId))return unknown;
    const sources:CausalSourceProjection[]=[];let allowed:CausalAudience={kind:'public'};
    for(const ref of refs){
      if(Object.keys(ref).length!==4||ref.worldInstanceId!==q.worldInstanceId||!eid(ref.eventId)||!id(ref.projectionVersion)||!id(ref.grantId))return unknown;
      const s=load(reader,q.worldInstanceId,ref.eventId),g=reader.grant(q.worldInstanceId,ref.grantId);
      if(!s||!g||g.id!==ref.grantId||s.version!==ref.projectionVersion||s.record.tick>q.nowTick||s.record.expiresAtTick<=q.nowTick
        ||s.record.policyVersion!==q.policyVersion||!chain(reader,s,q.nowTick)||!validGrant(g,s.record,q,reader.generation(q.worldInstanceId,ref.eventId)))return unknown;
      const known=reader.known(q.worldInstanceId,q.actorId,ref.eventId);
      if(!known||!tick(known.learnedAtTick)||known.learnedAtTick<s.record.tick||known.learnedAtTick>q.nowTick
        ||!tick(known.expiresAtTick)||known.expiresAtTick<=q.nowTick||known.sourceVersion!==s.record.sourceVersion)return unknown;
      let cap=s.record.audience;
      if(!subset(q.audience,cap)){
        const c=g.consent,actual=c&&reader.consent(q.worldInstanceId,c.eventId);
        if(!c||!actual||!eid(c.eventId)||c.eventId<=s.record.eventId||!tick(c.tick)||c.tick<s.record.tick||c.tick>q.nowTick||c.worldInstanceId!==q.worldInstanceId||c.sourceEventId!==s.record.eventId||c.ownerId!==s.record.ownerId||c.grantId!==g.id
          ||!audience(c.audience)||canonical(c)!==canonical(actual)||!subset(q.audience,c.audience))return unknown;
        cap=c.audience;
      }
      const effective=intersection(cap,g.audience);if(!effective||!subset(q.audience,effective))return unknown;
      const next=intersection(allowed,effective);if(!next)return unknown;allowed=next;
      sources.push({...s,grantId:g.id,grantGeneration:g.generation});
    }
    // A self-read must not yield a public delivery envelope even when the underlying fact is public.
    const delivery=intersection(allowed,q.audience);if(!delivery)return unknown;
    return frozen({state:'known',executionAuthority:false,sources,audience:delivery});
  }catch{return unknown;}
}

/** Actual G5 canonical-event validator reused. No arbitrary text parsing, grants or made-up shortages. */
export function clinicOpeningCausalSource(c:PublicClinicConfig,raw:unknown,policyVersion:string):CausalFactRecord|undefined {
  const s=parseClinicSource(c,raw);if(!s||!id(policyVersion))return;
  const n=s.notice,b=openingBundle(c,n);
  return {worldInstanceId:n.worldId,eventId:n.eventId,rootEventId:n.eventId,parentEventId:null,tick:n.tick,expiresAtTick:b.expiresAt,
    ownerId:n.issuerId,policyVersion,sourceVersion:s.configRef,fact:{key:'clinic_open',subjectId:c.id,locationId:n.locationId,hostSectId:c.hostSectId},audience:{kind:'public'}};
}
