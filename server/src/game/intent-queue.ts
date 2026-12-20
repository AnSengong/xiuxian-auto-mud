/**
 * Intent Queue —— **NpcIntent 的承载与消费顺序**（M5-E / T-060）。
 *
 * 依据：`docs/DYNAMIC_WORLD_NPC_INTELLIGENCE_ARCHITECTURE.md` **§17 / §18.3** ·
 * `TASKS.yaml` 的 T-060 · 上游 `domain/npc-intent.ts`（T-060 的契约）。
 *
 * ============================================================================
 * 一、它只做四件事（**不是** NPC Scheduler）
 * ============================================================================
 *
 * | 职责 | 实现 |
 * |---|---|
 * | **承载** | `IntentQueue.items`（纯数据，一个数组） |
 * | **排序** | `(seq, actorId)` —— 唯一口径在 `npc-intent.compareIntents` |
 * | **生命周期** | `consumeIntents()` 消费即取走（`drain` 语义） |
 * | **去重** | 同 `(seq, actorId)` 已在队列 ⇒ 拒（不重复、不刷新） |
 *
 * ⛔ **明确不做**：不做调度器、不做优先级、不做重试、不做超时管理、不做"什么时候该跑" ——
 * "什么时候执行、执行得通不通"归 **T-061 的 `applyNpcIntent()`**（它排在 `worldTick` 最前）。
 *
 * ============================================================================
 * 二、为什么消费是 `drain` 而不是 `peek`（一个容易写错的地方）
 * ============================================================================
 *
 * `applyNpcIntent()` 会对每条 Intent **重新校验**（位置 / 目标 / 可达 / 世界版本 / 前置事实），
 * 不通过就丢弃。**丢弃掉的也必须离开队列** —— 否则一条永远不成立的 Intent 会每 tick
 * 被重新校验一次，永远占着额度，而"队列长度"这个诊断数字也就永远不降。
 * ⇒ 消费语义是**取走整批**，不是"取走成功的那些"。
 *
 * ============================================================================
 * 三、内存 + 不持久化（架构 §25 明确：Intent Queue 不持久化、可重建）
 * ============================================================================
 *
 * ```
 * | Intent Queue | 必须持久化 ❌ | 可缓存 ✅ | 可重建 ✅（丢了就丢，NPC 下次再想） |
 * ```
 *
 * 所以本模块**没有**任何落库代码、**没有**任何对 `WorldState` 的读写 ——
 * `IntentQueue` 是一个**独立的纯数据容器**（由调用方持有）。
 * "可选落盘"若要实现，属于 T-062 的框架层，**不在本 TASK**（不新增大型队列基础设施）。
 *
 * ============================================================================
 * 四、三条不可让步的性质（各有定向断言）
 * ============================================================================
 *
 * 1. **入队即校验**：`enqueueIntent()` 收 `unknown`，过 `asNpcIntent()` 才进队 ——
 *    闭集外的 `intentType` / 白名单外的键 / 非法数值**在入口就被拒**。
 * 2. **顺序确定**：给定队列内容，消费顺序恒为 `(seq, actorId)` 升序 ——
 *    **打乱入队顺序，消费结果逐字节相同**。
 * 3. **空队列是纯 no-op**：`consumeIntents()` 返回 `[]`，不改世界、不产事件、不抛异常
 *    （"队列为空时与现状等价"就落在这条上）。
 */
import { asNpcIntent, compareIntents } from '../domain/npc-intent.ts';
import type { NpcIntent } from '../domain/npc-intent.ts';

/**
 * 队列上界（防"AI 一次吐出一万条"这类坏法）。
 *
 * 128 的取法：tier2/tier3 一共 ≤ 34 个（24 transient + 32 persistent dynamic 的上界以内），
 * 每个一轮最多几条 ⇒ 队列正常长度是个位数。128 是**保险丝**，不是运行长度。
 * 满额时**确定性拒绝**（不驱逐已有条目）—— 与 T-058 的机会队列同一条口径。
 */
export const MAX_INTENT_QUEUE = 128;

/**
 * 队列容器（**纯数据**）。
 *
 * 为什么是"由调用方持有"而不是模块单例：单例会让两个测试世界互相污染，
 * 也会让"队列为空"这件事变成一个**全局隐式状态**（parity 与单测都会因此不可复现）。
 * 显式持有 ⇒ 每个调用方（将来的 T-062 runner、每个测试）各有一份，互不干扰。
 */
export interface IntentQueue {
  items: NpcIntent[];
}

export function createIntentQueue(): IntentQueue {
  return { items: [] };
}

/** 入队结果（闭集；调用方按它分流，不许靠"看队列长度变没变"猜） */
export type EnqueueOutcome =
  | 'ok'          /* 已入队 */
  | 'invalid'     /* 形状不合法（闭集外 / 多余键 / 非法数值）—— 拒 */
  | 'full'        /* 队列满额（确定性拒绝，不驱逐已有条目） */
  | 'duplicate';  /* 同 (seq, actorId) 已在队列 —— 不重复、不刷新 */

function hasDuplicate(q: IntentQueue, i: NpcIntent): boolean {
  for (const x of q.items) {
    if (x.seq === i.seq && x.actorId === i.actorId) return true;
  }
  return false;
}

/**
 * 入队（**唯一入口**）。收 `unknown`：调用方（AI 网关 / 测试）不该被信任成"已经校验过"。
 *
 * 顺序写死：`invalid → duplicate → full → ok`
 * （先做**最便宜且与容量无关**的校验，再判重、最后判容量 —— 于是"满了"这件事
 * 不会掩盖"这条本来就是坏的"，诊断信息更有用）。
 */
export function enqueueIntent(q: IntentQueue, raw: unknown): EnqueueOutcome {
  const intent = asNpcIntent(raw);
  if (intent === null) return 'invalid';
  if (hasDuplicate(q, intent)) return 'duplicate';
  if (q.items.length >= MAX_INTENT_QUEUE) return 'full';
  q.items.push(intent);
  return 'ok';
}

export function queueSize(q: IntentQueue): number {
  return q.items.length;
}

/**
 * 只读视图：按 `(seq, actorId)` 升序（**不消费、不改队列**）。诊断 / 测试用。
 *
 * ⚠️ 它返回的是**排序后的副本**，所以调用方改不动队列内部的顺序 ——
 * "顺序"这件事只有一个口径（`compareIntents`），不允许在别处摆弄数组。
 */
export function peekIntents(q: IntentQueue): NpcIntent[] {
  return [...q.items].sort(compareIntents);
}

/**
 * ★ **消费**：按 `(seq, actorId)` 升序取走**整批**并清空队列。
 *
 * - 队列为空 ⇒ 返回 `[]`，**什么也不做**（不改世界、不产事件、不抛）；
 * - 非空 ⇒ 返回排序后的那一批，队列随即为空（下一轮不会被重复消费）。
 *
 * ⚠️ **它不执行任何 Intent** —— 执行归 T-061。本函数只回答"这一批、按这个顺序"。
 */
export function consumeIntents(q: IntentQueue): NpcIntent[] {
  if (!q.items.length) return [];
  const batch = [...q.items].sort(compareIntents);
  q.items.length = 0;
  return batch;
}

/** 清空（测试 / 重置世界时用；语义与"消费掉但不返回"等价） */
export function clearIntentQueue(q: IntentQueue): void {
  q.items.length = 0;
}
