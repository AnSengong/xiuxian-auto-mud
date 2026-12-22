/** D-270: closed denominations. Existing p.stones remains the lower-grade balance. */
export const SPIRIT_STONE_GRADES = ['low', 'mid', 'high'] as const;
export type SpiritStoneGrade = typeof SPIRIT_STONE_GRADES[number];

export const SPIRIT_STONES = Object.freeze({
  low: Object.freeze({ name: '下品灵石', valueLow: 1, spendableInChapter2: true }),
  mid: Object.freeze({ name: '中品灵石', valueLow: 100, spendableInChapter2: true }),
  high: Object.freeze({ name: '上品灵石', valueLow: 10_000, spendableInChapter2: false })
});

/** Standard exchange loss, measured in lower-grade stones and rounded upwards. */
export const STONE_EXCHANGE_FEE_PERCENT = 5;
export type StoneExchangeFeeMode = 'standard' | 'waived';
