/**
 * FLYING-SWORD-01 御剑飞行（D-FLYING-SWORD-01）—— 赶路的第三种模式，与车马并列。
 *
 * 一处集中全部**候选数值**（来源：docs/flying-sword-01/DESIGN.md §4 与 SIM.md）；报价、提交、兑换、炼器、修补都读这里。
 * 全部整数：精力按「每格百分位」、灵力按「每格千分位」、修补按「每点十分位」，避免浮点向上取整出错。
 *
 * 御剑术分三层，依次能驾驭凡铁 / 灵铁 / 精钢剑；高层可驾驭低材质的剑。速度与消耗按**实际所用那把剑**算。
 */
import type { ItemDef, StageReq } from '../types.ts';

export type SwordTier = 1 | 2 | 3;

export interface SwordTierDef {
  readonly tier: SwordTier;
  readonly material: string;
  /** 飞剑物品名 */
  readonly item: string;
  /** 御剑术（层）名 */
  readonly art: string;
  /** 每格用时 = 步行每格 × 此千分比（再不低于 SWORD_STEP_FLOOR_MS 的缩放值） */
  readonly stepPerMille: number;
  /** 每格精力（百分位）：一趟精力 = ceil(格数 × 此值 / 100) */
  readonly staminaPer100: number;
  /** 每格灵力占 mpMax 的千分位：一趟灵力 = ceil(格数 × 此值 × mpMax / 1000) */
  readonly mpPerMille: number;
  /** 耐久上限（趟）；按趟扣 1，归零剑消失 */
  readonly durability: number;
  /** 修补每点耐久的下品灵石（十分位）；整次修补 = ceil(缺的点数 × 此值 / 10) */
  readonly repairTenths: number;
  /** 铁匠铺炼器：下品灵石 + 材料 */
  readonly forge: { readonly stones: number; readonly materials: readonly (readonly [string, number])[] };
  /** 宗门器房贡献兑换飞剑本身 */
  readonly exchange: { readonly cost: number; readonly materials: readonly (readonly [string, number])[] };
  /** 驾驭这一档所需的境界（也是兑换该层御剑术的境界）；第一层走任务线，不设贡献价 */
  readonly artRealm: StageReq;
  readonly artExchange: { readonly cost: number; readonly materials: readonly (readonly [string, number])[] } | null;
}

export const SWORD_TIERS: readonly SwordTierDef[] = Object.freeze([
  {
    tier: 1, material: '凡铁', item: '凡铁飞剑', art: '《御剑诀·凡铁篇》',
    stepPerMille: 360, staminaPer100: 40, mpPerMille: 15, durability: 30, repairTenths: 10,
    forge: { stones: 60, materials: [['玄铁矿', 4]] },
    exchange: { cost: 40, materials: [['玄铁矿', 4]] },
    artRealm: { realm: 'foundation', layer: 1 }, artExchange: null
  },
  {
    tier: 2, material: '灵铁', item: '灵铁飞剑', art: '《御剑诀·灵铁篇》',
    stepPerMille: 300, staminaPer100: 25, mpPerMille: 12, durability: 80, repairTenths: 15,
    forge: { stones: 240, materials: [['遗墟灵铁', 4], ['碑灵砂', 2]] },
    exchange: { cost: 150, materials: [['遗墟灵铁', 4], ['碑灵砂', 2]] },
    artRealm: { realm: 'foundation', layer: 3 }, artExchange: { cost: 240, materials: [['遗墟灵铁', 2]] }
  },
  {
    tier: 3, material: '精钢', item: '精钢飞剑', art: '《御剑诀·精钢篇》',
    stepPerMille: 200, staminaPer100: 12, mpPerMille: 10, durability: 200, repairTenths: 15,
    forge: { stones: 600, materials: [['遗墟灵铁', 6], ['灵脉蛟髓', 2]] },
    exchange: { cost: 360, materials: [['遗墟灵铁', 6], ['灵脉蛟髓', 2]] },
    artRealm: { realm: 'foundation', layer: 7 }, artExchange: { cost: 480, materials: [['灵脉蛟髓', 1]] }
  }
] as const);

/** 御剑的最低境界：筑基一层（AnSen 2026-11-01） */
export const SWORD_MIN_REALM: StageReq = { realm: 'foundation', layer: 1 };

/** 每格最短用时（毫秒，墙钟）。前端按格发 travel/step，再快会顶容量门槛（SIM.md §D）。测试加速环境按同倍数缩放。 */
export const SWORD_STEP_FLOOR_MS = 1000;

/** 任务线「钓剑·寻鞘」首飞借的那把剑（无鞘的器灵）：按凡铁档飞，不占背包、不扣耐久、只借一次 */
export const LOAN_SWORD_NAME = '无鞘';

/** 路程至少几格才可飞（与车马一致：1 格直接走，不值得扣耐久） */
export const SWORD_MIN_STEPS = 2;

export const swordTierOfItem = (item: string): SwordTierDef | undefined => SWORD_TIERS.find(t => t.item === item);
export const swordTierOfArt = (art: string): SwordTierDef | undefined => SWORD_TIERS.find(t => t.art === art);
export const swordTierDef = (tier: number): SwordTierDef | undefined => SWORD_TIERS.find(t => t.tier === tier);

/** 三把飞剑的物品定义；兑换 / 炼器所得，不能零售，卖价也为 0（耐久记在玩家数据里，不随物品转手） */
export const FLYING_SWORD_ITEMS: Record<string, ItemDef> = Object.fromEntries(SWORD_TIERS.map(t => [t.item, {
  key: t.item, grade: t.tier === 1 ? 'low' : 'mid', type: 'mat', price: 0,
  desc: `${t.material}铸成的飞剑，筑基之后凭《御剑诀》才驾驭得动它。每飞一趟耐久减一点，最多${t.durability}趟；可到铁匠铺修补，耐久用尽则剑身崩散。`
} satisfies ItemDef]));
