import { onlyQuestItem, QUEST_ITEM_NOTICE } from '../quest-items.ts';
/**
 * SELL —— 把东西卖给商贩。**0 耗时**（与 buy 对称，口径见 ARCHITECTURE 第六节）。
 *
 * 补的是这个口子：`buy` 只进不出，材料类物品（兽皮 / 铜钱串）拿到手上就再也脱不了手，
 * 探索与狩猎的收益因此永远变不成灵石。
 *
 * 三条规矩：
 *   1. 买家与 buy 同一判据（tier1 且人在眼前）—— 买卖对称，不出现"能买不能卖"的怪摊子。
 *   2. 卖价一律是标价的一半（口径在 data/item-slots.ts 里，不散落在动作里）。
 *      ★ C2-22b / D-300：卖价**认买家**（`sellPriceTo`）—— 坊市货（data/market-buyer.ts）只有坊市收购商收，
 *      按标价的 MARKET_BUY_PERCENT% 收；其余物品对普通买家仍是标价一半，第一章不变。
 *   3. **装备中的东西不卖**。装备不搬动背包（见 actions/equip.ts），
 *      所以这里必须自己守住 —— 否则会出现"剑还在手上，人已经把它卖了"。
 */
import type { GameEvent, GameState } from '../types.ts';
import { ITEMS, LOCATIONS } from '../world-data.ts';
import { npcDefOf, staticNpcDef } from '../npc-registry.ts';
import { itemCount, removeItem } from '../store.ts';
import { isEquipped, sellPriceTo } from '../data/item-slots.ts';
import { GOLDEN_BUYER_ID, GOLDEN_GOODS_LABEL, isGoldenBuyer, isGoldenGood } from '../data/golden-buyer.ts';
import { isMarketBuyer, isMarketGood, marketGoodsLabel, materialUseLabelOf, MARKET_BUYER_ID } from '../data/market-buyer.ts';
import { ZONE_NAMES } from '../data/zone-names.ts';
import { registerAction } from '../action-kernel.ts';
import { enhancementOf } from '../enhancement.ts';
import { awayNotice } from '../npc-move.ts';
import { wakeIfAsleep } from '../npc-schedule.ts';   /* ★ T-193 */
import { currentTrade, isCh1Merchant, noteTrade } from '../ch1-trade.ts';
import { permitsNpcTrade } from '../npc-trade-service.ts';
import { isConfiguredMerchant } from '../data/npc-trade-services.ts';
import { marketBuyPercent } from '../sect-world-effects.ts';

function doSell(state: GameState, events: GameEvent[], id: string, name: string, quantity = 1): void {
  const p = state.player;
  const w = state.world;
  const at = { loc: p.loc, actor: p.id };
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    events.push({ t: 'bad', text: '出售数量必须是正整数。', ...at }); return;
  }
  if (name && onlyQuestItem(p, name)) { events.push({ t: 'bad', text: QUEST_ITEM_NOTICE, ...at }); return; }

  const def = npcDefOf(w, id);
  if (!def || (!isCh1Merchant(id)&&!isConfiguredMerchant(id)&&def.tier !== 1) || !permitsNpcTrade(w,id,'sell')) {
    events.push({ t: 'sys', text: '此人不收东西。', ...at });
    return;
  }
  if (!w.npc[id] || w.npc[id]!.departed || w.npc[id]!.loc !== p.loc) {
    /* T-023：与 buy 对称 —— 带上去向方向，而不是"摊子不在这里" */
    events.push({ t: 'sys', text: w.npc[id]?.departed ? def.name + '已经离开，眼下无法交易。' : awayNotice(def.name, p.loc, w.npc[id]?.loc), ...at });
    return;
  }
  if (!ITEMS[name]) {
    events.push({ t: 'sys', text: '这东西人家不收。', ...at });
    return;
  }
  if (!itemCount(p, name)) {
    events.push({ t: 'bad', text: '你身上没有' + name + '。', ...at });
    return;
  }
  if (itemCount(p, name) < quantity) {
    events.push({ t: 'bad', text: '你身上的' + name + '数量不足，请按当前背包重新选择。', ...at }); return;
  }
  if (isEquipped(p, name)) {
    events.push({ t: 'sys', text: '你正用着' + name + '。先卸下来再说。', ...at });
    return;
  }
  if (enhancementOf(p, name) > 0) { events.push({ t: 'sys', text: '已强化的装备不能出售。', ...at }); return; }

  /* ★ CH3-GOLDEN：金丹区域材料只有借雷坡守灯人收；守灯人也只收这一类。拒收一律零变化 */
  if (!isGoldenBuyer(id) && isGoldenGood(name)) {
    const keeper = staticNpcDef(GOLDEN_BUYER_ID), spot = keeper ? LOCATIONS[keeper.loc]?.name ?? '' : '';
    events.push({ t: 'sys', text: def.name + '拈起' + name + '看了看，又搁下了："这是' + GOLDEN_GOODS_LABEL + '，我这儿不识货。' + (spot ? spot + '的' + (keeper?.name ?? '') + '收这一类。' : '') + '"', ...at });
    return;
  }
  if (isGoldenBuyer(id) && !isGoldenGood(name)) {
    events.push({ t: 'sys', text: def.name + '眼皮也不抬："' + name + '？我这儿只收' + GOLDEN_GOODS_LABEL + '。别的，拿去别处卖。"', ...at });
    return;
  }

  /* ★ C2-22b / D-300：出售认买家 —— 坊市货只有收购商收；收购商只收坊市货。拒收一律零变化（不叫醒、不动钱物） */
  if (!isMarketBuyer(id) && isMarketGood(name)) {
    /* ★ 2026-10-06 合流：静态读口一律走注册表（静态表的下标直读只允许留在 npc-registry，有源码守卫） */
    const buyer = staticNpcDef(MARKET_BUYER_ID);
    const shop = buyer ? LOCATIONS[buyer.loc]?.name ?? '' : '';
    events.push({ t: 'sys', text: def.name + '拈起' + name + '看了看，又搁下了："这是' + materialUseLabelOf(name) + '，我这儿不识货。' + ZONE_NAMES.yunji + (shop ? '的' + shop : '') + '收这一类。"', ...at });
    return;
  }
  if (isMarketBuyer(id) && !isMarketGood(name)) {
    events.push({ t: 'sys', text: def.name + '眼皮也不抬："' + name + '？我这儿只收' + marketGoodsLabel() + '。别的，拿去别处卖。"', ...at });
    return;
  }

  /* ★ C2-47b：坊市收购商的成数随坊市灵材价浮动（与货单报价同一读口） */
  const market = isMarketBuyer(id) ? marketBuyPercent(w) : undefined;
  const price = sellPriceTo(id, name, market?.percent);
  if (!price) {
    events.push({ t: 'sys', text: def.name + '翻了翻，摇了摇头：' + name + '不值什么钱。', ...at });
    return;
  }

  /* ★ T-193：半夜敲门照收（与 buy 对称）—— 真要成交了才算把他叫醒 */
  const total = price * quantity;
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(p.stones + total)) {
    events.push({ t: 'bad', text: '本次数量过大，无法出售。', ...at }); return;
  }
  if (!removeItem(p, name, quantity)) {
    events.push({ t: 'bad', text: '物品数量已变化，请按当前背包重新选择。', ...at }); return;
  }
  wakeIfAsleep(state, events, id);
  p.stones += total;
  noteTrade(p, id);
  /* `npcId`：与 buy 对称 —— 这笔买卖是跟谁做的（T-028 的关系与记忆据此判定） */
  events.push({ t: 'good', text: '你把' + name + (quantity > 1 ? ' ×' + quantity : '') + '卖给' + def.name + '，得 ' + total + ' 块灵石。' + (market?.note ? '（' + market.note + '）' : ''), ...at, npcId: id });
}

registerAction('sell', (state, events, action) => { if (currentTrade(state, events, action)) doSell(state, events, action.id ?? '', action.name ?? '', action.quantity); });
