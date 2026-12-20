import type { GameEvent } from '../../domain/types.ts';
import { array, record, id, frozen } from '../../domain/npc-simulation/shape.ts';

/** Only the closed internal phase audit belongs to this adapter; no general Action/Event input. */
export function simulationAuditEvents(input:readonly GameEvent[],actionEventId?:number):GameEvent[] {
  if(!array(input,1)||input.length!==1)throw Error('invalid_simulation_audit');
  const e=input[0];
  if(!record(e,['t','text','actor','loc','audience'],['causeEventId'])||e.t!=='sys'||e.audience!=='self'||!id(e.loc)
    ||typeof e.actor!=='string'||!/^npc-rule-life:rule_activity_[1-9][0-9]*:[1-8]$/.test(e.actor)
    ||typeof e.text!=='string'||!/^rule_life\/(stay|rest|maintain_station|observe_here|move_to|exchange_known_fact|perform_routine|perform_plan_step)\/(completed|cancelled)$/.test(e.text))
    throw Error('invalid_simulation_audit');
  const physical=/^rule_life\/(move_to|exchange_known_fact|perform_routine|perform_plan_step)\/completed$/.test(e.text);
  if(physical?(!Number.isSafeInteger(actionEventId)||(actionEventId??0)<=0||e.causeEventId!==actionEventId)
    :(Object.hasOwn(e,'causeEventId')||actionEventId!==undefined))throw Error('invalid_simulation_action_receipt');
  return frozen(input) as GameEvent[];
}
