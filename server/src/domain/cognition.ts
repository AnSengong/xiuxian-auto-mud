import {SECTS} from './data/sects.ts';
/**
 * Cognition Opportunity —— **「这个 NPC 现在值不值得想一下」**（M5-E / T-059）。
 *
 * 依据：`docs/DYNAMIC_WORLD_NPC_INTELLIGENCE_ARCHITECTURE.md` **§16**（纯规则检测，零 LLM）·
 * `TASKS.yaml` 的 T-059 · 上游 T-058（QuestOpportunity 的 change-set 口径）。
 *
 * ============================================================================
 * 一、它要挡的那个错误：**不是每 NPC 每 Tick 调 LLM**
 * ============================================================================
 *
 * 500 个 NPC × 每 tick 一次 = 一套跑不动的成本模型。所以本模块只回答一个问题：
 *
 * > **命中机会条件的 tier2 / tier3，才有资格进入认知**（架构 §16.1）。
 *
 * 它是**纯规则、零 LLM、deterministic** 的检测层；真正的 AI 调用归 M5-E 的
 * `cognition-runner`（T-062），**本模块一行网络代码都没有**。
 *
 * ============================================================================
 * 二、七条机会条件（闭集）与它们的 **producer 现状**
 * ============================================================================
 *
 * | # | 条件 | producer 现状 |
 * |---|---|---|
 * | 1 | `player_important_action` 玩家的重要行为（对他说话 / 在他面前动手 / 与他交易） | ✅ 本批**权威事件** |
 * | 2 | `important_knowledge` 收到重要 Knowledge（`confidence ≥ 阈值` 或 `visibility !== 'public'`） | ✅ T-055 传播命中 |
 * | 3 | `key_npc_presence` 关键人物出现 / 离开（**当前 tier3**） | ✅ change set（带真实事件 id） |
 * | 4 | `quest_state_changed` 任务状态变化 | ⏳ **恒不触发**：Quest 系统在 M5-F（今天不存在"Quest"） |
 * | 5 | `world_major_change` 世界重大变化（world 级事件 / 变量跨档） | ✅ change set |
 * | 6 | `goal_blocked` 当前 Goal 无法继续 | ⏳ **恒不触发**：今天没有 Goal 状态机（架构 §16.1 同口径） |
 * | 7 | `relation_band_changed` 关系发生重大变化（跨档） | ✅ change set（阈值沿用 T-049 那一条） |
 *
 * ★ 两条 ⏳ 与 T-049 的三条预留理由**同一种做法**：留在闭集里（结构上可扩展）、
 * **判据恒 false**，并由**钉子断言**钉住"它确实还不生效" ——
 * 等 M5-F 真接上那天，钉子会红，逼着改动者回来同步文档。
 *
 * ★ **候选 NPC 必须当前 tier ∈ {2, 3}**（`CORE_CAUSAL_TIER` / `isCoreCausalNpc()` 是
 * T-063 给 tier3 那一档的**显式命名**，行为与 T-059 逐字节相同）：tier0/tier1 永远不产生 Opportunity
 * （这是**结构性**的，不是"看情况"）。tier 一律经 `lod.currentTierOf()`
 * 读**当前值** —— 绝不读 `identity.tier0`（T-046 的同形陷阱）。
 *
 * ============================================================================
 * 三、节流（防洪水，架构 §16.2）—— **命中但被节流 ⇒ 不产生 Opportunity**
 * ============================================================================
 *
 * ```
 * 同一 NPC 每个世界日 ≤ N 次（tier3: 3，tier2: 1）
 * 同一 NPC 连续两次 Cognition 之间 ≥ MIN_GAP_TICKS（默认 6）
 * 全局每个世界日 ≤ AI_DAILY_CALL_CAP（默认 60）
 * ```
 *
 * ★ **不排队、不补跑**：被节流掉的那一次就是**没有发生**（架构 §16.2 原文）。
 *
 * ============================================================================
 * 四、三条铁律（各有定向断言）
 * ============================================================================
 *
 * 1. **不消耗额外随机数**：本文件连 `Math.random` / `lod.draw` 都不出现。
 * 2. **不依赖玩家上下文**：签名里根本没有 `player` —— "谁在看"进不来。
 * 3. **不修改世界**：`detect` 是纯读；节流状态住在 `WeakMap`（**不进 `WorldState`**，
 *    与架构 §25 的「Cognition Opportunity：不持久化、可重建」一致）。
 *
 * ============================================================================
 * 五、绝不做（out_of_scope，见 TASKS.yaml 的 T-059）
 * ============================================================================
 *
 * - ❌ **不发任何网络请求**（本文件不 import `ai.ts` / `ai-gateway.ts`）。
 * - ❌ 不创建完整 Cognition Runner（归 T-062）。
 * - ❌ 不生成 Quest / 不生成或执行 Action / 不写数据库 / 不奖励玩家 / 不改境界 / 不创建物品。
 * - ❌ 不提前实现 Intent Queue（归 T-060）。
 */
import type { FactRef, GameEvent, WorldState } from './types.ts';
import { currentTierOf } from './lod.ts';
import { factVisibilityOf } from './facts.ts';
/* ★ 复用 T-058 已经定下的两样东西，**不另造第二套**：
   `RelationBandChange`（关系跨档的结构化形状）与 `isRelationBandCrossing`（唯一的跨档判据，
   阈值常量来自 T-049 的 `PROMOTE_RELATION_SCORE`）。 */
import { isRelationBandCrossing } from './quest-opportunity.ts';
import type { RelationBandChange } from './quest-opportunity.ts';
import type { PropagationHit } from './propagation.ts';

/* ============================================================================
 * 一、闭集与常量
 * ========================================================================== */

export const COGNITION_CONDITIONS = [
  'player_important_action', /* 1 玩家的重要行为（对他说话 / 在他面前动手 / 与他交易） */
  'important_knowledge',     /* 2 收到重要 Knowledge */
  'key_npc_presence',        /* 3 关键人物（tier3）出现 / 离开 */
  'quest_state_changed',     /* 4 ⏳ 预留：M5-F 才有 Quest */
  'world_major_change',      /* 5 世界重大变化（world 级事件 / 变量跨档） */
  'goal_blocked',            /* 6 ⏳ 预留：今天没有 Goal 状态机 */
  'relation_band_changed'    /* 7 关系跨档 */
] as const;
export type CognitionCondition = (typeof COGNITION_CONDITIONS)[number];

/**
 * ★ **本版真的有 producer 的五条**（其余两条恒不触发）。
 *
 * 与 `npc-promotion.IMPLEMENTED_PROMOTE_REASONS` 同一种做法：把它显式列出来，
 * 测试才能断言"**除这五条之外，检测一律不产出条件**" —— 将来谁偷偷接上第六条，
 * 那条断言会红。
 */
export const IMPLEMENTED_COGNITION_CONDITIONS: readonly CognitionCondition[] = [
  'player_important_action', 'important_knowledge', 'key_npc_presence',
  'world_major_change', 'relation_band_changed'
];

/** ⏳ 尚未有 producer 的两条（结构上在闭集里、判据恒 false） */
export const PENDING_COGNITION_CONDITIONS: readonly CognitionCondition[] = [
  'quest_state_changed', 'goal_blocked'
];

/**
 * 「重要知识」的置信门槛（架构 §16.1 条件 2 的"confidence ≥ 阈值"那一半）。
 *
 * 0.5 的取法对着 T-055 的衰减算：亲历 0.9 → 听来的第一手 0.54 仍在门槛上，
 * 而第二手 0.324 就落到门槛下 —— 也就是"**亲耳听到**的事值得想一下，
 * 三手以上的传闻不值得为它烧一次认知"。
 * 另有一半是 `visibility !== 'public'`：天下皆知的事不占认知额度。
 */
export const COGNITION_CONFIDENCE_MIN = 0.5;

/** `world_major_change` 的最低重要度（低于它的世界变化不值得单独想一次） */
export const COGNITION_WORLD_CHANGE_MIN = 0.5;

/** 每个世界日每 NPC 的额度（架构 §16.2） */
export const COGNITION_TIER3_PER_DAY = 3;
export const COGNITION_TIER2_PER_DAY = 1;

/** `player_important_action` 认哪些**权威事件**（闭集；判据只用结构化字段，不解析文案） */
export const PLAYER_ACTION_EVENT_KINDS: readonly string[] = ['say', 'chat', 'combat_start', 'unit_died'];

/**
 * 节流参数（**由装配层注入**，域层不读 env —— 与 `RULES_VERSION` / `worldEvolution` 同一条纪律）。
 *
 * `shared/config.ts` 提供 `AI_DAILY_CALL_CAP` / `COGNITION_MIN_GAP_TICKS` 两个环境变量，
 * 装配层把它们传进来；传不进来时用这里的默认值（= 架构 §16.2 的原文取值）。
 */
export interface CognitionLimits {
  minGapTicks: number;
  dailyCallCap: number;
}

export const DEFAULT_COGNITION_LIMITS: CognitionLimits = { minGapTicks: 6, dailyCallCap: 60 };

/** 世界日的刻数（= `world-evolution.EVOLUTION_PERIOD`；本模块**不 import 它**，只共享这个语义） */
export const COGNITION_TICKS_PER_DAY = 12;

/* ============================================================================
 * 二、输入契约（`changes` —— 由编排层交回来的**真实**变化，不重读末态猜）
 * ========================================================================== */

export interface CognitionChangeSet {
  /** 收到重要知识（T-055 传播命中；带**原始** sourceEventId） */
  knowledge: readonly PropagationHit[];
  /** 世界重大变化（world 级事件 / 变量跨档）：**必须**带真实事件 id 与发生地 */
  worldChanges: ReadonlyArray<{ location: string; eventId: number; importance: number }>;
  /** 关键人物出现 / 离开：带真实事件 id 与去向 */
  keyNpcPresence: ReadonlyArray<{ npcId: string; eventId: number; to: string }>;
  /** 关系跨档（形状与 T-058 共用） */
  relationBands: readonly RelationBandChange[];
}

export function emptyCognitionChanges(): CognitionChangeSet {
  return { knowledge: [], worldChanges: [], keyNpcPresence: [], relationBands: [] };
}

/** Merge committed batch notices in order; this does not read NPC state or infer new facts. */
export function mergeCognitionChanges(prior: CognitionChangeSet, next: CognitionChangeSet): CognitionChangeSet {
  return {
    knowledge: [...prior.knowledge, ...next.knowledge],
    worldChanges: [...prior.worldChanges, ...next.worldChanges],
    keyNpcPresence: [...prior.keyNpcPresence, ...next.keyNpcPresence],
    relationBands: [...prior.relationBands, ...next.relationBands]
  };
}

/* ============================================================================
 * 三、输出契约
 * ========================================================================== */

/**
 * 一条**认知机会**（= "这个 NPC 现在值得想一下，因为……"）。
 *
 * ⚠️ 它**不是** Intent（那是 T-060）：这里只回答"值不值得想"，
 * 不回答"他想做什么"。所以本类型**没有任何动作/目标/数值字段**。
 */
export interface CognitionOpportunity {
  npcId: string;
  condition: CognitionCondition;
  /** 真实原因事件 id（`world_events` 主键；指不回去就不发） */
  relatedEventId: number;
  /** 与哪件事实有关（可选：只有知识类条件天然带着它） */
  relatedFact?: FactRef;
  /** 发生在哪（可选） */
  location?: string;
  /**
   * ★ **T-091**：触发这次机会的**玩家 id**（只有条件 1「玩家重要行为」天然带着它；
   * 其余条件不填 ⇒ 缺省）。它只用于取「这个 NPC 对**这个人**的关系」，
   * 不改变机会的检测 / 节流语义，也不把玩家对象带进任何链路。
   */
  actorId?: string;
  /** 规则赋值的"值不值得想"（0..1；**不参与任何数值结算**） */
  weight: number;
  /** 判定时的世界刻 */
  atTick: number;
}

/* ============================================================================
 * 四、检测（**纯函数**：只读 world / events / changes，返回候选）
 * ========================================================================== */

function isPositiveInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v > 0;
}

function tickOf(world: WorldState): number {
  const t = world.tick;
  return typeof t === 'number' && Number.isFinite(t) ? Math.trunc(t) : 0;
}

/**
 * ★ **核心因果 NPC 的 tier**（架构 §14.2 的 `T3 Core Causal`）—— T-063 把它**显式命名**。
 *
 * 这个数字**不是** T-063 新定的口径：`NpcTier` 的最后一档一直是它，
 * 而且 `ACTION_RATE[3] = 0` / `tickNpcAction` 跳过 tier3 / `tickWorldEvents` 跳过 tier3 /
 * `tickCausal` 只认领他 —— **四处都是同一档**。
 * T-063 只是给它一个名字，好让"哪一档 NPC 参与认知"与"谁拥有他的位置 / 离场"
 * 这两件事有**唯一**判据可引用（测试与探针不再各写一个裸 `=== 3`）。
 */
export const CORE_CAUSAL_TIER = 3;

/**
 * 这个 NPC 是不是**核心因果 NPC**（T-063）。
 *
 * ⚠️ 判据是**当前 tier**（`lod.currentTierOf`）—— 绝不读 `identity.tier0` / 静态表出身档位
 * （T-046 / T-059 的同形陷阱：被 promote 或运行时改档的人必须按**当前**值算）。
 *
 * ⚠️ 与 `tickCausal` 的**认领**判据（`world.npc[id].patience !== undefined`，见
 * `NpcState.patience` 的契约"仅 tier3 核心 NPC 使用"）的关系：前者是**类**判据、
 * 后者是因果线自己的**内部**判据。今天两者在同一人身上重合（全图唯一一个 tier3 就是
 * 带 `patience` 的李慕白），但**本判据不去复制 `tickCausal` 的判据** ——
 * "谁被因果线驱动"归 `world-tick.ts`，"哪一档算核心"归这里。
 */
export function isCoreCausalNpc(world: WorldState, npcId: string): boolean {
  if (!npcId) return false;
  if(Object.values(SECTS).some(c=>c.mentors?.members.some(m=>m.npcId===npcId)))return false;
  if (!world.npc[npcId]) return false;
  return currentTierOf(world, npcId) === CORE_CAUSAL_TIER;
}

/**
 * 当前 tier **是否够格**（tier2 / **核心因果 NPC** 才放行）—— 唯一口径在 `lod.currentTierOf`。
 *
 * ★ T-063：tier3 那一支改成引用 `CORE_CAUSAL_TIER`（行为**逐字节未变**，
 * 只是把"核心 NPC 也参与认知"这件事从裸数字变成**显式命名**）。
 */
export function isCognitionCandidate(world: WorldState, npcId: string): boolean {
  if (!npcId) return false;
  if (!world.npc[npcId]) return false;
  const tier = currentTierOf(world, npcId);
  return tier === 2 || tier === CORE_CAUSAL_TIER;
}

/**
 * 这条知识**够不够重要**（架构 §16.1 条件 2 的唯一实现）。
 *
 * ```
 * confidence >= COGNITION_CONFIDENCE_MIN  ∨  visibility !== 'public'
 * ```
 *
 * `visibility` 只有 **canon 事实**才有（登记表里的作者声明）；`event` 引用没有可见性档，
 * 所以那一半对它不适用 —— **不凭空给它编一个 'secret'**（那会让每条历史事件都变成"重要"）。
 */
export function isImportantKnowledge(hit: PropagationHit): boolean {
  if (Number.isFinite(hit.confidence) && hit.confidence >= COGNITION_CONFIDENCE_MIN) return true;
  if (hit.ref.kind === 'canon') {
    const vis = factVisibilityOf(hit.ref.id);
    return vis !== null && vis !== 'public';
  }
  return false;
}

/**
 * ★★ **检测的唯一实现**（纯函数：不写世界、不掷骰、不发请求）。
 *
 * 三条输入：
 *   · `world`   —— 只用来读**当前 tier**（"够不够格"）与 NPC 是否存在；
 *   · `events`  —— 本批**权威事件**（玩家重要行为）；
 *   · `changes` —— 编排层交回来的**真实变化**（知识 / 世界 / 关键人物 / 关系）。
 *
 * ⚠️ **节流不在这里** —— 它是 `admitCognitionOpportunities()` 的事。
 * 分开的理由：检测"该不该想"与"额度够不够"是两件事，各自可单测、可复现。
 *
 * ⚠️ **它一次都不读 `state.player`**，也不读在线名单 ⇒ "谁在看"不影响认知机会。
 */
export function detectCognitionOpportunities(
  world: WorldState,
  events: readonly GameEvent[] = [],
  changes: CognitionChangeSet = emptyCognitionChanges(),
  /**
   * 本批事件的**真实 id 表**（与 `events` 同序；`appendEventsWithIds` 给出）。
   *
   * ★ 为什么是可选的第 4 个参数（而不是把签名改成对象）：正式签名 `(world, events)`
   * 仍然成立（后两个都有缺省），而"事件在落库前不知道自己 id"这件事与 T-026 / T-051 /
   * T-058 是同一条既有事实 —— 拿不到 id 的那一条按"指不回去就不发"处理。
   */
  ids: readonly number[] = []
): CognitionOpportunity[] {
  const now = tickOf(world);
  const out: CognitionOpportunity[] = [];
  const seen = new Set<string>();

  const push = (
    npcId: string,
    condition: CognitionCondition,
    relatedEventId: number,
    weight: number,
    extra?: { ref?: FactRef; location?: string; actorId?: string }
  ): void => {
    if (!isPositiveInt(relatedEventId)) return;                 /* 指不回去不发 */
    if (!isCognitionCandidate(world, npcId)) return;            /* tier0/1 结构性排除 */
    if (!(weight >= 0 && weight <= 1)) return;
    const key = npcId + '|' + condition + '|' + String(relatedEventId);
    if (seen.has(key)) return;
    seen.add(key);
    const o: CognitionOpportunity = { npcId, condition, relatedEventId, weight, atTick: now };
    if (extra?.ref) o.relatedFact = extra.ref;
    if (extra?.location) o.location = extra.location;
    /* ★ T-091：只有"玩家重要行为"这一条天然带着 actor；其余条件不填（缺省） */
    if (extra?.actorId) o.actorId = extra.actorId;
    out.push(o);
  };

  /* ---- 条件 1：玩家的重要行为（本批权威事件）---- */
  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;
    if (e.presentation === true) continue;                      /* 展示事件不是世界事实 */
    if (e.sectPeerOpening) continue; // NPC initiation is not a successful player talk.
    if (!e.npcId || !e.actor) continue;                         /* 必须"对某人"发生 */
    if (!PLAYER_ACTION_EVENT_KINDS.includes(e.t) && e.semantic?.kind !== 'trade') continue;
    /* 真实 id 的两个来源：调用方给的**批内 id 表**（优先），或事件自带的 `causeEventId`
       （从库里读回来时才会有）。两样都没有 ⇒ **不发这一条**（宁缺毋滥，绝不编一个 id）。 */
    const id = eventIdOf(e, ids[i]);
    if (id === null) continue;
    push(e.npcId, 'player_important_action', id, 0.8, {
      ...(e.loc ? { location: e.loc } : {}),
      ...(typeof e.actor === 'string' && e.actor ? { actorId: e.actor } : {})
    });
  }

  /* ---- 条件 2：收到重要 Knowledge ---- */
  for (const hit of changes.knowledge) {
    if (!isImportantKnowledge(hit)) continue;
    push(hit.receiverNpcId, 'important_knowledge', hit.sourceEventId, hit.importance,
      { ref: hit.ref, ...(hit.loc ? { location: hit.loc } : {}) });
  }

  /* ---- 条件 3：关键人物出现 / 离开（**当前** tier3）---- */
  for (const p of changes.keyNpcPresence) {
    if (currentTierOf(world, p.npcId) !== 3) continue;           /* 不是关键人物 ⇒ 不值一想 */
    push(p.npcId, 'key_npc_presence', p.eventId, 0.9, p.to ? { location: p.to } : undefined);
  }

  /* ---- 条件 5：世界重大变化（发生地**当前在场**的够格 NPC）---- */
  for (const c of changes.worldChanges) {
    if (!(c.importance >= COGNITION_WORLD_CHANGE_MIN)) continue;
    if (!c.location) continue;                                   /* 定不了位的"重大变化"不值得想 */
    for (const npcId of Object.keys(world.npc).sort()) {
      if (world.npc[npcId]!.loc !== c.location) continue;
      push(npcId, 'world_major_change', c.eventId, c.importance, { location: c.location });
    }
  }

  /* ---- 条件 7：关系跨档 ---- */
  for (const r of changes.relationBands) {
    if (!isRelationBandCrossing(r.before, r.after)) continue;
    push(r.npcId, 'relation_band_changed', r.eventId, 0.7);
  }

  /* ---- 条件 4 / 6：**恒不触发**（钉子见 `PENDING_COGNITION_CONDITIONS`）----
     刻意不写任何分支：今天不存在 Quest 状态机，也没有 Goal 引擎 ——
     写一个"看起来在判断"的空分支只会让人误以为它已经能用。 */

  /* 稳定输出顺序（与遍历顺序无关；同一输入必得同一序列） */
  out.sort((a, b) => (a.npcId < b.npcId ? -1 : (a.npcId > b.npcId ? 1 : 0))
    || (a.condition < b.condition ? -1 : (a.condition > b.condition ? 1 : 0))
    || (a.relatedEventId - b.relatedEventId));
  return out;
}

/**
 * 这条事件能不能**指回一条真实事件 id**。
 *
 * ⚠️ 纯函数不查库，所以只认两种**确实带着真实 id** 的输入：调用方的批内 id 表（优先）、
 * 或事件自身的 `causeEventId`（从库里读回来时才有）。
 * 取不到 ⇒ `null` ⇒ **这一条不发**（与"传闻指不回去就不生成"同一条诚实口径）。
 */
function eventIdOf(e: GameEvent, fromBatch: number | undefined): number | null {
  if (isPositiveInt(fromBatch)) return fromBatch;
  const v = e.causeEventId;
  return isPositiveInt(v) ? v : null;
}

/* ============================================================================
 * 五、节流（**命中但被节流 ⇒ 不产生 Opportunity**，不排队、不补跑）
 * ========================================================================== */

interface NpcUsage {
  /** 上一次**被接纳**的刻（最小间隔判据） */
  lastTick?: number;
  /** 上一次计数所属的世界日 + 那一日的已用额度 */
  day: number;
  usedToday: number;
}

interface UsageLedger {
  byNpc: Map<string, NpcUsage>;
  globalDay: number;
  globalUsed: number;
}

/**
 * 节流账本。**按世界对象隔离的 `WeakMap`、不进 `WorldState`、不落库** ——
 * 架构 §25 的「Cognition Opportunity：不持久化、可重建」就是这一行。
 *
 * 语义与 `lod.SCHEDULES` 同一条：**丢了只会多算一次，不会改世界**。
 * （重启后额度从零开始 = "重启是一次新的认知预算"，这正是"可重建"的含义。）
 */
const USAGE = new WeakMap<WorldState, UsageLedger>();

function ledgerOf(world: WorldState): UsageLedger {
  let l = USAGE.get(world);
  if (!l) { l = { byNpc: new Map(), globalDay: -1, globalUsed: 0 }; USAGE.set(world, l); }
  return l;
}

/** 清掉某个世界的节流账本（测试 / 重置世界时用） */
export function clearCognitionUsage(world: WorldState): void {
  USAGE.delete(world);
}

/** 诊断：当前额度用量（只读，不参与判定） */
export function cognitionUsageOf(world: WorldState, npcId: string, nowTick: number): { usedToday: number; lastTick?: number } {
  const l = USAGE.get(world);
  const day = worldDayOf(nowTick);
  const u = l?.byNpc.get(npcId);
  return {
    usedToday: u && u.day === day ? u.usedToday : 0,
    ...(u?.lastTick !== undefined ? { lastTick: u.lastTick } : {})
  };
}

/** 世界日序号（`floor(tick / 12)`）；负数 / 非数一律当第 0 日 */
export function worldDayOf(tick: number): number {
  const t = Number.isFinite(tick) ? Math.trunc(tick) : 0;
  return t <= 0 ? 0 : Math.floor(t / COGNITION_TICKS_PER_DAY);
}

/** 该 tier 每个世界日的额度；tier<2 一律 0（"够不够格"的额度面） */
export function dailyQuotaOf(tier: number): number {
  if (tier >= 3) return COGNITION_TIER3_PER_DAY;
  if (tier === 2) return COGNITION_TIER2_PER_DAY;
  return 0;
}

/**
 * ★★ **节流的唯一实现**（唯一会写**账本**的地方）。
 *
 * 顺序（每一条都是确定性的）：
 *
 * ```
 * ① 候选已按 (npcId, condition, eventId) 全序 → 逐条评估
 * ② 不是 tier2/3 ⇒ 跳过（结构性）
 * ③ 与上一次**接纳**的间隔 < minGap ⇒ 跳过（不排队、不补跑）
 * ④ 该 NPC 本世界日额度已满 ⇒ 跳过
 * ⑤ 全局本世界日额度已满 ⇒ 跳过
 * ⑥ 接纳：记 `lastTick` 与两个计数
 * ```
 *
 * ⚠️ 它只写**账本**（WeakMap），**一个字节都不写世界** —— 有定向断言钉着。
 */
export function admitCognitionOpportunities(
  world: WorldState,
  candidates: readonly CognitionOpportunity[],
  nowTick: number,
  limits: CognitionLimits = DEFAULT_COGNITION_LIMITS
): CognitionOpportunity[] {
  const now = Number.isFinite(nowTick) ? Math.trunc(nowTick) : 0;
  const day = worldDayOf(now);
  const minGap = Number.isFinite(limits.minGapTicks) ? Math.max(0, Math.trunc(limits.minGapTicks)) : 0;
  const cap = Number.isFinite(limits.dailyCallCap) ? Math.max(0, Math.trunc(limits.dailyCallCap)) : 0;

  const ledger = ledgerOf(world);
  if (ledger.globalDay !== day) { ledger.globalDay = day; ledger.globalUsed = 0; }

  const admitted: CognitionOpportunity[] = [];
  for (const c of candidates) {
    const tier = currentTierOf(world, c.npcId);
    if (tier !== 2 && tier !== 3) continue;                     /* ② */

    const u = ledger.byNpc.get(c.npcId) ?? { day, usedToday: 0 };
    if (u.day !== day) { u.day = day; u.usedToday = 0; }        /* 跨日 ⇒ 额度复位 */

    if (u.lastTick !== undefined && now - u.lastTick < minGap) continue;   /* ③ */
    if (u.usedToday >= dailyQuotaOf(tier)) continue;                       /* ④ */
    if (ledger.globalUsed >= cap) continue;                                /* ⑤ */

    u.lastTick = now;
    u.usedToday += 1;
    ledger.byNpc.set(c.npcId, u);
    ledger.globalUsed += 1;
    admitted.push(c);
  }
  return admitted;
}

/** 条件是否属于"本版真的有 producer"的五条 */
export function isImplementedCondition(v: unknown): v is CognitionCondition {
  return typeof v === 'string' && (IMPLEMENTED_COGNITION_CONDITIONS as readonly string[]).includes(v);
}

/** 只读视图：本批候选里**真的够格**的那些 NPC（去重、升序）—— 诊断 / 测试用 */
export function candidateNpcIdsOf(candidates: readonly CognitionOpportunity[]): string[] {
  const set = new Set<string>();
  for (const c of candidates) set.add(c.npcId);
  return [...set].sort();
}
