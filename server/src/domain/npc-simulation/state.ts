import type { ActivityInstance, RuleGoal, SimulationLedger } from './lifecycle.ts';
import type { SimulationResult } from './contracts.ts';
import { array, canonical, frozen, id, positive, record, strings, uint } from './shape.ts';
import { parseCandidate, validSource } from './validation.ts';
import {isRoutineId} from './routines.ts';
import {validLifePlans} from './life-plan.ts';
const cancellationReasons=['disabled','unregistered','unreviewed','invalid_config','unsupported_executor','actor_unavailable',
  'owner_conflict','source_invalid','scope_denied','stale','expired','version_changed','route_unreachable','already_completed','persistence_failed','ai_not_allowed'];

export const LEDGER_LIMITS = Object.freeze({ goals: 300, activities: 100, highWater: 1600 });
// At most two participants per admitted activity. This bounds projections, not activity admission.
export const HISTORY_ACTOR_LIMIT = LEDGER_LIMITS.activities * 2;
export const HISTORY_ACTIONS = ['stay','rest','observe_here','move_to','maintain_station','exchange_known_fact','perform_routine'] as const;
// Only parser-produced deep-frozen copies are trusted. Caller-frozen or mutable inputs never qualify.
const validatedLedgers=new WeakSet<SimulationLedger>();
const validatedGoals=new WeakSet<RuleGoal>();
const validatedActivities=new WeakSet<ActivityInstance>();
/** Called only after all aggregate checks. Certification never comes from caller freezing. */
function copyValidatedLedger(raw:SimulationLedger):SimulationLedger {
  if(!raw.goals.some(g=>validatedGoals.has(g))&&!raw.activities.some(a=>validatedActivities.has(a)))return frozen(raw);
  const seen=new Map<object,unknown>();let unsupported=false;
  function copy(value:unknown):unknown {
    if(value===null||typeof value!=='object')return value;
    if(validatedGoals.has(value as RuleGoal)||validatedActivities.has(value as ActivityInstance))return value;
    if(seen.has(value))return seen.get(value);
    const isArray=Array.isArray(value),proto=Object.getPrototypeOf(value);
    if((isArray?proto!==Array.prototype:proto!==Object.prototype&&proto!==null)||Object.getOwnPropertySymbols(value).length){unsupported=true;return undefined;}
    // Native structuredClone also restores ordinary prototypes for null-prototype records.
    const result:Record<string,unknown>|unknown[]=isArray?new Array(value.length):{};seen.set(value,result);
    for(const key of Object.keys(value)){
      const d=Object.getOwnPropertyDescriptor(value,key)!;
      if(!('value'in d)){unsupported=true;return undefined;}
      Object.defineProperty(result,key,{value:copy(d.value),enumerable:true,writable:true,configurable:true});
    }
    return Object.freeze(result);
  }
  const result=copy(raw);
  // Preserve the existing clone semantics for any future accepted non-plain shape.
  return unsupported?frozen(raw):result as SimulationLedger;
}
export const liveActivity = (a: ActivityInstance): boolean => !['completed', 'cancelled'].includes(a.phase);
export function activitySerial(value:string):number|null {
  if(!/^rule_activity_[1-9][0-9]*$/.test(value))return null;
  const n=Number(value.slice('rule_activity_'.length));return positive(n)?n:null;
}
export function retiredActivity(ledger:SimulationLedger,value:string):boolean {
  const serial=activitySerial(value);return serial!==null&&serial<=(ledger.retiredThrough??0);
}
function validGoal(v: unknown): v is RuleGoal {
  if(v!==null&&typeof v==='object'&&validatedGoals.has(v as RuleGoal))return true;
  return record(v, ['id','npcId','templateId','configRevision','parentId','horizon','source','status','stepId','startedTick',
    'expiresAtTick','retryAfterTick','failures','progressReceiptIds']) && id(v.id) && id(v.npcId) && id(v.templateId)
    && positive(v.configRevision) && (v.parentId === null || id(v.parentId)) && ['long','medium'].includes(String(v.horizon))
    && validSource(v.source) && ['active','blocked','completed','cancelled'].includes(String(v.status))
    && typeof v.stepId === 'string' && /^step_[0-4]$/.test(v.stepId) && uint(v.startedTick)
    && (v.expiresAtTick === null || (uint(v.expiresAtTick) && v.expiresAtTick >= v.startedTick))
    && (v.retryAfterTick === null || uint(v.retryAfterTick)) && uint(v.failures, 2) && strings(v.progressReceiptIds, 4)
    && v.stepId === 'step_' + v.progressReceiptIds.length;
}
function validActivity(v: unknown): v is ActivityInstance {
  if(v!==null&&typeof v==='object'&&validatedActivities.has(v as ActivityInstance))return true;
  if (!record(v, ['id','version','npcIds','capabilityId','owner','goalId','candidate','phase','phaseSeq','configRevision',
    'startedTick','dueTick','expiresAtTick','remainingTicks','resumes','stationId','completionKey'],['cancelReason'])) return false;
  if(Object.hasOwn(v,'cancelReason')&&(v.phase!=='cancelled'||typeof v.cancelReason!=='string'||!cancellationReasons.includes(v.cancelReason)))return false;
  const c = parseCandidate(v.candidate);
  return c.ok && id(v.id) && v.version === 1 && strings(v.npcIds, 2) && v.npcIds.length > 0 && v.npcIds[0] === c.value.npcId
    && v.capabilityId === c.value.capabilityId && v.owner === 'rule_life' && v.goalId === c.value.goalId
    && ['reserved','running','suspended','completed','cancelled'].includes(String(v.phase)) && uint(v.phaseSeq, 8)
    && v.configRevision === c.value.configRevision && uint(v.startedTick) && uint(v.dueTick) && uint(v.expiresAtTick)
    && v.dueTick >= v.startedTick && v.expiresAtTick >= v.dueTick && v.expiresAtTick - v.startedTick <= 8
    && uint(v.remainingTicks, 4) && uint(v.resumes, 1) && (v.stationId === null || id(v.stationId))
    && (c.value.command.action === 'maintain_station' ? v.stationId === c.value.command.stationId : v.stationId === null)
    && v.completionKey === v.id + ':done' && v.npcIds.length === (c.value.command.action === 'exchange_known_fact' ? 2 : 1)
    && (c.value.command.action !== 'exchange_known_fact' || v.npcIds[1] === c.value.command.targetNpcId);
}
/** Unknown or corrupt saves are refused without rewriting their bytes. */
export function parseLedger(raw: unknown): SimulationResult<SimulationLedger> {
  try {
    if(raw!==null&&typeof raw==='object'&&validatedLedgers.has(raw as SimulationLedger))return {ok:true,value:raw as SimulationLedger};
    if (!record(raw, ['version','ruleRevision','lastTick','serial','goals','activities','completionHighWater'],['retiredThrough','lastPulseTick','activityHistory','lifePlans']))
      return { ok: false, reason: 'invalid_config' };
    if(Object.hasOwn(raw,'lifePlans')&&!validLifePlans(raw.lifePlans))return {ok:false,reason:'invalid_config'};
    if(Object.hasOwn(raw,'activityHistory')) {
      if(!uint(raw.lastTick)||!array(raw.activityHistory,HISTORY_ACTOR_LIMIT))return {ok:false,reason:'invalid_config'};
      const actors=new Set<string>();
      for(const h of raw.activityHistory){
        if(!record(h,['npcId','lastStartedTick','completed'])||!id(h.npcId)||actors.has(h.npcId)
          ||!uint(h.lastStartedTick,raw.lastTick)||!array(h.completed,HISTORY_ACTIONS.length+1))return {ok:false,reason:'invalid_config'};
        actors.add(h.npcId);const actions=new Set<string>();
        for(const c of h.completed){
          if(!record(c,['action','startedTick'],['routineId'])||!HISTORY_ACTIONS.includes(c.action as typeof HISTORY_ACTIONS[number])
            ||(c.action==='perform_routine'?!isRoutineId(c.routineId):Object.hasOwn(c,'routineId'))
            ||!uint(c.startedTick,h.lastStartedTick))return {ok:false,reason:'invalid_config'};
          const key=c.action==='perform_routine'?'perform_routine:'+c.routineId:String(c.action);
          if(actions.has(key))return {ok:false,reason:'invalid_config'};actions.add(key);
        }
      }
    }
    if (raw.version !== 1) return { ok: false, reason: 'version_changed' };
    if(Object.hasOwn(raw,'lastPulseTick')&&(!uint(raw.lastPulseTick)||!uint(raw.lastTick)||raw.lastPulseTick>raw.lastTick))return {ok:false,reason:'invalid_config'};
    if(Object.hasOwn(raw,'retiredThrough')&&(!uint(raw.retiredThrough)||!uint(raw.serial)||raw.retiredThrough>raw.serial))return {ok:false,reason:'invalid_config'};
    if (!positive(raw.ruleRevision) || !uint(raw.lastTick) || !uint(raw.serial)
      || !array(raw.goals, LEDGER_LIMITS.goals) || !raw.goals.every(validGoal)
      || !array(raw.activities, LEDGER_LIMITS.activities) || !raw.activities.every(validActivity)
      || !raw.completionHighWater || typeof raw.completionHighWater !== 'object' || Array.isArray(raw.completionHighWater))
      return { ok: false, reason: 'invalid_config' };
    const keys=Reflect.ownKeys(raw.completionHighWater);
    if (keys.some(k=>typeof k!=='string') || !record(raw.completionHighWater,keys as string[]))return {ok:false,reason:'invalid_config'};
    const entries = Object.entries(raw.completionHighWater);
    const floor=typeof raw.retiredThrough==='number'?raw.retiredThrough:0;
    if(floor>0&&(entries.some(([key])=>{const serial=activitySerial(key);return serial!==null&&serial<=floor;})
      ||raw.activities.some(a=>{const serial=activitySerial(a.id);return serial!==null&&serial<=floor;})))return {ok:false,reason:'invalid_config'};
    if (entries.length > LEDGER_LIMITS.highWater
      || entries.some(([k,v]) => !id(k) || !uint(v, 8))) return { ok: false, reason: 'invalid_config' };
    const actorLocks = new Set<string>(), stationLocks = new Set<string>(), activityIds = new Set<string>(), goalIds = new Set<string>();
    for (const g of raw.goals) { if (goalIds.has(g.id)) return { ok:false,reason:'invalid_config' }; goalIds.add(g.id); }
    const perNpc = new Map<string, RuleGoal[]>();
    for (const g of raw.goals) { const list = perNpc.get(g.npcId) ?? []; list.push(g); perNpc.set(g.npcId,list); }
    for (const list of perNpc.values()) if (list.length > 3 || list.filter(g=>g.horizon==='long').length > 1
      || list.filter(g=>g.horizon==='medium').length>2) return {ok:false,reason:'invalid_config'};
    for (const a of raw.activities) {
      // Terminal audit history may reference a previous day's replaced goal. Live work may not.
      if (activityIds.has(a.id) || a.startedTick > raw.lastTick || (liveActivity(a) && a.goalId !== null && !goalIds.has(a.goalId))) return {ok:false,reason:'invalid_config'};
      activityIds.add(a.id);
      if (!liveActivity(a)) {
        if (!Object.hasOwn(raw.completionHighWater,a.id) || (raw.completionHighWater as Record<string,number>)[a.id] !== a.phaseSeq) return {ok:false,reason:'invalid_config'};
        continue;
      }
      if (Object.hasOwn(raw.completionHighWater,a.id)) return {ok:false,reason:'invalid_config'};
      for (const actor of a.npcIds) { if (actorLocks.has(actor)) return {ok:false,reason:'invalid_config'}; actorLocks.add(actor); }
      if (a.stationId) { if (stationLocks.has(a.stationId)) return {ok:false,reason:'invalid_config'}; stationLocks.add(a.stationId); }
    }
    const value=copyValidatedLedger(raw as unknown as SimulationLedger);
    validatedLedgers.add(value);
    for(const g of value.goals)validatedGoals.add(g);
    for(const a of value.activities)validatedActivities.add(a);
    return { ok: true, value };
  } catch { return { ok: false, reason: 'invalid_config' }; }
}
export function emptyLedger(revision = 1): SimulationLedger {
  return frozen({ version: 1, ruleRevision: revision, lastTick: 0, serial: 0, goals: [], activities: [], completionHighWater: {} });
}
export const sameLedger = (a: SimulationLedger,b: SimulationLedger): boolean => canonical(a) === canonical(b);
