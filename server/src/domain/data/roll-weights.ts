/**
 * ★ ROLL-EXPANSION-01：掷命时灵根 / 体质 / 出身的出现权重（AnSen 2026-10-18 定）。
 *
 * 只影响**新掷命**：已建角色的灵根、体质、出身存在存档里，不变。
 * 权重按整数写，合计不必是 100（按比例抽）；灵根、体质凑成 100 便于直接读成百分比。
 * 原则：弱灵根少一些、单灵根与变异稀有一些，但加权后的平均修炼速度与旧的均匀抽法相同（×0.97）。
 * 没登记的键权重为 0（不会被抽到）；登记了但不在 ROOTS / BODIES / ORIGINS 里的键由测试拦下。
 */
export const ROOT_WEIGHTS: Readonly<Record<string, number>> = {
  fire: 5, wood: 5, metal: 5, water: 5, earth: 5,     /* 单灵根 25% */
  ice: 4,                                             /* 变异 4% */
  water_metal: 9, wood_fire: 8, earth_metal: 8, water_wood: 8, /* 双灵根 33% */
  trio_mwe: 7, trio_wfe: 7,                           /* 三灵根 14% */
  mixed: 15, crippled: 9                              /* 杂 / 伪 24%（旧均匀抽法是 40%） */
};

export const BODY_WEIGHTS: Readonly<Record<string, number>> = {
  mortal_bone: 28, heavy_marrow: 12, sword_bone: 10, jade_marrow: 8,
  stone_skin: 10, light_bone: 10, spirit_eye: 8, calm_vein: 8, pill_body: 6
};

/** 出身不分稀有度：八种等概率 */
export const ORIGIN_WEIGHTS: Readonly<Record<string, number>> = {
  orphan: 1, apprentice: 1, escort: 1, castout: 1, hunter: 1, scholar: 1, fisher: 1, peddler: 1
};

/** 按权重取一个；`r ∈ [0,1)` 由调用方给（只用这一个随机数，不额外消费） */
export function pickWeightedAt<T extends { key: string }>(list: readonly T[], weights: Readonly<Record<string, number>>, r: number): T {
  const w = list.map((x) => Math.max(0, weights[x.key] ?? 0));
  const total = w.reduce((a, b) => a + b, 0);
  if (total <= 0) return list[0]!;
  let t = r * total;
  for (let i = 0; i < list.length; i++) { t -= w[i]!; if (t < 0) return list[i]!; }
  return list[list.length - 1]!;
}
