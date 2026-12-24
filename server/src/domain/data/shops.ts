import { DEITY_SHOPS } from './deity-npcs.ts';
import { deityActivityRefusal } from '../deity-access.ts';
import { NASCENT_SHOPS } from './nascent-npcs.ts';
import { nascentActivityRefusal } from '../nascent-access.ts';
import { realmExpansionOpen } from './realm-expansion.ts';
import { chapter4SupplyPending } from '../chapter4-challenge.ts';
import { CHAPTER4_CHALLENGE } from './chapter4-challenge.ts';
/**
 * 货单 —— **谁在摊子上摆什么**（T-162 / D-186）。
 *
 * ## 这张表是什么、不是什么
 *
 * 界面要给玩家一个"买 / 卖"的入口，就得先回答"这位掌柜卖什么"。此前的答案是前端写死的两行
 * （陈药师：疗伤丹、聚气散）—— 于是规格里写明「回春药铺可买」的**引气丹**、
 * 护具表里写明「铁匠铺可买」的**软甲 / 铁叶甲 / 青布道袍**，界面上**根本点不到**
 * （试玩记录 PT-08）；`sell` 服务端早已实现，前端一个入口都没有（PT-07）。
 *
 * C2-09a：它同时是服务端购买白名单与界面货单。`buy` 要求 tier1、人在眼前，
 * 并且商品在该卖家的 goods 中；有标价的材料不能凭客户端请求出现在柜台。
 * `sell` 仍沿用 tier1 在场与现有回收规则，不要求回收物品在售货单中。
 * 原 D-186 的预留在本工单落地；三家原货单及标价保持不变。
 *
 * ## 加一条货
 *
 * 货名必须在 `world-data.ITEMS` 里且**有标价**（`price > 0`）；
 * 守卫见 `tests/t162-quick-shop-meditate.test.ts B 组`。价格只有一个来源（ITEMS），这里**不抄价格**。
 */
interface ShopDef {
  /** 摆出来卖的东西（按界面显示顺序） */
  goods: readonly string[];
}
import { CH2_PILL_GOODS } from './realm-pills.ts';
import { SECTS, type SectConfig } from './sects.ts';
import type { Player } from '../types.ts';
import { CH3_FOUNDATION, FOUNDATION_RETAIL_NPC } from './ch3-foundation.ts';
import { configuredTradeService } from './npc-trade-services.ts';

export function pillSectOf(npcId: string): SectConfig | undefined {
  return Object.values(SECTS).find(c => c.roles.pillVendor === npcId);
}
export function shopOf(npcId: string, p?: Player): ShopDef | undefined {
  const service=configuredTradeService(npcId);
  if(service)return service.goods.length||service.buyback?{goods:service.goods}:undefined;
  if (Object.hasOwn(DEITY_SHOPS, npcId) && (!realmExpansionOpen() || (p && deityActivityRefusal(p)))) return undefined;
  if (Object.hasOwn(NASCENT_SHOPS, npcId) && (!realmExpansionOpen() || (p && nascentActivityRefusal(p)))) {
    return p && chapter4SupplyPending(p,{type:'buy',id:npcId,name:CHAPTER4_CHALLENGE.supply}) ? {goods:[CHAPTER4_CHALLENGE.supply]} : undefined;
  }
  if (npcId === FOUNDATION_RETAIL_NPC && p && p.realm === 9) return { goods: [...SHOPS[npcId].goods, ...CH3_FOUNDATION.materials.map(m => m.itemId)] };
  return pillSectOf(npcId) ? { goods: CH2_PILL_GOODS } : Object.hasOwn(SHOPS, npcId) ? SHOPS[npcId] : undefined;
}

export const SHOPS: Readonly<Record<string, ShopDef>> = {
  ...DEITY_SHOPS,
  ...NASCENT_SHOPS,
  qianbanliang: { goods: CH2_PILL_GOODS },
  /* 酒肆：填肚子的；★ MAP-COG-2 掌柜兼卖一张镇外简图（南来北往的人留下的手绘） */
  wangzhanggui: { goods: ['干粮', '镇外山道简图'] },
  /* 药铺：疗伤、补气、冲关（引气丹 60 —— 规格 §2.3 写明的三条来源之一） */
  chenyaoshi: { goods: ['疗伤丹', '聚气散', '引气丹', '长青灵露', '固元延寿丹'] },
  /* 铁匠铺：兵器与护具（护具表 `data/armor.ts` 的 `from` 写着"铁匠铺可买"） */
  zhaotieshan: { goods: ['木棍', '短刀', '粗铁剑', '优质铁剑', '夹棉护衣', '软甲', '铁叶甲', '青布道袍'] }
};
