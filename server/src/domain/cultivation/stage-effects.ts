/** S1 effects are configured once; unknown structured stages must never inherit S1 numbers. */
import { CH3_FOUNDATION, foundationMagicBaseOf } from '../data/ch3-foundation.ts';
import { hasAdvancedStage, playerStage, type PlayerStageInput } from './player-stage.ts';
import { CH3_GOLDEN, goldenBaseline } from '../data/ch3-golden.ts';
import { parseGoldenRecord } from './golden-record.ts';
import { isExpandedRealm } from '../data/realm-expansion.ts';
import { expandedGrowthOf, expandedMagicBaseOf } from '../data/expanded-growth.ts';
import type { Player } from '../types.ts';

interface AdvancedEffects { magicBase: number; cultivationFactor: number; staminaBonus: number; abilityId: string }
const FOUNDATION_EFFECTS: Readonly<AdvancedEffects> = Object.freeze({
  magicBase: CH3_FOUNDATION.magicBase,
  cultivationFactor: CH3_FOUNDATION.cultivationFactor,
  staminaBonus: CH3_FOUNDATION.staminaBonus,
  abilityId: CH3_FOUNDATION.abilityId
});
export function advancedEffectsOf(p: PlayerStageInput & { flags?: Player['flags'] }): Readonly<AdvancedEffects> | undefined {
  // playerStage admits foundation 1..9; layers share one effect table except the magic base, which follows the mana growth.
  if (!hasAdvancedStage(p)) return undefined;
  const stage = playerStage(p);
  if (stage.realmId === 'foundation') return { ...FOUNDATION_EFFECTS, magicBase: foundationMagicBaseOf(stage.layer) };
  if (stage.realmId === 'golden') {
    /* 品质读 flags.goldenCore；调用方只给境界（如精力上限）时品质无关紧要，取最保守的下品；给了 flags 却缺记录 ⇒ 拒绝，不猜 */
    let grade: 'low' | 'mid' | 'high' = 'low';
    if (p.flags) {
      const rec = parseGoldenRecord(p.flags.goldenCore);
      if (!rec?.grade) throw new Error('invalid_player_cultivation');
      grade = rec.grade;
    }
    const e = CH3_GOLDEN.effects;
    return { magicBase: goldenBaseline(stage.layer, grade).mp, cultivationFactor: e.cultivationFactor * CH3_GOLDEN.grades[grade].breath,
      staminaBonus: e.staminaBonus, abilityId: e.abilityId };
  }
  if (isExpandedRealm(stage.realmId)) {
    let grade: 'low' | 'mid' | 'high' = 'low';
    if (p.flags) {
      const rec = parseGoldenRecord(p.flags.goldenCore);
      if (!rec?.grade) throw new Error('invalid_player_cultivation');
      grade = rec.grade;
    }
    const e = expandedGrowthOf(stage.realmId);
    return { magicBase: expandedMagicBaseOf(stage.realmId, stage.layer, grade),
      cultivationFactor: e.cultivationFactor * CH3_GOLDEN.grades[grade].breath,
      staminaBonus: e.staminaBonus, abilityId: e.abilityId };
  }
  return undefined;
}
/** Old Qi support remains a historical record after Foundation, with no cross-stage numerical effect. */
export function qiCultivationSupportOf(p: Player): { name: string; remaining: number } | undefined {
  return advancedEffectsOf(p) ? undefined : p.flags.chapter2?.breakthrough?.cultivation;
}
