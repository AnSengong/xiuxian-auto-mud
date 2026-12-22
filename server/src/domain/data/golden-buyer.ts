/**
 * CH3-GOLDEN · 借雷坡守灯人收购金丹区域材料（设计稿 §2.7「宗外守灯人：可护法、发烬灯原告示、收购区域材料」）。
 *
 * 做法沿用坊市收购商（data/market-buyer.ts）的「出售认买家」：金丹区域材料（`CH3_GOLDEN_MATERIALS`，标价 > 0 的）
 * 只有守灯人收、普通买家不收；守灯人也只收这一类。标价是低品灵石口径，守灯人按标价的 GOLDEN_BUY_PERCENT% 收，
 * 比普通买家的一半高一成——这是玩家特地跑一趟借雷坡的理由。
 * 只在金丹总开关（CH3_GOLDEN_ENABLED）打开时生效；关闭时一切逐字节如旧（金丹材料仍是普通商品）。
 * 结算一律走 `sell` 动作（Action Gateway）；报价由服务端 `sellPriceTo` 给，前端只显示。
 */
import { CH3_GOLDEN_MATERIALS } from './ch3-golden-region.ts';
import { goldenCoreEnabled } from '../cultivation/golden-gate.ts';

export const GOLDEN_BUYER_ID = 'shoudeng';
/** 收购成数（候选，标价的 %）。普通买家 50，这里 60 */
export const GOLDEN_BUY_PERCENT = 60;

export const isGoldenBuyer = (npcId: string): boolean => goldenCoreEnabled() && npcId === GOLDEN_BUYER_ID;
/** 金丹区域材料（有标价、可买卖的那几样；天门石屑等无价线索物不算） */
export const isGoldenGood = (name: string): boolean => goldenCoreEnabled() && Object.hasOwn(CH3_GOLDEN_MATERIALS, name) && (CH3_GOLDEN_MATERIALS[name]!.price ?? 0) > 0;
/** 守灯人给的价（低品灵石）；不是这类材料 ⇒ 0。不兜底到 1，保证不高于标价的那个比例 */
export function goldenBuyPrice(name: string): number {
  const price = Object.hasOwn(CH3_GOLDEN_MATERIALS, name) ? CH3_GOLDEN_MATERIALS[name]!.price ?? 0 : 0;
  return price > 0 ? Math.floor(price * GOLDEN_BUY_PERCENT / 100) : 0;
}
export const GOLDEN_GOODS_LABEL = '金丹区域的材料';
