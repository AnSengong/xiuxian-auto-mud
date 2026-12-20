import type {NpcLifeBinding} from './configuration.ts';
import {array,canonical,frozen,id,positive,record,strings,text,uint} from './shape.ts';
import {isCompiled,type CompiledConfiguration} from './validation.ts';

/** Trusted server review input, separate from the NPC/occupation configuration. */
export interface ReviewedSimulationAiGrant {
  readonly id:string;readonly npcId:string;readonly enabled:boolean;readonly reviewDecisionRef:string;
  readonly grantRevision:number;readonly configurationRevision:number;readonly configurationFingerprint:string;
  readonly purpose:'bounded_rule_choice';readonly gatewayKind:'cognition';
  readonly triggerKinds:readonly ['world_daily_fact'];readonly choices:readonly ['stay','move_to'];
  readonly scope:NpcLifeBinding['scope'];readonly allowedLocations:readonly string[];
  readonly validFromUtc:number;readonly validUntilUtc:number;readonly budgetRef:'existing_lw_shared_v1';
}
export function createSimulationAiAuthority(initial:readonly ReviewedSimulationAiGrant[]=[]){
  let grants:readonly ReviewedSimulationAiGrant[]=[],generation=0,lastNow=0;
  function replaceReviewedManifest(next:readonly ReviewedSimulationAiGrant[]){
    if(!array(next,100))throw Error('invalid_ai_manifest');const ids=new Set<string>(),actors=new Set<string>();
    for(const g of next){
      if(!record(g,['id','npcId','enabled','reviewDecisionRef','grantRevision','configurationRevision','configurationFingerprint','purpose','gatewayKind','triggerKinds','choices','scope','allowedLocations','validFromUtc','validUntilUtc','budgetRef'])
        ||!id(g.id)||!id(g.npcId)||ids.has(g.id)||actors.has(g.npcId)||typeof g.enabled!=='boolean'||!text(g.reviewDecisionRef,160)
        ||!positive(g.grantRevision)||!positive(g.configurationRevision)||!text(g.configurationFingerprint,65536)
        ||g.purpose!=='bounded_rule_choice'||g.gatewayKind!=='cognition'||!array(g.triggerKinds,1)||canonical(g.triggerKinds)!=='["world_daily_fact"]'
        ||!array(g.choices,2)||canonical(g.choices)!=='["stay","move_to"]'||!strings(g.allowedLocations,32)||!g.allowedLocations.length
        ||!uint(g.validFromUtc)||!uint(g.validUntilUtc)||g.validUntilUtc<=g.validFromUtc||g.budgetRef!=='existing_lw_shared_v1'
        ||!(record(g.scope,['kind'])&&g.scope.kind==='town'||record(g.scope,['kind','sectId'])&&g.scope.kind==='sect'&&id(g.scope.sectId)))throw Error('invalid_ai_manifest');
      ids.add(g.id);actors.add(g.npcId);
    }
    grants=frozen([...next]);generation++;
  }
  function resolve(config:CompiledConfiguration,now:number):{grant:ReviewedSimulationAiGrant;generation:number}|null{
    try{
      if(!isCompiled(config)||!uint(now)||now<lastNow)return null;lastNow=now;
      const b=config.binding;if(!['T2','T3'].includes(b.intelligence.product)||!b.intelligence.aiGrantRequest)return null;
      const g=grants.find(g=>g.id===b.intelligence.aiGrantRequest!.serverGrantRef&&g.npcId===b.id);
      if(!g||!g.enabled||now<g.validFromUtc||now>=g.validUntilUtc||g.configurationRevision!==config.revision
        ||g.configurationFingerprint!==config.fingerprint||canonical(g.scope)!==canonical(b.scope)
        ||canonical([...g.allowedLocations].sort())!==canonical([...b.allowedLocations].sort()))return null;
      return {grant:g,generation};
    }catch{return null;}
  }
  replaceReviewedManifest(initial);return {resolve,replaceReviewedManifest};
}
export type SimulationAiAuthority=ReturnType<typeof createSimulationAiAuthority>;
