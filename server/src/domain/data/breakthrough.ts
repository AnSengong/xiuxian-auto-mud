/** D-267 candidate balance; rule engine and simulations share this source. */
export const BREAKTHROUGH = Object.freeze({
  version: 'D-267-candidate-v1', cap: 9, hpGrowth: 12, mpGrowth: 6,
  baseMinor: { forced: .28, normal: .48, perfect: .65 },
  baseBottleneck: { forced: .20, normal: .28, perfect: .51 },
  progressBands: [[100, 1.25], [90, 1.1], [80, .95], [70, .8], [60, .6]] as const,
  roots: { fire: 1.10, wood: 1.05, water_metal: 1, mixed: .95, crippled: .90,
    /* ROLL-EXPANSION-01：新灵根；同一张表也是成丹品质的灵根系数 */
    metal: 1.05, water: 1.05, earth: 1.05, ice: 1.08, wood_fire: 1, earth_metal: 1, water_wood: 1, trio_mwe: .97, trio_wfe: .97 } as Readonly<Record<string, number>>,
  lossRates: { forced: .30, normal: .15, perfect: .10 },
  insightLoss: { forced: 10, normal: 5, perfect: 3 },
  cooldownSeconds: [30, 60] as const, forcedCooldownMul: 2, eventBonus: .05
});
export type BreakthroughMode = keyof typeof BREAKTHROUGH.baseMinor;
