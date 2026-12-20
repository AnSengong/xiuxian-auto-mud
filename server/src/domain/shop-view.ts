/**
 * 摊子的展示视图（T-162）—— 服务端拼好，前端只渲染（铁律 6）。
 *
 * 「买得起吗」「卖多少钱」都是**数值判断**：在这里算完再下发，
 * 前端不做减法、不查 ITEMS 表、不硬编码任何货名（改货单只改 `data/shops.ts`）。
 *
 * 只读、无 IO、不改任何状态；点下去之后的结算一律走 `buy` / `sell` 动作（Action Gateway）。
 */
import type { Player, WorldState } from './types.ts';
import { ITEMS } from './world-data.ts';
import { marketBuyPercent } from './sect-world-effects.ts';
import { shopOf, pillSectOf } from './data/shops.ts';
import { selectedSectId } from './sect-account.ts';
import { sectRankOf } from './sect-membership.ts';
import { isEquipped, sellPriceTo } from './data/item-slots.ts';
import { isMarketBuyer, marketGoodsLabel } from './data/market-buyer.ts';
import { GOLDEN_BUY_PERCENT, GOLDEN_GOODS_LABEL, isGoldenBuyer } from './data/golden-buyer.ts';
import { itemGradeView, type ItemGrade } from './data/item-grades.ts';
import { requiresTradeRevision, tradeRevisionOf } from './ch1-trade.ts';
import { permitsNpcTrade } from './npc-trade-service.ts';
import { isConfiguredMerchant } from './data/npc-trade-services.ts';
import { customerQuote } from './customer-price.ts';

interface ShopGood {
  name: string;
  grade: ItemGrade | null;
  gradeName: string;
  price: number;
  originalPrice?: number;
  priceLabel?: string;
  quotedPrice?: number;
  desc: string;
  /** 灵石够不够（服务端判；前端只据此置灰按钮） */
  canAfford: boolean;
}

interface ShopSell {
  name: string;
  grade: ItemGrade | null;
  gradeName: string;
  n: number;
  /** 卖价（认买家，见 `sellPriceTo`：普通买家 = 标价的一半；坊市收购商 = 标价的 MARKET_BUY_PERCENT%） */
  price: number;
}

export interface ShopView {
  /** 第一章交易提交版本；重复提交旧版本不再结算。 */
  tradeRevision?: number;
  goods: ShopGood[];
  /** 我身上能卖给他的（装备中的不列；无标价的不列；他不收的不列 —— C2-22b 出售认买家） */
  sells: ShopSell[];
  /** ★ C2-22b：只收不卖的摊子挂一句说明（服务端拼好；普通摊子没有这个键） */
  note?: string;
}

/** 我身上能卖给这位买家的（价格认买家，见 `sellPriceTo`） */
function sellsTo(p: Player, npcId: string, marketPercent?: number): ShopSell[] {
  const sells: ShopSell[] = [];
  for (const it of p.items) {
    if (it.quest !== undefined || it.n <= 0 || isEquipped(p, it.name) || (p.flags.chapter2?.enhance?.[it.name] ?? 0) > 0) continue;
    const price = sellPriceTo(npcId, it.name, marketPercent);
    if (price > 0) {
      const same = sells.find(s => s.name === it.name);
      if (same) same.n += it.n;
      else sells.push({ name: it.name, ...(itemGradeView(it.name) ?? { grade: null, gradeName: '未知' }), n: it.n, price });
    }
  }
  return sells;
}

/** 这位 NPC 摆摊吗？摆 ⇒ 给出货单与"我能卖什么"；不摆 ⇒ `null` */
export function shopViewOf(p: Player, npcId: string, world?: WorldState): ShopView | null {
  if(!permitsNpcTrade(world,npcId,'buy')&&!permitsNpcTrade(world,npcId,'sell'))return null;
  /* ★ C2-22b / D-300：坊市收购商只收不卖 —— 货单为空，挂一句收什么、几成收
     ★ C2-47b：成数随坊市灵材价浮动（与 sell 动作同一读口 marketBuyPercent；没给世界 ⇒ 常价） */
  if (isMarketBuyer(npcId)) {
    const m = marketBuyPercent(world);
    return { goods: [], sells: sellsTo(p, npcId, m.percent), note: '只收不卖：收' + marketGoodsLabel() + '，按标价的 ' + m.percent + '% 收。' + (m.note ? m.note + '。' : '') };
  }
  /* ★ CH3-GOLDEN：借雷坡守灯人只收不卖：收金丹区域的材料（金丹开关关闭时 isGoldenBuyer 恒假） */
  if (isGoldenBuyer(npcId)) return { goods: [], sells: sellsTo(p, npcId), note: '只收不卖：收' + GOLDEN_GOODS_LABEL + '，按标价的 ' + GOLDEN_BUY_PERCENT + '% 收。' };
  const sect = pillSectOf(npcId);
  if (sect && (selectedSectId(p) !== sect.id || !sectRankOf(p))) return null;
  const shop = shopOf(npcId, p);
  if (!shop) return null;

  const goods: ShopGood[] = [];
  for (const name of shop.goods) {
    const it = ITEMS[name];
    if (sect && p.realm < (it?.realmPill?.minRealm ?? Infinity)) continue;
    if (!it || !it.price || it.price <= 0) continue;     /* 守卫另有断言；这里再兜一层，不给界面一个"0 灵石"的货 */
    const quote = customerQuote(p, npcId, it.price, world);
    goods.push({ name, ...(itemGradeView(name) ?? { grade: null, gradeName: '未知' }), ...quote, ...(isConfiguredMerchant(npcId)?{quotedPrice:quote.price}:{}), desc: it.desc ?? '', canAfford: p.stones >= quote.price });
  }

  return { goods, sells: permitsNpcTrade(world,npcId,'sell')?sellsTo(p,npcId):[], ...(requiresTradeRevision(npcId) ? { tradeRevision: tradeRevisionOf(p) } : {}) };
}
