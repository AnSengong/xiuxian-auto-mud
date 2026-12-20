import type { RegionalIncidentPolicy, RegionalParticipants } from '../data/world-incidents.ts';
import { sectConfig, type SectRole } from '../data/sects.ts';
import { selectedSectId } from '../sect-account.ts';
import { isSectMember, sectClosedRefusal } from '../sect-membership.ts';
import { announcementRegionLocations } from '../event-delivery.ts';
import type { GameEvent, Player, WorldState } from '../types.ts';

export function regionalMember(policy: RegionalIncidentPolicy, player: Player) {
  const id = selectedSectId(player);
  return policy.participants?.sects.includes(id) && isSectMember(player) ? sectConfig(id) : undefined;
}

export function regionalCanRead(policy: RegionalIncidentPolicy, player: Player): boolean {
  const local = announcementRegionLocations(policy.region).includes(player.loc);
  if (!policy.participants) return local;
  const member = regionalMember(policy, player);
  return !!member && (local || member.departments.office === player.loc);
}

export function regionalCanContribute(policy: RegionalIncidentPolicy, player: Player): boolean {
  const member = policy.participants ? regionalMember(policy, player) : undefined;
  return (!policy.participants || (!!member && !sectClosedRefusal(member)))
    && announcementRegionLocations(policy.region).includes(player.loc);
}

/** One canonical event and separately delivered copies. The archived source itself has no player audience. */
export function participantNotices(participants: RegionalParticipants, text: string, offset = 0): GameEvent[] {
  return [
    { t: 'sys', text, delivery: { kind: 'internal' } },
    ...participants.sects.map((id): GameEvent => {
      const office = sectConfig(id)?.departments.office;
      if (!office) throw Error('world_incident_participant_office_missing');
      return { t: 'sys', text, loc: office, audience: 'scene', causeIndex: offset,
        delivery: { kind: 'sect', id, membersOnly: true, atPostedLocation: true } };
    })
  ];
}

export function incidentSectNpc(world: WorldState, sectId: string, role: SectRole, atOffice = false): string | undefined {
  const sect = sectConfig(sectId);
  if (!sect || sectClosedRefusal(sect)) return;
  const id = sect.roles[role];
  const npc = world.npc[id];
  if (!sect.npcs[id] || !npc || npc.departed || (atOffice && npc.loc !== sect.departments.office)) return;
  return id;
}
