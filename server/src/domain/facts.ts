/**
 * 统一 Fact / Knowledge 契约与纯函数（M5-C / T-050，架构 §9 + §12）。
 *
 * 依据：架构 §9（知识 / 事实统一体系）· §11（理解能力）· §12（传播）·
 * D-040 C1（命名冲突收口）· M5-C 开工前复核（2026-09-20）· D-057。
 *
 * ## 本模块回答两类**完全不同**的问题
 *
 * ```
 * ① 世界真值   evaluateFact(world, factId)  →  { truth: true | false | 'unknown' }
 *              属于**世界**：不属于任何 NPC、也不属于任何玩家。
 *
 * ② NPC 信念   NpcState.knowledge: NpcKnowledge[]
 *              属于**那一个 NPC**：可以错、可以二手、可以自相矛盾、可以过期。
 * ```
 *
 * ★ 两句话必须一起记住：
 *
 * - **世界知道真相 ≠ NPC 自动知道真相。** `evaluateFact()` 一个字节都不写进
 *   `NpcState.knowledge` —— 知识与真相之间**没有自动通道**，只能经
 *   Observation（T-051）/ Public exposure / Hearsay / Rumor / Inference 这些**正式路径**
 *   产生。有一条定向断言钉着这件事（"世界真值存在不生成任何 NPC 知识"）。
 * - **NPC 相信什么 ≠ 世界是什么。** 全世界都以为商路安全时，`route_unsafe` 照样可以是
 *   `true`；反过来，他坚信"寨主还活着"，而 `bandit_leader_fallen` 已经是 `true`。
 *
 * ## 为什么不建表（D-040 已定，本 TASK 沿用）
 *
 * 事实真值**不存**，它要么在代码里（`canon`）、要么现算（`derived`）、
 * 要么落 `world_meta` 的 `fact:<id>` 键（`stored`，零迁移）。
 * 不引入图数据库 / 向量库 / 消息队列，也不做 holders 索引（单服十个人用不上）。
 *
 * ## 三个"唯一口径"（本模块的全部价值就在这三条）
 *
 * | 口径 | 函数 | 违反它的后果 |
 * |---|---|---|
 * | 坏数据**不能拖垮载入** | `parseKnowledgeColumn` | 一条手改坏的 JSON 让整个 bootstrap 崩 |
 * | 信念取值**必须确定** | `resolveBelief` | "他此刻信什么"依赖数组顺序 ⇒ 两台机器两个答案 |
 * | 知识有界**且淘汰有据** | `capKnowledge` | 重要的知识被 24 条闲聊按 FIFO 挤掉 |
 */
import { parsePledgeArrival } from './pledge-state.ts';
import type {
  FactRef, FactStoredValue, FactValue,
  KnowledgeOrigin, KnowledgeSource, KnowledgeSourceRef, KnowledgeSourceRefKind, KnowledgeTopic,
  NpcKnowledge, NpcKnowledgeView, WorldState
} from './types.ts';
import { KNOWLEDGE_ORIGIN_SOURCES, KNOWLEDGE_SOURCES, KNOWLEDGE_SOURCE_REF_KINDS, KNOWLEDGE_TOPICS } from './types.ts';
import type { FactVisibility } from './data/facts.ts';
import { factDef, isFactId } from './data/facts.ts';
/* ★ PERF-P1：本模块是两个"唯一写入口"的家 ——
   `stored` 世界真值（`fact:<id>`）与 NPC 知识（`world_npcs.knowledge`）。
   两者都必须在**真正写下的那一行**记账：知识是所有下游（Observation / Propagation / Talk）
   的共同收口，漏这一处会让"他学到的事"永不落盘。 */
import { markFactChanged, markNpcChanged } from './persistence-change.ts';

/* ============================================================================
 * 一、世界真值（WorldFact）
 * ========================================================================== */

/**
 * 求一条事实**此刻的世界真值** —— **纯函数**：不改世界、不落库、不产生副作用。
 *
 * ```ts
 * canon   → true（登记过的世界常量本来就是真的）
 * derived → def.derive(world) 现算
 * stored  → world.storedFacts[id]（没记过 ⇒ def.initial，缺省 false）
 * 未登记  → { truth: 'unknown' }   ← **不是 false**
 * ```
 *
 * ## 为什么它**只收两个参数**（这条比看起来重要）
 *
 * 真值取决于"谁在问"的那一刻，它就不再是**世界**事实，而变成了**某人的视角** ——
 * 于是"某玩家满足主线条件吗""某玩家有没有某物""某 NPC 知不知道"这些都会被顺手塞进来，
 * 而它们的家分别是主线状态机 / 背包 / `NpcState.knowledge`（架构 §9 分类表）。
 *
 * 所以签名写死为 `(world, factId)`，并且 `tests/facts.test.ts` 有两条守卫钉着：
 * ① `evaluateFact.length === 2`；② 每个 `FactDef.derive` 的参数个数 ≤ 1
 * （谁多写一个 `player` 参数，两条断言当场变红）。
 *
 * ## 为什么不返回 `since` 给 `derived`
 *
 * "从哪一刻起成立"需要**世界自己记住**那一刻 —— 那是 `stored` 的职责。
 * `derived` 每次现算，没有"历史"，硬造一个 `since` 就是编。
 * 真需要那个时间点时，规则层把派生结果**固化**成 `stored`（`setStoredFact`）。
 */
export function evaluateFact(world: WorldState, factId: string): FactValue {
  const def = factDef(factId);
  if (!def) return { factId, truth: 'unknown' };

  if (def.kind === 'canon') return { factId, truth: true };

  if (def.kind === 'derived') {
    /* 登记为 derived 却没写 derive：宁可答"不知道"，也不猜一个真值 */
    if (typeof def.derive !== 'function') return { factId, truth: 'unknown' };
    return { factId, truth: def.derive(world) === true };
  }

  const stored = world.storedFacts?.[factId];
  if (!stored) return { factId, truth: def.initial ?? false };
  return stored.since === undefined
    ? { factId, truth: stored.truth }
    : { factId, truth: stored.truth, since: stored.since };
}

/** 这条事实的暴露档位（`secret` 的引用必须由消费方**显式检查**） */
export function factVisibilityOf(factId: string): FactVisibility | null {
  return factDef(factId)?.visibility ?? null;
}

/**
 * 写下一条 **`stored`** 世界真值 —— 本 TASK 唯一的真值写入口。
 *
 * 为什么只允许 `stored`：`canon` 的真值写在代码里（改它＝改代码），
 * `derived` 的真值由 `world` 现算 —— 给它们写 KV 就等于**造出第二个真值来源**，
 * 而"一个真值只有一个来源"正是这一层存在的理由。所以那两种 kind 一律返回 `false`。
 *
 * 幂等：同值 + 同刻重复写是 **no-op**（字节不变）。
 * `since` 的语义是"这条真值是**在这一刻**被写下的"。
 *
 * ⚠️ 本 TASK **没有生产写入方** —— 它是读侧契约 + 原语，被测试与将来的
 * "不可逆世界事件"规则消费（D-045 决策二：没有写入方时不写空壳逻辑，
 * 但**原语必须有测试消费**，否则它连"对不对"都不知道）。
 */
export function setStoredFact(
  world: WorldState,
  factId: string,
  truth: boolean,
  tick?: number
): boolean {
  const def = factDef(factId);
  if (!def || def.kind !== 'stored') return false;
  if (typeof truth !== 'boolean') return false;

  const since = typeof tick === 'number' && Number.isInteger(tick) && tick >= 0 ? tick : undefined;
  const prev = world.storedFacts?.[factId];
  if (prev && prev.truth === truth && prev.since === since) return true;

  if (!world.storedFacts) world.storedFacts = {};
  world.storedFacts[factId] = since === undefined ? { truth } : { truth, since };
  markFactChanged(world, factId);            /* ★ PERF-P1：`fact:<id>` 键脏了 */
  return true;
}

/** `stored` 真值 → 文本（`world_meta` 的 `fact:<id>` 存的就是它） */
export function serializeStoredFact(v: FactStoredValue): string {
  return JSON.stringify(v);
}

/** 文本 → `stored` 真值。**坏数据一律 `null`，绝不抛**（同 `parsePersistentDef` 的口径） */
export function parseStoredFact(raw: unknown): FactStoredValue | null {
  if (raw === null || raw === undefined) return null;
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.trim() === '') return null;
    try { parsed = JSON.parse(raw); } catch { return null; }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const o = parsed as Record<string, unknown>;
  if (typeof o['truth'] !== 'boolean') return null;
  const since = o['since'];
  if (since === undefined || since === null) return { truth: o['truth'] };
  if (!isTick(since)) return null;
  return { truth: o['truth'], since };
}

/* ============================================================================
 * 二、FactRef —— 一条事实的引用
 * ========================================================================== */

function isPositiveInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v > 0;
}

function isTick(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

/** 构造一个 **canon** 引用；id 未登记 ⇒ `null`（**闭集**：编不出未登记的事实） */
export function canonRef(factId: string): FactRef | null {
  return isFactId(factId) ? { kind: 'canon', id: factId } : null;
}

/**
 * 构造一个 **event** 引用；不是正整数 ⇒ `null`。
 *
 * ⚠️ 域层只能保证"形状是真实事件 id 该有的样子"：`world_events.id` 从 1 自增。
 * **"这个 id 在库里真的存在"由写入方保证**（它手里有 `appendEventsWithIds` 的返回）。
 * 之所以仍要挡 0 / 负数 / 小数 / 字符串：那些值**不可能**是真实事件 id，
 * 放它们进来就等于允许"编一个 id 冒充事实来源"。
 */
export function eventRef(eventId: number): FactRef | null {
  return isPositiveInt(eventId) ? { kind: 'event', id: eventId } : null;
}

/**
 * 结构化读一个 `FactRef`。**白名单**：只认 `canon` / `event` 两种 kind，
 * 且 `canon` 的 id 必须登记过（删一个 factId 会让存量知识变成非法项 —— 见 `data/facts.ts` 文件头）。
 */
export function asFactRef(v: unknown): FactRef | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const kind = o['kind'];
  const id = o['id'];
  if (kind === 'canon') return typeof id === 'string' && isFactId(id) ? { kind: 'canon', id } : null;
  if (kind === 'event') return isPositiveInt(id) ? { kind: 'event', id } : null;
  return null;
}

/** 引用的**规范化字符串**（排序 / 去重 / tie-break 都用它，别用对象身份） */
export function factRefKey(ref: FactRef): string {
  return ref.kind === 'canon' ? 'canon:' + ref.id : 'event:' + String(ref.id);
}

/** 两个引用指向同一条事实吗 */
export function sameFactRef(a: FactRef, b: FactRef): boolean {
  return factRefKey(a) === factRefKey(b);
}

/* ============================================================================
 * 三、NpcKnowledge —— 一个 NPC 认为世界是什么样
 * ========================================================================== */

/**
 * 每个 NPC 的知识上界（架构 §9 / §12.2）。
 *
 * ★ 淘汰**不是 FIFO**（见 `capKnowledge`）：24 条普通闲聊不该把一条
 * "至亲亡故"挤掉 —— 那会让"他记得什么"取决于"谁先说话"，而不是"什么更重要"。
 */
export const MAX_KNOWLEDGE = 24;

/* ================= ★ T-186 / D-209：NPC 知识的容量分区与印证（AnSen 2026-10-02 同意） =================
 * 实测（隔离库，在线 10 小时）：24 格里 8~17 格是「看见谁干了本职」这类日常，二手消息被挤掉。
 * 于是 NPC 的格子 24 → 30，并且分区：日常见闻至多 6 格、同一句只记最近一次；其余留给有分量的事。
 * 玩家知识（`mainline.ts`）仍是 `MAX_KNOWLEDGE`（24），不受影响。 */

/** NPC 知识上界（AnSen：「NPC 的格子，提升一下到 30 格吧」） */
export const NPC_KNOWLEDGE_MAX = 30;
/** 其中「日常见闻」（出处 `npc_routine`）至多几格 */
export const ROUTINE_KNOWLEDGE_MAX = 6;
/** 二手类来源（会淡忘、可被印证） */
export const HEARSAY_SOURCES: readonly KnowledgeSource[] = ['heard', 'rumor', 'inferred'];
/** 新来源印证一次 +多少可信度 */
export const REINFORCE_STEP = 0.08;
/** 二手消息的可信度封顶（永远低于亲历的 0.9） */
export const HEARSAY_CAP = 0.85;
/** 同一个说法从几个不同的人那里听到过 ⇒ 刻进脑子（不再淡忘） */
export const ENGRAVED_SOURCES = 3;
/** `heardFrom` 最多记几个来源 */
export const HEARD_FROM_MAX = 4;

/** 这一条是不是二手（会淡忘、可被印证） */
export function isHearsay(k: NpcKnowledge): boolean {
  return HEARSAY_SOURCES.includes(k.sourceType);
}

/** 这一条刻进脑子了没有（≥3 个不同来源说过同一句） */
export function isEngraved(k: NpcKnowledge): boolean {
  return (k.heardFrom?.length ?? 0) >= ENGRAVED_SOURCES;
}

/**
 * ★ 知识状态的闭集（**唯一口径** —— `state` 的校验只此一处）。
 *
 *   · `past`      淡了（T-186 / D-209）
 *   · `corrected` 亲眼见到后覆盖了先前听来的说法（T-186）
 *   · `doubted`   存疑 —— 听来的说法被**亲眼见到的相反事实**推翻（T-188：假告示被识破）
 */
export const KNOWLEDGE_STATES = ['past', 'corrected', 'doubted'] as const;

/** `NpcKnowledge` 的键白名单（多带的字段会被丢掉，不许顺着库进世界） */
export const KNOWLEDGE_KEYS = [
  'ref', 'perceived', 'confidence', 'importance', 'sourceType', 'sourceRef',
  'sourceEventId', 'learnedAt', 'learnedLoc', 'ttl', 'origin', 'topic',
  /* ★ T-186 */ 'state', 'heardFrom', 'freshAt'
] as const;

/**
 * ★ **T-092：迁移标记**（`world_meta` 的键）。写入后进入**严格期**（D-115 §3）：
 * 载入时缺 `origin` 的 NPC 知识被拒。判据走存档而不是 env ——
 * "同一个档换个部署方式行为就不同"不许出现。写入方归 T-093。
 *
 * ★ T-093（D-123）：写入点 = **新建世界 / 重置世界**（`runtime`）—— 新代码写不出无 origin 的知识
 * （`learnKnowledge` 缺省拒绝），所以新库一出生就是严格期；旧库不自动迁移，停在过渡期（读侧仍隔离）。
 */
export const KNOWLEDGE_ORIGIN_MIGRATION_KEY = 'migration:knowledge_origin_v1';

/** `asKnowledge` 的可选口径 */
export interface KnowledgeParseOptions {
  /** 严格期：缺 `origin` 即拒（过渡期缺省为 false ⇒ 旧知识原样收下） */
  requireOrigin?: boolean;
  /** ★ T-093：严格期"因缺 origin 被拒"的计数器（调用方给就累加；坏值丢弃不计在内） */
  rejected?: { noOrigin: number };
}

/**
 * `origin` 的结构化读。**有这个键就必须合法**（坏值 ⇒ `null`，整条知识随之作废）——
 * 只有"根本没有这个键"才是旧知识；写坏的 origin 不能冒充旧知识溜过闸门。
 */
function asOrigin(v: unknown): KnowledgeOrigin | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const source = o['source'];
  if (!inClosedSet(KNOWLEDGE_ORIGIN_SOURCES, source)) return null;
  const about = o['aboutPlayer'];
  if (about !== undefined && about !== null && (typeof about !== 'string' || about.trim() === '')) return null;
  if(source==='pledge_arrival'){
    const pledgeArrival=parsePledgeArrival(o.pledgeArrival);
    return typeof about==='string'&&pledgeArrival?{source,aboutPlayer:about,pledgeArrival}:null;
  }
  return typeof about === 'string' ? { source, aboutPlayer: about } : { source };
}

/**
 * ★ **T-092：这条是不是旧知识**（没有 `origin`）。
 *
 * 过渡期里它决定三件事（D-115 §3）：语义读取看不到它 · 维护与淘汰不碰它 · 同键合并不替换它。
 */
export function isLegacyKnowledge(k: NpcKnowledge): boolean {
  return k.origin === undefined;
}

/**
 * 这些来源**必须**能指回一条真实事件（架构 §五的口径机检版）。
 *
 * | sourceType | sourceEventId |
 * |---|---|
 * | `observed` / `heard` / `rumor` | **必须有**（它们都源于"某处真的发生了某件事"） |
 * | `public` / `inferred` | 可以没有（天下皆知 / 从别的知识推出，不存在唯一来源事件） |
 */
export const SOURCES_REQUIRING_EVENT: readonly KnowledgeSource[] = ['observed', 'heard', 'rumor'];

function isUnit(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
}

function inClosedSet<T extends string>(set: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (set as readonly string[]).includes(v);
}

/**
 * `sourceRef` 的结构化读。
 *
 * 规则：`self` = 亲历，**没有**"从谁那儿"（多给的 id 会被丢掉 —— 与白名单同一条口径）；
 * 其余四种**必须**指出目标，否则这条知识**无法追溯**，而"可追溯"正是 provenance 的全部意义。
 */
function asSourceRef(v: unknown): KnowledgeSourceRef | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const kind = o['kind'];
  if (!inClosedSet(KNOWLEDGE_SOURCE_REF_KINDS, kind)) return null;
  const id = o['id'];
  if (kind === 'self') return { kind };
  if (typeof id !== 'string' || id.trim() === '') return null;
  const ref: KnowledgeSourceRef = { kind: kind as KnowledgeSourceRefKind, id };
  if (kind === 'event' && !isPositiveInt(Number(id))) return null;
  return ref;
}

/**
 * 结构化读一条 `NpcKnowledge`。**坏值一律 `null`**（不抛、不许静默改小成合法值）。
 *
 * 校验清单（逐条都有定向断言）：
 *
 * | 判据 | 为什么 |
 * |---|---|
 * | `ref` 合法（`canon` 必须登记过 / `event` 必须正整数） | 引用是知识的**主语**，坏的引用让整条知识无意义 |
 * | `perceived` 非空串 | 他总得"理解到"点什么 |
 * | `confidence` / `importance` ∈ [0,1] 且有限 | NaN / Infinity / 越界**不许**静默进正式知识 |
 * | `sourceType` 闭集 / `sourceRef` 合法 | 随手写一个来源 = provenance 失效 |
 * | `observed`/`heard`/`rumor` 必须有 `sourceEventId` | "有真实来源就必须可追溯" |
 * | `sourceRef.kind === 'event'` 时 id 与 `sourceEventId` 必须一致 | 自相矛盾的 provenance 一定是写错了 |
 * | `learnedAt` 非负整数（世界刻） | TTL 与排序都靠它 |
 * | `ttl` 正整数 | 0 / 负数不是"马上忘"，是写错了（要立刻忘就别写这条） |
 *
 * 返回值是**重建的新对象**（含 `ref` / `sourceRef` 的拷贝）—— 调用方 mutate 它
 * 碰不到世界里那一份（同 `identityOf` / `personalityOf` 的纪律）。
 */
export function asKnowledge(v: unknown, opts: KnowledgeParseOptions = {}): NpcKnowledge | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;

  /* ★ T-092：有 origin 键就必须合法；没有 ⇒ 旧知识（过渡期收下、严格期拒绝） */
  const rawOrigin = o['origin'];
  let origin: KnowledgeOrigin | undefined;
  if (rawOrigin !== undefined && rawOrigin !== null) {
    const parsed = asOrigin(rawOrigin);
    if (!parsed) return null;
    origin = parsed;
  } else if (opts.requireOrigin === true) {
    if (opts.rejected) opts.rejected.noOrigin += 1;
    return null;
  }

  /* ★ T-095：话题是闭集；有这个键就必须合法（坏值 ⇒ 整条作废，不许静默丢掉话题） */
  const rawTopic = o['topic'];
  if (rawTopic !== undefined && rawTopic !== null && !inClosedSet(KNOWLEDGE_TOPICS, rawTopic)) return null;
  const topic = typeof rawTopic === 'string' ? rawTopic as KnowledgeTopic : undefined;

  const ref = asFactRef(o['ref']);
  if (!ref) return null;

  const perceived = o['perceived'];
  if (typeof perceived !== 'string' || perceived.trim() === '') return null;

  const confidence = o['confidence'];
  if (!isUnit(confidence)) return null;
  const importance = o['importance'];
  if (!isUnit(importance)) return null;

  const sourceType = o['sourceType'];
  if (!inClosedSet(KNOWLEDGE_SOURCES, sourceType)) return null;

  const sourceRef = asSourceRef(o['sourceRef']);
  if (!sourceRef) return null;

  const learnedAt = o['learnedAt'];
  if (!isTick(learnedAt)) return null;

  const rawEvent = o['sourceEventId'];
  let sourceEventId: number | undefined;
  if (rawEvent !== undefined && rawEvent !== null) {
    if (!isPositiveInt(rawEvent)) return null;
    if (sourceRef.kind === 'event' && sourceRef.id !== String(rawEvent)) return null;
    sourceEventId = rawEvent;
  }
  if (sourceEventId === undefined && SOURCES_REQUIRING_EVENT.includes(sourceType)) return null;

  const rawLoc = o['learnedLoc'];
  if (rawLoc !== undefined && rawLoc !== null && (typeof rawLoc !== 'string' || rawLoc === '')) return null;

  const rawTtl = o['ttl'];
  let ttl: number | undefined;
  if (rawTtl !== undefined && rawTtl !== null) {
    if (!(typeof rawTtl === 'number' && Number.isInteger(rawTtl) && rawTtl > 0)) return null;
    ttl = rawTtl;
  }

  /* ★ T-186：三个可选字段，有就必须合法（坏值 ⇒ 整条作废，与 ttl / topic 同一条纪律） */
  const rawState = o['state'];
  /* ★ T-188：`doubted`（存疑）与 past / corrected 并列 —— 同 `asKnowledge` 校验，不另开字段 */
  if (rawState !== undefined && rawState !== null && !KNOWLEDGE_STATES.includes(rawState as never)) return null;
  const state = KNOWLEDGE_STATES.includes(rawState as never) ? (rawState as NpcKnowledge['state']) : undefined;
  const rawFrom = o['heardFrom'];
  let heardFrom: string[] | undefined;
  if (rawFrom !== undefined && rawFrom !== null) {
    if (!Array.isArray(rawFrom) || !rawFrom.length || rawFrom.length > HEARD_FROM_MAX
      || rawFrom.some((x) => typeof x !== 'string' || x === '') || new Set(rawFrom).size !== rawFrom.length) return null;
    heardFrom = [...rawFrom] as string[];
  }
  const rawFresh = o['freshAt'];
  if (rawFresh !== undefined && rawFresh !== null && !isTick(rawFresh)) return null;
  const freshAt = isTick(rawFresh) ? rawFresh : undefined;

  return {
    ref: { ...ref },
    perceived,
    confidence,
    importance,
    sourceType,
    sourceRef: { ...sourceRef },
    ...(sourceEventId !== undefined ? { sourceEventId } : {}),
    learnedAt,
    ...(typeof rawLoc === 'string' ? { learnedLoc: rawLoc } : {}),
    ...(ttl !== undefined ? { ttl } : {}),
    ...(origin !== undefined ? { origin: { ...origin } } : {}),
    ...(topic !== undefined ? { topic } : {}),
    ...(state !== undefined ? { state } : {}),
    ...(heardFrom !== undefined ? { heardFrom } : {}),
    ...(freshAt !== undefined ? { freshAt } : {})
  };
}

/** 存储身份：**同 (FactRef, sourceRef) 才算"同一条"**（见下） */
export function knowledgeKey(k: NpcKnowledge): string {
  const sr = k.sourceRef;
  return factRefKey(k.ref) + '|' + sr.kind + ':' + (sr.id ?? '');
}

/**
 * 全序 tie-break 用的键。
 *
 * ★ 它**不表达任何业务偏好** —— 只保证"完全相同情况下的胜者/出局者也唯一"。
 * 用它而不用数组下标，是因为**数组顺序会漂**（乱序插入、库读回来的顺序），
 * 而"他此刻信什么"必须是同一个答案（架构 §12 / 用户 §八）。
 */
function beliefKey(k: NpcKnowledge): string {
  return knowledgeKey(k) + '|' + k.perceived;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 深拷贝一条知识（保证返回值与内部数据不共享引用） */
function cloneKnowledge(k: NpcKnowledge): NpcKnowledge {
  return asKnowledge(k) ?? { ...k, ref: { ...k.ref }, sourceRef: { ...k.sourceRef } };
}

/**
 * 文本 → 知识列表。**两手口径，写死在这里**（用户 §十四 要求"明确唯一口径"）：
 *
 * | 情形 | 处置 |
 * |---|---|
 * | 空串 / NULL / 非数组 / JSON 解析失败 | **整列当成"无知识" ⇒ `[]`** |
 * | 数组里某一条不合契约 | **丢掉那一条，其余照收** |
 * | 条数超上界（手改库 / 旧版本写坏） | 当场按**同一套淘汰规则**收敛到 `MAX_KNOWLEDGE` |
 *
 * ★ 为什么**不是**"整列拒绝"也不是"抛异常"：知识是**可再获得**的（他会再看、再听），
 * 而世界载不进来是不可恢复的。所以坏数据在这里按"少给"处理 ——
 * 与 `world-repo` 的 `parseJson()` / `parsePersistentDef()` 是同一条纪律：
 * **坏数据不能让世界载不进来**。
 */
export function parseKnowledgeColumn(raw: unknown, opts: KnowledgeParseOptions = {}): NpcKnowledge[] {
  if (raw === null || raw === undefined) return [];
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.trim() === '') return [];
    try { parsed = JSON.parse(raw); } catch { return []; }
  }
  if (!Array.isArray(parsed)) return [];
  const out: NpcKnowledge[] = [];
  for (const item of parsed) {
    const k = asKnowledge(item, opts);
    if (k) out.push(k);
  }
  return capNpcKnowledge(out);
}

/**
 * ★ **T-092：NPC 知识的上界收敛**（过渡期口径，D-115 §3）。
 *
 * - **有 origin 的**：走原来的 `capKnowledge`（worst-first 淘汰，≤ `max`）—— 一字未改；
 * - **旧知识（无 origin）**：**冻结** —— 不参与淘汰、不占 `max` 的名额，原样保留到迁移；
 * - 输出仍按规范化键排序（同一集合 ⇒ 同一串字节）。
 *
 * ⚠️ 它**只用于 NPC 知识**：玩家知识（`mainline.ts`）从来没有 origin，
 * 仍然直接用通用的 `capKnowledge` / `recordKnowledge`，行为不变。
 */
export function capNpcKnowledge(
  list: readonly NpcKnowledge[],
  max: number = NPC_KNOWLEDGE_MAX
): NpcKnowledge[] {
  const legacy: NpcKnowledge[] = [];
  const current: NpcKnowledge[] = [];
  for (const k of list) (isLegacyKnowledge(k) ? legacy : current).push(k);
  if (!legacy.length) return partitionNpcKnowledge(current, max);
  /* 旧知识不淘汰 ⇒ 用"不设上界"的同一个函数只做一次规范化排序 */
  return capKnowledge([...legacy, ...partitionNpcKnowledge(current, max)], Number.MAX_SAFE_INTEGER);
}

/**
 * ★ **T-186 / D-209：NPC 知识的分区收敛**（只对带出处的知识；旧知识在上面冻结）。
 *
 * ```
 * ① 日常见闻（出处 npc_routine，未淡）：同一句只留最近一次；再按「最近」留 ROUTINE_KNOWLEDGE_MAX 格
 * ①b 世界日常（出处 world_daily）：同一句只留最近一次 —— 世界日事件是写死的句子，隔几天就作为新事件再发生一次，
 *    不去重的话「赵铁山新打了一批锄头」会占好几格（实测：在线 10 小时占到 16~20 格）
 * ② 仍超上界 ⇒ 先淘汰已淡的（past，旧的先走）
 * ③ 再超 ⇒ 交给通用的 capKnowledge（importance 低的先走 → 旧的先走），一字未改
 * ```
 */
function partitionNpcKnowledge(list: readonly NpcKnowledge[], max: number): NpcKnowledge[] {
  const routine: NpcKnowledge[] = [];
  const other: NpcKnowledge[] = [];
  for (const k of list) (k.origin?.source === 'npc_routine' && k.state !== 'past' ? routine : other).push(k);
  const newestFirst = (a: NpcKnowledge, b: NpcKnowledge): number =>
    b.learnedAt - a.learnedAt || cmp(beliefKey(a), beliefKey(b));
  routine.sort(newestFirst);
  const seen = new Set<string>();
  const keptRoutine: NpcKnowledge[] = [];
  for (const k of routine) {
    /* 去重键带上来源类型：同一句话我亲眼见过、又听人说过 ⇒ 两条都留（亲历不许被后来的听说顶掉） */
    /* 只对**事件**去重（同一句模板隔几天作为新事件再来一次 = 复读）；常识事实（canon）是两件不同的事，不合并 */
    const key = k.ref.kind === 'event' ? k.sourceType + '|' + k.perceived : 'ref|' + beliefKey(k);
    if (seen.has(key)) continue;
    seen.add(key);
    if (keptRoutine.length < ROUTINE_KNOWLEDGE_MAX) keptRoutine.push(k);
  }
  /* ①b 世界日常：同一句只留最近一次（不限格数，靠 7 个世界日后转 past + ② 腾位置） */
  const daily: NpcKnowledge[] = [];
  const nonDaily: NpcKnowledge[] = [];
  for (const k of other) (k.origin?.source === 'world_daily' ? daily : nonDaily).push(k);
  daily.sort(newestFirst);
  const seenDaily = new Set<string>();
  const keptDaily: NpcKnowledge[] = [];
  for (const k of daily) {
    const key = k.ref.kind === 'event' ? k.sourceType + '|' + k.perceived : 'ref|' + beliefKey(k);
    if (seenDaily.has(key)) continue;
    seenDaily.add(key);
    keptDaily.push(k);
  }
  let rest = [...keptRoutine, ...keptDaily, ...nonDaily];
  if (rest.length > max) {
    const past = rest.filter((k) => k.state === 'past')
      .sort((a, b) => a.learnedAt - b.learnedAt || cmp(beliefKey(a), beliefKey(b)));
    const drop = new Set(past.slice(0, rest.length - max));
    rest = rest.filter((k) => !drop.has(k));
  }
  return capKnowledge(rest, max);
}

/**
 * 知识列表 → 文本（`world_npcs.knowledge` 存的就是它）。
 *
 * 空列表 ⇒ **`null`**（写库时写 NULL）：`[]` 与"他什么都不知道"在语义上是同一件事，
 * 而写成空数组会让"没学过"变成"学过但为空"（与 relation / memory 的往返纪律同一条）。
 *
 * 写之前再走一遍 `asKnowledge` + `capKnowledge`（**最后一道闸**）：
 * 调用方（domain 的规则）算错了也不许把非法项 / 超限状态写进库。
 */
export function serializeKnowledge(list: readonly NpcKnowledge[]): string | null {
  const out: NpcKnowledge[] = [];
  for (const item of list) {
    const k = asKnowledge(item);
    if (k) out.push(k);
  }
  if (!out.length) return null;
  /* ★ T-092：旧知识原样保存（不因上界被挤掉）—— 见 `capNpcKnowledge` */
  return JSON.stringify(capNpcKnowledge(out));
}

/**
 * ★ **PERF-P2**：排序用的**装饰项** —— `{ key, item }`（只用于"输出按规范化键重排"那一次）。
 *
 * 为什么要有它（实测归因见 `tools/perf-p2/reqpath-bench.mts`）：
 * `beliefKey()` 是**纯函数**，而原实现把它放在排序比较器里 —— 同一条在一次排序里
 * 会被重算 O(log K) 次，**每次都要新建两个 ~80 字符的字符串**。
 * 500 NPC × 每条 world 事件一次写入时，那一段就是整条 Observation 路径最大的开销
 * （CPU profile self-time：`cmp` 41.9% / `asKnowledge` 16.0% / `recordKnowledge` 14.0% /
 * `capKnowledge` 7.8% / GC 3.8%；`deriveObservation` 本体只有 0.5%）。
 *
 * ⚠️ **比较器取的值与稳定排序一字未改**（同一个键、同一个 `Array.prototype.sort`），
 * 所以"谁出局"与"输出顺序"逐字节相同 —— 由 `tests/facts.test.ts` 的 ㉖~㉙
 * （含"输入顺序颠倒 ⇒ 结果逐字节相同"）与 `tests/perf-observation.test.ts` 的
 * 逐字节等价守卫钉着。
 */
interface KeyedKnowledge {
  /** 预先算好的 `beliefKey`（排序全程复用它，不再在比较器里现算） */
  key: string;
  item: NpcKnowledge;
}

/**
 * 收敛到上界（架构 §9「每 NPC ≤ 24」）。
 *
 * ## 淘汰顺序（**worst-first**，不是 FIFO）
 *
 * ```
 * ① importance 最低的先出局   —— 不重要的事先忘
 * ② 同 importance ⇒ learnedAt 最旧的先出局
 * ③ 再相同 ⇒ 规范化键（beliefKey）最小的先出局 —— 稳定 tie-break，与插入顺序无关
 * ```
 *
 * ★ 输出**按规范化键排序**，于是"同一个知识集合"永远序列化成**同一串字节**
 * —— 否则同一份集合在两台机器上会写出不同的 JSON，而
 * "不同插入顺序 ⇒ 同一结果"这件事就只在内存里成立、一落库就失效。
 *
 * ## ★ PERF-P2：把"每个比较各算两次键"换成"每条算一次键"
 *
 * 排序键、比较顺序、稳定性、两次排序的先后**全部原样**，只有键的**计算次数**变了：
 *
 * | 处 | before | after |
 * |---|---|---|
 * | 淘汰那一趟（worst-first） | 每次比较现算 2 个 `beliefKey`（≈ O(K log K) 个） | 排序前**每条算一次**，比较器只读下标数组 |
 * | 输出那一趟（按规范化键重排） | 同上 | 排序前**每条算一次**（与上一条一样，仍只认 `NpcKnowledge`） |
 *
 * 实测（500 NPC × 24 条知识，同一比较器）：**52.8 ms → 17.8 ms / 轮（2.97×）**。
 *
 * ⚠️ **淘汰那一趟排的是"下标排列"，不是包装对象** —— `byWorstFirst` 因此仍然是
 * `NpcKnowledge[]`（与历史实现**同一个形状**）。这不是风格问题：
 * `tools/probe-t050-guard.cjs` 的 M6（"改回 FIFO"）正是替换下面那一行，
 * 若它拿到的是包装对象而不是知识本身，那处变异就会从"被守卫判错"退化成
 * "整批测试加载失败"（实测踩过），历史守卫会因此**假红**。
 *
 * 纯函数：不改入参、返回新数组。
 */
export function capKnowledge(
  list: readonly NpcKnowledge[],
  max: number = MAX_KNOWLEDGE
): NpcKnowledge[] {
  const limit = Number.isInteger(max) && max >= 0 ? max : MAX_KNOWLEDGE;
  const n = list.length;
  /*
   * 规范化键**每条只算一次**（原实现放在比较器里 ⇒ 同一条会被重算 O(log K) 次）。
   *
   * ⚠️ 一律用 `push` 建数组、**不用 `new Array(n)` 再按下标填**：后者在 V8 里是
   * HOLEY 数组，逐元素读取会走慢路径（实测：这一处差别就让 500 NPC 的一次
   * world 事件从 ~49 ms 涨到 ~63 ms）。
   */
  const keys: string[] = [];
  for (const item of list) keys.push(beliefKey(item));
  /* 淘汰那一趟：排**下标**（比较器只做数组取值，不再构造字符串） */
  const order: number[] = [];
  for (let i = 0; i < n; i++) order.push(i);
  order.sort(
    (x, y) => list[x]!.importance - list[y]!.importance
      || list[x]!.learnedAt - list[y]!.learnedAt
      || cmp(keys[x]!, keys[y]!)
  );
  const byWorstFirst: NpcKnowledge[] = [];
  for (let i = 0; i < n; i++) byWorstFirst.push(list[order[i]!]!);
  const kept = byWorstFirst.length > limit ? byWorstFirst.slice(byWorstFirst.length - limit) : byWorstFirst;
  /* 输出那一趟：按规范化键重排（同一个知识集合 ⇒ 同一串字节） */
  const sorted: KeyedKnowledge[] = [];
  for (const item of kept) sorted.push({ key: beliefKey(item), item });
  sorted.sort((a, b) => cmp(a.key, b.key));
  return sorted.map((x) => x.item);
}

/**
 * 记下一条知识 —— **Knowledge 的唯一合并/写入规则**。
 *
 * ## 合并身份是 `(FactRef, sourceRef)`，**不是** `FactRef`
 *
 * 架构 §12 / 用户 §七 要求"同一事实的多条冲突信息**并存不覆盖**"（王掌柜说在东官道、
 * 茶博士说已经撤了）。所以：
 *
 * | 情况 | 处置 |
 * |---|---|
 * | 同 `(FactRef, sourceRef)` 已有 | **替换那一条**（同一来源的新消息 = 更新，只更新取值） |
 * | 同 `FactRef`、不同 `sourceRef` | **并存**（这就是"两个说法"本身） |
 *
 * ⚠️ 这里与 T-051 的验收原文（"同一 `(npcId, FactRef)` 复用一条"）**有意不同**：
 * 按那个口径，茶博士的说法会**覆盖**王掌柜的说法 —— 与 §七 直接矛盾。
 * 以 §七 为准（见 D-057 决策五）。
 *
 * 坏输入 ⇒ 列表**原样**返回（只是仍会收敛到上界），绝不半吞半吐。
 */
export function recordKnowledge(
  list: readonly NpcKnowledge[],
  item: unknown,
  max: number = MAX_KNOWLEDGE
): NpcKnowledge[] {
  const k = asKnowledge(item);
  if (!k) return capKnowledge(list, max);
  const key = knowledgeKey(k);
  const out: NpcKnowledge[] = [];
  for (const x of list) {
    const xk = asKnowledge(x);
    if (xk && knowledgeKey(xk) === key) continue;
    out.push(x);
  }
  out.push(k);
  return capKnowledge(out, max);
}

/**
 * **唯一的实际写入入口** —— 让某个 NPC "知道"一件事。
 *
 * 谁调：**T-051** 的 Observation（它决定"谁在什么条件下学到什么"）。
 * 本函数只负责"记下来"，**不判断该不该学** —— 那是 Observation 的职责。
 *
 * 它**只碰 `knowledge` 一个字段**：不产出事件、不消耗随机数、不写 `memory`、
 * 不改世界真值（`storedFacts`）、不动 NPC 的位置与档位。
 * 这三条"不"各有一条定向断言（知识 ≠ 记忆 ≠ 真相）。
 */
export function learnKnowledge(
  world: WorldState,
  npcId: string,
  item: unknown,
  max: number = NPC_KNOWLEDGE_MAX
): boolean {
  const st = world.npc[npcId];
  if (!st) return false;
  /* ★ T-092：NPC 的新知识**必须**带出处 —— 这是"缺省拒绝"在写入口上的结构性落点：
     感知闸门与传播都会带上它；什么都不带的写入（玩家原话、AI 文本……）到这里就停。 */
  const k = asKnowledge(item, { requireOrigin: true });
  if (!k) return false;
  /* ★ T-092：旧知识冻结（不被同键替换、不被淘汰），新知识照旧合并与收敛 */
  const legacy: NpcKnowledge[] = [];
  const current: NpcKnowledge[] = [];
  for (const x of st.knowledge ?? []) (isLegacyKnowledge(x) ? legacy : current).push(x);
  /* ★ T-186：先按「印证 / 纠正 / 同源更新 / 并存」并进去，再按分区收敛 */
  const merged = capNpcKnowledge(mergeIncoming(current, k), max);
  st.knowledge = legacy.length ? capNpcKnowledge([...legacy, ...merged], max) : merged;
  /* ★ PERF-P1：知识在 `world_npcs` 里是**同一个 blob** 的一部分 ⇒ 这个 NPC 整行脏了。
     这里是 Observation / Propagation / Talk 的共同下游，所以这一行覆盖了全部"学到东西"的路径。 */
  markNpcChanged(world, npcId);
  return true;
}

/**
 * ★ **T-186 / D-209：一条新知识怎么并进去**（只对带出处的知识；纯函数，返回新数组，不收敛上界）。
 *
 * | 来的是 | 手里已有同一件事（同 FactRef） | 处置 |
 * |---|---|---|
 * | **heard**（X 亲眼见、直接告诉他），**同一个说法** | heard，且 X 还没说过 | **印证**：并成一条，可信度 +0.08（封顶 0.85）、记下 X、重新计时；淡了的醒过来 |
 * | rumor / inferred（转述） | — | **不印证**（转述者可能同出一源）；原规则 |
 * | 二手，同一个说法 | X 已经说过 | 原规则（同 `(FactRef, sourceRef)` 替换；判据 7 本来就挡住了同源重复） |
 * | 二手，**不同说法** | — | 并存（两个说法本身，D-057） |
 * | 亲历（自己看见） | 二手版本 | **纠正**：亲历这一条标 `corrected`；二手说法**保留**（D-057 并存，信哪条由 `resolveBelief` 定） |
 * | 其余 | — | 原规则（同 `(FactRef, sourceRef)` 替换，否则并存） |
 */
function mergeIncoming(list: readonly NpcKnowledge[], k: NpcKnowledge): NpcKnowledge[] {
  const fk = factRefKey(k.ref);
  /* ★ 只有 heard（来源本人亲眼看见、直接告诉他）才算独立印证：两个各自亲眼看见的人分别说 = 真印证；
     rumor / inferred 是转述，两个转述者很可能出自同一个源头 —— 不印证（否则就是「越传越可信」，用户 §十） */
  if (k.sourceType === 'heard' && k.sourceRef.kind === 'npc' && typeof k.sourceRef.id === 'string') {
    const from: string = k.sourceRef.id;
    const idx = list.findIndex((x) => !isLegacyKnowledge(x) && x.sourceType === k.sourceType && factRefKey(x.ref) === fk
      && x.perceived === k.perceived && x.sourceRef.kind === 'npc');
    if (idx >= 0) {
      const x = list[idx]!;
      const first = x.sourceRef.kind === 'npc' ? (x.sourceRef.id ?? '') : '';
      const sources = x.heardFrom ?? (first ? [first] : []);
      if (!sources.includes(from)) {
        const heardFrom = [...sources, from].slice(-HEARD_FROM_MAX);
        const confidence = Math.round(Math.min(HEARSAY_CAP, Math.max(x.confidence, k.confidence) + REINFORCE_STEP) * 1e4) / 1e4;
        const next: NpcKnowledge = {
          ...x, confidence, importance: Math.max(x.importance, k.importance), heardFrom,
          freshAt: Math.max(k.learnedAt, x.freshAt ?? x.learnedAt)
        };
        delete next.state;                                 /* 淡了的醒过来 */
        delete next.ttl;                                   /* 印证过的消息不再按旧 ttl 到期 */
        return list.map((y, i) => (i === idx ? next : y));
      }
    }
  }
  /* 亲历纠正：**不删**先前听来的说法（D-057：两种说法并存；`resolveBelief` 本来就让亲见的 0.9 胜出），
     只给亲历这一条打上 corrected —— 「我亲眼见了，跟听说的不一样」这件事本身留着（交情 / 信任以后用得上） */
  if (k.sourceType === 'observed' && k.sourceRef.kind === 'self'
    && list.some((x) => !isLegacyKnowledge(x) && isHearsay(x) && factRefKey(x.ref) === fk)) {
    return recordKnowledge(list, { ...k, state: 'corrected' }, Number.MAX_SAFE_INTEGER);
  }
  return recordKnowledge(list, k, Number.MAX_SAFE_INTEGER);
}

/**
 * **读**一个 NPC 的知识（只读视图）—— 业务层的唯一入口。
 *
 * ★ 返回**只读视图**，且是**拷贝**：调用方 mutate 它既改不到世界状态，
 * 也改不到别处。这一条对 M5-F / M5-E 尤其重要 ——
 * 未来的 `CognitionView` / `quest_proposal` 上下文**只能**接收这个形状
 * （`NpcKnowledgeView[]`），**不许**把 `FactRegistry` / `evaluateFact()` /
 * 整个世界的事实表交给 AI：那不是"上下文丰富"，那是**上帝视角**（铁律 8）。
 */
export function knowledgeOf(world: WorldState, npcId: string): readonly NpcKnowledgeView[] {
  const list = world.npc[npcId]?.knowledge;
  if (!Array.isArray(list) || !list.length) return [];
  const out: NpcKnowledgeView[] = [];
  for (const raw of list) {
    /* ★ T-092：语义读取**只认带出处的**（D-115 §3）—— 旧知识在迁移前对传播、
       任务校验（`npcKnowsFact`）、升格判据（`key_knowledge`）与 AI 一律不可见。 */
    const k = asKnowledge(raw, { requireOrigin: true });
    /* ★ T-186：已经淡了的（past）不再影响任何决定 —— 不外传、不进 AI 视图、不算「知道」 */
    if (k && k.state !== 'past') out.push(Object.freeze(k) as NpcKnowledgeView);
  }
  return Object.freeze(out);
}

/**
 * ★★ **T-092：AI 载荷的唯一读口** —— 这个 NPC 的知识里，**这位查看者**能被 AI 看到的那些。
 *
 * ```
 * 旧知识（无 origin）            ⇒ 不给（knowledgeOf 已滤掉）
 * origin.aboutPlayer 缺省         ⇒ 给（与任何玩家无关的公开事）
 * origin.aboutPlayer === viewer   ⇒ 给（他自己的事迹）
 * 其余                            ⇒ 不给（别人的事迹：要等有第三人称摘要再放开）
 * ```
 *
 * `viewerId` 为 `null`（例如认知机会没有 actor）⇒ 只给与玩家无关的那些。
 * `game/` 层的三条 AI 链路（自由对话 / Ambient / 认知）**只许**经这里读 NPC 知识（有源码守卫）。
 */
export function knowledgeVisibleTo(
  world: WorldState,
  npcId: string,
  viewerId: string | null
): NpcKnowledgeView[] {
  const out: NpcKnowledgeView[] = [];
  for (const k of knowledgeOf(world, npcId)) {
    const about = k.origin?.aboutPlayer;
    if (about !== undefined && about !== viewerId) continue;
    out.push(k);
  }
  return out;
}

/**
 * **当前的信念取值规则** —— 同一条 `FactRef` 上多条知识并存时，"他此刻更信哪一条"。
 *
 * ```
 * ① confidence 高者胜
 * ② 同时 ⇒ learnedAt 新者胜（后来听到的更算数）
 * ③ 同时 ⇒ sourceEventId 高者胜（有真实事件凭据的比没凭据的可信）
 * ④ 同时 ⇒ 规范化键最小者胜（**稳定 tie-break**，与数组/对象插入顺序无关）
 * ```
 *
 * ★ 它**不删除**任何一条冲突知识：这是"读取时的取舍"，不是"写入时的覆盖"。
 * 一旦把败者也删掉，将来环境变了（新消息进来、或者败者那条被证明是对的）
 * 就再也回不去 —— 而"允许自相矛盾"正是这一层的设计目的。
 *
 * ★ 返回的是**拷贝**，且**与 TTL 无关**：过期是 `pruneExpiredKnowledge` 的事，
 * 需要"只算还没忘的"就先把列表过一遍 prune（两件事分开，各有各的断言）。
 */
export function resolveBelief(list: readonly NpcKnowledge[], ref: FactRef): NpcKnowledge | null {
  const cands: NpcKnowledge[] = [];
  for (const k of list) {
    const r = asFactRef((k as { ref?: unknown }).ref);
    if (r && sameFactRef(r, ref)) cands.push(k);
  }
  if (!cands.length) return null;
  cands.sort(
    (a, b) =>
      b.confidence - a.confidence
      || b.learnedAt - a.learnedAt
      || (b.sourceEventId ?? -1) - (a.sourceEventId ?? -1)
      || cmp(beliefKey(a), beliefKey(b))
  );
  return cloneKnowledge(cands[0]!);
}

/**
 * 这条知识**过期了吗**。
 *
 * ## 边界（写死，不留"大概吧"）
 *
 * ```
 * 到期刻 = learnedAt + ttl          ← 从这一 tick 起**已经失效**（含该刻）
 * 即：nowTick - learnedAt >= ttl
 * ```
 *
 * 为什么是 `>=` 而不是 `>`：`ttl` 的语义是"还能记几刻"。记 24 刻 ⇒
 * 第 1~24 刻还在，第 25 刻（`learnedAt + 24`）就该忘。
 * （与 T-073 的 transient TTL 取 `>` 不同，是**有意**的：那个判据是
 * "活过 N 刻才算超期"，且它保守不回收 —— 两个语义不同，各有各的断言钉着。）
 *
 * ⚠️ 它是 **Knowledge 的寿命，不是事实的寿命**：知识过期时
 * `evaluateFact()` 的真值一个字节都不变。本函数也**绝不**去改世界真值。
 */
export function isKnowledgeExpired(k: NpcKnowledge, nowTick: number): boolean {
  if (typeof k.ttl !== 'number' || !Number.isFinite(k.ttl)) return false;
  if (!Number.isFinite(nowTick)) return false;
  return nowTick - k.learnedAt >= k.ttl;
}

/** 忘掉到期的知识（纯函数，返回新数组；顺序保持 —— 它是个 filter，不做重排） */
export function pruneExpiredKnowledge(
  list: readonly NpcKnowledge[],
  nowTick: number
): NpcKnowledge[] {
  return list.filter((k) => !isKnowledgeExpired(k, nowTick));
}

/**
 * `sourceRef.kind === 'event'` 时，把它指的事件 id 取出来（校验一致性用）。
 * 取不到 ⇒ `null`（这条知识的来源不是一个事件）。
 */
export function sourceEventIdOf(k: NpcKnowledge): number | null {
  return k.sourceRef.kind === 'event' ? Number(k.sourceRef.id) : null;
}
