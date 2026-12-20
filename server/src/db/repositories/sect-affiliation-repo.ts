import {memoUnchangedProjectionTable,type ProjectionTable} from '../driver.ts';
import {readProjectionGet,readProjectionAll} from '../driver.ts';
/** PGX-ID-STORE-01. All mutations require the caller's original world transaction. */
import { createHash } from 'node:crypto';
import { getDb, hasActiveTransaction, isReadProjection, currentTransactionContext, assertTransactionContext, type TransactionContext } from '../driver.ts';
import {
  parsePgxIdentityAggregate, parsePgxGrant, parsePgxInstitutionAccount, parsePgxAccountEntry, parsePgxReceipt,
  type PgxIdentityAggregate, type PgxGrant, type PgxInstitutionAccount, type PgxAccountEntry, type PgxReceipt,
  type PgxParseResult,
} from '../../domain/sect-affiliation.ts';

import {memoForProjectionOwner} from '../../domain/projection-scope.ts';
type Row=Record<string,unknown>;
const readMemo=Symbol('pgx-owner-repository-reads');
const readTables:Readonly<Record<string,ProjectionTable>>={identity:'pgx_identity',account:'pgx_institution_accounts',receipt:'pgx_receipts',grants:'pgx_grants',facts:'pgx_story_facts',story:'pgx_story_runs'};
type ReadBucket={revision:string;rows:Map<string,unknown>;readToken?:TransactionContext};
const versionReaders=new WeakMap<object,ReturnType<ReturnType<typeof getDb>['prepare']>>();
/** Owner-scoped reads. Only independent read-only snapshots may reuse validated
 * records across requests, guarded by native table changesets and DB versions.
 * Action reads remain fresh; the ordinary scope keeps its SQLite counter checks. */
function projectionRead<T>(worldId:string,ownerId:string,query:readonly unknown[],read:()=>T):T {
 const scoped=memoForProjectionOwner(ownerId,readMemo,()=>new WeakMap<object,ReadBucket>());
 if(!scoped)return read();
 if(isReadProjection()){
  const db=getDb(),token=currentTransactionContext();let bucket=scoped.get(db);
  if(!bucket||bucket.readToken!==token){bucket={revision:'read_only_snapshot',readToken:token,rows:new Map()};scoped.set(db,bucket);}
  const key=JSON.stringify([worldId,ownerId,...query]),table=readTables[String(query[0])];
  if(!bucket.rows.has(key))bucket.rows.set(key,table?memoUnchangedProjectionTable(table,key,()=>freezeDecoded(read())):read());return bucket.rows.get(key) as T;
 }
 if(hasActiveTransaction())return read();
 const db=getDb();let stamp=versionReaders.get(db);
 if(!stamp){stamp=db.prepare('SELECT total_changes() AS changed, (SELECT data_version FROM pragma_data_version) AS external_rev, (SELECT schema_version FROM pragma_schema_version) AS schema_rev');versionReaders.set(db,stamp);}
 const state=stamp.get() as {changed:number;external_rev:number;schema_rev:number};
 const revision=JSON.stringify([state.changed,state.external_rev,state.schema_rev]);let bucket=scoped.get(db);
 if(!bucket||bucket.revision!==revision){bucket={revision,rows:new Map()};scoped.set(db,bucket);}
 const key=JSON.stringify([worldId,ownerId,...query]);if(!bucket.rows.has(key))bucket.rows.set(key,read());
 return bucket.rows.get(key) as T;
}

export class PgxStorageError extends Error {
  readonly code:string;
  constructor(code:string) {super(code);this.name='PgxStorageError';this.code=code;}
}
function requireThat(value:unknown,code:string):asserts value {if(!value)throw new PgxStorageError(code);}
function id(value:unknown):value is string {return typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,191}$/.test(value)&&!['constructor','prototype','__proto__'].includes(value);}
function integer(value:unknown):value is number {return Number.isSafeInteger(value)&&Number(value)>=0;}
function ownObject(value:unknown,keys:readonly string[]):value is Row {
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const proto=Object.getPrototypeOf(value),fields=Object.getOwnPropertyDescriptors(value);
  return (proto===Object.prototype||proto===null)&&Reflect.ownKeys(value).length===keys.length&&keys.every(k=>fields[k]&&'value' in fields[k]!&&fields[k]!.enumerable);
}
function parsed<T>(value:unknown,parse:(raw:unknown)=>PgxParseResult<T>):T {
  const result=parse(value);requireThat(result.ok,'invalid_record');return result.value;
}
const decodedSqlRows=new WeakMap<object,{rows:Map<string,unknown>;bytes:number}>();
const decoderIds=new WeakMap<object,number>();let decoderSeq=0;
function freezeDecoded<T>(value:T):T{if(value&&typeof value==='object'){for(const child of Object.values(value))freezeDecoded(child);Object.freeze(value);}return value;}
function body<T>(row:Row|undefined,parse:(raw:unknown)=>PgxParseResult<T>,pairs:readonly [string,string][]):T|undefined {
  if(!row)return undefined;
  let cache:{rows:Map<string,unknown>;bytes:number}|undefined,cacheKey:string|undefined;
  if(isReadProjection()){
    const db=getDb();cache=decodedSqlRows.get(db);if(!cache){cache={rows:new Map(),bytes:0};decodedSqlRows.set(db,cache);}
    let decoder=decoderIds.get(parse);if(decoder===undefined){decoder=++decoderSeq;decoderIds.set(parse,decoder);}
    cacheKey=JSON.stringify([decoder,pairs,row]);if(cache.rows.has(cacheKey))return cache.rows.get(cacheKey) as T;
  }
  try {
    const value=parsed(JSON.parse(String(row.body)),parse) as T&Row;
    for(const [column,key] of pairs)requireThat(row[column]===(typeof value[key]==='boolean'?Number(value[key]):value[key]),'record_corrupt');
    if(cache&&cacheKey&&cacheKey.length<262144){
      const bytes=cacheKey.length*4;
      while(cache.rows.size>=4096||cache.bytes+bytes>16*1024*1024){const oldest=cache.rows.keys().next().value;if(oldest===undefined)break;cache.rows.delete(oldest);cache.bytes-=oldest.length*4;}
      freezeDecoded(value);cache.rows.set(cacheKey,value);cache.bytes+=bytes;
    }
    return value;
  } catch {throw new PgxStorageError('record_corrupt');}
}
const ownerColumns:readonly [string,string][]=[['world_id','worldId'],['owner_id','ownerId'],['version','version']];
const institutionColumns:readonly [string,string][]=[...ownerColumns,['institution_id','institutionId']];
function owner(worldId:string,ownerId:string):void {requireThat(id(worldId)&&id(ownerId),'invalid_owner');}
export function loadIdentity(worldId:string,ownerId:string,institutionId:string):PgxIdentityAggregate|undefined {
  owner(worldId,ownerId);requireThat(id(institutionId),'invalid_institution');
  return projectionRead(worldId,ownerId,['identity',institutionId],()=>body(readProjectionGet('SELECT * FROM pgx_identity WHERE world_id=? AND owner_id=? AND institution_id=?',worldId,ownerId,institutionId) as Row|undefined,parsePgxIdentityAggregate,[...institutionColumns,['revision','revision'],['sealed','sealed']]));
}
export function loadAccount(worldId:string,ownerId:string,institutionId:string):PgxInstitutionAccount|undefined {
  owner(worldId,ownerId);requireThat(id(institutionId),'invalid_institution');
  return projectionRead(worldId,ownerId,['account',institutionId],()=>body(readProjectionGet('SELECT * FROM pgx_institution_accounts WHERE world_id=? AND owner_id=? AND institution_id=?',worldId,ownerId,institutionId) as Row|undefined,parsePgxInstitutionAccount,[...institutionColumns,['revision','revision'],['available','available'],['total','total']]));
}
export function loadReceipt(worldId:string,ownerId:string,receiptId:string):PgxReceipt|undefined {
  owner(worldId,ownerId);requireThat(id(receiptId),'invalid_receipt');
  return projectionRead(worldId,ownerId,['receipt',receiptId],()=>body(readProjectionGet('SELECT * FROM pgx_receipts WHERE world_id=? AND owner_id=? AND id=?',worldId,ownerId,receiptId) as Row|undefined,parsePgxReceipt,[...ownerColumns,['id','id'],['kind','kind'],['target_id','targetId'],['request_id','requestId'],['business_key','businessKey']]));
}
/** Owner-scoped, validated committed outcome lookup; objective receipts are not settlement receipts. */
export function findReceiptByBusinessKey(worldId:string,ownerId:string,businessKey:string):PgxReceipt|undefined {
  owner(worldId,ownerId);requireThat(id(businessKey),'invalid_business_key');
  const row=readProjectionGet('SELECT id FROM pgx_receipts WHERE world_id=? AND owner_id=? AND business_key=?',worldId,ownerId,businessKey) as Row|undefined;
  if(!row)return undefined;
  const receipt=loadReceipt(worldId,ownerId,String(row.id));
  requireThat(receipt&&receipt.businessKey===businessKey,'record_corrupt');return receipt;
}
function grant(row:Row|undefined):PgxGrant|undefined {
  return body(row,parsePgxGrant,[...institutionColumns,['id','id'],['program_id','programId'],['kind','kind'],['status','status'],['revision','revision'],['primary_study','primaryStudy'],['source_receipt_id','sourceReceiptId']]);
}
export function loadGrant(worldId:string,ownerId:string,grantId:string):PgxGrant|undefined {
  owner(worldId,ownerId);requireThat(id(grantId),'invalid_grant');
  return grant(readProjectionGet('SELECT * FROM pgx_grants WHERE world_id=? AND owner_id=? AND id=?',worldId,ownerId,grantId) as Row|undefined);
}
export interface PgxPage<T> {items:readonly T[];nextCursor:string|null}
function pageArgs(cursor:string|null,limit:number):void {requireThat((cursor===null||id(cursor))&&Number.isSafeInteger(limit)&&limit>=1&&limit<=64,'invalid_page');}
export function listActiveGrants(worldId:string,ownerId:string,institutionId:string,cursor:string|null=null,limit=64):PgxPage<PgxGrant> {
  owner(worldId,ownerId);requireThat(id(institutionId),'invalid_institution');pageArgs(cursor,limit);
  const rows=readProjectionAll("SELECT * FROM pgx_grants WHERE world_id=? AND owner_id=? AND institution_id=? AND status='active' AND id>? ORDER BY id LIMIT ?",worldId,ownerId,institutionId,cursor??'',limit+1) as Row[];
  const items=rows.slice(0,limit).map(r=>grant(r)!);return {items,nextCursor:rows.length>limit?items.at(-1)!.id:null};
}
export interface PgxStoredRequest {version:1;worldId:string;ownerId:string;requestId:string;digest:string;receiptId:string}
/** Consumers assembling PgxAccessContext must exhaust this owner-wide page sequence. */
export function listOwnerGrants(worldId:string,ownerId:string,cursor:string|null=null,limit=64):PgxPage<PgxGrant> {
  owner(worldId,ownerId);pageArgs(cursor,limit);
  const result=projectionRead(worldId,ownerId,['grants',cursor,limit],()=>{
  const rows=readProjectionAll("SELECT * FROM pgx_grants WHERE world_id=? AND owner_id=? AND status='active' AND id>? ORDER BY id LIMIT ?",worldId,ownerId,cursor??'',limit+1) as Row[];
  const items=rows.slice(0,limit).map(r=>grant(r)!);return {items,nextCursor:rows.length>limit?items.at(-1)!.id:null};
  });return {items:[...result.items],nextCursor:result.nextCursor};
}
export function findRequest(worldId:string,ownerId:string,requestId:string):PgxStoredRequest|undefined {
  owner(worldId,ownerId);requireThat(/^[A-Za-z0-9_-]{16,80}$/.test(requestId),'invalid_request');
  const row=readProjectionGet('SELECT * FROM pgx_requests WHERE world_id=? AND owner_id=? AND request_id=?',worldId,ownerId,requestId) as Row|undefined;
  if(!row)return undefined;
  requireThat(row.version===1&&typeof row.digest==='string'&&/^[0-9a-f]{64}$/.test(row.digest)&&id(row.receipt_id),'record_corrupt');
  const receipt=loadReceipt(worldId,ownerId,row.receipt_id);
  requireThat(receipt,'record_corrupt');
  if(receipt.requestId===requestId)requireThat(receipt.requestDigest===row.digest,'record_corrupt');
  else {
    const original=readProjectionGet('SELECT digest,receipt_id FROM pgx_requests WHERE world_id=? AND owner_id=? AND request_id=?',worldId,ownerId,receipt.requestId) as Row|undefined;
    requireThat(original?.receipt_id===receipt.id&&original?.digest===receipt.requestDigest,'record_corrupt');
  }
  return {version:1,worldId,ownerId,requestId,digest:row.digest,receiptId:row.receipt_id};
}
/** Input must already pass the action's closed parser. This canonicalizer rejects non-JSON tricks. */
export function pgxRequestDigest(action:unknown):string {
  const seen=new Set<object>();let count=0;
  function canon(value:unknown,depth=0):unknown {
    requireThat(depth<=32&&++count<=4096,'request_too_large');
    if(value===null||typeof value==='boolean'||typeof value==='string')return value;
    if(typeof value==='number'){requireThat(Number.isFinite(value),'invalid_request');return value;}
    requireThat(value&&typeof value==='object'&&!seen.has(value),'invalid_request');seen.add(value);
    let result:unknown;
    const descriptors=Object.getOwnPropertyDescriptors(value);
    if(Array.isArray(value)){
      requireThat(Reflect.ownKeys(value).length===value.length+1,'invalid_request');
      result=Array.from({length:value.length},(_,i)=>{const d=descriptors[String(i)];requireThat(d&&'value'in d,'invalid_request');return canon(d.value,depth+1);});
    } else {
      requireThat(Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null,'invalid_request');
      const entries=Reflect.ownKeys(value).map(k=>{requireThat(typeof k==='string'&&descriptors[k]&&'value'in descriptors[k]!,'invalid_request');return k;}).sort();
      result=Object.fromEntries(entries.map(k=>[k,canon(descriptors[k]!.value,depth+1)]));
    }
    seen.delete(value);return result;
  }
  const text=JSON.stringify(canon(action));requireThat(Buffer.byteLength(text)<=65536,'request_too_large');
  return createHash('sha256').update(text).digest('hex');
}

export const PGX_STORY_KINDS=['lineage_revealed','referral_earned','head_arrived','study_admitted','commission_completed','branch_returned','fortune_clue','fortune_recognized','fortune_revisited','competition_result','incident_participated','chapter_support','homecoming_recorded','craft_completed'] as const;
export interface PgxStoryFact {
  version:1;id:string;worldId:string;ownerId:string;kind:typeof PGX_STORY_KINDS[number];subjectId:string;institutionId:string;
  sourceReceiptId:string;createdAtUtc:number;audience:'self';payload:Readonly<Record<string,string|number|null>>;
}
export interface PgxStoryRun {
  version:1;id:string;worldId:string;ownerId:string;institutionId:string;revision:number;
  state:'recalled'|'lineage_read'|'referred'|'arrived'|'admitted'|'entrusted'|'returned';integrity:'valid'|'sealed';
  originSectId:string|null;entry:'mentor'|'officer'|'public';entrySource:{kind:'mentor_contract'|'formal_sect'|'public_referral';id:string;revision:number|null};
  mentorContractId:string|null;createdAtUtc:number;updatedAtUtc:number;referralTaskReceiptId:string|null;referralReceiptId:string|null;
  arrivalReceiptId:string|null;assessment:{definitionId:string;attempt:number;instanceId:string;status:'active'|'failed'|'won'}|null;
  studyGrantId:string|null;commissionInstanceId:string|null;commissionReceiptId:string|null;returnReceiptId:string|null;
  definitionVersion:1;rewardPolicyId:string;
}
export function pgxStoryRunId(worldId:string,ownerId:string,institutionId:string):string {return 'pgxs_'+createHash('sha256').update(JSON.stringify([worldId,ownerId,institutionId])).digest('hex').slice(0,40);}
export function pgxStoryFactId(f:Pick<PgxStoryFact,'worldId'|'ownerId'|'kind'|'subjectId'|'sourceReceiptId'>):string {return 'pgxf_'+createHash('sha256').update(JSON.stringify([f.worldId,f.ownerId,f.kind,f.subjectId,f.sourceReceiptId])).digest('hex').slice(0,40);}
function asRead<T>(fn:()=>T):PgxParseResult<T>{try{return {ok:true,value:fn()};}catch{return {ok:false,reason:'invalid_story'};}}
export function parsePgxStoryFact(raw:unknown):PgxParseResult<PgxStoryFact> {return asRead(()=>{
  requireThat(ownObject(raw,['version','id','worldId','ownerId','kind','subjectId','institutionId','sourceReceiptId','createdAtUtc','audience','payload']),'invalid_fact');
  requireThat(raw.version===1&&raw.audience==='self'&&PGX_STORY_KINDS.includes(raw.kind as never)&&integer(raw.createdAtUtc),'invalid_fact');
  for(const key of ['id','worldId','ownerId','subjectId','institutionId','sourceReceiptId'])requireThat(id(raw[key]),'invalid_fact');
  const keys:Record<string,string[]>={lineage_revealed:['originSectId','parentId'],referral_earned:['entry','originSectId'],head_arrived:['locationId'],study_admitted:['programId','grantId'],commission_completed:['programId','outcome'],branch_returned:['originSectId','commissionReceiptId'],fortune_clue:['chainId','chapter'],fortune_recognized:['chainId','chapter'],fortune_revisited:['chainId','chapter'],competition_result:['competitionId','representingSectId','result'],incident_participated:['templateId','outcome','ownReceiptId'],chapter_support:['chapter','supportKind','sourceFactId'],homecoming_recorded:['phase','choice','basisReceiptId','basisFactId','npcId','policyVersion'],craft_completed:['recipeId','outputItemKey','count']};
  requireThat(ownObject(raw.payload,keys[String(raw.kind)]!),'invalid_payload');const p=raw.payload;
  for(const [key,value]of Object.entries(p))if(!['chapter','originSectId','representingSectId','basisFactId','outputItemKey','count'].includes(key))requireThat(id(value),'invalid_payload');
  for(const key of ['originSectId','representingSectId','basisFactId'])if(Object.hasOwn(p,key))requireThat(p[key]===null||id(p[key]),'invalid_payload');
  if(raw.kind==='referral_earned')requireThat(['mentor','officer','public'].includes(String(p.entry)),'invalid_payload');
  if(raw.kind==='commission_completed')requireThat(p.outcome==='success','invalid_payload');
  if(String(raw.kind).startsWith('fortune_'))requireThat(['pgx_wuxiang_lamp','pgx_guicang_casket'].includes(String(p.chainId))&&p.chainId===raw.subjectId&&p.chapter===({fortune_clue:'clue',fortune_recognized:'recognition',fortune_revisited:'revisit'} as Record<string,string>)[String(raw.kind)],'invalid_payload');
  if(raw.kind==='competition_result')requireThat(['participant','advanced','winner'].includes(String(p.result)),'invalid_payload');
  if(raw.kind==='incident_participated')requireThat(['success','partial','failure'].includes(String(p.outcome)),'invalid_payload');
  if(raw.kind==='chapter_support')requireThat((p.chapter===4||p.chapter===5)&&raw.subjectId==='ch'+p.chapter&&
    (p.chapter===4?['ch4_origin','ch4_escort','ch4_supply','ch4_hidden']:['ch5_origin','ch5_world','ch5_hidden']).includes(String(p.supportKind)),'invalid_payload');
  if(raw.kind==='craft_completed')requireThat(p.recipeId===raw.subjectId&&typeof p.outputItemKey==='string'&&p.outputItemKey.trim()===p.outputItemKey&&p.outputItemKey.length>0&&p.outputItemKey.length<=120&&!/[\x00-\x1f\x7f]/.test(p.outputItemKey)&&integer(p.count)&&p.count>0,'invalid_payload');
  if(raw.kind==='homecoming_recorded')requireThat(p.policyVersion==='pgx-homecoming-v1'&&
    (p.phase==='sendoff'?p.choice==='sendoff':p.phase==='choice'?['share','reserve'].includes(String(p.choice)):p.phase==='resolved'&&['reconcile','close'].includes(String(p.choice))),'invalid_payload');
  const f=raw as unknown as PgxStoryFact;requireThat(f.id===pgxStoryFactId(f),'invalid_fact_id');
  if(['lineage_revealed','referral_earned','head_arrived','study_admitted','branch_returned','homecoming_recorded'].includes(f.kind))requireThat(f.subjectId===pgxStoryRunId(f.worldId,f.ownerId,f.institutionId),'invalid_story_subject');
  return structuredClone(f);
});}
export function parsePgxStoryRun(raw:unknown):PgxParseResult<PgxStoryRun>{return asRead(()=>{
  requireThat(ownObject(raw,['version','id','worldId','ownerId','institutionId','revision','state','integrity','originSectId','entry','entrySource','mentorContractId','createdAtUtc','updatedAtUtc','referralTaskReceiptId','referralReceiptId','arrivalReceiptId','assessment','studyGrantId','commissionInstanceId','commissionReceiptId','returnReceiptId','definitionVersion','rewardPolicyId']),'invalid_story');
  requireThat(raw.version===1&&raw.definitionVersion===1&&integer(raw.revision)&&integer(raw.createdAtUtc)&&integer(raw.updatedAtUtc)&&raw.updatedAtUtc>=raw.createdAtUtc,'invalid_story');
  for(const key of ['id','worldId','ownerId','institutionId','rewardPolicyId'])requireThat(id(raw[key]),'invalid_story');
  for(const key of ['originSectId','mentorContractId','referralTaskReceiptId','referralReceiptId','arrivalReceiptId','studyGrantId','commissionInstanceId','commissionReceiptId','returnReceiptId'])requireThat(raw[key]===null||id(raw[key]),'invalid_story');
  requireThat(['recalled','lineage_read','referred','arrived','admitted','entrusted','returned'].includes(String(raw.state))&&['valid','sealed'].includes(String(raw.integrity))&&['mentor','officer','public'].includes(String(raw.entry)),'invalid_story');
  requireThat(ownObject(raw.entrySource,['kind','id','revision'])&&['mentor_contract','formal_sect','public_referral'].includes(String(raw.entrySource.kind))&&id(raw.entrySource.id)&&(raw.entrySource.revision===null||integer(raw.entrySource.revision)),'invalid_entry');
  requireThat(raw.entrySource.kind===({mentor:'mentor_contract',officer:'formal_sect',public:'public_referral'} as Record<string,string>)[String(raw.entry)],'invalid_entry');
  if(raw.entry==='mentor')requireThat(raw.mentorContractId===raw.entrySource.id,'invalid_entry');
  else requireThat(raw.mentorContractId===null,'invalid_entry');
  if(raw.assessment!==null)requireThat(ownObject(raw.assessment,['definitionId','attempt','instanceId','status'])&&id(raw.assessment.definitionId)&&id(raw.assessment.instanceId)&&integer(raw.assessment.attempt)&&raw.assessment.attempt>0&&['active','failed','won'].includes(String(raw.assessment.status)),'invalid_assessment');
  const r=raw as unknown as PgxStoryRun;requireThat(r.id===pgxStoryRunId(r.worldId,r.ownerId,r.institutionId),'invalid_story_id');return structuredClone(r);
});}
export function loadStoryRun(worldId:string,ownerId:string,institutionId:string):PgxStoryRun|undefined {
  owner(worldId,ownerId);requireThat(id(institutionId),'invalid_institution');
  return projectionRead(worldId,ownerId,['story',institutionId],()=>body(readProjectionGet('SELECT * FROM pgx_story_runs WHERE world_id=? AND owner_id=? AND institution_id=?',worldId,ownerId,institutionId) as Row|undefined,parsePgxStoryRun,[...institutionColumns,['id','id'],['revision','revision'],['state','state'],['integrity','integrity']]));
}
export function listStoryFacts(worldId:string,ownerId:string,institutionId:string,cursor:string|null=null,limit=64):PgxPage<PgxStoryFact> {
  owner(worldId,ownerId);requireThat(id(institutionId),'invalid_institution');pageArgs(cursor,limit);
  const page=projectionRead(worldId,ownerId,['facts',institutionId,cursor,limit],()=>{
  const rows=readProjectionAll('SELECT * FROM pgx_story_facts WHERE world_id=? AND owner_id=? AND institution_id=? AND id>? ORDER BY id LIMIT ?',worldId,ownerId,institutionId,cursor??'',limit+1) as Row[];
  const items=rows.slice(0,limit).map(r=>body(r,parsePgxStoryFact,[...institutionColumns,['id','id'],['kind','kind'],['subject_id','subjectId'],['source_receipt_id','sourceReceiptId']])!);
  return {items,nextCursor:rows.length>limit?items.at(-1)!.id:null};
  });return {...page,items:[...page.items]};
}

export interface PgxExpectedRevision {institutionId:string;identity:number|null;account?:number|null}
export interface PgxCommitRequest {version:1;worldId:string;ownerId:string;requestId:string;digest:string;aggregateInstitutionId:string|null}
export interface PgxCommitEffects {
  grants:readonly {grant:PgxGrant;expectedRevision:number|null}[];
  entries:readonly PgxAccountEntry[];
  storyRuns:readonly {run:PgxStoryRun;expectedRevision:number|null}[];
  facts:readonly PgxStoryFact[];
}
export type PgxCommitResult={receipt:PgxReceipt;replay:'request'|'business'|false};
/** Throw on rejection so the caller's original transaction rolls back ALL participants. No nested BEGIN. */
export function commitPgxPlan(tx:TransactionContext,expected:readonly PgxExpectedRevision[],request:PgxCommitRequest,rawReceipt:PgxReceipt,effects:PgxCommitEffects):PgxCommitResult {
  assertTransactionContext(tx);
  requireThat(ownObject(request,['version','worldId','ownerId','requestId','digest','aggregateInstitutionId'])&&request.version===1&&/^[0-9a-f]{64}$/.test(request.digest)&&(request.aggregateInstitutionId===null||id(request.aggregateInstitutionId)),'invalid_request');
  owner(request.worldId,request.ownerId);
  const prior=findRequest(request.worldId,request.ownerId,request.requestId);
  if(prior){requireThat(prior.digest===request.digest,'request_conflict');return {receipt:loadReceipt(request.worldId,request.ownerId,prior.receiptId)!,replay:'request'};}
  const receipt=parsed(rawReceipt,parsePgxReceipt);
  requireThat(receipt.worldId===request.worldId&&receipt.ownerId===request.ownerId&&receipt.requestId===request.requestId&&receipt.requestDigest===request.digest,'receipt_mismatch');
  const business=readProjectionGet('SELECT id FROM pgx_receipts WHERE world_id=? AND owner_id=? AND business_key=?',request.worldId,request.ownerId,receipt.businessKey) as Row|undefined;
  if(business){
    const original=loadReceipt(request.worldId,request.ownerId,String(business.id))!;
    requireThat(original.kind===receipt.kind&&original.targetId===receipt.targetId,'business_conflict');
    getDb().prepare('INSERT INTO pgx_requests(world_id,owner_id,request_id,version,digest,receipt_id) VALUES(?,?,?,1,?,?)').run(request.worldId,request.ownerId,request.requestId,request.digest,original.id);
    return {receipt:original,replay:'business'};
  }
  requireThat(Array.isArray(expected)&&expected.length>=1&&expected.length<=8&&new Set(expected.map(e=>e.institutionId)).size===expected.length,'invalid_expected');
  const identities=new Map<string,PgxIdentityAggregate|undefined>();
  for(const e of expected) {
    requireThat(id(e.institutionId)&&(e.identity===null||integer(e.identity))&&(e.account===undefined||e.account===null||integer(e.account)),'invalid_expected');
    const before=loadIdentity(request.worldId,request.ownerId,e.institutionId);
    requireThat(!before?.sealed,'identity_sealed');requireThat((before?.revision??null)===e.identity,'stale');identities.set(e.institutionId,before);
    if(e.account!==undefined)requireThat((loadAccount(request.worldId,request.ownerId,e.institutionId)?.revision??null)===e.account,'stale_account');
  }
  if(request.aggregateInstitutionId!==null) {
    requireThat(identities.has(request.aggregateInstitutionId),'aggregate_missing');
    if(receipt.kind==='identity')requireThat(receipt.targetId===request.aggregateInstitutionId,'receipt_target');
    requireThat(receipt.revisionBefore===(identities.get(request.aggregateInstitutionId)?.revision??0),'receipt_revision');
  } else requireThat(receipt.kind!=='identity','aggregate_missing');
  requireThat(ownObject(effects,['grants','entries','storyRuns','facts'])&&[effects.grants,effects.entries,effects.storyRuns,effects.facts].every(a=>Array.isArray(a)&&a.length<=64),'invalid_effects');
  const checkOwner=(v:{worldId:string;ownerId:string;institutionId:string})=>requireThat(v.worldId===request.worldId&&v.ownerId===request.ownerId&&identities.has(v.institutionId),'effect_owner');
  const grants=effects.grants.map(g=>({...g,grant:parsed(g.grant,parsePgxGrant)}));
  const entries=effects.entries.map(e=>parsed(e,parsePgxAccountEntry));
  const runs=effects.storyRuns.map(r=>({...r,run:parsed(r.run,parsePgxStoryRun)}));
  const facts=effects.facts.map(f=>parsed(f,parsePgxStoryFact));
  for(const value of [...grants.map(g=>g.grant),...entries,...runs.map(r=>r.run),...facts])checkOwner(value);
  const actualRefs=[...grants.map(g=>({kind:'grant',id:g.grant.id})),...entries.map(e=>({kind:'account',id:e.id})),...facts.map(f=>({kind:'story_fact',id:f.id}))];
  requireThat(actualRefs.every(ref=>receipt.effectRefs.some(r=>r.kind===ref.kind&&r.id===ref.id)),'effect_ref_missing');
  requireThat(receipt.effectRefs.filter(r=>r.kind!=='item').every(ref=>actualRefs.some(r=>r.kind===ref.kind&&r.id===ref.id)),'effect_ref_extra');
  for(const eventId of receipt.worldEventIds){
    const event=readProjectionGet('SELECT audience,actor,others_only FROM world_events WHERE id=?',eventId) as Row|undefined;
    requireThat(event,'event_source_missing');
    requireThat(['self','scene','world'].includes(String(event.audience))&&(event.audience!=='self'||event.actor===request.ownerId)&&!(event.others_only===1&&event.actor===request.ownerId),'event_source_private');
  }
  for(const e of expected) {
    const before=identities.get(e.institutionId),next:PgxIdentityAggregate={version:1,worldId:request.worldId,ownerId:request.ownerId,institutionId:e.institutionId,revision:(before?.revision??0)+1,sealed:false};
    parsed(next,parsePgxIdentityAggregate);
    if(!before)getDb().prepare('INSERT INTO pgx_identity(world_id,owner_id,institution_id,version,revision,sealed,body) VALUES(?,?,?,1,?,0,?)').run(next.worldId,next.ownerId,next.institutionId,next.revision,JSON.stringify(next));
    else requireThat(Number(getDb().prepare('UPDATE pgx_identity SET revision=?,body=? WHERE world_id=? AND owner_id=? AND institution_id=? AND revision=? AND sealed=0').run(next.revision,JSON.stringify(next),next.worldId,next.ownerId,next.institutionId,before.revision).changes)===1,'stale');
  }
  getDb().prepare('INSERT INTO pgx_receipts(id,world_id,owner_id,version,kind,target_id,request_id,business_key,body) VALUES(?,?,?,1,?,?,?,?,?)').run(receipt.id,receipt.worldId,receipt.ownerId,receipt.kind,receipt.targetId,receipt.requestId,receipt.businessKey,JSON.stringify(receipt));
  const source=(sourceId:string,kind:string,effectId:string)=>{
    const r=loadReceipt(request.worldId,request.ownerId,sourceId);
    requireThat(r&&r.effectRefs.some(ref=>ref.kind===kind&&ref.id===effectId),'source_invalid');
  };
  for(const {grant:g,expectedRevision} of grants) {
    const old=loadGrant(g.worldId,g.ownerId,g.id);requireThat((old?.revision??null)===expectedRevision&&g.revision===(old?.revision??0)+1,'stale_grant');source(g.sourceReceiptId,'grant',g.id);
    if(old){
      requireThat(old.worldId===g.worldId&&old.ownerId===g.ownerId&&old.institutionId===g.institutionId&&old.programId===g.programId&&old.kind===g.kind&&old.sourceReceiptId===g.sourceReceiptId&&old.issuedAtUtc===g.issuedAtUtc&&old.primaryStudy===g.primaryStudy&&JSON.stringify(old.scopes)===JSON.stringify(g.scopes),'grant_identity_changed');
      requireThat(old.status!=='ended'||g.status==='ended','ended_grant');
    }
    if(!old)getDb().prepare('INSERT INTO pgx_grants(id,world_id,owner_id,institution_id,program_id,kind,version,status,revision,primary_study,source_receipt_id,body) VALUES(?,?,?,?,?,?,1,?,?,?,?,?)').run(g.id,g.worldId,g.ownerId,g.institutionId,g.programId,g.kind,g.status,g.revision,Number(g.primaryStudy),g.sourceReceiptId,JSON.stringify(g));
    else requireThat(Number(getDb().prepare('UPDATE pgx_grants SET status=?,revision=?,primary_study=?,body=? WHERE id=? AND world_id=? AND owner_id=? AND revision=?').run(g.status,g.revision,Number(g.primaryStudy),JSON.stringify(g),g.id,g.worldId,g.ownerId,old.revision).changes)===1,'stale_grant');
  }
  for(const e of entries) {
    requireThat(expected.find(x=>x.institutionId===e.institutionId)?.account!==undefined,'account_revision_required');source(e.sourceReceiptId,'account',e.id);
    const old=loadAccount(e.worldId,e.ownerId,e.institutionId);
    requireThat(e.beforeAvailable===(old?.available??0)&&e.beforeTotal===(old?.total??0),'account_before_mismatch');
    const account:PgxInstitutionAccount={version:1,worldId:e.worldId,ownerId:e.ownerId,institutionId:e.institutionId,revision:(old?.revision??0)+1,available:e.afterAvailable,total:e.afterTotal};parsed(account,parsePgxInstitutionAccount);
    if(!old)getDb().prepare('INSERT INTO pgx_institution_accounts(world_id,owner_id,institution_id,version,revision,available,total,body) VALUES(?,?,?,1,?,?,?,?)').run(account.worldId,account.ownerId,account.institutionId,account.revision,account.available,account.total,JSON.stringify(account));
    else requireThat(Number(getDb().prepare('UPDATE pgx_institution_accounts SET revision=?,available=?,total=?,body=? WHERE world_id=? AND owner_id=? AND institution_id=? AND revision=?').run(account.revision,account.available,account.total,JSON.stringify(account),account.worldId,account.ownerId,account.institutionId,old.revision).changes)===1,'stale_account');
    getDb().prepare('INSERT INTO pgx_account_entries(id,world_id,owner_id,institution_id,version,business_key,source_receipt_id,body) VALUES(?,?,?,?,1,?,?,?)').run(e.id,e.worldId,e.ownerId,e.institutionId,e.businessKey,e.sourceReceiptId,JSON.stringify(e));
  }
  for(const {run:r,expectedRevision}of runs) {
    const old=loadStoryRun(r.worldId,r.ownerId,r.institutionId);requireThat(old?.integrity!=='sealed'&&(old?.revision??null)===expectedRevision&&r.revision===(old?.revision??0)+1,'stale_story');
    for(const sourceId of [r.referralTaskReceiptId,r.referralReceiptId,r.arrivalReceiptId,r.commissionReceiptId,r.returnReceiptId])if(sourceId)requireThat(loadReceipt(r.worldId,r.ownerId,sourceId),'story_source_invalid');
    if(r.studyGrantId)requireThat(loadGrant(r.worldId,r.ownerId,r.studyGrantId)?.institutionId===r.institutionId,'story_grant_invalid');
    if(!old)getDb().prepare('INSERT INTO pgx_story_runs(id,world_id,owner_id,institution_id,version,revision,state,integrity,body) VALUES(?,?,?,?,1,?,?,?,?)').run(r.id,r.worldId,r.ownerId,r.institutionId,r.revision,r.state,r.integrity,JSON.stringify(r));
    else requireThat(Number(getDb().prepare('UPDATE pgx_story_runs SET revision=?,state=?,integrity=?,body=? WHERE id=? AND revision=?').run(r.revision,r.state,r.integrity,JSON.stringify(r),r.id,old.revision).changes)===1,'stale_story');
  }
  for(const f of facts) {
    source(f.sourceReceiptId,'story_fact',f.id);
    getDb().prepare('INSERT INTO pgx_story_facts(id,world_id,owner_id,institution_id,version,kind,subject_id,source_receipt_id,body) VALUES(?,?,?,?,1,?,?,?,?)').run(f.id,f.worldId,f.ownerId,f.institutionId,f.kind,f.subjectId,f.sourceReceiptId,JSON.stringify(f));
  }
  getDb().prepare('INSERT INTO pgx_requests(world_id,owner_id,request_id,version,digest,receipt_id) VALUES(?,?,?,1,?,?)').run(request.worldId,request.ownerId,request.requestId,request.digest,receipt.id);
  return {receipt,replay:false};
}
