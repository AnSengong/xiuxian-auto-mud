/**
 * 物品 → 装备槽的映射，以及交易价格口径。
 *
 * 为什么映射要单独成文件，而不是直接读 `ItemDef.slot`：
 *   1. 槽位的**展示名**与**兜底规则**需要一个家。漏标 slot 的武器如果只是
 *      「装备不了」，玩家看不到原因 —— 那是最难查的一类 bug。
 *   2. 卖价是**规则**，不是数据：标价的多少比例可回收，属经济口径，
 *      以后要调就改一处（而不是回去改每一个物品定义）。
 *
 * 依赖方向：data/ 依赖 world-data（静态表）与 types，不依赖任何动作。
 */
import type { EquipSlot, Player } from '../types.ts';
import { EQUIP_SLOTS } from '../types.ts';
import { ITEMS } from '../world-data.ts';
import { isMarketBuyer, isMarketGood, MARKET_BUY_PERCENT } from './market-buyer.ts';
import { goldenBuyPrice, isGoldenBuyer, isGoldenGood } from './golden-buyer.ts';

/** 槽位中文名。前端不自己映射 —— 加一个槽位不该要改两处 */
export const SLOT_NAMES: Record<EquipSlot, string> = {
  weapon: '兵器',
  armor: '护具',
  accessory: '饰品',
  treasure: '法宝'
};

/**
 * 这件物品能装备到哪个槽。
 * 显式 `slot` 优先；武器类漏标 slot 时兜底按兵器处理。
 * 其余（丹药 / 材料）返回 null = 不可装备。
 */
export function slotOfItem(name: string): EquipSlot | null {
  const def = ITEMS[name];
  if (!def) return null;
  const declared = def.slot;
  if (declared && (EQUIP_SLOTS as readonly string[]).includes(declared)) return declared;
  return def.type === 'weapon' ? 'weapon' : null;
}

/** 该物品的攻击加值（未定义 = 0） */
export function atkBonusOf(name: string): number {
  return ITEMS[name]?.atk ?? 0;
}

/**
 * 卖价 = 标价的一半（向下取整，至少 1）。
 * 无标价之物一律不收（返回 0）—— 让「卖」永远不能凭空造出灵石。
 * 实际成交价认买家，见下面的 `sellPriceTo`（C2-22b）；本函数是普通买家的口径，第一章不变。
 */
export function sellPriceOf(name: string): number {
  const price = ITEMS[name]?.price;
  if (!price || price <= 0) return 0;
  return Math.max(1, Math.floor(price / 2));
}

/**
 * ★ C2-22b / D-300：**出售认买家** —— 把一件 `name` 卖给 `npcId` 得多少（0 = 他不收）。
 *   · 坊市收购商：只收坊市货，floor(标价 × MARKET_BUY_PERCENT / 100)，**不兜底到 1**（保证 ≤ 标价的那个比例）；
 *   · 其他买家：坊市货不收，其余一律 = `sellPriceOf`（第一章口径，逐一不变）。
 */
export function sellPriceTo(npcId: string, name: string, marketPercent: number = MARKET_BUY_PERCENT): number {
  /* ★ CH3-GOLDEN：金丹区域材料只有守灯人收（金丹开关关闭时这两个判断恒为假，逐字节如旧） */
  if (isGoldenBuyer(npcId)) return goldenBuyPrice(name);
  if (isGoldenGood(name)) return 0;
  if (isMarketBuyer(npcId)) {
    /* ★ C2-47b：收购成数随坊市灵材价浮动（调用方从 sect-world-effects.marketBuyPercent 取；缺省 = 常价） */
    const price = isMarketGood(name) ? ITEMS[name]?.price : undefined;
    return price && price > 0 ? Math.floor(price * marketPercent / 100) : 0;
  }
  return isMarketGood(name) ? 0 : sellPriceOf(name);
}

/** 某槽当前装着什么（null = 空槽） */
export function inSlot(p: Player, slot: EquipSlot): string | null {
  return p.equip?.[slot] ?? null;
}

/** 这件东西是否正佩在身上（卖掉 / 用掉前必须检查） */
export function isEquipped(p: Player, name: string): boolean {
  return EQUIP_SLOTS.some((s) => inSlot(p, s) === name);
}

/**
 * 当前装备全貌。服务端把展示串也算好 ——
 * 铁律 6：前端不做任何数值计算，也不该自己去查表拼文案。
 */
export function equipView(p: Player): string {
  const parts: string[] = [];
  for (const slot of EQUIP_SLOTS) {
    const nm = inSlot(p, slot);
    if (nm) parts.push(SLOT_NAMES[slot] + '：' + nm);
  }
  return parts.length ? parts.join('　') : '（两手空空）';
}
