import type {WorldState} from '../types.ts';
import type {NpcIntent} from '../npc-intent.ts';
import type {RuleAuthority,RulePermit} from './authorization.ts';
import type {RuleCandidate,SimulationResult} from './contracts.ts';
import type {SimulationReadPort} from './ports.ts';
import type {CompiledConfiguration} from './validation.ts';
import {canonical,frozen} from './shape.ts';
import {stepToward} from '../npc-move.ts';

export interface RuleMovePermit {readonly kind:'npc_simulation_rule_move'}
const issued=new WeakMap<RuleMovePermit,{world:WorldState;intent:string;used:boolean;current:()=>boolean}>();
export function prepareRuleMove(w:WorldState,config:CompiledConfiguration,c:RuleCandidate,token:RulePermit,authority:RuleAuthority,read:SimulationReadPort):SimulationResult<{intent:NpcIntent;permit:RuleMovePermit}> {
  if(c.command.action!=='move_to')return {ok:false,reason:'unsupported_executor'};
  const allowed=authority.consume(token,config,c,read);if(!allowed.ok)return allowed;
  if(w.tick!==c.basedOnTick||w.npc[c.npcId]?.loc!==c.actorAt)return {ok:false,reason:'stale'};
  const step=stepToward(c.actorAt,c.command.targetLocationId);
  if(!step||!config.binding.allowedLocations.includes(step.dest))return {ok:false,reason:'scope_denied'};
  const intent:NpcIntent=frozen({seq:w.tick+1,actorId:c.npcId,intentType:'move_to',targetLocation:c.command.targetLocationId,
    reason:'npc_simulation_rule',basedOnFacts:[],basedOnWorldTick:w.tick,validUntilTick:c.expiresAtTick,confidence:1,prerequisite:{actorAt:c.actorAt}});
  const permit:RuleMovePermit=Object.freeze({kind:'npc_simulation_rule_move'});
  const candidate=frozen(c); // Later caller mutations must never weaken the execution-time review.
  issued.set(permit,{world:w,intent:canonical(intent),used:false,current:()=>{
    if(w.tick!==candidate.basedOnTick||w.npc[candidate.npcId]?.loc!==candidate.actorAt)return false;
    const fresh=authority.issue(config,candidate,read);return fresh.ok&&authority.consume(fresh.value,config,candidate,read).ok;
  }});
  return {ok:true,value:{intent,permit}};
}
export function acceptsRuleMove(w:WorldState,i:NpcIntent,p:RuleMovePermit|undefined):boolean {
  try{const saved=p&&issued.get(p);return !!saved&&!saved.used&&saved.world===w&&saved.intent===canonical(i)&&saved.current();}catch{return false;}
}
export function consumeRuleMove(w:WorldState,i:NpcIntent,p:RuleMovePermit):boolean {
  if(!acceptsRuleMove(w,i,p))return false;issued.get(p)!.used=true;return true;
}
