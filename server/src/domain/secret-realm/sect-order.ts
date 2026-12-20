/**
 * ★ C2-85「秘境采集」—— 宗门差事，**与日常分开计数**；秘境令的任务来源。
 *
 *   · 每个勤务周期（三现实日，periodOf）一份；按玩家层数从 REALM_ORDERS 里够得着的**最高一档**中确定性地定一份；
 *   · 到本宗事务堂、当面交给事务执事（按职责查人，铁律 9）；带 id = 周期号，过时即拒、零写入；
 *   · 酬谢：贡献（C2-13 账，来源 realm_delivery「秘境上交」）+ 下品灵石 + 秘境令；
 *   · 记账在 player.flags.secretRealm.order（按 sectId + 周期），不碰日常的领取额度与勤务计数。
 * 规则只在这里；动作壳在 actions/secret-realm.ts，面板分组由 sect-view 调 `realmOrderGroup`。
 */
import type { GameEvent, GameState, Player } from '../types.ts';
import type { SectControl } from '../../shared/sect-view.ts';
import { REALM_ORDERS, REALM_TOKEN } from '../data/secret-realms.ts';
import { economyEvent, officeReady, periodOf, playerSectConfig, realDayOf } from '../sect-economy.ts';
import { selectedSectId } from '../sect-account.ts';
import { ensureSectMembership, sectRankOf } from '../sect-membership.ts';
import { beginContributionAction, grant } from '../sect-contribution.ts';
import { canChangeStones, changeStones } from '../stone-wallet.ts';
import { addItem, hashSeed, itemCount, removeItem } from '../store.ts';
import type { RealmOrderDef } from './types.ts';
import { meetsQiRequirement } from '../cultivation/stage-access.ts';
import { realmEntryGuideOf } from './guide.ts';

/** 本周期给这名玩家的那一份（层数不到一层 ⇒ 没有） */
export function orderFor(p: Player, period: number): RealmOrderDef | undefined {
  const eligible = REALM_ORDERS.filter((o) => meetsQiRequirement(p, o.minRealm));
  if (!eligible.length) return undefined;
  const top = Math.max(...eligible.map((o) => o.minRealm));
  const pool = eligible.filter((o) => o.minRealm === top);
  return pool[(hashSeed(0, 'realm-order', p.id, selectedSectId(p), period) >>> 0) % pool.length];
}

export function orderDone(p: Player, period: number): boolean {
  const o = p.flags.secretRealm?.order;
  return !!o && o.sect === selectedSectId(p) && o.period === period;
}

/** 交付资格（面板报价与提交校验共用）。空串 = 可以交 */
export function orderRefusal(s: GameState): string {
  const p = s.player, day = realDayOf(s);
  if (!sectRankOf(p)) return '入宗之后才有宗门差事。';
  if (day === undefined) return '服务端时间暂不可用。';
  const period = periodOf(day), order = orderFor(p, period);
  if (!order) return '炼气一层起才派秘境采集差事。';
  if (orderDone(p, period)) return '本周期的秘境采集已交付，下个勤务周期再来。';
  if (!officeReady(s)) return '请到本宗事务堂，当面交给事务执事。';
  const have = itemCount(p, order.item);
  if (have < order.n) return '还差' + order.item + '×' + (order.n - have) + '；可入秘境采集。';
  if (!canChangeStones(p, { low: order.stones })) return '奖励余额无法结算。';
  return '';
}

export function submitRealmOrder(s: GameState, events: GameEvent[], periodText: string | undefined): void {
  const p = s.player, day = realDayOf(s);
  if (day === undefined || periodText !== String(periodOf(day))) { economyEvent(s, events, '差事周期已变化，请刷新面板。'); return; }
  const refusal = orderRefusal(s);
  if (refusal) { economyEvent(s, events, refusal); return; }
  const period = periodOf(day), order = orderFor(p, period)!;
  const paid = grant(beginContributionAction(p, events), 'realm_delivery', order.contribution, `realm_order:${period}`);
  if (!paid.ok) { economyEvent(s, events, '贡献账目无法结算，未收材料。'); return; }
  removeItem(p, order.item, order.n);
  changeStones(p, { low: order.stones });
  addItem(p, REALM_TOKEN, order.tokens);
  (p.flags.secretRealm ??= {}).order = { sect: selectedSectId(p), period };
  ensureSectMembership(p);
  economyEvent(s, events, `秘境采集已交付：${order.item}×${order.n}。得${order.contribution}贡献、${order.stones}下品灵石、${REALM_TOKEN}×${order.tokens}。`, true);
}

/** 宗门面板的「秘境采集」分组（服务端算好，前端原样渲染） */
export function realmOrderGroup(s: GameState): { key: string; title: string; lines: string[]; controls: SectControl[] } | undefined {
  const p = s.player, day = realDayOf(s), cfg = playerSectConfig(p);
  if (!cfg || day === undefined) return undefined;
  const period = periodOf(day), order = orderFor(p, period);
  const lines = ['每个勤务周期（三现实日）一份，与宗门日常分开计数；交付在事务堂。酬谢含秘境令，可再入秘境。', realmEntryGuideOf(p)];
  if (!order) return { key: 'realm_order', title: '秘境采集', lines: [...lines, '炼气一层起才派此差事。'], controls: [] };
  lines.push(orderDone(p, period)
    ? '本周期已交付。'
    : `本周期：交${order.item}×${order.n}（现有 ${itemCount(p, order.item)}）。酬谢 ${order.contribution} 贡献、${order.stones} 下品灵石、${REALM_TOKEN}×${order.tokens}。`);
  const reason = orderRefusal(s);
  return {
    key: 'realm_order', title: '秘境采集', lines,
    controls: orderDone(p, period) ? [] : [{
      key: 'realm_order:submit', label: `交付${order.item}×${order.n}`, enabled: !reason, ...(reason ? { reason } : {}),
      confirm: `确认交给事务执事${order.item}×${order.n}？`,
      action: { type: 'sect_realm_order', id: String(period) }, npcId: cfg.roles.officer
    }]
  };
}
