/**
 * 活世界 NPC 业务层插件生态统一入口。
 *
 * 后期新增任何业务层主动因果插件：
 * 1. 在 `plugins/` 下实现 `LivingNpcPlayerPlugin`；
 * 2. 在 `ensureBuiltinLivingNpcPlayerPlugins()` 注册一行即可自动生效。
 */
import { registerLivingNpcPlayerPlugin } from './plugin-host.ts';
import { entitySyncPlugin } from './plugins/entity-sync.ts';
import { bondProactivePlugin } from './plugins/bond-proactive.ts';
import { dynamicLettersPlugin } from './plugins/dynamic-letters.ts';

let installed = false;

export function ensureBuiltinLivingNpcPlayerPlugins(): void {
  if (installed) return;
  installed = true;
  registerLivingNpcPlayerPlugin(entitySyncPlugin);
  registerLivingNpcPlayerPlugin(bondProactivePlugin);
  registerLivingNpcPlayerPlugin(dynamicLettersPlugin);
}

ensureBuiltinLivingNpcPlayerPlugins();

export * from './plugin-host.ts';
export { deliverDynamicFollowupLetter, DYNAMIC_LETTER_COOLDOWN_DAYS } from './plugins/dynamic-letters.ts';
