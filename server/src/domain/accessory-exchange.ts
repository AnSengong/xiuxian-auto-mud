import type { GameState } from './types.ts';
import { ACCESSORY_EXCHANGE } from './data/accessories.ts';
import { EQUIPMENT_EXCHANGE } from './data/sect-equipment.ts';
import { GEAR_EXCHANGE } from './data/battle-gear.ts';
import { ADVANCED_EXCHANGE } from './data/advanced-gear.ts';
import { playerSectConfig } from './sect-economy.ts';
import { sectRankOf } from './sect-membership.ts';
import { contributionBalances } from './sect-contribution.ts';
import { npcDefOf } from './npc-registry.ts';
import { itemCount } from './store.ts';
import { cultivationAccessRefusal, meetsQiRequirement, stageRequirementRefusal } from './cultivation/stage-access.ts';

/** Shared by the read-only controls and submit-time Action validation. */
export function accessoryExchangeRefusal(s: GameState, id: string, name: string): string {
  const stageReason = cultivationAccessRefusal(s.player);
  if (stageReason) return stageReason;
  const cfg = playerSectConfig(s.player), rank = sectRankOf(s.player);
  const row = Object.hasOwn(ACCESSORY_EXCHANGE, name) ? ACCESSORY_EXCHANGE[name] : undefined;
  if (!cfg || !rank || !row || id !== cfg.roles.forger) return '须由本宗器房师傅办理饰品兑换。';
  if (s.player.loc !== cfg.departments.forge) return '先到本宗器房当面兑换。';
  const npc = npcDefOf(s.world, id);
  if (!npc || npc.tier !== 1 || s.world.npc[id]?.loc !== s.player.loc) return '器房师傅不在此处，暂不能兑换。';
  if (!meetsQiRequirement(s.player, row.minRealm) || (row.outer && rank !== 'outer' && rank !== 'inner')) return '下品饰品须炼气四层且取得外门资格。';
  if ((contributionBalances(s.player)?.available ?? 0) < row.cost) return '可用贡献不足；可到事务堂领取日常差事。';
  return '';
}

/**
 * ★ C2-93 / D-286：器房的战斗物品兑换（符箓 / 法宝 / 法衣）—— 与饰品同一条路：按职责查人、本宗器房、可用贡献。
 * 只读报价与提交时校验共用这一份判据。
 */
export function gearExchangeRefusal(s: GameState, id: string, name: string): string {
  const stageReason = cultivationAccessRefusal(s.player);
  if (stageReason) return stageReason;
  const cfg = playerSectConfig(s.player), rank = sectRankOf(s.player);
  const equipment = Object.hasOwn(EQUIPMENT_EXCHANGE, name);
  const advanced = Object.hasOwn(ADVANCED_EXCHANGE, name) ? ADVANCED_EXCHANGE[name] : undefined;
  const legacy = equipment ? EQUIPMENT_EXCHANGE[name] : Object.hasOwn(GEAR_EXCHANGE, name) ? GEAR_EXCHANGE[name] : undefined;
  const row = advanced ?? legacy;
  if (!cfg || !rank || !row || id !== cfg.roles.forger) return '须由本宗器房师傅办理兑换。';
  if (s.player.loc !== cfg.departments.forge) return '先到本宗器房当面兑换。';
  const npc = npcDefOf(s.world, id);
  if (!npc || npc.tier !== 1 || s.world.npc[id]?.loc !== s.player.loc) return '器房师傅不在此处，暂不能兑换。';
  if (advanced) {
    const realmReason = stageRequirementRefusal(s.player, advanced.realmReq, name);
    if (realmReason) return realmReason;
    for (const [material, n] of advanced.materials) {
      const have = itemCount(s.player, material);
      if (have < n) return '还缺' + material + '×' + (n - have) + '。';
    }
  } else {
    if (equipment && rank !== 'outer' && rank !== 'inner') return '下品兵器、护具须炼气四层且取得外门资格。';
    const minRealm = legacy!.minRealm;
    if (!meetsQiRequirement(s.player, minRealm)) return '炼气' + ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'][minRealm] + '层起才能兑换。';
  }
  if ((contributionBalances(s.player)?.available ?? 0) < row.cost) return '可用贡献不足；可到事务堂领取日常差事。';
  return '';
}
