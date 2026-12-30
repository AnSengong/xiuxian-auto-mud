/**
 * 活世界 NPC 纯域插件总线契约（零 IO、零 env、零 Math.random）。
 *
 * 设计目的：
 * 1. 所有纯规则层 NPC 生态能力（动态活人平权、情绪波动、大势迁徙、生死新陈代谢、
 *    实体账本、以及后期任意新特性）均实现 `LivingNpcPlugin` 并向 `registry.ts` 注册；
 * 2. 核心主循环（`world-tick.ts` / `npc-move.ts`）只依赖总线单点入口，不感知具体插件数量；
 * 3. `newWorld()` 不预置 `livingNpcEcosystem`，纯领域 parity 路径保持零漂移。
 */
import type { GameEvent, Player, TickState, WorldState } from '../types.ts';
import type { ResolvedNpc } from '../npc-registry.ts';

export type LivingNpcPluginId =
  | 'dynamic_parity'
  | 'intent_executors'
  | 'mood_and_goals'
  | 'world_migration'
  | 'lifecycle_metabolism'
  | 'entity_ledger'
  | 'npc_rivalry'
  | 'npc_succession'
  | 'npc_craft_service'
  | 'npc_gathering'
  | 'npc_mentorship'
  | 'npc_rumor_network'
  | 'npc_companion_travel'
  | 'npc_faction_dynamics'
  | (string & {});

/** NPC 间恩怨/冲突记录（支持玩家介入调停或站队）。 */
export interface NpcConflictRecord {
  readonly id: string;
  readonly npcA: string;
  readonly npcB: string;
  readonly loc: string;
  readonly kind: 'feud' | 'price_clash' | 'turf_dispute';
  readonly summary: string;
  status: 'open' | 'mediated' | 'sided_a' | 'sided_b' | 'expired';
  readonly createdDay: number;
  readonly createdTick: number;
  readonly expiresDay: number;
  resolvedByPlayerId?: string;
  resolvedDay?: number;
}

/** 寿终或远游 NPC 的衣钵/旧物承接记录。 */
export interface NpcSuccessionRecord {
  readonly id: string;
  readonly fromNpcId: string;
  readonly fromNpcName: string;
  readonly cause: 'dead' | 'departed';
  readonly heirNpcId: string;
  readonly heirNpcName: string;
  readonly loc: string;
  readonly heirloomItems: string[];
  readonly legacyGoal: string;
  readonly day: number;
  readonly tick: number;
}

/** 基于 NPC 实体账本缺料/伤势自然长出的悬赏单。 */
export interface NpcCraftBounty {
  readonly id: string;
  readonly npcId: string;
  readonly loc: string;
  readonly itemName: string;
  readonly count: number;
  readonly rewardStones: number;
  readonly reason: string;
  status: 'open' | 'fulfilled' | 'expired';
  readonly createdDay: number;
  readonly expiresDay: number;
  fulfilledByPlayerId?: string;
  fulfilledDay?: number;
}

/** 第二阶段活世界生态状态（惰性存放在 world_meta['living_npc_stage2']，零 DDL 迁移）。 */
export interface LivingNpcStage2State {
  conflicts: NpcConflictRecord[];
  successions: NpcSuccessionRecord[];
  bounties: NpcCraftBounty[];
}

/** 节令集市 / 论道雅集 / 回春义诊聚会记录。 */
export interface NpcGatheringRecord {
  readonly id: string;
  readonly kind: 'market_fair' | 'tea_salon' | 'medicine_clinic';
  readonly title: string;
  readonly loc: string;
  readonly hostNpcId: string;
  readonly summary: string;
  status: 'open' | 'ended';
  readonly startDay: number;
  readonly endDay: number;
  attendeeNpcIds: string[];
  attendedPlayerIds: string[];
}

/** NPC 间师徒传承脉络记录。 */
export interface NpcLineageRecord {
  readonly id: string;
  readonly masterNpcId: string;
  readonly masterName: string;
  readonly apprenticeNpcId: string;
  readonly apprenticeName: string;
  readonly discipline: 'alchemy' | 'forge' | 'talisman' | 'cultivation' | 'martial';
  readonly loc: string;
  readonly day: number;
  active: boolean;
}

/** 活世界真实市井风闻包（仅承载公开活世界事实，严禁混入玩家隐私）。 */
export interface NpcRumorPacket {
  readonly id: string;
  readonly kind: 'conflict' | 'bounty' | 'gathering' | 'succession' | 'lineage' | 'breakthrough' | 'troupe' | 'faction';
  readonly loc: string;
  readonly text: string;
  readonly subjectNpcId: string;
  readonly day: number;
  readonly expiresDay: number;
  knownByNpcIds: string[];
}

/** NPC 结伴出行小队记录（领队与同行活人沿合法路径协同漫游）。 */
export interface NpcTroupeRecord {
  readonly id: string;
  readonly kind: 'caravan' | 'herb_hunt' | 'patrol' | 'pilgrimage';
  readonly title: string;
  readonly leaderNpcId: string;
  memberNpcIds: string[];
  readonly route: string[];
  routeIdx: number;
  currentLoc: string;
  status: 'active' | 'completed' | 'disbanded';
  readonly createdDay: number;
  readonly expiresDay: number;
  assistedPlayerIds: string[];
}

/** 帮派/势力互动事件记录（联防保商、黑风劫道、灵材共市、宗门巡查等）。 */
export interface NpcFactionOpRecord {
  readonly id: string;
  readonly kind: 'escort_pact' | 'bandit_raid' | 'market_accord' | 'sect_patrol';
  readonly factionId: string;
  readonly factionName: string;
  readonly targetFactionId: string;
  readonly targetFactionName: string;
  readonly envoyNpcId: string;
  readonly loc: string;
  readonly title: string;
  readonly summary: string;
  status: 'open' | 'supported' | 'brokered' | 'opposed' | 'expired';
  readonly createdDay: number;
  readonly expiresDay: number;
  resolvedByPlayerId?: string;
  resolvedDay?: number;
}

/** 第三/五阶段活世界社会生态状态（惰性存放在 world_meta['living_npc_stage3']，零 DDL 迁移）。 */
export interface LivingNpcStage3State {
  gatherings: NpcGatheringRecord[];
  lineages: NpcLineageRecord[];
  rumors: NpcRumorPacket[];
  troupes?: NpcTroupeRecord[];
  factionOps?: NpcFactionOpRecord[];
}

/** 轻量 NPC 实体账本单条记录（惰性存放在 world_meta['living_npc_entities']）。 */
export interface NpcEntityRecord {
  /** 灵石余量（0..500，决定财力档位） */
  stones: number;
  /** 伤势等级：0 完好 / 1 轻伤 / 2 重伤 / 3 濒危 */
  injury: 0 | 1 | 2 | 3;
  /** 近期持有物（最多 4 件，承接赠礼 / 拍品 / 机缘所得） */
  notableItems: string[];
  /** 商铺周期供货充裕度（0..100，仅坐商有效） */
  shopStock?: number;
  /** 最近一次更新的世界刻 */
  updatedTick: number;
}

/** 单个插件可为 NPC 视图贡献的结构化只读片段。 */
export interface LivingNpcFragment {
  moodScore?: number;
  moodLabel?: string;
  activeGoal?: string;
  activeGoalLabel?: string;
  injury?: 0 | 1 | 2 | 3;
  injuryLabel?: string;
  stonesTierLabel?: string;
  shopStockLabel?: string;
  notableItems?: readonly string[];
  cues?: readonly string[];
}

/** 聚合后的 NPC 活世界状态只读摘要（供场景卡、羁绊、对话上下文消费）。 */
export interface NpcLivingStateSummary {
  moodScore: number;
  moodLabel: string;
  activeGoal?: string;
  activeGoalLabel?: string;
  injury: 0 | 1 | 2 | 3;
  injuryLabel?: string;
  stonesTierLabel?: string;
  shopStockLabel?: string;
  notableItems: string[];
  cues: string[];
}

export interface LivingNpcMoveContext {
  readonly world: WorldState;
  readonly npcId: string;
  readonly def: ResolvedNpc;
  readonly loc: string;
  readonly evolutionSeq: number;
  readonly owners: ReadonlySet<string>;
}

export interface LivingNpcTickContext {
  readonly state: TickState;
  readonly world: WorldState;
  readonly events: GameEvent[];
  readonly movedThisTick: ReadonlySet<string>;
  readonly evolutionSeq: number;
}

export interface LivingNpcDayContext {
  readonly state: TickState;
  readonly world: WorldState;
  readonly events: GameEvent[];
  readonly day: number;
  readonly tick: number;
}

export interface LivingNpcDescribeContext {
  readonly world: WorldState;
  readonly npcId: string;
  readonly def: ResolvedNpc;
  readonly player?: Player;
}

export interface LivingNpcPlugin {
  readonly id: LivingNpcPluginId;
  readonly label: string;
  readonly order: number;
  readonly description: string;
  /** 可选额外门控；缺省时由 `isLivingNpcPluginEnabled(world, id)` 决定。 */
  isEnabled?: (world: WorldState) => boolean;
  /** 移动提案钩子：返回合法目标地 key（由 npc-move 统一一步一跳校验），不接管则返回 undefined。 */
  proposeDestination?: (ctx: LivingNpcMoveContext) => string | undefined;
  /** 每次世界演化（worldTick 末尾）执行一次。 */
  onWorldTick?: (ctx: LivingNpcTickContext) => void;
  /** 每个世界日子时（hour === 0）执行一次。 */
  onWorldDay?: (ctx: LivingNpcDayContext) => void;
  /** 为场景卡 / 羁绊 / 对话提供结构化只读状态片段。 */
  onDescribeNpc?: (ctx: LivingNpcDescribeContext) => LivingNpcFragment | undefined;
}

/** 总开关 + 单插件黑名单检查（纯读，零 env）。 */
export function isLivingNpcPluginEnabled(world: WorldState, id: LivingNpcPluginId): boolean {
  if (world.livingNpcEcosystem !== true) return false;
  const disabled = world.livingNpcDisabledPlugins;
  if (disabled && disabled.includes(id)) return false;
  return true;
}
