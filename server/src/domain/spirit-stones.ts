/** Pure arithmetic and display only. No IO, persistence, inventory mutation or eligibility grants. */
import { SPIRIT_STONES, STONE_EXCHANGE_FEE_PERCENT } from './data/spirit-stones.ts';
import type { SpiritStoneGrade, StoneExchangeFeeMode } from './data/spirit-stones.ts';

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
export function isSpiritStoneGrade(raw: unknown): raw is SpiritStoneGrade {
  return typeof raw === 'string' && Object.hasOwn(SPIRIT_STONES, raw);
}
export function isStoneCount(raw: unknown): raw is number {
  return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0;
}
/** Invalid denomination is absent, never silently changed into a valid payment currency. */
export function stoneLabel(grade: unknown = 'low'): string | null {
  return isSpiritStoneGrade(grade) ? SPIRIT_STONES[grade].name : null;
}
export function canSpendStoneInChapter2(grade: unknown): boolean {
  return isSpiritStoneGrade(grade) && SPIRIT_STONES[grade].spendableInChapter2;
}
export function stoneValueInLow(grade: unknown, count: unknown): number | null {
  if (!isSpiritStoneGrade(grade) || !isStoneCount(count)) return null;
  const value = BigInt(count) * BigInt(SPIRIT_STONES[grade].valueLow);
  return value <= MAX_SAFE ? Number(value) : null;
}
function isFeeMode(raw: unknown): raw is StoneExchangeFeeMode {
  return raw === 'standard' || raw === 'waived';
}
/** Caller selects the fee mode from server rules, after checking the actual exchange provider. */
export function stoneExchangeFeeInLow(valueLow: unknown, mode: unknown = 'standard'): number | null {
  if (!isStoneCount(valueLow) || !isFeeMode(mode)) return null;
  if (mode === 'waived') return 0;
  return Number((BigInt(valueLow) * BigInt(STONE_EXCHANGE_FEE_PERCENT) + 99n) / 100n);
}

export interface StoneConversionQuote {
  from: SpiritStoneGrade;
  to: SpiritStoneGrade;
  inputCount: number;
  outputCount: number;
  grossValueLow: number;
  feeLow: number;
  feeMode: StoneExchangeFeeMode;
}
export type StoneQuoteResult = { ok: true; quote: StoneConversionQuote } |
  { ok: false; reason: 'invalid_grade' | 'same_grade' | 'invalid_amount' | 'invalid_fee_mode' | 'overflow' | 'not_whole_stones' };

/**
 * Mathematical quote for whole stones; no automatic change and no deduction.
 * Fee is reported separately in lower-grade units. The future Action must validate its payer,
 * denomination and eligibility (including chapter-two's restriction on spending high-grade stones).
 * A waived quote alone never proves familiarity, daily allowance or the ten-mid-grade limit.
 */
export function quoteStoneConversion(from: unknown, to: unknown, inputCount: unknown,
  mode: unknown = 'standard'): StoneQuoteResult {
  if (!isSpiritStoneGrade(from) || !isSpiritStoneGrade(to)) return { ok: false, reason: 'invalid_grade' };
  if (from === to) return { ok: false, reason: 'same_grade' };
  if (!isStoneCount(inputCount) || inputCount === 0) return { ok: false, reason: 'invalid_amount' };
  if (!isFeeMode(mode)) return { ok: false, reason: 'invalid_fee_mode' };
  const value = stoneValueInLow(from, inputCount);
  if (value === null) return { ok: false, reason: 'overflow' };
  const outputUnit = SPIRIT_STONES[to].valueLow;
  if (value % outputUnit !== 0) return { ok: false, reason: 'not_whole_stones' };
  const feeLow = stoneExchangeFeeInLow(value, mode)!;
  if (BigInt(value) + BigInt(feeLow) > MAX_SAFE) return { ok: false, reason: 'overflow' };
  return { ok: true, quote: { from, to, inputCount, outputCount: value / outputUnit,
    grossValueLow: value, feeLow, feeMode: mode } };
}
