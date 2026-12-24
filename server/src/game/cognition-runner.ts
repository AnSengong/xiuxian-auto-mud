/**
 * Cognition Runner —— **带外执行的异步认知框架**（M5-E / T-062）。
 *
 * 依据：`docs/DYNAMIC_WORLD_NPC_INTELLIGENCE_ARCHITECTURE.md`
 *   **§15.4**（AgentView：把 C4 从"约定"变成"结构"）· **§16**（Cognition Opportunity）·
 *   **§17**（NpcIntent）· **§18**（applyNpcIntent）· **§23.1 / §23.2 / §23.4**（三条时间线 · 超时 · 关闭）·
 *   **§24.1 / §24.2**（分层配额 · heavy 档）· **§25**（Intent Queue 不持久化）·
 * `TASKS.yaml` 的 T-062 · 上游 T-042（AgentView）· T-058（变化集口径）· T-059（机会检测与节流）·
 * T-060（NpcIntent 契约 + Queue）· T-061（唯一执行收口）。
 *
 * ============================================================================
 * 一、它只做一件事：**把「值得想一下」变成「一条已入队的提案」**
 * ============================================================================
 *
 * ```
 * T-059 机会（纯规则，确定性）
 *   → 本模块：构造**白名单视图** → 发一次 provider 请求（带外、不 await）
 *   → 解析 + 校验（T-060 契约）
 *   → 组装 NpcIntent（世界版本锚点 / 有效期 / 前置条件都在**派发那一刻**取快照）
 *   → `enqueueIntent()` 入队
 * ```
 *
 * ⛔ **它不做**：不调用 `applyNpcIntent()`（那是 T-061 的唯一职责）、不写世界、
 * 不写数据库、不落 Intent、不执行动作、不生成 Quest、不调 LLM 之外的东西。
 *
 * ============================================================================
 * 二、四条铁律（每条都有定向断言；也是本 TASK 的验收面）
 * ============================================================================
 *
 * | # | 铁律 | 靠什么保证 |
 * |---|---|---|
 * | 1 | **永不阻塞世界** | 本模块**没有任何同步返回给调用方的等待**：`dispatch()` 只做"检测 + 起 promise"，`void` 掉；`worldTick` / `runAction` / HTTP 请求一律不等它 |
 * | 2 | **关闭即完全可玩** | `enabled=false` ⇒ `dispatch()` **第 0 行**返回 0：不检测、不发请求、不入队、零日志噪音（生产由装配层传 `isAiEnabled()`） |
 * | 3 | **异步段不读世界** | 视图在**派发那一刻同步**构造完；`await` 之后只碰**队列** —— 于是"AI 回来时世界已经变了"这件事**在结构上**影响不到任何判定（最终仍由 T-061 用 `basedOnWorldTick` 复核） |
 * | 4 | **Provider 输出 = 提案，不是事实** | 输出只允许 `{ intentType, targetId?, targetLocation? }` 三个键，**多一个键就整条拒**（"给玩家 10000 灵石" 死在这一步）；再经 `asNpcIntent()` 才可能入队 |
 *
 * ============================================================================
 * 三、三条容易写错的地方（写在这里，免得后人以为可以顺手改）
 * ============================================================================
 *
 * 1. **`seq` 不许用"什么时候完成"来定**。异步完成顺序天然会变（网络先后 / provider 快慢），
 *    拿它当排序依据就等于让**世界结果依赖网络时序**。本模块用 `opp.relatedEventId`
 *    （`world_events` 的**真实自增 id**）当 `seq` —— 它是一个**既有 ID 机制**，
 *    单调、可追溯、与"谁先回来"无关；同 seq 再按 `actorId` 破平（T-060 的 `(seq, actorId)` 全序）。
 *    ⛔ 不用 `Date.now()`、不用 promise 完成顺序、不用返回先后。
 * 2. **锚点必须在派发那一刻取**：`basedOnWorldTick` = `opp.atTick`、`prerequisite.actorAt` =
 *    派发时该 NPC 的 `loc`。它们是"他想这件事的时候看到的世界"，
 *    也是 T-061 第 ④ / ③ 条复核的对象 —— 想得太久 ⇒ `stale`，位置变了 ⇒ `actor_off_prereq_loc`。
 * 3. **并发是"丢弃"而不是"排队"**：超出 `maxInFlight` 的机会**直接丢掉**（与 T-059 的
 *    "被节流 = 不排队、不补跑"同一条口径）⇒ 世界里永远不会有"越等越长的 AI 队列"。
 *
 * ============================================================================
 * 四、绝不做（out_of_scope，见 TASKS.yaml 的 T-062）
 * ============================================================================
 *
 * - ❌ 不引入 Redis / Kafka / BullMQ / 新 Job Queue / 新微服务 / 新持久化层。
 * - ❌ 不新增第二套 Provider 抽象（一律经 `game/ai-gateway.ts`）。
 * - ❌ 不实现 retry（网关已有"网络类最多 1 次、超时不重试"的既有口径，本模块**不再加一层**）。
 * - ❌ 不实现 Local inference / Agent framework / tool calling / RAG / 向量库。
 * - ❌ 不做"AI 不可用 ⇒ 产出规则 Intent"的自动降级（TASKS 原文允许"**或什么都不产出**"）：
 *       NPC 的规则行为**本来就**由 `tickNpcMove` / `tickNpcAction` 在每个 tick 照常驱动，
 *       再为降级造一套"规则 Intent 表"只会多一条与既有规则并行的写世界路径。
 */
import type { GameEvent, NpcKnowledgeView, NpcMemory, WorldState } from '../domain/types.ts';
import {
  DEFAULT_COGNITION_LIMITS,
  admitCognitionOpportunities,
  detectCognitionOpportunities,
  type CognitionChangeSet,
  type CognitionLimits,
  type CognitionOpportunity
} from '../domain/cognition.ts';
import {
  NPC_INTENT_TYPES, asNpcIntent, factKeyOf, hasIntentExecutor, isIntentType,
  type NpcIntent, type NpcIntentType
} from '../domain/npc-intent.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import { knowledgeVisibleTo } from '../domain/facts.ts';
import { LOCATIONS } from '../domain/world-data.ts';
import {
  npcViewOf,
  type CognitionView, type MemoryView, type NpcView, type PersonalityView, type RelationView
} from '../domain/ai-view.ts';
import { personalityOf } from '../domain/npc-identity.ts';
import { layerOf, memoryOf } from '../domain/npc-memory.ts';
import { relationBand, relationOf } from '../domain/relations.ts';
import { aiBudget, requestAi, waitForLivingWorldAiCapacity, type AiRequest, type AiResult } from './ai-gateway.ts';
import { enqueueIntent, type IntentQueue } from './intent-queue.ts';
import { domainLog } from './domain-log.ts';

/* ============================================================================
 * 一、常量（部署旋钮都极小，且**不读 env** —— 装配层注入）
 * ========================================================================== */

/**
 * 同时在飞的最大 provider 请求数（架构 §16.2 / §24.1 的"防洪水"在并发面的落法）。
 *
 * 2 的取法：cognition 是 `heavy` 档（贵、慢），世界里同时值得想的 NPC 本来就只有
 * 个位数（T-059 已按 tier 2/3 + 节流收窄过）。这个数是**保险丝**，不是吞吐目标 ——
 * 超出的机会**直接丢弃**（不排队），所以它同时是"队列深度 = 0"的证明。
 */
export const COGNITION_MAX_IN_FLIGHT = 2;

/**
 * `validUntilTick` 相对 `basedOnWorldTick` 的宽度（世界刻）。
 *
 * 为什么比 `STALE_TICKS` 稍宽（6 > 3）：这样第 ④ 条（新鲜度）才是**更紧的那一道**，
 * 第 ⑤ 条（有效期）是一条**独立**的闸门，而不是它的影子。
 * 两个数都不是"AI 说了算"的：它们由规则层在组装 Intent 时写死。
 */
export const COGNITION_INTENT_VALID_TICKS = 6;

/** 视图里最多带几条 NPC **自己的**知识（防止把整本知识塞进 prompt） */
export const COGNITION_MAX_KNOWN_FACTS = 8;

/**
 * ★ T-091：认知视图里最多带几条**记忆**。
 * core 全给（写侧上界本来就是 `MAX_CORE_MEMORY = 4`）、episodic 取最近 6 条。
 */
export const COGNITION_MAX_CORE_MEMORY = 4;
export const COGNITION_MAX_EPISODIC_MEMORY = 6;

/* ============================================================================
 * 二、输入 / 输出契约
 * ========================================================================== */

/** 一次投递所需的**批内变化集**（`persistBatch` 已经算好的那几样；纯数据、不入库） */
export interface CognitionDispatch {
  /** A reviewed Runtime owner handles these actors through the LW queue. */
  excludedRoots?: readonly { npcId: string; eventId: number }[];
  /** 本批**权威**事件（与 `ids` 同序） */
  events: readonly GameEvent[];
  /** 上一条的真实 id 表（`appendEventsWithIds` 给出） */
  ids: readonly number[];
  /** 真实变化集（T-058 定义形状，T-059 消费） */
  changes: CognitionChangeSet;
}

/** 诊断快照（**只读、只诊断**，绝不参与任何判定） */
export interface CognitionRunnerStatus {
  /** 装配层注入的总开关（生产 = `isAiEnabled()`） */
  enabled: boolean;
  reason: string;
  /** 是否已 `stop()`（停用后不再派发、不再入队） */
  stopped: boolean;
  /** 当前在飞的请求数 */
  inFlight: number;
  /** 被派发给 provider 的机会条数 */
  dispatched: number;
  /** 因为并发上限而**丢弃**的机会条数（不排队、不补跑） */
  skippedBusy: number;
  /** 真正发出去的 provider 请求数 */
  providerCalls: number;
  /** provider 失败（含超时 / 网络 / 空响应）条数 */
  providerFailed: number;
  /** 输出非法（坏 JSON / 越界键 / 闭集外 / 契约不过）条数 */
  invalidOutput: number;
  /** 成功入队的 Intent 条数 */
  enqueued: number;
  /** 被队列拒（invalid / duplicate / full）条数 */
  enqueueRejected: number;
}

/** 认知请求的**传输层**：生产 = `ai-gateway.requestAi`；测试与未来的本地 worker 从这里注入 */
export type CognitionTransport = (req: AiRequest) => Promise<AiResult>;

/** 生产传输层：**唯一**的 AI 调用入口（绝不在这里 fetch 模型接口） */
export const GATEWAY_TRANSPORT: CognitionTransport = (req: AiRequest): Promise<AiResult> => requestAi(req);

export interface CognitionRunnerOptions {
  /** Intent 的承载（生产 = runtime 持有的那一份；**本模块不创建队列、也不是单例**） */
  queue: IntentQueue;
  /**
   * ★ **总开关**：由**装配层**注入（生产 = `ai-gateway.isAiEnabled()`）。
   *
   * 为什么不是本模块自己读 env：本仓库的既有纪律是"**只有装配层读 env**"
   * （`domain` 不读，`NPC_SPAWN` / `WORLD_EVOLUTION` / T-059 的两个节流参数都是这么接的）。
   * 于是"AI_ENABLED=0 ⇒ 本框架不启动任何任务"这条验收，在**注入点**上就是一句话。
   */
  enabled: boolean;
  /** 关闭原因（只用于日志与状态快照，不参与判定） */
  reason?: string;
  /** 传输层（缺省走网关） */
  transport?: CognitionTransport;
  /** 节流参数（架构 §16.2；缺省 = 架构原文取值） */
  limits?: CognitionLimits;
  /** 并发上限（缺省 `COGNITION_MAX_IN_FLIGHT`） */
  maxInFlight?: number;
}

export interface CognitionRunner {
  /**
   * ★ **投递一次认知**（fire-and-forget）：检测 → 节流 → 起 promise，**立即返回**。
   *
   * @returns 本次真的**起了几个认知任务**（0 表示关闭 / 已停 / 无机会 / 全被节流或并发挡住）
   */
  dispatch(world: WorldState, input: CognitionDispatch): number;
  status(): CognitionRunnerStatus;
  /** 停用：不再派发、不再入队；在飞的请求**放弃**（结果回来也不入队） */
  stop(): void;
}

/* ============================================================================
 * 三、视图装配（**同步**在派发那一刻完成 —— 异步段不读世界）
 * ========================================================================== */

/** 今天**真的执行得了**的 intentType（由 T-061 的执行器表推导，绝不手抄第二份） */
export function executableIntentTypes(): NpcIntentType[] {
  return NPC_INTENT_TYPES.filter((t) => hasIntentExecutor(t));
}

/**
 * 允许的目标地点：**本人所在地 + 一跳邻居**（升序、去重）。
 *
 * 为什么给闭集而不是"全图 9 个点"：与 `intentType` 闭集同一条纪律 ——
 * 能选的范围越小，"AI 挑了一个非法目标"这件事越不可能发生。
 */
export function allowedLocationsFrom(loc: string): string[] {
  const here = LOCATIONS[loc];
  if (!here) return [];
  const out = new Set<string>([loc]);
  for (const nxt of Object.values(here.exits)) if (nxt && LOCATIONS[nxt]) out.add(nxt);
  return [...out].sort();
}

/** 冻结一条知识（视图**不交可变引用** —— 见 `ai-view.ts` 的口径） */
function frozenKnowledge(k: NpcKnowledgeView): NpcKnowledgeView {
  return Object.freeze({
    ...k,
    ref: Object.freeze({ ...k.ref }),
    sourceRef: Object.freeze({ ...k.sourceRef })
  });
}

/**
 * 这个 NPC **自己**当前的知识（只读副本，确定性排序，带上界）。
 *
 * ⚠️ 只读 `world.npc[自己].knowledge` —— **绝不**读别人的、也绝不 `evaluateFact()`
 * （后者是上帝视角）。排序：`importance` 降序 → 规范化 `FactRef` 升序（同分不随机）。
 */
export function knownFactsOf(world: WorldState, npcId: string, viewerId: string | null): NpcKnowledgeView[] {
  /* ★ T-092：只经唯一读口 `knowledgeVisibleTo`（旧知识不给；涉及别的玩家的事迹不给）。
     认知的"查看者"是本次机会的 actor（没有 actor ⇒ `null` ⇒ 只给与玩家无关的知识）：
     NPC 若照着别人的私事去行动，本身就是把它泄露出去。 */
  const list = knowledgeVisibleTo(world, npcId, viewerId);
  if (!list.length) return [];
  return [...list]
    .sort((a, b) => (b.importance - a.importance) || (factKeyOf(a.ref) < factKeyOf(b.ref) ? -1 : 1))
    .slice(0, COGNITION_MAX_KNOWN_FACTS)
    .map(frozenKnowledge);
}

/**
 * 任务载荷的**唯一渲染口径**（纯函数）。
 *
 * ⚠️ 只渲染**下面这些白名单字段**：不含世界全量数据、不含别人的知识、不含 provenance
 * （`sourceRef` / `sourceEventId` 属"他怎么知道的"，对端不需要）。
 * 有一条定向断言扫它的键名 —— 加字段必须显式来这里加。
 */
/* ---- T-091：人格 / 记忆 / 关系三个子视图的装配（各有上界 + 确定性排序）---- */

/**
 * **人格投影** —— 唯一来源 `personalityOf()`（快照 → 作者 → seed）。
 * 禁现随机、禁由 LLM 反写；数组一律**拷贝 + 冻结**（不交可变引用）。
 */
export function personalityViewOf(world: WorldState, npcId: string): PersonalityView | null {
  const p = personalityOf(world, npcId);
  if (!p) return null;
  return Object.freeze({
    traits: Object.freeze([...p.traits]),
    values: Object.freeze([...p.values]),
    tendencies: Object.freeze([...p.tendencies]),
    temperament: p.temperament,
    speechStyle: p.speechStyle,
    coreDrives: Object.freeze([...p.coreDrives]),
    coreFears: Object.freeze([...p.coreFears])
  });
}

/**
 * **记忆投影** —— core 全给（≤ `COGNITION_MAX_CORE_MEMORY`）、episodic 取最近
 * （≤ `COGNITION_MAX_EPISODIC_MEMORY`）。
 *
 * 排序与 `npc-memory.cmpRecency` 同序（tick ↓ → eventId ↓ → what ↑），**确定性**；
 * 每条只给 `{ layer, what, tick }` —— **不带** `about`（玩家 id）与 `eventId`。
 */
export function memoryViewOf(world: WorldState, npcId: string): MemoryView[] {
  const all = memoryOf(world, npcId);
  if (!all.length) return [];
  const core: NpcMemory[] = [];
  const episodic: NpcMemory[] = [];
  for (const m of all) (layerOf(m) === 'core' ? core : episodic).push(m as NpcMemory);
  const byRecency = (a: NpcMemory, b: NpcMemory): number =>
    (b.tick - a.tick)
    || ((b.eventId ?? -1) - (a.eventId ?? -1))
    || (a.what < b.what ? -1 : a.what > b.what ? 1 : 0);
  core.sort(byRecency);
  episodic.sort(byRecency);
  const picked = [
    ...core.slice(0, COGNITION_MAX_CORE_MEMORY),
    ...episodic.slice(0, COGNITION_MAX_EPISODIC_MEMORY)
  ];
  return picked.map((m) => Object.freeze({ layer: layerOf(m), what: m.what, tick: m.tick }));
}

/**
 * **关系投影** —— 只给「与本次机会 actor 相关」的那**一条**。
 *
 * `actorId` 缺席（非"玩家重要行为"类机会）⇒ 空数组。
 * 保留 `RelationVec` 的**多维结构**；**不含** playerId（只给档位 + 各轴）。
 */
export function relationshipViewOf(
  world: WorldState,
  npcId: string,
  actorId?: string
): RelationView[] {
  if (!actorId) return [];
  const st = world.npc[npcId];
  if (!st) return [];
  const vec = relationOf(st, actorId);
  return [Object.freeze({
    band: relationBand(vec.score),
    familiarity: vec.familiarity,
    trust: vec.trust,
    affinity: vec.affinity,
    score: vec.score
  })];
}

/**
 * 任务载荷的**唯一渲染口径**（纯函数）。
 *
 * ⚠️ 只渲染**下面这些白名单字段**：不含世界全量数据、不含**别人的**知识 / 记忆 / 关系、
 * 不含 provenance（`sourceRef` / `sourceEventId` 属"他怎么知道的"，对端不需要）。
 * 有一条定向断言扫它的键名 —— 加字段必须显式来这里加。
 *
 * ★ T-091：新增 `memory` / `relationship` / `personality` 三个**分字段**（各自有界、确定性排序）。
 */
export function renderCognitionPayload(f: {
  npc: NpcView;
  loc: string;
  condition: string;
  relatedEventId: number;
  knownFacts: readonly NpcKnowledgeView[];
  memory: readonly MemoryView[];
  relationship: readonly RelationView[];
  personality: PersonalityView | null;
  allowedIntents: readonly string[];
  allowedLocations: readonly string[];
}): string {
  return JSON.stringify({
    task: 'cognition',
    npc: { id: f.npc.id, name: f.npc.name, tier: f.npc.tier },
    at: f.loc,
    because: f.condition,
    cause_event: f.relatedEventId,
    known: f.knownFacts.map((k) => ({ ref: factKeyOf(k.ref), text: k.perceived })),
    memory: f.memory.map((m) => ({ layer: m.layer, what: m.what, tick: m.tick })),
    relationship: f.relationship.map((r) => ({
      band: r.band, familiarity: r.familiarity, trust: r.trust, affinity: r.affinity, score: r.score
    })),
    personality: f.personality ? {
      traits: [...f.personality.traits],
      values: [...f.personality.values],
      tendencies: [...f.personality.tendencies],
      temperament: f.personality.temperament,
      speechStyle: f.personality.speechStyle,
      coreDrives: [...f.personality.coreDrives],
      coreFears: [...f.personality.coreFears]
    } : null,
    allowed_intents: [...f.allowedIntents],
    allowed_places: [...f.allowedLocations]
  });
}

/**
 * 把一条机会装配成**只读视图**（**同步**、纯读世界）。
 *
 * 取不到合法立足点（NPC 解析不出 / `loc` 为空）⇒ `null` ⇒ **不发请求**
 * （没有上下文就不该有一次调用；也**不记账**，因为调用没有发生）。
 */
export function cognitionViewOf(
  world: WorldState,
  opp: CognitionOpportunity,
  actorAt: string
): CognitionView | null {
  if (!actorAt) return null;
  const def = npcDefOf(world, opp.npcId);
  if (!def) return null;
  const npc = npcViewOf({ key: def.id, name: def.name, tier: def.tier });
  const knownFacts = knownFactsOf(world, opp.npcId, opp.actorId ?? null);
  const memory = memoryViewOf(world, opp.npcId);
  const relationship = relationshipViewOf(world, opp.npcId, opp.actorId);
  const personality = personalityViewOf(world, opp.npcId);
  const allowedIntents = executableIntentTypes();
  const allowedLocations = allowedLocationsFrom(actorAt);
  return Object.freeze({
    kind: 'cognition',
    ruleText: renderCognitionPayload({
      npc, loc: actorAt, condition: opp.condition,
      relatedEventId: opp.relatedEventId, knownFacts, memory, relationship, personality,
      allowedIntents, allowedLocations
    }),
    npc,
    loc: actorAt,
    condition: opp.condition,
    relatedEventId: opp.relatedEventId,
    knownFacts,
    memory,
    relationship,
    personality,
    allowedIntents,
    allowedLocations
  });
}

/* ============================================================================
 * 四、输出校验与 Intent 组装（**纯函数**：不写世界、不碰队列）
 * ========================================================================== */

/** 对端**只允许**给这三个键 —— 多一个键整条拒（见文件头铁律 4） */
export const COGNITION_PROPOSAL_KEYS = ['intentType', 'targetId', 'targetLocation'] as const;

export interface CognitionProposal {
  intentType: NpcIntentType;
  targetId?: string;
  targetLocation?: string;
}

/**
 * 校验对端的**提案**（不是 Intent！）。
 *
 * 三条判据，缺一不可：
 *   ① 是对象、不是数组；
 *   ② **键恰好**在 `COGNITION_PROPOSAL_KEYS` 里（"`reward: 10000`" 死在这里）；
 *   ③ `intentType` 在闭集里**且今天真的有执行器**（执行不了的连提案都不收 ——
 *      免得队列里堆一批"必然被 T-061 拒"的东西）。
 */
export function asCognitionProposal(v: unknown): CognitionProposal | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o)) {
    if (!(COGNITION_PROPOSAL_KEYS as readonly string[]).includes(k)) return null;
  }
  if (!isIntentType(o['intentType'])) return null;
  if (!hasIntentExecutor(o['intentType'])) return null;
  const out: CognitionProposal = { intentType: o['intentType'] };
  if (o['targetId'] !== undefined) {
    if (typeof o['targetId'] !== 'string' || o['targetId'] === '') return null;
    out.targetId = o['targetId'];
  }
  if (o['targetLocation'] !== undefined) {
    if (typeof o['targetLocation'] !== 'string' || o['targetLocation'] === '') return null;
    out.targetLocation = o['targetLocation'];
  }
  return out;
}

/**
 * 从 `AiResult` 里取出**结构化输出**（`unknown`，还没校验）。
 *
 * 两个来源，优先 `json`：
 *   · `json` —— Provider 直接给了结构（`AiResult.json` 的契约就是 `unknown`）；
 *   · 否则把 `text` 当 JSON 解析 —— 当前 `ExternalProvider` 只回 `text`，
 *     而认知的约定就是"回一段 JSON"。解析失败 ⇒ `undefined` ⇒ 整条丢。
 *
 * ⚠️ 它**不校验**：能不能变成领域数据一律看 `asCognitionProposal` + `asNpcIntent`。
 */
export function structuredOfResult(r: AiResult): unknown {
  if (r.json !== undefined && r.json !== null) return r.json;
  if (typeof r.text === 'string' && r.text.trim() !== '') {
    try {
      return JSON.parse(r.text) as unknown;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * ★ **组装一条 NpcIntent**（纯函数：给定机会 + 派发时的位置 + provider 结果）。
 *
 * 三层闸门一次都不过就 `null`：
 *   ① provider 没成功（`ok:false`）⇒ `null`；
 *   ② 输出不是合法的**提案**（`asCognitionProposal`）⇒ `null`；
 *   ③ 组装出来的东西过不了 **T-060 的契约**（`asNpcIntent`）⇒ `null`。
 *
 * ★ 由**规则层**（本函数）写死的字段：`seq` / `basedOnWorldTick` / `validUntilTick` /
 * `confidence` / `reason` / `basedOnFacts` / `prerequisite` —— 对端**一个都碰不到**。
 */
export function intentFromCognition(
  opp: CognitionOpportunity,
  actorAt: string,
  result: AiResult
): NpcIntent | null {
  if (!result.ok) return null;
  const proposal = asCognitionProposal(structuredOfResult(result));
  if (!proposal) return null;

  const pre: Record<string, unknown> = {};
  if (actorAt) pre['actorAt'] = actorAt;
  if (proposal.targetId !== undefined) pre['targetExists'] = true;

  const composed: Record<string, unknown> = {
    /* ★ 序号 = 真实原因事件 id（既有 ID 机制，单调且与网络时序无关） */
    seq: opp.relatedEventId,
    actorId: opp.npcId,
    intentType: proposal.intentType,
    ...(proposal.targetId !== undefined ? { targetId: proposal.targetId } : {}),
    ...(proposal.targetLocation !== undefined ? { targetLocation: proposal.targetLocation } : {}),
    /* `reason` 由**机会**生成（不是 AI 的自由文本）—— 它只进日志与展示，不参与判定 */
    reason: 'cognition:' + opp.condition,
    basedOnFacts: opp.relatedFact ? [factKeyOf(opp.relatedFact)] : [],
    basedOnWorldTick: opp.atTick,
    validUntilTick: opp.atTick + COGNITION_INTENT_VALID_TICKS,
    /* `confidence` = 规则赋值的机会权重（**不是** AI 自报的把握） */
    confidence: opp.weight,
    ...(Object.keys(pre).length ? { prerequisite: pre } : {})
  };
  return asNpcIntent(composed);
}

/* ============================================================================
 * 五、Runner（工厂 —— 状态住在实例里，不是模块单例）
 * ========================================================================== */

function emptyStatus(enabled: boolean, reason: string): CognitionRunnerStatus {
  return {
    enabled, reason, stopped: false,
    inFlight: 0, dispatched: 0, skippedBusy: 0, providerCalls: 0,
    providerFailed: 0, invalidOutput: 0, enqueued: 0, enqueueRejected: 0
  };
}

/**
 * 造一个 runner。
 *
 * ⚠️ **工厂而不是模块单例**：与 T-060 的队列同一条理由 ——
 * 单例会让两个测试世界互相污染，也会让"这一次到底有没有认知在飞"变成一个全局隐式状态。
 * 生产路径上只有一个（`runtime` 持有），调用方各持一份。
 */
export function createCognitionRunner(opts: CognitionRunnerOptions): CognitionRunner {
  const queue = opts.queue;
  const enabled = opts.enabled === true;
  const reason = opts.reason ?? (enabled ? 'enabled' : 'disabled');
  const transport = opts.transport ?? GATEWAY_TRANSPORT;
  const limits = opts.limits ?? DEFAULT_COGNITION_LIMITS;
  const maxInFlight = Math.max(1, Math.trunc(opts.maxInFlight ?? COGNITION_MAX_IN_FLIGHT));
  const stats = emptyStatus(enabled, reason);
  /*
   * ★ **关闭即停用**（单一闸门）：总开关在**构造时**就落成 `stopped`，
   * 于是运行期的判据只有一处 —— `dispatch()` 里的 `if (stats.stopped) return 0;`。
   * 两处各判一次看起来更稳妥，但它会让"AI 关了还在调 Provider"这种坏法
   * **任何单点变异都改不出来**（守卫也就无从证明自己有效）。一条闸门 + 一个起点，更好。
   */
  if (!enabled) stats.stopped = true;

  /** 单条机会的**完整处置**：视图 → 请求 → 组装 → 入队（永不抛、永不 await 世界） */
  async function runOne(world: WorldState, opp: CognitionOpportunity): Promise<void> {
    /* ---- 同步段：所有世界读取都在这里（await 之后一个字节都不读世界）---- */
    const actorAt = world.npc[opp.npcId]?.loc ?? '';
    const view = cognitionViewOf(world, opp, actorAt);
    if (!view) {
      stats.invalidOutput++;
      domainLog('COGNITION_RESULT', { npc: opp.npcId, ok: false, reason: 'no_view' });
      return;
    }
    stats.providerCalls++;
    domainLog('COGNITION_DISPATCH', {
      npc: opp.npcId, condition: opp.condition, cause: opp.relatedEventId
    });

    /* ---- 异步段：只碰 provider 与队列 ---- */
    let result: AiResult;
    try {
      /* 真实网关下错峰等待同拍 npc_dialogue 释放后台槽位，避免同一次交谈自撞 gateway_busy（单测注入的假 transport 不受影响）。 */
      if (transport === GATEWAY_TRANSPORT) {
        await new Promise<void>(resolve => setTimeout(resolve, 40));
        if (stats.stopped) return;
        await waitForLivingWorldAiCapacity(() => !stats.stopped, 4500);
        if (stats.stopped) return;
      }
      result = await transport({ kind: 'cognition', view, budget: aiBudget('heavy') });
    } catch (e) {
      /* 传输层本该永不抛（`requestAi` 的契约），但注入的实现可能抛 ⇒ 兜底，绝不冒泡 */
      stats.providerFailed++;
      domainLog('COGNITION_RESULT', {
        npc: opp.npcId, ok: false,
        reason: e instanceof Error ? e.message : 'transport_threw'
      });
      return;
    }
    if (stats.stopped) return;                    /* ★ 停用后：结果回来也**不入队** */

    if (!result.ok) {
      stats.providerFailed++;
      /* usage(ok:false) 由**网关**记账（`recordUsage`）—— 本模块不重复记一份 */
      domainLog('COGNITION_RESULT', { npc: opp.npcId, ok: false, reason: result.error ?? 'provider_failed' });
      return;
    }

    const intent = intentFromCognition(opp, actorAt, result);
    if (!intent) {
      stats.invalidOutput++;
      domainLog('COGNITION_RESULT', { npc: opp.npcId, ok: true, reason: 'invalid_output' });
      return;
    }

    const outcome = enqueueIntent(queue, intent);
    if (outcome === 'ok') {
      stats.enqueued++;
      domainLog('COGNITION_ENQUEUE', {
        npc: intent.actorId, intentType: intent.intentType, seq: intent.seq, outcome
      });
    } else {
      stats.enqueueRejected++;
      domainLog('COGNITION_ENQUEUE', { npc: intent.actorId, outcome });
    }
  }

  return {
    dispatch(world: WorldState, input: CognitionDispatch): number {
      /*
       * ★ 第 0 行：**已停 ⇒ 不检测、不发请求、不入队、零日志噪音**。
       *
       * "AI 关闭"在构造时就落成了 `stopped = true`（见那里），所以这里**只有一条判据** ——
       * 单一闸门既好读，也让"关了还在调"这种坏法能被一次变异精确地证伪。
       */
      if (stats.stopped) return 0;

      const candidates = detectCognitionOpportunities(world, input.events, input.changes, input.ids);
      const admitted = admitCognitionOpportunities(world, candidates.filter(c =>
        !input.excludedRoots?.some(root => root.npcId === c.npcId && root.eventId === c.relatedEventId)), world.tick, limits);

      let started = 0;
      for (const opp of admitted) {
        if (stats.inFlight >= maxInFlight) {
          /* ★ 并发挡下的**直接丢弃**（不排队、不补跑 —— 与 T-059 的节流同一条口径）。
             注意它可能已经消耗过 T-059 的额度：方向是**少调**，不是多调。 */
          stats.skippedBusy++;
          continue;
        }
        started++;
        stats.dispatched++;
        stats.inFlight++;
        /* fire-and-forget：**不 await**、不返回 promise、不让任何调用方等它 */
        void runOne(world, opp).finally(() => { stats.inFlight--; });
      }
      return started;
    },

    status(): CognitionRunnerStatus {
      return { ...stats };
    },

    stop(): void {
      stats.stopped = true;
      /* ⚠️ 如实说明：这里**不 abort 传输本身**（`requestAi` 没有交回 AbortController），
         在飞请求由网关自己的硬超时给出上界；`stopped` 保证它回来时**不入队**。
         "清理 timer"这一项在本模块是空的 —— 本模块**没有自己的 timer**
         （唯一的定时器在 `ai-gateway.withTimeout`，且它 `unref()` 过）。 */
    }
  };
}

/** 便于装配层写日志/状态的一句话（纯函数） */
export function cognitionStatusLine(s: CognitionRunnerStatus): string {
  return 'cognition ' + (s.enabled ? '已启用' : '未启用') + '（' + s.reason + '）'
    + ' · 派发 ' + s.dispatched + ' · 调用 ' + s.providerCalls + ' · 入队 ' + s.enqueued
    + ' · 失败 ' + s.providerFailed + ' · 非法输出 ' + s.invalidOutput
    + ' · 并发丢弃 ' + s.skippedBusy + ' · 队列拒 ' + s.enqueueRejected;
}
