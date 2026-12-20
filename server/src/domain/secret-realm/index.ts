/**
 * 秘境模块的对外出口（D-M3P-01）。各子模块各管一件事，可单独引用：
 *   generate / validate —— 简报 → 定义（离线工具、AI 写的简报也用这两个）
 *   instance / open / rng —— 纯函数：掷定一次进入、开放规则、确定性随机
 *   rules —— 唯一写入口；view / parse —— 快照与读档
 */
export * from './types.ts';
export { generateRealm, realmEnemyDefs, realmEnemyKey, applyGauntlet, REALM_DEFAULTS, REALM_GAUNTLET, REALM_ENEMY_DANGER } from './generate.ts';
export { validateRealmBrief, BRIEF_LIMITS, type BriefContext } from './validate.ts';
export { rollRun, layoutMiddle, fillText, SPRING_HEAL, NORMAL_DROP_CHANCE } from './instance.ts';
export { realmOpenState, registerRealmOpenHook } from './open.ts';
export { seededRand } from './rng.ts';
export { GENERIC_REALM_TEXT } from './text-library.ts';
export { realmDef, realmAtLoc, allRealms, realmEnemy } from './registry.ts';
export {
  REALM_BATTLE_KIND, activeRun, enterRefusal, enterRealm, leaveRealm, runsToday, secretRealmAllows, secretRealmBlockText, stepRealm
} from './rules.ts';
export { secretRealmViewOf, type SecretRealmView, type RealmEntranceView, type RealmRunView } from './view.ts';
export { parseSecretRealmFlags } from './parse.ts';
export { entryLocOf, realmAtPlayer } from './entry.ts';
export { sealPhaseFor, SEAL_RIFT_HOOK } from './seal-rift.ts';
export { orderFor, orderDone, orderRefusal, submitRealmOrder, realmOrderGroup } from './sect-order.ts';
export { pillRecipe, recipeRefusal, craftPill, pillRecipeGroup } from './pill-recipe.ts';
