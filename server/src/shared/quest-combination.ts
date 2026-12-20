/** AIQ-01: internal content contract. A candidate is never an accepted task. */
/*
 * ★ **C2-52c（AnSen 2026-10-08 开工）**：`field_hunt` = 野外除害 —— 照 `field_inquiry` 的样子
 * 多加一族：objective 是 `defeat`（**不 incidentBound**），完成判定按「**本人击杀该种怪**」
 * （`quest-judges.killEnemyKey`，批内 `beastKey`，客户端伪造不了），不走世界事件那条。
 * 目标只取**野外怪**（`SIDEQUEST_ENEMY_KEYS`）；秘境守关 / 压封印是非致死战斗，不产击杀事实。
 */
export type QuestFamily = 'sect_daily' | 'npc_commission' | 'field_inquiry' | 'field_hunt' | 'item_delivery' | 'item_fetch' | 'escort_meet';
export type QuestCombinationCode = 'INVALID_RECIPE' | 'DUPLICATE_RECIPE' | 'UNSUPPORTED_CAPABILITY' |
  'INVALID_BINDING' | 'INELIGIBLE' | 'WRONG_SECT' | 'QUOTA_EXCEEDED' | 'TASK_ACTIVE' |
  'INVALID_CONTEXT' | 'UNKNOWN_CANDIDATE' | 'STALE_CONTEXT' | 'INVALID_TEXT';
export type QuestResult<T> = { ok: true; value: T } | { ok: false; code: QuestCombinationCode };
export interface QuestRecipeV1 {
  schemaVersion: 1;
  recipeId: string;
  revision: number;
  family: QuestFamily;
  capabilityId: string;
  bindingProfileId: string;
  eligibilityPolicyId: string;
  stepPoolId: string;
  compositionPolicyId: string;
  rewardPolicyId: string;
  quotaPolicyId: string;
  expiryPolicyId: string;
  fallbackTextPoolId: string;
}
export interface BoundCandidateV1 {
  candidateId: string;
  recipeId: string;
  revision: number;
  family: QuestFamily;
  scope: { playerId: string; sectId?: string };
  binding: { issuerId: string; targetIds: string[]; locationIds: string[] };
  stepPlanId: string;
  protectedFacts: string[];
  rewardQuoteId: string;
  expiresAt: number;
  snapshotRef: string;
}
export interface AIQuestSelectionV1 {
  schemaVersion: 1;
  candidateId: string;
  title: string;
  premise: string;
  stepTexts: string[];
}
export interface QuestInstanceRefV1 {
  instanceId: string;
  recipeId: string;
  revision: number;
  family: QuestFamily;
  sectId?: string;
}
/** Plans reference existing server actions, not scripts supplied by content or AI. */
export interface SectDailyPlanV1 {
  dailyKey: 'garden' | 'mine' | 'forge' | 'garden_forge';
  steps: Array<{ kind: 'sect_work'; locationId: string; ordinal: number }>;
  submit: { kind: 'sect_task'; issuerId: string; locationId: string };
}
/** AIQ-05: server-built task projection; the client renders it and never computes progress or rewards. */
export interface QuestTaskViewV1 {
  instance: QuestInstanceRefV1;
  title: string;
  premise: string;
  steps: Array<{ text: string; state: 'done' | 'current' | 'todo' }>;
  progress: { done: number; total: number };
  /** Why the current step cannot be done right now (empty when it can). */
  blocked?: string;
}
export interface RecipeDiagnostic {
  index: number;
  recipeId?: string;
  code: QuestCombinationCode;
}
