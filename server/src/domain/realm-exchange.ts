/**
 * ★ C2-98：秘境守境台兑换（只读报价与提交校验共用这一份判据）。
 *
 * 规则刻意很窄：
 *   · 必须站在该秘境入口（`realmAtPlayer`，与入境同一个解析）；
 *   · 灵石 + 该秘境材料，一件一换，不消耗秘境令、不要求先入境；
 *   · 境界不够 / 材料不够 / 灵石不够一律拒绝，且不改任何状态。
 *
 * 为什么不用宗门贡献：秘境不是宗门设施，贡献只在本宗器房结算。
 * 这也是「秘境材料 → 秘境装备 / 典籍」的出口，避免材料只能卖店。
 */
import type { GameState } from './types.ts';
import { REALM_EXCHANGES, type RealmExchangeRow } from './data/advanced-gear.ts';
import { realmAtPlayer } from './secret-realm/entry.ts';
import { itemCount } from './store.ts';
import { stoneBalance } from './stone-wallet.ts';
import { cultivationAccessRefusal, stageRequirementRefusal } from './cultivation/stage-access.ts';

export function realmExchangeRow(realmKey: string, item: string): RealmExchangeRow | undefined {
  return REALM_EXCHANGES[realmKey]?.find((row) => row.item === item);
}

export function realmExchangeCostText(row: RealmExchangeRow): string {
  const mats = row.materials.map(([name, n]) => `${name}×${n}`).join('、');
  return `${row.stones} 下品灵石${mats ? ' · ' + mats : ''}`;
}

/** 空串 = 可以兑换；否则是服务端拼好的拒绝原因。 */
export function realmExchangeRefusal(s: GameState, realmKey: string, item: string): string {
  const stageReason = cultivationAccessRefusal(s.player);
  if (stageReason) return stageReason;
  const here = realmAtPlayer(s.player);
  if (!here || here.key !== realmKey) return '须在对应秘境入口的守境台前才能兑换。';
  const row = realmExchangeRow(realmKey, item);
  if (!row) return '守境台上没有这件东西。';
  const realmReason = stageRequirementRefusal(s.player, row.realmReq, item);
  if (realmReason) return realmReason;
  for (const [material, n] of row.materials) {
    const have = itemCount(s.player, material);
    if (have < n) return '还缺' + material + '×' + (n - have) + '。';
  }
  if (stoneBalance(s.player, 'low') < row.stones) return '下品灵石不足，未进行兑换。';
  return '';
}

/** 当前入口可展示的整张兑换表（只读；`ok` / `reason` 由服务端算好）。 */
export function realmExchangeRowsOf(s: GameState, realmKey: string): Array<{
  item: string; costText: string; ok: boolean; reason?: string;
}> {
  return (REALM_EXCHANGES[realmKey] ?? []).map((row) => {
    const reason = realmExchangeRefusal(s, realmKey, row.item);
    return { item: row.item, costText: realmExchangeCostText(row), ok: !reason, ...(reason ? { reason } : {}) };
  });
}
