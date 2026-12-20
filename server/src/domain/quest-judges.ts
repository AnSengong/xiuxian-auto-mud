/**
 * 任务判据的**闭集**（M7-03）—— 主线第 7~11 级与 AI 提案只允许用这 6 种。
 * T-143 / D-169：固定章内回访另用 chapter1.chapterBeat（本批规则事件），
 * 不加入本模块的六种目标，不开放给 AI，不新增条件树或通用判据平台。
 *
 * 依据：`docs/M7-CHAPTER1-SPEC.md` **§1.1**（判据的可用集）· `TASKS.yaml` 的 M7-03
 * · 决策 `DECISIONS.md` **D-109**。取舍一句话：
 *
 * > **不许有第 7 种，也不许有"条件树"。** 每一级只写一个判断函数，
 * > 组合方式就是写**普通的 TS 代码**（`&&` / `||`）——
 * > ❌ 不做条件树 / 表达式语言 / DSL / 触发器 / Workflow Engine / 插件 / 通用框架。
 *
 * ============================================================================
 * 一、为什么是"闭集"，而不是"一个判断器接口"
 * ============================================================================
 *
 * 判据一多，最省事的做法是设计一个 `evaluate(expr, player)` 把条件**写进数据**。
 * 那正是本节要挡的东西：一旦条件变成数据，就会长出表达式语言、优先级、类型转换、
 * 错误处理……最后是一套没人守得住的通用框架（而且它**看不见**、`tsc` 也不再帮忙）。
 *
 * 所以这里反过来：**判据是有限的 6 个具名函数**，组合留给调用方写代码。
 * 代价是每加一条线要写几行 TS；收益是每一级的成立条件都**读得出来、测得到**。
 *
 * ============================================================================
 * 二、两条纪律（每一条都有定向断言）
 * ============================================================================
 *
 * 1. **只读服务端事实，绝不读动作入参。**
 *    `Action` 是从客户端提交的，`name` / `text` / `id` 都可以伪造。
 *    所以判据只读 `p.flags.talked` / `p.visited` / `p.items` / `p.realm` / `p.quests`
 *    以及**本次动作产出的事件**（那是服务端自己的产物）。
 *
 * 2. **不新增玩家状态。**
 *    `kill_enemy_key` 是这里最容易写坏的一个：直觉写法是给玩家挂一个"击杀计数"，
 *    但那需要新字段 + 改建表 + 改 Repository —— 而它要回答的问题只是
 *    「**本次动作**是否击杀了某个敌人」。所以它读**本次事件**，与既有的
 *    `exploredAt`（`questline.ts`）同一个套路：**零新状态**。
 *
 * 依赖方向：本模块只 import `types.ts` 与 `store.ts`（后者为 `itemCount`），
 * 不 import `questline.ts` —— 于是"线表"与"判据"可以各自独立演进，也不会成环。
 */
import type { GameEvent, Player } from './types.ts';
import { itemCount } from './store.ts';

/* ============================================================================
 * 六种判据（全部是纯函数：不掷骰、不写状态、不 IO）
 * ========================================================================== */

/** 境界 ≥ n（下标口径同 `REALMS`：0 = 凡人，1 = 炼气一层…） */
export function realmAtLeast(p: Player, n: number): boolean {
  return (p.realm ?? 0) >= n;
}

/**
 * 持有 ≥ n 件某物。
 *
 * ⚠️ 它是"**持有即成立**"——**不发也不收**。所以拿它当完成条件时要想清楚：
 * 玩家可能只是"恰好带着"，而不是"交出去了"。本作的口径是**只用它做信物**（问心帖 / 腰牌），
 * 不用它做"交货"（交货型支线一律改写成"做成一件事"，见规格 §5 的硬约束）。
 */
export function hasItem(p: Player, name: string, n = 1): boolean {
  return itemCount(p, name) >= n;
}

/**
 * **本次动作**产出的事件里，有没有一条"我击杀了 key 这个敌人"。
 *
 * 结构化来源：`actions/fight.ts` 的 `runEncounter` 在打赢时给 `unit_died` 事件打
 * **批内字段 `beastKey`**（与 `npcId` / `causeIndex` 同一档："批内有效、不落库"）。
 * 客户端**伪造不了**它 —— 它能提交的只有 `Action`，而 `Action` 里根本没有这个字段。
 *
 * ⚠️ 为什么走批内字段而不是 `semantic`：`semantic` 会经
 * `perception → observation` **写 NPC 的知识与记忆** ⇒ 等于"为叙事改世界事实"。
 * 判据只需要"本次动作"，批内字段正好是这个生命周期（理由见 D-106 ②）。
 */
export function killEnemyKey(
  events: readonly GameEvent[],
  playerId: string,
  key: string
): boolean {
  if (!key) return false;
  return events.some((e) => e.beastKey === key && e.actor === playerId);
}

/**
 * 与某 NPC 的**交谈次数** ≥ min（默认 1 = "说过话"）。
 *
 * ⚠️ `min > 1` 是给"同一条线里要用两次交谈"的场合准备的（例：问心两问）。
 * 只写 `talkNpc(p, id)` 两次是**错的** —— 判据是累计量，第二次会立刻成立。
 */
export function talkNpc(p: Player, id: string, min = 1): boolean {
  return (p.flags?.talked?.[id] ?? 0) >= min;
}

/** ★ T-196：这条支线他在选择卡上「应下」了（`flags.sideAccepted`，唯一写入口 `offer.chooseOffer`） */
export function sideAccepted(p: Player, line: string): boolean {
  return p.flags?.sideAccepted?.[line] === true;
}

/** 到过某地（读 `p.visited`，那是玩家私有的"我去过哪"） */
export function discoverLocation(p: Player, loc: string): boolean {
  return (p.visited?.[loc] ?? 0) > 0;
}

/** 某条线 ≥ n 级（用于跨线依赖，例：第 11 级要等第 10 级落账） */
export function questStage(p: Player, line: string, n: number): boolean {
  return (p.quests?.[line] ?? 0) >= n;
}

/* ============================================================================
 * 闭集本身的登记表
 * ========================================================================== */

/**
 * 判据的**名字 → 实现**。
 *
 * 它存在的唯一理由：让"只有这 6 种"这句话**可被断言**（有定向测试遍历它），
 * 也让 M7-07 的 `quest_proposal` 视图能把"可用判据"作为候选集合下发，
 * 而不是让模型自由发挥（那条属 M7-07，本模块只提供名单）。
 */
export const QUEST_JUDGES = {
  realm_at_least: realmAtLeast,
  has_item: hasItem,
  kill_enemy_key: killEnemyKey,
  talk_npc: talkNpc,
  discover_location: discoverLocation,
  quest_stage: questStage
} as const;

/** 判据种类名（稳定顺序 = 上面那张表的键序，供守卫与视图使用） */
export const QUEST_JUDGE_KINDS: readonly string[] = Object.keys(QUEST_JUDGES);
