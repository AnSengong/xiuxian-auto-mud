/** PGX-FORTUNE-STORE-01. No HTTP/Runtime entry; caller owns the original synchronous world transaction. */
import {getDb,assertTransactionContext,type TransactionContext} from '../driver.ts';
import {isFortunePlan,fortuneBusinessKey,fortuneId,emptyFortuneOwner,parseFortuneOwner,parseFortuneSource,parseFortuneDraw,parseFortuneChain,parseFortuneTrial,
  type FortunePlan,type FortuneOwner,type FortuneSource,type FortuneDraw,type FortuneChain,type FortuneTrial,type FortuneSnapshot} from '../../domain/hidden-fortune.ts';
import {parsePgxReceipt,type PgxReceipt,type PgxParseResult,type PgxGrant} from '../../domain/sect-affiliation.ts';
import {findRequest,loadReceipt,loadIdentity,loadGrant,parsePgxStoryFact,commitPgxPlan,pgxStoryFactId,type PgxStoryFact,type PgxCommitEffects,type PgxExpectedRevision} from './sect-affiliation-repo.ts';
import {loadPlayerById,savePlayerPreservingPresence} from './player-repo.ts';
import {addItem,removeItem,itemCount} from '../../domain/store.ts';
import {staminaOf,spendStamina} from '../../domain/stamina.ts';
import type {Player} from '../../domain/types.ts';
export type FortuneStoredRead<T>={status:'valid';value:T}|{status:'recovery_only';reason:string;raw:unknown}|{status:'missing'};
export interface FortuneCommitInput {requestDigest:string;receipt:PgxReceipt;plan:FortunePlan;itemNames:Readonly<Record<string,string>>}
export interface FortuneCommitResult {receipt:PgxReceipt;replay:'request'|'source'|false;player:Player|null}

type Row=Record<string,unknown>;
function demand(value:unknown,code:string):asserts value {if(!value)throw Error(code);}
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,191}$/.test(s);
const uint=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
function scope(worldId:string,ownerId:string){demand(id(worldId)&&id(ownerId),'invalid_owner');}
function parsed<T>(r:PgxParseResult<T>):T {demand(r.ok,r.ok?'':r.reason);return r.value;}
function read<T>(row:Row|undefined,parser:(raw:unknown)=>PgxParseResult<T>,columns:readonly [string,string][]):FortuneStoredRead<T>{
  if(!row)return{status:'missing'};let raw:unknown=row.body;
  try{raw=JSON.parse(String(row.body));const r=parser(raw);if(!r.ok)return{status:'recovery_only',reason:r.reason,raw};
    for(const [column,key]of columns)demand(row[column]===(r.value as Row)[key],'column_mismatch');return{status:'valid',value:r.value};
  }catch{return{status:'recovery_only',reason:'record_corrupt',raw};}
}
const common:readonly [string,string][]=[['world_id','worldId'],['owner_id','ownerId'],['version','version']];
function must<T>(r:FortuneStoredRead<T>):T|undefined {demand(r.status!=='recovery_only',r.status==='recovery_only'?'recovery_only:'+r.reason:'');return r.status==='valid'?r.value:undefined;}
export function readFortuneOwner(worldId:string,ownerId:string):FortuneStoredRead<FortuneOwner>{scope(worldId,ownerId);return read(getDb().prepare('SELECT * FROM pgx_fortune_owners WHERE world_id=? AND owner_id=?').get(worldId,ownerId) as Row|undefined,parseFortuneOwner,[...common,['revision','revision'],['active_chain_id','activeChainId'],['day_high_water','dayHighWater'],['last_observed_utc','lastObservedUtc']]);}
export function findFortuneRequest(worldId:string,ownerId:string,requestId:string,digest:string):PgxReceipt|undefined {
  const req=findRequest(worldId,ownerId,requestId);if(!req)return undefined;demand(req.digest===digest,'request_conflict');return loadReceipt(worldId,ownerId,req.receiptId);
}
export function readSourceReceipt(worldId:string,ownerId:string,sourceKey:string):FortuneStoredRead<FortuneSource>{
  scope(worldId,ownerId);demand(id(sourceKey),'invalid_source');return read(getDb().prepare('SELECT * FROM pgx_fortune_sources WHERE world_id=? AND owner_id=? AND source_key=?').get(worldId,ownerId,sourceKey) as Row|undefined,parseFortuneSource,[...common,['source_key','sourceKey'],['kind','kind'],['source_receipt_id','sourceReceiptId']]);
}
export function listFortuneDraws(worldId:string,ownerId:string,dayBucket:number):readonly FortuneDraw[]{
  scope(worldId,ownerId);demand(uint(dayBucket),'invalid_day');return (getDb().prepare('SELECT * FROM pgx_fortune_draws WHERE world_id=? AND owner_id=? AND day_bucket=? ORDER BY ordinal').all(worldId,ownerId,dayBucket) as Row[]).map(row=>must(read({...row,version:1},parseFortuneDraw,[...common,['day_bucket','dayBucket'],['ordinal','ordinal'],['source_key','sourceKey'],['rule_version','ruleVersion'],['result','result'],['chain_id','chainId'],['receipt_id','receiptId']]))!);
}
export function readFortuneChain(worldId:string,ownerId:string,chainId:string):FortuneStoredRead<FortuneChain>{
  scope(worldId,ownerId);demand(id(chainId),'invalid_chain');const out=read(getDb().prepare('SELECT * FROM pgx_fortune_chains WHERE world_id=? AND owner_id=? AND chain_id=?').get(worldId,ownerId,chainId) as Row|undefined,parseFortuneChain,[...common,['chain_id','chainId'],['revision','revision'],['phase','phase'],['content_version','contentVersion'],['source_key','sourceKey'],['active_trial_id','activeTrialId'],['recognized_receipt_id','recognizedReceiptId']]);
  if(out.status==='valid')try{
    const c=out.value,source=must(readSourceReceipt(worldId,ownerId,c.sourceKey));demand(source,'source_missing');const sourceReceipt=loadReceipt(worldId,ownerId,source.sourceReceiptId);demand(sourceReceipt&&sourceReceipt.effectRefs.some(e=>e.kind==='story_fact'&&e.id===c.knownFactId),'clue_fact_missing');
    const factRow=getDb().prepare('SELECT body FROM pgx_story_facts WHERE world_id=? AND owner_id=? AND id=? AND source_receipt_id=?').get(worldId,ownerId,c.knownFactId,source.sourceReceiptId) as Row|undefined;
    demand(factRow,'clue_fact_missing');const fact=parsed(parsePgxStoryFact(JSON.parse(String(factRow.body))));demand(fact.kind==='fortune_clue'&&fact.subjectId===c.chainId,'clue_fact_mismatch');
    const row=getDb().prepare('SELECT * FROM pgx_fortune_draws WHERE world_id=? AND owner_id=? AND source_key=?').get(worldId,ownerId,c.sourceKey) as Row|undefined;
    const d=row?parsed(parseFortuneDraw(JSON.parse(String(row.body)))):undefined;demand(d?.result==='hit'&&d.chainId===c.chainId&&d.trialSeed===c.trialSeed&&d.contentVersions[c.chainId]===c.contentVersion,'draw_binding');
    if(c.recognizedReceiptId){const receipt=loadReceipt(worldId,ownerId,c.recognizedReceiptId);demand(receipt?.kind==='fortune'&&receipt.targetId===c.chainId&&receipt.businessKey===fortuneId('pgxfr',worldId,ownerId,c.chainId,'recognition-v1'),'recognition_missing');}
  }catch{return{status:'recovery_only',reason:'chain_source_corrupt',raw:out.value};}return out;
}
export function readFortuneTrial(worldId:string,ownerId:string,trialId:string):FortuneStoredRead<FortuneTrial>{
  scope(worldId,ownerId);demand(id(trialId),'invalid_trial');const row=getDb().prepare('SELECT * FROM pgx_fortune_trials WHERE world_id=? AND owner_id=? AND trial_id=?').get(worldId,ownerId,trialId) as Row|undefined;
  const seal={worldId,ownerId,entryReceiptId:String(row?.entry_receipt_id),snapshotHash:String(row?.snapshot_hash)};
  const out=read(row,r=>parseFortuneTrial(r,seal),[...common,['trial_id','trialId'],['chain_id','chainId'],['attempt_no','attemptNo'],['revision','revision'],['instance_version','instanceVersion'],['status','status']]);
  if(out.status==='valid')try{
    const r=loadReceipt(worldId,ownerId,seal.entryReceiptId);demand(r?.kind==='fortune'&&r.targetId===out.value.chainId,'entry_receipt_missing');
    if(out.value.resultReceiptId){const result=loadReceipt(worldId,ownerId,out.value.resultReceiptId);demand(result?.kind==='fortune'&&result.targetId===out.value.chainId,'result_receipt_missing');}
  }catch{return{status:'recovery_only',reason:'trial_source_corrupt',raw:out.value};}return out;
}
export function readFortuneSnapshot(worldId:string,ownerId:string,nowUtc:number):FortuneSnapshot {
  const owner=must(readFortuneOwner(worldId,ownerId))??emptyFortuneOwner(worldId,ownerId,nowUtc);
  const ids=getDb().prepare('SELECT chain_id FROM pgx_fortune_chains WHERE world_id=? AND owner_id=? ORDER BY chain_id').all(worldId,ownerId) as Row[];
  const chains=ids.map(r=>must(readFortuneChain(worldId,ownerId,String(r.chain_id)))!);demand(chains.length<=2,'invalid_chains');
  const active=chains.find(c=>c.chainId===owner.activeChainId);const trial=active?.activeTrialId?must(readFortuneTrial(worldId,ownerId,active.activeTrialId))??null:null;
  return{owner,chains,trial,drawsToday:listFortuneDraws(worldId,ownerId,Math.floor((nowUtc+28800000)/86400000))};
}
/** Source evidence is produced by original successful action code; never decode it from a client payload. */
function checkSource(source:FortuneSource,receipt:PgxReceipt):void {
  parsed(parseFortuneSource(source));demand(source.worldId===receipt.worldId&&source.ownerId===receipt.ownerId&&source.sourceReceiptId===receipt.id&&source.occurredAtUtc===receipt.committedAtUtc,'source_binding');
  demand(source.worldEventIds.every(e=>receipt.worldEventIds.includes(e)),'source_event_missing');
  for(const eventId of source.worldEventIds){const e=getDb().prepare('SELECT actor,audience,loc,at,kind,others_only FROM world_events WHERE id=?').get(eventId) as Row|undefined;
    demand(e&&e.actor===source.ownerId&&e.loc===source.locationId&&e.at===source.occurredAtUtc&&e.audience==='self'&&e.others_only!==1&&['explore','sys','good'].includes(String(e.kind)),'source_event_invalid');}
  if(source.kind==='incident'){const participation=loadReceipt(source.worldId,source.ownerId,source.participationReceiptId);
    demand(participation?.kind==='incident'&&participation.targetId===source.incidentId&&participation.id!==receipt.id&&participation.committedAtUtc<=source.occurredAtUtc,'participation_source_invalid');}
}
/** Re-read evidence in the original transaction; a plausible reference string is not a fact. */
function checkEvidence(plan:FortunePlan):void {
  for(const ref of plan.evidenceRefs){
    demand(ref.worldId===plan.worldId&&ref.ownerId===plan.ownerId,'evidence_owner');const receipt=loadReceipt(ref.worldId,ref.ownerId,ref.sourceReceiptId);demand(receipt,'evidence_receipt_missing');
    const facts=getDb().prepare('SELECT body FROM pgx_story_facts WHERE world_id=? AND owner_id=? AND source_receipt_id=?').all(ref.worldId,ref.ownerId,ref.sourceReceiptId) as Row[];
    const fact=facts.map(r=>parsed(parsePgxStoryFact(JSON.parse(String(r.body))))).some(f=>(f.id===ref.id||f.subjectId===ref.id)&&receipt.effectRefs.some(e=>e.kind==='story_fact'&&e.id===f.id));
    const sources=getDb().prepare('SELECT body FROM pgx_fortune_sources WHERE world_id=? AND owner_id=? AND source_receipt_id=?').all(ref.worldId,ref.ownerId,ref.sourceReceiptId) as Row[];
    const objective=sources.map(r=>parsed(parseFortuneSource(JSON.parse(String(r.body))))).some(s=>s.kind==='incident'&&s.objectiveId===ref.id&&s.completedOnSite&&s.eventEnabled&&s.sourceReceiptId===receipt.id);
    demand(fact||objective,'evidence_fact_missing');
  }
  if(plan.trial&&(plan.operation==='enter'||plan.operation==='resume')){
    const snapshot=plan.trial.run.snapshot,g=loadGrant(plan.worldId,plan.ownerId,snapshot.grantId);
    demand(g&&g.status==='active'&&g.revision===snapshot.grantRevision&&g.institutionId===snapshot.definition.institutionId&&g.scopes.some(s=>s.capability==='dungeon'&&s.resourceId===snapshot.definition.id),'entry_grant_invalid');
    const source=loadReceipt(plan.worldId,plan.ownerId,g.sourceReceiptId),identity=loadIdentity(plan.worldId,plan.ownerId,g.institutionId);
    demand(identity&&!identity.sealed&&source&&source.effectRefs.some(e=>e.kind==='grant'&&e.id===g.id),'entry_grant_source_invalid');
  }
}
function playerEffects(plan:FortunePlan,names:FortuneCommitInput['itemNames'],at:number):Player|null {
  if(!plan.effects.some(e=>['recognition','trial_delta','return'].includes(e.kind)))return null;
  const player=loadPlayerById(plan.ownerId);demand(player,'player_missing');
  const item=(key:string)=>{demand(Object.hasOwn(names,key)&&typeof names[key]==='string'&&names[key]!.length>0,'item_mapping_missing');return names[key]!;};
  for(const effect of plan.effects){
    if(effect.kind==='recognition')addItem(player,item(effect.bookItemKey),1);
    if(effect.kind==='trial_delta'){
      const {cost,reward}=effect.delta;demand(player.stones>=cost.stones&&staminaOf(player,at)>=cost.stamina&&cost.items.every(x=>itemCount(player,item(x.itemKey))>=x.n),'insufficient_resources');
      player.stones-=cost.stones;spendStamina(player,cost.stamina,at);for(const x of cost.items)demand(removeItem(player,item(x.itemKey),x.n),'insufficient_resources');
      demand(reward.stones===0&&reward.items.length===0,'hidden_node_reward_forbidden');
      if(plan.trial){const u=plan.trial.run.player;player.hp=Math.min(player.hpMax,Math.max(1,u.hp));player.mp=Math.min(player.mpMax,Math.max(0,u.mp));}
    }
    if(effect.kind==='return')player.loc=effect.anchor;
  }
  savePlayerPreservingPresence(player);return player;
}
function saveOwner(plan:FortunePlan,old:FortuneOwner|undefined):void {
  const p=parsed(parseFortuneOwner(plan.owner));demand(p.revision===plan.expectedRevision+1&&(old?.revision??0)===plan.expectedRevision,'stale');
  if(!old)getDb().prepare('INSERT INTO pgx_fortune_owners(world_id,owner_id,version,revision,active_chain_id,day_high_water,last_observed_utc,body) VALUES(?,?,1,?,?,?,?,?)').run(p.worldId,p.ownerId,p.revision,p.activeChainId,p.dayHighWater,p.lastObservedUtc,JSON.stringify(p));
  else demand(Number(getDb().prepare('UPDATE pgx_fortune_owners SET revision=?,active_chain_id=?,day_high_water=?,last_observed_utc=?,body=? WHERE world_id=? AND owner_id=? AND revision=?').run(p.revision,p.activeChainId,p.dayHighWater,p.lastObservedUtc,JSON.stringify(p),p.worldId,p.ownerId,old.revision).changes)===1,'stale');
}
function saveFortuneChain(plan:FortunePlan):void {
  if(!plan.chain)return;const c=parsed(parseFortuneChain(plan.chain)),old=must(readFortuneChain(c.worldId,c.ownerId,c.chainId));
  demand((old?.revision??null)===plan.expectedChainRevision&&c.revision===(old?.revision??0)+1,'stale_chain');
  if(old)demand(c.sourceKey===old.sourceKey&&c.trialSeed===old.trialSeed&&c.contentVersion===old.contentVersion&&c.knownFactId===old.knownFactId&&JSON.stringify(c.definitionSnapshot)===JSON.stringify(old.definitionSnapshot),'chain_identity_changed');
  if(!old)getDb().prepare('INSERT INTO pgx_fortune_chains(world_id,owner_id,chain_id,version,revision,phase,content_version,source_key,active_trial_id,recognized_receipt_id,body) VALUES(?,?,?,1,?,?,?,?,?,?,?)').run(c.worldId,c.ownerId,c.chainId,c.revision,c.phase,c.contentVersion,c.sourceKey,c.activeTrialId,c.recognizedReceiptId,JSON.stringify(c));
  else demand(Number(getDb().prepare('UPDATE pgx_fortune_chains SET revision=?,phase=?,active_trial_id=?,recognized_receipt_id=?,body=? WHERE world_id=? AND owner_id=? AND chain_id=? AND revision=?').run(c.revision,c.phase,c.activeTrialId,c.recognizedReceiptId,JSON.stringify(c),c.worldId,c.ownerId,c.chainId,old.revision).changes)===1,'stale_chain');
}
function saveFortuneTrial(plan:FortunePlan):void {
  if(!plan.trial)return;const t=parsed(parseFortuneTrial(plan.trial,plan.trial.seal)),old=must(readFortuneTrial(t.worldId,t.ownerId,t.trialId));
  demand((old?.revision??null)===plan.expectedTrialRevision&&t.revision===(old?.revision??0)+1,'stale_trial');
  if(old)demand(t.seal.snapshotHash===old.seal.snapshotHash&&t.seal.entryReceiptId===old.seal.entryReceiptId&&t.entryAnchor===old.entryAnchor&&t.attemptNo===old.attemptNo&&t.chainId===old.chainId,'trial_identity_changed');
  if(!old)getDb().prepare('INSERT INTO pgx_fortune_trials(world_id,owner_id,trial_id,version,revision,chain_id,attempt_no,instance_version,status,entry_receipt_id,snapshot_hash,body) VALUES(?,?,?,1,?,?,?,2,?,?,?,?)').run(t.worldId,t.ownerId,t.trialId,t.revision,t.chainId,t.attemptNo,t.status,t.seal.entryReceiptId,t.seal.snapshotHash,JSON.stringify(t));
  else demand(Number(getDb().prepare('UPDATE pgx_fortune_trials SET revision=?,status=?,body=? WHERE world_id=? AND owner_id=? AND trial_id=? AND revision=?').run(t.revision,t.status,JSON.stringify(t),t.worldId,t.ownerId,t.trialId,old.revision).changes)===1,'stale_trial');
}
/** All participant writes use this same token. Throwing asks the caller to roll the original transaction back. */
export function commitFortunePlan(tx:TransactionContext,input:FortuneCommitInput):FortuneCommitResult {
  assertTransactionContext(tx);const p=input.plan,r=input.receipt;scope(r.worldId,r.ownerId);
  const prior=findFortuneRequest(r.worldId,r.ownerId,r.requestId,input.requestDigest);if(prior)return{receipt:prior,replay:'request',player:null};
  demand(isFortunePlan(p),'untrusted_plan');const receipt=parsed(parsePgxReceipt(r));
  demand(receipt.kind==='fortune'&&receipt.worldId===p.worldId&&receipt.ownerId===p.ownerId&&receipt.requestId===p.requestId&&receipt.requestDigest===input.requestDigest&&receipt.revisionBefore===p.expectedRevision&&receipt.revisionAfter===p.owner.revision&&receipt.businessKey===fortuneBusinessKey(p),'receipt_binding');
  demand(receipt.targetId===(p.chain?.chainId??'pgx_fortune'),'receipt_target');
  if(p.source){const existing=must(readSourceReceipt(p.worldId,p.ownerId,p.source.sourceKey));if(existing){const original=loadReceipt(p.worldId,p.ownerId,existing.sourceReceiptId);demand(original,'source_receipt_missing');
      getDb().prepare('INSERT INTO pgx_requests(world_id,owner_id,request_id,version,digest,receipt_id) VALUES(?,?,?,1,?,?)').run(p.worldId,p.ownerId,p.requestId,input.requestDigest,original.id);return{receipt:original,replay:'source',player:null};}
    checkSource(p.source,receipt);}
  const old=must(readFortuneOwner(p.worldId,p.ownerId));demand((old?.revision??0)===p.expectedRevision,'stale');
  if(old)demand(p.owner.dayHighWater>=old.dayHighWater&&p.owner.lastObservedUtc>=old.lastObservedUtc,'clock_rollback');
  if(!p.source)demand(receipt.committedAtUtc===p.owner.lastObservedUtc,'receipt_clock_mismatch');
  checkEvidence(p);
  if(p.chain){const before=must(readFortuneChain(p.worldId,p.ownerId,p.chain.chainId));demand((before?.revision??null)===p.expectedChainRevision,'stale_chain');
    if(p.operation==='claim'){demand(before?.phase==='passed'&&before.activeTrialId,'unproven_success');const trial=must(readFortuneTrial(p.worldId,p.ownerId,before.activeTrialId));demand(trial?.status==='passed'&&trial.run.status==='cleared','unproven_success');}}
  const effects:PgxCommitEffects={grants:[],entries:[],storyRuns:[],facts:[]},institutions=new Set<string>();
  for(const e of p.effects){
    if(e.kind==='fact'){
      const fact:PgxStoryFact={version:1,id:e.id,worldId:p.worldId,ownerId:p.ownerId,kind:e.factKind,subjectId:e.chainId,institutionId:e.institutionId,sourceReceiptId:receipt.id,createdAtUtc:receipt.committedAtUtc,audience:'self',payload:{chainId:e.chainId,chapter:e.chapter}};
      demand(fact.id===pgxStoryFactId(fact),'fact_id_mismatch');effects.facts=[...effects.facts,fact];institutions.add(e.institutionId);
    }else if(e.kind==='recognition'){
      const grant:PgxGrant={version:1,id:fortuneId('pgxfg',p.worldId,p.ownerId,e.chainId,'recognition-v1'),worldId:p.worldId,ownerId:p.ownerId,institutionId:e.institutionId,programId:e.programId,kind:e.grantKind,status:'active',revision:1,sourceReceiptId:receipt.id,issuedAtUtc:receipt.committedAtUtc,endedAtUtc:null,primaryStudy:false,scopes:e.scopes};
      effects.grants=[...effects.grants,{grant,expectedRevision:null}];institutions.add(e.institutionId);
    }
  }
  const expected:PgxExpectedRevision[]=[...institutions].map(institutionId=>({institutionId,identity:loadIdentity(p.worldId,p.ownerId,institutionId)?.revision??null}));
  const refs=[...effects.grants.map(x=>({kind:'grant' as const,id:x.grant.id})),...effects.facts.map(f=>({kind:'story_fact' as const,id:f.id})),...p.effects.filter(e=>e.kind==='recognition').map(e=>({kind:'item' as const,id:e.bookItemKey}))];
  demand(JSON.stringify([...receipt.effectRefs].sort((a,b)=>(a.kind+a.id).localeCompare(b.kind+b.id)))===JSON.stringify(refs.sort((a,b)=>(a.kind+a.id).localeCompare(b.kind+b.id))),'effect_refs_mismatch');
  if(expected.length){const committed=commitPgxPlan(tx,expected,{version:1,worldId:p.worldId,ownerId:p.ownerId,requestId:p.requestId,digest:input.requestDigest,aggregateInstitutionId:null},receipt,effects);demand(committed.replay===false,'business_already_committed');}
  else{
    demand(receipt.effectRefs.length===0,'unexpected_effects');
    getDb().prepare('INSERT INTO pgx_receipts(id,world_id,owner_id,version,kind,target_id,request_id,business_key,body) VALUES(?,?,?,1,?,?,?,?,?)').run(receipt.id,p.worldId,p.ownerId,'fortune',receipt.targetId,p.requestId,receipt.businessKey,JSON.stringify(receipt));
    getDb().prepare('INSERT INTO pgx_requests(world_id,owner_id,request_id,version,digest,receipt_id) VALUES(?,?,?,1,?,?)').run(p.worldId,p.ownerId,p.requestId,input.requestDigest,receipt.id);
  }
  saveOwner(p,old);
  if(p.source){const s=p.source;getDb().prepare('INSERT INTO pgx_fortune_sources(world_id,owner_id,source_key,version,kind,source_receipt_id,body) VALUES(?,?,?,1,?,?,?)').run(s.worldId,s.ownerId,s.sourceKey,s.kind,s.sourceReceiptId,JSON.stringify(s));}
  if(p.draw){const d=parsed(parseFortuneDraw(p.draw));demand(d.receiptId===receipt.id&&d.sourceKey===p.source?.sourceKey,'draw_source_mismatch');
    const priorDraws=listFortuneDraws(p.worldId,p.ownerId,d.dayBucket);demand(d.ordinal===priorDraws.length,'slot_conflict');getDb().prepare('INSERT INTO pgx_fortune_draws(world_id,owner_id,day_bucket,ordinal,rule_version,source_key,result,chain_id,receipt_id,body) VALUES(?,?,?,?,?,?,?,?,?,?)').run(d.worldId,d.ownerId,d.dayBucket,d.ordinal,d.ruleVersion,d.sourceKey,d.result,d.chainId,d.receiptId,JSON.stringify(d));}
  saveFortuneChain(p);saveFortuneTrial(p);const player=playerEffects(p,input.itemNames,receipt.committedAtUtc);
  return{receipt,replay:false,player};
}
export function commitFortuneDraw(tx:TransactionContext,input:FortuneCommitInput):FortuneCommitResult {demand(input.plan.operation==='source','invalid_operation');return commitFortunePlan(tx,input);}
export function commitFortuneRecognition(tx:TransactionContext,input:FortuneCommitInput):FortuneCommitResult {demand(input.plan.operation==='claim','invalid_operation');return commitFortunePlan(tx,input);}
