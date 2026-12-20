import {createHash} from 'node:crypto';
import type {WorldState} from '../../domain/types.ts';
import {LW_PROFILES} from '../../domain/living-world/profiles.ts';
import {validateProfiles} from '../../domain/living-world/registry.ts';
import {isCompiled} from '../../domain/npc-simulation/validation.ts';
import {createSimulationAiAuthority,type SimulationAiAuthority} from '../../domain/npc-simulation/ai-authorization.ts';
import {NPC_SIMULATION_AI_GRANTS} from '../../domain/data/npc-simulation/ai-grants.ts';
import {readSimulationSave} from '../../db/repositories/npc-simulation-repo.ts';
import {liveActivity} from '../../domain/npc-simulation/state.ts';
import type {LivingWorldConfiguration} from '../living-world-runner.ts';
import type {SimulationExecutionConfiguration} from './actions.ts';
import type {CompiledConfiguration} from '../../domain/npc-simulation/validation.ts';
import {canonical} from '../../domain/npc-simulation/shape.ts';

/** Builds data for the ORIGINAL single LW owner. Never installs a runner, starts a timer, or calls AI.
 * Default keeps Clock exclusion. Explicit coexistence requires its current per-NPC idle window.
 * Only existing reviewed tier2 LW subjects fit this adapter; it never widens legacy registry rules. */
export function simulationAiConfiguration(world:()=>WorldState,setup:SimulationExecutionConfiguration,
  options:{enabled?:boolean;clockEnabled:()=>boolean;now?:()=>number;authority?:SimulationAiAuthority;
    coexistence?:{planningWindow:(config:CompiledConfiguration)=>number|null}}):LivingWorldConfiguration{
  const configurations=[...setup.configurations];
  if(!configurations.length||configurations.length>100||configurations.some(c=>!isCompiled(c))
    ||new Set(configurations.map(c=>c.binding.id)).size!==configurations.length)throw Error('invalid_simulation_ai_configuration');
  const ownedWorld=world(),epoch=readSimulationSave()?.epoch;
  let currentWorld=ownedWorld,worldGeneration=0;
  const actorVersions=new Map<string,{key:string;version:number}>();
  const authority=options.authority??createSimulationAiAuthority(NPC_SIMULATION_AI_GRANTS),now=options.now??Date.now;
  const profiles=configurations.flatMap(c=>{
    const p=LW_PROFILES.find(p=>p.npcId===c.binding.id&&p.autonomyCapability==='tier2_existing');
    return p?[{...p,enabled:true,allowedLocationIds:p.allowedLocationIds.filter(id=>c.binding.allowedLocations.includes(id))}]:[];
  });
  if(!validateProfiles(profiles).ok)throw Error('invalid_simulation_ai_profile');
  return {enabled:options.enabled===true,profiles,tier1Reviewed:false,mentorReviewed:false,
    planningGuard(request){
      try{
        const c=configurations.find(c=>c.binding.id===request.npcId),save=readSimulationSave();
        if(options.enabled!==true||!epoch||save?.epoch!==epoch)return {ok:false,reason:'disabled'};
        if(!options.coexistence&&(options.clockEnabled()||world()!==ownedWorld))return {ok:false,reason:'disabled'};
        if(!c||!profiles.some(p=>p.npcId===c.binding.id))return {ok:false,reason:'unregistered_npc'};
        const reviewed=authority.resolve(c,now());if(!reviewed)return {ok:false,reason:'capability_unreviewed'};
        const permissions=setup.authority.permissions(c);
        if(!permissions.includes('rule_life')||!permissions.includes('rule_move'))return {ok:false,reason:'capability_unreviewed'};
        if(save.ledger.activities.some(a=>liveActivity(a)&&a.npcIds.includes(c.binding.id)))return {ok:false,reason:'actor_busy'};
        let lifecycleSequence=save.sequence;
        if(options.coexistence){
          const window=options.clockEnabled()?options.coexistence.planningWindow(c):null;
          if(window===null||!Number.isSafeInteger(window)||window<0)return {ok:false,reason:'actor_busy'};
          // Rollback may replace World within the same epoch. Old requests lose their version;
          // new events can be evaluated without reinstalling the owner or replaying old roots.
          if(world()!==currentWorld){currentWorld=world();worldGeneration++;}
          const key=canonical({worldGeneration,window,ruleRevision:save.ledger.ruleRevision,
            moved:world().npc[c.binding.id]?.moved,
            goals:save.ledger.goals.filter(g=>g.npcId===c.binding.id),
            activities:save.ledger.activities.filter(a=>a.npcIds.includes(c.binding.id))});
          const previous=actorVersions.get(c.binding.id);
          lifecycleSequence=previous?previous.version+(previous.key===key?0:1):0;
          actorVersions.set(c.binding.id,{key,version:lifecycleSequence});
        }
        if(!c.binding.allowedLocations.includes(request.actorAt)||request.allowedMoves.some(m=>!c.binding.allowedLocations.includes(m.targetLocation)))return {ok:false,reason:'scope_denied'};
        return {ok:true,value:{grantId:reviewed.grant.id,grantRevision:reviewed.grant.grantRevision,generation:reviewed.generation,
          configurationHash:createHash('sha256').update(c.fingerprint).digest('hex'),configurationRevision:c.revision,epoch,lifecycleSequence}};
      }catch{return {ok:false,reason:'capability_unreviewed'};}
    }};
}
