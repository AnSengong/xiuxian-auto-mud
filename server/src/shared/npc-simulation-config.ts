/** Shared-server startup opt-in only. Private workers never read this setting. */
export function readNpcSimulationPilotEnabled(value = process.env.NPC_SIMULATION_PILOT): boolean {
  if (value === undefined || value === '0') return false;
  if (value === '1') return true;
  throw new Error('invalid_NPC_SIMULATION_PILOT_expected_0_or_1');
}

export function readNpcSimulationAiPlansEnabled(value=process.env.NPC_SIMULATION_AI_PLANS):boolean {
  if(value===undefined||value==='0')return false;
  if(value==='1')return true;
  throw Error('invalid_NPC_SIMULATION_AI_PLANS_expected_0_or_1');
}
