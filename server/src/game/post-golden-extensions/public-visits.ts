import {incidentPolicyForLedger} from '../../db/repositories/world-incident-repo.ts';
/** Published events open only their configured transit paths. No identity or reward is granted. */
import type {Player} from '../../domain/types.ts';
import type {PgxHeadPacket} from '../../domain/sect-referral.ts';
import {LOCATIONS} from '../../domain/world-data.ts';
import {meetsStageRequirement} from '../../domain/cultivation/stage-access.ts';
import {playerStage} from '../../domain/cultivation/player-stage.ts';
import {divisionForStage} from '../../domain/sect-competition/policy.ts';
import {loadIncidentBook,loadIncidentLedger} from '../../db/repositories/world-incident-repo.ts';
import {restoreIncidentPolicy} from '../../domain/world-incident/post-golden.ts';
import {competitionSeasonsForView} from '../../db/repositories/sect-competition-repo.ts';
import {worldIncidentEnabled} from '../world-incident-runtime.ts';
export {worldIncidentEnabled};
export interface PublicVisitPaths {world:Set<string>;competition:Set<string>;worldHosts:Set<string>;competitionHosts:Set<string>}
export function publicVisitPaths(p:Player,worldId:string,heads:readonly PgxHeadPacket[],competitions:boolean):PublicVisitPaths{
 const result:PublicVisitPaths={world:new Set(),competition:new Set(),worldHosts:new Set(),competitionHosts:new Set()};
 if(!meetsStageRequirement(p,{realm:'golden',layer:1}))return result;
 function add(hostId:string,target:string,kind:'world'|'competition'){
  const head=heads.find(h=>h.institution.id===hostId);if(!head||!Object.hasOwn(head.locations,target))return;
  const permitted=new Set([head.recoveryAnchorId,...Object.keys(head.locations)]),queue=[{loc:head.recoveryAnchorId,path:[head.recoveryAnchorId]}],seen=new Set<string>();
  while(queue.length){const row=queue.shift()!;if(seen.has(row.loc))continue;seen.add(row.loc);
   if(row.loc===target){for(const loc of row.path)result[kind].add(loc);result[kind==='world'?'worldHosts':'competitionHosts'].add(hostId);return;}
   for(const next of Object.values(LOCATIONS[row.loc]?.exits??{}))if(next&&permitted.has(next)&&!seen.has(next))queue.push({loc:next,path:[...row.path,next]});
  }
 }
 try{if(worldIncidentEnabled())for(const id of loadIncidentBook().ids){
  const ledger=loadIncidentLedger(id);if(!ledger?.pgxPolicy||ledger.pgxPolicy.worldId!==worldId||ledger.record.incident.status!=='active')continue;
  const frozen=incidentPolicyForLedger(ledger,worldId);if(!frozen.ok)continue;
  const packet=frozen.packet;if(!packet.meta.publicVisitorPath||!meetsStageRequirement(p,packet.meta.minStage))continue;
  for(const objective of packet.objectives)add(packet.template.scope.id!,objective.locationId,'world');
 }}catch{result.world.clear();result.worldHosts.clear();}
 const division=divisionForStage(playerStage(p));
 try{if(competitions&&division&&(division.startsWith('nascent_')||division.startsWith('spirit_')))for(const season of competitionSeasonsForView(worldId,p.id)){
  const c=season.configSnapshot;if(c.kind!=='cross_forum'||season.closed||season.awardsPrepared||!['registration','playing'].includes(season.phase)||!c.divisions.includes(division))continue;
  add(c.hostInstitutionId,c.officials.registration.locationId,'competition');add(c.hostInstitutionId,c.venueId,'competition');
 }}catch{result.competition.clear();result.competitionHosts.clear();}
 return result;
}
