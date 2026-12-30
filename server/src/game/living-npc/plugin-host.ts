/**
 * 活世界 NPC 业务层主动因果插件总线（server/src/game/living-npc/）。
 *
 * 与 `domain/living-npc` 纯规则插件对称：
 * - 业务层插件可安全访问 SQLite 事务、`world_events`、`player_chronicle`、`npc_bond_ledger` 与 `reward-service`；
 * - 统一受 `world.livingNpcEcosystem` 与 `isLivingNpcPluginFlagEnabled(id)` 门控；
 * - 后期扩展新主动因果（师徒传艺、宗门拉拢、债主追债、侠客结伴），只需新增插件并注册一行。
 */
import type { Action, GameEvent, Player, WorldState } from '../../domain/types.ts';
import { isLivingNpcPluginFlagEnabled } from '../../shared/world-modules.ts';

export type LivingNpcPlayerPluginId =
  | 'bond_proactive'
  | 'dynamic_letters'
  | 'entity_sync'
  | (string & {});

export interface PlayerActionAfterContext {
  readonly world: WorldState;
  readonly player: Player;
  readonly action: Action;
  /** 本次动作产出的事件列表（插件可安全追加提示事件供调用方透出）。 */
  readonly events: GameEvent[];
}

export interface NpcGiftAfterContext {
  readonly world: WorldState;
  readonly player: Player;
  readonly npcId: string;
  readonly itemName: string;
  readonly liked: boolean;
  readonly factEventId: number;
}

export interface NpcAuctionWinContext {
  readonly world: WorldState;
  readonly npcId: string;
  readonly itemName: string;
  readonly price: number;
}

export interface LivingNpcPlayerPlugin {
  readonly id: LivingNpcPlayerPluginId;
  readonly label: string;
  readonly order: number;
  readonly description: string;
  onPlayerActionAfter?: (ctx: PlayerActionAfterContext) => void;
  onNpcGiftAfter?: (ctx: NpcGiftAfterContext) => { extraMessage?: string } | void;
  onNpcAuctionWin?: (ctx: NpcAuctionWinContext) => void;
}

const PLAYER_PLUGINS = new Map<LivingNpcPlayerPluginId, LivingNpcPlayerPlugin>();
let cachedPlayerOrder: LivingNpcPlayerPlugin[] | null = null;

function orderedPlayerPlugins(): readonly LivingNpcPlayerPlugin[] {
  if (!cachedPlayerOrder) {
    cachedPlayerOrder = Array.from(PLAYER_PLUGINS.values()).sort(
      (a, b) => (a.order - b.order) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    );
  }
  return cachedPlayerOrder;
}

function isPlayerPluginActive(world: WorldState, id: LivingNpcPlayerPluginId): boolean {
  if (world.livingNpcEcosystem !== true) return false;
  if (world.livingNpcDisabledPlugins?.includes(id)) return false;
  return isLivingNpcPluginFlagEnabled(id);
}

/** 注册或覆盖一个业务层活世界 NPC 插件（幂等）。 */
export function registerLivingNpcPlayerPlugin(plugin: LivingNpcPlayerPlugin): void {
  PLAYER_PLUGINS.set(plugin.id, plugin);
  cachedPlayerOrder = null;
}

/** 取消注册（供测试隔离使用）。 */
export function unregisterLivingNpcPlayerPlugin(id: LivingNpcPlayerPluginId): boolean {
  const ok = PLAYER_PLUGINS.delete(id);
  if (ok) cachedPlayerOrder = null;
  return ok;
}

export function listLivingNpcPlayerPlugins(): readonly Pick<LivingNpcPlayerPlugin, 'id' | 'label' | 'order' | 'description'>[] {
  return orderedPlayerPlugins().map(({ id, label, order, description }) => ({ id, label, order, description }));
}

/** 在有效玩家动作之后统一调度所有业务层主动因果插件（容错隔离：单插件异常绝不破坏主动作）。 */
export function runLivingNpcPlayerActionHooks(ctx: PlayerActionAfterContext): void {
  if (ctx.world.livingNpcEcosystem !== true) return;
  for (const plugin of orderedPlayerPlugins()) {
    if (!plugin.onPlayerActionAfter || !isPlayerPluginActive(ctx.world, plugin.id)) continue;
    try {
      plugin.onPlayerActionAfter(ctx);
    } catch {
      /* 单插件隔离：不阻塞玩家主动作 */
    }
  }
}

/** 在玩家赠礼后统一调度实体账本与情绪联动插件，返回可拼入反馈的额外提示句。 */
export function runLivingNpcGiftHooks(ctx: NpcGiftAfterContext): string[] {
  if (ctx.world.livingNpcEcosystem !== true) return [];
  const notes: string[] = [];
  for (const plugin of orderedPlayerPlugins()) {
    if (!plugin.onNpcGiftAfter || !isPlayerPluginActive(ctx.world, plugin.id)) continue;
    try {
      const res = plugin.onNpcGiftAfter(ctx);
      if (res?.extraMessage) notes.push(res.extraMessage);
    } catch {
      /* 单插件隔离 */
    }
  }
  return notes;
}

/** 在 NPC 拍下坊市拍品后统一同步至实体账本。 */
export function runLivingNpcAuctionWinHooks(ctx: NpcAuctionWinContext): void {
  if (ctx.world.livingNpcEcosystem !== true) return;
  for (const plugin of orderedPlayerPlugins()) {
    if (!plugin.onNpcAuctionWin || !isPlayerPluginActive(ctx.world, plugin.id)) continue;
    try {
      plugin.onNpcAuctionWin(ctx);
    } catch {
      /* 单插件隔离 */
    }
  }
}
