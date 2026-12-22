import {compileNpcSimulationClockPilot} from './clock-pilot.ts';
import {PROFESSION_ROUTINES} from './routines.ts';
import {compileConfiguration} from '../../npc-simulation/validation.ts';
import {createRuleAuthority} from '../../npc-simulation/authorization.ts';

/** D-NPC-SIM-P7-22: explicit five-person content revision. Existing permits only. */
export function compileNpcSimulationLifePilot(){
  const base=compileNpcSimulationClockPilot();
  const configurations=base.configurations.map(c=>{
    const routines=PROFESSION_ROUTINES[c.profession.id];if(!routines)throw Error('missing_pilot_routines');
    const profession={...c.profession,routines,...(c.profession.id==='villager'?{schedule:[
      {hours:[0,1,2,10,11],activity:'rest',place:'home'},
      {hours:[3,4,5,6],activity:'service',place:'work'},
      {hours:[7,8],activity:'social',place:'social'},
      {hours:[9],activity:'closing',place:'work'},
    ]}:{})};
    const parsed=compileConfiguration(c.binding,profession,3);if(!parsed.ok)throw Error('invalid_life_pilot');return parsed.value;
  });
  const authority=createRuleAuthority(configurations.map((c,i)=>({draft:{id:c.binding.ruleGrantRef,npcId:c.binding.id,
    permissions:base.authority.permissions(base.configurations[i]),locations:c.binding.allowedLocations,scope:c.binding.scope,status:'pending_runtime_review' as const},
    configurationFingerprint:c.fingerprint,revision:c.revision,reviewDecisionId:'D-NPC-SIM-P7-22'})));
  return {configurations,definitions:base.definitions,authority};
}
