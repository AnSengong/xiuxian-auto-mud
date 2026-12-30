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
