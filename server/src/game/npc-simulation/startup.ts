import {compileNpcSimulationLifePilot} from '../../domain/data/npc-simulation/life-pilot.ts';
import {prepareSimulationRoster,validateSimulationRoster} from './registration.ts';
import {registerNpcSimulationRoster,configureNpcSimulationClock,npcSimulationSchedulingStatus,world} from '../runtime.ts';
import {assertPersistedNpcAuthor,withAuthoredNpcRegistry} from '../../domain/npc-registry.ts';
import {worldSeedOf} from '../../domain/store.ts';
import {canonical} from '../../domain/npc-simulation/shape.ts';
import {createPilotLifePlanAuthority} from '../../domain/data/npc-simulation/life-plan-grants.ts';
import {AI_ENABLED} from '../../shared/config.ts';

/** Called only by the shared entrypoint, after bootstrap and before listen/timers.
 * This selects the existing reviewed rule package; it creates no AI authority. */
export function installNpcSimulationPilot(enabled: boolean) {
  if (typeof enabled !== 'boolean') throw new Error('invalid_simulation_startup_configuration');
  if (npcSimulationSchedulingStatus().busy) throw new Error('simulation_startup_during_evolution');
  const execution=compileNpcSimulationLifePilot();
  if (!enabled) {
    // OFF stops life scheduling, not previously committed author services. Rebuild only
    // the in-memory facade of matching saved people; no registration transaction or grants.
    const w=world(),definitions=execution.definitions.filter(def=>{
      const saved=w.npcDefs?.[def.key];
      if (!w.npc[def.key]||!saved||canonical(saved.personality)!==canonical(def.personality)) return false;
      try {assertPersistedNpcAuthor(worldSeedOf(w),saved,def);return true;}
      catch(error) {
        if (error instanceof Error&&error.message==='persistent_npc_identity_conflict:'+def.key) return false;
        throw error;
      }
    });
    if (definitions.length) {
      const ids=new Set(definitions.map(def=>def.key));
      const savedRoster=prepareSimulationRoster(execution.configurations.filter(c=>ids.has(c.binding.id)),definitions);
      validateSimulationRoster(w,savedRoster,execution.authority);
      withAuthoredNpcRegistry(savedRoster.definitions,()=>undefined);
    }
    return {enabled:false, added:[] as readonly string[], npcCount:0};
  }
  const roster=prepareSimulationRoster(execution.configurations,execution.definitions);
  const added=registerNpcSimulationRoster(roster,execution.authority);
  const lifePlans=createPilotLifePlanAuthority(execution.configurations,()=>AI_ENABLED&&process.env.NPC_SIMULATION_AI_PLANS==='1');
  configureNpcSimulationClock({...execution,lifePlans},{mode:'sliced',sliceBudgetMs:8,planningNpcIds:[]});
  return {enabled:true,added,npcCount:execution.configurations.length};
}
