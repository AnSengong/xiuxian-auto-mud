import type { Player, WorldState } from './types.ts';
import { relationOf } from './relations.ts';
import { familiarityOf } from './social.ts';
import { incidentClosedReasonOf } from './quest-proposal.ts';
export const ENTRUST_MIN_FAMILIARITY=3;
export const ENTRUST_CHANCE_ACQUAINTANCE=0.25;
export const ENTRUST_CHANCE_FRIEND=0.5;
export function issuerWillEntrust(world: WorldState, player: Player, issuerId: string): boolean {
  const st = world.npc[issuerId];
  if (!st) return false;
  const vec = relationOf(st, player.id);
  /* 提防你的人不托 —— 熟悉度再高也不托（碰壁 `bad` 也会加熟悉度，所以这一条必须单独判） */
  if (familiarityOf(vec) === 'wary') return false;
  return vec.familiarity >= ENTRUST_MIN_FAMILIARITY;
}
export function hasUnfinishedQuestFrom(player: Player, issuerNpcId: string, world?: WorldState): boolean {
  const log = player?.flags?.questLog;
  if (!Array.isArray(log) || !log.length) return false;
  return log.some((q) => q.issuerNpcId === issuerNpcId
    && (q.settledTick === undefined)
    && (q.expiredTick === undefined)
    /* ★ T-096：已了结的（写下的，或实例已结束、还没来得及写下的）也算"了了" */
    && (q.closedTick === undefined)
    && !(world !== undefined && incidentClosedReasonOf(world, player, q) !== null));
}
