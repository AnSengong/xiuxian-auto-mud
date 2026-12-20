/**
 * CH3-GOLDEN-CORE-01 · GC-TRIB 纯规则（F 设计稿 §2.2 雷劫）。无 IO、不读存档；随机数由调用方注入（服务端 rng）。
 *
 * 雷劫是特殊战斗：对手是「天雷」，只按道数劈下，撑过全部九道即成功。伤害按**筑基九层基准气血**的百分比设计
 * （不按金丹算），三波每波三道、越往后越重。对抗手段：回元丹类、避雷符、雷击木护符、渡劫阵盘（须在渡劫台）、护法。
 * 全部数值是候选（ASSUMED），目标手感见 `tools/ch3-golden/tribulation-balance.mts` 的推演。
 */
import { CH3_GOLDEN } from './data/ch3-golden.ts';

export type GuardianTier = 'none' | 'master' | 'elder';
export const TRIBULATION = Object.freeze({
  /** 三波，每波 count 道；pct = 每道占 refHp 的比例（候选：合计 165%） */
  waves: Object.freeze([
    Object.freeze({ count: 3, pct: 0.12 }), Object.freeze({ count: 3, pct: 0.18 }), Object.freeze({ count: 3, pct: 0.25 })
  ]),
  /** 设计基准：筑基九层基准玩家气血（设计稿 §2.3 的 465）；玩家气血更高则更稳 */
  refHp: 465,
  /** 每道伤害在 ±variance 内均匀浮动（候选 15%） */
  variance: 0.6,
  /**
   * 渡劫丹：每种回复 hpMax 的不同比例，**同一种丹一次雷劫只能服一次**（要带不同的丹）；每道之前最多服一枚。
   * 候选：三枚（回元/养元/固脉）合计 66%，与上一版「3 枚 × 22%」同量级。
   */
  pills: Object.freeze({ 回元丹: 0.18, 养元丹: 0.22, 固脉丹: 0.26, 护心丹: 0.30, 还阳丹: 0.36 } as Readonly<Record<string, number>>),
  talismanCut: 0.30,
  treasureCut: 0.05,
  arrayCut: 0.08,
  /** 护法只对最后一波每道减伤：师傅低于金丹 10%，金丹长辈 30% */
  guardianCut: Object.freeze({ none: 0, master: 0.04, elder: 0.12 } as const)
});
export const TRIBULATION_BOLTS = TRIBULATION.waves.reduce((n, w) => n + w.count, 0);

export interface TribulationPrep {
  /** 渡劫开始时的气血与上限 */
  hp: number; hpMax: number;
  /** 携带的渡劫丹（种类互不相同，同一种只算一次，见 TRIBULATION.pills） */
  pills: readonly string[];
  /** 避雷符张数（一次性，用在最重的几道上） */
  talismans: number;
  /** 雷击木护符：全程每道减伤 */
  treasure: boolean;
  /** 渡劫阵盘：全程减伤（须在渡劫台使用——调用方保证） */
  array: boolean;
  guardian: GuardianTier;
}
export interface TribulationResult {
  success: boolean;
  /** 已扛下的道数（失败时 = 倒在第几道之前） */
  boltsSurvived: number;
  hpLeft: number;
  /** 实际服下的丹（按服用顺序） */
  pillsUsed: string[];
  talismansUsed: number;
  /** 未借助避雷符扛下的道数（品质「硬扛加成」依据） */
  hardBolts: number;
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
export function validateTribulationPrep(p: TribulationPrep): string | undefined {
  if (!finite(p.hp) || !finite(p.hpMax) || p.hpMax <= 0 || p.hp <= 0 || p.hp > p.hpMax) return 'invalid_hp';
  if (!Number.isInteger(p.talismans) || p.talismans < 0 || p.talismans > 99) return 'invalid_count';
  if (!Array.isArray(p.pills) || p.pills.some(n => typeof n !== 'string' || !Object.hasOwn(TRIBULATION.pills, n))) return 'invalid_pill';
  if (new Set(p.pills).size !== p.pills.length) return 'duplicate_pill';
  if (!Object.hasOwn(TRIBULATION.guardianCut, p.guardian)) return 'invalid_guardian';
  return undefined;
}

/** 每道天雷的名义伤害（未浮动、未减伤）：按道序 0..8 */
export function boltBaseDamage(index: number): number {
  let i = index;
  for (const w of TRIBULATION.waves) {
    if (i < w.count) return TRIBULATION.refHp * w.pct;
    i -= w.count;
  }
  throw new Error('invalid_bolt_index');
}
const waveOfBolt = (index: number): number => {
  let i = index;
  for (let w = 0; w < TRIBULATION.waves.length; w++) { if (i < TRIBULATION.waves[w]!.count) return w; i -= TRIBULATION.waves[w]!.count; }
  return TRIBULATION.waves.length - 1;
};

/** 打一场雷劫。rng ∈ [0,1)；同输入同 rng 序列 ⇒ 同结果；不修改入参。 */
export function resolveTribulation(prep: TribulationPrep, rng: () => number): TribulationResult {
  const bad = validateTribulationPrep(prep);
  if (bad) throw new Error(bad);
  let hp = prep.hp, talismansUsed = 0, hardBolts = 0;
  const pills = [...prep.pills].sort((a, b) => TRIBULATION.pills[b]! - TRIBULATION.pills[a]!), pillsUsed: string[] = [];
  const lastWave = TRIBULATION.waves.length - 1;
  const globalMul = (prep.treasure ? 1 - TRIBULATION.treasureCut : 1) * (prep.array ? 1 - TRIBULATION.arrayCut : 1);
  /* 避雷符用在最重的几道（后波优先）：预先确定哪几道有符 */
  const talismanFrom = TRIBULATION_BOLTS - Math.min(prep.talismans, TRIBULATION_BOLTS);
  for (let i = 0; i < TRIBULATION_BOLTS; i++) {
    const wave = waveOfBolt(i);
    const jitter = 1 + (rng() * 2 - 1) * TRIBULATION.variance;
    const guard = wave === lastWave ? 1 - TRIBULATION.guardianCut[prep.guardian] : 1;
    const charmed = i >= talismanFrom;
    const dmg = boltBaseDamage(i) * jitter * globalMul * guard * (charmed ? 1 - TRIBULATION.talismanCut : 1);
    /* 这一道会要命就先服一枚（每两道之间最多一枚，保守判断：预期伤害 ≥ 当前气血） */
    if (pills.length > 0 && hp <= dmg * 1.05 && hp < prep.hpMax) {
      const pill = pills.shift()!;
      hp = Math.min(prep.hpMax, hp + prep.hpMax * TRIBULATION.pills[pill]!);
      pillsUsed.push(pill);
    }
    hp -= dmg;
    if (charmed) talismansUsed++;
    if (hp <= 0) return { success: false, boltsSurvived: i, hpLeft: 0, pillsUsed, talismansUsed, hardBolts };
    if (!charmed) hardBolts++;
  }
  return { success: true, boltsSurvived: TRIBULATION_BOLTS, hpLeft: Math.round(hp), pillsUsed, talismansUsed, hardBolts };
}

/** 失败结算（设计稿 §2.2）：气血 1、虚弱、修为扣三成、丹药消耗、主材保留一半。纯计算，调用方负责落库。 */
export interface TribulationFailure {
  hp: number; weakDays: number; cultivation: number; pillConsumed: boolean; materialsKept: { itemId: string; quantity: number }[];
}
export function tribulationFailureOf(cultivation: number): TribulationFailure {
  if (!Number.isInteger(cultivation) || cultivation < 0) throw new Error('invalid_cultivation');
  const f = CH3_GOLDEN.failure;
  return {
    hp: f.hpLeft, weakDays: CH3_GOLDEN.weak.days,
    cultivation: cultivation - Math.floor(cultivation * f.cultLossRate),
    pillConsumed: f.pillConsumed,
    materialsKept: CH3_GOLDEN.breakthrough.materials
      .map(m => ({ itemId: m.itemId, quantity: Math.floor(m.quantity * f.materialKeepRate) }))
      .filter(m => m.quantity > 0)
  };
}
