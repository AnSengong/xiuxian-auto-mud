import type { Player, PlayerQuest, WorldState } from './types.ts';
import { SECTS } from './data/sects.ts';
import { isSectErrandRecipe } from './data/sect-errands.ts';
import { isDynamicFrontierQuestRecipe } from './dynamic-map-registry.ts';
import { npcDefOf } from './npc-registry.ts';
import { isAsleep } from './npc-schedule.ts';
import { isSectMember, sectClosedRefusal } from './sect-membership.ts';
import { selectedSectId } from './sect-account.ts';
import { locationRefusal } from './location-danger.ts';
import { chapter2CastRefusal } from './chapter2-cast.ts';
import { isQuestAchievable, peerAcceptanceInvalidReason, questStateOf } from './quest-proposal.ts';
import { isPeerQuest } from './sect-peer-lock.ts';
import { opportunitiesOf } from './quest-opportunity.ts';
import { parseTaskChoice, templateOf } from './task-interaction.ts';

export interface ChatOffer { line: string; questIds: string[] }

/** Existing acceptance predicates only. Never simulate acceptance on a clone or call a publisher. */
function canMention(w: WorldState, p: Player, q: PlayerQuest): boolean {
  if (q.pledge || questStateOf(w, p, q) !== 'offered' || !isQuestAchievable(w, q)) return false;
  if (isPeerQuest(q)) return peerAcceptanceInvalidReason(w, p, q) === null;
  // acceptQuest exempts configured sect errands and dynamic frontier quests from the ordinary opportunity requirement.
  if (q.combination && !isSectErrandRecipe(q.combination.recipeId) && !isDynamicFrontierQuestRecipe(q.combination.recipeId)
    && !opportunitiesOf(w).some(o => o.key === q.combination!.opportunityKey && o.expiresAt > w.tick)) return false;
  if (q.interaction) {
    const template = templateOf(q.interaction);
    if (!template || !template.choices.some(c => !!parseTaskChoice(c))) return false;
  }
  return true;
}

/** Pure projection of one genuine, currently acceptable offered quest. Reminder throttling belongs to the caller. */
export function chatOfferFor(world: WorldState, player: Player, npcId: string): ChatOffer | null {
  const npc = world.npc[npcId];
  if (!npcDefOf(world, npcId) || !npc || npc.departed || npc.loc !== player.loc || isAsleep(world, npcId)
    || player.hp <= 0 || player.flags.battle || player.flags.journey || player.flags.encounter || player.flags.offer
    || locationRefusal(player, player.loc) || chapter2CastRefusal(world, player, npcId)) return null;
  const owners = Object.values(SECTS).filter(c => Object.hasOwn(c.npcs, npcId));
  if (owners.length > 1 || owners.length === 1
    && (!isSectMember(player) || selectedSectId(player) !== owners[0]!.id || !!sectClosedRefusal(owners[0]))) return null;
  const quest = (player.flags.questLog ?? []).find(q => q.issuerNpcId === npcId && canMention(world, player, q));
  if (!quest) return null;
  const subject = (quest.combination?.title || quest.premise).trim().slice(0, 80);
  return { line: '“先前那桩' + (subject ? '「' + subject + '」' : '托付')
    + '还等你拿主意。可在人物卡查看详情，再决定接下还是暂不接。”', questIds: [quest.id] };
}
