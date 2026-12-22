/**
 * CH3-GOLDEN-CORE-01 · GC-DATA（F 设计稿 §2）——金丹期层表、品质、成长、修为与晋升费用。
 *
 * 纯数据 + 纯函数，无 IO；Runtime / 存档 / 前端尚未接线（波次 2）。数值全是**候选**（标 ASSUMED 的需推演或真人定稿），
 * 改定只改这张表。强度阶：金丹门槛 27（雷劫强度），金丹一至九层 = 28~36（`cultivation/stage.rankOf`）。
 */
import { BREAKTHROUGH } from './breakthrough.ts';
import { foundationBaseline } from './ch3-foundation-region.ts';
import { foundationMagicBaseOf } from './ch3-foundation.ts';

export type GoldenGrade = 'low' | 'mid' | 'high';
export const GOLDEN_GRADES: readonly GoldenGrade[] = ['low', 'mid', 'high'];
export type GoldenSegment = 'early' | 'mid' | 'late';
export interface GoldenMaterial { readonly itemId: string; readonly quantity: number }

export const CH3_GOLDEN = Object.freeze({
  revision: 'ch3-golden-v1-candidate',
  maxLayer: 9,
  /** 金丹强度阶 = rankBase + 层数；rankBase 本身是结丹门槛（雷劫强度） */
  rankBase: 27,
  /** 金丹境界效果（ASSUMED）：吐纳系数 = base × 品质 breath；精力上限比筑基再高一档；吐纳招式回灵 */
  effects: Object.freeze({ cultivationFactor: 2.2, staminaBonus: 10, abilityId: 'golden_breath', breathRestore: 20, breathCooldown: 3 }),
  /** 初 1–3 / 中 4–6 / 后 7–9；区域名见设计稿 §2.5 */
  segments: Object.freeze([
    Object.freeze({ id: 'early' as GoldenSegment, name: '初期', from: 1, to: 3, region: '烬灯原' }),
    Object.freeze({ id: 'mid' as GoldenSegment, name: '中期', from: 4, to: 6, region: '哑钟峡' }),
    Object.freeze({ id: 'late' as GoldenSegment, name: '后期', from: 7, to: 9, region: '伏蛟脊' })
  ]),
  /** 品质（渡劫成功时一次抽定，永久）。hpGrow = 每层气血/灵力成长倍；layer1Mul = 金丹一层相对中品的气血/灵力倍率（ASSUMED） */
  grades: Object.freeze({
    low: Object.freeze({ label: '下品', hpGrow: 1.06, atkStep: 2, breath: 1.0, layer1Mul: 0.9 }),
    mid: Object.freeze({ label: '中品', hpGrow: 1.08, atkStep: 3, breath: 1.1, layer1Mul: 1.0 }),
    high: Object.freeze({ label: '上品', hpGrow: 1.10, atkStep: 4, breath: 1.2, layer1Mul: 1.1 })
  } as const),
  /** 下标 = 层数；第 k 层修满所需修为（接筑基 4480 的递增曲线，ASSUMED 6000→9000） */
  cultNeed: Object.freeze([0, 6000, 6400, 6800, 7200, 7600, 8000, 8400, 8700, 9000] as const),
  /** 击杀修为（未乘境界系数）：筑基为 10，金丹 14（ASSUMED），仍保持打坐为主、打怪为辅 */
  killCult: 14,
  /** 下标 = 当前层（1..8）；晋升耗中品灵石（ASSUMED 10→30） */
  advanceStones: Object.freeze([0, 10, 12, 14, 17, 20, 23, 26, 30] as const),
  /** 晋升耗材（修为蓄满之外）：段内用本段材料；段边界（3→4、6→7）要求「下一段区域」的材料 */
  advanceMaterials: Object.freeze({
    early: Object.freeze([{ itemId: '灯芯灰', quantity: 3 }, { itemId: '长明蜡', quantity: 2 }] as const),
    mid: Object.freeze([{ itemId: '哑钟铜', quantity: 3 }, { itemId: '雷音石', quantity: 2 }] as const),
    late: Object.freeze([{ itemId: '蛟脊骨', quantity: 3 }, { itemId: '地脉乳', quantity: 2 }] as const)
  }),
  /** 后期守点掉落、本境界不消耗的伏笔材料（同脉心晶的做法） */
  foreshadowMaterial: '天门石屑',
  /** 结丹：前置修为 = 筑基九层蓄满；主材来自筑基档可进区域（无死循环） */
  breakthrough: Object.freeze({
    cultRequired: 4480,
    materials: Object.freeze([{ itemId: '脉心晶', quantity: 1 }, { itemId: '灵脉蛟髓', quantity: 2 }, { itemId: '雷纹角', quantity: 3 }] as const)
  }),
  /** 渡劫可带的三类辅助物（物品名；渡劫阵盘须在渡劫台，用前校验）；渡劫台 = 宗门职责地点 cliff（ASSUMED） */
  tribulationItems: Object.freeze({ talisman: '避雷符', treasure: '雷击木护符', array: '渡劫阵盘' }),
  platformDepartment: 'cliff',
  /**
   * 金丹档击杀的灵石掉落（设计稿 §2.4：直接给中品，不让玩家天天兑换；上品只在后期守点少量掉落且仍不开放消费）。
   * 取代旧的「40% × 2~9 块下品」；阶 ≤ 27 的敌人仍走旧规则。数值是候选，经 tools/ch3-golden/economy-sim.mts 推演使直掉中品约占晋升中品耗费的一半上下（ASSUMED）。
   */
  loot: Object.freeze({
    /** 敌人强度阶 > rankBase 才算金丹档 */
    rankBase: 27,
    /** 普通：chance = base + perRank × (阶 − 28)，每次 1 块 */
    normal: Object.freeze({ chanceBase: 0.025, chancePerRank: 0.004, mid: Object.freeze([1, 1] as const) }),
    elite: Object.freeze({ chance: 0.12, mid: Object.freeze([1, 2] as const) }),
    guard: Object.freeze({ chance: 0.3, mid: Object.freeze([1, 2] as const) }),
    /** 上品灵石：只有这些守点首领掉，每次最多 1 块 */
    high: Object.freeze({ keys: Object.freeze(['gd_gate_guard'] as readonly string[]), chance: 0.15 })
  }),
  /** 炼丹地点：回春药铺（陈药师当值时）。炼制不收灵石，只耗材料 */
  craftVenue: Object.freeze({ npcId: 'chenyaoshi', loc: 'yaopu' }),
  /** 渡劫辅助物的宗门贡献兑换（ASSUMED）：在本宗丹房（丹药执事处）办理，护符 / 阵盘另耗材料 */
  tribulationAidExchange: Object.freeze({
    避雷符: Object.freeze({ contribution: 60, materials: Object.freeze([] as readonly GoldenMaterial[]), max: 9 }),
    雷击木护符: Object.freeze({ contribution: 80, materials: Object.freeze([{ itemId: '雷击木', quantity: 2 }] as readonly GoldenMaterial[]), max: 1 }),
    渡劫阵盘: Object.freeze({ contribution: 200, materials: Object.freeze([{ itemId: '长明蜡', quantity: 1 }] as readonly GoldenMaterial[]), max: 1 })
  } as Readonly<Record<string, { readonly contribution: number; readonly materials: readonly GoldenMaterial[]; readonly max: number }>>),
  /** 炼丹人：凝金丹与渡劫丹都只能由陈药师炼制（用户 2026-10-15），不进商店 */
  crafter: 'chenyaoshi',
  /**
   * 渡劫丹配方（回复量见 ch3-golden-tribulation 的 TRIBULATION.pills，键名必须一致）：越强越难成，料取筑基档区域材料（ASSUMED）。
   * 成败都耗料；炼制者加成待波次 2 定。
   */
  tribulationPillCraft: Object.freeze({
    回元丹: Object.freeze({ rate: 0.9, materials: Object.freeze([{ itemId: '沼魂苔', quantity: 2 }, { itemId: '熊胆', quantity: 1 }] as const) }),
    养元丹: Object.freeze({ rate: 0.8, materials: Object.freeze([{ itemId: '碑灵砂', quantity: 2 }, { itemId: '鹰羽', quantity: 2 }] as const) }),
    固脉丹: Object.freeze({ rate: 0.7, materials: Object.freeze([{ itemId: '雷纹角', quantity: 2 }, { itemId: '碑灵砂', quantity: 1 }] as const) }),
    护心丹: Object.freeze({ rate: 0.55, materials: Object.freeze([{ itemId: '灵脉蛟髓', quantity: 1 }, { itemId: '雷纹角', quantity: 1 }, { itemId: '下品妖丹', quantity: 1 }] as const) }),
    还阳丹: Object.freeze({ rate: 0.4, materials: Object.freeze([{ itemId: '灵脉蛟髓', quantity: 2 }, { itemId: '雷纹角', quantity: 2 }, { itemId: '下品妖丹', quantity: 2 }] as const) })
  } as Readonly<Record<string, { readonly rate: number; readonly materials: readonly GoldenMaterial[] }>>),
  /**
   * 渡劫丹的第二条来源：宗门贡献兑换（用户 2026-10-15）。价格随回复量上升，还阳丹最贵最稀有（ASSUMED）；
   * 每人每种限兑 1 次（再兑 ×1.5，与凝金丹同口径）。商店不卖。
   */
  tribulationPillExchange: Object.freeze({ 回元丹: 40, 养元丹: 70, 固脉丹: 110, 护心丹: 170, 还阳丹: 300 } as Readonly<Record<string, number>>),
  /** 结丹丹药「凝金丹」。兑换价（宗门贡献）；每人每品限兑 1 次，失败后可再兑，再兑价格 ×1.5 */
  pill: Object.freeze({
    itemIds: Object.freeze({ low: '凝金丹·下品', mid: '凝金丹·中品', high: '凝金丹·上品' } as const),
    exchangeContribution: Object.freeze({ low: 300, mid: 500, high: 800 } as const),
    reExchangeMul: 1.5,
    /** 陈药师炼制：成丹率（品阶越高越难，ASSUMED）与用料；炼制者另加成待波次 2 定 */
    craftRate: Object.freeze({ low: 0.6, mid: 0.45, high: 0.3 } as const),
    craftMaterials: Object.freeze({
      low: Object.freeze([{ itemId: '灵脉蛟髓', quantity: 2 }, { itemId: '雷纹角', quantity: 2 }, { itemId: '下品妖丹', quantity: 3 }] as const),
      mid: Object.freeze([{ itemId: '灵脉蛟髓', quantity: 3 }, { itemId: '雷纹角', quantity: 3 }, { itemId: '下品妖丹', quantity: 4 }] as const),
      high: Object.freeze([{ itemId: '灵脉蛟髓', quantity: 4 }, { itemId: '雷纹角', quantity: 4 }, { itemId: '下品妖丹', quantity: 6 }] as const)
    })
  }),
  /** 品质抽取表（百分点，每行和为 100）：行 = 丹药品阶，列 = 下/中/上品金丹（设计稿 §2.2） */
  gradeOdds: Object.freeze({
    low: Object.freeze({ low: 70, mid: 27, high: 3 }),
    mid: Object.freeze({ low: 35, mid: 55, high: 10 }),
    high: Object.freeze({ low: 10, mid: 55, high: 35 })
  } as const),
  /** 灵根每高 0.05 系数，5 个百分点从下品挪到上品；上品不超 60；硬扛每 3 道挪 2 点、最多 6 */
  rootShiftPerStep: 5, rootStep: 0.05, highCap: 60, hardPerBolts: 3, hardShift: 2, hardShiftMax: 6,
  /** 渡劫失败/虚弱（设计稿 §2.2、§2.8）：虚弱期间修炼效率与战斗属性各 −20% */
  weak: Object.freeze({ days: 7, mul: 0.8 }),
  failure: Object.freeze({ hpLeft: 1, cultLossRate: 0.3, materialKeepRate: 0.5, pillConsumed: true })
});

export const goldenSegmentOf = (layer: number): GoldenSegment | undefined =>
  CH3_GOLDEN.segments.find(s => layer >= s.from && layer <= s.to)?.id;
export const isGoldenGrade = (g: unknown): g is GoldenGrade => g === 'low' || g === 'mid' || g === 'high';
export const goldenRankOf = (layer: number): number => CH3_GOLDEN.rankBase + layer;

/** 灵根系数（沿用破境已有表）；未知灵根按混杂处理，不放大品质 */
export function rootFactorOf(root: string): number {
  return Object.hasOwn(BREAKTHROUGH.roots, root) ? BREAKTHROUGH.roots[root]! : BREAKTHROUGH.roots.mixed!;
}

export function goldenCultNeedOf(layer: number): number {
  const need = Number.isInteger(layer) && layer >= 1 && layer <= CH3_GOLDEN.maxLayer ? CH3_GOLDEN.cultNeed[layer] : undefined;
  if (need === undefined) throw new Error('invalid_golden_layer');
  return need;
}

export interface GoldenAdvanceCost { readonly stones: number; readonly materials: readonly GoldenMaterial[] }
/** 从第 layer 层（1..8）晋升到下一层所耗；中品灵石计价。段边界（3→4、6→7）取下一段材料 */
export function goldenAdvanceCostOf(layer: number): GoldenAdvanceCost | undefined {
  if (!Number.isInteger(layer) || layer < 1 || layer >= CH3_GOLDEN.maxLayer) return undefined;
  const seg = goldenSegmentOf(layer + 1)!;
  return { stones: CH3_GOLDEN.advanceStones[layer]!, materials: CH3_GOLDEN.advanceMaterials[seg] };
}

export interface GoldenStats { readonly hp: number; readonly mp: number; readonly atk: number }
/**
 * 金丹第 layer 层的基准玩家（设计稿 §2.3）：金丹一层（中品）= 把筑基每层 ×1.08、+2 攻伐的曲线从筑基九层再外推 9 层；
 * 之后按品质逐层成长。下/上品一层气血灵力按 layer1Mul 浮动；攻伐一层统一、此后按品质 atkStep。
 */
export function goldenBaseline(layer: number, grade: GoldenGrade = 'mid'): GoldenStats {
  const k = Math.max(1, Math.min(CH3_GOLDEN.maxLayer, Math.floor(layer)));
  const g = CH3_GOLDEN.grades[grade];
  const nine = foundationBaseline(9);
  const scale = 1.08 ** 9 * g.layer1Mul * g.hpGrow ** (k - 1);
  return {
    hp: Math.round(nine.hp * scale),
    mp: Math.round(foundationMagicBaseOf(9) * scale),
    atk: nine.atk + 18 + g.atkStep * (k - 1)
  };
}

/** 渡劫丹兑换价：首兑原价，之后 ×1.5；未知丹返回 undefined */
export function tribulationPillPriceOf(name: string, timesBefore: number): number | undefined {
  if (!Object.hasOwn(CH3_GOLDEN.tribulationPillExchange, name)) return undefined;
  const base = CH3_GOLDEN.tribulationPillExchange[name]!;
  return timesBefore > 0 ? Math.round(base * CH3_GOLDEN.pill.reExchangeMul) : base;
}

/** 兑换价（宗门贡献）。timesBefore = 该品阶此前已兑换次数；首兑原价，之后 ×1.5（取整） */
export function pillExchangePriceOf(grade: GoldenGrade, timesBefore: number): number {
  const base = CH3_GOLDEN.pill.exchangeContribution[grade];
  return timesBefore > 0 ? Math.round(base * CH3_GOLDEN.pill.reExchangeMul) : base;
}
