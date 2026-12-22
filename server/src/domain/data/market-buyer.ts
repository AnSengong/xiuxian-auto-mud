/**
 * C2-22b 坊市收购（D-300）——「出售认买家」。
 *
 * 开发计划 C2-22：坊市收购价不高于售价的 40%，倒卖无利可图。
 * 全局 `sellPriceOf`（标价一半）**不动** —— 它是第一章的经济口径（parity / 冻结测试都钉着）。
 * 做法：云集坊市收购行放一位收购商（tier1、模板台词、不调 AI），只收「坊市货」，按标价的 MARKET_BUY_PERCENT 收；
 * 「坊市货」= 第二章材料里用途分类（D-295 `CH2_MATERIAL_USE`）落在 MARKET_BUY_USES 的那几类，
 * 镇上与宗门里的普通买家一律不收 —— 这就是玩家要跑一趟坊市的理由。第一章物品不在其列，出售行为与价格逐一不变。
 *
 * 要改：收购成数改 MARKET_BUY_PERCENT（守卫要求 ≤ 40）；多收几类改 MARKET_BUY_USES（那几类随即从普通买家处下架）。
 * 结算一律走 `sell` 动作（Action Gateway）；报价由服务端 `item-slots.sellPriceTo` 给，前端只显示。
 */
import type { NpcDef } from '../types.ts';
import { CH2_MATERIAL_USE, type MaterialUse } from './ch2-materials.ts';
import { REALM_DEFS } from './secret-realms.ts';

/** 收购价 = floor(标价 × 本数 / 100)（候选 40；开发计划要求 ≤ 40） */
export const MARKET_BUY_PERCENT = 40;

/** 坊市收哪几类（D-295 用途分类；候选只收灵性材料 —— 地点描述与泽灵苔的描述都写着「坊市收灵性材料」） */
export const MARKET_BUY_USES: readonly MaterialUse[] = ['spirit'];

/** 用途分类的叫法（拒收台词 / 货单提示用） */
export const MATERIAL_USE_LABEL: Readonly<Record<MaterialUse, string>> = {
  forge: '炼器材料', alchemy: '丹材', spirit: '灵性材料', clue: '来历不明的东西'
};

/** 收购商（全图唯一一位） */
export const MARKET_BUYER_ID = 'cenjiu';

export function isMarketBuyer(npcId: string): boolean {
  return npcId === MARKET_BUYER_ID;
}

/**
 * ★ 秘境材料的用途（简报里 `materials[].use`，生成时汇总在 `RealmDef.materialUse`）并入坊市分类：
 * 秘境里标「灵性」的材料（雾隐草 / 幻蝶鳞粉 / 镇灵砂 / 妖魄残片…）和别的灵性材料一样只有坊市收。
 * 以后加秘境、加材料不用再改这里 —— 这是同一张分类表的第二个来源，第二章材料表（`CH2_MATERIAL_USE`）优先。
 */
const REALM_MATERIAL_USE: Readonly<Record<string, MaterialUse>> = Object.freeze(Object.assign({}, ...REALM_DEFS.map((d) => d.materialUse)));
function materialUseOf(name: string): MaterialUse | undefined {
  if (Object.hasOwn(CH2_MATERIAL_USE, name)) return CH2_MATERIAL_USE[name];
  return Object.hasOwn(REALM_MATERIAL_USE, name) ? REALM_MATERIAL_USE[name] : undefined;
}

/** 这件东西是不是「只有坊市收」的那一类（普通买家不收，收购商收） */
export function isMarketGood(name: string): boolean {
  const use = materialUseOf(name);
  return use !== undefined && MARKET_BUY_USES.includes(use);
}

/** 这件第二章 / 秘境材料属哪一类的叫法（不是这两类材料 ⇒ ''） */
export function materialUseLabelOf(name: string): string {
  const use = materialUseOf(name);
  return use === undefined ? '' : MATERIAL_USE_LABEL[use];
}

/** 坊市收的那几类，连起来的叫法（「灵性材料」/「灵性材料、丹材」） */
export function marketGoodsLabel(): string {
  return MARKET_BUY_USES.map((u) => MATERIAL_USE_LABEL[u]).join('、');
}

/** 收购商本人（world-data 合入 NPCS，并登记到他的地点） */
export const MARKET_NPCS: Record<string, NpcDef> = {
  [MARKET_BUYER_ID]: {
    key: MARKET_BUYER_ID, name: '收货掌柜·岑九', tier: 1, loc: 'yj_shouhuo', occupation0: '收货掌柜',
    lines: [
      '"东西放柜上。值几个钱，我说了算 —— 不还价。"',
      '"带灵性的东西，镇上那些铺子不识货，到头来都得送到我这儿。"',
      '"标价是卖的价，收的价从来不是一回事。嫌少，你拿回去就是。"'
    ],
    desc: '瘦长脸，眼皮总耷着；可你的包袱一进门，他的眼就先睁开了。'
  }
};
