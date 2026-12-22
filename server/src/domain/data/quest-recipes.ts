import type { QuestRecipeV1 } from '../../shared/quest-combination.ts';
import type { SectDailyKey } from './sect-economy.ts';

/** Content-only registration. Values and quotas remain in the existing sect rules. */
export function sectDailyRecipe(recipeId: string, key: SectDailyKey, revision = 1): QuestRecipeV1 {
  return { schemaVersion: 1, recipeId, revision, family: 'sect_daily', capabilityId: key === 'garden_forge' ? 'sect_joint_work_v1' : 'sect_daily_v1',
    bindingProfileId: `sect_department:${key}`, eligibilityPolicyId: 'sect_daily_existing',
    stepPoolId: `sect_daily:${key}`, compositionPolicyId: key === 'garden_forge' ? 'sect_joint_sequential_v1' : 'sect_daily_sequential_v1',
    rewardPolicyId: `sect_daily:${key}`, quotaPolicyId: key === 'garden_forge' ? 'sect_joint_two_dailies_v1' : 'sect_daily_existing',
    expiryPolicyId: 'candidate_60s', fallbackTextPoolId: `sect_daily:${key}` };
}
/** AIQ-06: the registry is a configuration table (like SECTS); adding a same-kind recipe is one row here. Rows stay frozen. */
export const QUEST_RECIPES: QuestRecipeV1[] = [
  Object.freeze(sectDailyRecipe('sect_garden', 'garden')),
  Object.freeze(sectDailyRecipe('sect_mine', 'mine')),
  Object.freeze(sectDailyRecipe('sect_forge', 'forge')),
  Object.freeze(sectDailyRecipe('sect_garden_forge', 'garden_forge'))
];
