/**
 * 活世界 NPC 纯域插件生态统一入口。
 *
 * 后期新增任何纯规则 NPC 插件：
 * 1. 在 `plugins/` 下新建一个实现 `LivingNpcPlugin` 的文件；
 * 2. 在本文件 `ensureBuiltinLivingNpcPlugins()` 注册一行即可自动接入主循环与视图。
 */
import { registerLivingNpcPlugin } from './registry.ts';
import { intentExecutorsPlugin } from './plugins/intent-executors.ts';
import { dynamicParityPlugin } from './plugins/dynamic-parity.ts';
import { worldMigrationPlugin } from './plugins/world-migration.ts';
import { moodAndGoalsPlugin } from './plugins/mood-and-goals.ts';
import { entityLedgerPlugin } from './plugins/entity-ledger.ts';
import { lifecycleMetabolismPlugin } from './plugins/lifecycle-metabolism.ts';
import { npcRivalryPlugin } from './plugins/npc-rivalry.ts';
import { npcSuccessionPlugin } from './plugins/npc-succession.ts';
import { npcCraftServicePlugin } from './plugins/npc-craft-service.ts';
import { npcGatheringPlugin } from './plugins/npc-gathering.ts';
import { npcMentorshipPlugin } from './plugins/npc-mentorship.ts';
import { npcRumorNetworkPlugin } from './plugins/npc-rumor-network.ts';
import { npcCompanionTravelPlugin } from './plugins/npc-companion-travel.ts';
import { npcFactionDynamicsPlugin } from './plugins/npc-faction-dynamics.ts';

let installed = false;

/** 幂等安装全部内置纯域活世界 NPC 插件。 */
export function ensureBuiltinLivingNpcPlugins(): void {
  if (installed) return;
  installed = true;
  registerLivingNpcPlugin(intentExecutorsPlugin);
  registerLivingNpcPlugin(dynamicParityPlugin);
  registerLivingNpcPlugin(worldMigrationPlugin);
  registerLivingNpcPlugin(moodAndGoalsPlugin);
  registerLivingNpcPlugin(entityLedgerPlugin);
  registerLivingNpcPlugin(lifecycleMetabolismPlugin);
  registerLivingNpcPlugin(npcRivalryPlugin);
  registerLivingNpcPlugin(npcSuccessionPlugin);
  registerLivingNpcPlugin(npcCraftServicePlugin);
  registerLivingNpcPlugin(npcGatheringPlugin);
  registerLivingNpcPlugin(npcMentorshipPlugin);
  registerLivingNpcPlugin(npcRumorNetworkPlugin);
  registerLivingNpcPlugin(npcCompanionTravelPlugin);
  registerLivingNpcPlugin(npcFactionDynamicsPlugin);
}

// 模块加载时即自动注册内置插件（零副作用、零 IO、受 world.livingNpcEcosystem 门控）
ensureBuiltinLivingNpcPlugins();

export * from './contracts.ts';
export * from './registry.ts';
export {
  BUILTIN_LIVING_INTENT_EXECUTORS,
  execAvoid,
  execPersistGoal,
  MAX_NPC_GOALS
} from './plugins/intent-executors.ts';
export {
  goalLabelOf,
  inferGoalFromObsession,
  isDynamicPersistentNpc
} from './plugins/dynamic-parity.ts';
export {
  clampMood,
  moodLabelOf,
  moodPriceOffsetPercent,
  shiftNpcMood
} from './plugins/mood-and-goals.ts';
export {
  LIVING_NPC_ENTITIES_META_KEY,
  defaultEntityRecordFor,
  injuryLabelOf,
  mutateNpcEntity,
  npcEntityOf,
  parseLivingNpcEntities,
  recordNpcNotableItem,
  serializeLivingNpcEntities,
  shopStockLabelOf,
  stonesTierLabelOf
} from './plugins/entity-ledger.ts';
export {
  LIVING_NPC_STAGE2_META_KEY,
  MAX_STORED_BOUNTIES,
  MAX_STORED_CONFLICTS,
  MAX_STORED_SUCCESSIONS,
  ensureStage2State,
  parseLivingNpcStage2,
  serializeLivingNpcStage2,
  stage2StateOf,
  touchStage2State
} from './stage2-store.ts';
export {
  CONFLICT_DURATION_DAYS,
  MAX_OPEN_NPC_CONFLICTS,
  openConflictsOf,
  openNpcConflict
} from './plugins/npc-rivalry.ts';
export {
  settleNpcSuccession,
  successionsOf
} from './plugins/npc-succession.ts';
export {
  BOUNTY_DURATION_DAYS,
  CRAFT_RECIPES,
  MAX_OPEN_CRAFT_BOUNTIES,
  craftRecipesForNpc,
  craftSpecialtyOf,
  openBountiesOf,
  postCraftBountyForNpc,
  type CraftRecipeSpec
} from './plugins/npc-craft-service.ts';
export {
  LIVING_NPC_STAGE3_META_KEY,
  MAX_STORED_FACTION_OPS,
  MAX_STORED_GATHERINGS,
  MAX_STORED_LINEAGES,
  MAX_STORED_RUMORS,
  MAX_STORED_TROUPES,
  ensureStage3State,
  parseLivingNpcStage3,
  serializeLivingNpcStage3,
  stage3StateOf,
  touchStage3State
} from './stage3-store.ts';
export {
  GATHERING_CYCLE_DAYS,
  GATHERING_DURATION_DAYS,
  openGatheringsOf,
  startNpcGathering
} from './plugins/npc-gathering.ts';
export {
  DISCIPLINE_LABELS,
  MAX_ACTIVE_LINEAGES,
  activeLineagesOf,
  apprenticesOfMaster,
  establishNpcLineage,
  masterOfApprentice,
  mentorProfileFor,
  type MentorDiscipline,
  type MentorProfile
} from './plugins/npc-mentorship.ts';
export {
  MAX_ACTIVE_RUMORS,
  RUMOR_DURATION_DAYS,
  activeRumorsOf,
  harvestLivingRumors,
  propagateLivingRumors,
  recordLivingRumor,
  rumorsKnownByNpc
} from './plugins/npc-rumor-network.ts';
export {
  MAX_ACTIVE_TROUPES,
  TROUPE_DURATION_DAYS,
  activeTroupesOf,
  formNpcTroupe,
  troupeOfNpc
} from './plugins/npc-companion-travel.ts';
export {
  FACTION_OP_DURATION_DAYS,
  MAX_OPEN_FACTION_OPS,
  openFactionOpsOf,
  openNpcFactionOp
} from './plugins/npc-faction-dynamics.ts';
