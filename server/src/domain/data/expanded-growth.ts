/** REALM-04 candidate growth. No item registration, action, storage or switch mutation. */
import { CH3_GOLDEN, goldenBaseline, isGoldenGrade, type GoldenGrade } from './ch3-golden.ts';
import { nascentCultNeedOf, SPIRIT } from './deity.ts';
import { isExpandedRealm, type ExpandedRealm } from './realm-expansion.ts';

export interface ExpandedGrowth {
  readonly entryMul: number;
  readonly entryAtk: number;
  readonly layerMul: number;
  readonly layerAtk: number;
  readonly cultivationFactor: number;
  readonly staminaBonus: number;
  readonly abilityId: string;
}
const GROWTH: Readonly<Record<ExpandedRealm, Readonly<ExpandedGrowth>>> = Object.freeze({
  nascent: Object.freeze({ entryMul: 1.2, entryAtk: 12, layerMul: 1.08, layerAtk: 4,
    cultivationFactor: 3, staminaBonus: 15, abilityId: CH3_GOLDEN.effects.abilityId }),
  spirit: Object.freeze({ entryMul: 1.2, entryAtk: 18, layerMul: 1.08, layerAtk: 5,
    cultivationFactor: 4, staminaBonus: 20, abilityId: CH3_GOLDEN.effects.abilityId })
});

export function expandedGrowthOf(realmId: ExpandedRealm): Readonly<ExpandedGrowth> {
  if (!isExpandedRealm(realmId)) throw new Error('invalid_expanded_realm');
  return GROWTH[realmId];
}
export function expandedCultNeedOf(realmId: ExpandedRealm, layer: number): number {
  expandedGrowthOf(realmId);
  if (!Number.isInteger(layer) || layer < 1 || layer > 9) throw new Error('invalid_expanded_layer');
  return realmId === 'nascent' ? nascentCultNeedOf(layer) : SPIRIT.cultNeedAfter + 2000 * (layer - 1);
}
/** Round at every committed entry/layer, matching the player stat growth path. */
export function expandedMagicBaseOf(realmId: ExpandedRealm, layer: number, grade: GoldenGrade): number {
  expandedCultNeedOf(realmId, layer);
  if (!isGoldenGrade(grade)) throw new Error('invalid_golden_grade');
  let mp = goldenBaseline(9, grade).mp;
  for (const realm of ['nascent', 'spirit'] as const) {
    const growth = expandedGrowthOf(realm);
    mp = Math.round(mp * growth.entryMul);
    const target = realm === realmId ? layer : 9;
    for (let current = 1; current < target; current++) mp = Math.round(mp * growth.layerMul);
    if (realm === realmId) return mp;
  }
  throw new Error('invalid_expanded_realm');
}
