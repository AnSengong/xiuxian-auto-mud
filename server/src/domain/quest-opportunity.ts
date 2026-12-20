/**
 * QuestOpportunity —— **「世界长出来的任务需求」信号**（M5-D / T-058）。
 *
 * 依据：`docs/DYNAMIC_WORLD_NPC_INTELLIGENCE_ARCHITECTURE.md` **§19.0**（最小契约）·
 * `TASKS.yaml` 的 T-058 · 上游 T-056（World Evolution）/ T-057（LOD）。
 *
 * ============================================================================
 * 一、它是什么、它**不是**什么（先写死边界，再谈实现）
 * ============================================================================
 *
 * ```
 * ✅ 是：一条**受限、结构化**的信号 —— 「某处出现了一个值得做点什么的处境」
 * ❌ 不是：Quest / QuestProposal / 目标 / 奖励 / 文本 / AI 提案
 * ❌ 不是：Event —— 不落 world_events、不占权威 id、不进 Observation / Promotion / Evolution
 * ❌ 不是：世界真值 —— 它存在与否**不改变** Fact / Knowledge / Memory / Relation
 * ```
 *
 * 三条**结构性**保证（各有定向断言钉着）：
 *
 * | # | 保证 | 怎么保证（不是靠注释） |
 * |---|---|---|
 * | 1 | 检测**纯读** | `detectQuestOpportunities()` 只读 `(world, batch, changes)`，返回 drafts；写世界的只有 `applyQuestOpportunities()` 一处 |
 * | 2 | 机会**不改世界真值** | 本模块只写 `WorldState.questOpportunities` / `opportunityLedger` 两个**新字段**；源码守卫断言它不 import / 不调用 knowledge·memory·relation·promotion 的写入口 |
 * | 3 | 机会**不产事件** | 没有 `events.push`，也没有 `GameEvent` 构造 —— 于是"机会存在"不可能顺着 Event 流回灌 Observation / Promotion / Evolution |
 *
 * ============================================================================
 * 二、判据表（**唯一口径**，改任何一条都要有定向测试跟着改）
 * ============================================================================
 *
 * | 项 | 口径 |
 * |---|---|
 * | `relatedEventId` | **必须是真实正整数**；批内事件还必须**在本批 id 表里**（指不回去就不发） |
 * | `key` | `kind \| 规范 FactRef（无则真实 EventRef） \| issuer`，**绝不用 text 构造** |
 * | TTL | `TTL_TICKS = 24`；`now >= expiresAt` 即失效（含该刻） |
 * | 冷却 | `COOLDOWN_TICKS = 12`，从**上次被接纳**的世界刻起算 |
 * | 队列上界 | 全局 `MAX_TOTAL = 64`、单来源 NPC `MAX_PER_NPC = 4`；满额**确定性拒绝**（不驱逐现存项来绕过冷却） |
 * | 去重账本 | 至多 `MAX_DEDUPE_LEDGER = 128` 个**仍有效**键（`now - lastAccepted < TTL`），到期清理；满额**拒绝新键** |
 * | 同键已在队列 | **不重复、不刷新 TTL** |
 * | 批内接纳顺序 | `importance↓ → createdAt↑ → key↑`（全序，确定） |
 * | 无因果变化 | **0 条**（`events=[]` 但传播学到新知识 ⇒ 仍可产生，见 §四） |
 *
 * ============================================================================
 * 三、`changes` 从哪来（不重读最终快照猜"刚变过"）
 * ============================================================================
 *
 * 架构 §19.0 明令：**不许靠"保存时重读世界、和上一版 diff"来猜刚发生了什么**。
 * 所以本模块的输入分两半，各自都有**真实的结构化来源**：
 *
 * | 来源 | 由谁观测 | 落在 `changes` 的哪一项 |
 * |---|---|---|
 * | 世界变量**跨档** | 本批事件的 `worldEvolution.transition`（T-056 产出） | `thresholds` |
 * | 势力 / 地区状态变化 | 本批事件的 `worldEvolution.delta`（触到势力量的那些规则事件） | `factions` |
 * | NPC Knowledge 变化 | **T-055 传播命中**（`tickClock` 里 `propagateKnowledge` 的战报） | `knowledge` |
 * | 关系跨档 | 运行时在 `deriveRelations` **前后**各取一次 `|score|`（唯一阈值常量 `PROMOTE_RELATION_SCORE`） | `relationBands` |
 *
 * ★ 前三项都是**别人交回来的事实**，第四项是**同一次派生前后各取一次读数** ——
 * 两者都不是"重读末态猜过去"，也没有第二套判据（阈值常量只有一处）。
 *
 * ============================================================================
 * 四、`events = []` 但传播学到新知识 —— 为什么必须能产出
 * ============================================================================
 *
 * T-055 的传播挂在 `tickClock`（**逐 tick**），而世界时钟那一轮的 evolve 事件列表
 * **可以是空的**（与 T-074 踩过的那个漏接是同一个形状）。所以：
 *   · 传播命中**不经过事件** ⇒ 检测必须在"空批"那一支照跑；
 *   · 命中里带着**原始** `sourceEventId`（真实历史事件 id）⇒ 信号照旧指得回去。
 *
 * ============================================================================
 * 五、绝不做（out_of_scope，见 TASKS.yaml 的 T-058）
 * ============================================================================
 *
 * - ❌ 不生成任何任务文本 / Quest / QuestProposal / Reward / Mainline Bridge（归 M5-F）。
 * - ❌ 不建牌组引擎 / 不接 AI / 不调 LLM（本文件连 `ai.ts` 都不 import）。
 * - ❌ 不反写 Fact / Knowledge / Memory / Relation / Promotion。
 * - ❌ **不作为 simulation wake 依据**（`lod.ts` 不读本模块）。
 * - ❌ 不做"Goal 受阻"那一类 —— 今天没有 Goal 状态机（架构 §19.0）。
 */
import type {
  FactRef, GameEvent, QuestOpportunity, QuestOpportunityKind, WorldState, WorldVarKey
} from './types.ts';
import { factRefKey } from './facts.ts';
/* ★ T-096：进行中的世界事件是一类持续的机会信号（纯读记录） */
import { INCIDENT_KINDS } from './types.ts';
import { activeIncident } from './incident.ts';
import { INCIDENTS } from './data/incidents.ts';
/* ★ **阈值只有一个来源**：关系跨档的判据沿用 T-049 / T-074 的那一条常量，
   绝不在这里另编一个 4（"第二套判据"正是本仓库反复禁止的坏法）。 */
import { PROMOTE_RELATION_SCORE } from './npc-promotion.ts';
import type { PropagationHit } from './propagation.ts';

/* ============================================================================
 * 一、常量（**只写在这里一处**）
 * ========================================================================== */

/** 机会的寿命（世界刻）。与 `PROPAGATION_TTL_TICKS` 同一个量级 = 2 个世界日 */
export const OPPORTUNITY_TTL_TICKS = 24;

/** 同键冷却（世界刻）：从**上次被接纳**起算（架构 §19.0「cooldown=12 tick」） */
export const OPPORTUNITY_COOLDOWN_TICKS = 12;

/** 全局队列上界（架构 §19.0「全局最多 64」） */
export const MAX_OPPORTUNITIES = 64;

/** 单个来源 NPC 的队列上界（架构 §19.0「单 NPC 最多 4」） */
export const MAX_OPPORTUNITIES_PER_NPC = 4;

/** 去重账本上界（架构 §19.0「去重账本最多 128 个仍有效键」） */
export const MAX_DEDUPE_LEDGER = 128;

/**
 * 世界级机会（没有 `sourceNpcId`）的 issuer 名。
 * ★ 它是 key 的组成部分，**不是** `sourceNpcId` —— 世界级机会不该凭空多出一个"来源人"。
 */
export const WORLD_ISSUER = 'WORLD';

/**
 * T-056 的档位名里，**哪些算"危机档"**（跨进它 = 高重要度）。
 *
 * 取值逐字来自 `world-evolution.ts` 的 `BAND_SPECS`（`shortage` / `low` / `unsafe` /
 * `poor` / `high` / `thin` / `weak`），**不是**解析事件文案。
 */
export const CRISIS_BANDS: readonly string[] = [
  'shortage', 'low', 'unsafe', 'poor', 'high', 'thin', 'weak'
];

/** 跨档的规则赋值：跨进危机档 ⇒ 0.9；离开 / 进入常态或向好档 ⇒ 0.5 */
export const IMPORTANCE_THRESHOLD_CRISIS = 0.9;
export const IMPORTANCE_THRESHOLD_OTHER = 0.5;

/** 势力 / 地区状态变化（T-056 周期规则改了势力量） */
export const IMPORTANCE_FACTION_CHANGED = 0.7;

/** 关系跨档 */
export const IMPORTANCE_RELATION_BAND = 0.6;

/** ★ T-096：有唯一结局的世界事件正在进行（发现者手上的一桩委托）—— 比跨档轻、比关系跨档重 */
export const IMPORTANCE_INCIDENT = 0.8;

/* ============================================================================
 * 二、输入契约（`changes` 的形状由本文件定义 —— 唯一的形状来源）
 * ========================================================================== */

/** 「本批已落库的事件 + 它们的真实 id 表」——与 `persistBatch` 手里的那两样完全一致 */
export interface CommittedBatch {
  events: readonly GameEvent[];
  ids: readonly number[];
}

/** 一条**世界变量跨档**（来源：本批 `world.threshold` 事件） */
export interface ThresholdChange {
  location: string;
  eventId: number;
  key: WorldVarKey;
  /** 跨进的那个档位名（闭集来自 `world-evolution.BAND_SPECS`） */
  toBand: string;
}

/** 一条**势力 / 地区状态变化**（来源：本批触到势力量的 `worldEvolution` 规则事件） */
export interface FactionChange {
  location: string;
  eventId: number;
  vars: readonly WorldVarKey[];
}

/** 一条**关系跨档**（来源：`deriveRelations` 前后各取一次 `score`） */
export interface RelationBandChange {
  npcId: string;
  playerId: string;
  /** 造成这次变化的那条**真实**事件 id（`world_events` 主键） */
  eventId: number;
  before: number;
  after: number;
}

/**
 * **本轮真实变化集合**（架构 §19.0 的 `changes`）。
 *
 * 四类来源各自独立、**都带真实事件 id 或真实观测**；没有任何一项是"猜"出来的。
 */
export interface OpportunityChangeSet {
  thresholds: readonly ThresholdChange[];
  factions: readonly FactionChange[];
  knowledge: readonly PropagationHit[];
  relationBands: readonly RelationBandChange[];
}

/** 空变化集（"这一轮什么都没发生"）—— 检测它必须产出 **0 条** */
export function emptyOpportunityChanges(): OpportunityChangeSet {
  return { thresholds: [], factions: [], knowledge: [], relationBands: [] };
}

/**
 * ★ **T-055 传播命中的批内暂存**（模块内存，**不进 `WorldState`**）。
 *
 * 为什么需要它：`propagateKnowledge` 挂在 `tickClock`，它的战报由 `world-tick` 拿到
 * ——而 `persistBatch`（本模块的挂载点）在另一层。两者之间的传递只有两条路：
 *   ① 让 `tickClock` 把战报写进世界 —— **禁止**（世界快照会被诊断数据污染）；
 *   ② 一个**按世界对象隔离**的暂存区，由编排层"取走即清" —— 就是这里。
 *
 * 与 `lod.SCHEDULES` / `persistence-change` 是同一条纪律：`WeakMap`、不进快照、
 * 不参与 parity。`takeXxx` 是**消费**语义（取走即清），所以同一批不会被检测两次。
 */
const PENDING_PROPAGATION = new WeakMap<WorldState, PropagationHit[]>();

/** 编排层（`world-tick.tickClock`）把本轮传播命中交回来 */
export function recordPropagationHits(world: WorldState, hits: readonly PropagationHit[]): void {
  if (!hits.length) return;
  const cur = PENDING_PROPAGATION.get(world);
  if (cur) cur.push(...hits);
  else PENDING_PROPAGATION.set(world, [...hits]);
}

/** 检测前**取走**暂存的传播命中（取走即清；没有则空数组） */
export function takePropagationHits(world: WorldState): PropagationHit[] {
  const hits = PENDING_PROPAGATION.get(world);
  if (!hits) return [];
  PENDING_PROPAGATION.delete(world);
  return hits;
}

/* ============================================================================
 * 三、形状校验与稳定键
 * ========================================================================== */

function isPositiveInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v > 0;
}

function isUnit(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
}

function tickOf(world: WorldState): number {
  const t = world.tick;
  return typeof t === 'number' && Number.isFinite(t) ? Math.trunc(t) : 0;
}

/** 这条 kind 是不是闭集里的取值 */
export function isOpportunityKind(v: unknown): v is QuestOpportunityKind {
  return v === 'knowledge_changed' || v === 'world_threshold'
    || v === 'faction_changed' || v === 'relation_band' || v === 'incident';
}

/**
 * **规范化稳定键**：`kind | 规范 FactRef（无则真实 EventRef） | issuer`。
 *
 * ⚠️ 三条不许改：① 分隔符是 ASCII 且不会出现在 `factRefKey` 里；
 * ② **无 fact 时用真实 event id**（不编事实）；③ **绝不出现 `text`**。
 */
export function opportunityKeyOf(
  kind: QuestOpportunityKind,
  ref: FactRef | undefined,
  relatedEventId: number,
  issuer: string
): string {
  const core = ref ? factRefKey(ref) : 'event:' + String(relatedEventId);
  return kind + '|' + core + '|' + (issuer || WORLD_ISSUER);
}

/**
 * 逐项校验**一条机会**（读侧最后一道闸）。
 *
 * 与 `asKnowledge` / `parseMemoryColumn` 同一条口径：**坏项一律丢弃**，
 * 绝不让一条手改坏的记录顺着世界扩散，也绝不让它把世界载不进来。
 */
export function asQuestOpportunity(v: unknown): QuestOpportunity | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (!isOpportunityKind(o['kind'])) return null;
  if (typeof o['key'] !== 'string' || o['key'] === '') return null;
  if (!isPositiveInt(o['relatedEventId'])) return null;
  if (!isUnit(o['importance'])) return null;
  if (typeof o['createdAt'] !== 'number' || !Number.isFinite(o['createdAt'])) return null;
  if (typeof o['expiresAt'] !== 'number' || !Number.isFinite(o['expiresAt'])) return null;

  const out: QuestOpportunity = {
    key: o['key'],
    kind: o['kind'] as QuestOpportunityKind,
    relatedEventId: o['relatedEventId'] as number,
    importance: o['importance'] as number,
    createdAt: Math.trunc(o['createdAt'] as number),
    expiresAt: Math.trunc(o['expiresAt'] as number)
  };
  if (typeof o['sourceNpcId'] === 'string' && o['sourceNpcId'] !== '') out.sourceNpcId = o['sourceNpcId'];
  if (typeof o['location'] === 'string' && o['location'] !== '') out.location = o['location'];
  const ref = o['relatedFact'];
  if (ref && typeof ref === 'object' && !Array.isArray(ref)) {
    const r = ref as Record<string, unknown>;
    if (r['kind'] === 'canon' && typeof r['id'] === 'string' && r['id'] !== '') {
      out.relatedFact = { kind: 'canon', id: r['id'] };
    } else if (r['kind'] === 'event' && isPositiveInt(r['id'])) {
      out.relatedFact = { kind: 'event', id: r['id'] as number };
    }
    /* 不认识的 ref 形状 ⇒ 丢掉这个可选字段（它只是 provenance，不该让整条机会作废） */
  }
  return out;
}

/**
 * 解析 `world_meta` 的 `quest_opportunities` 原文（**唯一口径**）。
 *
 * 三条防御（与 `parseEvolutionState` / `parseKnowledgeColumn` 同一类）：
 *   ① 坏 JSON / 坏形状 ⇒ 当作"没有"；
 *   ② 逐项校验，**坏项丢弃**；
 *   ③ **按当前刻过滤**：`now >= expiresAt` 的条目**不载回来** ——
 *      于是"重启"天然等价于"再跑一次到期清理"，不会把已失效的信号复活。
 */
export function parseOpportunityColumn(raw: unknown, nowTick: number): QuestOpportunity[] {
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(parsed)) return [];
  const now = Number.isFinite(nowTick) ? Math.trunc(nowTick) : 0;
  const out: QuestOpportunity[] = [];
  for (const item of parsed) {
    const o = asQuestOpportunity(item);
    if (!o) continue;
    if (o.expiresAt <= now) continue;
    out.push(o);
  }
  return out;
}

/** 序列化队列（**唯一口径**；空列表序列化成 `[]`，与"键被写空"是同一件事） */
export function serializeOpportunities(list: readonly QuestOpportunity[]): string {
  return JSON.stringify(list);
}

/**
 * 解析 `world_meta` 的 `quest_opportunities_ledger` 原文（**唯一口径**）。
 *
 * 只留"仍有效"的键（`now - lastAcceptedAt < TTL`）—— 与队列的到期口径**同一条**，
 * 于是"队列里没了的键，账本里也不占位"。
 */
export function parseOpportunityLedgerColumn(raw: unknown, nowTick: number): Record<string, number> {
  if (typeof raw !== 'string' || raw.trim() === '') return {};
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return {}; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const now = Number.isFinite(nowTick) ? Math.trunc(nowTick) : 0;
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!key) continue;
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    if (now - value >= OPPORTUNITY_TTL_TICKS) continue;
    out[key] = Math.trunc(value);
  }
  return out;
}

/** 序列化账本（**唯一口径**） */
export function serializeOpportunityLedger(ledger: Readonly<Record<string, number>>): string {
  return JSON.stringify(ledger);
}

/* ============================================================================
 * 四、检测（**纯读** —— 只读 world / batch / changes，返回 drafts）
 * ========================================================================== */

/**
 * 本批事件里的**跨档 / 势力变化**信号（结构化，不解析文案）。
 *
 * 判据全部来自 `WorldEvolutionTrace`（T-056 的批内结构化原因），
 * 于是"改一次事件文案"不会影响任何机会的产生。
 */
export function thresholdChangesOf(batch: CommittedBatch): ThresholdChange[] {
  const out: ThresholdChange[] = [];
  for (let i = 0; i < batch.events.length; i++) {
    const e = batch.events[i]!;
    const id = batch.ids[i];
    if (e.chapter2Change?.kind === 'world_threshold' && isPositiveInt(id)) {
      const c = e.chapter2Change;
      out.push({ location: e.loc ?? '', eventId: id, key: c.key, toBand: c.key === 'qingyun_spirit' && c.to < 50 ? 'thin' : 'normal' });
      continue;
    }
    const trace = e.worldEvolution;
    if (!trace || !isPositiveInt(id)) continue;
    const tr = trace.transition;
    if (trace.ruleId !== 'world.threshold' || !tr) continue;
    out.push({ location: e.loc ?? '', eventId: id, key: tr.key, toBand: tr.toBand });
  }
  return out;
}

/**
 * 本批事件里**触到势力 / 地区量**的规则事件（`faction_changed` 的来源）。
 *
 * "势力量"的清单**只写在这里一处**，且**只收势力档位量**（人马 / 物资 / 士气 / 实力）——
 * 镇上粮价压力属于地区供需，归 `world_threshold` / M5-F，不冒充"势力变化"。
 */
export const FACTION_VARS: readonly WorldVarKey[] = [
  'bandit_men', 'bandit_supply', 'bandit_morale', 'bandit_power'
];

export function factionChangesOf(batch: CommittedBatch): FactionChange[] {
  const out: FactionChange[] = [];
  for (let i = 0; i < batch.events.length; i++) {
    const e = batch.events[i]!;
    const id = batch.ids[i];
    if (e.chapter2Change?.kind === 'faction_changed' && isPositiveInt(id)) {
      out.push({ location: e.loc ?? '', eventId: id, vars: [e.chapter2Change.key] });
      continue;
    }
    const trace = e.worldEvolution;
    if (!trace || !isPositiveInt(id)) continue;
    if (trace.ruleId === 'world.threshold') continue;      /* 跨档有它自己的类别 */
    const vars = FACTION_VARS.filter((k) => typeof trace.delta[k] === 'number');
    if (!vars.length) continue;
    out.push({ location: e.loc ?? '', eventId: id, vars });
  }
  return out;
}

/** 跨进危机档 ⇒ 高重要度；其余（离开危机 / 进入向好档 / 回到常态）⇒ 常态重要度 */
export function importanceOfBand(toBand: string): number {
  return CRISIS_BANDS.includes(toBand) ? IMPORTANCE_THRESHOLD_CRISIS : IMPORTANCE_THRESHOLD_OTHER;
}

/**
 * 这一条关系变化**算不算跨档**。
 *
 * 判据与 T-049 / T-074 的 `relation_band` 升格理由**逐字一致**：
 * `|score|` **从 `< PROMOTE_RELATION_SCORE` 变成 `>= PROMOTE_RELATION_SCORE`**。
 * 用的是同一个常量、同一个方向，**没有第二套阈值**。
 */
export function isRelationBandCrossing(before: number, after: number): boolean {
  if (!Number.isFinite(before) || !Number.isFinite(after)) return false;
  return Math.abs(before) < PROMOTE_RELATION_SCORE && Math.abs(after) >= PROMOTE_RELATION_SCORE;
}

/**
 * ★★ **检测的唯一实现**（纯函数：不写世界、不掷骰、不产事件）。
 *
 * 返回**校验并规范化过的 drafts**（`createdAt` / `expiresAt` 已按 `world.tick` 填好）。
 * 接纳（去重 / 冷却 / 上界）**不在这里** —— 那是 `applyQuestOpportunities()` 的事：
 * 于是"检测结果"可被单测逐条断言，而"接纳与否"也有独立可测的一层。
 *
 * ⚠️ `relatedEventId` 的**双重判据**（"指不回去就不发"）：
 *   · **批内来源**（跨档 / 势力 / 关系）：id 必须**在本批 id 表里**（它刚落库）；
 *   · **历史来源**（传播学到的知识）：id 必须是**真实正整数**（原事件早已落库，
 *     不可能在本批 id 表里 —— 与 `NpcKnowledge.sourceEventId` 是同一条口径）。
 */
export function detectQuestOpportunities(
  world: WorldState,
  batch: CommittedBatch,
  changes: OpportunityChangeSet
): QuestOpportunity[] {
  const now = tickOf(world);
  const idSet = new Set(batch.ids.filter(isPositiveInt));
  const drafts: QuestOpportunity[] = [];
  const seen = new Set<string>();

  const push = (
    kind: QuestOpportunityKind,
    issuer: string,
    relatedEventId: number,
    importance: number,
    opts: { ref?: FactRef; location?: string; sourceNpcId?: string; fromBatch: boolean }
  ): void => {
    /* ① 指不回去不发 */
    if (!isPositiveInt(relatedEventId)) return;
    if (opts.fromBatch && !idSet.has(relatedEventId)) return;
    /* ② 规则表之外的 importance 一律拒（不许 NaN / 越界顺着世界扩散） */
    if (!isUnit(importance)) return;

    const key = opportunityKeyOf(kind, opts.ref, relatedEventId, issuer);
    if (seen.has(key)) return;
    seen.add(key);

    const o: QuestOpportunity = {
      key,
      kind,
      relatedEventId,
      importance,
      createdAt: now,
      expiresAt: now + OPPORTUNITY_TTL_TICKS
    };
    if (opts.sourceNpcId) o.sourceNpcId = opts.sourceNpcId;
    if (opts.location) o.location = opts.location;
    if (opts.ref) o.relatedFact = opts.ref;
    drafts.push(o);
  };

  for (const t of changes.thresholds) {
    push('world_threshold', WORLD_ISSUER, t.eventId, importanceOfBand(t.toBand),
      { location: t.location, fromBatch: true });
  }
  for (const f of changes.factions) {
    push('faction_changed', WORLD_ISSUER, f.eventId, IMPORTANCE_FACTION_CHANGED,
      { location: f.location, fromBatch: true });
  }
  for (const h of changes.knowledge) {
    push('knowledge_changed', h.receiverNpcId, h.sourceEventId, h.importance,
      { ref: h.ref, location: h.loc, sourceNpcId: h.receiverNpcId, fromBatch: false });
  }
  for (const r of changes.relationBands) {
    if (!isRelationBandCrossing(r.before, r.after)) continue;   /* 不是跨档 ⇒ 不发 */
    push('relation_band', r.npcId, r.eventId, IMPORTANCE_RELATION_BAND,
      { sourceNpcId: r.npcId, fromBatch: true });
  }
  /*
   * ★ T-096：**进行中的世界事件 = 持续信号**（纯读世界记录，不需要本批里有事件）。
   *
   * 事件可能持续很久，而机会只活 24 刻 —— 只在出事那一批检测一次，晚来的玩家就接不到委托。
   * 所以只要实例还在进行、且出事事件已有真实 id（`startEventId`，由 persistBatch 回填），
   * 每次检测都给出同一个键；去重（已在队列不刷新）与冷却（12 刻）照旧由接纳层管。
   * 实例一了结 ⇒ 立刻不再给出（队列里残留的那条由发布侧按"实例已结束"拒掉）。
   */
  for (const kind of [...INCIDENT_KINDS].sort()) {
    const rec = activeIncident(world, kind);
    if (!rec || rec.startEventId === undefined) continue;
    const def = INCIDENTS[kind];
    push('incident', def.discoverer, rec.startEventId, IMPORTANCE_INCIDENT,
      { location: def.loc, sourceNpcId: def.discoverer, fromBatch: false });
  }

  /* 批内接纳顺序：`importance↓ → createdAt↑ → key↑`。检测层先排一次，
     于是"给定同一组变化，drafts 的顺序"也是确定的（与调用方无关）。 */
  drafts.sort((a, b) =>
    (b.importance - a.importance)
    || (a.createdAt - b.createdAt)
    || (a.key < b.key ? -1 : (a.key > b.key ? 1 : 0))
  );
  return drafts;
}

/* ============================================================================
 * 五、接纳（去重 / 冷却 / 上界）与到期清理
 * ========================================================================== */

export interface OpportunityApplyResult {
  /** 真正被放进队列的条数 */
  accepted: number;
  /** 被到期清理掉的队列条目数 */
  pruned: number;
  /** 被到期清理掉的账本键数 */
  ledgerPruned: number;
}

/**
 * **到期清理**（`now >= expiresAt` 即失效，含该刻）。
 *
 * 与 `pruneExpiredKnowledge` 同一条口径：**到期即忘**。
 * ⚠️ 清空 ⇒ **删掉字段**（不留空数组）：与 `relation` / `knowledge` / `evolutionState`
 * 的惰性纪律一致 —— "还没有"与"有但是空的"在语义上不同，而且在快照字节上也不同。
 */
export function pruneQuestOpportunities(world: WorldState, nowTick: number): { pruned: number; ledgerPruned: number } {
  const now = Number.isFinite(nowTick) ? Math.trunc(nowTick) : 0;
  let pruned = 0;

  const list = world.questOpportunities;
  if (Array.isArray(list)) {
    const kept = list.filter((o) => o.expiresAt > now);
    pruned = list.length - kept.length;
    if (kept.length) world.questOpportunities = kept;
    else delete world.questOpportunities;
  }

  let ledgerPruned = 0;
  const ledger = world.opportunityLedger;
  if (ledger && typeof ledger === 'object') {
    for (const key of Object.keys(ledger)) {
      if (now - ledger[key]! >= OPPORTUNITY_TTL_TICKS) {
        delete ledger[key];
        ledgerPruned++;
      }
    }
    if (!Object.keys(ledger).length) delete world.opportunityLedger;
  }

  return { pruned, ledgerPruned };
}

function countOfSource(list: readonly QuestOpportunity[], bucket: string): number {
  let n = 0;
  for (const o of list) if ((o.sourceNpcId ?? WORLD_ISSUER) === bucket) n++;
  return n;
}

/**
 * ★★ **接纳的唯一实现** —— 去重 / 冷却 / 上界 / 账本，全在这一处。
 *
 * 顺序（**每一条都是确定性的，且不许"驱逐现存项"来绕过冷却**）：
 *
 * ```
 * ① 先到期清理（队列 + 账本）
 * ② drafts 按 importance↓ / createdAt↑ / key↑ 全序排
 * ③ 逐条：同键已在队列 ⇒ 跳过（不刷新 TTL）
 * ④      冷却期内（now - lastAccepted < COOLDOWN）⇒ 跳过
 * ⑤      单来源上界 / 全局上界 ⇒ 拒绝
 * ⑥      账本满额且是新键 ⇒ 拒绝（不驱逐）
 * ⑦      接纳：入队 + 账本记下本刻
 * ```
 *
 * ⚠️ **它只写两个新字段**（`questOpportunities` / `opportunityLedger`），
 * 绝不碰 Fact / Knowledge / Memory / Relation / Promotion —— 有定向断言逐字节钉着。
 */
export function applyQuestOpportunities(
  world: WorldState,
  drafts: readonly QuestOpportunity[],
  nowTick: number
): OpportunityApplyResult {
  const now = Number.isFinite(nowTick) ? Math.trunc(nowTick) : 0;
  const { pruned, ledgerPruned } = pruneQuestOpportunities(world, now);
  if (!drafts.length) return { accepted: 0, pruned, ledgerPruned };

  const list: QuestOpportunity[] = Array.isArray(world.questOpportunities) ? world.questOpportunities : [];
  const ledger: Record<string, number> = (world.opportunityLedger && typeof world.opportunityLedger === 'object')
    ? world.opportunityLedger
    : {};

  const sorted = [...drafts].sort((a, b) =>
    (b.importance - a.importance)
    || (a.createdAt - b.createdAt)
    || (a.key < b.key ? -1 : (a.key > b.key ? 1 : 0))
  );

  let accepted = 0;
  for (const d of sorted) {
    if (list.some((o) => o.key === d.key)) continue;                     /* ③ 已在队列 */
    const last = ledger[d.key];
    if (last !== undefined && now - last < OPPORTUNITY_COOLDOWN_TICKS) continue;   /* ④ 冷却 */
    /* ⑤ 单来源上界**只对有来源 NPC 的机会生效**：世界级机会没有"某个 NPC 的额度"可言
       （它由全局上界兜着）—— 把 WORLD 也当成一个"NPC 桶"会让世界级信号被一个 NPC 的额度挤掉。 */
    if (d.sourceNpcId !== undefined
      && countOfSource(list, d.sourceNpcId) >= MAX_OPPORTUNITIES_PER_NPC) continue;
    if (list.length >= MAX_OPPORTUNITIES) continue;                      /* ⑤ */
    if (last === undefined && Object.keys(ledger).length >= MAX_DEDUPE_LEDGER) continue;  /* ⑥ */

    list.push({ ...d, createdAt: now, expiresAt: now + OPPORTUNITY_TTL_TICKS });
    ledger[d.key] = now;
    accepted++;
  }

  if (list.length) world.questOpportunities = list;
  if (Object.keys(ledger).length) world.opportunityLedger = ledger;
  return { accepted, pruned, ledgerPruned };
}

/* ============================================================================
 * 六、只读视图（未来的 Cognition / QuestProposal 上下文只许拿这个形状）
 * ========================================================================== */

/** 当前队列（只读快照，按 `createdAt↑ / key↑` 稳定排序 —— 与写入顺序无关） */
export function opportunitiesOf(world: WorldState): readonly QuestOpportunity[] {
  const list = world.questOpportunities;
  if (!Array.isArray(list) || !list.length) return [];
  return [...list].sort((a, b) => (a.createdAt - b.createdAt) || (a.key < b.key ? -1 : (a.key > b.key ? 1 : 0)));
}

/** 当前账本（只读；没有则空对象） */
export function opportunityLedgerOf(world: WorldState): Readonly<Record<string, number>> {
  const ledger = world.opportunityLedger;
  return ledger && typeof ledger === 'object' ? { ...ledger } : {};
}
