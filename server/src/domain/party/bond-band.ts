/** UX-B7: the bond a player sees for an NPC — the game's existing band words (relationBand, same as the person card's
 *  “他眼里的你”), never the numeric relation; plus the one concrete party perk of the familiarity 'friend' band. Read-only. */
import type { WorldState } from '../types.ts';
import type { PartyBond } from '../../shared/party-view.ts';
import { relationOf, relationBand } from '../relations.ts';
import { familiarityOf } from '../social.ts';

/** What the familiarity 'friend' band actually does in party trials (TEAM-BOND-01: one extra instance-only 疗伤丹). */
export const FRIEND_PERK = '与你相熟：同行试炼时多备一颗疗伤丹';
export function bondOf(w: WorldState, npcId: string, playerId: string): PartyBond | undefined {
  const st = w.npc[npcId];
  if (!st) return undefined;
  const r = relationOf(st, playerId);
  return { band: relationBand(r.score), ...(familiarityOf(r) === 'friend' ? { perk: FRIEND_PERK } : {}) };
}
