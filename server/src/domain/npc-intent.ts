import { isEscorted } from './escort.ts';
import { partyNpcReserved } from './party/reservation.ts';
/**
 * NpcIntent —— **NPC「想做什么」的提案契约 + 唯一执行收口**（M5-E / T-060 + T-061）。
 *
 * 依据：`docs/DYNAMIC_WORLD_NPC_INTELLIGENCE_ARCHITECTURE.md` **§17 / §18**（NpcIntent 契约）·
 * `TASKS.yaml` 的 T-060（契约 / 队列）/ **T-061（执行收口）** · 上游 T-059（Cognition Opportunity）。
 *
 * ============================================================================
 * 一、它建立的**正式边界**（这是本模块存在的全部意义）
 * ============================================================================
 *
 * ```
 * NPC「想做什么」   ≠   Runtime「允许它实际做什么」
 * ```
 *
 * 前一半是 `NpcIntent`（本文件 §三 / §四）：**"他想尝试做什么"**，纯数据、不含任何已生效语义。
 * 后一半是 **`applyNpcIntent()`**（本文件 §六 / T-061）：重新校验位置 / 目标 / 可达 / 境界 /
 * 世界版本 / 前置事实，**通过才产出 `GameEvent` 并写世界**。
 *
 * ★ **T-061 的唯一一句话**：
 * ```
 * Intent 只能请求动作；Rules 决定是否合法；Runtime 负责执行；Persistence 负责落盘。
 * ```
 * ⇒ 11 类 `intentType` 里，**今天只有 `move_to` 有合法执行路径**（架构 §18.2 第 8 条点名
 * 复用 `stepToward`）。其余 10 类一律**确定性拒绝**（`unsupported_type`）——
 * 宁可明确拒，也不造旁路（见 §六.4 与 DECISIONS D-074）。
 *
 * ⚠️ 本文件**不是**第二个 `performAction`：后者需要 `Player`，是**玩家意图**的唯一入口；
 * 本文件是 **NPC 意图**的唯一入口。两者最终都产出 `GameEvent`，都经 `persistBatch` 落库 ——
 * **写入路径仍是两条（runAction / evolveWorldOnce），不新增第三条。**
 *
 * ## 六条硬约束（逐条都有定向断言）
 *
 * | # | 约束 | 怎么保证 |
 * |---|---|---|
 * | 1 | `intentType` 是**闭集**（11 类） | 类型 + `asNpcIntent()` 运行期双拒 |
 * | 2 | Intent **不携带"已生效"语义** | 本类型上没有任何 Event / 状态增量形状 |
 * | 3 | Intent **不携带任何数值** | 字段白名单 + `FORBIDDEN_INTENT_KEYS` 显式拒绝（`delta` / `score` / `realm` / `items` …） |
 * | 4 | **可验证** | `asNpcIntent()` 是唯一校验入口；坏形状一律 `null` |
 * | 5 | **deterministic** | 本文件不掷骰、不读时钟、不依赖遍历顺序 |
 * | 6 | **不具备直接修改世界的权限** | 本模块不 import { npcDutyOf } from './sect-duty-schedule.ts';
import 任何写入口；源码守卫钉着 |
 *
 * ⚠️ 此外还有一道**不在架构 §18.2 清单里**的闸门（**F-2 / T-075**）：
 * 「核心因果 NPC 的开场脚本尚未结清时，位置类 Intent 一律拒绝」——
 * 它挡的是"AI 把他从舞台上挪走 ⇒ 同一演化里 `tickCausal` 的收束落空"。
 * 判据在 `causal-script.causalScriptPending()`，理由是被拒绝时给出的
 * `causal_script_pending`。取舍与代价（哪些既有夹具随之调整）见 DECISIONS **D-085**。
 *
 * ## 三个"看起来像数值"的字段，为什么不算"携带数值"
 *
 * `seq` / `basedOnWorldTick` / `validUntilTick` / `confidence` 是**记账与有效期**，
 * 不是**世界增量**：它们不能给玩家加任何东西，也不能改变任何世界变量。
 * 判据一句话：**能不能拿它去改世界？** `delta: +50` 能，`seq: 7` 不能。
 * 这正是 `FORBIDDEN_INTENT_KEYS` 与 `NPC_INTENT_KEYS` 两张表的分工。
 *
 * ============================================================================
 * 二、绝不做（out_of_scope，见 TASKS.yaml 的 T-060 / T-061）
 * ==========================================================================
 *
 * - ❌ 不做第二套 action / runtime 逻辑；**不实现 `performAction`**（玩家意图另有入口）。
 * - ❌ 不让 Intent 直接改修为 / 境界 / 物品 / 库存 / 金钱 / Relationship / Knowledge /
 *      Memory / world_meta / NPC 生命周期 / Quest / World Evolution / 玩家状态 ——
 *      除非那变化是**既有规则自然产生**的结果（今天唯一一条：`move_to` 走 `stepToward` 首跳）。
 * - ❌ 不直接写数据库、不 append 任意权威事件、不绕过 `persistBatch`。
 * - ❌ 不调 LLM、不实现 AI Cognition / Cognition Runner（T-062）、不建 NPC 自主 Scheduler、
 *      不重构 runtime、不新增通用 Event Bus / Job Queue / 新持久化层。
 * - ❌ 不消耗随机数（`Math.random` 在本文件里由源码守卫钉死；执行路径是纯确定性的）。
 */
import { npcDutyOf } from './sect-duty-schedule.ts';
import type { GameEvent, FactRef, WorldState } from './types.ts';
/* ★ T-061：执行器**只复用既有规则**，一律直连源文件（不经 world-tick 的转发行）：
   · `stepToward` / 两个速率 —— 与 `npc-move.ts` 的走动规则同一份口径（绝不瞬移）；
   · `noteMoveEvaluated` —— LOD 的"这个 NPC 本演化的移动机会已经用掉"（见 §六.3）；
   · `npcDefOf` —— 当前 tier 的**唯一**口径（绝不读 `identity.tier0` / 静态表出身值）；
   · `evaluateFact` —— 前置事实是否仍成立的**唯一**口径；
   · `markNpcChanged` —— 位置是世界状态，改了必须记账（PERF-P1）。 */
import { evaluateFact } from './facts.ts';
import { npcDefOf, staticNpcDef } from './npc-registry.ts';
import { randomNpcMoveAllowed } from './random-npc-scope.ts';
import { moveRateOf, stepToward } from './npc-move.ts';
import { noteMoveEvaluated } from './lod.ts';
import { markNpcChanged } from './persistence-change.ts';
import { LOCATIONS } from './world-data.ts';
/* ★ F-2 / T-075：核心因果 NPC 的「开场脚本是否结清」。
   ⚠️ 它**必须**住在独立模块（`causal-script.ts`）：本文件已被 `world-tick.ts` import，
   判据写进那边会造出 `world-tick ⇄ npc-intent` 的循环。依赖方向见该文件头 §四。 */
import { causalScriptPending } from './causal-script.ts';
import { acceptsLivingWorldIntent, acceptsMentorAnchoredIntent, type LivingWorldIntentPermit } from './living-world/intent-capability.ts';
import { acceptsRuleMove, consumeRuleMove, type RuleMovePermit } from './npc-simulation/rule-move.ts';
import { isLivingNpcPluginEnabled } from './living-npc/contracts.ts';
import { BUILTIN_LIVING_INTENT_EXECUTORS, type PluggableIntentExecutor } from './living-npc/plugins/intent-executors.ts';
export interface NpcIntentExecutionOptions {
  ruleMovePermit?: RuleMovePermit;
  causalPermitFor?: (intent:NpcIntent)=>CausalIntentPermit|undefined;
  permitFor?: (intent: NpcIntent) => LivingWorldIntentPermit | undefined;
}

/* ============================================================================
 * 一、闭集：intentType（★ 新类型 = 新规则，走独立 TASK）
 * ========================================================================== */

/**
 * `intentType` 的**闭集**（架构 §17 原文，11 类，逐字照抄）。
 *
 * 加一类 = 在这里加一个字符串 + 在 T-061 的 `applyNpcIntent()` 加一条**规则分支**
 * —— 与 `EVENT_KINDS` / `SEMANTIC_KINDS` / `WORLD_EVOLUTION_RULES` 同一条
 * "闭集只增"纪律。**AI 永远不能发明新类型**（它只能从这 11 个里挑）。
 */
export const NPC_INTENT_TYPES = [
  'move_to',      /* 去某地 / 找某人 */
  'speak',        /* 对某人说一句话 */
  'inquire',      /* 打听某事（向某人问） */
  'refuse',       /* 拒绝某件事 */
  'give_hint',    /* 给出一条线索 */
  'seek_help',    /* 求援 */
  'avoid',        /* 回避某人 / 某地 */
  'observe',      /* 观察某人 / 某地 */
  'trade_offer',  /* 提出交易 */
  'report',       /* 报告某事 */
  'persist_goal'  /* 把当前目标记下来（写 `NpcState.currentGoals` 的**提案**，仍须过闸门） */
] as const;
export type NpcIntentType = (typeof NPC_INTENT_TYPES)[number];

/* ============================================================================
 * 二、字段白名单（**唯一一份**；校验与守卫共用）
 * ========================================================================== */

/**
 * `NpcIntent` 的**顶层键白名单**。
 *
 * ⚠️ 校验是**双向**的：缺必填 ⇒ 拒；**多出白名单之外的键 ⇒ 也拒**。
 * 为什么连"多一个键"都要拒：AI 最爱干的事就是顺手塞一个 `reward: 100` ——
 * 只要"多出来的键会被静默丢掉"，某天就会有人写"反正读的时候不要它"，
 * 而后来的某次改动只要顺手读了一下，那条数值就生效了。
 * 所以**在入口就把它变成非法**（与 `KNOWLEDGE_KEYS` / `PERSONALITY_KEYS` 同一条纪律）。
 */
export const NPC_INTENT_KEYS = [
  'seq', 'actorId', 'intentType', 'targetId', 'targetLocation', 'reason',
  'basedOnFacts', 'basedOnWorldTick', 'validUntilTick', 'confidence', 'prerequisite'
] as const;

/** `prerequisite` 的键白名单（同样双向校验） */
export const INTENT_PREREQUISITE_KEYS = ['actorAt', 'targetExists', 'factIds'] as const;

/**
 * **明令禁止出现的键**（数值类世界增量）。
 *
 * 它存在的形式意义大于内容：这是一张**测试可以直接扫的清单** ——
 * "Intent 序列化结果不含任何数值字段" 这条验收就是靠它逐字扫出来的。
 * 命名口径：任何"拿去就能改世界"的量（分数 / 境界 / 物品 / 气血 / 奖励 …）都在这里。
 */
export const FORBIDDEN_INTENT_KEYS = [
  'delta', 'score', 'realm', 'cult', 'hp', 'mp', 'atk', 'def', 'items', 'stones',
  'reward', 'rewards', 'amount', 'power', 'exp', 'level', 'damage', 'loot', 'gold',
  'price', 'money', 'resource', 'resources', 'stat', 'stats', 'effect', 'effects'
] as const;

/* ============================================================================
 * 三、契约
 * ========================================================================== */

/**
 * 执行前必须**重新校验**的前置条件（架构 §17）。
 *
 * 三样都是**可判定的结构化事实**，不是叙述：
 *   · `actorAt`：他必须还在这个地点（走了就不能再按旧决定行动）；
 *   · `targetExists`：目标还得在（NPC 没被回收 / 玩家仍在线 / 物品还在）；
 *   · `factIds`：这些世界事实必须**仍然成立**（`evaluateFact`，归 T-061）。
 */
export interface NpcIntentPrerequisite {
  actorAt?: string;
  targetExists?: boolean;
  factIds?: string[];
}

/**
 * ★ **NPC 想尝试做什么**（架构 §17 的最小契约，逐字段照抄）。
 *
 * ⚠️ 三条"不许"写在类型上：
 *   ① 没有任何 `delta` / `reward` / `apply` / `execute` 字段（不携带已生效语义）；
 *   ② 没有任何"直接改世界"的能力（本类型是**纯数据**，方法一个都没有）；
 *   ③ `reason` 是**给日志与展示看的一句话**，**不参与任何判定**（判据只看结构化字段）。
 */
export interface NpcIntent {
  /** 单调递增序号，用于确定性排序（同一批内由产出方保证唯一） */
  seq: number;
  actorId: string;
  /** 闭集白名单（见 `NPC_INTENT_TYPES`）—— AI 不能发明新类型 */
  intentType: NpcIntentType;
  targetId?: string;
  targetLocation?: string;
  /** 一句话理由（**只进日志与展示，不参与判定**） */
  reason: string;
  /** 这条 Intent 基于哪些世界事实（`FactRef` 的规范串；不参与数值结算） */
  basedOnFacts: string[];
  /** ★ 世界版本锚点：基于哪一刻的世界（陈旧 Intent 必须被拒，见 §18.2 第 4 条） */
  basedOnWorldTick: number;
  /** ★ 有效期（世界刻）：`worldTick > validUntilTick` ⇒ 作废 */
  validUntilTick: number;
  /** 0..1：AI 自己给这条提案的把握（**不是**世界数值） */
  confidence: number;
  /** 前置条件：执行前必须重新校验 */
  prerequisite?: NpcIntentPrerequisite;
}

/** `FactRef` → `basedOnFacts` 里的规范串（与 T-050 的 `factRefKey` 同形，避免两套写法） */
export function factKeyOf(ref: FactRef): string {
  return ref.kind === 'canon' ? 'canon:' + ref.id : 'event:' + String(ref.id);
}

/* ============================================================================
 * 四、校验（**唯一入口**，运行期最后一道闸）
 * ========================================================================== */

function isNonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

function isUnit(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
}

function nonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v !== '';
}

/** 闭集校验（类型守卫 + 运行期判据的唯一实现） */
export function isIntentType(v: unknown): v is NpcIntentType {
  return typeof v === 'string' && (NPC_INTENT_TYPES as readonly string[]).includes(v);
}

/**
 * ★ **F-2 / T-075：会改写 actor 位置的意图类型** —— 开场脚本闸门的**适用范围**。
 *
 * 为什么单列一张表，而不是"凡是 `needsDestination` 的就算"：`needsDestination` 表达的是
 * "这一条必须能解析出落点"，与"这一条会把他挪走"是**两件事** —— 将来加一个"有落点但
 * 不动人"的执行器时两者会分岔。而闸门**只该拦会挪人的那些**（用户 2026-09-23 口径：
 * 「只限制会破坏这条开场脚本的移动，不扩大到无关 NPC 或意图」）。
 *
 * ⚠️ 今天只有 `move_to`（唯一有执行路径的类型）。将来加同类执行器（例如 `avoid`）
 * **必须**在这里登记，否则闸门会静默漏掉它 —— 有一条定向断言钉住本表的每个成员
 * 都真的有执行器（否则"登记了却拦不住"会变成一个查不出来的洞）。
 */
export const POSITION_INTENT_TYPES: readonly NpcIntentType[] = ['move_to'];

/** 这个对象里有没有**白名单之外**的键（返回违规键名，升序） */
export function extraKeysOf(v: unknown, allowed: readonly string[]): string[] {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return [];
  return Object.keys(v as Record<string, unknown>).filter((k) => !allowed.includes(k)).sort();
}

/** 这个对象里有没有**明令禁止**的键（返回违规键名，升序） */
export function forbiddenKeysOf(v: unknown): string[] {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return [];
  return Object.keys(v as Record<string, unknown>)
    .filter((k) => (FORBIDDEN_INTENT_KEYS as readonly string[]).includes(k))
    .sort();
}

function asPrerequisite(v: unknown): NpcIntentPrerequisite | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'object' || Array.isArray(v)) return null;
  if (extraKeysOf(v, INTENT_PREREQUISITE_KEYS).length) return null;
  const o = v as Record<string, unknown>;
  const out: NpcIntentPrerequisite = {};
  if (o['actorAt'] !== undefined) {
    if (!nonEmptyString(o['actorAt'])) return null;
    out.actorAt = o['actorAt'];
  }
  if (o['targetExists'] !== undefined) {
    if (typeof o['targetExists'] !== 'boolean') return null;
    out.targetExists = o['targetExists'];
  }
  if (o['factIds'] !== undefined) {
    const raw = o['factIds'];
    if (!Array.isArray(raw)) return null;
    const list: string[] = [];
    for (const x of raw) {
      if (!nonEmptyString(x)) return null;
      list.push(x);
    }
    out.factIds = list;
  }
  return out;
}

/**
 * ★★ **校验的唯一入口**：坏形状一律 `null`（绝不抛、绝不"尽力而为地修一下"）。
 *
 * 拒的七类（每类都有定向断言）：
 * ```
 * ① 不是对象 / 是数组
 * ② 出现白名单之外的键（含 `delta` / `reward` 这类**明令禁止**的数值键）
 * ③ intentType 不在闭集
 * ④ seq / basedOnWorldTick / validUntilTick 不是非负整数
 * ⑤ validUntilTick < basedOnWorldTick（有效期早于锚点 = 天生过期）
 * ⑥ confidence 不在 [0,1] / actorId 为空 / basedOnFacts 含空串
 * ⑦ prerequisite 形状不对（含多余键）
 * ```
 */
export function asNpcIntent(v: unknown): NpcIntent | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  if (forbiddenKeysOf(v).length) return null;
  if (extraKeysOf(v, NPC_INTENT_KEYS).length) return null;

  const o = v as Record<string, unknown>;
  if (!isNonNegInt(o['seq'])) return null;
  if (!nonEmptyString(o['actorId'])) return null;
  if (!isIntentType(o['intentType'])) return null;
  if (typeof o['reason'] !== 'string') return null;
  if (!isNonNegInt(o['basedOnWorldTick'])) return null;
  if (!isNonNegInt(o['validUntilTick'])) return null;
  if (o['validUntilTick'] < o['basedOnWorldTick']) return null;
  if (!isUnit(o['confidence'])) return null;

  const factsRaw = o['basedOnFacts'];
  if (!Array.isArray(factsRaw)) return null;
  const basedOnFacts: string[] = [];
  for (const f of factsRaw) {
    if (!nonEmptyString(f)) return null;
    basedOnFacts.push(f);
  }

  const out: NpcIntent = {
    seq: o['seq'],
    actorId: o['actorId'],
    intentType: o['intentType'],
    reason: o['reason'],
    basedOnFacts,
    basedOnWorldTick: o['basedOnWorldTick'],
    validUntilTick: o['validUntilTick'],
    confidence: o['confidence']
  };
  if (o['targetId'] !== undefined) {
    if (!nonEmptyString(o['targetId'])) return null;
    out.targetId = o['targetId'];
  }
  if (o['targetLocation'] !== undefined) {
    if (!nonEmptyString(o['targetLocation'])) return null;
    out.targetLocation = o['targetLocation'];
  }
  if (o['prerequisite'] !== undefined) {
    const pre = asPrerequisite(o['prerequisite']);
    if (pre === null) return null;
    out.prerequisite = pre;
  }
  return out;
}

/* ============================================================================
 * 五、序列化（**唯一口径**：同一个提案不许有两套 JSON 形状）
 * ========================================================================== */

/**
 * 序列化（键顺序**写死**，于是"同一份命题 ⇒ 同一串字节"）。
 *
 * ⚠️ 刻意**不**做 `JSON.stringify(intent)` 直接输出：那会把调用方塞进来的
 * 多余键一起写下去（而 `asNpcIntent` 已经拒了它们，这里是双保险）。
 */
export function serializeIntent(i: NpcIntent): string {
  return JSON.stringify({
    seq: i.seq,
    actorId: i.actorId,
    intentType: i.intentType,
    ...(i.targetId !== undefined ? { targetId: i.targetId } : {}),
    ...(i.targetLocation !== undefined ? { targetLocation: i.targetLocation } : {}),
    reason: i.reason,
    basedOnFacts: [...i.basedOnFacts],
    basedOnWorldTick: i.basedOnWorldTick,
    validUntilTick: i.validUntilTick,
    confidence: i.confidence,
    ...(i.prerequisite !== undefined ? { prerequisite: i.prerequisite } : {})
  });
}

/** 解析（坏 JSON / 坏形状一律 `null` —— 与 `parsePersistentDef` / `asKnowledge` 同一口径） */
export function parseIntent(raw: unknown): NpcIntent | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  return asNpcIntent(parsed);
}

/** 排序键：`(seq, actorId)` —— 架构 §18.3 的**唯一**确定性排序口径 */
export function compareIntents(a: NpcIntent, b: NpcIntent): number {
  if (a.seq !== b.seq) return a.seq - b.seq;
  return a.actorId < b.actorId ? -1 : (a.actorId > b.actorId ? 1 : 0);
}

/* ============================================================================
 * 六、★ 唯一执行收口（T-061 / 架构 §18）—— Intent 只能"请求"，这里才"执行"
 * ========================================================================== */

/**
 * 陈旧锚点容忍度（世界刻）。
 *
 * 口径（架构 §18.2 第 4 条）：`world.tick - basedOnWorldTick <= STALE_TICKS` 才算新鲜。
 * 1 个世界刻 ≈ 一次玩家行动 ≈ 一次世界时钟节拍（12 刻 = 一个世界日）——
 * 3 刻是"同一段连续行动里还作数"的宽度。更旧的决定**一律丢弃**：
 * 拿一个 5 秒前（或更早）的决定去覆盖当前世界，是这一层最危险的坏法。
 */
export const STALE_TICKS = 3;

/** 每个 NPC 每个世界日最多被**受理**的 Intent 条数（架构 §18.2 第 10 条） */
export const INTENT_DAILY_QUOTA = NPC_INTENT_DAILY_QUOTA;

/** 拒绝原因闭集（除最后一条外，每一种都对应架构 §18.2 的一条校验；它是**诊断与断言**的唯一口径） */
export const NPC_INTENT_REJECT_REASONS = [
  'invalid_shape',        /* ① 形状 / 闭集 / 白名单 / 数值域（`asNpcIntent` 的判据） */
  'actor_unknown',        /* ② actor 不在世界里，或解析不出 NPC 定义 */
  'actor_departed',       /* ② actor 已离场（= T-057 语境下唯一"冻结"的世界状态） */
  'actor_off_prereq_loc', /* ③ 已离开 `prerequisite.actorAt` */
  'stale',                /* ④ 世界版本锚点过旧（或在未来） */
  'expired',              /* ⑤ `worldTick > validUntilTick` */
  'fact_invalid',         /* ⑥ `prerequisite.factIds` 不再成立 */
  'target_missing',       /* ⑦ 目标不存在（NPC 不在 / 地点不在 / 玩家在域内无法确认） */
  'route_unreachable',    /* ⑧ 路线不可达 ⇒ **降级**为"停留在原地" */
  'tier_not_allowed',     /* ⑨ tier < 2（tier0 / tier1 永不产生 AI Intent） */
  'quota_exceeded',       /* ⑩ 当日配额已满 */
  'unsupported_type',     /* 闸门之后的第二道：本 intentType 今天没有合法执行路径 */
  /*
   * ★ **F-2 / T-075 新增**（**不来自架构 §18.2 的十项**，是开场脚本的收口闸门）：
   * 核心因果 NPC 的开场脚本尚未结清时，位置类 Intent 一律拒绝 ——
   * 否则 AI 会把他从舞台上挪走，同一演化里 `tickCausal` 的收束当场落空
   * （world 事件「…青衣客，不知何时走了。」消失）。
   * 判据在 `causal-script.causalScriptPending()`；取舍见 DECISIONS D-085。
   */
  'causal_script_pending',
  /*
   * ★ **D-133 新增**：坐镇的人（`NpcDef.anchored`，今天只有考核长老）不受理位置类 Intent ——
   * 问心 → 入宗是连着三次交谈的仪式，AI 一句 move_to 就能把主持人从殿里挪走，
   * 与闲逛打断仪式是同一个缺陷。与上一条同位置、同形状。
   */
  'actor_anchored', 'duty_priority'
] as const;
export type NpcIntentRejectReason = (typeof NPC_INTENT_REJECT_REASONS)[number];

/* ============================================================================
 * 六.1 配额账本（不持久化、可重建）
 * ========================================================================== */

interface IntentQuotaRecord {
  day: number;
  used: number;
}

/**
 * 未显式接入生活宿主的当日配额住 `WeakMap<WorldState, …>`，不落库。
 * P3-G显式宿主名单使用同一配额的World持久表示；两者的数据操作统一在npc-intent-quota。
 *
 * 为什么可以丢：它只是"今天这道闸门受理了几条"的节流计数。丢掉的后果是
 * 那个世界日之内可能多受理几条 —— 不改变任何世界真值，也不会让世界走进
 * 一个不可能的状态（架构 §25：Intent Queue 本身就不持久化、可重建；
 * 与 T-059 的 Cognition 节流账本、T-058 的机会账本是同一条纪律）。
 *
 * ⚠️ 按**世界对象**隔离 ⇒ 多个测试世界互不污染（与 `lod.SCHEDULES` 同一条纪律）。
 */
// P3-G: explicitly hosted actors use this same quota via the original durable World transaction.
import {NPC_INTENT_DAILY_QUOTA,originalIntentQuotaUsed,chargeOriginalIntentQuota,activateIntentQuota} from './npc-intent-quota.ts';
export function enablePersistentIntentQuota(world:WorldState,ids:readonly string[]):void {
  activateIntentQuota(world,ids);
}
/** Only reviewed rule schedules use this lane; model Intents keep the original quota of 3. */
export const MENTOR_RULE_DAILY_STEPS=8;
const MENTOR_RULE_QUOTAS=new WeakMap<WorldState,Map<string,IntentQuotaRecord>>();
export function mentorRuleQuotaUsed(world:WorldState,id:string):number {const r=MENTOR_RULE_QUOTAS.get(world)?.get(id);return r?.day===world.day?r.used:0;}
function mentorRuleMove(world:WorldState,intent:NpcIntent,permit:LivingWorldIntentPermit|undefined):boolean {
 return intent.reason==='mentor_life_schedule'&&!!permit&&acceptsMentorAnchoredIntent(world,intent,permit);
}
function chargeMentorRule(world:WorldState,id:string):void {let m=MENTOR_RULE_QUOTAS.get(world);if(!m){m=new Map();MENTOR_RULE_QUOTAS.set(world,m);}m.set(id,{day:world.day,used:mentorRuleQuotaUsed(world,id)+1});}

function quotaUsed(world: WorldState, npcId: string): number {
  return originalIntentQuotaUsed(world,npcId);
}

function chargeQuota(world: WorldState, npcId: string): void {
  chargeOriginalIntentQuota(world,npcId);
}

/** 诊断 / 断言用：读某 NPC 当日已受理的 Intent 条数（纯读，不改任何东西） */
export function intentQuotaUsed(world: WorldState, npcId: string): number {
  return quotaUsed(world, npcId);
}

/* ============================================================================
 * 六.2 执行器（★ 11 类里只有 move_to 有合法路径；其余一律 null = 明确拒绝）
 * ========================================================================== */

/** 执行上下文：落点与"首跳"由校验阶段**一次**算好（避免重复 BFS，也避免两处口径漂移） */
interface NpcIntentExecContext {
  /** 落点（`targetLocation`，或 `targetId` 所指 NPC 的所在地）；`undefined` = 这条 Intent 没有落点 */
  dest: string | undefined;
  /** `stepToward(actor.loc, dest)` 的首跳；`null` = 已在落点 / 没有落点 */
  step: { dest: string } | null;
}

interface NpcIntentExecution {
  events: GameEvent[];
  /** 真的移动过谁（让编排层维持 T-027「走动过的不做事」） */
  movedId?: string;
}

interface NpcIntentExecutor {
  /** true = 必须能解析出落点，否则 `target_missing`（今天只有 `move_to`） */
  needsDestination: boolean;
  run(world: WorldState, intent: NpcIntent, ctx: NpcIntentExecContext): NpcIntentExecution;
}

/**
 * 走完一步之后的移动速率 —— **与 `npc-move.tickNpcMove` 同源**。
 *
 * 为什么要这一份：LOD 的"下一个成功槽位"是按**评估当时的模式**算的
 * （在外用 `HOME_RETURN_RATE`，否则用 `MOVE_RATE[tier]`）。Intent 把 `loc` 改了，
 * 模式就变了；用错速率会让"下一个机会"落在错误的槽位上 ——
 * 那等于**跳过**了本该发生的走动机会（LOD 与全扫不再等价，见 `lod.ts` 文件头 §三）。
 */
function postMoveRateOf(def: { tier: 0 | 1 | 2 | 3; home?: string; roam?: boolean; anchored?: boolean; loc: string }, loc: string): number {
  return moveRateOf(def, loc);   /* D-133：唯一口径收进 npc-move（坐镇在家 = 0） */
}

/**
 * 移动类 Intent 的**唯一**落点：`stepToward` 的**首跳**（架构 §18.2 第 8 条）。
 *
 * 三条讲究：
 *  ① **绝不瞬移**：`st.loc` 只写"这一跳的落点"，不写终点 —— 一步一跳才像在走路，
 *     否则人会出现在三跳之外（`npc-move.ts` 的 `stepToward` 是同一条纪律）；
 *  ② **本 tick 的移动机会随即用掉**：写完 `loc` 立刻 `noteMoveEvaluated()` 重排 LOD 计划 ——
 *     `moveDue()` 在 `loc` 一变就判"计划失效 ⇒ 要重新评估"，若不重排，
 *     同一 tick 的 `tickNpcMove` 会**再走一次**（一个人一 tick 走两步）；
 *  ③ **已经在目的地 ⇒ 合法但无事发生**（不是失败）：不写世界、不产事件。
 */
function execMoveTo(world: WorldState, intent: NpcIntent, ctx: NpcIntentExecContext): NpcIntentExecution {
  const st = world.npc[intent.actorId]!;
  const def = npcDefOf(world, intent.actorId)!;
  if (ctx.dest === undefined || ctx.step === null) return { events: [] };
  st.loc = ctx.step.dest;
  st.moved++;
  markNpcChanged(world, intent.actorId);              /* 位置是世界状态 ⇒ 必须落盘（PERF-P1） */
  noteMoveEvaluated(world, intent.actorId, postMoveRateOf(def, st.loc));
  return {
    events: [{
      t: 'sys',
      text: def.name + '走了过来。',
      loc: st.loc,
      audience: 'scene',
      npcId: intent.actorId,
      // Other NPCs can move later in this tick; preserve the actual witnesses now.
      presentAtEmission: Object.keys(world.npc).filter(id => world.npc[id]!.loc === st.loc).sort(),
      knowledgeSource: 'npc_intent'   /* ★ T-092：规则写好的第三人称事实 ⇒ 显式允许形成知识 */
    }],
    movedId: intent.actorId
  };
}

/**
 * `intentType` → 执行器。**`Record<NpcIntentType, …>` 是刻意的**：
 * 闭集一加新类型，这里**编译期就报缺**（与 `IMPORTANCE_BY_KIND` 同一条纪律）。
 *
 * 今天**只有 `move_to` 有合法路径**；其余 10 类一律 `null` = 确定性拒绝
 * （`unsupported_type`）。为什么不顺手给它们各造一条"看起来能用"的路：
 * 那正是把"AI 只能请求动作"这条铁律拆掉 —— 每造一条旁路，就多一个
 * **绕过 Rules 写世界**的入口。宁可明确拒绝，也不造旁路（见 DECISIONS D-074）。
 *
 * 逐类说明（"当前只有契约，没有合法执行能力"的四种情形）：
 *  · `speak` / `inquire` / `refuse` / `give_hint` / `seek_help` / `report`：
 *    NPC **发起**的对话与知识转移在 Alpha 里没有规则实现（`talk` 是玩家意图入口，需要 `Player`）；
 *  · `avoid`：回避需要一条"away 方向"的新规则（9 点地图没有语义上的"背离"）；
 *  · `observe`：观察是**派生**（`deriveObservation` 在落库那一刻自动发生），
 *    不是谁可以"主动请求一次"的动作；
 *  · `trade_offer`：交易规则目前只存在于玩家动作侧（`buy` / `sell`）；
 *  · `persist_goal`：写 `NpcState.currentGoals` 的规则（谁在什么条件下写、写什么）
 *    属于 M5-F 的 Quest 发布，不在 T-061。
 */
const INTENT_EXECUTORS: Record<NpcIntentType, NpcIntentExecutor | null> = {
  move_to: { needsDestination: true, run: execMoveTo },
  speak: null,
  inquire: null,
  refuse: null,
  give_hint: null,
  seek_help: null,
  avoid: null,
  observe: null,
  trade_offer: null,
  report: null,
  persist_goal: null
};

const EXTRA_INTENT_EXECUTORS = new Map<NpcIntentType, PluggableIntentExecutor>();

/** 允许后期新活世界插件注册额外的纯规则 NpcIntent 执行器（零侵入主循环）。 */
export function registerIntentExecutor(intentType: NpcIntentType, executor: PluggableIntentExecutor): void {
  EXTRA_INTENT_EXECUTORS.set(intentType, executor);
}

function resolveIntentExecutor(world: WorldState, intentType: NpcIntentType): NpcIntentExecutor | null {
  const base = INTENT_EXECUTORS[intentType];
  if (base) return base;
  if (!isLivingNpcPluginEnabled(world, 'intent_executors')) return null;
  const plug = EXTRA_INTENT_EXECUTORS.get(intentType) ?? BUILTIN_LIVING_INTENT_EXECUTORS[intentType];
  if (!plug) return null;
  return {
    needsDestination: plug.needsDestination,
    run: (w, i, ctx) => plug.run(w, i, { targetLoc: ctx.dest }) ?? { events: [] }
  };
}

/** 诊断 / 断言用：本 intentType 今天有没有合法执行路径（纯读） */
export function hasIntentExecutor(intentType: NpcIntentType, world?: WorldState): boolean {
  if (INTENT_EXECUTORS[intentType] !== null) return true;
  if (!world || !isLivingNpcPluginEnabled(world, 'intent_executors')) return false;
  return EXTRA_INTENT_EXECUTORS.has(intentType) || BUILTIN_LIVING_INTENT_EXECUTORS[intentType] !== undefined;
}

/* ============================================================================
 * 六.3 十项校验（架构 §18.2）—— **纯函数**：不写世界、不产事件、不掷随机数
 * ========================================================================== */

export type NpcIntentValidation =
  | { ok: true }
  | { ok: false; reason: NpcIntentRejectReason };

interface CheckedIntent {
  ok: true;
  intent: NpcIntent;
  exec: NpcIntentExecutor;
  ctx: NpcIntentExecContext;
}

interface FailedIntent {
  ok: false;
  reason: NpcIntentRejectReason;
  /** 形状连合法 `NpcIntent` 都拿不到时（第 ① 条失败）是 `null` */
  shape: NpcIntent | null;
  /** 架构 §18.2 第 8 条：路线不可达 ⇒ **降级**（停留在原地），不是丢弃 */
  degraded?: boolean;
}

function tickOf(world: WorldState): number {
  const t = world.tick;
  return typeof t === 'number' && Number.isFinite(t) && t >= 0 ? Math.trunc(t) : 0;
}

/**
 * 十项校验的**唯一实现**（架构 §18.2 逐条；顺序与理由见下方注释）。
 *
 * ## 一处刻意的顺序调整（必须知道，否则会以为漏了一条）
 *
 * 正式清单是 ①…⑩，本实现把"**有没有执行器**"插在**第 ⑥ 条之后、第 ⑦ 条之前**：
 * 否则一条 `speak`（今天没有合法路径）会先被第 ⑦ / ⑧ 条以
 * `target_missing` / `route_unreachable` 拒掉 —— 那是一个**误导性**的理由。
 * "这条类型根本还不能执行"比"它的目标不存在"更根本。
 *
 * ## 三条口径（三处都踩过坑，所以写死）
 *
 * 1. **`unknown` 的事实 ≠ 成立**：第 ⑥ 条只认 `evaluateFact(...).truth === true`
 *    （`unknown` / `false` 一律拒）。
 * 2. **锚点在"未来"同样 stale**（第 ④ 条）：它不可能是"基于当时的世界"作出的决定。
 * 3. **玩家的存在无法在 domain 内确认**：`applyNpcIntent` 是 IO-free 的领域层函数，
 *    查不到在线名单。所以 `targetId` 指向一个**不在 `world.npc` 里的 id**（玩家 / 物品）
 *    一律判 `target_missing` —— **宁可明确拒绝，也不猜**（登记在 DECISIONS D-074）。
 */
function checkNpcIntent(world: WorldState, raw: unknown, options?: NpcIntentExecutionOptions): CheckedIntent | FailedIntent {
  /* ① 形状：闭集 / 双向白名单 / 明令禁止的数值键 / 数值域 */
  const intent = asNpcIntent(raw);
  if (!intent) return { ok: false, reason: 'invalid_shape', shape: null };

  /* ② actor 存在、是 NPC、未被冻结 */
  const st = world.npc[intent.actorId];
  const def = npcDefOf(world, intent.actorId);
  if (!st || !def) return { ok: false, reason: 'actor_unknown', shape: intent };
  if (st.departed === true) return { ok: false, reason: 'actor_departed', shape: intent };

  /* ③ actor 仍在 prerequisite.actorAt（若声明） */
  const pre = intent.prerequisite;
  if (pre?.actorAt !== undefined && st.loc !== pre.actorAt) {
    return { ok: false, reason: 'actor_off_prereq_loc', shape: intent };
  }

  /* ④ 世界版本锚点足够新鲜（`worldTick - basedOn <= STALE_TICKS`，未来锚点同样拒） */
  const now = tickOf(world);
  if (intent.basedOnWorldTick > now || now - intent.basedOnWorldTick > STALE_TICKS) {
    return { ok: false, reason: 'stale', shape: intent };
  }

  /* ⑤ 有效期未过 */
  if (now > intent.validUntilTick) return { ok: false, reason: 'expired', shape: intent };

  /* ⑥ prerequisite.factIds 仍成立（`evaluateFact` 是唯一口径） */
  for (const factId of pre?.factIds ?? []) {
    if (evaluateFact(world, factId).truth !== true) {
      return { ok: false, reason: 'fact_invalid', shape: intent };
    }
  }

  /* ---- 执行器查找（见上方"顺序调整"）---- */
  const causalPermit=options?.causalPermitFor?.(intent);
  const causal=acceptsCausalIntent(world,intent,causalPermit);
  const exec:NpcIntentExecutor|null=causal?{needsDestination:false,run:(w,i)=>({events:executeCausalIntent(w,i,causalPermit!)})}:resolveIntentExecutor(world, intent.intentType);
  if (exec === null) return { ok: false, reason: 'unsupported_type', shape: intent };

  /*
   * ★★ **F-2 / T-075：开场脚本尚未结清 ⇒ 核心因果 NPC 的位置类 Intent 一律拒绝。**
   *
   * 位置（刻意）在"执行器查找之后、⑦ 之前"，三条理由：
   *
   *  ① 今天本来就执行不了的类型（`speak` / `persist_goal` / …）应当继续报
   *     `unsupported_type` —— 那比"脚本还没结清"更根本，且保证本闸门**一个字节都不改**
   *     那 10 类既有的拒绝理由（有定向断言钉着）；
   *  ② 排在 ④ `stale` / ⑤ `expired` / ⑥ `fact_invalid` **之后**：一条过期的决定
   *     本来就是过期的，理由不该被新闸门顶掉（`[D4]` / `[D5]` / `[D6]` 断言一字未改）；
   *  ③ 排在 ⑦⑧⑨⑩ **之前**：闸门若放在最后，一条"落点不可达"的位置类 Intent 会先被
   *     降级成"停留原地"，而它其实**根本不该被受理**（配额也不该被吃掉）。
   *
   * 判据只有一条：`POSITION_INTENT_TYPES` 命中 **且** `causalScriptPending()`。
   * 后者是纯读、不看刻数（覆盖第 12 刻与 `rest(3)` 跳步），定义见 `causal-script.ts`。
   */
  if (POSITION_INTENT_TYPES.includes(intent.intentType) && causalScriptPending(world, intent.actorId)) {
    return { ok: false, reason: 'causal_script_pending', shape: intent };
  }
  /* ★ D-133：坐镇的人不受理位置类 Intent（位置与上一条同理：排在 ⑦⑧⑨⑩ 之前，不吃配额） */
  if (POSITION_INTENT_TYPES.includes(intent.intentType) && ((def.anchored === true &&
    !acceptsMentorAnchoredIntent(world,intent,options?.permitFor?.(intent)??{kind:'living_world'})) || isEscorted(world,intent.actorId) || partyNpcReserved(world,intent.actorId))) {
    return { ok: false, reason: 'actor_anchored', shape: intent };
  }
  if (POSITION_INTENT_TYPES.includes(intent.intentType) && npcDutyOf(world,intent.actorId)) {
    return {ok:false,reason:'duty_priority',shape:intent};
  }

  /* ⑦ target 仍存在（NPC 在 / 地点在）；声明了 targetExists 就必须给得出 targetId */
  if (intent.targetId !== undefined && world.npc[intent.targetId] === undefined) {
    return { ok: false, reason: 'target_missing', shape: intent };
  }
  if (intent.targetLocation !== undefined && LOCATIONS[intent.targetLocation] === undefined) {
    return { ok: false, reason: 'target_missing', shape: intent };
  }
  if (pre?.targetExists === true && intent.targetId === undefined) {
    return { ok: false, reason: 'target_missing', shape: intent };
  }
  const dest = intent.targetLocation
    ?? (intent.targetId !== undefined ? world.npc[intent.targetId]!.loc : undefined);
  if (exec.needsDestination && dest === undefined) {
    return { ok: false, reason: 'target_missing', shape: intent };
  }

  /* ⑧ 路线可达（复用 `stepToward` 首跳；不可达 ⇒ 降级为"停留在原地"） */
  const step = dest !== undefined && dest !== st.loc ? stepToward(st.loc, dest) : null;
  if (dest !== undefined && dest !== st.loc && step === null) {
    return { ok: false, reason: 'route_unreachable', shape: intent, degraded: true };
  }
  if (!staticNpcDef(intent.actorId) && dest !== undefined &&
    (!randomNpcMoveAllowed(world,intent.actorId,st.loc,dest) ||
      (step && !randomNpcMoveAllowed(world,intent.actorId,st.loc,step.dest)))) {
    return { ok: false, reason: 'route_unreachable', shape: intent, degraded: true };
  }

  /* ⑨ 境界 / tier 允许（tier0 / tier1 永不产生 AI Intent —— 与 `canRemote` 同一门槛） */
  const permit = options?.permitFor?.(intent);
  const simulationRule=acceptsRuleMove(world,intent,options?.ruleMovePermit);
  if ((options?.ruleMovePermit && !simulationRule) || (!causal && !simulationRule && (permit ? !acceptsLivingWorldIntent(world, intent, permit) : def.tier < 2 || intent.reason === 'living_world'))) {
    return { ok: false, reason: 'tier_not_allowed', shape: intent };
  }

  /* ⑩ 当日该 NPC 的 Intent 配额未超 */
  if (mentorRuleMove(world,intent,permit)?mentorRuleQuotaUsed(world,intent.actorId)>=MENTOR_RULE_DAILY_STEPS:quotaUsed(world, intent.actorId) >= INTENT_DAILY_QUOTA) {
    return { ok: false, reason: 'quota_exceeded', shape: intent };
  }

  return { ok: true, intent, exec, ctx: { dest, step } };
}

/**
 * ★ **十项校验的公开只读入口**（纯函数：不写世界、不产事件、不记配额）。
 *
 * 存在的唯一理由：让**每一条校验都能被单独打红**（TASKS.yaml 的 `required_tests`
 * 要求 ≥10 条「失败 → 零世界变化」的断言），而不必为每条校验造一个
 * "刚好只踩这一条"的世界去跑执行路径。
 *
 * ⚠️ 它**不是**第二个执行入口：执行只有 `applyNpcIntent()` / `applyNpcIntents()`，
 * 而它们与它走的是**同一个** `checkNpcIntent()`（一套判据、两处调用点）。
 */
export function validateNpcIntent(world: WorldState, raw: unknown, options?: NpcIntentExecutionOptions): NpcIntentValidation {
  const checked = checkNpcIntent(world, raw, options);
  return checked.ok ? { ok: true } : { ok: false, reason: checked.reason };
}

/* ============================================================================
 * 六.4 执行（唯一入口）—— 失败 ⇒ 零世界变化；成功 ⇒ 事件 + 世界变更
 * ========================================================================== */

/** 一条 Intent 的执行结果（失败也在这张形状里：理由闭集、可断言） */
export interface NpcIntentOutcome {
  /** 通过形状校验后的 Intent；连形状都没过（`invalid_shape`）时为 `null` */
  intent: NpcIntent | null;
  ok: boolean;
  reason: NpcIntentRejectReason | 'ok';
  /** 架构 §18.2 第 8 条：路线不可达 ⇒ 降级为停留原地（与"丢弃"区分） */
  degraded: boolean;
  /** 真的移动过的 NPC id（编排层据此维持 T-027「走动过的不做事」） */
  movedId?: string;
  events: GameEvent[];
}

/** 一批 Intent 的执行结果（`worldTick` 只用 `events` / `moved`） */
export interface NpcIntentBatchResult {
  events: GameEvent[];
  /** 本批真的移动过的 NPC id（升序、去重） */
  moved: string[];
  outcomes: NpcIntentOutcome[];
}

/**
 * 一条 Intent 的完整处置：校验 → 执行 → 记账。
 *
 * ⚠️ **顺序写死**：先校验、再执行、最后记配额。任何一处失败都**在写世界之前**返回 ——
 * 于是"执行到一半留下半状态"在结构上写不出来（成功分支里只有
 * `st.loc` / `st.moved` / 脏标记 / LOD 计划四处写，且没有可能抛的调用夹在中间）。
 */
function applyOne(world: WorldState, raw: unknown, options?: NpcIntentExecutionOptions): NpcIntentOutcome {
  const checked = checkNpcIntent(world, raw, options);
  if (!checked.ok) {
    return {
      intent: checked.shape,
      ok: false,
      reason: checked.reason,
      degraded: checked.degraded === true,
      events: []
    };
  }
  const ruleMove=mentorRuleMove(world,checked.intent,options?.permitFor?.(checked.intent));
  if(options?.ruleMovePermit && !consumeRuleMove(world,checked.intent,options.ruleMovePermit))
    return {intent:checked.intent,ok:false,reason:'tier_not_allowed',degraded:false,events:[]};
  const r = checked.exec.run(world, checked.intent, checked.ctx);
  /* ★ 配额记的是"**被受理**的 Intent"（含"已在目的地"这种已满足的），不是"移动次数" */
  if(ruleMove)chargeMentorRule(world,checked.intent.actorId);else chargeQuota(world, checked.intent.actorId);
  return {
    intent: checked.intent,
    ok: true,
    reason: 'ok',
    degraded: false,
    ...(r.movedId !== undefined ? { movedId: r.movedId } : {}),
    events: r.events
  };
}

/**
 * ★★ **NPC Intent 的唯一执行收口**（架构 §18.1 的签名）。
 *
 * ```
 * 形状 → 十项校验 → 执行器 → 世界变更 → GameEvent[]
 * ```
 *
 * 四条纪律：
 *  ① **任何一处失败 ⇒ 返回 `[]`，世界一个字节都不变**（绝不"执行一半"）；
 *  ② **失败即丢弃**（调用方已把整批 drain 出来，见 T-060 的队列契约）——
 *     "降级为规则行为"在这里是**结构性**的：本函数不拦着任何人，
 *     被拒的 NPC 与本 tick 的既有规则路径（`tickNpcMove` / `tickNpcAction`）**完全一致**；
 *  ③ **不掷随机数、不读时钟、不看玩家上下文**（源码守卫 + 定向断言各钉一条）；
 *  ④ **不写数据库、不 append 任意事件** —— 产出的事件由调用方交给 `persistBatch`。
 */
export function applyNpcIntent(world: WorldState, raw: unknown): GameEvent[] {
  return applyOne(world, raw).events;
}

/**
 * ★ **一批 Intent**（`worldTick` 唯一的调用点）—— 顺序 = `(seq, actorId)` 升序。
 *
 * ⚠️ 排序在这里（`compareIntents` 是唯一口径），**不在调用方** ——
 * 于是"打乱入队顺序 ⇒ 结果逐字节相同"这条性质在**执行层**也成立
 * （T-060 只在**消费**层证过它）。
 *
 * ⚠️ 本函数**不改队列、不产生新 Intent**：它收的是一个已经 drain 出来的快照
 * ⇒ 同一 tick 内"新产生的 Intent 被重入执行"在结构上写不出来。
 */
export function applyNpcIntents(world: WorldState, intents: readonly NpcIntent[], options?: NpcIntentExecutionOptions): NpcIntentBatchResult {
  const events: GameEvent[] = [];
  const outcomes: NpcIntentOutcome[] = [];
  const movedIds: string[] = [];
  for (const raw of [...intents].sort(compareIntents)) {
    const o = applyOne(world, raw, options);
    for (const e of o.events) events.push(e);
    if (o.movedId !== undefined) movedIds.push(o.movedId);
    outcomes.push(o);
  }
  return { events, moved: [...new Set(movedIds)].sort(), outcomes };
}

// G7 fixed-duty permissions are opaque and separate from Living World / model permits.
import {acceptsCausalIntent,executeCausalIntent,type CausalIntentPermit} from './ch3-causal-intent.ts';
