import type { Player } from './types.ts';
import { martialFleeRateOf } from './chapter1.ts';
import { FLEE_SUCCESS_RATE } from './combat.ts';
import { foundationOf, FOUNDATION_CAPS } from './data/foundation.ts';
import { learnedArtBenefits } from './data/gongfa.ts';

/** Keep the mortal branch and its engine default exactly as before. */
export function foundationFleeRateOf(p: Player): number | undefined {
  const martial = martialFleeRateOf(p), bonus = foundationOf(p).flee + learnedArtBenefits(p).flee;
  return bonus > 0 ? Math.min(FOUNDATION_CAPS.flee, (martial ?? FLEE_SUCCESS_RATE) + bonus) : martial;
}
