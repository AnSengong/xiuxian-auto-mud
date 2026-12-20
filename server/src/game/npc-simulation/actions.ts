import type {WorldState,GameEvent} from '../../domain/types.ts';
import type {RuleAuthority} from '../../domain/npc-simulation/authorization.ts';
import type {RuleCandidate,SimulationResult} from '../../domain/npc-simulation/contracts.ts';
import {isCompiled,type CompiledConfiguration} from '../../domain/npc-simulation/validation.ts';
import {prepareRuleMove} from '../../domain/npc-simulation/rule-move.ts';
import {exchangeRuleFact} from '../../domain/npc-simulation/exchange.ts';
import {applyNpcIntentPhase} from '../../domain/world-tick.ts';
import {ruleEventRow} from '../../db/repositories/event-repo.ts';
import {createWorldReadPort} from './read.ts';
import {routineAt} from '../../domain/npc-simulation/routines.ts';
import {npcDefOf} from '../../domain/npc-registry.ts';
import {checkedLifeStep,type LifePlanAuthority} from '../../domain/npc-simulation/life-plan.ts';
import type {SimulationLedger} from '../../domain/npc-simulation/lifecycle.ts';

export interface SimulationActions {
  check(config:CompiledConfiguration,candidate:RuleCandidate,ledger?:SimulationLedger):SimulationResult<null>;
  execute(config:CompiledConfiguration,candidate:RuleCandidate,ledger?:SimulationLedger):SimulationResult<readonly number[]>;
}
export interface SimulationExecutionConfiguration {
  readonly configurations:readonly CompiledConfiguration[];
  readonly authority:RuleAuthority;
  readonly lifePlans?:LifePlanAuthority;
}
/** Private Runtime bridge: only events returned by the original rules reach publish. */
export function createRuntimeSimulationActions(world:()=>WorldState,setup:SimulationExecutionConfiguration,
  publish:(events:readonly GameEvent[])=>readonly number[]):SimulationActions {
  const configs=new Map<string,CompiledConfiguration>();
  for(const c of setup.configurations){if(!isCompiled(c)||configs.has(c.binding.id))throw Error('invalid_simulation_registration');configs.set(c.binding.id,c);}
  const authority=setup.authority;
  function check(config:CompiledConfiguration,c:RuleCandidate,ledger?:SimulationLedger):SimulationResult<null>{
    if(!isCompiled(config)||configs.get(config.binding.id)?.fingerprint!==config.fingerprint)return {ok:false,reason:'unregistered'};
    if(c.command.action!=='move_to'&&c.command.action!=='exchange_known_fact'&&c.command.action!=='perform_routine'&&c.command.action!=='perform_plan_step')return {ok:false,reason:'unsupported_executor'};
    const read=createWorldReadPort(world,config,ruleEventRow),p=authority.issue(config,c,read);
    if(!p.ok)return p;
    if(c.command.action==='perform_plan_step'){
      const s=read.snapshot(config.binding);
      if(!s.ok||!checkedLifeStep(setup.lifePlans,config,c,ledger,s.value))return {ok:false,reason:'ai_not_allowed'};
      const planId=c.command.planId,plan=ledger!.lifePlans!.find(x=>x.id===planId)!;
      const row=ruleEventRow(plan.rootEventId);
      const audit=ruleEventRow(plan.rootAuditId);
      if(!row||row.loc!==plan.at||row.audience!=='scene'||row.tick!==plan.createdTick||!audit
        ||audit.actor!=='npc-rule-life:'+plan.rootActivityId+':2'||audit.text!=='rule_life/perform_routine/completed'
        ||audit.raw.cause_event_id!==row.id)return {ok:false,reason:'source_invalid'};
    }
    if(c.command.action==='exchange_known_fact'){
      const target=configs.get(c.command.targetNpcId);
      if(!target||target.binding.id===config.binding.id)return {ok:false,reason:'unregistered'};
      const permissions=authority.permissions(target);
      if(!permissions.includes('rule_life')||!permissions.includes('known_fact_exchange'))return {ok:false,reason:'unreviewed'};
      const snapshot=createWorldReadPort(world,target,ruleEventRow).snapshot(target.binding);
      if(!snapshot.ok)return snapshot;
      const s=snapshot.value;
      if(s.actorAt!==c.actorAt||s.departed||s.asleep||s.headingHome||s.strongOwners.length||!target.binding.allowedLocations.includes(s.actorAt))return {ok:false,reason:'owner_conflict'};
    }
    return {ok:true,value:null};
  }
  return {check,execute(config,c,ledger){
    const checked=check(config,c,ledger);if(!checked.ok)return checked;
    const read=createWorldReadPort(world,config,ruleEventRow),p=authority.issue(config,c,read);if(!p.ok)return p;
    let events:readonly GameEvent[];
    if(c.command.action==='perform_plan_step'){
      const consumed=authority.consume(p.value,config,c,read);if(!consumed.ok)return consumed;
      const s=read.snapshot(config.binding);if(!s.ok)return s;
      const step=checkedLifeStep(setup.lifePlans,config,c,ledger,s.value),def=npcDefOf(world(),c.npcId);
      if(!step||!def)return {ok:false,reason:'ai_not_allowed'};
      // Non-numeric, stationary primitive: publication and the durable cursor commit together.
      events=[{t:'sys',text:def.name+step.text,npcId:c.npcId,loc:c.actorAt,audience:'scene'}];
    }else if(c.command.action==='perform_routine'){
      const consumed=authority.consume(p.value,config,c,read);if(!consumed.ok)return consumed;
      const w=world(),routine=routineAt(config,c.command.routineId,w.hour,c.actorAt),def=npcDefOf(w,c.npcId);
      if(!routine||!def)return {ok:false,reason:'scope_denied'};
      // The closed, non-numeric routine completes here. No player actor, Knowledge or AI trigger.
      events=[{t:'sys',text:def.name+routine.texts[(w.day-1)%routine.texts.length],npcId:c.npcId,loc:c.actorAt,audience:'scene'}];
    }else if(c.command.action==='move_to'){
      const prepared=prepareRuleMove(world(),config,c,p.value,authority,read);if(!prepared.ok)return prepared;
      const result=applyNpcIntentPhase(world(),[prepared.value.intent],{ruleMovePermit:prepared.value.permit});
      if(!result.outcomes[0]?.ok)return {ok:false,reason:'actor_unavailable'};
      events=result.events;
    }else if(c.command.action==='exchange_known_fact'){
      const target=configs.get(c.command.targetNpcId)!;
      const result=exchangeRuleFact(world(),config,target,c,p.value,authority,read,createWorldReadPort(world,target,ruleEventRow));
      if(!result.ok)return result;events=result.value;
    }else return {ok:false,reason:'unsupported_executor'};
    // Exceptions must escape to the original world-snapshot transaction, never become a normal rejection.
    const ids=publish(events);
    if(ids.length!==events.length||ids.length!==1||ids.some(id=>!Number.isSafeInteger(id)||id<=0||ruleEventRow(id)?.tick!==world().tick))throw Error('invalid_simulation_action_events');
    return {ok:true,value:ids};
  }};
}
