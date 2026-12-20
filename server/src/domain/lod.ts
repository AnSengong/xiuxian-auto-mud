/**
 * Simulation LOD —— 「谁需要在这一次世界里被精细模拟」（M5-D / T-057）。
 *
 * 依据：`docs/DYNAMIC_WORLD_NPC_INTELLIGENCE_ARCHITECTURE.md` **§14**（Simulation LOD，
 * D-068 修订版）· `DECISIONS.md` **D-068 / D-069** · 用户 2026-09-21 的 T-057 施工口径。
 *
 * ============================================================================
 * 一、这个模块存在的理由：把五个被混称的概念拆开
 * ============================================================================
 *
 * T-057 之前，仓库里只有一个含混的 "freeze"。它同时被当成五件事用，于是：
 *   · 有玩家在旁边的 transient 照样走、照样消耗随机数（"冻结 ≠ 暂停世界"）；
 *   · 但 **NPC 有没有读者** 却实实在在改变了 NPC 学到什么（见 §四的红线）。
 * 本模块与 `runtime.persistBatch` 的出口分流一起，把下面五件事**分开**：
 *
 * | # | 概念 | 谁决定 | 在本仓库的落点 |
 * |---|---|---|---|
 * | 1 | Presentation Visibility | **读者**（可以依赖观察者） | `npc-lifecycle.isPresentationSuppressed` + `game/presentation.ts` |
 * | 2 | Simulation LOD | **current tier + 因果边界**（绝不看观察者） | 本文件 |
 * | 3 | Sleeping | 派生（无待办 ⇒ 不跑完整 NPC 逻辑） | 本文件 `deriveActivity` |
 * | 4 | Scheduled Wake-up | 派生（下个到期槽位 / 下个到期 tick） | 本文件 `nextMoveSlot` / `nextWakeTickOf` |
 * | 5 | Deterministic Catch-up | 到期即结清（**永远不重放、也不跳终值**） | 本文件 §六 |
 *
 * ============================================================================
 * 二、红线：观察者绝不能决定世界真值
 * ============================================================================
 *
 * ```
 * Player observation does not determine world truth.
 * ```
 *
 * 三条结构性保证（都由 `tests/lod.test.ts` 定向钉住）：
 *
 * 1. **本文件一次都不读 `state.player`**。"谁在看"进不来，"展示"也无从影响模拟。
 * 2. **随机数是纯函数**：`draw(world, domain, entityId, slot, purpose)` ——
 *    不看"上一条随机数消费了几次"，于是"少跑一次 NPC"**在数学上不可能**让别人的骰子错位。
 * 3. **跳过只发生在"已证明无因果边界"的槽位上**：见 §三。
 *
 * ============================================================================
 * 三、为什么"跳过"与"全扫"能跑出**逐字节相同**的结果
 * ============================================================================
 *
 * 这是本 TASK 最关键的一条论证（验收原文："同规则版本的全扫 reference 与 scheduler
 * 跑出相同因果状态"）。它成立的**唯一依赖**就是"随机数是纯函数"：
 *
 * ```
 * 旧世界（共享 Math.random）：掷不中的那一次**消耗了一个数** ⇒ 跳过它会让后面所有人错位。
 * 新世界（子种子）        ：gate(k) = f(worldSeed, rulesVersion, npcId, k, purpose)
 *                         ⇒ 掷不中的槽位**什么都不产生**（不写状态、不产事件）
 *                         ⇒ 跳过它与"评估后什么都不做"逐字节等价。
 * ```
 *
 * 于是 `nextMoveSlot` 只做一件事：**求出下一个 gate 通过的槽位**。它是纯函数，
 * 与"这一次有没有被评估"无关。注意三处容易写错的细节：
 *
 * - **模式不变性**：`gate` 的通过概率（`rate`）在两次成功之间**恒定** ——
 *   它只在 NPC 真的移动之后才可能变（`away` ↔ `home`）。所以"计划下一个成功槽位"
 *   在模式改变之前一直有效，模式一变就在**评估时**重算（见 `noteMoveEvaluated`）。
 * - **严格向前**：计划一律从 `已评估槽位 + 1` 起算，绝不把刚刚评估过的那一个再算进来。
 * - **有界**：`PLAN_HORIZON` 之内找不到成功槽位时返回"地平线"哨兵值，
 *   到那个槽位再评估一次并重排 —— 这不是"猜"，而是"睡到地平线再算"，
 *   与全扫的结果依然一致（地平线上那一次照样会走完整判断）。
 *
 * ============================================================================
 * 四、Sleeping / Active 是**派生**的，不落任何字段
 * ============================================================================
 *
 * 没有 `sleeping: boolean`，也没有 `nextWakeTick` 的 DB 列 —— 用户 §七 点名的
 * "双真相"（`sleeping=true` 而 `nextWakeTick` 已过）因此在结构上写不出来：
 *
 * ```
 * SLEEPING ⇔ 本演化没有到期槽位 ∧ 本次 tick 没有到期边界
 * ```
 *
 * 唯一的**缓存**是 `SCHEDULES`（`WeakMap<WorldState, …>`）：它只记"下一个成功槽位"，
 * **丢了只会多算一次，不会改结果**（见 §三）。所以它既不需要落库、也不属于世界状态 ——
 * 重启后按当前 `evolutionSeq` 重排，语义与"一直算到现在"完全一致。
 *
 * ============================================================================
 * 五、双时间单位（别把"跳过一次模拟"说成"世界只过了一刻"）
 * ============================================================================
 *
 * ```
 * world.tick        ← 每个 tick +1（rest(3) 就是 +3）        → TTL / Knowledge / 传播 / 耐心
 * world.evolutionSeq← 每次 worldTick +1（rest(3) 也只 +1）   → movement / action 的随机槽位
 * ```
 *
 * 世界时钟**永远连续、单调**；`sleep` 减少的只是"精细计算的频率"，
 * 绝不暂停时间，也绝不改变任何以 tick 计的寿命。
 *
 * ============================================================================
 * 六、Catch-up 契约（v1 的明确安全口径）
 * ============================================================================
 *
 * | 类别 | 处理 | 为什么安全 |
 * |---|---|---|
 * | A 可闭式/批量推进 | `tick` 计的 TTL / 冷却 / 到期边界：**只比大小，不迭代** | 它们是绝对期限（`learnedAt + ttl`、`spawnTick + TTL`），与"跑过几次模拟"无关 |
 * | B 必须离散产生 | 真实的 movement / action **成功机会**：到期就**逐个执行**（每次仍一跳） | 我们从不跳过"成功机会"，只跳过"掷不中"的槽位 —— 那些槽位本来就不产生任何东西 |
 * | C 可聚合 | 本 v1 **不做**聚合（没有可安全聚合的路径被证实） | 宁可多算，也不要"看起来快" |
 *
 * ⛔ **绝不做**：睡过一长段之后，用**现在的位置**回填那一段的传播 / 目击 / 跨地点接触。
 * 信息不瞬移 —— 没被实际模拟的接触，不能在醒来时补造（§14.6 / T-055 的红线）。
 * 本模块因此**不提供任何"补算历史"的入口**：没有 replay 函数，也没有 catch-up 游标。
 *
 * ============================================================================
 * 七、绝对禁止（out_of_scope，见 TASKS.yaml 的 T-057）
 * ============================================================================
 *
 * - ❌ 不做「有玩家的区域演化更快」（D-033 决策二的红线变体）。
 * - ❌ 不做停机墙钟补算（服务器关 8 小时 ≠ 世界自动过去 8 小时）。
 * - ❌ 不引入空间索引 / job queue / 分布式调度 / 消息中间件。
 * - ❌ 不调用任何 LLM（`this file must not import ai.ts`，由源码守卫钉住）。
 */
import type { WorldState } from './types.ts';
import { hashSeed, worldSeedOf } from './store.ts';
import { TRANSIENT_TTL_TICKS, spawnTickOf } from './npc-lifecycle.ts';
/* ★ **唯一**的 tier 来源（T-071）。本文件对 `npc-registry` 的依赖刻意收在这一行，
   于是"LOD 不许读 tier0 / staticNpcDef"这条守卫只需要审这一个 import。 */
import { npcDefOf } from './npc-registry.ts';

/* ============================================================================
 * 一、规则版本与随机槽位
 * ========================================================================== */

/**
 * **模拟规则版本（M5-D 起）**。
 *
 * 它参与两件事，两件都必须版本化：
 *
 * 1. **随机域的一部分**：`draw(...)` 把版本号喂进 `hashSeed`，于是"换规则 ⇒ 换轨迹"
 *    这件事是**显式**的（而不是"某次改动碰巧变了分布"）。这也让 T-057 的
 *    "版本化随机轨迹改变"（§14.4）在数据上可查：库里的 `sim_clock.rulesVersion`
 *    就是"这段演化是按哪一版规则跑的"。
 * 2. **升级锚点**：库里存的版本**小于**当前值时 ⇒ `evolutionSeq` 归零一次
 *    （旧档不拿 `world.tick` 冒充历史演化次数）。归零后立刻把新版本写回，
 *    于是**下一次重启读到的是当前版本**，不会每次启动都清空（用户 2026-09-21 裁决 5）。
 *
 * ⚠️ **1 → 2 是 T-057 自己那一次升级**：1 是"共享 Math.random"时代的隐式版本
 * （旧档的 `sim_clock` 键根本不存在，读出来就是 1）。
 */
export const RULES_VERSION = 2;

/** 旧档（没有 `sim_clock` 键、或版本不是数字）一律按这一版解释 */
export const LEGACY_RULES_VERSION = 1;

/** 一次 `worldTick` 的随机槽位 —— 世界演化游标（惰性字段，缺省 0） */
export function evolutionSeqOf(world: WorldState): number {
  const v = world.evolutionSeq;
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.trunc(v) : 0;
}

/**
 * 推进一次演化游标（`+1`）。
 *
 * **生产路径只有一处调用它**：`worldTick` 的第一行（于是"一次真正执行的世界演化 = 一个槽位"）。
 *
 * ⚠️ 本函数导出是给**测试与探针**用的：直接驱动 `tickNpcMove` / `tickNpcAction` 的调用方
 * （而不是经 `worldTick`）**必须在每次调用前推进一次** —— 否则它测的是"同一个槽位被评估两次"，
 * 而 LOD 会正确地跳过第二次（"一次演化只有一个机会"）。
 * 见 `tests/npc-lifecycle.test.ts` / `tests/npc-action.test.ts` 的 `evolveOnce` 夹具。
 */
export function advanceEvolution(world: WorldState): number {
  world.evolutionSeq = evolutionSeqOf(world) + 1;
  /*
   * ★ PERF-P1：游标一变，`world_meta` 的 `sim_clock` 键就脏了（不记的话，重启后游标回到旧值
   * ⇒ 同一个 NPC 的走动机会会被**重放**，那正是 T-057 要防的事）。
   *
   * ⚠️ **记账不写在这里**，而写在调用方 `world-tick.worldTick` —— 本文件有一条
   * "依赖面恰好四个模块"的结构守卫（`tests/lod.test.ts`），而 `worldTick` 是
   * **生产路径上唯一**推进游标的地方（见本函数上面的说明），收口在那里零信息损失。
   */
  return world.evolutionSeq;
}

/** 随机域 —— 闭集。**每个域各用各的子种子**，互不串扰 */
export const SIM_DOMAINS = ['move', 'action', 'world-event', 'presentation'] as const;
export type SimDomain = (typeof SIM_DOMAINS)[number];

/**
 * **一次抽取的确定性随机值** —— 本 TASK 对"RNG 隔离"的全部实现。
 *
 * ```
 * quality(spawn) 用的是这个口径：hashSeed(worldSeed, domain, entityId, slot, purpose) —— 纯函数，无状态。
 * ```
 *
 * 三条性质（都是**结构性**的，不靠自觉）：
 *
 * - **不碰 `Math.random`**：与"上一条随机数消费了几次"彻底解耦 ⇒ 少跑一个 NPC
 *   在数学上不可能让别人的骰子错位（这是 T-057 点名的最大技术风险）。
 * - **只依赖 (worldSeed, rulesVersion, domain, entityId, slot, purpose)**：
 *   与 `Object.keys` 的遍历顺序、与"别的实体有没有被执行"、与展示次数**一律无关**。
 * - **同一槽位必同值**：所以"跳过槽位 k"与"评估槽位 k 后发现掷不中"等价（见文件头 §三）。
 *
 * ⚠️ `entityId` 用**字符串**（`npcId`）而不是下标：下标会随遍历顺序变，那正是要避免的。
 */
export function draw(
  world: WorldState,
  domain: SimDomain,
  entityId: string,
  slot: number,
  purpose: string
): number {
  return (hashSeed(worldSeedOf(world), RULES_VERSION, domain, entityId, slot, purpose) >>> 0) / 0x100000000;
}

/* ============================================================================
 * 二、调度缓存（纯派生，丢了只多算一次）
 * ========================================================================== */

/**
 * 一个 NPC 的两个"下次到期槽位" + **计划成立时观察到的模式**。
 *
 * `move` / `action` 的意义不同（见 §三）：
 *   · `move`   = 下一个 `gate` 通过的槽位；**模式一变就要重排**（`away` ↔ `home`）。
 *   · `action` = 下一个 `gate` 通过的槽位；与 loc 无关（`atWork` 在评估时才看），
 *                所以它**不需要**因移动而重排。
 *
 * ## 为什么必须记 `loc` / `tier`（这一条是实测补上的，不是洁癖）
 *
 * §三 的"模式不变性"只对**只有 `tickNpcMove` 会改 loc** 的世界成立。一旦有别的路径
 * 改了某个 NPC 的 `loc`（T-056 的地区演化会；测试与探针也会），
 * 缓存里那个"下一个成功槽位"就是**按旧模式算的** —— 继续信任它会让这个 NPC
 * 该走的时候不走，于是 scheduler 与全扫 reference **不再等价**。
 *
 * 实测来源：`npc-home.test.ts` 的"歇一次等到他回来"样本把路人手工挪回街上之后，
 * 观测到的归家率从 60% 掉到 14%（= `MOVE_RATE[1]`），因为计划还按"在店里"算。
 *
 * 修法：把**观察时的 `loc` / `tier`** 一起记下来，`moveDue` 先用两次字段比较
 * 判"计划还作不作数"。这两个比较都是 O(1) 的属性读取，**不需要 `npcDefOf`**
 * —— 快路径的开销没有变。
 *
 * ⚠️ `tier` 记的是**运行时覆盖值**（`NpcState.tier`，通常是 `undefined`）。
 * 静态表的出身 tier 永不改变，所以它与"当前 tier"的差异只可能来自运行时覆盖 ——
 * 那正是需要重排的那种变化（T-046 的同形陷阱）。
 */
interface Schedule {
  move: number;
  action: number;
  /** 计划成立时该 NPC 所在的地点 */
  loc: string | undefined;
  /** 计划成立时该 NPC 的运行时 tier 覆盖 */
  tier: number | undefined;
}

/**
 * 调度缓存。**按世界对象隔离**（`WeakMap`）—— 于是多个测试世界互不污染，
 * 世界对象被回收时缓存自然消失，也不存在"跨世界的游标串到别人身上"。
 *
 * ⚠️ 它**不是世界状态**：不进 `WorldState`、不落库、不参与 parity 快照。
 * 理由见文件头 §四（丢了只多算一次）。
 */
const SCHEDULES = new WeakMap<WorldState, Map<string, Schedule>>();

function scheduleMap(world: WorldState): Map<string, Schedule> {
  let m = SCHEDULES.get(world);
  if (!m) { m = new Map(); SCHEDULES.set(world, m); }
  return m;
}

/** 清掉某个世界的调度缓存（世界被清空 / 测试要重排时用） */
export function clearSchedules(world: WorldState): void {
  SCHEDULES.delete(world);
}

/**
 * 计划地平线：在多少个槽位之内找不到"成功机会"就认输，睡到地平线再重排。
 *
 * 1024 的取法：最慢的档位是 tier2 的 `MOVE_RATE = 0.06`，
 * `(1-0.06)^1024 ≈ e^-61` —— 也就是说"1024 个槽位里一次都不中"的概率低于 10^-26，
 * 实际上永远走不到地平线那一支。它是**保险丝**，不是常态路径。
 */
export const PLAN_HORIZON = 1024;

/**
 * 求出"从 `from` 起第一个 gate 通过的槽位"（`[from, from+PLAN_HORIZON)`）。
 * 找不到 ⇒ 返回 `from + PLAN_HORIZON`（睡到地平线，届时再评估一次并重排）。
 *
 * ⚠️ `rate <= 0` ⇒ 恒不通过：返回 `Infinity` 之外的**有限**大值没有意义，
 * 这里统一返回 `from + PLAN_HORIZON`，让调用方在 p=0 的档位上也能定期复核
 * （例如 tier 被运行时抬高、或 `away` 状态变化）。
 */
export function planNextSlot(
  world: WorldState,
  domain: SimDomain,
  npcId: string,
  rate: number,
  from: number
): number {
  if (!(rate > 0)) return from + PLAN_HORIZON;
  for (let k = from; k < from + PLAN_HORIZON; k++) {
    if (draw(world, domain, npcId, k, 'gate') <= rate) return k;
  }
  return from + PLAN_HORIZON;
}

/* ============================================================================
 * 三、LOD 模式：scheduler（默认）与 reference（全扫）
 * ========================================================================== */

/**
 * `reference` = **每一个 NPC 每一次演化都走完整判断**（T-057 之前的形状）。
 *
 * 它存在**只为一件事**：验收原文要求"同规则版本的全扫 reference 与 scheduler
 * 跑出相同因果状态"。有了这个开关，两条路可以在**同一份代码**上对照 ——
 * 而不是"另写一个全扫版本"（那会立刻长出第二套实现，两者迟早漂移）。
 *
 * 默认值是 `'scheduler'`（生产路径）。参照模式**只应该在测试 / 探针里**临时打开，
 * 并且必须用 `withLodMode('reference', …)` 而不是手动赋值 —— 那里有 try/finally 兜底，
 * 泄漏的模式会让后面的用例静默地走全扫（"性能测试全绿但生产很慢"这类坑）。
 */
export type LodMode = 'scheduler' | 'reference';

let mode: LodMode = 'scheduler';

export function lodMode(): LodMode {
  return mode;
}

/** 在 `mode` 下跑一段代码，跑完无论成败都还原（**唯一**允许改模式的地方） */
export function withLodMode<T>(next: LodMode, fn: () => T): T {
  const prev = mode;
  mode = next;
  try {
    return fn();
  } finally {
    mode = prev;
  }
}

/* ============================================================================
 * 四、到期判断与"评估后重排"
 * ========================================================================== */

/**
 * 本演化这个 NPC **要不要跑完整的 movement 逻辑**。
 *
 * `reference` 模式恒 `true`（全扫）；`scheduler` 模式只做**三次数字/引用比较**。
 *
 * ⚠️ **这一步刻意不做 `npcDefOf`** —— 那正是 LOD 省下来的开销本身：
 * 定义解析要构造整个 `ResolvedNpc`（动态 NPC 还要现派生姓名与台词），
 * 而"该不该醒"只需要一个已缓存的槽位数字（架构 §14.3 的"O(N) 比较数字可接受"）。
 *
 * ⚠️ `loc` / `tier` 一旦与计划成立时不同，就判**到期**（见 `Schedule` 的说明）：
 * 模式可能被别的路径改过，旧计划不再作数。这是"与全扫等价"的必要条件。
 */
export function moveDue(world: WorldState, npcId: string): boolean {
  if (mode === 'reference') return true;
  const s = SCHEDULES.get(world)?.get(npcId);
  if (!s) return true;                       /* 没有计划 ⇒ 必须评估一次（新 NPC / 重启） */
  const st = world.npc[npcId];
  if (s.loc !== st?.loc || s.tier !== st?.tier) return true;   /* 计划失效 ⇒ 重排 */
  return evolutionSeqOf(world) >= s.move;
}

/** 同 `moveDue`，作用于 action 通道（action 的 gate 只吃 tier，但同样要防计划失效） */
export function actionDue(world: WorldState, npcId: string): boolean {
  if (mode === 'reference') return true;
  const s = SCHEDULES.get(world)?.get(npcId);
  if (!s) return true;
  const st = world.npc[npcId];
  if (s.loc !== st?.loc || s.tier !== st?.tier) return true;
  return evolutionSeqOf(world) >= s.action;
}

/** 记下"这次评估时观察到的模式"（两个重排入口共用） */
function stamp(s: Schedule, world: WorldState, npcId: string): void {
  const st = world.npc[npcId];
  s.loc = st?.loc;
  s.tier = st?.tier;
}

/**
 * movement 通道评估完之后重排。
 *
 * `rate` 必须是**评估当时**那一个模式下的概率（`away` 用 `HOME_RETURN_RATE`，
 * 否则用 `MOVE_RATE[tier]`）—— 模式一变就要重排，这是 §三 的第二条细节。
 */
export function noteMoveEvaluated(world: WorldState, npcId: string, rate: number): void {
  const s = scheduleMap(world).get(npcId) ?? { move: 0, action: 0, loc: undefined, tier: undefined };
  s.move = planNextSlot(world, 'move', npcId, rate, evolutionSeqOf(world) + 1);
  stamp(s, world, npcId);
  scheduleMap(world).set(npcId, s);
}

/** action 通道评估完之后重排（与 loc 无关，但同样要盖模式戳，供下次校验） */
export function noteActionEvaluated(world: WorldState, npcId: string, rate: number): void {
  const s = scheduleMap(world).get(npcId) ?? { move: 0, action: 0, loc: undefined, tier: undefined };
  s.action = planNextSlot(world, 'action', npcId, rate, evolutionSeqOf(world) + 1);
  stamp(s, world, npcId);
  scheduleMap(world).set(npcId, s);
}

/** 诊断：这个 NPC 当前的两个到期槽位（没有计划时返回 `undefined`） */
export function scheduleOf(world: WorldState, npcId: string): { move: number; action: number } | undefined {
  const s = SCHEDULES.get(world)?.get(npcId);
  return s ? { move: s.move, action: s.action } : undefined;
}

/* ============================================================================
 * 五、Sleeping 的派生 + Scheduled Wake-up
 * ========================================================================== */

/** 派生出来的激活度。**没有持久字段** —— 它每次现算（用户 §七） */
export type NpcActivity = 'active' | 'sleeping';

/** 一个 NPC 为什么还需要被唤醒（诊断用；不参与任何判定） */
export type WakeReason = 'move-due' | 'action-due' | 'lifecycle-deadline' | 'knowledge-deadline' | 'causal-deadline';

/** 派生活跃度的结果（诊断用） */
export interface NpcActivityView {
  npcId: string;
  activity: NpcActivity;
  nextMoveSlot: number;
  nextActionSlot: number;
  /** 下一个以 **tick** 计的到期边界；`undefined` = 没有已登记的边界 */
  nextWakeTick: number | undefined;
  reasons: WakeReason[];
}

/** 耐心每多少刻减一（`world-tick.tickPatience` 的周期，tier3 的因果期限） */
export const CAUSAL_PATIENCE_PERIOD = 10;

/**
 * 下一个以 **tick** 计的到期边界（`min` 于所有"已登记的时间期限"）。
 *
 * 只接**当前真正存在**的期限（用户 §八 的"只接当前真正存在的 wake 原因"）：
 *
 * | 来源 | 期限 | 谁写的 |
 * |---|---|---|
 * | transient 生命周期 | `spawnTick + TRANSIENT_TTL_TICKS` | T-048 生成 / T-073 回收 |
 * | Knowledge 寿命 | `learnedAt + ttl`（只取**带 ttl** 的那几条） | T-050 / T-055 |
 * | tier3 因果线 | 下一个 10 刻边界（耐心要减一） | `tickPatience` |
 *
 * ⛔ **不接** Quest / Cognition / AI / Mainline 的期限 —— 它们今天不存在
 * （用户 §八：「不要把未来提前塞进 scheduler」）。
 *
 * ⚠️ 返回值是**参考值**：它只用于派生活跃度与诊断。当前生产路径里
 * `tickClock` 的周期判定本来就逐 tick 跑（成本 O(1)），所以这个边界
 * **不是**"跳过 tickClock 的依据"——它回答的是"这个 NPC 还值不值得被精细模拟"。
 */
export function nextWakeTickOf(world: WorldState, npcId: string): number | undefined {
  const st = world.npc[npcId];
  if (!st) return undefined;
  const now = typeof world.tick === 'number' && Number.isFinite(world.tick) ? Math.trunc(world.tick) : 0;
  let best: number | undefined;

  const note = (v: number | undefined): void => {
    if (v === undefined || !Number.isFinite(v)) return;
    if (best === undefined || v < best) best = v;
  };

  const born = spawnTickOf(world, npcId);
  if (born !== undefined) note(born + TRANSIENT_TTL_TICKS + 1);

  if (Array.isArray(st.knowledge) && st.knowledge.length) {
    for (const k of st.knowledge) {
      /* ★ T-092：旧知识（无 origin）在迁移前不被 TTL 维护 ⇒ 也不构成唤醒期限 */
      if (!k || k.origin === undefined || typeof k.ttl !== 'number' || !Number.isFinite(k.ttl)) continue;
      note(k.learnedAt + k.ttl);
    }
  }

  /* tier3：耐心在 10 刻边界上递减，所以"下一个到期边界"就是下一个 10 的倍数 */
  if (st.patience !== undefined) {
    note(Math.floor(now / CAUSAL_PATIENCE_PERIOD) * CAUSAL_PATIENCE_PERIOD + CAUSAL_PATIENCE_PERIOD);
  }

  return best;
}

/**
 * **派生活跃度**（本模块对 "sleeping" 的唯一定义）。
 *
 * ```
 * ACTIVE   ⇔ 本演化有到期槽位（move / action 之一） ∨ 本次 tick 有到期边界
 * SLEEPING ⇔ 两者皆无
 * ```
 *
 * ⚠️ 它**不读 `state.player`**、也不读在线名单 —— 玩家在不在都不改变这个结果
 * （这正是"观察者不决定世界真值"的落点）。tier 只经
 * `npcDefOf(world,id).tier` 读**当前值**，绝不读 `identity.tier0`
 * （T-046 的同形陷阱，D-053 决策三）。
 *
 * 分档语义（架构 §14.2，v1 实际执行目标）：
 *
 * | current tier | 本文件的实际行为 |
 * |---|---|
 * | T0 Background | 最轻：只有"下一个成功机会"到期才跑完整逻辑；无行为表则本就没有 action 机会 |
 * | T1 Simulated | 同上（规则模拟，按到期机会执行；**零 LLM**） |
 * | T2 Important | 同上，但 `MOVE_RATE` 更低 ⇒ 到期更稀疏、精细评估更少 |
 * | T3 Core Causal | **不走 movement**（`MOVE_RATE = 0`），由因果线专属驱动；耐心按 10 刻结算 |
 */
export function deriveActivity(world: WorldState, npcId: string): NpcActivityView {
  const seq = evolutionSeqOf(world);
  const s = SCHEDULES.get(world)?.get(npcId);
  const nextMoveSlot = s ? s.move : seq;          /* 没有计划 ⇒ 视为立刻到期 */
  const nextActionSlot = s ? s.action : seq;
  const nextWakeTick = nextWakeTickOf(world, npcId);
  const now = typeof world.tick === 'number' && Number.isFinite(world.tick) ? Math.trunc(world.tick) : 0;

  const reasons: WakeReason[] = [];
  if (seq >= nextMoveSlot) reasons.push('move-due');
  if (seq >= nextActionSlot) reasons.push('action-due');
  if (nextWakeTick !== undefined && now >= nextWakeTick) {
    if (Array.isArray(world.npc[npcId]?.knowledge) && world.npc[npcId]!.knowledge!.some((k) => k?.origin !== undefined && typeof k?.ttl === 'number')) {
      reasons.push('knowledge-deadline');
    }
    if (spawnTickOf(world, npcId) !== undefined) reasons.push('lifecycle-deadline');
    if (world.npc[npcId]?.patience !== undefined) reasons.push('causal-deadline');
  }

  return {
    npcId,
    activity: reasons.length ? 'active' : 'sleeping',
    nextMoveSlot,
    nextActionSlot,
    nextWakeTick,
    reasons
  };
}

/* ============================================================================
 * 六、Instrumentation（只诊断，**绝不**反向影响模拟）
 * ========================================================================== */

/**
 * ★ **诊断快照**：把"现在多少人睡着 / 醒着"写进统计。
 *
 * ⚠️ 它是 **O(总 NPC 数)** 的，所以**绝不在热路径上调用** ——
 * 只有 benchmark / 探针 / 调试口在**计时区间之外**调它一次。
 * 热路径（`tickNpcMove` / `tickNpcAction` / `settleLifecycleBoundary`）填的是
 * `evaluatedNpc` / `skippedNpc` / `wakeCount` / … 那些"顺手就能记"的数。
 *
 * 为什么不把这件事塞进热路径：那会把"省下来的 O(N) 解析"原样加回去 ——
 * 一个诊断字段让 LOD 失去意义，是最容易被忽略的那种回退。
 */
export function snapshotActivityDiagnostics(world: WorldState, stats: SimulationStats): void {
  let sleeping = 0;
  let active = 0;
  for (const id of Object.keys(world.npc)) {
    if (deriveActivity(world, id).activity === 'sleeping') sleeping++;
    else active++;
  }
  stats.sleepingNpc = sleeping;
  stats.activeNpc = active;
}

/**
 * 轻量模拟统计 —— T-056 / M5-E 会继续用它（用户 §二十三）。
 *
 * ★ **唯一纪律：它只读不写世界。** 本模块与调用方都只做 `+= 1`；
 * 没有任何分支读它的值来决定"要不要跑"。有一条定向断言钉住
 * 「同一个世界跑两遍，开统计与不开统计的世界指纹逐字节相同」。
 *
 * ⚠️ 默认值是 `undefined`（调用方不传就完全没有开销），**不是**一个共享的可变对象
 * —— 共享对象会让两个并发世界的计数互相污染。
 */
export interface SimulationStats {
  /** 本次投入统计的演化序号（= `evolutionSeqOf(world)`） */
  evolutionSeq: number;
  /** 被完整评估过的 NPC 次数（movement + action 两通道各自计一次） */
  evaluatedNpc: number;
  /** 被 LOD 跳过的 NPC 次数（"这个槽位没有事"） */
  skippedNpc: number;
  /**
   * 派生为 sleeping / active 的 NPC 数。
   *
   * ⚠️ 这两个字段**不由热路径填**（那会把省下来的 O(N) 原样加回去）——
   * 由 `snapshotActivityDiagnostics()` 在**计时区间之外**填一次。取不到时留在 0。
   */
  sleepingNpc: number;
  /** 见 `sleepingNpc`（同一处填） */
  activeNpc: number;
  /** 到期而被唤醒的通道次数（movement + action 各自的"到期评估"） */
  wakeCount: number;
  /** 结清的到期边界数（v1：到期即结清 ⇒ 恒等于 `wakeCount`；字段留给 T-056 的批量结算） */
  catchUpCount: number;
  /** 本演化产出的事件数（权威 + 展示） */
  eventCount: number;
  /** 其中权威事件数 */
  authoritativeEvents: number;
  /** 其中展示事件数 */
  presentationEvents: number;
  /** movement 通道的评估次数 */
  moveEvaluated: number;
  /** action 通道的评估次数 */
  actionEvaluated: number;
  /** lifecycle 回收扫描过的候选数（这条路径**仍是 O(N)**，如实计数） */
  lifecycleCandidates: number;
  /** 传播评估过的候选三元组数 */
  propagationCandidates: number;
  /** 实际传播条数 */
  propagationHits: number;
  /** 落库写入次数（SQL execute 次数）；纯内存路径恒 0 */
  dbWrites: number;
  /* ---- M5-D / T-056：世界演化的三个计数器（只诊断，绝不反向影响模拟） ---- */
  /** 本次演化真正消费掉的**周期实例**数（0 = 没到边界 / 已消费过） */
  evolutionCycles: number;
  /** 世界演化产出的**规则原因事件**数（每条真的改了世界的规则各一条） */
  evolutionRuleEvents: number;
  /** 世界演化产出的**跨档转换事件**数 */
  evolutionTransitions: number;
}

export function createSimulationStats(): SimulationStats {
  return {
    evolutionSeq: 0,
    evaluatedNpc: 0,
    skippedNpc: 0,
    sleepingNpc: 0,
    activeNpc: 0,
    wakeCount: 0,
    catchUpCount: 0,
    eventCount: 0,
    authoritativeEvents: 0,
    presentationEvents: 0,
    moveEvaluated: 0,
    actionEvaluated: 0,
    lifecycleCandidates: 0,
    propagationCandidates: 0,
    propagationHits: 0,
    dbWrites: 0,
    evolutionCycles: 0,
    evolutionRuleEvents: 0,
    evolutionTransitions: 0
  };
}

/* ============================================================================
 * 七、查询：当前 tier（**唯一**口径）
 * ========================================================================== */

/**
 * 这个 NPC 此刻的 LOD 分档。
 *
 * ⚠️ **只经注册表**：`npcDefOf(world, id).tier` —— 它是"运行时覆盖 → 身份 → 静态表
 * → 动态兜底"的唯一出口。**绝不**读 `identity.tier0` / `staticNpcDef().tier`：
 * 那是出身值，把运行时抬到 tier3 的人降级成背景 NPC 只需一行错代码
 * （T-046 发现的同形陷阱，D-053 决策三；T-057 的 required_tests 点名要求一条定向断言）。
 *
 * ⚠️ 本函数**不 import npc-registry 的静态子集**：一旦有人在这里用 `staticNpcDef`，
 * 动态 NPC 会全部落进"静态表外 ⇒ 解析不出 ⇒ 无 LOD"的兜底分支，
 * 而那条分支**恰好看起来很正常**（返回 0）。所以宁可让它解析失败时返回 `0`
 * 并当场被测试抓住（"解析不出"在 `npcDefOf` 里是 `null`，不是 0）。
 */
export function currentTierOf(world: WorldState, npcId: string): 0 | 1 | 2 | 3 {
  const def = npcDefOf(world, npcId);
  if (!def) return 0;
  return def.tier;
}
