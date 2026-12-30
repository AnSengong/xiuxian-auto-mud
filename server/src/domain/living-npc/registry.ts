/**
 * 活世界 NPC 纯域插件注册与调度总线。
 *
 * 规则：
 * 1. 插件按 `order` 升序、同 order 按 `id` 升序确定性执行，绝不依赖导入顺序或遍历顺序；
 * 2. 任一插件未开启时零开销跳过；
 * 3. 后期新增任何 NPC 纯规则生态特性，只需注册新插件，不改主循环。
 */
import type { GameEvent, Player, TickState, WorldState } from '../types.ts';
import type { ResolvedNpc } from '../npc-registry.ts';
import { evolutionSeqOf } from '../lod.ts';
import {
  isLivingNpcPluginEnabled,
  type LivingNpcDayContext,
  type LivingNpcDescribeContext,
  type LivingNpcMoveContext,
  type LivingNpcPlugin,
  type LivingNpcPluginId,
  type LivingNpcTickContext,
  type NpcLivingStateSummary
} from './contracts.ts';

const PLUGINS = new Map<LivingNpcPluginId, LivingNpcPlugin>();
let cachedOrder: LivingNpcPlugin[] | null = null;

function orderedPlugins(): readonly LivingNpcPlugin[] {
  if (!cachedOrder) {
    cachedOrder = Array.from(PLUGINS.values()).sort(
      (a, b) => (a.order - b.order) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    );
  }
  return cachedOrder;
}

function activeFor(plugin: LivingNpcPlugin, world: WorldState): boolean {
  if (!isLivingNpcPluginEnabled(world, plugin.id)) return false;
  return plugin.isEnabled ? plugin.isEnabled(world) : true;
}

/** 注册或覆盖一个纯域活世界 NPC 插件（幂等）。 */
export function registerLivingNpcPlugin(plugin: LivingNpcPlugin): void {
  PLUGINS.set(plugin.id, plugin);
  cachedOrder = null;
}

/** 取消注册（仅供测试隔离使用）。 */
export function unregisterLivingNpcPlugin(id: LivingNpcPluginId): boolean {
  const ok = PLUGINS.delete(id);
  if (ok) cachedOrder = null;
  return ok;
}

/** 只读列出已注册插件元信息。 */
export function listLivingNpcPlugins(): readonly Pick<LivingNpcPlugin, 'id' | 'label' | 'order' | 'description'>[] {
  return orderedPlugins().map(({ id, label, order, description }) => ({ id, label, order, description }));
}

/** 移动目标提案：按优先级返回第一个非空合法目的地。 */
export function resolveLivingNpcDestination(
  world: WorldState,
  npcId: string,
  def: ResolvedNpc,
  loc: string,
  owners: ReadonlySet<string>
): string | undefined {
  if (world.livingNpcEcosystem !== true) return undefined;
  const ctx: LivingNpcMoveContext = {
    world,
    npcId,
    def,
    loc,
    evolutionSeq: evolutionSeqOf(world),
    owners
  };
  for (const plugin of orderedPlugins()) {
    if (!plugin.proposeDestination || !activeFor(plugin, world)) continue;
    const dest = plugin.proposeDestination(ctx);
    if (dest) return dest;
  }
  return undefined;
}

/** 每次世界演化（worldTick 末尾）统一调度所有已启用插件的 tick 钩子与子时日级钩子。 */
export function runLivingNpcWorldHooks(
  state: TickState,
  events: GameEvent[],
  movedThisTick: ReadonlySet<string>
): void {
  const world = state.world;
  if (world.livingNpcEcosystem !== true) return;
  const plugins = orderedPlugins();
  const tickCtx: LivingNpcTickContext = {
    state,
    world,
    events,
    movedThisTick,
    evolutionSeq: evolutionSeqOf(world)
  };
  for (const plugin of plugins) {
    if (!plugin.onWorldTick || !activeFor(plugin, world)) continue;
    plugin.onWorldTick(tickCtx);
  }
  if (world.hour === 0 && world.tick > 0) {
    const dayCtx: LivingNpcDayContext = {
      state,
      world,
      events,
      day: world.day,
      tick: world.tick
    };
    for (const plugin of plugins) {
      if (!plugin.onWorldDay || !activeFor(plugin, world)) continue;
      plugin.onWorldDay(dayCtx);
    }
  }
}

/** 聚合所有插件对某名 NPC 的只读活世界状态摘要（用于场景卡 / 羁绊 / 对话上下文）。 */
export function describeLivingNpc(
  world: WorldState,
  npcId: string,
  def: ResolvedNpc,
  player?: Player
): NpcLivingStateSummary | null {
  if (world.livingNpcEcosystem !== true) return null;
  const st = world.npc[npcId];
  if (!st) return null;
  const summary: NpcLivingStateSummary = {
    moodScore: typeof st.mood === 'number' && Number.isFinite(st.mood) ? Math.round(st.mood) : 0,
    moodLabel: '心境平和',
    injury: 0,
    notableItems: [],
    cues: []
  };
  const ctx: LivingNpcDescribeContext = { world, npcId, def, player };
  for (const plugin of orderedPlugins()) {
    if (!plugin.onDescribeNpc || !activeFor(plugin, world)) continue;
    const frag = plugin.onDescribeNpc(ctx);
    if (!frag) continue;
    if (frag.moodScore !== undefined) summary.moodScore = frag.moodScore;
    if (frag.moodLabel !== undefined) summary.moodLabel = frag.moodLabel;
    if (frag.activeGoal !== undefined) summary.activeGoal = frag.activeGoal;
    if (frag.activeGoalLabel !== undefined) summary.activeGoalLabel = frag.activeGoalLabel;
    if (frag.injury !== undefined) summary.injury = frag.injury;
    if (frag.injuryLabel !== undefined) summary.injuryLabel = frag.injuryLabel;
    if (frag.stonesTierLabel !== undefined) summary.stonesTierLabel = frag.stonesTierLabel;
    if (frag.shopStockLabel !== undefined) summary.shopStockLabel = frag.shopStockLabel;
    if (frag.notableItems?.length) {
      for (const it of frag.notableItems) {
        if (it && !summary.notableItems.includes(it)) summary.notableItems.push(it);
      }
    }
    if (frag.cues?.length) {
      for (const cue of frag.cues) {
        if (cue && !summary.cues.includes(cue)) summary.cues.push(cue);
      }
    }
  }
  return summary;
}
