/** Explicit accompany capabilities. Adding a scenario changes this table, not rules. */
export interface CompanionRecipe {
  id: string;
  version: string;
  sourceNpcId: string;
  recipientNpcId: string;
  destinationId: string;
  sourceAliases: readonly string[];
  recipientAliases: readonly string[];
  destinationAliases: readonly string[];
  dailyLimit: number;
  expiresTicks: number;
  /** Relation weight when the pledge is honoured. Absent = 'minor' (episodic memory only, relation axes untouched). */
  weight?: 'minor' | 'major';
}
export const COMPANION_RECIPES: readonly CompanionRecipe[] = [{
  id: 'zhou_wang', version: '1', sourceNpcId: 'zhoudatyan',
  recipientNpcId: 'wangzhanggui', destinationId: 'jiushi',
  sourceAliases: ['周大眼'], recipientAliases: ['王掌柜'], destinationAliases: ['悦来酒肆', '酒肆'],
  dailyLimit: 2, expiresTicks: 24,
}];
export const COMPANION_OFFER_TTL_MS = 300_000;
