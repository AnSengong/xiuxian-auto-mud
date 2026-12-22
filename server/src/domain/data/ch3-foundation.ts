/** First-foundation S1 candidate tuning; later layers/Golden Core are not enabled by this table. */
export const CH3_FOUNDATION = Object.freeze({
  revision: 'ch3-foundation-s1-v1',
  materials: Object.freeze([Object.freeze({ itemId: '下品妖丹', quantity: 1 }), Object.freeze({ itemId: '泽灵苔', quantity: 2 })]),
  nextCultivationRequired: 2200,
  hpGrowth: 36, mpGrowth: 24, atkGrowth: 4,
  magicBase: 24, cultivationFactor: 1.80, staminaBonus: 5,
  abilityId: 'foundation_breath', breathRestore: 12, breathCooldown: 3
});
/**
 * CH3-G2-LAYERS：筑基二至九层（D-CH3-G2-GROWTH-G2-01 · D-CH3-G2-COST-B-01）。
 * 修为费用取 B 递增曲线（第 k 层修满所需，一层沿用上线值 2200）；晋升到第 k 层（k=2..9）时
 * 气血 / 灵力上限 ×1.08、攻伐 +2（G2）。九层修满后停住：结丹未开放。
 * 效果（吐纳系数 / 精力加成）沿用一层，费用曲线就是按这个假设反推的；灵力基数随灵力成长。
 */
export const CH3_FOUNDATION_LAYERS = Object.freeze({
  maxLayer: 9,
  /** 下标 = 层数；第 k 层修满所需修为 */
  cultNeed: Object.freeze([0, 2200, 2350, 2650, 2900, 3170, 3540, 3830, 4170, 4480] as const),
  hpPct: 0.08, mpPct: 0.08, atkStep: 2,
  /**
   * 下标 = 当前层；从第 k 层晋升到 k+1 层所耗（修为蓄满之外）：区域材料 + 下品灵石。
   * 材料取自「该层玩家进得去」的区域（B 外环 / 遗墟外围 / 师承险地 / 结丹前路），给区域材料用途，灵石则是筑基后的主要出口；
   * 修为仍是时间闸（击杀修为已压到与打坐同量级，见 CH3-G2-PACING）。脉心晶留给结丹，不在此消耗。
   */
  advance: Object.freeze([undefined,
    Object.freeze({ stones: 300, materials: Object.freeze([{ itemId: '熊胆', quantity: 2 }, { itemId: '旧船铜', quantity: 2 }]) }),
    Object.freeze({ stones: 400, materials: Object.freeze([{ itemId: '沼魂苔', quantity: 3 }, { itemId: '鹰羽', quantity: 3 }]) }),
    Object.freeze({ stones: 500, materials: Object.freeze([{ itemId: '遗墟灵铁', quantity: 3 }, { itemId: '碑灵砂', quantity: 3 }]) }),
    Object.freeze({ stones: 600, materials: Object.freeze([{ itemId: '遗墟灵铁', quantity: 4 }, { itemId: '碑灵砂', quantity: 4 }]) }),
    Object.freeze({ stones: 700, materials: Object.freeze([{ itemId: '遗墟灵铁', quantity: 5 }, { itemId: '碑灵砂', quantity: 5 }]) }),
    Object.freeze({ stones: 800, materials: Object.freeze([{ itemId: '遗墟灵铁', quantity: 6 }, { itemId: '碑灵砂', quantity: 6 }]) }),
    Object.freeze({ stones: 900, materials: Object.freeze([{ itemId: '雷纹角', quantity: 3 }, { itemId: '灵脉蛟髓', quantity: 2 }]) }),
    Object.freeze({ stones: 1000, materials: Object.freeze([{ itemId: '雷纹角', quantity: 4 }, { itemId: '灵脉蛟髓', quantity: 3 }]) })
  ] as const)
});
export interface FoundationAdvanceCost { readonly stones: number; readonly materials: readonly { readonly itemId: string; readonly quantity: number }[] }
/** 从第 layer 层（1..8）晋升到下一层所耗；九层及以上没有下一层 */
export function foundationAdvanceCostOf(layer: number): FoundationAdvanceCost | undefined {
  return Number.isInteger(layer) && layer >= 1 && layer < CH3_FOUNDATION_LAYERS.maxLayer ? CH3_FOUNDATION_LAYERS.advance[layer] : undefined;
}
export function foundationCultNeedOf(layer: number): number {
  const need = CH3_FOUNDATION_LAYERS.cultNeed[layer];
  if (!Number.isInteger(layer) || need === undefined || layer < 1) throw new Error('invalid_foundation_layer');
  return need;
}
/** 第 layer 层的灵力基数（一层 = 上线值；之后随灵力成长取整） */
export function foundationMagicBaseOf(layer: number): number {
  return Math.round(CH3_FOUNDATION.magicBase * (1 + CH3_FOUNDATION_LAYERS.mpPct) ** (layer - 1));
}
export const FOUNDATION_RETAIL_NPC = 'chenyaoshi';
