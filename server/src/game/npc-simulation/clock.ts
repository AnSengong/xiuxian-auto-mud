import type {WorldState} from '../../domain/types.ts';
import {parseLedger,liveActivity,LEDGER_LIMITS} from '../../domain/npc-simulation/state.ts';
import {occupiedThisTick} from '../../domain/npc-simulation/compaction.ts';
import type {SimulationExecutionConfiguration} from './actions.ts';
import {createSimulationHost,type SimulationHostPort} from './host.ts';
import {createWorldReadPort} from './read.ts';
import type {CompiledConfiguration} from '../../domain/npc-simulation/validation.ts';
import {hasActiveTransaction} from '../../db/driver.ts';
import {setImmediate as yieldImmediate} from 'node:timers/promises';
import {createLifePlanRunner} from './life-plan-runner.ts';

export interface SimulationPulseOptions {
  budgetMs?:number;
  isCurrent?:()=>boolean;
  yieldControl?:()=>Promise<void>;
}
type PulseResult={tick:number;duplicate:boolean;begun:number;cancelled?:boolean};

/** Shared synchronous units after the original world commit; optional yields between units. */
export function createSimulationClock(world:()=>WorldState,port:SimulationHostPort,setup:SimulationExecutionConfiguration,
  options:Readonly<{planningNpcIds?:readonly string[]}>={}){
  const host=createSimulationHost(port,setup.authority,1,{scheduledContinuation:true});host.setEnabled(true);
  const configs=new Map(setup.configurations.map(c=>[c.binding.id,c]));
  const planning=new Set(options.planningNpcIds??[]);
  if(planning.size!==(options.planningNpcIds?.length??0)||[...planning].some(id=>!configs.has(id)))throw Error('invalid_simulation_planning_roster');
  const reads=new Map(setup.configurations.map(c=>[c.binding.id,createWorldReadPort(world,c,port.eventRow)]));
  const life=setup.lifePlans?createLifePlanRunner(world,port,setup):null;
  function advance(c:CompiledConfiguration,id:string){
    const result=checked(host.advance(c,id,reads.get(c.binding.id)!));
    if(result.ok&&'outcome'in result.value)life?.observe(c,result.value);
    return result;
  }
  let blockedTick=-1,blocked=new Set<string>();
  let enabled=true,busy=false,pending:Promise<PulseResult>|null=null,pendingTick=-1;
  function ledger(){const result=parseLedger(port.load());if(!result.ok)throw Error('invalid_clock_ledger');return result.value;}
  function checked<T extends {ok:boolean}>(result:T):T{if(!result.ok&&'reason'in result&&result.reason==='persistence_failed')throw Error('simulation_clock_persistence_failed');return result;}
  const fallback=(c:CompiledConfiguration)=>{
    const read=reads.get(c.binding.id)!;
    const d=host.evaluate(c,read,{personality:read.personality(),eventDestinations:read.destinations()});
    return d.ok&&d.value.selected.command.action==='stay'&&d.value.selected.reasons.length===1&&d.value.selected.reasons[0]==='rule_fallback';
  };
  /** Read-only rule window, not AI authorization. Every guard re-evaluates current rules. */
  function planningWindow(c:CompiledConfiguration):boolean{
    if(!enabled)return false;
    if(!planning.has(c.binding.id)||configs.get(c.binding.id)?.fingerprint!==c.fingerprint)return false;
    const tick=world().tick;
    if(blockedTick===tick&&blocked.has(c.binding.id))return false;
    if(occupiedThisTick(ledger(),c.binding.id,tick))return false;
    return fallback(c);
  }
  function blockUnavailable(tick:number,unavailable:ReadonlySet<string>){
    if(blockedTick!==tick){blockedTick=tick;blocked=new Set();}
    // Existing non-coexisting actors retain their original cancellation/retry behavior.
    for(const id of unavailable)if(planning.has(id))blocked.add(id);
  }
  function initialPass(tick:number){
    const initial=ledger();
    if(initial.lastPulseTick!==undefined&&tick<=initial.lastPulseTick)return {tick,duplicate:true,begun:0};
    if(tick<initial.lastTick)throw Error('stale_simulation_clock');
    return initial.activities.filter(liveActivity).map(a=>({id:a.id,npcIds:[...a.npcIds]}));
  }
  function beginOne(c:CompiledConfiguration,tick:number):number{
      if(blocked.has(c.binding.id))return 0;
      // Partial pass retries never begin a second activity for this actor in the same tick.
      const current=ledger();
      if(occupiedThisTick(current,c.binding.id,tick))return 0;
      // Capacity is shared by the whole pass; no per-actor doomed admission transactions.
      if(current.activities.length>=LEDGER_LIMITS.activities||Object.keys(current.completionHighWater).length>=LEDGER_LIMITS.highWater)return -1;
      const read=reads.get(c.binding.id)!,decision=checked(host.evaluate(c,read,{personality:read.personality(),eventDestinations:read.destinations()}));
      if(!decision.ok)return 0;
      // Only explicitly opted-in idle actors yield a window. Never suppress a concrete rule choice.
      if(planning.has(c.binding.id)&&fallback(c))return 0;
      const candidate=life?.candidate(c,decision.value.selected)??decision.value.selected;
      const begin=(candidate:typeof decision.value.selected)=>{
        const permit=setup.authority.issue(c,candidate,read);return permit.ok?checked(host.begin(c,candidate,permit.value,read)):permit;
      };
      let activity=begin(candidate);
      if(!activity.ok&&candidate.command.action==='perform_plan_step')activity=begin(decision.value.selected);
      if(!activity.ok)return 0;
      if(activity.value.dueTick<=tick)advance(c,activity.value.id);
      return 1;
  }
  /** Only IDs/configuration survive a yield; snapshots and permits stay inside synchronous units. */
  function* pass(tick:number,progress={begun:0}):Generator<void,PulseResult,void>{
    const initial=initialPass(tick);if(!Array.isArray(initial))return initial;
    for(const a of initial){
      if(a.npcIds.some(id=>blocked.has(id)))continue;
      const c=configs.get(a.npcIds[0]);if(!c)throw Error('unregistered_clock_activity');
      advance(c,a.id);yield;
    }
    checked(host.compact(setup.configurations.length));yield;
    for(const c of setup.configurations){const n=beginOne(c,tick);if(n<0)break;progress.begun+=n;yield;}
    checked(host.checkpoint(tick));return {tick,duplicate:false,begun:progress.begun};
  }
  function pulse(unavailable:ReadonlySet<string>=new Set()):PulseResult{
    if(!enabled)throw Error('simulation_clock_disabled');if(busy)throw Error('simulation_clock_busy');
    const tick=world().tick;blockUnavailable(tick,unavailable);busy=true;
    try{const steps=pass(tick);let next=steps.next();while(!next.done)next=steps.next();return next.value;}finally{busy=false;}
  }
  function pulseAsync(unavailable:ReadonlySet<string>=new Set(),options:SimulationPulseOptions={}):Promise<PulseResult>{
    if(hasActiveTransaction())throw Error('async_simulation_transaction');
    const budget=options.budgetMs??8;if(!Number.isFinite(budget)||budget<0||budget>100)throw Error('invalid_simulation_slice_budget');
    const tick=world().tick;
    if(pending){if(pendingTick!==tick)throw Error('simulation_clock_busy');blockUnavailable(tick,unavailable);return pending;}
    if(busy)throw Error('simulation_clock_busy');blockUnavailable(tick,unavailable);busy=true;pendingTick=tick;
    const task=Promise.resolve().then(async()=>{
      const progress={begun:0},steps=pass(tick,progress);let since=performance.now();
      try{while(true){
        if(hasActiveTransaction())throw Error('async_simulation_transaction');
        if(!enabled||world().tick!==tick||options.isCurrent?.()===false)return {tick,duplicate:false,begun:progress.begun,cancelled:true};
        const next=steps.next();if(next.done)return next.value;
        if(performance.now()-since>=budget){await (options.yieldControl?.()??yieldImmediate());since=performance.now();}
      }}finally{steps.return({tick,duplicate:false,begun:0,cancelled:true});}
    });
    pending=task;void task.then(()=>{pending=null;busy=false;},()=>{pending=null;busy=false;});return task;
  }
  return {pulse,pulseAsync,planningWindow,stop(){enabled=false;host.setEnabled(false);life?.stop();},
    drain:async()=>{await pending?.catch(()=>undefined);await life?.drain();}};
}
