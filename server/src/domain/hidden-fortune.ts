/** PGX-FORTUNE-RULE-01. Pure plans; original Gateway/Repository owns authority and atomic effects. */
import {createHash} from 'node:crypto';
import {hashSeed} from './store.ts';
import {consumableAbilityId} from './battle/command-id.ts';
import {lifeDayOf} from './npc-life.ts';
import {parseCultivationStage,compareCultivation,type CultivationStage} from './cultivation/stage.ts';
import {parsePgxRequestBase,type PgxRequestBase,type PgxGrant,type PgxParseResult} from './sect-affiliation.ts';
import type {PgxAccessContext} from './sect-permissions.ts';
import {resolvePgxAccess} from './sect-permissions.ts';
import type {Unit,Command} from './battle/types.ts';
import {createAdvancedRealmRun,advanceAdvancedRealm,parseAdvancedRealmRun,validateAdvancedRealm,
  type AdvancedRealmDefinition,type AdvancedRealmRun,type AdvancedEntrySeal,type AdvancedCost,type AdvancedDelta} from './secret-realm/advanced.ts';

export const FORTUNE_RULE_VERSION='pgx-fortune-v1' as const;
export const FORTUNE_CHAIN_IDS=['pgx_guicang_casket','pgx_wuxiang_lamp'] as const;
export type FortuneChainId=typeof FORTUNE_CHAIN_IDS[number];
export type FortunePhase='clue'|'preparing'|'trial'|'failed'|'passed'|'recognized'|'completed'|'paused';
export interface FortuneFlags {pgxEnabled:boolean;fortuneEnabled:boolean}
export interface FortuneOwner {version:1;worldId:string;ownerId:string;revision:number;activeChainId:FortuneChainId|null;dayHighWater:number;lastObservedUtc:number}
export type {FortuneRequest,FortuneAction} from '../shared/post-golden-fortune-request.ts';
import type {FortuneRequest,FortuneAction} from '../shared/post-golden-fortune-request.ts';
interface FortuneSourceBase {version:1;worldId:string;ownerId:string;sourceKey:string;sourceReceiptId:string;locationId:string;occurredAtUtc:number;worldEventIds:readonly number[]}
export type FortuneSource = FortuneSourceBase & (
  {kind:'exploration';action:'explore'|'search';actionId:string;branch:'ordinary'|'chapter';tableSize:number;spentTime:number;spentStamina:number;allowed:boolean}
  | {kind:'incident';incidentId:string;objectiveId:string;completionRevision:number;objectiveKind:'investigate'|'treat'|'revisit';participationReceiptId:string;completedOnSite:boolean;eventEnabled:boolean});
export interface FortuneSourceCatalog {locations:readonly {locationId:string;actions:readonly ('explore'|'search')[]}[];objectives:readonly {objectiveId:string;kind:'investigate'|'treat'|'revisit';locationId:string}[]}
export interface FortuneDraw {version:1;worldId:string;ownerId:string;dayBucket:number;ordinal:number;ruleVersion:typeof FORTUNE_RULE_VERSION;sourceKey:string;requestId:string;receiptId:string;eligibleIds:readonly FortuneChainId[];contentVersions:Readonly<Record<string,string>>;result:'hit'|'miss';chainId:FortuneChainId|null;gateHash:number;pickHash:number;trialSeed:number}
export interface FortuneDefinition {version:1;chainId:FortuneChainId;contentVersion:string;institutionId:string;trialDefinitionId:string;bookItemKey:string;recognitionProgramId:string;recognitionKind:'guest'|'inheritance';recognitionScopes:PgxGrant['scopes'];preparations:readonly {id:string;requiredFactIds:readonly string[];requiredItems:AdvancedCost['items']}[];revisitObjectiveId:string}
export interface FortuneChain {version:1;worldId:string;ownerId:string;chainId:FortuneChainId;contentVersion:string;revision:number;phase:FortunePhase;pausedFrom:'clue'|'preparing'|'failed'|null;sourceKey:string;knownFactId:string;trialSeed:number;attemptNo:number;retryAfterUtc:number;activeTrialId:string|null;recognizedReceiptId:string|null;preparedChoiceId:string|null;definitionSnapshot:FortuneDefinition}
export interface FortuneTrial {version:1;worldId:string;ownerId:string;trialId:string;trialDefinitionId:string;chainId:FortuneChainId;attemptNo:number;revision:number;instanceVersion:2;status:'active'|'suspended'|'passed'|'failed'|'left';seal:AdvancedEntrySeal;run:AdvancedRealmRun;entryAnchor:string;resultReceiptId:string|null}
export interface FortuneSnapshot {owner:FortuneOwner;chains:readonly FortuneChain[];drawsToday:readonly FortuneDraw[];trial:FortuneTrial|null}
export interface FortuneContext {worldId:string;ownerId:string;nowUtc:number;stage:unknown;flags:FortuneFlags;locationId:string;busy:boolean;ordinaryEncounterPending:boolean;ordinaryEncounterTriggered:boolean}
export type FortuneEffect = {kind:'fact';factKind:'fortune_clue'|'fortune_recognized'|'fortune_revisited';chainId:FortuneChainId;chapter:'clue'|'recognition'|'revisit';institutionId:string;id:string}
  | {kind:'recognition';chainId:FortuneChainId;institutionId:string;programId:string;grantKind:'guest'|'inheritance';scopes:PgxGrant['scopes'];bookItemKey:string;businessKey:string}
  | {kind:'trial_delta';delta:AdvancedDelta} | {kind:'return';anchor:string};
export interface FortunePlan {version:1;operation:FortuneRequest['operation'];requestId:string;worldId:string;ownerId:string;expectedRevision:number;owner:FortuneOwner;chain:FortuneChain|null;expectedChainRevision:number|null;trial:FortuneTrial|null;expectedTrialRevision:number|null;source:FortuneSource|null;draw:FortuneDraw|null;evidenceRefs:readonly FortuneFactRef[];effects:readonly FortuneEffect[];outcome:string}
export type FortuneResult={ok:true;plan:FortunePlan}|{ok:false;code:string};

type Obj=Record<string,unknown>;
const uint=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,191}$/.test(x)&&!['constructor','prototype','__proto__'].includes(x);
const chainId=(x:unknown):x is FortuneChainId=>FORTUNE_CHAIN_IDS.includes(x as FortuneChainId);
function demand(x:unknown,code:string):asserts x {if(!x)throw Error(code);}
function object(x:unknown,keys:readonly string[]):x is Obj {
  if(!x||typeof x!=='object'||Array.isArray(x)||![Object.prototype,null].includes(Object.getPrototypeOf(x)))return false;
  const ds=Object.getOwnPropertyDescriptors(x);return Reflect.ownKeys(x).length===keys.length&&keys.every(k=>ds[k]&&'value'in ds[k]!&&ds[k]!.enumerable);
}
function safeJson(x:unknown,depth=0):boolean {
  if(depth>32)return false;if(x===null||typeof x==='string'||typeof x==='boolean')return true;if(typeof x==='number')return Number.isFinite(x);
  if(!x||typeof x!=='object'||(!Array.isArray(x)&&![Object.prototype,null].includes(Object.getPrototypeOf(x))))return false;
  const ds=Object.getOwnPropertyDescriptors(x);return Reflect.ownKeys(x).every(k=>typeof k==='string'&&'value'in ds[k]!&&(k==='length'||safeJson(ds[k]!.value,depth+1)));
}
const hash=(parts:unknown):string=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
export const fortuneId=(prefix:string,...parts:unknown[]):string=>prefix+'_'+hash(parts).slice(0,40);
export const fortuneRecognitionKey=(worldId:string,ownerId:string,c:FortuneChainId):string=>fortuneId('pgxfr',worldId,ownerId,c,'recognition-v1');
const enabled=(flags:FortuneFlags)=>flags.pgxEnabled===true&&flags.fortuneEnabled===true;
const emptyCost=():AdvancedCost=>({stones:0,stamina:0,items:[]});
const after=(v:number):number=>{demand(uint(v)&&uint(v+1),'revision_overflow');return v+1;};
function parse<T>(fn:()=>T):PgxParseResult<T>{try{return{ok:true,value:fn()};}catch(e){return{ok:false,reason:e instanceof Error?e.message:'invalid_record'};}}
const plans=new WeakMap<FortunePlan,string>();
function attempt(fn:()=>FortunePlan):FortuneResult {try{const plan=fn();plans.set(plan,hash(plan));return{ok:true,plan};}catch(e){return{ok:false,code:e instanceof Error?e.message:'invalid_record'};}}
/** Only a current in-process pure plan can commit; JSON/state/winner casts are not authority. */
export function isFortunePlan(plan:FortunePlan):boolean {return safeJson(plan)&&plans.get(plan)===hash(plan);}
export function fortuneBusinessKey(p:FortunePlan):string {return p.source?p.source.sourceKey:p.operation==='claim'&&p.chain?fortuneRecognitionKey(p.worldId,p.ownerId,p.chain.chainId):fortuneId('pgxfop',p.worldId,p.ownerId,p.expectedRevision,p.operation);}
function valid<T>(r:PgxParseResult<T>):T {demand(r.ok,r.ok?'':r.reason);return r.value;}
const scalarScope=(x:{worldId:string;ownerId:string},ctx:{worldId:string;ownerId:string})=>demand(x.worldId===ctx.worldId&&x.ownerId===ctx.ownerId,'owner_mismatch');
function stageAtLeast(raw:unknown,layer:number):boolean {const s=parseCultivationStage(raw);return !!s&&['golden','nascent','spirit'].includes(s.realmId)&&compareCultivation(s,{version:1,realmId:'golden',layer})>=0;}
function itemsValid(x:unknown):x is AdvancedCost['items'] {return Array.isArray(x)&&x.length<=64&&x.every(y=>object(y,['itemKey','n'])&&typeof y.itemKey==='string'&&y.itemKey.length>0&&y.itemKey.length<=100&&uint(y.n)&&y.n>0)&&new Set(x.map(y=>y.itemKey)).size===x.length;}
function available(a:AdvancedCost,b:AdvancedCost):boolean {return uint(a.stones)&&uint(a.stamina)&&itemsValid(a.items)&&a.stones>=b.stones&&a.stamina>=b.stamina&&b.items.every(x=>(a.items.find(y=>y.itemKey===x.itemKey)?.n??0)>=x.n);}

export function parseFortuneRequest(raw:unknown):PgxParseResult<FortuneRequest>{return parse(()=>{
  demand(object(raw,['version','requestId','expectedRevision','kind','operation','chainId','trialId','nodeId','choiceId']),'invalid_request');
  const base=valid(parsePgxRequestBase({version:raw.version,requestId:raw.requestId,expectedRevision:raw.expectedRevision}));
  demand(raw.kind==='fortune'&&typeof raw.operation==='string'&&['source','accept','pause','resume','prepare','enter','leave','claim','revisit','step'].includes(raw.operation),'invalid_operation');
  for(const k of ['trialId','nodeId','choiceId'])demand(raw[k]===null||id(raw[k]),'invalid_request');
  if(raw.operation==='source')demand(raw.chainId===null&&raw.trialId===null&&raw.nodeId===null&&raw.choiceId===null,'invalid_source_request');
  else{
    demand(chainId(raw.chainId),'invalid_chain');
    if(raw.operation==='step')demand(id(raw.trialId)&&id(raw.nodeId),'invalid_step');
    else {demand(raw.nodeId===null,'unexpected_node');demand(raw.operation==='prepare'?id(raw.choiceId):raw.choiceId===null,'unexpected_choice');
      if(['accept','pause','prepare','enter','revisit'].includes(raw.operation))demand(raw.trialId===null,'unexpected_trial');
      if(['leave','claim'].includes(raw.operation))demand(id(raw.trialId),'trial_required');}
  }
  return {...base,kind:'fortune',operation:raw.operation,chainId:raw.chainId,trialId:raw.trialId,nodeId:raw.nodeId,choiceId:raw.choiceId} as FortuneRequest;
});}
export function parseFortuneAction(raw:unknown):PgxParseResult<FortuneAction>{return parse(()=>{
  demand(safeJson(raw)&&raw&&typeof raw==='object','invalid_action');const a=raw as Obj,r=valid(parseFortuneRequest(a.pgx));
  if(a.type==='explore'||a.type==='search')demand(object(a,['type','pgx'])&&r.operation==='source','outer_action_mismatch');
  else if(a.type==='pgx')demand(object(a,['type','pgx'])&&!['source','step'].includes(r.operation),'outer_action_mismatch');
  else if(a.type==='use')demand(object(a,['type','name','pgx'])&&r.operation==='step'&&r.choiceId===null&&typeof a.name==='string'&&a.name.length<=100,'outer_action_mismatch');
  else if(a.type==='secret_step')demand((object(a,['type','id','name','pgx'])||object(a,['type','id','name','text','pgx']))&&r.operation==='step'&&a.id===r.trialId&&typeof a.name==='string'&&/^(0|[1-9][0-9]*)$/.test(a.name)&&(a.text??null)===r.choiceId,'outer_action_mismatch');
  else if(a.type==='battle_cmd')demand((a.name==='ability'?object(a,['type','battleId','turn','name','id','pgx'])&&(id(a.id)||consumableAbilityId(a.id)):object(a,['type','battleId','turn','name','pgx'])&&['attack','defend','flee','auto'].includes(a.name as string))&&r.operation==='step'&&id(a.battleId)&&uint(a.turn)&&a.turn>0&&r.choiceId===null,'outer_action_mismatch');
  else demand(false,'outer_action_mismatch');return structuredClone(a) as unknown as FortuneAction;
});}
export function emptyFortuneOwner(worldId:string,ownerId:string,nowUtc:number):FortuneOwner {
  demand(id(worldId)&&id(ownerId)&&uint(nowUtc),'invalid_owner');return{version:1,worldId,ownerId,revision:0,activeChainId:null,dayHighWater:lifeDayOf(nowUtc),lastObservedUtc:nowUtc};
}
export function parseFortuneOwner(raw:unknown):PgxParseResult<FortuneOwner>{return parse(()=>{
  demand(object(raw,['version','worldId','ownerId','revision','activeChainId','dayHighWater','lastObservedUtc'])&&raw.version===1,'unsupported_owner_version');
  demand(id(raw.worldId)&&id(raw.ownerId)&&uint(raw.revision)&&uint(raw.dayHighWater)&&uint(raw.lastObservedUtc)&&(raw.activeChainId===null||chainId(raw.activeChainId)),'invalid_owner');return structuredClone(raw) as unknown as FortuneOwner;
});}
export function fortuneSourceKey(s:FortuneSource):string {return s.kind==='exploration'?fortuneId('pgxfs',s.worldId,s.ownerId,'exploration',s.actionId):fortuneId('pgxfs',s.worldId,s.ownerId,'incident',s.incidentId,s.objectiveId,s.completionRevision);}
export function parseFortuneSource(raw:unknown):PgxParseResult<FortuneSource>{return parse(()=>{
  demand(safeJson(raw)&&raw&&typeof raw==='object','invalid_source');const r=raw as Obj,base=['version','worldId','ownerId','sourceKey','sourceReceiptId','locationId','occurredAtUtc','worldEventIds','kind'];
  if(r.kind==='exploration')demand(object(r,[...base,'action','actionId','branch','tableSize','spentTime','spentStamina','allowed'])&&['explore','search'].includes(r.action as string)&&id(r.actionId)&&['ordinary','chapter'].includes(r.branch as string)&&uint(r.tableSize)&&uint(r.spentTime)&&uint(r.spentStamina)&&typeof r.allowed==='boolean','invalid_source');
  else demand(r.kind==='incident'&&object(r,[...base,'incidentId','objectiveId','completionRevision','objectiveKind','participationReceiptId','completedOnSite','eventEnabled'])&&id(r.incidentId)&&id(r.objectiveId)&&uint(r.completionRevision)&&r.completionRevision>0&&id(r.participationReceiptId)&&['investigate','treat','revisit'].includes(r.objectiveKind as string)&&typeof r.completedOnSite==='boolean'&&typeof r.eventEnabled==='boolean','invalid_source');
  demand(r.version===1&&['worldId','ownerId','sourceKey','sourceReceiptId','locationId'].every(k=>id(r[k]))&&uint(r.occurredAtUtc)&&Array.isArray(r.worldEventIds)&&r.worldEventIds.length>0&&r.worldEventIds.length<=64&&r.worldEventIds.every(n=>uint(n)&&n>0)&&new Set(r.worldEventIds).size===r.worldEventIds.length,'invalid_source');
  const s=r as unknown as FortuneSource;demand(s.sourceKey===fortuneSourceKey(s),'source_key_mismatch');return structuredClone(s);
});}
export function parseFortuneDefinition(raw:unknown):PgxParseResult<FortuneDefinition>{return parse(()=>{
  demand(safeJson(raw)&&object(raw,['version','chainId','contentVersion','institutionId','trialDefinitionId','bookItemKey','recognitionProgramId','recognitionKind','recognitionScopes','preparations','revisitObjectiveId'])&&raw.version===1&&chainId(raw.chainId),'invalid_definition');
  const wux=raw.chainId==='pgx_wuxiang_lamp';demand(raw.institutionId===(wux?'pgx_wuxiang':'pgx_guicang')&&raw.trialDefinitionId===(wux?'pgx_wuxiang_trial':'pgx_guicang_trial')&&raw.recognitionKind===(wux?'inheritance':'guest'),'definition_binding');
  demand(['contentVersion','bookItemKey','recognitionProgramId','revisitObjectiveId'].every(k=>id(raw[k])),'invalid_definition');
  demand(Array.isArray(raw.recognitionScopes)&&raw.recognitionScopes.length>0&&raw.recognitionScopes.length<=64&&raw.recognitionScopes.every(x=>object(x,['capability','resourceId'])&&['enter','study','commission','exchange','craft','dungeon','compete'].includes(x.capability as string)&&id(x.resourceId)),'invalid_scopes');
  demand(Array.isArray(raw.preparations)&&raw.preparations.length>0&&raw.preparations.length<=8&&raw.preparations.every(p=>object(p,['id','requiredFactIds','requiredItems'])&&id(p.id)&&Array.isArray(p.requiredFactIds)&&p.requiredFactIds.length>0&&p.requiredFactIds.every(id)&&new Set(p.requiredFactIds).size===p.requiredFactIds.length&&itemsValid(p.requiredItems))&&new Set(raw.preparations.map(x=>x.id)).size===raw.preparations.length,'invalid_preparations');
  return structuredClone(raw) as unknown as FortuneDefinition;
});}
export function parseFortuneDraw(raw:unknown):PgxParseResult<FortuneDraw>{return parse(()=>{
  demand(safeJson(raw)&&object(raw,['version','worldId','ownerId','dayBucket','ordinal','ruleVersion','sourceKey','requestId','receiptId','eligibleIds','contentVersions','result','chainId','gateHash','pickHash','trialSeed'])&&raw.version===1&&raw.ruleVersion===FORTUNE_RULE_VERSION,'unsupported_draw_version');
  demand(['worldId','ownerId','sourceKey','receiptId'].every(k=>id(raw[k]))&&typeof raw.requestId==='string'&&/^[A-Za-z0-9_-]{16,80}$/.test(raw.requestId)&&uint(raw.dayBucket)&&uint(raw.ordinal)&&raw.ordinal<3,'invalid_draw');
  demand(['gateHash','pickHash','trialSeed'].every(k=>uint(raw[k])&&Number(raw[k])<=0xffffffff)&&Array.isArray(raw.eligibleIds)&&raw.eligibleIds.length>0&&raw.eligibleIds.length<=2&&raw.eligibleIds.every(chainId)&&new Set(raw.eligibleIds).size===raw.eligibleIds.length&&JSON.stringify(raw.eligibleIds)===JSON.stringify([...raw.eligibleIds].sort()),'invalid_draw');
  demand(object(raw.contentVersions,raw.eligibleIds as string[])&&Object.values(raw.contentVersions).every(id),'invalid_draw');
  const hit=fortuneGateHit(raw.gateHash as number);demand(raw.result===(hit?'hit':'miss')&&(hit?raw.chainId===raw.eligibleIds[(raw.pickHash as number)%raw.eligibleIds.length]:raw.chainId===null),'draw_result_mismatch');return structuredClone(raw) as unknown as FortuneDraw;
});}
export function parseFortuneChain(raw:unknown):PgxParseResult<FortuneChain>{return parse(()=>{
  demand(safeJson(raw)&&object(raw,['version','worldId','ownerId','chainId','contentVersion','revision','phase','pausedFrom','sourceKey','knownFactId','trialSeed','attemptNo','retryAfterUtc','activeTrialId','recognizedReceiptId','preparedChoiceId','definitionSnapshot'])&&raw.version===1,'unsupported_chain_version');
  demand(['worldId','ownerId','contentVersion','sourceKey','knownFactId'].every(k=>id(raw[k]))&&chainId(raw.chainId)&&uint(raw.revision)&&raw.revision>0&&uint(raw.trialSeed)&&raw.trialSeed<=0xffffffff&&uint(raw.attemptNo)&&uint(raw.retryAfterUtc)&&['clue','preparing','trial','failed','passed','recognized','completed','paused'].includes(raw.phase as string),'invalid_chain');
  for(const k of ['activeTrialId','recognizedReceiptId','preparedChoiceId'])demand(raw[k]===null||id(raw[k]),'invalid_chain');
  demand(raw.phase==='paused'?['clue','preparing','failed'].includes(raw.pausedFrom as string):raw.pausedFrom===null,'invalid_pause');
  const def=valid(parseFortuneDefinition(raw.definitionSnapshot));demand(def.chainId===raw.chainId&&def.contentVersion===raw.contentVersion,'definition_binding');
  demand(['recognized','completed'].includes(raw.phase as string)?id(raw.recognizedReceiptId):raw.recognizedReceiptId===null,'invalid_recognition');
  if(['trial','passed'].includes(raw.phase as string))demand(id(raw.activeTrialId)&&Number(raw.attemptNo)>0,'trial_required');
  if(raw.preparedChoiceId!==null)demand(def.preparations.some(p=>p.id===raw.preparedChoiceId),'invalid_preparation');return structuredClone(raw) as unknown as FortuneChain;
});}
export function parseFortuneTrial(raw:unknown,trustedSeal:AdvancedEntrySeal):PgxParseResult<FortuneTrial>{return parse(()=>{
  demand(safeJson(raw)&&object(raw,['version','worldId','ownerId','trialId','trialDefinitionId','chainId','attemptNo','revision','instanceVersion','status','seal','run','entryAnchor','resultReceiptId'])&&raw.version===1&&raw.instanceVersion===2,'unsupported_trial_version');
  demand(['worldId','ownerId','trialId','trialDefinitionId','entryAnchor'].every(k=>id(raw[k]))&&chainId(raw.chainId)&&uint(raw.attemptNo)&&raw.attemptNo>0&&uint(raw.revision)&&raw.revision>0&&['active','suspended','passed','failed','left'].includes(raw.status as string)&&(raw.resultReceiptId===null||id(raw.resultReceiptId)),'invalid_trial');
  const r=parseAdvancedRealmRun(raw.run,trustedSeal);demand(r.ok,r.ok?'':r.code);const run=r.run;
  demand(JSON.stringify(raw.seal)===JSON.stringify(trustedSeal)&&run.snapshot.worldId===raw.worldId&&run.snapshot.ownerId===raw.ownerId&&run.snapshot.id===raw.trialId&&run.snapshot.definition.id===raw.trialDefinitionId&&run.snapshot.definition.kind==='hidden','trial_binding');
  demand(raw.trialDefinitionId===(raw.chainId==='pgx_wuxiang_lamp'?'pgx_wuxiang_trial':'pgx_guicang_trial'),'trial_binding');
  demand(raw.status==='passed'?run.status==='cleared':raw.status==='failed'?run.status==='failed':raw.status==='left'?['active','left'].includes(run.status):run.status==='active','trial_status_mismatch');
  demand(['passed','failed','left'].includes(raw.status as string)?id(raw.resultReceiptId):raw.resultReceiptId===null,'trial_result_missing');return structuredClone(raw) as unknown as FortuneTrial;
});}
export function fortuneGateHit(unsignedHash:number):boolean {demand(uint(unsignedHash)&&unsignedHash<=0xffffffff,'invalid_gate');return unsignedHash/0x100000000<.02;}
function check(s:FortuneSnapshot,c:FortuneContext,r:FortuneRequest):void {
  valid(parseFortuneOwner(s.owner));demand(id(c.worldId)&&id(c.ownerId)&&uint(c.nowUtc),'invalid_context');scalarScope(s.owner,c);demand(r.expectedRevision===s.owner.revision,'stale');
  demand(Array.isArray(s.chains)&&s.chains.length<=2&&new Set(s.chains.map(x=>x.chainId)).size===s.chains.length,'invalid_chains');
  for(const chain of s.chains){valid(parseFortuneChain(chain));scalarScope(chain,c);}
  const active=s.chains.filter(x=>!['recognized','completed'].includes(x.phase));demand(active.length<=1&&s.owner.activeChainId===(active[0]?.chainId??null),'active_chain_mismatch');
}
function base(s:FortuneSnapshot,c:FortuneContext,r:FortuneRequest):FortunePlan {
  check(s,c,r);return{version:1,operation:r.operation,requestId:r.requestId,worldId:c.worldId,ownerId:c.ownerId,expectedRevision:s.owner.revision,
    owner:{...s.owner,revision:after(s.owner.revision),lastObservedUtc:Math.max(s.owner.lastObservedUtc,c.nowUtc),dayHighWater:Math.max(s.owner.dayHighWater,lifeDayOf(c.nowUtc))},chain:null,expectedChainRevision:null,trial:null,expectedTrialRevision:null,source:null,draw:null,evidenceRefs:[],effects:[],outcome:'completed'};
}
function editChain(p:FortunePlan,s:FortuneSnapshot,id:FortuneChainId):FortuneChain {const old=s.chains.find(x=>x.chainId===id);demand(old,'unavailable');p.expectedChainRevision=old.revision;p.chain=structuredClone(old);p.chain.revision=after(old.revision);return p.chain;}
function editTrial(p:FortunePlan,s:FortuneSnapshot,c:FortuneChain):FortuneTrial {demand(s.trial&&s.trial.trialId===c.activeTrialId&&s.trial.chainId===c.chainId&&s.trial.attemptNo===c.attemptNo,'trial_missing');scalarScope(s.trial,p);valid(parseFortuneTrial(s.trial,s.trial.seal));demand(s.trial.run.snapshot.seed===c.trialSeed&&s.trial.run.snapshot.definition.contentVersion===c.contentVersion,'trial_seed_binding');p.expectedTrialRevision=s.trial.revision;p.trial=structuredClone(s.trial);p.trial.revision=after(s.trial.revision);return p.trial;}
function factEffect(c:FortuneChain,kind:'fortune_clue'|'fortune_recognized'|'fortune_revisited',chapter:'clue'|'recognition'|'revisit',receiptId:string):FortuneEffect {
  return{kind:'fact',factKind:kind,chainId:c.chainId,chapter,institutionId:c.definitionSnapshot.institutionId,id:'pgxf_'+hash([c.worldId,c.ownerId,kind,c.chainId,receiptId]).slice(0,40)};
}
export function planFortuneSource(input:{snapshot:FortuneSnapshot;context:FortuneContext;request:FortuneRequest;source:FortuneSource;catalog:FortuneSourceCatalog;definitions:readonly FortuneDefinition[];worldSeed:number;receiptId:string}):FortuneResult{return attempt(()=>{
  const {snapshot:s,context:c,source:raw,catalog,worldSeed,receiptId}=input,r=valid(parseFortuneRequest(input.request));demand(r.operation==='source','invalid_operation');
  const source=valid(parseFortuneSource(raw));scalarScope(source,c);demand(source.occurredAtUtc===c.nowUtc&&source.locationId===c.locationId&&source.sourceReceiptId===receiptId,'source_binding');
  demand(uint(worldSeed)&&worldSeed<=0xffffffff&&id(receiptId),'invalid_seed');const p=base(s,c,r);p.source=source;
  const skip=(reason:string)=>{p.outcome=reason;return p;};
  if(c.nowUtc<s.owner.lastObservedUtc||lifeDayOf(c.nowUtc)<s.owner.dayHighWater)return skip('clock_rollback');
  if(!enabled(c.flags))return skip('feature_off');if(!stageAtLeast(c.stage,1))return skip('stage_denied');
  if(c.busy||c.ordinaryEncounterPending||c.ordinaryEncounterTriggered)return skip('occupied');
  const qualified=source.kind==='exploration'?source.branch==='ordinary'&&source.tableSize>0&&source.spentTime>0&&source.spentStamina>0&&source.allowed&&catalog.locations.some(x=>x.locationId===source.locationId&&x.actions.includes(source.action)):
    source.completedOnSite&&source.eventEnabled&&catalog.objectives.some(x=>x.objectiveId===source.objectiveId&&x.kind===source.objectiveKind&&x.locationId===source.locationId);
  if(!qualified)return skip('source_ineligible');if(s.owner.activeChainId!==null)return skip('active_chain');
  const defs=input.definitions.map(d=>valid(parseFortuneDefinition(d)));demand(new Set(defs.map(d=>d.chainId)).size===defs.length,'duplicate_definition');
  const eligible=defs.filter(d=>!s.chains.some(ch=>ch.chainId===d.chainId)).sort((a,b)=>a.chainId<b.chainId?-1:1);if(!eligible.length)return skip('empty_candidates');
  const day=lifeDayOf(c.nowUtc);demand(s.drawsToday.every(d=>{valid(parseFortuneDraw(d));scalarScope(d,c);return d.dayBucket===day;}),'invalid_day_draws');
  const ordinals=[...s.drawsToday].map(d=>d.ordinal).sort();demand(ordinals.every((v,i)=>v===i),'invalid_slot_sequence');if(ordinals.length>=3)return skip('daily_limit');
  const ordinal=ordinals.length,salt=[FORTUNE_RULE_VERSION,c.worldId,c.ownerId,day,ordinal] as const;
  const gate=hashSeed(worldSeed,...salt,'gate')>>>0,pick=hashSeed(worldSeed,...salt,'pick')>>>0,seed=hashSeed(worldSeed,...salt,'trialSeed')>>>0;
  const hit=fortuneGateHit(gate),def=hit?eligible[pick%eligible.length]!:null;
  p.draw={version:1,worldId:c.worldId,ownerId:c.ownerId,dayBucket:day,ordinal,ruleVersion:FORTUNE_RULE_VERSION,sourceKey:source.sourceKey,requestId:r.requestId,receiptId,eligibleIds:eligible.map(d=>d.chainId),contentVersions:Object.fromEntries(eligible.map(d=>[d.chainId,d.contentVersion])),result:hit?'hit':'miss',chainId:def?.chainId??null,gateHash:gate,pickHash:pick,trialSeed:seed};
  p.outcome=hit?'hit':'miss';if(def){const ch:FortuneChain={version:1,worldId:c.worldId,ownerId:c.ownerId,chainId:def.chainId,contentVersion:def.contentVersion,revision:1,phase:'clue',pausedFrom:null,sourceKey:source.sourceKey,knownFactId:'pending',trialSeed:seed,attemptNo:0,retryAfterUtc:0,activeTrialId:null,recognizedReceiptId:null,preparedChoiceId:null,definitionSnapshot:structuredClone(def)};
    const f=factEffect(ch,'fortune_clue','clue',receiptId);demand(f.kind==='fact','invalid_fact');ch.knownFactId=f.id;p.chain=ch;p.owner.activeChainId=ch.chainId;p.effects=[f];}
  return p;
});}

export interface FortuneFactRef {id:string;worldId:string;ownerId:string;sourceReceiptId:string}
function prepared(ch:FortuneChain,facts:readonly FortuneFactRef[],resources:AdvancedCost,choiceId=ch.preparedChoiceId):boolean {
  const choice=ch.definitionSnapshot.preparations.find(x=>x.id===choiceId);
  return !!choice&&choice.requiredFactIds.every(id=>facts.some(f=>f.id===id&&f.worldId===ch.worldId&&f.ownerId===ch.ownerId&&typeof f.sourceReceiptId==='string'&&f.sourceReceiptId.length>0))&&available(resources,{stones:0,stamina:0,items:choice.requiredItems});
}
function preparationRefs(ch:FortuneChain,facts:readonly FortuneFactRef[]):FortuneFactRef[] {
  const choice=ch.definitionSnapshot.preparations.find(p=>p.id===ch.preparedChoiceId);demand(choice,'preparation_missing');
  return choice.requiredFactIds.map(id=>{const f=facts.find(f=>f.id===id&&f.worldId===ch.worldId&&f.ownerId===ch.ownerId);demand(f,'preparation_missing');return structuredClone(f);});
}
/** Facts/resources/access are freshly loaded server projections, never request fields. */
export function planFortuneOperation(input:{snapshot:FortuneSnapshot;context:FortuneContext;request:FortuneRequest;receiptId:string;facts:readonly FortuneFactRef[];available:AdvancedCost;revisitSource?:FortuneSource;access?:PgxAccessContext}):FortuneResult{return attempt(()=>{
  const {snapshot:s,context:ctx,receiptId}=input,r=valid(parseFortuneRequest(input.request));demand(!['source','enter','step'].includes(r.operation)&&r.chainId&&id(receiptId),'invalid_operation');
  const p=base(s,ctx,r),ch=editChain(p,s,r.chainId);demand(ctx.nowUtc>=s.owner.lastObservedUtc,'clock_rollback');
  if(r.operation==='pause'){
    demand(['clue','preparing','failed'].includes(ch.phase),'cannot_pause');ch.pausedFrom=ch.phase as 'clue'|'preparing'|'failed';ch.phase='paused';
  }else if(r.operation==='leave'){
    demand(ch.phase==='trial'&&r.trialId===ch.activeTrialId,'trial_binding');const t=editTrial(p,s,ch);demand(['active','suspended'].includes(t.status),'trial_unavailable');
    if(!enabled(ctx.flags)){t.status='suspended';p.outcome='system_suspended';}
    else {t.status='left';t.resultReceiptId=receiptId;ch.phase='failed';ch.retryAfterUtc=ctx.nowUtc+86400000;demand(uint(ch.retryAfterUtc),'clock_overflow');p.outcome='player_left';}
    p.effects=[{kind:'return',anchor:t.entryAnchor}];
  }else if(r.operation==='claim'){
    demand(ch.phase==='passed'&&r.trialId===ch.activeTrialId&&ch.recognizedReceiptId===null,'recognition_unavailable');
    demand(s.trial&&s.trial.trialId===ch.activeTrialId,'trial_missing');const t=valid(parseFortuneTrial(s.trial,s.trial.seal));scalarScope(t,p);
    demand(t.status==='passed'&&t.run.status==='cleared'&&id(t.resultReceiptId),'unproven_success');
    const d=ch.definitionSnapshot;p.effects=[{kind:'recognition',chainId:ch.chainId,institutionId:d.institutionId,programId:d.recognitionProgramId,grantKind:d.recognitionKind,scopes:structuredClone(d.recognitionScopes),bookItemKey:d.bookItemKey,businessKey:fortuneRecognitionKey(ch.worldId,ch.ownerId,ch.chainId)},factEffect(ch,'fortune_recognized','recognition',receiptId)];
    ch.phase='recognized';ch.recognizedReceiptId=receiptId;p.owner.activeChainId=null;
  }else{
    demand(enabled(ctx.flags),'feature_off');demand(stageAtLeast(ctx.stage,1),'stage_denied');
    if(r.operation==='accept'){demand(ch.phase==='clue','invalid_phase');ch.phase='preparing';}
    else if(r.operation==='prepare'){
      demand(['preparing','failed'].includes(ch.phase),'invalid_phase');demand(prepared(ch,input.facts,input.available,r.choiceId),'preparation_missing');ch.preparedChoiceId=r.choiceId;p.evidenceRefs=preparationRefs(ch,input.facts);
    }else if(r.operation==='resume'){
      if(ch.phase==='paused'){demand(r.trialId===null&&ch.pausedFrom!==null,'invalid_resume');ch.phase=ch.pausedFrom;ch.pausedFrom=null;}
      else{
        demand(ch.phase==='trial'&&r.trialId===ch.activeTrialId,'invalid_resume');const t=editTrial(p,s,ch);demand(t.status==='suspended','invalid_resume');
        demand(stageAtLeast(ctx.stage,7)&&!ctx.busy&&ctx.locationId===t.run.snapshot.definition.entryLoc&&input.access,'entry_unavailable');
        const a=resolvePgxAccess(input.access,t.run.snapshot.definition.institutionId,'dungeon',t.trialDefinitionId,{grantId:t.run.snapshot.grantId,grantRevision:t.run.snapshot.grantRevision});demand(a.allowed,a.allowed?'':a.code);t.status='active';p.outcome='resumed_existing_attempt';
      }
    }else if(r.operation==='revisit'){
      demand(ch.phase==='recognized','invalid_phase');const source=valid(parseFortuneSource(input.revisitSource));scalarScope(source,ctx);
      demand(source.kind==='incident'&&source.objectiveId===ch.definitionSnapshot.revisitObjectiveId&&source.objectiveKind==='revisit'&&source.completedOnSite&&source.eventEnabled&&source.locationId===ctx.locationId&&source.occurredAtUtc===ctx.nowUtc&&source.sourceReceiptId===receiptId,'revisit_source_invalid');
      p.source=source;ch.phase='completed';p.effects=[factEffect(ch,'fortune_revisited','revisit',receiptId)];
    }else demand(false,'invalid_operation');
  }
  return p;
});}
export function enterFortuneTrial(input:{snapshot:FortuneSnapshot;context:FortuneContext;request:FortuneRequest;receiptId:string;definition:AdvancedRealmDefinition;access:PgxAccessContext;unit:Unit;available:AdvancedCost;facts:readonly FortuneFactRef[];returnAnchor:string;legalReturnAnchors:readonly string[]}):FortuneResult{return attempt(()=>{
  const {snapshot:s,context:ctx,receiptId}=input,r=valid(parseFortuneRequest(input.request));demand(r.operation==='enter'&&r.chainId&&id(receiptId),'invalid_operation');
  const p=base(s,ctx,r),ch=editChain(p,s,r.chainId);demand(enabled(ctx.flags),'feature_off');demand(ctx.nowUtc>=s.owner.lastObservedUtc&&ctx.nowUtc>=ch.retryAfterUtc,'retry_not_ready');
  demand(['preparing','failed'].includes(ch.phase)&&!ctx.busy&&!ctx.ordinaryEncounterPending,'entry_unavailable');demand(stageAtLeast(ctx.stage,7),'stage_denied');
  demand(prepared(ch,input.facts,input.available),'preparation_missing');
  p.evidenceRefs=preparationRefs(ch,input.facts);
  let d=input.definition;
  if(ch.attemptNo>0){
    demand(s.trial&&s.trial.trialId===ch.activeTrialId&&s.trial.chainId===ch.chainId&&s.trial.attemptNo===ch.attemptNo,'previous_attempt_missing');
    const prior=valid(parseFortuneTrial(s.trial,s.trial.seal));scalarScope(prior,p);demand(['failed','left'].includes(prior.status)&&prior.run.snapshot.seed===ch.trialSeed,'previous_attempt_invalid');
    d=prior.run.snapshot.definition;
  }
  demand(validateAdvancedRealm(d).length===0&&d.kind==='hidden'&&d.id===ch.definitionSnapshot.trialDefinitionId&&d.institutionId===ch.definitionSnapshot.institutionId&&d.contentVersion===ch.contentVersion&&d.minStage.realm==='golden'&&d.minStage.layer===7,'definition_binding');
  demand(id(input.returnAnchor)&&input.legalReturnAnchors.includes(input.returnAnchor),'invalid_return_anchor');
  const a=resolvePgxAccess(input.access,d.institutionId,'dungeon',d.id);demand(a.allowed,a.allowed?'':a.code);scalarScope(input.access,ctx);
  const attemptNo=after(ch.attemptNo),trialId=fortuneId('pgxft',ctx.worldId,ctx.ownerId,ch.chainId,attemptNo);
  const created=createAdvancedRealmRun({snapshot:{worldId:ctx.worldId,ownerId:ctx.ownerId,entryReceiptId:receiptId,id:trialId,seed:ch.trialSeed,entryAnchor:ctx.locationId,day:lifeDayOf(ctx.nowUtc),grantId:a.grantId,grantRevision:a.grantRevision,definition:structuredClone(d),player:input.unit},access:input.access,player:{realm:9,cultivation:parseCultivationStage(ctx.stage)!},enabled:true,busy:false,locationId:ctx.locationId,runsToday:0,alreadyCleared:false,available:input.available});
  demand(created.ok,created.ok?'':created.code);p.trial={version:1,worldId:ctx.worldId,ownerId:ctx.ownerId,trialId,trialDefinitionId:d.id,chainId:ch.chainId,attemptNo,revision:1,instanceVersion:2,status:'active',seal:created.seal,run:created.run,entryAnchor:input.returnAnchor,resultReceiptId:null};
  ch.phase='trial';ch.attemptNo=attemptNo;ch.activeTrialId=trialId;p.effects=[{kind:'trial_delta',delta:created.delta}];p.outcome='entered';return p;
});}
export function stepFortuneTrial(input:{snapshot:FortuneSnapshot;context:FortuneContext;action:FortuneAction;receiptId:string;available:AdvancedCost}):FortuneResult{return attempt(()=>{
  const {snapshot:s,context:ctx,receiptId}=input,a=valid(parseFortuneAction(input.action)),r=a.pgx;demand(r.operation==='step'&&r.chainId&&id(receiptId),'invalid_operation');
  const p=base(s,ctx,r),ch=editChain(p,s,r.chainId);demand(ch.phase==='trial'&&ch.activeTrialId===r.trialId,'trial_binding');const t=editTrial(p,s,ch),run=t.run;
  demand(t.status==='active'&&run.status==='active'&&r.nodeId===run.snapshot.definition.nodes[run.at]?.id&&ctx.locationId===run.snapshot.definition.entryLoc,'node_binding');
  demand(ctx.nowUtc>=s.owner.lastObservedUtc,'clock_rollback');
  let op:Parameters<typeof advanceAdvancedRealm>[0]['operation'];
  if(a.type==='use'){
    demand(enabled(ctx.flags)&&!run.battle&&Object.hasOwn(run.snapshot.definition.consumables,a.name),'item_unavailable');op={kind:'use',revision:run.revision,itemKey:a.name};
  }else if(a.type==='secret_step'){
    demand(enabled(ctx.flags),'feature_off');demand(a.name===String(run.at)&&a.id===t.trialId,'node_binding');op={kind:'step',revision:run.revision,nodeId:r.nodeId!,...(r.choiceId===null?{}:{choiceId:r.choiceId})};
  }else{
    demand(a.type==='battle_cmd'&&run.battle&&a.battleId===run.battleId&&a.turn===run.battle.round,'battle_binding');
    const command:Command=a.name==='ability'?{t:'ability',id:a.id!}:{t:a.name};
    op={kind:'battle',revision:run.revision,nodeId:r.nodeId!,battleId:a.battleId,round:a.turn,command};
  }
  // OFF only authorizes this already-started battle round. No node-start/cost path is enabled by it.
  const next=advanceAdvancedRealm({raw:run,seal:t.seal,operation:op,enabled:true,available:input.available});demand(next.ok,next.ok?'':next.code);t.run=next.run;p.effects=[{kind:'trial_delta',delta:next.delta}];
  if(next.run.status==='cleared'){t.status='passed';t.resultReceiptId=receiptId;ch.phase='passed';p.outcome='passed';}
  else if(next.run.status==='failed'){t.status='failed';t.resultReceiptId=receiptId;ch.phase='failed';ch.retryAfterUtc=ctx.nowUtc+86400000;demand(uint(ch.retryAfterUtc),'clock_overflow');p.outcome='failed';}
  else if(!enabled(ctx.flags)&&!next.run.battle){t.status='suspended';p.effects=[...p.effects,{kind:'return',anchor:t.entryAnchor}];p.outcome='system_suspended';}
  return p;
});}
/** A real hidden commission receipt is a different source from a world incident.
 * It is verified again by Repository; never invent an incident to finish a private revisit. */
export function planFortuneRevisit(input:{snapshot:FortuneSnapshot;context:FortuneContext;request:FortuneRequest;receiptId:string;facts:readonly FortuneFactRef[];locationId:string}):FortuneResult{return attempt(()=>{
  const {snapshot:s,context:c,receiptId}=input,r=valid(parseFortuneRequest(input.request));
  demand(r.operation==='revisit'&&r.chainId&&enabled(c.flags)&&stageAtLeast(c.stage,7)&&c.locationId===input.locationId&&!c.busy,'revisit_unavailable');
  const p=base(s,c,r),ch=editChain(p,s,r.chainId);demand(ch.phase==='recognized','invalid_phase');
  const evidence=input.facts.find(f=>f.id===ch.definitionSnapshot.revisitObjectiveId&&f.worldId===c.worldId&&f.ownerId===c.ownerId&&id(f.sourceReceiptId));demand(evidence,'revisit_evidence_missing');
  p.evidenceRefs=[evidence];ch.phase='completed';p.effects=[factEffect(ch,'fortune_revisited','revisit',receiptId)];return p;
});}
