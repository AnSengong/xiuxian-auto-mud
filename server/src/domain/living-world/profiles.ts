/** Reviewed LW-1 manifest. This grants no world write or existing chat capability. */
import { LW_PROFILE_VERSION } from './contracts.ts';
import type { ReviewedProfile } from './contracts.ts';

function profile(
  npcId: string, autonomyCapability: ReviewedProfile['autonomyCapability'],
  allowedLocationIds: readonly string[], watchedNpcIds: readonly string[] = [npcId]
): ReviewedProfile {
  return Object.freeze({
    npcId, profileVersion: LW_PROFILE_VERSION, enabled: false,
    plannerProfileId: `lw_${npcId}_v1`,
    allowedTriggerKinds: Object.freeze(['world_daily_fact'] as const),
    watchedNpcIds: Object.freeze([...watchedNpcIds]),
    allowedActionIds: Object.freeze(['move_to'] as const),
    allowedLocationIds: Object.freeze([...allowedLocationIds]),
    dailyPlanningLimit: 4 as const, autonomyCapability
  });
}

/** Enabling requires an explicitly reviewed replacement manifest and global switch. */
export const LW_PROFILES: readonly ReviewedProfile[] = Object.freeze([
  profile('zhoudatyan', 'tier2_existing', ['shanlin', 'guandao']),
  profile('xuanqingzi', 'tier2_existing', ['jiushi', 'zhenzhong']),
  profile('shenbo', 'tier1_reviewed', ['qinghedu', 'hewan']),
  profile('luchi', 'tier1_reviewed', ['guandao', 'dongyi'], ['wangzhanggui']),
  profile('zhaotieshan', 'tier1_reviewed', ['tiepu', 'jiushi'])
]);
