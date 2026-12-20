import {memoUnchangedWorldMeta} from '../driver.ts';
import {isReadProjection} from '../driver.ts';
import {readProjectionGet,readProjectionAll} from '../driver.ts';
/** PGX-COMP-STORE-01. Versioned world_meta records; no schema migration or legacy writes.
 * Call only inside the original synchronous world transaction. Player/account/event writes
 * supplied by the host share its token; replay never invokes them again.
 */
import {createHash} from 'node:crypto';import {memoForProjectionOwner} from '../../domain/projection-scope.ts';
import {assertTransactionContext,getDb,type TransactionContext} from '../driver.ts';
import {findRequest,loadReceipt,pgxRequestDigest} from './sect-affiliation-repo.ts';
import {parsePgxReceipt,type PgxReceipt} from '../../domain/sect-affiliation.ts';
import {parseBattleRecord} from '../../domain/battle/session.ts';
import {parseCultivationStage} from '../../domain/cultivation/stage.ts';
import {advanceCompetitionSeason,competitionHour,competitionPhaseAt,divisionForStage,idOk,uint,requireThat,
  validateCompetitionConfig,parseCompetitionRequest,claimCompetitionAward,competitionMatchResult,
  type CompetitionSeason,type CompetitionMatch,type CompetitionPlan,type PgxCompetitionRequest,
  type CompetitionActor,type CompetitionClock,type CompetitionEffect,type CompetitionMatchProof} from '../../domain/sect-competition/index.ts';

export interface CompetitionScope {worldId:string;competitionId:string;seasonId:string}
const prefix='pgx_competition:v1:';const viewReads=Symbol('pgx-competition-view-records');// Only validated bytes are memoized. Every lookup still reads the authoritative SQL value.type ValidatedSeason={text:string;body:string;value:CompetitionSeason};const validatedSeasons=new WeakMap<object,Map<string,ValidatedSeason>>();function freezeValue<T>(value:T):T{if(value&&typeof value==='object'){for(const child of Object.values(value))freezeValue(child);Object.freeze(value);}return value;}
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const key=(kind:string,...ids:(string|number)[])=>prefix+kind+':'+JSON.stringify(ids);
const scope=(s:CompetitionScope)=>{requireThat([s.worldId,s.competitionId,s.seasonId].every(idOk),'invalid_scope');return [s.worldId,s.competitionId,s.seasonId];};
function raw(k:string):string|undefined {return (readProjectionGet('SELECT value FROM world_meta WHERE key=?',k) as {value:string}|undefined)?.value;}
function read<T>(k:string):T|undefined {
  const text=raw(k);if(text===undefined)return;
  try {const envelope=JSON.parse(text);requireThat(envelope.version===1&&typeof envelope.body==='string'&&envelope.body.length<=524288&&hash(envelope.body)===envelope.digest,'corrupt_record');return JSON.parse(envelope.body) as T;}
  catch {throw Error('competition_corrupt:'+k);}
}
function put(tx:TransactionContext,k:string,value:unknown,prior:string|undefined):void {
  assertTransactionContext(tx);const body=JSON.stringify(value);requireThat(body.length<=524288,'competition_record_too_large');
  const text=JSON.stringify({version:1,body,digest:hash(body)});
  if(prior===undefined)getDb().prepare('INSERT INTO world_meta(key,value) VALUES(?,?)').run(k,text);
  else requireThat(Number(getDb().prepare('UPDATE world_meta SET value=? WHERE key=? AND value=?').run(text,k,prior).changes)===1,'competition_stale');
}
function validateSeason(s:CompetitionSeason):void {
  requireThat(s?.version===1&&s.policyVersion==='pgx-tournament-v3','competition_unknown_policy');
  validateCompetitionConfig(s.configSnapshot,s.rewardPolicySnapshot);
  const result=advanceCompetitionSeason(s,s.lastClock);requireThat(result.ok,result.ok?'':result.reason);
  requireThat(s.phase===competitionPhaseAt(s.startWorldHour,s.lastClock)&&[s.rosterLocked,s.awardsPrepared,s.closed].every(x=>typeof x==='boolean'),'competition_invalid_season');
  requireThat(s.rosterSnapshot.length<=27&&new Set(s.rosterSnapshot.map(n=>n.npcId)).size===s.rosterSnapshot.length,'competition_invalid_roster');
  for(const npc of s.rosterSnapshot)requireThat(s.configSnapshot.opponents.some(n=>n.npcId===npc.npcId&&n.divisionId===divisionForStage(npc.stage))&&npc.unit.id===npc.npcId&&npc.unit.side==='enemy','competition_invalid_roster');
  const matchIds=new Set<string>();
  for(const e of s.entries){
    requireThat(idOk(e.ownerId)&&idOk(e.grantId)&&idOk(e.sourceReceiptId)&&idOk(e.qualificationReceiptId)&&uint(e.grantRevision)
      &&e.hostInstitutionId===s.configSnapshot.hostInstitutionId&&divisionForStage(e.registeredStage)===e.divisionId&&!!parseCultivationStage(e.registeredStage)
      &&['registered','withdrawn','promoted_out','permission_ended','cancelled','completed'].includes(e.status)
      &&(e.representative.kind==='independent'||e.representative.kind==='sect'&&idOk(e.representative.sectId))
      &&Array.isArray(e.schedule)&&[0,3].includes(e.schedule.length),'competition_invalid_entry');
    requireThat(new Set(e.schedule.map(p=>p.npcId)).size===e.schedule.length,'competition_duplicate_opponent');
    for(const p of e.schedule){
      requireThat(idOk(p.matchId)&&!matchIds.has(p.matchId)&&uint(p.seed)&&p.seed<=0xffffffff&&typeof p.started==='boolean'
        &&s.rosterSnapshot.some(n=>n.npcId===p.npcId&&divisionForStage(n.stage)===e.divisionId),'competition_invalid_pair');matchIds.add(p.matchId);
      if(p.result)requireThat(p.result.outcome==='not_started'?!p.started&&p.result.realWin===false&&p.result.playedBouts===0
        :p.started&&p.result.matchId===p.matchId&&p.result.ownerId===e.ownerId&&p.result.npcId===p.npcId&&p.result.worldId===s.worldId
          &&p.result.seasonId===s.seasonId&&p.result.competitionId===s.competitionId&&p.result.divisionId===e.divisionId
          &&p.result.seasonNo===s.seasonNo&&p.result.seed===p.seed&&p.result.policyVersion===s.policyVersion,'competition_invalid_result');
    }
  }
  requireThat(Array.isArray(s.awardEntitlements)&&s.awardEntitlements.length<=50&&new Set(s.awardEntitlements.map(a=>a.key)).size===s.awardEntitlements.length,'competition_invalid_awards');
  for(const a of s.awardEntitlements){const entry=s.entries.find(e=>e.ownerId===a.ownerId);requireThat(entry&&s.awardsPrepared&&a.divisionId===entry.divisionId&&typeof a.claimed==='boolean'
    &&a.key===JSON.stringify([s.worldId,s.competitionId,s.seasonNo,a.ownerId,a.awardKind,a.beneficiaryId])
    &&a.sourceMatchIds.every(id=>entry.schedule.some(p=>p.matchId===id&&p.result&&p.result.outcome!=='not_started')),'competition_invalid_award');}
}
export function loadCompetitionSeason(s:CompetitionScope):CompetitionSeason|undefined {  const k=key('season',...scope(s)),text=raw(k);if(text===undefined)return;  return JSON.parse(validatedSeason(s,k,text).body) as CompetitionSeason;}function validatedSeason(s:CompetitionScope,k:string,text:string):ValidatedSeason{  scope(s);  const db=getDb();let cache=validatedSeasons.get(db);if(!cache){cache=new Map();validatedSeasons.set(db,cache);}  const existing=cache.get(k);if(existing?.text===text)return existing;  let value:CompetitionSeason,body:string;  try{const envelope=JSON.parse(text);requireThat(envelope.version===1&&typeof envelope.body==='string'&&envelope.body.length<=524288&&hash(envelope.body)===envelope.digest,'corrupt_record');body=envelope.body;value=JSON.parse(body);}  catch{throw Error('competition_corrupt:'+k);}  try{validateSeason(value);requireThat(value.worldId===s.worldId&&value.competitionId===s.competitionId&&value.seasonId===s.seasonId,'scope_mismatch');}  catch(error){throw Error('competition_corrupt_season:'+String(error));}  if(cache.size>=512)cache.delete(cache.keys().next().value!);  const entry={text,body,value:freezeValue(value)};cache.set(k,entry);return entry;}
/** Historical lookup uses the original policy key; it never guesses/updates a legacy row. */
export function findCompetitionSeason(worldId:string,competitionId:string,seasonNo:number):CompetitionSeason|undefined {
  requireThat(idOk(worldId)&&idOk(competitionId)&&uint(seasonNo),'invalid_scope');
  const seasonId=read<string>(key('identity',worldId,competitionId,seasonNo,'pgx-tournament-v3'));if(seasonId===undefined)return;
  requireThat(idOk(seasonId),'competition_corrupt_identity');const s=loadCompetitionSeason({worldId,competitionId,seasonId});
  requireThat(s?.seasonNo===seasonNo,'competition_corrupt_identity');return s;
}
export function competitionEpochOf(worldId:string,competitionId:string):number|undefined{
  requireThat(idOk(worldId)&&idOk(competitionId),'invalid_scope');return read<number>(key('epoch',worldId,competitionId));
}
/** Validates every original versioned row; never manufactures a season on a read. */
export function listCompetitionSeasons(worldId:string):CompetitionSeason[]{  return listSeasonRows(worldId,false);}/** Immutable row sharing is confined to the current authenticated synchronous projection. */const viewSeasonRows=Symbol('competition-view-season-rows');
export function competitionSeasonsForView(worldId:string,ownerId:string):CompetitionSeason[]{  const scoped=memoForProjectionOwner(ownerId,viewReads,()=>true)===true;  if(scoped&&isReadProjection()){const cache=memoForProjectionOwner(ownerId,viewSeasonRows,()=>new Map<string,CompetitionSeason[]>());if(cache){if(!cache.has(worldId))cache.set(worldId,listSeasonRows(worldId,true));return [...cache.get(worldId)!];}}
  return listSeasonRows(worldId,scoped);}// Fresh SQL bytes are compared, never a row revision or self-reported digest alone.
const seasonBytes=new WeakMap<object,Map<string,{bytes:Buffer;season:ValidatedSeason}>>();
function seasonFromBytes(scopeValue:CompetitionScope,k:string,raw:Uint8Array):ValidatedSeason{
  const bytes=Buffer.from(raw.buffer,raw.byteOffset,raw.byteLength),db=getDb();let cache=seasonBytes.get(db);
  if(!cache){cache=new Map();seasonBytes.set(db,cache);}const prior=cache.get(k);
  if(prior?.bytes.equals(bytes))return prior.season;
  const season=validatedSeason(scopeValue,k,bytes.toString('utf8'));
  // Bounded independently of the original textual validation cache.
  if(bytes.length<=1048576){if(cache.size>=64)cache.delete(cache.keys().next().value!);cache.set(k,{bytes,season});}
  return season;
}
function listSeasonRows(worldId:string,immutable:boolean):CompetitionSeason[]{
  requireThat(idOk(worldId),'invalid_scope');
  if(!immutable)return readSeasonRows(worldId,false);
  return [...memoUnchangedWorldMeta('competition-seasons/'+worldId,()=>Object.freeze(readSeasonRows(worldId,true)))];
}
function readSeasonRows(worldId:string,immutable:boolean):CompetitionSeason[]{
  requireThat(idOk(worldId),'invalid_scope');
  const start=prefix+'season:'+JSON.stringify([worldId]).slice(0,-1)+',';
  const rows=readProjectionAll('SELECT key,CAST(value AS BLOB) AS bytes,typeof(value) AS storage FROM world_meta WHERE key>=? AND key<? ORDER BY key',start,start+'\uffff') as {key:string;bytes:Uint8Array;storage:string}[];
  const result:CompetitionSeason[]=[];
  for(const row of rows){const ids=JSON.parse(row.key.slice((prefix+'season:').length));if(ids[0]!==worldId)continue;
    const identity={worldId:ids[0],competitionId:ids[1],seasonId:ids[2]};    if(row.key!==key('season',...scope(identity))){const original=loadCompetitionSeason(identity);if(original)result.push(original);continue;}    requireThat(row.storage==='text'&&row.bytes instanceof Uint8Array,'competition_invalid_storage');const s=seasonFromBytes(identity,row.key,row.bytes);result.push(immutable?s.value:JSON.parse(s.body) as CompetitionSeason);
  }return result;
}
/** Opening a panel never calls this. Epoch is written only by the enabled scheduler. */
export function ensureCompetitionEpoch(tx:TransactionContext,worldId:string,competitionId:string,epochWorldHour:number):number {
  assertTransactionContext(tx);requireThat(idOk(worldId)&&idOk(competitionId)&&uint(epochWorldHour)&&epochWorldHour%12===0,'invalid_epoch');
  const k=key('epoch',worldId,competitionId),old=read<number>(k);
  if(old!==undefined){requireThat(uint(old)&&old%12===0,'competition_corrupt_epoch');return old;}
  put(tx,k,epochWorldHour,undefined);return epochWorldHour;
}
export function saveCompetitionSeason<T>(tx:TransactionContext,plan:Extract<CompetitionPlan<T>,{ok:true}>):void {
  assertTransactionContext(tx);const s=plan.season;validateSeason(s);const k=key('season',...scope(s)),before=loadCompetitionSeason(s),prior=raw(k);
  if(plan.expectedRevision===-1){
    requireThat(!before&&s.revision===0,'competition_stale');
    const epoch=read<number>(key('epoch',s.worldId,s.competitionId));requireThat(epoch===s.epochWorldHour,'competition_epoch_mismatch');
    const identity=key('identity',s.worldId,s.competitionId,s.seasonNo,s.policyVersion),sid=key('season_id',s.worldId,s.seasonId);
    requireThat(raw(identity)===undefined&&raw(sid)===undefined,'competition_season_conflict');
    put(tx,identity,s.seasonId,undefined);put(tx,sid,s.competitionId,undefined);
  }else{
    requireThat(before&&before.revision===plan.expectedRevision,'competition_stale');
    if(s.revision===before.revision){requireThat(equal(s,before),'competition_revision_unchanged');return;}
    requireThat(s.revision===before.revision+1,'competition_revision_gap');
    for(const field of ['seasonNo','epochWorldHour','startWorldHour','seed','configSnapshot','rewardPolicySnapshot'] as const)requireThat(equal(s[field],before[field]),'competition_snapshot_changed');
    requireThat(competitionHour(s.lastClock)>=competitionHour(before.lastClock)&&s.lastClock.tick>=before.lastClock.tick,'clock_rollback');
    requireThat(!before.rosterLocked||s.rosterLocked&&equal(s.rosterSnapshot,before.rosterSnapshot),'competition_roster_changed');
    requireThat(!before.closed||s.closed,'competition_reopened');requireThat(!before.awardsPrepared||s.awardsPrepared,'competition_awards_reset');
    if(before.awardsPrepared)requireThat(equal(s.awardEntitlements.map(a=>({...a,claimed:false})),before.awardEntitlements.map(a=>({...a,claimed:false})))
      &&before.awardEntitlements.every((a,i)=>!a.claimed||s.awardEntitlements[i]?.claimed),'competition_awards_changed');
    for(const e of before.entries){const next=s.entries.find(n=>n.ownerId===e.ownerId);requireThat(next&&next.revision>=e.revision&&next.revision<=e.revision+1,'competition_entry_revision');
      for(const field of ['registeredStage','divisionId','representative','hostInstitutionId','grantId','grantRevision','sourceReceiptId','qualificationReceiptId','requestId','registeredWorldHour'] as const)requireThat(equal(next[field],e[field]),'competition_entry_changed');
      for(const row of e.schedule){const n=next.schedule.find(p=>p.matchId===row.matchId);requireThat(n&&n.npcId===row.npcId&&n.seed===row.seed&&(!row.started||n.started)&&(!row.result||equal(n.result,row.result)),'competition_pair_changed');}
    }
  }
  for(const e of s.entries){
    const activeKey=key('active',s.worldId,e.ownerId),active=read<CompetitionScope>(activeKey),activeRaw=raw(activeKey);
    if(e.status==='registered') {requireThat(!active||equal(active,{worldId:s.worldId,competitionId:s.competitionId,seasonId:s.seasonId}),'competition_other_active');
      if(!active)put(tx,activeKey,{worldId:s.worldId,competitionId:s.competitionId,seasonId:s.seasonId},undefined);
    }else if(active&&equal(active,{worldId:s.worldId,competitionId:s.competitionId,seasonId:s.seasonId}))getDb().prepare('DELETE FROM world_meta WHERE key=? AND value=?').run(activeKey,activeRaw!);
  }
  put(tx,k,s,prior);
}
function validateMatch(m:CompetitionMatch,s:CompetitionSeason):void {
  const e=s.entries.find(e=>e.ownerId===m.ownerId),p=e?.schedule.find(p=>p.matchId===m.matchId),npc=s.rosterSnapshot.find(n=>n.npcId===m.npcId);
  const battle=structuredClone(m.battle);delete battle.ended;
  requireThat(m.version===1&&m.policyVersion===s.policyVersion&&m.worldId===s.worldId&&m.competitionId===s.competitionId&&m.seasonId===s.seasonId&&m.seasonNo===s.seasonNo
    &&p?.started&&p.seed===m.seed&&p.npcId===m.npcId&&e?.divisionId===m.divisionId&&npc
    &&uint(m.revision)&&uint(m.bout)&&m.bout>=1&&m.bout<=3&&m.deadlineHour===s.startWorldHour+252
    &&m.player.id===m.ownerId&&m.enemy.id===m.npcId&&m.battle.player.id===m.ownerId&&m.battle.enemy.id===m.npcId
    &&parseBattleRecord({v:1,id:m.matchId,kind:'ch3_tournament',meta:{},startedAt:0,lastAt:0,state:battle,restore:m.restore})
    &&Array.isArray(m.ends)&&m.ends.length<=3&&m.ends.every(end=>['player_won','player_lost','round_limit','player_fled','enemy_fled'].includes(end))
    &&typeof m.finished==='boolean'&&(m.finished?['played','withdrawn','expired','feature_off','incompatible'].includes(m.finishReason!):m.finishReason===null)
    &&(m.finished||!m.battle.ended)&&Number.isFinite(m.restore.hp)&&m.restore.hp>0&&m.restore.hp<=m.player.hpMax&&uint(m.restore.mp)&&m.restore.mp<=m.player.mpMax,'competition_invalid_match');
}
export function loadCompetitionMatch(s:CompetitionScope,ownerId:string,matchId:string):CompetitionMatch|undefined {
  requireThat(idOk(ownerId)&&idOk(matchId),'invalid_match_scope');const season=loadCompetitionSeason(s);requireThat(season,'competition_season_missing');
  const m=read<CompetitionMatch>(key('match',...scope(s),ownerId,matchId));if(m){validateMatch(m,season);requireThat(m.ownerId===ownerId&&m.matchId===matchId,'competition_match_scope');}return m;
}
export function saveCompetitionMatch(tx:TransactionContext,s:CompetitionSeason,m:CompetitionMatch,expectedRevision:number|null):void {
  assertTransactionContext(tx);validateMatch(m,s);const k=key('match',...scope(s),m.ownerId,m.matchId),old=read<CompetitionMatch>(k),prior=raw(k);
  requireThat((old?.revision??null)===expectedRevision&&m.revision===(old?old.revision+1:0),'competition_match_stale');
  if(old){validateMatch(old,s);requireThat(!old.finished,'competition_match_finished');
    for(const field of ['worldId','competitionId','seasonId','seasonNo','ownerId','npcId','divisionId','matchId','seed','policyVersion','restore','deadlineHour','contentSnapshot'] as const)requireThat(equal(m[field],old[field]),'competition_match_identity_changed');
    for(const side of ['player','enemy'] as const){const immutable=(u:CompetitionMatch['player'])=>{const {items,...other}=u;return other;};requireThat(equal(immutable(m[side]),immutable(old[side])),'competition_unit_changed');
      requireThat(Object.entries(m[side].items).every(([id,n])=>uint(n)&&n<=(old[side].items[id]??0)),'competition_inventory_increased');}
    requireThat(m.ends.length>=old.ends.length&&old.ends.every((end,i)=>m.ends[i]===end),'competition_ends_changed');
  }
  put(tx,k,m,prior);
}
export function findCompetitionRequest(s:CompetitionScope,ownerId:string,request:PgxCompetitionRequest):PgxReceipt|undefined {
  scope(s);requireThat(idOk(ownerId)&&parseCompetitionRequest(request)&&request.competitionId===s.competitionId&&request.seasonId===s.seasonId,'invalid_request');
  const stored=findRequest(s.worldId,ownerId,request.requestId);if(!stored)return;
  requireThat(stored.digest===pgxRequestDigest({type:'pgx',pgx:request}),'request_conflict');
  const receipt=loadReceipt(s.worldId,ownerId,stored.receiptId);requireThat(receipt?.kind==='competition'&&receipt.targetId===s.seasonId,'competition_receipt_binding');return receipt;
}
export interface CompetitionMutation {
  ownerId:string;request:PgxCompetitionRequest;receiptId:string;nowUtc:number;
  plan:Extract<CompetitionPlan<unknown>,{ok:true}>;
  match?:{value:CompetitionMatch;expectedRevision:number|null};
  /** Opaque engine proof is required when attaching a newly completed real pair. */
  proof?:CompetitionMatchProof;
  /** Mandatory for command consumption/HPMP restore. Uses the SAME world transaction. */
  participants?:(tx:TransactionContext)=>void;
}
export function commitCompetitionMutation(tx:TransactionContext,input:CompetitionMutation):{receipt:PgxReceipt;replay:boolean} {
  assertTransactionContext(tx);const s=input.plan.season,r=input.request,prior=findCompetitionRequest(s,input.ownerId,r);if(prior)return{receipt:prior,replay:true};
  requireThat(r.op!=='claim','competition_use_claim_commit');requireThat(idOk(input.receiptId)&&uint(input.nowUtc),'invalid_receipt');
  const before=loadCompetitionSeason(s);requireThat(before,'competition_season_missing');
  const oldEntry=before.entries.find(e=>e.ownerId===input.ownerId),newEntry=s.entries.find(e=>e.ownerId===input.ownerId);
  const oldMatch=input.match?loadCompetitionMatch(before,input.ownerId,input.match.value.matchId):undefined;
  requireThat(r.expectedRevision===(r.op==='register'?before.revision:r.op==='battle_cmd'||r.op==='recover_exit'?oldMatch?.revision:oldEntry?.revision),'competition_request_revision');
  for(const row of newEntry?.schedule??[])if(row.result&&row.result.outcome!=='not_started'&&!oldEntry?.schedule.find(p=>p.matchId===row.matchId)?.result){
    const result=input.proof&&competitionMatchResult(input.proof);requireThat(result&&equal(result,row.result)&&input.match?.value.finished&&input.match.value.matchId===row.matchId,'competition_untrusted_result');
  }
  if(input.match){requireThat(input.match.value.ownerId===input.ownerId,'competition_match_scope');
    if(oldMatch)requireThat(input.participants,'competition_participants_required');
  }
  saveCompetitionSeason(tx,input.plan);
  if(input.match)saveCompetitionMatch(tx,s,input.match.value,input.match.expectedRevision);
  input.participants?.(tx);
  const digest=pgxRequestDigest({type:'pgx',pgx:r}),revisionBefore=r.expectedRevision;
  const receipt:PgxReceipt={version:1,id:input.receiptId,worldId:s.worldId,ownerId:input.ownerId,kind:'competition',targetId:s.seasonId,
    requestId:r.requestId,requestDigest:digest,revisionBefore,revisionAfter:revisionBefore+1,businessKey:'pgxcm_'+hash(JSON.stringify([s.worldId,s.seasonId,input.ownerId,r.requestId])).slice(0,40),
    committedAtUtc:input.nowUtc,worldEventIds:[],effectRefs:[]};
  storeReceipt(tx,receipt);return{receipt,replay:false};
}
function storeReceipt(tx:TransactionContext,r:PgxReceipt):void {
  assertTransactionContext(tx);requireThat(parsePgxReceipt(r).ok,'invalid_receipt');
  const prior=findRequest(r.worldId,r.ownerId,r.requestId);
  if(prior){requireThat(prior.digest===r.requestDigest&&prior.receiptId===r.id&&equal(loadReceipt(r.worldId,r.ownerId,r.id),r),'competition_participant_receipt_conflict');return;}
  getDb().prepare('INSERT INTO pgx_receipts(id,world_id,owner_id,version,kind,target_id,request_id,business_key,body) VALUES(?,?,?,1,?,?,?,?,?)').run(r.id,r.worldId,r.ownerId,r.kind,r.targetId,r.requestId,r.businessKey,JSON.stringify(r));
  getDb().prepare('INSERT INTO pgx_requests(world_id,owner_id,request_id,version,digest,receipt_id) VALUES(?,?,?,1,?,?)').run(r.worldId,r.ownerId,r.requestId,r.requestDigest,r.id);
}
export interface CompetitionClaimInput {scope:CompetitionScope;actor:CompetitionActor;request:Extract<PgxCompetitionRequest,{op:'claim'}>;clock:CompetitionClock;nowUtc:number;receiptId:string;
  /** Host applies exactly these rule effects (wallet, host account, representative honor,
   * precise grants and source events) in the same transaction. No client effects accepted. */
  participants:(tx:TransactionContext,effects:readonly CompetitionEffect[],receipt:PgxReceipt)=>PgxReceipt|void}
export function commitCompetitionClaim(tx:TransactionContext,i:CompetitionClaimInput):{receipt:PgxReceipt;replay:boolean} {
  assertTransactionContext(tx);const owner=i.actor.access.ownerId;requireThat(i.actor.access.worldId===i.scope.worldId,'scope_mismatch');
  const prior=findCompetitionRequest(i.scope,owner,i.request);if(prior)return{receipt:prior,replay:true};
  const s=loadCompetitionSeason(i.scope);requireThat(s,'competition_season_missing');
  const firstClears=read<string[]>(key('first_clears',s.worldId,owner))??[],qualifications=read<string[]>(key('qualifications',s.worldId,owner))??[];
  requireThat(Array.isArray(firstClears)&&Array.isArray(qualifications)&&firstClears.every(x=>typeof x==='string')&&qualifications.every(x=>typeof x==='string'),'competition_corrupt_history');
  const p=claimCompetitionAward(s,i.clock,i.actor,i.request,{firstClears:new Set(firstClears),qualifications:new Set(qualifications)});requireThat(p.ok,p.ok?'':p.reason);
  const award=p.season.awardEntitlements.find(a=>a.ownerId===owner&&a.awardKind===i.request.awardKind)!;
  const bk='pgxca_'+hash(award.key).slice(0,40),existing=readProjectionGet('SELECT id FROM pgx_receipts WHERE world_id=? AND owner_id=? AND business_key=?',s.worldId,owner,bk) as {id:string}|undefined;
  if(existing){const receipt=loadReceipt(s.worldId,owner,existing.id)!;getDb().prepare('INSERT INTO pgx_requests(world_id,owner_id,request_id,version,digest,receipt_id) VALUES(?,?,?,1,?,?)').run(s.worldId,owner,i.request.requestId,pgxRequestDigest({type:'pgx',pgx:i.request}),receipt.id);return{receipt,replay:true};}
  requireThat(!award.claimed||p.season.revision===s.revision+1,'competition_claim_without_receipt');
  const receipt:PgxReceipt={version:1,id:i.receiptId,worldId:s.worldId,ownerId:owner,kind:'competition',targetId:s.seasonId,requestId:i.request.requestId,
    requestDigest:pgxRequestDigest({type:'pgx',pgx:i.request}),revisionBefore:i.request.expectedRevision,revisionAfter:i.request.expectedRevision+1,
    businessKey:bk,committedAtUtc:i.nowUtc,worldEventIds:[],effectRefs:[]};
  requireThat(parsePgxReceipt(receipt).ok&&typeof i.participants==='function','invalid_claim_commit');
  saveCompetitionSeason(tx,p);const committed=i.participants(tx,p.value.effects,structuredClone(receipt))??receipt;
  for(const field of ['version','id','worldId','ownerId','kind','targetId','requestId','requestDigest','revisionBefore','revisionAfter','businessKey','committedAtUtc'] as const)requireThat(equal(committed[field],receipt[field]),'competition_participant_receipt_conflict');
  requireThat(parsePgxReceipt(committed).ok,'invalid_participant_receipt');
  for(const effect of p.value.effects){
    const k=effect.kind==='first_clear'?key('first_clears',s.worldId,owner):effect.kind==='qualification'?key('qualifications',s.worldId,owner):null;if(!k)continue;
    const list=read<string[]>(k)??[],v=effect.kind==='first_clear'?effect.businessKey:effect.kind==='qualification'?JSON.stringify([owner,effect.qualification.institutionId,effect.qualification.programId]):'';
    requireThat(list.length<256&&!list.includes(v),'competition_history_conflict');put(tx,k,[...list,v],raw(k));
  }
  storeReceipt(tx,committed);return{receipt:committed,replay:p.value.replay};
}
