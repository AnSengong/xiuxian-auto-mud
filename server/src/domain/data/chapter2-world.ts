/** C2-07：第二章日结算数据。封印内容留C2-62，初始dormant不虚构已平息。 */
export const CHAPTER2_VAR_KEYS = ['qingyun_spirit', 'market_material_price', 'sect_faction_balance'] as const;
export type Chapter2VarKey = (typeof CHAPTER2_VAR_KEYS)[number];
export const CHAPTER2_CLOCK_KEY = 'chapter2_clock';
export const SEAL_PHASES = ['dormant', 'loosening', 'worsening', 'critical', 'resolved'] as const;
export type SealPhase = (typeof SEAL_PHASES)[number];
export interface Chapter2Clock {
  throughDay: number;
  sealPhase: SealPhase;
  values: Record<Chapter2VarKey, number>;
}
export const CHAPTER2_DAILY = {
  neutral: 50, returnStep: 1, spiritRecovery: 1, marketBuying: 3,
  /** C2-04b / D-265：两派声势每 6 世界日（约 3 在线小时）才回归 1 点，免得玩家推动几小时就被抹平。 */
  factionReturnEveryDays: 6,
  /**
   * ★ C2-62 / D-C2-62-01（勘误 §86「封印各档损耗 1/2/4 在 C2-62 用推演定」）：损耗量仍是 1/2/4，
   * 但只在跨过 8 的整数倍世界日时扣一次（同声势回归的口径）。按日扣时 30 分钟一个世界日 ⇒ 松动档一个现实日扣 48 点；
   * 每 8 日一次 ⇒ 松动 6 / 加剧 12 / 危急 24 点每现实日（tools/seal-sim.mts：三人合力平息时灵气不见底）。
   */
  spiritLossEveryDays: 8,
  spiritLoss: { dormant: 0, loosening: 1, worsening: 2, critical: 4, resolved: 0 }
} as const;
export const CHAPTER2_THRESHOLDS: ReadonlyArray<{ key: Chapter2VarKey; at: number; side: 'below' | 'above'; scope: string; loc: string; kind: 'world_threshold' | 'faction_changed'; text: string }> = [
  { key: 'qingyun_spirit', at: 50, side: 'below', scope: 'qingyun', loc: 'qingyun_men', kind: 'world_threshold', text: '青云山的灵气渐薄，药园也显得乏力。' },
  { key: 'qingyun_spirit', at: 30, side: 'below', scope: 'qingyun', loc: 'qingyun_men', kind: 'world_threshold', text: '青云山的灵脉告急，山门里开始传出不安的话。' },
  { key: 'qingyun_spirit', at: 80, side: 'above', scope: 'qingyun', loc: 'qingyun_men', kind: 'world_threshold', text: '青云山的灵气重新充盈起来。' },
  { key: 'market_material_price', at: 65, side: 'above', scope: 'market', loc: 'jiushi', kind: 'world_threshold', text: '灵材收购的风声传来，坊市货价走高。' },
  { key: 'market_material_price', at: 45, side: 'below', scope: 'market', loc: 'jiushi', kind: 'world_threshold', text: '买家渐少，坊市的灵材开始贱卖。' },
  { key: 'sect_faction_balance', at: 70, side: 'above', scope: 'qingyun', loc: 'qingyun_men', kind: 'faction_changed', text: '青云宗求变一派的声势渐盛。' },
  { key: 'sect_faction_balance', at: 30, side: 'below', scope: 'qingyun', loc: 'qingyun_men', kind: 'faction_changed', text: '青云宗守成一派的声势渐盛。' }
];
