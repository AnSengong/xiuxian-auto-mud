import type {NpcDef,WorldState} from '../../domain/types.ts';
import {SECTS} from '../../domain/data/sects.ts';
import {LOCATIONS} from '../../domain/world-data.ts';
import {assertAuthoredNpcRegistration,assertPersistedNpcAuthor,npcDefOf} from '../../domain/npc-registry.ts';
import {snapshotPersistentDef} from '../../domain/npc-identity.ts';
import {worldSeedOf} from '../../domain/store.ts';
import {markNpcChanged,markNpcDefChanged} from '../../domain/persistence-change.ts';
import {canonical,frozen,text} from '../../domain/npc-simulation/shape.ts';
import {isCompiled,type CompiledConfiguration} from '../../domain/npc-simulation/validation.ts';
import type {RuleAuthority} from '../../domain/npc-simulation/authorization.ts';

export interface SimulationRoster {
  readonly configurations:readonly CompiledConfiguration[];
  readonly definitions:readonly NpcDef[];
}
const prepared=new WeakSet<object>();
/** Trusted server configuration compiler, never an HTTP or AI input. No permission is issued here. */
export function prepareSimulationRoster(configurations:readonly CompiledConfiguration[],definitions:readonly NpcDef[]):SimulationRoster {
  if(!configurations.length||configurations.length>100||configurations.some(c=>!isCompiled(c)))throw Error('invalid_simulation_roster');
  if(new Set(configurations.map(c=>c.binding.id)).size!==configurations.length||new Set(definitions.map(d=>d.key)).size!==definitions.length)throw Error('duplicate_simulation_identity');
  for(const c of configurations){const b=c.binding,def=definitions.find(d=>d.key===b.id);
    if(b.allowedLocations.some(id=>!Object.hasOwn(LOCATIONS,id)))throw Error('unknown_simulation_location');
    const sect=b.scope.kind==='sect'?SECTS[b.scope.sectId]:undefined;
    if(b.scope.kind==='sect'&&!sect)throw Error('unknown_simulation_sect');
    if(b.identity.kind==='existing'){if(def)throw Error('existing_identity_redefinition');continue;}
    if(!def||def.loc!==b.places.home||def.home!==b.places.home||![0,1].includes(def.tier)||def.realm0!==0
      ||!text(def.name,60)||!text(def.desc,400)||!def.lines.length||def.lines.some(l=>!text(l,200))
      ||def.faction0!==(sect?.name??'无门无派')||canonical(def.personality)!==canonical(b.identity.personality))throw Error('invalid_simulation_author');
  }
  if(definitions.some(d=>!configurations.some(c=>c.binding.id===d.key&&c.binding.identity.kind==='authored_draft')))throw Error('unbound_simulation_author');
  const roster=Object.freeze({configurations:Object.freeze([...configurations]),definitions:frozen([...definitions])});prepared.add(roster);return roster;
}
/** Preflight every actor before changing a registry, world row or persistent identity. */
export function validateSimulationRoster(w:WorldState,roster:SimulationRoster,authority:RuleAuthority):void {
  if(!prepared.has(roster))throw Error('unprepared_simulation_roster');
  for(const c of roster.configurations){const b=c.binding;
    if(!authority.permissions(c).includes('rule_life'))throw Error('unreviewed_simulation_actor:'+b.id);
    if(b.identity.kind==='existing'){if(!w.npc[b.id]||!npcDefOf(w,b.id))throw Error('missing_existing_simulation_actor:'+b.id);continue;}
    const def=roster.definitions.find(d=>d.key===b.id)!;
    assertAuthoredNpcRegistration(def,{worldScoped:true});
    const snapshot=w.npcDefs?.[b.id],state=w.npc[b.id];
    if(!!snapshot!==!!state)throw Error('simulation_identity_conflict:'+b.id);
    if(snapshot){assertPersistedNpcAuthor(worldSeedOf(w),snapshot,def);
      if(canonical(snapshot.personality)!==canonical(def.personality))throw Error('simulation_personality_conflict:'+b.id);}
  }
}
/** Registry facade must be installed by the enclosing original Runtime transaction wrapper. */
export function installSimulationWorld(w:WorldState,roster:SimulationRoster):readonly string[] {
  if(!prepared.has(roster))throw Error('unprepared_simulation_roster');
  const added:string[]=[];
  for(const def of roster.definitions){if(w.npc[def.key])continue;
    w.npc[def.key]={loc:def.loc,mood:50,last:-1,moved:0,tier:def.tier,realm:def.realm0,persistence:'persistent'};
    const snapshot=snapshotPersistentDef(w,def.key,w.tick);if(!snapshot)throw Error('simulation_identity_failed');
    w.npcDefs??={};w.npcDefs[def.key]=snapshot;markNpcChanged(w,def.key);markNpcDefChanged(w,def.key);added.push(def.key);
  }
  return added;
}
