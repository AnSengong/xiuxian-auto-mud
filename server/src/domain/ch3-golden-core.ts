/**
 * CH3-GOLDEN-CORE-01 · GC-DATA 纯规则：金丹品质抽取、结丹资格、丹药炼制/兑换、虚弱。无 IO；随机数由调用方注入。
 */
import { parseCultivationStage, type CultivationStage } from './cultivation/stage.ts';
import {
  CH3_GOLDEN, GOLDEN_GRADES, goldenAdvanceCostOf, goldenCultNeedOf, isGoldenGrade, pillExchangePriceOf, rootFactorOf, tribulationPillPriceOf,
  type GoldenGrade, type GoldenMaterial
} from './data/ch3-golden.ts';

export interface GradeOdds { low: number; mid: number; high: number }

/**
 * 品质概率（百分点，整数，和为 100）：丹药品阶定底，灵根每高 0.05 把 5 点从下品挪到上品（低则反向），
 * 硬扛（未借助避雷符的道数）每 3 道再挪 2 点、最多 +6；下品不低于 0、上品不超过 60。
 */
export function gradeOddsOf(pill: GoldenGrade, root: string, hardBolts: number): GradeOdds {
  if (!isGoldenGrade(pill)) throw new Error('invalid_pill_grade');
  const o: GradeOdds = { ...CH3_GOLDEN.gradeOdds[pill] };
  const steps = Math.round((rootFactorOf(root) - 1) / CH3_GOLDEN.rootStep);
  const hard = Math.min(CH3_GOLDEN.hardShiftMax, Math.floor(Math.max(0, hardBolts) / CH3_GOLDEN.hardPerBolts) * CH3_GOLDEN.hardShift);
  let shift = steps * CH3_GOLDEN.rootShiftPerStep + hard;   /* >0 下→上；<0 上→下 */
  if (shift > 0) { const m = Math.min(shift, o.low); o.low -= m; o.high += m; }
  else if (shift < 0) { const m = Math.min(-shift, o.high); o.high -= m; o.low += m; }
  if (o.high > CH3_GOLDEN.highCap) { o.mid += o.high - CH3_GOLDEN.highCap; o.high = CH3_GOLDEN.highCap; }
  return o;
}
/** 抽一次品质；u ∈ [0,1)，服务端随机。结果写入存档后不再重抽。 */
export function drawGoldenGrade(odds: GradeOdds, u: number): GoldenGrade {
  if (!(u >= 0 && u < 1)) throw new Error('invalid_random');
  const x = u * (odds.low + odds.mid + odds.high);
  return x < odds.low ? 'low' : x < odds.low + odds.mid ? 'mid' : 'high';
}

/* ---------------- 金丹档击杀的灵石掉落（设计稿 §2.4） ---------------- */
export interface GoldenLootEnemy { rank: number; tier: string; guard?: boolean; key?: string }
const isGoldenRank = (rank: number): boolean => Number.isFinite(rank) && rank > CH3_GOLDEN.loot.rankBase;
function lootChances(e: GoldenLootEnemy): { chance: number; mid: readonly [number, number] } {
  const L = CH3_GOLDEN.loot;
  if (e.guard) return L.guard;
  if (e.tier === 'elite') return L.elite;
  return { chance: Math.min(0.5, L.normal.chanceBase + L.normal.chancePerRank * Math.max(0, e.rank - (L.rankBase + 1))), mid: L.normal.mid };
}
/** 一次击杀的中 / 上品掉落；阶 ≤ 27（非金丹档）返回 null，调用方走旧的下品规则。rand 每次调用取一个 [0,1)，顺序固定：中品是否掉 → 件数 → 上品是否掉。 */
export function goldenKillLootOf(e: GoldenLootEnemy, rand: () => number): { mid: number; high: number } | null {
  if (!isGoldenRank(e.rank)) return null;
  const c = lootChances(e), L = CH3_GOLDEN.loot;
  let mid = 0;
  if (rand() < c.chance) mid = c.mid[0] + Math.floor(rand() * (c.mid[1] - c.mid[0] + 1));
  const high = e.key !== undefined && L.high.keys.includes(e.key) && rand() < L.high.chance ? 1 : 0;
  return { mid, high };
}
/** 同一规则的期望值（推演用） */
export function goldenKillLootExpectation(e: GoldenLootEnemy): { mid: number; high: number } {
  if (!isGoldenRank(e.rank)) return { mid: 0, high: 0 };
  const c = lootChances(e), L = CH3_GOLDEN.loot;
  return { mid: c.chance * (c.mid[0] + c.mid[1]) / 2, high: e.key !== undefined && L.high.keys.includes(e.key) ? L.high.chance : 0 };
}

export type Inventory = Readonly<Record<string, number>>;
const have = (inv: Inventory, m: GoldenMaterial): boolean => (inv[m.itemId] ?? 0) >= m.quantity;

export type ReadinessRefusal = 'not_foundation_nine' | 'cultivation_short' | 'no_pill' | 'materials_short' | 'already_golden' | 'invalid_stage';
/**
 * 结丹资格（只判定、不扣）：筑基九层修为蓄满 + 持有凝金丹（任一品阶，取最高品阶）+ 区域主材。
 * 灵石不在此判——结丹本身不耗灵石；中品灵石用在后续晋升。
 */
export function goldenReadiness(input: { stage: unknown; cultivation: number; inventory: Inventory }):
  { ok: true; pill: GoldenGrade } | { ok: false; reason: ReadinessRefusal } {
  const stage: CultivationStage | undefined = parseCultivationStage(input.stage);
  if (!stage) return { ok: false, reason: 'invalid_stage' };
  if (stage.realmId === 'golden') return { ok: false, reason: 'already_golden' };
  if (stage.realmId !== 'foundation' || stage.layer !== 9) return { ok: false, reason: 'not_foundation_nine' };
  if (!(input.cultivation >= CH3_GOLDEN.breakthrough.cultRequired)) return { ok: false, reason: 'cultivation_short' };
  const pill = [...GOLDEN_GRADES].reverse().find(g => (input.inventory[CH3_GOLDEN.pill.itemIds[g]] ?? 0) > 0);
  if (!pill) return { ok: false, reason: 'no_pill' };
  if (!CH3_GOLDEN.breakthrough.materials.every(m => have(input.inventory, m))) return { ok: false, reason: 'materials_short' };
  return { ok: true, pill };
}

/** 炼制一炉：u ∈ [0,1)。材料不足不开炉；成败都耗料（调用方落库）。 */
export function craftGoldenPill(grade: GoldenGrade, inventory: Inventory, u: number):
  { ok: true; success: boolean; consumed: readonly GoldenMaterial[] } | { ok: false; reason: 'materials_short' } {
  if (!(u >= 0 && u < 1)) throw new Error('invalid_random');
  const need = CH3_GOLDEN.pill.craftMaterials[grade];
  if (!need.every(m => have(inventory, m))) return { ok: false, reason: 'materials_short' };
  return { ok: true, success: u < CH3_GOLDEN.pill.craftRate[grade], consumed: need };
}

/** 炼制渡劫丹（陈药师）：未知丹名拒绝；材料不足不开炉；成败都耗料。u ∈ [0,1)。 */
export function craftTribulationPill(name: string, inventory: Inventory, u: number):
  { ok: true; success: boolean; consumed: readonly GoldenMaterial[] } | { ok: false; reason: 'unknown_pill' | 'materials_short' } {
  if (!(u >= 0 && u < 1)) throw new Error('invalid_random');
  if (!Object.hasOwn(CH3_GOLDEN.tribulationPillCraft, name)) return { ok: false, reason: 'unknown_pill' };
  const recipe = CH3_GOLDEN.tribulationPillCraft[name]!;
  if (!recipe.materials.every(m => have(inventory, m))) return { ok: false, reason: 'materials_short' };
  return { ok: true, success: u < recipe.rate, consumed: recipe.materials };
}

/** 宗门贡献兑换：返回价格或拒绝。priorCount = 该品阶此前已兑次数（首兑原价，之后 ×1.5）。 */
export function exchangeGoldenPill(input: { grade: GoldenGrade; contribution: number; priorCount: number }):
  { ok: true; price: number } | { ok: false; reason: 'contribution_short' | 'invalid' } {
  if (!isGoldenGrade(input.grade) || !Number.isInteger(input.priorCount) || input.priorCount < 0 || !Number.isInteger(input.contribution)) return { ok: false, reason: 'invalid' };
  const price = pillExchangePriceOf(input.grade, input.priorCount);
  return input.contribution >= price ? { ok: true, price } : { ok: false, reason: 'contribution_short' };
}

/** 宗门贡献兑换渡劫丹：只判定价格，不扣；priorCount = 该种此前已兑次数。 */
export function exchangeTribulationPill(input: { name: string; contribution: number; priorCount: number }):
  { ok: true; price: number } | { ok: false; reason: 'unknown_pill' | 'contribution_short' | 'invalid' } {
  if (!Number.isInteger(input.priorCount) || input.priorCount < 0 || !Number.isInteger(input.contribution)) return { ok: false, reason: 'invalid' };
  const price = tribulationPillPriceOf(input.name, input.priorCount);
  if (price === undefined) return { ok: false, reason: 'unknown_pill' };
  return input.contribution >= price ? { ok: true, price } : { ok: false, reason: 'contribution_short' };
}

/** 金丹一至八层晋升资格：当前层修为蓄满、中品灵石与耗材够。只判定不扣。 */
export function goldenAdvanceReadiness(input: { layer: number; cultivation: number; midStones: number; inventory: Inventory }):
  { ok: true } | { ok: false; reason: 'max_layer' | 'cultivation_short' | 'stones_short' | 'materials_short' | 'invalid' } {
  if (!Number.isInteger(input.layer) || input.layer < 1) return { ok: false, reason: 'invalid' };
  const cost = goldenAdvanceCostOf(input.layer);
  if (!cost) return { ok: false, reason: 'max_layer' };
  if (!(input.cultivation >= goldenCultNeedOf(input.layer))) return { ok: false, reason: 'cultivation_short' };
  if (!(input.midStones >= cost.stones)) return { ok: false, reason: 'stones_short' };
  if (!cost.materials.every(m => have(input.inventory, m))) return { ok: false, reason: 'materials_short' };
  return { ok: true };
}

/** 虚弱：返回剩余世界日（从 startDay 起算 7 日），期间修炼效率与战斗属性乘 0.8。 */
export function weakRemainingDays(weakSinceDay: number, today: number): number {
  return Math.max(0, weakSinceDay + CH3_GOLDEN.weak.days - today);
}
export const weakMulAt = (weakSinceDay: number | undefined, today: number): number =>
  weakSinceDay !== undefined && weakRemainingDays(weakSinceDay, today) > 0 ? CH3_GOLDEN.weak.mul : 1;
