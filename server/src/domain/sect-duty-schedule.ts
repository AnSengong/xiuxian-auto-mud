import { isEscorted } from './escort.ts';
import { partyNpcReserved } from './party/reservation.ts';
import { SECTS, configuredSectPeer } from './data/sects.ts';
import { LOCATIONS } from './world-data.ts';
import { staticNpcDef } from './npc-registry.ts';
import { CHAPTER2_REGION_CAST } from './data/ch2-cast-bindings.ts';
import { markNpcChanged } from './persistence-change.ts';
import type { ExitDir, GameEvent, WorldState } from './types.ts';
/** Read-only projection reusable by sleep, movement and service consumers. */
export function sectDutyOf(w:WorldState,id:string) {
  if(w.npcSchedule!==true || configuredSectPeer(id))return undefined;
  const matches=[];
  for(const sect of Object.values(SECTS))for(const shift of sect.duties ?? []) {
    const ids=shift.role!==undefined?[sect.roles[shift.role]]:
      (sect.publicCast??[]).filter(b=>b.castKey===shift.castKey).map(b=>b.npcId);
    if(ids.length!==1 || ids[0]!==id || ('role' in shift && 'castKey' in shift))continue;
    const duty=sect.departments[shift.duty],rest=sect.departments[shift.rest];
    if(!sect.npcs[id] || !sect.locations[duty] || !sect.locations[rest] || !LOCATIONS[duty] || !LOCATIONS[rest]
      || !shift.hours.length || new Set(shift.hours).size!==shift.hours.length
      || shift.hours.some(h=>!Number.isInteger(h)||h<0||h>11))continue;
    const onDuty=shift.hours.includes(w.hour);
    matches.push({sectId:sect.id,role:shift.role,castKey:shift.castKey,onDuty,duty,rest,target:onDuty?duty:rest});
  }
  // Ambiguous cross-sect assignment grants no schedule authority.
  return matches.length===1?matches[0]:undefined;
}
/** Unified read projection for the full cast. Existing peer life remains its only writer. */
export function npcDutyOf(w:WorldState,id:string) {
  if(w.npcSchedule!==true)return undefined;
  const p=configuredSectPeer(id);
  if(p){const duty=p.sect.departments[p.peer.day],rest=p.sect.departments[p.peer.home],
    target=w.hour<3?rest:w.hour<9?duty:p.sect.departments[p.peer.evening];
    return {owner:p.sect.id,scope:'sect' as const,source:'peer' as const,duty,rest,target,onDuty:w.hour>=3,
      allowedLocations:Object.keys(p.sect.locations),wakeLabel:undefined};}
  const s=sectDutyOf(w,id);
  if(s)return {owner:s.sectId,scope:'sect' as const,source:s.role?'role' as const:'cast' as const,
    duty:s.duty,rest:s.rest,target:s.target,onDuty:s.onDuty,allowedLocations:Object.keys(SECTS[s.sectId]!.locations),wakeLabel:undefined};
  const bindings=CHAPTER2_REGION_CAST.filter(b=>b.npcId===id&&b.schedule);
  if(bindings.length!==1)return undefined;
  const b=bindings[0]!,schedule=b.schedule!,rest=schedule.restLocationId??b.locationId;
  if(!staticNpcDef(id)||!LOCATIONS[b.locationId]||!LOCATIONS[rest]||!schedule.hours.length||new Set(schedule.hours).size!==schedule.hours.length
    ||schedule.hours.some(h=>!Number.isInteger(h)||h<0||h>11))return undefined;
  const onDuty=schedule.hours.includes(w.hour);
  return {owner:b.ownerId,scope:'region' as const,source:'region' as const,duty:b.locationId,rest,
    target:onDuty?b.locationId:rest,onDuty,allowedLocations:[b.locationId,rest],wakeLabel:schedule.wakeLabel};
}
/** One real map hop per evolution, no random draw, no teleport or identity rewrite. */
export function tickSectDuty(w:WorldState,events:GameEvent[],step:(from:string,to:string)=>{dir:ExitDir;dest:string}|null) {
  const pinned=new Set<string>(),moved=new Set<string>();
  for(const [id,st]of Object.entries(w.npc)){
    if(isEscorted(w,id) || partyNpcReserved(w,id)){pinned.add(id);continue;}
    const shift=npcDutyOf(w,id);if(!shift || shift.source==='peer' || st.departed)continue;
    pinned.add(id);if(st.loc===shift.target)continue;
    const hop=step(st.loc,shift.target);if(!hop)continue;
    // Duties cannot send someone through another sect or unregistered location.
    if(!shift.allowedLocations.includes(hop.dest))continue;
    st.loc=hop.dest;st.moved++;markNpcChanged(w,id);moved.add(id);
    events.push({t:'sys',text:(staticNpcDef(id)?.name??'有人')+(shift.onDuty?'前往当值处。':'回去歇息。'),npcId:id,loc:hop.dest,audience:'scene',knowledgeSource:'npc_routine'});
  }
  return {pinned,moved};
}
