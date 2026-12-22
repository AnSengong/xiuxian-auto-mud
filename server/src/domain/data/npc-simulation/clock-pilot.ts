import type {RulePermission} from '../../npc-simulation/contracts.ts';
import {compileConfiguration} from '../../npc-simulation/validation.ts';
import {createRuleAuthority} from '../../npc-simulation/authorization.ts';
import {compileNpcSimulationPilot} from './pilot-runtime.ts';

// D-NPC-SIM-P3-H: independent reviewed rows; product grade never conveys a permission.
const reviewed:Readonly<Record<string,readonly RulePermission[]>>={
  zhaotieshan:['rule_life','station_maintenance','known_fact_exchange'],
  wangzhanggui:['rule_life','station_maintenance','known_fact_exchange'],
  custom_npc_qingshi_villager:['rule_life','rule_move','station_maintenance','known_fact_exchange'],
  custom_npc_qingshi_grocer:['rule_life','station_maintenance','known_fact_exchange'],
  qingyun_qingshi_patrol:['rule_life','rule_move','patrol_observation','known_fact_exchange'],
};
/** Local acceptance package only. Original P1 draft remains an intentional denied-route regression. */
export function compileNpcSimulationClockPilot(){
  const original=compileNpcSimulationPilot();
  const configurations=original.configurations.map(c=>{
    const binding=c.binding.id==='qingyun_qingshi_patrol'?{...c.binding,
      places:{...c.binding.places,work:'guandao'},allowedLocations:['beimen','zhenzhong','guandao'],ruleGrantRef:'p3h_patrol_rule_life'}:c.binding;
    const result=compileConfiguration(binding,c.profession,2);if(!result.ok)throw Error('invalid_clock_pilot');return result.value;
  });
  const authority=createRuleAuthority(configurations.map(c=>({draft:{id:c.binding.ruleGrantRef,npcId:c.binding.id,
    permissions:[...reviewed[c.binding.id]],locations:[...c.binding.allowedLocations],scope:c.binding.scope,status:'pending_runtime_review' as const},
    configurationFingerprint:c.fingerprint,reviewDecisionId:'D-NPC-SIM-P3-H',revision:c.revision})));
  return {configurations,definitions:original.definitions,authority};
}
