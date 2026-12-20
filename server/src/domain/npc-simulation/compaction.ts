import type {ActivityHistory,ActivityInstance,SimulationLedger} from './lifecycle.ts';
import {activitySerial,liveActivity,LEDGER_LIMITS} from './state.ts';
import {canonical} from './shape.ts';
import {completionActionKey} from './routines.ts';
const historyKey=(c:ActivityHistory['completed'][number])=>c.action==='perform_routine'?'perform_routine:'+c.routineId:c.action;

/** Maxima, not a second event log. Only committed terminal rows can extend this projection. */
function projectHistory(ledger:SimulationLedger,removed:readonly ActivityInstance[]):readonly ActivityHistory[]{
  const rows=new Map((ledger.activityHistory??[]).map(h=>[h.npcId,{...h,completed:[...h.completed]}]));
  for(const a of removed){
    if(liveActivity(a))throw Error('simulation_history_live');
    for(const npcId of a.npcIds){
      const h=rows.get(npcId)??{npcId,lastStartedTick:a.startedTick,completed:[]};
      h.lastStartedTick=Math.max(h.lastStartedTick,a.startedTick);
      if(a.phase==='completed'&&a.candidate.command.action!=='perform_plan_step'){
        const command=a.candidate.command,key=completionActionKey(command);
        const old=h.completed.find(c=>historyKey(c)===key);
        h.completed=h.completed.filter(c=>historyKey(c)!==key);
        h.completed.push({action:command.action,startedTick:Math.max(old?.startedTick??0,a.startedTick),
          ...(command.action==='perform_routine'?{routineId:command.routineId}:{})});
      }
      h.completed.sort((a,b)=>historyKey(a).localeCompare(historyKey(b)));rows.set(npcId,h);
    }
  }
  return [...rows.values()].sort((a,b)=>a.npcId.localeCompare(b.npcId));
}

export function completedActionsSince(ledger:SimulationLedger,npcId:string,dayStart:number):readonly string[]{
  return [...new Set([
    ...ledger.activities.filter(a=>a.phase==='completed'&&a.candidate.command.action!=='perform_plan_step'&&a.npcIds.includes(npcId)&&a.startedTick>=dayStart).map(a=>completionActionKey(a.candidate.command)),
    ...(ledger.activityHistory?.find(h=>h.npcId===npcId)?.completed??[]).filter(c=>c.startedTick>=dayStart).map(historyKey)
  ])];
}
export function occupiedThisTick(ledger:SimulationLedger,npcId:string,tick:number):boolean{
  return ledger.activities.some(a=>a.npcIds.includes(npcId)&&(liveActivity(a)||a.startedTick===tick))
    ||ledger.activityHistory?.some(h=>h.npcId===npcId&&h.lastStartedTick===tick)===true;
}

/** Explicit Clock admission maintenance. Original manual compaction keeps its history policy. */
export function compactForCapacity(ledger:SimulationLedger,reserveSlots:number):SimulationLedger{
  const next=compactLedger(ledger);
  if(next.activities.length+reserveSlots<=LEDGER_LIMITS.activities)return next;
  const activities=next.activities.filter(liveActivity);
  if(activities.length===next.activities.length)return next;
  const retained=new Set(activities.map(a=>a.id));
  return {...next,activities,activityHistory:projectHistory(ledger,ledger.activities.filter(a=>!retained.has(a.id)))};
}

/** Only a gap-free prefix proved by existing terminal records may be retired.
 * Preserve recent history (daily rules), every active activity and noncanonical legacy IDs. */
export function compactLedger(ledger:SimulationLedger):SimulationLedger {
  const retained=ledger.activities.filter(a=>liveActivity(a)||a.startedTick>=ledger.lastTick-12);
  const retainedIds=new Set(retained.map(a=>a.id));let floor=ledger.retiredThrough??0;
  while(floor<ledger.serial&&Object.hasOwn(ledger.completionHighWater,'rule_activity_'+(floor+1))&&!retainedIds.has('rule_activity_'+(floor+1)))floor++;
  if(floor===(ledger.retiredThrough??0))return ledger;
  const completionHighWater=Object.fromEntries(Object.entries(ledger.completionHighWater).filter(([key])=>{const serial=activitySerial(key);return serial===null||serial>floor;}));
  return {...ledger,retiredThrough:floor,completionHighWater,
    activities:ledger.activities.filter(a=>{const serial=activitySerial(a.id);return serial===null||serial>floor;})};
}

/** Repository invariant: a caller cannot invent proof, rewind the prefix, or drop exceptions. */
export function assertCompletionRetention(previous:SimulationLedger,next:SimulationLedger):void {
  const before=previous.retiredThrough??0,after=next.retiredThrough??0;
  if(after<before||after>previous.serial||after-before>Object.keys(previous.completionHighWater).length)throw Error('simulation_retirement_proof');
  if(after>(compactLedger(previous).retiredThrough??0))throw Error('simulation_retirement_proof');
  for(let serial=before+1;serial<=after;serial++)if(!Object.hasOwn(previous.completionHighWater,'rule_activity_'+serial))throw Error('simulation_retirement_proof');
  for(const[key,seq]of Object.entries(previous.completionHighWater)){
    const serial=activitySerial(key);
    if(next.completionHighWater[key]!==seq&&!(serial!==null&&serial<=after&&!Object.hasOwn(next.completionHighWater,key)))throw Error('simulation_watermark_loss');
  }
  const retained=new Set(next.activities.map(a=>a.id));
  const removed=previous.activities.filter(a=>!liveActivity(a)&&!retained.has(a.id));
  const changed=canonical(previous.activityHistory??[])!==canonical(next.activityHistory??[]);
  // Old aging compaction needs no daily projection; early removal must preserve its rule evidence.
  if(changed||(previous.activityHistory!==undefined&&removed.some(a=>a.startedTick>=previous.lastTick-12))){
    if(canonical(next.activityHistory??[])!==canonical(projectHistory(previous,removed)))throw Error('simulation_history_proof');
  }
}
