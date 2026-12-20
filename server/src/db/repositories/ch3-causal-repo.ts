import {preparedStatement} from '../prepared-statement.ts';
/** G7 trusted authority joins. No caller-supplied event or Knowledge becomes authority. */
import type {DatabaseSync} from 'node:sqlite';
import type {GameEvent} from '../../domain/types.ts';
import {causalCanonical as canonical,causalHash as hash} from '../../domain/ch3-causal-investigate.ts';
import {retainCausalSource,type CausalFactRecord,type CausalSourceGrant,type CausalSourceReader,type CausalSourceState} from '../../domain/ch3-causal-sources.ts';
import type {HelpResourcePlan,HelpPool,HelpReservation} from '../../domain/ch3-causal-help.ts';
import {eventMatchesClinic,originalClinicEvent} from '../../domain/ch3-clinic-sources.ts';
import type {CausalRequest} from '../../domain/ch3-causal-runtime.ts';
import {parseBundle} from '../../domain/ch3-clinic.ts';
import {parseClinicSource,clinicReceiptEvent} from '../../domain/ch3-clinic-sources.ts';
import type {PublicClinicConfig} from '../../domain/data/ch3-danxia-visitor.ts';
import type {InvestigationTask} from '../../domain/ch3-causal-investigate.ts';
export type LedgerKind='relay'|'help'|'investigation';
export interface CausalAtomicHost {
 snapshot():unknown;restore(snapshot:unknown):void;append(event:GameEvent):number;
}
// Pure text/digest checks only: no decoded objects, database rows or authority.
// Every caller still joins current source state and original native events.
const validatedText=new Map<string,{digest:string;bytes:number}>();
let validatedTextBytes=0;
function validateTextDigest(key:string,digest:unknown,compute:()=>string,error:string):void {
 const previous=validatedText.get(key);if(previous&&previous.digest===digest)return;
 if(typeof digest!=='string'||compute()!==digest)throw Error(error);
 const bytes=key.length*2+128;if(bytes>2097152)return;
 const old=validatedText.get(key);if(old){validatedTextBytes-=old.bytes;validatedText.delete(key);}
 while(validatedText.size>=128||validatedTextBytes+bytes>2097152){const first=validatedText.keys().next().value!;validatedTextBytes-=validatedText.get(first)!.bytes;validatedText.delete(first);}
 validatedText.set(key,{digest,bytes});validatedTextBytes+=bytes;
}
export class CausalRepository {
 private readonly db:DatabaseSync;
 constructor(db:DatabaseSync){this.db=db;}
 private serial=0;
 atomic<T>(world:string,host:CausalAtomicHost,fn:()=>T):T {
  const snap=host.snapshot(),name='g7_'+ ++this.serial;
  this.db.exec('SAVEPOINT '+name);
  try{
   // The writer lock precedes all reads, including reads of an absent request key.
   preparedStatement(this.db,'INSERT OR IGNORE INTO ch3_causal_pools VALUES(?,0,32)').run(world);
   preparedStatement(this.db,'UPDATE ch3_causal_pools SET revision=revision WHERE world_id=?').run(world);
   const result=fn();if(result&&typeof (result as {then?:unknown}).then==='function')throw Error('async_causal_transaction');
   this.db.exec('RELEASE '+name);return result;
  }catch(error){this.db.exec('ROLLBACK TO '+name);this.db.exec('RELEASE '+name);host.restore(snap);throw error;}
 }
 private decode(row:Record<string,unknown>):unknown {
  if(typeof row.body!=='string'||row.body.length>1048576)throw Error('corrupt_causal_row');
  const value=JSON.parse(row.body);validateTextDigest('body:'+row.body,row.digest,()=>hash(value),'corrupt_causal_digest');return value;
 }
 native(id:number):Record<string,unknown>|undefined {
  const row=preparedStatement(this.db,'SELECT * FROM world_events WHERE id=?').get(id);return row&&originalClinicEvent(row);
 }
 nativeOrRetained(world:string,id:number):Record<string,unknown>|undefined {
  const actual=this.native(id);if(actual)return actual;
  if(!this.receipt(world,id))return;const row=preparedStatement(this.db,'SELECT native FROM ch3_causal_receipts WHERE world_id=? AND event_id=? AND state=\'pruned\'').get(world,id);return row?JSON.parse(String(row.native)):undefined;
 }
 clinicRoots(world:string,clinic:string):number[] {return preparedStatement(this.db,'SELECT event_id FROM ch3_clinic_sources_draft WHERE world_id=? AND clinic_id=? ORDER BY world_day DESC LIMIT 32').all(world,clinic).map(r=>Number(r.event_id));}
 clinicOpening(c:PublicClinicConfig,world:string,id:number){
  const row=preparedStatement(this.db,'SELECT * FROM ch3_clinic_sources_draft WHERE world_id=? AND clinic_id=? AND event_id=?').get(world,c.id,id);if(!row)return;
  const source=parseClinicSource(c,this.decode(row)),actual=this.nativeOrRetained(world,id);
  if(!source||source.notice.worldId!==world||source.notice.eventId!==id||!actual||canonical(source.original)!==canonical(actual))return;
  return source;
 }
 clinicTask(c:PublicClinicConfig,world:string,root:number):InvestigationTask|undefined {
  const source=this.clinicOpening(c,world,root);if(!source)return;
  const row=preparedStatement(this.db,'SELECT * FROM ch3_clinic_batches_draft WHERE world_id=? AND clinic_id=? AND source_event_id=?').get(world,c.id,root);if(!row)return;
  const b=parseBundle(c,this.decode(row));if(!b||b.worldId!==world||b.sourceEventId!==root)return;
  const ids:number[]=[];
  for(const r of b.receipts){const op=preparedStatement(this.db,'SELECT * FROM ch3_clinic_operations_draft WHERE world_id=? AND clinic_id=? AND world_day=? AND actor_id=? AND request_id=?').get(world,c.id,b.worldDay,r.actorId,r.requestId);
   if(!op||canonical(this.decode(op))!==canonical(r))return;const id=Number(op.event_id),native=this.nativeOrRetained(world,id);
   if(!native||!eventMatchesClinic(native,clinicReceiptEvent(c,r.actorId,root,r.work,r.state),r.tick))return;ids.push(id);
  }return {config:c,bundle:b,receiptEventIds:ids};
 }
 /** Normal pruning is explicit; arbitrary deletion never revives a retained copy. */
 receipt(world:string,id:number):{eventId:number;body:any}|undefined {
  const row=preparedStatement(this.db,'SELECT * FROM ch3_causal_receipts WHERE world_id=? AND event_id=?').get(world,id);
  if(!row||row.state==='deleted')return;
  const saved=JSON.parse(String(row.native)),body=JSON.parse(String(row.body));
  validateTextDigest('receipt:'+String(row.body).length+':'+row.body+row.native,row.digest,()=>hash([body,saved]),'corrupt_causal_receipt');
  const actual=this.native(id);
  if(actual?canonical(actual)!==canonical(saved):row.state!=='pruned')return;
  return {eventId:id,body};
 }
 retainNative(world:string,id:number,kind:string,body:unknown):void {
  const old=preparedStatement(this.db,'SELECT * FROM ch3_causal_receipts WHERE world_id=? AND event_id=?').get(world,id);
  if(old){const joined=this.receipt(world,id);if(!joined||canonical(joined.body)!==canonical(body)||old.kind!==kind)throw Error('causal_receipt_conflict');return;}
  const native=this.native(id);if(!native)throw Error('missing_causal_native');
  preparedStatement(this.db,'INSERT INTO ch3_causal_receipts(world_id,event_id,kind,body,native,digest) VALUES(?,?,?,?,?,?)').run(world,id,kind,canonical(body),canonical(native),hash([body,native]));
 }
 append(world:string,body:unknown,event:GameEvent,tick:number,host:CausalAtomicHost):number {
  const before=Number(preparedStatement(this.db,'SELECT COALESCE(MAX(id),0) n FROM world_events').get()!.n),id=host.append(event),native=this.native(id);
  if(!Number.isSafeInteger(id)||id<=before||!native||!eventMatchesClinic(native,event,tick))throw Error('uncommitted_causal_event');
  this.retainNative(world,id,'g7',body);return id;
 }
 ledger<T>(world:string,kind:LedgerKind,empty:()=>T):T {
  const row=preparedStatement(this.db,'SELECT * FROM ch3_causal_ledgers WHERE world_id=? AND kind=?').get(world,kind);
  if(!row)return empty();const value=this.decode(row) as T;
  if((value as {revision?:number}).revision!==row.revision)throw Error('causal_ledger_revision');return value;
 }
 saveLedger(world:string,kind:LedgerKind,value:{revision:number},expected:number):void {
  if(value.revision!==expected+1)throw Error('causal_revision_step');
  const found=preparedStatement(this.db,'SELECT revision FROM ch3_causal_ledgers WHERE world_id=? AND kind=?').get(world,kind);
  if(!found){if(expected!==0)throw Error('causal_ledger_missing');preparedStatement(this.db,'INSERT INTO ch3_causal_ledgers VALUES(?,?,?,?,?)').run(world,kind,value.revision,canonical(value),hash(value));}
  else if(preparedStatement(this.db,'UPDATE ch3_causal_ledgers SET revision=?,body=?,digest=? WHERE world_id=? AND kind=? AND revision=?').run(value.revision,canonical(value),hash(value),world,kind,expected).changes!==1)throw Error('causal_ledger_conflict');
 }
 source(world:string,id:number):CausalSourceState|undefined {
  const row=preparedStatement(this.db,'SELECT * FROM ch3_causal_sources WHERE world_id=? AND event_id=?').get(world,id);if(!row)return;
  if(row.state==='deleted')return {state:'deleted'};
  const record=this.decode(row) as CausalFactRecord;
  if(record.worldInstanceId!==world||record.eventId!==id)throw Error('causal_source_scope');
  if(!this.receipt(world,id))return {state:'deleted'};
  return row.state==='pruned'?{state:'pruned',worldInstanceId:world,eventId:id,digest:retainCausalSource(record).digest}:{state:'live',record};
 }
 putSource(clinicId:string,record:CausalFactRecord):void {
  retainCausalSource(record);const old=preparedStatement(this.db,'SELECT * FROM ch3_causal_sources WHERE world_id=? AND event_id=?').get(record.worldInstanceId,record.eventId);
  if(old){if(old.digest!==hash(record)||old.clinic_id!==clinicId)throw Error('causal_source_conflict');return;}
  if(!this.receipt(record.worldInstanceId,record.eventId))throw Error('unjoined_causal_source');
  preparedStatement(this.db,'INSERT INTO ch3_causal_sources VALUES(?,?,?,0,\'live\',?,?)').run(record.worldInstanceId,record.eventId,clinicId,canonical(record),hash(record));
 }
 putGrant(g:CausalSourceGrant):void {
  // Created only by original rule-owned disclosure; never exposed as an HTTP writer.
  const old=preparedStatement(this.db,'SELECT * FROM ch3_causal_grants WHERE world_id=? AND grant_id=?').get(g.worldInstanceId,g.id);
  if(old)return;preparedStatement(this.db,'INSERT INTO ch3_causal_grants VALUES(?,?,?,?,?)').run(g.worldInstanceId,g.id,g.sourceEventId,canonical(g),hash(g));
 }
 learn(world:string,actor:string,source:number,receipt:number,tick:number,expires:number,version:string):void {
  if(!this.knowledgeReceiptMatches(world,actor,source,receipt)||tick>=expires)throw Error('unjoined_causal_knowledge');
  preparedStatement(this.db,'INSERT INTO ch3_causal_knowledge VALUES(?,?,?,?,?,?,?) ON CONFLICT(world_id,actor_id,source_event_id) DO UPDATE SET receipt_event_id=excluded.receipt_event_id,learned_tick=excluded.learned_tick,expires_tick=excluded.expires_tick,source_version=excluded.source_version').run(world,actor,source,receipt,tick,expires,version);
 }
 private knowledgeReceiptMatches(world:string,actor:string,source:number,receipt:number):boolean {
  const joined=this.receipt(world,receipt),s=this.source(world,source),f=s?.state==='live'?s.record:s?.state==='pruned'?this.reader().retained(world,source)?.record:undefined;
  if(!joined||!f)return false;const b=joined.body,n=this.nativeOrRetained(world,receipt);
  if(!n)return false;
  return receipt===source&&((b.notice?.issuerId===actor&&b.notice.eventId===source&&b.notice.worldId===world&&f.ownerId===actor)
    ||b.actorId===actor&&b.op==='report'&&b.state==='completed'&&f.ownerId===actor&&f.fact.key==='clinic_sign_completed'&&n.actor===actor)
   ||b.worldInstanceId===world&&b.rootEventId===f.rootEventId&&(b.op==='observe'&&b.actorId===actor&&source===f.rootEventId&&n.actor===actor&&n.audience==='self'
    ||b.kind==='relay_handoff'&&b.recipientId===actor&&source===f.rootEventId&&n.loc===b.locationId);
 }
 reader():CausalSourceReader {
  return {source:(w,id)=>this.source(w,id),retained:(w,id)=>{const row=preparedStatement(this.db,'SELECT * FROM ch3_causal_sources WHERE world_id=? AND event_id=? AND state=\'pruned\'').get(w,id);return row?retainCausalSource(this.decode(row) as CausalFactRecord):undefined;},
   grant:(w,id)=>{const row=preparedStatement(this.db,'SELECT * FROM ch3_causal_grants WHERE world_id=? AND grant_id=?').get(w,id);return row?this.decode(row) as CausalSourceGrant:undefined;},
   generation:(w,id)=>{const row=preparedStatement(this.db,'SELECT generation FROM ch3_causal_sources WHERE world_id=? AND event_id=?').get(w,id);return row?Number(row.generation):undefined;},consent:()=>undefined,
   known:(w,a,id)=>{const row=preparedStatement(this.db,'SELECT * FROM ch3_causal_knowledge WHERE world_id=? AND actor_id=? AND source_event_id=?').get(w,a,id);return row&&this.knowledgeReceiptMatches(w,a,id,Number(row.receipt_event_id))?{learnedAtTick:Number(row.learned_tick),expiresAtTick:Number(row.expires_tick),sourceVersion:String(row.source_version)}:undefined;}};
 }
 evidenceRefs(world:string,actor:string,root:number){
  return preparedStatement(this.db,'SELECT s.event_id FROM ch3_causal_sources s JOIN ch3_causal_knowledge k ON k.world_id=s.world_id AND k.source_event_id=s.event_id WHERE s.world_id=? AND k.actor_id=? AND s.state!=\'deleted\'').all(world,actor)
   .flatMap(row=>{const id=Number(row.event_id),s=this.source(world,id),record=s?.state==='live'?s.record:s?.state==='pruned'?this.reader().retained(world,id)?.record:undefined;
    return record?.rootEventId===root&&record.fact.key==='clinic_sign_completed'&&this.reader().known(world,actor,id)?[{worldInstanceId:world,eventId:id,projectionVersion:'ch3-causal-source-v1',grantId:'g7_'+hash([id,actor]).slice(0,48)}]:[];});
 }
 roots(world:string):{eventId:number;clinicId:string}[] {
  return preparedStatement(this.db,'SELECT event_id,clinic_id FROM ch3_causal_sources WHERE world_id=? AND state!=\'deleted\' ORDER BY event_id DESC LIMIT 32').all(world)
   .filter(r=>{const s=this.source(world,Number(r.event_id));return s?.state==='live'&&s.record.fact.key==='clinic_open'||s?.state==='pruned'&&this.reader().retained(world,Number(r.event_id))?.record.fact.key==='clinic_open';})
   .map(r=>({eventId:Number(r.event_id),clinicId:String(r.clinic_id)}));
 }
 requests(world:string,root?:number):any[] {return preparedStatement(this.db,'SELECT * FROM ch3_causal_requests WHERE world_id=?'+(root===undefined?'':' AND source_event_id=?')+' ORDER BY event_id').all(...(root===undefined?[world]:[world,root]));}
 requestsForActor(world:string,actor:string,root?:number):any[] {return preparedStatement(this.db,'SELECT * FROM ch3_causal_requests WHERE world_id=? AND actor_id=?'+(root===undefined?'':' AND source_event_id=?')+' ORDER BY event_id').all(...(root===undefined?[world,actor]:[world,actor,root]));}
 pendingRequests(world:string):any[] {return preparedStatement(this.db,"SELECT * FROM ch3_causal_requests WHERE world_id=? AND status='pending' ORDER BY event_id").all(world);}
 request(world:string,actor:string,id:string):Record<string,unknown>|undefined {return preparedStatement(this.db,'SELECT * FROM ch3_causal_requests WHERE world_id=? AND actor_id=? AND request_id=?').get(world,actor,id);}
 putRequest(world:string,actor:string,q:CausalRequest,eventId:number,status:string):void {
  preparedStatement(this.db,'INSERT INTO ch3_causal_requests VALUES(?,?,?,?,?,?,?,?,?,?)').run(world,actor,q.requestId,q.sourceEventId,q.clinicId,q.op,q.policyVersion,canonical(q),eventId,status);
 }
 setRequestStatus(world:string,actor:string,id:string,status:string):void {preparedStatement(this.db,'UPDATE ch3_causal_requests SET status=? WHERE world_id=? AND actor_id=? AND request_id=?').run(status,world,actor,id);}
 pool(world:string):HelpPool {const row=preparedStatement(this.db,'SELECT * FROM ch3_causal_pools WHERE world_id=?').get(world);return {worldInstanceId:world,id:'g7_help',revision:Number(row?.revision??0),freeSlots:Number(row?.free_slots??32)};}
 reservation(world:string,id:string):HelpReservation|undefined {const row=preparedStatement(this.db,'SELECT helper_id FROM ch3_causal_reservations WHERE world_id=? AND contract_id=?').get(world,id);return row?{poolId:'g7_help',contractId:id,helperId:String(row.helper_id),units:1,active:true}:undefined;}
 applyResource(world:string,p:HelpResourcePlan):void {
  if(p.delta===-1)preparedStatement(this.db,'INSERT INTO ch3_causal_reservations VALUES(?,?,?)').run(world,p.contractId,p.helperId);
  else if(preparedStatement(this.db,'DELETE FROM ch3_causal_reservations WHERE world_id=? AND contract_id=? AND helper_id=?').run(world,p.contractId,p.helperId).changes!==1)throw Error('causal_reservation_mismatch');
  if(preparedStatement(this.db,'UPDATE ch3_causal_pools SET revision=revision+1,free_slots=free_slots+? WHERE world_id=? AND revision=? AND free_slots+? BETWEEN 0 AND 32').run(p.delta,world,p.expectedRevision,p.delta).changes!==1)throw Error('causal_pool_conflict');
 }
 putResult(world:string,actor:string,eventId:number,body:unknown):void {if(!this.receipt(world,eventId))throw Error('unjoined_causal_result');preparedStatement(this.db,'INSERT INTO ch3_causal_results VALUES(?,?,?,?)').run(world,actor,eventId,canonical(body));}
 results(world:string,actor:string):{eventId:number;body:any}[] {return preparedStatement(this.db,'SELECT event_id FROM ch3_causal_results WHERE world_id=? AND actor_id=? ORDER BY event_id DESC LIMIT 32').all(world,actor).flatMap(row=>{
  const id=Number(row.event_id),receipt=this.receipt(world,id),native=this.nativeOrRetained(world,id);
  return receipt&&native?.audience==='self'&&native.actor===actor?[{eventId:id,body:receipt.body}]:[];
 });}
 /** Administrative lifecycle API: normal prune is distinguishable from deletion/revocation. */
 markPruned(world:string,id:number):void {if(!this.receipt(world,id))throw Error('missing_causal_prune_anchor');preparedStatement(this.db,'UPDATE ch3_causal_receipts SET state=\'pruned\' WHERE world_id=? AND event_id=?').run(world,id);preparedStatement(this.db,'UPDATE ch3_causal_sources SET state=\'pruned\' WHERE world_id=? AND event_id=?').run(world,id);}
 revoke(world:string,id:number,deleted=false):void {preparedStatement(this.db,'UPDATE ch3_causal_sources SET generation=generation+1,state=CASE WHEN ? THEN \'deleted\' ELSE state END WHERE world_id=? AND event_id=?').run(deleted?1:0,world,id);if(deleted)preparedStatement(this.db,'UPDATE ch3_causal_receipts SET state=\'deleted\' WHERE world_id=? AND event_id=?').run(world,id);}
}
