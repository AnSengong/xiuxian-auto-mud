/**
 * 世界演化 —— **编排层**。
 *
 * T-024 把它拆成了三块（**纯结构拆分，行为一字未改**，由 `tools/parity-check.ts` 的哈希守）：
 *   · `npc-move.ts` —— NPC 走动（归属地 / 回程 / 在店率）        ← T-027 共享
 *   · `rumor.ts`    —— 传闻的提纯与开局播种                      ← T-026 独占
 *   · 本文件        —— 只剩三件事：**编排**、时钟判定、因果线（tier3 专属）
 *
 * ⚠️ T-026 起，**传闻不再由本文件驱动**：提纯需要事件的真实 id，
 * 而那要等落库（见 `rumor.ts` 文件头）。调用点搬到了 `game/runtime.ts` 的 `persistBatch`。
 * 所以下面的扩展点名单里已经没有它 —— 这不是漏写。
 *
 * 原则（没变）：
 *  - 普通 NPC 优先规则模拟（tier0 纯规则，永不调用 LLM）。
 *  - 本模块只往 events 里追加事实，**不改动玩家位置**，也不做 IO。
 *  - 世界是共享的：所有玩家看到同一份 WorldState（M2 核心）。
 *
 * T-024 新增的一条原则（M4 的地基）：
 *  - **玩家上下文可选**。`state.player` 可以缺省，这就是独立世界时钟能安全推进世界的原因
 *    （见 `game/world-clock.ts` 与 D-033）。缺省时世界事实照旧产生，只有
 *    「你看见了什么」这类现场叙述不发 —— 因为没有一个「你」在看着。
 *    **世界只演化一次，与在线人数无关。**
 */
import { tickNpcFortune } from './npc-fortune.ts';
import { tickNpcRandomLife, tickNpcRandomLifeRumor } from './npc-random-life.ts';
import { runLivingNpcWorldHooks } from './living-npc/index.ts';
import { socialExchangeActors } from './living-world/social-exchange.ts';
import { reserveSocialActors } from './living-world/social-reservation.ts';
import {mentorLifeActors} from './ch3-mentor-autonomy.ts';
import { tickSectRumors } from './sect-rumor.ts';
import { tickSectBulletins } from './sect-bulletin.ts';
import { tickSituation } from './situation.ts';
import { tickChapter2 } from './chapter2-tick.ts';
import { tickSeal } from './seal/tick.ts';
import type { GameEvent, TickState, WorldState } from './types.ts';
import { LOCATIONS, BEASTS, LIMUBAI_SECRET_AT } from './world-data.ts';
import { hashSeed, pickAt, worldSeedOf } from './store.ts';
import { tickNpcMove } from './npc-move.ts';
import { tickNpcAction, tickWorldEvents } from './npc-action.ts';
import { tickWorldVars } from './world-vars.ts';
/* ★ T-056：周期性世界演化（势力 / 地区状态 + 跨档转换）。
   它是**日级**规则，时间单位是 `world.tick`（不是 `evolutionSeq`）——
   而 `worldTick` 每次演化只跑一次，所以 `rest(3)` 跨过边界时它**照样只跑一次**、
   但判据用的是 tick（见 world-evolution.ts 的文件头 §三）。 */
import { tickWorldEvolution } from './world-evolution.ts';
import { incidentBeastsAt, tickIncidents } from './incident.ts';
import { tickLifecycle } from './npc-lifecycle.ts';
/* ★ T-048：生面孔的**唯一生成入口**（身份 / 人格 / id / 额度 / spawnTick 都在那一处一起发生） */
import { spawnTransient } from './npc-identity.ts';
import { randomNpcBirthBinding } from './random-npc-scope.ts';
/* ★ T-055：信息传播。它属于**世界演化**（已有 Knowledge → NPC 间社会传播），
   所以挂 `tickClock`（逐 tick）而**不是** `persistBatch`（那是"谁看见了"那一层）。
   跨地点不传：只有同地点的 NPC 才可能；跨地点靠持有者自己走过去（见 propagation.ts 文件头）。 */
import { propagateKnowledge } from './propagation.ts';
/* ★ T-188：告示栏 —— 在告示栏的人读到栏上的告示（读 ⇒ 知识；当场识破 ⇒ 结构化事件） */
import { NOTICE_BOARD_LOC, readNotices } from './notice.ts';
/* ★ T-058：把本轮的传播命中**交回编排层**（`persistBatch` 的 QuestOpportunity 检测要用它）。
   它落在一个按世界隔离的 WeakMap 里、取走即清，**不进 WorldState**、不参与 parity ——
   于是"空事件批 + 传播学到新知识"这条路也能长出机会（见 quest-opportunity.ts §四）。 */
import { recordPropagationHits } from './quest-opportunity.ts';
/* ★ T-057：世界演化游标 + 诊断出口。本文件是**编排层**，所以由它在这里 +1。 */
import { advanceEvolution, type SimulationStats } from './lod.ts';
/* ★ PERF-P1：本文件是**世界演化的编排层**，也是三处"记账收口点"：
 *   · tier3 因果线的两处写（耐心递减 / 离场）—— 它们就在这里；
 *   · `sim_clock`（游标 +1）—— `lod.ts` 与 `world-evolution.ts` 各有自己的
 *     "依赖面恰好 N 个模块"结构守卫，而**生产路径上唯一**推进游标 / 跑演化的地方是本文件；
 *   · TTL 维护"谁忘了"—— `propagation.ts` 有一条"连 `persistence` 这个词都不许出现"的守卫。
 * 用户 §七 要的"唯一收口位置"正是这里。 */
import { markMetaChanged, markNpcChanged, markVarChanged } from './persistence-change.ts';
/* ★ T-061：NPC Intent 的**唯一执行收口**。本文件是它在生产路径上的**唯一**调用点，
   排在一切既有模拟步骤之前（架构 §18.3 的 ①）。类型与函数都只从 `npc-intent.ts` 来 ——
   本文件**不**认识 `IntentQueue`（那在 `game/` 层，domain 不许反向依赖它）：
   调用方交进来的是 `consumeIntents()` 已经 **drain 出来的快照**（见 §worldTick 的说明）。 */
import { applyNpcIntents } from './npc-intent.ts';
import type { NpcIntent } from './npc-intent.ts';
/* ★ T-082：开场戏收束的**幂等闩** —— 它是**世界真值**（`stored` fact：落 `world_meta` 的
   `fact:<id>` 键），而不是"他现在站在哪"这种可变状态。
   读侧 `evaluateFact` / 写侧 `setStoredFact` 是本仓库唯一的世界真值口径（见 `facts.ts`）；
   id 的登记在 `data/facts.ts`，闸门（`causal-script.ts`）读的也是**同一个**闩 —— 不许各判各的。 */
import { evaluateFact, setStoredFact } from './facts.ts';
import { LIMUBAI_OPENING_CLOSED } from './data/facts.ts';
import { tickSectPeerGrowth } from './sect-peer-growth.ts';
import { syncSectPeerLife } from './sect-peer-life.ts';
/* ★ T-123：活动圈的**定义**经统一注册表读（T-071）—— 本文件仍不直读静态表。
   `npc-registry` 只依赖 world-data / store / types，**不依赖本文件** ⇒ 无环。 */
import { npcDefOf } from './npc-registry.ts';

/*
 * 门面（facade）：这几个符号的实现已经搬走，调用方却遍布 runtime / 四个测试模块 /
 * 两个工具 —— 保留一行转发，可以让本次结构拆分**不产生任何无关改动**，
 * 使「行为零变化」这件事没有第二个解释（D-033）。
 *
 * ⚠️ **新代码请直接从源文件导入**：`stepToward` / `MOVE_RATE` / `HOME_STAY` /
 * `HOME_RETURN_RATE` / `tickNpcMove` 出自 `npc-move.ts`；
 * `seedWorld` / `tickRumors` 出自 `rumor.ts`。
 * 转发只保留**当前确有调用方**的那两个，不再扩张。
 */
export { seedWorld } from './rumor.ts';
export { stepToward } from './npc-move.ts';
import { stepToward } from './npc-move.ts';

/** The one original Intent execution phase, shared by world ticks and explicit rule transactions.
 * Does not advance time, drain queues, run ambient systems or acquire another world owner. */
export function applyNpcIntentPhase(world: WorldState, intents: readonly NpcIntent[], options?: Parameters<typeof applyNpcIntents>[2]) {
  return intents.length ? applyNpcIntents(world, intents, options)
    : { events: [] as GameEvent[], moved: [] as string[], outcomes: [] };
}

/**
 * 场景演化 —— 每次**世界演化**调用一次。
 *
 * ⚠️ 周期性的判定（传闻、耐心）**不在这里**，在 `tickClock`。
 * 原因：`rest` 一次推进 3 个 tick，而本函数每次行动只跑一次 ——
 * 周期判定放在这里会被"整步跳过"（审计 P1-1）。
 *
 * 推论（很容易被忽略，我自己就漏过一次）：`tickNpcMove` 同样是**每次世界演化一次**，
 * 所以一次 `rest` 并不等于给 NPC 三次走动/归位的机会。凡是把
 * 「N 个 tick」直接当次数去算概率的地方都会错，见 `npc-move.ts` 的 HOME_RETURN_RATE。
 *
 * `state.player` 可缺省（独立世界时钟）—— 详见文件头。
 *
 * ============================================================================
 * ★ T-057：本函数**不再**做生命周期回收与生成（`tickLifecycle` / `tickSpawn` 已移出）
 * ============================================================================
 *
 * 为什么必须移出（用户 2026-09-21 裁决 1）：正式顺序是
 *
 * ```
 * Domain simulation → authoritative events → persist / derived state
 *   → Observation / Knowledge / Memory / Relation → promoteEligible
 *   → lifecycle reclaim → spawn
 * ```
 *
 * 而 `promoteEligible` 需要**本批事件的真实 id**，那只有落库之后才有 ——
 * 所以"回收 / 生成"必须发生在 **`runtime.persistBatch` 的 promotion 之后**，
 * 不能留在这个（落库之前的）函数里。否则一个"本刻正好到期、同时又够格升格"的
 * 路人会先被回收掉，promotion 永远没有机会（T-057 点名的交接风险）。
 *
 * 新的调用点是 `settleSimulationBoundary()`（本文件导出）：
 * **空事件批次也必须过它** —— 这是用户裁决里点名的一条。
 *
 * ⚠️ **本函数与 `settleSimulationBoundary` 之间唯一的联系是 `PENDING_BOUNDARY`**
 * （本函数跑完就置位）。**`persistBatch` 不是这条链上的判据** ——
 * `look` / 刷新 / 展示 / 任何 0 成本观察都会落库，但它们**没有演化**，
 * 因此不该推动 reclaim / spawn（见 `settleSimulationBoundary` 的说明）。
 *
 * ⚠️ `rest(3)` 的口径没变：仍然只跑**一次** movement / action（见文件头那段历史说明）。
 *
 * ============================================================================
 * ★ T-061：本函数是 **NPC Intent 的执行收口点**（架构 §18.3 的 ①）
 * ============================================================================
 *
 * `intents` 是调用方（`runAction` / `evolveWorldOnce`，将来是 T-062 的 runner）
 * 交给这里的**一批已 drain 的 Intent 快照**，逐条过 `applyNpcIntent` 的唯一闸门。
 *
 * 三条边界（每条都有定向断言）：
 *  ① **缺省 `[]` ⇒ 零开销、零行为**：连一次函数调用都不发生（`intents.length` 判空），
 *     所以 parity 的"队列为空 ⇒ 与现状等价"是可字节级验证的；
 *  ② **本 tick 新产生的 Intent 不在这一批里**：这里收的是快照，本函数既不读也不写队列
 *     ⇒ 同 tick 重入在结构上写不出来；
 *  ③ **本文件不认识 `IntentQueue`**：队列是 `game/` 层的东西，domain 不许反向依赖它。
 */
export function worldTick(
  state: TickState,
  events: GameEvent[] = [],
  stats?: SimulationStats,
  intents: readonly NpcIntent[] = [],
  intentOptions?: Parameters<typeof applyNpcIntents>[2] & {
    onApplied?: (result: ReturnType<typeof applyNpcIntents>) => void;
  }
): GameEvent[] {
  /* ★ T-057：一次真正的世界演化 ⇒ 演化游标 +1（0 耗时动作不进这里，所以它不增）。
     `tick` 与 `evolutionSeq` 是**两套时间语义**（见 types.ts 的 WorldState.evolutionSeq）：
     这个函数每次调用只 +1，而 `rest(3)` 已经在 advanceTime 里给 tick +3 了。
     ⚠️ 这里是**生产路径上唯一**推进游标的地方 —— 直接驱动 `tickNpcMove` / `tickNpcAction`
     的调用方（测试 / 探针）必须自己 `advanceEvolution(world)`（见 `lod.advanceEvolution`）。 */
  const seq = advanceEvolution(state.world);
  if (state.world.sectPeerLife) syncSectPeerLife(state.world, events, {step:stepToward,owners:new Set(intents.map(i=>i.actorId))});
  if (stats) stats.evolutionSeq = seq;
  /* ★ PERF-P1：游标 +1 ⇒ `world_meta` 的 `sim_clock` 脏了（记在编排层，理由见文件头 import 处） */
  markMetaChanged(state.world, 'simClock');
  /*
   * ★★ T-057：**发出"有一次演化边界待结清"的信号**（本模块唯一的信号源）。
   *
   * 这一行是 Simulation Boundary 与 `persistBatch` 之间的**全部耦合**，
   * 而且方向是"演化 ⇒ 边界"，不是"落库 ⇒ 边界"：
   * 只有走过这个函数的路径才会在 `settleSimulationBoundary()` 里真正结算；
   * `look` / 刷新 / 纯展示 / 任何 0 成本观察都**发不出这个信号** ⇒ 结算恒为空。
   *
   * 为什么不能靠"落库了就等于演化过"：`persistBatch` 同时服务
   * `runAction` 的每个动作（含 0 耗时的 `look`）、`presence`、`markSeen`、`seedWorld` ——
   * 那些路径都没有经过世界演化。若把结算挂在 `persistBatch` 上，
   * "玩家看了一眼"就能让一个到期的路人被回收、或让世界长出一个生面孔，
   * 那正是第一条红线（player observation does not determine world truth）。
   */
  PENDING_BOUNDARY.set(state.world, seq);
  const base = events.length;

  /*
   * ================================================================
   * 本 tick 的模拟步骤（顺序不许改）：**★Intent → 走动 → 环境 → 因果线**
   *
   * ★ T-061：NPC Intent 的**唯一执行收口**，排在最前（架构 §18.3 的 ①）。
   *   Intent 若决定"本 tick 移动"，就不该再被随机游走带走一个人 ——
   *   所以它必须排在 `tickNpcMove` **之前**。
   *
   * ⚠️ 它必须排在 `advanceEvolution`（上面那一行）**之后**：执行器写完 `loc`
   * 后要 `noteMoveEvaluated()` 重排 LOD 计划，而那一步依赖**本 tick 的**演化游标。
   * 排在游标推进之前，重排会写在前一个槽位上，`tickNpcMove` 当场再走一次。
   *
   * ⚠️ **队列为空 ⇒ 与现状逐字节等价**：既不算随机数、也不写世界、也不产事件
   * （`intents` 缺省 `[]` ⇒ 连一次函数调用都不发生）。parity 的
   * "队列为空 ⇒ 零行为变化"就落在这条上。
   *
   * ⚠️ 本 tick **新产生**的 Intent 不在这一批里：调用方交给这里的是
   * `consumeIntents()` 已经 **drain 出来的快照**。本函数既不读也不写队列，
   * 也**不认识** `IntentQueue`（那在 `game/` 层）⇒ 同 tick 重入写不出来。
   *
   * T-027 起 `tickNpcMove` 交回「本 tick 走动过谁」。这只是**取一个返回值**，
   * 编排顺序一个字没动，也不改任何行为（parity 探针的哈希守着这一点）。
   * 那个集合是给下面做事那一步用的硬依据。
   * ================================================================
   */
  const intentApplied = applyNpcIntentPhase(state.world, intents, intentOptions);
  intentOptions?.onApplied?.(intentApplied);
  for (const event of intentApplied.events) events.push(event);

  let movedThisTick = new Set<string>();
  const releaseSocial = reserveSocialActors(state.world,new Set([...socialExchangeActors(state.world),...mentorLifeActors(state.world)]));
  try {
  movedThisTick = tickNpcMove(state, events, stats, new Set(intents.map(i=>i.actorId)));
  /* ★ T-061：T-027 的「走动过的不做事」对 **Intent 移动**同样成立 ——
     他本 tick 已经挪过一步（执行器已把这次的移动机会用掉）⇒ 不该再顺手做一件本职行为。 */
  for (const id of intentApplied.moved) movedThisTick.add(id);
  tickAmbient(state, events);
  tickCausal(state, events);

  /*
   * ================================================================
   * ★ 波次 2 扩展位 —— 每个 TASK 只在这里加**一行调用**（D-033）
   *
   *   T-025 世界变量演化     -> tickWorldVars(...)     （domain/world-vars.ts）
   *   T-026 传闻改为来自事件 -> **不在这里**：提纯要事件的**真实 id**，只能在落库那一刻做
   *                            （`game/runtime.ts` 的 `persistBatch`，理由见 rumor.ts 文件头）
   *   T-027 NPC 行动         -> tickNpcAction(...)     （domain/npc-action.ts）✔ 已落地
   *   T-028 关系与记忆       -> **不在这里**：与 T-026 同一个理由（记忆要记 eventId）
   *   T-029 护具与减伤       -> **不在这里**：挂在 combat.defenseOf（✔ 已落地）
   *   T-073 生命周期回收     -> **T-057 移出**：改挂 `settleLifecycleBoundary`（见下）
   *   T-048 生面孔出现       -> **T-057 移出**：与回收同批，排在 promotion 之后
   *   T-055 信息传播         -> **不在这里**：它是"每 tick 一次"的周期动作，
   *                            挂在 `tickClock`（见下）；挂这里会被 rest 整步跳过
   *   T-056 世界演化         -> tickWorldEvolution(...) （domain/world-evolution.ts）✔ 已落地
   *   T-061 NPC Intent       -> **不在这个扩展位**：它是**唯一执行收口**，
   *                             按架构 §18.3 必须排在**一切既有步骤之前**（见上面那一段）
   *   T-063 核心 NPC 认知    -> **不在这里**：认知只入队（T-062），执行收口在 ①（T-061）；`tickCausal` 一行都不动
   *
   * 新加的行一律**放在既有步骤之后**：这样它消耗的随机数排在旧序列的后面，
   * 「谁改了行为」在 parity 哈希上能一处一处归因（把新行注释掉，哈希就回到旧基线）。
   * ================================================================
   */
   tickNpcAction(state, events, movedThisTick, stats);    /* wave2:T-027 NPC 做事 */
  } finally { releaseSocial(); }
   /* T-025 放在**最后一个**：它要读本批产出的全部事件（玩家动作的 + 世界自己的）
      才能判断变量怎么变；而且它自己会追加叙述事件。 */
   tickWorldVars(state, events);                          /* wave2:T-025 世界变量演化 */
   /*
    * ★ T-056 世界演化（周期规则 + 跨档转换）。
    *
    * 三条位置上的讲究：
    *  ① 排在 `tickWorldVars` **之后** —— 那样"玩家事件把商路/繁荣推动了多少"已经算完，
    *     本函数才能在同一次演化里判出它们的**跨档**（用户 §五 的例子就是繁荣度 62 → 58）；
    *  ② 排在**事件计数块之前** —— 它产出的事件才会被 `stats` 记进
    *     `authoritativeEvents`（而它自己的三个计数器由自己填，不重复记）；
    *  ③ 它是**纯 no-op**（开关关着时 O(1) 返回）：parity 探针直连 `newWorld()`，
    *     拿到的是"原样"的世界 ⇒ 行为零变化仍然成立（见 `WorldState.worldEvolution`）。
    */
   const evo = tickWorldEvolution(state, events, stats);  /* wave2:T-056 世界演化 */
  /*
   * ★ PERF-P1：世界演化只改两类东西 —— 世界变量（`var:<key>`）与演化状态（`world_evolution`）。
   * 由编排层收口记账（`world-evolution.ts` 有依赖面守卫，见文件头）。
   * ⚠️ `changedVars` 是**演化规则自己报上来的**（不是这里 deep diff）——
   * 变量是闭集、共 9 个，这个"交回"没有任何扫描成本。
   */
  for (const k of evo.changedVars) markVarChanged(state.world, k);
  if (evo.stateChanged) markMetaChanged(state.world, 'evolutionState');
  /*
   * ★ T-095：有唯一结局的世界事件（山林异兽）—— **追加在所有既有步骤之后**。
   *
   * 两条位置上的讲究（D-115 §四 的时序修订）：
   *  ① 排在 `tickNpcMove` 之后、且其后再无移动 ⇒ "事发时谁在场"与"感知时谁在场"天然一致；
   *  ② 排在 `tickWorldVars` / 世界演化之后 ⇒ 本批让异常度越过阈值的那一下，**同一次演化**就出事。
   * 零随机、不看玩家（判据只有世界变量与记录）。
   */
  tickIncidents(state, events);                          /* T-095 世界事件（出事） */
  /* ★ T-179：NPC 机缘（每个世界日子时一拍；随机取 lod.draw 哈希 ⇒ 不碰 Math.random，追加在最后也不让别人的骰子错位） */
  tickNpcFortune(state, events);                         /* T-179 NPC 机缘 */
  /* ★ 永不枯竭的 NPC 随机生活循环（受 world.npcRandomLife 门控，lod.draw 哈希确定性驱动，不碰 Math.random） */
  tickNpcRandomLife(state, events, movedThisTick);
  /* ★ 模块化活世界 NPC 插件总线（受 world.livingNpcEcosystem 门控，单一入口承载全部纯域插件） */
  runLivingNpcWorldHooks(state, events, movedThisTick);

    /*
     * ★ T-057：这一处是**唯一的**"本函数产出了多少事件"的记数点。
     * 子步骤（`tickNpcAction` / `tickWorldEvents`）**刻意不再各记一次** ——
     * 那会让同一条事件被记两遍，而"数字虚高"比"数字缺失"更难发现。
     * `tickWorldEvents` 是例外：它挂在 `tickClock`（不经过本函数），所以自己记。
     */
    if (stats) {
      for (let i = base; i < events.length; i++) {
        if (events[i]!.presentation === true) stats.presentationEvents++;
        else stats.authoritativeEvents++;
      }
      stats.eventCount += events.length - base;
    }

    return events;
  }

/**
 * ★★ **T-057："有一次演化边界待结清"** —— 本文件（也即整个模拟层）发出的**唯一信号**。
 *
 * ```
 * worldTick 跑完 ⇒ PENDING_BOUNDARY.set(world, seq)
 * settleSimulationBoundary() 读它：没有 ⇒ 什么都不做
 * ```
 *
 * ⚠️ 它**不是**世界状态：不落库、不进快照、不参与 parity。
 * 丢掉的后果只有"这一次边界被推迟到下一次结算"，不会改任何结果 —— 但它
 * **不会**被 `look` 之类的路径重新创造出信号，所以"少结算"永远不会让观察者
 * 获得对世界真值的影响。
 */
const PENDING_BOUNDARY = new WeakMap<WorldState, number>();

/**
 * ★★ **T-057：Simulation Boundary 的唯一入口**（用户 2026-09-21 裁决 1）。
 *
 * ```
 * 顺序（写死，不许改）：到期回收 → 生成
 * ```
 *
 * ## 它和 `persistBatch` 是两件事（这是本节最重要的一句话）
 *
 * ```
 * ❌ 落库了 ⇒ 结算        ← 错！look / presence / markSeen / seedWorld 都会落库，但它们没演化
 * ✅ 演化过 ⇒ 结算        ← 本函数的判据
 * ```
 *
 * 判据是**结构性的**：`worldTick` 才会置 `PENDING_BOUNDARY`（见那里的一行）。
 * 于是：
 *   · `look` / 刷新 / 纯展示 / 任何 0 成本观察 ⇒ 没有信号 ⇒ 恒返回 `[]`；
 *   · 一次真正的演化（`rest(3)` 也算一次）⇒ 有信号 ⇒ **恰好结算一次**，
 *     即使那一轮**一条权威事件都没有**（世界时钟那一路的 evolve 列表可以是空的）。
 *
 * ⚠️ 为什么**不能**依赖"同 tick 重复调用通常没效果"（用户点名的一条）：
 * `tickSpawn` 的 id 撞号只是**偶然**挡住第二次生成，而 `tickLifecycle` 在
 * "第一个到期的人被回收之后、第二个到期的人还没被扫到"这类中间态上并不幂等。
 * 靠"效果通常相同"来证明正确性，等于把契约建在实现的巧合上。
 *
 * ⚠️ 为什么不在 `worldTick` 里直接做：`promoteEligible` 要读**本批事件**与
 * **刚写下的派生状态**（关系 / core 记忆 / 关键知识），那都在 `worldTick` 之后。
 * 放前面就会出现"先删除候选、落库时已找不到升格对象"（架构 §14.5 的接线风险）。
 *
 * @returns 本次真正被回收的 transient id（升序）；没有待结清边界时返回空数组
 */
export function settleSimulationBoundary(state: TickState, stats?: SimulationStats): string[] {
  if (PENDING_BOUNDARY.get(state.world) === undefined) return [];
  /* 先结算、再清信号：万一结算抛异常，这一次边界仍然留待下次结算，不会被悄悄吞掉 */
  const reclaimed = settleLifecycleAndSpawn(state, stats);
  PENDING_BOUNDARY.delete(state.world);
  return reclaimed;
}

/**
 * 低层实现：到期回收 → 生成。
 *
 * ⚠️ **模块私有** —— 唯一入口是 `settleSimulationBoundary()`。
 * 直接导出它就会绕过"演化过才结算"这条结构性判据，那正是上一版（挂在
 * `persistBatch` 上）的缺陷形状：早先叫 `settleLifecycleBoundary`，
 * 结果 0 成本的 `look` 也能推动 reclaim / spawn。
 */
function settleLifecycleAndSpawn(state: TickState, stats?: SimulationStats): string[] {
  const scanned = Object.keys(state.world.npc).length;
  const reclaimed = tickLifecycle(state);            /* wave2:T-073 生命周期回收 */
  tickSpawn(state);                                  /* wave2:T-048 生面孔出现 */
  /* 如实登记：回收这条路径**仍然是 O(总 NPC 数)**（架构 §14.6 / §22 的取舍） */
  if (stats) stats.lifecycleCandidates += scanned;
  return reclaimed;
}

/* ============================================================================
 * T-048：生面孔（transient 随机路人）
 * ========================================================================== */

/**
 * **每次世界演化**掷一次"有没有机会出现生面孔"的概率。
 *
 * 单位与 `npc-move.MOVE_RATE` 完全一样（"每次世界演化一次"，不是每 tick）——
 * 这在本项目是踩过坑的口径（见 `npc-move.ts` 文件头，把 60% 算成 93.6% 那次）。
 *
 * 8% 的来历：真实节奏下 1 次演化 ≈ 玩家一个动作（或时钟 10 分钟）——
 * 平均 12~13 次演化出现一个人，而 `TRANSIENT_TTL_TICKS = 24` 意味着路人至少活 24 刻；
 * 于是稳态大约同时有 2~3 个路人，**永远碰不到 `MAX_TRANSIENT = 24`**（上限只是保险丝）。
 * 这个数刻意取小：T-048 的验收是"生成能力"，不是"城镇人口模拟"。
 */
export const SPAWN_CHANCE = 0.15;

/**
 * 可以生成生面孔的地点（**排序后**）。
 *
 * ★ 排序不是装饰：本模块纪律是"结果不得依赖 `Object.keys` 的插入顺序"
 * （T-073 的确定性红线）。`LOCATIONS` 是手写表，插入顺序随时可能被人调整，
 * 而排序把它钉成一条与书写顺序无关的稳定清单。
 */
// Registered configurations can add locations after module initialization.
const spawnLocations = (): readonly string[] =>
  Object.keys(LOCATIONS).filter((loc) => randomNpcBirthBinding(loc) !== null).sort();

/**
 * 由 `(worldSeed, namespace, tick)` 派生一个 `[0,1)` 的**确定性**随机数 —— 纯函数。
 *
 * 这是本 TASK 对用户"固定随机数份额"那条要求的实现方式：
 * **不去那条全局随机流里取号**，而是用 `hashSeed` 现算一个 sub-seed。
 * 于是"有没有机会"这个判定**既不消耗 `Math.random`，也不可能让后续序列错位**
 * ——"掷不掷骰取决于上下文"这类经典坑（T-032 修过两处）在这里结构上就写不出来。
 */
function subRandom(world: WorldState, ns: string, tick: number): number {
  return (hashSeed(worldSeedOf(world), ns, tick) >>> 0) / 0x100000000;
}

/**
 * 本刻要不要让一个**生面孔**出现 —— 世界演化那条路上**唯一**的生成调用点。
 *
 * 三段判定（每一步都是纯函数，失败即返回 `null`、什么都不改）：
 *
 * 1. **总开关**（`world.npcSpawn`）：缺省**关闭**。关着时本函数是**纯 no-op** ——
 *    不改世界、不产出事件、**连一个随机数都不掷**。这是 parity 能继续报 SAME 的原因，
 *    也是"要不要自动长人"这个**产品参数**留给装配层的落法（D-055 决策二）。
 * 2. **机会**：由 `(worldSeed, 'spawn:opportunity', tick)` 派生 —— 同 progression 必同结果。
 * 3. **落点**：由 `(worldSeed, 'spawn:loc', tick)` 派生，在**排序后**的地点表里取一个。
 *
 * ★ **不看 `state.player`**：生不生人只由世界自己的种子与刻数决定（见
 * `npc-identity.ts` 里那段"绝不读 player"的说明）。所以"玩家在不在 / 站在哪"
 * 对人口**逐字节无影响**，`tests/world-determinism.test.ts` 的指纹守卫依然成立。
 *
 * ★ **一次演化最多一个**（`seq` 恒为 0）：T-048 的验收是能力与接线，不是人口模拟。
 * 要放第二个人时把 `seq` 递增即可 —— 那条路已经被 `transientIdOf` 留好了。
 *
 * ★ **幂等**：同一个 tick 再调一次，`spawnTransient` 会因为"id 已存在"而拒绝，
 * 所以不会出现"同一刻生成两个同名路人"。
 *
 * 额度（`MAX_TRANSIENT` / `spawnQuota`）**不在这里判**，在 `spawnTransient` 里问
 * `npc-lifecycle.canSpawnTransient` —— 全仓只有那一处裁决，本函数不复刻第二遍。
 */
export function tickSpawn(state: TickState): string | null {
  const w = state.world;
  if (!w.npcSpawn) return null;

  const tick = w.tick;
  if (subRandom(w, 'spawn:opportunity', tick) >= SPAWN_CHANCE) return null;

  const loc = pickAt(spawnLocations(), subRandom(w, 'spawn:loc', tick));
  return spawnTransient(w, loc, tick, 0);                /* wave2:T-048 */
}

/**
 * 时钟判定 —— **每一个 tick 都要调用**（见 `action-kernel.ts` 的 afterAction）。
 * 放这里的都是「到点就该发生」的事，天然按 tick 计数。
 *
 * 同样接受无玩家上下文（世界时钟路径）。
 */
export function tickClock(state: TickState, events: GameEvent[], stats?: SimulationStats): void {
  if (state.world.sectPeerLife) syncSectPeerLife(state.world,events);
  // C2-07：仅权威世界时钟结算，保留旧领域夹具的玩家动作推进轨迹；不受演化开关控制。
  if (!state.player) tickChapter2(state.world, events);
  // C2-62：日结算按旧档位结完，再推封印档位（新档从下一世界日起算损耗）；同样只走权威世界时钟。
  if (!state.player) tickSeal(state.world, events);
  if (!state.player) tickSectRumors(state.world,events);
  // C2-46：每 7 世界日出一期宗门近况（读风声 / 封印 / 灵气 / 事迹的当前状态，故排在它们之后；只展示、无数值副作用）
  if (!state.player) tickSectBulletins(state.world, events);
  // SITUATION-v2：势力关系日级结算 + 每 7 世界日出一期府衙告示（读世界变量与关系，只展示、不写变量；开关关着纯 no-op）
  if (!state.player) tickSituation(state.world, events);
  if (!state.player && state.world.sectPeerLife) tickSectPeerGrowth(state.world, events);
  /* ⚠️ 这里原本还有一行 `tickRumors(state.world)` —— T-026 把它**搬走**了：
     传闻提纯要记 `causeEventId`，而事件的 id 要等落库才存在，
     所以提纯搬到运行时（`game/runtime.ts` 的 persistBatch）。
     留下的这两件事都是"到点就该发生"的：耐心按 10 刻、世界级事件按世界日（12 刻）。 */
  tickPatience(state);
  /* T-027：世界级事件。**必须挂在这里**（逐 tick）—— 它是按世界日判定的
     （`tick % 12 === 0`），放到「每次演化只跑一次」的 worldTick 里会被 rest 整步跳过。 */
  tickWorldEvents(state, events, stats);                 /* wave2:T-027 世界级事件 */
  tickNpcRandomLifeRumor(state, events);                 /* 每日随机生活风闻（受 world.npcRandomLife 门控） */
  /*
   * ★ T-055（M5-C）：信息传播 —— 「某个 NPC 知道的」 ⇒ 「同地点的另一个 NPC 听到了」。
   *
   * 为什么挂 `tickClock`（而**不是** `persistBatch`）：
   *   · 传播**不需要**事件 id（它传的是**已有**的 Knowledge，`ref` 原样带着走），
   *     所以它不属于"落库那一刻"那条线；
   *   · 它的频率必须由**世界 tick** 决定 —— 挂在这里，一次 API 请求不会额外传播一次；
   *   · 它**不产出事件、不消耗随机数**，排在既有步骤之后 ⇒ 既有随机序列一个数都不动。
   *
   * ⚠️ 它**不看玩家、不看在线名单、不用 `isPresentationSuppressed`** —— 世界演化的结果
   * 与"有没有人看着"无关（D-033 决策二）。展示闸门管的是"写不写叙述"，不是"世界事实"。
   *
   * ★ **T-057 如实登记**：这条路径**仍是每 tick 的 O(总 NPC 数)**
   * （它按地点分组、组内平方），没有随 LOD 一起收窄 —— 因为"哪个地点还有可传播候选"
   * 需要真实扫描才知道，而 v1 不许为此造第二套索引（架构 §14.6 / §22 的取舍）。
   * 它在这里只被**记数**，不作为跳过的依据。
   */
  const report = propagateKnowledge(state.world);        /* wave2:T-055 信息传播 */
  /*
   * ★ T-058：**传播命中必须交回编排层** —— 它是 `knowledge_changed` 类 QuestOpportunity
   * 的**唯一真实来源**（架构 §19.0 的 `changes` 里点名要有 propagation hits）。
   *
   * 三处讲究：
   *  ① 交回而不是任其消失：战报是"谁从谁那儿听说了什么"的**唯一**记录，
   *     而 `persistBatch`（机会检测的挂载点）看不到这一层；
   *  ② **不写进世界**：它只进 WeakMap（按世界对象隔离、取走即清）—— 世界快照 /
   *     parity 哈希一个字节都不受影响；
   *  ③ **不影响传播本身**：这一行在 `propagateKnowledge` 之后，纯记账。
   */
  recordPropagationHits(state.world, report.hits);
  /*
   * ★ **T-188：告示栏** —— 此刻站在告示栏的人，读到栏上的告示（读 ⇒ 知识 ⇒ 之后靠传播传开）。
   *
   * 挂在这里的理由与 `propagateKnowledge` **同一条**："告示在栏上三天内一直有效"是
   * **世界时间**上的事，不是"某人发了一次请求"的事 —— 挂 tick，告示才谈得上"传开"，
   * 深夜贴的一张也不会永远没人知道。
   *
   * 它**不消耗随机数**（排序与判据都是确定性的），排在既有步骤之后 ⇒ 随机序列一个数不动。
   */
  const noticeRead = readNotices(state.world, Number.isFinite(state.world.tick) ? Math.trunc(state.world.tick) : 0);
  for (const d of noticeRead.debunked) {
    /*
     * 当场识破：他亲眼见过那个地方，知道告示上写的是假的。
     *
     * 两个结构化字段（`actor` = 张贴者、`npcId` = 识破者）⇒ 落库后由
     * `relations.classify` 掉**信任**（照 T-193 `nightWake` 那个既有分支的写法）。
     */
    events.push({
      t: 'bad',
      text: '告示栏前，有人盯着那张告示看了一会儿，冷笑一声——这上头写的，跟他亲眼见的不一样。',
      loc: NOTICE_BOARD_LOC,
      actor: d.playerId,
      npcId: d.npcId,
      noticeDebunked: true,
      audience: 'scene'
    });
  }
  if (stats) {
    stats.propagationCandidates += report.candidates;
    stats.propagationHits += report.propagated;
  }
  /*
   * ★ PERF-P1：TTL 维护会**直接从 NPC 身上删掉到期知识**（不走 `learnKnowledge`），
   * 所以"谁忘了"必须在这里记账 —— 否则内存忘了、库里还留着，重启后那几条又回来了。
   * （传播写入的那一半由 `facts.learnKnowledge` 自己记账。）
   */
  for (const id of report.prunedNpcIds) markNpcChanged(state.world, id);
}

/* ================= 环境事件 ================= */

/** 环境白描的触发概率（**每次世界演化**掷一次 —— 单位口径见 npc-move.ts 的文件头） */
const AMBIENT_RATE = 0.14;
/** 白描是好是坏：坏的那档只影响配色（`bad`），概率与之前一致 */
const AMBIENT_BAD_RATE = 0.3;
/** 野 / 山才可能有路遇 */
const ENCOUNTER_RATE = 0.22;

/**
 * 环境白描 —— 「我自己感知到的」，所以**必须有玩家上下文**。
 * 没有玩家时不产出任何事件：没有「我」，就没有「我听见什么」。
 *
 * ⚠️⚠️ **五个随机值一次掷完，判空 / 判 tag 全部排在掷骰之后**（T-032 修）。
 *
 * 这里的病和 `npc-move.ts` 是同一类，但更隐蔽，因为它有**两条**依赖：
 *   ① `if (!p) return;` 写在掷骰之前 ⇒ 无玩家时这一次演化**一个随机数都不消耗**
 *      （实测隔离：把世界的 NPC 清空后，一次 `worldTick` 的随机调用是 0 vs 1）；
 *   ② 就算有玩家，**消耗个数还取决于他站在哪** —— `pool[l.tag]` 与
 *      `(l.tag === '野' || '山')` 会让"要不要掷那一头野物"变来变去
 *      （实测：两次都"有玩家"、只差站在 `jiushi` / `shanlin`，第 7、9、10、15 次
 *      消耗数就不同，NPC 位置**第 9 次分岔**）。
 *
 * ⇒ 只要有一处"掷不掷"取决于玩家上下文，世界就走出两条轨迹，违反 D-033 决策二。
 *   修法是**把这一轮的随机值全部先掷掉**（固定 5 个），再拿它们去判：
 *     ① 有没有白描  ② 抽哪一句  ③ 好还是坏  ④ 有没有路遇  ⑤ 路遇的是哪一头
 *   抽样本身用**纯函数** `pickAt(list, r)`（`store.ts`）—— 与 `npc-action.ts` 的
 *   `pickByWeight(list, r)` 是同一条纪律：抽样函数自己不许碰 `Math.random`。
 *
 *   **代价**：无人时白掷 5 个随机数。这是刻意换来的 —— 与 `npc-action.ts` 里
 *   「无条件先消耗随机数，再决定要不要用」是同一笔账（D-034 决策四）。
 *
 *   ⚠️ 这条不变量由 `tests/world-determinism.test.ts` 在 **`worldTick` 入口**守着
 *   （不是只看某一个子函数 —— 早先的守卫只盯 `tickNpcAction`，
 *   于是它旁边这两个函数漏了过去）。
 */
function tickAmbient(state: TickState, events: GameEvent[]): void {
  const p = state.player;

  /* ★ 先掷完，再判 —— 顺序不可交换，见上面那段 */
  const gate = Math.random();
  const pickR = Math.random();
  const kindR = Math.random();
  const beastGate = Math.random();
  const beastPickR = Math.random();

  if (!p) return;
  if (gate > AMBIENT_RATE) return;
  /* ★ T-177：交谈中不插环境白描（随机数已在上面掷完 ⇒ 随机流不变） */
  if (state.inConversation === true) return;

  const l = LOCATIONS[p.loc];
  if (!l) return;

  const pool: Record<string, string[]> = {
    '镇': ['街那头有人吵起来，很快又静了。', '一个穿灰袍的人从你身边过去，走得极快。', '井里传出回声，比应该有的长了一点。'],
    '野': ['林子里的鸟突然全飞了。', '你脚下的土是松的，像刚被翻过。', '远处有人咳嗽了一声。不止一个人。'],
    '界': ['门楼上掉下来一块砖，砸在你脚边。', '有马蹄声从北边来，又没了。'],
    '山': ['石阶上多了一行新的脚印，向上。', '雾里有人在念什么，听不清。']
  };
  const list = pool[l.tag] ?? pool['野']!;
  const t = kindR < AMBIENT_BAD_RATE ? 'bad' : 'sys';
  /*
   * 环境偶发是「我自己感知到的」（由我的行动触发），不是全房间事件 → self。
   *
   * ★ T-057：标 `presentation` —— 它**只在有读者（`p`）时才存在**，是纯展示。
   * 不标它会怎样？它虽然只是 `self`（NPC 拿不到），但一旦将来有人把它的 audience
   * 改成 scene，观察者就会经它改写 NPC 知识。**结构性**地标上，比"今天恰好没事"可靠。
   */
  events.push({ t, text: pickAt(list, pickR), loc: p.loc, actor: p.id, audience: 'self', presentation: true });

  /* 低概率：路遇（可战）
     ★ T-121：只点**此地真打得到**的野物（与 `fight.beastsAt` 同一口径：静态池按地点过滤 ＋ 因事件而出没的异兽；
     不直接引 `beastsAt` 是为了不引出 world-tick → fight → action-kernel → world-tick 的环；一致性有定向断言）。
     此前取的是全表 `BEASTS` ⇒ 会在官道说"一头守山石猿挡在路上。你可以「猎」它"，猎却找不到；
     新增的奇遇专属敌人（`locs: []`）也会被这样报出来。随机数照旧先掷（上面固定 5 个），消耗不变。 */
  /* ★ C2-25a / D-291：精英不点名 —— 游荡的要狩猎撞见、守点的只能认准了打（与 fight.huntPoolAt 同口径：「你可以「猎」它」） */
  const here = [...BEASTS.filter((b) => b.locs.includes(p.loc) && b.tier !== 'elite'), ...incidentBeastsAt(state.world, p.loc)];
  if ((l.tag === '野' || l.tag === '山') && beastGate < ENCOUNTER_RATE && here.length) {
    const b = pickAt(here, beastPickR);
    events.push({
      t: 'bad',
      text: '一头' + b.name + '挡在路上。你可以「猎」它。',
      loc: p.loc, actor: p.id, audience: 'self', presentation: true
    });
  }
}

/* ================= 时钟：到点就该发生的事 ================= */

/**
 * 每 10 个时辰，他的耐心少一点。**必须逐 tick 判定**，否则会被整步跳过。
 *
 * T-028 在这里**删掉了**一行 `if (p) p.flags.limubaiPatience = st.patience;`。
 * 它是世界状态的**派生副本**：权威是 `w.npc['limubai'].patience`，
 * 而那个 flag 在服务端**零读取**（全仓只剩 legacy 归档与它自己的写入），
 * 并且带着一个真实缺陷 —— 独立世界时钟推进时没有玩家，副本不会被同步，
 * 于是它随时可能与权威值不一致（D-033 登记的技术债）。删掉之后这条坑就不存在了。
 *
 * 同类：`p.flags.limuLeft` 也在 `tickCausal` 里删了。
 * 但 `p.flags.limuSecret` **不是副本**，保留 —— 逐处读代码后的更正见 D-035。
 */
function tickPatience(state: TickState): void {
  const w = state.world;
  const st = w.npc['limubai'];
  if (!st || st.patience === undefined) return;
  if (w.tick % 10 !== 0) return;
  st.patience = Math.max(0, st.patience - 1);
  markNpcChanged(w, 'limubai');        /* ★ PERF-P1：耐心是世界状态，重启后必须还是那个数 */
}

/* ================= ★ T-123：核心 NPC 的活动圈（轨迹限定） ================= */

/**
 * 他多久换一个点（世界刻）。取 **24 = 两个世界日**。
 *
 * 为什么不取 12（一个世界日）：收束发生在第 12 刻，若周期也是 12，那么
 * "收束"与"换点"会在同一次演化里叠加，[G5]/[G6] 那两条结构守卫与四个短期夹具
 * 全都要跟着动；取 24 之后，收束后的 12 刻里他一定待在自己刚到的那个点
 * （= 玩家有整个"世界日"的窗口去找他），而且既有夹具（跑 6~18 刻的那些）逐字不动。
 *
 * ⚠️ 单位是**世界刻**（不是演化次数）：`rest(3)` 一次跳 3 刻，跨过边界那次**照样只判一次** ——
 * 所以本判据必须逐 tick 判（挂在 `tickCausal` 上、由每次演化跑一次），
 * 这与 `tickPatience` 的周期判定同一口径（见该函数说明）。
 */
/* ★ T-128：24 → **72**（用户 2026-09-27 批准）。每个动作推 1 个时辰，24 刻在真人试玩里只有 5 分钟上下，
   玩家赶到时人已经走了。72 仍是收束刻数 12 的整数倍、且大于它 —— 上面两条理由照样成立。见 D-156。 */
export const CAUSAL_TRAIL_PERIOD_TICKS = 72;

/**
 * ★ **T-123：核心因果 NPC 的**活动圈** —— 轨迹限定**（用户 2026-09-27 裁决原话：
 * 「李慕白的行动轨迹~限定一下。破庙、酒肆、青云山脚、镇中心这几个地点吧。」）。
 *
 * 开场戏收束之后，他不再钉死在破庙，而是在 `NpcDef.trail` 声明的四个地点之间
 * 按**固定顺序**轮转：
 *
 * ```
 * index = floor(world.tick / CAUSAL_TRAIL_PERIOD_TICKS) % trail.length
 * ```
 *
 * ## 四条边界（每一条都有定向断言）
 *
 * ① **没声明 `trail` ⇒ 零行为变化**：立刻返回 —— 将来别的 tier3 不进这条线，
 *    而 `tickNpcMove` 对 tier3 的 `continue` **一个字都没改**。
 * ② **开场戏优先**：收束尚未发生（世界真值闩 `LIMUBAI_OPENING_CLOSED` 为假）⇒ 一步不动。
 *    否则 `tickCausal` 的收束判据 `st.loc === 'jiushi'` 会落空
 *    （`m5e-invariant` 的 `[G5]` 结构守卫正钉着那一行）。
 * ③ **离场优先**：`departed` 为真 ⇒ 停在青云山脚，**不被行程覆盖** ——
 *    "他走了"是世界真值，行程不是它的反例（D-138 的代价之一）。
 * ④ **纯函数 · 零随机数 · 不看玩家**：位置只由 `tick` 与 `trail` 决定（不掷骰、不读
 *    `state.player`）。于是"独立世界时钟推进"与"玩家在线时"走出**同一条轨迹**
 *    （D-033 决策二：观察者不决定世界真值），且**不消耗任何随机槽位**（parity 中性）。
 *
 * ## 为什么是"顺序轮转"而不是随机游走
 *
 * 他是核心因果 NPC，位置是剧情节拍的一部分（引导条的 `hintOf`、开场闸门
 * `causalScriptPending` 都读它）。随机化会让「他此刻该在哪」既不可被引导复现、
 * 也不可被断言钉住。**随机性留给引气诀的奇遇入口**（T-123 的另一半）。
 *
 * ⚠️ 代价（如实登记）：行程**可被推算**（每 `CAUSAL_TRAIL_PERIOD_TICKS` 刻一个点、`trail.length` 步一轮）。玩家看不到 tick，
 * 所以体感仍是"他行踪不定"；但攻略能算出来。取舍见 DECISIONS **D-151**。
 *
 * ⚠️ 本段**只服务被 `tickCausal` 认领的那一位**（与那个函数里的 `w.npc['limubai']`
 * 同一口径，不另造"谁算核心 NPC"）。将来若要有第二个活动圈，应当把它抽成
 * 遍历 `trail` 的独立步骤，而不是在这段里再加一个 id。
 */
function tickCausalTrail(w: WorldState, st: WorldState['npc'][string]): void {
  const trail = npcDefOf(w, 'limubai')?.trail;
  if (!trail || trail.length < 2) return;                                   /* ① 没声明 ⇒ 不动 */
  if (evaluateFact(w, LIMUBAI_OPENING_CLOSED).truth !== true) return;        /* ② 开场戏优先 */
  if (st.departed === true) return;                                         /* ③ 离场优先 */
  const t = w.tick;
  if (!(t > 0) || t % CAUSAL_TRAIL_PERIOD_TICKS !== 0) return;
  const next = trail[Math.floor(t / CAUSAL_TRAIL_PERIOD_TICKS) % trail.length]!;
  /* 非法落点不搬（数据自洽另有定向断言）；位置没变则不写 —— PERF-P1：不脏行、不做无意义落库 */
  if (!LOCATIONS[next] || next === st.loc) return;
  st.loc = next;
  markNpcChanged(w, 'limubai');
}

/* ================= 核心 NPC 的因果线 ================= */

/**
 * tier3 核心因果 NPC 的专属线（全图最多 1~3 个，不走随机行为）。
 *
 * 拆成「世界事实」与「现场叙述」两半 —— 这个区分在 M4 才真正沉重：
 * 世界时钟推进时没有玩家，**世界事实必须照常发生**（他确实走了、耐心确实归零），
 * 而「你回头时，酒肆角落那张桌子已经空了」这种第二人称描写不能凭空发出来。
 */
/**
 * ★ T-174b：李慕白的私密台词（**只对在场的这名玩家**）。从 `tickCausal` 原位抽出：
 * 确定性驱动下照旧在 `tickCausal` 里同一位置调用；真实时间模型下由 `tickPlayerContext` 在玩家每次动作时调用
 * （世界钟没有玩家上下文 —— 不这样做，这几句话在生产里就永远说不出来）。判据与文案一字未改。
 */
function tickCausalSecret(state: TickState, events: GameEvent[]): void {
  const p = state.player;
  const st = state.world.npc['limubai'];
  if (!st || st.patience === undefined) return;
  if (p && p.loc === st.loc && (p.flags.met['limubai'] ?? 0) > 0 && (p.flags.limubai ?? 0) >= 3
      && !p.flags.limuSecret && st.patience <= LIMUBAI_SECRET_AT) {
    p.flags.limuSecret = true;
    events.push({ t: 'epic', text: '青衣人忽然开口，声音很低：', loc: st.loc, actor: p.id, audience: 'self', npcId: 'limubai', memo: true });
    events.push({
      t: 'say',
      text: '⟨李慕白⟩"四年前，我与一个人在这庙里比过一场。我输了半招，他便走了。"',
      loc: st.loc, speaker: '李慕白', actor: p.id, audience: 'self', npcId: 'limubai'
    });
    events.push({
      t: 'say',
      text: '⟨李慕白⟩"我在此处等，不是等他回来。是等自己想明白那半招。"',
      loc: st.loc, speaker: '李慕白', actor: p.id, audience: 'self', npcId: 'limubai'
    });
  }
}

/**
 * ★ **T-174b：玩家在场才有的那几件**（真实时间模型下由 `afterAction` 调用；**不推时辰、不动任何 NPC**）。
 *
 * 世界钟（`evolveWorldOnce`）没有玩家上下文，所以「需要这名玩家在场」的事只能挂在他自己的动作上：
 *   · 环境白描（`tickAmbient`：「井里传出回声」「一头独眼山狼挡在路上」，展示通道、只给他）；
 *   · 李慕白的私密台词（`tickCausalSecret`）。
 */
export function tickPlayerContext(state: TickState, events: GameEvent[]): void {
  tickAmbient(state, events);
  tickCausalSecret(state, events);
}

function tickCausal(state: TickState, events: GameEvent[]): void {
  const w = state.world;
  const p = state.player;
  const st = w.npc['limubai'];
  if (!st || st.patience === undefined) return;

  /* 开场戏收束：世界跑满 12 个时辰后，他离开酒肆回破庙。
     12 这个数是有约束的 —— 传功需要聊到第 4 次，而他每被搭话就推 1 个时辰；
     定得太小会让玩家来不及走完这条线（曾经定 3，被测试抓出来）。
     去重靠 `st.loc === 'jiushi'`，他一旦移走条件自然不成立。 */
  /*
   * ★ T-082：**上面那句老注释讲的去重方式已被替换**（原话保留在上面，因为它解释了
   * `st.loc` 为什么会看起来够用）。原来的闩是**可变状态**：收束会把他挪走、条件自然变假 ——
   * 但他收束后**照常可以移动**（用户点名的口径），AI 把他带回酒肆时同一个条件再次成立
   * ⇒ 同一条 world 事件第二次落库（followup F-4，`[G6]` 曾定向复现）。
   *
   * 现在的闩是"**这件事发生过没有**"（`stored` 世界真值 `LIMUBAI_OPENING_CLOSED`）：
   *   · 事实为假 ⇒ 收束（翻事实 + 产事件，同处一次 ⇒ "第二次"结构上写不出来）；
   *   · 事实为真 ⇒ 他站在哪就是哪 —— 不再产事件，**也不再把他的位置改回去**
   *     （位置是他自己的，静默挪走才是更坏的坏法）。
   * 闸门（`causal-script.causalScriptPending`）读的是**同一个**闩，所以"他能走回来"
   * 与"收束只成立一次"这两件事不再互相打架。取舍见 DECISIONS D-096。
   */
  const openingClosed = evaluateFact(w, LIMUBAI_OPENING_CLOSED).truth === true;
  if (w.tick >= 12 && st.loc === 'jiushi' && !openingClosed) {
    /* ★ T-082：**先翻转世界事实、再产出宣告它的事件**（顺序不可换）：
       事实一旦为真，下面这条事件就是"它刚成立"的宣告 —— 两者同处一次，
       于是"同一事实被宣告两遍"在结构上写不出来。`since` 记的就是本刻。 */
    setStoredFact(w, LIMUBAI_OPENING_CLOSED, true, w.tick);
    st.loc = 'pomeao';
    markNpcChanged(w, 'limubai');      /* ★ PERF-P1：他离场了（位置是世界事实） */
    /*
     * 【Domain Event / world】天下皆知的那一半：不带 loc，所有人可见。
     *
     * ★ **T-057：这一条才是这次因果转换的权威载体**（用户裁决 3 的原文：
     * 「若背后存在真实 causal transition，必须有独立结构化 Domain Event，
     *   不能只靠这句展示文案承担世界事实」）。
     * 它三条都满足：**无条件产出**（不看读者）、带结构化 `npcId: 'limubai'`、
     * 带 audience `world` ⇒ 能参与 Observation / 传闻 / 升格，
     * 而且世界状态本身（`st.loc` 从 `jiushi` 变 `pomeao`）是权威事实。
     * 下面那条现场一幕因此**只是展示**，缺失它不会丢任何世界事实。
     */
    /* ★ T-173：旧句是「坐了三天的青衣客」—— 收束在第 12 刻（一个世界日）发生，说「三天」是错的（审查 P0-4） */
    events.push({
      t: 'epic',
      text: '悦来酒肆角落里那位青衣客，不知何时走了。没人见他起身。',
      loc:'jiushi',
      audience: 'world',
      npcId: 'limubai',
      knowledgeSource: 'core_causal'   /* ★ T-092：显式允许形成知识 */
    });
    /* 【Presentation】恰好在场者的现场一幕 —— **只在有读者时存在**，所以是纯展示。
       不标它，`npcId: 'limubai'` 会让李慕白本人与同地 NPC 从这句第二人称描写里
       "学到"东西 ⇒ 观察者改写 NPC 知识（T-057 的第一条红线）。 */
    if (p && p.loc === 'jiushi') {
      events.push({
        t: 'epic',
        text: '你回头时，酒肆角落那张桌子已经空了。桌上没有酒，只有一道很浅的剑痕。',
        loc: 'jiushi', actor: p.id, audience: 'scene',
        npcId: 'limubai',
        presentation: true
      });
    }
    /*
     * ⚠️ 这里原本还有一行**手写的传闻**（`w.rumors.unshift({day, text: '…青衣客走了…'})`），
     * T-026 删掉了：它把同一条事实写了两遍 —— 上面那条 world 事件**本来就是**传闻的原料，
     * 提纯会从它生成一条真传闻（带 causeEventId）。留着会是两条几乎一样的传闻，
     * 而其中一条没有任何来源（正是 PRD §24 要堵的那种"叙事"）。
     */
  }

  /* 耐心递减已移到 tickClock.tickPatience —— 那是「到点就该发生」的事，
     必须每个 tick 判一次，放在这里会被 rest 的整步跳过。 */

  /* 【self】私密台词：**必须和他同处一地**才可能听到。
     之前只查玩家 flag、不查位置 —— 玩家在镇中心也会收到"青衣人忽然开口"。
     无玩家上下文时不发；判据是闭区间 `st.patience <= LIMUBAI_SECRET_AT`，所以世界时钟推过头之后，
     玩家下一次行动仍会在这里补上，不会因为"那一刻刚好没人看着"而永久错过。
     ★ 2026-09-26：闸门从字面量 `92` 改成**由初值派生的 `LIMUBAI_SECRET_AT`**
     （= `LIMUBAI_PATIENCE` − 8 点；耐心初值 100 → 1000 时这个数必须跟着走，
     写死就会让"他已经等掉 80 刻"这条语义静默漂移）。 */
  tickCausalSecret(state, events);    /* ★ T-174b：抽成函数（原位置照旧调用 ⇒ 确定性驱动逐字节不变） */

  /* 【world】耐心归零 → 他离开，青石镇从此少一个人。
     去重改用**世界状态** `st.departed`：他走不走是世界事实，不是某个玩家的记忆。
     之前用玩家私有 flag 判重 → 每个玩家各触发一次，同一条世界事件被重复写入。
     ⚠️ T-028 删掉了这里的一行 `if (p) p.flags.limuLeft = true;` —— 它与
     `st.departed` 记的是同一件事，而服务端**零读取**那个 flag（见 tickPatience 的说明）。 */
  if (st.patience <= 0 && !st.departed) {
    const oldLoc = st.loc;
    st.departed = true;
    st.loc = 'shanxia';
    markNpcChanged(w, 'limubai');      /* ★ PERF-P1：departed + loc 两处世界事实 */
    events.push({
      t: 'epic',
      text: '你听说：破庙里那位青衣客走了。走的时候什么也没带，庙里的香还燃着。',
      loc:oldLoc,
      audience: 'world',
      npcId: 'limubai',
      knowledgeSource: 'core_causal'   /* ★ T-092：显式允许形成知识 */
    });
    /* 【Presentation】同上一处：现场一幕只在有读者时存在 ⇒ 标展示。
       这一支的**权威载体**是上面那条 `audience: 'world'` 的事件
       （外加 `st.departed = true` / `st.loc = 'shanxia'` 这两个世界状态本身）。 */
    if (p && p.loc === oldLoc) {
      events.push({
        t: 'epic',
        text: '你眼前那个人站了起来，把剑搭回肩上，从你身边走了出去。他没有回头。',
        loc: oldLoc, actor: p.id, audience: 'scene',
        npcId: 'limubai',
        presentation: true
      });
    }
  }

  /*
   * ★ **T-123：活动圈（轨迹限定）—— 排在最后**。
   *
   * 顺序是有意的：私密台词（`p.loc === st.loc`）与离场（`oldLoc`）都按**迁移前**的位置判，
   * 于是"他在哪开口""他在哪消失"与 T-123 之前逐字节一致；只有"这一刻的他该在哪个点"
   * 由行程决定。不产任何事件（世界事件流不被行程刷屏），也不看玩家 ⇒ 展示层零影响。
   */
  tickCausalTrail(w, st);
}
