/** E72 adds a read-only relationship projection only at new invitation sites. */
import { RED_EDGE_PARTY_RELATION_ENABLED } from '../../shared/config.ts';
import type { WorldState } from '../types.ts';
import { relationOf } from '../relations.ts';
import { npcPartyFactsOf, type NpcFactsContext } from './npc-availability.ts';
import type { NpcPartyFacts } from './contracts.ts';

export function npcInvitationFactsOf(w: WorldState, npcId: string, ctx: NpcFactsContext & { readonly inviterId: string }): NpcPartyFacts {
  const facts = npcPartyFactsOf(w, npcId, ctx), st = w.npc[npcId];
  return RED_EDGE_PARTY_RELATION_ENABLED && st ? { ...facts, invitationRelation: relationOf(st, ctx.inviterId) } : facts;
}
