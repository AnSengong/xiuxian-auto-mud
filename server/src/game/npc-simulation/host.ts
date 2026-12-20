import { currentTransactionContext } from '../../db/driver.ts';
import type { RuleEventRow } from '../../db/repositories/event-repo.ts';
import type { GameEvent } from '../../domain/types.ts';
import type { RuleAuthority, RulePermit } from '../../domain/npc-simulation/authorization.ts';
import type { PerceptionSnapshot, RuleCandidate, SimulationResult, SimulationRejection } from '../../domain/npc-simulation/contracts.ts';
import type { ActivityInstance, ActivityReceipt, SimulationLedger } from '../../domain/npc-simulation/lifecycle.ts';
import type { SimulationReadPort } from '../../domain/npc-simulation/ports.ts';
import type { SimulationTrace } from '../../domain/npc-simulation/ports.ts';
import { decideRule, type DecisionContext, type RuleDecision } from '../../domain/npc-simulation/decision.ts';
import { planGoals, progressGoal } from '../../domain/npc-simulation/goals.ts';
import { canonical, frozen, uint } from '../../domain/npc-simulation/shape.ts';
import { emptyLedger, LEDGER_LIMITS, liveActivity, parseLedger, retiredActivity } from '../../domain/npc-simulation/state.ts';
import { compactLedger, compactForCapacity, completedActionsSince } from '../../domain/npc-simulation/compaction.ts';
import { continueScheduledCandidate } from '../../domain/npc-simulation/continuation.ts';
import { isCompiled, parseCandidate, type CompiledConfiguration } from '../../domain/npc-simulation/validation.ts';
import type {SimulationActions} from './actions.ts';
import {completionActionKey} from '../../domain/npc-simulation/routines.ts';

/** Trusted, server-only original Runtime seam. No production adapter/clock is installed by P2.
 * atomic MUST roll back publish and save together and must return synchronously.
 * load/save refer to one versioned aggregate, not a second NPC/identity/inventory store.
 */
export interface SimulationHostPort {
  atomic<T>(fn: () => T): T;
  load(): unknown | null;
  save(ledger: SimulationLedger): void;
  publish(events: readonly GameEvent[]): readonly number[];
  eventRow(id: number): RuleEventRow | null;
  actions?:SimulationActions;
}
function synchronous<T>(v: T): T {
  if (v && (typeof v === 'object' || typeof v === 'function') && typeof (v as {then?:unknown}).then === 'function') throw Error('async_simulation_port');
  return v;
}
const supported = new Set(['stay','rest','maintain_station','observe_here']);
const unavailable = (s: PerceptionSnapshot): boolean => s.departed || s.asleep || s.headingHome;

/** All writes are opt-in and synchronous. No timer, AI, global registration or movement bypass. */
export function createSimulationHost(port: SimulationHostPort, authority: RuleAuthority, revision = 1,
  options:Readonly<{scheduledContinuation?:boolean}> = {}) {
  let enabled=false, busy=false;
  const attested=new WeakSet<ActivityReceipt>();
  for (const name of ['atomic','load','save','publish','eventRow'] as const)
    if (port[name].constructor.name==='AsyncFunction') throw Error('async_simulation_port');
  function evaluate(config:CompiledConfiguration,read:SimulationReadPort,context:Pick<DecisionContext,'personality'|'eventDestinations'>):SimulationResult<RuleDecision & {trace:SimulationTrace}> {
    if(!enabled)return {ok:false,reason:'disabled'};
    if(!isCompiled(config))return {ok:false,reason:'invalid_config'};
    try {
      const loaded=synchronous(port.load()), l=parseLedger(loaded===null?emptyLedger(revision):loaded);if(!l.ok)return l;
      if(l.value.ruleRevision!==revision)return {ok:false,reason:'version_changed'};
      const s=read.snapshot(config.binding);if(!s.ok)return s;
      if(s.value.worldTick<l.value.lastTick)return {ok:false,reason:'stale'};
      const goals=planGoals(config,s.value,l.value.goals.filter(g=>g.npcId===config.binding.id));if(!goals.ok)return goals;
      const snapshot={...s.value,knownSources:s.value.knownSources.filter(k=>read.verifySource(config.binding.id,k.ref).ok),
        recall:s.value.recall.filter(m=>read.verifySource(config.binding.id,m.source).ok)};
      const completedToday=completedActionsSince(l.value,config.binding.id,snapshot.worldTick-snapshot.hour);
      const result=decideRule({config,snapshot,permissions:authority.permissions(config),goals:goals.value,completedToday,...context});if(!result.ok)return result;
      const trace:SimulationTrace={npcId:config.binding.id,trigger:result.value.selected.sources[0],worldTick:snapshot.worldTick,
        candidates:result.value.candidates.map(c=>c.id),selectedId:result.value.selected.id,deniedBy:null,nextWakeTick:result.value.nextWakeTick};
      return {ok:true,value:frozen({...result.value,trace})};
    }catch{return {ok:false,reason:'source_invalid'};}
  }
  function transact<T>(fn:(l:SimulationLedger)=>SimulationResult<{ledger:SimulationLedger; value:T}>): SimulationResult<T> {
    if (!enabled) return {ok:false,reason:'disabled'};
    if (busy) return {ok:false,reason:'owner_conflict'};
    busy=true;
    try {
      return synchronous(port.atomic(()=>{
        currentTransactionContext(); // A string/callback alone cannot pretend to be a SQLite transaction.
        const loaded=synchronous(port.load()), parsed=parseLedger(loaded===null?emptyLedger(revision):loaded);
        if (!parsed.ok) return parsed;
        if (parsed.value.ruleRevision!==revision) return {ok:false,reason:'version_changed'} as const;
        const result=fn(parsed.value); if (!result.ok) return result;
        const valid=parseLedger(result.value.ledger); if (!valid.ok) throw Error('invalid_next_simulation_ledger');
        synchronous(port.save(valid.value));
        return {ok:true,value:result.value.value} as const;
      }));
    } catch {return {ok:false,reason:'persistence_failed'};}
    finally {busy=false;}
  }
  function receipt(a:ActivityInstance,s:PerceptionSnapshot,outcome:'completed'|'cancelled',actionIds:readonly number[]=[]):ActivityReceipt {
    const actor='npc-rule-life:'+a.id+':'+a.phaseSeq;
    const text='rule_life/'+a.candidate.command.action+'/'+outcome;
    // Internal audit only. No npcId/knowledgeSource: deriveRelations must not treat this as a player deed.
    const event:GameEvent={t:'sys',text,actor,loc:a.candidate.actorAt,audience:'self',...(actionIds.length?{causeEventId:actionIds[0]}:{})};
    const ids=synchronous(port.publish([event]));
    if (!Array.isArray(ids) || ids.length!==1 || !Number.isSafeInteger(ids[0]) || ids[0]<=0) throw Error('missing_real_event');
    const row=synchronous(port.eventRow(ids[0]));
    if (!row || row.id!==ids[0] || row.kind!=='sys' || row.tick!==s.worldTick || row.actor!==actor
      || row.audience!=='self' || row.loc!==a.candidate.actorAt || row.text!==text || row.polishText!==null) throw Error('invalid_committed_event');
    const r:ActivityReceipt=frozen({activityId:a.id,phaseSeq:a.phaseSeq,completionKey:a.completionKey,npcIds:a.npcIds,
      outcome,worldTick:s.worldTick,eventIds:[...actionIds,...ids],sourcePolicy:'new_rule_activity_completion'});
    attested.add(r); return r;
  }
  function begin(config:CompiledConfiguration, raw:RuleCandidate, permit:RulePermit, read:SimulationReadPort):SimulationResult<ActivityInstance> {
    return transact<ActivityInstance>(l=>{
      if (!isCompiled(config)) return {ok:false,reason:'invalid_config'};
      const parsed=parseCandidate(raw);if(!parsed.ok)return parsed;
      const c=parsed.value;
      const external=!supported.has(c.command.action);
      if (external&&!port.actions) return {ok:false,reason:'unsupported_executor'};
      const consumed=authority.consume(permit,config,c,read);if(!consumed.ok)return consumed;
      if(external){const checked=synchronous(port.actions!.check(config,c,l));if(!checked.ok)return checked;}
      const snapshot=read.revalidate(c);if(!snapshot.ok)return snapshot;
      const s=snapshot.value;
      if (s.worldTick<l.lastTick || !uint(s.worldTick,Number.MAX_SAFE_INTEGER-8) || !uint(l.serial,Number.MAX_SAFE_INTEGER-1))return {ok:false,reason:'stale'};
      const station=c.command.action==='maintain_station'?c.command.stationId:null;
      if (['maintain_station','observe_here','perform_routine'].includes(c.command.action)
        && completedActionsSince(l,c.npcId,s.worldTick-s.hour).includes(completionActionKey(c.command)))return {ok:false,reason:'already_completed'};
      const active=l.activities.filter(liveActivity);
      const npcIds=c.command.action==='exchange_known_fact'?[c.npcId,c.command.targetNpcId]:[c.npcId];
      if (active.some(a=>a.npcIds.some(id=>npcIds.includes(id)) || (station!==null&&a.stationId===station)))return {ok:false,reason:'owner_conflict'};
      const goals=planGoals(config,s,l.goals.filter(g=>g.npcId===c.npcId));if(!goals.ok)return goals;
      if (c.goalId!==null&&!goals.value.some(g=>g.id===c.goalId&&g.status==='active'))return {ok:false,reason:'source_invalid'};
      const retained=l.activities.filter(a=>liveActivity(a) || a.startedTick>=s.worldTick-12);
      if (retained.length>=LEDGER_LIMITS.activities || Object.keys(l.completionHighWater).length>=LEDGER_LIMITS.highWater)return {ok:false,reason:'owner_conflict'};
      const id='rule_activity_'+(l.serial+1);
      if (l.activities.some(a=>a.id===id)||Object.hasOwn(l.completionHighWater,id))return {ok:false,reason:'already_completed'};
      const a:ActivityInstance=frozen({id,version:1,npcIds,capabilityId:c.capabilityId,owner:'rule_life',goalId:c.goalId,
        candidate:c,phase:'running',phaseSeq:1,configRevision:config.revision,startedTick:s.worldTick,dueTick:s.worldTick+(external?0:1),
        expiresAtTick:s.worldTick+8,remainingTicks:external?0:1,resumes:0,stationId:station,completionKey:id+':done'});
      const ledger={...l,lastTick:s.worldTick,serial:l.serial+1,goals:[...l.goals.filter(g=>g.npcId!==c.npcId),...goals.value],activities:[...retained,a]};
      return {ok:true,value:{ledger,value:a}};
    });
  }
  function advance(config:CompiledConfiguration,activityId:string,read:SimulationReadPort):SimulationResult<ActivityInstance|ActivityReceipt> {
    return transact<ActivityInstance|ActivityReceipt>(l=>{
      if (!isCompiled(config))return {ok:false,reason:'invalid_config'};
      if (retiredActivity(l,activityId)||Object.hasOwn(l.completionHighWater,activityId))return {ok:false,reason:'already_completed'};
      const a=l.activities.find(x=>x.id===activityId);
      if (!a||a.npcIds[0]!==config.binding.id)return {ok:false,reason:'scope_denied'};
      const current=read.revalidate(a.candidate);if(!current.ok)return current;
      const s=current.value;
      if (s.worldTick<l.lastTick)return {ok:false,reason:'stale'};
      if (s.npcId!==config.binding.id || s.configRevision!==config.revision)return {ok:false,reason:'version_changed'};
      const changedRevision=a.configRevision!==config.revision;
      const blocked=s.strongOwners.filter(o=>o!=='player_session');
      let next:ActivityInstance=a;
      let outcome:'completed'|'cancelled'|null=null;
      let cancelReason:SimulationRejection='owner_conflict';
      let actionIds:readonly number[]=[];
      if (changedRevision || unavailable(s) || s.actorAt!==a.candidate.actorAt || !config.binding.allowedLocations.includes(s.actorAt)
        || s.worldTick>a.expiresAtTick || blocked.length || !authority.permissions(config).includes('rule_life')) {
        outcome='cancelled';cancelReason=changedRevision?'version_changed':unavailable(s)||s.actorAt!==a.candidate.actorAt?'actor_unavailable'
          :!config.binding.allowedLocations.includes(s.actorAt)?'scope_denied':s.worldTick>a.expiresAtTick?'expired':blocked.length?'owner_conflict':'unreviewed';
      }
      else if (s.strongOwners.includes('player_session')) {
        if (a.phase==='suspended') {
          if (s.worldTick>=a.expiresAtTick){outcome='cancelled';cancelReason='expired';}
        } else if(a.resumes>=1)outcome='cancelled';
        else next=frozen({...a,phase:'suspended',phaseSeq:a.phaseSeq+1,remainingTicks:Math.max(1,a.dueTick-s.worldTick)});
      } else if(a.phase==='suspended') {
        if(s.worldTick+a.remainingTicks>a.expiresAtTick){outcome='cancelled';cancelReason='expired';}
        else next=frozen({...a,phase:'running',phaseSeq:a.phaseSeq+1,resumes:1,dueTick:s.worldTick+a.remainingTicks});
      }
      else if(s.worldTick>=a.dueTick) {
        const c=options.scheduledContinuation===true?continueScheduledCandidate(config,a.candidate,s):
          {...a.candidate,basedOnTick:s.worldTick,expiresAtTick:s.worldTick+1};
        const p=authority.issue(config,c,read);
        const validated=p.ok?authority.consume(p.value,config,c,read):p;
        outcome=validated.ok?'completed':'cancelled';if(!validated.ok)cancelReason=validated.reason;
        if(outcome==='completed'&&!supported.has(c.command.action)){
          if(!port.actions){outcome='cancelled';cancelReason='unsupported_executor';}
          else {const executed=synchronous(port.actions.execute(config,c,l));if(executed.ok)actionIds=executed.value;else {outcome='cancelled';cancelReason=executed.reason;}}
        }
      }
      if (!outcome)return {ok:true,value:{ledger:{...l,lastTick:s.worldTick,activities:l.activities.map(x=>x.id===a.id?next:x)},value:next}};
      next=frozen({...a,phase:outcome,phaseSeq:a.phaseSeq+1,remainingTicks:0,...(outcome==='cancelled'?{cancelReason}:{})});
      const r=receipt(next,s,outcome,actionIds);
      const advancesGoal=['maintain_station','observe_here'].includes(a.candidate.command.action);
      const goals=l.goals.map(g=>g.id===a.goalId&&(advancesGoal||outcome==='cancelled')?progressGoal(g,r,x=>attested.has(x)):g);
      const cmd=a.candidate.command;
      const lifePlans=cmd.action==='perform_plan_step'?l.lifePlans?.map(p=>p.id===cmd.planId?{...p,
        cursor:outcome==='completed'?p.cursor+1:p.cursor,
        status:outcome==='cancelled'?'cancelled' as const:p.cursor+1===p.draft!.steps.length?'completed' as const:'ready' as const,
        reason:outcome==='cancelled'?cancelReason:'executed'}:p):l.lifePlans;
      return {ok:true,value:{ledger:{...l,lastTick:s.worldTick,activities:l.activities.map(x=>x.id===a.id?next:x),goals,
        ...(lifePlans?{lifePlans}:{}),
        completionHighWater:{...l.completionHighWater,[a.id]:next.phaseSeq}},value:r}};
    });
  }
  /** Explicit maintenance in the same original transaction; no timer or capacity-limit bypass. */
  function compact(reserveSlots=0):SimulationResult<{retiredThrough:number;remaining:number}> {
    if(!enabled)return {ok:false,reason:'disabled'};
    if(!uint(reserveSlots,LEDGER_LIMITS.activities))return {ok:false,reason:'invalid_config'};
    const compute=(l:SimulationLedger)=>reserveSlots?compactForCapacity(l,reserveSlots):compactLedger(l);
    const result=(l:SimulationLedger)=>({retiredThrough:l.retiredThrough??0,remaining:Object.keys(l.completionHighWater).length});
    // Read-only no-op avoids a full Runtime world snapshot/transaction every pulse.
    try {
      const loaded=synchronous(port.load()),parsed=parseLedger(loaded===null?emptyLedger(revision):loaded);
      if(!parsed.ok)return parsed;if(parsed.value.ruleRevision!==revision)return {ok:false,reason:'version_changed'};
      if(compute(parsed.value)===parsed.value)return {ok:true,value:result(parsed.value)};
    }catch{return {ok:false,reason:'persistence_failed'};}
    return transact(l=>{const next=compute(l);return {ok:true,value:{ledger:next,value:result(next)}};});
  }
  function checkpoint(tick:number):SimulationResult<null>{
    return transact(l=>!uint(tick)||tick<l.lastTick?{ok:false,reason:'stale'}:
      {ok:true,value:{ledger:{...l,lastTick:tick,lastPulseTick:tick},value:null}});
  }
  return {evaluate,begin,advance,compact,checkpoint,setEnabled(value:boolean){enabled=value===true;},isEnabled:()=>enabled};
}
