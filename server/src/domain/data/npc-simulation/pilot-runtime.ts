/** P3-E explicit local pilot package. Importing it creates no actor, timer, DB write or AI permission. */
import type {NpcDef} from '../../types.ts';
import type {RulePermission} from '../../npc-simulation/contracts.ts';
import {compileConfiguration} from '../../npc-simulation/validation.ts';
import {createRuleAuthority} from '../../npc-simulation/authorization.ts';
import {NPC_FIVE_PERSON_PILOT,NPC_PILOT_AUTHORING} from './pilot.ts';
import {NPC_PROFESSIONS} from './professions.ts';
import {SECTS} from '../sects.ts';
import {asPersonality} from '../persona.ts';

// Each line is an independent rule review (D-NPC-SIM-P3-E); no AI grants are present.
const reviewed:Readonly<Record<string,readonly RulePermission[]>>={
  zhaotieshan:['rule_life','station_maintenance','known_fact_exchange'],
  wangzhanggui:['rule_life','station_maintenance','known_fact_exchange'],
  custom_npc_qingshi_villager:['rule_life','rule_move','station_maintenance','known_fact_exchange'],
  custom_npc_qingshi_grocer:['rule_life','station_maintenance','known_fact_exchange'],
  qingyun_qingshi_patrol:['rule_life','rule_move','patrol_observation','known_fact_exchange'],
};
const lines:Readonly<Record<string,readonly string[]>>={
  qingshi_villager_v1:['“院里还有些活，忙完再去街上看看。”','“人来人往的事，也得亲眼见过才好说。”'],
  qingshi_grocer_v1:['“柜台得先收拾妥当。”','“买卖的事须按货单来，这会儿我先理理铺子。”'],
  qingshi_patrol_v1:['“北门到官道，我会照看。”','“路上的动静，亲眼见到才算数。”'],
};
export function compileNpcSimulationPilot(){
  const configurations=NPC_FIVE_PERSON_PILOT.map(b=>{const r=compileConfiguration(b,NPC_PROFESSIONS[b.professionId]);if(!r.ok)throw Error('invalid_pilot_configuration');return r.value;});
  const definitions:NpcDef[]=NPC_PILOT_AUTHORING.map(author=>{
    const c=configurations.find(c=>c.binding.id===author.npcId)!,b=c.binding;
    if(b.identity.kind!=='authored_draft'||b.identity.definitionRef!==author.definitionRef)throw Error('invalid_pilot_author');
    const faction=b.scope.kind==='sect'?SECTS[b.scope.sectId]?.name:'无门无派';if(!faction)throw Error('unknown_pilot_sect');
    const personality=asPersonality(b.identity.personality);if(!personality)throw Error('invalid_pilot_personality');
    return {key:author.npcId,name:author.name,tier:author.legacyTier,loc:author.home,home:author.home,realm0:author.realm0,
      origin:author.origin,occupation0:author.occupation0,faction0:faction,personality,
      desc:author.origin+'的'+author.occupation0+'。',lines:[...lines[author.definitionRef]]};
  });
  const grants=configurations.map(c=>({draft:{id:c.binding.ruleGrantRef,npcId:c.binding.id,permissions:[...reviewed[c.binding.id]],
    locations:[...c.binding.allowedLocations],scope:c.binding.scope,status:'pending_runtime_review' as const},configurationFingerprint:c.fingerprint,
    reviewDecisionId:'D-NPC-SIM-P3-E',revision:c.revision}));
  return {configurations,definitions,authority:createRuleAuthority(grants)};
}
