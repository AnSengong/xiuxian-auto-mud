/** Called only inside the incident repository's transaction. Publishes memory after COMMIT. */
import {getDb} from '../driver.ts';
import {appendEventsWithIds} from './event-repo.ts';
import {incidentDelivery} from '../../domain/event-delivery.ts';
import type {FactStoredValue,WorldState,WorldVarKey} from '../../domain/types.ts';
import {clampVar} from '../../domain/data/world-vars.ts';
import {parseStoredFact,serializeStoredFact} from '../../domain/facts.ts';
import type {IncidentTemplate} from '../../domain/data/world-incidents.ts';
import type {IncidentRecord} from '../../domain/world-incident/rules.ts';
import type {Contribution} from '../../domain/world-incident/contracts.ts';
import {AFTERMATH_FACTS,RECOVERY_FACT,settlementEntitlements,type IncidentSettlement,type IncidentWitness} from '../../domain/world-incident/consequences.ts';
import { incidentContributionAmount, INCIDENT_CONTRIBUTION_NOTES } from '../../domain/world-incident/consequences.ts';
import { RED_EDGE_INCIDENT_CONTRIBUTION_ENABLED } from '../../shared/config.ts';
import { RELATION_BANDS, RELATION_MAX, RELATION_MIN, type RelationBand } from '../../domain/data/faction-relations.ts';
import { parseSituationState, SITUATION_META_KEY, type SituationState } from '../../domain/situation.ts';
import { regionalRelationChange, type RegionalRelationChange } from '../../domain/situation-rules.ts';
import { pairKey } from '../../domain/data/faction-relations.ts';
import { incidentSectNpc, participantNotices } from '../../domain/world-incident/participants.ts';
import { persistSectScopeDeltas } from './world-repo.ts';

export interface IncidentWorldPatch {vars:Partial<Record<WorldVarKey,number>>;facts:Record<string,FactStoredValue>;situation?:SituationState;
  scoped?: Pick<WorldState,'scopedWorld'|'chapter2Clock'>}
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const integer=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>=0;
function fields(v:unknown,names:string[]):v is Record<string,unknown>{return object(v)&&Object.keys(v).sort().join('|')===[...names].sort().join('|');}
/** No rewards/claims can be edited independently of the frozen contribution ledger. Legacy absence stays absent. */
export function validSettlement(raw:unknown,t:IncidentTemplate,r:IncidentRecord,contributions:readonly Contribution[],eventIds:readonly number[]):raw is IncidentSettlement {
 try{
  // 地区型事件：结算账多一个 routeRelation（名称沿用 v1）；有关系配置时记变动，没有或局势关闭时为 null
  const blockade=!!t.regional;
  const participants = t.regional?.participants, scope = participants?.scopedVar, witness = participants?.witness;
  const keys = ['v','at','eventId','vars','rewards','claims',...(blockade?['routeRelation']:[]),
    ...(scope?['sectChanges']:[]), ...(witness?['witness']:[])];
  if(!fields(raw,keys)||raw.v!==1||!integer(raw.at)||!integer(raw.eventId)||!eventIds.includes(raw.eventId)||r.incident.status!=='settled'||!object(raw.vars)||!object(raw.rewards)||!object(raw.claims))return false;
  if(blockade&&raw.routeRelation!==null){
   if(!t.regional!.relation)return false;
   const changes=raw.routeRelation;
   if(!fields(changes,['before','beforeBand','after','afterBand'])||typeof changes.before!=='number'||!Number.isSafeInteger(changes.before)
     ||changes.before<RELATION_MIN||changes.before>RELATION_MAX||!RELATION_BANDS.includes(changes.beforeBand as RelationBand))return false;
   const expected=regionalRelationChange(t.regional!,changes.before,changes.beforeBand as RelationBand,r.incident.outcome!);
   if(changes.after!==expected.after||changes.afterBand!==expected.afterBand)return false;
  }
  if(raw.at<r.windows.confrontation!.closedAt!)return false;
  const deltas=t.consequences[r.incident.outcome!].varDeltas;
  if(!fields(raw.vars,Object.keys(deltas)))return false;
  for(const [key,delta] of Object.entries(deltas)){const v=raw.vars[key];if(!fields(v,['before','after'])||!integer(v.before)||v.before>100||v.after!==clampVar(v.before+delta))return false;}
  // 两宗灵气与关系在同一条件下写入（局势开启）：一个为 null 另一个也必须为 null
  if(scope&&t.regional?.relation&&(raw.sectChanges===null)!==(raw.routeRelation===null))return false;
  if(scope&&raw.sectChanges!==null){
   if(!fields(raw.sectChanges,[...participants!.sects]))return false;
   for(const id of participants!.sects){const v=raw.sectChanges[id];if(!fields(v,['before','after'])||!integer(v.before)||v.before>100||v.after!==clampVar(v.before+scope.deltas[r.incident.outcome!]))return false;}
  }
  if(witness){
   const entry=raw.witness;
   if(!object(entry)||entry.sectId!==witness.sectId)return false;
   if(entry.status==='witnessed'){
    if(!fields(entry,['status','sectId','npcId'])||typeof entry.npcId!=='string'||!entry.npcId||r.results.investigation!=='met')return false;
   } else if(entry.status!=='pending'||!fields(entry,['status','sectId']))return false;
  }
  const expected=settlementEntitlements(t,r,contributions);
  if(!fields(raw.rewards,Object.keys(expected)))return false;
  for(const [actor,e] of Object.entries(expected)){
   const actual=raw.rewards[actor];if(!object(actual))return false;
   const extended=Object.hasOwn(actual,'sectContribution');
   if((blockade&&extended)||!fields(actual,[...Object.keys(e),...(extended?['sectContribution']:[])])||Object.entries(e).some(([k,v])=>actual[k]!==v))return false;
   if(extended&&actual.sectContribution!==(e.sectId?incidentContributionAmount(e.merit):0))return false;
  }
  const claimedEvents=new Set<number>();
  for(const [actor,c] of Object.entries(raw.claims)){
   const extended=object(c)&&Object.hasOwn(c,'sectContribution');
   if(!Object.hasOwn(expected,actor)||!fields(c,['requestId','at','eventId','stones',...(extended?['sectContribution','contributionStatus']:[])])||typeof c.requestId!=='string'||!/^[A-Za-z0-9_.:-]{1,64}$/.test(c.requestId)||!integer(c.at)||c.at<raw.at||!integer(c.eventId)||c.eventId===raw.eventId||claimedEvents.has(c.eventId)||!eventIds.includes(c.eventId)||c.stones!==expected[actor]!.stones)return false;
   if(extended){
    const entitlement=raw.rewards[actor];
    if(!object(entitlement)||!Object.hasOwn(entitlement,'sectContribution')||!integer(c.sectContribution)||typeof c.contributionStatus!=='string'||!Object.hasOwn(INCIDENT_CONTRIBUTION_NOTES,c.contributionStatus))return false;
    if(c.contributionStatus==='granted'?(c.sectContribution!==entitlement.sectContribution||c.sectContribution===0):c.sectContribution!==0)return false;
   }
   claimedEvents.add(c.eventId);
  }
  return true;
 }catch{return false;}
}
export function writeIncidentSettlement(t:IncidentTemplate,r:IncidentRecord,contributions:readonly Contribution[],world:WorldState,at:number,causeEventId:number,patch:IncidentWorldPatch,regional?:string):{settlement:IncidentSettlement;eventIds:number[]} {
 const db=getDb(),read=db.prepare('SELECT value FROM world_meta WHERE key=?'),put=db.prepare('INSERT INTO world_meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
 const outcome=r.incident.outcome!,vars:Partial<Record<WorldVarKey,{before:number;after:number}>>={};
 const policy=t.regional,blockade=!!policy;
 const participants=policy?.participants,scope=participants?.scopedVar;
 let sectChanges:IncidentSettlement['sectChanges'] = scope ? null : undefined;
 if(scope&&world.situationOn===true){
  const next=persistSectScopeDeltas(world,participants!.sects,scope.key,scope.deltas[outcome]);
  sectChanges=next.changes;
  patch.scoped={scopedWorld:next.scopedWorld,chapter2Clock:next.chapter2Clock};
  Object.assign(patch.vars,next.vars);
 }
 for(const [k,delta] of Object.entries(t.consequences[outcome].varDeltas)){
  const key=k as WorldVarKey,row=read.get(regional?'pgx_region_var:'+regional+':'+key:'var:'+key) as {value:string}|undefined,before=row?Number(row.value):world.vars[key];
  if((row&&row.value.trim()==='')||!Number.isInteger(before)||before<0||before>100)throw new Error('world_incident_invalid_world_var:'+key);
  const after=clampVar(before+delta);vars[key]={before,after};put.run(regional?'pgx_region_var:'+regional+':'+key:'var:'+key,String(after));if(!regional)patch.vars[key]=after;
 }
 const factIds=regional||blockade?[...new Set(Object.values(t.consequences).flatMap(c=>c.facts))]:Object.values(AFTERMATH_FACTS);
 if(!blockade)factIds.push(regional?t.id+'_recovering':RECOVERY_FACT);
 for(const id of factIds){
  const row=read.get('fact:'+id) as {value:string}|undefined;if(row&&!parseStoredFact(row.value))throw new Error('world_incident_invalid_world_fact:'+id);
  const value={truth:regional||blockade?t.consequences[outcome].facts.includes(id):id===AFTERMATH_FACTS[outcome],since:world.tick};put.run('fact:'+id,serializeStoredFact(value));patch.facts[id]=value;
 }
 let routeRelation:RegionalRelationChange|null=null;
 if(policy?.relation&&world.situationOn===true){
  const row=read.get(SITUATION_META_KEY) as {value:string}|undefined;
  const state=parseSituationState(row?.value);
  if(!state)throw Error('world_incident_invalid_situation');
  const key=pairKey(policy.relation.a,policy.relation.b);
  if(!(key in state.relations)||!(key in state.bands))throw Error('world_incident_relation_not_variable:'+key);
  routeRelation=regionalRelationChange(policy,state.relations[key]!,state.bands[key]!,outcome);
  state.relations[key]=routeRelation.after;state.bands[key]=routeRelation.afterBand;
  put.run(SITUATION_META_KEY,JSON.stringify(state));patch.situation=state;
 }
 const baseRewards=settlementEntitlements(t,r,contributions);
 const rewards=RED_EDGE_INCIDENT_CONTRIBUTION_ENABLED&&!blockade?Object.fromEntries(Object.entries(baseRewards).map(([actor,reward])=>[actor,{...reward,sectContribution:reward.sectId?incidentContributionAmount(reward.merit):0}])):baseRewards;
 const text=policy?policy.settlementText:regional?t.lines.outcome[outcome].public:outcome==='success'?'妖潮余波：泽岸采集回暖，渡口开始收集设防物料。':outcome==='partial'?'妖潮余波：泽岸仍待善后，渡口开始收集药材。':'妖潮余波：泽岸采集受阻，渡口急收修复药材；交付物资可协助恢复。';
 const witnessPolicy=participants?.witness;
 let witness:IncidentWitness|undefined;
 const events: import('../../domain/types.ts').GameEvent[]=participants?participantNotices(participants,text):[{t:'sys',text,audience:'world',delivery:incidentDelivery(t.scope)}];
 events[0]!.causeEventId=causeEventId;
 if(witnessPolicy){
  const npcId=r.results.investigation==='met'?incidentSectNpc(world,witnessPolicy.sectId,witnessPolicy.role,true):undefined;
  witness=npcId?{status:'witnessed',sectId:witnessPolicy.sectId,npcId}:{status:'pending',sectId:witnessPolicy.sectId};
  const witnessEvents=participantNotices(participants!,npcId?witnessPolicy.signedText:witnessPolicy.pendingText,events.length);
  witnessEvents[0]!.causeIndex=0;
  events.push(...witnessEvents);
 }
 const eventIds=appendEventsWithIds(world,events).ids;
 return {eventIds,settlement:{v:1,at,eventId:eventIds[0]!,vars,rewards,claims:{},...(blockade?{routeRelation}:{}),
  ...(sectChanges!==undefined?{sectChanges}:{}),...(witness?{witness}:{})}};
}
export function publishIncidentPatch(world:WorldState,patch:IncidentWorldPatch):void {
 Object.assign(world.vars,patch.vars);
 if(Object.keys(patch.facts).length)Object.assign(world.storedFacts??={},patch.facts);
 if(patch.situation) world.situation=patch.situation;
 if(patch.scoped) Object.assign(world,patch.scoped);
}
